/// <reference path="./node-env.d.ts" />
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import type { ChromeFramePace, PhaserBuildMode } from './types.ts';
import {
  computePhaserSlimFingerprint,
  QA_SLIM_HASH_HEADER,
  type SlimFingerprintFsOps,
} from './vite-qa.config.ts';

export const DEFAULT_PLAYTEST_PORT = 16786;
export const DEFAULT_TMP_ROOT = 'D:\\learn-data\\.tmp';

const DEVTOOLS_PORT_REGEX =
  /DevTools listening on ws:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)\//;
const ANSI_ESCAPE_REGEX = /\x1B\[[0-9;]*[A-Za-z]/g;
// [R98-4] Require a trailing delimiter ('/' or whitespace) after the port digits so chunk-split
// stdout (e.g. "http://127.0.0.1:51" before "734/\n") never latches a truncated ephemeral port.
const VITE_LOCAL_URL_REGEX = /http:\/\/127\.0\.0\.1:(\d+)(?:\/|\s)/;

export type ViteServerReusePath = 'preexisting' | 'live-poll' | 'early-exit';

export interface ViteServerHandle {
  readonly port: number;
  readonly baseUrl: string;
  readonly ownedByUs: boolean;
  readonly pid: number | null;
  readonly phaserMode: PhaserBuildMode;
  readonly slimHash: string | null;
  readonly reusePath?: ViteServerReusePath;
  stop(): Promise<void>;
}

export interface HeadlessChromeHandle {
  readonly pid: number;
  readonly debugPort: number;
  readonly profileDir: string;
  readonly chromeFlags: readonly string[];
  isAlive(): boolean;
  onExit(listener: (code: number | null, signal: string | null) => void): () => void;
  stop(): Promise<void>;
}

const STDIO_DRAIN_BOUND_MS = 250;

type StreamDataListener = (chunk: string | Uint8Array) => void;

interface StreamDataLifecycleLike {
  off?(event: 'data', listener: StreamDataListener): unknown;
  removeListener?(event: 'data', listener: StreamDataListener): unknown;
}

interface StreamLifecycleLike {
  readonly readableEnded?: boolean;
  readonly destroyed?: boolean;
  once?(event: 'end' | 'close', listener: () => void): unknown;
  off?(event: 'end' | 'close', listener: () => void): unknown;
  removeListener?(event: 'end' | 'close', listener: () => void): unknown;
}

interface ChildCloseLifecycleLike {
  once?(event: 'close', listener: () => void): unknown;
  off?(event: 'close', listener: () => void): unknown;
  removeListener?(event: 'close', listener: () => void): unknown;
}

interface StreamDrainHandle {
  readonly promise: Promise<void>;
  dispose(): void;
}

function detachStreamDataListener(rawStream: unknown, listener: StreamDataListener): void {
  if (rawStream === null || typeof rawStream !== 'object') {
    return;
  }
  const stream = rawStream as StreamDataLifecycleLike;
  if (typeof stream.off === 'function') {
    stream.off('data', listener);
  } else if (typeof stream.removeListener === 'function') {
    stream.removeListener('data', listener);
  }
}

function detachStreamLifecycleListener(
  stream: StreamLifecycleLike,
  event: 'end' | 'close',
  listener: () => void,
): void {
  if (typeof stream.off === 'function') {
    stream.off(event, listener);
  } else if (typeof stream.removeListener === 'function') {
    stream.removeListener(event, listener);
  }
}

function detachChildCloseListener(child: ChildCloseLifecycleLike, listener: () => void): void {
  if (typeof child.off === 'function') {
    child.off('close', listener);
  } else if (typeof child.removeListener === 'function') {
    child.removeListener('close', listener);
  }
}

function createStreamDrainPromise(
  rawStream: unknown,
  rawChild: unknown,
  onSettled?: () => void,
): StreamDrainHandle {
  const stream =
    rawStream !== null && typeof rawStream === 'object'
      ? (rawStream as StreamLifecycleLike)
      : null;
  if (stream === null || stream.readableEnded === true || stream.destroyed === true) {
    onSettled?.();
    return {
      promise: Promise.resolve(),
      dispose: () => {
        // Already settled without attaching lifecycle listeners
      },
    };
  }
  const child =
    rawChild !== null && typeof rawChild === 'object'
      ? (rawChild as ChildCloseLifecycleLike)
      : null;
  if (typeof stream.once !== 'function' && typeof child?.once !== 'function') {
    return {
      promise: Promise.resolve(),
      dispose: () => {
        // No lifecycle listeners attached
      },
    };
  }
  let settled = false;
  let detachListeners: (() => void) | null = null;
  let resolvePromise: (() => void) | null = null;

  const promise = new Promise<void>((resolveDrain) => {
    resolvePromise = resolveDrain;
    let attachedStreamEnd = false;
    let attachedStreamClose = false;
    let attachedChildClose = false;
    let detached = false;

    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      detachListeners?.();
      onSettled?.();
      resolveDrain();
    };

    detachListeners = (): void => {
      if (detached) {
        return;
      }
      detached = true;
      if (attachedStreamEnd) {
        detachStreamLifecycleListener(stream, 'end', finish);
      }
      if (attachedStreamClose) {
        detachStreamLifecycleListener(stream, 'close', finish);
      }
      if (attachedChildClose && child !== null) {
        detachChildCloseListener(child, finish);
      }
    };

    if (typeof stream.once === 'function') {
      attachedStreamEnd = true;
      stream.once('end', finish);
      if (!settled) {
        attachedStreamClose = true;
        stream.once('close', finish);
      }
    }
    if (!settled && child !== null && typeof child.once === 'function') {
      attachedChildClose = true;
      child.once('close', finish);
    }
  });

  // [R107-5] Idempotent post-cap / abort cleanup so stuck pipes never retain stream 'end'/'close'
  // or child 'close' listeners after awaitBoundedDrain returns or the caller aborts/fails.
  const dispose = (): void => {
    if (settled) {
      return;
    }
    settled = true;
    detachListeners?.();
    resolvePromise?.();
  };

  return { promise, dispose };
}

