/**
 * Minimal Node CLI utilities for tools/balance/*.ts that stay strictly typed
 * under the repository's Vite tsconfig (no @types/node dependency required).
 */

import { resolve } from 'node:path';

interface NodeCliProcessLike {
  readonly argv?: readonly string[];
  readonly platform?: string;
  exitCode?: number;
}

function getCliProcess(): NodeCliProcessLike | undefined {
  const proc = (globalThis as { readonly process?: unknown }).process;
  if (typeof proc === 'object' && proc !== null) {
    return proc as NodeCliProcessLike;
  }
  return undefined;
}

export function getCliArgs(): readonly string[] {
  const argv = getCliProcess()?.argv;
  return argv !== undefined ? argv.slice(2) : [];
}

export function setCliExitCode(code: number): void {
  const proc = getCliProcess();
  if (proc !== undefined) {
    proc.exitCode = code;
  }
}

function fileUrlToLocalPath(metaUrl: string): string {
  const parsed = new URL(metaUrl);
  let pathname = decodeURIComponent(parsed.pathname);
  // On Windows file:///D:/path has pathname "/D:/path"
  if (/^\/[A-Za-z]:\//.test(pathname)) {
    pathname = pathname.slice(1);
  }
  return resolve(pathname);
}

export function isExecutedDirectly(metaUrl: string): boolean {
  const proc = getCliProcess();
  const entryArg = proc?.argv?.[1];
  if (entryArg === undefined) {
    return false;
  }
  const modulePath = fileUrlToLocalPath(metaUrl);
  const invokedPath = resolve(entryArg);
  if (proc?.platform === 'win32') {
    return modulePath.toLowerCase() === invokedPath.toLowerCase();
  }
  return modulePath === invokedPath;
}
