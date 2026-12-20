/// <reference path="./node-env.d.ts" />
import { spawn, spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertSafeBaseDir,
  dirnameForPathPlatform,
  inspectPathColonAndReservedDevice,
  resolveForPathPlatform,
  validateChromePath,
  WINDOWS_DEVICE_PREFIX_REGEX,
  WINDOWS_DRIVE_RELATIVE_REGEX,
} from './path-safety.ts';
import {
  BOOT_SHELL_DISMISSED_SNIPPET,
  DEFAULT_VERIFY_PORT,
  DEFAULT_VERIFY_SUBPATH,
  findLatestReleaseZip,
  MOBILE_VERIFY_DEVICE_SCALE_FACTOR,
  MOBILE_VERIFY_PLATFORM,
  MOBILE_VERIFY_USER_AGENT,
  MOBILE_VERIFY_VIEWPORT_HEIGHT,
  MOBILE_VERIFY_VIEWPORT_WIDTH,
  normalizeVerifySubpath,
  resolveChromeExecutable,
  startStaticReleaseServer,
  WEBGL_TELEMETRY_PRELOAD_SCRIPT,
} from './verify.ts';
import { extractZipSafe } from './zip.ts';

export { BOOT_SHELL_DISMISSED_SNIPPET, WEBGL_TELEMETRY_PRELOAD_SCRIPT };

export const DEFAULT_BENCH_DIR = 'dist';
export const DEFAULT_BENCH_RUNS = 5;
export const MIN_BENCH_RUNS = 1;
export const MAX_BENCH_RUNS = 15;
export const DEFAULT_BENCH_PORT = DEFAULT_VERIFY_PORT;
export const DEFAULT_BENCH_SUBPATH = DEFAULT_VERIFY_SUBPATH;
export const DEFAULT_BENCH_ROUTE: BenchRouteKind = 'root';
export const DEFAULT_BENCH_THROTTLE: ThrottlePresetName = 'none';
export const DEFAULT_BENCH_RENDERER: BenchRendererMode = 'auto';
export const DEFAULT_BENCH_COMPRESSION: BenchCompressionMode = 'gzip';
export const DEFAULT_BENCH_DEVICE: BenchDevicePresetName = 'desktop';
export const BENCH_VIEWPORT_WIDTH = 1280;
export const BENCH_VIEWPORT_HEIGHT = 720;
export const BENCH_MOBILE_VIEWPORT_WIDTH = MOBILE_VERIFY_VIEWPORT_WIDTH;
export const BENCH_MOBILE_VIEWPORT_HEIGHT = MOBILE_VERIFY_VIEWPORT_HEIGHT;
export const BENCH_MOBILE_DEVICE_SCALE_FACTOR = MOBILE_VERIFY_DEVICE_SCALE_FACTOR;
export const BENCH_MOBILE_USER_AGENT = MOBILE_VERIFY_USER_AGENT;

const DEVTOOLS_ENDPOINT_REGEX =
  /DevTools listening on ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)\//;
export const MAX_CHROME_STDERR_CHARS = 16_384;
export const DEVTOOLS_SCAN_WINDOW_CHARS = 2_048;
const BENCH_SEED_QUERY = '?seed=20261207';
const ASCII_CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

export interface BenchDevToolsEndpoint {
  readonly host: string;
  readonly port: number;
}

export interface BenchCliErrorPayload {
  readonly schemaVersion: 1;
  readonly ok: false;
  readonly timestampIso: string;
  readonly errors: readonly string[];
}

export function parseBenchDevToolsEndpoint(text: string): BenchDevToolsEndpoint | null {
  const re = new RegExp(DEVTOOLS_ENDPOINT_REGEX.source, 'g');
  let match = re.exec(text);
  while (match !== null) {
    if (match[1] !== undefined && match[2] !== undefined) {
      const port = Number(match[2]);
      if (Number.isInteger(port) && port >= 1 && port <= 65_535) {
        return { host: match[1], port };
      }
    }
    match = re.exec(text);
  }
  return null;
}

export class ChromeStderrDevToolsTracker {
  private readonly maxStderrChars: number;
  private readonly scanWindowChars: number;
  private stderrTail = '';
  private scanWindow = '';
  private detectedEndpoint: BenchDevToolsEndpoint | null = null;

  public constructor(
    maxStderrChars = MAX_CHROME_STDERR_CHARS,
    scanWindowChars = DEVTOOLS_SCAN_WINDOW_CHARS,
  ) {
    if (!Number.isInteger(maxStderrChars) || maxStderrChars < 1) {
      throw new Error(
        `Invalid maxStderrChars=${String(maxStderrChars)}: expected positive integer`,
      );
    }
    if (!Number.isInteger(scanWindowChars) || scanWindowChars < 64) {
      throw new Error(
        `Invalid scanWindowChars=${String(scanWindowChars)}: expected integer >= 64`,
      );
    }
    this.maxStderrChars = maxStderrChars;
    this.scanWindowChars = scanWindowChars;
  }

  public push(chunkText: string): BenchDevToolsEndpoint | null {
    if (chunkText.length === 0) {
      return this.detectedEndpoint;
    }

    if (chunkText.length >= this.maxStderrChars) {
      this.stderrTail = chunkText.slice(-this.maxStderrChars);
    } else {
      const combinedTail = this.stderrTail + chunkText;
      this.stderrTail =
        combinedTail.length > this.maxStderrChars
          ? combinedTail.slice(-this.maxStderrChars)
          : combinedTail;
    }

    if (this.detectedEndpoint === null) {
      const scanCandidate = this.scanWindow + chunkText;
      const endpoint = parseBenchDevToolsEndpoint(scanCandidate);
      if (endpoint !== null) {
        this.detectedEndpoint = endpoint;
        this.scanWindow = '';
      } else {
        this.scanWindow =
          scanCandidate.length > this.scanWindowChars
            ? scanCandidate.slice(-this.scanWindowChars)
            : scanCandidate;
      }
    }

    return this.detectedEndpoint;
  }

  public getEndpoint(): BenchDevToolsEndpoint | null {
    return this.detectedEndpoint;
  }

  public getStderrTail(): string {
    return this.stderrTail;
  }
}

export function isLeakedSameOriginSubpathRequest(
  reqUrl: string,
  expectedRoutePrefix: string,
): boolean {
  let parsedReq: URL;
  let parsedExpected: URL;
  try {
    parsedReq = new URL(reqUrl);
    parsedExpected = new URL(expectedRoutePrefix);
  } catch {
    return false;
  }
  if (
    (parsedReq.protocol !== 'http:' && parsedReq.protocol !== 'https:') ||
    (parsedExpected.protocol !== 'http:' && parsedExpected.protocol !== 'https:')
  ) {
    return false;
  }
  if (parsedReq.origin !== parsedExpected.origin) {
    return false;
  }
  const normalizedPrefixPath = parsedExpected.pathname.endsWith('/')
    ? parsedExpected.pathname
    : `${parsedExpected.pathname}/`;
  return !parsedReq.pathname.startsWith(normalizedPrefixPath);
}

export type BenchRouteKind = 'root' | 'subpath';
export type ThrottlePresetName = 'none' | '4g' | 'fast3g';
export type BenchRendererMode = 'auto' | 'canvas';
export type BenchRendererKind = 'webgl' | 'canvas' | 'unknown';
export type BenchCompressionMode = 'br' | 'gzip' | 'none';
export type BenchDevicePresetName = 'desktop' | 'mobile';

export interface BenchDevicePreset {
  readonly name: BenchDevicePresetName;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly mobile: boolean;
  readonly userAgent: string | null;
  readonly platform: string | null;
}

const DEVICE_PRESETS: Readonly<Record<BenchDevicePresetName, BenchDevicePreset>> = {
  desktop: {
    name: 'desktop',
    label: 'Desktop 1280x720@1x',
    width: BENCH_VIEWPORT_WIDTH,
    height: BENCH_VIEWPORT_HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
    userAgent: null,
    platform: null,
  },
  mobile: {
    name: 'mobile',
    label: 'Android Pixel 7 390x844@3x',
    width: BENCH_MOBILE_VIEWPORT_WIDTH,
    height: BENCH_MOBILE_VIEWPORT_HEIGHT,
    deviceScaleFactor: BENCH_MOBILE_DEVICE_SCALE_FACTOR,
    mobile: true,
    userAgent: BENCH_MOBILE_USER_AGENT,
    platform: MOBILE_VERIFY_PLATFORM,
  },
};

export interface CdpNetworkConditions {
  readonly offline: boolean;
  readonly latency: number;
  readonly downloadThroughput: number;
  readonly uploadThroughput: number;
}

export interface ThrottlePreset {
  readonly name: ThrottlePresetName;
  readonly label: string;
  readonly cdpConditions: CdpNetworkConditions | null;
}

const THROTTLE_PRESETS: Readonly<Record<ThrottlePresetName, ThrottlePreset>> = {
  none: {
    name: 'none',
    label: 'None (Unthrottled Local)',
    cdpConditions: null,
  },
  '4g': {
    name: '4g',
    label: 'Regular 4G (~10 Mbps, 40ms RTT)',
    cdpConditions: {
      offline: false,
      latency: 40,
      downloadThroughput: Math.floor((10 * 1024 * 1024) / 8),
      uploadThroughput: Math.floor((3 * 1024 * 1024) / 8),
    },
  },
  fast3g: {
    name: 'fast3g',
    label: 'Fast 3G (1.6 Mbps, 150ms RTT)',
    cdpConditions: {
      offline: false,
      latency: 150,
      downloadThroughput: Math.floor((1.6 * 1024 * 1024) / 8),
      uploadThroughput: Math.floor((750 * 1024) / 8),
    },
  },
};

export interface NumericSummary {
  readonly count: number;
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
}

export interface BenchRunResult {
  readonly runIndex: number;
  readonly ok: boolean;
  readonly firstPaintMs: number | null;
  readonly fcpMs: number | null;
  readonly domInteractiveMs: number;
  readonly domContentLoadedMs: number;
  readonly loadEventEndMs: number;
  readonly canvasReadyMs: number;
  readonly bootShellDismissed: boolean;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly rendererKind: BenchRendererKind;
  readonly webglShaders?: number;
  readonly webglPrograms?: number;
  readonly requestCount: number;
  readonly jsRequestCount: number;
  readonly transferBytes: number;
  readonly encodedBodyBytes: number;
  readonly decodedBodyBytes: number;
  readonly consoleErrors: readonly string[];
  readonly pageErrors: readonly string[];
  readonly failedRequests: readonly string[];
  readonly errors: readonly string[];
}

export interface BenchSummary {
  readonly totalRuns: number;
  readonly passedRuns: number;
  readonly failedRuns: number;
  readonly firstPaintMs: NumericSummary | null;
  readonly fcpMs: NumericSummary | null;
  readonly domInteractiveMs: NumericSummary | null;
  readonly domContentLoadedMs: NumericSummary | null;
  readonly loadEventEndMs: NumericSummary | null;
  readonly canvasReadyMs: NumericSummary | null;
  readonly requestCount: NumericSummary | null;
  readonly jsRequestCount: NumericSummary | null;
  readonly transferBytes: NumericSummary | null;
  readonly encodedBodyBytes: NumericSummary | null;
  readonly decodedBodyBytes: NumericSummary | null;
  readonly totalConsoleErrors: number;
  readonly totalPageErrors: number;
  readonly totalFailedRequests: number;
  readonly bootShellDismissedCount: number;
  readonly rendererKinds: readonly BenchRendererKind[];
  readonly webglShaders?: NumericSummary | null;
  readonly webglPrograms?: NumericSummary | null;
}

export interface BenchLoadOptions {
  readonly dirPath?: string;
  readonly zipPath?: string;
  readonly baseDir?: string;
  readonly runs?: number;
  readonly port?: number;
  readonly route?: BenchRouteKind;
  readonly subpath?: string;
  readonly throttle?: ThrottlePresetName;
  readonly renderer?: BenchRendererMode;
  readonly compression?: BenchCompressionMode;
  readonly device?: BenchDevicePresetName;
  readonly maxWebglPrograms?: number;
  readonly chromePath?: string;
  readonly browserTimeoutMs?: number;
}

