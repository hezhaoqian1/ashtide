/// <reference path="./node-env.d.ts" />
import { resolve } from 'node:path';
import {
  createPhaserSlimBuildOptions,
  createPhaserSlimViteOptions,
  type PhaserSlimBuildOptions,
  type PhaserSlimViteOptions,
} from '../../vite.config.ts';

export interface ViteQaServerOptions {
  readonly host: string;
  readonly port: number;
  readonly strictPort: boolean;
  readonly headers: Readonly<Record<string, string>>;
}

export interface ViteQaConfig extends PhaserSlimViteOptions {
  readonly root: string;
  readonly build: PhaserSlimBuildOptions;
  readonly server: ViteQaServerOptions;
  readonly preview: ViteQaServerOptions;
}

export const QA_ROOT_HEADER = 'X-Ashtide-Qa-Root';
export const QA_INSTANCE_HEADER = 'X-Ashtide-Qa-Instance';

/**
 * Pure factory for QA Vite config. Uses QA-namespaced `ASHTIDE_QA_PORT`, `ASHTIDE_QA_ROOT`,
 * and optional `ASHTIDE_QA_INSTANCE` so ambient `PORT` env vars cannot hijack port 16786 and
 * `probeAshtideHttp` can verify COOP/COEP isolation, exact worktree identity, and per-spawn
 * server instance ownership before claiming or reusing an existing server.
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

  const qaHeaders: Readonly<Record<string, string>> = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    [QA_ROOT_HEADER]: qaRoot,
    ...(trimmedInstance.length > 0 ? { [QA_INSTANCE_HEADER]: trimmedInstance } : {}),
  };

  return {
    root: qaRoot,
    ...createPhaserSlimViteOptions(qaRoot),
    build: createPhaserSlimBuildOptions(),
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

const viteQaConfig: ViteQaConfig = createViteQaConfig();

export default viteQaConfig;
