import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  assertSafeOutputFilePath,
  BENCH_MOBILE_DEVICE_SCALE_FACTOR,
  BENCH_MOBILE_USER_AGENT,
  BENCH_MOBILE_VIEWPORT_HEIGHT,
  BENCH_MOBILE_VIEWPORT_WIDTH,
  BENCH_VIEWPORT_HEIGHT,
  BENCH_VIEWPORT_WIDTH,
  BenchCdpClient,
  BenchNetworkTracker,
  BOOT_SHELL_DISMISSED_SNIPPET,
  ChromeStderrDevToolsTracker,
  computeNumericSummary,
  decideBenchPostCanvasStep,
  DEFAULT_BENCH_COMPRESSION,
  DEFAULT_BENCH_DEVICE,
  DEFAULT_BENCH_DIR,
  DEFAULT_BENCH_PORT,
  DEFAULT_BENCH_RENDERER,
  DEFAULT_BENCH_ROUTE,
  DEFAULT_BENCH_RUNS,
  DEFAULT_BENCH_SUBPATH,
  DEFAULT_BENCH_THROTTLE,
  evaluateAutoRendererConsistency,
  evaluateBenchRunRenderer,
  evaluateWebglProgramBudget,
  FINAL_METRICS_EXPRESSION,
  FINAL_METRICS_RESERVE_MS,
  formatBenchCliUsage,
  formatBenchReport,
  getDevicePreset,
  getThrottlePreset,
  isLeakedSameOriginSubpathRequest,
  MAX_CHROME_STDERR_CHARS,
  parseBenchCliArgs,
  parseBenchDevToolsEndpoint,
  recordObservedCdpHttpUrls,
  runBenchCli,
  runLoadBenchmark,
  summarizeBenchRuns,
  WEBGL_TELEMETRY_PRELOAD_SCRIPT,
  writeBenchJsonFileSafe,
  type BenchLoadReport,
  type BenchRunResult,
} from '../tools/release/bench-load.ts';
import { createDeterministicZip } from '../tools/release/zip.ts';

async function withTempDirAsync<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

function makeRunResult(overrides: Partial<BenchRunResult> = {}): BenchRunResult {
  return {
    runIndex: 1,
    ok: true,
    firstPaintMs: 42.3,
    fcpMs: 55.6,
    domInteractiveMs: 110.2,
    domContentLoadedMs: 120.4,
    loadEventEndMs: 145.8,
    canvasReadyMs: 188.9,
    bootShellDismissed: true,
    canvasWidth: 1280,
    canvasHeight: 720,
    rendererKind: 'webgl',
    requestCount: 6,
    jsRequestCount: 3,
    transferBytes: 420_000,
    encodedBodyBytes: 410_000,
    decodedBodyBytes: 1_450_000,
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    errors: [],
    ...overrides,
  };
}

