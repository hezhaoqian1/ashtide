declare namespace NodeJS {
  interface ProcessEnv {
    [key: string]: string | undefined;
  }
  interface Process {
    readonly env: ProcessEnv;
    cwd(): string;
  }
}

declare var process: NodeJS.Process;

declare module 'node:fs' {
  export interface Stats {
    isDirectory(): boolean;
  }
  export function readdirSync(path: string): string[];
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function statSync(path: string): Stats;
}

declare module 'node:path' {
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
}
