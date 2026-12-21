/// <reference path="./node-env.d.ts" />
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBotPolicyRuntime } from './bot-policy.ts';
import { buildBrowserHarnessScript } from './browser-harness.ts';
import { CdpClient, waitForPageTarget } from './cdp.ts';
import { buildPlaytestMetaStoragePayload, isSupportedPlaytestTurret } from './meta-seed.ts';
import {
  DEFAULT_PLAYTEST_PORT,
  DEFAULT_TMP_ROOT,
  ensureViteServer,
  launchHeadlessChrome,
  resolveChromePath,
  type HeadlessChromeHandle,
  type ViteServerHandle,
} from './process-manager.ts';
import {
  compareDeterminism,
  computeHeapSummary,
  computePercentiles,
  evaluateDifficultyGate,
  isUint32Seed,
  isValidTimerResolutionMs,
  roundMetric,
  validateCoreSingleRunProvenance,
  validateOutcomeHpBounds,
  validateSimActiveCombatFrameWorkMs,
  validateThrottleAndRedlineConsistency,
} from './stats.ts';
import type { TurretId } from '../../src/data/types.ts';
import type {
  BotPolicyName,
  CdpHeapTimelineSample,
  ChromeFramePace,
  DeterminismMismatch,
  DeterminismVerificationReport,
  HarnessResultPayload,
  PercentileStats,
  PhaserBuildMode,
  PlaytestConsoleError,
  PlaytestMode,
  PlaytestRunOptions,
  PlaytestRunReport,
  PlaytestScreenshotRecord,
  TidePerfSlice,
} from './types.ts';

export const DEFAULT_NORMAL_MAX_FRAMES = 60_000;
export const DEFAULT_STRESS_MAX_FRAMES = 1_000;
export const DEFAULT_NORMAL_WARMUP_FRAMES = 0;
export const DEFAULT_STRESS_WARMUP_FRAMES = 120;
export const DEFAULT_RUN_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_BOOT_TIMEOUT_MS = 30_000;
export const DEFAULT_BOOT_PROBE_TIMEOUT_MS = 3_000;
const MAX_SAFE_TIMEOUT_MS = 2_147_483_647;

function sanitizeRunTimeoutMs(ms: unknown, fallbackMs: number): number {
  const safeFallback =
    typeof fallbackMs === 'number' && Number.isFinite(fallbackMs) && fallbackMs > 0
      ? Math.min(MAX_SAFE_TIMEOUT_MS, Math.max(1, Math.trunc(fallbackMs)))
      : 1;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
    return safeFallback;
  }
  return Math.min(MAX_SAFE_TIMEOUT_MS, Math.max(1, Math.trunc(ms)));
}

interface BridgeBootedMessage {
  readonly type: 'booted';
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
}

interface BridgeScreenshotMessage {
  readonly type: 'screenshot';
  readonly key: string;
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: string;
}

interface BridgeWarmupCompleteMessage {
  readonly type: 'warmup-complete';
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: string;
}

interface BridgeSteadyBaselineMessage {
  readonly type: 'steady-baseline';
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: string;
}

interface BridgeEndPhaseEnterMessage {
  readonly type: 'end-phase-enter';
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: string;
}

interface BridgeDoneMessage {
  readonly type: 'done';
  readonly outcome: string;
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly phase: string;
}

interface BridgeProgressMessage {
  readonly type: 'progress';
  readonly frame: number;
  readonly tick: number;
  readonly tide: number;
  readonly kills: number;
  readonly phase: string;
}

type BridgeMessage =
  | BridgeBootedMessage
  | BridgeScreenshotMessage
  | BridgeWarmupCompleteMessage
  | BridgeSteadyBaselineMessage
  | BridgeEndPhaseEnterMessage
  | BridgeDoneMessage
  | BridgeProgressMessage;

interface CdpMetricEntry {
  readonly name?: string;
  readonly value?: number;
}

interface RuntimeExceptionDetails {
  readonly text?: string;
  readonly url?: string;
  readonly lineNumber?: number;
  readonly columnNumber?: number;
  readonly exception?: {
    readonly description?: string;
    readonly value?: unknown;
  };
  readonly stackTrace?: {
    readonly callFrames?: ReadonlyArray<{
      readonly functionName?: string;
      readonly url?: string;
      readonly lineNumber?: number;
      readonly columnNumber?: number;
    }>;
  };
}

interface RuntimeRemoteArg {
  readonly value?: unknown;
  readonly description?: string;
  readonly type?: string;
}

export function computeHitstopFrozenFrameRatio(
  hitstopFrozenFrames: number,
  combatFrames: number,
): number {
  if (!Number.isFinite(hitstopFrozenFrames) || !Number.isFinite(combatFrames) || combatFrames <= 0) {
    return 0;
  }
  return roundMetric(Math.max(0, hitstopFrozenFrames) / combatFrames, 4);
}

/**
 * [R40-7] Computes combat effective FPS from matched inter-frame combat rAF intervals
 * (`1000 / combatRafStats.avg`) so segment-start / post-screenshot resume frames never
 * inflate 60Hz vsync FPS; falls back to `combatFrames * 1000 / combatWallDurationMs`
 * only when `combatRafStats.count === 0`.
 */
export function computeCombatEffectiveFps(
  combatRafStats: Pick<PercentileStats, 'count' | 'avg'>,
  combatFrames: number,
  measuredFrames: number,
  combatWallDurationMs: number,
): number {
  if (
    Number.isFinite(combatRafStats.count) &&
    combatRafStats.count > 0 &&
    Number.isFinite(combatRafStats.avg) &&
    combatRafStats.avg > 0
  ) {
    return roundMetric(1000 / combatRafStats.avg, 2);
  }
  if (Number.isFinite(combatWallDurationMs) && combatWallDurationMs > 0) {
    return roundMetric(
      ((combatFrames > 0 ? combatFrames : measuredFrames) * 1000) / combatWallDurationMs,
      2,
    );
  }
  return 0;
}

export function getProjectRoot(): string {
  const currentFile = fileURLToPath(import.meta.url);
  return resolve(dirname(currentFile), '..', '..');
}

export function buildPlaytestUrl(
  baseUrl: string,
  mode: PlaytestMode,
  seed: number,
  noHitstop: boolean,
  startTide: number | null = null,
): string {
  const params = new URLSearchParams();
  if (mode === 'stress') {
    params.set('stress', '200');
    if (noHitstop) {
      params.set('nohitstop', '1');
    }
  }
  params.set('seed', String(seed >>> 0));
  if (
    mode === 'normal' &&
    typeof startTide === 'number' &&
    Number.isInteger(startTide) &&
    startTide >= 2 &&
    startTide <= 20
  ) {
    params.set('tide', String(startTide));
  }
  return `${baseUrl}/?${params.toString()}`;
}

export interface GitProvenanceMetadata {
  readonly gitCommit: string | null;
  readonly gitDirty: boolean | null;
  readonly gameTreeHash: string | null;
  readonly gameDirty: boolean | null;
  readonly qaHarnessTreeHash: string | null;
  readonly qaHarnessDirty: boolean | null;
}

export function buildSanitizedGitEnv(
  sourceEnv: Readonly<Record<string, string | undefined>> = process.env,
): NodeJS.ProcessEnv {
  // [R26-2.1][R74-3][R75-3] Strip all ambient GIT_* env vars case-insensitively so running inside
  // git hooks, custom git configs, or Windows mixed-case environments never redirects or spoofs
  // provenance probes, and pin GIT_OPTIONAL_LOCKS=0 / GIT_TERMINAL_PROMPT=0 to stay non-blocking.
  const cleanEnv: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined || key.toUpperCase().startsWith('GIT_')) {
      continue;
    }
    cleanEnv[key] = value;
  }
  cleanEnv['GIT_OPTIONAL_LOCKS'] = '0';
  cleanEnv['GIT_TERMINAL_PROMPT'] = '0';
  return cleanEnv;
}

function runGitCapture(
  projectRoot: string,
  args: readonly string[],
  preserveLeadingWhitespace = false,
): string | null {
  try {
    const cleanEnv = buildSanitizedGitEnv(process.env);
    const res = spawnSync('git', args, {
      cwd: projectRoot,
      env: cleanEnv,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5_000,
    });
    if (res.status === 0 && typeof res.stdout === 'string') {
      return preserveLeadingWhitespace ? res.stdout.trimEnd() : res.stdout.trim();
    }
  } catch {
    // Ignore git subprocess errors
  }
  return null;
}

/**
 * [C3-1 / R38-4 / R38-6 / R49-7 / R70-1] Separates game-code provenance (`gameTreeHash` / `gameDirty`) from QA harness
 * provenance (`qaHarnessTreeHash` / `qaHarnessDirty`) in 4 git spawns (down from 9) so QA-only commits
 * never make identical `src/` builds appear to be different game commits, `tsconfig.json` and `tools/release/`
 * Phaser Slim runtime changes are tracked as game provenance, non-ASCII paths are unquoted via
 * `-c core.quotepath=false`, and missing `src/` yields null.
 */
export function readGitMetadata(projectRoot: string): GitProvenanceMetadata {
  const rev = runGitCapture(projectRoot, ['rev-parse', '--short', 'HEAD']);
  const gitCommit = rev !== null && rev.length > 0 ? rev : null;

  const gameLsTreeRaw = runGitCapture(projectRoot, [
    '-c',
    'core.quotepath=false',
    'ls-tree',
    'HEAD',
    '--',
    'src',
    'index.html',
    'package.json',
    'package-lock.json',
    'vite.config.ts',
    'tsconfig.json',
    'tools/release',
  ]);
  const gameEntries = new Map<string, { readonly type: string; readonly sha: string }>();
  if (gameLsTreeRaw !== null && gameLsTreeRaw.length > 0) {
    for (const line of gameLsTreeRaw.split(/\r?\n/)) {
      const m = /^\d+\s+(blob|tree)\s+([0-9a-f]{40})\t(.+)$/i.exec(line);
      if (m && m[1] && m[2] && m[3]) {
        const rawName = m[3].trim();
        const unquotedName =
          rawName.startsWith('"') && rawName.endsWith('"') ? rawName.slice(1, -1) : rawName;
        gameEntries.set(unquotedName, { type: m[1].toLowerCase(), sha: m[2] });
      }
    }
  }
  const srcEntry = gameEntries.get('src');
  let gameTreeHash: string | null = null;
  if (srcEntry && srcEntry.type === 'tree') {
    const gameHashParts: string[] = [srcEntry.sha.slice(0, 12)];
    for (const blobPath of [
      'index.html',
      'package.json',
      'package-lock.json',
      'vite.config.ts',
      'tsconfig.json',
    ]) {
      const entry = gameEntries.get(blobPath);
      if (entry && entry.type === 'blob') {
        gameHashParts.push(entry.sha.slice(0, 8));
      }
    }
    const releaseEntry = gameEntries.get('tools/release');
    if (releaseEntry && releaseEntry.type === 'tree') {
      gameHashParts.push(releaseEntry.sha.slice(0, 8));
    }
    gameTreeHash = gameHashParts.join('-');
  }

  // [R34-3D / R49-7] Exclude curated docs screenshots under tools/playtest/screens from QA harness provenance
  // (using -c core.quotepath=false + unquoted tab path check so non-ASCII filenames never escape exclusion)
  // so refreshing PNG captures never invalidates --compare-pair or flips qaHarnessDirty.
  const qaLsTreeRaw = runGitCapture(projectRoot, [
    '-c',
    'core.quotepath=false',
    'ls-tree',
    '-r',
    'HEAD',
    '--',
    'tools/playtest',
  ]);
  const qaLsTreeFiltered =
    qaLsTreeRaw !== null
      ? qaLsTreeRaw
          .split(/\r?\n/)
          .filter((line) => {
            if (line.length === 0) {
              return false;
            }
            const tabIdx = line.indexOf('\t');
            if (tabIdx < 0) {
              return true;
            }
            const rawPath = line.slice(tabIdx + 1);
            const unquoted =
              rawPath.startsWith('"') && rawPath.endsWith('"') ? rawPath.slice(1, -1) : rawPath;
            const normalized = unquoted.replace(/\\/g, '/');
            return (
              normalized !== 'tools/playtest/screens' &&
              !normalized.startsWith('tools/playtest/screens/')
            );
          })
          .join('\n')
      : '';
  const qaHarnessTreeHash =
    qaLsTreeFiltered.length > 0
      ? createHash('sha256').update(qaLsTreeFiltered, 'utf8').digest('hex').slice(0, 12)
      : null;

  const combinedStatus = runGitCapture(
    projectRoot,
    [
      '-c',
      'core.quotepath=false',
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      'src/',
      'index.html',
      'package.json',
      'package-lock.json',
      'vite.config.ts',
      'tsconfig.json',
      'tools/release/',
      'tools/playtest/',
      ':(exclude)tools/playtest/screens',
    ],
    true,
  );
  let gameDirty: boolean | null = null;
  let qaHarnessDirty: boolean | null = null;
  if (combinedStatus !== null) {
    gameDirty = false;
    qaHarnessDirty = false;
    for (const line of combinedStatus.split(/\r?\n/)) {
      if (line.length < 4) {
        continue;
      }
      const rawPath = line.slice(3);
      for (const segment of rawPath.split(' -> ')) {
        const unquoted =
          segment.startsWith('"') && segment.endsWith('"') ? segment.slice(1, -1) : segment;
        const normalized = unquoted.replace(/\\/g, '/');
        if (normalized === 'tools/playtest' || normalized.startsWith('tools/playtest/')) {
          if (
            normalized !== 'tools/playtest/screens' &&
            !normalized.startsWith('tools/playtest/screens/')
          ) {
            qaHarnessDirty = true;
          }
        } else if (
          normalized === 'src' ||
          normalized.startsWith('src/') ||
          normalized === 'index.html' ||
          normalized === 'package.json' ||
          normalized === 'package-lock.json' ||
          normalized === 'vite.config.ts' ||
          normalized === 'tsconfig.json' ||
          normalized === 'tools/release' ||
          normalized.startsWith('tools/release/')
        ) {
          gameDirty = true;
        }
      }
    }
  }

  const gitDirty =
    gameDirty === null && qaHarnessDirty === null
      ? null
      : Boolean(gameDirty || qaHarnessDirty);

  return {
    gitCommit,
    gitDirty,
    gameTreeHash,
    gameDirty,
    qaHarnessTreeHash,
    qaHarnessDirty,
  };
}

function formatRemoteArg(arg: RuntimeRemoteArg): string {
  if (typeof arg.value === 'string') {
    return arg.value;
  }
  if (arg.value !== undefined) {
    try {
      return JSON.stringify(arg.value);
    } catch {
      return String(arg.value);
    }
  }
  if (typeof arg.description === 'string') {
    return arg.description;
  }
  return `[${arg.type ?? 'unknown'}]`;
}

function formatStackTrace(details: RuntimeExceptionDetails): string | undefined {
  const frames = details.stackTrace?.callFrames;
  if (!Array.isArray(frames) || frames.length === 0) {
    return undefined;
  }
  const lines: string[] = [];
  for (let i = 0; i < frames.length; i += 1) {
    const f = frames[i];
    if (!f) {
      continue;
    }
    const fn = f.functionName && f.functionName.length > 0 ? f.functionName : '<anonymous>';
    const loc = `${f.url ?? '<unknown>'}:${(f.lineNumber ?? 0) + 1}:${(f.columnNumber ?? 0) + 1}`;
    lines.push(`  at ${fn} (${loc})`);
  }
  return lines.join('\n');
}