export interface BenchLoadReport {
  readonly schemaVersion: 1;
  readonly ok: boolean;
  readonly timestampIso: string;
  readonly sourceKind: 'dir' | 'zip';
  readonly sourcePath: string;
  readonly route: BenchRouteKind;
  readonly subpath: string;
  readonly url: string;
  readonly throttle: ThrottlePreset;
  readonly renderer: BenchRendererMode;
  readonly compression: BenchCompressionMode;
  readonly device?: BenchDevicePreset;
  readonly maxWebglPrograms?: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly chromeExecutable: string;
  readonly runs: readonly BenchRunResult[];
  readonly summary: BenchSummary;
  readonly errors: readonly string[];
}

export interface ParsedBenchCliArgs {
  readonly help: boolean;
  readonly json: boolean;
  readonly dirPath?: string;
  readonly zipPath?: string;
  readonly runs: number;
  readonly port: number;
  readonly route: BenchRouteKind;
  readonly subpath: string;
  readonly throttle: ThrottlePresetName;
  readonly renderer: BenchRendererMode;
  readonly compression: BenchCompressionMode;
  readonly device: BenchDevicePresetName;
  readonly maxWebglPrograms?: number;
  readonly chromePath?: string;
  readonly outPath?: string;
}

function roundToDecimals(value: number, decimals: number): number {
  if (decimals <= 0) {
    const rounded = Math.round(value);
    return rounded === 0 ? 0 : rounded;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

export function computeNumericSummary(
  values: readonly number[],
  decimals = 1,
): NumericSummary | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) {
    throw new Error(`Invalid decimals=${String(decimals)}: expected integer in [0, 6]`);
  }

  const finite: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i]!;
    if (Number.isFinite(val)) {
      finite.push(val);
    }
  }
  if (finite.length === 0) {
    return null;
  }

  finite.sort((a, b) => a - b);

  const count = finite.length;
  const minVal = finite[0]!;
  const maxVal = finite[count - 1]!;
  const mid = Math.floor(count / 2);
  const medianVal =
    count % 2 === 1 ? finite[mid]! : (finite[mid - 1]! + finite[mid]!) / 2;

  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += finite[i]!;
  }
  const meanVal = sum / count;

  return {
    count,
    median: roundToDecimals(medianVal, decimals),
    min: roundToDecimals(minVal, decimals),
    max: roundToDecimals(maxVal, decimals),
    mean: roundToDecimals(meanVal, decimals),
  };
}

export function getDevicePreset(rawName: string): BenchDevicePreset {
  const normalized = rawName.trim().toLowerCase();
  switch (normalized) {
    case 'desktop':
      return DEVICE_PRESETS.desktop;
    case 'mobile':
      return DEVICE_PRESETS.mobile;
    default:
      throw new Error(
        `Invalid --device="${rawName}": expected "desktop" or "mobile"`,
      );
  }
}

export function getThrottlePreset(rawName: string): ThrottlePreset {
  const normalized = rawName.trim().toLowerCase();
  switch (normalized) {
    case 'none':
      return THROTTLE_PRESETS.none;
    case '4g':
      return THROTTLE_PRESETS['4g'];
    case 'fast3g':
      return THROTTLE_PRESETS.fast3g;
    default:
      throw new Error(
        `Invalid --throttle="${rawName}": expected one of none, 4g, fast3g`,
      );
  }
}

export function summarizeBenchRuns(runs: readonly BenchRunResult[]): BenchSummary {
  const passed = runs.filter((r) => r.ok);
  const sample = passed.length > 0 ? passed : runs;

  const fpValues: number[] = [];
  const fcpValues: number[] = [];
  const domInteractiveValues: number[] = [];
  const domContentLoadedValues: number[] = [];
  const loadEventEndValues: number[] = [];
  const canvasReadyValues: number[] = [];
  const requestCountValues: number[] = [];
  const jsRequestCountValues: number[] = [];
  const transferBytesValues: number[] = [];
  const encodedBodyBytesValues: number[] = [];
  const decodedBodyBytesValues: number[] = [];
  const webglShaderValues: number[] = [];
  const webglProgramValues: number[] = [];
  const hasWebglSample = sample.some((r) => r.rendererKind === 'webgl');

  for (let i = 0; i < sample.length; i += 1) {
    const run = sample[i]!;
    if (run.firstPaintMs !== null) {
      fpValues.push(run.firstPaintMs);
    }
    if (run.fcpMs !== null) {
      fcpValues.push(run.fcpMs);
    }
    domInteractiveValues.push(run.domInteractiveMs);
    domContentLoadedValues.push(run.domContentLoadedMs);
    loadEventEndValues.push(run.loadEventEndMs);
    canvasReadyValues.push(run.canvasReadyMs);
    requestCountValues.push(run.requestCount);
    jsRequestCountValues.push(run.jsRequestCount);
    transferBytesValues.push(run.transferBytes);
    encodedBodyBytesValues.push(run.encodedBodyBytes);
    decodedBodyBytesValues.push(run.decodedBodyBytes);
    if (!hasWebglSample || run.rendererKind === 'webgl') {
      if (typeof run.webglShaders === 'number' && Number.isFinite(run.webglShaders)) {
        webglShaderValues.push(run.webglShaders);
      }
      if (typeof run.webglPrograms === 'number' && Number.isFinite(run.webglPrograms)) {
        webglProgramValues.push(run.webglPrograms);
      }
    }
  }

  let totalConsoleErrors = 0;
  let totalPageErrors = 0;
  let totalFailedRequests = 0;
  let bootShellDismissedCount = 0;
  const rendererKindsSet = new Set<BenchRendererKind>();

  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]!;
    totalConsoleErrors += run.consoleErrors.length;
    totalPageErrors += run.pageErrors.length;
    totalFailedRequests += run.failedRequests.length;
    if (run.bootShellDismissed) {
      bootShellDismissedCount += 1;
    }
    rendererKindsSet.add(run.rendererKind);
  }

  return {
    totalRuns: runs.length,
    passedRuns: passed.length,
    failedRuns: runs.length - passed.length,
    firstPaintMs: computeNumericSummary(fpValues, 1),
    fcpMs: computeNumericSummary(fcpValues, 1),
    domInteractiveMs: computeNumericSummary(domInteractiveValues, 1),
    domContentLoadedMs: computeNumericSummary(domContentLoadedValues, 1),
    loadEventEndMs: computeNumericSummary(loadEventEndValues, 1),
    canvasReadyMs: computeNumericSummary(canvasReadyValues, 1),
    requestCount: computeNumericSummary(requestCountValues, 0),
    jsRequestCount: computeNumericSummary(jsRequestCountValues, 0),
    transferBytes: computeNumericSummary(transferBytesValues, 0),
    encodedBodyBytes: computeNumericSummary(encodedBodyBytesValues, 0),
    decodedBodyBytes: computeNumericSummary(decodedBodyBytesValues, 0),
    totalConsoleErrors,
    totalPageErrors,
    totalFailedRequests,
    bootShellDismissedCount,
    rendererKinds: Array.from(rendererKindsSet),
    ...(webglShaderValues.length > 0
      ? { webglShaders: computeNumericSummary(webglShaderValues, 0) }
      : {}),
    ...(webglProgramValues.length > 0
      ? { webglPrograms: computeNumericSummary(webglProgramValues, 0) }
      : {}),
  };
}

function killProcessTree(pid: number | undefined): void {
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

interface CdpMessage {
  readonly id?: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly message?: string; readonly code?: number };
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

export class BenchCdpClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      readonly resolve: (value: Record<string, unknown>) => void;
      readonly reject: (err: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly listeners = new Map<string, Set<(params: Record<string, unknown>) => void>>();

  public async connect(wsUrl: string, timeoutMs = 10_000): Promise<void> {
    await new Promise<void>((resolveConnect, rejectConnect) => {
      const ws = new WebSocket(wsUrl);
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          rejectConnect(new Error(`Timed out connecting to CDP WebSocket ${wsUrl}`));
        }
      }, timeoutMs);

      ws.addEventListener('open', () => {
        if (settled) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.ws = ws;
        resolveConnect();
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectConnect(new Error(`CDP WebSocket error connecting to ${wsUrl}`));
        }
      });

      ws.addEventListener('close', () => {
        const isCurrent = this.ws === ws;
        if (isCurrent) {
          this.ws = null;
        }
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectConnect(new Error(`CDP WebSocket closed before opening (${wsUrl})`));
          return;
        }
        if (!isCurrent) {
          return;
        }
        for (const [id, entry] of this.pending) {
          clearTimeout(entry.timer);
          this.pending.delete(id);
          entry.reject(new Error('CDP WebSocket closed'));
        }
      });

      ws.addEventListener('message', (ev: MessageEvent) => {
        if (this.ws !== ws) {
          return;
        }
        const raw = typeof ev.data === 'string' ? ev.data : String(ev.data);
        let parsed: CdpMessage;
        try {
          parsed = JSON.parse(raw) as CdpMessage;
        } catch {
          return;
        }
        if (typeof parsed.id === 'number') {
          const entry = this.pending.get(parsed.id);
          if (entry === undefined) {
            return;
          }
          this.pending.delete(parsed.id);
          clearTimeout(entry.timer);
          if (parsed.error !== undefined) {
            entry.reject(new Error(parsed.error.message ?? 'Unknown CDP error'));
          } else {
            entry.resolve(parsed.result ?? {});
          }
          return;
        }
        if (typeof parsed.method === 'string') {
          const set = this.listeners.get(parsed.method);
          if (set !== undefined) {
            const params = parsed.params ?? {};
            for (const fn of set) {
              fn(params);
            }
          }
        }
      });
    });
  }

  public on(method: string, fn: (params: Record<string, unknown>) => void): void {
    let set = this.listeners.get(method);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(fn);
  }

  public send(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 15_000,
  ): Promise<Record<string, unknown>> {
    const ws = this.ws;
    if (ws === null || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP socket not open for "${method}"`));
    }
    const id = this.nextId;
    this.nextId += 1;

    return new Promise((resolveCmd, rejectCmd) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCmd(new Error(`CDP command "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve: resolveCmd, reject: rejectCmd, timer });
      const payload = params === undefined ? { id, method } : { id, method, params };
      try {
        ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectCmd(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async evaluate<T>(expression: string, timeoutMs = 15_000): Promise<T | undefined> {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: false },
      timeoutMs,
    );
    if (res['exceptionDetails'] !== undefined) {
      throw new Error(`Runtime.evaluate exception: ${JSON.stringify(res['exceptionDetails'])}`);
    }
    const resultObj = res['result'] as { readonly value?: unknown } | undefined;
    return resultObj?.value as T | undefined;
  }

  public close(): void {
    const ws = this.ws;
    this.ws = null;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new Error('CDP client closed'));
    }
    if (ws !== null) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }
}

