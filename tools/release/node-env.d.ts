/// <reference lib="es2022" />
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

declare namespace NodeJS {
  interface ProcessEnv {
    [key: string]: string | undefined;
  }

  interface Process {
    readonly argv: string[];
    readonly env: ProcessEnv;
    readonly execPath: string;
    readonly pid: number;
    readonly platform: string;
    readonly version: string;
    exitCode?: number;
    cwd(): string;
    exit(code?: number): never;
  }
}

declare var process: NodeJS.Process;

declare module 'node:child_process' {
  export interface SpawnSyncOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    encoding?: 'utf8';
    stdio?: 'ignore' | 'pipe' | 'inherit';
    windowsHide?: boolean;
    timeout?: number;
    maxBuffer?: number;
  }

  export interface SpawnSyncResult {
    readonly status: number | null;
    readonly signal?: string | null;
    readonly stdout?: string | Uint8Array | null;
    readonly stderr?: string | Uint8Array | null;
    readonly error?: Error;
  }

  export function spawnSync(
    command: string,
    args?: readonly string[],
    options?: SpawnSyncOptions,
  ): SpawnSyncResult;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string, inputEncoding?: 'utf8'): this;
    update(data: Uint8Array): this;
    digest(encoding: 'hex'): string;
  }

  export function createHash(algorithm: string): Hash;
}

declare module 'node:fs' {
  export interface Stats {
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
    readonly size: number;
  }

  export function existsSync(path: string): boolean;
  export function lstatSync(path: string): Stats;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function mkdtempSync(prefix: string): string;
  export function readdirSync(path: string): string[];
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function realpathSync(path: string): string;
  export function statSync(path: string): Stats;
  export function symlinkSync(
    target: string,
    path: string,
    type?: 'dir' | 'file' | 'junction',
  ): void;
  export function writeFileSync(path: string, data: string | Uint8Array, encoding?: 'utf8'): void;
  export function rmSync(
    path: string,
    options?: { recursive?: boolean; force?: boolean; maxRetries?: number; retryDelay?: number },
  ): void;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:path' {
  export function dirname(path: string): string;
  export function isAbsolute(path: string): boolean;
  export function join(...paths: string[]): string;
  export function normalize(path: string): string;
  export function parse(path: string): {
    readonly root: string;
    readonly dir: string;
    readonly base: string;
    readonly ext: string;
    readonly name: string;
  };
  export function relative(from: string, to: string): string;
  export function resolve(...paths: string[]): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}

declare module 'node:zlib' {
  export interface ZlibOptions {
    level?: number;
  }

  export function gzipSync(buf: Uint8Array | string, options?: ZlibOptions): Uint8Array;
}
