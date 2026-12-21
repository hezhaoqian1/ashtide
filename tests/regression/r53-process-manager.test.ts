import * as nodeChildProcess from 'node:child_process';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import * as nodeNet from 'node:net';
import {
  createConnection,
  createServer as createNetServer,
  type Socket as NetSocket,
} from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfigFromFile, resolveConfig } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { CdpClient, waitForPageTarget } from '../../tools/playtest/cdp.ts';
import {
  buildQaViteChildEnv,
  ensureViteServer,
  findFreePort,
  isPortListening,
  killProcessTree,
  launchHeadlessChrome,
  probeAshtideHttp,
  sanitizeTimeoutMs,
  waitForPortClosed,
  type EnsureViteServerOptions,
  type HeadlessChromeHandle,
  type ViteServerHandle,
} from '../../tools/playtest/process-manager.ts';
import {
  buildSanitizedGitEnv,
  createEndPhaseHeapTracker,
  DEFAULT_RUN_TIMEOUT_MS,
  finalizeEndHeapBeforeGetResult,
  getProjectRoot,
  normalizeRunOptions,
  readGitMetadata,
  resolveFinalPreGcCdpHeapMb,
} from '../../tools/playtest/runner.ts';
import viteQaConfig, {
  computePhaserSlimFingerprint,
  createViteQaConfig,
  QA_INSTANCE_HEADER,
  QA_PHASER_MODE_HEADER,
  QA_ROOT_HEADER,
  QA_SLIM_HASH_HEADER,
} from '../../tools/playtest/vite-qa.config.ts';
import { PHASER_SLIM_DEFINES } from '../../vite.config.ts';

const VALID_ASHTIDE_HTML =
  '<!doctype html><html><head><title>灰潮 · Ashtide</title></head><body><script type="module" src="/src/main.ts"></script></body></html>';
const FOREIGN_APP_HTML =
  '<!doctype html><html><head><title>Foreign Service</title></head><body><p>Not Ashtide</p></body></html>';

interface ManagedHttpServer {
  readonly server: Server;
  listen(port: number): Promise<number>;
  close(): Promise<void>;
}

interface NodeSocketLike {
  destroy(): void;
}

type HttpRequestWithSocket = IncomingMessage & {
  readonly socket?: NodeSocketLike | null;
};

type HttpResponseWithEvents = ServerResponse & {
  readonly socket?: NodeSocketLike | null;
  readonly writableEnded?: boolean;
  write(chunk: string): boolean;
  once(event: 'close', listener: () => void): unknown;
};

interface NetSocketRuntime extends NetSocket {
  readonly connecting?: boolean;
}

interface NetSocketPrototypeLike {
  setTimeout(this: NetSocketRuntime, timeoutMs: number, callback?: () => void): NetSocketRuntime;
  destroy(this: NetSocketRuntime, error?: Error): NetSocketRuntime;
}

interface NetModuleWithSocketCtor {
  readonly Socket: { readonly prototype: NetSocketPrototypeLike };
}

function getNetSocketPrototype(): NetSocketPrototypeLike {
  return (nodeNet as unknown as NetModuleWithSocketCtor).Socket.prototype;
}

interface ChildProcessRuntime {
  readonly pid?: number;
}

interface ChildProcessPrototypeLike {
  emit(this: ChildProcessRuntime, event: string | symbol, ...args: unknown[]): boolean;
}

interface ChildProcessModuleWithCtor {
  readonly ChildProcess: { readonly prototype: ChildProcessPrototypeLike };
}

function getChildProcessPrototype(): ChildProcessPrototypeLike {
  return (nodeChildProcess as unknown as ChildProcessModuleWithCtor).ChildProcess.prototype;
}

interface EarlyExitChildTracker {
  setChildPid(pid: number): void;
  getChildPid(): number | null;
  startOsExitWatch(timeoutMs?: number): void;
  isPostExitReady(): boolean;
  getExitTimestamp(): number;
  waitForExitEvent(timeoutMs?: number): Promise<boolean>;
  waitForOsExit(): Promise<boolean>;
  isOsExitConfirmed(): boolean;
  restore(): void;
}

function createEarlyExitChildTracker(): EarlyExitChildTracker {
  let childPid: number | null = null;
  let osExitConfirmed = false;
  let osExitPromise: Promise<boolean> | null = null;
  const exitedAtByPid = new Map<number, number>();
  const exitWaitersByPid = new Map<number, Set<(exited: boolean) => void>>();

  const childProcessProto = getChildProcessPrototype();
  const origChildEmit = childProcessProto.emit;
  const emitSpy = vi.spyOn(childProcessProto, 'emit').mockImplementation(function (
    this: ChildProcessRuntime,
    event: string | symbol,
    ...args: unknown[]
  ) {
    // [R87-3] Invoke original emit first so ensureViteServer's child.once('exit') flips
    // exited=true synchronously before isPostExitReady() unlocks post-exit 503 counting.
    const result = origChildEmit.call(this, event, ...args);
    if (event === 'exit' && typeof this.pid === 'number' && !exitedAtByPid.has(this.pid)) {
      exitedAtByPid.set(this.pid, Date.now());
      const waiters = exitWaitersByPid.get(this.pid);
      if (waiters !== undefined) {
        exitWaitersByPid.delete(this.pid);
        for (const notify of waiters) {
          notify(true);
        }
      }
    }
    return result;
  });

  return {
    setChildPid(pid: number): void {
      if (Number.isInteger(pid) && pid > 0) {
        childPid = pid;
      }
    },
    getChildPid(): number | null {
      return childPid;
    },
    startOsExitWatch(timeoutMs = 6_000): void {
      if (childPid === null || osExitPromise !== null) {
        return;
      }
      const pidToWatch = childPid;
      osExitPromise = waitForProcessExit(pidToWatch, timeoutMs).then((dead) => {
        osExitConfirmed = dead;
        return dead;
      });
    },
    isPostExitReady(): boolean {
      return childPid !== null && exitedAtByPid.has(childPid);
    },
    getExitTimestamp(): number {
      if (childPid === null) {
        return 0;
      }
      return exitedAtByPid.get(childPid) ?? 0;
    },
    waitForExitEvent(timeoutMs = 6_000): Promise<boolean> {
      if (childPid === null) {
        return Promise.resolve(false);
      }
      const pidToWatch = childPid;
      if (exitedAtByPid.has(pidToWatch)) {
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolveWait) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const finish = (exited: boolean): void => {
          if (settled) {
            return;
          }
          settled = true;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          const waiters = exitWaitersByPid.get(pidToWatch);
          if (waiters !== undefined) {
            waiters.delete(finish);
            if (waiters.size === 0) {
              exitWaitersByPid.delete(pidToWatch);
            }
          }
          resolveWait(exited);
        };
        let waiters = exitWaitersByPid.get(pidToWatch);
        if (waiters === undefined) {
          waiters = new Set<(exited: boolean) => void>();
          exitWaitersByPid.set(pidToWatch, waiters);
        }
        waiters.add(finish);
        timer = setTimeout(() => {
          finish(false);
        }, timeoutMs);
      });
    },
    async waitForOsExit(): Promise<boolean> {
      if (osExitPromise !== null) {
        return await osExitPromise;
      }
      if (childPid === null) {
        return false;
      }
      const dead = await waitForProcessExit(childPid, 6_000);
      osExitConfirmed = dead;
      return dead;
    },
    isOsExitConfirmed(): boolean {
      return osExitConfirmed;
    },
    restore(): void {
      emitSpy.mockRestore();
      for (const waiters of exitWaitersByPid.values()) {
        for (const notify of waiters) {
          notify(false);
        }
      }
      exitWaitersByPid.clear();
    },
  };
}

interface PostKillPortCloseObserver {
  markOwnershipResponseSent(): void;
  getProbeCount(): number;
  wasClosedAfterWaitProbe(): boolean;
}

function attachPostKillPortCloseObserver(options: {
  readonly server: ManagedHttpServer;
  readonly closeOnProbe: boolean;
  readonly getChildPid: () => number | null;
}): PostKillPortCloseObserver {
  let ownershipResponseSent = false;
  let waitForPortClosedProbeCount = 0;
  let portClosedAfterWaitProbe = false;

  (options.server.server as HttpServerWithConnectionEvents).on?.('connection', () => {
    if (!ownershipResponseSent) {
      return;
    }
    waitForPortClosedProbeCount += 1;
    if (options.closeOnProbe && !portClosedAfterWaitProbe && waitForPortClosedProbeCount >= 2) {
      const pid = options.getChildPid();
      if (pid !== null && !isProcessAlive(pid)) {
        portClosedAfterWaitProbe = true;
        void options.server.close();
      }
    }
  });

  return {
    markOwnershipResponseSent(): void {
      ownershipResponseSent = true;
    },
    getProbeCount(): number {
      return waitForPortClosedProbeCount;
    },
    wasClosedAfterWaitProbe(): boolean {
      return portClosedAfterWaitProbe;
    },
  };
}

function scheduleMicrotask(callback: () => void): () => void {
  let cancelled = false;
  queueMicrotask(() => {
    if (!cancelled) {
      callback();
    }
  });
  return () => {
    cancelled = true;
  };
}

async function flushMicrotasks(ticks = 16): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

type HttpServerWithConnectionEvents = Server & {
  on?: (event: 'connection', listener: (socket: NetSocket) => void) => void;
  closeAllConnections?: () => void;
};

function createManagedHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): ManagedHttpServer {
  const acceptedSockets = new Set<NetSocket>();
  const server = createServer((req, res) => {
    handler(req, res);
  });
  (server as HttpServerWithConnectionEvents).on?.('connection', (sock) => {
    acceptedSockets.add(sock);
    sock.on('error', () => {
      // Ignore transient client disconnect/reset errors (e.g. ECONNRESET from TCP listen probes)
    });
    sock.once('close', () => {
      acceptedSockets.delete(sock);
    });
  });

  let closed = false;
  let listening = false;

  return {
    server,
    listen(port: number): Promise<number> {
      return new Promise<number>((resolvePort, rejectPort) => {
        server.once('error', rejectPort);
        server.listen(port, '127.0.0.1', () => {
          listening = true;
          const addr = server.address();
          if (addr === null || typeof addr === 'string') {
            rejectPort(new Error('Failed to resolve bound HTTP test server port'));
            return;
          }
          resolvePort(addr.port);
        });
      });
    },
    async close(): Promise<void> {
      if (closed || !listening) {
        return;
      }
      closed = true;
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        for (const sock of acceptedSockets) {
          sock.destroy();
        }
        acceptedSockets.clear();
        (server as HttpServerWithConnectionEvents).closeAllConnections?.();
      });
    },
  };
}

const CHILD_PID_MARKER_FILE = 'child-pid.txt';

function createFakeViteProjectRoot(viteScriptSource: string): string {
  const fakeRoot = mkdtempSync(join(tmpdir(), 'ashtide-r53-pm-'));
  const viteBinDir = join(fakeRoot, 'node_modules', 'vite', 'bin');
  mkdirSync(viteBinDir, { recursive: true });
  writeFileSync(join(viteBinDir, 'vite.js'), viteScriptSource, 'utf8');
  return fakeRoot;
}

function readChildPidMarker(fakeRoot: string): number | null {
  const pidPath = join(fakeRoot, CHILD_PID_MARKER_FILE);
  if (!existsSync(pidPath)) {
    return null;
  }
  const parsed = Number(readFileSync(pidPath, 'utf8').trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForProcessExit(pid: number, timeoutMs = 6_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!isProcessAlive(pid)) {
      return true;
    }
    if (Date.now() >= deadline) {
      return false;
    }
    await new Promise<void>((r) => setTimeout(r, 25));
  }
}

async function waitForSignalPromise(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise.then(() => true),
      new Promise<boolean>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout(false), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function getErrorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return null;
  }
  const code = (err as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

function isAddrInUseError(err: unknown): boolean {
  if (getErrorCode(err) === 'EADDRINUSE') {
    return true;
  }
  return err instanceof Error && err.message.includes('EADDRINUSE');
}

function isTransientPortStealError(err: unknown, targetPort: number): boolean {
  return (
    isAddrInUseError(err) ||
    (err instanceof Error &&
      (err.message.includes(`Port ${targetPort} is already occupied`) ||
        err.message.includes(`Port ${targetPort} is occupied`)))
  );
}

async function withRetryableFreePort<T>(
  run: (targetPort: number) => Promise<T>,
  maxAttempts = 5,
): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const targetPort = await findFreePort();
    try {
      return await run(targetPort);
    } catch (err) {
      lastErr = err;
      if (!isTransientPortStealError(err, targetPort) || attempt === maxAttempts) {
        throw err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function findConfirmedClosedPort(maxAttempts = 5): Promise<number> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const candidatePort = await findFreePort();
    if (!(await isPortListening(candidatePort, '127.0.0.1', 400))) {
      return candidatePort;
    }
  }
  throw new Error(`Failed to allocate a confirmed closed TCP port after ${maxAttempts} attempts`);
}

function extractFetchRequestUrl(input: unknown): string | null {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  if (typeof input === 'object' && input !== null && 'url' in input) {
    const urlValue = (input as { readonly url: unknown }).url;
    return typeof urlValue === 'string' ? urlValue : null;
  }
  return null;
}

/**
 * [R92-3] Refreshes a non-aborted production probe timeout signal inside `fetchSpy` wrappers so
 * Windows scheduling jitter cannot cause spurious `status: 0` aborts on loopback probes, while
 * preserving missing/already-aborted signals and explicit live caller `AbortSignal` propagation.
 *
 * [R99-2] Because this replaces `init.signal` with a test-constructed composite signal, tests
 * asserting in-flight caller `AbortSignal` propagation MUST either widen production's timeout via
 * `createProbeAbortSignalObserver` (passing production's genuine `init.signal` straight to
 * `fetch`) or verify production's pre-refresh `AbortSignal.any([timeoutSignal, callerSignal])`
 * wiring via `expectProductionCompositeProbeSignal`.
 *
 * [R101-3] If a production probe timeout ALREADY expired with `TimeoutError` purely due to a
 * pre-fetch Windows scheduling stall while a live `callerSignal` is NOT aborted, refresh it with
 * `AbortSignal.any([AbortSignal.timeout(timeoutMs), callerSignal])` so `fetch` still reaches the
 * test server instead of rejecting pre-fetch. NEVER refresh when `callerSignal?.aborted` is `true`
 * or when `originalSignal` aborted for a non-`TimeoutError` reason.
 */
function refreshNonAbortedProbeSignalInit(
  init: RequestInit | undefined,
  callerSignal?: AbortSignal,
  timeoutMs = 5_000,
): RequestInit | undefined {
  const originalSignal = init?.signal instanceof AbortSignal ? init.signal : null;
  if (originalSignal === null) {
    return init;
  }
  if (originalSignal.aborted) {
    const canRefreshPreFetchTimeout =
      callerSignal !== undefined &&
      !callerSignal.aborted &&
      isTimeoutErrorReason(originalSignal.reason);
    if (!canRefreshPreFetchTimeout) {
      return init;
    }
  }
  const refreshedTimeout = AbortSignal.timeout(timeoutMs);
  return {
    ...init,
    signal:
      callerSignal !== undefined && !callerSignal.aborted
        ? AbortSignal.any([refreshedTimeout, callerSignal])
        : refreshedTimeout,
  };
}

interface ProbeAbortSignalObserver {
  readonly timeoutMsBySignal: ReadonlyMap<AbortSignal, number>;
  readonly appliedTimeoutMsBySignal: ReadonlyMap<AbortSignal, number>;
  readonly composedSignalsByResult: ReadonlyMap<AbortSignal, readonly AbortSignal[]>;
  readonly observedTimeoutsMs: readonly number[];
  restore(): void;
}

/**
 * [R99-2] Observes production `AbortSignal.timeout` and `AbortSignal.any` wiring directly and
 * optionally widens targeted probe timeout values (passing all other timeout values through
 * unchanged) so `probeAshtideHttp` itself constructs the genuine composite signal passed to
 * `fetch` without replacing `init.signal` in a `fetchSpy` wrapper.
 */
function createProbeAbortSignalObserver(options?: {
  readonly widenTimeoutsMs?: readonly number[];
  readonly widenPredicate?: (ms: number) => boolean;
  readonly widenedTimeoutMs?: number;
}): ProbeAbortSignalObserver {
  const realAbortTimeout = AbortSignal.timeout.bind(AbortSignal);
  const realAbortCompose = AbortSignal.any.bind(AbortSignal);
  const widenTargets = new Set<number>(options?.widenTimeoutsMs ?? []);
  const widenPredicate = options?.widenPredicate;
  const widenedTimeoutMs = options?.widenedTimeoutMs ?? 5_000;
  const timeoutMsBySignal = new Map<AbortSignal, number>();
  const appliedTimeoutMsBySignal = new Map<AbortSignal, number>();
  const composedSignalsByResult = new Map<AbortSignal, readonly AbortSignal[]>();
  const observedTimeoutsMs: number[] = [];

  const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
    observedTimeoutsMs.push(ms);
    const shouldWiden =
      widenTargets.has(ms) || (widenPredicate !== undefined && widenPredicate(ms));
    const appliedMs = shouldWiden ? widenedTimeoutMs : ms;
    const signal = realAbortTimeout(appliedMs);
    timeoutMsBySignal.set(signal, ms);
    appliedTimeoutMsBySignal.set(signal, appliedMs);
    return signal;
  });

  const composeSpy = vi
    .spyOn(AbortSignal, 'any')
    .mockImplementation((signals: Iterable<AbortSignal>) => {
      const capturedSignals = Array.from(signals);
      const composite = realAbortCompose(capturedSignals);
      composedSignalsByResult.set(composite, capturedSignals);
      return composite;
    });

  return {
    timeoutMsBySignal,
    appliedTimeoutMsBySignal,
    composedSignalsByResult,
    observedTimeoutsMs,
    restore(): void {
      composeSpy.mockRestore();
      timeoutSpy.mockRestore();
    },
  };
}

/**
 * [R101-3] Couples live-poll retry timeout widening directly to server-observed Probe #1 arrival
 * so Probe #1 (and any retry following a pre-arrival Windows timeout) stays un-widened at 1500ms
 * until the server actually receives Probe #1, while widening Probe #2+ and `stop()`'s 1000ms
 * ownership probe to prevent Windows scheduling-jitter flakes.
 */
function createLivePollRetryWidenPredicate(
  getLivePollProbeRequests: () => number,
): (ms: number) => boolean {
  return (ms) => ms === 1_000 || (ms === 1_500 && getLivePollProbeRequests() >= 1);
}

function getAppliedTimeoutsForRawMs(
  observer: ProbeAbortSignalObserver,
  rawMs: number,
): number[] {
  const applied: number[] = [];
  for (const [signal, observedMs] of observer.timeoutMsBySignal.entries()) {
    if (observedMs === rawMs) {
      const appliedMs = observer.appliedTimeoutMsBySignal.get(signal);
      if (appliedMs !== undefined) {
        applied.push(appliedMs);
      }
    }
  }
  return applied;
}

function expectProductionCompositeProbeSignal(options: {
  readonly observer: ProbeAbortSignalObserver;
  readonly signal: AbortSignal | null;
  readonly callerSignal: AbortSignal;
  readonly expectedTimeoutMs: number | { readonly min: number; readonly max: number };
  readonly expectedAppliedTimeoutMs?: number | { readonly min: number; readonly max: number };
  readonly label?: string;
}): void {
  const { observer, signal, callerSignal, expectedTimeoutMs, expectedAppliedTimeoutMs, label } =
    options;
  expect(signal, label).not.toBeNull();
  expect(signal, label).not.toBe(callerSignal);
  const composedSignals =
    signal !== null ? observer.composedSignalsByResult.get(signal) : undefined;
  expect(composedSignals, label).toBeDefined();
  expect(composedSignals!, label).toContain(callerSignal);
  const timeoutComponents = composedSignals!.filter((component) =>
    observer.timeoutMsBySignal.has(component),
  );
  expect(timeoutComponents.length, label).toBe(1);
  const timeoutComponent = timeoutComponents[0];
  expect(timeoutComponent, label).toBeDefined();
  const observedTimeoutMs =
    timeoutComponent !== undefined ? observer.timeoutMsBySignal.get(timeoutComponent) : undefined;
  expect(observedTimeoutMs, label).toBeDefined();
  if (typeof expectedTimeoutMs === 'number') {
    expect(observedTimeoutMs, label).toBe(expectedTimeoutMs);
  } else {
    expect(observedTimeoutMs!, label).toBeGreaterThanOrEqual(expectedTimeoutMs.min);
    expect(observedTimeoutMs!, label).toBeLessThanOrEqual(expectedTimeoutMs.max);
  }
  if (expectedAppliedTimeoutMs !== undefined) {
    const appliedTimeoutMs =
      timeoutComponent !== undefined
        ? observer.appliedTimeoutMsBySignal.get(timeoutComponent)
        : undefined;
    expect(appliedTimeoutMs, label).toBeDefined();
    if (typeof expectedAppliedTimeoutMs === 'number') {
      expect(appliedTimeoutMs, label).toBe(expectedAppliedTimeoutMs);
    } else {
      expect(appliedTimeoutMs!, label).toBeGreaterThanOrEqual(expectedAppliedTimeoutMs.min);
      expect(appliedTimeoutMs!, label).toBeLessThanOrEqual(expectedAppliedTimeoutMs.max);
    }
  }
}

function isTimeoutErrorReason(reason: unknown): boolean {
  return (
    typeof reason === 'object' &&
    reason !== null &&
    'name' in reason &&
    (reason as { readonly name?: unknown }).name === 'TimeoutError'
  );
}

type SlimHashCheckMode = 'stale' | 'missing-header' | 'blank-header' | 'matching';

function resolveAdvertisedSlimHash(
  mode: SlimHashCheckMode,
  expectedSlimHash: string,
  staleHash: string,
): string | null {
  if (mode === 'stale') {
    return staleHash;
  }
  if (mode === 'blank-header') {
    return '   ';
  }
  if (mode === 'matching') {
    return expectedSlimHash;
  }
  return null;
}

function buildSlimQaResponseHeaders(options: {
  readonly qaRoot: string;
  readonly instanceId: string;
  readonly slimHash: string | null;
}): Record<string, string> {
  return {
    Connection: 'close',
    'Content-Type': 'text/html; charset=utf-8',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    [QA_ROOT_HEADER]: options.qaRoot,
    [QA_INSTANCE_HEADER]: options.instanceId,
    [QA_PHASER_MODE_HEADER]: 'slim',
    ...(options.slimHash !== null ? { [QA_SLIM_HASH_HEADER]: options.slimHash } : {}),
  };
}

function createSlimWorkspaceFakeRoot(
  viteScriptSource: string,
  slimModuleSource: string,
): {
  readonly fakeRoot: string;
  readonly fakeRootResolved: string;
  readonly slimFilePath: string;
  readonly expectedSlimHash: string;
} {
  const fakeRoot = createFakeViteProjectRoot(viteScriptSource);
  mkdirSync(join(fakeRoot, 'tools', 'release'), { recursive: true });
  const slimFilePath = join(fakeRoot, 'tools', 'release', 'phaser-slim-test.cjs');
  writeFileSync(slimFilePath, slimModuleSource, 'utf8');
  const fakeRootResolved = resolve(fakeRoot);
  const expectedSlimHash = computePhaserSlimFingerprint(fakeRootResolved, 'slim');
  return { fakeRoot, fakeRootResolved, slimFilePath, expectedSlimHash };
}

function findLatestFetchSignalForPort(
  calls: ReadonlyArray<readonly unknown[]>,
  port: number,
): AbortSignal | null {
  const exactOrigin = `http://127.0.0.1:${port}`;
  const originPrefix = `${exactOrigin}/`;
  for (let idx = calls.length - 1; idx >= 0; idx -= 1) {
    const call = calls[idx];
    if (call === undefined) {
      continue;
    }
    const requestUrl = extractFetchRequestUrl(call[0]);
    if (
      requestUrl === null ||
      (requestUrl !== exactOrigin && !requestUrl.startsWith(originPrefix))
    ) {
      continue;
    }
    const init = call[1];
    if (typeof init === 'object' && init !== null && 'signal' in init) {
      const candidateSignal = (init as { readonly signal?: unknown }).signal;
      if (candidateSignal instanceof AbortSignal) {
        return candidateSignal;
      }
    }
    return null;
  }
  return null;
}

function findTimeoutMsForAbortSignal(
  calls: ReadonlyArray<readonly unknown[]>,
  results: ReadonlyArray<{ readonly type: string; readonly value?: unknown }>,
  targetSignal: AbortSignal,
): number | null {
  for (let idx = Math.min(calls.length, results.length) - 1; idx >= 0; idx -= 1) {
    const result = results[idx];
    if (result?.type === 'return' && result.value === targetSignal) {
      const timeoutArg = calls[idx]?.[0];
      return typeof timeoutArg === 'number' ? timeoutArg : null;
    }
  }
  return null;
}

function snapshotAndClearEnvKeys(canonicalKeys: readonly string[]): () => void {
  const targets = new Set(canonicalKeys.map((key) => key.toUpperCase()));
  const saved: Array<readonly [string, string]> = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (targets.has(key.toUpperCase()) && value !== undefined) {
      saved.push([key, value]);
      delete process.env[key];
    }
  }
  return () => {
    for (const key of Object.keys(process.env)) {
      if (targets.has(key.toUpperCase())) {
        delete process.env[key];
      }
    }
    for (const [key, value] of saved) {
      process.env[key] = value;
    }
  };
}

describe('R53-P Process-Manager & Runner Hardening Regressions', () => {
  it('[R53-3] probeAshtideHttp reads X-Ashtide-Qa-Instance cleanly and createViteQaConfig emits it when ASHTIDE_QA_INSTANCE is set', async () => {
    const expectedRoot = resolve(getProjectRoot());

    // 1. Pure factory preserves COOP/COEP/X-Ashtide-Qa-Root and emits X-Ashtide-Qa-Instance only when set
    const prevEnvInstance = process.env['ASHTIDE_QA_INSTANCE'];
    try {
      delete process.env['ASHTIDE_QA_INSTANCE'];

      const withoutInstance = createViteQaConfig('16786', expectedRoot);
      expect(withoutInstance.server.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(withoutInstance.server.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(withoutInstance.server.headers['X-Ashtide-Qa-Root']).toBe(expectedRoot);
      expect(withoutInstance.server.headers['X-Ashtide-Qa-Instance']).toBeUndefined();
      expect(withoutInstance.preview.headers['X-Ashtide-Qa-Instance']).toBeUndefined();

      const blankInstance = createViteQaConfig('16786', expectedRoot, '   ');
      expect(blankInstance.server.headers['X-Ashtide-Qa-Instance']).toBeUndefined();
      expect(blankInstance.preview.headers['X-Ashtide-Qa-Instance']).toBeUndefined();

      const explicitInstance = createViteQaConfig('16786', expectedRoot, '  qa-explicit-42  ');
      expect(explicitInstance.server.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(explicitInstance.server.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(explicitInstance.server.headers['X-Ashtide-Qa-Root']).toBe(expectedRoot);
      expect(explicitInstance.server.headers['X-Ashtide-Qa-Instance']).toBe('qa-explicit-42');
      expect(explicitInstance.preview.headers['X-Ashtide-Qa-Instance']).toBe('qa-explicit-42');

      process.env['ASHTIDE_QA_INSTANCE'] = 'qa-env-inst-99';
      const fromEnvConfig = createViteQaConfig('16786', expectedRoot);
      expect(fromEnvConfig.server.headers['X-Ashtide-Qa-Instance']).toBe('qa-env-inst-99');
      expect(fromEnvConfig.preview.headers['X-Ashtide-Qa-Instance']).toBe('qa-env-inst-99');
    } finally {
      if (prevEnvInstance === undefined) {
        delete process.env['ASHTIDE_QA_INSTANCE'];
      } else {
        process.env['ASHTIDE_QA_INSTANCE'] = prevEnvInstance;
      }
    }

    // 2. probeAshtideHttp reads X-Ashtide-Qa-Instance over real HTTP (absent -> null, present -> exact string)
    let currentStatus = 200;
    let currentHeaders: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      ...createViteQaConfig('0', expectedRoot, '').server.headers,
    };

    const mockServer = createManagedHttpServer((_req, res) => {
      res.writeHead(currentStatus, { Connection: 'close', ...currentHeaders });
      res.end(VALID_ASHTIDE_HTML);
    });

    try {
      const boundPort = await mockServer.listen(0);
      const baseUrl = `http://127.0.0.1:${boundPort}`;

      const absentProbe = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
      expect(absentProbe.ok).toBe(true);
      expect(absentProbe.isAshtide).toBe(true);
      expect(absentProbe.hasCrossOriginIsolation).toBe(true);
      expect(absentProbe.matchesQaRoot).toBe(true);
      expect(absentProbe.instanceId).toBeNull();

      currentHeaders = {
        'Content-Type': 'text/html; charset=utf-8',
        ...createViteQaConfig('0', expectedRoot, 'qa-sibling-alpha-7').server.headers,
      };
      const presentProbe = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
      expect(presentProbe.ok).toBe(true);
      expect(presentProbe.isAshtide).toBe(true);
      expect(presentProbe.hasCrossOriginIsolation).toBe(true);
      expect(presentProbe.matchesQaRoot).toBe(true);
      expect(presentProbe.instanceId).toBe('qa-sibling-alpha-7');

      // [R84-1] Non-2xx responses (404/500/503) still preserve X-Ashtide-Qa-Instance (trimmed)
      // while keeping ok/isAshtide/hasCrossOriginIsolation/qaRoot/matchesQaRoot/phaserMode cleared.
      for (const non2xxStatus of [404, 500, 503] as const) {
        currentStatus = non2xxStatus;
        currentHeaders = {
          'Content-Type': 'text/plain; charset=utf-8',
          ...createViteQaConfig('0', expectedRoot, 'qa-sibling-alpha-7').server.headers,
          [QA_INSTANCE_HEADER]: '  qa-sibling-alpha-7  ',
        };
        const errProbe = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
        expect(errProbe.ok, `status=${non2xxStatus}`).toBe(false);
        expect(errProbe.isAshtide, `status=${non2xxStatus}`).toBe(false);
        expect(errProbe.hasCrossOriginIsolation, `status=${non2xxStatus}`).toBe(false);
        expect(errProbe.qaRoot, `status=${non2xxStatus}`).toBeNull();
        expect(errProbe.matchesQaRoot, `status=${non2xxStatus}`).toBe(false);
        expect(errProbe.phaserMode, `status=${non2xxStatus}`).toBeNull();
        expect(errProbe.status, `status=${non2xxStatus}`).toBe(non2xxStatus);
        expect(errProbe.instanceId, `status=${non2xxStatus}`).toBe('qa-sibling-alpha-7');
      }

      // Non-2xx without or with blank X-Ashtide-Qa-Instance -> instanceId: null
      const blankHeaderCases: readonly Record<string, string>[] = [
        { 'Content-Type': 'text/plain; charset=utf-8' },
        { 'Content-Type': 'text/plain; charset=utf-8', [QA_INSTANCE_HEADER]: '   ' },
      ];
      for (const blankHeaders of blankHeaderCases) {
        currentStatus = 500;
        currentHeaders = blankHeaders;
        const missingErrProbe = await probeAshtideHttp(baseUrl, 2_000, expectedRoot);
        expect(missingErrProbe.ok).toBe(false);
        expect(missingErrProbe.status).toBe(500);
        expect(missingErrProbe.instanceId).toBeNull();
      }
    } finally {
      await mockServer.close();
    }
  }, 20_000);

  it('[R53-3][R54-5][R55-5] ensureViteServer never claims ownedByUs=true when a sibling QA server wins the race and reuses it in <4000ms', async () => {
    const siblingInstanceId = 'qa-sibling-winner-live';

    let siblingServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;

    try {
      let fakeRootResolved = '';
      let first200SentAt = 0;
      let portCloseObserver: PostKillPortCloseObserver | null = null;
      siblingServer = createManagedHttpServer((_req, res) => {
        if (first200SentAt === 0) {
          first200SentAt = Date.now();
        }
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': siblingInstanceId,
          [QA_PHASER_MODE_HEADER]: 'slim',
        });
        res.end(VALID_ASHTIDE_HTML);
        portCloseObserver?.markOwnershipResponseSent();
      });
      portCloseObserver = attachPostKillPortCloseObserver({
        server: siblingServer,
        closeOnProbe: false,
        getChildPid: () => childPid,
      });

      const siblingPort = await siblingServer.listen(0);
      const markerFileName = 'seen-instance.txt';
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(markerFileName)}), process.env.ASHTIDE_QA_INSTANCE || '', 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${siblingPort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      const handle = await ensureViteServer(fakeRoot, 0);
      const resolvedAt = Date.now();
      const elapsedMs = resolvedAt - startedAt;

      expect(handle.ownedByUs).toBe(false);
      expect(handle.pid).toBeNull();
      expect(handle.port).toBe(siblingPort);
      expect(handle.baseUrl).toBe(`http://127.0.0.1:${siblingPort}`);
      expect(handle.reusePath).toBe('live-poll');
      expect(first200SentAt).toBeGreaterThan(0);
      expect(portCloseObserver.getProbeCount()).toBe(0);
      expect(Math.max(0, resolvedAt - first200SentAt)).toBeLessThan(4_000);
      expect(elapsedMs).toBeLessThan(8_000);

      childPid = readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      expect(childPid!).toBeGreaterThan(0);
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);

      const markerPath = join(fakeRoot, markerFileName);
      expect(existsSync(markerPath)).toBe(true);
      const childInstanceId = readFileSync(markerPath, 'utf8').trim();
      expect(childInstanceId.length).toBeGreaterThan(0);
      expect(childInstanceId).not.toBe(siblingInstanceId);

      // [R96-5A] Stopping a reused handle must never disturb or wait on the sibling QA server (5s waitForPortClosed sentinel)
      const stopStart = Date.now();
      await handle.stop();
      expect(Date.now() - stopStart).toBeLessThan(2_500);

      const afterStopProbe = await probeAshtideHttp(handle.baseUrl, 1_500, fakeRootResolved);
      expect(afterStopProbe.ok).toBe(true);
      expect(afterStopProbe.instanceId).toBe(siblingInstanceId);
    } finally {
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await siblingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R53-3][R54-5][R56-3][R57-8][R58-2] ensureViteServer recovers cleanly via early-exit (EADDRINUSE) grace window after duplicate child exits and sibling QA server warms up', async () => {
    const siblingInstanceId = 'qa-sibling-winner-eaddrinuse';

    await withRetryableFreePort(async (targetPort) => {
      let siblingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const barrier: { release: (() => void) | null } = { release: null };
      const tracker = createEarlyExitChildTracker();

      try {
        let fakeRootResolved = '';
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let saw200AfterChildExit = false;
        let first200SentAt = 0;
        let fallbackTriggered = false;

        const respond200 = (res: ServerResponse): void => {
          if (first200SentAt === 0) {
            first200SentAt = Date.now();
          }
          saw200AfterChildExit = true;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': siblingInstanceId,
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        };

        siblingServer = createManagedHttpServer((_req, res) => {
          const childExited = tracker.isPostExitReady();
          if (childExited && saw503AfterChildExit >= 2) {
            respond200(res);
            return;
          }
          if (childExited) {
            saw503AfterChildExit += 1;
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void siblingServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              tracker.startOsExitWatch(6_000);
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        let handle: Awaited<ReturnType<typeof ensureViteServer>>;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const resolvedAt = Date.now();
        const elapsedMs = resolvedAt - startedAt;
        const post200ResolveMs = Math.max(0, resolvedAt - first200SentAt);

        const childConfirmedDead = await tracker.waitForOsExit();
        const childPid = tracker.getChildPid();
        expect(childPid).not.toBeNull();
        expect(tracker.isPostExitReady()).toBe(true);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
        expect(fallbackTriggered).toBe(false);
        expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
        expect(saw200AfterChildExit).toBe(true);
        expect(first200SentAt).toBeGreaterThan(0);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(targetPort);
        expect(handle.reusePath).toBe('early-exit');
        // [R87-3][R94-3] Separate fast post-200 recovery (<4000ms, proving zero 5s waitForPortClosed
        // stall) from total cold-start + early-exit wall clock (<8000ms).
        expect(post200ResolveMs).toBeLessThan(4_000);
        expect(elapsedMs).toBeLessThan(8_000);
        await handle.stop();
      } finally {
        tracker.restore();
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        const childPid = tracker.getChildPid();
        if (!tracker.isOsExitConfirmed() && childPid !== null) {
          killProcessTree(childPid);
        }
        await siblingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 20_000);

  it('[R53-3][R54-5] ensureViteServer sets ownedByUs=true for matching instanceId and closes the port on stop()', async () => {
    let fakeRoot: string | null = null;
    let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;

    try {
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          'const server = http.createServer((_req, res) => {',
          '  res.writeHead(200, {',
          "    Connection: 'close',",
          "    'Content-Type': 'text/html; charset=utf-8',",
          "    'Cross-Origin-Opener-Policy': 'same-origin',",
          "    'Cross-Origin-Embedder-Policy': 'require-corp',",
          "    'X-Ashtide-Qa-Root': process.env.ASHTIDE_QA_ROOT || '',",
          "    'X-Ashtide-Qa-Instance': process.env.ASHTIDE_QA_INSTANCE || '',",
          "    'X-Ashtide-Qa-Phaser-Mode': process.env.ASHTIDE_PHASER_MODE || '',",
          '  });',
          `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
          '});',
          "server.listen(0, '127.0.0.1', () => {",
          '  const addr = server.address();',
          "  if (addr && typeof addr !== 'string') {",
          "    process.stdout.write('  Local:   http://127.0.0.1:' + addr.port + '/\\n');",
          '  }',
          '});',
        ].join('\n'),
      );

      handle = await ensureViteServer(fakeRoot, 0);
      expect(handle.ownedByUs).toBe(true);
      expect(typeof handle.pid).toBe('number');
      expect(handle.port).toBeGreaterThan(0);
      expect(handle.reusePath).toBeUndefined();

      const boundPort = handle.port;
      const liveProbe = await probeAshtideHttp(handle.baseUrl, 1_500, resolve(fakeRoot));
      expect(liveProbe.ok).toBe(true);
      expect(typeof liveProbe.instanceId).toBe('string');
      expect(liveProbe.instanceId!.length).toBeGreaterThan(0);

      await handle.stop();
      handle = null;
      expect(await isPortListening(boundPort, '127.0.0.1', 400)).toBe(false);
    } finally {
      if (handle !== null) {
        await handle.stop();
      }
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R53-3][R54-5] failed spawn / immediate exit while a foreign non-Ashtide server holds the port rejects in <4000ms (never stalls 5s in waitForPortClosed)', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let foreignServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let foreignServerBound = false;
      let saw503AfterChildExit = 0;
      let firstForeign200SentAt = 0;
      const tracker = createEarlyExitChildTracker();

      try {
        foreignServer = createManagedHttpServer((_req, res) => {
          const childExited = tracker.isPostExitReady();
          if (!childExited || saw503AfterChildExit < 2) {
            if (childExited) {
              saw503AfterChildExit += 1;
            }
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming up');
            return;
          }
          if (firstForeign200SentAt === 0) {
            firstForeign200SentAt = Date.now();
          }
          res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/html; charset=utf-8' });
          res.end(FOREIGN_APP_HTML);
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void foreignServer!
            .listen(targetPort)
            .then(() => {
              foreignServerBound = true;
              tracker.startOsExitWatch(6_000);
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => {",
            "    fs.writeSync(2, 'Error: Port already in use\\n');",
            '    process.exit(1);',
            '  });',
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        let rejectedAt = 0;
        try {
          await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          rejectedAt = Date.now();
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            (!foreignServerBound && isTransientPortStealError(err, targetPort))
          ) {
            throw serverBindError ?? err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const elapsedMs = rejectedAt - startedAt;
        const childExitedAt = tracker.getExitTimestamp();
        const postForeign200RejectMs = Math.max(0, rejectedAt - firstForeign200SentAt);
        const postExitRejectMs = Math.max(0, rejectedAt - childExitedAt);

        const childConfirmedDead = await tracker.waitForOsExit();
        const childPid = tracker.getChildPid();
        expect(foreignServerBound).toBe(true);
        expect(childPid).not.toBeNull();
        expect(tracker.isPostExitReady()).toBe(true);
        expect(childExitedAt).toBeGreaterThan(0);
        expect(childConfirmedDead).toBe(true);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
        expect(firstForeign200SentAt).toBeGreaterThan(0);
        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain('Vite exited early with code 1');
        expect(postForeign200RejectMs).toBeLessThan(4_000);
        expect(postExitRejectMs).toBeLessThan(4_000);
        expect(elapsedMs).toBeLessThan(8_000);
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(true);
      } finally {
        tracker.restore();
        const childPid = tracker.getChildPid();
        if (!tracker.isOsExitConfirmed() && childPid !== null) {
          killProcessTree(childPid);
        }
        await foreignServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 20_000);

  it('[R53-3][R54-5][R55-5] aborting startup while a foreign non-Ashtide server holds the port rejects in <4000ms (never stalls 5s in waitForPortClosed)', async () => {
    let foreignServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;

    try {
      const abortController = new AbortController();
      let abortedAt = 0;
      let httpRequestCount = 0;
      let tcpConnectionCount = 0;
      foreignServer = createManagedHttpServer((_req, res) => {
        httpRequestCount += 1;
        res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FOREIGN_APP_HTML);
        if (!abortController.signal.aborted) {
          abortedAt = Date.now();
          abortController.abort(new Error('r53 foreign port abort'));
        }
      });
      (foreignServer.server as HttpServerWithConnectionEvents).on?.('connection', () => {
        tcpConnectionCount += 1;
      });

      const foreignPort = await foreignServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${foreignPort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        await ensureViteServer(fakeRoot, 0, abortController.signal);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const rejectedAt = Date.now();
      const elapsedMs = rejectedAt - startedAt;

      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r53 foreign port abort');
      expect(abortedAt).toBeGreaterThan(0);
      expect(tcpConnectionCount).toBeGreaterThanOrEqual(1);
      expect(tcpConnectionCount).toBeLessThanOrEqual(httpRequestCount);
      expect(Math.max(0, rejectedAt - abortedAt)).toBeLessThan(4_000);
      expect(elapsedMs).toBeLessThan(8_000);
      expect(await isPortListening(foreignPort, '127.0.0.1', 400)).toBe(true);

      childPid = readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      expect(childPid!).toBeGreaterThan(0);
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);
    } finally {
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await foreignServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R84-D2][R55-5] ensureViteServer reuses an external matching QA Vite server without X-Ashtide-Qa-Instance header across live poll and early-exit races', async () => {
    // 1. Live readiness poll path: external same-root COOP/COEP server omits X-Ashtide-Qa-Instance (instanceId === null)
    {
      let externalServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let fakeRootResolved = '';
        let first200SentAt = 0;
        let portCloseObserver: PostKillPortCloseObserver | null = null;
        externalServer = createManagedHttpServer((_req, res) => {
          if (first200SentAt === 0) {
            first200SentAt = Date.now();
          }
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
          portCloseObserver?.markOwnershipResponseSent();
        });
        portCloseObserver = attachPostKillPortCloseObserver({
          server: externalServer,
          closeOnProbe: false,
          getChildPid: () => childPid,
        });

        const externalPort = await externalServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            `process.stdout.write('  Local:   http://127.0.0.1:${externalPort}/\\n');`,
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        const handle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(8_500));
        const resolvedAt = Date.now();
        const elapsedMs = resolvedAt - startedAt;

        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(externalPort);
        expect(handle.baseUrl).toBe(`http://127.0.0.1:${externalPort}`);
        expect(handle.reusePath).toBe('live-poll');
        expect(first200SentAt).toBeGreaterThan(0);
        expect(portCloseObserver.getProbeCount()).toBe(0);
        expect(Math.max(0, resolvedAt - first200SentAt)).toBeLessThan(4_000);
        expect(elapsedMs).toBeLessThan(8_000);

        childPid = readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        expect(childPid!).toBeGreaterThan(0);
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);

        await handle.stop();
        const afterStopProbe = await probeAshtideHttp(handle.baseUrl, 1_500, fakeRootResolved);
        expect(afterStopProbe.ok).toBe(true);
        expect(afterStopProbe.instanceId).toBeNull();
      } finally {
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await externalServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }

    // 2. Early-exit (EADDRINUSE) path: duplicate child exits after external headerless QA server binds targetPort
    await withRetryableFreePort(async (targetPort) => {
      let externalServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const barrier: { release: (() => void) | null } = { release: null };
      const tracker = createEarlyExitChildTracker();

      try {
        let fakeRootResolved = '';
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let saw200AfterChildExit = false;
        let first200SentAt = 0;
        let fallbackTriggered = false;

        const respond200 = (res: ServerResponse): void => {
          if (first200SentAt === 0) {
            first200SentAt = Date.now();
          }
          saw200AfterChildExit = true;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        };

        externalServer = createManagedHttpServer((_req, res) => {
          const childExited = tracker.isPostExitReady();
          if (childExited && saw503AfterChildExit >= 2) {
            respond200(res);
            return;
          }
          if (childExited) {
            saw503AfterChildExit += 1;
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void externalServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              tracker.startOsExitWatch(6_000);
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        let handle: Awaited<ReturnType<typeof ensureViteServer>>;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const resolvedAt = Date.now();
        const elapsedMs = resolvedAt - startedAt;
        const post200ResolveMs = Math.max(0, resolvedAt - first200SentAt);

        const childConfirmedDead = await tracker.waitForOsExit();
        const childPid = tracker.getChildPid();
        expect(childPid).not.toBeNull();
        expect(tracker.isPostExitReady()).toBe(true);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
        expect(fallbackTriggered).toBe(false);
        expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
        expect(saw200AfterChildExit).toBe(true);
        expect(first200SentAt).toBeGreaterThan(0);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(targetPort);
        expect(handle.reusePath).toBe('early-exit');
        // [R87-3][R94-3] Separate fast post-200 recovery (<4000ms, proving zero 5s waitForPortClosed
        // stall) from total cold-start + early-exit wall clock (<8000ms).
        expect(post200ResolveMs).toBeLessThan(4_000);
        expect(elapsedMs).toBeLessThan(8_000);
        await handle.stop();
      } finally {
        tracker.restore();
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        const childPid = tracker.getChildPid();
        if (!tracker.isOsExitConfirmed() && childPid !== null) {
          killProcessTree(childPid);
        }
        await externalServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 20_000);

  it('[R84-D2] aborting ensureViteServer after spawned child bound resolvedPort detects matching instanceId in stop() and waits for port close', async () => {
    let fakeOwnServer: ManagedHttpServer | null = null;
    let coordServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;

    try {
      let fakeRootResolved = '';
      let capturedInstanceId = '';
      let requestCount = 0;
      let ownershipProbeCount = 0;
      let portCloseObserver: PostKillPortCloseObserver | null = null;
      const abortController = new AbortController();

      fakeOwnServer = createManagedHttpServer((_req, res) => {
        requestCount += 1;
        if (requestCount === 1) {
          // Force main readiness poll to see ok=false (leaving boundByUs=false) and immediately abort before next poll.
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          abortController.abort(new Error('r84-d2 abort after bind'));
          return;
        }
        // Ownership probe inside stop() before killing pid: respond with our child's exact instanceId,
        // then let attachPostKillPortCloseObserver close the port only after killProcessTree kills
        // the child and waitForPortClosed performs >=2 real TCP probes.
        ownershipProbeCount += 1;
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': capturedInstanceId,
          [QA_PHASER_MODE_HEADER]: 'slim',
        });
        res.end(VALID_ASHTIDE_HTML);
        portCloseObserver?.markOwnershipResponseSent();
      });
      portCloseObserver = attachPostKillPortCloseObserver({
        server: fakeOwnServer,
        closeOnProbe: true,
        getChildPid: () => childPid,
      });

      const boundPort = await fakeOwnServer.listen(0);

      coordServer = createManagedHttpServer((req, res) => {
        const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
        capturedInstanceId = parsed.searchParams.get('instance') ?? '';
        const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
        if (Number.isInteger(parsedPid) && parsedPid > 0) {
          childPid = parsedPid;
        }
        res.writeHead(200, { Connection: 'close' });
        res.end('registered');
      });

      const coordPort = await coordServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const http = require('node:http');",
          "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
          `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
          '  res.resume();',
          "  res.on('end', () => {",
          `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
          '  });',
          "}).on('error', () => {});",
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        await ensureViteServer(fakeRoot, 0, abortController.signal);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const elapsedMs = Date.now() - startedAt;

      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r84-d2 abort after bind');
      expect(ownershipProbeCount).toBe(1);
      // Server closes strictly inside waitForPortClosed's >=2nd TCP probe AFTER child death,
      // eliminating any premature-timer false green under slow Windows taskkill.
      expect(portCloseObserver.getProbeCount()).toBeGreaterThanOrEqual(2);
      expect(portCloseObserver.wasClosedAfterWaitProbe()).toBe(true);
      expect(await isPortListening(boundPort, '127.0.0.1', 400)).toBe(false);
      expect(elapsedMs).toBeLessThan(8_000);

      expect(childPid).not.toBeNull();
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);
    } finally {
      if (!childConfirmedDead && childPid !== null) {
        killProcessTree(childPid);
      }
      await fakeOwnServer?.close();
      await coordServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R57-8][R80-3] early-exit grace window fast-fails on first non-503 probe after child exit on foreign non-Ashtide or mismatched-root servers (never waits 2.5s)', async () => {
    const scenarios: readonly {
      readonly label: string;
      readonly respond: (res: ServerResponse, otherRoot: string) => void;
    }[] = [
      {
        label: 'foreign-non-ashtide',
        respond: (res) => {
          res.writeHead(200, { Connection: 'close', 'Content-Type': 'text/html; charset=utf-8' });
          res.end(FOREIGN_APP_HTML);
        },
      },
      {
        label: 'mismatched-qa-root',
        respond: (res, otherRoot) => {
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': otherRoot,
            'X-Ashtide-Qa-Instance': 'qa-other-worktree',
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        },
      },
      {
        label: 'foreign-http-404',
        respond: (res) => {
          res.writeHead(404, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
        },
      },
      {
        label: 'foreign-http-500',
        respond: (res) => {
          res.writeHead(500, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal Server Error');
        },
      },
    ];

    for (const scenario of scenarios) {
      await withRetryableFreePort(async (targetPort) => {
        let occupierServer: ManagedHttpServer | null = null;
        let coordServer: ManagedHttpServer | null = null;
        let fakeRoot: string | null = null;
        let serverBindError: unknown = null;
        let firstNon503SentAt = 0;
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let fallbackTriggered = false;
        let totalProbes = 0;
        let probesAfterRelease = 0;
        let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
        const barrier: { release: (() => void) | null } = { release: null };
        const tracker = createEarlyExitChildTracker();

        try {
          const otherRoot = resolve(join(tmpdir(), `ashtide-other-root-${scenario.label}`));

          occupierServer = createManagedHttpServer((_req, res) => {
            totalProbes += 1;
            const childExited = tracker.isPostExitReady();
            if (!childExited || saw503AfterChildExit < 2) {
              if (!childExited) {
                saw503BeforeChildExit += 1;
              } else {
                saw503AfterChildExit += 1;
              }
              res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('warming up');
              if (barrier.release !== null) {
                const release = barrier.release;
                barrier.release = null;
                release();
              }
              return;
            }
            probesAfterRelease += 1;
            if (firstNon503SentAt === 0) {
              firstNon503SentAt = Date.now();
            }
            scenario.respond(res, otherRoot);
          });

          coordServer = createManagedHttpServer((req, res) => {
            const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
            const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
            tracker.setChildPid(parsedPid);
            void occupierServer!
              .listen(targetPort)
              .then(
                () =>
                  new Promise<void>((resolveBarrier) => {
                    if (saw503BeforeChildExit > 0) {
                      resolveBarrier();
                      return;
                    }
                    const finish = (fromFallback: boolean): void => {
                      if (fromFallback) {
                        fallbackTriggered = true;
                      }
                      if (releaseChildFallbackTimer !== null) {
                        clearTimeout(releaseChildFallbackTimer);
                        releaseChildFallbackTimer = null;
                      }
                      barrier.release = null;
                      resolveBarrier();
                    };
                    barrier.release = () => finish(false);
                    releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                  }),
              )
              .then(() => {
                tracker.startOsExitWatch(6_000);
                res.writeHead(200, { Connection: 'close' });
                res.end('bound');
              })
              .catch((err: unknown) => {
                serverBindError = err;
                res.writeHead(500, { Connection: 'close' });
                res.end(String(err));
              });
          });

          const coordPort = await coordServer.listen(0);
          fakeRoot = createFakeViteProjectRoot(
            [
              "const http = require('node:http');",
              `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
              '  res.resume();',
              "  res.on('end', () => {",
              "    process.stderr.write('Error: Port already in use\\n');",
              '    process.exit(1);',
              '  });',
              "}).on('error', () => process.exit(1));",
            ].join('\n'),
          );

          const startedAt = Date.now();
          let caughtError: Error | null = null;
          let rejectedAt = 0;
          try {
            await ensureViteServer(fakeRoot, targetPort);
          } catch (err) {
            rejectedAt = Date.now();
            if (
              (serverBindError !== null && isAddrInUseError(serverBindError)) ||
              isTransientPortStealError(err, targetPort)
            ) {
              throw serverBindError ?? err;
            }
            caughtError = err instanceof Error ? err : new Error(String(err));
          }
          const childConfirmedDead = await tracker.waitForOsExit();
          const childPid = tracker.getChildPid();
          const childReleasedAt = tracker.getExitTimestamp();
          const elapsedMs = rejectedAt - startedAt;
          const postExitRejectMs = Math.max(0, rejectedAt - childReleasedAt);
          const postNon503RejectMs = Math.max(0, rejectedAt - firstNon503SentAt);

          expect(caughtError).not.toBeNull();
          expect(caughtError!.message).toContain('Vite exited early with code 1');
          if (scenario.label === 'mismatched-qa-root') {
            expect(caughtError!.message).toContain('incompatible Ashtide server');
            expect(caughtError!.message).toContain(`X-Ashtide-Qa-Root=${otherRoot}`);
            expect(caughtError!.message).toContain(`expected=${resolve(fakeRoot!)}`);
          } else {
            expect(caughtError!.message).not.toContain('incompatible Ashtide server');
          }
          expect(childPid).not.toBeNull();
          expect(tracker.isPostExitReady()).toBe(true);
          expect(childConfirmedDead).toBe(true);
          expect(childReleasedAt).toBeGreaterThan(0);
          expect(fallbackTriggered).toBe(false);
          expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
          expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
          expect(probesAfterRelease).toBeGreaterThanOrEqual(1);
          expect(probesAfterRelease).toBeLessThanOrEqual(3);
          expect(totalProbes).toBeGreaterThanOrEqual(3);
          // [R85-3][R87-3][R94-3] Separate post-non-503 fast-fail latency (<4000ms, proving zero
          // 5s waitForPortClosed stall while probesAfterRelease <= 3 proves zero 2.5s grace-window
          // polling) from total post-exit latency (<4500ms) under Windows concurrency jitter.
          expect(firstNon503SentAt).toBeGreaterThan(0);
          expect(postNon503RejectMs).toBeLessThan(4_000);
          expect(postExitRejectMs).toBeLessThan(4_500);
          expect(elapsedMs).toBeLessThan(8_000);
          expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(true);
        } finally {
          tracker.restore();
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
          if (releaseChildFallbackTimer !== null) {
            clearTimeout(releaseChildFallbackTimer);
          }
          const childPid = tracker.getChildPid();
          if (!tracker.isOsExitConfirmed() && childPid !== null) {
            killProcessTree(childPid);
          }
          await occupierServer?.close();
          await coordServer?.close();
          if (fakeRoot !== null) {
            rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
          }
        }
      });
    }
  }, 40_000);

  it('[R57-8][R60-4][R70-5][R95-4B][R99-2] early-exit grace window respects AbortSignal and aborts in-flight probe before 6s slow sentinel while sibling stays 503', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let warmingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let abortTimer: ReturnType<typeof setTimeout> | null = null;
      const responseTimers: ReturnType<typeof setTimeout>[] = [];
      const barrier: { release: (() => void) | null } = { release: null };
      const abortController = new AbortController();
      let signalObserver: ProbeAbortSignalObserver | null = null;
      let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;
      const tracker = createEarlyExitChildTracker();

      try {
        // [R99-2] Widen only production's 500ms warming / 1500ms live-poll probe timeouts to 5000ms
        // so probeAshtideHttp itself constructs AbortSignal.any([timeoutSignal, signal]) and passes
        // that genuine production composite signal straight to fetch (no init.signal replacement).
        signalObserver = createProbeAbortSignalObserver({
          widenPredicate: (ms) => (ms >= 1 && ms <= 500) || ms === 1_500,
          widenedTimeoutMs: 5_000,
        });
        fetchSpy = vi.spyOn(globalThis, 'fetch');

        const abortReason = new Error('r57-8 grace abort');
        let inFlightSignal: AbortSignal | null = null;
        let abortedBefore: boolean | null = null;
        let abortedImmediately: boolean | null = null;
        let observedReason: unknown = undefined;
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let probe2ReceivedAt = 0;
        let fallbackTriggered = false;
        let abortedAt = 0;
        let delayedResponseSent = false;
        let slowProbeClosed = false;
        let slowProbeSocketClosedBeforeReply = false;
        let resolveSlowProbeClosed: (() => void) | null = null;
        const slowProbeClosedPromise = new Promise<void>((resolveClosed) => {
          resolveSlowProbeClosed = resolveClosed;
        });

        warmingServer = createManagedHttpServer((_req, res) => {
          if (tracker.isPostExitReady()) {
            saw503AfterChildExit += 1;
            if (saw503AfterChildExit === 2 && !abortController.signal.aborted) {
              probe2ReceivedAt = Date.now();
              if (abortTimer === null) {
                const capturedSignal =
                  fetchSpy !== null
                    ? findLatestFetchSignalForPort(fetchSpy.mock.calls, targetPort)
                    : null;
                abortTimer = setTimeout(() => {
                  inFlightSignal = capturedSignal;
                  abortedBefore = inFlightSignal !== null ? inFlightSignal.aborted : null;
                  abortedAt = Date.now();
                  abortController.abort(abortReason);
                  abortedImmediately = inFlightSignal !== null ? inFlightSignal.aborted : null;
                  observedReason = inFlightSignal !== null ? inFlightSignal.reason : undefined;
                }, 50);
              }
              // [R70-5][R95-4B] Widen slow-response sentinel to 6000ms and verify deterministic
              // socket close + delayedResponseSent=false alongside <4000ms post-abort / <5000ms
              // pre-sentinel upper bounds (< 6000ms sentinel) so Windows --maxWorkers=2 jitter
              // never flakes while strictly proving prompt abort beat the slow sentinel.
              const trackedRes = res as HttpResponseWithEvents;
              let responseTimer: ReturnType<typeof setTimeout> | null = null;
              trackedRes.once('close', () => {
                slowProbeClosed = true;
                if (responseTimer !== null) {
                  clearTimeout(responseTimer);
                  responseTimer = null;
                }
                if (!trackedRes.writableEnded) {
                  slowProbeSocketClosedBeforeReply = true;
                }
                resolveSlowProbeClosed?.();
              });
              responseTimer = setTimeout(() => {
                responseTimer = null;
                if (slowProbeClosed || trackedRes.writableEnded) {
                  return;
                }
                delayedResponseSent = true;
                try {
                  res.writeHead(503, {
                    Connection: 'close',
                    'Content-Type': 'text/plain; charset=utf-8',
                  });
                  res.end('warming up');
                } catch {
                  // Client already closed connection on abort
                }
              }, 6_000);
              responseTimers.push(responseTimer);
              return;
            }
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void warmingServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              tracker.startOsExitWatch(6_000);
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        let rejectedAt = 0;
        try {
          await ensureViteServer(fakeRoot, targetPort, abortController.signal);
        } catch (err) {
          rejectedAt = Date.now();
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        const childConfirmedDead = await tracker.waitForOsExit();
        const slowProbeObservedClose = await waitForSignalPromise(slowProbeClosedPromise, 2_000);
        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain('r57-8 grace abort');
        expect(tracker.isPostExitReady()).toBe(true);
        expect(childConfirmedDead).toBe(true);
        expect(fallbackTriggered).toBe(false);
        expect(saw503AfterChildExit).toBe(2);
        expect(probe2ReceivedAt).toBeGreaterThanOrEqual(startedAt);
        expect(abortedAt).toBeGreaterThan(0);
        expectProductionCompositeProbeSignal({
          observer: signalObserver,
          signal: inFlightSignal,
          callerSignal: abortController.signal,
          expectedTimeoutMs: { min: 1, max: 500 },
        });
        expect(abortedBefore).toBe(false);
        expect(abortedImmediately).toBe(true);
        expect(observedReason).toBe(abortReason);
        expect(slowProbeObservedClose).toBe(true);
        expect(delayedResponseSent).toBe(false);
        expect(slowProbeSocketClosedBeforeReply).toBe(true);
        expect(Math.max(0, rejectedAt - abortedAt)).toBeLessThan(4_000);
        expect(Math.max(0, rejectedAt - probe2ReceivedAt)).toBeLessThan(5_000);
        expect(rejectedAt - startedAt).toBeLessThan(8_000);
      } finally {
        signalObserver?.restore();
        fetchSpy?.mockRestore();
        tracker.restore();
        if (abortTimer !== null) {
          clearTimeout(abortTimer);
        }
        for (const timer of responseTimers) {
          clearTimeout(timer);
        }
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        const childPid = tracker.getChildPid();
        if (!tracker.isOsExitConfirmed() && childPid !== null) {
          killProcessTree(childPid);
        }
        await warmingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 20_000);

  it('[R58-2] ensureViteServer reports reusePath="preexisting" when a matching QA server is already listening before spawn', async () => {
    let existingServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;

    try {
      let fakeRootResolved = '';
      existingServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': 'qa-preexisting-server',
          [QA_PHASER_MODE_HEADER]: 'slim',
        });
        res.end(VALID_ASHTIDE_HTML);
      });

      const boundPort = await existingServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      const handle = await ensureViteServer(fakeRoot, boundPort);
      const elapsedMs = Date.now() - startedAt;

      expect(handle.ownedByUs).toBe(false);
      expect(handle.pid).toBeNull();
      expect(handle.port).toBe(boundPort);
      expect(handle.reusePath).toBe('preexisting');
      expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
      // [R107-5] Preexisting reuse executes sync computePhaserSlimFingerprint + TCP (400ms) +
      // HTTP (2000ms) probe budgets; keep a non-flaky upper bound under parallel Windows Vitest
      // load matching sibling r53 tests while preserving all deterministic zero-spawn invariants.
      expect(elapsedMs).toBeLessThan(4_000);
      await handle.stop();
    } finally {
      await existingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R59-4][R73-5][R95-4B][R99-2] preexisting slow QA server honors AbortSignal before 6s slow sentinel and never resolves reusePath="preexisting"', async () => {
    let existingServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    const responseTimers: ReturnType<typeof setTimeout>[] = [];
    let abortTimer: ReturnType<typeof setTimeout> | null = null;
    let signalObserver: ProbeAbortSignalObserver | null = null;
    let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;

    try {
      let fakeRootResolved = '';
      let boundPort = 0;
      let probeRequests = 0;
      let abortedAt = 0;
      const abortController = new AbortController();
      const abortReason = new Error('r59-4 preexisting abort');
      let inFlightSignal: AbortSignal | null = null;
      let abortedBefore: boolean | null = null;
      let abortedImmediately: boolean | null = null;
      let observedReason: unknown = undefined;
      let delayedResponseSent = false;
      let slowProbeClosed = false;
      let slowProbeSocketClosedBeforeReply = false;
      let resolveSlowProbeClosed: (() => void) | null = null;
      const slowProbeClosedPromise = new Promise<void>((resolveClosed) => {
        resolveSlowProbeClosed = resolveClosed;
      });

      existingServer = createManagedHttpServer((_req, res) => {
        probeRequests += 1;
        if (probeRequests === 1 && abortTimer === null) {
          const capturedSignal =
            fetchSpy !== null ? findLatestFetchSignalForPort(fetchSpy.mock.calls, boundPort) : null;
          abortTimer = setTimeout(() => {
            inFlightSignal = capturedSignal;
            abortedBefore = inFlightSignal !== null ? inFlightSignal.aborted : null;
            abortedAt = Date.now();
            abortController.abort(abortReason);
            abortedImmediately = inFlightSignal !== null ? inFlightSignal.aborted : null;
            observedReason = inFlightSignal !== null ? inFlightSignal.reason : undefined;
          }, 50);
        }
        // [R73-5][R95-4B] Use 6000ms slow-response sentinel + deterministic socket-close / fetchSpy
        // AbortSignal verification alongside <4000ms post-abort / <5000ms total ceilings (< 6000ms).
        const trackedRes = res as HttpResponseWithEvents;
        let timer: ReturnType<typeof setTimeout> | null = null;
        trackedRes.once('close', () => {
          slowProbeClosed = true;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          if (!trackedRes.writableEnded) {
            slowProbeSocketClosedBeforeReply = true;
          }
          resolveSlowProbeClosed?.();
        });
        timer = setTimeout(() => {
          timer = null;
          if (slowProbeClosed || trackedRes.writableEnded) {
            return;
          }
          delayedResponseSent = true;
          try {
            res.writeHead(200, {
              Connection: 'close',
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'X-Ashtide-Qa-Root': fakeRootResolved,
              'X-Ashtide-Qa-Instance': 'qa-slow-preexisting',
              [QA_PHASER_MODE_HEADER]: 'slim',
            });
            res.end(VALID_ASHTIDE_HTML);
          } catch {
            // Client already closed connection on abort
          }
        }, 6_000);
        responseTimers.push(timer);
      });

      boundPort = await existingServer.listen(0);
      // [R99-2] Widen only preexisting probe's 2000ms AbortSignal.timeout to 5000ms so production
      // probeAshtideHttp constructs AbortSignal.any([timeoutSignal, signal]) and passes that
      // genuine composite signal straight to fetch without replacing init.signal.
      signalObserver = createProbeAbortSignalObserver({
        widenTimeoutsMs: [2_000],
        widenedTimeoutMs: 5_000,
      });
      fetchSpy = vi.spyOn(globalThis, 'fetch');
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let caughtError: Error | null = null;
      let settledAt = 0;
      try {
        resolvedHandle = await ensureViteServer(fakeRoot, boundPort, abortController.signal);
        settledAt = Date.now();
      } catch (err) {
        settledAt = Date.now();
        caughtError = err instanceof Error ? err : new Error(String(err));
      }

      if (resolvedHandle !== null) {
        await resolvedHandle.stop();
      }
      const slowProbeObservedClose = await waitForSignalPromise(slowProbeClosedPromise, 2_000);
      expect(resolvedHandle).toBeNull();
      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r59-4 preexisting abort');
      expect(probeRequests).toBe(1);
      expect(abortedAt).toBeGreaterThan(0);
      expectProductionCompositeProbeSignal({
        observer: signalObserver,
        signal: inFlightSignal,
        callerSignal: abortController.signal,
        expectedTimeoutMs: 2_000,
      });
      expect(abortedBefore).toBe(false);
      expect(abortedImmediately).toBe(true);
      expect(observedReason).toBe(abortReason);
      expect(slowProbeObservedClose).toBe(true);
      expect(delayedResponseSent).toBe(false);
      expect(slowProbeSocketClosedBeforeReply).toBe(true);
      expect(Math.max(0, settledAt - abortedAt)).toBeLessThan(4_000);
      expect(settledAt - startedAt).toBeLessThan(5_000);
      expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
    } finally {
      signalObserver?.restore();
      fetchSpy?.mockRestore();
      if (abortTimer !== null) {
        clearTimeout(abortTimer);
      }
      for (const timer of responseTimers) {
        clearTimeout(timer);
      }
      await existingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R59-4][R73-5][R99-2] live-poll slow candidate server honors AbortSignal before 6s slow sentinel (and probeAshtideHttp guards non-finite & overflowing timeoutMs)', async () => {
    let slowCandidateServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;
    const responseTimers: ReturnType<typeof setTimeout>[] = [];
    let abortTimer: ReturnType<typeof setTimeout> | null = null;
    let signalObserver: ProbeAbortSignalObserver | null = null;
    let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;

    try {
      // [R99-2][R101-3] Widen live-poll's 1500ms probe and stop()'s 1000ms ownership probe to
      // 5000ms (passing all other values through unchanged) so production constructs
      // AbortSignal.any([timeoutSignal, signal]) directly without replacing init.signal while
      // signalObserver.observedTimeoutsMs still records the exact raw 1500 and 1000 values.
      signalObserver = createProbeAbortSignalObserver({
        widenTimeoutsMs: [1_500, 1_000],
        widenedTimeoutMs: 5_000,
      });
      fetchSpy = vi.spyOn(globalThis, 'fetch');

      let fakeRootResolved = '';
      let candidatePort = 0;
      let livePollProbeRequests = 0;
      let ownershipProbeRequests = 0;
      let abortPhaseSettled = false;
      let sanitizationProbeRequests = 0;
      let probe1ReceivedAt = 0;
      let abortedAt = 0;
      const abortController = new AbortController();
      const abortReason = new Error('r59-4 live-poll abort');
      let inFlightSignal: AbortSignal | null = null;
      let abortedBefore: boolean | null = null;
      let abortedImmediately: boolean | null = null;
      let observedReason: unknown = undefined;
      let delayedResponseSent = false;
      let slowProbeClosedAt = 0;
      let slowProbeSocketClosedBeforeReply = false;
      let resolveSlowProbeClosed: (() => void) | null = null;
      const slowProbeClosedPromise = new Promise<void>((resolveClosed) => {
        resolveSlowProbeClosed = resolveClosed;
      });

      const respondSibling200 = (res: ServerResponse): void => {
        try {
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': 'qa-slow-live-sibling',
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        } catch {
          // Client already closed connection on abort
        }
      };

      const holdSlowCandidateResponse = (
        res: ServerResponse,
        onClosed?: () => void,
      ): void => {
        const trackedRes = res as HttpResponseWithEvents;
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        trackedRes.once('close', () => {
          closed = true;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          onClosed?.();
        });
        timer = setTimeout(() => {
          timer = null;
          if (closed || trackedRes.writableEnded) {
            return;
          }
          delayedResponseSent = true;
          respondSibling200(res);
        }, 6_000);
        responseTimers.push(timer);
      };

      slowCandidateServer = createManagedHttpServer((_req, res) => {
        if (!abortPhaseSettled && !abortController.signal.aborted) {
          livePollProbeRequests += 1;
          if (livePollProbeRequests === 1) {
            probe1ReceivedAt = Date.now();
            if (abortTimer === null) {
              const capturedSignal =
                fetchSpy !== null
                  ? findLatestFetchSignalForPort(fetchSpy.mock.calls, candidatePort)
                  : null;
              abortTimer = setTimeout(() => {
                inFlightSignal = capturedSignal;
                abortedBefore = inFlightSignal !== null ? inFlightSignal.aborted : null;
                abortedAt = Date.now();
                abortController.abort(abortReason);
                abortedImmediately = inFlightSignal !== null ? inFlightSignal.aborted : null;
                observedReason = inFlightSignal !== null ? inFlightSignal.reason : undefined;
              }, 50);
            }
            // [R73-5][R99-2] Use 6000ms slow-response sentinel + deterministic socket-close /
            // production AbortSignal checks alongside <4000ms post-abort & <5000ms pre-sentinel
            // probe-close ceilings (decoupled from Windows synchronous taskkill teardown latency).
            const trackedRes = res as HttpResponseWithEvents;
            holdSlowCandidateResponse(res, () => {
              slowProbeClosedAt = Date.now();
              if (!trackedRes.writableEnded) {
                slowProbeSocketClosedBeforeReply = true;
              }
              resolveSlowProbeClosed?.();
            });
            return;
          }
          // [R99-2] Never return 200 OK on a retry while the abort test is still armed
          // (`!abortController.signal.aborted`), preventing false reusePath="live-poll" resolution.
          holdSlowCandidateResponse(res);
          return;
        }
        // Subsequent probe from stop()'s ownershipProbe (after abort) or post-abort verification
        if (!abortPhaseSettled) {
          ownershipProbeRequests += 1;
          respondSibling200(res);
          return;
        }
        sanitizationProbeRequests += 1;
        // Delay 30ms on MAX_VALUE / 2^31 sanitization probes so unclamped >2^31-1 timeoutMs
        // collapsing to 1ms reliably fails.
        if (sanitizationProbeRequests >= 3) {
          const timer = setTimeout(() => respondSibling200(res), 30);
          responseTimers.push(timer);
          return;
        }
        respondSibling200(res);
      });

      candidatePort = await slowCandidateServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${candidatePort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let caughtError: Error | null = null;
      let rejectedAt = 0;
      try {
        resolvedHandle = await ensureViteServer(fakeRoot, 0, abortController.signal);
        rejectedAt = Date.now();
      } catch (err) {
        rejectedAt = Date.now();
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      abortPhaseSettled = true;

      if (resolvedHandle !== null) {
        await resolvedHandle.stop();
      }
      const slowProbeObservedClose = await waitForSignalPromise(slowProbeClosedPromise, 2_000);
      expect(resolvedHandle).toBeNull();
      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r59-4 live-poll abort');
      expect(livePollProbeRequests).toBe(1);
      expect(probe1ReceivedAt).toBeGreaterThanOrEqual(startedAt);
      expect(abortedAt).toBeGreaterThan(0);
      expectProductionCompositeProbeSignal({
        observer: signalObserver,
        signal: inFlightSignal,
        callerSignal: abortController.signal,
        expectedTimeoutMs: 1_500,
        expectedAppliedTimeoutMs: 5_000,
      });
      expect(signalObserver.observedTimeoutsMs).toContain(1_000);
      expect(getAppliedTimeoutsForRawMs(signalObserver, 1_000)).toEqual([5_000]);
      expect(abortedBefore).toBe(false);
      expect(abortedImmediately).toBe(true);
      expect(observedReason).toBe(abortReason);
      expect(slowProbeObservedClose).toBe(true);
      expect(slowProbeClosedAt).toBeGreaterThan(0);
      expect(delayedResponseSent).toBe(false);
      expect(slowProbeSocketClosedBeforeReply).toBe(true);
      expect(Math.max(0, slowProbeClosedAt - abortedAt)).toBeLessThan(4_000);
      expect(Math.max(0, slowProbeClosedAt - probe1ReceivedAt)).toBeLessThan(5_000);
      expect(Math.max(0, rejectedAt - abortedAt)).toBeLessThan(10_000);
      expect(rejectedAt - startedAt).toBeLessThan(15_000);
      expect(ownershipProbeRequests).toBe(1);

      childPid = readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);

      // Restore AbortSignal spies before verifying raw probeAshtideHttp timeout sanitization.
      signalObserver.restore();
      signalObserver = null;

      // Verify probeAshtideHttp sanitizes non-finite (NaN / Infinity) and 32-bit-overflowing timeoutMs
      const nanProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        Number.NaN,
        fakeRootResolved,
      );
      expect(nanProbe.ok).toBe(true);
      expect(nanProbe.instanceId).toBe('qa-slow-live-sibling');
      const infProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        Number.POSITIVE_INFINITY,
        fakeRootResolved,
      );
      expect(infProbe.ok).toBe(true);
      expect(infProbe.instanceId).toBe('qa-slow-live-sibling');
      const maxValueProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        Number.MAX_VALUE,
        fakeRootResolved,
      );
      expect(maxValueProbe.ok).toBe(true);
      expect(maxValueProbe.instanceId).toBe('qa-slow-live-sibling');
      const overflow32BitProbe = await probeAshtideHttp(
        `http://127.0.0.1:${candidatePort}`,
        2_147_483_648,
        fakeRootResolved,
      );
      expect(overflow32BitProbe.ok).toBe(true);
      expect(overflow32BitProbe.instanceId).toBe('qa-slow-live-sibling');
    } finally {
      signalObserver?.restore();
      fetchSpy?.mockRestore();
      if (abortTimer !== null) {
        clearTimeout(abortTimer);
      }
      for (const timer of responseTimers) {
        clearTimeout(timer);
      }
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await slowCandidateServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R59-4][R73-5][R99-2] live-poll slow candidate server honors AbortSignal on Probe #2 after Probe #1 hits 1.5s timeout without falsely resolving reusePath="live-poll"', async () => {
    let slowCandidateServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;
    const responseTimers: ReturnType<typeof setTimeout>[] = [];
    let abortTimer: ReturnType<typeof setTimeout> | null = null;
    let signalObserver: ProbeAbortSignalObserver | null = null;
    let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;

    try {
      let livePollProbeRequests = 0;
      // [R99-2][R101-3] Couple 1500ms widening directly to server-observed Probe #1 arrival so
      // Probe #1 (and any retry if a pre-arrival Windows stall expires Probe #1 before HTTP
      // delivery) stays un-widened at production's real 1500ms timeout and is never stranded in
      // livePollProbeRequests === 1 for 5000ms. Once the server has received Probe #1, widen
      // Probe #2+'s 1500ms timeout to 5000ms (matching livePollProbeRequests === 2) and widen
      // stop()'s 1000ms ownership probe to 5000ms while still recording raw 1500/1000 values.
      signalObserver = createProbeAbortSignalObserver({
        widenPredicate: createLivePollRetryWidenPredicate(() => livePollProbeRequests),
        widenedTimeoutMs: 5_000,
      });
      fetchSpy = vi.spyOn(globalThis, 'fetch');

      let fakeRootResolved = '';
      let candidatePort = 0;
      let ownershipProbeRequests = 0;
      let abortPhaseSettled = false;
      let probe1Signal: AbortSignal | null = null;
      let probe1AbortedBeforeProbe2: boolean | null = null;
      let probe1ReasonBeforeProbe2: unknown = undefined;
      let probe1SocketClosedBeforeReply = false;
      let resolveProbe1Closed: (() => void) | null = null;
      const probe1ClosedPromise = new Promise<void>((resolveClosed) => {
        resolveProbe1Closed = resolveClosed;
      });
      let probe2ReceivedAt = 0;
      let probe2Signal: AbortSignal | null = null;
      let probe2AbortedBefore: boolean | null = null;
      let probe2AbortedImmediately: boolean | null = null;
      let probe2ObservedReason: unknown = undefined;
      let probe2ClosedAt = 0;
      let probe2SocketClosedBeforeReply = false;
      let resolveProbe2Closed: (() => void) | null = null;
      const probe2ClosedPromise = new Promise<void>((resolveClosed) => {
        resolveProbe2Closed = resolveClosed;
      });
      let abortedAt = 0;
      let delayedResponseSent = false;
      const abortController = new AbortController();
      const abortReason = new Error('r99-2 live-poll probe2 abort after probe1 timeout');

      const respondSibling200 = (res: ServerResponse): void => {
        try {
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': 'qa-slow-live-sibling-retry',
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        } catch {
          // Client already closed connection on abort
        }
      };

      const holdSlowProbe = (
        res: ServerResponse,
        onClosedBeforeReply: () => void,
        onClosedAlways: () => void,
      ): void => {
        const trackedRes = res as HttpResponseWithEvents;
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        trackedRes.once('close', () => {
          closed = true;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          if (!trackedRes.writableEnded) {
            onClosedBeforeReply();
          }
          onClosedAlways();
        });
        timer = setTimeout(() => {
          timer = null;
          if (closed || trackedRes.writableEnded) {
            return;
          }
          delayedResponseSent = true;
          respondSibling200(res);
        }, 6_000);
        responseTimers.push(timer);
      };

      slowCandidateServer = createManagedHttpServer((_req, res) => {
        if (!abortPhaseSettled && !abortController.signal.aborted) {
          livePollProbeRequests += 1;
          if (livePollProbeRequests === 1) {
            // Hold Probe #1 open without aborting so production's real 1500ms timeout fires.
            probe1Signal =
              fetchSpy !== null
                ? findLatestFetchSignalForPort(fetchSpy.mock.calls, candidatePort)
                : null;
            holdSlowProbe(
              res,
              () => {
                probe1SocketClosedBeforeReply = true;
              },
              () => {
                resolveProbe1Closed?.();
              },
            );
            return;
          }
          if (livePollProbeRequests === 2) {
            probe2ReceivedAt = Date.now();
            probe1AbortedBeforeProbe2 = probe1Signal !== null ? probe1Signal.aborted : null;
            probe1ReasonBeforeProbe2 = probe1Signal !== null ? probe1Signal.reason : undefined;
            const capturedProbe2Signal =
              fetchSpy !== null
                ? findLatestFetchSignalForPort(fetchSpy.mock.calls, candidatePort)
                : null;
            if (abortTimer === null) {
              abortTimer = setTimeout(() => {
                probe2Signal = capturedProbe2Signal;
                probe2AbortedBefore = probe2Signal !== null ? probe2Signal.aborted : null;
                abortedAt = Date.now();
                abortController.abort(abortReason);
                probe2AbortedImmediately = probe2Signal !== null ? probe2Signal.aborted : null;
                probe2ObservedReason = probe2Signal !== null ? probe2Signal.reason : undefined;
              }, 50);
            }
            holdSlowProbe(
              res,
              () => {
                probe2SocketClosedBeforeReply = true;
              },
              () => {
                probe2ClosedAt = Date.now();
                resolveProbe2Closed?.();
              },
            );
            return;
          }
          holdSlowProbe(
            res,
            () => {},
            () => {},
          );
          return;
        }
        if (!abortPhaseSettled) {
          ownershipProbeRequests += 1;
        }
        respondSibling200(res);
      });

      candidatePort = await slowCandidateServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${candidatePort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const startedAt = Date.now();
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let caughtError: Error | null = null;
      let rejectedAt = 0;
      try {
        resolvedHandle = await ensureViteServer(fakeRoot, 0, abortController.signal);
        rejectedAt = Date.now();
      } catch (err) {
        rejectedAt = Date.now();
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      abortPhaseSettled = true;

      if (resolvedHandle !== null) {
        await resolvedHandle.stop();
      }
      const probe1ObservedClose = await waitForSignalPromise(probe1ClosedPromise, 2_000);
      const probe2ObservedClose = await waitForSignalPromise(probe2ClosedPromise, 2_000);
      expect(resolvedHandle).toBeNull();
      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r99-2 live-poll probe2 abort after probe1 timeout');
      expect(livePollProbeRequests).toBe(2);
      expect(ownershipProbeRequests).toBe(1);
      expect(signalObserver.observedTimeoutsMs).toContain(1_000);
      expect(getAppliedTimeoutsForRawMs(signalObserver, 1_000)).toEqual([5_000]);
      expectProductionCompositeProbeSignal({
        observer: signalObserver,
        signal: probe1Signal,
        callerSignal: abortController.signal,
        expectedTimeoutMs: 1_500,
        expectedAppliedTimeoutMs: 1_500,
        label: 'probe1',
      });
      expect(probe1AbortedBeforeProbe2).toBe(true);
      expect(isTimeoutErrorReason(probe1ReasonBeforeProbe2)).toBe(true);
      expect(probe1ObservedClose).toBe(true);
      expect(probe1SocketClosedBeforeReply).toBe(true);
      expectProductionCompositeProbeSignal({
        observer: signalObserver,
        signal: probe2Signal,
        callerSignal: abortController.signal,
        expectedTimeoutMs: 1_500,
        expectedAppliedTimeoutMs: 5_000,
        label: 'probe2',
      });
      expect(probe2Signal).not.toBe(probe1Signal);
      expect(probe2AbortedBefore).toBe(false);
      expect(probe2AbortedImmediately).toBe(true);
      expect(probe2ObservedReason).toBe(abortReason);
      expect(probe2ObservedClose).toBe(true);
      expect(probe2SocketClosedBeforeReply).toBe(true);
      expect(probe2ClosedAt).toBeGreaterThan(0);
      expect(probe2ReceivedAt).toBeGreaterThanOrEqual(startedAt);
      expect(abortedAt).toBeGreaterThan(0);
      expect(delayedResponseSent).toBe(false);
      expect(Math.max(0, probe2ClosedAt - abortedAt)).toBeLessThan(4_000);
      expect(Math.max(0, probe2ClosedAt - probe2ReceivedAt)).toBeLessThan(5_000);
      expect(Math.max(0, rejectedAt - abortedAt)).toBeLessThan(10_000);
      expect(rejectedAt - startedAt).toBeLessThan(15_000);

      childPid = readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);
    } finally {
      signalObserver?.restore();
      fetchSpy?.mockRestore();
      if (abortTimer !== null) {
        clearTimeout(abortTimer);
      }
      for (const timer of responseTimers) {
        clearTimeout(timer);
      }
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await slowCandidateServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R60-5][R61-4][R73-5][R94-3] early-exit on idle explicit port fast-fails after child exit (<4000ms post-exit, bounded probes) without stalling 2.5s grace window', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let fakeRoot: string | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      const probeTimestampsForPort: number[] = [];
      const realFetch = globalThis.fetch;
      const targetOrigin = `http://127.0.0.1:${targetPort}`;
      const targetOriginPrefix = `${targetOrigin}/`;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        const requestUrl = extractFetchRequestUrl(input);
        if (
          requestUrl !== null &&
          (requestUrl === targetOrigin || requestUrl.startsWith(targetOriginPrefix))
        ) {
          probeTimestampsForPort.push(Date.now());
        }
        return realFetch(input, init);
      });

      try {
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);

        const exitedAtMarkerFile = 'child-exited-at.txt';
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            "fs.writeSync(2, 'Fatal Vite config crash\\n');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(exitedAtMarkerFile)}), String(Date.now()), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        let rejectedAt = 0;
        try {
          await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          rejectedAt = Date.now();
          if (isTransientPortStealError(err, targetPort)) {
            throw err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain('Vite exited early with code 1');
        expect(caughtError!.message).toContain('Fatal Vite config crash');

        childPid = readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);

        // [R73-5][R94-3] Measure post-exit latency (<4000ms, proving zero 5s waitForPortClosed
        // stall) & bounded post-exit HTTP probe count (<=5, proving zero 2.5s grace-window polling)
        // so cold Windows Node spawn/teardown jitter never flakes the fast-fail assertion.
        const childExitedAt = Number(readFileSync(join(fakeRoot, exitedAtMarkerFile), 'utf8').trim());
        expect(Number.isFinite(childExitedAt)).toBe(true);
        expect(childExitedAt).toBeGreaterThanOrEqual(startedAt);
        const postExitElapsedMs = Math.max(0, rejectedAt - childExitedAt);
        const postExitProbeCount = probeTimestampsForPort.filter((ts) => ts >= childExitedAt).length;
        expect(postExitProbeCount).toBeGreaterThanOrEqual(1);
        expect(postExitProbeCount).toBeLessThanOrEqual(5);
        expect(postExitElapsedMs).toBeLessThan(4_000);
      } finally {
        fetchSpy.mockRestore();
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 20_000);

  it('[R60-5][R74-6] preexisting warming QA server returning 503 for ~250ms recovers to reusePath="preexisting" (and fast-fails on non-503 transition)', async () => {
    // 1. Preexisting sibling returns 503 for ~250ms then becomes matching QA 200 -> reuses without spawning child
    {
      let warmingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;

      try {
        let fakeRootResolved = '';
        let firstProbeAt: number | null = null;
        let saw503Count = 0;
        let saw200Count = 0;

        warmingServer = createManagedHttpServer((_req, res) => {
          const now = Date.now();
          if (firstProbeAt === null) {
            firstProbeAt = now;
          }
          if (now - firstProbeAt >= 250 && saw503Count >= 2) {
            saw200Count += 1;
            res.writeHead(200, {
              Connection: 'close',
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'X-Ashtide-Qa-Root': fakeRootResolved,
              'X-Ashtide-Qa-Instance': 'qa-preexisting-warming',
              [QA_PHASER_MODE_HEADER]: 'slim',
            });
            res.end(VALID_ASHTIDE_HTML);
            return;
          }
          saw503Count += 1;
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
        });

        const boundPort = await warmingServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        const handle = await ensureViteServer(fakeRoot, boundPort);
        const elapsedMs = Date.now() - startedAt;

        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(boundPort);
        expect(handle.baseUrl).toBe(`http://127.0.0.1:${boundPort}`);
        expect(handle.reusePath).toBe('preexisting');
        expect(saw503Count).toBeGreaterThanOrEqual(2);
        expect(saw200Count).toBe(1);
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
        expect(elapsedMs).toBeGreaterThanOrEqual(240);
        // [R74-6] Keep deterministic probe-count assertions while widening wall-clock ceiling below 5s grace timeout.
        expect(elapsedMs).toBeLessThan(4_500);
        await handle.stop();
      } finally {
        await warmingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }

    // 2. Preexisting server returns 503 then transitions to 404 -> breaks immediately and preserves HTTP status 404 error
    {
      let transitionServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;

      try {
        let probeCount = 0;
        transitionServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          if (probeCount === 1) {
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming up');
            return;
          }
          res.writeHead(404, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
        });

        const boundPort = await transitionServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        try {
          await ensureViteServer(fakeRoot, boundPort);
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const elapsedMs = Date.now() - startedAt;

        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain(`Port ${boundPort} is already occupied`);
        expect(caughtError!.message).toContain('HTTP status 404');
        expect(probeCount).toBe(2);
        // [R74-6] Keep deterministic probeCount === 2 assertion with wall-clock ceiling below 5s grace timeout.
        expect(elapsedMs).toBeLessThan(4_500);
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
      } finally {
        await transitionServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 20_000);

  it('[R60-5][R70-5][R74-6][R95-4B][R99-2] preexisting 503 warmup honors AbortSignal during slow in-flight grace probe before 6s slow sentinel (even after raw 500ms timeout stalls) and never spawns child', async () => {
    const warmupAbortCases: readonly {
      readonly label: string;
      readonly waitForRawTimeoutFirst: boolean;
      readonly abortMessage: string;
    }[] = [
      {
        label: 'fast-50ms-abort',
        waitForRawTimeoutFirst: false,
        abortMessage: 'r60-5 preexisting warmup abort',
      },
      {
        label: 'post-raw-500ms-timeout-stall',
        waitForRawTimeoutFirst: true,
        abortMessage: 'r95-4b preexisting warmup abort after raw 500ms timeout',
      },
    ];

    for (const testCase of warmupAbortCases) {
      let warmingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      const responseTimers: ReturnType<typeof setTimeout>[] = [];
      let abortTimer: ReturnType<typeof setTimeout> | null = null;
      let rawTimeoutFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const rawTimeoutCleanup: { detach: (() => void) | null } = { detach: null };
      const realFetch = globalThis.fetch;
      let signalObserver: ProbeAbortSignalObserver | null = null;
      let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;

      try {
        let probeRequests = 0;
        let probeRequestsBeforeAbort = 0;
        let slowProbeClosedBeforeAbort: boolean | null = null;
        let probe2ReceivedAt = 0;
        let abortedAt = 0;
        let boundPort = 0;
        const abortReason = new Error(testCase.abortMessage);
        let latestRawProbeSignal: AbortSignal | null = null;
        let latestRefreshedProbeSignal: AbortSignal | null = null;
        let rawInFlightSignal: AbortSignal | null = null;
        let rawAbortedBefore: boolean | null = null;
        let rawAbortedImmediately: boolean | null = null;
        let rawObservedReason: unknown = undefined;
        let inFlightSignal: AbortSignal | null = null;
        let abortedBefore: boolean | null = null;
        let abortedImmediately: boolean | null = null;
        let observedReason: unknown = undefined;
        let delayedResponseSent = false;
        let slowProbeClosed = false;
        let slowProbeSocketClosedBeforeReply = false;
        let resolveSlowProbeClosed: (() => void) | null = null;
        const slowProbeClosedPromise = new Promise<void>((resolveClosed) => {
          resolveSlowProbeClosed = resolveClosed;
        });
        const abortController = new AbortController();

        warmingServer = createManagedHttpServer((_req, res) => {
          probeRequests += 1;
          if (probeRequests === 1) {
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming up');
            return;
          }
          if (probeRequests === 2) {
            probe2ReceivedAt = Date.now();
            if (abortTimer === null && rawTimeoutCleanup.detach === null) {
              const capturedRawSignal =
                latestRawProbeSignal ??
                (fetchSpy !== null
                  ? findLatestFetchSignalForPort(fetchSpy.mock.calls, boundPort)
                  : null);
              const capturedInFlightSignal = testCase.waitForRawTimeoutFirst
                ? latestRefreshedProbeSignal
                : capturedRawSignal;
              const triggerAbort = (): void => {
                abortTimer = null;
                if (rawTimeoutFallbackTimer !== null) {
                  clearTimeout(rawTimeoutFallbackTimer);
                  rawTimeoutFallbackTimer = null;
                }
                if (rawTimeoutCleanup.detach !== null) {
                  const detach = rawTimeoutCleanup.detach;
                  rawTimeoutCleanup.detach = null;
                  detach();
                }
                if (abortController.signal.aborted) {
                  return;
                }
                probeRequestsBeforeAbort = probeRequests;
                slowProbeClosedBeforeAbort = slowProbeClosed;
                rawInFlightSignal = capturedRawSignal;
                inFlightSignal = capturedInFlightSignal;
                rawAbortedBefore = rawInFlightSignal !== null ? rawInFlightSignal.aborted : null;
                abortedBefore = inFlightSignal !== null ? inFlightSignal.aborted : null;
                abortedAt = Date.now();
                abortController.abort(abortReason);
                rawAbortedImmediately =
                  rawInFlightSignal !== null ? rawInFlightSignal.aborted : null;
                rawObservedReason =
                  rawInFlightSignal !== null ? rawInFlightSignal.reason : undefined;
                abortedImmediately = inFlightSignal !== null ? inFlightSignal.aborted : null;
                observedReason = inFlightSignal !== null ? inFlightSignal.reason : undefined;
              };

              if (!testCase.waitForRawTimeoutFirst || capturedRawSignal === null) {
                abortTimer = setTimeout(triggerAbort, 50);
              } else if (capturedRawSignal.aborted) {
                abortTimer = setTimeout(triggerAbort, 25);
              } else {
                const onRawTimeout = (): void => {
                  rawTimeoutCleanup.detach = null;
                  if (rawTimeoutFallbackTimer !== null) {
                    clearTimeout(rawTimeoutFallbackTimer);
                    rawTimeoutFallbackTimer = null;
                  }
                  if (abortTimer === null) {
                    // Wait 25ms after raw 500ms timeout fires so any unshielded realFetch abort
                    // or spurious Probe #3 retry would visibly materialize before caller abort.
                    abortTimer = setTimeout(triggerAbort, 25);
                  }
                };
                capturedRawSignal.addEventListener('abort', onRawTimeout, { once: true });
                rawTimeoutCleanup.detach = () => {
                  capturedRawSignal.removeEventListener('abort', onRawTimeout);
                };
                rawTimeoutFallbackTimer = setTimeout(triggerAbort, 2_500);
              }
            }
            // [R70-5][R95-4B] Use 6000ms slow-response sentinel + deterministic socket-close /
            // delayedResponseSent flags with <4000ms post-abort / <5000ms pre-sentinel upper
            // bounds (< 6000ms sentinel).
            const trackedRes = res as HttpResponseWithEvents;
            let timer: ReturnType<typeof setTimeout> | null = null;
            trackedRes.once('close', () => {
              slowProbeClosed = true;
              if (timer !== null) {
                clearTimeout(timer);
                timer = null;
              }
              if (!trackedRes.writableEnded) {
                slowProbeSocketClosedBeforeReply = true;
              }
              resolveSlowProbeClosed?.();
            });
            timer = setTimeout(() => {
              timer = null;
              if (slowProbeClosed || trackedRes.writableEnded) {
                return;
              }
              delayedResponseSent = true;
              try {
                res.writeHead(503, {
                  Connection: 'close',
                  'Content-Type': 'text/plain; charset=utf-8',
                });
                res.end('still warming');
              } catch {
                // Client already closed connection on abort
              }
            }, 6_000);
            responseTimers.push(timer);
            return;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
        });

        boundPort = await warmingServer.listen(0);
        const targetUrl = `http://127.0.0.1:${boundPort}/`;
        if (!testCase.waitForRawTimeoutFirst) {
          // [R99-2] In fast-50ms-abort, widen only production's 500ms warming / 2000ms initial
          // probe timeouts via AbortSignal.timeout spy so production probeAshtideHttp itself
          // constructs AbortSignal.any([timeoutSignal, signal]) and passes that genuine composite
          // signal straight to fetch (NO init.signal replacement).
          signalObserver = createProbeAbortSignalObserver({
            widenPredicate: (ms) => (ms >= 1 && ms <= 500) || ms === 2_000,
            widenedTimeoutMs: 5_000,
          });
          fetchSpy = vi.spyOn(globalThis, 'fetch');
        } else {
          // [R99-2][R101-3] In post-raw-500ms-timeout-stall, widen ONLY Probe #1's 2000ms initial
          // probe timeout to 5000ms while keeping production's real <=500ms warming probe timeout
          // un-widened so it genuinely expires with TimeoutError before caller abort. Spy on BOTH
          // AbortSignal.timeout and AbortSignal.any to verify production passed BOTH the <=500ms
          // timeout signal AND abortController.signal BEFORE fetchSpy refreshes the signal
          // (including when a pre-fetch Windows stall already expired Probe #2 with TimeoutError
          // while abortController.signal is still live).
          signalObserver = createProbeAbortSignalObserver({
            widenTimeoutsMs: [2_000],
            widenedTimeoutMs: 5_000,
          });
          fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            if (extractFetchRequestUrl(input) !== targetUrl) {
              return await realFetch(input, init);
            }
            latestRawProbeSignal = init?.signal instanceof AbortSignal ? init.signal : null;
            const fetchInit = refreshNonAbortedProbeSignalInit(init, abortController.signal);
            latestRefreshedProbeSignal =
              fetchInit?.signal instanceof AbortSignal ? fetchInit.signal : null;
            return await realFetch(input, fetchInit);
          });
        }
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
        let caughtError: Error | null = null;
        let settledAt = 0;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, boundPort, abortController.signal);
          settledAt = Date.now();
        } catch (err) {
          settledAt = Date.now();
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        const slowProbeObservedClose = await waitForSignalPromise(slowProbeClosedPromise, 2_000);
        expect(resolvedHandle, testCase.label).toBeNull();
        expect(caughtError, testCase.label).not.toBeNull();
        expect(caughtError!.message, testCase.label).toContain(testCase.abortMessage);
        expect(probeRequestsBeforeAbort, testCase.label).toBe(2);
        expect(slowProbeClosedBeforeAbort, testCase.label).toBe(false);
        expect(probeRequests, testCase.label).toBe(2);
        expect(abortedAt, testCase.label).toBeGreaterThan(0);
        expect(signalObserver.observedTimeoutsMs, testCase.label).toContain(2_000);
        expect(getAppliedTimeoutsForRawMs(signalObserver, 2_000), testCase.label).toEqual([5_000]);
        // [R99-2] Verify production probeAshtideHttp itself constructed AbortSignal.any with BOTH
        // the <=500ms warming timeout signal AND the exact abortController.signal (anti-masking).
        expectProductionCompositeProbeSignal({
          observer: signalObserver,
          signal: rawInFlightSignal,
          callerSignal: abortController.signal,
          expectedTimeoutMs: { min: 1, max: 500 },
          expectedAppliedTimeoutMs: testCase.waitForRawTimeoutFirst
            ? { min: 1, max: 500 }
            : 5_000,
          label: testCase.label,
        });
        expect(rawAbortedImmediately, testCase.label).toBe(true);
        if (testCase.waitForRawTimeoutFirst) {
          // Proves production's raw 500ms WARMING_PROBE_TIMEOUT_MS genuinely expired with
          // TimeoutError BEFORE abortController.abort(abortReason), while
          // refreshNonAbortedProbeSignalInit kept Probe #2 in-flight and preserved abortReason.
          expect(rawAbortedBefore, testCase.label).toBe(true);
          expect(isTimeoutErrorReason(rawObservedReason), testCase.label).toBe(true);
          expect(inFlightSignal, testCase.label).not.toBe(rawInFlightSignal);
        } else {
          expect(inFlightSignal, testCase.label).toBe(rawInFlightSignal);
          expect(rawAbortedBefore, testCase.label).toBe(false);
          expect(rawObservedReason, testCase.label).toBe(abortReason);
        }
        expect(inFlightSignal, testCase.label).not.toBeNull();
        expect(inFlightSignal, testCase.label).not.toBe(abortController.signal);
        expect(abortedBefore, testCase.label).toBe(false);
        expect(abortedImmediately, testCase.label).toBe(true);
        expect(observedReason, testCase.label).toBe(abortReason);
        expect(slowProbeObservedClose, testCase.label).toBe(true);
        expect(delayedResponseSent, testCase.label).toBe(false);
        expect(slowProbeSocketClosedBeforeReply, testCase.label).toBe(true);
        expect(probe2ReceivedAt, testCase.label).toBeGreaterThanOrEqual(startedAt);
        expect(Math.max(0, settledAt - abortedAt), testCase.label).toBeLessThan(4_000);
        // [R74-6][R95-4B] Anchor pre-sentinel bound (<5000ms) to probe2ReceivedAt (when the 6000ms
        // sentinel starts) so it strictly proves abort beat the slow sentinel even after a raw 500ms stall.
        expect(Math.max(0, settledAt - probe2ReceivedAt), testCase.label).toBeLessThan(5_000);
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE)), testCase.label).toBe(false);
      } finally {
        signalObserver?.restore();
        fetchSpy?.mockRestore();
        rawTimeoutCleanup.detach?.();
        rawTimeoutCleanup.detach = null;
        if (rawTimeoutFallbackTimer !== null) {
          clearTimeout(rawTimeoutFallbackTimer);
        }
        if (abortTimer !== null) {
          clearTimeout(abortTimer);
        }
        for (const timer of responseTimers) {
          clearTimeout(timer);
        }
        await warmingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 20_000);

  it('[R60-5][R62-4][R63-4][R70-5] early-exit keeps polling after probe timeout (status=0) while sibling TCP port stays listening and recovers on subsequent 200', async () => {
    await withRetryableFreePort(async (targetPort) => {
      let siblingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let testShuttingDown = false;
      const openStalledResponses = new Set<HttpResponseWithEvents>();
      const destroyOpenStalledResponses = (): void => {
        for (const stalledRes of openStalledResponses) {
          stalledRes.socket?.destroy();
        }
        openStalledResponses.clear();
      };
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const tracker = createEarlyExitChildTracker();

      try {
        let fakeRootResolved = '';
        let postExitDrainedProbes = 0;
        let stalledProbeInFlight = false;
        let earlyExitStallObserved = false;
        let earlyExitAbortDurationMs: number | null = null;
        let stalledProbeSignal: AbortSignal | null = null;
        let stalledProbeTimeoutMs: number | null = null;
        const stalledAbortDurationsMs: number[] = [];
        let sawRecovered200 = false;

        siblingServer = createManagedHttpServer((_req, res) => {
          if (!tracker.isPostExitReady()) {
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming before exit');
            return;
          }
          // [R63-4][R70-5][R87-3] Deterministically drain the first 2 probes after the synchronous
          // ChildProcess 'exit' event with fast 503 responses so any in-flight live-poll probe
          // completes its 150ms loop delay and transitions into early-exit's pollWarmingQaServer
          // before we hold the stalled probe open.
          if (postExitDrainedProbes < 2) {
            postExitDrainedProbes += 1;
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('draining post-exit probe');
            return;
          }
          if (!earlyExitStallObserved) {
            if (stalledProbeInFlight) {
              // Do not release 200 until the stalled probe has actually been aborted by the client
              res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('waiting for stalled probe abort');
              return;
            }
            // [R70-5] Hold this early-exit probe open without replying until client aborts on
            // timeout, then unlock 200 recovery immediately on client disconnect without gating
            // on a tight abortDurationMs cutoff that could re-stall and exhaust the 2.5s grace window.
            const trackedRes = res as HttpResponseWithEvents;
            stalledProbeInFlight = true;
            openStalledResponses.add(trackedRes);
            const stalledAt = Date.now();
            stalledProbeSignal = findLatestFetchSignalForPort(fetchSpy.mock.calls, targetPort);
            stalledProbeTimeoutMs =
              stalledProbeSignal !== null
                ? findTimeoutMsForAbortSignal(
                    timeoutSpy.mock.calls,
                    timeoutSpy.mock.results,
                    stalledProbeSignal,
                  )
                : null;
            trackedRes.once('close', () => {
              stalledProbeInFlight = false;
              openStalledResponses.delete(trackedRes);
              if (!testShuttingDown && !trackedRes.writableEnded) {
                const abortDurationMs = Date.now() - stalledAt;
                stalledAbortDurationsMs.push(abortDurationMs);
                earlyExitStallObserved = true;
                earlyExitAbortDurationMs = abortDurationMs;
              }
            });
            return;
          }
          sawRecovered200 = true;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': 'qa-early-exit-stalled-sibling',
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void siblingServer!
            .listen(targetPort)
            .then(() => {
              tracker.startOsExitWatch(6_000);
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const childConfirmedDead = await tracker.waitForOsExit();
        expect(tracker.isPostExitReady()).toBe(true);
        expect(childConfirmedDead).toBe(true);
        expect(handle).not.toBeNull();
        expect(handle!.ownedByUs).toBe(false);
        expect(handle!.reusePath).toBe('early-exit');
        expect(postExitDrainedProbes).toBe(2);
        expect(earlyExitStallObserved).toBe(true);
        expect(stalledProbeSignal).not.toBeNull();
        expect(stalledProbeSignal!.aborted).toBe(true);
        expect(stalledProbeTimeoutMs).not.toBeNull();
        expect(stalledProbeTimeoutMs!).toBeGreaterThan(0);
        expect(stalledProbeTimeoutMs!).toBeLessThanOrEqual(500);
        expect(earlyExitAbortDurationMs).not.toBeNull();
        expect(earlyExitAbortDurationMs!).toBeGreaterThan(0);
        expect(earlyExitAbortDurationMs!).toBeLessThan(2_400);
        expect(stalledAbortDurationsMs.length).toBeGreaterThanOrEqual(1);
        expect(sawRecovered200).toBe(true);
        await handle!.stop();
      } finally {
        fetchSpy.mockRestore();
        timeoutSpy.mockRestore();
        tracker.restore();
        testShuttingDown = true;
        destroyOpenStalledResponses();
        const childPid = tracker.getChildPid();
        if (!tracker.isOsExitConfirmed() && childPid !== null) {
          killProcessTree(childPid);
        }
        await siblingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 15_000);

  it('[R60-5 / R66-5] preexisting 503 port-close falls back to spawning own server', async () => {
    // 1. Preexisting server returns 503 then immediately closes port -> pollWarmingQaServer detects port-closed -> spawns own fake Vite
    await withRetryableFreePort(async (targetPort) => {
      let closingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let sawInitial503 = false;
        closingServer = createManagedHttpServer((_req, res) => {
          sawInitial503 = true;
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('shutting down');
          // Stop accepting new connections without closeAllConnections() so the flushed 503 response completes cleanly
          closingServer?.server.close();
        });
        await closingServer.listen(targetPort);

        const listenErrorMarkerFile = 'child-listen-error.txt';
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'const port = Number(process.env.ASHTIDE_QA_PORT);',
            'const qaRoot = process.env.ASHTIDE_QA_ROOT;',
            'const qaInstance = process.env.ASHTIDE_QA_INSTANCE;',
            'const server = http.createServer((_req, res) => {',
            '  res.writeHead(200, {',
            "    Connection: 'close',",
            "    'Content-Type': 'text/html; charset=utf-8',",
            "    'Cross-Origin-Opener-Policy': 'same-origin',",
            "    'Cross-Origin-Embedder-Policy': 'require-corp',",
            "    'X-Ashtide-Qa-Root': qaRoot,",
            "    'X-Ashtide-Qa-Instance': qaInstance,",
            "    'X-Ashtide-Qa-Phaser-Mode': process.env.ASHTIDE_PHASER_MODE || '',",
            '  });',
            `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
            '});',
            "server.once('error', (err) => {",
            "  const code = err && typeof err.code === 'string' ? err.code : 'UNKNOWN';",
            "  const message = err && typeof err.message === 'string' ? err.message : String(err);",
            `  fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(listenErrorMarkerFile)}), code, 'utf8');`,
            "  fs.writeSync(2, 'Fake Vite listen error (' + code + '): ' + message + '\\n');",
            '  process.exit(1);',
            '});',
            "server.listen(port, '127.0.0.1', () => {",
            "  process.stdout.write('  Local:   http://127.0.0.1:' + port + '/\\n');",
            '});',
          ].join('\n'),
        );

        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (!isTransientPortStealError(err, targetPort)) {
            const listenErrorPath = join(fakeRoot, listenErrorMarkerFile);
            if (existsSync(listenErrorPath)) {
              const listenErrorCode = readFileSync(listenErrorPath, 'utf8').trim();
              if (listenErrorCode === 'EADDRINUSE') {
                const baseMessage = err instanceof Error ? err.message : String(err);
                throw new Error(`${baseMessage}\nChild listen error code: ${listenErrorCode}`);
              }
            }
          }
          throw err;
        }
        expect(sawInitial503).toBe(true);
        expect(handle.ownedByUs).toBe(true);
        expect(handle.port).toBe(targetPort);
        expect(handle.pid).not.toBeNull();
        expect(handle.reusePath).toBeUndefined();
        childPid = handle.pid;
        await handle.stop();
        handle = null;
        if (childPid !== null) {
          childConfirmedDead = await waitForProcessExit(childPid);
          expect(childConfirmedDead).toBe(true);
        }
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);
      } finally {
        if (handle !== null) {
          await handle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await closingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 15_000);

  it('[R60-5 / R66-5] stalled 503 timeout preserves HTTP status 503 without spawning', async () => {
    // 2. Preexisting server returns 503 then hangs on all follow-up probes until grace window expires -> preserves HTTP status 503 and never spawns child
    let stalledServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    const responseTimers: ReturnType<typeof setTimeout>[] = [];

    try {
      let probeCount = 0;
      stalledServer = createManagedHttpServer((_req, res) => {
        probeCount += 1;
        if (probeCount === 1) {
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          return;
        }
        // Stall every subsequent probe past 500ms so trailing probe returns status=0 while TCP stays listening
        const timer = setTimeout(() => {
          try {
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('still stalled');
          } catch {
            // Client already timed out
          }
        }, 5_000);
        responseTimers.push(timer);
      });

      const boundPort = await stalledServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        await ensureViteServer(fakeRoot, boundPort);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const elapsedMs = Date.now() - startedAt;

      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain(`Port ${boundPort} is already occupied`);
      expect(caughtError!.message).toContain('HTTP status 503');
      expect(caughtError!.message).not.toContain('HTTP status 0');
      expect(probeCount).toBeGreaterThanOrEqual(2);
      expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
      expect(elapsedMs).toBeGreaterThanOrEqual(2_000);
      expect(elapsedMs).toBeLessThan(8_000);

      // Verify isPortListening / probeTcpPortState sanitizes non-finite & 32-bit-overflowing timeoutMs safely
      expect(await isPortListening(boundPort, '127.0.0.1', Number.NaN)).toBe(true);
      expect(await isPortListening(boundPort, '127.0.0.1', Number.POSITIVE_INFINITY)).toBe(true);
      expect(await isPortListening(boundPort, '127.0.0.1', 2_147_483_648)).toBe(true);
    } finally {
      for (const timer of responseTimers) {
        clearTimeout(timer);
      }
      await stalledServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 15_000);

  it('[R61-4][R62-1] isPortListening and ensureViteServer initial port probe honor already-aborted and delayed AbortSignal promptly with zero leak', async () => {
    const acceptedSockets = new Set<NetSocket>();
    let connectionCount = 0;
    const netServer = createNetServer((socket) => {
      connectionCount += 1;
      acceptedSockets.add(socket);
      socket.on('error', () => {
        // Ignore peer reset from probe destroy
      });
      socket.once('close', () => {
        acceptedSockets.delete(socket);
      });
    });

    const assertSingleAbortListenerRemoved = (
      addCalls: ReadonlyArray<ReadonlyArray<unknown>>,
      removeCalls: ReadonlyArray<ReadonlyArray<unknown>>,
    ): void => {
      const added = addCalls.filter(([eventName]) => eventName === 'abort');
      const removed = removeCalls.filter(([eventName]) => eventName === 'abort');
      expect(added).toHaveLength(1);
      expect(removed).toHaveLength(1);
      const listener = added[0]?.[1];
      expect(typeof listener).toBe('function');
      expect(removed[0]?.[1]).toBe(listener);
    };

    interface CapturedProbeSocket {
      readonly destroyed?: boolean;
      once(event: string, listener: () => void): unknown;
    }

    const delayedAbortCleanup: { cancel: (() => void) | null } = { cancel: null };
    const entryAbortCleanup: { cancel: (() => void) | null } = { cancel: null };
    let connectSpy: { mockRestore(): void } | null = null;
    let fakeRoot: string | null = null;
    const netServerState: { listening: boolean } = { listening: false };

    try {
      const boundPort = await new Promise<number>((resolvePort, rejectPort) => {
        netServer.once('error', rejectPort);
        netServer.listen(0, '127.0.0.1', () => {
          netServerState.listening = true;
          const addr = netServer.address();
          if (addr === null || typeof addr === 'string') {
            rejectPort(new Error('Failed to resolve bound TCP test server port'));
            return;
          }
          resolvePort(addr.port);
        });
      });

      // 1. [R96-5A] Already-aborted AbortSignal returns false immediately (<2500ms, well below 5000ms sentinel timeout) without opening a socket
      connectionCount = 0;
      const alreadyAborted = new AbortController();
      alreadyAborted.abort(new Error('r61-4 already aborted'));
      const abortedStart = Date.now();
      const abortedListening = await isPortListening(
        boundPort,
        '127.0.0.1',
        5_000,
        alreadyAborted.signal,
      );
      const abortedElapsedMs = Date.now() - abortedStart;
      expect(abortedListening).toBe(false);
      expect(abortedElapsedMs).toBeLessThan(2_500);
      expect(connectionCount).toBe(0);

      // 2. Non-aborted AbortSignal succeeds normally and detaches its exact abort listener on settle
      const normalController = new AbortController();
      const normalAddSpy = vi.spyOn(normalController.signal, 'addEventListener');
      const normalRemoveSpy = vi.spyOn(normalController.signal, 'removeEventListener');
      try {
        expect(
          await isPortListening(boundPort, '127.0.0.1', 400, normalController.signal),
        ).toBe(true);
        assertSingleAbortListenerRemoved(normalAddSpy.mock.calls, normalRemoveSpy.mock.calls);
      } finally {
        normalAddSpy.mockRestore();
        normalRemoveSpy.mockRestore();
      }

      // Capture NetSocket prototype so we can deterministically hold connect() pending for delayed-abort checks
      const sampleSocket = createConnection({ host: '127.0.0.1', port: boundPort });
      sampleSocket.on('error', () => {
        // Ignore immediate destroy error
      });
      const socketProto = Object.getPrototypeOf(sampleSocket) as {
        connect: (this: CapturedProbeSocket, ...args: unknown[]) => unknown;
      };
      sampleSocket.destroy();

      const captured: { socket: CapturedProbeSocket | null } = { socket: null };
      let onConnectCaptured: ((socket: CapturedProbeSocket) => void) | null = null;
      const resetCapturedSocket = (): void => {
        captured.socket = null;
      };
      connectSpy = vi.spyOn(socketProto, 'connect').mockImplementation(function (
        this: CapturedProbeSocket,
      ) {
        captured.socket = this;
        onConnectCaptured?.(this);
        return this;
      });

      // 3. [R62-1][R63-3][R96-5A] Delayed AbortSignal triggered via post-connect queueMicrotask (runs strictly before libuv timers) cancels in-flight probe (<2500ms post-abort, well below 5000ms timeout) without socket timeout, destroys socket, and removes its exact abort listener
      const delayedController = new AbortController();
      const delayedAddSpy = vi.spyOn(delayedController.signal, 'addEventListener');
      const delayedRemoveSpy = vi.spyOn(delayedController.signal, 'removeEventListener');
      try {
        const delayedTiming: { abortedAt: number | null } = { abortedAt: null };
        let delayedSocketTimedOut = false;
        onConnectCaptured = (socket) => {
          socket.once('timeout', () => {
            delayedSocketTimedOut = true;
          });
          if (delayedAbortCleanup.cancel === null && delayedTiming.abortedAt === null) {
            delayedAbortCleanup.cancel = scheduleMicrotask(() => {
              delayedAbortCleanup.cancel = null;
              delayedTiming.abortedAt = Date.now();
              delayedController.abort(new Error('r61-4 delayed abort'));
            });
          }
        };
        const delayedListening = await isPortListening(
          boundPort,
          '127.0.0.1',
          5_000,
          delayedController.signal,
        );
        const delayedSettledAt = Date.now();
        const delayedAbortedAt = delayedTiming.abortedAt;
        expect(delayedListening).toBe(false);
        expect(delayedAbortedAt).not.toBeNull();
        expect(Math.max(0, delayedSettledAt - (delayedAbortedAt ?? 0))).toBeLessThan(2_500);
        expect(captured.socket).not.toBeNull();
        expect(captured.socket?.destroyed).toBe(true);
        expect(delayedSocketTimedOut).toBe(false);
        assertSingleAbortListenerRemoved(delayedAddSpy.mock.calls, delayedRemoveSpy.mock.calls);
      } finally {
        onConnectCaptured = null;
        delayedAddSpy.mockRestore();
        delayedRemoveSpy.mockRestore();
      }

      // 4. [R62-1][R63-3][R96-5A] ensureViteServer entry isPortListening(port, '127.0.0.1', 400, signal) aborts via deterministic post-connect queueMicrotask (runs strictly before libuv timers so >=400ms stalls cannot invert timeout vs abort; <2500ms post-abort, well below 5000ms grace/30000ms startup) without firing socket timeout or spawning child
      resetCapturedSocket();
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      const entryController = new AbortController();
      const entryAddSpy = vi.spyOn(entryController.signal, 'addEventListener');
      const entryRemoveSpy = vi.spyOn(entryController.signal, 'removeEventListener');
      try {
        const entryTiming: { abortedAt: number | null } = { abortedAt: null };
        let entrySocketTimedOut = false;
        let entryConnectCount = 0;
        onConnectCaptured = (socket) => {
          entryConnectCount += 1;
          socket.once('timeout', () => {
            entrySocketTimedOut = true;
          });
          if (entryAbortCleanup.cancel === null && entryTiming.abortedAt === null) {
            entryAbortCleanup.cancel = scheduleMicrotask(() => {
              entryAbortCleanup.cancel = null;
              entryTiming.abortedAt = Date.now();
              entryController.abort(new Error('r61-4 initial port probe abort'));
            });
          }
        };
        let entryError: Error | null = null;
        try {
          await ensureViteServer(fakeRoot, boundPort, entryController.signal);
        } catch (err) {
          entryError = err instanceof Error ? err : new Error(String(err));
        }
        const entrySettledAt = Date.now();
        const entryAbortedAt = entryTiming.abortedAt;
        expect(entryError).not.toBeNull();
        expect(entryError?.message).toContain('r61-4 initial port probe abort');
        expect(entryAbortedAt).not.toBeNull();
        expect(Math.max(0, entrySettledAt - (entryAbortedAt ?? 0))).toBeLessThan(2_500);
        expect(entryConnectCount).toBe(1);
        expect(captured.socket).not.toBeNull();
        expect(captured.socket?.destroyed).toBe(true);
        expect(entrySocketTimedOut).toBe(false);
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
        assertSingleAbortListenerRemoved(entryAddSpy.mock.calls, entryRemoveSpy.mock.calls);
      } finally {
        onConnectCaptured = null;
        entryAddSpy.mockRestore();
        entryRemoveSpy.mockRestore();
      }
    } finally {
      delayedAbortCleanup.cancel?.();
      entryAbortCleanup.cancel?.();
      connectSpy?.mockRestore();
      for (const socket of acceptedSockets) {
        socket.destroy();
      }
      acceptedSockets.clear();
      if (netServerState.listening || netServer.address() !== null) {
        await new Promise<void>((resolveClose) => {
          netServer.close(() => resolveClose());
        });
      }
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R62-2] waitForPortClosed keeps polling when TCP probe times out (never flattens timeout to closed) and returns true once port closes', async () => {
    const acceptedSockets = new Set<NetSocket>();
    const netServer = createNetServer((socket) => {
      acceptedSockets.add(socket);
      socket.on('error', () => {
        // Ignore peer reset from probe destroy
      });
      socket.once('close', () => {
        acceptedSockets.delete(socket);
      });
    });

    interface ProbeSocketLike {
      once(event: string, listener: () => void): unknown;
      emit(event: string): boolean;
      connect(...args: unknown[]): unknown;
      setTimeout(timeout: number, ...args: unknown[]): unknown;
    }

    let connectSpy: { mockRestore(): void } | null = null;
    let setTimeoutSpy: { mockRestore(): void } | null = null;
    const transientTimeoutCleanup: { cancel: (() => void) | null } = { cancel: null };
    const netServerState: { listening: boolean } = { listening: false };

    const closeNetServer = async (): Promise<void> => {
      for (const socket of acceptedSockets) {
        socket.destroy();
      }
      acceptedSockets.clear();
      if (netServerState.listening || netServer.address() !== null) {
        netServerState.listening = false;
        await new Promise<void>((resolveClose) => {
          netServer.close(() => resolveClose());
        });
      }
    };

    try {
      const boundPort = await new Promise<number>((resolvePort, rejectPort) => {
        netServer.once('error', rejectPort);
        netServer.listen(0, '127.0.0.1', () => {
          netServerState.listening = true;
          const addr = netServer.address();
          if (addr === null || typeof addr === 'string') {
            rejectPort(new Error('Failed to resolve bound TCP test server port'));
            return;
          }
          resolvePort(addr.port);
        });
      });

      const sampleSocket = createConnection({ host: '127.0.0.1', port: boundPort });
      sampleSocket.on('error', () => {
        // Ignore immediate destroy error
      });
      const socketProto = Object.getPrototypeOf(sampleSocket) as ProbeSocketLike;
      const origConnect = socketProto.connect;
      const origSetTimeout = socketProto.setTimeout;
      sampleSocket.destroy();

      // 1. Hanging connect() emits real socket 'timeout' without 'connect'/'error':
      //    waitForPortClosed(port, 450) must bound single probe timeout to <=450ms and return false (never misclassify 'timeout' as closed).
      let timeoutEvents = 0;
      const observedTimeouts: number[] = [];
      setTimeoutSpy = vi.spyOn(socketProto, 'setTimeout').mockImplementation(function (
        this: ProbeSocketLike,
        timeout: number,
        ...rest: unknown[]
      ) {
        if (timeout > 0) {
          observedTimeouts.push(timeout);
        }
        return origSetTimeout.call(this, timeout, ...rest);
      });
      connectSpy = vi.spyOn(socketProto, 'connect').mockImplementation(function (
        this: ProbeSocketLike,
      ) {
        this.once('timeout', () => {
          timeoutEvents += 1;
        });
        return this;
      });

      const closedWhileHanging = await waitForPortClosed(boundPort, 450);
      expect(closedWhileHanging).toBe(false);
      expect(timeoutEvents).toBeGreaterThanOrEqual(1);
      expect(observedTimeouts.length).toBeGreaterThanOrEqual(1);
      expect(Math.max(...observedTimeouts)).toBeLessThanOrEqual(450);

      connectSpy.mockRestore();
      connectSpy = null;
      setTimeoutSpy.mockRestore();
      setTimeoutSpy = null;

      // 2. [R63-3][R96-5A] Single transient 'timeout' probe (via queueMicrotask, strictly before libuv timers) followed by real listening probes must keep polling until deadline and return false (generous 1000ms budget avoids Windows timer/parallel-load false reds).
      let probeCalls = 0;
      let realConnectCalls = 0;
      connectSpy = vi.spyOn(socketProto, 'connect').mockImplementation(function (
        this: ProbeSocketLike,
        ...args: unknown[]
      ) {
        probeCalls += 1;
        if (probeCalls === 1) {
          transientTimeoutCleanup.cancel = scheduleMicrotask(() => {
            transientTimeoutCleanup.cancel = null;
            this.emit('timeout');
          });
          return this;
        }
        realConnectCalls += 1;
        return origConnect.apply(this, args);
      });

      const closedAfterTransientTimeout = await waitForPortClosed(boundPort, 1_000);
      expect(probeCalls).toBeGreaterThanOrEqual(2);
      expect(realConnectCalls).toBeGreaterThanOrEqual(1);
      expect(closedAfterTransientTimeout).toBe(false);

      connectSpy.mockRestore();
      connectSpy = null;

      // 3. [R96-5A] Once the server closes its listening socket, waitForPortClosed observes 'closed' and resolves true promptly (<2500ms, well below 5000ms sentinel timeout).
      await closeNetServer();
      const closeStart = Date.now();
      expect(await waitForPortClosed(boundPort, 5_000)).toBe(true);
      expect(Date.now() - closeStart).toBeLessThan(2_500);
    } finally {
      transientTimeoutCleanup.cancel?.();
      connectSpy?.mockRestore();
      setTimeoutSpy?.mockRestore();
      await closeNetServer();
    }
  }, 20_000);

  it('[R62-3] ensureViteServer enters pollWarmingQaServer when preexisting probe returns status=0 (TOCTOU port-close falls back to own spawn; transient drop recovers to preexisting)', async () => {
    // 1. Preexisting port closes immediately on first HTTP connection (status=0 TOCTOU) -> falls back to spawning own Vite server (ownedByUs=true)
    await withRetryableFreePort(async (targetPort) => {
      let closingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let sawInitialHttpProbe = false;
        closingServer = createManagedHttpServer((req, _res) => {
          sawInitialHttpProbe = true;
          (req as HttpRequestWithSocket).socket?.destroy();
          closingServer?.server.close();
          (
            closingServer?.server as (Server & { closeAllConnections?: () => void }) | undefined
          )?.closeAllConnections?.();
        });
        await closingServer.listen(targetPort);

        const listenErrorMarkerFile = 'child-listen-error.txt';
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'const port = Number(process.env.ASHTIDE_QA_PORT);',
            'const qaRoot = process.env.ASHTIDE_QA_ROOT;',
            'const qaInstance = process.env.ASHTIDE_QA_INSTANCE;',
            'const server = http.createServer((_req, res) => {',
            '  res.writeHead(200, {',
            "    Connection: 'close',",
            "    'Content-Type': 'text/html; charset=utf-8',",
            "    'Cross-Origin-Opener-Policy': 'same-origin',",
            "    'Cross-Origin-Embedder-Policy': 'require-corp',",
            "    'X-Ashtide-Qa-Root': qaRoot,",
            "    'X-Ashtide-Qa-Instance': qaInstance,",
            "    'X-Ashtide-Qa-Phaser-Mode': process.env.ASHTIDE_PHASER_MODE || '',",
            '  });',
            `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
            '});',
            "server.once('error', (err) => {",
            "  const code = err && typeof err.code === 'string' ? err.code : 'UNKNOWN';",
            "  const message = err && typeof err.message === 'string' ? err.message : String(err);",
            `  fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(listenErrorMarkerFile)}), code, 'utf8');`,
            "  fs.writeSync(2, 'Fake Vite listen error (' + code + '): ' + message + '\\n');",
            '  process.exit(1);',
            '});',
            "server.listen(port, '127.0.0.1', () => {",
            "  process.stdout.write('  Local:   http://127.0.0.1:' + port + '/\\n');",
            '});',
          ].join('\n'),
        );

        let caughtError: Error | null = null;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          const listenErrorPath = join(fakeRoot, listenErrorMarkerFile);
          if (existsSync(listenErrorPath)) {
            const listenErrorCode = readFileSync(listenErrorPath, 'utf8').trim();
            if (listenErrorCode === 'EADDRINUSE') {
              const baseMessage = err instanceof Error ? err.message : String(err);
              throw new Error(`${baseMessage}\nChild listen error code: ${listenErrorCode}`);
            }
          }
          if (!sawInitialHttpProbe && isTransientPortStealError(err, targetPort)) {
            throw err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        expect(sawInitialHttpProbe).toBe(true);
        expect(caughtError).toBeNull();
        expect(handle).not.toBeNull();
        expect(handle!.ownedByUs).toBe(true);
        expect(handle!.port).toBe(targetPort);
        expect(handle!.pid).not.toBeNull();
        expect(handle!.reusePath).toBeUndefined();
        childPid = handle!.pid;
        await handle!.stop();
        handle = null;
        if (childPid !== null) {
          childConfirmedDead = await waitForProcessExit(childPid);
          expect(childConfirmedDead).toBe(true);
        }
        expect(await isPortListening(targetPort, '127.0.0.1', 400)).toBe(false);
      } finally {
        if (handle !== null) {
          await handle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await closingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });

    // 2. Preexisting server drops first HTTP connection (status=0) then serves matching QA 200 -> reuses preexisting without spawning child
    {
      let recoveringServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;

      try {
        let fakeRootResolved = '';
        let probeCount = 0;
        recoveringServer = createManagedHttpServer((req, res) => {
          probeCount += 1;
          if (probeCount === 1) {
            (req as HttpRequestWithSocket).socket?.destroy();
            return;
          }
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'X-Ashtide-Qa-Root': fakeRootResolved,
            'X-Ashtide-Qa-Instance': 'qa-preexisting-status0-recovered',
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        });

        const boundPort = await recoveringServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'process.exit(1);',
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const handle = await ensureViteServer(fakeRoot, boundPort);
        expect(probeCount).toBe(2);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(boundPort);
        expect(handle.reusePath).toBe('preexisting');
        expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
        await handle.stop();
      } finally {
        await recoveringServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 20_000);

  it('[R63-5] preexisting server stalling initial 2s probe (status=0) still receives full grace window to detect port-close and fall back to spawning own Vite', async () => {
    const outcome = await withRetryableFreePort(async (targetPort) => {
      let closingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      const openStalledResponses = new Set<HttpResponseWithEvents>();
      let closeDelayTimer: ReturnType<typeof setTimeout> | null = null;
      let disposed = false;

      const destroyOpenStalledResponses = (): void => {
        for (const stalledRes of openStalledResponses) {
          stalledRes.socket?.destroy();
        }
        openStalledResponses.clear();
      };

      try {
        let probeCount = 0;
        let sawInitialHttpProbe = false;
        let probe1Aborted = false;
        let probe2Aborted = false;
        let serverClosed = false;

        closingServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          const currentProbe = probeCount;
          if (currentProbe === 1) {
            sawInitialHttpProbe = true;
          }
          if (currentProbe <= 2) {
            const trackedRes = res as HttpResponseWithEvents;
            openStalledResponses.add(trackedRes);
            trackedRes.once('close', () => {
              openStalledResponses.delete(trackedRes);
              if (!trackedRes.writableEnded) {
                if (currentProbe === 1) {
                  probe1Aborted = true;
                } else if (currentProbe === 2) {
                  probe2Aborted = true;
                  if (!disposed && closeDelayTimer === null) {
                    // Close slightly after probe #2 aborts so a graceDeadline computed before the
                    // initial 2s probe (already expired at ~2500ms) fails with HTTP status 0,
                    // while a post-probe graceDeadline still has ~2000ms left to detect port-closed
                    // and fall back to spawning our own server.
                    closeDelayTimer = setTimeout(() => {
                      closeDelayTimer = null;
                      if (disposed) {
                        return;
                      }
                      serverClosed = true;
                      destroyOpenStalledResponses();
                      closingServer?.server.close();
                      (
                        closingServer?.server as
                          | (Server & { closeAllConnections?: () => void })
                          | undefined
                      )?.closeAllConnections?.();
                    }, 25);
                  }
                }
              }
            });
            return;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('closing');
        });
        await closingServer.listen(targetPort);

        const listenErrorMarkerFile = 'child-listen-error.txt';
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'const port = Number(process.env.ASHTIDE_QA_PORT);',
            'const qaRoot = process.env.ASHTIDE_QA_ROOT;',
            'const qaInstance = process.env.ASHTIDE_QA_INSTANCE;',
            'const server = http.createServer((_req, res) => {',
            '  res.writeHead(200, {',
            "    Connection: 'close',",
            "    'Content-Type': 'text/html; charset=utf-8',",
            "    'Cross-Origin-Opener-Policy': 'same-origin',",
            "    'Cross-Origin-Embedder-Policy': 'require-corp',",
            "    'X-Ashtide-Qa-Root': qaRoot,",
            "    'X-Ashtide-Qa-Instance': qaInstance,",
            "    'X-Ashtide-Qa-Phaser-Mode': process.env.ASHTIDE_PHASER_MODE || '',",
            '  });',
            `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
            '});',
            "server.once('error', (err) => {",
            "  const code = err && typeof err.code === 'string' ? err.code : 'UNKNOWN';",
            "  const message = err && typeof err.message === 'string' ? err.message : String(err);",
            `  fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(listenErrorMarkerFile)}), code, 'utf8');`,
            "  fs.writeSync(2, 'Fake Vite listen error (' + code + '): ' + message + '\\n');",
            '  process.exit(1);',
            '});',
            "server.listen(port, '127.0.0.1', () => {",
            "  process.stdout.write('  Local:   http://127.0.0.1:' + port + '/\\n');",
            '});',
          ].join('\n'),
        );

        let caughtError: Error | null = null;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          const listenErrorPath = join(fakeRoot, listenErrorMarkerFile);
          if (existsSync(listenErrorPath)) {
            const listenErrorCode = readFileSync(listenErrorPath, 'utf8').trim();
            if (listenErrorCode === 'EADDRINUSE') {
              const baseMessage = err instanceof Error ? err.message : String(err);
              throw new Error(`${baseMessage}\nChild listen error code: ${listenErrorCode}`);
            }
          }
          if (!sawInitialHttpProbe && isTransientPortStealError(err, targetPort)) {
            throw err;
          }
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        const resolvedSummary =
          handle === null
            ? null
            : {
                ownedByUs: handle.ownedByUs,
                port: handle.port,
                pid: handle.pid,
                reusePath: handle.reusePath,
              };
        let portStillListeningAfterStop: boolean | null = null;
        if (handle !== null) {
          childPid = handle.pid;
          await handle.stop();
          handle = null;
          if (childPid !== null) {
            childConfirmedDead = await waitForProcessExit(childPid);
          }
          portStillListeningAfterStop = await isPortListening(targetPort, '127.0.0.1', 400);
        }

        return {
          targetPort,
          probe1Aborted,
          probe2Aborted,
          serverClosed,
          caughtError,
          resolvedSummary,
          childConfirmedDead,
          portStillListeningAfterStop,
        };
      } finally {
        disposed = true;
        if (closeDelayTimer !== null) {
          clearTimeout(closeDelayTimer);
          closeDelayTimer = null;
        }
        destroyOpenStalledResponses();
        if (handle !== null) {
          await handle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await closingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });

    expect(outcome.probe1Aborted).toBe(true);
    expect(outcome.caughtError).toBeNull();
    expect(outcome.probe2Aborted).toBe(true);
    expect(outcome.serverClosed).toBe(true);
    expect(outcome.resolvedSummary).not.toBeNull();
    expect(outcome.resolvedSummary!.ownedByUs).toBe(true);
    expect(outcome.resolvedSummary!.port).toBe(outcome.targetPort);
    expect(outcome.resolvedSummary!.pid).not.toBeNull();
    expect(outcome.resolvedSummary!.reusePath).toBeUndefined();
    expect(outcome.childConfirmedDead).toBe(true);
    expect(outcome.portStillListeningAfterStop).toBe(false);
  }, 20_000);

  it('[R63-5] preexisting server stalling initial 2s probe (status=0) still receives full grace window to recover on subsequent 200 without spawning child', async () => {
    let recoveringServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let closeWaitTimer: ReturnType<typeof setTimeout> | null = null;
    const clearCloseWaitTimer = (): void => {
      if (closeWaitTimer !== null) {
        clearTimeout(closeWaitTimer);
        closeWaitTimer = null;
      }
    };
    const delay = (ms: number): Promise<void> =>
      new Promise<void>((resolveDelay) => {
        clearCloseWaitTimer();
        closeWaitTimer = setTimeout(() => {
          closeWaitTimer = null;
          resolveDelay();
        }, ms);
      });
    const openStalledResponses = new Set<HttpResponseWithEvents>();
    const destroyOpenStalledResponses = (): void => {
      for (const stalledRes of openStalledResponses) {
        stalledRes.socket?.destroy();
      }
      openStalledResponses.clear();
    };

    try {
      let fakeRootResolved = '';
      let probeCount = 0;
      let probe1Aborted = false;
      let probe2Aborted = false;
      let resolveProbe1Closed: () => void = () => {};
      let resolveProbe2Closed: () => void = () => {};
      const probe1Closed = new Promise<void>((resolvePromise) => {
        resolveProbe1Closed = resolvePromise;
      });
      const probe2Closed = new Promise<void>((resolvePromise) => {
        resolveProbe2Closed = resolvePromise;
      });

      recoveringServer = createManagedHttpServer((_req, res) => {
        probeCount += 1;
        const currentProbe = probeCount;
        if (currentProbe <= 2) {
          const trackedRes = res as HttpResponseWithEvents;
          openStalledResponses.add(trackedRes);
          trackedRes.once('close', () => {
            openStalledResponses.delete(trackedRes);
            if (!trackedRes.writableEnded) {
              if (currentProbe === 1) {
                probe1Aborted = true;
              } else if (currentProbe === 2) {
                probe2Aborted = true;
              }
            }
            if (currentProbe === 1) {
              resolveProbe1Closed();
            } else if (currentProbe === 2) {
              resolveProbe2Closed();
            }
          });
          return;
        }
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'X-Ashtide-Qa-Root': fakeRootResolved,
          'X-Ashtide-Qa-Instance': 'qa-preexisting-r63-5-recovered',
          [QA_PHASER_MODE_HEADER]: 'slim',
        });
        res.end(VALID_ASHTIDE_HTML);
      });

      const boundPort = await recoveringServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      fakeRootResolved = resolve(fakeRoot);

      const handle = await ensureViteServer(fakeRoot, boundPort);
      try {
        await Promise.race([Promise.all([probe1Closed, probe2Closed]), delay(500)]);
      } finally {
        clearCloseWaitTimer();
      }
      expect(probe1Aborted).toBe(true);
      expect(probe2Aborted).toBe(true);
      expect(probeCount).toBe(3);
      expect(handle.ownedByUs).toBe(false);
      expect(handle.pid).toBeNull();
      expect(handle.port).toBe(boundPort);
      expect(handle.reusePath).toBe('preexisting');
      expect(existsSync(join(fakeRoot, CHILD_PID_MARKER_FILE))).toBe(false);
      await handle.stop();
    } finally {
      clearCloseWaitTimer();
      destroyOpenStalledResponses();
      await recoveringServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 10_000);

  it('[R53-6] finalizeEndHeapBeforeGetResult guarantees endPhaseHeap attempt is recorded even when both CDP heap reads return null', async () => {
    const tracker = createEndPhaseHeapTracker();
    expect(tracker.hasAttempted()).toBe(false);
    expect(tracker.shouldRunPostGetResultFallback()).toBe(true);

    const timeline: Array<{ frame: number; tide: number; usedMb: number }> = [];
    const { endHeapSnap, rawResult } = await finalizeEndHeapBeforeGetResult({
      hasEndPhaseHeapSnapshot: tracker.hasAttempted(),
      doneFrame: 1200,
      doneTide: 3,
      cdpHeapTimeline: timeline,
      readHeapMetricsMb: async () => ({ usedMb: null, totalMb: null }),
      collectPostGcMb: async () => null,
      getResult: async () => ({ renderedFrames: 1200, finalTide: 3 }),
    });

    expect(endHeapSnap).not.toBeNull();
    expect(rawResult).toEqual({ renderedFrames: 1200, finalTide: 3 });

    tracker.recordAttempt(endHeapSnap);
    expect(tracker.hasAttempted()).toBe(true);
    expect(tracker.shouldRunPostGetResultFallback()).toBe(false);
  });

  it('[R54-10] resolveFinalPreGcCdpHeapMb fails closed after attempted end-phase capture (preGcUsedMb=null, postGcEndMb=17.2) without reading post-GC heap', async () => {
    // 1. Transient pre-GC null + valid post-GC (17.2 MB): must fail closed with { usedMb: null, totalMb: null } and NEVER call fallback reader
    const attemptedNullPre = createEndPhaseHeapTracker();
    attemptedNullPre.recordAttempt({
      preGcUsedMb: null,
      preGcTotalMb: null,
      postGcEndMb: 17.2,
      postGcEndFrame: 1200,
    });
    expect(attemptedNullPre.hasAttempted()).toBe(true);
    expect(attemptedNullPre.getPreGcUsedMb()).toBeNull();
    expect(attemptedNullPre.getPostGcEndMb()).toBe(17.2);

    let fallbackCalls = 0;
    const failedClosed = await resolveFinalPreGcCdpHeapMb(attemptedNullPre, async () => {
      fallbackCalls += 1;
      return { usedMb: 17.2, totalMb: 32.0 };
    });
    expect(failedClosed).toEqual({ usedMb: null, totalMb: null });
    expect(fallbackCalls).toBe(0);

    // 2. Attempted end-phase capture where both pre-GC and post-GC returned null: still fails closed
    const attemptedBothNull = createEndPhaseHeapTracker();
    attemptedBothNull.recordAttempt({
      preGcUsedMb: null,
      preGcTotalMb: null,
      postGcEndMb: null,
      postGcEndFrame: null,
    });
    const failedClosedBothNull = await resolveFinalPreGcCdpHeapMb(attemptedBothNull, async () => {
      fallbackCalls += 1;
      return { usedMb: 19.4, totalMb: 36.0 };
    });
    expect(failedClosedBothNull).toEqual({ usedMb: null, totalMb: null });
    expect(fallbackCalls).toBe(0);

    // 3. Valid pre-GC capture: returns captured pre-GC metrics directly without calling fallback reader
    const capturedPre = createEndPhaseHeapTracker();
    capturedPre.recordAttempt({
      preGcUsedMb: 48.5,
      preGcTotalMb: 64.0,
      postGcEndMb: 17.2,
      postGcEndFrame: 1200,
    });
    const resolvedCaptured = await resolveFinalPreGcCdpHeapMb(capturedPre, async () => {
      fallbackCalls += 1;
      return { usedMb: 17.2, totalMb: 32.0 };
    });
    expect(resolvedCaptured).toEqual({ usedMb: 48.5, totalMb: 64.0 });
    expect(fallbackCalls).toBe(0);

    // 4. Unattempted tracker (no GC has run yet): invokes fallback reader once
    const unattempted = createEndPhaseHeapTracker();
    const resolvedFallback = await resolveFinalPreGcCdpHeapMb(unattempted, async () => {
      fallbackCalls += 1;
      return { usedMb: 41.25, totalMb: 58.0 };
    });
    expect(resolvedFallback).toEqual({ usedMb: 41.25, totalMb: 58.0 });
    expect(fallbackCalls).toBe(1);
  });

  const findPhaserSlimAlias = (
    alias: unknown,
  ): { readonly find: RegExp; readonly replacement: string } | undefined => {
    if (!Array.isArray(alias)) {
      return undefined;
    }
    for (const entry of alias) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        'find' in entry &&
        'replacement' in entry &&
        entry.find instanceof RegExp &&
        entry.find.source === '^phaser$' &&
        typeof entry.replacement === 'string'
      ) {
        return { find: entry.find, replacement: entry.replacement };
      }
    }
    return undefined;
  };

  const extractVitePluginNames = (plugins: unknown): string[] => {
    const list = Array.isArray(plugins)
      ? plugins
      : plugins !== undefined && plugins !== null
        ? [plugins]
        : [];
    const names: string[] = [];
    for (const item of list) {
      if (Array.isArray(item)) {
        names.push(...extractVitePluginNames(item));
      } else if (
        typeof item === 'object' &&
        item !== null &&
        'name' in item &&
        typeof item.name === 'string'
      ) {
        names.push(item.name);
      }
    }
    return names;
  };

  it('[R69-1] createViteQaConfig inherits root vite.config.ts phaser-slim alias, defines, optimizeDeps, and plugins while isolating ASHTIDE_QA_PORT and preserving QA headers', () => {
    const projectRoot = resolve(getProjectRoot());
    const expectedSlimEntry = resolve(projectRoot, 'tools/release/phaser-slim.js');
    const prevPort = process.env['PORT'];
    const prevQaPort = process.env['ASHTIDE_QA_PORT'];
    const prevQaRoot = process.env['ASHTIDE_QA_ROOT'];
    const prevQaInstance = process.env['ASHTIDE_QA_INSTANCE'];
    const prevPhaserMode = process.env['ASHTIDE_PHASER_MODE'];
    const prevBase = process.env['ASHTIDE_BASE'];

    try {
      delete process.env['ASHTIDE_PHASER_MODE'];
      delete process.env['ASHTIDE_QA_PORT'];
      delete process.env['ASHTIDE_QA_ROOT'];
      delete process.env['ASHTIDE_QA_INSTANCE'];
      delete process.env['ASHTIDE_BASE'];
      process.env['PORT'] = '29999';

      const qaConfig = createViteQaConfig('16786', projectRoot, 'qa-r69-instance');

      const phaserAlias = findPhaserSlimAlias(qaConfig.resolve?.alias);
      expect(phaserAlias).toBeDefined();
      expect(phaserAlias?.find.test('phaser')).toBe(true);
      expect(phaserAlias?.find.test('phaser/src/const.js')).toBe(false);
      expect(phaserAlias?.replacement).toBe(expectedSlimEntry);

      expect(qaConfig.define).toEqual(PHASER_SLIM_DEFINES);
      expect(qaConfig.define?.['typeof WEBGL_DEBUG']).toBe('false');
      expect(qaConfig.define?.['typeof PLUGIN_3D']).toBe('false');
      expect(qaConfig.define?.['typeof FEATURE_SOUND']).toBe('false');
      expect(qaConfig.define?.['typeof CANVAS_RENDERER']).toBe('true');
      expect(qaConfig.define?.['typeof WEBGL_RENDERER']).toBe('true');

      const expectedSlimMarker = `ashtide-qa-slim-fingerprint:${computePhaserSlimFingerprint(projectRoot, 'slim')}`;
      expect(qaConfig.optimizeDeps?.rolldownOptions?.transform?.define).toEqual(PHASER_SLIM_DEFINES);
      expect(extractVitePluginNames(qaConfig.optimizeDeps?.rolldownOptions?.plugins)).toEqual([
        'ashtide-phaser-slim-internals',
        expectedSlimMarker,
      ]);
      expect(extractVitePluginNames(qaConfig.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
        'ashtide-phaser-slim-internals',
        expectedSlimMarker,
      ]);
      expect(qaConfig.base).toBe('./');
      expect(qaConfig.build?.outDir).toBe('dist');

      // Ambient PORT=29999 must never hijack QA server/preview port
      expect(qaConfig.server.host).toBe('127.0.0.1');
      expect(qaConfig.server.port).toBe(16786);
      expect(qaConfig.server.strictPort).toBe(true);
      expect(qaConfig.preview.host).toBe('127.0.0.1');
      expect(qaConfig.preview.port).toBe(16786);
      expect(qaConfig.preview.strictPort).toBe(true);

      const defaultPortQaConfig = createViteQaConfig(undefined, projectRoot);
      expect(defaultPortQaConfig.server.port).toBe(16786);
      expect(defaultPortQaConfig.preview.port).toBe(16786);

      // COOP/COEP + X-Ashtide-Qa-Root + X-Ashtide-Qa-Instance headers remain intact
      for (const headers of [qaConfig.server.headers, qaConfig.preview.headers]) {
        expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
        expect(headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
        expect(headers[QA_ROOT_HEADER]).toBe(projectRoot);
        expect(headers[QA_INSTANCE_HEADER]).toBe('qa-r69-instance');
      }
    } finally {
      if (prevPort === undefined) {
        delete process.env['PORT'];
      } else {
        process.env['PORT'] = prevPort;
      }
      if (prevQaPort === undefined) {
        delete process.env['ASHTIDE_QA_PORT'];
      } else {
        process.env['ASHTIDE_QA_PORT'] = prevQaPort;
      }
      if (prevQaRoot === undefined) {
        delete process.env['ASHTIDE_QA_ROOT'];
      } else {
        process.env['ASHTIDE_QA_ROOT'] = prevQaRoot;
      }
      if (prevQaInstance === undefined) {
        delete process.env['ASHTIDE_QA_INSTANCE'];
      } else {
        process.env['ASHTIDE_QA_INSTANCE'] = prevQaInstance;
      }
      if (prevPhaserMode === undefined) {
        delete process.env['ASHTIDE_PHASER_MODE'];
      } else {
        process.env['ASHTIDE_PHASER_MODE'] = prevPhaserMode;
      }
      if (prevBase === undefined) {
        delete process.env['ASHTIDE_BASE'];
      } else {
        process.env['ASHTIDE_BASE'] = prevBase;
      }
    }
  }, 20_000);

  it('[R69-1] createViteQaConfig honors ASHTIDE_PHASER_MODE=full opt-out and defaults to slim when unset', () => {
    const projectRoot = resolve(getProjectRoot());
    const expectedSlimEntry = resolve(projectRoot, 'tools/release/phaser-slim.js');
    const prevPhaserMode = process.env['ASHTIDE_PHASER_MODE'];

    try {
      delete process.env['ASHTIDE_PHASER_MODE'];
      const slimConfig = createViteQaConfig('16786', projectRoot);
      expect(findPhaserSlimAlias(slimConfig.resolve?.alias)?.replacement).toBe(expectedSlimEntry);
      expect(slimConfig.define).toEqual(PHASER_SLIM_DEFINES);
      expect(extractVitePluginNames(slimConfig.plugins)).toContain('ashtide-phaser-slim-internals');

      process.env['ASHTIDE_PHASER_MODE'] = 'full';
      const fullConfig = createViteQaConfig('16786', projectRoot);
      expect(fullConfig.resolve?.alias).toBeUndefined();
      expect(fullConfig.resolve).toBeUndefined();
      expect(fullConfig.define).toBeUndefined();
      expect(fullConfig.optimizeDeps).toBeUndefined();
      expect(extractVitePluginNames(fullConfig.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
      ]);
      expect(fullConfig.server.port).toBe(16786);
      expect(fullConfig.server.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(fullConfig.server.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(fullConfig.server.headers[QA_ROOT_HEADER]).toBe(projectRoot);
    } finally {
      if (prevPhaserMode === undefined) {
        delete process.env['ASHTIDE_PHASER_MODE'];
      } else {
        process.env['ASHTIDE_PHASER_MODE'] = prevPhaserMode;
      }
    }
  }, 20_000);

  it('[R69-1] createViteQaConfig accepts temporary and non-existent custom rawRoot without throwing and resolves phaser-slim alias under rawRoot', () => {
    const prevPhaserMode = process.env['ASHTIDE_PHASER_MODE'];
    const tempRoot = mkdtempSync(join(tmpdir(), 'ashtide-r69-qa-root-'));
    const virtualRoot = join(tempRoot, 'non-existent-worktree');

    try {
      delete process.env['ASHTIDE_PHASER_MODE'];

      const tempConfig = createViteQaConfig('16786', tempRoot, 'qa-temp-root');
      expect(findPhaserSlimAlias(tempConfig.resolve?.alias)?.replacement).toBe(
        resolve(tempRoot, 'tools/release/phaser-slim.js'),
      );
      expect(tempConfig.define).toEqual(PHASER_SLIM_DEFINES);
      expect(extractVitePluginNames(tempConfig.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
        'ashtide-phaser-slim-internals',
        'ashtide-qa-slim-fingerprint:missing',
      ]);
      expect(extractVitePluginNames(tempConfig.optimizeDeps?.rolldownOptions?.plugins)).toEqual([
        'ashtide-phaser-slim-internals',
        'ashtide-qa-slim-fingerprint:missing',
      ]);
      expect(tempConfig.server.headers[QA_ROOT_HEADER]).toBe(resolve(tempRoot));
      expect(tempConfig.server.headers[QA_INSTANCE_HEADER]).toBe('qa-temp-root');

      const virtualConfig = createViteQaConfig('0', virtualRoot);
      expect(findPhaserSlimAlias(virtualConfig.resolve?.alias)?.replacement).toBe(
        resolve(virtualRoot, 'tools/release/phaser-slim.js'),
      );
      expect(virtualConfig.define).toEqual(PHASER_SLIM_DEFINES);
      expect(virtualConfig.server.port).toBe(0);
      expect(virtualConfig.server.strictPort).toBe(false);
      expect(virtualConfig.server.headers[QA_ROOT_HEADER]).toBe(resolve(virtualRoot));

      // Corrupted package.json exercises resolveQaBuildIdentity's try/catch fallback branch;
      // raw package.json bytes are still fingerprinted deterministically without JSON parsing.
      writeFileSync(join(tempRoot, 'package.json'), '{not-valid-json', 'utf8');
      expect(existsSync(join(tempRoot, 'package.json'))).toBe(true);
      const expectedCorruptPkgSlimFp = computePhaserSlimFingerprint(tempRoot, 'slim');
      expect(expectedCorruptPkgSlimFp).toMatch(/^[0-9a-f]{16}$/);
      const corruptPkgConfig = createViteQaConfig('16786', tempRoot);
      expect(findPhaserSlimAlias(corruptPkgConfig.resolve?.alias)?.replacement).toBe(
        resolve(tempRoot, 'tools/release/phaser-slim.js'),
      );
      expect(corruptPkgConfig.define).toEqual(PHASER_SLIM_DEFINES);
      expect(extractVitePluginNames(corruptPkgConfig.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
        'ashtide-phaser-slim-internals',
        `ashtide-qa-slim-fingerprint:${expectedCorruptPkgSlimFp}`,
      ]);
      expect(extractVitePluginNames(corruptPkgConfig.optimizeDeps?.rolldownOptions?.plugins)).toEqual([
        'ashtide-phaser-slim-internals',
        `ashtide-qa-slim-fingerprint:${expectedCorruptPkgSlimFp}`,
      ]);
      expect(corruptPkgConfig.server.port).toBe(16786);
      expect(corruptPkgConfig.server.headers[QA_ROOT_HEADER]).toBe(resolve(tempRoot));
      expect(corruptPkgConfig.server.headers[QA_SLIM_HASH_HEADER]).toBe(expectedCorruptPkgSlimFp);

      // Embedded NUL byte in rawRoot degrades safely without throwing from existsSync
      const nulRoot = join(tempRoot, 'invalid\0root');
      const nulRootConfig = createViteQaConfig('16786', nulRoot);
      expect(findPhaserSlimAlias(nulRootConfig.resolve?.alias)?.replacement).toBe(
        resolve(nulRoot, 'tools/release/phaser-slim.js'),
      );
      expect(nulRootConfig.define).toEqual(PHASER_SLIM_DEFINES);
      expect(extractVitePluginNames(nulRootConfig.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
        'ashtide-phaser-slim-internals',
        'ashtide-qa-slim-fingerprint:missing',
      ]);
      expect(nulRootConfig.server.port).toBe(16786);
      expect(nulRootConfig.server.headers[QA_ROOT_HEADER]).toBe(resolve(nulRoot));
    } finally {
      if (prevPhaserMode === undefined) {
        delete process.env['ASHTIDE_PHASER_MODE'];
      } else {
        process.env['ASHTIDE_PHASER_MODE'] = prevPhaserMode;
      }
      rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  }, 20_000);

  it('[R69-1][R71-4] vite-qa.config.ts exports a lazy default factory, stays import-safe under invalid ASHTIDE_PHASER_MODE, and builds slim config when invoked', () => {
    const projectRoot = resolve(getProjectRoot());
    const restoreEnv = snapshotAndClearEnvKeys([
      'ASHTIDE_PHASER_MODE',
      'ASHTIDE_BASE',
      'ASHTIDE_QA_PORT',
      'ASHTIDE_QA_ROOT',
      'ASHTIDE_QA_INSTANCE',
    ]);

    try {
      expect(typeof viteQaConfig).toBe('function');
      const defaultQaConfig = viteQaConfig();
      expect(defaultQaConfig.base).toBe('./');
      expect(defaultQaConfig.server.host).toBe('127.0.0.1');
      expect(defaultQaConfig.server.port).toBe(16786);
      expect(defaultQaConfig.server.headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(defaultQaConfig.server.headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(findPhaserSlimAlias(defaultQaConfig.resolve?.alias)?.replacement).toBe(
        resolve(process.cwd(), 'tools/release/phaser-slim.js'),
      );
    } finally {
      restoreEnv();
    }

    const strippedSubprocessEnvKeys = new Set<string>([
      'ASHTIDE_PHASER_MODE',
      'ASHTIDE_BASE',
      'ASHTIDE_QA_PORT',
      'ASHTIDE_QA_ROOT',
      'ASHTIDE_QA_INSTANCE',
      'NODE_OPTIONS',
    ]);
    const childEnv: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !strippedSubprocessEnvKeys.has(key.toUpperCase())) {
        childEnv[key] = value;
      }
    }
    childEnv['ASHTIDE_PHASER_MODE'] = 'bogus';

    const childScript = [
      "const mod = await import('./tools/playtest/vite-qa.config.ts');",
      "await import('./tools/playtest/index.ts');",
      "if (typeof mod.default !== 'function') { console.error('default export is not a function'); process.exit(2); }",
      "process.env['ASHTIDE_PHASER_MODE'] = 'slim';",
      'const cfg = mod.default();',
      "if (!cfg || typeof cfg !== 'object') { console.error('default factory did not return config object'); process.exit(3); }",
      "if (cfg.base !== './') { console.error('unexpected base: ' + String(cfg.base)); process.exit(4); }",
      "const hasSlimPlugin = Array.isArray(cfg.plugins) && cfg.plugins.some((p) => p && typeof p === 'object' && p.name === 'ashtide-phaser-slim-internals');",
      "if (!hasSlimPlugin) { console.error('missing ashtide-phaser-slim-internals plugin'); process.exit(5); }",
      "console.log('LAZY_IMPORT_OK');",
    ].join(' ');

    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: projectRoot,
      env: childEnv,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 35_000,
    });
    const stdoutText = typeof probe.stdout === 'string' ? probe.stdout.trim() : '';
    const stderrText = typeof probe.stderr === 'string' ? probe.stderr.trim() : '';
    const diagnostics = `status=${String(probe.status)}, error=${probe.error?.message ?? 'none'}, stdout=${JSON.stringify(stdoutText)}, stderr=${JSON.stringify(stderrText)}`;
    expect(probe.error, `lazy-import subprocess error (${diagnostics})`).toBeUndefined();
    expect(probe.status, `lazy-import subprocess exited non-zero (${diagnostics})`).toBe(0);
    expect(stdoutText, `unexpected lazy-import subprocess stdout (${diagnostics})`).toBe(
      'LAZY_IMPORT_OK',
    );
  }, 45_000);

  it('[R71-4] real Vite resolveConfig resolves lazy vite-qa.config.ts cleanly with base ./ and phaser-slim alias/plugin active', async () => {
    const projectRoot = resolve(getProjectRoot());
    const qaConfigFile = resolve(projectRoot, 'tools/playtest/vite-qa.config.ts');
    const expectedSlimEntry = resolve(process.cwd(), 'tools/release/phaser-slim.js');
    const restoreEnv = snapshotAndClearEnvKeys([
      'ASHTIDE_PHASER_MODE',
      'ASHTIDE_BASE',
      'ASHTIDE_QA_PORT',
      'ASHTIDE_QA_ROOT',
      'ASHTIDE_QA_INSTANCE',
    ]);

    try {
      const loaded = await loadConfigFromFile(
        { command: 'serve', mode: 'development' },
        qaConfigFile,
      );
      expect(loaded).not.toBeNull();
      expect(loaded!.config.base).toBe('./');
      expect(findPhaserSlimAlias(loaded!.config.resolve?.alias)?.replacement).toBe(
        expectedSlimEntry,
      );
      expect(extractVitePluginNames(loaded!.config.plugins)).toContain(
        'ashtide-phaser-slim-internals',
      );

      const resolved = await resolveConfig({ configFile: qaConfigFile }, 'serve');
      // Vite normalizes relative base './' to '/' in serve mode (never leaking a subpath like '/ashtide/').
      expect(resolved.base).toBe('/');
      expect(findPhaserSlimAlias(resolved.resolve.alias)?.replacement).toBe(expectedSlimEntry);
      // #454 Round-4D scopes top-level ashtide-phaser-slim-internals to apply: 'build' while
      // keeping it active in optimizeDeps.rolldownOptions.plugins during dev/serve mode.
      expect(extractVitePluginNames(resolved.plugins)).not.toContain('ashtide-phaser-slim-internals');
      expect(extractVitePluginNames(resolved.optimizeDeps?.rolldownOptions?.plugins)).toContain(
        'ashtide-phaser-slim-internals',
      );
      expect(extractVitePluginNames(resolved.plugins)).toContain('ashtide-build-meta');
      expect(resolved.define).toMatchObject(PHASER_SLIM_DEFINES);
      expect(resolved.server.host).toBe('127.0.0.1');
      expect(resolved.server.port).toBe(16786);
      expect(resolved.server.strictPort).toBe(true);
      expect(resolved.server.headers?.['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(resolved.server.headers?.['Cross-Origin-Embedder-Policy']).toBe('require-corp');
      expect(resolved.server.headers?.[QA_ROOT_HEADER]).toBe(resolve(process.cwd()));
    } finally {
      restoreEnv();
    }
  }, 45_000);

  it('[R70-1] readGitMetadata tracks tools/release/ Phaser Slim runtime modules in gameDirty and gameTreeHash', () => {
    const repoDir = mkdtempSync(join(tmpdir(), 'ashtide-r70-release-gitmeta-'));
    const cleanGitEnv: NodeJS.ProcessEnv = { ...process.env };
    delete cleanGitEnv['GIT_DIR'];
    delete cleanGitEnv['GIT_WORK_TREE'];
    delete cleanGitEnv['GIT_INDEX_FILE'];
    delete cleanGitEnv['GIT_COMMON_DIR'];
    delete cleanGitEnv['GIT_OBJECT_DIRECTORY'];
    delete cleanGitEnv['GIT_ALTERNATE_OBJECT_DIRECTORIES'];

    const runGit = (args: readonly string[], cwd = repoDir): string => {
      const res = spawnSync('git', args, {
        cwd,
        env: cleanGitEnv,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 15_000,
        windowsHide: true,
      });
      expect(res.error, `git ${args.join(' ')} error: ${res.error?.message}`).toBeUndefined();
      expect(res.status, `git ${args.join(' ')} failed: ${res.stderr}`).toBe(0);
      return typeof res.stdout === 'string' ? res.stdout : '';
    };

    try {
      runGit(['init']);
      runGit(['config', 'user.email', 'qa@ashtide.local']);
      runGit(['config', 'user.name', 'QA Test']);
      mkdirSync(join(repoDir, 'src'), { recursive: true });
      mkdirSync(join(repoDir, 'tools', 'release'), { recursive: true });
      writeFileSync(join(repoDir, 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');
      writeFileSync(join(repoDir, 'index.html'), '<!doctype html><html></html>\n', 'utf8');
      writeFileSync(
        join(repoDir, 'tools', 'release', 'phaser-slim.js'),
        'export const phaserSlimVersion = 1;\n',
        'utf8',
      );
      runGit(['add', '.']);
      runGit(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'init']);

      const meta0 = readGitMetadata(repoDir);
      expect(meta0.gameDirty).toBe(false);
      expect(meta0.qaHarnessDirty).toBe(false);
      expect(meta0.gitDirty).toBe(false);
      expect(meta0.gameTreeHash).not.toBeNull();

      // 1. Dirtying tracked tools/release/phaser-slim.js must set gameDirty=true while keeping qaHarnessDirty=false
      writeFileSync(
        join(repoDir, 'tools', 'release', 'phaser-slim.js'),
        'export const phaserSlimVersion = 2;\n',
        'utf8',
      );
      const metaDirtyTracked = readGitMetadata(repoDir);
      expect(
        metaDirtyTracked.gameDirty,
        'dirty tools/release/phaser-slim.js must set gameDirty=true',
      ).toBe(true);
      expect(
        metaDirtyTracked.qaHarnessDirty,
        'dirty tools/release/phaser-slim.js must keep qaHarnessDirty=false',
      ).toBe(false);
      expect(metaDirtyTracked.gitDirty).toBe(true);

      // 2. Committing tracked change must reset gameDirty=false and mutate gameTreeHash
      runGit(['add', 'tools/release/phaser-slim.js']);
      runGit(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'update phaser-slim']);
      const metaCommittedTracked = readGitMetadata(repoDir);
      expect(metaCommittedTracked.gameDirty).toBe(false);
      expect(metaCommittedTracked.qaHarnessDirty).toBe(false);
      expect(metaCommittedTracked.gameTreeHash).not.toBeNull();
      expect(
        metaCommittedTracked.gameTreeHash,
        'committing tools/release/phaser-slim.js must mutate gameTreeHash',
      ).not.toBe(meta0.gameTreeHash);

      // 3. Adding an untracked file under tools/release/ must independently set gameDirty=true
      writeFileSync(
        join(repoDir, 'tools', 'release', 'phaser-slim-extra.cjs'),
        'module.exports = { extra: 1 };\n',
        'utf8',
      );
      const metaUntracked = readGitMetadata(repoDir);
      expect(
        metaUntracked.gameDirty,
        'untracked tools/release/phaser-slim-extra.cjs must set gameDirty=true',
      ).toBe(true);
      expect(
        metaUntracked.qaHarnessDirty,
        'untracked tools/release/phaser-slim-extra.cjs must keep qaHarnessDirty=false',
      ).toBe(false);
      expect(metaUntracked.gitDirty).toBe(true);

      // 4. Committing the new tools/release/ module must reset gameDirty=false and produce a new gameTreeHash
      runGit(['add', 'tools/release/phaser-slim-extra.cjs']);
      runGit(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'add phaser-slim-extra']);
      const metaCommittedExtra = readGitMetadata(repoDir);
      expect(metaCommittedExtra.gameDirty).toBe(false);
      expect(metaCommittedExtra.qaHarnessDirty).toBe(false);
      expect(metaCommittedExtra.gameTreeHash).not.toBeNull();
      expect(metaCommittedExtra.gameTreeHash).not.toBe(meta0.gameTreeHash);
      expect(metaCommittedExtra.gameTreeHash).not.toBe(metaCommittedTracked.gameTreeHash);

      // 5. Renaming a tracked file under tools/release/ via git mv must set gameDirty=true while keeping qaHarnessDirty=false
      runGit([
        'mv',
        'tools/release/phaser-slim-extra.cjs',
        'tools/release/phaser-slim-renamed.cjs',
      ]);
      const metaRenamed = readGitMetadata(repoDir);
      expect(
        metaRenamed.gameDirty,
        'git mv under tools/release/ must set gameDirty=true',
      ).toBe(true);
      expect(
        metaRenamed.qaHarnessDirty,
        'git mv under tools/release/ must keep qaHarnessDirty=false',
      ).toBe(false);
      expect(metaRenamed.gitDirty).toBe(true);
    } finally {
      rmSync(repoDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }

    // 6. Real repository gameTreeHash must include the first 8 hex chars of HEAD tools/release tree SHA
    const realCwd = resolve(getProjectRoot());
    const releaseLsTree = runGit(
      ['-c', 'core.quotepath=false', 'ls-tree', 'HEAD', '--', 'tools/release'],
      realCwd,
    ).trim();
    const releaseMatch = /^\d+\s+tree\s+([0-9a-f]{40})\ttools\/release$/i.exec(releaseLsTree);
    expect(
      releaseMatch,
      `expected tools/release tree entry in real repo, got: ${releaseLsTree}`,
    ).not.toBeNull();
    const releaseTreePrefix8 = releaseMatch![1]!.slice(0, 8);
    const realMeta = readGitMetadata(realCwd);
    expect(realMeta.gameTreeHash).not.toBeNull();
    expect(
      realMeta.gameTreeHash!.split('-'),
      `real repo gameTreeHash (${realMeta.gameTreeHash}) must contain tools/release tree SHA prefix ${releaseTreePrefix8}`,
    ).toContain(releaseTreePrefix8);
    expect(realMeta.gameTreeHash!.endsWith(`-${releaseTreePrefix8}`)).toBe(true);
  }, 45_000);

  it('[R71-2] ensureViteServer isolates spawned child env for ASHTIDE_BASE and ASHTIDE_PHASER_MODE with zero duplicate case-variant keys', async () => {
    // 1. Direct helper verification with mixed-case duplicates and unrelated keys
    const isolatedUnitEnv = buildQaViteChildEnv(
      {
        KEEP_UNRELATED: 'preserved',
        OMIT_UNDEFINED: undefined,
        ASHTIDE_BASE: '/ashtide/',
        Ashtide_Base: '/other-base/',
        ashtide_phaser_mode: 'full',
        ASHTIDE_PHASER_MODE: 'full',
        ashtide_qa_port: '29999',
        Ashtide_Qa_Root: 'C:\\stale-root',
        ashtide_qa_instance: 'stale-instance',
      },
      {
        port: 16786,
        qaRoot: 'C:\\worktree-root',
        instanceId: 'qa-unit-inst',
      },
    );
    expect(isolatedUnitEnv['KEEP_UNRELATED']).toBe('preserved');
    expect('OMIT_UNDEFINED' in isolatedUnitEnv).toBe(false);
    expect(
      Object.entries(isolatedUnitEnv).filter(([key]) => key.toUpperCase() === 'ASHTIDE_BASE'),
    ).toEqual([['ASHTIDE_BASE', './']]);
    expect(
      Object.entries(isolatedUnitEnv).filter(
        ([key]) => key.toUpperCase() === 'ASHTIDE_PHASER_MODE',
      ),
    ).toEqual([['ASHTIDE_PHASER_MODE', 'slim']]);
    expect(
      Object.entries(isolatedUnitEnv).filter(([key]) => key.toUpperCase() === 'ASHTIDE_QA_PORT'),
    ).toEqual([['ASHTIDE_QA_PORT', '16786']]);
    expect(
      Object.entries(isolatedUnitEnv).filter(([key]) => key.toUpperCase() === 'ASHTIDE_QA_ROOT'),
    ).toEqual([['ASHTIDE_QA_ROOT', 'C:\\worktree-root']]);
    expect(
      Object.entries(isolatedUnitEnv).filter(
        ([key]) => key.toUpperCase() === 'ASHTIDE_QA_INSTANCE',
      ),
    ).toEqual([['ASHTIDE_QA_INSTANCE', 'qa-unit-inst']]);

    // 2. Real ensureViteServer child spawn under contaminated parent process.env
    const restoreEnv = snapshotAndClearEnvKeys([
      'ASHTIDE_BASE',
      'ASHTIDE_PHASER_MODE',
      'ASHTIDE_QA_PORT',
      'ASHTIDE_QA_ROOT',
      'ASHTIDE_QA_INSTANCE',
    ]);
    let fakeRoot: string | null = null;
    let handle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;

    try {
      process.env['ASHTIDE_BASE'] = '/ashtide/';
      process.env['ashtide_phaser_mode'] = 'full';
      process.env['ashtide_qa_port'] = '29999';
      process.env['ashtide_qa_root'] = 'C:\\stale-qa-root';
      process.env['ashtide_qa_instance'] = 'stale-qa-instance';

      const envDumpFile = 'child-env.json';
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const http = require('node:http');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(envDumpFile)}), JSON.stringify(Object.entries(process.env)), 'utf8');`,
          'const server = http.createServer((_req, res) => {',
          '  res.writeHead(200, {',
          "    Connection: 'close',",
          "    'Content-Type': 'text/html; charset=utf-8',",
          "    'Cross-Origin-Opener-Policy': 'same-origin',",
          "    'Cross-Origin-Embedder-Policy': 'require-corp',",
          "    'X-Ashtide-Qa-Root': process.env['ASHTIDE_QA_ROOT'] || '',",
          "    'X-Ashtide-Qa-Instance': process.env['ASHTIDE_QA_INSTANCE'] || '',",
          "    'X-Ashtide-Qa-Phaser-Mode': process.env['ASHTIDE_PHASER_MODE'] || '',",
          '  });',
          `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
          '});',
          "server.listen(0, '127.0.0.1', () => {",
          '  const addr = server.address();',
          "  process.stdout.write('  Local:   http://127.0.0.1:' + addr.port + '/\\n');",
          '});',
        ].join('\n'),
      );

      handle = await ensureViteServer(fakeRoot, 0);
      expect(handle.ownedByUs).toBe(true);
      childPid = handle.pid;

      const rawEntries: unknown = JSON.parse(readFileSync(join(fakeRoot, envDumpFile), 'utf8'));
      expect(Array.isArray(rawEntries)).toBe(true);
      const envEntries = (rawEntries as unknown[]).filter(
        (item): item is readonly [string, string] =>
          Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string',
      );

      const baseEntries = envEntries.filter(([key]) => key.toUpperCase() === 'ASHTIDE_BASE');
      const phaserEntries = envEntries.filter(
        ([key]) => key.toUpperCase() === 'ASHTIDE_PHASER_MODE',
      );
      const qaPortEntries = envEntries.filter(([key]) => key.toUpperCase() === 'ASHTIDE_QA_PORT');
      const qaRootEntries = envEntries.filter(([key]) => key.toUpperCase() === 'ASHTIDE_QA_ROOT');
      const qaInstanceEntries = envEntries.filter(
        ([key]) => key.toUpperCase() === 'ASHTIDE_QA_INSTANCE',
      );

      expect(baseEntries).toEqual([['ASHTIDE_BASE', './']]);
      expect(phaserEntries).toEqual([['ASHTIDE_PHASER_MODE', 'slim']]);
      expect(qaPortEntries).toEqual([['ASHTIDE_QA_PORT', '0']]);
      expect(qaRootEntries).toEqual([['ASHTIDE_QA_ROOT', resolve(fakeRoot)]]);
      expect(qaInstanceEntries).toHaveLength(1);
      expect(qaInstanceEntries[0]?.[0]).toBe('ASHTIDE_QA_INSTANCE');
      expect(qaInstanceEntries[0]?.[1]).toMatch(/^qa-/);

      await handle.stop();
      handle = null;
      if (childPid !== null) {
        childConfirmedDead = await waitForProcessExit(childPid);
      }
    } finally {
      restoreEnv();
      if (handle !== null) {
        await handle.stop();
      }
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R74-3][R75-3] readGitMetadata strips all ambient GIT_* env overrides case-insensitively and pins GIT_OPTIONAL_LOCKS/GIT_TERMINAL_PROMPT', () => {
    const savedGitEnv: Array<readonly [string, string]> = [];
    for (const [key, value] of Object.entries(process.env)) {
      if (key.toUpperCase().startsWith('GIT_') && value !== undefined) {
        savedGitEnv.push([key, value]);
        delete process.env[key];
      }
    }
    const restoreEnv = (): void => {
      for (const key of Object.keys(process.env)) {
        if (key.toUpperCase().startsWith('GIT_')) {
          delete process.env[key];
        }
      }
      for (const [key, value] of savedGitEnv) {
        process.env[key] = value;
      }
    };
    const tempRepoDir = mkdtempSync(join(tmpdir(), 'ashtide-r74-3-repo-'));
    const otherRepoDir = mkdtempSync(join(tmpdir(), 'ashtide-r74-3-other-'));
    const bogusObjectsDir = mkdtempSync(join(tmpdir(), 'ashtide-r74-3-bogus-obj-'));
    const tempGitConfigDir = mkdtempSync(join(tmpdir(), 'ashtide-r75-3-gitconfig-'));

    const cleanGitEnv: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value === undefined || key.toUpperCase().startsWith('GIT_')) {
        continue;
      }
      cleanGitEnv[key] = value;
    }
    cleanGitEnv['GIT_OPTIONAL_LOCKS'] = '0';
    cleanGitEnv['GIT_TERMINAL_PROMPT'] = '0';

    const runGit = (cwd: string, args: readonly string[]): void => {
      const res = spawnSync('git', args, {
        cwd,
        env: cleanGitEnv,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 15_000,
        windowsHide: true,
      });
      expect(res.error, `git ${args.join(' ')} error: ${res.error?.message}`).toBeUndefined();
      expect(res.status, `git ${args.join(' ')} failed: ${res.stderr}`).toBe(0);
    };

    const initCleanRepo = (repoDir: string, content: string): void => {
      runGit(repoDir, ['init']);
      runGit(repoDir, ['config', 'user.email', 'qa@ashtide.local']);
      runGit(repoDir, ['config', 'user.name', 'QA Test']);
      mkdirSync(join(repoDir, 'src'), { recursive: true });
      writeFileSync(join(repoDir, 'src', 'a.ts'), content, 'utf8');
      writeFileSync(join(repoDir, 'index.html'), '<!doctype html><html></html>\n', 'utf8');
      runGit(repoDir, ['add', '.']);
      runGit(repoDir, ['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'init']);
    };

    const clearAmbientGitEnv = (): void => {
      for (const key of Object.keys(process.env)) {
        if (key.toUpperCase().startsWith('GIT_')) {
          delete process.env[key];
        }
      }
    };

    try {
      initCleanRepo(tempRepoDir, 'export const repoMarker = "primary";\n');
      initCleanRepo(otherRepoDir, 'export const repoMarker = "secondary-contaminant";\n');

      const expectedMeta = readGitMetadata(tempRepoDir);
      const otherMeta = readGitMetadata(otherRepoDir);
      expect(expectedMeta.gitCommit).not.toBeNull();
      expect(expectedMeta.gameTreeHash).not.toBeNull();
      expect(expectedMeta.gameDirty).toBe(false);
      expect(expectedMeta.gitDirty).toBe(false);
      expect(otherMeta.gitCommit).not.toBeNull();
      expect(otherMeta.gameTreeHash).not.toBeNull();
      expect(expectedMeta.gitCommit).not.toBe(otherMeta.gitCommit);
      expect(expectedMeta.gameTreeHash).not.toBe(otherMeta.gameTreeHash);

      // 1. Mixed-case git_dir / Git_Work_Tree / git_index_file / Git_Common_Dir pointing to second repo
      process.env['git_dir'] = join(otherRepoDir, '.git');
      process.env['Git_Work_Tree'] = otherRepoDir;
      process.env['git_index_file'] = join(otherRepoDir, '.git', 'index');
      process.env['Git_Common_Dir'] = join(otherRepoDir, '.git');
      const mixedCaseMeta = readGitMetadata(tempRepoDir);
      expect(mixedCaseMeta.gitCommit).toBe(expectedMeta.gitCommit);
      expect(mixedCaseMeta.gameTreeHash).toBe(expectedMeta.gameTreeHash);
      expect(mixedCaseMeta.gameDirty).toBe(false);
      expect(mixedCaseMeta.gitDirty).toBe(false);

      // 2. GIT_OBJECT_DIRECTORY / alternate / quarantine pointing to empty bogus dir
      clearAmbientGitEnv();
      process.env['GIT_OBJECT_DIRECTORY'] = bogusObjectsDir;
      process.env['git_alternate_object_directories'] = bogusObjectsDir;
      process.env['git_quarantine_path'] = bogusObjectsDir;
      const bogusObjMeta = readGitMetadata(tempRepoDir);
      expect(bogusObjMeta.gitCommit).toBe(expectedMeta.gitCommit);
      expect(bogusObjMeta.gameTreeHash).toBe(expectedMeta.gameTreeHash);
      expect(bogusObjMeta.gameDirty).toBe(false);
      expect(bogusObjMeta.gitDirty).toBe(false);

      // 3. Combined mixed-case git_dir + Git_Work_Tree + GIT_OBJECT_DIRECTORY + GIT_CONFIG_PARAMETERS/COUNT
      process.env['git_dir'] = join(otherRepoDir, '.git');
      process.env['Git_Work_Tree'] = otherRepoDir;
      process.env['git_config_parameters'] = "'core.bare=true'";
      process.env['git_config_count'] = '1';
      const combinedMeta = readGitMetadata(tempRepoDir);
      expect(combinedMeta.gitCommit).toBe(expectedMeta.gitCommit);
      expect(combinedMeta.gameTreeHash).toBe(expectedMeta.gameTreeHash);
      expect(combinedMeta.gameDirty).toBe(false);
      expect(combinedMeta.gitDirty).toBe(false);

      // 4. [R75-3] Both mixed-case git_config_global and uppercase GIT_CONFIG_GLOBAL with core.excludesFile
      //    ignoring src/* must NOT spoof gameDirty=false on Windows or case-sensitive POSIX
      clearAmbientGitEnv();
      const globalIgnorePath = join(tempGitConfigDir, 'global-ignore');
      const excludesConfigPath = join(tempGitConfigDir, 'excludes.gitconfig');
      writeFileSync(globalIgnorePath, 'src/*\n', 'utf8');
      writeFileSync(
        excludesConfigPath,
        `[core]\n\texcludesFile = ${globalIgnorePath.replace(/\\/g, '/')}\n`,
        'utf8',
      );
      const injectedSrcFile = join(tempRepoDir, 'src', 'injected.ts');
      writeFileSync(injectedSrcFile, 'export const injected = true;\n', 'utf8');
      try {
        for (const excludesKey of ['git_config_global', 'GIT_CONFIG_GLOBAL'] as const) {
          clearAmbientGitEnv();
          process.env[excludesKey] = excludesConfigPath;
          const excludesSpoofMeta = readGitMetadata(tempRepoDir);
          expect(excludesSpoofMeta.gitCommit).toBe(expectedMeta.gitCommit);
          expect(excludesSpoofMeta.gameTreeHash).toBe(expectedMeta.gameTreeHash);
          expect(excludesSpoofMeta.gameDirty).toBe(true);
          expect(excludesSpoofMeta.gitDirty).toBe(true);
        }
      } finally {
        rmSync(injectedSrcFile, { force: true });
      }

      // 5. [R75-3] Malformed GIT_CONFIG_GLOBAL and GIT_CONFIG_SYSTEM (cannot be shadowed by local .git/config)
      //    cause unstripped git to exit 128; readGitMetadata must strip them and never degrade fields to null
      clearAmbientGitEnv();
      const brokenConfigPath = join(tempGitConfigDir, 'broken.gitconfig');
      writeFileSync(brokenConfigPath, '[core\n\tbroken = true\n', 'utf8');
      for (const brokenKey of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM'] as const) {
        const unstrippedProbe = spawnSync('git', ['status', '--porcelain'], {
          cwd: tempRepoDir,
          env: { ...cleanGitEnv, [brokenKey]: brokenConfigPath },
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15_000,
          windowsHide: true,
        });
        expect(
          unstrippedProbe.error,
          `unstripped ${brokenKey} control probe spawn error: ${unstrippedProbe.error?.message}`,
        ).toBeUndefined();
        expect(
          unstrippedProbe.status,
          `unstripped ${brokenKey} with malformed gitconfig must fail git status`,
        ).toBeGreaterThan(0);
      }
      for (const brokenKey of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM'] as const) {
        clearAmbientGitEnv();
        process.env[brokenKey] = brokenConfigPath;
        const brokenConfigMeta = readGitMetadata(tempRepoDir);
        expect(brokenConfigMeta.gitCommit).not.toBeNull();
        expect(brokenConfigMeta.gitCommit).toBe(expectedMeta.gitCommit);
        expect(brokenConfigMeta.gameTreeHash).toBe(expectedMeta.gameTreeHash);
        expect(brokenConfigMeta.gameDirty).toBe(false);
        expect(brokenConfigMeta.qaHarnessDirty).toBe(false);
        expect(brokenConfigMeta.gitDirty).toBe(false);
      }

      // 6. [R75-3][R78-3] GIT_LITERAL_PATHSPECS=1 with untracked tools/playtest/screens/shot.png keeps qaHarnessDirty/gitDirty false
      //    and sanitized git env prevents :(exclude) pathspec magic from being broken by ambient GIT_LITERAL_PATHSPECS.
      clearAmbientGitEnv();
      const screensDir = join(tempRepoDir, 'tools', 'playtest', 'screens');
      mkdirSync(screensDir, { recursive: true });
      writeFileSync(join(screensDir, 'shot.png'), 'fake-png-bytes', 'utf8');
      try {
        const pathspecArgs = [
          '-c',
          'core.quotepath=false',
          'status',
          '--porcelain',
          '--untracked-files=all',
          '--',
          'tools/playtest/',
          ':(exclude)tools/playtest/screens',
        ] as const;

        // Negative control: unstripped GIT_LITERAL_PATHSPECS=1 disables :(exclude) magic so git reports shot.png
        const unstrippedProbe = spawnSync('git', pathspecArgs, {
          cwd: tempRepoDir,
          env: { ...cleanGitEnv, GIT_LITERAL_PATHSPECS: '1' },
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15_000,
          windowsHide: true,
        });
        expect(
          unstrippedProbe.error,
          `unstripped GIT_LITERAL_PATHSPECS control probe spawn error: ${unstrippedProbe.error?.message}`,
        ).toBeUndefined();
        expect(unstrippedProbe.status).toBe(0);
        expect(typeof unstrippedProbe.stdout).toBe('string');
        const unstrippedStdout =
          typeof unstrippedProbe.stdout === 'string' ? unstrippedProbe.stdout.trim() : '';
        expect(unstrippedStdout.length).toBeGreaterThan(0);
        expect(unstrippedStdout).toContain('tools/playtest/screens/shot.png');

        process.env['GIT_LITERAL_PATHSPECS'] = '1';
        const literalPathspecMeta = readGitMetadata(tempRepoDir);
        expect(literalPathspecMeta.qaHarnessDirty).toBe(false);
        expect(literalPathspecMeta.gitDirty).toBe(false);
        expect(literalPathspecMeta.gameDirty).toBe(false);

        const sanitizedStatusProbe = spawnSync('git', pathspecArgs, {
          cwd: tempRepoDir,
          env: buildSanitizedGitEnv(process.env),
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15_000,
          windowsHide: true,
        });
        expect(sanitizedStatusProbe.status).toBe(0);
        expect(typeof sanitizedStatusProbe.stdout).toBe('string');
        expect(
          typeof sanitizedStatusProbe.stdout === 'string' ? sanitizedStatusProbe.stdout.trim() : '',
        ).toBe('');
      } finally {
        rmSync(join(tempRepoDir, 'tools'), { recursive: true, force: true });
      }

      // 7. [R75-3] buildSanitizedGitEnv strips all ambient GIT_* case-insensitively and pins GIT_OPTIONAL_LOCKS/GIT_TERMINAL_PROMPT
      const sanitizedEnv = buildSanitizedGitEnv({
        KEEP_NON_GIT: 'kept',
        OMIT_UNDEF: undefined,
        GIT_OPTIONAL_LOCKS: '1',
        git_optional_locks: '1',
        GIT_TERMINAL_PROMPT: '1',
        git_terminal_prompt: '1',
        GIT_CONFIG_SYSTEM: brokenConfigPath,
        git_config_system: brokenConfigPath,
        git_config_global: excludesConfigPath,
        GIT_LITERAL_PATHSPECS: '1',
        git_literal_pathspecs: '1',
        GIT_CEILING_DIRECTORIES: tempRepoDir,
      });
      expect(sanitizedEnv['KEEP_NON_GIT']).toBe('kept');
      expect('OMIT_UNDEF' in sanitizedEnv).toBe(false);
      expect(
        Object.entries(sanitizedEnv)
          .filter(([key]) => key.toUpperCase().startsWith('GIT_'))
          .sort(([a], [b]) => a.localeCompare(b)),
      ).toEqual([
        ['GIT_OPTIONAL_LOCKS', '0'],
        ['GIT_TERMINAL_PROMPT', '0'],
      ]);
      expect(sanitizedEnv['GIT_OPTIONAL_LOCKS']).toBe('0');
      expect(sanitizedEnv['GIT_TERMINAL_PROMPT']).toBe('0');
    } finally {
      restoreEnv();
      rmSync(tempRepoDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      rmSync(otherRepoDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      rmSync(bogusObjectsDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      rmSync(tempGitConfigDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }, 45_000);

  it('[R74-5] CdpClient detaches stale socket listeners on close/failure and ignores delayed close/error/message after reconnect', async () => {
    const createdSockets: MockCdpWebSocket[] = [];

    class MockCdpWebSocket {
      public static readonly CONNECTING = 0;
      public static readonly OPEN = 1;
      public static readonly CLOSING = 2;
      public static readonly CLOSED = 3;

      public readonly url: string;
      public readyState: number = MockCdpWebSocket.CONNECTING;
      public readonly sentPayloads: string[] = [];
      public closeCalls = 0;
      private readonly listeners = new Map<string, Set<(ev: unknown) => void>>();
      private readonly everRegistered = new Map<string, Set<(ev: unknown) => void>>();

      public constructor(url: string) {
        this.url = url;
        createdSockets.push(this);
      }

      public addEventListener(type: string, listener: (ev: unknown) => void): void {
        let active = this.listeners.get(type);
        if (active === undefined) {
          active = new Set<(ev: unknown) => void>();
          this.listeners.set(type, active);
        }
        active.add(listener);

        let ever = this.everRegistered.get(type);
        if (ever === undefined) {
          ever = new Set<(ev: unknown) => void>();
          this.everRegistered.set(type, ever);
        }
        ever.add(listener);
      }

      public removeEventListener(type: string, listener: (ev: unknown) => void): void {
        this.listeners.get(type)?.delete(listener);
      }

      public listenerCount(type: string): number {
        return this.listeners.get(type)?.size ?? 0;
      }

      public send(data: string): void {
        this.sentPayloads.push(data);
      }

      public close(): void {
        this.closeCalls += 1;
        this.readyState = MockCdpWebSocket.CLOSING;
      }

      public emitOpen(): void {
        this.readyState = MockCdpWebSocket.OPEN;
        this.dispatch('open', {});
      }

      public emitMessage(payload: Record<string, unknown>): void {
        this.dispatch('message', { data: JSON.stringify(payload) });
      }

      public emitError(message: string): void {
        this.dispatch('error', { message });
      }

      public emitClose(): void {
        this.readyState = MockCdpWebSocket.CLOSED;
        this.dispatch('close', {});
      }

      public emitToEverRegistered(type: 'error' | 'close' | 'message', ev: unknown): void {
        const ever = this.everRegistered.get(type);
        if (ever === undefined) {
          return;
        }
        for (const listener of ever) {
          listener(ev);
        }
      }

      private dispatch(type: string, ev: unknown): void {
        const active = this.listeners.get(type);
        if (active === undefined) {
          return;
        }
        for (const listener of [...active]) {
          listener(ev);
        }
      }
    }

    vi.stubGlobal('WebSocket', MockCdpWebSocket);
    const client = new CdpClient();

    try {
      const closeEvents: string[] = [];
      const consoleEvents: string[] = [];
      client.onClose((err) => {
        closeEvents.push(err.message);
      });
      client.on('Console.messageAdded', (params) => {
        consoleEvents.push(String(params['text'] ?? ''));
      });

      // 1. connect(url1) -> close() -> connect(url2) -> delayed close/error/message on ws1 must NOT disrupt ws2
      const connect1 = client.connect('ws://127.0.0.1:9222/devtools/page/first', 5_000);
      const ws1 = createdSockets[0]!;
      expect(ws1).toBeDefined();
      ws1.emitOpen();
      await connect1;

      client.close();
      expect(ws1.closeCalls).toBe(1);
      expect(ws1.listenerCount('open')).toBe(0);
      expect(ws1.listenerCount('error')).toBe(0);
      expect(ws1.listenerCount('close')).toBe(0);
      expect(ws1.listenerCount('message')).toBe(0);

      const connect2 = client.connect('ws://127.0.0.1:9222/devtools/page/second', 5_000);
      const ws2 = createdSockets[1]!;
      expect(ws2).toBeDefined();
      ws2.emitOpen();
      await connect2;

      const inflightSend = client.send<{ readonly ok: boolean }>('Page.enable', undefined, 5_000);
      expect(ws2.sentPayloads).toHaveLength(1);
      const sentCmd = JSON.parse(ws2.sentPayloads[0]!) as { readonly id: number };

      // Delayed ws1 events both through EventTarget dispatch AND direct stale callback invocation
      ws1.emitError('delayed ws1 error');
      ws1.emitClose();
      ws1.emitToEverRegistered('error', { message: 'stale ws1 callback error' });
      ws1.emitToEverRegistered('close', {});
      ws1.emitToEverRegistered('message', {
        data: JSON.stringify({ method: 'Console.messageAdded', params: { text: 'from-ws1' } }),
      });

      expect(closeEvents).toEqual([]);
      expect(consoleEvents).toEqual([]);

      // ws2 in-flight command must still resolve and ws2 must remain open for subsequent commands
      ws2.emitMessage({ id: sentCmd.id, result: { ok: true } });
      await expect(inflightSend).resolves.toEqual({ ok: true });

      const followupSend = client.send<{ readonly frameId: string }>(
        'Page.navigate',
        { url: 'http://127.0.0.1:16786/' },
        5_000,
      );
      expect(ws2.sentPayloads).toHaveLength(2);
      const followupCmd = JSON.parse(ws2.sentPayloads[1]!) as { readonly id: number };
      ws2.emitMessage({ id: followupCmd.id, result: { frameId: 'frame-2' } });
      await expect(followupSend).resolves.toEqual({ frameId: 'frame-2' });

      // Real unexpected close on active ws2 must still notify closeListeners and detach ws2 listeners
      ws2.emitClose();
      expect(closeEvents).toHaveLength(1);
      expect(ws2.listenerCount('open')).toBe(0);
      expect(ws2.listenerCount('error')).toBe(0);
      expect(ws2.listenerCount('close')).toBe(0);
      expect(ws2.listenerCount('message')).toBe(0);

      // 2. Failed/aborted/timed-out connect() must also detach listeners so late close/error cannot break next connect()
      const abortController = new AbortController();
      const abortedConnect = client.connect(
        'ws://127.0.0.1:9222/devtools/page/aborted',
        5_000,
        abortController.signal,
      );
      const wsAborted = createdSockets[2]!;
      abortController.abort(new Error('r74-5 abort handshake'));
      await expect(abortedConnect).rejects.toThrow('r74-5 abort handshake');
      expect(wsAborted.listenerCount('open')).toBe(0);
      expect(wsAborted.listenerCount('error')).toBe(0);
      expect(wsAborted.listenerCount('close')).toBe(0);
      expect(wsAborted.listenerCount('message')).toBe(0);

      const errorConnect = client.connect('ws://127.0.0.1:9222/devtools/page/errored', 5_000);
      const wsErrored = createdSockets[3]!;
      wsErrored.emitError('handshake refused');
      await expect(errorConnect).rejects.toThrow('handshake refused');
      expect(wsErrored.listenerCount('open')).toBe(0);
      expect(wsErrored.listenerCount('error')).toBe(0);
      expect(wsErrored.listenerCount('close')).toBe(0);
      expect(wsErrored.listenerCount('message')).toBe(0);

      const timeoutConnect = client.connect('ws://127.0.0.1:9222/devtools/page/timedout', 15);
      const wsTimedOut = createdSockets[4]!;
      await expect(timeoutConnect).rejects.toThrow('Timed out connecting to CDP WebSocket');
      expect(wsTimedOut.listenerCount('open')).toBe(0);
      expect(wsTimedOut.listenerCount('error')).toBe(0);
      expect(wsTimedOut.listenerCount('close')).toBe(0);
      expect(wsTimedOut.listenerCount('message')).toBe(0);

      const midCloseConnect = client.connect('ws://127.0.0.1:9222/devtools/page/mid-close', 5_000);
      const wsMidClosed = createdSockets[5]!;
      client.close();
      await expect(midCloseConnect).rejects.toThrow('CDP client closed');
      expect(wsMidClosed.listenerCount('open')).toBe(0);
      expect(wsMidClosed.listenerCount('error')).toBe(0);
      expect(wsMidClosed.listenerCount('close')).toBe(0);
      expect(wsMidClosed.listenerCount('message')).toBe(0);

      // Reconnect cleanly on ws3 and verify delayed events from failed/closed handshakes are harmless
      const connect3 = client.connect('ws://127.0.0.1:9222/devtools/page/third', 5_000);
      const ws3 = createdSockets[6]!;
      ws3.emitOpen();
      await connect3;

      const sendOnWs3 = client.send<{ readonly alive: boolean }>('Runtime.enable', undefined, 5_000);
      const cmd3 = JSON.parse(ws3.sentPayloads[0]!) as { readonly id: number };
      for (const staleWs of [wsAborted, wsErrored, wsTimedOut, wsMidClosed]) {
        staleWs.emitError('late failed-handshake error');
        staleWs.emitClose();
        staleWs.emitToEverRegistered('error', { message: 'late detached handshake error' });
        staleWs.emitToEverRegistered('close', {});
      }
      expect(closeEvents).toHaveLength(1);
      ws3.emitMessage({ id: cmd3.id, result: { alive: true } });
      await expect(sendOnWs3).resolves.toEqual({ alive: true });
    } finally {
      client.close();
      vi.unstubAllGlobals();
    }
  });

  it('[R74-5][R75-5][R77-7] CdpClient.send, CdpClient.connect, and waitForPageTarget clamp/sanitize Infinity, >32-bit, NaN, and <=0 timeoutMs without 1ms overflow', async () => {
    const realSetTimeout = globalThis.setTimeout;
    const realDateNow = Date.now;
    const createdSockets: MockTimeoutWebSocket[] = [];

    class MockTimeoutWebSocket {
      public static readonly CONNECTING = 0;
      public static readonly OPEN = 1;
      public static readonly CLOSING = 2;
      public static readonly CLOSED = 3;

      public readyState: number = MockTimeoutWebSocket.CONNECTING;
      public readonly sentPayloads: string[] = [];
      private readonly listeners = new Map<string, Set<(ev: unknown) => void>>();

      public constructor(_url: string) {
        createdSockets.push(this);
      }

      public addEventListener(type: string, listener: (ev: unknown) => void): void {
        let active = this.listeners.get(type);
        if (active === undefined) {
          active = new Set<(ev: unknown) => void>();
          this.listeners.set(type, active);
        }
        active.add(listener);
      }

      public removeEventListener(type: string, listener: (ev: unknown) => void): void {
        this.listeners.get(type)?.delete(listener);
      }

      public send(data: string): void {
        this.sentPayloads.push(data);
      }

      public close(): void {
        this.readyState = MockTimeoutWebSocket.CLOSED;
      }

      public emitOpen(): void {
        this.readyState = MockTimeoutWebSocket.OPEN;
        for (const listener of [...(this.listeners.get('open') ?? [])]) {
          listener({});
        }
      }

      public emitMessage(payload: Record<string, unknown>): void {
        for (const listener of [...(this.listeners.get('message') ?? [])]) {
          listener({ data: JSON.stringify(payload) });
        }
      }
    }

    const observedDelays: Array<number | undefined> = [];
    // [R117-3] Mirror [R79-6] call-stack isolation so concurrent Node/Vitest or benign
    // globalThis.setTimeout(() => {}, 0) / setTimeout(() => {}) calls never pollute
    // CdpClient.connect / CdpClient.send / waitForPageTarget sleep delay assertions.
    const playtestTimeoutStackPattern =
      /\bat\s+(?:(?:async\s+)?(?:CdpClient\.(?:connect|send)|sleep)\s+\([^\r\n]*[/\\]tools[/\\]playtest[/\\]cdp\.ts|(?:async\s+)?sleep\s+\([^\r\n]*[/\\]tools[/\\]playtest[/\\]process-manager\.ts)(?:\?[^\r\n:]*)?(?::|\)|\s|$)/i;
    let observedUnrelatedTimeouts = 0;
    let setTimeoutSpy: ReturnType<typeof vi.spyOn> | null = null;
    let abortTimeoutSpy: ReturnType<typeof vi.spyOn> | null = null;

    const client = new CdpClient();
    let devtoolsServer: ManagedHttpServer | null = null;
    const activeTimers: ReturnType<typeof setTimeout>[] = [];

    try {
      setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        handler: Parameters<typeof setTimeout>[0],
        timeout?: number,
        ...args: unknown[]
      ) => {
        const callStack = new Error().stack ?? '';
        if (playtestTimeoutStackPattern.test(callStack)) {
          observedDelays.push(timeout);
        } else {
          observedUnrelatedTimeouts += 1;
        }
        return realSetTimeout(handler, timeout, ...(args as []));
      }) as typeof setTimeout);
      abortTimeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      vi.stubGlobal('WebSocket', MockTimeoutWebSocket);

      // 1. CdpClient.connect() with Infinity / >32-bit / NaN / <=0 must clamp delay to [1, 2_147_483_647]
      const connectCases: ReadonlyArray<readonly [number, number]> = [
        [Number.POSITIVE_INFINITY, 10_000],
        [3_000_000_000, 2_147_483_647],
        [Number.NaN, 10_000],
        [0, 10_000],
        [-250, 10_000],
      ];
      for (const [badTimeout, expectedDelay] of connectCases) {
        observedDelays.length = 0;
        observedUnrelatedTimeouts = 0;
        const connectPromise = client.connect(
          'ws://127.0.0.1:9222/devtools/page/timeout-test',
          badTimeout,
        );
        // [R117-3] Schedule concurrent benign timers with delay=0 and delay=undefined to ensure
        // unrelated globalThis.setTimeout calls never pollute CdpClient.connect delay checks.
        activeTimers.push(globalThis.setTimeout(() => {}, 0));
        activeTimers.push(globalThis.setTimeout(() => {}));
        const ws = createdSockets[createdSockets.length - 1]!;
        activeTimers.push(realSetTimeout(() => ws.emitOpen(), 25));
        await connectPromise;
        expect(observedUnrelatedTimeouts).toBeGreaterThanOrEqual(2);
        expect(observedDelays).toHaveLength(1);
        const delay = observedDelays[0]!;
        expect(Number.isInteger(delay)).toBe(true);
        expect(delay).toBe(expectedDelay);
        expect(delay).toBeGreaterThanOrEqual(1);
        expect(delay).toBeLessThanOrEqual(2_147_483_647);
        client.close();
      }

      // 2. CdpClient.send() with Infinity / 3_000_000_000 / NaN / <=0 must NOT trigger 1ms 32-bit overflow
      const connectForSend = client.connect('ws://127.0.0.1:9222/devtools/page/send-timeout', 5_000);
      const sendWs = createdSockets[createdSockets.length - 1]!;
      sendWs.emitOpen();
      await connectForSend;

      const sendCases: ReadonlyArray<readonly [number, number]> = [
        [Number.POSITIVE_INFINITY, 30_000],
        [3_000_000_000, 2_147_483_647],
        [Number.NaN, 30_000],
        [0, 30_000],
        [-50, 30_000],
      ];
      for (const [badTimeout, expectedDelay] of sendCases) {
        observedDelays.length = 0;
        observedUnrelatedTimeouts = 0;
        const sendPromise = client.send<{ readonly echoed: number }>(
          'Runtime.evaluate',
          { expression: '42' },
          badTimeout,
        );
        // [R117-3] Schedule concurrent benign timers with delay=0 and delay=undefined to ensure
        // unrelated globalThis.setTimeout calls never pollute CdpClient.send delay checks.
        activeTimers.push(globalThis.setTimeout(() => {}, 0));
        activeTimers.push(globalThis.setTimeout(() => {}));
        const cmd = JSON.parse(sendWs.sentPayloads[sendWs.sentPayloads.length - 1]!) as {
          readonly id: number;
        };
        // Resolve after 25ms — a 1ms Node 32-bit overflow or NaN coercion rejects before this arrives
        activeTimers.push(
          realSetTimeout(() => {
            sendWs.emitMessage({ id: cmd.id, result: { echoed: cmd.id } });
          }, 25),
        );
        await expect(sendPromise).resolves.toEqual({ echoed: cmd.id });
        expect(observedUnrelatedTimeouts).toBeGreaterThanOrEqual(2);
        expect(observedDelays).toHaveLength(1);
        const delay = observedDelays[0]!;
        expect(Number.isInteger(delay)).toBe(true);
        expect(delay).toBe(expectedDelay);
        expect(delay).toBeGreaterThanOrEqual(1);
        expect(delay).toBeLessThanOrEqual(2_147_483_647);
      }

      // 3. [R75-5] waitForPageTarget() with NaN / Infinity / 3_000_000_000 / <=0 must exercise retry + sleep(),
      // pass bounded integer timeouts to AbortSignal.timeout & setTimeout, and enforce bounded deadlines.
      let requestCount = 0;
      let alwaysEmpty = false;
      let onDevToolsRequest: ((reqIndex: number) => void) | null = null;
      devtoolsServer = createManagedHttpServer((_req, res) => {
        requestCount += 1;
        onDevToolsRequest?.(requestCount);
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'application/json; charset=utf-8',
        });
        if (alwaysEmpty || requestCount === 1) {
          res.end('[]');
          return;
        }
        res.end(
          JSON.stringify([
            {
              id: 'page-1',
              type: 'page',
              url: 'http://127.0.0.1:16786/',
              webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/page-1',
            },
          ]),
        );
      });
      const debugPort = await devtoolsServer.listen(0);

      for (const badTimeout of [Number.NaN, Number.POSITIVE_INFINITY, 3_000_000_000, 0, -10]) {
        requestCount = 0;
        alwaysEmpty = false;
        onDevToolsRequest = null;
        observedDelays.length = 0;
        observedUnrelatedTimeouts = 0;
        abortTimeoutSpy.mockClear();

        const targetPromise = waitForPageTarget(debugPort, badTimeout);
        // [R117-3] Schedule concurrent benign timers with delay=0 and delay=undefined to ensure
        // unrelated globalThis.setTimeout calls never pollute waitForPageTarget sleep checks.
        activeTimers.push(globalThis.setTimeout(() => {}, 0));
        activeTimers.push(globalThis.setTimeout(() => {}));
        const target = await targetPromise;
        expect(target.type).toBe('page');
        expect(target.webSocketDebuggerUrl).toBe('ws://127.0.0.1:9222/devtools/page/page-1');
        expect(requestCount).toBeGreaterThanOrEqual(2);
        expect(observedUnrelatedTimeouts).toBeGreaterThanOrEqual(2);
        expect(abortTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
        for (const callArgs of abortTimeoutSpy.mock.calls) {
          const timeoutArg = callArgs[0];
          expect(Number.isInteger(timeoutArg)).toBe(true);
          expect(timeoutArg).toBeGreaterThanOrEqual(1);
          expect(timeoutArg).toBeLessThanOrEqual(2_147_483_647);
        }
        expect(observedDelays.length).toBeGreaterThanOrEqual(1);
        for (const delay of observedDelays) {
          expect(typeof delay).toBe('number');
          expect(Number.isInteger(delay)).toBe(true);
          expect(delay!).toBeGreaterThanOrEqual(1);
          expect(delay!).toBeLessThanOrEqual(2_147_483_647);
        }
      }

      // 3b. Deterministic deadline-clamp mutation-killing checks:
      // waitForPageTarget fallback is 15_000ms (cdp.ts:89) and MAX_CDP_TIMEOUT_MS clamp is 2_147_483_647ms (cdp.ts:67).
      const deadlineCases: ReadonlyArray<readonly [number, number]> = [
        [Number.NaN, 15_000],
        [0, 15_000],
        [-10, 15_000],
        [Number.POSITIVE_INFINITY, 15_000],
        [3_000_000_000, 2_147_483_647],
      ];
      for (const [badTimeout, expectedBudgetMs] of deadlineCases) {
        const baseNow = realDateNow();
        let fakeNow = baseNow;
        requestCount = 0;
        alwaysEmpty = true;
        observedDelays.length = 0;
        observedUnrelatedTimeouts = 0;
        abortTimeoutSpy.mockClear();
        onDevToolsRequest = (reqIndex) => {
          if (reqIndex === 1) {
            fakeNow = baseNow + expectedBudgetMs - 1;
          } else {
            fakeNow = baseNow + expectedBudgetMs + 1;
          }
        };
        let dateNowSpy: ReturnType<typeof vi.spyOn> | null = null;
        let safetyTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
          const safetyController = new AbortController();
          safetyTimer = realSetTimeout(() => {
            safetyController.abort(
              new Error(`waitForPageTarget deadline not bounded for ${badTimeout}`),
            );
          }, 2_000);
          const waitPromise = waitForPageTarget(debugPort, badTimeout, {
            signal: safetyController.signal,
          });
          // [R117-3] Schedule concurrent benign timers with delay=0 and delay=undefined to ensure
          // unrelated globalThis.setTimeout calls never pollute waitForPageTarget deadline checks.
          activeTimers.push(globalThis.setTimeout(() => {}, 0));
          activeTimers.push(globalThis.setTimeout(() => {}));
          await expect(waitPromise).rejects.toThrow(
            /Timed out waiting for Chrome DevTools page target/,
          );
          expect(requestCount).toBe(2);
          expect(observedUnrelatedTimeouts).toBeGreaterThanOrEqual(2);
          expect(observedDelays).toContain(1);
          for (const delay of observedDelays) {
            expect(typeof delay).toBe('number');
            expect(Number.isInteger(delay)).toBe(true);
            expect(delay!).toBeGreaterThanOrEqual(1);
            expect(delay!).toBeLessThanOrEqual(2_147_483_647);
          }
          expect(abortTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
          for (const callArgs of abortTimeoutSpy.mock.calls) {
            const timeoutArg = callArgs[0];
            expect(Number.isInteger(timeoutArg)).toBe(true);
            expect(timeoutArg).toBeGreaterThanOrEqual(1);
            expect(timeoutArg).toBeLessThanOrEqual(2_147_483_647);
          }
        } finally {
          if (safetyTimer !== null) {
            clearTimeout(safetyTimer);
          }
          onDevToolsRequest = null;
          dateNowSpy?.mockRestore();
        }
      }
    } finally {
      for (const timer of activeTimers) {
        clearTimeout(timer);
      }
      client.close();
      abortTimeoutSpy?.mockRestore();
      setTimeoutSpy?.mockRestore();
      vi.unstubAllGlobals();
      await devtoolsServer?.close();
    }
  }, 20_000);

  it('[R75-4] normalizeRunOptions and sanitizeTimeoutMs sanitize NaN, Infinity, <=0, fractional, non-number, and >32-bit timeoutMs safely', () => {
    // 1. Direct sanitizeTimeoutMs edge & fallback validation
    expect(sanitizeTimeoutMs(Number.NaN, 5_000)).toBe(5_000);
    expect(sanitizeTimeoutMs(Number.NaN, Number.NaN)).toBe(1);
    expect(sanitizeTimeoutMs(0, -100)).toBe(1);
    expect(sanitizeTimeoutMs(-1, 3_000_000_000)).toBe(2_147_483_647);
    expect(sanitizeTimeoutMs('not-a-number', 5_000)).toBe(5_000);
    expect(sanitizeTimeoutMs(0.4, 5_000)).toBe(1);
    expect(sanitizeTimeoutMs(1234.9, 5_000)).toBe(1234);
    expect(sanitizeTimeoutMs(3_000_000_000, 5_000)).toBe(2_147_483_647);

    // 2. normalizeRunOptions({ timeoutMs }) sanitizes invalid/overflowing/fractional values to [1, 2_147_483_647]
    expect(normalizeRunOptions().timeoutMs).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(normalizeRunOptions({ timeoutMs: undefined }).timeoutMs).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(normalizeRunOptions({ timeoutMs: Number.NaN }).timeoutMs).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(normalizeRunOptions({ timeoutMs: Number.POSITIVE_INFINITY }).timeoutMs).toBe(
      DEFAULT_RUN_TIMEOUT_MS,
    );
    expect(normalizeRunOptions({ timeoutMs: Number.NEGATIVE_INFINITY }).timeoutMs).toBe(
      DEFAULT_RUN_TIMEOUT_MS,
    );
    expect(normalizeRunOptions({ timeoutMs: 0 }).timeoutMs).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(normalizeRunOptions({ timeoutMs: -10 }).timeoutMs).toBe(DEFAULT_RUN_TIMEOUT_MS);
    expect(normalizeRunOptions({ timeoutMs: 3_000_000_000 }).timeoutMs).toBe(2_147_483_647);
    expect(normalizeRunOptions({ timeoutMs: 0.4 }).timeoutMs).toBe(1);
    expect(normalizeRunOptions({ timeoutMs: 1234.9 }).timeoutMs).toBe(1234);
    expect(normalizeRunOptions({ timeoutMs: 45_000 }).timeoutMs).toBe(45_000);
    expect(normalizeRunOptions({ timeoutMs: '5000' as unknown as number }).timeoutMs).toBe(
      DEFAULT_RUN_TIMEOUT_MS,
    );
  });

  it('[R75-4][R77-7] waitForPortClosed sanitizes NaN, <=0, Infinity, fractional, and >32-bit timeoutMs and enforces bounded deadlines', async () => {
    // 1. waitForPortClosed(closedPort, badTimeout) returns true across NaN / <=0 / Infinity / >32-bit / fractional
    // Guard against ephemeral-port TOCTOU collision by confirming the port is closed and retrying only if stolen.
    let closedPort = await findConfirmedClosedPort();
    for (const badTimeout of [
      Number.NaN,
      0,
      -10,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      3_000_000_000,
      1_500.9,
    ]) {
      let portClosed = false;
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        if (await isPortListening(closedPort, '127.0.0.1', 200)) {
          closedPort = await findConfirmedClosedPort();
        }
        portClosed = await waitForPortClosed(closedPort, badTimeout);
        if (portClosed || !(await isPortListening(closedPort, '127.0.0.1', 200))) {
          break;
        }
        closedPort = await findConfirmedClosedPort();
      }
      expect(
        portClosed,
        `waitForPortClosed(closedPort, ${String(badTimeout)}) should return true`,
      ).toBe(true);
    }

    // 2. waitForPortClosed(boundPort, NaN | <=0 | Infinity | 3_000_000_000 | 0.4) bounds deadline
    // to 5_000ms / 2_147_483_647ms / 1ms using event-driven clock advancement coupled to TCP probe
    // socket completion (zero coupling to internal Date.now() call counts or client/server accept races).
    const realSetTimeout = globalThis.setTimeout;
    const realDateNow = Date.now;
    const netSocketPrototype = getNetSocketPrototype();
    const realSocketSetTimeout = netSocketPrototype.setTimeout;
    const realSocketDestroy = netSocketPrototype.destroy;
    const deadlineCases: ReadonlyArray<readonly [number, number]> = [
      [Number.NaN, 5_000],
      [0, 5_000],
      [-10, 5_000],
      [Number.POSITIVE_INFINITY, 5_000],
      [3_000_000_000, 2_147_483_647],
      [0.4, 1],
    ];

    for (const [badTimeout, expectedBudgetMs] of deadlineCases) {
      const acceptedSockets = new Set<NetSocket>();
      const boundServer = createNetServer((sock) => {
        acceptedSockets.add(sock);
        sock.on('error', () => {
          /* Ignore peer reset from probe destroy */
        });
        sock.once('close', () => {
          acceptedSockets.delete(sock);
        });
        sock.end();
      });
      const boundPort = await new Promise<number>((resolvePort, rejectPort) => {
        boundServer.once('error', rejectPort);
        boundServer.listen(0, '127.0.0.1', () => {
          const addr = boundServer.address();
          if (addr === null || typeof addr === 'string') {
            rejectPort(new Error('Failed to allocate bound TCP server port'));
            return;
          }
          resolvePort(addr.port);
        });
      });

      const baseNow = realDateNow();
      let fakeNow = baseNow;
      let probeCount = 0;
      const probeSockets = new Set<NetSocketRuntime>();
      const observedProbeTimeouts: number[] = [];
      const observedSleepDelays: Array<number | undefined> = [];
      const processManagerSleepStackPattern =
        /\bat\s+sleep\s+\([^\r\n]*[/\\]process-manager\.ts(?:\?[^\r\n:]*)?(?::|\)|\s|$)/i;
      let observedUnrelatedTimeouts = 0;
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        handler: Parameters<typeof setTimeout>[0],
        timeout?: number,
        ...args: unknown[]
      ) => {
        // [R79-6] Scope sleep-delay capture strictly to process-manager.ts sleep() so
        // concurrent Node/Vitest timers (delay=0 / undefined) never cause flakes while preserving
        // full validation of every delay passed by waitForPortClosed's sleep().
        const callStack = new Error().stack ?? '';
        if (processManagerSleepStackPattern.test(callStack)) {
          observedSleepDelays.push(timeout);
        } else {
          observedUnrelatedTimeouts += 1;
        }
        return realSetTimeout(handler, timeout, ...(args as []));
      }) as typeof setTimeout);
      const socketSetTimeoutSpy = vi
        .spyOn(netSocketPrototype, 'setTimeout')
        .mockImplementation(function (this: NetSocketRuntime, timeout: number, callback?: () => void) {
          if (this.connecting) {
            probeSockets.add(this);
            observedProbeTimeouts.push(timeout);
          }
          return realSocketSetTimeout.call(this, timeout, callback);
        });
      const socketDestroySpy = vi
        .spyOn(netSocketPrototype, 'destroy')
        .mockImplementation(function (this: NetSocketRuntime, error?: Error) {
          if (probeSockets.delete(this)) {
            probeCount += 1;
            if (probeCount === 1) {
              fakeNow = baseNow + expectedBudgetMs - 1;
            } else {
              fakeNow = baseNow + expectedBudgetMs + 1;
            }
          }
          return realSocketDestroy.call(this, error);
        });
      const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

      let waitPromise: Promise<boolean> | null = null;
      let raceTimer: ReturnType<typeof setTimeout> | null = null;
      const concurrentTimers: Array<ReturnType<typeof setTimeout>> = [];
      let serverClosed = false;
      const closeBoundServer = async (): Promise<void> => {
        if (serverClosed) {
          return;
        }
        serverClosed = true;
        for (const sock of acceptedSockets) {
          sock.destroy();
        }
        acceptedSockets.clear();
        await new Promise<void>((resolveClose) => {
          boundServer.close(() => resolveClose());
        });
      };

      try {
        waitPromise = waitForPortClosed(boundPort, badTimeout);
        // [R79-6] Schedule concurrent benign timers with delay=0 and delay=undefined to ensure
        // unrelated globalThis.setTimeout calls never pollute waitForPortClosed's sleep-delay checks.
        concurrentTimers.push(globalThis.setTimeout(() => {}, 0));
        concurrentTimers.push(globalThis.setTimeout(() => {}));
        const result = await Promise.race([
          waitPromise,
          new Promise<'HUNG_UNBOUNDED'>((resolveRace) => {
            raceTimer = realSetTimeout(() => resolveRace('HUNG_UNBOUNDED'), 2_000);
          }),
        ]);
        expect(
          result,
          `waitForPortClosed(boundPort, ${String(badTimeout)}) must exit false at +${expectedBudgetMs}ms`,
        ).toBe(false);
        expect(probeCount).toBe(2);
        expect(observedProbeTimeouts).toEqual([Math.min(1_000, expectedBudgetMs), 1]);
        expect(observedUnrelatedTimeouts).toBeGreaterThanOrEqual(2);
        expect(observedSleepDelays).toContain(1);
        for (const delay of observedSleepDelays) {
          expect(typeof delay).toBe('number');
          expect(Number.isInteger(delay)).toBe(true);
          expect(delay!).toBeGreaterThanOrEqual(1);
          expect(delay!).toBeLessThanOrEqual(2_147_483_647);
        }
      } finally {
        for (const timer of concurrentTimers) {
          clearTimeout(timer);
        }
        if (raceTimer !== null) {
          clearTimeout(raceTimer);
        }
        dateNowSpy.mockRestore();
        socketDestroySpy.mockRestore();
        socketSetTimeoutSpy.mockRestore();
        setTimeoutSpy.mockRestore();
        await closeBoundServer();
        if (waitPromise !== null) {
          await waitPromise;
        }
      }
    }
  }, 20_000);

  it('[R117-4] launchHeadlessChrome().stop() skips killProcessTree when child already exited while still cleaning profileDir and killing live children', async () => {
    const chromeTmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r117-4-chrome-stop-'));
    const fakeChromePath = join(chromeTmpRoot, 'nonexistent-chrome-binary.exe');

    try {
      // 1. Normal exit before stop(): child emits 'exit' (exited === true), then stop() must NOT
      //    invoke killProcessTree / taskkill on the already-exited PID, while still cleaning
      //    profileDir (userDataDir) and staying idempotent across repeated stop() calls.
      let exitedHandle: HeadlessChromeHandle | null = null;
      let exitedChromePid: number | null = null;
      let exitedKillSpy: ReturnType<typeof vi.spyOn> | null = null;

      try {
        const gracefulExitChromeScript = [
          "const http = require('node:http');",
          'const server = http.createServer((_req, res) => {',
          "  res.writeHead(200, { Connection: 'close' });",
          "  res.end('ok');",
          "  res.on('finish', () => {",
          '    const forceTimer = setTimeout(() => process.exit(0), 1000);',
          '    forceTimer.unref();',
          '    server.close(() => process.exit(0));',
          '  });',
          '});',
          "server.listen(0, '127.0.0.1', () => {",
          '  const addr = server.address();',
          "  process.stderr.write(`DevTools listening on ws://127.0.0.1:${addr.port}/devtools/browser/r117-4-exited\\n`);",
          '});',
          'setTimeout(() => {}, 30000);',
        ].join('\n');

        exitedHandle = await launchHeadlessChrome({
          chromePath: fakeChromePath,
          tmpRoot: chromeTmpRoot,
          debugPort: 0,
          signal: AbortSignal.timeout(8_500),
          spawnProcess: (_command, _args, spawnOptions) => {
            const child = nodeChildProcess.spawn(
              process.execPath,
              ['-e', gracefulExitChromeScript],
              spawnOptions,
            );
            if (typeof child.pid === 'number') {
              exitedChromePid = child.pid;
            }
            return child;
          },
        });

        exitedChromePid = exitedHandle.pid;
        const exitedProfileDir = exitedHandle.profileDir;
        const exitedDebugPort = exitedHandle.debugPort;
        expect(exitedHandle.isAlive()).toBe(true);
        expect(existsSync(exitedProfileDir)).toBe(true);
        writeFileSync(join(exitedProfileDir, 'profile-marker.txt'), 'exited-ok', 'utf8');

        let observedExit: { readonly code: number | null; readonly signal: string | null } | null =
          null;
        let resolveExitObserved: (() => void) | null = null;
        const exitObserved = new Promise<void>((resolveWait) => {
          resolveExitObserved = resolveWait;
        });
        exitedHandle.onExit((code, signal) => {
          observedExit = { code, signal };
          resolveExitObserved?.();
        });

        const exitRes = await fetch(`http://127.0.0.1:${exitedDebugPort}/exit`, {
          signal: AbortSignal.timeout(4_000),
        });
        expect(exitRes.ok).toBe(true);
        await exitRes.text();

        expect(await waitForSignalPromise(exitObserved, 4_000)).toBe(true);
        expect(observedExit).toEqual({ code: 0, signal: null });
        expect(exitedHandle.isAlive()).toBe(false);
        expect(await waitForProcessExit(exitedChromePid)).toBe(true);
        expect(await isPortListening(exitedDebugPort)).toBe(false);

        const origProcessKill = process.kill.bind(process);
        let exitedKillCalls = 0;
        exitedKillSpy = vi
          .spyOn(process, 'kill')
          .mockImplementation((pid: number, signal?: string | number) => {
            if (pid === exitedChromePid && signal !== 0) {
              exitedKillCalls += 1;
            }
            return origProcessKill(pid, signal);
          });

        await exitedHandle.stop();
        expect(exitedKillCalls).toBe(0);
        expect(existsSync(exitedProfileDir)).toBe(false);

        // Idempotent second stop() must remain a safe no-op with zero kill invocations
        await exitedHandle.stop();
        expect(exitedKillCalls).toBe(0);
        exitedHandle = null;
      } finally {
        exitedKillSpy?.mockRestore();
        if (exitedHandle !== null) {
          await exitedHandle.stop();
          exitedHandle = null;
        }
        if (exitedChromePid !== null && isProcessAlive(exitedChromePid)) {
          killProcessTree(exitedChromePid);
        }
      }

      // 2. Reverse control: Chrome process has NOT exited (exited === false) when stop() is called.
      //    stop() MUST invoke killProcessTree exactly once (killCalls === 1), wait for debugPort
      //    to close via waitForPortClosed, remove profileDir, and stay idempotent on repeat stop().
      let liveHoldServer: ManagedHttpServer | null = null;
      let liveHoldServerClosed = false;
      let liveHandle: HeadlessChromeHandle | null = null;
      let liveChromePid: number | null = null;
      let liveKillSpy: ReturnType<typeof vi.spyOn> | null = null;

      try {
        let stopInitiated = false;
        let postStopProbeCount = 0;
        let resolveTwoProbes: (() => void) | null = null;
        const twoProbesObserved = new Promise<void>((resolveWait) => {
          resolveTwoProbes = resolveWait;
        });

        liveHoldServer = createManagedHttpServer((_req, res) => {
          res.writeHead(200, { Connection: 'close' });
          res.end('[]');
        });
        (liveHoldServer.server as HttpServerWithConnectionEvents).on?.('connection', () => {
          if (!stopInitiated) {
            return;
          }
          postStopProbeCount += 1;
          if (postStopProbeCount >= 2 && resolveTwoProbes !== null) {
            const notify = resolveTwoProbes;
            resolveTwoProbes = null;
            notify();
          }
        });

        const heldDebugPort = await liveHoldServer.listen(0);
        const liveChromeScript = [
          `process.stderr.write('DevTools listening on ws://127.0.0.1:${heldDebugPort}/devtools/browser/r117-4-live\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n');

        liveHandle = await launchHeadlessChrome({
          chromePath: fakeChromePath,
          tmpRoot: chromeTmpRoot,
          debugPort: 0,
          signal: AbortSignal.timeout(8_500),
          spawnProcess: (_command, _args, spawnOptions) => {
            const child = nodeChildProcess.spawn(
              process.execPath,
              ['-e', liveChromeScript],
              spawnOptions,
            );
            if (typeof child.pid === 'number') {
              liveChromePid = child.pid;
            }
            return child;
          },
        });

        liveChromePid = liveHandle.pid;
        const liveProfileDir = liveHandle.profileDir;
        expect(liveHandle.debugPort).toBe(heldDebugPort);
        expect(liveHandle.isAlive()).toBe(true);
        expect(existsSync(liveProfileDir)).toBe(true);
        writeFileSync(join(liveProfileDir, 'profile-marker.txt'), 'live-ok', 'utf8');

        const origProcessKill = process.kill.bind(process);
        let liveKillCalls = 0;
        liveKillSpy = vi
          .spyOn(process, 'kill')
          .mockImplementation((pid: number, signal?: string | number) => {
            if (pid === liveChromePid && signal !== 0) {
              liveKillCalls += 1;
            }
            return origProcessKill(pid, signal);
          });

        stopInitiated = true;
        let liveStopSettled = false;
        const liveStopPromise = liveHandle.stop().then(() => {
          liveStopSettled = true;
        });

        expect(liveHandle.isAlive()).toBe(false);
        expect(liveKillCalls).toBe(1);
        expect(await waitForProcessExit(liveChromePid)).toBe(true);
        expect(await waitForSignalPromise(twoProbesObserved, 2_500)).toBe(true);
        expect(postStopProbeCount).toBeGreaterThanOrEqual(2);
        expect(liveStopSettled).toBe(false);

        liveHoldServerClosed = true;
        await liveHoldServer.close();
        await liveStopPromise;

        expect(liveStopSettled).toBe(true);
        expect(liveKillCalls).toBe(1);
        expect(await isPortListening(heldDebugPort)).toBe(false);
        expect(existsSync(liveProfileDir)).toBe(false);

        // Idempotent second stop() must not invoke killProcessTree again
        await liveHandle.stop();
        expect(liveKillCalls).toBe(1);
        liveHandle = null;
      } finally {
        liveKillSpy?.mockRestore();
        if (liveHoldServer !== null && !liveHoldServerClosed) {
          liveHoldServerClosed = true;
          await liveHoldServer.close();
        }
        if (liveHandle !== null) {
          await liveHandle.stop();
          liveHandle = null;
        }
        if (liveChromePid !== null && isProcessAlive(liveChromePid)) {
          killProcessTree(liveChromePid);
        }
      }

      // 3. Startup immediate-exit path (catch(startupErr)): child exits on startup (exited === true)
      //    so startup error cleanup must also skip killProcessTree on the already-exited PID.
      let startupExitedPid: number | null = null;
      let startupProfileDir: string | null = null;
      let startupKillSpy: ReturnType<typeof vi.spyOn> | null = null;
      try {
        const origProcessKill = process.kill.bind(process);
        let startupKillCalls = 0;
        startupKillSpy = vi
          .spyOn(process, 'kill')
          .mockImplementation((pid: number, signal?: string | number) => {
            if (startupExitedPid !== null && pid === startupExitedPid && signal !== 0) {
              startupKillCalls += 1;
            }
            return origProcessKill(pid, signal);
          });

        await expect(
          launchHeadlessChrome({
            chromePath: fakeChromePath,
            tmpRoot: chromeTmpRoot,
            debugPort: 0,
            signal: AbortSignal.timeout(8_500),
            spawnProcess: (_command, args, spawnOptions) => {
              const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir='));
              if (userDataArg !== undefined) {
                startupProfileDir = userDataArg.slice('--user-data-dir='.length);
              }
              const child = nodeChildProcess.spawn(
                process.execPath,
                ['-e', 'process.exit(1);'],
                spawnOptions,
              );
              if (typeof child.pid === 'number') {
                startupExitedPid = child.pid;
              }
              return child;
            },
          }),
        ).rejects.toThrow(/Headless Chrome exited immediately on startup/);

        expect(startupExitedPid).not.toBeNull();
        expect(startupKillCalls).toBe(0);
        if (startupProfileDir !== null) {
          expect(existsSync(startupProfileDir)).toBe(false);
        }
      } finally {
        startupKillSpy?.mockRestore();
        if (startupExitedPid !== null && isProcessAlive(startupExitedPid)) {
          killProcessTree(startupExitedPid);
        }
      }
    } finally {
      rmSync(chromeTmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }, 30_000);

  it('[R77-5] probeAshtideHttp sanitizes <=0, NaN, Infinity, non-number, fractional, and >32-bit timeoutMs via fallback 2_000ms instead of 1ms abort', async () => {
    const expectedRoot = resolve(getProjectRoot());
    const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
    const heldResponses = new Set<HttpResponseWithEvents>();
    let holdResponse = false;

    const server = createManagedHttpServer((_req, res) => {
      const responseWithEvents = res as HttpResponseWithEvents;
      if (holdResponse) {
        heldResponses.add(responseWithEvents);
        responseWithEvents.once('close', () => {
          heldResponses.delete(responseWithEvents);
        });
        return;
      }
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        if (responseWithEvents.writableEnded) {
          return;
        }
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          [QA_ROOT_HEADER]: expectedRoot,
          [QA_INSTANCE_HEADER]: 'qa-r77-5-http',
          [QA_PHASER_MODE_HEADER]: 'slim',
        });
        res.end(VALID_ASHTIDE_HTML);
      }, 60);
      pendingTimers.add(timer);
      responseWithEvents.once('close', () => {
        clearTimeout(timer);
        pendingTimers.delete(timer);
      });
    });

    const realAbortTimeout = AbortSignal.timeout.bind(AbortSignal);
    const observedHttpTimeouts: number[] = [];
    const abortTimeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      observedHttpTimeouts.push(ms);
      return realAbortTimeout(ms);
    });

    try {
      const port = await server.listen(0);
      const baseUrl = `http://127.0.0.1:${port}`;

      const fallbackAndClampCases: ReadonlyArray<readonly [number, number]> = [
        [0, 2_000],
        [-10, 2_000],
        [Number.NaN, 2_000],
        [Number.POSITIVE_INFINITY, 2_000],
        [Number.NEGATIVE_INFINITY, 2_000],
        ['500' as unknown as number, 2_000],
        [3_000_000_000, 2_147_483_647],
      ];

      for (const [badTimeout, expectedTimeoutMs] of fallbackAndClampCases) {
        holdResponse = false;
        observedHttpTimeouts.length = 0;

        const probe = await probeAshtideHttp(baseUrl, badTimeout, expectedRoot);
        expect(
          {
            ok: probe.ok,
            status: probe.status,
            timeouts: [...observedHttpTimeouts],
          },
          `probeAshtideHttp(${String(badTimeout)}) should pass ${expectedTimeoutMs}ms to AbortSignal.timeout and succeed against 60ms-delayed server`,
        ).toEqual({
          ok: true,
          status: 200,
          timeouts: [expectedTimeoutMs],
        });
        expect(probe.isAshtide).toBe(true);
        expect(probe.hasCrossOriginIsolation).toBe(true);
        expect(probe.matchesQaRoot).toBe(true);
        expect(probe.instanceId).toBe('qa-r77-5-http');
        expect(probe.phaserMode).toBe('slim');
      }

      // Positive fractional timeout (0.4ms) still clamps to 1ms and aborts a held response promptly
      holdResponse = true;
      observedHttpTimeouts.length = 0;
      const fractionalProbe = await probeAshtideHttp(baseUrl, 0.4, expectedRoot);
      expect(observedHttpTimeouts).toEqual([1]);
      expect(fractionalProbe.ok).toBe(false);
      expect(fractionalProbe.status).toBe(0);
    } finally {
      abortTimeoutSpy.mockRestore();
      for (const timer of pendingTimers) {
        clearTimeout(timer);
      }
      pendingTimers.clear();
      for (const res of heldResponses) {
        if (!res.writableEnded) {
          res.end();
        }
      }
      heldResponses.clear();
      await server.close();
    }
  }, 15_000);

  it('[R77-5] isPortListening sanitizes <=0, NaN, Infinity, non-number, fractional, and >32-bit timeoutMs via fallback 400ms instead of 1ms clamp', async () => {
    const acceptedSockets = new Set<NetSocket>();
    const boundServer = createNetServer((sock) => {
      acceptedSockets.add(sock);
      sock.on('error', () => {
        /* Ignore peer reset from probe destroy */
      });
      sock.once('close', () => {
        acceptedSockets.delete(sock);
      });
      sock.end();
    });
    const boundPort = await new Promise<number>((resolvePort, rejectPort) => {
      boundServer.once('error', rejectPort);
      boundServer.listen(0, '127.0.0.1', () => {
        const addr = boundServer.address();
        if (addr === null || typeof addr === 'string') {
          rejectPort(new Error('Failed to allocate bound TCP server port'));
          return;
        }
        resolvePort(addr.port);
      });
    });

    const netSocketPrototype = getNetSocketPrototype();
    const realSocketSetTimeout = netSocketPrototype.setTimeout;
    const observedSocketTimeouts: number[] = [];
    const socketSetTimeoutSpy = vi
      .spyOn(netSocketPrototype, 'setTimeout')
      .mockImplementation(function (this: NetSocketRuntime, timeout: number, callback?: () => void) {
        if (this.connecting) {
          observedSocketTimeouts.push(timeout);
        }
        return realSocketSetTimeout.call(this, timeout, callback);
      });

    try {
      const tcpTimeoutCases: ReadonlyArray<readonly [number, number]> = [
        [0, 400],
        [-10, 400],
        [Number.NaN, 400],
        [Number.POSITIVE_INFINITY, 400],
        [Number.NEGATIVE_INFINITY, 400],
        ['100' as unknown as number, 400],
        [0.4, 1],
        [3_000_000_000, 2_147_483_647],
      ];

      for (const [badTimeout, expectedTimeoutMs] of tcpTimeoutCases) {
        observedSocketTimeouts.length = 0;
        const listening = await isPortListening(boundPort, '127.0.0.1', badTimeout);
        expect(
          observedSocketTimeouts,
          `isPortListening(${String(badTimeout)}) should set socket timeout to ${expectedTimeoutMs}ms`,
        ).toEqual([expectedTimeoutMs]);
        if (expectedTimeoutMs >= 400) {
          expect(listening).toBe(true);
        } else {
          expect(typeof listening).toBe('boolean');
        }
      }
    } finally {
      socketSetTimeoutSpy.mockRestore();
      for (const sock of acceptedSockets) {
        sock.destroy();
      }
      acceptedSockets.clear();
      await new Promise<void>((resolveClose) => {
        boundServer.close(() => resolveClose());
      });
    }
  }, 15_000);

  it('[R75-2] createViteQaConfig emits X-Ashtide-Qa-Phaser-Mode header for slim/full/mixed-case env while remaining import-safe under invalid ASHTIDE_PHASER_MODE', () => {
    const projectRoot = resolve(getProjectRoot());
    expect(QA_PHASER_MODE_HEADER).toBe('X-Ashtide-Qa-Phaser-Mode');
    const restoreEnv = snapshotAndClearEnvKeys([
      'ASHTIDE_PHASER_MODE',
      'ASHTIDE_BASE',
      'ASHTIDE_QA_PORT',
      'ASHTIDE_QA_ROOT',
      'ASHTIDE_QA_INSTANCE',
    ]);

    try {
      // 1. Default (unset) -> 'slim' on both server and preview headers
      const defaultConfig = createViteQaConfig('16786', projectRoot);
      expect(defaultConfig.server.headers[QA_PHASER_MODE_HEADER]).toBe('slim');
      expect(defaultConfig.preview.headers[QA_PHASER_MODE_HEADER]).toBe('slim');

      // 2. Explicit slim (including whitespace/uppercase) -> 'slim'
      process.env['ASHTIDE_PHASER_MODE'] = '  SLIM  ';
      const slimConfig = createViteQaConfig('16786', projectRoot);
      expect(slimConfig.server.headers[QA_PHASER_MODE_HEADER]).toBe('slim');
      expect(slimConfig.preview.headers[QA_PHASER_MODE_HEADER]).toBe('slim');

      // 3. Explicit full -> 'full'
      process.env['ASHTIDE_PHASER_MODE'] = 'full';
      const fullConfig = createViteQaConfig('16786', projectRoot);
      expect(fullConfig.server.headers[QA_PHASER_MODE_HEADER]).toBe('full');
      expect(fullConfig.preview.headers[QA_PHASER_MODE_HEADER]).toBe('full');

      // 4. Mixed-case env key (ashtide_phaser_mode='full') -> 'full' on Windows case-aware env
      delete process.env['ASHTIDE_PHASER_MODE'];
      process.env['ashtide_phaser_mode'] = 'full';
      const mixedCaseConfig = createViteQaConfig('16786', projectRoot);
      const expectedMixedCaseMode = process.platform === 'win32' ? 'full' : 'slim';
      expect(mixedCaseConfig.server.headers[QA_PHASER_MODE_HEADER]).toBe(expectedMixedCaseMode);
      expect(mixedCaseConfig.preview.headers[QA_PHASER_MODE_HEADER]).toBe(expectedMixedCaseMode);
    } finally {
      restoreEnv();
    }

    // 5. Subprocess import-safety: invalid ASHTIDE_PHASER_MODE='bogus' must NOT throw on import,
    // must throw only when createViteQaConfig() is called, and must emit QA_PHASER_MODE_HEADER once valid.
    const strippedSubprocessEnvKeys = new Set<string>([
      'ASHTIDE_PHASER_MODE',
      'ASHTIDE_BASE',
      'ASHTIDE_QA_PORT',
      'ASHTIDE_QA_ROOT',
      'ASHTIDE_QA_INSTANCE',
      'NODE_OPTIONS',
    ]);
    const childEnv: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !strippedSubprocessEnvKeys.has(key.toUpperCase())) {
        childEnv[key] = value;
      }
    }
    childEnv['ASHTIDE_PHASER_MODE'] = 'bogus';

    const childScript = [
      "const mod = await import('./tools/playtest/vite-qa.config.ts');",
      "if (mod.QA_PHASER_MODE_HEADER !== 'X-Ashtide-Qa-Phaser-Mode') { console.error('bad QA_PHASER_MODE_HEADER: ' + String(mod.QA_PHASER_MODE_HEADER)); process.exit(2); }",
      'let threwOnBogus = false;',
      'try { mod.createViteQaConfig(); } catch (err) { threwOnBogus = err instanceof Error && err.message.includes("Invalid ASHTIDE_PHASER_MODE"); }',
      "if (!threwOnBogus) { console.error('createViteQaConfig did not reject bogus ASHTIDE_PHASER_MODE'); process.exit(3); }",
      "process.env['ASHTIDE_PHASER_MODE'] = 'slim';",
      'const slimCfg = mod.default();',
      "if (slimCfg.server.headers[mod.QA_PHASER_MODE_HEADER] !== 'slim' || slimCfg.preview.headers[mod.QA_PHASER_MODE_HEADER] !== 'slim') { console.error('missing slim header'); process.exit(4); }",
      "process.env['ASHTIDE_PHASER_MODE'] = 'full';",
      'const fullCfg = mod.default();',
      "if (fullCfg.server.headers[mod.QA_PHASER_MODE_HEADER] !== 'full' || fullCfg.preview.headers[mod.QA_PHASER_MODE_HEADER] !== 'full') { console.error('missing full header'); process.exit(5); }",
      "console.log('PHASER_HEADER_IMPORT_SAFE_OK');",
    ].join(' ');

    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: projectRoot,
      env: childEnv,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 35_000,
    });
    const stdoutText = typeof probe.stdout === 'string' ? probe.stdout.trim() : '';
    const stderrText = typeof probe.stderr === 'string' ? probe.stderr.trim() : '';
    const diagnostics = `status=${String(probe.status)}, error=${probe.error?.message ?? 'none'}, stdout=${JSON.stringify(stdoutText)}, stderr=${JSON.stringify(stderrText)}`;
    expect(probe.error, `phaser-header import-safe subprocess error (${diagnostics})`).toBeUndefined();
    expect(probe.status, `phaser-header import-safe subprocess exited non-zero (${diagnostics})`).toBe(
      0,
    );
    expect(stdoutText, `unexpected phaser-header subprocess stdout (${diagnostics})`).toBe(
      'PHASER_HEADER_IMPORT_SAFE_OK',
    );
  }, 45_000);

  it('[R75-2] probeAshtideHttp parses X-Ashtide-Qa-Phaser-Mode and ensureViteServer rejects full/invalid Phaser mode across preexisting and early-exit races while accepting slim', async () => {
    const projectRoot = resolve(getProjectRoot());

    // 1. probeAshtideHttp parses X-Ashtide-Qa-Phaser-Mode (absent/blank -> null, real createViteQaConfig slim/full, trimmed/lowercased)
    const restoreEnv = snapshotAndClearEnvKeys(['ASHTIDE_PHASER_MODE', 'ASHTIDE_QA_INSTANCE']);
    let slimQaHeaders: Readonly<Record<string, string>>;
    let fullQaHeaders: Readonly<Record<string, string>>;
    try {
      slimQaHeaders = createViteQaConfig('0', projectRoot).server.headers;
      process.env['ASHTIDE_PHASER_MODE'] = 'full';
      fullQaHeaders = createViteQaConfig('0', projectRoot).server.headers;
    } finally {
      restoreEnv();
    }

    let currentStatus = 200;
    let currentHeaders: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      [QA_ROOT_HEADER]: projectRoot,
    };

    const probeServer = createManagedHttpServer((_req, res) => {
      res.writeHead(currentStatus, { Connection: 'close', ...currentHeaders });
      res.end(VALID_ASHTIDE_HTML);
    });

    try {
      const probePort = await probeServer.listen(0);
      const probeBaseUrl = `http://127.0.0.1:${probePort}`;

      // Absent header -> phaserMode: null
      const absentProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(absentProbe.ok).toBe(true);
      expect(absentProbe.phaserMode).toBeNull();

      // Blank/whitespace header -> phaserMode: null
      currentHeaders = {
        ...currentHeaders,
        [QA_PHASER_MODE_HEADER]: '   ',
      };
      const blankProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(blankProbe.ok).toBe(true);
      expect(blankProbe.phaserMode).toBeNull();

      // Real createViteQaConfig() default/slim headers -> phaserMode: 'slim'
      currentHeaders = {
        'Content-Type': 'text/html; charset=utf-8',
        ...slimQaHeaders,
      };
      const slimProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(slimProbe.ok).toBe(true);
      expect(slimProbe.phaserMode).toBe('slim');

      // Real createViteQaConfig() under ASHTIDE_PHASER_MODE=full -> phaserMode: 'full'
      currentHeaders = {
        'Content-Type': 'text/html; charset=utf-8',
        ...fullQaHeaders,
      };
      const fullProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(fullProbe.ok).toBe(true);
      expect(fullProbe.phaserMode).toBe('full');

      // Trimmed & lowercased normalization for mixed-case / padded values
      for (const [rawMode, expectedMode] of [
        ['  SLIM  ', 'slim'],
        [' Full ', 'full'],
        ['  Legacy  ', 'legacy'],
      ] as const) {
        currentHeaders = {
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          [QA_ROOT_HEADER]: projectRoot,
          [QA_PHASER_MODE_HEADER]: rawMode,
        };
        const normalizedProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
        expect(normalizedProbe.ok).toBe(true);
        expect(normalizedProbe.phaserMode).toBe(expectedMode);
      }

      // Non-2xx response -> phaserMode: null
      currentStatus = 503;
      const errProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(errProbe.ok).toBe(false);
      expect(errProbe.phaserMode).toBeNull();
    } finally {
      await probeServer.close();
    }

    // 2. Preexisting same-root QA server: reject 'full', 'legacy', and warming 503 -> 200 'full' (without spawning), accept 'slim'
    let preexistingFakeRoot: string | null = null;
    let preexistingServer: ManagedHttpServer | null = null;
    try {
      preexistingFakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      const fakeRootResolved = resolve(preexistingFakeRoot);
      let advertisedPhaserMode = 'full';
      let remainingWarming503 = 0;
      let warmingProbeCount = 0;

      preexistingServer = createManagedHttpServer((_req, res) => {
        warmingProbeCount += 1;
        if (remainingWarming503 > 0) {
          remainingWarming503 -= 1;
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          return;
        }
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          [QA_ROOT_HEADER]: fakeRootResolved,
          [QA_INSTANCE_HEADER]: 'qa-preexisting-phaser-test',
          [QA_PHASER_MODE_HEADER]: advertisedPhaserMode,
        });
        res.end(VALID_ASHTIDE_HTML);
      });
      const preexistingPort = await preexistingServer.listen(0);

      warmingProbeCount = 0;
      await expect(ensureViteServer(preexistingFakeRoot, preexistingPort)).rejects.toThrow(
        /incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=full/,
      );
      expect(warmingProbeCount).toBe(1);
      expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();

      advertisedPhaserMode = 'legacy';
      warmingProbeCount = 0;
      await expect(ensureViteServer(preexistingFakeRoot, preexistingPort)).rejects.toThrow(
        /incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=legacy/,
      );
      expect(warmingProbeCount).toBe(1);
      expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();

      // Preexisting warming server transitioning 503 -> 200 full is rejected fast by pollWarmingQaServer
      advertisedPhaserMode = 'full';
      remainingWarming503 = 1;
      warmingProbeCount = 0;
      const warmingStartedAt = Date.now();
      await expect(ensureViteServer(preexistingFakeRoot, preexistingPort)).rejects.toThrow(
        /incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=full/,
      );
      expect(warmingProbeCount).toBe(2);
      expect(Date.now() - warmingStartedAt).toBeLessThan(8_000);
      expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();

      advertisedPhaserMode = 'slim';
      const reusedPreexisting = await ensureViteServer(preexistingFakeRoot, preexistingPort);
      expect(reusedPreexisting.ownedByUs).toBe(false);
      expect(reusedPreexisting.pid).toBeNull();
      expect(reusedPreexisting.reusePath).toBe('preexisting');
      await reusedPreexisting.stop();
      expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();
    } finally {
      await preexistingServer?.close();
      if (preexistingFakeRoot !== null) {
        rmSync(preexistingFakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }

    // 3. Early-exit sibling race: reject 'full' and 'legacy' fast with diagnostic, accept 'slim'
    const earlyExitRejectModes = ['full', 'legacy'] as const;
    for (const rejectMode of earlyExitRejectModes) {
      await withRetryableFreePort(async (targetPort) => {
        let siblingServer: ManagedHttpServer | null = null;
        let coordServer: ManagedHttpServer | null = null;
        let fakeRoot: string | null = null;
        let serverBindError: unknown = null;
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let siblingProbeCount = 0;
        let firstIncompatible200SentAt = 0;
        let fallbackTriggered = false;
        let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
        const barrier: { release: (() => void) | null } = { release: null };
        const tracker = createEarlyExitChildTracker();

        try {
          fakeRoot = createFakeViteProjectRoot('');
          const fakeRootResolved = resolve(fakeRoot);

          siblingServer = createManagedHttpServer((_req, res) => {
            const childExited = tracker.isPostExitReady();
            if (!childExited || saw503AfterChildExit < 2) {
              if (!childExited) {
                saw503BeforeChildExit += 1;
              } else {
                saw503AfterChildExit += 1;
              }
              res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('warming up');
              if (barrier.release !== null) {
                const release = barrier.release;
                barrier.release = null;
                release();
              }
              return;
            }
            siblingProbeCount += 1;
            if (firstIncompatible200SentAt === 0) {
              firstIncompatible200SentAt = Date.now();
            }
            res.writeHead(200, {
              Connection: 'close',
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              [QA_ROOT_HEADER]: fakeRootResolved,
              [QA_INSTANCE_HEADER]: `qa-sibling-${rejectMode}`,
              [QA_PHASER_MODE_HEADER]: rejectMode,
            });
            res.end(VALID_ASHTIDE_HTML);
          });

          coordServer = createManagedHttpServer((req, res) => {
            const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
            const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
            tracker.setChildPid(parsedPid);
            void siblingServer!
              .listen(targetPort)
              .then(
                () =>
                  new Promise<void>((resolveBarrier) => {
                    if (saw503BeforeChildExit > 0) {
                      resolveBarrier();
                      return;
                    }
                    const finish = (fromFallback: boolean): void => {
                      if (fromFallback) {
                        fallbackTriggered = true;
                      }
                      if (releaseChildFallbackTimer !== null) {
                        clearTimeout(releaseChildFallbackTimer);
                        releaseChildFallbackTimer = null;
                      }
                      barrier.release = null;
                      resolveBarrier();
                    };
                    barrier.release = () => finish(false);
                    releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                  }),
              )
              .then(() => {
                tracker.startOsExitWatch(6_000);
                res.writeHead(200, { Connection: 'close' });
                res.end('bound');
              })
              .catch((err: unknown) => {
                serverBindError = err;
                res.writeHead(500, { Connection: 'close' });
                res.end(String(err));
              });
          });

          const coordPort = await coordServer.listen(0);
          writeFileSync(
            join(fakeRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
            [
              "const http = require('node:http');",
              `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
              '  res.resume();',
              "  res.on('end', () => {",
              "    process.stderr.write('Error: Port already in use\\n');",
              '    process.exit(1);',
              '  });',
              "}).on('error', () => process.exit(1));",
            ].join('\n'),
            'utf8',
          );

          let caughtError: Error | null = null;
          let rejectedAt = 0;
          try {
            await ensureViteServer(fakeRoot, targetPort);
          } catch (err) {
            rejectedAt = Date.now();
            if (
              (serverBindError !== null && isAddrInUseError(serverBindError)) ||
              isTransientPortStealError(err, targetPort)
            ) {
              throw serverBindError ?? err;
            }
            caughtError = err instanceof Error ? err : new Error(String(err));
          }
          const childConfirmedDead = await tracker.waitForOsExit();
          const childPid = tracker.getChildPid();
          const childReleasedAt = tracker.getExitTimestamp();
          const postExitRejectMs = Math.max(0, rejectedAt - childReleasedAt);
          const postIncompatible200RejectMs = Math.max(0, rejectedAt - firstIncompatible200SentAt);

          expect(caughtError).not.toBeNull();
          expect(caughtError!.message).toContain('Vite exited early with code 1');
          expect(caughtError!.message).toContain('incompatible Ashtide server');
          expect(caughtError!.message).toContain(`X-Ashtide-Qa-Phaser-Mode=${rejectMode}`);
          expect(childPid).not.toBeNull();
          expect(tracker.isPostExitReady()).toBe(true);
          expect(childConfirmedDead).toBe(true);
          expect(childReleasedAt).toBeGreaterThan(0);
          expect(fallbackTriggered).toBe(false);
          expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
          expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
          expect(siblingProbeCount).toBe(1);
          expect(firstIncompatible200SentAt).toBeGreaterThan(0);
          expect(postIncompatible200RejectMs).toBeLessThan(4_000);
          expect(postExitRejectMs).toBeLessThan(8_000);
        } finally {
          tracker.restore();
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
          if (releaseChildFallbackTimer !== null) {
            clearTimeout(releaseChildFallbackTimer);
          }
          const childPid = tracker.getChildPid();
          if (!tracker.isOsExitConfirmed() && childPid !== null) {
            killProcessTree(childPid);
          }
          await siblingServer?.close();
          await coordServer?.close();
          if (fakeRoot !== null) {
            rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
          }
        }
      });
    }

    // Early-exit sibling race with X-Ashtide-Qa-Phaser-Mode: slim is accepted
    await withRetryableFreePort(async (targetPort) => {
      let slimSiblingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const barrier: { release: (() => void) | null } = { release: null };
      const tracker = createEarlyExitChildTracker();

      try {
        fakeRoot = createFakeViteProjectRoot('');
        const fakeRootResolved = resolve(fakeRoot);
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let saw200AfterChildExitCount = 0;
        let first200SentAt = 0;
        let fallbackTriggered = false;

        const respond200 = (res: ServerResponse): void => {
          if (first200SentAt === 0) {
            first200SentAt = Date.now();
          }
          saw200AfterChildExitCount += 1;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            [QA_ROOT_HEADER]: fakeRootResolved,
            [QA_INSTANCE_HEADER]: 'qa-sibling-slim',
            [QA_PHASER_MODE_HEADER]: 'slim',
          });
          res.end(VALID_ASHTIDE_HTML);
        };

        slimSiblingServer = createManagedHttpServer((_req, res) => {
          const childExited = tracker.isPostExitReady();
          if (childExited && saw503AfterChildExit >= 2) {
            respond200(res);
            return;
          }
          if (childExited) {
            saw503AfterChildExit += 1;
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void slimSiblingServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              tracker.startOsExitWatch(6_000);
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        writeFileSync(
          join(fakeRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => {",
            "    process.stderr.write('Error: Port already in use\\n');",
            '    process.exit(1);',
            '  });',
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
          'utf8',
        );

        const startedAt = Date.now();
        let handle: Awaited<ReturnType<typeof ensureViteServer>>;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const resolvedAt = Date.now();
        const elapsedMs = resolvedAt - startedAt;
        const post200ResolveMs = Math.max(0, resolvedAt - first200SentAt);

        const childConfirmedDead = await tracker.waitForOsExit();
        const childPid = tracker.getChildPid();
        expect(childPid).not.toBeNull();
        expect(tracker.isPostExitReady()).toBe(true);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
        expect(fallbackTriggered).toBe(false);
        expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
        expect(saw503AfterChildExit).toBeLessThanOrEqual(15);
        expect(saw200AfterChildExitCount).toBe(1);
        expect(first200SentAt).toBeGreaterThan(0);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(targetPort);
        expect(handle.reusePath).toBe('early-exit');
        expect(post200ResolveMs).toBeLessThan(4_000);
        expect(elapsedMs).toBeLessThan(8_000);
        await handle.stop();
      } finally {
        tracker.restore();
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        const childPid = tracker.getChildPid();
        if (childPid !== null && (!tracker.isOsExitConfirmed() || isProcessAlive(childPid))) {
          killProcessTree(childPid);
        }
        await slimSiblingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 20_000);

  it('[R78-1] ensureViteServer fails closed on preexisting same-root server with absent or blank X-Ashtide-Qa-Phaser-Mode', async () => {
    let fakeRoot: string | null = null;
    let preexistingServer: ManagedHttpServer | null = null;

    try {
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      const fakeRootResolved = resolve(fakeRoot);

      let headerMode: 'absent' | 'blank' = 'absent';
      let remainingWarming503 = 0;
      let probeCount = 0;

      preexistingServer = createManagedHttpServer((_req, res) => {
        probeCount += 1;
        if (remainingWarming503 > 0) {
          remainingWarming503 -= 1;
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          return;
        }
        const headers: Record<string, string> = {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          [QA_ROOT_HEADER]: fakeRootResolved,
          [QA_INSTANCE_HEADER]: `qa-preexisting-${headerMode}`,
          ...(headerMode === 'blank' ? { [QA_PHASER_MODE_HEADER]: '   ' } : {}),
        };
        res.writeHead(200, headers);
        res.end(VALID_ASHTIDE_HTML);
      });

      const boundPort = await preexistingServer.listen(0);

      // 1. Absent X-Ashtide-Qa-Phaser-Mode must fail closed with X-Ashtide-Qa-Phaser-Mode=none
      headerMode = 'absent';
      probeCount = 0;
      await expect(ensureViteServer(fakeRoot, boundPort)).rejects.toThrow(
        /incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=none/,
      );
      expect(probeCount).toBe(1);
      expect(readChildPidMarker(fakeRoot)).toBeNull();

      // 2. Blank ('   ') X-Ashtide-Qa-Phaser-Mode must fail closed with X-Ashtide-Qa-Phaser-Mode=none
      headerMode = 'blank';
      probeCount = 0;
      await expect(ensureViteServer(fakeRoot, boundPort)).rejects.toThrow(
        /incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=none/,
      );
      expect(probeCount).toBe(1);
      expect(readChildPidMarker(fakeRoot)).toBeNull();

      // 3. Preexisting warming 503 -> 200 with absent X-Ashtide-Qa-Phaser-Mode fails fast on first 200
      headerMode = 'absent';
      remainingWarming503 = 1;
      probeCount = 0;
      await expect(ensureViteServer(fakeRoot, boundPort)).rejects.toThrow(
        /incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=none/,
      );
      expect(probeCount).toBe(2);
      expect(readChildPidMarker(fakeRoot)).toBeNull();
    } finally {
      await preexistingServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R78-1] ensureViteServer live-poll fails fast on first incompatible Ashtide 200 (full-mode, absent-header, and self-owned) and cleans up child', async () => {
    const livePollExternalCases: readonly {
      readonly label: string;
      readonly phaserHeader: string | null;
      readonly expectedModeInError: string;
    }[] = [
      { label: 'full-mode', phaserHeader: 'full', expectedModeInError: 'full' },
      { label: 'absent-header', phaserHeader: null, expectedModeInError: 'none' },
    ];

    for (const testCase of livePollExternalCases) {
      let incompatibleServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let fakeRootResolved = '';
        let probeCount = 0;
        let tcpConnectionCount = 0;
        incompatibleServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          const headers: Record<string, string> = {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            [QA_ROOT_HEADER]: fakeRootResolved,
            [QA_INSTANCE_HEADER]: `qa-live-incompatible-${testCase.label}`,
            ...(testCase.phaserHeader !== null
              ? { [QA_PHASER_MODE_HEADER]: testCase.phaserHeader }
              : {}),
          };
          res.writeHead(200, headers);
          res.end(VALID_ASHTIDE_HTML);
        });
        (incompatibleServer.server as HttpServerWithConnectionEvents).on?.('connection', () => {
          tcpConnectionCount += 1;
        });

        const incompatiblePort = await incompatibleServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            `process.stdout.write('  Local:   http://127.0.0.1:${incompatiblePort}/\\n');`,
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(8_000));
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        expect(resolvedHandle).toBeNull();
        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toMatch(
          new RegExp(
            `incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=${testCase.expectedModeInError}`,
          ),
        );
        expect(probeCount).toBe(1);

        childPid = readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        expect(childPid!).toBeGreaterThan(0);
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
        expect(tcpConnectionCount).toBe(1);
        expect(await isPortListening(incompatiblePort, '127.0.0.1', 400)).toBe(true);
      } finally {
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await incompatibleServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }

    // Self-owned incompatible server (probe.instanceId === instanceId with X-Ashtide-Qa-Phaser-Mode: full):
    // fails fast on probe #1, kills spawned child, and awaits waitForPortClosed (proven via
    // attachPostKillPortCloseObserver closing only after child death and >=2 real waitForPortClosed probes).
    {
      let fakeOwnServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let fakeRootResolved = '';
        let capturedInstanceId = '';
        let probeCount = 0;
        let portCloseObserver: PostKillPortCloseObserver | null = null;

        fakeOwnServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Embedder-Policy': 'require-corp',
            [QA_ROOT_HEADER]: fakeRootResolved,
            [QA_INSTANCE_HEADER]: capturedInstanceId,
            [QA_PHASER_MODE_HEADER]: 'full',
          });
          res.end(VALID_ASHTIDE_HTML);
          portCloseObserver?.markOwnershipResponseSent();
        });
        portCloseObserver = attachPostKillPortCloseObserver({
          server: fakeOwnServer,
          closeOnProbe: true,
          getChildPid: () => childPid,
        });

        const boundPort = await fakeOwnServer.listen(0);

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          capturedInstanceId = parsed.searchParams.get('instance') ?? '';
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          res.writeHead(200, { Connection: 'close' });
          res.end('registered');
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
            `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => {",
            `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
            '  });',
            "}).on('error', () => {});",
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(8_000));
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        expect(resolvedHandle).toBeNull();
        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toMatch(
          /incompatible Ashtide server.*X-Ashtide-Qa-Phaser-Mode=full/,
        );
        expect(capturedInstanceId.length).toBeGreaterThan(0);
        expect(probeCount).toBe(1);
        // Server closes strictly inside waitForPortClosed's >=2nd TCP probe AFTER child death,
        // eliminating any premature-timer false green under slow Windows taskkill.
        expect(portCloseObserver.getProbeCount()).toBeGreaterThanOrEqual(2);
        expect(portCloseObserver.wasClosedAfterWaitProbe()).toBe(true);
        expect(await isPortListening(boundPort, '127.0.0.1', 400)).toBe(false);

        expect(childPid).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
      } finally {
        await fakeOwnServer?.close();
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        if (!childConfirmedDead && childPid !== null) {
          killProcessTree(childPid);
        }
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 25_000);

  it('[R81-7] ensureViteServer live-poll fails fast on first foreign non-Ashtide HTTP response (200 other app, 404, 500) and cleans up child', async () => {
    const foreignCases: readonly {
      readonly label: string;
      readonly status: number;
      readonly contentType: string;
      readonly body: string;
    }[] = [
      {
        label: 'foreign-200-html',
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: FOREIGN_APP_HTML,
      },
      {
        label: 'foreign-404',
        status: 404,
        contentType: 'text/plain; charset=utf-8',
        body: 'Not Found',
      },
      {
        label: 'foreign-500',
        status: 500,
        contentType: 'text/plain; charset=utf-8',
        body: 'Internal Server Error',
      },
    ];

    for (const testCase of foreignCases) {
      await withRetryableFreePort(async (targetPort) => {
        let foreignServer: ManagedHttpServer | null = null;
        let coordServer: ManagedHttpServer | null = null;
        let fakeRoot: string | null = null;
        let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
        let serverBindError: unknown = null;
        let foreignServerBound = false;
        let childPid: number | null = null;
        let childConfirmedDead = false;

        try {
          let probeCount = 0;
          let tcpConnectionCount = 0;

          foreignServer = createManagedHttpServer((_req, res) => {
            probeCount += 1;
            res.writeHead(testCase.status, {
              Connection: 'close',
              'Content-Type': testCase.contentType,
            });
            res.end(testCase.body);
          });
          (foreignServer.server as HttpServerWithConnectionEvents).on?.('connection', () => {
            tcpConnectionCount += 1;
          });

          coordServer = createManagedHttpServer((req, res) => {
            const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
            const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
            if (Number.isInteger(parsedPid) && parsedPid > 0) {
              childPid = parsedPid;
            }
            void foreignServer!
              .listen(targetPort)
              .then(() => {
                foreignServerBound = true;
                res.writeHead(200, { Connection: 'close' });
                res.end('bound');
              })
              .catch((err: unknown) => {
                serverBindError = err;
                res.writeHead(500, { Connection: 'close' });
                res.end(String(err));
              });
          });

          const coordPort = await coordServer.listen(0);
          fakeRoot = createFakeViteProjectRoot(
            [
              "const fs = require('node:fs');",
              "const http = require('node:http');",
              "const path = require('node:path');",
              `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
              `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
              '  res.resume();',
              '  if (res.statusCode !== 200) {',
              '    process.exit(1);',
              '  }',
              "}).on('error', () => process.exit(1));",
              'setTimeout(() => {}, 30000);',
            ].join('\n'),
          );

          const startedAt = Date.now();
          let caughtError: Error | null = null;
          try {
            resolvedHandle = await ensureViteServer(
              fakeRoot,
              targetPort,
              AbortSignal.timeout(8_000),
            );
          } catch (err) {
            if (
              (serverBindError !== null && isAddrInUseError(serverBindError)) ||
              (!foreignServerBound && isTransientPortStealError(err, targetPort))
            ) {
              throw serverBindError ?? err;
            }
            caughtError = err instanceof Error ? err : new Error(String(err));
          }
          const elapsedMs = Date.now() - startedAt;

          expect(foreignServerBound, testCase.label).toBe(true);
          expect(resolvedHandle, testCase.label).toBeNull();
          expect(caughtError, testCase.label).not.toBeNull();
          expect(caughtError!.message, testCase.label).toContain('not serving Ashtide');
          expect(caughtError!.message, testCase.label).toContain(`HTTP status ${testCase.status}`);
          expect(probeCount, testCase.label).toBe(1);
          expect(tcpConnectionCount, testCase.label).toBe(1);
          expect(elapsedMs, testCase.label).toBeLessThan(8_000);

          childPid = childPid ?? readChildPidMarker(fakeRoot);
          expect(childPid, testCase.label).not.toBeNull();
          expect(childPid!, testCase.label).toBeGreaterThan(0);
          childConfirmedDead = await waitForProcessExit(childPid!);
          expect(childConfirmedDead, testCase.label).toBe(true);
          expect(isProcessAlive(childPid!), testCase.label).toBe(false);
          expect(await isPortListening(targetPort, '127.0.0.1', 400), testCase.label).toBe(true);
        } finally {
          if (resolvedHandle !== null) {
            await resolvedHandle.stop();
          }
          if (!childConfirmedDead) {
            if (childPid === null && fakeRoot !== null) {
              childPid = readChildPidMarker(fakeRoot);
            }
            if (childPid !== null) {
              killProcessTree(childPid);
            }
          }
          await foreignServer?.close();
          await coordServer?.close();
          if (fakeRoot !== null) {
            rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
          }
        }
      });
    }

    // Self-owned non-Ashtide server (probe.instanceId === instanceId with 200 FOREIGN_APP_HTML):
    // fails fast on probe #1, sets boundByUs = true, kills spawned child, and awaits waitForPortClosed
    // (proven via attachPostKillPortCloseObserver closing only after child death and >=2 real TCP probes).
    {
      let fakeOwnServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let capturedInstanceId = '';
        let probeCount = 0;
        let portCloseObserver: PostKillPortCloseObserver | null = null;

        fakeOwnServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/html; charset=utf-8',
            [QA_INSTANCE_HEADER]: capturedInstanceId,
          });
          res.end(FOREIGN_APP_HTML);
          portCloseObserver?.markOwnershipResponseSent();
        });
        portCloseObserver = attachPostKillPortCloseObserver({
          server: fakeOwnServer,
          closeOnProbe: true,
          getChildPid: () => childPid,
        });

        const boundPort = await fakeOwnServer.listen(0);

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          capturedInstanceId = parsed.searchParams.get('instance') ?? '';
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          res.writeHead(200, { Connection: 'close' });
          res.end('registered');
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
            `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => {",
            `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
            '  });',
            "}).on('error', () => {});",
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );

        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(8_000));
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        expect(resolvedHandle).toBeNull();
        expect(caughtError).not.toBeNull();
        expect(caughtError!.message).toContain('not serving Ashtide');
        expect(caughtError!.message).toContain('HTTP status 200');
        expect(caughtError!.message).not.toContain('incompatible Ashtide server');
        expect(capturedInstanceId.length).toBeGreaterThan(0);
        expect(probeCount).toBe(1);
        // Server closes strictly inside waitForPortClosed's >=2nd TCP probe AFTER child death,
        // eliminating any premature-timer false green under slow Windows taskkill.
        expect(portCloseObserver.getProbeCount()).toBeGreaterThanOrEqual(2);
        expect(portCloseObserver.wasClosedAfterWaitProbe()).toBe(true);
        expect(await isPortListening(boundPort, '127.0.0.1', 400)).toBe(false);

        childPid = childPid ?? readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
      } finally {
        await fakeOwnServer?.close();
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }

    // Mid-probe child exit on foreign non-Ashtide HTTP response (exited === true when probe resolves):
    // child completes the /wait-exit handshake with coordServer BEFORE printing Local:, so
    // exitBarrier.releaseChildExit and childPid are already armed when live-poll probe #1 arrives.
    // [R90-5] fetchSpy intercepts probe #1 to assert production passed init.signal (timeout guard)
    // and refreshes the in-flight AbortSignal to 5_000ms (preserving already-aborted signals) so
    // probe #1 can release the child, wait deterministically for Node's ChildProcess 'exit' + 'close'
    // events (stdio drained, bounded at 3_500ms leaving 1_500ms headroom to flush HTTP 200 + read
    // body, decoupled from production's 1_500ms live-poll timeout), then reply 200 FOREIGN_APP_HTML;
    // verifies early-exit diagnostic includes exit code, non-Ashtide HTTP status, and child stderr
    // on a single probe/TCP connection via deterministic structural assertions.
    {
      let foreignServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      let childEmitSpy: ReturnType<typeof vi.spyOn> | null = null;
      const realFetch = globalThis.fetch;
      let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;
      const exitBarrier: {
        releaseChildExit: (() => void) | null;
        resolveChildSettled: (() => void) | null;
      } = {
        releaseChildExit: null,
        resolveChildSettled: null,
      };
      const childSettled = new Promise<void>((resolveSettled) => {
        exitBarrier.resolveChildSettled = resolveSettled;
      });

      try {
        let probeCount = 0;
        let tcpConnectionCount = 0;
        let waitExitArmedFlag = false;
        let waitExitAlreadyArmedOnProbe = false;
        let sawChildExitEvent = false;
        let sawChildCloseEvent = false;
        let midProbeExitConfirmed = false;
        let interceptedMidProbeFetchCount = 0;
        let observedProbeHadSignal = false;

        const childProcessProto = getChildProcessPrototype();
        const origChildEmit = childProcessProto.emit;
        childEmitSpy = vi.spyOn(childProcessProto, 'emit').mockImplementation(function (
          this: ChildProcessRuntime,
          event: string | symbol,
          ...args: unknown[]
        ) {
          const result = origChildEmit.call(this, event, ...args);
          if (childPid !== null && this.pid === childPid) {
            if (event === 'exit') {
              sawChildExitEvent = true;
            } else if (event === 'close') {
              sawChildCloseEvent = true;
            }
            if (sawChildExitEvent && sawChildCloseEvent) {
              const markSettled = exitBarrier.resolveChildSettled;
              exitBarrier.resolveChildSettled = null;
              markSettled?.();
            }
          }
          return result;
        });

        foreignServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          waitExitAlreadyArmedOnProbe =
            waitExitArmedFlag && exitBarrier.releaseChildExit !== null && childPid !== null;
          void (async () => {
            try {
              const release = exitBarrier.releaseChildExit;
              exitBarrier.releaseChildExit = null;
              release?.();
              // [R90-5] Bound wait to 3_500ms inside the spy-refreshed 5_000ms probe timeout
              // (leaving 1_500ms headroom to flush HTTP 200 + read body) while awaiting Node's
              // ChildProcess 'exit' + 'close' events (exited===true & stderr pipe drained).
              const settled = await waitForSignalPromise(childSettled, 3_500);
              if (settled) {
                midProbeExitConfirmed = true;
              }
            } finally {
              const trackedRes = res as HttpResponseWithEvents;
              if (!trackedRes.writableEnded) {
                res.writeHead(200, {
                  Connection: 'close',
                  'Content-Type': 'text/html; charset=utf-8',
                });
                res.end(FOREIGN_APP_HTML);
              }
            }
          })();
        });
        (foreignServer.server as HttpServerWithConnectionEvents).on?.('connection', () => {
          tcpConnectionCount += 1;
        });

        const foreignPort = await foreignServer.listen(0);
        const exactOrigin = `http://127.0.0.1:${foreignPort}`;
        const originPrefix = `${exactOrigin}/`;
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
          const requestUrl = extractFetchRequestUrl(input);
          const matchesTarget =
            requestUrl !== null &&
            (requestUrl === exactOrigin || requestUrl.startsWith(originPrefix));
          if (!matchesTarget) {
            return await realFetch(input, init);
          }
          interceptedMidProbeFetchCount += 1;
          const originalSignal = init?.signal instanceof AbortSignal ? init.signal : null;
          if (originalSignal !== null) {
            observedProbeHadSignal = true;
          }
          // [R90-5] Preserve an already-aborted signal (never masking manual abort); otherwise
          // refresh the probe timeout to 5_000ms so the server's 3_500ms wait for Windows
          // ChildProcess 'exit' + 'close' teardown never races production's 1_500ms timeout.
          const fetchInit: RequestInit | undefined =
            originalSignal === null || originalSignal.aborted
              ? init
              : {
                  ...init,
                  signal: AbortSignal.timeout(5_000),
                };
          return await realFetch(input, fetchInit);
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          exitBarrier.releaseChildExit = () => {
            const trackedRes = res as HttpResponseWithEvents;
            if (!trackedRes.writableEnded) {
              res.end('exit\n');
            }
          };
          waitExitArmedFlag = true;
          res.writeHead(200, {
            Connection: 'close',
            'Content-Type': 'text/plain; charset=utf-8',
          });
          (res as HttpResponseWithEvents).write('armed\n');
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            `http.get('http://127.0.0.1:${coordPort}/wait-exit?pid=' + process.pid, (res) => {`,
            '  if (res.statusCode !== 200) {',
            '    process.exit(1);',
            '    return;',
            '  }',
            '  let announced = false;',
            "  res.on('data', () => {",
            '    if (!announced) {',
            '      announced = true;',
            `      process.stdout.write('  Local:   http://127.0.0.1:${foreignPort}/\\n');`,
            '    }',
            '  });',
            "  res.on('end', () => {",
            "    fs.writeSync(2, 'simulated-r81-7-stderr\\n');",
            '    process.exit(1);',
            '  });',
            "}).on('error', () => process.exit(1));",
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );

        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(10_000));
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }

        expect(resolvedHandle).toBeNull();
        expect(caughtError).not.toBeNull();
        expect(interceptedMidProbeFetchCount).toBe(1);
        expect(observedProbeHadSignal).toBe(true);
        expect(waitExitAlreadyArmedOnProbe).toBe(true);
        expect(midProbeExitConfirmed).toBe(true);
        expect(sawChildExitEvent).toBe(true);
        expect(sawChildCloseEvent).toBe(true);
        expect(caughtError!.message).toContain('Vite exited early with code 1');
        expect(caughtError!.message).toContain('not serving Ashtide');
        expect(caughtError!.message).toContain('HTTP status 200');
        expect(caughtError!.message).toContain('simulated-r81-7-stderr');
        expect(caughtError!.message).not.toContain('incompatible Ashtide server');
        expect(probeCount).toBe(1);
        expect(tcpConnectionCount).toBe(1);

        childPid = childPid ?? readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
        expect(await isPortListening(foreignPort, '127.0.0.1', 400)).toBe(true);
      } finally {
        fetchSpy?.mockRestore();
        childEmitSpy?.mockRestore();
        const markSettled = exitBarrier.resolveChildSettled;
        exitBarrier.resolveChildSettled = null;
        markSettled?.();
        const pendingRelease = exitBarrier.releaseChildExit;
        exitBarrier.releaseChildExit = null;
        pendingRelease?.();
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await foreignServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 25_000);

  it('[R84-1] live-poll non-200 responses carrying our X-Ashtide-Qa-Instance (500, 404) preserve ownership and wait for port close', async () => {
    const selfOwnedNon200Cases: readonly {
      readonly label: string;
      readonly status: number;
      readonly body: string;
    }[] = [
      { label: 'self-owned-500', status: 500, body: 'Internal Server Error' },
      { label: 'self-owned-404', status: 404, body: 'Not Found' },
    ];

    for (const testCase of selfOwnedNon200Cases) {
      let fakeOwnServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        let capturedInstanceId = '';
        let probeCount = 0;
        let firstProbeHitAt = 0;
        let portCloseObserver: PostKillPortCloseObserver | null = null;

        fakeOwnServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          if (firstProbeHitAt === 0) {
            firstProbeHitAt = Date.now();
          }
          res.writeHead(testCase.status, {
            Connection: 'close',
            'Content-Type': 'text/plain; charset=utf-8',
            [QA_INSTANCE_HEADER]: capturedInstanceId,
          });
          res.end(testCase.body);
          portCloseObserver?.markOwnershipResponseSent();
        });
        portCloseObserver = attachPostKillPortCloseObserver({
          server: fakeOwnServer,
          closeOnProbe: true,
          getChildPid: () => childPid,
        });

        const boundPort = await fakeOwnServer.listen(0);

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          capturedInstanceId = parsed.searchParams.get('instance') ?? '';
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          res.writeHead(200, { Connection: 'close' });
          res.end('registered');
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
            `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => {",
            `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
            '  });',
            "}).on('error', () => {});",
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(10_000));
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const rejectedAt = Date.now();
        const elapsedMs = rejectedAt - startedAt;
        const postProbeMs = Math.max(0, rejectedAt - firstProbeHitAt);

        expect(resolvedHandle, testCase.label).toBeNull();
        expect(caughtError, testCase.label).not.toBeNull();
        expect(caughtError!.message, testCase.label).toContain('not serving Ashtide');
        expect(caughtError!.message, testCase.label).toContain(`HTTP status ${testCase.status}`);
        expect(caughtError!.message, testCase.label).not.toContain('incompatible Ashtide server');
        expect(capturedInstanceId.length, testCase.label).toBeGreaterThan(0);
        expect(probeCount, testCase.label).toBe(1);
        expect(firstProbeHitAt, testCase.label).toBeGreaterThan(0);
        expect(postProbeMs, testCase.label).toBeLessThan(8_000);
        expect(elapsedMs, testCase.label).toBeLessThan(8_000);
        // Server closes strictly inside waitForPortClosed's >=2nd TCP probe AFTER child death,
        // eliminating any premature-timer false green under slow Windows taskkill.
        expect(portCloseObserver.getProbeCount(), testCase.label).toBeGreaterThanOrEqual(2);
        expect(portCloseObserver.wasClosedAfterWaitProbe(), testCase.label).toBe(true);
        expect(await isPortListening(boundPort, '127.0.0.1', 400), testCase.label).toBe(false);

        childPid = childPid ?? readChildPidMarker(fakeRoot);
        expect(childPid, testCase.label).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead, testCase.label).toBe(true);
        expect(isProcessAlive(childPid!), testCase.label).toBe(false);
      } finally {
        await fakeOwnServer?.close();
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 25_000);

  it('[R84-1] live-poll abort after non-200 (500) preserves ownership for self-owned and skips 5s port-close stall for foreign', async () => {
    const abortAfter500Cases: readonly {
      readonly label: string;
      readonly selfOwned: boolean;
      readonly abortMessage: string;
    }[] = [
      {
        label: 'abort-after-self-owned-500',
        selfOwned: true,
        abortMessage: 'r84-1 abort after self-owned 500',
      },
      {
        label: 'abort-after-foreign-500',
        selfOwned: false,
        abortMessage: 'r84-1 abort after foreign 500',
      },
    ];

    for (const testCase of abortAfter500Cases) {
      let targetServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      const realFetch = globalThis.fetch;
      let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;

      try {
        let capturedInstanceId = '';
        let probeCount = 0;
        let firstProbeHitAt = 0;
        let portCloseObserver: PostKillPortCloseObserver | null = null;
        const observedFetches: { readonly status: number; readonly instanceId: string | null }[] =
          [];
        const abortController = new AbortController();

        targetServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          if (firstProbeHitAt === 0) {
            firstProbeHitAt = Date.now();
          }
          const headers: Record<string, string> = {
            Connection: 'close',
            'Content-Type': 'text/plain; charset=utf-8',
          };
          if (testCase.selfOwned) {
            headers[QA_INSTANCE_HEADER] = capturedInstanceId;
          }
          res.writeHead(500, headers);
          res.end('Internal Server Error');
          portCloseObserver?.markOwnershipResponseSent();
        });
        portCloseObserver = attachPostKillPortCloseObserver({
          server: targetServer,
          closeOnProbe: testCase.selfOwned,
          getChildPid: () => childPid,
        });

        const boundPort = await targetServer.listen(0);
        const targetUrl = `http://127.0.0.1:${boundPort}/`;
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
          if (extractFetchRequestUrl(input) !== targetUrl) {
            return await realFetch(input, init);
          }
          const fetchInit = refreshNonAbortedProbeSignalInit(init, abortController.signal);
          try {
            const res = await realFetch(input, fetchInit);
            observedFetches.push({
              status: res.status,
              instanceId: res.headers.get(QA_INSTANCE_HEADER),
            });
            if (res.status === 500 && !abortController.signal.aborted) {
              // Deterministically abort right after fetch receives the real 500 response headers
              // so ensureViteServer enters the live-poll abort branch (probe.status === 500).
              abortController.abort(new Error(testCase.abortMessage));
            }
            return res;
          } catch (err) {
            observedFetches.push({ status: 0, instanceId: null });
            throw err;
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          capturedInstanceId = parsed.searchParams.get('instance') ?? '';
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          res.writeHead(200, { Connection: 'close' });
          res.end('registered');
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
            `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => {",
            `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
            '  });',
            "}).on('error', () => {});",
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, abortController.signal);
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const rejectedAt = Date.now();
        const elapsedMs = rejectedAt - startedAt;
        const postProbeMs = Math.max(0, rejectedAt - firstProbeHitAt);

        expect(resolvedHandle, testCase.label).toBeNull();
        expect(caughtError, testCase.label).not.toBeNull();
        expect(caughtError!.message, testCase.label).toContain(testCase.abortMessage);
        expect(capturedInstanceId.length, testCase.label).toBeGreaterThan(0);
        expect(observedFetches, testCase.label).toEqual([
          {
            status: 500,
            instanceId: testCase.selfOwned ? capturedInstanceId : null,
          },
        ]);
        // probeCount === 1 proves the live-poll abort branch resolved ownership directly
        // without falling through to stop()'s fallback ownershipProbe.
        expect(probeCount, testCase.label).toBe(1);
        expect(firstProbeHitAt, testCase.label).toBeGreaterThan(0);
        expect(postProbeMs, testCase.label).toBeLessThan(8_000);
        expect(elapsedMs, testCase.label).toBeLessThan(8_000);
        if (testCase.selfOwned) {
          expect(portCloseObserver.getProbeCount(), testCase.label).toBeGreaterThanOrEqual(2);
          expect(portCloseObserver.wasClosedAfterWaitProbe(), testCase.label).toBe(true);
          expect(await isPortListening(boundPort, '127.0.0.1', 400), testCase.label).toBe(false);
        } else {
          expect(portCloseObserver.getProbeCount(), testCase.label).toBe(0);
          expect(await isPortListening(boundPort, '127.0.0.1', 400), testCase.label).toBe(true);
        }

        childPid = childPid ?? readChildPidMarker(fakeRoot);
        expect(childPid, testCase.label).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead, testCase.label).toBe(true);
        expect(isProcessAlive(childPid!), testCase.label).toBe(false);
      } finally {
        fetchSpy?.mockRestore();
        await targetServer?.close();
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 25_000);

  it('[R84-1] fallback stop() ownership probe after live-poll 503 abort preserves ownership on self-owned non-200 (500, 503) and skips 5s port-close stall on foreign 500', async () => {
    const fallbackStopCases: readonly {
      readonly label: string;
      readonly selfOwned: boolean;
      readonly fallbackStatus: number;
      readonly fallbackBody: string;
      readonly abortMessage: string;
    }[] = [
      {
        label: 'fallback-stop-self-owned-500',
        selfOwned: true,
        fallbackStatus: 500,
        fallbackBody: 'Internal Server Error',
        abortMessage: 'r84-1 fallback stop self-owned 500 abort',
      },
      {
        label: 'fallback-stop-self-owned-503',
        selfOwned: true,
        fallbackStatus: 503,
        fallbackBody: 'Service Unavailable',
        abortMessage: 'r84-1 fallback stop self-owned 503 abort',
      },
      {
        label: 'fallback-stop-foreign-500',
        selfOwned: false,
        fallbackStatus: 500,
        fallbackBody: 'Internal Server Error',
        abortMessage: 'r84-1 fallback stop foreign 500 abort',
      },
    ];

    for (const testCase of fallbackStopCases) {
      let targetServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;
      const realFetch = globalThis.fetch;
      let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;

      try {
        let capturedInstanceId = '';
        let requestCount = 0;
        let ownershipProbeCount = 0;
        let ownershipProbeHitAt = 0;
        let portCloseObserver: PostKillPortCloseObserver | null = null;
        const observedFetches: { readonly status: number; readonly instanceId: string | null }[] =
          [];
        const abortController = new AbortController();

        targetServer = createManagedHttpServer((_req, res) => {
          requestCount += 1;
          if (requestCount === 1) {
            // Reply 503 without synchronous abort; fetchSpy aborts only after undici receives the
            // real 503 response headers so live-poll genuinely observes probe.status === 503
            // (never status === 0), leaving boundByUs = false && siblingConfirmed = false.
            res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('warming up');
            return;
          }
          ownershipProbeCount += 1;
          if (ownershipProbeHitAt === 0) {
            ownershipProbeHitAt = Date.now();
          }
          const headers: Record<string, string> = {
            Connection: 'close',
            'Content-Type': 'text/plain; charset=utf-8',
          };
          if (testCase.selfOwned) {
            headers[QA_INSTANCE_HEADER] = capturedInstanceId;
          }
          res.writeHead(testCase.fallbackStatus, headers);
          res.end(testCase.fallbackBody);
          portCloseObserver?.markOwnershipResponseSent();
        });
        portCloseObserver = attachPostKillPortCloseObserver({
          server: targetServer,
          closeOnProbe: testCase.selfOwned,
          getChildPid: () => childPid,
        });

        const boundPort = await targetServer.listen(0);
        const targetUrl = `http://127.0.0.1:${boundPort}/`;
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
          if (extractFetchRequestUrl(input) !== targetUrl) {
            return await realFetch(input, init);
          }
          const fetchInit = refreshNonAbortedProbeSignalInit(init, abortController.signal);
          try {
            const res = await realFetch(input, fetchInit);
            observedFetches.push({
              status: res.status,
              instanceId: res.headers.get(QA_INSTANCE_HEADER),
            });
            if (res.status === 503 && !abortController.signal.aborted) {
              abortController.abort(new Error(testCase.abortMessage));
            }
            return res;
          } catch (err) {
            observedFetches.push({ status: 0, instanceId: null });
            throw err;
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          capturedInstanceId = parsed.searchParams.get('instance') ?? '';
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          if (Number.isInteger(parsedPid) && parsedPid > 0) {
            childPid = parsedPid;
          }
          res.writeHead(200, { Connection: 'close' });
          res.end('registered');
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
            `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => {",
            `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
            '  });',
            "}).on('error', () => {});",
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, abortController.signal);
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const rejectedAt = Date.now();
        const elapsedMs = rejectedAt - startedAt;
        const postProbeMs = Math.max(0, rejectedAt - ownershipProbeHitAt);

        expect(resolvedHandle, testCase.label).toBeNull();
        expect(caughtError, testCase.label).not.toBeNull();
        expect(caughtError!.message, testCase.label).toContain(testCase.abortMessage);
        expect(capturedInstanceId.length, testCase.label).toBeGreaterThan(0);
        expect(observedFetches, testCase.label).toEqual([
          { status: 503, instanceId: null },
          {
            status: testCase.fallbackStatus,
            instanceId: testCase.selfOwned ? capturedInstanceId : null,
          },
        ]);
        expect(requestCount, testCase.label).toBe(2);
        expect(ownershipProbeCount, testCase.label).toBe(1);
        expect(ownershipProbeHitAt, testCase.label).toBeGreaterThan(0);
        expect(postProbeMs, testCase.label).toBeLessThan(8_000);
        expect(elapsedMs, testCase.label).toBeLessThan(8_000);
        if (testCase.selfOwned) {
          expect(portCloseObserver.getProbeCount(), testCase.label).toBeGreaterThanOrEqual(2);
          expect(portCloseObserver.wasClosedAfterWaitProbe(), testCase.label).toBe(true);
          expect(await isPortListening(boundPort, '127.0.0.1', 400), testCase.label).toBe(false);
        } else {
          expect(portCloseObserver.getProbeCount(), testCase.label).toBe(0);
          expect(await isPortListening(boundPort, '127.0.0.1', 400), testCase.label).toBe(true);
        }

        childPid = childPid ?? readChildPidMarker(fakeRoot);
        expect(childPid, testCase.label).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead, testCase.label).toBe(true);
        expect(isProcessAlive(childPid!), testCase.label).toBe(false);
      } finally {
        fetchSpy?.mockRestore();
        await targetServer?.close();
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 30_000);

  it('[R87-3] early-exit sibling recovery driven by ChildProcess exit event survives >2.5s Windows handle-release lag and drains in-flight live-poll probes without +220ms delay', async () => {
    // 1. Simulated Windows handle-retention lag: process.kill(childPid, 0) stays alive via an
    // explicit deterministic boolean latch (holdSimulatedHandleLag) until after ensureViteServer
    // resolves (bounded by a 12s safety ceiling). Driving 200 release from the synchronous
    // ChildProcess 'exit' event + saw503AfterChildExit >= 2 recovers cleanly via
    // reusePath='early-exit' while waitForProcessExit verifies real OS PID teardown once released.
    await withRetryableFreePort(async (targetPort) => {
      let siblingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let killSpy: ReturnType<typeof vi.spyOn> | null = null;
      let holdSimulatedHandleLag = true;
      const barrier: { release: (() => void) | null } = { release: null };
      const tracker = createEarlyExitChildTracker();

      try {
        let fakeRootResolved = '';
        let releaseChildSentAt = 0;
        let simulatedHandleLagHits = 0;
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let first200SentAt = 0;
        let fallbackTriggered = false;

        const origProcessKill = process.kill.bind(process);
        killSpy = vi
          .spyOn(process, 'kill')
          .mockImplementation((pid: number, signal?: string | number) => {
            const watchedPid = tracker.getChildPid();
            if (signal === 0 && watchedPid !== null && pid === watchedPid && releaseChildSentAt > 0) {
              if (holdSimulatedHandleLag && Date.now() < releaseChildSentAt + 12_000) {
                simulatedHandleLagHits += 1;
                return true;
              }
            }
            return origProcessKill(pid, signal);
          });

        siblingServer = createManagedHttpServer((_req, res) => {
          const childExited = tracker.isPostExitReady();
          if (childExited && saw503AfterChildExit >= 2) {
            if (first200SentAt === 0) {
              first200SentAt = Date.now();
            }
            res.writeHead(200, {
              Connection: 'close',
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'X-Ashtide-Qa-Root': fakeRootResolved,
              'X-Ashtide-Qa-Instance': 'qa-sibling-r87-3-handle-lag',
              [QA_PHASER_MODE_HEADER]: 'slim',
            });
            res.end(VALID_ASHTIDE_HTML);
            return;
          }
          if (childExited) {
            saw503AfterChildExit += 1;
          } else {
            saw503BeforeChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void siblingServer!
            .listen(targetPort)
            .then(
              () =>
                new Promise<void>((resolveBarrier) => {
                  if (saw503BeforeChildExit > 0) {
                    resolveBarrier();
                    return;
                  }
                  const finish = (fromFallback: boolean): void => {
                    if (fromFallback) {
                      fallbackTriggered = true;
                    }
                    if (releaseChildFallbackTimer !== null) {
                      clearTimeout(releaseChildFallbackTimer);
                      releaseChildFallbackTimer = null;
                    }
                    barrier.release = null;
                    resolveBarrier();
                  };
                  barrier.release = () => finish(false);
                  releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                }),
            )
            .then(() => {
              releaseChildSentAt = Date.now();
              tracker.startOsExitWatch(15_000);
              res.writeHead(200, { Connection: 'close' });
              res.end('bound');
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        let handle: Awaited<ReturnType<typeof ensureViteServer>>;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const resolvedAt = Date.now();
        const elapsedMs = resolvedAt - startedAt;
        const post200ResolveMs = Math.max(0, resolvedAt - first200SentAt);
        const osExitConfirmedAtResolve = tracker.isOsExitConfirmed();
        holdSimulatedHandleLag = false;

        const childConfirmedDead = await tracker.waitForOsExit();
        const childPid = tracker.getChildPid();
        killSpy.mockRestore();
        killSpy = null;

        expect(childPid).not.toBeNull();
        expect(osExitConfirmedAtResolve).toBe(false);
        expect(simulatedHandleLagHits).toBeGreaterThan(0);
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
        expect(fallbackTriggered).toBe(false);
        expect(saw503BeforeChildExit).toBeGreaterThanOrEqual(1);
        expect(saw503AfterChildExit).toBeGreaterThanOrEqual(2);
        expect(first200SentAt).toBeGreaterThan(0);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(targetPort);
        expect(handle.reusePath).toBe('early-exit');
        expect(post200ResolveMs).toBeLessThan(4_000);
        expect(elapsedMs).toBeLessThan(8_000);
        await handle.stop();
      } finally {
        holdSimulatedHandleLag = false;
        killSpy?.mockRestore();
        tracker.restore();
        if (barrier.release !== null) {
          const release = barrier.release;
          barrier.release = null;
          release();
        }
        if (releaseChildFallbackTimer !== null) {
          clearTimeout(releaseChildFallbackTimer);
        }
        const childPid = tracker.getChildPid();
        if (!tracker.isOsExitConfirmed() && childPid !== null) {
          killProcessTree(childPid);
        }
        await siblingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });

    // 2. Deterministic worst-case race: an in-flight live-poll fetch launched while exited===false
    // is held until ChildProcess 'exit' fires (exited===true & tracker.isPostExitReady()===true)
    // before hitting siblingServer. Proves saw503AfterChildExit >= 2 with zero +220ms sleep
    // drains that tail live-poll probe with 503 and deterministically recovers via early-exit.
    await withRetryableFreePort(async (targetPort) => {
      let siblingServer: ManagedHttpServer | null = null;
      let coordServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let serverBindError: unknown = null;
      let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;
      const releaseChildGate: { release: (() => void) | null } = { release: null };
      const tracker = createEarlyExitChildTracker();

      try {
        let fakeRootResolved = '';
        let siblingBound = false;
        let injectedMidFetchExit = false;
        let midFetchExitObservedBeforeRequest = false;
        let midFetchProbeResponseStatus = 0;
        let saw503AfterChildExit = 0;
        let first200SentAt = 0;

        siblingServer = createManagedHttpServer((_req, res) => {
          const childExited = tracker.isPostExitReady();
          if (childExited && saw503AfterChildExit >= 2) {
            if (first200SentAt === 0) {
              first200SentAt = Date.now();
            }
            res.writeHead(200, {
              Connection: 'close',
              'Content-Type': 'text/html; charset=utf-8',
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
              'X-Ashtide-Qa-Root': fakeRootResolved,
              'X-Ashtide-Qa-Instance': 'qa-sibling-r87-3-inflight-drain',
              [QA_PHASER_MODE_HEADER]: 'slim',
            });
            res.end(VALID_ASHTIDE_HTML);
            return;
          }
          if (childExited) {
            saw503AfterChildExit += 1;
          }
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
        });

        coordServer = createManagedHttpServer((req, res) => {
          const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
          const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
          tracker.setChildPid(parsedPid);
          void siblingServer!
            .listen(targetPort)
            .then(() => {
              siblingBound = true;
              releaseChildGate.release = () => {
                tracker.startOsExitWatch(12_000);
                res.writeHead(200, { Connection: 'close' });
                res.end('bound');
              };
            })
            .catch((err: unknown) => {
              serverBindError = err;
              res.writeHead(500, { Connection: 'close' });
              res.end(String(err));
            });
        });

        const exactOrigin = `http://127.0.0.1:${targetPort}`;
        const originPrefix = `${exactOrigin}/`;
        const realFetch = globalThis.fetch;
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
          const requestUrl = extractFetchRequestUrl(input);
          const matchesTarget =
            requestUrl !== null &&
            (requestUrl === exactOrigin || requestUrl.startsWith(originPrefix));
          if (matchesTarget && siblingBound && !injectedMidFetchExit) {
            injectedMidFetchExit = true;
            const origAbortedBeforeWait = init?.signal?.aborted === true;
            const release = releaseChildGate.release;
            releaseChildGate.release = null;
            release?.();
            const exitObserved = await tracker.waitForExitEvent(4_000);
            midFetchExitObservedBeforeRequest = exitObserved && tracker.isPostExitReady();
            // [R89-4] Refresh the probe AbortSignal only when the wait itself tripped production's
            // TimeoutError (never masking a caller-driven manual abort before or during the wait)
            // so child teardown latency + loopback HTTP never race against production's 1_500ms timeout.
            const signalReason: unknown = init?.signal?.reason;
            const isTimeoutAbort =
              typeof signalReason === 'object' &&
              signalReason !== null &&
              'name' in signalReason &&
              (signalReason as { readonly name?: unknown }).name === 'TimeoutError';
            const preserveOriginalSignal =
              origAbortedBeforeWait || (init?.signal?.aborted === true && !isTimeoutAbort);
            const fetchInit: RequestInit | undefined = preserveOriginalSignal
              ? init
              : {
                  ...init,
                  signal: AbortSignal.timeout(5_000),
                };
            const response = await realFetch(input, fetchInit);
            midFetchProbeResponseStatus = response.status;
            return response;
          }
          return await realFetch(input, init);
        });

        const coordPort = await coordServer.listen(0);
        fakeRoot = createFakeViteProjectRoot(
          [
            "const http = require('node:http');",
            `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
            '  res.resume();',
            "  res.on('end', () => process.exit(1));",
            "}).on('error', () => process.exit(1));",
          ].join('\n'),
        );
        fakeRootResolved = resolve(fakeRoot);

        const startedAt = Date.now();
        let handle: Awaited<ReturnType<typeof ensureViteServer>>;
        try {
          handle = await ensureViteServer(fakeRoot, targetPort);
        } catch (err) {
          if (
            (serverBindError !== null && isAddrInUseError(serverBindError)) ||
            isTransientPortStealError(err, targetPort)
          ) {
            throw serverBindError ?? err;
          }
          throw err;
        }
        const resolvedAt = Date.now();
        const elapsedMs = resolvedAt - startedAt;
        const post200ResolveMs = Math.max(0, resolvedAt - first200SentAt);

        const childConfirmedDead = await tracker.waitForOsExit();
        const childPid = tracker.getChildPid();

        expect(childPid).not.toBeNull();
        expect(childConfirmedDead).toBe(true);
        expect(isProcessAlive(childPid!)).toBe(false);
        expect(injectedMidFetchExit).toBe(true);
        expect(midFetchExitObservedBeforeRequest).toBe(true);
        expect(midFetchProbeResponseStatus).toBe(503);
        expect(saw503AfterChildExit).toBe(2);
        expect(first200SentAt).toBeGreaterThan(0);
        expect(handle.ownedByUs).toBe(false);
        expect(handle.pid).toBeNull();
        expect(handle.port).toBe(targetPort);
        expect(handle.reusePath).toBe('early-exit');
        expect(post200ResolveMs).toBeLessThan(4_000);
        expect(elapsedMs).toBeLessThan(8_000);
        await handle.stop();
      } finally {
        fetchSpy?.mockRestore();
        tracker.restore();
        const pendingRelease = releaseChildGate.release;
        releaseChildGate.release = null;
        pendingRelease?.();
        const childPid = tracker.getChildPid();
        if (!tracker.isOsExitConfirmed() && childPid !== null) {
          killProcessTree(childPid);
        }
        await siblingServer?.close();
        await coordServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    });
  }, 25_000);

  it('[R88-4][R90-5][R91-5] fallback stop() ownership probe enforces >= 1000ms timeout, tolerates 520ms slow self-owned 503 response, and waits for post-kill port close', async () => {
    let targetServer: ManagedHttpServer | null = null;
    let coordServer: ManagedHttpServer | null = null;
    let fakeRoot: string | null = null;
    let resolvedHandle: Awaited<ReturnType<typeof ensureViteServer>> | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;
    let fallbackDelayTimer: ReturnType<typeof setTimeout> | null = null;
    const realFetch = globalThis.fetch;
    let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;
    const abortTimeoutSpy = vi.spyOn(AbortSignal, 'timeout');

    try {
      let capturedInstanceId = '';
      let requestCount = 0;
      let ownershipProbeCount = 0;
      let ownershipProbeHitAt = 0;
      let targetFetchCount = 0;
      let fallbackOwnershipProbeTimeoutMs: number | null = null;
      let slowFallbackReplySent = false;
      let slowFallbackClosedBeforeReply = false;
      let portCloseObserver: PostKillPortCloseObserver | null = null;
      const observedFetches: { readonly status: number; readonly instanceId: string | null }[] = [];
      const abortController = new AbortController();

      targetServer = createManagedHttpServer((_req, res) => {
        requestCount += 1;
        if (requestCount === 1) {
          // Reply 503 without synchronous abort; fetchSpy aborts right after receiving headers
          // so live-poll observes status=503 (boundByUs=false && siblingConfirmed=false), forcing
          // stop() to run the fallback ownershipProbe.
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          return;
        }
        ownershipProbeCount += 1;
        if (ownershipProbeHitAt === 0) {
          ownershipProbeHitAt = Date.now();
        }
        const trackedRes = res as HttpResponseWithEvents;
        let closed = false;
        trackedRes.once('close', () => {
          closed = true;
          if (fallbackDelayTimer !== null) {
            clearTimeout(fallbackDelayTimer);
            fallbackDelayTimer = null;
          }
          if (!trackedRes.writableEnded) {
            slowFallbackClosedBeforeReply = true;
          }
        });
        if (fallbackDelayTimer !== null) {
          clearTimeout(fallbackDelayTimer);
        }
        // [R90-5][R91-5] Simulate 520ms Windows loopback jitter on a self-owned 503 carrying our
        // exact QA instance header; fetchSpy captures production's exact AbortSignal.timeout(ms)
        // (>= 1_000ms deterministic spy gate) and then refreshes the in-flight signal to 5_000ms
        // so Windows scheduling headroom expands from 480ms to 4_480ms.
        fallbackDelayTimer = setTimeout(() => {
          fallbackDelayTimer = null;
          if (closed || trackedRes.writableEnded) {
            return;
          }
          slowFallbackReplySent = true;
          res.writeHead(503, {
            Connection: 'close',
            'Content-Type': 'text/plain; charset=utf-8',
            [QA_INSTANCE_HEADER]: capturedInstanceId,
          });
          res.end('Service Unavailable');
          portCloseObserver?.markOwnershipResponseSent();
        }, 520);
      });
      portCloseObserver = attachPostKillPortCloseObserver({
        server: targetServer,
        closeOnProbe: true,
        getChildPid: () => childPid,
      });

      const boundPort = await targetServer.listen(0);
      const targetUrl = `http://127.0.0.1:${boundPort}/`;
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        if (extractFetchRequestUrl(input) !== targetUrl) {
          return await realFetch(input, init);
        }
        targetFetchCount += 1;
        if (targetFetchCount === 2) {
          const fallbackSignal = init?.signal instanceof AbortSignal ? init.signal : null;
          fallbackOwnershipProbeTimeoutMs =
            fallbackSignal !== null
              ? findTimeoutMsForAbortSignal(
                  abortTimeoutSpy.mock.calls,
                  abortTimeoutSpy.mock.results,
                  fallbackSignal,
                )
              : null;
        }
        // [R91-5][R94-3] Refresh non-aborted probe signals on both Probe #1 (live-poll 503) and
        // Probe #2 (fallback ownership probe, AFTER capturing production's exact
        // AbortSignal.timeout(ms) >= 1_000 above) so Windows scheduling jitter cannot cause
        // spurious status=0 aborts on either loopback request.
        const fetchInit = refreshNonAbortedProbeSignalInit(init, abortController.signal);
        try {
          const res = await realFetch(input, fetchInit);
          observedFetches.push({
            status: res.status,
            instanceId: res.headers.get(QA_INSTANCE_HEADER),
          });
          if (res.status === 503 && !abortController.signal.aborted) {
            abortController.abort(new Error('r88-4 slow fallback 503 abort'));
          }
          return res;
        } catch (err) {
          observedFetches.push({ status: 0, instanceId: null });
          throw err;
        }
      });

      coordServer = createManagedHttpServer((req, res) => {
        const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
        capturedInstanceId = parsed.searchParams.get('instance') ?? '';
        const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
        if (Number.isInteger(parsedPid) && parsedPid > 0) {
          childPid = parsedPid;
        }
        res.writeHead(200, { Connection: 'close' });
        res.end('registered');
      });

      const coordPort = await coordServer.listen(0);
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const http = require('node:http');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
          `http.get('http://127.0.0.1:${coordPort}/register?instance=' + inst + '&pid=' + process.pid, (res) => {`,
          '  res.resume();',
          "  res.on('end', () => {",
          `    process.stdout.write('  Local:   http://127.0.0.1:${boundPort}/\\n');`,
          '  });',
          "}).on('error', () => {});",
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
      );

      const startedAt = Date.now();
      let caughtError: Error | null = null;
      try {
        resolvedHandle = await ensureViteServer(fakeRoot, 0, abortController.signal);
      } catch (err) {
        caughtError = err instanceof Error ? err : new Error(String(err));
      }
      const rejectedAt = Date.now();
      const elapsedMs = rejectedAt - startedAt;
      const postProbeMs = Math.max(0, rejectedAt - ownershipProbeHitAt);

      expect(resolvedHandle).toBeNull();
      expect(caughtError).not.toBeNull();
      expect(caughtError!.message).toContain('r88-4 slow fallback 503 abort');
      expect(capturedInstanceId.length).toBeGreaterThan(0);
      expect(requestCount).toBe(2);
      expect(ownershipProbeCount).toBe(1);
      expect(ownershipProbeHitAt).toBeGreaterThan(0);
      expect(fallbackOwnershipProbeTimeoutMs).not.toBeNull();
      expect(fallbackOwnershipProbeTimeoutMs!).toBeGreaterThanOrEqual(1_000);
      expect(observedFetches).toEqual([
        { status: 503, instanceId: null },
        { status: 503, instanceId: capturedInstanceId },
      ]);
      expect(slowFallbackClosedBeforeReply).toBe(false);
      expect(slowFallbackReplySent).toBe(true);
      expect(postProbeMs).toBeLessThan(8_000);
      expect(elapsedMs).toBeLessThan(8_000);
      expect(portCloseObserver.getProbeCount()).toBeGreaterThanOrEqual(2);
      expect(portCloseObserver.wasClosedAfterWaitProbe()).toBe(true);
      expect(await isPortListening(boundPort, '127.0.0.1', 400)).toBe(false);

      childPid = childPid ?? readChildPidMarker(fakeRoot);
      expect(childPid).not.toBeNull();
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);
      expect(isProcessAlive(childPid!)).toBe(false);
    } finally {
      if (fallbackDelayTimer !== null) {
        clearTimeout(fallbackDelayTimer);
        fallbackDelayTimer = null;
      }
      fetchSpy?.mockRestore();
      abortTimeoutSpy.mockRestore();
      await targetServer?.close();
      if (resolvedHandle !== null) {
        await resolvedHandle.stop();
      }
      if (!childConfirmedDead) {
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await coordServer?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 25_000);

  it('[R89-1] computePhaserSlimFingerprint and createViteQaConfig invalidate Vite optimizeDeps configHash and X-Ashtide-Qa-Slim-Hash on phaser-slim or vite.config.ts byte changes', async () => {
    expect(QA_SLIM_HASH_HEADER).toBe('X-Ashtide-Qa-Slim-Hash');

    const projectRoot = resolve(getProjectRoot());
    const qaConfigFile = resolve(projectRoot, 'tools/playtest/vite-qa.config.ts');
    const restoreEnv = snapshotAndClearEnvKeys([
      'ASHTIDE_PHASER_MODE',
      'ASHTIDE_BASE',
      'ASHTIDE_QA_PORT',
      'ASHTIDE_QA_ROOT',
      'ASHTIDE_QA_INSTANCE',
    ]);

    const tempRoot = mkdtempSync(join(tmpdir(), 'ashtide-r89-1-slim-fp-'));
    const sharedCacheDir = join(tempRoot, '.vite-shared-cache');
    const emptyRoot = join(tempRoot, 'empty-root');
    const nonExistentRoot = join(tempRoot, 'does-not-exist');
    const workRoot = join(tempRoot, 'work-root');

    const extractOptimizeDepsPluginNames = (resolved: unknown): readonly string[] => {
      if (typeof resolved !== 'object' || resolved === null || !('environments' in resolved)) {
        return [];
      }
      const envs = (resolved as { readonly environments?: unknown }).environments;
      if (typeof envs !== 'object' || envs === null || !('client' in envs)) {
        return [];
      }
      const clientEnv = (envs as { readonly client?: unknown }).client;
      if (
        typeof clientEnv !== 'object' ||
        clientEnv === null ||
        !('optimizeDepsPluginNames' in clientEnv)
      ) {
        return [];
      }
      const names = (clientEnv as { readonly optimizeDepsPluginNames?: unknown })
        .optimizeDepsPluginNames;
      return Array.isArray(names)
        ? names.filter((n): n is string => typeof n === 'string')
        : [];
    };

    try {
      mkdirSync(emptyRoot, { recursive: true });
      mkdirSync(join(workRoot, 'tools', 'release'), { recursive: true });

      // 1. Real project root produces deterministic 16-hex slim fingerprint and 'full' in full mode
      const projectFp1 = computePhaserSlimFingerprint(projectRoot, 'slim');
      const projectFp2 = computePhaserSlimFingerprint(projectRoot, 'slim');
      expect(projectFp1).toMatch(/^[0-9a-f]{16}$/);
      expect(projectFp2).toBe(projectFp1);
      expect(computePhaserSlimFingerprint(projectRoot, 'full')).toBe('full');

      const projectSlimCfg = createViteQaConfig('16786', projectRoot);
      const expectedProjectMarker = `ashtide-qa-slim-fingerprint:${projectFp1}`;
      expect(projectSlimCfg.server.headers[QA_SLIM_HASH_HEADER]).toBe(projectFp1);
      expect(projectSlimCfg.preview.headers[QA_SLIM_HASH_HEADER]).toBe(projectFp1);
      expect(
        extractVitePluginNames(projectSlimCfg.optimizeDeps?.rolldownOptions?.plugins),
      ).toEqual(['ashtide-phaser-slim-internals', expectedProjectMarker]);
      expect(extractVitePluginNames(projectSlimCfg.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
        'ashtide-phaser-slim-internals',
        expectedProjectMarker,
      ]);

      process.env['ASHTIDE_PHASER_MODE'] = 'full';
      const projectFullCfg = createViteQaConfig('16786', projectRoot);
      expect(projectFullCfg.server.headers[QA_SLIM_HASH_HEADER]).toBe('full');
      expect(projectFullCfg.preview.headers[QA_SLIM_HASH_HEADER]).toBe('full');
      expect(projectFullCfg.optimizeDeps).toBeUndefined();
      expect(extractVitePluginNames(projectFullCfg.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
      ]);
      delete process.env['ASHTIDE_PHASER_MODE'];

      // 2. Missing / empty / NUL-byte roots degrade gracefully to 'missing' without throwing
      expect(computePhaserSlimFingerprint(emptyRoot, 'slim')).toBe('missing');
      expect(computePhaserSlimFingerprint(nonExistentRoot, 'slim')).toBe('missing');
      expect(computePhaserSlimFingerprint(join(tempRoot, 'bad\0root'), 'slim')).toBe('missing');
      expect(computePhaserSlimFingerprint(emptyRoot, 'full')).toBe('full');

      // 3. Temp workspace sharing a single cacheDir: mutating tools/release/phaser-slim-test.cjs
      //    or vite.config.ts MUST rotate fingerprint, headers, and Vite resolveConfig plugin names
      const tempViteConfigPath = join(workRoot, 'vite.config.ts');
      const tempSlimTestPath = join(workRoot, 'tools', 'release', 'phaser-slim-test.cjs');
      writeFileSync(tempViteConfigPath, 'export const slimMapVersion = 1;\n', 'utf8');
      writeFileSync(tempSlimTestPath, 'module.exports = { rev: 1 };\n', 'utf8');

      const fp1 = computePhaserSlimFingerprint(workRoot, 'slim');
      expect(fp1).toMatch(/^[0-9a-f]{16}$/);
      const marker1 = `ashtide-qa-slim-fingerprint:${fp1}`;

      const cfg1 = createViteQaConfig('0', workRoot);
      expect(cfg1.server.headers[QA_SLIM_HASH_HEADER]).toBe(fp1);
      expect(cfg1.preview.headers[QA_SLIM_HASH_HEADER]).toBe(fp1);
      expect(extractVitePluginNames(cfg1.optimizeDeps?.rolldownOptions?.plugins)).toEqual([
        'ashtide-phaser-slim-internals',
        marker1,
      ]);
      expect(extractVitePluginNames(cfg1.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
        'ashtide-phaser-slim-internals',
        marker1,
      ]);

      const resolved1 = await resolveConfig(
        { ...cfg1, configFile: false, cacheDir: sharedCacheDir },
        'serve',
      );
      expect(extractVitePluginNames(resolved1.plugins)).toContain(marker1);
      expect(extractVitePluginNames(resolved1.optimizeDeps?.rolldownOptions?.plugins)).toContain(
        marker1,
      );
      expect(extractOptimizeDepsPluginNames(resolved1)).toContain(marker1);

      // Unrelated file in tools/release/ must NOT perturb slim fingerprint
      writeFileSync(join(workRoot, 'tools', 'release', 'unrelated-note.txt'), 'ignored\n', 'utf8');
      expect(computePhaserSlimFingerprint(workRoot, 'slim')).toBe(fp1);

      // Modify 1 byte in tools/release/phaser-slim-test.cjs -> fingerprint & Vite resolved plugin names MUST change
      writeFileSync(tempSlimTestPath, 'module.exports = { rev: 2 };\n', 'utf8');
      const fp2 = computePhaserSlimFingerprint(workRoot, 'slim');
      expect(fp2).toMatch(/^[0-9a-f]{16}$/);
      expect(fp2).not.toBe(fp1);
      const marker2 = `ashtide-qa-slim-fingerprint:${fp2}`;

      const cfg2 = createViteQaConfig('0', workRoot);
      expect(cfg2.server.headers[QA_SLIM_HASH_HEADER]).toBe(fp2);
      expect(cfg2.preview.headers[QA_SLIM_HASH_HEADER]).toBe(fp2);
      expect(extractVitePluginNames(cfg2.optimizeDeps?.rolldownOptions?.plugins)).toEqual([
        'ashtide-phaser-slim-internals',
        marker2,
      ]);
      expect(extractVitePluginNames(cfg2.plugins)).toEqual([
        'ashtide-build-meta',
        'ashtide-html-inline-minify',
        'ashtide-phaser-slim-internals',
        marker2,
      ]);

      const resolved2 = await resolveConfig(
        { ...cfg2, configFile: false, cacheDir: sharedCacheDir },
        'serve',
      );
      expect(extractVitePluginNames(resolved2.plugins)).toContain(marker2);
      expect(extractVitePluginNames(resolved2.plugins)).not.toContain(marker1);
      expect(extractVitePluginNames(resolved2.optimizeDeps?.rolldownOptions?.plugins)).toContain(
        marker2,
      );
      expect(
        extractVitePluginNames(resolved2.optimizeDeps?.rolldownOptions?.plugins),
      ).not.toContain(marker1);
      expect(extractOptimizeDepsPluginNames(resolved2)).toContain(marker2);
      expect(extractOptimizeDepsPluginNames(resolved2)).not.toContain(marker1);

      // Modify vite.config.ts bytes -> fingerprint MUST change again
      writeFileSync(tempViteConfigPath, 'export const slimMapVersion = 2;\n', 'utf8');
      const fp3 = computePhaserSlimFingerprint(workRoot, 'slim');
      expect(fp3).toMatch(/^[0-9a-f]{16}$/);
      expect(fp3).not.toBe(fp2);
      expect(fp3).not.toBe(fp1);

      // Add a new tools/release/phaser-slim-*.cjs file -> fingerprint MUST change again
      writeFileSync(
        join(workRoot, 'tools', 'release', 'phaser-slim-extra.cjs'),
        'module.exports = {};\n',
        'utf8',
      );
      const fp4 = computePhaserSlimFingerprint(workRoot, 'slim');
      expect(fp4).toMatch(/^[0-9a-f]{16}$/);
      expect(fp4).not.toBe(fp3);

      // Real Vite resolveConfig loading tools/playtest/vite-qa.config.ts with ASHTIDE_QA_ROOT=workRoot
      process.env['ASHTIDE_QA_ROOT'] = workRoot;
      const marker4 = `ashtide-qa-slim-fingerprint:${fp4}`;
      const resolvedFromFile = await resolveConfig({ configFile: qaConfigFile }, 'serve');
      expect(extractVitePluginNames(resolvedFromFile.plugins)).toContain(marker4);
      expect(
        extractVitePluginNames(resolvedFromFile.optimizeDeps?.rolldownOptions?.plugins),
      ).toContain(marker4);
      expect(extractOptimizeDepsPluginNames(resolvedFromFile)).toContain(marker4);
      expect(resolvedFromFile.server.headers?.[QA_SLIM_HASH_HEADER]).toBe(fp4);
    } finally {
      restoreEnv();
      rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  }, 45_000);

  it('[R89-1][R91-1] probeAshtideHttp parses X-Ashtide-Qa-Slim-Hash across absent, blank, slim, full, normalized, and non-2xx responses', async () => {
    const projectRoot = resolve(getProjectRoot());
    const expectedProjectSlimHash = computePhaserSlimFingerprint(projectRoot, 'slim');
    expect(expectedProjectSlimHash).toMatch(/^[0-9a-f]{16}$/);

    const restoreEnv = snapshotAndClearEnvKeys(['ASHTIDE_PHASER_MODE', 'ASHTIDE_QA_INSTANCE']);
    let slimQaHeaders: Readonly<Record<string, string>>;
    let fullQaHeaders: Readonly<Record<string, string>>;
    try {
      slimQaHeaders = createViteQaConfig('0', projectRoot).server.headers;
      process.env['ASHTIDE_PHASER_MODE'] = 'full';
      fullQaHeaders = createViteQaConfig('0', projectRoot).server.headers;
    } finally {
      restoreEnv();
    }

    let currentStatus = 200;
    let currentHeaders: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      [QA_ROOT_HEADER]: projectRoot,
      [QA_PHASER_MODE_HEADER]: 'slim',
    };
    const probeServer = createManagedHttpServer((_req, res) => {
      res.writeHead(currentStatus, { Connection: 'close', ...currentHeaders });
      res.end(VALID_ASHTIDE_HTML);
    });

    try {
      const probePort = await probeServer.listen(0);
      const probeBaseUrl = `http://127.0.0.1:${probePort}`;

      const absentProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(absentProbe.ok).toBe(true);
      expect(absentProbe.slimHash).toBeNull();

      currentHeaders = { ...currentHeaders, [QA_SLIM_HASH_HEADER]: '   ' };
      const blankProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(blankProbe.ok).toBe(true);
      expect(blankProbe.slimHash).toBeNull();

      currentHeaders = { 'Content-Type': 'text/html; charset=utf-8', ...slimQaHeaders };
      const slimProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(slimProbe.ok).toBe(true);
      expect(slimProbe.slimHash).toBe(expectedProjectSlimHash);

      currentHeaders = { 'Content-Type': 'text/html; charset=utf-8', ...fullQaHeaders };
      const fullProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(fullProbe.ok).toBe(true);
      expect(fullProbe.slimHash).toBe('full');

      currentHeaders = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        [QA_ROOT_HEADER]: projectRoot,
        [QA_PHASER_MODE_HEADER]: 'slim',
        [QA_SLIM_HASH_HEADER]: '  AbCdEf0123456789  ',
      };
      const normalizedProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(normalizedProbe.ok).toBe(true);
      expect(normalizedProbe.slimHash).toBe('abcdef0123456789');

      currentStatus = 503;
      const errProbe = await probeAshtideHttp(probeBaseUrl, 2_000, projectRoot);
      expect(errProbe.ok).toBe(false);
      expect(errProbe.slimHash).toBeNull();
    } finally {
      await probeServer.close();
    }
  }, 15_000);

  it('[R89-1][R91-1] ensureViteServer preexisting path enforces fail-closed slimHash matching while keeping minimal missing-slim roots headerless-compatible', async () => {
    const markerAndExitScript = [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
      'process.exit(1);',
    ].join('\n');

    // 1. Real slim workspace: reject stale, missing, and blank slimHash fast when expectedSlimHash !== 'missing';
    //    accept matching slimHash; reject after on-disk slim edit
    let preexistingFakeRoot: string | null = null;
    let preexistingServer: ManagedHttpServer | null = null;
    let matchedHandle: ViteServerHandle | null = null;
    try {
      const workspace = createSlimWorkspaceFakeRoot(
        markerAndExitScript,
        'module.exports = { rev: 1 };\n',
      );
      preexistingFakeRoot = workspace.fakeRoot;
      const { fakeRootResolved, slimFilePath, expectedSlimHash: initialSlimHash } = workspace;
      expect(initialSlimHash).toMatch(/^[0-9a-f]{16}$/);

      let advertisedSlimHash: string | null = '0000000000000000';
      let remainingWarming503 = 0;
      let probeCount = 0;

      preexistingServer = createManagedHttpServer((_req, res) => {
        probeCount += 1;
        if (remainingWarming503 > 0) {
          remainingWarming503 -= 1;
          res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('warming up');
          return;
        }
        res.writeHead(
          200,
          buildSlimQaResponseHeaders({
            qaRoot: fakeRootResolved,
            instanceId: 'qa-preexisting-r89-1',
            slimHash: advertisedSlimHash,
          }),
        );
        res.end(VALID_ASHTIDE_HTML);
      });
      const preexistingPort = await preexistingServer.listen(0);

      // Stale slimHash rejected fast without spawning child
      probeCount = 0;
      await expect(ensureViteServer(preexistingFakeRoot, preexistingPort)).rejects.toThrow(
        new RegExp(
          `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=0000000000000000.*expectedSlimHash=${initialSlimHash}`,
        ),
      );
      expect(probeCount).toBe(1);
      expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();

      // Preexisting warming 503 -> 200 with stale slimHash rejected fast on first 200
      remainingWarming503 = 1;
      probeCount = 0;
      await expect(ensureViteServer(preexistingFakeRoot, preexistingPort)).rejects.toThrow(
        new RegExp(
          `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=0000000000000000.*expectedSlimHash=${initialSlimHash}`,
        ),
      );
      expect(probeCount).toBe(2);
      expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();

      // Matching slimHash accepted via reusePath='preexisting'
      advertisedSlimHash = initialSlimHash;
      matchedHandle = await ensureViteServer(preexistingFakeRoot, preexistingPort);
      expect(matchedHandle.ownedByUs).toBe(false);
      expect(matchedHandle.pid).toBeNull();
      expect(matchedHandle.reusePath).toBe('preexisting');
      expect(matchedHandle.slimHash).toBe(initialSlimHash);
      await matchedHandle.stop();
      matchedHandle = null;

      // [R91-1] Real slim workspace (expectedSlimHash !== 'missing') MUST fail-closed on absent or blank header
      for (const badHeaderValue of [null, '   '] as const) {
        advertisedSlimHash = badHeaderValue;
        probeCount = 0;
        await expect(ensureViteServer(preexistingFakeRoot, preexistingPort)).rejects.toThrow(
          new RegExp(
            `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=none.*expectedSlimHash=${initialSlimHash}`,
          ),
        );
        expect(probeCount).toBe(1);
        expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();
      }

      // After modifying phaser-slim-test.cjs on disk, server advertising initialSlimHash is now stale and rejected
      advertisedSlimHash = initialSlimHash;
      writeFileSync(slimFilePath, 'module.exports = { rev: 2 };\n', 'utf8');
      const rotatedSlimHash = computePhaserSlimFingerprint(fakeRootResolved, 'slim');
      expect(rotatedSlimHash).not.toBe(initialSlimHash);
      probeCount = 0;
      await expect(ensureViteServer(preexistingFakeRoot, preexistingPort)).rejects.toThrow(
        new RegExp(
          `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=${initialSlimHash}.*expectedSlimHash=${rotatedSlimHash}`,
        ),
      );
      expect(probeCount).toBe(1);
      expect(readChildPidMarker(preexistingFakeRoot)).toBeNull();
    } finally {
      if (matchedHandle !== null) {
        await matchedHandle.stop();
        matchedHandle = null;
      }
      await preexistingServer?.close();
      if (preexistingFakeRoot !== null) {
        rmSync(preexistingFakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }

    // 2. [R91-1] Minimal fakeRoot without build inputs (expectedSlimHash === 'missing')
    //    remains compatible with headerless legacy mock servers while still rejecting mismatched explicit hashes
    let minimalFakeRoot: string | null = null;
    let minimalServer: ManagedHttpServer | null = null;
    let minimalHandle: ViteServerHandle | null = null;
    try {
      minimalFakeRoot = createFakeViteProjectRoot(markerAndExitScript);
      const minimalRootResolved = resolve(minimalFakeRoot);
      expect(computePhaserSlimFingerprint(minimalRootResolved, 'slim')).toBe('missing');

      let minimalAdvertisedSlimHash: string | null = null;
      minimalServer = createManagedHttpServer((_req, res) => {
        res.writeHead(
          200,
          buildSlimQaResponseHeaders({
            qaRoot: minimalRootResolved,
            instanceId: 'qa-minimal-r91-1',
            slimHash: minimalAdvertisedSlimHash,
          }),
        );
        res.end(VALID_ASHTIDE_HTML);
      });
      const minimalPort = await minimalServer.listen(0);

      minimalHandle = await ensureViteServer(minimalFakeRoot, minimalPort);
      expect(minimalHandle.ownedByUs).toBe(false);
      expect(minimalHandle.pid).toBeNull();
      expect(minimalHandle.reusePath).toBe('preexisting');
      expect(minimalHandle.slimHash).toBeNull();
      await minimalHandle.stop();
      minimalHandle = null;
      expect(readChildPidMarker(minimalFakeRoot)).toBeNull();

      // Explicit 'missing' header also matches expectedSlimHash === 'missing'
      minimalAdvertisedSlimHash = 'missing';
      minimalHandle = await ensureViteServer(minimalFakeRoot, minimalPort);
      expect(minimalHandle.ownedByUs).toBe(false);
      expect(minimalHandle.reusePath).toBe('preexisting');
      expect(minimalHandle.slimHash).toBe('missing');
      await minimalHandle.stop();
      minimalHandle = null;

      // Explicit non-matching hash is still rejected when expectedSlimHash === 'missing'
      minimalAdvertisedSlimHash = 'deadbeef00003333';
      await expect(ensureViteServer(minimalFakeRoot, minimalPort)).rejects.toThrow(
        new RegExp(
          `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=deadbeef00003333.*expectedSlimHash=missing`,
        ),
      );
      expect(readChildPidMarker(minimalFakeRoot)).toBeNull();
    } finally {
      if (minimalHandle !== null) {
        await minimalHandle.stop();
        minimalHandle = null;
      }
      await minimalServer?.close();
      if (minimalFakeRoot !== null) {
        rmSync(minimalFakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 15_000);

  it('[R89-1][R91-1] ensureViteServer live-poll path enforces fail-closed slimHash matching across stale, missing, blank, and matching headers', async () => {
    const modes: readonly SlimHashCheckMode[] = [
      'stale',
      'missing-header',
      'blank-header',
      'matching',
    ];
    for (const mode of modes) {
      let siblingServer: ManagedHttpServer | null = null;
      let fakeRoot: string | null = null;
      let resolvedHandle: ViteServerHandle | null = null;
      let childPid: number | null = null;
      let childConfirmedDead = false;

      try {
        const workspace = createSlimWorkspaceFakeRoot('', 'module.exports = { live: true };\n');
        fakeRoot = workspace.fakeRoot;
        const { fakeRootResolved, expectedSlimHash } = workspace;
        expect(expectedSlimHash).toMatch(/^[0-9a-f]{16}$/);
        const advertisedHash = resolveAdvertisedSlimHash(
          mode,
          expectedSlimHash,
          'deadbeef00001111',
        );
        let probeCount = 0;

        siblingServer = createManagedHttpServer((_req, res) => {
          probeCount += 1;
          res.writeHead(
            200,
            buildSlimQaResponseHeaders({
              qaRoot: fakeRootResolved,
              instanceId: `qa-live-poll-r89-1-${mode}`,
              slimHash: advertisedHash,
            }),
          );
          res.end(VALID_ASHTIDE_HTML);
        });
        const siblingPort = await siblingServer.listen(0);
        writeFileSync(
          join(fakeRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
          [
            "const fs = require('node:fs');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            `process.stdout.write('  Local:   http://127.0.0.1:${siblingPort}/\\n');`,
            'setTimeout(() => {}, 30000);',
          ].join('\n'),
          'utf8',
        );

        const startedAt = Date.now();
        let caughtError: Error | null = null;
        try {
          resolvedHandle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(8_500));
        } catch (err) {
          caughtError = err instanceof Error ? err : new Error(String(err));
        }
        const elapsedMs = Date.now() - startedAt;

        if (mode !== 'matching') {
          const expectedObservedSlimHash = mode === 'stale' ? 'deadbeef00001111' : 'none';
          expect(resolvedHandle).toBeNull();
          expect(caughtError).not.toBeNull();
          expect(caughtError!.message).toMatch(
            new RegExp(
              `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=${expectedObservedSlimHash}.*expectedSlimHash=${expectedSlimHash}`,
            ),
          );
          expect(probeCount).toBe(1);
        } else {
          expect(caughtError).toBeNull();
          expect(resolvedHandle).not.toBeNull();
          expect(resolvedHandle!.ownedByUs).toBe(false);
          expect(resolvedHandle!.pid).toBeNull();
          expect(resolvedHandle!.reusePath).toBe('live-poll');
          expect(resolvedHandle!.slimHash).toBe(expectedSlimHash);
          await resolvedHandle!.stop();
          resolvedHandle = null;
        }
        expect(elapsedMs).toBeLessThan(8_000);

        childPid = readChildPidMarker(fakeRoot);
        expect(childPid).not.toBeNull();
        childConfirmedDead = await waitForProcessExit(childPid!);
        expect(childConfirmedDead).toBe(true);
      } finally {
        if (resolvedHandle !== null) {
          await resolvedHandle.stop();
          resolvedHandle = null;
        }
        if (!childConfirmedDead) {
          if (childPid === null && fakeRoot !== null) {
            childPid = readChildPidMarker(fakeRoot);
          }
          if (childPid !== null) {
            killProcessTree(childPid);
          }
        }
        await siblingServer?.close();
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 25_000);

  it('[R89-1][R91-1] ensureViteServer early-exit path enforces fail-closed slimHash matching across stale, missing, blank, and matching headers', async () => {
    const modes: readonly SlimHashCheckMode[] = [
      'stale',
      'missing-header',
      'blank-header',
      'matching',
    ];
    for (const mode of modes) {
      await withRetryableFreePort(async (targetPort) => {
        let siblingServer: ManagedHttpServer | null = null;
        let coordServer: ManagedHttpServer | null = null;
        let fakeRoot: string | null = null;
        let handle: ViteServerHandle | null = null;
        let serverBindError: unknown = null;
        let saw503BeforeChildExit = 0;
        let saw503AfterChildExit = 0;
        let first200SentAt = 0;
        let fallbackTriggered = false;
        let releaseChildFallbackTimer: ReturnType<typeof setTimeout> | null = null;
        const barrier: { release: (() => void) | null } = { release: null };
        const tracker = createEarlyExitChildTracker();

        try {
          const workspace = createSlimWorkspaceFakeRoot(
            '',
            'module.exports = { earlyExit: true };\n',
          );
          fakeRoot = workspace.fakeRoot;
          const { fakeRootResolved, expectedSlimHash } = workspace;
          expect(expectedSlimHash).toMatch(/^[0-9a-f]{16}$/);
          const advertisedHash = resolveAdvertisedSlimHash(
            mode,
            expectedSlimHash,
            'deadbeef00002222',
          );

          siblingServer = createManagedHttpServer((_req, res) => {
            const childExited = tracker.isPostExitReady();
            if (!childExited || saw503AfterChildExit < 2) {
              if (!childExited) {
                saw503BeforeChildExit += 1;
              } else {
                saw503AfterChildExit += 1;
              }
              res.writeHead(503, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('warming up');
              if (barrier.release !== null) {
                const release = barrier.release;
                barrier.release = null;
                release();
              }
              return;
            }
            if (first200SentAt === 0) {
              first200SentAt = Date.now();
            }
            res.writeHead(
              200,
              buildSlimQaResponseHeaders({
                qaRoot: fakeRootResolved,
                instanceId: `qa-early-exit-r89-1-${mode}`,
                slimHash: advertisedHash,
              }),
            );
            res.end(VALID_ASHTIDE_HTML);
          });

          coordServer = createManagedHttpServer((req, res) => {
            const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
            const parsedPid = Number(parsed.searchParams.get('pid') ?? '0');
            tracker.setChildPid(parsedPid);
            void siblingServer!
              .listen(targetPort)
              .then(
                () =>
                  new Promise<void>((resolveBarrier) => {
                    if (saw503BeforeChildExit > 0) {
                      resolveBarrier();
                      return;
                    }
                    const finish = (fromFallback: boolean): void => {
                      if (fromFallback) {
                        fallbackTriggered = true;
                      }
                      if (releaseChildFallbackTimer !== null) {
                        clearTimeout(releaseChildFallbackTimer);
                        releaseChildFallbackTimer = null;
                      }
                      barrier.release = null;
                      resolveBarrier();
                    };
                    barrier.release = () => finish(false);
                    releaseChildFallbackTimer = setTimeout(() => finish(true), 8_000);
                  }),
              )
              .then(() => {
                tracker.startOsExitWatch(12_000);
                res.writeHead(200, { Connection: 'close' });
                res.end('bound');
              })
              .catch((err: unknown) => {
                serverBindError = err;
                res.writeHead(500, { Connection: 'close' });
                res.end(String(err));
              });
          });

          const coordPort = await coordServer.listen(0);
          writeFileSync(
            join(fakeRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
            [
              "const http = require('node:http');",
              `http.get('http://127.0.0.1:${coordPort}/bind?pid=' + process.pid, (res) => {`,
              '  res.resume();',
              "  res.on('end', () => process.exit(1));",
              "}).on('error', () => process.exit(1));",
            ].join('\n'),
            'utf8',
          );

          let caughtError: Error | null = null;
          let settledAt = 0;
          try {
            handle = await ensureViteServer(fakeRoot, targetPort);
            settledAt = Date.now();
          } catch (err) {
            settledAt = Date.now();
            if (
              (serverBindError !== null && isAddrInUseError(serverBindError)) ||
              isTransientPortStealError(err, targetPort)
            ) {
              throw serverBindError ?? err;
            }
            caughtError = err instanceof Error ? err : new Error(String(err));
          }

          const childConfirmedDead = await tracker.waitForOsExit();
          expect(childConfirmedDead).toBe(true);
          expect(fallbackTriggered).toBe(false);
          expect(first200SentAt).toBeGreaterThan(0);
          expect(Math.max(0, settledAt - first200SentAt)).toBeLessThan(4_000);

          if (mode !== 'matching') {
            const expectedObservedSlimHash = mode === 'stale' ? 'deadbeef00002222' : 'none';
            expect(handle).toBeNull();
            expect(caughtError).not.toBeNull();
            expect(caughtError!.message).toContain('Vite exited early with code 1');
            expect(caughtError!.message).toMatch(
              new RegExp(
                `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=${expectedObservedSlimHash}.*expectedSlimHash=${expectedSlimHash}`,
              ),
            );
          } else {
            expect(caughtError).toBeNull();
            expect(handle).not.toBeNull();
            expect(handle!.ownedByUs).toBe(false);
            expect(handle!.pid).toBeNull();
            expect(handle!.reusePath).toBe('early-exit');
            expect(handle!.slimHash).toBe(expectedSlimHash);
            await handle!.stop();
            handle = null;
          }
        } finally {
          if (handle !== null) {
            await handle.stop();
            handle = null;
          }
          tracker.restore();
          if (barrier.release !== null) {
            const release = barrier.release;
            barrier.release = null;
            release();
          }
          if (releaseChildFallbackTimer !== null) {
            clearTimeout(releaseChildFallbackTimer);
          }
          const childPid = tracker.getChildPid();
          if (!tracker.isOsExitConfirmed() && childPid !== null) {
            killProcessTree(childPid);
          }
          await siblingServer?.close();
          await coordServer?.close();
          if (fakeRoot !== null) {
            rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
          }
        }
      });
    }
  }, 30_000);

  it('[R92-4] computePhaserSlimFingerprint covers package.json, package-lock.json, vite-qa.config.ts, and nested tools/release source files while ignoring non-source artifacts', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'ashtide-r92-4-fp-inputs-'));
    const workRoot = join(tempRoot, 'work-root');
    const artifactOnlyRoot = join(tempRoot, 'artifact-only-root');

    try {
      mkdirSync(join(workRoot, 'tools', 'playtest'), { recursive: true });
      mkdirSync(join(workRoot, 'tools', 'release', 'nested'), { recursive: true });
      mkdirSync(join(artifactOnlyRoot, 'tools', 'release', 'dist'), { recursive: true });

      // Artifact-only / empty release tree without build inputs must still degrade to 'missing'
      writeFileSync(join(artifactOnlyRoot, 'tools', 'release', 'readme.txt'), 'note\n', 'utf8');
      writeFileSync(join(artifactOnlyRoot, 'tools', 'release', 'bundle.zip'), 'PK\x03\x04', 'utf8');
      writeFileSync(
        join(artifactOnlyRoot, 'tools', 'release', 'dist', 'generated.js'),
        'export const dist = 1;\n',
        'utf8',
      );
      expect(computePhaserSlimFingerprint(artifactOnlyRoot, 'slim')).toBe('missing');

      const viteConfigPath = join(workRoot, 'vite.config.ts');
      const viteQaConfigPath = join(workRoot, 'tools', 'playtest', 'vite-qa.config.ts');
      const packageJsonPath = join(workRoot, 'package.json');
      const packageLockPath = join(workRoot, 'package-lock.json');
      const slimShimPath = join(workRoot, 'tools', 'release', 'phaser-slim-test.cjs');
      const versionTsPath = join(workRoot, 'tools', 'release', 'version.ts');
      const htmlMinifyTsPath = join(workRoot, 'tools', 'release', 'html-minify.ts');
      const nestedHelperPath = join(workRoot, 'tools', 'release', 'nested', 'helper.ts');

      writeFileSync(viteConfigPath, 'export const v = 1;\n', 'utf8');
      writeFileSync(viteQaConfigPath, 'export const qa = 1;\n', 'utf8');
      writeFileSync(packageJsonPath, '{"name":"ashtide","dependencies":{"phaser":"3.90.0"}}\n', 'utf8');
      writeFileSync(packageLockPath, '{"lockfileVersion":3,"packages":{"node_modules/phaser":{"version":"3.90.0"}}}\n', 'utf8');
      writeFileSync(slimShimPath, 'module.exports = { rev: 1 };\n', 'utf8');
      writeFileSync(versionTsPath, 'export const VERSION = "1.0.0";\n', 'utf8');
      writeFileSync(htmlMinifyTsPath, 'export const minify = (s: string) => s;\n', 'utf8');
      writeFileSync(nestedHelperPath, 'export const helper = 1;\n', 'utf8');

      const initialFp = computePhaserSlimFingerprint(workRoot, 'slim');
      expect(initialFp).toMatch(/^[0-9a-f]{16}$/);
      expect(computePhaserSlimFingerprint(workRoot, 'slim')).toBe(initialFp);

      // Non-source and build/temp/dist/hidden artifacts under tools/release/ must NOT perturb fingerprint
      mkdirSync(join(workRoot, 'tools', 'release', 'dist'), { recursive: true });
      mkdirSync(join(workRoot, 'tools', 'release', 'tmp'), { recursive: true });
      mkdirSync(join(workRoot, 'tools', 'release', '.hidden'), { recursive: true });
      writeFileSync(join(workRoot, 'tools', 'release', 'artifact.zip'), 'zip-bytes', 'utf8');
      writeFileSync(join(workRoot, 'tools', 'release', 'notes.txt'), 'ignored', 'utf8');
      writeFileSync(join(workRoot, 'tools', 'release', 'dist', 'bundle.js'), 'dist-bytes', 'utf8');
      writeFileSync(join(workRoot, 'tools', 'release', 'tmp', 'scratch.ts'), 'tmp-bytes', 'utf8');
      writeFileSync(join(workRoot, 'tools', 'release', '.hidden', 'secret.ts'), 'hidden-bytes', 'utf8');
      expect(computePhaserSlimFingerprint(workRoot, 'slim')).toBe(initialFp);

      // Mutating each build input MUST rotate the fingerprint
      let prevFp = initialFp;
      const mutations: readonly {
        readonly label: string;
        readonly path: string;
        readonly nextContent: string;
      }[] = [
        {
          label: 'package.json',
          path: packageJsonPath,
          nextContent: '{"name":"ashtide","dependencies":{"phaser":"3.90.1"}}\n',
        },
        {
          label: 'package-lock.json',
          path: packageLockPath,
          nextContent: '{"lockfileVersion":3,"packages":{"node_modules/phaser":{"version":"3.90.1"}}}\n',
        },
        {
          label: 'tools/playtest/vite-qa.config.ts',
          path: viteQaConfigPath,
          nextContent: 'export const qa = 2;\n',
        },
        {
          label: 'tools/release/version.ts',
          path: versionTsPath,
          nextContent: 'export const VERSION = "1.0.1";\n',
        },
        {
          label: 'tools/release/html-minify.ts',
          path: htmlMinifyTsPath,
          nextContent: 'export const minify = (s: string) => s.trim();\n',
        },
        {
          label: 'tools/release/nested/helper.ts',
          path: nestedHelperPath,
          nextContent: 'export const helper = 2;\n',
        },
      ];

      const seenHashes = new Set<string>([initialFp]);
      for (const mutation of mutations) {
        writeFileSync(mutation.path, mutation.nextContent, 'utf8');
        const nextFp = computePhaserSlimFingerprint(workRoot, 'slim');
        expect(nextFp, `${mutation.label} should produce a 16-hex hash`).toMatch(/^[0-9a-f]{16}$/);
        expect(nextFp, `mutating ${mutation.label} must rotate slim fingerprint`).not.toBe(prevFp);
        expect(seenHashes.has(nextFp), `${mutation.label} must produce a distinct hash`).toBe(false);
        expect(
          createViteQaConfig('0', workRoot).server.headers[QA_SLIM_HASH_HEADER],
          `${mutation.label} must propagate rotated slimHash to QA headers`,
        ).toBe(nextFp);
        seenHashes.add(nextFp);
        prevFp = nextFp;
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  }, 15_000);

  it('[R92-4] ensureViteServer rejects stale servers after lockfile/release/qa-config edits and exposes slimHash on ViteServerHandle across all return paths', async () => {
    // 1. Preexisting path: stale rejection after mutating package-lock.json, version.ts, html-minify.ts, vite-qa.config.ts
    let fakeRoot: string | null = null;
    let server: ManagedHttpServer | null = null;
    let handle: ViteServerHandle | null = null;

    try {
      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      mkdirSync(join(fakeRoot, 'tools', 'playtest'), { recursive: true });
      mkdirSync(join(fakeRoot, 'tools', 'release'), { recursive: true });

      const packageLockPath = join(fakeRoot, 'package-lock.json');
      const versionTsPath = join(fakeRoot, 'tools', 'release', 'version.ts');
      const htmlMinifyTsPath = join(fakeRoot, 'tools', 'release', 'html-minify.ts');
      const viteQaConfigPath = join(fakeRoot, 'tools', 'playtest', 'vite-qa.config.ts');
      writeFileSync(join(fakeRoot, 'vite.config.ts'), 'export const v = 1;\n', 'utf8');
      writeFileSync(join(fakeRoot, 'package.json'), '{"name":"ashtide"}\n', 'utf8');
      writeFileSync(packageLockPath, '{"lockfileVersion":3,"rev":1}\n', 'utf8');
      writeFileSync(join(fakeRoot, 'tools', 'release', 'phaser-slim-test.cjs'), 'module.exports = { rev: 1 };\n', 'utf8');
      writeFileSync(versionTsPath, 'export const VERSION = "1.0.0";\n', 'utf8');
      writeFileSync(htmlMinifyTsPath, 'export const minify = 1;\n', 'utf8');
      writeFileSync(viteQaConfigPath, 'export const qa = 1;\n', 'utf8');

      const fakeRootResolved = resolve(fakeRoot);
      let advertisedSlimHash = computePhaserSlimFingerprint(fakeRootResolved, 'slim');
      expect(advertisedSlimHash).toMatch(/^[0-9a-f]{16}$/);

      server = createManagedHttpServer((_req, res) => {
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          [QA_ROOT_HEADER]: fakeRootResolved,
          [QA_INSTANCE_HEADER]: 'qa-preexisting-r92-4',
          [QA_PHASER_MODE_HEADER]: 'slim',
          [QA_SLIM_HASH_HEADER]: advertisedSlimHash,
        });
        res.end(VALID_ASHTIDE_HTML);
      });
      const preexistingPort = await server.listen(0);

      handle = await ensureViteServer(fakeRoot, preexistingPort);
      expect(handle.reusePath).toBe('preexisting');
      expect(handle.ownedByUs).toBe(false);
      const initialHandleSlimHash = handle.slimHash;
      await handle.stop();
      handle = null;

      const staleEdits: readonly { readonly label: string; readonly path: string; readonly content: string }[] = [
        { label: 'package-lock.json', path: packageLockPath, content: '{"lockfileVersion":3,"rev":2}\n' },
        { label: 'tools/release/version.ts', path: versionTsPath, content: 'export const VERSION = "1.0.1";\n' },
        { label: 'tools/release/html-minify.ts', path: htmlMinifyTsPath, content: 'export const minify = 2;\n' },
        { label: 'tools/playtest/vite-qa.config.ts', path: viteQaConfigPath, content: 'export const qa = 2;\n' },
      ];

      for (const edit of staleEdits) {
        const staleHash = advertisedSlimHash;
        writeFileSync(edit.path, edit.content, 'utf8');
        const nextExpectedHash = computePhaserSlimFingerprint(fakeRootResolved, 'slim');
        await expect(
          ensureViteServer(fakeRoot, preexistingPort),
          `ensureViteServer must reject stale server after editing ${edit.label}`,
        ).rejects.toThrow(
          new RegExp(
            `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=${staleHash}.*expectedSlimHash=${nextExpectedHash}`,
          ),
        );
        expect(nextExpectedHash, `${edit.label} must rotate expectedSlimHash`).not.toBe(staleHash);
        expect(readChildPidMarker(fakeRoot)).toBeNull();

        advertisedSlimHash = nextExpectedHash;
        handle = await ensureViteServer(fakeRoot, preexistingPort);
        expect(handle.reusePath).toBe('preexisting');
        expect(handle.slimHash).toBe(nextExpectedHash);
        await handle.stop();
        handle = null;
      }
      expect(initialHandleSlimHash).toMatch(/^[0-9a-f]{16}$/);
    } finally {
      if (handle !== null) {
        await handle.stop();
        handle = null;
      }
      await server?.close();
      server = null;
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        fakeRoot = null;
      }
    }

    // 2. Own-spawn path (ownedByUs=true) exposes verified slimHash on ViteServerHandle
    let ownFakeRoot: string | null = null;
    let ownHandle: ViteServerHandle | null = null;
    try {
      ownFakeRoot = createFakeViteProjectRoot('');
      mkdirSync(join(ownFakeRoot, 'tools', 'release'), { recursive: true });
      writeFileSync(join(ownFakeRoot, 'tools', 'release', 'version.ts'), 'export const V = 1;\n', 'utf8');
      const ownRootResolved = resolve(ownFakeRoot);
      const expectedOwnSlimHash = computePhaserSlimFingerprint(ownRootResolved, 'slim');
      expect(expectedOwnSlimHash).toMatch(/^[0-9a-f]{16}$/);

      writeFileSync(
        join(ownFakeRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
        [
          "const http = require('node:http');",
          'const server = http.createServer((_req, res) => {',
          '  res.writeHead(200, {',
          "    Connection: 'close',",
          "    'Content-Type': 'text/html; charset=utf-8',",
          "    'Cross-Origin-Opener-Policy': 'same-origin',",
          "    'Cross-Origin-Embedder-Policy': 'require-corp',",
          `    ${JSON.stringify(QA_ROOT_HEADER)}: process.env.ASHTIDE_QA_ROOT || '',`,
          `    ${JSON.stringify(QA_INSTANCE_HEADER)}: process.env.ASHTIDE_QA_INSTANCE || '',`,
          `    ${JSON.stringify(QA_PHASER_MODE_HEADER)}: 'slim',`,
          `    ${JSON.stringify(QA_SLIM_HASH_HEADER)}: ${JSON.stringify(expectedOwnSlimHash)},`,
          '  });',
          `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
          '});',
          "server.listen(0, '127.0.0.1', () => {",
          '  const addr = server.address();',
          "  process.stdout.write('  Local:   http://127.0.0.1:' + addr.port + '/\\n');",
          '});',
        ].join('\n'),
        'utf8',
      );

      ownHandle = await ensureViteServer(ownFakeRoot, 0, AbortSignal.timeout(8_500));
      expect(ownHandle.ownedByUs).toBe(true);
      expect(ownHandle.reusePath).toBeUndefined();
      expect(ownHandle.slimHash).toBe(expectedOwnSlimHash);
      await ownHandle.stop();
      ownHandle = null;
    } finally {
      if (ownHandle !== null) {
        await ownHandle.stop();
        ownHandle = null;
      }
      if (ownFakeRoot !== null) {
        rmSync(ownFakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 25_000);

  it('[R94-4] computePhaserSlimFingerprint tracks tsconfig.json and node_modules/phaser/package.json and ensureViteServer rejects stale servers after edits', async () => {
    let fakeRoot: string | null = null;
    let minimalRoot: string | null = null;
    let server: ManagedHttpServer | null = null;
    let handle: ViteServerHandle | null = null;

    try {
      // Minimal synthetic test root (only node_modules/vite/bin/vite.js) must retain 'missing' compatibility
      minimalRoot = createFakeViteProjectRoot('process.exit(1);\n');
      expect(computePhaserSlimFingerprint(resolve(minimalRoot), 'slim')).toBe('missing');

      fakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          'process.exit(1);',
        ].join('\n'),
      );
      mkdirSync(join(fakeRoot, 'node_modules', 'phaser'), { recursive: true });
      mkdirSync(join(fakeRoot, 'tools', 'playtest'), { recursive: true });
      mkdirSync(join(fakeRoot, 'tools', 'release'), { recursive: true });

      const tsconfigPath = join(fakeRoot, 'tsconfig.json');
      const phaserPkgPath = join(fakeRoot, 'node_modules', 'phaser', 'package.json');
      writeFileSync(join(fakeRoot, 'vite.config.ts'), 'export const v = 1;\n', 'utf8');
      writeFileSync(join(fakeRoot, 'package.json'), '{"name":"ashtide"}\n', 'utf8');
      writeFileSync(join(fakeRoot, 'package-lock.json'), '{"lockfileVersion":3}\n', 'utf8');
      writeFileSync(join(fakeRoot, 'tools', 'playtest', 'vite-qa.config.ts'), 'export const qa = 1;\n', 'utf8');
      writeFileSync(join(fakeRoot, 'tools', 'release', 'phaser-slim-test.cjs'), 'module.exports = { rev: 1 };\n', 'utf8');
      writeFileSync(tsconfigPath, '{"compilerOptions":{"strict":true,"target":"ES2022"}}\n', 'utf8');
      writeFileSync(phaserPkgPath, '{"name":"phaser","version":"3.90.0"}\n', 'utf8');

      const fakeRootResolved = resolve(fakeRoot);
      let advertisedSlimHash = computePhaserSlimFingerprint(fakeRootResolved, 'slim');
      expect(advertisedSlimHash).toMatch(/^[0-9a-f]{16}$/);
      expect(createViteQaConfig('0', fakeRootResolved).server.headers[QA_SLIM_HASH_HEADER]).toBe(
        advertisedSlimHash,
      );

      server = createManagedHttpServer((_req, res) => {
        res.writeHead(
          200,
          buildSlimQaResponseHeaders({
            qaRoot: fakeRootResolved,
            instanceId: 'qa-preexisting-r94-4',
            slimHash: advertisedSlimHash,
          }),
        );
        res.end(VALID_ASHTIDE_HTML);
      });
      const preexistingPort = await server.listen(0);

      handle = await ensureViteServer(fakeRoot, preexistingPort);
      expect(handle.reusePath).toBe('preexisting');
      expect(handle.slimHash).toBe(advertisedSlimHash);
      await handle.stop();
      handle = null;

      const r94Edits: readonly {
        readonly label: string;
        readonly path: string;
        readonly content: string;
      }[] = [
        {
          label: 'tsconfig.json',
          path: tsconfigPath,
          content: '{"compilerOptions":{"strict":true,"target":"ES2023"}}\n',
        },
        {
          label: 'node_modules/phaser/package.json',
          path: phaserPkgPath,
          content: '{"name":"phaser","version":"3.90.1"}\n',
        },
      ];

      for (const edit of r94Edits) {
        const staleHash = advertisedSlimHash;
        writeFileSync(edit.path, edit.content, 'utf8');
        const rotatedHash = computePhaserSlimFingerprint(fakeRootResolved, 'slim');
        expect(rotatedHash, `${edit.label} must produce a 16-hex hash`).toMatch(/^[0-9a-f]{16}$/);
        expect(rotatedHash, `mutating ${edit.label} must rotate slim fingerprint`).not.toBe(
          staleHash,
        );
        expect(
          createViteQaConfig('0', fakeRootResolved).server.headers[QA_SLIM_HASH_HEADER],
          `${edit.label} must propagate rotated slimHash to QA headers`,
        ).toBe(rotatedHash);

        await expect(
          ensureViteServer(fakeRoot, preexistingPort),
          `ensureViteServer must reject stale server after editing ${edit.label}`,
        ).rejects.toThrow(
          new RegExp(
            `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=${staleHash}.*expectedSlimHash=${rotatedHash}`,
          ),
        );
        expect(readChildPidMarker(fakeRoot)).toBeNull();

        advertisedSlimHash = rotatedHash;
        handle = await ensureViteServer(fakeRoot, preexistingPort);
        expect(handle.reusePath).toBe('preexisting');
        expect(handle.slimHash).toBe(rotatedHash);
        await handle.stop();
        handle = null;
      }
    } finally {
      if (handle !== null) {
        await handle.stop();
        handle = null;
      }
      await server?.close();
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
      if (minimalRoot !== null) {
        rmSync(minimalRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 20_000);

  it('[R94-4] unreadable build inputs return fail-closed error (not missing) and ensureViteServer never reuses headerless, missing, or error servers', async () => {
    const markerAndExitScript = [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
      'process.exit(1);',
    ].join('\n');

    // 1. Directory replacing fixed input (vite.config.ts) or release source file
    //    (tools/release/phaser-slim-test.cjs) or file replacing tools/release MUST return 'error'
    //    (NOT 'missing') and fail-closed on ensureViteServer against null/'missing'/'error'/16-hex.
    const corruptCases: readonly {
      readonly label: string;
      readonly setup: (root: string) => void;
    }[] = [
      {
        label: 'vite.config.ts-is-directory',
        setup: (root) => {
          mkdirSync(join(root, 'vite.config.ts'), { recursive: true });
        },
      },
      {
        label: 'release-source-is-directory',
        setup: (root) => {
          writeFileSync(join(root, 'vite.config.ts'), 'export const v = 1;\n', 'utf8');
          mkdirSync(join(root, 'tools', 'release', 'phaser-slim-test.cjs'), { recursive: true });
        },
      },
      {
        label: 'tsconfig-is-directory',
        setup: (root) => {
          mkdirSync(join(root, 'tsconfig.json'), { recursive: true });
        },
      },
      {
        label: 'phaser-pkg-is-directory',
        setup: (root) => {
          mkdirSync(join(root, 'node_modules', 'phaser', 'package.json'), { recursive: true });
        },
      },
      {
        label: 'tools-release-is-file',
        setup: (root) => {
          mkdirSync(join(root, 'tools'), { recursive: true });
          writeFileSync(join(root, 'tools', 'release'), 'not-a-dir\n', 'utf8');
        },
      },
    ];

    for (const corruptCase of corruptCases) {
      let corruptRoot: string | null = null;
      let server: ManagedHttpServer | null = null;

      try {
        corruptRoot = createFakeViteProjectRoot(markerAndExitScript);
        corruptCase.setup(corruptRoot);
        const corruptRootResolved = resolve(corruptRoot);

        expect(
          computePhaserSlimFingerprint(corruptRootResolved, 'slim'),
          corruptCase.label,
        ).toBe('error');
        expect(
          createViteQaConfig('0', corruptRootResolved).server.headers[QA_SLIM_HASH_HEADER],
          corruptCase.label,
        ).toBe('error');

        let advertisedSlimHash: string | null = null;
        let serverRequestCount = 0;
        server = createManagedHttpServer((_req, res) => {
          serverRequestCount += 1;
          res.writeHead(
            200,
            buildSlimQaResponseHeaders({
              qaRoot: corruptRootResolved,
              instanceId: `qa-corrupt-${corruptCase.label}`,
              slimHash: advertisedSlimHash,
            }),
          );
          res.end(VALID_ASHTIDE_HTML);
        });
        const boundPort = await server.listen(0);

        // Verify probeAshtideHttp parses 'error' cleanly (case-insensitive)
        advertisedSlimHash = '  ERROR  ';
        const errorHeaderProbe = await probeAshtideHttp(
          `http://127.0.0.1:${boundPort}`,
          2_000,
          corruptRootResolved,
        );
        expect(errorHeaderProbe.ok, corruptCase.label).toBe(true);
        expect(errorHeaderProbe.slimHash, corruptCase.label).toBe('error');
        const requestsBeforeEnsure = serverRequestCount;

        // [R94-4][R113-4] ensureViteServer MUST fail-fast & fail-closed before any port probe or
        // spawn whenever expectedSlimHash === 'error', regardless of what header a server advertises.
        const advertisedHeaders: readonly (string | null)[] = [
          null,
          'missing',
          'error',
          '  ERROR  ',
          '0123456789abcdef',
        ];
        for (const advertisedHeader of advertisedHeaders) {
          advertisedSlimHash = advertisedHeader;
          await expect(
            ensureViteServer(corruptRoot, boundPort),
            `${corruptCase.label} must reject advertised=${String(advertisedHeader)}`,
          ).rejects.toThrow(
            /Cannot start or reuse QA Vite server.*computePhaserSlimFingerprint.*returned "error"/i,
          );
          expect(serverRequestCount, corruptCase.label).toBe(requestsBeforeEnsure);
          expect(readChildPidMarker(corruptRoot), corruptCase.label).toBeNull();
        }
      } finally {
        await server?.close();
        if (corruptRoot !== null) {
          rmSync(corruptRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }

    // 2. Even on a minimal root (expectedSlimHash === 'missing'), a server advertising
    //    X-Ashtide-Qa-Slim-Hash: error MUST be rejected on both preexisting and live-poll paths.
    let minimalRoot: string | null = null;
    let errorServer: ManagedHttpServer | null = null;
    let childPid: number | null = null;
    let childConfirmedDead = false;
    try {
      minimalRoot = createFakeViteProjectRoot(markerAndExitScript);
      const minimalRootResolved = resolve(minimalRoot);
      expect(computePhaserSlimFingerprint(minimalRootResolved, 'slim')).toBe('missing');

      errorServer = createManagedHttpServer((_req, res) => {
        res.writeHead(
          200,
          buildSlimQaResponseHeaders({
            qaRoot: minimalRootResolved,
            instanceId: 'qa-advertised-error-r94-4',
            slimHash: 'error',
          }),
        );
        res.end(VALID_ASHTIDE_HTML);
      });
      const errorPort = await errorServer.listen(0);

      // Preexisting path
      await expect(ensureViteServer(minimalRoot, errorPort)).rejects.toThrow(
        new RegExp(
          `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=error.*expectedSlimHash=missing`,
        ),
      );
      expect(readChildPidMarker(minimalRoot)).toBeNull();

      // Live-poll path
      writeFileSync(
        join(minimalRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
        [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          `process.stdout.write('  Local:   http://127.0.0.1:${errorPort}/\\n');`,
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
        'utf8',
      );
      await expect(
        ensureViteServer(minimalRoot, 0, AbortSignal.timeout(8_500)),
      ).rejects.toThrow(
        new RegExp(
          `incompatible Ashtide server.*${QA_SLIM_HASH_HEADER}=error.*expectedSlimHash=missing`,
        ),
      );
      childPid = readChildPidMarker(minimalRoot);
      expect(childPid).not.toBeNull();
      childConfirmedDead = await waitForProcessExit(childPid!);
      expect(childConfirmedDead).toBe(true);
    } finally {
      if (!childConfirmedDead) {
        if (childPid === null && minimalRoot !== null) {
          childPid = readChildPidMarker(minimalRoot);
        }
        if (childPid !== null) {
          killProcessTree(childPid);
        }
      }
      await errorServer?.close();
      if (minimalRoot !== null) {
        rmSync(minimalRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }

    // 3. Transient non-ENOENT I/O errors (EBUSY / EACCES / EPERM) on statSync, readdirSync,
    //    or readFileSync MUST return 'error', while ENOENT / ENOTDIR skip cleanly to 'missing'.
    const makeFsError = (code: string): Error & { readonly code: string } => {
      const err = new Error(`simulated ${code}`) as Error & { code: string };
      err.code = code;
      return err;
    };
    const fakeFsRoot = resolve(join(tmpdir(), 'ashtide-r94-4-virtual-io'));
    const fakeViteConfigPath = join(fakeFsRoot, 'vite.config.ts');
    const fakeReleaseDir = join(fakeFsRoot, 'tools', 'release');
    const fakeReleaseFile = join(fakeReleaseDir, 'phaser-slim-test.cjs');

    // ENOENT / ENOTDIR across all inputs -> 'missing'
    expect(
      computePhaserSlimFingerprint(fakeFsRoot, 'slim', {
        statSync: (p) => {
          if (p === fakeFsRoot) {
            return { isDirectory: () => true };
          }
          throw makeFsError(p === fakeReleaseDir ? 'ENOTDIR' : 'ENOENT');
        },
      }),
    ).toBe('missing');

    // EBUSY / EACCES on fixed-input statSync -> 'error'
    for (const ioCode of ['EBUSY', 'EACCES', 'EPERM'] as const) {
      expect(
        computePhaserSlimFingerprint(fakeFsRoot, 'slim', {
          statSync: (p) => {
            if (p === fakeFsRoot) {
              return { isDirectory: () => true };
            }
            if (p === fakeViteConfigPath) {
              throw makeFsError(ioCode);
            }
            throw makeFsError('ENOENT');
          },
        }),
        `fixed statSync ${ioCode}`,
      ).toBe('error');
    }

    // EACCES on tools/release child statSync (previously swallowed by catch { continue; }) -> 'error'
    expect(
      computePhaserSlimFingerprint(fakeFsRoot, 'slim', {
        statSync: (p) => {
          if (p === fakeFsRoot || p === fakeReleaseDir) {
            return { isDirectory: () => true };
          }
          if (p === fakeReleaseFile) {
            throw makeFsError('EACCES');
          }
          throw makeFsError('ENOENT');
        },
        readdirSync: (p) => (p === fakeReleaseDir ? ['phaser-slim-test.cjs'] : []),
      }),
      'release child statSync EACCES',
    ).toBe('error');

    // EBUSY on readdirSync(tools/release) -> 'error'
    expect(
      computePhaserSlimFingerprint(fakeFsRoot, 'slim', {
        statSync: (p) => {
          if (p === fakeFsRoot || p === fakeReleaseDir) {
            return { isDirectory: () => true };
          }
          throw makeFsError('ENOENT');
        },
        readdirSync: () => {
          throw makeFsError('EBUSY');
        },
      }),
      'release readdirSync EBUSY',
    ).toBe('error');

    // EBUSY on readFileSync during hashing -> 'error'
    expect(
      computePhaserSlimFingerprint(fakeFsRoot, 'slim', {
        statSync: (p) => {
          if (p === fakeFsRoot) {
            return { isDirectory: () => true };
          }
          if (p === fakeViteConfigPath) {
            return { isDirectory: () => false };
          }
          throw makeFsError('ENOENT');
        },
        readFileSync: () => {
          throw makeFsError('EBUSY');
        },
      }),
      'readFileSync EBUSY',
    ).toBe('error');
  }, 25_000);

  it('[R98-4] ensureViteServer does not latch truncated port across split stdout chunks in ephemeral-port mode', async () => {
    const cases: readonly {
      readonly label: string;
      readonly writeChunksScript: string;
    }[] = [
      {
        label: 'plain-split-port',
        writeChunksScript: [
          "  const portStr = String(addr.port);",
          '  const splitAt = Math.max(1, Math.min(2, portStr.length - 1));',
          "  process.stdout.write('  ➜  Local:   http://127.0.0.1:' + portStr.slice(0, splitAt));",
          '  setTimeout(() => {',
          "    process.stdout.write(portStr.slice(splitAt) + '/\\n');",
          '  }, 150);',
        ].join('\n'),
      },
      {
        label: 'ansi-split-port-with-interleaved-stderr',
        writeChunksScript: [
          "  const portStr = String(addr.port);",
          '  const splitAt = Math.max(1, Math.min(2, portStr.length - 1));',
          "  process.stdout.write('  \\x1b[32m➜\\x1b[39m  \\x1b[1mLocal\\x1b[22m:   \\x1b[36mhttp://127.0.0.1:\\x1b[1m' + portStr.slice(0, splitAt));",
          '  setTimeout(() => {',
          "    process.stderr.write('warn: interleaved diagnostic between stdout chunks\\n');",
          '  }, 60);',
          '  setTimeout(() => {',
          "    process.stdout.write(portStr.slice(splitAt) + '\\x1b[22m/\\x1b[39m\\n');",
          '  }, 150);',
        ].join('\n'),
      },
    ];

    for (const testCase of cases) {
      let fakeRoot: string | null = null;
      let handle: ViteServerHandle | null = null;
      let childPid: number | null = null;
      try {
        fakeRoot = createFakeViteProjectRoot(
          [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "const path = require('node:path');",
            `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
            'const server = http.createServer((_req, res) => {',
            '  res.writeHead(200, {',
            "    Connection: 'close',",
            "    'Content-Type': 'text/html; charset=utf-8',",
            "    'Cross-Origin-Opener-Policy': 'same-origin',",
            "    'Cross-Origin-Embedder-Policy': 'require-corp',",
            `    ${JSON.stringify(QA_ROOT_HEADER)}: process.env.ASHTIDE_QA_ROOT || '',`,
            `    ${JSON.stringify(QA_INSTANCE_HEADER)}: process.env.ASHTIDE_QA_INSTANCE || '',`,
            `    ${JSON.stringify(QA_PHASER_MODE_HEADER)}: 'slim',`,
            '  });',
            `  res.end(${JSON.stringify(VALID_ASHTIDE_HTML)});`,
            '});',
            "server.listen(0, '127.0.0.1', () => {",
            '  const addr = server.address();',
            "  fs.writeFileSync(path.join(process.cwd(), 'bound-port.txt'), String(addr.port), 'utf8');",
            testCase.writeChunksScript,
            '});',
          ].join('\n'),
        );

        handle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(8_500));
        const expectedPort = Number(readFileSync(join(fakeRoot, 'bound-port.txt'), 'utf8').trim());
        expect(expectedPort, testCase.label).toBeGreaterThanOrEqual(1_024);
        expect(handle.ownedByUs, testCase.label).toBe(true);
        expect(handle.port, testCase.label).toBe(expectedPort);
        expect(handle.baseUrl, testCase.label).toBe(`http://127.0.0.1:${expectedPort}`);

        childPid = handle.pid;
        await handle.stop();
        handle = null;
        if (childPid !== null) {
          expect(await waitForProcessExit(childPid), testCase.label).toBe(true);
        }
        expect(await isPortListening(expectedPort), testCase.label).toBe(false);
      } finally {
        if (handle !== null) {
          await handle.stop();
          handle = null;
        }
        if (childPid === null && fakeRoot !== null) {
          childPid = readChildPidMarker(fakeRoot);
        }
        if (childPid !== null && isProcessAlive(childPid)) {
          killProcessTree(childPid);
        }
        if (fakeRoot !== null) {
          rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
        }
      }
    }
  }, 25_000);

  it('[R98-4] concurrent stop() calls on ensureViteServer and launchHeadlessChrome await the same in-flight teardown', async () => {
    // 1. ensureViteServer: hold resolvedPort open while waitForPortClosed is polling and verify a
    //    concurrent second handle.stop() does NOT resolve before the first stop() completes teardown.
    let fakeRoot: string | null = null;
    let viteHoldServer: ManagedHttpServer | null = null;
    let viteHandle: ViteServerHandle | null = null;
    let viteChildPid: number | null = null;
    let viteHoldServerClosed = false;

    try {
      fakeRoot = createFakeViteProjectRoot('');
      const fakeRootResolved = resolve(fakeRoot);
      let registeredInstanceId = '';
      let stopInitiated = false;
      let postStopProbeCount = 0;
      let notifyTwoProbes: (() => void) | null = null;
      const twoProbesObserved = new Promise<void>((resolveProbes) => {
        notifyTwoProbes = resolveProbes;
      });

      viteHoldServer = createManagedHttpServer((req, res) => {
        const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (parsedUrl.pathname === '/register') {
          registeredInstanceId = parsedUrl.searchParams.get('instance') ?? '';
          res.writeHead(200, { Connection: 'close' });
          res.end('ok');
          return;
        }
        res.writeHead(200, {
          Connection: 'close',
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          [QA_ROOT_HEADER]: fakeRootResolved,
          [QA_INSTANCE_HEADER]: registeredInstanceId,
          [QA_PHASER_MODE_HEADER]: 'slim',
        });
        res.end(VALID_ASHTIDE_HTML);
      });
      (viteHoldServer.server as HttpServerWithConnectionEvents).on?.('connection', () => {
        if (!stopInitiated) {
          return;
        }
        postStopProbeCount += 1;
        if (postStopProbeCount >= 2 && notifyTwoProbes !== null) {
          const resolveProbes = notifyTwoProbes;
          notifyTwoProbes = null;
          resolveProbes();
        }
      });

      const heldPort = await viteHoldServer.listen(0);
      writeFileSync(
        join(fakeRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
        [
          "const fs = require('node:fs');",
          "const http = require('node:http');",
          "const path = require('node:path');",
          `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
          "const inst = encodeURIComponent(process.env.ASHTIDE_QA_INSTANCE || '');",
          `http.get('http://127.0.0.1:${heldPort}/register?instance=' + inst, (res) => {`,
          '  res.resume();',
          "  res.on('end', () => {",
          `    process.stdout.write('  Local:   http://127.0.0.1:${heldPort}/\\n');`,
          '  });',
          '});',
          'setTimeout(() => {}, 30000);',
        ].join('\n'),
        'utf8',
      );

      viteHandle = await ensureViteServer(fakeRoot, 0, AbortSignal.timeout(8_500));
      expect(viteHandle.ownedByUs).toBe(true);
      expect(viteHandle.port).toBe(heldPort);
      expect(viteHandle.pid).not.toBeNull();
      viteChildPid = viteHandle.pid;

      stopInitiated = true;
      let viteFirstSettled = false;
      let viteSecondSettled = false;
      let viteFirstWasSettledWhenSecondSettled: boolean | null = null;
      let vitePortStillOpenWhenSecondSettled: boolean | null = null;

      const viteStop1 = viteHandle.stop().then(() => {
        viteFirstSettled = true;
      });
      const viteStop2 = viteHandle.stop().then(() => {
        viteSecondSettled = true;
        viteFirstWasSettledWhenSecondSettled = viteFirstSettled;
        vitePortStillOpenWhenSecondSettled = !viteHoldServerClosed;
      });

      const observedProbes = await waitForSignalPromise(twoProbesObserved, 3_000);
      expect(observedProbes).toBe(true);
      expect(postStopProbeCount).toBeGreaterThanOrEqual(2);
      expect(viteFirstSettled).toBe(false);
      expect(viteSecondSettled).toBe(false);

      viteHoldServerClosed = true;
      await viteHoldServer.close();
      await Promise.all([viteStop1, viteStop2]);

      expect(viteFirstSettled).toBe(true);
      expect(viteSecondSettled).toBe(true);
      expect(viteFirstWasSettledWhenSecondSettled).toBe(true);
      expect(vitePortStillOpenWhenSecondSettled).toBe(false);
      expect(await waitForProcessExit(viteChildPid!)).toBe(true);
      expect(await isPortListening(heldPort)).toBe(false);

      // Post-completion idempotency
      await viteHandle.stop();
      viteHandle = null;
    } finally {
      if (viteHoldServer !== null && !viteHoldServerClosed) {
        viteHoldServerClosed = true;
        await viteHoldServer.close();
      }
      if (viteHandle !== null) {
        await viteHandle.stop();
        viteHandle = null;
      }
      if (viteChildPid === null && fakeRoot !== null) {
        viteChildPid = readChildPidMarker(fakeRoot);
      }
      if (viteChildPid !== null && isProcessAlive(viteChildPid)) {
        killProcessTree(viteChildPid);
      }
      if (fakeRoot !== null) {
        rmSync(fakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }

    // 2. launchHeadlessChrome: use a deterministic Node fake-DevTools child + hold server (zero
    //    real Chromium spawned; works with CHROME_PATH unset/nonexistent) so waitForPortClosed
    //    deterministically polls while concurrent stop() calls share the same in-flight teardown.
    const chromeTmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r98-4-chrome-stop-'));
    const fakeChromePath = join(chromeTmpRoot, 'nonexistent-chrome-binary.exe');
    let chromeHoldServer: ManagedHttpServer | null = null;
    let chromeHoldServerClosed = false;
    let chromeHandle: HeadlessChromeHandle | null = null;
    let chromePid: number | null = null;

    try {
      let chromeStopInitiated = false;
      let chromePostStopProbeCount = 0;
      let notifyTwoChromeProbes: (() => void) | null = null;
      const twoChromeProbesObserved = new Promise<void>((resolveProbes) => {
        notifyTwoChromeProbes = resolveProbes;
      });

      chromeHoldServer = createManagedHttpServer((_req, res) => {
        res.writeHead(200, { Connection: 'close' });
        res.end('[]');
      });
      (chromeHoldServer.server as HttpServerWithConnectionEvents).on?.('connection', () => {
        if (!chromeStopInitiated) {
          return;
        }
        chromePostStopProbeCount += 1;
        if (chromePostStopProbeCount >= 2 && notifyTwoChromeProbes !== null) {
          const resolveProbes = notifyTwoChromeProbes;
          notifyTwoChromeProbes = null;
          resolveProbes();
        }
      });

      const heldDevToolsPort = await chromeHoldServer.listen(0);
      const fakeChromeScript = [
        "const utf8Prefix = Buffer.from('灰潮 ', 'utf8');",
        'process.stderr.write(utf8Prefix.subarray(0, 2));',
        'setTimeout(() => {',
        `  const devToolsLine = Buffer.from('DevTools listening on ws://127.0.0.1:${heldDevToolsPort}/devtools/browser/fake\\n', 'utf8');`,
        '  process.stderr.write(Buffer.concat([utf8Prefix.subarray(2), devToolsLine]));',
        '}, 50);',
        'setTimeout(() => {}, 30000);',
      ].join('\n');

      let spawnedCommand = '';
      let spawnedArgs: readonly string[] = [];

      chromeHandle = await launchHeadlessChrome({
        chromePath: fakeChromePath,
        tmpRoot: chromeTmpRoot,
        debugPort: 0,
        signal: AbortSignal.timeout(8_500),
        spawnProcess: (command, args, spawnOptions) => {
          spawnedCommand = command;
          spawnedArgs = args;
          const child = nodeChildProcess.spawn(
            process.execPath,
            ['-e', fakeChromeScript],
            spawnOptions,
          );
          if (typeof child.pid === 'number') {
            chromePid = child.pid;
          }
          return child;
        },
      });

      chromePid = chromeHandle.pid;
      const profileDir = chromeHandle.profileDir;
      const debugPort = chromeHandle.debugPort;
      expect(spawnedCommand).toBe(fakeChromePath);
      expect(spawnedArgs).toContain('--remote-debugging-port=0');
      expect(spawnedArgs).toContain(`--user-data-dir=${profileDir}`);
      expect(debugPort).toBe(heldDevToolsPort);
      expect(chromeHandle.isAlive()).toBe(true);
      expect(existsSync(profileDir)).toBe(true);
      writeFileSync(join(profileDir, 'profile-marker.txt'), 'ok', 'utf8');

      chromeStopInitiated = true;
      let chromeFirstSettled = false;
      let chromeSecondSettled = false;
      let chromeFirstWasSettledWhenSecondSettled: boolean | null = null;
      let chromePortStillOpenWhenSecondSettled: boolean | null = null;
      let profileDirExistedWhenSecondSettled: boolean | null = null;

      const chromeStop1 = chromeHandle.stop().then(() => {
        chromeFirstSettled = true;
      });
      const chromeStop2 = chromeHandle.stop().then(() => {
        chromeSecondSettled = true;
        chromeFirstWasSettledWhenSecondSettled = chromeFirstSettled;
        chromePortStillOpenWhenSecondSettled = !chromeHoldServerClosed;
        profileDirExistedWhenSecondSettled = existsSync(profileDir);
      });

      expect(chromeHandle.isAlive()).toBe(false);
      const observedChromeProbes = await waitForSignalPromise(twoChromeProbesObserved, 2_500);
      expect(observedChromeProbes).toBe(true);
      expect(chromePostStopProbeCount).toBeGreaterThanOrEqual(2);
      expect(chromeFirstSettled).toBe(false);
      expect(chromeSecondSettled).toBe(false);
      expect(existsSync(profileDir)).toBe(true);

      chromeHoldServerClosed = true;
      await chromeHoldServer.close();
      await Promise.all([chromeStop1, chromeStop2]);

      expect(chromeFirstSettled).toBe(true);
      expect(chromeSecondSettled).toBe(true);
      expect(chromeFirstWasSettledWhenSecondSettled).toBe(true);
      expect(chromePortStillOpenWhenSecondSettled).toBe(false);
      expect(profileDirExistedWhenSecondSettled).toBe(false);
      expect(existsSync(profileDir)).toBe(false);
      expect(await waitForProcessExit(chromePid)).toBe(true);
      expect(await isPortListening(debugPort)).toBe(false);

      // Post-completion idempotency
      await chromeHandle.stop();
      chromeHandle = null;
    } finally {
      if (chromeHoldServer !== null && !chromeHoldServerClosed) {
        chromeHoldServerClosed = true;
        await chromeHoldServer.close();
      }
      if (chromeHandle !== null) {
        await chromeHandle.stop();
        chromeHandle = null;
      }
      if (chromePid !== null && isProcessAlive(chromePid)) {
        killProcessTree(chromePid);
      }
      rmSync(chromeTmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }, 30_000);

  it('[R100-2] launchHeadlessChrome reassembles multi-byte UTF-8 stderr chunks via streaming TextDecoder', async () => {
    const chromeTmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r100-2-chrome-utf8-'));
    const fakeChromePath = join(chromeTmpRoot, 'nonexistent-chrome-binary.exe');
    const expectedMarker = '灰潮-🚀-UTF8-OK';
    const rawUtf8Bytes = new TextEncoder().encode(`${expectedMarker}\n`);
    // Split across BOTH a 3-byte sequence ('灰' = E7 81 B0) and a 4-byte sequence
    // ('🚀' = F0 9F 9A 80) so non-streaming per-chunk TextDecoder decoding emits U+FFFD.
    const chunk1Bytes = Array.from(rawUtf8Bytes.subarray(0, 2));
    const chunk2Bytes = Array.from(rawUtf8Bytes.subarray(2, 9));
    const chunk3Bytes = Array.from(rawUtf8Bytes.subarray(9));
    const chunkEnds = [2, 9, rawUtf8Bytes.length] as const;

    let syncServer: ManagedHttpServer | null = null;
    const childRef: { current: nodeChildProcess.ChildProcess | null } = { current: null };
    let spawnedPid: number | null = null;
    let capturedProfileDir: string | null = null;
    let observerAttached = false;
    let receivedBytes = 0;
    let stderrChunkEvents = 0;
    const pendingStepWaiters = new Map<number, () => void>();

    const flushReadyWaiters = (): void => {
      for (const [requiredBytes, respond] of pendingStepWaiters.entries()) {
        if (receivedBytes >= requiredBytes) {
          pendingStepWaiters.delete(requiredBytes);
          respond();
        }
      }
    };

    try {
      syncServer = createManagedHttpServer((req, res) => {
        const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        const step = Number(parsedUrl.searchParams.get('step') ?? '0');
        const sendOk = (): void => {
          res.writeHead(200, { Connection: 'close' });
          res.end('ok');
        };
        if (step === 0) {
          // By the time the child boots and hits step=0, launchHeadlessChrome has already
          // attached its stderr 'data' listener, so attaching our observer here runs after it.
          const activeStderr = childRef.current?.stderr ?? null;
          if (!observerAttached && activeStderr !== null) {
            observerAttached = true;
            activeStderr.on('data', (chunk) => {
              stderrChunkEvents += 1;
              receivedBytes +=
                typeof chunk === 'string' ? new TextEncoder().encode(chunk).length : chunk.length;
              flushReadyWaiters();
            });
          }
          sendOk();
          return;
        }
        const requiredBytes = chunkEnds[step - 1] ?? rawUtf8Bytes.length;
        if (receivedBytes >= requiredBytes) {
          sendOk();
          return;
        }
        pendingStepWaiters.set(requiredBytes, sendOk);
      });

      const syncPort = await syncServer.listen(0);
      const childScript = [
        "const http = require('node:http');",
        `const chunks = [${JSON.stringify(chunk1Bytes)}, ${JSON.stringify(chunk2Bytes)}, ${JSON.stringify(chunk3Bytes)}].map((bytes) => Buffer.from(bytes));`,
        'function ping(step, next) {',
        `  http.get('http://127.0.0.1:${syncPort}/?step=' + step, (res) => {`,
        '    res.resume();',
        "    res.on('end', next);",
        '  });',
        '}',
        'ping(0, () => {',
        '  process.stderr.write(chunks[0]);',
        '  ping(1, () => {',
        '    process.stderr.write(chunks[1]);',
        '    ping(2, () => {',
        '      process.stderr.write(chunks[2]);',
        '      ping(3, () => {',
        '        process.exit(1);',
        '      });',
        '    });',
        '  });',
        '});',
      ].join('\n');

      let caughtError: unknown = null;
      try {
        await launchHeadlessChrome({
          chromePath: fakeChromePath,
          tmpRoot: chromeTmpRoot,
          debugPort: 0,
          signal: AbortSignal.timeout(8_500),
          spawnProcess: (_command, args, spawnOptions) => {
            const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir='));
            if (userDataArg !== undefined) {
              capturedProfileDir = userDataArg.slice('--user-data-dir='.length);
            }
            const child = nodeChildProcess.spawn(
              process.execPath,
              ['-e', childScript],
              spawnOptions,
            );
            childRef.current = child;
            if (typeof child.pid === 'number') {
              spawnedPid = child.pid;
            }
            return child;
          },
        });
      } catch (err) {
        caughtError = err;
      }

      expect(caughtError).toBeInstanceOf(Error);
      const errMessage = caughtError instanceof Error ? caughtError.message : '';
      expect(stderrChunkEvents).toBeGreaterThanOrEqual(3);
      expect(errMessage).toContain('Headless Chrome exited immediately on startup (code=1');
      expect(errMessage).toContain(expectedMarker);
      expect(errMessage).not.toContain('\uFFFD');
      expect(capturedProfileDir).not.toBeNull();
      expect(existsSync(capturedProfileDir!)).toBe(false);
    } finally {
      for (const respond of pendingStepWaiters.values()) {
        respond();
      }
      pendingStepWaiters.clear();
      if (syncServer !== null) {
        await syncServer.close();
      }
      if (spawnedPid !== null && isProcessAlive(spawnedPid)) {
        killProcessTree(spawnedPid);
      }
      rmSync(chromeTmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }, 15_000);

  it('[R101-3] probe abort harness shields pre-fetch TimeoutError stalls without masking caller aborts and couples live-poll retry widening to server arrival', async () => {
    // 1. Pre-fetch expired TimeoutError while callerSignal is still live MUST refresh and keep
    //    live caller abort propagation intact.
    const liveCaller = new AbortController();
    const expiredTimeout = AbortSignal.timeout(1);
    await new Promise<void>((resolveExpired) => {
      if (expiredTimeout.aborted) {
        resolveExpired();
        return;
      }
      expiredTimeout.addEventListener('abort', () => resolveExpired(), { once: true });
    });
    const preFetchExpiredComposite = AbortSignal.any([expiredTimeout, liveCaller.signal]);
    expect(preFetchExpiredComposite.aborted).toBe(true);
    expect(isTimeoutErrorReason(preFetchExpiredComposite.reason)).toBe(true);
    expect(liveCaller.signal.aborted).toBe(false);

    const refreshedInit = refreshNonAbortedProbeSignalInit(
      { signal: preFetchExpiredComposite },
      liveCaller.signal,
      5_000,
    );
    const refreshedSignal = refreshedInit?.signal instanceof AbortSignal ? refreshedInit.signal : null;
    expect(refreshedSignal).not.toBeNull();
    expect(refreshedSignal).not.toBe(preFetchExpiredComposite);
    expect(refreshedSignal).not.toBe(liveCaller.signal);
    expect(refreshedSignal!.aborted).toBe(false);

    const liveCancelReason = new Error('r101-3 live caller cancel');
    liveCaller.abort(liveCancelReason);
    expect(refreshedSignal!.aborted).toBe(true);
    expect(refreshedSignal!.reason).toBe(liveCancelReason);

    // 2. Caller already aborted with Error MUST NEVER be refreshed.
    const abortedCaller = new AbortController();
    const callerAbortErr = new Error('r101-3 caller already aborted');
    abortedCaller.abort(callerAbortErr);
    const callerAbortedComposite = AbortSignal.any([
      AbortSignal.timeout(500),
      abortedCaller.signal,
    ]);
    const unrefreshedCallerInit: RequestInit = { signal: callerAbortedComposite };
    expect(
      refreshNonAbortedProbeSignalInit(unrefreshedCallerInit, abortedCaller.signal, 5_000),
    ).toBe(unrefreshedCallerInit);

    // 3. Caller already aborted with a DOMException TimeoutError MUST STILL NEVER be refreshed.
    const timeoutAbortedCaller = new AbortController();
    timeoutAbortedCaller.abort(new DOMException('caller timeout', 'TimeoutError'));
    const callerTimeoutComposite = AbortSignal.any([
      AbortSignal.timeout(500),
      timeoutAbortedCaller.signal,
    ]);
    const unrefreshedCallerTimeoutInit: RequestInit = { signal: callerTimeoutComposite };
    expect(
      refreshNonAbortedProbeSignalInit(
        unrefreshedCallerTimeoutInit,
        timeoutAbortedCaller.signal,
        5_000,
      ),
    ).toBe(unrefreshedCallerTimeoutInit);

    // 4. Non-TimeoutError abort on originalSignal while callerSignal is live MUST NOT be refreshed.
    const liveCaller2 = new AbortController();
    const unrelatedAborter = new AbortController();
    unrelatedAborter.abort(new Error('r101-3 unrelated abort'));
    const nonTimeoutComposite = AbortSignal.any([unrelatedAborter.signal, liveCaller2.signal]);
    const unrefreshedNonTimeoutInit: RequestInit = { signal: nonTimeoutComposite };
    expect(
      refreshNonAbortedProbeSignalInit(unrefreshedNonTimeoutInit, liveCaller2.signal, 5_000),
    ).toBe(unrefreshedNonTimeoutInit);

    // 5. Expired TimeoutError without a live callerSignal MUST NOT be refreshed.
    const unrefreshedNoCallerInit: RequestInit = { signal: expiredTimeout };
    expect(refreshNonAbortedProbeSignalInit(unrefreshedNoCallerInit, undefined, 5_000)).toBe(
      unrefreshedNoCallerInit,
    );

    // 6. Non-aborted originalSignal when callerSignal is already aborted (e.g. stop() ownership
    //    probe after caller abort) MUST still refresh to a fresh non-aborted timeout signal.
    const ownershipRawSignal = AbortSignal.timeout(1_000);
    const refreshedOwnership = refreshNonAbortedProbeSignalInit(
      { signal: ownershipRawSignal },
      abortedCaller.signal,
      5_000,
    );
    expect(refreshedOwnership?.signal).toBeInstanceOf(AbortSignal);
    expect(refreshedOwnership?.signal).not.toBe(ownershipRawSignal);
    expect(refreshedOwnership?.signal?.aborted).toBe(false);

    // 7. Server-arrival-coupled live-poll retry widening keeps Probe #1 AND any retry after a
    //    pre-arrival timeout un-widened at 1500ms until server observes Probe #1 arrival, then
    //    widens Probe #2+ to 5000ms, while always widening stop()'s 1000ms ownership probe (and
    //    recording exact raw 1000ms / 1500ms values).
    let livePollProbeRequests = 0;
    const retryObserver = createProbeAbortSignalObserver({
      widenPredicate: createLivePollRetryWidenPredicate(() => livePollProbeRequests),
      widenedTimeoutMs: 5_000,
    });
    try {
      const attempt1 = AbortSignal.timeout(1_500);
      expect(retryObserver.timeoutMsBySignal.get(attempt1)).toBe(1_500);
      expect(retryObserver.appliedTimeoutMsBySignal.get(attempt1)).toBe(1_500);

      // Simulate Attempt #1 expiring pre-arrival (livePollProbeRequests remains 0): Attempt #2
      // MUST remain un-widened at 1500ms so it is never stranded for 5000ms in probe #1 slot.
      const attempt2AfterPreArrivalTimeout = AbortSignal.timeout(1_500);
      expect(retryObserver.timeoutMsBySignal.get(attempt2AfterPreArrivalTimeout)).toBe(1_500);
      expect(retryObserver.appliedTimeoutMsBySignal.get(attempt2AfterPreArrivalTimeout)).toBe(
        1_500,
      );

      // Server receives Probe #1 -> subsequent Probe #2+ MUST be widened to 5000ms.
      livePollProbeRequests = 1;
      const attempt3AfterProbe1Arrival = AbortSignal.timeout(1_500);
      expect(retryObserver.timeoutMsBySignal.get(attempt3AfterProbe1Arrival)).toBe(1_500);
      expect(retryObserver.appliedTimeoutMsBySignal.get(attempt3AfterProbe1Arrival)).toBe(5_000);

      // stop()'s 1000ms ownership probe MUST be widened to 5000ms while recording raw 1000ms.
      const ownershipTimeout = AbortSignal.timeout(1_000);
      expect(retryObserver.timeoutMsBySignal.get(ownershipTimeout)).toBe(1_000);
      expect(retryObserver.appliedTimeoutMsBySignal.get(ownershipTimeout)).toBe(5_000);
      expect(retryObserver.observedTimeoutsMs).toContain(1_000);

      // Unrelated timeouts (e.g. 500ms / 2000ms) remain untouched.
      const warmingTimeout = AbortSignal.timeout(500);
      expect(retryObserver.appliedTimeoutMsBySignal.get(warmingTimeout)).toBe(500);
    } finally {
      retryObserver.restore();
    }

    // 8. Selective Probe #1 widening (`widenTimeoutsMs: [2_000]`) widens 2000ms initial probe
    //    while keeping <=500ms warming probes genuinely un-widened.
    const warmupObserver = createProbeAbortSignalObserver({
      widenTimeoutsMs: [2_000],
      widenedTimeoutMs: 5_000,
    });
    try {
      const initialProbeTimeout = AbortSignal.timeout(2_000);
      const warmingProbeTimeout = AbortSignal.timeout(500);
      expect(warmupObserver.timeoutMsBySignal.get(initialProbeTimeout)).toBe(2_000);
      expect(warmupObserver.appliedTimeoutMsBySignal.get(initialProbeTimeout)).toBe(5_000);
      expect(warmupObserver.timeoutMsBySignal.get(warmingProbeTimeout)).toBe(500);
      expect(warmupObserver.appliedTimeoutMsBySignal.get(warmingProbeTimeout)).toBe(500);
    } finally {
      warmupObserver.restore();
    }
  }, 10_000);

  it('[R102-4][R105-4][R107-5] launchHeadlessChrome awaits bounded stderr drain after exit before flushing TextDecoder (DI race + listener detach + stuck-pipe cap)', async () => {
    type StreamDataListener = (chunk: string | Uint8Array) => void;
    type StreamLifecycleListener = () => void;
    type StreamEventListener = StreamDataListener | StreamLifecycleListener;

    interface FakeReadableStream {
      readableEnded: boolean;
      destroyed: boolean;
      on(event: 'data', listener: StreamDataListener): FakeReadableStream;
      once(event: 'end' | 'close', listener: StreamLifecycleListener): FakeReadableStream;
      off?(event: 'data' | 'end' | 'close', listener: StreamEventListener): FakeReadableStream;
      removeListener(
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
      ): FakeReadableStream;
      getDataListenerCount(): number;
      getEndListenerCount(): number;
      getCloseListenerCount(): number;
      getOffCallCount(): number;
      getRemoveListenerCallCount(): number;
      emitData(chunk: string | Uint8Array): void;
      emitEnd(): void;
      emitClose(): void;
    }

    const createFakeReadableStream = (
      options?: { readonly omitOff?: boolean },
    ): FakeReadableStream => {
      const dataListeners = new Set<StreamDataListener>();
      const endListeners = new Set<StreamLifecycleListener>();
      const closeListeners = new Set<StreamLifecycleListener>();
      let offCallCount = 0;
      let removeListenerCallCount = 0;

      const detach = (
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
        via: 'off' | 'removeListener',
      ): void => {
        if (via === 'off') {
          offCallCount += 1;
        } else {
          removeListenerCallCount += 1;
        }
        if (event === 'data') {
          dataListeners.delete(listener as StreamDataListener);
        } else if (event === 'end') {
          endListeners.delete(listener as StreamLifecycleListener);
        } else {
          closeListeners.delete(listener as StreamLifecycleListener);
        }
      };

      const offFn = (
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
      ): FakeReadableStream => {
        detach(event, listener, 'off');
        return stream;
      };

      const removeListenerFn = (
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
      ): FakeReadableStream => {
        detach(event, listener, 'removeListener');
        return stream;
      };

      const stream: FakeReadableStream = {
        readableEnded: false,
        destroyed: false,
        on(event, listener) {
          if (event === 'data') {
            dataListeners.add(listener);
          }
          return stream;
        },
        once(event, listener) {
          if (event === 'end') {
            endListeners.add(listener);
          } else {
            closeListeners.add(listener);
          }
          return stream;
        },
        removeListener: removeListenerFn,
        ...(options?.omitOff === true ? {} : { off: offFn }),
        getDataListenerCount() {
          return dataListeners.size;
        },
        getEndListenerCount() {
          return endListeners.size;
        },
        getCloseListenerCount() {
          return closeListeners.size;
        },
        getOffCallCount() {
          return offCallCount;
        },
        getRemoveListenerCallCount() {
          return removeListenerCallCount;
        },
        emitData(chunk) {
          for (const listener of [...dataListeners]) {
            listener(chunk);
          }
        },
        emitEnd() {
          stream.readableEnded = true;
          const snapshot = [...endListeners];
          endListeners.clear();
          for (const listener of snapshot) {
            listener();
          }
        },
        emitClose() {
          stream.destroyed = true;
          const snapshot = [...closeListeners];
          closeListeners.clear();
          for (const listener of snapshot) {
            listener();
          }
        },
      };
      return stream;
    };

    type ChildExitCloseListener = (code: number | null, signal: string | null) => void;
    type ChildErrorListener = (err: Error) => void;
    type ChildEventListener = ChildExitCloseListener | ChildErrorListener;

    interface FakeChildProcess extends nodeChildProcess.ChildProcess {
      readonly fakeStderr: FakeReadableStream;
      getExitListenerCount(): number;
      getCloseListenerCount(): number;
      getCloseOffCallCount(): number;
      getCloseRemoveListenerCallCount(): number;
      getCloseDetachedCount(): number;
      emitExit(code: number | null, signal: string | null): void;
      emitClose(code: number | null, signal: string | null): void;
    }

    const createFakeChild = (
      onExitListenerAttached: (child: FakeChildProcess) => void,
      options?: { readonly omitOff?: boolean },
    ): FakeChildProcess => {
      const fakeStderr = createFakeReadableStream(options);
      const exitListeners = new Set<ChildExitCloseListener>();
      const errorListeners = new Set<ChildErrorListener>();
      const closeListeners = new Set<ChildExitCloseListener>();
      const exitWrappersByOriginal = new Map<ChildExitCloseListener, Set<ChildExitCloseListener>>();
      const errorWrappersByOriginal = new Map<ChildErrorListener, Set<ChildErrorListener>>();
      const closeWrappersByOriginal = new Map<
        ChildExitCloseListener,
        Set<ChildExitCloseListener>
      >();
      let currentExitCode: number | null = null;
      let killed = false;
      let closeOffCallCount = 0;
      let closeRemoveListenerCallCount = 0;
      let closeDetachedCount = 0;

      const registerOnceWrapper = <L>(
        wrappersByOriginal: Map<L, Set<L>>,
        original: L,
        wrapped: L,
      ): void => {
        let wrappers = wrappersByOriginal.get(original);
        if (wrappers === undefined) {
          wrappers = new Set<L>();
          wrappersByOriginal.set(original, wrappers);
        }
        wrappers.add(wrapped);
      };

      const unregisterOnceWrapper = <L>(
        wrappersByOriginal: Map<L, Set<L>>,
        original: L,
        wrapped: L,
      ): void => {
        const wrappers = wrappersByOriginal.get(original);
        if (wrappers === undefined) {
          return;
        }
        wrappers.delete(wrapped);
        if (wrappers.size === 0) {
          wrappersByOriginal.delete(original);
        }
      };

      const removeMatchingListener = <L>(
        listeners: Set<L>,
        wrappersByOriginal: Map<L, Set<L>>,
        listener: L,
      ): boolean => {
        let removed = listeners.delete(listener);
        const wrappers = wrappersByOriginal.get(listener);
        if (wrappers !== undefined) {
          for (const wrapped of wrappers) {
            if (listeners.delete(wrapped)) {
              removed = true;
            }
          }
          wrappersByOriginal.delete(listener);
        }
        return removed;
      };

      const detachListener = (
        event: 'exit' | 'error' | 'close',
        listener: ChildEventListener,
        via: 'off' | 'removeListener',
      ): void => {
        if (event === 'close') {
          if (via === 'off') {
            closeOffCallCount += 1;
          } else {
            closeRemoveListenerCallCount += 1;
          }
          if (
            removeMatchingListener(
              closeListeners,
              closeWrappersByOriginal,
              listener as ChildExitCloseListener,
            )
          ) {
            closeDetachedCount += 1;
          }
        } else if (event === 'exit') {
          removeMatchingListener(
            exitListeners,
            exitWrappersByOriginal,
            listener as ChildExitCloseListener,
          );
        } else {
          removeMatchingListener(
            errorListeners,
            errorWrappersByOriginal,
            listener as ChildErrorListener,
          );
        }
      };

      const offFn = (
        event: 'exit' | 'error' | 'close',
        listener: ChildEventListener,
      ): FakeChildProcess => {
        detachListener(event, listener, 'off');
        return child;
      };

      const removeListenerFn = (
        event: 'exit' | 'error' | 'close',
        listener: ChildEventListener,
      ): FakeChildProcess => {
        detachListener(event, listener, 'removeListener');
        return child;
      };

      const child: FakeChildProcess = {
        get pid() {
          return undefined;
        },
        get exitCode() {
          return currentExitCode;
        },
        get killed() {
          return killed;
        },
        stdout: null,
        stderr: fakeStderr,
        fakeStderr,
        kill() {
          killed = true;
          return true;
        },
        on(event: 'exit' | 'error' | 'close', listener: ChildEventListener) {
          if (event === 'exit') {
            exitListeners.add(listener as ChildExitCloseListener);
          } else if (event === 'close') {
            closeListeners.add(listener as ChildExitCloseListener);
          } else {
            errorListeners.add(listener as ChildErrorListener);
          }
          return child;
        },
        once(event: 'exit' | 'error' | 'close', listener: ChildEventListener) {
          if (event === 'exit') {
            const fn = listener as ChildExitCloseListener;
            const wrapped: ChildExitCloseListener = (code, signal) => {
              exitListeners.delete(wrapped);
              unregisterOnceWrapper(exitWrappersByOriginal, fn, wrapped);
              fn(code, signal);
            };
            exitListeners.add(wrapped);
            registerOnceWrapper(exitWrappersByOriginal, fn, wrapped);
            onExitListenerAttached(child);
          } else if (event === 'close') {
            const fn = listener as ChildExitCloseListener;
            const wrapped: ChildExitCloseListener = (code, signal) => {
              closeListeners.delete(wrapped);
              unregisterOnceWrapper(closeWrappersByOriginal, fn, wrapped);
              fn(code, signal);
            };
            closeListeners.add(wrapped);
            registerOnceWrapper(closeWrappersByOriginal, fn, wrapped);
          } else {
            const fn = listener as ChildErrorListener;
            const wrapped: ChildErrorListener = (err) => {
              errorListeners.delete(wrapped);
              unregisterOnceWrapper(errorWrappersByOriginal, fn, wrapped);
              fn(err);
            };
            errorListeners.add(wrapped);
            registerOnceWrapper(errorWrappersByOriginal, fn, wrapped);
          }
          return child;
        },
        removeListener: removeListenerFn,
        ...(options?.omitOff === true ? {} : { off: offFn }),
        getExitListenerCount(): number {
          return exitListeners.size;
        },
        getCloseListenerCount(): number {
          return closeListeners.size;
        },
        getCloseOffCallCount(): number {
          return closeOffCallCount;
        },
        getCloseRemoveListenerCallCount(): number {
          return closeRemoveListenerCallCount;
        },
        getCloseDetachedCount(): number {
          return closeDetachedCount;
        },
        emitExit(code: number | null, signal: string | null): void {
          currentExitCode = code;
          for (const listener of [...exitListeners]) {
            listener(code, signal);
          }
        },
        emitClose(code: number | null, signal: string | null): void {
          for (const listener of [...closeListeners]) {
            listener(code, signal);
          }
        },
      } as unknown as FakeChildProcess;
      return child;
    };

    const chromeTmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r102-4-chrome-di-'));
    const fakeChromePath = join(chromeTmpRoot, 'nonexistent-chrome-binary.exe');

    try {
      // 1. [R105-4] Deterministic exit-before-stderr-drain race (zero wall-clock timer race):
      //    chunk 1 carries the first 2 bytes of 3-byte UTF-8 '灰' (0xE7 0x81), child emits 'exit'
      //    synchronously while stderr remains open, and launchHeadlessChrome must stay suspended
      //    across a 16-tick microtask barrier until chunk 2 + stderr 'end' arrive.
      const expectedMarker = '灰潮-启动失败-STDERR-DRAIN-OK';
      const rawBytes = new TextEncoder().encode(`${expectedMarker}\n`);
      const chunk1 = rawBytes.subarray(0, 2);
      const chunk2 = rawBytes.subarray(2);
      let raceChild: FakeChildProcess | null = null;
      let raceSpawnCount = 0;
      let capturedProfileDir: string | null = null;
      let caughtRaceError: unknown = null;
      let raceSettled = false;
      const raceTimeoutSignal = AbortSignal.timeout(8_500);

      const racePromise = launchHeadlessChrome({
        chromePath: fakeChromePath,
        tmpRoot: chromeTmpRoot,
        debugPort: 0,
        signal: raceTimeoutSignal,
        spawnProcess: (_command, args) => {
          raceSpawnCount += 1;
          const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir='));
          if (userDataArg !== undefined) {
            capturedProfileDir = userDataArg.slice('--user-data-dir='.length);
          }
          return createFakeChild((child) => {
            raceChild = child;
            child.fakeStderr.emitData(chunk1);
            child.emitExit(1, null);
          });
        },
      });
      const raceCompletion = racePromise.then(
        () => {
          raceSettled = true;
        },
        (err: unknown) => {
          caughtRaceError = err;
          raceSettled = true;
        },
      );

      // Pure microtask barrier (16 ticks, >2x the async drain chain, zero timer advancement):
      // launchHeadlessChrome must remain suspended in awaitBoundedDrain while stderr is open,
      // with 'exit' already consumed and the child 'close' drain listener still registered.
      await flushMicrotasks(16);
      expect(raceSpawnCount).toBe(1);
      expect(raceChild).not.toBeNull();
      expect(raceSettled).toBe(false);
      expect(raceChild!.getExitListenerCount()).toBe(0);
      expect(raceChild!.getCloseListenerCount()).toBe(1);
      expect(raceChild!.getCloseOffCallCount()).toBe(0);
      expect(raceChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(raceChild!.getCloseDetachedCount()).toBe(0);
      expect(raceChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(raceChild!.fakeStderr.getEndListenerCount()).toBe(1);
      expect(raceChild!.fakeStderr.getCloseListenerCount()).toBe(1);

      // Emit chunk 2 + stderr 'end' BEFORE any 'close' event so detachChildCloseListener
      // genuinely detaches the active wrapped 'close' listener via child.off('close', finish).
      raceChild!.fakeStderr.emitData(chunk2);
      raceChild!.fakeStderr.emitEnd();
      expect(raceChild!.getCloseListenerCount()).toBe(0);
      expect(raceChild!.getCloseOffCallCount()).toBe(1);
      expect(raceChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(raceChild!.getCloseDetachedCount()).toBe(1);
      expect(raceChild!.getExitListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getOffCallCount()).toBeGreaterThanOrEqual(3);
      expect(raceChild!.fakeStderr.getRemoveListenerCallCount()).toBe(0);

      // Subsequent stream/child 'close' events must remain harmless no-ops.
      raceChild!.fakeStderr.emitClose();
      raceChild!.emitClose(1, null);
      expect(raceChild!.getCloseListenerCount()).toBe(0);
      expect(raceChild!.getCloseOffCallCount()).toBe(1);

      await flushMicrotasks(16);
      expect(raceSettled).toBe(true);
      await raceCompletion;
      expect(raceChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(raceChild!.getCloseListenerCount()).toBe(0);
      expect(raceTimeoutSignal.aborted).toBe(false);
      expect(caughtRaceError).toBeInstanceOf(Error);
      const raceMessage = caughtRaceError instanceof Error ? caughtRaceError.message : '';
      expect(raceMessage).toContain('Headless Chrome exited immediately on startup (code=1');
      expect(raceMessage).toContain(expectedMarker);
      expect(raceMessage).not.toContain('\uFFFD');
      expect(capturedProfileDir).not.toBeNull();
      expect(existsSync(capturedProfileDir!)).toBe(false);

      // 1b. [R105-4] Verify detachChildCloseListener also exercises the removeListener() fallback
      //     branch when a child emitter exposes removeListener without off.
      let fallbackChild: FakeChildProcess | null = null;
      let fallbackProfileDir: string | null = null;
      let caughtFallbackError: unknown = null;
      let fallbackSettled = false;
      const fallbackTimeoutSignal = AbortSignal.timeout(8_500);

      const fallbackPromise = launchHeadlessChrome({
        chromePath: fakeChromePath,
        tmpRoot: chromeTmpRoot,
        debugPort: 0,
        signal: fallbackTimeoutSignal,
        spawnProcess: (_command, args) => {
          const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir='));
          if (userDataArg !== undefined) {
            fallbackProfileDir = userDataArg.slice('--user-data-dir='.length);
          }
          return createFakeChild(
            (child) => {
              fallbackChild = child;
              child.fakeStderr.emitData(chunk1);
              child.emitExit(1, null);
            },
            { omitOff: true },
          );
        },
      });
      const fallbackCompletion = fallbackPromise.then(
        () => {
          fallbackSettled = true;
        },
        (err: unknown) => {
          caughtFallbackError = err;
          fallbackSettled = true;
        },
      );

      await flushMicrotasks(16);
      expect(fallbackChild).not.toBeNull();
      expect(fallbackSettled).toBe(false);
      expect(fallbackChild!.getExitListenerCount()).toBe(0);
      expect(fallbackChild!.getCloseListenerCount()).toBe(1);
      expect(fallbackChild!.getCloseOffCallCount()).toBe(0);
      expect(fallbackChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(fallbackChild!.getCloseDetachedCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(fallbackChild!.fakeStderr.getEndListenerCount()).toBe(1);
      expect(fallbackChild!.fakeStderr.getCloseListenerCount()).toBe(1);

      fallbackChild!.fakeStderr.emitData(chunk2);
      fallbackChild!.fakeStderr.emitEnd();
      expect(fallbackChild!.getCloseListenerCount()).toBe(0);
      expect(fallbackChild!.getCloseOffCallCount()).toBe(0);
      expect(fallbackChild!.getCloseRemoveListenerCallCount()).toBe(1);
      expect(fallbackChild!.getCloseDetachedCount()).toBe(1);
      expect(fallbackChild!.getExitListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getOffCallCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getRemoveListenerCallCount()).toBeGreaterThanOrEqual(3);

      fallbackChild!.fakeStderr.emitClose();
      fallbackChild!.emitClose(1, null);
      expect(fallbackChild!.getCloseListenerCount()).toBe(0);
      expect(fallbackChild!.getCloseOffCallCount()).toBe(0);
      expect(fallbackChild!.getCloseRemoveListenerCallCount()).toBe(1);
      await flushMicrotasks(16);
      expect(fallbackSettled).toBe(true);
      await fallbackCompletion;
      expect(fallbackChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(fallbackChild!.getCloseListenerCount()).toBe(0);
      expect(fallbackTimeoutSignal.aborted).toBe(false);
      expect(caughtFallbackError).toBeInstanceOf(Error);
      const fallbackMessage =
        caughtFallbackError instanceof Error ? caughtFallbackError.message : '';
      expect(fallbackMessage).toContain('Headless Chrome exited immediately on startup (code=1');
      expect(fallbackMessage).toContain(expectedMarker);
      expect(fallbackMessage).not.toContain('\uFFFD');
      expect(fallbackProfileDir).not.toBeNull();
      expect(existsSync(fallbackProfileDir!)).toBe(false);

      // 2. [R105-4] Bounded drain cap: if a grandchild keeps stderr open after child 'exit'
      //    without ever emitting 'end'/'close', launchHeadlessChrome stays suspended across
      //    microtasks, then rejects promptly at STDIO_DRAIN_BOUND_MS (before the outer 5s abort
      //    signal fires) with a single idempotent U+FFFD flush. Late post-cap stderr chunks and
      //    close events must remain throw-free, rejection-free no-ops that detach listeners cleanly.
      const stuckBytes = new Uint8Array([
        ...new TextEncoder().encode('chrome-stuck-pipe:'),
        0xe7,
        0x81,
      ]);
      const lateChunk2 = new Uint8Array([0xb0, ...new TextEncoder().encode('-late-after-cap\n')]);
      let stuckChild: FakeChildProcess | null = null;
      let stuckSpawnCount = 0;
      let caughtStuckError: unknown = null;
      let stuckSettled = false;
      let stuckProfileDir: string | null = null;
      const stuckTimeoutSignal = AbortSignal.timeout(5_000);

      const stuckPromise = launchHeadlessChrome({
        chromePath: fakeChromePath,
        tmpRoot: chromeTmpRoot,
        debugPort: 0,
        signal: stuckTimeoutSignal,
        spawnProcess: (_command, args) => {
          stuckSpawnCount += 1;
          const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir='));
          if (userDataArg !== undefined) {
            stuckProfileDir = userDataArg.slice('--user-data-dir='.length);
          }
          return createFakeChild((child) => {
            stuckChild = child;
            child.fakeStderr.emitData(stuckBytes);
            child.emitExit(1, null);
          });
        },
      });
      const stuckCompletion = stuckPromise.then(
        () => {
          stuckSettled = true;
        },
        (err: unknown) => {
          caughtStuckError = err;
          stuckSettled = true;
        },
      );

      await flushMicrotasks(16);
      expect(stuckSpawnCount).toBe(1);
      expect(stuckChild).not.toBeNull();
      expect(stuckSettled).toBe(false);
      expect(stuckChild!.getExitListenerCount()).toBe(0);
      expect(stuckChild!.getCloseListenerCount()).toBe(1);
      expect(stuckChild!.getCloseOffCallCount()).toBe(0);
      expect(stuckChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(stuckChild!.getCloseDetachedCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(stuckChild!.fakeStderr.getEndListenerCount()).toBe(1);
      expect(stuckChild!.fakeStderr.getCloseListenerCount()).toBe(1);

      await stuckCompletion;
      expect(stuckSettled).toBe(true);
      expect(stuckTimeoutSignal.aborted).toBe(false);
      expect(caughtStuckError).toBeInstanceOf(Error);
      const stuckMessage = caughtStuckError instanceof Error ? caughtStuckError.message : '';
      expect(stuckMessage).toContain('Headless Chrome exited immediately on startup (code=1');
      expect(stuckMessage).toContain('chrome-stuck-pipe:\uFFFD');
      expect(stuckMessage).not.toContain('\uFFFD\uFFFD');
      expect(stuckMessage).not.toContain('late-after-cap');
      expect(stuckProfileDir).not.toBeNull();
      expect(existsSync(stuckProfileDir!)).toBe(false);

      // [R107-5] IMMEDIATELY after bounded drain cap rejection — and BEFORE any late stream or
      // child events fire — ALL stderr ('data'/'end'/'close') and child ('close') listeners must
      // already be detached so stuck pipes never leak listeners.
      expect(stuckChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getOffCallCount()).toBeGreaterThanOrEqual(3);
      expect(stuckChild!.fakeStderr.getRemoveListenerCallCount()).toBe(0);
      expect(stuckChild!.getCloseListenerCount()).toBe(0);
      expect(stuckChild!.getCloseOffCallCount()).toBe(1);
      expect(stuckChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(stuckChild!.getCloseDetachedCount()).toBe(1);
      expect(stuckChild!.getExitListenerCount()).toBe(0);

      // Post-cap late chunk2 / end / close idempotency: neither synchronous throws nor
      // unhandled rejections may occur, and remaining stream/child listeners stay detached cleanly.
      interface ProcessUnhandledRejectionEmitter {
        on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
        off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
      }
      const rejectionProcess = process as unknown as ProcessUnhandledRejectionEmitter;
      const unhandledRejections: unknown[] = [];
      const onUnhandledRejection = (reason: unknown): void => {
        unhandledRejections.push(reason);
      };
      rejectionProcess.on('unhandledRejection', onUnhandledRejection);
      try {
        expect(() => {
          stuckChild!.fakeStderr.emitData(lateChunk2);
          stuckChild!.fakeStderr.emitEnd();
        }).not.toThrow();
        expect(stuckChild!.fakeStderr.getDataListenerCount()).toBe(0);
        expect(stuckChild!.getCloseListenerCount()).toBe(0);
        expect(stuckChild!.getCloseOffCallCount()).toBe(1);
        expect(stuckChild!.getCloseDetachedCount()).toBe(1);
        expect(stuckChild!.getExitListenerCount()).toBe(0);
        expect(stuckChild!.fakeStderr.getEndListenerCount()).toBe(0);
        expect(stuckChild!.fakeStderr.getCloseListenerCount()).toBe(0);
        expect(() => {
          stuckChild!.fakeStderr.emitClose();
          stuckChild!.emitClose(1, null);
        }).not.toThrow();
        await flushMicrotasks(16);
        await new Promise<void>((resolveTurn) => setTimeout(resolveTurn, 0));
        expect(unhandledRejections).toEqual([]);
        const postCapStuckMessage =
          caughtStuckError instanceof Error ? caughtStuckError.message : '';
        expect(postCapStuckMessage).toBe(stuckMessage);
        expect(postCapStuckMessage).not.toContain('late-after-cap');
      } finally {
        rejectionProcess.off('unhandledRejection', onUnhandledRejection);
      }

      // 2b. [R107-5] Signal-aborted stuck-pipe drain with removeListener() fallback ({ omitOff: true }):
      //     aborting options.signal during awaitBoundedDrain detaches ALL stderr ('data'/'end'/'close')
      //     and child ('close') listeners immediately before any late events fire.
      let abortChild: FakeChildProcess | null = null;
      let caughtAbortError: unknown = null;
      let abortSettled = false;
      let abortProfileDir: string | null = null;
      const drainAbortController = new AbortController();

      const abortPromise = launchHeadlessChrome({
        chromePath: fakeChromePath,
        tmpRoot: chromeTmpRoot,
        debugPort: 0,
        signal: drainAbortController.signal,
        spawnProcess: (_command, args) => {
          const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir='));
          if (userDataArg !== undefined) {
            abortProfileDir = userDataArg.slice('--user-data-dir='.length);
          }
          return createFakeChild(
            (child) => {
              abortChild = child;
              child.fakeStderr.emitData(stuckBytes);
              child.emitExit(1, null);
            },
            { omitOff: true },
          );
        },
      });
      const abortCompletion = abortPromise.then(
        () => {
          abortSettled = true;
        },
        (err: unknown) => {
          caughtAbortError = err;
          abortSettled = true;
        },
      );

      await flushMicrotasks(16);
      expect(abortChild).not.toBeNull();
      expect(abortSettled).toBe(false);
      expect(abortChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(abortChild!.fakeStderr.getEndListenerCount()).toBe(1);
      expect(abortChild!.fakeStderr.getCloseListenerCount()).toBe(1);
      expect(abortChild!.getCloseListenerCount()).toBe(1);

      drainAbortController.abort(new Error('r107-5 chrome drain abort'));
      await abortCompletion;
      expect(abortSettled).toBe(true);
      expect(caughtAbortError).toBeInstanceOf(Error);
      expect(abortProfileDir).not.toBeNull();
      expect(existsSync(abortProfileDir!)).toBe(false);

      expect(abortChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(abortChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(abortChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(abortChild!.fakeStderr.getOffCallCount()).toBe(0);
      expect(abortChild!.fakeStderr.getRemoveListenerCallCount()).toBeGreaterThanOrEqual(3);
      expect(abortChild!.getCloseListenerCount()).toBe(0);
      expect(abortChild!.getCloseOffCallCount()).toBe(0);
      expect(abortChild!.getCloseRemoveListenerCallCount()).toBe(1);
      expect(abortChild!.getCloseDetachedCount()).toBe(1);
      expect(abortChild!.getExitListenerCount()).toBe(0);

      const abortUnhandledRejections: unknown[] = [];
      const onAbortUnhandledRejection = (reason: unknown): void => {
        abortUnhandledRejections.push(reason);
      };
      rejectionProcess.on('unhandledRejection', onAbortUnhandledRejection);
      try {
        expect(() => {
          abortChild!.fakeStderr.emitData(lateChunk2);
          abortChild!.fakeStderr.emitEnd();
          abortChild!.fakeStderr.emitClose();
          abortChild!.emitClose(1, null);
        }).not.toThrow();
        await flushMicrotasks(16);
        await new Promise<void>((resolveTurn) => setTimeout(resolveTurn, 0));
        expect(abortUnhandledRejections).toEqual([]);
      } finally {
        rejectionProcess.off('unhandledRejection', onAbortUnhandledRejection);
      }
    } finally {
      rmSync(chromeTmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }, 15_000);

  it('[R102-4] launchHeadlessChrome real-child fast exit after split UTF-8 stderr writes without sync barrier preserves complete UTF-8 diagnostics', async () => {
    const chromeTmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r102-4-chrome-real-'));
    const fakeChromePath = join(chromeTmpRoot, 'nonexistent-chrome-binary.exe');
    const expectedMarker = '灰潮-实进程-🚀-EXIT-OK';
    const rawBytes = new TextEncoder().encode(`${expectedMarker}\n`);
    // Split directly across 3-byte Chinese chars ('灰', '程') and 4-byte emoji ('🚀') with
    // immediate process.exit(1) and ZERO post-write HTTP sync barrier.
    const part1 = Array.from(rawBytes.subarray(0, 2));
    const part2 = Array.from(rawBytes.subarray(2, 14));
    const part3 = Array.from(rawBytes.subarray(14, 19));
    const part4 = Array.from(rawBytes.subarray(19));

    const childScript = [
      "const fs = require('node:fs');",
      `const parts = [${JSON.stringify(part1)}, ${JSON.stringify(part2)}, ${JSON.stringify(part3)}, ${JSON.stringify(part4)}].map((b) => Buffer.from(b));`,
      'for (const part of parts) { fs.writeSync(2, part); }',
      'process.exit(1);',
    ].join('\n');

    let spawnedPid: number | null = null;
    let capturedProfileDir: string | null = null;
    let caughtError: unknown = null;

    try {
      try {
        await launchHeadlessChrome({
          chromePath: fakeChromePath,
          tmpRoot: chromeTmpRoot,
          debugPort: 0,
          signal: AbortSignal.timeout(8_500),
          spawnProcess: (_command, args, spawnOptions) => {
            const userDataArg = args.find((arg) => arg.startsWith('--user-data-dir='));
            if (userDataArg !== undefined) {
              capturedProfileDir = userDataArg.slice('--user-data-dir='.length);
            }
            const child = nodeChildProcess.spawn(
              process.execPath,
              ['-e', childScript],
              spawnOptions,
            );
            if (typeof child.pid === 'number') {
              spawnedPid = child.pid;
            }
            return child;
          },
        });
      } catch (err) {
        caughtError = err;
      }

      expect(caughtError).toBeInstanceOf(Error);
      const errMessage = caughtError instanceof Error ? caughtError.message : '';
      expect(errMessage).toContain('Headless Chrome exited immediately on startup (code=1');
      expect(errMessage).toContain(expectedMarker);
      expect(errMessage).not.toContain('\uFFFD');
      expect(capturedProfileDir).not.toBeNull();
      expect(existsSync(capturedProfileDir!)).toBe(false);
    } finally {
      if (spawnedPid !== null && isProcessAlive(spawnedPid)) {
        killProcessTree(spawnedPid);
      }
      rmSync(chromeTmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }, 15_000);

  it('[R102-4][R103-3][R107-5] ensureViteServer flushes streaming TextDecoder and drains stdio after early exit (DI race + listener detach + stuck-pipe cap + real child)', async () => {
    type StreamDataListener = (chunk: string | Uint8Array) => void;
    type StreamLifecycleListener = () => void;
    type StreamEventListener = StreamDataListener | StreamLifecycleListener;

    interface FakeReadableStream {
      readableEnded: boolean;
      destroyed: boolean;
      on(event: 'data', listener: StreamDataListener): FakeReadableStream;
      once(event: 'end' | 'close', listener: StreamLifecycleListener): FakeReadableStream;
      off?(event: 'data' | 'end' | 'close', listener: StreamEventListener): FakeReadableStream;
      removeListener(
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
      ): FakeReadableStream;
      getDataListenerCount(): number;
      getEndListenerCount(): number;
      getCloseListenerCount(): number;
      getOffCallCount(): number;
      getRemoveListenerCallCount(): number;
      emitData(chunk: string | Uint8Array): void;
      emitEnd(): void;
      emitClose(): void;
    }

    const createFakeReadableStream = (
      options?: { readonly omitOff?: boolean },
    ): FakeReadableStream => {
      const dataListeners = new Set<StreamDataListener>();
      const endListeners = new Set<StreamLifecycleListener>();
      const closeListeners = new Set<StreamLifecycleListener>();
      let offCallCount = 0;
      let removeListenerCallCount = 0;

      const detach = (
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
        via: 'off' | 'removeListener',
      ): void => {
        if (via === 'off') {
          offCallCount += 1;
        } else {
          removeListenerCallCount += 1;
        }
        if (event === 'data') {
          dataListeners.delete(listener as StreamDataListener);
        } else if (event === 'end') {
          endListeners.delete(listener as StreamLifecycleListener);
        } else {
          closeListeners.delete(listener as StreamLifecycleListener);
        }
      };

      const offFn = (
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
      ): FakeReadableStream => {
        detach(event, listener, 'off');
        return stream;
      };

      const removeListenerFn = (
        event: 'data' | 'end' | 'close',
        listener: StreamEventListener,
      ): FakeReadableStream => {
        detach(event, listener, 'removeListener');
        return stream;
      };

      const stream: FakeReadableStream = {
        readableEnded: false,
        destroyed: false,
        on(event, listener) {
          if (event === 'data') {
            dataListeners.add(listener);
          }
          return stream;
        },
        once(event, listener) {
          if (event === 'end') {
            endListeners.add(listener);
          } else {
            closeListeners.add(listener);
          }
          return stream;
        },
        removeListener: removeListenerFn,
        ...(options?.omitOff === true ? {} : { off: offFn }),
        getDataListenerCount() {
          return dataListeners.size;
        },
        getEndListenerCount() {
          return endListeners.size;
        },
        getCloseListenerCount() {
          return closeListeners.size;
        },
        getOffCallCount() {
          return offCallCount;
        },
        getRemoveListenerCallCount() {
          return removeListenerCallCount;
        },
        emitData(chunk) {
          for (const listener of [...dataListeners]) {
            listener(chunk);
          }
        },
        emitEnd() {
          stream.readableEnded = true;
          const snapshot = [...endListeners];
          endListeners.clear();
          for (const listener of snapshot) {
            listener();
          }
        },
        emitClose() {
          stream.destroyed = true;
          const snapshot = [...closeListeners];
          closeListeners.clear();
          for (const listener of snapshot) {
            listener();
          }
        },
      };
      return stream;
    };

    type ChildExitCloseListener = (code: number | null, signal: string | null) => void;
    type ChildErrorListener = (err: Error) => void;
    type ChildEventListener = ChildExitCloseListener | ChildErrorListener;

    interface FakeViteChildProcess extends nodeChildProcess.ChildProcess {
      readonly fakeStdout: FakeReadableStream;
      readonly fakeStderr: FakeReadableStream;
      getExitListenerCount(): number;
      getCloseListenerCount(): number;
      getCloseOffCallCount(): number;
      getCloseRemoveListenerCallCount(): number;
      getCloseDetachedCount(): number;
      emitExit(code: number | null, signal: string | null): void;
      emitClose(code: number | null, signal: string | null): void;
    }

    const createFakeViteChild = (
      onExitListenerAttached: (child: FakeViteChildProcess) => void,
      options?: { readonly omitOff?: boolean },
    ): FakeViteChildProcess => {
      const fakeStdout = createFakeReadableStream(options);
      const fakeStderr = createFakeReadableStream(options);
      const exitListeners = new Set<ChildExitCloseListener>();
      const errorListeners = new Set<ChildErrorListener>();
      const closeListeners = new Set<ChildExitCloseListener>();
      const exitWrappersByOriginal = new Map<ChildExitCloseListener, Set<ChildExitCloseListener>>();
      const errorWrappersByOriginal = new Map<ChildErrorListener, Set<ChildErrorListener>>();
      const closeWrappersByOriginal = new Map<
        ChildExitCloseListener,
        Set<ChildExitCloseListener>
      >();
      let currentExitCode: number | null = null;
      let killed = false;
      let closeOffCallCount = 0;
      let closeRemoveListenerCallCount = 0;
      let closeDetachedCount = 0;

      const registerOnceWrapper = <L>(
        wrappersByOriginal: Map<L, Set<L>>,
        original: L,
        wrapped: L,
      ): void => {
        let wrappers = wrappersByOriginal.get(original);
        if (wrappers === undefined) {
          wrappers = new Set<L>();
          wrappersByOriginal.set(original, wrappers);
        }
        wrappers.add(wrapped);
      };

      const unregisterOnceWrapper = <L>(
        wrappersByOriginal: Map<L, Set<L>>,
        original: L,
        wrapped: L,
      ): void => {
        const wrappers = wrappersByOriginal.get(original);
        if (wrappers === undefined) {
          return;
        }
        wrappers.delete(wrapped);
        if (wrappers.size === 0) {
          wrappersByOriginal.delete(original);
        }
      };

      const removeMatchingListener = <L>(
        listeners: Set<L>,
        wrappersByOriginal: Map<L, Set<L>>,
        listener: L,
      ): boolean => {
        let removed = listeners.delete(listener);
        const wrappers = wrappersByOriginal.get(listener);
        if (wrappers !== undefined) {
          for (const wrapped of wrappers) {
            if (listeners.delete(wrapped)) {
              removed = true;
            }
          }
          wrappersByOriginal.delete(listener);
        }
        return removed;
      };

      const detachListener = (
        event: 'exit' | 'error' | 'close',
        listener: ChildEventListener,
        via: 'off' | 'removeListener',
      ): void => {
        if (event === 'close') {
          if (via === 'off') {
            closeOffCallCount += 1;
          } else {
            closeRemoveListenerCallCount += 1;
          }
          if (
            removeMatchingListener(
              closeListeners,
              closeWrappersByOriginal,
              listener as ChildExitCloseListener,
            )
          ) {
            closeDetachedCount += 1;
          }
        } else if (event === 'exit') {
          removeMatchingListener(
            exitListeners,
            exitWrappersByOriginal,
            listener as ChildExitCloseListener,
          );
        } else {
          removeMatchingListener(
            errorListeners,
            errorWrappersByOriginal,
            listener as ChildErrorListener,
          );
        }
      };

      const offFn = (
        event: 'exit' | 'error' | 'close',
        listener: ChildEventListener,
      ): FakeViteChildProcess => {
        detachListener(event, listener, 'off');
        return child;
      };

      const removeListenerFn = (
        event: 'exit' | 'error' | 'close',
        listener: ChildEventListener,
      ): FakeViteChildProcess => {
        detachListener(event, listener, 'removeListener');
        return child;
      };

      const child: FakeViteChildProcess = {
        get pid() {
          return undefined;
        },
        get exitCode() {
          return currentExitCode;
        },
        get killed() {
          return killed;
        },
        stdout: fakeStdout,
        stderr: fakeStderr,
        fakeStdout,
        fakeStderr,
        kill() {
          killed = true;
          return true;
        },
        on(event: 'exit' | 'error' | 'close', listener: ChildEventListener) {
          if (event === 'exit') {
            exitListeners.add(listener as ChildExitCloseListener);
          } else if (event === 'close') {
            closeListeners.add(listener as ChildExitCloseListener);
          } else {
            errorListeners.add(listener as ChildErrorListener);
          }
          return child;
        },
        once(event: 'exit' | 'error' | 'close', listener: ChildEventListener) {
          if (event === 'exit') {
            const fn = listener as ChildExitCloseListener;
            const wrapped: ChildExitCloseListener = (code, signal) => {
              exitListeners.delete(wrapped);
              unregisterOnceWrapper(exitWrappersByOriginal, fn, wrapped);
              fn(code, signal);
            };
            exitListeners.add(wrapped);
            registerOnceWrapper(exitWrappersByOriginal, fn, wrapped);
            onExitListenerAttached(child);
          } else if (event === 'close') {
            const fn = listener as ChildExitCloseListener;
            const wrapped: ChildExitCloseListener = (code, signal) => {
              closeListeners.delete(wrapped);
              unregisterOnceWrapper(closeWrappersByOriginal, fn, wrapped);
              fn(code, signal);
            };
            closeListeners.add(wrapped);
            registerOnceWrapper(closeWrappersByOriginal, fn, wrapped);
          } else {
            const fn = listener as ChildErrorListener;
            const wrapped: ChildErrorListener = (err) => {
              errorListeners.delete(wrapped);
              unregisterOnceWrapper(errorWrappersByOriginal, fn, wrapped);
              fn(err);
            };
            errorListeners.add(wrapped);
            registerOnceWrapper(errorWrappersByOriginal, fn, wrapped);
          }
          return child;
        },
        removeListener: removeListenerFn,
        ...(options?.omitOff === true ? {} : { off: offFn }),
        getExitListenerCount(): number {
          return exitListeners.size;
        },
        getCloseListenerCount(): number {
          return closeListeners.size;
        },
        getCloseOffCallCount(): number {
          return closeOffCallCount;
        },
        getCloseRemoveListenerCallCount(): number {
          return closeRemoveListenerCallCount;
        },
        getCloseDetachedCount(): number {
          return closeDetachedCount;
        },
        emitExit(code: number | null, signal: string | null): void {
          currentExitCode = code;
          for (const listener of [...exitListeners]) {
            listener(code, signal);
          }
        },
        emitClose(code: number | null, signal: string | null): void {
          for (const listener of [...closeListeners]) {
            listener(code, signal);
          }
        },
      } as unknown as FakeViteChildProcess;
      return child;
    };

    // 1. Real fast-exiting child with truncated trailing UTF-8 bytes: without final
    //    TextDecoder.decode() flush, the incomplete multi-byte tail is silently dropped instead
    //    of being flushed as U+FFFD.
    let truncatedFakeRoot: string | null = null;
    let splitFakeRoot: string | null = null;
    let diFakeRoot: string | null = null;
    try {
      truncatedFakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          "fs.writeSync(2, Buffer.concat([Buffer.from('vite-truncated-tail:', 'utf8'), Buffer.from([0xe7, 0x81])]));",
          'process.exit(1);',
        ].join('\n'),
      );

      let truncatedError: unknown = null;
      try {
        await ensureViteServer(truncatedFakeRoot, 0, AbortSignal.timeout(8_500));
      } catch (err) {
        truncatedError = err;
      }
      expect(truncatedError).toBeInstanceOf(Error);
      const truncatedMsg = truncatedError instanceof Error ? truncatedError.message : '';
      expect(truncatedMsg).toContain('Vite exited early with code 1');
      expect(truncatedMsg).toContain('vite-truncated-tail:\uFFFD');
      expect(truncatedMsg).not.toContain('\uFFFD\uFFFD');

      // 2. [R103-3] Deterministic exit-before-stdio-drain race on ensureViteServer via spawnProcess
      //    DI (zero real child process, zero wall-clock timer race): emit the first 2 bytes of
      //    3-byte UTF-8 '灰' (0xE7 0x81) on both stderr and stdout, then emit 'exit' synchronously
      //    while stdio pipes stay open. Verify ensureViteServer remains suspended inside
      //    awaitBoundedDrain() across microtasks until BOTH stderr and stdout drain, then
      //    reassembles both multi-byte markers intact with zero U+FFFD corruption.
      const expectedRaceStderrMarker = '灰潮-Vite-STDERR-DRAIN-RACE-OK';
      const raceStderrBytes = new TextEncoder().encode(`${expectedRaceStderrMarker}\n`);
      const raceStderrChunk1 = raceStderrBytes.subarray(0, 2);
      const raceStderrChunk2 = raceStderrBytes.subarray(2);

      const expectedRaceStdoutMarker = '灰潮-Vite-STDOUT-DRAIN-RACE-OK';
      const raceStdoutBytes = new TextEncoder().encode(`${expectedRaceStdoutMarker}\n`);
      const raceStdoutChunk1 = raceStdoutBytes.subarray(0, 2);
      const raceStdoutChunk2 = raceStdoutBytes.subarray(2);

      diFakeRoot = createFakeViteProjectRoot('process.exit(99);\n');

      let raceChild: FakeViteChildProcess | null = null;
      let raceSpawnCount = 0;
      let raceError: unknown = null;
      let raceSettled = false;
      const raceTimeoutSignal = AbortSignal.timeout(8_500);
      const raceOptions: EnsureViteServerOptions = {
        spawnProcess: () => {
          raceSpawnCount += 1;
          return createFakeViteChild((child) => {
            raceChild = child;
            child.fakeStderr.emitData(raceStderrChunk1);
            child.fakeStdout.emitData(raceStdoutChunk1);
            child.emitExit(1, null);
          });
        },
      };

      const racePromise = ensureViteServer(diFakeRoot, 0, raceTimeoutSignal, raceOptions);
      const raceCompletion = racePromise.then(
        () => {
          raceSettled = true;
        },
        (err: unknown) => {
          raceError = err;
          raceSettled = true;
        },
      );

      // Pure microtask barrier (16 ticks, >2x the async drain chain, zero timer advancement):
      // ensureViteServer must remain suspended in awaitBoundedDrain(stdioDrained, STDIO_DRAIN_BOUND_MS, signal) while pipes remain open.
      await flushMicrotasks(16);
      expect(raceSpawnCount).toBe(1);
      expect(raceChild).not.toBeNull();
      expect(raceSettled).toBe(false);
      expect(raceChild!.getExitListenerCount()).toBe(0);
      expect(raceChild!.getCloseListenerCount()).toBe(2);
      expect(raceChild!.getCloseOffCallCount()).toBe(0);
      expect(raceChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(raceChild!.getCloseDetachedCount()).toBe(0);
      expect(raceChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(raceChild!.fakeStderr.getEndListenerCount()).toBe(1);
      expect(raceChild!.fakeStderr.getCloseListenerCount()).toBe(1);
      expect(raceChild!.fakeStdout.getDataListenerCount()).toBe(1);
      expect(raceChild!.fakeStdout.getEndListenerCount()).toBe(1);
      expect(raceChild!.fakeStdout.getCloseListenerCount()).toBe(1);

      // Drain stderr first; stdout is still open so stdioDrained must remain pending across 16 microtasks,
      // while stderr's stream/child listeners detach cleanly via off().
      raceChild!.fakeStderr.emitData(raceStderrChunk2);
      raceChild!.fakeStderr.emitEnd();
      expect(raceChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getOffCallCount()).toBeGreaterThanOrEqual(3);
      expect(raceChild!.fakeStderr.getRemoveListenerCallCount()).toBe(0);
      expect(raceChild!.getCloseListenerCount()).toBe(1);
      expect(raceChild!.getCloseOffCallCount()).toBe(1);
      expect(raceChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(raceChild!.getCloseDetachedCount()).toBe(1);
      expect(raceChild!.fakeStdout.getDataListenerCount()).toBe(1);
      expect(raceChild!.fakeStdout.getEndListenerCount()).toBe(1);
      expect(raceChild!.fakeStdout.getCloseListenerCount()).toBe(1);
      raceChild!.fakeStderr.emitClose();
      await flushMicrotasks(16);
      expect(raceSettled).toBe(false);

      // Deliver remaining stdout bytes + stream 'end' before any 'close'; bounded drain must
      // detach stdout's stream/child listeners via off() and resolve immediately on microtasks.
      raceChild!.fakeStdout.emitData(raceStdoutChunk2);
      raceChild!.fakeStdout.emitEnd();
      expect(raceChild!.fakeStdout.getDataListenerCount()).toBe(0);
      expect(raceChild!.fakeStdout.getEndListenerCount()).toBe(0);
      expect(raceChild!.fakeStdout.getCloseListenerCount()).toBe(0);
      expect(raceChild!.fakeStdout.getOffCallCount()).toBeGreaterThanOrEqual(3);
      expect(raceChild!.fakeStdout.getRemoveListenerCallCount()).toBe(0);
      expect(raceChild!.getCloseListenerCount()).toBe(0);
      expect(raceChild!.getCloseOffCallCount()).toBe(2);
      expect(raceChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(raceChild!.getCloseDetachedCount()).toBe(2);
      expect(raceChild!.getExitListenerCount()).toBe(0);

      raceChild!.fakeStdout.emitClose();
      raceChild!.emitClose(1, null);
      expect(raceChild!.getCloseListenerCount()).toBe(0);
      expect(raceChild!.getCloseOffCallCount()).toBe(2);

      await flushMicrotasks(16);
      expect(raceSettled).toBe(true);
      await raceCompletion;
      expect(raceChild!.fakeStdout.getDataListenerCount()).toBe(0);
      expect(raceChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(raceTimeoutSignal.aborted).toBe(false);
      expect(raceError).toBeInstanceOf(Error);
      const raceMsg = raceError instanceof Error ? raceError.message : '';
      expect(raceMsg).toContain('Vite exited early with code 1');
      expect(raceMsg).toContain(expectedRaceStderrMarker);
      expect(raceMsg).toContain(expectedRaceStdoutMarker);
      expect(raceMsg).not.toContain('\uFFFD');

      // 2b. [R107-5] Verify ensureViteServer also exercises the removeListener() fallback branch
      //     across stdout, stderr, and child when emitters omit off ({ omitOff: true }).
      let fallbackChild: FakeViteChildProcess | null = null;
      let fallbackError: unknown = null;
      let fallbackSettled = false;
      const fallbackTimeoutSignal = AbortSignal.timeout(8_500);
      const fallbackPromise = ensureViteServer(diFakeRoot, 0, fallbackTimeoutSignal, {
        spawnProcess: () =>
          createFakeViteChild(
            (child) => {
              fallbackChild = child;
              child.fakeStderr.emitData(raceStderrChunk1);
              child.fakeStdout.emitData(raceStdoutChunk1);
              child.emitExit(1, null);
            },
            { omitOff: true },
          ),
      });
      const fallbackCompletion = fallbackPromise.then(
        () => {
          fallbackSettled = true;
        },
        (err: unknown) => {
          fallbackError = err;
          fallbackSettled = true;
        },
      );

      await flushMicrotasks(16);
      expect(fallbackChild).not.toBeNull();
      expect(fallbackSettled).toBe(false);
      expect(fallbackChild!.getCloseListenerCount()).toBe(2);
      expect(fallbackChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(fallbackChild!.fakeStderr.getEndListenerCount()).toBe(1);
      expect(fallbackChild!.fakeStderr.getCloseListenerCount()).toBe(1);
      expect(fallbackChild!.fakeStdout.getDataListenerCount()).toBe(1);
      expect(fallbackChild!.fakeStdout.getEndListenerCount()).toBe(1);
      expect(fallbackChild!.fakeStdout.getCloseListenerCount()).toBe(1);

      fallbackChild!.fakeStderr.emitData(raceStderrChunk2);
      fallbackChild!.fakeStderr.emitEnd();
      fallbackChild!.fakeStdout.emitData(raceStdoutChunk2);
      fallbackChild!.fakeStdout.emitEnd();
      expect(fallbackChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getOffCallCount()).toBe(0);
      expect(fallbackChild!.fakeStderr.getRemoveListenerCallCount()).toBeGreaterThanOrEqual(3);
      expect(fallbackChild!.fakeStdout.getDataListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStdout.getEndListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStdout.getCloseListenerCount()).toBe(0);
      expect(fallbackChild!.fakeStdout.getOffCallCount()).toBe(0);
      expect(fallbackChild!.fakeStdout.getRemoveListenerCallCount()).toBeGreaterThanOrEqual(3);
      expect(fallbackChild!.getCloseListenerCount()).toBe(0);
      expect(fallbackChild!.getCloseOffCallCount()).toBe(0);
      expect(fallbackChild!.getCloseRemoveListenerCallCount()).toBe(2);
      expect(fallbackChild!.getCloseDetachedCount()).toBe(2);
      expect(fallbackChild!.getExitListenerCount()).toBe(0);

      fallbackChild!.fakeStderr.emitClose();
      fallbackChild!.fakeStdout.emitClose();
      fallbackChild!.emitClose(1, null);
      await flushMicrotasks(16);
      expect(fallbackSettled).toBe(true);
      await fallbackCompletion;
      expect(fallbackTimeoutSignal.aborted).toBe(false);
      expect(fallbackError).toBeInstanceOf(Error);
      const fallbackMsg = fallbackError instanceof Error ? fallbackError.message : '';
      expect(fallbackMsg).toContain('Vite exited early with code 1');
      expect(fallbackMsg).toContain(expectedRaceStderrMarker);
      expect(fallbackMsg).toContain(expectedRaceStdoutMarker);
      expect(fallbackMsg).not.toContain('\uFFFD');

      // 3. [R103-3][R107-5] Deterministic bounded stdio drain cap on ensureViteServer via
      //    spawnProcess DI: emit incomplete trailing UTF-8 bytes (0xE7 0x81) + 'exit' and NEVER
      //    end/close stdout, stderr, or child (simulating a grandchild keeping inherited stdio
      //    handles open). ensureViteServer must enter awaitBoundedDrain (staying pending across
      //    microtasks), then reject promptly at STDIO_DRAIN_BOUND_MS (before the 5s outer abort
      //    timeout) with a single idempotent U+FFFD flush AND immediately detach ALL 8 listeners
      //    (stdout/stderr data/end/close + 2 child close) BEFORE any late events fire.
      const stuckBytes = new Uint8Array([
        ...new TextEncoder().encode('vite-stuck-pipe:'),
        0xe7,
        0x81,
      ]);
      const lateChunk2 = new Uint8Array([0xb0, ...new TextEncoder().encode('-late-after-cap\n')]);
      let stuckChild: FakeViteChildProcess | null = null;
      let stuckSpawnCount = 0;
      let stuckError: unknown = null;
      let stuckSettled = false;
      const stuckTimeoutSignal = AbortSignal.timeout(5_000);
      const stuckOptions: EnsureViteServerOptions = {
        spawnProcess: () => {
          stuckSpawnCount += 1;
          return createFakeViteChild((child) => {
            stuckChild = child;
            child.fakeStderr.emitData(stuckBytes);
            child.emitExit(1, null);
          });
        },
      };

      const stuckPromise = ensureViteServer(diFakeRoot, 0, stuckTimeoutSignal, stuckOptions);
      const stuckCompletion = stuckPromise.then(
        () => {
          stuckSettled = true;
        },
        (err: unknown) => {
          stuckError = err;
          stuckSettled = true;
        },
      );

      await flushMicrotasks(16);
      expect(stuckSpawnCount).toBe(1);
      expect(stuckChild).not.toBeNull();
      expect(stuckSettled).toBe(false);
      expect(stuckChild!.getExitListenerCount()).toBe(0);
      expect(stuckChild!.getCloseListenerCount()).toBe(2);
      expect(stuckChild!.getCloseOffCallCount()).toBe(0);
      expect(stuckChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(stuckChild!.getCloseDetachedCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(stuckChild!.fakeStderr.getEndListenerCount()).toBe(1);
      expect(stuckChild!.fakeStderr.getCloseListenerCount()).toBe(1);
      expect(stuckChild!.fakeStdout.getDataListenerCount()).toBe(1);
      expect(stuckChild!.fakeStdout.getEndListenerCount()).toBe(1);
      expect(stuckChild!.fakeStdout.getCloseListenerCount()).toBe(1);

      await stuckCompletion;
      expect(stuckSettled).toBe(true);
      expect(stuckTimeoutSignal.aborted).toBe(false);
      expect(stuckError).toBeInstanceOf(Error);
      const stuckMsg = stuckError instanceof Error ? stuckError.message : '';
      expect(stuckMsg).toContain('Vite exited early with code 1');
      expect(stuckMsg).toContain('vite-stuck-pipe:\uFFFD');
      expect(stuckMsg).not.toContain('\uFFFD\uFFFD');
      expect(stuckMsg).not.toContain('late-after-cap');

      // [R107-5] IMMEDIATELY after bounded drain cap rejection — and BEFORE any late stream or
      // child events fire — ALL stdout/stderr ('data'/'end'/'close') and child ('close') listeners
      // must already be detached.
      expect(stuckChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(stuckChild!.fakeStderr.getOffCallCount()).toBeGreaterThanOrEqual(3);
      expect(stuckChild!.fakeStderr.getRemoveListenerCallCount()).toBe(0);
      expect(stuckChild!.fakeStdout.getDataListenerCount()).toBe(0);
      expect(stuckChild!.fakeStdout.getEndListenerCount()).toBe(0);
      expect(stuckChild!.fakeStdout.getCloseListenerCount()).toBe(0);
      expect(stuckChild!.fakeStdout.getOffCallCount()).toBeGreaterThanOrEqual(3);
      expect(stuckChild!.fakeStdout.getRemoveListenerCallCount()).toBe(0);
      expect(stuckChild!.getCloseListenerCount()).toBe(0);
      expect(stuckChild!.getCloseOffCallCount()).toBe(2);
      expect(stuckChild!.getCloseRemoveListenerCallCount()).toBe(0);
      expect(stuckChild!.getCloseDetachedCount()).toBe(2);
      expect(stuckChild!.getExitListenerCount()).toBe(0);

      // Late post-cap chunk2 / end / close arriving after the bounded drain cap must remain
      // throw-free, unhandled-rejection-free, error-immutable no-ops.
      interface ProcessUnhandledRejectionEmitter {
        on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
        off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
      }
      const rejectionProcess = process as unknown as ProcessUnhandledRejectionEmitter;
      const unhandledRejections: unknown[] = [];
      const onUnhandledRejection = (reason: unknown): void => {
        unhandledRejections.push(reason);
      };
      rejectionProcess.on('unhandledRejection', onUnhandledRejection);
      try {
        expect(() => {
          stuckChild!.fakeStderr.emitData(lateChunk2);
          stuckChild!.fakeStderr.emitEnd();
          stuckChild!.fakeStderr.emitClose();
          stuckChild!.fakeStdout.emitData(lateChunk2);
          stuckChild!.fakeStdout.emitEnd();
          stuckChild!.fakeStdout.emitClose();
          stuckChild!.emitClose(1, null);
        }).not.toThrow();
        expect(stuckChild!.fakeStderr.getDataListenerCount()).toBe(0);
        expect(stuckChild!.fakeStderr.getEndListenerCount()).toBe(0);
        expect(stuckChild!.fakeStderr.getCloseListenerCount()).toBe(0);
        expect(stuckChild!.fakeStdout.getDataListenerCount()).toBe(0);
        expect(stuckChild!.fakeStdout.getEndListenerCount()).toBe(0);
        expect(stuckChild!.fakeStdout.getCloseListenerCount()).toBe(0);
        expect(stuckChild!.getCloseListenerCount()).toBe(0);
        expect(stuckChild!.getCloseOffCallCount()).toBe(2);
        expect(stuckChild!.getCloseDetachedCount()).toBe(2);
        await flushMicrotasks(16);
        await new Promise<void>((resolveTurn) => setTimeout(resolveTurn, 0));
        expect(unhandledRejections).toEqual([]);
        const postCapStuckMsg = stuckError instanceof Error ? stuckError.message : '';
        expect(postCapStuckMsg).toBe(stuckMsg);
        expect(postCapStuckMsg).not.toContain('late-after-cap');
      } finally {
        rejectionProcess.off('unhandledRejection', onUnhandledRejection);
      }

      // 3b. [R107-5] Signal-aborted stuck-pipe drain on ensureViteServer with removeListener()
      //     fallback ({ omitOff: true }): aborting signal during awaitBoundedDrain detaches ALL 8
      //     listeners immediately before any late events fire.
      let abortChild: FakeViteChildProcess | null = null;
      let abortError: unknown = null;
      let abortSettled = false;
      const drainAbortController = new AbortController();
      const abortPromise = ensureViteServer(diFakeRoot, 0, drainAbortController.signal, {
        spawnProcess: () =>
          createFakeViteChild(
            (child) => {
              abortChild = child;
              child.fakeStderr.emitData(stuckBytes);
              child.emitExit(1, null);
            },
            { omitOff: true },
          ),
      });
      const abortCompletion = abortPromise.then(
        () => {
          abortSettled = true;
        },
        (err: unknown) => {
          abortError = err;
          abortSettled = true;
        },
      );

      await flushMicrotasks(16);
      expect(abortChild).not.toBeNull();
      expect(abortSettled).toBe(false);
      expect(abortChild!.getCloseListenerCount()).toBe(2);
      expect(abortChild!.fakeStderr.getDataListenerCount()).toBe(1);
      expect(abortChild!.fakeStdout.getDataListenerCount()).toBe(1);

      drainAbortController.abort(new Error('r107-5 vite drain abort'));
      await abortCompletion;
      expect(abortSettled).toBe(true);
      expect(abortError).toBeInstanceOf(Error);

      expect(abortChild!.fakeStderr.getDataListenerCount()).toBe(0);
      expect(abortChild!.fakeStderr.getEndListenerCount()).toBe(0);
      expect(abortChild!.fakeStderr.getCloseListenerCount()).toBe(0);
      expect(abortChild!.fakeStderr.getOffCallCount()).toBe(0);
      expect(abortChild!.fakeStderr.getRemoveListenerCallCount()).toBeGreaterThanOrEqual(3);
      expect(abortChild!.fakeStdout.getDataListenerCount()).toBe(0);
      expect(abortChild!.fakeStdout.getEndListenerCount()).toBe(0);
      expect(abortChild!.fakeStdout.getCloseListenerCount()).toBe(0);
      expect(abortChild!.fakeStdout.getOffCallCount()).toBe(0);
      expect(abortChild!.fakeStdout.getRemoveListenerCallCount()).toBeGreaterThanOrEqual(3);
      expect(abortChild!.getCloseListenerCount()).toBe(0);
      expect(abortChild!.getCloseOffCallCount()).toBe(0);
      expect(abortChild!.getCloseRemoveListenerCallCount()).toBe(2);
      expect(abortChild!.getCloseDetachedCount()).toBe(2);
      expect(abortChild!.getExitListenerCount()).toBe(0);

      const abortUnhandledRejections: unknown[] = [];
      const onAbortUnhandledRejection = (reason: unknown): void => {
        abortUnhandledRejections.push(reason);
      };
      rejectionProcess.on('unhandledRejection', onAbortUnhandledRejection);
      try {
        expect(() => {
          abortChild!.fakeStderr.emitData(lateChunk2);
          abortChild!.fakeStderr.emitEnd();
          abortChild!.fakeStderr.emitClose();
          abortChild!.fakeStdout.emitData(lateChunk2);
          abortChild!.fakeStdout.emitEnd();
          abortChild!.fakeStdout.emitClose();
          abortChild!.emitClose(1, null);
        }).not.toThrow();
        await flushMicrotasks(16);
        await new Promise<void>((resolveTurn) => setTimeout(resolveTurn, 0));
        expect(abortUnhandledRejections).toEqual([]);
      } finally {
        rejectionProcess.off('unhandledRejection', onAbortUnhandledRejection);
      }

      // 4. Real fast-exiting child writing split valid multi-byte UTF-8 directly to stderr and
      //    calling process.exit(1) immediately (no sync barrier).
      const expectedRealMarker = '灰潮-Vite实进程-🚀-OK';
      const realBytes = new TextEncoder().encode(`${expectedRealMarker}\n`);
      const realPart1 = Array.from(realBytes.subarray(0, 2));
      const realPart2 = Array.from(realBytes.subarray(2, 16));
      const realPart3 = Array.from(realBytes.subarray(16));
      splitFakeRoot = createFakeViteProjectRoot(
        [
          "const fs = require('node:fs');",
          `const parts = [${JSON.stringify(realPart1)}, ${JSON.stringify(realPart2)}, ${JSON.stringify(realPart3)}].map((b) => Buffer.from(b));`,
          'for (const part of parts) { fs.writeSync(2, part); }',
          'process.exit(1);',
        ].join('\n'),
      );

      let splitError: unknown = null;
      try {
        await ensureViteServer(splitFakeRoot, 0, AbortSignal.timeout(8_500));
      } catch (err) {
        splitError = err;
      }
      expect(splitError).toBeInstanceOf(Error);
      const splitMsg = splitError instanceof Error ? splitError.message : '';
      expect(splitMsg).toContain('Vite exited early with code 1');
      expect(splitMsg).toContain(expectedRealMarker);
      expect(splitMsg).not.toContain('\uFFFD');
    } finally {
      if (truncatedFakeRoot !== null) {
        rmSync(truncatedFakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
      if (diFakeRoot !== null) {
        rmSync(diFakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
      if (splitFakeRoot !== null) {
        rmSync(splitFakeRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 15_000);

  it('[R113-4] computePhaserSlimFingerprint fails closed with error on tools/release depth > 8 instead of silently truncating', () => {
    const makeFsError = (code: string): Error & { readonly code: string } => {
      const err = new Error(`simulated ${code}`) as Error & { code: string };
      err.code = code;
      return err;
    };

    const buildVirtualDeepFs = (maxDepth: number, leafName: string, leafBody: string) => {
      const root = resolve(join(tmpdir(), `ashtide-r113-4-depth-${maxDepth}`));
      const releaseDir = join(root, 'tools', 'release');
      const dirs = new Map<string, string[]>();
      const files = new Map<string, Uint8Array>();

      dirs.set(root, ['tools']);
      dirs.set(join(root, 'tools'), ['release']);

      let curr = releaseDir;
      if (maxDepth === 0) {
        dirs.set(curr, [leafName]);
      } else {
        dirs.set(curr, ['ok.cjs', 'd1']);
        files.set(join(curr, 'ok.cjs'), new TextEncoder().encode('module.exports = "ok";\n'));
        for (let level = 1; level <= maxDepth; level += 1) {
          curr = join(curr, `d${level}`);
          if (level < maxDepth) {
            dirs.set(curr, [`d${level + 1}`]);
          } else {
            dirs.set(curr, [leafName]);
          }
        }
      }
      files.set(join(curr, leafName), new TextEncoder().encode(leafBody));

      const fsOps = {
        lstatSync: (p: string) => {
          if (dirs.has(p)) {
            return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
          }
          if (files.has(p)) {
            return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
          }
          throw makeFsError('ENOENT');
        },
        statSync: (p: string) => {
          if (dirs.has(p)) {
            return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
          }
          if (files.has(p)) {
            return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
          }
          throw makeFsError('ENOENT');
        },
        readdirSync: (p: string) => {
          const children = dirs.get(p);
          if (children === undefined) {
            throw makeFsError('ENOENT');
          }
          return children;
        },
        readFileSync: (p: string) => {
          const data = files.get(p);
          if (data === undefined) {
            throw makeFsError('ENOENT');
          }
          return data;
        },
      };
      return { root, fsOps };
    };

    // Boundary control: depth === 8 succeeds with a deterministic 16-hex fingerprint and reacts to edits
    const depth8A = buildVirtualDeepFs(8, 'boundary.cjs', 'module.exports = 1;\n');
    const depth8B = buildVirtualDeepFs(8, 'boundary.cjs', 'module.exports = 2;\n');
    const fp8A = computePhaserSlimFingerprint(depth8A.root, 'slim', depth8A.fsOps);
    const fp8B = computePhaserSlimFingerprint(depth8B.root, 'slim', depth8B.fsOps);
    expect(fp8A).toMatch(/^[0-9a-f]{16}$/);
    expect(fp8B).toMatch(/^[0-9a-f]{16}$/);
    expect(fp8B).not.toBe(fp8A);

    // depth === 9 and depth === 10 MUST fail-closed with 'error' (never silently truncate)
    const depth9 = buildVirtualDeepFs(9, 'too-deep.cjs', 'module.exports = 9;\n');
    expect(computePhaserSlimFingerprint(depth9.root, 'slim', depth9.fsOps)).toBe('error');

    const depth10 = buildVirtualDeepFs(10, 'deep.cjs', 'module.exports = 10;\n');
    expect(computePhaserSlimFingerprint(depth10.root, 'slim', depth10.fsOps)).toBe('error');

    // Real filesystem verification for depth=8 (valid 16-hex) vs depth=10 ('error')
    let realRoot: string | null = null;
    try {
      realRoot = mkdtempSync(join(tmpdir(), 'ashtide-r113-4-real-depth-'));
      const d8Dir = join(realRoot, 'tools', 'release', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8');
      mkdirSync(d8Dir, { recursive: true });
      writeFileSync(join(d8Dir, 'boundary.cjs'), 'module.exports = 8;\n', 'utf8');
      expect(computePhaserSlimFingerprint(resolve(realRoot), 'slim')).toMatch(/^[0-9a-f]{16}$/);

      const d10Dir = join(d8Dir, 'd9', 'd10');
      mkdirSync(d10Dir, { recursive: true });
      writeFileSync(join(d10Dir, 'deep.cjs'), 'module.exports = 10;\n', 'utf8');
      expect(computePhaserSlimFingerprint(resolve(realRoot), 'slim')).toBe('error');
    } finally {
      if (realRoot !== null) {
        rmSync(realRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R113-4] computePhaserSlimFingerprint refuses symlinks via dirent and lstatSync across tools/release and fixed inputs while preserving normal directories and legacy statSync mocks', () => {
    const makeFsError = (code: string): Error & { readonly code: string } => {
      const err = new Error(`simulated ${code}`) as Error & { code: string };
      err.code = code;
      return err;
    };

    const virtualRoot = resolve(join(tmpdir(), 'ashtide-r113-4-symlink-virtual'));
    const toolsDir = join(virtualRoot, 'tools');
    const playtestDir = join(toolsDir, 'playtest');
    const releaseDir = join(toolsDir, 'release');
    const releaseSubDir = join(releaseDir, 'sub');
    const fixedInputs: readonly { readonly label: string; readonly absPath: string }[] = [
      { label: 'vite.config.ts', absPath: join(virtualRoot, 'vite.config.ts') },
      { label: 'package.json', absPath: join(virtualRoot, 'package.json') },
      { label: 'package-lock.json', absPath: join(virtualRoot, 'package-lock.json') },
      { label: 'tsconfig.json', absPath: join(virtualRoot, 'tsconfig.json') },
      { label: 'tools/playtest/vite-qa.config.ts', absPath: join(playtestDir, 'vite-qa.config.ts') },
      {
        label: 'node_modules/phaser/package.json',
        absPath: join(virtualRoot, 'node_modules', 'phaser', 'package.json'),
      },
    ];
    const releaseFile = join(releaseDir, 'phaser-slim.cjs');
    const releaseNestedFile = join(releaseSubDir, 'helper.cjs');

    const knownDirs = new Set<string>([virtualRoot, toolsDir, playtestDir, releaseDir, releaseSubDir]);
    const knownFiles = new Map<string, Uint8Array>([
      [fixedInputs[0]!.absPath, new TextEncoder().encode('export default {};\n')],
      [fixedInputs[1]!.absPath, new TextEncoder().encode('{"name":"ashtide"}\n')],
      [fixedInputs[2]!.absPath, new TextEncoder().encode('{"lockfileVersion":3}\n')],
      [fixedInputs[3]!.absPath, new TextEncoder().encode('{"compilerOptions":{}}\n')],
      [fixedInputs[4]!.absPath, new TextEncoder().encode('export const qa = 1;\n')],
      [fixedInputs[5]!.absPath, new TextEncoder().encode('{"version":"3.90.0"}\n')],
      [releaseFile, new TextEncoder().encode('module.exports = "slim";\n')],
      [releaseNestedFile, new TextEncoder().encode('module.exports = "helper";\n')],
    ]);

    const makeBaseFs = (symlinkPaths: ReadonlySet<string>, useDirents = false, direntSymlinkNames?: ReadonlySet<string>) => {
      const statFollowing = (p: string) => {
        if (knownDirs.has(p)) {
          return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
        }
        if (knownFiles.has(p)) {
          return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
        }
        throw makeFsError('ENOENT');
      };
      const lstatNoFollow = (p: string) => {
        if (symlinkPaths.has(p)) {
          return { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true };
        }
        return statFollowing(p);
      };
      const readdir = (p: string) => {
        const names =
          p === releaseDir
            ? ['phaser-slim.cjs', 'sub']
            : p === releaseSubDir
              ? ['helper.cjs']
              : null;
        if (names === null) {
          throw makeFsError('ENOENT');
        }
        if (!useDirents) {
          return names;
        }
        return names.map((name) => {
          const childPath = join(p, name);
          const isLink = direntSymlinkNames?.has(name) === true;
          return {
            name,
            isDirectory: () => !isLink && knownDirs.has(childPath),
            isFile: () => !isLink && knownFiles.has(childPath),
            isSymbolicLink: () => isLink,
          };
        });
      };
      const readFile = (p: string) => {
        const bytes = knownFiles.get(p);
        if (bytes === undefined) {
          throw makeFsError('ENOENT');
        }
        return bytes;
      };
      return {
        statSync: statFollowing,
        lstatSync: lstatNoFollow,
        readdirSync: readdir,
        readFileSync: readFile,
      };
    };

    // 1. Positive controls: clean virtual tree with strings, clean virtual tree with dirents,
    //    legacy statSync-only mock (no lstatSync), and real projectRoot all return valid 16-hex.
    const cleanStringFp = computePhaserSlimFingerprint(virtualRoot, 'slim', makeBaseFs(new Set()));
    expect(cleanStringFp).toMatch(/^[0-9a-f]{16}$/);

    const cleanDirentFp = computePhaserSlimFingerprint(
      virtualRoot,
      'slim',
      makeBaseFs(new Set(), true),
    );
    expect(cleanDirentFp).toBe(cleanStringFp);

    const legacyBase = makeBaseFs(new Set());
    const legacyStatOnlyFp = computePhaserSlimFingerprint(virtualRoot, 'slim', {
      statSync: (p) => ({ isDirectory: () => legacyBase.statSync(p).isDirectory() }),
      readdirSync: legacyBase.readdirSync,
      readFileSync: legacyBase.readFileSync,
    });
    expect(legacyStatOnlyFp).toBe(cleanStringFp);

    expect(computePhaserSlimFingerprint(getProjectRoot(), 'slim')).toMatch(/^[0-9a-f]{16}$/);

    // 2. dirent.isSymbolicLink() === true MUST fail-closed with 'error' for both file and subdir
    //    even when lstatSync/statSync would not flag it.
    expect(
      computePhaserSlimFingerprint(
        virtualRoot,
        'slim',
        makeBaseFs(new Set(), true, new Set(['phaser-slim.cjs'])),
      ),
      'dirent symlink release file',
    ).toBe('error');
    expect(
      computePhaserSlimFingerprint(
        virtualRoot,
        'slim',
        makeBaseFs(new Set(), true, new Set(['sub'])),
      ),
      'dirent symlink release subdir',
    ).toBe('error');

    // 3. lstatSync().isSymbolicLink() === true MUST fail-closed with 'error' (even when statSync
    //    follows the symlink and reports a normal file/dir) across release files, release subdirs,
    //    intermediate dirs, root, and every fixed build input.
    const lstatSymlinkCases: readonly { readonly label: string; readonly target: string }[] = [
      { label: 'release-file', target: releaseFile },
      { label: 'release-subdir', target: releaseSubDir },
      { label: 'release-nested-file', target: releaseNestedFile },
      { label: 'tools/release-dir', target: releaseDir },
      { label: 'tools-dir', target: toolsDir },
      { label: 'tools/playtest-dir', target: playtestDir },
      { label: 'qa-root', target: virtualRoot },
      ...fixedInputs.map((input) => ({ label: `fixed:${input.label}`, target: input.absPath })),
    ];
    for (const symlinkCase of lstatSymlinkCases) {
      expect(
        computePhaserSlimFingerprint(virtualRoot, 'slim', makeBaseFs(new Set([symlinkCase.target]))),
        `lstatSync symlink at ${symlinkCase.label}`,
      ).toBe('error');
    }

    // 4. Legacy statSync-only mock that itself reports isSymbolicLink() === true MUST also return 'error'
    const fallbackSymlinkBase = makeBaseFs(new Set([fixedInputs[0]!.absPath]));
    expect(
      computePhaserSlimFingerprint(virtualRoot, 'slim', {
        statSync: fallbackSymlinkBase.lstatSync,
        readdirSync: fallbackSymlinkBase.readdirSync,
        readFileSync: fallbackSymlinkBase.readFileSync,
      }),
      'statSync-only fallback symlink check',
    ).toBe('error');

    // 5. Real on-disk symlink/junction inside tools/release MUST fail-closed via real node:fs lstatSync
    let realRoot: string | null = null;
    let externalTarget: string | null = null;
    try {
      realRoot = mkdtempSync(join(tmpdir(), 'ashtide-r113-4-real-symlink-'));
      externalTarget = mkdtempSync(join(tmpdir(), 'ashtide-r113-4-ext-target-'));
      writeFileSync(join(realRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      mkdirSync(join(realRoot, 'tools', 'release'), { recursive: true });
      writeFileSync(join(realRoot, 'tools', 'release', 'clean.cjs'), 'module.exports = 1;\n', 'utf8');
      expect(computePhaserSlimFingerprint(resolve(realRoot), 'slim')).toMatch(/^[0-9a-f]{16}$/);

      writeFileSync(join(externalTarget, 'escaped.cjs'), 'module.exports = "outside";\n', 'utf8');
      symlinkSync(
        externalTarget,
        join(realRoot, 'tools', 'release', 'linked-sub'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      expect(computePhaserSlimFingerprint(resolve(realRoot), 'slim')).toBe('error');
    } finally {
      if (realRoot !== null) {
        rmSync(realRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
      if (externalTarget !== null) {
        rmSync(externalTarget, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R113-4][R119-3] ensureViteServer fails fast (<2.5s) without probing ports, aborting, or spawning Vite when expectedSlimHash is error', async () => {
    const markerScript = [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      `fs.writeFileSync(path.join(process.cwd(), ${JSON.stringify(CHILD_PID_MARKER_FILE)}), String(process.pid), 'utf8');`,
      'process.exit(1);',
    ].join('\n');

    let deepCorruptRoot: string | null = null;
    let cleanRoot: string | null = null;
    let hangingServer: ManagedHttpServer | null = null;
    const pendingHangingResponses: ServerResponse[] = [];
    const activeAbortTimers: ReturnType<typeof setTimeout>[] = [];

    const makeBoundedAbortController = (label: string, timeoutMs = 5_000) => {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort(new Error(`${label} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      activeAbortTimers.push(timer);
      return {
        controller,
        clear: () => clearTimeout(timer),
      };
    };

    try {
      // 1. Real corrupt root with depth=10 under tools/release on port=0 -> fail-fast <2.5s, non-aborted & 0 spawns
      deepCorruptRoot = createFakeViteProjectRoot(markerScript);
      const deepDir = join(
        deepCorruptRoot,
        'tools',
        'release',
        'd1',
        'd2',
        'd3',
        'd4',
        'd5',
        'd6',
        'd7',
        'd8',
        'd9',
        'd10',
      );
      mkdirSync(deepDir, { recursive: true });
      writeFileSync(join(deepDir, 'deep.cjs'), 'module.exports = 10;\n', 'utf8');

      let spawnCalls = 0;
      const forbiddenSpawn: NonNullable<EnsureViteServerOptions['spawnProcess']> = () => {
        spawnCalls += 1;
        throw new Error('SPAWN_SHOULD_NOT_BE_CALLED');
      };

      const deepAbort = makeBoundedAbortController('r113-4 deep corrupt ensureViteServer');
      const t0 = Date.now();
      try {
        await expect(
          ensureViteServer(deepCorruptRoot, 0, deepAbort.controller.signal, {
            spawnProcess: forbiddenSpawn,
          }),
        ).rejects.toThrow(
          /Cannot start or reuse QA Vite server.*computePhaserSlimFingerprint.*returned "error"/i,
        );
      } finally {
        deepAbort.clear();
      }
      const elapsedDeepMs = Date.now() - t0;
      expect(elapsedDeepMs).toBeLessThan(2_500);
      expect(deepAbort.controller.signal.aborted).toBe(false);
      expect(spawnCalls).toBe(0);
      expect(readChildPidMarker(deepCorruptRoot)).toBeNull();

      // 2. Preexisting hanging HTTP server on boundPort: ensureViteServer MUST reject in <2.5s
      //    without aborting, BEFORE any TCP/HTTP probe (0 incoming requests) and BEFORE any spawn!
      let incomingRequests = 0;
      hangingServer = createManagedHttpServer((_req, res) => {
        incomingRequests += 1;
        pendingHangingResponses.push(res);
      });
      const hangingPort = await hangingServer.listen(0);

      const portAbort = makeBoundedAbortController('r113-4 hanging port ensureViteServer');
      const t1 = Date.now();
      try {
        await expect(
          ensureViteServer(deepCorruptRoot, hangingPort, portAbort.controller.signal, {
            spawnProcess: forbiddenSpawn,
          }),
        ).rejects.toThrow(
          /Cannot start or reuse QA Vite server.*computePhaserSlimFingerprint.*returned "error"/i,
        );
      } finally {
        portAbort.clear();
      }
      const elapsedPortMs = Date.now() - t1;
      expect(elapsedPortMs).toBeLessThan(2_500);
      expect(portAbort.controller.signal.aborted).toBe(false);
      expect(incomingRequests).toBe(0);
      expect(spawnCalls).toBe(0);

      // 3. Injected slimFingerprintFsOps symlink refusal on an otherwise clean workspace -> <2.5s, non-aborted & 0 spawns
      cleanRoot = createFakeViteProjectRoot(markerScript);
      const cleanRootResolved = resolve(cleanRoot);
      const cleanViteConfig = join(cleanRootResolved, 'vite.config.ts');
      writeFileSync(cleanViteConfig, 'export default {};\n', 'utf8');

      const injectedAbort = makeBoundedAbortController('r113-4 injected symlink ensureViteServer');
      const t2 = Date.now();
      try {
        await expect(
          ensureViteServer(cleanRoot, hangingPort, injectedAbort.controller.signal, {
            spawnProcess: forbiddenSpawn,
            slimFingerprintFsOps: {
              lstatSync: (p: string) => {
                if (p === cleanRootResolved) {
                  return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
                }
                if (p === cleanViteConfig) {
                  return { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true };
                }
                const err = new Error('ENOENT') as Error & { code: string };
                err.code = 'ENOENT';
                throw err;
              },
            },
          }),
        ).rejects.toThrow(
          /Cannot start or reuse QA Vite server.*computePhaserSlimFingerprint.*returned "error"/i,
        );
      } finally {
        injectedAbort.clear();
      }
      const elapsedInjectedMs = Date.now() - t2;
      expect(elapsedInjectedMs).toBeLessThan(2_500);
      expect(injectedAbort.controller.signal.aborted).toBe(false);
      expect(incomingRequests).toBe(0);
      expect(spawnCalls).toBe(0);
      expect(readChildPidMarker(cleanRoot)).toBeNull();
    } finally {
      for (const timer of activeAbortTimers) {
        clearTimeout(timer);
      }
      for (const res of pendingHangingResponses) {
        res.end('');
      }
      await hangingServer?.close();
      if (deepCorruptRoot !== null) {
        rmSync(deepCorruptRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
      if (cleanRoot !== null) {
        rmSync(cleanRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  }, 15_000);

  it('[R114-note] computePhaserSlimFingerprint fails closed with error when intermediate tools or tools/playtest is a non-directory file instead of swallowing ENOTDIR', () => {
    const makeFsError = (code: string): Error & { readonly code: string } => {
      const err = new Error(`simulated ${code}`) as Error & { code: string };
      err.code = code;
      return err;
    };

    const virtualRoot = resolve(join(tmpdir(), 'ashtide-r114-note-intermediate-file-virtual'));
    const viteConfigPath = join(virtualRoot, 'vite.config.ts');
    const toolsPath = join(virtualRoot, 'tools');
    const playtestPath = join(toolsPath, 'playtest');
    const viteQaConfigPath = join(playtestPath, 'vite-qa.config.ts');
    const releasePath = join(toolsPath, 'release');
    const viteBytes = new TextEncoder().encode('export default {};\n');

    // 1. Virtual FS: regular file (and non-directory special file) at tools or tools/playtest
    //    must fail-closed with 'error' instead of letting downstream ENOTDIR be ignored as missing.
    for (const badKind of ['regular-file', 'special-non-dir'] as const) {
      const badStat = () => ({
        isDirectory: () => false,
        isFile: () => badKind === 'regular-file',
        isSymbolicLink: () => false,
      });

      const makeToolsFileFs = () => {
        const inspect = (p: string) => {
          if (p === virtualRoot) {
            return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
          }
          if (p === viteConfigPath) {
            return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
          }
          if (p === toolsPath) {
            return badStat();
          }
          if (p === playtestPath || p === viteQaConfigPath || p === releasePath) {
            throw makeFsError('ENOTDIR');
          }
          throw makeFsError('ENOENT');
        };
        return {
          statSync: inspect,
          lstatSync: inspect,
          readdirSync: () => {
            throw makeFsError('ENOTDIR');
          },
          readFileSync: (p: string) => {
            if (p === viteConfigPath) {
              return viteBytes;
            }
            throw makeFsError('ENOENT');
          },
        };
      };

      const makePlaytestFileFs = () => {
        const inspect = (p: string) => {
          if (p === virtualRoot || p === toolsPath) {
            return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
          }
          if (p === viteConfigPath) {
            return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
          }
          if (p === playtestPath) {
            return badStat();
          }
          if (p === viteQaConfigPath) {
            throw makeFsError('ENOTDIR');
          }
          throw makeFsError('ENOENT');
        };
        return {
          statSync: inspect,
          lstatSync: inspect,
          readdirSync: () => {
            throw makeFsError('ENOENT');
          },
          readFileSync: (p: string) => {
            if (p === viteConfigPath) {
              return viteBytes;
            }
            throw makeFsError('ENOENT');
          },
        };
      };

      const toolsFs = makeToolsFileFs();
      expect(
        computePhaserSlimFingerprint(virtualRoot, 'slim', toolsFs),
        `lstatSync ${badKind} at tools`,
      ).toBe('error');
      expect(
        computePhaserSlimFingerprint(virtualRoot, 'slim', {
          statSync: toolsFs.statSync,
          readdirSync: toolsFs.readdirSync,
          readFileSync: toolsFs.readFileSync,
        }),
        `statSync-only ${badKind} at tools`,
      ).toBe('error');

      const playtestFs = makePlaytestFileFs();
      expect(
        computePhaserSlimFingerprint(virtualRoot, 'slim', playtestFs),
        `lstatSync ${badKind} at tools/playtest`,
      ).toBe('error');
      expect(
        computePhaserSlimFingerprint(virtualRoot, 'slim', {
          statSync: playtestFs.statSync,
          readdirSync: playtestFs.readdirSync,
          readFileSync: playtestFs.readFileSync,
        }),
        `statSync-only ${badKind} at tools/playtest`,
      ).toBe('error');
    }

    // 2. Real on-disk verification: regular file replacing tools or tools/playtest MUST return 'error',
    //    while absent tools/ or absent tools/playtest/ still produces a valid 16-hex fingerprint.
    let toolsFileRoot: string | null = null;
    let playtestFileRoot: string | null = null;
    let absentToolsRoot: string | null = null;
    try {
      toolsFileRoot = mkdtempSync(join(tmpdir(), 'ashtide-r114-note-tools-file-'));
      writeFileSync(join(toolsFileRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      writeFileSync(join(toolsFileRoot, 'tools'), 'not a directory\n', 'utf8');
      expect(
        computePhaserSlimFingerprint(resolve(toolsFileRoot), 'slim'),
        'real on-disk regular file at tools must fail-closed with error',
      ).toBe('error');

      playtestFileRoot = mkdtempSync(join(tmpdir(), 'ashtide-r114-note-playtest-file-'));
      writeFileSync(join(playtestFileRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      mkdirSync(join(playtestFileRoot, 'tools'), { recursive: true });
      writeFileSync(join(playtestFileRoot, 'tools', 'playtest'), 'not a directory\n', 'utf8');
      expect(
        computePhaserSlimFingerprint(resolve(playtestFileRoot), 'slim'),
        'real on-disk regular file at tools/playtest must fail-closed with error',
      ).toBe('error');

      // Positive controls: missing tools/ or missing tools/playtest/ remains valid 16-hex
      absentToolsRoot = mkdtempSync(join(tmpdir(), 'ashtide-r114-note-absent-tools-'));
      writeFileSync(join(absentToolsRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      expect(computePhaserSlimFingerprint(resolve(absentToolsRoot), 'slim')).toMatch(/^[0-9a-f]{16}$/);
      mkdirSync(join(absentToolsRoot, 'tools', 'release'), { recursive: true });
      writeFileSync(join(absentToolsRoot, 'tools', 'release', 'clean.cjs'), 'module.exports = 1;\n', 'utf8');
      expect(computePhaserSlimFingerprint(resolve(absentToolsRoot), 'slim')).toMatch(/^[0-9a-f]{16}$/);
    } finally {
      if (toolsFileRoot !== null) {
        rmSync(toolsFileRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
      if (playtestFileRoot !== null) {
        rmSync(playtestFileRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
      if (absentToolsRoot !== null) {
        rmSync(absentToolsRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });

  it('[R115-4] computePhaserSlimFingerprint rejects node_modules/phaser symlink or non-directory and non-directory node_modules while preserving legitimate Windows worktree node_modules junctions', () => {
    const dirLinkType: 'junction' | 'dir' = process.platform === 'win32' ? 'junction' : 'dir';
    const tempDirs: string[] = [];
    const makeTempDir = (prefix: string): string => {
      const dir = mkdtempSync(join(tmpdir(), prefix));
      tempDirs.push(dir);
      return dir;
    };

    try {
      // 1. node_modules/phaser is a junction/symlink to an external directory -> MUST fail-closed with 'error'
      const phaserSymlinkRoot = makeTempDir('ashtide-r115-4-phaser-symlink-');
      const externalPhaserTarget = makeTempDir('ashtide-r115-4-ext-phaser-');
      writeFileSync(join(phaserSymlinkRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      writeFileSync(join(externalPhaserTarget, 'package.json'), '{"name":"phaser","version":"3.90.0"}\n', 'utf8');
      mkdirSync(join(phaserSymlinkRoot, 'node_modules'), { recursive: true });
      symlinkSync(externalPhaserTarget, join(phaserSymlinkRoot, 'node_modules', 'phaser'), dirLinkType);
      expect(
        computePhaserSlimFingerprint(resolve(phaserSymlinkRoot), 'slim'),
        'real on-disk junction/symlink at node_modules/phaser must return error',
      ).toBe('error');

      // 2. node_modules/phaser is a regular file (triggers ENOTDIR for package.json) -> MUST return 'error'
      const phaserFileRoot = makeTempDir('ashtide-r115-4-phaser-file-');
      writeFileSync(join(phaserFileRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      mkdirSync(join(phaserFileRoot, 'node_modules'), { recursive: true });
      writeFileSync(join(phaserFileRoot, 'node_modules', 'phaser'), 'not a directory\n', 'utf8');
      expect(
        computePhaserSlimFingerprint(resolve(phaserFileRoot), 'slim'),
        'real on-disk regular file at node_modules/phaser must return error',
      ).toBe('error');

      // 3. node_modules is a regular file (triggers ENOTDIR for phaser/package.json) -> MUST return 'error'
      const nodeModulesFileRoot = makeTempDir('ashtide-r115-4-nm-file-');
      writeFileSync(join(nodeModulesFileRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      writeFileSync(join(nodeModulesFileRoot, 'node_modules'), 'not a directory\n', 'utf8');
      expect(
        computePhaserSlimFingerprint(resolve(nodeModulesFileRoot), 'slim'),
        'real on-disk regular file at node_modules must return error',
      ).toBe('error');

      // 4. Dangling node_modules junction/symlink (target removed) -> MUST fail-closed with 'error'
      const danglingNmRoot = makeTempDir('ashtide-r115-4-nm-dangling-');
      const goneNmTarget = mkdtempSync(join(tmpdir(), 'ashtide-r115-4-nm-gone-'));
      writeFileSync(join(danglingNmRoot, 'vite.config.ts'), 'export default {};\n', 'utf8');
      symlinkSync(goneNmTarget, join(danglingNmRoot, 'node_modules'), dirLinkType);
      rmSync(goneNmTarget, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      expect(
        computePhaserSlimFingerprint(resolve(danglingNmRoot), 'slim'),
        'dangling junction/symlink at node_modules must return error',
      ).toBe('error');

      // 5. Legitimate node_modules junction/dir-symlink pointing to a real directory containing
      //    real phaser/package.json -> MUST return valid 16-hex matching a direct directory copy!
      const realNmRoot = makeTempDir('ashtide-r115-4-nm-real-');
      const sharedNmStore = makeTempDir('ashtide-r115-4-nm-shared-');
      const junctionNmRoot = makeTempDir('ashtide-r115-4-nm-junction-');
      const viteContent = 'export default {};\n';
      const phaserPkgContent = '{"name":"phaser","version":"3.90.0"}\n';
      writeFileSync(join(realNmRoot, 'vite.config.ts'), viteContent, 'utf8');
      mkdirSync(join(realNmRoot, 'node_modules', 'phaser'), { recursive: true });
      writeFileSync(join(realNmRoot, 'node_modules', 'phaser', 'package.json'), phaserPkgContent, 'utf8');

      mkdirSync(join(sharedNmStore, 'phaser'), { recursive: true });
      writeFileSync(join(sharedNmStore, 'phaser', 'package.json'), phaserPkgContent, 'utf8');
      writeFileSync(join(junctionNmRoot, 'vite.config.ts'), viteContent, 'utf8');
      symlinkSync(sharedNmStore, join(junctionNmRoot, 'node_modules'), dirLinkType);

      const directFp = computePhaserSlimFingerprint(resolve(realNmRoot), 'slim');
      const junctionFp = computePhaserSlimFingerprint(resolve(junctionNmRoot), 'slim');
      expect(directFp).toMatch(/^[0-9a-f]{16}$/);
      expect(junctionFp, 'legitimate node_modules junction must produce valid 16-hex').toMatch(/^[0-9a-f]{16}$/);
      expect(junctionFp).toBe(directFp);

      // 6. Positive controls: missing node_modules, missing node_modules/phaser, and real project root -> valid 16-hex
      const missingNmRoot = makeTempDir('ashtide-r115-4-nm-missing-');
      writeFileSync(join(missingNmRoot, 'vite.config.ts'), viteContent, 'utf8');
      expect(
        computePhaserSlimFingerprint(resolve(missingNmRoot), 'slim'),
        'missing node_modules must return valid 16-hex',
      ).toMatch(/^[0-9a-f]{16}$/);

      mkdirSync(join(missingNmRoot, 'node_modules'), { recursive: true });
      expect(
        computePhaserSlimFingerprint(resolve(missingNmRoot), 'slim'),
        'missing node_modules/phaser must return valid 16-hex',
      ).toMatch(/^[0-9a-f]{16}$/);

      expect(
        computePhaserSlimFingerprint(getProjectRoot(), 'slim'),
        'real workspace root (including Windows node_modules junction) must return valid 16-hex',
      ).toMatch(/^[0-9a-f]{16}$/);

      // 7. Nested junction attack: legitimate node_modules junction whose inner phaser is ALSO a junction -> 'error'
      const nestedLinkStore = makeTempDir('ashtide-r115-4-nested-nm-store-');
      const nestedLinkRoot = makeTempDir('ashtide-r115-4-nested-nm-root-');
      symlinkSync(externalPhaserTarget, join(nestedLinkStore, 'phaser'), dirLinkType);
      writeFileSync(join(nestedLinkRoot, 'vite.config.ts'), viteContent, 'utf8');
      symlinkSync(nestedLinkStore, join(nestedLinkRoot, 'node_modules'), dirLinkType);
      expect(
        computePhaserSlimFingerprint(resolve(nestedLinkRoot), 'slim'),
        'symlinked phaser inside junctioned node_modules must still return error',
      ).toBe('error');

      // 8. Virtual FS: node_modules symlink pointing to regular file -> 'error'; lstatSync-only node_modules symlink -> 'error'
      const vRoot = resolve(join(tmpdir(), 'ashtide-r115-4-virtual-nm-file-link'));
      const vVite = join(vRoot, 'vite.config.ts');
      const vNm = join(vRoot, 'node_modules');
      const makeFsError = (code: string): Error & { readonly code: string } => {
        const err = new Error(code) as Error & { code: string };
        err.code = code;
        return err;
      };
      const vBytes = new TextEncoder().encode(viteContent);
      const vLstat = (p: string) => {
        if (p === vRoot) return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
        if (p === vVite) return { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false };
        if (p === vNm) return { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true };
        throw makeFsError('ENOENT');
      };
      expect(
        computePhaserSlimFingerprint(vRoot, 'slim', {
          lstatSync: vLstat,
          statSync: (p: string) =>
            p === vNm
              ? { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false }
              : vLstat(p),
          readdirSync: () => {
            throw makeFsError('ENOENT');
          },
          readFileSync: (p: string) => {
            if (p === vVite) return vBytes;
            throw makeFsError('ENOENT');
          },
        }),
        'node_modules symlink resolving to regular file must return error',
      ).toBe('error');
      expect(
        computePhaserSlimFingerprint(vRoot, 'slim', {
          lstatSync: vLstat,
          readdirSync: () => {
            throw makeFsError('ENOENT');
          },
          readFileSync: (p: string) => {
            if (p === vVite) return vBytes;
            throw makeFsError('ENOENT');
          },
        }),
        'lstatSync-only mock with node_modules symlink must fail-closed with error',
      ).toBe('error');
    } finally {
      for (let i = tempDirs.length - 1; i >= 0; i -= 1) {
        rmSync(tempDirs[i]!, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
      }
    }
  });
});
