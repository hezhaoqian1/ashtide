/// <reference path="./node-env.d.ts" />
import { createHash, type Hash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin, UserConfig } from 'vite';
import {
  createAshtideViteConfig,
  resolvePhaserMode,
  type PhaserBuildMode,
} from '../../vite.config.ts';
import {
  readEnvCaseAware,
  resolveBuildIdentity,
  type BuildIdentity,
} from '../release/version.ts';

export interface ViteQaServerOptions {
  readonly host: string;
  readonly port: number;
  readonly strictPort: boolean;
  readonly headers: Readonly<Record<string, string>>;
}

export interface ViteQaConfig extends Omit<UserConfig, 'root' | 'server' | 'preview'> {
  readonly root: string;
  readonly server: ViteQaServerOptions;
  readonly preview: ViteQaServerOptions;
}

export const QA_ROOT_HEADER = 'X-Ashtide-Qa-Root';
export const QA_INSTANCE_HEADER = 'X-Ashtide-Qa-Instance';
export const QA_PHASER_MODE_HEADER = 'X-Ashtide-Qa-Phaser-Mode';
export const QA_SLIM_HASH_HEADER = 'X-Ashtide-Qa-Slim-Hash';

const SLIM_FINGERPRINT_PLUGIN_PREFIX = 'ashtide-qa-slim-fingerprint:';
const SLIM_HASH_BYTE_CHUNK_SIZE = 4_096;
const MAX_RELEASE_WALK_DEPTH = 8;

const SLIM_FINGERPRINT_FIXED_INPUTS: readonly {
  readonly relPath: string;
  readonly segments: readonly string[];
}[] = [
  {
    relPath: 'node_modules/phaser/package.json',
    segments: ['node_modules', 'phaser', 'package.json'],
  },
  { relPath: 'package-lock.json', segments: ['package-lock.json'] },
  { relPath: 'package.json', segments: ['package.json'] },
  {
    relPath: 'tools/playtest/vite-qa.config.ts',
    segments: ['tools', 'playtest', 'vite-qa.config.ts'],
  },
  { relPath: 'tsconfig.json', segments: ['tsconfig.json'] },
  { relPath: 'vite.config.ts', segments: ['vite.config.ts'] },
];

const SLIM_RELEASE_EXCLUDED_DIRS = new Set<string>([
  'artifacts',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'temp',
  'tmp',
]);

const SLIM_RELEASE_SOURCE_EXT_REGEX = /\.(?:[cm]?[jt]s|json)$/i;

export interface SlimFingerprintStat {
  isDirectory(): boolean;
  isFile?(): boolean;
  isSymbolicLink?(): boolean;
}

export interface SlimFingerprintDirEntry {
  readonly name: string;
  isDirectory?(): boolean;
  isFile?(): boolean;
  isSymbolicLink?(): boolean;
}

export interface SlimFingerprintFsOps {
  readonly statSync: (path: string) => SlimFingerprintStat;
  readonly lstatSync?: (path: string) => SlimFingerprintStat;
  readonly readdirSync: (path: string) => readonly (string | SlimFingerprintDirEntry)[];
  readonly readFileSync: (path: string) => Uint8Array;
}

interface SlimFingerprintFileEntry {
  readonly relPath: string;
  readonly absPath: string;
}

