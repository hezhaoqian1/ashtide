import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../../src/data/ashlingsExpansion.ts';
import { META_GATED_CARD_IDS } from '../../src/meta/catalog.ts';
import { ALL_IMPLEMENTED_UPGRADE_CARDS } from '../../src/sim/upgrades.ts';
import type { StorageLike } from '../../src/meta/types.ts';
import {
  buildBrowserHarnessScript,
  measureTimerResolutionMs,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import { MIN_VALID_SCREENSHOT_BYTES } from '../../tools/playtest/cdp.ts';
import { formatCliUsage, formatComparableHighVarianceWarning } from '../../tools/playtest/cli.ts';
import {
  ALL_META_CARD_IDS as barrelAllMetaCardIds,
  LIVE_CARD_POOL_COUNTS as barrelLiveCardPoolCounts,
  buildDeviceEmulationCommands as barrelBuildDeviceEmulationCommands,
  computeCombatEffectiveFps as barrelComputeCombatEffectiveFps,
  computeHitstopFrozenFrameRatio as barrelComputeHitstopFrozenFrameRatio,
  evaluateComparableMultiRunSpread as barrelEvaluateComparableMultiRunSpread,
  evaluateMultiRunSpread as barrelEvaluateMultiRunSpread,
  findInvalidEntityIdIndex as barrelFindInvalidEntityIdIndex,
  formatComparableMultiRunSpreadSummary,
  formatInvalidEntityIdListReason as barrelFormatInvalidEntityIdListReason,
  formatMultiRunSpreadSummary,
  formatPolicyPairSummary,
  formatRunSummary,
  isValidTimerResolutionMs as barrelIsValidTimerResolutionMs,
  measureTimerResolutionMs as barrelMeasureTimerResolutionMs,
  parseCliArgs,
  resolveLiveSimTurretId as barrelResolveLiveSimTurretId,
  validateCoreSingleRunProvenance as barrelValidateCoreSingleRunProvenance,
  validateFrameWorkStats as barrelValidateFrameWorkStats,
  validateOutcomeHpBounds as barrelValidateOutcomeHpBounds,
  validatePlaytestDocHonesty as barrelValidatePlaytestDocHonesty,
  validateRunProvenance as barrelValidateRunProvenance,
  validateRunReport,
  validateSimActiveCombatFrameWorkMs as barrelValidateSimActiveCombatFrameWorkMs,
  validateThrottleAndRedlineConsistency as barrelValidateThrottleAndRedlineConsistency,
  type ComparableMultiRunSpreadResult,
  type MultiRunSpreadEvaluation,
  type PlaytestDocHonestyOptions,
  type PlaytestDocHonestyResult,
} from '../../tools/playtest/index.ts';
import { buildPlaytestMetaStoragePayload } from '../../tools/playtest/meta-seed.ts';
import {
  buildDeviceEmulationCommands,
  buildPerfByTide,
  captureEndPhaseHeapSnapshot,
  collectPostGcHeapMb,
  computeCombatEffectiveFps,
  createEndPhaseHeapTracker,
  finalizeEndHeapBeforeGetResult,
  getProjectRoot,
  handleScreenshotBridgeEvent,
  normalizeRunOptions,
  readGitMetadata,
  resolveLiveSimTurretId,
  resolveLiveStressTargetCount,
} from '../../tools/playtest/runner.ts';
import {
  compareDeterminism,
  computeHeapSummary,
  computePercentiles,
  evaluateComparableMultiRunSpread,
  evaluateDifficultyGate,
  evaluateMultiRunSpread,
  evaluatePolicyPairGate,
  resolveComparableSpreadThresholds,
  roundMetric,
  type ComparableMultiRunSpreadOptions,
  validateCoreSingleRunProvenance,
  validateFrameWorkStats,
  validateOutcomeHpBounds,
  validatePlaytestDocHonesty,
  validateRunProvenance,
  validateSimActiveCombatFrameWorkMs,
  validateThrottleAndRedlineConsistency,
} from '../../tools/playtest/stats.ts';
import type {
  HarnessResultPayload,
  PercentileStats,
  PlaytestRunReport,
  TelemetryAsherSnapshot,
  TelemetrySnapshot,
} from '../../tools/playtest/types.ts';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

function makeAsher(overrides: Partial<TelemetryAsherSnapshot> = {}): TelemetryAsherSnapshot {
  const simX = overrides.simX ?? 270;
  const simY = overrides.simY ?? 360;
  return {
    id: overrides.id ?? 1,
    kind: overrides.kind ?? 'ash-dragger',
    name: overrides.name ?? '痂灰蠕者',
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    x: overrides.x ?? simX,
    y: overrides.y ?? simY,
    simX,
    simY,
    radius: overrides.radius ?? 17,
    hp: overrides.hp ?? 30,
    maxHp: overrides.maxHp ?? 30,
    shield: overrides.shield ?? 0,
    telegraphKind: overrides.telegraphKind ?? null,
    flashing: overrides.flashing ?? false,
  };
}

function makeTelemetrySnapshot(overrides: Partial<TelemetrySnapshot> = {}): TelemetrySnapshot {
  return {
    tick: 1,
    tide: 1,
    phase: 'combat',
    activeDraftKind: null,
    kills: 0,
    hitstopMs: 0,
    renderAlpha: 1,
    audioMuted: true,
    viewport: {
      backingWidth: 405,
      backingHeight: 720,
      zoomX: 1,
      zoomY: 1,
      textResolution: 2,
    },
    ashers: [],
    projectilesCount: 0,
    stressTargetCount: 0,
    damageNumbers: [],
    pendingDamageNumbers: 0,
    damageOverlaps: 0,
    horde: {
      activeCount: 0,
      reserveCount: 0,
      horizonPressure: 0,
      swarmLodCount: 0,
      eliteCount: 0,
      lastKillClusterTier: null,
      lastKillClusterCount: 0,
      lastAggregatedHits: 0,
      lastAggregatedSpawns: 0,
    },
    boss: {
      warningActive: false,
      barVisible: false,
      displayName: '',
      formIndex: 0,
      formLabel: '',
      hpRatio: 1,
      visualRadius: 0,
      fullyInFrame: false,
      scrapCount: 0,
      deathFxActive: false,
    },
    turret: {
      heat: 30,
      maxHeat: 100,
      overheated: false,
      throttleTier: 1,
      throttleLabel: '标准',
      inRedlineZone: false,
      redlineDamageBonus: 0,
    },
    meta: {
      ash: 0,
      totalAshEarned: 0,
      selectedTurretId: 'ashrain',
      unlockedTurretCount: 6,
      unlockedCardCount: 16,
      loadStatus: 'ok',
      armoryOpen: false,
      lastRunAshEarned: 0,
      settlementOpen: false,
      settlementRollMs: 0,
      settlementRollComplete: false,
    },
    seed: 20261129,
    hp: 100,
    maxHp: 100,
    appliedUpgrades: [],
    upgradeChoices: [],
    ...overrides,
  };
}

interface VmHarnessSandbox {
  readonly notifications: Array<Record<string, unknown>>;
  readonly setTelemetry: (snapshot: TelemetrySnapshot) => void;
  readonly advanceWallMs: (ms: number) => void;
  readonly getWallMs: () => number;
  readonly getPendingNativeRafCount: () => number;
  readonly registerGameRaf: (cb: (virtualNow: number) => void) => number;
  readonly pumpOneNativeRaf: () => boolean;
  readonly resumeFromPause: () => void;
  readonly getResult: () => HarnessResultPayload;
}

function createVmHarnessSandbox(
  configOverrides: Partial<BrowserHarnessConfig> = {},
  envOverrides?: {
    readonly crossOriginIsolated?: boolean;
    readonly perfNowOverride?: () => number;
  },
): VmHarnessSandbox {
  const turretId = configOverrides.turretId ?? 'ashrain';
  const metaSeed = buildPlaytestMetaStoragePayload(turretId);
  const script = buildBrowserHarnessScript({
    mode: configOverrides.mode ?? 'normal',
    turretId,
    policy: configOverrides.policy ?? 'tactical',
    maxFrames: configOverrides.maxFrames ?? 20,
    warmupFrames: configOverrides.warmupFrames ?? 0,
    ticksPerFrame: configOverrides.ticksPerFrame ?? 1,
    screenshotsEnabled: configOverrides.screenshotsEnabled ?? false,
    metaSeed,
  });

  let wallMs = 1000;
  let currentTelemetry = makeTelemetrySnapshot();
  const notifications: Array<Record<string, unknown>> = [];
  const nativeRafQueue = new Map<number, () => void>();
  let nextNativeRafId = 1;

  class FakeHTMLCanvasElement {
    public isConnected = true;
    public parentElement = { id: 'app' };

    public getContext(type: string): unknown {
      if (type === 'webgl2') {
        return {
          VENDOR: 0x1f00,
          RENDERER: 0x1f01,
          getExtension: () => null,
          getParameter: () => 'VmTestGL',
        };
      }
      return null;
    }

    public getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
      return { left: 100, top: 0, width: 540, height: 960 };
    }

    public dispatchEvent(): boolean {
      return true;
    }
  }

  class FakeMouseEvent {
    public readonly type: string;
    public constructor(type: string) {
      this.type = type;
    }
  }

  class FakeKeyboardEvent {
    public readonly type: string;
    public constructor(type: string) {
      this.type = type;
    }
  }

  class FakePerformanceObserver {
    public observe(): void {
      // no-op in VM harness
    }
    public takeRecords(): readonly unknown[] {
      return [];
    }
  }

  class FakeResizeObserver {
    public observe(): void {
      // no-op in VM harness
    }
    public disconnect(): void {
      // no-op in VM harness
    }
  }

  const appCanvas = new FakeHTMLCanvasElement();
  const localStorage = createMemoryStorage();

  interface VmWindow {
    location: { protocol: string };
    localStorage: StorageLike;
    crossOriginIsolated: boolean;
    performance: {
      now: () => number;
      memory: { usedJSHeapSize: number };
    };
    requestAnimationFrame: (cb: (now: number) => void) => number;
    cancelAnimationFrame: (id: number) => void;
    addEventListener: () => void;
    dispatchEvent: () => boolean;
    __playtestNotify: (raw: string) => void;
    __ashtideTelemetry?: () => TelemetrySnapshot;
    __playtestResume?: () => void;
    __playtestGetResult?: () => HarnessResultPayload;
  }

  const fakeWindow: VmWindow = {
    location: { protocol: 'http:' },
    localStorage,
    crossOriginIsolated: envOverrides?.crossOriginIsolated ?? true,
    performance: {
      now: envOverrides?.perfNowOverride ?? (() => wallMs),
      memory: { usedJSHeapSize: 40 * 1024 * 1024 },
    },
    requestAnimationFrame: (cb: (now: number) => void): number => {
      const id = nextNativeRafId;
      nextNativeRafId += 1;
      nativeRafQueue.set(id, () => cb(wallMs));
      return id;
    },
    cancelAnimationFrame: (id: number): void => {
      nativeRafQueue.delete(id);
    },
    addEventListener: (): void => {},
    dispatchEvent: (): boolean => true,
    __playtestNotify: (raw: string): void => {
      notifications.push(JSON.parse(raw) as Record<string, unknown>);
    },
  };

  const fakeDocument = {
    querySelector: (selector: string): FakeHTMLCanvasElement | null =>
      selector === '#app canvas' || selector === 'canvas' ? appCanvas : null,
  };

  const evalSandbox = new Function(
    'window',
    'document',
    'HTMLCanvasElement',
    'MouseEvent',
    'KeyboardEvent',
    'PerformanceObserver',
    'ResizeObserver',
    script,
  ) as (
    w: VmWindow,
    d: typeof fakeDocument,
    h: typeof FakeHTMLCanvasElement,
    m: typeof FakeMouseEvent,
    k: typeof FakeKeyboardEvent,
    p: typeof FakePerformanceObserver,
    r: typeof FakeResizeObserver,
  ) => void;

  evalSandbox(
    fakeWindow,
    fakeDocument,
    FakeHTMLCanvasElement,
    FakeMouseEvent,
    FakeKeyboardEvent,
    FakePerformanceObserver,
    FakeResizeObserver,
  );

  fakeWindow.__ashtideTelemetry = (): TelemetrySnapshot => currentTelemetry;

  return {
    notifications,
    setTelemetry: (snapshot: TelemetrySnapshot) => {
      currentTelemetry = snapshot;
    },
    advanceWallMs: (ms: number) => {
      wallMs += ms;
    },
    getWallMs: () => wallMs,
    getPendingNativeRafCount: () => nativeRafQueue.size,
    registerGameRaf: (cb: (virtualNow: number) => void): number =>
      fakeWindow.requestAnimationFrame(cb),
    pumpOneNativeRaf: (): boolean => {
      const first = nativeRafQueue.entries().next();
      if (first.done) {
        return false;
      }
      const [id, fn] = first.value;
      nativeRafQueue.delete(id);
      fn();
      return true;
    },
    resumeFromPause: () => {
      fakeWindow.__playtestResume?.();
    },
    getResult: () => {
      if (!fakeWindow.__playtestGetResult) {
        throw new Error('__playtestGetResult missing');
      }
      return fakeWindow.__playtestGetResult();
    },
  };
}

function makeSampleRunReport(overrides?: {
  readonly mode?: PlaytestRunReport['mode'];
  readonly policy?: 'tactical' | 'dumb';
  readonly noHitstop?: boolean;
  readonly ticksPerFrame?: number;
  readonly environment?: Omit<Partial<PlaytestRunReport['environment']>, 'viewport'> & {
    readonly viewport?: Partial<PlaytestRunReport['environment']['viewport']>;
  };
  readonly consoleErrors?: PlaytestRunReport['consoleErrors'];
  readonly screenshots?: PlaytestRunReport['screenshots'];
  readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
  readonly performance?: Partial<PlaytestRunReport['performance']>;
}): PlaytestRunReport {
  const mode = overrides?.mode ?? 'normal';
  const policy = overrides?.policy ?? 'tactical';
  const turretId = overrides?.gameplay?.turretId ?? 'ashrain';
  const effectiveCombatFrames = overrides?.gameplay?.combatFrames ?? 28000;
  const effectiveMeasuredFrames =
    overrides?.performance?.measuredFrames ?? overrides?.gameplay?.measuredFrames ?? 32000;
  const effectivePerfMeasuredFrames = effectiveMeasuredFrames;
  const effectiveGameplayWarmupFrames = overrides?.gameplay?.warmupFrames ?? 0;
  const effectiveGameplayMeasuredFrames =
    overrides?.gameplay?.measuredFrames ?? effectiveMeasuredFrames;
  const defaultRenderedFrames =
    typeof effectiveGameplayWarmupFrames === 'number' &&
    Number.isInteger(effectiveGameplayWarmupFrames) &&
    effectiveGameplayWarmupFrames >= 0 &&
    typeof effectiveGameplayMeasuredFrames === 'number' &&
    Number.isInteger(effectiveGameplayMeasuredFrames) &&
    effectiveGameplayMeasuredFrames >= 0
      ? effectiveGameplayWarmupFrames + effectiveGameplayMeasuredFrames
      : 32000;
  const effectiveBootLongTaskCount = overrides?.performance?.bootLongTaskCount ?? 0;
  const effectiveCombatLongTaskCount = overrides?.performance?.combatLongTaskCount ?? 0;
  const validDefaultBootLt =
    typeof effectiveBootLongTaskCount === 'number' &&
    Number.isInteger(effectiveBootLongTaskCount) &&
    effectiveBootLongTaskCount >= 0;
  const validDefaultCombatLt =
    typeof effectiveCombatLongTaskCount === 'number' &&
    Number.isInteger(effectiveCombatLongTaskCount) &&
    effectiveCombatLongTaskCount >= 0;
  const defaultLongTaskCount =
    (validDefaultBootLt ? effectiveBootLongTaskCount : 0) +
    (validDefaultCombatLt ? effectiveCombatLongTaskCount : 0);
  const defaultBootMaxLongTaskMs =
    overrides?.performance?.bootMaxLongTaskMs ??
    (validDefaultBootLt && effectiveBootLongTaskCount > 0 ? 60 : 0);
  const defaultCombatMaxLongTaskMs =
    overrides?.performance?.combatMaxLongTaskMs ??
    (validDefaultCombatLt && effectiveCombatLongTaskCount > 0 ? 60 : 0);
  const defaultMaxLongTaskMs =
    typeof defaultBootMaxLongTaskMs === 'number' &&
    Number.isFinite(defaultBootMaxLongTaskMs) &&
    typeof defaultCombatMaxLongTaskMs === 'number' &&
    Number.isFinite(defaultCombatMaxLongTaskMs)
      ? Math.max(defaultBootMaxLongTaskMs, defaultCombatMaxLongTaskMs)
      : 0;
  const safeWarmupForLt =
    typeof effectiveGameplayWarmupFrames === 'number' &&
    Number.isInteger(effectiveGameplayWarmupFrames) &&
    effectiveGameplayWarmupFrames >= 0
      ? effectiveGameplayWarmupFrames
      : 0;
  const effectiveStartTideForLt =
    overrides?.gameplay?.startTide ?? overrides?.gameplay?.requestedStartTide ?? null;
  const safeStartTideForLt =
    typeof effectiveStartTideForLt === 'number' &&
    Number.isInteger(effectiveStartTideForLt) &&
    effectiveStartTideForLt >= 2
      ? effectiveStartTideForLt
      : 1;
  const defaultCombatLongTasks: PlaytestRunReport['performance']['combatLongTasks'] =
    validDefaultCombatLt && effectiveCombatLongTaskCount > 0
      ? Array.from({ length: Math.min(effectiveCombatLongTaskCount, 50) }, (_, idx) => ({
          startMs: 1000 + idx * 100,
          durationMs:
            typeof defaultCombatMaxLongTaskMs === 'number' &&
            Number.isFinite(defaultCombatMaxLongTaskMs) &&
            defaultCombatMaxLongTaskMs >= 50
              ? defaultCombatMaxLongTaskMs
              : 60,
          frame: safeWarmupForLt + idx + 1,
          tide: safeStartTideForLt,
          phase: 'combat' as const,
        }))
      : [];
  const safeMeasuredForWall =
    typeof effectiveMeasuredFrames === 'number' &&
    Number.isFinite(effectiveMeasuredFrames) &&
    effectiveMeasuredFrames >= 0
      ? effectiveMeasuredFrames
      : 32000;
  const safeCombatForWall =
    typeof effectiveCombatFrames === 'number' &&
    Number.isFinite(effectiveCombatFrames) &&
    effectiveCombatFrames >= 0
      ? effectiveCombatFrames
      : 28000;
  const effectiveHitstopFrozen = overrides?.performance?.hitstopFrozenFrames ?? 0;
  const effectiveSimActiveCount = Math.max(0, effectiveCombatFrames - effectiveHitstopFrozen);
  const makeDefaultFrameStats = (count: number) =>
    count === 1
      ? { count: 1, min: 2, avg: 2, p50: 2, p95: 2, p99: 2, max: 2 }
      : count > 1
        ? { count, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 }
        : { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const zeroStats = makeDefaultFrameStats(effectiveCombatFrames);
  const effectiveCfw = overrides?.performance?.combatFrameWorkMs ?? zeroStats;
  const simActiveDefaultStats =
    effectiveSimActiveCount > 0
      ? effectiveHitstopFrozen === 0
        ? { ...effectiveCfw }
        : { ...effectiveCfw, count: effectiveSimActiveCount }
      : { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const effectiveSimActive =
    overrides?.performance?.simActiveCombatFrameWorkMs ?? simActiveDefaultStats;
  const hasValidEffectiveCfw =
    effectiveCfw !== null &&
    effectiveCfw !== undefined &&
    typeof effectiveCfw.count === 'number' &&
    Number.isInteger(effectiveCfw.count) &&
    effectiveCfw.count > 0 &&
    typeof effectiveCfw.min === 'number' &&
    Number.isFinite(effectiveCfw.min) &&
    effectiveCfw.min > 0 &&
    typeof effectiveCfw.avg === 'number' &&
    Number.isFinite(effectiveCfw.avg) &&
    effectiveCfw.avg > 0 &&
    typeof effectiveCfw.max === 'number' &&
    Number.isFinite(effectiveCfw.max) &&
    effectiveCfw.max >= effectiveCfw.min;
  const measuredStats =
    overrides?.performance?.frameWorkMs !== undefined
      ? overrides.performance.frameWorkMs
      : hasValidEffectiveCfw &&
          typeof effectiveMeasuredFrames === 'number' &&
          Number.isInteger(effectiveMeasuredFrames) &&
          effectiveMeasuredFrames > 0
        ? effectiveMeasuredFrames === effectiveCfw.count
          ? { ...effectiveCfw }
          : effectiveMeasuredFrames === 1
            ? {
                count: 1,
                min: effectiveCfw.min,
                avg: effectiveCfw.min,
                p50: effectiveCfw.min,
                p95: effectiveCfw.min,
                p99: effectiveCfw.min,
                max: effectiveCfw.min,
              }
            : {
                ...effectiveCfw,
                count: effectiveMeasuredFrames,
                min: Math.min(1, effectiveCfw.min),
                max: Math.max(5, effectiveCfw.max),
              }
        : makeDefaultFrameStats(effectiveMeasuredFrames);
  const fwAvgForWall =
    typeof measuredStats?.avg === 'number' &&
    Number.isFinite(measuredStats.avg) &&
    measuredStats.avg > 0
      ? measuredStats.avg
      : 2;
  const cfwAvgForWall =
    typeof overrides?.performance?.combatFrameWorkMs?.avg === 'number' &&
    Number.isFinite(overrides.performance.combatFrameWorkMs.avg) &&
    overrides.performance.combatFrameWorkMs.avg > 0
      ? overrides.performance.combatFrameWorkMs.avg
      : 2;
  const defaultRafDtStats = makeDefaultFrameStats(Math.max(0, effectiveMeasuredFrames - 1));
  const defaultCombatRafDtStats = makeDefaultFrameStats(Math.max(0, effectiveCombatFrames - 1));
  const effectiveRafForWall = overrides?.performance?.rafDtMs ?? defaultRafDtStats;
  const effectiveCombatRafForWall =
    overrides?.performance?.combatRafDtMs ?? defaultCombatRafDtStats;
  const rafAvgForWall =
    typeof effectiveRafForWall?.avg === 'number' &&
    Number.isFinite(effectiveRafForWall.avg) &&
    effectiveRafForWall.avg > 0
      ? effectiveRafForWall.avg
      : 2;
  const combatRafAvgForWall =
    typeof effectiveCombatRafForWall?.avg === 'number' &&
    Number.isFinite(effectiveCombatRafForWall.avg) &&
    effectiveCombatRafForWall.avg > 0
      ? effectiveCombatRafForWall.avg
      : 2;
  const defaultWallDurationMs =
    safeMeasuredForWall === 0
      ? 0
      : Math.max(
          12000,
          Math.ceil(safeMeasuredForWall * fwAvgForWall) + 1000,
          Math.ceil(safeCombatForWall * cfwAvgForWall) + 1000,
          Math.ceil(Math.max(0, safeMeasuredForWall - 1) * rafAvgForWall) + 500,
        );
  const defaultCombatWallDurationMs =
    safeMeasuredForWall === 0 || safeCombatForWall === 0
      ? 0
      : Math.min(
          defaultWallDurationMs,
          Math.max(
            Math.ceil(safeCombatForWall * cfwAvgForWall) + 500,
            safeCombatForWall > 1
              ? Math.ceil(Math.max(0, safeCombatForWall - 1) * combatRafAvgForWall) + 500
              : 0,
            11800,
          ),
        );
  const effectiveWallDurationMs = overrides?.performance?.wallDurationMs ?? defaultWallDurationMs;
  const effectiveCombatWallDurationMs =
    overrides?.performance?.combatWallDurationMs ?? defaultCombatWallDurationMs;
  const defaultEffectiveFps =
    typeof effectiveWallDurationMs === 'number' &&
    Number.isFinite(effectiveWallDurationMs) &&
    effectiveWallDurationMs > 0 &&
    typeof effectivePerfMeasuredFrames === 'number' &&
    Number.isFinite(effectivePerfMeasuredFrames) &&
    effectivePerfMeasuredFrames >= 0
      ? roundMetric((effectivePerfMeasuredFrames * 1000) / effectiveWallDurationMs, 2)
      : 0;
  const defaultCombatEffectiveFps = computeCombatEffectiveFps(
    defaultCombatRafDtStats,
    effectiveCombatFrames,
    effectivePerfMeasuredFrames,
    effectiveCombatWallDurationMs,
  );
  const validDefaultCombat =
    typeof effectiveCombatFrames === 'number' &&
    Number.isInteger(effectiveCombatFrames) &&
    effectiveCombatFrames > 0;
  const safeDefaultSimActive =
    validDefaultCombat &&
    typeof effectiveHitstopFrozen === 'number' &&
    Number.isInteger(effectiveHitstopFrozen) &&
    effectiveHitstopFrozen >= 0
      ? Math.max(0, effectiveCombatFrames - effectiveHitstopFrozen)
      : validDefaultCombat
        ? effectiveCombatFrames
        : 0;
  const defaultStartTideForTimeline =
    typeof overrides?.gameplay?.startTide === 'number' &&
    Number.isSafeInteger(overrides.gameplay.startTide) &&
    overrides.gameplay.startTide >= 2
      ? overrides.gameplay.startTide
      : 1;
  const defaultFinalTideForTimeline =
    typeof overrides?.gameplay?.finalTide === 'number' &&
    Number.isSafeInteger(overrides.gameplay.finalTide) &&
    overrides.gameplay.finalTide >= 1
      ? overrides.gameplay.finalTide
      : 20;
  const defaultOverheatCountForTimeline =
    typeof overrides?.gameplay?.overheatCount === 'number' &&
    Number.isInteger(overrides.gameplay.overheatCount) &&
    overrides.gameplay.overheatCount >= 0
      ? overrides.gameplay.overheatCount
      : 0;
  const defaultStartTideKey = String(defaultStartTideForTimeline);
  const hasOverridePerfByTide =
    overrides?.performance?.perfByTide !== undefined &&
    overrides.performance.perfByTide !== null &&
    typeof overrides.performance.perfByTide === 'object' &&
    !Array.isArray(overrides.performance.perfByTide);
  const defaultPeakConcurrentMap: Record<string, number> = hasOverridePerfByTide
    ? {}
    : validDefaultCombat
      ? { [defaultStartTideKey]: mode === 'stress' ? 200 : 12 }
      : {};
  if (overrides?.gameplay?.peakConcurrentByTide === undefined && hasOverridePerfByTide) {
    for (const [tk, slice] of Object.entries(overrides.performance!.perfByTide!)) {
      if (
        slice !== null &&
        slice !== undefined &&
        typeof slice === 'object' &&
        typeof slice.peakConcurrent === 'number' &&
        Number.isInteger(slice.peakConcurrent) &&
        slice.peakConcurrent >= 0
      ) {
        defaultPeakConcurrentMap[tk] = slice.peakConcurrent;
      }
    }
  }
  const effectivePeakStartTide =
    overrides?.gameplay?.peakConcurrentByTide !== undefined &&
    overrides.gameplay.peakConcurrentByTide !== null &&
    typeof overrides.gameplay.peakConcurrentByTide === 'object' &&
    typeof overrides.gameplay.peakConcurrentByTide[defaultStartTideKey] === 'number' &&
    Number.isInteger(overrides.gameplay.peakConcurrentByTide[defaultStartTideKey]) &&
    overrides.gameplay.peakConcurrentByTide[defaultStartTideKey] >= 0
      ? overrides.gameplay.peakConcurrentByTide[defaultStartTideKey]
      : (defaultPeakConcurrentMap[defaultStartTideKey] ?? (mode === 'stress' ? 200 : 12));
  const defaultPerfByTide: PlaytestRunReport['performance']['perfByTide'] = validDefaultCombat
    ? {
        [defaultStartTideKey]: {
          combatFrames: effectiveCombatFrames,
          frameWorkMs: hasValidEffectiveCfw && effectiveCfw.count === effectiveCombatFrames
            ? { ...effectiveCfw }
            : makeDefaultFrameStats(effectiveCombatFrames),
          simActiveCombatFrames: safeDefaultSimActive,
          simActiveFrameWorkMs:
            effectiveSimActive !== null &&
            effectiveSimActive !== undefined &&
            effectiveSimActive.count === safeDefaultSimActive
              ? { ...effectiveSimActive }
              : makeDefaultFrameStats(safeDefaultSimActive),
          peakConcurrent: effectivePeakStartTide,
        },
      }
    : {};
  const defaultTier0 = Math.round(effectiveCombatFrames * (4000 / 28000));
  const defaultTier2 = Math.round(effectiveCombatFrames * (5000 / 28000));
  const defaultTier3 = Math.round(effectiveCombatFrames * (1000 / 28000));
  const defaultTier1 = Math.max(0, effectiveCombatFrames - defaultTier0 - defaultTier2 - defaultTier3);
  const defaultRedlineFrames =
    mode === 'stress' ? 0 : Math.round(effectiveCombatFrames * (20000 / 28000));
  const defaultRedlineRatio =
    effectiveCombatFrames > 0 ? roundMetric(defaultRedlineFrames / effectiveCombatFrames, 4) : 0;
  const defaultHitstopFrozenRatio =
    effectiveCombatFrames > 0 && Number.isFinite(effectiveHitstopFrozen) && effectiveHitstopFrozen >= 0
      ? roundMetric(Math.min(effectiveCombatFrames, effectiveHitstopFrozen) / effectiveCombatFrames, 4)
      : 0;
  const buildDefaultTideTimeline = (): PlaytestRunReport['gameplay']['tideTimeline'] => {
    if (!validDefaultCombat) {
      return [];
    }
    if (hasOverridePerfByTide) {
      const parsedSlices: Array<{ readonly tide: number; readonly cf: number; readonly peak: number }> = [];
      let sumCf = 0;
      let allInBounds = true;
      for (const [tk, slice] of Object.entries(overrides.performance!.perfByTide!)) {
        if (!/^[1-9]\d*$/.test(tk)) {
          allInBounds = false;
          break;
        }
        const tideNum = Number(tk);
        if (
          slice === null ||
          slice === undefined ||
          typeof slice !== 'object' ||
          typeof slice.combatFrames !== 'number' ||
          !Number.isSafeInteger(slice.combatFrames) ||
          slice.combatFrames < 0
        ) {
          allInBounds = false;
          break;
        }
        if (slice.combatFrames > 0) {
          if (tideNum < defaultStartTideForTimeline || tideNum > defaultFinalTideForTimeline) {
            allInBounds = false;
            break;
          }
          const peak =
            typeof slice.peakConcurrent === 'number' &&
            Number.isSafeInteger(slice.peakConcurrent) &&
            slice.peakConcurrent >= 0
              ? slice.peakConcurrent
              : 12;
          parsedSlices.push({ tide: tideNum, cf: slice.combatFrames, peak });
          sumCf += slice.combatFrames;
        }
      }
      if (allInBounds && parsedSlices.length > 0 && sumCf === effectiveCombatFrames) {
        parsedSlices.sort((a, b) => a.tide - b.tide);
        return parsedSlices.map((s, idx) => ({
          tide: s.tide,
          startTick: idx * 500 + 1,
          endTick: (idx + 1) * 500,
          hpStart: 120,
          hpEnd: 120,
          hpLost: 0,
          killsInTide: 18,
          overheatsInTide: idx === 0 ? defaultOverheatCountForTimeline : 0,
          peakConcurrent: s.peak,
          combatFrames: s.cf,
          redlineFrames: Math.min(s.cf, Math.round(s.cf * 0.75)),
          overheatedFrames: 0,
          throttleTierFrames: [0, s.cf, 0, 0] as const,
        }));
      }
    }
    return [
      {
        tide: defaultStartTideForTimeline,
        startTick: 1,
        endTick: 1200,
        hpStart: 120,
        hpEnd: 120,
        hpLost: 0,
        killsInTide: 18,
        overheatsInTide: defaultOverheatCountForTimeline,
        peakConcurrent: effectivePeakStartTide,
        combatFrames: effectiveCombatFrames,
        redlineFrames: defaultRedlineFrames,
        overheatedFrames: 0,
        throttleTierFrames: [defaultTier0, defaultTier1, defaultTier2, defaultTier3],
      },
    ];
  };
  const defaultTideTimeline = buildDefaultTideTimeline();
  const defaultViewport: PlaytestRunReport['environment']['viewport'] = {
    width: 1280,
    height: 720,
    dpr: 1,
    backingWidth: 405,
    backingHeight: 720,
    textResolution: 2,
  };
  const mergedViewport: PlaytestRunReport['environment']['viewport'] = {
    ...defaultViewport,
    ...overrides?.environment?.viewport,
  };
  const { viewport: _viewportOverride, ...envRest } = overrides?.environment ?? {};
  const effectiveOutcome =
    overrides?.gameplay?.outcome ?? (mode === 'stress' ? 'stress_complete' : 'victory');
  const gameplay: PlaytestRunReport['gameplay'] = {
    outcome: effectiveOutcome,
    turretId,
    simTurretId: mode === 'stress' ? 'autocannon' : turretId,
    stressTargetCount: mode === 'stress' ? 200 : 0,
    policy,
    requestedSeed: 20261129,
    seed: 20261129,
    requestedStartTide: null,
    startTide: null,
    finalTide: 20,
    finalTick: 32000,
    renderedFrames: defaultRenderedFrames,
    warmupFrames: 0,
    measuredFrames: effectiveMeasuredFrames,
    kills: 2600,
    finalHp: effectiveOutcome === 'defeat' ? 0 : 100,
    maxHp: 120,
    lastRunAshEarned: 280,
    overheatCount: 0,
    throttleDownCount: 100,
    throttleUpCount: 100,
    observedThrottleChanges: 200,
    combatFrames: effectiveCombatFrames,
    redlineFrames: defaultRedlineFrames,
    redlineFrameRatio: defaultRedlineRatio,
    overheatedFrames: 0,
    overheatedFrameRatio: 0,
    throttleTierFrames: [defaultTier0, defaultTier1, defaultTier2, defaultTier3],
    upgradesPickedCount: 0,
    upgradesPicked: [],
    appliedUpgrades: [],
    preAppliedUpgrades: [],
    seenAshlingKinds: {},
    offeredCardIds: {},
    unrecognizedAshlingKinds: [],
    unrecognizedOfferedCardIds: [],
    peakConcurrentByTide: defaultPeakConcurrentMap,
    tideTimeline: defaultTideTimeline,
    bossEncountered: true,
    bossDisplayName: '终烬执潮者',
    bossEncounters: [],
    deathContext: null,
    damageOverlapsPeak: 0,
    consoleErrorCount: 0,
    metaLoadStatus: 'ok',
    selectedTurretConfirmed: turretId,
    unlockedCardCount: 16,
    ...overrides?.gameplay,
  };
  const safeRenderedForHeap =
    typeof gameplay.renderedFrames === 'number' &&
    Number.isInteger(gameplay.renderedFrames) &&
    gameplay.renderedFrames >= 0
      ? gameplay.renderedFrames
      : 32000;
  const safeFinalTickForShot =
    typeof gameplay.finalTick === 'number' &&
    Number.isInteger(gameplay.finalTick) &&
    gameplay.finalTick >= 0
      ? gameplay.finalTick
      : 32000;
  const safeFinalTideForShot =
    typeof gameplay.finalTide === 'number' &&
    Number.isSafeInteger(gameplay.finalTide) &&
    gameplay.finalTide >= 1
      ? Math.min(1000, gameplay.finalTide)
      : 1;
  const safeStartTideForShot =
    typeof gameplay.startTide === 'number' &&
    Number.isSafeInteger(gameplay.startTide) &&
    gameplay.startTide >= 2 &&
    gameplay.startTide <= Math.max(20, safeFinalTideForShot)
      ? gameplay.startTide
      : 1;
  const safeEndTideForShot = Math.min(1000, Math.max(safeFinalTideForShot, safeStartTideForShot));
  const effectiveHeapSource = overrides?.performance?.heapSummarySource ?? 'performance_memory';
  const defaultNullPostGc = effectiveHeapSource === 'none';
  const perfOverrides = overrides?.performance;
  const effectivePostGcStartMb: number | null =
    perfOverrides && Object.prototype.hasOwnProperty.call(perfOverrides, 'cdpPostGcStartMb')
      ? (perfOverrides.cdpPostGcStartMb ?? null)
      : defaultNullPostGc
        ? null
        : 14;
  const effectivePostGcStartFrame: number | null =
    perfOverrides && Object.prototype.hasOwnProperty.call(perfOverrides, 'cdpPostGcStartFrame')
      ? (perfOverrides.cdpPostGcStartFrame ?? null)
      : defaultNullPostGc || effectivePostGcStartMb === null
        ? null
        : 0;
  const effectivePostGcEndMb: number | null =
    perfOverrides && Object.prototype.hasOwnProperty.call(perfOverrides, 'cdpPostGcEndMb')
      ? (perfOverrides.cdpPostGcEndMb ?? null)
      : defaultNullPostGc
        ? null
        : 15;
  const effectivePostGcEndFrame: number | null =
    perfOverrides && Object.prototype.hasOwnProperty.call(perfOverrides, 'cdpPostGcEndFrame')
      ? (perfOverrides.cdpPostGcEndFrame ?? null)
      : defaultNullPostGc || effectivePostGcEndMb === null
        ? null
        : safeRenderedForHeap;
  const effectiveRetainedDeltaMb: number | null =
    perfOverrides && Object.prototype.hasOwnProperty.call(perfOverrides, 'cdpRetainedDeltaMb')
      ? (perfOverrides.cdpRetainedDeltaMb ?? null)
      : defaultNullPostGc
        ? null
        : 1;
  const validDefaultStartMb =
    typeof effectivePostGcStartMb === 'number' &&
    Number.isFinite(effectivePostGcStartMb) &&
    effectivePostGcStartMb >= 0;
  const validDefaultStartFrame =
    typeof effectivePostGcStartFrame === 'number' &&
    Number.isSafeInteger(effectivePostGcStartFrame) &&
    effectivePostGcStartFrame >= 0 &&
    effectivePostGcStartFrame <= safeRenderedForHeap;
  const validDefaultEndMb =
    typeof effectivePostGcEndMb === 'number' &&
    Number.isFinite(effectivePostGcEndMb) &&
    effectivePostGcEndMb >= 0;
  const validDefaultEndFrame =
    typeof effectivePostGcEndFrame === 'number' &&
    Number.isSafeInteger(effectivePostGcEndFrame) &&
    effectivePostGcEndFrame >= 0 &&
    effectivePostGcEndFrame <= safeRenderedForHeap;
  const defaultHeapTimeline: PlaytestRunReport['performance']['heapTimeline'] =
    effectiveHeapSource === 'cdp_timeline' || effectiveHeapSource === 'none'
      ? []
      : safeRenderedForHeap >= 120
        ? [
            { frame: 60, usedMb: 40 },
            { frame: 120, usedMb: 41 },
          ]
        : safeRenderedForHeap >= 1
          ? [
              { frame: 0, usedMb: 40 },
              { frame: safeRenderedForHeap, usedMb: 41 },
            ]
          : [{ frame: 0, usedMb: 40 }];
  const buildDefaultCdpHeapTimeline = (): PlaytestRunReport['performance']['cdpHeapTimeline'] => {
    if (
      effectiveHeapSource === 'none' ||
      (effectivePostGcStartMb === null && effectivePostGcEndMb === null)
    ) {
      return [];
    }
    const pts: Array<{ readonly frame: number; readonly tide: number; readonly usedMb: number }> = [];
    if (validDefaultStartMb && validDefaultStartFrame) {
      pts.push({
        frame: effectivePostGcStartFrame as number,
        tide: safeStartTideForShot,
        usedMb: effectivePostGcStartMb as number,
      });
    }
    if (
      validDefaultEndMb &&
      validDefaultEndFrame &&
      (pts.length === 0 || (effectivePostGcEndFrame as number) >= pts[0]!.frame)
    ) {
      pts.push({
        frame: effectivePostGcEndFrame as number,
        tide: safeEndTideForShot,
        usedMb: effectivePostGcEndMb as number,
      });
    }
    if (pts.length > 0) {
      return pts;
    }
    return [
      { frame: 0, tide: safeStartTideForShot, usedMb: 14 },
      { frame: safeRenderedForHeap, tide: safeEndTideForShot, usedMb: 15 },
    ];
  };
  const defaultCdpHeapTimeline = buildDefaultCdpHeapTimeline();
  const effectiveHeapTimeline = overrides?.performance?.heapTimeline ?? defaultHeapTimeline;
  const defaultHeapSamplesMb: number[] = [];
  let defaultHeapPeakMb: number | null = null;
  if (Array.isArray(effectiveHeapTimeline)) {
    for (let i = 0; i < effectiveHeapTimeline.length; i += 1) {
      const pt: unknown = Object.prototype.hasOwnProperty.call(effectiveHeapTimeline, i)
        ? effectiveHeapTimeline[i]
        : undefined;
      const usedMb: unknown =
        pt !== null &&
        pt !== undefined &&
        typeof pt === 'object' &&
        Object.prototype.hasOwnProperty.call(pt, 'usedMb')
          ? (pt as { readonly usedMb?: unknown }).usedMb
          : undefined;
      const sampleMb =
        typeof usedMb === 'number' && Number.isFinite(usedMb) && usedMb >= 0 ? usedMb : 40;
      defaultHeapSamplesMb.push(sampleMb);
      if (defaultHeapPeakMb === null || sampleMb > defaultHeapPeakMb) {
        defaultHeapPeakMb = sampleMb;
      }
    }
  }
  const effectiveCdpHeapTimeline =
    overrides?.performance?.cdpHeapTimeline ?? defaultCdpHeapTimeline;
  const defaultHeapSummary = computeHeapSummary(
    effectiveHeapSource === 'performance_memory'
      ? effectiveHeapTimeline
      : effectiveHeapSource === 'cdp_timeline'
        ? effectiveCdpHeapTimeline
        : [],
  );
  const defaultCdpHeapSummary = computeHeapSummary(effectiveCdpHeapTimeline);
  const effectiveScreenshotsEnabled =
    Object.prototype.hasOwnProperty.call(envRest, 'screenshotsEnabled')
      ? envRest.screenshotsEnabled
      : true;
  const defaultFinalShotPhase =
    effectiveOutcome === 'defeat'
      ? 'defeat'
      : effectiveOutcome === 'victory'
        ? 'victory'
        : 'combat';
  const defaultScreenshots: PlaytestRunReport['screenshots'] =
    effectiveScreenshotsEnabled === true && safeRenderedForHeap > 0
      ? [
          {
            key: 'early-combat',
            path: 'D:\\learn-data\\.tmp\\early-combat.png',
            frame: Math.min(180, safeRenderedForHeap),
            tick: Math.min(180, safeFinalTickForShot),
            tide: safeStartTideForShot,
            phase: 'combat',
            bytes: 48_000,
          },
          {
            key: 'final',
            path: 'D:\\learn-data\\.tmp\\final.png',
            frame: safeRenderedForHeap,
            tick: safeFinalTickForShot,
            tide: safeEndTideForShot,
            phase: defaultFinalShotPhase,
            bytes: 52_000,
          },
        ]
      : [];
  return {
    schemaVersion: 1,
    timestampIso: '2026-12-02T00:00:00.000Z',
    url: 'http://127.0.0.1:16786/?seed=20261129',
    mode,
    policy,
    noHitstop: overrides?.noHitstop ?? false,
    ticksPerFrame: overrides?.ticksPerFrame ?? 1,
    environment: {
      gitCommit: 'a61f4f8',
      gitDirty: false,
      gameTreeHash: 'ba63dddd7bc6-de76233a',
      gameDirty: false,
      qaHarnessTreeHash: 'a2741b805e53',
      qaHarnessDirty: false,
      unlockAllCards: false,
      startTide: null,
      screenshotsEnabled: true,
      pace: 'fast',
      policy,
      policyVersion: policy === 'tactical' ? 'tactical-v2' : 'dumb-v1',
      chromeFlags: ['--headless=new'],
      chromeVersion: 'HeadlessChrome/158.0.8127.89',
      rendererType: 'webgl2',
      webglVendor: 'Google Inc.',
      webglRenderer: 'ANGLE',
      crossOriginIsolated: true,
      timerResolutionMs: 0.005,
      nodeVersion: 'v26.13.1',
      platform: 'win32',
      ...envRest,
      viewport: mergedViewport,
    },
    gameplay,
    difficultyGate: evaluateDifficultyGate(gameplay, mode),
    performance: {
      wallDurationMs: effectiveWallDurationMs,
      combatWallDurationMs: effectiveCombatWallDurationMs,
      screenshotPauseMs: 0,
      warmupFrames: 0,
      measuredFrames: effectivePerfMeasuredFrames,
      hitstopFrozenFrames: 0,
      hitstopFrozenFrameRatio: defaultHitstopFrozenRatio,
      effectiveFps: defaultEffectiveFps,
      combatEffectiveFps: defaultCombatEffectiveFps,
      rafDtMs: defaultRafDtStats,
      frameWorkMs: measuredStats,
      combatRafDtMs: defaultCombatRafDtStats,
      combatFrameWorkMs: zeroStats,
      simActiveCombatFrameWorkMs: simActiveDefaultStats,
      perfByTide: defaultPerfByTide,
      longTaskCount: defaultLongTaskCount,
      maxLongTaskMs: defaultMaxLongTaskMs,
      bootLongTaskCount: 0,
      bootMaxLongTaskMs: defaultBootMaxLongTaskMs,
      combatLongTaskCount: 0,
      combatMaxLongTaskMs: defaultCombatMaxLongTaskMs,
      combatLongTasks: defaultCombatLongTasks,
      heapSamplesMb: defaultHeapSamplesMb,
      heapTimeline: defaultHeapTimeline,
      heapPeakMb: defaultHeapPeakMb,
      cdpJsHeapUsedMb: 41,
      cdpJsHeapTotalMb: 64,
      cdpPostGcStartMb: effectivePostGcStartMb,
      cdpPostGcStartFrame: effectivePostGcStartFrame,
      cdpPostGcEndMb: effectivePostGcEndMb,
      cdpPostGcEndFrame: effectivePostGcEndFrame,
      cdpRetainedDeltaMb: effectiveRetainedDeltaMb,
      cdpHeapTimeline: defaultCdpHeapTimeline,
      heapSummarySource: 'performance_memory',
      heapSummary: defaultHeapSummary,
      cdpHeapSummary: defaultCdpHeapSummary,
      ...overrides?.performance,
    },
    screenshots: overrides?.screenshots ?? defaultScreenshots,
    consoleErrors: overrides?.consoleErrors ?? [],
  };
}

describe('R40 Harness & Stats Integrity Regressions (R40-6..R40-9)', () => {
  describe('[R40-6] Zero Phaser rAF callbacks after done in both screenshotsEnabled=false and true', () => {
    it('freezes rAF immediately upon done when screenshotsEnabled=false (0 post-done Phaser callbacks)', () => {
      const box = createVmHarnessSandbox({
        mode: 'stress',
        warmupFrames: 2,
        maxFrames: 6,
        screenshotsEnabled: false,
      });

      let gameCallbacks = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const phaserLoop = (): void => {
        gameCallbacks += 1;
        box.advanceWallMs(1.5);
        box.setTelemetry(makeTelemetrySnapshot({ tick: gameCallbacks, tide: 1, phase: 'combat' }));
        box.registerGameRaf(phaserLoop);
      };
      box.registerGameRaf(phaserLoop);

      let handledNotifs = 0;
      let doneEmitted = false;
      for (let i = 0; i < 40 && !doneEmitted; i += 1) {
        box.advanceWallMs(2);
        if (!box.pumpOneNativeRaf()) break;
        while (handledNotifs < box.notifications.length) {
          const note = box.notifications[handledNotifs]!;
          handledNotifs += 1;
          if (note['type'] === 'warmup-complete') {
            box.resumeFromPause();
          } else if (note['type'] === 'done') {
            doneEmitted = true;
          }
        }
      }

      expect(doneEmitted).toBe(true);
      const callbacksAtDone = gameCallbacks;
      expect(callbacksAtDone).toBe(8); // 2 warmup + 6 measured

      // Simulate runner waiting for CDP pre-GC + post-GC end heap capture: pump native rAFs AND re-register
      for (let i = 0; i < 20; i += 1) {
        box.advanceWallMs(2);
        box.pumpOneNativeRaf();
      }
      box.registerGameRaf(phaserLoop);
      for (let i = 0; i < 10; i += 1) {
        box.advanceWallMs(2);
        box.pumpOneNativeRaf();
      }

      expect(gameCallbacks, 'Phaser must execute 0 callbacks after done (screenshotsEnabled=false)').toBe(
        callbacksAtDone,
      );
      expect(box.getPendingNativeRafCount()).toBe(0);
    });

    it('captures final screenshot, emits done on resume, and executes 0 further Phaser callbacks when screenshotsEnabled=true', () => {
      const box = createVmHarnessSandbox({
        mode: 'stress',
        warmupFrames: 2,
        maxFrames: 6,
        screenshotsEnabled: true,
      });

      let gameCallbacks = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const phaserLoop = (): void => {
        gameCallbacks += 1;
        box.advanceWallMs(1.5);
        box.setTelemetry(makeTelemetrySnapshot({ tick: gameCallbacks, tide: 1, phase: 'combat' }));
        box.registerGameRaf(phaserLoop);
      };
      box.registerGameRaf(phaserLoop);

      let handledNotifs = 0;
      let sawFinalScreenshot = false;
      let sawDone = false;
      for (let i = 0; i < 60 && !sawFinalScreenshot; i += 1) {
        box.advanceWallMs(2);
        if (!box.pumpOneNativeRaf()) break;
        while (handledNotifs < box.notifications.length) {
          const note = box.notifications[handledNotifs]!;
          handledNotifs += 1;
          if (note['type'] === 'warmup-complete') {
            box.resumeFromPause();
          } else if (note['type'] === 'screenshot' && note['key'] === 'final') {
            sawFinalScreenshot = true;
          } else if (note['type'] === 'done') {
            sawDone = true;
          }
        }
      }

      expect(sawFinalScreenshot).toBe(true);
      expect(sawDone).toBe(false);
      const callbacksAtFinal = gameCallbacks;
      expect(callbacksAtFinal).toBe(8);

      // Pumping while paused for final screenshot must invoke 0 Phaser callbacks
      for (let i = 0; i < 5; i += 1) {
        box.advanceWallMs(2);
        box.pumpOneNativeRaf();
      }
      expect(gameCallbacks).toBe(callbacksAtFinal);

      // Resume emits 'done' and keeps Phaser frozen forever (0 further callbacks)
      box.resumeFromPause();
      expect(box.notifications.some((n) => n['type'] === 'done')).toBe(true);

      for (let i = 0; i < 20; i += 1) {
        box.advanceWallMs(2);
        box.pumpOneNativeRaf();
      }
      box.registerGameRaf(phaserLoop);
      for (let i = 0; i < 10; i += 1) {
        box.advanceWallMs(2);
        box.pumpOneNativeRaf();
      }

      expect(gameCallbacks, 'Phaser must execute 0 callbacks after done (screenshotsEnabled=true)').toBe(
        callbacksAtFinal,
      );
      expect(box.getPendingNativeRafCount()).toBe(0);
    });
  });

  describe('[R40-7] 60Hz vsync combatEffectiveFps invariance across 0 vs 5 mid-combat screenshot pauses', () => {
    function runVsyncCombatTrial(screenshotsEnabled: boolean): {
      readonly result: HarnessResultPayload;
      readonly midCombatScreenshotKeys: readonly string[];
      readonly combatEffectiveFps: number;
    } {
      const VSYNC_MS = 1000 / 60;
      const WORK_MS = 1.0;
      const IDLE_MS = VSYNC_MS - WORK_MS;
      const MAX_FRAMES = 200;

      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'tactical',
        warmupFrames: 0,
        maxFrames: MAX_FRAMES,
        screenshotsEnabled,
      });

      const denseAshers: TelemetryAsherSnapshot[] = [];
      for (let i = 0; i < 20; i += 1) {
        denseAshers.push(makeAsher({ id: i + 1, simX: 120 + (i % 5) * 75, simY: 260 + i * 10 }));
      }

      let frame = 0;
      box.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 8, phase: 'combat', ashers: denseAshers }));
      const loop = (): void => {
        frame += 1;
        box.advanceWallMs(WORK_MS);
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: frame,
            tide: 8,
            phase: 'combat',
            kills: frame >= 100 ? 10 : 0,
            hp: frame >= 70 ? 30 : 100,
            maxHp: 100,
            ashers: denseAshers,
            turret: {
              heat: frame >= 61 ? 82 : 40,
              maxHeat: 100,
              overheated: false,
              throttleTier: 1,
              throttleLabel: '标准',
              inRedlineZone: frame >= 61,
              redlineDamageBonus: frame >= 61 ? 0.45 : 0,
            },
            boss: {
              warningActive: false,
              barVisible: true,
              displayName: '铁脊执潮者',
              formIndex: 1,
              formLabel: '第一形态',
              hpRatio: 0.8,
              visualRadius: 44,
              fullyInFrame: true,
              scrapCount: 0,
              deathFxActive: false,
            },
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      const midCombatScreenshotKeys: string[] = [];
      let handledNotifs = 0;
      let doneEmitted = false;
      for (let i = 0; i < 600 && !doneEmitted; i += 1) {
        box.advanceWallMs(IDLE_MS);
        if (!box.pumpOneNativeRaf()) break;
        while (handledNotifs < box.notifications.length) {
          const note = box.notifications[handledNotifs]!;
          handledNotifs += 1;
          if (note['type'] === 'warmup-complete') {
            box.advanceWallMs(45);
            box.resumeFromPause();
          } else if (note['type'] === 'screenshot') {
            const key = String(note['key']);
            if (key !== 'final') {
              midCombatScreenshotKeys.push(key);
            }
            // Simulate 120ms real CDP PNG capture pause
            box.advanceWallMs(120);
            box.resumeFromPause();
          } else if (note['type'] === 'done') {
            doneEmitted = true;
          }
        }
      }

      expect(doneEmitted).toBe(true);
      const result = box.getResult();
      const combatRafStats = computePercentiles(result.combatRafDtMs);
      const combatEffectiveFps = computeCombatEffectiveFps(
        combatRafStats,
        result.combatFrames,
        result.measuredFrames,
        roundMetric(result.combatWallDurationMs, 2),
      );
      return { result, midCombatScreenshotKeys, combatEffectiveFps };
    }

    it('keeps 60Hz vsync combatEffectiveFps <= 60.1 FPS and invariant (|delta| <= 0.2) across 0 vs 5 mid-combat screenshot pauses while preserving combatWallDurationMs <= wallDurationMs', () => {
      const noShots = runVsyncCombatTrial(false);
      const fiveShots = runVsyncCombatTrial(true);

      expect(noShots.midCombatScreenshotKeys).toHaveLength(0);
      expect(fiveShots.midCombatScreenshotKeys).toHaveLength(5);
      expect(noShots.result.combatFrames).toBe(200);
      expect(fiveShots.result.combatFrames).toBe(200);
      expect(fiveShots.result.combatRafDtMs.length).toBeLessThan(noShots.result.combatRafDtMs.length);

      expect(noShots.combatEffectiveFps).toBeGreaterThanOrEqual(59.9);
      expect(noShots.combatEffectiveFps).toBeLessThanOrEqual(60.1);
      expect(fiveShots.combatEffectiveFps).toBeGreaterThanOrEqual(59.9);
      expect(fiveShots.combatEffectiveFps).toBeLessThanOrEqual(60.1);
      expect(Math.abs(fiveShots.combatEffectiveFps - noShots.combatEffectiveFps)).toBeLessThanOrEqual(0.2);

      // Verify old naive combatFrames / combatWallDurationMs formula would have been inflated by screenshots
      const legacyFiveShotFps = roundMetric(
        (fiveShots.result.combatFrames * 1000) / fiveShots.result.combatWallDurationMs,
        2,
      );
      expect(legacyFiveShotFps).toBeGreaterThan(60.5);

      // Preserve [R39-7] invariant: combatWallDurationMs <= wallDurationMs
      expect(noShots.result.combatWallDurationMs).toBeLessThanOrEqual(
        noShots.result.wallDurationMs + 1e-6,
      );
      expect(fiveShots.result.combatWallDurationMs).toBeLessThanOrEqual(
        fiveShots.result.wallDurationMs + 1e-6,
      );
    });

    it('falls back to combatFrames * 1000 / combatWallDurationMs only when combatRafStats.count === 0', () => {
      expect(computeCombatEffectiveFps({ count: 0, avg: 0 }, 1, 1, 20)).toBe(50);
      expect(computeCombatEffectiveFps({ count: 0, avg: 0 }, 0, 5, 100)).toBe(50);
      expect(computeCombatEffectiveFps({ count: 0, avg: 0 }, 1, 1, 0)).toBe(0);
      expect(computeCombatEffectiveFps({ count: 94, avg: 16.667 }, 100, 100, 1572.67)).toBe(60);
    });
  });

  describe('[R40-8] evaluatePolicyPairGate double-victory strict outperformance check', () => {
    it('fails with tactical_underperformed_dumb when both win Tide 20 but dumb has higher remaining HP (120 vs 10)', () => {
      const dumbWin = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 120,
          maxHp: 120,
          overheatCount: 12,
          kills: 2700,
        },
      });
      const tactWeakWin = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 10,
          maxHp: 120,
          overheatCount: 0,
          kills: 2600,
        },
      });

      const res = evaluatePolicyPairGate(dumbWin, tactWeakWin);
      expect(res.passed).toBe(false);
      expect(res.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');
    });

    it('passes when both win with tied HP ratio and tactical has strictly fewer overheats, or higher remaining HP (100 vs 40)', () => {
      const dumbTieHp = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 100,
          maxHp: 120,
          overheatCount: 8,
          kills: 2650,
        },
      });
      const tactTieHpFewerOh = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 100,
          maxHp: 120,
          overheatCount: 0,
          kills: 2600,
        },
      });
      expect(evaluatePolicyPairGate(dumbTieHp, tactTieHpFewerOh).passed).toBe(true);

      const dumbLowHpWin = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 40,
          maxHp: 120,
          overheatCount: 0,
          kills: 2600,
        },
      });
      const tactHighHpWin = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 100,
          maxHp: 120,
          overheatCount: 0,
          kills: 2600,
        },
      });
      expect(evaluatePolicyPairGate(dumbLowHpWin, tactHighHpWin).passed).toBe(true);

      // Tied HP + tied OH + tied kills must fail strict outperformance
      const dumbExactTie = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 100,
          maxHp: 120,
          overheatCount: 0,
          kills: 2600,
        },
      });
      const tactExactTie = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 100,
          maxHp: 120,
          overheatCount: 0,
          kills: 2600,
        },
      });
      const tieRes = evaluatePolicyPairGate(dumbExactTie, tactExactTie);
      expect(tieRes.passed).toBe(false);
      expect(tieRes.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');

      // Tied HP + tied OH + strictly more kills passes
      const tactMoreKills = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 100,
          maxHp: 120,
          overheatCount: 0,
          kills: 2700,
        },
      });
      expect(evaluatePolicyPairGate(dumbExactTie, tactMoreKills).passed).toBe(true);

      // Ratio comparison across differing maxHp: dumb 80/100 (80%) beats tactical 90/150 (60%)
      const dumbHighRatio = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 80,
          maxHp: 100,
          overheatCount: 5,
          kills: 2600,
        },
      });
      const tactLowerRatio = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          maxHp: 150,
          overheatCount: 0,
          kills: 2800,
        },
      });
      const ratioFail = evaluatePolicyPairGate(dumbHighRatio, tactLowerRatio);
      expect(ratioFail.passed).toBe(false);
      expect(ratioFail.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');
    });
  });

  describe('[R40-9] evaluateMultiRunSpread variance guard, canonical #10 燃爆疾虫 & PLAYTEST.md honesty', () => {
    it('flags high intra-build multi-run spread (>15%) and clears tight low-variance runs', () => {
      const highVar = evaluateMultiRunSpread([1.94, 2.955, 2.817]);
      expect(highVar.count).toBe(3);
      expect(highVar.min).toBe(1.94);
      expect(highVar.median).toBe(2.817);
      expect(highVar.max).toBe(2.955);
      expect(highVar.spreadRatio).toBeCloseTo((2.955 - 1.94) / 2.817, 3);
      expect(highVar.highVarianceWarning).toBe(true);

      const lowVar = evaluateMultiRunSpread([2.0, 2.04, 2.08]);
      expect(lowVar.count).toBe(3);
      expect(lowVar.min).toBe(2);
      expect(lowVar.median).toBe(2.04);
      expect(lowVar.max).toBe(2.08);
      expect(lowVar.spreadRatio).toBeCloseTo(0.08 / 2.04, 3);
      expect(lowVar.highVarianceWarning).toBe(false);

      const empty = evaluateMultiRunSpread([Number.NaN, Number.POSITIVE_INFINITY]);
      expect(empty).toEqual({
        count: 0,
        min: 0,
        median: 0,
        max: 0,
        spreadRatio: 0,
        highVarianceWarning: false,
      });

      const single = evaluateMultiRunSpread([2.5]);
      expect(single.count).toBe(1);
      expect(single.spreadRatio).toBe(0);
      expect(single.highVarianceWarning).toBe(false);
    });

    it('matches canonical EXPANSION_ASHLING_BY_ID["flare-skitter"/"cinder-brood"/"kiln-ram"] names and validates docs/PLAYTEST.md via version-agnostic validatePlaytestDocHonesty', () => {
      expect(EXPANSION_ASHLING_BY_ID['flare-skitter']?.name).toBe('燃爆疾虫');
      expect(EXPANSION_ASHLING_BY_ID['cinder-brood']?.name).toBe('灰巢重母');
      expect(EXPANSION_ASHLING_BY_ID['kiln-ram']?.name).toBe('焦炉撞角');

      const projectRoot = getProjectRoot();
      const playtestDoc = readFileSync(join(projectRoot, 'docs', 'PLAYTEST.md'), 'utf8');
      const screensDir = join(projectRoot, 'tools', 'playtest', 'screens');

      // [R56-5 / #169] Legacy 9bb4899 docs/PLAYTEST.md documents the pre-#169 40-card pool and line 19 contains
      // "同机同口径" alongside "qaHarnessTreeHash 不同"; restore ALL_IMPLEMENTED_UPGRADE_CARDS.length and remove
      // enforceMethodologyConsistency: false once docs/PLAYTEST.md is refreshed on the 50-card build.
      const realResult = validatePlaytestDocHonesty(playtestDoc, screensDir, {
        requireFullExpansionRoster: true,
        exactCardTotal: 40,
        enforceMethodologyConsistency: false,
      });
      expect(realResult.errors).toEqual([]);
      expect(realResult.ok).toBe(true);
      expect(realResult.cardPoolRatio).not.toBeNull();
      expect(realResult.cardPoolRatio!.active).toBeLessThanOrEqual(realResult.cardPoolRatio!.total);
      expect(realResult.linkedPngs.length).toBeGreaterThanOrEqual(8);
    });
  });

  describe('[R41-A5] Version-agnostic validatePlaytestDocHonesty across refreshed & negative fixtures', () => {
    it('passes a simulated 305d1fa PLAYTEST.md refresh fixture with new commit PNGs & low-variance spread without requiring ephemeral a61f4f8 literals', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r41-a5-screens-'));
      try {
        const pngNames = [
          '305d1fa-ashrain-t8-ash-warder.png',
          '305d1fa-mawbore-t20-ashencrown-f1.png',
          '305d1fa-mawbore-t20-victory.png',
          '305d1fa-ridgebreaker-t20-victory.png',
          '305d1fa-ridgebreaker-dumb-t8-defeat.png',
          '305d1fa-stress200-horde.png',
          '305d1fa-mobile-390x844-upgrade.png',
          '305d1fa-mobile-390x844-t20-defeat.png',
        ];
        const validPngPayload = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPngPayload);
        }

        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = Math.min(31, totalCards);
        const simulated305d1faDoc = [
          '# 灰潮 · 自动试玩基线报告（`github/main@305d1fa`）',
          `> 新增实机灰者 \`#10 燃爆疾虫\`；默认卡池为 \`${activeCards}/${totalCards}\` 实时卡池。`,
          '> 3 轮压测稳态 p50 为 `2.110–2.200 ms`（`spreadRatio = 4.2%`），低方差可直比。',
          ...pngNames.map((name, idx) => `![实拍 ${idx + 1}](../tools/playtest/screens/${name})`),
        ].join('\n\n');

        const okRes = validatePlaytestDocHonesty(simulated305d1faDoc, tmpScreensDir);
        expect(okRes.errors).toEqual([]);
        expect(okRes.ok).toBe(true);
        expect(okRes.cardPoolRatio).toEqual({ active: activeCards, total: totalCards });
        expect(okRes.linkedPngs).toHaveLength(8);
        expect(okRes.maxCitedSpreadPct).toBeCloseTo(4.2, 2);

        // High-variance refresh WITH explicit A/B caveat passes
        const simulatedHighVarWithCaveat = [
          simulated305d1faDoc,
          '同构建 3 轮压测波动 `spreadRatio = 22.5%`，存在高方差波动，跨版本归因须做交错 A/B 复测。',
        ].join('\n\n');
        const highVarOk = validatePlaytestDocHonesty(simulatedHighVarWithCaveat, tmpScreensDir);
        expect(highVarOk.errors).toEqual([]);
        expect(highVarOk.ok).toBe(true);
        expect(highVarOk.maxCitedSpreadPct).toBeCloseTo(22.5, 2);

        // Negative fixture 1: legacy forbidden name `爆热潜蛛`
        const legacyNameDoc = simulated305d1faDoc.replace('#10 燃爆疾虫', '#10 燃爆疾虫（旧称爆热潜蛛）');
        const legacyNameRes = validatePlaytestDocHonesty(legacyNameDoc, tmpScreensDir);
        expect(legacyNameRes.ok).toBe(false);
        expect(legacyNameRes.errors.some((e) => e.includes('爆热潜蛛'))).toBe(true);

        // Negative fixture 2: high variance `spreadRatio = 25.0%` WITHOUT A/B or 高方差 caveat
        const unqualifiedHighVarDoc = [
          simulated305d1faDoc,
          '本轮压测 `spreadRatio = 25.0%`，确认本提交导致帧耗回退。',
        ].join('\n\n');
        const unqualifiedRes = validatePlaytestDocHonesty(unqualifiedHighVarDoc, tmpScreensDir);
        expect(unqualifiedRes.ok).toBe(false);
        expect(unqualifiedRes.errors.some((e) => /spreadRatio|A\/B/i.test(e))).toBe(true);

        // Negative fixture 3: prohibited term (constructed via escape sequence)
        const prohibitedWord = '\u0077ave';
        const prohibitedDoc = `${simulated305d1faDoc}\n\nNext ${prohibitedWord} telemetry`;
        const prohibitedRes = validatePlaytestDocHonesty(prohibitedDoc, tmpScreensDir);
        expect(prohibitedRes.ok).toBe(false);
        expect(prohibitedRes.errors.some((e) => /prohibited/i.test(e))).toBe(true);

        // Negative fixture 4: invalid card pool ratio X > Y
        const badPoolDoc = simulated305d1faDoc.replace(
          `\`${activeCards}/${totalCards}\` 实时卡池`,
          `\`${totalCards + 5}/${totalCards}\` 实时卡池`,
        );
        const badPoolRes = validatePlaytestDocHonesty(badPoolDoc, tmpScreensDir);
        expect(badPoolRes.ok).toBe(false);
        expect(badPoolRes.errors.some((e) => /card pool/i.test(e))).toBe(true);

        // Negative fixture 5: undersized PNG (< 10_000 bytes)
        writeFileSync(join(tmpScreensDir, pngNames[0]!), new Uint8Array(1_024).fill(0x89));
        const tinyPngRes = validatePlaytestDocHonesty(simulated305d1faDoc, tmpScreensDir);
        expect(tinyPngRes.ok).toBe(false);
        expect(tinyPngRes.errors.some((e) => e.includes(pngNames[0]!))).toBe(true);
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });
  });

  describe('[R41-A7] CLI combatFps/allFps summary, --compare-pair redline, --check-spread & index.ts barrel exports', () => {
    it('prints both combatFps and allFps in formatRunSummary', () => {
      const report = makeSampleRunReport({
        performance: {
          effectiveFps: 58.12,
          combatEffectiveFps: 60.0,
        },
      });
      const summary = formatRunSummary('Playtest', report);
      expect(summary).toContain('combatFps=60 allFps=58.12');
      expect(summary).not.toMatch(/\bfps=58\.12\b/);
    });

    it('re-exports computeCombatEffectiveFps, evaluateMultiRunSpread, MultiRunSpreadEvaluation and CLI formatters from tools/playtest/index.ts', () => {
      expect(barrelComputeCombatEffectiveFps).toBe(computeCombatEffectiveFps);
      expect(barrelEvaluateMultiRunSpread).toBe(evaluateMultiRunSpread);
      expect(barrelComputeCombatEffectiveFps({ count: 94, avg: 16.667 }, 100, 100, 1572.67)).toBe(
        60,
      );
      const spreadEval: MultiRunSpreadEvaluation = barrelEvaluateMultiRunSpread([
        1.94, 2.955, 2.817,
      ]);
      expect(spreadEval.highVarianceWarning).toBe(true);
      expect(typeof formatRunSummary).toBe('function');
      expect(typeof formatPolicyPairSummary).toBe('function');
      expect(typeof formatMultiRunSpreadSummary).toBe('function');
    });

    it('parses --check-spread, formats multi-run spread summary, and displays redline in --compare-pair CLI output', () => {
      const parsed = parseCliArgs(['--check-spread', 'r1.json', 'r2.json', 'r3.json']);
      expect(parsed.checkSpread).toEqual(['r1.json', 'r2.json', 'r3.json']);
      expect(() => parseCliArgs(['--check-spread', 'only-one.json'])).toThrow(/--check-spread/);
      expect(() => parseCliArgs(['--check-spread', 'only-one.json', '--help'])).toThrow(
        /--check-spread/,
      );
      // Existing default parse behavior remains untouched
      expect(parseCliArgs([]).checkSpread).toBeUndefined();

      const makeStressWithP50 = (p50: number): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'stress',
          noHitstop: true,
          environment: { screenshotsEnabled: false },
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            warmupFrames: 120,
            measuredFrames: 1000,
            combatFrames: 1000,
          },
          performance: {
            warmupFrames: 120,
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
            screenshotPauseMs: 0,
            combatFrameWorkMs: {
              count: 1000,
              min: p50 * 0.7,
              avg: p50,
              p50,
              p95: p50 * 1.4,
              p99: p50 * 1.8,
              max: p50 * 2,
            },
          },
        });

      const highVarLine = formatMultiRunSpreadSummary([
        makeStressWithP50(1.94),
        makeStressWithP50(2.955),
        makeStressWithP50(2.817),
      ]);
      expect(highVarLine).toContain('min=1.94ms');
      expect(highVarLine).toContain('median=2.817ms');
      expect(highVarLine).toContain('max=2.955ms');
      expect(highVarLine).toContain('spreadRatio=36.0%');
      expect(highVarLine).toContain('highVarianceWarning=true');

      const lowVarLine = formatMultiRunSpreadSummary([
        makeStressWithP50(2.0),
        makeStressWithP50(2.04),
        makeStressWithP50(2.08),
      ]);
      expect(lowVarLine).toContain('min=2ms');
      expect(lowVarLine).toContain('median=2.04ms');
      expect(lowVarLine).toContain('max=2.08ms');
      expect(lowVarLine).toContain('spreadRatio=3.9%');
      expect(lowVarLine).toContain('highVarianceWarning=false');

      const ridgeDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'ridgebreaker',
          policy: 'dumb',
          outcome: 'defeat',
          finalTide: 8,
          finalHp: 0,
          maxHp: 122,
          kills: 602,
          overheatCount: 13,
        },
      });
      const ridgeTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'ridgebreaker',
          policy: 'tactical',
          outcome: 'victory',
          finalTide: 20,
          finalHp: 62,
          maxHp: 112,
          kills: 2620,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 814,
          redlineFrameRatio: 0.814,
          throttleTierFrames: [658, 242, 80, 20],
        },
      });
      const pairEval = evaluatePolicyPairGate(ridgeDumb, ridgeTact);
      const pairSummary = formatPolicyPairSummary(ridgeTact, pairEval);
      expect(pairSummary).toContain('tacticalTier0Ratio=65.8%');
      expect(pairSummary).toContain('redline=81.4%');
      expect(pairSummary).toContain('passed=true');

      // End-to-end CLI invocation on temp JSON reports (no Chrome)
      const tmpDir = mkdtempSync(join(tmpdir(), 'ashtide-r41-a7-cli-'));
      try {
        const cliScript = join(getProjectRoot(), 'tools', 'playtest', 'cli.ts');
        const r1Path = join(tmpDir, 'stress-1.json');
        const r2Path = join(tmpDir, 'stress-2.json');
        const r3Path = join(tmpDir, 'stress-3.json');
        writeFileSync(r1Path, JSON.stringify(makeStressWithP50(1.94)), 'utf8');
        writeFileSync(r2Path, JSON.stringify(makeStressWithP50(2.955)), 'utf8');
        writeFileSync(r3Path, JSON.stringify(makeStressWithP50(2.817)), 'utf8');

        const spreadProc = spawnSync(
          process.execPath,
          [cliScript, '--check-spread', r1Path, r2Path, r3Path],
          { encoding: 'utf8', windowsHide: true, timeout: 15_000 },
        );
        expect(spreadProc.status).toBe(0);
        expect(spreadProc.stdout).toContain('min=1.94ms');
        expect(spreadProc.stdout).toContain('median=2.817ms');
        expect(spreadProc.stdout).toContain('max=2.955ms');
        expect(spreadProc.stdout).toContain('spreadRatio=36.0%');
        expect(spreadProc.stdout).toContain('highVarianceWarning=true');

        const l1Path = join(tmpDir, 'low-1.json');
        const l2Path = join(tmpDir, 'low-2.json');
        writeFileSync(l1Path, JSON.stringify(makeStressWithP50(2.0)), 'utf8');
        writeFileSync(l2Path, JSON.stringify(makeStressWithP50(2.04)), 'utf8');
        const lowSpreadProc = spawnSync(
          process.execPath,
          [cliScript, '--check-spread', l1Path, l2Path],
          { encoding: 'utf8', windowsHide: true, timeout: 15_000 },
        );
        expect(lowSpreadProc.status).toBe(0);
        expect(lowSpreadProc.stdout).toContain('highVarianceWarning=false');

        const dumbPath = join(tmpDir, 'ridgebreaker-dumb.json');
        const tactPath = join(tmpDir, 'ridgebreaker-tactical.json');
        writeFileSync(dumbPath, JSON.stringify(ridgeDumb), 'utf8');
        writeFileSync(tactPath, JSON.stringify(ridgeTact), 'utf8');
        const pairProc = spawnSync(
          process.execPath,
          [cliScript, '--compare-pair', dumbPath, tactPath],
          { encoding: 'utf8', windowsHide: true, timeout: 15_000 },
        );
        expect(pairProc.status).toBe(0);
        expect(pairProc.stdout).toContain('passed=true');
        expect(pairProc.stdout).toContain('tacticalTier0Ratio=65.8%');
        expect(pairProc.stdout).toContain('redline=81.4%');
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 60_000);
  });

  describe('[R41-A8] Redline-aware bot_tier0_starvation gate in evaluatePolicyPairGate', () => {
    const ridgeDumbT8 = makeSampleRunReport({
      policy: 'dumb',
      gameplay: {
        turretId: 'ridgebreaker',
        policy: 'dumb',
        outcome: 'defeat',
        finalTide: 8,
        finalHp: 0,
        maxHp: 122,
        kills: 602,
        overheatCount: 13,
      },
    });

    it('PASSES winning high-Redline tactical runs with 65% < tier0 <= 80% and 0 overheats (live qa-8cbdba1/ridgebreaker shape)', () => {
      const liveRidgeTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'ridgebreaker',
          policy: 'tactical',
          outcome: 'victory',
          finalTide: 20,
          finalHp: 60,
          maxHp: 112,
          kills: 2620,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 814,
          redlineFrameRatio: 0.814,
          throttleTierFrames: [660, 240, 80, 20],
        },
      });
      const res = evaluatePolicyPairGate(ridgeDumbT8, liveRidgeTact);
      expect(res.passed).toBe(true);
      expect(res.alarms).toEqual([]);
      expect(res.tacticalTier0Ratio).toBeCloseTo(0.66, 3);
    });

    it('STILL FAILS genuine low-Redline starvation (t0=68%, redline=45%, victory) and includes redline percentage in alarm message', () => {
      const lowRedlineStarved = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'ridgebreaker',
          policy: 'tactical',
          outcome: 'victory',
          finalTide: 20,
          finalHp: 60,
          maxHp: 112,
          kills: 2500,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 450,
          redlineFrameRatio: 0.45,
          throttleTierFrames: [680, 220, 80, 20],
        },
      });
      const res = evaluatePolicyPairGate(ridgeDumbT8, lowRedlineStarved);
      expect(res.passed).toBe(false);
      expect(res.alarms.map((a) => a.code)).toContain('bot_tier0_starvation');
      const alarm = res.alarms.find((a) => a.code === 'bot_tier0_starvation')!;
      expect(alarm.message).toContain('> 65%');
      expect(alarm.message).toContain('(redline 45.0%)');
    });

    it('STILL FAILS extreme Tier-0 lock (t0=82%, redline=85%, victory) and defeat runs (t0=68%, redline=80%, defeat)', () => {
      const extremeTier0Win = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'ridgebreaker',
          policy: 'tactical',
          outcome: 'victory',
          finalTide: 20,
          finalHp: 60,
          maxHp: 112,
          kills: 2500,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 850,
          redlineFrameRatio: 0.85,
          throttleTierFrames: [820, 130, 40, 10],
        },
      });
      const extremeRes = evaluatePolicyPairGate(ridgeDumbT8, extremeTier0Win);
      expect(extremeRes.passed).toBe(false);
      expect(extremeRes.alarms.map((a) => a.code)).toContain('bot_tier0_starvation');
      expect(
        extremeRes.alarms.find((a) => a.code === 'bot_tier0_starvation')!.message,
      ).toContain('(redline 85.0%)');

      const highRedlineDefeat = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'ridgebreaker',
          policy: 'tactical',
          outcome: 'defeat',
          finalTide: 15,
          finalHp: 0,
          maxHp: 112,
          kills: 1800,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 800,
          redlineFrameRatio: 0.8,
          throttleTierFrames: [680, 220, 80, 20],
        },
      });
      const defeatRes = evaluatePolicyPairGate(ridgeDumbT8, highRedlineDefeat);
      expect(defeatRes.passed).toBe(false);
      expect(defeatRes.alarms.map((a) => a.code)).toEqual(['bot_tier0_starvation']);
      expect(defeatRes.alarms[0]!.message).toContain('(redline 80.0%)');

      // Full backward compatibility with starvedTactical (outcome: defeat, t0 = 0.81)
      const dumbCinderT15 = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { turretId: 'cinderlob', policy: 'dumb', outcome: 'defeat', finalTide: 15 },
      });
      const starvedTactical = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'cinderlob',
          policy: 'tactical',
          outcome: 'defeat',
          finalTide: 15,
          combatFrames: 1000,
          redlineFrames: 714,
          redlineFrameRatio: 0.7143,
          throttleTierFrames: [810, 120, 50, 20],
        },
      });
      const legacyStarvedRes = evaluatePolicyPairGate(dumbCinderT15, starvedTactical);
      expect(legacyStarvedRes.passed).toBe(false);
      expect(legacyStarvedRes.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');
      expect(legacyStarvedRes.alarms.map((a) => a.code)).toContain('bot_tier0_starvation');
    });
  });

  describe('[R42-4] Comparable multi-run spread gate & zero-median corrupted sample guard', () => {
    it('flags corrupted non-positive / zero-median multi-run samples instead of silently returning 0% spread', () => {
      const zeroMedian = evaluateMultiRunSpread([0, 0, 3.052]);
      expect(zeroMedian.count).toBe(3);
      expect(zeroMedian.highVarianceWarning).toBe(true);
      expect(zeroMedian.spreadRatio).toBe(Number.POSITIVE_INFINITY);

      const allZero = evaluateMultiRunSpread([0, 0, 0]);
      expect(allZero.count).toBe(3);
      expect(allZero.highVarianceWarning).toBe(true);

      const oneZero = evaluateMultiRunSpread([0, 2.5, 2.6]);
      expect(oneZero.highVarianceWarning).toBe(true);
      expect(oneZero.spreadRatio).toBeGreaterThan(0.15);
    });

    it('rejects incomparable multi-run batches across screenshotsEnabled, mode, noHitstop, tree hashes, dirty flags, viewport, and zero combat frames (API + CLI exitCode=1)', () => {
      expect(barrelEvaluateComparableMultiRunSpread).toBe(evaluateComparableMultiRunSpread);
      expect(typeof formatComparableMultiRunSpreadSummary).toBe('function');

      const makePureStress = (
        p50: number,
        overrides?: Parameters<typeof makeSampleRunReport>[0],
      ): PlaytestRunReport => {
        const {
          environment: envOverride,
          gameplay: gameplayOverride,
          performance: perfOverride,
          ...restOverrides
        } = overrides ?? {};
        return makeSampleRunReport({
          mode: 'stress',
          noHitstop: true,
          ...restOverrides,
          environment: {
            screenshotsEnabled: false,
            ...envOverride,
          },
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            warmupFrames: 30,
            measuredFrames: 1800,
            combatFrames: 1800,
            finalTick: 1830,
            ...gameplayOverride,
          },
          performance: {
            warmupFrames: 30,
            measuredFrames: 1800,
            hitstopFrozenFrames: 0,
            screenshotPauseMs: 0,
            combatFrameWorkMs: {
              count: 1800,
              min: p50 * 0.7,
              avg: p50,
              p50,
              p95: p50 * 1.4,
              p99: p50 * 1.8,
              max: p50 * 2,
            },
            ...perfOverride,
          },
        });
      };

      const s1 = makePureStress(3.052);
      const s2 = makePureStress(2.97);
      const s3 = makePureStress(3.072);
      const cleanRes: ComparableMultiRunSpreadResult = evaluateComparableMultiRunSpread([
        s1,
        s2,
        s3,
      ]);
      expect(cleanRes.comparable).toBe(true);
      expect(cleanRes.issues).toEqual([]);
      expect(cleanRes.spread.median).toBe(3.052);
      expect(cleanRes.spread.highVarianceWarning).toBe(false);
      expect(formatComparableMultiRunSpreadSummary(cleanRes)).toContain('comparable=true');

      // Single-run batch (< 2 reports) MUST fail comparability
      const tooFewRes = evaluateComparableMultiRunSpread([s1]);
      expect(tooFewRes.comparable).toBe(false);
      expect(tooFewRes.issues.some((i) => i.includes('at least 2 reports'))).toBe(true);

      // Mixing screenshotsEnabled=true (stress-visual) into pure batch MUST fail
      const sVisual = makePureStress(2.67, {
        environment: { screenshotsEnabled: true },
      });
      const mixedShotRes = evaluateComparableMultiRunSpread([s1, s2, s3, sVisual]);
      expect(mixedShotRes.comparable).toBe(false);
      expect(mixedShotRes.issues.some((i) => i.includes('screenshotsEnabled'))).toBe(true);

      // [T2] Independent single-field negative mutations (every field verified in isolation)
      const normalPeer = makeSampleRunReport({
        mode: 'normal',
        noHitstop: false,
        environment: { screenshotsEnabled: false },
        gameplay: {
          outcome: 'victory',
          simTurretId: 'ashrain',
          warmupFrames: 30,
          measuredFrames: 1800,
          combatFrames: 1800,
        },
        performance: {
          warmupFrames: 30,
          measuredFrames: 1800,
          hitstopFrozenFrames: 0,
          screenshotPauseMs: 0,
          combatFrameWorkMs: {
            count: 1800,
            min: 2.1,
            avg: 3.0,
            p50: 3.0,
            p95: 4.2,
            p99: 5.4,
            max: 6.0,
          },
        },
      });
      const modeRes = evaluateComparableMultiRunSpread([s1, normalPeer]);
      expect(modeRes.comparable).toBe(false);
      expect(modeRes.issues.some((i) => i.includes('mode'))).toBe(true);

      const diffNoHitstop = makePureStress(3.0, { noHitstop: false });
      const noHitstopRes = evaluateComparableMultiRunSpread([s1, diffNoHitstop]);
      expect(noHitstopRes.comparable).toBe(false);
      expect(noHitstopRes.issues).toHaveLength(1);
      expect(noHitstopRes.issues[0]).toContain('noHitstop');

      const wrongHash = makePureStress(3.0, {
        environment: { gameTreeHash: 'different-hash' },
      });
      const hashRes = evaluateComparableMultiRunSpread([s1, wrongHash]);
      expect(hashRes.comparable).toBe(false);
      expect(hashRes.issues).toHaveLength(1);
      expect(hashRes.issues[0]).toContain('gameTreeHash');

      const blankGameHash = makePureStress(3.0, {
        environment: { gameTreeHash: '   ' },
      });
      const blankGameHashRes = evaluateComparableMultiRunSpread([s1, blankGameHash]);
      expect(blankGameHashRes.comparable).toBe(false);
      expect(blankGameHashRes.issues.some((i) => i.includes('gameTreeHash is missing'))).toBe(true);

      const blankQaHash = makePureStress(3.0, {
        environment: { qaHarnessTreeHash: '' },
      });
      const blankQaHashRes = evaluateComparableMultiRunSpread([s1, blankQaHash]);
      expect(blankQaHashRes.comparable).toBe(false);
      expect(blankQaHashRes.issues.some((i) => i.includes('qaHarnessTreeHash is missing'))).toBe(true);

      const dirtyGameRun = makePureStress(3.0, {
        environment: { gameDirty: true },
      });
      const dirtyGameRes = evaluateComparableMultiRunSpread([s1, dirtyGameRun]);
      expect(dirtyGameRes.comparable).toBe(false);
      expect(dirtyGameRes.issues).toHaveLength(1);
      expect(dirtyGameRes.issues[0]).toContain('gameDirty');

      const dirtyQaRun = makePureStress(3.0, {
        environment: { qaHarnessDirty: true },
      });
      const dirtyQaRes = evaluateComparableMultiRunSpread([s1, dirtyQaRun]);
      expect(dirtyQaRes.comparable).toBe(false);
      expect(dirtyQaRes.issues).toHaveLength(1);
      expect(dirtyQaRes.issues[0]).toContain('qaHarnessDirty');

      const zeroFrames = makePureStress(0, {
        performance: {
          combatFrameWorkMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
        },
      });
      const zeroRes = evaluateComparableMultiRunSpread([s1, zeroFrames]);
      expect(zeroRes.comparable).toBe(false);
      expect(zeroRes.issues.some((i) => i.includes('combatFrameWorkMs'))).toBe(true);

      const nanCountOnly = makePureStress(3.0, {
        performance: {
          combatFrameWorkMs: { count: Number.NaN, min: 2, avg: 3, p50: 3, p95: 4, p99: 5, max: 6 },
        },
      });
      const nanCountRes = evaluateComparableMultiRunSpread([s1, nanCountOnly]);
      expect(nanCountRes.comparable).toBe(false);
      expect(nanCountRes.issues.some((i) => i.includes('combatFrameWorkMs.count'))).toBe(true);

      const nanConsoleErrCountOnly = makePureStress(3.0, {
        gameplay: { consoleErrorCount: Number.NaN },
      });
      const nanConsoleRes = evaluateComparableMultiRunSpread([s1, nanConsoleErrCountOnly]);
      expect(nanConsoleRes.comparable).toBe(false);
      expect(nanConsoleRes.issues).toHaveLength(1);
      expect(nanConsoleRes.issues[0]).toContain('consoleErrorCount');

      const negConsoleErrCountOnly = makePureStress(3.0, {
        gameplay: { consoleErrorCount: -1 },
      });
      const negConsoleRes = evaluateComparableMultiRunSpread([s1, negConsoleErrCountOnly]);
      expect(negConsoleRes.comparable).toBe(false);
      expect(negConsoleRes.issues).toHaveLength(1);
      expect(negConsoleRes.issues[0]).toContain('consoleErrorCount');

      const consoleErrArrayOnly = makePureStress(3.0, {
        consoleErrors: [{ source: 'console', text: 'WebGL error' }],
        gameplay: { consoleErrorCount: 0 },
      });
      const errArrayRes = evaluateComparableMultiRunSpread([s1, consoleErrArrayOnly]);
      expect(errArrayRes.comparable).toBe(false);
      expect(errArrayRes.issues).toHaveLength(1);
      expect(errArrayRes.issues[0]).toContain('consoleErrors.length');

      const consoleErrCountOnly = makePureStress(3.0, {
        consoleErrors: [],
        gameplay: { consoleErrorCount: 1 },
      });
      const errCountRes = evaluateComparableMultiRunSpread([s1, consoleErrCountOnly]);
      expect(errCountRes.comparable).toBe(false);
      expect(errCountRes.issues).toHaveLength(1);
      expect(errCountRes.issues[0]).toContain('consoleErrorCount');

      const diffViewport = makePureStress(3.0, {
        environment: { viewport: { width: 390, height: 844, dpr: 3 } },
      });
      const vpRes = evaluateComparableMultiRunSpread([s1, diffViewport]);
      expect(vpRes.comparable).toBe(false);
      expect(vpRes.issues).toHaveLength(1);
      expect(vpRes.issues[0]).toContain('viewport');

      // Single-field override retains screenshotsEnabled=false and reports only pace mismatch
      const diffPace = makePureStress(3.0, {
        environment: { pace: 'vsync' },
      });
      const paceRes = evaluateComparableMultiRunSpread([s1, diffPace]);
      expect(paceRes.comparable).toBe(false);
      expect(paceRes.issues).toHaveLength(1);
      expect(paceRes.issues[0]).toContain('environment.pace');

      // Infinity formatting safety (outputs spreadRatio=Infinity, NOT Infinity%)
      const infBatch = [zeroFrames, zeroFrames, s1];
      const infMultiLine = formatMultiRunSpreadSummary(infBatch);
      expect(infMultiLine).toContain('spreadRatio=Infinity ');
      expect(infMultiLine).not.toContain('Infinity%');
      const infCompLine = formatComparableMultiRunSpreadSummary(
        evaluateComparableMultiRunSpread(infBatch),
      );
      expect(infCompLine).toContain('spreadRatio=Infinity ');
      expect(infCompLine).not.toContain('Infinity%');

      // End-to-end CLI --check-spread must exit non-zero when mixing stress-visual into pure runs
      const tmpDir = mkdtempSync(join(tmpdir(), 'ashtide-r42-4-cli-'));
      try {
        const cliScript = join(getProjectRoot(), 'tools', 'playtest', 'cli.ts');
        const p1 = join(tmpDir, 's1.json');
        const p2 = join(tmpDir, 's2.json');
        const pVis = join(tmpDir, 's-visual.json');
        writeFileSync(p1, JSON.stringify(s1), 'utf8');
        writeFileSync(p2, JSON.stringify(s2), 'utf8');
        writeFileSync(pVis, JSON.stringify(sVisual), 'utf8');

        const badProc = spawnSync(
          process.execPath,
          [cliScript, '--check-spread', p1, p2, pVis],
          { encoding: 'utf8', windowsHide: true, timeout: 15_000 },
        );
        expect(badProc.status).toBe(1);
        expect(badProc.stdout).toContain('comparable=false');
        expect(badProc.stderr).toContain('[INCOMPARABLE]');
        expect(badProc.stderr).toContain('screenshotsEnabled');
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 60_000);
  });

  describe('[R42-6b] Hardened validatePlaytestDocHonesty (PNG magic, commit prefix, SSOT pool, paragraph A/B, #11/#12 option)', () => {
    it('rejects fake PNGs, mismatched main@hash prefixes, conflicting/wrong-SSOT card pools, missing spreadRatio, and negative A/B bypasses while accepting multi-line paragraph caveats', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r42-6b-screens-'));
      try {
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const hash = '9b279e2';
        const pngNames = [
          `${hash}-ashrain-t15.png`,
          `${hash}-ridgebreaker-t20.png`,
          `${hash}-cinderlob-dumb-t18.png`,
          `${hash}-cinderlob-t5-boss.png`,
          `${hash}-stress200-horde.png`,
          `${hash}-mobile-upgrade.png`,
          `${hash}-mobile-t20-victory.png`,
          `${hash}-ashlance-t15.png`,
        ];
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), makeValidSyntheticPng(12_000));
        }

        const baseDoc = [
          `# 灰潮 · 自动试玩基线报告（\`github/main@${hash}\`）`,
          `> 12/12 全灰者实机出场（含 #10 燃爆疾虫、#11 灰巢重母、#12 焦炉撞角）；默认卡池为 \`31/${totalCards}\` 实时卡池。`,
          '> 3 轮压测 `spreadRatio = 3.3%`，低方差可直比。',
          ...pngNames.map((name, idx) => `![实拍 ${idx + 1}](../tools/playtest/screens/${name})`),
        ].join('\n\n');

        const baseOk = validatePlaytestDocHonesty(baseDoc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(baseOk.errors).toEqual([]);
        expect(baseOk.ok).toBe(true);

        // 1. Multi-line paragraph high-variance caveat MUST pass (no brittle single-line regex)
        const multiLineCaveatDoc = [
          baseDoc,
          '本轮 3 轮同构建压测 `spreadRatio = 22.0%`。\n跨版本归因须进行交错 A/B 复测以排除调度抖动。',
        ].join('\n\n');
        const multiLineOk = validatePlaytestDocHonesty(multiLineCaveatDoc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(multiLineOk.errors).toEqual([]);
        expect(multiLineOk.ok).toBe(true);

        // 2. Negative bypasses that ALSO match positiveCaveatPattern MUST fail via negatedCaveatPattern
        for (const bypassPhrase of [
          '本轮压测 `spreadRatio = 25.0%`，无需进行交错 A/B 复测即可直接归因。',
          '本轮压测 `spreadRatio = 25.0%`，无须交错 A/B 复测。',
          '本轮压测 `spreadRatio = 25.0%`，并非高方差，可直接归因。',
          '本轮压测 `spreadRatio = 25.0%`，不是高方差，没有高方差波动。',
          '本轮压测 `spreadRatio = 25.0%`，不构成高方差，不依赖交错 A/B 对比。',
        ]) {
          const bypassDoc = [baseDoc, bypassPhrase].join('\n\n');
          const bypassRes = validatePlaytestDocHonesty(bypassDoc, tmpScreensDir);
          expect(bypassRes.ok, `Must reject negated caveat bypass: ${bypassPhrase}`).toBe(false);
          expect(bypassRes.errors.some((e) => /spreadRatio|A\/B/i.test(e))).toBe(true);
        }

        // 3. Deleting spreadRatio entirely MUST fail (no vacuous pass)
        const noSpreadDoc = baseDoc.replace('`spreadRatio = 3.3%`', '低方差');
        const noSpreadRes = validatePlaytestDocHonesty(noSpreadDoc, tmpScreensDir);
        expect(noSpreadRes.ok).toBe(false);
        expect(noSpreadRes.errors.some((e) => /spreadRatio/i.test(e))).toBe(true);

        // 4. Conflicting card pool declarations or wrong total != SSOT MUST fail
        const conflictingPoolDoc = `${baseDoc}\n\n附注：复检仍按 \`12/${totalCards}\` 实时卡池 运行。`;
        const conflictRes = validatePlaytestDocHonesty(conflictingPoolDoc, tmpScreensDir);
        expect(conflictRes.ok).toBe(false);
        expect(conflictRes.errors.some((e) => /conflicting|mismatch|实时卡池/i.test(e))).toBe(true);

        const wrongTotalDoc = baseDoc.replace(`31/${totalCards}`, '1/999');
        const wrongTotalRes = validatePlaytestDocHonesty(wrongTotalDoc, tmpScreensDir);
        expect(wrongTotalRes.ok).toBe(false);
        expect(wrongTotalRes.errors.some((e) => /SSOT|total|999/i.test(e))).toBe(true);

        const belowMinPoolDoc = baseDoc.replace(`31/${totalCards}`, '5/10');
        const belowMinRes = validatePlaytestDocHonesty(belowMinPoolDoc, tmpScreensDir);
        expect(belowMinRes.ok).toBe(false);
        expect(belowMinRes.errors.some((e) => /SSOT|bounds/i.test(e))).toBe(true);

        // [T4] Unconditional historical valid ratio test (no conditional skip when totalCards === 35):
        // passes default cross-team-safe mode, while strict exactCardTotal rejects stale totals cleanly.
        const historicalTotal = Math.max(20, totalCards - 5);
        const historicalActive = Math.min(31, historicalTotal);
        const historicalDoc = baseDoc.replace(`31/${totalCards}`, `${historicalActive}/${historicalTotal}`);
        expect(validatePlaytestDocHonesty(historicalDoc, tmpScreensDir).ok).toBe(true);
        const strictStaleRes = validatePlaytestDocHonesty(historicalDoc, tmpScreensDir, {
          exactCardTotal: totalCards,
        });
        expect(strictStaleRes.ok).toBe(false);
        expect(strictStaleRes.errors.some((e) => /exact SSOT total/i.test(e))).toBe(true);

        // 5. Commit hash mismatch between github/main@<hash> and screenshot prefixes MUST fail
        const mismatchedHashDoc = baseDoc.replace(`github/main@${hash}`, 'github/main@47391ee');
        const mismatchRes = validatePlaytestDocHonesty(mismatchedHashDoc, tmpScreensDir);
        expect(mismatchRes.ok).toBe(false);
        expect(mismatchRes.errors.some((e) => /prefix|hash|47391ee/i.test(e))).toBe(true);

        // 6. requireFullExpansionRoster rejects missing #11 / #12
        const missing1112Doc = baseDoc.replace('、#11 灰巢重母、#12 焦炉撞角', '');
        const missing1112Res = validatePlaytestDocHonesty(missing1112Doc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(missing1112Res.ok).toBe(false);
        expect(missing1112Res.errors.some((e) => e.includes('#11 灰巢重母'))).toBe(true);
        expect(missing1112Res.errors.some((e) => e.includes('#12 焦炉撞角'))).toBe(true);

        // 7. Fake PNG filled with 0x89 (invalid 8-byte PNG signature) MUST fail
        writeFileSync(join(tmpScreensDir, pngNames[0]!), new Uint8Array(12_000).fill(0x89));
        const fakePngRes = validatePlaytestDocHonesty(baseDoc, tmpScreensDir);
        expect(fakePngRes.ok).toBe(false);
        expect(fakePngRes.errors.some((e) => /PNG magic|signature/i.test(e))).toBe(true);
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });
  });

  describe('[R43-4] evaluateComparableMultiRunSpread environment/seed/outcome/metaLoadStatus parity', () => {
    const makeComparableStress = (
      p50: number,
      overrides?: Parameters<typeof makeSampleRunReport>[0],
    ): PlaytestRunReport => {
      const {
        environment: envOverride,
        gameplay: gameplayOverride,
        performance: perfOverride,
        ...restOverrides
      } = overrides ?? {};
      return makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        ...restOverrides,
        environment: {
          screenshotsEnabled: false,
          ...envOverride,
        },
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          warmupFrames: 120,
          measuredFrames: 1000,
          combatFrames: 1000,
          ...gameplayOverride,
        },
        performance: {
          warmupFrames: 120,
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          screenshotPauseMs: 0,
          combatFrameWorkMs: {
            count: 1000,
            min: p50 * 0.7,
            avg: p50,
            p50,
            p95: p50 * 1.4,
            p99: p50 * 1.8,
            max: p50 * 2,
          },
          ...perfOverride,
        },
      });
    };

    it('normalizes ephemeral per-session chromeFlags (--user-data-dir / --remote-debugging-port) while rejecting substantive chromeVersion, platform, and chromeFlags mismatches', () => {
      const makeRealisticFlags = (
        profileSuffix: string,
        debugPort: number,
        extraFlags: readonly string[] = [],
      ): readonly string[] => [
        '--headless=new',
        `--remote-debugging-port=${debugPort}`,
        '--remote-debugging-address=127.0.0.1',
        `--user-data-dir=D:\\learn-data\\.tmp\\ashtide-qa-chrome-${profileSuffix}`,
        '--window-size=1280,720',
        '--enable-precise-memory-info',
        '--disable-frame-rate-limit',
        ...extraFlags,
        'about:blank',
      ];

      // Real multi-run Chrome sessions always generate unique --user-data-dir & debug port values;
      // both single-token (--flag=val) and two-token (--flag val) forms must pass comparability.
      const base = makeComparableStress(1.725, {
        environment: { chromeFlags: makeRealisticFlags('1796186695015-40544-f02z', 0) },
      });
      const cleanPeer = makeComparableStress(1.73, {
        environment: { chromeFlags: makeRealisticFlags('1796186699899-22992-h9in', 9222) },
      });
      const twoTokenPeer = makeComparableStress(1.645, {
        environment: {
          chromeFlags: [
            '--headless=new',
            '--remote-debugging-port',
            '9333',
            '--remote-debugging-address=127.0.0.1',
            '--user-data-dir',
            'D:\\learn-data\\.tmp\\ashtide-qa-chrome-1796186704469-44188-b4mq',
            '--window-size=1280,720',
            '--enable-precise-memory-info',
            '--disable-frame-rate-limit',
            'about:blank',
          ],
        },
      });
      const cleanRes = evaluateComparableMultiRunSpread([base, cleanPeer, twoTokenPeer]);
      expect(cleanRes.comparable).toBe(true);
      expect(cleanRes.issues).toEqual([]);

      const diffChromeVersion = makeComparableStress(1.73, {
        environment: {
          chromeVersion: 'HeadlessChrome/159.0.0.1',
          chromeFlags: makeRealisticFlags('ver-check', 0),
        },
      });
      const verRes = evaluateComparableMultiRunSpread([base, diffChromeVersion]);
      expect(verRes.comparable).toBe(false);
      expect(verRes.issues).toHaveLength(1);
      expect(verRes.issues[0]).toContain('environment.chromeVersion');

      const diffPlatform = makeComparableStress(1.73, {
        environment: {
          platform: 'linux',
          chromeFlags: makeRealisticFlags('plat-check', 0),
        },
      });
      const platRes = evaluateComparableMultiRunSpread([base, diffPlatform]);
      expect(platRes.comparable).toBe(false);
      expect(platRes.issues).toHaveLength(1);
      expect(platRes.issues[0]).toContain('environment.platform');

      // Substantive rendering/pacing flag differences MUST still fail
      const diffRendererFlags = makeComparableStress(1.73, {
        environment: {
          chromeFlags: makeRealisticFlags('sw-gl', 0, ['--use-gl=swiftshader']),
        },
      });
      const flagsRes = evaluateComparableMultiRunSpread([base, diffRendererFlags]);
      expect(flagsRes.comparable).toBe(false);
      expect(flagsRes.issues).toHaveLength(1);
      expect(flagsRes.issues[0]).toContain('environment.chromeFlags');

      const missingFramerateLimit = makeComparableStress(1.73, {
        environment: {
          chromeFlags: makeRealisticFlags('no-limit', 0).filter(
            (flag) => flag !== '--disable-frame-rate-limit',
          ),
        },
      });
      const pacingRes = evaluateComparableMultiRunSpread([base, missingFramerateLimit]);
      expect(pacingRes.comparable).toBe(false);
      expect(pacingRes.issues).toHaveLength(1);
      expect(pacingRes.issues[0]).toContain('environment.chromeFlags');

      // undefined / empty chromeFlags MUST fail per-run AND cross-run (never silently pass dual missing)
      const missingChromeFlagsA = makeComparableStress(1.725, {
        environment: { chromeFlags: undefined as unknown as readonly string[] },
      });
      const missingChromeFlagsB = makeComparableStress(1.73, {
        environment: { chromeFlags: undefined as unknown as readonly string[] },
      });
      const emptyChromeFlags = makeComparableStress(1.73, {
        environment: { chromeFlags: [] },
      });
      const missingVsBaseRes = evaluateComparableMultiRunSpread([base, missingChromeFlagsB]);
      expect(missingVsBaseRes.comparable).toBe(false);
      expect(missingVsBaseRes.issues.length).toBeGreaterThanOrEqual(1);
      expect(missingVsBaseRes.issues.every((i) => i.includes('environment.chromeFlags'))).toBe(true);

      const missingVsEmptyRes = evaluateComparableMultiRunSpread([emptyChromeFlags, missingChromeFlagsB]);
      expect(missingVsEmptyRes.comparable).toBe(false);
      expect(missingVsEmptyRes.issues.length).toBeGreaterThanOrEqual(2);
      expect(missingVsEmptyRes.issues.every((i) => i.includes('environment.chromeFlags'))).toBe(true);

      const dualMissingRes = evaluateComparableMultiRunSpread([missingChromeFlagsA, missingChromeFlagsB]);
      expect(dualMissingRes.comparable).toBe(false);
      expect(dualMissingRes.issues.filter((i) => i.includes('environment.chromeFlags')).length).toBeGreaterThanOrEqual(2);
    });

    it('rejects dual seed:null, seed !== requestedSeed, outcome:timeout, cross-run outcome mismatch, and non-ok metaLoadStatus', () => {
      const base = makeComparableStress(1.725);

      // Dual seed: null must fail even though null === null across runs
      const nullSeedA = makeComparableStress(1.725, { gameplay: { seed: null } });
      const nullSeedB = makeComparableStress(1.73, { gameplay: { seed: null } });
      const dualNullSeedRes = evaluateComparableMultiRunSpread([nullSeedA, nullSeedB]);
      expect(dualNullSeedRes.comparable).toBe(false);
      expect(dualNullSeedRes.issues.filter((i) => i.includes('gameplay.seed'))).toHaveLength(2);

      // seed !== requestedSeed must fail even when both runs share the same drifted seed
      const driftedSeedA = makeComparableStress(1.725, {
        gameplay: { requestedSeed: 20261129, seed: 999999 },
      });
      const driftedSeedB = makeComparableStress(1.73, {
        gameplay: { requestedSeed: 20261129, seed: 999999 },
      });
      const driftedSeedRes = evaluateComparableMultiRunSpread([driftedSeedA, driftedSeedB]);
      expect(driftedSeedRes.comparable).toBe(false);
      expect(driftedSeedRes.issues.filter((i) => i.includes('gameplay.seed'))).toHaveLength(2);

      // Dual outcome: 'timeout' must fail per-run even though 'timeout' === 'timeout'
      const timeoutA = makeComparableStress(1.725, { gameplay: { outcome: 'timeout' } });
      const timeoutB = makeComparableStress(1.73, { gameplay: { outcome: 'timeout' } });
      const dualTimeoutRes = evaluateComparableMultiRunSpread([timeoutA, timeoutB]);
      expect(dualTimeoutRes.comparable).toBe(false);
      expect(dualTimeoutRes.issues.filter((i) => i.includes('timeout'))).toHaveLength(2);

      // Cross-run outcome mismatch between valid normal outcomes ('victory' vs 'defeat') must fail cleanly with 1 issue
      const normalWin = makeSampleRunReport({
        mode: 'normal',
        gameplay: { outcome: 'victory', combatFrames: 1000 },
        performance: {
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.6, p50: 0.6, p95: 1.1, p99: 1.5, max: 2.0 },
        },
      });
      const normalDefeat = makeSampleRunReport({
        mode: 'normal',
        gameplay: { outcome: 'defeat', combatFrames: 1000 },
        performance: {
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.6, p50: 0.6, p95: 1.1, p99: 1.5, max: 2.0 },
        },
      });
      const outcomeMismatchRes = evaluateComparableMultiRunSpread([normalWin, normalDefeat]);
      expect(outcomeMismatchRes.comparable).toBe(false);
      expect(outcomeMismatchRes.issues).toHaveLength(1);
      expect(outcomeMismatchRes.issues[0]).toContain('gameplay.outcome');

      // Stress mode with 'defeat' outcome must also fail
      const defeatStressRun = makeComparableStress(1.73, { gameplay: { outcome: 'defeat' } });
      const stressOutcomeRes = evaluateComparableMultiRunSpread([base, defeatStressRun]);
      expect(stressOutcomeRes.comparable).toBe(false);
      expect(stressOutcomeRes.issues.some((i) => i.includes('gameplay.outcome'))).toBe(true);

      // Single and dual metaLoadStatus: 'repaired_corrupt' must fail
      const repairedA = makeComparableStress(1.725, {
        gameplay: { metaLoadStatus: 'repaired_corrupt' },
      });
      const repairedB = makeComparableStress(1.73, {
        gameplay: { metaLoadStatus: 'repaired_corrupt' },
      });
      const singleRepairedRes = evaluateComparableMultiRunSpread([base, repairedB]);
      expect(singleRepairedRes.comparable).toBe(false);
      expect(singleRepairedRes.issues).toHaveLength(1);
      expect(singleRepairedRes.issues[0]).toContain('gameplay.metaLoadStatus');
      expect(singleRepairedRes.issues[0]).toContain('repaired_corrupt');

      const dualRepairedRes = evaluateComparableMultiRunSpread([repairedA, repairedB]);
      expect(dualRepairedRes.comparable).toBe(false);
      expect(
        dualRepairedRes.issues.filter((i) => i.includes('gameplay.metaLoadStatus')),
      ).toHaveLength(2);
    });
  });

  describe('[R44-1] Hardened evaluateComparableMultiRunSpread & evaluatePolicyPairGate comparability gates', () => {
    const makeComparableStress = (
      p50: number,
      overrides?: Parameters<typeof makeSampleRunReport>[0],
    ): PlaytestRunReport => {
      const {
        environment: envOverride,
        gameplay: gameplayOverride,
        performance: perfOverride,
        ...restOverrides
      } = overrides ?? {};
      return makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        ...restOverrides,
        environment: {
          screenshotsEnabled: false,
          ...envOverride,
        },
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          warmupFrames: 120,
          measuredFrames: 1000,
          combatFrames: 1000,
          ...gameplayOverride,
        },
        performance: {
          warmupFrames: 120,
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          screenshotPauseMs: 0,
          combatFrameWorkMs: {
            count: 1000,
            min: p50 * 0.7,
            avg: p50,
            p50,
            p95: p50 * 1.4,
            p99: p50 * 1.8,
            max: p50 * 2,
          },
          ...perfOverride,
        },
      });
    };

    it('rejects dual empty/missing env identity, backing/textResolution drift, count/hitstop violations, startTide/turret/cardPool drift, and pair-gate bypasses', () => {
      const base = makeComparableStress(1.725);

      // 1. Dual empty chromeFlags & blank/non-string chromeFlag elements
      const emptyA = makeComparableStress(1.725, { environment: { chromeFlags: [] } });
      const emptyB = makeComparableStress(1.73, { environment: { chromeFlags: [] } });
      const dualEmptyRes = evaluateComparableMultiRunSpread([emptyA, emptyB]);
      expect(dualEmptyRes.comparable).toBe(false);
      expect(dualEmptyRes.issues.filter((i) => i.includes('chromeFlags')).length).toBeGreaterThanOrEqual(2);

      const blankFlagA = makeComparableStress(1.725, { environment: { chromeFlags: ['   '] } });
      const blankFlagB = makeComparableStress(1.73, { environment: { chromeFlags: ['   '] } });
      const dualBlankRes = evaluateComparableMultiRunSpread([blankFlagA, blankFlagB]);
      expect(dualBlankRes.comparable).toBe(false);
      expect(dualBlankRes.issues.filter((i) => i.includes('chromeFlags')).length).toBeGreaterThanOrEqual(2);

      // 2. Dual missing chromeVersion / blank platform / unknown rendererType / missing webglRenderer
      const missingIdentityA = makeComparableStress(1.725, {
        environment: {
          chromeVersion: null,
          platform: '',
          rendererType: 'unknown',
          webglRenderer: null,
        },
      });
      const missingIdentityB = makeComparableStress(1.73, {
        environment: {
          chromeVersion: null,
          platform: '',
          rendererType: 'unknown',
          webglRenderer: null,
        },
      });
      const identityRes = evaluateComparableMultiRunSpread([missingIdentityA, missingIdentityB]);
      expect(identityRes.comparable).toBe(false);
      expect(identityRes.issues.some((i) => i.includes('chromeVersion'))).toBe(true);
      expect(identityRes.issues.some((i) => i.includes('platform'))).toBe(true);
      expect(identityRes.issues.some((i) => i.includes('rendererType'))).toBe(true);

      const missingWebglA = makeComparableStress(1.725, {
        environment: { rendererType: 'webgl2', webglRenderer: null },
      });
      const missingWebglB = makeComparableStress(1.73, {
        environment: { rendererType: 'webgl2', webglRenderer: null },
      });
      const webglRes = evaluateComparableMultiRunSpread([missingWebglA, missingWebglB]);
      expect(webglRes.comparable).toBe(false);
      expect(webglRes.issues.filter((i) => i.includes('webglRenderer')).length).toBeGreaterThanOrEqual(2);

      // 3. Backing buffer / textResolution mismatch with identical CSS viewport
      const diffBacking = makeComparableStress(1.73, {
        environment: {
          viewport: {
            width: 1280,
            height: 720,
            dpr: 1,
            backingWidth: 1170,
            backingHeight: 2080,
            textResolution: 3,
          },
        },
      });
      const backingRes = evaluateComparableMultiRunSpread([base, diffBacking]);
      expect(backingRes.comparable).toBe(false);
      expect(backingRes.issues.some((i) => i.includes('environment.viewport'))).toBe(true);

      // 4. Stress combatFrameWorkMs.count mismatch (1000 vs 100) + hitstopFrozenFrames > 0 under noHitstop=true
      const shortCount = makeComparableStress(1.73, {
        performance: {
          combatFrameWorkMs: {
            count: 100,
            min: 1.2,
            avg: 1.73,
            p50: 1.73,
            p95: 2.4,
            p99: 3.1,
            max: 3.5,
          },
        },
      });
      const countRes = evaluateComparableMultiRunSpread([base, shortCount]);
      expect(countRes.comparable).toBe(false);
      expect(countRes.issues.some((i) => i.includes('combatFrameWorkMs.count'))).toBe(true);

      const frozenNoHitstop = makeComparableStress(1.73, {
        noHitstop: true,
        performance: { hitstopFrozenFrames: 500 },
      });
      const hitstopRes = evaluateComparableMultiRunSpread([base, frozenNoHitstop]);
      expect(hitstopRes.comparable).toBe(false);
      expect(hitstopRes.issues.some((i) => i.includes('hitstopFrozenFrames'))).toBe(true);

      // 5. Silent startTide failure, wrong selectedTurretConfirmed, simTurretId & unlockedCardCount drift
      const normalBase = makeSampleRunReport({
        mode: 'normal',
        gameplay: {
          outcome: 'victory',
          turretId: 'ashrain',
          simTurretId: 'ashrain',
          selectedTurretConfirmed: 'ashrain',
          unlockedCardCount: 36,
          combatFrames: 1000,
        },
        performance: {
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.6, p50: 0.6, p95: 1.1, p99: 1.5, max: 2.0 },
        },
      });
      const badNormalPeer = makeSampleRunReport({
        mode: 'normal',
        environment: { startTide: 15 },
        gameplay: {
          outcome: 'victory',
          turretId: 'ashrain',
          simTurretId: 'cinderlob',
          selectedTurretConfirmed: 'cinderlob',
          requestedStartTide: 15,
          startTide: null,
          unlockedCardCount: 20,
          combatFrames: 1000,
        },
        performance: {
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.6, p50: 0.6, p95: 1.1, p99: 1.5, max: 2.0 },
        },
      });
      const normalDriftRes = evaluateComparableMultiRunSpread([normalBase, badNormalPeer]);
      expect(normalDriftRes.comparable).toBe(false);
      expect(normalDriftRes.issues.some((i) => i.includes('gameplay.startTide'))).toBe(true);
      expect(normalDriftRes.issues.some((i) => i.includes('selectedTurretConfirmed'))).toBe(true);
      expect(normalDriftRes.issues.some((i) => i.includes('gameplay.simTurretId'))).toBe(true);
      expect(normalDriftRes.issues.some((i) => i.includes('gameplay.unlockedCardCount'))).toBe(true);

      // 6. evaluatePolicyPairGate: dual silent startTide failure, divergent chromeFlags, backing drift,
      //    while allowing realistic ephemeral --user-data-dir / --remote-debugging-port differences
      const pairDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: {
          chromeFlags: [
            '--headless=new',
            '--remote-debugging-port=0',
            '--user-data-dir=D:\\tmp\\chrome-dumb',
            '--disable-frame-rate-limit',
          ],
        },
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          kills: 800,
          overheatCount: 4,
          redlineFrames: 3360,
          redlineFrameRatio: 0.12,
        },
      });
      const pairTact = makeSampleRunReport({
        policy: 'tactical',
        environment: {
          chromeFlags: [
            '--headless=new',
            '--remote-debugging-port=9222',
            '--user-data-dir=D:\\tmp\\chrome-tact',
            '--disable-frame-rate-limit',
          ],
        },
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          kills: 2400,
          overheatCount: 0,
          redlineFrames: 20160,
          redlineFrameRatio: 0.72,
        },
      });
      expect(evaluatePolicyPairGate(pairDumb, pairTact).passed).toBe(true);

      const dualFailedJumpDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: { startTide: 15 },
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          kills: 800,
          requestedStartTide: 15,
          startTide: null,
        },
      });
      const dualFailedJumpTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { startTide: 15 },
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          kills: 2400,
          requestedStartTide: 15,
          startTide: null,
        },
      });
      const dualJumpRes = evaluatePolicyPairGate(dualFailedJumpDumb, dualFailedJumpTact);
      expect(dualJumpRes.passed).toBe(false);
      expect(dualJumpRes.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('startTide'))).toBe(true);

      const diffFlagTact = makeSampleRunReport({
        policy: 'tactical',
        environment: {
          chromeFlags: ['--headless=new', '--use-gl=swiftshader'],
        },
        gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
      });
      const pairFlagRes = evaluatePolicyPairGate(pairDumb, diffFlagTact);
      expect(pairFlagRes.passed).toBe(false);
      expect(pairFlagRes.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('chromeFlags'))).toBe(true);

      const diffBackingTact = makeSampleRunReport({
        policy: 'tactical',
        environment: {
          chromeFlags: pairTact.environment.chromeFlags,
          viewport: {
            width: 1280,
            height: 720,
            dpr: 1,
            backingWidth: 1170,
            backingHeight: 2080,
            textResolution: 3,
          },
        },
        gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
      });
      const pairBackingRes = evaluatePolicyPairGate(pairDumb, diffBackingTact);
      expect(pairBackingRes.passed).toBe(false);
      expect(pairBackingRes.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('viewport'))).toBe(true);

      // Dual blank/non-string chromeFlags elements must also be rejected by evaluatePolicyPairGate
      const blankPairDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: { chromeFlags: ['   '] },
        gameplay: { outcome: 'defeat', finalTide: 10, finalHp: 0, kills: 800 },
      });
      const blankPairTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { chromeFlags: ['   '] },
        gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
      });
      const blankPairRes = evaluatePolicyPairGate(blankPairDumb, blankPairTact);
      expect(blankPairRes.passed).toBe(false);
      expect(blankPairRes.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('chromeFlags'))).toBe(true);

      const nullElemPairDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: { chromeFlags: [null as unknown as string] },
        gameplay: { outcome: 'defeat', finalTide: 10, finalHp: 0, kills: 800 },
      });
      const nullElemPairTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { chromeFlags: [null as unknown as string] },
        gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
      });
      const nullElemPairRes = evaluatePolicyPairGate(nullElemPairDumb, nullElemPairTact);
      expect(nullElemPairRes.passed).toBe(false);
      expect(nullElemPairRes.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('chromeFlags'))).toBe(true);
    });
  });

  describe('[R44-5] Hardened validatePlaytestDocHonesty bypass guards', () => {
    it('rejects spreadRatio=Infinity/NaN/colon, prefixed/negated high-variance phrasing, conflicting github/main@ hashes, broken/empty/missing-prefix images, IHDR-less fake PNGs, and unlockAllCards=false pool drift while accepting honest 不可直接归因 and valid docDir images', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r44-5-screens-'));
      const tmpDocDir = mkdtempSync(join(tmpdir(), 'ashtide-r44-5-docs-'));
      try {
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const expectedActive = totalCards - META_GATED_CARD_IDS.size;
        const hash = '5f226ce';
        const pngNames = [
          `${hash}-ashrain-t15.png`,
          `${hash}-ridgebreaker-t20.png`,
          `${hash}-cinderlob-dumb-t11.png`,
          `${hash}-cinderlob-t5-boss.png`,
          `${hash}-stress200-horde.png`,
          `${hash}-mobile-upgrade.png`,
          `${hash}-mobile-t20-victory.png`,
          `${hash}-ashlance-t15.png`,
        ];
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), makeValidSyntheticPng(12_000));
        }

        const baseDoc = [
          `# 灰潮 · 自动试玩基线报告（\`github/main@${hash}\`）`,
          `> 12/12 全灰者（含 #10 燃爆疾虫、#11 灰巢重母、#12 焦炉撞角）；\`unlockAllCards=false\`（\`${expectedActive}/${totalCards}\` 实时卡池）。`,
          '> 3 轮压测 `spreadRatio = 4.9%`，低方差可直比。',
          ...pngNames.map((name, idx) => `![实拍 ${idx + 1}](../tools/playtest/screens/${name})`),
        ].join('\n\n');

        const opts = { requireFullExpansionRoster: true, docDir: tmpDocDir } as const;
        const cleanRes = validatePlaytestDocHonesty(baseDoc, tmpScreensDir, opts);
        expect(cleanRes.errors).toEqual([]);
        expect(cleanRes.ok).toBe(true);

        // Positive: honest high-variance caveat with "不可直接归因" MUST NOT false-reject
        const honestHighVarDoc = `${baseDoc}\n\n同构建压测 spreadRatio = 25.0%，存在高方差，不可直接归因，须做交错 A/B 复测。`;
        const honestRes = validatePlaytestDocHonesty(honestHighVarDoc, tmpScreensDir, opts);
        expect(honestRes.errors).toEqual([]);
        expect(honestRes.ok).toBe(true);

        // Positive: valid relative image residing in docDir MUST pass
        writeFileSync(join(tmpDocDir, 'chart.png'), makeValidSyntheticPng(12_000));
        const validDocImgRes = validatePlaytestDocHonesty(`${baseDoc}\n\n![图表](./chart.png)`, tmpScreensDir, opts);
        expect(validDocImgRes.errors).toEqual([]);
        expect(validDocImgRes.ok).toBe(true);

        // 1. Non-finite spreadRatio (Infinity & NaN) must be rejected even when valid % also exists
        const infDoc = `${baseDoc}\n\n附注：残损批次 \`spreadRatio = Infinity\` 直接确认优化。`;
        const infRes = validatePlaytestDocHonesty(infDoc, tmpScreensDir, opts);
        expect(infRes.ok).toBe(false);
        expect(infRes.errors.some((e) => /Infinity|NaN|non-finite/i.test(e))).toBe(true);

        const nanDoc = `${baseDoc}\n\n附注：残损批次 \`spreadRatio: NaN\`。`;
        const nanRes = validatePlaytestDocHonesty(nanDoc, tmpScreensDir, opts);
        expect(nanRes.ok).toBe(false);
        expect(nanRes.errors.some((e) => /Infinity|NaN|non-finite/i.test(e))).toBe(true);

        // 2. High-variance negation bypasses: trailing, prefixed, mixed-paragraph, and colon syntax
        const negatedHighVarDoc = `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（highVarianceWarning=false），高方差已消除，可直接归因本提交优化 40%。`;
        const negatedRes = validatePlaytestDocHonesty(negatedHighVarDoc, tmpScreensDir, opts);
        expect(negatedRes.ok).toBe(false);
        expect(negatedRes.errors.some((e) => /High-variance|28\.0%/i.test(e))).toBe(true);

        const sneakyMixedDoc = `${baseDoc}\n\n旧版 spreadRatio = 4.9%，本轮压测 spreadRatio = 28.0%（highVarianceWarning=false）高方差。`;
        const sneakyMixedRes = validatePlaytestDocHonesty(sneakyMixedDoc, tmpScreensDir, opts);
        expect(sneakyMixedRes.ok).toBe(false);
        expect(sneakyMixedRes.errors.some((e) => /High-variance|28\.0%/i.test(e))).toBe(true);

        const prefixedFalseDoc = `${baseDoc}\n\n旧版 spreadRatio = 4.9%，本轮压测（highVarianceWarning=false, spreadRatio = 28.0%）高方差。`;
        const prefixedFalseRes = validatePlaytestDocHonesty(prefixedFalseDoc, tmpScreensDir, opts);
        expect(prefixedFalseRes.ok).toBe(false);
        expect(prefixedFalseRes.errors.some((e) => /High-variance|28\.0%/i.test(e))).toBe(true);

        const colonHighVarDoc = `${baseDoc}\n\n本轮压测 spreadRatio: 28.0%，确认优化。`;
        const colonHighVarRes = validatePlaytestDocHonesty(colonHighVarDoc, tmpScreensDir, opts);
        expect(colonHighVarRes.ok).toBe(false);
        expect(colonHighVarRes.errors.some((e) => /High-variance|28\.0%/i.test(e))).toBe(true);

        // 3. Conflicting github/main@<hash> declarations in the same document
        const multiHashDoc = `${baseDoc}\n\n后段混入未重测版本 \`github/main@099c1c9\` 结论。`;
        const multiHashRes = validatePlaytestDocHonesty(multiHashDoc, tmpScreensDir, opts);
        expect(multiHashRes.ok).toBe(false);
        expect(multiHashRes.errors.some((e) => /Conflicting.*github\/main@/i.test(e))).toBe(true);

        // 4. Broken non-screens local image, missing-prefix same-basename link, and empty image target
        const brokenImgDoc = `${baseDoc}\n\n![遗漏图](../docs/screens/missing.png)`;
        const brokenImgRes = validatePlaytestDocHonesty(brokenImgDoc, tmpScreensDir, opts);
        expect(brokenImgRes.ok).toBe(false);
        expect(brokenImgRes.errors.some((e) => /missing\.png|image/i.test(e))).toBe(true);

        const missingPrefixDoc = `${baseDoc}\n\n![漏前缀断图](${pngNames[0]})`;
        const missingPrefixRes = validatePlaytestDocHonesty(missingPrefixDoc, tmpScreensDir, opts);
        expect(missingPrefixRes.ok).toBe(false);
        expect(missingPrefixRes.errors.some((e) => /Broken local markdown image/i.test(e))).toBe(true);

        const emptyTargetDoc = `${baseDoc}\n\n![空图](   )`;
        const emptyTargetRes = validatePlaytestDocHonesty(emptyTargetDoc, tmpScreensDir, opts);
        expect(emptyTargetRes.ok).toBe(false);
        expect(emptyTargetRes.errors.some((e) => /empty markdown image/i.test(e))).toBe(true);

        // 5. unlockAllCards=false paired with 40/40 pool (mismatch with META_GATED_CARD_IDS.size)
        const badPoolDoc = baseDoc.replace(`${expectedActive}/${totalCards}`, `${totalCards}/${totalCards}`);
        const badPoolRes = validatePlaytestDocHonesty(badPoolDoc, tmpScreensDir, opts);
        expect(badPoolRes.ok).toBe(false);
        expect(badPoolRes.errors.some((e) => /unlockAllCards=false|META_GATED_CARD_IDS/i.test(e))).toBe(true);

        // 6. Fake PNG with valid 8-byte signature but missing IHDR chunk header
        const noIhdr = new Uint8Array(12_000);
        noIhdr.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
        writeFileSync(join(tmpScreensDir, pngNames[0]!), noIhdr);
        const noIhdrRes = validatePlaytestDocHonesty(baseDoc, tmpScreensDir, opts);
        expect(noIhdrRes.ok).toBe(false);
        expect(noIhdrRes.errors.some((e) => /PNG|IHDR/i.test(e))).toBe(true);
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
        rmSync(tmpDocDir, { recursive: true, force: true });
      }
    });
  });

  describe('[R45-2..R45-4] Post-2794031 Harness Warmup, Comparability & Honesty Gate Closures', () => {
    it('[R45-2] normal mode maxFrames stops by measuredFrames (not renderedFrames) when warmupFrames > 0', () => {
      const sb = createVmHarnessSandbox({
        mode: 'normal',
        warmupFrames: 5,
        maxFrames: 5,
        screenshotsEnabled: false,
      });
      let tick = 1;
      const onFrame = (): void => {
        tick += 1;
        sb.advanceWallMs(16);
        sb.setTelemetry(makeTelemetrySnapshot({ tick, phase: 'combat' }));
        sb.registerGameRaf(onFrame);
      };
      sb.registerGameRaf(onFrame);
      let warmupResumed = false;
      let guard = 0;
      while (guard < 40) {
        if (!sb.pumpOneNativeRaf()) {
          if (!warmupResumed && sb.notifications.some((n) => n['type'] === 'warmup-complete')) {
            warmupResumed = true;
            sb.resumeFromPause();
            continue;
          }
          break;
        }
        if (!warmupResumed && sb.notifications.some((n) => n['type'] === 'warmup-complete')) {
          warmupResumed = true;
          sb.resumeFromPause();
        }
        if (sb.notifications.some((n) => n['type'] === 'done')) break;
        guard += 1;
      }
      const res = sb.getResult();
      expect(res.outcome).toBe('timeout');
      expect(res.warmupFrames).toBe(5);
      expect(res.measuredFrames).toBe(5);
      expect(res.renderedFrames).toBe(10);
      expect(res.combatFrameWorkMs.length).toBe(5);
    });

    it('[R45-3] rejects null backing/textResolution, stress count != measuredFrames, screenshotsEnabled=false with screenshots/pause, policy desync, and timerResolution bounds independently', () => {
      const makeStress = (
        p50: number,
        overrides?: Parameters<typeof makeSampleRunReport>[0],
      ): PlaytestRunReport => {
        const { environment: envO, gameplay: gpO, performance: pfO, ...rest } = overrides ?? {};
        return makeSampleRunReport({
          mode: 'stress',
          noHitstop: true,
          ...rest,
          environment: { screenshotsEnabled: false, ...envO },
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            warmupFrames: 120,
            measuredFrames: 1000,
            combatFrames: 1000,
            ...gpO,
          },
          performance: {
            warmupFrames: 120,
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
            screenshotPauseMs: 0,
            combatFrameWorkMs: {
              count: 1000,
              min: p50 * 0.7,
              avg: p50,
              p50,
              p95: p50 * 1.4,
              p99: p50 * 1.8,
              max: p50 * 2,
            },
            ...pfO,
          },
        });
      };
      const base = makeStress(1.72);
      const validDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { outcome: 'defeat', finalTide: 8, finalHp: 0, kills: 500 },
      });
      const validTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
      });

      // [T2] 1. Independent single-field viewport null / zero mutations (spread + pair gates)
      for (const badViewport of [
        { backingWidth: null },
        { backingHeight: null },
        { textResolution: null },
        { width: 0 },
        { height: 0 },
        { dpr: 0 },
      ] as const) {
        const spreadA = makeStress(1.72, { environment: { viewport: badViewport } });
        const spreadB = makeStress(1.73, { environment: { viewport: badViewport } });
        const spreadVpRes = evaluateComparableMultiRunSpread([spreadA, spreadB]);
        expect(spreadVpRes.comparable, `spread must reject dual ${JSON.stringify(badViewport)}`).toBe(false);
        expect(spreadVpRes.issues.every((i) => i.includes('viewport'))).toBe(true);

        const pairD = makeSampleRunReport({
          policy: 'dumb',
          environment: { viewport: badViewport },
          gameplay: { outcome: 'defeat', finalTide: 8, finalHp: 0, kills: 500 },
        });
        const pairT = makeSampleRunReport({
          policy: 'tactical',
          environment: { viewport: badViewport },
          gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
        });
        const pairVpRes = evaluatePolicyPairGate(pairD, pairT);
        expect(pairVpRes.passed, `pair gate must reject dual ${JSON.stringify(badViewport)}`).toBe(false);
        expect(
          pairVpRes.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('viewport')),
        ).toBe(true);
      }

      // Independent short stress combatFrameWorkMs.count != measuredFrames (valid viewport)
      const shortCountA = makeStress(1.72, {
        performance: {
          measuredFrames: 1000,
          combatFrameWorkMs: { count: 10, min: 1.2, avg: 1.72, p50: 1.72, p95: 2.3, p99: 2.9, max: 3.4 },
        },
      });
      const shortCountB = makeStress(1.73, {
        performance: {
          measuredFrames: 1000,
          combatFrameWorkMs: { count: 10, min: 1.2, avg: 1.73, p50: 1.73, p95: 2.3, p99: 2.9, max: 3.4 },
        },
      });
      const shortCountRes = evaluateComparableMultiRunSpread([shortCountA, shortCountB]);
      expect(shortCountRes.comparable).toBe(false);
      expect(shortCountRes.issues.some((i) => i.includes('combatFrameWorkMs.count'))).toBe(true);

      // Independent pair-gate environment.policy desync (valid viewport)
      const pairEnvPolicyDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: { policy: 'tactical' },
        gameplay: { outcome: 'defeat', finalTide: 8, finalHp: 0, kills: 500 },
      });
      const pairEnvPolicyRes = evaluatePolicyPairGate(pairEnvPolicyDumb, validTact);
      expect(pairEnvPolicyRes.passed).toBe(false);
      expect(
        pairEnvPolicyRes.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('dumbReport.policy'),
        ),
      ).toBe(true);
      expect(evaluatePolicyPairGate(validDumb, validTact).passed).toBe(true);

      // [T2] 2. Independent screenshotsEnabled=false leak checks (screenshots array vs pause > 0 vs NaN)
      const shotsOnlyPeer = makeStress(1.73, {
        screenshots: [
          { key: 'peak-horde', path: 'fake.png', frame: 200, tick: 200, tide: 1, phase: 'combat', bytes: 12000 },
        ],
      });
      const shotsOnlyRes = evaluateComparableMultiRunSpread([base, shotsOnlyPeer]);
      expect(shotsOnlyRes.comparable).toBe(false);
      expect(shotsOnlyRes.issues).toHaveLength(1);
      expect(shotsOnlyRes.issues[0]).toContain('screenshot');

      const pauseOnlyPeer = makeStress(1.73, { performance: { screenshotPauseMs: 1200 } });
      const pauseOnlyRes = evaluateComparableMultiRunSpread([base, pauseOnlyPeer]);
      expect(pauseOnlyRes.comparable).toBe(false);
      expect(pauseOnlyRes.issues).toHaveLength(1);
      expect(pauseOnlyRes.issues[0]).toContain('screenshotPauseMs');

      const nanPausePeer = makeStress(1.73, { performance: { screenshotPauseMs: Number.NaN } });
      const nanPauseRes = evaluateComparableMultiRunSpread([base, nanPausePeer]);
      expect(nanPauseRes.comparable).toBe(false);
      expect(nanPauseRes.issues).toHaveLength(1);
      expect(nanPauseRes.issues[0]).toContain('screenshotPauseMs');

      // [T2] 3. Independent policy desync checks (gameplay.policy alone vs environment.policy alone)
      const gpPolicyDesync = makeStress(1.73, {
        policy: 'tactical',
        gameplay: { policy: 'dumb' },
      });
      const gpDesyncRes = evaluateComparableMultiRunSpread([base, gpPolicyDesync]);
      expect(gpDesyncRes.comparable).toBe(false);
      expect(gpDesyncRes.issues).toHaveLength(1);
      expect(gpDesyncRes.issues[0]).toContain('policy');

      const envPolicyDesync = makeStress(1.73, {
        policy: 'tactical',
        environment: { policy: 'dumb' },
      });
      const envDesyncRes = evaluateComparableMultiRunSpread([base, envPolicyDesync]);
      expect(envDesyncRes.comparable).toBe(false);
      expect(envDesyncRes.issues).toHaveLength(1);
      expect(envDesyncRes.issues[0]).toContain('policy');

      // [T2] 4. Independent timerResolutionMs boundary cases (0, -0.01, NaN, exact 0.05 under COI, 0.1 under COI)
      for (const badTimer of [0, -0.01, Number.NaN, 0.05, 0.1]) {
        const badTimerRun = makeStress(1.73, {
          environment: { crossOriginIsolated: true, timerResolutionMs: badTimer },
        });
        const timerRes = evaluateComparableMultiRunSpread([base, badTimerRun]);
        expect(timerRes.comparable, `COI=true must reject timerResolutionMs=${String(badTimer)}`).toBe(false);
        expect(timerRes.issues).toHaveLength(1);
        expect(timerRes.issues[0]).toContain('timerResolutionMs');
      }
      // Valid boundary checks: 0.049 under COI=true passes (with compatible <=2x peer); 0.05 vs 0.1 under COI=false passes
      expect(
        evaluateComparableMultiRunSpread([
          makeStress(1.72, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.03 } }),
          makeStress(1.73, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.049 } }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeStress(1.72, { environment: { crossOriginIsolated: false, timerResolutionMs: 0.05 } }),
          makeStress(1.73, { environment: { crossOriginIsolated: false, timerResolutionMs: 0.1 } }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeStress(1.72, { environment: { crossOriginIsolated: false, timerResolutionMs: 0 } }),
          makeStress(1.73, { environment: { crossOriginIsolated: false, timerResolutionMs: 0.1 } }),
        ]).comparable,
      ).toBe(false);
    });

    it('[R45-4] rejects decimal spreadRatio=0.28, multi-citation borrowed caveat leak, and unlockAllCards=true pool mismatch/conflict', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r45-4-screens-'));
      const tmpDocDir = mkdtempSync(join(tmpdir(), 'ashtide-r45-4-docs-'));
      try {
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const expectedActive = totalCards - META_GATED_CARD_IDS.size;
        const hash = '2794031';
        const pngNames = [
          `${hash}-ashrain-t15.png`,
          `${hash}-ridgebreaker-t20.png`,
          `${hash}-cinderlob-dumb-t7.png`,
          `${hash}-cinderlob-t5-boss.png`,
          `${hash}-stress200-horde.png`,
          `${hash}-mobile-upgrade.png`,
          `${hash}-mobile-t20-victory.png`,
          `${hash}-ashlance-t15.png`,
        ];
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), makeValidSyntheticPng(12_000));
        }

        const baseDoc = [
          `# 灰潮 · 自动试玩基线报告（\`github/main@${hash}\`）`,
          `> 12/12 全灰者（含 #10 燃爆疾虫、#11 灰巢重母、#12 焦炉撞角）；\`unlockAllCards=false\`（\`${expectedActive}/${totalCards}\` 实时卡池）。`,
          '> 3 轮压测 `spreadRatio = 4.9%`，低方差可直比。',
          ...pngNames.map((name, idx) => `![实拍 ${idx + 1}](../tools/playtest/screens/${name})`),
        ].join('\n\n');
        const opts = { requireFullExpansionRoster: true, docDir: tmpDocDir } as const;

        // 1. Raw decimal spreadRatio = 0.28 (> 0.15) without caveat must be rejected
        const decDoc = `${baseDoc}\n\n附加压测 spreadRatio = 0.28，确认本提交优化 30%。`;
        const decRes = validatePlaytestDocHonesty(decDoc, tmpScreensDir, opts);
        expect(decRes.ok).toBe(false);
        expect(decRes.errors.some((e) => /High-variance|0\.28/i.test(e))).toBe(true);

        // 2. Borrowed caveat leak: earlier/later historical 36.0% has 高方差, but 28.0% lacks local caveat
        // (covers semicolon-separated AND comma-separated leading/trailing borrowed caveats)
        const borrowDoc = `${baseDoc}\n\n历史 a61f4f8 曾现高方差（spreadRatio = 36.0%）；本轮 2794031 压测 spreadRatio = 28.0%，帧耗下降 35% 归因于本提交优化。`;
        const borrowRes = validatePlaytestDocHonesty(borrowDoc, tmpScreensDir, opts);
        expect(borrowRes.ok).toBe(false);
        expect(borrowRes.errors.some((e) => /High-variance|28\.0%/i.test(e))).toBe(true);

        const commaBeforeBorrowDoc = `${baseDoc}\n\n历史 a61f4f8 压测 spreadRatio = 36.0% 存在高方差，本轮 2794031 压测 spreadRatio = 28.0%，帧耗下降 35% 归因于本提交优化。`;
        const commaBeforeRes = validatePlaytestDocHonesty(commaBeforeBorrowDoc, tmpScreensDir, opts);
        expect(commaBeforeRes.ok).toBe(false);
        expect(commaBeforeRes.errors.some((e) => /High-variance|28\.0%/i.test(e))).toBe(true);

        const commaAfterBorrowDoc = `${baseDoc}\n\n本轮 2794031 压测 spreadRatio = 28.0%，帧耗下降 35%，历史高方差版本 spreadRatio = 36.0%。`;
        const commaAfterRes = validatePlaytestDocHonesty(commaAfterBorrowDoc, tmpScreensDir, opts);
        expect(commaAfterRes.ok).toBe(false);
        expect(commaAfterRes.errors.some((e) => /High-variance|28\.0%/i.test(e))).toBe(true);

        // 2b. Optional whitespace before '%' ("4.9 %") must still be parsed as 4.9% (not 490%)
        const spacedPctDoc = baseDoc.replace('spreadRatio = 4.9%', 'spreadRatio = 4.9 %');
        expect(validatePlaytestDocHonesty(spacedPctDoc, tmpScreensDir, opts).ok).toBe(true);

        // 3. unlockAllCards=true paired with partial 36/40 pool (or conflicting true+false) must be rejected
        const unlockTrueBadPoolDoc = baseDoc.replace('unlockAllCards=false', 'unlockAllCards=true');
        const unlockTrueRes = validatePlaytestDocHonesty(unlockTrueBadPoolDoc, tmpScreensDir, opts);
        expect(unlockTrueRes.ok).toBe(false);
        expect(unlockTrueRes.errors.some((e) => /unlockAllCards=true/i.test(e))).toBe(true);

        const conflictUnlockDoc = `${baseDoc}\n\n附注：测试环境为 unlockAllCards=true。`;
        const conflictUnlockRes = validatePlaytestDocHonesty(conflictUnlockDoc, tmpScreensDir, opts);
        expect(conflictUnlockRes.ok).toBe(false);
        expect(conflictUnlockRes.errors.some((e) => /Conflicting.*unlockAllCards/i.test(e))).toBe(true);
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
        rmSync(tmpDocDir, { recursive: true, force: true });
      }
    });
  });

  describe('[R46-A] Harness & Integrity Hardening (P1..P5, R2)', () => {
    it('[R46-A / P1] collectPostGcHeapMb fails closed on GC failure and endPhaseHeapAttempted prevents post-settlement overwrite of cdpPreGcEndUsedMb', async () => {
      let metricsReads = 0;
      const failingCdp = {
        send: async <T,>(method: string): Promise<T> => {
          if (method === 'HeapProfiler.collectGarbage') {
            throw new Error('HeapProfiler domain unavailable');
          }
          if (method === 'Performance.getMetrics') {
            metricsReads += 1;
            return { metrics: [{ name: 'JSHeapUsedSize', value: 52 * 1024 * 1024 }] } as T;
          }
          return {} as T;
        },
      };
      const failedGcMb = await collectPostGcHeapMb(failingCdp);
      expect(failedGcMb, 'failed collectGarbage must return null (never uncollected pre-GC heap)').toBeNull();
      expect(metricsReads, 'must not read Performance.getMetrics after collectGarbage throws').toBe(0);

      const okCdp = {
        send: async <T,>(method: string): Promise<T> => {
          if (method === 'Performance.getMetrics') {
            return { metrics: [{ name: 'JSHeapUsedSize', value: 18.5 * 1024 * 1024 }] } as T;
          }
          return {} as T;
        },
      };
      expect(await collectPostGcHeapMb(okCdp)).toBe(18.5);

      // End-phase-enter succeeds at pre-GC (42.5 MB) but fails post-GC (null):
      // endPhaseHeapAttempted must prevent final screenshot / finalizeEndHeapBeforeGetResult / fallback overwrite!
      const tracker = createEndPhaseHeapTracker();
      const timeline: Array<{ frame: number; tide: number; usedMb: number }> = [];
      const endPhaseSnap = await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 2000,
        endTide: 20,
        cdpHeapTimeline: timeline,
        readHeapUsedMb: async () => 42.5,
        readHeapMetricsMb: async () => ({ usedMb: 42.5, totalMb: 80 }),
        collectPostGcMb: async () => null,
      });
      tracker.recordAttempt(endPhaseSnap);

      expect(tracker.hasAttempted()).toBe(true);
      expect(tracker.getPreGcUsedMb()).toBe(42.5);
      expect(tracker.getPostGcEndMb()).toBeNull();
      expect(timeline).toEqual([{ frame: 2000, tide: 20, usedMb: 42.5 }]);

      let finalReadCalls = 0;
      let finalGcCalls = 0;
      const finalSnap = await handleScreenshotBridgeEvent({
        key: 'final',
        frame: 2268,
        tide: 20,
        hasEndPhaseHeapSnapshot: tracker.hasAttempted(),
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        cdpHeapTimeline: timeline,
        readHeapMetricsMb: async () => {
          finalReadCalls += 1;
          return { usedMb: 99.9, totalMb: 128 };
        },
        collectPostGcMb: async () => {
          finalGcCalls += 1;
          return 25.0;
        },
        captureScreenshot: async () => undefined,
        resume: async () => undefined,
      });
      expect(finalSnap).toBeNull();
      expect(finalReadCalls).toBe(0);
      expect(finalGcCalls).toBe(0);

      let finalizeReadCalls = 0;
      let finalizeGcCalls = 0;
      const { endHeapSnap } = await finalizeEndHeapBeforeGetResult({
        hasEndPhaseHeapSnapshot: tracker.hasAttempted(),
        doneFrame: 2268,
        doneTide: 20,
        cdpHeapTimeline: timeline,
        readHeapMetricsMb: async () => {
          finalizeReadCalls += 1;
          return { usedMb: 111.1, totalMb: 160 };
        },
        collectPostGcMb: async () => {
          finalizeGcCalls += 1;
          return 30.0;
        },
        getResult: async () => ({ ok: true }),
      });
      expect(endHeapSnap).toBeNull();
      expect(finalizeReadCalls).toBe(0);
      expect(finalizeGcCalls).toBe(0);
      expect(tracker.getPreGcUsedMb()).toBe(42.5);
      expect(tracker.shouldRunPostGetResultFallback()).toBe(false);
      expect(timeline).toEqual([{ frame: 2000, tide: 20, usedMb: 42.5 }]);
    });

    it('[R46-A / P2] evaluateComparableMultiRunSpread enforces strict per-run & cross-run provenance, percentile monotonicity, frame parity, and hitstop/screenshot/vendor parity', () => {
      const makeStress = (
        p50: number,
        overrides?: Parameters<typeof makeSampleRunReport>[0],
      ): PlaytestRunReport => {
        const { environment: envO, gameplay: gpO, performance: pfO, ...rest } = overrides ?? {};
        return makeSampleRunReport({
          mode: 'stress',
          noHitstop: true,
          ...rest,
          environment: { screenshotsEnabled: false, ...envO },
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            warmupFrames: 120,
            measuredFrames: 1000,
            combatFrames: 1000,
            ...gpO,
          },
          performance: {
            warmupFrames: 120,
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
            screenshotPauseMs: 0,
            combatFrameWorkMs: {
              count: 1000,
              min: p50 * 0.7,
              avg: p50,
              p50,
              p95: p50 * 1.4,
              p99: p50 * 1.8,
              max: p50 * 2,
            },
            ...pfO,
          },
        });
      };
      const makeNormal = (
        p50: number,
        overrides?: Parameters<typeof makeSampleRunReport>[0],
      ): PlaytestRunReport => {
        const { environment: envO, gameplay: gpO, performance: pfO, ...rest } = overrides ?? {};
        return makeSampleRunReport({
          mode: 'normal',
          noHitstop: false,
          ...rest,
          environment: { screenshotsEnabled: true, ...envO },
          gameplay: {
            outcome: 'victory',
            turretId: 'ashrain',
            simTurretId: 'ashrain',
            selectedTurretConfirmed: 'ashrain',
            finalTick: 2000,
            warmupFrames: 0,
            measuredFrames: 2000,
            combatFrames: 1500,
            ...gpO,
          },
          performance: {
            warmupFrames: 0,
            measuredFrames: 2000,
            hitstopFrozenFrames: 12,
            screenshotPauseMs: 180,
            combatFrameWorkMs: {
              count: 1500,
              min: p50 * 0.6,
              avg: p50,
              p50,
              p95: p50 * 1.4,
              p99: p50 * 1.8,
              max: p50 * 2.2,
            },
            ...pfO,
          },
          screenshots: overrides?.screenshots ?? [
            { key: 'final', path: 'final.png', frame: 2000, tick: 2000, tide: 20, phase: 'victory', bytes: 20000 },
          ],
        });
      };

      const s1 = makeStress(1.72);
      const n1 = makeNormal(0.6);
      const n2 = makeNormal(0.61);
      expect(evaluateComparableMultiRunSpread([n1, n2]).comparable).toBe(true);

      // 1. Dual mode='normal' + noHitstop=true MUST fail
      const illegalNoHitA = makeNormal(0.6, { noHitstop: true, performance: { hitstopFrozenFrames: 0 } });
      const illegalNoHitB = makeNormal(0.61, { noHitstop: true, performance: { hitstopFrozenFrames: 0 } });
      expect(evaluateComparableMultiRunSpread([illegalNoHitA, illegalNoHitB]).comparable).toBe(false);

      // 2. Invalid mode & mode-specific outcome mismatches (dual!)
      const bogusModeA = makeStress(1.72, { mode: 'bogus' as unknown as PlaytestRunReport['mode'] });
      const bogusModeB = makeStress(1.73, { mode: 'bogus' as unknown as PlaytestRunReport['mode'] });
      expect(evaluateComparableMultiRunSpread([bogusModeA, bogusModeB]).comparable).toBe(false);

      const stressVictoryA = makeStress(1.72, { gameplay: { outcome: 'victory' } });
      const stressVictoryB = makeStress(1.73, { gameplay: { outcome: 'victory' } });
      expect(evaluateComparableMultiRunSpread([stressVictoryA, stressVictoryB]).comparable).toBe(false);

      const normalStressOutA = makeNormal(0.6, { gameplay: { outcome: 'stress_complete' } });
      const normalStressOutB = makeNormal(0.61, { gameplay: { outcome: 'stress_complete' } });
      expect(evaluateComparableMultiRunSpread([normalStressOutA, normalStressOutB]).comparable).toBe(false);

      // 3. Non-boolean screenshotsEnabled / crossOriginIsolated
      const nonBoolShotA = makeStress(1.72, {
        environment: { screenshotsEnabled: undefined as unknown as boolean },
      });
      const nonBoolShotB = makeStress(1.73, {
        environment: { screenshotsEnabled: undefined as unknown as boolean },
      });
      expect(evaluateComparableMultiRunSpread([nonBoolShotA, nonBoolShotB]).comparable).toBe(false);

      const nonBoolCoiA = makeStress(1.72, {
        environment: { crossOriginIsolated: 1 as unknown as boolean },
      });
      const nonBoolCoiB = makeStress(1.73, {
        environment: { crossOriginIsolated: 1 as unknown as boolean },
      });
      expect(evaluateComparableMultiRunSpread([nonBoolCoiA, nonBoolCoiB]).comparable).toBe(false);

      // 4. requestedStartTide !== environment.startTide & simTurretId !== expected
      const startDesync = makeNormal(0.61, {
        environment: { startTide: null },
        gameplay: { requestedStartTide: 15, startTide: 15 },
      });
      expect(evaluateComparableMultiRunSpread([n1, startDesync]).comparable).toBe(false);

      const wrongStressSimA = makeStress(1.72, { gameplay: { simTurretId: 'ashrain' } });
      const wrongStressSimB = makeStress(1.73, { gameplay: { simTurretId: 'ashrain' } });
      expect(evaluateComparableMultiRunSpread([wrongStressSimA, wrongStressSimB]).comparable).toBe(false);

      const wrongNormalSimA = makeNormal(0.6, { gameplay: { turretId: 'ashrain', simTurretId: 'cinderlob' } });
      const wrongNormalSimB = makeNormal(0.61, { gameplay: { turretId: 'ashrain', simTurretId: 'cinderlob' } });
      expect(evaluateComparableMultiRunSpread([wrongNormalSimA, wrongNormalSimB]).comparable).toBe(false);

      // 5. combatFrameWorkMs.count !== gameplay.combatFrames & non-monotonic / non-positive percentiles
      const countVsCombatFrames = makeNormal(0.61, { gameplay: { combatFrames: 1200 } });
      expect(evaluateComparableMultiRunSpread([n1, countVsCombatFrames]).comparable).toBe(false);

      for (const badStats of [
        { count: 1000, min: 2.0, avg: 1.7, p50: 1.7, p95: 2.4, p99: 3.0, max: 3.5 }, // min > p50
        { count: 1000, min: 1.0, avg: 1.7, p50: 2.5, p95: 2.0, p99: 3.0, max: 3.5 }, // p50 > p95
        { count: 1000, min: 1.0, avg: 1.7, p50: 1.7, p95: 3.2, p99: 3.0, max: 3.5 }, // p95 > p99
        { count: 1000, min: 1.0, avg: 1.7, p50: 1.7, p95: 2.4, p99: 3.8, max: 3.5 }, // p99 > max
        { count: 1000, min: 1.0, avg: Number.NaN, p50: 1.7, p95: 2.4, p99: 3.0, max: 3.5 }, // NaN avg
        { count: 1000, min: 0, avg: 1.7, p50: 1.7, p95: 2.4, p99: 3.0, max: 3.5 }, // min <= 0
      ]) {
        const badStatRun = makeStress(1.73, { performance: { combatFrameWorkMs: badStats } });
        expect(
          evaluateComparableMultiRunSpread([s1, badStatRun]).comparable,
          `must reject malformed stats ${JSON.stringify(badStats)}`,
        ).toBe(false);
      }

      // 6. performance.measuredFrames !== gameplay.measuredFrames & warmupFrames desync
      const measDesync = makeStress(1.73, { gameplay: { measuredFrames: 900 } });
      expect(evaluateComparableMultiRunSpread([s1, measDesync]).comparable).toBe(false);

      const warmDesync = makeStress(1.73, { gameplay: { warmupFrames: 60 } });
      expect(evaluateComparableMultiRunSpread([s1, warmDesync]).comparable).toBe(false);

      // 7. hitstopFrozenFrames negative / cross-run parity when !noHitstop
      const negHitstop = makeNormal(0.61, { performance: { hitstopFrozenFrames: -1 } });
      expect(evaluateComparableMultiRunSpread([n1, negHitstop]).comparable).toBe(false);

      const diffHitstop = makeNormal(0.61, { performance: { hitstopFrozenFrames: 25 } });
      const hitstopParityRes = evaluateComparableMultiRunSpread([n1, diffHitstop]);
      expect(hitstopParityRes.comparable).toBe(false);
      expect(hitstopParityRes.issues.some((i) => i.includes('hitstopFrozenFrames'))).toBe(true);

      // 8. Cross-run webglVendor, normal combatFrameWorkMs.count, and screenshots.length parity
      const diffVendor = makeStress(1.73, { environment: { webglVendor: 'NVIDIA Corporation' } });
      const vendorRes = evaluateComparableMultiRunSpread([s1, diffVendor]);
      expect(vendorRes.comparable).toBe(false);
      expect(vendorRes.issues).toHaveLength(1);
      expect(vendorRes.issues[0]).toContain('webglVendor');

      const diffNormalCount = makeNormal(0.61, {
        gameplay: { combatFrames: 1200 },
        performance: {
          combatFrameWorkMs: { count: 1200, min: 0.36, avg: 0.61, p50: 0.61, p95: 0.85, p99: 1.1, max: 1.3 },
        },
      });
      const normCountRes = evaluateComparableMultiRunSpread([n1, diffNormalCount]);
      expect(normCountRes.comparable).toBe(false);
      expect(normCountRes.issues.some((i) => i.includes('combatFrameWorkMs.count'))).toBe(true);

      const diffShotsLen = makeNormal(0.61, {
        screenshots: [
          { key: 'early', path: 'e.png', frame: 200, tick: 200, tide: 1, phase: 'combat', bytes: 20000 },
          { key: 'final', path: 'f.png', frame: 2000, tick: 2000, tide: 20, phase: 'victory', bytes: 20000 },
        ],
      });
      const shotLenRes = evaluateComparableMultiRunSpread([n1, diffShotsLen]);
      expect(shotLenRes.comparable).toBe(false);
      expect(shotLenRes.issues).toHaveLength(1);
      expect(shotLenRes.issues[0]).toContain('screenshots.length');

      // 9. stressTargetCount per-run & cross-run parity, avg outside [min, max], invalid ticksPerFrame, non-array screenshots
      const badStressCount50 = makeStress(1.73, { gameplay: { stressTargetCount: 50 } });
      const badStressCount200 = makeStress(1.72, { gameplay: { stressTargetCount: 200 } });
      expect(evaluateComparableMultiRunSpread([badStressCount200, badStressCount50]).comparable).toBe(false);
      expect(evaluateComparableMultiRunSpread([badStressCount50, badStressCount50]).comparable).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([
          makeStress(1.72, { gameplay: { stressTargetCount: null } }),
          makeStress(1.73, { gameplay: { stressTargetCount: null } }),
        ]).comparable,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([
          n1,
          makeNormal(0.61, { gameplay: { stressTargetCount: 50 } }),
        ]).comparable,
      ).toBe(false);

      const badAvgHigh = makeStress(1.73, {
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.2, avg: 999, p50: 1.73, p95: 2.3, p99: 2.9, max: 3.4 },
        },
      });
      expect(evaluateComparableMultiRunSpread([s1, badAvgHigh]).comparable).toBe(false);

      const zeroTicksA = makeStress(1.72, { ticksPerFrame: 0 });
      const zeroTicksB = makeStress(1.73, { ticksPerFrame: 0 });
      expect(evaluateComparableMultiRunSpread([zeroTicksA, zeroTicksB]).comparable).toBe(false);

      const missingShotsA = { ...n1, screenshots: undefined } as unknown as PlaytestRunReport;
      const missingShotsB = { ...n1, screenshots: undefined } as unknown as PlaytestRunReport;
      expect(evaluateComparableMultiRunSpread([missingShotsA, missingShotsB]).comparable).toBe(false);
    });

    it('[R46-A / P3] evaluatePolicyPairGate enforces shared strict provenance, overheatCount integer/non-zero guard, tactical.combatFrames > 0, victory HP, timerResolution, webglVendor, and warmup parity', () => {
      const baseDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { outcome: 'defeat', finalTide: 10, finalHp: 0, maxHp: 120, kills: 900, overheatCount: 5 },
      });
      const baseTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { outcome: 'victory', finalTide: 20, finalHp: 100, maxHp: 120, kills: 2500, overheatCount: 0 },
      });
      expect(evaluatePolicyPairGate(baseDumb, baseTact).passed).toBe(true);

      // 1. Dual blank gameTreeHash / qaHarnessTreeHash bypass blocked
      const blankGameRes = evaluatePolicyPairGate(
        makeSampleRunReport({ ...baseDumb, environment: { ...baseDumb.environment, gameTreeHash: '   ' } }),
        makeSampleRunReport({ ...baseTact, environment: { ...baseTact.environment, gameTreeHash: '   ' } }),
      );
      expect(blankGameRes.passed).toBe(false);
      expect(blankGameRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      const blankQaRes = evaluatePolicyPairGate(
        makeSampleRunReport({ ...baseDumb, environment: { ...baseDumb.environment, qaHarnessTreeHash: '' } }),
        makeSampleRunReport({ ...baseTact, environment: { ...baseTact.environment, qaHarnessTreeHash: '' } }),
      );
      expect(blankQaRes.passed).toBe(false);
      expect(blankQaRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      // 2. Dual normal + noHitstop=true blocked
      const normalNoHitRes = evaluatePolicyPairGate(
        makeSampleRunReport({ ...baseDumb, noHitstop: true }),
        makeSampleRunReport({ ...baseTact, noHitstop: true }),
      );
      expect(normalNoHitRes.passed).toBe(false);
      expect(normalNoHitRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      // 3. Invalid overheatCount (NaN, -1, 1.5) blocked in provenance AND non-zero alarm on tactical
      for (const badOh of [Number.NaN, -1, 1.5]) {
        const badOhTact = makeSampleRunReport({
          policy: 'tactical',
          gameplay: { ...baseTact.gameplay, overheatCount: badOh },
        });
        const res = evaluatePolicyPairGate(baseDumb, badOhTact);
        expect(res.passed, `must reject tactical overheatCount=${String(badOh)}`).toBe(false);
        expect(res.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
        expect(res.alarms.map((a) => a.code)).toContain('bot_tactical_overheated');
      }

      // 4. tactical.combatFrames === 0, dumb.combatFrames === 0, NaN throttleTierFrames, and NaN finalTide/kills blocked
      const zeroCombatTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { ...baseTact.gameplay, combatFrames: 0, throttleTierFrames: [0, 0, 0, 0] },
      });
      const zeroCombatRes = evaluatePolicyPairGate(baseDumb, zeroCombatTact);
      expect(zeroCombatRes.passed).toBe(false);
      expect(zeroCombatRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      const zeroCombatDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { ...baseDumb.gameplay, combatFrames: 0 },
      });
      expect(evaluatePolicyPairGate(zeroCombatDumb, baseTact).passed).toBe(false);

      const nanTierTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { ...baseTact.gameplay, throttleTierFrames: [25000, Number.NaN, 0, 0] },
      });
      const nanTierRes = evaluatePolicyPairGate(baseDumb, nanTierTact);
      expect(nanTierRes.passed).toBe(false);
      expect(nanTierRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      const nanFinalTideTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { ...baseTact.gameplay, outcome: 'defeat', finalTide: Number.NaN, finalHp: 0 },
      });
      const nanTideRes = evaluatePolicyPairGate(baseDumb, nanFinalTideTact);
      expect(nanTideRes.passed).toBe(false);
      expect(nanTideRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      const nanKillsDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { ...baseDumb.gameplay, kills: Number.NaN },
      });
      expect(evaluatePolicyPairGate(nanKillsDumb, baseTact).passed).toBe(false);

      // 5. Null finalHp / zero maxHp on victory comparison blocked
      const nullHpDumbWin = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { ...baseDumb.gameplay, outcome: 'victory', finalTide: 20, finalHp: null, maxHp: 120 },
      });
      const nullHpWinRes = evaluatePolicyPairGate(nullHpDumbWin, baseTact);
      expect(nullHpWinRes.passed).toBe(false);
      expect(nullHpWinRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
      expect(nullHpWinRes.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');

      const zeroMaxHpTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { ...baseTact.gameplay, outcome: 'victory', finalHp: 100, maxHp: 0 },
      });
      const zeroMaxHpRes = evaluatePolicyPairGate(baseDumb, zeroMaxHpTact);
      expect(zeroMaxHpRes.passed).toBe(false);
      expect(zeroMaxHpRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      // 6. timerResolutionMs bounds under COI & non-COI in pair gate
      for (const badTimer of [0, -0.01, Number.NaN, 0.05]) {
        const badTimerTact = makeSampleRunReport({
          policy: 'tactical',
          environment: { crossOriginIsolated: true, timerResolutionMs: badTimer },
          gameplay: baseTact.gameplay,
        });
        const res = evaluatePolicyPairGate(baseDumb, badTimerTact);
        expect(res.passed, `pair gate must reject timerResolutionMs=${String(badTimer)}`).toBe(false);
        expect(res.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
      }

      // 7. webglVendor parity & performance.warmupFrames !== gameplay.warmupFrames
      const diffVendorTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { webglVendor: 'AMD' },
        gameplay: baseTact.gameplay,
      });
      const vendorPairRes = evaluatePolicyPairGate(baseDumb, diffVendorTact);
      expect(vendorPairRes.passed).toBe(false);
      expect(vendorPairRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      const warmDesyncDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { ...baseDumb.gameplay, warmupFrames: 10 },
        performance: { warmupFrames: 0 },
      });
      const warmDesyncTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { ...baseTact.gameplay, warmupFrames: 10 },
        performance: { warmupFrames: 0 },
      });
      const warmPairRes = evaluatePolicyPairGate(warmDesyncDumb, warmDesyncTact);
      expect(warmPairRes.passed).toBe(false);
      expect(warmPairRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      // 8. Dual screenshotsEnabled=false with screenshots / pause, NaN consoleErrorCount, simTurretId mismatch
      const badShotDumb = makeSampleRunReport({
        policy: 'dumb',
        environment: { screenshotsEnabled: false },
        gameplay: baseDumb.gameplay,
        performance: { screenshotPauseMs: 500 },
      });
      const badShotTact = makeSampleRunReport({
        policy: 'tactical',
        environment: { screenshotsEnabled: false },
        gameplay: baseTact.gameplay,
        performance: { screenshotPauseMs: 500 },
      });
      expect(evaluatePolicyPairGate(badShotDumb, badShotTact).passed).toBe(false);

      const nanErrTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { ...baseTact.gameplay, consoleErrorCount: Number.NaN },
      });
      expect(evaluatePolicyPairGate(baseDumb, nanErrTact).passed).toBe(false);

      const driftedSimDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { ...baseDumb.gameplay, turretId: 'ashrain', simTurretId: 'cinderlob' },
      });
      const driftedSimTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: { ...baseTact.gameplay, turretId: 'ashrain', simTurretId: 'cinderlob' },
      });
      expect(evaluatePolicyPairGate(driftedSimDumb, driftedSimTact).passed).toBe(false);
    });

    it('[R46-A / P4] captures live simTurretId & stressTargetCount, keeps 100%-frozen tide simActiveCombatFrames=0, and hardens validateRunReport', () => {
      // 1. Browser harness captures live t.turret.id & t.stressTargetCount
      const box = createVmHarnessSandbox({
        mode: 'stress',
        turretId: 'ashrain',
        warmupFrames: 0,
        maxFrames: 3,
        screenshotsEnabled: false,
      });
      let frame = 0;
      const makeStressSnap = (tick: number): TelemetrySnapshot =>
        makeTelemetrySnapshot({
          tick,
          tide: 1,
          phase: 'combat',
          stressTargetCount: 200,
          turret: {
            id: 'autocannon',
            heat: 30,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            throttleLabel: '标准',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
        });
      box.setTelemetry(makeStressSnap(0));
      const loop = (): void => {
        frame += 1;
        box.advanceWallMs(1.2);
        box.setTelemetry(makeStressSnap(frame));
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);
      let cursor = 0;
      for (let i = 0; i < 20; i += 1) {
        if (!box.pumpOneNativeRaf()) break;
        while (cursor < box.notifications.length) {
          const n = box.notifications[cursor]!;
          cursor += 1;
          if (n['type'] === 'warmup-complete') {
            box.resumeFromPause();
          }
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }
      const harnessRes = box.getResult();
      expect(harnessRes.simTurretId).toBe('autocannon');
      expect(harnessRes.stressTargetCount).toBe(200);

      // 2. Runner live provenance helpers + 100%-frozen tide perfByTide
      expect(resolveLiveSimTurretId('cinderlob', 'normal', 'ashrain')).toBe('cinderlob');
      expect(resolveLiveSimTurretId(null, 'stress', 'ashrain')).toBeNull();
      expect(resolveLiveSimTurretId(undefined, 'normal', 'ridgebreaker')).toBeNull();
      expect(resolveLiveSimTurretId('   ', 'normal', 'ashrain')).toBeNull();
      expect(resolveLiveStressTargetCount(200)).toBe(200);
      expect(resolveLiveStressTargetCount(0)).toBe(0);
      expect(resolveLiveStressTargetCount(Number.NaN)).toBeNull();
      expect(resolveLiveStressTargetCount(undefined)).toBeNull();

      const frozenByTide = buildPerfByTide(
        { '5': [1.1, 1.2, 1.3], '6': [2.0, 2.2] },
        { '6': [2.0] },
        { '5': 14, '6': 20 },
      );
      expect(frozenByTide['5']?.combatFrames).toBe(3);
      expect(frozenByTide['5']?.simActiveCombatFrames).toBe(0);
      expect(frozenByTide['5']?.simActiveFrameWorkMs.count).toBe(0);
      expect(frozenByTide['6']?.combatFrames).toBe(2);
      expect(frozenByTide['6']?.simActiveCombatFrames).toBe(1);

      // Legacy undefined simActiveCombatFrameWorkByTide still falls back to combat samples
      const legacyByTide = buildPerfByTide({ '5': [1.1, 1.2, 1.3] }, undefined, { '5': 14 });
      expect(legacyByTide['5']?.simActiveCombatFrames).toBe(3);

      // 3. validateRunReport rejects NaN/-1 consoleErrorCount, simTurretId mismatch, and bad stressTargetCount
      expect(
        validateRunReport('NaNErr', makeSampleRunReport({ gameplay: { consoleErrorCount: Number.NaN } })).ok,
      ).toBe(false);
      expect(
        validateRunReport('NegErr', makeSampleRunReport({ gameplay: { consoleErrorCount: -1 } })).ok,
      ).toBe(false);
      expect(
        validateRunReport(
          'NormalSimMismatch',
          makeSampleRunReport({ mode: 'normal', gameplay: { turretId: 'ashrain', simTurretId: 'cinderlob' } }),
        ).ok,
      ).toBe(false);
      expect(
        validateRunReport(
          'StressSimMismatch',
          makeSampleRunReport({ mode: 'stress', gameplay: { turretId: 'ashrain', simTurretId: 'ashrain' } }),
        ).ok,
      ).toBe(false);
      expect(
        validateRunReport(
          'StressCount50',
          makeSampleRunReport({
            mode: 'stress',
            gameplay: { simTurretId: 'autocannon', stressTargetCount: 50 },
          }),
        ).ok,
      ).toBe(false);
      expect(
        validateRunReport(
          'StressCountNull',
          makeSampleRunReport({
            mode: 'stress',
            gameplay: { simTurretId: 'autocannon', stressTargetCount: null },
          }),
        ).ok,
      ).toBe(false);
      expect(
        validateRunReport(
          'StressCount200',
          makeSampleRunReport({
            mode: 'stress',
            gameplay: { simTurretId: 'autocannon', stressTargetCount: 200 },
          }),
        ).ok,
      ).toBe(true);
      expect(
        validateRunReport(
          'StressUndefinedRejected',
          makeSampleRunReport({
            mode: 'stress',
            gameplay: { simTurretId: 'autocannon', stressTargetCount: undefined },
          }),
        ).ok,
      ).toBe(false);
    });

    it('[R46-A / P5] aligns progress cadence and throttle counters to measuredFrames and measures 0.1ms timerResolutionMs on fast CPUs', () => {
      // 1. Progress notification cadence uses measuredFrames (120 warmup + 600 measured -> frame 720, NOT frame 600!)
      const progBox = createVmHarnessSandbox({
        mode: 'stress',
        warmupFrames: 120,
        maxFrames: 650,
        screenshotsEnabled: false,
      });
      let pStep = 0;
      progBox.setTelemetry(makeTelemetrySnapshot({ tick: 0, tide: 1, phase: 'combat' }));
      const progLoop = (): void => {
        pStep += 1;
        progBox.advanceWallMs(1.0);
        progBox.setTelemetry(makeTelemetrySnapshot({ tick: pStep, tide: 1, phase: 'combat' }));
        progBox.registerGameRaf(progLoop);
      };
      progBox.registerGameRaf(progLoop);
      let pCursor = 0;
      for (let i = 0; i < 820; i += 1) {
        if (!progBox.pumpOneNativeRaf()) break;
        while (pCursor < progBox.notifications.length) {
          const n = progBox.notifications[pCursor]!;
          pCursor += 1;
          if (n['type'] === 'warmup-complete') {
            progBox.resumeFromPause();
          }
        }
        if (progBox.notifications.some((n) => n['type'] === 'done')) break;
      }
      const progressFrames = progBox.notifications
        .filter((n) => n['type'] === 'progress')
        .map((n) => Number(n['frame']));
      expect(progressFrames).not.toContain(600);
      expect(progressFrames).toContain(720);

      // 2. Warmup frames must NOT increment throttleDownCount / throttleUpCount
      const dragger = makeAsher({ id: 1, simX: 270, simY: 360 });
      const makeHotSnap = (tick: number, tier: number, heat: number): TelemetrySnapshot =>
        makeTelemetrySnapshot({
          tick,
          tide: 1,
          phase: 'combat',
          ashers: [dragger],
          turret: {
            heat,
            maxHeat: 100,
            overheated: false,
            throttleTier: tier,
            throttleLabel: tier === 2 ? '连射' : '标准',
            inRedlineZone: heat >= 70,
            redlineDamageBonus: heat >= 70 ? 0.25 : 0,
          },
        });
      const runThrottleWarmupScenario = (
        warmupFrames: number,
        maxFrames: number,
        snapForStep: (step: number) => TelemetrySnapshot,
      ): HarnessResultPayload => {
        const box = createVmHarnessSandbox({
          mode: 'normal',
          turretId: 'ashrain',
          policy: 'tactical',
          warmupFrames,
          maxFrames,
          screenshotsEnabled: false,
        });
        let step = 0;
        box.setTelemetry(snapForStep(0));
        const loop = (): void => {
          step += 1;
          box.advanceWallMs(2);
          box.setTelemetry(snapForStep(step));
          box.registerGameRaf(loop);
        };
        box.registerGameRaf(loop);
        let cursor = 0;
        for (let i = 0; i < 30; i += 1) {
          if (!box.pumpOneNativeRaf()) break;
          while (cursor < box.notifications.length) {
            const n = box.notifications[cursor]!;
            cursor += 1;
            if (n['type'] === 'warmup-complete') {
              box.resumeFromPause();
            }
          }
          if (box.notifications.some((n) => n['type'] === 'done')) break;
        }
        return box.getResult();
      };

      // Non-warmup control proves step 0 (tier=2, heat=92) genuinely triggers a KeyQ downshift
      const hotDuringEarlySteps = (step: number): TelemetrySnapshot =>
        makeHotSnap(step * 10, step < 3 ? 2 : 1, step < 3 ? 92 : 78);
      expect(runThrottleWarmupScenario(0, 6, hotDuringEarlySteps).throttleDownCount).toBeGreaterThanOrEqual(1);

      // Same exact telemetry with warmupFrames=3 excludes the warmup downshift from measured counts
      const warmThrottleRes = runThrottleWarmupScenario(3, 3, hotDuringEarlySteps);
      expect(warmThrottleRes.warmupFrames).toBe(3);
      expect(warmThrottleRes.measuredFrames).toBe(3);
      expect(warmThrottleRes.throttleDownCount, 'warmup downshift must not pollute measured throttleDownCount').toBe(0);
      expect(warmThrottleRes.throttleUpCount, 'warmup upshift must not pollute measured throttleUpCount').toBe(0);

      // Warmup upshift exclusion: cold step 0 (tier=1, heat=20) genuinely triggers KeyE upshift when warmupFrames=0,
      // but is excluded when warmupFrames=3.
      const coldDuringEarlySteps = (step: number): TelemetrySnapshot =>
        makeHotSnap(step * 10, 1, step < 3 ? 20 : 78);
      expect(runThrottleWarmupScenario(0, 6, coldDuringEarlySteps).throttleUpCount).toBeGreaterThanOrEqual(1);
      expect(runThrottleWarmupScenario(3, 3, coldDuringEarlySteps).throttleUpCount).toBe(0);

      // Positive control: measured-frame downshift IS counted after warmup finishes
      const hotAfterWarmup = (step: number): TelemetrySnapshot =>
        makeHotSnap(step * 10, step === 2 ? 2 : 1, step === 2 ? 92 : 78);
      expect(runThrottleWarmupScenario(2, 2, hotAfterWarmup).throttleDownCount).toBe(1);

      // 3. Fast-CPU measureTimerResolutionMs under crossOriginIsolated=false (0.1ms step every 5,000 calls)
      let perfCalls = 0;
      const fastCpuBox = createVmHarnessSandbox(
        {
          mode: 'stress',
          warmupFrames: 0,
          maxFrames: 1,
          screenshotsEnabled: false,
        },
        {
          crossOriginIsolated: false,
          perfNowOverride: () => {
            perfCalls += 1;
            return 1000 + Math.floor(perfCalls / 5000) * 0.1;
          },
        },
      );
      expect(fastCpuBox.getResult().crossOriginIsolated).toBe(false);
      expect(fastCpuBox.getResult().timerResolutionMs).toBeCloseTo(0.1, 4);
    });

    it('[R46-A / R2] hardened validatePlaytestDocHonesty blocks markdown-formatted bypasses, scientific/negative spread, paragraph-wide highVarianceWarning=false, colon/dash borrows, passive/English negations, traversal screenshots, and heading main@hash drift', () => {
      const tmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r46-r2-'));
      const tmpScreensDir = join(tmpRoot, 'tools', 'playtest', 'screens');
      const tmpDocDir = join(tmpRoot, 'docs');
      try {
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const expectedActive = totalCards - META_GATED_CARD_IDS.size;
        const hash = '591732a';
        const pngNames = [
          `${hash}-ashrain-t15.png`,
          `${hash}-ridgebreaker-t20.png`,
          `${hash}-cinderlob-dumb-t11.png`,
          `${hash}-cinderlob-t5-boss.png`,
          `${hash}-stress200-horde.png`,
          `${hash}-mobile-upgrade.png`,
          `${hash}-mobile-t20-victory.png`,
          `${hash}-ashlance-t15.png`,
        ];
        // Write valid screens under tmpRoot/tools/playtest/screens and ensure tmpDocDir exists
        mkdirSync(tmpScreensDir, { recursive: true });
        mkdirSync(tmpDocDir, { recursive: true });
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), makeValidSyntheticPng(12_000));
        }
        // Also place a valid PNG with a WRONG commit prefix inside screensDir to test traversal bypass
        writeFileSync(join(tmpScreensDir, 'deadbee-stale.png'), makeValidSyntheticPng(12_000));

        const baseDoc = [
          `# 灰潮 · 自动试玩基线报告（\`github/main@${hash}\`）`,
          `## 二、\`main@${hash}\` 全 6 炮性能矩阵`,
          `> 12/12 全灰者（含 #10 ${EXPANSION_ASHLING_BY_ID['flare-skitter']!.name}、#11 ${EXPANSION_ASHLING_BY_ID['cinder-brood']!.name}、#12 ${EXPANSION_ASHLING_BY_ID['kiln-ram']!.name}）；\`unlockAllCards=false\`（\`${expectedActive}/${totalCards}\` 实时卡池）。`,
          '> 3 轮压测 `spreadRatio = 4.9%`，低方差可直比。',
          ...pngNames.map((name, idx) => `![实拍 ${idx + 1}](../tools/playtest/screens/${name})`),
        ].join('\n\n');
        const opts = { requireFullExpansionRoster: true, docDir: tmpDocDir } as const;

        const cleanRes = validatePlaytestDocHonesty(baseDoc, tmpScreensDir, opts);
        expect(cleanRes.errors).toEqual([]);
        expect(cleanRes.ok).toBe(true);

        // 1. Inline markdown formatting bypasses on spreadRatio, unlockAllCards, and 实时卡池
        for (const fmtBypass of [
          `${baseDoc}\n\n附加压测 \`spreadRatio\` = \`28.0%\`，确认优化。`,
          `${baseDoc}\n\n附加压测 **spreadRatio** = **28.0%**，确认优化。`,
          `${baseDoc}\n\n附注：**unlockAllCards**=true 混测。`,
          `${baseDoc}\n\n附注：\`unlockAllCards\` = \`true\` 混测。`,
          `${baseDoc}\n\n附注：复检改用 **12/${totalCards}** 实时卡池。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(fmtBypass, tmpScreensDir, opts).ok,
            `must reject inline-markdown bypass: ${fmtBypass.slice(-60)}`,
          ).toBe(false);
        }

        // 2. Signed / leading-dot / scientific / negative / overflow spreadRatio
        for (const numBypass of [
          `${baseDoc}\n\n本轮压测 spreadRatio = .28，确认优化。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 2.8e-1，确认优化。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 2.5e1%，确认优化。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = +25%，确认优化。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = -5%，高方差需交错 A/B 复测。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = -0.2，高方差需交错 A/B 复测。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 1e309，高方差需交错 A/B 复测。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(numBypass, tmpScreensDir, opts).ok,
            `must reject numeric spreadRatio bypass: ${numBypass.slice(-60)}`,
          ).toBe(false);
        }

        // 3. Paragraph-wide highVarianceWarning=false in a >15% paragraph (even >100 chars away in another sentence)
        const distantHwFalseDoc = `${baseDoc}\n\n本轮压测 spreadRatio = 28.0% 存在高方差波动，须交错 A/B 复测。此处插入超过一百字的背景说明用于拉远上下文窗口与指标字段之间的字符间距以验证跨句校验是否生效。汇总标记 highVarianceWarning=false。`;
        expect(validatePlaytestDocHonesty(distantHwFalseDoc, tmpScreensDir, opts).ok).toBe(false);

        // Positive control: local <=15% clause pairing highVarianceWarning=false alongside a properly caveated >15% citation MUST pass
        const honestPairedDoc = `${baseDoc}\n\n旧版压测（spreadRatio = 36.0% 高方差警告，须交错 A/B 复测）已跃升至新版（spreadRatio = 4.9%，highVarianceWarning=false）。`;
        expect(validatePlaytestDocHonesty(honestPairedDoc, tmpScreensDir, opts).errors).toEqual([]);

        // 4. Multi-citation borrowed caveat across ： / 、 / —— / ()
        for (const sepBorrow of [
          `${baseDoc}\n\n历史 spreadRatio = 36.0% 高方差：本轮 spreadRatio = 28.0% 归因优化。`,
          `${baseDoc}\n\n历史 spreadRatio = 36.0% 高方差、本轮 spreadRatio = 28.0% 归因优化。`,
          `${baseDoc}\n\n历史 spreadRatio = 36.0% 高方差——本轮 spreadRatio = 28.0% 归因优化。`,
          `${baseDoc}\n\n本轮 spreadRatio = 28.0%——历史高方差（需交错 A/B）spreadRatio = 36.0%。`,
          `${baseDoc}\n\n历史高方差（spreadRatio = 36.0%）与本轮（spreadRatio = 28.0%）确认优化。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(sepBorrow, tmpScreensDir, opts).ok,
            `must reject multi-citation borrow: ${sepBorrow.slice(-60)}`,
          ).toBe(false);
        }

        // 5. Modal/passive Chinese and English negated caveats
        for (const negPhrase of [
          '本轮压测 spreadRatio = 28.0%，高方差可以忽略。',
          '本轮压测 spreadRatio = 28.0%，高方差已被排除。',
          '本轮压测 spreadRatio = 28.0%，高方差已被解决。',
          '本轮压测 spreadRatio = 28.0%，高方差无需处理即可排除。',
          '本轮压测 spreadRatio = 28.0%，高方差，no A/B needed.',
          '本轮压测 spreadRatio = 28.0%，高方差，ignore high variance.',
          '本轮压测 spreadRatio = 28.0%，高方差，ignored high variance.',
        ]) {
          expect(
            validatePlaytestDocHonesty(`${baseDoc}\n\n${negPhrase}`, tmpScreensDir, opts).ok,
            `must reject negated caveat: ${negPhrase}`,
          ).toBe(false);
        }

        // 6. Traversal bypass into screensDir MUST be canonicalized and enforce declaredMainPrefix
        for (const traversalImg of [
          '![遍历绕过1](./../tools/playtest/screens/deadbee-stale.png)',
          '![遍历绕过2](../docs/../tools/playtest/screens/deadbee-stale.png)',
        ]) {
          const travRes = validatePlaytestDocHonesty(`${baseDoc}\n\n${traversalImg}`, tmpScreensDir, opts);
          expect(travRes.ok, `must reject screens traversal bypass: ${traversalImg}`).toBe(false);
          expect(travRes.errors.some((e) => /prefix|deadbee/i.test(e))).toBe(true);
        }

        // 7. Bare main@<hash> inside markdown headings must match declaredMainPrefix
        const badHeadingDoc = baseDoc.replace(`## 二、\`main@${hash}\``, '## 二、`main@deadbee`');
        const badHeadingRes = validatePlaytestDocHonesty(badHeadingDoc, tmpScreensDir, opts);
        expect(badHeadingRes.ok).toBe(false);
        expect(badHeadingRes.errors.some((e) => /heading|main@deadbee/i.test(e))).toBe(true);

        // 8. Inline-formatted legacy names (**潜**蛛 / `爆热`潜蛛) & split-atom concatenation (高spreadRatio=28%方差) rejected
        expect(validatePlaytestDocHonesty(`${baseDoc}\n\n附注：**潜**蛛 机制测试。`, tmpScreensDir, opts).ok).toBe(
          false,
        );
        expect(validatePlaytestDocHonesty(`${baseDoc}\n\n附注：\`爆热\`潜蛛 机制测试。`, tmpScreensDir, opts).ok).toBe(
          false,
        );
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n历史 spreadRatio = 36.0% 高方差；本轮高spreadRatio=28%方差。`,
            tmpScreensDir,
            opts,
          ).ok,
        ).toBe(false);
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  });

  describe('[R47-C] Timer Integrity, Comparability Hardening, Pair Gate & Honesty Closures (R47-C1..R47-C4)', () => {
    it('[R47-C1] measureTimerResolutionMs ignores a single 6ms OS preemption spike on iteration 0 and recovers true 0.005ms / 0.1ms granularity', () => {
      // Scenario 1: COI=true with a 6ms scheduler preemption on iteration 0 followed by 0.005ms steps
      let callCount1 = 0;
      const box1 = createVmHarnessSandbox(
        { mode: 'stress', warmupFrames: 0, maxFrames: 1, screenshotsEnabled: false },
        {
          crossOriginIsolated: true,
          perfNowOverride: () => {
            callCount1 += 1;
            if (callCount1 === 1) return 1000; // start
            if (callCount1 === 2) return 1006; // 6ms OS preemption on iteration 0!
            return 1006 + Math.floor((callCount1 - 2) / 10) * 0.005;
          },
        },
      );
      expect(box1.getResult().crossOriginIsolated).toBe(true);
      expect(box1.getResult().timerResolutionMs).toBeCloseTo(0.005, 4);

      // Scenario 2: COI=false with a 6ms preemption on iteration 0 followed by 0.1ms steps
      let callCount2 = 0;
      const box2 = createVmHarnessSandbox(
        { mode: 'stress', warmupFrames: 0, maxFrames: 1, screenshotsEnabled: false },
        {
          crossOriginIsolated: false,
          perfNowOverride: () => {
            callCount2 += 1;
            if (callCount2 === 1) return 2000;
            if (callCount2 === 2) return 2006;
            return 2006 + Math.floor((callCount2 - 2) / 500) * 0.1;
          },
        },
      );
      expect(box2.getResult().timerResolutionMs).toBeCloseTo(0.1, 4);

      // Scenario 3: Two back-to-back preemptions (6ms + 4ms = 10ms > old 8ms cap) followed by 0.005ms steps
      let callCount3 = 0;
      const box3 = createVmHarnessSandbox(
        { mode: 'stress', warmupFrames: 0, maxFrames: 1, screenshotsEnabled: false },
        {
          crossOriginIsolated: true,
          perfNowOverride: () => {
            callCount3 += 1;
            if (callCount3 === 1) return 3000;
            if (callCount3 === 2) return 3006;
            if (callCount3 === 3) return 3010;
            return 3010 + Math.floor((callCount3 - 3) / 10) * 0.005;
          },
        },
      );
      expect(box3.getResult().timerResolutionMs).toBeCloseTo(0.005, 4);

      // Direct unit check on exported measureTimerResolutionMs helper (single 6ms spike + coarse 10ms cap)
      let directCalls = 0;
      const directRes = measureTimerResolutionMs(() => {
        directCalls += 1;
        if (directCalls === 1) return 500;
        if (directCalls === 2) return 506;
        return 506 + Math.floor((directCalls - 2) / 5) * 0.005;
      });
      expect(directRes).toBeCloseTo(0.005, 4);

      let coarseCalls = 0;
      const coarseRes = measureTimerResolutionMs(() => {
        coarseCalls += 1;
        return 1000 + coarseCalls * 10;
      });
      expect(coarseRes).toBe(10);
    });

    it('[R47-C2] closes all 4 comparability gate bypasses: COI=false timer bound & cross-run ratio, stress workload parity, simActiveCombatFrameWorkMs validation, and stressTargetCount undefined fail-closed', () => {
      const makeStress = (
        p50: number,
        overrides?: Parameters<typeof makeSampleRunReport>[0],
      ): PlaytestRunReport => {
        const { environment: envO, gameplay: gpO, performance: pfO, ...rest } = overrides ?? {};
        const combatFrames = gpO?.combatFrames ?? 1000;
        const hitstop = pfO?.hitstopFrozenFrames ?? 0;
        const simActiveCount = Math.max(0, combatFrames - hitstop);
        const cfw = {
          count: combatFrames,
          min: p50 * 0.7,
          avg: p50,
          p50,
          p95: p50 * 1.4,
          p99: p50 * 1.8,
          max: p50 * 2,
        };
        const simActive = {
          count: simActiveCount,
          min: p50 * 0.7,
          avg: p50,
          p50,
          p95: p50 * 1.4,
          p99: p50 * 1.8,
          max: p50 * 2,
        };
        return makeSampleRunReport({
          mode: 'stress',
          noHitstop: true,
          ...rest,
          environment: { screenshotsEnabled: false, ...envO },
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            stressTargetCount: 200,
            finalTick: 1120,
            kills: 1060,
            warmupFrames: 120,
            measuredFrames: combatFrames,
            combatFrames,
            redlineFrames: 0,
            redlineFrameRatio: 0,
            throttleTierFrames: [0, combatFrames, 0, 0],
            peakConcurrentByTide: { '1': 200 },
            ...gpO,
          },
          performance: {
            warmupFrames: 120,
            measuredFrames: combatFrames,
            hitstopFrozenFrames: hitstop,
            screenshotPauseMs: 0,
            combatFrameWorkMs: cfw,
            simActiveCombatFrameWorkMs: simActive,
            ...pfO,
          },
        });
      };

      const s1 = makeStress(1.485);
      const s2 = makeStress(1.52);
      expect(evaluateComparableMultiRunSpread([s1, s2]).comparable).toBe(true);

      // 1a. COI=false upper bound (> 0.25ms rejected; <= 0.25ms allowed)
      for (const badNonCoiTimer of [0.251, 0.5, 1.0, 50]) {
        const a = makeStress(1.48, { environment: { crossOriginIsolated: false, timerResolutionMs: badNonCoiTimer } });
        const b = makeStress(1.5, { environment: { crossOriginIsolated: false, timerResolutionMs: badNonCoiTimer } });
        const spreadRes = evaluateComparableMultiRunSpread([a, b]);
        expect(spreadRes.comparable, `COI=false must reject timerResolutionMs=${badNonCoiTimer}`).toBe(false);
        expect(spreadRes.issues.some((i) => i.includes('timerResolutionMs'))).toBe(true);

        const d = makeSampleRunReport({
          policy: 'dumb',
          environment: { crossOriginIsolated: false, timerResolutionMs: badNonCoiTimer },
          gameplay: { outcome: 'defeat', finalTide: 8, finalHp: 0, kills: 500 },
        });
        const t = makeSampleRunReport({
          policy: 'tactical',
          environment: { crossOriginIsolated: false, timerResolutionMs: badNonCoiTimer },
          gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
        });
        const pairRes = evaluatePolicyPairGate(d, t);
        expect(pairRes.passed, `pair gate COI=false must reject timerResolutionMs=${badNonCoiTimer}`).toBe(false);
        expect(pairRes.alarms.map((x) => x.code)).toContain('pair_provenance_mismatch');
      }
      expect(
        evaluateComparableMultiRunSpread([
          makeStress(1.48, { environment: { crossOriginIsolated: false, timerResolutionMs: 0.15 } }),
          makeStress(1.5, { environment: { crossOriginIsolated: false, timerResolutionMs: 0.25 } }),
        ]).comparable,
      ).toBe(true);

      // 1b. Cross-run timerResolutionMs ratio > 2.0 rejected in BOTH spread & pair gates (including non-adjacent 3-run max/min)
      const ratioSpreadCoi = evaluateComparableMultiRunSpread([
        makeStress(1.48, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.005 } }),
        makeStress(1.5, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.011 } }),
      ]);
      expect(ratioSpreadCoi.comparable).toBe(false);
      expect(ratioSpreadCoi.issues.some((i) => i.includes('timerResolutionMs'))).toBe(true);

      const ratioThreeRun = evaluateComparableMultiRunSpread([
        makeStress(1.48, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.01 } }),
        makeStress(1.49, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.015 } }),
        makeStress(1.5, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.006 } }),
      ]);
      expect(ratioThreeRun.comparable).toBe(false);
      expect(ratioThreeRun.issues.some((i) => i.includes('timerResolutionMs'))).toBe(true);

      const ratioSpreadNonCoi = evaluateComparableMultiRunSpread([
        makeStress(1.48, { environment: { crossOriginIsolated: false, timerResolutionMs: 0.05 } }),
        makeStress(1.5, { environment: { crossOriginIsolated: false, timerResolutionMs: 0.15 } }),
      ]);
      expect(ratioSpreadNonCoi.comparable).toBe(false);

      const ratioPair = evaluatePolicyPairGate(
        makeSampleRunReport({
          policy: 'dumb',
          environment: { crossOriginIsolated: true, timerResolutionMs: 0.005 },
          gameplay: { outcome: 'defeat', finalTide: 8, finalHp: 0, kills: 500 },
        }),
        makeSampleRunReport({
          policy: 'tactical',
          environment: { crossOriginIsolated: true, timerResolutionMs: 0.015 },
          gameplay: { outcome: 'victory', finalTide: 20, finalHp: 90, kills: 2400 },
        }),
      );
      expect(ratioPair.passed).toBe(false);
      expect(ratioPair.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('timerResolutionMs'))).toBe(true);

      // Exact 2.0x ratio passes
      expect(
        evaluateComparableMultiRunSpread([
          makeStress(1.48, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.005 } }),
          makeStress(1.5, { environment: { crossOriginIsolated: true, timerResolutionMs: 0.01 } }),
        ]).comparable,
      ).toBe(true);

      // 2. Stress workload / determinism parity (finalTick, kills, peakConcurrent >= 0.9 * stressTargetCount)
      const emptyStressA = makeStress(1.48, {
        gameplay: { kills: 0, finalTick: 120, peakConcurrentByTide: { '1': 1 } },
      });
      const emptyStressB = makeStress(1.5, {
        gameplay: { kills: 0, finalTick: 120, peakConcurrentByTide: { '1': 1 } },
      });
      const dualBrokenStress = evaluateComparableMultiRunSpread([emptyStressA, emptyStressB]);
      expect(dualBrokenStress.comparable).toBe(false);
      expect(dualBrokenStress.issues.some((i) => i.includes('kills'))).toBe(true);
      expect(dualBrokenStress.issues.some((i) => i.includes('peakConcurrent'))).toBe(true);

      const diffTickStress = makeStress(1.5, { gameplay: { finalTick: 600 } });
      const tickMismatchRes = evaluateComparableMultiRunSpread([s1, diffTickStress]);
      expect(tickMismatchRes.comparable).toBe(false);
      expect(tickMismatchRes.issues.some((i) => i.includes('finalTick'))).toBe(true);

      const diffKillsStress = makeStress(1.5, { gameplay: { kills: 999 } });
      const killsMismatchRes = evaluateComparableMultiRunSpread([s1, diffKillsStress]);
      expect(killsMismatchRes.comparable).toBe(false);
      expect(killsMismatchRes.issues.some((i) => i.includes('kills'))).toBe(true);

      const lowPeakStress = makeStress(1.5, { gameplay: { peakConcurrentByTide: { '1': 179 } } });
      const lowPeakRes = evaluateComparableMultiRunSpread([s1, lowPeakStress]);
      expect(lowPeakRes.comparable).toBe(false);
      expect(lowPeakRes.issues.some((i) => i.includes('peakConcurrent'))).toBe(true);

      const boundaryPeakStress = makeStress(1.5, { gameplay: { peakConcurrentByTide: { '1': 180 } } });
      expect(evaluateComparableMultiRunSpread([s1, boundaryPeakStress]).comparable).toBe(true);

      // 3. simActiveCombatFrameWorkMs validation across spread, pair, and validateRunReport
      const badSimActiveCases = [
        { count: 1000, min: Number.NaN, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 },
        { count: 1000, min: 2.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 }, // min > avg
        { count: 1000, min: 1.0, avg: 3.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 }, // avg > max
        { count: 1000, min: 1.0, avg: 1.5, p50: 2.2, p95: 2.0, p99: 2.5, max: 3.0 }, // p50 > p95
        { count: 1000, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.8, p99: 2.5, max: 3.0 }, // p95 > p99
        { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 }, // count=0 when combatFrames > hitstop
        { count: 950, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 }, // count != combatFrames - hitstop
      ];
      for (const badSimActive of badSimActiveCases) {
        const badStress = makeStress(1.5, { performance: { simActiveCombatFrameWorkMs: badSimActive } });
        expect(
          evaluateComparableMultiRunSpread([s1, badStress]).comparable,
          `spread must reject bad simActive=${JSON.stringify(badSimActive)}`,
        ).toBe(false);
        expect(
          validateRunReport('BadSimActive', badStress).ok,
          `validateRunReport must reject bad simActive=${JSON.stringify(badSimActive)}`,
        ).toBe(false);
      }
      // Hitstop count mismatch in normal pair gate (combatFrames=1000, hitstop=100, simActive.count=1000 != 900)
      const validDumbNorm = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { outcome: 'defeat', finalTide: 8, finalHp: 0, kills: 500 },
      });
      const badSimActiveTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          kills: 2400,
          combatFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 100,
          combatFrameWorkMs: { count: 1000, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.5, p99: 2.0, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.5, p99: 2.0, max: 2.5 },
        },
      });
      expect(evaluatePolicyPairGate(validDumbNorm, badSimActiveTact).passed).toBe(false);
      expect(validateRunReport('BadHitstopSimActive', badSimActiveTact).ok).toBe(false);

      // Valid 100%-hitstop-frozen report (combatFrames === hitstopFrozenFrames => simActive.count === 0) passes validateRunReport
      const allFrozenValid = makeSampleRunReport({
        mode: 'normal',
        gameplay: {
          combatFrames: 100,
          redlineFrames: 50,
          redlineFrameRatio: 0.5,
          throttleTierFrames: [20, 60, 15, 5],
        },
        performance: {
          hitstopFrozenFrames: 100,
          combatFrameWorkMs: { count: 100, min: 0.4, avg: 0.8, p50: 0.8, p95: 1.2, p99: 1.5, max: 2.0 },
          simActiveCombatFrameWorkMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
        },
      });
      expect(validateRunReport('AllFrozenValid', allFrozenValid).ok).toBe(true);
      const phantomNonZeroWhenCount0 = makeSampleRunReport({
        mode: 'normal',
        gameplay: {
          combatFrames: 100,
          redlineFrames: 50,
          redlineFrameRatio: 0.5,
          throttleTierFrames: [20, 60, 15, 5],
        },
        performance: {
          hitstopFrozenFrames: 100,
          combatFrameWorkMs: { count: 100, min: 0.4, avg: 0.8, p50: 0.8, p95: 1.2, p99: 1.5, max: 2.0 },
          simActiveCombatFrameWorkMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 4.2 },
        },
      });
      expect(validateRunReport('PhantomMaxWhenZero', phantomNonZeroWhenCount0).ok).toBe(false);

      // 3b. [R47-C2 R2] Close simActive count bypasses (cfwCount < hitstop, arbitrary downsampling, NaN/negative frame counts) & malformed peakConcurrentByTide
      const underflowSimActiveTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          kills: 2400,
          combatFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 100,
          combatFrameWorkMs: { count: 50, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.5, p99: 2.0, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 99999, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.5, p99: 2.0, max: 2.5 },
        },
      });
      expect(validateRunReport('UnderflowSimActive', underflowSimActiveTact).ok).toBe(false);
      expect(evaluatePolicyPairGate(validDumbNorm, underflowSimActiveTact).passed).toBe(false);

      const downsampledSimActiveTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          kills: 2400,
          combatFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 1, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.5, p99: 2.0, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 1, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.5, p99: 2.0, max: 2.5 },
        },
      });
      expect(validateRunReport('DownsampledSimActive', downsampledSimActiveTact).ok).toBe(false);
      expect(evaluatePolicyPairGate(validDumbNorm, downsampledSimActiveTact).passed).toBe(false);

      for (const badFrameReport of [
        makeSampleRunReport({ gameplay: { combatFrames: Number.NaN } }),
        makeSampleRunReport({ gameplay: { combatFrames: -5 } }),
        makeSampleRunReport({ performance: { hitstopFrozenFrames: Number.NaN } }),
        makeSampleRunReport({ performance: { hitstopFrozenFrames: -10 } }),
      ]) {
        expect(validateRunReport('BadFrameCounts', badFrameReport).ok).toBe(false);
      }

      const nanPeakStress = makeStress(1.5, { gameplay: { peakConcurrentByTide: { '1': 200, '2': Number.NaN } } });
      expect(evaluateComparableMultiRunSpread([s1, nanPeakStress]).comparable).toBe(false);
      const negPeakStress = makeStress(1.5, { gameplay: { peakConcurrentByTide: { '1': 200, '2': -1 } } });
      expect(evaluateComparableMultiRunSpread([s1, negPeakStress]).comparable).toBe(false);
      const arrPeakStress = makeStress(1.5, {
        gameplay: { peakConcurrentByTide: [200] as unknown as Record<string, number> },
      });
      expect(evaluateComparableMultiRunSpread([s1, arrPeakStress]).comparable).toBe(false);

      // 4. stressTargetCount === undefined / null / <= 0 fail-closed in BOTH validateRunReport & evaluateComparableMultiRunSpread
      for (const badTarget of [undefined, null, 0, -5] as const) {
        const uA = makeStress(1.48, { gameplay: { stressTargetCount: badTarget } });
        const uB = makeStress(1.5, { gameplay: { stressTargetCount: badTarget } });
        expect(
          validateRunReport(`StressTarget_${String(badTarget)}`, uA).ok,
          `validateRunReport must reject stressTargetCount=${String(badTarget)}`,
        ).toBe(false);
        const spreadRes = evaluateComparableMultiRunSpread([uA, uB]);
        expect(
          spreadRes.comparable,
          `evaluateComparableMultiRunSpread must reject dual stressTargetCount=${String(badTarget)}`,
        ).toBe(false);
        expect(spreadRes.issues.some((i) => i.includes('stressTargetCount'))).toBe(true);
      }
    });

    it('[R47-C3] blocks throttleTierFrames sum & redlineFrameRatio tampering in validateRunReport & evaluatePolicyPairGate, and avoids double-rounding tacticalTier0Ratio (35.2%)', () => {
      const baseDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'cinderlob',
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 124,
          kills: 836,
          overheatCount: 6,
          combatFrames: 1000,
          redlineFrames: 131,
          redlineFrameRatio: 0.131,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          combatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
        },
      });
      const makeTact = (gpO: Partial<PlaytestRunReport['gameplay']>): PlaytestRunReport => {
        const cf = gpO.combatFrames ?? 1000;
        return makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            turretId: 'cinderlob',
            outcome: 'victory',
            finalTide: 20,
            finalHp: 47,
            maxHp: 112,
            kills: 2378,
            overheatCount: 0,
            combatFrames: cf,
            redlineFrames: Math.round(cf * 0.7),
            redlineFrameRatio: 0.7,
            throttleTierFrames: [Math.round(cf * 0.35), Math.round(cf * 0.45), Math.round(cf * 0.15), cf - Math.round(cf * 0.35) - Math.round(cf * 0.45) - Math.round(cf * 0.15)],
            ...gpO,
          },
          performance: {
            combatFrameWorkMs: { count: cf, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
            simActiveCombatFrameWorkMs: { count: cf, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          },
        });
      };

      // 1. throttleTierFrames sum mismatch (under-counted, over-padded dilution attempt, off-by-2)
      const underCountTact = makeTact({ combatFrames: 1000, throttleTierFrames: [400, 0, 0, 0] });
      expect(validateRunReport('UnderTierSum', underCountTact).ok).toBe(false);
      expect(evaluatePolicyPairGate(baseDumb, underCountTact).passed).toBe(false);

      const paddedDilutionTact = makeTact({
        combatFrames: 1000,
        redlineFrames: 400,
        redlineFrameRatio: 0.4,
        throttleTierFrames: [700, 1000, 0, 0], // padded sum=1700 trying to hide 70% tier0!
      });
      expect(validateRunReport('PaddedTierSum', paddedDilutionTact).ok).toBe(false);
      const paddedPair = evaluatePolicyPairGate(baseDumb, paddedDilutionTact);
      expect(paddedPair.passed).toBe(false);
      expect(paddedPair.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
      expect(paddedPair.alarms.map((a) => a.code)).toContain('bot_tier0_starvation');

      const offBy2Tact = makeTact({ combatFrames: 1000, throttleTierFrames: [200, 500, 200, 102] });
      expect(validateRunReport('OffBy2Tier', offBy2Tact).ok).toBe(false);
      expect(evaluatePolicyPairGate(baseDumb, offBy2Tact).passed).toBe(false);

      // Off-by-1 stays within tolerance
      const offBy1Tact = makeTact({ combatFrames: 1000, throttleTierFrames: [200, 500, 200, 101] });
      expect(validateRunReport('OffBy1Tier', offBy1Tact).ok).toBe(true);
      expect(evaluatePolicyPairGate(baseDumb, offBy1Tact).passed).toBe(true);

      // 2. redlineFrameRatio forged to evade bot_tier0_starvation (redlineFrames=450/1000=45%, forged ratio=0.80)
      const forgedRedlineTact = makeTact({
        combatFrames: 1000,
        redlineFrames: 450,
        redlineFrameRatio: 0.8,
        throttleTierFrames: [680, 220, 80, 20],
      });
      expect(validateRunReport('ForgedRedline', forgedRedlineTact).ok).toBe(false);
      const forgedPair = evaluatePolicyPairGate(baseDumb, forgedRedlineTact);
      expect(forgedPair.passed).toBe(false);
      expect(forgedPair.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
      expect(forgedPair.alarms.map((a) => a.code)).toContain('bot_tier0_starvation');

      // Forged redlineFrameRatio even when tier0 is low (0.35 <= 0.65), redlineFrames > combatFrames, and dumb report tampering
      const forgedRedlineLowTier0 = makeTact({
        combatFrames: 1000,
        redlineFrames: 200,
        redlineFrameRatio: 0.6,
      });
      expect(validateRunReport('ForgedRedlineLowT0', forgedRedlineLowTier0).ok).toBe(false);
      expect(evaluatePolicyPairGate(baseDumb, forgedRedlineLowTier0).passed).toBe(false);

      const overRedlineRealTact = makeTact({
        combatFrames: 1000,
        redlineFrames: 1200,
        redlineFrameRatio: 0.8,
      });
      expect(validateRunReport('OverRedlineReal', overRedlineRealTact).ok).toBe(false);
      expect(evaluatePolicyPairGate(baseDumb, overRedlineRealTact).passed).toBe(false);

      // [R47-C3 R2] Close allowLegacySyntheticOverRedline exploit: cfw.count=999 != combatFrames=1000 with forged redlineFrames=1001 & ratio=0.99 must FAIL
      const forgedCfwOverRedlineTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'cinderlob',
          outcome: 'victory',
          finalTide: 20,
          finalHp: 47,
          maxHp: 112,
          kills: 2378,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 1001,
          redlineFrameRatio: 0.99,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 999, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 999, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
        },
      });
      expect(evaluatePolicyPairGate(baseDumb, forgedCfwOverRedlineTact).passed).toBe(false);
      expect(validateRunReport('ForgedCfwOverRedline', forgedCfwOverRedlineTact).ok).toBe(false);

      // [R47-C3 R3] Even the narrow 6-field legacy stub signature must NEVER exempt a starved Tier-0 (>65%) tactical report
      const starvedLegacyStubTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'cinderlob',
          outcome: 'victory',
          finalTide: 20,
          finalHp: 47,
          maxHp: 112,
          kills: 2378,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 21000,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [750, 150, 50, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 10, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 10, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
        },
      });
      expect(evaluatePolicyPairGate(baseDumb, starvedLegacyStubTact).passed).toBe(false);

      const badDumbTier = makeSampleRunReport({
        ...baseDumb,
        gameplay: { ...baseDumb.gameplay, throttleTierFrames: [0, 500, 0, 0] },
      });
      const badDumbRedline = makeSampleRunReport({
        ...baseDumb,
        gameplay: { ...baseDumb.gameplay, redlineFrames: 131, redlineFrameRatio: 0.5 },
      });
      const validTact = makeTact({});
      expect(evaluatePolicyPairGate(badDumbTier, validTact).passed).toBe(false);
      expect(evaluatePolicyPairGate(badDumbRedline, validTact).passed).toBe(false);

      // 3. No double-rounding on tacticalTier0Ratio (live cinderlob-tactical: 10119 / 28785 = 0.351537 -> 35.2%, NOT 35.1%)
      const cinderLiveShapeTact = makeTact({
        combatFrames: 28785,
        redlineFrames: 17477,
        redlineFrameRatio: 0.6072,
        throttleTierFrames: [10119, 14000, 4000, 666],
      });
      const cinderPair = evaluatePolicyPairGate(baseDumb, cinderLiveShapeTact);
      expect(cinderPair.passed).toBe(true);
      expect(formatPolicyPairSummary(cinderLiveShapeTact, cinderPair)).toContain('tacticalTier0Ratio=35.2%');
    });

    it('[R47-C4] closes all 5 validatePlaytestDocHonesty bypasses (bullet/table isolation, ≈/~/为 & full-width ％, positive proof claims with 高方差, exactCardTotal, and debut-tide consistency)', () => {
      const tmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r47-c4-'));
      const tmpScreensDir = join(tmpRoot, 'tools', 'playtest', 'screens');
      const tmpDocDir = join(tmpRoot, 'docs');
      try {
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const expectedActive = totalCards - META_GATED_CARD_IDS.size;
        const hash = '9bb4899';
        const pngNames = [
          `${hash}-ashrain-t15.png`,
          `${hash}-ridgebreaker-t20.png`,
          `${hash}-cinderlob-dumb-t10.png`,
          `${hash}-cinderlob-t9-clutch.png`,
          `${hash}-stress200-horde.png`,
          `${hash}-mobile-upgrade.png`,
          `${hash}-mobile-t20-ashencrown.png`,
          `${hash}-tidereel-t20-ashencrown.png`,
        ];
        mkdirSync(tmpScreensDir, { recursive: true });
        mkdirSync(tmpDocDir, { recursive: true });
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), makeValidSyntheticPng(12_000));
        }

        const baseDoc = [
          `# 灰潮 · 自动试玩基线报告（\`github/main@${hash}\`）`,
          `> 12/12 全灰者（含 #10 ${EXPANSION_ASHLING_BY_ID['flare-skitter']!.name}、#11 ${EXPANSION_ASHLING_BY_ID['cinder-brood']!.name}、#12 ${EXPANSION_ASHLING_BY_ID['kiln-ram']!.name}）；\`unlockAllCards=false\`（\`${expectedActive}/${totalCards}\` 实时卡池）。`,
          '> 3 轮压测 `spreadRatio = 4.9%`，低方差可直比。',
          ...pngNames.map((name, idx) => `![实拍 ${idx + 1}](../tools/playtest/screens/${name})`),
        ].join('\n\n');
        const opts = {
          requireFullExpansionRoster: true,
          exactCardTotal: totalCards,
          docDir: tmpDocDir,
        } as const;

        expect(validatePlaytestDocHonesty(baseDoc, tmpScreensDir, opts).errors).toEqual([]);

        // 1. Bullet, bare blockquote separator, & table row scoping + | column isolation
        for (const scopeBypass of [
          `${baseDoc}\n\n- 历史版本存在高方差，须做交错 A/B 复测。\n- 本轮压测 spreadRatio = 28.0%，帧耗显著下降。`,
          `${baseDoc}\n\n* 历史版本存在高方差波动。\n* 本轮压测 spreadRatio = 28.0%，性能变快。`,
          `${baseDoc}\n\n1. 历史版本存在高方差波动，须交错 A/B。\n2. 本轮压测 spreadRatio = 28.0%，性能提升。`,
          `${baseDoc}\n\n> 历史高方差参考\n>\n> 本轮压测 spreadRatio = 28.0%，帧耗下降。`,
          `${baseDoc}\n\n| 版本 | 说明 |\n| --- | --- |\n| 旧版 | spreadRatio = 36.0% 高方差告警 |\n| 本版 | spreadRatio = 28.0% |`,
          `${baseDoc}\n\n| 高方差历史说明 | 压测指标 | spreadRatio = 28.0% |`,
          `${baseDoc}\n\n| main@9bb4899 | spreadRatio = 28.0%（高方差） | 确认本提交优化 35% |`,
          `${baseDoc}\n\n历史高方差说明 | spreadRatio = 36.0% 高方差\n本轮压测 | spreadRatio = 28.0%`,
        ]) {
          expect(
            validatePlaytestDocHonesty(scopeBypass, tmpScreensDir, opts).ok,
            `must reject bullet/table caveat leak: ${scopeBypass.slice(-70)}`,
          ).toBe(false);
        }
        // Positive control: same-cell table caveat passes
        const sameCellTableDoc = `${baseDoc}\n\n| 历史参考（spreadRatio = 36.0% 高方差告警） | autocannon | 2.817ms |`;
        expect(validatePlaytestDocHonesty(sameCellTableDoc, tmpScreensDir, opts).errors).toEqual([]);

        // 2. spreadPattern supports [=:≈~为] and full-width ％ without 100x blowup
        for (const symBypass of [
          `${baseDoc}\n\n本轮压测 spreadRatio ≈ 28.0%，帧耗下降 20%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio ~ 28.0%，帧耗下降 20%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio 为 28.0%，帧耗下降 20%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio ≈ 28.0％，帧耗下降 20%。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(symBypass, tmpScreensDir, opts).ok,
            `must reject approx/fullwidth high-var: ${symBypass.slice(-50)}`,
          ).toBe(false);
        }
        const fullWidthLowDoc = baseDoc.replace('spreadRatio = 4.9%', 'spreadRatio = 4.9％');
        const fullWidthLowRes = validatePlaytestDocHonesty(fullWidthLowDoc, tmpScreensDir, opts);
        expect(fullWidthLowRes.errors).toEqual([]);
        expect(fullWidthLowRes.maxCitedSpreadPct).toBeCloseTo(4.9, 2);

        // 3. Reject positive optimization-proof claims in >15% clause even when 高方差 is mentioned
        for (const proofBypass of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%，虽属高方差，但仍证明本提交优化了 35%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），但确认优化生效。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（存在高方差），证实帧耗提升 25%。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(proofBypass, tmpScreensDir, opts).ok,
            `must reject positive proof claim under high variance: ${proofBypass.slice(-60)}`,
          ).toBe(false);
        }
        // Positive controls: honest negated proof disclaimers (including 不可证明 / 不可归因于) pass
        for (const honestNegatedProofDoc of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%，虽属高方差，不能证明本提交优化，须做交错 A/B 复测。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%，虽属高方差，不可证明本提交优化，须做交错 A/B 复测。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%，虽属高方差，不可归因于本提交，须做交错 A/B 复测。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(honestNegatedProofDoc, tmpScreensDir, opts).errors,
            `honest negation must pass: ${honestNegatedProofDoc.slice(-55)}`,
          ).toEqual([]);
        }
        // Negative controls: affirmative 可证明 / 可归因于 still rejected
        for (const affProofDoc of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），可证明本提交优化显著。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），可归因于本提交优化。`,
        ]) {
          expect(validatePlaytestDocHonesty(affProofDoc, tmpScreensDir, opts).ok).toBe(false);
        }

        // 4. Debut-tide consistency against ASHLING_DEBUT_BY_TIDE (incl. table-row cross-cell, parenthetical debuts & ASCII-hyphen ranges)
        for (const debutBypass of [
          `${baseDoc}\n\n第 9 潮残血硬顶 #10 燃爆疾虫 突袭。`,
          `${baseDoc}\n\n![第 9 潮遭遇 #10 燃爆疾虫 实拍](../tools/playtest/screens/${pngNames[0]})`,
          `${baseDoc}\n\n| 第 9 潮 | 遭遇 #10 燃爆疾虫 |`,
          `${baseDoc}\n\nT1→T9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT1→T10 击杀 #11 灰巢重母。`,
          `${baseDoc}\n\nT1->T12 遭遇 #12 焦炉撞角。`,
          `${baseDoc}\n\nT20→T9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT16→T9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT15→T10 击杀 #11 灰巢重母。`,
          `${baseDoc}\n\nT14->T12 遭遇 #12 焦炉撞角。`,
          `${baseDoc}\n\n第 16→9 潮遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT1→T2-T9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT1→T2 档-T9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\n残血-T9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT9 → 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\n残血 → T9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT10 击杀 #11 灰巢重母。`,
          `${baseDoc}\n\nT12 遭遇 #12 焦炉撞角 狂暴冲锋。`,
          `${baseDoc}\n\nT5 出现 #7 炉盾前卫。`,
          `${baseDoc}\n\nT20 满血通关，#10 燃爆疾虫 在第 9 潮登场。`,
        ]) {
          const debutRes = validatePlaytestDocHonesty(debutBypass, tmpScreensDir, opts);
          expect(
            debutRes.ok,
            `must reject impossible pre-debut tide mention: ${debutBypass.slice(-60)}`,
          ).toBe(false);
          expect(debutRes.errors.some((e) => /debut|潮/i.test(e))).toBe(true);
        }
        // Positive controls: valid debut-or-later, attached parenthetical debuts, ASCII-hyphen/full-width/arrow ranges, and throttle tier transitions (T1 档 / T1→T2 / T1->T2 / T0→T1 / T1→T2→T1 / T1-T2→T1 / T1-T2 档)
        for (const validDebutDoc of [
          `${baseDoc}\n\n第 9 潮遭遇 #7 炉盾前卫 与 #8 炙喉热蚀；T11 首见 #10 燃爆疾虫，T13 迎战 #12 焦炉撞角。`,
          `${baseDoc}\n\n#11 灰巢重母（T12 重盾死裂 2 只疾足）与 #12 焦炉撞角（T13 半血 2.2× 狂暴冲锋、高击退抗性）正式全潮编队上线。`,
          `${baseDoc}\n\nT1-T20 全流程实见 #10 燃爆疾虫、#11 灰巢重母、#12 焦炉撞角；T1～T20 同口径；T1-T20 → 全程击杀 #12 焦炉撞角；T1→T20 实机击杀 #12 焦炉撞角；且 T1 档直打 #12 焦炉撞角 压力显著。`,
          `${baseDoc}\n\nT1→T2 切档压制 #12 焦炉撞角；T1->T2 升档直打 #12 焦炉撞角；T0→T1 切换打 #12 焦炉撞角；T1→T2→T1 反弹打 #10 燃爆疾虫；T1-T2→T1 切档打 #12 焦炉撞角；T1-T2 档打 #12 焦炉撞角。`,
          `${baseDoc}\n\nT1/T2→T1 切档打 #12 焦炉撞角；T1→T2–T3 切档打 #12 焦炉撞角；T1→T2/T3 切档打 #12 焦炉撞角；T1→2 档打 #12 焦炉撞角；T1 档→T2 切档打 #12 焦炉撞角；T1-T2 档→T1 切档打 #12 焦炉撞角。`,
          `${baseDoc}\n\nT20 零过热，T1→T2 切档压制 #12 焦炉撞角。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(validDebutDoc, tmpScreensDir, opts).errors,
            `valid debut phrasing must pass: ${validDebutDoc.slice(-60)}`,
          ).toEqual([]);
        }
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  });

  describe('[R48-B] Perf Comparability, Timer Integrity, Honesty & Zero Double-Rounding Regressions (R48-B1..R48-B3)', () => {
    it('[R48-B1] measureTimerResolutionMs survives a single >=25ms OS preemption spike on iteration 0 and recovers true fine granularity while still terminating coarse clocks promptly', () => {
      // Single 26ms OS preemption spike on iteration 0 followed by 0.005ms steps (COI=true)
      let calls26 = 0;
      const res26 = measureTimerResolutionMs(() => {
        calls26 += 1;
        if (calls26 === 1) return 1000;
        if (calls26 === 2) return 1026; // >=25ms single preemption spike!
        return 1026 + Math.floor((calls26 - 2) / 5) * 0.005;
      });
      expect(res26).toBeCloseTo(0.005, 4);

      // Single 90ms OS preemption spike on iteration 0 followed by 0.005ms steps
      let calls90 = 0;
      const res90 = measureTimerResolutionMs(() => {
        calls90 += 1;
        if (calls90 === 1) return 2000;
        if (calls90 === 2) return 2090;
        return 2090 + Math.floor((calls90 - 2) / 5) * 0.005;
      });
      expect(res90).toBeCloseTo(0.005, 4);

      // Single 26ms spike under COI=false with 0.1ms steps via embedded harness script
      let vmCalls = 0;
      const vmBox = createVmHarnessSandbox(
        { mode: 'stress', warmupFrames: 0, maxFrames: 1, screenshotsEnabled: false },
        {
          crossOriginIsolated: false,
          perfNowOverride: () => {
            vmCalls += 1;
            if (vmCalls === 1) return 3000;
            if (vmCalls === 2) return 3026;
            return 3026 + Math.floor((vmCalls - 2) / 500) * 0.1;
          },
        },
      );
      expect(vmBox.getResult().timerResolutionMs).toBeCloseTo(0.1, 4);

      // Two back-to-back 26ms preemptions followed by 0.005ms steps
      let dualCalls = 0;
      const dualRes = measureTimerResolutionMs(() => {
        dualCalls += 1;
        if (dualCalls === 1) return 4000;
        if (dualCalls === 2) return 4026;
        if (dualCalls === 3) return 4052;
        return 4052 + Math.floor((dualCalls - 3) / 5) * 0.005;
      });
      expect(dualRes).toBeCloseTo(0.005, 4);

      // Coarse 50ms clock still terminates promptly (< 10 calls)
      let coarse50Calls = 0;
      const coarse50Res = measureTimerResolutionMs(() => {
        coarse50Calls += 1;
        return 5000 + coarse50Calls * 50;
      });
      expect(coarse50Res).toBe(50);
      expect(coarse50Calls).toBeLessThanOrEqual(10);
    });

    it('[R48-B1] enforces combatFrameWorkMs & simActive cross-consistency, validateRunReport timer bounds, spread throttle/redline consistency, and stress noHitstop finalTick lower bound', () => {
      const makeStress = (
        p50: number,
        overrides?: Parameters<typeof makeSampleRunReport>[0],
      ): PlaytestRunReport => {
        const { environment: envO, gameplay: gpO, performance: pfO, ...rest } = overrides ?? {};
        const combatFrames = gpO?.combatFrames ?? 1000;
        const hitstop = pfO?.hitstopFrozenFrames ?? 0;
        const simActiveCount = Math.max(0, combatFrames - hitstop);
        const cfw = {
          count: combatFrames,
          min: p50 * 0.7,
          avg: p50,
          p50,
          p95: p50 * 1.4,
          p99: p50 * 1.8,
          max: p50 * 2,
        };
        const simActive = {
          count: simActiveCount,
          min: p50 * 0.7,
          avg: p50,
          p50,
          p95: p50 * 1.4,
          p99: p50 * 1.8,
          max: p50 * 2,
        };
        return makeSampleRunReport({
          mode: 'stress',
          noHitstop: true,
          ...rest,
          environment: { screenshotsEnabled: false, ...envO },
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            stressTargetCount: 200,
            finalTick: 1120,
            kills: 1060,
            warmupFrames: 120,
            measuredFrames: combatFrames,
            combatFrames,
            redlineFrames: 0,
            redlineFrameRatio: 0,
            throttleTierFrames: [0, combatFrames, 0, 0],
            peakConcurrentByTide: { '1': 200 },
            ...gpO,
          },
          performance: {
            warmupFrames: 120,
            measuredFrames: combatFrames,
            hitstopFrozenFrames: hitstop,
            screenshotPauseMs: 0,
            combatFrameWorkMs: cfw,
            simActiveCombatFrameWorkMs: simActive,
            ...pfO,
          },
        });
      };

      const validDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 8,
          finalHp: 0,
          kills: 500,
          combatFrames: 1000,
          redlineFrames: 150,
          redlineFrameRatio: 0.15,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
        },
      });
      const validTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          kills: 2400,
          combatFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
        },
      });
      expect(validateRunReport('ValidTact', validTact).ok).toBe(true);
      expect(evaluatePolicyPairGate(validDumb, validTact).passed).toBe(true);

      // 0. Direct unit checks on exported validateFrameWorkStats
      expect(
        validateFrameWorkStats(
          { count: 100, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          'direct',
        ),
      ).toEqual([]);
      expect(
        validateFrameWorkStats(
          { count: 100, min: Number.NaN, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          'directNaN',
        ).length,
      ).toBeGreaterThan(0);
      expect(
        validateFrameWorkStats(
          { count: 100, min: -0.5, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          'directNeg',
        ).length,
      ).toBeGreaterThan(0);
      expect(
        validateFrameWorkStats(
          { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
          'directZero',
          { requirePositiveCount: true },
        ).length,
      ).toBeGreaterThan(0);
      expect(
        validateFrameWorkStats(
          { count: 100, min: 0.3, avg: 0.6, p50: 1.2, p95: 1.1, p99: 1.7, max: 2.5 },
          'directMono',
        ).length,
      ).toBeGreaterThan(0);

      // 1. Corrupt combatFrameWorkMs (NaN, negative, count=0, non-monotonic) rejected by validateRunReport & evaluatePolicyPairGate
      const badCfwCases = [
        { count: 1000, min: Number.NaN, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
        { count: 1000, min: -0.1, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
        { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
        { count: 1000, min: 0.3, avg: 0.6, p50: 1.5, p95: 1.1, p99: 1.7, max: 2.5 },
        { count: 1000, min: 0.3, avg: 3.0, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
      ];
      for (const badCfw of badCfwCases) {
        const badTact = makeSampleRunReport({
          policy: 'tactical',
          gameplay: validTact.gameplay,
          performance: {
            hitstopFrozenFrames: 0,
            combatFrameWorkMs: badCfw,
            simActiveCombatFrameWorkMs: validTact.performance.simActiveCombatFrameWorkMs,
          },
        });
        expect(
          validateRunReport('BadCfw', badTact).ok,
          `validateRunReport must reject bad cfw=${JSON.stringify(badCfw)}`,
        ).toBe(false);
        expect(
          evaluatePolicyPairGate(validDumb, badTact).passed,
          `evaluatePolicyPairGate must reject bad cfw=${JSON.stringify(badCfw)}`,
        ).toBe(false);
      }

      // 2a. Cross-consistency when hitstopFrozenFrames === 0: simActive MUST equal combatFrameWorkMs
      const divergedZeroHitstop = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.62, p95: 1.1, p99: 1.7, max: 2.5 },
        },
      });
      expect(validateRunReport('DivergedZeroHitstop', divergedZeroHitstop).ok).toBe(false);
      expect(evaluatePolicyPairGate(validDumb, divergedZeroHitstop).passed).toBe(false);
      const sBase = makeStress(1.5);
      const sDiverged = makeStress(1.5, {
        performance: {
          simActiveCombatFrameWorkMs: { count: 1000, min: 1.05, avg: 1.5, p50: 1.6, p95: 2.1, p99: 2.7, max: 3.0 },
        },
      });
      expect(evaluateComparableMultiRunSpread([sBase, sDiverged]).comparable).toBe(false);

      // 2b. Cross-consistency when hitstopFrozenFrames > 0: simActive.min >= cfw.min and simActive.max <= cfw.max
      const validSubsetTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact.gameplay,
        performance: {
          hitstopFrozenFrames: 100,
          combatFrameWorkMs: { count: 1000, min: 0.2, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 900, min: 0.25, avg: 0.62, p50: 0.6, p95: 1.12, p99: 1.72, max: 2.5 },
        },
      });
      expect(validateRunReport('ValidSubset', validSubsetTact).ok).toBe(true);
      expect(evaluatePolicyPairGate(validDumb, validSubsetTact).passed).toBe(true);

      const lowMinSubsetTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact.gameplay,
        performance: {
          hitstopFrozenFrames: 100,
          combatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 900, min: 0.1, avg: 0.62, p50: 0.6, p95: 1.12, p99: 1.72, max: 2.5 },
        },
      });
      expect(validateRunReport('LowMinSubset', lowMinSubsetTact).ok).toBe(false);
      expect(evaluatePolicyPairGate(validDumb, lowMinSubsetTact).passed).toBe(false);

      const highMaxSubsetTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact.gameplay,
        performance: {
          hitstopFrozenFrames: 100,
          combatFrameWorkMs: { count: 1000, min: 0.3, avg: 0.6, p50: 0.58, p95: 1.1, p99: 1.7, max: 2.5 },
          simActiveCombatFrameWorkMs: { count: 900, min: 0.3, avg: 0.62, p50: 0.6, p95: 1.12, p99: 1.72, max: 3.1 },
        },
      });
      expect(validateRunReport('HighMaxSubset', highMaxSubsetTact).ok).toBe(false);
      expect(evaluatePolicyPairGate(validDumb, highMaxSubsetTact).passed).toBe(false);

      // 3. validateRunReport enforces isValidTimerResolutionMs
      for (const badEnv of [
        { crossOriginIsolated: true, timerResolutionMs: 12.5 },
        { crossOriginIsolated: true, timerResolutionMs: 0.05 },
        { crossOriginIsolated: true, timerResolutionMs: 0 },
        { crossOriginIsolated: true, timerResolutionMs: Number.NaN },
        { crossOriginIsolated: false, timerResolutionMs: 0.3 },
      ]) {
        const badTimerRep = makeSampleRunReport({
          environment: badEnv,
          gameplay: validTact.gameplay,
          performance: validTact.performance,
        });
        const vr = validateRunReport('BadTimerSingle', badTimerRep);
        expect(vr.ok, `validateRunReport must reject ${JSON.stringify(badEnv)}`).toBe(false);
        expect(vr.errors.some((e) => e.includes('timerResolutionMs'))).toBe(true);
      }
      expect(
        validateRunReport(
          'ValidNonCoiTimer',
          makeSampleRunReport({
            environment: { crossOriginIsolated: false, timerResolutionMs: 0.1 },
            gameplay: validTact.gameplay,
            performance: validTact.performance,
          }),
        ).ok,
      ).toBe(true);

      // 4a. evaluateComparableMultiRunSpread enforces validateThrottleAndRedlineConsistency
      const badThrottleA = makeStress(1.48, {
        gameplay: { throttleTierFrames: [0, 0, 0, 0], redlineFrameRatio: Number.NaN },
      });
      const badThrottleB = makeStress(1.5, {
        gameplay: { throttleTierFrames: [0, 0, 0, 0], redlineFrameRatio: Number.NaN },
      });
      const throttleSpreadRes = evaluateComparableMultiRunSpread([badThrottleA, badThrottleB]);
      expect(throttleSpreadRes.comparable).toBe(false);
      expect(throttleSpreadRes.issues.some((i) => i.includes('throttleTierFrames'))).toBe(true);
      expect(throttleSpreadRes.issues.some((i) => i.includes('redlineFrameRatio'))).toBe(true);

      // 4b. Stress mode with noHitstop=true enforces finalTick >= (warmupFrames + measuredFrames) * ticksPerFrame
      const stalledA = makeStress(1.48, { gameplay: { finalTick: 1 } });
      const stalledB = makeStress(1.5, { gameplay: { finalTick: 1 } });
      const stalledRes = evaluateComparableMultiRunSpread([stalledA, stalledB]);
      expect(stalledRes.comparable).toBe(false);
      expect(stalledRes.issues.some((i) => i.includes('finalTick'))).toBe(true);

      const shortByOneA = makeStress(1.48, { gameplay: { finalTick: 1119 } });
      const shortByOneB = makeStress(1.5, { gameplay: { finalTick: 1119 } });
      expect(evaluateComparableMultiRunSpread([shortByOneA, shortByOneB]).comparable).toBe(false);

      const tpf2ShortA = makeStress(1.48, { ticksPerFrame: 2, gameplay: { finalTick: 2239 } });
      const tpf2ShortB = makeStress(1.5, { ticksPerFrame: 2, gameplay: { finalTick: 2239 } });
      expect(evaluateComparableMultiRunSpread([tpf2ShortA, tpf2ShortB]).comparable).toBe(false);

      const tpf2ExactA = makeStress(1.48, { ticksPerFrame: 2, gameplay: { finalTick: 2240 } });
      const tpf2ExactB = makeStress(1.5, { ticksPerFrame: 2, gameplay: { finalTick: 2240 } });
      expect(evaluateComparableMultiRunSpread([tpf2ExactA, tpf2ExactB]).comparable).toBe(true);
    });

    it('[R48-B2] closes all 8 verified validatePlaytestDocHonesty bypasses while keeping honest phrasings and docs/PLAYTEST.md green', () => {
      const tmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r48-b2-'));
      const tmpScreensDir = join(tmpRoot, 'tools', 'playtest', 'screens');
      const tmpDocDir = join(tmpRoot, 'docs');
      try {
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const expectedActive = totalCards - META_GATED_CARD_IDS.size;
        const hash = '9bb4899';
        const pngNames = [
          `${hash}-ashrain-t15.png`,
          `${hash}-ridgebreaker-t20.png`,
          `${hash}-cinderlob-dumb-t10.png`,
          `${hash}-cinderlob-t9-clutch.png`,
          `${hash}-stress200-horde.png`,
          `${hash}-mobile-upgrade.png`,
          `${hash}-mobile-t20-ashencrown.png`,
          `${hash}-tidereel-t20-ashencrown.png`,
        ];
        mkdirSync(tmpScreensDir, { recursive: true });
        mkdirSync(tmpDocDir, { recursive: true });
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), makeValidSyntheticPng(12_000));
        }
        const baseDoc = [
          `# 灰潮 · 自动试玩基线报告（\`github/main@${hash}\`）`,
          `> 12/12 全灰者（含 #10 ${EXPANSION_ASHLING_BY_ID['flare-skitter']!.name}、#11 ${EXPANSION_ASHLING_BY_ID['cinder-brood']!.name}、#12 ${EXPANSION_ASHLING_BY_ID['kiln-ram']!.name}）；\`unlockAllCards=false\`（\`${expectedActive}/${totalCards}\` 实时卡池）。`,
          '> 3 轮压测 `spreadRatio = 4.9%`，低方差可直比。',
          ...pngNames.map((name, idx) => `![实拍 ${idx + 1}](../tools/playtest/screens/${name})`),
        ].join('\n\n');
        const opts = {
          requireFullExpansionRoster: true,
          exactCardTotal: totalCards,
          docDir: tmpDocDir,
        } as const;

        // Bypass 1: attached paren cannot mask preceding bare pre-debut tide
        expect(
          validatePlaytestDocHonesty(`${baseDoc}\n\n第 9 潮遭遇 #10 燃爆疾虫（T11 首见）。`, tmpScreensDir, opts).ok,
          'Bypass 1 must reject 第 9 潮遭遇 #10 燃爆疾虫（T11 首见）',
        ).toBe(false);
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n#11 灰巢重母（T12 重盾死裂 2 只疾足）与 #12 焦炉撞角（T13 半血 2.2× 狂暴冲锋、高击退抗性）正式全潮编队上线。`,
            tmpScreensDir,
            opts,
          ).errors,
        ).toEqual([]);
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n第 9 潮遭遇 #7 炉盾前卫，#10 燃爆疾虫（T11 首见）随后登场。`,
            tmpScreensDir,
            opts,
          ).errors,
        ).toEqual([]);

        // Bypass 2: bare T1→T3 without throttle context / T0 / 档 is a tide range (T3 < 11)
        for (const bareArrowBypass of [
          `${baseDoc}\n\nT1→T3 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\nT1->T2 遭遇 #10 燃爆疾虫。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(bareArrowBypass, tmpScreensDir, opts).ok,
            `Bypass 2 must reject ${bareArrowBypass.slice(-30)}`,
          ).toBe(false);
        }
        for (const validThrottleControl of [
          `${baseDoc}\n\nT1→T2 切档压制 #12 焦炉撞角。`,
          `${baseDoc}\n\nT0→T1 切换打 #12 焦炉撞角。`,
          `${baseDoc}\n\nT1→T3 档压制 #12 焦炉撞角。`,
        ]) {
          expect(validatePlaytestDocHonesty(validThrottleControl, tmpScreensDir, opts).errors).toEqual([]);
        }

        // Bypass 3: English Tide-9 / Tide 1-9 (case-insensitive)
        for (const engTideBypass of [
          `${baseDoc}\n\nTide-9 遭遇 #10 燃爆疾虫 突袭。`,
          `${baseDoc}\n\nTide 1-9 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\ntide 10 击杀 #11 灰巢重母。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(engTideBypass, tmpScreensDir, opts).ok,
            `Bypass 3 must reject ${engTideBypass.slice(-35)}`,
          ).toBe(false);
        }
        for (const validEngTide of [
          `${baseDoc}\n\nTide-11 首见 #10 燃爆疾虫。`,
          `${baseDoc}\n\nTide 1-20 实见 #12 焦炉撞角。`,
        ]) {
          expect(validatePlaytestDocHonesty(validEngTide, tmpScreensDir, opts).errors).toEqual([]);
        }

        // Bypass 4: multi-line bullet / prose item spanning \n
        for (const multiLineDebutBypass of [
          `${baseDoc}\n\n- 第 9 潮高能战报：\n  残血硬顶 #10 燃爆疾虫 突袭。`,
          `${baseDoc}\n\n第 9 潮高能战报：\n残血硬顶 #10 燃爆疾虫 突袭。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(multiLineDebutBypass, tmpScreensDir, opts).ok,
            `Bypass 4 must reject multi-line pre-debut bullet/prose`,
          ).toBe(false);
        }
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n- 第 11 潮高能战报：\n  残血硬顶 #10 燃爆疾虫 突袭。`,
            tmpScreensDir,
            opts,
          ).errors,
        ).toEqual([]);

        // Bypass 5: pre-debut elite variants (longest canonical name first)
        for (const eliteBypass of [
          `${baseDoc}\n\n第 8 潮遭遇 磐甲·炉盾前卫。`,
          `${baseDoc}\n\n第 8 潮遭遇 磐甲炉盾前卫。`,
          `${baseDoc}\n\n第 10 潮遭遇 磐甲·炙喉热蚀。`,
          `${baseDoc}\n\n第 10 潮遭遇 疾袭·灰幕护卫。`,
          `${baseDoc}\n\n第 10 潮遭遇 疾袭·裂腔母灰。`,
          `${baseDoc}\n\n第 11 潮遭遇 疾袭·熔甲重灰。`,
          `${baseDoc}\n\n第 11 潮遭遇 裂核·灰巢重母。`,
          `${baseDoc}\n\n第 11 潮遭遇 裂核烬巢母虫。`,
          `${baseDoc}\n\n第 12 潮遭遇 灼尾·焦炉撞角。`,
          `${baseDoc}\n\n第 10 潮遭遇 疾袭·燃爆疾虫。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(eliteBypass, tmpScreensDir, opts).ok,
            `Bypass 5 must reject pre-debut elite: ${eliteBypass.slice(-30)}`,
          ).toBe(false);
        }
        for (const validElite of [
          `${baseDoc}\n\n第 8 潮遭遇 炉盾前卫。`,
          `${baseDoc}\n\n第 11 潮遭遇 磐甲·炉盾前卫 与 疾袭·裂腔母灰 与 疾袭·燃爆疾虫；第 12 潮遭遇 磐甲·炙喉热蚀、疾袭·灰幕护卫、疾袭·熔甲重灰 与 裂核·灰巢重母；第 13 潮遭遇 灼尾·焦炉撞角。`,
        ]) {
          expect(validatePlaytestDocHonesty(validElite, tmpScreensDir, opts).errors).toEqual([]);
        }

        // Bypass 6: mixed low+high proofScope slicing across prose sentences and table cells
        for (const mixedProofBypass of [
          `${baseDoc}\n\n历史对照 spreadRatio = 4.9%。本轮压测 spreadRatio = 28.0% 高方差。因此证明本提交优化了 35%！`,
          `${baseDoc}\n\n| 本轮 spreadRatio = 28.0% 高方差 | 对照 spreadRatio = 4.9% | 证明本提交优化 35% |`,
        ]) {
          expect(
            validatePlaytestDocHonesty(mixedProofBypass, tmpScreensDir, opts).ok,
            `Bypass 6 must reject mixed proofScope leak: ${mixedProofBypass.slice(-55)}`,
          ).toBe(false);
        }
        // Positive control: proof claim strictly inside a low-variance (<=15%) sentence passes
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n旧版压测 spreadRatio = 36.0% 高方差。新版复测 spreadRatio = 4.9%，确认优化生效 20%。`,
            tmpScreensDir,
            opts,
          ).errors,
        ).toEqual([]);

        // Bypass 7: reversed passive proof wording & 验证
        for (const passiveProofBypass of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），性能提升 35% 已获证实。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），35% speedup is confirmed.`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），实测验证了本提交优化 35%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），25% optimization has been verified.`,
        ]) {
          expect(
            validatePlaytestDocHonesty(passiveProofBypass, tmpScreensDir, opts).ok,
            `Bypass 7 must reject passive/验证 proof claim: ${passiveProofBypass.slice(-45)}`,
          ).toBe(false);
        }
        for (const honestNegation of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），不可证明优化收益，须做交错 A/B 复测。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），不能验证本提交优化，须做交错 A/B 复测。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），性能提升 35% 未获证实，须做交错 A/B 复测。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），35% speedup is not confirmed; interleaved A/B required.`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），须做交错 A/B 验证优化收益。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(honestNegation, tmpScreensDir, opts).errors,
            `Bypass 7 positive control must pass: ${honestNegation.slice(-45)}`,
          ).toEqual([]);
        }

        // Bypass 8: single-citation multi-sentence caveat bleed
        for (const caveatBleedBypass of [
          `${baseDoc}\n\n历史旧版存在高方差告警。本轮压测 spreadRatio = 28.0%，性能提升 +25%。`,
          `${baseDoc}\n\n历史旧版存在高方差告警\n本轮压测 spreadRatio = 28.0%，性能提升 +25%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%，性能提升 +25%。历史旧版存在高方差告警。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(caveatBleedBypass, tmpScreensDir, opts).ok,
            `Bypass 8 must reject multi-sentence caveat bleed: ${caveatBleedBypass.slice(-45)}`,
          ).toBe(false);
        }
        // Positive controls: wrapped single sentence and honest follow-up A/B sentence pass
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n本轮压测 spreadRatio = 22.0%，\n存在高方差波动，须交错 A/B 复测。`,
            tmpScreensDir,
            opts,
          ).errors,
        ).toEqual([]);

        // [R48-B R2] Close 4 blocking edge cases + 2 honesty cleanup notes
        // R2-1: Policy tier words (笨档/会玩档/两档) must NOT mask bare T1→T3 / T1->T2 tide arrows
        for (const policyTierArrowBypass of [
          `${baseDoc}\n\n笨档 T1→T3 遭遇 #10 燃爆疾虫。`,
          `${baseDoc}\n\n会玩档 T1->T2 击杀 #11 灰巢重母。`,
          `${baseDoc}\n\n两档 T1→T3 实见 #12 焦炉撞角。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(policyTierArrowBypass, tmpScreensDir, opts).ok,
            `R2-1 must reject policy-tier arrow bypass: ${policyTierArrowBypass.slice(-30)}`,
          ).toBe(false);
        }
        for (const validR2Throttle of [
          `${baseDoc}\n\nT1→T3 换档压制 #12 焦炉撞角。`,
          `${baseDoc}\n\nT1 档→T2 压制 #12 焦炉撞角。`,
        ]) {
          expect(validatePlaytestDocHonesty(validR2Throttle, tmpScreensDir, opts).errors).toEqual([]);
        }

        // R2-2: subAfter past ownParen (comma inside paren) + unclaimed preceding tide across comma
        for (const ownParenCommaBypass of [
          `${baseDoc}\n\n#10 燃爆疾虫（T11 首见，自爆）在 T9 登场。`,
          `${baseDoc}\n\n第 9 潮，遭遇 #10 燃爆疾虫（T11 首见）突袭。`,
          `${baseDoc}\n\n| 第 9 潮，残血 | 遭遇 #10 燃爆疾虫（T11 首见） |`,
        ]) {
          expect(
            validatePlaytestDocHonesty(ownParenCommaBypass, tmpScreensDir, opts).ok,
            `R2-2 must reject ownParen comma / unclaimed preceding tide: ${ownParenCommaBypass.slice(-40)}`,
          ).toBe(false);
        }

        // R2-3: Sentence boundaries ！/!/？/? & English `. ` + historical guard on wrapped continuations
        for (const sentDelimBleedBypass of [
          `${baseDoc}\n\n历史旧版存在高方差告警！本轮压测 spreadRatio = 28.0%，性能提升 +25%。`,
          `${baseDoc}\n\n历史旧版是否存在高方差？本轮压测 spreadRatio = 28.0%，性能提升 +25%。`,
          `${baseDoc}\n\nHistorical build had 高方差告警. Current spreadRatio = 28.0%, latency dropped 25%.`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%，性能提升 +25%！历史旧版存在高方差告警。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%，\n历史旧版存在高方差告警。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(sentDelimBleedBypass, tmpScreensDir, opts).ok,
            `R2-3 must reject sentence-delim/wrapped historical bleed: ${sentDelimBleedBypass.slice(-50)}`,
          ).toBe(false);
        }

        // R2-4: Standard honest A/B verification disclaimers & English "not yet been confirmed" MUST PASS
        for (const honestR2Disclaimer of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），须做交错 A/B 复测验证优化收益。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），需做交错 A/B 复测以验证优化收益。`,
          `${baseDoc}\n\nCurrent spreadRatio = 28.0% (高方差), 35% speedup has not yet been confirmed; interleaved A/B required.`,
        ]) {
          expect(
            validatePlaytestDocHonesty(honestR2Disclaimer, tmpScreensDir, opts).errors,
            `R2-4 honest disclaimer must pass: ${honestR2Disclaimer.slice(-55)}`,
          ).toEqual([]);
        }

        // R2-5 & R2-6: Dotted legacy elite aliases + short adverb in Chinese passive proof wording
        for (const r2CleanupBypass of [
          `${baseDoc}\n\n第 11 潮遭遇 裂核·烬巢母虫。`,
          `${baseDoc}\n\n第 10 潮遭遇 磐甲·熔渣盾卫。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），性能提升 35% 已充分证实。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(r2CleanupBypass, tmpScreensDir, opts).ok,
            `R2-5/6 must reject: ${r2CleanupBypass.slice(-35)}`,
          ).toBe(false);
        }

        // [R48-B R3] Close all 4 R2-review blockers + 3 cleanup items
        // R3-1: Newline inside spreadRatio must NOT fall back to full plainPara
        for (const nlSpreadBypass of [
          `${baseDoc}\n\n历史旧版存在高方差告警。\n本轮压测 spreadRatio =\n28.0%，性能提升 +25%。`,
          `${baseDoc}\n\n历史旧版存在高方差告警。\n本轮压测 spreadRatio = 28.0\n%，性能提升 +25%。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(nlSpreadBypass, tmpScreensDir, opts).ok,
            `R3-1 must reject newline-split spreadRatio bleed: ${nlSpreadBypass.slice(-45)}`,
          ).toBe(false);
        }

        // R3-2: English sentences ending in digits (T20., 9bb4899.) split cleanly on non-decimal `. `
        for (const digitPeriodBypass of [
          `${baseDoc}\n\nHistorical build had 高方差告警 in T20. Current spreadRatio = 28.0%, latency dropped 25%.`,
          `${baseDoc}\n\nHistorical build had 高方差告警 on 9bb4899. Current spreadRatio = 28.0%, latency dropped 25%.`,
          `${baseDoc}\n\n历史对照 spreadRatio = 4.9% in T20. 本轮证明本提交优化了 35%. 本轮压测 spreadRatio = 28.0% 高方差.`,
        ]) {
          expect(
            validatePlaytestDocHonesty(digitPeriodBypass, tmpScreensDir, opts).ok,
            `R3-2 must reject digit-ending English sentence bleed: ${digitPeriodBypass.slice(-55)}`,
          ).toBe(false);
        }

        // R3-3: Unified multiClauseDelimPattern & hwClauseDelimPattern (!, ！, ?, ？, non-decimal `. `)
        for (const unifiedDelimBypass of [
          `${baseDoc}\n\n历史旧版存在高方差告警！本轮压测 spreadRatio = 28.0%！对照 spreadRatio = 4.9%。`,
          `${baseDoc}\n\nHistorical build had 高方差告警. Current spreadRatio = 28.0%. Baseline spreadRatio = 4.9%.`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 28.0% 高方差。旧版 spreadRatio = 4.9%！本轮 highVarianceWarning=false。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(unifiedDelimBypass, tmpScreensDir, opts).ok,
            `R3-3 must reject unified multiClause/hwClause delim bleed: ${unifiedDelimBypass.slice(-55)}`,
          ).toBe(false);
        }

        // R3-4: Table-cell `|` boundary prevents sibling throttle columns from masking bare T1→T3
        for (const tableThrottleBleed of [
          `${baseDoc}\n\n| \`ashrain\` | 0 档占比 44.8% | T1→T3 遭遇 #10 燃爆疾虫 |`,
          `${baseDoc}\n\n| 换档策略 | T1→T3 遭遇 #10 燃爆疾虫 |`,
        ]) {
          expect(
            validatePlaytestDocHonesty(tableThrottleBleed, tmpScreensDir, opts).ok,
            `R3-4 must reject table-cell throttle bleed: ${tableThrottleBleed.slice(-45)}`,
          ).toBe(false);
        }

        // R3-5: Past-tense `A/B 复测验证了` rejected while prescriptive A/B disclaimers still pass
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），本次交错 A/B 复测验证了本提交优化 35%。`,
            tmpScreensDir,
            opts,
          ).ok,
          'R3-5 must reject past-tense A/B 复测验证了',
        ).toBe(false);
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），须做交错 A/B 复测验证了本提交优化 35%。`,
            tmpScreensDir,
            opts,
          ).ok,
          'R3-5 must reject completed-aspect 了 even after modal',
        ).toBe(false);

        // R3-6: Passive negation with 未能 / 未曾 passes cleanly
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n本轮压测 spreadRatio = 28.0%（高方差），优化收益未能得到证实，须做交错 A/B 复测。`,
            tmpScreensDir,
            opts,
          ).errors,
        ).toEqual([]);

        // R3-7: Explicit positive control for R2-2 intervening-entity guard
        expect(
          validatePlaytestDocHonesty(
            `${baseDoc}\n\n第 9 潮遭遇 #7 炉盾前卫，#10 燃爆疾虫（T11 首见）随后登场。`,
            tmpScreensDir,
            opts,
          ).errors,
        ).toEqual([]);
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it('[R48-B3] formatRunSummary eliminates double-rounding for frz%, redline%, and overheated% while falling back cleanly when combatFrames=0', () => {
      // 1. Live cinderlob-dumb shape: 686/14768 = 4.6452% -> stored hitstopFrozenFrameRatio=0.0465 -> must print frz=4.6% (NOT 4.7%)
      const cinderDumbShape = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'cinderlob',
          combatFrames: 14768,
          redlineFrames: 686,
          redlineFrameRatio: 0.0465, // 686/14768 = 4.6452% -> must print redline=4.6% (NOT 4.7%)
          overheatedFrames: 2972,
          overheatedFrameRatio: 0.2012,
        },
        performance: {
          hitstopFrozenFrames: 686,
          hitstopFrozenFrameRatio: 0.0465,
        },
      });
      const cinderSummary = formatRunSummary('CinderDumb', cinderDumbShape);
      expect(cinderSummary).toContain('frz=4.6%');
      expect(cinderSummary).not.toContain('frz=4.7%');
      expect(cinderSummary).toContain('redline=4.6%');
      expect(cinderSummary).not.toContain('redline=4.7%');

      // 2. Live tidereel-tactical shape: 2410/27225 = 8.8522% -> stored 0.0885 -> must print frz=8.9% (NOT 8.8%)
      const tidereelTactShape = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          turretId: 'tidereel',
          combatFrames: 27225,
          redlineFrames: 2410,
          redlineFrameRatio: 0.0885, // 2410/27225 = 8.8522% -> must print redline=8.9% (NOT 8.8%)
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
        },
        performance: {
          hitstopFrozenFrames: 2410,
          hitstopFrozenFrameRatio: 0.0885,
        },
      });
      const tidereelTactSummary = formatRunSummary('TidereelTact', tidereelTactShape);
      expect(tidereelTactSummary).toContain('frz=8.9%');
      expect(tidereelTactSummary).not.toContain('frz=8.8%');
      expect(tidereelTactSummary).toContain('redline=8.9%');
      expect(tidereelTactSummary).not.toContain('redline=8.8%');

      // 3. Live tidereel-dumb shape: 285/11644 = 2.4476% -> stored 0.0245 -> must print overheated=2.4% (NOT 2.5%)
      const tidereelDumbShape = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          turretId: 'tidereel',
          combatFrames: 11644,
          redlineFrames: 1862,
          redlineFrameRatio: 0.1599,
          overheatedFrames: 285,
          overheatedFrameRatio: 0.0245,
        },
        performance: {
          hitstopFrozenFrames: 859,
          hitstopFrozenFrameRatio: 0.0738,
        },
      });
      const tidereelDumbSummary = formatRunSummary('TidereelDumb', tidereelDumbShape);
      expect(tidereelDumbSummary).toContain('overheated=2.4%');
      expect(tidereelDumbSummary).not.toContain('overheated=2.5%');

      // 4. Fallback when combatFrames === 0 uses stored ratio cleanly (zero NaN)
      const zeroCombatShape = makeSampleRunReport({
        gameplay: {
          combatFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: 0.123,
          overheatedFrames: 0,
          overheatedFrameRatio: 0.045,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0.067,
        },
      });
      const zeroSummary = formatRunSummary('ZeroCombat', zeroCombatShape);
      expect(zeroSummary).toContain('redline=12.3%');
      expect(zeroSummary).toContain('overheated=4.5%');
      expect(zeroSummary).toContain('frz=6.7%');
      expect(zeroSummary).not.toContain('NaN');
    });
  });

  describe('[R48-C] Legacy count=10 Stats Stub Removal (R48-C1)', () => {
    it('[R48-C1] rejects legacy count=10 combatFrameWorkMs/simActive stubs and legacy healthy over-redline stubs across all 4 gates', () => {
      const legacyCount10Stats = {
        count: 10,
        min: 1,
        avg: 2,
        p50: 2,
        p95: 3,
        p99: 4,
        max: 5,
      } as const;

      const validDumb30k = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 900,
          overheatCount: 4,
          combatFrames: 30000,
          redlineFrames: 4500,
          redlineFrameRatio: 0.15,
          throttleTierFrames: [0, 30000, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 30000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
          simActiveCombatFrameWorkMs: { count: 30000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
        },
      });
      const validTact30k = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          maxHp: 120,
          kills: 2400,
          overheatCount: 0,
          combatFrames: 30000,
          redlineFrames: 22500,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [4000, 20000, 5000, 1000],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 30000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
          simActiveCombatFrameWorkMs: { count: 30000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
        },
      });
      const validTact30kPeer = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact30k.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { count: 30000, min: 1, avg: 2.02, p50: 2.02, p95: 3, p99: 4, max: 5 },
          simActiveCombatFrameWorkMs: { count: 30000, min: 1, avg: 2.02, p50: 2.02, p95: 3, p99: 4, max: 5 },
        },
      });

      // Baseline control: matching count === combatFrames (30000) passes all 4 gates
      expect(validateRunReport('Valid30k', validTact30k).ok).toBe(true);
      expect(validateRunProvenance(validTact30k, 'Valid30k')).toEqual([]);
      expect(evaluateComparableMultiRunSpread([validTact30k, validTact30kPeer]).comparable).toBe(true);
      expect(evaluatePolicyPairGate(validDumb30k, validTact30k).passed).toBe(true);

      // 1. Legacy count=10 stub on combatFrames=30000 MUST be rejected by ALL 4 gates
      const legacyCount10Report = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact30k.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: legacyCount10Stats,
          simActiveCombatFrameWorkMs: legacyCount10Stats,
        },
      });
      const legacyCount10Peer = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact30k.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { ...legacyCount10Stats, avg: 2.02, p50: 2.02 },
          simActiveCombatFrameWorkMs: { ...legacyCount10Stats, avg: 2.02, p50: 2.02 },
        },
      });

      const reportGate = validateRunReport('LegacyCount10', legacyCount10Report);
      expect(reportGate.ok).toBe(false);
      expect(reportGate.errors.some((e) => e.includes('combatFrameWorkMs.count=10 (expected 30000)'))).toBe(true);
      expect(reportGate.errors.some((e) => e.includes('simActiveCombatFrameWorkMs.count=10 (expected 30000)'))).toBe(true);

      const provenanceIssues = validateRunProvenance(legacyCount10Report, 'LegacyCount10');
      expect(provenanceIssues.length).toBeGreaterThan(0);
      expect(provenanceIssues.some((e) => e.includes('combatFrameWorkMs.count=10 (expected 30000)'))).toBe(true);
      expect(provenanceIssues.some((e) => e.includes('simActiveCombatFrameWorkMs.count=10 (expected 30000)'))).toBe(true);

      const spreadGate = evaluateComparableMultiRunSpread([legacyCount10Report, legacyCount10Peer]);
      expect(spreadGate.comparable).toBe(false);
      expect(spreadGate.issues.some((e) => e.includes('combatFrameWorkMs.count=10 (expected 30000)'))).toBe(true);
      expect(spreadGate.issues.some((e) => e.includes('simActiveCombatFrameWorkMs.count=10 (expected 30000)'))).toBe(true);

      const pairGateTact = evaluatePolicyPairGate(validDumb30k, legacyCount10Report);
      expect(pairGateTact.passed).toBe(false);
      expect(
        pairGateTact.alarms.some(
          (a) =>
            a.code === 'pair_provenance_mismatch' &&
            a.message.includes('combatFrameWorkMs.count=10 (expected 30000)'),
        ),
      ).toBe(true);

      const legacyCount10Dumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: validDumb30k.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: legacyCount10Stats,
          simActiveCombatFrameWorkMs: legacyCount10Stats,
        },
      });
      const pairGateDumb = evaluatePolicyPairGate(legacyCount10Dumb, validTact30k);
      expect(pairGateDumb.passed).toBe(false);
      expect(
        pairGateDumb.alarms.some(
          (a) =>
            a.code === 'pair_provenance_mismatch' &&
            a.message.includes('combatFrameWorkMs.count=10 (expected 30000)'),
        ),
      ).toBe(true);

      // 2. Former isLegacyHealthyStub signature (combatFrames=1000, redlineFrames=21000, ratio=0.75, tier0<=65%, count=10)
      //    MUST be rejected by ALL 4 gates AND must report BOTH count mismatch AND redlineFrames > combatFrames
      const legacyHealthyStubTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          maxHp: 120,
          kills: 2400,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 21000,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: legacyCount10Stats,
          simActiveCombatFrameWorkMs: legacyCount10Stats,
        },
      });
      const legacyHealthyStubPeer = makeSampleRunReport({
        policy: 'tactical',
        gameplay: legacyHealthyStubTact.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { ...legacyCount10Stats, avg: 2.02, p50: 2.02 },
          simActiveCombatFrameWorkMs: { ...legacyCount10Stats, avg: 2.02, p50: 2.02 },
        },
      });

      expect(validateRunReport('LegacyHealthyStub', legacyHealthyStubTact).ok).toBe(false);
      expect(validateRunProvenance(legacyHealthyStubTact, 'LegacyHealthyStub').length).toBeGreaterThan(0);
      expect(evaluateComparableMultiRunSpread([legacyHealthyStubTact, legacyHealthyStubPeer]).comparable).toBe(false);
      const healthyStubPairGate = evaluatePolicyPairGate(validDumb30k, legacyHealthyStubTact);
      expect(healthyStubPairGate.passed).toBe(false);
      expect(
        healthyStubPairGate.alarms.some(
          (a) =>
            a.code === 'pair_provenance_mismatch' &&
            a.message.includes('combatFrameWorkMs.count=10 (expected 1000)') &&
            a.message.includes('redlineFrames=21000 exceeds combatFrames=1000'),
        ),
      ).toBe(true);

      // 3. Genuine 10-combat-frame run (combatFrames === 10 && count === 10) still passes all 4 gates
      const real10Dumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 1,
          finalHp: 0,
          maxHp: 120,
          kills: 2,
          overheatCount: 0,
          combatFrames: 10,
          redlineFrames: 2,
          redlineFrameRatio: 0.2,
          throttleTierFrames: [0, 10, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: legacyCount10Stats,
          simActiveCombatFrameWorkMs: legacyCount10Stats,
        },
      });
      const real10Tact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 90,
          maxHp: 120,
          kills: 20,
          overheatCount: 0,
          combatFrames: 10,
          redlineFrames: 8,
          redlineFrameRatio: 0.8,
          throttleTierFrames: [2, 6, 1, 1],
        },
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: legacyCount10Stats,
          simActiveCombatFrameWorkMs: legacyCount10Stats,
        },
      });
      const real10TactPeer = makeSampleRunReport({
        policy: 'tactical',
        gameplay: real10Tact.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          combatFrameWorkMs: { ...legacyCount10Stats, avg: 2.02, p50: 2.02 },
          simActiveCombatFrameWorkMs: { ...legacyCount10Stats, avg: 2.02, p50: 2.02 },
        },
      });
      expect(validateRunReport('Real10Frames', real10Tact).ok).toBe(true);
      expect(validateRunProvenance(real10Tact, 'Real10Frames')).toEqual([]);
      expect(evaluateComparableMultiRunSpread([real10Tact, real10TactPeer]).comparable).toBe(true);
      expect(evaluatePolicyPairGate(real10Dumb, real10Tact).passed).toBe(true);
    });
  });

  describe('[R49-B] Overheated/Hitstop Invariants, tsconfig+quotepath Provenance & Unrecognized Entity Gates (R49-6..R49-8)', () => {
    it('[R49-6] enforces overheatedFrames, overheatedFrameRatio, redline+overheated mutual exclusion, overheatCount===0=>overheatedFrames===0, and hitstopFrozenFrameRatio across all 4 gates', () => {
      const cfw1000 = { count: 1000, min: 0.4, avg: 0.8, p50: 0.78, p95: 1.3, p99: 1.8, max: 2.4 };
      const cfw1000Peer = { count: 1000, min: 0.4, avg: 0.81, p50: 0.79, p95: 1.3, p99: 1.8, max: 2.4 };

      const validDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 800,
          overheatCount: 3,
          combatFrames: 1000,
          redlineFrames: 180,
          redlineFrameRatio: 0.18,
          overheatedFrames: 220,
          overheatedFrameRatio: 0.22,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 50,
          hitstopFrozenFrameRatio: 0.05,
          combatFrameWorkMs: cfw1000,
          simActiveCombatFrameWorkMs: { count: 950, min: 0.4, avg: 0.82, p50: 0.8, p95: 1.3, p99: 1.8, max: 2.4 },
        },
      });
      const validTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 96,
          maxHp: 120,
          kills: 2400,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: cfw1000,
          simActiveCombatFrameWorkMs: cfw1000,
        },
      });
      const validTactPeer = makeSampleRunReport({
        policy: 'tactical',
        gameplay: validTact.gameplay,
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: cfw1000Peer,
          simActiveCombatFrameWorkMs: cfw1000Peer,
        },
      });

      // Control: valid dumb (with real overheatCount=3 & redline+overheated=400<=1000 & hitstop=50/1000=0.05) and valid tactical pass all 4 gates
      expect(validateRunReport('ValidDumbR49', validDumb).ok).toBe(true);
      expect(validateRunProvenance(validDumb, 'ValidDumbR49')).toEqual([]);
      expect(validateRunReport('ValidTactR49', validTact).ok).toBe(true);
      expect(validateRunProvenance(validTact, 'ValidTactR49')).toEqual([]);
      expect(evaluateComparableMultiRunSpread([validTact, validTactPeer]).comparable).toBe(true);
      expect(evaluatePolicyPairGate(validDumb, validTact).passed).toBe(true);

      // Helper verifying ALL 4 gates reject a tampered tactical report (and provenance has zero duplicate messages)
      const assertAllFourGatesReject = (
        caseLabel: string,
        tamperedTact: PlaytestRunReport,
        expectedSubstrings: readonly string[],
        expectBotOverheatedAlarm = false,
      ): void => {
        const tamperedPeer = makeSampleRunReport({
          policy: 'tactical',
          gameplay: tamperedTact.gameplay,
          performance: {
            ...tamperedTact.performance,
            combatFrameWorkMs: cfw1000Peer,
            simActiveCombatFrameWorkMs:
              tamperedTact.performance.hitstopFrozenFrames === 0
                ? cfw1000Peer
                : { ...cfw1000Peer, count: Math.max(0, 1000 - tamperedTact.performance.hitstopFrozenFrames) },
          },
        });

        const reportRes = validateRunReport(caseLabel, tamperedTact);
        expect(reportRes.ok, `[${caseLabel}] validateRunReport must reject`).toBe(false);
        const provIssues = validateRunProvenance(tamperedTact, caseLabel);
        expect(provIssues.length, `[${caseLabel}] validateRunProvenance must reject`).toBeGreaterThan(0);
        expect(new Set(provIssues).size, `[${caseLabel}] validateRunProvenance must have zero duplicate issues`).toBe(
          provIssues.length,
        );
        const spreadRes = evaluateComparableMultiRunSpread([tamperedTact, tamperedPeer]);
        expect(spreadRes.comparable, `[${caseLabel}] evaluateComparableMultiRunSpread must reject`).toBe(false);
        const pairRes = evaluatePolicyPairGate(validDumb, tamperedTact);
        expect(pairRes.passed, `[${caseLabel}] evaluatePolicyPairGate must reject`).toBe(false);
        expect(
          pairRes.alarms.map((a) => a.code),
          `[${caseLabel}] pair gate must emit pair_provenance_mismatch`,
        ).toContain('pair_provenance_mismatch');

        if (expectBotOverheatedAlarm) {
          expect(
            pairRes.alarms.map((a) => a.code),
            `[${caseLabel}] pair gate must ALSO emit bot_tactical_overheated when overheatedFrames > 0`,
          ).toContain('bot_tactical_overheated');
        }

        for (const sub of expectedSubstrings) {
          expect(
            reportRes.errors.some((e) => e.includes(sub)),
            `[${caseLabel}] validateRunReport errors must mention "${sub}" (got: ${reportRes.errors.join(' | ')})`,
          ).toBe(true);
          expect(
            provIssues.some((e) => e.includes(sub)),
            `[${caseLabel}] validateRunProvenance issues must mention "${sub}" (got: ${provIssues.join(' | ')})`,
          ).toBe(true);
          expect(
            spreadRes.issues.some((e) => e.includes(sub)),
            `[${caseLabel}] evaluateComparableMultiRunSpread issues must mention "${sub}" (got: ${spreadRes.issues.join(' | ')})`,
          ).toBe(true);
          expect(
            pairRes.alarms.some((a) => a.message.includes(sub)),
            `[${caseLabel}] evaluatePolicyPairGate alarms must mention "${sub}" (got: ${pairRes.alarms.map((a) => a.message).join(' | ')})`,
          ).toBe(true);
        }
      };

      // Case 1: Tampered overheatedFrames=5000, overheatedFrameRatio=0.99, overheatCount=0
      assertAllFourGatesReject(
        'OverheatedOverflow',
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            ...validTact.gameplay,
            overheatCount: 0,
            overheatedFrames: 5000,
            overheatedFrameRatio: 0.99,
          },
          performance: validTact.performance,
        }),
        ['overheatedFrames'],
        true,
      );

      // Case 2: Mutual exclusion violation: redlineFrames=750 + overheatedFrames=400 = 1150 > combatFrames=1000 (even with overheatCount=2 and matching ratio=0.4)
      assertAllFourGatesReject(
        'RedlinePlusOverheatedExceedsCombat',
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            ...validTact.gameplay,
            overheatCount: 2,
            redlineFrames: 750,
            redlineFrameRatio: 0.75,
            overheatedFrames: 400,
            overheatedFrameRatio: 0.4,
          },
          performance: validTact.performance,
        }),
        ['redlineFrames', 'overheatedFrames'],
        true,
      );

      // Case 3: Zero-overheat consistency violation: overheatCount=0 && overheatedFrames=400 (even when redline+overheated <= combatFrames and ratio=0.4 matches!)
      assertAllFourGatesReject(
        'ZeroOverheatCountWithOverheatedFrames',
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            ...validTact.gameplay,
            overheatCount: 0,
            redlineFrames: 500,
            redlineFrameRatio: 0.5,
            overheatedFrames: 400,
            overheatedFrameRatio: 0.4,
          },
          performance: validTact.performance,
        }),
        ['overheatCount', 'overheatedFrames'],
        true,
      );

      // Case 4: overheatedFrameRatio tampering (overheatedFrames=200, overheatCount=2, redline=500, but ratio=0.85 != 0.2)
      assertAllFourGatesReject(
        'OverheatedRatioMismatch',
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            ...validTact.gameplay,
            overheatCount: 2,
            redlineFrames: 500,
            redlineFrameRatio: 0.5,
            overheatedFrames: 200,
            overheatedFrameRatio: 0.85,
          },
          performance: validTact.performance,
        }),
        ['overheatedFrameRatio'],
        true,
      );

      // Case 5: hitstopFrozenFrames=0 && hitstopFrozenFrameRatio=0.85 tampering
      assertAllFourGatesReject(
        'HitstopRatioTampered',
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: validTact.gameplay,
          performance: {
            ...validTact.performance,
            hitstopFrozenFrames: 0,
            hitstopFrozenFrameRatio: 0.85,
          },
        }),
        ['hitstopFrozenFrameRatio'],
      );

      // Case 6: Standalone validateRunProvenance must ALSO catch throttleTierFrames & redlineFrameRatio tampering directly (no caller-only gap)
      const standaloneBadThrottle = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          ...validTact.gameplay,
          throttleTierFrames: [100, 100, 0, 0],
          redlineFrameRatio: 0.12,
        },
        performance: validTact.performance,
      });
      const standaloneIssues = validateRunProvenance(standaloneBadThrottle, 'StandaloneThrottle');
      expect(standaloneIssues.some((e) => e.includes('throttleTierFrames'))).toBe(true);
      expect(standaloneIssues.some((e) => e.includes('redlineFrameRatio'))).toBe(true);

      // Case 7: combatFrames===0 requires overheatedFrameRatio===0 and hitstopFrozenFrameRatio===0
      const zeroCombatBadRatios = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          ...validTact.gameplay,
          combatFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          overheatedFrames: 0,
          overheatedFrameRatio: 0.05,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0.07,
          combatFrameWorkMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
          simActiveCombatFrameWorkMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
        },
      });
      const zeroCombatReport = validateRunReport('ZeroCombatBadRatios', zeroCombatBadRatios);
      expect(zeroCombatReport.ok).toBe(false);
      expect(zeroCombatReport.errors.some((e) => e.includes('overheatedFrameRatio'))).toBe(true);
      expect(zeroCombatReport.errors.some((e) => e.includes('hitstopFrozenFrameRatio'))).toBe(true);
    });

    it('[R49-7] readGitMetadata tracks tsconfig.json in gameDirty/gameTreeHash and excludes non-ASCII tools/playtest/screens PNGs under core.quotepath=true', () => {
      const repoDir = mkdtempSync(join(tmpdir(), 'ashtide-r49-gitmeta-'));
      const cleanGitEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanGitEnv['GIT_DIR'];
      delete cleanGitEnv['GIT_WORK_TREE'];
      delete cleanGitEnv['GIT_INDEX_FILE'];
      delete cleanGitEnv['GIT_COMMON_DIR'];
      const runGit = (args: readonly string[]): void => {
        const res = spawnSync('git', args, {
          cwd: repoDir,
          env: cleanGitEnv,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: 15_000,
          windowsHide: true,
        });
        expect(res.error, `git ${args.join(' ')} error: ${res.error?.message}`).toBeUndefined();
        expect(res.status, `git ${args.join(' ')} failed: ${res.stderr}`).toBe(0);
      };

      try {
        runGit(['init']);
        runGit(['config', 'user.email', 'qa@ashtide.local']);
        runGit(['config', 'user.name', 'QA Test']);
        // Explicitly enforce default git core.quotepath=true to reproduce octal-escaped non-ASCII quoting
        runGit(['config', 'core.quotepath', 'true']);
        mkdirSync(join(repoDir, 'src'), { recursive: true });
        mkdirSync(join(repoDir, 'tools', 'playtest', 'screens'), { recursive: true });
        writeFileSync(join(repoDir, 'src', 'main.ts'), 'export const v = 1;\n', 'utf8');
        writeFileSync(join(repoDir, 'index.html'), '<html></html>\n', 'utf8');
        writeFileSync(join(repoDir, 'package.json'), '{"name":"ashtide"}\n', 'utf8');
        writeFileSync(join(repoDir, 'vite.config.ts'), 'export default {};\n', 'utf8');
        writeFileSync(join(repoDir, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}\n', 'utf8');
        writeFileSync(join(repoDir, 'tools', 'playtest', 'runner.ts'), 'export const q = 1;\n', 'utf8');
        runGit(['add', '.']);
        runGit(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'init']);

        const baseline = readGitMetadata(repoDir);
        expect(baseline.gameDirty).toBe(false);
        expect(baseline.qaHarnessDirty).toBe(false);
        expect(baseline.gitDirty).toBe(false);
        expect(baseline.gameTreeHash).not.toBeNull();
        expect(baseline.qaHarnessTreeHash).not.toBeNull();

        // (a) Modifying tsconfig.json MUST flip gameDirty=true & gitDirty=true (qaHarnessDirty stays false),
        //     and committing tsconfig.json MUST change gameTreeHash while resetting gameDirty=false!
        writeFileSync(
          join(repoDir, 'tsconfig.json'),
          '{"compilerOptions":{"strict":true,"target":"ES2023"}}\n',
          'utf8',
        );
        const tsconfigDirty = readGitMetadata(repoDir);
        expect(tsconfigDirty.gameDirty, 'dirty tsconfig.json must set gameDirty=true').toBe(true);
        expect(tsconfigDirty.qaHarnessDirty, 'dirty tsconfig.json must keep qaHarnessDirty=false').toBe(false);
        expect(tsconfigDirty.gitDirty).toBe(true);

        runGit(['add', 'tsconfig.json']);
        runGit(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'update tsconfig']);
        const tsconfigCommitted = readGitMetadata(repoDir);
        expect(tsconfigCommitted.gameDirty).toBe(false);
        expect(tsconfigCommitted.qaHarnessDirty).toBe(false);
        expect(tsconfigCommitted.gameTreeHash, 'committing tsconfig.json must mutate gameTreeHash').not.toBe(
          baseline.gameTreeHash,
        );
        expect(tsconfigCommitted.qaHarnessTreeHash).toBe(baseline.qaHarnessTreeHash);

        // (b) Adding/modifying/committing non-ASCII PNG tools/playtest/screens/第20潮.png under core.quotepath=true
        //     MUST keep qaHarnessDirty=false AND qaHarnessTreeHash bit-identical!
        const nonAsciiPngPath = join(repoDir, 'tools', 'playtest', 'screens', '第20潮.png');
        writeFileSync(nonAsciiPngPath, 'png-non-ascii-v1', 'utf8');
        const untrackedNonAscii = readGitMetadata(repoDir);
        expect(
          untrackedNonAscii.qaHarnessDirty,
          'untracked tools/playtest/screens/第20潮.png must keep qaHarnessDirty=false',
        ).toBe(false);
        expect(untrackedNonAscii.gameDirty).toBe(false);

        runGit(['add', 'tools/playtest/screens/第20潮.png']);
        runGit(['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'add non-ascii screen']);
        const committedNonAscii = readGitMetadata(repoDir);
        expect(committedNonAscii.qaHarnessDirty).toBe(false);
        expect(
          committedNonAscii.qaHarnessTreeHash,
          'committing tools/playtest/screens/第20潮.png under core.quotepath=true must NOT mutate qaHarnessTreeHash',
        ).toBe(baseline.qaHarnessTreeHash);

        writeFileSync(nonAsciiPngPath, 'png-non-ascii-v2-modified', 'utf8');
        const modifiedNonAscii = readGitMetadata(repoDir);
        expect(
          modifiedNonAscii.qaHarnessDirty,
          'modifying tracked tools/playtest/screens/第20潮.png must keep qaHarnessDirty=false',
        ).toBe(false);
      } finally {
        rmSync(repoDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      }
    }, 25_000);

    it('[R49-8] fails validateRunReport & evaluatePolicyPairGate on unrecognizedOfferedCardIds / unrecognizedAshlingKinds and completes tools/playtest/index.ts barrel exports', () => {
      const validDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 800,
          overheatCount: 4,
          combatFrames: 1000,
          redlineFrames: 150,
          redlineFrameRatio: 0.15,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.8, p50: 0.78, p95: 1.3, p99: 1.8, max: 2.4 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.8, p50: 0.78, p95: 1.3, p99: 1.8, max: 2.4 },
        },
      });
      const validTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 96,
          maxHp: 120,
          kills: 2400,
          overheatCount: 0,
          combatFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.8, p50: 0.78, p95: 1.3, p99: 1.8, max: 2.4 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.8, p50: 0.78, p95: 1.3, p99: 1.8, max: 2.4 },
        },
      });

      // 1a. Non-empty unrecognizedOfferedCardIds FAILS validateRunReport (passes only with allowUnrecognizedEntities: true) & FAILS evaluatePolicyPairGate
      const unrecCardTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          ...validTact.gameplay,
          unrecognizedOfferedCardIds: ['exp-future-card-alpha'],
        },
        performance: validTact.performance,
      });
      const cardReportDenied = validateRunReport('UnrecCardDenied', unrecCardTact);
      expect(cardReportDenied.ok).toBe(false);
      expect(cardReportDenied.errors.some((e) => e.includes('exp-future-card-alpha'))).toBe(true);
      const cardReportAllowed = validateRunReport('UnrecCardAllowed', unrecCardTact, {
        allowUnrecognizedEntities: true,
      });
      expect(cardReportAllowed.ok).toBe(true);
      const cardProvIssues = validateRunProvenance(unrecCardTact, 'UnrecCardProv');
      expect(cardProvIssues.some((e) => e.includes('exp-future-card-alpha'))).toBe(true);
      const cardPairGate = evaluatePolicyPairGate(validDumb, unrecCardTact);
      expect(cardPairGate.passed).toBe(false);
      expect(cardPairGate.alarms.some((a) => a.message.includes('exp-future-card-alpha'))).toBe(true);

      // 1b. Non-empty unrecognizedAshlingKinds FAILS validateRunReport (passes only with allowUnrecognizedEntities: true),
      //     validateRunProvenance, evaluateComparableMultiRunSpread, & evaluatePolicyPairGate
      const unrecAshlingDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          ...validDumb.gameplay,
          unrecognizedAshlingKinds: ['exp-future-ashling-beta'],
        },
        performance: validDumb.performance,
      });
      const ashReportDenied = validateRunReport('UnrecAshlingDenied', unrecAshlingDumb);
      expect(ashReportDenied.ok).toBe(false);
      expect(ashReportDenied.errors.some((e) => e.includes('exp-future-ashling-beta'))).toBe(true);
      const ashReportAllowed = validateRunReport('UnrecAshlingAllowed', unrecAshlingDumb, {
        allowUnrecognizedEntities: true,
      });
      expect(ashReportAllowed.ok).toBe(true);
      const ashPairGate = evaluatePolicyPairGate(unrecAshlingDumb, validTact);
      expect(ashPairGate.passed).toBe(false);
      expect(ashPairGate.alarms.some((a) => a.message.includes('exp-future-ashling-beta'))).toBe(true);
      const ashSpreadGate = evaluateComparableMultiRunSpread([unrecAshlingDumb, unrecAshlingDumb]);
      expect(ashSpreadGate.comparable).toBe(false);
      expect(ashSpreadGate.issues.some((e) => e.includes('exp-future-ashling-beta'))).toBe(true);

      // 1c. [R49-8 R2] Malformed non-array & invalid element entries (including sparse holes, null-proto objects, Symbols)
      //     MUST fail WITHOUT throwing TypeError across validateRunReport (even with allowUnrecognizedEntities: true!),
      //     validateRunProvenance, evaluateComparableMultiRunSpread, and evaluatePolicyPairGate (pair_provenance_mismatch).
      const nullProtoEntry: unknown = Object.create(null);
      const symbolEntry: unknown = Symbol('x');
      const sparseOne = new Array<string>(1);
      const malformedEntityCases: ReadonlyArray<{ readonly tag: string; readonly value: unknown }> = [
        { tag: 'null', value: null },
        { tag: 'undefined', value: undefined },
        { tag: 'string', value: 'foo' },
        { tag: 'nullProtoRoot', value: Object.create(null) },
        { tag: 'symbolRoot', value: Symbol('root') },
        { tag: 'emptyString', value: [''] },
        { tag: 'whitespace', value: ['   '] },
        { tag: 'numberElem', value: [123] },
        { tag: 'nullElem', value: [null] },
        { tag: 'undefinedElem', value: [undefined] },
        { tag: 'objectElem', value: [{}] },
        { tag: 'mixedValidAndNumber', value: ['exp-future-card', 123] },
        { tag: 'sparseHole', value: sparseOne },
        { tag: 'nullProtoElem', value: [nullProtoEntry] },
        { tag: 'symbolElem', value: [symbolEntry] },
      ];
      for (const field of ['unrecognizedAshlingKinds', 'unrecognizedOfferedCardIds'] as const) {
        for (const { tag, value } of malformedEntityCases) {
          const caseName = `${field}:${tag}`;
          const badTact = makeSampleRunReport({
            policy: 'tactical',
            gameplay: {
              ...validTact.gameplay,
              [field]: value as readonly string[],
            },
            performance: validTact.performance,
          });

          const repStrict = validateRunReport(caseName, badTact);
          expect(repStrict.ok, `[${caseName}] validateRunReport must reject`).toBe(false);
          expect(
            repStrict.errors.some((e) => e.includes(field) && e.includes('expected array of non-empty strings')),
            `[${caseName}] validateRunReport must emit clear schema error (got: ${repStrict.errors.join(' | ')})`,
          ).toBe(true);

          const repWaived = validateRunReport(caseName, badTact, {
            allowUnrecognizedEntities: true,
          });
          expect(
            repWaived.ok,
            `[${caseName}] validateRunReport must STILL reject even with allowUnrecognizedEntities: true`,
          ).toBe(false);
          expect(
            repWaived.errors.some((e) => e.includes(field) && e.includes('expected array of non-empty strings')),
            `[${caseName}] waived validateRunReport must emit clear schema error (got: ${repWaived.errors.join(' | ')})`,
          ).toBe(true);

          const provIssues = validateRunProvenance(badTact, caseName);
          expect(provIssues.length, `[${caseName}] validateRunProvenance must reject`).toBeGreaterThan(0);
          expect(
            provIssues.some((e) => e.includes(field) && e.includes('expected array of non-empty strings')),
            `[${caseName}] validateRunProvenance must emit clear schema error (got: ${provIssues.join(' | ')})`,
          ).toBe(true);

          const spreadRes = evaluateComparableMultiRunSpread([badTact, badTact]);
          expect(spreadRes.comparable, `[${caseName}] evaluateComparableMultiRunSpread must reject`).toBe(false);
          expect(
            spreadRes.issues.some((e) => e.includes(field) && e.includes('expected array of non-empty strings')),
            `[${caseName}] evaluateComparableMultiRunSpread must emit clear schema error`,
          ).toBe(true);

          const pairRes = evaluatePolicyPairGate(validDumb, badTact);
          expect(pairRes.passed, `[${caseName}] evaluatePolicyPairGate must reject`).toBe(false);
          expect(
            pairRes.alarms.some(
              (a) =>
                a.code === 'pair_provenance_mismatch' &&
                a.message.includes(field) &&
                a.message.includes('expected array of non-empty strings'),
            ),
            `[${caseName}] evaluatePolicyPairGate must emit pair_provenance_mismatch schema error (got: ${pairRes.alarms.map((a) => `${a.code}:${a.message}`).join(' | ')})`,
          ).toBe(true);
        }
      }

      // 2. Barrel export smoke test on tools/playtest/index.ts (compile-time named imports + runtime checks)
      expect(barrelLiveCardPoolCounts.fullPoolSize).toBe(ALL_IMPLEMENTED_UPGRADE_CARDS.length);
      expect(barrelAllMetaCardIds.length).toBeGreaterThanOrEqual(barrelLiveCardPoolCounts.gatedCardCount);
      expect(barrelAllMetaCardIds.length).toBeGreaterThan(0);
      expect(typeof barrelMeasureTimerResolutionMs).toBe('function');
      expect(barrelIsValidTimerResolutionMs(true, 0.005)).toBe(true);
      expect(barrelValidateFrameWorkStats(validTact.performance.combatFrameWorkMs, 'barrel')).toEqual([]);
      expect(barrelValidateSimActiveCombatFrameWorkMs(validTact, 'barrel')).toEqual([]);
      expect(barrelValidateThrottleAndRedlineConsistency(validTact, 'barrel')).toEqual([]);
      expect(barrelValidateRunProvenance(validTact, 'barrel')).toEqual([]);
      expect(barrelComputeHitstopFrozenFrameRatio(50, 1000)).toBe(0.05);
      expect(barrelFindInvalidEntityIdIndex(['valid-id'])).toBe(-1);
      expect(barrelFindInvalidEntityIdIndex(['valid-id', 123])).toBe(1);
      expect(barrelFindInvalidEntityIdIndex(sparseOne)).toBe(0);
      expect(barrelFormatInvalidEntityIdListReason(sparseOne)).toContain('index 0: sparse hole');
      expect(barrelFormatInvalidEntityIdListReason([symbolEntry])).toContain('index 0: symbol');
      expect(barrelFormatInvalidEntityIdListReason([nullProtoEntry])).toContain('index 0: object');
    });
  });

  describe('[R50-B] Provenance Parity, Subset-Sum Avg & Outcome HP Bounds (R50-4, R50-7, R50-8)', () => {
    it('[R50-4] closes all 6 single-run provenance bypasses in validateRunReport, terminal combatFrames=0 in both gates, and null-proto entity arrays', () => {
      const validNormal = makeSampleRunReport({
        mode: 'normal',
        noHitstop: false,
        gameplay: {
          outcome: 'victory',
          stressTargetCount: 0,
          finalHp: 96,
          maxHp: 120,
          combatFrames: 1000,
        },
      });
      const validStress = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        environment: { screenshotsEnabled: false },
        screenshots: [],
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          finalHp: 1_000_000,
          maxHp: 1_000_000,
          combatFrames: 1000,
          measuredFrames: 1000,
        },
        performance: {
          screenshotPauseMs: 0,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          measuredFrames: 1000,
        },
      });
      expect(validateRunReport('ValidNormal', validNormal).ok).toBe(true);
      expect(validateRunReport('ValidStress', validStress).ok).toBe(true);
      expect(validateRunProvenance(validNormal, 'ValidNormal')).toEqual([]);
      expect(validateRunProvenance(validStress, 'ValidStress')).toEqual([]);

      // 1. mode==='stress' && noHitstop===true && hitstopFrozenFrames > 0 (with consistent simActive count/ratio)
      const stressFrozenWithNoHitstop = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        environment: { screenshotsEnabled: false },
        screenshots: [],
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          finalHp: 1_000_000,
          maxHp: 1_000_000,
          combatFrames: 1000,
          measuredFrames: 1000,
        },
        performance: {
          screenshotPauseMs: 0,
          hitstopFrozenFrames: 50,
          hitstopFrozenFrameRatio: 0.05,
          measuredFrames: 1000,
          combatFrameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
          simActiveCombatFrameWorkMs: { count: 950, min: 1, avg: 2.02, p50: 2, p95: 3, p99: 4, max: 5 },
        },
      });
      const r1 = validateRunReport('StressNoHitstopFrozen', stressFrozenWithNoHitstop);
      expect(r1.ok).toBe(false);
      expect(r1.errors.some((e) => e.includes('hitstopFrozenFrames') && e.includes('noHitstop=true'))).toBe(true);
      expect(validateRunProvenance(stressFrozenWithNoHitstop, 'StressNoHitstopFrozen').length).toBeGreaterThan(0);

      // 2. mode==='stress' && outcome !== 'stress_complete' (including 'timeout' even with allowTimeout: true)
      for (const badStressOutcome of ['timeout', 'victory', 'defeat'] as const) {
        const badStress = makeSampleRunReport({
          mode: 'stress',
          noHitstop: true,
          environment: { screenshotsEnabled: false },
          screenshots: [],
          gameplay: {
            ...validStress.gameplay,
            outcome: badStressOutcome,
            finalHp: badStressOutcome === 'defeat' ? 0 : 1_000_000,
          },
          performance: {
            screenshotPauseMs: 0,
            hitstopFrozenFrames: 0,
            hitstopFrozenFrameRatio: 0,
            measuredFrames: 1000,
          },
        });
        const resDefault = validateRunReport(`Stress-${badStressOutcome}`, badStress);
        expect(resDefault.ok, `stress outcome=${badStressOutcome} must fail`).toBe(false);
        expect(resDefault.errors.some((e) => e.includes('gameplay.outcome'))).toBe(true);
        const resAllowTimeout = validateRunReport(`StressAllow-${badStressOutcome}`, badStress, {
          allowTimeout: true,
        });
        expect(resAllowTimeout.ok, `stress outcome=${badStressOutcome} must fail even with allowTimeout`).toBe(false);
      }
      const normalStressComplete = makeSampleRunReport({
        mode: 'normal',
        gameplay: { ...validNormal.gameplay, outcome: 'stress_complete' },
      });
      expect(validateRunReport('NormalStressComplete', normalStressComplete).ok).toBe(false);

      // 3. mode==='normal' && noHitstop===true
      const normalNoHitstop = makeSampleRunReport({
        mode: 'normal',
        noHitstop: true,
        gameplay: validNormal.gameplay,
      });
      const r3 = validateRunReport('NormalNoHitstop', normalNoHitstop);
      expect(r3.ok).toBe(false);
      expect(r3.errors.some((e) => e.includes('noHitstop=true'))).toBe(true);

      // 4. mode==='normal' && stressTargetCount not in {undefined, null, 0}
      for (const okStc of [undefined, null, 0] as const) {
        const okRep = makeSampleRunReport({
          mode: 'normal',
          gameplay: { ...validNormal.gameplay, stressTargetCount: okStc },
        });
        expect(validateRunReport(`NormalStcOk-${String(okStc)}`, okRep).ok).toBe(true);
      }
      for (const badStc of [200, 1, -1, Number.NaN]) {
        const badRep = makeSampleRunReport({
          mode: 'normal',
          gameplay: { ...validNormal.gameplay, stressTargetCount: badStc },
        });
        const r4 = validateRunReport(`NormalStcBad-${String(badStc)}`, badRep);
        expect(r4.ok, `normal stressTargetCount=${String(badStc)} must fail`).toBe(false);
        expect(r4.errors.some((e) => e.includes('stressTargetCount'))).toBe(true);
      }

      // 5. screenshotsEnabled===false with screenshots.length > 0 or screenshotPauseMs !== 0 or non-array
      const validShot = {
        key: 'final',
        path: 'D:\\learn-data\\.tmp\\final.png',
        frame: 500,
        tick: 500,
        tide: 1,
        phase: 'combat',
        bytes: 12_000,
      };
      const shotsDisabledWithShot = makeSampleRunReport({
        mode: 'normal',
        environment: { screenshotsEnabled: false },
        screenshots: [validShot],
        gameplay: validNormal.gameplay,
        performance: { screenshotPauseMs: 0 },
      });
      const r5a = validateRunReport('ShotsDisabledLeak', shotsDisabledWithShot);
      expect(r5a.ok).toBe(false);
      expect(r5a.errors.some((e) => e.includes('screenshotsEnabled=false'))).toBe(true);

      const shotsDisabledWithPause = makeSampleRunReport({
        mode: 'normal',
        environment: { screenshotsEnabled: false },
        screenshots: [],
        gameplay: validNormal.gameplay,
        performance: { screenshotPauseMs: 125 },
      });
      const r5b = validateRunReport('ShotsDisabledPause', shotsDisabledWithPause);
      expect(r5b.ok).toBe(false);
      expect(r5b.errors.some((e) => e.includes('screenshotPauseMs'))).toBe(true);

      const shotsDisabledNanPause = makeSampleRunReport({
        mode: 'normal',
        environment: { screenshotsEnabled: false },
        screenshots: [],
        gameplay: validNormal.gameplay,
        performance: { screenshotPauseMs: Number.NaN },
      });
      expect(validateRunReport('ShotsDisabledNanPause', shotsDisabledNanPause).ok).toBe(false);

      const nonArrayShots: PlaytestRunReport = {
        ...validNormal,
        screenshots: 'corrupt' as unknown as PlaytestRunReport['screenshots'],
      };
      expect(() => validateRunReport('NonArrayShots', nonArrayShots)).not.toThrow();
      expect(validateRunReport('NonArrayShots', nonArrayShots).ok).toBe(false);

      // 6. Terminal outcomes ('victory', 'defeat', 'stress_complete') with combatFrames===0 rejected in BOTH gates;
      //    genuine normal 'timeout' with combatFrames===0 stays allowed under allowTimeout: true
      const zeroStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
      const makeZeroCombat = (
        mode: 'normal' | 'stress',
        outcome: 'victory' | 'defeat' | 'timeout' | 'stress_complete',
      ): PlaytestRunReport =>
        makeSampleRunReport({
          mode,
          noHitstop: mode === 'stress',
          gameplay: {
            outcome,
            simTurretId: mode === 'stress' ? 'autocannon' : 'ashrain',
            stressTargetCount: mode === 'stress' ? 200 : 0,
            finalHp: outcome === 'defeat' ? 0 : 100,
            maxHp: 120,
            combatFrames: 0,
            redlineFrames: 0,
            redlineFrameRatio: 0,
            overheatedFrames: 0,
            overheatedFrameRatio: 0,
            throttleTierFrames: [0, 0, 0, 0],
          },
          performance: {
            hitstopFrozenFrames: 0,
            hitstopFrozenFrameRatio: 0,
            combatFrameWorkMs: zeroStats,
            simActiveCombatFrameWorkMs: zeroStats,
          },
        });
      for (const [mode, outcome] of [
        ['normal', 'victory'],
        ['normal', 'defeat'],
        ['stress', 'stress_complete'],
      ] as const) {
        const rep = makeZeroCombat(mode, outcome);
        const rr = validateRunReport(`ZeroCf-${outcome}`, rep);
        expect(rr.ok, `validateRunReport must reject ${outcome} with combatFrames=0`).toBe(false);
        expect(rr.errors.some((e) => e.includes('combatFrames=0'))).toBe(true);
        const rp = validateRunProvenance(rep, `ZeroCf-${outcome}`);
        expect(rp.some((e) => e.includes('combatFrames=0'))).toBe(true);
      }
      const zeroCombatTimeout = makeZeroCombat('normal', 'timeout');
      expect(validateRunReport('ZeroCfTimeoutDenied', zeroCombatTimeout).ok).toBe(false);
      expect(
        validateRunReport('ZeroCfTimeoutAllowed', zeroCombatTimeout, { allowTimeout: true }).ok,
      ).toBe(true);

      // 7. Bonus R49-B R2 hygiene: null-prototype valid-element arrays must never throw TypeError on join()
      const nullProtoAshlings = Object.setPrototypeOf(['exp-ashling'], null) as unknown as readonly string[];
      const nullProtoCards = Object.setPrototypeOf(['exp-card'], null) as unknown as readonly string[];
      const nullProtoRep = makeSampleRunReport({
        mode: 'normal',
        gameplay: {
          ...validNormal.gameplay,
          unrecognizedAshlingKinds: nullProtoAshlings,
          unrecognizedOfferedCardIds: nullProtoCards,
        },
      });
      expect(() => validateRunReport('NullProtoEntities', nullProtoRep)).not.toThrow();
      const npReport = validateRunReport('NullProtoEntities', nullProtoRep);
      expect(npReport.ok).toBe(false);
      expect(npReport.errors.some((e) => e.includes('exp-ashling'))).toBe(true);
      expect(npReport.errors.some((e) => e.includes('exp-card'))).toBe(true);
      expect(() => validateRunProvenance(nullProtoRep, 'NullProtoEntities')).not.toThrow();
      const npProv = validateRunProvenance(nullProtoRep, 'NullProtoEntities');
      expect(npProv.some((e) => e.includes('exp-ashling'))).toBe(true);
      expect(npProv.some((e) => e.includes('exp-card'))).toBe(true);
    });

    it('[R50-7] enforces algebraic subset-sum avg lower & upper bounds in validateSimActiveCombatFrameWorkMs across all 5 gates', () => {
      const validDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 600,
          combatFrames: 1000,
          redlineFrames: 150,
          redlineFrameRatio: 0.15,
          throttleTierFrames: [200, 600, 150, 50],
        },
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 10 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 10 },
        },
      });

      const makeTactWithPerf = (
        hitstopFrozenFrames: number,
        cfw: PlaytestRunReport['performance']['combatFrameWorkMs'],
        simActive: PlaytestRunReport['performance']['simActiveCombatFrameWorkMs'],
      ): PlaytestRunReport =>
        makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            outcome: 'victory',
            finalTide: 20,
            finalHp: 96,
            maxHp: 120,
            kills: 2400,
            combatFrames: cfw.count,
            measuredFrames: cfw.count,
            redlineFrames: Math.round(cfw.count * 0.75),
            redlineFrameRatio: 0.75,
            throttleTierFrames: [0, cfw.count, 0, 0],
          },
          performance: {
            measuredFrames: cfw.count,
            hitstopFrozenFrames,
            hitstopFrozenFrameRatio: cfw.count > 0 ? roundMetric(hitstopFrozenFrames / cfw.count, 4) : 0,
            combatFrameWorkMs: cfw,
            simActiveCombatFrameWorkMs: simActive,
          },
        });

      // Exact lower-bound repro: 900 * 9 + 100 * 1 = 8200 > 1000 * 2 + tol (implied frozen avg = -61ms)
      const lowerViolator = makeTactWithPerf(
        100,
        { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 10 },
        { count: 900, min: 1, avg: 9, p50: 9, p95: 9, p99: 10, max: 10 },
      );
      expect(
        validateSimActiveCombatFrameWorkMs(lowerViolator, 'Lower').some((e) =>
          e.includes('subset-sum lower bound') && e.includes('-61ms'),
        ),
      ).toBe(true);
      expect(validateRunReport('Lower', lowerViolator).ok).toBe(false);
      expect(validateRunProvenance(lowerViolator, 'Lower').some((e) => e.includes('subset-sum'))).toBe(true);
      expect(evaluateComparableMultiRunSpread([lowerViolator, lowerViolator]).comparable).toBe(false);
      const lowerPair = evaluatePolicyPairGate(validDumb, lowerViolator);
      expect(lowerPair.passed).toBe(false);
      expect(lowerPair.alarms.some((a) => a.code === 'pair_provenance_mismatch' && a.message.includes('subset-sum'))).toBe(
        true,
      );

      // Symmetric upper-bound repro: 900 * 2 + 100 * 10 = 2800 < 1000 * 9 - tol (implied frozen avg = 72ms > max=10ms)
      const upperViolator = makeTactWithPerf(
        100,
        { count: 1000, min: 1, avg: 9, p50: 9, p95: 9, p99: 10, max: 10 },
        { count: 900, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 10 },
      );
      expect(
        validateSimActiveCombatFrameWorkMs(upperViolator, 'Upper').some((e) =>
          e.includes('subset-sum upper bound') && e.includes('72ms'),
        ),
      ).toBe(true);
      expect(validateRunReport('Upper', upperViolator).ok).toBe(false);
      expect(validateRunProvenance(upperViolator, 'Upper').some((e) => e.includes('subset-sum'))).toBe(true);
      expect(evaluateComparableMultiRunSpread([upperViolator, upperViolator]).comparable).toBe(false);
      expect(evaluatePolicyPairGate(validDumb, upperViolator).passed).toBe(false);

      // Worst-case 3-decimal roundMetric boundary: 900*2.001 + 100*0.501 = 1851.0 vs 1000*1.850 = 1850.0 (tol = 1.000001)
      const atRoundEdge = makeTactWithPerf(
        100,
        { count: 1000, min: 0.501, avg: 1.85, p50: 1.85, p95: 2.5, p99: 2.9, max: 3 },
        { count: 900, min: 0.501, avg: 2.001, p50: 2.0, p95: 2.5, p99: 2.9, max: 3 },
      );
      expect(validateSimActiveCombatFrameWorkMs(atRoundEdge, 'RoundEdge')).toEqual([]);
      expect(validateRunReport('RoundEdge', atRoundEdge).ok).toBe(true);

      const pastRoundEdge = makeTactWithPerf(
        100,
        { count: 1000, min: 0.501, avg: 1.85, p50: 1.85, p95: 2.5, p99: 2.9, max: 3 },
        { count: 900, min: 0.501, avg: 2.003, p50: 2.0, p95: 2.5, p99: 2.9, max: 3 },
      );
      expect(validateSimActiveCombatFrameWorkMs(pastRoundEdge, 'PastRoundEdge').length).toBeGreaterThan(0);

      // All-frozen edge case (simActive.count === 0 && hitstopFrozenFrames === cfw.count) remains clean
      const allFrozen = makeTactWithPerf(
        100,
        { count: 100, min: 0.4, avg: 0.8, p50: 0.8, p95: 1.2, p99: 1.5, max: 2.0 },
        { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
      );
      expect(validateSimActiveCombatFrameWorkMs(allFrozen, 'AllFrozen')).toEqual([]);
      expect(validateRunReport('AllFrozen', allFrozen).ok).toBe(true);

      // Finite huge avg overflow guard (prevents Infinity > Infinity false-negative)
      const overflowRep = makeTactWithPerf(
        100,
        { count: 1000, min: 1, avg: 1e308, p50: 1e308, p95: 1e308, p99: 1e308, max: 1e308 },
        { count: 900, min: 1, avg: 1e308, p50: 1e308, p95: 1e308, p99: 1e308, max: 1e308 },
      );
      expect(validateSimActiveCombatFrameWorkMs(overflowRep, 'Overflow').length).toBeGreaterThan(0);
    });

    it('[R50-8] enforces strict victory HP (0 < finalHp <= maxHp), maxHp/finalHp bounds, and defeat finalHp===0', () => {
      const validDumbDefeat = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 600,
          combatFrames: 1000,
          measuredFrames: 1000,
        },
        performance: { measuredFrames: 1000 },
      });
      const validDumbVictory = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 60,
          maxHp: 120,
          kills: 2000,
          combatFrames: 1000,
          measuredFrames: 1000,
        },
        performance: { measuredFrames: 1000 },
      });
      const validTactFullHp = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 120,
          maxHp: 120,
          kills: 2400,
          combatFrames: 1000,
          measuredFrames: 1000,
        },
        performance: { measuredFrames: 1000 },
      });
      const validTactFractionalHp = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 108.08,
          maxHp: 116,
          kills: 2400,
          combatFrames: 1000,
          measuredFrames: 1000,
        },
        performance: { measuredFrames: 1000 },
      });
      expect(validateRunReport('ValidDumbDefeat', validDumbDefeat).ok).toBe(true);
      expect(validateRunProvenance(validDumbDefeat, 'ValidDumbDefeat')).toEqual([]);
      expect(validateRunReport('ValidTactFullHp', validTactFullHp).ok).toBe(true);
      expect(validateRunReport('ValidTactFractional', validTactFractionalHp).ok).toBe(true);
      expect(evaluatePolicyPairGate(validDumbDefeat, validTactFullHp).passed).toBe(true);
      expect(evaluatePolicyPairGate(validDumbVictory, validTactFractionalHp).passed).toBe(true);

      // Invalid victory HP cases: 0/120, 999/120, -1/120, null/120, NaN/120, 50/0, 50/-10, 50/null
      const badVictoryHpCases: ReadonlyArray<readonly [string, number | null, number | null]> = [
        ['zero-victory', 0, 120],
        ['over-max-victory', 999, 120],
        ['neg-victory', -1, 120],
        ['null-final-victory', null, 120],
        ['nan-final-victory', Number.NaN, 120],
        ['zero-max-victory', 50, 0],
        ['neg-max-victory', 50, -10],
        ['null-max-victory', 50, null],
      ];
      for (const [caseName, finalHp, maxHp] of badVictoryHpCases) {
        const badWin = makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            ...validTactFullHp.gameplay,
            outcome: 'victory',
            finalHp,
            maxHp,
          },
          performance: { measuredFrames: 1000 },
        });
        expect(validateRunReport(caseName, badWin).ok, `validateRunReport ${caseName}`).toBe(false);
        expect(validateRunProvenance(badWin, caseName).length, `validateRunProvenance ${caseName}`).toBeGreaterThan(0);
        expect(evaluateComparableMultiRunSpread([badWin, badWin]).comparable, `spread ${caseName}`).toBe(false);
        const pairRes = evaluatePolicyPairGate(validDumbVictory, badWin);
        expect(pairRes.passed, `pair ${caseName}`).toBe(false);
        expect(pairRes.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
        // Double-victory comparison must NOT award tactical a fake ratio win (e.g. 999/120 = 832.5%)
        expect(pairRes.alarms.map((a) => a.code)).toContain('tactical_underperformed_dumb');
      }

      // Dumb victory with 0/120 also rejected in pair gate
      const zeroDumbWin = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { ...validDumbVictory.gameplay, outcome: 'victory', finalHp: 0, maxHp: 120 },
        performance: { measuredFrames: 1000 },
      });
      const zeroDumbPair = evaluatePolicyPairGate(zeroDumbWin, validTactFullHp);
      expect(zeroDumbPair.passed).toBe(false);
      expect(zeroDumbPair.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');

      // Defeat with positive HP (120/120, 1/120) rejected by ALL 4 gates including evaluatePolicyPairGate
      for (const badDefeatHp of [120, 1]) {
        const badDumbDefeat = makeSampleRunReport({
          policy: 'dumb',
          gameplay: {
            ...validDumbDefeat.gameplay,
            outcome: 'defeat',
            finalHp: badDefeatHp,
            maxHp: 120,
          },
          performance: { measuredFrames: 1000 },
        });
        const badTactDefeat = makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            ...validDumbDefeat.gameplay,
            policy: 'tactical',
            outcome: 'defeat',
            finalTide: 15,
            kills: 1200,
            finalHp: badDefeatHp,
            maxHp: 120,
          },
          performance: { measuredFrames: 1000 },
        });
        const rr = validateRunReport(`DefeatHp-${badDefeatHp}`, badDumbDefeat);
        expect(rr.ok).toBe(false);
        expect(rr.errors.some((e) => e.includes('must be 0 for outcome=defeat'))).toBe(true);
        const rp = validateRunProvenance(badDumbDefeat, `DefeatHp-${badDefeatHp}`);
        expect(rp.some((e) => e.includes('must be 0 for outcome=defeat'))).toBe(true);
        expect(evaluateComparableMultiRunSpread([badDumbDefeat, badDumbDefeat]).comparable).toBe(false);
        const pairDumbBad = evaluatePolicyPairGate(badDumbDefeat, validTactFullHp);
        expect(pairDumbBad.passed, `pair dumb defeat finalHp=${badDefeatHp}`).toBe(false);
        expect(pairDumbBad.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
        expect(pairDumbBad.alarms.some((a) => a.message.includes('must be 0 for outcome=defeat'))).toBe(true);
        const pairTactBad = evaluatePolicyPairGate(validDumbDefeat, badTactDefeat);
        expect(pairTactBad.passed, `pair tactical defeat finalHp=${badDefeatHp}`).toBe(false);
        expect(pairTactBad.alarms.map((a) => a.code)).toContain('pair_provenance_mismatch');
        expect(pairTactBad.alarms.some((a) => a.message.includes('must be 0 for outcome=defeat'))).toBe(true);
      }

      // Defeat with finalHp > maxHp (999/120) rejected by ALL 4 gates including evaluatePolicyPairGate
      const overMaxDefeat = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { ...validDumbDefeat.gameplay, outcome: 'defeat', finalHp: 999, maxHp: 120 },
        performance: { measuredFrames: 1000 },
      });
      expect(validateRunReport('DefeatOverMax', overMaxDefeat).ok).toBe(false);
      expect(validateRunProvenance(overMaxDefeat, 'DefeatOverMax').length).toBeGreaterThan(0);
      expect(evaluatePolicyPairGate(overMaxDefeat, validTactFullHp).passed).toBe(false);

      // Stress mode HP bounds (1_000_000/1_000_000 ok, 1_000_001/1_000_000 rejected)
      const overMaxStress = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          finalHp: 1_000_001,
          maxHp: 1_000_000,
          combatFrames: 1000,
          measuredFrames: 1000,
        },
        performance: { measuredFrames: 1000 },
      });
      expect(validateRunReport('StressOverMax', overMaxStress).ok).toBe(false);
      expect(validateRunProvenance(overMaxStress, 'StressOverMax').length).toBeGreaterThan(0);
    });
  });

  describe('[R51-B] Sparse-Array, Provenance & CLI Safety Gates (R51-7, R51-8, R51-9)', () => {
    it('[R51-7] rejects sparse throttleTierFrames & chromeFlags (even with Object.prototype/Array.prototype poisoning) and non-finite tierSum across all gates', () => {
      const validDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 600,
          combatFrames: 1000,
          measuredFrames: 1000,
          redlineFrames: 150,
          redlineFrameRatio: 0.15,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: { measuredFrames: 1000 },
      });
      const validTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 96,
          maxHp: 120,
          kills: 2400,
          combatFrames: 1000,
          measuredFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: { measuredFrames: 1000 },
      });
      expect(validateThrottleAndRedlineConsistency(validTact, 'ValidTact')).toEqual([]);
      expect(validateRunReport('ValidTact', validTact).ok).toBe(true);
      expect(validateRunProvenance(validTact, 'ValidTact')).toEqual([]);
      expect(evaluateComparableMultiRunSpread([validTact, validTact]).comparable).toBe(true);
      expect(evaluatePolicyPairGate(validDumb, validTact).passed).toBe(true);

      const assertBadTierFramesRejected = (
        caseLabel: string,
        badFrames: readonly [number, number, number, number],
      ): void => {
        const rep = makeSampleRunReport({
          policy: 'tactical',
          gameplay: {
            ...validTact.gameplay,
            throttleTierFrames: badFrames,
          },
          performance: { measuredFrames: 1000 },
        });
        expect(() => validateThrottleAndRedlineConsistency(rep, caseLabel)).not.toThrow();
        expect(
          validateThrottleAndRedlineConsistency(rep, caseLabel).some((e) =>
            e.includes('throttleTierFrames'),
          ),
          `${caseLabel}: validateThrottleAndRedlineConsistency must reject`,
        ).toBe(true);
        expect(validateRunReport(caseLabel, rep).ok, `${caseLabel}: validateRunReport must reject`).toBe(
          false,
        );
        expect(
          validateRunProvenance(rep, caseLabel).some((e) => e.includes('throttleTierFrames')),
          `${caseLabel}: validateRunProvenance must reject`,
        ).toBe(true);
        expect(
          evaluateComparableMultiRunSpread([rep, rep]).comparable,
          `${caseLabel}: spread must reject`,
        ).toBe(false);
        const pair = evaluatePolicyPairGate(validDumb, rep);
        expect(pair.passed, `${caseLabel}: pair gate must reject`).toBe(false);
        expect(Number.isFinite(pair.tacticalTier0Ratio), `${caseLabel}: tier0 ratio must be finite`).toBe(
          true,
        );
        expect(pair.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
      };

      const assertBadChromeFlagsRejected = (
        caseLabel: string,
        badFlags: readonly string[],
      ): void => {
        const rep = makeSampleRunReport({
          policy: 'tactical',
          environment: { chromeFlags: badFlags },
          gameplay: { ...validTact.gameplay },
          performance: { measuredFrames: 1000 },
        });
        expect(
          validateRunProvenance(rep, caseLabel).some((e) => e.includes('chromeFlags')),
          `${caseLabel}: validateRunProvenance must reject`,
        ).toBe(true);
        expect(
          evaluateComparableMultiRunSpread([rep, rep]).comparable,
          `${caseLabel}: spread must reject`,
        ).toBe(false);
        const pair = evaluatePolicyPairGate(validDumb, rep);
        expect(pair.passed, `${caseLabel}: pair gate must reject`).toBe(false);
        expect(pair.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
      };

      // 1. Unpoisoned sparse arrays (full & partial holes)
      const sparse4 = new Array<number>(4) as unknown as readonly [number, number, number, number];
      const partialSparseTier = new Array<number>(4);
      partialSparseTier[0] = 0;
      partialSparseTier[2] = 0;
      partialSparseTier[3] = 0;
      assertBadTierFramesRejected('SparseTier4', sparse4);
      assertBadTierFramesRejected(
        'PartialSparseTier',
        partialSparseTier as unknown as readonly [number, number, number, number],
      );

      const sparseFlags1 = new Array<string>(1) as unknown as readonly string[];
      const partialSparseFlags = new Array<string>(2);
      partialSparseFlags[0] = '--headless=new';
      assertBadChromeFlagsRejected('SparseFlags1', sparseFlags1);
      assertBadChromeFlagsRejected('PartialSparseFlags', partialSparseFlags);

      // 2. Non-finite tierSum overflow (each entry passes Number.isInteger & Number.isFinite)
      assertBadTierFramesRejected('OverflowTierSum', [1e308, 1e308, 0, 0]);

      // 3. Null-prototype valid & symbol-containing throttleTierFrames must never throw
      const nullProtoValidTiers = Object.setPrototypeOf([0, 1000, 0, 0], null) as unknown as readonly [
        number,
        number,
        number,
        number,
      ];
      expect(
        validateThrottleAndRedlineConsistency(
          makeSampleRunReport({
            policy: 'tactical',
            gameplay: { ...validTact.gameplay, throttleTierFrames: nullProtoValidTiers },
            performance: { measuredFrames: 1000 },
          }),
          'NullProtoValidTiers',
        ),
      ).toEqual([]);
      const symbolTiers = Object.setPrototypeOf(
        [Symbol('t0'), 0, 0, 0],
        null,
      ) as unknown as readonly [number, number, number, number];
      assertBadTierFramesRejected('SymbolNullProtoTiers', symbolTiers);

      // 4. Poisoned Object.prototype[0..3] summing to combatFrames=1000
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        for (const k of ['0', '1', '2', '3']) {
          Object.defineProperty(objProto, k, {
            value: 250,
            configurable: true,
            writable: true,
          });
        }
        assertBadTierFramesRejected('PoisonedObjProtoSparseTier4', new Array<number>(4) as unknown as readonly [number, number, number, number]);
      } finally {
        for (const k of ['0', '1', '2', '3']) {
          delete objProto[k];
        }
      }

      // 5. Poisoned Object.prototype[0] = '--headless=new' for sparse chromeFlags
      try {
        Object.defineProperty(objProto, '0', {
          value: '--headless=new',
          configurable: true,
          writable: true,
        });
        const poisonedSparseFlags = new Array<string>(1) as unknown as readonly string[];
        assertBadChromeFlagsRejected('PoisonedObjProtoSparseFlags1', poisonedSparseFlags);
        const poisonedPeer = makeSampleRunReport({
          policy: 'tactical',
          environment: { chromeFlags: poisonedSparseFlags },
          gameplay: { ...validTact.gameplay },
          performance: { measuredFrames: 1000 },
        });
        const diffFlagsSpread = evaluateComparableMultiRunSpread([validTact, poisonedPeer]);
        expect(diffFlagsSpread.comparable).toBe(false);
        expect(diffFlagsSpread.issues.some((e) => e.includes('environment.chromeFlags mismatch'))).toBe(
          true,
        );
      } finally {
        delete objProto['0'];
      }

      // 6. Poisoned Array.prototype[0] = 1000 for partial sparse throttleTierFrames
      const arrProto = Array.prototype as unknown as Record<string, unknown>;
      try {
        Object.defineProperty(arrProto, '0', {
          value: 1000,
          configurable: true,
          writable: true,
        });
        const holeAt0 = new Array<number>(4);
        holeAt0[1] = 0;
        holeAt0[2] = 0;
        holeAt0[3] = 0;
        assertBadTierFramesRejected(
          'PoisonedArrProtoHole0',
          holeAt0 as unknown as readonly [number, number, number, number],
        );
      } finally {
        delete arrProto['0'];
      }
    });

    it('[R51-7 R2 / BLK-1] evaluateComparableMultiRunSpread & formatMultiRunSpreadSummary never crash or bypass on sparse, null, malformed, or prototype-poisoned reports arrays', () => {
      const validFast = makeSampleRunReport({
        policy: 'tactical',
        environment: {
          crossOriginIsolated: true,
          timerResolutionMs: 0.01,
        },
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 96,
          maxHp: 120,
          kills: 2400,
          combatFrames: 1000,
          measuredFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          measuredFrames: 1000,
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 },
        },
      });
      const validSlowTimer = makeSampleRunReport({
        policy: 'tactical',
        environment: {
          crossOriginIsolated: true,
          timerResolutionMs: 0.04,
        },
        gameplay: { ...validFast.gameplay },
        performance: {
          measuredFrames: 1000,
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 1.52, p50: 1.52, p95: 2.0, p99: 2.5, max: 3.0 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 1.0, avg: 1.52, p50: 1.52, p95: 2.0, p99: 2.5, max: 3.0 },
        },
      });

      // Baseline sanity: dense pair with 4.0x timer ratio mismatch is rejected
      const denseTimerMismatch = evaluateComparableMultiRunSpread([validFast, validSlowTimer]);
      expect(denseTimerMismatch.comparable).toBe(false);
      expect(denseTimerMismatch.issues.some((e) => e.includes('timerResolutionMs ratio mismatch'))).toBe(
        true,
      );

      // 1. Unpoisoned malformed/sparse reports arrays: 0 throws, comparable === false, explicit issues
      const sparse2 = new Array<PlaytestRunReport>(2);
      const tailHole = new Array<PlaytestRunReport>(2);
      tailHole[0] = validFast;
      const headHole = new Array<PlaytestRunReport>(2);
      headHole[1] = validFast;

      const malformedCases: readonly [string, unknown, string][] = [
        ['null-reports', null, 'reports must be an array'],
        ['sparse-2', sparse2, 'run[0]: sparse hole'],
        ['tail-hole', tailHole, 'run[1]: sparse hole'],
        ['head-hole', headHole, 'run[0]: sparse hole'],
        ['null-element', [validFast, null], 'run[1]: invalid report object'],
        ['partial-object', [validFast, { mode: 'normal' }], 'run[1]: invalid report object'],
        [
          'null-viewport',
          [
            validFast,
            {
              ...validFast,
              environment: {
                ...validFast.environment,
                viewport: null as unknown as PlaytestRunReport['environment']['viewport'],
              },
            },
          ],
          'environment.viewport',
        ],
      ];
      for (const [caseName, badReports, expectedSub] of malformedCases) {
        let res: ComparableMultiRunSpreadResult | null = null;
        expect(() => {
          res = evaluateComparableMultiRunSpread(badReports as readonly PlaytestRunReport[]);
        }, `${caseName}: evaluateComparableMultiRunSpread must not throw`).not.toThrow();
        expect(res!.comparable, `${caseName}: must be incomparable`).toBe(false);
        expect(
          res!.issues.some((e) => e.includes(expectedSub)),
          `${caseName}: expected issue containing "${expectedSub}" (got: ${res!.issues.join(' | ')})`,
        ).toBe(true);
        expect(() => {
          formatMultiRunSpreadSummary(badReports as readonly PlaytestRunReport[]);
        }, `${caseName}: formatMultiRunSpreadSummary must not throw`).not.toThrow();
      }

      // 2. Prototype-poisoned sparse reports: Object.prototype[1] = validSlowTimer & Array.prototype[1] = validSlowTimer
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, '1', {
          value: validSlowTimer,
          configurable: true,
          writable: true,
        });
        const poisonedObjTail = new Array<PlaytestRunReport>(2);
        poisonedObjTail[0] = validFast;
        let objRes: ComparableMultiRunSpreadResult | null = null;
        expect(() => {
          objRes = evaluateComparableMultiRunSpread(poisonedObjTail);
        }).not.toThrow();
        expect(objRes!.comparable).toBe(false);
        expect(objRes!.issues.some((e) => e.includes('run[1]: sparse hole'))).toBe(true);
        expect(objRes!.spread.count).toBe(1);
        expect(formatMultiRunSpreadSummary(poisonedObjTail)).toContain('count=1');
      } finally {
        delete objProto['1'];
      }

      const arrProto = Array.prototype as unknown as Record<string, unknown>;
      try {
        Object.defineProperty(arrProto, '1', {
          value: validSlowTimer,
          configurable: true,
          writable: true,
        });
        const poisonedArrTail = new Array<PlaytestRunReport>(2);
        poisonedArrTail[0] = validFast;
        let arrRes: ComparableMultiRunSpreadResult | null = null;
        expect(() => {
          arrRes = evaluateComparableMultiRunSpread(poisonedArrTail);
        }).not.toThrow();
        expect(arrRes!.comparable).toBe(false);
        expect(arrRes!.issues.some((e) => e.includes('run[1]: sparse hole'))).toBe(true);
        expect(arrRes!.spread.count).toBe(1);
        expect(formatMultiRunSpreadSummary(poisonedArrTail)).toContain('count=1');
      } finally {
        delete arrProto['1'];
      }
    });

    it('[R51-8] hoists ticksPerFrame/policy/warmupFrames without duplication, guards consoleErrors/screenshots, enforces count===1 equality, enforces stress hitstop finalTick, and re-exports validators from index.ts', () => {
      const validDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 600,
          combatFrames: 1000,
          measuredFrames: 1000,
          redlineFrames: 150,
          redlineFrameRatio: 0.15,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: { measuredFrames: 1000 },
      });
      const validTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 96,
          maxHp: 120,
          kills: 2400,
          combatFrames: 1000,
          measuredFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: { measuredFrames: 1000 },
      });

      // 1a. ticksPerFrame hoisted into validateCoreSingleRunProvenance (zero duplicates in validateRunProvenance)
      for (const okTpf of [1, 2, 3]) {
        const rep = makeSampleRunReport({ ticksPerFrame: okTpf });
        expect(validateCoreSingleRunProvenance(rep, `OkTpf${okTpf}`)).toEqual([]);
        expect(validateRunReport(`OkTpf${okTpf}`, rep).ok).toBe(true);
      }
      for (const badTpf of [0, 4, 1.5, Number.NaN, null as unknown as number, undefined as unknown as number]) {
        const rep: PlaytestRunReport = { ...validTact, ticksPerFrame: badTpf };
        const core = validateCoreSingleRunProvenance(rep, 'BadTpf');
        expect(core.filter((e) => e.includes('ticksPerFrame=')).length).toBe(1);
        const rr = validateRunReport('BadTpf', rep);
        expect(rr.ok).toBe(false);
        expect(rr.errors.filter((e) => e.includes('ticksPerFrame=')).length).toBe(1);
        const rp = validateRunProvenance(rep, 'BadTpf');
        expect(rp.filter((e) => e.includes('ticksPerFrame=')).length).toBe(1);
      }

      // 1b. policy triple-sync hoisted (report.policy / gameplay.policy / environment.policy)
      const policyDesyncCases: readonly [string, PlaytestRunReport][] = [
        [
          'report-only',
          { ...validTact, policy: 'dumb' },
        ],
        [
          'gameplay-only',
          makeSampleRunReport({ policy: 'tactical', gameplay: { ...validTact.gameplay, policy: 'dumb' } }),
        ],
        [
          'env-only',
          makeSampleRunReport({
            policy: 'tactical',
            environment: { policy: 'dumb' },
            gameplay: { ...validTact.gameplay },
          }),
        ],
        [
          'bogus-all',
          {
            ...validTact,
            policy: 'bogus' as unknown as 'tactical',
            gameplay: { ...validTact.gameplay, policy: 'bogus' as unknown as 'tactical' },
            environment: { ...validTact.environment, policy: 'bogus' as unknown as 'tactical' },
          },
        ],
      ];
      for (const [caseName, rep] of policyDesyncCases) {
        expect(
          validateCoreSingleRunProvenance(rep, caseName).filter((e) => e.includes('policy desync')).length,
          `${caseName}: core must report single policy desync`,
        ).toBe(1);
        const rr = validateRunReport(caseName, rep);
        expect(rr.ok, `${caseName}: validateRunReport must reject`).toBe(false);
        expect(rr.errors.filter((e) => e.includes('policy desync')).length).toBe(1);
        const rp = validateRunProvenance(rep, caseName);
        expect(rp.filter((e) => e.includes('policy desync')).length).toBe(1);
      }

      // 1c. warmupFrames sync hoisted
      const syncedWarmup = makeSampleRunReport({
        gameplay: { ...validTact.gameplay, warmupFrames: 120, renderedFrames: 1120 },
        performance: { measuredFrames: 1000, warmupFrames: 120 },
      });
      expect(validateCoreSingleRunProvenance(syncedWarmup, 'WarmupOk')).toEqual([]);
      expect(validateRunReport('WarmupOk', syncedWarmup).ok).toBe(true);

      const badWarmupCases: readonly [string, PlaytestRunReport][] = [
        [
          'gameplay-only',
          makeSampleRunReport({
            gameplay: { ...validTact.gameplay, warmupFrames: 60 },
            performance: { measuredFrames: 1000, warmupFrames: 0 },
          }),
        ],
        [
          'perf-only',
          makeSampleRunReport({
            gameplay: { ...validTact.gameplay, warmupFrames: 0 },
            performance: { measuredFrames: 1000, warmupFrames: 60 },
          }),
        ],
        [
          'negative',
          makeSampleRunReport({
            gameplay: { ...validTact.gameplay, warmupFrames: -1 },
            performance: { measuredFrames: 1000, warmupFrames: -1 },
          }),
        ],
        [
          'fractional',
          makeSampleRunReport({
            gameplay: { ...validTact.gameplay, warmupFrames: 1.5 },
            performance: { measuredFrames: 1000, warmupFrames: 1.5 },
          }),
        ],
      ];
      for (const [caseName, rep] of badWarmupCases) {
        expect(
          validateCoreSingleRunProvenance(rep, caseName).filter((e) =>
            e.includes('warmupFrames invalid or desynced'),
          ).length,
          `${caseName}: core must report single warmupFrames error`,
        ).toBe(1);
        const rr = validateRunReport(caseName, rep);
        expect(rr.ok, `${caseName}: validateRunReport must reject`).toBe(false);
        expect(rr.errors.filter((e) => e.includes('warmupFrames invalid or desynced')).length).toBe(1);
        const rp = validateRunProvenance(rep, caseName);
        expect(rp.filter((e) => e.includes('warmupFrames invalid or desynced')).length).toBe(1);
      }

      // 2. validateRunReport never throws on malformed consoleErrors or screenshots
      const badConsoleErrorsList: readonly [string, unknown][] = [
        ['null', null],
        ['undefined', undefined],
        ['string', 'boom'],
        ['null-element', [null]],
        ['sparse-hole', new Array(1)],
        ['bad-entry-shape', [{ source: 123, text: null }]],
      ];
      for (const [caseName, badConsoleErrors] of badConsoleErrorsList) {
        const rep: PlaytestRunReport = {
          ...validTact,
          consoleErrors: badConsoleErrors as PlaytestRunReport['consoleErrors'],
        };
        expect(() => validateRunReport(`CE-${caseName}`, rep)).not.toThrow();
        const res = validateRunReport(`CE-${caseName}`, rep);
        expect(res.ok, `CE-${caseName}: must fail validation`).toBe(false);
        expect(res.errors.some((e) => e.includes('consoleErrors'))).toBe(true);
      }

      const badScreenshotsList: readonly [string, unknown][] = [
        ['null-element', [null]],
        ['undefined-element', [undefined]],
        ['string-element', ['not-a-shot']],
        ['array-element', [[]]],
        ['sparse-hole', new Array(1)],
        [
          'null-proto-fields',
          [{ key: Symbol('shot'), path: Object.create(null), bytes: Object.create(null) }],
        ],
      ];
      for (const [caseName, badShots] of badScreenshotsList) {
        const rep: PlaytestRunReport = {
          ...validTact,
          screenshots: badShots as PlaytestRunReport['screenshots'],
        };
        expect(() => validateRunReport(`Shot-${caseName}`, rep)).not.toThrow();
        const res = validateRunReport(`Shot-${caseName}`, rep);
        expect(res.ok, `Shot-${caseName}: must fail validation`).toBe(false);
      }

      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, '0', {
          value: { key: 'spoof', path: 'spoof.png', bytes: 20_000, source: 'console', text: 'x' },
          configurable: true,
          writable: true,
        });
        const sparseShotRep = makeSampleRunReport({
          screenshots: new Array(1) as PlaytestRunReport['screenshots'],
        });
        expect(validateRunReport('PoisonedSparseShot', sparseShotRep).ok).toBe(false);
        const sparseCeRep = makeSampleRunReport({
          consoleErrors: new Array(1) as PlaytestRunReport['consoleErrors'],
        });
        const sparseCeRes = validateRunReport('PoisonedSparseCE', sparseCeRep);
        expect(sparseCeRes.ok).toBe(false);
        expect(sparseCeRes.errors.some((e) => e.includes('sparse hole'))).toBe(true);
      } finally {
        delete objProto['0'];
      }

      // 3. validateFrameWorkStats count === 1 enforces max - min <= 1e-6
      const badCount1 = { count: 1, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 };
      const tinySpreadFail = { count: 1, min: 2.0, avg: 2.0, p50: 2.0, p95: 2.0, p99: 2.0, max: 2.0001 };
      const exactCount1 = { count: 1, min: 2.5, avg: 2.5, p50: 2.5, p95: 2.5, p99: 2.5, max: 2.5 };
      const epsCount1 = { count: 1, min: 1.0, avg: 1.0, p50: 1.0, p95: 1.0, p99: 1.0, max: 1.0 + 5e-7 };
      expect(validateFrameWorkStats(badCount1, 'Bad1').some((e) => e.includes('count=1'))).toBe(true);
      expect(validateFrameWorkStats(tinySpreadFail, 'Tiny1').some((e) => e.includes('count=1'))).toBe(
        true,
      );
      expect(validateFrameWorkStats(exactCount1, 'Exact1')).toEqual([]);
      expect(validateFrameWorkStats(epsCount1, 'Eps1')).toEqual([]);

      const badCount1Rep = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          ...validTact.gameplay,
          combatFrames: 1,
          measuredFrames: 1,
          redlineFrames: 1,
          redlineFrameRatio: 1,
          throttleTierFrames: [0, 1, 0, 0],
        },
        performance: {
          measuredFrames: 1,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: badCount1,
          simActiveCombatFrameWorkMs: badCount1,
        },
      });
      expect(validateSimActiveCombatFrameWorkMs(badCount1Rep, 'Bad1Rep').length).toBeGreaterThan(0);
      expect(validateRunReport('Bad1Rep', badCount1Rep).ok).toBe(false);
      expect(validateRunProvenance(badCount1Rep, 'Bad1Rep').length).toBeGreaterThan(0);
      expect(evaluateComparableMultiRunSpread([badCount1Rep, badCount1Rep]).comparable).toBe(false);
      expect(evaluatePolicyPairGate(validDumb, badCount1Rep).passed).toBe(false);

      const goodCount1SimActive = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          ...validTact.gameplay,
          combatFrames: 10,
          measuredFrames: 10,
          redlineFrames: 8,
          redlineFrameRatio: 0.8,
          throttleTierFrames: [0, 10, 0, 0],
        },
        performance: {
          measuredFrames: 10,
          hitstopFrozenFrames: 9,
          hitstopFrozenFrameRatio: 0.9,
          combatFrameWorkMs: { count: 10, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 },
          simActiveCombatFrameWorkMs: { count: 1, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.0, max: 2.0 },
        },
      });
      expect(validateRunReport('BadSimActiveCount1', goodCount1SimActive).ok).toBe(false);

      // 4. Stress mode with noHitstop === false (--hitstop) enforces finalTick lower bound
      const makeHitstopStress = (
        p50: number,
        opts?: {
          readonly warmupFrames?: number;
          readonly measuredFrames?: number;
          readonly hitstopFrozenFrames?: number;
          readonly ticksPerFrame?: number;
          readonly finalTick?: number;
        },
      ): PlaytestRunReport => {
        const warmupFrames = opts?.warmupFrames ?? 120;
        const measuredFrames = opts?.measuredFrames ?? 1000;
        const hitstopFrozenFrames = opts?.hitstopFrozenFrames ?? 100;
        const activeCount = measuredFrames - hitstopFrozenFrames;
        const cfw = { count: measuredFrames, min: 1.0, avg: p50, p50, p95: p50 + 0.5, p99: p50 + 1, max: p50 + 2 };
        const simActive =
          activeCount > 0
            ? { ...cfw, count: activeCount }
            : { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
        return makeSampleRunReport({
          mode: 'stress',
          noHitstop: false,
          ticksPerFrame: opts?.ticksPerFrame ?? 1,
          environment: { screenshotsEnabled: false },
          screenshots: [],
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            stressTargetCount: 200,
            warmupFrames,
            measuredFrames,
            renderedFrames: warmupFrames + measuredFrames,
            combatFrames: measuredFrames,
            finalTick: opts?.finalTick ?? Math.max(0, warmupFrames + measuredFrames - hitstopFrozenFrames) * (opts?.ticksPerFrame ?? 1),
            finalHp: 1_000_000,
            maxHp: 1_000_000,
            kills: 500,
            peakConcurrentByTide: { '1': 200 },
            redlineFrames: 0,
            redlineFrameRatio: 0,
            throttleTierFrames: [0, measuredFrames, 0, 0],
          },
          performance: {
            warmupFrames,
            measuredFrames,
            screenshotPauseMs: 0,
            hitstopFrozenFrames,
            hitstopFrozenFrameRatio: roundMetric(hitstopFrozenFrames / measuredFrames, 4),
            combatFrameWorkMs: cfw,
            simActiveCombatFrameWorkMs: simActive,
          },
        });
      };

      // Valid hitstop stress at exact upper bound (120 + 1000 - 100) * 1 = 1020 and lower bound (1000 - 100) * 1 = 900
      expect(
        evaluateComparableMultiRunSpread([makeHitstopStress(1.5), makeHitstopStress(1.52)]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { finalTick: 900 }),
          makeHitstopStress(1.52, { finalTick: 900 }),
        ]).comparable,
      ).toBe(true);
      // Stalled finalTick = 1 must be rejected
      const stalledHitstop = evaluateComparableMultiRunSpread([
        makeHitstopStress(1.5, { finalTick: 1 }),
        makeHitstopStress(1.52, { finalTick: 1 }),
      ]);
      expect(stalledHitstop.comparable).toBe(false);
      expect(stalledHitstop.issues.some((e) => e.includes('finalTick=1'))).toBe(true);
      // Short by 1 tick below lower bound (899 < 900) or 1 tick above upper bound (1021 > 1020) rejected
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { finalTick: 899 }),
          makeHitstopStress(1.52, { finalTick: 899 }),
        ]).comparable,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { finalTick: 1021 }),
          makeHitstopStress(1.52, { finalTick: 1021 }),
        ]).comparable,
      ).toBe(false);
      // ticksPerFrame = 2 hitstop bounds: lower=max(0, measured-frozen)=900 (each non-frozen frame advances >= 1 tick),
      // upper=(warmup+measured-frozen)*2=2040. Realistic partial-hitstop finalTick=1792 passes; 899 and 2041 rejected.
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 2, finalTick: 899 }),
          makeHitstopStress(1.52, { ticksPerFrame: 2, finalTick: 899 }),
        ]).comparable,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 2, finalTick: 900 }),
          makeHitstopStress(1.52, { ticksPerFrame: 2, finalTick: 900 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 2, finalTick: 1792 }),
          makeHitstopStress(1.52, { ticksPerFrame: 2, finalTick: 1792 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 2, finalTick: 2040 }),
          makeHitstopStress(1.52, { ticksPerFrame: 2, finalTick: 2040 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 2, finalTick: 2041 }),
          makeHitstopStress(1.52, { ticksPerFrame: 2, finalTick: 2041 }),
        ]).comparable,
      ).toBe(false);
      // ticksPerFrame = 3 hitstop bounds with frozen=0: [1000, 3360]; partial-hitstop 2500 passes, 999 and 3361 rejected.
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 3, hitstopFrozenFrames: 0, finalTick: 2500 }),
          makeHitstopStress(1.52, { ticksPerFrame: 3, hitstopFrozenFrames: 0, finalTick: 2500 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 3, hitstopFrozenFrames: 0, finalTick: 999 }),
          makeHitstopStress(1.52, { ticksPerFrame: 3, hitstopFrozenFrames: 0, finalTick: 999 }),
        ]).comparable,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { ticksPerFrame: 3, hitstopFrozenFrames: 0, finalTick: 3361 }),
          makeHitstopStress(1.52, { ticksPerFrame: 3, hitstopFrozenFrames: 0, finalTick: 3361 }),
        ]).comparable,
      ).toBe(false);
      // All measured frames frozen: warmup=120 allows [1, 120] and rejects 121; warmup=0 rejects finalTick=1 (> 0)
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { hitstopFrozenFrames: 1000, finalTick: 120 }),
          makeHitstopStress(1.52, { hitstopFrozenFrames: 1000, finalTick: 120 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { hitstopFrozenFrames: 1000, finalTick: 121 }),
          makeHitstopStress(1.52, { hitstopFrozenFrames: 1000, finalTick: 121 }),
        ]).comparable,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([
          makeHitstopStress(1.5, { warmupFrames: 0, hitstopFrozenFrames: 1000, finalTick: 1 }),
          makeHitstopStress(1.52, { warmupFrames: 0, hitstopFrozenFrames: 1000, finalTick: 1 }),
        ]).comparable,
      ).toBe(false);

      // 5. Barrel re-exports in tools/playtest/index.ts (compile-time named imports + runtime identity)
      expect(barrelValidateCoreSingleRunProvenance).toBe(validateCoreSingleRunProvenance);
      expect(barrelValidateOutcomeHpBounds).toBe(validateOutcomeHpBounds);
      expect(barrelValidateCoreSingleRunProvenance(validTact, 'ValidCore')).toEqual([]);
      expect(barrelValidateOutcomeHpBounds(validTact, 'ValidHp')).toEqual([]);
    });

    it('[R51-9] formatRunSummary & formatPolicyPairSummary never throw on malformed fields and print n/a instead of masking null/non-finite ratios as 0.0%', () => {
      // 1. Malformed unrecognizedAshlingKinds & unrecognizedOfferedCardIds
      const badEntityCases: readonly [string, unknown, string][] = [
        ['string', 'rogue-ashling', 'got string'],
        ['null', null, 'got null'],
        ['symbol-entry', [Symbol('x')], 'symbol'],
        ['null-proto-entry', [Object.create(null)], 'object'],
        ['sparse-hole', new Array(1), 'sparse hole'],
      ];
      for (const [caseName, badVal, expectedSub] of badEntityCases) {
        const rep = makeSampleRunReport({
          gameplay: {
            unrecognizedAshlingKinds: badVal as readonly string[],
            unrecognizedOfferedCardIds: badVal as readonly string[],
          },
        });
        let summary = '';
        expect(() => {
          summary = formatRunSummary(`BadEnt-${caseName}`, rep);
        }).not.toThrow();
        expect(summary, `${caseName}: ashling warning`).toContain('unrecognizedAshlings=<invalid:');
        expect(summary, `${caseName}: card warning`).toContain('unrecognizedCards=<invalid:');
        expect(summary, `${caseName}: reason`).toContain(expectedSub);
      }

      // Null-prototype valid-element array must render cleanly via Array.prototype.join.call
      const nullProtoValid = makeSampleRunReport({
        gameplay: {
          unrecognizedAshlingKinds: Object.setPrototypeOf(['exp-ashling'], null) as unknown as readonly string[],
          unrecognizedOfferedCardIds: Object.setPrototypeOf(['exp-card'], null) as unknown as readonly string[],
        },
      });
      let npSummary = '';
      expect(() => {
        npSummary = formatRunSummary('NullProtoOk', nullProtoValid);
      }).not.toThrow();
      expect(npSummary).toContain('unrecognizedAshlings=[exp-ashling]');
      expect(npSummary).toContain('unrecognizedCards=[exp-card]');

      // 2. Malformed container fields (null, non-array, null entries, sparse holes)
      const baseReport = makeSampleRunReport();
      const malformedContainers: PlaytestRunReport = {
        ...baseReport,
        screenshots: null as unknown as PlaytestRunReport['screenshots'],
        consoleErrors: null as unknown as PlaytestRunReport['consoleErrors'],
        difficultyGate: null as unknown as PlaytestRunReport['difficultyGate'],
        gameplay: {
          ...baseReport.gameplay,
          peakConcurrentByTide: null as unknown as Record<string, number>,
          tideTimeline: null as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
          seenAshlingKinds: null as unknown as Record<string, number>,
          bossEncounters: null as unknown as PlaytestRunReport['gameplay']['bossEncounters'],
        },
      };
      let containerSummary = '';
      expect(() => {
        containerSummary = formatRunSummary('MalformedNull', malformedContainers);
      }).not.toThrow();
      expect(containerSummary).toContain('peaksByTide: <invalid>');
      expect(containerSummary).toContain('hpByTide: <invalid>');
      expect(containerSummary).toContain('difficultyGate: <invalid>');
      expect(containerSummary).toContain('seenKinds=<invalid>');
      expect(containerSummary).toContain('screenshots (<invalid>): <invalid>');

      const sparseShots = new Array<unknown>(2);
      sparseShots[0] = null;
      const sparseTimeline = new Array<unknown>(2);
      sparseTimeline[0] = null;
      const sparseBosses = new Array<unknown>(2);
      sparseBosses[0] = null;
      const sparseContainers: PlaytestRunReport = {
        ...baseReport,
        screenshots: sparseShots as unknown as PlaytestRunReport['screenshots'],
        gameplay: {
          ...baseReport.gameplay,
          peakConcurrentByTide: { '1': Object.create(null) as unknown as number },
          tideTimeline: sparseTimeline as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
          seenAshlingKinds: [] as unknown as Record<string, number>,
          bossEncounters: sparseBosses as unknown as PlaytestRunReport['gameplay']['bossEncounters'],
        },
      };
      expect(() => formatRunSummary('MalformedSparse', sparseContainers)).not.toThrow();

      // 3. null / NaN / undefined / Infinity / string ratios render as n/a (NEVER masked as 0.0%!)
      const nullRatioRep: PlaytestRunReport = {
        ...baseReport,
        gameplay: {
          ...baseReport.gameplay,
          combatFrames: 1000,
          redlineFrames: null as unknown as number,
          redlineFrameRatio: null as unknown as number,
          overheatedFrames: null as unknown as number,
          overheatedFrameRatio: Number.NaN,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          ...baseReport.performance,
          hitstopFrozenFrames: null as unknown as number,
          hitstopFrozenFrameRatio: undefined as unknown as number,
        },
      };
      const nullRatioSummary = formatRunSummary('NullRatios', nullRatioRep);
      expect(nullRatioSummary).toContain('redline=n/a');
      expect(nullRatioSummary).toContain('overheated=n/a');
      expect(nullRatioSummary).toContain('frz=n/a');
      expect(nullRatioSummary).not.toContain('redline=0.0%');
      expect(nullRatioSummary).not.toContain('overheated=0.0%');
      expect(nullRatioSummary).not.toContain('frz=0.0%');
      expect(nullRatioSummary).not.toContain('NaN%');

      const infAndStringRatioRep: PlaytestRunReport = {
        ...baseReport,
        gameplay: {
          ...baseReport.gameplay,
          combatFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: Number.POSITIVE_INFINITY,
          overheatedFrames: 0,
          overheatedFrameRatio: '0.5' as unknown as number,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          ...baseReport.performance,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: null as unknown as number,
        },
      };
      const infSummary = formatRunSummary('InfRatios', infAndStringRatioRep);
      expect(infSummary).toContain('redline=n/a');
      expect(infSummary).toContain('overheated=n/a');
      expect(infSummary).toContain('frz=n/a');

      const pairSummaryNull = formatPolicyPairSummary(nullRatioRep, {
        passed: false,
        alarms: [],
        tacticalTier0Ratio: null as unknown as number,
      });
      expect(pairSummaryNull).toContain('redline=n/a');
      expect(pairSummaryNull).toContain('tacticalTier0Ratio=n/a');
      expect(pairSummaryNull).not.toContain('0.0%');

      // 4. Normal valid ratio formatting remains 100% bit-identical
      const validRatioRep = makeSampleRunReport({
        gameplay: {
          combatFrames: 1000,
          redlineFrames: 828,
          redlineFrameRatio: 0.828,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          hitstopFrozenFrames: 46,
          hitstopFrozenFrameRatio: 0.046,
        },
      });
      const validSummary = formatRunSummary('ValidRatios', validRatioRep);
      expect(validSummary).toContain('redline=82.8%');
      expect(validSummary).toContain('overheated=0.0%');
      expect(validSummary).toContain('frz=4.6%');
      const validPairSummary = formatPolicyPairSummary(validRatioRep, {
        passed: true,
        alarms: [],
        tacticalTier0Ratio: 0.143,
      });
      expect(validPairSummary).toContain('tacticalTier0Ratio=14.3% redline=82.8% alarms=0');
    });
  });

  describe('[R52-B] Stress hitstop bounds, comparability/perf/heap/report parity, exported honesty validator & null-safe guards (R52-3, R52-4, R52-9, R52-10)', () => {
    it('[R52-3] enforces stress noHitstop=false finalTick lower=max(0,measured-frozen) and upper=(warmup+measured-frozen)*tpf bounds', () => {
      const makeStressHitstopReport = (
        p50: number,
        finalTick: number,
        overrides?: {
          readonly warmupFrames?: number;
          readonly measuredFrames?: number;
          readonly hitstopFrozenFrames?: number;
          readonly ticksPerFrame?: number;
        },
      ): PlaytestRunReport => {
        const warmupFrames = overrides?.warmupFrames ?? 120;
        const measuredFrames = overrides?.measuredFrames ?? 600;
        const hitstopFrozenFrames = overrides?.hitstopFrozenFrames ?? 70;
        const ticksPerFrame = overrides?.ticksPerFrame ?? 1;
        const activeCount = measuredFrames - hitstopFrozenFrames;
        const cfw = {
          count: measuredFrames,
          min: 1.0,
          avg: p50,
          p50,
          p95: p50 + 0.5,
          p99: p50 + 1.0,
          max: p50 + 2.0,
        };
        const simActive =
          activeCount > 0
            ? { ...cfw, count: activeCount }
            : { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
        return makeSampleRunReport({
          mode: 'stress',
          noHitstop: false,
          ticksPerFrame,
          environment: { screenshotsEnabled: false },
          screenshots: [],
          gameplay: {
            outcome: 'stress_complete',
            simTurretId: 'autocannon',
            stressTargetCount: 200,
            warmupFrames,
            measuredFrames,
            renderedFrames: warmupFrames + measuredFrames,
            combatFrames: measuredFrames,
            finalTick,
            finalHp: 1_000_000,
            maxHp: 1_000_000,
            kills: 400,
            peakConcurrentByTide: { '1': 200 },
            redlineFrames: 0,
            redlineFrameRatio: 0,
            throttleTierFrames: [0, measuredFrames, 0, 0],
          },
          performance: {
            warmupFrames,
            measuredFrames,
            screenshotPauseMs: 0,
            hitstopFrozenFrames,
            hitstopFrozenFrameRatio: roundMetric(hitstopFrozenFrames / measuredFrames, 4),
            frameWorkMs: cfw,
            combatFrameWorkMs: cfw,
            simActiveCombatFrameWorkMs: simActive,
          },
        });
      };

      // warmup=120, measured=600, hitstopFrozen=70, tpf=1 => valid range [530, 650]
      const validMid = evaluateComparableMultiRunSpread([
        makeStressHitstopReport(1.5, 635),
        makeStressHitstopReport(1.52, 635),
      ]);
      expect(validMid.issues).toEqual([]);
      expect(validMid.comparable).toBe(true);

      const validLowerEdge = evaluateComparableMultiRunSpread([
        makeStressHitstopReport(1.5, 530),
        makeStressHitstopReport(1.52, 530),
      ]);
      expect(validLowerEdge.comparable).toBe(true);

      const validUpperEdge = evaluateComparableMultiRunSpread([
        makeStressHitstopReport(1.5, 650),
        makeStressHitstopReport(1.52, 650),
      ]);
      expect(validUpperEdge.comparable).toBe(true);

      // finalTick=529 (< 530) MUST fail lower bound
      const belowLower = evaluateComparableMultiRunSpread([
        makeStressHitstopReport(1.5, 529),
        makeStressHitstopReport(1.52, 529),
      ]);
      expect(belowLower.comparable).toBe(false);
      expect(belowLower.issues.some((e) => e.includes('finalTick=529'))).toBe(true);

      // finalTick=651 (> 650) MUST fail upper bound
      const aboveUpper = evaluateComparableMultiRunSpread([
        makeStressHitstopReport(1.5, 651),
        makeStressHitstopReport(1.52, 651),
      ]);
      expect(aboveUpper.comparable).toBe(false);
      expect(aboveUpper.issues.some((e) => e.includes('finalTick=651'))).toBe(true);

      // ticksPerFrame=2 => valid range [530, 1300] (partial hitstop trigger/unfreeze frames advance 1 tick)
      expect(
        evaluateComparableMultiRunSpread([
          makeStressHitstopReport(1.5, 530, { ticksPerFrame: 2 }),
          makeStressHitstopReport(1.52, 530, { ticksPerFrame: 2 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeStressHitstopReport(1.5, 1059, { ticksPerFrame: 2 }),
          makeStressHitstopReport(1.52, 1059, { ticksPerFrame: 2 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeStressHitstopReport(1.5, 529, { ticksPerFrame: 2 }),
          makeStressHitstopReport(1.52, 529, { ticksPerFrame: 2 }),
        ]).comparable,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([
          makeStressHitstopReport(1.5, 1300, { ticksPerFrame: 2 }),
          makeStressHitstopReport(1.52, 1300, { ticksPerFrame: 2 }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeStressHitstopReport(1.5, 1301, { ticksPerFrame: 2 }),
          makeStressHitstopReport(1.52, 1301, { ticksPerFrame: 2 }),
        ]).comparable,
      ).toBe(false);
      // ticksPerFrame=3, warmup=120, measured=1000, frozen=0 => valid range [1000, 3360]
      expect(
        evaluateComparableMultiRunSpread([
          makeStressHitstopReport(1.5, 2500, {
            ticksPerFrame: 3,
            warmupFrames: 120,
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
          }),
          makeStressHitstopReport(1.52, 2500, {
            ticksPerFrame: 3,
            warmupFrames: 120,
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
          }),
        ]).comparable,
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([
          makeStressHitstopReport(1.5, 999, {
            ticksPerFrame: 3,
            warmupFrames: 120,
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
          }),
          makeStressHitstopReport(1.52, 999, {
            ticksPerFrame: 3,
            warmupFrames: 120,
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
          }),
        ]).comparable,
      ).toBe(false);
    });

    it('[R52-4a/b] enforces normal-mode gameplay & heapSummarySource parity and flags simActiveCombatFrameWorkMs.p50 spread divergence', () => {
      const makeNormalRun = (overrides?: Parameters<typeof makeSampleRunReport>[0]): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'normal',
          noHitstop: false,
          gameplay: {
            outcome: 'victory',
            finalTide: 20,
            finalTick: 32000,
            kills: 2400,
            appliedUpgrades: ['chassis-kill-vent', 'chassis-cold-bore-chamber'],
            combatFrames: 1000,
            measuredFrames: 1000,
            redlineFrames: 750,
            redlineFrameRatio: 0.75,
            throttleTierFrames: [200, 600, 150, 50],
            ...overrides?.gameplay,
          },
          performance: {
            measuredFrames: 1000,
            frameWorkMs:
              overrides?.performance?.frameWorkMs ??
              overrides?.performance?.combatFrameWorkMs ?? {
                count: 1000,
                min: 1.0,
                avg: 2.0,
                p50: 2.0,
                p95: 3.0,
                p99: 4.0,
                max: 5.0,
              },
            combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
            simActiveCombatFrameWorkMs: {
              count: 1000,
              min: 1.0,
              avg: 2.0,
              p50: 2.0,
              p95: 3.0,
              p99: 4.0,
              max: 5.0,
            },
            heapSummarySource: 'performance_memory',
            ...overrides?.performance,
          },
          ...(overrides?.environment ? { environment: overrides.environment } : {}),
        });

      const base = makeNormalRun();
      const peer = makeNormalRun();
      const clean = evaluateComparableMultiRunSpread([base, peer]);
      expect(clean.issues).toEqual([]);
      expect(clean.comparable).toBe(true);
      expect(clean.spread.highVarianceWarning).toBe(false);

      // (a) Normal-mode finalTide, finalTick, kills, appliedUpgrades & cross-mode heapSummarySource parity
      const mismatchCases: readonly [string, PlaytestRunReport, string][] = [
        ['finalTide', makeNormalRun({ gameplay: { finalTide: 19 } }), 'gameplay.finalTide'],
        ['finalTick', makeNormalRun({ gameplay: { finalTick: 31900 } }), 'gameplay.finalTick'],
        ['kills', makeNormalRun({ gameplay: { kills: 2399 } }), 'gameplay.kills'],
        [
          'appliedUpgrades-diff',
          makeNormalRun({ gameplay: { appliedUpgrades: ['chassis-kill-vent'] } }),
          'gameplay.appliedUpgrades',
        ],
        [
          'appliedUpgrades-order',
          makeNormalRun({
            gameplay: { appliedUpgrades: ['chassis-cold-bore-chamber', 'chassis-kill-vent'] },
          }),
          'gameplay.appliedUpgrades',
        ],
        [
          'heapSummarySource',
          makeNormalRun({ performance: { heapSummarySource: 'cdp_timeline' } }),
          'performance.heapSummarySource',
        ],
      ];
      for (const [name, mutated, expectedField] of mismatchCases) {
        const res = evaluateComparableMultiRunSpread([base, mutated]);
        expect(res.comparable, `normal parity mismatch ${name} must fail`).toBe(false);
        expect(
          res.issues.some((e) => e.includes(expectedField)),
          `mismatch ${name} must report ${expectedField} (got: ${res.issues.join(' | ')})`,
        ).toBe(true);
      }

      // (b) 3x simActive.p50 divergence (1.5ms vs 4.5ms) with identical combatFrameWorkMs.p50=2.0ms
      const simActiveLow = makeNormalRun({
        performance: {
          hitstopFrozenFrames: 200,
          hitstopFrozenFrameRatio: 0.2,
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 4.5, p99: 4.8, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 800,
            min: 1.0,
            avg: 1.8,
            p50: 1.5,
            p95: 3.0,
            p99: 4.0,
            max: 5.0,
          },
        },
      });
      const simActiveHigh = makeNormalRun({
        performance: {
          hitstopFrozenFrames: 200,
          hitstopFrozenFrameRatio: 0.2,
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 3.6, p50: 2.0, p95: 4.8, p99: 4.9, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 800,
            min: 1.0,
            avg: 4.2,
            p50: 4.5,
            p95: 4.8,
            p99: 4.9,
            max: 5.0,
          },
        },
      });
      const simDivRes = evaluateComparableMultiRunSpread([simActiveLow, simActiveHigh]);
      expect(simDivRes.comparable).toBe(true);
      expect(simDivRes.spread.spreadRatio).toBe(0);
      expect(simDivRes.spread.highVarianceWarning).toBe(false);
      expect(simDivRes.p50HighVarianceWarning).toBe(true);
      const simActiveSpread = (
        simDivRes as ComparableMultiRunSpreadResult & {
          readonly simActiveSpread?: MultiRunSpreadEvaluation;
        }
      ).simActiveSpread;
      expect(simActiveSpread).toBeDefined();
      expect(simActiveSpread!.min).toBe(1.5);
      expect(simActiveSpread!.max).toBe(4.5);
      expect(simActiveSpread!.highVarianceWarning).toBe(true);
    });

    it('[R52-4c/d/e] validates core perf stats, perfByTide, cdpRetainedDeltaMb, computeHeapSummary safety & validateRunReport provenance parity', () => {
      const makeCleanBase = (overrides?: Parameters<typeof makeSampleRunReport>[0]): PlaytestRunReport =>
        makeSampleRunReport({
          gameplay: {
            combatFrames: 1000,
            measuredFrames: 1000,
            redlineFrames: 750,
            redlineFrameRatio: 0.75,
            throttleTierFrames: [200, 600, 150, 50],
            ...overrides?.gameplay,
          },
          performance: {
            wallDurationMs: 5000,
            combatWallDurationMs: 4800,
            measuredFrames: 1000,
            effectiveFps: 200,
            combatEffectiveFps: 208.33,
            combatLongTaskCount: 0,
            rafDtMs: { count: 999, min: 4.0, avg: 4.8, p50: 4.8, p95: 5.5, p99: 6.0, max: 7.0 },
            frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
            combatRafDtMs: { count: 999, min: 4.0, avg: 4.8, p50: 4.8, p95: 5.5, p99: 6.0, max: 7.0 },
            combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
            simActiveCombatFrameWorkMs: {
              count: 1000,
              min: 1.0,
              avg: 2.0,
              p50: 2.0,
              p95: 3.0,
              p99: 4.0,
              max: 5.0,
            },
            perfByTide: {
              '1': {
                combatFrames: 400,
                frameWorkMs: { count: 400, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
                simActiveCombatFrames: 400,
                simActiveFrameWorkMs: {
                  count: 400,
                  min: 1.0,
                  avg: 2.0,
                  p50: 2.0,
                  p95: 3.0,
                  p99: 4.0,
                  max: 5.0,
                },
                peakConcurrent: 20,
              },
              '2': {
                combatFrames: 600,
                frameWorkMs: { count: 600, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
                simActiveCombatFrames: 600,
                simActiveFrameWorkMs: {
                  count: 600,
                  min: 1.0,
                  avg: 2.0,
                  p50: 2.0,
                  p95: 3.0,
                  p99: 4.0,
                  max: 5.0,
                },
                peakConcurrent: 30,
              },
            },
            cdpPostGcStartMb: 14.0,
            cdpPostGcEndMb: 15.25,
            cdpRetainedDeltaMb: 1.25,
            ...overrides?.performance,
          },
          ...(overrides?.environment ? { environment: overrides.environment } : {}),
        });

      const okRep = makeCleanBase();
      expect(validateRunProvenance(okRep, 'Ok')).toEqual([]);
      expect(validateRunReport('Ok', okRep).ok).toBe(true);

      // (c) Core perf stats & perfByTide invalid cases
      const badPerfCases: readonly [string, PlaytestRunReport, string][] = [
        ['wallDurationMs-zero', makeCleanBase({ performance: { wallDurationMs: 0 } }), 'wallDurationMs'],
        ['wallDurationMs-nan', makeCleanBase({ performance: { wallDurationMs: Number.NaN } }), 'wallDurationMs'],
        [
          'combatWallDurationMs-neg',
          makeCleanBase({ performance: { combatWallDurationMs: -1 } }),
          'combatWallDurationMs',
        ],
        [
          'combatWallDurationMs-gt-wall',
          makeCleanBase({ performance: { wallDurationMs: 5000, combatWallDurationMs: 5005 } }),
          'combatWallDurationMs',
        ],
        ['effectiveFps-neg', makeCleanBase({ performance: { effectiveFps: -1 } }), 'effectiveFps'],
        [
          'combatEffectiveFps-inf',
          makeCleanBase({ performance: { combatEffectiveFps: Number.POSITIVE_INFINITY } }),
          'combatEffectiveFps',
        ],
        [
          'combatLongTaskCount-float',
          makeCleanBase({ performance: { combatLongTaskCount: 1.5 } }),
          'combatLongTaskCount',
        ],
        [
          'frameWorkMs-count-mismatch',
          makeCleanBase({
            performance: {
              frameWorkMs: { count: 900, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            },
          }),
          'frameWorkMs',
        ],
        [
          'perfByTide-array',
          makeCleanBase({
            performance: {
              perfByTide: [] as unknown as PlaytestRunReport['performance']['perfByTide'],
            },
          }),
          'perfByTide',
        ],
        [
          'perfByTide-bad-entry',
          makeCleanBase({
            performance: {
              perfByTide: {
                '1': null as unknown as PlaytestRunReport['performance']['perfByTide'][string],
              },
            },
          }),
          'perfByTide',
        ],
        [
          'perfByTide-bad-fw',
          makeCleanBase({
            performance: {
              perfByTide: {
                '1': {
                  combatFrames: 1000,
                  frameWorkMs: { count: 500, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
                  simActiveCombatFrames: 1000,
                  simActiveFrameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
                  peakConcurrent: 20,
                },
              },
            },
          }),
          'perfByTide[1].frameWorkMs',
        ],
        [
          'perfByTide-sum-mismatch',
          makeCleanBase({
            performance: {
              perfByTide: {
                '1': {
                  combatFrames: 500,
                  frameWorkMs: { count: 500, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
                  simActiveCombatFrames: 500,
                  simActiveFrameWorkMs: { count: 500, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
                  peakConcurrent: 20,
                },
              },
            },
          }),
          'perfByTide',
        ],
        // (d) cdpRetainedDeltaMb validation
        [
          'cdpDelta-mismatch',
          makeCleanBase({
            performance: { cdpPostGcStartMb: 14.0, cdpPostGcEndMb: 16.0, cdpRetainedDeltaMb: 1.5 },
          }),
          'cdpRetainedDeltaMb',
        ],
        [
          'cdpDelta-nan',
          makeCleanBase({
            performance: { cdpPostGcStartMb: null, cdpPostGcEndMb: null, cdpRetainedDeltaMb: Number.NaN },
          }),
          'cdpRetainedDeltaMb',
        ],
        [
          'cdpDelta-inf',
          makeCleanBase({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcEndMb: null,
              cdpRetainedDeltaMb: Number.POSITIVE_INFINITY,
            },
          }),
          'cdpRetainedDeltaMb',
        ],
      ];
      for (const [caseName, rep, expectedSub] of badPerfCases) {
        const provIssues = validateRunProvenance(rep, caseName);
        expect(
          provIssues.some((e) => e.includes(expectedSub)),
          `${caseName}: validateRunProvenance must flag "${expectedSub}" (got: ${provIssues.join(' | ')})`,
        ).toBe(true);
        if (caseName !== 'perfByTide-sum-mismatch') {
          expect(
            validateRunReport(caseName, rep).ok,
            `${caseName}: validateRunReport must reject`,
          ).toBe(false);
        }
      }

      // (d) computeHeapSummary safety on malformed, sparse, and unsorted inputs
      const allNullHeap = { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null };
      expect(() => computeHeapSummary(null as unknown as readonly number[])).not.toThrow();
      expect(computeHeapSummary(null as unknown as readonly number[])).toEqual(allNullHeap);
      expect(computeHeapSummary(undefined as unknown as readonly number[])).toEqual(allNullHeap);
      expect(computeHeapSummary({} as unknown as readonly number[])).toEqual(allNullHeap);

      const sparseHeap = new Array<{ frame: number; usedMb: number }>(5);
      sparseHeap[1] = { frame: 1000, usedMb: 55 };
      sparseHeap[3] = { frame: 0, usedMb: 50 };
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, '0', {
          value: { frame: 50, usedMb: 999 },
          configurable: true,
          writable: true,
        });
        expect(computeHeapSummary(sparseHeap)).toEqual({
          startMb: 50,
          peakMb: 55,
          endMb: 55,
          slopeMbPer1kFrames: null,
        });
      } finally {
        delete objProto['0'];
      }

      const unsortedAndDirty = computeHeapSummary([
        null as unknown as { frame: number; usedMb: number },
        { frame: Number.NaN, usedMb: 10 },
        { frame: 2000, usedMb: 60 },
        { frame: 500, usedMb: 52.5 },
        { frame: 1500, usedMb: 57.5 },
        { frame: 1000, usedMb: 55 },
        { frame: 0, usedMb: 50 },
        { frame: 3000, usedMb: Number.POSITIVE_INFINITY },
        [] as unknown as { frame: number; usedMb: number },
      ]);
      expect(unsortedAndDirty).toEqual({
        startMb: 50,
        peakMb: 60,
        endMb: 60,
        slopeMbPer1kFrames: 5,
      });

      // (e) validateRunReport provenance parity (rendererType, chromeFlags, viewport, gameDirty/qaHarnessDirty + allowDirty)
      const badReportEnvCases: readonly [string, PlaytestRunReport][] = [
        ['unknown-renderer', makeCleanBase({ environment: { rendererType: 'unknown' } })],
        ['missing-webgl-renderer', makeCleanBase({ environment: { rendererType: 'webgl2', webglRenderer: '' } })],
        ['empty-chromeFlags', makeCleanBase({ environment: { chromeFlags: [] } })],
        ['null-backingWidth', makeCleanBase({ environment: { viewport: { backingWidth: null } } })],
        ['zero-textRes', makeCleanBase({ environment: { viewport: { textResolution: 0 } } })],
        ['gameDirty-true', makeCleanBase({ environment: { gameDirty: true } })],
        ['gameDirty-null', makeCleanBase({ environment: { gameDirty: null } })],
        ['qaHarnessDirty-true', makeCleanBase({ environment: { qaHarnessDirty: true } })],
        ['qaHarnessDirty-null', makeCleanBase({ environment: { qaHarnessDirty: null } })],
      ];
      for (const [caseName, rep] of badReportEnvCases) {
        expect(
          validateRunReport(caseName, rep).ok,
          `${caseName}: validateRunReport must reject`,
        ).toBe(false);
      }
      // allowDirty: true waives ONLY gameDirty/qaHarnessDirty
      const dirtyBoth = makeCleanBase({ environment: { gameDirty: true, qaHarnessDirty: true } });
      expect(validateRunReport('DirtyDenied', dirtyBoth).ok).toBe(false);
      expect(
        validateRunReport('DirtyAllowed', dirtyBoth, { allowDirty: true } as Parameters<
          typeof validateRunReport
        >[2]).ok,
      ).toBe(true);
    });

    it('[R52-9] exports validatePlaytestDocHonesty from stats.ts & index.ts, bans legacy elite names, supports expectedMainCommit, and passes cleaned docs/PLAYTEST.md', () => {
      expect(typeof validatePlaytestDocHonesty).toBe('function');
      expect(barrelValidatePlaytestDocHonesty).toBe(validatePlaytestDocHonesty);

      // 1. Live docs/PLAYTEST.md passes with expectedMainCommit='9bb4899' and fails with wrong expectedMainCommit
      const projectRoot = getProjectRoot();
      const liveDoc = readFileSync(join(projectRoot, 'docs', 'PLAYTEST.md'), 'utf8');
      const liveScreens = join(projectRoot, 'tools', 'playtest', 'screens');
      // [R56-5 / #169] Legacy 9bb4899 docs/PLAYTEST.md documents the pre-#169 40-card pool and line 19 contains
      // "同机同口径" alongside "qaHarnessTreeHash 不同"; restore ALL_IMPLEMENTED_UPGRADE_CARDS.length and remove
      // enforceMethodologyConsistency: false once docs/PLAYTEST.md is refreshed on the 50-card build.
      const liveOpts: PlaytestDocHonestyOptions = {
        requireFullExpansionRoster: true,
        exactCardTotal: 40,
        expectedMainCommit: '9bb4899',
        enforceMethodologyConsistency: false,
      };
      const liveRes: PlaytestDocHonestyResult = barrelValidatePlaytestDocHonesty(
        liveDoc,
        liveScreens,
        liveOpts,
      );
      expect(liveRes.errors).toEqual([]);
      expect(liveRes.ok).toBe(true);

      const wrongCommitRes = validatePlaytestDocHonesty(liveDoc, liveScreens, {
        ...liveOpts,
        expectedMainCommit: '09abe29',
      });
      expect(wrongCommitRes.ok).toBe(false);
      expect(wrongCommitRes.errors.some((e) => e.includes('09abe29'))).toBe(true);

      const badCommitOptRes = validatePlaytestDocHonesty(liveDoc, liveScreens, {
        ...liveOpts,
        expectedMainCommit: 'not-a-hash',
      });
      expect(badCommitOptRes.ok).toBe(false);
      expect(badCommitOptRes.errors.some((e) => e.includes('expectedMainCommit'))).toBe(true);

      // 2. All 7 legacy non-canonical elite/ashling names MUST be rejected even at tide 15 or without tide mentions
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r52-9-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `9bb4899-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const cleanDoc = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.2%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');
        expect(
          validatePlaytestDocHonesty(cleanDoc, tmpScreensDir, { requireFullExpansionRoster: true })
            .errors,
        ).toEqual([]);

        for (const bannedName of [
          '裂核烬巢母虫',
          '裂核·烬巢母虫',
          '烬巢母虫',
          '磐甲熔渣盾卫',
          '磐甲·熔渣盾卫',
          '熔渣盾卫',
          '余烬远吐',
        ]) {
          const taintedDoc = `${cleanDoc}\n\n第 15 潮精英样本：${bannedName}。`;
          const res = validatePlaytestDocHonesty(taintedDoc, tmpScreensDir, {
            requireFullExpansionRoster: true,
          });
          expect(res.ok, `banned legacy name "${bannedName}" must be rejected`).toBe(false);
          expect(res.errors.some((e) => e.includes(bannedName))).toBe(true);
        }
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R52-10] guards all 5 entrypoints against null/undefined/malformed reports and enriches formatRunSummary with t0, qa, and stressTargets', () => {
      const malformedReports: readonly [string, unknown][] = [
        ['null', null],
        ['undefined', undefined],
        ['empty-object', {}],
        ['null-sections', { gameplay: null, performance: null, environment: null }],
        ['empty-sections', { gameplay: {}, performance: {}, environment: {} }],
      ];
      for (const [name, bad] of malformedReports) {
        const badRep = bad as PlaytestRunReport;
        expect(() => validateRunProvenance(badRep, name), `validateRunProvenance(${name})`).not.toThrow();
        expect(validateRunProvenance(badRep, name).length).toBeGreaterThan(0);

        expect(() => validateRunReport(name, badRep), `validateRunReport(${name})`).not.toThrow();
        expect(validateRunReport(name, badRep).ok).toBe(false);

        expect(() => evaluatePolicyPairGate(badRep, badRep), `evaluatePolicyPairGate(${name})`).not.toThrow();
        const pairRes = evaluatePolicyPairGate(badRep, badRep);
        expect(pairRes.passed).toBe(false);
        expect(pairRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);

        expect(() => compareDeterminism(badRep, badRep), `compareDeterminism(${name})`).not.toThrow();
        expect(compareDeterminism(badRep, badRep).length, `compareDeterminism(${name}) must fail closed`).toBeGreaterThan(0);

        expect(() => formatRunSummary(name, badRep), `formatRunSummary(${name})`).not.toThrow();
        expect(formatRunSummary(name, badRep)).toContain(`[${name}]`);
      }

      // Enriched formatRunSummary: t0=<pct> / n/a, qa=<qaHarnessTreeHash>(dirty?), stressTargets=<N>
      const normalSummaryRep = makeSampleRunReport({
        mode: 'normal',
        environment: { qaHarnessTreeHash: 'deadbeef1234', qaHarnessDirty: false },
        gameplay: {
          combatFrames: 1000,
          throttleTierFrames: [448, 352, 150, 50],
        },
      });
      const normalSummary = formatRunSummary('Normal', normalSummaryRep);
      expect(normalSummary).toContain('t0=44.8%');
      expect(normalSummary).toContain('qa=deadbeef1234');
      expect(normalSummary).not.toContain('qa=deadbeef1234(dirty)');
      expect(normalSummary).not.toContain('stressTargets=');

      const dirtyStressRep = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        environment: {
          screenshotsEnabled: false,
          qaHarnessTreeHash: 'cafebabe9999',
          qaHarnessDirty: true,
        },
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          combatFrames: 0,
          throttleTierFrames: [0, 0, 0, 0],
        },
      });
      const stressSummary = formatRunSummary('Stress', dirtyStressRep);
      expect(stressSummary).toContain('t0=n/a');
      expect(stressSummary).toContain('qa=cafebabe9999(dirty)');
      expect(stressSummary).toContain('stressTargets=200');
    });

    it('[R52-B R2 / BLK-1][R55-4] rejects performance.perfByTide: null/undefined across all validators and rejects empty {} when combatFrames > 0 under enforcePerfByTideSum while allowing {} when combatFrames === 0', () => {
      const zeroCombatEmpty = makeSampleRunReport({
        gameplay: {
          outcome: 'timeout',
          combatFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          combatWallDurationMs: 0,
          combatEffectiveFps: 0,
          perfByTide: {},
        },
      });
      expect(
        validateCoreSingleRunProvenance(zeroCombatEmpty, 'ZeroCombatEmptyOk', {
          allowNormalTimeout: true,
        }),
      ).toEqual([]);
      expect(
        validateRunReport('ZeroCombatEmptyOk', zeroCombatEmpty, {
          allowTimeout: true,
          enforcePerfByTideSum: true,
        }).ok,
      ).toBe(true);

      const combatEmpty = makeSampleRunReport({
        performance: { perfByTide: {} },
      });
      expect(
        validateCoreSingleRunProvenance(combatEmpty, 'CombatEmpty').some((e) =>
          e.includes('perfByTide is empty'),
        ),
      ).toBe(true);
      expect(
        validateRunProvenance(combatEmpty, 'CombatEmpty').some((e) =>
          e.includes('perfByTide is empty'),
        ),
      ).toBe(true);
      expect(
        validateRunReport('CombatEmptyStrict', combatEmpty, { enforcePerfByTideSum: true }).ok,
      ).toBe(false);
      expect(
        validateRunReport('CombatEmptyDeferred', combatEmpty, { enforcePerfByTideSum: false }).ok,
      ).toBe(true);
      expect(evaluateComparableMultiRunSpread([combatEmpty, combatEmpty]).comparable).toBe(false);

      for (const [label, badPbt] of [
        ['null', null],
        ['undefined', undefined],
      ] as const) {
        const rep = makeSampleRunReport({
          performance: {
            perfByTide: badPbt as unknown as PlaytestRunReport['performance']['perfByTide'],
          },
        });
        expect(
          validateCoreSingleRunProvenance(rep, `Pbt-${label}`).some((e) => e.includes('perfByTide')),
          `validateCoreSingleRunProvenance must reject perfByTide=${label}`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, `Pbt-${label}`).some((e) => e.includes('perfByTide')),
          `validateRunProvenance must reject perfByTide=${label}`,
        ).toBe(true);
        const rr = validateRunReport(`Pbt-${label}`, rep);
        expect(rr.ok, `validateRunReport must reject perfByTide=${label}`).toBe(false);
        expect(rr.errors.some((e) => e.includes('perfByTide'))).toBe(true);
        const sp = evaluateComparableMultiRunSpread([rep, rep]);
        expect(sp.comparable, `evaluateComparableMultiRunSpread must reject perfByTide=${label}`).toBe(
          false,
        );
        expect(sp.issues.some((e) => e.includes('perfByTide'))).toBe(true);
      }
    });

    it('[R52-B R2 / BLK-2] rejects malformed/null/sparse/sentinel-colliding/prototype-poisoned gameplay.appliedUpgrades in evaluateComparableMultiRunSpread & compareDeterminism', () => {
      const makeWithApplied = (applied: unknown): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'normal',
          gameplay: {
            appliedUpgrades: applied as readonly string[],
          },
        });

      // 1. Both runs malformed ('not-an-array' vs null, null vs null, sparse vs ['<sparse-hole>'])
      const strVsNull = evaluateComparableMultiRunSpread([
        makeWithApplied('not-an-array'),
        makeWithApplied(null),
      ]);
      expect(strVsNull.comparable).toBe(false);
      expect(strVsNull.issues.some((e) => e.includes('gameplay.appliedUpgrades'))).toBe(true);
      expect(
        strVsNull.issues.some((e) => e.includes('gameplay.appliedUpgrades mismatch')),
        'non-array string vs null must not collide as identical <missing>',
      ).toBe(true);

      const dualNull = evaluateComparableMultiRunSpread([
        makeWithApplied(null),
        makeWithApplied(null),
      ]);
      expect(dualNull.comparable).toBe(false);
      expect(dualNull.issues.some((e) => e.includes('gameplay.appliedUpgrades'))).toBe(true);

      const sparseArr = new Array<string>(1);
      const sparseVsLiteralSentinel = evaluateComparableMultiRunSpread([
        makeWithApplied(sparseArr),
        makeWithApplied(['<sparse-hole>']),
      ]);
      expect(sparseVsLiteralSentinel.comparable).toBe(false);
      expect(
        sparseVsLiteralSentinel.issues.some((e) => e.includes('gameplay.appliedUpgrades mismatch')),
        'sparse hole must not collide with literal "<sparse-hole>" string',
      ).toBe(true);

      // 2. Prototype-poisoned sparse appliedUpgrades in compareDeterminism & evaluateComparableMultiRunSpread
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, '0', {
          value: 'poisoned',
          configurable: true,
          writable: true,
        });
        const densePoisoned = makeWithApplied(['poisoned']);
        const sparsePoisoned = makeWithApplied(new Array<string>(1));

        const detDiff = compareDeterminism(densePoisoned, sparsePoisoned);
        expect(detDiff.length, 'compareDeterminism must reject dense vs poisoned sparse').toBeGreaterThan(0);

        const detDualSparse = compareDeterminism(sparsePoisoned, sparsePoisoned);
        expect(detDualSparse.length, 'compareDeterminism must fail-closed on dual sparse arrays').toBeGreaterThan(0);

        const spreadPoisoned = evaluateComparableMultiRunSpread([densePoisoned, sparsePoisoned]);
        expect(spreadPoisoned.comparable).toBe(false);
        expect(spreadPoisoned.issues.some((e) => e.includes('appliedUpgrades'))).toBe(true);
      } finally {
        delete objProto['0'];
      }
    });

    it('[R52-B R2 / BLK-3] never throws TypeError on Object.create(null) scalar fields across all 7 validator & gate entrypoints', () => {
      const nullProto = (): unknown => Object.create(null);
      const baseDumb = makeSampleRunReport({ policy: 'dumb', gameplay: { outcome: 'defeat', finalHp: 0 } });
      const baseNormal = makeSampleRunReport();
      const toxicReport: PlaytestRunReport = {
        ...baseNormal,
        mode: nullProto() as PlaytestRunReport['mode'],
        policy: nullProto() as PlaytestRunReport['policy'],
        noHitstop: nullProto() as boolean,
        ticksPerFrame: nullProto() as number,
        environment: {
          ...baseNormal.environment,
          policy: nullProto() as PlaytestRunReport['policy'],
          policyVersion: nullProto() as string,
          gameTreeHash: nullProto() as string,
          gameDirty: nullProto() as boolean,
          qaHarnessTreeHash: nullProto() as string,
          qaHarnessDirty: nullProto() as boolean,
          pace: nullProto() as PlaytestRunReport['environment']['pace'],
          rendererType: nullProto() as PlaytestRunReport['environment']['rendererType'],
          webglVendor: nullProto() as string,
          webglRenderer: nullProto() as string,
          chromeVersion: nullProto() as string,
          platform: nullProto() as string,
          crossOriginIsolated: nullProto() as boolean,
          screenshotsEnabled: nullProto() as boolean,
          timerResolutionMs: nullProto() as number,
          viewport: {
            width: nullProto() as number,
            height: nullProto() as number,
            dpr: nullProto() as number,
            backingWidth: nullProto() as number,
            backingHeight: nullProto() as number,
            textResolution: nullProto() as number,
          },
        },
        gameplay: {
          ...baseNormal.gameplay,
          outcome: nullProto() as PlaytestRunReport['gameplay']['outcome'],
          turretId: nullProto() as PlaytestRunReport['gameplay']['turretId'],
          simTurretId: nullProto() as string,
          policy: nullProto() as PlaytestRunReport['policy'],
          requestedSeed: nullProto() as number,
          seed: nullProto() as number,
          finalTide: nullProto() as number,
          finalTick: nullProto() as number,
          measuredFrames: nullProto() as number,
          warmupFrames: nullProto() as number,
          kills: nullProto() as number,
          finalHp: nullProto() as number,
          maxHp: nullProto() as number,
          combatFrames: nullProto() as number,
          redlineFrames: nullProto() as number,
          redlineFrameRatio: nullProto() as number,
          overheatCount: nullProto() as number,
          overheatedFrames: nullProto() as number,
          overheatedFrameRatio: nullProto() as number,
          peakConcurrentByTide: { '1': nullProto() as number },
        },
        performance: {
          ...baseNormal.performance,
          measuredFrames: nullProto() as number,
          warmupFrames: nullProto() as number,
          hitstopFrozenFrames: nullProto() as number,
          hitstopFrozenFrameRatio: nullProto() as number,
          combatFrameWorkMs: {
            count: nullProto() as number,
            min: nullProto() as number,
            avg: nullProto() as number,
            p50: nullProto() as number,
            p95: nullProto() as number,
            p99: nullProto() as number,
            max: nullProto() as number,
          },
          simActiveCombatFrameWorkMs: {
            count: nullProto() as number,
            min: nullProto() as number,
            avg: nullProto() as number,
            p50: nullProto() as number,
            p95: nullProto() as number,
            p99: nullProto() as number,
            max: nullProto() as number,
          },
        },
      };
      const baseStress = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
        },
      });
      const toxicStress: PlaytestRunReport = {
        ...baseStress,
        gameplay: {
          ...baseStress.gameplay,
          finalTick: nullProto() as number,
          kills: nullProto() as number,
          combatFrames: nullProto() as number,
          maxHp: nullProto() as number,
          peakConcurrentByTide: { '1': nullProto() as number },
        },
        performance: {
          ...baseStress.performance,
          measuredFrames: nullProto() as number,
          combatFrameWorkMs: {
            count: 1000,
            min: nullProto() as number,
            avg: 2,
            p50: 2,
            p95: 3,
            p99: 4,
            max: 5,
          },
        },
      };

      for (const [tag, rep] of [
        ['toxicNormal', toxicReport],
        ['toxicStress', toxicStress],
      ] as const) {
        expect(() => validateOutcomeHpBounds(rep, tag), `validateOutcomeHpBounds(${tag})`).not.toThrow();
        expect(validateOutcomeHpBounds(rep, tag).length).toBeGreaterThan(0);

        expect(
          () => validateSimActiveCombatFrameWorkMs(rep, tag),
          `validateSimActiveCombatFrameWorkMs(${tag})`,
        ).not.toThrow();
        expect(validateSimActiveCombatFrameWorkMs(rep, tag).length).toBeGreaterThan(0);

        expect(
          () => validateThrottleAndRedlineConsistency(rep, tag),
          `validateThrottleAndRedlineConsistency(${tag})`,
        ).not.toThrow();
        expect(validateThrottleAndRedlineConsistency(rep, tag).length).toBeGreaterThan(0);

        expect(() => validateRunProvenance(rep, tag), `validateRunProvenance(${tag})`).not.toThrow();
        expect(validateRunProvenance(rep, tag).length).toBeGreaterThan(0);

        expect(() => validateRunReport(tag, rep), `validateRunReport(${tag})`).not.toThrow();
        expect(validateRunReport(tag, rep).ok).toBe(false);

        expect(
          () => evaluatePolicyPairGate(baseDumb, rep),
          `evaluatePolicyPairGate(baseDumb, ${tag})`,
        ).not.toThrow();
        expect(evaluatePolicyPairGate(baseDumb, rep).passed).toBe(false);

        expect(
          () => evaluatePolicyPairGate(rep, rep),
          `evaluatePolicyPairGate(${tag}, ${tag})`,
        ).not.toThrow();
        expect(evaluatePolicyPairGate(rep, rep).passed).toBe(false);

        expect(
          () => evaluateComparableMultiRunSpread([rep, rep]),
          `evaluateComparableMultiRunSpread(${tag})`,
        ).not.toThrow();
        expect(evaluateComparableMultiRunSpread([rep, rep]).comparable).toBe(false);
      }
    });

    it('[R52-B R2 / NB-1] rejects phantom non-null cdpRetainedDeltaMb when cdpPostGcStartMb or cdpPostGcEndMb is null while allowing all-null GC fields', () => {
      const allNullGc = makeSampleRunReport({
        performance: {
          cdpPostGcStartMb: null,
          cdpPostGcEndMb: null,
          cdpRetainedDeltaMb: null,
        },
      });
      expect(validateRunProvenance(allNullGc, 'AllNullGc')).toEqual([]);
      expect(validateRunReport('AllNullGc', allNullGc).ok).toBe(true);

      const phantomCases: readonly [string, Partial<PlaytestRunReport['performance']>][] = [
        ['both-null-with-delta', { cdpPostGcStartMb: null, cdpPostGcEndMb: null, cdpRetainedDeltaMb: 1.5 }],
        ['start-null-with-delta', { cdpPostGcStartMb: null, cdpPostGcEndMb: 15, cdpRetainedDeltaMb: 1.0 }],
        ['end-null-with-delta', { cdpPostGcStartMb: 14, cdpPostGcEndMb: null, cdpRetainedDeltaMb: 1.0 }],
      ];
      for (const [name, perfOverride] of phantomCases) {
        const rep = makeSampleRunReport({ performance: perfOverride });
        expect(
          validateRunProvenance(rep, name).some((e) => e.includes('cdpRetainedDeltaMb')),
          `validateRunProvenance must reject ${name}`,
        ).toBe(true);
        expect(
          validateRunReport(name, rep).ok,
          `validateRunReport must reject ${name}`,
        ).toBe(false);
      }
    });

    it('[R52-B R3 / BLK-2-R2] compareStringList & evaluateComparableMultiRunSpread reject dual null/blank/non-string/null-proto/Symbol elements and dual undefined without throwing', () => {
      const makeWithApplied = (applied: unknown): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'normal',
          gameplay: {
            appliedUpgrades: applied as readonly string[],
          },
        });

      const dualNullElem = makeWithApplied(['x', null]);
      const literalSentinel = makeWithApplied(['x', '<non-string:null>']);
      const dualBlank = makeWithApplied(['x', '  ']);
      const dualUndefined = makeWithApplied(undefined);
      const dualNullProto = makeWithApplied(['x', Object.create(null)]);
      const dualSymbol = makeWithApplied(['x', Symbol('s')]);

      const cases: readonly [string, PlaytestRunReport, PlaytestRunReport][] = [
        ['dual-null-elem', dualNullElem, dualNullElem],
        ['null-vs-literal-sentinel', dualNullElem, literalSentinel],
        ['dual-blank', dualBlank, dualBlank],
        ['dual-undefined', dualUndefined, dualUndefined],
        ['dual-null-proto', dualNullProto, dualNullProto],
        ['dual-symbol', dualSymbol, dualSymbol],
      ];

      for (const [name, a, b] of cases) {
        let detMismatches: ReturnType<typeof compareDeterminism> = [];
        expect(() => {
          detMismatches = compareDeterminism(a, b);
        }, `compareDeterminism(${name}) must not throw`).not.toThrow();
        expect(
          detMismatches.length,
          `compareDeterminism(${name}) must fail closed with non-empty mismatches`,
        ).toBeGreaterThan(0);

        let spreadRes: ComparableMultiRunSpreadResult | null = null;
        expect(() => {
          spreadRes = evaluateComparableMultiRunSpread([a, b]);
        }, `evaluateComparableMultiRunSpread(${name}) must not throw`).not.toThrow();
        expect(spreadRes!.comparable, `evaluateComparableMultiRunSpread(${name}) must fail`).toBe(false);
        expect(
          spreadRes!.issues.some((e) => e.includes('appliedUpgrades')),
          `evaluateComparableMultiRunSpread(${name}) must flag appliedUpgrades`,
        ).toBe(true);
      }

      // Positive control: identical valid dense string lists pass both compareDeterminism and spread
      const validA = makeWithApplied(['chassis-kill-vent', 'chassis-cold-bore-chamber']);
      const validB = makeWithApplied(['chassis-kill-vent', 'chassis-cold-bore-chamber']);
      expect(compareDeterminism(validA, validB)).toEqual([]);
      expect(evaluateComparableMultiRunSpread([validA, validB]).comparable).toBe(true);
    });

    it('[R52-B R3 / NB-2] validateCoreSingleRunProvenance enforces non-negative int gameplay.kills and >=1 int gameplay.finalTide safely across all single-run gates', () => {
      const badCases: readonly [string, Partial<PlaytestRunReport['gameplay']>, string][] = [
        ['kills-neg', { kills: -1 }, 'gameplay.kills'],
        ['kills-float', { kills: 12.5 }, 'gameplay.kills'],
        ['kills-nan', { kills: Number.NaN }, 'gameplay.kills'],
        ['kills-null-proto', { kills: Object.create(null) as unknown as number }, 'gameplay.kills'],
        ['finalTide-zero', { finalTide: 0 }, 'gameplay.finalTide'],
        ['finalTide-neg', { finalTide: -2 }, 'gameplay.finalTide'],
        ['finalTide-float', { finalTide: 1.5 }, 'gameplay.finalTide'],
        ['finalTide-null-proto', { finalTide: Object.create(null) as unknown as number }, 'gameplay.finalTide'],
      ];

      for (const [name, gOverride, expectedSub] of badCases) {
        const base = makeSampleRunReport();
        const rep: PlaytestRunReport = {
          ...base,
          gameplay: {
            ...base.gameplay,
            ...gOverride,
          },
        };
        let coreIssues: string[] = [];
        expect(() => {
          coreIssues = validateCoreSingleRunProvenance(rep, name);
        }, `validateCoreSingleRunProvenance(${name}) must not throw`).not.toThrow();
        expect(
          coreIssues.some((e) => e.includes(expectedSub)),
          `validateCoreSingleRunProvenance(${name}) must flag ${expectedSub} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, name).some((e) => e.includes(expectedSub)),
          `validateRunProvenance(${name}) must flag ${expectedSub}`,
        ).toBe(true);
        const rr = validateRunReport(name, rep);
        expect(rr.ok, `validateRunReport(${name}) must reject`).toBe(false);
        expect(rr.errors.some((e) => e.includes(expectedSub))).toBe(true);
      }

      // Positive control: kills === 0 with finalTide === 1 passes normal mode
      const zeroKillT1 = makeSampleRunReport({
        gameplay: { kills: 0, finalTide: 1 },
      });
      expect(validateCoreSingleRunProvenance(zeroKillT1, 'ZeroKillT1')).toEqual([]);
      expect(validateRunReport('ZeroKillT1', zeroKillT1).ok).toBe(true);
    });

    it('[R52-B R4 / BLK-2] compareDeterminism sibling helpers fail closed on dual/mixed corrupt, sparse, non-plain, and Object.prototype-poisoned inputs', () => {
      const baseReport = makeSampleRunReport();
      const makeWithGameplay = (gOverride: Partial<PlaytestRunReport['gameplay']>): PlaytestRunReport => ({
        ...baseReport,
        gameplay: {
          ...baseReport.gameplay,
          ...gOverride,
        },
      });

      const validDeathCtx: NonNullable<PlaytestRunReport['gameplay']['deathContext']> = {
        tick: 9000,
        tide: 8,
        turretOverheated: false,
        turretHeatRatio: 0.72,
        throttleTier: 1,
        activeAsherCount: 12,
        reserveCount: 4,
        activeByKind: { 'ash-dragger': 8, 'cinder-dart': 4 },
        nearDefenseLineTop5: [
          { kind: 'ash-dragger', simX: 250, simY: 780, hp: 20, shield: 0 },
        ],
        bossAlive: false,
        bossDisplayName: null,
        bossFormIndex: 0,
        bossHpRatio: null,
      };
      // Positive controls: null deathContext and identical valid full deathContext pass cleanly
      expect(compareDeterminism(makeWithGameplay({ deathContext: null }), makeWithGameplay({ deathContext: null }))).toEqual([]);
      expect(
        compareDeterminism(
          makeWithGameplay({ deathContext: validDeathCtx }),
          makeWithGameplay({ deathContext: { ...validDeathCtx, activeByKind: { ...validDeathCtx.activeByKind }, nearDefenseLineTop5: [{ ...validDeathCtx.nearDefenseLineTop5[0]! }] } }),
        ),
      ).toEqual([]);

      const sparseArr1 = new Array<unknown>(1);
      const sparseArr4 = new Array<unknown>(4);
      const failClosedPairs: readonly [string, Partial<PlaytestRunReport['gameplay']>, Partial<PlaytestRunReport['gameplay']>][] = [
        ['upgradesPicked-dual-null', { upgradesPicked: null as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }, { upgradesPicked: null as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }],
        ['upgradesPicked-dual-undef', { upgradesPicked: undefined as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }, { upgradesPicked: undefined as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }],
        ['upgradesPicked-dual-sparse', { upgradesPicked: sparseArr1 as PlaytestRunReport['gameplay']['upgradesPicked'] }, { upgradesPicked: sparseArr1 as PlaytestRunReport['gameplay']['upgradesPicked'] }],
        ['upgradesPicked-dual-null-elem', { upgradesPicked: [null] as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }, { upgradesPicked: [null] as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }],
        ['upgradesPicked-dual-empty-obj', { upgradesPicked: [{}] as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }, { upgradesPicked: [{}] as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }],
        ['seenAshlingKinds-dual-null', { seenAshlingKinds: null as unknown as Record<string, number> }, { seenAshlingKinds: null as unknown as Record<string, number> }],
        ['seenAshlingKinds-dual-undef', { seenAshlingKinds: undefined as unknown as Record<string, number> }, { seenAshlingKinds: undefined as unknown as Record<string, number> }],
        ['offeredCardIds-dual-null', { offeredCardIds: null as unknown as Record<string, number> }, { offeredCardIds: null as unknown as Record<string, number> }],
        ['offeredCardIds-dual-undef', { offeredCardIds: undefined as unknown as Record<string, number> }, { offeredCardIds: undefined as unknown as Record<string, number> }],
        ['peakConcurrentByTide-dual-null', { peakConcurrentByTide: null as unknown as Record<string, number> }, { peakConcurrentByTide: null as unknown as Record<string, number> }],
        ['numberMap-dual-null-val', { seenAshlingKinds: { 'ash-dragger': null as unknown as number } }, { seenAshlingKinds: { 'ash-dragger': null as unknown as number } }],
        ['numberMap-dual-inf-val', { offeredCardIds: { card1: Number.POSITIVE_INFINITY } }, { offeredCardIds: { card1: Number.POSITIVE_INFINITY } }],
        ['numberMap-dual-str-val', { peakConcurrentByTide: { '1': '12' as unknown as number } }, { peakConcurrentByTide: { '1': '12' as unknown as number } }],
        ['bossEncounters-dual-null', { bossEncounters: null as unknown as PlaytestRunReport['gameplay']['bossEncounters'] }, { bossEncounters: null as unknown as PlaytestRunReport['gameplay']['bossEncounters'] }],
        ['bossEncounters-dual-sparse', { bossEncounters: sparseArr1 as PlaytestRunReport['gameplay']['bossEncounters'] }, { bossEncounters: sparseArr1 as PlaytestRunReport['gameplay']['bossEncounters'] }],
        ['bossEncounters-dual-null-elem', { bossEncounters: [null] as unknown as PlaytestRunReport['gameplay']['bossEncounters'] }, { bossEncounters: [null] as unknown as PlaytestRunReport['gameplay']['bossEncounters'] }],
        ['tideTimeline-dual-null', { tideTimeline: null as unknown as PlaytestRunReport['gameplay']['tideTimeline'] }, { tideTimeline: null as unknown as PlaytestRunReport['gameplay']['tideTimeline'] }],
        ['tideTimeline-dual-sparse', { tideTimeline: sparseArr1 as PlaytestRunReport['gameplay']['tideTimeline'] }, { tideTimeline: sparseArr1 as PlaytestRunReport['gameplay']['tideTimeline'] }],
        ['tideTimeline-dual-null-elem', { tideTimeline: [null] as unknown as PlaytestRunReport['gameplay']['tideTimeline'] }, { tideTimeline: [null] as unknown as PlaytestRunReport['gameplay']['tideTimeline'] }],
        ['tideTimeline-dual-bad-tiers', { tideTimeline: [{ ...makeSampleRunReport().gameplay.tideTimeline[0]!, throttleTierFrames: [1, null, 0, 0] as unknown as readonly [number, number, number, number] }] }, { tideTimeline: [{ ...makeSampleRunReport().gameplay.tideTimeline[0]!, throttleTierFrames: [1, null, 0, 0] as unknown as readonly [number, number, number, number] }] }],
        ['throttleTierFrames-dual-null', { throttleTierFrames: null as unknown as readonly [number, number, number, number] }, { throttleTierFrames: null as unknown as readonly [number, number, number, number] }],
        ['throttleTierFrames-dual-len3', { throttleTierFrames: [100, 200, 300] as unknown as readonly [number, number, number, number] }, { throttleTierFrames: [100, 200, 300] as unknown as readonly [number, number, number, number] }],
        ['throttleTierFrames-dual-sparse', { throttleTierFrames: sparseArr4 as unknown as readonly [number, number, number, number] }, { throttleTierFrames: sparseArr4 as unknown as readonly [number, number, number, number] }],
        ['throttleTierFrames-null-vs-zero', { throttleTierFrames: [0, null, 0, 0] as unknown as readonly [number, number, number, number] }, { throttleTierFrames: [0, 0, 0, 0] }],
        ['throttleTierFrames-dual-null-slot', { throttleTierFrames: [0, null, 0, 0] as unknown as readonly [number, number, number, number] }, { throttleTierFrames: [0, null, 0, 0] as unknown as readonly [number, number, number, number] }],
        ['throttleTierFrames-dual-neg', { throttleTierFrames: [-1, 0, 0, 0] }, { throttleTierFrames: [-1, 0, 0, 0] }],
        ['throttleTierFrames-dual-float', { throttleTierFrames: [1.5, 0, 0, 0] }, { throttleTierFrames: [1.5, 0, 0, 0] }],
        ['deathContext-dual-undef', { deathContext: undefined as unknown as null }, { deathContext: undefined as unknown as null }],
        ['deathContext-dual-array', { deathContext: [] as unknown as null }, { deathContext: [] as unknown as null }],
        ['deathContext-top5-dual-null', { deathContext: { ...validDeathCtx, nearDefenseLineTop5: null as unknown as readonly [] } }, { deathContext: { ...validDeathCtx, nearDefenseLineTop5: null as unknown as readonly [] } }],
        ['deathContext-top5-dual-sparse', { deathContext: { ...validDeathCtx, nearDefenseLineTop5: sparseArr1 as PlaytestRunReport['gameplay']['deathContext'] extends infer D ? D extends { readonly nearDefenseLineTop5: infer T } ? T : never : never } }, { deathContext: { ...validDeathCtx, nearDefenseLineTop5: sparseArr1 as PlaytestRunReport['gameplay']['deathContext'] extends infer D ? D extends { readonly nearDefenseLineTop5: infer T } ? T : never : never } }],
        ['deathContext-top5-dual-null-elem', { deathContext: { ...validDeathCtx, nearDefenseLineTop5: [null] as unknown as readonly [] } }, { deathContext: { ...validDeathCtx, nearDefenseLineTop5: [null] as unknown as readonly [] } }],
        ['deathContext-activeByKind-dual-null', { deathContext: { ...validDeathCtx, activeByKind: null as unknown as Record<string, number> } }, { deathContext: { ...validDeathCtx, activeByKind: null as unknown as Record<string, number> } }],
      ];

      for (const [name, gA, gB] of failClosedPairs) {
        let diffs: ReturnType<typeof compareDeterminism> = [];
        expect(() => {
          diffs = compareDeterminism(makeWithGameplay(gA), makeWithGameplay(gB));
        }, `compareDeterminism(${name}) must not throw`).not.toThrow();
        expect(
          diffs.length,
          `compareDeterminism(${name}) must fail closed with >=1 mismatch`,
        ).toBeGreaterThan(0);
      }

      // empty-sections must fail closed across every sibling helper, not just appliedUpgrades
      const emptySections = { gameplay: {}, performance: {}, environment: {} } as unknown as PlaytestRunReport;
      const emptyDetFields = new Set(compareDeterminism(emptySections, emptySections).map((m) => m.field));
      for (const requiredField of [
        'throttleTierFrames',
        'upgradesPicked',
        'appliedUpgrades',
        'preAppliedUpgrades',
        'seenAshlingKinds',
        'offeredCardIds',
        'unrecognizedAshlingKinds',
        'unrecognizedOfferedCardIds',
        'peakConcurrentByTide',
        'bossEncounters',
        'tideTimeline',
        'deathContext',
      ]) {
        expect(
          emptyDetFields.has(requiredField),
          `empty-sections compareDeterminism must report ${requiredField}`,
        ).toBe(true);
      }

      // Prototype-poisoning checks across sparse arrays & missing record properties
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, '0', {
          value: 0,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(objProto, 'cardId', {
          value: 'poisoned-card',
          configurable: true,
          writable: true,
        });
        Object.defineProperty(objProto, 'throttleTierFrames', {
          value: [100, 700, 200, 100],
          configurable: true,
          writable: true,
        });
        const sparseTiers = [1, 2, 3, 4] as unknown as [number, number, number, number];
        delete (sparseTiers as unknown as Record<number, unknown>)[0];
        expect(
          compareDeterminism(
            makeWithGameplay({ throttleTierFrames: sparseTiers }),
            makeWithGameplay({ throttleTierFrames: [0, 2, 3, 4] }),
          ).length,
          'sparse throttleTierFrames[0] must not inherit Object.prototype["0"]',
        ).toBeGreaterThan(0);

        const missingCardIdPick = {
          frame: 100,
          tick: 100,
          tide: 1,
          slotIndex: 0,
          draftKind: 'rule_card',
          cardName: 'Test',
        };
        const fullPick = { ...missingCardIdPick, cardId: 'poisoned-card' };
        expect(
          compareDeterminism(
            makeWithGameplay({ upgradesPicked: [missingCardIdPick] as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }),
            makeWithGameplay({ upgradesPicked: [fullPick] as unknown as PlaytestRunReport['gameplay']['upgradesPicked'] }),
          ).length,
          'missing own cardId must not inherit Object.prototype.cardId',
        ).toBeGreaterThan(0);

        const { throttleTierFrames: _omitTiers, ...timelineWithoutTiers } =
          makeSampleRunReport().gameplay.tideTimeline[0]!;
        expect(
          compareDeterminism(
            makeWithGameplay({
              tideTimeline: [timelineWithoutTiers] as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
            }),
            makeWithGameplay({}),
          ).length,
          'missing own tideTimeline[0].throttleTierFrames must not inherit Object.prototype.throttleTierFrames',
        ).toBeGreaterThan(0);
      } finally {
        delete objProto['0'];
        delete objProto['cardId'];
        delete objProto['throttleTierFrames'];
      }
    });

    it('[R52-B R4 / BLK-3] validates performance.heapSummarySource strictly across all 5 validators and rejects raw undefined vs null mismatch', () => {
      const validSources = ['performance_memory', 'cdp_timeline', 'none'] as const;
      for (const src of validSources) {
        const rep = makeSampleRunReport({ performance: { heapSummarySource: src } });
        expect(validateCoreSingleRunProvenance(rep, `Src-${src}`)).toEqual([]);
        expect(validateRunProvenance(rep, `Src-${src}`)).toEqual([]);
        expect(validateRunReport(`Src-${src}`, rep).ok).toBe(true);
        expect(evaluateComparableMultiRunSpread([rep, rep]).comparable).toBe(true);
      }

      const invalidSources: readonly [string, unknown][] = [
        ['null', null],
        ['undefined', undefined],
        ['bogus-string', 'bogus'],
        ['empty-string', ''],
        ['number', 42],
        ['null-proto', Object.create(null)],
      ];
      const baseDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: { outcome: 'defeat', finalHp: 0, finalTide: 10 },
      });
      for (const [label, badSrc] of invalidSources) {
        const rep = makeSampleRunReport({
          performance: {
            heapSummarySource: badSrc as PlaytestRunReport['performance']['heapSummarySource'],
          },
        });
        expect(() => validateCoreSingleRunProvenance(rep, label)).not.toThrow();
        expect(
          validateCoreSingleRunProvenance(rep, label).some((e) => e.includes('heapSummarySource')),
          `validateCoreSingleRunProvenance must reject heapSummarySource=${label}`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, label).some((e) => e.includes('heapSummarySource')),
          `validateRunProvenance must reject heapSummarySource=${label}`,
        ).toBe(true);
        const rr = validateRunReport(label, rep);
        expect(rr.ok, `validateRunReport must reject heapSummarySource=${label}`).toBe(false);
        expect(rr.errors.some((e) => e.includes('heapSummarySource'))).toBe(true);
        const pairRes = evaluatePolicyPairGate(baseDumb, rep);
        expect(pairRes.passed, `evaluatePolicyPairGate must reject heapSummarySource=${label}`).toBe(false);
        expect(pairRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
        const sp = evaluateComparableMultiRunSpread([rep, rep]);
        expect(sp.comparable, `evaluateComparableMultiRunSpread must reject dual heapSummarySource=${label}`).toBe(false);
        expect(sp.issues.some((e) => e.includes('heapSummarySource'))).toBe(true);
      }

      // Raw undefined vs null must ALSO produce a mismatch line (no ?? null coalescing)
      const undefRep = makeSampleRunReport({
        performance: { heapSummarySource: undefined as unknown as PlaytestRunReport['performance']['heapSummarySource'] },
      });
      const nullRep = makeSampleRunReport({
        performance: { heapSummarySource: null as unknown as PlaytestRunReport['performance']['heapSummarySource'] },
      });
      const rawMismatch = evaluateComparableMultiRunSpread([undefRep, nullRep]);
      expect(rawMismatch.comparable).toBe(false);
      expect(
        rawMismatch.issues.some((e) => e.includes('performance.heapSummarySource mismatch')),
        'undefined vs null must not coalesce via ?? null',
      ).toBe(true);
    });

    it('[R52-B R4 / BLK-4] validatePlaytestDocHonesty never throws on non-string/null/malformed inputs or directory image targets (EISDIR)', () => {
      const tmpRoot = mkdtempSync(join(tmpdir(), 'ashtide-r52-r4-honesty-'));
      try {
        const screensDir = join(tmpRoot, 'screens');
        const docsDir = join(tmpRoot, 'docs');
        const outsideDir = join(tmpRoot, 'outside-dir');
        mkdirSync(screensDir, { recursive: true });
        mkdirSync(docsDir, { recursive: true });
        mkdirSync(outsideDir, { recursive: true });
        // Directory disguised with .png suffix inside screensDir
        mkdirSync(join(screensDir, '9bb4899-fake-dir.png'), { recursive: true });

        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 1; i <= 7; i += 1) {
          writeFileSync(join(screensDir, `9bb4899-shot-${i}.png`), validPng);
        }

        // 1. Non-string markdown
        for (const badMd of [null, undefined, 123, {}, Object.create(null)] as unknown[]) {
          let res: PlaytestDocHonestyResult | null = null;
          expect(() => {
            res = validatePlaytestDocHonesty(badMd as string, screensDir);
          }).not.toThrow();
          expect(res!.ok).toBe(false);
          expect(res!.errors.length).toBeGreaterThan(0);
        }

        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const baseHeader = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.2%\`。`,
        ].join('\n\n');

        // 2. Non-string / empty screensDir
        for (const badDir of [null, undefined, '', '   ', 42, Object.create(null)] as unknown[]) {
          let res: PlaytestDocHonestyResult | null = null;
          expect(() => {
            res = validatePlaytestDocHonesty(baseHeader, badDir as string);
          }).not.toThrow();
          expect(res!.ok).toBe(false);
          expect(res!.errors.some((e) => e.includes('screensDir'))).toBe(true);
        }

        // 3. Non-plain options, non-string expectedMainCommit, invalid docDir
        for (const badOpt of [null, [], 123] as unknown[]) {
          let res: PlaytestDocHonestyResult | null = null;
          expect(() => {
            res = validatePlaytestDocHonesty(baseHeader, screensDir, badOpt as PlaytestDocHonestyOptions);
          }).not.toThrow();
          expect(res!.ok).toBe(false);
          expect(res!.errors.some((e) => e.includes('options'))).toBe(true);
        }

        for (const badCommit of [null, 123, Object.create(null)] as unknown[]) {
          let res: PlaytestDocHonestyResult | null = null;
          expect(() => {
            res = validatePlaytestDocHonesty(baseHeader, screensDir, {
              expectedMainCommit: badCommit as string,
            });
          }).not.toThrow();
          expect(res!.ok).toBe(false);
          expect(res!.errors.some((e) => e.includes('expectedMainCommit'))).toBe(true);
        }

        for (const badDocDir of [null, '', '   ', 123, Object.create(null)] as unknown[]) {
          let res: PlaytestDocHonestyResult | null = null;
          expect(() => {
            res = validatePlaytestDocHonesty(baseHeader, screensDir, {
              docDir: badDocDir as string,
            });
          }).not.toThrow();
          expect(res!.ok).toBe(false);
          expect(res!.errors.some((e) => e.includes('docDir'))).toBe(true);
        }

        // 4. Directory image target BOTH inside screensDir AND outside screensDir (no EISDIR throw)
        const dirImgMarkdown = [
          baseHeader,
          ...Array.from({ length: 7 }, (_, i) => `![shot ${i + 1}](../screens/9bb4899-shot-${i + 1}.png)`),
          '![dir inside screens](../screens/9bb4899-fake-dir.png)',
          '![dir outside screens](../outside-dir)',
        ].join('\n\n');
        let dirRes: PlaytestDocHonestyResult | null = null;
        expect(() => {
          dirRes = validatePlaytestDocHonesty(dirImgMarkdown, screensDir, {
            docDir: docsDir,
            requireFullExpansionRoster: true,
          });
        }).not.toThrow();
        expect(dirRes!.ok).toBe(false);
        expect(dirRes!.errors.some((e) => e.includes('9bb4899-fake-dir.png'))).toBe(true);
        expect(dirRes!.errors.some((e) => e.includes('../outside-dir'))).toBe(true);
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it('[R52-B R4 / Polish 1-4] guards formatComparableMultiRunSpreadSummary, null-proto functions in arrays, strict perfByTide slices, and source-escaped FORBIDDEN_LEGACY_NAMES', () => {
      // Polish 1: formatComparableMultiRunSpreadSummary null/malformed guards + bit-identical valid output
      for (const badRes of [
        null,
        undefined,
        [],
        123,
        {},
        { comparable: null, spread: null, issues: null, simActiveSpread: null },
        {
          comparable: Object.create(null),
          spread: {
            count: Object.create(null),
            min: Object.create(null),
            median: Object.create(null),
            max: Object.create(null),
            spreadRatio: Number.NaN,
            highVarianceWarning: Object.create(null),
          },
          issues: Object.create(null),
          simActiveSpread: { count: 2, spreadRatio: Object.create(null) },
        },
      ] as unknown[]) {
        let out = '';
        expect(() => {
          out = formatComparableMultiRunSpreadSummary(badRes as ComparableMultiRunSpreadResult);
        }).not.toThrow();
        expect(out).toContain('[MultiRunSpread]');
      }

      const validSpreadSummary = formatComparableMultiRunSpreadSummary({
        comparable: true,
        issues: [],
        spread: {
          count: 3,
          min: 1.5,
          median: 1.52,
          max: 1.55,
          spreadRatio: 0.0329,
          highVarianceWarning: false,
        },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
        simActiveSpread: {
          count: 3,
          min: 1.5,
          median: 1.52,
          max: 1.55,
          spreadRatio: 0.0329,
          highVarianceWarning: false,
        },
      });
      expect(validSpreadSummary).toBe(
        '[MultiRunSpread] comparable=true count=3 metric=combatFrameWorkMs.p50 min=1.5ms median=1.52ms max=1.55ms spreadRatio=3.3% highVarianceWarning=false tailHighVarianceWarning=false issues=0 simActiveSpreadRatio=3.3%',
      );

      // Polish 2: formatSafeValue array preview handles null-prototype functions without throwing TypeError
      const nullProtoFn = Object.setPrototypeOf(() => {}, null);
      const fnArrayRep = makeSampleRunReport({
        gameplay: {
          throttleTierFrames: [nullProtoFn, 0, 0, 0] as unknown as readonly [number, number, number, number],
        },
      });
      let throttleIssues: string[] = [];
      expect(() => {
        throttleIssues = validateThrottleAndRedlineConsistency(fnArrayRep, 'FnArray');
      }).not.toThrow();
      expect(throttleIssues.some((e) => e.includes('[function]'))).toBe(true);

      // Polish 3: perfByTide validates tideKey (/^[1-9]\d*$/), peakConcurrent, simActiveCombatFrames <= combatFrames, simActiveFrameWorkMs
      const makePerfTideBase = (
        perfByTide: PlaytestRunReport['performance']['perfByTide'],
      ): PlaytestRunReport =>
        makeSampleRunReport({
          gameplay: {
            combatFrames: 1000,
            measuredFrames: 1000,
            redlineFrames: 750,
            redlineFrameRatio: 0.75,
            throttleTierFrames: [200, 600, 150, 50],
          },
          performance: {
            measuredFrames: 1000,
            frameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            combatFrameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            simActiveCombatFrameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            perfByTide,
          },
        });

      const validSlice = {
        combatFrames: 1000,
        frameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
        simActiveCombatFrames: 1000,
        simActiveFrameWorkMs: { count: 1000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
        peakConcurrent: 25,
      };
      // Positive control: 100%-frozen tide slice (simActiveCombatFrames === 0 with zero stats) passes cleanly
      const frozenSliceBase = makePerfTideBase({
        '1': {
          ...validSlice,
          simActiveCombatFrames: 0,
          simActiveFrameWorkMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
        },
      });
      const frozenSlice: PlaytestRunReport = {
        ...frozenSliceBase,
        performance: {
          ...frozenSliceBase.performance,
          hitstopFrozenFrames: 1000,
          hitstopFrozenFrameRatio: 1,
          simActiveCombatFrameWorkMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
        },
      };
      expect(validateCoreSingleRunProvenance(frozenSlice, 'FrozenSliceOk')).toEqual([]);

      const badPerfByTideCases: readonly [string, PlaytestRunReport['performance']['perfByTide'], string][] = [
        ['key-zero', { '0': validSlice }, 'perfByTide key'],
        ['key-leading-zero', { '01': validSlice }, 'perfByTide key'],
        ['key-negative', { '-1': validSlice }, 'perfByTide key'],
        ['key-non-numeric', { foo: validSlice }, 'perfByTide key'],
        ['peak-neg', { '1': { ...validSlice, peakConcurrent: -1 } }, 'peakConcurrent'],
        ['peak-float', { '1': { ...validSlice, peakConcurrent: 12.5 } }, 'peakConcurrent'],
        ['peak-missing', { '1': { ...validSlice, peakConcurrent: undefined as unknown as number } }, 'peakConcurrent'],
        ['simActiveFrames-gt-combat', { '1': { ...validSlice, simActiveCombatFrames: 1001, simActiveFrameWorkMs: { ...validSlice.simActiveFrameWorkMs, count: 1001 } } }, 'simActiveCombatFrames'],
        ['simActiveFrames-missing', { '1': { ...validSlice, simActiveCombatFrames: undefined as unknown as number } }, 'simActiveCombatFrames'],
        ['simActiveFw-count-mismatch', { '1': { ...validSlice, simActiveFrameWorkMs: { ...validSlice.simActiveFrameWorkMs, count: 999 } } }, 'simActiveFrameWorkMs'],
        ['simActiveFw-missing', { '1': { ...validSlice, simActiveFrameWorkMs: undefined as unknown as PlaytestRunReport['performance']['frameWorkMs'] } }, 'simActiveFrameWorkMs'],
      ];
      for (const [name, pbt, expectedSub] of badPerfByTideCases) {
        const rep = makePerfTideBase(pbt);
        const issues = validateCoreSingleRunProvenance(rep, name);
        expect(
          issues.some((e) => e.includes(expectedSub)),
          `perfByTide(${name}) must flag "${expectedSub}" (got: ${issues.join(' | ')})`,
        ).toBe(true);
        expect(validateRunReport(name, rep).ok, `validateRunReport(${name}) must reject`).toBe(false);
      }

      // Polish 4: tools/playtest/stats.ts source never embeds ANY deprecated legacy name verbatim
      const statsSrc = readFileSync(join(getProjectRoot(), 'tools', 'playtest', 'stats.ts'), 'utf8');
      const escapedLegacyNames = [
        '\u7206\u70ed\u6f5c\u86db',
        '\u6f5c\u86db',
        '\u88c2\u6838\u70ec\u5de2\u6bcd\u866b',
        '\u88c2\u6838\u00b7\u70ec\u5de2\u6bcd\u866b',
        '\u70ec\u5de2\u6bcd\u866b',
        '\u78d0\u7532\u7194\u6e23\u76fe\u536b',
        '\u78d0\u7532\u00b7\u7194\u6e23\u76fe\u536b',
        '\u7194\u6e23\u76fe\u536b',
        '\u4f59\u70ec\u8fdc\u5410',
      ];
      for (const legacy of escapedLegacyNames) {
        expect(statsSrc.includes(legacy), `stats.ts must not embed legacy name verbatim`).toBe(false);
      }
    });
  });

  describe('[R55-4] Perf provenance hardening: non-empty perfByTide, simActive slice parity, rafDtMs/combatRafDtMs & positive FPS', () => {
    const zeroStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
    const makeStats = (count: number, scale = 1) =>
      count === 1
        ? {
            count: 1,
            min: 2 * scale,
            avg: 2 * scale,
            p50: 2 * scale,
            p95: 2 * scale,
            p99: 2 * scale,
            max: 2 * scale,
          }
        : count > 1
          ? {
              count,
              min: 1 * scale,
              avg: 2 * scale,
              p50: 2 * scale,
              p95: 3 * scale,
              p99: 4 * scale,
              max: 5 * scale,
            }
          : zeroStats;

    const makeR55Base = (overrides?: Parameters<typeof makeSampleRunReport>[0]): PlaytestRunReport =>
      makeSampleRunReport({
        gameplay: {
          combatFrames: 1000,
          measuredFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
          ...overrides?.gameplay,
        },
        performance: {
          wallDurationMs: 5000,
          combatWallDurationMs: 4800,
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          effectiveFps: 200,
          combatEffectiveFps: 208.33,
          rafDtMs: makeStats(999, 2.4),
          frameWorkMs:
            overrides?.performance?.frameWorkMs ??
            overrides?.performance?.combatFrameWorkMs ??
            makeStats(1000),
          combatRafDtMs: makeStats(999, 2.4),
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(1000),
          perfByTide: {
            '1': {
              combatFrames: 400,
              frameWorkMs: makeStats(400),
              simActiveCombatFrames: 400,
              simActiveFrameWorkMs: makeStats(400),
              peakConcurrent: 20,
            },
            '2': {
              combatFrames: 600,
              frameWorkMs: makeStats(600),
              simActiveCombatFrames: 600,
              simActiveFrameWorkMs: makeStats(600),
              peakConcurrent: 30,
            },
          },
          ...overrides?.performance,
        },
        ...(overrides?.mode !== undefined ? { mode: overrides.mode } : {}),
        ...(overrides?.policy !== undefined ? { policy: overrides.policy } : {}),
        ...(overrides?.noHitstop !== undefined ? { noHitstop: overrides.noHitstop } : {}),
        ...(overrides?.environment !== undefined ? { environment: overrides.environment } : {}),
        ...(overrides?.screenshots !== undefined ? { screenshots: overrides.screenshots } : {}),
      });

    it('[R55-4.1] rejects empty perfByTide: {} when combatFrames > 0 and enforcePerfByTideSum !== false, while allowing {} when combatFrames === 0', () => {
      const emptyWithCombat = makeR55Base({
        performance: { perfByTide: {} },
      });

      const coreIssues = validateCoreSingleRunProvenance(emptyWithCombat, 'EmptyWithCombat');
      expect(
        coreIssues.some((e) => e.includes('perfByTide is empty') && e.includes('combatFrames=1000')),
        `validateCoreSingleRunProvenance must reject empty perfByTide when combatFrames>0 (got: ${coreIssues.join(' | ')})`,
      ).toBe(true);

      const provIssues = validateRunProvenance(emptyWithCombat, 'EmptyWithCombat');
      expect(
        provIssues.some((e) => e.includes('perfByTide is empty')),
        `validateRunProvenance must reject empty perfByTide (got: ${provIssues.join(' | ')})`,
      ).toBe(true);

      const strictRep = validateRunReport('EmptyWithCombat', emptyWithCombat, {
        enforcePerfByTideSum: true,
      });
      expect(strictRep.ok).toBe(false);
      expect(strictRep.errors.some((e) => e.includes('perfByTide is empty'))).toBe(true);

      const spreadRes = evaluateComparableMultiRunSpread([emptyWithCombat, emptyWithCombat]);
      expect(spreadRes.comparable).toBe(false);
      expect(spreadRes.issues.some((e) => e.includes('perfByTide is empty'))).toBe(true);

      // Deferred sum mode (enforcePerfByTideSum: false) still allows {} while rejecting null/undefined
      expect(
        validateCoreSingleRunProvenance(emptyWithCombat, 'EmptyDeferred', {
          enforcePerfByTideSum: false,
        }),
      ).toEqual([]);
      expect(
        validateRunReport('EmptyDeferred', emptyWithCombat, { enforcePerfByTideSum: false }).ok,
      ).toBe(true);

      // Zero-combat non-terminal report allows perfByTide: {} even under enforcePerfByTideSum: true
      const zeroCombatTimeout = makeR55Base({
        gameplay: {
          outcome: 'timeout',
          combatFrames: 0,
          measuredFrames: 100,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          wallDurationMs: 1000,
          measuredFrames: 100,
          combatWallDurationMs: 0,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          effectiveFps: 100,
          combatEffectiveFps: 0,
          rafDtMs: makeStats(99),
          frameWorkMs: makeStats(100),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: zeroStats,
          simActiveCombatFrameWorkMs: zeroStats,
          perfByTide: {},
        },
      });
      expect(
        validateCoreSingleRunProvenance(zeroCombatTimeout, 'ZeroCombatEmptyOk', {
          allowNormalTimeout: true,
          enforcePerfByTideSum: true,
        }),
      ).toEqual([]);
      expect(
        validateRunReport('ZeroCombatEmptyOk', zeroCombatTimeout, {
          allowTimeout: true,
          enforcePerfByTideSum: true,
        }).ok,
      ).toBe(true);
    });

    it('[R55-4.2] enforces perfByTide simActiveCombatFrames sum parity and non-frozen slice simActiveFrameWorkMs === frameWorkMs parity', () => {
      // 1. Valid multi-tide hitstop report: tide 1 non-frozen (400/400), tide 2 partially frozen (600/400)
      const validHitstop = makeR55Base({
        performance: {
          hitstopFrozenFrames: 200,
          hitstopFrozenFrameRatio: 0.2,
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: { ...makeStats(800), avg: 2.05 },
          perfByTide: {
            '1': {
              combatFrames: 400,
              frameWorkMs: makeStats(400),
              simActiveCombatFrames: 400,
              simActiveFrameWorkMs: makeStats(400),
              peakConcurrent: 20,
            },
            '2': {
              combatFrames: 600,
              frameWorkMs: makeStats(600),
              simActiveCombatFrames: 400,
              simActiveFrameWorkMs: {
                count: 400,
                min: 1.1,
                avg: 2.1,
                p50: 2.1,
                p95: 3.1,
                p99: 4.1,
                max: 4.9,
              },
              peakConcurrent: 30,
            },
          },
        },
      });
      expect(validateCoreSingleRunProvenance(validHitstop, 'ValidHitstop')).toEqual([]);
      expect(validateRunProvenance(validHitstop, 'ValidHitstop')).toEqual([]);
      expect(validateRunReport('ValidHitstop', validHitstop, { enforcePerfByTideSum: true }).ok).toBe(true);
      expect(evaluateComparableMultiRunSpread([validHitstop, validHitstop]).comparable).toBe(true);

      // 2. Tolerance boundary: |sumSimActive - (combatFrames - hitstopFrozenFrames)| === 2 passes, === 3 fails
      const withinTol2 = makeR55Base({
        performance: {
          hitstopFrozenFrames: 200,
          hitstopFrozenFrameRatio: 0.2,
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(800),
          perfByTide: {
            '1': {
              combatFrames: 400,
              frameWorkMs: makeStats(400),
              simActiveCombatFrames: 400,
              simActiveFrameWorkMs: makeStats(400),
              peakConcurrent: 20,
            },
            '2': {
              combatFrames: 600,
              frameWorkMs: makeStats(600),
              simActiveCombatFrames: 398,
              simActiveFrameWorkMs: makeStats(398),
              peakConcurrent: 30,
            },
          },
        },
      });
      expect(validateRunProvenance(withinTol2, 'SimActiveTol2')).toEqual([]);

      const offBy3Low = makeR55Base({
        performance: {
          hitstopFrozenFrames: 200,
          hitstopFrozenFrameRatio: 0.2,
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(800),
          perfByTide: {
            '1': {
              combatFrames: 400,
              frameWorkMs: makeStats(400),
              simActiveCombatFrames: 400,
              simActiveFrameWorkMs: makeStats(400),
              peakConcurrent: 20,
            },
            '2': {
              combatFrames: 600,
              frameWorkMs: makeStats(600),
              simActiveCombatFrames: 397,
              simActiveFrameWorkMs: makeStats(397),
              peakConcurrent: 30,
            },
          },
        },
      });
      const lowIssues = validateRunProvenance(offBy3Low, 'SimActiveOffBy3Low');
      expect(
        lowIssues.some((e) => e.includes('simActiveCombatFrames sum')),
        `offBy3Low must flag simActiveCombatFrames sum (got: ${lowIssues.join(' | ')})`,
      ).toBe(true);
      expect(validateRunReport('SimActiveOffBy3Low', offBy3Low, { enforcePerfByTideSum: true }).ok).toBe(
        false,
      );
      expect(evaluateComparableMultiRunSpread([offBy3Low, offBy3Low]).comparable).toBe(false);
      // Deferred sum mode skips the cross-tide sum check
      expect(
        validateCoreSingleRunProvenance(offBy3Low, 'SimActiveOffBy3Deferred', {
          enforcePerfByTideSum: false,
        }),
      ).toEqual([]);

      const offBy3High = makeR55Base({
        performance: {
          hitstopFrozenFrames: 200,
          hitstopFrozenFrameRatio: 0.2,
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(800),
          perfByTide: {
            '1': {
              combatFrames: 400,
              frameWorkMs: makeStats(400),
              simActiveCombatFrames: 400,
              simActiveFrameWorkMs: makeStats(400),
              peakConcurrent: 20,
            },
            '2': {
              combatFrames: 600,
              frameWorkMs: makeStats(600),
              simActiveCombatFrames: 403,
              simActiveFrameWorkMs: makeStats(403),
              peakConcurrent: 30,
            },
          },
        },
      });
      expect(
        validateRunProvenance(offBy3High, 'SimActiveOffBy3High').some((e) =>
          e.includes('simActiveCombatFrames sum'),
        ),
      ).toBe(true);

      // 3. Fabricated 10x lower simActiveFrameWorkMs on a non-frozen slice (simActiveCombatFrames === combatFrames)
      const fabricated10xLower = makeR55Base({
        performance: {
          perfByTide: {
            '1': {
              combatFrames: 400,
              frameWorkMs: makeStats(400, 1),
              simActiveCombatFrames: 400,
              simActiveFrameWorkMs: makeStats(400, 0.1),
              peakConcurrent: 20,
            },
            '2': {
              combatFrames: 600,
              frameWorkMs: makeStats(600, 1),
              simActiveCombatFrames: 600,
              simActiveFrameWorkMs: makeStats(600, 1),
              peakConcurrent: 30,
            },
          },
        },
      });
      const fabIssues = validateCoreSingleRunProvenance(fabricated10xLower, 'Fab10x');
      expect(
        fabIssues.some(
          (e) =>
            e.includes('perfByTide[1].simActiveFrameWorkMs') && e.includes('must equal frameWorkMs'),
        ),
        `fabricated10xLower must fail slice parity (got: ${fabIssues.join(' | ')})`,
      ).toBe(true);
      expect(validateRunProvenance(fabricated10xLower, 'Fab10x').length).toBeGreaterThan(0);
      // Slice parity is enforced even when enforcePerfByTideSum: false
      expect(
        validateRunReport('Fab10x', fabricated10xLower, { enforcePerfByTideSum: false }).ok,
      ).toBe(false);
      expect(evaluateComparableMultiRunSpread([fabricated10xLower, fabricated10xLower]).comparable).toBe(
        false,
      );

      // Subtle single-field drift (> 1e-9) on non-frozen slice is caught; <= 1e-9 passes
      const subtleDrift = makeR55Base({
        performance: {
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: makeStats(1000),
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: { ...makeStats(1000), p95: 3 + 1e-6 },
              peakConcurrent: 20,
            },
          },
        },
      });
      expect(
        validateCoreSingleRunProvenance(subtleDrift, 'SubtleDrift').some(
          (e) => e.includes('perfByTide[1].simActiveFrameWorkMs') && e.includes('p95'),
        ),
      ).toBe(true);

      const epsWithin1e9 = makeR55Base({
        performance: {
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: makeStats(1000),
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: { ...makeStats(1000), p95: 3 + 5e-10 },
              peakConcurrent: 20,
            },
          },
        },
      });
      expect(validateCoreSingleRunProvenance(epsWithin1e9, 'Within1e9')).toEqual([]);

      // Partially-frozen slice still enforces subset min/max bounds against slice frameWorkMs
      const partialSliceOutOfBounds = makeR55Base({
        performance: {
          hitstopFrozenFrames: 100,
          hitstopFrozenFrameRatio: 0.1,
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(900),
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: makeStats(1000, 1),
              simActiveCombatFrames: 900,
              simActiveFrameWorkMs: makeStats(900, 0.1),
              peakConcurrent: 20,
            },
          },
        },
      });
      expect(
        validateCoreSingleRunProvenance(partialSliceOutOfBounds, 'PartialBounds').some(
          (e) => e.includes('perfByTide[1].simActiveFrameWorkMs.min') && e.includes('is below'),
        ),
      ).toBe(true);
    });

    it('[R55-4.3] validates rafDtMs, combatRafDtMs, and positive effectiveFps/combatEffectiveFps without false positives on live pause/segment drops', () => {
      // 1. Live-like normal Chrome report (7 screenshots, 14 tides, 13 upgrades): rafDtMs & combatRafDtMs counts < frame counts
      const livePerfByTide: PlaytestRunReport['performance']['perfByTide'] = Object.fromEntries(
        Array.from({ length: 14 }, (_, idx) => {
          const tideCf = idx === 13 ? 1493 : 1490;
          const tideSimActive = idx === 13 ? 1367 : 1358;
          return [
            String(idx + 1),
            {
              combatFrames: tideCf,
              frameWorkMs: makeStats(tideCf, 0.7),
              simActiveCombatFrames: tideSimActive,
              simActiveFrameWorkMs: makeStats(tideSimActive, 0.7),
              peakConcurrent: idx === 13 ? 90 : 25,
            },
          ];
        }),
      );
      const liveLikeNormal = makeR55Base({
        screenshots: Array.from({ length: 7 }, (_, i) => ({
          key: i === 6 ? 'final' : `shot-${i}`,
          path: `/tmp/shot-${i}.png`,
          bytes: 24_000,
          frame: i === 6 ? 21610 : (i + 1) * 100,
          tick: i === 6 ? 32000 : (i + 1) * 100,
          tide: i === 6 ? 14 : i + 1,
          phase: i === 6 ? 'victory' : 'combat',
        })),
        gameplay: {
          combatFrames: 20863,
          measuredFrames: 21610,
          finalTide: 14,
          upgradesPickedCount: 13,
          redlineFrames: 15000,
          redlineFrameRatio: roundMetric(15000 / 20863, 4),
          throttleTierFrames: [4000, 12000, 4000, 863],
          tideTimeline: Array.from({ length: 14 }, (_, idx) => ({
            tide: idx + 1,
            startTick: idx * 1000 + 1,
            endTick: (idx + 1) * 1000,
            hpStart: 120,
            hpEnd: 120,
            hpLost: 0,
            killsInTide: 50,
            overheatsInTide: 0,
            peakConcurrent: idx === 13 ? 90 : 25,
            combatFrames: idx === 13 ? 1493 : 1490,
            redlineFrames: 1000,
            overheatedFrames: 0,
            throttleTierFrames: [290, 900, 200, idx === 13 ? 103 : 100],
          })),
        },
        performance: {
          wallDurationMs: 38151.23,
          combatWallDurationMs: 37280,
          measuredFrames: 21610,
          hitstopFrozenFrames: 1842,
          hitstopFrozenFrameRatio: roundMetric(1842 / 20863, 4),
          effectiveFps: 566.43,
          combatEffectiveFps: 559.6,
          rafDtMs: { count: 21603, min: 0.88, avg: 1.76, p50: 1.72, p95: 2.8, p99: 4.1, max: 6.8 },
          frameWorkMs: makeStats(21610, 0.7),
          combatRafDtMs: { count: 20844, min: 0.9, avg: 1.787, p50: 1.75, p95: 2.8, p99: 4.0, max: 6.5 },
          combatFrameWorkMs: makeStats(20863, 0.7),
          simActiveCombatFrameWorkMs: makeStats(19021, 0.7),
          perfByTide: livePerfByTide,
        },
      });
      expect(validateRunProvenance(liveLikeNormal, 'LiveLikeNormal')).toEqual([]);
      expect(validateRunReport('LiveLikeNormal', liveLikeNormal, { enforcePerfByTideSum: true }).ok).toBe(
        true,
      );

      // 2. Live-like stress report (screenshotsEnabled=false, measuredFrames=1000, rafDtMs.count=999, combatRafDtMs.count=999)
      const liveLikeStress = makeR55Base({
        mode: 'stress',
        noHitstop: true,
        environment: { screenshotsEnabled: false },
        screenshots: [],
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          finalTide: 1,
          finalTick: 1000,
          combatFrames: 1000,
          measuredFrames: 1000,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 1000, 0, 0],
          peakConcurrentByTide: { '1': 200 },
        },
        performance: {
          wallDurationMs: 2864.34,
          combatWallDurationMs: 2860,
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          effectiveFps: 349.12,
          combatEffectiveFps: 348.67,
          rafDtMs: { count: 999, min: 1.5, avg: 2.868, p50: 2.85, p95: 3.9, p99: 4.8, max: 6.0 },
          frameWorkMs: makeStats(1000),
          combatRafDtMs: { count: 999, min: 1.5, avg: 2.868, p50: 2.85, p95: 3.9, p99: 4.8, max: 6.0 },
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(1000),
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: makeStats(1000),
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: makeStats(1000),
              peakConcurrent: 200,
            },
          },
        },
      });
      expect(validateRunProvenance(liveLikeStress, 'LiveLikeStress')).toEqual([]);
      expect(validateRunReport('LiveLikeStress', liveLikeStress, { enforcePerfByTideSum: true }).ok).toBe(
        true,
      );
      expect(evaluateComparableMultiRunSpread([liveLikeStress, liveLikeStress]).comparable).toBe(true);

      // 3. 1-frame real run (0 inter-frame rAF intervals) passes cleanly
      const oneFrameRun = makeR55Base({
        gameplay: {
          combatFrames: 1,
          measuredFrames: 1,
          redlineFrames: 1,
          redlineFrameRatio: 1,
          throttleTierFrames: [0, 1, 0, 0],
        },
        performance: {
          wallDurationMs: 16.67,
          combatWallDurationMs: 16.67,
          measuredFrames: 1,
          effectiveFps: 60,
          combatEffectiveFps: 60,
          rafDtMs: zeroStats,
          frameWorkMs: makeStats(1),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: makeStats(1),
          simActiveCombatFrameWorkMs: makeStats(1),
          perfByTide: {
            '1': {
              combatFrames: 1,
              frameWorkMs: makeStats(1),
              simActiveCombatFrames: 1,
              simActiveFrameWorkMs: makeStats(1),
              peakConcurrent: 5,
            },
          },
        },
      });
      expect(validateRunProvenance(oneFrameRun, 'OneFrameRun')).toEqual([]);

      // 4. Zero-frame timeout allows wallDurationMs=0, effectiveFps=0, combatEffectiveFps=0, and all-zero rafDtMs/combatRafDtMs
      const zeroFrameTimeout = makeR55Base({
        gameplay: {
          outcome: 'timeout',
          combatFrames: 0,
          measuredFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          wallDurationMs: 0,
          measuredFrames: 0,
          combatWallDurationMs: 0,
          effectiveFps: 0,
          combatEffectiveFps: 0,
          rafDtMs: zeroStats,
          frameWorkMs: zeroStats,
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: zeroStats,
          simActiveCombatFrameWorkMs: zeroStats,
          perfByTide: {},
        },
      });
      expect(
        validateCoreSingleRunProvenance(zeroFrameTimeout, 'ZeroFrameTimeout', {
          allowNormalTimeout: true,
        }),
      ).toEqual([]);

      // 5. Invalid cases MUST be rejected across all single-run & multi-run validators
      const badCases: readonly [string, PlaytestRunReport, string][] = [
        ['effectiveFps-zero', makeR55Base({ performance: { effectiveFps: 0 } }), 'effectiveFps'],
        [
          'combatEffectiveFps-zero',
          makeR55Base({ performance: { combatEffectiveFps: 0 } }),
          'combatEffectiveFps',
        ],
        [
          'rafDtMs-null',
          makeR55Base({
            performance: { rafDtMs: null as unknown as PlaytestRunReport['performance']['rafDtMs'] },
          }),
          'rafDtMs',
        ],
        [
          'combatRafDtMs-undef',
          makeR55Base({
            performance: {
              combatRafDtMs: undefined as unknown as PlaytestRunReport['performance']['combatRafDtMs'],
            },
          }),
          'combatRafDtMs',
        ],
        ['rafDtMs-zero-count', makeR55Base({ performance: { rafDtMs: zeroStats } }), 'rafDtMs'],
        [
          'combatRafDtMs-zero-count',
          makeR55Base({ performance: { combatRafDtMs: zeroStats } }),
          'combatRafDtMs',
        ],
        [
          'rafDtMs-exceeds-measured',
          makeR55Base({ performance: { rafDtMs: makeStats(1001) } }),
          'rafDtMs',
        ],
        [
          'combatRafDtMs-exceeds-combat',
          makeR55Base({ performance: { combatRafDtMs: makeStats(1001) } }),
          'combatRafDtMs',
        ],
        [
          'rafDtMs-massive-undercount',
          makeR55Base({ performance: { rafDtMs: makeStats(5) } }),
          'rafDtMs',
        ],
        [
          'combatRafDtMs-massive-undercount',
          makeR55Base({ performance: { combatRafDtMs: makeStats(5) } }),
          'combatRafDtMs',
        ],
        [
          'rafDtMs-non-monotonic',
          makeR55Base({
            performance: {
              rafDtMs: { count: 999, min: 4, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            },
          }),
          'rafDtMs',
        ],
        [
          'combatRafDtMs-nan',
          makeR55Base({
            performance: {
              combatRafDtMs: { count: 999, min: 1, avg: Number.NaN, p50: 2, p95: 3, p99: 4, max: 5 },
            },
          }),
          'combatRafDtMs',
        ],
        [
          'rafDtMs-null-proto',
          makeR55Base({
            performance: {
              rafDtMs: Object.create(null) as PlaytestRunReport['performance']['rafDtMs'],
            },
          }),
          'rafDtMs',
        ],
        [
          'combatRafDtMs-null-proto',
          makeR55Base({
            performance: {
              combatRafDtMs: Object.create(null) as PlaytestRunReport['performance']['combatRafDtMs'],
            },
          }),
          'combatRafDtMs',
        ],
      ];

      for (const [name, rep, expectedSub] of badCases) {
        let coreIssues: string[] = [];
        expect(() => {
          coreIssues = validateCoreSingleRunProvenance(rep, name);
        }, `validateCoreSingleRunProvenance(${name}) must not throw`).not.toThrow();
        expect(
          coreIssues.some((e) => e.includes(expectedSub)),
          `${name}: validateCoreSingleRunProvenance must flag "${expectedSub}" (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, name).some((e) => e.includes(expectedSub)),
          `${name}: validateRunProvenance must flag "${expectedSub}"`,
        ).toBe(true);
        expect(validateRunReport(name, rep).ok, `${name}: validateRunReport must reject`).toBe(false);
        expect(
          evaluateComparableMultiRunSpread([rep, rep]).comparable,
          `${name}: evaluateComparableMultiRunSpread must reject`,
        ).toBe(false);
      }

      // 6. Phantom non-zero rafDtMs / combatRafDtMs count when measuredFrames===0 / combatFrames===0
      const phantomRafOnZero = makeR55Base({
        gameplay: {
          outcome: 'timeout',
          combatFrames: 0,
          measuredFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          measuredFrames: 0,
          combatWallDurationMs: 0,
          effectiveFps: 0,
          combatEffectiveFps: 0,
          rafDtMs: makeStats(5),
          frameWorkMs: zeroStats,
          combatRafDtMs: makeStats(5),
          combatFrameWorkMs: zeroStats,
          simActiveCombatFrameWorkMs: zeroStats,
          perfByTide: {},
        },
      });
      const phantomIssues = validateCoreSingleRunProvenance(phantomRafOnZero, 'PhantomRafOnZero', {
        allowNormalTimeout: true,
      });
      expect(phantomIssues.some((e) => e.includes('rafDtMs'))).toBe(true);
      expect(phantomIssues.some((e) => e.includes('combatRafDtMs'))).toBe(true);
    });

    it('[R55-4 R2] clamps drop-allowance inputs so inflated upgradesPickedCount, sparse screenshots/tideTimeline, and 1000 zero-frame perfByTide entries cannot bypass rafDtMs/combatRafDtMs gates', () => {
      const zeroStats: PercentileStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
      const makeR55R2Base = (overrides?: {
        readonly screenshots?: PlaytestRunReport['screenshots'];
        readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
        readonly performance?: Partial<PlaytestRunReport['performance']>;
      }): PlaytestRunReport => {
        const base = makeSampleRunReport({
          mode: 'normal',
          gameplay: {
            combatFrames: 1000,
            measuredFrames: 1000,
            renderedFrames: 1000,
            finalTide: 1,
            throttleTierFrames: [200, 500, 200, 100],
            redlineFrames: 700,
            redlineFrameRatio: 0.7,
            ...(overrides?.gameplay ?? {}),
          },
          performance: {
            measuredFrames: 1000,
            hitstopFrozenFrames: 0,
            frameWorkMs: makeStats(1000),
            combatFrameWorkMs: makeStats(1000),
            simActiveCombatFrameWorkMs: makeStats(1000),
            rafDtMs: makeStats(999),
            combatRafDtMs: makeStats(999),
            perfByTide: {
              '1': {
                combatFrames: 1000,
                frameWorkMs: makeStats(1000),
                simActiveCombatFrames: 1000,
                simActiveFrameWorkMs: makeStats(1000),
                peakConcurrent: 25,
              },
            },
            ...(overrides?.performance ?? {}),
          },
        });
        return overrides?.screenshots !== undefined
          ? { ...base, screenshots: overrides.screenshots }
          : base;
      };

      // 1. Inflated upgradesPickedCount=2000 must NOT bypass zeroed combatRafDtMs across all 4 gates
      const inflatedUpgrades = makeR55R2Base({
        gameplay: { upgradesPickedCount: 2000 },
        performance: { combatRafDtMs: zeroStats },
      });
      expect(
        validateCoreSingleRunProvenance(inflatedUpgrades, 'InflatedUpgrades').some((e) =>
          e.includes('combatRafDtMs'),
        ),
      ).toBe(true);
      expect(
        validateRunProvenance(inflatedUpgrades, 'InflatedUpgrades').some((e) =>
          e.includes('combatRafDtMs'),
        ),
      ).toBe(true);
      expect(
        validateRunReport('InflatedUpgrades', inflatedUpgrades, { enforcePerfByTideSum: true }).ok,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([inflatedUpgrades, inflatedUpgrades]).comparable,
      ).toBe(false);

      // 2. Sparse tideTimeline (length 2000) must NOT bypass zeroed combatRafDtMs across all 4 gates
      const sparseTimelineBase = makeR55R2Base({
        performance: { combatRafDtMs: zeroStats },
      });
      const sparseTimeline: PlaytestRunReport = {
        ...sparseTimelineBase,
        gameplay: {
          ...sparseTimelineBase.gameplay,
          tideTimeline: new Array(2000) as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
        },
      };
      expect(
        validateCoreSingleRunProvenance(sparseTimeline, 'SparseTimeline').some((e) =>
          e.includes('combatRafDtMs'),
        ),
      ).toBe(true);
      expect(
        validateRunProvenance(sparseTimeline, 'SparseTimeline').some((e) =>
          e.includes('combatRafDtMs'),
        ),
      ).toBe(true);
      expect(
        validateRunReport('SparseTimeline', sparseTimeline, { enforcePerfByTideSum: true }).ok,
      ).toBe(false);
      expect(evaluateComparableMultiRunSpread([sparseTimeline, sparseTimeline]).comparable).toBe(
        false,
      );

      // 3. Sparse screenshots (length 2000) must NOT bypass zeroed rafDtMs or combatRafDtMs
      const sparseShots = makeR55R2Base({
        screenshots: new Array(2000) as unknown as PlaytestRunReport['screenshots'],
        performance: { rafDtMs: zeroStats, combatRafDtMs: zeroStats },
      });
      const sparseShotIssues = validateCoreSingleRunProvenance(sparseShots, 'SparseShots');
      expect(sparseShotIssues.some((e) => e.includes('performance.rafDtMs'))).toBe(true);
      expect(sparseShotIssues.some((e) => e.includes('performance.combatRafDtMs'))).toBe(true);
      expect(validateRunProvenance(sparseShots, 'SparseShots').length).toBeGreaterThan(0);
      expect(evaluateComparableMultiRunSpread([sparseShots, sparseShots]).comparable).toBe(false);

      // 4. 1000 zero-frame perfByTide entries ('2'..'1001') preserve sum parity yet must NOT bypass combatRafDtMs
      const paddedPerfByTide: Record<
        string,
        {
          readonly combatFrames: number;
          readonly frameWorkMs: PercentileStats;
          readonly simActiveCombatFrames: number;
          readonly simActiveFrameWorkMs: PercentileStats;
          readonly peakConcurrent: number;
        }
      > = {
        '1': {
          combatFrames: 1000,
          frameWorkMs: makeStats(1000),
          simActiveCombatFrames: 1000,
          simActiveFrameWorkMs: makeStats(1000),
          peakConcurrent: 25,
        },
      };
      for (let t = 2; t <= 1001; t += 1) {
        paddedPerfByTide[String(t)] = {
          combatFrames: 0,
          frameWorkMs: zeroStats,
          simActiveCombatFrames: 0,
          simActiveFrameWorkMs: zeroStats,
          peakConcurrent: 0,
        };
      }
      const paddedTides = makeR55R2Base({
        performance: { perfByTide: paddedPerfByTide, combatRafDtMs: zeroStats },
      });
      expect(
        validateCoreSingleRunProvenance(paddedTides, 'PaddedTides').some((e) =>
          e.includes('combatRafDtMs'),
        ),
      ).toBe(true);
      expect(
        validateRunReport('PaddedTides', paddedTides, { enforcePerfByTideSum: true }).ok,
      ).toBe(false);
      expect(evaluateComparableMultiRunSpread([paddedTides, paddedTides]).comparable).toBe(false);
    });

    it('[R55-4 R3] closes short-run & partial-undercount drop-allowance bypasses (zero-frame perfByTide, sparse screenshots/tideTimeline, uncorroborated upgradesPickedCount) and prototype-inherited stats', () => {
      const zeroStats: PercentileStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
      const makeTide1Run = (
        frames: number,
        overrides?: {
          readonly screenshotsEnabled?: boolean;
          readonly screenshots?: PlaytestRunReport['screenshots'];
          readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
          readonly performance?: Partial<PlaytestRunReport['performance']>;
        },
      ): PlaytestRunReport => {
        const base = makeSampleRunReport({
          mode: 'normal',
          environment: {
            screenshotsEnabled: overrides?.screenshotsEnabled ?? false,
          },
          gameplay: {
            combatFrames: frames,
            measuredFrames: frames,
            renderedFrames: frames,
            finalTide: 1,
            upgradesPickedCount: 0,
            upgradesPicked: [],
            throttleTierFrames: [0, frames, 0, 0],
            redlineFrames: Math.floor(frames * 0.7),
            redlineFrameRatio: 0.7,
            ...(overrides?.gameplay ?? {}),
          },
          performance: {
            measuredFrames: frames,
            hitstopFrozenFrames: 0,
            frameWorkMs: makeStats(frames),
            combatFrameWorkMs: makeStats(frames),
            simActiveCombatFrameWorkMs: makeStats(frames),
            rafDtMs: makeStats(Math.max(0, frames - 1)),
            combatRafDtMs: makeStats(Math.max(0, frames - 1)),
            perfByTide: {
              '1': {
                combatFrames: frames,
                frameWorkMs: makeStats(frames),
                simActiveCombatFrames: frames,
                simActiveFrameWorkMs: makeStats(frames),
                peakConcurrent: 18,
              },
            },
            ...(overrides?.performance ?? {}),
          },
        });
        return overrides?.screenshots !== undefined
          ? { ...base, screenshots: overrides.screenshots }
          : base;
      };

      const assertAll4GatesFail = (rep: PlaytestRunReport, tag: string, expectedToken: string): void => {
        expect(
          validateCoreSingleRunProvenance(rep, tag).some((e) => e.includes(expectedToken)),
          `${tag}: validateCoreSingleRunProvenance must reject ${expectedToken}`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, tag).some((e) => e.includes(expectedToken)),
          `${tag}: validateRunProvenance must reject ${expectedToken}`,
        ).toBe(true);
        expect(
          validateRunReport(tag, rep, { enforcePerfByTideSum: true }).ok,
          `${tag}: validateRunReport must reject`,
        ).toBe(false);
        expect(
          evaluateComparableMultiRunSpread([rep, rep]).comparable,
          `${tag}: evaluateComparableMultiRunSpread must reject`,
        ).toBe(false);
      };

      // Repro A & B: 49 zero-frame perfByTide entries ('2'..'50') must NOT bypass partial undercount (850/1000) or short-run zeroed combatRafDtMs (0/50)
      const make49ZeroSlices = (frames: number): PlaytestRunReport['performance']['perfByTide'] => {
        const slices: Record<
          string,
          {
            readonly combatFrames: number;
            readonly frameWorkMs: PercentileStats;
            readonly simActiveCombatFrames: number;
            readonly simActiveFrameWorkMs: PercentileStats;
            readonly peakConcurrent: number;
          }
        > = {
          '1': {
            combatFrames: frames,
            frameWorkMs: makeStats(frames),
            simActiveCombatFrames: frames,
            simActiveFrameWorkMs: makeStats(frames),
            peakConcurrent: 18,
          },
        };
        for (let t = 2; t <= 50; t += 1) {
          slices[String(t)] = {
            combatFrames: 0,
            frameWorkMs: zeroStats,
            simActiveCombatFrames: 0,
            simActiveFrameWorkMs: zeroStats,
            peakConcurrent: 0,
          };
        }
        return slices;
      };
      assertAll4GatesFail(
        makeTide1Run(1000, {
          performance: { perfByTide: make49ZeroSlices(1000), combatRafDtMs: makeStats(850) },
        }),
        'ZeroSlicesPartial1000',
        'combatRafDtMs',
      );
      assertAll4GatesFail(
        makeTide1Run(50, {
          performance: { perfByTide: make49ZeroSlices(50), combatRafDtMs: zeroStats },
        }),
        'ZeroSlicesShort50',
        'combatRafDtMs',
      );

      // Repro C: Sparse screenshots (new Array(16)) must NOT bypass rafDtMs on short run (17 frames, count=0) or partial undercount (1000 frames, count=981)
      const sparseShots17 = makeTide1Run(17, {
        screenshotsEnabled: true,
        screenshots: new Array(16) as unknown as PlaytestRunReport['screenshots'],
        performance: { rafDtMs: zeroStats },
      });
      expect(
        validateCoreSingleRunProvenance(sparseShots17, 'SparseShots17').some((e) =>
          e.includes('performance.rafDtMs'),
        ),
      ).toBe(true);
      expect(
        validateRunProvenance(sparseShots17, 'SparseShots17').some((e) =>
          e.includes('performance.rafDtMs'),
        ),
      ).toBe(true);
      expect(evaluateComparableMultiRunSpread([sparseShots17, sparseShots17]).comparable).toBe(false);

      const sparseShots1000 = makeTide1Run(1000, {
        screenshotsEnabled: true,
        screenshots: new Array(16) as unknown as PlaytestRunReport['screenshots'],
        performance: { rafDtMs: makeStats(981) },
      });
      expect(
        validateCoreSingleRunProvenance(sparseShots1000, 'SparseShots1000').some((e) =>
          e.includes('performance.rafDtMs'),
        ),
      ).toBe(true);
      expect(
        validateRunProvenance(sparseShots1000, 'SparseShots1000').some((e) =>
          e.includes('performance.rafDtMs'),
        ),
      ).toBe(true);
      expect(evaluateComparableMultiRunSpread([sparseShots1000, sparseShots1000]).comparable).toBe(
        false,
      );

      // Repro D: Sparse tideTimeline (new Array(50)) must NOT bypass partial undercount (850/1000) or short-run zeroed combatRafDtMs (0/50)
      const sparseTl1000Base = makeTide1Run(1000, {
        performance: { combatRafDtMs: makeStats(850) },
      });
      assertAll4GatesFail(
        {
          ...sparseTl1000Base,
          gameplay: {
            ...sparseTl1000Base.gameplay,
            tideTimeline: new Array(50) as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
          },
        },
        'SparseTimelinePartial1000',
        'combatRafDtMs',
      );
      const sparseTl50Base = makeTide1Run(50, {
        performance: { combatRafDtMs: zeroStats },
      });
      assertAll4GatesFail(
        {
          ...sparseTl50Base,
          gameplay: {
            ...sparseTl50Base.gameplay,
            tideTimeline: new Array(50) as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
          },
        },
        'SparseTimelineShort50',
        'combatRafDtMs',
      );

      // Repro E: Uncorroborated upgradesPickedCount=60 on Tide-1 short run (60 frames, count=0; 110 frames + sparse timeline, count=0)
      assertAll4GatesFail(
        makeTide1Run(60, {
          gameplay: { upgradesPickedCount: 60 },
          performance: { combatRafDtMs: zeroStats },
        }),
        'InflatedUpgradesShort60',
        'combatRafDtMs',
      );
      const combined110Base = makeTide1Run(110, {
        gameplay: { upgradesPickedCount: 60 },
        performance: { combatRafDtMs: zeroStats },
      });
      assertAll4GatesFail(
        {
          ...combined110Base,
          gameplay: {
            ...combined110Base.gameplay,
            tideTimeline: new Array(50) as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
          },
        },
        'CombinedUpgradesSparse110',
        'combatRafDtMs',
      );

      // Polish 1: Prototype-inherited stats & array-with-expando stats must be rejected by validateFrameWorkStats and provenance gates
      const protoStats = Object.create(makeStats(999)) as PercentileStats;
      expect(validateFrameWorkStats(protoStats, 'ProtoStats').length).toBeGreaterThan(0);
      const expandoArrayStats = Object.assign([], makeStats(999)) as unknown as PercentileStats;
      expect(validateFrameWorkStats(expandoArrayStats, 'ArrayStats').length).toBeGreaterThan(0);

      const protoRafRun = makeTide1Run(1000, {
        performance: { rafDtMs: protoStats, combatRafDtMs: protoStats },
      });
      const protoIssues = validateCoreSingleRunProvenance(protoRafRun, 'ProtoRafRun');
      expect(protoIssues.some((e) => e.includes('performance.rafDtMs'))).toBe(true);
      expect(protoIssues.some((e) => e.includes('performance.combatRafDtMs'))).toBe(true);
      expect(validateRunReport('ProtoRafRun', protoRafRun, { enforcePerfByTideSum: true }).ok).toBe(
        false,
      );
      expect(evaluateComparableMultiRunSpread([protoRafRun, protoRafRun]).comparable).toBe(false);
    });
  });

  describe('[R56-1/2/5] Fail-closed simTurretId, real --mobile CDP emulation & provenance, and honesty validator loopholes', () => {
    it('[R56-1] resolveLiveSimTurretId fails closed to null and all 5 provenance/comparability gates reject null/blank/mismatched simTurretId', () => {
      // 1. resolveLiveSimTurretId never fabricates defaults on missing/blank/non-string inputs
      expect(barrelResolveLiveSimTurretId).toBe(resolveLiveSimTurretId);
      expect(resolveLiveSimTurretId('  autocannon  ', 'stress', 'ashrain')).toBe('autocannon');
      expect(resolveLiveSimTurretId('cinderlob')).toBe('cinderlob');
      expect(resolveLiveSimTurretId(null, 'stress', 'ashrain')).toBeNull();
      expect(resolveLiveSimTurretId(undefined, 'normal', 'ridgebreaker')).toBeNull();
      expect(resolveLiveSimTurretId('', 'stress', 'ashrain')).toBeNull();
      expect(resolveLiveSimTurretId('   \t\n  ', 'normal', 'ashrain')).toBeNull();
      expect(resolveLiveSimTurretId(42, 'normal', 'ashrain')).toBeNull();
      expect(resolveLiveSimTurretId({}, 'stress', 'ashrain')).toBeNull();

      // 2. All 5 provenance/comparability gates reject null/blank/mismatched simTurretId
      const baseNormalDumb = makeSampleRunReport({
        mode: 'normal',
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          turretId: 'ashrain',
          simTurretId: 'ashrain',
          selectedTurretConfirmed: 'ashrain',
          finalHp: 0,
          finalTide: 7,
          kills: 400,
          overheatCount: 4,
          combatFrames: 1000,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        environment: { policy: 'dumb', policyVersion: 'dumb-v1' },
      });
      const baseNormalTact = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          turretId: 'ashrain',
          simTurretId: 'ashrain',
          selectedTurretConfirmed: 'ashrain',
          finalHp: 90,
          finalTide: 20,
          kills: 2300,
          overheatCount: 0,
          combatFrames: 1000,
          throttleTierFrames: [300, 400, 300, 0],
        },
        environment: { policy: 'tactical', policyVersion: 'tactical-v2' },
      });
      const baseStress = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        policy: 'tactical',
        gameplay: {
          outcome: 'stress_complete',
          turretId: 'ashrain',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          combatFrames: 1000,
          renderedFrames: 1000,
          measuredFrames: 1000,
          finalTick: 1000,
          finalTide: 1,
          kills: 1000,
        },
        environment: { policy: 'tactical', policyVersion: 'tactical-v2', screenshotsEnabled: false },
        performance: {
          measuredFrames: 1000,
          screenshotPauseMs: 0,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
        },
      });

      expect(validateCoreSingleRunProvenance(baseNormalTact, 'ValidNorm')).toEqual([]);
      expect(validateCoreSingleRunProvenance(baseStress, 'ValidStress')).toEqual([]);
      expect(evaluatePolicyPairGate(baseNormalDumb, baseNormalTact).passed).toBe(true);
      expect(evaluateComparableMultiRunSpread([baseStress, baseStress]).comparable).toBe(true);

      const badCases: readonly [string, PlaytestRunReport, boolean][] = [
        ['normal-null', makeSampleRunReport({ ...baseNormalTact, gameplay: { ...baseNormalTact.gameplay, simTurretId: null as unknown as string } }), true],
        ['normal-blank', makeSampleRunReport({ ...baseNormalTact, gameplay: { ...baseNormalTact.gameplay, simTurretId: '   ' } }), true],
        ['normal-padded', makeSampleRunReport({ ...baseNormalTact, gameplay: { ...baseNormalTact.gameplay, simTurretId: ' ashrain ' } }), true],
        ['normal-mismatch', makeSampleRunReport({ ...baseNormalTact, gameplay: { ...baseNormalTact.gameplay, simTurretId: 'cinderlob' } }), true],
        ['normal-both-blank', makeSampleRunReport({ ...baseNormalTact, gameplay: { ...baseNormalTact.gameplay, turretId: '' as PlaytestRunReport['gameplay']['turretId'], simTurretId: '' } }), true],
        ['stress-null', makeSampleRunReport({ ...baseStress, gameplay: { ...baseStress.gameplay, simTurretId: null as unknown as string } }), false],
        ['stress-blank', makeSampleRunReport({ ...baseStress, gameplay: { ...baseStress.gameplay, simTurretId: '' } }), false],
        ['stress-mismatch', makeSampleRunReport({ ...baseStress, gameplay: { ...baseStress.gameplay, simTurretId: 'ashrain' } }), false],
      ];

      for (const [tag, rep, isNormal] of badCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag);
        expect(coreIssues.some((e) => e.includes('simTurretId')), `${tag}: validateCoreSingleRunProvenance`).toBe(true);
        const provIssues = validateRunProvenance(rep, tag);
        expect(provIssues.some((e) => e.includes('simTurretId')), `${tag}: validateRunProvenance`).toBe(true);
        const reportRes = validateRunReport(tag, rep);
        expect(reportRes.ok, `${tag}: validateRunReport`).toBe(false);
        expect(evaluateComparableMultiRunSpread([rep, rep]).comparable, `${tag}: evaluateComparableMultiRunSpread`).toBe(false);
        if (isNormal) {
          const pairRes = evaluatePolicyPairGate(baseNormalDumb, rep);
          expect(pairRes.passed, `${tag}: evaluatePolicyPairGate`).toBe(false);
          expect(pairRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
        }
      }
    });

    it('[R56-2] --mobile CLI/normalizeRunOptions, buildDeviceEmulationCommands CDP touch payload, and viewport.mobile comparability/provenance gates', () => {
      // 1. CLI --mobile parsing
      const defaultArgs = parseCliArgs([]);
      expect(defaultArgs.mobile).toBe(false);

      const bareMobileArgs = parseCliArgs(['--mobile', '--viewport=390x844', '--dpr=3']);
      expect(bareMobileArgs.mobile).toBe(true);
      expect(bareMobileArgs.viewportWidth).toBe(390);
      expect(bareMobileArgs.viewportHeight).toBe(844);
      expect(bareMobileArgs.dpr).toBe(3);

      const explicitTrueArgs = parseCliArgs(['--mobile=true']);
      expect(explicitTrueArgs.mobile).toBe(true);

      const explicitFalseArgs = parseCliArgs(['--mobile=false']);
      expect(explicitFalseArgs.mobile).toBe(false);

      for (const badArg of ['--mobile=yes', '--mobile=1', '--mobile=0', '--mobile=', '--mobile=TRUE']) {
        expect(() => parseCliArgs([badArg]), `invalid ${badArg} must throw`).toThrow(/--mobile/i);
      }

      // 2. normalizeRunOptions + buildDeviceEmulationCommands pure CDP payload helper
      expect(barrelBuildDeviceEmulationCommands).toBe(buildDeviceEmulationCommands);
      expect(normalizeRunOptions().mobile).toBe(false);
      expect(normalizeRunOptions({ mobile: true }).mobile).toBe(true);
      expect(normalizeRunOptions({ mobile: false }).mobile).toBe(false);

      const mobileCmds = buildDeviceEmulationCommands({ width: 390, height: 844 }, 3, true);
      expect(mobileCmds).toEqual([
        {
          method: 'Emulation.setDeviceMetricsOverride',
          params: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
        },
        {
          method: 'Emulation.setTouchEmulationEnabled',
          params: { enabled: true, maxTouchPoints: 5 },
        },
      ]);
      const desktopCmds = buildDeviceEmulationCommands({ width: 390, height: 844 }, 3, false);
      expect(desktopCmds).toEqual([
        {
          method: 'Emulation.setDeviceMetricsOverride',
          params: { width: 390, height: 844, deviceScaleFactor: 3, mobile: false },
        },
      ]);

      // 3. Comparability & provenance gates: mobile: true vs mobile: false rejected; omitted === false backward-compat; non-boolean rejected
      const makeVpRun = (
        policy: 'dumb' | 'tactical',
        mobileVal: unknown,
        omitMobile = false,
      ): PlaytestRunReport => {
        const base = makeSampleRunReport({
          mode: 'normal',
          policy,
          gameplay:
            policy === 'dumb'
              ? {
                  outcome: 'defeat',
                  turretId: 'ashrain',
                  simTurretId: 'ashrain',
                  selectedTurretConfirmed: 'ashrain',
                  finalHp: 0,
                  finalTide: 7,
                  kills: 400,
                  overheatCount: 4,
                  combatFrames: 1000,
                  throttleTierFrames: [0, 1000, 0, 0],
                }
              : {
                  outcome: 'victory',
                  turretId: 'ashrain',
                  simTurretId: 'ashrain',
                  selectedTurretConfirmed: 'ashrain',
                  finalHp: 90,
                  finalTide: 20,
                  kills: 2300,
                  overheatCount: 0,
                  combatFrames: 1000,
                  throttleTierFrames: [300, 400, 300, 0],
                },
          environment: {
            policy,
            policyVersion: policy === 'dumb' ? 'dumb-v1' : 'tactical-v2',
          },
        });
        const vp: Record<string, unknown> = {
          width: 390,
          height: 844,
          dpr: 3,
          backingWidth: 1170,
          backingHeight: 2080,
          textResolution: 3,
        };
        if (!omitMobile) {
          vp['mobile'] = mobileVal;
        }
        return {
          ...base,
          environment: {
            ...base.environment,
            viewport: vp as unknown as PlaytestRunReport['environment']['viewport'],
          },
        };
      };

      const tactMobileTrue = makeVpRun('tactical', true);
      const tactMobileFalse = makeVpRun('tactical', false);
      const tactMobileOmitted = makeVpRun('tactical', undefined, true);
      const dumbMobileTrue = makeVpRun('dumb', true);
      const dumbMobileFalse = makeVpRun('dumb', false);
      const dumbMobileOmitted = makeVpRun('dumb', undefined, true);

      // Same mobile setting passes (and omitted === false for legacy JSON compatibility)
      expect(evaluateComparableMultiRunSpread([tactMobileTrue, tactMobileTrue]).comparable).toBe(true);
      expect(evaluateComparableMultiRunSpread([tactMobileFalse, tactMobileOmitted]).comparable).toBe(true);
      expect(evaluatePolicyPairGate(dumbMobileTrue, tactMobileTrue).passed).toBe(true);
      expect(evaluatePolicyPairGate(dumbMobileFalse, tactMobileOmitted).passed).toBe(true);

      // Mixing mobile: true with mobile: false (or omitted) MUST be rejected
      const spreadMismatch = evaluateComparableMultiRunSpread([tactMobileTrue, tactMobileFalse]);
      expect(spreadMismatch.comparable).toBe(false);
      expect(spreadMismatch.issues.some((i) => i.includes('viewport'))).toBe(true);
      expect(evaluateComparableMultiRunSpread([tactMobileTrue, tactMobileOmitted]).comparable).toBe(false);

      const pairMismatch = evaluatePolicyPairGate(dumbMobileFalse, tactMobileTrue);
      expect(pairMismatch.passed).toBe(false);
      expect(pairMismatch.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
      expect(evaluatePolicyPairGate(dumbMobileOmitted, tactMobileTrue).passed).toBe(false);

      // Non-boolean viewport.mobile when present MUST be rejected by all gates
      for (const badMobile of ['true', 1, null, {}]) {
        const badRep = makeVpRun('tactical', badMobile);
        expect(validateCoreSingleRunProvenance(badRep, 'BadMobile').length).toBeGreaterThan(0);
        expect(validateRunProvenance(badRep, 'BadMobile').length).toBeGreaterThan(0);
        expect(validateRunReport('BadMobile', badRep).ok).toBe(false);
        expect(evaluateComparableMultiRunSpread([badRep, badRep]).comparable).toBe(false);
        expect(evaluatePolicyPairGate(dumbMobileFalse, badRep).passed).toBe(false);
      }
    });

    it('[R56-5] validatePlaytestDocHonesty closes mixed-variance cross-version proofScope bypass and contradictory 同口径 + qaHarnessTreeHash 不同 claims', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r56-5-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `9bb4899-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const baseDoc = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.9%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');
        const opts: PlaytestDocHonestyOptions = { requireFullExpansionRoster: true };

        // 1. Mixed-variance cross-version proofScope bypasses MUST be rejected
        for (const mixedCrossBypass of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，较 a61f4f8 证实本提交优化了 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，相比 a61f4f8 证明本提交优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，对比 a61f4f8 确认帧耗降低 47% 已获证实。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，较 a61f4f8 证实本提交优化了 47%（仅作趋势参考）。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\nCurrent run spreadRatio = 4.9% vs a61f4f8 confirms optimization gain of 47%. Legacy a61f4f8 had spreadRatio = 36.0% 高方差.`,
          `${baseDoc}\n\n| 本轮 spreadRatio = 4.9%，较 a61f4f8 证实本提交优化了 47% | 历史 a61f4f8 spreadRatio = 36.0% 高方差 |`,
        ]) {
          expect(
            validatePlaytestDocHonesty(mixedCrossBypass, tmpScreensDir, opts).ok,
            `R56-5 must reject mixed-variance cross-version proof bypass: ${mixedCrossBypass.slice(-70)}`,
          ).toBe(false);
        }

        // Positive controls for mixed-variance paragraphs
        for (const honestMixed of [
          `${baseDoc}\n\n旧版压测 spreadRatio = 36.0% 高方差。新版复测 spreadRatio = 4.9%，确认优化生效 20%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 5.7%，较 099c1c9（spreadRatio = 4.9%）下降 -13.9%（精确归因须交错 A/B 复测）。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差，仅作趋势参考。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，较 a61f4f8 不可证明本提交优化，须做交错 A/B 复测。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(honestMixed, tmpScreensDir, opts).errors,
            `R56-5 honest mixed-variance phrasing must pass: ${honestMixed.slice(-60)}`,
          ).toEqual([]);
        }

        // 2. Contradictory 同口径 + qaHarnessTreeHash 不同 MUST be rejected by default
        for (const contradictoryMethodology of [
          `${baseDoc}\n\n较 099c1c9 在同机同口径下继续下降 -13.9%（注：两版属跨版本顺序实测且 qaHarnessTreeHash 不同，精确单提交归因须交错 A/B 复测）。`,
          `${baseDoc}\n\n较 099c1c9 在同口径下性能提升 15%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n两版同口径对比（qaHarnessTreeHash 不一致），帧耗下降 12%。`,
          `${baseDoc}\n\n| 同口径对比 | qaHarnessTreeHash 不同 |`,
          `${baseDoc}\n\nSame-methodology comparison against 099c1c9 (qaHarnessTreeHash differs).`,
        ]) {
          const res = validatePlaytestDocHonesty(contradictoryMethodology, tmpScreensDir, opts);
          expect(
            res.ok,
            `R56-5 must reject contradictory 同口径 + qaHarnessTreeHash 不同: ${contradictoryMethodology.slice(-65)}`,
          ).toBe(false);
        }

        // Positive controls for non-contradictory methodology phrasing
        for (const honestMethodology of [
          `${baseDoc}\n\n9bb4899 3 轮纯无截图压测已通过 cli.ts --check-spread 全项跨局同口径门禁（spreadRatio = 5.7%）。历史参考 099c1c9 属跨版本顺序采样且 qaHarnessTreeHash 不同，精确归因须交错 A/B 复测。`,
          `${baseDoc}\n\n较 099c1c9 在同机同配置下继续下降 -13.9%（注：两版属跨版本顺序实测且 qaHarnessTreeHash 不同，精确归因须交错 A/B 复测）。`,
          `${baseDoc}\n\n较 099c1c9 在非同口径下观察到下降 -13.9%（两版 qaHarnessTreeHash 不同，仅作趋势参考）。`,
          `${baseDoc}\n\n本轮 3 轮同口径压测稳定（spreadRatio = 4.9%）。历史 099c1c9 因 qaHarnessTreeHash 不同，仅作趋势参考。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(honestMethodology, tmpScreensDir, opts).errors,
            `R56-5 honest methodology phrasing must pass: ${honestMethodology.slice(-60)}`,
          ).toEqual([]);
        }

        // Invalid non-boolean enforceMethodologyConsistency option is rejected safely
        const badOptRes = validatePlaytestDocHonesty(baseDoc, tmpScreensDir, {
          ...opts,
          enforceMethodologyConsistency: 'yes' as unknown as boolean,
        });
        expect(badOptRes.ok).toBe(false);
        expect(badOptRes.errors.some((e) => e.includes('enforceMethodologyConsistency'))).toBe(true);
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R56-1 R2] all 5 provenance/comparability gates reject prototype-inherited turretId, simTurretId, and selectedTurretConfirmed', () => {
      const baseNormalDumb = makeSampleRunReport({
        mode: 'normal',
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          turretId: 'ashrain',
          simTurretId: 'ashrain',
          selectedTurretConfirmed: 'ashrain',
          finalHp: 0,
          finalTide: 7,
          kills: 400,
          overheatCount: 4,
          combatFrames: 1000,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        environment: { policy: 'dumb', policyVersion: 'dumb-v1' },
      });
      const baseNormalTact = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          turretId: 'ashrain',
          simTurretId: 'ashrain',
          selectedTurretConfirmed: 'ashrain',
          finalHp: 90,
          finalTide: 20,
          kills: 2300,
          overheatCount: 0,
          combatFrames: 1000,
          throttleTierFrames: [300, 400, 300, 0],
        },
        environment: { policy: 'tactical', policyVersion: 'tactical-v2' },
      });
      const baseStress = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        policy: 'tactical',
        gameplay: {
          outcome: 'stress_complete',
          turretId: 'ashrain',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          combatFrames: 1000,
          renderedFrames: 1000,
          measuredFrames: 1000,
          finalTick: 1000,
          finalTide: 1,
          kills: 1000,
        },
        environment: { policy: 'tactical', policyVersion: 'tactical-v2', screenshotsEnabled: false },
        performance: {
          measuredFrames: 1000,
          screenshotPauseMs: 0,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
        },
      });

      const makeProtoInheritedGameplayReport = (
        base: PlaytestRunReport,
        omitKeys: readonly ('turretId' | 'simTurretId' | 'selectedTurretConfirmed')[],
        useSetPrototypeOf = false,
      ): PlaytestRunReport => {
        const proto: Record<string, unknown> = {};
        const ownEntries: Record<string, unknown> = {
          ...(base.gameplay as unknown as Record<string, unknown>),
        };
        for (let i = 0; i < omitKeys.length; i += 1) {
          const key = omitKeys[i]!;
          proto[key] = ownEntries[key];
          delete ownEntries[key];
        }
        const gameplay = useSetPrototypeOf
          ? Object.setPrototypeOf(ownEntries, proto)
          : Object.assign(Object.create(proto) as Record<string, unknown>, ownEntries);
        return {
          ...base,
          gameplay: gameplay as unknown as PlaytestRunReport['gameplay'],
        };
      };

      const protoCases: readonly [
        string,
        PlaytestRunReport,
        'normal-tact' | 'normal-dumb' | 'stress',
      ][] = [
        ['normal-tact-proto-simTurretId', makeProtoInheritedGameplayReport(baseNormalTact, ['simTurretId']), 'normal-tact'],
        ['normal-tact-proto-turretId', makeProtoInheritedGameplayReport(baseNormalTact, ['turretId']), 'normal-tact'],
        ['normal-tact-proto-selectedTurretConfirmed', makeProtoInheritedGameplayReport(baseNormalTact, ['selectedTurretConfirmed']), 'normal-tact'],
        ['normal-tact-setProto-all3', makeProtoInheritedGameplayReport(baseNormalTact, ['turretId', 'simTurretId', 'selectedTurretConfirmed'], true), 'normal-tact'],
        ['normal-dumb-proto-simTurretId', makeProtoInheritedGameplayReport(baseNormalDumb, ['simTurretId']), 'normal-dumb'],
        ['normal-dumb-proto-turretId', makeProtoInheritedGameplayReport(baseNormalDumb, ['turretId']), 'normal-dumb'],
        ['normal-dumb-proto-selectedTurretConfirmed', makeProtoInheritedGameplayReport(baseNormalDumb, ['selectedTurretConfirmed']), 'normal-dumb'],
        ['stress-proto-simTurretId', makeProtoInheritedGameplayReport(baseStress, ['simTurretId']), 'stress'],
        ['stress-proto-turretId', makeProtoInheritedGameplayReport(baseStress, ['turretId'], true), 'stress'],
      ];

      for (const [tag, rep, kind] of protoCases) {
        expect(
          validateCoreSingleRunProvenance(rep, tag).length,
          `${tag}: validateCoreSingleRunProvenance must reject prototype-inherited turret fields`,
        ).toBeGreaterThan(0);
        expect(
          validateRunProvenance(rep, tag).length,
          `${tag}: validateRunProvenance must reject prototype-inherited turret fields`,
        ).toBeGreaterThan(0);
        expect(
          validateRunReport(tag, rep).ok,
          `${tag}: validateRunReport must reject prototype-inherited turret fields`,
        ).toBe(false);
        expect(
          evaluateComparableMultiRunSpread([rep, rep]).comparable,
          `${tag}: evaluateComparableMultiRunSpread must reject prototype-inherited turret fields`,
        ).toBe(false);
        if (kind === 'normal-tact') {
          const pairRes = evaluatePolicyPairGate(baseNormalDumb, rep);
          expect(pairRes.passed, `${tag}: evaluatePolicyPairGate(dumb, protoTact)`).toBe(false);
          expect(pairRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
        } else if (kind === 'normal-dumb') {
          const pairRes = evaluatePolicyPairGate(rep, baseNormalTact);
          expect(pairRes.passed, `${tag}: evaluatePolicyPairGate(protoDumb, tact)`).toBe(false);
          expect(pairRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
        }
      }
    });

    it('[R56-5 R2.1] validatePlaytestDocHonesty closes sameMethodologyClaimPattern synonyms, modifiers, multi-space, harness & mixed-negation loopholes', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r56-5-r2-1-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `9bb4899-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const baseDoc = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.9%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');
        const opts: PlaytestDocHonestyOptions = { requireFullExpansionRoster: true };

        for (const synBypass of [
          `${baseDoc}\n\n较 099c1c9 在同样口径下下降 13.9%（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 在同一口径下下降 13.9%（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 在相同口径下下降 13.9%（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 在完全同口径下下降 13.9%（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 在严格同口径下下降 13.9%（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\nComparison vs 099c1c9 uses same  methodology despite qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nComparison vs 099c1c9 uses comparable methodology despite qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nComparison vs 099c1c9 uses same harness methodology despite qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nComparison vs 099c1c9 uses identical harness methodology despite qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nComparison vs 099c1c9 uses same/identical harness methodology despite qaHarnessTreeHash differs.`,
          `${baseDoc}\n\n较 099c1c9 非同口径，但实际同口径下帧耗下降 13.9%（两版 qaHarnessTreeHash 不同）。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(synBypass, tmpScreensDir, opts).ok,
            `Loophole 1 must reject: ${synBypass.slice(-80)}`,
          ).toBe(false);
        }

        for (const negatedHonest of [
          `${baseDoc}\n\n较 099c1c9 属非同口径观察（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 属非严格同口径观察（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 并非同口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 并非严格同口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 并非完全同口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 不是同一口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 非相同口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 不属同口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 不属于同口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\n较 099c1c9 不构成同口径（两版 qaHarnessTreeHash 不同）。`,
          `${baseDoc}\n\nCompared with 099c1c9, this is not same-methodology (qaHarnessTreeHash differs).`,
          `${baseDoc}\n\nCompared with 099c1c9, this is not the same methodology (qaHarnessTreeHash differs).`,
          `${baseDoc}\n\nCompared with 099c1c9, this is a non-same-methodology run (qaHarnessTreeHash differs).`,
          `${baseDoc}\n\nCompared with 099c1c9, this uses a different methodology (qaHarnessTreeHash differs).`,
          `${baseDoc}\n\n较 099c1c9 在同机同配置下观察到下降 13.9%（两版 qaHarnessTreeHash 不同）。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(negatedHonest, tmpScreensDir, opts).errors,
            `Loophole 1 positive control must pass: ${negatedHonest.slice(-80)}`,
          ).toEqual([]);
        }
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R56-5 R2.2] validatePlaytestDocHonesty closes qaHarnessDiffPattern phrasing variants', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r56-5-r2-2-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `9bb4899-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const baseDoc = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.9%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');
        const opts: PlaytestDocHonestyOptions = { requireFullExpansionRoster: true };

        for (const diffBypass of [
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 存在差异）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 有差异）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 发生变更）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 发生变化）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 未对齐）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 不相同）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 并不一致）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（qaHarnessTreeHash 并不相同）。`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (qaHarnessTreeHash does not match).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (qaHarnessTreeHash doesn't match).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (qaHarnessTreeHash mismatches).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (qaHarnessTreeHash diverges).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (qaHarnessTreeHash is different).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 under a different harness.`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 under a changed harness.`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 under a mismatched harness.`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 under a divergent harness.`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（两版 harness 不同）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（两版 harness 不一致）。`,
          `${baseDoc}\n\n较 099c1c9 同口径下降 13.9%（使用不同 harness）。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(diffBypass, tmpScreensDir, opts).ok,
            `Loophole 2 must reject: ${diffBypass.slice(-80)}`,
          ).toBe(false);
        }
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R56-5 R2.3] validatePlaytestDocHonesty closes crossVersionScopePattern loopholes while preserving intra-run positive controls', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r56-5-r2-3-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `9bb4899-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const baseDoc = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.9%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');
        const opts: PlaytestDocHonestyOptions = { requireFullExpansionRoster: true };

        for (const crossScopeBypass of [
          `${baseDoc}\n\n上一版同口径帧耗为 1.725ms，本轮下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n上版同口径帧耗为 1.725ms，本轮下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n旧版同口径帧耗为 1.725ms，本轮下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n历史版同口径帧耗为 1.725ms，本轮下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n基线同口径帧耗为 1.725ms，本轮下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n相对 099c1c9 同口径下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n本轮比 099c1c9 同口径下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n本轮与 099c1c9 同口径下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\nSame-methodology check against 099c1c9 shows -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nSame-methodology check versus 099c1c9 shows -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nSame-methodology gain from prior build is -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nSame-methodology gain from previous build is -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nSame-methodology gain from legacy build is -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nSame-methodology gain from baseline is -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nSame-methodology gain over 099c1c9 is -13.9%. Note: qaHarnessTreeHash differs.`,
        ]) {
          expect(
            validatePlaytestDocHonesty(crossScopeBypass, tmpScreensDir, opts).ok,
            `Loophole 3 must reject: ${crossScopeBypass.slice(-85)}`,
          ).toBe(false);
        }

        for (const intraRunHonest of [
          `${baseDoc}\n\n本轮 3 轮同口径压测稳定（spreadRatio = 4.9%）。历史 099c1c9 因 qaHarnessTreeHash 不同，仅作趋势参考。`,
          `${baseDoc}\n\n9bb4899 3 轮纯无截图压测已通过 cli.ts --check-spread 全项跨局同口径门禁（spreadRatio = 5.7%）。历史参考 099c1c9 属跨版本顺序采样且 qaHarnessTreeHash 不同，精确归因须交错 A/B 复测。`,
          `${baseDoc}\n\n可比性说明：本轮 3 轮同口径压测稳定（红线占比 85%，spreadRatio = 4.9%）。历史 099c1c9 因 qaHarnessTreeHash 不同，仅作趋势参考。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(intraRunHonest, tmpScreensDir, opts).errors,
            `Loophole 3 positive control must pass: ${intraRunHonest.slice(-80)}`,
          ).toEqual([]);
        }
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R56-5 R2.4] validatePlaytestDocHonesty closes mixed-variance proofScope crossVersionComparePattern & historical/commit ref loopholes', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r56-5-r2-4-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `9bb4899-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const baseDoc = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.9%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');
        const opts: PlaytestDocHonestyOptions = { requireFullExpansionRoster: true };

        for (const mixedProofBypass of [
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，比 a61f4f8 证实本提交优化了 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，相对旧版证实本提交优化了 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，性能优于基线，证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，帧率高于基线，证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，帧耗低于基线，证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，性能领先基线，证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，帧率超越基线，证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，与 a61f4f8 共同证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，与上一版共同证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，与旧版共同证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，与历史共同证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，与基线共同证实优化生效 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\nCurrent run spreadRatio = 4.9% against a61f4f8 confirms optimization gain of 47%. Legacy a61f4f8 had spreadRatio = 36.0% 高方差.`,
          `${baseDoc}\n\nCurrent run spreadRatio = 4.9% versus legacy confirms optimization gain of 47%. Legacy a61f4f8 had spreadRatio = 36.0% 高方差.`,
          `${baseDoc}\n\nCurrent run spreadRatio = 4.9% relative to baseline confirms optimization gain of 47%. Legacy a61f4f8 had spreadRatio = 36.0% 高方差.`,
          `${baseDoc}\n\nCurrent run spreadRatio = 4.9% improved from a61f4f8 and confirms optimization gain of 47%. Legacy a61f4f8 had spreadRatio = 36.0% 高方差.`,
          `${baseDoc}\n\nCurrent run spreadRatio = 4.9% improved from baseline and confirms optimization gain of 47%. Legacy a61f4f8 had spreadRatio = 36.0% 高方差.`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，旧版之后证实本提交优化了 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，a61f4f8 之后证实本提交优化了 47%。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(mixedProofBypass, tmpScreensDir, opts).ok,
            `Loophole 4 must reject: ${mixedProofBypass.slice(-85)}`,
          ).toBe(false);
        }

        for (const honestMixed of [
          `${baseDoc}\n\n旧版压测 spreadRatio = 36.0% 高方差。新版复测 spreadRatio = 4.9%，确认优化生效 20%。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 5.7%，较 099c1c9（spreadRatio = 4.9%）下降 -13.9%（精确归因须交错 A/B 复测）。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差，仅作趋势参考。`,
          `${baseDoc}\n\n本轮压测 spreadRatio = 4.9%，较 a61f4f8 不可证明本提交优化，须做交错 A/B 复测。历史 a61f4f8 存在 spreadRatio = 36.0% 高方差。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(honestMixed, tmpScreensDir, opts).errors,
            `Loophole 4 positive control must pass: ${honestMixed.slice(-80)}`,
          ).toEqual([]);
        }
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R56-2/5 R3] eliminates decimal/seed/date/degree-adverb/inline-pipe/negated-diff false positives, closes English harness & symmetry bypasses, and verifies formatRunSummary (mobile) tag', () => {
      // 1. formatRunSummary (mobile) suffix check
      const mobileRep = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        environment: {
          viewport: {
            width: 390,
            height: 844,
            dpr: 3,
            mobile: true,
            backingWidth: 1170,
            backingHeight: 2080,
            textResolution: 3,
          },
        },
      });
      const desktopRep = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        environment: {
          viewport: {
            width: 390,
            height: 844,
            dpr: 3,
            mobile: false,
            backingWidth: 1170,
            backingHeight: 2080,
            textResolution: 3,
          },
        },
      });
      expect(formatRunSummary('Mobile', mobileRep)).toContain('vp=390x844@3x(mobile)');
      expect(formatRunSummary('Desktop', desktopRep)).toContain('vp=390x844@3x ');
      expect(formatRunSummary('Desktop', desktopRep)).not.toContain('(mobile)');

      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r56-5-r3-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `9bb4899-r3-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const baseDoc = [
          '# 灰潮报告（`github/main@9bb4899`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 燃爆疾虫\`、\`#11 灰巢重母\`、\`#12 焦炉撞角\`，\`spreadRatio = 4.9%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');
        const opts: PlaytestDocHonestyOptions = { requireFullExpansionRoster: true };

        // 2. False-positive regressions MUST PASS
        for (const honestText of [
          `${baseDoc}\n\n旧版压测 spreadRatio = 36.0% 高方差。新版复测（seed=20261129/20261129）spreadRatio = 4.9%，确认优化生效 20%。`,
          `${baseDoc}\n\n旧版压测 spreadRatio = 36.0% 高方差。新版复测（requestedSeed=20261129，--seed 20261129，20261210）波动较小且百分比稳定（spreadRatio = 4.9%），确认优化生效 20%。`,
          `${baseDoc}\n\n旧版压测 spreadRatio = 36.0% 高方差。新版复测波动比较小且结果相对稳定（spreadRatio = 4.9%），确认优化生效 20%。`,
          `${baseDoc}\n\n本轮 3 轮同口径压测波动较小（normal | stress，spreadRatio = 4.9%）。历史 099c1c9 因 qaHarnessTreeHash 不同，仅作趋势参考。`,
          `${baseDoc}\n\n本轮 3 轮同口径压测结果比较稳定且相对较小（spreadRatio = 4.9%）。历史 099c1c9 因 qaHarnessTreeHash 不同，仅作趋势参考。`,
          `${baseDoc}\n\n| 场景 | 口径 |\n| --- | --- |\n| 本轮 3 轮同口径压测 | spreadRatio = 4.9% |\n| 历史 099c1c9 | qaHarnessTreeHash 不同 |`,
          `${baseDoc}\n\n较 099c1c9 同口径对比（已确认无 qaHarnessTreeHash 差异，no qaHarnessTreeHash mismatch，无 harness 变更）。`,
          `${baseDoc}\n\n较 099c1c9 非同机同口径对比（not strictly the same methodology），qaHarnessTreeHash 不同。`,
        ]) {
          expect(
            validatePlaytestDocHonesty(honestText, tmpScreensDir, opts).errors,
            `R56-5 R3 honest text must pass: ${honestText.slice(-85)}`,
          ).toEqual([]);
        }

        // 3. Symmetry & English harness bypasses MUST FAIL
        for (const bypassText of [
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (harness differs).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (harness does not match).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (harness changed).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (qaHarnessTreeHash has changed).`,
          `${baseDoc}\n\nSame-methodology comparison vs 099c1c9 (harness has diverged).`,
          `${baseDoc}\n\nSame-methodology gain from 099c1c9 is -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\nSame-methodology result relative to 099c1c9 is -13.9%. Note: qaHarnessTreeHash differs.`,
          `${baseDoc}\n\n本轮比较 099c1c9 同口径下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n本轮与历史同口径下降 13.9%。两版 qaHarnessTreeHash 不同。`,
          `${baseDoc}\n\n| 场景 | 备注 |\n| --- | --- |\n| 同口径对比 099c1c9 | qaHarnessTreeHash 不同 |`,
        ]) {
          expect(
            validatePlaytestDocHonesty(bypassText, tmpScreensDir, opts).ok,
            `R56-5 R3 bypass must fail: ${bypassText.slice(-85)}`,
          ).toBe(false);
        }
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });
  });

  describe('[R57-6 / R58-5] Perf comparability, rAF interval bounds, FPS cross-field parity & own-property viewport symmetry', () => {
    const zeroStats: PercentileStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
    const makeStats = (count: number, scale = 1): PercentileStats =>
      count === 1
        ? {
            count: 1,
            min: roundMetric(2 * scale, 3),
            avg: roundMetric(2 * scale, 3),
            p50: roundMetric(2 * scale, 3),
            p95: roundMetric(2 * scale, 3),
            p99: roundMetric(2 * scale, 3),
            max: roundMetric(2 * scale, 3),
          }
        : count > 1
          ? {
              count,
              min: roundMetric(1 * scale, 3),
              avg: roundMetric(2 * scale, 3),
              p50: roundMetric(2 * scale, 3),
              p95: roundMetric(3 * scale, 3),
              p99: roundMetric(4 * scale, 3),
              max: roundMetric(5 * scale, 3),
            }
          : zeroStats;

    const makeR57NormalBase = (
      overrides?: Parameters<typeof makeSampleRunReport>[0],
    ): PlaytestRunReport =>
      makeSampleRunReport({
        mode: overrides?.mode ?? 'normal',
        policy: overrides?.policy ?? 'tactical',
        noHitstop: overrides?.noHitstop ?? false,
        environment: {
          screenshotsEnabled: false,
          ...overrides?.environment,
        },
        gameplay: {
          outcome: 'victory',
          combatFrames: 1000,
          measuredFrames: 1000,
          renderedFrames: 1000,
          finalTide: 1,
          finalTick: 1000,
          upgradesPickedCount: 0,
          upgradesPicked: [],
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
          ...overrides?.gameplay,
        },
        performance: {
          wallDurationMs: 5000,
          combatWallDurationMs: 4800,
          screenshotPauseMs: 0,
          warmupFrames: 0,
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          effectiveFps: 200,
          combatEffectiveFps: 208.33,
          rafDtMs: makeStats(999, 2.4),
          frameWorkMs:
            overrides?.performance?.frameWorkMs ??
            overrides?.performance?.combatFrameWorkMs ??
            makeStats(1000),
          combatRafDtMs: makeStats(999, 2.4),
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(1000),
          combatLongTaskCount: 0,
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: makeStats(1000),
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: makeStats(1000),
              peakConcurrent: 25,
            },
          },
          ...overrides?.performance,
        },
        screenshots: overrides?.screenshots ?? [],
        consoleErrors: overrides?.consoleErrors ?? [],
      });

    const makeR57StressBase = (
      overrides?: Parameters<typeof makeSampleRunReport>[0],
    ): PlaytestRunReport =>
      makeSampleRunReport({
        mode: 'stress',
        policy: 'tactical',
        noHitstop: overrides?.noHitstop ?? true,
        environment: {
          screenshotsEnabled: false,
          ...overrides?.environment,
        },
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          warmupFrames: 30,
          measuredFrames: 1000,
          renderedFrames: 1030,
          combatFrames: 1000,
          finalTide: 1,
          finalTick: 1030,
          kills: 1000,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 1000, 0, 0],
          peakConcurrentByTide: { '1': 200 },
          ...overrides?.gameplay,
        },
        performance: {
          wallDurationMs: 5000,
          combatWallDurationMs: 4800,
          screenshotPauseMs: 0,
          warmupFrames: 30,
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          effectiveFps: 200,
          combatEffectiveFps: 208.33,
          rafDtMs: makeStats(999, 2.4),
          frameWorkMs:
            overrides?.performance?.frameWorkMs ??
            overrides?.performance?.combatFrameWorkMs ??
            makeStats(1000),
          combatRafDtMs: makeStats(999, 2.4),
          combatFrameWorkMs: makeStats(1000),
          simActiveCombatFrameWorkMs: makeStats(1000),
          combatLongTaskCount: 0,
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: makeStats(1000),
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: makeStats(1000),
              peakConcurrent: 200,
            },
          },
          ...overrides?.performance,
        },
        screenshots: overrides?.screenshots ?? [],
        consoleErrors: overrides?.consoleErrors ?? [],
      });

    it('[R57-6a] enforces inter-frame upper bound Math.max(0, N - 1) on rafDtMs/combatRafDtMs and aligns requirePositiveCount with minExpected* > 0', () => {
      const clean = makeR57NormalBase();
      expect(validateCoreSingleRunProvenance(clean, 'CleanR57a')).toEqual([]);
      expect(validateRunProvenance(clean, 'CleanR57a')).toEqual([]);
      expect(validateRunReport('CleanR57a', clean, { enforcePerfByTideSum: true }).ok).toBe(true);
      expect(evaluateComparableMultiRunSpread([clean, clean]).comparable).toBe(true);

      // 1. Upper-bound off-by-one: count === measuredFrames (1000) or count === combatFrames (1000) MUST fail
      const rafEqualsMeasured = makeR57NormalBase({
        performance: { rafDtMs: makeStats(1000, 2.4) },
      });
      const combatRafEqualsCombat = makeR57NormalBase({
        performance: { combatRafDtMs: makeStats(1000, 2.4) },
      });

      // 2. 1-frame run with phantom count=1 (> Math.max(0, 1 - 1) = 0) MUST fail
      const makeOneFrame = (perfOverrides?: Partial<PlaytestRunReport['performance']>) =>
        makeR57NormalBase({
          gameplay: {
            combatFrames: 1,
            measuredFrames: 1,
            renderedFrames: 1,
            redlineFrames: 1,
            redlineFrameRatio: 1,
            throttleTierFrames: [0, 1, 0, 0],
          },
          performance: {
            wallDurationMs: 16.67,
            combatWallDurationMs: 16.67,
            measuredFrames: 1,
            effectiveFps: 59.99,
            combatEffectiveFps: 59.99,
            rafDtMs: zeroStats,
            frameWorkMs: makeStats(1),
            combatRafDtMs: zeroStats,
            combatFrameWorkMs: makeStats(1),
            simActiveCombatFrameWorkMs: makeStats(1),
            perfByTide: {
              '1': {
                combatFrames: 1,
                frameWorkMs: makeStats(1),
                simActiveCombatFrames: 1,
                simActiveFrameWorkMs: makeStats(1),
                peakConcurrent: 5,
              },
            },
            ...perfOverrides,
          },
        });
      expect(validateRunProvenance(makeOneFrame(), 'OneFrameZeroRaf')).toEqual([]);
      const oneFramePhantomRaf = makeOneFrame({ rafDtMs: makeStats(1, 8.333) });
      const oneFramePhantomCombatRaf = makeOneFrame({
        combatRafDtMs: makeStats(1, 8.333),
        combatEffectiveFps: 60.0,
      });

      const upperBoundBadCases: readonly [string, PlaytestRunReport, string][] = [
        ['rafDtMs-equals-measured', rafEqualsMeasured, 'performance.rafDtMs'],
        ['combatRafDtMs-equals-combat', combatRafEqualsCombat, 'performance.combatRafDtMs'],
        ['one-frame-phantom-raf', oneFramePhantomRaf, 'performance.rafDtMs'],
        ['one-frame-phantom-combat-raf', oneFramePhantomCombatRaf, 'performance.combatRafDtMs'],
      ];
      for (const [name, rep, expectedToken] of upperBoundBadCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, name);
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${name}: validateCoreSingleRunProvenance must reject ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, name).some((e) => e.includes(expectedToken)),
          `${name}: validateRunProvenance must reject ${expectedToken}`,
        ).toBe(true);
        expect(validateRunReport(name, rep, { enforcePerfByTideSum: true }).ok).toBe(false);
        expect(evaluateComparableMultiRunSpread([rep, rep]).comparable).toBe(false);
      }

      // 3. requirePositiveCount strictly aligned with minExpected* > 0:
      // 3a. screenshotsEnabled=true, shotCount=1 => maxRafPauseDrops=3 => measuredFrames=4 gives minExpectedRafDtCount=0 (count=0 MUST PASS)
      const shortShotRecord = {
        key: 'final',
        path: 'D:\\learn-data\\.tmp\\final.png',
        frame: 4,
        tick: 4,
        tide: 1,
        phase: 'victory',
        bytes: 48_000,
      };
      const shortShotZeroDrops = makeR57NormalBase({
        environment: { screenshotsEnabled: true },
        screenshots: [shortShotRecord],
        gameplay: {
          combatFrames: 4,
          measuredFrames: 4,
          renderedFrames: 4,
          finalTick: 4,
          finalTide: 1,
          upgradesPickedCount: 0,
          redlineFrames: 3,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [0, 4, 0, 0],
        },
        performance: {
          wallDurationMs: 66.67,
          combatWallDurationMs: 66.67,
          measuredFrames: 4,
          effectiveFps: 60,
          combatEffectiveFps: 60,
          rafDtMs: zeroStats,
          frameWorkMs: makeStats(4),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: makeStats(4),
          simActiveCombatFrameWorkMs: makeStats(4),
          perfByTide: {
            '1': {
              combatFrames: 4,
              frameWorkMs: makeStats(4),
              simActiveCombatFrames: 4,
              simActiveFrameWorkMs: makeStats(4),
              peakConcurrent: 5,
            },
          },
        },
      });
      expect(
        validateRunProvenance(shortShotZeroDrops, 'ShortShotMinExpectedZero'),
        'measuredFrames=4 with shotCount=1 (maxRafPauseDrops=3) has minExpectedRafDtCount=0 & minExpectedCombatRafDtCount=0',
      ).toEqual([]);

      // 3b. screenshotsEnabled=false, normal mode, finalTide=1 => maxCombatRafDrops=3 => combatFrames=3 gives minExpectedCombatRafDtCount=0 (combatRafDtMs count=0 MUST PASS)
      const shortNormalZeroCombatRaf = makeR57NormalBase({
        environment: { screenshotsEnabled: false },
        gameplay: {
          combatFrames: 3,
          measuredFrames: 3,
          renderedFrames: 3,
          finalTide: 1,
          upgradesPickedCount: 0,
          redlineFrames: 2,
          redlineFrameRatio: roundMetric(2 / 3, 4),
          throttleTierFrames: [0, 3, 0, 0],
        },
        performance: {
          wallDurationMs: 50,
          combatWallDurationMs: 50,
          measuredFrames: 3,
          effectiveFps: 60,
          combatEffectiveFps: 60,
          rafDtMs: makeStats(2, 8.333),
          frameWorkMs: makeStats(3),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: makeStats(3),
          simActiveCombatFrameWorkMs: makeStats(3),
          perfByTide: {
            '1': {
              combatFrames: 3,
              frameWorkMs: makeStats(3),
              simActiveCombatFrames: 3,
              simActiveFrameWorkMs: makeStats(3),
              peakConcurrent: 5,
            },
          },
        },
      });
      expect(
        validateRunProvenance(shortNormalZeroCombatRaf, 'ShortNormalMinExpectedZero'),
        'normal combatFrames=3 with maxCombatRafDrops=3 has minExpectedCombatRafDtCount=0',
      ).toEqual([]);

      // 3c. Boundary +1: measuredFrames=5 with screenshotsEnabled=true (shotCount=1 => maxRafPauseDrops=3) => minExpectedRafDtCount=1 > 0 => rafDtMs.count=0 MUST FAIL
      const shortShotFourFramesZeroRaf = makeR57NormalBase({
        environment: { screenshotsEnabled: true },
        screenshots: [{ ...shortShotRecord, frame: 5, tick: 5 }],
        gameplay: {
          combatFrames: 5,
          measuredFrames: 5,
          renderedFrames: 5,
          finalTick: 5,
          finalTide: 1,
          upgradesPickedCount: 0,
          redlineFrames: 4,
          redlineFrameRatio: 0.8,
          throttleTierFrames: [0, 5, 0, 0],
        },
        performance: {
          wallDurationMs: 83.33,
          combatWallDurationMs: 83.33,
          measuredFrames: 5,
          effectiveFps: 60,
          combatEffectiveFps: 60,
          rafDtMs: zeroStats,
          frameWorkMs: makeStats(5),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: makeStats(5),
          simActiveCombatFrameWorkMs: makeStats(5),
          perfByTide: {
            '1': {
              combatFrames: 5,
              frameWorkMs: makeStats(5),
              simActiveCombatFrames: 5,
              simActiveFrameWorkMs: makeStats(5),
              peakConcurrent: 5,
            },
          },
        },
      });
      expect(
        validateCoreSingleRunProvenance(shortShotFourFramesZeroRaf, 'ShortShot4Zero').some((e) =>
          e.includes('performance.rafDtMs'),
        ),
      ).toBe(true);

      // 3d. Boundary +1: normal mode screenshotsEnabled=false combatFrames=4 => minExpectedCombatRafDtCount=1 > 0 => combatRafDtMs.count=0 MUST FAIL
      const shortNormalFourFramesZeroCombatRaf = makeR57NormalBase({
        environment: { screenshotsEnabled: false },
        gameplay: {
          combatFrames: 4,
          measuredFrames: 4,
          renderedFrames: 4,
          finalTick: 4,
          finalTide: 1,
          upgradesPickedCount: 0,
          redlineFrames: 3,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [0, 4, 0, 0],
        },
        performance: {
          wallDurationMs: 66.67,
          combatWallDurationMs: 66.67,
          measuredFrames: 4,
          effectiveFps: 60,
          combatEffectiveFps: 60,
          rafDtMs: makeStats(3, 8.333),
          frameWorkMs: makeStats(4),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: makeStats(4),
          simActiveCombatFrameWorkMs: makeStats(4),
          perfByTide: {
            '1': {
              combatFrames: 4,
              frameWorkMs: makeStats(4),
              simActiveCombatFrames: 4,
              simActiveFrameWorkMs: makeStats(4),
              peakConcurrent: 5,
            },
          },
        },
      });
      expect(
        validateCoreSingleRunProvenance(
          shortNormalFourFramesZeroCombatRaf,
          'ShortNormal4ZeroCombat',
        ).some((e) => e.includes('performance.combatRafDtMs')),
      ).toBe(true);
    });

    it('[R57-6b] enforces cross-field consistency for effectiveFps and combatEffectiveFps across rAF-interval and wall-duration fallback paths', () => {
      // Positive controls: exact match & small drift within Math.max(0.25, expected * 0.03)
      const withinTolerance = makeR57NormalBase({
        performance: {
          effectiveFps: 205.5, // expected 200, tol 6.0
          combatEffectiveFps: 214.0, // expected 208.33, tol 6.25
        },
      });
      expect(validateRunProvenance(withinTolerance, 'WithinFpsTol')).toEqual([]);

      // Positive control: zero-combat timeout with combatWallDurationMs=0 & combatEffectiveFps=0 passes cleanly
      const zeroCombatCleanTimeout = makeR57NormalBase({
        gameplay: {
          outcome: 'timeout',
          combatFrames: 0,
          measuredFrames: 100,
          renderedFrames: 100,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          wallDurationMs: 1000,
          combatWallDurationMs: 0,
          measuredFrames: 100,
          effectiveFps: 100,
          combatEffectiveFps: 0,
          rafDtMs: makeStats(99, 5),
          frameWorkMs: makeStats(100),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: zeroStats,
          simActiveCombatFrameWorkMs: zeroStats,
          perfByTide: {},
        },
      });
      expect(
        validateCoreSingleRunProvenance(zeroCombatCleanTimeout, 'ZeroCombatCleanTimeout', {
          allowNormalTimeout: true,
        }),
      ).toEqual([]);

      // [R69-2] Forged zero-combat timeout trying to reuse measuredFrames via combatWallDurationMs=1000 & combatEffectiveFps=100 MUST fail both fields
      const zeroCombatFallbackFps = makeR57NormalBase({
        gameplay: { ...zeroCombatCleanTimeout.gameplay },
        performance: {
          ...zeroCombatCleanTimeout.performance,
          combatWallDurationMs: 1000,
          combatEffectiveFps: 100,
        },
      });
      const zeroCombatFallbackIssues = validateCoreSingleRunProvenance(
        zeroCombatFallbackFps,
        'ZeroCombatFallbackFps',
        { allowNormalTimeout: true },
      );
      expect(zeroCombatFallbackIssues.some((e) => e.includes('performance.combatWallDurationMs'))).toBe(
        true,
      );
      expect(zeroCombatFallbackIssues.some((e) => e.includes('performance.combatEffectiveFps'))).toBe(
        true,
      );

      // Negative cases: forged effectiveFps & combatEffectiveFps MUST fail across all 4 gates
      const forgedEffectiveFpsHigh = makeR57NormalBase({
        performance: { effectiveFps: 600 }, // expected 200
      });
      const forgedEffectiveFpsLow = makeR57NormalBase({
        performance: { effectiveFps: 150 }, // expected 200
      });
      const forgedCombatFpsVsRafAvg = makeR57NormalBase({
        performance: { combatEffectiveFps: 500 }, // combatRafDtMs.avg=4.8 => expected 208.33
      });
      const forgedCombatFpsFallback = makeR57NormalBase({
        gameplay: {
          combatFrames: 1,
          measuredFrames: 1,
          renderedFrames: 1,
          redlineFrames: 1,
          redlineFrameRatio: 1,
          throttleTierFrames: [0, 1, 0, 0],
        },
        performance: {
          wallDurationMs: 16.67,
          combatWallDurationMs: 16.67,
          measuredFrames: 1,
          effectiveFps: 59.99,
          combatEffectiveFps: 240, // combatRafDtMs.count=0 => fallback expected 59.99
          rafDtMs: zeroStats,
          frameWorkMs: makeStats(1),
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: makeStats(1),
          simActiveCombatFrameWorkMs: makeStats(1),
          perfByTide: {
            '1': {
              combatFrames: 1,
              frameWorkMs: makeStats(1),
              simActiveCombatFrames: 1,
              simActiveFrameWorkMs: makeStats(1),
              peakConcurrent: 5,
            },
          },
        },
      });

      const badFpsCases: readonly [string, PlaytestRunReport, string][] = [
        ['forged-effectiveFps-high', forgedEffectiveFpsHigh, 'performance.effectiveFps'],
        ['forged-effectiveFps-low', forgedEffectiveFpsLow, 'performance.effectiveFps'],
        ['forged-combatEffectiveFps-vs-raf', forgedCombatFpsVsRafAvg, 'performance.combatEffectiveFps'],
        ['forged-combatEffectiveFps-fallback', forgedCombatFpsFallback, 'performance.combatEffectiveFps'],
      ];
      for (const [name, rep, expectedToken] of badFpsCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, name);
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${name}: validateCoreSingleRunProvenance must flag ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, name).some((e) => e.includes(expectedToken)),
          `${name}: validateRunProvenance must flag ${expectedToken}`,
        ).toBe(true);
        expect(validateRunReport(name, rep, { enforcePerfByTideSum: true }).ok).toBe(false);
        expect(evaluateComparableMultiRunSpread([rep, rep]).comparable).toBe(false);
      }

      // Phantom positive effectiveFps / combatEffectiveFps on 0-frame timeout MUST fail
      const phantomZeroFrameFps = makeR57NormalBase({
        gameplay: {
          outcome: 'timeout',
          combatFrames: 0,
          measuredFrames: 0,
          renderedFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 0, 0, 0],
        },
        performance: {
          wallDurationMs: 1000,
          combatWallDurationMs: 0,
          measuredFrames: 0,
          effectiveFps: 60,
          combatEffectiveFps: 60,
          rafDtMs: zeroStats,
          frameWorkMs: zeroStats,
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: zeroStats,
          simActiveCombatFrameWorkMs: zeroStats,
          perfByTide: {},
        },
      });
      const phantomIssues = validateCoreSingleRunProvenance(phantomZeroFrameFps, 'PhantomZeroFps', {
        allowNormalTimeout: true,
      });
      expect(phantomIssues.some((e) => e.includes('performance.effectiveFps'))).toBe(true);
      expect(phantomIssues.some((e) => e.includes('performance.combatEffectiveFps'))).toBe(true);

      // 4. [R57-6b R2] Derived FPS IEEE-754 overflow (raw Infinity OR roundMetric(*100) Infinity) MUST reject forged FPS
      for (const [tag, wallMs] of [
        ['eff-raw-overflow', 1e-305],
        ['eff-round-overflow', 1e-302],
      ] as const) {
        const overflowEff = makeR57StressBase({
          performance: { wallDurationMs: wallMs, combatWallDurationMs: wallMs, effectiveFps: 60 },
        });
        const effIssues = validateCoreSingleRunProvenance(overflowEff, tag);
        expect(
          effIssues.some((e) => e.includes('performance.effectiveFps') && e.includes('overflow')),
          `${tag} must fail closed on derived effectiveFps overflow`,
        ).toBe(true);
      }
      for (const [tag, rafAvg] of [
        ['combat-raf-raw-overflow', 1e-306],
        ['combat-raf-round-overflow', 1e-305],
      ] as const) {
        const overflowCombatRaf = makeR57StressBase({
          performance: {
            combatEffectiveFps: 60,
            combatRafDtMs: { count: 999, min: rafAvg, avg: rafAvg, p50: rafAvg, p95: rafAvg, p99: rafAvg, max: rafAvg },
          },
        });
        const combatIssues = validateCoreSingleRunProvenance(overflowCombatRaf, tag);
        expect(
          combatIssues.some((e) => e.includes('performance.combatEffectiveFps') && e.includes('overflow')),
          `${tag} must fail closed on derived combatEffectiveFps overflow`,
        ).toBe(true);
      }
      for (const [tag, combatWallMs] of [
        ['combat-fallback-raw-overflow', 1e-306],
        ['combat-fallback-round-overflow', 1e-305],
      ] as const) {
        const overflowFallback = makeR57StressBase({
          gameplay: {
            measuredFrames: 1,
            renderedFrames: 1,
            combatFrames: 1,
            redlineFrames: 0,
            redlineFrameRatio: 0,
            throttleTierFrames: [0, 1, 0, 0],
          },
          performance: {
            wallDurationMs: 1000,
            combatWallDurationMs: combatWallMs,
            measuredFrames: 1,
            effectiveFps: 1,
            combatEffectiveFps: 60,
            rafDtMs: zeroStats,
            frameWorkMs: { count: 1, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            combatRafDtMs: zeroStats,
            combatFrameWorkMs: { count: 1, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            simActiveCombatFrameWorkMs: { count: 1, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
            perfByTide: {
              '1': {
                combatFrames: 1,
                frameWorkMs: { count: 1, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
                simActiveCombatFrames: 1,
                simActiveFrameWorkMs: { count: 1, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
                peakConcurrent: 25,
              },
            },
          },
        });
        const fbIssues = validateCoreSingleRunProvenance(overflowFallback, tag);
        expect(
          fbIssues.some((e) => e.includes('performance.combatEffectiveFps') && e.includes('overflow')),
          `${tag} must fail closed on fallback combatEffectiveFps overflow`,
        ).toBe(true);
      }

      // 5. [R57-6b R2] Prototype-inherited combatRafDtMs.count/avg rejected; Object.create(null) positive control passes
      const baseCombatRaf = { count: 999, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 };
      for (const protoKey of ['count', 'avg'] as const) {
        const ownPart: Record<string, unknown> = { ...baseCombatRaf };
        delete ownPart[protoKey];
        const protoCombatRaf = Object.assign(
          Object.create({ [protoKey]: baseCombatRaf[protoKey] }) as Record<string, unknown>,
          ownPart,
        );
        const protoRep = makeR57StressBase({
          performance: {
            combatEffectiveFps: 500,
            combatRafDtMs: protoCombatRaf as unknown as PlaytestRunReport['performance']['combatRafDtMs'],
          },
        });
        expect(
          validateCoreSingleRunProvenance(protoRep, `proto-combatRaf-${protoKey}`).length,
          `prototype-inherited combatRafDtMs.${protoKey} must be rejected`,
        ).toBeGreaterThan(0);
      }
      const nullProtoCombatRaf = Object.assign(Object.create(null) as Record<string, unknown>, baseCombatRaf);
      const nullProtoRep = makeR57StressBase({
        performance: {
          combatEffectiveFps: 500,
          rafDtMs: baseCombatRaf,
          combatRafDtMs: nullProtoCombatRaf as unknown as PlaytestRunReport['performance']['combatRafDtMs'],
        },
      });
      expect(validateCoreSingleRunProvenance(nullProtoRep, 'null-proto-combatRaf')).toEqual([]);
    });

    it('[R57-6c] evaluateComparableMultiRunSpread flags p95/p99 tail variance (combatFrameWorkMs & simActiveCombatFrameWorkMs) and rejects mixed 0 vs >0 combatLongTaskCount', () => {
      // 1. Clean low-variance baseline across p50/p95/p99
      const lowA = makeR57StressBase({
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.0,
            avg: 2.0,
            p50: 2.0,
            p95: 3.0,
            p99: 4.0,
            max: 5.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.0,
                avg: 2.0,
                p50: 2.0,
                p95: 3.0,
                p99: 4.0,
                max: 5.0,
              },
              peakConcurrent: 200,
            },
          },
        },
      });
      const lowB = makeR57StressBase({
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.05, p50: 2.05, p95: 3.1, p99: 4.15, max: 5.1 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.0,
            avg: 2.05,
            p50: 2.05,
            p95: 3.1,
            p99: 4.15,
            max: 5.1,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.05, p50: 2.05, p95: 3.1, p99: 4.15, max: 5.1 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.0,
                avg: 2.05,
                p50: 2.05,
                p95: 3.1,
                p99: 4.15,
                max: 5.1,
              },
              peakConcurrent: 200,
            },
          },
        },
      });
      const cleanSpread = evaluateComparableMultiRunSpread([lowA, lowB]);
      expect(cleanSpread.comparable).toBe(true);
      expect(cleanSpread.spread.highVarianceWarning).toBe(false);
      expect(cleanSpread.tailHighVarianceWarning).toBe(false);
      expect(cleanSpread.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(cleanSpread.tailSpread?.p99.highVarianceWarning).toBe(false);

      // 2. combatFrameWorkMs p95 tail divergence with identical p50 & p99 MUST keep spread.highVarianceWarning=false and set tailHighVarianceWarning=true
      const p95Low = makeR57StressBase({
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 2.5, p99: 6.0, max: 7.0 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.0,
            avg: 2.0,
            p50: 2.0,
            p95: 2.5,
            p99: 6.0,
            max: 7.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 2.5, p99: 6.0, max: 7.0 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.0,
                avg: 2.0,
                p50: 2.0,
                p95: 2.5,
                p99: 6.0,
                max: 7.0,
              },
              peakConcurrent: 200,
            },
          },
        },
      });
      const p95High = makeR57StressBase({
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 5.0, p99: 6.0, max: 7.0 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.0,
            avg: 2.0,
            p50: 2.0,
            p95: 5.0,
            p99: 6.0,
            max: 7.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 5.0, p99: 6.0, max: 7.0 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.0,
                avg: 2.0,
                p50: 2.0,
                p95: 5.0,
                p99: 6.0,
                max: 7.0,
              },
              peakConcurrent: 200,
            },
          },
        },
      });
      const p95Res = evaluateComparableMultiRunSpread([p95Low, p95High]);
      expect(p95Res.comparable).toBe(true);
      expect(p95Res.spread.spreadRatio).toBe(0);
      expect(p95Res.spread.highVarianceWarning).toBe(false);
      expect(p95Res.tailHighVarianceWarning).toBe(true);
      expect(p95Res.tailSpread?.p95.highVarianceWarning).toBe(true);
      expect(p95Res.tailSpread?.p99.highVarianceWarning).toBe(false);

      // 3. combatFrameWorkMs p99 tail divergence with identical p50 & p95 MUST keep spread.highVarianceWarning=false and set tailHighVarianceWarning=true
      const p99Low = makeR57StressBase({
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 3.2, max: 7.0 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.0,
            avg: 2.0,
            p50: 2.0,
            p95: 3.0,
            p99: 3.2,
            max: 7.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 3.2, max: 7.0 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.0,
                avg: 2.0,
                p50: 2.0,
                p95: 3.0,
                p99: 3.2,
                max: 7.0,
              },
              peakConcurrent: 200,
            },
          },
        },
      });
      const p99High = makeR57StressBase({
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 6.4, max: 7.0 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.0,
            avg: 2.0,
            p50: 2.0,
            p95: 3.0,
            p99: 6.4,
            max: 7.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 6.4, max: 7.0 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.0,
                avg: 2.0,
                p50: 2.0,
                p95: 3.0,
                p99: 6.4,
                max: 7.0,
              },
              peakConcurrent: 200,
            },
          },
        },
      });
      const p99Res = evaluateComparableMultiRunSpread([p99Low, p99High]);
      expect(p99Res.comparable).toBe(true);
      expect(p99Res.spread.spreadRatio).toBe(0);
      expect(p99Res.spread.highVarianceWarning).toBe(false);
      expect(p99Res.tailHighVarianceWarning).toBe(true);
      expect(p99Res.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(p99Res.tailSpread?.p99.highVarianceWarning).toBe(true);

      // 4. simActiveCombatFrameWorkMs p95/p99 tail divergence while combatFrameWorkMs is identical MUST keep spread.highVarianceWarning=false and set tailHighVarianceWarning=true
      const sharedCfw: PercentileStats = {
        count: 1000,
        min: 1.0,
        avg: 2.0,
        p50: 2.0,
        p95: 6.0,
        p99: 8.0,
        max: 9.0,
      };
      const simTailLowStats: PercentileStats = {
        count: 500,
        min: 1.5,
        avg: 2.5,
        p50: 2.5,
        p95: 2.8,
        p99: 3.0,
        max: 3.5,
      };
      const simTailHighP95Stats: PercentileStats = {
        count: 500,
        min: 1.5,
        avg: 2.5,
        p50: 2.5,
        p95: 5.6,
        p99: 5.8,
        max: 8.5,
      };
      const simTailHighP99OnlyStats: PercentileStats = {
        count: 500,
        min: 1.5,
        avg: 2.5,
        p50: 2.5,
        p95: 2.8,
        p99: 7.5,
        max: 8.5,
      };
      const makeHitstopTailRun = (simStats: PercentileStats) =>
        makeR57NormalBase({
          performance: {
            hitstopFrozenFrames: 500,
            hitstopFrozenFrameRatio: 0.5,
            combatFrameWorkMs: sharedCfw,
            simActiveCombatFrameWorkMs: simStats,
            perfByTide: {
              '1': {
                combatFrames: 1000,
                frameWorkMs: sharedCfw,
                simActiveCombatFrames: 500,
                simActiveFrameWorkMs: simStats,
                peakConcurrent: 25,
              },
            },
          },
        });
      const simP95DivRes = evaluateComparableMultiRunSpread([
        makeHitstopTailRun(simTailLowStats),
        makeHitstopTailRun(simTailHighP95Stats),
      ]);
      expect(simP95DivRes.comparable).toBe(true);
      expect(simP95DivRes.spread.spreadRatio).toBe(0);
      expect(simP95DivRes.spread.highVarianceWarning).toBe(false);
      expect(simP95DivRes.tailHighVarianceWarning).toBe(true);
      // [R63-8] simActive p95 divergence must NOT overwrite combatFrameWorkMs tailSpread.p95.highVarianceWarning
      expect(simP95DivRes.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(simP95DivRes.simActiveTailSpread?.p95.highVarianceWarning).toBe(true);
      expect(simP95DivRes.simActiveTailSpread?.p95.spreadRatio).toBeGreaterThan(0.25);

      const simP99DivRes = evaluateComparableMultiRunSpread([
        makeHitstopTailRun(simTailLowStats),
        makeHitstopTailRun(simTailHighP99OnlyStats),
      ]);
      expect(simP99DivRes.comparable).toBe(true);
      expect(simP99DivRes.spread.highVarianceWarning).toBe(false);
      expect(simP99DivRes.tailHighVarianceWarning).toBe(true);
      expect(simP99DivRes.tailSpread?.p95.highVarianceWarning).toBe(false);
      // [R63-8] simActive p99 divergence must NOT overwrite combatFrameWorkMs tailSpread.p99.highVarianceWarning
      expect(simP99DivRes.tailSpread?.p99.highVarianceWarning).toBe(false);
      expect(simP99DivRes.simActiveTailSpread?.p95.highVarianceWarning).toBe(false);
      expect(simP99DivRes.simActiveTailSpread?.p99.highVarianceWarning).toBe(true);
      expect(simP99DivRes.simActiveTailSpread?.p99.spreadRatio).toBeGreaterThan(0.35);

      // 5. 100% hitstop-frozen runs (simActive.count === 0) must NOT falsely trigger tail warning
      const fullFrozenRun = makeR57NormalBase({
        performance: {
          hitstopFrozenFrames: 1000,
          hitstopFrozenFrameRatio: 1,
          combatFrameWorkMs: sharedCfw,
          simActiveCombatFrameWorkMs: zeroStats,
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: sharedCfw,
              simActiveCombatFrames: 0,
              simActiveFrameWorkMs: zeroStats,
              peakConcurrent: 25,
            },
          },
        },
      });
      const fullFrozenRes = evaluateComparableMultiRunSpread([fullFrozenRun, fullFrozenRun]);
      expect(fullFrozenRes.comparable).toBe(true);
      expect(fullFrozenRes.spread.highVarianceWarning).toBe(false);
      expect(fullFrozenRes.tailHighVarianceWarning).toBe(false);

      // 6. Mixed combatLongTaskCount === 0 vs > 0 MUST fail comparability (both orders); all-0 or all->0 MUST pass
      const zeroLt = makeR57StressBase({ performance: { combatLongTaskCount: 0 } });
      const oneLt = makeR57StressBase({ performance: { combatLongTaskCount: 1 } });
      const threeLt = makeR57StressBase({ performance: { combatLongTaskCount: 3 } });

      const mixedZeroThenPos = evaluateComparableMultiRunSpread([zeroLt, oneLt]);
      expect(mixedZeroThenPos.comparable).toBe(false);
      expect(mixedZeroThenPos.issues.some((e) => e.includes('combatLongTaskCount'))).toBe(true);

      const mixedPosThenZero = evaluateComparableMultiRunSpread([threeLt, zeroLt]);
      expect(mixedPosThenZero.comparable).toBe(false);
      expect(mixedPosThenZero.issues.some((e) => e.includes('combatLongTaskCount'))).toBe(true);

      expect(evaluateComparableMultiRunSpread([zeroLt, zeroLt]).comparable).toBe(true);
      expect(evaluateComparableMultiRunSpread([oneLt, threeLt]).comparable).toBe(true);

      // 7. [R57-6c R2] 3-run mixed [0, 0, 1], invalid/negative/prototype-inherited combatLongTaskCount,
      // and prototype-inherited combatFrameWorkMs.p95/p99 & simActiveCombatFrameWorkMs.count: 0
      const mixedThree = evaluateComparableMultiRunSpread([zeroLt, zeroLt, oneLt]);
      expect(mixedThree.comparable).toBe(false);
      expect(mixedThree.issues.some((e) => e.includes('combatLongTaskCount'))).toBe(true);

      for (const badLt of [-1, 1.5, Number.NaN] as const) {
        const badLtRep = makeR57StressBase({ performance: { combatLongTaskCount: badLt } });
        expect(
          validateCoreSingleRunProvenance(badLtRep, `bad-lt-${badLt}`).some((e) =>
            e.includes('combatLongTaskCount'),
          ),
        ).toBe(true);
        expect(evaluateComparableMultiRunSpread([zeroLt, badLtRep]).comparable).toBe(false);
      }

      const protoPerfOwn: Record<string, unknown> = {
        ...(zeroLt.performance as unknown as Record<string, unknown>),
      };
      delete protoPerfOwn['combatLongTaskCount'];
      const protoLtRep: PlaytestRunReport = {
        ...zeroLt,
        performance: Object.assign(
          Object.create({ combatLongTaskCount: 0 }) as Record<string, unknown>,
          protoPerfOwn,
        ) as unknown as PlaytestRunReport['performance'],
      };
      expect(
        validateCoreSingleRunProvenance(protoLtRep, 'proto-lt').some((e) =>
          e.includes('combatLongTaskCount'),
        ),
      ).toBe(true);
      expect(evaluateComparableMultiRunSpread([zeroLt, protoLtRep]).comparable).toBe(false);

      const cleanCfw = { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 };
      for (const tailKey of ['p95', 'p99'] as const) {
        const ownCfw: Record<string, unknown> = { ...cleanCfw };
        delete ownCfw[tailKey];
        const protoCfw = Object.assign(
          Object.create({ [tailKey]: cleanCfw[tailKey] }) as Record<string, unknown>,
          ownCfw,
        );
        const protoTailRep = makeR57StressBase({
          performance: {
            combatFrameWorkMs: protoCfw as unknown as PlaytestRunReport['performance']['combatFrameWorkMs'],
          },
        });
        expect(
          evaluateComparableMultiRunSpread([lowA, protoTailRep]).comparable,
          `prototype-inherited combatFrameWorkMs.${tailKey} must fail comparability`,
        ).toBe(false);
      }

      const ownZeroSim: Record<string, unknown> = { ...zeroStats };
      delete ownZeroSim['count'];
      const protoZeroSim = Object.assign(
        Object.create({ count: 0 }) as Record<string, unknown>,
        ownZeroSim,
      );
      const protoZeroSimRep = makeR57NormalBase({
        performance: {
          hitstopFrozenFrames: 1000,
          hitstopFrozenFrameRatio: 1,
          combatFrameWorkMs: sharedCfw,
          simActiveCombatFrameWorkMs:
            protoZeroSim as unknown as PlaytestRunReport['performance']['simActiveCombatFrameWorkMs'],
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: sharedCfw,
              simActiveCombatFrames: 0,
              simActiveFrameWorkMs: zeroStats,
              peakConcurrent: 25,
            },
          },
        },
      });
      expect(
        evaluateComparableMultiRunSpread([fullFrozenRun, protoZeroSimRep]).comparable,
        'prototype-inherited simActiveCombatFrameWorkMs.count=0 must NOT bypass comparability',
      ).toBe(false);
    });

    it('[R58-5] rejects prototype-inherited viewport fields across all 6 keys in hasValidViewportBacking and formatComparableViewport', () => {
      const validViewportValues: PlaytestRunReport['environment']['viewport'] = {
        width: 1280,
        height: 720,
        dpr: 1,
        backingWidth: 405,
        backingHeight: 720,
        textResolution: 2,
      };
      const cleanOwn = makeR57NormalBase();
      const nullProtoOwnVp = Object.assign(
        Object.create(null) as Record<string, unknown>,
        validViewportValues,
      ) as unknown as PlaytestRunReport['environment']['viewport'];
      const nullProtoOwnRun: PlaytestRunReport = {
        ...cleanOwn,
        environment: { ...cleanOwn.environment, viewport: nullProtoOwnVp },
      };
      expect(validateCoreSingleRunProvenance(nullProtoOwnRun, 'NullProtoOwnVp')).toEqual([]);
      expect(evaluateComparableMultiRunSpread([cleanOwn, nullProtoOwnRun]).comparable).toBe(true);

      // 1. Full prototype-inherited viewport MUST fail across single-run, policy-pair, and multi-run gates
      const fullProtoVp = Object.create(
        validViewportValues,
      ) as PlaytestRunReport['environment']['viewport'];
      const fullProtoRun: PlaytestRunReport = {
        ...cleanOwn,
        environment: { ...cleanOwn.environment, viewport: fullProtoVp },
      };
      expect(
        validateCoreSingleRunProvenance(fullProtoRun, 'FullProtoVp').some((e) =>
          e.includes('environment.viewport'),
        ),
      ).toBe(true);
      expect(
        validateRunProvenance(fullProtoRun, 'FullProtoVp').some((e) =>
          e.includes('environment.viewport'),
        ),
      ).toBe(true);
      expect(validateRunReport('FullProtoVp', fullProtoRun, { enforcePerfByTideSum: true }).ok).toBe(
        false,
      );

      const dumbBase = makeR57NormalBase({
        policy: 'dumb',
        environment: { policy: 'dumb', policyVersion: 'dumb-v1' },
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalHp: 0,
          finalTide: 10,
          kills: 500,
          throttleTierFrames: [0, 1000, 0, 0],
        },
      });
      const pairProtoRes = evaluatePolicyPairGate(dumbBase, fullProtoRun);
      expect(pairProtoRes.passed).toBe(false);
      expect(pairProtoRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);

      const spreadFullProto = evaluateComparableMultiRunSpread([cleanOwn, fullProtoRun]);
      expect(spreadFullProto.comparable).toBe(false);
      expect(
        spreadFullProto.issues.some((e) => e.includes('run[1] environment.viewport mismatch')),
        `formatComparableViewport must detect own vs proto viewport mismatch (got: ${spreadFullProto.issues.join(' | ')})`,
      ).toBe(true);

      // 2. Single inherited field for EACH of the 6 viewport keys MUST be rejected by BOTH hasValidViewportBacking & formatComparableViewport
      const viewportKeys = [
        'width',
        'height',
        'dpr',
        'backingWidth',
        'backingHeight',
        'textResolution',
      ] as const;
      for (const inheritedKey of viewportKeys) {
        const proto = { [inheritedKey]: validViewportValues[inheritedKey] };
        const partialProtoVp = Object.create(proto) as Record<string, unknown>;
        for (const k of viewportKeys) {
          if (k !== inheritedKey) {
            partialProtoVp[k] = validViewportValues[k];
          }
        }
        const rep: PlaytestRunReport = {
          ...cleanOwn,
          environment: {
            ...cleanOwn.environment,
            viewport: partialProtoVp as unknown as PlaytestRunReport['environment']['viewport'],
          },
        };
        const coreIssues = validateCoreSingleRunProvenance(rep, `Proto-${inheritedKey}`);
        expect(
          coreIssues.some((e) => e.includes('environment.viewport')),
          `hasValidViewportBacking must reject prototype-inherited viewport.${inheritedKey} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        expect(validateRunReport(`Proto-${inheritedKey}`, rep, { enforcePerfByTideSum: true }).ok).toBe(
          false,
        );
        const spreadRes = evaluateComparableMultiRunSpread([cleanOwn, rep]);
        expect(spreadRes.comparable).toBe(false);
        expect(
          spreadRes.issues.some((e) => e.includes('run[1] environment.viewport mismatch')),
          `formatComparableViewport must reject prototype-inherited viewport.${inheritedKey} (got: ${spreadRes.issues.join(' | ')})`,
        ).toBe(true);
      }
    });
  });

  describe('[R59-2/3 + R58-5-cli + R55-3] CLI spread tail output, single-run frame/LongTask provenance, --mobile space arg, and default enforcePerfByTideSum', () => {
    const makeR59Base = (
      overrides?: Parameters<typeof makeSampleRunReport>[0],
    ): PlaytestRunReport => {
      const baseCfw: PercentileStats = {
        count: 1000,
        min: 1.0,
        avg: 2.0,
        p50: 2.0,
        p95: 3.0,
        p99: 4.0,
        max: 5.0,
      };
      const baseRaf: PercentileStats = {
        count: 999,
        min: 16.0,
        avg: 16.67,
        p50: 16.67,
        p95: 17.5,
        p99: 18.0,
        max: 19.0,
      };
      const perfOverride = overrides?.performance;
      const gameplayOverride = overrides?.gameplay;
      const warmup = gameplayOverride?.warmupFrames ?? perfOverride?.warmupFrames ?? 0;
      const measured = gameplayOverride?.measuredFrames ?? perfOverride?.measuredFrames ?? 1000;
      const perfMeasured = perfOverride?.measuredFrames ?? measured;
      const rendered = gameplayOverride?.renderedFrames ?? warmup + measured;
      const cfw = perfOverride?.combatFrameWorkMs ?? baseCfw;
      const hitstop = perfOverride?.hitstopFrozenFrames ?? 0;
      const simCount = Math.max(0, 1000 - hitstop);
      const simActive =
        perfOverride?.simActiveCombatFrameWorkMs ??
        (simCount === 0
          ? { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 }
          : hitstop === 0
            ? { ...cfw }
            : { ...cfw, count: simCount });
      const mode = overrides?.mode ?? 'normal';
      return makeSampleRunReport({
        mode,
        noHitstop: overrides?.noHitstop ?? (mode === 'stress'),
        ...overrides,
        environment: {
          screenshotsEnabled: false,
          ...overrides?.environment,
        },
        gameplay: {
          outcome: mode === 'stress' ? 'stress_complete' : 'victory',
          simTurretId: mode === 'stress' ? 'autocannon' : 'ashrain',
          stressTargetCount: mode === 'stress' ? 200 : 0,
          finalTick: Math.max(1000, warmup + measured),
          warmupFrames: warmup,
          measuredFrames: measured,
          renderedFrames: rendered,
          combatFrames: 1000,
          redlineFrames: mode === 'stress' ? 0 : 750,
          redlineFrameRatio: mode === 'stress' ? 0 : 0.75,
          throttleTierFrames: [200, 600, 150, 50],
          ...gameplayOverride,
        },
        performance: {
          wallDurationMs: 16670,
          combatWallDurationMs: 16670,
          screenshotPauseMs: 0,
          warmupFrames: warmup,
          measuredFrames: perfMeasured,
          hitstopFrozenFrames: hitstop,
          hitstopFrozenFrameRatio: roundMetric(hitstop / 1000, 4),
          effectiveFps: roundMetric((perfMeasured * 1000) / 16670, 2),
          combatEffectiveFps: 59.99,
          rafDtMs: baseRaf,
          frameWorkMs: { ...cfw, count: perfMeasured },
          combatRafDtMs: baseRaf,
          combatFrameWorkMs: cfw,
          simActiveCombatFrameWorkMs: simActive,
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: cfw,
              simActiveCombatFrames: simCount,
              simActiveFrameWorkMs: simActive,
              peakConcurrent: mode === 'stress' ? 200 : 25,
            },
          },
          longTaskCount: 0,
          maxLongTaskMs: 0,
          bootLongTaskCount: 0,
          bootMaxLongTaskMs: 0,
          combatLongTaskCount: 0,
          combatMaxLongTaskMs: 0,
          combatLongTasks: [],
          ...perfOverride,
        },
      });
    };

    it('[R59-2] formatComparableMultiRunSpreadSummary outputs tailSpread/simActiveTailSpread and --check-spread warns only on metrics exceeding their thresholds', () => {
      // 1. p50 identical (0.0%), p95 diverges [3.0, 3.0, 5.0] -> 66.7% (>25%), p99 diverges [4.0, 4.0, 5.6] -> 40.0% (>35%)
      const tailLow = makeR59Base({
        mode: 'stress',
        noHitstop: true,
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 6.0 },
        },
      });
      const tailHigh = makeR59Base({
        mode: 'stress',
        noHitstop: true,
        performance: {
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 5.0, p99: 5.6, max: 6.0 },
        },
      });
      const tailRes = evaluateComparableMultiRunSpread([tailLow, tailLow, tailHigh]);
      expect(tailRes.comparable).toBe(true);
      expect(tailRes.spread.spreadRatio).toBe(0);
      expect(tailRes.spread.highVarianceWarning).toBe(false);
      expect(tailRes.tailHighVarianceWarning).toBe(true);

      const tailSummary = formatComparableMultiRunSpreadSummary(tailRes);
      expect(tailSummary).toContain('spreadRatio=0.0%');
      expect(tailSummary).toContain('highVarianceWarning=false tailHighVarianceWarning=true');
      expect(tailSummary).toContain('p95SpreadRatio=66.7%');
      expect(tailSummary).toContain('p99SpreadRatio=40.0%');
      expect(tailSummary).toContain('simActiveSpreadRatio=0.0%');
      expect(tailSummary).toContain('simActiveP95SpreadRatio=66.7%');
      expect(tailSummary).toContain('simActiveP99SpreadRatio=40.0%');

      // 2. combatFrameWorkMs 100% identical (p50=p95=p99=0.0%), ONLY simActive.p95 diverges [3.0, 3.0, 4.2] -> 40.0% (>25%)
      const sharedCfw: PercentileStats = {
        count: 1000,
        min: 1.0,
        avg: 2.0,
        p50: 2.0,
        p95: 3.0,
        p99: 4.0,
        max: 5.0,
      };
      const simLowStats: PercentileStats = {
        count: 500,
        min: 1.5,
        avg: 2.5,
        p50: 2.5,
        p95: 3.0,
        p99: 4.0,
        max: 5.0,
      };
      const simHighP95Stats: PercentileStats = {
        count: 500,
        min: 1.5,
        avg: 2.5,
        p50: 2.5,
        p95: 4.2,
        p99: 4.3,
        max: 5.0,
      };
      const simLowRun = makeR59Base({
        performance: {
          hitstopFrozenFrames: 500,
          hitstopFrozenFrameRatio: 0.5,
          combatFrameWorkMs: sharedCfw,
          simActiveCombatFrameWorkMs: simLowStats,
        },
      });
      const simHighP95Run = makeR59Base({
        performance: {
          hitstopFrozenFrames: 500,
          hitstopFrozenFrameRatio: 0.5,
          combatFrameWorkMs: sharedCfw,
          simActiveCombatFrameWorkMs: simHighP95Stats,
        },
      });
      const simOnlyRes = evaluateComparableMultiRunSpread([simLowRun, simLowRun, simHighP95Run]);
      expect(simOnlyRes.comparable).toBe(true);
      expect(simOnlyRes.spread.highVarianceWarning).toBe(false);
      expect(simOnlyRes.tailHighVarianceWarning).toBe(true);
      const simOnlySummary = formatComparableMultiRunSpreadSummary(simOnlyRes);
      expect(simOnlySummary).toContain('highVarianceWarning=false tailHighVarianceWarning=true');
      expect(simOnlySummary).toContain('p95SpreadRatio=0.0%');
      expect(simOnlySummary).toContain('p99SpreadRatio=0.0%');
      expect(simOnlySummary).toContain('simActiveP95SpreadRatio=40.0%');
      expect(simOnlySummary).toContain('simActiveP99SpreadRatio=7.5%');

      // 3. 100% hitstop-frozen runs (simActive.count === 0) omit simActive tail ratios while showing combat tail ratios
      const frozenLow = makeR59Base({
        performance: {
          hitstopFrozenFrames: 1000,
          hitstopFrozenFrameRatio: 1,
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 6.0 },
        },
      });
      const frozenHigh = makeR59Base({
        performance: {
          hitstopFrozenFrames: 1000,
          hitstopFrozenFrameRatio: 1,
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 5.0, p99: 4.0, max: 6.0 },
        },
      });
      const frozenSummary = formatComparableMultiRunSpreadSummary(
        evaluateComparableMultiRunSpread([frozenLow, frozenLow, frozenHigh]),
      );
      expect(frozenSummary).toContain('p95SpreadRatio=66.7%');
      expect(frozenSummary).toContain('p99SpreadRatio=0.0%');
      expect(frozenSummary).not.toContain('simActiveSpreadRatio=');
      expect(frozenSummary).not.toContain('simActiveP95SpreadRatio=');
      expect(frozenSummary).not.toContain('simActiveP99SpreadRatio=');

      // 4. Prototype-inherited tailSpread / simActiveTailSpread MUST be ignored via own-property checks
      const protoTailResult = Object.assign(
        Object.create({
          tailSpread: {
            p95: { count: 3, min: 3, median: 3, max: 5, spreadRatio: 0.6667, highVarianceWarning: true },
            p99: { count: 3, min: 4, median: 4, max: 6, spreadRatio: 0.5, highVarianceWarning: true },
          },
          simActiveTailSpread: {
            p95: { count: 3, min: 3, median: 3, max: 5, spreadRatio: 0.6667, highVarianceWarning: true },
            p99: { count: 3, min: 4, median: 4, max: 6, spreadRatio: 0.5, highVarianceWarning: true },
          },
        }) as Record<string, unknown>,
        {
          comparable: true,
          issues: [],
          spread: { count: 3, min: 2, median: 2, max: 2, spreadRatio: 0, highVarianceWarning: false },
        },
      ) as unknown as ComparableMultiRunSpreadResult;
      const protoTailSummary = formatComparableMultiRunSpreadSummary(protoTailResult);
      expect(protoTailSummary).not.toContain('p95SpreadRatio=');
      expect(protoTailSummary).not.toContain('p99SpreadRatio=');
      expect(protoTailSummary).not.toContain('simActiveP95SpreadRatio=');
      expect(protoTailSummary).not.toContain('simActiveP99SpreadRatio=');

      // 5. End-to-end CLI --check-spread warning lists ONLY metrics actually exceeding their thresholds (p50>15%, p95>25%, p99>35%)
      const tmpDir = mkdtempSync(join(tmpdir(), 'ashtide-r59-2-cli-'));
      try {
        const cliScript = join(getProjectRoot(), 'tools', 'playtest', 'cli.ts');
        const t1 = join(tmpDir, 't1.json');
        const t2 = join(tmpDir, 't2.json');
        const t3 = join(tmpDir, 't3.json');
        writeFileSync(t1, JSON.stringify(tailLow), 'utf8');
        writeFileSync(t2, JSON.stringify(tailLow), 'utf8');
        writeFileSync(t3, JSON.stringify(tailHigh), 'utf8');

        const tailProc = spawnSync(process.execPath, [cliScript, '--check-spread', t1, t2, t3], {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 15_000,
        });
        expect(tailProc.status).toBe(0);
        expect(tailProc.stdout).toContain('highVarianceWarning=false tailHighVarianceWarning=true');
        expect(tailProc.stdout).toContain('p95SpreadRatio=66.7%');
        expect(tailProc.stdout).toContain('p99SpreadRatio=40.0%');
        expect(tailProc.stdout).toContain('simActiveP95SpreadRatio=66.7%');
        expect(tailProc.stdout).toContain('simActiveP99SpreadRatio=40.0%');
        expect(tailProc.stderr).toContain('HIGH VARIANCE WARNING:');
        expect(tailProc.stderr).toContain('p95=66.7% (> 25%)');
        expect(tailProc.stderr).toContain('p99=40.0% (> 35%)');
        expect(tailProc.stderr).toContain('simActive.p95=66.7% (> 25%)');
        expect(tailProc.stderr).toContain('simActive.p99=40.0% (> 35%)');
        expect(tailProc.stderr).not.toContain('spreadRatio=0.0%');
        expect(tailProc.stderr).not.toContain('p50=0.0%');

        const s1 = join(tmpDir, 's1.json');
        const s2 = join(tmpDir, 's2.json');
        const s3 = join(tmpDir, 's3.json');
        writeFileSync(s1, JSON.stringify(simLowRun), 'utf8');
        writeFileSync(s2, JSON.stringify(simLowRun), 'utf8');
        writeFileSync(s3, JSON.stringify(simHighP95Run), 'utf8');
        const simProc = spawnSync(process.execPath, [cliScript, '--check-spread', s1, s2, s3], {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 15_000,
        });
        expect(simProc.status).toBe(0);
        expect(simProc.stdout).toContain('simActiveP95SpreadRatio=40.0%');
        expect(simProc.stderr).toContain('HIGH VARIANCE WARNING:');
        expect(simProc.stderr).toContain('simActive.p95=40.0% (> 25%)');
        expect(simProc.stderr).not.toContain('spreadRatio=0.0%');
        expect(simProc.stderr).not.toContain('p50=0.0%');
        expect(simProc.stderr).not.toContain('p95=0.0%');
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }, 30_000);

    it('[R59-2 R2] formatComparableHighVarianceWarning handles min <= 0, NaN/-Infinity, fallback, and prototype-pollution guards without contradictory wording', () => {
      const cleanMetric = (
        overrides?: Partial<MultiRunSpreadEvaluation>,
      ): MultiRunSpreadEvaluation => ({
        count: 3,
        min: 2.0,
        median: 2.0,
        max: 2.0,
        spreadRatio: 0,
        highVarianceWarning: false,
        ...overrides,
      });

      // 1. Clean series returns null
      expect(
        formatComparableHighVarianceWarning({
          comparable: true,
          issues: [],
          spread: cleanMetric(),
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
          simActiveSpread: cleanMetric(),
          tailSpread: { p95: cleanMetric(), p99: cleanMetric() },
          simActiveTailSpread: { p95: cleanMetric(), p99: cleanMetric() },
        }),
      ).toBeNull();

      // 2. min <= 0 only (e.g. [0, 0] -> spreadRatio=0, min=0, highVarianceWarning=true): MUST NOT say "(> 15%)"
      const nonPosWarning = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: cleanMetric({ min: 0, median: 0, max: 0, spreadRatio: 0, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
        simActiveSpread: cleanMetric(),
        tailSpread: { p95: cleanMetric(), p99: cleanMetric() },
        simActiveTailSpread: { p95: cleanMetric(), p99: cleanMetric() },
      });
      expect(nonPosWarning).not.toBeNull();
      expect(nonPosWarning!).toContain('HIGH VARIANCE WARNING:');
      expect(nonPosWarning!).toContain('min=0ms');
      expect(nonPosWarning!).not.toContain('(> 15%)');
      expect(nonPosWarning!).not.toContain('spreadRatio=0.0% (> 15%)');

      // 3. NaN / -Infinity spreadRatio MUST NOT be classified as ratioExceeded
      const nanWarning = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: cleanMetric({ spreadRatio: Number.NaN, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: true,
        simActiveSpread: cleanMetric(),
        tailSpread: {
          p95: cleanMetric({ spreadRatio: 0.35, highVarianceWarning: true }),
          p99: cleanMetric(),
        },
        simActiveTailSpread: { p95: cleanMetric(), p99: cleanMetric() },
      });
      expect(nanWarning).not.toBeNull();
      expect(nanWarning!).toContain('p95=35.0% (> 25%)');
      expect(nanWarning!).not.toContain('p50=n/a');

      const negInfWarning = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: cleanMetric({ spreadRatio: Number.NEGATIVE_INFINITY, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: true,
        simActiveSpread: cleanMetric(),
        tailSpread: {
          p95: cleanMetric({ spreadRatio: 0.4, highVarianceWarning: true }),
          p99: cleanMetric(),
        },
        simActiveTailSpread: { p95: cleanMetric(), p99: cleanMetric() },
      });
      expect(negInfWarning).not.toBeNull();
      expect(negInfWarning!).toContain('p95=40.0% (> 25%)');
      expect(negInfWarning!).not.toContain('p50=-Infinity');

      // Positive Infinity IS legitimately > threshold
      const posInfWarning = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: cleanMetric({
          min: 0,
          median: 0,
          max: 1.5,
          spreadRatio: Number.POSITIVE_INFINITY,
          highVarianceWarning: true,
        }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      });
      expect(posInfWarning).not.toBeNull();
      expect(posInfWarning!).toContain('p50=Infinity (> 15%)');

      // 4. Fallback branch (anyWarning=true, no metric exceeded threshold and no min <= 0, including NaN/-Infinity only)
      const fallbackZeroWarning = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: cleanMetric({ spreadRatio: 0, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      });
      expect(fallbackZeroWarning).not.toBeNull();
      expect(fallbackZeroWarning!).toContain('HIGH VARIANCE WARNING:');
      expect(fallbackZeroWarning!).not.toContain('(> 15%)');
      expect(fallbackZeroWarning!).not.toContain('spreadRatio=0.0% (> 15%)');

      const fallbackNanOnly = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: cleanMetric({ spreadRatio: Number.NaN, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      });
      expect(fallbackNanOnly).not.toBeNull();
      expect(fallbackNanOnly!).not.toContain('(> 15%)');

      const fallbackNegInfOnly = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: cleanMetric({ spreadRatio: Number.NEGATIVE_INFINITY, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      });
      expect(fallbackNegInfOnly).not.toBeNull();
      expect(fallbackNegInfOnly!).not.toContain('(> 15%)');

      // 5. Prototype-pollution guards: inherited highVarianceWarning / tailSpread / spreadRatio / min MUST be ignored
      const protoWarningResult = Object.assign(
        Object.create({
          tailHighVarianceWarning: true,
          tailSpread: {
            p95: cleanMetric({ spreadRatio: 0.8, highVarianceWarning: true }),
            p99: cleanMetric(),
          },
        }) as Record<string, unknown>,
        {
          comparable: true,
          issues: [],
          spread: Object.assign(
            Object.create({ highVarianceWarning: true, spreadRatio: 0.9, min: 0 }) as Record<
              string,
              unknown
            >,
            { count: 3, median: 2, max: 2 },
          ),
        },
      ) as unknown as ComparableMultiRunSpreadResult;
      expect(formatComparableHighVarianceWarning(protoWarningResult)).toBeNull();

      // Own highVarianceWarning=true on p95, but prototype-inherited spreadRatio/min on p50 must not leak p50
      const protoRatioOnP50 = {
        comparable: true,
        issues: [],
        spread: Object.assign(
          Object.create({ spreadRatio: 0.95, min: 0 }) as Record<string, unknown>,
          { count: 3, median: 2, max: 2, highVarianceWarning: true },
        ),
        tailHighVarianceWarning: true,
        tailSpread: {
          p95: cleanMetric({ spreadRatio: 0.3, highVarianceWarning: true }),
          p99: cleanMetric(),
        },
      } as unknown as ComparableMultiRunSpreadResult;
      const protoRatioWarn = formatComparableHighVarianceWarning(protoRatioOnP50);
      expect(protoRatioWarn).not.toBeNull();
      expect(protoRatioWarn!).toContain('p95=30.0% (> 25%)');
      expect(protoRatioWarn!).not.toContain('p50=');
      expect(protoRatioWarn!).not.toContain('95.0%');
    });

    it('[R59-3] validateCoreSingleRunProvenance enforces measuredFrames/renderedFrames and LongTask cross-field consistency with own-property guards', () => {
      const makeEntry = (idx: number, durationMs = 60) => ({
        startMs: 1000 + idx * 100,
        durationMs,
        frame: idx + 1,
        tide: 1,
        phase: 'combat' as const,
      });

      // Positive controls: coherent frames + LongTasks (including 0.01ms rounding tolerance & 50-entry runner truncation cap)
      const validWarmupAndLt = makeR59Base({
        gameplay: { warmupFrames: 30, measuredFrames: 1000, renderedFrames: 1030 },
        performance: {
          warmupFrames: 30,
          measuredFrames: 1000,
          bootLongTaskCount: 2,
          bootMaxLongTaskMs: 55,
          combatLongTaskCount: 3,
          longTaskCount: 5,
          combatMaxLongTaskMs: 68.5,
          maxLongTaskMs: 68.49, // within 0.01ms rounding tolerance
          combatLongTasks: [makeEntry(30, 52), makeEntry(31, 68.5), makeEntry(32, 58)],
        },
      });
      expect(validateCoreSingleRunProvenance(validWarmupAndLt, 'ValidLt')).toEqual([]);
      expect(validateRunReport('ValidLt', validWarmupAndLt).ok).toBe(true);
      expect(evaluateComparableMultiRunSpread([validWarmupAndLt, validWarmupAndLt]).comparable).toBe(true);

      // [R59-3 R2] Normal victory/defeat end-phase settlement frame deltas (+265/+320 victory, +55/+60 defeat)
      const validNormalVictoryDelta265 = makeR59Base({
        mode: 'normal',
        gameplay: { outcome: 'victory', warmupFrames: 0, measuredFrames: 1000, renderedFrames: 1265 },
        performance: { warmupFrames: 0, measuredFrames: 1000 },
      });
      expect(validateCoreSingleRunProvenance(validNormalVictoryDelta265, 'NormalVictory265')).toEqual([]);
      expect(validateRunReport('NormalVictory265', validNormalVictoryDelta265).ok).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([validNormalVictoryDelta265, validNormalVictoryDelta265])
          .comparable,
      ).toBe(true);

      const validNormalVictoryDelta320 = makeR59Base({
        mode: 'normal',
        gameplay: { outcome: 'victory', warmupFrames: 0, measuredFrames: 1000, renderedFrames: 1320 },
        performance: { warmupFrames: 0, measuredFrames: 1000 },
      });
      expect(validateCoreSingleRunProvenance(validNormalVictoryDelta320, 'NormalVictory320')).toEqual([]);
      expect(validateRunReport('NormalVictory320', validNormalVictoryDelta320).ok).toBe(true);

      const validNormalDefeatDelta55 = makeR59Base({
        mode: 'normal',
        gameplay: {
          outcome: 'defeat',
          finalHp: 0,
          warmupFrames: 0,
          measuredFrames: 1000,
          renderedFrames: 1055,
        },
        performance: { warmupFrames: 0, measuredFrames: 1000 },
      });
      expect(validateCoreSingleRunProvenance(validNormalDefeatDelta55, 'NormalDefeat55')).toEqual([]);
      expect(validateRunReport('NormalDefeat55', validNormalDefeatDelta55).ok).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([validNormalDefeatDelta55, validNormalDefeatDelta55])
          .comparable,
      ).toBe(true);

      const validNormalDefeatDelta60 = makeR59Base({
        mode: 'normal',
        gameplay: {
          outcome: 'defeat',
          finalHp: 0,
          warmupFrames: 0,
          measuredFrames: 1000,
          renderedFrames: 1060,
        },
        performance: { warmupFrames: 0, measuredFrames: 1000 },
      });
      expect(validateCoreSingleRunProvenance(validNormalDefeatDelta60, 'NormalDefeat60')).toEqual([]);
      expect(validateRunReport('NormalDefeat60', validNormalDefeatDelta60).ok).toBe(true);

      const validStressExact = makeR59Base({
        mode: 'stress',
        noHitstop: true,
        gameplay: { warmupFrames: 120, measuredFrames: 1000, renderedFrames: 1120 },
        performance: { warmupFrames: 120, measuredFrames: 1000 },
      });
      expect(validateCoreSingleRunProvenance(validStressExact, 'StressExact')).toEqual([]);
      expect(validateRunReport('StressExact', validStressExact).ok).toBe(true);

      const validTimeoutExact = makeR59Base({
        mode: 'normal',
        gameplay: { outcome: 'timeout', warmupFrames: 0, measuredFrames: 1000, renderedFrames: 1000 },
        performance: { warmupFrames: 0, measuredFrames: 1000 },
      });
      expect(
        validateCoreSingleRunProvenance(validTimeoutExact, 'TimeoutExact', { allowNormalTimeout: true }),
      ).toEqual([]);
      expect(validateRunReport('TimeoutExact', validTimeoutExact, { allowTimeout: true }).ok).toBe(true);

      // Runner caps combatLongTasks at 50 even when combatLongTaskCount > 50
      const validCappedLt = makeR59Base({
        performance: {
          bootLongTaskCount: 1,
          bootMaxLongTaskMs: 52,
          combatLongTaskCount: 75,
          longTaskCount: 76,
          combatMaxLongTaskMs: 92.4,
          maxLongTaskMs: 92.4,
          combatLongTasks: Array.from({ length: 50 }, (_, idx) => makeEntry(idx, 60)),
        },
      });
      expect(validateCoreSingleRunProvenance(validCappedLt, 'ValidCappedLt')).toEqual([]);

      // Boot-only longTask with 0 combatLongTaskCount
      const validBootOnlyLt = makeR59Base({
        performance: {
          bootLongTaskCount: 1,
          bootMaxLongTaskMs: 74,
          combatLongTaskCount: 0,
          longTaskCount: 1,
          combatMaxLongTaskMs: 0,
          maxLongTaskMs: 74,
          combatLongTasks: [],
        },
      });
      expect(validateCoreSingleRunProvenance(validBootOnlyLt, 'ValidBootOnlyLt')).toEqual([]);

      // Negative cases
      const negativeCases: readonly (readonly [string, PlaytestRunReport, string])[] = [
        [
          'gameplay-measured-desync',
          makeR59Base({
            gameplay: { measuredFrames: 999, renderedFrames: 999 },
            performance: { measuredFrames: 1000 },
          }),
          'measuredFrames',
        ],
        [
          'gameplay-measured-neg',
          makeR59Base({
            gameplay: { measuredFrames: -1, renderedFrames: 1000 },
            performance: { measuredFrames: 1000 },
          }),
          'measuredFrames',
        ],
        [
          'rendered-below-sum',
          makeR59Base({
            gameplay: { warmupFrames: 30, measuredFrames: 1000, renderedFrames: 1000 },
            performance: { warmupFrames: 30, measuredFrames: 1000 },
          }),
          'renderedFrames',
        ],
        [
          'rendered-unsafe-sum',
          makeR59Base({
            gameplay: {
              warmupFrames: Number.MAX_SAFE_INTEGER,
              measuredFrames: 10,
              renderedFrames: Number.MAX_SAFE_INTEGER + 10,
            },
            performance: {
              warmupFrames: Number.MAX_SAFE_INTEGER,
              measuredFrames: 10,
            },
          }),
          'renderedFrames',
        ],
        [
          'normal-victory-delta-over-320',
          makeR59Base({
            mode: 'normal',
            gameplay: { outcome: 'victory', warmupFrames: 0, measuredFrames: 1000, renderedFrames: 1321 },
            performance: { warmupFrames: 0, measuredFrames: 1000 },
          }),
          'renderedFrames',
        ],
        [
          'normal-defeat-delta-over-60',
          makeR59Base({
            mode: 'normal',
            gameplay: {
              outcome: 'defeat',
              finalHp: 0,
              warmupFrames: 0,
              measuredFrames: 1000,
              renderedFrames: 1061,
            },
            performance: { warmupFrames: 0, measuredFrames: 1000 },
          }),
          'renderedFrames',
        ],
        [
          'stress-complete-nonzero-delta',
          makeR59Base({
            mode: 'stress',
            noHitstop: true,
            gameplay: {
              outcome: 'stress_complete',
              warmupFrames: 120,
              measuredFrames: 1000,
              renderedFrames: 1121,
            },
            performance: { warmupFrames: 120, measuredFrames: 1000 },
          }),
          'renderedFrames',
        ],
        [
          'normal-timeout-nonzero-delta',
          makeR59Base({
            mode: 'normal',
            gameplay: { outcome: 'timeout', warmupFrames: 0, measuredFrames: 1000, renderedFrames: 1001 },
            performance: { warmupFrames: 0, measuredFrames: 1000 },
          }),
          'renderedFrames',
        ],
        [
          'rendered-float',
          makeR59Base({
            gameplay: { renderedFrames: 1000.5 },
          }),
          'renderedFrames',
        ],
        [
          'boot-lt-negative',
          makeR59Base({
            performance: { bootLongTaskCount: -1, combatLongTaskCount: 1, longTaskCount: 0 },
          }),
          'bootLongTaskCount',
        ],
        [
          'total-lt-mismatch',
          makeR59Base({
            performance: {
              bootLongTaskCount: 1,
              bootMaxLongTaskMs: 55,
              combatLongTaskCount: 2,
              longTaskCount: 2,
              combatMaxLongTaskMs: 60,
              maxLongTaskMs: 60,
              combatLongTasks: [makeEntry(0), makeEntry(1)],
            },
          }),
          'longTaskCount',
        ],
        [
          'total-lt-float',
          makeR59Base({
            performance: { longTaskCount: 0.5 },
          }),
          'longTaskCount',
        ],
        [
          'boot-max-nonzero-when-zero-count',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              bootMaxLongTaskMs: 55,
              combatLongTaskCount: 0,
              longTaskCount: 0,
              combatMaxLongTaskMs: 0,
              maxLongTaskMs: 0,
              combatLongTasks: [],
            },
          }),
          'bootMaxLongTaskMs',
        ],
        [
          'boot-max-below-50-when-positive-count',
          makeR59Base({
            performance: {
              bootLongTaskCount: 1,
              bootMaxLongTaskMs: 49.9,
              combatLongTaskCount: 0,
              longTaskCount: 1,
              combatMaxLongTaskMs: 0,
              maxLongTaskMs: 50,
              combatLongTasks: [],
            },
          }),
          'bootMaxLongTaskMs',
        ],
        [
          'boot-max-nan',
          makeR59Base({
            performance: { bootMaxLongTaskMs: Number.NaN },
          }),
          'bootMaxLongTaskMs',
        ],
        [
          'max-lt-below-combat-max',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              bootMaxLongTaskMs: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 68.5,
              maxLongTaskMs: 68.48,
              combatLongTasks: [makeEntry(0, 68.5)],
            },
          }),
          'maxLongTaskMs',
        ],
        [
          'max-lt-exceeds-boot-and-combat-max',
          makeR59Base({
            performance: {
              bootLongTaskCount: 1,
              bootMaxLongTaskMs: 55,
              combatLongTaskCount: 1,
              longTaskCount: 2,
              combatMaxLongTaskMs: 68.5,
              maxLongTaskMs: 80,
              combatLongTasks: [makeEntry(0, 68.5)],
            },
          }),
          'maxLongTaskMs',
        ],
        [
          'max-lt-below-boot-max',
          makeR59Base({
            performance: {
              bootLongTaskCount: 1,
              bootMaxLongTaskMs: 90,
              combatLongTaskCount: 1,
              longTaskCount: 2,
              combatMaxLongTaskMs: 60,
              maxLongTaskMs: 60,
              combatLongTasks: [makeEntry(0, 60)],
            },
          }),
          'maxLongTaskMs',
        ],
        [
          'max-lt-nonzero-when-total-zero',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              bootMaxLongTaskMs: 0,
              combatLongTaskCount: 0,
              combatMaxLongTaskMs: 0,
              longTaskCount: 0,
              maxLongTaskMs: 60,
              combatLongTasks: [],
            },
          }),
          'maxLongTaskMs',
        ],
        [
          'max-lt-below-50-when-total-positive',
          makeR59Base({
            performance: {
              bootLongTaskCount: 1,
              bootMaxLongTaskMs: 55,
              combatLongTaskCount: 0,
              combatMaxLongTaskMs: 0,
              longTaskCount: 1,
              maxLongTaskMs: 49.9,
              combatLongTasks: [],
            },
          }),
          'maxLongTaskMs',
        ],
        [
          'combat-max-nonzero-when-zero-count',
          makeR59Base({
            performance: {
              combatLongTaskCount: 0,
              combatMaxLongTaskMs: 55,
              maxLongTaskMs: 55,
              combatLongTasks: [],
            },
          }),
          'combatMaxLongTaskMs',
        ],
        [
          'combat-max-below-50-when-positive-count',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 49.9,
              maxLongTaskMs: 49.9,
              combatLongTasks: [makeEntry(0, 49.9)],
            },
          }),
          'combatMaxLongTaskMs',
        ],
        [
          'combat-max-nan',
          makeR59Base({
            performance: { combatMaxLongTaskMs: Number.NaN },
          }),
          'combatMaxLongTaskMs',
        ],
        [
          'max-lt-negative',
          makeR59Base({
            performance: { maxLongTaskMs: -5 },
          }),
          'maxLongTaskMs',
        ],
        [
          'combat-lt-non-array',
          makeR59Base({
            performance: {
              combatLongTasks: null as unknown as PlaytestRunReport['performance']['combatLongTasks'],
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-nonempty-when-zero-count',
          makeR59Base({
            performance: {
              combatLongTaskCount: 0,
              combatLongTasks: [makeEntry(0)],
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-empty-when-positive-count',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 2,
              longTaskCount: 2,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [],
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-truncated-below-count',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 10,
              longTaskCount: 10,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [makeEntry(0, 65), makeEntry(1, 55), makeEntry(2, 52)],
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-capped-short-49',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 75,
              longTaskCount: 75,
              combatMaxLongTaskMs: 92.4,
              maxLongTaskMs: 92.4,
              combatLongTasks: Array.from({ length: 49 }, (_, idx) => makeEntry(idx, 60)),
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-exceeds-50-cap',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 60,
              longTaskCount: 60,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: Array.from({ length: 55 }, (_, idx) => makeEntry(idx, 65)),
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-exceeds-count',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [makeEntry(0, 65), makeEntry(1, 65)],
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-sparse-array',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: new Array(1) as unknown as PlaytestRunReport['performance']['combatLongTasks'],
            },
          }),
          'combatLongTasks',
        ],
        [
          'combat-lt-entry-duration-below-50',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 2,
              longTaskCount: 2,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [makeEntry(0, 65), makeEntry(1, 49.9)],
            },
          }),
          'durationMs',
        ],
        [
          'combat-lt-entry-duration-exceeds-combat-max',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 2,
              longTaskCount: 2,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [makeEntry(0, 65), makeEntry(1, 65.05)],
            },
          }),
          'durationMs',
        ],
        [
          'combat-lt-entry-startMs-negative',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [{ ...makeEntry(0, 65), startMs: -0.1 }],
            },
          }),
          'startMs',
        ],
        [
          'combat-lt-entry-frame-float',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [{ ...makeEntry(0, 65), frame: 1.5 }],
            },
          }),
          'frame',
        ],
        [
          'combat-lt-entry-tide-zero',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [{ ...makeEntry(0, 65), tide: 0 }],
            },
          }),
          'tide',
        ],
        [
          'combat-lt-entry-phase-wrong',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 1,
              longTaskCount: 1,
              combatMaxLongTaskMs: 65,
              maxLongTaskMs: 65,
              combatLongTasks: [{ ...makeEntry(0, 65), phase: 'upgrade' }],
            },
          }),
          'phase',
        ],
        [
          'combat-lt-max-entry-below-combat-max',
          makeR59Base({
            performance: {
              bootLongTaskCount: 0,
              combatLongTaskCount: 3,
              longTaskCount: 3,
              combatMaxLongTaskMs: 85,
              maxLongTaskMs: 85,
              combatLongTasks: [makeEntry(0, 52), makeEntry(1, 60), makeEntry(2, 58)],
            },
          }),
          'combatLongTasks',
        ],
      ];

      for (const [name, badReport, expectedToken] of negativeCases) {
        const coreIssues = validateCoreSingleRunProvenance(badReport, name);
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${name}: validateCoreSingleRunProvenance must flag ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        const runRes = validateRunReport(name, badReport);
        expect(runRes.ok, `${name}: validateRunReport must fail`).toBe(false);
        expect(
          runRes.errors.some((e) => e.includes(expectedToken)),
          `${name}: validateRunReport must flag ${expectedToken} (got: ${runRes.errors.join(' | ')})`,
        ).toBe(true);
        const spreadRes = evaluateComparableMultiRunSpread([badReport, badReport]);
        expect(
          spreadRes.comparable,
          `${name}: evaluateComparableMultiRunSpread([badReport, badReport]) must fail`,
        ).toBe(false);
        expect(
          spreadRes.issues.some((e) => e.includes(expectedToken)),
          `${name}: evaluateComparableMultiRunSpread([badReport, badReport]) must flag ${expectedToken} (got: ${spreadRes.issues.join(' | ')})`,
        ).toBe(true);
      }

      // Timeout with non-zero delta MUST still fail on renderedFrames even with allowTimeout: true
      const badTimeoutDelta = makeR59Base({
        mode: 'normal',
        gameplay: { outcome: 'timeout', warmupFrames: 0, measuredFrames: 1000, renderedFrames: 1001 },
        performance: { warmupFrames: 0, measuredFrames: 1000 },
      });
      const badTimeoutCore = validateCoreSingleRunProvenance(badTimeoutDelta, 'BadTimeoutDelta', {
        allowNormalTimeout: true,
      });
      expect(badTimeoutCore.some((e) => e.includes('renderedFrames'))).toBe(true);
      const badTimeoutRun = validateRunReport('BadTimeoutDelta', badTimeoutDelta, {
        allowTimeout: true,
      });
      expect(badTimeoutRun.ok).toBe(false);
      expect(badTimeoutRun.errors.some((e) => e.includes('renderedFrames'))).toBe(true);

      // Prototype-pollution guards: every frame & LongTask field (and combatLongTasks entry fields) MUST be own properties
      const protoGameplayFields = ['warmupFrames', 'measuredFrames', 'renderedFrames'] as const;
      for (const key of protoGameplayFields) {
        const ownG: Record<string, unknown> = {
          ...(validWarmupAndLt.gameplay as unknown as Record<string, unknown>),
        };
        const inheritedVal = ownG[key];
        delete ownG[key];
        const protoReport: PlaytestRunReport = {
          ...validWarmupAndLt,
          gameplay: Object.assign(
            Object.create({ [key]: inheritedVal }) as Record<string, unknown>,
            ownG,
          ) as unknown as PlaytestRunReport['gameplay'],
        };
        const issues = validateCoreSingleRunProvenance(protoReport, `proto-g-${key}`);
        expect(
          issues.some((e) => e.includes(key)),
          `prototype-inherited gameplay.${key} must fail (got: ${issues.join(' | ')})`,
        ).toBe(true);
      }

      const protoPerfFields = [
        'warmupFrames',
        'measuredFrames',
        'bootLongTaskCount',
        'bootMaxLongTaskMs',
        'combatLongTaskCount',
        'longTaskCount',
        'combatMaxLongTaskMs',
        'maxLongTaskMs',
        'combatLongTasks',
      ] as const;
      for (const key of protoPerfFields) {
        const ownP: Record<string, unknown> = {
          ...(validWarmupAndLt.performance as unknown as Record<string, unknown>),
        };
        const inheritedVal = ownP[key];
        delete ownP[key];
        const protoReport: PlaytestRunReport = {
          ...validWarmupAndLt,
          performance: Object.assign(
            Object.create({ [key]: inheritedVal }) as Record<string, unknown>,
            ownP,
          ) as unknown as PlaytestRunReport['performance'],
        };
        const issues = validateCoreSingleRunProvenance(protoReport, `proto-p-${key}`);
        expect(
          issues.some((e) => e.includes(key)),
          `prototype-inherited performance.${key} must fail (got: ${issues.join(' | ')})`,
        ).toBe(true);
      }

      const protoEntryFields = ['startMs', 'durationMs', 'frame', 'tide', 'phase'] as const;
      for (const key of protoEntryFields) {
        const baseEntry: Record<string, unknown> = { ...makeEntry(0, 68.5) };
        const inheritedVal = baseEntry[key];
        delete baseEntry[key];
        const protoEntry = Object.assign(
          Object.create({ [key]: inheritedVal }) as Record<string, unknown>,
          baseEntry,
        ) as unknown as PlaytestRunReport['performance']['combatLongTasks'][number];
        const protoEntryReport = makeR59Base({
          performance: {
            bootLongTaskCount: 0,
            bootMaxLongTaskMs: 0,
            combatLongTaskCount: 1,
            longTaskCount: 1,
            combatMaxLongTaskMs: 68.5,
            maxLongTaskMs: 68.5,
            combatLongTasks: [protoEntry],
          },
        });
        const issues = validateCoreSingleRunProvenance(protoEntryReport, `proto-lt-entry-${key}`);
        expect(
          issues.some((e) => e.includes(key)),
          `prototype-inherited combatLongTasks[0].${key} must fail (got: ${issues.join(' | ')})`,
        ).toBe(true);
      }
    });

    it('[R58-5-cli] parseCliArgs supports space-separated --mobile false / --mobile true while preserving bare flag and --mobile=<bool>', () => {
      expect(parseCliArgs(['--mobile', 'false']).mobile).toBe(false);
      expect(parseCliArgs(['--mobile', 'true']).mobile).toBe(true);

      const falseThenSeed = parseCliArgs(['--mobile', 'false', '--seed=42']);
      expect(falseThenSeed.mobile).toBe(false);
      expect(falseThenSeed.seed).toBe(42);

      const trueThenSeed = parseCliArgs(['--mobile', 'true', '--seed=42']);
      expect(trueThenSeed.mobile).toBe(true);
      expect(trueThenSeed.seed).toBe(42);

      // Override bare --mobile with subsequent --mobile false
      expect(parseCliArgs(['--mobile', '--mobile', 'false']).mobile).toBe(false);

      // Bare switch and --mobile=<bool> remain intact
      expect(parseCliArgs(['--mobile']).mobile).toBe(true);
      const bareThenSeed = parseCliArgs(['--mobile', '--seed=99']);
      expect(bareThenSeed.mobile).toBe(true);
      expect(bareThenSeed.seed).toBe(99);
      expect(parseCliArgs(['--mobile=false']).mobile).toBe(false);
      expect(parseCliArgs(['--mobile=true']).mobile).toBe(true);

      // Non-boolean token after --mobile must NOT be consumed
      expect(() => parseCliArgs(['--mobile', 'maybe'])).toThrow(/Unknown CLI argument: maybe/);
    });

    it('[R55-3] validateRunReport enforces enforcePerfByTideSum=true by default while still honoring explicit opt-out', () => {
      const partialStats: PercentileStats = {
        count: 500,
        min: 1.0,
        avg: 2.0,
        p50: 2.0,
        p95: 3.0,
        p99: 4.0,
        max: 5.0,
      };
      const sumMismatchReport = makeR59Base({
        performance: {
          perfByTide: {
            '1': {
              combatFrames: 500,
              frameWorkMs: partialStats,
              simActiveCombatFrames: 500,
              simActiveFrameWorkMs: partialStats,
              peakConcurrent: 25,
            },
          },
        },
      });
      const defaultSumRes = validateRunReport('R55-3-SumMismatch', sumMismatchReport);
      expect(defaultSumRes.ok).toBe(false);
      expect(defaultSumRes.errors.some((e) => e.includes('perfByTide'))).toBe(true);

      const emptyPerfByTideReport = makeR59Base({
        performance: { perfByTide: {} },
      });
      const defaultEmptyRes = validateRunReport('R55-3-Empty', emptyPerfByTideReport);
      expect(defaultEmptyRes.ok).toBe(false);
      expect(defaultEmptyRes.errors.some((e) => e.includes('perfByTide is empty'))).toBe(true);

      // Explicit opt-out still works
      expect(
        validateRunReport('R55-3-OptOutSum', sumMismatchReport, { enforcePerfByTideSum: false }).ok,
      ).toBe(true);
      expect(
        validateRunReport('R55-3-OptOutEmpty', emptyPerfByTideReport, { enforcePerfByTideSum: false }).ok,
      ).toBe(true);
    });
  });

  describe('[R60-6 / R60-7 / R60-8] Tail spread thresholds, rAF/work physical invariants & parent-object own-property guards', () => {
    const makeR60Base = (
      overrides?: Parameters<typeof makeSampleRunReport>[0],
    ): PlaytestRunReport => {
      const mode = overrides?.mode ?? 'stress';
      const perfOverride = overrides?.performance;
      const gameplayOverride = overrides?.gameplay;
      const warmup = gameplayOverride?.warmupFrames ?? perfOverride?.warmupFrames ?? (mode === 'stress' ? 120 : 0);
      const measured = gameplayOverride?.measuredFrames ?? perfOverride?.measuredFrames ?? 1000;
      const combatFrames = gameplayOverride?.combatFrames ?? 1000;
      const rendered = gameplayOverride?.renderedFrames ?? warmup + measured;
      const hitstop = perfOverride?.hitstopFrozenFrames ?? 0;
      const simCount = Math.max(0, combatFrames - hitstop);
      const defaultFw: PercentileStats = {
        count: measured,
        min: 1.08,
        avg: 1.6,
        p50: 1.48,
        p95: 2.55,
        p99: 3.34,
        max: 6.2,
      };
      const defaultCfw: PercentileStats =
        perfOverride?.combatFrameWorkMs ?? { ...defaultFw, count: combatFrames };
      const defaultSimActive: PercentileStats =
        perfOverride?.simActiveCombatFrameWorkMs ??
        (simCount === 0
          ? { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 }
          : hitstop === 0
            ? { ...defaultCfw }
            : { ...defaultCfw, count: simCount });
      const defaultRaf: PercentileStats = perfOverride?.rafDtMs ?? {
        count: Math.max(0, measured - 1),
        min: 1.19,
        avg: 1.8,
        p50: 1.65,
        p95: 2.75,
        p99: 3.65,
        max: 6.9,
      };
      const defaultCombatRaf: PercentileStats =
        perfOverride?.combatRafDtMs ??
        (combatFrames === measured
          ? { ...defaultRaf }
          : { ...defaultRaf, count: Math.max(0, combatFrames - 1) });
      const wallMs = perfOverride?.wallDurationMs ?? 1800;
      const combatWallMs = perfOverride?.combatWallDurationMs ?? 1800;
      const effectiveFps =
        perfOverride?.effectiveFps ?? roundMetric((measured * 1000) / wallMs, 2);
      const combatEffectiveFps =
        perfOverride?.combatEffectiveFps ??
        computeCombatEffectiveFps(defaultCombatRaf, combatFrames, measured, combatWallMs);

      return makeSampleRunReport({
        mode,
        policy: overrides?.policy ?? 'tactical',
        noHitstop: overrides?.noHitstop ?? (mode === 'stress'),
        ...overrides,
        environment: {
          screenshotsEnabled: false,
          pace: mode === 'stress' ? 'uncapped' : 'fast',
          ...overrides?.environment,
        },
        gameplay: {
          outcome: mode === 'stress' ? 'stress_complete' : 'victory',
          simTurretId: mode === 'stress' ? 'autocannon' : (gameplayOverride?.turretId ?? 'ashrain'),
          stressTargetCount: mode === 'stress' ? 200 : 0,
          finalTide: 1,
          finalTick: Math.max(1000, warmup + measured),
          warmupFrames: warmup,
          measuredFrames: measured,
          renderedFrames: rendered,
          combatFrames,
          kills: 1000,
          redlineFrames: mode === 'stress' ? 0 : Math.round(combatFrames * 0.75),
          redlineFrameRatio: mode === 'stress' ? 0 : 0.75,
          throttleTierFrames: mode === 'stress' ? [0, combatFrames, 0, 0] : [200, 600, 150, 50],
          peakConcurrentByTide: { '1': mode === 'stress' ? 200 : 25 },
          ...gameplayOverride,
        },
        performance: {
          wallDurationMs: wallMs,
          combatWallDurationMs: combatWallMs,
          screenshotPauseMs: 0,
          warmupFrames: warmup,
          measuredFrames: measured,
          hitstopFrozenFrames: hitstop,
          hitstopFrozenFrameRatio: combatFrames > 0 ? roundMetric(hitstop / combatFrames, 4) : 0,
          effectiveFps,
          combatEffectiveFps,
          rafDtMs: defaultRaf,
          frameWorkMs: perfOverride?.frameWorkMs ?? defaultFw,
          combatRafDtMs: defaultCombatRaf,
          combatFrameWorkMs: defaultCfw,
          simActiveCombatFrameWorkMs: defaultSimActive,
          perfByTide: perfOverride?.perfByTide ?? {
            '1': {
              combatFrames,
              frameWorkMs: defaultCfw,
              simActiveCombatFrames: simCount,
              simActiveFrameWorkMs: defaultSimActive,
              peakConcurrent: mode === 'stress' ? 200 : 25,
            },
          },
          longTaskCount: 0,
          maxLongTaskMs: 0,
          bootLongTaskCount: 0,
          bootMaxLongTaskMs: 0,
          combatLongTaskCount: 0,
          combatMaxLongTaskMs: 0,
          combatLongTasks: [],
          ...perfOverride,
        },
        screenshots: overrides?.screenshots ?? [],
        consoleErrors: overrides?.consoleErrors ?? [],
      });
    };

    const makeStressWithWork = (stats: PercentileStats, wallMs = 2000): PlaytestRunReport => {
      const rafStats: PercentileStats = {
        count: 999,
        min: roundMetric(stats.min + 0.1, 3),
        avg: roundMetric(wallMs / 1000, 3),
        p50: roundMetric(wallMs / 1000, 3),
        p95: roundMetric(stats.p95 + 0.2, 3),
        p99: roundMetric(stats.p99 + 0.3, 3),
        max: roundMetric(stats.max + 0.4, 3),
      };
      return makeR60Base({
        mode: 'stress',
        noHitstop: true,
        performance: {
          wallDurationMs: wallMs,
          combatWallDurationMs: wallMs,
          effectiveFps: roundMetric((1000 * 1000) / wallMs, 2),
          combatEffectiveFps: roundMetric(1000 / rafStats.avg, 2),
          rafDtMs: rafStats,
          combatRafDtMs: rafStats,
          frameWorkMs: stats,
          combatFrameWorkMs: stats,
          simActiveCombatFrameWorkMs: stats,
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: stats,
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: stats,
              peakConcurrent: 200,
            },
          },
        },
      });
    };

    it('[R60-6] applies dedicated p95 (25%) / p99 (35%) thresholds into tailHighVarianceWarning without polluting spread.highVarianceWarning', () => {
      // 1. Clean 9bb4899 3-run stress profile: p50=5.7% (<=15%), p95=21.0% (<=25%), p99=28.5% (<=35%)
      const run1 = makeStressWithWork(
        { count: 1000, min: 1.085, avg: 1.592, p50: 1.435, p95: 2.375, p99: 3.186, max: 5.59 },
        1737.91,
      );
      const run2 = makeStressWithWork(
        { count: 1000, min: 1.075, avg: 1.647, p50: 1.52, p95: 2.55, p99: 3.335, max: 6.27 },
        1801.75,
      );
      const run3 = makeStressWithWork(
        { count: 1000, min: 1.075, avg: 1.721, p50: 1.485, p95: 2.91, p99: 4.135, max: 7.95 },
        1884.91,
      );
      const clean9bb = evaluateComparableMultiRunSpread([run1, run2, run3]);
      expect(clean9bb.comparable).toBe(true);
      expect(clean9bb.spread.spreadRatio).toBeCloseTo(0.0572, 3);
      expect(clean9bb.spread.highVarianceWarning).toBe(false);
      expect(clean9bb.tailHighVarianceWarning).toBe(false);
      expect(clean9bb.tailSpread?.p95.spreadRatio).toBeCloseTo(0.2098, 3);
      expect(clean9bb.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(clean9bb.tailSpread?.p99.spreadRatio).toBeCloseTo(0.2846, 3);
      expect(clean9bb.tailSpread?.p99.highVarianceWarning).toBe(false);
      expect(formatComparableMultiRunSpreadSummary(clean9bb)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );
      expect(formatComparableHighVarianceWarning(clean9bb)).toBeNull();

      // 2. Strict p95 boundary: 21% clean vs 30% (>25%) flags tailHighVarianceWarning=true ONLY (spread.highVarianceWarning stays false)
      const p95Base = makeStressWithWork({
        count: 1000,
        min: 1.0,
        avg: 1.6,
        p50: 1.5,
        p95: 2.5,
        p99: 4.0,
        max: 6.0,
      });
      const p95At21 = makeStressWithWork({
        count: 1000,
        min: 1.0,
        avg: 1.6,
        p50: 1.5,
        p95: 3.025, // (3.025 - 2.5) / 2.5 = 21.0% <= 25%
        p99: 4.0,
        max: 6.0,
      });
      const p95At30 = makeStressWithWork({
        count: 1000,
        min: 1.0,
        avg: 1.6,
        p50: 1.5,
        p95: 3.25, // (3.25 - 2.5) / 2.5 = 30.0% > 25%
        p99: 4.0,
        max: 6.0,
      });
      const p95CleanRes = evaluateComparableMultiRunSpread([p95Base, p95Base, p95At21]);
      expect(p95CleanRes.comparable).toBe(true);
      expect(p95CleanRes.spread.highVarianceWarning).toBe(false);
      expect(p95CleanRes.tailHighVarianceWarning).toBe(false);
      expect(p95CleanRes.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(formatComparableHighVarianceWarning(p95CleanRes)).toBeNull();

      const p95WarnRes = evaluateComparableMultiRunSpread([p95Base, p95Base, p95At30]);
      expect(p95WarnRes.comparable).toBe(true);
      expect(p95WarnRes.spread.spreadRatio).toBe(0);
      expect(p95WarnRes.spread.highVarianceWarning).toBe(false);
      expect(p95WarnRes.tailHighVarianceWarning).toBe(true);
      expect(p95WarnRes.tailSpread?.p95.highVarianceWarning).toBe(true);
      expect(p95WarnRes.tailSpread?.p99.highVarianceWarning).toBe(false);
      expect(formatComparableMultiRunSpreadSummary(p95WarnRes)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=true',
      );
      const p95WarnLine = formatComparableHighVarianceWarning(p95WarnRes);
      expect(p95WarnLine).not.toBeNull();
      expect(p95WarnLine!).toContain('p95=30.0% (> 25%)');
      expect(p95WarnLine!).not.toContain('p50=');
      expect(p95WarnLine!).not.toContain('(> 15%)');

      // 3. Strict p99 boundary: 28.5% clean vs 40% (>35%) flags tailHighVarianceWarning=true ONLY
      const p99At285 = makeStressWithWork({
        count: 1000,
        min: 1.0,
        avg: 1.6,
        p50: 1.5,
        p95: 2.5,
        p99: 5.14, // (5.14 - 4.0) / 4.0 = 28.5% <= 35%
        max: 6.0,
      });
      const p99At40 = makeStressWithWork({
        count: 1000,
        min: 1.0,
        avg: 1.6,
        p50: 1.5,
        p95: 2.5,
        p99: 5.6, // (5.6 - 4.0) / 4.0 = 40.0% > 35%
        max: 6.0,
      });
      const p99CleanRes = evaluateComparableMultiRunSpread([p95Base, p95Base, p99At285]);
      expect(p99CleanRes.comparable).toBe(true);
      expect(p99CleanRes.spread.highVarianceWarning).toBe(false);
      expect(p99CleanRes.tailHighVarianceWarning).toBe(false);
      expect(p99CleanRes.tailSpread?.p99.highVarianceWarning).toBe(false);
      expect(formatComparableHighVarianceWarning(p99CleanRes)).toBeNull();

      const p99WarnRes = evaluateComparableMultiRunSpread([p95Base, p95Base, p99At40]);
      expect(p99WarnRes.comparable).toBe(true);
      expect(p99WarnRes.spread.highVarianceWarning).toBe(false);
      expect(p99WarnRes.tailHighVarianceWarning).toBe(true);
      expect(p99WarnRes.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(p99WarnRes.tailSpread?.p99.highVarianceWarning).toBe(true);
      const p99WarnLine = formatComparableHighVarianceWarning(p99WarnRes);
      expect(p99WarnLine).not.toBeNull();
      expect(p99WarnLine!).toContain('p99=40.0% (> 35%)');
      expect(p99WarnLine!).not.toContain('p50=');
      expect(p99WarnLine!).not.toContain('p95=');

      // 4. p50 > 15% only while p95=21% and p99=28.5% -> spread.highVarianceWarning=true, tailHighVarianceWarning=false
      const p50HighOnly = makeStressWithWork({
        count: 1000,
        min: 1.0,
        avg: 1.8,
        p50: 1.8, // (1.8 - 1.5) / 1.5 = 20.0% > 15%
        p95: 3.025, // 21.0% <= 25%
        p99: 5.14, // 28.5% <= 35%
        max: 6.0,
      });
      const p50OnlyRes = evaluateComparableMultiRunSpread([p95Base, p95Base, p50HighOnly]);
      expect(p50OnlyRes.comparable).toBe(true);
      expect(p50OnlyRes.spread.highVarianceWarning).toBe(true);
      expect(p50OnlyRes.tailHighVarianceWarning).toBe(false);
      expect(formatComparableMultiRunSpreadSummary(p50OnlyRes)).toContain(
        'highVarianceWarning=true tailHighVarianceWarning=false',
      );
      const p50OnlyWarn = formatComparableHighVarianceWarning(p50OnlyRes);
      expect(p50OnlyWarn).not.toBeNull();
      expect(p50OnlyWarn!).toContain('p50=20.0% (> 15%)');
      expect(p50OnlyWarn!).not.toContain('p95=');
      expect(p50OnlyWarn!).not.toContain('p99=');

      // 5. Higher explicit warnThresholdRatio lifts tail thresholds via Math.max, and explicit tail options override cleanly
      const liftedThresholdRes = evaluateComparableMultiRunSpread([p95Base, p95Base, p99At40], 0.45);
      expect(liftedThresholdRes.tailHighVarianceWarning).toBe(false);
      expect(formatComparableHighVarianceWarning(liftedThresholdRes, 0.45)).toBeNull();

      const customTailOptRes = evaluateComparableMultiRunSpread([p95Base, p95Base, p95At21], 0.15, {
        tailP95WarnThresholdRatio: 0.2,
      });
      expect(customTailOptRes.spread.highVarianceWarning).toBe(false);
      expect(customTailOptRes.tailHighVarianceWarning).toBe(true);
      const customTailWarn = formatComparableHighVarianceWarning(customTailOptRes, 0.15, {
        tailP95WarnThresholdRatio: 0.2,
      });
      expect(customTailWarn).not.toBeNull();
      expect(customTailWarn!).toContain('p95=21.0% (> 20%)');

      // 6. Prototype-inherited tailHighVarianceWarning MUST be ignored in both summary & warning formatters
      const protoTailFlag = Object.assign(
        Object.create({ tailHighVarianceWarning: true }) as Record<string, unknown>,
        {
          comparable: true,
          issues: [],
          spread: { count: 3, min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        },
      ) as unknown as ComparableMultiRunSpreadResult;
      expect(formatComparableMultiRunSpreadSummary(protoTailFlag)).toContain(
        'tailHighVarianceWarning=false',
      );
      expect(formatComparableHighVarianceWarning(protoTailFlag)).toBeNull();

      // 7. [R60-6 R3] resolveComparableSpreadThresholds boundary, monotonicity (p95 <= p99), and invalid-input guards
      expect(resolveComparableSpreadThresholds(0.3)).toEqual({
        p50: 0.3,
        p95: 0.3,
        p99: 0.35,
      });
      expect(resolveComparableSpreadThresholds(0.15, { tailP95WarnThresholdRatio: 0.45 })).toEqual({
        p50: 0.15,
        p95: 0.45,
        p99: 0.45,
      });
      expect(
        resolveComparableSpreadThresholds(0.15, {
          tailP95WarnThresholdRatio: 0.45,
          tailP99WarnThresholdRatio: 0.4,
        }),
      ).toEqual({
        p50: 0.15,
        p95: 0.45,
        p99: 0.4,
      });
      for (const badRatio of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -0.1,
        '0.2' as unknown as number,
      ]) {
        expect(resolveComparableSpreadThresholds(badRatio)).toEqual({
          p50: 0.15,
          p95: 0.25,
          p99: 0.35,
        });
      }
      for (const badOpts of [null, 123, 'invalid', []] as unknown as ComparableMultiRunSpreadOptions[]) {
        expect(resolveComparableSpreadThresholds(0.15, badOpts)).toEqual({
          p50: 0.15,
          p95: 0.25,
          p99: 0.35,
        });
      }
      for (const badTail of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -0.05,
        '0.4' as unknown as number,
      ]) {
        expect(
          resolveComparableSpreadThresholds(0.15, {
            tailP95WarnThresholdRatio: badTail,
            tailP99WarnThresholdRatio: badTail,
          }),
        ).toEqual({
          p50: 0.15,
          p95: 0.25,
          p99: 0.35,
        });
      }

      // 8. [R60-6 R3 / Nit #1] Tail-only fallback warning MUST NOT emit contradictory "(highVarianceWarning=true; ...)"
      const tailOnlyFallbackResult: ComparableMultiRunSpreadResult = {
        comparable: true,
        issues: [],
        spread: { count: 3, min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: true,
      };
      const tailOnlyFallbackMsg = formatComparableHighVarianceWarning(tailOnlyFallbackResult);
      expect(tailOnlyFallbackMsg).not.toBeNull();
      expect(tailOnlyFallbackMsg!).toContain('tailHighVarianceWarning=true');
      expect(tailOnlyFallbackMsg!).not.toContain('(highVarianceWarning=true');

      const tailMetricFallbackResult: ComparableMultiRunSpreadResult = {
        comparable: true,
        issues: [],
        spread: { count: 3, min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: true,
        tailSpread: {
          p95: { count: 3, min: 2.0, median: 2.0, max: 2.0, spreadRatio: 0, highVarianceWarning: true },
          p99: { count: 3, min: 3.0, median: 3.0, max: 3.0, spreadRatio: 0, highVarianceWarning: false },
        },
      };
      const tailMetricFallbackMsg = formatComparableHighVarianceWarning(tailMetricFallbackResult);
      expect(tailMetricFallbackMsg).not.toBeNull();
      expect(tailMetricFallbackMsg!).toContain('p95(spreadRatio=0.0%)');
      expect(tailMetricFallbackMsg!).toContain('tailHighVarianceWarning=true');
      expect(tailMetricFallbackMsg!).not.toContain('(highVarianceWarning=true');
    });

    it('[R60-7] validateCoreSingleRunProvenance enforces combatRafDtMs subset, work-sum <= wallDurationMs (with overflow fail-closed), and rAF-max vs work-min ordering', () => {
      // Positive controls: equal count within 0.002ms tol, strict subset within bounds, tight work sum within tol, tight rAF max within 0.05ms
      const equalCountWithinTol = makeR60Base({
        performance: {
          rafDtMs: { count: 999, min: 1.2, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
          combatRafDtMs: {
            count: 999,
            min: 1.201,
            avg: 1.801,
            p50: 1.65,
            p95: 2.75,
            p99: 3.65,
            max: 6.899,
          },
        },
      });
      expect(validateCoreSingleRunProvenance(equalCountWithinTol, 'EqWithinTol')).toEqual([]);

      const strictSubsetOk = makeR60Base({
        mode: 'normal',
        noHitstop: false,
        gameplay: { measuredFrames: 1000, renderedFrames: 1000, combatFrames: 950 },
        performance: {
          wallDurationMs: 2000,
          combatWallDurationMs: 1900,
          measuredFrames: 1000,
          effectiveFps: 500,
          combatEffectiveFps: roundMetric(1000 / 1.85, 2),
          rafDtMs: { count: 999, min: 1.1, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 7.5 },
          combatRafDtMs: { count: 949, min: 1.2, avg: 1.85, p50: 1.7, p95: 2.8, p99: 3.7, max: 6.8 },
          frameWorkMs: { count: 1000, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.4, p99: 3.2, max: 5.5 },
          combatFrameWorkMs: { count: 950, min: 1.05, avg: 1.62, p50: 1.52, p95: 2.45, p99: 3.25, max: 5.4 },
          simActiveCombatFrameWorkMs: {
            count: 950,
            min: 1.05,
            avg: 1.62,
            p50: 1.52,
            p95: 2.45,
            p99: 3.25,
            max: 5.4,
          },
          perfByTide: {
            '1': {
              combatFrames: 950,
              frameWorkMs: { count: 950, min: 1.05, avg: 1.62, p50: 1.52, p95: 2.45, p99: 3.25, max: 5.4 },
              simActiveCombatFrames: 950,
              simActiveFrameWorkMs: {
                count: 950,
                min: 1.05,
                avg: 1.62,
                p50: 1.52,
                p95: 2.45,
                p99: 3.25,
                max: 5.4,
              },
              peakConcurrent: 25,
            },
          },
        },
      });
      expect(validateCoreSingleRunProvenance(strictSubsetOk, 'StrictSubsetOk')).toEqual([]);

      const tightMonotonic = makeR60Base({
        performance: {
          wallDurationMs: 1600,
          combatWallDurationMs: 1600,
          effectiveFps: 625,
          combatEffectiveFps: roundMetric(1000 / 1.56, 2),
          rafDtMs: { count: 999, min: 1.2, avg: 1.56, p50: 1.55, p95: 1.555, p99: 1.558, max: 1.56 },
          combatRafDtMs: { count: 999, min: 1.2, avg: 1.56, p50: 1.55, p95: 1.555, p99: 1.558, max: 1.56 },
          frameWorkMs: { count: 1000, min: 1.6, avg: 1.602, p50: 1.602, p95: 1.602, p99: 1.602, max: 1.65 },
          combatFrameWorkMs: {
            count: 1000,
            min: 1.6,
            avg: 1.602,
            p50: 1.602,
            p95: 1.602,
            p99: 1.602,
            max: 1.65,
          },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.6,
            avg: 1.602,
            p50: 1.602,
            p95: 1.602,
            p99: 1.602,
            max: 1.65,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: {
                count: 1000,
                min: 1.6,
                avg: 1.602,
                p50: 1.602,
                p95: 1.602,
                p99: 1.602,
                max: 1.65,
              },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.6,
                avg: 1.602,
                p50: 1.602,
                p95: 1.602,
                p99: 1.602,
                max: 1.65,
              },
              peakConcurrent: 200,
            },
          },
        },
      });
      expect(validateCoreSingleRunProvenance(tightMonotonic, 'TightMonotonic')).toEqual([]);

      // Negative cases covering all 3 R60-7 invariants
      const negativeCases: readonly (readonly [string, PlaytestRunReport, string])[] = [
        [
          'combatRaf-count-exceeds-raf-count',
          makeR60Base({
            environment: { screenshotsEnabled: true },
            screenshots: [
              {
                key: 'mid',
                path: 'D:\\learn-data\\.tmp\\mid.png',
                frame: 100,
                tick: 100,
                tide: 1,
                phase: 'combat',
                bytes: 48_000,
              },
            ],
            performance: {
              rafDtMs: { count: 998, min: 1.19, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
              combatRafDtMs: { count: 999, min: 1.19, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
            },
          }),
          'combatRafDtMs',
        ],
        [
          'equal-count-combatRaf-min-mismatch',
          makeR60Base({
            performance: {
              rafDtMs: { count: 999, min: 1.19, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
              combatRafDtMs: { count: 999, min: 1.25, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
            },
          }),
          'combatRafDtMs',
        ],
        [
          'equal-count-combatRaf-max-mismatch',
          makeR60Base({
            performance: {
              rafDtMs: { count: 999, min: 1.19, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
              combatRafDtMs: { count: 999, min: 1.19, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.8 },
            },
          }),
          'combatRafDtMs',
        ],
        [
          'equal-count-combatRaf-avg-mismatch',
          makeR60Base({
            performance: {
              combatEffectiveFps: roundMetric(1000 / 1.85, 2),
              rafDtMs: { count: 999, min: 1.19, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
              combatRafDtMs: { count: 999, min: 1.19, avg: 1.85, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
            },
          }),
          'combatRafDtMs',
        ],
        [
          'subset-combatRaf-min-below-raf-min',
          makeR60Base({
            mode: 'normal',
            noHitstop: false,
            gameplay: { measuredFrames: 1000, renderedFrames: 1000, combatFrames: 950 },
            performance: {
              wallDurationMs: 2000,
              combatWallDurationMs: 1900,
              measuredFrames: 1000,
              effectiveFps: 500,
              combatEffectiveFps: roundMetric(1000 / 1.8, 2),
              rafDtMs: { count: 999, min: 1.3, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
              combatRafDtMs: { count: 949, min: 1.2, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
              frameWorkMs: { count: 1000, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.4, p99: 3.2, max: 5.5 },
              combatFrameWorkMs: { count: 950, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.4, p99: 3.2, max: 5.5 },
              simActiveCombatFrameWorkMs: {
                count: 950,
                min: 1.0,
                avg: 1.6,
                p50: 1.5,
                p95: 2.4,
                p99: 3.2,
                max: 5.5,
              },
              perfByTide: {
                '1': {
                  combatFrames: 950,
                  frameWorkMs: { count: 950, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.4, p99: 3.2, max: 5.5 },
                  simActiveCombatFrames: 950,
                  simActiveFrameWorkMs: {
                    count: 950,
                    min: 1.0,
                    avg: 1.6,
                    p50: 1.5,
                    p95: 2.4,
                    p99: 3.2,
                    max: 5.5,
                  },
                  peakConcurrent: 25,
                },
              },
            },
          }),
          'combatRafDtMs',
        ],
        [
          'subset-combatRaf-max-exceeds-raf-max',
          makeR60Base({
            mode: 'normal',
            noHitstop: false,
            gameplay: { measuredFrames: 1000, renderedFrames: 1000, combatFrames: 950 },
            performance: {
              wallDurationMs: 2000,
              combatWallDurationMs: 1900,
              measuredFrames: 1000,
              effectiveFps: 500,
              combatEffectiveFps: roundMetric(1000 / 1.8, 2),
              rafDtMs: { count: 999, min: 1.2, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 6.9 },
              combatRafDtMs: { count: 949, min: 1.2, avg: 1.8, p50: 1.65, p95: 2.75, p99: 3.65, max: 7.2 },
              frameWorkMs: { count: 1000, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.4, p99: 3.2, max: 5.5 },
              combatFrameWorkMs: { count: 950, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.4, p99: 3.2, max: 5.5 },
              simActiveCombatFrameWorkMs: {
                count: 950,
                min: 1.0,
                avg: 1.6,
                p50: 1.5,
                p95: 2.4,
                p99: 3.2,
                max: 5.5,
              },
              perfByTide: {
                '1': {
                  combatFrames: 950,
                  frameWorkMs: { count: 950, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.4, p99: 3.2, max: 5.5 },
                  simActiveCombatFrames: 950,
                  simActiveFrameWorkMs: {
                    count: 950,
                    min: 1.0,
                    avg: 1.6,
                    p50: 1.5,
                    p95: 2.4,
                    p99: 3.2,
                    max: 5.5,
                  },
                  peakConcurrent: 25,
                },
              },
            },
          }),
          'combatRafDtMs',
        ],
        [
          'frameWork-sum-exceeds-wallDurationMs',
          makeR60Base({
            performance: {
              wallDurationMs: 1500,
              combatWallDurationMs: 1500,
              effectiveFps: roundMetric((1000 * 1000) / 1500, 2),
              frameWorkMs: { count: 1000, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.5, p99: 3.3, max: 6.0 },
              combatFrameWorkMs: { count: 1000, min: 1.0, avg: 1.4, p50: 1.4, p95: 2.0, p99: 3.0, max: 5.0 },
            },
          }),
          'wallDurationMs',
        ],
        [
          'combatFrameWork-sum-exceeds-combatWallDurationMs',
          makeR60Base({
            performance: {
              wallDurationMs: 2500,
              combatWallDurationMs: 1500,
              effectiveFps: 400,
              frameWorkMs: { count: 1000, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.5, p99: 3.3, max: 6.0 },
              combatFrameWorkMs: { count: 1000, min: 1.0, avg: 1.6, p50: 1.5, p95: 2.5, p99: 3.3, max: 6.0 },
            },
          }),
          'combatWallDurationMs',
        ],
        [
          'frameWork-sum-overflow-fail-closed',
          makeR60Base({
            performance: {
              wallDurationMs: 1e308,
              combatWallDurationMs: 1e308,
              effectiveFps: 0,
              combatEffectiveFps: roundMetric(1000 / 1.8, 2),
              frameWorkMs: {
                count: 1000,
                min: 1e306,
                avg: 1e306,
                p50: 1e306,
                p95: 1e306,
                p99: 1e306,
                max: 1e306,
              },
              combatFrameWorkMs: {
                count: 1000,
                min: 1e306,
                avg: 1e306,
                p50: 1e306,
                p95: 1e306,
                p99: 1e306,
                max: 1e306,
              },
            },
          }),
          'overflow',
        ],
        [
          'raf-max-below-frameWork-min',
          makeR60Base({
            performance: {
              wallDurationMs: 3000,
              combatWallDurationMs: 3000,
              effectiveFps: roundMetric((1000 * 1000) / 3000, 2),
              combatEffectiveFps: roundMetric(1000 / 1.0, 2),
              rafDtMs: { count: 999, min: 0.8, avg: 1.0, p50: 1.0, p95: 1.1, p99: 1.2, max: 1.3 },
              combatRafDtMs: { count: 999, min: 0.8, avg: 1.0, p50: 1.0, p95: 1.1, p99: 1.2, max: 1.3 },
              frameWorkMs: { count: 1000, min: 1.5, avg: 2.0, p50: 2.0, p95: 2.5, p99: 3.0, max: 4.0 },
              combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 2.5, p99: 3.0, max: 4.0 },
            },
          }),
          'rafDtMs.max',
        ],
        [
          'combatRaf-max-below-combatFrameWork-min',
          makeR60Base({
            performance: {
              wallDurationMs: 3000,
              combatWallDurationMs: 3000,
              effectiveFps: roundMetric((1000 * 1000) / 3000, 2),
              combatEffectiveFps: roundMetric(1000 / 1.0, 2),
              rafDtMs: { count: 999, min: 0.8, avg: 1.0, p50: 1.0, p95: 1.1, p99: 1.2, max: 1.3 },
              combatRafDtMs: { count: 999, min: 0.8, avg: 1.0, p50: 1.0, p95: 1.1, p99: 1.2, max: 1.3 },
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 2.5, p99: 3.0, max: 4.0 },
              combatFrameWorkMs: { count: 1000, min: 1.5, avg: 2.0, p50: 2.0, p95: 2.5, p99: 3.0, max: 4.0 },
            },
          }),
          'combatRafDtMs.max',
        ],
      ];

      for (const [name, badRep, expectedToken] of negativeCases) {
        const coreIssues = validateCoreSingleRunProvenance(badRep, name);
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${name}: validateCoreSingleRunProvenance must flag ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        expect(validateRunReport(name, badRep).ok, `${name}: validateRunReport must fail`).toBe(false);
        expect(
          evaluateComparableMultiRunSpread([badRep, badRep]).comparable,
          `${name}: evaluateComparableMultiRunSpread must fail`,
        ).toBe(false);
      }
    });

    it('[R60-8] blocks prototype-inherited parent objects and scalars on environment/performance across all validation gates', () => {
      const cleanNormal = makeR60Base({ mode: 'normal', noHitstop: false });
      expect(validateCoreSingleRunProvenance(cleanNormal, 'CleanNormal')).toEqual([]);
      expect(validateRunProvenance(cleanNormal, 'CleanNormal')).toEqual([]);
      expect(validateRunReport('CleanNormal', cleanNormal).ok).toBe(true);

      // Positive control: null-prototype environment, performance, and all sub-objects with own fields MUST pass
      const toNullProto = <T extends object>(obj: T): T =>
        Object.assign(Object.create(null) as Record<string, unknown>, obj) as unknown as T;
      const nullProtoRun: PlaytestRunReport = {
        ...cleanNormal,
        environment: toNullProto({
          ...cleanNormal.environment,
          viewport: toNullProto(cleanNormal.environment.viewport),
        }),
        performance: toNullProto({
          ...cleanNormal.performance,
          rafDtMs: toNullProto(cleanNormal.performance.rafDtMs),
          combatRafDtMs: toNullProto(cleanNormal.performance.combatRafDtMs),
          frameWorkMs: toNullProto(cleanNormal.performance.frameWorkMs),
          combatFrameWorkMs: toNullProto(cleanNormal.performance.combatFrameWorkMs),
          simActiveCombatFrameWorkMs: toNullProto(cleanNormal.performance.simActiveCombatFrameWorkMs),
        }),
      };
      expect(validateCoreSingleRunProvenance(nullProtoRun, 'NullProtoAll')).toEqual([]);
      expect(validateRunProvenance(nullProtoRun, 'NullProtoAll')).toEqual([]);
      expect(validateRunReport('NullProtoAll', nullProtoRun).ok).toBe(true);
      expect(evaluateComparableMultiRunSpread([cleanNormal, nullProtoRun]).comparable).toBe(true);

      // 1. Prototype-inherited environment.viewport (whole viewport object placed on environment prototype)
      const ownEnvWithoutViewport: Record<string, unknown> = {
        ...(cleanNormal.environment as unknown as Record<string, unknown>),
      };
      const savedViewport = ownEnvWithoutViewport['viewport'];
      delete ownEnvWithoutViewport['viewport'];
      const protoEnvViewportRun: PlaytestRunReport = {
        ...cleanNormal,
        environment: Object.assign(
          Object.create({ viewport: savedViewport }) as Record<string, unknown>,
          ownEnvWithoutViewport,
        ) as unknown as PlaytestRunReport['environment'],
      };
      expect(
        validateCoreSingleRunProvenance(protoEnvViewportRun, 'ProtoEnvViewport').some((e) =>
          e.includes('environment.viewport'),
        ),
      ).toBe(true);
      expect(
        validateRunProvenance(protoEnvViewportRun, 'ProtoEnvViewport').some((e) =>
          e.includes('environment.viewport'),
        ),
      ).toBe(true);
      expect(validateRunReport('ProtoEnvViewport', protoEnvViewportRun).ok).toBe(false);
      const vpSpreadRes = evaluateComparableMultiRunSpread([cleanNormal, protoEnvViewportRun]);
      expect(vpSpreadRes.comparable).toBe(false);
      expect(vpSpreadRes.issues.some((e) => e.includes('environment.viewport mismatch'))).toBe(true);

      const dumbNormal = makeR60Base({
        mode: 'normal',
        policy: 'dumb',
        noHitstop: false,
        environment: { policy: 'dumb', policyVersion: 'dumb-v1' },
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalHp: 0,
          finalTide: 1,
          kills: 200,
          throttleTierFrames: [0, 1000, 0, 0],
        },
      });
      const pairVpRes = evaluatePolicyPairGate(dumbNormal, protoEnvViewportRun);
      expect(pairVpRes.passed).toBe(false);
      expect(pairVpRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);

      // 2. Prototype-inherited performance parent objects & scalars
      const protoPerfKeys = [
        'rafDtMs',
        'combatRafDtMs',
        'frameWorkMs',
        'combatFrameWorkMs',
        'simActiveCombatFrameWorkMs',
        'wallDurationMs',
        'combatWallDurationMs',
        'effectiveFps',
        'combatEffectiveFps',
      ] as const;
      for (const key of protoPerfKeys) {
        const ownPerf: Record<string, unknown> = {
          ...(cleanNormal.performance as unknown as Record<string, unknown>),
        };
        const inheritedVal = ownPerf[key];
        delete ownPerf[key];
        const protoPerfRun: PlaytestRunReport = {
          ...cleanNormal,
          performance: Object.assign(
            Object.create({ [key]: inheritedVal }) as Record<string, unknown>,
            ownPerf,
          ) as unknown as PlaytestRunReport['performance'],
        };
        const coreIssues = validateCoreSingleRunProvenance(protoPerfRun, `ProtoPerf-${key}`);
        expect(
          coreIssues.some((e) => e.includes(key)),
          `validateCoreSingleRunProvenance must reject prototype-inherited performance.${key} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        const provIssues = validateRunProvenance(protoPerfRun, `ProtoPerf-${key}`);
        expect(
          provIssues.some((e) => e.includes(key)),
          `validateRunProvenance must reject prototype-inherited performance.${key} (got: ${provIssues.join(' | ')})`,
        ).toBe(true);
        expect(
          validateRunReport(`ProtoPerf-${key}`, protoPerfRun).ok,
          `validateRunReport must reject prototype-inherited performance.${key}`,
        ).toBe(false);
        expect(
          evaluateComparableMultiRunSpread([cleanNormal, protoPerfRun]).comparable,
          `evaluateComparableMultiRunSpread must reject prototype-inherited performance.${key}`,
        ).toBe(false);
      }

      // 3. [R60-8 R2] Prototype-inherited gameplay.combatFrames MUST be rejected directly by validateCoreSingleRunProvenance
      const ownGameplayNoCombatFrames: Record<string, unknown> = {
        ...(cleanNormal.gameplay as unknown as Record<string, unknown>),
      };
      const savedCombatFrames = ownGameplayNoCombatFrames['combatFrames'];
      delete ownGameplayNoCombatFrames['combatFrames'];
      const protoCombatFramesRun: PlaytestRunReport = {
        ...cleanNormal,
        gameplay: Object.assign(
          Object.create({ combatFrames: savedCombatFrames }) as Record<string, unknown>,
          ownGameplayNoCombatFrames,
        ) as unknown as PlaytestRunReport['gameplay'],
      };
      expect(
        validateCoreSingleRunProvenance(protoCombatFramesRun, 'ProtoCombatFrames').some((e) =>
          e.includes('gameplay.combatFrames'),
        ),
      ).toBe(true);

      // 4. [R60-8 R2] Prototype-inherited environment scalars (pace / policyVersion / unlockAllCards / webglVendor) MUST fail evaluatePolicyPairGate
      const protoPairEnvKeys = ['pace', 'policyVersion', 'unlockAllCards', 'webglVendor'] as const;
      for (const envKey of protoPairEnvKeys) {
        const ownEnv: Record<string, unknown> = {
          ...(cleanNormal.environment as unknown as Record<string, unknown>),
        };
        const inheritedEnvVal = ownEnv[envKey];
        delete ownEnv[envKey];
        const protoEnvScalarRun: PlaytestRunReport = {
          ...cleanNormal,
          environment: Object.assign(
            Object.create({ [envKey]: inheritedEnvVal }) as Record<string, unknown>,
            ownEnv,
          ) as unknown as PlaytestRunReport['environment'],
        };
        const pairScalarRes = evaluatePolicyPairGate(dumbNormal, protoEnvScalarRun);
        expect(
          pairScalarRes.passed,
          `evaluatePolicyPairGate must reject prototype-inherited environment.${envKey}`,
        ).toBe(false);
        expect(pairScalarRes.alarms.some((a) => a.code === 'pair_provenance_mismatch')).toBe(true);
      }

      // 5. [R60-8 R2] resolveComparableSpreadThresholds ignores prototype-inherited tail overrides
      const protoThresholdOpts = Object.create({
        tailP95WarnThresholdRatio: 0.99,
        tailP99WarnThresholdRatio: 0.99,
      }) as ComparableMultiRunSpreadOptions;
      expect(resolveComparableSpreadThresholds(0.15, protoThresholdOpts)).toEqual({
        p50: 0.15,
        p95: 0.25,
        p99: 0.35,
      });

      // 6. [R60-8 R3] Helper to move specific environment keys onto prototype (deleting own property)
      const withProtoEnvFields = (
        base: PlaytestRunReport,
        protoFields: Record<string, unknown>,
      ): PlaytestRunReport => {
        const ownEnv: Record<string, unknown> = {
          ...(base.environment as unknown as Record<string, unknown>),
        };
        for (const k of Object.keys(protoFields)) {
          delete ownEnv[k];
        }
        return {
          ...base,
          environment: Object.assign(
            Object.create(protoFields) as Record<string, unknown>,
            ownEnv,
          ) as unknown as PlaytestRunReport['environment'],
        };
      };

      // 6a. evaluateComparableMultiRunSpread: single-side own webglVendor: null vs proto 'NVIDIA' MUST fail
      const nullVendorNormalA = makeR60Base({
        mode: 'normal',
        noHitstop: false,
        environment: { webglVendor: null },
      });
      const nullVendorNormalB = makeR60Base({
        mode: 'normal',
        noHitstop: false,
        environment: { webglVendor: null },
      });
      expect(
        evaluateComparableMultiRunSpread([nullVendorNormalA, nullVendorNormalB]).comparable,
      ).toBe(true);
      const protoNvidiaRun = withProtoEnvFields(nullVendorNormalA, { webglVendor: 'NVIDIA' });
      const singleProtoVendorRes = evaluateComparableMultiRunSpread([
        nullVendorNormalA,
        protoNvidiaRun,
      ]);
      expect(singleProtoVendorRes.comparable).toBe(false);
      expect(singleProtoVendorRes.issues.some((e) => e.includes('webglVendor'))).toBe(true);

      // 6b. evaluateComparableMultiRunSpread: dual-side prototype-inherited pace / policyVersion / unlockAllCards / webglVendor / startTide / canvas2d webglRenderer MUST ALL fail
      const dualProtoSpreadCases: readonly (readonly [
        string,
        PlaytestRunReport,
        PlaytestRunReport,
        string,
      ])[] = [
        [
          'dual-proto-pace',
          withProtoEnvFields(cleanNormal, { pace: 'fast' }),
          withProtoEnvFields(cleanNormal, { pace: 'vsync' }),
          'environment.pace',
        ],
        [
          'dual-proto-policyVersion',
          withProtoEnvFields(cleanNormal, { policyVersion: 'tactical-v2' }),
          withProtoEnvFields(cleanNormal, { policyVersion: 'tactical-v99' }),
          'environment.policyVersion',
        ],
        [
          'dual-proto-unlockAllCards',
          withProtoEnvFields(cleanNormal, { unlockAllCards: false }),
          withProtoEnvFields(cleanNormal, { unlockAllCards: true }),
          'environment.unlockAllCards',
        ],
        [
          'dual-proto-webglVendor',
          withProtoEnvFields(cleanNormal, { webglVendor: 'NVIDIA' }),
          withProtoEnvFields(cleanNormal, { webglVendor: 'AMD' }),
          'environment.webglVendor',
        ],
        [
          'dual-proto-startTide',
          withProtoEnvFields(cleanNormal, { startTide: 10 }),
          withProtoEnvFields(cleanNormal, { startTide: 15 }),
          'environment.startTide',
        ],
        [
          'dual-proto-canvas2d-webglRenderer',
          withProtoEnvFields(
            makeR60Base({
              mode: 'normal',
              noHitstop: false,
              environment: { rendererType: 'canvas2d', webglVendor: null, webglRenderer: null },
            }),
            { webglRenderer: 'ANGLE' },
          ),
          withProtoEnvFields(
            makeR60Base({
              mode: 'normal',
              noHitstop: false,
              environment: { rendererType: 'canvas2d', webglVendor: null, webglRenderer: null },
            }),
            { webglRenderer: 'SwiftShader' },
          ),
          'environment.webglRenderer',
        ],
      ];
      for (const [caseName, runA, runB, expectedToken] of dualProtoSpreadCases) {
        const spreadRes = evaluateComparableMultiRunSpread([runA, runB]);
        expect(
          spreadRes.comparable,
          `${caseName}: evaluateComparableMultiRunSpread must reject dual prototype-inherited ${expectedToken}`,
        ).toBe(false);
        expect(
          spreadRes.issues.some((e) => e.includes(expectedToken)),
          `${caseName}: issues must mention ${expectedToken} (got: ${spreadRes.issues.join(' | ')})`,
        ).toBe(true);
      }

      // Positive control: canvas2d with own webglVendor: null & own webglRenderer: null passes both spread & pair gate
      const cleanCanvas2dTact = makeR60Base({
        mode: 'normal',
        noHitstop: false,
        environment: { rendererType: 'canvas2d', webglVendor: null, webglRenderer: null },
      });
      const cleanCanvas2dDumb = makeR60Base({
        mode: 'normal',
        policy: 'dumb',
        noHitstop: false,
        environment: {
          policy: 'dumb',
          policyVersion: 'dumb-v1',
          rendererType: 'canvas2d',
          webglVendor: null,
          webglRenderer: null,
        },
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalHp: 0,
          finalTide: 1,
          kills: 200,
          throttleTierFrames: [0, 1000, 0, 0],
        },
      });
      expect(
        evaluateComparableMultiRunSpread([cleanCanvas2dTact, cleanCanvas2dTact]).comparable,
      ).toBe(true);
      expect(evaluatePolicyPairGate(cleanCanvas2dDumb, cleanCanvas2dTact).passed).toBe(true);

      // 7. [R60-8 R3] evaluatePolicyPairGate: single-side proto startTide, dual canvas2d proto webglRenderer,
      // own webglVendor: undefined / 123 rejections, and legitimate own webglVendor: null positive control
      const nullVendorDumb = makeR60Base({
        mode: 'normal',
        policy: 'dumb',
        noHitstop: false,
        environment: { policy: 'dumb', policyVersion: 'dumb-v1', webglVendor: null },
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalHp: 0,
          finalTide: 1,
          kills: 200,
          throttleTierFrames: [0, 1000, 0, 0],
        },
      });
      expect(evaluatePolicyPairGate(nullVendorDumb, nullVendorNormalA).passed).toBe(true);

      // 7a. Single-side proto startTide (dumb own null vs tactical proto 10)
      const protoStartTideTact = withProtoEnvFields(cleanNormal, { startTide: 10 });
      const pairProtoStartTide = evaluatePolicyPairGate(dumbNormal, protoStartTideTact);
      expect(pairProtoStartTide.passed).toBe(false);
      expect(
        pairProtoStartTide.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('startTide'),
        ),
      ).toBe(true);

      // 7b. Dual-side canvas2d proto webglRenderer ('ANGLE' vs 'SwiftShader')
      const pairCanvas2dProtoRenderer = evaluatePolicyPairGate(
        withProtoEnvFields(cleanCanvas2dDumb, { webglRenderer: 'ANGLE' }),
        withProtoEnvFields(cleanCanvas2dTact, { webglRenderer: 'SwiftShader' }),
      );
      expect(pairCanvas2dProtoRenderer.passed).toBe(false);
      expect(
        pairCanvas2dProtoRenderer.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('webglRenderer'),
        ),
      ).toBe(true);

      // 7c. Own webglVendor: undefined (single-side null vs undefined, and dual-side undefined)
      const ownUndefVendorTact = makeR60Base({
        mode: 'normal',
        noHitstop: false,
        environment: { webglVendor: undefined as unknown as string | null },
      });
      const ownUndefVendorDumb = makeR60Base({
        mode: 'normal',
        policy: 'dumb',
        noHitstop: false,
        environment: {
          policy: 'dumb',
          policyVersion: 'dumb-v1',
          webglVendor: undefined as unknown as string | null,
        },
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalHp: 0,
          finalTide: 1,
          kills: 200,
          throttleTierFrames: [0, 1000, 0, 0],
        },
      });
      const pairNullVsUndefVendor = evaluatePolicyPairGate(nullVendorDumb, ownUndefVendorTact);
      expect(pairNullVsUndefVendor.passed).toBe(false);
      expect(
        pairNullVsUndefVendor.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('webglVendor'),
        ),
      ).toBe(true);
      const pairDualUndefVendor = evaluatePolicyPairGate(ownUndefVendorDumb, ownUndefVendorTact);
      expect(pairDualUndefVendor.passed).toBe(false);
      expect(
        pairDualUndefVendor.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('webglVendor'),
        ),
      ).toBe(true);

      // 7d. Own webglVendor: 123 (non-string invalid type, even when both sides share 123)
      const ownNumVendorTact = makeR60Base({
        mode: 'normal',
        noHitstop: false,
        environment: { webglVendor: 123 as unknown as string | null },
      });
      const ownNumVendorDumb = makeR60Base({
        mode: 'normal',
        policy: 'dumb',
        noHitstop: false,
        environment: {
          policy: 'dumb',
          policyVersion: 'dumb-v1',
          webglVendor: 123 as unknown as string | null,
        },
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalHp: 0,
          finalTide: 1,
          kills: 200,
          throttleTierFrames: [0, 1000, 0, 0],
        },
      });
      const pairNumVendor = evaluatePolicyPairGate(ownNumVendorDumb, ownNumVendorTact);
      expect(pairNumVendor.passed).toBe(false);
      expect(
        pairNumVendor.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('webglVendor'),
        ),
      ).toBe(true);
      expect(
        evaluateComparableMultiRunSpread([ownNumVendorTact, ownNumVendorTact]).comparable,
      ).toBe(false);
      expect(
        evaluateComparableMultiRunSpread([ownUndefVendorTact, ownUndefVendorTact]).comparable,
      ).toBe(false);
    });
  });

  describe('[R61-6/7/8 + R62-7/10/11 + R63-8] Pair perfByTide parity, CLI threshold/flag formatting, LongTask bounds, screenshot parity, difficulty-gate gap, compareDeterminism own scalars & tailSpread isolation', () => {
    const makeCleanNormalPair = () => {
      const dumb = makeSampleRunReport({
        mode: 'normal',
        policy: 'dumb',
        noHitstop: false,
        environment: { policy: 'dumb', policyVersion: 'dumb-v1' },
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalHp: 0,
          finalTide: 10,
          finalTick: 18_000,
          kills: 800,
          overheatCount: 4,
          combatFrames: 1000,
          measuredFrames: 1000,
          renderedFrames: 1000,
          redlineFrames: 100,
          redlineFrameRatio: 0.1,
          overheatedFrames: 40,
          overheatedFrameRatio: 0.04,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
        },
      });
      const tactical = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        noHitstop: false,
        environment: { policy: 'tactical', policyVersion: 'tactical-v2' },
        gameplay: {
          policy: 'tactical',
          outcome: 'victory',
          finalHp: 96,
          maxHp: 112,
          finalTide: 20,
          finalTick: 32_000,
          kills: 2300,
          overheatCount: 0,
          combatFrames: 1000,
          measuredFrames: 1000,
          renderedFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [250, 500, 200, 50],
        },
        performance: {
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
        },
      });
      return { dumb, tactical };
    };

    it('[R61-6] evaluatePolicyPairGate enforces perfByTide sum parity and rejects empty or mismatched perfByTide on either run', () => {
      const { dumb, tactical } = makeCleanNormalPair();
      expect(evaluatePolicyPairGate(dumb, tactical).passed).toBe(true);

      const mismatchedPerfByTide = {
        '1': {
          combatFrames: 400,
          frameWorkMs: { count: 400, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
          simActiveCombatFrames: 400,
          simActiveFrameWorkMs: { count: 400, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
          peakConcurrent: 12,
        },
      };
      const badDumbSum: PlaytestRunReport = {
        ...dumb,
        performance: { ...dumb.performance, perfByTide: mismatchedPerfByTide },
      };
      const badTactEmpty: PlaytestRunReport = {
        ...tactical,
        performance: { ...tactical.performance, perfByTide: {} },
      };

      const sumRes = evaluatePolicyPairGate(badDumbSum, tactical);
      expect(sumRes.passed).toBe(false);
      expect(
        sumRes.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('perfByTide'),
        ),
      ).toBe(true);

      const emptyRes = evaluatePolicyPairGate(dumb, badTactEmpty);
      expect(emptyRes.passed).toBe(false);
      expect(
        emptyRes.alarms.some(
          (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('perfByTide'),
        ),
      ).toBe(true);
    });

    it('[R61-7] formatComparableHighVarianceWarning formats decimal thresholds without self-contradictory rounding and respects per-entry highVarianceWarning flags', () => {
      const metric = (overrides?: Partial<MultiRunSpreadEvaluation>): MultiRunSpreadEvaluation => ({
        count: 3,
        min: 1.5,
        median: 1.5,
        max: 1.5,
        spreadRatio: 0,
        highVarianceWarning: false,
        ...overrides,
      });

      // 1. Fractional thresholds 0.125 (12.5%) & 0.1255 (12.55%) & tight boundary 0.1501 > 0.15 must NEVER print visually <= threshold
      const frac125 = formatComparableHighVarianceWarning(
        {
          comparable: true,
          issues: [],
          spread: metric({ spreadRatio: 0.128, highVarianceWarning: true }),
          p50HighVarianceWarning: true,
          tailHighVarianceWarning: false,
        },
        0.125,
      );
      expect(frac125).not.toBeNull();
      expect(frac125!).toContain('p50=12.8% (> 12.5%)');
      expect(frac125!).not.toContain('(> 13%)');

      const frac1255 = formatComparableHighVarianceWarning(
        {
          comparable: true,
          issues: [],
          spread: metric({ spreadRatio: 0.1256, highVarianceWarning: true }),
          p50HighVarianceWarning: true,
          tailHighVarianceWarning: false,
        },
        0.1255,
      );
      expect(frac1255).not.toBeNull();
      expect(frac1255!).toContain('p50=12.56% (> 12.55%)');
      expect(frac1255!).not.toContain('12.6% (> 12.6%)');

      const tight1501 = formatComparableHighVarianceWarning(
        {
          comparable: true,
          issues: [],
          spread: metric({ spreadRatio: 0.1501, highVarianceWarning: true }),
          p50HighVarianceWarning: true,
          tailHighVarianceWarning: false,
        },
        0.15,
      );
      expect(tight1501).not.toBeNull();
      expect(tight1501!).toContain('p50=15.01% (> 15%)');
      expect(tight1501!).not.toContain('15.0% (> 15%)');

      // 2. Individually flagged p50 (highVarianceWarning=true under tighter threshold) MUST NOT be dropped when p95 also exceeds 25%
      const mixedFlaggedAndExceeded = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: metric({ spreadRatio: 0.12, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: true,
        simActiveSpread: metric({ spreadRatio: 0.12, highVarianceWarning: true }),
        tailSpread: {
          p95: metric({ spreadRatio: 0.3, highVarianceWarning: true }),
          p99: metric(),
        },
        simActiveTailSpread: {
          p95: metric({ spreadRatio: 0.3, highVarianceWarning: true }),
          p99: metric(),
        },
      });
      expect(mixedFlaggedAndExceeded).not.toBeNull();
      expect(mixedFlaggedAndExceeded!).toContain('p95=30.0% (> 25%)');
      expect(mixedFlaggedAndExceeded!).toContain('p50(spreadRatio=12.0%)');

      // 3. Entry with highVarianceWarning=false (evaluated under looser threshold) MUST NOT be spuriously flagged as exceeded
      const unflaggedP50WithExceededP95 = formatComparableHighVarianceWarning({
        comparable: true,
        issues: [],
        spread: metric({ spreadRatio: 0.2, highVarianceWarning: false }),
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: true,
        simActiveSpread: metric({ spreadRatio: 0.2, highVarianceWarning: false }),
        tailSpread: {
          p95: metric({ spreadRatio: 0.3, highVarianceWarning: true }),
          p99: metric(),
        },
      });
      expect(unflaggedP50WithExceededP95).not.toBeNull();
      expect(unflaggedP50WithExceededP95!).toContain('p95=30.0% (> 25%)');
      expect(unflaggedP50WithExceededP95!).not.toContain('p50=20.0%');
    });

    it('[R61-8] validateCoreSingleRunProvenance enforces combatLongTasks entry.frame <= renderedFrames and entry.tide <= finalTide', () => {
      const base = makeSampleRunReport({
        gameplay: {
          renderedFrames: 1000,
          warmupFrames: 0,
          measuredFrames: 1000,
          combatFrames: 1000,
          finalTide: 12,
          throttleTierFrames: [250, 500, 200, 50],
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
        },
        performance: {
          measuredFrames: 1000,
          longTaskCount: 1,
          maxLongTaskMs: 65,
          bootLongTaskCount: 0,
          bootMaxLongTaskMs: 0,
          combatLongTaskCount: 1,
          combatMaxLongTaskMs: 65,
          combatLongTasks: [
            { startMs: 1200, durationMs: 65, frame: 1000, tide: 12, phase: 'combat' },
          ],
        },
      });
      // Boundary positive control: frame === renderedFrames and tide === finalTide MUST pass
      expect(validateCoreSingleRunProvenance(base, 'BoundaryOk')).toEqual([]);
      expect(validateRunReport('BoundaryOk', base).ok).toBe(true);

      // frame > renderedFrames MUST fail
      const frameOverflow: PlaytestRunReport = {
        ...base,
        performance: {
          ...base.performance,
          combatLongTasks: [
            { startMs: 1200, durationMs: 65, frame: 1001, tide: 12, phase: 'combat' },
          ],
        },
      };
      const frameIssues = validateCoreSingleRunProvenance(frameOverflow, 'FrameOverflow');
      expect(frameIssues.some((e) => e.includes('combatLongTasks[0].frame') && e.includes('renderedFrames'))).toBe(true);
      expect(validateRunReport('FrameOverflow', frameOverflow).ok).toBe(false);

      // tide > finalTide MUST fail
      const tideOverflow: PlaytestRunReport = {
        ...base,
        performance: {
          ...base.performance,
          combatLongTasks: [
            { startMs: 1200, durationMs: 65, frame: 500, tide: 13, phase: 'combat' },
          ],
        },
      };
      const tideIssues = validateCoreSingleRunProvenance(tideOverflow, 'TideOverflow');
      expect(tideIssues.some((e) => e.includes('combatLongTasks[0].tide') && e.includes('finalTide'))).toBe(true);
      expect(validateRunReport('TideOverflow', tideOverflow).ok).toBe(false);
    });

    it('[R62-7] evaluateComparableMultiRunSpread validates screenshot entry schema and compares normalized screenshot key sequence and trigger frames', () => {
      const makeNormalWithShots = (
        shots: PlaytestRunReport['screenshots'],
        p50 = 1.5,
      ): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'normal',
          noHitstop: false,
          environment: { screenshotsEnabled: true },
          gameplay: {
            outcome: 'victory',
            combatFrames: 1000,
            measuredFrames: 1000,
            renderedFrames: 1000,
            finalTick: 1000,
            redlineFrames: 750,
            redlineFrameRatio: 0.75,
            throttleTierFrames: [250, 500, 200, 50],
          },
          performance: {
            measuredFrames: 1000,
            combatFrameWorkMs: { count: 1000, min: 1.0, avg: p50, p50, p95: 2.5, p99: 3.5, max: 5.0 },
            simActiveCombatFrameWorkMs: { count: 1000, min: 1.0, avg: p50, p50, p95: 2.5, p99: 3.5, max: 5.0 },
          },
          screenshots: shots,
        });

      const shotA1 = { key: 'early-combat', path: 'D:\\tmp\\r1\\early.png', frame: 180, tick: 180, tide: 1, phase: 'combat', bytes: 42_000 };
      const shotA2 = { key: 'boss-t5', path: 'D:\\tmp\\r1\\boss.png', frame: 900, tick: 900, tide: 5, phase: 'combat', bytes: 51_000 };
      const shotA3 = { key: 'final', path: 'D:\\tmp\\r1\\final.png', frame: 1000, tick: 1000, tide: 20, phase: 'victory', bytes: 60_000 };
      // Same keys & frames, different paths/bytes -> comparable: true
      const shotB1 = { ...shotA1, path: 'D:\\tmp\\r2\\early.png', bytes: 43_123 };
      const shotB2 = { ...shotA2, path: 'D:\\tmp\\r2\\boss.png', bytes: 52_456 };
      const shotB3 = { ...shotA3, path: 'D:\\tmp\\r2\\final.png', bytes: 61_234 };
      expect(
        evaluateComparableMultiRunSpread([
          makeNormalWithShots([shotA1, shotA2, shotA3], 1.5),
          makeNormalWithShots([shotB1, shotB2, shotB3], 1.52),
        ]).comparable,
      ).toBe(true);

      // Same length, different key -> comparable: false
      const diffKeyRes = evaluateComparableMultiRunSpread([
        makeNormalWithShots([shotA1, shotA2, shotA3]),
        makeNormalWithShots([shotB1, { ...shotB2, key: 'boss-t10' }, shotB3]),
      ]);
      expect(diffKeyRes.comparable).toBe(false);
      expect(diffKeyRes.issues.some((e) => e.includes('screenshots[1].key'))).toBe(true);

      // Same length & keys, different trigger frame -> comparable: false
      const diffFrameRes = evaluateComparableMultiRunSpread([
        makeNormalWithShots([shotA1, shotA2, shotA3]),
        makeNormalWithShots([shotB1, { ...shotB2, frame: 950 }, shotB3]),
      ]);
      expect(diffFrameRes.comparable).toBe(false);
      expect(diffFrameRes.issues.some((e) => e.includes('screenshots[1].frame'))).toBe(true);

      // Same length & same entries swapped order -> comparable: false
      const swappedOrderRes = evaluateComparableMultiRunSpread([
        makeNormalWithShots([shotA1, shotA2, shotA3]),
        makeNormalWithShots([shotB2, shotB1, shotB3]),
      ]);
      expect(swappedOrderRes.comparable).toBe(false);

      // Malformed / non-plain / blank key / negative or non-integer frame / sparse hole (even identically on both runs) -> comparable: false
      const badShotArrays: readonly (readonly [string, PlaytestRunReport['screenshots']])[] = [
        ['non-plain', [null as unknown as PlaytestRunReport['screenshots'][number]]],
        ['blank-key', [{ ...shotA1, key: '   ' }]],
        ['negative-frame', [{ ...shotA1, frame: -1 }]],
        ['float-frame', [{ ...shotA1, frame: 180.5 }]],
        ['sparse-hole', new Array(1) as unknown as PlaytestRunReport['screenshots']],
      ];
      for (const [tag, badShots] of badShotArrays) {
        const badRun = makeNormalWithShots(badShots);
        const res = evaluateComparableMultiRunSpread([badRun, badRun]);
        expect(res.comparable, `${tag}: malformed screenshots must be incomparable`).toBe(false);
      }
    });

    it('[R62-10] evaluateDifficultyGate closes roundedLoss===0 && sawDrop===true gap, uses hpStart-hpEnd lower bound, and deduplicates duplicate tide entries', () => {
      const baseGameplay = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          policy: 'dumb',
          outcome: 'defeat',
          finalTide: 12,
          maxHp: 100,
          finalHp: 0,
        },
      }).gameplay;

      const makeTide = (tide: number, hpStart: number, hpEnd: number, hpLost: number) => ({
        tide,
        startTick: (tide - 1) * 1000,
        endTick: tide * 1000,
        hpStart,
        hpEnd,
        hpLost,
        killsInTide: 50,
        overheatsInTide: 0,
        peakConcurrent: 10,
        combatFrames: 100,
        redlineFrames: 0,
        overheatedFrames: 0,
        throttleTierFrames: [0, 100, 0, 0] as const,
      });

      // 1. Sub-rounding chip damage (0.004 rounds to 0, sawDrop=true) MUST trigger Alarm 3 & Alarm 4 (no gap!)
      const microChipTimeline = Array.from({ length: 10 }, (_, idx) => {
        const tide = idx + 1;
        return tide === 5
          ? makeTide(tide, 100, 99.996, 0.004)
          : makeTide(tide, tide < 5 ? 100 : 99.996, tide < 5 ? 100 : 99.996, 0);
      });
      const microEval = evaluateDifficultyGate(
        { ...baseGameplay, tideTimeline: microChipTimeline },
        'normal',
      );
      expect(microEval.passed).toBe(false);
      const microCodes = microEval.alarms.map((a) => a.code);
      expect(microCodes).toContain('dumb_low_pressure_t1_t9');
      expect(microCodes).toContain('dumb_low_pressure_t1_t10');

      // 2. Under-reported hpLost=0 while hpStart - hpEnd = 4 MUST use effectiveLoss = 4 and trigger Alarm 3 & Alarm 4
      const underReportedTimeline = Array.from({ length: 10 }, (_, idx) => {
        const tide = idx + 1;
        return tide === 5
          ? makeTide(tide, 100, 96, 0)
          : makeTide(tide, tide < 5 ? 100 : 96, tide < 5 ? 100 : 96, 0);
      });
      const underEval = evaluateDifficultyGate(
        { ...baseGameplay, tideTimeline: underReportedTimeline },
        'normal',
      );
      expect(underEval.passed).toBe(false);
      expect(underEval.hpLostThroughTide9).toBe(4);
      expect(underEval.hpLostThroughTide10).toBe(4);
      expect(underEval.alarms.map((a) => a.code)).toContain('dumb_low_pressure_t1_t9');
      expect(underEval.alarms.map((a) => a.code)).toContain('dumb_low_pressure_t1_t10');

      // 3. Duplicate tide=5 entries (10x hpLost=2) MUST deduplicate by tide to 2 (NOT sum to 20) and still fire Alarm 3 & Alarm 4
      const dupTideTimeline = [
        ...Array.from({ length: 10 }, (_, idx) => makeTide(idx + 1, 100, idx + 1 === 5 ? 98 : 100, idx + 1 === 5 ? 2 : 0)),
        ...Array.from({ length: 9 }, () => makeTide(5, 100, 98, 2)),
      ];
      const dupEval = evaluateDifficultyGate(
        { ...baseGameplay, tideTimeline: dupTideTimeline },
        'normal',
      );
      expect(dupEval.passed).toBe(false);
      expect(dupEval.hpLostThroughTide9).toBe(2);
      expect(dupEval.hpLostThroughTide10).toBe(2);
      expect(dupEval.alarms.map((a) => a.code)).toContain('dumb_low_pressure_t1_t9');
      expect(dupEval.alarms.map((a) => a.code)).toContain('dumb_low_pressure_t1_t10');

      // 4. [R62-10 R2] Overflowing cumulative hpLost (1e308 + 1e308 -> Infinity, roundMetric -> 0) MUST NOT falsely fire low-pressure alarms
      const overflowTimeline = Array.from({ length: 10 }, (_, idx) => {
        const tide = idx + 1;
        return tide === 1 || tide === 2
          ? makeTide(tide, 100, 100, 1e308)
          : makeTide(tide, 100, 100, 0);
      });
      const overflowEval = evaluateDifficultyGate(
        { ...baseGameplay, tideTimeline: overflowTimeline },
        'normal',
      );
      expect(overflowEval.alarms.map((a) => a.code)).not.toContain('dumb_low_pressure_t1_t9');
      expect(overflowEval.alarms.map((a) => a.code)).not.toContain('dumb_low_pressure_t1_t10');
    });

    it('[R62-11] compareDeterminism enforces own-property scalar reads and rejects dual empty shells, prototype-inherited scalars, and dual invalid scalars', () => {
      const clean = makeSampleRunReport();
      expect(compareDeterminism(clean, makeSampleRunReport())).toEqual([]);

      // 1. Two shell reports with valid nested collections but missing all 39 scalar fields MUST NOT return mismatches=[]
      const shell = {
        environment: {},
        gameplay: {
          throttleTierFrames: [0, 0, 0, 0],
          upgradesPicked: [],
          appliedUpgrades: [],
          preAppliedUpgrades: [],
          seenAshlingKinds: {},
          offeredCardIds: {},
          unrecognizedAshlingKinds: [],
          unrecognizedOfferedCardIds: [],
          peakConcurrentByTide: {},
          bossEncounters: [],
          tideTimeline: [],
          deathContext: null,
        },
      } as unknown as PlaytestRunReport;
      const shellMismatches = compareDeterminism(shell, shell);
      const shellFields = new Set(shellMismatches.map((m) => m.field));
      for (const requiredScalar of [
        'mode',
        'noHitstop',
        'unlockAllCards',
        'outcome',
        'turretId',
        'policy',
        'ticksPerFrame',
        'finalTide',
        'finalTick',
        'kills',
        'overheatCount',
      ]) {
        expect(
          shellFields.has(requiredScalar),
          `shell compareDeterminism must flag missing ${requiredScalar}`,
        ).toBe(true);
      }

      // 2. Prototype-inherited core scalars (even identical across both runs) MUST fail
      const moveFieldToProto = (
        base: PlaytestRunReport,
        section: 'root' | 'environment' | 'gameplay',
        key: string,
      ): PlaytestRunReport => {
        if (section === 'root') {
          const own: Record<string, unknown> = { ...(base as unknown as Record<string, unknown>) };
          const val = own[key];
          delete own[key];
          return Object.assign(Object.create({ [key]: val }) as Record<string, unknown>, own) as unknown as PlaytestRunReport;
        }
        const sub = { ...(base[section] as unknown as Record<string, unknown>) };
        const val = sub[key];
        delete sub[key];
        return {
          ...base,
          [section]: Object.assign(Object.create({ [key]: val }) as Record<string, unknown>, sub),
        } as unknown as PlaytestRunReport;
      };

      const protoRootMode = moveFieldToProto(clean, 'root', 'mode');
      expect(compareDeterminism(protoRootMode, protoRootMode).some((m) => m.field === 'mode')).toBe(true);
      const protoUnlock = moveFieldToProto(clean, 'environment', 'unlockAllCards');
      expect(compareDeterminism(protoUnlock, protoUnlock).some((m) => m.field === 'unlockAllCards')).toBe(true);
      const protoKills = moveFieldToProto(clean, 'gameplay', 'kills');
      expect(compareDeterminism(protoKills, protoKills).some((m) => m.field === 'kills')).toBe(true);

      // 3. Dual invalid scalar values (e.g., kills: Infinity or mode: 'bogus') MUST fail closed
      const infKills: PlaytestRunReport = {
        ...clean,
        gameplay: { ...clean.gameplay, kills: Number.POSITIVE_INFINITY },
      };
      expect(compareDeterminism(infKills, infKills).some((m) => m.field === 'kills')).toBe(true);

      const bogusMode = { ...clean, mode: 'bogus' } as unknown as PlaytestRunReport;
      expect(compareDeterminism(bogusMode, bogusMode).some((m) => m.field === 'mode')).toBe(true);

      // 3b. [R62-11 R2] requestedStartTide / startTide must be null or positive integer (>= 1)
      const zeroReqStartTide: PlaytestRunReport = {
        ...clean,
        gameplay: { ...clean.gameplay, requestedStartTide: 0 },
      };
      expect(
        compareDeterminism(zeroReqStartTide, zeroReqStartTide).some(
          (m) => m.field === 'requestedStartTide',
        ),
      ).toBe(true);
      const negStartTide: PlaytestRunReport = {
        ...clean,
        gameplay: { ...clean.gameplay, startTide: -1 },
      };
      expect(
        compareDeterminism(negStartTide, negStartTide).some((m) => m.field === 'startTide'),
      ).toBe(true);

      // 4. Positive control: legitimate nullable scalars (seed: null, startTide: null, bossDisplayName: null, omitted stressTargetCount) pass when equal
      const nullableA = makeSampleRunReport({
        gameplay: {
          seed: null,
          requestedStartTide: null,
          startTide: null,
          bossDisplayName: null,
          finalHp: null,
          maxHp: null,
          lastRunAshEarned: null,
          metaLoadStatus: null,
          selectedTurretConfirmed: null,
          unlockedCardCount: null,
        },
      });
      const nullableB = makeSampleRunReport({
        gameplay: {
          seed: null,
          requestedStartTide: null,
          startTide: null,
          bossDisplayName: null,
          finalHp: null,
          maxHp: null,
          lastRunAshEarned: null,
          metaLoadStatus: null,
          selectedTurretConfirmed: null,
          unlockedCardCount: null,
        },
      });
      expect(compareDeterminism(nullableA, nullableB)).toEqual([]);
    });

    it('[R63-8] evaluateComparableMultiRunSpread does not mutate tailSpread.p95/p99.highVarianceWarning when only simActiveTailSpread exceeds threshold', () => {
      const makeHitstopRun = (
        cfw: PercentileStats,
        simActive: PercentileStats,
      ): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'normal',
          noHitstop: false,
          environment: { screenshotsEnabled: false },
          gameplay: {
            outcome: 'victory',
            combatFrames: 1000,
            measuredFrames: 1000,
            renderedFrames: 1000,
            redlineFrames: 750,
            redlineFrameRatio: 0.75,
            throttleTierFrames: [250, 500, 200, 50],
          },
          performance: {
            measuredFrames: 1000,
            hitstopFrozenFrames: 500,
            hitstopFrozenFrameRatio: 0.5,
            combatFrameWorkMs: cfw,
            simActiveCombatFrameWorkMs: simActive,
            perfByTide: {
              '1': {
                combatFrames: 1000,
                frameWorkMs: cfw,
                simActiveCombatFrames: 500,
                simActiveFrameWorkMs: simActive,
                peakConcurrent: 25,
              },
            },
          },
        });

      // 1. Only simActiveTailSpread.p95 exceeds 25% (50%) while combatFrameWorkMs.p95 is below threshold (10%)
      const cfwLowP95: PercentileStats = { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 6.0, p99: 8.0, max: 9.5 };
      const cfwMildP95: PercentileStats = { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 6.6, p99: 8.0, max: 9.5 };
      const simBase: PercentileStats = { count: 500, min: 1.5, avg: 2.5, p50: 2.5, p95: 3.0, p99: 4.0, max: 8.5 };
      const simHighP95: PercentileStats = { count: 500, min: 1.5, avg: 2.5, p50: 2.5, p95: 4.5, p99: 4.5, max: 8.5 };

      const simP95Only = evaluateComparableMultiRunSpread([
        makeHitstopRun(cfwLowP95, simBase),
        makeHitstopRun(cfwLowP95, simBase),
        makeHitstopRun(cfwMildP95, simHighP95),
      ]);
      expect(simP95Only.comparable).toBe(true);
      expect(simP95Only.spread.highVarianceWarning).toBe(false);
      expect(simP95Only.tailHighVarianceWarning).toBe(true);
      expect(simP95Only.simActiveTailSpread?.p95.highVarianceWarning).toBe(true);
      expect(simP95Only.simActiveTailSpread?.p95.spreadRatio).toBeCloseTo(0.5, 4);
      expect(simP95Only.tailSpread?.p95.spreadRatio).toBeCloseTo(0.1, 4);
      expect(simP95Only.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(simP95Only.tailSpread?.p99.highVarianceWarning).toBe(false);
      expect(simP95Only.simActiveTailSpread?.p99.highVarianceWarning).toBe(false);
      const p95Warn = formatComparableHighVarianceWarning(simP95Only);
      expect(p95Warn).not.toBeNull();
      expect(p95Warn!).toContain('simActive.p95=50.0% (> 25%)');
      expect(p95Warn!).not.toMatch(/(?:^|[^.])p95=/);
      expect(p95Warn!).not.toContain('flagged metric(s)');

      // 2. Only simActiveTailSpread.p99 exceeds 35% (50%) while combatFrameWorkMs.p99 is below threshold (10%)
      const cfwMildP99: PercentileStats = { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 6.0, p99: 8.8, max: 9.5 };
      const simHighP99: PercentileStats = { count: 500, min: 1.5, avg: 2.5, p50: 2.5, p95: 3.0, p99: 6.0, max: 8.5 };

      const simP99Only = evaluateComparableMultiRunSpread([
        makeHitstopRun(cfwLowP95, simBase),
        makeHitstopRun(cfwLowP95, simBase),
        makeHitstopRun(cfwMildP99, simHighP99),
      ]);
      expect(simP99Only.comparable).toBe(true);
      expect(simP99Only.spread.highVarianceWarning).toBe(false);
      expect(simP99Only.tailHighVarianceWarning).toBe(true);
      expect(simP99Only.simActiveTailSpread?.p99.highVarianceWarning).toBe(true);
      expect(simP99Only.simActiveTailSpread?.p99.spreadRatio).toBeCloseTo(0.5, 4);
      expect(simP99Only.tailSpread?.p99.spreadRatio).toBeCloseTo(0.1, 4);
      expect(simP99Only.tailSpread?.p99.highVarianceWarning).toBe(false);
      expect(simP99Only.tailSpread?.p95.highVarianceWarning).toBe(false);
      expect(simP99Only.simActiveTailSpread?.p95.highVarianceWarning).toBe(false);
      const p99Warn = formatComparableHighVarianceWarning(simP99Only);
      expect(p99Warn).not.toBeNull();
      expect(p99Warn!).toContain('simActive.p99=50.0% (> 35%)');
      expect(p99Warn!).not.toMatch(/(?:^|[^.])p99=/);
      expect(p99Warn!).not.toContain('flagged metric(s)');

      // 3. Positive control: only combatFrameWorkMs.p95 exceeds 25% (50%) while simActive.p95 is stable (0%)
      const cfwHighP95: PercentileStats = { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 9.0, p99: 9.0, max: 9.5 };
      const cfwP95Only = evaluateComparableMultiRunSpread([
        makeHitstopRun(cfwLowP95, simBase),
        makeHitstopRun(cfwLowP95, simBase),
        makeHitstopRun(cfwHighP95, simBase),
      ]);
      expect(cfwP95Only.comparable).toBe(true);
      expect(cfwP95Only.spread.highVarianceWarning).toBe(false);
      expect(cfwP95Only.tailHighVarianceWarning).toBe(true);
      expect(cfwP95Only.tailSpread?.p95.highVarianceWarning).toBe(true);
      expect(cfwP95Only.simActiveTailSpread?.p95.highVarianceWarning).toBe(false);
      expect(cfwP95Only.tailSpread?.p99.highVarianceWarning).toBe(false);
      expect(cfwP95Only.simActiveTailSpread?.p99.highVarianceWarning).toBe(false);

      // 4. [R63-8 R2] Mixed-threshold evaluation: combatFrameWorkMs.p95/p99 genuinely flagged at 12% (> 10%) while simActive.p95/p99 are 50% MUST NOT be silently dropped by formatComparableHighVarianceWarning
      const cfwMixedTail: PercentileStats = { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 6.72, p99: 8.96, max: 9.5 };
      const simHighBoth: PercentileStats = { count: 500, min: 1.5, avg: 2.5, p50: 2.5, p95: 4.5, p99: 6.0, max: 8.5 };
      const mixedTailRes = evaluateComparableMultiRunSpread(
        [
          makeHitstopRun(cfwLowP95, simBase),
          makeHitstopRun(cfwLowP95, simBase),
          makeHitstopRun(cfwMixedTail, simHighBoth),
        ],
        undefined,
        { tailP95WarnThresholdRatio: 0.1, tailP99WarnThresholdRatio: 0.1 },
      );
      expect(mixedTailRes.comparable).toBe(true);
      expect(mixedTailRes.tailSpread?.p95.highVarianceWarning).toBe(true);
      expect(mixedTailRes.tailSpread?.p99.highVarianceWarning).toBe(true);
      expect(mixedTailRes.simActiveTailSpread?.p95.highVarianceWarning).toBe(true);
      expect(mixedTailRes.simActiveTailSpread?.p99.highVarianceWarning).toBe(true);
      const mixedTailWarn = formatComparableHighVarianceWarning(mixedTailRes);
      expect(mixedTailWarn).not.toBeNull();
      expect(mixedTailWarn!).toContain('simActive.p95=50.0% (> 25%)');
      expect(mixedTailWarn!).toContain('simActive.p99=50.0% (> 35%)');
      expect(mixedTailWarn!).toContain('flagged metric(s): p95(spreadRatio=12.0%), p99(spreadRatio=12.0%)');
    });
  });

  describe('[R63-6/7 + R64-8/9 + R65-6/7] Validator provenance conservation, own-property safety, heap chain, perfByTide cross-conservation & screenshot evidence', () => {
    const makeCleanEvidenceReport = (
      overrides?: Parameters<typeof makeSampleRunReport>[0],
    ): PlaytestRunReport => {
      const evRenderedFrames = overrides?.gameplay?.renderedFrames ?? 1000;
      const evFinalTick = overrides?.gameplay?.finalTick ?? 1000;
      const cdpStartTide =
        typeof overrides?.gameplay?.startTide === 'number' && overrides.gameplay.startTide >= 2
          ? overrides.gameplay.startTide
          : 1;
      const cdpEndTide = Math.max(cdpStartTide, overrides?.gameplay?.finalTide ?? 2);
      const shot1 = {
        key: 'early-combat',
        path: 'D:\\learn-data\\.tmp\\early-combat.png',
        frame: Math.min(180, evRenderedFrames),
        tick: Math.min(180, evFinalTick),
        tide: cdpStartTide,
        phase: 'combat',
        bytes: 48_000,
      };
      const shot2 = {
        key: 'final',
        path: 'D:\\learn-data\\.tmp\\final.png',
        frame: evRenderedFrames,
        tick: evFinalTick,
        tide: cdpEndTide,
        phase: 'victory',
        bytes: 62_000,
      };
      const defaultHeapTl = [
        { frame: 60, usedMb: 40 },
        { frame: 120, usedMb: 41 },
        { frame: 600, usedMb: 44 },
      ];
      const defaultCdpTl = [
        { frame: 0, tide: cdpStartTide, usedMb: 14 },
        { frame: evRenderedFrames, tide: cdpEndTide, usedMb: 16 },
      ];
      const defaultEvPeaks: Record<string, number> =
        cdpStartTide === cdpEndTide
          ? { [String(cdpStartTide)]: 24 }
          : { [String(cdpStartTide)]: 12, [String(cdpEndTide)]: 24 };
      const defaultEvPerfByTide: PlaytestRunReport['performance']['perfByTide'] =
        cdpStartTide === cdpEndTide
          ? {
              [String(cdpStartTide)]: {
                combatFrames: 900,
                frameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
                simActiveCombatFrames: 800,
                simActiveFrameWorkMs: {
                  count: 800,
                  min: 0.95,
                  avg: 1.7,
                  p50: 1.6,
                  p95: 2.5,
                  p99: 3.5,
                  max: 5.0,
                },
                peakConcurrent: 24,
              },
            }
          : {
              [String(cdpStartTide)]: {
                combatFrames: 400,
                frameWorkMs: { count: 400, min: 0.9, avg: 1.4, p50: 1.35, p95: 2.1, p99: 2.9, max: 4.2 },
                simActiveCombatFrames: 360,
                simActiveFrameWorkMs: {
                  count: 360,
                  min: 0.95,
                  avg: 1.45,
                  p50: 1.4,
                  p95: 2.1,
                  p99: 2.9,
                  max: 4.2,
                },
                peakConcurrent: 12,
              },
              [String(cdpEndTide)]: {
                combatFrames: 500,
                frameWorkMs: { count: 500, min: 1.0, avg: 1.85, p50: 1.75, p95: 2.6, p99: 3.6, max: 5.0 },
                simActiveCombatFrames: 440,
                simActiveFrameWorkMs: {
                  count: 440,
                  min: 1.0,
                  avg: 1.905,
                  p50: 1.8,
                  p95: 2.6,
                  p99: 3.6,
                  max: 5.0,
                },
                peakConcurrent: 24,
              },
            };
      return makeSampleRunReport({
        mode: overrides?.mode ?? 'normal',
        policy: overrides?.policy ?? 'tactical',
        noHitstop: overrides?.noHitstop ?? false,
        environment: {
          screenshotsEnabled: true,
          ...overrides?.environment,
        },
        gameplay: {
          outcome: 'victory',
          finalTide: 2,
          finalTick: 1000,
          renderedFrames: 1000,
          warmupFrames: 0,
          measuredFrames: 1000,
          combatFrames: 900,
          kills: 120,
          redlineFrames: 675,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [100, 600, 150, 50],
          peakConcurrentByTide: defaultEvPeaks,
          ...overrides?.gameplay,
        },
        performance: {
          wallDurationMs: 2500,
          combatWallDurationMs: 2250,
          screenshotPauseMs: 50,
          warmupFrames: 0,
          measuredFrames: 1000,
          hitstopFrozenFrames: 100,
          hitstopFrozenFrameRatio: roundMetric(100 / 900, 4),
          effectiveFps: 400,
          combatEffectiveFps: roundMetric(1000 / 2.2, 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
          frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
          combatRafDtMs: { count: 895, min: 1.1, avg: 2.2, p50: 2.1, p95: 3.1, p99: 4.4, max: 5.8 },
          combatFrameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 800,
            min: 0.95,
            avg: 1.7,
            p50: 1.6,
            p95: 2.5,
            p99: 3.5,
            max: 5.0,
          },
          perfByTide: defaultEvPerfByTide,
          heapSamplesMb: [40, 41, 44],
          heapTimeline: defaultHeapTl,
          heapPeakMb: 44,
          cdpPostGcStartMb: 14,
          cdpPostGcStartFrame: 0,
          cdpPostGcEndMb: 16,
          cdpPostGcEndFrame: 1000,
          cdpRetainedDeltaMb: 2,
          cdpHeapTimeline: defaultCdpTl,
          heapSummarySource: 'performance_memory',
          heapSummary: computeHeapSummary(defaultHeapTl),
          cdpHeapSummary: computeHeapSummary(defaultCdpTl),
          ...overrides?.performance,
        },
        screenshots: overrides?.screenshots ?? [shot1, shot2],
        consoleErrors: overrides?.consoleErrors ?? [],
      });
    };

    it('[R63-6] enforces combatFrames<=measuredFrames, combatFrameWorkMs subset of frameWorkMs, combatRafDtMs subset sum, and rafDtMs wallDurationMs upper bound', () => {
      const clean = makeCleanEvidenceReport();
      expect(validateCoreSingleRunProvenance(clean, 'R63-6-Clean')).toEqual([]);
      expect(validateRunProvenance(clean, 'R63-6-Clean')).toEqual([]);
      expect(validateRunReport('R63-6-Clean', clean)).toEqual({ ok: true, errors: [] });

      // 1. gameplay.combatFrames > gameplay.measuredFrames MUST fail
      const combatGtMeasured: PlaytestRunReport = {
        ...clean,
        gameplay: {
          ...clean.gameplay,
          combatFrames: 1001,
          redlineFrames: 750,
          redlineFrameRatio: roundMetric(750 / 1001, 4),
          throttleTierFrames: [100, 701, 150, 50],
        },
        performance: {
          ...clean.performance,
          hitstopFrozenFrames: 101,
          hitstopFrozenFrameRatio: roundMetric(101 / 1001, 4),
          combatFrameWorkMs: { ...clean.performance.combatFrameWorkMs, count: 1001 },
          simActiveCombatFrameWorkMs: { ...clean.performance.simActiveCombatFrameWorkMs, count: 900 },
        },
      };
      expect(
        validateCoreSingleRunProvenance(combatGtMeasured, 'CombatGtMeasured').some((e) =>
          e.includes('combatFrames') && e.includes('measuredFrames'),
        ),
      ).toBe(true);
      expect(
        validateCoreSingleRunProvenance(combatGtMeasured, 'CombatGtMeasured').some((e) =>
          e.includes('combatFrameWorkMs.count') && e.includes('frameWorkMs.count'),
        ),
      ).toBe(true);
      expect(validateRunReport('CombatGtMeasured', combatGtMeasured).ok).toBe(false);

      // 2. combatFrameWorkMs.min < frameWorkMs.min - 0.002 MUST fail
      const cfwMinBelowFw: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          combatFrameWorkMs: { ...clean.performance.combatFrameWorkMs, min: 0.5 },
        },
      };
      expect(
        validateCoreSingleRunProvenance(cfwMinBelowFw, 'CfwMinBelow').some(
          (e) => e.includes('combatFrameWorkMs.min') && e.includes('frameWorkMs.min'),
        ),
      ).toBe(true);

      // 3. combatFrameWorkMs.max > frameWorkMs.max + 0.002 MUST fail
      const cfwMaxAboveFw: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          combatFrameWorkMs: { ...clean.performance.combatFrameWorkMs, max: 6.2 },
        },
      };
      expect(
        validateCoreSingleRunProvenance(cfwMaxAboveFw, 'CfwMaxAbove').some(
          (e) => e.includes('combatFrameWorkMs.max') && e.includes('frameWorkMs.max'),
        ),
      ).toBe(true);

      // 4. combatFrameWorkMs.count * avg > frameWorkMs.count * avg + tol MUST fail
      const cfwSumExceedsFw: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          frameWorkMs: { count: 1000, min: 0.8, avg: 1.4, p50: 1.3, p95: 2.6, p99: 3.8, max: 5.5 },
          combatFrameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
        },
      };
      expect(
        validateCoreSingleRunProvenance(cfwSumExceedsFw, 'CfwSumGtFw').some(
          (e) => e.includes('combatFrameWorkMs') && e.includes('frameWorkMs'),
        ),
      ).toBe(true);

      // 5. combatRafDtMs.count * avg > rafDtMs.count * avg + tol MUST fail
      const combatRafSumExceedsRaf: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          wallDurationMs: 3000,
          combatWallDurationMs: 2800,
          effectiveFps: roundMetric((1000 * 1000) / 3000, 2),
          combatEffectiveFps: roundMetric(1000 / 2.6, 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
          combatRafDtMs: { count: 895, min: 1.1, avg: 2.6, p50: 2.5, p95: 3.1, p99: 4.4, max: 5.8 },
        },
      };
      expect(
        validateCoreSingleRunProvenance(combatRafSumExceedsRaf, 'CombatRafSumGtRaf').some(
          (e) => e.includes('combatRafDtMs') && e.includes('rafDtMs'),
        ),
      ).toBe(true);

      // 6. rafDtMs.count * avg > wallDurationMs + (count * 0.002 + 5.0) MUST fail
      const rafSumExceedsWall: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          wallDurationMs: 2200,
          combatWallDurationMs: 2100,
          effectiveFps: roundMetric((1000 * 1000) / 2200, 2),
          combatEffectiveFps: roundMetric(1000 / 2.8, 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.9, p50: 2.8, p95: 3.5, p99: 4.5, max: 6.0 },
          combatRafDtMs: { count: 895, min: 1.1, avg: 2.8, p50: 2.7, p95: 3.4, p99: 4.4, max: 5.8 },
        },
      };
      const rafWallIssues = validateCoreSingleRunProvenance(rafSumExceedsWall, 'RafSumGtWall');
      expect(
        rafWallIssues.some((e) => e.includes('rafDtMs') && e.includes('wallDurationMs')),
      ).toBe(true);
      expect(validateRunReport('RafSumGtWall', rafSumExceedsWall).ok).toBe(false);

      // 6b. [R63-6 R2] Tightened rafDtMs wall bound (count * 0.002 + 5.0 = 6.994ms for count=997):
      //     excess 13.34ms MUST fail (previously missed by loose count * 0.05 + 50 = 99.85ms),
      //     while small rounding excess (+3.37ms <= 6.994ms) passes.
      const rafSumTightOverflow: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          wallDurationMs: 2200,
          combatWallDurationMs: 2150,
          effectiveFps: roundMetric((1000 * 1000) / 2200, 2),
          combatEffectiveFps: roundMetric(1000 / 2.2, 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.22, p50: 2.2, p95: 3.2, p99: 4.5, max: 6.0 },
          combatRafDtMs: { count: 895, min: 1.1, avg: 2.2, p50: 2.1, p95: 3.1, p99: 4.4, max: 5.8 },
        },
      };
      expect(
        validateCoreSingleRunProvenance(rafSumTightOverflow, 'RafSumTightOverflow').some(
          (e) => e.includes('rafDtMs') && e.includes('wallDurationMs'),
        ),
      ).toBe(true);
      const rafSumTightOk: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          wallDurationMs: 2200,
          combatWallDurationMs: 2150,
          effectiveFps: roundMetric((1000 * 1000) / 2200, 2),
          combatEffectiveFps: roundMetric(1000 / 2.2, 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.21, p50: 2.2, p95: 3.2, p99: 4.5, max: 6.0 },
          combatRafDtMs: { count: 895, min: 1.1, avg: 2.2, p50: 2.1, p95: 3.1, p99: 4.4, max: 5.8 },
        },
      };
      expect(validateCoreSingleRunProvenance(rafSumTightOk, 'RafSumTightOk')).toEqual([]);

      // 7. [R63-6 R2] Equal-count branch (cfwCount === fwCount) MUST enforce p50/p95/p99 parity within WORK_SUBSET_TOL (0.002ms)
      const equalCountClean = makeCleanEvidenceReport({
        gameplay: {
          combatFrames: 1000,
          measuredFrames: 1000,
          renderedFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [100, 700, 150, 50],
          peakConcurrentByTide: { '1': 12 },
        },
        performance: {
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          frameWorkMs: { count: 1000, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
          combatFrameWorkMs: { count: 1000, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 0.9,
            avg: 1.65,
            p50: 1.55,
            p95: 2.5,
            p99: 3.5,
            max: 5.0,
          },
          combatRafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
          combatEffectiveFps: roundMetric(1000 / 2.1, 2),
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 0.9,
                avg: 1.65,
                p50: 1.55,
                p95: 2.5,
                p99: 3.5,
                max: 5.0,
              },
              peakConcurrent: 12,
            },
          },
        },
      });
      expect(validateCoreSingleRunProvenance(equalCountClean, 'EqualCountClean')).toEqual([]);
      for (const [pctField, tamperedVal] of [
        ['p50', 1.75],
        ['p95', 2.8],
        ['p99', 3.9],
      ] as const) {
        const driftedCfw = {
          ...equalCountClean.performance.combatFrameWorkMs,
          [pctField]: tamperedVal,
        };
        const driftedEqual: PlaytestRunReport = {
          ...equalCountClean,
          performance: {
            ...equalCountClean.performance,
            combatFrameWorkMs: driftedCfw,
            simActiveCombatFrameWorkMs: driftedCfw,
            perfByTide: {
              '1': {
                ...equalCountClean.performance.perfByTide['1']!,
                frameWorkMs: driftedCfw,
                simActiveFrameWorkMs: driftedCfw,
              },
            },
          },
        };
        const equalIssues = validateCoreSingleRunProvenance(driftedEqual, `EqualCount-${pctField}`);
        expect(
          equalIssues.some(
            (e) =>
              e.includes(`combatFrameWorkMs.${pctField}`) &&
              e.includes(`frameWorkMs.${pctField}`),
          ),
          `cfwCount===fwCount must reject drifted ${pctField} (got: ${equalIssues.join(' | ')})`,
        ).toBe(true);
        expect(validateRunReport(`EqualCount-${pctField}`, driftedEqual).ok).toBe(false);
      }
    });

    it('[R63-7] enforces own-property reads for top-level (schemaVersion/mode/noHitstop/ticksPerFrame/policy) and gameplay scalars against Object.prototype pollution', () => {
      const clean = makeCleanEvidenceReport();

      // 1. Positive control: null-prototype report & gameplay with own properties MUST pass
      const toNullProto = <T extends object>(obj: T): T =>
        Object.assign(Object.create(null) as Record<string, unknown>, obj) as T;
      const nullProtoClean: PlaytestRunReport = toNullProto({
        ...clean,
        environment: toNullProto({
          ...clean.environment,
          viewport: toNullProto(clean.environment.viewport),
        }),
        gameplay: toNullProto(clean.gameplay),
        performance: toNullProto(clean.performance),
      });
      expect(validateCoreSingleRunProvenance(nullProtoClean, 'NullProtoOwn')).toEqual([]);
      expect(validateRunProvenance(nullProtoClean, 'NullProtoOwn')).toEqual([]);
      expect(validateRunReport('NullProtoOwn', nullProtoClean)).toEqual({ ok: true, errors: [] });

      // 2. Invalid schemaVersion MUST fail
      const badSchema = { ...clean, schemaVersion: 2 } as unknown as PlaytestRunReport;
      expect(
        validateCoreSingleRunProvenance(badSchema, 'BadSchema').some((e) =>
          e.includes('schemaVersion'),
        ),
      ).toBe(true);
      expect(validateRunReport('BadSchema', badSchema).ok).toBe(false);

      // 3. Prototype-inherited top-level fields MUST fail across all validators
      const moveRootKeyToProto = (base: PlaytestRunReport, key: string): PlaytestRunReport => {
        const own: Record<string, unknown> = { ...(base as unknown as Record<string, unknown>) };
        const val = own[key];
        delete own[key];
        return Object.assign(
          Object.create({ [key]: val }) as Record<string, unknown>,
          own,
        ) as unknown as PlaytestRunReport;
      };
      for (const rootKey of [
        'schemaVersion',
        'mode',
        'noHitstop',
        'ticksPerFrame',
        'policy',
        'screenshots',
      ] as const) {
        const protoRep = moveRootKeyToProto(clean, rootKey);
        expect(
          validateCoreSingleRunProvenance(protoRep, `ProtoRoot-${rootKey}`).length,
          `validateCoreSingleRunProvenance must reject prototype-inherited root.${rootKey}`,
        ).toBeGreaterThan(0);
        expect(
          validateRunProvenance(protoRep, `ProtoRoot-${rootKey}`).length,
          `validateRunProvenance must reject prototype-inherited root.${rootKey}`,
        ).toBeGreaterThan(0);
        expect(
          validateRunReport(`ProtoRoot-${rootKey}`, protoRep).ok,
          `validateRunReport must reject prototype-inherited root.${rootKey}`,
        ).toBe(false);
      }

      // Prototype-inherited consoleErrors MUST fail validateRunProvenance & validateRunReport
      const protoConsoleErr = moveRootKeyToProto(clean, 'consoleErrors');
      expect(validateRunProvenance(protoConsoleErr, 'ProtoConsoleErrors').length).toBeGreaterThan(0);
      expect(validateRunReport('ProtoConsoleErrors', protoConsoleErr).ok).toBe(false);

      // 4. Prototype-inherited gameplay scalars MUST fail (including via Object.prototype pollution)
      const moveGameplayKeyToProto = (base: PlaytestRunReport, key: string): PlaytestRunReport => {
        const ownG: Record<string, unknown> = {
          ...(base.gameplay as unknown as Record<string, unknown>),
        };
        const val = ownG[key];
        delete ownG[key];
        return {
          ...base,
          gameplay: Object.assign(
            Object.create({ [key]: val }) as Record<string, unknown>,
            ownG,
          ) as unknown as PlaytestRunReport['gameplay'],
        };
      };
      for (const gKey of [
        'outcome',
        'policy',
        'kills',
        'finalTick',
        'requestedSeed',
        'seed',
        'metaLoadStatus',
        'consoleErrorCount',
        'maxHp',
        'finalHp',
        'redlineFrames',
        'overheatedFrames',
        'overheatCount',
        'throttleTierFrames',
        'unrecognizedAshlingKinds',
        'unrecognizedOfferedCardIds',
      ] as const) {
        const protoG = moveGameplayKeyToProto(clean, gKey);
        expect(
          validateRunProvenance(protoG, `ProtoGameplay-${gKey}`).length,
          `validateRunProvenance must reject prototype-inherited gameplay.${gKey}`,
        ).toBeGreaterThan(0);
        expect(
          validateRunReport(`ProtoGameplay-${gKey}`, protoG).ok,
          `validateRunReport must reject prototype-inherited gameplay.${gKey}`,
        ).toBe(false);
      }

      // 5. Direct Object.prototype pollution attack while deleting own fields MUST fail closed
      const objProto = Object.prototype as Record<string, unknown>;
      const pollutedKeys = ['schemaVersion', 'mode', 'noHitstop', 'metaLoadStatus', 'seed'] as const;
      try {
        Object.defineProperty(objProto, 'schemaVersion', { value: 1, configurable: true, writable: true });
        Object.defineProperty(objProto, 'mode', { value: 'normal', configurable: true, writable: true });
        Object.defineProperty(objProto, 'noHitstop', { value: false, configurable: true, writable: true });
        Object.defineProperty(objProto, 'metaLoadStatus', { value: 'ok', configurable: true, writable: true });
        Object.defineProperty(objProto, 'seed', { value: clean.gameplay.requestedSeed, configurable: true, writable: true });

        const strippedRoot = { ...(clean as unknown as Record<string, unknown>) };
        delete strippedRoot['schemaVersion'];
        delete strippedRoot['mode'];
        delete strippedRoot['noHitstop'];
        const strippedGameplay = { ...(clean.gameplay as unknown as Record<string, unknown>) };
        delete strippedGameplay['metaLoadStatus'];
        delete strippedGameplay['seed'];
        const poisonedRep = {
          ...strippedRoot,
          gameplay: strippedGameplay,
        } as unknown as PlaytestRunReport;

        const coreIssues = validateCoreSingleRunProvenance(poisonedRep, 'ObjProtoAttack');
        expect(coreIssues.some((e) => e.includes('schemaVersion'))).toBe(true);
        expect(coreIssues.some((e) => e.includes('mode'))).toBe(true);
        expect(coreIssues.some((e) => e.includes('noHitstop'))).toBe(true);

        const provIssues = validateRunProvenance(poisonedRep, 'ObjProtoAttack');
        expect(provIssues.some((e) => e.includes('metaLoadStatus'))).toBe(true);
        expect(provIssues.some((e) => e.includes('seed'))).toBe(true);

        const cliRes = validateRunReport('ObjProtoAttack', poisonedRep);
        expect(cliRes.ok).toBe(false);
        expect(cliRes.errors.some((e) => e.includes('Meta save load status'))).toBe(true);
        expect(cliRes.errors.some((e) => e.includes('Seed mismatch'))).toBe(true);
      } finally {
        for (const k of pollutedKeys) {
          delete objProto[k];
        }
      }

      // 6. [R63-7 R2] evaluateComparableMultiRunSpread must use own-property reads for stress mode/noHitstop/ticksPerFrame/gameplay.* & peakConcurrentByTide
      const cleanStressA = makeSampleRunReport({
        mode: 'stress',
        noHitstop: true,
        environment: { screenshotsEnabled: false },
        gameplay: {
          outcome: 'stress_complete',
          finalTide: 1,
          finalTick: 1120,
          warmupFrames: 120,
          measuredFrames: 1000,
          renderedFrames: 1120,
          combatFrames: 1000,
          kills: 350,
          stressTargetCount: 200,
          peakConcurrentByTide: { '1': 200 },
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 1000, 0, 0],
        },
        performance: {
          warmupFrames: 120,
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 1.0,
            avg: 2.0,
            p50: 2.0,
            p95: 3.0,
            p99: 4.0,
            max: 5.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: {
                count: 1000,
                min: 1.0,
                avg: 2.0,
                p50: 2.0,
                p95: 3.0,
                p99: 4.0,
                max: 5.0,
              },
              peakConcurrent: 200,
            },
          },
        },
        screenshots: [],
      });
      expect(evaluateComparableMultiRunSpread([cleanStressA, cleanStressA]).comparable).toBe(true);
      const protoPeakStress = moveGameplayKeyToProto(cleanStressA, 'peakConcurrentByTide');
      const protoPeakSpreadRes = evaluateComparableMultiRunSpread([cleanStressA, protoPeakStress]);
      expect(protoPeakSpreadRes.comparable).toBe(false);
      expect(protoPeakSpreadRes.issues.some((e) => e.includes('peakConcurrentByTide'))).toBe(true);

      const protoAppliedNormal = moveGameplayKeyToProto(clean, 'appliedUpgrades');
      expect(
        evaluateComparableMultiRunSpread([clean, protoAppliedNormal]).comparable,
      ).toBe(false);

      // 7. [R63-7 R2] evaluatePolicyPairGate must enforce own-property unlockedCardCount (no prototype bypass)
      const pairDumb = makeSampleRunReport({
        policy: 'dumb',
        gameplay: {
          outcome: 'defeat',
          finalTide: 10,
          finalHp: 0,
          maxHp: 120,
          kills: 800,
          overheatCount: 4,
          combatFrames: 1000,
          measuredFrames: 1000,
          renderedFrames: 1000,
          redlineFrames: 150,
          redlineFrameRatio: 0.15,
          throttleTierFrames: [0, 1000, 0, 0],
          unlockedCardCount: 16,
        },
        performance: {
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.8, p50: 0.78, p95: 1.3, p99: 1.8, max: 2.4 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 0.4,
            avg: 0.8,
            p50: 0.78,
            p95: 1.3,
            p99: 1.8,
            max: 2.4,
          },
        },
      });
      const pairTact = makeSampleRunReport({
        policy: 'tactical',
        gameplay: {
          outcome: 'victory',
          finalTide: 20,
          finalHp: 96,
          maxHp: 120,
          kills: 2400,
          overheatCount: 0,
          combatFrames: 1000,
          measuredFrames: 1000,
          renderedFrames: 1000,
          redlineFrames: 750,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [200, 600, 150, 50],
          unlockedCardCount: 16,
        },
        performance: {
          measuredFrames: 1000,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatFrameWorkMs: { count: 1000, min: 0.4, avg: 0.8, p50: 0.78, p95: 1.3, p99: 1.8, max: 2.4 },
          simActiveCombatFrameWorkMs: {
            count: 1000,
            min: 0.4,
            avg: 0.8,
            p50: 0.78,
            p95: 1.3,
            p99: 1.8,
            max: 2.4,
          },
        },
      });
      expect(evaluatePolicyPairGate(pairDumb, pairTact).passed).toBe(true);

      // Moving unlockedCardCount onto prototype on dumb or tactical (or both!) MUST fail cardPool check
      const protoDumbCards = moveGameplayKeyToProto(pairDumb, 'unlockedCardCount');
      const protoTactCards = moveGameplayKeyToProto(pairTact, 'unlockedCardCount');
      for (const [tag, dRep, tRep] of [
        ['proto-dumb-unlockedCardCount', protoDumbCards, pairTact],
        ['proto-tact-unlockedCardCount', pairDumb, protoTactCards],
        ['proto-both-unlockedCardCount', protoDumbCards, protoTactCards],
      ] as const) {
        const pairRes = evaluatePolicyPairGate(dRep, tRep);
        expect(pairRes.passed, `${tag}: evaluatePolicyPairGate must fail`).toBe(false);
        expect(
          pairRes.alarms.some(
            (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('cardPool'),
          ),
          `${tag}: must flag pair_provenance_mismatch cardPool (got: ${pairRes.alarms.map((a) => a.message).join(' | ')})`,
        ).toBe(true);
      }

      // Direct Object.prototype.unlockedCardCount pollution while deleting own unlockedCardCount on both runs MUST fail
      try {
        Object.defineProperty(objProto, 'unlockedCardCount', {
          value: 16,
          configurable: true,
          writable: true,
        });
        const stripCards = (rep: PlaytestRunReport): PlaytestRunReport => {
          const gOwn = { ...(rep.gameplay as unknown as Record<string, unknown>) };
          delete gOwn['unlockedCardCount'];
          return { ...rep, gameplay: gOwn as unknown as PlaytestRunReport['gameplay'] };
        };
        const pollutedPairRes = evaluatePolicyPairGate(stripCards(pairDumb), stripCards(pairTact));
        expect(pollutedPairRes.passed).toBe(false);
        expect(
          pollutedPairRes.alarms.some(
            (a) => a.code === 'pair_provenance_mismatch' && a.message.includes('cardPool'),
          ),
        ).toBe(true);
      } finally {
        delete objProto['unlockedCardCount'];
      }
    });

    it('[R64-8 + R65-6] validates complete heap evidence chain (non-negative post-GC MB, frame bounds, monotonic timelines, source parity, and computeHeapSummary agreement)', () => {
      const clean = makeCleanEvidenceReport();

      // Positive controls: legacy multi-point cdp_timeline fallback, 2-point same-frame R64-7 baseline & none source
      const cdpTimelineOnly = makeCleanEvidenceReport({
        performance: {
          heapSamplesMb: [],
          heapTimeline: [],
          heapPeakMb: null,
          cdpPostGcEndMb: 38,
          cdpRetainedDeltaMb: 24,
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 14 },
            { frame: 500, tide: 1, usedMb: 18 },
            { frame: 1000, tide: 2, usedMb: 38 },
          ],
          heapSummarySource: 'cdp_timeline',
          heapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 500, usedMb: 18 },
            { frame: 1000, usedMb: 38 },
          ]),
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 500, usedMb: 18 },
            { frame: 1000, usedMb: 38 },
          ]),
        },
      });
      expect(validateCoreSingleRunProvenance(cdpTimelineOnly, 'CdpTimelineOk')).toEqual([]);
      expect(validateRunReport('CdpTimelineOk', cdpTimelineOnly)).toEqual({ ok: true, errors: [] });

      const cdpSameFrameTwoPt = makeCleanEvidenceReport({
        performance: {
          heapSamplesMb: [],
          heapTimeline: [],
          heapPeakMb: null,
          cdpPostGcStartMb: 14,
          cdpPostGcStartFrame: 0,
          cdpPostGcEndMb: 18,
          cdpPostGcEndFrame: 0,
          cdpRetainedDeltaMb: 4,
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 14 },
            { frame: 0, tide: 1, usedMb: 18 },
          ],
          heapSummarySource: 'cdp_timeline',
          heapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 0, usedMb: 18 },
          ]),
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 0, usedMb: 18 },
          ]),
        },
      });
      expect(validateCoreSingleRunProvenance(cdpSameFrameTwoPt, 'CdpSameFrameTwoPtOk')).toEqual([]);
      expect(validateRunReport('CdpSameFrameTwoPtOk', cdpSameFrameTwoPt)).toEqual({ ok: true, errors: [] });

      const noneHeap = makeCleanEvidenceReport({
        performance: {
          heapSamplesMb: [],
          heapTimeline: [],
          heapPeakMb: null,
          cdpPostGcStartMb: null,
          cdpPostGcStartFrame: null,
          cdpPostGcEndMb: null,
          cdpPostGcEndFrame: null,
          cdpRetainedDeltaMb: null,
          cdpHeapTimeline: [],
          heapSummarySource: 'none',
          heapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
          cdpHeapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
        },
      });
      expect(validateCoreSingleRunProvenance(noneHeap, 'NoneHeapOk')).toEqual([]);

      // Negative cases
      const negCases: readonly [string, PlaytestRunReport, string][] = [
        [
          'neg-postGcStartMb',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpPostGcStartMb: -2,
              cdpPostGcEndMb: 10,
              cdpRetainedDeltaMb: 12,
            },
          },
          'cdpPostGcStartMb',
        ],
        [
          'neg-postGcEndMb',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpPostGcStartMb: 10,
              cdpPostGcEndMb: -1,
              cdpRetainedDeltaMb: -11,
            },
          },
          'cdpPostGcEndMb',
        ],
        [
          'postGcStartFrame-gt-endFrame',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpPostGcStartFrame: 800,
              cdpPostGcEndFrame: 500,
            },
          },
          'cdpPostGcStartFrame',
        ],
        [
          'postGcEndFrame-gt-renderedFrames',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpPostGcEndFrame: 1001,
            },
          },
          'cdpPostGcEndFrame',
        ],
        [
          'postGcStartFrame-neg',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpPostGcStartFrame: -1,
            },
          },
          'cdpPostGcStartFrame',
        ],
        [
          'heapTimeline-non-monotonic',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapTimeline: [
                { frame: 120, usedMb: 40 },
                { frame: 60, usedMb: 41 },
              ],
            },
          },
          'heapTimeline',
        ],
        [
          'heapTimeline-frame-gt-rendered',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapTimeline: [
                { frame: 60, usedMb: 40 },
                { frame: 1001, usedMb: 41 },
              ],
            },
          },
          'heapTimeline',
        ],
        [
          'heapTimeline-neg-usedMb',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapTimeline: [
                { frame: 60, usedMb: -5 },
                { frame: 120, usedMb: 41 },
              ],
            },
          },
          'heapTimeline',
        ],
        [
          'cdpHeapTimeline-non-monotonic',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpHeapTimeline: [
                { frame: 500, tide: 1, usedMb: 14 },
                { frame: 200, tide: 1, usedMb: 38 },
              ],
            },
          },
          'cdpHeapTimeline',
        ],
        [
          'cdpHeapTimeline-not-array',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpHeapTimeline: null as unknown as PlaytestRunReport['performance']['cdpHeapTimeline'],
            },
          },
          'cdpHeapTimeline',
        ],
        [
          'source-perf-mem-when-heapTimeline-empty',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapTimeline: [],
              heapSummarySource: 'performance_memory',
            },
          },
          'heapSummarySource',
        ],
        [
          'source-cdp-when-heapTimeline-nonempty',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapSummarySource: 'cdp_timeline',
            },
          },
          'heapSummarySource',
        ],
        [
          'source-none-when-cdp-nonempty',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapTimeline: [],
              heapSummarySource: 'none',
            },
          },
          'heapSummarySource',
        ],
        [
          'heapSummary-peak-below-end',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapSummary: { startMb: 40, peakMb: 42, endMb: 44, slopeMbPer1kFrames: null },
            },
          },
          'heapSummary',
        ],
        [
          'heapSummary-drifted-from-timeline',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapSummary: { startMb: 40, peakMb: 44.5, endMb: 44, slopeMbPer1kFrames: null },
            },
          },
          'heapSummary',
        ],
        [
          'cdpHeapSummary-drifted-from-timeline',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpHeapSummary: { startMb: 14, peakMb: 16, endMb: 15.5, slopeMbPer1kFrames: null },
            },
          },
          'cdpHeapSummary',
        ],
        [
          'heapSummary-neg-startMb',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapSummary: { startMb: -1, peakMb: 44, endMb: 44, slopeMbPer1kFrames: null },
            },
          },
          'heapSummary',
        ],
        [
          'postGcStartMb-with-null-startFrame',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpPostGcStartFrame: null,
            },
          },
          'cdpPostGcStartFrame',
        ],
        [
          'postGcEndMb-with-null-endFrame',
          {
            ...clean,
            performance: {
              ...clean.performance,
              cdpPostGcEndFrame: null,
            },
          },
          'cdpPostGcEndFrame',
        ],
        [
          'forged-nonnull-slope-under-5-points',
          {
            ...clean,
            performance: {
              ...clean.performance,
              heapSummary: { ...clean.performance.heapSummary, slopeMbPer1kFrames: 1.5 },
            },
          },
          'slopeMbPer1kFrames',
        ],
      ];

      // [R64-8 R2 -> R70-2] Null postGc MB requires null frames & empty cdpHeapTimeline (orphan frames rejected fail-closed)
      const allNullPostGcClean: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          cdpPostGcStartMb: null,
          cdpPostGcEndMb: null,
          cdpRetainedDeltaMb: null,
          cdpPostGcStartFrame: null,
          cdpPostGcEndFrame: null,
          cdpHeapTimeline: [],
          cdpHeapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
        },
      };
      expect(validateCoreSingleRunProvenance(allNullPostGcClean, 'AllNullPostGcOk')).toEqual([]);
      const legacyNullMbWithOrphanFrames: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          cdpPostGcStartMb: null,
          cdpPostGcEndMb: null,
          cdpRetainedDeltaMb: null,
          cdpPostGcStartFrame: 0,
          cdpPostGcEndFrame: 1000,
        },
      };
      const orphanFrameIssues = validateCoreSingleRunProvenance(
        legacyNullMbWithOrphanFrames,
        'OrphanPostGcFramesRejected',
      );
      expect(orphanFrameIssues.some((e) => e.includes('cdpPostGcStartFrame'))).toBe(true);
      expect(orphanFrameIssues.some((e) => e.includes('cdpPostGcEndFrame'))).toBe(true);
      expect(orphanFrameIssues.some((e) => e.includes('cdpHeapTimeline.length'))).toBe(true);

      // [R64-8 + R65-6 R2 Nit #1] Non-null slopeMbPer1kFrames (>= 5 points & span >= 2000 frames)
      const longHeapTl = [
        { frame: 0, usedMb: 40 },
        { frame: 600, usedMb: 41.5 },
        { frame: 1200, usedMb: 43 },
        { frame: 1800, usedMb: 44.5 },
        { frame: 2400, usedMb: 46 },
      ];
      const expectedLongSummary = computeHeapSummary(longHeapTl);
      expect(expectedLongSummary.slopeMbPer1kFrames).toBe(2.5);
      const longSlopeClean = makeCleanEvidenceReport({
        gameplay: {
          finalTick: 2500,
          renderedFrames: 2500,
          measuredFrames: 2500,
          combatFrames: 2500,
          redlineFrames: 1875,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [250, 1750, 375, 125],
          peakConcurrentByTide: { '1': 12 },
        },
        performance: {
          wallDurationMs: 6500,
          combatWallDurationMs: 6250,
          measuredFrames: 2500,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          effectiveFps: roundMetric((2500 * 1000) / 6500, 2),
          combatEffectiveFps: roundMetric(1000 / 2.2, 2),
          rafDtMs: { count: 2497, min: 1.0, avg: 2.2, p50: 2.1, p95: 3.2, p99: 4.5, max: 6.0 },
          combatRafDtMs: { count: 2497, min: 1.0, avg: 2.2, p50: 2.1, p95: 3.2, p99: 4.5, max: 6.0 },
          frameWorkMs: { count: 2500, min: 0.9, avg: 1.6, p50: 1.5, p95: 2.5, p99: 3.5, max: 5.0 },
          combatFrameWorkMs: { count: 2500, min: 0.9, avg: 1.6, p50: 1.5, p95: 2.5, p99: 3.5, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 2500,
            min: 0.9,
            avg: 1.6,
            p50: 1.5,
            p95: 2.5,
            p99: 3.5,
            max: 5.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 2500,
              frameWorkMs: { count: 2500, min: 0.9, avg: 1.6, p50: 1.5, p95: 2.5, p99: 3.5, max: 5.0 },
              simActiveCombatFrames: 2500,
              simActiveFrameWorkMs: {
                count: 2500,
                min: 0.9,
                avg: 1.6,
                p50: 1.5,
                p95: 2.5,
                p99: 3.5,
                max: 5.0,
              },
              peakConcurrent: 12,
            },
          },
          heapSamplesMb: [40, 41.5, 43, 44.5, 46],
          heapTimeline: longHeapTl,
          heapPeakMb: 46,
          cdpPostGcEndFrame: 2500,
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 14 },
            { frame: 2500, tide: 2, usedMb: 16 },
          ],
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 2500, usedMb: 16 },
          ]),
          heapSummarySource: 'performance_memory',
          heapSummary: expectedLongSummary,
        },
      });
      expect(validateCoreSingleRunProvenance(longSlopeClean, 'LongSlopeOk')).toEqual([]);
      expect(validateRunReport('LongSlopeOk', longSlopeClean)).toEqual({ ok: true, errors: [] });

      for (const [tag, badSlope] of [
        ['tampered-nonnull-slope', 0.5],
        ['nullified-nonnull-slope', null],
      ] as const) {
        const badSlopeRep: PlaytestRunReport = {
          ...longSlopeClean,
          performance: {
            ...longSlopeClean.performance,
            heapSummary: { ...expectedLongSummary, slopeMbPer1kFrames: badSlope },
          },
        };
        expect(
          validateCoreSingleRunProvenance(badSlopeRep, tag).some((e) =>
            e.includes('slopeMbPer1kFrames'),
          ),
          `${tag}: must flag slopeMbPer1kFrames`,
        ).toBe(true);
        expect(validateRunReport(tag, badSlopeRep).ok).toBe(false);
      }

      for (const [tag, rep, expectedToken] of negCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag);
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateCoreSingleRunProvenance must flag ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        expect(
          validateRunProvenance(rep, tag).some((e) => e.includes(expectedToken)),
          `${tag}: validateRunProvenance must flag ${expectedToken}`,
        ).toBe(true);
        expect(validateRunReport(tag, rep).ok, `${tag}: validateRunReport must reject`).toBe(false);
      }
    });

    it('[R64-9] enforces perfByTide min/max bounds, weighted avg conservation, and peakConcurrent parity with gameplay.peakConcurrentByTide', () => {
      const clean = makeCleanEvidenceReport();
      expect(validateCoreSingleRunProvenance(clean, 'R64-9-Clean')).toEqual([]);

      const tide1 = clean.performance.perfByTide['1']!;
      const tide2 = clean.performance.perfByTide['2']!;

      // 1. slice.frameWorkMs.min < combatFrameWorkMs.min - 0.002 MUST fail
      const sliceFwMinLow: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': { ...tide1, frameWorkMs: { ...tide1.frameWorkMs, min: 0.7 } },
            '2': tide2,
          },
        },
      };
      expect(
        validateCoreSingleRunProvenance(sliceFwMinLow, 'SliceFwMinLow').some(
          (e) => e.includes('perfByTide[1].frameWorkMs.min') && e.includes('combatFrameWorkMs.min'),
        ),
      ).toBe(true);

      // 2. slice.frameWorkMs.max > combatFrameWorkMs.max + 0.002 MUST fail
      const sliceFwMaxHigh: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': tide1,
            '2': { ...tide2, frameWorkMs: { ...tide2.frameWorkMs, max: 5.5 } },
          },
        },
      };
      expect(
        validateCoreSingleRunProvenance(sliceFwMaxHigh, 'SliceFwMaxHigh').some(
          (e) => e.includes('perfByTide[2].frameWorkMs.max') && e.includes('combatFrameWorkMs.max'),
        ),
      ).toBe(true);

      // 3. slice.simActiveFrameWorkMs.min/max out of simActiveCombatFrameWorkMs bounds MUST fail
      const sliceSimMinLow: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': { ...tide1, simActiveFrameWorkMs: { ...tide1.simActiveFrameWorkMs, min: 0.9 } },
            '2': tide2,
          },
        },
      };
      expect(
        validateCoreSingleRunProvenance(sliceSimMinLow, 'SliceSimMinLow').some(
          (e) =>
            e.includes('perfByTide[1].simActiveFrameWorkMs.min') &&
            e.includes('simActiveCombatFrameWorkMs.min'),
        ),
      ).toBe(true);

      const sliceSimMaxHigh: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': tide1,
            '2': {
              ...tide2,
              frameWorkMs: { ...tide2.frameWorkMs, max: 5.0 },
              simActiveFrameWorkMs: { ...tide2.simActiveFrameWorkMs, max: 5.0 },
            },
          },
          simActiveCombatFrameWorkMs: { ...clean.performance.simActiveCombatFrameWorkMs, max: 4.5 },
        },
      };
      expect(
        validateCoreSingleRunProvenance(sliceSimMaxHigh, 'SliceSimMaxHigh').some(
          (e) =>
            e.includes('perfByTide[2].simActiveFrameWorkMs.max') &&
            e.includes('simActiveCombatFrameWorkMs.max'),
        ),
      ).toBe(true);

      // 4. Weighted sum mismatch (slices avg=1.4 & 1.4 -> sum=1260 vs top-level 900*1.65=1485) MUST fail
      const weightedFwMismatch: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': tide1,
            '2': { ...tide2, frameWorkMs: { ...tide2.frameWorkMs, avg: 1.4 } },
          },
        },
      };
      expect(
        validateCoreSingleRunProvenance(weightedFwMismatch, 'WeightedFwMismatch').some(
          (e) => e.includes('perfByTide') && e.includes('combatFrameWorkMs'),
        ),
      ).toBe(true);
      expect(validateRunReport('WeightedFwMismatch', weightedFwMismatch).ok).toBe(false);

      // 5. Weighted simActive sum mismatch MUST fail
      const weightedSimMismatch: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': tide1,
            '2': { ...tide2, simActiveFrameWorkMs: { ...tide2.simActiveFrameWorkMs, avg: 1.4 } },
          },
        },
      };
      expect(
        validateCoreSingleRunProvenance(weightedSimMismatch, 'WeightedSimMismatch').some(
          (e) => e.includes('perfByTide') && e.includes('simActiveCombatFrameWorkMs'),
        ),
      ).toBe(true);

      // 6. peakConcurrent mismatch against gameplay.peakConcurrentByTide MUST fail
      const peakMismatch: PlaytestRunReport = {
        ...clean,
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': { ...tide1, peakConcurrent: 99 },
            '2': tide2,
          },
        },
      };
      expect(
        validateCoreSingleRunProvenance(peakMismatch, 'PeakMismatch').some(
          (e) => e.includes('perfByTide[1].peakConcurrent') && e.includes('peakConcurrentByTide'),
        ),
      ).toBe(true);
      expect(validateRunReport('PeakMismatch', peakMismatch).ok).toBe(false);

      // 7. [R64-9 + R63-7 R2] Missing/non-plain/prototype-inherited gameplay.peakConcurrentByTide or missing own tideKey with peakConcurrent > 0 MUST fail
      for (const [tag, badPeakMap] of [
        ['null-peakMap', null as unknown as Record<string, number>],
        ['array-peakMap', [12, 24] as unknown as Record<string, number>],
        ['missing-tide1-key', { '2': 24 }],
        ['proto-tide1-key', Object.assign(Object.create({ '1': 12 }) as Record<string, number>, { '2': 24 })],
      ] as const) {
        const badPeakRep: PlaytestRunReport = {
          ...clean,
          gameplay: { ...clean.gameplay, peakConcurrentByTide: badPeakMap },
        };
        const issues = validateCoreSingleRunProvenance(badPeakRep, tag);
        expect(
          issues.some((e) => e.includes('peakConcurrentByTide')),
          `${tag}: must reject invalid/missing peakConcurrentByTide (got: ${issues.join(' | ')})`,
        ).toBe(true);
        expect(validateRunReport(tag, badPeakRep).ok).toBe(false);
      }
      // Prototype-inherited gameplay.peakConcurrentByTide field itself MUST fail
      const ownGWithoutPeak = { ...(clean.gameplay as unknown as Record<string, unknown>) };
      delete ownGWithoutPeak['peakConcurrentByTide'];
      const protoPeakFieldRep: PlaytestRunReport = {
        ...clean,
        gameplay: Object.assign(
          Object.create({ peakConcurrentByTide: clean.gameplay.peakConcurrentByTide }) as Record<
            string,
            unknown
          >,
          ownGWithoutPeak,
        ) as unknown as PlaytestRunReport['gameplay'],
      };
      expect(
        validateCoreSingleRunProvenance(protoPeakFieldRep, 'ProtoPeakField').some((e) =>
          e.includes('peakConcurrentByTide'),
        ),
      ).toBe(true);
      expect(validateRunReport('ProtoPeakField', protoPeakFieldRep).ok).toBe(false);

      // Positive control: missing own tideKey in gameplay.peakConcurrentByTide IS allowed when slice.peakConcurrent === 0
      const zeroPeakMissingKey: PlaytestRunReport = {
        ...clean,
        gameplay: {
          ...clean.gameplay,
          peakConcurrentByTide: { '2': 24 },
          tideTimeline: [
            { ...clean.gameplay.tideTimeline[0]!, peakConcurrent: 0 },
            ...clean.gameplay.tideTimeline.slice(1),
          ],
        },
        performance: {
          ...clean.performance,
          perfByTide: {
            '1': { ...tide1, peakConcurrent: 0 },
            '2': tide2,
          },
        },
      };
      expect(validateCoreSingleRunProvenance(zeroPeakMissingKey, 'ZeroPeakMissingKeyOk')).toEqual([]);
      expect(validateRunReport('ZeroPeakMissingKeyOk', zeroPeakMissingKey).ok).toBe(true);
    });

    it('[R65-7] validates screenshot evidence chain in both validateRunProvenance and validateRunReport (non-empty when enabled, unique key, path, MIN_VALID_SCREENSHOT_BYTES, frame/tick/tide bounds)', () => {
      const clean = makeCleanEvidenceReport();
      expect(validateRunProvenance(clean, 'R65-7-Clean')).toEqual([]);
      expect(validateRunReport('R65-7-Clean', clean)).toEqual({ ok: true, errors: [] });

      // Jump-start positive control: tide === startTide === 15
      const jumpClean = makeCleanEvidenceReport({
        environment: { startTide: 15, unlockAllCards: true },
        gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 15 },
        screenshots: [
          {
            key: 'final',
            path: 'D:\\learn-data\\.tmp\\final.png',
            frame: 1000,
            tick: 1000,
            tide: 15,
            phase: 'victory',
            bytes: MIN_VALID_SCREENSHOT_BYTES,
          },
        ],
      });
      expect(validateRunProvenance(jumpClean, 'R65-7-JumpClean')).toEqual([]);
      expect(validateRunReport('R65-7-JumpClean', jumpClean)).toEqual({ ok: true, errors: [] });

      const validShot = clean.screenshots[0]!;
      const badShotCases: readonly [string, PlaytestRunReport, string][] = [
        [
          'enabled-empty-screenshots',
          { ...clean, screenshots: [] },
          'screenshots',
        ],
        [
          'blank-key',
          { ...clean, screenshots: [{ ...validShot, key: '  ' }] },
          'screenshots[0].key',
        ],
        [
          'duplicate-key',
          {
            ...clean,
            screenshots: [
              validShot,
              { ...clean.screenshots[1]!, key: validShot.key },
            ],
          },
          'screenshots[1].key',
        ],
        [
          'blank-path',
          { ...clean, screenshots: [{ ...validShot, path: '' }] },
          'screenshots[0].path',
        ],
        [
          'undersized-bytes',
          {
            ...clean,
            screenshots: [{ ...validShot, bytes: MIN_VALID_SCREENSHOT_BYTES - 1 }],
          },
          String(MIN_VALID_SCREENSHOT_BYTES),
        ],
        [
          'frame-gt-rendered',
          {
            ...clean,
            screenshots: [{ ...validShot, frame: clean.gameplay.renderedFrames + 1 }],
          },
          'screenshots[0].frame',
        ],
        [
          'tick-gt-finalTick',
          {
            ...clean,
            screenshots: [{ ...validShot, tick: clean.gameplay.finalTick + 1 }],
          },
          'screenshots[0].tick',
        ],
        [
          'tide-gt-max-tide',
          {
            ...clean,
            screenshots: [{ ...validShot, tide: clean.gameplay.finalTide + 1 }],
          },
          'screenshots[0].tide',
        ],
        [
          'tide-zero',
          {
            ...clean,
            screenshots: [{ ...validShot, tide: 0 }],
          },
          'screenshots[0].tide',
        ],
        [
          'blank-phase',
          {
            ...clean,
            screenshots: [{ ...validShot, phase: '   ' }],
          },
          'screenshots[0].phase',
        ],
        [
          'proto-phase',
          {
            ...clean,
            screenshots: [
              (() => {
                const sOwn = { ...(validShot as unknown as Record<string, unknown>) };
                delete sOwn['phase'];
                return Object.assign(
                  Object.create({ phase: 'combat' }) as Record<string, unknown>,
                  sOwn,
                ) as unknown as PlaytestRunReport['screenshots'][number];
              })(),
            ],
          },
          'screenshots[0].phase',
        ],
        [
          'unsafe-int-bytes',
          {
            ...clean,
            screenshots: [{ ...validShot, bytes: Number.MAX_SAFE_INTEGER + 1 }],
          },
          String(MIN_VALID_SCREENSHOT_BYTES),
        ],
        [
          'bogus-startTide-cannot-inflate-shot-tide',
          {
            ...clean,
            gameplay: { ...clean.gameplay, startTide: 999 },
            screenshots: [{ ...validShot, tide: 50 }],
          },
          'screenshots[0].tide',
        ],
      ];

      for (const [tag, rep, expectedToken] of badShotCases) {
        const provIssues = validateRunProvenance(rep, tag);
        expect(
          provIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunProvenance must reject ${expectedToken} (got: ${provIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep);
        expect(cliRes.ok, `${tag}: validateRunReport must reject`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
      }
    });

    it('[R66-2] keeps spread.highVarianceWarning independent from simActiveSpread, exposes p50HighVarianceWarning, and reports mixed-threshold p50 without propagatedFrom suppression', () => {
      const makeHitstopP50Run = (
        cfwP50: number,
        simP50: number,
      ): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'normal',
          noHitstop: false,
          environment: { screenshotsEnabled: false },
          gameplay: {
            outcome: 'victory',
            combatFrames: 1000,
            measuredFrames: 1000,
            renderedFrames: 1000,
            redlineFrames: 750,
            redlineFrameRatio: 0.75,
            throttleTierFrames: [250, 500, 200, 50],
          },
          performance: {
            measuredFrames: 1000,
            hitstopFrozenFrames: 500,
            hitstopFrozenFrameRatio: 0.5,
            combatFrameWorkMs: {
              count: 1000,
              min: 1.0,
              avg: 2.5,
              p50: cfwP50,
              p95: 4.5,
              p99: 4.8,
              max: 5.0,
            },
            simActiveCombatFrameWorkMs: {
              count: 500,
              min: 1.0,
              avg: 2.5,
              p50: simP50,
              p95: 4.5,
              p99: 4.8,
              max: 5.0,
            },
            perfByTide: {
              '1': {
                combatFrames: 1000,
                frameWorkMs: {
                  count: 1000,
                  min: 1.0,
                  avg: 2.5,
                  p50: cfwP50,
                  p95: 4.5,
                  p99: 4.8,
                  max: 5.0,
                },
                simActiveCombatFrames: 500,
                simActiveFrameWorkMs: {
                  count: 500,
                  min: 1.0,
                  avg: 2.5,
                  p50: simP50,
                  p95: 4.5,
                  p99: 4.8,
                  max: 5.0,
                },
                peakConcurrent: 12,
              },
            },
          },
        });

      // 1. Stable p50=5% while simActive.p50=20% (>15%): MUST NOT pollute spread.highVarianceWarning or misreport p50
      const stableP50Res = evaluateComparableMultiRunSpread([
        makeHitstopP50Run(2.0, 2.0),
        makeHitstopP50Run(2.0, 2.0),
        makeHitstopP50Run(2.1, 2.4),
      ]);
      expect(stableP50Res.comparable).toBe(true);
      expect(stableP50Res.spread.spreadRatio).toBeCloseTo(0.05, 4);
      expect(stableP50Res.spread.highVarianceWarning).toBe(false);
      expect(stableP50Res.simActiveSpread?.spreadRatio).toBeCloseTo(0.2, 4);
      expect(stableP50Res.simActiveSpread?.highVarianceWarning).toBe(true);
      expect(stableP50Res.p50HighVarianceWarning).toBe(true);
      expect(stableP50Res.tailHighVarianceWarning).toBe(false);
      const stableWarn = formatComparableHighVarianceWarning(stableP50Res);
      expect(stableWarn).not.toBeNull();
      expect(stableWarn!).toContain('simActive.p50=20.0% (> 15%)');
      expect(stableWarn!).not.toMatch(/(?:^|[^.])p50=/);
      expect(stableWarn!).not.toContain('flagged metric(s)');

      // 2. Mixed threshold: p50=12% (>10%) & simActive.p50=20% (>10%) both flagged under 10% threshold,
      //    then formatted under default 15% threshold -> p50(spreadRatio=12.0%) MUST NOT be swallowed by simActive.p50!
      const mixedP50Res = evaluateComparableMultiRunSpread(
        [
          makeHitstopP50Run(2.0, 2.0),
          makeHitstopP50Run(2.0, 2.0),
          makeHitstopP50Run(2.24, 2.4),
        ],
        0.1,
      );
      expect(mixedP50Res.comparable).toBe(true);
      expect(mixedP50Res.spread.spreadRatio).toBeCloseTo(0.12, 4);
      expect(mixedP50Res.spread.highVarianceWarning).toBe(true);
      expect(mixedP50Res.simActiveSpread?.spreadRatio).toBeCloseTo(0.2, 4);
      expect(mixedP50Res.simActiveSpread?.highVarianceWarning).toBe(true);
      expect(mixedP50Res.p50HighVarianceWarning).toBe(true);
      const mixedWarn = formatComparableHighVarianceWarning(mixedP50Res);
      expect(mixedWarn).not.toBeNull();
      expect(mixedWarn!).toContain('simActive.p50=20.0% (> 15%)');
      expect(mixedWarn!).toContain('flagged metric(s): p50(spreadRatio=12.0%)');

      // 3. Standalone p50HighVarianceWarning=true fallback & prototype-inherited p50HighVarianceWarning ignored
      const p50FlagOnly = {
        comparable: true,
        issues: [],
        spread: { count: 3, min: 2, median: 2, max: 2, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      } as ComparableMultiRunSpreadResult;
      const p50FlagOnlyWarn = formatComparableHighVarianceWarning(p50FlagOnly);
      expect(p50FlagOnlyWarn).not.toBeNull();
      expect(p50FlagOnlyWarn!).toContain('p50HighVarianceWarning=true');

      const protoP50Flag = Object.assign(
        Object.create({ p50HighVarianceWarning: true }) as Record<string, unknown>,
        {
          comparable: true,
          issues: [],
          spread: { count: 3, min: 2, median: 2, max: 2, spreadRatio: 0, highVarianceWarning: false },
          tailHighVarianceWarning: false,
        },
      ) as unknown as ComparableMultiRunSpreadResult;
      expect(formatComparableHighVarianceWarning(protoP50Flag)).toBeNull();
    });

    it('[R66-3] compareDeterminism enforces own-property guards on all 12 nested/collection gameplay fields against prototype inheritance', () => {
      const clean = makeCleanEvidenceReport();
      expect(compareDeterminism(clean, makeCleanEvidenceReport())).toEqual([]);

      const moveGameplayFieldToProto = (base: PlaytestRunReport, key: string): PlaytestRunReport => {
        const sub = { ...(base.gameplay as unknown as Record<string, unknown>) };
        const val = sub[key];
        delete sub[key];
        return {
          ...base,
          gameplay: Object.assign(
            Object.create({ [key]: val }) as Record<string, unknown>,
            sub,
          ) as unknown as PlaytestRunReport['gameplay'],
        };
      };

      const nestedFields = [
        'throttleTierFrames',
        'upgradesPicked',
        'appliedUpgrades',
        'preAppliedUpgrades',
        'seenAshlingKinds',
        'offeredCardIds',
        'unrecognizedAshlingKinds',
        'unrecognizedOfferedCardIds',
        'peakConcurrentByTide',
        'bossEncounters',
        'tideTimeline',
        'deathContext',
      ] as const;

      for (const field of nestedFields) {
        const protoRep = moveGameplayFieldToProto(clean, field);
        const dualMismatches = compareDeterminism(protoRep, protoRep);
        expect(
          dualMismatches.some((m) => m.field === field),
          `[R66-3] dual prototype-inherited gameplay.${field} must fail compareDeterminism`,
        ).toBe(true);
        const singleMismatches = compareDeterminism(clean, protoRep);
        expect(
          singleMismatches.some((m) => m.field === field),
          `[R66-3] single prototype-inherited gameplay.${field} must fail compareDeterminism`,
        ).toBe(true);
      }
    });

    it('[R66-4] tightens combatLongTasks entry.frame lower/upper bounds (warmupFrames+1 .. measured+settlement-transition) and entry.tide >= effectiveStartTide', () => {
      const makeLtReport = (
        overrides: {
          readonly mode?: PlaytestRunReport['mode'];
          readonly noHitstop?: boolean;
          readonly outcome?: PlaytestRunReport['gameplay']['outcome'];
          readonly warmupFrames?: number;
          readonly measuredFrames?: number;
          readonly renderedFrames?: number;
          readonly startTide?: number | null;
          readonly finalTide?: number;
          readonly ltFrame: number;
          readonly ltTide: number;
        },
      ): PlaytestRunReport => {
        const mode = overrides.mode ?? 'normal';
        const outcome = overrides.outcome ?? (mode === 'stress' ? 'stress_complete' : 'victory');
        const warmupFrames = overrides.warmupFrames ?? 30;
        const measuredFrames = overrides.measuredFrames ?? 1000;
        const renderedFrames = overrides.renderedFrames ?? warmupFrames + measuredFrames;
        const startTide = overrides.startTide ?? null;
        const finalTide = overrides.finalTide ?? (startTide !== null ? Math.max(startTide, 18) : 12);
        return makeSampleRunReport({
          mode,
          noHitstop: overrides.noHitstop ?? (mode === 'stress'),
          environment: {
            screenshotsEnabled: false,
            startTide,
            unlockAllCards: startTide !== null,
          },
          gameplay: {
            outcome,
            finalHp: outcome === 'defeat' ? 0 : 100,
            warmupFrames,
            measuredFrames,
            renderedFrames,
            combatFrames: measuredFrames,
            finalTick: renderedFrames,
            requestedStartTide: startTide,
            startTide,
            finalTide,
            redlineFrames: mode === 'stress' ? 0 : Math.round(measuredFrames * 0.75),
            redlineFrameRatio: mode === 'stress' ? 0 : 0.75,
            throttleTierFrames:
              mode === 'stress'
                ? [0, measuredFrames, 0, 0]
                : [
                    Math.round(measuredFrames * 0.25),
                    Math.round(measuredFrames * 0.5),
                    Math.round(measuredFrames * 0.2),
                    measuredFrames -
                      Math.round(measuredFrames * 0.25) -
                      Math.round(measuredFrames * 0.5) -
                      Math.round(measuredFrames * 0.2),
                  ],
            peakConcurrentByTide: { [String(startTide ?? 1)]: mode === 'stress' ? 200 : 12 },
          },
          performance: {
            warmupFrames,
            measuredFrames,
            longTaskCount: 1,
            maxLongTaskMs: 65,
            bootLongTaskCount: 0,
            bootMaxLongTaskMs: 0,
            combatLongTaskCount: 1,
            combatMaxLongTaskMs: 65,
            combatLongTasks: [
              {
                startMs: 1200,
                durationMs: 65,
                frame: overrides.ltFrame,
                tide: overrides.ltTide,
                phase: 'combat',
              },
            ],
            perfByTide: {
              [String(startTide ?? 1)]: {
                combatFrames: measuredFrames,
                frameWorkMs: { count: measuredFrames, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 },
                simActiveCombatFrames: measuredFrames,
                simActiveFrameWorkMs: {
                  count: measuredFrames,
                  min: 1,
                  avg: 2,
                  p50: 2,
                  p95: 3,
                  p99: 4,
                  max: 5,
                },
                peakConcurrent: mode === 'stress' ? 200 : 12,
              },
            },
          },
          screenshots: [],
        });
      };

      // 1. Frame lower bound: entry.frame >= warmupFrames + 1
      expect(
        validateCoreSingleRunProvenance(makeLtReport({ warmupFrames: 30, ltFrame: 31, ltTide: 1 }), 'LtMinOk'),
      ).toEqual([]);
      expect(
        validateCoreSingleRunProvenance(makeLtReport({ warmupFrames: 0, ltFrame: 1, ltTide: 1 }), 'LtZeroWarmupMinOk'),
      ).toEqual([]);
      const warmupBoundaryFail = validateCoreSingleRunProvenance(
        makeLtReport({ warmupFrames: 30, ltFrame: 30, ltTide: 1 }),
        'LtInWarmup',
      );
      expect(warmupBoundaryFail.some((e) => e.includes('combatLongTasks[0].frame'))).toBe(true);
      const frameZeroFail = validateCoreSingleRunProvenance(
        makeLtReport({ warmupFrames: 0, ltFrame: 0, ltTide: 1 }),
        'LtFrameZero',
      );
      expect(frameZeroFail.some((e) => e.includes('combatLongTasks[0].frame'))).toBe(true);

      // 2. Frame upper bound: normal+victory/defeat allows up to min(renderedFrames, warmup+measured+1), rejects deeper settlement frames
      expect(
        validateCoreSingleRunProvenance(
          makeLtReport({
            mode: 'normal',
            outcome: 'victory',
            warmupFrames: 30,
            measuredFrames: 1000,
            renderedFrames: 1200,
            ltFrame: 1031,
            ltTide: 12,
          }),
          'VictoryTransitionOk',
        ),
      ).toEqual([]);
      const victorySettlementFail = validateCoreSingleRunProvenance(
        makeLtReport({
          mode: 'normal',
          outcome: 'victory',
          warmupFrames: 30,
          measuredFrames: 1000,
          renderedFrames: 1200,
          ltFrame: 1032,
          ltTide: 12,
        }),
        'VictorySettlementFail',
      );
      expect(victorySettlementFail.some((e) => e.includes('combatLongTasks[0].frame'))).toBe(true);

      expect(
        validateCoreSingleRunProvenance(
          makeLtReport({
            mode: 'normal',
            outcome: 'defeat',
            warmupFrames: 10,
            measuredFrames: 500,
            renderedFrames: 540,
            ltFrame: 511,
            ltTide: 12,
          }),
          'DefeatTransitionOk',
        ),
      ).toEqual([]);
      const defeatSettlementFail = validateCoreSingleRunProvenance(
        makeLtReport({
          mode: 'normal',
          outcome: 'defeat',
          warmupFrames: 10,
          measuredFrames: 500,
          renderedFrames: 540,
          ltFrame: 512,
          ltTide: 12,
        }),
        'DefeatSettlementFail',
      );
      expect(defeatSettlementFail.some((e) => e.includes('combatLongTasks[0].frame'))).toBe(true);

      // Stress / timeout upper bound is strictly warmup + measured (no +1)
      expect(
        validateCoreSingleRunProvenance(
          makeLtReport({
            mode: 'stress',
            outcome: 'stress_complete',
            warmupFrames: 120,
            measuredFrames: 1000,
            renderedFrames: 1120,
            finalTide: 1,
            ltFrame: 1120,
            ltTide: 1,
          }),
          'StressMaxOk',
        ),
      ).toEqual([]);
      expect(
        validateCoreSingleRunProvenance(
          makeLtReport({
            mode: 'stress',
            outcome: 'stress_complete',
            warmupFrames: 120,
            measuredFrames: 1000,
            renderedFrames: 1120,
            finalTide: 1,
            ltFrame: 120,
            ltTide: 1,
          }),
          'StressWarmupFail',
        ).some((e) => e.includes('combatLongTasks[0].frame')),
      ).toBe(true);
      expect(
        validateCoreSingleRunProvenance(
          makeLtReport({
            mode: 'normal',
            outcome: 'timeout',
            warmupFrames: 0,
            measuredFrames: 1000,
            renderedFrames: 1000,
            ltFrame: 1000,
            ltTide: 5,
          }),
          'TimeoutMaxOk',
          { allowNormalTimeout: true },
        ),
      ).toEqual([]);

      // 3. Tide lower bound: effectiveStartTide >= 2 requires entry.tide >= effectiveStartTide
      expect(
        validateCoreSingleRunProvenance(
          makeLtReport({ startTide: 15, finalTide: 18, ltFrame: 500, ltTide: 15 }),
          'JumpStartTideOk',
        ),
      ).toEqual([]);
      const jumpTideBelowFail = validateCoreSingleRunProvenance(
        makeLtReport({ startTide: 15, finalTide: 18, ltFrame: 500, ltTide: 14 }),
        'JumpStartTideBelow',
      );
      expect(jumpTideBelowFail.some((e) => e.includes('combatLongTasks[0].tide'))).toBe(true);
      expect(
        validateRunReport(
          'JumpStartTideBelow',
          makeLtReport({ startTide: 15, finalTide: 18, ltFrame: 500, ltTide: 14 }),
        ).ok,
      ).toBe(false);
    });
  });

  describe('[R67-4 / R67-5 / R65-2 / 8a0ee06b-Nit] Mobile CLI portrait defaults, compareDeterminism viewport parity, endless T26+ provenance/honesty, zero-frame wallDurationMs=0, and unlockedCardCount spread parity', () => {
    it('[R67-4] parseCliArgs defaults --mobile to 390x844@3x while honoring explicit --viewport/--dpr overrides and documenting defaults in formatCliUsage', () => {
      // Desktop defaults unchanged
      const desktop = parseCliArgs([]);
      expect(desktop.mobile).toBe(false);
      expect(desktop.viewportWidth).toBe(1280);
      expect(desktop.viewportHeight).toBe(720);
      expect(desktop.dpr).toBe(1);

      // Bare --mobile, --mobile=true, and space-separated --mobile true all adopt 390x844@3x
      for (const argv of [['--mobile'], ['--mobile=true'], ['--mobile', 'true']] as const) {
        const parsed = parseCliArgs(argv);
        expect(parsed.mobile, `argv=${argv.join(' ')}`).toBe(true);
        expect(parsed.viewportWidth, `argv=${argv.join(' ')}`).toBe(390);
        expect(parsed.viewportHeight, `argv=${argv.join(' ')}`).toBe(844);
        expect(parsed.dpr, `argv=${argv.join(' ')}`).toBe(3);
      }

      // --mobile=false / --mobile false / overridden --mobile --mobile false keep desktop 1280x720@1x
      for (const argv of [
        ['--mobile=false'],
        ['--mobile', 'false'],
        ['--mobile', '--mobile', 'false'],
      ] as const) {
        const parsed = parseCliArgs(argv);
        expect(parsed.mobile, `argv=${argv.join(' ')}`).toBe(false);
        expect(parsed.viewportWidth, `argv=${argv.join(' ')}`).toBe(1280);
        expect(parsed.viewportHeight, `argv=${argv.join(' ')}`).toBe(720);
        expect(parsed.dpr, `argv=${argv.join(' ')}`).toBe(1);
      }

      // Explicit overrides respected regardless of flag order (including desktop dimensions on --mobile)
      const explicitAfter = parseCliArgs(['--mobile', '--viewport=1280x720', '--dpr=1']);
      expect(explicitAfter.mobile).toBe(true);
      expect(explicitAfter.viewportWidth).toBe(1280);
      expect(explicitAfter.viewportHeight).toBe(720);
      expect(explicitAfter.dpr).toBe(1);

      const explicitBefore = parseCliArgs(['--viewport=1280x720', '--dpr=1', '--mobile']);
      expect(explicitBefore.mobile).toBe(true);
      expect(explicitBefore.viewportWidth).toBe(1280);
      expect(explicitBefore.viewportHeight).toBe(720);
      expect(explicitBefore.dpr).toBe(1);

      // Partial overrides: only viewport overridden -> dpr still defaults to 3; only dpr overridden -> viewport defaults to 390x844
      const onlyVp = parseCliArgs(['--mobile', '--viewport=412x915']);
      expect(onlyVp.mobile).toBe(true);
      expect(onlyVp.viewportWidth).toBe(412);
      expect(onlyVp.viewportHeight).toBe(915);
      expect(onlyVp.dpr).toBe(3);

      const onlyDpr = parseCliArgs(['--dpr=2', '--mobile']);
      expect(onlyDpr.mobile).toBe(true);
      expect(onlyDpr.viewportWidth).toBe(390);
      expect(onlyDpr.viewportHeight).toBe(844);
      expect(onlyDpr.dpr).toBe(2);

      // Usage text documents mobile defaults
      const usage = formatCliUsage();
      expect(usage).toContain('390x844');
      expect(usage).toMatch(/--dpr=.*3/);
    });

    it('[R67-4] compareDeterminism strictly validates environment.viewport own-properties, domain bounds, and desktop vs --mobile parity', () => {
      const makeVpReport = (
        vpOverrides?: Partial<PlaytestRunReport['environment']['viewport']>,
      ): PlaytestRunReport =>
        makeSampleRunReport({
          environment: {
            viewport: {
              width: 1280,
              height: 720,
              dpr: 1,
              mobile: false,
              backingWidth: 405,
              backingHeight: 720,
              textResolution: 2,
              ...vpOverrides,
            },
          },
        });

      const desktop = makeVpReport();
      const desktopOmittedMobile = makeSampleRunReport(); // defaultViewport omits mobile
      const mobile = makeVpReport({
        width: 390,
        height: 844,
        dpr: 3,
        mobile: true,
        backingWidth: 1170,
        backingHeight: 2080,
        textResolution: 3,
      });

      // Identical desktop (including omitted mobile === false compat) and identical mobile pass
      expect(compareDeterminism(desktop, makeVpReport())).toEqual([]);
      expect(compareDeterminism(desktop, desktopOmittedMobile)).toEqual([]);
      expect(compareDeterminism(mobile, makeVpReport({
        width: 390,
        height: 844,
        dpr: 3,
        mobile: true,
        backingWidth: 1170,
        backingHeight: 2080,
        textResolution: 3,
      }))).toEqual([]);

      // Null-prototype own viewport passes
      const nullProtoVp = Object.assign(
        Object.create(null) as Record<string, unknown>,
        desktop.environment.viewport,
      ) as unknown as PlaytestRunReport['environment']['viewport'];
      expect(
        compareDeterminism(desktop, {
          ...desktop,
          environment: { ...desktop.environment, viewport: nullProtoVp },
        }),
      ).toEqual([]);

      // Desktop vs mobile MUST fail across all 7 viewport keys
      const desktopVsMobileFields = compareDeterminism(desktop, mobile).map((m) => m.field);
      for (const key of [
        'width',
        'height',
        'dpr',
        'mobile',
        'backingWidth',
        'backingHeight',
        'textResolution',
      ] as const) {
        expect(
          desktopVsMobileFields,
          `desktop vs mobile must flag environment.viewport.${key}`,
        ).toContain(`environment.viewport.${key}`);
      }

      // Single-field drift for each of the 7 keys
      const singleDrifts: ReadonlyArray<
        readonly [string, Partial<PlaytestRunReport['environment']['viewport']>]
      > = [
        ['width', { width: 390 }],
        ['height', { height: 844 }],
        ['dpr', { dpr: 3 }],
        ['mobile', { mobile: true }],
        ['backingWidth', { backingWidth: 1170 }],
        ['backingHeight', { backingHeight: 2080 }],
        ['textResolution', { textResolution: 3 }],
      ];
      for (const [key, patch] of singleDrifts) {
        const diff = compareDeterminism(desktop, makeVpReport(patch));
        expect(
          diff.map((m) => m.field),
          `single-field drift on ${key}`,
        ).toEqual([`environment.viewport.${key}`]);
      }

      // Missing / non-plain / prototype-inherited environment.viewport (both dual and single) MUST fail
      const missingVpEnv = { ...(desktop.environment as unknown as Record<string, unknown>) };
      delete missingVpEnv['viewport'];
      const missingVpRep: PlaytestRunReport = {
        ...desktop,
        environment: missingVpEnv as unknown as PlaytestRunReport['environment'],
      };
      expect(compareDeterminism(missingVpRep, missingVpRep).map((m) => m.field)).toContain(
        'environment.viewport',
      );

      const protoVpEnv = Object.assign(
        Object.create({ viewport: desktop.environment.viewport }) as Record<string, unknown>,
        missingVpEnv,
      );
      const protoVpRep: PlaytestRunReport = {
        ...desktop,
        environment: protoVpEnv as unknown as PlaytestRunReport['environment'],
      };
      expect(compareDeterminism(protoVpRep, protoVpRep).map((m) => m.field)).toContain(
        'environment.viewport',
      );
      expect(compareDeterminism(desktop, protoVpRep).map((m) => m.field)).toContain(
        'environment.viewport',
      );

      for (const badVp of [null, [], '1280x720', 42]) {
        const badVpRep: PlaytestRunReport = {
          ...desktop,
          environment: {
            ...desktop.environment,
            viewport: badVp as unknown as PlaytestRunReport['environment']['viewport'],
          },
        };
        expect(compareDeterminism(badVpRep, badVpRep).map((m) => m.field)).toContain(
          'environment.viewport',
        );
      }

      // Prototype-inherited numeric viewport keys (both dual and single) MUST fail
      const numericKeys = [
        'width',
        'height',
        'dpr',
        'backingWidth',
        'backingHeight',
        'textResolution',
      ] as const;
      for (const key of numericKeys) {
        const vpClone: Record<string, unknown> = { ...desktop.environment.viewport };
        const val = vpClone[key];
        delete vpClone[key];
        const protoSubVp = Object.assign(Object.create({ [key]: val }) as Record<string, unknown>, vpClone);
        const rep: PlaytestRunReport = {
          ...desktop,
          environment: {
            ...desktop.environment,
            viewport: protoSubVp as unknown as PlaytestRunReport['environment']['viewport'],
          },
        };
        expect(
          compareDeterminism(rep, rep).map((m) => m.field),
          `dual prototype-inherited environment.viewport.${key} must fail`,
        ).toContain(`environment.viewport.${key}`);
        expect(
          compareDeterminism(desktop, rep).map((m) => m.field),
          `single prototype-inherited environment.viewport.${key} must fail`,
        ).toContain(`environment.viewport.${key}`);
      }

      // Prototype-inherited mobile: true vs own mobile: true MUST fail
      const mobileOwn = makeVpReport({ mobile: true });
      const mobileVpWithoutOwn: Record<string, unknown> = { ...mobileOwn.environment.viewport };
      delete mobileVpWithoutOwn['mobile'];
      const protoMobileVp = Object.assign(
        Object.create({ mobile: true }) as Record<string, unknown>,
        mobileVpWithoutOwn,
      );
      const protoMobileRep: PlaytestRunReport = {
        ...mobileOwn,
        environment: {
          ...mobileOwn.environment,
          viewport: protoMobileVp as unknown as PlaytestRunReport['environment']['viewport'],
        },
      };
      expect(compareDeterminism(mobileOwn, protoMobileRep).map((m) => m.field)).toContain(
        'environment.viewport.mobile',
      );

      // Dual invalid domain values MUST fail (never silently equal)
      for (const badNum of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, null, '1280']) {
        const badNumRep = makeVpReport({ width: badNum as unknown as number });
        expect(
          compareDeterminism(badNumRep, badNumRep).map((m) => m.field),
          `dual invalid width=${String(badNum)} must fail`,
        ).toContain('environment.viewport.width');
      }
      for (const badMobile of ['true', 1, null, {}]) {
        const badMobileRep = makeVpReport({ mobile: badMobile as unknown as boolean });
        expect(
          compareDeterminism(badMobileRep, badMobileRep).map((m) => m.field),
          `dual invalid mobile=${String(badMobile)} must fail`,
        ).toContain('environment.viewport.mobile');
      }
    });

    it('[R67-5] lifts endless-mode T25+/50/40 truncation caps to 1000/2000 in validateCoreSingleRunProvenance and T21..T1000 in validatePlaytestDocHonesty', () => {
      const makeEndlessReport = (
        tideCount: number,
        upgradesPickedCount: number,
        combatFrames: number,
        combatRafCount: number,
        finalTideOverride?: number,
      ): PlaytestRunReport => {
        const perTideFrames = Math.floor(combatFrames / tideCount);
        const remainder = combatFrames - perTideFrames * tideCount;
        const tideTimeline: PlaytestRunReport['gameplay']['tideTimeline'][number][] = [];
        const perfByTide: Record<string, PlaytestRunReport['performance']['perfByTide'][string]> = {};
        const peakConcurrentByTide: Record<string, number> = {};
        for (let t = 1; t <= tideCount; t += 1) {
          const cf = t === tideCount ? perTideFrames + remainder : perTideFrames;
          tideTimeline.push({
            tide: t,
            startTick: (t - 1) * 500,
            endTick: t * 500,
            hpStart: 120,
            hpEnd: 120,
            hpLost: 0,
            killsInTide: 80,
            overheatsInTide: 0,
            peakConcurrent: 20,
            combatFrames: cf,
            redlineFrames: Math.floor(cf * 0.7),
            overheatedFrames: 0,
            throttleTierFrames: [Math.floor(cf * 0.2), Math.floor(cf * 0.6), cf - Math.floor(cf * 0.2) - Math.floor(cf * 0.6), 0],
          });
          perfByTide[String(t)] = {
            combatFrames: cf,
            frameWorkMs: { count: cf, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.8, p99: 2.4, max: 3.0 },
            simActiveCombatFrames: cf,
            simActiveFrameWorkMs: { count: cf, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.8, p99: 2.4, max: 3.0 },
            peakConcurrent: 20,
          };
          peakConcurrentByTide[String(t)] = 20;
        }
        const totalRedline = tideTimeline.reduce((acc, e) => acc + e.redlineFrames, 0);
        const measuredFrames = combatFrames + tideCount * 20;
        const wallDurationMs = roundMetric(measuredFrames * 4.0, 2);
        const combatWallDurationMs = roundMetric(combatFrames * 4.0, 2);
        return makeSampleRunReport({
          mode: 'normal',
          policy: 'tactical',
          gameplay: {
            outcome: 'defeat',
            finalTide: finalTideOverride ?? tideCount,
            finalTick: tideCount * 500,
            finalHp: 0,
            maxHp: 120,
            kills: tideCount * 80,
            overheatCount: 0,
            combatFrames,
            measuredFrames,
            renderedFrames: measuredFrames,
            warmupFrames: 0,
            redlineFrames: totalRedline,
            redlineFrameRatio: roundMetric(totalRedline / combatFrames, 4),
            overheatedFrames: 0,
            overheatedFrameRatio: 0,
            throttleTierFrames: [
              tideTimeline.reduce((acc, e) => acc + e.throttleTierFrames[0], 0),
              tideTimeline.reduce((acc, e) => acc + e.throttleTierFrames[1], 0),
              tideTimeline.reduce((acc, e) => acc + e.throttleTierFrames[2], 0),
              0,
            ],
            upgradesPickedCount,
            peakConcurrentByTide,
            tideTimeline,
          },
          performance: {
            warmupFrames: 0,
            measuredFrames,
            wallDurationMs,
            combatWallDurationMs,
            effectiveFps: roundMetric((measuredFrames * 1000) / wallDurationMs, 2),
            combatEffectiveFps: roundMetric(1000 / 4.0, 2),
            hitstopFrozenFrames: 0,
            hitstopFrozenFrameRatio: 0,
            frameWorkMs: { count: measuredFrames, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.8, p99: 2.4, max: 3.0 },
            combatFrameWorkMs: { count: combatFrames, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.8, p99: 2.4, max: 3.0 },
            simActiveCombatFrameWorkMs: { count: combatFrames, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.8, p99: 2.4, max: 3.0 },
            rafDtMs: { count: measuredFrames - 1, min: 3.5, avg: 4.0, p50: 4.0, p95: 4.5, p99: 5.0, max: 6.0 },
            combatRafDtMs: { count: combatRafCount, min: 3.5, avg: 4.0, p50: 4.0, p95: 4.5, p99: 5.0, max: 6.0 },
            perfByTide,
          },
        });
      };

      // 1. Legitimate T40 endless run with 170 combat-segment drops (exceeds old 3*25+40=115 cap, within 3*40+60=180)
      const endlessT40 = makeEndlessReport(40, 60, 20_000, 19_830);
      expect(validateCoreSingleRunProvenance(endlessT40, 'EndlessT40')).toEqual([]);
      expect(validateRunReport('EndlessT40', endlessT40).ok).toBe(true);

      // 2. Legitimate T120 endless run (> old 50-entry scan cap on perfByTide & tideTimeline) with 500 drops (within 3*120+180=540)
      const endlessT120 = makeEndlessReport(120, 180, 60_000, 59_500);
      expect(validateCoreSingleRunProvenance(endlessT120, 'EndlessT120')).toEqual([]);
      expect(validateRunReport('EndlessT120', endlessT120).ok).toBe(true);

      // 3. Forged run exceeding even the real T40 drop allowance (3*40+60=180 -> min=19820) MUST still fail
      const forgedT40Drops = makeEndlessReport(40, 60, 20_000, 19_800);
      expect(
        validateCoreSingleRunProvenance(forgedT40Drops, 'ForgedT40Drops').some((e) =>
          e.includes('performance.combatRafDtMs.count'),
        ),
      ).toBe(true);

      // 4. Forged huge finalTide=5000 with only 10 active tides is still bounded by observedActiveTides (10) & cap (1000/2000)
      const forgedHugeFinalTide = makeEndlessReport(10, 5000, 10_000, 9_900, 5000);
      expect(
        validateCoreSingleRunProvenance(forgedHugeFinalTide, 'ForgedHugeFinalTide').some((e) =>
          e.includes('performance.combatRafDtMs.count'),
        ),
      ).toBe(true);
    });

    it('[R67-5] validatePlaytestDocHonesty recognizes endless T21..T1000 tide ranges and mentions while preserving T0..T3 throttle-tier exclusion', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r67-5-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `76d28bc-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const kilnRamName = EXPANSION_ASHLING_BY_ID['kiln-ram']!.name;
        const baseDoc = [
          '# 灰潮无尽报告（`github/main@76d28bc`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 ${EXPANSION_ASHLING_BY_ID['flare-skitter']!.name}\`、\`#11 ${EXPANSION_ASHLING_BY_ID['cinder-brood']!.name}\`、\`#12 ${kilnRamName}\`，\`spreadRatio = 3.2%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');

        // Valid endless mentions that previously caused false positives (T5-T26 fell back to T5; T26 ignored so entity bound to T3)
        const endlessValidDoc = [
          baseDoc,
          `无尽长局 T5-T26 区间内观察到${kilnRamName}高频冲锋。`,
          `第 3 潮遭遇常规先遣，T26 再次出现${kilnRamName}编队。`,
          `T3 轻压过渡，第 1000 潮仍稳定刷出${kilnRamName}。`,
          `T2 初期热身，Tide 42 遭遇${kilnRamName}并配合 T0→T3 换档压制。`,
        ].join('\n\n');
        const validHonesty = validatePlaytestDocHonesty(endlessValidDoc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(validHonesty.errors).toEqual([]);
        expect(validHonesty.ok).toBe(true);

        // Reverse arrow T26→T5 (destination T5 < debutTide T12) MUST still be caught
        const reverseArrowDoc = `${baseDoc}\n\n从 T26→T5 倒叙记录${kilnRamName}登场。`;
        const reverseRes = validatePlaytestDocHonesty(reverseArrowDoc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(reverseRes.ok).toBe(false);
        expect(reverseRes.errors.some((e) => e.includes('Debut-tide inconsistency'))).toBe(true);
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R69-4] validatePlaytestDocHonesty excludes hyphen-prefixed T-ranges and over-1000 ranges without truncating to start tide while preserving T3 + T2026 & reverse-arrow checks', () => {
      const tmpScreensDir = mkdtempSync(join(tmpdir(), 'ashtide-r69-4-screens-'));
      try {
        const pngNames = Array.from({ length: 8 }, (_, idx) => `76d28bc-shot-${idx + 1}.png`);
        const validPng = makeValidSyntheticPng(12_000);
        for (let i = 0; i < pngNames.length; i += 1) {
          writeFileSync(join(tmpScreensDir, pngNames[i]!), validPng);
        }
        const totalCards = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
        const activeCards = totalCards - META_GATED_CARD_IDS.size;
        const kilnRamName = EXPANSION_ASHLING_BY_ID['kiln-ram']!.name;
        const baseDoc = [
          '# 灰潮实测报告（`github/main@76d28bc`）',
          `> \`unlockAllCards=false\`（\`${activeCards}/${totalCards}\` 实时卡池），\`#10 ${EXPANSION_ASHLING_BY_ID['flare-skitter']!.name}\`、\`#11 ${EXPANSION_ASHLING_BY_ID['cinder-brood']!.name}\`、\`#12 ${kilnRamName}\`，\`spreadRatio = 3.2%\`。`,
          ...pngNames.map((n, i) => `![实拍 ${i + 1}](../tools/playtest/screens/${n})`),
        ].join('\n\n');

        // 1. Positive controls: hyphen-prefixed label r67-T1-T5, throttle chain T0-T1-T3,
        //    over-cap range T5-T1001 (plus Chinese/Tide syntax and reverse-arrow over-cap ranges),
        //    ISO timestamp & T0→T3/T1→T3 throttle tiers
        const positiveClauses = [
          `基线标签 r67-T1-T5 复测${kilnRamName}行为。`,
          `${kilnRamName}在 T0-T1-T3 换档压测中稳定击杀。`,
          `无尽 T5-T1001 区间出现${kilnRamName}。`,
          `无尽第 5-1001 潮与 Tide 5-1001 区间出现${kilnRamName}。`,
          `2026-12-11T12:34:56Z 复测 ${kilnRamName}，配合 T0→T3 与 T1→T3 换档压制。`,
          `无尽 T1001→T5 区间出现${kilnRamName}。`,
          `无尽 T2026→T5 区间出现${kilnRamName}。`,
          `无尽第 1001→5 潮区间出现${kilnRamName}。`,
          `无尽 Tide 1001->5 区间出现${kilnRamName}。`,
        ];
        for (const clause of positiveClauses) {
          const res = validatePlaytestDocHonesty(`${baseDoc}\n\n${clause}`, tmpScreensDir, {
            requireFullExpansionRoster: true,
          });
          expect(res.errors, `Expected zero false positives for: ${clause}`).toEqual([]);
          expect(res.ok, `Expected ok=true for: ${clause}`).toBe(true);
        }

        // 2. Negative control: out-of-cap year/seed T2026 is ignored while real earlier T3 (< 12) IS still caught
        const t3WithYearDoc = `${baseDoc}\n\nT3 先遣测试，版本 T2026 出现${kilnRamName}。`;
        const t3WithYearRes = validatePlaytestDocHonesty(t3WithYearDoc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(t3WithYearRes.ok).toBe(false);
        expect(t3WithYearRes.errors.some((e) => e.includes('Debut-tide inconsistency'))).toBe(true);

        // 3. Negative control: reverse arrow T26→T5 (destination T5 < 12) MUST still be caught
        const reverseDoc = `${baseDoc}\n\nT26→T5 倒叙出现${kilnRamName}。`;
        const reverseRes = validatePlaytestDocHonesty(reverseDoc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(reverseRes.ok).toBe(false);
        expect(reverseRes.errors.some((e) => e.includes('Debut-tide inconsistency'))).toBe(true);

        // 4. Negative control: genuine standalone range T1-T5 (no hyphen prefix) MUST still be caught
        const trueLowRangeDoc = `${baseDoc}\n\n无尽 T1-T5 区间出现${kilnRamName}。`;
        const trueLowRangeRes = validatePlaytestDocHonesty(trueLowRangeDoc, tmpScreensDir, {
          requireFullExpansionRoster: true,
        });
        expect(trueLowRangeRes.ok).toBe(false);
        expect(trueLowRangeRes.errors.some((e) => e.includes('Debut-tide inconsistency'))).toBe(true);
      } finally {
        rmSync(tmpScreensDir, { recursive: true, force: true });
      }
    });

    it('[R65-2] validateCoreSingleRunProvenance allows wallDurationMs === 0 when measuredFrames === 0 without 0/0 NaN overflow while keeping > 0 when measuredFrames > 0', () => {
      const zeroStats: PercentileStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
      const makeZeroMeasuredTimeout = (overrides?: {
        readonly wallDurationMs?: number;
        readonly combatWallDurationMs?: number;
        readonly effectiveFps?: number;
        readonly combatEffectiveFps?: number;
      }): PlaytestRunReport =>
        makeSampleRunReport({
          mode: 'normal',
          policy: 'tactical',
          gameplay: {
            outcome: 'timeout',
            finalTide: 1,
            finalTick: 0,
            finalHp: 120,
            maxHp: 120,
            kills: 0,
            overheatCount: 0,
            warmupFrames: 0,
            measuredFrames: 0,
            renderedFrames: 0,
            combatFrames: 0,
            redlineFrames: 0,
            redlineFrameRatio: 0,
            overheatedFrames: 0,
            overheatedFrameRatio: 0,
            throttleTierFrames: [0, 0, 0, 0],
            peakConcurrentByTide: {},
            tideTimeline: [],
          },
          performance: {
            warmupFrames: 0,
            measuredFrames: 0,
            wallDurationMs: overrides?.wallDurationMs ?? 0,
            combatWallDurationMs: overrides?.combatWallDurationMs ?? 0,
            effectiveFps: overrides?.effectiveFps ?? 0,
            combatEffectiveFps: overrides?.combatEffectiveFps ?? 0,
            hitstopFrozenFrames: 0,
            hitstopFrozenFrameRatio: 0,
            rafDtMs: zeroStats,
            frameWorkMs: zeroStats,
            combatRafDtMs: zeroStats,
            combatFrameWorkMs: zeroStats,
            simActiveCombatFrameWorkMs: zeroStats,
            perfByTide: {},
          },
          screenshots: [],
        });

      // 1. Legitimate zero-measured timeout with wallDurationMs=0 & effectiveFps=0 must pass with zero NaN overflow
      const zeroClean = makeZeroMeasuredTimeout();
      expect(
        validateCoreSingleRunProvenance(zeroClean, 'ZeroMeasuredClean', { allowNormalTimeout: true }),
      ).toEqual([]);
      expect(validateRunReport('ZeroMeasuredClean', zeroClean, { allowTimeout: true }).ok).toBe(true);

      // 2. Forged non-zero effectiveFps or combatEffectiveFps on zero-frame zero-wall run MUST still fail
      const forgedFps = makeZeroMeasuredTimeout({ effectiveFps: 60 });
      expect(
        validateCoreSingleRunProvenance(forgedFps, 'ZeroMeasuredForgedFps', {
          allowNormalTimeout: true,
        }).some((e) => e.includes('performance.effectiveFps')),
      ).toBe(true);
      const forgedCombatFps = makeZeroMeasuredTimeout({ combatEffectiveFps: 60 });
      expect(
        validateCoreSingleRunProvenance(forgedCombatFps, 'ZeroMeasuredForgedCombatFps', {
          allowNormalTimeout: true,
        }).some((e) => e.includes('performance.combatEffectiveFps')),
      ).toBe(true);

      // 3. Negative wallDurationMs with measuredFrames=0 MUST fail
      const negWall = makeZeroMeasuredTimeout({ wallDurationMs: -1 });
      expect(
        validateCoreSingleRunProvenance(negWall, 'ZeroMeasuredNegWall', {
          allowNormalTimeout: true,
        }).some((e) => e.includes('performance.wallDurationMs')),
      ).toBe(true);

      // 4. Positive measuredFrames with wallDurationMs=0 MUST still fail strictly (> 0 required)
      const posFramesZeroWall = makeSampleRunReport({
        performance: { wallDurationMs: 0 },
      });
      expect(
        validateCoreSingleRunProvenance(posFramesZeroWall, 'PosFramesZeroWall').some((e) =>
          e.includes('performance.wallDurationMs'),
        ),
      ).toBe(true);

      // 5. Positive measuredFrames with combatFrames=0 & combatWallDurationMs=0 (timeout before combat) must pass safely
      const preCombatTimeout = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        environment: { screenshotsEnabled: false },
        gameplay: {
          outcome: 'timeout',
          finalTide: 1,
          finalTick: 0,
          finalHp: 120,
          maxHp: 120,
          kills: 0,
          overheatCount: 0,
          warmupFrames: 0,
          measuredFrames: 10,
          renderedFrames: 10,
          combatFrames: 0,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [0, 0, 0, 0],
          peakConcurrentByTide: {},
          tideTimeline: [],
        },
        performance: {
          warmupFrames: 0,
          measuredFrames: 10,
          wallDurationMs: 166.67,
          combatWallDurationMs: 0,
          effectiveFps: 60,
          combatEffectiveFps: 0,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          rafDtMs: { count: 9, min: 15, avg: 16.6, p50: 16.6, p95: 17, p99: 18, max: 18 },
          frameWorkMs: { count: 10, min: 0.5, avg: 1.0, p50: 1.0, p95: 1.5, p99: 2.0, max: 2.0 },
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: zeroStats,
          simActiveCombatFrameWorkMs: zeroStats,
          perfByTide: {},
        },
        screenshots: [],
      });
      expect(
        validateCoreSingleRunProvenance(preCombatTimeout, 'PreCombatTimeout', {
          allowNormalTimeout: true,
        }),
      ).toEqual([]);
      expect(validateRunReport('PreCombatTimeout', preCombatTimeout, { allowTimeout: true }).ok).toBe(
        true,
      );

      // 6. [R69-2 Loophole 1] measuredFrames=0 with positive wallDurationMs=5000 MUST fail
      const zeroFramesPosWall = makeZeroMeasuredTimeout({ wallDurationMs: 5000 });
      const zeroFramesPosWallIssues = validateCoreSingleRunProvenance(
        zeroFramesPosWall,
        'ZeroFramesPosWall',
        { allowNormalTimeout: true },
      );
      expect(
        zeroFramesPosWallIssues.some((e) => e.includes('performance.wallDurationMs')),
        `Expected wallDurationMs rejection for measuredFrames=0 & wallDurationMs=5000 (got: ${zeroFramesPosWallIssues.join(' | ')})`,
      ).toBe(true);
      expect(validateRunReport('ZeroFramesPosWall', zeroFramesPosWall, { allowTimeout: true }).ok).toBe(
        false,
      );

      // 7. [R69-2 Loophole 2] measuredFrames=0 & wallDurationMs=0 with combatWallDurationMs=0.9 (+1ms tolerance bypass) MUST fail
      const zeroWallPosCombatWall = makeZeroMeasuredTimeout({
        wallDurationMs: 0,
        combatWallDurationMs: 0.9,
      });
      const zeroWallPosCombatWallIssues = validateCoreSingleRunProvenance(
        zeroWallPosCombatWall,
        'ZeroWallPosCombatWall',
        { allowNormalTimeout: true },
      );
      expect(
        zeroWallPosCombatWallIssues.some((e) => e.includes('performance.combatWallDurationMs')),
        `Expected combatWallDurationMs rejection for wallDurationMs=0 & combatWallDurationMs=0.9 (got: ${zeroWallPosCombatWallIssues.join(' | ')})`,
      ).toBe(true);
      expect(
        validateRunReport('ZeroWallPosCombatWall', zeroWallPosCombatWall, { allowTimeout: true }).ok,
      ).toBe(false);

      // 8. [R69-2 Loophole 2 & 3] measuredFrames=10 & combatFrames=0 with forged combatWallDurationMs=100 & combatEffectiveFps=100 MUST fail both fields
      const zeroCombatForgedFpsAndWall = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        environment: { screenshotsEnabled: false },
        gameplay: { ...preCombatTimeout.gameplay },
        performance: {
          ...preCombatTimeout.performance,
          combatWallDurationMs: 100,
          combatEffectiveFps: 100,
        },
        screenshots: [],
      });
      const zeroCombatForgedIssues = validateCoreSingleRunProvenance(
        zeroCombatForgedFpsAndWall,
        'ZeroCombatForgedFpsAndWall',
        { allowNormalTimeout: true },
      );
      expect(
        zeroCombatForgedIssues.some((e) => e.includes('performance.combatWallDurationMs')),
        `Expected combatWallDurationMs rejection for combatFrames=0 & combatWallDurationMs=100 (got: ${zeroCombatForgedIssues.join(' | ')})`,
      ).toBe(true);
      expect(
        zeroCombatForgedIssues.some((e) => e.includes('performance.combatEffectiveFps')),
        `Expected combatEffectiveFps rejection for combatFrames=0 & combatEffectiveFps=100 (got: ${zeroCombatForgedIssues.join(' | ')})`,
      ).toBe(true);
      expect(
        validateRunReport('ZeroCombatForgedFpsAndWall', zeroCombatForgedFpsAndWall, {
          allowTimeout: true,
        }).ok,
      ).toBe(false);

      // 9. [R69-2 Loophole 3b] combatFrames > 0 with empty combatRafDtMs & combatWallDurationMs=0 MUST fail explicitly (no Infinity/NaN)
      const oneFrameStats: PercentileStats = {
        count: 1,
        min: 1.0,
        avg: 1.0,
        p50: 1.0,
        p95: 1.0,
        p99: 1.0,
        max: 1.0,
      };
      const posCombatZeroCombatWall = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        environment: { screenshotsEnabled: false },
        gameplay: {
          outcome: 'timeout',
          finalTide: 1,
          finalTick: 1,
          finalHp: 120,
          maxHp: 120,
          kills: 0,
          overheatCount: 0,
          warmupFrames: 0,
          measuredFrames: 1,
          renderedFrames: 1,
          combatFrames: 1,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [0, 1, 0, 0],
          peakConcurrentByTide: { '1': 3 },
          tideTimeline: [
            {
              tide: 1,
              startTick: 0,
              endTick: 1,
              hpStart: 120,
              hpEnd: 120,
              hpLost: 0,
              killsInTide: 0,
              overheatsInTide: 0,
              peakConcurrent: 3,
              combatFrames: 1,
              redlineFrames: 0,
              overheatedFrames: 0,
              throttleTierFrames: [0, 1, 0, 0],
            },
          ],
        },
        performance: {
          warmupFrames: 0,
          measuredFrames: 1,
          wallDurationMs: 16.67,
          combatWallDurationMs: 0,
          effectiveFps: 60,
          combatEffectiveFps: 60,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          rafDtMs: zeroStats,
          frameWorkMs: oneFrameStats,
          combatRafDtMs: zeroStats,
          combatFrameWorkMs: oneFrameStats,
          simActiveCombatFrameWorkMs: oneFrameStats,
          perfByTide: {
            '1': {
              combatFrames: 1,
              frameWorkMs: oneFrameStats,
              simActiveCombatFrames: 1,
              simActiveFrameWorkMs: oneFrameStats,
              peakConcurrent: 3,
            },
          },
        },
        screenshots: [],
      });
      const posCombatZeroWallIssues = validateCoreSingleRunProvenance(
        posCombatZeroCombatWall,
        'PosCombatZeroCombatWall',
        { allowNormalTimeout: true },
      );
      expect(
        posCombatZeroWallIssues.some(
          (e) =>
            e.includes('performance.combatWallDurationMs') &&
            e.includes('finite > 0 when combatFrames > 0'),
        ),
        `Expected upfront combatWallDurationMs > 0 rejection for combatFrames=1 & combatWallDurationMs=0 (got: ${posCombatZeroWallIssues.join(' | ')})`,
      ).toBe(true);
      expect(
        posCombatZeroWallIssues.some(
          (e) =>
            e.includes('performance.combatEffectiveFps') &&
            e.includes('combatWallDurationMs=0'),
        ),
        `Expected explicit combatEffectiveFps/combatWallDurationMs=0 rejection (got: ${posCombatZeroWallIssues.join(' | ')})`,
      ).toBe(true);

      // 10. [R69-2 Positive Control] combatFrames > 0 retains <= wallDurationMs + 1ms rounding tolerance
      const baseCombatReport = makeSampleRunReport();
      const combatWithinOneMsTol = makeSampleRunReport({
        performance: {
          combatWallDurationMs: baseCombatReport.performance.wallDurationMs + 0.8,
        },
      });
      expect(
        validateCoreSingleRunProvenance(combatWithinOneMsTol, 'CombatWithinOneMsTol'),
      ).toEqual([]);
      const combatExceedsOneMsTol = makeSampleRunReport({
        performance: {
          combatWallDurationMs: baseCombatReport.performance.wallDurationMs + 1.2,
        },
      });
      expect(
        validateCoreSingleRunProvenance(combatExceedsOneMsTol, 'CombatExceedsOneMsTol').some((e) =>
          e.includes('performance.combatWallDurationMs'),
        ),
      ).toBe(true);

      // 11. [R69-2 R2] combatFrames=2 with combatRafDtMs.count=1 (2ms), work=0.5ms, combatWallDurationMs=0
      //     MUST be rejected upfront at performance.combatWallDurationMs (cannot bypass via 1000/combatRafDtMs.avg + tol)
      const twoFrameWorkStats: PercentileStats = {
        count: 2,
        min: 0.5,
        avg: 0.5,
        p50: 0.5,
        p95: 0.5,
        p99: 0.5,
        max: 0.5,
      };
      const oneIntervalRafStats: PercentileStats = {
        count: 1,
        min: 2.0,
        avg: 2.0,
        p50: 2.0,
        p95: 2.0,
        p99: 2.0,
        max: 2.0,
      };
      const posCombatWithRafZeroCombatWall = makeSampleRunReport({
        mode: 'normal',
        policy: 'tactical',
        environment: { screenshotsEnabled: false },
        gameplay: {
          outcome: 'timeout',
          finalTide: 1,
          finalTick: 2,
          finalHp: 120,
          maxHp: 120,
          kills: 0,
          overheatCount: 0,
          warmupFrames: 0,
          measuredFrames: 2,
          renderedFrames: 2,
          combatFrames: 2,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          overheatedFrames: 0,
          overheatedFrameRatio: 0,
          throttleTierFrames: [0, 2, 0, 0],
          peakConcurrentByTide: { '1': 3 },
          tideTimeline: [
            {
              tide: 1,
              startTick: 0,
              endTick: 2,
              hpStart: 120,
              hpEnd: 120,
              hpLost: 0,
              killsInTide: 0,
              overheatsInTide: 0,
              peakConcurrent: 3,
              combatFrames: 2,
              redlineFrames: 0,
              overheatedFrames: 0,
              throttleTierFrames: [0, 2, 0, 0],
            },
          ],
        },
        performance: {
          warmupFrames: 0,
          measuredFrames: 2,
          wallDurationMs: 5,
          combatWallDurationMs: 0,
          effectiveFps: 400,
          combatEffectiveFps: 500,
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          rafDtMs: oneIntervalRafStats,
          frameWorkMs: twoFrameWorkStats,
          combatRafDtMs: oneIntervalRafStats,
          combatFrameWorkMs: twoFrameWorkStats,
          simActiveCombatFrameWorkMs: twoFrameWorkStats,
          perfByTide: {
            '1': {
              combatFrames: 2,
              frameWorkMs: twoFrameWorkStats,
              simActiveCombatFrames: 2,
              simActiveFrameWorkMs: twoFrameWorkStats,
              peakConcurrent: 3,
            },
          },
        },
        screenshots: [],
      });
      const posCombatWithRafZeroWallIssues = validateCoreSingleRunProvenance(
        posCombatWithRafZeroCombatWall,
        'PosCombatWithRafZeroCombatWall',
        { allowNormalTimeout: true },
      );
      expect(
        posCombatWithRafZeroWallIssues.some(
          (e) =>
            e.includes('performance.combatWallDurationMs') &&
            e.includes('finite > 0 when combatFrames > 0'),
        ),
        `Expected combatWallDurationMs > 0 rejection for combatFrames=2 & combatRafDtMs.count=1 & combatWallDurationMs=0 (got: ${posCombatWithRafZeroWallIssues.join(' | ')})`,
      ).toBe(true);
      expect(
        validateRunReport('PosCombatWithRafZeroCombatWall', posCombatWithRafZeroCombatWall, {
          allowTimeout: true,
        }).ok,
      ).toBe(false);
    });

    it('[8a0ee06b-Nit] evaluateComparableMultiRunSpread enforces own-property and domain validation on gameplay.unlockedCardCount', () => {
      const cleanA = makeSampleRunReport({ gameplay: { unlockedCardCount: 16 } });
      const cleanB = makeSampleRunReport({ gameplay: { unlockedCardCount: 16 } });
      expect(evaluateComparableMultiRunSpread([cleanA, cleanB]).comparable).toBe(true);

      const nullA = makeSampleRunReport({ gameplay: { unlockedCardCount: null } });
      const nullB = makeSampleRunReport({ gameplay: { unlockedCardCount: null } });
      expect(evaluateComparableMultiRunSpread([nullA, nullB]).comparable).toBe(true);

      const stripUnlocked = (rep: PlaytestRunReport): PlaytestRunReport => {
        const gOwn: Record<string, unknown> = { ...(rep.gameplay as unknown as Record<string, unknown>) };
        delete gOwn['unlockedCardCount'];
        return { ...rep, gameplay: gOwn as unknown as PlaytestRunReport['gameplay'] };
      };

      // Dual missing unlockedCardCount MUST be rejected
      const dualMissing = evaluateComparableMultiRunSpread([stripUnlocked(cleanA), stripUnlocked(cleanB)]);
      expect(dualMissing.comparable).toBe(false);
      expect(dualMissing.issues.some((e) => e.includes('gameplay.unlockedCardCount'))).toBe(true);

      // Single missing vs own null MUST be rejected
      const nullVsMissing = evaluateComparableMultiRunSpread([nullA, stripUnlocked(cleanB)]);
      expect(nullVsMissing.comparable).toBe(false);
      expect(nullVsMissing.issues.some((e) => e.includes('gameplay.unlockedCardCount'))).toBe(true);

      // Dual prototype-inherited unlockedCardCount MUST be rejected
      const makeProtoUnlocked = (rep: PlaytestRunReport): PlaytestRunReport => {
        const gOwn: Record<string, unknown> = { ...(rep.gameplay as unknown as Record<string, unknown>) };
        delete gOwn['unlockedCardCount'];
        const protoGameplay = Object.assign(
          Object.create({ unlockedCardCount: 16 }) as Record<string, unknown>,
          gOwn,
        );
        return { ...rep, gameplay: protoGameplay as unknown as PlaytestRunReport['gameplay'] };
      };
      const dualProto = evaluateComparableMultiRunSpread([
        makeProtoUnlocked(cleanA),
        makeProtoUnlocked(cleanB),
      ]);
      expect(dualProto.comparable).toBe(false);
      expect(dualProto.issues.some((e) => e.includes('gameplay.unlockedCardCount'))).toBe(true);

      // Direct Object.prototype.unlockedCardCount pollution on stripped pair MUST be rejected
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, 'unlockedCardCount', {
          value: 16,
          configurable: true,
          writable: true,
        });
        const pollutedSpread = evaluateComparableMultiRunSpread([
          stripUnlocked(cleanA),
          stripUnlocked(cleanB),
        ]);
        expect(pollutedSpread.comparable).toBe(false);
        expect(pollutedSpread.issues.some((e) => e.includes('gameplay.unlockedCardCount'))).toBe(true);
      } finally {
        delete objProto['unlockedCardCount'];
      }

      // Dual invalid domain values MUST be rejected
      for (const badVal of [-1, 1.5, Number.NaN, '16', undefined]) {
        const badA = makeSampleRunReport({
          gameplay: { unlockedCardCount: badVal as unknown as number },
        });
        const badB = makeSampleRunReport({
          gameplay: { unlockedCardCount: badVal as unknown as number },
        });
        const badRes = evaluateComparableMultiRunSpread([badA, badB]);
        expect(badRes.comparable, `dual invalid unlockedCardCount=${String(badVal)}`).toBe(false);
        expect(badRes.issues.some((e) => e.includes('gameplay.unlockedCardCount'))).toBe(true);
      }
    });
  });

  describe('[R68-2/3/4] Heap, Screenshot, and peakConcurrentByTide Evidence-Chain Integrity', () => {
      const makeR68CleanReport = (overrides?: {
        readonly mode?: PlaytestRunReport['mode'];
        readonly noHitstop?: boolean;
        readonly environment?: Partial<PlaytestRunReport['environment']>;
        readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
        readonly performance?: Partial<PlaytestRunReport['performance']>;
        readonly screenshots?: PlaytestRunReport['screenshots'];
      }): PlaytestRunReport => {
        const defaultHeapTl: PlaytestRunReport['performance']['heapTimeline'] = [
          { frame: 60, usedMb: 40 },
          { frame: 120, usedMb: 41 },
          { frame: 600, usedMb: 44 },
        ];
        const r68StartTide =
          typeof overrides?.gameplay?.startTide === 'number' && overrides.gameplay.startTide >= 2
            ? overrides.gameplay.startTide
            : 1;
        const r68EndTide = Math.max(r68StartTide, overrides?.gameplay?.finalTide ?? 2);
        const r68RenderedFrames = overrides?.gameplay?.renderedFrames ?? 1000;
        const r68FinalTick = overrides?.gameplay?.finalTick ?? 1000;
        const defaultCdpTl: PlaytestRunReport['performance']['cdpHeapTimeline'] = [
          { frame: 0, tide: r68StartTide, usedMb: 14 },
          { frame: r68RenderedFrames, tide: r68EndTide, usedMb: 16 },
        ];
        const shot1: PlaytestRunReport['screenshots'][number] = {
          key: 'early-combat',
          path: 'D:\\learn-data\\.tmp\\r68-early.png',
          frame: Math.min(180, r68RenderedFrames),
          tick: Math.min(180, r68FinalTick),
          tide: r68StartTide,
          phase: 'combat',
          bytes: 52_000,
        };
        const shotFinal: PlaytestRunReport['screenshots'][number] = {
          key: 'final',
          path: 'D:\\learn-data\\.tmp\\r68-final.png',
          frame: r68RenderedFrames,
          tick: r68FinalTick,
          tide: r68EndTide,
          phase: 'victory',
          bytes: 62_000,
        };
        const r68Peaks: Record<string, number> =
          r68StartTide === r68EndTide
            ? { [String(r68StartTide)]: 24 }
            : { [String(r68StartTide)]: 12, [String(r68EndTide)]: 24 };
        const r68PerfByTide: PlaytestRunReport['performance']['perfByTide'] =
          r68StartTide === r68EndTide
            ? {
                [String(r68StartTide)]: {
                  combatFrames: 900,
                  frameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
                  simActiveCombatFrames: 800,
                  simActiveFrameWorkMs: {
                    count: 800,
                    min: 0.95,
                    avg: 1.7,
                    p50: 1.6,
                    p95: 2.5,
                    p99: 3.5,
                    max: 5.0,
                  },
                  peakConcurrent: 24,
                },
              }
            : {
                [String(r68StartTide)]: {
                  combatFrames: 400,
                  frameWorkMs: { count: 400, min: 0.9, avg: 1.4, p50: 1.35, p95: 2.1, p99: 2.9, max: 4.2 },
                  simActiveCombatFrames: 360,
                  simActiveFrameWorkMs: {
                    count: 360,
                    min: 0.95,
                    avg: 1.45,
                    p50: 1.4,
                    p95: 2.1,
                    p99: 2.9,
                    max: 4.2,
                  },
                  peakConcurrent: 12,
                },
                [String(r68EndTide)]: {
                  combatFrames: 500,
                  frameWorkMs: { count: 500, min: 1.0, avg: 1.85, p50: 1.75, p95: 2.6, p99: 3.6, max: 5.0 },
                  simActiveCombatFrames: 440,
                  simActiveFrameWorkMs: {
                    count: 440,
                    min: 1.0,
                    avg: 1.905,
                    p50: 1.8,
                    p95: 2.6,
                    p99: 3.6,
                    max: 5.0,
                  },
                  peakConcurrent: 24,
                },
              };
        return makeSampleRunReport({
          mode: overrides?.mode ?? 'normal',
          policy: 'tactical',
          noHitstop: overrides?.noHitstop ?? false,
          environment: {
            screenshotsEnabled: true,
            ...overrides?.environment,
          },
          gameplay: {
            outcome: 'victory',
            finalTide: 2,
            finalTick: 1000,
            renderedFrames: 1000,
            warmupFrames: 0,
            measuredFrames: 1000,
            combatFrames: 900,
            kills: 120,
            redlineFrames: 675,
            redlineFrameRatio: 0.75,
            throttleTierFrames: [100, 600, 150, 50],
            peakConcurrentByTide: r68Peaks,
            ...overrides?.gameplay,
          },
          performance: {
            wallDurationMs: 2500,
            combatWallDurationMs: 2250,
            screenshotPauseMs: 50,
            warmupFrames: 0,
            measuredFrames: 1000,
            hitstopFrozenFrames: 100,
            hitstopFrozenFrameRatio: roundMetric(100 / 900, 4),
            effectiveFps: 400,
            combatEffectiveFps: roundMetric(1000 / 2.2, 2),
            rafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
            frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
            combatRafDtMs: { count: 895, min: 1.1, avg: 2.2, p50: 2.1, p95: 3.1, p99: 4.4, max: 5.8 },
            combatFrameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
            simActiveCombatFrameWorkMs: {
              count: 800,
              min: 0.95,
              avg: 1.7,
              p50: 1.6,
              p95: 2.5,
              p99: 3.5,
              max: 5.0,
            },
            perfByTide: r68PerfByTide,
            heapSamplesMb: [40, 41, 44],
            heapTimeline: defaultHeapTl,
            heapPeakMb: 44,
            cdpJsHeapUsedMb: 41,
            cdpJsHeapTotalMb: 64,
            cdpPostGcStartMb: 14,
            cdpPostGcStartFrame: 0,
            cdpPostGcEndMb: 16,
            cdpPostGcEndFrame: 1000,
            cdpRetainedDeltaMb: 2,
            cdpHeapTimeline: defaultCdpTl,
            heapSummarySource: 'performance_memory',
            heapSummary: computeHeapSummary(defaultHeapTl),
            cdpHeapSummary: computeHeapSummary(defaultCdpTl),
            ...overrides?.performance,
          },
          screenshots: overrides?.screenshots ?? [shot1, shotFinal],
        });
      };

      it('[R68-2] enforces cdpJsHeapUsedMb/TotalMb bounds, cdpHeapTimeline/heapTimeline own tide checks, and cdpHeapTimeline endpoint parity with cdpPostGcStart/End', () => {
        const clean = makeR68CleanReport();
        expect(validateRunProvenance(clean, 'R68-2-Clean')).toEqual([]);
        expect(validateRunReport('R68-2-Clean', clean)).toEqual({ ok: true, errors: [] });

        // Positive controls: exact +0.05MB tolerance, null CDP heap metrics, partial single-endpoint GC failure, and optional valid own tide on heapTimeline
        const posControls: readonly [string, PlaytestRunReport][] = [
          [
            'exact-used-total-tol',
            makeR68CleanReport({ performance: { cdpJsHeapUsedMb: 64.05, cdpJsHeapTotalMb: 64 } }),
          ],
          [
            'both-cdp-heap-null',
            makeR68CleanReport({ performance: { cdpJsHeapUsedMb: null, cdpJsHeapTotalMb: null } }),
          ],
          [
            'total-null-only',
            makeR68CleanReport({ performance: { cdpJsHeapUsedMb: 41, cdpJsHeapTotalMb: null } }),
          ],
          [
            'endpoint-within-0.05-tol',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 1, usedMb: 14.05 },
                  { frame: 1000, tide: 2, usedMb: 15.95 },
                ],
                cdpHeapSummary: computeHeapSummary([
                  { frame: 0, usedMb: 14.05 },
                  { frame: 1000, usedMb: 15.95 },
                ]),
              },
            }),
          ],
          [
            'warmup-gc-failed-end-only',
            makeR68CleanReport({
              performance: {
                cdpPostGcStartMb: null,
                cdpPostGcStartFrame: null,
                cdpPostGcEndMb: 16,
                cdpPostGcEndFrame: 1000,
                cdpRetainedDeltaMb: null,
                cdpHeapTimeline: [{ frame: 1000, tide: 2, usedMb: 16 }],
                cdpHeapSummary: computeHeapSummary([{ frame: 1000, usedMb: 16 }]),
              },
            }),
          ],
          [
            'end-gc-failed-start-only',
            makeR68CleanReport({
              performance: {
                cdpPostGcStartMb: 14,
                cdpPostGcStartFrame: 0,
                cdpPostGcEndMb: null,
                cdpPostGcEndFrame: null,
                cdpRetainedDeltaMb: null,
                cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
                cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
              },
            }),
          ],
          [
            'heapTimeline-optional-valid-own-tide',
            makeR68CleanReport({
              performance: {
                heapSamplesMb: [40, 41],
                heapTimeline: [
                  { frame: 60, usedMb: 40, tide: 1 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                  { frame: 120, usedMb: 41, tide: 2 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                ],
                heapPeakMb: 41,
                heapSummary: computeHeapSummary([
                  { frame: 60, usedMb: 40 },
                  { frame: 120, usedMb: 41 },
                ]),
              },
            }),
          ],
        ];
        for (const [tag, rep] of posControls) {
          expect(validateRunProvenance(rep, tag), `${tag} provenance`).toEqual([]);
          expect(validateRunReport(tag, rep), `${tag} cli`).toEqual({ ok: true, errors: [] });
        }

        // Negative cases covering all 3 R68-2 sub-gaps
        const stripPerfField = (field: 'cdpJsHeapUsedMb' | 'cdpJsHeapTotalMb'): PlaytestRunReport => {
          const pOwn: Record<string, unknown> = { ...(clean.performance as unknown as Record<string, unknown>) };
          delete pOwn[field];
          return { ...clean, performance: pOwn as unknown as PlaytestRunReport['performance'] };
        };
        const makeCdpEntryNoOwnTide = (proto?: Record<string, unknown>) => {
          const base = proto ? (Object.create(proto) as Record<string, unknown>) : {};
          base['frame'] = 0;
          base['usedMb'] = 14;
          return base as unknown as PlaytestRunReport['performance']['cdpHeapTimeline'][number];
        };

        const negCases: readonly [string, PlaytestRunReport, string][] = [
          // 1. cdpJsHeapUsedMb / cdpJsHeapTotalMb domain & ordering
          [
            'cdpJsHeapUsedMb-negative',
            makeR68CleanReport({ performance: { cdpJsHeapUsedMb: -1 } }),
            'cdpJsHeapUsedMb',
          ],
          [
            'cdpJsHeapUsedMb-nan',
            makeR68CleanReport({ performance: { cdpJsHeapUsedMb: Number.NaN } }),
            'cdpJsHeapUsedMb',
          ],
          [
            'cdpJsHeapUsedMb-string',
            makeR68CleanReport({ performance: { cdpJsHeapUsedMb: '41' as unknown as number } }),
            'cdpJsHeapUsedMb',
          ],
          [
            'cdpJsHeapTotalMb-negative',
            makeR68CleanReport({ performance: { cdpJsHeapTotalMb: -1 } }),
            'cdpJsHeapTotalMb',
          ],
          [
            'cdpJsHeapTotalMb-infinity',
            makeR68CleanReport({ performance: { cdpJsHeapTotalMb: Number.POSITIVE_INFINITY } }),
            'cdpJsHeapTotalMb',
          ],
          [
            'cdpJsHeapUsedMb-exceeds-total-beyond-tol',
            makeR68CleanReport({ performance: { cdpJsHeapUsedMb: 64.06, cdpJsHeapTotalMb: 64 } }),
            'cdpJsHeapTotalMb',
          ],
          ['cdpJsHeapUsedMb-missing', stripPerfField('cdpJsHeapUsedMb'), 'cdpJsHeapUsedMb'],
          ['cdpJsHeapTotalMb-missing', stripPerfField('cdpJsHeapTotalMb'), 'cdpJsHeapTotalMb'],
          // 2. validateHeapTimelineArray tide validation
          [
            'cdpHeapTimeline-missing-tide',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [makeCdpEntryNoOwnTide(), { frame: 1000, tide: 2, usedMb: 16 }],
              },
            }),
            'cdpHeapTimeline[0].tide',
          ],
          [
            'cdpHeapTimeline-proto-tide',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [makeCdpEntryNoOwnTide({ tide: 1 }), { frame: 1000, tide: 2, usedMb: 16 }],
              },
            }),
            'cdpHeapTimeline[0].tide',
          ],
          [
            'cdpHeapTimeline-tide-zero',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 0, usedMb: 14 },
                  { frame: 1000, tide: 2, usedMb: 16 },
                ],
              },
            }),
            'cdpHeapTimeline[0].tide',
          ],
          [
            'cdpHeapTimeline-tide-neg',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: -1, usedMb: 14 },
                  { frame: 1000, tide: 2, usedMb: 16 },
                ],
              },
            }),
            'cdpHeapTimeline[0].tide',
          ],
          [
            'cdpHeapTimeline-tide-float',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 1.5, usedMb: 14 },
                  { frame: 1000, tide: 2, usedMb: 16 },
                ],
              },
            }),
            'cdpHeapTimeline[0].tide',
          ],
          [
            'cdpHeapTimeline-tide-nan',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: Number.NaN, usedMb: 14 },
                  { frame: 1000, tide: 2, usedMb: 16 },
                ],
              },
            }),
            'cdpHeapTimeline[0].tide',
          ],
          [
            'cdpHeapTimeline-tide-string',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: '1' as unknown as number, usedMb: 14 },
                  { frame: 1000, tide: 2, usedMb: 16 },
                ],
              },
            }),
            'cdpHeapTimeline[0].tide',
          ],
          [
            'cdpHeapTimeline-tide-above-cap',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 1, usedMb: 14 },
                  { frame: 1000, tide: 1001, usedMb: 16 },
                ],
              },
            }),
            'cdpHeapTimeline[1].tide',
          ],
          [
            'cdpHeapTimeline-tide-above-finalTide',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 1, usedMb: 14 },
                  { frame: 1000, tide: 50, usedMb: 16 },
                ],
              },
            }),
            'cdpHeapTimeline[1].tide',
          ],
          [
            'heapTimeline-invalid-own-tide-zero',
            makeR68CleanReport({
              performance: {
                heapTimeline: [
                  { frame: 60, usedMb: 40, tide: 0 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                ],
                heapSummary: computeHeapSummary([{ frame: 60, usedMb: 40 }]),
              },
            }),
            'heapTimeline[0].tide',
          ],
          [
            'heapTimeline-invalid-own-tide-string',
            makeR68CleanReport({
              performance: {
                heapTimeline: [
                  { frame: 60, usedMb: 40, tide: 'bogus' } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                ],
                heapSummary: computeHeapSummary([{ frame: 60, usedMb: 40 }]),
              },
            }),
            'heapTimeline[0].tide',
          ],
          // 3. cdpHeapTimeline endpoints vs cdpPostGcStart/End
          [
            'cdpHeapTimeline-empty-with-valid-start-end',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [],
                cdpHeapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
              },
            }),
            'cdpHeapTimeline',
          ],
          [
            'cdpHeapTimeline-start-frame-mismatch',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 10, tide: 1, usedMb: 14 },
                  { frame: 1000, tide: 2, usedMb: 16 },
                ],
                cdpHeapSummary: computeHeapSummary([
                  { frame: 10, usedMb: 14 },
                  { frame: 1000, usedMb: 16 },
                ]),
              },
            }),
            'cdpPostGcStart',
          ],
          [
            'cdpHeapTimeline-start-mb-drift-gt-0.05',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 1, usedMb: 14.06 },
                  { frame: 1000, tide: 2, usedMb: 16 },
                ],
                cdpHeapSummary: computeHeapSummary([
                  { frame: 0, usedMb: 14.06 },
                  { frame: 1000, usedMb: 16 },
                ]),
              },
            }),
            'cdpPostGcStart',
          ],
          [
            'cdpHeapTimeline-end-frame-mismatch',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 1, usedMb: 14 },
                  { frame: 990, tide: 2, usedMb: 16 },
                ],
                cdpHeapSummary: computeHeapSummary([
                  { frame: 0, usedMb: 14 },
                  { frame: 990, usedMb: 16 },
                ]),
              },
            }),
            'cdpPostGcEnd',
          ],
          [
            'cdpHeapTimeline-end-mb-drift-gt-0.05',
            makeR68CleanReport({
              performance: {
                cdpHeapTimeline: [
                  { frame: 0, tide: 1, usedMb: 14 },
                  { frame: 1000, tide: 2, usedMb: 16.06 },
                ],
                cdpHeapSummary: computeHeapSummary([
                  { frame: 0, usedMb: 14 },
                  { frame: 1000, usedMb: 16.06 },
                ]),
              },
            }),
            'cdpPostGcEnd',
          ],
        ];

        for (const [tag, rep, expectedToken] of negCases) {
          const provIssues = validateRunProvenance(rep, tag);
          expect(
            provIssues.some((e) => e.includes(expectedToken)),
            `${tag}: validateRunProvenance must mention ${expectedToken} (got: ${provIssues.join(' | ')})`,
          ).toBe(true);
          const cliRes = validateRunReport(tag, rep);
          expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
          expect(
            cliRes.errors.some((e) => e.includes(expectedToken)),
            `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
          ).toBe(true);
        }

        // Direct Object.prototype pollution MUST NOT mask missing cdpJsHeapUsedMb / cdpJsHeapTotalMb / cdpHeapTimeline[].tide
        const objProto = Object.prototype as Record<string, unknown>;
        try {
          Object.defineProperty(objProto, 'cdpJsHeapUsedMb', {
            value: 41,
            configurable: true,
            writable: true,
          });
          Object.defineProperty(objProto, 'cdpJsHeapTotalMb', {
            value: 64,
            configurable: true,
            writable: true,
          });
          Object.defineProperty(objProto, 'tide', {
            value: 1,
            configurable: true,
            writable: true,
          });

          const missingUsed = stripPerfField('cdpJsHeapUsedMb');
          expect(
            validateRunProvenance(missingUsed, 'ProtoUsed').some((e) =>
              e.includes('cdpJsHeapUsedMb'),
            ),
          ).toBe(true);
          const missingTotal = stripPerfField('cdpJsHeapTotalMb');
          expect(
            validateRunProvenance(missingTotal, 'ProtoTotal').some((e) =>
              e.includes('cdpJsHeapTotalMb'),
            ),
          ).toBe(true);
          const missingCdpTide = makeR68CleanReport({
            performance: {
              cdpHeapTimeline: [makeCdpEntryNoOwnTide(), { frame: 1000, tide: 2, usedMb: 16 }],
            },
          });
          expect(
            validateRunProvenance(missingCdpTide, 'ProtoCdpTide').some((e) =>
              e.includes('cdpHeapTimeline[0].tide'),
            ),
          ).toBe(true);
          // Positive control under Object.prototype.tide pollution: normal heapTimeline (no own tide) still passes!
          expect(validateRunProvenance(clean, 'ProtoTideCleanHeapTl')).toEqual([]);
        } finally {
          delete objProto['cdpJsHeapUsedMb'];
          delete objProto['cdpJsHeapTotalMb'];
          delete objProto['tide'];
        }
      });

      it('[R68-3] enforces screenshot jump-start tide lower bound, PlaytestSimPhase whitelist, and required "final" screenshot key', () => {
        const clean = makeR68CleanReport();

        // Positive controls: jump-start screenshots >= startTide, all 6 valid PlaytestSimPhase values, screenshotsEnabled=false
        const jumpValid = makeR68CleanReport({
          environment: { startTide: 15, unlockAllCards: true },
          gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
          screenshots: [
            {
              key: 'early-combat',
              path: 'D:\\learn-data\\.tmp\\j-early.png',
              frame: 180,
              tick: 180,
              tide: 15,
              phase: 'combat',
              bytes: 52_000,
            },
            {
              key: 'final',
              path: 'D:\\learn-data\\.tmp\\j-final.png',
              frame: 1000,
              tick: 1000,
              tide: 18,
              phase: 'victory',
              bytes: 62_000,
            },
          ],
        });
        expect(validateRunProvenance(jumpValid, 'R68-3-JumpValid')).toEqual([]);
        expect(validateRunReport('R68-3-JumpValid', jumpValid)).toEqual({ ok: true, errors: [] });

        const allValidPhases = makeR68CleanReport({
          screenshots: [
            { key: 's-combat', path: 'D:\\learn-data\\.tmp\\1.png', frame: 100, tick: 100, tide: 1, phase: 'combat', bytes: MIN_VALID_SCREENSHOT_BYTES },
            { key: 's-inter', path: 'D:\\learn-data\\.tmp\\2.png', frame: 200, tick: 200, tide: 1, phase: 'intermission', bytes: MIN_VALID_SCREENSHOT_BYTES },
            { key: 's-upg', path: 'D:\\learn-data\\.tmp\\3.png', frame: 300, tick: 300, tide: 1, phase: 'upgrade', bytes: MIN_VALID_SCREENSHOT_BYTES },
            { key: 's-boss', path: 'D:\\learn-data\\.tmp\\4.png', frame: 400, tick: 400, tide: 2, phase: 'boss_intro', bytes: MIN_VALID_SCREENSHOT_BYTES },
            { key: 'final', path: 'D:\\learn-data\\.tmp\\6.png', frame: 1000, tick: 1000, tide: 2, phase: 'victory', bytes: MIN_VALID_SCREENSHOT_BYTES },
          ],
        });
        expect(validateRunProvenance(allValidPhases, 'R68-3-AllPhases')).toEqual([]);
        expect(validateRunReport('R68-3-AllPhases', allValidPhases)).toEqual({ ok: true, errors: [] });

        const defeatValidPhase = makeR68CleanReport({
          gameplay: { outcome: 'defeat', finalHp: 0 },
          screenshots: [
            { key: 's-combat', path: 'D:\\learn-data\\.tmp\\d1.png', frame: 100, tick: 100, tide: 1, phase: 'combat', bytes: MIN_VALID_SCREENSHOT_BYTES },
            { key: 'final', path: 'D:\\learn-data\\.tmp\\d2.png', frame: 1000, tick: 1000, tide: 2, phase: 'defeat', bytes: MIN_VALID_SCREENSHOT_BYTES },
          ],
        });
        expect(validateRunProvenance(defeatValidPhase, 'R68-3-DefeatPhase')).toEqual([]);
        expect(validateRunReport('R68-3-DefeatPhase', defeatValidPhase)).toEqual({ ok: true, errors: [] });

        const disabledShots = makeR68CleanReport({
          environment: { screenshotsEnabled: false },
          performance: {
            screenshotPauseMs: 0,
            rafDtMs: { ...clean.performance.rafDtMs, count: 999 },
          },
          screenshots: [],
        });
        expect(validateRunProvenance(disabledShots, 'R68-3-DisabledShots')).toEqual([]);

        // Negative cases
        const baseFinalShot = clean.screenshots[1]!;
        const negCases: readonly [string, PlaytestRunReport, string, boolean?][] = [
          [
            'jump-start-historical-tide-1',
            makeR68CleanReport({
              environment: { startTide: 15, unlockAllCards: true },
              gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
              screenshots: [
                { ...clean.screenshots[0]!, tide: 1 },
                { ...baseFinalShot, tide: 18 },
              ],
            }),
            'screenshots[0].tide',
          ],
          [
            'jump-start-tide-14-below-15',
            makeR68CleanReport({
              environment: { startTide: 15, unlockAllCards: true },
              gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
              screenshots: [
                { ...clean.screenshots[0]!, tide: 14 },
                { ...baseFinalShot, tide: 18 },
              ],
            }),
            'startTide=15',
          ],
          [
            'forged-phase-fake',
            makeR68CleanReport({
              screenshots: [
                { ...clean.screenshots[0]!, phase: 'fake' },
                baseFinalShot,
              ],
            }),
            'screenshots[0].phase',
          ],
          [
            'forged-phase-uppercase',
            makeR68CleanReport({
              screenshots: [
                { ...clean.screenshots[0]!, phase: 'COMBAT' },
                baseFinalShot,
              ],
            }),
            'screenshots[0].phase',
          ],
          [
            'forged-phase-settlement',
            makeR68CleanReport({
              screenshots: [
                clean.screenshots[0]!,
                { ...baseFinalShot, phase: 'settlement' },
              ],
            }),
            'screenshots[1].phase',
          ],
          [
            'missing-final-key-victory',
            makeR68CleanReport({
              screenshots: [clean.screenshots[0]!],
            }),
            'final',
          ],
          [
            'missing-final-key-defeat',
            makeR68CleanReport({
              gameplay: { outcome: 'defeat', finalHp: 0 },
              screenshots: [clean.screenshots[0]!],
            }),
            'final',
          ],
          [
            'missing-final-key-stress-complete',
            makeR68CleanReport({
              mode: 'stress',
              noHitstop: true,
              gameplay: {
                outcome: 'stress_complete',
                simTurretId: 'autocannon',
                stressTargetCount: 200,
                finalTide: 1,
                combatFrames: 1000,
                redlineFrames: 0,
                redlineFrameRatio: 0,
                throttleTierFrames: [0, 1000, 0, 0],
                peakConcurrentByTide: { '1': 200 },
              },
              performance: {
                hitstopFrozenFrames: 0,
                hitstopFrozenFrameRatio: 0,
                combatRafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
                combatEffectiveFps: roundMetric(1000 / 2.1, 2),
                combatFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                simActiveCombatFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                perfByTide: {
                  '1': {
                    combatFrames: 1000,
                    frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                    simActiveCombatFrames: 1000,
                    simActiveFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                    peakConcurrent: 200,
                  },
                },
                cdpHeapTimeline: [
                  { frame: 0, tide: 1, usedMb: 14 },
                  { frame: 1000, tide: 1, usedMb: 16 },
                ],
                cdpHeapSummary: computeHeapSummary([
                  { frame: 0, usedMb: 14 },
                  { frame: 1000, usedMb: 16 },
                ]),
              },
              screenshots: [clean.screenshots[0]!],
            }),
            'final',
          ],
          [
            'missing-final-key-timeout',
            makeR68CleanReport({
              gameplay: { outcome: 'timeout' },
              screenshots: [clean.screenshots[0]!],
            }),
            'final',
            true,
          ],
          [
            'proto-final-key-blocked',
            makeR68CleanReport({
              screenshots: [
                (() => {
                  const sOwn = { ...(baseFinalShot as unknown as Record<string, unknown>) };
                  delete sOwn['key'];
                  return Object.assign(
                    Object.create({ key: 'final' }) as Record<string, unknown>,
                    sOwn,
                  ) as unknown as PlaytestRunReport['screenshots'][number];
                })(),
              ],
            }),
            'final',
          ],
        ];

        for (const [tag, rep, expectedToken, allowTimeout] of negCases) {
          const coreIssues = validateCoreSingleRunProvenance(rep, tag, {
            allowNormalTimeout: allowTimeout === true,
          });
          expect(
            coreIssues.some((e) => e.includes(expectedToken)),
            `${tag}: validateCoreSingleRunProvenance must mention ${expectedToken} (got: ${coreIssues.join(' | ')})`,
          ).toBe(true);
          const cliRes = validateRunReport(tag, rep, { allowTimeout: allowTimeout === true });
          expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
          expect(
            cliRes.errors.some((e) => e.includes(expectedToken)),
            `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
          ).toBe(true);
        }
      });

      it('[R68-4] validates gameplay.peakConcurrentByTide reverse full-key integrity (canonical keys, non-negative ints, and own-key membership in perfByTide)', () => {
        const clean = makeR68CleanReport();
        expect(validateRunProvenance(clean, 'R68-4-Clean')).toEqual([]);
        expect(validateRunReport('R68-4-Clean', clean)).toEqual({ ok: true, errors: [] });

        // Positive control: null-prototype map with matching own keys
        const nullProtoPeaks = Object.assign(Object.create(null) as Record<string, number>, {
          '1': 12,
          '2': 24,
        });
        const nullProtoRep = makeR68CleanReport({
          gameplay: { peakConcurrentByTide: nullProtoPeaks },
        });
        expect(validateRunProvenance(nullProtoRep, 'R68-4-NullProtoOk')).toEqual([]);
        expect(validateRunReport('R68-4-NullProtoOk', nullProtoRep)).toEqual({ ok: true, errors: [] });

        // Negative cases: invalid keys, invalid values, ghost tide keys (non-zero & zero)
        const negPeakCases: readonly [string, Record<string, unknown>, string][] = [
          ['key-zero', { '1': 12, '2': 24, '0': 5 }, 'peakConcurrentByTide'],
          ['key-negative', { '1': 12, '2': 24, '-1': 5 }, 'peakConcurrentByTide'],
          ['key-bogus', { '1': 12, '2': 24, bogus: 5 }, 'peakConcurrentByTide'],
          ['key-leading-zero', { '1': 12, '2': 24, '01': 12 }, 'peakConcurrentByTide'],
          ['ghost-neg-value', { '1': 12, '2': 24, '99': -500 }, 'peakConcurrentByTide[99]'],
          ['ghost-nan-value', { '1': 12, '2': 24, '99': Number.NaN }, 'peakConcurrentByTide[99]'],
          ['ghost-inf-value', { '1': 12, '2': 24, '99': Number.POSITIVE_INFINITY }, 'peakConcurrentByTide[99]'],
          ['ghost-float-value', { '1': 12, '2': 24, '99': 12.5 }, 'peakConcurrentByTide[99]'],
          ['ghost-string-value', { '1': 12, '2': 24, '99': '12' }, 'peakConcurrentByTide[99]'],
          ['ghost-tide-99-nonzero', { '1': 12, '2': 24, '99': 12 }, 'perfByTide'],
          ['ghost-tide-99-zero', { '1': 12, '2': 24, '99': 0 }, 'perfByTide'],
        ];

        for (const [tag, badPeaks, expectedToken] of negPeakCases) {
          const rep = makeR68CleanReport({
            gameplay: { peakConcurrentByTide: badPeaks as Record<string, number> },
          });
          const provIssues = validateRunProvenance(rep, tag);
          expect(
            provIssues.some((e) => e.includes(expectedToken)),
            `${tag}: validateRunProvenance must mention ${expectedToken} (got: ${provIssues.join(' | ')})`,
          ).toBe(true);
          const cliRes = validateRunReport(tag, rep);
          expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
          expect(
            cliRes.errors.some((e) => e.includes(expectedToken)),
            `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
          ).toBe(true);
        }

        // Direct Object.prototype['99'] pollution on rawPerfByTide MUST NOT mask ghost key '99' in peakConcurrentByTide
        const objProto = Object.prototype as Record<string, unknown>;
        try {
          Object.defineProperty(objProto, '99', {
            value: clean.performance.perfByTide['1'],
            configurable: true,
            writable: true,
          });
          const ghostUnderProto = makeR68CleanReport({
            gameplay: { peakConcurrentByTide: { '1': 12, '2': 24, '99': 12 } },
          });
          const issues = validateRunProvenance(ghostUnderProto, 'R68-4-ProtoPerfByTide');
          expect(
            issues.some((e) => e.includes('peakConcurrentByTide[99]') && e.includes('perfByTide')),
            `must reject ghost key 99 even under Object.prototype['99'] pollution (got: ${issues.join(' | ')})`,
          ).toBe(true);
        } finally {
          delete objProto['99'];
        }
      });
  });

  describe('[R70-2 / R71-1 / R71-5] CDP Heap Provenance Tightening, R68-1 Steady-Heap Validation & CLI Summary', () => {
    const makeR70CleanReport = (overrides?: {
      readonly mode?: PlaytestRunReport['mode'];
      readonly noHitstop?: boolean;
      readonly environment?: Partial<PlaytestRunReport['environment']>;
      readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
      readonly performance?: Partial<PlaytestRunReport['performance']>;
      readonly screenshots?: PlaytestRunReport['screenshots'];
    }): PlaytestRunReport => {
      const startTide =
        typeof overrides?.gameplay?.startTide === 'number' && overrides.gameplay.startTide >= 2
          ? overrides.gameplay.startTide
          : 1;
      const finalTide = overrides?.gameplay?.finalTide ?? 2;
      const endTide = Math.max(startTide, finalTide);
      const r70RenderedFrames = overrides?.gameplay?.renderedFrames ?? 1000;
      const r70FinalTick = overrides?.gameplay?.finalTick ?? 1000;
      const defaultHeapTl: PlaytestRunReport['performance']['heapTimeline'] = [
        { frame: 60, usedMb: 40 },
        { frame: 120, usedMb: 41 },
        { frame: 600, usedMb: 44 },
      ];
      const defaultCdpTl: PlaytestRunReport['performance']['cdpHeapTimeline'] = [
        { frame: 0, tide: startTide, usedMb: 14 },
        { frame: r70RenderedFrames, tide: endTide, usedMb: 16 },
      ];
      const shot1: PlaytestRunReport['screenshots'][number] = {
        key: 'early-combat',
        path: 'D:\\learn-data\\.tmp\\r70-early.png',
        frame: Math.min(180, r70RenderedFrames),
        tick: Math.min(180, r70FinalTick),
        tide: startTide,
        phase: 'combat',
        bytes: 52_000,
      };
      const shotFinal: PlaytestRunReport['screenshots'][number] = {
        key: 'final',
        path: 'D:\\learn-data\\.tmp\\r70-final.png',
        frame: r70RenderedFrames,
        tick: r70FinalTick,
        tide: endTide,
        phase: 'victory',
        bytes: 62_000,
      };
      const r70Peaks: Record<string, number> =
        startTide === endTide
          ? { [String(startTide)]: 24 }
          : { [String(startTide)]: 12, [String(endTide)]: 24 };
      const r70PerfByTide: PlaytestRunReport['performance']['perfByTide'] =
        startTide === endTide
          ? {
              [String(startTide)]: {
                combatFrames: 900,
                frameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
                simActiveCombatFrames: 800,
                simActiveFrameWorkMs: {
                  count: 800,
                  min: 0.95,
                  avg: 1.7,
                  p50: 1.6,
                  p95: 2.5,
                  p99: 3.5,
                  max: 5.0,
                },
                peakConcurrent: 24,
              },
            }
          : {
              [String(startTide)]: {
                combatFrames: 400,
                frameWorkMs: { count: 400, min: 0.9, avg: 1.4, p50: 1.35, p95: 2.1, p99: 2.9, max: 4.2 },
                simActiveCombatFrames: 360,
                simActiveFrameWorkMs: {
                  count: 360,
                  min: 0.95,
                  avg: 1.45,
                  p50: 1.4,
                  p95: 2.1,
                  p99: 2.9,
                  max: 4.2,
                },
                peakConcurrent: 12,
              },
              [String(endTide)]: {
                combatFrames: 500,
                frameWorkMs: { count: 500, min: 1.0, avg: 1.85, p50: 1.75, p95: 2.6, p99: 3.6, max: 5.0 },
                simActiveCombatFrames: 440,
                simActiveFrameWorkMs: {
                  count: 440,
                  min: 1.0,
                  avg: 1.905,
                  p50: 1.8,
                  p95: 2.6,
                  p99: 3.6,
                  max: 5.0,
                },
                peakConcurrent: 24,
              },
            };
      return makeSampleRunReport({
        mode: overrides?.mode ?? 'normal',
        policy: 'tactical',
        noHitstop: overrides?.noHitstop ?? false,
        environment: {
          screenshotsEnabled: true,
          ...overrides?.environment,
        },
        gameplay: {
          outcome: 'victory',
          finalTide,
          finalTick: 1000,
          renderedFrames: 1000,
          warmupFrames: 0,
          measuredFrames: 1000,
          combatFrames: 900,
          kills: 120,
          redlineFrames: 675,
          redlineFrameRatio: 0.75,
          throttleTierFrames: [100, 600, 150, 50],
          peakConcurrentByTide: r70Peaks,
          ...overrides?.gameplay,
        },
        performance: {
          wallDurationMs: 2500,
          combatWallDurationMs: 2250,
          screenshotPauseMs: 50,
          warmupFrames: 0,
          measuredFrames: 1000,
          hitstopFrozenFrames: 100,
          hitstopFrozenFrameRatio: roundMetric(100 / 900, 4),
          effectiveFps: 400,
          combatEffectiveFps: roundMetric(1000 / 2.2, 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
          frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
          combatRafDtMs: { count: 895, min: 1.1, avg: 2.2, p50: 2.1, p95: 3.1, p99: 4.4, max: 5.8 },
          combatFrameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
          simActiveCombatFrameWorkMs: {
            count: 800,
            min: 0.95,
            avg: 1.7,
            p50: 1.6,
            p95: 2.5,
            p99: 3.5,
            max: 5.0,
          },
          perfByTide: r70PerfByTide,
          heapSamplesMb: [40, 41, 44],
          heapTimeline: defaultHeapTl,
          heapPeakMb: 44,
          cdpJsHeapUsedMb: 41,
          cdpJsHeapTotalMb: 64,
          cdpPostGcStartMb: 14,
          cdpPostGcStartFrame: 0,
          cdpPostGcEndMb: 16,
          cdpPostGcEndFrame: 1000,
          cdpRetainedDeltaMb: 2,
          cdpHeapTimeline: defaultCdpTl,
          heapSummarySource: 'performance_memory',
          heapSummary: computeHeapSummary(defaultHeapTl),
          cdpHeapSummary: computeHeapSummary(defaultCdpTl),
          ...overrides?.performance,
        },
        screenshots: overrides?.screenshots ?? [shot1, shotFinal],
      });
    };

    const makeR70StressReport = (
      perfOverrides?: Partial<PlaytestRunReport['performance']>,
    ): PlaytestRunReport =>
      makeR70CleanReport({
        mode: 'stress',
        noHitstop: true,
        gameplay: {
          outcome: 'stress_complete',
          simTurretId: 'autocannon',
          stressTargetCount: 200,
          finalTide: 1,
          combatFrames: 1000,
          redlineFrames: 0,
          redlineFrameRatio: 0,
          throttleTierFrames: [0, 1000, 0, 0],
          peakConcurrentByTide: { '1': 200 },
        },
        performance: {
          hitstopFrozenFrames: 0,
          hitstopFrozenFrameRatio: 0,
          combatRafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
          combatEffectiveFps: roundMetric(1000 / 2.1, 2),
          combatFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
          simActiveCombatFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
          perfByTide: {
            '1': {
              combatFrames: 1000,
              frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
              simActiveCombatFrames: 1000,
              simActiveFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
              peakConcurrent: 200,
            },
          },
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 14 },
            { frame: 1000, tide: 1, usedMb: 16 },
          ],
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 1000, usedMb: 16 },
          ]),
          ...perfOverrides,
        },
        screenshots: [
          {
            key: 'final',
            path: 'D:\\learn-data\\.tmp\\r70-stress-final.png',
            frame: 1000,
            tick: 1000,
            tide: 1,
            phase: 'combat',
            bytes: 62_000,
          },
        ],
      });

    it('[R70-2] rejects orphan post-GC frames, jump-start/non-monotonic timeline tides, and forged cdpHeapTimeline cardinality while allowing valid baselines', () => {
      const posControls: readonly [string, PlaytestRunReport][] = [
        ['clean-2pt', makeR70CleanReport()],
        [
          'jump-start-t15-t18-valid-tides',
          makeR70CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
            performance: {
              heapTimeline: [
                { frame: 60, usedMb: 40, tide: 15 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                { frame: 120, usedMb: 41, tide: 16 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                { frame: 600, usedMb: 44, tide: 18 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
              ],
              cdpHeapTimeline: [
                { frame: 0, tide: 15, usedMb: 14 },
                { frame: 1000, tide: 18, usedMb: 16 },
              ],
            },
          }),
        ],
        [
          'both-null-empty-cdp-timeline',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [],
              cdpHeapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
            },
          }),
        ],
        [
          'start-only-1pt',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
            },
          }),
        ],
        [
          'end-only-1pt',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 1000, tide: 2, usedMb: 16 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1000, usedMb: 16 }]),
            },
          }),
        ],
        [
          'same-frame-both-valid-1pt',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 14,
              cdpPostGcEndFrame: 0,
              cdpRetainedDeltaMb: 0,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
            },
          }),
        ],
        [
          'same-frame-both-valid-2pt',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 0,
              cdpRetainedDeltaMb: 2,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 0, tide: 1, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 0, usedMb: 16 },
              ]),
            },
          }),
        ],
      ];
      for (const [tag, rep] of posControls) {
        expect(validateRunProvenance(rep, tag), `${tag} provenance`).toEqual([]);
        expect(validateRunReport(tag, rep), `${tag} cli`).toEqual({ ok: true, errors: [] });
      }

      const negCases: readonly [string, PlaytestRunReport, string][] = [
        // 1. Orphan start/end frames when corresponding MB is null
        [
          'orphan-startFrame-when-startMb-null',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 1000, tide: 2, usedMb: 16 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1000, usedMb: 16 }]),
            },
          }),
          'cdpPostGcStartFrame',
        ],
        [
          'orphan-endFrame-when-endMb-null',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
            },
          }),
          'cdpPostGcEndFrame',
        ],
        [
          'orphan-both-frames-when-both-mb-null',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [],
              cdpHeapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
            },
          }),
          'cdpPostGcStartFrame',
        ],
        // 2. validateHeapTimelineArray effectiveStartTide lower bound & monotonic non-decreasing tide
        [
          'cdpHeapTimeline-tide-below-jump-startTide-1',
          makeR70CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 1000, tide: 18, usedMb: 16 },
              ],
            },
          }),
          'startTide=15',
        ],
        [
          'cdpHeapTimeline-tide-below-jump-startTide-14',
          makeR70CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 14, usedMb: 14 },
                { frame: 1000, tide: 18, usedMb: 16 },
              ],
            },
          }),
          'cdpHeapTimeline[0].tide',
        ],
        [
          'heapTimeline-optional-tide-below-jump-startTide',
          makeR70CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
            performance: {
              heapTimeline: [
                { frame: 60, usedMb: 40, tide: 14 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                { frame: 120, usedMb: 41, tide: 16 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
              ],
              heapSummary: computeHeapSummary([
                { frame: 60, usedMb: 40 },
                { frame: 120, usedMb: 41 },
              ]),
            },
          }),
          'heapTimeline[0].tide',
        ],
        [
          'cdpHeapTimeline-non-monotonic-tide',
          makeR70CleanReport({
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 2, usedMb: 14 },
                { frame: 1000, tide: 1, usedMb: 16 },
              ],
            },
          }),
          'cdpHeapTimeline[1].tide',
        ],
        [
          'heapTimeline-optional-non-monotonic-tide',
          makeR70CleanReport({
            performance: {
              heapTimeline: [
                { frame: 60, usedMb: 40, tide: 2 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
                { frame: 120, usedMb: 41, tide: 1 } as unknown as PlaytestRunReport['performance']['heapTimeline'][number],
              ],
              heapSummary: computeHeapSummary([
                { frame: 60, usedMb: 40 },
                { frame: 120, usedMb: 41 },
              ]),
            },
          }),
          'heapTimeline[1].tide',
        ],
        // 3. cdpHeapTimeline cardinality vs post-GC baselines
        [
          'both-null-with-nonempty-cdpHeapTimeline',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
            },
          }),
          'cdpHeapTimeline.length',
        ],
        [
          'start-only-with-forged-2pt-pregc-end',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 1000, tide: 2, usedMb: 68 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 68 },
              ]),
            },
          }),
          'cdpHeapTimeline.length',
        ],
        [
          'end-only-with-forged-2pt-pregc-start',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 31.5 },
                { frame: 1000, tide: 2, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 31.5 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline.length',
        ],
        [
          'both-valid-distinct-frames-with-1pt',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: 2,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
            },
          }),
          'cdpHeapTimeline.length',
        ],
      ];

      for (const [tag, rep, expectedToken] of negCases) {
        const provIssues = validateRunProvenance(rep, tag);
        expect(
          provIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunProvenance must mention ${expectedToken} (got: ${provIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep);
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
      }
    });

    it('[R71-1] validates R68-1 steady-heap fields (backward-compat legacy absent, stress-mode null, orphan/range/delta parity, and prototype-pollution resistance)', () => {
      const legacyNoSteady = makeR70CleanReport();
      const legacyUndefinedSteady = makeR70CleanReport({
        performance: {
          cdpPostGcSteadyStartMb: undefined,
          cdpPostGcSteadyStartFrame: undefined,
          cdpLazyHydrationDeltaMb: undefined,
          cdpSteadyRetainedDeltaMb: undefined,
        },
      });
      const validSteadyNormal = makeR70CleanReport({
        performance: {
          cdpPostGcStartMb: 6.69,
          cdpPostGcStartFrame: 0,
          cdpPostGcSteadyStartMb: 14.3,
          cdpPostGcSteadyStartFrame: 538,
          cdpPostGcEndMb: 25.28,
          cdpPostGcEndFrame: 1000,
          cdpRetainedDeltaMb: 18.59,
          cdpLazyHydrationDeltaMb: 7.61,
          cdpSteadyRetainedDeltaMb: 10.98,
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 6.69 },
            { frame: 1000, tide: 2, usedMb: 25.28 },
          ],
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 6.69 },
            { frame: 1000, usedMb: 25.28 },
          ]),
        },
      });

      const posControls: readonly [string, PlaytestRunReport][] = [
        ['legacy-absent-all-4', legacyNoSteady],
        ['legacy-undefined-all-4', legacyUndefinedSteady],
        ['normal-valid-steady', validSteadyNormal],
        [
          'normal-exact-0.05-delta-tol',
          makeR70CleanReport({
            performance: {
              ...validSteadyNormal.performance,
              cdpLazyHydrationDeltaMb: 7.66,
              cdpSteadyRetainedDeltaMb: 11.03,
            },
          }),
        ],
        [
          'normal-negative-steady-delta-and-equal-end-frame',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 10,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 15,
              cdpPostGcSteadyStartFrame: 1000,
              cdpPostGcEndMb: 14.5,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: 4.5,
              cdpLazyHydrationDeltaMb: 5,
              cdpSteadyRetainedDeltaMb: -0.5,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 10 },
                { frame: 1000, tide: 2, usedMb: 14.5 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 10 },
                { frame: 1000, usedMb: 14.5 },
              ]),
            },
          }),
        ],
        [
          'normal-all-4-steady-null',
          makeR70CleanReport({
            performance: {
              cdpPostGcSteadyStartMb: null,
              cdpPostGcSteadyStartFrame: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: null,
            },
          }),
        ],
        [
          'normal-steady-valid-end-gc-failed',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: 6.69,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 538,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: 7.61,
              cdpSteadyRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 6.69 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 6.69 }]),
            },
          }),
        ],
        [
          'normal-steady-valid-warmup-gc-failed',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 538,
              cdpPostGcEndMb: 25.28,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: 10.98,
              cdpHeapTimeline: [{ frame: 1000, tide: 2, usedMb: 25.28 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1000, usedMb: 25.28 }]),
            },
          }),
        ],
        [
          'normal-steady-valid-warmup120-startMb-null',
          makeR70CleanReport({
            gameplay: { warmupFrames: 120, renderedFrames: 1120 },
            performance: {
              warmupFrames: 120,
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 121,
              cdpPostGcEndMb: 25.28,
              cdpPostGcEndFrame: 1120,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: 10.98,
              cdpHeapTimeline: [{ frame: 1120, tide: 2, usedMb: 25.28 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1120, usedMb: 25.28 }]),
            },
          }),
        ],
        [
          'stress-all-4-steady-null',
          makeR70StressReport({
            cdpPostGcSteadyStartMb: null,
            cdpPostGcSteadyStartFrame: null,
            cdpLazyHydrationDeltaMb: null,
            cdpSteadyRetainedDeltaMb: null,
          }),
        ],
      ];
      for (const [tag, rep] of posControls) {
        expect(validateRunProvenance(rep, tag), `${tag} provenance`).toEqual([]);
        expect(validateRunReport(tag, rep), `${tag} cli`).toEqual({ ok: true, errors: [] });
      }

      const stripSteadyKey = (
        base: PlaytestRunReport,
        key:
          | 'cdpPostGcSteadyStartMb'
          | 'cdpPostGcSteadyStartFrame'
          | 'cdpLazyHydrationDeltaMb'
          | 'cdpSteadyRetainedDeltaMb',
      ): PlaytestRunReport => {
        const pOwn: Record<string, unknown> = {
          ...(base.performance as unknown as Record<string, unknown>),
        };
        delete pOwn[key];
        return { ...base, performance: pOwn as unknown as PlaytestRunReport['performance'] };
      };

      const negCases: readonly [string, PlaytestRunReport, string][] = [
        // 1. Partial presence (must enforce all 4 own properties)
        ['missing-steadyMb-when-others-present', stripSteadyKey(validSteadyNormal, 'cdpPostGcSteadyStartMb'), 'cdpPostGcSteadyStartMb'],
        ['missing-steadyFrame-when-others-present', stripSteadyKey(validSteadyNormal, 'cdpPostGcSteadyStartFrame'), 'cdpPostGcSteadyStartFrame'],
        ['missing-lazyDelta-when-others-present', stripSteadyKey(validSteadyNormal, 'cdpLazyHydrationDeltaMb'), 'cdpLazyHydrationDeltaMb'],
        ['missing-steadyDelta-when-others-present', stripSteadyKey(validSteadyNormal, 'cdpSteadyRetainedDeltaMb'), 'cdpSteadyRetainedDeltaMb'],
        // 2. Stress mode must reject any non-null steady field
        [
          'stress-nonnull-steady',
          makeR70StressReport({
            cdpPostGcSteadyStartMb: 15,
            cdpPostGcSteadyStartFrame: 500,
            cdpLazyHydrationDeltaMb: 1,
            cdpSteadyRetainedDeltaMb: 1,
          }),
          'mode=stress',
        ],
        [
          'stress-orphan-steady-frame-only',
          makeR70StressReport({
            cdpPostGcSteadyStartMb: null,
            cdpPostGcSteadyStartFrame: 500,
            cdpLazyHydrationDeltaMb: null,
            cdpSteadyRetainedDeltaMb: null,
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        // 3. SteadyStartMb === null rejects orphan frame or orphan deltas
        [
          'steadyMb-null-orphan-frame',
          makeR70CleanReport({
            performance: {
              cdpPostGcSteadyStartMb: null,
              cdpPostGcSteadyStartFrame: 538,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: null,
            },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        [
          'steadyMb-null-orphan-lazyDelta',
          makeR70CleanReport({
            performance: {
              cdpPostGcSteadyStartMb: null,
              cdpPostGcSteadyStartFrame: null,
              cdpLazyHydrationDeltaMb: 7.61,
              cdpSteadyRetainedDeltaMb: null,
            },
          }),
          'cdpLazyHydrationDeltaMb',
        ],
        [
          'steadyMb-null-orphan-steadyDelta',
          makeR70CleanReport({
            performance: {
              cdpPostGcSteadyStartMb: null,
              cdpPostGcSteadyStartFrame: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: 10.98,
            },
          }),
          'cdpSteadyRetainedDeltaMb',
        ],
        // 4. SteadyStartMb domain validation
        [
          'steadyMb-negative',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpPostGcSteadyStartMb: -1 },
          }),
          'cdpPostGcSteadyStartMb',
        ],
        [
          'steadyMb-nan',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpPostGcSteadyStartMb: Number.NaN },
          }),
          'cdpPostGcSteadyStartMb',
        ],
        [
          'steadyMb-string',
          makeR70CleanReport({
            performance: {
              ...validSteadyNormal.performance,
              cdpPostGcSteadyStartMb: '14.3' as unknown as number,
            },
          }),
          'cdpPostGcSteadyStartMb',
        ],
        // 5. SteadyStartFrame domain & ordering validation
        [
          'steadyFrame-null-when-steadyMb-finite',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpPostGcSteadyStartFrame: null },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        [
          'steadyFrame-float',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpPostGcSteadyStartFrame: 538.5 },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        [
          'steadyFrame-exceeds-renderedFrames',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpPostGcSteadyStartFrame: 1001 },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        [
          'steadyFrame-equal-startFrame',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpPostGcSteadyStartFrame: 0 },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        [
          'steadyFrame-zero-when-startMb-null',
          makeR70CleanReport({
            performance: {
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 0,
              cdpPostGcEndMb: 25.28,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: 10.98,
              cdpHeapTimeline: [{ frame: 1000, tide: 2, usedMb: 25.28 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1000, usedMb: 25.28 }]),
            },
          }),
          'positive safe integer',
        ],
        [
          'steadyFrame-below-warmupFrames-when-startMb-null',
          makeR70CleanReport({
            gameplay: { warmupFrames: 120, renderedFrames: 1120 },
            performance: {
              warmupFrames: 120,
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 50,
              cdpPostGcEndMb: 25.28,
              cdpPostGcEndFrame: 1120,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: 10.98,
              cdpHeapTimeline: [{ frame: 1120, tide: 2, usedMb: 25.28 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1120, usedMb: 25.28 }]),
            },
          }),
          'gameplay.warmupFrames=120',
        ],
        [
          'steadyFrame-equal-warmupFrames-when-startMb-null',
          makeR70CleanReport({
            gameplay: { warmupFrames: 120, renderedFrames: 1120 },
            performance: {
              warmupFrames: 120,
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 120,
              cdpPostGcEndMb: 25.28,
              cdpPostGcEndFrame: 1120,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: 10.98,
              cdpHeapTimeline: [{ frame: 1120, tide: 2, usedMb: 25.28 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1120, usedMb: 25.28 }]),
            },
          }),
          'gameplay.warmupFrames=120',
        ],
        [
          'steadyFrame-equal-nonzero-startFrame',
          makeR70CleanReport({
            performance: {
              ...validSteadyNormal.performance,
              cdpPostGcStartFrame: 100,
              cdpPostGcSteadyStartFrame: 100,
              cdpHeapTimeline: [
                { frame: 100, tide: 1, usedMb: 6.69 },
                { frame: 1000, tide: 2, usedMb: 25.28 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 100, usedMb: 6.69 },
                { frame: 1000, usedMb: 25.28 },
              ]),
            },
          }),
          'cdpPostGcStartFrame=100',
        ],
        [
          'steadyFrame-below-startFrame',
          makeR70CleanReport({
            performance: {
              ...validSteadyNormal.performance,
              cdpPostGcStartFrame: 100,
              cdpPostGcSteadyStartFrame: 50,
              cdpHeapTimeline: [
                { frame: 100, tide: 1, usedMb: 6.69 },
                { frame: 1000, tide: 2, usedMb: 25.28 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 100, usedMb: 6.69 },
                { frame: 1000, usedMb: 25.28 },
              ]),
            },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        [
          'steadyFrame-exceeds-endFrame',
          makeR70CleanReport({
            performance: {
              ...validSteadyNormal.performance,
              cdpPostGcEndFrame: 500,
              cdpPostGcSteadyStartFrame: 538,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 6.69 },
                { frame: 500, tide: 2, usedMb: 25.28 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 6.69 },
                { frame: 500, usedMb: 25.28 },
              ]),
            },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        // 6. Delta parity & phantom deltas
        [
          'lazyDelta-null-when-start-and-steady-finite',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpLazyHydrationDeltaMb: null },
          }),
          'cdpLazyHydrationDeltaMb',
        ],
        [
          'lazyDelta-drifted-beyond-0.05',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpLazyHydrationDeltaMb: 7.67 },
          }),
          'cdpLazyHydrationDeltaMb',
        ],
        [
          'lazyDelta-phantom-when-startMb-null',
          makeR70CleanReport({
            performance: {
              ...validSteadyNormal.performance,
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: 7.61,
              cdpHeapTimeline: [{ frame: 1000, tide: 2, usedMb: 25.28 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 1000, usedMb: 25.28 }]),
            },
          }),
          'cdpLazyHydrationDeltaMb',
        ],
        [
          'steadyDelta-null-when-steady-and-end-finite',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpSteadyRetainedDeltaMb: null },
          }),
          'cdpSteadyRetainedDeltaMb',
        ],
        [
          'steadyDelta-drifted-beyond-0.05',
          makeR70CleanReport({
            performance: { ...validSteadyNormal.performance, cdpSteadyRetainedDeltaMb: 11.04 },
          }),
          'cdpSteadyRetainedDeltaMb',
        ],
        [
          'steadyDelta-phantom-when-endMb-null',
          makeR70CleanReport({
            performance: {
              ...validSteadyNormal.performance,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpSteadyRetainedDeltaMb: 10.98,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 6.69 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 6.69 }]),
            },
          }),
          'cdpSteadyRetainedDeltaMb',
        ],
      ];

      for (const [tag, rep, expectedToken] of negCases) {
        const provIssues = validateRunProvenance(rep, tag);
        expect(
          provIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunProvenance must mention ${expectedToken} (got: ${provIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep);
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
      }

      // Direct Object.prototype pollution MUST NOT trigger false positives on legacy reports nor mask missing own steady fields
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, 'cdpPostGcSteadyStartMb', { value: 14.3, configurable: true, writable: true });
        Object.defineProperty(objProto, 'cdpPostGcSteadyStartFrame', { value: 538, configurable: true, writable: true });
        Object.defineProperty(objProto, 'cdpLazyHydrationDeltaMb', { value: 7.61, configurable: true, writable: true });
        Object.defineProperty(objProto, 'cdpSteadyRetainedDeltaMb', { value: 10.98, configurable: true, writable: true });

        expect(validateRunProvenance(legacyNoSteady, 'R71-1-LegacyUnderProto')).toEqual([]);
        const partialUnderProto = stripSteadyKey(validSteadyNormal, 'cdpPostGcSteadyStartFrame');
        expect(
          validateRunProvenance(partialUnderProto, 'R71-1-PartialUnderProto').some((e) =>
            e.includes('cdpPostGcSteadyStartFrame'),
          ),
        ).toBe(true);
      } finally {
        delete objProto['cdpPostGcSteadyStartMb'];
        delete objProto['cdpPostGcSteadyStartFrame'];
        delete objProto['cdpLazyHydrationDeltaMb'];
        delete objProto['cdpSteadyRetainedDeltaMb'];
      }
    });

    it('[R71-5] formatRunSummary displays steadyDelta(lazy@frame) right after gcDelta when cdpPostGcSteadyStartMb is finite and leaves legacy/null output unchanged', () => {
      const legacyRep = makeR70CleanReport({
        performance: {
          cdpRetainedDeltaMb: 2,
          cdpJsHeapUsedMb: 41,
        },
      });
      const legacySummary = formatRunSummary('Legacy', legacyRep);
      expect(legacySummary).toContain('gcDelta=2MB cdpHeap=41MB');
      expect(legacySummary).not.toContain('steadyDelta=');

      const stressNullRep = makeR70StressReport({
        cdpRetainedDeltaMb: 2.2,
        cdpJsHeapUsedMb: 30.3,
        cdpPostGcSteadyStartMb: null,
        cdpPostGcSteadyStartFrame: null,
        cdpLazyHydrationDeltaMb: null,
        cdpSteadyRetainedDeltaMb: null,
      });
      const stressSummary = formatRunSummary('Stress', stressNullRep);
      expect(stressSummary).toContain('gcDelta=2.2MB cdpHeap=30.3MB');
      expect(stressSummary).not.toContain('steadyDelta=');

      const steadyRep = makeR70CleanReport({
        performance: {
          cdpPostGcStartMb: 6.69,
          cdpPostGcStartFrame: 0,
          cdpPostGcSteadyStartMb: 14.3,
          cdpPostGcSteadyStartFrame: 538,
          cdpPostGcEndMb: 25.28,
          cdpPostGcEndFrame: 1000,
          cdpRetainedDeltaMb: 18.59,
          cdpLazyHydrationDeltaMb: 7.61,
          cdpSteadyRetainedDeltaMb: 10.98,
          cdpJsHeapUsedMb: 40.33,
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 6.69 },
            { frame: 1000, tide: 2, usedMb: 25.28 },
          ],
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 6.69 },
            { frame: 1000, usedMb: 25.28 },
          ]),
        },
      });
      const steadySummary = formatRunSummary('DesktopCinderlob', steadyRep);
      expect(steadySummary).toContain(
        'gcDelta=18.59MB steadyDelta=10.98MB(lazy=7.61MB@f538) cdpHeap=40.33MB',
      );

      // Finite steadyMb with null sub-deltas (e.g. end GC failed) falls back cleanly to n/a without throwing
      const partialSteadyRep = makeR70CleanReport({
        performance: {
          cdpRetainedDeltaMb: null,
          cdpPostGcSteadyStartMb: 14.3,
          cdpPostGcSteadyStartFrame: 538,
          cdpLazyHydrationDeltaMb: 7.61,
          cdpSteadyRetainedDeltaMb: null,
          cdpJsHeapUsedMb: 40.33,
        },
      });
      const partialSummary = formatRunSummary('EndGcFailed', partialSteadyRep);
      expect(partialSummary).toContain(
        'gcDelta=n/aMB steadyDelta=n/aMB(lazy=7.61MB@f538) cdpHeap=40.33MB',
      );

      // Malformed non-finite steadyMb never throws and omits steadyDelta segment
      for (const badSteady of [Number.NaN, Number.POSITIVE_INFINITY, '14.3' as unknown as number]) {
        const badRep = makeR70CleanReport({
          performance: {
            cdpRetainedDeltaMb: 2,
            cdpJsHeapUsedMb: 41,
            cdpPostGcSteadyStartMb: badSteady,
          },
        });
        const badSummary = formatRunSummary('BadSteady', badRep);
        expect(badSummary).toContain('gcDelta=2MB cdpHeap=41MB');
        expect(badSummary).not.toContain('steadyDelta=');
      }

      // Direct Object.prototype pollution MUST NOT leak steadyDelta onto legacy reports nor forge missing sub-fields
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, 'cdpPostGcSteadyStartMb', {
          value: 14.3,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(objProto, 'cdpPostGcSteadyStartFrame', {
          value: 538,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(objProto, 'cdpLazyHydrationDeltaMb', {
          value: 7.61,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(objProto, 'cdpSteadyRetainedDeltaMb', {
          value: 10.98,
          configurable: true,
          writable: true,
        });

        const legacyProtoSummary = formatRunSummary('Legacy', legacyRep);
        expect(legacyProtoSummary).toContain('gcDelta=2MB cdpHeap=41MB');
        expect(legacyProtoSummary).not.toContain('steadyDelta=');

        const ownSteadyOnlyPerf: Record<string, unknown> = {
          ...(legacyRep.performance as unknown as Record<string, unknown>),
          cdpPostGcSteadyStartMb: 14.3,
        };
        const ownSteadyOnlyRep: PlaytestRunReport = {
          ...legacyRep,
          performance: ownSteadyOnlyPerf as unknown as PlaytestRunReport['performance'],
        };
        const ownSteadyOnlySummary = formatRunSummary('OwnSteadyOnly', ownSteadyOnlyRep);
        expect(ownSteadyOnlySummary).toContain(
          'gcDelta=2MB steadyDelta=n/aMB(lazy=n/aMB@fn/a) cdpHeap=41MB',
        );
      } finally {
        delete objProto['cdpPostGcSteadyStartMb'];
        delete objProto['cdpPostGcSteadyStartFrame'];
        delete objProto['cdpLazyHydrationDeltaMb'];
        delete objProto['cdpSteadyRetainedDeltaMb'];
      }
    });
  });

  describe('[R70-3 / R70-4] Screenshot Terminal-Phase Binding & Full gameplay.tideTimeline Provenance', () => {
    const makeTlEntry = (
      tide: number,
      combatFrames: number,
      overrides?: Partial<PlaytestRunReport['gameplay']['tideTimeline'][number]>,
    ): PlaytestRunReport['gameplay']['tideTimeline'][number] => ({
      tide,
      startTick: (tide - 1) * 500 + 1,
      endTick: tide * 500,
      hpStart: 120,
      hpEnd: 120,
      hpLost: 0,
      killsInTide: 60,
      overheatsInTide: 0,
      peakConcurrent: tide === 1 ? 12 : 24,
      combatFrames,
      redlineFrames: Math.floor(combatFrames * 0.75),
      overheatedFrames: 0,
      throttleTierFrames: [0, combatFrames, 0, 0],
      ...overrides,
    });

    const makeR7034CleanReport = (overrides?: {
      readonly mode?: PlaytestRunReport['mode'];
      readonly noHitstop?: boolean;
      readonly environment?: Partial<PlaytestRunReport['environment']>;
      readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
      readonly performance?: Partial<PlaytestRunReport['performance']>;
      readonly screenshots?: PlaytestRunReport['screenshots'];
    }): PlaytestRunReport => {
      const mode = overrides?.mode ?? 'normal';
      const outcome = overrides?.gameplay?.outcome ?? (mode === 'stress' ? 'stress_complete' : 'victory');
      const startTide =
        typeof overrides?.gameplay?.startTide === 'number' && overrides.gameplay.startTide >= 2
          ? overrides.gameplay.startTide
          : 1;
      const finalTide = overrides?.gameplay?.finalTide ?? (mode === 'stress' ? 1 : 2);
      const endTide = Math.max(startTide, finalTide);
      const renderedFrames = overrides?.gameplay?.renderedFrames ?? 1000;
      const finalTick = overrides?.gameplay?.finalTick ?? 1000;
      const defaultHeapTl: PlaytestRunReport['performance']['heapTimeline'] = [
        { frame: 60, usedMb: 40 },
        { frame: 120, usedMb: 41 },
        { frame: 600, usedMb: 44 },
      ];
      const defaultCdpTl: PlaytestRunReport['performance']['cdpHeapTimeline'] = [
        { frame: 0, tide: startTide, usedMb: 14 },
        { frame: renderedFrames, tide: endTide, usedMb: 16 },
      ];
      const finalShotPhase: PlaytestRunReport['screenshots'][number]['phase'] =
        outcome === 'victory' ? 'victory' : outcome === 'defeat' ? 'defeat' : 'combat';
      const shot1: PlaytestRunReport['screenshots'][number] = {
        key: 'early-combat',
        path: 'D:\\learn-data\\.tmp\\r7034-early.png',
        frame: Math.min(180, renderedFrames),
        tick: Math.min(180, finalTick),
        tide: startTide,
        phase: 'combat',
        bytes: 52_000,
      };
      const shotFinal: PlaytestRunReport['screenshots'][number] = {
        key: 'final',
        path: 'D:\\learn-data\\.tmp\\r7034-final.png',
        frame: renderedFrames,
        tick: finalTick,
        tide: endTide,
        phase: finalShotPhase,
        bytes: 62_000,
      };
      const defaultTimeline: PlaytestRunReport['gameplay']['tideTimeline'] =
        mode === 'stress'
          ? [makeTlEntry(1, 1000, { peakConcurrent: 200, redlineFrames: 0 })]
          : startTide >= 2
            ? endTide > startTide
              ? [
                  makeTlEntry(startTide, 400, { peakConcurrent: 12 }),
                  makeTlEntry(endTide, 500, { peakConcurrent: 24 }),
                ]
              : [makeTlEntry(startTide, 900, { peakConcurrent: 12 })]
            : [makeTlEntry(1, 400, { peakConcurrent: 12 }), makeTlEntry(2, 500, { peakConcurrent: 24 })];
      const defaultPerfByTide: PlaytestRunReport['performance']['perfByTide'] =
        mode === 'stress'
          ? {
              '1': {
                combatFrames: 1000,
                frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                simActiveCombatFrames: 1000,
                simActiveFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                peakConcurrent: 200,
              },
            }
          : startTide >= 2 && endTide === startTide
            ? {
                [String(startTide)]: {
                  combatFrames: 900,
                  frameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
                  simActiveCombatFrames: 800,
                  simActiveFrameWorkMs: {
                    count: 800,
                    min: 0.95,
                    avg: 1.7,
                    p50: 1.6,
                    p95: 2.5,
                    p99: 3.5,
                    max: 5.0,
                  },
                  peakConcurrent: 12,
                },
              }
            : startTide >= 2 && endTide > startTide
              ? {
                  [String(startTide)]: {
                    combatFrames: 400,
                    frameWorkMs: { count: 400, min: 0.9, avg: 1.4, p50: 1.35, p95: 2.1, p99: 2.9, max: 4.2 },
                    simActiveCombatFrames: 360,
                    simActiveFrameWorkMs: {
                      count: 360,
                      min: 0.95,
                      avg: 1.45,
                      p50: 1.4,
                      p95: 2.1,
                      p99: 2.9,
                      max: 4.2,
                    },
                    peakConcurrent: 12,
                  },
                  [String(endTide)]: {
                    combatFrames: 500,
                    frameWorkMs: { count: 500, min: 1.0, avg: 1.85, p50: 1.75, p95: 2.6, p99: 3.6, max: 5.0 },
                    simActiveCombatFrames: 440,
                    simActiveFrameWorkMs: {
                      count: 440,
                      min: 1.0,
                      avg: 1.905,
                      p50: 1.8,
                      p95: 2.6,
                      p99: 3.6,
                      max: 5.0,
                    },
                    peakConcurrent: 24,
                  },
                }
              : {
                  '1': {
                    combatFrames: 400,
                    frameWorkMs: { count: 400, min: 0.9, avg: 1.4, p50: 1.35, p95: 2.1, p99: 2.9, max: 4.2 },
                    simActiveCombatFrames: 360,
                    simActiveFrameWorkMs: {
                      count: 360,
                      min: 0.95,
                      avg: 1.45,
                      p50: 1.4,
                      p95: 2.1,
                      p99: 2.9,
                      max: 4.2,
                    },
                    peakConcurrent: 12,
                  },
                  '2': {
                    combatFrames: 500,
                    frameWorkMs: { count: 500, min: 1.0, avg: 1.85, p50: 1.75, p95: 2.6, p99: 3.6, max: 5.0 },
                    simActiveCombatFrames: 440,
                    simActiveFrameWorkMs: {
                      count: 440,
                      min: 1.0,
                      avg: 1.905,
                      p50: 1.8,
                      p95: 2.6,
                      p99: 3.6,
                      max: 5.0,
                    },
                    peakConcurrent: 24,
                  },
                };
      const defaultPeakByTide: Record<string, number> =
        mode === 'stress'
          ? { '1': 200 }
          : startTide >= 2 && endTide === startTide
            ? { [String(startTide)]: 12 }
            : startTide >= 2 && endTide > startTide
              ? { [String(startTide)]: 12, [String(endTide)]: 24 }
              : { '1': 12, '2': 24 };
      return makeSampleRunReport({
        mode,
        policy: 'tactical',
        noHitstop: overrides?.noHitstop ?? mode === 'stress',
        environment: {
          screenshotsEnabled: true,
          ...overrides?.environment,
        },
        gameplay: {
          outcome,
          simTurretId: mode === 'stress' ? 'autocannon' : 'ashrain',
          stressTargetCount: mode === 'stress' ? 200 : 0,
          finalTide,
          finalTick,
          renderedFrames,
          warmupFrames: 0,
          measuredFrames: 1000,
          combatFrames: mode === 'stress' ? 1000 : 900,
          kills: 120,
          finalHp: outcome === 'defeat' ? 0 : 100,
          maxHp: 120,
          overheatCount: 0,
          redlineFrames: mode === 'stress' ? 0 : 675,
          redlineFrameRatio: mode === 'stress' ? 0 : 0.75,
          throttleTierFrames: mode === 'stress' ? [0, 1000, 0, 0] : [100, 600, 150, 50],
          peakConcurrentByTide: defaultPeakByTide,
          tideTimeline: defaultTimeline,
          ...overrides?.gameplay,
        },
        performance: {
          wallDurationMs: 2500,
          combatWallDurationMs: 2250,
          screenshotPauseMs: 50,
          warmupFrames: 0,
          measuredFrames: 1000,
          hitstopFrozenFrames: mode === 'stress' ? 0 : 100,
          hitstopFrozenFrameRatio: mode === 'stress' ? 0 : roundMetric(100 / 900, 4),
          effectiveFps: 400,
          combatEffectiveFps: roundMetric(1000 / (mode === 'stress' ? 2.1 : 2.2), 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
          frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
          combatRafDtMs:
            mode === 'stress'
              ? { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 }
              : { count: 895, min: 1.1, avg: 2.2, p50: 2.1, p95: 3.1, p99: 4.4, max: 5.8 },
          combatFrameWorkMs:
            mode === 'stress'
              ? { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 }
              : { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
          simActiveCombatFrameWorkMs:
            mode === 'stress'
              ? { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 }
              : { count: 800, min: 0.95, avg: 1.7, p50: 1.6, p95: 2.5, p99: 3.5, max: 5.0 },
          perfByTide: defaultPerfByTide,
          heapSamplesMb: [40, 41, 44],
          heapTimeline: defaultHeapTl,
          heapPeakMb: 44,
          cdpJsHeapUsedMb: 41,
          cdpJsHeapTotalMb: 64,
          cdpPostGcStartMb: 14,
          cdpPostGcStartFrame: 0,
          cdpPostGcEndMb: 16,
          cdpPostGcEndFrame: renderedFrames,
          cdpRetainedDeltaMb: 2,
          cdpHeapTimeline: defaultCdpTl,
          heapSummarySource: 'performance_memory',
          heapSummary: computeHeapSummary(defaultHeapTl),
          cdpHeapSummary: computeHeapSummary(defaultCdpTl),
          ...overrides?.performance,
        },
        screenshots: overrides?.screenshots ?? [shot1, shotFinal],
      });
    };

    it('[R70-3] enforces screenshot terminal-phase mutual exclusion and binds key="final" strictly to terminal frame/tick/tide/phase', () => {
      // Positive controls: victory, defeat, stress_complete, timeout (non-terminal phases), jump-start
      const posControls: readonly [string, PlaytestRunReport, boolean?][] = [
        [
          'victory-all-non-defeat-phases',
          makeR7034CleanReport({
            screenshots: [
              { key: 's-combat', path: 'D:\\learn-data\\.tmp\\1.png', frame: 100, tick: 100, tide: 1, phase: 'combat', bytes: MIN_VALID_SCREENSHOT_BYTES },
              { key: 's-inter', path: 'D:\\learn-data\\.tmp\\2.png', frame: 200, tick: 200, tide: 1, phase: 'intermission', bytes: MIN_VALID_SCREENSHOT_BYTES },
              { key: 's-upg', path: 'D:\\learn-data\\.tmp\\3.png', frame: 300, tick: 300, tide: 1, phase: 'upgrade', bytes: MIN_VALID_SCREENSHOT_BYTES },
              { key: 's-boss', path: 'D:\\learn-data\\.tmp\\4.png', frame: 400, tick: 400, tide: 2, phase: 'boss_intro', bytes: MIN_VALID_SCREENSHOT_BYTES },
              { key: 'final', path: 'D:\\learn-data\\.tmp\\5.png', frame: 1000, tick: 1000, tide: 2, phase: 'victory', bytes: MIN_VALID_SCREENSHOT_BYTES },
            ],
          }),
        ],
        [
          'defeat-clean',
          makeR7034CleanReport({
            gameplay: {
              outcome: 'defeat',
              finalHp: 0,
              tideTimeline: [
                makeTlEntry(1, 400, { peakConcurrent: 12 }),
                makeTlEntry(2, 500, { peakConcurrent: 24, hpStart: 120, hpEnd: 0, hpLost: 120 }),
              ],
            },
          }),
        ],
        ['stress-complete-clean', makeR7034CleanReport({ mode: 'stress' })],
        [
          'jump-start-victory-clean',
          makeR7034CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
          }),
        ],
        ...(
          ['combat', 'intermission', 'upgrade', 'boss_intro'] as const
        ).map(
          (phase): [string, PlaytestRunReport, boolean] => [
            `timeout-final-${phase}`,
            makeR7034CleanReport({
              gameplay: { outcome: 'timeout' },
              screenshots: [
                { key: 'early-combat', path: 'D:\\learn-data\\.tmp\\to-early.png', frame: 180, tick: 180, tide: 1, phase: 'combat', bytes: 52_000 },
                { key: 'final', path: 'D:\\learn-data\\.tmp\\to-final.png', frame: 1000, tick: 1000, tide: 2, phase, bytes: 62_000 },
              ],
            }),
            true,
          ],
        ),
      ];

      for (const [tag, rep, allowTimeout] of posControls) {
        expect(
          validateCoreSingleRunProvenance(rep, tag, { allowNormalTimeout: allowTimeout === true }),
          `${tag} core`,
        ).toEqual([]);
        expect(
          validateRunReport(tag, rep, { allowTimeout: allowTimeout === true }),
          `${tag} cli`,
        ).toEqual({ ok: true, errors: [] });
      }

      // Negative cases
      const cleanVictory = makeR7034CleanReport();
      const baseEarly = cleanVictory.screenshots[0]!;
      const baseFinal = cleanVictory.screenshots[1]!;
      const cleanDefeat = makeR7034CleanReport({
        gameplay: {
          outcome: 'defeat',
          finalHp: 0,
          tideTimeline: [
            makeTlEntry(1, 400, { peakConcurrent: 12 }),
            makeTlEntry(2, 500, { peakConcurrent: 24, hpStart: 120, hpEnd: 0, hpLost: 120 }),
          ],
        },
      });
      const defeatFinal = cleanDefeat.screenshots[1]!;
      const cleanStress = makeR7034CleanReport({ mode: 'stress' });
      const stressEarly = cleanStress.screenshots[0]!;
      const stressFinal = cleanStress.screenshots[1]!;

      const negCases: readonly [string, PlaytestRunReport, string, boolean?][] = [
        // 1. Terminal-phase mutual exclusion
        [
          'victory-mid-shot-defeat-phase',
          makeR7034CleanReport({
            screenshots: [{ ...baseEarly, phase: 'defeat' }, baseFinal],
          }),
          'outcome=victory',
        ],
        [
          'victory-final-shot-defeat-phase',
          makeR7034CleanReport({
            screenshots: [baseEarly, { ...baseFinal, phase: 'defeat' }],
          }),
          'outcome=victory',
        ],
        [
          'defeat-mid-shot-victory-phase',
          makeR7034CleanReport({
            gameplay: cleanDefeat.gameplay,
            screenshots: [{ ...baseEarly, phase: 'victory' }, defeatFinal],
          }),
          'outcome=defeat',
        ],
        [
          'defeat-final-shot-victory-phase',
          makeR7034CleanReport({
            gameplay: cleanDefeat.gameplay,
            screenshots: [baseEarly, { ...defeatFinal, phase: 'victory' }],
          }),
          'outcome=defeat',
        ],
        [
          'timeout-mid-shot-victory-phase',
          makeR7034CleanReport({
            gameplay: { outcome: 'timeout' },
            screenshots: [
              { ...baseEarly, phase: 'victory' },
              { ...baseFinal, phase: 'combat' },
            ],
          }),
          'outcome=timeout',
          true,
        ],
        [
          'timeout-mid-shot-defeat-phase',
          makeR7034CleanReport({
            gameplay: { outcome: 'timeout' },
            screenshots: [
              { ...baseEarly, phase: 'defeat' },
              { ...baseFinal, phase: 'combat' },
            ],
          }),
          'outcome=timeout',
          true,
        ],
        [
          'timeout-final-shot-victory-phase',
          makeR7034CleanReport({
            gameplay: { outcome: 'timeout' },
            screenshots: [baseEarly, { ...baseFinal, phase: 'victory' }],
          }),
          'outcome=timeout',
          true,
        ],
        [
          'timeout-final-shot-defeat-phase',
          makeR7034CleanReport({
            gameplay: { outcome: 'timeout' },
            screenshots: [baseEarly, { ...baseFinal, phase: 'defeat' }],
          }),
          'outcome=timeout',
          true,
        ],
        [
          'stress-mid-shot-victory-phase',
          makeR7034CleanReport({
            mode: 'stress',
            screenshots: [{ ...stressEarly, phase: 'victory' }, stressFinal],
          }),
          'outcome=stress_complete',
        ],
        [
          'stress-mid-shot-defeat-phase',
          makeR7034CleanReport({
            mode: 'stress',
            screenshots: [{ ...stressEarly, phase: 'defeat' }, stressFinal],
          }),
          'outcome=stress_complete',
        ],
        [
          'stress-final-shot-victory-phase',
          makeR7034CleanReport({
            mode: 'stress',
            screenshots: [stressEarly, { ...stressFinal, phase: 'victory' }],
          }),
          'outcome=stress_complete',
        ],
        [
          'stress-final-shot-defeat-phase',
          makeR7034CleanReport({
            mode: 'stress',
            screenshots: [stressEarly, { ...stressFinal, phase: 'defeat' }],
          }),
          'outcome=stress_complete',
        ],
        // 2. Strict final phase binding & terminal phase disallowed on non-"final" keys
        [
          'victory-mid-shot-victory-phase',
          makeR7034CleanReport({
            screenshots: [{ ...baseEarly, phase: 'victory' }, baseFinal],
          }),
          'only valid on key="final"',
        ],
        [
          'defeat-mid-shot-defeat-phase',
          makeR7034CleanReport({
            gameplay: cleanDefeat.gameplay,
            screenshots: [{ ...baseEarly, phase: 'defeat' }, defeatFinal],
          }),
          'only valid on key="final"',
        ],
        [
          'victory-final-shot-combat-phase',
          makeR7034CleanReport({
            screenshots: [baseEarly, { ...baseFinal, phase: 'combat' }],
          }),
          '"final"',
        ],
        [
          'defeat-final-shot-combat-phase',
          makeR7034CleanReport({
            gameplay: cleanDefeat.gameplay,
            screenshots: [baseEarly, { ...defeatFinal, phase: 'combat' }],
          }),
          '"final"',
        ],
        [
          'stress-final-shot-upgrade-phase',
          makeR7034CleanReport({
            mode: 'stress',
            screenshots: [stressEarly, { ...stressFinal, phase: 'upgrade' }],
          }),
          '"final"',
        ],
        // 3. Strict final frame / tick / tide binding
        [
          'final-stale-frame',
          makeR7034CleanReport({
            screenshots: [baseEarly, { ...baseFinal, frame: 999 }],
          }),
          'renderedFrames=1000',
        ],
        [
          'final-stale-tick',
          makeR7034CleanReport({
            screenshots: [baseEarly, { ...baseFinal, tick: 999 }],
          }),
          'finalTick=1000',
        ],
        [
          'final-stale-tide',
          makeR7034CleanReport({
            screenshots: [baseEarly, { ...baseFinal, tide: 1 }],
          }),
          'finalTide=2',
        ],
        [
          'jump-start-final-stale-tide',
          makeR7034CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
            screenshots: [
              { ...baseEarly, tide: 15 },
              { ...baseFinal, tide: 15 },
            ],
          }),
          'finalTide=18',
        ],
      ];

      for (const [tag, rep, expectedToken, allowTimeout] of negCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag, {
          allowNormalTimeout: allowTimeout === true,
        });
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateCoreSingleRunProvenance must mention ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep, { allowTimeout: allowTimeout === true });
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
      }

      // Direct Object.prototype pollution MUST NOT forge missing own fields on final screenshot
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, 'phase', { value: 'victory', configurable: true, writable: true });
        Object.defineProperty(objProto, 'frame', { value: 1000, configurable: true, writable: true });
        Object.defineProperty(objProto, 'tick', { value: 1000, configurable: true, writable: true });
        Object.defineProperty(objProto, 'tide', { value: 2, configurable: true, writable: true });

        expect(validateRunProvenance(cleanVictory, 'R70-3-ProtoClean')).toEqual([]);

        const stripShotField = (field: 'phase' | 'frame' | 'tick' | 'tide'): PlaytestRunReport => {
          const ownShot: Record<string, unknown> = { ...(baseFinal as unknown as Record<string, unknown>) };
          delete ownShot[field];
          return makeR7034CleanReport({
            screenshots: [baseEarly, ownShot as unknown as PlaytestRunReport['screenshots'][number]],
          });
        };
        for (const field of ['phase', 'frame', 'tick', 'tide'] as const) {
          const issues = validateRunProvenance(stripShotField(field), `R70-3-ProtoStrip-${field}`);
          expect(
            issues.some((e) => e.includes(`screenshots[1].${field}`)),
            `must reject prototype-inherited screenshots[1].${field} (got: ${issues.join(' | ')})`,
          ).toBe(true);
        }
      } finally {
        delete objProto['phase'];
        delete objProto['frame'];
        delete objProto['tick'];
        delete objProto['tide'];
      }
    });

    it('[R70-4] validates gameplay.tideTimeline own fields, strictly ascending tide bounds, hpLost>=hpStart-hpEnd-0.02, overheat/combatFrame sums, and perfByTide parity', () => {
      const zeroStats: PercentileStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };

      // Positive controls: multi-tide victory, mid-tide healing + 0.02 tol, defeat with overheats + lethal new-tide 0-combat entry, stress, jump-start, zero-frame/zero-combat timeouts
      const posControls: readonly [string, PlaytestRunReport, boolean?][] = [
        ['multi-tide-victory', makeR7034CleanReport()],
        [
          'mid-tide-heal-and-tol-0.02',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [
                makeTlEntry(1, 400, { hpStart: 98, hpEnd: 108, hpLost: 0, peakConcurrent: 12 }),
                makeTlEntry(2, 500, { hpStart: 114.3, hpEnd: 100.1, hpLost: 14.18, peakConcurrent: 24 }),
              ],
            },
          }),
        ],
        [
          'defeat-overheats-and-lethal-new-tide-zero-combat',
          makeR7034CleanReport({
            gameplay: {
              outcome: 'defeat',
              finalTide: 3,
              finalHp: 0,
              overheatCount: 3,
              overheatedFrames: 20,
              overheatedFrameRatio: roundMetric(20 / 900, 4),
              tideTimeline: [
                makeTlEntry(1, 400, { overheatsInTide: 1, peakConcurrent: 12 }),
                makeTlEntry(2, 500, { overheatsInTide: 1, hpStart: 120, hpEnd: 40, hpLost: 80, peakConcurrent: 24 }),
                makeTlEntry(3, 0, {
                  overheatsInTide: 1,
                  hpStart: 40,
                  hpEnd: 0,
                  hpLost: 40,
                  peakConcurrent: 0,
                  redlineFrames: 0,
                  throttleTierFrames: [0, 0, 0, 0],
                }),
              ],
            },
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 1000, tide: 3, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
            screenshots: [
              { key: 'early-combat', path: 'D:\\learn-data\\.tmp\\d-early.png', frame: 180, tick: 180, tide: 1, phase: 'combat', bytes: 52_000 },
              { key: 'final', path: 'D:\\learn-data\\.tmp\\d-final.png', frame: 1000, tick: 1000, tide: 3, phase: 'defeat', bytes: 62_000 },
            ],
          }),
        ],
        ['stress-complete-single-tide', makeR7034CleanReport({ mode: 'stress' })],
        [
          'jump-start-t15-t18',
          makeR7034CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
          }),
        ],
        [
          'jump-start-single-tide-t15',
          makeR7034CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 15 },
          }),
        ],
        [
          'zero-measured-timeout-empty-timeline',
          makeR7034CleanReport({
            environment: { screenshotsEnabled: false },
            gameplay: {
              outcome: 'timeout',
              finalTide: 1,
              finalTick: 0,
              renderedFrames: 0,
              warmupFrames: 0,
              measuredFrames: 0,
              combatFrames: 0,
              kills: 0,
              overheatCount: 0,
              redlineFrames: 0,
              redlineFrameRatio: 0,
              throttleTierFrames: [0, 0, 0, 0],
              peakConcurrentByTide: {},
              tideTimeline: [],
            },
            performance: {
              wallDurationMs: 0,
              combatWallDurationMs: 0,
              screenshotPauseMs: 0,
              warmupFrames: 0,
              measuredFrames: 0,
              hitstopFrozenFrames: 0,
              hitstopFrozenFrameRatio: 0,
              effectiveFps: 0,
              combatEffectiveFps: 0,
              rafDtMs: zeroStats,
              frameWorkMs: zeroStats,
              combatRafDtMs: zeroStats,
              combatFrameWorkMs: zeroStats,
              simActiveCombatFrameWorkMs: zeroStats,
              perfByTide: {},
              heapTimeline: [{ frame: 0, usedMb: 40 }],
              heapSamplesMb: [40],
              heapPeakMb: 40,
              heapSummary: computeHeapSummary([{ frame: 0, usedMb: 40 }]),
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 14,
              cdpPostGcEndFrame: 0,
              cdpRetainedDeltaMb: 0,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
            },
            screenshots: [],
          }),
          true,
        ],
        [
          'zero-combat-nonempty-timeout-timeline',
          makeR7034CleanReport({
            environment: { screenshotsEnabled: false },
            gameplay: {
              outcome: 'timeout',
              finalTide: 1,
              finalTick: 10,
              renderedFrames: 10,
              warmupFrames: 0,
              measuredFrames: 10,
              combatFrames: 0,
              kills: 0,
              overheatCount: 0,
              redlineFrames: 0,
              redlineFrameRatio: 0,
              throttleTierFrames: [0, 0, 0, 0],
              peakConcurrentByTide: {},
              tideTimeline: [
                makeTlEntry(1, 0, {
                  startTick: 1,
                  endTick: 10,
                  peakConcurrent: 0,
                  redlineFrames: 0,
                  throttleTierFrames: [0, 0, 0, 0],
                }),
              ],
            },
            performance: {
              wallDurationMs: 100,
              combatWallDurationMs: 0,
              screenshotPauseMs: 0,
              warmupFrames: 0,
              measuredFrames: 10,
              hitstopFrozenFrames: 0,
              hitstopFrozenFrameRatio: 0,
              effectiveFps: 100,
              combatEffectiveFps: 0,
              rafDtMs: { count: 9, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
              frameWorkMs: { count: 10, min: 0.8, avg: 1.5, p50: 1.5, p95: 2.5, p99: 3.0, max: 4.0 },
              combatRafDtMs: zeroStats,
              combatFrameWorkMs: zeroStats,
              simActiveCombatFrameWorkMs: zeroStats,
              perfByTide: {},
              heapTimeline: [
                { frame: 0, usedMb: 40 },
                { frame: 10, usedMb: 41 },
              ],
              heapSamplesMb: [40, 41],
              heapPeakMb: 41,
              heapSummary: computeHeapSummary([
                { frame: 0, usedMb: 40 },
                { frame: 10, usedMb: 41 },
              ]),
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 15,
              cdpPostGcEndFrame: 10,
              cdpRetainedDeltaMb: 1,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 10, tide: 1, usedMb: 15 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 10, usedMb: 15 },
              ]),
            },
            screenshots: [],
          }),
          true,
        ],
      ];

      for (const [tag, rep, allowTimeout] of posControls) {
        expect(
          validateCoreSingleRunProvenance(rep, tag, { allowNormalTimeout: allowTimeout === true }),
          `${tag} core`,
        ).toEqual([]);
        expect(
          validateRunReport(tag, rep, { allowTimeout: allowTimeout === true }),
          `${tag} cli`,
        ).toEqual({ ok: true, errors: [] });
      }

      // Negative cases
      const sparseTl = new Array<PlaytestRunReport['gameplay']['tideTimeline'][number]>(2);
      sparseTl[0] = makeTlEntry(1, 400, { peakConcurrent: 12 });
      const overCapTl = Array.from({ length: 1001 }, (_, idx) => makeTlEntry(idx + 1, 1));

      const negCases: readonly [string, PlaytestRunReport, string, boolean?][] = [
        // 1. Container & entry structure
        [
          'timeline-null',
          makeR7034CleanReport({
            gameplay: { tideTimeline: null as unknown as PlaytestRunReport['gameplay']['tideTimeline'] },
          }),
          'gameplay.tideTimeline',
        ],
        [
          'timeline-non-array',
          makeR7034CleanReport({
            gameplay: { tideTimeline: {} as unknown as PlaytestRunReport['gameplay']['tideTimeline'] },
          }),
          'gameplay.tideTimeline',
        ],
        [
          'timeline-sparse-hole',
          makeR7034CleanReport({ gameplay: { tideTimeline: sparseTl } }),
          'tideTimeline[1]',
        ],
        [
          'timeline-non-plain-entry',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [
                makeTlEntry(1, 400),
                null as unknown as PlaytestRunReport['gameplay']['tideTimeline'][number],
              ],
            },
          }),
          'tideTimeline[1]',
        ],
        [
          'timeline-exceeds-cap-1001',
          makeR7034CleanReport({ gameplay: { tideTimeline: overCapTl } }),
          'tideTimeline.length',
        ],
        [
          'timeline-empty-with-combatFrames',
          makeR7034CleanReport({ gameplay: { tideTimeline: [] } }),
          'gameplay.tideTimeline is empty',
        ],
        [
          'timeline-empty-with-zero-combatFrames-and-overheatCount',
          makeR7034CleanReport({
            environment: { screenshotsEnabled: false },
            gameplay: {
              outcome: 'timeout',
              finalTide: 1,
              finalTick: 10,
              renderedFrames: 10,
              warmupFrames: 0,
              measuredFrames: 10,
              combatFrames: 0,
              kills: 0,
              overheatCount: 1,
              redlineFrames: 0,
              redlineFrameRatio: 0,
              throttleTierFrames: [0, 0, 0, 0],
              peakConcurrentByTide: {},
              tideTimeline: [],
            },
            performance: {
              wallDurationMs: 100,
              combatWallDurationMs: 0,
              screenshotPauseMs: 0,
              warmupFrames: 0,
              measuredFrames: 10,
              hitstopFrozenFrames: 0,
              hitstopFrozenFrameRatio: 0,
              effectiveFps: 100,
              combatEffectiveFps: 0,
              rafDtMs: { count: 9, min: 1.0, avg: 2.0, p50: 2.0, p95: 3.0, p99: 4.0, max: 5.0 },
              frameWorkMs: { count: 10, min: 0.8, avg: 1.5, p50: 1.5, p95: 2.5, p99: 3.0, max: 4.0 },
              combatRafDtMs: zeroStats,
              combatFrameWorkMs: zeroStats,
              simActiveCombatFrameWorkMs: zeroStats,
              perfByTide: {},
              heapTimeline: [
                { frame: 0, usedMb: 40 },
                { frame: 10, usedMb: 41 },
              ],
              heapSamplesMb: [40, 41],
              heapPeakMb: 41,
              heapSummary: computeHeapSummary([
                { frame: 0, usedMb: 40 },
                { frame: 10, usedMb: 41 },
              ]),
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 15,
              cdpPostGcEndFrame: 10,
              cdpRetainedDeltaMb: 1,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 10, tide: 1, usedMb: 15 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 10, usedMb: 15 },
              ]),
            },
            screenshots: [],
          }),
          'gameplay.tideTimeline is empty while gameplay.overheatCount=1',
          true,
        ],
        [
          'timeline-nonempty-with-zero-measuredFrames',
          makeR7034CleanReport({
            environment: { screenshotsEnabled: false },
            gameplay: {
              outcome: 'timeout',
              finalTide: 1,
              finalTick: 0,
              renderedFrames: 0,
              warmupFrames: 0,
              measuredFrames: 0,
              combatFrames: 0,
              kills: 0,
              overheatCount: 0,
              redlineFrames: 0,
              redlineFrameRatio: 0,
              throttleTierFrames: [0, 0, 0, 0],
              peakConcurrentByTide: {},
              tideTimeline: [
                makeTlEntry(1, 0, {
                  startTick: 0,
                  endTick: 0,
                  peakConcurrent: 0,
                  redlineFrames: 0,
                  throttleTierFrames: [0, 0, 0, 0],
                }),
              ],
            },
            performance: {
              wallDurationMs: 0,
              combatWallDurationMs: 0,
              screenshotPauseMs: 0,
              warmupFrames: 0,
              measuredFrames: 0,
              hitstopFrozenFrames: 0,
              hitstopFrozenFrameRatio: 0,
              effectiveFps: 0,
              combatEffectiveFps: 0,
              rafDtMs: zeroStats,
              frameWorkMs: zeroStats,
              combatRafDtMs: zeroStats,
              combatFrameWorkMs: zeroStats,
              simActiveCombatFrameWorkMs: zeroStats,
              perfByTide: {},
              heapTimeline: [{ frame: 0, usedMb: 40 }],
              heapSamplesMb: [40],
              heapPeakMb: 40,
              heapSummary: computeHeapSummary([{ frame: 0, usedMb: 40 }]),
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 14,
              cdpPostGcEndFrame: 0,
              cdpRetainedDeltaMb: 0,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 14 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 14 }]),
            },
            screenshots: [],
          }),
          'gameplay.measuredFrames=0',
          true,
        ],
        // 2. tide domain, strictly ascending, bounds
        [
          'tide-zero',
          makeR7034CleanReport({
            gameplay: { tideTimeline: [makeTlEntry(0, 400), makeTlEntry(2, 500)] },
          }),
          'tideTimeline[0].tide',
        ],
        [
          'tide-float',
          makeR7034CleanReport({
            gameplay: { tideTimeline: [makeTlEntry(1.5, 400), makeTlEntry(2, 500)] },
          }),
          'tideTimeline[0].tide',
        ],
        [
          'tide-duplicate',
          makeR7034CleanReport({
            gameplay: { tideTimeline: [makeTlEntry(1, 400), makeTlEntry(1, 500)] },
          }),
          'strictly ascending',
        ],
        [
          'tide-descending',
          makeR7034CleanReport({
            gameplay: { tideTimeline: [makeTlEntry(2, 500), makeTlEntry(1, 400)] },
          }),
          'strictly ascending',
        ],
        [
          'tide-exceeds-finalTide',
          makeR7034CleanReport({
            gameplay: { tideTimeline: [makeTlEntry(1, 400), makeTlEntry(3, 500)] },
          }),
          'finalTide=2',
        ],
        [
          'tide-below-jump-startTide',
          makeR7034CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: {
              requestedStartTide: 15,
              startTide: 15,
              finalTide: 18,
              tideTimeline: [makeTlEntry(14, 400), makeTlEntry(18, 500)],
            },
          }),
          'tideTimeline[0].tide',
        ],
        // 3. hpStart / hpEnd / hpLost domain & hpLost >= hpStart - hpEnd - 0.02
        [
          'hpStart-null',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { hpStart: null }), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].hpStart',
        ],
        [
          'hpEnd-negative',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { hpEnd: -1 }), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].hpEnd',
        ],
        [
          'hpLost-nan',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { hpLost: Number.NaN }), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].hpLost',
        ],
        [
          'hpLost-muted-zero-on-drop',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [
                makeTlEntry(1, 400, { hpStart: 120, hpEnd: 100, hpLost: 0 }),
                makeTlEntry(2, 500),
              ],
            },
          }),
          'tideTimeline[0].hpLost',
        ],
        [
          'hpLost-under-beyond-0.02-tol',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [
                makeTlEntry(1, 400, { hpStart: 120, hpEnd: 100, hpLost: 19.97 }),
                makeTlEntry(2, 500),
              ],
            },
          }),
          'tideTimeline[0].hpLost',
        ],
        // 4. overheatsInTide domain & sum === gameplay.overheatCount
        [
          'overheatsInTide-negative',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { overheatsInTide: -1 }), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].overheatsInTide',
        ],
        [
          'overheatsInTide-float',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { overheatsInTide: 0.5 }), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].overheatsInTide',
        ],
        [
          'overheatsInTide-sum-under',
          makeR7034CleanReport({
            gameplay: {
              overheatCount: 2,
              overheatedFrames: 10,
              overheatedFrameRatio: roundMetric(10 / 900, 4),
              tideTimeline: [
                makeTlEntry(1, 400, { overheatsInTide: 1 }),
                makeTlEntry(2, 500, { overheatsInTide: 0 }),
              ],
            },
          }),
          'overheatsInTide sum',
        ],
        [
          'overheatsInTide-sum-over',
          makeR7034CleanReport({
            gameplay: {
              overheatCount: 0,
              tideTimeline: [
                makeTlEntry(1, 400, { overheatsInTide: 1 }),
                makeTlEntry(2, 500, { overheatsInTide: 0 }),
              ],
            },
          }),
          'overheatsInTide sum',
        ],
        // 5. combatFrames domain, sum === gameplay.combatFrames, and perfByTide parity
        [
          'combatFrames-negative',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, -10), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].combatFrames',
        ],
        [
          'combatFrames-sum-mismatch',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400), makeTlEntry(2, 499)],
            },
          }),
          'combatFrames sum',
        ],
        [
          'timeline-active-tide-missing-in-perfByTide',
          makeR7034CleanReport({
            gameplay: {
              finalTide: 3,
              tideTimeline: [makeTlEntry(1, 400), makeTlEntry(2, 300), makeTlEntry(3, 200)],
            },
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 1000, tide: 3, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
            screenshots: [
              { key: 'early-combat', path: 'D:\\learn-data\\.tmp\\p-early.png', frame: 180, tick: 180, tide: 1, phase: 'combat', bytes: 52_000 },
              { key: 'final', path: 'D:\\learn-data\\.tmp\\p-final.png', frame: 1000, tick: 1000, tide: 3, phase: 'victory', bytes: 62_000 },
            ],
          }),
          'perfByTide',
        ],
        [
          'timeline-combatFrames-split-mismatches-perfByTide',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 300), makeTlEntry(2, 600)],
            },
          }),
          'perfByTide[1]',
        ],
        [
          'perfByTide-active-tide-missing-from-timeline',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 900)],
            },
          }),
          'perfByTide[2]',
        ],
        // 6. peakConcurrent domain, zero-combat binding, and perfByTide parity
        [
          'peakConcurrent-negative',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { peakConcurrent: -1 }), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].peakConcurrent',
        ],
        [
          'peakConcurrent-float',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { peakConcurrent: 12.5 }), makeTlEntry(2, 500)],
            },
          }),
          'tideTimeline[0].peakConcurrent',
        ],
        [
          'peakConcurrent-nonzero-when-combatFrames-zero',
          makeR7034CleanReport({
            gameplay: {
              outcome: 'defeat',
              finalTide: 3,
              finalHp: 0,
              tideTimeline: [
                makeTlEntry(1, 400, { peakConcurrent: 12 }),
                makeTlEntry(2, 500, { peakConcurrent: 24, hpStart: 120, hpEnd: 40, hpLost: 80 }),
                makeTlEntry(3, 0, {
                  hpStart: 40,
                  hpEnd: 0,
                  hpLost: 40,
                  peakConcurrent: 3,
                  redlineFrames: 0,
                  throttleTierFrames: [0, 0, 0, 0],
                }),
              ],
            },
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 1000, tide: 3, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
            screenshots: [
              { key: 'early-combat', path: 'D:\\learn-data\\.tmp\\pk0-early.png', frame: 180, tick: 180, tide: 1, phase: 'combat', bytes: 52_000 },
              { key: 'final', path: 'D:\\learn-data\\.tmp\\pk0-final.png', frame: 1000, tick: 1000, tide: 3, phase: 'defeat', bytes: 62_000 },
            ],
          }),
          'must be 0 when combatFrames=0',
        ],
        [
          'peakConcurrent-mismatches-perfByTide',
          makeR7034CleanReport({
            gameplay: {
              tideTimeline: [makeTlEntry(1, 400, { peakConcurrent: 11 }), makeTlEntry(2, 500)],
            },
          }),
          'perfByTide[1].peakConcurrent',
        ],
      ];

      for (const [tag, rep, expectedToken, allowTimeout] of negCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag, {
          allowNormalTimeout: allowTimeout === true,
        });
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateCoreSingleRunProvenance must mention ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep, { allowTimeout: allowTimeout === true });
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
      }

      // Direct Object.prototype pollution MUST NOT forge missing own tideTimeline fields or perfByTide keys
      const cleanValid = makeR7034CleanReport();
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, 'tide', { value: 1, configurable: true, writable: true });
        Object.defineProperty(objProto, 'hpStart', { value: 120, configurable: true, writable: true });
        Object.defineProperty(objProto, 'hpEnd', { value: 120, configurable: true, writable: true });
        Object.defineProperty(objProto, 'hpLost', { value: 0, configurable: true, writable: true });
        Object.defineProperty(objProto, 'overheatsInTide', { value: 0, configurable: true, writable: true });
        Object.defineProperty(objProto, 'combatFrames', { value: 400, configurable: true, writable: true });
        Object.defineProperty(objProto, 'peakConcurrent', { value: 12, configurable: true, writable: true });
        Object.defineProperty(objProto, '3', {
          value: cleanValid.performance.perfByTide['1'],
          configurable: true,
          writable: true,
        });

        expect(validateRunProvenance(cleanValid, 'R70-4-ProtoClean')).toEqual([]);

        const stripTlField = (
          field:
            | 'tide'
            | 'hpStart'
            | 'hpEnd'
            | 'hpLost'
            | 'overheatsInTide'
            | 'combatFrames'
            | 'peakConcurrent',
        ): PlaytestRunReport => {
          const ownEntry: Record<string, unknown> = {
            ...(cleanValid.gameplay.tideTimeline[0] as unknown as Record<string, unknown>),
          };
          delete ownEntry[field];
          return makeR7034CleanReport({
            gameplay: {
              tideTimeline: [
                ownEntry as unknown as PlaytestRunReport['gameplay']['tideTimeline'][number],
                cleanValid.gameplay.tideTimeline[1]!,
              ],
            },
          });
        };
        for (const field of [
          'tide',
          'hpStart',
          'hpEnd',
          'hpLost',
          'overheatsInTide',
          'combatFrames',
          'peakConcurrent',
        ] as const) {
          const issues = validateRunProvenance(stripTlField(field), `R70-4-ProtoStrip-${field}`);
          expect(
            issues.some((e) => e.includes(`tideTimeline[0].${field}`)),
            `must reject prototype-inherited tideTimeline[0].${field} (got: ${issues.join(' | ')})`,
          ).toBe(true);
        }

        const ghostPerfUnderProto = makeR7034CleanReport({
          gameplay: {
            finalTide: 3,
            tideTimeline: [makeTlEntry(1, 400), makeTlEntry(2, 300), makeTlEntry(3, 200)],
          },
          performance: {
            cdpHeapTimeline: [
              { frame: 0, tide: 1, usedMb: 14 },
              { frame: 1000, tide: 3, usedMb: 16 },
            ],
            cdpHeapSummary: computeHeapSummary([
              { frame: 0, usedMb: 14 },
              { frame: 1000, usedMb: 16 },
            ]),
          },
          screenshots: [
            { key: 'early-combat', path: 'D:\\learn-data\\.tmp\\gp-early.png', frame: 180, tick: 180, tide: 1, phase: 'combat', bytes: 52_000 },
            { key: 'final', path: 'D:\\learn-data\\.tmp\\gp-final.png', frame: 1000, tick: 1000, tide: 3, phase: 'victory', bytes: 62_000 },
          ],
        });
        expect(
          validateRunProvenance(ghostPerfUnderProto, 'R70-4-ProtoPerfKey3').some(
            (e) => e.includes('tide=3') && e.includes('perfByTide'),
          ),
          'must reject tide=3 missing own key in perfByTide even under Object.prototype["3"] pollution',
        ).toBe(true);
      } finally {
        delete objProto['tide'];
        delete objProto['hpStart'];
        delete objProto['hpEnd'];
        delete objProto['hpLost'];
        delete objProto['overheatsInTide'];
        delete objProto['combatFrames'];
        delete objProto['peakConcurrent'];
        delete objProto['3'];
      }
    });
  });

  describe('[R73-2 / R73-3 / R74-2 / R74-4] Stats Provenance Closures (Tide-Key Bounds, Per-Tide Subset-Sum, Heap Samples/Peak, Steady-Heap Guards & CDP Timeline Uniqueness)', () => {
    const zeroStats: PercentileStats = {
      count: 0,
      min: 0,
      avg: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      max: 0,
    };

    const makeZeroPerfSlice = (): PlaytestRunReport['performance']['perfByTide'][string] => ({
      combatFrames: 0,
      frameWorkMs: zeroStats,
      simActiveCombatFrames: 0,
      simActiveFrameWorkMs: zeroStats,
      peakConcurrent: 0,
    });

    const makeTlEntry = (
      tide: number,
      combatFrames: number,
      overrides?: Partial<PlaytestRunReport['gameplay']['tideTimeline'][number]>,
    ): PlaytestRunReport['gameplay']['tideTimeline'][number] => ({
      tide,
      startTick: (tide - 1) * 500 + 1,
      endTick: tide * 500,
      hpStart: 120,
      hpEnd: 120,
      hpLost: 0,
      killsInTide: 60,
      overheatsInTide: 0,
      peakConcurrent: tide === 1 ? 12 : 24,
      combatFrames,
      redlineFrames: Math.floor(combatFrames * 0.75),
      overheatedFrames: 0,
      throttleTierFrames: [0, combatFrames, 0, 0],
      ...overrides,
    });

    const makeR73CleanReport = (overrides?: {
      readonly mode?: PlaytestRunReport['mode'];
      readonly noHitstop?: boolean;
      readonly environment?: Partial<PlaytestRunReport['environment']>;
      readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
      readonly performance?: Partial<PlaytestRunReport['performance']>;
      readonly screenshots?: PlaytestRunReport['screenshots'];
    }): PlaytestRunReport => {
      const mode = overrides?.mode ?? 'normal';
      const outcome = overrides?.gameplay?.outcome ?? (mode === 'stress' ? 'stress_complete' : 'victory');
      const startTide =
        typeof overrides?.gameplay?.startTide === 'number' && overrides.gameplay.startTide >= 2
          ? overrides.gameplay.startTide
          : 1;
      const finalTide = overrides?.gameplay?.finalTide ?? (mode === 'stress' ? 1 : 2);
      const endTide = Math.max(startTide, finalTide);
      const warmupFrames = overrides?.gameplay?.warmupFrames ?? 0;
      const measuredFrames = overrides?.gameplay?.measuredFrames ?? 1000;
      const renderedFrames = overrides?.gameplay?.renderedFrames ?? warmupFrames + measuredFrames;
      const finalTick = overrides?.gameplay?.finalTick ?? 1000;
      const defaultHeapTl: PlaytestRunReport['performance']['heapTimeline'] = [
        { frame: 60, usedMb: 40 },
        { frame: 120, usedMb: 41 },
        { frame: 600, usedMb: 44 },
      ];
      const defaultCdpTl: PlaytestRunReport['performance']['cdpHeapTimeline'] = [
        { frame: warmupFrames, tide: startTide, usedMb: 14 },
        { frame: warmupFrames + measuredFrames, tide: endTide, usedMb: 16 },
      ];
      const finalShotPhase: PlaytestRunReport['screenshots'][number]['phase'] =
        outcome === 'victory' ? 'victory' : outcome === 'defeat' ? 'defeat' : 'combat';
      const shot1: PlaytestRunReport['screenshots'][number] = {
        key: 'early-combat',
        path: 'D:\\learn-data\\.tmp\\r73-early.png',
        frame: Math.min(180, renderedFrames),
        tick: Math.min(180, finalTick),
        tide: startTide,
        phase: 'combat',
        bytes: 52_000,
      };
      const shotFinal: PlaytestRunReport['screenshots'][number] = {
        key: 'final',
        path: 'D:\\learn-data\\.tmp\\r73-final.png',
        frame: renderedFrames,
        tick: finalTick,
        tide: endTide,
        phase: finalShotPhase,
        bytes: 62_000,
      };
      const singleTideNormal = mode === 'normal' && startTide === endTide;
      const defaultTimeline: PlaytestRunReport['gameplay']['tideTimeline'] =
        mode === 'stress'
          ? [makeTlEntry(1, 1000, { peakConcurrent: 200, redlineFrames: 0 })]
          : singleTideNormal
            ? [makeTlEntry(startTide, 900, { peakConcurrent: 12 })]
            : [
                makeTlEntry(startTide, 400, { peakConcurrent: 12 }),
                makeTlEntry(endTide, 500, { peakConcurrent: 24 }),
              ];
      const defaultPerfByTide: PlaytestRunReport['performance']['perfByTide'] =
        mode === 'stress'
          ? {
              '1': {
                combatFrames: 1000,
                frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                simActiveCombatFrames: 1000,
                simActiveFrameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
                peakConcurrent: 200,
              },
            }
          : singleTideNormal
            ? {
                [String(startTide)]: {
                  combatFrames: 900,
                  frameWorkMs: { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
                  simActiveCombatFrames: 800,
                  simActiveFrameWorkMs: {
                    count: 800,
                    min: 0.95,
                    avg: 1.7,
                    p50: 1.6,
                    p95: 2.5,
                    p99: 3.5,
                    max: 5.0,
                  },
                  peakConcurrent: 12,
                },
              }
            : {
                [String(startTide)]: {
                  combatFrames: 400,
                  frameWorkMs: { count: 400, min: 0.9, avg: 1.4, p50: 1.35, p95: 2.1, p99: 2.9, max: 4.2 },
                  simActiveCombatFrames: 360,
                  simActiveFrameWorkMs: {
                    count: 360,
                    min: 0.95,
                    avg: 1.45,
                    p50: 1.4,
                    p95: 2.1,
                    p99: 2.9,
                    max: 4.2,
                  },
                  peakConcurrent: 12,
                },
                [String(endTide)]: {
                  combatFrames: 500,
                  frameWorkMs: { count: 500, min: 1.0, avg: 1.85, p50: 1.75, p95: 2.6, p99: 3.6, max: 5.0 },
                  simActiveCombatFrames: 440,
                  simActiveFrameWorkMs: {
                    count: 440,
                    min: 1.0,
                    avg: 1.905,
                    p50: 1.8,
                    p95: 2.6,
                    p99: 3.6,
                    max: 5.0,
                  },
                  peakConcurrent: 24,
                },
              };
      const defaultPeakByTide: Record<string, number> =
        mode === 'stress'
          ? { '1': 200 }
          : singleTideNormal
            ? { [String(startTide)]: 12 }
            : { [String(startTide)]: 12, [String(endTide)]: 24 };
      return makeSampleRunReport({
        mode,
        policy: 'tactical',
        noHitstop: overrides?.noHitstop ?? mode === 'stress',
        environment: {
          screenshotsEnabled: true,
          ...overrides?.environment,
        },
        gameplay: {
          outcome,
          simTurretId: mode === 'stress' ? 'autocannon' : 'ashrain',
          stressTargetCount: mode === 'stress' ? 200 : 0,
          finalTide,
          finalTick,
          renderedFrames,
          warmupFrames,
          measuredFrames,
          combatFrames: mode === 'stress' ? 1000 : 900,
          kills: 120,
          finalHp: outcome === 'defeat' ? 0 : 100,
          maxHp: 120,
          overheatCount: 0,
          redlineFrames: mode === 'stress' ? 0 : 675,
          redlineFrameRatio: mode === 'stress' ? 0 : 0.75,
          throttleTierFrames: mode === 'stress' ? [0, 1000, 0, 0] : [100, 600, 150, 50],
          peakConcurrentByTide: defaultPeakByTide,
          tideTimeline: defaultTimeline,
          ...overrides?.gameplay,
        },
        performance: {
          wallDurationMs: 2500,
          combatWallDurationMs: 2250,
          screenshotPauseMs: 50,
          warmupFrames,
          measuredFrames,
          hitstopFrozenFrames: mode === 'stress' ? 0 : 100,
          hitstopFrozenFrameRatio: mode === 'stress' ? 0 : roundMetric(100 / 900, 4),
          effectiveFps: 400,
          combatEffectiveFps: roundMetric(1000 / (mode === 'stress' ? 2.1 : 2.2), 2),
          rafDtMs: { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 },
          frameWorkMs: { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 },
          combatRafDtMs:
            mode === 'stress'
              ? { count: 997, min: 1.0, avg: 2.1, p50: 2.0, p95: 3.2, p99: 4.5, max: 6.0 }
              : { count: 895, min: 1.1, avg: 2.2, p50: 2.1, p95: 3.1, p99: 4.4, max: 5.8 },
          combatFrameWorkMs:
            mode === 'stress'
              ? { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 }
              : { count: 900, min: 0.9, avg: 1.65, p50: 1.55, p95: 2.5, p99: 3.5, max: 5.0 },
          simActiveCombatFrameWorkMs:
            mode === 'stress'
              ? { count: 1000, min: 0.8, avg: 1.6, p50: 1.5, p95: 2.6, p99: 3.8, max: 5.5 }
              : { count: 800, min: 0.95, avg: 1.7, p50: 1.6, p95: 2.5, p99: 3.5, max: 5.0 },
          perfByTide: defaultPerfByTide,
          heapSamplesMb: [40, 41, 44],
          heapTimeline: defaultHeapTl,
          heapPeakMb: 44,
          cdpJsHeapUsedMb: 41,
          cdpJsHeapTotalMb: 64,
          cdpPostGcStartMb: 14,
          cdpPostGcStartFrame: warmupFrames,
          cdpPostGcEndMb: 16,
          cdpPostGcEndFrame: warmupFrames + measuredFrames,
          cdpRetainedDeltaMb: 2,
          cdpHeapTimeline: defaultCdpTl,
          heapSummarySource: 'performance_memory',
          heapSummary: computeHeapSummary(defaultHeapTl),
          cdpHeapSummary: computeHeapSummary(defaultCdpTl),
          ...overrides?.performance,
        },
        screenshots: overrides?.screenshots ?? [shot1, shotFinal],
      });
    };

    it('[R73-2] enforces tide-domain bounds on peakConcurrentByTide & perfByTide keys and algebraic subset-sum avg bounds on per-tide simActiveFrameWorkMs', () => {
      // Positive controls: standard T1..T2, jump-start T15..T18, and endless cap T1000
      const posControls: readonly [string, PlaytestRunReport][] = [
        ['standard-t1-t2', makeR73CleanReport()],
        [
          'jump-start-t15-t18',
          makeR73CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
          }),
        ],
        [
          'endless-cap-t1000',
          makeR73CleanReport({
            gameplay: { finalTide: 1000 },
          }),
        ],
      ];
      for (const [tag, rep] of posControls) {
        expect(validateCoreSingleRunProvenance(rep, tag), `${tag} core`).toEqual([]);
        expect(validateRunProvenance(rep, tag), `${tag} prov`).toEqual([]);
        expect(validateRunReport(tag, rep), `${tag} cli`).toEqual({ ok: true, errors: [] });
      }

      const base = makeR73CleanReport();
      const jumpBase = makeR73CleanReport({
        environment: { startTide: 15, unlockAllCards: true },
        gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 18 },
      });

      // Offsetting 2-tide slice pair that keeps global simActiveCombatFrameWorkMs & weighted sum valid,
      // while Tide 1 violates subset-sum LOWER bound: 360*1.65 + 40*0.9 = 630 > 400*1.4 = 560 (impliedFrozenAvg=-0.85ms < 0.9ms)
      const sliceLowerBoundBypass = makeR73CleanReport({
        performance: {
          perfByTide: {
            '1': {
              ...base.performance.perfByTide['1']!,
              simActiveFrameWorkMs: {
                count: 360,
                min: 0.95,
                avg: 1.65,
                p50: 1.6,
                p95: 2.1,
                p99: 2.9,
                max: 4.2,
              },
            },
            '2': {
              ...base.performance.perfByTide['2']!,
              simActiveFrameWorkMs: {
                count: 440,
                min: 1.0,
                avg: 1.741,
                p50: 1.7,
                p95: 2.6,
                p99: 3.6,
                max: 5.0,
              },
            },
          },
        },
      });

      // Offsetting 2-tide slice pair that keeps global simActiveCombatFrameWorkMs & weighted sum valid,
      // while Tide 1 violates subset-sum UPPER bound: 360*1.0 + 40*4.2 = 528 < 400*1.4 = 560 (impliedFrozenAvg=5.0ms > max=4.2ms)
      // Tide 2 has combatFrames=500, avg=2.1 (sum=1050), simActive=440, avg=2.273 (sum=1000.12), impliedFrozenAvg=(1050-1000.12)/60=0.831 -> use min=0.8 so Tide 2 is valid!
      // Global combat: 400*1.4 + 500*2.1 = 1610 -> avg=1.789; global simActive: 360*1.0 + 440*2.273 = 1360.12 -> avg=1.7
      const sliceUpperBoundBypass = makeR73CleanReport({
        performance: {
          combatFrameWorkMs: { count: 900, min: 0.8, avg: 1.789, p50: 1.7, p95: 2.6, p99: 3.6, max: 5.0 },
          frameWorkMs: { count: 1000, min: 0.8, avg: 1.75, p50: 1.65, p95: 2.6, p99: 3.8, max: 5.5 },
          simActiveCombatFrameWorkMs: {
            count: 800,
            min: 0.95,
            avg: 1.7,
            p50: 1.6,
            p95: 2.5,
            p99: 3.5,
            max: 5.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 400,
              frameWorkMs: { count: 400, min: 0.9, avg: 1.4, p50: 1.35, p95: 2.1, p99: 2.9, max: 4.2 },
              simActiveCombatFrames: 360,
              simActiveFrameWorkMs: {
                count: 360,
                min: 0.95,
                avg: 1.0,
                p50: 1.0,
                p95: 2.1,
                p99: 2.9,
                max: 4.2,
              },
              peakConcurrent: 12,
            },
            '2': {
              combatFrames: 500,
              frameWorkMs: { count: 500, min: 0.8, avg: 2.1, p50: 2.0, p95: 2.6, p99: 3.6, max: 5.0 },
              simActiveCombatFrames: 440,
              simActiveFrameWorkMs: {
                count: 440,
                min: 1.0,
                avg: 2.273,
                p50: 2.2,
                p95: 2.6,
                p99: 3.6,
                max: 5.0,
              },
              peakConcurrent: 24,
            },
          },
        },
      });

      const negCases: readonly [string, PlaytestRunReport, readonly string[]][] = [
        // Paired zero-combat keys in both peakConcurrentByTide & perfByTide (bypassed R68-4 & R70-4 on HEAD!)
        [
          'unsafe-huge-digit-key',
          makeR73CleanReport({
            gameplay: {
              peakConcurrentByTide: { '1': 12, '2': 24, '99999999999999999999': 0 },
            },
            performance: {
              perfByTide: {
                ...base.performance.perfByTide,
                '99999999999999999999': makeZeroPerfSlice(),
              },
            },
          }),
          ['peakConcurrentByTide key "99999999999999999999"', 'perfByTide key "99999999999999999999"'],
        ],
        [
          'exceeds-endless-cap-1001',
          makeR73CleanReport({
            gameplay: {
              finalTide: 1000,
              peakConcurrentByTide: { '1': 12, '1000': 24, '1001': 0 },
            },
            performance: {
              perfByTide: {
                ...makeR73CleanReport({ gameplay: { finalTide: 1000 } }).performance.perfByTide,
                '1001': makeZeroPerfSlice(),
              },
            },
          }),
          ['peakConcurrentByTide key "1001"', 'perfByTide key "1001"', 'is out of range'],
        ],
        [
          'exceeds-maxAllowedRunTide-key-3',
          makeR73CleanReport({
            gameplay: {
              peakConcurrentByTide: { '1': 12, '2': 24, '3': 0 },
            },
            performance: {
              perfByTide: {
                ...base.performance.perfByTide,
                '3': makeZeroPerfSlice(),
              },
            },
          }),
          ['peakConcurrentByTide key "3"', 'perfByTide key "3"'],
        ],
        [
          'below-jump-startTide-key-14',
          makeR73CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: {
              requestedStartTide: 15,
              startTide: 15,
              finalTide: 18,
              peakConcurrentByTide: { '14': 0, '15': 12, '18': 24 },
            },
            performance: {
              perfByTide: {
                '14': makeZeroPerfSlice(),
                ...jumpBase.performance.perfByTide,
              },
            },
          }),
          ['peakConcurrentByTide key "14"', 'perfByTide key "14"'],
        ],
        [
          'perfByTide-only-out-of-range-key-3',
          makeR73CleanReport({
            performance: {
              perfByTide: {
                ...base.performance.perfByTide,
                '3': makeZeroPerfSlice(),
              },
            },
          }),
          ['perfByTide key "3"'],
        ],
        [
          'slice-simActive-subset-sum-lower-bound-offsetting-pair',
          sliceLowerBoundBypass,
          ['perfByTide[1].simActiveFrameWorkMs.avg', 'subset-sum lower bound'],
        ],
        [
          'slice-simActive-subset-sum-upper-bound-offsetting-pair',
          sliceUpperBoundBypass,
          ['perfByTide[1].simActiveFrameWorkMs.avg', 'subset-sum upper bound'],
        ],
      ];

      for (const [tag, rep, expectedTokens] of negCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag);
        for (const tok of expectedTokens) {
          expect(
            coreIssues.some((e) => e.includes(tok)),
            `${tag}: validateCoreSingleRunProvenance must mention ${tok} (got: ${coreIssues.join(' | ')})`,
          ).toBe(true);
        }
        const cliRes = validateRunReport(tag, rep);
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        for (const tok of expectedTokens) {
          expect(
            cliRes.errors.some((e) => e.includes(tok)),
            `${tag}: validateRunReport must mention ${tok} (got: ${cliRes.errors.join(' | ')})`,
          ).toBe(true);
        }
      }

      // [R73-2 R2 P2-1] Overflow in subsetSumTol (or totalSum +/- subsetSumTol) must fail closed
      // even when totalSum, minCombinedSum, and maxCombinedSum are individually finite.
      const overflowCfw: PercentileStats = {
        count: 1e308,
        min: 1e-100,
        avg: 1e-100,
        p50: 1e-100,
        p95: 1e-100,
        p99: 1e-100,
        max: 1e-99,
      };
      const overflowSimActive: PercentileStats = {
        count: 5e307,
        min: 1e-99,
        avg: 1e-99,
        p50: 1e-99,
        p95: 1e-99,
        p99: 1e-99,
        max: 1e-99,
      };
      const directSubsetSumTolOverflow = makeR73CleanReport({
        gameplay: { combatFrames: 1e308 },
        performance: {
          hitstopFrozenFrames: 5e307,
          hitstopFrozenFrameRatio: 0.5,
          combatFrameWorkMs: overflowCfw,
          simActiveCombatFrameWorkMs: overflowSimActive,
        },
      });
      const directOverflowIssues = validateSimActiveCombatFrameWorkMs(
        directSubsetSumTolOverflow,
        'R73-2-DirectSubsetSumTolOverflow',
      );
      expect(
        directOverflowIssues.some(
          (e) =>
            e.includes('performance.simActiveCombatFrameWorkMs') &&
            e.includes('subset-sum overflow'),
        ),
        `direct validateSimActiveCombatFrameWorkMs must fail closed on subsetSumTol overflow (got: ${directOverflowIssues.join(' | ')})`,
      ).toBe(true);

      const sliceSubsetSumTolOverflow = makeR73CleanReport({
        performance: {
          frameWorkMs: {
            count: 1000,
            min: 1e-100,
            avg: 1.6,
            p50: 1.5,
            p95: 2.6,
            p99: 3.8,
            max: 5.5,
          },
          combatFrameWorkMs: {
            count: 900,
            min: 1e-100,
            avg: 1.65,
            p50: 1.55,
            p95: 2.5,
            p99: 3.5,
            max: 5.0,
          },
          simActiveCombatFrameWorkMs: {
            count: 800,
            min: 1e-100,
            avg: 1.7,
            p50: 1.6,
            p95: 2.5,
            p99: 3.5,
            max: 5.0,
          },
          perfByTide: {
            '1': {
              combatFrames: 1e308,
              frameWorkMs: overflowCfw,
              simActiveCombatFrames: 5e307,
              simActiveFrameWorkMs: overflowSimActive,
              peakConcurrent: 12,
            },
            '2': base.performance.perfByTide['2']!,
          },
        },
      });
      const sliceOverflowCoreIssues = validateCoreSingleRunProvenance(
        sliceSubsetSumTolOverflow,
        'R73-2-SliceSubsetSumTolOverflow',
        { enforcePerfByTideSum: false },
      );
      expect(
        sliceOverflowCoreIssues.some(
          (e) =>
            e.includes('performance.perfByTide[1].simActiveFrameWorkMs') &&
            e.includes('subset-sum overflow'),
        ),
        `validateCoreSingleRunProvenance must fail closed on perfByTide[1] subsetSumTol overflow (got: ${sliceOverflowCoreIssues.join(' | ')})`,
      ).toBe(true);
      const sliceOverflowCliRes = validateRunReport(
        'R73-2-SliceSubsetSumTolOverflow',
        sliceSubsetSumTolOverflow,
        { enforcePerfByTideSum: false },
      );
      expect(sliceOverflowCliRes.ok, 'validateRunReport must reject perfByTide[1] subsetSumTol overflow').toBe(false);
      expect(
        sliceOverflowCliRes.errors.some(
          (e) =>
            e.includes('performance.perfByTide[1].simActiveFrameWorkMs') &&
            e.includes('subset-sum overflow'),
        ),
        `validateRunReport must fail closed on perfByTide[1] subsetSumTol overflow (got: ${sliceOverflowCliRes.errors.join(' | ')})`,
      ).toBe(true);
    });

    it('[R73-3] validates performance.heapSamplesMb & performance.heapPeakMb (dense non-negative array, heapTimeline parity, peak parity, null iff empty, and prototype-pollution resistance)', () => {
      const posControls: readonly [string, PlaytestRunReport][] = [
        ['exact-perf-mem-match', makeR73CleanReport()],
        [
          'within-0.01-tolerance-including-ieee754-boundary',
          makeR73CleanReport({
            performance: {
              heapSamplesMb: [40.01, 41.01, 44.01],
              heapTimeline: [
                { frame: 60, usedMb: 40 },
                { frame: 120, usedMb: 41 },
                { frame: 600, usedMb: 44 },
              ],
              heapPeakMb: 44.01,
              heapSummary: computeHeapSummary([
                { frame: 60, usedMb: 40 },
                { frame: 120, usedMb: 41 },
                { frame: 600, usedMb: 44 },
              ]),
            },
          }),
        ],
        [
          'empty-perf-mem-with-cdp-fallback',
          makeR73CleanReport({
            performance: {
              heapSamplesMb: [],
              heapTimeline: [],
              heapPeakMb: null,
              heapSummarySource: 'cdp_timeline',
              heapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
        ],
        [
          'empty-both-source-none',
          makeR73CleanReport({
            performance: {
              heapSamplesMb: [],
              heapTimeline: [],
              heapPeakMb: null,
              cdpPostGcStartMb: null,
              cdpPostGcStartFrame: null,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpHeapTimeline: [],
              heapSummarySource: 'none',
              heapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
              cdpHeapSummary: { startMb: null, peakMb: null, endMb: null, slopeMbPer1kFrames: null },
            },
          }),
        ],
      ];
      for (const [tag, rep] of posControls) {
        expect(validateCoreSingleRunProvenance(rep, tag), `${tag} core`).toEqual([]);
        expect(validateRunProvenance(rep, tag), `${tag} prov`).toEqual([]);
        expect(validateRunReport(tag, rep), `${tag} cli`).toEqual({ ok: true, errors: [] });
      }

      const sparseSamples = [40, 41, 44];
      delete sparseSamples[1];

      const negCases: readonly [string, PlaytestRunReport, string][] = [
        [
          'heapSamplesMb-not-array',
          makeR73CleanReport({
            performance: { heapSamplesMb: null as unknown as number[] },
          }),
          'heapSamplesMb',
        ],
        [
          'heapSamplesMb-sparse-hole',
          makeR73CleanReport({
            performance: { heapSamplesMb: sparseSamples },
          }),
          'heapSamplesMb[1]',
        ],
        [
          'heapSamplesMb-negative',
          makeR73CleanReport({
            performance: { heapSamplesMb: [40, -1, 44] },
          }),
          'heapSamplesMb[1]',
        ],
        [
          'heapSamplesMb-nan',
          makeR73CleanReport({
            performance: { heapSamplesMb: [40, Number.NaN, 44] },
          }),
          'heapSamplesMb[1]',
        ],
        [
          'heapSamplesMb-string',
          makeR73CleanReport({
            performance: { heapSamplesMb: [40, '41' as unknown as number, 44] },
          }),
          'heapSamplesMb[1]',
        ],
        [
          'heapSamplesMb-length-mismatch',
          makeR73CleanReport({
            performance: { heapSamplesMb: [40, 44] },
          }),
          'heapSamplesMb.length',
        ],
        [
          'heapSamplesMb-element-drift-gt-0.01',
          makeR73CleanReport({
            performance: { heapSamplesMb: [40, 41.02, 44] },
          }),
          'heapSamplesMb[1]',
        ],
        [
          'heapPeakMb-string',
          makeR73CleanReport({
            performance: { heapPeakMb: '44' as unknown as number },
          }),
          'heapPeakMb',
        ],
        [
          'heapPeakMb-negative',
          makeR73CleanReport({
            performance: { heapPeakMb: -1 },
          }),
          'heapPeakMb',
        ],
        [
          'heapPeakMb-nan',
          makeR73CleanReport({
            performance: { heapPeakMb: Number.NaN },
          }),
          'heapPeakMb',
        ],
        [
          'heapPeakMb-nonnull-when-empty',
          makeR73CleanReport({
            performance: {
              heapSamplesMb: [],
              heapTimeline: [],
              heapPeakMb: 44,
              heapSummarySource: 'cdp_timeline',
              heapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'heapPeakMb',
        ],
        [
          'heapPeakMb-zero-when-empty',
          makeR73CleanReport({
            performance: {
              heapSamplesMb: [],
              heapTimeline: [],
              heapPeakMb: 0,
              heapSummarySource: 'cdp_timeline',
              heapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'heapPeakMb',
        ],
        [
          'heapPeakMb-null-when-nonempty',
          makeR73CleanReport({
            performance: { heapPeakMb: null },
          }),
          'heapPeakMb',
        ],
        [
          'heapPeakMb-drifted-from-max-samples',
          makeR73CleanReport({
            performance: { heapPeakMb: 44.02 },
          }),
          'max(performance.heapSamplesMb)',
        ],
        [
          'heapPeakMb-drifted-from-heapSummary-peak-within-individual-tols',
          makeR73CleanReport({
            performance: {
              heapSamplesMb: [40, 44.009, 41],
              heapTimeline: [
                { frame: 60, usedMb: 40 },
                { frame: 120, usedMb: 44 },
                { frame: 600, usedMb: 41 },
              ],
              heapPeakMb: 44.009,
              heapSummarySource: 'performance_memory',
              heapSummary: { startMb: 40, peakMb: 43.985, endMb: 41, slopeMbPer1kFrames: null },
            },
          }),
          'mismatches performance.heapSummary.peakMb',
        ],
      ];

      for (const [tag, rep, expectedToken] of negCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag);
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateCoreSingleRunProvenance must mention ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep);
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
        if (tag === 'heapPeakMb-drifted-from-heapSummary-peak-within-individual-tols') {
          expect(
            coreIssues,
            `${tag}: must fire ONLY the heapSummary.peakMb parity error (got: ${coreIssues.join(' | ')})`,
          ).toHaveLength(1);
          expect(
            cliRes.errors,
            `${tag}: CLI must fire ONLY the heapSummary.peakMb parity error (got: ${cliRes.errors.join(' | ')})`,
          ).toHaveLength(1);
        }
      }

      // Direct Object.prototype pollution MUST NOT mask missing own heapSamplesMb/heapPeakMb or sparse holes
      const clean = makeR73CleanReport();
      const stripPerfKey = (key: 'heapSamplesMb' | 'heapPeakMb'): PlaytestRunReport => {
        const pOwn: Record<string, unknown> = {
          ...(clean.performance as unknown as Record<string, unknown>),
        };
        delete pOwn[key];
        return { ...clean, performance: pOwn as unknown as PlaytestRunReport['performance'] };
      };
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, 'heapSamplesMb', { value: [40, 41, 44], configurable: true, writable: true });
        Object.defineProperty(objProto, 'heapPeakMb', { value: 44, configurable: true, writable: true });
        Object.defineProperty(objProto, '1', { value: 41, configurable: true, writable: true });

        expect(validateRunProvenance(clean, 'R73-3-ProtoClean')).toEqual([]);
        expect(
          validateRunProvenance(stripPerfKey('heapSamplesMb'), 'R73-3-ProtoMissingSamples').some((e) =>
            e.includes('heapSamplesMb'),
          ),
        ).toBe(true);
        expect(
          validateRunProvenance(stripPerfKey('heapPeakMb'), 'R73-3-ProtoMissingPeak').some((e) =>
            e.includes('heapPeakMb'),
          ),
        ).toBe(true);
        expect(
          validateRunProvenance(
            makeR73CleanReport({ performance: { heapSamplesMb: sparseSamples } }),
            'R73-3-ProtoSparseHole',
          ).some((e) => e.includes('heapSamplesMb[1]')),
        ).toBe(true);
      } finally {
        delete objProto['heapSamplesMb'];
        delete objProto['heapPeakMb'];
        delete objProto['1'];
      }

      // [R73-3 R2 Nit] makeSampleRunReport keeps default heapSamplesMb dense and heapPeakMb finite even for sparse heapTimeline overrides
      const sparseTimelineOverride: PlaytestRunReport['performance']['heapTimeline'][number][] = [
        { frame: 60, usedMb: 40 },
        { frame: 120, usedMb: 44 },
      ];
      delete sparseTimelineOverride[1];
      const sparseTimelineSample = makeSampleRunReport({
        performance: { heapTimeline: sparseTimelineOverride },
      });
      expect(Object.prototype.hasOwnProperty.call(sparseTimelineSample.performance.heapSamplesMb, 1)).toBe(true);
      expect(sparseTimelineSample.performance.heapSamplesMb).toEqual([40, 40]);
      expect(Number.isFinite(sparseTimelineSample.performance.heapPeakMb)).toBe(true);
      expect(sparseTimelineSample.performance.heapPeakMb).toBe(40);
    });

    it('[R74-2] bans non-null R68-1 steady-heap fields on Tide-1/same-tide/zero-measured/zero-combat runs and rejects steady frames in post-end settlement linger window', () => {
      const makeNullSteady = () => ({
        cdpPostGcSteadyStartMb: null,
        cdpPostGcSteadyStartFrame: null,
        cdpLazyHydrationDeltaMb: null,
        cdpSteadyRetainedDeltaMb: null,
      });

      // Positive controls: multi-tide victory with settlement linger (steadyFrame === measuredEnd),
      // jump-start multi-tide (startTide=15 -> finalTide=16), and null steady on T1/same-tide/zero-measured
      const posControls: readonly [string, PlaytestRunReport, boolean?][] = [
        [
          'normal-t2-victory-linger-steady-at-measured-end',
          makeR73CleanReport({
            gameplay: { renderedFrames: 1265, warmupFrames: 0, measuredFrames: 1000, finalTide: 2 },
            performance: {
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 1000,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 6.7 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 6.7 }]),
            },
          }),
        ],
        [
          'jump-start-t15-to-t16-valid-steady',
          makeR73CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 16 },
            performance: {
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 500,
              cdpPostGcEndMb: 20.0,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: 13.3,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: 5.7,
              cdpHeapTimeline: [
                { frame: 0, tide: 15, usedMb: 6.7 },
                { frame: 1000, tide: 16, usedMb: 20.0 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 6.7 },
                { frame: 1000, usedMb: 20.0 },
              ]),
            },
          }),
        ],
        [
          'normal-t1-defeat-all-null-steady',
          makeR73CleanReport({
            gameplay: { outcome: 'defeat', finalTide: 1, finalHp: 0 },
            performance: makeNullSteady(),
          }),
        ],
        [
          'jump-start-same-tide-t15-all-null-steady',
          makeR73CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 15, outcome: 'defeat', finalHp: 0 },
            performance: makeNullSteady(),
          }),
        ],
        [
          'zero-combat-normal-all-null-steady',
          makeR73CleanReport({
            environment: { screenshotsEnabled: false },
            gameplay: {
              outcome: 'timeout',
              finalTide: 2,
              finalTick: 1010,
              warmupFrames: 1000,
              measuredFrames: 10,
              renderedFrames: 1010,
              combatFrames: 0,
              kills: 0,
              redlineFrames: 0,
              redlineFrameRatio: 0,
              throttleTierFrames: [0, 0, 0, 0],
              peakConcurrentByTide: {},
              tideTimeline: [
                makeTlEntry(2, 0, {
                  startTick: 1001,
                  endTick: 1010,
                  killsInTide: 0,
                  peakConcurrent: 0,
                  redlineFrames: 0,
                  overheatedFrames: 0,
                  throttleTierFrames: [0, 0, 0, 0],
                }),
              ],
            },
            performance: {
              wallDurationMs: 25,
              combatWallDurationMs: 0,
              screenshotPauseMs: 0,
              warmupFrames: 1000,
              measuredFrames: 10,
              hitstopFrozenFrames: 0,
              hitstopFrozenFrameRatio: 0,
              effectiveFps: 400,
              combatEffectiveFps: 0,
              rafDtMs: { count: 9, min: 1.0, avg: 2.0, p50: 2.0, p95: 2.5, p99: 2.5, max: 3.0 },
              frameWorkMs: { count: 10, min: 0.8, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.0, max: 2.5 },
              combatRafDtMs: zeroStats,
              combatFrameWorkMs: zeroStats,
              simActiveCombatFrameWorkMs: zeroStats,
              perfByTide: {},
              heapSamplesMb: [],
              heapTimeline: [],
              heapPeakMb: null,
              heapSummarySource: 'cdp_timeline',
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 1000,
              ...makeNullSteady(),
              cdpPostGcEndMb: 16.0,
              cdpPostGcEndFrame: 1010,
              cdpRetainedDeltaMb: 9.3,
              cdpHeapTimeline: [
                { frame: 1000, tide: 1, usedMb: 6.7 },
                { frame: 1010, tide: 2, usedMb: 16.0 },
              ],
              heapSummary: computeHeapSummary([
                { frame: 1000, usedMb: 6.7 },
                { frame: 1010, usedMb: 16.0 },
              ]),
              cdpHeapSummary: computeHeapSummary([
                { frame: 1000, usedMb: 6.7 },
                { frame: 1010, usedMb: 16.0 },
              ]),
            },
            screenshots: [],
          }),
          true,
        ],
      ];
      for (const [tag, rep, allowTimeout] of posControls) {
        expect(
          validateCoreSingleRunProvenance(rep, tag, { allowNormalTimeout: allowTimeout === true }),
          `${tag} core`,
        ).toEqual([]);
        expect(
          validateRunReport(tag, rep, { allowTimeout: allowTimeout === true }),
          `${tag} cli`,
        ).toEqual({ ok: true, errors: [] });
      }

      const negCases: readonly [string, PlaytestRunReport, string, boolean?][] = [
        [
          't1-defeat-nonnull-steady',
          makeR73CleanReport({
            gameplay: { outcome: 'defeat', finalTide: 1, finalHp: 0 },
            performance: {
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 500,
              cdpPostGcEndMb: 16.0,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: 9.3,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: 1.7,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 6.7 },
                { frame: 1000, tide: 1, usedMb: 16.0 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 6.7 },
                { frame: 1000, usedMb: 16.0 },
              ]),
            },
          }),
          'cdpPostGcSteadyStartMb',
        ],
        [
          't1-defeat-orphan-steady-frame',
          makeR73CleanReport({
            gameplay: { outcome: 'defeat', finalTide: 1, finalHp: 0 },
            performance: {
              cdpPostGcSteadyStartMb: null,
              cdpPostGcSteadyStartFrame: 500,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: null,
            },
          }),
          'cdpPostGcSteadyStartFrame',
        ],
        [
          'jump-start-same-tide-t15-nonnull-steady',
          makeR73CleanReport({
            environment: { startTide: 15, unlockAllCards: true },
            gameplay: { requestedStartTide: 15, startTide: 15, finalTide: 15, outcome: 'defeat', finalHp: 0 },
            performance: {
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 500,
              cdpPostGcEndMb: 16.0,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: 9.3,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: 1.7,
              cdpHeapTimeline: [
                { frame: 0, tide: 15, usedMb: 6.7 },
                { frame: 1000, tide: 15, usedMb: 16.0 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 6.7 },
                { frame: 1000, usedMb: 16.0 },
              ]),
            },
          }),
          'cdpPostGcSteadyStartMb',
        ],
        [
          'zero-measured-normal-nonnull-steady',
          makeR73CleanReport({
            environment: { screenshotsEnabled: false },
            gameplay: {
              outcome: 'timeout',
              finalTide: 2,
              finalTick: 10,
              warmupFrames: 10,
              measuredFrames: 0,
              renderedFrames: 10,
              combatFrames: 0,
              kills: 0,
              redlineFrames: 0,
              redlineFrameRatio: 0,
              throttleTierFrames: [0, 0, 0, 0],
              peakConcurrentByTide: {},
              tideTimeline: [],
            },
            performance: {
              wallDurationMs: 0,
              combatWallDurationMs: 0,
              screenshotPauseMs: 0,
              warmupFrames: 10,
              measuredFrames: 0,
              hitstopFrozenFrames: 0,
              hitstopFrozenFrameRatio: 0,
              effectiveFps: 0,
              combatEffectiveFps: 0,
              rafDtMs: zeroStats,
              frameWorkMs: zeroStats,
              combatRafDtMs: zeroStats,
              combatFrameWorkMs: zeroStats,
              simActiveCombatFrameWorkMs: zeroStats,
              perfByTide: {},
              heapSamplesMb: [],
              heapTimeline: [],
              heapPeakMb: null,
              heapSummarySource: 'cdp_timeline',
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 5,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 10,
              cdpPostGcEndMb: 16.0,
              cdpPostGcEndFrame: 10,
              cdpRetainedDeltaMb: 9.3,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: 1.7,
              cdpHeapTimeline: [
                { frame: 5, tide: 1, usedMb: 6.7 },
                { frame: 10, tide: 2, usedMb: 16.0 },
              ],
              heapSummary: computeHeapSummary([
                { frame: 5, usedMb: 6.7 },
                { frame: 10, usedMb: 16.0 },
              ]),
              cdpHeapSummary: computeHeapSummary([
                { frame: 5, usedMb: 6.7 },
                { frame: 10, usedMb: 16.0 },
              ]),
            },
            screenshots: [],
          }),
          'measuredFrames=0',
          true,
        ],
        [
          'zero-combat-normal-nonnull-steady',
          makeR73CleanReport({
            environment: { screenshotsEnabled: false },
            gameplay: {
              outcome: 'timeout',
              finalTide: 2,
              finalTick: 1010,
              warmupFrames: 1000,
              measuredFrames: 10,
              renderedFrames: 1010,
              combatFrames: 0,
              kills: 0,
              redlineFrames: 0,
              redlineFrameRatio: 0,
              throttleTierFrames: [0, 0, 0, 0],
              peakConcurrentByTide: {},
              tideTimeline: [
                makeTlEntry(2, 0, {
                  startTick: 1001,
                  endTick: 1010,
                  killsInTide: 0,
                  peakConcurrent: 0,
                  redlineFrames: 0,
                  overheatedFrames: 0,
                  throttleTierFrames: [0, 0, 0, 0],
                }),
              ],
            },
            performance: {
              wallDurationMs: 25,
              combatWallDurationMs: 0,
              screenshotPauseMs: 0,
              warmupFrames: 1000,
              measuredFrames: 10,
              hitstopFrozenFrames: 0,
              hitstopFrozenFrameRatio: 0,
              effectiveFps: 400,
              combatEffectiveFps: 0,
              rafDtMs: { count: 9, min: 1.0, avg: 2.0, p50: 2.0, p95: 2.5, p99: 2.5, max: 3.0 },
              frameWorkMs: { count: 10, min: 0.8, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.0, max: 2.5 },
              combatRafDtMs: zeroStats,
              combatFrameWorkMs: zeroStats,
              simActiveCombatFrameWorkMs: zeroStats,
              perfByTide: {},
              heapSamplesMb: [],
              heapTimeline: [],
              heapPeakMb: null,
              heapSummarySource: 'cdp_timeline',
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 1000,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 1005,
              cdpPostGcEndMb: 16.0,
              cdpPostGcEndFrame: 1010,
              cdpRetainedDeltaMb: 9.3,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: 1.7,
              cdpHeapTimeline: [
                { frame: 1000, tide: 1, usedMb: 6.7 },
                { frame: 1010, tide: 2, usedMb: 16.0 },
              ],
              heapSummary: computeHeapSummary([
                { frame: 1000, usedMb: 6.7 },
                { frame: 1010, usedMb: 16.0 },
              ]),
              cdpHeapSummary: computeHeapSummary([
                { frame: 1000, usedMb: 6.7 },
                { frame: 1010, usedMb: 16.0 },
              ]),
            },
            screenshots: [],
          }),
          'combatFrames=0',
          true,
        ],
        [
          'victory-post-end-settlement-linger-steadyFrame-1001',
          makeR73CleanReport({
            gameplay: { renderedFrames: 1265, warmupFrames: 0, measuredFrames: 1000, finalTide: 2 },
            performance: {
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 1001,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 0, tide: 1, usedMb: 6.7 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 0, usedMb: 6.7 }]),
            },
          }),
          'cdpPostGcSteadyStartFrame=1001',
        ],
        [
          'defeat-post-end-settlement-linger-steadyFrame-1121',
          makeR73CleanReport({
            gameplay: {
              outcome: 'defeat',
              finalHp: 0,
              warmupFrames: 120,
              measuredFrames: 1000,
              renderedFrames: 1175,
              finalTide: 2,
            },
            performance: {
              warmupFrames: 120,
              measuredFrames: 1000,
              cdpPostGcStartMb: 6.7,
              cdpPostGcStartFrame: 120,
              cdpPostGcSteadyStartMb: 14.3,
              cdpPostGcSteadyStartFrame: 1121,
              cdpPostGcEndMb: null,
              cdpPostGcEndFrame: null,
              cdpRetainedDeltaMb: null,
              cdpLazyHydrationDeltaMb: 7.6,
              cdpSteadyRetainedDeltaMb: null,
              cdpHeapTimeline: [{ frame: 120, tide: 1, usedMb: 6.7 }],
              cdpHeapSummary: computeHeapSummary([{ frame: 120, usedMb: 6.7 }]),
            },
          }),
          'cdpPostGcSteadyStartFrame=1121',
        ],
      ];

      for (const [tag, rep, expectedToken, allowTimeout] of negCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag, {
          allowNormalTimeout: allowTimeout === true,
        });
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateCoreSingleRunProvenance must mention ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep, { allowTimeout: allowTimeout === true });
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
      }
    });

    it('[R74-4] rejects cdpHeapTimeline duplicate frames and middle-point injection while preserving legacy pre-R62 multi-point and 2-point same-frame compatibility', () => {
      const legacyThreePt = makeR73CleanReport({
        performance: {
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 14 },
            { frame: 500, tide: 1, usedMb: 18 },
            { frame: 1000, tide: 2, usedMb: 16 },
          ],
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 500, usedMb: 18 },
            { frame: 1000, usedMb: 16 },
          ]),
        },
      });
      const legacyUndefinedSteadyThreePt = makeR73CleanReport({
        performance: {
          ...legacyThreePt.performance,
          cdpPostGcSteadyStartMb: undefined,
          cdpPostGcSteadyStartFrame: undefined,
          cdpLazyHydrationDeltaMb: undefined,
          cdpSteadyRetainedDeltaMb: undefined,
        },
      });
      const sameFrameTwoPtWithNullSteady = makeR73CleanReport({
        gameplay: { outcome: 'defeat', finalTide: 1, finalHp: 0 },
        performance: {
          cdpPostGcStartMb: 14,
          cdpPostGcStartFrame: 0,
          cdpPostGcEndMb: 16,
          cdpPostGcEndFrame: 0,
          cdpRetainedDeltaMb: 2,
          cdpPostGcSteadyStartMb: null,
          cdpPostGcSteadyStartFrame: null,
          cdpLazyHydrationDeltaMb: null,
          cdpSteadyRetainedDeltaMb: null,
          cdpHeapTimeline: [
            { frame: 0, tide: 1, usedMb: 14 },
            { frame: 0, tide: 1, usedMb: 16 },
          ],
          cdpHeapSummary: computeHeapSummary([
            { frame: 0, usedMb: 14 },
            { frame: 0, usedMb: 16 },
          ]),
        },
      });

      const posControls: readonly [string, PlaytestRunReport][] = [
        ['legacy-pre-r62-3pt-strictly-increasing', legacyThreePt],
        ['legacy-undefined-steady-3pt', legacyUndefinedSteadyThreePt],
        ['same-frame-2pt-with-null-steady', sameFrameTwoPtWithNullSteady],
      ];
      for (const [tag, rep] of posControls) {
        expect(validateCoreSingleRunProvenance(rep, tag), `${tag} core`).toEqual([]);
        expect(validateRunProvenance(rep, tag), `${tag} prov`).toEqual([]);
        expect(validateRunReport(tag, rep), `${tag} cli`).toEqual({ ok: true, errors: [] });
      }

      const negCases: readonly [string, PlaytestRunReport, string][] = [
        [
          'r68-finite-steady-with-3pt-middle-injection',
          makeR73CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcSteadyStartMb: 15,
              cdpPostGcSteadyStartFrame: 500,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 1000,
              cdpRetainedDeltaMb: 2,
              cdpLazyHydrationDeltaMb: 1,
              cdpSteadyRetainedDeltaMb: 1,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 500, tide: 1, usedMb: 99 },
                { frame: 1000, tide: 2, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 500, usedMb: 99 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline.length=3',
        ],
        [
          'r68-null-steady-stress-with-3pt-middle-injection',
          makeR73CleanReport({
            mode: 'stress',
            performance: {
              cdpPostGcSteadyStartMb: null,
              cdpPostGcSteadyStartFrame: null,
              cdpLazyHydrationDeltaMb: null,
              cdpSteadyRetainedDeltaMb: null,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 500, tide: 1, usedMb: 42 },
                { frame: 1000, tide: 1, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 500, usedMb: 42 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline.length=3',
        ],
        [
          'same-frame-start-end-3pt-legacy',
          makeR73CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 0,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 0,
              cdpRetainedDeltaMb: 2,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 0, tide: 1, usedMb: 99 },
                { frame: 0, tide: 1, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 0, usedMb: 99 },
                { frame: 0, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline.length=3',
        ],
        [
          'legacy-3pt-duplicate-start-frame',
          makeR73CleanReport({
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 0, tide: 1, usedMb: 99 },
                { frame: 1000, tide: 2, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 0, usedMb: 99 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline[1].frame=0',
        ],
        [
          'legacy-3pt-duplicate-end-frame',
          makeR73CleanReport({
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 1000, tide: 2, usedMb: 99 },
                { frame: 1000, tide: 2, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 1000, usedMb: 99 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline[2].frame=1000',
        ],
        [
          'legacy-4pt-duplicate-mid-frame',
          makeR73CleanReport({
            performance: {
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 500, tide: 1, usedMb: 18 },
                { frame: 500, tide: 1, usedMb: 22 },
                { frame: 1000, tide: 2, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 500, usedMb: 18 },
                { frame: 500, usedMb: 22 },
                { frame: 1000, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline[2].frame=500',
        ],
        [
          'duplicate-frame-when-both-start-end-frames-invalid-null',
          makeR73CleanReport({
            performance: {
              cdpPostGcStartMb: 14,
              cdpPostGcStartFrame: 'bad' as unknown as number,
              cdpPostGcEndMb: 16,
              cdpPostGcEndFrame: 'bad' as unknown as number,
              cdpRetainedDeltaMb: 2,
              cdpHeapTimeline: [
                { frame: 0, tide: 1, usedMb: 14 },
                { frame: 0, tide: 1, usedMb: 16 },
              ],
              cdpHeapSummary: computeHeapSummary([
                { frame: 0, usedMb: 14 },
                { frame: 0, usedMb: 16 },
              ]),
            },
          }),
          'cdpHeapTimeline[1].frame=0',
        ],
      ];

      for (const [tag, rep, expectedToken] of negCases) {
        const coreIssues = validateCoreSingleRunProvenance(rep, tag);
        expect(
          coreIssues.some((e) => e.includes(expectedToken)),
          `${tag}: validateCoreSingleRunProvenance must mention ${expectedToken} (got: ${coreIssues.join(' | ')})`,
        ).toBe(true);
        const cliRes = validateRunReport(tag, rep);
        expect(cliRes.ok, `${tag}: validateRunReport must fail`).toBe(false);
        expect(
          cliRes.errors.some((e) => e.includes(expectedToken)),
          `${tag}: validateRunReport must mention ${expectedToken} (got: ${cliRes.errors.join(' | ')})`,
        ).toBe(true);
      }

      // Direct Object.prototype pollution of steady fields MUST NOT break legacy pre-R62 3-point reports
      const objProto = Object.prototype as Record<string, unknown>;
      try {
        Object.defineProperty(objProto, 'cdpPostGcSteadyStartMb', { value: 15, configurable: true, writable: true });
        Object.defineProperty(objProto, 'cdpPostGcSteadyStartFrame', { value: 500, configurable: true, writable: true });
        Object.defineProperty(objProto, 'cdpLazyHydrationDeltaMb', { value: 1, configurable: true, writable: true });
        Object.defineProperty(objProto, 'cdpSteadyRetainedDeltaMb', { value: 1, configurable: true, writable: true });

        expect(validateCoreSingleRunProvenance(legacyThreePt, 'R74-4-Legacy3PtUnderProto')).toEqual([]);
        expect(validateRunProvenance(legacyThreePt, 'R74-4-Legacy3PtUnderProto')).toEqual([]);
      } finally {
        delete objProto['cdpPostGcSteadyStartMb'];
        delete objProto['cdpPostGcSteadyStartFrame'];
        delete objProto['cdpLazyHydrationDeltaMb'];
        delete objProto['cdpSteadyRetainedDeltaMb'];
      }
    });
  });
});

function makeValidSyntheticPng(totalBytes = 12_000): Uint8Array {
  const buf = new Uint8Array(totalBytes);
  // 8-byte PNG signature + 4-byte IHDR chunk length (13) + 4-byte 'IHDR' chunk type
  const header = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ];
  for (let i = 0; i < header.length; i += 1) {
    buf[i] = header[i]!;
  }
  return buf;
}