async function waitForDevToolsWsUrl(
  endpoint: BenchDevToolsEndpoint,
  timeoutMs: number,
  isProcessExited?: () => boolean,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const listUrl = `http://${endpoint.host}:${endpoint.port}/json/list`;
  let lastErr = 'no page target';

  while (Date.now() < deadline) {
    if (isProcessExited?.() === true) {
      throw new Error(
        `Chrome exited before DevTools page target became ready on ${endpoint.host}:${endpoint.port}`,
      );
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      break;
    }
    try {
      const res = await fetch(listUrl, {
        signal: AbortSignal.timeout(Math.max(100, Math.min(2_000, remaining))),
      });
      if (res.ok) {
        const targets = (await res.json()) as unknown;
        if (Array.isArray(targets)) {
          for (let i = 0; i < targets.length; i += 1) {
            const candidate = targets[i] as {
              readonly type?: unknown;
              readonly webSocketDebuggerUrl?: unknown;
            };
            if (
              candidate?.type === 'page' &&
              typeof candidate.webSocketDebuggerUrl === 'string' &&
              candidate.webSocketDebuggerUrl.length > 0
            ) {
              return candidate.webSocketDebuggerUrl;
            }
          }
        }
      } else {
        lastErr = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    const sleepMs = Math.min(100, Math.max(0, deadline - Date.now()));
    if (sleepMs > 0) {
      await new Promise<void>((r) => setTimeout(r, sleepMs));
    }
  }

  throw new Error(
    `Timed out waiting for Chrome DevTools page target on ${endpoint.host}:${endpoint.port}: ${lastErr}`,
  );
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export function recordObservedCdpHttpUrls(
  eventMethod: 'Network.requestWillBeSent' | 'Network.responseReceived',
  ev: Record<string, unknown>,
  observedHttpUrls: Set<string>,
): void {
  if (eventMethod === 'Network.requestWillBeSent') {
    const reqObj = ev['request'] as { readonly url?: unknown } | undefined;
    const reqUrl = typeof reqObj?.url === 'string' ? reqObj.url : '';
    if (isHttpUrl(reqUrl)) {
      observedHttpUrls.add(reqUrl);
    }
    const redirectResponse = ev['redirectResponse'] as { readonly url?: unknown } | undefined;
    const redirectUrl = typeof redirectResponse?.url === 'string' ? redirectResponse.url : '';
    if (isHttpUrl(redirectUrl)) {
      observedHttpUrls.add(redirectUrl);
    }
    return;
  }
  const response = ev['response'] as { readonly url?: unknown } | undefined;
  const respUrl = typeof response?.url === 'string' ? response.url : '';
  if (isHttpUrl(respUrl)) {
    observedHttpUrls.add(respUrl);
  }
}

function isJsRequestUrl(url: string): boolean {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return pathname.endsWith('.js') || pathname.endsWith('.mjs');
  } catch {
    return false;
  }
}

function resolveDefaultTimeoutMs(throttle: ThrottlePresetName): number {
  switch (throttle) {
    case 'fast3g':
      return 60_000;
    case '4g':
      return 35_000;
    case 'none':
      return 25_000;
  }
}

interface TrackedNetworkRequest {
  url: string;
  status: number;
  resourceType: string;
  mimeType: string;
  encodedDataLength: number;
}

interface CanvasPollSnapshot {
  readonly canvasReady: boolean;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}

interface SettlePollSnapshot {
  readonly loadComplete: boolean;
  readonly bootShellDismissed: boolean;
}

interface FinalMetricsSnapshot {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly rendererKind: BenchRendererKind;
  readonly webglShaders: number | null;
  readonly webglPrograms: number | null;
  readonly bootShellDismissed: boolean;
  readonly firstPaintMs: number | null;
  readonly fcpMs: number | null;
  readonly domInteractiveMs: number;
  readonly domContentLoadedMs: number;
  readonly loadEventEndMs: number;
  readonly perfRequestCount: number;
  readonly perfJsRequestCount: number;
  readonly transferBytes: number;
  readonly encodedBodyBytes: number;
  readonly decodedBodyBytes: number;
}

export function evaluateBenchRunRenderer(params: {
  readonly runIndex: number;
  readonly renderer: BenchRendererMode;
  readonly rendererKind: BenchRendererKind;
}): string | null {
  if (params.renderer === 'canvas') {
    if (params.rendererKind !== 'canvas') {
      return `run #${params.runIndex}: expected Canvas2D fallback renderer ("canvas"), got "${params.rendererKind}"`;
    }
    return null;
  }
  if (params.rendererKind === 'unknown') {
    return `run #${params.runIndex}: unable to detect active renderer ("unknown")`;
  }
  return null;
}

export function evaluateAutoRendererConsistency(
  renderer: BenchRendererMode,
  runs: readonly Pick<BenchRunResult, 'runIndex' | 'ok' | 'rendererKind'>[],
): string | null {
  if (renderer !== 'auto') {
    return null;
  }
  const webglRunIndices: number[] = [];
  const canvasRunIndices: number[] = [];
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]!;
    if (run.rendererKind === 'webgl') {
      webglRunIndices.push(run.runIndex);
    } else if (run.rendererKind === 'canvas') {
      canvasRunIndices.push(run.runIndex);
    }
  }
  if (webglRunIndices.length > 0 && canvasRunIndices.length > 0) {
    return `inconsistent renderers across --renderer=auto runs: mixed WebGL (${webglRunIndices.length}: #${webglRunIndices.join(', #')}) and Canvas2D (${canvasRunIndices.length}: #${canvasRunIndices.join(', #')}); benchmark runs must use a single consistent renderer`;
  }
  return null;
}

export function evaluateWebglProgramBudget(params: {
  readonly runIndex: number;
  readonly maxWebglPrograms: number | undefined;
  readonly webglPrograms: number | undefined;
  readonly webglShaders: number | undefined;
  readonly renderer?: BenchRendererMode;
  readonly rendererKind?: BenchRendererKind;
}): string | null {
  if (params.maxWebglPrograms === undefined) {
    return null;
  }
  if (!Number.isSafeInteger(params.maxWebglPrograms) || params.maxWebglPrograms < 0) {
    throw new Error(
      `Invalid maxWebglPrograms=${String(params.maxWebglPrograms)}: expected non-negative safe integer`,
    );
  }
  if (
    params.webglPrograms === undefined ||
    !Number.isFinite(params.webglPrograms) ||
    params.webglPrograms < 0
  ) {
    return `run #${params.runIndex}: WebGL telemetry unavailable; cannot enforce --max-webgl-programs=${params.maxWebglPrograms}`;
  }
  const programs = Math.floor(params.webglPrograms);
  const shadersText =
    params.webglShaders !== undefined &&
    Number.isFinite(params.webglShaders) &&
    params.webglShaders >= 0
      ? String(Math.floor(params.webglShaders))
      : 'unknown';
  if (params.maxWebglPrograms >= 1 && params.renderer !== 'canvas') {
    if (params.rendererKind !== undefined && params.rendererKind !== 'webgl') {
      return `run #${params.runIndex}: expected WebGL renderer to enforce --max-webgl-programs=${params.maxWebglPrograms}, got "${params.rendererKind}" (programs=${programs}, shaders=${shadersText})`;
    }
    if (programs < 1) {
      return `run #${params.runIndex}: expected >= 1 WebGL program to enforce --max-webgl-programs=${params.maxWebglPrograms}, got ${programs} (shaders=${shadersText})`;
    }
  }
  if (programs > params.maxWebglPrograms) {
    return `run #${params.runIndex}: WebGL program count ${programs} exceeded --max-webgl-programs=${params.maxWebglPrograms} (shaders=${shadersText})`;
  }
  return null;
}

const CANVAS_POLL_EXPRESSION = `(() => {
  const canvas = document.querySelector('#app canvas');
  return {
    canvasReady: Boolean(canvas && canvas.width > 0 && canvas.height > 0),
    canvasWidth: canvas ? canvas.width : 0,
    canvasHeight: canvas ? canvas.height : 0,
  };
})()`;

const SETTLE_POLL_EXPRESSION = `(() => {
  const navEntries = performance.getEntriesByType('navigation');
  const nav = navEntries.length > 0 ? navEntries[0] : null;${BOOT_SHELL_DISMISSED_SNIPPET}
  return {
    loadComplete: document.readyState === 'complete' && Boolean(nav && nav.loadEventEnd > 0),
    bootShellDismissed,
  };
})()`;

export const FINAL_METRICS_EXPRESSION = `(() => {
  const canvas = document.querySelector('#app canvas');
  const canvasWidth = canvas ? canvas.width : 0;
  const canvasHeight = canvas ? canvas.height : 0;

  let rendererKind = 'unknown';
  if (canvas) {
    try {
      const gl2 = canvas.getContext('webgl2');
      const gl1 = gl2 ? null : canvas.getContext('webgl');
      const glExp = gl2 || gl1 ? null : canvas.getContext('experimental-webgl');
      if (gl2 || gl1 || glExp) {
        rendererKind = 'webgl';
      } else if (canvas.getContext('2d')) {
        rendererKind = 'canvas';
      }
    } catch {
      rendererKind = 'unknown';
    }
  }${BOOT_SHELL_DISMISSED_SNIPPET}

  const paintEntries = performance.getEntriesByType('paint');
  let firstPaintMs = null;
  let fcpMs = null;
  for (let i = 0; i < paintEntries.length; i += 1) {
    const entry = paintEntries[i];
    if (entry.name === 'first-paint' && Number.isFinite(entry.startTime)) {
      firstPaintMs = entry.startTime;
    } else if (entry.name === 'first-contentful-paint' && Number.isFinite(entry.startTime)) {
      fcpMs = entry.startTime;
    }
  }

  const navEntries = performance.getEntriesByType('navigation');
  const nav = navEntries.length > 0 ? navEntries[0] : null;
  const domInteractiveMs = nav && Number.isFinite(nav.domInteractive) ? nav.domInteractive : 0;
  const domContentLoadedMs =
    nav && Number.isFinite(nav.domContentLoadedEventEnd) ? nav.domContentLoadedEventEnd : 0;
  const loadEventEndMs = nav && Number.isFinite(nav.loadEventEnd) ? nav.loadEventEnd : 0;

  let perfRequestCount = 0;
  let perfJsRequestCount = 0;
  let transferBytes = 0;
  let encodedBodyBytes = 0;
  let decodedBodyBytes = 0;

  const isHttp = (u) => typeof u === 'string' && (u.startsWith('http://') || u.startsWith('https://'));
  const isJs = (u) => {
    try {
      const p = new URL(u).pathname.toLowerCase();
      return p.endsWith('.js') || p.endsWith('.mjs');
    } catch {
      return false;
    }
  };

  if (nav && isHttp(nav.name)) {
    perfRequestCount += 1;
    if (Number.isFinite(nav.transferSize) && nav.transferSize > 0) transferBytes += nav.transferSize;
    if (Number.isFinite(nav.encodedBodySize) && nav.encodedBodySize > 0) encodedBodyBytes += nav.encodedBodySize;
    if (Number.isFinite(nav.decodedBodySize) && nav.decodedBodySize > 0) decodedBodyBytes += nav.decodedBodySize;
  }

  const resEntries = performance.getEntriesByType('resource');
  for (let i = 0; i < resEntries.length; i += 1) {
    const r = resEntries[i];
    if (!isHttp(r.name)) continue;
    perfRequestCount += 1;
    if (r.initiatorType === 'script' || isJs(r.name)) {
      perfJsRequestCount += 1;
    }
    if (Number.isFinite(r.transferSize) && r.transferSize > 0) transferBytes += r.transferSize;
    if (Number.isFinite(r.encodedBodySize) && r.encodedBodySize > 0) encodedBodyBytes += r.encodedBodySize;
    if (Number.isFinite(r.decodedBodySize) && r.decodedBodySize > 0) decodedBodyBytes += r.decodedBodySize;
  }

  const glStats = window.__ASHTIDE_BENCH_GL__;
  const glReady = Boolean(glStats && typeof glStats === 'object' && glStats.ready === true);
  const webglShaders =
    glReady && typeof glStats.shaders === 'number' && Number.isFinite(glStats.shaders) && glStats.shaders >= 0
      ? Math.floor(glStats.shaders)
      : null;
  const webglPrograms =
    glReady && typeof glStats.programs === 'number' && Number.isFinite(glStats.programs) && glStats.programs >= 0
      ? Math.floor(glStats.programs)
      : null;

  return {
    canvasWidth,
    canvasHeight,
    rendererKind,
    webglShaders,
    webglPrograms,
    bootShellDismissed,
    firstPaintMs,
    fcpMs,
    domInteractiveMs,
    domContentLoadedMs,
    loadEventEndMs,
    perfRequestCount,
    perfJsRequestCount,
    transferBytes,
    encodedBodyBytes,
    decodedBodyBytes,
  };
})()`;

export interface BenchNetworkTotals {
  readonly requestCount: number;
  readonly jsRequestCount: number;
  readonly transferBytes: number;
}

export class BenchNetworkTracker {
  private readonly requestsById = new Map<string, TrackedNetworkRequest>();
  private redirectSeq = 0;

