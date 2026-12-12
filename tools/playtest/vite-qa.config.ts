/// <reference path="./node-env.d.ts" />
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { UserConfig } from 'vite';
import { CONFIG_ROOT, createAshtideViteConfig } from '../../vite.config.ts';
import { resolveBuildIdentity } from '../release/version.ts';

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

/**
 * Pure factory for QA Vite config. Composes `createAshtideViteConfig` so QA dev/preview
 * servers share production Phaser-slim defines, alias, internal slimming plugins,
 * optimizeDeps, and build config while using QA-namespaced `ASHTIDE_QA_PORT`,
 * `ASHTIDE_QA_ROOT`, and optional `ASHTIDE_QA_INSTANCE` for isolated COOP/COEP ownership.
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

  const identityRoot = existsSync(resolve(qaRoot, 'package.json')) ? qaRoot : CONFIG_ROOT;
  const qaEnv: Readonly<Record<string, string | undefined>> = {};
  const prodBase = createAshtideViteConfig({
    projectRoot: qaRoot,
    env: qaEnv,
    identity: resolveBuildIdentity(identityRoot, { env: qaEnv }),
  });

  const qaHeaders: Readonly<Record<string, string>> = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    [QA_ROOT_HEADER]: qaRoot,
    ...(trimmedInstance.length > 0 ? { [QA_INSTANCE_HEADER]: trimmedInstance } : {}),
  };

  return {
    ...prodBase,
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

const viteQaConfig: ViteQaConfig = createViteQaConfig();

export default viteQaConfig;