function attachConsoleErrorListeners(
  cdp: CdpClient,
  errors: PlaytestConsoleError[],
): void {
  cdp.on('Runtime.exceptionThrown', (params) => {
    const details = params['exceptionDetails'] as RuntimeExceptionDetails | undefined;
    if (!details) {
      errors.push({ source: 'exception', text: 'Uncaught runtime exception' });
      return;
    }
    const text =
      details.exception?.description ??
      (typeof details.exception?.value === 'string' ? details.exception.value : undefined) ??
      details.text ??
      'Uncaught runtime exception';
    const stack = formatStackTrace(details);
    errors.push({
      source: 'exception',
      text,
      ...(details.url !== undefined ? { url: details.url } : {}),
      ...(details.lineNumber !== undefined ? { lineNumber: details.lineNumber + 1 } : {}),
      ...(details.columnNumber !== undefined ? { columnNumber: details.columnNumber + 1 } : {}),
      ...(stack !== undefined ? { stack } : {}),
    });
  });

  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params['type'] !== 'error') {
      return;
    }
    const args = params['args'] as readonly RuntimeRemoteArg[] | undefined;
    const text =
      Array.isArray(args) && args.length > 0
        ? args.map((arg) => formatRemoteArg(arg)).join(' ')
        : 'console.error()';
    errors.push({
      source: 'console',
      text,
    });
  });

  cdp.on('Log.entryAdded', (params) => {
    const entry = params['entry'] as
      | {
          readonly level?: string;
          readonly text?: string;
          readonly url?: string;
          readonly lineNumber?: number;
        }
      | undefined;
    if (!entry || entry.level !== 'error') {
      return;
    }
    errors.push({
      source: 'log',
      text: entry.text ?? 'Browser log error',
      ...(entry.url !== undefined ? { url: entry.url } : {}),
      ...(entry.lineNumber !== undefined ? { lineNumber: entry.lineNumber } : {}),
    });
  });
}