  public onRequestWillBeSent(ev: Record<string, unknown>): void {
    const requestId = typeof ev['requestId'] === 'string' ? ev['requestId'] : '';
    const reqObj = ev['request'] as { readonly url?: unknown } | undefined;
    const reqUrl = typeof reqObj?.url === 'string' ? reqObj.url : '';
    const resourceType = typeof ev['type'] === 'string' ? ev['type'] : '';
    if (requestId.length === 0 || !isHttpUrl(reqUrl)) {
      return;
    }

    const redirectResponse = ev['redirectResponse'] as
      | {
          readonly url?: unknown;
          readonly status?: unknown;
          readonly mimeType?: unknown;
          readonly encodedDataLength?: unknown;
        }
      | undefined;

    const existing = this.requestsById.get(requestId);
    if (existing !== undefined) {
      if (
        redirectResponse !== undefined &&
        redirectResponse !== null &&
        typeof redirectResponse === 'object'
      ) {
        const redirUrl =
          typeof redirectResponse.url === 'string' && isHttpUrl(redirectResponse.url)
            ? redirectResponse.url
            : existing.url;
        const redirStatus =
          typeof redirectResponse.status === 'number' ? redirectResponse.status : existing.status;
        const redirMime =
          typeof redirectResponse.mimeType === 'string'
            ? redirectResponse.mimeType
            : existing.mimeType;
        const redirEncoded =
          typeof redirectResponse.encodedDataLength === 'number' &&
          Number.isFinite(redirectResponse.encodedDataLength)
            ? Math.max(0, redirectResponse.encodedDataLength)
            : existing.encodedDataLength;
        this.redirectSeq += 1;
        this.requestsById.set(`${requestId}:redirect:${this.redirectSeq}`, {
          url: redirUrl,
          status: redirStatus,
          resourceType: existing.resourceType,
          mimeType: redirMime,
          encodedDataLength: redirEncoded,
        });
        existing.status = 0;
        existing.mimeType = '';
        existing.encodedDataLength = 0;
      }
      existing.url = reqUrl;
      if (resourceType.length > 0) {
        existing.resourceType = resourceType;
      }
    } else {
      if (
        redirectResponse !== undefined &&
        redirectResponse !== null &&
        typeof redirectResponse === 'object'
      ) {
        const redirUrl =
          typeof redirectResponse.url === 'string' && isHttpUrl(redirectResponse.url)
            ? redirectResponse.url
            : '';
        if (redirUrl.length > 0) {
          const redirStatus =
            typeof redirectResponse.status === 'number' ? redirectResponse.status : 0;
          const redirMime =
            typeof redirectResponse.mimeType === 'string' ? redirectResponse.mimeType : '';
          const redirEncoded =
            typeof redirectResponse.encodedDataLength === 'number' &&
            Number.isFinite(redirectResponse.encodedDataLength)
              ? Math.max(0, redirectResponse.encodedDataLength)
              : 0;
          this.redirectSeq += 1;
          this.requestsById.set(`${requestId}:redirect:${this.redirectSeq}`, {
            url: redirUrl,
            status: redirStatus,
            resourceType,
            mimeType: redirMime,
            encodedDataLength: redirEncoded,
          });
        }
      }
      this.requestsById.set(requestId, {
        url: reqUrl,
        status: 0,
        resourceType,
        mimeType: '',
        encodedDataLength: 0,
      });
    }
  }

  public onResponseReceived(ev: Record<string, unknown>, failedRequests: string[]): void {
    const requestId = typeof ev['requestId'] === 'string' ? ev['requestId'] : '';
    const response = ev['response'] as
      | {
          readonly url?: unknown;
          readonly status?: unknown;
          readonly mimeType?: unknown;
          readonly encodedDataLength?: unknown;
        }
      | undefined;
    const respUrl = typeof response?.url === 'string' ? response.url : '';
    const status = typeof response?.status === 'number' ? response.status : 0;
    const mimeType = typeof response?.mimeType === 'string' ? response.mimeType : '';
    const encodedLen =
      typeof response?.encodedDataLength === 'number' && Number.isFinite(response.encodedDataLength)
        ? Math.max(0, response.encodedDataLength)
        : 0;
    const resourceType = typeof ev['type'] === 'string' ? ev['type'] : '';

    if (isHttpUrl(respUrl)) {
      const key = requestId.length > 0 ? requestId : `resp:${this.requestsById.size}:${respUrl}`;
      const existing = this.requestsById.get(key);
      if (existing !== undefined) {
        existing.url = respUrl;
        existing.status = status;
        existing.mimeType = mimeType;
        if (resourceType.length > 0) {
          existing.resourceType = resourceType;
        }
        if (encodedLen > existing.encodedDataLength) {
          existing.encodedDataLength = encodedLen;
        }
      } else {
        this.requestsById.set(key, {
          url: respUrl,
          status,
          resourceType,
          mimeType,
          encodedDataLength: encodedLen,
        });
      }
    }
    if (status >= 400) {
      failedRequests.push(`HTTP ${status} ${respUrl}`);
    }
  }

  public onLoadingFinished(ev: Record<string, unknown>): void {
    const requestId = typeof ev['requestId'] === 'string' ? ev['requestId'] : '';
    const encodedLen =
      typeof ev['encodedDataLength'] === 'number' && Number.isFinite(ev['encodedDataLength'])
        ? Math.max(0, ev['encodedDataLength'])
        : 0;
    if (requestId.length > 0) {
      const existing = this.requestsById.get(requestId);
      if (existing !== undefined && encodedLen > 0) {
        existing.encodedDataLength = encodedLen;
      }
    }
  }

  public getRequestUrl(requestId: string): string | undefined {
    return requestId.length > 0 ? this.requestsById.get(requestId)?.url : undefined;
  }

  public getTotals(): BenchNetworkTotals {
    let requestCount = 0;
    let jsRequestCount = 0;
    let transferBytes = 0;
    for (const req of this.requestsById.values()) {
      requestCount += 1;
      transferBytes += req.encodedDataLength;
      if (
        req.resourceType === 'Script' ||
        req.mimeType.toLowerCase().includes('javascript') ||
        isJsRequestUrl(req.url)
      ) {
        jsRequestCount += 1;
      }
    }
    return { requestCount, jsRequestCount, transferBytes };
  }
}

export const FINAL_METRICS_RESERVE_MS = 500;

export interface BenchPostCanvasDecision {
  readonly runSettleLoop: boolean;
  readonly runPostLoadSleep: boolean;
  readonly evaluateFinalMetrics: boolean;
  readonly finalMetricsTimeoutMs: number;
  readonly abortReason: string | null;
}

export function decideBenchPostCanvasStep(state: {
  readonly canvasReady: boolean;
  readonly cdpClosed: boolean;
  readonly remainingBudgetMs: number;
}): BenchPostCanvasDecision {
  if (state.cdpClosed) {
    return {
      runSettleLoop: false,
      runPostLoadSleep: false,
      evaluateFinalMetrics: false,
      finalMetricsTimeoutMs: 0,
      abortReason: 'CDP WebSocket closed before final metrics collection',
    };
  }
  if (!state.canvasReady) {
    return {
      runSettleLoop: false,
      runPostLoadSleep: false,
      evaluateFinalMetrics: false,
      finalMetricsTimeoutMs: 0,
      abortReason: null,
    };
  }
  if (state.remainingBudgetMs <= 0) {
    return {
      runSettleLoop: false,
      runPostLoadSleep: false,
      evaluateFinalMetrics: false,
      finalMetricsTimeoutMs: 0,
      abortReason: 'benchmark deadline expired before final metrics collection',
    };
  }
  const hasSettleHeadroom = state.remainingBudgetMs > FINAL_METRICS_RESERVE_MS;
  return {
    runSettleLoop: hasSettleHeadroom,
    runPostLoadSleep: hasSettleHeadroom,
    evaluateFinalMetrics: true,
    finalMetricsTimeoutMs: Math.min(state.remainingBudgetMs, 10_000),
    abortReason: null,
  };
}