async function awaitBoundedDrain(
  drainPromise: Promise<void>,
  maxMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return;
  }
  const boundMs = sanitizeTimeoutMs(maxMs, STDIO_DRAIN_BOUND_MS);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;
  const boundPromise = new Promise<void>((resolveBound) => {
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolveBound();
    };
    onAbort = finish;
    timer = setTimeout(finish, boundMs);
    signal?.addEventListener('abort', finish, { once: true });
  });
  try {
    await Promise.race([drainPromise, boundPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (onAbort !== null) {
      signal?.removeEventListener('abort', onAbort);
      onAbort = null;
    }
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      rejectPromise(signal ? createAbortError(signal) : new Error('Operation aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolvePromise();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createAbortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  return new Error(typeof reason === 'string' && reason.length > 0 ? reason : 'Operation aborted');
}

export function parseDevToolsPortFromStderr(stderrText: string): number | null {
  const match = DEVTOOLS_PORT_REGEX.exec(stderrText);
  if (!match || typeof match[1] !== 'string') {
    return null;
  }
  const parsed = Number(match[1]);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    return null;
  }
  return parsed;
}

function parseVitePortFromOutput(text: string): number | null {
  const stripped = text.replace(ANSI_ESCAPE_REGEX, '');
  const match = VITE_LOCAL_URL_REGEX.exec(stripped);
  if (!match || typeof match[1] !== 'string') {
    return null;
  }
  const parsed = Number(match[1]);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    return null;
  }
  return parsed;
}

export function resolveChromePath(explicitPath?: string): string {
  if (explicitPath !== undefined && explicitPath.trim().length > 0) {
    const resolved = resolve(explicitPath.trim());
    if (!existsSync(resolved)) {
      throw new Error(`Explicit Chrome executable does not exist: ${resolved}`);
    }
    return resolved;
  }

  const envPath = process.env['CHROME_PATH'];
  if (typeof envPath === 'string' && envPath.trim().length > 0) {
    const resolvedEnv = resolve(envPath.trim());
    if (!existsSync(resolvedEnv)) {
      throw new Error(`CHROME_PATH does not exist: ${resolvedEnv}`);
    }
    return resolvedEnv;
  }

  const localAppData = process.env['LOCALAPPDATA'] ?? '';
  const candidates: string[] = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  if (localAppData.length > 0) {
    candidates.push(join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  candidates.push(
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  );

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate Chrome executable. Set CHROME_PATH or pass --chrome-path. Checked: ${candidates.join(', ')}`,
  );
}

export function findFreePort(): Promise<number> {
  return new Promise<number>((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', (err) => {
      rejectPort(err);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') {
        server.close(() => {
          rejectPort(new Error('Failed to allocate ephemeral TCP port'));
        });
        return;
      }
      const allocatedPort = addr.port;
      server.close((closeErr) => {
        if (closeErr) {
          rejectPort(closeErr);
        } else {
          resolvePort(allocatedPort);
        }
      });
    });
  });
}

type TcpPortProbeState = 'listening' | 'closed' | 'timeout';

function probeTcpPortState(
  port: number,
  host = '127.0.0.1',
  timeoutMs = 400,
  signal?: AbortSignal,
): Promise<TcpPortProbeState> {
  if (signal?.aborted) {
    return Promise.resolve('timeout');
  }
  const safeTimeoutMs = sanitizeTimeoutMs(timeoutMs, 400);
  return new Promise<TcpPortProbeState>((resolveState) => {
    const socket = createConnection({ host, port });
    let settled = false;

    const finish = (state: TcpPortProbeState): void => {
      if (settled) {
        return;
      }
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      socket.destroy();
      resolveState(state);
    };

    const onAbort = (): void => {
      finish('timeout');
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    socket.setTimeout(safeTimeoutMs);
    socket.once('connect', () => finish('listening'));
    socket.once('timeout', () => finish('timeout'));
    socket.once('error', () => finish('closed'));
  });
}

export function isPortListening(
  port: number,
  host = '127.0.0.1',
  timeoutMs = 400,
  signal?: AbortSignal,
): Promise<boolean> {
  return probeTcpPortState(port, host, timeoutMs, signal).then((state) => state === 'listening');
}

export function killProcessTree(pid: number | undefined): void {
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 10_000,
    });
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Process already exited
  }
}

const MAX_SAFE_TIMEOUT_MS = 2_147_483_647;

export function sanitizeTimeoutMs(ms: unknown, fallbackMs: number): number {
  const safeFallback =
    typeof fallbackMs === 'number' && Number.isFinite(fallbackMs) && fallbackMs > 0
      ? Math.min(MAX_SAFE_TIMEOUT_MS, Math.max(1, Math.trunc(fallbackMs)))
      : 1;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
    return safeFallback;
  }
  return Math.min(MAX_SAFE_TIMEOUT_MS, Math.max(1, Math.trunc(ms)));
}

export async function waitForPortClosed(port: number, timeoutMs = 5_000): Promise<boolean> {
  const safeTimeoutMs = sanitizeTimeoutMs(timeoutMs, 5_000);
  const deadline = Date.now() + safeTimeoutMs;
  while (true) {
    const remainingMs = deadline - Date.now();
    if (!(remainingMs > 0)) {
      return false;
    }
    // [R62-2] Only treat explicit socket error (state === 'closed') as closed; keep polling on
    // both 'listening' and 'timeout' while clamping each probe timeout to remaining budget.
    const state = await probeTcpPortState(port, '127.0.0.1', Math.min(1_000, remainingMs));
    if (state === 'closed') {
      return true;
    }
    const sleepRemainingMs = deadline - Date.now();
    if (!(sleepRemainingMs > 0)) {
      return false;
    }
    await sleep(Math.min(100, sleepRemainingMs));
  }
}

function normalizeComparablePath(pathValue: string): string {
  const resolvedPath = resolve(pathValue);
  return process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath;
}

let viteInstanceSeq = 0;

function generateViteInstanceId(): string {
  viteInstanceSeq += 1;
  const randomPart = Math.floor(Math.random() * 1_000_000_000)
    .toString(36)
    .padStart(6, '0');
  return `qa-${process.pid}-${Date.now()}-${viteInstanceSeq}-${randomPart}`;
}

export interface AshtideHttpProbeResult {
  readonly ok: boolean;
  readonly isAshtide: boolean;
  readonly hasCrossOriginIsolation: boolean;
  readonly qaRoot: string | null;
  readonly matchesQaRoot: boolean;
  readonly instanceId: string | null;
  readonly phaserMode: string | null;
  readonly slimHash: string | null;
  readonly status: number;
}

export async function probeAshtideHttp(
  baseUrl: string,
  timeoutMs = 2_000,
  expectedQaRoot?: string,
  signal?: AbortSignal,
): Promise<AshtideHttpProbeResult> {
  try {
    const safeTimeoutMs = sanitizeTimeoutMs(timeoutMs, 2_000);
    const timeoutSignal = AbortSignal.timeout(safeTimeoutMs);
    const requestSignal =
      signal !== undefined ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
    const res = await fetch(`${baseUrl}/`, { signal: requestSignal });
    const rawInstanceId = res.headers.get('x-ashtide-qa-instance')?.trim() ?? '';
    const instanceId = rawInstanceId.length > 0 ? rawInstanceId : null;
    if (!res.ok) {
      return {
        ok: false,
        isAshtide: false,
        hasCrossOriginIsolation: false,
        qaRoot: null,
        matchesQaRoot: false,
        instanceId,
        phaserMode: null,
        slimHash: null,
        status: res.status,
      };
    }
    const html = await res.text();
    const hasAshtideTitle = html.includes('Ashtide') || html.includes('灰潮');
    const isAshtide = hasAshtideTitle && html.includes('/src/main.ts');
    const coop = res.headers.get('cross-origin-opener-policy')?.trim().toLowerCase() ?? '';
    const coep = res.headers.get('cross-origin-embedder-policy')?.trim().toLowerCase() ?? '';
    const hasCrossOriginIsolation = coop === 'same-origin' && coep === 'require-corp';
    const rawQaRoot = res.headers.get('x-ashtide-qa-root')?.trim() ?? '';
    const qaRoot = rawQaRoot.length > 0 ? rawQaRoot : null;
    const matchesQaRoot =
      expectedQaRoot === undefined
        ? qaRoot !== null
        : qaRoot !== null &&
          normalizeComparablePath(qaRoot) === normalizeComparablePath(expectedQaRoot);
    const rawPhaserMode = res.headers.get('x-ashtide-qa-phaser-mode')?.trim().toLowerCase() ?? '';
    const phaserMode = rawPhaserMode.length > 0 ? rawPhaserMode : null;
    const rawSlimHash = res.headers.get(QA_SLIM_HASH_HEADER)?.trim().toLowerCase() ?? '';
    const slimHash = rawSlimHash.length > 0 ? rawSlimHash : null;
    return {
      ok: true,
      isAshtide,
      hasCrossOriginIsolation,
      qaRoot,
      matchesQaRoot,
      instanceId,
      phaserMode,
      slimHash,
      status: res.status,
    };
  } catch {
    return {
      ok: false,
      isAshtide: false,
      hasCrossOriginIsolation: false,
      qaRoot: null,
      matchesQaRoot: false,
      instanceId: null,
      phaserMode: null,
      slimHash: null,
      status: 0,
    };
  }
}

const WARMING_GRACE_WINDOW_MS = 2_500;
const WARMING_PROBE_TIMEOUT_MS = 500;
const WARMING_POLL_INTERVAL_MS = 90;
const WARMING_PORT_CHECK_TIMEOUT_MS = 400;

function isMatchingQaServerProbe(
  probe: AshtideHttpProbeResult,
  excludeInstanceId?: string,
  expectedSlimHash?: string,
): probe is AshtideHttpProbeResult & { readonly phaserMode: PhaserBuildMode } {
  if (expectedSlimHash === 'error' || probe.slimHash === 'error') {
    return false;
  }
  return (
    probe.ok &&
    probe.isAshtide &&
    probe.hasCrossOriginIsolation &&
    probe.matchesQaRoot &&
    probe.phaserMode === 'slim' &&
    (expectedSlimHash === undefined ||
      probe.slimHash === expectedSlimHash ||
      (expectedSlimHash === 'missing' && probe.slimHash === null)) &&
    (excludeInstanceId === undefined || probe.instanceId !== excludeInstanceId)
  );
}

function formatIncompatibleAshtideServerDetail(
  probe: AshtideHttpProbeResult,
  expectedQaRoot: string,
  expectedSlimHash?: string,
): string {
  const slimHashDetail =
    expectedSlimHash !== undefined
      ? `, ${QA_SLIM_HASH_HEADER}=${probe.slimHash ?? 'none'}, expectedSlimHash=${expectedSlimHash}`
      : `, ${QA_SLIM_HASH_HEADER}=${probe.slimHash ?? 'none'}`;
  return `(COOP/COEP=${String(probe.hasCrossOriginIsolation)}, X-Ashtide-Qa-Root=${String(probe.qaRoot)}, expected=${expectedQaRoot}, X-Ashtide-Qa-Phaser-Mode=${probe.phaserMode ?? 'none'}${slimHashDetail})`;
}

type WarmingPollResult =
  | {
      readonly outcome: 'matched';
      readonly probe: AshtideHttpProbeResult & { readonly phaserMode: PhaserBuildMode };
    }
  | { readonly outcome: 'incompatible'; readonly probe: AshtideHttpProbeResult }
  | { readonly outcome: 'port-closed'; readonly probe: AshtideHttpProbeResult }
  | { readonly outcome: 'timed-out'; readonly probe: AshtideHttpProbeResult | null };

async function pollWarmingQaServer(options: {
  readonly port: number;
  readonly baseUrl: string;
  readonly expectedQaRoot: string;
  readonly expectedSlimHash?: string;
  readonly graceDeadline: number;
  readonly excludeInstanceId?: string;
  readonly initialDelayMs?: number;
  readonly initialProbe?: AshtideHttpProbeResult;
  readonly signal?: AbortSignal;
}): Promise<WarmingPollResult> {
  const {
    port,
    baseUrl,
    expectedQaRoot,
    expectedSlimHash,
    graceDeadline,
    excludeInstanceId,
    initialDelayMs = 0,
    signal,
  } = options;
  let lastProbe: AshtideHttpProbeResult | null = options.initialProbe ?? null;

  if (initialDelayMs > 0) {
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const remainingBeforeFirst = graceDeadline - Date.now();
    if (remainingBeforeFirst <= initialDelayMs) {
      return { outcome: 'timed-out', probe: lastProbe };
    }
    await sleep(initialDelayMs, signal);
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
  }

  while (true) {
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const probeBudgetMs = graceDeadline - Date.now();
    if (probeBudgetMs <= 0) {
      return { outcome: 'timed-out', probe: lastProbe };
    }
    const probe = await probeAshtideHttp(
      baseUrl,
      Math.max(1, Math.min(WARMING_PROBE_TIMEOUT_MS, probeBudgetMs)),
      expectedQaRoot,
      signal,
    );
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    if (lastProbe === null || probe.ok || probe.status !== 0) {
      lastProbe = probe;
    }

    if (isMatchingQaServerProbe(probe, excludeInstanceId, expectedSlimHash)) {
      return { outcome: 'matched', probe };
    }
    if (probe.ok || (probe.status !== 0 && probe.status !== 503)) {
      return { outcome: 'incompatible', probe };
    }
    if (probe.status === 0) {
      const listenBudgetMs = graceDeadline - Date.now();
      if (listenBudgetMs <= 0) {
        return { outcome: 'timed-out', probe: lastProbe };
      }
      const tcpState = await probeTcpPortState(
        port,
        '127.0.0.1',
        Math.max(1, Math.min(WARMING_PORT_CHECK_TIMEOUT_MS, listenBudgetMs)),
        signal,
      );
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      // Only treat explicit socket error (e.g. ECONNREFUSED) as port-closed; a short TCP timeout
      // under residual budget or parallel load must never misclassify a still-listening server.
      if (tcpState === 'closed') {
        return { outcome: 'port-closed', probe };
      }
    }

    const remainingMs = graceDeadline - Date.now();
    if (remainingMs <= WARMING_POLL_INTERVAL_MS) {
      return { outcome: 'timed-out', probe: lastProbe };
    }
    await sleep(WARMING_POLL_INTERVAL_MS, signal);
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
  }
}

const QA_VITE_ISOLATED_ENV_KEYS = new Set<string>([
  'ASHTIDE_QA_PORT',
  'ASHTIDE_QA_ROOT',
  'ASHTIDE_QA_INSTANCE',
  'ASHTIDE_BASE',
  'ASHTIDE_PHASER_MODE',
]);

/**
 * Builds an isolated environment for the spawned QA Vite child process.
 * Strips ambient QA and build-mode overrides case-insensitively (preventing Windows
 * case-variant duplicates like `ashtide_phaser_mode=full` or `Ashtide_Base=/ashtide/`
 * from leaking into Vite) and pins `ASHTIDE_BASE='./'` and `ASHTIDE_PHASER_MODE='slim'`.
 */
export function buildQaViteChildEnv(
  parentEnv: NodeJS.ProcessEnv,
  options: {
    readonly port: number;
    readonly qaRoot: string;
    readonly instanceId: string;
  },
): NodeJS.ProcessEnv {
  const childEnv: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(parentEnv)) {
    if (value === undefined) {
      continue;
    }
    if (QA_VITE_ISOLATED_ENV_KEYS.has(key.toUpperCase())) {
      continue;
    }
    childEnv[key] = value;
  }
  childEnv['ASHTIDE_QA_PORT'] = String(options.port);
  childEnv['ASHTIDE_QA_ROOT'] = options.qaRoot;
  childEnv['ASHTIDE_QA_INSTANCE'] = options.instanceId;
  childEnv['ASHTIDE_BASE'] = './';
  childEnv['ASHTIDE_PHASER_MODE'] = 'slim';
  return childEnv;
}

export type ViteServerSpawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

export interface EnsureViteServerOptions {
  readonly spawnProcess?: ViteServerSpawn;
  readonly slimFingerprintFsOps?: Partial<SlimFingerprintFsOps>;
}

/**
 * Ensures Vite is serving Ashtide on `127.0.0.1:${port}` (or an ephemeral port when `port === 0`).
 * Launches Vite with `tools/playtest/vite-qa.config.ts` so COOP/COEP headers enable high-res timers
 * without modifying the root `vite.config.ts`.
 */
export async function ensureViteServer(
  projectRoot: string,
  port = DEFAULT_PLAYTEST_PORT,
  signal?: AbortSignal,
  options?: EnsureViteServerOptions,
): Promise<ViteServerHandle> {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
  const normalizedProjectRoot = resolve(projectRoot);
  const expectedSlimHash = computePhaserSlimFingerprint(
    normalizedProjectRoot,
    'slim',
    options?.slimFingerprintFsOps,
  );
  if (expectedSlimHash === 'error') {
    throw new Error(
      `Cannot start or reuse QA Vite server: computePhaserSlimFingerprint(${normalizedProjectRoot}, "slim") returned "error" (fail-closed provenance guard).`,
    );
  }

  if (port > 0) {
    const baseUrl = `http://127.0.0.1:${port}`;
    const alreadyListening = await isPortListening(port, '127.0.0.1', 400, signal);
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    if (alreadyListening) {
      let probe = await probeAshtideHttp(baseUrl, 2_000, normalizedProjectRoot, signal);
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      let portClosedDuringWarmup = false;
      if (!probe.ok && (probe.status === 503 || probe.status === 0)) {
        // [R60-5][R62-3][R63-5] Start the bounded grace window after the initial probe completes
        // (symmetric with early-exit) so an initial 2s probe timeout (status=0) never consumes
        // most of WARMING_GRACE_WINDOW_MS; also skip initialDelayMs on status=0 so port-close or
        // recovery is checked immediately.
        const pollResult = await pollWarmingQaServer({
          port,
          baseUrl,
          expectedQaRoot: normalizedProjectRoot,
          expectedSlimHash,
          graceDeadline: Date.now() + WARMING_GRACE_WINDOW_MS,
          initialDelayMs: probe.status === 0 ? 0 : WARMING_POLL_INTERVAL_MS,
          initialProbe: probe,
          signal,
        });
        if (pollResult.probe !== null) {
          probe = pollResult.probe;
        }
        portClosedDuringWarmup = pollResult.outcome === 'port-closed';
      }
      if (!portClosedDuringWarmup) {
        if (isMatchingQaServerProbe(probe, undefined, expectedSlimHash)) {
          return {
            port,
            baseUrl,
            ownedByUs: false,
            pid: null,
            phaserMode: probe.phaserMode,
            slimHash: probe.slimHash,
            reusePath: 'preexisting',
            stop: async () => {
              // Do not terminate an externally started matching QA Vite server
            },
          };
        }
        if (probe.ok && probe.isAshtide) {
          throw new Error(
            `Port ${port} is occupied by an incompatible Ashtide server ${formatIncompatibleAshtideServerDetail(probe, normalizedProjectRoot, expectedSlimHash)}. Stop it or use a different --port.`,
          );
        }
        throw new Error(
          `Port ${port} is already occupied by a process that is not serving Ashtide (HTTP status ${probe.status}).`,
        );
      }
    }
  }

  const viteEntry = join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteEntry)) {
    throw new Error(`Vite CLI entrypoint not found at ${viteEntry}`);
  }
  const viteQaConfigPath = join(projectRoot, 'tools', 'playtest', 'vite-qa.config.ts');
  const viteArgs: string[] = [viteEntry];
  if (existsSync(viteQaConfigPath)) {
    viteArgs.push('--config', viteQaConfigPath);
  }
  viteArgs.push('--port', String(port));

  const instanceId = generateViteInstanceId();
  const childEnv = buildQaViteChildEnv(process.env, {
    port,
    qaRoot: normalizedProjectRoot,
    instanceId,
  });
  const spawnProcess = options?.spawnProcess ?? spawn;
  const child: ChildProcess = spawnProcess(process.execPath, viteArgs, {
    cwd: projectRoot,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let resolvedPort = port > 0 ? port : 0;
  const logs: string[] = [];
  const createStreamLogHandler = (): {
    readonly onData: (chunk: string | Uint8Array) => void;
    readonly flush: () => void;
  } => {
    const decoder = new TextDecoder('utf-8');
    const streamLogs: string[] = [];
    let flushed = false;
    const appendText = (text: string): void => {
      if (text.length === 0) {
        return;
      }
      logs.push(text);
      if (logs.length > 40) {
        logs.shift();
      }
      streamLogs.push(text);
      if (streamLogs.length > 40) {
        streamLogs.shift();
      }
      if (resolvedPort === 0) {
        const parsed = parseVitePortFromOutput(streamLogs.join(''));
        if (parsed !== null) {
          resolvedPort = parsed;
        }
      }
    };
    return {
      onData(chunk: string | Uint8Array): void {
        const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
        appendText(text);
      },
      flush(): void {
        if (flushed) {
          return;
        }
        flushed = true;
        appendText(decoder.decode());
      },
    };
  };
  const stdoutHandler = createStreamLogHandler();
  const stderrHandler = createStreamLogHandler();
  let stdoutDataDetached = false;
  let stderrDataDetached = false;
  const detachStdoutData = (): void => {
    if (stdoutDataDetached) {
      return;
    }
    stdoutDataDetached = true;
    detachStreamDataListener(child.stdout, stdoutHandler.onData);
  };
  const detachStderrData = (): void => {
    if (stderrDataDetached) {
      return;
    }
    stderrDataDetached = true;
    detachStreamDataListener(child.stderr, stderrHandler.onData);
  };
  child.stdout?.on('data', stdoutHandler.onData);
  child.stderr?.on('data', stderrHandler.onData);
  // [R102-4][R107-5] Track stdout/stderr stream drain independently from child 'exit' so
  // fast-exiting children never truncate unread pipe bytes or drop streaming TextDecoder trailing
  // bytes, while detaching stream 'data'/'end'/'close' and child 'close' listeners cleanly on
  // normal drain, bounded drain-cap timeout, abort, error, or stop().
  const stdoutDrained = createStreamDrainPromise(child.stdout, child, () => {
    detachStdoutData();
    stdoutHandler.flush();
  });
  const stderrDrained = createStreamDrainPromise(child.stderr, child, () => {
    detachStderrData();
    stderrHandler.flush();
  });
  const stdioDrained = Promise.all([stdoutDrained.promise, stderrDrained.promise]).then(
    () => undefined,
  );
  const cleanupStdioListeners = (): void => {
    stdoutDrained.dispose();
    stderrDrained.dispose();
    detachStdoutData();
    detachStderrData();
  };
  const flushAllLogs = (): void => {
    stdoutHandler.flush();
    stderrHandler.flush();
  };
  const drainAndFlushLogs = async (): Promise<void> => {
    try {
      await awaitBoundedDrain(stdioDrained, STDIO_DRAIN_BOUND_MS, signal);
    } finally {
      cleanupStdioListeners();
    }
    flushAllLogs();
  };

  let exited = false;
  let exitCode: number | null = null;
  let spawnError: Error | null = null;
  child.once('exit', (code) => {
    exited = true;
    exitCode = code;
  });
  child.once('error', (err) => {
    spawnError = err;
  });

  const pid = child.pid ?? null;
  let boundByUs = false;
  let siblingConfirmed = false;
  let stopPromise: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    if (stopPromise !== null) {
      return stopPromise;
    }
    stopPromise = (async (): Promise<void> => {
      try {
        // [R84-D2] If aborted/failed after our child bound resolvedPort but before the readiness poll
        // confirmed ownership, run a quick probe before killing pid so waitForPortClosed runs only
        // when our own instance owns the port (preserving zero 5s stall on sibling/foreign servers).
        if (!boundByUs && !siblingConfirmed && resolvedPort > 0 && pid !== null && !exited) {
          const ownershipProbe = await probeAshtideHttp(
            `http://127.0.0.1:${resolvedPort}`,
            1_000,
            normalizedProjectRoot,
          );
          if (ownershipProbe.instanceId === instanceId) {
            boundByUs = true;
          }
        }
        if (pid !== null && !exited) {
          killProcessTree(pid);
        }
        if (boundByUs && resolvedPort > 0) {
          await waitForPortClosed(resolvedPort, 5_000);
        }
      } finally {
        cleanupStdioListeners();
      }
    })();
    return stopPromise;
  };

  const reuseSiblingServer = async (
    siblingPort: number,
    siblingBaseUrl: string,
    phaserMode: PhaserBuildMode,
    slimHash: string | null,
    reusePath: Exclude<ViteServerReusePath, 'preexisting'>,
  ): Promise<ViteServerHandle> => {
    // [R53-3] Terminate our duplicate child; boundByUs stays false so stop() never stalls 5s
    // waiting for the sibling QA server's port to close.
    siblingConfirmed = true;
    await stop();
    return {
      port: siblingPort,
      baseUrl: siblingBaseUrl,
      ownedByUs: false,
      pid: null,
      phaserMode,
      slimHash,
      reusePath,
      stop: async () => {
        // Do not terminate a sibling QA Vite server that won the port race
      },
    };
  };

  const deadline = Date.now() + 20_000;
  try {
    while (Date.now() < deadline) {
      if (signal?.aborted) {
        throw createAbortError(signal);
      }
      if (spawnError !== null) {
        throw spawnError;
      }
      if (exited) {
        // [R57-8][R60-5] If our duplicate child exited early (e.g. EADDRINUSE) because a sibling
        // or external same-root QA server won the port race, allow a bounded grace window while
        // the winner finishes middleware startup, while failing fast on idle ports or
        // foreign/incompatible servers.
        if (resolvedPort > 0) {
          const siblingBaseUrl = `http://127.0.0.1:${resolvedPort}`;
          const pollResult = await pollWarmingQaServer({
            port: resolvedPort,
            baseUrl: siblingBaseUrl,
            expectedQaRoot: normalizedProjectRoot,
            expectedSlimHash,
            graceDeadline: Math.min(deadline, Date.now() + WARMING_GRACE_WINDOW_MS),
            excludeInstanceId: instanceId,
            signal,
          });
          if (pollResult.outcome === 'matched') {
            return await reuseSiblingServer(
              resolvedPort,
              siblingBaseUrl,
              pollResult.probe.phaserMode,
              pollResult.probe.slimHash,
              'early-exit',
            );
          }
          if (
            pollResult.outcome === 'incompatible' &&
            pollResult.probe.ok &&
            pollResult.probe.isAshtide
          ) {
            await drainAndFlushLogs();
            throw new Error(
              `Vite exited early with code ${exitCode} while starting on port ${port}: port ${resolvedPort} is occupied by an incompatible Ashtide server ${formatIncompatibleAshtideServerDetail(pollResult.probe, normalizedProjectRoot, expectedSlimHash)}.\n${logs.join('')}`,
            );
          }
        }
        await drainAndFlushLogs();
        throw new Error(
          `Vite exited early with code ${exitCode} while starting on port ${port}.\n${logs.join('')}`,
        );
      }
      if (resolvedPort > 0) {
        const candidateBaseUrl = `http://127.0.0.1:${resolvedPort}`;
        const probe = await probeAshtideHttp(
          candidateBaseUrl,
          1_500,
          normalizedProjectRoot,
          signal,
        );
        if (signal?.aborted) {
          if (probe.ok && probe.isAshtide) {
            if (probe.instanceId === instanceId) {
              boundByUs = true;
            } else {
              siblingConfirmed = true;
            }
          } else if (probe.ok || (probe.status !== 0 && probe.status !== 503)) {
            if (probe.instanceId === instanceId) {
              boundByUs = true;
            } else {
              siblingConfirmed = true;
            }
          }
          throw createAbortError(signal);
        }
        if (isMatchingQaServerProbe(probe, undefined, expectedSlimHash)) {
          if (probe.instanceId === instanceId) {
            boundByUs = true;
            stdoutDrained.dispose();
            stderrDrained.dispose();
            return {
              port: resolvedPort,
              baseUrl: candidateBaseUrl,
              ownedByUs: true,
              pid,
              phaserMode: probe.phaserMode,
              slimHash: probe.slimHash,
              stop,
            };
          }
          return await reuseSiblingServer(
            resolvedPort,
            candidateBaseUrl,
            probe.phaserMode,
            probe.slimHash,
            'live-poll',
          );
        }
        if (probe.ok && probe.isAshtide) {
          if (probe.instanceId === instanceId) {
            boundByUs = true;
          } else {
            siblingConfirmed = true;
          }
          if (exited) {
            await drainAndFlushLogs();
            throw new Error(
              `Vite exited early with code ${exitCode} while starting on port ${port}: port ${resolvedPort} is occupied by an incompatible Ashtide server ${formatIncompatibleAshtideServerDetail(probe, normalizedProjectRoot, expectedSlimHash)}.\n${logs.join('')}`,
            );
          }
          throw new Error(
            `Port ${resolvedPort} is occupied by an incompatible Ashtide server ${formatIncompatibleAshtideServerDetail(probe, normalizedProjectRoot, expectedSlimHash)}. Stop it or use a different --port.`,
          );
        } else if (probe.ok || (probe.status !== 0 && probe.status !== 503)) {
          if (probe.instanceId === instanceId) {
            boundByUs = true;
          } else {
            siblingConfirmed = true;
          }
          if (exited) {
            await drainAndFlushLogs();
            throw new Error(
              `Vite exited early with code ${exitCode} while starting on port ${port}: port ${resolvedPort} is already occupied by a process that is not serving Ashtide (HTTP status ${probe.status}).\n${logs.join('')}`,
            );
          }
          throw new Error(
            `Port ${resolvedPort} is already occupied by a process that is not serving Ashtide (HTTP status ${probe.status}).`,
          );
        }
      }
      await sleep(150, signal);
    }
    cleanupStdioListeners();
    flushAllLogs();
    throw new Error(
      `Timed out waiting for Vite on 127.0.0.1:${resolvedPort || port}.\n${logs.join('')}`,
    );
  } catch (err) {
    cleanupStdioListeners();
    await stop();
    throw err;
  }
}

export type HeadlessChromeSpawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

export interface LaunchHeadlessChromeOptions {
  readonly chromePath: string;
  readonly tmpRoot: string;
  readonly debugPort?: number;
  readonly pace?: ChromeFramePace;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly signal?: AbortSignal;
  readonly spawnProcess?: HeadlessChromeSpawn;
}

export async function launchHeadlessChrome(
  options: LaunchHeadlessChromeOptions,
): Promise<HeadlessChromeHandle> {
  if (options.signal?.aborted) {
    throw createAbortError(options.signal);
  }

  const requestedDebugPort = options.debugPort ?? 0;
  const viewportWidth = options.viewportWidth ?? 1280;
  const viewportHeight = options.viewportHeight ?? 720;

  mkdirSync(options.tmpRoot, { recursive: true });
  const uniqueId = `${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1_000_000).toString(36)}`;
  const profileDir = join(options.tmpRoot, `ashtide-qa-chrome-${uniqueId}`);
  mkdirSync(profileDir, { recursive: true });

  const pace = options.pace ?? 'fast';
  const paceFlags: readonly string[] =
    pace === 'fast'
      ? ['--disable-gpu-vsync', '--disable-frame-rate-limit', '--run-all-compositor-stages-before-draw']
      : pace === 'uncapped'
        ? ['--disable-frame-rate-limit']
        : [];

  const args: readonly string[] = [
    '--headless=new',
    `--remote-debugging-port=${requestedDebugPort}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profileDir}`,
    `--window-size=${viewportWidth},${viewportHeight}`,
    '--enable-precise-memory-info',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-component-update',
    ...paceFlags,
    'about:blank',
  ];

  let child: ChildProcess | null = null;
  let cleanupStdioListeners: (() => void) | null = null;
  let exited = false;

  try {
    const spawnProcess = options.spawnProcess ?? spawn;
    child = spawnProcess(options.chromePath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });

    const stderrLines: string[] = [];
    // [R100-2][R102-4][R107-5] Reuse a single streaming UTF-8 decoder so multi-byte characters
    // split across stderr data chunks reassemble intact, wait for bounded stderr pipe drain after
    // child 'exit' before performing a single idempotent final flush, and detach stderr/child
    // listeners cleanly on normal drain, drain-cap timeout, abort, error, or stop().
    const stderrDecoder = new TextDecoder('utf-8');
    let stderrFlushed = false;
    let resolvedDebugPort: number | null = requestedDebugPort > 0 ? requestedDebugPort : null;

    const appendStderrText = (text: string): void => {
      if (text.length === 0) {
        return;
      }
      stderrLines.push(text);
      if (stderrLines.length > 40) {
        stderrLines.shift();
      }
      if (resolvedDebugPort === null) {
        const parsed = parseDevToolsPortFromStderr(stderrLines.join(''));
        if (parsed !== null) {
          resolvedDebugPort = parsed;
        }
      }
    };

    const flushStderrDecoder = (): void => {
      if (stderrFlushed) {
        return;
      }
      stderrFlushed = true;
      appendStderrText(stderrDecoder.decode());
    };

    const onStderrData: StreamDataListener = (chunk): void => {
      const text =
        typeof chunk === 'string' ? chunk : stderrDecoder.decode(chunk, { stream: true });
      appendStderrText(text);
    };
    let stderrDataDetached = false;
    const detachStderrData = (): void => {
      if (stderrDataDetached) {
        return;
      }
      stderrDataDetached = true;
      detachStreamDataListener(child?.stderr, onStderrData);
    };
    child.stderr?.on('data', onStderrData);
    const stderrDrained = createStreamDrainPromise(child.stderr, child, () => {
      detachStderrData();
      flushStderrDecoder();
    });
    cleanupStdioListeners = (): void => {
      stderrDrained.dispose();
      detachStderrData();
    };

    let spawnError: Error | null = null;
    let exitCode: number | null = null;
    let exitSignal: string | null = null;
    const exitListeners = new Set<(code: number | null, signal: string | null) => void>();

    child.once('error', (err) => {
      spawnError = err;
    });
    child.once('exit', (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
      for (const listener of exitListeners) {
        try {
          listener(code, signal);
        } catch {
          // Ignore listener errors during process exit
        }
      }
    });

    const startupDeadline = Date.now() + 15_000;
    const minWaitUntil = Date.now() + 150;
    while (true) {
      if (options.signal?.aborted) {
        throw createAbortError(options.signal);
      }
      if (spawnError !== null) {
        throw spawnError;
      }
      if (exited || (child.pid === undefined && Date.now() >= minWaitUntil)) {
        try {
          await awaitBoundedDrain(stderrDrained.promise, STDIO_DRAIN_BOUND_MS, options.signal);
        } finally {
          cleanupStdioListeners();
        }
        flushStderrDecoder();
        throw new Error(
          `Headless Chrome exited immediately on startup (code=${String(exitCode)}, signal=${String(exitSignal)}).\n${stderrLines.join('')}`,
        );
      }
      if (child.pid !== undefined && resolvedDebugPort !== null && Date.now() >= minWaitUntil) {
        break;
      }
      if (Date.now() >= startupDeadline) {
        cleanupStdioListeners();
        flushStderrDecoder();
        throw new Error(
          `Timed out waiting for Headless Chrome DevTools port on stderr.\n${stderrLines.join('')}`,
        );
      }
      await sleep(25, options.signal);
    }

    stderrDrained.dispose();
    const pid = child.pid;
    const debugPort = resolvedDebugPort;
    let stopped = false;
    let stopPromise: Promise<void> | null = null;

    const isAlive = (): boolean => !exited && !stopped;

    const onExit = (
      listener: (code: number | null, signal: string | null) => void,
    ): (() => void) => {
      if (exited) {
        listener(exitCode, exitSignal);
        return () => {
          // Already exited
        };
      }
      exitListeners.add(listener);
      return () => {
        exitListeners.delete(listener);
      };
    };

    const stop = (): Promise<void> => {
      if (stopPromise !== null) {
        return stopPromise;
      }
      stopped = true;
      stopPromise = (async (): Promise<void> => {
        try {
          exitListeners.clear();
          // [R117-4] Mirror ensureViteServer().stop() by guarding killProcessTree with !exited so
          // already-exited Chrome processes skip synchronous taskkill overhead and PID-reuse risk
          // while still running waitForPortClosed + profile lock settle before rmSync(profileDir).
          if (pid !== undefined && !exited) {
            killProcessTree(pid);
          }
          await waitForPortClosed(debugPort, 3_000);
          await sleep(200);
          try {
            rmSync(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
          } catch {
            // Best-effort cleanup; Chrome profile locks on Windows can lag briefly
          }
        } finally {
          cleanupStdioListeners?.();
        }
      })();
      return stopPromise;
    };

    return {
      pid,
      debugPort,
      profileDir,
      chromeFlags: args,
      isAlive,
      onExit,
      stop,
    };
  } catch (startupErr) {
    cleanupStdioListeners?.();
    if (child?.pid !== undefined && !exited) {
      try {
        killProcessTree(child.pid);
      } catch {
        // Best-effort process cleanup
      }
    }
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    } catch {
      // Never allow profile cleanup EBUSY to mask the original Chrome startup error
    }
    throw startupErr;
  }
}
