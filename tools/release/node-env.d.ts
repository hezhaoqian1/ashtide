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
    memoryUsage(): {
      readonly rss: number;
      readonly heapTotal: number;
      readonly heapUsed: number;
      readonly external: number;
      readonly arrayBuffers: number;
    };
  }
}

declare var process: NodeJS.Process;

declare module 'node:buffer' {
  export const Buffer: {
    compare(buf1: Uint8Array, buf2: Uint8Array): number;
  };
}

declare module 'node:child_process' {
  export interface SpawnOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    stdio?:
      | 'ignore'
      | 'pipe'
      | 'inherit'
      | readonly ('ignore' | 'pipe' | 'inherit')[];
    windowsHide?: boolean;
  }

  export interface ChildReadable {
    on(event: 'data', listener: (chunk: Uint8Array | string) => void): this;
  }

  export interface ChildProcess {
    readonly pid?: number;
    readonly exitCode: number | null;
    readonly signalCode: string | null;
    readonly stdout: ChildReadable | null;
    readonly stderr: ChildReadable | null;
    once(event: 'exit', listener: (code: number | null, signal: string | null) => void): this;
    once(event: 'close', listener: (code: number | null, signal: string | null) => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
    kill(signal?: string): boolean;
  }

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
    readonly mtimeMs: number;
  }

  export function closeSync(fd: number): void;
  export function copyFileSync(src: string, dest: string): void;
  export function existsSync(path: string): boolean;
  export function lstatSync(path: string): Stats;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function mkdtempSync(prefix: string): string;
  export function openSync(path: string, flags: string | number): number;
  export function readdirSync(path: string): string[];
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readSync(
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ): number;
  export function realpathSync(path: string): string;
  export function rmdirSync(path: string): void;
  export function statSync(path: string): Stats;
  export function symlinkSync(
    target: string,
    path: string,
    type?: 'dir' | 'file' | 'junction',
  ): void;
  export function utimesSync(
    path: string,
    atime: number | Date,
    mtime: number | Date,
  ): void;
  export function writeFileSync(path: string, data: string | Uint8Array, encoding?: 'utf8'): void;
  export function rmSync(
    path: string,
    options?: { recursive?: boolean; force?: boolean; maxRetries?: number; retryDelay?: number },
  ): void;
}

declare module 'node:http' {
  export interface IncomingMessage {
    readonly method?: string;
    readonly url?: string;
    readonly statusCode?: number;
    readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
    on(event: 'data', listener: (chunk: Uint8Array | string) => void): this;
    once(event: 'end', listener: () => void): this;
    once(event: 'error', listener: (err: Error) => void): this;
    resume(): this;
  }

  export class Agent {
    constructor(options?: { readonly keepAlive?: boolean; readonly maxSockets?: number });
    destroy(): void;
  }

  export interface ClientRequest {
    readonly reusedSocket: boolean;
    once(event: 'error', listener: (err: Error) => void): this;
    end(): this;
  }

  export interface RequestOptions {
    readonly host?: string;
    readonly hostname?: string;
    readonly port?: number;
    readonly method?: string;
    readonly path?: string;
    readonly headers?: Readonly<Record<string, string | number>>;
    readonly agent?: Agent | boolean;
  }

  export interface ServerResponse {
    writeHead(statusCode: number, headers?: Readonly<Record<string, string | number>>): this;
    end(chunk?: string | Uint8Array): this;
  }

  export interface HttpServer {
    listen(port: number, hostname?: string, listeningListener?: () => void): this;
    close(callback?: (err?: Error) => void): this;
    closeAllConnections?(): void;
    address(): { readonly port: number; readonly address: string; readonly family: string } | string | null;
    once(event: 'error', listener: (err: Error) => void): this;
    once(event: 'listening', listener: () => void): this;
  }

  export function createServer(
    requestListener: (req: IncomingMessage, res: ServerResponse) => void,
  ): HttpServer;

  export function request(
    options: RequestOptions,
    callback?: (res: IncomingMessage) => void,
  ): ClientRequest;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:path' {
  export function basename(path: string, suffix?: string): string;
  export function dirname(path: string): string;
  export function extname(path: string): string;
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
  export const posix: {
    dirname(path: string): string;
    relative(from: string, to: string): string;
    resolve(...paths: string[]): string;
  };
  export const win32: {
    dirname(path: string): string;
    relative(from: string, to: string): string;
    resolve(...paths: string[]): string;
  };
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}

declare module 'node:vm' {
  export interface Context {
    [key: string]: unknown;
  }

  export function createContext(contextObject?: Record<string, unknown>): Context;
  export function runInContext(code: string, contextifiedObject: Context): unknown;
}

declare module 'node:zlib' {
  export interface ZlibOptions {
    level?: number;
    maxOutputLength?: number;
  }

  export interface BrotliOptions {
    params?: Readonly<Record<number, number>>;
    maxOutputLength?: number;
  }

  export const constants: {
    readonly BROTLI_PARAM_MODE: number;
    readonly BROTLI_PARAM_QUALITY: number;
    readonly BROTLI_PARAM_SIZE_HINT: number;
    readonly BROTLI_MODE_GENERIC: number;
    readonly BROTLI_MODE_TEXT: number;
  };

  export function brotliCompressSync(buf: Uint8Array | string, options?: BrotliOptions): Uint8Array;
  export function brotliDecompressSync(
    buf: Uint8Array,
    options: BrotliOptions & { readonly info: true },
  ): {
    readonly buffer: Uint8Array;
    readonly engine: { readonly bytesWritten: number };
  };
  export function brotliDecompressSync(buf: Uint8Array, options?: BrotliOptions): Uint8Array;
  export function deflateRawSync(buf: Uint8Array | string, options?: ZlibOptions): Uint8Array;
  export function gunzipSync(
    buf: Uint8Array,
    options: ZlibOptions & { readonly info: true },
  ): {
    readonly buffer: Uint8Array;
    readonly engine: { readonly bytesWritten: number };
  };
  export function gunzipSync(buf: Uint8Array, options?: ZlibOptions): Uint8Array;
  export function gzipSync(buf: Uint8Array | string, options?: ZlibOptions): Uint8Array;
  export function inflateRawSync(
    buf: Uint8Array,
    options: ZlibOptions & { readonly info: true },
  ): {
    readonly buffer: Uint8Array;
    readonly engine: { readonly bytesWritten: number };
  };
  export function inflateRawSync(buf: Uint8Array, options?: ZlibOptions): Uint8Array;
}