describe('tools/release/bench-load.ts pure helpers & CLI hardening', () => {
  describe('computeNumericSummary', () => {
    it('computes odd and even medians, min, max, mean, and rounding without mutating input', () => {
      const oddInput = [30.16, 10.14, 20.15];
      const oddSnapshot = [...oddInput];
      const odd = computeNumericSummary(oddInput, 1);
      expect(oddInput).toEqual(oddSnapshot);
      expect(odd).toEqual({
        count: 3,
        median: 20.2,
        min: 10.1,
        max: 30.2,
        mean: 20.2,
      });

      const evenInput = [40.25, 10.25, 30.75, 20.75];
      expect(computeNumericSummary(evenInput, 1)).toEqual({
        count: 4,
        median: 25.8,
        min: 10.3,
        max: 40.3,
        mean: 25.5,
      });
      expect(computeNumericSummary(evenInput, 2)).toEqual({
        count: 4,
        median: 25.75,
        min: 10.25,
        max: 40.25,
        mean: 25.5,
      });
      expect(computeNumericSummary(evenInput, 0)).toEqual({
        count: 4,
        median: 26,
        min: 10,
        max: 40,
        mean: 26,
      });
    });

    it('normalizes negative zero to positive zero across decimal precisions', () => {
      const negZero0 = computeNumericSummary([-0, -0.04], 0);
      expect(negZero0).not.toBeNull();
      expect(Object.is(negZero0!.median, 0)).toBe(true);
      expect(Object.is(negZero0!.min, 0)).toBe(true);
      expect(Object.is(negZero0!.max, 0)).toBe(true);
      expect(Object.is(negZero0!.mean, 0)).toBe(true);

      const negZero1 = computeNumericSummary([-0.01, -0.02], 1);
      expect(negZero1).not.toBeNull();
      expect(Object.is(negZero1!.median, 0)).toBe(true);
      expect(Object.is(negZero1!.min, 0)).toBe(true);
      expect(Object.is(negZero1!.max, 0)).toBe(true);
      expect(Object.is(negZero1!.mean, 0)).toBe(true);
    });

    it('filters out non-finite values and returns null when no finite samples exist', () => {
      expect(computeNumericSummary([])).toBeNull();
      expect(computeNumericSummary([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])).toBeNull();

      expect(
        computeNumericSummary(
          [Number.NaN, 12.34, Number.POSITIVE_INFINITY, 18.66, Number.NEGATIVE_INFINITY],
          2,
        ),
      ).toEqual({
        count: 2,
        median: 15.5,
        min: 12.34,
        max: 18.66,
        mean: 15.5,
      });
    });

    it('throws on invalid decimal precision bounds', () => {
      expect(() => computeNumericSummary([1, 2], -1)).toThrow(/Invalid decimals/);
      expect(() => computeNumericSummary([1, 2], 7)).toThrow(/Invalid decimals/);
      expect(() => computeNumericSummary([1, 2], 1.5)).toThrow(/Invalid decimals/);
      expect(() => computeNumericSummary([1, 2], Number.NaN)).toThrow(/Invalid decimals/);
    });
  });

  describe('getThrottlePreset', () => {
    it('resolves none, 4g, and fast3g presets with case and whitespace normalization', () => {
      const nonePreset = getThrottlePreset('  NONE \n');
      expect(nonePreset.name).toBe('none');
      expect(nonePreset.cdpConditions).toBeNull();
      expect(nonePreset.label).toContain('None');

      const fourGPreset = getThrottlePreset('\t4G ');
      expect(fourGPreset.name).toBe('4g');
      expect(fourGPreset.cdpConditions).toEqual({
        offline: false,
        latency: 40,
        downloadThroughput: Math.floor((10 * 1024 * 1024) / 8),
        uploadThroughput: Math.floor((3 * 1024 * 1024) / 8),
      });

      const fast3gPreset = getThrottlePreset('  Fast3G  ');
      expect(fast3gPreset.name).toBe('fast3g');
      expect(fast3gPreset.cdpConditions).toEqual({
        offline: false,
        latency: 150,
        downloadThroughput: Math.floor((1.6 * 1024 * 1024) / 8),
        uploadThroughput: Math.floor((750 * 1024) / 8),
      });
    });

    it('throws descriptive errors for unknown throttle presets', () => {
      expect(() => getThrottlePreset('')).toThrow(/Invalid --throttle/);
      expect(() => getThrottlePreset('slow3g')).toThrow(/Invalid --throttle/);
      expect(() => getThrottlePreset('wifi')).toThrow(/Invalid --throttle/);
    });
  });

  describe('summarizeBenchRuns', () => {
    it('handles empty runs cleanly', () => {
      const empty = summarizeBenchRuns([]);
      expect(empty).toEqual({
        totalRuns: 0,
        passedRuns: 0,
        failedRuns: 0,
        firstPaintMs: null,
        fcpMs: null,
        domInteractiveMs: null,
        domContentLoadedMs: null,
        loadEventEndMs: null,
        canvasReadyMs: null,
        requestCount: null,
        jsRequestCount: null,
        transferBytes: null,
        encodedBodyBytes: null,
        decodedBodyBytes: null,
        totalConsoleErrors: 0,
        totalPageErrors: 0,
        totalFailedRequests: 0,
        bootShellDismissedCount: 0,
        rendererKinds: [],
      });
    });

    it('aggregates all-pass runs, skips null paint entries, and deduplicates rendererKinds', () => {
      const runs: BenchRunResult[] = [
        makeRunResult({
          runIndex: 1,
          firstPaintMs: 40,
          fcpMs: 60,
          canvasReadyMs: 200,
          requestCount: 5,
          jsRequestCount: 2,
          transferBytes: 300_000,
          rendererKind: 'webgl',
          bootShellDismissed: true,
        }),
        makeRunResult({
          runIndex: 2,
          firstPaintMs: null,
          fcpMs: 80,
          canvasReadyMs: 250,
          requestCount: 7,
          jsRequestCount: 4,
          transferBytes: 500_000,
          rendererKind: 'canvas',
          bootShellDismissed: true,
        }),
        makeRunResult({
          runIndex: 3,
          firstPaintMs: 60,
          fcpMs: 100,
          canvasReadyMs: 300,
          requestCount: 6,
          jsRequestCount: 3,
          transferBytes: 400_000,
          rendererKind: 'webgl',
          bootShellDismissed: true,
        }),
      ];

      const summary = summarizeBenchRuns(runs);
      expect(summary.totalRuns).toBe(3);
      expect(summary.passedRuns).toBe(3);
      expect(summary.failedRuns).toBe(0);
      expect(summary.firstPaintMs).toEqual({ count: 2, median: 50, min: 40, max: 60, mean: 50 });
      expect(summary.fcpMs).toEqual({ count: 3, median: 80, min: 60, max: 100, mean: 80 });
      expect(summary.canvasReadyMs).toEqual({ count: 3, median: 250, min: 200, max: 300, mean: 250 });
      expect(summary.requestCount).toEqual({ count: 3, median: 6, min: 5, max: 7, mean: 6 });
      expect(summary.jsRequestCount).toEqual({ count: 3, median: 3, min: 2, max: 4, mean: 3 });
      expect(summary.transferBytes).toEqual({
        count: 3,
        median: 400_000,
        min: 300_000,
        max: 500_000,
        mean: 400_000,
      });
      expect(summary.bootShellDismissedCount).toBe(3);
      expect(summary.rendererKinds).toEqual(['webgl', 'canvas']);
      expect(summary.totalConsoleErrors).toBe(0);
      expect(summary.totalPageErrors).toBe(0);
      expect(summary.totalFailedRequests).toBe(0);
    });

    it('prefers passed runs for numeric summaries in mixed pass/fail sets while preserving global error and renderer counts', () => {
      const runs: BenchRunResult[] = [
        makeRunResult({
          runIndex: 1,
          ok: true,
          canvasReadyMs: 150,
          transferBytes: 250_000,
          rendererKind: 'webgl',
          bootShellDismissed: true,
        }),
        makeRunResult({
          runIndex: 2,
          ok: false,
          firstPaintMs: null,
          fcpMs: null,
          canvasReadyMs: 9_999,
          transferBytes: 0,
          rendererKind: 'unknown',
          bootShellDismissed: false,
          consoleErrors: ['err-a', 'err-b'],
          pageErrors: ['uncaught-1'],
          failedRequests: ['HTTP 500 /assets/app.js'],
          errors: ['run #2: failed'],
        }),
        makeRunResult({
          runIndex: 3,
          ok: true,
          canvasReadyMs: 250,
          transferBytes: 350_000,
          rendererKind: 'webgl',
          bootShellDismissed: true,
        }),
      ];

      const summary = summarizeBenchRuns(runs);
      expect(summary.totalRuns).toBe(3);
      expect(summary.passedRuns).toBe(2);
      expect(summary.failedRuns).toBe(1);
      // Outlier 9999ms from failed run #2 must NOT pollute passed numeric metrics
      expect(summary.canvasReadyMs).toEqual({ count: 2, median: 200, min: 150, max: 250, mean: 200 });
      expect(summary.transferBytes).toEqual({
        count: 2,
        median: 300_000,
        min: 250_000,
        max: 350_000,
        mean: 300_000,
      });
      expect(summary.totalConsoleErrors).toBe(2);
      expect(summary.totalPageErrors).toBe(1);
      expect(summary.totalFailedRequests).toBe(1);
      expect(summary.bootShellDismissedCount).toBe(2);
      expect(summary.rendererKinds).toEqual(['webgl', 'unknown']);
    });

    it('falls back to summarizing all runs when every run fails', () => {
      const runs: BenchRunResult[] = [
        makeRunResult({
          runIndex: 1,
          ok: false,
          firstPaintMs: null,
          fcpMs: null,
          canvasReadyMs: 400,
          transferBytes: 100_000,
          bootShellDismissed: false,
          rendererKind: 'canvas',
          consoleErrors: ['c1'],
          errors: ['run #1: timeout'],
        }),
        makeRunResult({
          runIndex: 2,
          ok: false,
          firstPaintMs: null,
          fcpMs: null,
          canvasReadyMs: 600,
          transferBytes: 200_000,
          bootShellDismissed: true,
          rendererKind: 'unknown',
          pageErrors: ['p1', 'p2'],
          failedRequests: ['loadingFailed: net::ERR_ABORTED'],
          errors: ['run #2: crashed'],
        }),
      ];

      const summary = summarizeBenchRuns(runs);
      expect(summary.totalRuns).toBe(2);
      expect(summary.passedRuns).toBe(0);
      expect(summary.failedRuns).toBe(2);
      expect(summary.firstPaintMs).toBeNull();
      expect(summary.fcpMs).toBeNull();
      expect(summary.canvasReadyMs).toEqual({ count: 2, median: 500, min: 400, max: 600, mean: 500 });
      expect(summary.transferBytes).toEqual({
        count: 2,
        median: 150_000,
        min: 100_000,
        max: 200_000,
        mean: 150_000,
      });
      expect(summary.totalConsoleErrors).toBe(1);
      expect(summary.totalPageErrors).toBe(2);
      expect(summary.totalFailedRequests).toBe(1);
      expect(summary.bootShellDismissedCount).toBe(1);
      expect(summary.rendererKinds).toEqual(['canvas', 'unknown']);
    });
  });

  describe('parseBenchCliArgs', () => {
    it('returns exact defaults for empty argv', () => {
      expect(parseBenchCliArgs([])).toEqual({
        help: false,
        json: false,
        dirPath: DEFAULT_BENCH_DIR,
        runs: DEFAULT_BENCH_RUNS,
        port: DEFAULT_BENCH_PORT,
        route: DEFAULT_BENCH_ROUTE,
        subpath: DEFAULT_BENCH_SUBPATH,
        throttle: DEFAULT_BENCH_THROTTLE,
        renderer: DEFAULT_BENCH_RENDERER,
        compression: DEFAULT_BENCH_COMPRESSION,
        device: DEFAULT_BENCH_DEVICE,
      });
    });

    it('parses all flags in "=" form and space-separated form', () => {
      expect(
        parseBenchCliArgs([
          '--dir=build-out',
          '--runs=7',
          '--port=17001',
          '--route=SUBPATH',
          '--subpath=playtest-sub',
          '--throttle=4G',
          '--renderer=CANVAS',
          '--compression=NONE',
          '--chrome-path=/opt/browser/chrome',
          '--out=reports/bench.json',
          '--json',
          '--help',
        ]),
      ).toEqual({
        help: true,
        json: true,
        dirPath: 'build-out',
        runs: 7,
        port: 17001,
        route: 'subpath',
        subpath: '/playtest-sub/',
        throttle: '4g',
        renderer: 'canvas',
        compression: 'none',
        device: 'desktop',
        chromePath: '/opt/browser/chrome',
        outPath: 'reports/bench.json',
      });

      const spaceParsed = parseBenchCliArgs([
        '--zip',
        'release/sample.zip',
        '--runs',
        '1',
        '--port',
        '17002',
        '--route',
        'root',
        '--subpath',
        '/nested/app/',
        '--throttle',
        'fast3g',
        '--renderer',
        'auto',
        '--compression',
        'gzip',
        '--chrome-path',
        '/usr/bin/chromium',
        '--out',
        'out/summary.json',
        '-h',
      ]);
      expect(spaceParsed).toEqual({
        help: true,
        json: false,
        zipPath: 'release/sample.zip',
        runs: 1,
        port: 17002,
        route: 'root',
        subpath: '/nested/app/',
        throttle: 'fast3g',
        renderer: 'auto',
        compression: 'gzip',
        device: 'desktop',
        chromePath: '/usr/bin/chromium',
        outPath: 'out/summary.json',
      });
      expect(spaceParsed.dirPath).toBeUndefined();
      expect(parseBenchCliArgs(['--compression=br']).compression).toBe('br');
      expect(parseBenchCliArgs(['--compression', 'BR']).compression).toBe('br');
      expect(() => parseBenchCliArgs(['--compression=brotli'])).toThrow(/Invalid --compression/i);
      expect(parseBenchCliArgs(['--device=MOBILE', '--max-webgl-programs=1'])).toMatchObject({
        device: 'mobile',
        maxWebglPrograms: 1,
      });
      expect(parseBenchCliArgs(['--device', 'desktop', '--max-webgl-programs', '0'])).toMatchObject({
        device: 'desktop',
        maxWebglPrograms: 0,
      });
      expect(() => parseBenchCliArgs(['--device=tablet'])).toThrow(/Invalid --device/i);
      expect(() => parseBenchCliArgs(['--max-webgl-programs=-1'])).toThrow(/Invalid --max-webgl-programs/i);
      expect(() => parseBenchCliArgs(['--max-webgl-programs=1.5'])).toThrow(/Invalid --max-webgl-programs/i);
      expect(() => parseBenchCliArgs(['--max-webgl-programs=abc'])).toThrow(/Invalid --max-webgl-programs/i);
      expect(() => parseBenchCliArgs(['--max-webgl-programs'])).toThrow(/Missing value for flag --max-webgl-programs/i);
    });

    it('rejects mutually exclusive --zip and --dir, invalid values, missing values, and unknown flags', () => {
      expect(() => parseBenchCliArgs(['--zip=a.zip', '--dir=dist'])).toThrow(/Cannot combine --zip and --dir/);
      expect(() => parseBenchCliArgs(['--dir', 'dist', '--zip', 'a.zip'])).toThrow(
        /Cannot combine --zip and --dir/,
      );

      expect(() => parseBenchCliArgs(['--runs=0'])).toThrow(/Invalid --runs/);
      expect(() => parseBenchCliArgs(['--runs=16'])).toThrow(/Invalid --runs/);
      expect(() => parseBenchCliArgs(['--runs=-2'])).toThrow(/Invalid --runs/);
      expect(() => parseBenchCliArgs(['--runs=2.5'])).toThrow(/Invalid --runs/);
      expect(() => parseBenchCliArgs(['--runs=abc'])).toThrow(/Invalid --runs/);

      expect(() => parseBenchCliArgs(['--port=0'])).toThrow(/Invalid --port/);
      expect(() => parseBenchCliArgs(['--port=65536'])).toThrow(/Invalid --port/);
      expect(() => parseBenchCliArgs(['--port=abc'])).toThrow(/Invalid --port/);

      expect(() => parseBenchCliArgs(['--route=spa'])).toThrow(/Invalid --route/);
      expect(() => parseBenchCliArgs(['--subpath=../escape'])).toThrow(/Invalid verify subpath/);
      expect(() => parseBenchCliArgs(['--throttle=slow3g'])).toThrow(/Invalid --throttle/);
      expect(() => parseBenchCliArgs(['--renderer=webgl2'])).toThrow(/Invalid --renderer/);

      expect(() => parseBenchCliArgs(['--dir'])).toThrow(/Missing value for flag --dir/);
      expect(() => parseBenchCliArgs(['--dir='])).toThrow(/Missing value for flag --dir/);
      expect(() => parseBenchCliArgs(['--dir', '   '])).toThrow(/Missing value for flag --dir/);
      expect(() => parseBenchCliArgs(['--dir', '--json'])).toThrow(/Missing value for flag --dir/);
      expect(() => parseBenchCliArgs(['--runs', '-h'])).toThrow(/Missing value for flag --runs/);
      expect(() => parseBenchCliArgs(['--out'])).toThrow(/Missing value for flag --out/);

      expect(() => parseBenchCliArgs(['--unknown-flag'])).toThrow(/Unknown CLI argument/);
      expect(() => parseBenchCliArgs(['--json=true'])).toThrow(/Unknown CLI argument/);
      expect(() => parseBenchCliArgs(['positional-arg'])).toThrow(/Unknown CLI argument/);
    });
  });

  describe('formatBenchReport', () => {
    it('formats PASS report with ms/byte units, human-readable byte hints, N/A cells, and zero failures', () => {
      const passRun = makeRunResult({
        firstPaintMs: null,
        fcpMs: 84.5,
        domInteractiveMs: 120.0,
        domContentLoadedMs: 135.5,
        loadEventEndMs: 180.2,
        canvasReadyMs: 215.4,
        requestCount: 4,
        jsRequestCount: 2,
        transferBytes: 980,
        encodedBodyBytes: 24_576,
        decodedBodyBytes: 1_572_864,
        rendererKind: 'webgl',
      });
      const report: BenchLoadReport = {
        schemaVersion: 1,
        ok: true,
        timestampIso: '2026-12-09T00:00:00.000Z',
        sourceKind: 'dir',
        sourcePath: '/mock/dist',
        route: 'root',
        subpath: DEFAULT_BENCH_SUBPATH,
        url: 'http://127.0.0.1:17000/?seed=20261207',
        throttle: getThrottlePreset('4g'),
        renderer: 'auto',
        compression: 'gzip',
        viewport: { width: BENCH_VIEWPORT_WIDTH, height: BENCH_VIEWPORT_HEIGHT },
        chromeExecutable: '/mock/chrome',
        runs: [passRun],
        summary: summarizeBenchRuns([passRun]),
        errors: [],
      };

      const text = formatBenchReport(report);
      expect(text).toContain('[灰潮 · Ashtide First-Load Benchmark] PASS');
      expect(text).toContain('dir -> /mock/dist');
      expect(text).toContain('Regular 4G (~10 Mbps, 40ms RTT) [4g]');
      expect(text).toContain('auto (detected: webgl) | Viewport: 1280x720');
      expect(text).toContain('1/1 passed (bootShell dismissed: 1/1)');
      expect(text).toMatch(/First Paint \(FP\)\s+N\/A\s+N\/A\s+N\/A\s+N\/A/);
      expect(text).toContain('84.5 ms');
      expect(text).toContain('215.4 ms');
      expect(text).toContain('980 B (980 B)');
      expect(text).toContain('24,576 B (24.0 KiB)');
      expect(text).toContain('1,572,864 B (1.50 MiB)');
      expect(text).toContain('console=0, page=0, failedRequests=0');
      expect(text).not.toContain('失败详情 / Failures');
    });

    it('formats FAIL report with failure details and unknown renderer fallback', () => {
      const report: BenchLoadReport = {
        schemaVersion: 1,
        ok: false,
        timestampIso: '2026-12-09T00:00:00.000Z',
        sourceKind: 'zip',
        sourcePath: '/mock/release.zip',
        route: 'subpath',
        subpath: DEFAULT_BENCH_SUBPATH,
        url: 'http://127.0.0.1:17000/ashtide-playtest/?seed=20261207',
        throttle: getThrottlePreset('fast3g'),
        renderer: 'canvas',
        compression: 'none',
        viewport: { width: BENCH_VIEWPORT_WIDTH, height: BENCH_VIEWPORT_HEIGHT },
        chromeExecutable: '/mock/chrome',
        runs: [],
        summary: summarizeBenchRuns([]),
        errors: ['run #1: #boot-loader remained visible after load', 'run #1: 1 console error(s)'],
      };

      const text = formatBenchReport(report);
      expect(text).toContain('[灰潮 · Ashtide First-Load Benchmark] FAIL');
      expect(text).toContain('canvas (detected: unknown)');
      expect(text).toContain('0/0 passed (bootShell dismissed: 0/0)');
      expect(text).toContain('失败详情 / Failures (2):');
      expect(text).toContain('! run #1: #boot-loader remained visible after load');
      expect(text).toContain('! run #1: 1 console error(s)');
    });
  });

  describe('ChromeStderrDevToolsTracker & parseBenchDevToolsEndpoint', () => {
    it('parses IPv4, localhost, and IPv6 [::1] DevTools endpoints and rejects invalid hosts/ports', () => {
      expect(
        parseBenchDevToolsEndpoint('DevTools listening on ws://127.0.0.1:9222/devtools/browser/abc'),
      ).toEqual({ host: '127.0.0.1', port: 9222 });
      expect(
        parseBenchDevToolsEndpoint('DevTools listening on ws://localhost:45123/devtools/browser/xyz'),
      ).toEqual({ host: 'localhost', port: 45123 });
      expect(
        parseBenchDevToolsEndpoint('DevTools listening on ws://[::1]:54321/devtools/browser/v6'),
      ).toEqual({ host: '[::1]', port: 54321 });

      expect(
        parseBenchDevToolsEndpoint('DevTools listening on ws://127.0.0.1:0/devtools/browser/bad'),
      ).toBeNull();
      expect(
        parseBenchDevToolsEndpoint('DevTools listening on ws://127.0.0.1:65536/devtools/browser/bad'),
      ).toBeNull();
      expect(
        parseBenchDevToolsEndpoint('DevTools listening on ws://0.0.0.0:9222/devtools/browser/bad'),
      ).toBeNull();
      expect(
        parseBenchDevToolsEndpoint(
          'DevTools listening on ws://127.0.0.1:99999/devtools/browser/bad\nDevTools listening on ws://[::1]:61234/devtools/browser/good',
        ),
      ).toEqual({ host: '[::1]', port: 61234 });
    });

    it('detects DevTools endpoint after >24 KiB startup noise and across chunk boundaries while capping stderr tail', () => {
      const tracker = new ChromeStderrDevToolsTracker();
      const noiseBlock = '[ANGLE/Vulkan] startup diagnostic line 0123456789abcdef\n';
      const totalNoiseChunks = Math.ceil(28_000 / noiseBlock.length);
      for (let i = 0; i < totalNoiseChunks; i += 1) {
        expect(tracker.push(noiseBlock)).toBeNull();
      }

      // Split IPv6 DevTools announcement right across multiple tiny chunks
      const announcement = '\nDevTools listening on ws://[::1]:49152/devtools/browser/test-id\n';
      const pieces = [
        announcement.slice(0, 18),
        announcement.slice(18, 30),
        announcement.slice(30, 35),
        announcement.slice(35),
      ];
      let detected = null;
      for (let i = 0; i < pieces.length; i += 1) {
        detected = tracker.push(pieces[i]!);
      }

      expect(detected).toEqual({ host: '[::1]', port: 49152 });
      expect(tracker.getEndpoint()).toEqual({ host: '[::1]', port: 49152 });
      expect(tracker.getStderrTail().length).toBeLessThanOrEqual(MAX_CHROME_STDERR_CHARS);
      expect(tracker.getStderrTail()).toContain('ws://[::1]:49152/devtools/browser/test-id');
    });

    it('detects endpoint buried inside a single >24 KiB chunk followed by heavy trailing noise', () => {
      const tracker = new ChromeStderrDevToolsTracker();
      const leadingNoise = 'A'.repeat(26_000);
      const endpointLine = '\nDevTools listening on ws://127.0.0.1:60123/devtools/browser/mid\n';
      const trailingNoise = 'Z'.repeat(8_000);

      const detected = tracker.push(leadingNoise + endpointLine + trailingNoise);
      expect(detected).toEqual({ host: '127.0.0.1', port: 60123 });
      expect(tracker.getStderrTail().length).toBe(MAX_CHROME_STDERR_CHARS);
      expect(tracker.getStderrTail().endsWith('Z'.repeat(100))).toBe(true);
    });

    it('rejects invalid tracker buffer configurations', () => {
      expect(() => new ChromeStderrDevToolsTracker(0)).toThrow(/Invalid maxStderrChars/);
      expect(() => new ChromeStderrDevToolsTracker(1024, 32)).toThrow(/Invalid scanWindowChars/);
    });
  });

  describe('isLeakedSameOriginSubpathRequest', () => {
    it('normalizes default ports (:80 / :443) so stripped ports do not trigger false leaks', () => {
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1/ashtide-playtest/assets/index-abc.js',
          'http://127.0.0.1:80/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:80/ashtide-playtest/?seed=20261207',
          'http://127.0.0.1/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'https://example.test/ashtide-playtest/assets/app.js',
          'https://example.test:443/ashtide-playtest/',
        ),
      ).toBe(false);
    });

    it('detects genuine same-origin leaks and sibling prefixes while ignoring cross-origin or data URLs', () => {
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1/assets/index-abc.js',
          'http://127.0.0.1:80/ashtide-playtest/',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/favicon.ico',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/ashtide-playtest-other/app.js',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(true);

      // Different port or host or non-HTTP URL must not be flagged as same-origin leaks
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:19999/assets/app.js',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'https://cdn.example.test/lib.js',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'data:image/svg+xml,<svg/>',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(false);
    });

    it('returns false for same-origin blob: URLs and opaque-origin pairs (P2 #1)', () => {
      expect(
        isLeakedSameOriginSubpathRequest(
          'blob:http://127.0.0.1:16819/550e8400-e29b-41d4-a716-446655440000',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'blob:https://example.test/9d35b3a0-0000-4000-8000-000000000001',
          'https://example.test/ashtide-playtest/',
        ),
      ).toBe(false);

      // Opaque-origin pairs both serialize origin as "null" and must NEVER match as same-origin leaks
      expect(
        isLeakedSameOriginSubpathRequest('data:text/plain;base64,SGVsbG8=', 'about:blank'),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest('file:///a/index.html', 'file:///b/'),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest('javascript:void(0)', 'about:blank'),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/assets/app.js',
          'file:///ashtide-playtest/',
        ),
      ).toBe(false);
    });

    it('detects query/hash bypasses, dot-segment traversal escapes, and handles expectedRoutePrefix without trailing slash (P2 #1)', () => {
      // Query and hash cannot spoof subpath prefix
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/?next=/ashtide-playtest/',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/#/ashtide-playtest/assets/app.js',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(true);

      // Dot-segment traversal out of subpath is normalized by URL and caught as a leak
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/ashtide-playtest/../assets/app.js',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/ashtide-playtest/./assets/app.js',
          'http://127.0.0.1:16819/ashtide-playtest/',
        ),
      ).toBe(false);

      // expectedRoutePrefix without trailing slash normalizes to "/ashtide-playtest/"
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/ashtide-playtest/assets/app.js',
          'http://127.0.0.1:16819/ashtide-playtest',
        ),
      ).toBe(false);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/ashtide-playtest-other/assets/app.js',
          'http://127.0.0.1:16819/ashtide-playtest',
        ),
      ).toBe(true);
      expect(
        isLeakedSameOriginSubpathRequest(
          'http://127.0.0.1:16819/assets/app.js',
          'http://127.0.0.1:16819/ashtide-playtest',
        ),
      ).toBe(true);
    });
  });

  describe('recordObservedCdpHttpUrls (P2 #2)', () => {
    it('retains intermediate leaked HTTP redirect hops from requestWillBeSent (reqUrl + redirectResponse.url) and responseReceived', () => {
      const observed = new Set<string>();
      const expectedPrefix = 'http://127.0.0.1:16819/ashtide-playtest/';

      // Initial request outside subpath, followed by a 302 redirect back inside subpath (same requestId)
      recordObservedCdpHttpUrls(
        'Network.requestWillBeSent',
        {
          requestId: 'req-1',
          request: { url: 'http://127.0.0.1:16819/assets/leaked-initial.js' },
        },
        observed,
      );
      recordObservedCdpHttpUrls(
        'Network.requestWillBeSent',
        {
          requestId: 'req-1',
          request: { url: 'http://127.0.0.1:16819/ashtide-playtest/assets/final.js' },
          redirectResponse: { url: 'http://127.0.0.1:16819/assets/leaked-redirect-hop.js', status: 302 },
        },
        observed,
      );
      recordObservedCdpHttpUrls(
        'Network.responseReceived',
        {
          requestId: 'req-1',
          response: { url: 'http://127.0.0.1:16819/ashtide-playtest/assets/final.js', status: 200 },
        },
        observed,
      );
      // Non-HTTP URLs must be ignored while HTTP responseReceived URLs are recorded
      recordObservedCdpHttpUrls(
        'Network.requestWillBeSent',
        {
          requestId: 'req-2',
          request: { url: 'blob:http://127.0.0.1:16819/uuid-1234' },
        },
        observed,
      );
      recordObservedCdpHttpUrls(
        'Network.responseReceived',
        {
          requestId: 'req-3',
          response: { url: 'http://127.0.0.1:16819/favicon.ico', status: 200 },
        },
        observed,
      );

      expect(observed.has('http://127.0.0.1:16819/assets/leaked-initial.js')).toBe(true);
      expect(observed.has('http://127.0.0.1:16819/assets/leaked-redirect-hop.js')).toBe(true);
      expect(observed.has('http://127.0.0.1:16819/ashtide-playtest/assets/final.js')).toBe(true);
      expect(observed.has('http://127.0.0.1:16819/favicon.ico')).toBe(true);
      expect(observed.has('blob:http://127.0.0.1:16819/uuid-1234')).toBe(false);

      const leaked = Array.from(observed).filter((url) =>
        isLeakedSameOriginSubpathRequest(url, expectedPrefix),
      );
      expect(leaked).toEqual([
        'http://127.0.0.1:16819/assets/leaked-initial.js',
        'http://127.0.0.1:16819/assets/leaked-redirect-hop.js',
        'http://127.0.0.1:16819/favicon.ico',
      ]);
    });
  });

  describe('BOOT_SHELL_DISMISSED_SNIPPET (P2 #5)', () => {
    it('checks visual dismissal only (ignoring aria-hidden="true") and treats zero client rects as dismissed', () => {
      expect(BOOT_SHELL_DISMISSED_SNIPPET).not.toContain('aria-hidden');

      interface MockLoader {
        readonly hidden: boolean;
        readonly ariaHidden?: string;
        readonly style: {
          readonly display: string;
          readonly visibility: string;
          readonly opacity: string;
          readonly pointerEvents?: string;
        };
        readonly rects: readonly { readonly width: number; readonly height: number }[];
      }

      const evalDismissed = (mockLoader: MockLoader | null): boolean => {
        const loaderElement =
          mockLoader === null
            ? null
            : {
                hidden: mockLoader.hidden,
                getAttribute: (name: string) =>
                  name === 'aria-hidden' ? (mockLoader.ariaHidden ?? null) : null,
                getClientRects: () => mockLoader.rects,
              };
        const mockDocument = {
          getElementById: (id: string) => (id === 'boot-loader' ? loaderElement : null),
        };
        const mockWindow = {
          getComputedStyle: () =>
            mockLoader?.style ?? { display: 'block', visibility: 'visible', opacity: '1' },
        };
        const fn = new Function(
          'document',
          'window',
          `{${BOOT_SHELL_DISMISSED_SNIPPET}\nreturn bootShellDismissed;}`,
        ) as (doc: unknown, win: unknown) => boolean;
        return fn(mockDocument, mockWindow);
      };

      const visibleStyle = { display: 'flex', visibility: 'visible', opacity: '1' };
      const nonEmptyRects = [{ width: 1280, height: 720 }];

      // Missing #boot-loader => dismissed
      expect(evalDismissed(null)).toBe(true);

      // Visible #boot-loader with aria-hidden="true" MUST NOT be treated as dismissed
      expect(
        evalDismissed({
          hidden: false,
          ariaHidden: 'true',
          style: visibleStyle,
          rects: nonEmptyRects,
        }),
      ).toBe(false);

      // Finding #4: HTML hidden attribute overridden by author CSS display:flex with non-empty rects is STILL visually blocking!
      expect(
        evalDismissed({ hidden: true, style: visibleStyle, rects: nonEmptyRects }),
      ).toBe(false);
      // Visual dismissal signals (only when actually hidden visually)
      expect(
        evalDismissed({
          hidden: true,
          style: { display: 'none', visibility: 'visible', opacity: '1' },
          rects: [],
        }),
      ).toBe(true);
      expect(
        evalDismissed({
          hidden: false,
          style: { display: 'none', visibility: 'visible', opacity: '1' },
          rects: nonEmptyRects,
        }),
      ).toBe(true);
      expect(
        evalDismissed({
          hidden: false,
          style: { display: 'flex', visibility: 'hidden', opacity: '1' },
          rects: nonEmptyRects,
        }),
      ).toBe(true);
      // Opacity <= 0.01 is ONLY dismissed when pointerEvents is also 'none' (invisible click-blocking overlay stays NOT dismissed)
      expect(
        evalDismissed({
          hidden: false,
          style: { display: 'flex', visibility: 'visible', opacity: '0.01', pointerEvents: 'auto' },
          rects: nonEmptyRects,
        }),
      ).toBe(false);
      expect(
        evalDismissed({
          hidden: false,
          style: { display: 'flex', visibility: 'visible', opacity: '0.01', pointerEvents: 'none' },
          rects: nonEmptyRects,
        }),
      ).toBe(true);
      expect(
        evalDismissed({
          hidden: false,
          style: { display: 'flex', visibility: 'visible', opacity: '0.5' },
          rects: nonEmptyRects,
        }),
      ).toBe(false);
      expect(
        evalDismissed({
          hidden: false,
          style: { display: 'flex', visibility: 'visible', opacity: 'invalid' },
          rects: nonEmptyRects,
        }),
      ).toBe(false);
      expect(
        evalDismissed({
          hidden: false,
          style: visibleStyle,
          rects: [],
        }),
      ).toBe(true);
    });
  });

  describe('BenchCdpClient.connect late open cleanup (P3 #1)', () => {
    it('closes the WebSocket if open fires after connect has already settled via timeout or error', async () => {
      interface FakeSocket {
        readyState: number;
        closeCalls: number;
        sentMessages: string[];
        emit(event: string, payload?: unknown): void;
      }
      const createdSockets: FakeSocket[] = [];

      class MockWebSocket {
        public static readonly OPEN = 1;
        public readyState = 0;
        public closeCalls = 0;
        public sentMessages: string[] = [];
        private readonly handlers = new Map<string, ((ev?: unknown) => void)[]>();

        public constructor(_url: string) {
          createdSockets.push(this);
        }

        public addEventListener(event: string, fn: (ev?: unknown) => void): void {
          const list = this.handlers.get(event) ?? [];
          list.push(fn);
          this.handlers.set(event, list);
        }

        public emit(event: string, payload?: unknown): void {
          const list = this.handlers.get(event) ?? [];
          for (let i = 0; i < list.length; i += 1) {
            list[i]!(payload);
          }
        }

        public send(data: string): void {
          this.sentMessages.push(data);
        }

        public close(): void {
          this.closeCalls += 1;
        }
      }

      const originalWebSocket = globalThis.WebSocket;
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = MockWebSocket;
      try {
        // Case 1: error settles first, then late open fires
        const client1 = new BenchCdpClient();
        const p1 = client1.connect('ws://127.0.0.1:9222/devtools/page/1', 1_000);
        const ws1 = createdSockets[0]!;
        ws1.emit('error');
        await expect(p1).rejects.toThrow(/CDP WebSocket error/);
        expect(ws1.closeCalls).toBe(0);
        ws1.emit('open');
        expect(ws1.closeCalls).toBe(1);

        // Case 2: timeout settles first (1 close call), then late open fires (must close again)
        const client2 = new BenchCdpClient();
        const p2 = client2.connect('ws://127.0.0.1:9222/devtools/page/2', 15);
        const ws2 = createdSockets[1]!;
        await expect(p2).rejects.toThrow(/Timed out connecting to CDP WebSocket/);
        expect(ws2.closeCalls).toBe(1);
        ws2.emit('open');
        expect(ws2.closeCalls).toBe(2);

        // Case 3: stale wsA late close/message after client reconnects wsB must NOT reject wsB's pending send()
        const client3 = new BenchCdpClient();
        const pA = client3.connect('ws://127.0.0.1:9222/devtools/page/a', 15);
        const wsA = createdSockets[2]!;
        await expect(pA).rejects.toThrow(/Timed out connecting to CDP WebSocket/);

        const pB = client3.connect('ws://127.0.0.1:9222/devtools/page/b', 1_000);
        const wsB = createdSockets[3]!;
        wsB.readyState = MockWebSocket.OPEN;
        wsB.emit('open');
        await pB;

        const cmdPromise = client3.send('Page.enable', undefined, 1_000);
        const sent = JSON.parse(wsB.sentMessages[0]!) as { id: number };
        // Stale socket emits close & forged message -> must be ignored!
        wsA.emit('close');
        wsA.emit('message', { data: JSON.stringify({ id: sent.id, error: { message: 'spoofed' } }) });
        // Active wsB responds cleanly -> cmdPromise resolves!
        wsB.emit('message', { data: JSON.stringify({ id: sent.id, result: { ok: true } }) });
        await expect(cmdPromise).resolves.toEqual({ ok: true });
        client3.close();
      } finally {
        (globalThis as unknown as { WebSocket: unknown }).WebSocket = originalWebSocket;
      }
    });
  });

  describe('assertSafeOutputFilePath & writeBenchJsonFileSafe (P2 #6)', () => {
    it('rejects existing directories and directory junctions/symlinks while writing regular files safely', async () => {
      await withTempDirAsync('ashtide-rel-bench-out-safe-', async (rootDir) => {
        const existingDir = join(rootDir, 'existing-dir');
        mkdirSync(existingDir, { recursive: true });

        const targetDir = join(rootDir, 'junction-target');
        mkdirSync(targetDir, { recursive: true });
        const linkPath = join(rootDir, 'out-link');
        symlinkSync(targetDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

        expect(() => assertSafeOutputFilePath(existingDir)).toThrow(/Invalid --out path/i);
        expect(() => assertSafeOutputFilePath(linkPath)).toThrow(/Invalid --out path/i);
        expect(() => writeBenchJsonFileSafe(existingDir, { ok: true })).toThrow(/Invalid --out path/i);
        expect(() => writeBenchJsonFileSafe(linkPath, { ok: true })).toThrow(/Invalid --out path/i);

        // Finding #5: nested leaf under symlink/junction parent, regular-file parent, or trailing slash must fail fast
        const existingFile = join(rootDir, 'plain-file.txt');
        writeFileSync(existingFile, 'hello', 'utf8');
        expect(() => assertSafeOutputFilePath(join(linkPath, 'report.json'))).toThrow(
          /Invalid --out path/i,
        );
        expect(() => assertSafeOutputFilePath(join(existingFile, 'report.json'))).toThrow(
          /Invalid --out path/i,
        );
        expect(() => assertSafeOutputFilePath(`${existingDir}/`)).toThrow(/Invalid --out path/i);
        // [Audit R47 P1 & R49 P1/P2] Drive-relative paths, device/verbatim prefixes, NUL/control chars,
        // colons/NTFS ADS streams, and Windows reserved device names must fail fast with distinct reasons
        for (const [unsafePath, reasonPattern] of [
          ['C:bench.json', /drive-relative/i],
          ['D:sub\\bench.json', /drive-relative/i],
          ['\\\\?\\C:\\tmp\\bench.json', /device or verbatim/i],
          ['\\\\.\\pipe\\bench.json', /device or verbatim/i],
          ['//?/D:/bench.json', /device or verbatim/i],
          ['bench\0.json', /control characters/i],
          ['bench\n.json', /control characters/i],
          ['NUL', /reserved device/i],
          ['CON.json', /reserved device/i],
          ['CON .json', /reserved device/i],
          ['sub/LPT1.json', /reserved device/i],
          ['COM1/bench.json', /reserved device/i],
          ['COM0.json', /reserved device/i],
          ['sub/LPT0.json', /reserved device/i],
          ['NUL:', /colon|alternate data stream|reserved device/i],
          ['CON:bench.json', /colon|alternate data stream|reserved device/i],
          ['plain.txt:ads', /colon|alternate data stream/i],
          [join(linkPath, 'report.json:stream'), /colon|alternate data stream/i],
        ] as const) {
          expect(
            () => assertSafeOutputFilePath(unsafePath, rootDir),
            `expected reject for ${JSON.stringify(unsafePath)}`,
          ).toThrow(/Invalid --out path/i);
          expect(
            () => assertSafeOutputFilePath(unsafePath, rootDir),
            `expected reason ${reasonPattern} for ${JSON.stringify(unsafePath)}`,
          ).toThrow(reasonPattern);
        }
        expect(() => assertSafeOutputFilePath(join(rootDir, 'console.json'), rootDir)).not.toThrow();

        // [Audit R57 P2-1 + R193-3 P1] POSIX ambientBaseDir containing ':' or 'aux' must NOT break valid relative/in-base writes on non-Windows
        // (including genuine POSIX paths passed directly without host resolve() wrapping!),
        // while user-supplied colons/reserved devices are still blocked on all OSes and ambient hazards remain blocked on win32
        expect(assertSafeOutputFilePath('bench.json', '/builds/org:ashtide', 'linux')).toBe(
          '/builds/org:ashtide/bench.json',
        );
        expect(assertSafeOutputFilePath('bench.json', '/tmp/aux/ashtide', 'linux')).toBe(
          '/tmp/aux/ashtide/bench.json',
        );
        expect(
          assertSafeOutputFilePath('/builds/org:ashtide/report.json', '/builds/org:ashtide', 'linux'),
        ).toBe('/builds/org:ashtide/report.json');
        expect(() =>
          assertSafeOutputFilePath('plain.txt:ads', '/builds/org:ashtide', 'linux'),
        ).toThrow(/colon|alternate data stream/i);
        expect(() =>
          assertSafeOutputFilePath('sub/CON/../safe.json', '/tmp/aux/ashtide', 'linux'),
        ).toThrow(/reserved device/i);
        expect(() =>
          assertSafeOutputFilePath('../NUL', '/tmp/aux/ashtide', 'linux'),
        ).toThrow(/reserved device/i);
        // [Audit R62 + R191-2 + R193-3] Targeting ambientBaseDir itself fails as a directory, while targeting a strict ancestor containing ':' / reserved device fails with colon/reserved error
        expect(() =>
          assertSafeOutputFilePath('/builds/org:ashtide', '/builds/org:ashtide', 'linux'),
        ).toThrow(/path must refer to a file, not a directory/i);
        expect(() =>
          assertSafeOutputFilePath('/builds/org:ashtide', '/builds/org:ashtide/ashtide', 'linux'),
        ).toThrow(/colon|alternate data stream/i);
        expect(() =>
          assertSafeOutputFilePath('/tmp/aux', '/tmp/aux/ashtide', 'linux'),
        ).toThrow(/reserved device/i);
        expect(() =>
          assertSafeOutputFilePath('bench.json', '/builds/org:ashtide', 'win32'),
        ).toThrow(/colon|alternate data stream/i);
        expect(() =>
          assertSafeOutputFilePath('bench.json', '/tmp/aux/ashtide', 'win32'),
        ).toThrow(/reserved device/i);
        expect(() => writeBenchJsonFileSafe(join(linkPath, 'report.json'), { ok: true })).toThrow(
          /Invalid --out path/i,
        );
        expect(existsSync(join(targetDir, 'report.json'))).toBe(false);

        const nestedFile = join(rootDir, 'nested', 'report.json');
        expect(() => assertSafeOutputFilePath(nestedFile)).not.toThrow();
        writeBenchJsonFileSafe(nestedFile, { schemaVersion: 1, ok: true });
        expect(JSON.parse(readFileSync(nestedFile, 'utf8'))).toEqual({
          schemaVersion: 1,
          ok: true,
        });
        // Existing regular file is allowed to be overwritten
        expect(() => assertSafeOutputFilePath(nestedFile)).not.toThrow();
      });
    });

    it('[R175-3] validates ambientBaseDir and refuses poisoned TMPDIR/TEMP/TMP symlink bypasses', async () => {
      // ambientBaseDir validation when explicitly provided
      for (const [badBase, reasonPattern] of [
        ['', /non-empty/i],
        ['   ', /non-empty/i],
        ['/tmp/bad\0dir', /control characters/i],
        ['/tmp/bad\ndir', /control characters/i],
        ['/tmp/bad\rdir', /control characters/i],
        ['/tmp/bad\tdir', /control characters/i],
        ['/tmp/bad\x7fdir', /control characters/i],
        ['\\\\?\\C:\\tmp', /device or verbatim/i],
        ['\\\\.\\pipe\\base', /device or verbatim/i],
        ['//?/D:/tmp', /device or verbatim/i],
        ['C:rel\\base', /drive-relative/i],
        ['D:sub', /drive-relative/i],
      ] as const) {
        expect(
          () => assertSafeOutputFilePath('report.json', badBase),
          `expected reject for ambientBaseDir=${JSON.stringify(badBase)}`,
        ).toThrow(reasonPattern);
      }

      await withTempDirAsync('ashtide-rel-r175-3-bench-', async (sandbox) => {
        const repoDir = join(sandbox, 'repo');
        const outsideDir = join(sandbox, 'outside');
        mkdirSync(repoDir, { recursive: true });
        mkdirSync(outsideDir, { recursive: true });
        const linkPath = join(repoDir, 'link-out');
        symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

        // Workspace-local absolute TMPDIR/TEMP/TMP pointing at (or inside) a workspace symlink MUST NOT whitelist it
        const prevTemp = process.env.TEMP;
        const prevTmp = process.env.TMP;
        const prevTmpdir = process.env.TMPDIR;
        try {
          for (const poisonedTmp of [linkPath, join(linkPath, 'nested')]) {
            process.env.TEMP = poisonedTmp;
            process.env.TMP = poisonedTmp;
            process.env.TMPDIR = poisonedTmp;
            expect(
              () => assertSafeOutputFilePath('link-out/report.json', repoDir),
              `expected symlink rejection with TEMP=${poisonedTmp}`,
            ).toThrow(/Invalid --out path.*symbolic link/i);
            expect(
              () => writeBenchJsonFileSafe('link-out/report.json', { ok: true }, repoDir),
              `expected writeBenchJsonFileSafe rejection with TEMP=${poisonedTmp}`,
            ).toThrow(/Invalid --out path.*symbolic link/i);
          }
        } finally {
          if (prevTemp === undefined) delete process.env.TEMP;
          else process.env.TEMP = prevTemp;
          if (prevTmp === undefined) delete process.env.TMP;
          else process.env.TMP = prevTmp;
          if (prevTmpdir === undefined) delete process.env.TMPDIR;
          else process.env.TMPDIR = prevTmpdir;
        }
        expect(existsSync(join(outsideDir, 'report.json'))).toBe(false);

        // Relative TMPDIR/TEMP/TMP = 'link-out' in a child process with cwd=repoDir MUST NOT whitelist symlink
        const childEnv: NodeJS.ProcessEnv = {};
        for (const [k, v] of Object.entries(process.env)) {
          if (v === undefined) continue;
          const upper = k.toUpperCase();
          if (upper === 'TEMP' || upper === 'TMP' || upper === 'TMPDIR') continue;
          childEnv[k] = v;
        }
        childEnv.TEMP = 'link-out';
        childEnv.TMP = 'link-out';
        childEnv.TMPDIR = 'link-out';
        const benchModPath = resolve(process.cwd(), 'tools', 'release', 'bench-load.ts');
        const relTmpChild = spawnSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `import { pathToFileURL } from 'node:url';
             const mod = await import(pathToFileURL(process.argv[1]).href);
             mod.assertSafeOutputFilePath(process.argv[2]);`,
            benchModPath,
            'link-out/report.json',
          ],
          {
            cwd: repoDir,
            env: childEnv,
            encoding: 'utf8',
            stdio: 'pipe',
            windowsHide: true,
            timeout: 15_000,
          },
        );
        expect(relTmpChild.status).not.toBe(0);
        expect(relTmpChild.stderr).toMatch(/Invalid --out path.*symbolic link/i);
        expect(existsSync(join(outsideDir, 'report.json'))).toBe(false);

        // Positive regression guard: normal nested output path under repoDir succeeds
        const okPath = assertSafeOutputFilePath('nested/report.json', repoDir);
        expect(okPath).toBe(resolve(repoDir, 'nested', 'report.json'));
      });
    });
  });

  describe('runLoadBenchmark direct validation (P3 #2 & P3 #5)', () => {
    it('rejects blank/whitespace dirPath and zipPath, missing dirPath, and valid ZIP missing index.html', async () => {
      await withTempDirAsync('ashtide-rel-bench-direct-', async (rootDir) => {
        const missingChrome = join(rootDir, 'no-such-chrome-binary');

        await expect(
          runLoadBenchmark({ dirPath: '', chromePath: missingChrome }),
        ).rejects.toThrow(/Invalid dirPath/i);
        await expect(
          runLoadBenchmark({ dirPath: '   \t\n  ', chromePath: missingChrome }),
        ).rejects.toThrow(/Invalid dirPath/i);
        await expect(
          runLoadBenchmark({ zipPath: '', chromePath: missingChrome }),
        ).rejects.toThrow(/Invalid zipPath/i);
        await expect(
          runLoadBenchmark({ zipPath: '   \t  ', chromePath: missingChrome }),
        ).rejects.toThrow(/Invalid zipPath/i);

        await expect(
          runLoadBenchmark({
            dirPath: join(rootDir, 'missing-dist'),
            chromePath: missingChrome,
          }),
        ).rejects.toThrow(/Benchmark target directory not found/);

        const noIndexZipPath = join(rootDir, 'valid-no-index.zip');
        const zipBytes = createDeterministicZip([
          { path: 'README.txt', data: new TextEncoder().encode('no index here\n') },
        ]);
        writeFileSync(noIndexZipPath, zipBytes);

        await expect(
          runLoadBenchmark({
            zipPath: noIndexZipPath,
            chromePath: missingChrome,
          }),
        ).rejects.toThrow(/does not contain index\.html/);
      });
    });

    it('[QA-5] rejects ASCII control characters in runLoadBenchmark dirPath and zipPath before .trim() or filesystem access', async () => {
      const dummyMissingChrome = '__nonexistent_qa5_chrome__';
      for (const badDirPath of ['\ndist\r', 'dist\x00', '\tdist', 'dist\x7f']) {
        await expect(
          runLoadBenchmark({ dirPath: badDirPath, chromePath: dummyMissingChrome }),
          `expected Invalid dirPath for ${JSON.stringify(badDirPath)}`,
        ).rejects.toThrow(/Invalid dirPath.*control characters/i);
      }
      for (const badZipPath of ['\npkg.zip\r', 'pkg\x00.zip', '\tpkg.zip', 'pkg\x7f.zip']) {
        await expect(
          runLoadBenchmark({ zipPath: badZipPath, chromePath: dummyMissingChrome }),
          `expected Invalid zipPath for ${JSON.stringify(badZipPath)}`,
        ).rejects.toThrow(/Invalid zipPath.*control characters/i);
      }

      // Even when the trimmed target actually exists on disk, control characters MUST fail before touching the filesystem
      await withTempDirAsync('ashtide-qa5-bench-ctrl-', async (rootDir) => {
        const realDistDir = join(rootDir, 'dist');
        mkdirSync(realDistDir, { recursive: true });
        writeFileSync(join(realDistDir, 'index.html'), '<!doctype html><title>test</title>', 'utf8');

        const realZipPath = join(rootDir, 'pkg.zip');
        writeFileSync(
          realZipPath,
          createDeterministicZip([
            { path: 'index.html', data: new TextEncoder().encode('<!doctype html><title>test</title>') },
          ]),
        );

        const missingChrome = join(rootDir, 'no-such-chrome-binary');
        await expect(
          runLoadBenchmark({ dirPath: `\n${realDistDir}\r`, chromePath: missingChrome }),
        ).rejects.toThrow(/Invalid dirPath.*control characters/i);
        await expect(
          runLoadBenchmark({ zipPath: `\n${realZipPath}\r`, chromePath: missingChrome }),
        ).rejects.toThrow(/Invalid zipPath.*control characters/i);

        // Control chars / blank chromePath and control-char subpath must fail before ZIP extraction
        for (const badChrome of ['', '   ', '\t\n', `\n${missingChrome}\r`, '/bad\x00chrome']) {
          await expect(
            runLoadBenchmark({ zipPath: realZipPath, chromePath: badChrome }),
            `expected Invalid chromePath for ${JSON.stringify(badChrome)}`,
          ).rejects.toThrow(/Invalid chromePath/i);
        }
        for (const badSubpath of ['\n/ashtide-playtest/\r', '\t/play/', '/play\x00/']) {
          await expect(
            runLoadBenchmark({
              dirPath: realDistDir,
              subpath: badSubpath,
              chromePath: missingChrome,
            }),
          ).rejects.toThrow(/control characters/i);
        }
        await expect(
          runLoadBenchmark({
            dirPath: realDistDir,
            throttle: '\n4g\r' as '4g',
            chromePath: missingChrome,
          }),
        ).rejects.toThrow(/Invalid throttle.*control characters/i);
        await expect(
          runLoadBenchmark({
            dirPath: realDistDir,
            device: '\tmobile\n' as 'mobile',
            chromePath: missingChrome,
          }),
        ).rejects.toThrow(/Invalid device.*control characters/i);

        // [QA-1] Caller forwarding under POSIX/colon temp root (on Windows, mocked 'linux' + unrelated cwd drive exposes C:/D: drive colon deterministically)
        const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
        const origCwd = process.cwd;
        const origTmpDir = process.env.TMPDIR;
        let posixColonTmp: string | null = null;
        try {
          if (process.platform === 'win32') {
            const tmpDrive = resolve(tmpdir()).slice(0, 1).toUpperCase();
            const unrelatedDrive = tmpDrive === 'Z' ? 'Y' : 'Z';
            Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
            process.cwd = () => `${unrelatedDrive}:\\__ashtide_unrelated_cwd__`;
          } else {
            posixColonTmp = join(rootDir, 'job:123', 'aux');
            mkdirSync(posixColonTmp, { recursive: true });
            process.env.TMPDIR = posixColonTmp;
          }
          await expect(
            runLoadBenchmark({
              zipPath: realZipPath,
              // Under mocked 'linux' on Windows, pass rootDir so ambient C:\ prefix on realZipPath/missingChrome is stripped while process.cwd() stays on unrelatedDrive
              baseDir: rootDir,
              chromePath: missingChrome,
            }),
          ).rejects.toThrow(/Explicit Chrome executable not found/i);
        } finally {
          process.cwd = origCwd;
          if (origPlatformDesc !== undefined) {
            Object.defineProperty(process, 'platform', origPlatformDesc);
          }
          if (posixColonTmp !== null) {
            if (origTmpDir === undefined) delete process.env.TMPDIR;
            else process.env.TMPDIR = origTmpDir;
          }
        }

        // [QA-1] Relative TEMP/TMP/TMPDIR must NOT double-prefix extraction or leak temp directories (kept inside rootDir or gitignored .vite/)
        const rootRelFromCwd = relative(process.cwd(), rootDir);
        const useRootDirParent = !isAbsolute(rootRelFromCwd);
        const viteFallbackDir = join(process.cwd(), '.vite');
        const viteExistedBefore = existsSync(viteFallbackDir);
        const relTmpParent = useRootDirParent ? rootDir : viteFallbackDir;
        let absRelTmp = '';
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (!useRootDirParent) {
            mkdirSync(viteFallbackDir, { recursive: true });
          }
          try {
            absRelTmp = mkdtempSync(join(relTmpParent, 'qa1-bench-rel-'));
            break;
          } catch (err) {
            if (
              useRootDirParent ||
              attempt === 2 ||
              !(err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'ENOENT')
            ) {
              throw err;
            }
          }
        }
        const relTmp = relative(process.cwd(), absRelTmp);
        const savedEnv = {
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          TMPDIR: process.env.TMPDIR,
        };
        try {
          expect(isAbsolute(relTmp)).toBe(false);
          process.env.TEMP = relTmp;
          process.env.TMP = relTmp;
          process.env.TMPDIR = relTmp;
          await expect(
            runLoadBenchmark({ zipPath: realZipPath, chromePath: missingChrome }),
          ).rejects.toThrow(/Explicit Chrome executable not found/i);
          expect(readdirSync(absRelTmp)).toEqual([]);
        } finally {
          for (const [k, v] of Object.entries(savedEnv)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
          }
          rmSync(absRelTmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
          if (!useRootDirParent && !viteExistedBefore) {
            try {
              rmdirSync(viteFallbackDir);
            } catch {
              // Atomic empty-dir check: ignore ENOTEMPTY/ENOENT/EBUSY under parallel workers
            }
          }
        }
      });
    });
  });

  describe('runBenchCli', () => {
    it('prints usage and returns exit code 0 for --help and -h', async () => {
      const stdoutLines: string[] = [];
      const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => {
        stdoutLines.push(args.map((a) => String(a)).join(' '));
      });
      try {
        expect(await runBenchCli(['--help'])).toBe(0);
        expect(await runBenchCli(['-h'])).toBe(0);
        expect(stdoutLines).toHaveLength(2);
        expect(stdoutLines[0]).toContain('--throttle=none|4g|fast3g');
        expect(stdoutLines[1]).toContain('--renderer=auto|canvas');
      } finally {
        logSpy.mockRestore();
      }
    });

    it('emits valid structured JSON on stdout and returns exit code 1 for missing --dir, empty --dir, invalid CLI args, and --out with --json', async () => {
      await withTempDirAsync('ashtide-rel-bench-cli-', async (rootDir) => {
        const emptyDir = join(rootDir, 'empty-dist');
        mkdirSync(emptyDir, { recursive: true });

        const stdoutLines: string[] = [];
        const stderrLines: string[] = [];
        const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => {
          stdoutLines.push(args.map((a) => String(a)).join(' '));
        });
        const errSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
          stderrLines.push(args.map((a) => String(a)).join(' '));
        });

        try {
          // 1. Missing --dir with --json & --out
          const outFile = join(rootDir, 'reports', 'missing-dir-report.json');
          const missingCode = await runBenchCli(
            ['--dir=does-not-exist', '--json', `--out=${outFile}`],
            rootDir,
          );
          expect(missingCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const missingParsed = JSON.parse(stdoutLines[0]!) as {
            schemaVersion: number;
            ok: boolean;
            errors: string[];
          };
          expect(missingParsed.schemaVersion).toBe(1);
          expect(missingParsed.ok).toBe(false);
          expect(missingParsed.errors).toHaveLength(1);
          expect(missingParsed.errors[0]).toContain('Benchmark target directory not found');
          expect(existsSync(outFile)).toBe(true);
          expect(JSON.parse(readFileSync(outFile, 'utf8'))).toMatchObject({
            ok: false,
            errors: [expect.stringContaining('Benchmark target directory not found')],
          });

          // 2. Existing --dir without index.html with --json
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const noIndexCode = await runBenchCli(['--dir=empty-dist', '--json'], rootDir);
          expect(noIndexCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const noIndexParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(noIndexParsed.ok).toBe(false);
          expect(noIndexParsed.errors[0]).toContain('index.html');

          // 3. Invalid CLI flag combined with --json must still emit structured JSON on stdout
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const badFlagCode = await runBenchCli(['--runs=999', '--json'], rootDir);
          expect(badFlagCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const badFlagParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(badFlagParsed.ok).toBe(false);
          expect(badFlagParsed.errors[0]).toContain('Invalid --runs');

          // 4. Non-JSON mode reports errors to stderr (not stdout) and returns 1
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const plainFailCode = await runBenchCli(['--dir=does-not-exist'], rootDir);
          expect(plainFailCode).toBe(1);
          expect(stdoutLines).toHaveLength(0);
          expect(stderrLines).toHaveLength(1);
          expect(stderrLines[0]).toContain('FAIL');
          expect(stderrLines[0]).toContain('Benchmark target directory not found');
        } finally {
          logSpy.mockRestore();
          errSpy.mockRestore();
        }
      });
    });

    it('emits valid structured JSON on stdout and returns exit code 1 for corrupt --zip and missing --zip=latest', async () => {
      await withTempDirAsync('ashtide-rel-bench-zip-', async (rootDir) => {
        const corruptZipPath = join(rootDir, 'corrupt-playable.zip');
        writeFileSync(corruptZipPath, new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff]));

        const stdoutLines: string[] = [];
        const stderrLines: string[] = [];
        const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => {
          stdoutLines.push(args.map((a) => String(a)).join(' '));
        });
        const errSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
          stderrLines.push(args.map((a) => String(a)).join(' '));
        });

        try {
          const corruptCode = await runBenchCli(
            [`--zip=${corruptZipPath}`, '--json'],
            rootDir,
          );
          expect(corruptCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const corruptParsed = JSON.parse(stdoutLines[0]!) as {
            schemaVersion: number;
            ok: boolean;
            errors: string[];
          };
          expect(corruptParsed.schemaVersion).toBe(1);
          expect(corruptParsed.ok).toBe(false);
          expect(corruptParsed.errors).toHaveLength(1);
          expect(corruptParsed.errors[0]).toMatch(/Invalid ZIP archive/i);

          stdoutLines.length = 0;
          stderrLines.length = 0;
          const latestMissingCode = await runBenchCli(['--zip=latest', '--json'], rootDir);
          expect(latestMissingCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const latestParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(latestParsed.ok).toBe(false);
          expect(latestParsed.errors[0]).toContain('No playable .zip archive found');
        } finally {
          logSpy.mockRestore();
          errSpy.mockRestore();
        }
      });
    });

    it('fails fast with structured --json output and zero console.error when --out points to an existing directory or junction/symlink (P2 #6)', async () => {
      await withTempDirAsync('ashtide-rel-bench-out-cli-', async (rootDir) => {
        const existingOutDir = join(rootDir, 'existing-out-dir');
        mkdirSync(existingOutDir, { recursive: true });

        const targetDir = join(rootDir, 'real-target-dir');
        mkdirSync(targetDir, { recursive: true });
        const linkOutPath = join(rootDir, 'link-out');
        symlinkSync(targetDir, linkOutPath, process.platform === 'win32' ? 'junction' : 'dir');

        const stdoutLines: string[] = [];
        const stderrLines: string[] = [];
        const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => {
          stdoutLines.push(args.map((a) => String(a)).join(' '));
        });
        const errSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
          stderrLines.push(args.map((a) => String(a)).join(' '));
        });

        try {
          // Even with missing --dir, --out validation MUST fail fast BEFORE runLoadBenchmark
          const dirOutCode = await runBenchCli(
            ['--dir=does-not-exist', '--json', `--out=${existingOutDir}`],
            rootDir,
          );
          expect(dirOutCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const dirOutParsed = JSON.parse(stdoutLines[0]!) as {
            schemaVersion: number;
            ok: boolean;
            errors: string[];
          };
          expect(dirOutParsed.schemaVersion).toBe(1);
          expect(dirOutParsed.ok).toBe(false);
          expect(dirOutParsed.errors).toHaveLength(1);
          expect(dirOutParsed.errors[0]).toMatch(/Invalid --out path/i);
          expect(dirOutParsed.errors[0]).toMatch(/directory/i);

          // Windows junction / POSIX dir symlink MUST also fail fast with structured JSON
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const linkOutCode = await runBenchCli(
            ['--dir=does-not-exist', '--json', `--out=${linkOutPath}`],
            rootDir,
          );
          expect(linkOutCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const linkOutParsed = JSON.parse(stdoutLines[0]!) as {
            schemaVersion: number;
            ok: boolean;
            errors: string[];
          };
          expect(linkOutParsed.schemaVersion).toBe(1);
          expect(linkOutParsed.ok).toBe(false);
          expect(linkOutParsed.errors).toHaveLength(1);
          expect(linkOutParsed.errors[0]).toMatch(/Invalid --out path/i);
          expect(linkOutParsed.errors[0]).toMatch(/symbolic link|directory|non-regular/i);

          // Raw trailing slash --out=nonexistent-dir/ must fail fast without creating directory
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const trailingSlashCode = await runBenchCli(
            ['--dir=does-not-exist', '--json', '--out=nonexistent-dir/'],
            rootDir,
          );
          expect(trailingSlashCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          expect(existsSync(join(rootDir, 'nonexistent-dir'))).toBe(false);
          const trailingParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(trailingParsed.ok).toBe(false);
          expect(trailingParsed.errors[0]).toMatch(/Invalid --out path/i);

          // Regular file as parent --out=plain-file.txt/report.json must fail fast on Windows & POSIX
          const plainFile = join(rootDir, 'plain-file.txt');
          writeFileSync(plainFile, 'data', 'utf8');
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const fileParentCode = await runBenchCli(
            ['--dir=does-not-exist', '--json', '--out=plain-file.txt/report.json'],
            rootDir,
          );
          expect(fileParentCode).toBe(1);
          expect(stdoutLines).toHaveLength(1);
          expect(stderrLines).toHaveLength(0);
          const fileParentParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(fileParentParsed.ok).toBe(false);
          expect(fileParentParsed.errors[0]).toMatch(/Invalid --out path/i);
          expect(fileParentParsed.errors[0]).toMatch(/not a directory/i);

          // [Audit 7f2402d5 P1/P2/P3] Trailing "."/"..", bare/drive-relative dots, filesystem root,
          // and parent junction traversal MUST fail fast in runBenchCli WITHOUT clobbering existing files!
          for (const badOut of [
            'nonexistent-dir/.',
            'plain-file.txt/.',
            'plain-file.txt/sub/..',
            ...(process.platform === 'win32' ? ['Q:', 'Q:.', 'Q:..', 'C:\\'] : ['/']),
          ]) {
            stdoutLines.length = 0;
            stderrLines.length = 0;
            const badCode = await runBenchCli(
              ['--dir=does-not-exist', '--json', `--out=${badOut}`],
              rootDir,
            );
            expect(badCode).toBe(1);
            expect(stdoutLines).toHaveLength(1);
            expect(stderrLines).toHaveLength(0);
            const badParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
            expect(badParsed.ok).toBe(false);
            expect(badParsed.errors[0]).toMatch(/Invalid --out path/i);
          }
          expect(existsSync(join(rootDir, 'nonexistent-dir'))).toBe(false);
          expect(readFileSync(plainFile, 'utf8')).toBe('data');

          // Parent junction traversal via runBenchCli (both nonexistent target and existing outside file)
          const outsideBenchExisting = join(targetDir, 'existing.json');
          writeFileSync(outsideBenchExisting, '{"keep":true}', 'utf8');
          for (const juncOut of [
            `${linkOutPath}/new-report.json`,
            `${linkOutPath}/existing.json`,
          ]) {
            stdoutLines.length = 0;
            stderrLines.length = 0;
            const juncCode = await runBenchCli(
              ['--dir=does-not-exist', '--json', `--out=${juncOut}`],
              rootDir,
            );
            expect(juncCode).toBe(1);
            expect(stdoutLines).toHaveLength(1);
            const juncParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
            expect(juncParsed.ok).toBe(false);
            expect(juncParsed.errors[0]).toMatch(/Invalid --out path/i);
          }
          expect(existsSync(join(targetDir, 'new-report.json'))).toBe(false);
          expect(readFileSync(outsideBenchExisting, 'utf8')).toBe('{"keep":true}');

          // Finding #6: relative --chrome-path must resolve against projectRoot (not process.cwd())
          const distFixture = join(rootDir, 'dist-fixture');
          mkdirSync(distFixture, { recursive: true });
          writeFileSync(join(distFixture, 'index.html'), '<!doctype html><html></html>', 'utf8');
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const relChromeCode = await runBenchCli(
            ['--dir=dist-fixture', '--chrome-path=./bin/missing-chrome', '--json'],
            rootDir,
          );
          expect(relChromeCode).toBe(1);
          const relChromeParsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(relChromeParsed.ok).toBe(false);
          expect(relChromeParsed.errors[0]).toContain(join(rootDir, 'bin', 'missing-chrome'));
        } finally {
          logSpy.mockRestore();
          errSpy.mockRestore();
        }
      });
    });
  });

  describe('BenchNetworkTracker redirect accounting & post-canvas control flow (Finding #4)', () => {
    it('preserves HTTP redirect hops and transfer bytes when CDP reuses requestId', () => {
      const tracker = new BenchNetworkTracker();
      const failed: string[] = [];

      // Initial request to /ashtide-playtest -> 301 redirect to /ashtide-playtest/
      tracker.onRequestWillBeSent({
        requestId: 'req-1',
        type: 'Document',
        request: { url: 'http://127.0.0.1:16819/ashtide-playtest' },
      });
      tracker.onRequestWillBeSent({
        requestId: 'req-1',
        type: 'Document',
        request: { url: 'http://127.0.0.1:16819/ashtide-playtest/' },
        redirectResponse: {
          url: 'http://127.0.0.1:16819/ashtide-playtest',
          status: 301,
          mimeType: 'text/plain',
          encodedDataLength: 180,
        },
      });
      tracker.onResponseReceived(
        {
          requestId: 'req-1',
          type: 'Document',
          response: {
            url: 'http://127.0.0.1:16819/ashtide-playtest/',
            status: 200,
            mimeType: 'text/html',
            encodedDataLength: 240,
          },
        },
        failed,
      );
      tracker.onLoadingFinished({ requestId: 'req-1', encodedDataLength: 3_200 });

      // Script chunk request
      tracker.onRequestWillBeSent({
        requestId: 'req-2',
        type: 'Script',
        request: { url: 'http://127.0.0.1:16819/ashtide-playtest/assets/index.js' },
      });
      tracker.onResponseReceived(
        {
          requestId: 'req-2',
          type: 'Script',
          response: {
            url: 'http://127.0.0.1:16819/ashtide-playtest/assets/index.js',
            status: 200,
            mimeType: 'application/javascript',
            encodedDataLength: 500,
          },
        },
        failed,
      );
      tracker.onLoadingFinished({ requestId: 'req-2', encodedDataLength: 140_000 });

      expect(failed).toEqual([]);
      expect(tracker.getTotals()).toEqual({
        requestCount: 3, // 301 redirect hop + 200 document + 200 script
        jsRequestCount: 1,
        transferBytes: 143_380, // 180 + 3200 + 140000
      });

      // [R2-3] redirectResponse: null on both fresh and existing requestId must NOT throw TypeError
      const nullTracker = new BenchNetworkTracker();
      expect(() =>
        nullTracker.onRequestWillBeSent({
          requestId: 'r-null',
          type: 'Script',
          request: { url: 'http://127.0.0.1:16819/a.js' },
          redirectResponse: null,
        }),
      ).not.toThrow();
      expect(() =>
        nullTracker.onRequestWillBeSent({
          requestId: 'r-null',
          type: 'Script',
          request: { url: 'http://127.0.0.1:16819/a.js' },
          redirectResponse: null,
        }),
      ).not.toThrow();
      expect(nullTracker.getTotals()).toEqual({
        requestCount: 1,
        jsRequestCount: 1,
        transferBytes: 0,
      });
    });

    it('skips settle/sleep/final-metrics on canvas timeout, closed CDP socket, or expired deadline and reserves final-metrics budget', () => {
      // Closed CDP socket -> must NOT run settle or FINAL_METRICS_EXPRESSION
      expect(
        decideBenchPostCanvasStep({ canvasReady: true, cdpClosed: true, remainingBudgetMs: 5_000 }),
      ).toEqual({
        runSettleLoop: false,
        runPostLoadSleep: false,
        evaluateFinalMetrics: false,
        finalMetricsTimeoutMs: 0,
        abortReason: 'CDP WebSocket closed before final metrics collection',
      });

      // Canvas never mounted -> skip settle loop & post-load sleep, no extra abortReason duplicate
      expect(
        decideBenchPostCanvasStep({ canvasReady: false, cdpClosed: false, remainingBudgetMs: 5_000 }),
      ).toEqual({
        runSettleLoop: false,
        runPostLoadSleep: false,
        evaluateFinalMetrics: false,
        finalMetricsTimeoutMs: 0,
        abortReason: null,
      });

      // [R2-2] Tight remaining budget (<= FINAL_METRICS_RESERVE_MS) skips settle & post-load sleep so FINAL_METRICS_EXPRESSION is never starved
      expect(
        decideBenchPostCanvasStep({
          canvasReady: true,
          cdpClosed: false,
          remainingBudgetMs: Math.min(200, FINAL_METRICS_RESERVE_MS),
        }),
      ).toEqual({
        runSettleLoop: false,
        runPostLoadSleep: false,
        evaluateFinalMetrics: true,
        finalMetricsTimeoutMs: Math.min(200, FINAL_METRICS_RESERVE_MS),
        abortReason: null,
      });

      // Expired deadline (<= 0) -> zero overrun (must NOT inflate to 250ms)
      expect(
        decideBenchPostCanvasStep({ canvasReady: true, cdpClosed: false, remainingBudgetMs: 0 }),
      ).toEqual({
        runSettleLoop: false,
        runPostLoadSleep: false,
        evaluateFinalMetrics: false,
        finalMetricsTimeoutMs: 0,
        abortReason: 'benchmark deadline expired before final metrics collection',
      });
      expect(
        decideBenchPostCanvasStep({ canvasReady: true, cdpClosed: false, remainingBudgetMs: -250 }),
      ).toEqual({
        runSettleLoop: false,
        runPostLoadSleep: false,
        evaluateFinalMetrics: false,
        finalMetricsTimeoutMs: 0,
        abortReason: 'benchmark deadline expired before final metrics collection',
      });

      // Healthy remaining budget -> runs settle, sleep, and caps finalMetricsTimeoutMs at 10s
      expect(
        decideBenchPostCanvasStep({ canvasReady: true, cdpClosed: false, remainingBudgetMs: 25_000 }),
      ).toEqual({
        runSettleLoop: true,
        runPostLoadSleep: true,
        evaluateFinalMetrics: true,
        finalMetricsTimeoutMs: 10_000,
        abortReason: null,
      });
    });
  });

  describe('--device=desktop|mobile & WebGL cold-boot shader/program telemetry', () => {
    it('resolves desktop and mobile device presets with strict validation', () => {
      const desktop = getDevicePreset('  DESKTOP ');
      expect(desktop).toEqual({
        name: 'desktop',
        label: 'Desktop 1280x720@1x',
        width: BENCH_VIEWPORT_WIDTH,
        height: BENCH_VIEWPORT_HEIGHT,
        deviceScaleFactor: 1,
        mobile: false,
        userAgent: null,
        platform: null,
      });

      const mobile = getDevicePreset('\tMoBiLe\n');
      expect(mobile).toEqual({
        name: 'mobile',
        label: 'Android Pixel 7 390x844@3x',
        width: BENCH_MOBILE_VIEWPORT_WIDTH,
        height: BENCH_MOBILE_VIEWPORT_HEIGHT,
        deviceScaleFactor: BENCH_MOBILE_DEVICE_SCALE_FACTOR,
        mobile: true,
        userAgent: BENCH_MOBILE_USER_AGENT,
        platform: 'Linux armv81',
      });

      expect(() => getDevicePreset('')).toThrow(/Invalid --device/);
      expect(() => getDevicePreset('ipad')).toThrow(/Invalid --device/);
    });

    it('summarizes and formats WebGL cold-boot shader/program counts and mobile device metadata cleanly', () => {
      const mobileRuns: BenchRunResult[] = [
        makeRunResult({ runIndex: 1, webglShaders: 2, webglPrograms: 1, canvasWidth: 1170, canvasHeight: 2080 }),
        makeRunResult({ runIndex: 2, ok: false, webglShaders: 8, webglPrograms: 4, errors: ['run #2: failed'] }),
        makeRunResult({ runIndex: 3, webglShaders: 2, webglPrograms: 1, canvasWidth: 1170, canvasHeight: 2080 }),
      ];
      const summary = summarizeBenchRuns(mobileRuns);
      expect(summary.webglShaders).toEqual({ count: 2, median: 2, min: 2, max: 2, mean: 2 });
      expect(summary.webglPrograms).toEqual({ count: 2, median: 1, min: 1, max: 1, mean: 1 });

      const report: BenchLoadReport = {
        schemaVersion: 1,
        ok: true,
        timestampIso: '2026-12-14T00:00:00.000Z',
        sourceKind: 'dir',
        sourcePath: 'dist',
        route: 'subpath',
        subpath: '/ashtide-playtest/',
        url: 'http://127.0.0.1:16819/ashtide-playtest/?seed=20261207',
        throttle: getThrottlePreset('4g'),
        renderer: 'auto',
        compression: 'br',
        device: getDevicePreset('mobile'),
        maxWebglPrograms: 1,
        viewport: { width: BENCH_MOBILE_VIEWPORT_WIDTH, height: BENCH_MOBILE_VIEWPORT_HEIGHT },
        chromeExecutable: 'chrome',
        runs: [mobileRuns[0]!],
        summary: summarizeBenchRuns([mobileRuns[0]!]),
        errors: [],
      };
      const formatted = formatBenchReport(report);
      expect(formatted).toContain('Viewport: 390x844 | Device: Android Pixel 7 390x844@3x [mobile]');
      expect(formatted).toContain('WebGL Shaders (boot)');
      expect(formatted).toContain('WebGL Programs (boot)');
      expect(formatted).toContain('(cap <= 1)');
    });

    it('instruments WebGLRenderingContext & WebGL2RenderingContext idempotently without polluting window keys', () => {
      class FakeGL1 {
        createShader(type: number) {
          return { kind: 's1', type };
        }
        createProgram() {
          return { kind: 'p1' };
        }
      }
      class FakeGL2 {
        createShader(type: number) {
          return { kind: 's2', type };
        }
        createProgram() {
          return { kind: 'p2' };
        }
      }
      const win: Record<string, unknown> = {
        WebGLRenderingContext: FakeGL1,
        WebGL2RenderingContext: FakeGL2,
      };
      const ctx = createContext({ window: win, Object });
      // Running twice MUST stay idempotent (no double counting!)
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, ctx);
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, ctx);
      expect(Object.keys(win)).not.toContain('__ASHTIDE_BENCH_GL__');

      const gl1 = new FakeGL1();
      const gl2 = new FakeGL2();
      expect(gl1.createShader(35633)).toEqual({ kind: 's1', type: 35633 });
      expect(gl1.createShader(35632)).toEqual({ kind: 's1', type: 35632 });
      expect(gl1.createProgram()).toEqual({ kind: 'p1' });
      expect(gl2.createShader(35633)).toEqual({ kind: 's2', type: 35633 });
      expect(gl2.createProgram()).toEqual({ kind: 'p2' });
      expect(win['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 3, programs: 2, ready: true });
      const desc = Object.getOwnPropertyDescriptor(win, '__ASHTIDE_BENCH_GL__');
      expect(desc?.configurable).toBe(false);
      expect(desc?.writable).toBe(false);
      expect(desc?.enumerable).toBe(false);
    });

    it('ignores null/undefined/thrown WebGL allocations, handles extends/super inheritance, frozen prototypes, and canvas-only globals', () => {
      // 1) Subclass inheritance (both inherited & overridden + super + internal shader call + null/throw)
      class BaseGL {
        createShader(type: number) {
          if (type === 0) return null;
          if (type === -1) throw new TypeError('Illegal invocation');
          return { kind: 'shader', type };
        }
        createProgram() {
          return { kind: 'base-program' };
        }
      }
      class SubGL extends BaseGL {
        override createProgram() {
          // Calling createShader inside createProgram must still count the shader,
          // while calling super.createProgram() must NOT double-count programs!
          this.createShader(35633);
          return super.createProgram();
        }
      }
      class NullGL {
        createShader() {
          return null;
        }
        createProgram() {
          return null;
        }
      }
      const win1: Record<string, unknown> = {
        WebGLRenderingContext: BaseGL,
        WebGL2RenderingContext: SubGL,
      };
      const ctx1 = createContext({ window: win1, Object });
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, ctx1);
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, ctx1);

      const base = new BaseGL();
      const sub = new SubGL();
      expect(base.createShader(0)).toBeNull();
      expect(() => base.createShader(-1)).toThrow(/Illegal invocation/);
      expect(base.createShader(35632)).toEqual({ kind: 'shader', type: 35632 });
      expect(sub.createProgram()).toEqual({ kind: 'base-program' });
      // 1 direct base shader + 1 shader created inside sub.createProgram = 2 shaders; 1 program (not 2!)
      expect(win1['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 2, programs: 1, ready: true });

      // 2) Lost-context null returns must stay 0
      const winNull: Record<string, unknown> = { WebGLRenderingContext: NullGL };
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, createContext({ window: winNull, Object }));
      const lost = new NullGL();
      expect(lost.createShader()).toBeNull();
      expect(lost.createProgram()).toBeNull();
      expect(winNull['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 0, programs: 0, ready: true });

      // 3) Frozen/non-writable prototype must mark ready=false (fail-closed)
      class FrozenGL {
        createShader() {
          return { s: 1 };
        }
        createProgram() {
          return { p: 1 };
        }
      }
      Object.freeze(FrozenGL.prototype);
      const winFrozen: Record<string, unknown> = { WebGL2RenderingContext: FrozenGL };
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, createContext({ window: winFrozen, Object }));
      expect(winFrozen['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 0, programs: 0, ready: false });

      // 4) Canvas-only environment (no WebGL globals) must stay ready=true with 0/0
      const winCanvas: Record<string, unknown> = {};
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, createContext({ window: winCanvas, Object }));
      expect(winCanvas['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 0, programs: 0, ready: true });

      // 5) [Audit R143 #4] Malformed / missing / non-function / throwing WebGL prototype properties MUST mark ready=false (fail-closed)
      const MissingProtoGL = function () {};
      MissingProtoGL.prototype = null as unknown as object;
      const winMissingProto: Record<string, unknown> = { WebGLRenderingContext: MissingProtoGL };
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, createContext({ window: winMissingProto, Object }));
      expect(winMissingProto['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 0, programs: 0, ready: false });

      class IncompleteGL {
        createShader() {
          return { s: 1 };
        }
        // missing createProgram
      }
      const winIncomplete: Record<string, unknown> = { WebGLRenderingContext: IncompleteGL };
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, createContext({ window: winIncomplete, Object }));
      expect(winIncomplete['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 0, programs: 0, ready: false });

      class NonFnGL {
        createShader = 'not-a-fn';
        createProgram() {
          return { p: 1 };
        }
      }
      (NonFnGL.prototype as unknown as Record<string, unknown>)['createShader'] = 123;
      const winNonFn: Record<string, unknown> = { WebGLRenderingContext: NonFnGL };
      runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, createContext({ window: winNonFn, Object }));
      expect(winNonFn['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 0, programs: 0, ready: false });

      const ThrowingGetterGL = function () {};
      Object.defineProperty(ThrowingGetterGL.prototype, 'createShader', {
        get() {
          throw new TypeError('Illegal invocation');
        },
        configurable: true,
      });
      (ThrowingGetterGL.prototype as Record<string, unknown>)['createProgram'] = () => ({ p: 1 });
      const winThrowGetter: Record<string, unknown> = { WebGLRenderingContext: ThrowingGetterGL };
      expect(() =>
        runInContext(WEBGL_TELEMETRY_PRELOAD_SCRIPT, createContext({ window: winThrowGetter, Object })),
      ).not.toThrow();
      expect(winThrowGetter['__ASHTIDE_BENCH_GL__']).toEqual({ shaders: 0, programs: 0, ready: false });
    });

    it('evaluates FINAL_METRICS_EXPRESSION fail-closed (null instead of 0 when telemetry is missing, unready, or corrupted)', () => {
      const evalFinal = (glStats: unknown) => {
        const win: Record<string, unknown> = {
          getComputedStyle: () => ({ display: 'none', visibility: 'hidden', opacity: '0', pointerEvents: 'none' }),
        };
        if (glStats !== undefined) {
          win['__ASHTIDE_BENCH_GL__'] = glStats;
        }
        const ctx = createContext({
          window: win,
          document: {
            querySelector: () => null,
            getElementById: () => null,
          },
          performance: {
            getEntriesByType: () => [],
          },
          Number,
          Math,
          URL,
          Boolean,
        });
        return runInContext(FINAL_METRICS_EXPRESSION, ctx) as {
          readonly webglShaders: number | null;
          readonly webglPrograms: number | null;
        };
      };

      expect(evalFinal(undefined)).toMatchObject({ webglShaders: null, webglPrograms: null });
      expect(evalFinal({})).toMatchObject({ webglShaders: null, webglPrograms: null });
      expect(evalFinal({ shaders: 0, programs: 0, ready: false })).toMatchObject({
        webglShaders: null,
        webglPrograms: null,
      });
      expect(evalFinal({ shaders: Number.NaN, programs: -1, ready: true })).toMatchObject({
        webglShaders: null,
        webglPrograms: null,
      });
      expect(evalFinal({ shaders: 0, programs: 0, ready: true })).toMatchObject({
        webglShaders: 0,
        webglPrograms: 0,
      });
      expect(evalFinal({ shaders: 2, programs: 1, ready: true })).toMatchObject({
        webglShaders: 2,
        webglPrograms: 1,
      });
    });

    it('enforces --max-webgl-programs fail-closed via evaluateWebglProgramBudget', () => {
      expect(
        evaluateWebglProgramBudget({
          runIndex: 1,
          maxWebglPrograms: undefined,
          webglPrograms: undefined,
          webglShaders: undefined,
        }),
      ).toBeNull();
      expect(
        evaluateWebglProgramBudget({
          runIndex: 1,
          maxWebglPrograms: 0,
          webglPrograms: 0,
          webglShaders: 0,
          renderer: 'canvas',
          rendererKind: 'canvas',
        }),
      ).toBeNull();
      expect(
        evaluateWebglProgramBudget({
          runIndex: 1,
          maxWebglPrograms: 1,
          webglPrograms: 0,
          webglShaders: 0,
          renderer: 'canvas',
          rendererKind: 'canvas',
        }),
      ).toBeNull();
      expect(
        evaluateWebglProgramBudget({
          runIndex: 1,
          maxWebglPrograms: 1,
          webglPrograms: 1,
          webglShaders: 2,
          renderer: 'auto',
          rendererKind: 'webgl',
        }),
      ).toBeNull();
      // [Audit R143 #1] Fail-closed when maxWebglPrograms >= 1 and auto mode falls back to Canvas2D (0 programs)
      expect(
        evaluateWebglProgramBudget({
          runIndex: 1,
          maxWebglPrograms: 1,
          webglPrograms: 0,
          webglShaders: 0,
        }),
      ).toContain('expected >= 1 WebGL program');
      expect(
        evaluateWebglProgramBudget({
          runIndex: 1,
          maxWebglPrograms: 1,
          webglPrograms: 0,
          webglShaders: 0,
          renderer: 'auto',
          rendererKind: 'canvas',
        }),
      ).toContain('expected WebGL renderer');
      expect(
        evaluateWebglProgramBudget({
          runIndex: 2,
          maxWebglPrograms: 1,
          webglPrograms: 2,
          webglShaders: 4,
        }),
      ).toContain('run #2: WebGL program count 2 exceeded --max-webgl-programs=1 (shaders=4)');
      expect(
        evaluateWebglProgramBudget({
          runIndex: 3,
          maxWebglPrograms: 1,
          webglPrograms: undefined,
          webglShaders: undefined,
        }),
      ).toContain('run #3: WebGL telemetry unavailable; cannot enforce --max-webgl-programs=1');
      expect(
        evaluateWebglProgramBudget({
          runIndex: 4,
          maxWebglPrograms: 0,
          webglPrograms: Number.NaN,
          webglShaders: undefined,
        }),
      ).toContain('run #4: WebGL telemetry unavailable; cannot enforce --max-webgl-programs=0');

      for (const badCap of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        expect(() =>
          evaluateWebglProgramBudget({
            runIndex: 5,
            maxWebglPrograms: badCap,
            webglPrograms: 3,
            webglShaders: 6,
          }),
        ).toThrow(/Invalid maxWebglPrograms/i);
      }
    });

    it('preserves 0 counts and omits missing telemetry across mixed runs, and renders N/A + cap row when maxWebglPrograms is set', () => {
      const mixedRuns: BenchRunResult[] = [
        makeRunResult({ runIndex: 1, webglShaders: 0, webglPrograms: 0 }),
        makeRunResult({ runIndex: 2 }), // missing telemetry
      ];
      const summary = summarizeBenchRuns(mixedRuns);
      expect(summary.webglShaders).toEqual({ count: 1, median: 0, min: 0, max: 0, mean: 0 });
      expect(summary.webglPrograms).toEqual({ count: 1, median: 0, min: 0, max: 0, mean: 0 });

      const missingReport: BenchLoadReport = {
        schemaVersion: 1,
        ok: false,
        timestampIso: '2026-12-14T00:00:00.000Z',
        sourceKind: 'dir',
        sourcePath: 'dist',
        route: 'root',
        subpath: '/ashtide-playtest/',
        url: 'http://127.0.0.1:16819/?seed=20261207',
        throttle: getThrottlePreset('4g'),
        renderer: 'auto',
        compression: 'br',
        device: getDevicePreset('mobile'),
        maxWebglPrograms: 1,
        viewport: { width: BENCH_MOBILE_VIEWPORT_WIDTH, height: BENCH_MOBILE_VIEWPORT_HEIGHT },
        chromeExecutable: 'chrome',
        runs: [],
        summary: summarizeBenchRuns([]),
        errors: ['run #1: WebGL telemetry unavailable; cannot enforce --max-webgl-programs=1'],
      };
      const formattedMissing = formatBenchReport(missingReport);
      expect(formattedMissing).toContain('WebGL Programs (boot)');
      expect(formattedMissing).toContain('N/A');
      expect(formattedMissing).toContain('(cap <= 1)');
    });

    it('rejects malformed --device and --max-webgl-programs CLI flags and documents them in usage help', () => {
      const invalidFlagVectors: readonly (readonly string[])[] = [
        ['--device'],
        ['--device='],
        ['--device', '--json'],
        ['--device=tablet'],
        ['--max-webgl-programs'],
        ['--max-webgl-programs='],
        ['--max-webgl-programs=   '],
        ['--max-webgl-programs', '--json'],
        ['--max-webgl-programs=1e2'],
        ['--max-webgl-programs=+1'],
        ['--max-webgl-programs=NaN'],
        ['--max-webgl-programs=9007199254740992'],
        ['--max-webgl-programs', '-1'],
      ];
      for (const argv of invalidFlagVectors) {
        expect(() => parseBenchCliArgs(argv)).toThrow();
      }

      const usage = formatBenchCliUsage();
      expect(usage).toContain('--device=desktop|mobile');
      expect(usage).toContain('--max-webgl-programs=<N>');
    });

    it('rejects invalid device or maxWebglPrograms options in runLoadBenchmark before launching Chrome', async () => {
      await expect(
        runLoadBenchmark({ dirPath: 'dist', device: 'smartwatch' as never }),
      ).rejects.toThrow(/Invalid --device/);
      await expect(
        runLoadBenchmark({ dirPath: 'dist', maxWebglPrograms: -1 }),
      ).rejects.toThrow(/Invalid maxWebglPrograms/);
      await expect(
        runLoadBenchmark({ dirPath: 'dist', maxWebglPrograms: 1.5 }),
      ).rejects.toThrow(/Invalid maxWebglPrograms/);
      await expect(
        runLoadBenchmark({ dirPath: 'dist', maxWebglPrograms: Number.NaN }),
      ).rejects.toThrow(/Invalid maxWebglPrograms/);
      await expect(
        runLoadBenchmark({ dirPath: 'dist', maxWebglPrograms: Number.MAX_SAFE_INTEGER + 1 }),
      ).rejects.toThrow(/Invalid maxWebglPrograms/);
    });
  });

  describe('[R162 B-4 & B-6b] renderer consistency, unknown-renderer fail-closed, WebGL-subset stats & CLI control-char guard', () => {
    it('computes webglShaders/webglPrograms from WebGL runs only in mixed samples while preserving pure-canvas zero summaries', () => {
      const mixedWebglAndCanvas: BenchRunResult[] = [
        makeRunResult({ runIndex: 1, rendererKind: 'webgl', webglShaders: 2, webglPrograms: 1 }),
        makeRunResult({ runIndex: 2, rendererKind: 'canvas', webglShaders: 0, webglPrograms: 0 }),
        makeRunResult({ runIndex: 3, rendererKind: 'canvas', webglShaders: 0, webglPrograms: 0 }),
        makeRunResult({ runIndex: 4, rendererKind: 'canvas', webglShaders: 0, webglPrograms: 0 }),
        makeRunResult({ runIndex: 5, rendererKind: 'webgl', webglShaders: 2, webglPrograms: 1 }),
      ];
      const mixedSummary = summarizeBenchRuns(mixedWebglAndCanvas);
      expect(mixedSummary.rendererKinds).toEqual(['webgl', 'canvas']);
      expect(mixedSummary.webglShaders).toEqual({ count: 2, median: 2, min: 2, max: 2, mean: 2 });
      expect(mixedSummary.webglPrograms).toEqual({ count: 2, median: 1, min: 1, max: 1, mean: 1 });

      // WebGL run missing telemetry + Canvas2D 0/0 must NOT report Canvas2D zeros as WebGL stats
      const webglMissingTelemetry: BenchRunResult[] = [
        makeRunResult({ runIndex: 1, rendererKind: 'webgl' }),
        makeRunResult({ runIndex: 2, rendererKind: 'canvas', webglShaders: 0, webglPrograms: 0 }),
      ];
      const missingGlSummary = summarizeBenchRuns(webglMissingTelemetry);
      expect(missingGlSummary.webglShaders).toBeUndefined();
      expect(missingGlSummary.webglPrograms).toBeUndefined();

      // Pure Canvas2D samples (--renderer=canvas or all-canvas host) continue summarizing 0s as before
      const pureCanvasRuns: BenchRunResult[] = [
        makeRunResult({ runIndex: 1, rendererKind: 'canvas', webglShaders: 0, webglPrograms: 0 }),
        makeRunResult({ runIndex: 2, rendererKind: 'canvas', webglShaders: 0, webglPrograms: 0 }),
      ];
      const pureCanvasSummary = summarizeBenchRuns(pureCanvasRuns);
      expect(pureCanvasSummary.rendererKinds).toEqual(['canvas']);
      expect(pureCanvasSummary.webglShaders).toEqual({ count: 2, median: 0, min: 0, max: 0, mean: 0 });
      expect(pureCanvasSummary.webglPrograms).toEqual({ count: 2, median: 0, min: 0, max: 0, mean: 0 });
    });

    it('fails closed on unknown renderer in both auto and canvas modes via evaluateBenchRunRenderer', () => {
      const autoUnknown = evaluateBenchRunRenderer({
        runIndex: 1,
        renderer: 'auto',
        rendererKind: 'unknown',
      });
      expect(autoUnknown).not.toBeNull();
      expect(autoUnknown).toContain('run #1');
      expect(autoUnknown).toContain('unknown');

      const canvasUnknown = evaluateBenchRunRenderer({
        runIndex: 2,
        renderer: 'canvas',
        rendererKind: 'unknown',
      });
      expect(canvasUnknown).toBe(
        'run #2: expected Canvas2D fallback renderer ("canvas"), got "unknown"',
      );

      const canvasWebgl = evaluateBenchRunRenderer({
        runIndex: 3,
        renderer: 'canvas',
        rendererKind: 'webgl',
      });
      expect(canvasWebgl).toBe(
        'run #3: expected Canvas2D fallback renderer ("canvas"), got "webgl"',
      );

      expect(
        evaluateBenchRunRenderer({ runIndex: 1, renderer: 'auto', rendererKind: 'webgl' }),
      ).toBeNull();
      expect(
        evaluateBenchRunRenderer({ runIndex: 2, renderer: 'auto', rendererKind: 'canvas' }),
      ).toBeNull();
      expect(
        evaluateBenchRunRenderer({ runIndex: 3, renderer: 'canvas', rendererKind: 'canvas' }),
      ).toBeNull();
    });

    it('fails closed on mixed WebGL/Canvas2D runs in --renderer=auto and passes homogeneous runs via evaluateAutoRendererConsistency', () => {
      const mixedPassed = evaluateAutoRendererConsistency('auto', [
        makeRunResult({ runIndex: 1, ok: true, rendererKind: 'webgl' }),
        makeRunResult({ runIndex: 2, ok: true, rendererKind: 'canvas' }),
        makeRunResult({ runIndex: 3, ok: true, rendererKind: 'webgl' }),
      ]);
      expect(mixedPassed).not.toBeNull();
      expect(mixedPassed).toMatch(/mixed WebGL.*Canvas2D/i);
      expect(mixedPassed).toContain('#1, #3');
      expect(mixedPassed).toContain('#2');

      // Mixed detected renderers even when one run failed still flags inconsistency
      const mixedWithFail = evaluateAutoRendererConsistency('auto', [
        makeRunResult({ runIndex: 1, ok: true, rendererKind: 'webgl' }),
        makeRunResult({ runIndex: 2, ok: false, rendererKind: 'canvas', errors: ['run #2: console err'] }),
      ]);
      expect(mixedWithFail).not.toBeNull();
      expect(mixedWithFail).toMatch(/mixed WebGL.*Canvas2D/i);

      // Homogeneous WebGL, homogeneous Canvas2D, single-renderer + failed unknown, empty, and canvas mode pass
      expect(
        evaluateAutoRendererConsistency('auto', [
          makeRunResult({ runIndex: 1, ok: true, rendererKind: 'webgl' }),
          makeRunResult({ runIndex: 2, ok: true, rendererKind: 'webgl' }),
        ]),
      ).toBeNull();
      expect(
        evaluateAutoRendererConsistency('auto', [
          makeRunResult({ runIndex: 1, ok: true, rendererKind: 'canvas' }),
          makeRunResult({ runIndex: 2, ok: true, rendererKind: 'canvas' }),
        ]),
      ).toBeNull();
      expect(
        evaluateAutoRendererConsistency('auto', [
          makeRunResult({ runIndex: 1, ok: true, rendererKind: 'webgl' }),
          makeRunResult({ runIndex: 2, ok: false, rendererKind: 'unknown', errors: ['run #2: timeout'] }),
        ]),
      ).toBeNull();
      expect(evaluateAutoRendererConsistency('auto', [])).toBeNull();
      expect(
        evaluateAutoRendererConsistency('canvas', [
          makeRunResult({ runIndex: 1, ok: false, rendererKind: 'webgl' }),
          makeRunResult({ runIndex: 2, ok: true, rendererKind: 'canvas' }),
        ]),
      ).toBeNull();
    });

    it('rejects ASCII control characters in parseBenchCliArgs before .trim() while preserving regular space trimming', () => {
      for (const badArgv of [
        ['--dir=\ndist\r'],
        ['--dir', '\tfoo\n'],
        ['--zip=\nrelease/pkg.zip\r'],
        ['--out', '\treport.json\n'],
        ['--runs=\n3\r'],
        ['--port', '16819\n'],
        ['--subpath=\t/play/\n'],
        ['--throttle=\n4g\r'],
        ['--renderer=\ncanvas\r'],
        ['--compression=\tbr\n'],
        ['--device=\nmobile\r'],
        ['--max-webgl-programs=\n1\r'],
        ['--chrome-path', '/usr/bin/chrome\x00'],
        ['--dir=dist\x7f'],
      ]) {
        expect(
          () => parseBenchCliArgs(badArgv),
          `expected control-char reject for ${JSON.stringify(badArgv)}`,
        ).toThrow(/control character/i);
      }
      expect(parseBenchCliArgs(['--dir= dist ', '--out', ' out/report.json '])).toMatchObject({
        dirPath: 'dist',
        outPath: 'out/report.json',
      });
    });

    it('[R191-4] parseBenchCliArgs, runLoadBenchmark & runBenchCli enforce full path-safety parity across dirPath, zipPath, chromePath, baseDir & projectRoot', async () => {
      // 1. parseBenchCliArgs rejects device-prefix & drive-relative paths on --dir, --zip, and --chrome-path
      for (const badSyntaxPath of ['\\\\?\\C:\\tmp', '\\\\.\\pipe\\x', 'C:rel']) {
        expect(
          () => parseBenchCliArgs([`--dir=${badSyntaxPath}`]),
          `parseBenchCliArgs should reject --dir=${badSyntaxPath}`,
        ).toThrow(/Invalid dirPath/i);
        expect(
          () => parseBenchCliArgs(['--dir', badSyntaxPath]),
          `parseBenchCliArgs should reject --dir ${badSyntaxPath}`,
        ).toThrow(/Invalid dirPath/i);
        expect(
          () => parseBenchCliArgs([`--zip=${badSyntaxPath}`]),
          `parseBenchCliArgs should reject --zip=${badSyntaxPath}`,
        ).toThrow(/Invalid zipPath/i);
        expect(
          () => parseBenchCliArgs(['--zip', badSyntaxPath]),
          `parseBenchCliArgs should reject --zip ${badSyntaxPath}`,
        ).toThrow(/Invalid zipPath/i);
        expect(
          () => parseBenchCliArgs([`--chrome-path=${badSyntaxPath}`]),
          `parseBenchCliArgs should reject --chrome-path=${badSyntaxPath}`,
        ).toThrow(/Invalid chromePath/i);
        expect(
          () => parseBenchCliArgs(['--chrome-path', badSyntaxPath]),
          `parseBenchCliArgs should reject --chrome-path ${badSyntaxPath}`,
        ).toThrow(/Invalid chromePath/i);
      }
      // parseBenchCliArgs rejects ADS & reserved device segments on --chrome-path via validateChromePath
      for (const badChromePath of ['pkg.zip::$DATA', 'CON', 'COM\u00b9']) {
        expect(
          () => parseBenchCliArgs([`--chrome-path=${badChromePath}`]),
          `parseBenchCliArgs should reject --chrome-path=${badChromePath}`,
        ).toThrow(/Invalid chromePath/i);
      }
      // Missing value errors preserved and --zip=latest still parses cleanly
      expect(() => parseBenchCliArgs(['--dir='])).toThrow(/Missing value for flag --dir/i);
      expect(() => parseBenchCliArgs(['--zip='])).toThrow(/Missing value for flag --zip/i);
      expect(() => parseBenchCliArgs(['--chrome-path='])).toThrow(
        /Missing value for flag --chrome-path/i,
      );
      expect(parseBenchCliArgs(['--zip=latest'])).toMatchObject({ zipPath: 'latest' });
      expect(parseBenchCliArgs(['--zip', 'latest']).dirPath).toBeUndefined();

      // 2. runLoadBenchmark rejects all unsafe vectors across dirPath, zipPath, chromePath & baseDir
      const unsafePathVectors: readonly unknown[] = [
        null as unknown as string,
        '',
        '   ',
        '\\\\?\\C:\\tmp',
        '\\\\.\\pipe\\x',
        'C:rel',
        'pkg.zip::$DATA',
        'CON',
        'COM\u00b9',
      ];
      for (const badPath of unsafePathVectors) {
        await expect(
          runLoadBenchmark({ dirPath: badPath as string }),
          `runLoadBenchmark should reject dirPath=${JSON.stringify(badPath)}`,
        ).rejects.toThrow(/Invalid dirPath/i);
        await expect(
          runLoadBenchmark({ zipPath: badPath as string }),
          `runLoadBenchmark should reject zipPath=${JSON.stringify(badPath)}`,
        ).rejects.toThrow(/Invalid zipPath/i);
        await expect(
          runLoadBenchmark({ dirPath: 'dist', chromePath: badPath as string }),
          `runLoadBenchmark should reject chromePath=${JSON.stringify(badPath)}`,
        ).rejects.toThrow(/Invalid chromePath/i);
      }

      const unsafeBaseVectors: readonly unknown[] = [
        null as unknown as string,
        '',
        '   ',
        '\\\\?\\C:\\tmp',
        '\\\\.\\pipe\\x',
        'C:rel',
        ...(process.platform === 'win32' ? ['pkg.zip::$DATA', 'CON', 'COM\u00b9'] : []),
      ];
      for (const badBase of unsafeBaseVectors) {
        await expect(
          runLoadBenchmark({
            dirPath: 'dist',
            baseDir: badBase as string,
          }),
          `runLoadBenchmark should reject baseDir=${JSON.stringify(badBase)}`,
        ).rejects.toThrow(/Invalid baseDir/i);
      }

      // POSIX colon baseDir forwarding in runLoadBenchmark & runBenchCli passes path-safety validation (reaches missing-dir error)
      const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
      try {
        const colonBase = resolve('/builds/org:ashtide');
        await expect(
          runLoadBenchmark({
            dirPath: colonBase,
            baseDir: colonBase,
            chromePath: resolve(colonBase, 'bin/chromium'),
          }),
        ).rejects.toThrow(/Benchmark target directory not found/i);

        // [R191-R5-1/2] normKey & resolution in assertSafeOutputFilePath honor explicit platform='win32' even on non-win32 host
        expect(() =>
          assertSafeOutputFilePath('C:\\repo\\ASHTIDE', 'C:\\repo\\ashtide', 'win32'),
        ).toThrow(/path must refer to a file, not a directory/i);
        // [R211-1 & R211-4] Positive cross-OS win32 output path under mocked Linux must succeed without host FS probe
        expect(
          assertSafeOutputFilePath('C:\\repo\\ashtide\\bench.json', 'C:\\repo\\ashtide', 'win32'),
        ).toBe('C:\\repo\\ashtide\\bench.json');

        // [R191-R5-3] runBenchCli forwards projectRoot into parseBenchCliArgs so POSIX colon workspaces accept in-workspace --chrome-path
        const benchLogs: string[] = [];
        const benchSpy = vi.spyOn(console, 'log').mockImplementation((...a) => {
          benchLogs.push(a.map(String).join(' '));
        });
        try {
          benchLogs.length = 0;
          const okCode = await runBenchCli(
            ['--dir=dist', `--chrome-path=${resolve(colonBase, 'bin/chromium')}`, '--json'],
            colonBase,
          );
          expect(okCode).toBe(1);
          const okPayload = JSON.parse(benchLogs[0]!) as { ok: boolean; errors: string[] };
          expect(okPayload.errors[0]).toMatch(/Benchmark target directory not found/i);

          benchLogs.length = 0;
          const badCode = await runBenchCli(
            ['--dir=dist', `--chrome-path=${resolve(colonBase, 'CON')}`, '--json'],
            colonBase,
          );
          expect(badCode).toBe(1);
          const badPayload = JSON.parse(benchLogs[0]!) as { ok: boolean; errors: string[] };
          expect(badPayload.errors[0]).toMatch(/Invalid chromePath/i);
        } finally {
          benchSpy.mockRestore();
        }
      } finally {
        if (origPlatformDesc !== undefined) {
          Object.defineProperty(process, 'platform', origPlatformDesc);
        }
      }

      // 3. runBenchCli validates projectRoot via assertSafeBaseDir inside try/catch (exit 1 + structured JSON)
      //    and rejects unsafe --dir, --zip & --chrome-path cleanly in --json mode
      const stdoutLines: string[] = [];
      const stderrLines: string[] = [];
      const logSpy = vi.spyOn(console, 'log').mockImplementation((...args) => {
        stdoutLines.push(args.map((a) => String(a)).join(' '));
      });
      const errSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
        stderrLines.push(args.map((a) => String(a)).join(' '));
      });
      try {
        for (const badRoot of unsafeBaseVectors) {
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const jsonCode = await runBenchCli(['--dir=dist', '--json'], badRoot as string);
          expect(
            jsonCode,
            `runBenchCli --json should return 1 for projectRoot=${JSON.stringify(badRoot)}`,
          ).toBe(1);
          expect(stderrLines).toHaveLength(0);
          expect(stdoutLines).toHaveLength(1);
          const parsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(parsed.ok).toBe(false);
          expect(parsed.errors[0]).toMatch(/Invalid baseDir/i);

          stdoutLines.length = 0;
          stderrLines.length = 0;
          const plainCode = await runBenchCli(['--dir=dist'], badRoot as string);
          expect(plainCode).toBe(1);
          expect(stdoutLines).toHaveLength(0);
          expect(stderrLines).toHaveLength(1);
          expect(stderrLines[0]).toMatch(/Invalid baseDir/i);
        }

        for (const [flag, pattern] of [
          ['--dir=\\\\?\\C:\\tmp', /Invalid dirPath/i],
          ['--dir=\\\\.\\pipe\\x', /Invalid dirPath/i],
          ['--dir=C:rel', /Invalid dirPath/i],
          ['--dir=pkg.zip::$DATA', /Invalid dirPath/i],
          ['--dir=CON', /Invalid dirPath/i],
          ['--dir=COM\u00b9', /Invalid dirPath/i],
          ['--zip=\\\\?\\C:\\tmp', /Invalid zipPath/i],
          ['--zip=\\\\.\\pipe\\x', /Invalid zipPath/i],
          ['--zip=C:rel', /Invalid zipPath/i],
          ['--zip=pkg.zip::$DATA', /Invalid zipPath/i],
          ['--zip=CON', /Invalid zipPath/i],
          ['--zip=COM\u00b9', /Invalid zipPath/i],
          ['--chrome-path=\\\\?\\C:\\tmp', /Invalid chromePath/i],
          ['--chrome-path=\\\\.\\pipe\\x', /Invalid chromePath/i],
          ['--chrome-path=C:rel', /Invalid chromePath/i],
          ['--chrome-path=pkg.zip::$DATA', /Invalid chromePath/i],
          ['--chrome-path=CON', /Invalid chromePath/i],
          ['--chrome-path=COM\u00b9', /Invalid chromePath/i],
        ] as const) {
          stdoutLines.length = 0;
          stderrLines.length = 0;
          const code = await runBenchCli([flag, '--json']);
          expect(code, `runBenchCli([${flag}, '--json']) should return 1`).toBe(1);
          expect(stderrLines).toHaveLength(0);
          expect(stdoutLines).toHaveLength(1);
          const parsed = JSON.parse(stdoutLines[0]!) as { ok: boolean; errors: string[] };
          expect(parsed.ok).toBe(false);
          expect(parsed.errors[0]).toMatch(pattern);
        }
      } finally {
        logSpy.mockRestore();
        errSpy.mockRestore();
      }
    });
  });

  it('[R211-1, R211-2 & R211-4] assertSafeOutputFilePath skips host FS on foreign platform and runLoadBenchmark refuses symlinked dirs, ZIPs, and index.html', async () => {
    // 1. [R211-1] Positive foreign-platform POSIX path containing ':' AND a POSIX path overlapping a real host file
    //    on Windows host MUST succeed purely via POSIX lexical semantics without touching the host FS
    expect(
      assertSafeOutputFilePath('/builds/org:ashtide/bench.json', '/builds/org:ashtide', 'linux'),
    ).toBe('/builds/org:ashtide/bench.json');
    if (process.platform === 'win32') {
      const posixLikeRepo = `/${process.cwd().replace(/^[A-Za-z]:[\\/]+/, '').replace(/\\/g, '/')}`;
      expect(
        assertSafeOutputFilePath(`${posixLikeRepo}/package.json/bench.json`, posixLikeRepo, 'linux'),
      ).toBe(`${posixLikeRepo}/package.json/bench.json`);
    }

    await withTempDirAsync('ashtide-r211-2-bench-symlink-', async (tmpDir) => {
      const realDir = join(tmpDir, 'real-dist');
      mkdirSync(realDir, { recursive: true });
      const realIndex = join(realDir, 'index.html');
      writeFileSync(realIndex, '<!doctype html><html><body>ok</body></html>', 'utf8');

      // 2. [R211-2] Symlinked/junctioned benchmark target directory MUST be refused immediately
      const linkDir = join(tmpDir, 'linked-dist');
      symlinkSync(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
      await expect(
        runLoadBenchmark({ dirPath: linkDir, runs: 1 }),
      ).rejects.toThrow(/symbolic link/i);

      // 3. [R211-2] Symlinked index.html and symlinked ZIP MUST be refused immediately (when OS permits file symlinks)
      const dirWithLinkIndex = join(tmpDir, 'dir-link-index');
      mkdirSync(dirWithLinkIndex, { recursive: true });
      let createdIndexLink = false;
      try {
        symlinkSync(realIndex, join(dirWithLinkIndex, 'index.html'), 'file');
        createdIndexLink = true;
      } catch {
        createdIndexLink = false;
      }
      if (createdIndexLink) {
        await expect(
          runLoadBenchmark({ dirPath: dirWithLinkIndex, runs: 1 }),
        ).rejects.toThrow(/symbolic link/i);
      }

      const realZip = join(tmpDir, 'real-playable.zip');
      writeFileSync(realZip, new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]));
      const linkZip = join(tmpDir, 'link-playable.zip');
      let createdZipLink = false;
      try {
        symlinkSync(realZip, linkZip, 'file');
        createdZipLink = true;
      } catch {
        createdZipLink = false;
      }
      if (createdZipLink) {
        await expect(
          runLoadBenchmark({ zipPath: linkZip, runs: 1 }),
        ).rejects.toThrow(/symbolic link/i);
      }
    });

    // 4. [R221-3 P1] Omitted ambientBaseDir with POSIX absolute target on foreign platform must not inherit Windows drive letter
    expect(assertSafeOutputFilePath('/tmp/bench.json', undefined, 'linux')).toBe('/tmp/bench.json');
    expect(assertSafeOutputFilePath('//tmp/bench.json', undefined, 'linux')).toBe('/tmp/bench.json');
    expect(() => assertSafeOutputFilePath('/tmp/bad:ads.json', undefined, 'linux')).toThrow(
      /colons/i,
    );
    expect(() => assertSafeOutputFilePath('/tmp/CON.json', undefined, 'linux')).toThrow(
      /reserved device/i,
    );
    if (process.platform === 'win32') {
      expect(() =>
        assertSafeOutputFilePath(join(process.cwd(), 'out.json'), undefined, 'linux'),
      ).toThrow(/colons/i);
    }
  });
});
