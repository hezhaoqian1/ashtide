/// <reference path="./node-env.d.ts" />
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { UserConfig } from 'vite';
import { createAshtideViteConfig, resolvePhaserMode } from '../../vite.config.ts';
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

  const qaHeaders: Readonly<Record<string, string>> = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    [QA_ROOT_HEADER]: qaRoot,
    [QA_PHASER_MODE_HEADER]: phaserMode,
    ...(trimmedInstance.length > 0 ? { [QA_INSTANCE_HEADER]: trimmedInstance } : {}),
  };

  const baseConfig = createAshtideViteConfig({
    projectRoot: qaRoot,
    env: qaEnv,
    identity: resolveQaBuildIdentity(qaRoot),
  });

  return {
    ...baseConfig,
    root: qaRoot,
    server: {
      host: '127.0.0.1',
      port,
      strictPort: port > 0,
      headers: qaHeaders,
    },
    preview: {
      host: '127.0.0.1',
      port,
      strictPort: port > 0,
      headers: qaHeaders,
    },
  };
}

export default function viteQaConfig(): ViteQaConfig {
  return createViteQaConfig();
}