async function runSingleBenchRun(params: {
  readonly runIndex: number;
  readonly url: string;
  readonly route: BenchRouteKind;
  readonly expectedRoutePrefix?: string;
  readonly chromeExecutable: string;
  readonly throttle: ThrottlePreset;
  readonly renderer: BenchRendererMode;
  readonly device: BenchDevicePreset;
  readonly maxWebglPrograms?: number;
  readonly timeoutMs: number;
}): Promise<BenchRunResult> {
  let chrome: ReturnType<typeof spawn> | null = null;
  const cdp = new BenchCdpClient();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  const runErrors: string[] = [];
  const networkTracker = new BenchNetworkTracker();
  const observedHttpUrls = new Set<string>();
  let collectingEvents = true;
  let canvasReady = false;
  let canvasReadyMs = 0;

  const profileDir = mkdtempSync(join(tmpdir(), 'ashtide-rel-bench-chrome-'));
  const runDeadline = Date.now() + params.timeoutMs;
  const remainingMs = (stage: string): number => {
    const left = runDeadline - Date.now();
    if (left <= 0) {
      throw new Error(`Timed out (${params.timeoutMs}ms) during benchmark stage: ${stage}`);
    }
    return left;
  };
  const appendSubpathLeakErrors = (): void => {
    if (params.route === 'subpath' && params.expectedRoutePrefix !== undefined) {
      for (const observedUrl of observedHttpUrls) {
        if (isLeakedSameOriginSubpathRequest(observedUrl, params.expectedRoutePrefix)) {
          runErrors.push(
            `run #${params.runIndex}: leaked same-origin request outside subpath "${params.expectedRoutePrefix}": ${observedUrl}`,
          );
        }
      }
    }
  };
  let subpathLeaksChecked = false;

  try {
    const chromeArgs = [
      '--headless=new',
      '--disable-gpu-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      `--window-size=${params.device.width},${params.device.height}`,
    ];
    if (params.device.deviceScaleFactor !== 1) {
      chromeArgs.push(`--force-device-scale-factor=${params.device.deviceScaleFactor}`);
    }
    if (params.device.userAgent !== null) {
      chromeArgs.push(`--user-agent=${params.device.userAgent}`);
    }
    if (params.renderer === 'canvas') {
      chromeArgs.push('--disable-webgl', '--disable-webgl2');
    }
    chromeArgs.push('about:blank');

    const launchTimeoutMs = remainingMs('launchChrome');
    const spawnedChrome = spawn(params.chromeExecutable, chromeArgs, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    chrome = spawnedChrome;

    const decoder = new TextDecoder('utf-8');
    const stderrTracker = new ChromeStderrDevToolsTracker();
    const debugEndpointPromise = new Promise<BenchDevToolsEndpoint>(
      (resolveEndpoint, rejectEndpoint) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            rejectEndpoint(
              new Error(
                `Timed out waiting for Chrome DevTools endpoint. stderr=${stderrTracker.getStderrTail()}`,
              ),
            );
          }
        }, launchTimeoutMs);

        spawnedChrome.stderr?.on('data', (chunk) => {
          if (settled) {
            return;
          }
          const chunkText =
            typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
          const endpoint = stderrTracker.push(chunkText);
          if (endpoint !== null) {
            settled = true;
            clearTimeout(timer);
            resolveEndpoint(endpoint);
          }
        });

        spawnedChrome.once('close', (code) => {
          if (!settled) {
            const tailFlush = decoder.decode();
            if (tailFlush.length > 0) {
              const flushedEndpoint = stderrTracker.push(tailFlush);
              if (flushedEndpoint !== null) {
                settled = true;
                clearTimeout(timer);
                resolveEndpoint(flushedEndpoint);
                return;
              }
            }
            settled = true;
            clearTimeout(timer);
            rejectEndpoint(
              new Error(
                `Chrome exited early (code ${String(code)}): ${stderrTracker.getStderrTail()}`,
              ),
            );
          }
        });

        spawnedChrome.once('error', (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            rejectEndpoint(err);
          }
        });
      },
    );

    const debugEndpoint = await debugEndpointPromise;
    const wsUrl = await waitForDevToolsWsUrl(
      debugEndpoint,
      remainingMs('waitForDevToolsWsUrl'),
      () => spawnedChrome.exitCode !== null || spawnedChrome.signalCode !== null,
    );
    await cdp.connect(wsUrl, remainingMs('cdp.connect'));
    await cdp.send('Page.enable', undefined, remainingMs('Page.enable'));
    await cdp.send('Runtime.enable', undefined, remainingMs('Runtime.enable'));
    await cdp.send('Network.enable', undefined, remainingMs('Network.enable'));
    await cdp.send(
      'Network.setCacheDisabled',
      { cacheDisabled: true },
      remainingMs('Network.setCacheDisabled'),
    );
    await cdp.send(
      'Page.addScriptToEvaluateOnNewDocument',
      { source: WEBGL_TELEMETRY_PRELOAD_SCRIPT },
      remainingMs('Page.addScriptToEvaluateOnNewDocument'),
    );
    if (params.device.mobile) {
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        {
          width: params.device.width,
          height: params.device.height,
          screenWidth: params.device.width,
          screenHeight: params.device.height,
          deviceScaleFactor: params.device.deviceScaleFactor,
          mobile: true,
        },
        remainingMs('Emulation.setDeviceMetricsOverride'),
      );
      await cdp.send(
        'Emulation.setTouchEmulationEnabled',
        {
          enabled: true,
          maxTouchPoints: 5,
        },
        remainingMs('Emulation.setTouchEmulationEnabled'),
      );
      if (params.device.userAgent !== null) {
        await cdp.send(
          'Emulation.setUserAgentOverride',
          {
            userAgent: params.device.userAgent,
            ...(params.device.platform !== null ? { platform: params.device.platform } : {}),
          },
          remainingMs('Emulation.setUserAgentOverride'),
        );
      }
    }

    if (params.throttle.cdpConditions !== null) {
      await cdp.send(
        'Network.emulateNetworkConditions',
        {
          offline: params.throttle.cdpConditions.offline,
          latency: params.throttle.cdpConditions.latency,
          downloadThroughput: params.throttle.cdpConditions.downloadThroughput,
          uploadThroughput: params.throttle.cdpConditions.uploadThroughput,
        },
        remainingMs('Network.emulateNetworkConditions'),
      );
    }

    cdp.on('Runtime.consoleAPICalled', (ev) => {
      if (!collectingEvents) {
        return;
      }
      if (ev['type'] === 'error') {
        consoleErrors.push(JSON.stringify(ev['args'] ?? []));
      }
    });

    cdp.on('Runtime.exceptionThrown', (ev) => {
      if (!collectingEvents) {
        return;
      }
      pageErrors.push(JSON.stringify(ev['exceptionDetails'] ?? ev));
    });

    cdp.on('Network.requestWillBeSent', (ev) => {
      if (!collectingEvents) {
        return;
      }
      recordObservedCdpHttpUrls('Network.requestWillBeSent', ev, observedHttpUrls);
      networkTracker.onRequestWillBeSent(ev);
    });

    cdp.on('Network.responseReceived', (ev) => {
      if (!collectingEvents) {
        return;
      }
      recordObservedCdpHttpUrls('Network.responseReceived', ev, observedHttpUrls);
      networkTracker.onResponseReceived(ev, failedRequests);
    });

    cdp.on('Network.loadingFinished', (ev) => {
      if (!collectingEvents) {
        return;
      }
      networkTracker.onLoadingFinished(ev);
    });

    cdp.on('Network.loadingFailed', (ev) => {
      if (!collectingEvents) {
        return;
      }
      const requestId = typeof ev['requestId'] === 'string' ? ev['requestId'] : '';
      const errText = typeof ev['errorText'] === 'string' ? ev['errorText'] : 'unknown';
      const trackedUrl = networkTracker.getRequestUrl(requestId);
      const suffix = trackedUrl !== undefined ? ` (${trackedUrl})` : '';
      failedRequests.push(`loadingFailed: ${errText}${suffix}`);
    });

    const navStartMs = performance.now();
    const navRes = await cdp.send(
      'Page.navigate',
      { url: params.url },
      remainingMs('Page.navigate'),
    );
    const navErrorText = typeof navRes['errorText'] === 'string' ? navRes['errorText'] : '';
    if (navErrorText.length > 0) {
      failedRequests.push(`navigationFailed: ${navErrorText}`);
      throw new Error(`Page.navigate failed: ${navErrorText}`);
    }

    let canvasPollTimedOut = false;
    let cdpClosed = false;

    while (Date.now() < runDeadline) {
      const pollLeft = runDeadline - Date.now();
      if (pollLeft <= 0) {
        break;
      }
      try {
        const poll = await cdp.evaluate<CanvasPollSnapshot>(CANVAS_POLL_EXPRESSION, pollLeft);
        if (poll != null && typeof poll === 'object' && poll.canvasReady === true) {
          canvasReady = true;
          canvasReadyMs = roundToDecimals(performance.now() - navStartMs, 1);
          break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/Execution context was destroyed|Cannot find context/i.test(msg)) {
          // Transient navigation swap; keep polling
        } else if (/CDP socket not open|CDP WebSocket closed/i.test(msg)) {
          cdpClosed = true;
          break;
        } else if (/timed out/i.test(msg)) {
          canvasPollTimedOut = true;
          runErrors.push(`run #${params.runIndex}: canvas poll timed out (${msg})`);
          break;
        } else {
          throw err;
        }
      }
      const pollSleepMs = Math.min(30, Math.max(0, runDeadline - Date.now()));
      if (pollSleepMs > 0) {
        await new Promise<void>((r) => setTimeout(r, pollSleepMs));
      }
    }

    if (!canvasReady) {
      canvasReadyMs = roundToDecimals(performance.now() - navStartMs, 1);
    }

    const preSettleDecision = decideBenchPostCanvasStep({
      canvasReady,
      cdpClosed,
      remainingBudgetMs: runDeadline - Date.now(),
    });

    if (preSettleDecision.runSettleLoop) {
      // Reserve FINAL_METRICS_RESERVE_MS so settle/post-load sleep never starve FINAL_METRICS_EXPRESSION
      const settleDeadline = Math.min(runDeadline - FINAL_METRICS_RESERVE_MS, Date.now() + 2_000);
      while (Date.now() < settleDeadline) {
        const settleLeft = settleDeadline - Date.now();
        if (settleLeft <= 0) {
          break;
        }
        try {
          const settle = await cdp.evaluate<SettlePollSnapshot>(SETTLE_POLL_EXPRESSION, settleLeft);
          if (
            settle != null &&
            typeof settle === 'object' &&
            settle.loadComplete === true &&
            settle.bootShellDismissed === true
          ) {
            break;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/CDP socket not open|CDP WebSocket closed/i.test(msg)) {
            cdpClosed = true;
            break;
          }
          // Retry briefly during transient context transitions
        }
        const settleSleepMs = Math.min(50, Math.max(0, settleDeadline - Date.now()));
        if (settleSleepMs > 0) {
          await new Promise<void>((r) => setTimeout(r, settleSleepMs));
        }
      }

      if (preSettleDecision.runPostLoadSleep && !cdpClosed) {
        const postLoadSleepMs = Math.min(
          250,
          Math.max(0, runDeadline - Date.now() - FINAL_METRICS_RESERVE_MS),
        );
        if (postLoadSleepMs > 0) {
          await new Promise<void>((r) => setTimeout(r, postLoadSleepMs));
        }
      }
    }

    const postSettleDecision = decideBenchPostCanvasStep({
      canvasReady,
      cdpClosed,
      remainingBudgetMs: runDeadline - Date.now(),
    });

    let metrics: FinalMetricsSnapshot | undefined;
    if (postSettleDecision.evaluateFinalMetrics) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const attemptBudgetMs = Math.min(
          postSettleDecision.finalMetricsTimeoutMs,
          runDeadline - Date.now(),
        );
        if (attemptBudgetMs <= 0) {
          break;
        }
        try {
          const candidate = await cdp.evaluate<FinalMetricsSnapshot>(
            FINAL_METRICS_EXPRESSION,
            attemptBudgetMs,
          );
          if (candidate != null && typeof candidate === 'object') {
            metrics = candidate;
            break;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/CDP socket not open|CDP WebSocket closed/i.test(msg)) {
            cdpClosed = true;
            break;
          }
          if (
            attempt === 2 ||
            !/Execution context was destroyed|Cannot find context/i.test(msg)
          ) {
            throw err;
          }
        }
        if (attempt < 2) {
          const retrySleep = Math.min(100, Math.max(0, runDeadline - Date.now()));
          if (retrySleep <= 0) {
            break;
          }
          await new Promise<void>((r) => setTimeout(r, retrySleep));
        }
      }
    } else if (postSettleDecision.abortReason !== null) {
      runErrors.push(`run #${params.runIndex}: ${postSettleDecision.abortReason}`);
    }

    collectingEvents = false;

    const {
      requestCount: cdpRequestCount,
      jsRequestCount: cdpJsRequestCount,
      transferBytes: cdpTransferBytes,
    } = networkTracker.getTotals();

    subpathLeaksChecked = true;
    appendSubpathLeakErrors();

    if (metrics === undefined) {
      if (!canvasReady && !canvasPollTimedOut && !cdpClosed) {
        runErrors.push(
          `run #${params.runIndex}: #app canvas did not mount with positive dimensions within ${params.timeoutMs}ms`,
        );
      } else if (cdpClosed && postSettleDecision.abortReason === null) {
        runErrors.push(`run #${params.runIndex}: CDP WebSocket closed during final metrics collection`);
      } else if (runErrors.length === 0) {
        runErrors.push(`run #${params.runIndex}: Runtime.evaluate returned empty final metrics snapshot`);
      }
      return {
        runIndex: params.runIndex,
        ok: false,
        firstPaintMs: null,
        fcpMs: null,
        domInteractiveMs: 0,
        domContentLoadedMs: 0,
        loadEventEndMs: 0,
        canvasReadyMs,
        bootShellDismissed: false,
        canvasWidth: 0,
        canvasHeight: 0,
        rendererKind: 'unknown',
        requestCount: cdpRequestCount,
        jsRequestCount: cdpJsRequestCount,
        transferBytes: Math.round(cdpTransferBytes),
        encodedBodyBytes: Math.round(cdpTransferBytes),
        decodedBodyBytes: Math.round(cdpTransferBytes),
        consoleErrors,
        pageErrors,
        failedRequests,
        errors: runErrors,
      };
    }

    const perfRequestCount =
      typeof metrics.perfRequestCount === 'number' && Number.isFinite(metrics.perfRequestCount)
        ? metrics.perfRequestCount
        : 0;
    const perfJsRequestCount =
      typeof metrics.perfJsRequestCount === 'number' && Number.isFinite(metrics.perfJsRequestCount)
        ? metrics.perfJsRequestCount
        : 0;
    const perfTransferBytes =
      typeof metrics.transferBytes === 'number' && Number.isFinite(metrics.transferBytes)
        ? metrics.transferBytes
        : 0;
    const perfEncodedBodyBytes =
      typeof metrics.encodedBodyBytes === 'number' && Number.isFinite(metrics.encodedBodyBytes)
        ? metrics.encodedBodyBytes
        : 0;
    const perfDecodedBodyBytes =
      typeof metrics.decodedBodyBytes === 'number' && Number.isFinite(metrics.decodedBodyBytes)
        ? metrics.decodedBodyBytes
        : 0;
    const canvasWidth =
      typeof metrics.canvasWidth === 'number' && Number.isFinite(metrics.canvasWidth)
        ? metrics.canvasWidth
        : 0;
    const canvasHeight =
      typeof metrics.canvasHeight === 'number' && Number.isFinite(metrics.canvasHeight)
        ? metrics.canvasHeight
        : 0;
    const bootShellDismissed = metrics.bootShellDismissed === true;
    const firstPaintMs =
      typeof metrics.firstPaintMs === 'number' && Number.isFinite(metrics.firstPaintMs)
        ? roundToDecimals(metrics.firstPaintMs, 1)
        : null;
    const fcpMs =
      typeof metrics.fcpMs === 'number' && Number.isFinite(metrics.fcpMs)
        ? roundToDecimals(metrics.fcpMs, 1)
        : null;
    const domInteractiveMs =
      typeof metrics.domInteractiveMs === 'number' && Number.isFinite(metrics.domInteractiveMs)
        ? roundToDecimals(metrics.domInteractiveMs, 1)
        : 0;
    const domContentLoadedMs =
      typeof metrics.domContentLoadedMs === 'number' && Number.isFinite(metrics.domContentLoadedMs)
        ? roundToDecimals(metrics.domContentLoadedMs, 1)
        : 0;
    const loadEventEndMs =
      typeof metrics.loadEventEndMs === 'number' && Number.isFinite(metrics.loadEventEndMs)
        ? roundToDecimals(metrics.loadEventEndMs, 1)
        : 0;

    const requestCount = Math.max(cdpRequestCount, perfRequestCount);
    const jsRequestCount = Math.max(cdpJsRequestCount, perfJsRequestCount);
    const transferBytes = Math.round(perfTransferBytes > 0 ? perfTransferBytes : cdpTransferBytes);
    const encodedBodyBytes = Math.round(
      perfEncodedBodyBytes > 0 ? perfEncodedBodyBytes : cdpTransferBytes,
    );
    const decodedBodyBytes = Math.round(
      perfDecodedBodyBytes > 0 ? perfDecodedBodyBytes : encodedBodyBytes,
    );

    const rendererKind: BenchRendererKind =
      metrics.rendererKind === 'webgl' || metrics.rendererKind === 'canvas'
        ? metrics.rendererKind
        : 'unknown';
    const webglShaders =
      typeof metrics.webglShaders === 'number' &&
      Number.isFinite(metrics.webglShaders) &&
      metrics.webglShaders >= 0
        ? Math.floor(metrics.webglShaders)
        : undefined;
    const webglPrograms =
      typeof metrics.webglPrograms === 'number' &&
      Number.isFinite(metrics.webglPrograms) &&
      metrics.webglPrograms >= 0
        ? Math.floor(metrics.webglPrograms)
        : undefined;

    if (!canvasReady || canvasWidth <= 0 || canvasHeight <= 0) {
      runErrors.push(
        `run #${params.runIndex}: #app canvas did not mount with positive dimensions within ${params.timeoutMs}ms`,
      );
    }
    if (!bootShellDismissed) {
      runErrors.push(`run #${params.runIndex}: #boot-loader remained visible after load`);
    }
    if (jsRequestCount <= 0) {
      runErrors.push(`run #${params.runIndex}: no JS bundle request observed`);
    }
    const rendererError = evaluateBenchRunRenderer({
      runIndex: params.runIndex,
      renderer: params.renderer,
      rendererKind,
    });
    if (rendererError !== null) {
      runErrors.push(rendererError);
    }
    const webglBudgetError = evaluateWebglProgramBudget({
      runIndex: params.runIndex,
      maxWebglPrograms: params.maxWebglPrograms,
      webglPrograms,
      webglShaders,
      renderer: params.renderer,
      rendererKind,
    });
    if (webglBudgetError !== null) {
      runErrors.push(webglBudgetError);
    }
    if (consoleErrors.length > 0) {
      runErrors.push(`run #${params.runIndex}: ${consoleErrors.length} console error(s)`);
    }
    if (pageErrors.length > 0) {
      runErrors.push(`run #${params.runIndex}: ${pageErrors.length} uncaught page exception(s)`);
    }
    if (failedRequests.length > 0) {
      runErrors.push(
        `run #${params.runIndex}: failed requests: ${failedRequests.join(', ')}`,
      );
    }

    return {
      runIndex: params.runIndex,
      ok: runErrors.length === 0,
      firstPaintMs,
      fcpMs,
      domInteractiveMs,
      domContentLoadedMs,
      loadEventEndMs,
      canvasReadyMs,
      bootShellDismissed,
      canvasWidth,
      canvasHeight,
      rendererKind,
      ...(webglShaders !== undefined ? { webglShaders } : {}),
      ...(webglPrograms !== undefined ? { webglPrograms } : {}),
      requestCount,
      jsRequestCount,
      transferBytes,
      encodedBodyBytes,
      decodedBodyBytes,
      consoleErrors,
      pageErrors,
      failedRequests,
      errors: runErrors,
    };
  } catch (err) {
    collectingEvents = false;
    if (!subpathLeaksChecked) {
      subpathLeaksChecked = true;
      appendSubpathLeakErrors();
    }
    const message = err instanceof Error ? err.message : String(err);
    runErrors.push(`run #${params.runIndex}: ${message}`);
    const fallbackTotals = networkTracker.getTotals();
    return {
      runIndex: params.runIndex,
      ok: false,
      firstPaintMs: null,
      fcpMs: null,
      domInteractiveMs: 0,
      domContentLoadedMs: 0,
      loadEventEndMs: 0,
      canvasReadyMs,
      bootShellDismissed: false,
      canvasWidth: 0,
      canvasHeight: 0,
      rendererKind: 'unknown',
      requestCount: fallbackTotals.requestCount,
      jsRequestCount: fallbackTotals.jsRequestCount,
      transferBytes: Math.round(fallbackTotals.transferBytes),
      encodedBodyBytes: Math.round(fallbackTotals.transferBytes),
      decodedBodyBytes: Math.round(fallbackTotals.transferBytes),
      consoleErrors,
      pageErrors,
      failedRequests,
      errors: runErrors,
    };
  } finally {
    collectingEvents = false;
    cdp.close();
    if (chrome !== null) {
      killProcessTree(chrome.pid);
    }
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    } catch {
      // Best-effort temp profile cleanup on Windows AV/Crashpad transient locks
    }
  }
}

