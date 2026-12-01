import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXPANSION_ASHLING_BY_ID } from '../../src/data/ashlingsExpansion.ts';
import type { StorageLike } from '../../src/meta/types.ts';
import {
  buildBrowserHarnessScript,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import { buildPlaytestMetaStoragePayload } from '../../tools/playtest/meta-seed.ts';
import { computeCombatEffectiveFps } from '../../tools/playtest/runner.ts';
import {
  computePercentiles,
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
    crossOriginIsolated: true,
    performance: {
      now: () => wallMs,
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
  readonly policy?: 'tactical' | 'dumb';
  readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
}): PlaytestRunReport {
  const zeroStats = { count: 10, min: 1, avg: 2, p50: 2, p95: 3, p99: 4, max: 5 };
  const policy = overrides?.policy ?? 'tactical';
  const turretId = overrides?.gameplay?.turretId ?? 'ashrain';
  const gameplay: PlaytestRunReport['gameplay'] = {
    outcome: 'victory',
    turretId,
    simTurretId: turretId,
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
    mode: 'normal',
    policy,
    noHitstop: false,
    ticksPerFrame: 1,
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
      viewport: {
        width: 1280,
        height: 720,
        dpr: 1,
        backingWidth: 405,
        backingHeight: 720,
        textResolution: 2,
      },
      crossOriginIsolated: true,
      timerResolutionMs: 0.005,
      nodeVersion: 'v26.13.1',
      platform: 'win32',
    },
    gameplay,
    difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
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
    },
    screenshots: [],
    consoleErrors: [],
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

    it('matches canonical EXPANSION_ASHLING_BY_ID["flare-skitter"].name === "燃爆疾虫" and verifies docs/PLAYTEST.md honesty & hygiene', () => {
      expect(EXPANSION_ASHLING_BY_ID['flare-skitter']?.name).toBe('燃爆疾虫');

      const playtestDoc = readFileSync(resolve(process.cwd(), 'docs/PLAYTEST.md'), 'utf8');
      expect(playtestDoc).not.toContain('爆热潜蛛');
      expect(playtestDoc).not.toContain('潜蛛');
      expect(playtestDoc).toContain('燃爆疾虫');
      expect(playtestDoc).toContain('52.3%');
      expect(playtestDoc).toContain('1.940–2.955');
      expect(playtestDoc).toContain('36.0%');
      expect(playtestDoc).toContain('+1.32–+1.53 MB');
      expect(playtestDoc).toContain('`31/35` 实时卡池');
      const prohibitedPattern = new RegExp('\\b\\u0077ave\\b|\\u007aombie|\\u50f5\\u5c38', 'i');
      expect(playtestDoc).not.toMatch(prohibitedPattern);

      const pngLinks = playtestDoc.match(/a61f4f8-[a-z0-9-]+\.png/g) ?? [];
      expect(new Set(pngLinks).size).toBeGreaterThanOrEqual(8);
    });
  });
});