function parseBridgeMessage(rawPayload: unknown): BridgeMessage | null {
  if (typeof rawPayload !== 'string') {
    return null;
  }
  try {
    const parsed = JSON.parse(rawPayload) as Record<string, unknown>;
    if (parsed['type'] === 'booted') {
      return {
        type: 'booted',
        frame: typeof parsed['frame'] === 'number' ? parsed['frame'] : 0,
        tick: typeof parsed['tick'] === 'number' ? parsed['tick'] : 0,
        tide: typeof parsed['tide'] === 'number' ? parsed['tide'] : 1,
      };
    }
    if (parsed['type'] === 'screenshot' && typeof parsed['key'] === 'string') {
      return {
        type: 'screenshot',
        key: parsed['key'],
        frame: typeof parsed['frame'] === 'number' ? parsed['frame'] : 0,
        tick: typeof parsed['tick'] === 'number' ? parsed['tick'] : 0,
        tide: typeof parsed['tide'] === 'number' ? parsed['tide'] : 0,
        phase: typeof parsed['phase'] === 'string' ? parsed['phase'] : 'unknown',
      };
    }
    if (parsed['type'] === 'warmup-complete') {
      return {
        type: 'warmup-complete',
        frame: typeof parsed['frame'] === 'number' ? parsed['frame'] : 0,
        tick: typeof parsed['tick'] === 'number' ? parsed['tick'] : 0,
        tide: typeof parsed['tide'] === 'number' ? parsed['tide'] : 0,
        phase: typeof parsed['phase'] === 'string' ? parsed['phase'] : 'unknown',
      };
    }
    if (parsed['type'] === 'steady-baseline') {
      return {
        type: 'steady-baseline',
        frame: typeof parsed['frame'] === 'number' ? parsed['frame'] : 0,
        tick: typeof parsed['tick'] === 'number' ? parsed['tick'] : 0,
        tide: typeof parsed['tide'] === 'number' ? parsed['tide'] : 0,
        phase: typeof parsed['phase'] === 'string' ? parsed['phase'] : 'unknown',
      };
    }
    if (parsed['type'] === 'end-phase-enter') {
      return {
        type: 'end-phase-enter',
        frame: typeof parsed['frame'] === 'number' ? parsed['frame'] : 0,
        tick: typeof parsed['tick'] === 'number' ? parsed['tick'] : 0,
        tide: typeof parsed['tide'] === 'number' ? parsed['tide'] : 0,
        phase: typeof parsed['phase'] === 'string' ? parsed['phase'] : 'unknown',
      };
    }
    if (parsed['type'] === 'done') {
      return {
        type: 'done',
        outcome: typeof parsed['outcome'] === 'string' ? parsed['outcome'] : 'timeout',
        frame: typeof parsed['frame'] === 'number' ? parsed['frame'] : 0,
        tick: typeof parsed['tick'] === 'number' ? parsed['tick'] : 0,
        tide: typeof parsed['tide'] === 'number' ? parsed['tide'] : 0,
        phase: typeof parsed['phase'] === 'string' ? parsed['phase'] : 'unknown',
      };
    }
    if (parsed['type'] === 'progress') {
      return {
        type: 'progress',
        frame: typeof parsed['frame'] === 'number' ? parsed['frame'] : 0,
        tick: typeof parsed['tick'] === 'number' ? parsed['tick'] : 0,
        tide: typeof parsed['tide'] === 'number' ? parsed['tide'] : 0,
        kills: typeof parsed['kills'] === 'number' ? parsed['kills'] : 0,
        phase: typeof parsed['phase'] === 'string' ? parsed['phase'] : 'unknown',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface CdpHeapCommandClient {
  send<TResult = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<TResult>;
}

export interface CdpHeapMetricsMb {
  readonly usedMb: number | null;
  readonly totalMb: number | null;
}

async function readCdpHeapMetricsMb(cdp: CdpHeapCommandClient): Promise<CdpHeapMetricsMb> {
  try {
    const res = await cdp.send<{ readonly metrics?: readonly CdpMetricEntry[] }>(
      'Performance.getMetrics',
    );
    const metrics = res.metrics;
    if (!Array.isArray(metrics)) {
      return { usedMb: null, totalMb: null };
    }
    let usedBytes: number | null = null;
    let totalBytes: number | null = null;
    for (let i = 0; i < metrics.length; i += 1) {
      const m = metrics[i];
      if (!m || typeof m.value !== 'number' || !Number.isFinite(m.value)) {
        continue;
      }
      if (m.name === 'JSHeapUsedSize') {
        usedBytes = m.value;
      } else if (m.name === 'JSHeapTotalSize') {
        totalBytes = m.value;
      }
    }
    return {
      usedMb: usedBytes !== null ? roundMetric(usedBytes / (1024 * 1024), 2) : null,
      totalMb: totalBytes !== null ? roundMetric(totalBytes / (1024 * 1024), 2) : null,
    };
  } catch {
    return { usedMb: null, totalMb: null };
  }
}

export async function collectPostGcHeapMb(cdp: CdpHeapCommandClient): Promise<number | null> {
  try {
    await cdp.send('HeapProfiler.collectGarbage', undefined, 5_000);
  } catch {
    return null;
  }
  const metrics = await readCdpHeapMetricsMb(cdp);
  return metrics.usedMb;
}

export interface EndPhaseHeapSnapshotResult {
  readonly preGcUsedMb: number | null;
  readonly preGcTotalMb: number | null;
  readonly postGcEndMb: number | null;
  readonly postGcEndFrame: number | null;
}

export interface EndPhaseHeapTracker {
  readonly hasAttempted: () => boolean;
  readonly recordAttempt: (snap: EndPhaseHeapSnapshotResult | null) => void;
  /**
   * Returns `true` only when no end-phase heap capture has been attempted yet.
   * Note: in `executeIsolatedChromeRun`, `finalizeEndHeapBeforeGetResult` always runs before
   * `window.__playtestGetResult()` and records an attempt if neither `end-phase-enter` nor the
   * `'final'` screenshot did so, guaranteeing pre-serialization capture without post-result GC fallback.
   */
  readonly shouldRunPostGetResultFallback: () => boolean;
  readonly getPreGcUsedMb: () => number | null;
  readonly getPreGcTotalMb: () => number | null;
  readonly getPostGcEndMb: () => number | null;
  readonly getPostGcEndFrame: () => number | null;
  readonly setFallbackPostGc: (mb: number | null, frame: number) => void;
}

export function createEndPhaseHeapTracker(): EndPhaseHeapTracker {
  let attempted = false;
  let preGcUsedMb: number | null = null;
  let preGcTotalMb: number | null = null;
  let postGcEndMb: number | null = null;
  let postGcEndFrame: number | null = null;
  return {
    hasAttempted: () => attempted,
    recordAttempt: (snap) => {
      if (snap === null) {
        return;
      }
      attempted = true;
      if (snap.preGcUsedMb !== null) {
        preGcUsedMb = snap.preGcUsedMb;
        preGcTotalMb = snap.preGcTotalMb;
      }
      if (snap.postGcEndMb !== null && snap.postGcEndFrame !== null) {
        postGcEndMb = snap.postGcEndMb;
        postGcEndFrame = snap.postGcEndFrame;
      }
    },
    shouldRunPostGetResultFallback: () => !attempted && postGcEndMb === null,
    getPreGcUsedMb: () => preGcUsedMb,
    getPreGcTotalMb: () => preGcTotalMb,
    getPostGcEndMb: () => postGcEndMb,
    getPostGcEndFrame: () => postGcEndFrame,
    setFallbackPostGc: (mb, frame) => {
      attempted = true;
      postGcEndMb = mb;
      if (mb !== null) {
        postGcEndFrame = frame;
      }
    },
  };
}

/**
 * [R54-10] Resolves the final pre-GC end-of-run CDP heap metrics.
 * Fails closed when `endPhaseHeap.hasAttempted()` is true (end-phase GC already ran or was
 * attempted): never invokes `readFallbackHeapMetricsMb` after GC, preventing post-GC heap
 * readings from silently contaminating the pre-GC `cdpJsHeapUsedMb` / `cdpJsHeapTotalMb` fields.
 */
export async function resolveFinalPreGcCdpHeapMb(
  endPhaseHeap: EndPhaseHeapTracker,
  readFallbackHeapMetricsMb: () => Promise<CdpHeapMetricsMb>,
): Promise<CdpHeapMetricsMb> {
  const preGcUsedMb = endPhaseHeap.getPreGcUsedMb();
  const preGcTotalMb = endPhaseHeap.getPreGcTotalMb();
  if (preGcUsedMb !== null) {
    return { usedMb: preGcUsedMb, totalMb: preGcTotalMb };
  }
  if (endPhaseHeap.hasAttempted() || !endPhaseHeap.shouldRunPostGetResultFallback()) {
    return { usedMb: null, totalMb: null };
  }
  return await readFallbackHeapMetricsMb();
}

export function buildPerfByTide(
  combatFrameWorkByTide: Readonly<Record<string, readonly number[]>> | undefined,
  simActiveCombatFrameWorkByTide: Readonly<Record<string, readonly number[]>> | undefined,
  peakConcurrentByTide: Readonly<Record<string, number>> | undefined,
): Record<string, TidePerfSlice> {
  const perfByTide: Record<string, TidePerfSlice> = {};
  // [R62-5] Only emit slices for tides with actual recorded combat frame samples so stray
  // peakConcurrentByTide keys or empty sample arrays never produce combatFrames: 0 shell slices.
  const tideKeys = Object.keys(combatFrameWorkByTide ?? {}).sort((a, b) => Number(a) - Number(b));
  for (let i = 0; i < tideKeys.length; i += 1) {
    const key = tideKeys[i]!;
    const samples =
      combatFrameWorkByTide && Object.prototype.hasOwnProperty.call(combatFrameWorkByTide, key)
        ? (combatFrameWorkByTide[key] ?? [])
        : [];
    if (samples.length === 0) {
      continue;
    }
    const frameWorkMs = computePercentiles(samples);
    if (frameWorkMs.count === 0) {
      continue;
    }
    const activeSamples = simActiveCombatFrameWorkByTide
      ? (Object.prototype.hasOwnProperty.call(simActiveCombatFrameWorkByTide, key)
          ? (simActiveCombatFrameWorkByTide[key] ?? [])
          : [])
      : samples;
    const simActiveFrameWorkMs = computePercentiles(activeSamples);
    const rawPeak =
      peakConcurrentByTide && Object.prototype.hasOwnProperty.call(peakConcurrentByTide, key)
        ? peakConcurrentByTide[key]
        : undefined;
    const peakConcurrent =
      typeof rawPeak === 'number' &&
      Number.isFinite(rawPeak) &&
      Number.isInteger(rawPeak) &&
      rawPeak >= 0
        ? rawPeak
        : 0;
    Object.defineProperty(perfByTide, key, {
      value: {
        combatFrames: frameWorkMs.count,
        frameWorkMs,
        simActiveCombatFrames: simActiveFrameWorkMs.count,
        simActiveFrameWorkMs,
        peakConcurrent,
      },
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return perfByTide;
}

export const PLAYTEST_MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
export const PLAYTEST_MOBILE_PLATFORM = 'Android';
export const RUNTIME_EMULATION_PROBE_EXPRESSION =
  '(() => { let reducedMotion = null; try { if (typeof window !== "undefined" && window !== null && typeof window.matchMedia === "function") { const mql = window.matchMedia("(prefers-reduced-motion: reduce)"); if (mql !== null && mql !== undefined && typeof mql.matches === "boolean") { reducedMotion = mql.matches; } } } catch {} let userAgent = null; try { if (typeof navigator !== "undefined" && navigator !== null && typeof navigator.userAgent === "string") { userAgent = navigator.userAgent; } } catch {} return { reducedMotion, userAgent }; })()';

export interface RuntimeEmulationProbe {
  readonly reducedMotion: boolean | undefined;
  readonly mobileUserAgent: string | null | undefined;
}

export type DeviceEmulationCommand =
  | {
      readonly method: 'Emulation.setDeviceMetricsOverride';
      readonly params: {
        readonly width: number;
        readonly height: number;
        readonly deviceScaleFactor: number;
        readonly mobile: boolean;
      };
    }
  | {
      readonly method: 'Emulation.setEmulatedMedia';
      readonly params: {
        readonly features: readonly [
          {
            readonly name: 'prefers-reduced-motion';
            readonly value: 'no-preference';
          },
        ];
      };
    }
  | {
      readonly method: 'Emulation.setTouchEmulationEnabled';
      readonly params: {
        readonly enabled: true;
        readonly maxTouchPoints: number;
      };
    }
  | {
      readonly method: 'Emulation.setUserAgentOverride';
      readonly params: {
        readonly userAgent: string;
        readonly platform: string;
      };
    };

export function buildDeviceEmulationCommands(
  viewport: { readonly width: number; readonly height: number },
  dpr: number,
  mobile: boolean,
): readonly DeviceEmulationCommand[] {
  const isMobile = mobile === true;
  const commands: DeviceEmulationCommand[] = [
    {
      method: 'Emulation.setDeviceMetricsOverride',
      params: {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: dpr,
        mobile: isMobile,
      },
    },
    // [R87-4] Pin prefers-reduced-motion: no-preference on desktop and mobile so host OS animation
    // toggles (Windows/RDP/Linux) never silently change runtime VFX/particle workload across hosts.
    {
      method: 'Emulation.setEmulatedMedia',
      params: {
        features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
      },
    },
  ];
  if (isMobile) {
    commands.push(
      {
        method: 'Emulation.setTouchEmulationEnabled',
        params: {
          enabled: true,
          maxTouchPoints: 5,
        },
      },
      // [R88-1] Override UA to a fixed Android mobile string on --mobile so Phaser Device.os
      // deterministically resolves os.desktop===false && os.android===true across Win/Linux/macOS
      // and uniformly selects MobilePipeline under #544 autoMobilePipeline.
      {
        method: 'Emulation.setUserAgentOverride',
        params: {
          userAgent: PLAYTEST_MOBILE_USER_AGENT,
          platform: PLAYTEST_MOBILE_PLATFORM,
        },
      },
    );
  }
  return commands;
}

export async function readRuntimeEmulationProbe(
  cdp: Pick<CdpClient, 'evaluate'>,
  mobile: boolean,
): Promise<RuntimeEmulationProbe> {
  try {
    const raw = await cdp.evaluate<{
      readonly reducedMotion?: unknown;
      readonly userAgent?: unknown;
    }>(RUNTIME_EMULATION_PROBE_EXPRESSION, false, 5_000);
    if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
      return { reducedMotion: undefined, mobileUserAgent: undefined };
    }
    const rawReducedMotion = Object.prototype.hasOwnProperty.call(raw, 'reducedMotion')
      ? raw.reducedMotion
      : undefined;
    const reducedMotion = typeof rawReducedMotion === 'boolean' ? rawReducedMotion : undefined;
    const hasOwnUserAgent = Object.prototype.hasOwnProperty.call(raw, 'userAgent');
    const rawUserAgent = hasOwnUserAgent ? raw.userAgent : undefined;
    let mobileUserAgent: string | null | undefined;
    if (mobile === true) {
      if (hasOwnUserAgent) {
        const observedUa = typeof rawUserAgent === 'string' ? rawUserAgent.trim() : '';
        mobileUserAgent = observedUa.length > 0 ? observedUa : null;
      } else {
        mobileUserAgent = undefined;
      }
    } else if (reducedMotion !== undefined || typeof rawUserAgent === 'string') {
      mobileUserAgent = null;
    } else {
      mobileUserAgent = undefined;
    }
    return {
      reducedMotion,
      mobileUserAgent,
    };
  } catch {
    return { reducedMotion: undefined, mobileUserAgent: undefined };
  }
}

/**
 * [R120-4] Combines the post-run OS `prefers-reduced-motion` emulation probe with the live
 * `AshtideScene` `accessibility.reducedMotion` sticky latch observed during measured frames.
 * Either source reporting `true` latches effective `reducedMotion` to `true`; otherwise falls
 * back to `false` if either source observed `false`, and `undefined` only when both are unknown.
 */
export function resolveEffectiveReducedMotion(
  probeReducedMotion: boolean | undefined,
  harnessObservedReducedMotion: boolean | null | undefined,
): boolean | undefined {
  if (probeReducedMotion === true || harnessObservedReducedMotion === true) {
    return true;
  }
  if (probeReducedMotion === false || harnessObservedReducedMotion === false) {
    return false;
  }
  return undefined;
}

export function resolveLiveSimTurretId(
  rawSimTurretId: unknown,
  _mode?: PlaytestMode,
  _requestedTurret?: TurretId,
): string | null {
  if (typeof rawSimTurretId === 'string') {
    const trimmed = rawSimTurretId.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return null;
}

export function resolveLiveStressTargetCount(
  rawStressTargetCount: number | null | undefined,
): number | null {
  return typeof rawStressTargetCount === 'number' && Number.isFinite(rawStressTargetCount)
    ? rawStressTargetCount
    : null;
}

async function readChromeVersion(cdp: CdpClient): Promise<string | null> {
  try {
    const res = await cdp.send<{ readonly product?: string; readonly userAgent?: string }>(
      'Browser.getVersion',
      undefined,
      5_000,
    );
    if (typeof res.product === 'string' && res.product.length > 0) {
      return res.product;
    }
    if (typeof res.userAgent === 'string' && res.userAgent.length > 0) {
      return res.userAgent;
    }
    return null;
  } catch {
    return null;
  }
}

function createAbortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  return new Error(typeof reason === 'string' && reason.length > 0 ? reason : 'Playtest aborted');
}

export interface EndPhaseHeapSnapshotParams {
  readonly isSettled: () => boolean;
  readonly drainPendingHeapSamples: () => Promise<void>;
  readonly endFrame: number;
  readonly endTide: number;
  readonly cdpHeapTimeline: CdpHeapTimelineSample[];
  readonly readHeapUsedMb: () => Promise<number | null>;
  readonly readHeapMetricsMb?: () => Promise<{ readonly usedMb: number | null; readonly totalMb: number | null }>;
  readonly collectPostGcMb: () => Promise<number | null>;
  readonly warmupStartFrame?: number | null;
  /**
   * [R65-1] Controls which end-phase reading is appended to `cdpHeapTimeline`.
   * Live `executeIsolatedChromeRun` sessions pass `'post-gc'` so `cdpHeapTimeline` stays strictly
   * homogeneous post-GC end-to-end (matching `warmup-complete`, `cdpPostGcStartMb`/`cdpPostGcEndMb`,
   * and `computeHeapSummary`, without mixing pre-GC working-set noise or null-GC dirty fallbacks).
   * Defaults to `'pre-gc'` only for legacy direct unit-test callers.
   */
  readonly timelineSampleMode?: 'pre-gc' | 'post-gc';
}

function normalizePositiveTide(tide: number | null | undefined, fallbackTide = 1): number {
  if (typeof tide === 'number' && Number.isSafeInteger(tide) && tide >= 1) {
    return tide;
  }
  return typeof fallbackTide === 'number' && Number.isSafeInteger(fallbackTide) && fallbackTide >= 1
    ? fallbackTide
    : 1;
}

export async function captureEndPhaseHeapSnapshot(
  params: EndPhaseHeapSnapshotParams,
): Promise<{
  readonly preGcUsedMb: number | null;
  readonly preGcTotalMb: number | null;
  readonly postGcEndMb: number | null;
  readonly postGcEndFrame: number | null;
}> {
  if (params.isSettled()) {
    return { preGcUsedMb: null, preGcTotalMb: null, postGcEndMb: null, postGcEndFrame: null };
  }
  await params.drainPendingHeapSamples();
  if (params.isSettled()) {
    return { preGcUsedMb: null, preGcTotalMb: null, postGcEndMb: null, postGcEndFrame: null };
  }
  const preMetrics = params.readHeapMetricsMb
    ? await params.readHeapMetricsMb()
    : { usedMb: await params.readHeapUsedMb(), totalMb: null };
  const usedMb = preMetrics.usedMb;
  if (params.isSettled()) {
    return { preGcUsedMb: null, preGcTotalMb: null, postGcEndMb: null, postGcEndFrame: null };
  }
  const timelineMode = params.timelineSampleMode ?? 'pre-gc';
  const pushTimelineSampleIfEligible = (sampleMb: number | null): void => {
    if (sampleMb === null || !Number.isFinite(sampleMb) || sampleMb < 0) {
      return;
    }
    const lastSample = params.cdpHeapTimeline[params.cdpHeapTimeline.length - 1];
    // [R64-7] Distinguish a sole warmup-complete start baseline at the same frame (e.g. frame 0)
    // from a duplicate end-phase sample so the end-phase reading is never silently dropped.
    const isSoleWarmupStartBaseline =
      lastSample !== undefined &&
      params.cdpHeapTimeline.length === 1 &&
      lastSample.frame === params.endFrame &&
      typeof params.warmupStartFrame === 'number' &&
      Number.isInteger(params.warmupStartFrame) &&
      params.warmupStartFrame >= 0 &&
      params.warmupStartFrame === params.endFrame;
    if (!lastSample || lastSample.frame !== params.endFrame || isSoleWarmupStartBaseline) {
      const fallbackEndTide =
        lastSample !== undefined && Number.isSafeInteger(lastSample.tide) && lastSample.tide >= 1
          ? lastSample.tide
          : 1;
      params.cdpHeapTimeline.push({
        frame: params.endFrame,
        tide: normalizePositiveTide(params.endTide, fallbackEndTide),
        usedMb: sampleMb,
      });
    }
  };
  if (timelineMode === 'pre-gc') {
    pushTimelineSampleIfEligible(usedMb);
  }
  const capturedEndMb = await params.collectPostGcMb();
  if (params.isSettled()) {
    return { preGcUsedMb: null, preGcTotalMb: null, postGcEndMb: null, postGcEndFrame: null };
  }
  if (timelineMode === 'post-gc') {
    pushTimelineSampleIfEligible(capturedEndMb);
  }
  if (capturedEndMb !== null) {
    return {
      preGcUsedMb: usedMb,
      preGcTotalMb: preMetrics.totalMb,
      postGcEndMb: capturedEndMb,
      postGcEndFrame: params.endFrame,
    };
  }
  return {
    preGcUsedMb: usedMb,
    preGcTotalMb: preMetrics.totalMb,
    postGcEndMb: null,
    postGcEndFrame: null,
  };
}

export interface ScreenshotBridgeEventParams {
  readonly key: string;
  readonly frame: number;
  readonly tide: number;
  readonly hasEndPhaseHeapSnapshot: boolean;
  readonly isSettled: () => boolean;
  readonly drainPendingHeapSamples: () => Promise<void>;
  readonly cdpHeapTimeline: CdpHeapTimelineSample[];
  readonly readHeapMetricsMb: () => Promise<{ readonly usedMb: number | null; readonly totalMb: number | null }>;
  readonly collectPostGcMb: () => Promise<number | null>;
  readonly captureScreenshot?: () => Promise<void>;
  readonly resume: () => Promise<void>;
  readonly warmupStartFrame?: number | null;
  readonly timelineSampleMode?: 'pre-gc' | 'post-gc';
}

/**
 * [R38-6] In stress/timeout runs (where `end-phase-enter` never fires), capture pre-GC and post-GC
 * end heap snapshots strictly BEFORE `final` PNG capture so compositor screenshot allocation never
 * pollutes `cdpJsHeapUsedMb` or `cdpPostGcEndMb`.
 */
export async function handleScreenshotBridgeEvent(
  params: ScreenshotBridgeEventParams,
): Promise<{
  readonly preGcUsedMb: number | null;
  readonly preGcTotalMb: number | null;
  readonly postGcEndMb: number | null;
  readonly postGcEndFrame: number | null;
} | null> {
  if (params.isSettled()) {
    return null;
  }
  let endHeapSnap: {
    readonly preGcUsedMb: number | null;
    readonly preGcTotalMb: number | null;
    readonly postGcEndMb: number | null;
    readonly postGcEndFrame: number | null;
  } | null = null;
  if (params.key === 'final' && !params.hasEndPhaseHeapSnapshot) {
    endHeapSnap = await captureEndPhaseHeapSnapshot({
      isSettled: params.isSettled,
      drainPendingHeapSamples: params.drainPendingHeapSamples,
      endFrame: params.frame,
      endTide: params.tide,
      cdpHeapTimeline: params.cdpHeapTimeline,
      readHeapUsedMb: async () => (await params.readHeapMetricsMb()).usedMb,
      readHeapMetricsMb: params.readHeapMetricsMb,
      collectPostGcMb: params.collectPostGcMb,
      ...(params.warmupStartFrame !== undefined ? { warmupStartFrame: params.warmupStartFrame } : {}),
      ...(params.timelineSampleMode !== undefined ? { timelineSampleMode: params.timelineSampleMode } : {}),
    });
  }
  if (!params.isSettled() && params.captureScreenshot) {
    await params.captureScreenshot();
  }
  if (!params.isSettled()) {
    await params.resume();
  }
  return endHeapSnap;
}

export interface FinalizeEndHeapParams<T> {
  readonly hasEndPhaseHeapSnapshot: boolean;
  readonly doneFrame: number;
  readonly doneTide: number;
  readonly cdpHeapTimeline: CdpHeapTimelineSample[];
  readonly readHeapMetricsMb: () => Promise<{ readonly usedMb: number | null; readonly totalMb: number | null }>;
  readonly collectPostGcMb: () => Promise<number | null>;
  readonly getResult: () => Promise<T>;
  readonly warmupStartFrame?: number | null;
  readonly timelineSampleMode?: 'pre-gc' | 'post-gc';
}

/**
 * [R39-8] In screenshot-free stress/timeout runs (where neither `end-phase-enter` nor `'final'`
 * screenshot fires), capture pre-GC & post-GC end heap strictly BEFORE `window.__playtestGetResult()`
 * serializes thousands of frame floats so `screenshotsEnabled=false` and `screenshotsEnabled=true`
 * measure heap at identical lifecycle points.
 */
export async function finalizeEndHeapBeforeGetResult<T>(
  params: FinalizeEndHeapParams<T>,
): Promise<{
  readonly endHeapSnap: {
    readonly preGcUsedMb: number | null;
    readonly preGcTotalMb: number | null;
    readonly postGcEndMb: number | null;
    readonly postGcEndFrame: number | null;
  } | null;
  readonly rawResult: T;
}> {
  let endHeapSnap: {
    readonly preGcUsedMb: number | null;
    readonly preGcTotalMb: number | null;
    readonly postGcEndMb: number | null;
    readonly postGcEndFrame: number | null;
  } | null = null;
  if (!params.hasEndPhaseHeapSnapshot) {
    endHeapSnap = await captureEndPhaseHeapSnapshot({
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      endFrame: params.doneFrame,
      endTide: params.doneTide,
      cdpHeapTimeline: params.cdpHeapTimeline,
      readHeapUsedMb: async () => (await params.readHeapMetricsMb()).usedMb,
      readHeapMetricsMb: params.readHeapMetricsMb,
      collectPostGcMb: params.collectPostGcMb,
      ...(params.warmupStartFrame !== undefined ? { warmupStartFrame: params.warmupStartFrame } : {}),
      ...(params.timelineSampleMode !== undefined ? { timelineSampleMode: params.timelineSampleMode } : {}),
    });
  }
  const rawResult = await params.getResult();
  return { endHeapSnap, rawResult };
}

export interface BootTimeoutProbe {
  readonly hasTelemetry: boolean;
  readonly frames: number;
  readonly href?: string;
  readonly readyState?: string;
  readonly bindingSilent?: boolean;
}

export interface BootNetworkFailure {
  readonly url: string;
  readonly errorText: string;
  readonly type?: string;
}

export interface BootTimeoutMessageOptions {
  readonly consoleErrorSamples?: readonly PlaytestConsoleError[];
  readonly probeError?: string | null;
}

export const BOOT_TIMEOUT_PROBE_EXPRESSION = `(() => {
  let hasTelemetry = false;
  try { hasTelemetry = typeof window.__ashtideTelemetry === "function"; } catch {}
  let frames = 0;
  try {
    if (typeof window.__playtestGetResult === "function") {
      const res = window.__playtestGetResult();
      if (res && typeof res.renderedFrames === "number" && Number.isFinite(res.renderedFrames)) {
        frames = res.renderedFrames;
      }
    }
  } catch {}
  let href = "";
  try { href = String(window.location && window.location.href ? window.location.href : ""); } catch {}
  let readyState = "";
  try { readyState = String(document && document.readyState ? document.readyState : ""); } catch {}
  return { hasTelemetry, frames, href, readyState };
})()`;

const MAX_DIAGNOSTIC_SAMPLE_CHARS = 160;
const MAX_CONSOLE_ERROR_SAMPLES = 2;

function sanitizeDiagnosticSnippet(raw: string, maxChars = MAX_DIAGNOSTIC_SAMPLE_CHARS): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) {
    return collapsed;
  }
  return `${collapsed.slice(0, Math.max(1, maxChars - 3))}...`;
}

function formatSafeErrorSnippet(err: unknown): string {
  try {
    if (err instanceof Error) {
      const msg: unknown = err.message;
      const formatted = typeof msg === 'string' ? msg : String(msg);
      if (formatted.trim().length > 0) {
        return formatted;
      }
      const fallback = String(err);
      return fallback.trim().length > 0 ? fallback : '<unformattable error>';
    }
    const formatted = String(err);
    return formatted.trim().length > 0 ? formatted : '<unformattable error>';
  } catch {
    return '<unformattable error>';
  }
}

function formatBootDiagnosticParts(
  networkFailures: readonly BootNetworkFailure[],
  consoleErrorSamples?: readonly PlaytestConsoleError[],
): string[] {
  const parts: string[] = [];
  if (networkFailures.length > 0) {
    const sample = networkFailures
      .slice(0, 3)
      .map((f) => `${f.type ? `${f.type}:` : ''}${f.url}(${f.errorText})`)
      .join('; ');
    parts.push(`networkFailed=${networkFailures.length}[${sample}]`);
  }
  if (consoleErrorSamples !== undefined && consoleErrorSamples.length > 0) {
    const rendered: string[] = [];
    for (let i = 0; i < consoleErrorSamples.length && rendered.length < MAX_CONSOLE_ERROR_SAMPLES; i += 1) {
      const entry = consoleErrorSamples[i];
      if (!entry) {
        continue;
      }
      let rawText: unknown;
      try {
        rawText = entry.text;
      } catch {
        rawText = '<unformattable error>';
      }
      const snippet = sanitizeDiagnosticSnippet(
        typeof rawText === 'string' ? rawText : formatSafeErrorSnippet(rawText),
      );
      if (snippet.length > 0) {
        let rawSource: unknown;
        try {
          rawSource = entry.source;
        } catch {
          rawSource = '';
        }
        const prefix =
          typeof rawSource === 'string' && rawSource.length > 0 ? `${rawSource}:` : '';
        rendered.push(`${prefix}${snippet}`);
      }
    }
    if (rendered.length > 0) {
      parts.push(`consoleSample=[${rendered.join('; ')}]`);
    }
  }
  return parts;
}

export function formatBootTimeoutMessage(
  timeoutMs: number,
  probe: BootTimeoutProbe | null,
  consoleErrorCount: number,
  networkFailures: readonly BootNetworkFailure[],
  options?: BootTimeoutMessageOptions,
): string {
  const parts = [
    `hasTelemetry=${String(probe?.hasTelemetry)}`,
    `frames=${String(probe?.frames)}`,
    `readyState=${String(probe?.readyState ?? 'unknown')}`,
    `href=${String(probe?.href ?? 'unknown')}`,
    `errors=${consoleErrorCount}`,
  ];
  if (probe?.bindingSilent === true) {
    parts.push('bindingSilent=true');
  }
  parts.push(...formatBootDiagnosticParts(networkFailures, options?.consoleErrorSamples));
  if (typeof options?.probeError === 'string') {
    const sanitizedProbeErr = sanitizeDiagnosticSnippet(options.probeError);
    if (sanitizedProbeErr.length > 0) {
      parts.push(`probeError=${sanitizedProbeErr}`);
    }
  }
  return `Game failed to boot or render within ${timeoutMs}ms (${parts.join(', ')})`;
}

export interface ResolveBootTimeoutErrorParams {
  readonly timeoutMs: number;
  readonly probeTimeoutMs?: number;
  readonly evaluateProbe: (
    expression: string,
    awaitPromise: boolean,
    timeoutMs: number,
  ) => Promise<BootTimeoutProbe | null | undefined>;
  readonly consoleErrors: readonly PlaytestConsoleError[];
  readonly bootNetworkFailures: readonly BootNetworkFailure[];
}

export async function resolveBootTimeoutError(
  params: ResolveBootTimeoutErrorParams,
): Promise<Error> {
  const probeTimeoutMs = sanitizeRunTimeoutMs(
    params.probeTimeoutMs,
    DEFAULT_BOOT_PROBE_TIMEOUT_MS,
  );
  try {
    const probe = await params.evaluateProbe(
      BOOT_TIMEOUT_PROBE_EXPRESSION,
      false,
      probeTimeoutMs,
    );
    const normalizedProbe = probe ?? null;
    const bindingSilent = Boolean(
      normalizedProbe && normalizedProbe.hasTelemetry && normalizedProbe.frames > 0,
    );
    return new Error(
      formatBootTimeoutMessage(
        params.timeoutMs,
        normalizedProbe
          ? { ...normalizedProbe, ...(bindingSilent ? { bindingSilent: true } : {}) }
          : null,
        params.consoleErrors.length,
        params.bootNetworkFailures,
        { consoleErrorSamples: params.consoleErrors },
      ),
    );
  } catch (err: unknown) {
    const probeError = formatSafeErrorSnippet(err);
    return new Error(
      formatBootTimeoutMessage(
        params.timeoutMs,
        null,
        params.consoleErrors.length,
        params.bootNetworkFailures,
        {
          consoleErrorSamples: params.consoleErrors,
          probeError,
        },
      ),
    );
  }
}

export interface FormatRunTimeoutMessageParams {
  readonly timeoutMs: number;
  readonly turret: string;
  readonly seed: number;
  readonly receivedAnyActivity: boolean;
  readonly consoleErrors: readonly PlaytestConsoleError[];
  readonly bootNetworkFailures: readonly BootNetworkFailure[];
}

export function formatRunTimeoutMessage(params: FormatRunTimeoutMessageParams): string {
  const baseHeader = `Playtest run timed out after ${params.timeoutMs}ms (${params.turret}, seed ${params.seed}`;
  if (params.receivedAnyActivity) {
    return `${baseHeader})`;
  }
  const diagParts = [
    'noBootActivity=true',
    `errors=${params.consoleErrors.length}`,
    ...formatBootDiagnosticParts(params.bootNetworkFailures, params.consoleErrors),
  ];
  return `${baseHeader}; ${diagParts.join(', ')})`;
}

export type ViteRunReusePath = 'spawned' | 'preexisting' | 'live-poll' | 'early-exit';

export interface ViteServerEnvironmentProvenance {
  readonly phaserSlimHash: string | null;
  readonly viteReusePath: ViteRunReusePath;
}

/**
 * [R92-4 Part 2] Extracts deterministic Vite server provenance (`phaserSlimHash` & `viteReusePath`)
 * from a `ViteServerHandle` for recording onto `PlaytestRunReport.environment`.
 */
export function resolveViteEnvironmentProvenance(
  vite: Pick<ViteServerHandle, 'slimHash' | 'reusePath'>,
): ViteServerEnvironmentProvenance {
  const rawSlimHash: unknown = vite.slimHash;
  const phaserSlimHash = typeof rawSlimHash === 'string' ? rawSlimHash : null;
  const rawReusePath: unknown = vite.reusePath;
  let viteReusePath: ViteRunReusePath;
  if (
    rawReusePath === 'preexisting' ||
    rawReusePath === 'live-poll' ||
    rawReusePath === 'early-exit' ||
    rawReusePath === 'spawned'
  ) {
    viteReusePath = rawReusePath;
  } else if (rawReusePath === 'reused-existing') {
    viteReusePath = 'preexisting';
  } else {
    viteReusePath = 'spawned';
  }
  return {
    phaserSlimHash,
    viteReusePath,
  };
}

async function executeIsolatedChromeRun(
  options: PlaytestRunOptions,
  baseUrl: string,
  phaserMode: PhaserBuildMode,
  viteProvenance: ViteServerEnvironmentProvenance,
  projectRoot: string,
  abortSignal?: AbortSignal,
): Promise<PlaytestRunReport> {
  if (abortSignal?.aborted) {
    throw createAbortError(abortSignal);
  }
  if (phaserMode !== 'slim' && phaserMode !== 'full') {
    throw new Error(
      `Invalid Vite server phaserMode=${String(phaserMode)} (expected "slim" or "full")`,
    );
  }
  const chromePath = resolveChromePath(options.chromePath);
  const requestedStartTide =
    options.mode === 'normal' &&
    typeof options.startTide === 'number' &&
    Number.isSafeInteger(options.startTide) &&
    options.startTide >= 2 &&
    options.startTide <= 20
      ? options.startTide
      : null;
  const fallbackTide = requestedStartTide ?? 1;
  const url = buildPlaytestUrl(
    baseUrl,
    options.mode,
    options.seed,
    options.noHitstop,
    requestedStartTide,
  );
  const metaSeed = buildPlaytestMetaStoragePayload(options.turret, {
    ...(options.unlockAllCards !== undefined ? { unlockAllCards: options.unlockAllCards } : {}),
  });
  const screenshotsEnabled =
    typeof options.screenshotDir === 'string' && options.screenshotDir.trim().length > 0;
  const screenshotDir = screenshotsEnabled ? resolve(options.screenshotDir!) : undefined;
  const gitMeta = readGitMetadata(projectRoot);
  const policyVersion = createBotPolicyRuntime().getPolicyVersion(options.policy);

  let chrome: HeadlessChromeHandle | null = null;
  const cdp = new CdpClient();
  let cleanupRunWatchers: () => void = () => {
    // No active watchers yet
  };
  const onHandshakeAbort = (): void => {
    cdp.close();
  };

  try {
    chrome = await launchHeadlessChrome({
      chromePath,
      tmpRoot: options.tmpRoot,
      pace: options.pace,
      viewportWidth: options.viewportWidth,
      viewportHeight: options.viewportHeight,
      ...(abortSignal !== undefined ? { signal: abortSignal } : {}),
    });
    if (abortSignal?.aborted) {
      throw createAbortError(abortSignal);
    }

    const activeChrome = chrome;
    const target = await waitForPageTarget(activeChrome.debugPort, 15_000, {
      isProcessAlive: () => activeChrome.isAlive(),
      ...(abortSignal !== undefined ? { signal: abortSignal } : {}),
    });
    if (typeof target.webSocketDebuggerUrl !== 'string') {
      throw new Error('Chrome page target did not provide a webSocketDebuggerUrl');
    }

    await cdp.connect(target.webSocketDebuggerUrl, 10_000, abortSignal);
    if (abortSignal?.aborted) {
      throw createAbortError(abortSignal);
    }
    // NB5: Wire abort signal immediately after connect() so CDP setup commands never stall on SIGINT
    abortSignal?.addEventListener('abort', onHandshakeAbort, { once: true });

    const consoleErrors: PlaytestConsoleError[] = [];
    const screenshots: PlaytestScreenshotRecord[] = [];
    const cdpHeapTimeline: CdpHeapTimelineSample[] = [];
    attachConsoleErrorListeners(cdp, consoleErrors);

    const chromeVersion = await readChromeVersion(cdp);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    await cdp.send('Performance.enable');
    const emulationCommands = buildDeviceEmulationCommands(
      { width: options.viewportWidth, height: options.viewportHeight },
      options.dpr,
      options.mobile,
    );
    for (let i = 0; i < emulationCommands.length; i += 1) {
      const cmd = emulationCommands[i]!;
      await cdp.send(cmd.method, { ...cmd.params });
    }
    await cdp.send('Runtime.addBinding', { name: '__playtestNotify' });

    const harnessScript = buildBrowserHarnessScript({
      mode: options.mode,
      turretId: options.turret,
      policy: options.policy,
      maxFrames: options.maxFrames,
      warmupFrames: options.warmupFrames,
      ticksPerFrame: options.ticksPerFrame,
      screenshotsEnabled,
      mobile: Boolean(options.mobile),
      steadyBaselineEnabled: options.mode === 'normal',
      startTide: requestedStartTide,
      metaSeed,
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: harnessScript,
    });

    let screenshotQueue: Promise<void> = Promise.resolve();
    const noopDrainHeapSamples = async (): Promise<void> => undefined;
    let cdpPostGcStartMb: number | null = null;
    let cdpPostGcStartFrame: number | null = null;
    let cdpPostGcSteadyStartMb: number | null = null;
    let cdpPostGcSteadyStartFrame: number | null = null;
    let cdpWarmupTimelineFrame: number | null = null;
    const endPhaseHeap = createEndPhaseHeapTracker();
    let doneFrame: number | null = null;
    let doneTide: number | null = null;
    let lastValidTide = fallbackTide;
    const resolveBridgeTide = (rawTide: number | null | undefined): number => {
      const normalized = normalizePositiveTide(rawTide, Math.max(fallbackTide, lastValidTide));
      if (normalized > lastValidTide) {
        lastValidTide = normalized;
      }
      return normalized;
    };
    const runTimeoutMs = sanitizeRunTimeoutMs(options.timeoutMs, DEFAULT_RUN_TIMEOUT_MS);

    const runFinished = new Promise<void>((resolveRun, rejectRun) => {
      let settled = false;
      let receivedAnyActivity = false;
      let bootNetworkStopped = false;
      const bootRequestUrls = new Map<string, string>();
      const bootNetworkFailures: BootNetworkFailure[] = [];

      const onRequestWillBeSent = (params: Record<string, unknown>): void => {
        if (settled || receivedAnyActivity) {
          return;
        }
        const reqId = typeof params['requestId'] === 'string' ? params['requestId'] : '';
        const req = params['request'] as Record<string, unknown> | undefined;
        const reqUrl = req && typeof req['url'] === 'string' ? req['url'] : '';
        if (reqId.length > 0 && reqUrl.length > 0 && bootRequestUrls.size < 256) {
          bootRequestUrls.set(reqId, reqUrl);
        }
      };

      const onLoadingFailed = (params: Record<string, unknown>): void => {
        if (settled || receivedAnyActivity || bootNetworkFailures.length >= 10) {
          return;
        }
        const reqId = typeof params['requestId'] === 'string' ? params['requestId'] : '';
        const errorText =
          typeof params['errorText'] === 'string' ? params['errorText'] : 'loadingFailed';
        const type = typeof params['type'] === 'string' ? params['type'] : undefined;
        const failedUrl = bootRequestUrls.get(reqId) ?? reqId;
        bootNetworkFailures.push({
          url: failedUrl,
          errorText,
          ...(type !== undefined ? { type } : {}),
        });
      };

      const onResponseReceived = (params: Record<string, unknown>): void => {
        if (settled || receivedAnyActivity || bootNetworkFailures.length >= 10) {
          return;
        }
        const resp = params['response'] as Record<string, unknown> | undefined;
        const status = resp && typeof resp['status'] === 'number' ? resp['status'] : 0;
        if (status < 400) {
          return;
        }
        const respUrl = resp && typeof resp['url'] === 'string' ? resp['url'] : '';
        const statusText = resp && typeof resp['statusText'] === 'string' ? resp['statusText'] : '';
        const reqId = typeof params['requestId'] === 'string' ? params['requestId'] : '';
        const type = typeof params['type'] === 'string' ? params['type'] : undefined;
        bootNetworkFailures.push({
          url: respUrl || bootRequestUrls.get(reqId) || reqId || 'unknown',
          errorText: `HTTP ${status}${statusText.length > 0 ? ` ${statusText}` : ''}`,
          ...(type !== undefined ? { type } : {}),
        });
      };

      const stopBootNetworkListeners = (): void => {
        if (bootNetworkStopped) {
          return;
        }
        bootNetworkStopped = true;
        cdp.off('Network.requestWillBeSent', onRequestWillBeSent);
        cdp.off('Network.loadingFailed', onLoadingFailed);
        cdp.off('Network.responseReceived', onResponseReceived);
        bootRequestUrls.clear();
        void cdp.send('Network.disable').catch(() => {
          // Ignore if CDP socket is already closing
        });
      };

      const finishOk = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupRunWatchers();
        resolveRun();
      };

      const finishErr = (err: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupRunWatchers();
        rejectRun(err);
      };

      const overallTimer = setTimeout(() => {
        finishErr(
          new Error(
            formatRunTimeoutMessage({
              timeoutMs: runTimeoutMs,
              turret: options.turret,
              seed: options.seed,
              receivedAnyActivity,
              consoleErrors,
              bootNetworkFailures,
            }),
          ),
        );
      }, runTimeoutMs);

      const bootTimer = setTimeout(() => {
        if (!receivedAnyActivity && !settled) {
          void resolveBootTimeoutError({
            timeoutMs: DEFAULT_BOOT_TIMEOUT_MS,
            probeTimeoutMs: DEFAULT_BOOT_PROBE_TIMEOUT_MS,
            evaluateProbe: (expr, awaitPromise, probeMs) =>
              cdp.evaluate<BootTimeoutProbe>(expr, awaitPromise, probeMs),
            consoleErrors,
            bootNetworkFailures,
          })
            .then((bootErr) => {
              finishErr(bootErr);
            })
            .catch((fallbackErr: unknown) => {
              finishErr(
                fallbackErr instanceof Error
                  ? fallbackErr
                  : new Error(formatSafeErrorSnippet(fallbackErr)),
              );
            });
        }
      }, DEFAULT_BOOT_TIMEOUT_MS);

      const onBindingCalled = (params: Record<string, unknown>): void => {
        if (settled || params['name'] !== '__playtestNotify') {
          return;
        }
        const msg = parseBridgeMessage(params['payload']);
        if (msg === null) {
          return;
        }
        if (Number.isSafeInteger(msg.tide) && msg.tide >= 1 && msg.tide > lastValidTide) {
          lastValidTide = msg.tide;
        }
        if (!receivedAnyActivity) {
          receivedAnyActivity = true;
          clearTimeout(bootTimer);
          stopBootNetworkListeners();
        }

        if (msg.type === 'booted') {
          return;
        }

        if (msg.type === 'warmup-complete') {
          // [R25-3.1 / R62-6 / R64-6 / R65-1] Run post-warmup GC first while rAF is paused so both
          // cdpPostGcStartMb and cdpHeapTimeline[0] capture the true post-GC steady-state baseline.
          // If warmup GC fails (returns null), skip pushing into cdpHeapTimeline instead of silently
          // downgrading to a pre-GC reading (which would invert start vs post-GC end baselines).
          const startFrame = msg.frame;
          const startTide = resolveBridgeTide(msg.tide);
          screenshotQueue = screenshotQueue.then(async () => {
            if (settled) {
              return;
            }
            const postGcStartMb = await collectPostGcHeapMb(cdp);
            if (settled) {
              return;
            }
            if (postGcStartMb !== null) {
              cdpPostGcStartMb = postGcStartMb;
              cdpPostGcStartFrame = startFrame;
              if (
                Number.isFinite(postGcStartMb) &&
                postGcStartMb >= 0 &&
                Number.isInteger(startFrame) &&
                startFrame >= 0 &&
                Number.isSafeInteger(startTide) &&
                startTide >= 1 &&
                !cdpHeapTimeline.some((sample) => sample.frame === startFrame)
              ) {
                cdpHeapTimeline.push({
                  frame: startFrame,
                  tide: startTide,
                  usedMb: postGcStartMb,
                });
                cdpWarmupTimelineFrame = startFrame;
              }
            }
            await cdp.evaluate('window.__playtestResume()');
          });
          screenshotQueue.catch((err) => {
            finishErr(err instanceof Error ? err : new Error(String(err)));
          });
          return;
        }

        if (msg.type === 'steady-baseline') {
          // [R68-1] Capture post-hydration steady-state post-GC heap once on first return to
          // combat after upgrade without altering cdpHeapTimeline's 2-point [warmupStart, end] contract.
          const steadyFrame = msg.frame;
          screenshotQueue = screenshotQueue.then(async () => {
            if (settled) {
              return;
            }
            const postGcSteadyMb = await collectPostGcHeapMb(cdp);
            if (settled) {
              return;
            }
            if (postGcSteadyMb !== null && cdpPostGcSteadyStartMb === null) {
              cdpPostGcSteadyStartMb = postGcSteadyMb;
              cdpPostGcSteadyStartFrame = steadyFrame;
            }
            await cdp.evaluate('window.__playtestResume()');
          });
          screenshotQueue.catch((err) => {
            finishErr(err instanceof Error ? err : new Error(String(err)));
          });
          return;
        }

        if (msg.type === 'end-phase-enter') {
          // [R29-D3-1/R29-R2-P2-1/R65-1] Capture pre-settlement pre-GC & post-GC heap inside the
          // end-phase pause window so cdpHeapTimeline stays strictly post-GC, ordered, and race-free.
          const endFrame = msg.frame;
          const endTide = resolveBridgeTide(msg.tide);
          screenshotQueue = screenshotQueue.then(async () => {
            const snap = await captureEndPhaseHeapSnapshot({
              isSettled: () => settled,
              drainPendingHeapSamples: noopDrainHeapSamples,
              endFrame,
              endTide,
              cdpHeapTimeline,
              readHeapUsedMb: async () => (await readCdpHeapMetricsMb(cdp)).usedMb,
              readHeapMetricsMb: () => readCdpHeapMetricsMb(cdp),
              collectPostGcMb: () => collectPostGcHeapMb(cdp),
              warmupStartFrame: cdpWarmupTimelineFrame,
              timelineSampleMode: 'post-gc',
            });
            if (!settled) {
              endPhaseHeap.recordAttempt(snap);
              await cdp.evaluate('window.__playtestResume()');
            }
          });
          screenshotQueue.catch((err) => {
            finishErr(err instanceof Error ? err : new Error(String(err)));
          });
          return;
        }

        if (msg.type === 'progress') {
          // [R62-6] Never inject unpaused CDP Performance.getMetrics during live combat frames:
          // V8 heap stat collection executes on the renderer main thread without a pause window,
          // polluting rafDtMs/combatWallDurationMs/combatLongTasks and breaking <600 vs >=600
          // frame comparability. Mid-run heap tracking uses synchronous zero-CDP performance.memory
          // (heapTimeline), while CDP heap/GC snapshots run strictly inside paused windows.
          return;
        }

        if (msg.type === 'screenshot') {
          const shotTide = resolveBridgeTide(msg.tide);
          screenshotQueue = screenshotQueue.then(async () => {
            const snap = await handleScreenshotBridgeEvent({
              key: msg.key,
              frame: msg.frame,
              tide: shotTide,
              hasEndPhaseHeapSnapshot: endPhaseHeap.hasAttempted(),
              isSettled: () => settled,
              drainPendingHeapSamples: noopDrainHeapSamples,
              cdpHeapTimeline,
              readHeapMetricsMb: () => readCdpHeapMetricsMb(cdp),
              collectPostGcMb: () => collectPostGcHeapMb(cdp),
              captureScreenshot:
                screenshotDir !== undefined
                  ? async () => {
                      const fileName =
                        options.runLabel !== undefined && options.runLabel.length > 0
                          ? `${options.runLabel}-${msg.key}.png`
                          : `${msg.key}.png`;
                      const filePath = join(screenshotDir, fileName);
                      const shot = await cdp.captureScreenshot(filePath);
                      screenshots.push({
                        key: msg.key,
                        path: filePath,
                        frame: msg.frame,
                        tick: msg.tick,
                        tide: shotTide,
                        phase: msg.phase,
                        bytes: shot.bytes,
                      });
                    }
                  : undefined,
              resume: async () => {
                await cdp.evaluate('window.__playtestResume()');
              },
              warmupStartFrame: cdpWarmupTimelineFrame,
              timelineSampleMode: 'post-gc',
            });
            if (snap !== null) {
              endPhaseHeap.recordAttempt(snap);
            }
          });
          screenshotQueue.catch((err) => {
            finishErr(err instanceof Error ? err : new Error(String(err)));
          });
          return;
        }

        if (msg.type === 'done') {
          doneFrame = msg.frame;
          doneTide = resolveBridgeTide(msg.tide);
          screenshotQueue
            .then(() => {
              finishOk();
            })
            .catch((err) => {
              finishErr(err instanceof Error ? err : new Error(String(err)));
            });
        }
      };

      const onAbort = (): void => {
        const err = abortSignal ? createAbortError(abortSignal) : new Error('Playtest aborted');
        cdp.close();
        finishErr(err);
      };

      cdp.on('Network.requestWillBeSent', onRequestWillBeSent);
      cdp.on('Network.loadingFailed', onLoadingFailed);
      cdp.on('Network.responseReceived', onResponseReceived);
      cdp.on('Runtime.bindingCalled', onBindingCalled);
      const offCdpClose = cdp.onClose((err) => {
        finishErr(new Error(`CDP connection closed unexpectedly during playtest: ${err.message}`));
      });
      const offChromeExit = activeChrome.onExit((code, signal) => {
        finishErr(
          new Error(
            `Headless Chrome exited unexpectedly during playtest (code=${String(code)}, signal=${String(signal)})`,
          ),
        );
      });
      abortSignal?.addEventListener('abort', onAbort, { once: true });

      cleanupRunWatchers = (): void => {
        clearTimeout(overallTimer);
        clearTimeout(bootTimer);
        stopBootNetworkListeners();
        cdp.off('Runtime.bindingCalled', onBindingCalled);
        offCdpClose();
        offChromeExit();
        abortSignal?.removeEventListener('abort', onAbort);
      };

      if (abortSignal?.aborted) {
        onAbort();
      }
    });

    runFinished.catch(() => {
      // Handled by awaiting runFinished or suppressed during early Page.navigate failure
    });

    await cdp.send('Page.navigate', { url });
    await runFinished;

    const { endHeapSnap, rawResult } = await finalizeEndHeapBeforeGetResult({
      hasEndPhaseHeapSnapshot: endPhaseHeap.hasAttempted(),
      doneFrame: doneFrame ?? 0,
      doneTide: resolveBridgeTide(doneTide),
      cdpHeapTimeline,
      readHeapMetricsMb: () => readCdpHeapMetricsMb(cdp),
      collectPostGcMb: () => collectPostGcHeapMb(cdp),
      getResult: () => cdp.evaluate<HarnessResultPayload>('window.__playtestGetResult()'),
      warmupStartFrame: cdpWarmupTimelineFrame,
      timelineSampleMode: 'post-gc',
    });
    if (endHeapSnap !== null) {
      endPhaseHeap.recordAttempt(endHeapSnap);
    }
    if (!rawResult || typeof rawResult !== 'object') {
      throw new Error('Browser harness did not return a valid result payload');
    }
    const runtimeEmulationProbe = await readRuntimeEmulationProbe(cdp, options.mobile);
    const effectiveReducedMotion = resolveEffectiveReducedMotion(
      runtimeEmulationProbe.reducedMotion,
      Object.prototype.hasOwnProperty.call(rawResult, 'observedReducedMotion')
        ? rawResult.observedReducedMotion
        : undefined,
    );
    const cdpHeap = await resolveFinalPreGcCdpHeapMb(endPhaseHeap, () =>
      readCdpHeapMetricsMb(cdp),
    );
    // [R53-6 / R54-10] `finalizeEndHeapBeforeGetResult` unconditionally captures & records an
    // end-phase attempt before `window.__playtestGetResult()` whenever no earlier hook did, so
    // `endPhaseHeap.hasAttempted()` is always true here and neither post-result GC fallback nor
    // post-GC pre-GC-field fallback runs.
    const cdpPostGcEndMb = endPhaseHeap.getPostGcEndMb();
    const cdpPostGcEndFrame = endPhaseHeap.getPostGcEndFrame();
    const cdpRetainedDeltaMb =
      cdpPostGcStartMb !== null && cdpPostGcEndMb !== null
        ? roundMetric(cdpPostGcEndMb - cdpPostGcStartMb, 2)
        : null;
    const cdpLazyHydrationDeltaMb =
      cdpPostGcStartMb !== null && cdpPostGcSteadyStartMb !== null
        ? roundMetric(cdpPostGcSteadyStartMb - cdpPostGcStartMb, 3)
        : null;
    const cdpSteadyRetainedDeltaMb =
      cdpPostGcEndMb !== null && cdpPostGcSteadyStartMb !== null
        ? roundMetric(cdpPostGcEndMb - cdpPostGcSteadyStartMb, 3)
        : null;

    const rafStats = computePercentiles(rawResult.rafDtMs);
    const workStats = computePercentiles(rawResult.frameWorkMs);
    const combatRafStats = computePercentiles(rawResult.combatRafDtMs ?? []);
    const combatWorkStats = computePercentiles(rawResult.combatFrameWorkMs ?? []);
    const simActiveCombatWorkStats = computePercentiles(
      rawResult.simActiveCombatFrameWorkMs ?? rawResult.combatFrameWorkMs ?? [],
    );

    const perfByTide = buildPerfByTide(
      rawResult.combatFrameWorkByTide,
      rawResult.simActiveCombatFrameWorkByTide,
      rawResult.peakConcurrentByTide,
    );

    const wallDurationMs = roundMetric(rawResult.wallDurationMs, 2);
    const combatWallDurationMs = roundMetric(rawResult.combatWallDurationMs ?? rawResult.wallDurationMs, 2);
    const screenshotPauseMs = roundMetric(rawResult.screenshotPauseMs ?? 0, 2);
    const measuredFrames = rawResult.measuredFrames ?? rawResult.renderedFrames;
    const combatFrames = rawResult.combatFrames ?? 0;
    const hitstopFrozenFrames = rawResult.hitstopFrozenFrames ?? 0;
    const hitstopFrozenFrameRatio = computeHitstopFrozenFrameRatio(
      hitstopFrozenFrames,
      combatFrames,
    );
    const effectiveFps =
      wallDurationMs > 0 ? roundMetric((measuredFrames * 1000) / wallDurationMs, 2) : 0;
    const combatEffectiveFps = computeCombatEffectiveFps(
      combatRafStats,
      combatFrames,
      measuredFrames,
      combatWallDurationMs,
    );

    let heapPeakMb: number | null = null;
    for (let i = 0; i < rawResult.heapSamplesMb.length; i += 1) {
      const sample = rawResult.heapSamplesMb[i];
      if (sample !== undefined && (heapPeakMb === null || sample > heapPeakMb)) {
        heapPeakMb = sample;
      }
    }

    const heapTimeline = rawResult.heapTimeline ?? [];
    // [R26-3.3] Prefer synchronous frame-stamped performance.memory timeline consistently across
    // both stress and normal runs (zero async frame-stamp drift, consistent with heapPeakMb),
    // while preserving explicit cdpHeapSummary alongside heapSummarySource provenance.
    const heapSummarySource =
      heapTimeline.length > 0
        ? ('performance_memory' as const)
        : cdpHeapTimeline.length > 0
          ? ('cdp_timeline' as const)
          : ('none' as const);
    const heapSummary = computeHeapSummary(
      heapSummarySource === 'performance_memory' ? heapTimeline : cdpHeapTimeline,
    );
    const cdpHeapSummary = computeHeapSummary(cdpHeapTimeline);

    const redlineFrames = rawResult.redlineFrames ?? 0;
    const overheatedFrames = rawResult.overheatedFrames ?? 0;
    const redlineFrameRatio = combatFrames > 0 ? roundMetric(redlineFrames / combatFrames, 4) : 0;
    const overheatedFrameRatio =
      combatFrames > 0 ? roundMetric(overheatedFrames / combatFrames, 4) : 0;

    const simTurretId = resolveLiveSimTurretId(rawResult.simTurretId);
    const stressTargetCount = resolveLiveStressTargetCount(rawResult.stressTargetCount);

    const gameplay = {
      outcome: rawResult.outcome,
      turretId: options.turret,
      simTurretId,
      stressTargetCount,
      policy: options.policy,
      requestedSeed: options.seed,
      seed: rawResult.reportedSeed,
      requestedStartTide,
      startTide: rawResult.reportedStartTide ?? null,
      finalTide: rawResult.finalTide,
      finalTick: rawResult.finalTick,
      renderedFrames: rawResult.renderedFrames,
      warmupFrames: rawResult.warmupFrames ?? 0,
      measuredFrames,
      kills: rawResult.kills,
      finalHp: rawResult.finalHp,
      maxHp: rawResult.maxHp,
      lastRunAshEarned: rawResult.lastRunAshEarned ?? null,
      overheatCount: rawResult.overheatCount,
      throttleDownCount: rawResult.throttleDownCount,
      throttleUpCount: rawResult.throttleUpCount,
      observedThrottleChanges: rawResult.observedThrottleChanges,
      combatFrames,
      redlineFrames,
      redlineFrameRatio,
      overheatedFrames,
      overheatedFrameRatio,
      throttleTierFrames: rawResult.throttleTierFrames ?? [0, 0, 0, 0],
      upgradesPickedCount: rawResult.upgradesPicked.length,
      upgradesPicked: rawResult.upgradesPicked,
      appliedUpgrades: rawResult.appliedUpgrades ?? [],
      preAppliedUpgrades: rawResult.preAppliedUpgrades ?? [],
      seenAshlingKinds: rawResult.seenAshlingKinds ?? {},
      offeredCardIds: rawResult.offeredCardIds ?? {},
      unrecognizedAshlingKinds: rawResult.unrecognizedAshlingKinds ?? [],
      unrecognizedOfferedCardIds: rawResult.unrecognizedOfferedCardIds ?? [],
      peakConcurrentByTide: rawResult.peakConcurrentByTide,
      tideTimeline: rawResult.tideTimeline ?? [],
      bossEncountered: rawResult.bossEncountered,
      bossDisplayName: rawResult.bossDisplayName,
      bossEncounters: rawResult.bossEncounters ?? [],
      deathContext: rawResult.deathContext ?? null,
      damageOverlapsPeak: rawResult.damageOverlapsPeak,
      consoleErrorCount: consoleErrors.length,
      metaLoadStatus: rawResult.metaLoadStatus,
      selectedTurretConfirmed: rawResult.selectedTurretConfirmed,
      unlockedCardCount: rawResult.unlockedCardCount ?? null,
    };

    const report: PlaytestRunReport = {
      schemaVersion: 1,
      timestampIso: new Date().toISOString(),
      url,
      mode: options.mode,
      policy: options.policy,
      noHitstop: options.noHitstop,
      ticksPerFrame: options.ticksPerFrame,
      environment: {
        gitCommit: gitMeta.gitCommit,
        gitDirty: gitMeta.gitDirty,
        gameTreeHash: gitMeta.gameTreeHash,
        gameDirty: gitMeta.gameDirty,
        qaHarnessTreeHash: gitMeta.qaHarnessTreeHash,
        qaHarnessDirty: gitMeta.qaHarnessDirty,
        phaserMode,
        phaserSlimHash: viteProvenance.phaserSlimHash,
        viteReusePath: viteProvenance.viteReusePath,
        unlockAllCards: Boolean(options.unlockAllCards) || requestedStartTide !== null,
        startTide: requestedStartTide,
        screenshotsEnabled: screenshotDir !== undefined,
        pace: options.pace,
        policy: options.policy,
        policyVersion,
        chromeFlags: activeChrome.chromeFlags,
        chromeVersion,
        rendererType: rawResult.rendererType ?? 'unknown',
        webglVendor: rawResult.webglVendor ?? null,
        webglRenderer: rawResult.webglRenderer ?? null,
        viewport: {
          width: options.viewportWidth,
          height: options.viewportHeight,
          dpr: options.dpr,
          mobile: options.mobile,
          backingWidth: rawResult.viewportBackingWidth ?? null,
          backingHeight: rawResult.viewportBackingHeight ?? null,
          textResolution: rawResult.textResolution ?? null,
        },
        crossOriginIsolated: Boolean(rawResult.crossOriginIsolated),
        timerResolutionMs: roundMetric(rawResult.timerResolutionMs ?? 0, 4),
        ...(effectiveReducedMotion !== undefined
          ? { reducedMotion: effectiveReducedMotion }
          : {}),
        ...(runtimeEmulationProbe.mobileUserAgent !== undefined
          ? { mobileUserAgent: runtimeEmulationProbe.mobileUserAgent }
          : {}),
        nodeVersion: process.version,
        platform: process.platform,
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, options.mode),
      performance: {
        wallDurationMs,
        combatWallDurationMs,
        screenshotPauseMs,
        warmupFrames: rawResult.warmupFrames ?? 0,
        measuredFrames,
        hitstopFrozenFrames,
        hitstopFrozenFrameRatio,
        effectiveFps,
        combatEffectiveFps,
        rafDtMs: rafStats,
        frameWorkMs: workStats,
        combatRafDtMs: combatRafStats,
        combatFrameWorkMs: combatWorkStats,
        simActiveCombatFrameWorkMs: simActiveCombatWorkStats,
        perfByTide,
        longTaskCount: rawResult.longTaskCount,
        maxLongTaskMs: roundMetric(rawResult.maxLongTaskMs, 2),
        bootLongTaskCount: rawResult.bootLongTaskCount ?? 0,
        bootMaxLongTaskMs: roundMetric(rawResult.bootMaxLongTaskMs ?? 0, 2),
        combatLongTaskCount: rawResult.combatLongTaskCount ?? 0,
        combatMaxLongTaskMs: roundMetric(rawResult.combatMaxLongTaskMs ?? 0, 2),
        combatLongTasks: rawResult.combatLongTasks ?? [],
        heapSamplesMb: rawResult.heapSamplesMb,
        heapTimeline,
        heapPeakMb,
        cdpJsHeapUsedMb: cdpHeap.usedMb,
        cdpJsHeapTotalMb: cdpHeap.totalMb,
        cdpPostGcStartMb,
        cdpPostGcStartFrame,
        cdpPostGcSteadyStartMb,
        cdpPostGcSteadyStartFrame,
        cdpPostGcEndMb,
        cdpPostGcEndFrame,
        cdpRetainedDeltaMb,
        cdpLazyHydrationDeltaMb,
        cdpSteadyRetainedDeltaMb,
        cdpHeapTimeline,
        heapSummarySource,
        heapSummary,
        cdpHeapSummary,
      },
      screenshots,
      consoleErrors,
    };

    try {
      await cdp.send('Browser.close', undefined, 2_000);
    } catch {
      // Chrome process tree will be terminated in finally
    }

    return report;
  } catch (err) {
    if (abortSignal?.aborted) {
      throw createAbortError(abortSignal);
    }
    throw err;
  } finally {
    abortSignal?.removeEventListener('abort', onHandshakeAbort);
    cleanupRunWatchers();
    cdp.close();
    if (chrome !== null) {
      await chrome.stop();
    }
  }
}

export function normalizeRunOptions(
  partial: Partial<PlaytestRunOptions> = {},
): PlaytestRunOptions {
  const mode: PlaytestMode = partial.mode === 'stress' ? 'stress' : 'normal';
  const policy: BotPolicyName = partial.policy === 'dumb' ? 'dumb' : 'tactical';
  const defaultMaxFrames =
    mode === 'stress' ? DEFAULT_STRESS_MAX_FRAMES : DEFAULT_NORMAL_MAX_FRAMES;
  const defaultWarmupFrames =
    mode === 'stress' ? DEFAULT_STRESS_WARMUP_FRAMES : DEFAULT_NORMAL_WARMUP_FRAMES;
  const ticksPerFrame =
    partial.ticksPerFrame !== undefined &&
    Number.isInteger(partial.ticksPerFrame) &&
    partial.ticksPerFrame >= 1 &&
    partial.ticksPerFrame <= 3
      ? partial.ticksPerFrame
      : 1;
  const pace: ChromeFramePace =
    partial.pace === 'fast' || partial.pace === 'uncapped' || partial.pace === 'vsync'
      ? partial.pace
      : mode === 'stress'
        ? 'uncapped'
        : 'fast';
  const mobile = partial.mobile === true;
  // [R67-4] Align mobile programmatic defaults to 390x844@3x portrait when viewport/dpr are omitted.
  const defaultViewportWidth = mobile ? 390 : 1280;
  const defaultViewportHeight = mobile ? 844 : 720;
  const defaultDpr = mobile ? 3 : 1;
  const viewportWidth =
    partial.viewportWidth !== undefined &&
    Number.isInteger(partial.viewportWidth) &&
    partial.viewportWidth >= 320 &&
    partial.viewportWidth <= 7680
      ? partial.viewportWidth
      : defaultViewportWidth;
  const viewportHeight =
    partial.viewportHeight !== undefined &&
    Number.isInteger(partial.viewportHeight) &&
    partial.viewportHeight >= 240 &&
    partial.viewportHeight <= 4320
      ? partial.viewportHeight
      : defaultViewportHeight;
  const dpr =
    partial.dpr !== undefined &&
    Number.isFinite(partial.dpr) &&
    partial.dpr >= 0.5 &&
    partial.dpr <= 4
      ? partial.dpr
      : defaultDpr;
  let startTide: number | null = null;
  if (partial.startTide !== undefined && partial.startTide !== null) {
    if (mode === 'stress') {
      throw new Error('startTide cannot be combined with mode="stress"');
    }
    if (!Number.isInteger(partial.startTide) || partial.startTide < 2 || partial.startTide > 20) {
      throw new Error(
        `Invalid startTide=${String(partial.startTide)}: expected integer in [2, 20]`,
      );
    }
    startTide = partial.startTide;
  }
  if (mode === 'normal' && partial.noHitstop === true) {
    throw new Error(
      'noHitstop=true is only supported in mode="stress" (AshtideScene ignores ?nohitstop in normal mode)',
    );
  }
  const effectiveUnlockAllCards = startTide !== null ? true : partial.unlockAllCards;

  return {
    turret: partial.turret ?? 'ashrain',
    seed: (partial.seed ?? 20261129) >>> 0,
    mode,
    policy,
    // [C3-3] Default stress runs to noHitstop=true so measured stress frames are 100% active sim load
    // instead of ~12% zero-sim hitstop-frozen frames. Allow explicit noHitstop=false override.
    noHitstop: partial.noHitstop ?? mode === 'stress',
    ...(effectiveUnlockAllCards !== undefined ? { unlockAllCards: effectiveUnlockAllCards } : {}),
    startTide,
    maxFrames:
      partial.maxFrames !== undefined &&
      Number.isInteger(partial.maxFrames) &&
      partial.maxFrames > 0
        ? partial.maxFrames
        : defaultMaxFrames,
    warmupFrames:
      partial.warmupFrames !== undefined &&
      Number.isInteger(partial.warmupFrames) &&
      partial.warmupFrames >= 0
        ? partial.warmupFrames
        : defaultWarmupFrames,
    ticksPerFrame,
    pace,
    viewportWidth,
    viewportHeight,
    dpr,
    mobile,
    ...(partial.screenshotDir !== undefined ? { screenshotDir: partial.screenshotDir } : {}),
    port: partial.port ?? DEFAULT_PLAYTEST_PORT,
    ...(partial.chromePath !== undefined ? { chromePath: partial.chromePath } : {}),
    tmpRoot: partial.tmpRoot ?? DEFAULT_TMP_ROOT,
    ...(partial.runLabel !== undefined ? { runLabel: partial.runLabel } : {}),
    timeoutMs: sanitizeRunTimeoutMs(partial.timeoutMs, DEFAULT_RUN_TIMEOUT_MS),
  };
}

/**
 * Runs a single isolated headless-Chrome CDP playtest session, managing Vite on `options.port`
 * cleanly and tearing down all child processes and temporary profiles on exit or interrupt.
 */
export async function runPlaytest(
  partialOptions: Partial<PlaytestRunOptions> = {},
): Promise<PlaytestRunReport> {
  const options = normalizeRunOptions(partialOptions);
  const projectRoot = getProjectRoot();
  let vite: ViteServerHandle | null = null;
  const abortController = new AbortController();

  const onSigInt = (): void => {
    if (!abortController.signal.aborted) {
      abortController.abort(new Error('Playtest interrupted by SIGINT'));
    }
  };
  const onSigTerm = (): void => {
    if (!abortController.signal.aborted) {
      abortController.abort(new Error('Playtest interrupted by SIGTERM'));
    }
  };
  process.on('SIGINT', onSigInt);
  process.on('SIGTERM', onSigTerm);

  try {
    vite = await ensureViteServer(projectRoot, options.port, abortController.signal);
    return await executeIsolatedChromeRun(
      options,
      vite.baseUrl,
      vite.phaserMode,
      resolveViteEnvironmentProvenance(vite),
      projectRoot,
      abortController.signal,
    );
  } finally {
    process.off('SIGINT', onSigInt);
    process.off('SIGTERM', onSigTerm);
    if (vite !== null) {
      await vite.stop();
    }
  }
}

export type DeterminismExpectedOptions = Partial<PlaytestRunOptions> & {
  readonly screenshotsEnabled?: boolean;
};

export type BuildDeterminismVerificationOptions = Pick<
  PlaytestRunOptions,
  'turret' | 'seed' | 'mode'
> &
  Omit<DeterminismExpectedOptions, 'turret' | 'seed' | 'mode'> & {
    readonly allowNormalTimeout?: boolean;
  };

let cachedExpectedPolicyVersions: Readonly<Record<BotPolicyName, string>> | null = null;

function getExpectedPolicyVersion(policy: BotPolicyName): string {
  if (cachedExpectedPolicyVersions === null) {
    const rt = createBotPolicyRuntime();
    cachedExpectedPolicyVersions = {
      tactical: rt.getPolicyVersion('tactical'),
      dumb: rt.getPolicyVersion('dumb'),
    };
  }
  return cachedExpectedPolicyVersions[policy];
}

function isPlainRecordObject(v: unknown): v is Record<string, unknown> {
  return v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v);
}

function readOwnRecordValue(obj: Record<string, unknown> | null, key: string): unknown {
  return obj !== null && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function hasOwnDefinedRecordValue(obj: Record<string, unknown> | null, key: string): boolean {
  return (
    obj !== null &&
    Object.prototype.hasOwnProperty.call(obj, key) &&
    obj[key] !== undefined
  );
}

function formatDeterminismScalar(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (
    typeof v === 'string' ||
    typeof v === 'number' ||
    typeof v === 'boolean' ||
    typeof v === 'bigint'
  ) {
    return String(v);
  }
  if (typeof v === 'symbol') return v.toString();
  return Array.isArray(v) ? '[array]' : `[${typeof v}]`;
}

/**
 * [R102-6] Resolves the full effective expected run-option set from a normalized
 * `PlaytestRunOptions` object so determinism verification enforces every deterministic
 * configuration axis (including derived `unlockAllCards` and `screenshotsEnabled`).
 */
export function resolveEffectiveDeterminismExpectedOptions(
  normalizedOptions: PlaytestRunOptions,
): DeterminismExpectedOptions {
  const optRec = isPlainRecordObject(normalizedOptions) ? normalizedOptions : null;
  const ownStartTide = readOwnRecordValue(optRec, 'startTide');
  const effectiveStartTide =
    typeof ownStartTide === 'number' && Number.isInteger(ownStartTide) ? ownStartTide : null;
  const ownUnlockAllCards = readOwnRecordValue(optRec, 'unlockAllCards');
  const effectiveUnlockAllCards = ownUnlockAllCards === true || effectiveStartTide !== null;
  const ownScreenshotDir = readOwnRecordValue(optRec, 'screenshotDir');
  const effectiveScreenshotsEnabled =
    typeof ownScreenshotDir === 'string' && ownScreenshotDir.trim().length > 0;
  return {
    turret: readOwnRecordValue(optRec, 'turret') as PlaytestRunOptions['turret'],
    seed: readOwnRecordValue(optRec, 'seed') as PlaytestRunOptions['seed'],
    mode: readOwnRecordValue(optRec, 'mode') as PlaytestRunOptions['mode'],
    policy: readOwnRecordValue(optRec, 'policy') as PlaytestRunOptions['policy'],
    startTide: effectiveStartTide,
    ticksPerFrame: readOwnRecordValue(optRec, 'ticksPerFrame') as PlaytestRunOptions['ticksPerFrame'],
    noHitstop: readOwnRecordValue(optRec, 'noHitstop') as PlaytestRunOptions['noHitstop'],
    unlockAllCards: effectiveUnlockAllCards,
    pace: readOwnRecordValue(optRec, 'pace') as PlaytestRunOptions['pace'],
    mobile: readOwnRecordValue(optRec, 'mobile') as PlaytestRunOptions['mobile'],
    viewportWidth: readOwnRecordValue(optRec, 'viewportWidth') as PlaytestRunOptions['viewportWidth'],
    viewportHeight: readOwnRecordValue(optRec, 'viewportHeight') as PlaytestRunOptions['viewportHeight'],
    dpr: readOwnRecordValue(optRec, 'dpr') as PlaytestRunOptions['dpr'],
    warmupFrames: readOwnRecordValue(optRec, 'warmupFrames') as PlaytestRunOptions['warmupFrames'],
    maxFrames: readOwnRecordValue(optRec, 'maxFrames') as PlaytestRunOptions['maxFrames'],
    screenshotsEnabled: effectiveScreenshotsEnabled,
  };
}

/**
 * [R102-6] Verifies that a run actually executed combat (`combatFrames > 0`, `finalTick > 0`,
 * and `performance.combatFrameWorkMs.count > 0` when `combatFrames > 0`). Even when
 * `allowNormalTimeout: true`, determinism verification must never certify vacuous zero-combat hangs.
 */
export function validateDeterminismObservedCombatExecution(
  rep: PlaytestRunReport,
  label: string,
): readonly string[] {
  const repRec = isPlainRecordObject(rep) ? rep : null;
  if (repRec === null) {
    return [];
  }
  const gRaw = readOwnRecordValue(repRec, 'gameplay');
  const gRec = isPlainRecordObject(gRaw) ? gRaw : null;
  if (gRec === null) {
    return [];
  }
  const pRaw = readOwnRecordValue(repRec, 'performance');
  const pRec = isPlainRecordObject(pRaw) ? pRaw : null;

  const issues: string[] = [];
  const ownCombatFrames = readOwnRecordValue(gRec, 'combatFrames');
  const hasPositiveCombatFrames =
    typeof ownCombatFrames === 'number' &&
    Number.isSafeInteger(ownCombatFrames) &&
    ownCombatFrames > 0;
  if (!hasPositiveCombatFrames) {
    issues.push(
      `${label}: gameplay.combatFrames=${formatDeterminismScalar(ownCombatFrames)} (determinism verification requires combatFrames > 0)`,
    );
  }

  const ownFinalTick = readOwnRecordValue(gRec, 'finalTick');
  const hasPositiveFinalTick =
    typeof ownFinalTick === 'number' &&
    Number.isSafeInteger(ownFinalTick) &&
    ownFinalTick > 0;
  if (!hasPositiveFinalTick) {
    issues.push(
      `${label}: gameplay.finalTick=${formatDeterminismScalar(ownFinalTick)} (determinism verification requires finalTick > 0)`,
    );
  }

  if (hasPositiveCombatFrames) {
    const cfwRaw = readOwnRecordValue(pRec, 'combatFrameWorkMs');
    const cfwRec = isPlainRecordObject(cfwRaw) ? cfwRaw : null;
    const ownCfwCount = readOwnRecordValue(cfwRec, 'count');
    const hasPositiveCfwCount =
      typeof ownCfwCount === 'number' &&
      Number.isSafeInteger(ownCfwCount) &&
      ownCfwCount > 0;
    if (!hasPositiveCfwCount) {
      issues.push(
        `${label}: performance.combatFrameWorkMs.count=${formatDeterminismScalar(ownCfwCount)} (must be > 0 when combatFrames=${ownCombatFrames} > 0)`,
      );
    }
  }

  return issues;
}

/**
 * [R102-6] Verifies that both `run1` and `run2` match every own-property option present on
 * `options` (prototype-pollution safe). When `requireCoreOptions` is true (used by
 * `buildDeterminismVerificationReport`), `turret`, `seed`, and `mode` are always enforced;
 * all other run options are enforced strictly when present as own defined properties.
 */
export function collectDeterminismExpectedOptionMismatches(
  options: unknown,
  run1: PlaytestRunReport,
  run2: PlaytestRunReport,
  config?: { readonly requireCoreOptions?: boolean },
): readonly DeterminismMismatch[] {
  const requireCoreOptions =
    readOwnRecordValue(isPlainRecordObject(config) ? config : null, 'requireCoreOptions') === true;
  const optRec = isPlainRecordObject(options) ? options : null;
  const mismatches: DeterminismMismatch[] = [];

  const r1Rec = isPlainRecordObject(run1) ? run1 : null;
  const r2Rec = isPlainRecordObject(run2) ? run2 : null;
  const g1Raw = readOwnRecordValue(r1Rec, 'gameplay');
  const g2Raw = readOwnRecordValue(r2Rec, 'gameplay');
  const g1Rec = isPlainRecordObject(g1Raw) ? g1Raw : null;
  const g2Rec = isPlainRecordObject(g2Raw) ? g2Raw : null;
  const e1Raw = readOwnRecordValue(r1Rec, 'environment');
  const e2Raw = readOwnRecordValue(r2Rec, 'environment');
  const e1Rec = isPlainRecordObject(e1Raw) ? e1Raw : null;
  const e2Rec = isPlainRecordObject(e2Raw) ? e2Raw : null;
  const p1Raw = readOwnRecordValue(r1Rec, 'performance');
  const p2Raw = readOwnRecordValue(r2Rec, 'performance');
  const p1Rec = isPlainRecordObject(p1Raw) ? p1Raw : null;
  const p2Rec = isPlainRecordObject(p2Raw) ? p2Raw : null;
  const vp1Raw = readOwnRecordValue(e1Rec, 'viewport');
  const vp2Raw = readOwnRecordValue(e2Rec, 'viewport');
  const vp1Rec = isPlainRecordObject(vp1Raw) ? vp1Raw : null;
  const vp2Rec = isPlainRecordObject(vp2Raw) ? vp2Raw : null;

  const optMode = readOwnRecordValue(optRec, 'mode');
  const validOptMode = optMode === 'normal' || optMode === 'stress';

  if (requireCoreOptions || hasOwnDefinedRecordValue(optRec, 'turret')) {
    const optTurret = readOwnRecordValue(optRec, 'turret');
    const validOptTurret = isSupportedPlaytestTurret(optTurret);
    const r1Turret = readOwnRecordValue(g1Rec, 'turretId');
    const r2Turret = readOwnRecordValue(g2Rec, 'turretId');
    const r1TurretMatch = validOptTurret && r1Turret === optTurret;
    const r2TurretMatch = validOptTurret && r2Turret === optTurret;
    if (!validOptTurret || !r1TurretMatch || !r2TurretMatch) {
      mismatches.push({
        field: 'options.turret',
        run1: r1TurretMatch
          ? r1Turret
          : `<expected-${formatDeterminismScalar(optTurret)}:${formatDeterminismScalar(r1Turret)}>`,
        run2: r2TurretMatch
          ? r2Turret
          : `<expected-${formatDeterminismScalar(optTurret)}:${formatDeterminismScalar(r2Turret)}>`,
      });
    }
  }

  if (requireCoreOptions || hasOwnDefinedRecordValue(optRec, 'seed')) {
    const optSeed = readOwnRecordValue(optRec, 'seed');
    const validOptSeed = isUint32Seed(optSeed);
    const r1ReqSeed = readOwnRecordValue(g1Rec, 'requestedSeed');
    const r1Seed = readOwnRecordValue(g1Rec, 'seed');
    const r2ReqSeed = readOwnRecordValue(g2Rec, 'requestedSeed');
    const r2Seed = readOwnRecordValue(g2Rec, 'seed');
    const r1SeedMatch = validOptSeed && r1ReqSeed === optSeed && r1Seed === optSeed;
    const r2SeedMatch = validOptSeed && r2ReqSeed === optSeed && r2Seed === optSeed;
    if (!validOptSeed || !r1SeedMatch || !r2SeedMatch) {
      mismatches.push({
        field: 'options.seed',
        run1: r1SeedMatch
          ? r1Seed
          : `<expected-${formatDeterminismScalar(optSeed)}:requested=${formatDeterminismScalar(r1ReqSeed)},reported=${formatDeterminismScalar(r1Seed)}>`,
        run2: r2SeedMatch
          ? r2Seed
          : `<expected-${formatDeterminismScalar(optSeed)}:requested=${formatDeterminismScalar(r2ReqSeed)},reported=${formatDeterminismScalar(r2Seed)}>`,
      });
    }
  }

  if (requireCoreOptions || hasOwnDefinedRecordValue(optRec, 'mode')) {
    const r1Mode = readOwnRecordValue(r1Rec, 'mode');
    const r2Mode = readOwnRecordValue(r2Rec, 'mode');
    const r1ModeMatch = validOptMode && r1Mode === optMode;
    const r2ModeMatch = validOptMode && r2Mode === optMode;
    if (!validOptMode || !r1ModeMatch || !r2ModeMatch) {
      mismatches.push({
        field: 'options.mode',
        run1: r1ModeMatch
          ? r1Mode
          : `<expected-${formatDeterminismScalar(optMode)}:${formatDeterminismScalar(r1Mode)}>`,
        run2: r2ModeMatch
          ? r2Mode
          : `<expected-${formatDeterminismScalar(optMode)}:${formatDeterminismScalar(r2Mode)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'policy')) {
    const optPolicy = readOwnRecordValue(optRec, 'policy');
    const validOptPolicy = optPolicy === 'tactical' || optPolicy === 'dumb';
    const expectedPolicyVersion = validOptPolicy ? getExpectedPolicyVersion(optPolicy) : null;
    const checkRunPolicy = (
      rRec: Record<string, unknown> | null,
      gRec: Record<string, unknown> | null,
      eRec: Record<string, unknown> | null,
    ): { readonly match: boolean; readonly detail: unknown } => {
      const rPolicy = readOwnRecordValue(rRec, 'policy');
      const gPolicy = readOwnRecordValue(gRec, 'policy');
      const ePolicy = readOwnRecordValue(eRec, 'policy');
      const ePolicyVersion = readOwnRecordValue(eRec, 'policyVersion');
      const match =
        validOptPolicy &&
        rPolicy === optPolicy &&
        gPolicy === optPolicy &&
        ePolicy === optPolicy &&
        ePolicyVersion === expectedPolicyVersion;
      return {
        match,
        detail: match
          ? `${optPolicy}(${expectedPolicyVersion})`
          : `<expected-${formatDeterminismScalar(optPolicy)}(${formatDeterminismScalar(expectedPolicyVersion)}):report=${formatDeterminismScalar(rPolicy)},gameplay=${formatDeterminismScalar(gPolicy)},env=${formatDeterminismScalar(ePolicy)},version=${formatDeterminismScalar(ePolicyVersion)}>`,
      };
    };
    const r1P = checkRunPolicy(r1Rec, g1Rec, e1Rec);
    const r2P = checkRunPolicy(r2Rec, g2Rec, e2Rec);
    if (!validOptPolicy || !r1P.match || !r2P.match) {
      mismatches.push({
        field: 'options.policy',
        run1: r1P.detail,
        run2: r2P.detail,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'startTide')) {
    const optStartTide = readOwnRecordValue(optRec, 'startTide');
    const validOptStartTide =
      (optStartTide === null ||
        (typeof optStartTide === 'number' &&
          Number.isInteger(optStartTide) &&
          optStartTide >= 2 &&
          optStartTide <= 20)) &&
      !(validOptMode && optMode === 'stress' && optStartTide !== null);
    const checkRunStartTide = (
      gRec: Record<string, unknown> | null,
      eRec: Record<string, unknown> | null,
    ): { readonly match: boolean; readonly detail: unknown } => {
      const hasOwnE = eRec !== null && Object.prototype.hasOwnProperty.call(eRec, 'startTide');
      const hasOwnGReq =
        gRec !== null && Object.prototype.hasOwnProperty.call(gRec, 'requestedStartTide');
      const hasOwnG = gRec !== null && Object.prototype.hasOwnProperty.call(gRec, 'startTide');
      const eSt = hasOwnE ? eRec['startTide'] : undefined;
      const gReqSt = hasOwnGReq ? gRec['requestedStartTide'] : undefined;
      const gSt = hasOwnG ? gRec['startTide'] : undefined;
      const match =
        validOptStartTide &&
        hasOwnE &&
        hasOwnGReq &&
        hasOwnG &&
        eSt === optStartTide &&
        gReqSt === optStartTide &&
        gSt === optStartTide;
      return {
        match,
        detail: match
          ? optStartTide
          : `<expected-${formatDeterminismScalar(optStartTide)}:env=${formatDeterminismScalar(eSt)},requested=${formatDeterminismScalar(gReqSt)},reported=${formatDeterminismScalar(gSt)}>`,
      };
    };
    const r1St = checkRunStartTide(g1Rec, e1Rec);
    const r2St = checkRunStartTide(g2Rec, e2Rec);
    if (!validOptStartTide || !r1St.match || !r2St.match) {
      mismatches.push({
        field: 'options.startTide',
        run1: r1St.detail,
        run2: r2St.detail,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'ticksPerFrame')) {
    const optTpf = readOwnRecordValue(optRec, 'ticksPerFrame');
    const validOptTpf =
      typeof optTpf === 'number' && Number.isInteger(optTpf) && optTpf >= 1 && optTpf <= 3;
    const r1Tpf = readOwnRecordValue(r1Rec, 'ticksPerFrame');
    const r2Tpf = readOwnRecordValue(r2Rec, 'ticksPerFrame');
    const r1Match = validOptTpf && r1Tpf === optTpf;
    const r2Match = validOptTpf && r2Tpf === optTpf;
    if (!validOptTpf || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.ticksPerFrame',
        run1: r1Match
          ? r1Tpf
          : `<expected-${formatDeterminismScalar(optTpf)}:${formatDeterminismScalar(r1Tpf)}>`,
        run2: r2Match
          ? r2Tpf
          : `<expected-${formatDeterminismScalar(optTpf)}:${formatDeterminismScalar(r2Tpf)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'noHitstop')) {
    const optNoHitstop = readOwnRecordValue(optRec, 'noHitstop');
    const validOptNoHitstop =
      typeof optNoHitstop === 'boolean' &&
      !(validOptMode && optMode === 'normal' && optNoHitstop === true);
    const r1Nh = readOwnRecordValue(r1Rec, 'noHitstop');
    const r2Nh = readOwnRecordValue(r2Rec, 'noHitstop');
    const r1Match = validOptNoHitstop && r1Nh === optNoHitstop;
    const r2Match = validOptNoHitstop && r2Nh === optNoHitstop;
    if (!validOptNoHitstop || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.noHitstop',
        run1: r1Match
          ? r1Nh
          : `<expected-${formatDeterminismScalar(optNoHitstop)}:${formatDeterminismScalar(r1Nh)}>`,
        run2: r2Match
          ? r2Nh
          : `<expected-${formatDeterminismScalar(optNoHitstop)}:${formatDeterminismScalar(r2Nh)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'unlockAllCards')) {
    const optUnlock = readOwnRecordValue(optRec, 'unlockAllCards');
    const validOptUnlock = typeof optUnlock === 'boolean';
    const r1Unlock = readOwnRecordValue(e1Rec, 'unlockAllCards');
    const r2Unlock = readOwnRecordValue(e2Rec, 'unlockAllCards');
    const r1Match = validOptUnlock && r1Unlock === optUnlock;
    const r2Match = validOptUnlock && r2Unlock === optUnlock;
    if (!validOptUnlock || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.unlockAllCards',
        run1: r1Match
          ? r1Unlock
          : `<expected-${formatDeterminismScalar(optUnlock)}:${formatDeterminismScalar(r1Unlock)}>`,
        run2: r2Match
          ? r2Unlock
          : `<expected-${formatDeterminismScalar(optUnlock)}:${formatDeterminismScalar(r2Unlock)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'pace')) {
    const optPace = readOwnRecordValue(optRec, 'pace');
    const validOptPace = optPace === 'fast' || optPace === 'uncapped' || optPace === 'vsync';
    const r1Pace = readOwnRecordValue(e1Rec, 'pace');
    const r2Pace = readOwnRecordValue(e2Rec, 'pace');
    const r1Match = validOptPace && r1Pace === optPace;
    const r2Match = validOptPace && r2Pace === optPace;
    if (!validOptPace || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.pace',
        run1: r1Match
          ? r1Pace
          : `<expected-${formatDeterminismScalar(optPace)}:${formatDeterminismScalar(r1Pace)}>`,
        run2: r2Match
          ? r2Pace
          : `<expected-${formatDeterminismScalar(optPace)}:${formatDeterminismScalar(r2Pace)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'mobile')) {
    const optMobile = readOwnRecordValue(optRec, 'mobile');
    const validOptMobile = typeof optMobile === 'boolean';
    const readOwnViewportMobile = (
      vpRec: Record<string, unknown> | null,
    ): { readonly valid: boolean; readonly value: boolean; readonly raw: unknown } => {
      if (vpRec === null) {
        return { valid: false, value: false, raw: undefined };
      }
      if (!Object.prototype.hasOwnProperty.call(vpRec, 'mobile')) {
        return { valid: true, value: false, raw: undefined };
      }
      const raw = vpRec['mobile'];
      if (raw === undefined) {
        return { valid: true, value: false, raw: undefined };
      }
      if (typeof raw === 'boolean') {
        return { valid: true, value: raw, raw };
      }
      return { valid: false, value: false, raw };
    };
    const m1 = readOwnViewportMobile(vp1Rec);
    const m2 = readOwnViewportMobile(vp2Rec);
    const r1Match = validOptMobile && m1.valid && m1.value === optMobile;
    const r2Match = validOptMobile && m2.valid && m2.value === optMobile;
    if (!validOptMobile || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.mobile',
        run1: r1Match
          ? m1.value
          : `<expected-${formatDeterminismScalar(optMobile)}:${m1.valid ? String(m1.value) : formatDeterminismScalar(m1.raw)}>`,
        run2: r2Match
          ? m2.value
          : `<expected-${formatDeterminismScalar(optMobile)}:${m2.valid ? String(m2.value) : formatDeterminismScalar(m2.raw)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'viewportWidth')) {
    const optWidth = readOwnRecordValue(optRec, 'viewportWidth');
    const validOptWidth =
      typeof optWidth === 'number' &&
      Number.isInteger(optWidth) &&
      optWidth >= 320 &&
      optWidth <= 7680;
    const r1Width = readOwnRecordValue(vp1Rec, 'width');
    const r2Width = readOwnRecordValue(vp2Rec, 'width');
    const r1Match = validOptWidth && vp1Rec !== null && r1Width === optWidth;
    const r2Match = validOptWidth && vp2Rec !== null && r2Width === optWidth;
    if (!validOptWidth || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.viewportWidth',
        run1: r1Match
          ? r1Width
          : `<expected-${formatDeterminismScalar(optWidth)}:${formatDeterminismScalar(r1Width)}>`,
        run2: r2Match
          ? r2Width
          : `<expected-${formatDeterminismScalar(optWidth)}:${formatDeterminismScalar(r2Width)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'viewportHeight')) {
    const optHeight = readOwnRecordValue(optRec, 'viewportHeight');
    const validOptHeight =
      typeof optHeight === 'number' &&
      Number.isInteger(optHeight) &&
      optHeight >= 240 &&
      optHeight <= 4320;
    const r1Height = readOwnRecordValue(vp1Rec, 'height');
    const r2Height = readOwnRecordValue(vp2Rec, 'height');
    const r1Match = validOptHeight && vp1Rec !== null && r1Height === optHeight;
    const r2Match = validOptHeight && vp2Rec !== null && r2Height === optHeight;
    if (!validOptHeight || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.viewportHeight',
        run1: r1Match
          ? r1Height
          : `<expected-${formatDeterminismScalar(optHeight)}:${formatDeterminismScalar(r1Height)}>`,
        run2: r2Match
          ? r2Height
          : `<expected-${formatDeterminismScalar(optHeight)}:${formatDeterminismScalar(r2Height)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'dpr')) {
    const optDpr = readOwnRecordValue(optRec, 'dpr');
    const validOptDpr =
      typeof optDpr === 'number' && Number.isFinite(optDpr) && optDpr >= 0.5 && optDpr <= 4;
    const r1Dpr = readOwnRecordValue(vp1Rec, 'dpr');
    const r2Dpr = readOwnRecordValue(vp2Rec, 'dpr');
    const r1Match =
      validOptDpr && vp1Rec !== null && typeof r1Dpr === 'number' && Number.isFinite(r1Dpr) && r1Dpr === optDpr;
    const r2Match =
      validOptDpr && vp2Rec !== null && typeof r2Dpr === 'number' && Number.isFinite(r2Dpr) && r2Dpr === optDpr;
    if (!validOptDpr || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.dpr',
        run1: r1Match
          ? r1Dpr
          : `<expected-${formatDeterminismScalar(optDpr)}:${formatDeterminismScalar(r1Dpr)}>`,
        run2: r2Match
          ? r2Dpr
          : `<expected-${formatDeterminismScalar(optDpr)}:${formatDeterminismScalar(r2Dpr)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'warmupFrames')) {
    const optWarmup = readOwnRecordValue(optRec, 'warmupFrames');
    const validOptWarmup =
      typeof optWarmup === 'number' && Number.isSafeInteger(optWarmup) && optWarmup >= 0;
    const g1Warmup = readOwnRecordValue(g1Rec, 'warmupFrames');
    const p1Warmup = readOwnRecordValue(p1Rec, 'warmupFrames');
    const g2Warmup = readOwnRecordValue(g2Rec, 'warmupFrames');
    const p2Warmup = readOwnRecordValue(p2Rec, 'warmupFrames');
    const r1Match = validOptWarmup && g1Warmup === optWarmup && p1Warmup === optWarmup;
    const r2Match = validOptWarmup && g2Warmup === optWarmup && p2Warmup === optWarmup;
    if (!validOptWarmup || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.warmupFrames',
        run1: r1Match
          ? g1Warmup
          : `<expected-${formatDeterminismScalar(optWarmup)}:gameplay=${formatDeterminismScalar(g1Warmup)},performance=${formatDeterminismScalar(p1Warmup)}>`,
        run2: r2Match
          ? g2Warmup
          : `<expected-${formatDeterminismScalar(optWarmup)}:gameplay=${formatDeterminismScalar(g2Warmup)},performance=${formatDeterminismScalar(p2Warmup)}>`,
      });
    }
  }

  if (hasOwnDefinedRecordValue(optRec, 'maxFrames')) {
    const optMaxFrames = readOwnRecordValue(optRec, 'maxFrames');
    const validOptMaxFrames =
      typeof optMaxFrames === 'number' &&
      Number.isSafeInteger(optMaxFrames) &&
      optMaxFrames > 0;
    const checkRunMaxFrames = (
      gRec: Record<string, unknown> | null,
      pRec: Record<string, unknown> | null,
    ): { readonly match: boolean; readonly detail: unknown } => {
      const outcome = readOwnRecordValue(gRec, 'outcome');
      const gMeasured = readOwnRecordValue(gRec, 'measuredFrames');
      const pMeasured = readOwnRecordValue(pRec, 'measuredFrames');
      const validMeasured =
        typeof gMeasured === 'number' &&
        Number.isSafeInteger(gMeasured) &&
        gMeasured >= 0 &&
        pMeasured === gMeasured;
      const match =
        validOptMaxFrames &&
        validMeasured &&
        (outcome === 'timeout' || outcome === 'stress_complete'
          ? gMeasured === optMaxFrames
          : outcome === 'victory' || outcome === 'defeat'
            ? gMeasured <= optMaxFrames
            : false);
      return {
        match,
        detail: match
          ? gMeasured
          : `<expected-maxFrames=${formatDeterminismScalar(optMaxFrames)}:outcome=${formatDeterminismScalar(outcome)},gameplay=${formatDeterminismScalar(gMeasured)},performance=${formatDeterminismScalar(pMeasured)}>`,
      };
    };
    const r1Mf = checkRunMaxFrames(g1Rec, p1Rec);
    const r2Mf = checkRunMaxFrames(g2Rec, p2Rec);
    if (!validOptMaxFrames || !r1Mf.match || !r2Mf.match) {
      mismatches.push({
        field: 'options.maxFrames',
        run1: r1Mf.detail,
        run2: r2Mf.detail,
      });
    }
  }

  const hasOptScreenshotsEnabled = hasOwnDefinedRecordValue(optRec, 'screenshotsEnabled');
  const hasOptScreenshotDir = hasOwnDefinedRecordValue(optRec, 'screenshotDir');
  if (hasOptScreenshotsEnabled || hasOptScreenshotDir) {
    const rawOptSe = readOwnRecordValue(optRec, 'screenshotsEnabled');
    const rawOptSd = readOwnRecordValue(optRec, 'screenshotDir');
    const validSe = !hasOptScreenshotsEnabled || typeof rawOptSe === 'boolean';
    const validSd = !hasOptScreenshotDir || typeof rawOptSd === 'string';
    const derivedFromDir = typeof rawOptSd === 'string' && rawOptSd.trim().length > 0;
    const consistentBoth =
      !hasOptScreenshotsEnabled || !hasOptScreenshotDir || rawOptSe === derivedFromDir;
    const validExpectedSe = validSe && validSd && consistentBoth;
    const expectedSe = hasOptScreenshotsEnabled ? rawOptSe : derivedFromDir;
    const r1Se = readOwnRecordValue(e1Rec, 'screenshotsEnabled');
    const r2Se = readOwnRecordValue(e2Rec, 'screenshotsEnabled');
    const r1Match = validExpectedSe && r1Se === expectedSe;
    const r2Match = validExpectedSe && r2Se === expectedSe;
    if (!validExpectedSe || !r1Match || !r2Match) {
      mismatches.push({
        field: 'options.screenshotsEnabled',
        run1: r1Match
          ? r1Se
          : `<expected-${validExpectedSe ? formatDeterminismScalar(expectedSe) : 'invalid'}:${formatDeterminismScalar(r1Se)}>`,
        run2: r2Match
          ? r2Se
          : `<expected-${validExpectedSe ? formatDeterminismScalar(expectedSe) : 'invalid'}:${formatDeterminismScalar(r2Se)}>`,
      });
    }
  }

  return mismatches;
}

/**
 * [R83-2 / R85-2 / R98-3 / R102-6] Builds a DeterminismVerificationReport combining `compareDeterminism`
 * with single-run core provenance/HP/simActive/throttle/timerResolutionMs checks, observed combat execution
 * (`combatFrames > 0 && finalTick > 0` even with `allowNormalTimeout: true`), and full requested option
 * parity so paired invalid, zero-combat, timed-out (unless own `allowNormalTimeout: true`), or drifted runs
 * never report `verified: true`.
 */
export function buildDeterminismVerificationReport(
  options: BuildDeterminismVerificationOptions,
  run1: PlaytestRunReport,
  run2: PlaytestRunReport,
): DeterminismVerificationReport {
  const optRec = isPlainRecordObject(options) ? options : null;
  const allowNormalTimeout = readOwnRecordValue(optRec, 'allowNormalTimeout') === true;

  const mismatches: DeterminismMismatch[] = [...compareDeterminism(run1, run2)];
  const collectSingleRunValidityIssues = (
    rep: PlaytestRunReport,
    label: string,
  ): readonly string[] => {
    const collected: string[] = [];
    const pushUnique = (list: readonly string[]): void => {
      for (let i = 0; i < list.length; i += 1) {
        const msg = list[i]!;
        if (!collected.includes(msg)) {
          collected.push(msg);
        }
      }
    };
    pushUnique(
      validateCoreSingleRunProvenance(rep, label, {
        allowNormalTimeout,
        allowDirty: false,
        enforcePerfByTideSum: true,
      }),
    );
    pushUnique(validateDeterminismObservedCombatExecution(rep, label));
    pushUnique(validateOutcomeHpBounds(rep, label, { enforceDefeatZeroHp: true }));
    pushUnique(validateSimActiveCombatFrameWorkMs(rep, label));
    pushUnique(validateThrottleAndRedlineConsistency(rep, label));
    const repRec = isPlainRecordObject(rep) ? rep : null;
    const rawEnv = readOwnRecordValue(repRec, 'environment');
    const envRec = isPlainRecordObject(rawEnv) ? rawEnv : null;
    if (envRec !== null) {
      const ownCoi = readOwnRecordValue(envRec, 'crossOriginIsolated');
      const ownTimerRes = readOwnRecordValue(envRec, 'timerResolutionMs');
      if (!isValidTimerResolutionMs(ownCoi, ownTimerRes)) {
        pushUnique([
          `${label}: environment.timerResolutionMs=${formatDeterminismScalar(ownTimerRes)} invalid for crossOriginIsolated=${formatDeterminismScalar(ownCoi)}`,
        ]);
      }
    }
    return collected;
  };
  const run1Issues = collectSingleRunValidityIssues(run1, 'run1');
  if (run1Issues.length > 0) {
    mismatches.push({ field: 'run1.provenance', run1: run1Issues, run2: null });
  }
  const run2Issues = collectSingleRunValidityIssues(run2, 'run2');
  if (run2Issues.length > 0) {
    mismatches.push({ field: 'run2.provenance', run1: null, run2: run2Issues });
  }

  mismatches.push(
    ...collectDeterminismExpectedOptionMismatches(options, run1, run2, {
      requireCoreOptions: true,
    }),
  );

  const optTurret = readOwnRecordValue(optRec, 'turret');
  const optSeed = readOwnRecordValue(optRec, 'seed');
  const optMode = readOwnRecordValue(optRec, 'mode');
  const validOptTurret = isSupportedPlaytestTurret(optTurret);
  const validOptSeed = isUint32Seed(optSeed);
  const validOptMode = optMode === 'normal' || optMode === 'stress';

  return {
    schemaVersion: 1,
    timestampIso: new Date().toISOString(),
    verified: mismatches.length === 0,
    turret: (validOptTurret ? optTurret : '') as TurretId,
    seed: validOptSeed ? optSeed : Number.NaN,
    mode: validOptMode ? optMode : 'normal',
    mismatches,
    run1,
    run2,
  };
}

/**
 * Runs two completely fresh, isolated headless-Chrome runs back-to-back with identical
 * turret & seed configuration and verifies 100% identical deterministic gameplay metrics.
 */
export async function runDeterminismVerification(
  partialOptions: Partial<PlaytestRunOptions> & { readonly allowNormalTimeout?: boolean } = {},
): Promise<DeterminismVerificationReport> {
  const safePartialOptions: Partial<PlaytestRunOptions> = isPlainRecordObject(partialOptions)
    ? (Object.assign(Object.create(null) as Record<string, unknown>, partialOptions) as Partial<PlaytestRunOptions>)
    : (Object.create(null) as Partial<PlaytestRunOptions>);
  const options = normalizeRunOptions(safePartialOptions);
  const allowNormalTimeout =
    isPlainRecordObject(partialOptions) &&
    readOwnRecordValue(partialOptions, 'allowNormalTimeout') === true;
  const projectRoot = getProjectRoot();
  let vite: ViteServerHandle | null = null;
  const abortController = new AbortController();

  const onSigInt = (): void => {
    if (!abortController.signal.aborted) {
      abortController.abort(new Error('Playtest determinism verification interrupted by SIGINT'));
    }
  };
  const onSigTerm = (): void => {
    if (!abortController.signal.aborted) {
      abortController.abort(new Error('Playtest determinism verification interrupted by SIGTERM'));
    }
  };
  process.on('SIGINT', onSigInt);
  process.on('SIGTERM', onSigTerm);

  try {
    vite = await ensureViteServer(projectRoot, options.port, abortController.signal);
    const viteProvenance = resolveViteEnvironmentProvenance(vite);
    const run1 = await executeIsolatedChromeRun(
      { ...options, runLabel: 'run1' },
      vite.baseUrl,
      vite.phaserMode,
      viteProvenance,
      projectRoot,
      abortController.signal,
    );
    const run2 = await executeIsolatedChromeRun(
      { ...options, runLabel: 'run2' },
      vite.baseUrl,
      vite.phaserMode,
      viteProvenance,
      projectRoot,
      abortController.signal,
    );
    return buildDeterminismVerificationReport(
      {
        ...resolveEffectiveDeterminismExpectedOptions(options),
        turret: options.turret,
        seed: options.seed,
        mode: options.mode,
        allowNormalTimeout,
      },
      run1,
      run2,
    );
  } finally {
    process.off('SIGINT', onSigInt);
    process.off('SIGTERM', onSigTerm);
    if (vite !== null) {
      await vite.stop();
    }
  }
}
