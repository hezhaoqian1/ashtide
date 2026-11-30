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

const parsedPort = Number(process.env['PORT'] ?? 16786);
const port =
  Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535
    ? parsedPort
    : 16786;

const qaIsolationHeaders: Readonly<Record<string, string>> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const viteQaConfig: ViteQaConfig = {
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

export default viteQaConfig;