function validateBenchTargetPathSyntax(
  rawPath: string,
  label: 'dirPath' | 'zipPath',
): string {
  if (typeof rawPath !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(rawPath)) {
    throw new Error(`Invalid ${label}: path must not contain ASCII control characters`);
  }
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    throw new Error(
      `Invalid ${label}: expected a non-empty ${label === 'dirPath' ? 'directory' : 'ZIP archive'} path`,
    );
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${label}: Windows device prefix path is not allowed ("${trimmed}")`);
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${label}: Windows drive-relative path is not allowed ("${trimmed}")`);
  }
  return trimmed;
}

export async function runLoadBenchmark(options: BenchLoadOptions): Promise<BenchLoadReport> {
  if (options.dirPath !== undefined && options.zipPath !== undefined) {
    throw new Error('Cannot specify both dirPath and zipPath');
  }
  if (options.dirPath === undefined && options.zipPath === undefined) {
    throw new Error('Either dirPath or zipPath must be provided to runLoadBenchmark');
  }
  const validatedDirPath =
    options.dirPath !== undefined
      ? validateBenchTargetPathSyntax(options.dirPath, 'dirPath')
      : undefined;
  const validatedZipPath =
    options.zipPath !== undefined
      ? validateBenchTargetPathSyntax(options.zipPath, 'zipPath')
      : undefined;
  const resolvedBaseDir =
    options.baseDir !== undefined ? assertSafeBaseDir(options.baseDir) : resolve(process.cwd());
  const validatedChromePath =
    options.chromePath !== undefined
      ? validateChromePath(options.chromePath, 'chromePath', resolvedBaseDir)
      : undefined;

  const sourceKind: 'dir' | 'zip' = validatedZipPath !== undefined ? 'zip' : 'dir';
  const sourceLabel: 'dirPath' | 'zipPath' = sourceKind === 'zip' ? 'zipPath' : 'dirPath';
  const rawSourcePath = validatedZipPath ?? validatedDirPath!;
  const sourcePath = resolve(resolvedBaseDir, rawSourcePath);
  if (!(sourceKind === 'zip' && rawSourcePath.toLowerCase() === 'latest')) {
    const sourceHazard = inspectPathColonAndReservedDevice(
      rawSourcePath,
      sourcePath,
      resolvedBaseDir,
    );
    if (sourceHazard !== null) {
      throw new Error(
        `Invalid ${sourceLabel}: contains forbidden colon/ADS or Windows reserved device segment (${sourceHazard})`,
      );
    }
  }
  if (
    options.throttle !== undefined &&
    (typeof options.throttle !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(options.throttle))
  ) {
    throw new Error('Invalid throttle: value must not contain ASCII control characters');
  }
  if (
    options.device !== undefined &&
    (typeof options.device !== 'string' || ASCII_CONTROL_CHAR_REGEX.test(options.device))
  ) {
    throw new Error('Invalid device: value must not contain ASCII control characters');
  }

  const runs = options.runs ?? DEFAULT_BENCH_RUNS;
  if (!Number.isInteger(runs) || runs < MIN_BENCH_RUNS || runs > MAX_BENCH_RUNS) {
    throw new Error(
      `Invalid runs=${String(runs)}: expected integer in [${MIN_BENCH_RUNS}, ${MAX_BENCH_RUNS}]`,
    );
  }

  const port = options.port ?? DEFAULT_BENCH_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`Invalid port=${String(port)}: expected integer in [0, 65535]`);
  }

  const route: BenchRouteKind = options.route ?? DEFAULT_BENCH_ROUTE;
  if (route !== 'root' && route !== 'subpath') {
    throw new Error(`Invalid route="${String(route)}": expected "root" or "subpath"`);
  }
  const subpath = normalizeVerifySubpath(options.subpath ?? DEFAULT_BENCH_SUBPATH);
  const throttle = getThrottlePreset(options.throttle ?? DEFAULT_BENCH_THROTTLE);
  const renderer: BenchRendererMode = options.renderer ?? DEFAULT_BENCH_RENDERER;
  if (renderer !== 'auto' && renderer !== 'canvas') {
    throw new Error(`Invalid renderer="${String(renderer)}": expected "auto" or "canvas"`);
  }
  const compression: BenchCompressionMode = options.compression ?? DEFAULT_BENCH_COMPRESSION;
  if (compression !== 'br' && compression !== 'gzip' && compression !== 'none') {
    throw new Error(
      `Invalid compression="${String(compression)}": expected "br", "gzip", or "none"`,
    );
  }
  const device = getDevicePreset(options.device ?? DEFAULT_BENCH_DEVICE);
  const rawMaxWebglPrograms = options.maxWebglPrograms;
  if (
    rawMaxWebglPrograms !== undefined &&
    (!Number.isSafeInteger(rawMaxWebglPrograms) || rawMaxWebglPrograms < 0)
  ) {
    throw new Error(
      `Invalid maxWebglPrograms=${String(rawMaxWebglPrograms)}: expected non-negative safe integer`,
    );
  }
  const maxWebglPrograms =
    rawMaxWebglPrograms === undefined
      ? undefined
      : rawMaxWebglPrograms === 0
        ? 0
        : rawMaxWebglPrograms;
  const timeoutMs = options.browserTimeoutMs ?? resolveDefaultTimeoutMs(throttle.name);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`Invalid browserTimeoutMs=${String(timeoutMs)}: expected positive number`);
  }

  let tempExtractDir: string | null = null;

  try {
    let targetDir: string;
    if (sourceKind === 'zip') {
      let sourceStat: ReturnType<typeof lstatSync>;
      try {
        sourceStat = lstatSync(sourcePath);
      } catch {
        throw new Error(`Benchmark ZIP archive not found: ${sourcePath}`);
      }
      if (sourceStat.isSymbolicLink()) {
        throw new Error(`Refusing symbolic link as benchmark ZIP archive: ${sourcePath}`);
      }
      if (!sourceStat.isFile()) {
        throw new Error(`Benchmark ZIP archive not found: ${sourcePath}`);
      }
      const zipData = readFileSync(sourcePath);
      const extractTempRoot = resolve(tmpdir());
      tempExtractDir = mkdtempSync(join(extractTempRoot, 'ashtide-rel-bench-extract-'));
      extractZipSafe(zipData, tempExtractDir, { baseDir: extractTempRoot });
      targetDir = tempExtractDir;
    } else {
      let sourceStat: ReturnType<typeof lstatSync>;
      try {
        sourceStat = lstatSync(sourcePath);
      } catch {
        throw new Error(`Benchmark target directory not found: ${sourcePath}`);
      }
      if (sourceStat.isSymbolicLink()) {
        throw new Error(`Refusing symbolic link as benchmark target directory: ${sourcePath}`);
      }
      if (!sourceStat.isDirectory()) {
        throw new Error(`Benchmark target directory not found: ${sourcePath}`);
      }
      targetDir = sourcePath;
    }

    const indexHtmlPath = join(targetDir, 'index.html');
    let indexStat: ReturnType<typeof lstatSync>;
    try {
      indexStat = lstatSync(indexHtmlPath);
    } catch {
      throw new Error(`Benchmark target does not contain index.html: ${targetDir}`);
    }
    if (indexStat.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link as benchmark index.html: ${indexHtmlPath}`);
    }
    if (!indexStat.isFile()) {
      throw new Error(`Benchmark target does not contain index.html: ${targetDir}`);
    }

    const chromeExecutable = resolveChromeExecutable(validatedChromePath, resolvedBaseDir);

    const server = await startStaticReleaseServer(targetDir, port, subpath, {
      enableBrotli: compression === 'br',
      enableGzip: compression === 'gzip',
    });
    try {
      const baseOrigin = new URL(`http://127.0.0.1:${server.port}/`).origin;
      const targetUrl =
        route === 'subpath'
          ? `${baseOrigin}${subpath}${BENCH_SEED_QUERY}`
          : `${baseOrigin}/${BENCH_SEED_QUERY}`;
      const expectedRoutePrefix = route === 'subpath' ? `${baseOrigin}${subpath}` : undefined;

      const runResults: BenchRunResult[] = [];
      const allErrors: string[] = [];

      for (let i = 1; i <= runs; i += 1) {
        const result = await runSingleBenchRun({
          runIndex: i,
          url: targetUrl,
          route,
          ...(expectedRoutePrefix !== undefined ? { expectedRoutePrefix } : {}),
          chromeExecutable,
          throttle,
          renderer,
          device,
          ...(maxWebglPrograms !== undefined ? { maxWebglPrograms } : {}),
          timeoutMs,
        });
        runResults.push(result);
        for (let e = 0; e < result.errors.length; e += 1) {
          allErrors.push(result.errors[e]!);
        }
      }

      const rendererConsistencyError = evaluateAutoRendererConsistency(renderer, runResults);
      if (rendererConsistencyError !== null) {
        allErrors.push(rendererConsistencyError);
      }

      const summary = summarizeBenchRuns(runResults);
      return {
        schemaVersion: 1,
        ok: allErrors.length === 0 && summary.passedRuns === runs,
        timestampIso: new Date().toISOString(),
        sourceKind,
        sourcePath,
        route,
        subpath,
        url: targetUrl,
        throttle,
        renderer,
        compression,
        device,
        ...(maxWebglPrograms !== undefined ? { maxWebglPrograms } : {}),
        viewport: { width: device.width, height: device.height },
        chromeExecutable,
        runs: runResults,
        summary,
        errors: allErrors,
      };
    } finally {
      await server.close();
    }
  } finally {
    if (tempExtractDir !== null) {
      try {
        rmSync(tempExtractDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      } catch {
        // Best-effort temp extract dir cleanup so cleanup errors cannot mask primary errors
      }
    }
  }
}

