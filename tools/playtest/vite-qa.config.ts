/// <reference path="./node-env.d.ts" />

export interface ViteQaServerOptions {
  readonly host: string;
  readonly port: number;
  readonly strictPort: boolean;
  readonly headers: Readonly<Record<string, string>>;
}

export interface ViteQaConfig {
  readonly server: ViteQaServerOptions;
  readonly preview: ViteQaServerOptions;
}

const qaIsolationHeaders: Readonly<Record<string, string>> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/**
 * Pure factory for QA Vite config. Uses QA-namespaced `ASHTIDE_QA_PORT` by default
 * so ambient `PORT` env vars on developer machines or CI cannot hijack port 16786.
 */
export function createViteQaConfig(rawPort: string | undefined = process.env['ASHTIDE_QA_PORT']): ViteQaConfig {
  const trimmed = typeof rawPort === 'string' ? rawPort.trim() : '';
  const parsedPort = trimmed.length > 0 ? Number(trimmed) : 16786;
  const port =
    Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535
      ? parsedPort
      : 16786;

  return {
    server: {
      host: '127.0.0.1',
      port,
      strictPort: port > 0,
      headers: qaIsolationHeaders,
    },
    preview: {
      host: '127.0.0.1',
      port,
      strictPort: port > 0,
      headers: qaIsolationHeaders,
    },
  };
}

const viteQaConfig: ViteQaConfig = createViteQaConfig();

export default viteQaConfig;
