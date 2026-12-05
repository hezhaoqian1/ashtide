import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../../src/data/ashlingsExpansion.ts';
import { META_GATED_CARD_IDS } from '../../src/meta/catalog.ts';
import { ALL_IMPLEMENTED_UPGRADE_CARDS } from '../../src/sim/upgrades.ts';
import type { StorageLike } from '../../src/meta/types.ts';
import {
  buildBrowserHarnessScript,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import {
  computeCombatEffectiveFps as barrelComputeCombatEffectiveFps,
  evaluateComparableMultiRunSpread as barrelEvaluateComparableMultiRunSpread,
  evaluateMultiRunSpread as barrelEvaluateMultiRunSpread,
  formatComparableMultiRunSpreadSummary,
  formatMultiRunSpreadSummary,
  formatPolicyPairSummary,
  formatRunSummary,
  parseCliArgs,
  validateRunReport,
  type ComparableMultiRunSpreadResult,
  type MultiRunSpreadEvaluation,
} from '../../tools/playtest/index.ts';
import { buildPlaytestMetaStoragePayload } from '../../tools/playtest/meta-seed.ts';
import {
  buildPerfByTide,
  captureEndPhaseHeapSnapshot,
  collectPostGcHeapMb,
  computeCombatEffectiveFps,
  createEndPhaseHeapTracker,
  finalizeEndHeapBeforeGetResult,
  getProjectRoot,
  handleScreenshotBridgeEvent,
  resolveLiveSimTurretId,
  resolveLiveStressTargetCount,
} from '../../tools/playtest/runner.ts';
import {
  computePercentiles,
  evaluateComparableMultiRunSpread,
  evaluateDifficultyGate,
  evaluateMultiRunSpread,
  evaluatePolicyPairGate,
  roundMetric,
} from '../../tools/playtest/stats.ts';
import type {
  HarnessResultPayload,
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
  const zeroStats = { count: 28000, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 };
  const mode = overrides?.mode ?? 'normal';
  const policy = overrides?.policy ?? 'tactical';
  const turretId = overrides?.gameplay?.turretId ?? 'ashrain';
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
  const gameplay: PlaytestRunReport['gameplay'] = {
    outcome: mode === 'stress' ? 'stress_complete' : 'victory',
    turretId,
    simTurretId: mode === 'stress' ? 'autocannon' : turretId,
    policy,
    requestedSeed: 20261129,
    seed: 20261129,
    requestedStartTide: null,
    startTide: null,
    finalTide: 20,
    finalTick: 32000,
    renderedFrames: 32000,
    warmupFrames: 0,
    measuredFrames: 32000,
    kills: 2600,
    finalHp: 100,
    maxHp: 120,
    lastRunAshEarned: 280,
    overheatCount: 0,
    throttleDownCount: 100,
    throttleUpCount: 100,
    observedThrottleChanges: 200,
    combatFrames: 28000,
    redlineFrames: 20000,
    redlineFrameRatio: 0.7143,
    overheatedFrames: 0,
    overheatedFrameRatio: 0,
    throttleTierFrames: [4000, 18000, 5000, 1000],
    upgradesPickedCount: 0,
    upgradesPicked: [],
    appliedUpgrades: [],
    preAppliedUpgrades: [],
    seenAshlingKinds: {},
    offeredCardIds: {},
    unrecognizedAshlingKinds: [],
    unrecognizedOfferedCardIds: [],
    peakConcurrentByTide: { '1': 12, '20': 140 },
    tideTimeline: [
      {
        tide: 1,
        startTick: 1,
        endTick: 1200,
        hpStart: 120,
        hpEnd: 120,
        hpLost: 0,
        killsInTide: 18,
        overheatsInTide: 0,
        peakConcurrent: 12,
        combatFrames: 1100,
        redlineFrames: 825,
        overheatedFrames: 0,
        throttleTierFrames: [100, 700, 200, 100],
      },
    ],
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
      wallDurationMs: 12000,
      combatWallDurationMs: 11800,
      screenshotPauseMs: 0,
      warmupFrames: 0,
      measuredFrames: 32000,
      hitstopFrozenFrames: 0,
      hitstopFrozenFrameRatio: 0,
      effectiveFps: 2666.67,
      combatEffectiveFps: 2711.86,
      rafDtMs: zeroStats,
      frameWorkMs: zeroStats,
      combatRafDtMs: zeroStats,
      combatFrameWorkMs: zeroStats,
      simActiveCombatFrameWorkMs: zeroStats,
      perfByTide: {},
      longTaskCount: 0,
      maxLongTaskMs: 0,
      bootLongTaskCount: 0,
      bootMaxLongTaskMs: 0,
      combatLongTaskCount: 0,
      combatMaxLongTaskMs: 0,
      combatLongTasks: [],
      heapSamplesMb: [40, 41],
      heapTimeline: [
        { frame: 60, usedMb: 40 },
        { frame: 120, usedMb: 41 },
      ],
      heapPeakMb: 41,
      cdpJsHeapUsedMb: 41,
      cdpJsHeapTotalMb: 64,
      cdpPostGcStartMb: 14,
      cdpPostGcStartFrame: 0,
      cdpPostGcEndMb: 15,
      cdpPostGcEndFrame: 32000,
      cdpRetainedDeltaMb: 1,
      cdpHeapTimeline: [
        { frame: 600, tide: 1, usedMb: 40 },
        { frame: 1200, tide: 1, usedMb: 41 },
      ],
      heapSummarySource: 'performance_memory',
      heapSummary: {
        startMb: 40,
        peakMb: 41,
        endMb: 41,
        slopeMbPer1kFrames: null,
      },
      cdpHeapSummary: {
        startMb: 40,
        peakMb: 41,
        endMb: 41,
        slopeMbPer1kFrames: null,
      },
      ...overrides?.performance,
    },
    screenshots: overrides?.screenshots ?? [],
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

      const realResult = validatePlaytestDocHonesty(playtestDoc, screensDir, {
        requireFullExpansionRoster: true,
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
    }, 30_000);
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
    }, 30_000);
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
      // Valid boundary checks: 0.049 under COI=true passes; 0.05 under COI=false passes (when both COI=false)
      expect(
        evaluateComparableMultiRunSpread([
          base,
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
      expect(resolveLiveSimTurretId(null, 'stress', 'ashrain')).toBe('autocannon');
      expect(resolveLiveSimTurretId(undefined, 'normal', 'ridgebreaker')).toBe('ridgebreaker');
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
      // Legacy stress fixture without stressTargetCount (undefined) remains valid
      expect(
        validateRunReport(
          'StressLegacyUndefined',
          makeSampleRunReport({ mode: 'stress', gameplay: { simTurretId: 'autocannon' } }),
        ).ok,
      ).toBe(true);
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

interface PlaytestDocHonestyResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly cardPoolRatio: { readonly active: number; readonly total: number } | null;
  readonly linkedPngs: readonly string[];
  readonly maxCitedSpreadPct: number | null;
}

interface PlaytestDocHonestyOptions {
  readonly requireFullExpansionRoster?: boolean;
  readonly exactCardTotal?: number;
  readonly docDir?: string;
}

const PNG_MAGIC_AND_IHDR_HEADER = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
] as const;

function hasValidPngMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_MAGIC_AND_IHDR_HEADER.length) {
    return false;
  }
  for (let i = 0; i < PNG_MAGIC_AND_IHDR_HEADER.length; i += 1) {
    if (bytes[i] !== PNG_MAGIC_AND_IHDR_HEADER[i]) {
      return false;
    }
  }
  return true;
}