function formatInteger(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const digits = Math.abs(rounded).toString();
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

function formatHumanBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${Math.round(bytes)} B`;
}

function formatMsCell(value: number): string {
  return `${value.toFixed(1)} ms`;
}

function formatByteCell(value: number): string {
  return `${formatInteger(value)} B`;
}

function formatCountCell(value: number): string {
  return formatInteger(value);
}

function formatSummaryRow(
  label: string,
  summary: NumericSummary | null,
  formatter: (val: number) => string,
  suffix = '',
): string {
  const colLabel = label.padEnd(30);
  if (summary === null) {
    return `  ${colLabel} ${'N/A'.padStart(12)} ${'N/A'.padStart(12)} ${'N/A'.padStart(12)} ${'N/A'.padStart(12)}${suffix}`;
  }
  const med = formatter(summary.median).padStart(12);
  const min = formatter(summary.min).padStart(12);
  const max = formatter(summary.max).padStart(12);
  const mean = formatter(summary.mean).padStart(12);
  return `  ${colLabel} ${med} ${min} ${max} ${mean}${suffix}`;
}

export function formatBenchReport(report: BenchLoadReport): string {
  const lines: string[] = [];
  const detectedRenderers =
    report.summary.rendererKinds.length > 0 ? report.summary.rendererKinds.join(', ') : 'unknown';

  lines.push(`[灰潮 · Ashtide First-Load Benchmark] ${report.ok ? 'PASS' : 'FAIL'}`);
  lines.push(`  目标 / Source:   ${report.sourceKind} -> ${report.sourcePath}`);
  lines.push(`  路由 / Route:    ${report.route} (${report.url})`);
  lines.push(
    `  网络 / Throttle: ${report.throttle.label} [${report.throttle.name}] | Compression: ${report.compression}`,
  );
  const deviceSuffix = report.device !== undefined ? ` | Device: ${report.device.label} [${report.device.name}]` : '';
  lines.push(
    `  渲染 / Renderer: ${report.renderer} (detected: ${detectedRenderers}) | Viewport: ${report.viewport.width}x${report.viewport.height}${deviceSuffix}`,
  );
  lines.push(
    `  轮次 / Runs:     ${report.summary.passedRuns}/${report.summary.totalRuns} passed (bootShell dismissed: ${report.summary.bootShellDismissedCount}/${report.summary.totalRuns})`,
  );
  lines.push('');
  lines.push(
    `  ${'指标 / Metric'.padEnd(28)} ${'Median'.padStart(12)} ${'Min'.padStart(12)} ${'Max'.padStart(12)} ${'Mean'.padStart(12)}`,
  );
  lines.push(`  ${'-'.repeat(82)}`);
  lines.push(formatSummaryRow('First Paint (FP)', report.summary.firstPaintMs, formatMsCell));
  lines.push(formatSummaryRow('First Contentful Paint (FCP)', report.summary.fcpMs, formatMsCell));
  lines.push(formatSummaryRow('DOM Interactive', report.summary.domInteractiveMs, formatMsCell));
  lines.push(formatSummaryRow('DOMContentLoaded', report.summary.domContentLoadedMs, formatMsCell));
  lines.push(formatSummaryRow('Load Event End', report.summary.loadEventEndMs, formatMsCell));
  lines.push(
    formatSummaryRow('Canvas Ready (#app canvas)', report.summary.canvasReadyMs, formatMsCell),
  );
  lines.push(formatSummaryRow('HTTP Requests', report.summary.requestCount, formatCountCell));
  lines.push(formatSummaryRow('JS Requests', report.summary.jsRequestCount, formatCountCell));

  const transferHint =
    report.summary.transferBytes !== null
      ? ` (${formatHumanBytes(report.summary.transferBytes.median)})`
      : '';
  const encodedHint =
    report.summary.encodedBodyBytes !== null
      ? ` (${formatHumanBytes(report.summary.encodedBodyBytes.median)})`
      : '';
  const decodedHint =
    report.summary.decodedBodyBytes !== null
      ? ` (${formatHumanBytes(report.summary.decodedBodyBytes.median)})`
      : '';

  lines.push(
    formatSummaryRow('Transfer Bytes', report.summary.transferBytes, formatByteCell, transferHint),
  );
  lines.push(
    formatSummaryRow(
      'Encoded Body Bytes',
      report.summary.encodedBodyBytes,
      formatByteCell,
      encodedHint,
    ),
  );
  lines.push(
    formatSummaryRow(
      'Decoded Body Bytes',
      report.summary.decodedBodyBytes,
      formatByteCell,
      decodedHint,
    ),
  );
  if (report.summary.webglShaders !== undefined && report.summary.webglShaders !== null) {
    lines.push(
      formatSummaryRow('WebGL Shaders (boot)', report.summary.webglShaders, formatCountCell),
    );
  }
  if (
    (report.summary.webglPrograms !== undefined && report.summary.webglPrograms !== null) ||
    report.maxWebglPrograms !== undefined
  ) {
    const programCapHint =
      report.maxWebglPrograms !== undefined ? ` (cap <= ${report.maxWebglPrograms})` : '';
    lines.push(
      formatSummaryRow(
        'WebGL Programs (boot)',
        report.summary.webglPrograms ?? null,
        formatCountCell,
        programCapHint,
      ),
    );
  }
  lines.push('');
  lines.push(
    `  错误汇总 / Errors: console=${report.summary.totalConsoleErrors}, page=${report.summary.totalPageErrors}, failedRequests=${report.summary.totalFailedRequests}`,
  );

  if (report.errors.length > 0) {
    lines.push(`  失败详情 / Failures (${report.errors.length}):`);
    for (let i = 0; i < report.errors.length; i += 1) {
      lines.push(`    ! ${report.errors[i]!}`);
    }
  }

  return lines.join('\n');
}

export function formatBenchCliUsage(): string {
  return [
    'Ashtide Real-Browser First-Load & Network-Throttled Benchmark CLI',
    '',
    'Usage:',
    '  node tools/release/bench-load.ts [options]',
    '',
    'Options:',
    `  --dir=<path>              Built dist/ or unpacked release directory (default: ${DEFAULT_BENCH_DIR})`,
    '  --zip=<path|latest>       Playable .zip archive (mutually exclusive with --dir; "latest" auto-detects release/)',
    `  --runs=<N>                Cold browser runs in [${MIN_BENCH_RUNS}, ${MAX_BENCH_RUNS}] (default: ${DEFAULT_BENCH_RUNS})`,
    `  --port=<N>                Local HTTP server port in [1, 65535] (default: ${DEFAULT_BENCH_PORT})`,
    `  --route=root|subpath      Benchmark route (default: ${DEFAULT_BENCH_ROUTE})`,
    `  --subpath=<path>          Subpath mount when --route=subpath (default: ${DEFAULT_BENCH_SUBPATH})`,
    `  --throttle=none|4g|fast3g CDP network throttle preset (default: ${DEFAULT_BENCH_THROTTLE})`,
    `  --renderer=auto|canvas    Renderer mode; "canvas" disables WebGL/WebGL2 (default: ${DEFAULT_BENCH_RENDERER})`,
    `  --compression=br|gzip|none HTTP response compression (default: ${DEFAULT_BENCH_COMPRESSION})`,
    `  --device=desktop|mobile   Viewport & UA preset; "mobile" emulates Android Pixel 7 390x844@3x (default: ${DEFAULT_BENCH_DEVICE})`,
    '  --max-webgl-programs=<N>  Optional fail-fast ceiling on cold-boot WebGL programs (e.g. 1)',
    '  --chrome-path=<path>      Explicit Chrome/Edge executable path',
    '  --out=<path>              Write full structured JSON benchmark report to file',
    '  --json                    Emit structured JSON report to stdout',
    '  --help, -h                Show this message',
  ].join('\n');
}

export function parseBenchCliArgs(
  argv: readonly string[],
  baseDir?: string,
): ParsedBenchCliArgs {
  let help = false;
  let json = false;
  let dirPath: string | undefined;
  let zipPath: string | undefined;
  let runs = DEFAULT_BENCH_RUNS;
  let port = DEFAULT_BENCH_PORT;
  let route: BenchRouteKind = DEFAULT_BENCH_ROUTE;
  let subpath = DEFAULT_BENCH_SUBPATH;
  let throttle: ThrottlePresetName = DEFAULT_BENCH_THROTTLE;
  let renderer: BenchRendererMode = DEFAULT_BENCH_RENDERER;
  let compression: BenchCompressionMode = DEFAULT_BENCH_COMPRESSION;
  let device: BenchDevicePresetName = DEFAULT_BENCH_DEVICE;
  let maxWebglPrograms: number | undefined;
  let chromePath: string | undefined;
  let outPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const rawValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];

    const consumeValue = (): string => {
      if (rawValue === undefined) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (ASCII_CONTROL_CHAR_REGEX.test(rawValue)) {
        throw new Error(
          `Invalid value for flag ${flag}: must not contain ASCII control characters`,
        );
      }
      const trimmed = rawValue.trim();
      if (trimmed.length === 0) {
        throw new Error(`Missing value for flag ${flag}`);
      }
      if (eqIdx < 0) {
        if (trimmed.startsWith('--') || trimmed === '-h') {
          throw new Error(`Missing value for flag ${flag} (got next flag "${trimmed}")`);
        }
        i += 1;
      }
      return trimmed;
    };

    switch (flag) {
      case '--dir':
        dirPath = validateBenchTargetPathSyntax(consumeValue(), 'dirPath');
        break;
      case '--zip': {
        const val = consumeValue();
        zipPath =
          val.toLowerCase() === 'latest'
            ? val
            : validateBenchTargetPathSyntax(val, 'zipPath');
        break;
      }
      case '--runs': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(
            `Invalid --runs="${val}": expected integer in [${MIN_BENCH_RUNS}, ${MAX_BENCH_RUNS}]`,
          );
        }
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < MIN_BENCH_RUNS || parsed > MAX_BENCH_RUNS) {
          throw new Error(
            `Invalid --runs="${val}": expected integer in [${MIN_BENCH_RUNS}, ${MAX_BENCH_RUNS}]`,
          );
        }
        runs = parsed;
        break;
      }
      case '--port': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(`Invalid --port="${val}": expected integer in [1, 65535]`);
        }
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
          throw new Error(`Invalid --port="${val}": expected integer in [1, 65535]`);
        }
        port = parsed;
        break;
      }
      case '--route': {
        const val = consumeValue().toLowerCase();
        if (val !== 'root' && val !== 'subpath') {
          throw new Error(`Invalid --route="${val}": expected "root" or "subpath"`);
        }
        route = val;
        break;
      }
      case '--subpath':
        subpath = normalizeVerifySubpath(consumeValue());
        break;
      case '--throttle':
        throttle = getThrottlePreset(consumeValue()).name;
        break;
      case '--renderer': {
        const val = consumeValue().toLowerCase();
        if (val !== 'auto' && val !== 'canvas') {
          throw new Error(`Invalid --renderer="${val}": expected "auto" or "canvas"`);
        }
        renderer = val;
        break;
      }
      case '--compression': {
        const val = consumeValue().toLowerCase();
        if (val !== 'br' && val !== 'gzip' && val !== 'none') {
          throw new Error(`Invalid --compression="${val}": expected "br", "gzip", or "none"`);
        }
        compression = val;
        break;
      }
      case '--device':
        device = getDevicePreset(consumeValue()).name;
        break;
      case '--max-webgl-programs': {
        const val = consumeValue();
        if (!/^\d+$/.test(val)) {
          throw new Error(
            `Invalid --max-webgl-programs="${val}": expected non-negative integer`,
          );
        }
        const parsed = Number(val);
        if (!Number.isSafeInteger(parsed) || parsed < 0) {
          throw new Error(
            `Invalid --max-webgl-programs="${val}": expected non-negative integer`,
          );
        }
        maxWebglPrograms = parsed;
        break;
      }
      case '--chrome-path':
        chromePath = validateChromePath(consumeValue(), 'chromePath', baseDir);
        break;
      case '--out':
        outPath = consumeValue();
        break;
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (dirPath !== undefined && zipPath !== undefined) {
    throw new Error('Cannot combine --zip and --dir');
  }

  const effectiveDirPath = zipPath === undefined ? (dirPath ?? DEFAULT_BENCH_DIR) : undefined;

  return {
    help,
    json,
    runs,
    port,
    route,
    subpath,
    throttle,
    renderer,
    compression,
    device,
    ...(maxWebglPrograms !== undefined ? { maxWebglPrograms } : {}),
    ...(effectiveDirPath !== undefined ? { dirPath: effectiveDirPath } : {}),
    ...(zipPath !== undefined ? { zipPath } : {}),
    ...(chromePath !== undefined ? { chromePath } : {}),
    ...(outPath !== undefined ? { outPath } : {}),
  };
}

function buildBenchCliErrorPayload(message: string): BenchCliErrorPayload {
  return {
    schemaVersion: 1,
    ok: false,
    timestampIso: new Date().toISOString(),
    errors: [message],
  };
}

function emitBenchCliError(
  message: string,
  jsonMode: boolean,
  payload = buildBenchCliErrorPayload(message),
): void {
  if (jsonMode) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.error(`[灰潮 · Ashtide First-Load Benchmark] FAIL\n  ! ${message}`);
  }
}

function isSameOrAncestorPath(candidate: string, target: string): boolean {
  const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  const c = norm(resolve(candidate));
  const t = norm(resolve(target));
  if (c === t) {
    return true;
  }
  const withSep = c.endsWith('\\') || c.endsWith('/') ? c : `${c}${process.platform === 'win32' ? '\\' : '/'}`;
  return t.startsWith(withSep);
}

export function assertSafeOutputFilePath(
  rawOutPath: string,
  ambientBaseDir?: string,
  platform: string = process.platform,
): string {
  if (typeof rawOutPath !== 'string' || /[\x00-\x1f\x7f]/.test(rawOutPath)) {
    throw new Error(
      `Invalid --out path "${String(rawOutPath)}": path must not contain NUL or control characters`,
    );
  }
  const trimmed = rawOutPath.trim();
  if (trimmed.length === 0) {
    throw new Error('Invalid --out path: expected a non-empty file path');
  }
  if (WINDOWS_DEVICE_PREFIX_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid --out path "${rawOutPath}": Windows device or verbatim path prefixes are not allowed`,
    );
  }
  if (WINDOWS_DRIVE_RELATIVE_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid --out path "${rawOutPath}": Windows drive-relative paths are not allowed`,
    );
  }
  if (
    trimmed.endsWith('/') ||
    trimmed.endsWith('\\') ||
    /(?:^|[\\/])\.\.?$/.test(trimmed)
  ) {
    throw new Error(`Invalid --out path "${rawOutPath}": path must refer to a file, not a directory`);
  }

  const resolvedBase =
    ambientBaseDir !== undefined
      ? assertSafeBaseDir(ambientBaseDir, platform)
      : resolveForPathPlatform(platform, process.cwd());
  const normalizedOut = resolveForPathPlatform(platform, resolvedBase, trimmed);
  const hazard = inspectPathColonAndReservedDevice(trimmed, normalizedOut, resolvedBase, platform);
  if (hazard === 'raw-colon') {
    throw new Error(
      `Invalid --out path "${rawOutPath}": colons / NTFS alternate data streams are not allowed`,
    );
  }
  if (hazard === 'raw-reserved') {
    throw new Error(
      `Invalid --out path "${rawOutPath}": path must not contain Windows reserved device names`,
    );
  }
  if (hazard === 'resolved-colon') {
    throw new Error(
      `Invalid --out path "${rawOutPath}": resolved path contains colons / NTFS alternate data streams`,
    );
  }
  if (hazard === 'resolved-reserved') {
    throw new Error(
      `Invalid --out path "${rawOutPath}": resolved path contains a Windows reserved device name`,
    );
  }
  const normKey = (p: string): string => (platform === 'win32' ? p.toLowerCase() : p);
  if (normKey(dirnameForPathPlatform(platform, normalizedOut)) === normKey(normalizedOut)) {
    throw new Error(
      `Invalid --out path "${rawOutPath}": path must refer to a file, not a filesystem root`,
    );
  }
  if (normKey(normalizedOut) === normKey(resolvedBase)) {
    throw new Error(
      `Invalid --out path "${rawOutPath}": path must refer to a file, not a directory`,
    );
  }
  if (platform !== process.platform) {
    return normalizedOut;
  }
  try {
    const st = lstatSync(normalizedOut);
    if (st.isSymbolicLink() || !st.isFile()) {
      const kind = st.isSymbolicLink()
        ? 'symbolic link'
        : st.isDirectory()
          ? 'directory'
          : 'non-regular file';
      throw new Error(
        `Invalid --out path "${rawOutPath}": target is an existing ${kind}, expected a regular file path`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Invalid --out path')) {
      throw err;
    }
    const code = (err as { readonly code?: unknown } | null)?.code;
    if (code !== 'ENOENT') {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid --out path "${rawOutPath}": ${msg}`);
    }
  }

  // Walk upward through existing ancestors to block symlink/junction traversal and file-as-parent on Windows & POSIX
  const rawTmp = tmpdir();
  const sysTmp =
    isAbsolute(rawTmp) &&
    !WINDOWS_DEVICE_PREFIX_REGEX.test(rawTmp) &&
    !WINDOWS_DRIVE_RELATIVE_REGEX.test(rawTmp)
      ? resolve(rawTmp)
      : null;
  const cwdPath = resolve(process.cwd());
  let realCwd = cwdPath;
  try {
    realCwd = realpathSync(cwdPath);
  } catch {
    realCwd = cwdPath;
  }
  let realBase = resolvedBase;
  try {
    realBase = realpathSync(resolvedBase);
  } catch {
    realBase = resolvedBase;
  }
  const darwinSystemLinks =
    process.platform === 'darwin' ? new Set(['/tmp', '/var', '/etc']) : null;
  const hostNormKey = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
  const isStrictDescendantOf = (base: string, candidate: string): boolean => {
    const b = hostNormKey(resolve(base));
    const c = hostNormKey(resolve(candidate));
    return b !== c && isSameOrAncestorPath(base, candidate);
  };
  const isAmbientSystemPrefix = (p: string): boolean => {
    if (darwinSystemLinks !== null && darwinSystemLinks.has(p)) {
      return true;
    }
    if (
      isSameOrAncestorPath(p, cwdPath) ||
      isSameOrAncestorPath(p, realCwd) ||
      isSameOrAncestorPath(p, resolvedBase) ||
      isSameOrAncestorPath(p, realBase)
    ) {
      return true;
    }
    if (
      sysTmp !== null &&
      isSameOrAncestorPath(p, sysTmp) &&
      !isStrictDescendantOf(cwdPath, p) &&
      !isStrictDescendantOf(realCwd, p) &&
      !isStrictDescendantOf(resolvedBase, p) &&
      !isStrictDescendantOf(realBase, p)
    ) {
      return true;
    }
    return false;
  };

  let probe = dirnameForPathPlatform(platform, normalizedOut);
  while (true) {
    let st: ReturnType<typeof lstatSync> | null = null;
    try {
      st = lstatSync(probe);
    } catch (err) {
      const code = (err as { readonly code?: unknown } | null)?.code;
      if (code !== 'ENOENT') {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Invalid --out path "${rawOutPath}": ${msg}`);
      }
    }

    if (st !== null) {
      if (st.isSymbolicLink()) {
        if (!isAmbientSystemPrefix(probe)) {
          throw new Error(
            `Invalid --out path "${rawOutPath}": parent traverses symbolic link "${probe}"`,
          );
        }
      } else if (!st.isDirectory()) {
        throw new Error(
          `Invalid --out path "${rawOutPath}": parent path "${probe}" is not a directory`,
        );
      }
      if (isAmbientSystemPrefix(probe)) {
        break;
      }
    }

    const parent = dirnameForPathPlatform(platform, probe);
    if (normKey(parent) === normKey(probe)) {
      break;
    }
    probe = parent;
  }

  return normalizedOut;
}

export function writeBenchJsonFileSafe(
  rawOutPath: string,
  payload: unknown,
  ambientBaseDir?: string,
): void {
  const targetPath = assertSafeOutputFilePath(rawOutPath, ambientBaseDir);
  mkdirSync(dirname(targetPath), { recursive: true });
  assertSafeOutputFilePath(targetPath, ambientBaseDir);
  writeFileSync(targetPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

export async function runBenchCli(
  argv: readonly string[],
  projectRoot = process.cwd(),
): Promise<number> {
  const wantsJson = argv.includes('--json');
  let parseBaseDir: string | undefined;
  try {
    parseBaseDir = assertSafeBaseDir(projectRoot);
  } catch {
    parseBaseDir = undefined;
  }
  let args: ParsedBenchCliArgs;
  try {
    args = parseBenchCliArgs(argv, parseBaseDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emitBenchCliError(message, wantsJson);
    return 1;
  }

  if (args.help) {
    console.log(formatBenchCliUsage());
    return 0;
  }

  let resolvedProjectRoot: string | undefined;
  let resolvedOutPath: string | undefined;
  let skipFailureOutWrite = false;

  try {
    resolvedProjectRoot = assertSafeBaseDir(projectRoot);
    if (args.outPath !== undefined) {
      try {
        resolvedOutPath = assertSafeOutputFilePath(args.outPath, resolvedProjectRoot);
      } catch (outErr) {
        skipFailureOutWrite = true;
        throw outErr;
      }
    }

    let resolvedZipPath: string | undefined;
    let resolvedDirPath: string | undefined;

    if (args.zipPath !== undefined) {
      if (args.zipPath.toLowerCase() === 'latest') {
        const discovered = findLatestReleaseZip(join(resolvedProjectRoot, 'release'));
        if (discovered === null) {
          throw new Error(
            `No playable .zip archive found in ${join(resolvedProjectRoot, 'release')}. Run "npm run release" first or pass --zip=<path>.`,
          );
        }
        resolvedZipPath = discovered;
      } else {
        resolvedZipPath = args.zipPath;
      }
    } else {
      resolvedDirPath = args.dirPath ?? DEFAULT_BENCH_DIR;
    }

    const report = await runLoadBenchmark({
      ...(resolvedDirPath !== undefined ? { dirPath: resolvedDirPath } : {}),
      ...(resolvedZipPath !== undefined ? { zipPath: resolvedZipPath } : {}),
      baseDir: resolvedProjectRoot,
      runs: args.runs,
      port: args.port,
      route: args.route,
      subpath: args.subpath,
      throttle: args.throttle,
      renderer: args.renderer,
      compression: args.compression,
      device: args.device,
      ...(args.maxWebglPrograms !== undefined ? { maxWebglPrograms: args.maxWebglPrograms } : {}),
      ...(args.chromePath !== undefined ? { chromePath: args.chromePath } : {}),
    });

    if (resolvedOutPath !== undefined) {
      try {
        writeBenchJsonFileSafe(resolvedOutPath, report, resolvedProjectRoot);
      } catch (writeErr) {
        skipFailureOutWrite = true;
        throw writeErr;
      }
    }

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      const formatted = formatBenchReport(report);
      if (report.ok) {
        console.log(formatted);
      } else {
        console.error(formatted);
      }
    }

    return report.ok ? 0 : 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const errorPayload = buildBenchCliErrorPayload(message);
    if (
      resolvedProjectRoot !== undefined &&
      resolvedOutPath !== undefined &&
      !skipFailureOutWrite
    ) {
      try {
        writeBenchJsonFileSafe(resolvedOutPath, errorPayload, resolvedProjectRoot);
      } catch {
        // Best-effort failure report write
      }
    }
    emitBenchCliError(message, args.json, errorPayload);
    return 1;
  }
}

function isExecutedDirectly(metaUrl: string): boolean {
  const entryArg = process.argv[1];
  if (entryArg === undefined) {
    return false;
  }
  const modulePath = resolve(fileURLToPath(metaUrl));
  const invokedPath = resolve(entryArg);
  if (process.platform === 'win32') {
    return modulePath.toLowerCase() === invokedPath.toLowerCase();
  }
  return modulePath === invokedPath;
}

if (isExecutedDirectly(import.meta.url)) {
  const cliArgv = process.argv.slice(2);
  runBenchCli(cliArgv)
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      emitBenchCliError(message, cliArgv.includes('--json'));
      process.exitCode = 1;
    });
}
