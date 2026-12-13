/// <reference path="./node-env.d.ts" />
import { createHash, type Hash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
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

function updateHashWithBytes(hash: Hash, bytes: Uint8Array): void {
  for (let offset = 0; offset < bytes.length; offset += SLIM_HASH_BYTE_CHUNK_SIZE) {
    const end = Math.min(bytes.length, offset + SLIM_HASH_BYTE_CHUNK_SIZE);
    const chunk = bytes.subarray(offset, end);
    hash.update(String.fromCharCode(...chunk), 'utf8');
  }
}

/**
 * Computes a deterministic 16-hex SHA-256 fingerprint covering `vite.config.ts` and all
 * `tools/release/phaser-slim*` files under `qaRoot` when `phaserMode === 'slim'`.
 * Returns `'full'` in full mode and gracefully degrades to `'missing'` without throwing
 * when the root or target files are absent (e.g. minimal temporary test roots).
 */
export function computePhaserSlimFingerprint(
  qaRoot: string,
  phaserMode: PhaserBuildMode,
): string {
  if (phaserMode === 'full') {
    return 'full';
  }
  try {
    const normalizedRoot = resolve(qaRoot);
    const entries: { readonly relPath: string; readonly absPath: string }[] = [];

    const viteConfigPath = join(normalizedRoot, 'vite.config.ts');
    if (existsSync(viteConfigPath) && !statSync(viteConfigPath).isDirectory()) {
      entries.push({ relPath: 'vite.config.ts', absPath: viteConfigPath });
    }

    const releaseDir = join(normalizedRoot, 'tools', 'release');
    if (existsSync(releaseDir) && statSync(releaseDir).isDirectory()) {
      const slimNames = readdirSync(releaseDir)
        .filter((name) => name.startsWith('phaser-slim'))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      for (let i = 0; i < slimNames.length; i += 1) {
        const name = slimNames[i]!;
        const absPath = join(releaseDir, name);
        if (!statSync(absPath).isDirectory()) {
          entries.push({ relPath: `tools/release/${name}`, absPath });
        }
      }
    }

    if (entries.length === 0) {
      return 'missing';
    }

    const hash = createHash('sha256');
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const bytes = readFileSync(entry.absPath);
      hash.update(`file:${entry.relPath}\0${bytes.length}\0`, 'utf8');
      updateHashWithBytes(hash, bytes);
      hash.update('\0', 'utf8');
    }
    return hash.digest('hex').slice(0, 16);
  } catch {
    return 'missing';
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
