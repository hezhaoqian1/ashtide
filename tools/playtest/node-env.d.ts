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
    kill(pid: number, signal?: string | number): boolean;
    on(event: 'SIGINT' | 'SIGTERM' | 'exit', listener: (...args: unknown[]) => void): this;
    off(event: 'SIGINT' | 'SIGTERM' | 'exit', listener: (...args: unknown[]) => void): this;
  }
}

interface NodeBufferStatic {
  from(input: string, encoding: 'base64' | 'utf8'): Uint8Array;
}

declare var process: NodeJS.Process;
declare var Buffer: NodeBufferStatic;

declare module 'node:child_process' {
  export interface ReadableStreamLike {
    setEncoding?(encoding: 'utf8'): void;
    on(event: 'data', listener: (chunk: string | Uint8Array) => void): this;
  }

  export interface ChildProcess {
    readonly pid: number | undefined;
    readonly exitCode: number | null;
    readonly killed: boolean;
    readonly stdout: ReadableStreamLike | null;
    readonly stderr: ReadableStreamLike | null;
    kill(signal?: string | number): boolean;
    on(event: 'exit', listener: (code: number | null, signal: string | null) => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    once(event: 'exit', listener: (code: number | null, signal: string | null) => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
  }

  export interface SpawnOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    stdio?: 'ignore' | 'pipe' | 'inherit' | readonly ('ignore' | 'pipe' | 'inherit')[];
    windowsHide?: boolean;
    detached?: boolean;
  }

  export interface SpawnSyncOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    encoding?: 'utf8';
    stdio?: 'ignore' | 'pipe' | 'inherit';
    windowsHide?: boolean;
    timeout?: number;
  }

  export interface SpawnSyncResult {
    readonly status: number | null;
    readonly stdout?: string | Uint8Array;
    readonly stderr?: string | Uint8Array;
    readonly error?: Error;
  }

  export function spawn(
    command: string,
    args?: readonly string[],
    options?: SpawnOptions,
  ): ChildProcess;

  export function spawnSync(
    command: string,
    args?: readonly string[],
    options?: SpawnSyncOptions,
  ): SpawnSyncResult;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string, inputEncoding?: 'utf8'): this;
    digest(encoding: 'hex'): string;
  }

  export function createHash(algorithm: string): Hash;
}

declare module 'node:fs' {
  export interface Stats {
    isDirectory(): boolean;
  }
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function mkdtempSync(prefix: string): string;
  export function readdirSync(path: string): string[];
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function statSync(path: string): Stats;
  export function writeFileSync(path: string, data: string | Uint8Array, encoding?: 'utf8'): void;
  export function rmSync(
    path: string,
    options?: { recursive?: boolean; force?: boolean; maxRetries?: number; retryDelay?: number },
  ): void;
}

declare module 'node:module' {
  export function stripTypeScriptTypes(
    code: string,
    options?: { readonly mode?: 'strip' | 'transform'; readonly sourceUrl?: string },
  ): string;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:http' {
  export interface IncomingMessage {
    readonly url?: string;
    readonly method?: string;
  }

  export interface ServerResponse {
    writeHead(statusCode: number, headers?: Record<string, string>): this;
    end(data?: string | Uint8Array): this;
  }

  export interface HttpAddressInfo {
    readonly port: number;
    readonly address: string;
    readonly family: string;
  }

  export interface Server {
    listen(port: number, host: string, callback?: () => void): this;
    address(): HttpAddressInfo | string | null;
    close(callback?: (err?: Error) => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
    once(event: 'listening', listener: () => void): this;
  }

  export function createServer(
    requestListener?: (req: IncomingMessage, res: ServerResponse) => void,
  ): Server;
}

declare module 'node:net' {
  export interface AddressInfo {
    readonly port: number;
    readonly address: string;
    readonly family: string;
  }

  export interface Socket {
    setTimeout(timeoutMs: number): this;
    once(event: 'connect' | 'timeout' | 'close' | 'data', listener: () => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    end(data?: string): this;
    destroy(): void;
  }

  export interface Server {
    listen(port: number, host: string, callback?: () => void): this;
    address(): AddressInfo | string | null;
    close(callback?: (err?: Error) => void): this;
    on(event: 'connection', listener: (socket: Socket) => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
    once(event: 'listening', listener: () => void): this;
  }

  export function createServer(connectionListener?: (socket: Socket) => void): Server;
  export function createConnection(options: { host: string; port: number }): Socket;
}

declare module 'node:path' {
  export function dirname(path: string): string;
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}

declare module 'node:vm' {
  export interface Context {
    readonly [key: string]: unknown;
  }

  export function createContext(contextObject?: Record<string, unknown>): Context;

  export class Script {
    constructor(code: string);
    runInContext(contextifiedObject: Context): unknown;
    runInNewContext(contextObject?: Record<string, unknown>): unknown;
  }
}