function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function getFsErrorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return null;
  }
  const code = (err as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

function isMissingFsError(err: unknown): boolean {
  const code = getFsErrorCode(err);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function assertNotSymlink(
  statOrDirent: { isSymbolicLink?(): boolean },
  relPath: string,
): void {
  if (statOrDirent.isSymbolicLink?.() === true) {
    throw new Error(`symlink refused in slim fingerprint: ${relPath}`);
  }
}

function collectReleaseBuildInputs(
  dirAbsPath: string,
  relPrefix: string,
  entries: SlimFingerprintFileEntry[],
  depth: number,
  fs: SlimFingerprintFsOps,
  inspectStat: (path: string) => SlimFingerprintStat,
): void {
  if (depth > MAX_RELEASE_WALK_DEPTH) {
    throw new Error(
      `Release build input directory exceeded max walk depth (${MAX_RELEASE_WALK_DEPTH}): ${relPrefix}`,
    );
  }
  let rawChildren: readonly (string | SlimFingerprintDirEntry)[];
  try {
    rawChildren = fs.readdirSync(dirAbsPath);
  } catch (err) {
    if (isMissingFsError(err)) {
      return;
    }
    throw err;
  }
  const sortedChildren = [...rawChildren].sort((a, b) => {
    const nameA = typeof a === 'string' ? a : a.name;
    const nameB = typeof b === 'string' ? b : b.name;
    return compareCodePoint(nameA, nameB);
  });
  for (let i = 0; i < sortedChildren.length; i += 1) {
    const child = sortedChildren[i]!;
    const isDirent = typeof child !== 'string';
    const name = isDirent ? child.name : child;
    if (name.startsWith('.')) {
      continue;
    }
    if (SLIM_RELEASE_EXCLUDED_DIRS.has(name.toLowerCase())) {
      continue;
    }
    const absPath = join(dirAbsPath, name);
    const relPath = `${relPrefix}/${name}`;
    if (isDirent) {
      assertNotSymlink(child, relPath);
    }
    let st: SlimFingerprintStat;
    try {
      st = inspectStat(absPath);
    } catch (err) {
      if (isMissingFsError(err)) {
        continue;
      }
      throw err;
    }
    assertNotSymlink(st, relPath);
    if (st.isDirectory()) {
      if (SLIM_RELEASE_SOURCE_EXT_REGEX.test(name)) {
        throw new Error(`Unexpected directory at release source input path: ${relPath}`);
      }
      collectReleaseBuildInputs(absPath, relPath, entries, depth + 1, fs, inspectStat);
      continue;
    }
    if (SLIM_RELEASE_SOURCE_EXT_REGEX.test(name)) {
      if (typeof st.isFile === 'function' && !st.isFile()) {
        throw new Error(`Unexpected non-regular file at release source input path: ${relPath}`);
      }
      entries.push({ relPath, absPath });
    }
  }
}

function updateHashWithBytes(hash: Hash, bytes: Uint8Array): void {
  for (let offset = 0; offset < bytes.length; offset += SLIM_HASH_BYTE_CHUNK_SIZE) {
    const end = Math.min(bytes.length, offset + SLIM_HASH_BYTE_CHUNK_SIZE);
    const chunk = bytes.subarray(offset, end);
    hash.update(String.fromCharCode(...chunk), 'utf8');
  }
}

/**
 * Computes a deterministic 16-hex SHA-256 fingerprint covering build inputs under `qaRoot`
 * when `phaserMode === 'slim'`: `vite.config.ts`, `tools/playtest/vite-qa.config.ts`,
 * `tsconfig.json`, `package.json`, `package-lock.json`, `node_modules/phaser/package.json`,
 * and all source files recursively under `tools/release/` (sorted by normalized POSIX
 * relative path, excluding build/temp/dist/hidden directories and non-source artifacts).
 * Returns `'full'` in full mode, `'missing'` when the root or all target build inputs are
 * genuinely absent (`ENOENT`/`ENOTDIR`, e.g. minimal temporary test roots), and `'error'`
 * (fail-closed) if any build input encounters a non-missing I/O error (`EACCES`, `EBUSY`,
 * `EISDIR`, `EPERM`, mid-hash read failure, symlink, walk depth > `MAX_RELEASE_WALK_DEPTH`,
 * or unexpected directory/file type).
 */
export function computePhaserSlimFingerprint(
  qaRoot: string,
  phaserMode: PhaserBuildMode,
  fsOps?: Partial<SlimFingerprintFsOps>,
): string {
  if (phaserMode === 'full') {
    return 'full';
  }
  if (qaRoot.includes('\0')) {
    return 'missing';
  }
  const inspectStat: (path: string) => SlimFingerprintStat =
    fsOps?.lstatSync ?? fsOps?.statSync ?? ((targetPath: string) => lstatSync(targetPath));
  const followStat: ((path: string) => SlimFingerprintStat) | null =
    fsOps?.statSync ?? (fsOps?.lstatSync ? null : (targetPath: string) => statSync(targetPath));
  const fs: SlimFingerprintFsOps = {
    statSync: followStat ?? inspectStat,
    lstatSync: inspectStat,
    readdirSync: fsOps?.readdirSync ?? ((targetPath: string) => readdirSync(targetPath)),
    readFileSync: fsOps?.readFileSync ?? ((targetPath: string) => readFileSync(targetPath)),
  };
  try {
    const normalizedRoot = resolve(qaRoot);
    try {
      const rootStat = inspectStat(normalizedRoot);
      assertNotSymlink(rootStat, normalizedRoot);
      if (!rootStat.isDirectory()) {
        return 'missing';
      }
    } catch (err) {
      if (isMissingFsError(err)) {
        return 'missing';
      }
      return 'error';
    }

    for (const intermediateSegments of [['tools'], ['tools', 'playtest']] as const) {
      const intermediateAbsPath = join(normalizedRoot, ...intermediateSegments);
      try {
        const intermediateStat = inspectStat(intermediateAbsPath);
        assertNotSymlink(intermediateStat, intermediateSegments.join('/'));
        if (!intermediateStat.isDirectory()) {
          return 'error';
        }
      } catch (err) {
        if (!isMissingFsError(err)) {
          return 'error';
        }
      }
    }

    // [R115-4] Validate node_modules and node_modules/phaser so regular files (ENOTDIR) or
    // symlinked node_modules/phaser cannot silently skip node_modules/phaser/package.json,
    // while still permitting legitimate Windows worktree directory junctions at node_modules.
    const nodeModulesAbsPath = join(normalizedRoot, 'node_modules');
    try {
      const nodeModulesStat = inspectStat(nodeModulesAbsPath);
      if (nodeModulesStat.isSymbolicLink?.() === true) {
        if (followStat === null) {
          return 'error';
        }
        let resolvedNodeModulesStat: SlimFingerprintStat;
        try {
          resolvedNodeModulesStat = followStat(nodeModulesAbsPath);
        } catch {
          return 'error';
        }
        if (!resolvedNodeModulesStat.isDirectory()) {
          return 'error';
        }
      } else if (!nodeModulesStat.isDirectory()) {
        return 'error';
      }
    } catch (err) {
      if (!isMissingFsError(err)) {
        return 'error';
      }
    }

    const phaserDirAbsPath = join(nodeModulesAbsPath, 'phaser');
    try {
      const phaserDirStat = inspectStat(phaserDirAbsPath);
      assertNotSymlink(phaserDirStat, 'node_modules/phaser');
      if (!phaserDirStat.isDirectory()) {
        return 'error';
      }
    } catch (err) {
      if (!isMissingFsError(err)) {
        return 'error';
      }
    }

    const entries: SlimFingerprintFileEntry[] = [];

    for (let i = 0; i < SLIM_FINGERPRINT_FIXED_INPUTS.length; i += 1) {
      const input = SLIM_FINGERPRINT_FIXED_INPUTS[i]!;
      const absPath = join(normalizedRoot, ...input.segments);
      try {
        const inputStat = inspectStat(absPath);
        assertNotSymlink(inputStat, input.relPath);
        if (inputStat.isDirectory()) {
          return 'error';
        }
        if (typeof inputStat.isFile === 'function' && !inputStat.isFile()) {
          return 'error';
        }
        entries.push({ relPath: input.relPath, absPath });
      } catch (err) {
        if (isMissingFsError(err)) {
          continue;
        }
        return 'error';
      }
    }

    const releaseDir = join(normalizedRoot, 'tools', 'release');
    let hasReleaseDir = false;
    try {
      const releaseStat = inspectStat(releaseDir);
      assertNotSymlink(releaseStat, 'tools/release');
      if (releaseStat.isDirectory()) {
        hasReleaseDir = true;
      } else {
        return 'error';
      }
    } catch (err) {
      if (!isMissingFsError(err)) {
        return 'error';
      }
    }
    if (hasReleaseDir) {
      collectReleaseBuildInputs(releaseDir, 'tools/release', entries, 0, fs, inspectStat);
    }

    if (entries.length === 0) {
      return 'missing';
    }

    entries.sort((a, b) => compareCodePoint(a.relPath, b.relPath));

    const hash = createHash('sha256');
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const bytes = fs.readFileSync(entry.absPath);
      hash.update(`file:${entry.relPath}\0${bytes.length}\0`, 'utf8');
      updateHashWithBytes(hash, bytes);
      hash.update('\0', 'utf8');
    }
    return hash.digest('hex').slice(0, 16);
  } catch {
    return 'error';
  }
}

const FALLBACK_QA_BUILD_IDENTITY: BuildIdentity = Object.freeze({
  packageVersion: '0.0.0',
  versionTag: 'v0.0.0+nogit',
  artifactSlug: 'ashtide-v0.0.0-nogit',
  buildEpochSec: 0,
  buildDateIso: '1970-01-01T00:00:00.000Z',
  sourceDateEpochUsed: false,
  releaseTagUsed: false,
  git: Object.freeze({
    available: false,
    commitSha: 'unknown',
    shortSha: 'nogit',
    commitEpochSec: 0,
    commitDateIso: '1970-01-01T00:00:00.000Z',
    branch: 'detached',
    dirty: false,
    commitCount: 0,
  }),
});

const MAX_IDENTITY_CACHE_ENTRIES = 16;
const buildIdentityCache = new Map<string, BuildIdentity>();

function resolveQaBuildIdentity(qaRoot: string): BuildIdentity {
  try {
    if (!existsSync(join(qaRoot, 'package.json'))) {
      return FALLBACK_QA_BUILD_IDENTITY;
    }
    const sourceDateEpoch = readEnvCaseAware(process.env, 'SOURCE_DATE_EPOCH') ?? '';
    const releaseTag = readEnvCaseAware(process.env, 'ASHTIDE_RELEASE_TAG') ?? '';
    const cacheKey = `${qaRoot}\0${sourceDateEpoch}\0${releaseTag}`;
    const cached = buildIdentityCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const identity = resolveBuildIdentity(qaRoot);
    if (buildIdentityCache.size >= MAX_IDENTITY_CACHE_ENTRIES) {
      buildIdentityCache.clear();
    }
    buildIdentityCache.set(cacheKey, identity);
    return identity;
  } catch {
    return FALLBACK_QA_BUILD_IDENTITY;
  }
}

/**
 * Pure factory for QA Vite config. Composes root `createAshtideViteConfig` (preserving
 * `phaser-slim` alias, `PHASER_SLIM_DEFINES`, `optimizeDeps.rolldownOptions`, plugins,
 * and build config) while setting `root: qaRoot` and overriding `server`/`preview` with
 * QA-namespaced `ASHTIDE_QA_PORT`, `ASHTIDE_QA_ROOT`, and optional `ASHTIDE_QA_INSTANCE`
 * so ambient `PORT` env vars cannot hijack port 16786 and `probeAshtideHttp` can verify
 * COOP/COEP isolation, exact worktree identity, Phaser build mode, and per-spawn server
 * instance ownership before claiming or reusing an existing server.
 */
export function createViteQaConfig(
  rawPort: string | undefined = process.env['ASHTIDE_QA_PORT'],
  rawRoot: string | undefined = process.env['ASHTIDE_QA_ROOT'],
  rawInstance: string | undefined = process.env['ASHTIDE_QA_INSTANCE'],
): ViteQaConfig {
  const trimmed = typeof rawPort === 'string' ? rawPort.trim() : '';
  const parsedPort = trimmed.length > 0 ? Number(trimmed) : 16786;
  const port =
    Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535
      ? parsedPort
      : 16786;
  const trimmedRoot = typeof rawRoot === 'string' ? rawRoot.trim() : '';
  const qaRoot = resolve(trimmedRoot.length > 0 ? trimmedRoot : process.cwd());
  const trimmedInstance = typeof rawInstance === 'string' ? rawInstance.trim() : '';
  const phaserMode = resolvePhaserMode(readEnvCaseAware(process.env, 'ASHTIDE_PHASER_MODE'));

  // Isolate QA from ambient ASHTIDE_BASE / PORT while honoring dev-qa R69-1 explicit ASHTIDE_PHASER_MODE opt-out (defaults to slim).
  const rawPhaserMode = readEnvCaseAware(process.env, 'ASHTIDE_PHASER_MODE');
  const qaEnv: Readonly<Record<string, string | undefined>> =
    rawPhaserMode !== undefined ? { ASHTIDE_PHASER_MODE: rawPhaserMode } : {};
  const slimFingerprint = computePhaserSlimFingerprint(qaRoot, phaserMode);

  const qaHeaders: Readonly<Record<string, string>> = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    [QA_ROOT_HEADER]: qaRoot,
    [QA_PHASER_MODE_HEADER]: phaserMode,
    [QA_SLIM_HASH_HEADER]: slimFingerprint,
    ...(trimmedInstance.length > 0 ? { [QA_INSTANCE_HEADER]: trimmedInstance } : {}),
  };

  const baseConfig = createAshtideViteConfig({
    projectRoot: qaRoot,
    env: qaEnv,
    identity: resolveQaBuildIdentity(qaRoot),
  });

  const serverOptions: ViteQaServerOptions = {
    host: '127.0.0.1',
    port,
    strictPort: port > 0,
    headers: qaHeaders,
  };

  if (phaserMode === 'slim') {
    const slimFingerprintPlugin: Plugin = {
      name: `${SLIM_FINGERPRINT_PLUGIN_PREFIX}${slimFingerprint}`,
    };
    const existingOptPlugins = baseConfig.optimizeDeps?.rolldownOptions?.plugins;
    const nextOptPlugins =
      existingOptPlugins === undefined
        ? [slimFingerprintPlugin]
        : Array.isArray(existingOptPlugins)
          ? [...existingOptPlugins, slimFingerprintPlugin]
          : [existingOptPlugins, slimFingerprintPlugin];

    return {
      ...baseConfig,
      plugins: [...(baseConfig.plugins ?? []), slimFingerprintPlugin],
      optimizeDeps: {
        ...baseConfig.optimizeDeps,
        rolldownOptions: {
          ...baseConfig.optimizeDeps?.rolldownOptions,
          plugins: nextOptPlugins,
        },
      },
      root: qaRoot,
      server: { ...serverOptions },
      preview: { ...serverOptions },
    };
  }

  return {
    ...baseConfig,
    root: qaRoot,
    server: { ...serverOptions },
    preview: { ...serverOptions },
  };
}

export default function viteQaConfig(): ViteQaConfig {
  return createViteQaConfig();
}