function stripInlineMarkdownFormatting(text: string): string {
  return text
    .replace(/`/g, '')
    .replace(/\*{1,3}/g, '')
    .replace(/(?<![A-Za-z0-9])_{1,3}(?=[A-Za-z0-9.+\-\u4e00-\u9fff])/g, '')
    .replace(/(?<=[A-Za-z0-9%\u4e00-\u9fff])_{1,3}(?![A-Za-z0-9])/g, '');
}

function relativeIfInsideDir(targetPath: string, dirPath: string): string | null {
  const normTarget = resolve(targetPath).replace(/\\/g, '/');
  const normDir = resolve(dirPath).replace(/\\/g, '/').replace(/\/+$/, '');
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  const cmpDir = process.platform === 'win32' ? normDir.toLowerCase() : normDir;
  const prefix = `${cmpDir}/`;
  if (!cmpTarget.startsWith(prefix)) {
    return null;
  }
  return normTarget.slice(normDir.length + 1);
}

function validatePlaytestDocHonesty(
  markdown: string,
  screensDir: string,
  options?: PlaytestDocHonestyOptions,
): PlaytestDocHonestyResult {
  const errors: string[] = [];
  const plainMarkdown = stripInlineMarkdownFormatting(markdown);

  const canonical10 = `#10 ${EXPANSION_ASHLING_BY_ID['flare-skitter']!.name}`;
  const canonical11 = `#11 ${EXPANSION_ASHLING_BY_ID['cinder-brood']!.name}`;
  const canonical12 = `#12 ${EXPANSION_ASHLING_BY_ID['kiln-ram']!.name}`;

  if (!plainMarkdown.includes(canonical10)) {
    errors.push(`Missing canonical ${canonical10} reference`);
  }
  if (options?.requireFullExpansionRoster) {
    if (!plainMarkdown.includes(canonical11)) {
      errors.push(`Missing canonical ${canonical11} reference`);
    }
    if (!plainMarkdown.includes(canonical12)) {
      errors.push(`Missing canonical ${canonical12} reference`);
    }
  }
  if (plainMarkdown.includes('爆热潜蛛')) {
    errors.push('Contains forbidden legacy name "爆热潜蛛"');
  }
  if (plainMarkdown.includes('潜蛛')) {
    errors.push('Contains forbidden legacy name "潜蛛"');
  }

  const prohibitedPattern = new RegExp('\\b\\u0077ave\\b|\\u007aombie|\\u50f5\\u5c38', 'i');
  if (prohibitedPattern.test(plainMarkdown)) {
    errors.push('Contains prohibited terminology');
  }

  const liveCardTotal = ALL_IMPLEMENTED_UPGRADE_CARDS.length;
  const declaresUnlockAllFalse = /unlockAllCards\s*[:=]\s*false\b/i.test(plainMarkdown);
  const declaresUnlockAllTrue = /unlockAllCards\s*[:=]\s*true\b/i.test(plainMarkdown);
  if (declaresUnlockAllFalse && declaresUnlockAllTrue) {
    errors.push('Conflicting unlockAllCards declarations: document contains both true and false');
  }
  const cardPoolPattern = /\b(\d+)\/(\d+)\s*实时卡池/g;
  let cardPoolRatio: { readonly active: number; readonly total: number } | null = null;
  let cardPoolMatches = 0;
  for (const match of plainMarkdown.matchAll(cardPoolPattern)) {
    cardPoolMatches += 1;
    const active = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isInteger(active) || !Number.isInteger(total) || active <= 0 || total <= 0 || active > total) {
      errors.push(`Invalid live card pool ratio "${match[0]}": expected 0 < X <= Y`);
    } else if (
      options?.exactCardTotal !== undefined
        ? total !== options.exactCardTotal
        : total < 20 || total > liveCardTotal
    ) {
      errors.push(
        options?.exactCardTotal !== undefined
          ? `Card pool total mismatch in "${match[0]}": expected exact SSOT total ${options.exactCardTotal}, got ${total}`
          : `Card pool total out of live SSOT bounds [20, ${liveCardTotal}] in "${match[0]}": got ${total}`,
      );
    } else if (declaresUnlockAllFalse && total - active !== META_GATED_CARD_IDS.size) {
      errors.push(
        `Card pool delta mismatch under unlockAllCards=false in "${match[0]}": expected total - active === META_GATED_CARD_IDS.size (${META_GATED_CARD_IDS.size}), got ${total - active}`,
      );
    } else if (declaresUnlockAllTrue && active !== total) {
      errors.push(
        `Card pool mismatch under unlockAllCards=true in "${match[0]}": expected active === total (${total}), got ${active}`,
      );
    } else if (cardPoolRatio === null) {
      cardPoolRatio = { active, total };
    } else if (cardPoolRatio.active !== active || cardPoolRatio.total !== total) {
      errors.push(
        `Conflicting live card pool declaration "${match[0]}" vs earlier "${cardPoolRatio.active}/${cardPoolRatio.total}"`,
      );
    }
  }
  if (cardPoolMatches === 0) {
    errors.push('Missing explicit live card pool ratio (`X/Y` 实时卡池)');
  }

  let declaredMainPrefix: string | null = null;
  for (const hashMatch of plainMarkdown.matchAll(/github\/main@([0-9a-f]{7,40})/gi)) {
    const prefix = hashMatch[1]!.slice(0, 7).toLowerCase();
    if (declaredMainPrefix === null) {
      declaredMainPrefix = prefix;
    } else if (declaredMainPrefix !== prefix) {
      errors.push(
        `Conflicting github/main@ baseline hashes in report: github/main@${prefix} vs earlier github/main@${declaredMainPrefix}`,
      );
    }
  }
  if (declaredMainPrefix === null) {
    errors.push('Missing declared baseline commit (github/main@<hash>)');
  } else {
    for (const headingMatch of markdown.matchAll(/^#{1,6}\s+.*$/gm)) {
      const plainHeading = stripInlineMarkdownFormatting(headingMatch[0]);
      for (const hHash of plainHeading.matchAll(/\bmain@([0-9a-f]{7,40})\b/gi)) {
        const prefix = hHash[1]!.slice(0, 7).toLowerCase();
        if (prefix !== declaredMainPrefix) {
          errors.push(
            `Heading main@${prefix} mismatch against declared github/main@${declaredMainPrefix}: "${plainHeading.trim()}"`,
          );
        }
      }
    }
  }

  // Verify ALL local markdown image links via canonical path resolution relative to docDir
  const docDir = options?.docDir ?? join(getProjectRoot(), 'docs');
  const screensDirResolved = resolve(screensDir);
  const projectScreensDirResolved = resolve(docDir, '../tools/playtest/screens');
  const allMarkdownImgPattern = /!\[[^\]]*\]\(([^)]*)\)/g;
  const uniquePngs = new Set<string>();
  for (const imgMatch of markdown.matchAll(allMarkdownImgPattern)) {
    const rawTarget = imgMatch[1]?.trim() ?? '';
    if (rawTarget.length === 0) {
      errors.push(`Invalid empty markdown image link target: ${imgMatch[0]}`);
      continue;
    }
    if (/^https?:\/\//i.test(rawTarget)) {
      continue;
    }
    const resolvedPath = resolve(docDir, rawTarget);
    const relActualScreens = relativeIfInsideDir(resolvedPath, screensDirResolved);
    const relProjectScreens = relativeIfInsideDir(resolvedPath, projectScreensDirResolved);
    const relScreenPath = relActualScreens ?? relProjectScreens;
    if (relScreenPath !== null) {
      if (!/^[A-Za-z0-9._-]+\.png$/.test(relScreenPath) || relScreenPath.includes('..')) {
        errors.push(`Invalid screenshot link target: ${rawTarget}`);
        continue;
      }
      uniquePngs.add(relScreenPath);
    } else {
      if (!existsSync(resolvedPath)) {
        errors.push(`Broken local markdown image link outside screens/: ${rawTarget}`);
        continue;
      }
      const rawBytes = readFileSync(resolvedPath);
      if (rawBytes.byteLength <= 10_000 || !hasValidPngMagicHeader(rawBytes)) {
        errors.push(`Invalid local markdown image (size/PNG IHDR check failed): ${rawTarget}`);
      }
    }
  }
  const linkedPngs = Array.from(uniquePngs);
  if (linkedPngs.length < 8) {
    errors.push(`Expected >= 8 unique linked screenshots under ../tools/playtest/screens/, found ${linkedPngs.length}`);
  }
  for (let i = 0; i < linkedPngs.length; i += 1) {
    const fileName = linkedPngs[i]!;
    if (declaredMainPrefix !== null && !fileName.toLowerCase().startsWith(`${declaredMainPrefix}-`)) {
      errors.push(
        `Screenshot filename prefix mismatch: "${fileName}" does not match declared github/main@${declaredMainPrefix}`,
      );
    }
    const fullPath = join(screensDir, fileName);
    if (!existsSync(fullPath)) {
      errors.push(`Linked screenshot missing on disk: ${fileName}`);
      continue;
    }
    const rawBytes = readFileSync(fullPath);
    if (rawBytes.byteLength <= 10_000) {
      errors.push(`Linked screenshot undersized (${rawBytes.byteLength} bytes <= 10000): ${fileName}`);
    }
    if (!hasValidPngMagicHeader(rawBytes)) {
      errors.push(`Linked screenshot failed PNG magic / IHDR signature check: ${fileName}`);
    }
  }

  // Reject any non-finite spreadRatio citation (e.g., spreadRatio=Infinity, -Infinity, or NaN)
  for (const nonFiniteMatch of plainMarkdown.matchAll(/spreadRatio\s*[:=]\s*[-+]?(?:Infinity|NaN)\b/gi)) {
    errors.push(`Non-finite spreadRatio citation is forbidden in report: "${nonFiniteMatch[0]}"`);
  }

  const spreadPattern = /spreadRatio\s*[:=]\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(\s*%)?/gi;
  const negatedCaveatPattern =
    /(?:无需|无须|不需(?:要)?|不必|不用|没必要|不依赖)\s*(?:(?:再|做|进行|执行|开展)\s*){0,2}(?:交错\s*)?A\/B|(?:无|没有|非|并非|不是|不存在|不属(?:于)?|不算|不构成|未出现|忽略|排除)\s*高方差|高方差\s*(?:已|已经|可|可以|被|已被|无需|无须|不必|不用)[^。；;\n]{0,20}?(?:消除|解除|忽略|排除|解决)|(?:(?<!不)可直接归因|(?<!不[得可能应]|不可以|勿|切勿|严禁|禁止|无法|不宜)直接归因)|\bno\s+(?:interleaved\s+)?A\/B\b|\bignore[ds]?\s+high\s+variance\b/i;
  const highVarFalsePattern = /highVarianceWarning\s*[:=]\s*false\b/gi;
  const positiveCaveatPattern = /(?:交错\s*A\/B|A\/B\s*(?:复测|对比|验证)|高方差)/i;
  const multiClauseDelimPattern = /(?:——|[。；;，,、：:\n()（）])/g;
  const hwClauseDelimPattern = /[。；;\n()（）]/g;
  const paragraphs = markdown.split(/\r?\n\s*\r?\n/);
  let maxCitedSpreadPct: number | null = null;
  let spreadCitationCount = 0;

  interface ParsedSpreadCitation {
    readonly start: number;
    readonly end: number;
    readonly raw: string;
    readonly pct: number;
  }

  for (let p = 0; p < paragraphs.length; p += 1) {
    const plainPara = stripInlineMarkdownFormatting(paragraphs[p]!);
    const paraCitations: ParsedSpreadCitation[] = [];
    for (const match of plainPara.matchAll(spreadPattern)) {
      const rawVal = Number(match[1]);
      if (!Number.isFinite(rawVal)) {
        errors.push(`Non-finite spreadRatio citation is forbidden in report: "${match[0]}"`);
        continue;
      }
      if (rawVal < 0) {
        errors.push(`Invalid negative spreadRatio citation is forbidden in report: "${match[0]}"`);
        continue;
      }
      const pct = match[2] !== undefined ? rawVal : rawVal * 100;
      const start = match.index ?? 0;
      const end = start + match[0].length;
      paraCitations.push({ start, end, raw: match[0], pct });
      spreadCitationCount += 1;
      if (maxCitedSpreadPct === null || pct > maxCitedSpreadPct) {
        maxCitedSpreadPct = pct;
      }
    }

    const hasHighVarCitation = paraCitations.some((c) => c.pct > 15);
    if (!hasHighVarCitation) {
      continue;
    }

    // Paragraph-wide highVarianceWarning=false guard: reject anywhere in a >15% paragraph
    // unless explicitly paired inside a local <=15% spreadRatio clause.
    for (const hwMatch of plainPara.matchAll(highVarFalsePattern)) {
      const hwStart = hwMatch.index ?? 0;
      const hwEnd = hwStart + hwMatch[0].length;
      let clauseStart = 0;
      for (const dm of plainPara.slice(0, hwStart).matchAll(hwClauseDelimPattern)) {
        const endIdx = (dm.index ?? 0) + dm[0].length;
        if (endIdx > clauseStart) {
          clauseStart = endIdx;
        }
      }
      const afterSlice = plainPara.slice(hwEnd);
      const afterDelim = /[。；;\n()（）]/.exec(afterSlice);
      const clauseEnd = afterDelim ? hwEnd + afterDelim.index : plainPara.length;
      const clauseCitations = paraCitations.filter(
        (c) => c.start >= clauseStart && c.end <= clauseEnd,
      );
      const pairedWithLocalLowSpread =
        clauseCitations.length > 0 &&
        clauseCitations.every((c) => c.pct <= 15) &&
        clauseCitations.some(
          (c) => Math.min(Math.abs(hwStart - c.end), Math.abs(c.start - hwEnd)) <= 80,
        );
      if (!pairedWithLocalLowSpread) {
        errors.push(
          `High-variance paragraph cannot declare "${hwMatch[0]}" outside an explicit local <=15% spreadRatio clause`,
        );
      }
    }

    const hasMultipleCitations = paraCitations.length > 1;
    for (let idx = 0; idx < paraCitations.length; idx += 1) {
      const c = paraCitations[idx]!;
      if (c.pct <= 15) {
        continue;
      }
      let hasPositiveCaveat: boolean;
      if (hasMultipleCitations) {
        const beforeSliceStart = Math.max(0, c.start - 120);
        const beforeWindow = plainPara.slice(beforeSliceStart, c.start);
        let atomStart = beforeSliceStart;
        for (const dm of beforeWindow.matchAll(multiClauseDelimPattern)) {
          const endIdx = beforeSliceStart + (dm.index ?? 0) + dm[0].length;
          if (endIdx > atomStart) {
            atomStart = endIdx;
          }
        }
        const prevCitation = idx > 0 ? paraCitations[idx - 1]! : null;
        const beforeAtom =
          prevCitation !== null && prevCitation.end > atomStart
            ? ''
            : plainPara.slice(atomStart, c.start);

        const afterWindow = plainPara.slice(c.end, Math.min(plainPara.length, c.end + 120));
        const afterDelim = /(?:——|[。；;，,、：:\n()（）])/.exec(afterWindow);
        const atomEnd = afterDelim ? c.end + afterDelim.index : c.end + afterWindow.length;
        const nextCitation = idx + 1 < paraCitations.length ? paraCitations[idx + 1]! : null;
        const afterAtom =
          nextCitation !== null && nextCitation.start < atomEnd
            ? ''
            : plainPara.slice(c.end, atomEnd);

        hasPositiveCaveat = positiveCaveatPattern.test(`${beforeAtom} ${afterAtom}`);
      } else {
        hasPositiveCaveat = positiveCaveatPattern.test(plainPara);
      }
      if (negatedCaveatPattern.test(plainPara) || !hasPositiveCaveat) {
        errors.push(
          `High-variance citation (${c.raw} > 15%) must explicitly disclose positive A/B or 高方差 caveat in the same paragraph`,
        );
      }
    }
  }
  if (spreadCitationCount === 0) {
    errors.push('Missing explicit multi-run spreadRatio citation (`spreadRatio = X.X%`)');
  }

  return {
    ok: errors.length === 0,
    errors,
    cardPoolRatio,
    linkedPngs,
    maxCitedSpreadPct,
  };
}
