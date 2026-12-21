import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { StorageLike } from '../../src/meta/types.ts';
import { createBotPolicyRuntime } from '../../tools/playtest/bot-policy.ts';
import {
  buildBrowserHarnessScript,
  readLiveBotCardConstants,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import type { CdpCloseListener, CdpEventListener } from '../../tools/playtest/cdp.ts';
import {
  buildCliDeterminismExpectedOptions,
  buildCliDeterminismRunOptions,
  finalizeCliDeterminismVerification,
  formatComparableHighVarianceWarning,
  formatComparableMultiRunSpreadSummary,
  formatMultiRunSpreadSummary,
  formatPolicyPairSummary,
  formatRunSummary,
  parseCliArgs,
  validateRunReport,
} from '../../tools/playtest/cli.ts';
import { buildPlaytestMetaStoragePayload } from '../../tools/playtest/meta-seed.ts';
import {
  buildDeterminismVerificationReport,
  buildPerfByTide,
  captureEndPhaseHeapSnapshot,
  collectDeterminismExpectedOptionMismatches,
  handleScreenshotBridgeEvent,
  resolveEffectiveDeterminismExpectedOptions,
  type BuildDeterminismVerificationOptions,
  type DeterminismExpectedOptions,
} from '../../tools/playtest/runner.ts';
import {
  computeHeapSummary,
  computePercentiles,
  evaluateComparableMultiRunSpread,
  evaluateDifficultyGate,
  evaluateMultiRunSpread,
  validateCoreSingleRunProvenance,
  validateDifficultyGateIntegrity,
  validateRunProvenance,
} from '../../tools/playtest/stats.ts';
import type {
  CdpHeapTimelineSample,
  HarnessResultPayload,
  PlaytestRunOptions,
  PlaytestRunReport,
  TelemetryAsherSnapshot,
  TelemetrySnapshot,
} from '../../tools/playtest/types.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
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
      id: 'ashrain',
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

function makeMeta(settlementRollComplete: boolean): TelemetrySnapshot['meta'] {
  return {
    ash: 0,
    totalAshEarned: 0,
    selectedTurretId: 'ashrain',
    unlockedTurretCount: 6,
    unlockedCardCount: 16,
    loadStatus: 'ok',
    armoryOpen: false,
    lastRunAshEarned: settlementRollComplete ? 40 : 0,
    settlementOpen: true,
    settlementRollMs: settlementRollComplete ? 900 : 120,
    settlementRollComplete,
  };
}

function makeTurret(
  throttleTier: number,
  overheated: boolean,
  id = 'ashrain',
): TelemetrySnapshot['turret'] {
  return {
    id,
    heat: overheated ? 95 : 35,
    maxHeat: 100,
    overheated,
    throttleTier,
    throttleLabel: `${throttleTier}档`,
    inRedlineZone: false,
    redlineDamageBonus: 0,
  };
}

function makeHorde(activeCount: number): TelemetrySnapshot['horde'] {
  return {
    activeCount,
    reserveCount: 0,
    horizonPressure: 0,
    swarmLodCount: 0,
    eliteCount: 0,
    lastKillClusterTier: null,
    lastKillClusterCount: 0,
    lastAggregatedHits: 0,
    lastAggregatedSpawns: 0,
  };
}

interface VmWindow {
  location: { protocol: string };
  localStorage: StorageLike;
  crossOriginIsolated: boolean;
  performance: {
    now: () => number;
    memory?: { usedJSHeapSize: number };
  };
  requestAnimationFrame: (cb: (now: number) => void) => number;
  cancelAnimationFrame: (id: number) => void;
  addEventListener: () => void;
  dispatchEvent: () => boolean;
  __playtestNotify: (raw: string) => void;
  __ashtideTelemetry?: () => TelemetrySnapshot | null;
  __playtestResume?: () => void;
  __playtestGetResult?: () => HarnessResultPayload;
}

interface VmHarnessSandboxOptions {
  readonly omitPerformanceMemory?: boolean;
  readonly ignoreNativeCancelRaf?: boolean;
}

interface VmRecordedMouseEvent {
  readonly type: string;
  readonly button: number;
  readonly buttons: number;
  readonly clientX: number;
  readonly clientY: number;
}

interface VmRecordedTouchEvent {
  readonly type: string;
  readonly touches: readonly number[];
  readonly changedTouches: readonly number[];
}

interface VmHarnessSandbox {
  readonly notifications: Array<Record<string, unknown>>;
  readonly mouseEvents: readonly VmRecordedMouseEvent[];
  readonly touchEvents: readonly VmRecordedTouchEvent[];
  readonly isRmbDown: () => boolean;
  readonly setTelemetry: (snapshot: TelemetrySnapshot | null) => void;
  readonly setUsedHeapBytes: (bytes: number) => void;
  readonly advanceWallMs: (ms: number) => void;
  readonly getWallMs: () => number;
  readonly emitLongTasks: (
    entries: readonly { readonly startTime: number; readonly duration: number }[],
  ) => void;
  readonly registerGameRaf: (cb: (virtualNow: number) => void) => number;
  readonly pumpOneNativeRaf: () => boolean;
  readonly getPendingNativeRafCount: () => number;
  readonly resumeFromPause: () => void;
  readonly getResult: () => HarnessResultPayload;
}

function extractTouchIds(list: unknown): number[] {
  if (!Array.isArray(list)) {
    return [];
  }
  const ids: number[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (item && typeof item === 'object' && 'identifier' in item) {
      const id = (item as { readonly identifier: unknown }).identifier;
      if (typeof id === 'number' && Number.isFinite(id)) {
        ids.push(id);
      }
    }
  }
  return ids;
}

function createVmHarnessSandboxFromScript(
  script: string,
  onNotify?: (rawPayload: string, parsed: Record<string, unknown>) => void,
  options?: VmHarnessSandboxOptions,
): VmHarnessSandbox {
  let wallMs = 1000;
  let probingTimer = true;
  let probeClockMs = 1000;
  let currentTelemetry: TelemetrySnapshot | null = makeTelemetrySnapshot();
  const notifications: Array<Record<string, unknown>> = [];
  const mouseEvents: VmRecordedMouseEvent[] = [];
  const touchEvents: VmRecordedTouchEvent[] = [];
  let rmbDown = false;
  const nativeRafQueue = new Map<number, () => void>();
  let nextNativeRafId = 1;

  class FakeMouseEvent {
    public readonly type: string;
    public readonly button: number;
    public readonly buttons: number;
    public readonly clientX: number;
    public readonly clientY: number;

    public constructor(type: string, init: Record<string, unknown> = {}) {
      this.type = type;
      this.button = typeof init['button'] === 'number' ? init['button'] : 0;
      this.buttons = typeof init['buttons'] === 'number' ? init['buttons'] : 0;
      this.clientX = typeof init['clientX'] === 'number' ? init['clientX'] : 0;
      this.clientY = typeof init['clientY'] === 'number' ? init['clientY'] : 0;
    }
  }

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

    public dispatchEvent(ev?: unknown): boolean {
      if (ev instanceof FakeMouseEvent) {
        mouseEvents.push({
          type: ev.type,
          button: ev.button,
          buttons: ev.buttons,
          clientX: ev.clientX,
          clientY: ev.clientY,
        });
        if (ev.button === 2) {
          if (ev.type === 'mousedown') {
            rmbDown = true;
          } else if (ev.type === 'mouseup') {
            rmbDown = false;
          }
        }
      } else if (ev && typeof ev === 'object' && 'type' in ev && 'touches' in ev) {
        const touchEv = ev as {
          readonly type: unknown;
          readonly touches: unknown;
          readonly changedTouches?: unknown;
        };
        if (typeof touchEv.type === 'string' && touchEv.type.startsWith('touch')) {
          touchEvents.push({
            type: touchEv.type,
            touches: extractTouchIds(touchEv.touches),
            changedTouches: extractTouchIds(touchEv.changedTouches),
          });
        }
      }
      return true;
    }
  }

  class FakeKeyboardEvent {
    public readonly type: string;
    public constructor(type: string) {
      this.type = type;
    }
  }

  let longTaskObserverCallback:
    | ((list: {
        getEntries: () => readonly { readonly startTime: number; readonly duration: number }[];
      }) => void)
    | null = null;

  class FakePerformanceObserver {
    public constructor(
      cb?: (list: {
        getEntries: () => readonly { readonly startTime: number; readonly duration: number }[];
      }) => void,
    ) {
      longTaskObserverCallback = cb ?? null;
    }
    public observe(): void {
      // active in VM sandbox
    }
    public takeRecords(): readonly unknown[] {
      return [];
    }
  }

  class FakeResizeObserver {
    public observe(): void {
      // no-op in VM sandbox
    }
    public disconnect(): void {
      // no-op in VM sandbox
    }
  }

  const appCanvas = new FakeHTMLCanvasElement();
  const localStorage = createMemoryStorage();
  const memoryObj = { usedJSHeapSize: 40 * 1024 * 1024 };

  const fakeWindow: VmWindow = {
    location: { protocol: 'http:' },
    localStorage,
    crossOriginIsolated: true,
    performance: {
      now: () => {
        if (probingTimer) {
          probeClockMs += 0.005;
          return probeClockMs;
        }
        return wallMs;
      },
      ...(options?.omitPerformanceMemory === true ? {} : { memory: memoryObj }),
    },
    requestAnimationFrame: (cb: (now: number) => void): number => {
      const id = nextNativeRafId;
      nextNativeRafId += 1;
      nativeRafQueue.set(id, () => cb(wallMs));
      return id;
    },
    cancelAnimationFrame: (id: number): void => {
      if (options?.ignoreNativeCancelRaf !== true) {
        nativeRafQueue.delete(id);
      }
    },
    addEventListener: (): void => {},
    dispatchEvent: (): boolean => true,
    __playtestNotify: (raw: string): void => {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      notifications.push(parsed);
      onNotify?.(raw, parsed);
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
  probingTimer = false;
  appCanvas.getContext('webgl2');

  fakeWindow.__ashtideTelemetry = (): TelemetrySnapshot | null => currentTelemetry;

  return {
    notifications,
    mouseEvents,
    touchEvents,
    isRmbDown: (): boolean => rmbDown,
    setTelemetry: (snapshot: TelemetrySnapshot | null) => {
      currentTelemetry = snapshot;
    },
    setUsedHeapBytes: (bytes: number) => {
      memoryObj.usedJSHeapSize = bytes;
    },
    advanceWallMs: (ms: number) => {
      wallMs += ms;
    },
    getWallMs: (): number => wallMs,
    emitLongTasks: (
      entries: readonly { readonly startTime: number; readonly duration: number }[],
    ): void => {
      longTaskObserverCallback?.({ getEntries: () => entries });
    },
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
    getPendingNativeRafCount: (): number => nativeRafQueue.size,
    resumeFromPause: (): void => {
      fakeWindow.__playtestResume?.();
    },
    getResult: (): HarnessResultPayload => {
      if (!fakeWindow.__playtestGetResult) {
        throw new Error('__playtestGetResult was not registered by harness script');
      }
      return fakeWindow.__playtestGetResult();
    },
  };
}

function createVmHarnessSandbox(
  configOverrides: Partial<BrowserHarnessConfig> = {},
  options?: VmHarnessSandboxOptions,
): VmHarnessSandbox {
  const turretId = configOverrides.turretId ?? 'ashrain';
  const metaSeed = buildPlaytestMetaStoragePayload(turretId);
  const script = buildBrowserHarnessScript({
    mode: configOverrides.mode ?? 'normal',
    turretId,
    policy: configOverrides.policy ?? 'dumb',
    maxFrames: configOverrides.maxFrames ?? 20,
    warmupFrames: configOverrides.warmupFrames ?? 0,
    ticksPerFrame: configOverrides.ticksPerFrame ?? 1,
    screenshotsEnabled: configOverrides.screenshotsEnabled ?? false,
    ...(configOverrides.steadyBaselineEnabled !== undefined
      ? { steadyBaselineEnabled: configOverrides.steadyBaselineEnabled }
      : {}),
    ...(configOverrides.mobile !== undefined ? { mobile: configOverrides.mobile } : {}),
    ...(configOverrides.startTide !== undefined ? { startTide: configOverrides.startTide } : {}),
    metaSeed,
  });
  return createVmHarnessSandboxFromScript(script, undefined, options);
}

function pumpToDone(box: VmHarnessSandbox, maxPumps = 60): void {
  let handled = 0;
  for (let i = 0; i < maxPumps; i += 1) {
    if (!box.pumpOneNativeRaf()) {
      break;
    }
    while (handled < box.notifications.length) {
      const n = box.notifications[handled]!;
      handled += 1;
      if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
        box.resumeFromPause();
      }
    }
    if (box.notifications.some((n) => n['type'] === 'done')) {
      break;
    }
  }
}

describe('[R62-5] recordPostFrameMetrics & buildPerfByTide end-phase freeze and tide-slice parity', () => {
  it('freezes warmup defeat/victory settlement linger frames crossing warmupFrames so peakConcurrentByTide, perfByTide, tideTimeline, damageOverlapsPeak, observedThrottleChanges, and overheatCount stay clean', () => {
    // (a) Warmup defeat -> settlement roll crosses warmupFrames=3 while telemetry changes activeCount, damageOverlaps, throttleTier, kills, and overheated
    const boxDefeat = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 20,
      warmupFrames: 3,
      screenshotsEnabled: false,
    });
    let stepDefeat = 0;
    boxDefeat.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 50,
        kills: 1,
        turret: makeTurret(1, false),
        horde: makeHorde(4),
      }),
    );
    const loopDefeat = (): void => {
      stepDefeat += 1;
      boxDefeat.advanceWallMs(2);
      if (stepDefeat === 1) {
        boxDefeat.setTelemetry(
          makeTelemetrySnapshot({
            tick: 1,
            tide: 1,
            phase: 'combat',
            hp: 40,
            kills: 2,
            turret: makeTurret(1, false),
            horde: makeHorde(6),
          }),
        );
      } else {
        // Step 2 (warmup) enters defeat; step 3 (warmup) settles; steps 4-5 cross warmupFrames=3 while lingering in settlement!
        const tier = stepDefeat === 4 ? 0 : stepDefeat >= 5 ? 2 : 1;
        boxDefeat.setTelemetry(
          makeTelemetrySnapshot({
            tick: 2,
            tide: 1,
            phase: 'defeat',
            hp: 0,
            kills: 2 + stepDefeat,
            damageOverlaps: stepDefeat >= 4 ? 7 : 0,
            turret: makeTurret(tier, true),
            horde: makeHorde(stepDefeat >= 4 ? 18 : 6),
            meta: makeMeta(stepDefeat >= 5),
          }),
        );
      }
      boxDefeat.registerGameRaf(loopDefeat);
    };
    boxDefeat.registerGameRaf(loopDefeat);
    pumpToDone(boxDefeat);

    const resDefeat = boxDefeat.getResult();
    expect(resDefeat.outcome).toBe('defeat');
    expect(resDefeat.measuredFrames).toBe(0);
    expect(resDefeat.combatFrames).toBe(0);
    expect(resDefeat.overheatCount).toBe(0);
    expect(
      resDefeat.observedThrottleChanges,
      '[R62-5] warmup defeat settlement linger crossing warmupFrames must not increment observedThrottleChanges',
    ).toBe(0);
    expect(
      resDefeat.peakConcurrentByTide,
      '[R62-5] warmup defeat settlement linger crossing warmupFrames must not write peakConcurrentByTide',
    ).toEqual({});
    expect(
      resDefeat.tideTimeline,
      '[R62-5] warmup defeat settlement linger crossing warmupFrames must not write tideTimeline',
    ).toEqual([]);
    expect(
      resDefeat.damageOverlapsPeak,
      '[R62-5] warmup defeat settlement linger crossing warmupFrames must not write damageOverlapsPeak',
    ).toBe(0);
    expect(
      buildPerfByTide(
        resDefeat.combatFrameWorkByTide,
        resDefeat.simActiveCombatFrameWorkByTide,
        resDefeat.peakConcurrentByTide,
      ),
    ).toEqual({});

    // (b) Warmup victory -> settlement roll crosses warmupFrames=3
    const boxVictory = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 20,
      warmupFrames: 3,
      screenshotsEnabled: false,
    });
    let stepVictory = 0;
    boxVictory.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 20,
        phase: 'combat',
        hp: 80,
        turret: makeTurret(1, false),
        horde: makeHorde(3),
      }),
    );
    const loopVictory = (): void => {
      stepVictory += 1;
      boxVictory.advanceWallMs(2);
      if (stepVictory === 1) {
        boxVictory.setTelemetry(
          makeTelemetrySnapshot({
            tick: 1,
            tide: 20,
            phase: 'combat',
            hp: 80,
            turret: makeTurret(1, false),
            horde: makeHorde(3),
          }),
        );
      } else {
        boxVictory.setTelemetry(
          makeTelemetrySnapshot({
            tick: 2,
            tide: 20,
            phase: 'victory',
            hp: 80,
            damageOverlaps: stepVictory >= 4 ? 5 : 0,
            turret: makeTurret(stepVictory >= 4 ? 0 : 1, true),
            horde: makeHorde(stepVictory >= 4 ? 14 : 3),
            meta: makeMeta(stepVictory >= 5),
          }),
        );
      }
      boxVictory.registerGameRaf(loopVictory);
    };
    boxVictory.registerGameRaf(loopVictory);
    pumpToDone(boxVictory);

    const resVictory = boxVictory.getResult();
    expect(resVictory.outcome).toBe('victory');
    expect(resVictory.measuredFrames).toBe(0);
    expect(resVictory.combatFrames).toBe(0);
    expect(resVictory.overheatCount).toBe(0);
    expect(resVictory.observedThrottleChanges).toBe(0);
    expect(resVictory.peakConcurrentByTide).toEqual({});
    expect(resVictory.tideTimeline).toEqual([]);
    expect(resVictory.damageOverlapsPeak).toBe(0);
    expect(
      buildPerfByTide(
        resVictory.combatFrameWorkByTide,
        resVictory.simActiveCombatFrameWorkByTide,
        resVictory.peakConcurrentByTide,
      ),
    ).toEqual({});
  });

  it('prevents lethal first frame of a new tide from writing peakConcurrentByTide or empty combatFrames:0 perfByTide slice, while closing tideTimeline and preserving lethal fresh overheat', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 20,
      warmupFrames: 0,
      screenshotsEnabled: false,
    });
    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 40,
        kills: 0,
        turret: makeTurret(1, false),
        horde: makeHorde(5),
      }),
    );
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(2);
      if (step <= 3) {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 40,
            kills: step === 3 ? 5 : step,
            damageOverlaps: 1,
            turret: makeTurret(1, false),
            horde: makeHorde(step === 2 ? 9 : 7),
          }),
        );
      } else if (step === 4) {
        // First frame of NEW Tide 2 is immediately lethal (isEndPhase=true, wasInEndPhase=false)
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 4,
            tide: 2,
            phase: 'defeat',
            hp: 0,
            kills: 6,
            damageOverlaps: 9,
            turret: makeTurret(0, true),
            horde: makeHorde(24),
            meta: makeMeta(false),
          }),
        );
      } else {
        // Settlement linger frame (wasInEndPhase=true) must be completely frozen
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 5,
            tide: 2,
            phase: 'defeat',
            hp: 0,
            kills: 99,
            damageOverlaps: 20,
            turret: makeTurret(2, true),
            horde: makeHorde(40),
            meta: makeMeta(true),
          }),
        );
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);
    pumpToDone(box);

    const res = box.getResult();
    expect(res.outcome).toBe('defeat');
    expect(res.measuredFrames).toBe(3);
    expect(res.combatFrames).toBe(3);
    expect(Object.keys(res.combatFrameWorkByTide)).toEqual(['1']);
    expect(
      res.peakConcurrentByTide,
      '[R62-5] new tide with 0 measured combat frames must not appear in peakConcurrentByTide',
    ).toEqual({ '1': 9 });
    expect(
      res.observedThrottleChanges,
      '[R62-5] lethal entry / settlement linger throttle changes must not increment observedThrottleChanges',
    ).toBe(0);
    expect(
      res.damageOverlapsPeak,
      '[R62-5] lethal entry / settlement linger damageOverlaps must not inflate damageOverlapsPeak',
    ).toBe(1);
    expect(
      res.overheatCount,
      '[R60-3] fresh false->true overheat on lethal post-warmup frame must still count once',
    ).toBe(1);

    const tl1 = res.tideTimeline.find((e) => e.tide === 1);
    const tl2 = res.tideTimeline.find((e) => e.tide === 2);
    expect(tl1).toMatchObject({
      tide: 1,
      combatFrames: 3,
      peakConcurrent: 9,
      killsInTide: 5,
      overheatsInTide: 0,
    });
    expect(tl2).toMatchObject({
      tide: 2,
      hpEnd: 0,
      killsInTide: 1,
      overheatsInTide: 1,
      combatFrames: 0,
      peakConcurrent: 0,
    });

    const perfByTide = buildPerfByTide(
      res.combatFrameWorkByTide,
      res.simActiveCombatFrameWorkByTide,
      res.peakConcurrentByTide,
    );
    expect(
      Object.keys(perfByTide),
      '[R62-5] perfByTide must not emit an empty combatFrames:0 shell slice for Tide 2',
    ).toEqual(['1']);
    expect(perfByTide['1']?.combatFrames).toBe(3);
    expect(perfByTide['1']?.frameWorkMs.count).toBe(3);
    expect(perfByTide['1']?.peakConcurrent).toBe(9);
  });

  it('closes same-tide lethal tideTimeline (hpEnd/hpLost/kills/overheatsInTide) while freezing subsequent settlement linger frames and keeping peakConcurrent aligned with combat frames', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 20,
      warmupFrames: 0,
      screenshotsEnabled: false,
    });
    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 35,
        kills: 0,
        turret: makeTurret(1, false),
        horde: makeHorde(8),
      }),
    );
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(2);
      if (step <= 2) {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 35,
            kills: step + 1,
            damageOverlaps: 0,
            turret: makeTurret(1, false),
            horde: makeHorde(12),
          }),
        );
      } else if (step === 3) {
        // Lethal defeat on Tide 1
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 3,
            tide: 1,
            phase: 'defeat',
            hp: 0,
            kills: 4,
            damageOverlaps: 6,
            turret: makeTurret(0, true),
            horde: makeHorde(30),
            meta: makeMeta(false),
          }),
        );
      } else {
        // Settlement linger on Tide 1
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 4,
            tide: 1,
            phase: 'defeat',
            hp: 0,
            kills: 88,
            damageOverlaps: 12,
            turret: makeTurret(2, true),
            horde: makeHorde(50),
            meta: makeMeta(true),
          }),
        );
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);
    pumpToDone(box);

    const res = box.getResult();
    expect(res.measuredFrames).toBe(2);
    expect(res.peakConcurrentByTide).toEqual({ '1': 12 });
    expect(res.damageOverlapsPeak).toBe(0);
    expect(res.observedThrottleChanges).toBe(0);
    expect(res.overheatCount).toBe(1);
    expect(res.tideTimeline).toHaveLength(1);
    expect(res.tideTimeline[0]).toMatchObject({
      tide: 1,
      endTick: 3,
      hpStart: 35,
      hpEnd: 0,
      hpLost: 35,
      killsInTide: 4,
      overheatsInTide: 1,
      peakConcurrent: 12,
      combatFrames: 2,
    });
  });

  it('buildPerfByTide never emits combatFrames:0 shell slices when peakConcurrentByTide has stray keys or combatFrameWorkByTide has empty arrays', () => {
    const withStrayPeak = buildPerfByTide(
      { '1': [1.0, 1.5] },
      { '1': [1.0, 1.5] },
      { '1': 12, '2': 25 },
    );
    expect(Object.keys(withStrayPeak)).toEqual(['1']);
    expect(withStrayPeak['1']?.combatFrames).toBe(2);
    expect(withStrayPeak['1']?.peakConcurrent).toBe(12);

    const withEmptySlice = buildPerfByTide(
      { '1': [1.0], '2': [] },
      { '1': [1.0], '2': [] },
      { '1': 8, '2': 14 },
    );
    expect(Object.keys(withEmptySlice)).toEqual(['1']);
  });

  it('buildPerfByTide skips all-NaN/Infinity slices, counts mixed NaN via frameWorkMs.count, sanitizes non-integer/negative/NaN/prototype-polluted peakConcurrentByTide, supports Object.create(null), and blocks __proto__ pollution', () => {
    // 1. All-NaN / Infinity slice skipped; mixed NaN / Infinity counted by frameWorkMs.count
    const mixed = buildPerfByTide(
      {
        '1': [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
        '2': [1.5, Number.NaN, 3.5, Number.POSITIVE_INFINITY],
      },
      {
        '1': [Number.NaN],
        '2': [Number.NEGATIVE_INFINITY, 3.5],
      },
      { '1': 10, '2': 14 },
    );
    expect(Object.keys(mixed)).toEqual(['2']);
    expect(mixed['2']?.combatFrames).toBe(2);
    expect(mixed['2']?.frameWorkMs.count).toBe(2);
    expect(mixed['2']?.simActiveCombatFrames).toBe(1);
    expect(mixed['2']?.simActiveFrameWorkMs.count).toBe(1);
    expect(mixed['2']?.peakConcurrent).toBe(14);

    // 2. peakConcurrentByTide negative / fractional / NaN / Infinity sanitize to 0
    const badPeaks = buildPerfByTide(
      { '1': [1.0], '2': [1.0], '3': [1.0], '4': [1.0], '5': [1.0] },
      undefined,
      {
        '1': -3,
        '2': 12.5,
        '3': Number.NaN,
        '4': Number.POSITIVE_INFINITY,
        '5': 0,
      },
    );
    expect(badPeaks['1']?.peakConcurrent).toBe(0);
    expect(badPeaks['2']?.peakConcurrent).toBe(0);
    expect(badPeaks['3']?.peakConcurrent).toBe(0);
    expect(badPeaks['4']?.peakConcurrent).toBe(0);
    expect(badPeaks['5']?.peakConcurrent).toBe(0);

    // 3. Object.prototype pollution on peakConcurrentByTide / simActiveCombatFrameWorkByTide is ignored
    Object.defineProperty(Object.prototype, '7', {
      value: 999,
      configurable: true,
      writable: true,
      enumerable: true,
    });
    try {
      const fromPolluted = buildPerfByTide({ '7': [1.2, 2.2] }, {}, {});
      expect(fromPolluted['7']?.combatFrames).toBe(2);
      expect(fromPolluted['7']?.simActiveCombatFrames).toBe(0);
      expect(fromPolluted['7']?.peakConcurrent).toBe(0);
    } finally {
      delete (Object.prototype as Record<string, unknown>)['7'];
    }

    // 4. Null-prototype (Object.create(null)) inputs work cleanly
    const nullCombat = Object.create(null) as Record<string, number[]>;
    nullCombat['3'] = [1.2, 2.4];
    const nullSimActive = Object.create(null) as Record<string, number[]>;
    nullSimActive['3'] = [1.2];
    const nullPeak = Object.create(null) as Record<string, number>;
    nullPeak['3'] = 19;
    const fromNullProto = buildPerfByTide(nullCombat, nullSimActive, nullPeak);
    expect(Object.keys(fromNullProto)).toEqual(['3']);
    expect(fromNullProto['3']?.combatFrames).toBe(2);
    expect(fromNullProto['3']?.simActiveCombatFrames).toBe(1);
    expect(fromNullProto['3']?.peakConcurrent).toBe(19);

    // 5. Own '__proto__' key does not mutate Object.getPrototypeOf(perfByTide)
    const protoKeyCombat = Object.defineProperty({}, '__proto__', {
      value: [1.5, 2.5],
      enumerable: true,
      configurable: true,
      writable: true,
    }) as Record<string, readonly number[]>;
    const withProtoKey = buildPerfByTide(protoKeyCombat, undefined, undefined);
    expect(Object.getPrototypeOf(withProtoKey)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(withProtoKey, '__proto__')).toBe(true);
  });
});

type PauseWindowKind =
  | 'warmup-complete'
  | 'steady-baseline'
  | 'end-phase-enter'
  | 'screenshot'
  | 'done'
  | null;

function makeValidSyntheticPngBase64(totalBytes = 12_000): string {
  const buf = new Uint8Array(totalBytes);
  // 8-byte PNG signature + 4-byte IHDR chunk length (13) + 4-byte 'IHDR' chunk type
  const header = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ];
  for (let i = 0; i < header.length; i += 1) {
    buf[i] = header[i]!;
  }
  let binary = '';
  for (let i = 0; i < buf.length; i += 1) {
    binary += String.fromCharCode(buf[i]!);
  }
  return btoa(binary);
}

const DEFAULT_MOCK_SCREENSHOT_PNG_BASE64 = makeValidSyntheticPngBase64();

interface RecordedCdpHeapCall {
  readonly method: string;
  readonly pausedWindow: PauseWindowKind;
  readonly frame: number;
}

interface ManagedMockScenarioOptions {
  readonly omitPerformanceMemory?: boolean;
  readonly failWarmupGc?: boolean;
  readonly failSteadyBaselineGc?: boolean;
  readonly failEndGc?: boolean;
  readonly hangWarmupGcUntilClose?: boolean;
  readonly screenshotPngBase64?: string;
  readonly initialHeapUsedMb: number;
  readonly initialHeapTotalMb?: number;
  readonly onCollectGarbage: (windowKind: PauseWindowKind) => number;
  readonly onCollectGarbagePause?: (windowKind: PauseWindowKind, box: VmHarnessSandbox) => void;
  readonly onCaptureScreenshotPause?: (box: VmHarnessSandbox) => void;
  readonly transformBridgePayload?: (parsed: Record<string, unknown>) => Record<string, unknown>;
  readonly maxPumpGuards?: number;
  readonly setupGame: (ctx: {
    readonly box: VmHarnessSandbox;
    readonly setCurrentFrame: (frame: number) => void;
    readonly setHeapUsedMb: (mb: number) => void;
    readonly setHeapTotalMb: (mb: number) => void;
  }) => void;
}

interface ManagedMockCdpHarness {
  readonly CdpClientClass: new () => {
    on(event: string, listener: CdpEventListener): void;
    off(event: string, listener: CdpEventListener): void;
    onClose(listener: CdpCloseListener): () => void;
    connect(): Promise<void>;
    close(): void;
    send<TResult = Record<string, unknown>>(
      method: string,
      params?: Record<string, unknown>,
    ): Promise<TResult>;
    evaluate<TResult = unknown>(expression: string): Promise<TResult>;
    captureScreenshot(outPath: string): Promise<{ readonly bytes: number }>;
  };
  readonly recordedHeapCalls: RecordedCdpHeapCall[];
  readonly progressFramesSeen: number[];
  readonly notificationsSeen: Array<Record<string, unknown>>;
  readonly getActivePauseWindow: () => PauseWindowKind;
  readonly isClientClosed: () => boolean;
  readonly waitForPauseWindow: (
    target: Exclude<PauseWindowKind, null>,
    timeoutMs?: number,
  ) => Promise<void>;
  readonly waitForMethodCall: (method: string, timeoutMs?: number) => Promise<void>;
  readonly closeActiveClient: () => void;
  readonly waitForSimExit: () => Promise<void>;
}

function createManagedMockCdpHarness(
  scenario: ManagedMockScenarioOptions,
): ManagedMockCdpHarness {
  const recordedHeapCalls: RecordedCdpHeapCall[] = [];
  const recordedMethods = new Set<string>();
  const progressFramesSeen: number[] = [];
  const notificationsSeen: Array<Record<string, unknown>> = [];
  let activePauseWindow: PauseWindowKind = null;
  let suspendedPauseWindow: PauseWindowKind = null;
  let currentFrame = 0;
  let heapUsedMb = scenario.initialHeapUsedMb;
  let heapTotalMb = scenario.initialHeapTotalMb ?? 96;
  let resumeWaiter: (() => void) | null = null;
  let pendingGcReject: ((err: Error) => void) | null = null;
  let activeSimTask: Promise<void> | null = null;
  let activeClient: ManagedMockCdpClient | null = null;
  let clientClosed = false;
  const pauseWindowWaiters = new Set<{
    readonly target: Exclude<PauseWindowKind, null>;
    readonly resolve: () => void;
    readonly reject: (err: Error) => void;
  }>();
  const methodCallWaiters = new Set<{
    readonly method: string;
    readonly resolve: () => void;
    readonly reject: (err: Error) => void;
  }>();

  const notifyPauseWindowWaiters = (entered: Exclude<PauseWindowKind, null>): void => {
    for (const waiter of Array.from(pauseWindowWaiters)) {
      if (waiter.target === entered) {
        pauseWindowWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  };

  const notifyMethodCallWaiters = (method: string): void => {
    recordedMethods.add(method);
    for (const waiter of Array.from(methodCallWaiters)) {
      if (waiter.method === method) {
        methodCallWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  };

  const rejectAllTestWaiters = (reason: Error): void => {
    for (const waiter of Array.from(pauseWindowWaiters)) {
      pauseWindowWaiters.delete(waiter);
      waiter.reject(reason);
    }
    for (const waiter of Array.from(methodCallWaiters)) {
      methodCallWaiters.delete(waiter);
      waiter.reject(reason);
    }
  };

  class ManagedMockCdpClient {
    private readonly listeners = new Map<string, Set<CdpEventListener>>();
    private readonly closeListeners = new Set<CdpCloseListener>();
    private harnessScript = '';
    private sandbox: VmHarnessSandbox | null = null;
    private closed = false;

    public constructor() {
      activeClient = this;
    }

    public on(event: string, listener: CdpEventListener): void {
      if (this.closed) {
        return;
      }
      let set = this.listeners.get(event);
      if (!set) {
        set = new Set();
        this.listeners.set(event, set);
      }
      set.add(listener);
    }

    public off(event: string, listener: CdpEventListener): void {
      this.listeners.get(event)?.delete(listener);
    }

    public onClose(listener: CdpCloseListener): () => void {
      if (this.closed) {
        return () => undefined;
      }
      this.closeListeners.add(listener);
      return () => {
        this.closeListeners.delete(listener);
      };
    }

    public async connect(): Promise<void> {
      // mock transport ready
    }

    public close(): void {
      // [R64-4 / R65-5] Mark closed and wake any suspended pause-window waiter immediately so the
      // simulated frame-pump coroutine exits cleanly without leaking promises or VM sandboxes.
      this.closed = true;
      clientClosed = true;
      suspendedPauseWindow = null;
      this.listeners.clear();
      this.closeListeners.clear();
      const release = resumeWaiter;
      resumeWaiter = null;
      release?.();
      const rejectGc = pendingGcReject;
      pendingGcReject = null;
      rejectGc?.(new Error('Mock CDP client closed'));
      rejectAllTestWaiters(new Error('Mock CDP client closed before waiter resolved'));
    }

    private emit(event: string, params: Record<string, unknown>): void {
      if (this.closed) {
        return;
      }
      const set = this.listeners.get(event);
      if (!set) {
        return;
      }
      for (const fn of set) {
        fn(params);
      }
    }

    public async send<TResult = Record<string, unknown>>(
      method: string,
      params?: Record<string, unknown>,
    ): Promise<TResult> {
      if (this.closed) {
        throw new Error('Mock CDP client closed');
      }
      if (method === 'Browser.getVersion') {
        notifyMethodCallWaiters(method);
        return { product: 'HeadlessChrome/Mock' } as TResult;
      }
      if (method === 'Page.addScriptToEvaluateOnNewDocument') {
        this.harnessScript = typeof params?.['source'] === 'string' ? params['source'] : '';
        notifyMethodCallWaiters(method);
        return {} as TResult;
      }
      if (method === 'HeapProfiler.collectGarbage') {
        recordedHeapCalls.push({
          method,
          pausedWindow: activePauseWindow,
          frame: currentFrame,
        });
        if (scenario.hangWarmupGcUntilClose === true && activePauseWindow === 'warmup-complete') {
          await new Promise<void>((_, reject) => {
            if (this.closed) {
              reject(new Error('Mock CDP client closed'));
              return;
            }
            pendingGcReject = reject;
            notifyMethodCallWaiters(method);
          });
        } else {
          notifyMethodCallWaiters(method);
        }
        if (this.sandbox !== null && scenario.onCollectGarbagePause !== undefined) {
          scenario.onCollectGarbagePause(activePauseWindow, this.sandbox);
        }
        if (scenario.failWarmupGc === true && activePauseWindow === 'warmup-complete') {
          throw new Error('HeapProfiler.collectGarbage unavailable');
        }
        if (scenario.failSteadyBaselineGc === true && activePauseWindow === 'steady-baseline') {
          throw new Error('HeapProfiler.collectGarbage steady-baseline unavailable');
        }
        if (
          scenario.failEndGc === true &&
          activePauseWindow !== 'warmup-complete' &&
          activePauseWindow !== 'steady-baseline'
        ) {
          throw new Error('HeapProfiler.collectGarbage end-phase unavailable');
        }
        heapUsedMb = scenario.onCollectGarbage(activePauseWindow);
        return {} as TResult;
      }
      if (method === 'Performance.getMetrics') {
        recordedHeapCalls.push({
          method,
          pausedWindow: activePauseWindow,
          frame: currentFrame,
        });
        notifyMethodCallWaiters(method);
        return {
          metrics: [
            { name: 'JSHeapUsedSize', value: heapUsedMb * 1024 * 1024 },
            { name: 'JSHeapTotalSize', value: heapTotalMb * 1024 * 1024 },
          ],
        } as TResult;
      }
      if (method === 'Page.captureScreenshot') {
        notifyMethodCallWaiters(method);
        if (this.sandbox !== null && scenario.onCaptureScreenshotPause !== undefined) {
          scenario.onCaptureScreenshotPause(this.sandbox);
        }
        return {
          data: scenario.screenshotPngBase64 ?? DEFAULT_MOCK_SCREENSHOT_PNG_BASE64,
        } as TResult;
      }
      if (method === 'Page.navigate') {
        notifyMethodCallWaiters(method);
        if (!this.closed) {
          activeSimTask = this.runSimulatedGame();
        }
        return {} as TResult;
      }
      notifyMethodCallWaiters(method);
      return {} as TResult;
    }

    public async captureScreenshot(outPath: string): Promise<{ readonly bytes: number }> {
      const res = await this.send<{ readonly data?: string }>('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });
      if (typeof res.data !== 'string' || res.data.length === 0) {
        throw new Error(`Page.captureScreenshot returned empty image data for ${outPath}`);
      }
      const buf = Buffer.from(res.data, 'base64');
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, buf);
      return { bytes: buf.byteLength };
    }

    public async evaluate<TResult = unknown>(expression: string): Promise<TResult> {
      if (this.closed) {
        throw new Error('Mock CDP client closed');
      }
      if (expression === 'window.__playtestResume()') {
        activePauseWindow = null;
        suspendedPauseWindow = null;
        this.sandbox?.resumeFromPause();
        const release = resumeWaiter;
        resumeWaiter = null;
        release?.();
        return undefined as TResult;
      }
      if (expression === 'window.__playtestGetResult()') {
        return this.sandbox?.getResult() as TResult;
      }
      return undefined as TResult;
    }

    private async runSimulatedGame(): Promise<void> {
      if (this.closed) {
        return;
      }
      const box = createVmHarnessSandboxFromScript(
        this.harnessScript,
        (rawPayload, parsed) => {
          if (this.closed) {
            return;
          }
          const effectiveParsed = scenario.transformBridgePayload
            ? scenario.transformBridgePayload(parsed)
            : parsed;
          const effectiveRaw = scenario.transformBridgePayload
            ? JSON.stringify(effectiveParsed)
            : rawPayload;
          notificationsSeen.push(effectiveParsed);
          const msgType = effectiveParsed['type'];
          if (msgType === 'warmup-complete') {
            activePauseWindow = 'warmup-complete';
          } else if (msgType === 'steady-baseline') {
            activePauseWindow = 'steady-baseline';
          } else if (msgType === 'end-phase-enter') {
            activePauseWindow = 'end-phase-enter';
          } else if (msgType === 'screenshot') {
            activePauseWindow = 'screenshot';
          } else if (msgType === 'done') {
            activePauseWindow = 'done';
            notifyPauseWindowWaiters('done');
          } else if (msgType === 'progress') {
            progressFramesSeen.push(Number(effectiveParsed['frame']));
          }
          this.emit('Runtime.bindingCalled', {
            name: '__playtestNotify',
            payload: effectiveRaw,
          });
        },
        scenario.omitPerformanceMemory === true ? { omitPerformanceMemory: true } : undefined,
      );
      this.sandbox = box;

      scenario.setupGame({
        box,
        setCurrentFrame: (frame: number) => {
          currentFrame = frame;
        },
        setHeapUsedMb: (mb: number) => {
          heapUsedMb = mb;
        },
        setHeapTotalMb: (mb: number) => {
          heapTotalMb = mb;
        },
      });

      const maxGuards = scenario.maxPumpGuards ?? 1500;
      for (let guard = 0; guard < maxGuards; guard += 1) {
        if (this.closed || activePauseWindow === 'done') {
          return;
        }
        if (
          activePauseWindow === 'warmup-complete' ||
          activePauseWindow === 'steady-baseline' ||
          activePauseWindow === 'end-phase-enter' ||
          activePauseWindow === 'screenshot'
        ) {
          const enteredWindow = activePauseWindow;
          await new Promise<void>((resolve) => {
            if (this.closed) {
              resolve();
              return;
            }
            resumeWaiter = resolve;
            suspendedPauseWindow = enteredWindow;
            notifyPauseWindowWaiters(enteredWindow);
          });
          suspendedPauseWindow = null;
          if (this.closed) {
            return;
          }
          continue;
        }
        const prevProgressCount = progressFramesSeen.length;
        if (!box.pumpOneNativeRaf()) {
          break;
        }
        if (this.closed) {
          return;
        }
        if (progressFramesSeen.length > prevProgressCount) {
          // Yield event loop while rAF is LIVE (not paused) so any unpaused async CDP call fires now!
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          if (this.closed) {
            return;
          }
        }
      }
    }
  }

  return {
    CdpClientClass: ManagedMockCdpClient,
    recordedHeapCalls,
    progressFramesSeen,
    notificationsSeen,
    getActivePauseWindow: () => activePauseWindow,
    isClientClosed: () => clientClosed,
    waitForPauseWindow: (target, timeoutMs = 5_000) => {
      if (suspendedPauseWindow === target || (target === 'done' && activePauseWindow === 'done')) {
        return Promise.resolve();
      }
      if (clientClosed) {
        return Promise.reject(new Error(`Mock CDP client already closed before pause window ${target}`));
      }
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          pauseWindowWaiters.delete(waiter);
          reject(new Error(`Timed out waiting ${timeoutMs}ms for pause window ${target}`));
        }, timeoutMs);
        const waiter = {
          target,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
          reject: (err: Error) => {
            clearTimeout(timer);
            reject(err);
          },
        };
        pauseWindowWaiters.add(waiter);
      });
    },
    waitForMethodCall: (method, timeoutMs = 5_000) => {
      if (recordedMethods.has(method)) {
        return Promise.resolve();
      }
      if (clientClosed) {
        return Promise.reject(new Error(`Mock CDP client already closed before method ${method}`));
      }
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          methodCallWaiters.delete(waiter);
          reject(new Error(`Timed out waiting ${timeoutMs}ms for CDP method ${method}`));
        }, timeoutMs);
        const waiter = {
          method,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
          reject: (err: Error) => {
            clearTimeout(timer);
            reject(err);
          },
        };
        methodCallWaiters.add(waiter);
      });
    },
    closeActiveClient: () => {
      activeClient?.close();
      rejectAllTestWaiters(new Error('Mock CDP harness closed'));
    },
    waitForSimExit: async () => {
      await activeSimTask;
    },
  };
}

const MOCK_RUNNER_GIT_COMMIT = '01234567';
const MOCK_RUNNER_GAME_LS_TREE_STDOUT = [
  '040000 tree aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\tsrc',
  '100644 blob bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\tindex.html',
  '100644 blob cccccccccccccccccccccccccccccccccccccccc\tpackage.json',
  '100644 blob dddddddddddddddddddddddddddddddddddddddd\tpackage-lock.json',
  '100644 blob eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee\tvite.config.ts',
  '100644 blob ffffffffffffffffffffffffffffffffffffffff\ttsconfig.json',
  '040000 tree 1111111111111111111111111111111111111111\ttools/release',
].join('\n');
const MOCK_RUNNER_QA_LS_TREE_STDOUT =
  '100644 blob 2222222222222222222222222222222222222222\ttools/playtest/runner.ts\n';

function mockRunnerDependencies(CdpClientClass: ManagedMockCdpHarness['CdpClientClass']): {
  readonly triggerChromeExit: (code: number | null, signal: string | null) => void;
  readonly gitSpawnCalls: readonly (readonly string[])[];
} {
  const chromeExitListeners = new Set<(code: number | null, signal: string | null) => void>();
  const gitSpawnCalls: string[][] = [];
  let chromeAlive = true;

  // [R97-3] Stub node:child_process spawnSync so runPlaytest -> readGitMetadata() never spawns real
  // git subprocesses and remains deterministic even when executed inside a non-git temp directory.
  vi.doMock('node:child_process', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:child_process')>();
    const stubbedSpawnSync: typeof actual.spawnSync = (command, args = []) => {
      if (command !== 'git') {
        throw new Error(`Unexpected spawnSync command in mocked runPlaytest test: ${command}`);
      }
      gitSpawnCalls.push([...args]);
      if (args[0] === 'rev-parse') {
        return { status: 0, stdout: `${MOCK_RUNNER_GIT_COMMIT}\n`, stderr: '' };
      }
      if (args.includes('ls-tree') && args.includes('-r')) {
        return { status: 0, stdout: MOCK_RUNNER_QA_LS_TREE_STDOUT, stderr: '' };
      }
      if (args.includes('ls-tree')) {
        return { status: 0, stdout: MOCK_RUNNER_GAME_LS_TREE_STDOUT, stderr: '' };
      }
      if (args.includes('status')) {
        return { status: 0, stdout: '', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: `unexpected git args: ${args.join(' ')}` };
    };
    return {
      ...actual,
      spawnSync: stubbedSpawnSync,
    };
  });

  vi.doMock('../../tools/playtest/process-manager.ts', () => ({
    DEFAULT_PLAYTEST_PORT: 4173,
    DEFAULT_TMP_ROOT: tmpdir(),
    resolveChromePath: () => 'mock-chrome',
    ensureViteServer: async () => ({
      baseUrl: 'http://127.0.0.1:4173',
      port: 4173,
      phaserMode: 'slim',
      reused: true,
      reusePath: 'reused-existing',
      stop: async () => undefined,
    }),
    launchHeadlessChrome: async () => {
      chromeAlive = true;
      return {
        debugPort: 9222,
        chromeFlags: ['--headless=new'],
        isAlive: () => chromeAlive,
        onExit: (listener: (code: number | null, signal: string | null) => void) => {
          chromeExitListeners.add(listener);
          return () => {
            chromeExitListeners.delete(listener);
          };
        },
        stop: async () => {
          chromeAlive = false;
        },
      };
    },
  }));

  vi.doMock('../../tools/playtest/cdp.ts', () => ({
    CdpClient: CdpClientClass,
    waitForPageTarget: async () => ({
      id: 'mock-page',
      type: 'page',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/mock',
    }),
  }));

  return {
    triggerChromeExit: (code, signal) => {
      chromeAlive = false;
      for (const listener of Array.from(chromeExitListeners)) {
        listener(code, signal);
      }
    },
    gitSpawnCalls,
  };
}

describe('[R62-6] Zero unpaused Performance.getMetrics CDP injection during live progress events', () => {
  it(
    'emits 0 unpaused Performance.getMetrics calls during live progress notifications while preserving paused warmup-complete and end-phase-enter CDP heap snapshots',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        initialHeapUsedMb: 10,
        initialHeapTotalMb: 64,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 12.5 : 21.25),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb, setHeapTotalMb }) => {
          let step = 0;
          const warmupFrames = 2;
          const measuredCombatFrames = 1260;
          const lethalStep = warmupFrames + measuredCombatFrames + 1;

          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(10),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            box.setUsedHeapBytes((30 + Math.min(20, Math.floor(step / 60))) * 1024 * 1024);
            if (step < lethalStep) {
              setHeapUsedMb(step <= warmupFrames ? 28.5 : 44.5);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: Math.floor(step / 10),
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                }),
              );
            } else {
              setHeapUsedMb(48.75);
              setHeapTotalMb(96);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: lethalStep,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  kills: 126,
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                  meta: makeMeta(step >= lethalStep + 1),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 2,
          maxFrames: 2000,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        // Verify progress events genuinely fired at measuredFrames 600 and 1200 (frames 602, 1202)
        expect(mock.progressFramesSeen).toEqual([602, 1202]);

        // [R62-6] CRITICAL: 0 unpaused Performance.getMetrics calls during live combat / progress events!
        const unpausedMetricsCalls = mock.recordedHeapCalls.filter(
          (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
        );
        expect(
          unpausedMetricsCalls,
          '[R62-6] live progress events must NOT send unpaused Performance.getMetrics to the renderer',
        ).toEqual([]);

        // [R62-6 / R64-6] Warmup-complete paused window runs GC first and records post-GC start baseline
        const warmupCalls = mock.recordedHeapCalls.filter(
          (c) => c.pausedWindow === 'warmup-complete',
        );
        expect(warmupCalls.map((c) => c.method)).toEqual([
          'HeapProfiler.collectGarbage',
          'Performance.getMetrics',
        ]);
        expect(report.performance.cdpPostGcStartMb).toBe(12.5);
        expect(report.performance.cdpPostGcStartFrame).toBe(2);

        // End-phase-enter paused window sampling (pre-GC + GC + post-GC) MUST remain intact
        const endPhaseCalls = mock.recordedHeapCalls.filter(
          (c) => c.pausedWindow === 'end-phase-enter',
        );
        expect(endPhaseCalls.map((c) => c.method)).toEqual([
          'Performance.getMetrics',
          'HeapProfiler.collectGarbage',
          'Performance.getMetrics',
        ]);
        expect(report.performance.cdpJsHeapUsedMb).toBe(48.75);
        expect(report.performance.cdpJsHeapTotalMb).toBe(96);
        expect(report.performance.cdpPostGcEndMb).toBe(21.25);
        expect(report.performance.cdpPostGcEndFrame).toBe(1262);
        expect(report.performance.cdpRetainedDeltaMb).toBe(8.75);
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 2, tide: 1, usedMb: 12.5 },
          { frame: 1262, tide: 1, usedMb: 21.25 },
        ]);
        expect(report.performance.cdpHeapSummary.startMb).toBe(12.5);
        expect(report.performance.cdpHeapSummary.endMb).toBe(21.25);

        // Synchronous performance.memory timeline remains intact for mid-run heap tracking
        expect(report.performance.heapSummarySource).toBe('performance_memory');
        expect(report.performance.heapTimeline.length).toBeGreaterThanOrEqual(20);
        expect(report.performance.heapSummary.startMb).not.toBeNull();
        expect(report.performance.heapSummary.endMb).not.toBeNull();
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'emits 0 unpaused Performance.getMetrics calls during >=600-frame stress runs while preserving paused warmup-complete and post-done pre-getResult CDP heap capture',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        initialHeapUsedMb: 10,
        initialHeapTotalMb: 80,
        maxPumpGuards: 800,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 11.0 : 19.5),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              stressTargetCount: 200,
              turret: makeTurret(1, false, 'autocannon'),
              horde: makeHorde(200),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(2);
            setHeapUsedMb(step <= 2 ? 32.5 : 55.25);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                kills: step,
                stressTargetCount: 200,
                turret: makeTurret(1, false, 'autocannon'),
                horde: makeHorde(200),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'stress',
          turret: 'ashrain',
          policy: 'tactical',
          warmupFrames: 2,
          maxFrames: 650,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(mock.progressFramesSeen).toEqual([602]);
        expect(
          mock.recordedHeapCalls.filter(
            (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
          ),
          '[R62-6] stress progress event must NOT send unpaused Performance.getMetrics',
        ).toEqual([]);
        expect(
          mock.recordedHeapCalls
            .filter((c) => c.pausedWindow === 'warmup-complete')
            .map((c) => c.method),
        ).toEqual(['HeapProfiler.collectGarbage', 'Performance.getMetrics']);
        expect(report.performance.cdpPostGcStartMb).toBe(11.0);
        expect(report.performance.cdpJsHeapUsedMb).toBe(55.25);
        expect(report.performance.cdpPostGcEndMb).toBe(19.5);
        expect(report.performance.cdpRetainedDeltaMb).toBe(8.5);
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 2, tide: 1, usedMb: 11.0 },
          { frame: 652, tide: 1, usedMb: 19.5 },
        ]);
        expect(report.performance.cdpHeapSummary.startMb).toBe(11.0);
        expect(report.performance.cdpHeapSummary.endMb).toBe(19.5);
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'falls back cleanly to a 2-endpoint cdp_timeline with distinct startMb < endMb, 0 unpaused Performance.getMetrics, and valid report provenance when window.performance.memory is undefined (including warmupFrames=0)',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 24.5,
        initialHeapTotalMb: 64,
        maxPumpGuards: 800,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 14.0 : 22.75),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb, setHeapTotalMb }) => {
          let step = 0;
          const measuredCombatFrames = 650;
          const lethalStep = measuredCombatFrames + 1;

          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(10),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step < lethalStep) {
              setHeapUsedMb(41.0);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: Math.floor(step / 10),
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                }),
              );
            } else {
              setHeapUsedMb(52.25);
              setHeapTotalMb(96);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: lethalStep,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  kills: 65,
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                  meta: makeMeta(step >= lethalStep + 1),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 1000,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(mock.progressFramesSeen).toEqual([600]);
        expect(
          mock.recordedHeapCalls.filter(
            (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
          ),
          '[R62-6] fallback run must emit 0 unpaused Performance.getMetrics calls',
        ).toEqual([]);

        const warmupCalls = mock.recordedHeapCalls.filter(
          (c) => c.pausedWindow === 'warmup-complete',
        );
        expect(warmupCalls.map((c) => c.method)).toEqual([
          'HeapProfiler.collectGarbage',
          'Performance.getMetrics',
        ]);
        expect(warmupCalls.every((c) => c.frame === 0)).toBe(true);

        // performance.memory was undefined -> clean fallback to 2-endpoint homogeneous post-GC cdp_timeline
        expect(report.performance.heapTimeline).toEqual([]);
        expect(report.performance.heapPeakMb).toBeNull();
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.cdpHeapTimeline.length).toBeGreaterThanOrEqual(2);
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 0, tide: 1, usedMb: 14.0 },
          { frame: 650, tide: 1, usedMb: 22.75 },
        ]);
        expect(report.performance.cdpHeapSummary.startMb).toBe(14.0);
        expect(report.performance.cdpHeapSummary.endMb).toBe(22.75);
        expect(report.performance.cdpHeapSummary.startMb!).toBeLessThan(
          report.performance.cdpHeapSummary.endMb!,
        );
        expect(report.performance.heapSummary.startMb).toBe(14.0);
        expect(report.performance.heapSummary.endMb).toBe(22.75);
        expect(report.performance.cdpPostGcStartMb).toBe(14.0);
        expect(report.performance.cdpPostGcStartFrame).toBe(0);
        expect(report.performance.cdpPostGcEndMb).toBe(22.75);
        expect(report.performance.cdpPostGcEndFrame).toBe(650);
        expect(report.performance.cdpRetainedDeltaMb).toBe(8.75);

        // Final report MUST pass both core single-run provenance and CLI run-report validation
        expect(
          validateCoreSingleRunProvenance(report, 'r62-6-memory-fallback', { allowDirty: true }),
        ).toEqual([]);
        expect(
          validateRunReport('r62-6-memory-fallback', report, { allowDirty: true }),
        ).toEqual({ ok: true, errors: [] });
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );
});

describe('[R64-6 / R65-1] cdpHeapTimeline start & end baselines use homogeneous post-GC steady-state heap (no pre-GC distortion)', () => {
  it(
    'records homogeneous post-GC warmup start (20 MB) and post-GC end (24 MB, not pre-GC 45 MB) in cdpHeapTimeline so cdp_timeline fallback reports startMb=20, endMb=24, peakMb=24, delta=4 === cdpRetainedDeltaMb while preserving pre-GC cdpJsHeapUsedMb=45',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 65,
        initialHeapTotalMb: 128,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 24),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          const warmupFrames = 2;
          const measuredCombatFrames = 650;
          const lethalStep = warmupFrames + measuredCombatFrames + 1;

          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(10),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= warmupFrames) {
              // Cold-boot / Phaser initialization pre-GC garbage sits at 65 MB before warmup GC
              setHeapUsedMb(65);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: 0,
                  turret: makeTurret(1, false),
                  horde: makeHorde(10),
                }),
              );
            } else if (step < lethalStep) {
              setHeapUsedMb(38);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: Math.floor((step - warmupFrames) / 10),
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                }),
              );
            } else {
              // End-of-run working-set pre-GC heap is 45 MB (+25 MB net over 20 MB post-GC start)
              setHeapUsedMb(45);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: lethalStep,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  kills: 65,
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                  meta: makeMeta(step >= lethalStep + 1),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 2,
          maxFrames: 1000,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(mock.progressFramesSeen).toEqual([602]);
        expect(
          mock.recordedHeapCalls.filter(
            (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
          ),
          '[R62-6/R64-6] must emit 0 unpaused Performance.getMetrics calls',
        ).toEqual([]);

        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(
          report.performance.heapSummary,
          '[R64-6 / R65-1] cdp_timeline fallback must use homogeneous post-GC warmup start (20 MB) -> post-GC end (24 MB), not pre-GC 65 MB / 45 MB',
        ).toEqual({
          startMb: 20,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        expect(report.performance.cdpHeapSummary).toEqual({
          startMb: 20,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        expect(
          report.performance.heapSummary.endMb! - report.performance.heapSummary.startMb!,
          '[R64-6 / R65-1] cdp_timeline delta (+4 MB) must exactly match cdpRetainedDeltaMb (+4 MB), never inflated by pre-GC working-set garbage',
        ).toBe(4);
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 2, tide: 1, usedMb: 20 },
          { frame: 652, tide: 1, usedMb: 24 },
        ]);

        const warmupCalls = mock.recordedHeapCalls.filter(
          (c) => c.pausedWindow === 'warmup-complete',
        );
        expect(warmupCalls.map((c) => c.method)).toEqual([
          'HeapProfiler.collectGarbage',
          'Performance.getMetrics',
        ]);

        const endPhaseCalls = mock.recordedHeapCalls.filter(
          (c) => c.pausedWindow === 'end-phase-enter',
        );
        expect(endPhaseCalls.map((c) => c.method)).toEqual([
          'Performance.getMetrics',
          'HeapProfiler.collectGarbage',
          'Performance.getMetrics',
        ]);
        expect(report.performance.cdpJsHeapUsedMb).toBe(45);
        expect(report.performance.cdpPostGcStartMb).toBe(20);
        expect(report.performance.cdpPostGcStartFrame).toBe(2);
        expect(report.performance.cdpPostGcEndMb).toBe(24);
        expect(report.performance.cdpPostGcEndFrame).toBe(652);
        expect(report.performance.cdpRetainedDeltaMb).toBe(4);

        expect(
          validateCoreSingleRunProvenance(report, 'r64-6-cdp-timeline', { allowDirty: true }),
        ).toEqual([]);
        expect(
          validateRunReport('r64-6-cdp-timeline', report, { allowDirty: true }),
        ).toEqual({ ok: true, errors: [] });
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'skips pushing a dirty pre-GC start baseline into cdpHeapTimeline when warmup HeapProfiler.collectGarbage fails (retaining only homogeneous post-GC end)',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        failWarmupGc: true,
        initialHeapUsedMb: 31.5,
        onCollectGarbage: () => 24,
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 2) {
              setHeapUsedMb(31.5);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                }),
              );
            } else if (step <= 12) {
              setHeapUsedMb(40);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: step - 2,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                }),
              );
            } else {
              setHeapUsedMb(45);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 13,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  kills: 10,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                  meta: makeMeta(step >= 14),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 2,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(
          mock.recordedHeapCalls.filter(
            (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
          ),
        ).toEqual([]);
        const warmupCalls = mock.recordedHeapCalls.filter(
          (c) => c.pausedWindow === 'warmup-complete',
        );
        expect(warmupCalls.map((c) => c.method)).toEqual([
          'HeapProfiler.collectGarbage',
        ]);
        expect(report.performance.cdpPostGcStartMb).toBeNull();
        expect(report.performance.cdpPostGcStartFrame).toBeNull();
        expect(report.performance.cdpPostGcEndMb).toBe(24);
        expect(report.performance.cdpJsHeapUsedMb).toBe(45);
        expect(report.performance.cdpRetainedDeltaMb).toBeNull();
        expect(
          report.performance.cdpHeapTimeline,
          '[R65-1] warmup GC failure must NOT silently downgrade cdpHeapTimeline[0] to pre-GC 31.5 MB',
        ).toEqual([
          { frame: 12, tide: 1, usedMb: 24 },
        ]);
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.heapSummary).toEqual({
          startMb: 24,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        expect(
          validateCoreSingleRunProvenance(report, 'r64-6-gc-fallback', { allowDirty: true }),
        ).toEqual([]);
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );
});

describe('[R64-7] Boundary-frame sampling parity (frame-1 defeat heap retention & zero-measured-frame isolation)', () => {
  it(
    'preserves end-phase heap snapshot in cdpHeapTimeline on warmupFrames=0 frame-1 defeat, warmupFrames>0 first-post-warmup-frame defeat, and same-frame captureEndPhaseHeapSnapshot calls',
    async () => {
      // (a) warmupFrames=0, frame 1 immediately enters defeat (measuredFrames=0, renderedFrames>=2)
      vi.resetModules();
      const mockZeroWarmup = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 60,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 24),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(6),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            setHeapUsedMb(45);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 1,
                tide: 1,
                phase: 'defeat',
                hp: 0,
                kills: 0,
                turret: makeTurret(1, false),
                horde: makeHorde(6),
                meta: makeMeta(step >= 2),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockZeroWarmup.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.gameplay.measuredFrames).toBe(0);
        expect(report.gameplay.renderedFrames).toBeGreaterThanOrEqual(2);
        expect(
          report.performance.cdpHeapTimeline,
          '[R64-7(1) / R65-1] warmupFrames=0 frame-1 defeat must retain the end-phase post-GC 24 MB heap sample',
        ).toEqual([
          { frame: 0, tide: 1, usedMb: 20 },
          { frame: 1, tide: 1, usedMb: 24 },
        ]);
        expect(report.performance.cdpJsHeapUsedMb).toBe(45);
        expect(report.performance.cdpPostGcStartFrame).toBe(0);
        expect(report.performance.cdpPostGcEndFrame).toBe(1);
        expect(report.performance.cdpPostGcEndFrame!).toBeLessThanOrEqual(
          report.gameplay.renderedFrames,
        );
        expect(report.performance.cdpHeapSummary).toEqual({
          startMb: 20,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.heapSummary).toEqual({
          startMb: 20,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        expect(report.performance.cdpRetainedDeltaMb).toBe(4);
      } finally {
        mockZeroWarmup.closeActiveClient();
        await mockZeroWarmup.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }

      // (b) warmupFrames=2, warmup completes at frame 2, then frame 3 (first post-warmup frame) immediately enters defeat
      const mockPostWarmup = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 55,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 24),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(6),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 2) {
              setHeapUsedMb(55);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  turret: makeTurret(1, false),
                  horde: makeHorde(6),
                }),
              );
            } else {
              setHeapUsedMb(45);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 3,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  turret: makeTurret(1, false),
                  horde: makeHorde(6),
                  meta: makeMeta(step >= 4),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockPostWarmup.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 2,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.gameplay.measuredFrames).toBe(0);
        expect(
          report.performance.cdpHeapTimeline,
          '[R64-7(1) / R65-1] first post-warmup frame defeat must retain both warmup start and end-phase post-GC heap samples',
        ).toEqual([
          { frame: 2, tide: 1, usedMb: 20 },
          { frame: 3, tide: 1, usedMb: 24 },
        ]);
        expect(report.performance.cdpJsHeapUsedMb).toBe(45);
        expect(report.performance.cdpPostGcStartFrame).toBe(2);
        expect(report.performance.cdpPostGcEndFrame).toBe(3);
        expect(report.performance.cdpRetainedDeltaMb).toBe(4);
      } finally {
        mockPostWarmup.closeActiveClient();
        await mockPostWarmup.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }

      // (c) Direct captureEndPhaseHeapSnapshot defense-in-depth & strict explicit warmupStartFrame semantics:
      // 1a. Explicit warmupStartFrame=0 with sole frame=0 warmup baseline retains end sample, 2nd call idempotent
      const sameFrameTimeline: CdpHeapTimelineSample[] = [{ frame: 0, tide: 1, usedMb: 20 }];
      const snap = await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 0,
        endTide: 1,
        cdpHeapTimeline: sameFrameTimeline,
        readHeapUsedMb: async () => 45,
        collectPostGcMb: async () => 24,
        warmupStartFrame: 0,
      });
      expect(snap).toEqual({
        preGcUsedMb: 45,
        preGcTotalMb: null,
        postGcEndMb: 24,
        postGcEndFrame: 0,
      });
      expect(
        sameFrameTimeline,
        '[R64-7(1)] captureEndPhaseHeapSnapshot must retain endFrame=0 sample when warmupStartFrame=0 matches sole baseline',
      ).toEqual([
        { frame: 0, tide: 1, usedMb: 20 },
        { frame: 0, tide: 1, usedMb: 45 },
      ]);
      expect(computeHeapSummary(sameFrameTimeline)).toEqual({
        startMb: 20,
        peakMb: 45,
        endMb: 45,
        slopeMbPer1kFrames: null,
      });
      // Idempotency: a duplicate call at frame=0 must not push a 3rd entry
      await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 0,
        endTide: 1,
        cdpHeapTimeline: sameFrameTimeline,
        readHeapUsedMb: async () => 99,
        collectPostGcMb: async () => 30,
        warmupStartFrame: 0,
      });
      expect(sameFrameTimeline.length).toBe(2);
      expect(sameFrameTimeline).toEqual([
        { frame: 0, tide: 1, usedMb: 20 },
        { frame: 0, tide: 1, usedMb: 45 },
      ]);

      // 1b. Explicit warmupStartFrame=2 with sole frame=2 warmup baseline retains end sample, 2nd call idempotent
      const sameFrameTwoTimeline: CdpHeapTimelineSample[] = [{ frame: 2, tide: 1, usedMb: 20 }];
      const snapFrameTwo = await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 2,
        endTide: 1,
        cdpHeapTimeline: sameFrameTwoTimeline,
        readHeapUsedMb: async () => 48,
        collectPostGcMb: async () => 26,
        warmupStartFrame: 2,
      });
      expect(snapFrameTwo).toEqual({
        preGcUsedMb: 48,
        preGcTotalMb: null,
        postGcEndMb: 26,
        postGcEndFrame: 2,
      });
      expect(sameFrameTwoTimeline.length).toBe(2);
      expect(sameFrameTwoTimeline).toEqual([
        { frame: 2, tide: 1, usedMb: 20 },
        { frame: 2, tide: 1, usedMb: 48 },
      ]);
      await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 2,
        endTide: 1,
        cdpHeapTimeline: sameFrameTwoTimeline,
        readHeapUsedMb: async () => 99,
        collectPostGcMb: async () => 31,
        warmupStartFrame: 2,
      });
      expect(sameFrameTwoTimeline.length).toBe(2);
      expect(sameFrameTwoTimeline).toEqual([
        { frame: 2, tide: 1, usedMb: 20 },
        { frame: 2, tide: 1, usedMb: 48 },
      ]);

      // 2a. Empty timeline + endFrame=0 with omitted warmupStartFrame (undefined) must stay strictly idempotent
      const emptyOmittedTimeline: CdpHeapTimelineSample[] = [];
      await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 0,
        endTide: 1,
        cdpHeapTimeline: emptyOmittedTimeline,
        readHeapUsedMb: async () => 45,
        collectPostGcMb: async () => 24,
      });
      expect(emptyOmittedTimeline.length).toBe(1);
      await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 0,
        endTide: 1,
        cdpHeapTimeline: emptyOmittedTimeline,
        readHeapUsedMb: async () => 99,
        collectPostGcMb: async () => 30,
      });
      expect(
        emptyOmittedTimeline.length,
        '[R64-7(1)] empty timeline + endFrame=0 with omitted warmupStartFrame must remain strictly idempotent on 2nd call',
      ).toBe(1);
      expect(emptyOmittedTimeline).toEqual([{ frame: 0, tide: 1, usedMb: 45 }]);

      // 2b. Empty timeline + endFrame=0 with warmupStartFrame=null must stay strictly idempotent
      const emptyNullTimeline: CdpHeapTimelineSample[] = [];
      await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 0,
        endTide: 1,
        cdpHeapTimeline: emptyNullTimeline,
        readHeapUsedMb: async () => 45,
        collectPostGcMb: async () => 24,
        warmupStartFrame: null,
      });
      expect(emptyNullTimeline.length).toBe(1);
      await captureEndPhaseHeapSnapshot({
        isSettled: () => false,
        drainPendingHeapSamples: async () => undefined,
        endFrame: 0,
        endTide: 1,
        cdpHeapTimeline: emptyNullTimeline,
        readHeapUsedMb: async () => 99,
        collectPostGcMb: async () => 30,
        warmupStartFrame: null,
      });
      expect(
        emptyNullTimeline.length,
        '[R64-7(1)] empty timeline + endFrame=0 with warmupStartFrame=null must remain strictly idempotent on 2nd call',
      ).toBe(1);
      expect(emptyNullTimeline).toEqual([{ frame: 0, tide: 1, usedMb: 45 }]);
    },
    20_000,
  );

  it(
    'prevents measuredFrames=0 lethal frame from polluting measuredStartWallMs, combatWin/combatLongTasks, tideTimeline, overheatCount, or wallDurationMs, and keeps last-warmup-frame defeat baseline clean',
    async () => {
      // (a) warmupFrames=0: warmup-complete pauses 150ms, then frame 1 immediately enters defeat with a 70ms LongTask + fresh overheat
      const boxZero = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 20,
        warmupFrames: 0,
        screenshotsEnabled: false,
      });
      let stepZero = 0;
      boxZero.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 50,
          kills: 0,
          turret: makeTurret(1, false),
          horde: makeHorde(8),
        }),
      );
      const loopZero = (): void => {
        stepZero += 1;
        const ltStart = boxZero.getWallMs();
        boxZero.advanceWallMs(stepZero === 1 ? 70 : 4);
        if (stepZero === 1) {
          boxZero.emitLongTasks([{ startTime: ltStart, duration: 70 }]);
        }
        boxZero.setTelemetry(
          makeTelemetrySnapshot({
            tick: 1,
            tide: 1,
            phase: 'defeat',
            hp: 0,
            kills: 3,
            damageOverlaps: 5,
            turret: makeTurret(0, true),
            horde: makeHorde(15),
            meta: makeMeta(stepZero >= 2),
          }),
        );
        boxZero.registerGameRaf(loopZero);
      };
      boxZero.registerGameRaf(loopZero);

      let handledZero = 0;
      for (let i = 0; i < 20; i += 1) {
        if (!boxZero.pumpOneNativeRaf()) break;
        while (handledZero < boxZero.notifications.length) {
          const n = boxZero.notifications[handledZero]!;
          handledZero += 1;
          if (n['type'] === 'warmup-complete') {
            boxZero.advanceWallMs(150);
            boxZero.resumeFromPause();
            boxZero.advanceWallMs(5);
          } else if (n['type'] === 'end-phase-enter') {
            boxZero.resumeFromPause();
            boxZero.advanceWallMs(5);
          }
        }
        if (boxZero.notifications.some((n) => n['type'] === 'done')) break;
      }

      const resZero = boxZero.getResult();
      expect(resZero.outcome).toBe('defeat');
      expect(resZero.measuredFrames).toBe(0);
      expect(resZero.combatFrames).toBe(0);
      expect(
        resZero.combatLongTaskCount,
        '[R64-7(2)] measuredFrames=0 lethal frame must NOT push combatWin or attribute combatLongTasks',
      ).toBe(0);
      expect(resZero.combatLongTasks).toEqual([]);
      expect(resZero.combatMaxLongTaskMs).toBe(0);
      expect(
        resZero.tideTimeline,
        '[R64-7(2)] measuredFrames=0 lethal frame must NOT create a ghost tideTimeline entry',
      ).toEqual([]);
      expect(
        resZero.overheatCount,
        '[R64-7(2)] measuredFrames=0 lethal frame must NOT increment overheatCount',
      ).toBe(0);
      expect(resZero.peakConcurrentByTide).toEqual({});
      expect(resZero.damageOverlapsPeak).toBe(0);
      expect(
        resZero.wallDurationMs,
        '[R64-7(2) / R65-2] 150ms warmup-complete pause must NOT leak into wallDurationMs when measuredFrames=0',
      ).toBe(0);

      // (b) warmupFrames=3: warmup completes (150ms pause), then frame 4 (first post-warmup frame) immediately enters defeat with a 70ms LongTask
      const boxPost = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 20,
        warmupFrames: 3,
        screenshotsEnabled: false,
      });
      let stepPost = 0;
      boxPost.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 50,
          turret: makeTurret(1, false),
          horde: makeHorde(8),
        }),
      );
      const loopPost = (): void => {
        stepPost += 1;
        const ltStart = boxPost.getWallMs();
        if (stepPost <= 3) {
          boxPost.advanceWallMs(4);
          boxPost.setTelemetry(
            makeTelemetrySnapshot({
              tick: stepPost,
              tide: 1,
              phase: 'combat',
              hp: 50,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );
        } else {
          boxPost.advanceWallMs(stepPost === 4 ? 70 : 4);
          if (stepPost === 4) {
            boxPost.emitLongTasks([{ startTime: ltStart, duration: 70 }]);
          }
          boxPost.setTelemetry(
            makeTelemetrySnapshot({
              tick: 4,
              tide: 1,
              phase: 'defeat',
              hp: 0,
              kills: 2,
              damageOverlaps: 4,
              turret: makeTurret(0, true),
              horde: makeHorde(14),
              meta: makeMeta(stepPost >= 5),
            }),
          );
        }
        boxPost.registerGameRaf(loopPost);
      };
      boxPost.registerGameRaf(loopPost);

      let handledPost = 0;
      for (let i = 0; i < 30; i += 1) {
        if (!boxPost.pumpOneNativeRaf()) break;
        while (handledPost < boxPost.notifications.length) {
          const n = boxPost.notifications[handledPost]!;
          handledPost += 1;
          if (n['type'] === 'warmup-complete') {
            boxPost.advanceWallMs(150);
            boxPost.resumeFromPause();
            boxPost.advanceWallMs(5);
          } else if (n['type'] === 'end-phase-enter') {
            boxPost.resumeFromPause();
            boxPost.advanceWallMs(5);
          }
        }
        if (boxPost.notifications.some((n) => n['type'] === 'done')) break;
      }

      const resPost = boxPost.getResult();
      expect(resPost.outcome).toBe('defeat');
      expect(resPost.measuredFrames).toBe(0);
      expect(resPost.combatFrames).toBe(0);
      expect(resPost.combatLongTaskCount).toBe(0);
      expect(resPost.combatLongTasks).toEqual([]);
      expect(resPost.tideTimeline).toEqual([]);
      expect(resPost.overheatCount).toBe(0);
      expect(resPost.peakConcurrentByTide).toEqual({});
      expect(resPost.wallDurationMs).toBe(0);

      // (c) Last warmup frame enters defeat (renderedFrames === cfg.warmupFrames && inEndPhase):
      //     warmup-complete must NOT fire, cdpPostGcStartMb/cdpRetainedDeltaMb stay null, end-phase heap cleanly recorded
      vi.resetModules();
      const mockLastWarmup = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 55,
        onCollectGarbage: () => 24,
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 50,
              turret: makeTurret(1, false),
              horde: makeHorde(6),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step < 3) {
              setHeapUsedMb(40);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 50,
                  turret: makeTurret(1, false),
                  horde: makeHorde(6),
                }),
              );
            } else {
              setHeapUsedMb(45);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 3,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  turret: makeTurret(0, true),
                  horde: makeHorde(10),
                  meta: makeMeta(step >= 4),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockLastWarmup.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 3,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(
          mockLastWarmup.notificationsSeen.some((n) => n['type'] === 'warmup-complete'),
        ).toBe(false);
        expect(report.gameplay.measuredFrames).toBe(0);
        expect(report.gameplay.tideTimeline).toEqual([]);
        expect(report.gameplay.overheatCount).toBe(0);
        expect(report.performance.combatLongTaskCount).toBe(0);
        expect(report.performance.cdpPostGcStartMb).toBeNull();
        expect(report.performance.cdpPostGcStartFrame).toBeNull();
        expect(report.performance.cdpRetainedDeltaMb).toBeNull();
        expect(report.performance.cdpJsHeapUsedMb).toBe(45);
        expect(report.performance.cdpPostGcEndMb).toBe(24);
        expect(report.performance.cdpPostGcEndFrame).toBe(2);
        expect(report.performance.cdpHeapTimeline).toEqual([{ frame: 2, tide: 1, usedMb: 24 }]);
        expect(report.performance.wallDurationMs).toBe(0);
      } finally {
        mockLastWarmup.closeActiveClient();
        await mockLastWarmup.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );
});

describe('[R73-4] Warmup and zero-measured-frame defeat performance.memory heap isolation', () => {
  it(
    '(a) keeps heapTimeline, heapSamplesMb, and heapPeakMb empty on warmup frame-3 defeat (measuredFrames=0) with performance.memory populated and emits zero heap provenance issues',
    async () => {
      // (a) warmupFrames=3: defeat on last warmup frame (frame 3, measuredFrames=0) with performance.memory populated
      vi.resetModules();
      const mockWarmupDefeat = createManagedMockCdpHarness({
        omitPerformanceMemory: false,
        initialHeapUsedMb: 55,
        onCollectGarbage: () => 24,
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setUsedHeapBytes(55 * 1024 * 1024);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 50,
              turret: makeTurret(1, false),
              horde: makeHorde(6),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step < 3) {
              setHeapUsedMb(55);
              box.setUsedHeapBytes(55 * 1024 * 1024);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 50,
                  turret: makeTurret(1, false),
                  horde: makeHorde(6),
                }),
              );
            } else {
              setHeapUsedMb(45);
              box.setUsedHeapBytes(62 * 1024 * 1024);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 3,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  turret: makeTurret(0, true),
                  horde: makeHorde(10),
                  meta: makeMeta(step >= 4),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockWarmupDefeat.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 3,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.gameplay.measuredFrames).toBe(0);
        expect(
          mockWarmupDefeat.notificationsSeen.some((n) => n['type'] === 'warmup-complete'),
        ).toBe(false);
        const endEvt = mockWarmupDefeat.notificationsSeen.find(
          (n) => n['type'] === 'end-phase-enter',
        );
        expect(endEvt?.['frame']).toBe(2);
        expect(
          report.performance.heapTimeline,
          '[R73-4(a)] warmup frame 3 defeat must NOT leak pre-warmup performance.memory sample into heapTimeline',
        ).toEqual([]);
        expect(report.performance.heapSamplesMb).toEqual([]);
        expect(report.performance.heapPeakMb).toBeNull();
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.cdpHeapTimeline).toEqual([{ frame: 2, tide: 1, usedMb: 24 }]);
        expect(report.performance.heapSummary).toEqual({
          startMb: 24,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        // [R73-4] Zero heap/timeline/summary provenance issues; only the intentional combatFrames=0 defeat guard fires.
        expect(
          validateCoreSingleRunProvenance(report, 'r73-4-warmup-defeat', { allowDirty: true }),
        ).toEqual(['r73-4-warmup-defeat: gameplay.combatFrames=0 (must be > 0 for outcome=defeat)']);
        expect(
          validateRunProvenance(
            {
              ...report,
              environment: {
                ...report.environment,
                gitDirty: false,
                gameDirty: false,
                qaHarnessDirty: false,
              },
            },
            'r73-4-warmup-defeat',
          ),
        ).toEqual(['r73-4-warmup-defeat: gameplay.combatFrames=0 (must be > 0 for outcome=defeat)']);
      } finally {
        mockWarmupDefeat.closeActiveClient();
        await mockWarmupDefeat.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    '(b) keeps heapTimeline, heapSamplesMb, and heapPeakMb empty on warmupFrames=0 frame-1 defeat (measuredFrames=0) while preserving [R64-7] end-phase-enter and cdpHeapTimeline',
    async () => {
      // (b) warmupFrames=0: defeat on frame 1 (measuredFrames=0) with performance.memory populated
      vi.resetModules();
      const mockZeroFrame1Defeat = createManagedMockCdpHarness({
        omitPerformanceMemory: false,
        initialHeapUsedMb: 52,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 24),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setUsedHeapBytes(52 * 1024 * 1024);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(6),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            setHeapUsedMb(45);
            box.setUsedHeapBytes(60 * 1024 * 1024);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 1,
                tide: 1,
                phase: 'defeat',
                hp: 0,
                kills: 0,
                turret: makeTurret(1, false),
                horde: makeHorde(6),
                meta: makeMeta(step >= 2),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockZeroFrame1Defeat.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.gameplay.measuredFrames).toBe(0);
        expect(
          report.performance.heapTimeline,
          '[R73-4(b)] warmupFrames=0 frame-1 defeat (measuredFrames=0) must NOT leak pre-GC boot sample into heapTimeline',
        ).toEqual([]);
        expect(report.performance.heapSamplesMb).toEqual([]);
        expect(report.performance.heapPeakMb).toBeNull();
        // [R64-7] end-phase-enter and CDP post-GC timeline remain intact
        const endEvt = mockZeroFrame1Defeat.notificationsSeen.find(
          (n) => n['type'] === 'end-phase-enter',
        );
        expect(endEvt?.['frame']).toBe(1);
        expect(report.performance.cdpPostGcStartFrame).toBe(0);
        expect(report.performance.cdpPostGcEndFrame).toBe(1);
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 0, tide: 1, usedMb: 20 },
          { frame: 1, tide: 1, usedMb: 24 },
        ]);
        expect(report.performance.cdpRetainedDeltaMb).toBe(4);
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.heapSummary).toEqual({
          startMb: 20,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        // [R73-4] Zero heap/timeline/summary provenance issues; only the intentional combatFrames=0 defeat guard fires.
        expect(
          validateCoreSingleRunProvenance(report, 'r73-4-zero-frame1-defeat', {
            allowDirty: true,
          }),
        ).toEqual([
          'r73-4-zero-frame1-defeat: gameplay.combatFrames=0 (must be > 0 for outcome=defeat)',
        ]);
        expect(
          validateRunProvenance(
            {
              ...report,
              environment: {
                ...report.environment,
                gitDirty: false,
                gameDirty: false,
                qaHarnessDirty: false,
              },
            },
            'r73-4-zero-frame1-defeat',
          ),
        ).toEqual([
          'r73-4-zero-frame1-defeat: gameplay.combatFrames=0 (must be > 0 for outcome=defeat)',
        ]);
      } finally {
        mockZeroFrame1Defeat.closeActiveClient();
        await mockZeroFrame1Defeat.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    '(c) positive controls: warmupFrames=0 frame-2 defeat and warmupFrames=3 frame-5 defeat (measuredFrames=1) still record terminal heapTimeline sample cleanly',
    async () => {
      // (c1) Positive control: warmupFrames=0 normal frame 1 + defeat on frame 2 (measuredFrames=1 > 0)
      vi.resetModules();
      const mockPosZero = createManagedMockCdpHarness({
        omitPerformanceMemory: false,
        initialHeapUsedMb: 40,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 25),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setUsedHeapBytes(40 * 1024 * 1024);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(6),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step === 1) {
              setHeapUsedMb(43.5);
              box.setUsedHeapBytes(43.5 * 1024 * 1024);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 1,
                  tide: 1,
                  phase: 'combat',
                  hp: 80,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                }),
              );
            } else {
              setHeapUsedMb(50);
              box.setUsedHeapBytes(61 * 1024 * 1024);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 2,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                  meta: makeMeta(step >= 3),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockPosZero.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.gameplay.measuredFrames).toBe(1);
        expect(
          report.performance.heapTimeline,
          '[R73-4(c1)] warmupFrames=0 frame-2 defeat (measuredFrames=1) must record terminal pre-settlement heap sample',
        ).toEqual([{ frame: 1, usedMb: 43.5 }]);
        expect(report.performance.heapSamplesMb).toEqual([43.5]);
        expect(report.performance.heapPeakMb).toBe(43.5);
        expect(report.performance.heapSummarySource).toBe('performance_memory');
        expect(report.performance.heapSummary).toEqual({
          startMb: 43.5,
          peakMb: 43.5,
          endMb: 43.5,
          slopeMbPer1kFrames: null,
        });
        const endEvt = mockPosZero.notificationsSeen.find((n) => n['type'] === 'end-phase-enter');
        expect(endEvt?.['frame']).toBe(1);
        expect(
          validateRunProvenance(
            {
              ...report,
              environment: {
                ...report.environment,
                gitDirty: false,
                gameDirty: false,
                qaHarnessDirty: false,
              },
            },
            'r73-4-pos-zero-frame2-defeat',
          ),
        ).toEqual([]);
      } finally {
        mockPosZero.closeActiveClient();
        await mockPosZero.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }

      // (c2) Positive control: warmupFrames=3 normal frame 4 + defeat on frame 5 (measuredFrames=1 > 0)
      const mockPosWarmup = createManagedMockCdpHarness({
        omitPerformanceMemory: false,
        initialHeapUsedMb: 40,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 26),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setUsedHeapBytes(40 * 1024 * 1024);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(6),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 3) {
              setHeapUsedMb(40);
              box.setUsedHeapBytes(40 * 1024 * 1024);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  turret: makeTurret(1, false),
                  horde: makeHorde(6),
                }),
              );
            } else if (step === 4) {
              setHeapUsedMb(47.25);
              box.setUsedHeapBytes(47.25 * 1024 * 1024);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 4,
                  tide: 1,
                  phase: 'combat',
                  hp: 75,
                  turret: makeTurret(1, false),
                  horde: makeHorde(9),
                }),
              );
            } else {
              setHeapUsedMb(52);
              box.setUsedHeapBytes(63 * 1024 * 1024);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 5,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  turret: makeTurret(1, false),
                  horde: makeHorde(9),
                  meta: makeMeta(step >= 6),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockPosWarmup.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 3,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.gameplay.measuredFrames).toBe(1);
        expect(
          report.performance.heapTimeline,
          '[R73-4(c2)] warmupFrames=3 frame-5 defeat (measuredFrames=1) must record terminal pre-settlement heap sample',
        ).toEqual([{ frame: 4, usedMb: 47.25 }]);
        expect(report.performance.heapSamplesMb).toEqual([47.25]);
        expect(report.performance.heapPeakMb).toBe(47.25);
        expect(report.performance.heapSummarySource).toBe('performance_memory');
        expect(report.performance.heapSummary).toEqual({
          startMb: 47.25,
          peakMb: 47.25,
          endMb: 47.25,
          slopeMbPer1kFrames: null,
        });
        const endEvt = mockPosWarmup.notificationsSeen.find((n) => n['type'] === 'end-phase-enter');
        expect(endEvt?.['frame']).toBe(4);
        expect(
          validateRunProvenance(
            {
              ...report,
              environment: {
                ...report.environment,
                gitDirty: false,
                gameDirty: false,
                qaHarnessDirty: false,
              },
            },
            'r73-4-pos-warmup-frame5-defeat',
          ),
        ).toEqual([]);
      } finally {
        mockPosWarmup.closeActiveClient();
        await mockPosWarmup.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );
});

describe('[R64-4 / R65-5] Mock CDP close() wakes suspended waiters and terminates simulated frame loop cleanly (event-driven, flake-free)', () => {
  it(
    'terminates a simulated frame-pump coroutine suspended on warmup-complete promptly when close() is called mid-pause (direct close & runPlaytest mid-pause abort)',
    async () => {
      const mock = createManagedMockCdpHarness({
        initialHeapUsedMb: 30,
        onCollectGarbage: () => 20,
        setupGame: ({ box, setCurrentFrame }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(4),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                hp: 100,
                turret: makeTurret(1, false),
                horde: makeHorde(4),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      const script = buildBrowserHarnessScript({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 100,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
        metaSeed: buildPlaytestMetaStoragePayload('ashrain'),
      });

      const client = new mock.CdpClientClass();
      vi.useFakeTimers();
      try {
        await client.connect();
        await client.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
        await client.send('Page.navigate', { url: 'http://127.0.0.1:4173/?seed=1' });

        // [R65-5 / R97-3] Deterministically await pause-window suspension (zero wall-clock polling)
        await mock.waitForPauseWindow('warmup-complete');
        expect(mock.getActivePauseWindow()).toBe('warmup-complete');

        let simExited = false;
        const simExitPromise = mock.waitForSimExit().then(() => {
          simExited = true;
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(simExited).toBe(false);

        // Now close() WITHOUT ever calling window.__playtestResume()!
        client.close();
        await vi.advanceTimersByTimeAsync(0);

        expect(
          simExited,
          '[R64-4 / R65-5 / R97-3] MockCdpClient.close() must set closed=true, wake resumeWaiter, and cleanly exit the simulated loop with zero timer advancement',
        ).toBe(true);
        await simExitPromise;
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        client.close();
        await mock.waitForSimExit();
        vi.clearAllTimers();
        vi.useRealTimers();
      }

      // [R65-5] Deterministic runPlaytest mid-pause teardown under timeoutMs: 10_000:
      // wait for BOTH warmup-complete suspension AND HeapProfiler.collectGarbage hang before
      // triggering Chrome exit so runPlaytest cannot false-pass via premature timeout, then verify
      // finally { cdp.close() } immediately unblocks the coroutine far below timeoutMs (10_000ms).
      vi.resetModules();
      const timeoutMock = createManagedMockCdpHarness({
        initialHeapUsedMb: 30,
        hangWarmupGcUntilClose: true,
        onCollectGarbage: () => 20,
        setupGame: ({ box, setCurrentFrame }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(4),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                hp: 100,
                turret: makeTurret(1, false),
                horde: makeHorde(4),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      const runnerDeps = mockRunnerDependencies(timeoutMock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        vi.useFakeTimers();
        const runPromise = runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });
        // Prevent transient unhandled rejection while we deterministically await mid-pause entry
        const capturedErrorPromise = runPromise.then(
          () => null,
          (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
        );

        await Promise.all([
          timeoutMock.waitForPauseWindow('warmup-complete'),
          timeoutMock.waitForMethodCall('HeapProfiler.collectGarbage'),
        ]);
        expect(timeoutMock.getActivePauseWindow()).toBe('warmup-complete');
        expect(
          timeoutMock.recordedHeapCalls.some(
            (c) => c.method === 'HeapProfiler.collectGarbage' && c.pausedWindow === 'warmup-complete',
          ),
        ).toBe(true);

        let teardownSimExited = false;
        const teardownSimExitPromise = timeoutMock.waitForSimExit().then(() => {
          teardownSimExited = true;
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(teardownSimExited).toBe(false);

        runnerDeps.triggerChromeExit(1, null);
        await vi.advanceTimersByTimeAsync(0);

        const runErr = await capturedErrorPromise;
        expect(runErr).not.toBeNull();
        expect(runErr!.message).toContain('Headless Chrome exited unexpectedly during playtest');
        expect(timeoutMock.isClientClosed()).toBe(true);
        expect(
          teardownSimExited,
          '[R65-5 / R97-3] runPlaytest mid-pause Chrome exit must close CDP and exit the simulated loop with zero timer advancement',
        ).toBe(true);
        await teardownSimExitPromise;
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        timeoutMock.closeActiveClient();
        await timeoutMock.waitForSimExit();
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'wakes a pre-registered waitForPauseWindow("done") promptly when done arrives without waiting for timeout',
    async () => {
      const mock = createManagedMockCdpHarness({
        initialHeapUsedMb: 20,
        onCollectGarbage: () => 20,
        setupGame: ({ box, setCurrentFrame }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(4),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                hp: 100,
                turret: makeTurret(1, false),
                horde: makeHorde(4),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      const script = buildBrowserHarnessScript({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 2,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
        metaSeed: buildPlaytestMetaStoragePayload('ashrain'),
      });

      const client = new mock.CdpClientClass();
      vi.useFakeTimers();
      try {
        await client.connect();
        await client.send('Page.addScriptToEvaluateOnNewDocument', { source: script });

        let doneResolved = false;
        const doneWaiter = mock.waitForPauseWindow('done', 2_000).then(() => {
          doneResolved = true;
        });
        expect(vi.getTimerCount()).toBe(1);

        await client.send('Page.navigate', { url: 'http://127.0.0.1:4173/?seed=1' });
        await mock.waitForPauseWindow('warmup-complete', 2_000);
        expect(doneResolved).toBe(false);
        expect(vi.getTimerCount()).toBe(1);

        await client.evaluate('window.__playtestResume()');
        await vi.advanceTimersByTimeAsync(0);

        expect(doneResolved).toBe(true);
        await doneWaiter;
        expect(mock.getActivePauseWindow()).toBe('done');
        expect(vi.getTimerCount()).toBe(0);
        await mock.waitForSimExit();
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    },
    10_000,
  );

  it(
    'notifies waitForMethodCall for early-return CDP methods (Browser.getVersion and Page.addScriptToEvaluateOnNewDocument)',
    async () => {
      const mock = createManagedMockCdpHarness({
        initialHeapUsedMb: 20,
        onCollectGarbage: () => 20,
        setupGame: () => undefined,
      });

      const client = new mock.CdpClientClass();
      vi.useFakeTimers();
      try {
        await client.connect();

        let versionNotified = false;
        let addScriptNotified = false;
        const versionWaiter = mock.waitForMethodCall('Browser.getVersion', 500).then(() => {
          versionNotified = true;
        });
        const addScriptWaiter = mock
          .waitForMethodCall('Page.addScriptToEvaluateOnNewDocument', 500)
          .then(() => {
            addScriptNotified = true;
          });
        expect(vi.getTimerCount()).toBe(2);

        const version = await client.send<{ product: string }>('Browser.getVersion');
        expect(version.product).toBe('HeadlessChrome/Mock');
        await versionWaiter;
        expect(versionNotified).toBe(true);
        expect(addScriptNotified).toBe(false);
        expect(vi.getTimerCount()).toBe(1);

        await client.send('Page.addScriptToEvaluateOnNewDocument', { source: '' });
        await addScriptWaiter;
        expect(addScriptNotified).toBe(true);
        expect(vi.getTimerCount()).toBe(0);

        // Subsequent calls resolve immediately via recordedMethods without arming timers
        const cachedVersionWaiter = mock.waitForMethodCall('Browser.getVersion', 500);
        const cachedAddScriptWaiter = mock.waitForMethodCall(
          'Page.addScriptToEvaluateOnNewDocument',
          500,
        );
        expect(vi.getTimerCount()).toBe(0);
        await Promise.all([cachedVersionWaiter, cachedAddScriptWaiter]);
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    },
    10_000,
  );

  it(
    'immediately rejects pending waiters and clears all 5s timers when closeActiveClient() is called while activeClient is null',
    async () => {
      vi.useFakeTimers();
      try {
        const unattachedMock = createManagedMockCdpHarness({
          initialHeapUsedMb: 20,
          onCollectGarbage: () => 20,
          setupGame: () => undefined,
        });

        const pendingMethod = unattachedMock.waitForMethodCall('Browser.getVersion');
        const pendingPause = unattachedMock.waitForPauseWindow('done');
        const methodErrPromise = pendingMethod.then(
          () => null,
          (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
        );
        const pauseErrPromise = pendingPause.then(
          () => null,
          (err: unknown) => (err instanceof Error ? err : new Error(String(err))),
        );
        expect(vi.getTimerCount()).toBe(2);

        unattachedMock.closeActiveClient();

        expect(
          vi.getTimerCount(),
          '[R65-5] closeActiveClient() must clear all pending waiter timers even when activeClient is null',
        ).toBe(0);
        const [methodErr, pauseErr] = await Promise.all([methodErrPromise, pauseErrPromise]);
        expect(methodErr?.message).toBe('Mock CDP harness closed');
        expect(pauseErr?.message).toBe('Mock CDP harness closed');
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    },
    10_000,
  );
});

describe('[R65-1] cdpHeapTimeline uses homogeneous post-GC start & end baselines (zero pre-GC inflation or dirty fallback)', () => {
  it(
    'reports 0 MB cdp_timeline delta on a zero-leak run (post-GC start=20, pre-GC end=65, post-GC end=20) while preserving pre-GC cdpJsHeapUsedMb=65',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 60,
        initialHeapTotalMb: 128,
        onCollectGarbage: () => 20,
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          const warmupFrames = 2;
          const measuredCombatFrames = 650;
          const lethalStep = warmupFrames + measuredCombatFrames + 1;

          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(10),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= warmupFrames) {
              setHeapUsedMb(60);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  turret: makeTurret(1, false),
                  horde: makeHorde(10),
                }),
              );
            } else if (step < lethalStep) {
              setHeapUsedMb(50);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: Math.floor((step - warmupFrames) / 10),
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                }),
              );
            } else {
              // High transient pre-GC garbage (65 MB) that collects cleanly back to 20 MB (0 MB retained leak)
              setHeapUsedMb(65);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: lethalStep,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  kills: 65,
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                  meta: makeMeta(step >= lethalStep + 1),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 2,
          maxFrames: 1000,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.performance.cdpJsHeapUsedMb).toBe(65);
        expect(report.performance.cdpPostGcStartMb).toBe(20);
        expect(report.performance.cdpPostGcEndMb).toBe(20);
        expect(report.performance.cdpRetainedDeltaMb).toBe(0);
        expect(
          report.performance.cdpHeapTimeline,
          '[R65-1] zero-leak run must record homogeneous post-GC start & end (20 -> 20 MB), not pre-GC 65 MB',
        ).toEqual([
          { frame: 2, tide: 1, usedMb: 20 },
          { frame: 652, tide: 1, usedMb: 20 },
        ]);
        expect(report.performance.cdpHeapSummary).toEqual({
          startMb: 20,
          peakMb: 20,
          endMb: 20,
          slopeMbPer1kFrames: null,
        });
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.heapSummary).toEqual({
          startMb: 20,
          peakMb: 20,
          endMb: 20,
          slopeMbPer1kFrames: null,
        });
        expect(
          validateCoreSingleRunProvenance(report, 'r65-1-zero-leak', { allowDirty: true }),
        ).toEqual([]);
        expect(
          validateRunReport('r65-1-zero-leak', report, { allowDirty: true }),
        ).toEqual({ ok: true, errors: [] });
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'never mixes a pre-GC endpoint into cdpHeapTimeline when end-phase GC fails (returns null)',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        failEndGc: true,
        initialHeapUsedMb: 55,
        onCollectGarbage: () => 20,
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 12) {
              setHeapUsedMb(42);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: step,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                }),
              );
            } else {
              setHeapUsedMb(68);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 13,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  kills: 12,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                  meta: makeMeta(step >= 14),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 2,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(report.performance.cdpJsHeapUsedMb).toBe(68);
        expect(report.performance.cdpPostGcStartMb).toBe(20);
        expect(report.performance.cdpPostGcEndMb).toBeNull();
        expect(report.performance.cdpRetainedDeltaMb).toBeNull();
        expect(
          report.performance.cdpHeapTimeline,
          '[R65-1] end-phase GC failure must NOT pollute cdpHeapTimeline with pre-GC 68 MB',
        ).toEqual([{ frame: 2, tide: 1, usedMb: 20 }]);
        expect(report.performance.cdpHeapSummary).toEqual({
          startMb: 20,
          peakMb: 20,
          endMb: 20,
          slopeMbPer1kFrames: null,
        });
        expect(
          validateCoreSingleRunProvenance(report, 'r65-1-end-gc-fail', { allowDirty: true }),
        ).toEqual([]);
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it('direct captureEndPhaseHeapSnapshot(timelineSampleMode="post-gc") pushes postGcEndMb, skips null GC, and honors same-frame warmupStartFrame idempotently', async () => {
    const timeline: CdpHeapTimelineSample[] = [{ frame: 0, tide: 1, usedMb: 20 }];
    const snap = await captureEndPhaseHeapSnapshot({
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      endFrame: 0,
      endTide: 1,
      cdpHeapTimeline: timeline,
      readHeapUsedMb: async () => 65,
      collectPostGcMb: async () => 24,
      warmupStartFrame: 0,
      timelineSampleMode: 'post-gc',
    });
    expect(snap).toEqual({
      preGcUsedMb: 65,
      preGcTotalMb: null,
      postGcEndMb: 24,
      postGcEndFrame: 0,
    });
    expect(timeline).toEqual([
      { frame: 0, tide: 1, usedMb: 20 },
      { frame: 0, tide: 1, usedMb: 24 },
    ]);

    // 2nd call at same frame stays strictly idempotent
    await captureEndPhaseHeapSnapshot({
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      endFrame: 0,
      endTide: 1,
      cdpHeapTimeline: timeline,
      readHeapUsedMb: async () => 99,
      collectPostGcMb: async () => 30,
      warmupStartFrame: 0,
      timelineSampleMode: 'post-gc',
    });
    expect(timeline).toEqual([
      { frame: 0, tide: 1, usedMb: 20 },
      { frame: 0, tide: 1, usedMb: 24 },
    ]);

    // Null post-GC skips timeline append while still returning preGcUsedMb
    const nullGcTimeline: CdpHeapTimelineSample[] = [{ frame: 2, tide: 1, usedMb: 20 }];
    const nullSnap = await captureEndPhaseHeapSnapshot({
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      endFrame: 50,
      endTide: 1,
      cdpHeapTimeline: nullGcTimeline,
      readHeapUsedMb: async () => 72,
      collectPostGcMb: async () => null,
      warmupStartFrame: 2,
      timelineSampleMode: 'post-gc',
    });
    expect(nullSnap).toEqual({
      preGcUsedMb: 72,
      preGcTotalMb: null,
      postGcEndMb: null,
      postGcEndFrame: null,
    });
    expect(nullGcTimeline).toEqual([{ frame: 2, tide: 1, usedMb: 20 }]);
  });

  it('direct handleScreenshotBridgeEvent({ key: "final", timelineSampleMode: "post-gc" }) appends homogeneous post-GC heap before screenshot/resume and skips null GC without pre-GC pollution', async () => {
    const timeline: CdpHeapTimelineSample[] = [{ frame: 2, tide: 1, usedMb: 20 }];
    const order: string[] = [];

    const snap = await handleScreenshotBridgeEvent({
      key: 'final',
      frame: 500,
      tide: 1,
      hasEndPhaseHeapSnapshot: false,
      isSettled: () => false,
      drainPendingHeapSamples: async () => {
        order.push('drain');
      },
      cdpHeapTimeline: timeline,
      readHeapMetricsMb: async () => {
        order.push('read-pre-gc');
        return { usedMb: 65, totalMb: 128 };
      },
      collectPostGcMb: async () => {
        order.push('collect-post-gc');
        return 22;
      },
      captureScreenshot: async () => {
        order.push('screenshot');
      },
      resume: async () => {
        order.push('resume');
      },
      warmupStartFrame: 2,
      timelineSampleMode: 'post-gc',
    });

    expect(order).toEqual(['drain', 'read-pre-gc', 'collect-post-gc', 'screenshot', 'resume']);
    expect(snap).toEqual({
      preGcUsedMb: 65,
      preGcTotalMb: 128,
      postGcEndMb: 22,
      postGcEndFrame: 500,
    });
    expect(
      timeline,
      '[R65-1] final screenshot bridge with timelineSampleMode="post-gc" must push post-GC 22 MB, not pre-GC 65 MB',
    ).toEqual([
      { frame: 2, tide: 1, usedMb: 20 },
      { frame: 500, tide: 1, usedMb: 22 },
    ]);

    // When post-GC returns null, final screenshot bridge must NOT mix pre-GC into cdpHeapTimeline
    const nullGcTimeline: CdpHeapTimelineSample[] = [{ frame: 2, tide: 1, usedMb: 20 }];
    const nullOrder: string[] = [];
    const nullSnap = await handleScreenshotBridgeEvent({
      key: 'final',
      frame: 500,
      tide: 1,
      hasEndPhaseHeapSnapshot: false,
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      cdpHeapTimeline: nullGcTimeline,
      readHeapMetricsMb: async () => ({ usedMb: 70, totalMb: 128 }),
      collectPostGcMb: async () => null,
      captureScreenshot: async () => {
        nullOrder.push('screenshot');
      },
      resume: async () => {
        nullOrder.push('resume');
      },
      warmupStartFrame: 2,
      timelineSampleMode: 'post-gc',
    });
    expect(nullOrder).toEqual(['screenshot', 'resume']);
    expect(nullSnap).toEqual({
      preGcUsedMb: 70,
      preGcTotalMb: 128,
      postGcEndMb: null,
      postGcEndFrame: null,
    });
    expect(nullGcTimeline).toEqual([{ frame: 2, tide: 1, usedMb: 20 }]);
  });

  it(
    'wires timelineSampleMode="post-gc" end-to-end through runPlaytest stress finalizeEndHeapBeforeGetResult (screenshotsEnabled=false, no end-phase-enter)',
    async () => {
      vi.resetModules();

      const warmupFrames = 2;
      const maxFrames = 40;
      const expectedEndFrame = warmupFrames + maxFrames;

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 55,
        initialHeapTotalMb: 128,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 23),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              stressTargetCount: 200,
              turret: makeTurret(1, false, 'autocannon'),
              horde: makeHorde(200),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(2);
            setHeapUsedMb(step <= warmupFrames ? 55 : step >= expectedEndFrame ? 68 : 44);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                hp: 100,
                kills: step,
                stressTargetCount: 200,
                turret: makeTurret(1, false, 'autocannon'),
                horde: makeHorde(200),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'stress',
          turret: 'ashrain',
          policy: 'tactical',
          warmupFrames,
          maxFrames,
          ticksPerFrame: 1,
          noHitstop: true,
          timeoutMs: 10_000,
        });

        expect(mock.notificationsSeen.some((n) => n['type'] === 'end-phase-enter')).toBe(false);
        expect(mock.notificationsSeen.some((n) => n['type'] === 'screenshot')).toBe(false);
        expect(
          mock.recordedHeapCalls
            .filter((c) => c.pausedWindow === 'done')
            .map((c) => c.method),
        ).toEqual(['Performance.getMetrics', 'HeapProfiler.collectGarbage', 'Performance.getMetrics']);

        expect(report.gameplay.outcome).toBe('stress_complete');
        expect(report.performance.cdpJsHeapUsedMb).toBe(68);
        expect(report.performance.cdpPostGcStartMb).toBe(20);
        expect(report.performance.cdpPostGcEndMb).toBe(23);
        expect(report.performance.cdpRetainedDeltaMb).toBe(3);
        expect(
          report.performance.cdpHeapTimeline,
          '[R65-1] stress finalizeEndHeapBeforeGetResult must push post-GC 23 MB (not pre-GC 68 MB)',
        ).toEqual([
          { frame: warmupFrames, tide: 1, usedMb: 20 },
          { frame: expectedEndFrame, tide: 1, usedMb: 23 },
        ]);
        expect(report.performance.cdpHeapSummary).toEqual({
          startMb: 20,
          peakMb: 23,
          endMb: 23,
          slopeMbPer1kFrames: null,
        });
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.heapSummary).toEqual({
          startMb: 20,
          peakMb: 23,
          endMb: 23,
          slopeMbPer1kFrames: null,
        });
        expect(
          validateCoreSingleRunProvenance(report, 'r65-1-stress-finalize-end-heap', {
            allowDirty: true,
          }),
        ).toEqual([]);
        expect(
          validateRunReport('r65-1-stress-finalize-end-heap', report, { allowDirty: true }),
        ).toEqual({ ok: true, errors: [] });
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'wires timelineSampleMode="post-gc" end-to-end through runPlaytest stress final screenshot bridge (screenshotsEnabled=true, no end-phase-enter)',
    async () => {
      vi.resetModules();

      const warmupFrames = 2;
      const maxFrames = 40;
      const expectedEndFrame = warmupFrames + maxFrames;
      const screenshotDir = mkdtempSync(join(tmpdir(), 'ashtide-r65-1-final-shot-'));

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 55,
        initialHeapTotalMb: 128,
        screenshotPngBase64: makeValidSyntheticPngBase64(12_000),
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 24),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              stressTargetCount: 200,
              turret: makeTurret(1, false, 'autocannon'),
              horde: makeHorde(200),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(2);
            setHeapUsedMb(step <= warmupFrames ? 55 : step >= expectedEndFrame ? 74 : 46);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                hp: 100,
                kills: step,
                stressTargetCount: 200,
                turret: makeTurret(1, false, 'autocannon'),
                horde: makeHorde(200),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'stress',
          turret: 'ashrain',
          policy: 'tactical',
          warmupFrames,
          maxFrames,
          ticksPerFrame: 1,
          noHitstop: true,
          screenshotDir,
          timeoutMs: 10_000,
        });

        expect(mock.notificationsSeen.some((n) => n['type'] === 'end-phase-enter')).toBe(false);
        expect(
          mock.notificationsSeen.some(
            (n) => n['type'] === 'screenshot' && n['key'] === 'final',
          ),
        ).toBe(true);
        expect(
          mock.recordedHeapCalls
            .filter((c) => c.pausedWindow === 'screenshot')
            .map((c) => c.method),
        ).toEqual(['Performance.getMetrics', 'HeapProfiler.collectGarbage', 'Performance.getMetrics']);
        expect(
          mock.recordedHeapCalls.filter((c) => c.pausedWindow === 'done'),
        ).toEqual([]);

        expect(report.gameplay.outcome).toBe('stress_complete');
        expect(report.screenshots.some((s) => s.key === 'final')).toBe(true);
        expect(report.performance.cdpJsHeapUsedMb).toBe(74);
        expect(report.performance.cdpPostGcStartMb).toBe(20);
        expect(report.performance.cdpPostGcEndMb).toBe(24);
        expect(report.performance.cdpRetainedDeltaMb).toBe(4);
        expect(
          report.performance.cdpHeapTimeline,
          '[R65-1] stress final screenshot bridge must push post-GC 24 MB (not pre-GC 74 MB)',
        ).toEqual([
          { frame: warmupFrames, tide: 1, usedMb: 20 },
          { frame: expectedEndFrame, tide: 1, usedMb: 24 },
        ]);
        expect(report.performance.cdpHeapSummary).toEqual({
          startMb: 20,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        expect(report.performance.heapSummarySource).toBe('cdp_timeline');
        expect(report.performance.heapSummary).toEqual({
          startMb: 20,
          peakMb: 24,
          endMb: 24,
          slopeMbPer1kFrames: null,
        });
        expect(
          validateCoreSingleRunProvenance(report, 'r65-1-stress-final-screenshot', {
            allowDirty: true,
          }),
        ).toEqual([]);
        expect(
          validateRunReport('r65-1-stress-final-screenshot', report, { allowDirty: true }),
        ).toEqual({ ok: true, errors: [] });
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
        rmSync(screenshotDir, { recursive: true, force: true });
      }
    },
    20_000,
  );
});

describe('[R65-2] Pre-warmup death (warmupFrames > 0, measuredFrames === 0) reports wallDurationMs === 0', () => {
  it('returns measuredFrames === 0 and wallDurationMs === 0 when defeat happens on frame 3 during warmupFrames = 10', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 100,
      warmupFrames: 10,
      screenshotsEnabled: false,
    });

    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 100,
        turret: makeTurret(1, false),
        horde: makeHorde(8),
      }),
    );

    const gameLoop = (): void => {
      step += 1;
      box.advanceWallMs(16);
      if (step < 3) {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100 - step * 30,
            turret: makeTurret(1, false),
            horde: makeHorde(8),
          }),
        );
      } else {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 3,
            tide: 1,
            phase: 'defeat',
            hp: 0,
            turret: makeTurret(1, false),
            horde: makeHorde(8),
            meta: makeMeta(step >= 4),
          }),
        );
      }
      box.registerGameRaf(gameLoop);
    };
    box.registerGameRaf(gameLoop);

    let handled = 0;
    for (let i = 0; i < 30; i += 1) {
      if (!box.pumpOneNativeRaf()) break;
      while (handled < box.notifications.length) {
        const n = box.notifications[handled]!;
        handled += 1;
        if (n['type'] === 'end-phase-enter') {
          box.advanceWallMs(25);
          box.resumeFromPause();
        }
      }
      if (box.notifications.some((n) => n['type'] === 'done')) break;
    }

    const res = box.getResult();
    expect(res.outcome).toBe('defeat');
    expect(res.measuredFrames).toBe(0);
    expect(res.combatFrames).toBe(0);
    expect(
      res.wallDurationMs,
      '[R65-2] warmup death with measuredFrames===0 must report wallDurationMs===0 (must not fall back to firstTelemetryWallMs)',
    ).toBe(0);
    expect(res.combatWallDurationMs).toBe(0);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(false);
  });
});

describe('[R68-1] Post-hydration steady-state CDP heap baseline (cold lazy hydration vs T2->end steady leak)', () => {
  it(
    'captures steady-baseline post-GC heap once on first return to T2 combat after upgrade, separates lazy hydration from steady retained delta, deducts host GC pause without inflating screenshotPauseMs, preserves 2-point cdpHeapTimeline, and passes full provenance validation',
    async () => {
      vi.resetModules();

      const expectedSteadyFrame = 9;
      const expectedEndFrame = 20;
      let steadyGcPauseStartMs = -1;

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 16,
        initialHeapTotalMb: 96,
        onCollectGarbagePause: (windowKind, box) => {
          if (windowKind === 'steady-baseline') {
            steadyGcPauseStartMs = box.getWallMs();
            box.advanceWallMs(250);
            box.emitLongTasks([{ startTime: steadyGcPauseStartMs + 5, duration: 180 }]);
          }
        },
        onCollectGarbage: (windowKind) => {
          if (windowKind === 'warmup-complete') {
            return 10;
          }
          if (windowKind === 'steady-baseline') {
            return 22;
          }
          return 23.5;
        },
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb, setHeapTotalMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              kills: 0,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 5) {
              // T1 combat (frames 1..5)
              setHeapUsedMb(18);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: step * 2,
                  turret: makeTurret(1, false),
                  horde: makeHorde(10),
                }),
              );
            } else if (step <= 8) {
              // T1 -> T2 upgrade draft (frames 6..8): triggers lazy UI text hydration
              setHeapUsedMb(30);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 5,
                  tide: 1,
                  phase: 'upgrade',
                  activeDraftKind: 'rule_card',
                  upgradeChoices: [
                    { id: 'chassis-kill-vent', name: '击杀散热', kind: 'rule_card' },
                  ],
                  hp: 100,
                  kills: 10,
                  turret: makeTurret(1, false),
                  horde: makeHorde(0),
                }),
              );
            } else if (step <= 13) {
              // T2 combat (frames 9..13): frame 9 is first combat frame after upgrade -> steady-baseline fires ONCE
              setHeapUsedMb(36);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step - 3,
                  tide: 2,
                  phase: 'combat',
                  hp: 95,
                  kills: 10 + (step - 8) * 3,
                  turret: makeTurret(1, false),
                  horde: makeHorde(14),
                }),
              );
            } else if (step <= 16) {
              // T2 -> T3 upgrade draft (frames 14..16): subsequent upgrade MUST NOT re-trigger steady-baseline
              setHeapUsedMb(40);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 10,
                  tide: 2,
                  phase: 'upgrade',
                  activeDraftKind: 'field_tuning',
                  upgradeChoices: [
                    { id: 'tuning-feed-servo', name: '供弹伺服', kind: 'field_tuning' },
                  ],
                  hp: 95,
                  kills: 25,
                  turret: makeTurret(1, false),
                  horde: makeHorde(0),
                }),
              );
            } else if (step <= 20) {
              // T3 combat (frames 17..20)
              setHeapUsedMb(44);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step - 6,
                  tide: 3,
                  phase: 'combat',
                  hp: 80,
                  kills: 25 + (step - 16) * 4,
                  turret: makeTurret(1, false),
                  horde: makeHorde(18),
                }),
              );
            } else {
              // T3 defeat + settlement (frames 21..22)
              setHeapUsedMb(46);
              setHeapTotalMb(96);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 15,
                  tide: 3,
                  phase: 'defeat',
                  hp: 0,
                  kills: 41,
                  turret: makeTurret(1, false),
                  horde: makeHorde(18),
                  meta: makeMeta(step >= 22),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 200,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        // steady-baseline notification fires strictly ONCE on first T2 combat frame (not again on T3)
        const steadyNotifs = mock.notificationsSeen.filter((n) => n['type'] === 'steady-baseline');
        expect(steadyNotifs).toHaveLength(1);
        expect(steadyNotifs[0]).toMatchObject({
          type: 'steady-baseline',
          frame: expectedSteadyFrame,
          tide: 2,
          phase: 'combat',
        });

        const steadyCalls = mock.recordedHeapCalls.filter(
          (c) => c.pausedWindow === 'steady-baseline',
        );
        expect(steadyCalls.map((c) => c.method)).toEqual([
          'HeapProfiler.collectGarbage',
          'Performance.getMetrics',
        ]);
        expect(steadyGcPauseStartMs).toBeGreaterThan(0);

        // Cold start vs lazy hydration vs steady retained deltas
        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.performance.cdpPostGcStartMb).toBe(10);
        expect(report.performance.cdpPostGcStartFrame).toBe(0);
        expect(report.performance.cdpPostGcSteadyStartMb).toBe(22);
        expect(report.performance.cdpPostGcSteadyStartFrame).toBe(expectedSteadyFrame);
        expect(report.performance.cdpPostGcEndMb).toBe(23.5);
        expect(report.performance.cdpPostGcEndFrame).toBe(expectedEndFrame);
        expect(report.performance.cdpLazyHydrationDeltaMb).toBe(12);
        expect(report.performance.cdpSteadyRetainedDeltaMb).toBe(1.5);
        expect(report.performance.cdpRetainedDeltaMb).toBe(13.5);

        // 250ms host GC pause is deducted from wallDurationMs while screenshotPauseMs stays 0 (screenshotsEnabled=false)
        expect(report.environment.screenshotsEnabled).toBe(false);
        expect(report.performance.screenshotPauseMs).toBe(0);
        // 20 measured frames * 4ms = 80ms exact (250ms host GC pause fully deducted)
        expect(report.performance.wallDurationMs).toBe(80);
        // 14 combat frames (frames 1..5, 9..13, 17..20) * 4ms = 56ms exact
        expect(report.performance.combatWallDurationMs).toBe(56);
        expect(report.performance.combatLongTaskCount).toBe(0);
        // 20 measured frames - 1 start baseline - 1 steady-baseline pause boundary drop = 18
        expect(report.performance.rafDtMs.count).toBe(18);
        expect(report.performance.rafDtMs.max).toBe(4);

        // cdpHeapTimeline preserves the orthogonal 2-point [warmupStart, end] contract
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 0, tide: 1, usedMb: 10 },
          { frame: expectedEndFrame, tide: 3, usedMb: 23.5 },
        ]);

        // Full provenance & run report validation pass cleanly
        expect(
          validateCoreSingleRunProvenance(report, 'r68-1-normal-steady-baseline', {
            allowDirty: true,
          }),
        ).toEqual([]);
        expect(
          validateRunReport('r68-1-normal-steady-baseline', report, { allowDirty: true }),
        ).toEqual({ ok: true, errors: [] });
        expect(
          validateRunProvenance(
            {
              ...report,
              environment: {
                ...report.environment,
                gitDirty: false,
                gameDirty: false,
                qaHarnessDirty: false,
              },
            },
            'r68-1-normal-steady-baseline',
          ),
        ).toEqual([]);
        // [R71-3] Normal screenshot-free allows 1 steady-baseline rAF drop (count=18) but rejects 2 drops (count=17)
        const normalExcessDropIssues = validateCoreSingleRunProvenance(
          {
            ...report,
            performance: {
              ...report.performance,
              rafDtMs: { ...report.performance.rafDtMs, count: 17 },
              combatRafDtMs: {
                ...report.performance.combatRafDtMs,
                count: Math.min(report.performance.combatRafDtMs.count, 17),
              },
            },
          },
          'r68-1-normal-excess-raf-drop',
          { allowDirty: true },
        );
        expect(
          normalExcessDropIssues.some((e) =>
            e.includes('performance.rafDtMs.count=17 is below minimum expected 18'),
          ),
          `Expected excess rAF drop rejection (got: ${normalExcessDropIssues.join(' | ')})`,
        ).toBe(true);
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'emits 0 steady-baseline notifications and null steady fields on T1 defeat (no upgrade seen) and in stress mode',
    async () => {
      // (a) Normal mode T1 defeat without ever entering upgrade phase
      vi.resetModules();
      const mockT1Defeat = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 15,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 10 : 14),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 6) {
              setHeapUsedMb(20);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100 - step * 10,
                  kills: step,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                }),
              );
            } else {
              setHeapUsedMb(26);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 7,
                  tide: 1,
                  phase: 'defeat',
                  hp: 0,
                  kills: 6,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                  meta: makeMeta(step >= 8),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockT1Defeat.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const reportT1 = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(mockT1Defeat.notificationsSeen.filter((n) => n['type'] === 'steady-baseline')).toEqual(
          [],
        );
        expect(reportT1.performance.cdpPostGcStartMb).toBe(10);
        expect(reportT1.performance.cdpPostGcEndMb).toBe(14);
        expect(reportT1.performance.cdpRetainedDeltaMb).toBe(4);
        expect(reportT1.performance.cdpPostGcSteadyStartMb).toBeNull();
        expect(reportT1.performance.cdpPostGcSteadyStartFrame).toBeNull();
        expect(reportT1.performance.cdpLazyHydrationDeltaMb).toBeNull();
        expect(reportT1.performance.cdpSteadyRetainedDeltaMb).toBeNull();
        // 6 measured frames * 4ms = 24ms exact
        expect(reportT1.performance.wallDurationMs).toBe(24);
        expect(
          validateCoreSingleRunProvenance(reportT1, 'r68-1-t1-defeat', { allowDirty: true }),
        ).toEqual([]);
        expect(validateRunReport('r68-1-t1-defeat', reportT1, { allowDirty: true })).toEqual({
          ok: true,
          errors: [],
        });
        // [R71-3] Tide-1 defeat never pauses for steady-baseline -> 0 extra rAF drops allowed (count=4 rejected)
        const t1MeasuredFrames = reportT1.performance.measuredFrames;
        expect(t1MeasuredFrames).toBe(6);
        expect(reportT1.performance.rafDtMs.count).toBe(t1MeasuredFrames - 1);
        const t1ExcessDropIssues = validateCoreSingleRunProvenance(
          {
            ...reportT1,
            performance: {
              ...reportT1.performance,
              rafDtMs: { ...reportT1.performance.rafDtMs, count: t1MeasuredFrames - 2 },
              combatRafDtMs: { ...reportT1.performance.combatRafDtMs, count: t1MeasuredFrames - 2 },
            },
          },
          'r68-1-t1-excess-raf-drop',
          { allowDirty: true },
        );
        expect(
          t1ExcessDropIssues.some((e) =>
            e.includes(
              `performance.rafDtMs.count=${t1MeasuredFrames - 2} is below minimum expected ${t1MeasuredFrames - 1}`,
            ),
          ),
          `Expected T1 defeat rAF drop rejection (got: ${t1ExcessDropIssues.join(' | ')})`,
        ).toBe(true);

        // [R71-3 R2] Spoofed cdpPostGcSteadyStartFrame on a Tide-1 defeat must NOT unlock extra rAF drop slack
        for (const spoofedSteadyFrame of [1, 999_999]) {
          const spoofIssues = validateCoreSingleRunProvenance(
            {
              ...reportT1,
              performance: {
                ...reportT1.performance,
                cdpPostGcSteadyStartFrame: spoofedSteadyFrame,
                rafDtMs: { ...reportT1.performance.rafDtMs, count: t1MeasuredFrames - 2 },
                combatRafDtMs: {
                  ...reportT1.performance.combatRafDtMs,
                  count: t1MeasuredFrames - 2,
                },
              },
            },
            `r68-1-t1-spoofed-steady-frame-${spoofedSteadyFrame}`,
            { allowDirty: true },
          );
          expect(
            spoofIssues.some((e) =>
              e.includes(
                `performance.rafDtMs.count=${t1MeasuredFrames - 2} is below minimum expected ${t1MeasuredFrames - 1}`,
              ),
            ),
            `Expected T1 defeat rAF drop rejection even with spoofed cdpPostGcSteadyStartFrame=${spoofedSteadyFrame} (got: ${spoofIssues.join(' | ')})`,
          ).toBe(true);
        }

        // [R71-3 R2] --start-tide=N same-tide endings never clear a tide -> 0 steady-baseline drop slack;
        // clearing at least one tide (finalTide > startTide) allows 1 drop and rejects 2 drops.
        const tide1PerfSlice = reportT1.performance.perfByTide['1']!;
        const tide1Peak = reportT1.gameplay.peakConcurrentByTide['1'] ?? 0;
        const makeStartTideReport = (
          startTide: number,
          finalTide: number,
          rafCount: number,
        ): PlaytestRunReport => {
          const nextGameplay: PlaytestRunReport['gameplay'] = {
            ...reportT1.gameplay,
            startTide,
            requestedStartTide: startTide,
            finalTide,
            peakConcurrentByTide: { [String(finalTide)]: tide1Peak },
            tideTimeline: reportT1.gameplay.tideTimeline.map((entry) => ({
              ...entry,
              tide: finalTide,
            })),
            bossEncounters: reportT1.gameplay.bossEncounters.map((enc) => ({
              ...enc,
              tide: Math.max(startTide, Math.min(finalTide, enc.tide)),
            })),
            deathContext:
              reportT1.gameplay.deathContext !== null
                ? { ...reportT1.gameplay.deathContext, tide: finalTide }
                : null,
          };
          return {
            ...reportT1,
            environment: {
              ...reportT1.environment,
              startTide,
              unlockAllCards: true,
            },
            gameplay: nextGameplay,
            difficultyGate: evaluateDifficultyGate(nextGameplay, reportT1.mode),
            performance: {
              ...reportT1.performance,
              rafDtMs: { ...reportT1.performance.rafDtMs, count: rafCount },
              combatRafDtMs: {
                ...reportT1.performance.combatRafDtMs,
                count: Math.min(reportT1.performance.combatRafDtMs.count, rafCount),
              },
              perfByTide: { [String(finalTide)]: tide1PerfSlice },
              cdpHeapTimeline: (reportT1.performance.cdpHeapTimeline ?? []).map((pt, idx) => ({
                ...pt,
                tide: idx === 0 ? startTide : finalTide,
              })),
            },
          };
        };

        // --start-tide=10 Tide-10 defeat & --start-tide=20 Tide-20 ending pass at measuredFrames - 1 and reject measuredFrames - 2
        for (const sameTide of [10, 20]) {
          expect(
            validateCoreSingleRunProvenance(
              makeStartTideReport(sameTide, sameTide, t1MeasuredFrames - 1),
              `r68-1-start-tide-${sameTide}-clean`,
              { allowDirty: true },
            ),
          ).toEqual([]);
          const sameTideDropIssues = validateCoreSingleRunProvenance(
            makeStartTideReport(sameTide, sameTide, t1MeasuredFrames - 2),
            `r68-1-start-tide-${sameTide}-same-tide-raf-drop`,
            { allowDirty: true },
          );
          expect(
            sameTideDropIssues.some((e) =>
              e.includes(
                `performance.rafDtMs.count=${t1MeasuredFrames - 2} is below minimum expected ${t1MeasuredFrames - 1}`,
              ),
            ),
            `Expected --start-tide=${sameTide} Tide-${sameTide} ending to reject rafDtMs.count=${t1MeasuredFrames - 2} (got: ${sameTideDropIssues.join(' | ')})`,
          ).toBe(true);
        }

        // Tampering gameplay startTide/requestedStartTide to null while environment.startTide=10 still rejects same-tide drop
        const envOnlyStartTideBase = makeStartTideReport(10, 10, t1MeasuredFrames - 2);
        const envOnlyStartTideDropIssues = validateCoreSingleRunProvenance(
          {
            ...envOnlyStartTideBase,
            gameplay: {
              ...envOnlyStartTideBase.gameplay,
              startTide: null,
              requestedStartTide: null,
            },
          },
          'r68-1-env-only-start-tide-10-raf-drop',
          { allowDirty: true },
        );
        expect(
          envOnlyStartTideDropIssues.some((e) =>
            e.includes(
              `performance.rafDtMs.count=${t1MeasuredFrames - 2} is below minimum expected ${t1MeasuredFrames - 1}`,
            ),
          ),
          `Expected environment.startTide=10 same-tide ending to reject rafDtMs.count=${t1MeasuredFrames - 2} (got: ${envOnlyStartTideDropIssues.join(' | ')})`,
        ).toBe(true);

        // [R71-3 R3] Symmetric 3-way startTide check: gameplay.startTide=1 must not shadow requestedStartTide=10 when environment.startTide=null
        const requestedOnlyStartTideDropIssues = validateCoreSingleRunProvenance(
          {
            ...envOnlyStartTideBase,
            environment: {
              ...envOnlyStartTideBase.environment,
              startTide: null,
            },
            gameplay: {
              ...envOnlyStartTideBase.gameplay,
              startTide: 1,
              requestedStartTide: 10,
            },
          },
          'r68-1-requested-only-start-tide-10-raf-drop',
          { allowDirty: true },
        );
        expect(
          requestedOnlyStartTideDropIssues.some((e) =>
            e.includes(
              `performance.rafDtMs.count=${t1MeasuredFrames - 2} is below minimum expected ${t1MeasuredFrames - 1}`,
            ),
          ),
          `Expected requestedStartTide=10 same-tide ending to reject rafDtMs.count=${t1MeasuredFrames - 2} even when gameplay.startTide=1 and environment.startTide=null (got: ${requestedOnlyStartTideDropIssues.join(' | ')})`,
        ).toBe(true);

        // --start-tide=10 reaching finalTide=11 allows 1 steady-baseline drop (measuredFrames - 2)
        expect(
          validateCoreSingleRunProvenance(
            makeStartTideReport(10, 11, t1MeasuredFrames - 2),
            'r68-1-start-tide-10-to-11-one-drop',
            { allowDirty: true },
          ),
        ).toEqual([]);

        // --start-tide=10 reaching finalTide=11 rejects 2 drops (measuredFrames - 3)
        const startTide10To11ExcessIssues = validateCoreSingleRunProvenance(
          makeStartTideReport(10, 11, t1MeasuredFrames - 3),
          'r68-1-start-tide-10-to-11-two-drops',
          { allowDirty: true },
        );
        expect(
          startTide10To11ExcessIssues.some((e) =>
            e.includes(
              `performance.rafDtMs.count=${t1MeasuredFrames - 3} is below minimum expected ${t1MeasuredFrames - 2}`,
            ),
          ),
          `Expected --start-tide=10 -> finalTide=11 to reject 2 drops rafDtMs.count=${t1MeasuredFrames - 3} (got: ${startTide10To11ExcessIssues.join(' | ')})`,
        ).toBe(true);
      } finally {
        mockT1Defeat.closeActiveClient();
        await mockT1Defeat.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }

      // (b) Stress mode: 0 steady-baseline notifications and all 4 steady fields null
      const mockStress = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 20,
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 12 : 13.5),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              stressTargetCount: 200,
              turret: makeTurret(1, false, 'autocannon'),
              horde: makeHorde(200),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(2);
            setHeapUsedMb(30);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                hp: 100,
                kills: step,
                stressTargetCount: 200,
                turret: makeTurret(1, false, 'autocannon'),
                horde: makeHorde(200),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });
      mockRunnerDependencies(mockStress.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const reportStress = await runPlaytest({
          mode: 'stress',
          turret: 'ashrain',
          policy: 'tactical',
          warmupFrames: 2,
          maxFrames: 12,
          ticksPerFrame: 1,
          noHitstop: true,
          timeoutMs: 10_000,
        });

        expect(mockStress.notificationsSeen.filter((n) => n['type'] === 'steady-baseline')).toEqual(
          [],
        );
        expect(reportStress.gameplay.outcome).toBe('stress_complete');
        expect(reportStress.performance.cdpPostGcStartMb).toBe(12);
        expect(reportStress.performance.cdpPostGcEndMb).toBe(13.5);
        expect(reportStress.performance.cdpRetainedDeltaMb).toBe(1.5);
        expect(reportStress.performance.cdpPostGcSteadyStartMb).toBeNull();
        expect(reportStress.performance.cdpPostGcSteadyStartFrame).toBeNull();
        expect(reportStress.performance.cdpLazyHydrationDeltaMb).toBeNull();
        expect(reportStress.performance.cdpSteadyRetainedDeltaMb).toBeNull();
        // 12 measured frames * 2ms = 24ms exact
        expect(reportStress.performance.wallDurationMs).toBe(24);
        expect(
          validateCoreSingleRunProvenance(reportStress, 'r68-1-stress', { allowDirty: true }),
        ).toEqual([]);
        expect(validateRunReport('r68-1-stress', reportStress, { allowDirty: true })).toEqual({
          ok: true,
          errors: [],
        });
        // [R71-3] Stress screenshot-free never pauses for steady-baseline -> 0 rAF drops allowed (count=10 rejected)
        expect(reportStress.performance.rafDtMs.count).toBe(11);
        const stressExcessDropIssues = validateCoreSingleRunProvenance(
          {
            ...reportStress,
            performance: {
              ...reportStress.performance,
              rafDtMs: { ...reportStress.performance.rafDtMs, count: 10 },
              combatRafDtMs: { ...reportStress.performance.combatRafDtMs, count: 10 },
            },
          },
          'r68-1-stress-excess-raf-drop',
          { allowDirty: true },
        );
        expect(
          stressExcessDropIssues.some((e) =>
            e.includes('performance.rafDtMs.count=10 is below minimum expected 11'),
          ),
          `Expected stress rAF drop rejection (got: ${stressExcessDropIssues.join(' | ')})`,
        ).toBe(true);
      } finally {
        mockStress.closeActiveClient();
        await mockStress.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it(
    'resumes cleanly without deadlocking when collectPostGcHeapMb returns null during steady-baseline, leaving steady fields null while keeping start/end/retained intact',
    async () => {
      vi.resetModules();

      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        failSteadyBaselineGc: true,
        initialHeapUsedMb: 18,
        onCollectGarbagePause: (windowKind, box) => {
          if (windowKind === 'steady-baseline') {
            box.advanceWallMs(250);
          }
        },
        onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 10 : 23.5),
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 4) {
              setHeapUsedMb(18);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: step,
                  turret: makeTurret(1, false),
                  horde: makeHorde(8),
                }),
              );
            } else if (step <= 6) {
              setHeapUsedMb(30);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 4,
                  tide: 1,
                  phase: 'upgrade',
                  activeDraftKind: 'rule_card',
                  upgradeChoices: [
                    { id: 'chassis-kill-vent', name: '击杀散热', kind: 'rule_card' },
                  ],
                  hp: 100,
                  kills: 4,
                  turret: makeTurret(1, false),
                  horde: makeHorde(0),
                }),
              );
            } else if (step <= 10) {
              setHeapUsedMb(36);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step - 2,
                  tide: 2,
                  phase: 'combat',
                  hp: 80,
                  kills: step,
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                }),
              );
            } else {
              setHeapUsedMb(42);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 9,
                  tide: 2,
                  phase: 'defeat',
                  hp: 0,
                  kills: 10,
                  turret: makeTurret(1, false),
                  horde: makeHorde(12),
                  meta: makeMeta(step >= 12),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          warmupFrames: 0,
          maxFrames: 100,
          ticksPerFrame: 1,
          timeoutMs: 10_000,
        });

        expect(mock.notificationsSeen.filter((n) => n['type'] === 'steady-baseline')).toHaveLength(
          1,
        );
        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.performance.cdpPostGcSteadyStartMb).toBeNull();
        expect(report.performance.cdpPostGcSteadyStartFrame).toBeNull();
        expect(report.performance.cdpLazyHydrationDeltaMb).toBeNull();
        expect(report.performance.cdpSteadyRetainedDeltaMb).toBeNull();
        expect(report.performance.cdpPostGcStartMb).toBe(10);
        expect(report.performance.cdpPostGcEndMb).toBe(23.5);
        expect(report.performance.cdpRetainedDeltaMb).toBe(13.5);
        expect(report.performance.screenshotPauseMs).toBe(0);
        // 10 measured frames * 4ms = 40ms exact (250ms host GC pause fully deducted even when GC throws)
        expect(report.performance.wallDurationMs).toBe(40);
        // 8 combat frames (frames 1..4, 7..10) * 4ms = 32ms exact
        expect(report.performance.combatWallDurationMs).toBe(32);
        // 10 measured frames - 1 start baseline - 1 steady-baseline pause boundary drop = 8
        expect(report.performance.rafDtMs.count).toBe(8);
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 0, tide: 1, usedMb: 10 },
          { frame: 10, tide: 2, usedMb: 23.5 },
        ]);
        expect(
          validateCoreSingleRunProvenance(report, 'r68-1-steady-gc-null', { allowDirty: true }),
        ).toEqual([]);
        expect(validateRunReport('r68-1-steady-gc-null', report, { allowDirty: true })).toEqual({
          ok: true,
          errors: [],
        });
        expect(
          validateRunProvenance(
            {
              ...report,
              environment: {
                ...report.environment,
                gitDirty: false,
                gameDirty: false,
                qaHarnessDirty: false,
              },
            },
            'r68-1-steady-gc-null',
          ),
        ).toEqual([]);
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    },
    20_000,
  );

  it('defers steady-baseline cleanly to the next combat frame when a screenshot pause occurs on the exact first post-upgrade combat frame, without dropping steady-baseline or mixing pause buckets', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 120,
      warmupFrames: 0,
      screenshotsEnabled: true,
      steadyBaselineEnabled: true,
    });

    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 100,
        turret: makeTurret(1, false),
        horde: makeHorde(6),
      }),
    );

    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      if (step <= 60) {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(6),
          }),
        );
      } else if (step <= 62) {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 60,
            tide: 1,
            phase: 'upgrade',
            activeDraftKind: 'rule_card',
            upgradeChoices: [{ id: 'chassis-kill-vent', name: '击杀散热', kind: 'rule_card' }],
            hp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(0),
          }),
        );
      } else if (step <= 66) {
        // Frame 63 (> 60) enters T2 combat WITH redline=true -> redline-or-overheat screenshot fires on Frame 63;
        // steady-baseline MUST NOT be lost and MUST fire once on Frame 64!
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step - 2,
            tide: 2,
            phase: 'combat',
            hp: 100,
            turret: {
              ...makeTurret(1, false),
              heat: 82,
              inRedlineZone: true,
              redlineDamageBonus: 0.45,
            },
            horde: makeHorde(8),
          }),
        );
      } else {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 65,
            tide: 2,
            phase: 'defeat',
            hp: 0,
            turret: makeTurret(1, false),
            horde: makeHorde(8),
            meta: makeMeta(step >= 68),
          }),
        );
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    let handled = 0;
    for (let i = 0; i < 120; i += 1) {
      if (!box.pumpOneNativeRaf()) break;
      while (handled < box.notifications.length) {
        const n = box.notifications[handled]!;
        handled += 1;
        if (n['type'] === 'warmup-complete' || n['type'] === 'end-phase-enter') {
          box.resumeFromPause();
        } else if (n['type'] === 'screenshot') {
          if (n['key'] === 'redline-or-overheat') {
            box.advanceWallMs(80);
          }
          box.resumeFromPause();
        } else if (n['type'] === 'steady-baseline') {
          box.advanceWallMs(250);
          box.resumeFromPause();
        }
      }
      if (box.notifications.some((n) => n['type'] === 'done')) break;
    }

    const redlineShots = box.notifications.filter(
      (n) => n['type'] === 'screenshot' && n['key'] === 'redline-or-overheat',
    );
    const steadyNotifs = box.notifications.filter((n) => n['type'] === 'steady-baseline');
    expect(redlineShots).toHaveLength(1);
    expect(redlineShots[0]?.['frame']).toBe(63);
    expect(steadyNotifs).toHaveLength(1);
    expect(steadyNotifs[0]?.['frame']).toBe(64);

    const res = box.getResult();
    expect(res.outcome).toBe('defeat');
    // screenshotPauseMs tracks ONLY the 80ms screenshot pause (never includes the 250ms host GC pause)
    expect(res.screenshotPauseMs).toBe(80);
    // 66 measured frames * 4ms = 264ms (both 80ms screenshot pause and 250ms host GC pause deducted)
    expect(res.wallDurationMs).toBe(264);
    // 66 measured frames - 1 start baseline - 1 screenshot pause - 1 steady-baseline pause = 63
    expect(res.rafDtMs).toHaveLength(63);
  });

  it('[R71-3/R71-6] cancels native rAF on steady-baseline pause and resets prevRealRafMs/prevCombatEndWallMs on resume so 16.67ms vsync rafDtMs/combatRafDtMs stay undistorted across post-resume latency jitter', () => {
    const FRAME_INTERVAL_MS = 16.67;
    const WORK_MS = 3;
    const IDLE_GAP_MS = FRAME_INTERVAL_MS - WORK_MS;
    const HOST_GC_PAUSE_MS = 250;

    const runVsyncSteadyScenario = (postResumeLatencyMs: number): {
      readonly result: HarnessResultPayload;
      readonly staleNativeRafFiredWhilePaused: boolean;
    } => {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 60,
        warmupFrames: 0,
        screenshotsEnabled: false,
        steadyBaselineEnabled: true,
      });

      let step = 0;
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 100,
          turret: makeTurret(1, false),
          horde: makeHorde(8),
        }),
      );

      const loop = (): void => {
        step += 1;
        box.advanceWallMs(WORK_MS);
        if (step <= 5) {
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: step,
              tide: 1,
              phase: 'combat',
              hp: 100,
              kills: step * 2,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );
        } else if (step <= 7) {
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 5,
              tide: 1,
              phase: 'upgrade',
              activeDraftKind: 'rule_card',
              upgradeChoices: [{ id: 'chassis-kill-vent', name: '击杀散热', kind: 'rule_card' }],
              hp: 100,
              kills: 10,
              turret: makeTurret(1, false),
              horde: makeHorde(0),
            }),
          );
        } else if (step <= 13) {
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: step - 2,
              tide: 2,
              phase: 'combat',
              hp: 85,
              kills: 10 + (step - 7) * 3,
              appliedUpgrades: ['chassis-kill-vent'],
              turret: makeTurret(1, false),
              horde: makeHorde(12),
            }),
          );
        } else {
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 12,
              tide: 2,
              phase: 'defeat',
              hp: 0,
              kills: 28,
              appliedUpgrades: ['chassis-kill-vent'],
              turret: makeTurret(1, false),
              horde: makeHorde(12),
              meta: makeMeta(step >= 15),
            }),
          );
        }
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      let handled = 0;
      let staleNativeRafFiredWhilePaused = false;
      let skipNextIdleGap = true;

      for (let i = 0; i < 40; i += 1) {
        if (!skipNextIdleGap) {
          box.advanceWallMs(IDLE_GAP_MS);
        }
        skipNextIdleGap = false;
        if (!box.pumpOneNativeRaf()) break;

        while (handled < box.notifications.length) {
          const n = box.notifications[handled]!;
          handled += 1;
          if (n['type'] === 'warmup-complete') {
            box.resumeFromPause();
            skipNextIdleGap = true;
          } else if (n['type'] === 'steady-baseline') {
            // [R71-3] cancelScheduledNativeRaf() must have cleared the pending native rAF while paused
            staleNativeRafFiredWhilePaused = box.pumpOneNativeRaf();
            box.advanceWallMs(HOST_GC_PAUSE_MS);
            box.resumeFromPause();
            // Simulate realistic post-resume vsync/scheduler jitter before next native rAF fires
            box.advanceWallMs(postResumeLatencyMs);
            skipNextIdleGap = true;
          } else if (n['type'] === 'end-phase-enter') {
            box.resumeFromPause();
            skipNextIdleGap = true;
          }
        }
        if (box.notifications.some((n) => n['type'] === 'done')) break;
      }

      return { result: box.getResult(), staleNativeRafFiredWhilePaused };
    };

    // Case A: +45ms post-resume latency (old prevRealRafMs += hostGcPauseDeltaMs spiked max to 48ms)
    const slowResume = runVsyncSteadyScenario(45);
    const slowRafStats = computePercentiles(slowResume.result.rafDtMs);
    const slowCombatRafStats = computePercentiles(slowResume.result.combatRafDtMs);
    expect(slowResume.result.outcome).toBe('defeat');
    expect(slowResume.result.measuredFrames).toBe(13);
    expect(slowRafStats.min).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(slowRafStats.max).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(slowCombatRafStats.min).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(slowCombatRafStats.max).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(slowRafStats.count).toBe(11);
    expect(slowCombatRafStats.count).toBe(8);
    // Expected combatWallDurationMs: (3 + 4*16.67) + 3 + 3 + (4*16.67) = 142.36ms (excludes +45ms resume latency)
    expect(slowResume.result.combatWallDurationMs).toBeCloseTo(142.36, 2);
    // Expected wallDurationMs: (7*16.67 + 3) + 45 + (4*16.67 + 3) = 234.37ms (250ms host GC pause deducted)
    expect(slowResume.result.wallDurationMs).toBeCloseTo(234.37, 2);
    expect(
      slowResume.staleNativeRafFiredWhilePaused,
      '[R71-3] native rAF must be cancelled immediately when entering steady-baseline pause',
    ).toBe(false);

    // Case B: +2ms fast post-resume alignment (old prevRealRafMs += hostGcPauseDeltaMs dipped min to 5ms)
    const fastResume = runVsyncSteadyScenario(2);
    const fastRafStats = computePercentiles(fastResume.result.rafDtMs);
    const fastCombatRafStats = computePercentiles(fastResume.result.combatRafDtMs);
    expect(fastRafStats.min).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(fastRafStats.max).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(fastCombatRafStats.min).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(fastCombatRafStats.max).toBeCloseTo(FRAME_INTERVAL_MS, 2);
    expect(fastRafStats.count).toBe(11);
    expect(fastCombatRafStats.count).toBe(8);
    expect(fastResume.result.combatWallDurationMs).toBeCloseTo(142.36, 2);
    expect(fastResume.result.wallDurationMs).toBeCloseTo(191.37, 2);
    expect(fastResume.staleNativeRafFiredWhilePaused).toBe(false);
  });

  it(
    '[R71-6] runPlaytest E2E with screenshotsEnabled=true bridges deferred steady-baseline alongside mid-run and final screenshots with valid steady deltas and validateRunProvenance === []',
    async () => {
      vi.resetModules();

      const screenshotDir = mkdtempSync(join(tmpdir(), 'ashtide-r68-1-screenshots-steady-'));
      const mock = createManagedMockCdpHarness({
        omitPerformanceMemory: true,
        initialHeapUsedMb: 16,
        initialHeapTotalMb: 96,
        screenshotPngBase64: makeValidSyntheticPngBase64(12_000),
        onCaptureScreenshotPause: (box) => {
          box.advanceWallMs(80);
        },
        onCollectGarbagePause: (windowKind, box) => {
          if (windowKind === 'steady-baseline') {
            box.advanceWallMs(250);
          }
        },
        onCollectGarbage: (windowKind) => {
          if (windowKind === 'warmup-complete') {
            return 10;
          }
          if (windowKind === 'steady-baseline') {
            return 22;
          }
          return 23.5;
        },
        setupGame: ({ box, setCurrentFrame, setHeapUsedMb, setHeapTotalMb }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              kills: 0,
              turret: makeTurret(1, false),
              horde: makeHorde(8),
            }),
          );

          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            if (step <= 60) {
              setHeapUsedMb(18);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step,
                  tide: 1,
                  phase: 'combat',
                  hp: 100,
                  kills: step,
                  turret: makeTurret(1, false),
                  horde: makeHorde(10),
                }),
              );
            } else if (step <= 62) {
              setHeapUsedMb(30);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 60,
                  tide: 1,
                  phase: 'upgrade',
                  activeDraftKind: 'rule_card',
                  upgradeChoices: [
                    { id: 'chassis-kill-vent', name: '击杀散热', kind: 'rule_card' },
                  ],
                  hp: 100,
                  kills: 60,
                  turret: makeTurret(1, false),
                  horde: makeHorde(0),
                }),
              );
            } else if (step <= 66) {
              // Frame 63 triggers redline-or-overheat screenshot, deferring steady-baseline to Frame 64
              setHeapUsedMb(36);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: step - 2,
                  tide: 2,
                  phase: 'combat',
                  hp: 90,
                  kills: 60 + (step - 62) * 2,
                  turret: {
                    ...makeTurret(1, false),
                    heat: 82,
                    inRedlineZone: true,
                    redlineDamageBonus: 0.45,
                  },
                  horde: makeHorde(14),
                }),
              );
            } else {
              setHeapUsedMb(44);
              setHeapTotalMb(96);
              box.setTelemetry(
                makeTelemetrySnapshot({
                  tick: 65,
                  tide: 2,
                  phase: 'defeat',
                  hp: 0,
                  kills: 68,
                  turret: makeTurret(1, false),
                  horde: makeHorde(14),
                  meta: makeMeta(step >= 68),
                }),
              );
            }
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

      mockRunnerDependencies(mock.CdpClientClass);

      try {
        const { runPlaytest } = await import('../../tools/playtest/runner.ts');
        const report = await runPlaytest({
          mode: 'normal',
          turret: 'ashrain',
          policy: 'dumb',
          seed: 20261129,
          warmupFrames: 0,
          maxFrames: 200,
          ticksPerFrame: 1,
          screenshotDir,
          timeoutMs: 10_000,
        });

        expect(report.environment.screenshotsEnabled).toBe(true);
        expect(report.screenshots.map((s) => ({ key: s.key, frame: s.frame }))).toEqual([
          { key: 'redline-or-overheat', frame: 63 },
          { key: 'final', frame: 68 },
        ]);

        const steadyNotifs = mock.notificationsSeen.filter((n) => n['type'] === 'steady-baseline');
        expect(steadyNotifs).toHaveLength(1);
        expect(steadyNotifs[0]).toMatchObject({
          type: 'steady-baseline',
          frame: 64,
          tide: 2,
          phase: 'combat',
        });

        expect(report.gameplay.outcome).toBe('defeat');
        expect(report.performance.cdpPostGcStartMb).toBe(10);
        expect(report.performance.cdpPostGcStartFrame).toBe(0);
        expect(report.performance.cdpPostGcSteadyStartMb).toBe(22);
        expect(report.performance.cdpPostGcSteadyStartFrame).toBe(64);
        expect(report.performance.cdpPostGcEndMb).toBe(23.5);
        expect(report.performance.cdpPostGcEndFrame).toBe(66);
        expect(report.performance.cdpLazyHydrationDeltaMb).toBe(12);
        expect(report.performance.cdpSteadyRetainedDeltaMb).toBe(1.5);
        expect(report.performance.cdpRetainedDeltaMb).toBe(13.5);

        // screenshotPauseMs isolates the 80ms mid-run screenshot pause; wallDurationMs excludes both 80ms + 250ms GC
        expect(report.performance.screenshotPauseMs).toBe(80);
        expect(report.performance.wallDurationMs).toBe(264);
        // 66 measured frames - 1 start baseline - 1 redline screenshot - 1 steady-baseline = 63
        expect(report.performance.rafDtMs.count).toBe(63);
        expect(report.performance.cdpHeapTimeline).toEqual([
          { frame: 0, tide: 1, usedMb: 10 },
          { frame: 66, tide: 2, usedMb: 23.5 },
        ]);

        expect(
          validateCoreSingleRunProvenance(report, 'r68-1-screenshots-steady-baseline', {
            allowDirty: true,
          }),
        ).toEqual([]);
        expect(
          validateRunReport('r68-1-screenshots-steady-baseline', report, { allowDirty: true }),
        ).toEqual({ ok: true, errors: [] });
        expect(
          validateRunProvenance(
            {
              ...report,
              environment: {
                ...report.environment,
                gitDirty: false,
                gameDirty: false,
                qaHarnessDirty: false,
              },
            },
            'r68-1-screenshots-steady-baseline',
          ),
        ).toEqual([]);
      } finally {
        mock.closeActiveClient();
        await mock.waitForSimExit();
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
        rmSync(screenshotDir, { recursive: true, force: true });
      }
    },
    20_000,
  );
});

function makeAsherSnapshot(
  overrides: Partial<TelemetryAsherSnapshot> = {},
): TelemetryAsherSnapshot {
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
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? 100,
    maxHp: overrides.maxHp ?? 100,
    shield: overrides.shield ?? 0,
    telegraphKind: overrides.telegraphKind ?? null,
    telegraphTicksLeft: overrides.telegraphTicksLeft ?? 0,
    eliteAffix: overrides.eliteAffix ?? null,
    snareTicksLeft: overrides.snareTicksLeft ?? 0,
    flashing: overrides.flashing ?? false,
    invulnerable: overrides.invulnerable ?? false,
    summonerBossId: overrides.summonerBossId ?? null,
    shieldTetherActive: overrides.shieldTetherActive ?? false,
    effectiveHardness: overrides.effectiveHardness ?? 0,
    hasNegativeStatus: overrides.hasNegativeStatus ?? false,
  };
}

describe('[R74-1] cancelScheduledNativeRaf on warmup-complete & end-phase-enter pause boundaries', () => {
  it('cancels pending native rAF immediately on warmup-complete (warmupFrames=2) and arms a fresh native rAF cleanly on resumeFromPause()', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 10,
      warmupFrames: 2,
      screenshotsEnabled: false,
    });

    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 100,
        turret: makeTurret(1, false),
        horde: makeHorde(4),
      }),
    );

    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: step,
          tide: 1,
          phase: 'combat',
          hp: 100,
          kills: step,
          turret: makeTurret(1, false),
          horde: makeHorde(6),
        }),
      );
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    // Warmup frame 1 -> still warming up
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(false);

    // Warmup frame 2 === warmupFrames -> emits warmup-complete and MUST cancel pending native rAF
    expect(box.pumpOneNativeRaf()).toBe(true);
    const warmupNotifs = box.notifications.filter((n) => n['type'] === 'warmup-complete');
    expect(warmupNotifs).toHaveLength(1);
    expect(warmupNotifs[0]?.['frame']).toBe(2);
    expect(
      box.pumpOneNativeRaf(),
      '[R74-1] warmup-complete (warmupFrames>0) must cancel scheduled native rAF immediately',
    ).toBe(false);
    expect(box.getResult().renderedFrames).toBe(2);
    expect(box.getResult().measuredFrames).toBe(0);

    // Resume from warmup-complete must arm a fresh native rAF cleanly
    box.resumeFromPause();
    expect(
      box.pumpOneNativeRaf(),
      '[R74-1] resumeFromPause() after warmup-complete must arm a fresh native rAF',
    ).toBe(true);
    expect(box.getResult().renderedFrames).toBe(3);
    expect(box.getResult().measuredFrames).toBe(1);
  });

  it('cancels pending native rAF immediately on end-phase-enter and arms a fresh native rAF cleanly on resumeFromPause() through settlement done', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 20,
      warmupFrames: 2,
      screenshotsEnabled: false,
    });

    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 100,
        turret: makeTurret(1, false),
        horde: makeHorde(4),
      }),
    );

    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      if (step <= 5) {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100,
            kills: step,
            turret: makeTurret(1, false),
            horde: makeHorde(6),
          }),
        );
      } else {
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 6,
            tide: 1,
            phase: 'defeat',
            hp: 0,
            kills: 5,
            turret: makeTurret(1, false),
            horde: makeHorde(6),
            meta: makeMeta(step >= 8),
          }),
        );
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    // Pump warmup frames 1..2 and resume past warmup-complete
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
    box.resumeFromPause();

    // Pump measured combat frames 3..5 and lethal frame 6 entering defeat -> end-phase-enter
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'end-phase-enter')).toBe(false);
    expect(box.pumpOneNativeRaf()).toBe(true);

    const endPhaseNotifs = box.notifications.filter((n) => n['type'] === 'end-phase-enter');
    expect(endPhaseNotifs).toHaveLength(1);
    expect(endPhaseNotifs[0]?.['frame']).toBe(5);
    expect(
      box.pumpOneNativeRaf(),
      '[R74-1] end-phase-enter must cancel scheduled native rAF immediately',
    ).toBe(false);

    // Resume from end-phase-enter must arm a fresh native rAF cleanly and finish settlement -> done
    box.resumeFromPause();
    expect(
      box.pumpOneNativeRaf(),
      '[R74-1] resumeFromPause() after end-phase-enter must arm a fresh native rAF',
    ).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      if (box.notifications.some((n) => n['type'] === 'done')) break;
      if (!box.pumpOneNativeRaf()) break;
    }

    expect(box.notifications.some((n) => n['type'] === 'done')).toBe(true);
    expect(box.pumpOneNativeRaf()).toBe(false);
    const res = box.getResult();
    expect(res.finished).toBe(true);
    expect(res.outcome).toBe('defeat');
    expect(res.measuredFrames).toBe(3);
  });
});

describe('[R74-7] Desktop-only empty-road tactical RMB discipline vs Mobile touch parity', () => {
  function runSingleCombatDecision(params: {
    readonly mobile: boolean;
    readonly policy: 'tactical' | 'dumb';
    readonly initialTelemetry: TelemetrySnapshot;
    readonly nextTelemetry?: TelemetrySnapshot;
  }): {
    readonly box: VmHarnessSandbox;
    readonly rmbAfterFrame1: boolean;
    readonly rmbAfterFrame2: boolean;
  } {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashlance',
      policy: params.policy,
      mobile: params.mobile,
      maxFrames: 20,
      warmupFrames: 0,
      screenshotsEnabled: false,
    });

    box.setTelemetry(params.initialTelemetry);
    let step = 0;
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      if (step === 1 && params.nextTelemetry) {
        box.setTelemetry(params.nextTelemetry);
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    // Pump initial boot -> frame-0 warmup-complete pause, then resume
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
    box.resumeFromPause();

    // Frame 1 executes applyBotPolicy(initialTelemetry)
    expect(box.pumpOneNativeRaf()).toBe(true);
    const rmbAfterFrame1 = box.isRmbDown();

    // Frame 2 executes applyBotPolicy(nextTelemetry)
    let rmbAfterFrame2 = rmbAfterFrame1;
    if (params.nextTelemetry) {
      expect(box.pumpOneNativeRaf()).toBe(true);
      rmbAfterFrame2 = box.isRmbDown();
    }

    return { box, rmbAfterFrame1, rmbAfterFrame2 };
  }

  function makeLanceTurret(
    overrides: Partial<TelemetrySnapshot['turret']> = {},
  ): TelemetrySnapshot['turret'] {
    return {
      id: 'ashlance',
      shotsFired: 0,
      heat: 25,
      maxHeat: 100,
      overheated: false,
      throttleTier: 1,
      throttleLabel: '标准',
      inRedlineZone: false,
      redlineDamageBonus: 0,
      ...overrides,
    };
  }

  it('Desktop tactical holds RMB on empty road (and invulnerable Boss walk-in) for #07, #49 (incl. empowered shots), #21, #26, #25, or warm barrel (heat >= 68%) and releases RMB on engageable target', () => {
    // 1. #07 chassis-cold-bore-chamber (heat=25) on empty road -> holds RMB, then releases when asher appears
    const coldBore = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 10,
        ashers: [],
        appliedUpgrades: ['chassis-cold-bore-chamber'],
        turret: makeLanceTurret({ heat: 25 }),
      }),
      nextTelemetry: makeTelemetrySnapshot({
        tick: 11,
        ashers: [makeAsherSnapshot({ id: 101, simY: 360 })],
        appliedUpgrades: ['chassis-cold-bore-chamber'],
        turret: makeLanceTurret({ heat: 25 }),
      }),
    });
    expect(
      coldBore.rmbAfterFrame1,
      '[R74-7] Desktop tactical with #07 cold-bore at heat=25 must hold RMB on empty road',
    ).toBe(true);
    expect(
      coldBore.rmbAfterFrame2,
      '[R74-7] Desktop tactical must release RMB once an engageable target enters the road',
    ).toBe(false);
    expect(
      coldBore.box.mouseEvents.some((e) => e.type === 'mouseup' && e.button === 2),
      '[R74-7] Desktop tactical must dispatch mouseup(button=2) when releasing RMB for an engageable target',
    ).toBe(true);
    expect(coldBore.box.touchEvents).toHaveLength(0);

    // 2. #49 survival-aegis-discharge: T2 shot fires with ventBarrierHp=20 -> arms empowered shots (3),
    //    then next frame road is empty (heat=25) -> Desktop tactical MUST hold RMB to preserve empowered shots
    const aegisEmpowered = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 20,
        ashers: [makeAsherSnapshot({ id: 201, simY: 380 })],
        appliedUpgrades: ['survival-aegis-discharge'],
        turret: makeLanceTurret({
          heat: 25,
          throttleTier: 2,
          shotsFired: 0,
          ventBarrierHp: 20,
        }),
      }),
      nextTelemetry: makeTelemetrySnapshot({
        tick: 21,
        ashers: [],
        appliedUpgrades: ['survival-aegis-discharge'],
        turret: makeLanceTurret({
          heat: 25,
          throttleTier: 2,
          shotsFired: 1,
          ventBarrierHp: 16,
        }),
      }),
    });
    expect(aegisEmpowered.rmbAfterFrame1).toBe(false);
    expect(
      aegisEmpowered.rmbAfterFrame2,
      '[R74-7] Desktop tactical with #49 aegis-discharge (aegisEmpoweredShotsLeft=3) must hold RMB on empty road',
    ).toBe(true);

    // 3. #21 chassis-gearshift-surge (heat=25) on empty road -> holds RMB
    const gearshift = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 30,
        ashers: [],
        appliedUpgrades: ['chassis-gearshift-surge'],
        turret: makeLanceTurret({ heat: 25 }),
      }),
    });
    expect(
      gearshift.rmbAfterFrame1,
      '[R74-7] Desktop tactical with #21 gearshift-surge must hold RMB on empty road',
    ).toBe(true);

    // 4. #26 chassis-cryo-inversion-core (heat=25) on empty road -> holds RMB
    const cryo = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 40,
        ashers: [],
        appliedUpgrades: ['chassis-cryo-inversion-core'],
        turret: makeLanceTurret({ heat: 25 }),
      }),
    });
    expect(
      cryo.rmbAfterFrame1,
      '[R74-7] Desktop tactical with #26 cryo-inversion-core must hold RMB on empty road',
    ).toBe(true);

    // 5. #25 chassis-slag-bleed-cooler (heat=25) on empty road -> holds RMB
    const slagBleed = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 50,
        ashers: [],
        appliedUpgrades: ['chassis-slag-bleed-cooler'],
        turret: makeLanceTurret({ heat: 25 }),
      }),
    });
    expect(
      slagBleed.rmbAfterFrame1,
      '[R74-7] Desktop tactical with #25 slag-bleed-cooler must hold RMB on empty road',
    ).toBe(true);

    // 6. Exact threshold (heat=68/100 => heatRatio=0.68) & warm vanilla barrel (heat=72 >= 68%, no sensitive cards) -> hold RMB
    const exactThresholdBarrel = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 58,
        ashers: [],
        appliedUpgrades: [],
        turret: makeLanceTurret({ heat: 68, maxHeat: 100 }),
      }),
    });
    expect(
      exactThresholdBarrel.rmbAfterFrame1,
      '[R74-7] Desktop tactical at exact warm threshold (heat=68, maxHeat=100 => heatRatio=0.68) must hold RMB on empty road',
    ).toBe(true);

    const warmBarrel = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 60,
        ashers: [],
        appliedUpgrades: [],
        turret: makeLanceTurret({ heat: 72 }),
      }),
    });
    expect(
      warmBarrel.rmbAfterFrame1,
      '[R74-7] Desktop tactical with warm barrel (heat=72 >= 68%) must hold RMB on empty road',
    ).toBe(true);

    // 7. Invulnerable Boss walk-in (hasEngageable=false) with #07 -> holds RMB
    const invulnBossWalkIn = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 70,
        ashers: [
          makeAsherSnapshot({
            id: 701,
            kind: 'tidebringer-ironspine',
            name: '铁脊执潮者',
            isBoss: true,
            formIndex: 1,
            simY: 160,
            radius: 32,
            hp: 4000,
            maxHp: 4000,
            invulnerable: true,
          }),
        ],
        appliedUpgrades: ['chassis-cold-bore-chamber'],
        turret: makeLanceTurret({ heat: 25 }),
      }),
    });
    expect(
      invulnBossWalkIn.rmbAfterFrame1,
      '[R74-7] Desktop tactical must hold RMB during invulnerable Boss walk-in',
    ).toBe(true);
  });

  it('Desktop tactical releases actively held RMB with mouseup(button=2) when transitioning to upgrade, boss_intro, intermission, or overheated combat', () => {
    const releaseTransitions: readonly {
      readonly label: string;
      readonly nextTelemetry: TelemetrySnapshot;
    }[] = [
      {
        label: 'phase=upgrade',
        nextTelemetry: makeTelemetrySnapshot({
          tick: 11,
          phase: 'upgrade',
          activeDraftKind: 'rule_card',
          upgradeChoices: [{ id: 'chassis-kill-vent', name: '击杀散热', kind: 'rule_card' }],
          ashers: [],
          appliedUpgrades: ['chassis-cold-bore-chamber'],
          turret: makeLanceTurret({ heat: 25 }),
        }),
      },
      {
        label: 'phase=boss_intro',
        nextTelemetry: makeTelemetrySnapshot({
          tick: 11,
          phase: 'boss_intro',
          ashers: [],
          appliedUpgrades: ['chassis-cold-bore-chamber'],
          turret: makeLanceTurret({ heat: 25 }),
        }),
      },
      {
        label: 'phase=intermission',
        nextTelemetry: makeTelemetrySnapshot({
          tick: 11,
          phase: 'intermission',
          ashers: [],
          appliedUpgrades: ['chassis-cold-bore-chamber'],
          turret: makeLanceTurret({ heat: 25 }),
        }),
      },
      {
        label: 'combat turret.overheated=true',
        nextTelemetry: makeTelemetrySnapshot({
          tick: 11,
          phase: 'combat',
          ashers: [],
          appliedUpgrades: ['chassis-cold-bore-chamber'],
          turret: makeLanceTurret({ heat: 95, overheated: true }),
        }),
      },
    ];

    for (const tc of releaseTransitions) {
      const run = runSingleCombatDecision({
        mobile: false,
        policy: 'tactical',
        initialTelemetry: makeTelemetrySnapshot({
          tick: 10,
          phase: 'combat',
          ashers: [],
          appliedUpgrades: ['chassis-cold-bore-chamber'],
          turret: makeLanceTurret({ heat: 25 }),
        }),
        nextTelemetry: tc.nextTelemetry,
      });

      expect(
        run.rmbAfterFrame1,
        `[R74-7] (${tc.label}) Frame 1 on empty road must hold RMB before transition`,
      ).toBe(true);
      expect(
        run.rmbAfterFrame2,
        `[R74-7] (${tc.label}) Frame 2 must release RMB on transition`,
      ).toBe(false);
      const rmbButtonEvents = run.box.mouseEvents
        .filter((e) => e.button === 2 && (e.type === 'mousedown' || e.type === 'mouseup'))
        .map((e) => ({ type: e.type, button: e.button, buttons: e.buttons }));
      expect(
        rmbButtonEvents,
        `[R74-7] (${tc.label}) must dispatch mousedown(button=2) then mouseup(button=2) cleanly`,
      ).toEqual([
        { type: 'mousedown', button: 2, buttons: 2 },
        { type: 'mouseup', button: 2, buttons: 0 },
      ]);
    }
  });

  it('Desktop tactical with cold/malformed heatRatio vanilla barrel, Desktop overheated barrel, and Desktop dumb policy do NOT spuriously hold RMB on empty road', () => {
    // 1. Cold vanilla barrel (heat=20, no sensitive cards) -> no RMB
    const coldVanilla = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 10,
        ashers: [],
        appliedUpgrades: [],
        turret: makeLanceTurret({ heat: 20 }),
      }),
    });
    expect(coldVanilla.rmbAfterFrame1).toBe(false);
    expect(coldVanilla.box.mouseEvents.some((e) => e.button === 2 && e.type === 'mousedown')).toBe(
      false,
    );

    // 2. Vanilla barrel just below warm threshold (heat=67 < 68%) -> no RMB
    const subWarmVanilla = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 12,
        ashers: [],
        appliedUpgrades: [],
        turret: makeLanceTurret({ heat: 67 }),
      }),
    });
    expect(subWarmVanilla.rmbAfterFrame1).toBe(false);

    // 3. Overheated barrel (even with #07 & heat=95) -> no RMB
    const overheatedBarrel = runSingleCombatDecision({
      mobile: false,
      policy: 'tactical',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 15,
        ashers: [],
        appliedUpgrades: ['chassis-cold-bore-chamber'],
        turret: makeLanceTurret({ heat: 95, overheated: true }),
      }),
    });
    expect(overheatedBarrel.rmbAfterFrame1).toBe(false);

    // 4. Desktop dumb policy (with #07 or warm heat=72) -> no RMB
    const dumbColdBore = runSingleCombatDecision({
      mobile: false,
      policy: 'dumb',
      initialTelemetry: makeTelemetrySnapshot({
        tick: 20,
        ashers: [],
        appliedUpgrades: ['chassis-cold-bore-chamber'],
        turret: makeLanceTurret({ heat: 25 }),
      }),
      nextTelemetry: makeTelemetrySnapshot({
        tick: 21,
        ashers: [],
        appliedUpgrades: [],
        turret: makeLanceTurret({ heat: 72 }),
      }),
    });
    expect(dumbColdBore.rmbAfterFrame1).toBe(false);
    expect(dumbColdBore.rmbAfterFrame2).toBe(false);

    // 5a. Invalid maxHeat values on empty road (no special cards) must never hold RMB.
    const invalidMaxHeatCases: readonly {
      readonly label: string;
      readonly heat: number;
      readonly maxHeat: number;
    }[] = [
      { label: 'heat=72, maxHeat=0', heat: 72, maxHeat: 0 },
      { label: 'heat=72, maxHeat=-10', heat: 72, maxHeat: -10 },
      { label: 'heat=72, maxHeat=NaN', heat: 72, maxHeat: Number.NaN },
      { label: 'heat=72, maxHeat=+Infinity', heat: 72, maxHeat: Number.POSITIVE_INFINITY },
    ];
    for (const tc of invalidMaxHeatCases) {
      const malformedRun = runSingleCombatDecision({
        mobile: false,
        policy: 'tactical',
        initialTelemetry: makeTelemetrySnapshot({
          tick: 25,
          ashers: [],
          appliedUpgrades: [],
          turret: makeLanceTurret({ heat: tc.heat, maxHeat: tc.maxHeat }),
        }),
      });
      expect(
        malformedRun.rmbAfterFrame1,
        `[R74-7] Invalid maxHeat guard (${tc.label}) must NOT hold RMB on empty road`,
      ).toBe(false);
      expect(
        malformedRun.box.mouseEvents.some((e) => e.button === 2 && e.type === 'mousedown'),
        `[R74-7] Invalid maxHeat guard (${tc.label}) must dispatch 0 RMB mousedown events`,
      ).toBe(false);

      const malformedSpecialRun = runSingleCombatDecision({
        mobile: false,
        policy: 'tactical',
        initialTelemetry: makeTelemetrySnapshot({
          tick: 25,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeLanceTurret({ heat: tc.heat, maxHeat: tc.maxHeat }),
        }),
      });
      expect(
        malformedSpecialRun.rmbAfterFrame1,
        `[R85-4] Invalid maxHeat guard (${tc.label}) with #22 chassis-redline-governor must NOT hold RMB on empty road`,
      ).toBe(false);
      expect(
        malformedSpecialRun.box.mouseEvents.some((e) => e.button === 2 && e.type === 'mousedown'),
        `[R85-4] Invalid maxHeat guard (${tc.label}) with #22 must dispatch 0 RMB mousedown events`,
      ).toBe(false);
    }

    // 5b. Non-finite heat with valid maxHeat=100 (#501 Audit R2-P1-6 / R3 P1-3): upstream
    //     decideThrottleAction conservatively fails safe (holdFire=true on frame 1), while
    //     browser-harness desktopEmptyRoadHoldLatched stays false so a valid frame 2 inside
    //     the [0.56, 0.68) hysteresis band (heat=58) immediately releases RMB.
    const nonFiniteHeatCases: readonly {
      readonly label: string;
      readonly heat: number;
    }[] = [
      { label: 'heat=NaN, maxHeat=100', heat: Number.NaN },
      { label: 'heat=-Infinity, maxHeat=100', heat: Number.NEGATIVE_INFINITY },
      { label: 'heat=+Infinity, maxHeat=100', heat: Number.POSITIVE_INFINITY },
    ];
    for (const tc of nonFiniteHeatCases) {
      const nonFiniteRun = runSingleCombatDecision({
        mobile: false,
        policy: 'tactical',
        initialTelemetry: makeTelemetrySnapshot({
          tick: 25,
          ashers: [],
          appliedUpgrades: [],
          turret: makeLanceTurret({ heat: tc.heat, maxHeat: 100 }),
        }),
        nextTelemetry: makeTelemetrySnapshot({
          tick: 26,
          ashers: [],
          appliedUpgrades: [],
          turret: makeLanceTurret({ heat: 58, maxHeat: 100 }),
        }),
      });
      expect(
        nonFiniteRun.rmbAfterFrame1,
        `[R74-7/#501] Non-finite heat (${tc.label}) fails safe via upstream decideThrottleAction holdFire=true`,
      ).toBe(true);
      expect(
        nonFiniteRun.rmbAfterFrame2,
        `[R74-7/#501] Non-finite heat (${tc.label}) must NOT latch desktopEmptyRoadHoldLatched (heat=58 frame 2 releases RMB)`,
      ).toBe(false);
    }
  });

  it('[R74-7 / R83-1] Mobile tactical holds COOL_ID=2 on empty road for sensitive cards (#07/#21/#22/#25/#26/#49) & warm barrel (>=68%), while safe cold/mid-heat vanilla lifts AIM_ID=1 cleanly without COOL_ID=2', () => {
    const mobileHoldCases: readonly {
      readonly label: string;
      readonly appliedUpgrades: readonly string[];
      readonly heat: number;
    }[] = [
      { label: '#07 cold-bore', appliedUpgrades: ['chassis-cold-bore-chamber'], heat: 25 },
      {
        label: '#26 cryo-inversion-core',
        appliedUpgrades: ['chassis-cryo-inversion-core'],
        heat: 25,
      },
      { label: '#49 aegis-discharge', appliedUpgrades: ['survival-aegis-discharge'], heat: 25 },
      { label: '#21 gearshift-surge', appliedUpgrades: ['chassis-gearshift-surge'], heat: 25 },
      { label: '#25 slag-bleed-cooler', appliedUpgrades: ['chassis-slag-bleed-cooler'], heat: 25 },
      { label: '#22 redline-governor', appliedUpgrades: ['chassis-redline-governor'], heat: 25 },
      { label: 'warm vanilla barrel', appliedUpgrades: [], heat: 72 },
    ];

    for (const tc of mobileHoldCases) {
      const mobileRun = runSingleCombatDecision({
        mobile: true,
        policy: 'tactical',
        // Frame 1 (tick=1): engageable target -> starts AIM_ID=1
        initialTelemetry: makeTelemetrySnapshot({
          tick: 1,
          ashers: [makeAsherSnapshot({ id: 301, simY: 360 })],
          appliedUpgrades: tc.appliedUpgrades,
          turret: makeLanceTurret({ heat: tc.heat }),
        }),
        // Frame 2 (tick=20, >8 sim ticks later so R67-2 fire-buffer flush is expired): empty road
        // -> [R83-1] MUST lift AIM_ID=1 AND hold COOL_ID=2 because AshtideScene.computeHoldFire()
        // hands-free auto-fires whenever Cool Pad is not held.
        nextTelemetry: makeTelemetrySnapshot({
          tick: 20,
          ashers: [],
          appliedUpgrades: tc.appliedUpgrades,
          turret: makeLanceTurret({ heat: tc.heat }),
        }),
      });

      expect(mobileRun.box.mouseEvents, `[R83-1] Mobile (${tc.label}) must dispatch 0 MouseEvents`).toHaveLength(0);
      expect(
        mobileRun.box.touchEvents.some(
          (e) => e.type === 'touchstart' && e.changedTouches.includes(1),
        ),
        `[R83-1] Mobile (${tc.label}) must start AIM_ID=1 when enemy is engageable`,
      ).toBe(true);
      expect(
        mobileRun.box.touchEvents.some(
          (e) => e.type === 'touchend' && e.changedTouches.includes(1),
        ),
        `[R83-1] Mobile (${tc.label}) must lift AIM_ID=1 on empty road`,
      ).toBe(true);
      expect(
        mobileRun.box.touchEvents.some((e) => e.type === 'touchstart' && e.changedTouches.includes(2)),
        `[R83-1] Mobile (${tc.label}) must press COOL_ID=2 on empty road`,
      ).toBe(true);
      const lastTouch = mobileRun.box.touchEvents[mobileRun.box.touchEvents.length - 1];
      expect(lastTouch?.touches, `[R83-1] Mobile (${tc.label}) must hold only COOL_ID=2 ([2]) on empty road`).toEqual([2]);
    }

    // Safe cold/mid-heat vanilla barrel (no sensitive cards, heat < 68%): still lifts AIM_ID=1 without COOL_ID=2
    for (const safeHeat of [25, 56, 67]) {
      const safeRun = runSingleCombatDecision({
        mobile: true,
        policy: 'tactical',
        initialTelemetry: makeTelemetrySnapshot({
          tick: 1,
          ashers: [makeAsherSnapshot({ id: 302, simY: 360 })],
          appliedUpgrades: [],
          turret: makeLanceTurret({ heat: safeHeat }),
        }),
        nextTelemetry: makeTelemetrySnapshot({
          tick: 20,
          ashers: [],
          appliedUpgrades: [],
          turret: makeLanceTurret({ heat: safeHeat }),
        }),
      });

      expect(safeRun.box.mouseEvents).toHaveLength(0);
      expect(
        safeRun.box.touchEvents.some((e) => e.changedTouches.includes(2) || e.touches.includes(2)),
        `[R83-1] Mobile safe vanilla barrel (heat=${safeHeat}) must NOT press COOL_ID=2 on empty road`,
      ).toBe(false);
      const lastTouch = safeRun.box.touchEvents[safeRun.box.touchEvents.length - 1];
      expect(lastTouch?.touches).toEqual([]);
    }
  });
});

describe('[R76-2] requestScreenshotPause stale native rAF cancel & screenshotNotifyRafHandle teardown cancellation', () => {
  it('cancels stale native onRealRaf immediately on mid-run upgrade screenshot pause so 1 pump emits screenshot and resume arms 1 fresh onRealRaf', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 30,
      warmupFrames: 0,
      ticksPerFrame: 1,
      screenshotsEnabled: true,
    });

    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 100,
        turret: makeTurret(1, false),
        horde: makeHorde(4),
      }),
    );

    const loop = (): void => {
      box.advanceWallMs(4);
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 10,
          tide: 1,
          phase: 'upgrade',
          activeDraftKind: 'rule_card',
          upgradeChoices: [{ id: 'chassis-kill-vent', name: '击杀散热', kind: 'rule_card' }],
          hp: 100,
          kills: 10,
          turret: makeTurret(1, false),
          horde: makeHorde(0),
        }),
      );
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    // Boot -> frame-0 warmup-complete -> resume
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
    expect(box.getPendingNativeRafCount()).toBe(0);
    box.resumeFromPause();
    expect(box.getPendingNativeRafCount()).toBe(1);

    // Frame 1 transitions to phase='upgrade'; Frames 2..11 accumulate 10 * (1000/60) = 166.67ms >= 160ms
    // so Frame 11 calls requestScreenshotPause('upgrade', t).
    for (let f = 1; f <= 11; f += 1) {
      expect(box.pumpOneNativeRaf()).toBe(true);
    }

    expect(box.getResult().renderedFrames).toBe(11);
    expect(box.notifications.filter((n) => n['type'] === 'screenshot')).toHaveLength(0);
    expect(
      box.getPendingNativeRafCount(),
      '[R76-2] mid-run requestScreenshotPause must cancel stale onRealRaf so ONLY screenshotNotifyRafHandle (count=1) remains queued',
    ).toBe(1);

    // Pumping 1 native rAF must IMMEDIATELY emit { type: 'screenshot', key: 'upgrade' } and leave 0 pending rAFs
    expect(box.pumpOneNativeRaf()).toBe(true);
    const shots = box.notifications.filter((n) => n['type'] === 'screenshot');
    expect(
      shots,
      '[R76-2] first native rAF pump after mid-run requestScreenshotPause must emit screenshot immediately (no stale onRealRaf ahead of it)',
    ).toHaveLength(1);
    expect(shots[0]).toMatchObject({
      type: 'screenshot',
      key: 'upgrade',
      frame: 11,
      phase: 'upgrade',
    });
    expect(box.getPendingNativeRafCount()).toBe(0);
    expect(box.pumpOneNativeRaf()).toBe(false);

    // Calling __playtestResume() must arm exactly 1 fresh native onRealRaf and continue advancing frames cleanly
    box.resumeFromPause();
    expect(
      box.getPendingNativeRafCount(),
      '[R76-2] resumeFromPause() after mid-run screenshot must arm exactly 1 fresh native onRealRaf',
    ).toBe(1);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.getResult().renderedFrames).toBe(12);
  });

  it('cancels stale native onRealRaf immediately on final screenshot pause for stress_complete and maxFrames timeout (no end-phase-enter)', () => {
    const cases: readonly {
      readonly mode: 'stress' | 'normal';
      readonly expectedOutcome: 'stress_complete' | 'timeout';
    }[] = [
      { mode: 'stress', expectedOutcome: 'stress_complete' },
      { mode: 'normal', expectedOutcome: 'timeout' },
    ];

    for (const tc of cases) {
      const box = createVmHarnessSandbox({
        mode: tc.mode,
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 4,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: true,
      });

      let step = 0;
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 100,
          turret: makeTurret(1, false),
          horde: makeHorde(8),
        }),
      );

      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100,
            kills: step,
            turret: makeTurret(1, false),
            horde: makeHorde(8),
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      // Boot -> frame-0 warmup-complete -> resume
      expect(box.pumpOneNativeRaf()).toBe(true);
      expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
      box.resumeFromPause();

      // Pump measured frames 1..4 -> frame 4 reaches maxFrames=4 and calls requestScreenshotPause('final', t)
      for (let f = 1; f <= 4; f += 1) {
        expect(box.pumpOneNativeRaf()).toBe(true);
      }

      expect(box.notifications.some((n) => n['type'] === 'end-phase-enter')).toBe(false);
      expect(box.notifications.some((n) => n['type'] === 'done')).toBe(false);
      expect(box.notifications.filter((n) => n['type'] === 'screenshot')).toHaveLength(0);
      expect(
        box.getPendingNativeRafCount(),
        `[R76-2] (${tc.expectedOutcome}) final requestScreenshotPause must cancel stale onRealRaf so ONLY screenshotNotifyRafHandle (count=1) remains queued`,
      ).toBe(1);

      // Pumping 1 native rAF must immediately emit { type: 'screenshot', key: 'final' } and leave 0 pending native rAFs
      expect(box.pumpOneNativeRaf()).toBe(true);
      const finalShots = box.notifications.filter((n) => n['type'] === 'screenshot');
      expect(
        finalShots,
        `[R76-2] (${tc.expectedOutcome}) first native rAF pump after final requestScreenshotPause must emit final screenshot immediately`,
      ).toHaveLength(1);
      expect(finalShots[0]).toMatchObject({
        type: 'screenshot',
        key: 'final',
        frame: 4,
      });
      expect(box.getPendingNativeRafCount()).toBe(0);
      expect(box.pumpOneNativeRaf()).toBe(false);

      // Resuming after final screenshot must emit done with expected outcome and leave 0 pending native rAFs
      box.resumeFromPause();
      const doneNotifs = box.notifications.filter((n) => n['type'] === 'done');
      expect(doneNotifs).toHaveLength(1);
      expect(doneNotifs[0]).toMatchObject({
        type: 'done',
        outcome: tc.expectedOutcome,
        frame: 4,
      });
      expect(box.getPendingNativeRafCount()).toBe(0);
      expect(box.pumpOneNativeRaf()).toBe(false);

      const res = box.getResult();
      expect(res.finished).toBe(true);
      expect(res.outcome).toBe(tc.expectedOutcome);
      expect(res.measuredFrames).toBe(4);
    }
  });

  it('cancels pending screenshotNotifyRafHandle on terminal done teardown and premature mid-run resume so zero stale screenshot notifications fire', () => {
    // Subcase A: Terminal 'done' teardown on outcome='timeout' BEFORE final screenshotNotifyRafHandle flushes
    {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 4,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: true,
      });

      let step = 0;
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 100,
          turret: makeTurret(1, false),
          horde: makeHorde(6),
        }),
      );

      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100,
            kills: step,
            turret: makeTurret(1, false),
            horde: makeHorde(6),
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();
      for (let f = 1; f <= 4; f += 1) {
        expect(box.pumpOneNativeRaf()).toBe(true);
      }

      // screenshotNotifyRafHandle is queued and has not fired yet
      expect(box.getPendingNativeRafCount()).toBeGreaterThanOrEqual(1);
      expect(box.notifications.filter((n) => n['type'] === 'screenshot')).toHaveLength(0);

      // Trigger terminal done teardown BEFORE pumping that rAF
      box.resumeFromPause();
      const doneNotifs = box.notifications.filter((n) => n['type'] === 'done');
      expect(doneNotifs).toHaveLength(1);
      expect(doneNotifs[0]).toMatchObject({ type: 'done', outcome: 'timeout', frame: 4 });
      expect(
        box.getPendingNativeRafCount(),
        '[R76-2] terminal done teardown must cancel pending screenshotNotifyRafHandle via realCaf',
      ).toBe(0);
      while (box.pumpOneNativeRaf()) {
        // Drain residual callbacks if bug regresses
      }
      expect(
        box.notifications.filter((n) => n['type'] === 'screenshot'),
        '[R76-2] flushing native rAFs after terminal done must emit 0 post-done screenshot notifications',
      ).toHaveLength(0);
    }

    // Subcase B: Mid-run premature __playtestResume() BEFORE mid-run screenshotNotifyRafHandle flushes
    {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 20,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: true,
      });

      let step = 0;
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 100,
          maxHp: 100,
          turret: makeTurret(1, false),
          horde: makeHorde(6),
        }),
      );

      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        // Frame 1 triggers mid-run 'low-hp' screenshot pause (hp/maxHp = 0.25 <= 0.35)
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: step === 1 ? 25 : 80,
            maxHp: 100,
            kills: step,
            turret: makeTurret(1, false),
            horde: makeHorde(6),
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();
      expect(box.pumpOneNativeRaf()).toBe(true);

      // Frame 1 requested 'low-hp' screenshot pause; screenshotNotifyRafHandle is queued
      expect(box.getResult().renderedFrames).toBe(1);
      expect(box.getPendingNativeRafCount()).toBeGreaterThanOrEqual(1);
      expect(box.notifications.filter((n) => n['type'] === 'screenshot')).toHaveLength(0);

      // Premature resume BEFORE screenshotNotifyRafHandle fires must cancel it and arm ONLY 1 fresh onRealRaf
      box.resumeFromPause();
      expect(
        box.getPendingNativeRafCount(),
        '[R76-2] premature mid-run resume must cancel pending screenshotNotifyRafHandle and leave only 1 fresh onRealRaf',
      ).toBe(1);

      expect(box.pumpOneNativeRaf()).toBe(true);
      expect(box.getResult().renderedFrames).toBe(2);
      expect(
        box.notifications.filter((n) => n['type'] === 'screenshot'),
        '[R76-2] cancelled mid-run screenshotNotifyRafHandle must never emit a stale screenshot during live resumed combat',
      ).toHaveLength(0);
    }

    // Subcase C: Defensive callback guard even if cancelAnimationFrame does not drop an already-dispatched callback
    {
      const box = createVmHarnessSandbox(
        {
          mode: 'normal',
          turretId: 'ashrain',
          policy: 'dumb',
          maxFrames: 4,
          warmupFrames: 0,
          ticksPerFrame: 1,
          screenshotsEnabled: true,
        },
        { ignoreNativeCancelRaf: true },
      );

      let step = 0;
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 100,
          turret: makeTurret(1, false),
          horde: makeHorde(6),
        }),
      );

      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100,
            kills: step,
            turret: makeTurret(1, false),
            horde: makeHorde(6),
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();
      for (let f = 1; f <= 4; f += 1) {
        expect(box.pumpOneNativeRaf()).toBe(true);
      }

      // Trigger terminal done teardown while cancelAnimationFrame is ignored -> queued callback still runs
      box.resumeFromPause();
      expect(box.notifications.filter((n) => n['type'] === 'done')).toHaveLength(1);
      expect(
        box.getPendingNativeRafCount(),
        '[R76-2] ignoreNativeCancelRaf=true must leave >= 1 uncancelled native rAF queued to make callback guard check non-vacuous',
      ).toBeGreaterThanOrEqual(1);
      let drainedCallbacks = 0;
      while (box.pumpOneNativeRaf()) {
        drainedCallbacks += 1;
      }
      expect(
        drainedCallbacks,
        '[R76-2] must actually execute >= 1 uncancelled native rAF callback',
      ).toBeGreaterThanOrEqual(1);
      expect(
        box.notifications.filter((n) => n['type'] === 'screenshot'),
        '[R76-2] screenshot notify callback guard must suppress stale post-done screenshot even if realCaf could not unqueue it',
      ).toHaveLength(0);
    }
  });
});

describe('[R78-6] window.__playtestResume() idempotency & done at-most-once guard', () => {
  it('spurious __playtestResume() while actively running (pausedForScreenshot === null) preserves rafDtMs, combatRafDtMs, combatWallDurationMs, and inter-frame combatLongTasks continuity with 0 spurious notifications', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 5,
      warmupFrames: 0,
      ticksPerFrame: 1,
      screenshotsEnabled: false,
    });

    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 100,
        turret: makeTurret(1, false),
        horde: makeHorde(4),
      }),
    );

    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: step,
          tide: 1,
          phase: 'combat',
          hp: 100,
          kills: step,
          turret: makeTurret(1, false),
          horde: makeHorde(4),
        }),
      );
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    // Frame 0 boot -> warmup-complete -> legitimate resume
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
    box.resumeFromPause();

    // Frame 1: tBefore=1012, tAfter=1016 (establishes prevRealRafMs=1012, prevCombatEndWallMs=1016)
    box.advanceWallMs(12);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.getResult().measuredFrames).toBe(1);

    // Spurious __playtestResume() calls while actively running (pausedForScreenshot === null)
    const notifCountBeforeSpurious1 = box.notifications.length;
    box.resumeFromPause();
    box.resumeFromPause();
    expect(
      box.notifications.length,
      '[R78-6] spurious __playtestResume() while running must emit 0 notifications',
    ).toBe(notifCountBeforeSpurious1);

    // Frame 2: tBefore=1028, tAfter=1032 -> must keep rafDt=16 & combatWallDurationMs += 16
    box.advanceWallMs(12);
    expect(box.pumpOneNativeRaf()).toBe(true);

    // Second spurious __playtestResume() before an inter-frame 55ms LongTask gap [1032..1092]
    const notifCountBeforeSpurious2 = box.notifications.length;
    box.resumeFromPause();
    expect(box.notifications.length).toBe(notifCountBeforeSpurious2);
    box.emitLongTasks([{ startTime: 1034, duration: 55 }]);

    // Frame 3: tBefore=1092, tAfter=1096 -> must keep rafDt=64, combatWallDurationMs += 64, and combatWinContiguous=1
    box.advanceWallMs(60);
    expect(box.pumpOneNativeRaf()).toBe(true);

    // Frames 4..5: normal 12ms gap + 4ms work -> completes at maxFrames=5
    for (let f = 4; f <= 5; f += 1) {
      box.advanceWallMs(12);
      expect(box.pumpOneNativeRaf()).toBe(true);
    }

    const res = box.getResult();
    expect(res.finished).toBe(true);
    expect(res.measuredFrames).toBe(5);
    expect(
      res.rafDtMs,
      '[R78-6] spurious __playtestResume() while running must not drop rafDtMs samples',
    ).toEqual([16, 64, 16, 16]);
    expect(
      res.combatRafDtMs,
      '[R78-6] spurious __playtestResume() while running must not drop combatRafDtMs samples',
    ).toEqual([16, 64, 16, 16]);
    expect(
      res.combatWallDurationMs,
      '[R78-6] spurious __playtestResume() while running must preserve combatWallDurationMs telescoping continuity (4 + 16 + 64 + 16 + 16 = 116ms)',
    ).toBeCloseTo(116, 4);
    expect(
      res.combatLongTaskCount,
      '[R78-6] spurious __playtestResume() while running must not clear lastWindowWasCombat and drop inter-frame combat LongTasks',
    ).toBe(1);
    expect(box.notifications.filter((n) => n['type'] === 'done')).toHaveLength(1);
  });

  it('duplicate __playtestResume() calls after finished === true emit { type: "done" } strictly once for both final-screenshot and screenshot-free runs', () => {
    // Subcase A: screenshotsEnabled=true (final screenshot pause -> legitimate resume -> duplicate resumes)
    {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 3,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: true,
      });

      let step = 0;
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 100,
          turret: makeTurret(1, false),
          horde: makeHorde(4),
        }),
      );
      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100,
            kills: step,
            turret: makeTurret(1, false),
            horde: makeHorde(4),
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();
      for (let f = 1; f <= 3; f += 1) {
        expect(box.pumpOneNativeRaf()).toBe(true);
      }

      // Pump post-paint screenshotNotifyRafHandle for 'final' screenshot
      expect(box.pumpOneNativeRaf()).toBe(true);
      expect(
        box.notifications.filter((n) => n['type'] === 'screenshot' && n['key'] === 'final'),
      ).toHaveLength(1);
      expect(box.notifications.filter((n) => n['type'] === 'done')).toHaveLength(0);

      // Legitimate final resume emits 'done' once; duplicate resumes MUST be no-ops
      box.resumeFromPause();
      expect(box.notifications.filter((n) => n['type'] === 'done')).toHaveLength(1);
      box.resumeFromPause();
      box.resumeFromPause();
      expect(
        box.notifications.filter((n) => n['type'] === 'done'),
        '[R78-6] duplicate __playtestResume() after final-screenshot done must emit { type: "done" } strictly once',
      ).toHaveLength(1);
    }

    // Subcase B: screenshotsEnabled=false (immediate done -> spurious post-done resumes)
    {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashrain',
        policy: 'dumb',
        maxFrames: 3,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });

      let step = 0;
      box.setTelemetry(
        makeTelemetrySnapshot({
          tick: 0,
          tide: 1,
          phase: 'combat',
          hp: 100,
          turret: makeTurret(1, false),
          horde: makeHorde(4),
        }),
      );
      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: step,
            tide: 1,
            phase: 'combat',
            hp: 100,
            kills: step,
            turret: makeTurret(1, false),
            horde: makeHorde(4),
          }),
        );
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();
      for (let f = 1; f <= 3; f += 1) {
        expect(box.pumpOneNativeRaf()).toBe(true);
      }

      expect(box.notifications.filter((n) => n['type'] === 'done')).toHaveLength(1);
      box.resumeFromPause();
      box.resumeFromPause();
      expect(
        box.notifications.filter((n) => n['type'] === 'done'),
        '[R78-6] duplicate __playtestResume() after screenshot-free done must emit { type: "done" } strictly once',
      ).toHaveLength(1);
    }
  });

  it('positive control: legitimate pause -> resume across warmup-complete, mid-run screenshot, steady-baseline, end-phase-enter, and final screenshot resumes cleanly and emits { type: "done" } once', () => {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: 20,
      warmupFrames: 1,
      ticksPerFrame: 1,
      screenshotsEnabled: true,
      steadyBaselineEnabled: true,
    });

    let step = 0;
    box.setTelemetry(
      makeTelemetrySnapshot({
        tick: 0,
        tide: 1,
        phase: 'combat',
        hp: 100,
        maxHp: 100,
        turret: makeTurret(1, false),
        horde: makeHorde(4),
      }),
    );

    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      if (step === 1) {
        // Warmup frame 1 completes -> warmup-complete pause
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 1,
            tide: 1,
            phase: 'combat',
            hp: 100,
            maxHp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(4),
          }),
        );
      } else if (step === 2) {
        // Measured frame 1 triggers mid-run 'low-hp' screenshot pause
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 2,
            tide: 1,
            phase: 'combat',
            hp: 25,
            maxHp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(4),
          }),
        );
      } else if (step === 3) {
        // Upgrade draft sets seenUpgradePhase=true
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 3,
            tide: 1,
            phase: 'upgrade',
            hp: 80,
            maxHp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(0),
          }),
        );
      } else if (step === 4) {
        // Returning to combat triggers 'steady-baseline' pause
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 4,
            tide: 2,
            phase: 'combat',
            hp: 80,
            maxHp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(4),
          }),
        );
      } else if (step === 5) {
        // End-phase entry triggers 'end-phase-enter' pause
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 5,
            tide: 2,
            phase: 'defeat',
            hp: 0,
            maxHp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(4),
            meta: makeMeta(false),
          }),
        );
      } else {
        // Settlement complete reaches end -> 'final' screenshot pause -> done
        box.setTelemetry(
          makeTelemetrySnapshot({
            tick: 6,
            tide: 2,
            phase: 'defeat',
            hp: 0,
            maxHp: 100,
            turret: makeTurret(1, false),
            horde: makeHorde(4),
            meta: makeMeta(true),
          }),
        );
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    // 1. Frame 1 (warmup) -> warmup-complete
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.filter((n) => n['type'] === 'warmup-complete')).toHaveLength(1);
    box.resumeFromPause();
    // Immediate duplicate resume after warmup must stay a harmless no-op
    box.resumeFromPause();

    // 2. Frame 2 -> mid-run 'low-hp' screenshot pause -> flush screenshot notify rAF -> resume
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(
      box.notifications.filter((n) => n['type'] === 'screenshot' && n['key'] === 'low-hp'),
    ).toHaveLength(1);
    box.resumeFromPause();

    // 3. Frame 3 (upgrade) -> Frame 4 (combat -> steady-baseline pause) -> resume
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.filter((n) => n['type'] === 'steady-baseline')).toHaveLength(1);
    box.resumeFromPause();

    // 4. Frame 5 (defeat -> end-phase-enter pause) -> resume
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.filter((n) => n['type'] === 'end-phase-enter')).toHaveLength(1);
    box.resumeFromPause();

    // 5. Frame 6 (settlementReady -> final screenshot pause) -> flush notify rAF -> resume -> done
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(
      box.notifications.filter((n) => n['type'] === 'screenshot' && n['key'] === 'final'),
    ).toHaveLength(1);
    expect(box.notifications.filter((n) => n['type'] === 'done')).toHaveLength(0);

    box.resumeFromPause();
    const doneNotifs = box.notifications.filter((n) => n['type'] === 'done');
    expect(doneNotifs).toHaveLength(1);
    expect(doneNotifs[0]).toMatchObject({ type: 'done', outcome: 'defeat', tide: 2 });

    // Trailing duplicate resume after done remains idempotent
    box.resumeFromPause();
    expect(box.notifications.filter((n) => n['type'] === 'done')).toHaveLength(1);

    const res = box.getResult();
    expect(res.finished).toBe(true);
    expect(res.outcome).toBe('defeat');
    expect(res.measuredFrames).toBe(3);
  });
});

describe('[R77-1] Desktop empty-road RMB hysteresis, #22/next-shot overheat guard & botController.lastHoldFire sync', () => {
  function runMultiFrameDesktopCombat(params: {
    readonly turretId: 'cinderlob' | 'ashlance' | 'mawbore';
    readonly policy?: 'tactical' | 'dumb';
    readonly frames: readonly TelemetrySnapshot[];
  }): {
    readonly box: VmHarnessSandbox;
    readonly rmbByFrame: readonly boolean[];
  } {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: params.turretId,
      policy: params.policy ?? 'tactical',
      mobile: false,
      maxFrames: Math.max(20, params.frames.length + 5),
      warmupFrames: 0,
      screenshotsEnabled: false,
    });

    box.setTelemetry(params.frames[0]!);
    let step = 0;
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      if (step < params.frames.length) {
        box.setTelemetry(params.frames[step]!);
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    // Boot -> frame-0 warmup-complete -> resume
    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
    box.resumeFromPause();

    const rmbByFrame: boolean[] = [];
    for (let i = 0; i < params.frames.length; i += 1) {
      expect(box.pumpOneNativeRaf()).toBe(true);
      rmbByFrame.push(box.isRmbDown());
    }
    return { box, rmbByFrame };
  }

  function makeCombatTurret(
    id: string,
    overrides: Partial<TelemetrySnapshot['turret']> = {},
    options?: { readonly omitShotsFired?: boolean },
  ): TelemetrySnapshot['turret'] {
    const base: TelemetrySnapshot['turret'] = {
      id,
      heat: 30,
      maxHeat: 100,
      overheated: false,
      throttleTier: 1,
      throttleLabel: '标准',
      inRedlineZone: false,
      redlineDamageBonus: 0,
      ...(options?.omitShotsFired === true ? {} : { shotsFired: 0 }),
      ...overrides,
    };
    return base;
  }

  it('holds RMB continuously across cooling hysteresis (72 -> 67.5 -> 60) with zero chatter and releases cleanly at <= 56% (exact 56 boundary + 55) on vanilla cinderlob, plus holds at heat=74', () => {
    const coolingRun = runMultiFrameDesktopCombat({
      turretId: 'cinderlob',
      frames: [
        makeTelemetrySnapshot({
          tick: 10,
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 72 }),
        }),
        makeTelemetrySnapshot({
          tick: 11,
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 67.5 }),
        }),
        makeTelemetrySnapshot({
          tick: 12,
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 60 }),
        }),
        makeTelemetrySnapshot({
          tick: 13,
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 56 }),
        }),
        makeTelemetrySnapshot({
          tick: 14,
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 55 }),
        }),
      ],
    });

    expect(
      coolingRun.rmbByFrame,
      '[R77-1] vanilla cinderlob cooling 72 -> 67.5 -> 60 -> 56 -> 55 must hold through 72/67.5/60 and release cleanly at exact 56 boundary and 55',
    ).toEqual([true, true, true, false, false]);

    const rmbEdges = coolingRun.box.mouseEvents
      .filter((e) => e.button === 2 && (e.type === 'mousedown' || e.type === 'mouseup'))
      .map((e) => e.type);
    expect(
      rmbEdges,
      '[R77-1] vanilla cinderlob cooling across 0.68 boundary must emit exactly 1 mousedown + 1 mouseup (zero RMB chatter)',
    ).toEqual(['mousedown', 'mouseup']);

    const hotVanilla = runMultiFrameDesktopCombat({
      turretId: 'cinderlob',
      frames: [
        makeTelemetrySnapshot({
          tick: 20,
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 74 }),
        }),
      ],
    });
    expect(
      hotVanilla.rmbByFrame,
      '[R77-1] vanilla cinderlob at heat=74 (0.74 + 0.225 = 0.965 >= 0.96) must hold RMB on empty road',
    ).toEqual([true]);
  });

  it('guards heavy single-shot overheat jumps below 68% (#08 charge-capacitor & Tier 3) and includes #22 chassis-redline-governor in empty-road hold without self-overheat', () => {
    // 1. [R77-1 / R80-4] Dynamically derive cinderlob + #08 charge-capacitor test heat from live SSOT
    //    so it lands cleanly below 68% and below safeCeiling (decideThrottleAction holdFire=false)
    //    while heat + nextShotHeat >= 96% -> nextShotThreat MUST hold RMB!
    const liveConsts = readLiveBotCardConstants();
    const liveBot = createBotPolicyRuntime(liveConsts);
    const cinderBaseHeat = liveConsts.turretBaseHeatPerShot.cinderlob ?? 22.5;
    const capShotPct = cinderBaseHeat * liveConsts.chargeCapacitorHeatMult;
    const safeCeilPct =
      liveBot.computeSafeCeiling('cinderlob', 1, 100, ['chassis-charge-capacitor'], 100, 100, false) * 100;
    const lowerPct = 96 - capShotPct;
    const upperPct = Math.min(68, safeCeilPct);
    expect(upperPct, '[R80-4] cinderlob + #08 nextShotThreat window (96 - shotPct, min(68, safeCeil)) must be non-empty').toBeGreaterThan(
      lowerPct + 0.1,
    );
    const chargeCapHeat = Math.round(((lowerPct + upperPct) / 2) * 10) / 10;
    expect(chargeCapHeat, '[R80-4] derived #08 heat must stay strictly below 68%').toBeLessThan(68);
    expect(chargeCapHeat + capShotPct, '[R80-4] derived #08 heat + next shot must reach >= 96%').toBeGreaterThanOrEqual(96);
    const chargeCapSnap = makeTelemetrySnapshot({
      tick: 30,
      ashers: [],
      appliedUpgrades: ['chassis-charge-capacitor'],
      turret: makeCombatTurret('cinderlob', { heat: chargeCapHeat, throttleTier: 1 }),
    });
    const chargeCapThrottleDec = liveBot.decideThrottleAction(
      'tactical',
      'cinderlob',
      {
        tick: chargeCapSnap.tick,
        tide: chargeCapSnap.tide,
        hitstopMs: chargeCapSnap.hitstopMs,
        hp: chargeCapSnap.hp,
        maxHp: chargeCapSnap.maxHp,
        hasEngageable: false,
        ashers: chargeCapSnap.ashers,
        turret: chargeCapSnap.turret,
      },
      liveBot.createControllerState(),
      chargeCapSnap.appliedUpgrades ?? [],
    );
    expect(chargeCapHeat / 100, '[R80-4] derived #08 heatRatio must stay strictly below safeCeiling').toBeLessThan(
      chargeCapThrottleDec.safeCeiling,
    );
    expect(
      chargeCapThrottleDec.holdFire,
      '[R77-1 / R80-4] decideThrottleAction must leave holdFire=false on the exact snapshot so RMB hold proves nextShotThreat',
    ).toBe(false);
    const chargeCapRun = runMultiFrameDesktopCombat({
      turretId: 'cinderlob',
      frames: [chargeCapSnap],
    });
    expect(
      chargeCapRun.rmbByFrame,
      `[R77-1 / R80-4] cinderlob + #08 at dynamic heat=${chargeCapHeat} (${(chargeCapHeat + capShotPct).toFixed(2)}% >= 96%) must hold RMB via nextShotThreat even below 0.68`,
    ).toEqual([true]);

    // 2. cinderlob vanilla at Tier 3 (heatPerShot=22.5 * 1.9 = 42.75%):
    //    at heat=55 (< 0.68), 0.55 + 0.4275 = 0.9775 >= 0.96 -> nextShotThreat MUST hold RMB!
    const tier3Run = runMultiFrameDesktopCombat({
      turretId: 'cinderlob',
      frames: [
        makeTelemetrySnapshot({
          tick: 35,
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 55, throttleTier: 3 }),
        }),
      ],
    });
    expect(
      tier3Run.rmbByFrame,
      '[R77-1] cinderlob Tier 3 at heat=55 (0.55 + 0.4275 >= 0.96) must hold RMB via nextShotThreat',
    ).toEqual([true]);

    // 3. #22 chassis-redline-governor on cinderlob at heat=65 (< 0.68 & < safeCeiling=0.663):
    //    must hold RMB cleanly without firing into empty air (both #22 special card & 0.65 + 0.225 >= 0.86)
    const cinderGovRun = runMultiFrameDesktopCombat({
      turretId: 'cinderlob',
      frames: [
        makeTelemetrySnapshot({
          tick: 40,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeCombatTurret('cinderlob', { heat: 65, throttleTier: 1 }),
        }),
        makeTelemetrySnapshot({
          tick: 41,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeCombatTurret('cinderlob', { heat: 60, throttleTier: 1 }),
        }),
        makeTelemetrySnapshot({
          tick: 42,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeCombatTurret('cinderlob', { heat: 55, throttleTier: 1 }),
        }),
        makeTelemetrySnapshot({
          tick: 43,
          ashers: [makeAsherSnapshot({ id: 401, simY: 360 })],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeCombatTurret('cinderlob', { heat: 55, throttleTier: 1 }),
        }),
      ],
    });
    expect(
      cinderGovRun.rmbByFrame,
      '[R77-1] cinderlob + #22 redline-governor must hold RMB continuously across empty road (65 -> 60 -> 55) and release on engageable target',
    ).toEqual([true, true, true, false]);

    // 4. #22 chassis-redline-governor on ashlance at heat=50 (< 0.68 and 0.50 + 0.12 = 0.62 < 0.86):
    //    non-vacuously proves #22 is in hasSpecialCard
    const lanceGovRun = runMultiFrameDesktopCombat({
      turretId: 'ashlance',
      frames: [
        makeTelemetrySnapshot({
          tick: 50,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeCombatTurret('ashlance', { heat: 50, throttleTier: 1 }),
        }),
      ],
    });
    expect(
      lanceGovRun.rmbByFrame,
      '[R77-1] ashlance + #22 redline-governor at heat=50 must hold RMB on empty road',
    ).toEqual([true]);
  });

  it('resets hysteresis latch on engageable target, non-combat phase transition, or overheat so returning to empty road at 60% does not stay latched', () => {
    const resetCases: readonly {
      readonly label: string;
      readonly middleFrame: TelemetrySnapshot;
    }[] = [
      {
        label: 'engageable target',
        middleFrame: makeTelemetrySnapshot({
          tick: 11,
          phase: 'combat',
          ashers: [makeAsherSnapshot({ id: 501, simY: 360 })],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 65 }),
        }),
      },
      {
        label: 'phase=intermission',
        middleFrame: makeTelemetrySnapshot({
          tick: 11,
          phase: 'intermission',
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 65 }),
        }),
      },
      {
        label: 'turret.overheated=true',
        middleFrame: makeTelemetrySnapshot({
          tick: 11,
          phase: 'combat',
          ashers: [],
          appliedUpgrades: [],
          turret: makeCombatTurret('cinderlob', { heat: 95, overheated: true }),
        }),
      },
    ];

    for (const tc of resetCases) {
      const run = runMultiFrameDesktopCombat({
        turretId: 'cinderlob',
        frames: [
          makeTelemetrySnapshot({
            tick: 10,
            phase: 'combat',
            ashers: [],
            appliedUpgrades: [],
            turret: makeCombatTurret('cinderlob', { heat: 72 }),
          }),
          tc.middleFrame,
          makeTelemetrySnapshot({
            tick: 12,
            phase: 'combat',
            ashers: [],
            appliedUpgrades: [],
            turret: makeCombatTurret('cinderlob', { heat: 60 }),
          }),
        ],
      });
      expect(
        run.rmbByFrame,
        `[R77-1] (${tc.label}) must reset desktopEmptyRoadHoldLatched so subsequent 60% empty road does not spuriously hold RMB`,
      ).toEqual([true, false, false]);
    }
  });

  it('syncs botController.lastHoldFire with rightMouseHeld during desktop empty-road hold and clears it on releaseCombatControls', () => {
    // Subcase A: Frame 1 holds RMB via desktopEmptyRoadHold (heat=68, empty road, no shotsFired).
    // Frame 2 has engageable enemy + +12% heat jump without shotsFired.
    // Because botController.lastHoldFire===true synced on Frame 1, heuristic shot detection sees
    // prevHoldFire===true, does NOT falsely arm #19 ventBarrierArmed, and RELEASES RMB to engage!
    const syncedHoldRun = runMultiFrameDesktopCombat({
      turretId: 'ashlance',
      frames: [
        makeTelemetrySnapshot({
          tick: 700,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeCombatTurret('ashlance', { heat: 68 }, { omitShotsFired: true }),
        }),
        makeTelemetrySnapshot({
          tick: 701,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [makeAsherSnapshot({ id: 901, simY: 300 })],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeCombatTurret(
            'ashlance',
            { heat: 80, inRedlineZone: true, redlineDamageBonus: 0.2 },
            { omitShotsFired: true },
          ),
        }),
      ],
    });
    expect(
      syncedHoldRun.rmbByFrame,
      '[R77-1] synced botController.lastHoldFire=true on Frame 1 must suppress phantom heuristic shot on Frame 2 so RMB releases to engage',
    ).toEqual([true, false]);

    // Subcase B: Frame 1 holds RMB via desktopEmptyRoadHold (lastHoldFire=true), Frame 2 transitions
    // to intermission (releaseCombatControls releases RMB & clears botController.lastHoldFire=false),
    // Frame 3 returns to combat with real +12% barrel shot -> prevHoldFire===false detects the real
    // shot and arms #19 vent-barrier cooling cycle (holds RMB)!
    const clearedOnReleaseRun = runMultiFrameDesktopCombat({
      turretId: 'ashlance',
      frames: [
        makeTelemetrySnapshot({
          tick: 700,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeCombatTurret('ashlance', { heat: 68 }, { omitShotsFired: true }),
        }),
        makeTelemetrySnapshot({
          tick: 700,
          tide: 1,
          phase: 'intermission',
          hp: 60,
          maxHp: 100,
          ashers: [],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeCombatTurret('ashlance', { heat: 68 }, { omitShotsFired: true }),
        }),
        makeTelemetrySnapshot({
          tick: 701,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [makeAsherSnapshot({ id: 902, simY: 300 })],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeCombatTurret(
            'ashlance',
            { heat: 80, inRedlineZone: true, redlineDamageBonus: 0.2 },
            { omitShotsFired: true },
          ),
        }),
      ],
    });
    expect(
      clearedOnReleaseRun.rmbByFrame,
      '[R77-1] releaseCombatControls on intermission must clear botController.lastHoldFire=false so real shot on Frame 3 is detected',
    ).toEqual([true, false, true]);
  });
});

describe('[R77-6] Never emit tide: 0 into cdpHeapTimeline or browser-harness done bridge messages', () => {
  it('direct captureEndPhaseHeapSnapshot normalizes invalid/zero endTide to >= 1 (or prior sample tide)', async () => {
    const emptyTimeline: CdpHeapTimelineSample[] = [];
    await captureEndPhaseHeapSnapshot({
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      endFrame: 10,
      endTide: 0,
      cdpHeapTimeline: emptyTimeline,
      readHeapUsedMb: async () => 35,
      collectPostGcMb: async () => 22,
      timelineSampleMode: 'post-gc',
    });
    expect(
      emptyTimeline,
      '[R77-6] captureEndPhaseHeapSnapshot(endTide=0) on empty timeline must normalize tide to 1',
    ).toEqual([{ frame: 10, tide: 1, usedMb: 22 }]);

    const startTide15Timeline: CdpHeapTimelineSample[] = [{ frame: 0, tide: 15, usedMb: 20 }];
    await captureEndPhaseHeapSnapshot({
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      endFrame: 25,
      endTide: 0,
      cdpHeapTimeline: startTide15Timeline,
      readHeapUsedMb: async () => 40,
      collectPostGcMb: async () => 24,
      warmupStartFrame: 0,
      timelineSampleMode: 'post-gc',
    });
    expect(
      startTide15Timeline,
      '[R77-6] captureEndPhaseHeapSnapshot(endTide=0) after tide=15 baseline must normalize tide to 15 (monotonic & >= 1)',
    ).toEqual([
      { frame: 0, tide: 15, usedMb: 20 },
      { frame: 25, tide: 15, usedMb: 24 },
    ]);

    const malformedTimeline: CdpHeapTimelineSample[] = [];
    await captureEndPhaseHeapSnapshot({
      isSettled: () => false,
      drainPendingHeapSamples: async () => undefined,
      endFrame: 12,
      endTide: Number.NaN,
      cdpHeapTimeline: malformedTimeline,
      readHeapUsedMb: async () => 30,
      collectPostGcMb: async () => 21,
      timelineSampleMode: 'post-gc',
    });
    expect(malformedTimeline).toEqual([{ frame: 12, tide: 1, usedMb: 21 }]);
  });

  it('browser-harness never emits tide: 0 on booted, warmup-complete, screenshot, or done when telemetry tide is 0 or null, and enforces mode==="normal" & [2, 20] startTide domain', () => {
    const startTideCases: readonly {
      readonly mode: 'normal' | 'stress';
      readonly startTide: number | null;
      readonly expectedTide: number;
    }[] = [
      { mode: 'normal', startTide: null, expectedTide: 1 },
      { mode: 'normal', startTide: 2, expectedTide: 2 },
      { mode: 'normal', startTide: 15, expectedTide: 15 },
      { mode: 'normal', startTide: 20, expectedTide: 20 },
      { mode: 'stress', startTide: 15, expectedTide: 1 },
      { mode: 'normal', startTide: 25, expectedTide: 1 },
      { mode: 'normal', startTide: 1001, expectedTide: 1 },
    ];
    interface ObservedBridgeTides {
      readonly label: string;
      readonly booted: unknown;
      readonly warmupComplete: unknown;
      readonly screenshots: readonly unknown[];
      readonly done: unknown;
    }
    const observed: ObservedBridgeTides[] = [];
    const expected: ObservedBridgeTides[] = [];

    for (const tc of startTideCases) {
      for (const screenshotsEnabled of [false, true] as const) {
        const box = createVmHarnessSandbox({
          mode: tc.mode,
          turretId: 'ashrain',
          policy: 'dumb',
          maxFrames: 2,
          warmupFrames: 0,
          ticksPerFrame: 1,
          screenshotsEnabled,
          ...(tc.startTide !== null ? { startTide: tc.startTide } : {}),
        });

        // Boot telemetry is null at frame-0 warmup-complete, then frames emit tide: 0
        box.setTelemetry(null);
        let step = 0;
        const loop = (): void => {
          step += 1;
          box.advanceWallMs(4);
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: step,
              tide: 0,
              phase: 'combat',
              hp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(4),
            }),
          );
          box.registerGameRaf(loop);
        };
        box.registerGameRaf(loop);

        let handled = 0;
        for (let i = 0; i < 30; i += 1) {
          if (!box.pumpOneNativeRaf()) {
            break;
          }
          while (handled < box.notifications.length) {
            const n = box.notifications[handled]!;
            handled += 1;
            if (
              n['type'] === 'warmup-complete' ||
              n['type'] === 'screenshot' ||
              n['type'] === 'end-phase-enter'
            ) {
              box.resumeFromPause();
            }
          }
          if (box.notifications.some((n) => n['type'] === 'done')) {
            break;
          }
        }

        const bootedNotifs = box.notifications.filter((n) => n['type'] === 'booted');
        const warmupNotifs = box.notifications.filter((n) => n['type'] === 'warmup-complete');
        const screenshotNotifs = box.notifications.filter((n) => n['type'] === 'screenshot');
        const doneNotifs = box.notifications.filter((n) => n['type'] === 'done');
        expect(bootedNotifs).toHaveLength(1);
        expect(warmupNotifs).toHaveLength(1);
        expect(doneNotifs).toHaveLength(1);
        if (screenshotsEnabled) {
          expect(screenshotNotifs.length).toBeGreaterThanOrEqual(1);
        } else {
          expect(screenshotNotifs).toHaveLength(0);
        }

        const label = `mode=${tc.mode},startTide=${String(tc.startTide)},screenshots=${String(screenshotsEnabled)}`;
        observed.push({
          label,
          booted: bootedNotifs[0]?.['tide'],
          warmupComplete: warmupNotifs[0]?.['tide'],
          screenshots: screenshotNotifs.map((n) => n['tide']),
          done: doneNotifs[0]?.['tide'],
        });
        expected.push({
          label,
          booted: tc.expectedTide,
          warmupComplete: tc.expectedTide,
          screenshots: screenshotNotifs.map(() => tc.expectedTide),
          done: tc.expectedTide,
        });
      }
    }

    expect(
      observed,
      '[R77-6] booted, warmup-complete, screenshot, and done notifications must all carry domain-validated fallback tide (never 0, never stress startTide, never out-of-range >20)',
    ).toEqual(expected);
  });

  it(
    'E2E runPlaytest normalizes warmup-complete, end-phase-enter, and done tide: 0 for default startTide, startTide: 15, and post-warmup tide: 2 so cdpHeapTimeline has tide >= 1 and passes provenance with []',
    async () => {
      const cases: readonly {
        readonly label: string;
        readonly mode: 'stress' | 'normal';
        readonly startTide: number | null;
        readonly warmupFrames: number;
        readonly telemetryTide: number;
        readonly forceWarmupTideZero: boolean;
        readonly endWithDefeat: boolean;
        readonly expectedTide: number;
      }[] = [
        {
          // Hits runner.ts L1433-1441 (warmup-complete) & L1565/L1623 (done -> finalizeEndHeapBeforeGetResult)
          label: 'stress-default-start-tide',
          mode: 'stress',
          startTide: null,
          warmupFrames: 0,
          telemetryTide: 1,
          forceWarmupTideZero: true,
          endWithDefeat: false,
          expectedTide: 1,
        },
        {
          // Hits runner.ts L1433-1441 (warmup-complete) & L1481 (end-phase-enter) with startTide=15 -> defeat
          label: 'normal-start-tide-15-defeat',
          mode: 'normal',
          startTide: 15,
          warmupFrames: 0,
          telemetryTide: 15,
          forceWarmupTideZero: true,
          endWithDefeat: true,
          expectedTide: 15,
        },
        {
          // Hits runner.ts L1433-1441 (warmup-complete) & L1565/L1623 (done -> finalizeEndHeapBeforeGetResult) with startTide=15 -> timeout
          label: 'normal-start-tide-15-done-fallback',
          mode: 'normal',
          startTide: 15,
          warmupFrames: 0,
          telemetryTide: 15,
          forceWarmupTideZero: true,
          endWithDefeat: false,
          expectedTide: 15,
        },
        {
          // Warmup ends at tide=2, then end-phase-enter/done emit tide=0 -> must keep tide=2 (monotonic >= 1)
          label: 'normal-warmup-tide-2-end-tide-0',
          mode: 'normal',
          startTide: null,
          warmupFrames: 2,
          telemetryTide: 2,
          forceWarmupTideZero: false,
          endWithDefeat: true,
          expectedTide: 2,
        },
      ];

      for (const tc of cases) {
        vi.resetModules();

        const maxFrames = 6;
        const lethalStep = tc.warmupFrames + maxFrames + 1;
        const mock = createManagedMockCdpHarness({
          omitPerformanceMemory: true,
          initialHeapUsedMb: 40,
          initialHeapTotalMb: 96,
          onCollectGarbage: (windowKind) => (windowKind === 'warmup-complete' ? 20 : 22),
          transformBridgePayload: (parsed) => {
            if (parsed['type'] === 'warmup-complete' && tc.forceWarmupTideZero) {
              return { ...parsed, tide: 0 };
            }
            if (parsed['type'] === 'end-phase-enter' || parsed['type'] === 'done') {
              return { ...parsed, tide: 0 };
            }
            return parsed;
          },
          setupGame: ({ box, setCurrentFrame, setHeapUsedMb }) => {
            let step = 0;
            const turretId = tc.mode === 'stress' ? 'autocannon' : 'ashrain';
            const hordeCount = tc.mode === 'stress' ? 200 : 6;
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 0,
                tide: tc.telemetryTide,
                ...(tc.startTide !== null ? { devStartTide: tc.startTide } : {}),
                ...(tc.mode === 'stress' ? { stressTargetCount: 200 } : {}),
                phase: 'combat',
                hp: 100,
                turret: makeTurret(1, false, turretId),
                horde: makeHorde(hordeCount),
              }),
            );
            const gameLoop = (): void => {
              step += 1;
              setCurrentFrame(step);
              box.advanceWallMs(4);
              setHeapUsedMb(44);
              if (tc.endWithDefeat && step >= lethalStep) {
                box.setTelemetry(
                  makeTelemetrySnapshot({
                    tick: lethalStep,
                    tide: tc.telemetryTide,
                    ...(tc.startTide !== null ? { devStartTide: tc.startTide } : {}),
                    phase: 'defeat',
                    hp: 0,
                    kills: maxFrames,
                    turret: makeTurret(1, false, turretId),
                    horde: makeHorde(hordeCount),
                    meta: makeMeta(step >= lethalStep + 1),
                  }),
                );
              } else {
                box.setTelemetry(
                  makeTelemetrySnapshot({
                    tick: step,
                    tide: tc.telemetryTide,
                    ...(tc.startTide !== null ? { devStartTide: tc.startTide } : {}),
                    ...(tc.mode === 'stress' ? { stressTargetCount: 200 } : {}),
                    phase: 'combat',
                    hp: 100,
                    kills: step,
                    turret: makeTurret(1, false, turretId),
                    horde: makeHorde(hordeCount),
                  }),
                );
              }
              box.registerGameRaf(gameLoop);
            };
            box.registerGameRaf(gameLoop);
          },
        });

        mockRunnerDependencies(mock.CdpClientClass);

        try {
          const { runPlaytest } = await import('../../tools/playtest/runner.ts');
          const report = await runPlaytest({
            mode: tc.mode,
            turret: 'ashrain',
            policy: 'dumb',
            warmupFrames: tc.warmupFrames,
            maxFrames: tc.endWithDefeat ? 100 : maxFrames,
            ticksPerFrame: 1,
            ...(tc.mode === 'stress' ? { noHitstop: true } : {}),
            timeoutMs: 10_000,
            ...(tc.startTide !== null ? { startTide: tc.startTide } : {}),
          });

          const expectedOutcome =
            tc.mode === 'stress' ? 'stress_complete' : tc.endWithDefeat ? 'defeat' : 'timeout';
          expect(report.gameplay.outcome).toBe(expectedOutcome);
          expect(report.performance.cdpHeapTimeline).toEqual([
            { frame: tc.warmupFrames, tide: tc.expectedTide, usedMb: 20 },
            { frame: tc.warmupFrames + maxFrames, tide: tc.expectedTide, usedMb: 22 },
          ]);
          for (const sample of report.performance.cdpHeapTimeline) {
            expect(
              sample.tide,
              `[R77-6] (${tc.label}) every cdpHeapTimeline entry must have tide >= 1`,
            ).toBeGreaterThanOrEqual(1);
          }
          const provenanceIssues = validateCoreSingleRunProvenance(report, `r77-6-${tc.label}`, {
            allowDirty: true,
          });
          if (expectedOutcome === 'timeout') {
            expect(
              provenanceIssues.filter((issue) => !issue.includes('gameplay.outcome=timeout')),
              `[R77-6] (${tc.label}) timeout done-fallback must emit zero cdpHeapTimeline/tide provenance issues`,
            ).toEqual([]);
          } else {
            expect(
              provenanceIssues,
              `[R77-6] (${tc.label}) report must pass validateCoreSingleRunProvenance with []`,
            ).toEqual([]);
          }
        } finally {
          mock.closeActiveClient();
          await mock.waitForSimExit();
          vi.doUnmock('../../tools/playtest/process-manager.ts');
          vi.doUnmock('../../tools/playtest/cdp.ts');
          vi.doUnmock('node:child_process');
          vi.resetModules();
        }
      }
    },
    30_000,
  );
});

describe('[R78-5] Mobile empty-road fire-buffer flush >=1-frame Cool Pad hold & overheat arming guard', () => {
  it('starting TOUCH_AIM_ID while turret.overheated === true (or overheating mid-hold before lift) does not arm aimTouchStartSimTick and emits 0 TOUCH_COOL_ID events on lift', () => {
    const cases: readonly {
      readonly label: string;
      readonly frames: readonly TelemetrySnapshot[];
    }[] = [
      {
        label: 'start overheated -> lift overheated',
        frames: [
          makeTelemetrySnapshot({
            tick: 10,
            ashers: [makeAsherSnapshot({ id: 7801, simX: 270, simY: 360 })],
            turret: makeTurret(1, true, 'ashlance'),
          }),
          makeTelemetrySnapshot({
            tick: 11,
            ashers: [],
            turret: makeTurret(1, true, 'ashlance'),
          }),
          makeTelemetrySnapshot({
            tick: 12,
            ashers: [],
            turret: makeTurret(1, true, 'ashlance'),
          }),
        ],
      },
      {
        label: 'start overheated -> recover before lift (proves aimTouchStartSimTick was never armed)',
        frames: [
          makeTelemetrySnapshot({
            tick: 10,
            ashers: [makeAsherSnapshot({ id: 7802, simX: 270, simY: 360 })],
            turret: makeTurret(1, true, 'ashlance'),
          }),
          makeTelemetrySnapshot({
            tick: 11,
            ashers: [],
            turret: makeTurret(1, false, 'ashlance'),
          }),
          makeTelemetrySnapshot({
            tick: 12,
            ashers: [],
            turret: makeTurret(1, false, 'ashlance'),
          }),
        ],
      },
      {
        label: 'start normal -> overheat mid-hold -> recover before lift (proves overheat clears armed window)',
        frames: [
          makeTelemetrySnapshot({
            tick: 10,
            ashers: [makeAsherSnapshot({ id: 7803, simX: 270, simY: 360 })],
            turret: makeTurret(1, false, 'ashlance'),
          }),
          makeTelemetrySnapshot({
            tick: 11,
            ashers: [makeAsherSnapshot({ id: 7803, simX: 270, simY: 370 })],
            turret: makeTurret(1, true, 'ashlance'),
          }),
          makeTelemetrySnapshot({
            tick: 12,
            ashers: [],
            turret: makeTurret(1, false, 'ashlance'),
          }),
        ],
      },
    ];

    for (const tc of cases) {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashlance',
        policy: 'dumb',
        mobile: true,
        maxFrames: 20,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });

      box.setTelemetry(tc.frames[0]!);
      let step = 0;
      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        if (step < tc.frames.length) {
          box.setTelemetry(tc.frames[step]!);
        }
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();

      for (let i = 0; i < tc.frames.length; i += 1) {
        expect(box.pumpOneNativeRaf()).toBe(true);
      }

      const coolEvents = box.touchEvents.filter((ev) => ev.changedTouches.includes(2));
      expect(
        coolEvents,
        `[R78-5] (${tc.label}) must not arm aimTouchStartSimTick or dispatch any TOUCH_COOL_ID=2 event`,
      ).toEqual([]);
      expect(
        box.touchEvents.some((ev) => ev.type === 'touchstart' && ev.changedTouches.includes(1)),
        `[R78-5] (${tc.label}) must still start AIM_ID=1 on engageable enemy`,
      ).toBe(true);
      expect(
        box.touchEvents.some((ev) => ev.type === 'touchend' && ev.changedTouches.includes(1)),
        `[R78-5] (${tc.label}) must cleanly lift AIM_ID=1 on empty road`,
      ).toBe(true);
    }
  });

  it('empty-road fire-buffer flush within <= 8 sim ticks (not overheated) holds TOUCH_COOL_ID across >= 1 full rAF frame instead of a 0 ms same-frame touchstart+touchend macro', () => {
    // Subcase A: Road stays empty on Frame N+1 -> Frame N emits [touchend(1), touchstart(2)], Frame N+1 emits [touchend(2)]
    {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashlance',
        policy: 'dumb',
        mobile: true,
        maxFrames: 20,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });

      const frames: readonly TelemetrySnapshot[] = [
        makeTelemetrySnapshot({
          tick: 10,
          ashers: [makeAsherSnapshot({ id: 7810, simX: 270, simY: 360 })],
          turret: makeTurret(1, false, 'ashlance'),
        }),
        makeTelemetrySnapshot({
          tick: 11,
          ashers: [],
          turret: makeTurret(1, false, 'ashlance'),
        }),
        makeTelemetrySnapshot({
          tick: 12,
          ashers: [],
          turret: makeTurret(1, false, 'ashlance'),
        }),
      ];

      box.setTelemetry(frames[0]!);
      let step = 0;
      const activeTouchesDuringStep: number[][] = [];
      const loop = (): void => {
        step += 1;
        const lastEv = box.touchEvents[box.touchEvents.length - 1];
        activeTouchesDuringStep.push(lastEv ? [...lastEv.touches] : []);
        box.advanceWallMs(4);
        if (step < frames.length) {
          box.setTelemetry(frames[step]!);
        }
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();

      // Frame 1 (tick 10): engageable enemy -> touchstart(AIM_ID=1)
      const beforeF1 = box.touchEvents.length;
      expect(box.pumpOneNativeRaf()).toBe(true);
      const f1Evs = box.touchEvents.slice(beforeF1);
      expect(f1Evs).toEqual([{ type: 'touchstart', touches: [1], changedTouches: [1] }]);
      expect(activeTouchesDuringStep[0]).toEqual([1]);

      // Frame 2 (tick 11, delta=1<=8): road empties -> touchend(1) + touchstart(2) ONLY (NO same-frame touchend(2) macro!)
      const beforeF2 = box.touchEvents.length;
      expect(box.pumpOneNativeRaf()).toBe(true);
      const f2Evs = box.touchEvents.slice(beforeF2);
      expect(
        f2Evs,
        '[R78-5] frame N empty-road fire-buffer flush must hold TOUCH_COOL_ID=2 without emitting same-frame 0 ms touchend(2)',
      ).toEqual([
        { type: 'touchend', touches: [], changedTouches: [1] },
        { type: 'touchstart', touches: [2], changedTouches: [2] },
      ]);
      expect(
        activeTouchesDuringStep[1],
        '[R78-5] TOUCH_COOL_ID=2 must be genuinely held during frame N simulation step',
      ).toEqual([2]);

      // Frame 3 (tick 12): road still empty -> touchend(2) released strictly on subsequent frame (>= 1 rAF later)
      const beforeF3 = box.touchEvents.length;
      expect(box.pumpOneNativeRaf()).toBe(true);
      const f3Evs = box.touchEvents.slice(beforeF3);
      expect(
        f3Evs,
        '[R78-5] frame N+1 must release TOUCH_COOL_ID=2 cleanly once no longer needed',
      ).toEqual([{ type: 'touchend', touches: [], changedTouches: [2] }]);
      expect(activeTouchesDuringStep[2]).toEqual([]);
    }

    // Subcase B: Enemy reappears on Frame N+1 -> Frame N+1 releases TOUCH_COOL_ID=2 BEFORE starting fresh TOUCH_AIM_ID=1
    {
      const box = createVmHarnessSandbox({
        mode: 'normal',
        turretId: 'ashlance',
        policy: 'dumb',
        mobile: true,
        maxFrames: 20,
        warmupFrames: 0,
        ticksPerFrame: 1,
        screenshotsEnabled: false,
      });

      const frames: readonly TelemetrySnapshot[] = [
        makeTelemetrySnapshot({
          tick: 10,
          ashers: [makeAsherSnapshot({ id: 7820, simX: 270, simY: 360 })],
          turret: makeTurret(1, false, 'ashlance'),
        }),
        makeTelemetrySnapshot({
          tick: 11,
          ashers: [],
          turret: makeTurret(1, false, 'ashlance'),
        }),
        makeTelemetrySnapshot({
          tick: 12,
          ashers: [makeAsherSnapshot({ id: 7821, simX: 270, simY: 360 })],
          turret: makeTurret(1, false, 'ashlance'),
        }),
      ];

      box.setTelemetry(frames[0]!);
      let step = 0;
      const loop = (): void => {
        step += 1;
        box.advanceWallMs(4);
        if (step < frames.length) {
          box.setTelemetry(frames[step]!);
        }
        box.registerGameRaf(loop);
      };
      box.registerGameRaf(loop);

      expect(box.pumpOneNativeRaf()).toBe(true);
      box.resumeFromPause();

      // Frame 1: start AIM
      expect(box.pumpOneNativeRaf()).toBe(true);
      // Frame 2: empty road -> touchend(1) + touchstart(2)
      const beforeF2 = box.touchEvents.length;
      expect(box.pumpOneNativeRaf()).toBe(true);
      expect(box.touchEvents.slice(beforeF2)).toEqual([
        { type: 'touchend', touches: [], changedTouches: [1] },
        { type: 'touchstart', touches: [2], changedTouches: [2] },
      ]);

      // Frame 3: enemy reappears -> touchend(2) first, then fresh touchstart(1)
      const beforeF3 = box.touchEvents.length;
      expect(box.pumpOneNativeRaf()).toBe(true);
      expect(
        box.touchEvents.slice(beforeF3),
        '[R78-5] frame N+1 enemy reappearance must release flush COOL_ID=2 before starting fresh AIM_ID=1',
      ).toEqual([
        { type: 'touchend', touches: [], changedTouches: [2] },
        { type: 'touchstart', touches: [1], changedTouches: [1] },
      ]);
    }
  });
});

describe('[R79-4a] Mobile botController.lastHoldFire sync strictly matches live AshtideScene.computeHoldFire() Cool Pad semantics', () => {
  interface MobileHarnessFrameSpec {
    readonly telemetry: TelemetrySnapshot;
    readonly hasValidRect?: boolean;
  }

  function makeOmittedShotsTurret(
    id: string,
    overrides: Partial<TelemetrySnapshot['turret']> = {},
  ): TelemetrySnapshot['turret'] {
    return {
      id,
      heat: 30,
      maxHeat: 100,
      overheated: false,
      throttleTier: 1,
      throttleLabel: '标准',
      inRedlineZone: false,
      redlineDamageBonus: 0,
      ...overrides,
    };
  }

  function runMobileHarnessCombat(params: {
    readonly turretId: 'ashlance' | 'mawbore';
    readonly policy?: 'tactical' | 'dumb';
    readonly frames: readonly MobileHarnessFrameSpec[];
  }): {
    readonly activeTouchesByFrame: readonly (readonly number[])[];
    readonly touchEvents: readonly VmRecordedTouchEvent[];
  } {
    const metaSeed = buildPlaytestMetaStoragePayload(params.turretId);
    const script = buildBrowserHarnessScript({
      mode: 'normal',
      turretId: params.turretId,
      policy: params.policy ?? 'tactical',
      mobile: true,
      maxFrames: Math.max(20, params.frames.length + 5),
      warmupFrames: 0,
      ticksPerFrame: 1,
      screenshotsEnabled: false,
      metaSeed,
    });

    let wallMs = 1000;
    let probingTimer = true;
    let probeClockMs = 1000;
    let rectValid = params.frames[0]?.hasValidRect ?? true;
    let currentTelemetry: TelemetrySnapshot | null = params.frames[0]?.telemetry ?? null;
    const notifications: Array<Record<string, unknown>> = [];
    const touchEvents: VmRecordedTouchEvent[] = [];
    const nativeRafQueue = new Map<number, () => void>();
    let nextNativeRafId = 1;

    class LocalFakeMouseEvent {
      public readonly type: string;
      public constructor(type: string) {
        this.type = type;
      }
    }

    class LocalFakeKeyboardEvent {
      public readonly type: string;
      public constructor(type: string) {
        this.type = type;
      }
    }

    class LocalFakeCanvas {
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
        return rectValid
          ? { left: 100, top: 0, width: 540, height: 960 }
          : { left: 0, top: 0, width: 0, height: 0 };
      }

      public dispatchEvent(ev?: unknown): boolean {
        if (ev && typeof ev === 'object' && 'type' in ev && 'touches' in ev) {
          const touchEv = ev as {
            readonly type: unknown;
            readonly touches: unknown;
            readonly changedTouches?: unknown;
          };
          if (typeof touchEv.type === 'string' && touchEv.type.startsWith('touch')) {
            touchEvents.push({
              type: touchEv.type,
              touches: extractTouchIds(touchEv.touches),
              changedTouches: extractTouchIds(touchEv.changedTouches),
            });
          }
        }
        return true;
      }
    }

    class LocalFakePerformanceObserver {
      public observe(): void {}
      public takeRecords(): readonly unknown[] {
        return [];
      }
    }

    class LocalFakeResizeObserver {
      public observe(): void {}
      public disconnect(): void {}
    }

    const appCanvas = new LocalFakeCanvas();
    const fakeWindow: VmWindow = {
      location: { protocol: 'http:' },
      localStorage: createMemoryStorage(),
      crossOriginIsolated: true,
      performance: {
        now: () => {
          if (probingTimer) {
            probeClockMs += 0.005;
            return probeClockMs;
          }
          return wallMs;
        },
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
      querySelector: (selector: string): LocalFakeCanvas | null =>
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
      h: typeof LocalFakeCanvas,
      m: typeof LocalFakeMouseEvent,
      k: typeof LocalFakeKeyboardEvent,
      p: typeof LocalFakePerformanceObserver,
      r: typeof LocalFakeResizeObserver,
    ) => void;

    evalSandbox(
      fakeWindow,
      fakeDocument,
      LocalFakeCanvas,
      LocalFakeMouseEvent,
      LocalFakeKeyboardEvent,
      LocalFakePerformanceObserver,
      LocalFakeResizeObserver,
    );
    probingTimer = false;
    appCanvas.getContext('webgl2');
    fakeWindow.__ashtideTelemetry = (): TelemetrySnapshot | null => currentTelemetry;

    const pumpOne = (): boolean => {
      const first = nativeRafQueue.entries().next();
      if (first.done) {
        return false;
      }
      const [id, fn] = first.value;
      nativeRafQueue.delete(id);
      fn();
      return true;
    };

    let step = 0;
    const loop = (): void => {
      step += 1;
      wallMs += 4;
      if (step < params.frames.length) {
        currentTelemetry = params.frames[step]!.telemetry;
        rectValid = params.frames[step]!.hasValidRect ?? true;
      }
      fakeWindow.requestAnimationFrame(loop);
    };
    fakeWindow.requestAnimationFrame(loop);

    // Warmup frame 0 -> pause -> resume
    expect(pumpOne()).toBe(true);
    expect(notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
    fakeWindow.__playtestResume?.();

    const activeTouchesByFrame: number[][] = [];
    for (let i = 0; i < params.frames.length; i += 1) {
      expect(pumpOne()).toBe(true);
      const lastTouchEv = touchEvents[touchEvents.length - 1];
      activeTouchesByFrame.push(lastTouchEv ? [...lastTouchEv.touches].sort((a, b) => a - b) : []);
    }
    return { activeTouchesByFrame, touchEvents };
  }

  it('Cool Pad held ([2] flush and [1, 2] aim+cool) syncs lastHoldFire=true, and releasing Cool Pad restores shot-detection parity', () => {
    // Case 1: Active touches [2] (empty-road fire-buffer flush holds COOL_ID=2 without AIM_ID=1).
    // Synced lastHoldFire=true on Frame 2 suppresses a phantom +12% heuristic shot on Frame 3 so
    // COOL_ID=2 releases cleanly to [1]; then Frame 3 [1] syncs lastHoldFire=false so Frame 4's
    // genuine +12% barrel shot IS detected and arms #19 vent hold ([1, 2]).
    const coolOnlyFlushRun = runMobileHarnessCombat({
      turretId: 'ashlance',
      policy: 'tactical',
      frames: [
        {
          telemetry: makeTelemetrySnapshot({
            tick: 700,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7910, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', { heat: 56 }),
          }),
        },
        {
          telemetry: makeTelemetrySnapshot({
            tick: 701,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', { heat: 56 }),
          }),
        },
        {
          telemetry: makeTelemetrySnapshot({
            tick: 702,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7911, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', { heat: 68 }),
          }),
        },
        {
          telemetry: makeTelemetrySnapshot({
            tick: 703,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7911, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', {
              heat: 80,
              inRedlineZone: true,
              redlineDamageBonus: 0.2,
            }),
          }),
        },
      ],
    });

    expect(coolOnlyFlushRun.activeTouchesByFrame[0]).toEqual([1]);
    expect(
      coolOnlyFlushRun.activeTouchesByFrame[1],
      '[R79-4a] Frame 2 fire-buffer flush must hold COOL_ID=2 alone ([2])',
    ).toEqual([2]);
    expect(
      coolOnlyFlushRun.activeTouchesByFrame[2],
      '[R79-4a] Frame 2 [2] must sync lastHoldFire=true, suppressing phantom +12% shot on Frame 3 so COOL_ID=2 releases cleanly to [1]',
    ).toEqual([1]);
    expect(
      coolOnlyFlushRun.activeTouchesByFrame[3],
      '[R79-4a] releasing Cool Pad on Frame 3 ([1]) must sync lastHoldFire=false so genuine +12% shot on Frame 4 arms #19 and holds COOL_ID=2 ([1, 2])',
    ).toEqual([1, 2]);

    // Case 2: Active touches [1, 2] (mawbore out-of-range aim holdFire holds both AIM_ID=1 & COOL_ID=2).
    // At throttleTier=0, mawbore heatPerShot is 16.2 * 0.45 = 7.29%.
    // Synced lastHoldFire=true on Frame 1 suppresses a phantom +7.3% shot on Frame 2 (releases COOL_ID=2
    // to [1]), then Frame 2 [1] syncs lastHoldFire=false so Frame 3 detects the real barrel shot and holds [1, 2].
    const aimAndCoolRun = runMobileHarnessCombat({
      turretId: 'mawbore',
      policy: 'tactical',
      frames: [
        {
          telemetry: makeTelemetrySnapshot({
            tick: 710,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7920, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('mawbore', { heat: 50, throttleTier: 0, throttleLabel: '慢档' }),
          }),
        },
        {
          telemetry: makeTelemetrySnapshot({
            tick: 711,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7920, simX: 270, simY: 500 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('mawbore', { heat: 57.3, throttleTier: 0, throttleLabel: '慢档' }),
          }),
        },
        {
          telemetry: makeTelemetrySnapshot({
            tick: 712,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7920, simX: 270, simY: 500 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('mawbore', {
              heat: 64.6,
              throttleTier: 0,
              throttleLabel: '慢档',
            }),
          }),
        },
      ],
    });

    expect(
      aimAndCoolRun.activeTouchesByFrame[0],
      '[R79-4a] mawbore out-of-range hold must press both AIM_ID=1 and COOL_ID=2 ([1, 2])',
    ).toEqual([1, 2]);
    expect(
      aimAndCoolRun.activeTouchesByFrame[1],
      '[R79-4a] Frame 1 [1, 2] must sync lastHoldFire=true, suppressing phantom +7.3% jump on Frame 2 and releasing COOL_ID=2 to [1]',
    ).toEqual([1]);
    expect(
      aimAndCoolRun.activeTouchesByFrame[2],
      '[R79-4a] Frame 2 [1] after Cool Pad release must sync lastHoldFire=false so Frame 3 real +7.3% shot arms #19 and holds [1, 2]',
    ).toEqual([1, 2]);
  });

  it('no Cool Pad ([], [1], or !hasValidRect even when wantHoldFire=true) syncs lastHoldFire=false matching live hands-free auto-fire', () => {
    // Case A: Empty road [] (no AIM, no Cool Pad) -> AshtideScene.computeHoldFire() hands-free
    // auto-fires whenever Cool Pad is NOT held, so lastHoldFire MUST be false (never !has(AIM_ID)).
    // A genuine +12% hands-free shot on Frame 2 must be detected and arm #19 ([1, 2]).
    const emptyRoadNoCoolRun = runMobileHarnessCombat({
      turretId: 'ashlance',
      policy: 'tactical',
      frames: [
        {
          telemetry: makeTelemetrySnapshot({
            tick: 720,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', { heat: 56 }),
          }),
        },
        {
          telemetry: makeTelemetrySnapshot({
            tick: 721,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7930, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', { heat: 68 }),
          }),
        },
      ],
    });

    expect(
      emptyRoadNoCoolRun.activeTouchesByFrame[0],
      '[R79-4a] empty road frame must keep zero active touches ([])',
    ).toEqual([]);
    expect(
      emptyRoadNoCoolRun.activeTouchesByFrame[1],
      '[R79-4a] [] without Cool Pad must sync lastHoldFire=false so live hands-free +12% shot on Frame 2 is detected and arms #19 ([1, 2])',
    ).toEqual([1, 2]);

    // Case B: Active aiming [1] (no Cool Pad) -> lastHoldFire=false -> Frame 2 real +12% shot arms #19 ([1, 2]).
    const aimOnlyRun = runMobileHarnessCombat({
      turretId: 'ashlance',
      policy: 'tactical',
      frames: [
        {
          telemetry: makeTelemetrySnapshot({
            tick: 730,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7940, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', { heat: 56 }),
          }),
        },
        {
          telemetry: makeTelemetrySnapshot({
            tick: 731,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7940, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('ashlance', { heat: 68 }),
          }),
        },
      ],
    });

    expect(aimOnlyRun.activeTouchesByFrame[0]).toEqual([1]);
    expect(
      aimOnlyRun.activeTouchesByFrame[1],
      '[R79-4a] [1] without Cool Pad must sync lastHoldFire=false so Frame 2 real +12% shot arms #19 ([1, 2])',
    ).toEqual([1, 2]);

    // Case C: !hasValidRect while wantHoldFire=true (mawbore out of range wants Cool Pad, yet invalid
    // canvas rect prevents dispatching TOUCH_COOL_ID=2 -> activeTouches stays []). Synced lastHoldFire
    // MUST be false (reflecting actual undispatched Cool Pad) so Frame 2's hands-free +7.3% shot IS detected!
    const invalidRectRun = runMobileHarnessCombat({
      turretId: 'mawbore',
      policy: 'tactical',
      frames: [
        {
          hasValidRect: false,
          telemetry: makeTelemetrySnapshot({
            tick: 740,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7950, simX: 270, simY: 300 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('mawbore', { heat: 50, throttleTier: 0, throttleLabel: '慢档' }),
          }),
        },
        {
          hasValidRect: true,
          telemetry: makeTelemetrySnapshot({
            tick: 741,
            tide: 1,
            phase: 'combat',
            hp: 60,
            maxHp: 100,
            ashers: [makeAsherSnapshot({ id: 7950, simX: 270, simY: 500 })],
            appliedUpgrades: ['survival-emergency-purge-shield'],
            turret: makeOmittedShotsTurret('mawbore', { heat: 57.3, throttleTier: 0, throttleLabel: '慢档' }),
          }),
        },
      ],
    });

    expect(
      invalidRectRun.activeTouchesByFrame[0],
      '[R79-4a] !hasValidRect must dispatch zero touches even when wantHoldFire=true',
    ).toEqual([]);
    expect(
      invalidRectRun.activeTouchesByFrame[1],
      '[R79-4a] !hasValidRect (Cool Pad NOT held) must sync lastHoldFire=false so Frame 2 real +7.3% shot IS detected and arms #19 ([1, 2])',
    ).toEqual([1, 2]);
  });
});

describe('[R80-2] Dedicated overheat screenshot capture slot alongside redline-or-overheat', () => {
  function runScreenshotSequence(
    turretStateForFrame: (frameNum: number) => {
      readonly heat: number;
      readonly inRedlineZone: boolean;
      readonly overheated: boolean;
    },
    totalFrames: number,
    mode: 'normal' | 'stress' = 'normal',
  ): readonly { readonly key: string; readonly frame: number }[] {
    const box = createVmHarnessSandbox({
      mode,
      turretId: 'ashrain',
      policy: 'dumb',
      maxFrames: totalFrames + 5,
      warmupFrames: 0,
      ticksPerFrame: 1,
      screenshotsEnabled: true,
    });

    const snapshotForStep = (stepNum: number): TelemetrySnapshot => {
      const state = turretStateForFrame(stepNum);
      return makeTelemetrySnapshot({
        tick: 100 + stepNum,
        tide: 1,
        phase: 'combat',
        hp: 100,
        maxHp: 100,
        kills: 0,
        ashers: [],
        turret: {
          id: 'ashrain',
          heat: state.heat,
          maxHeat: 100,
          overheated: state.overheated,
          throttleTier: 1,
          throttleLabel: '标准',
          inRedlineZone: state.inRedlineZone,
          redlineDamageBonus: state.inRedlineZone && !state.overheated ? 0.2 : 0,
          shotsFired: stepNum,
        },
      });
    };

    let step = 0;
    box.setTelemetry(snapshotForStep(0));
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      box.setTelemetry(snapshotForStep(step));
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    const captured: Array<{ readonly key: string; readonly frame: number }> = [];
    let handled = 0;
    for (let pump = 0; pump < totalFrames + 40; pump += 1) {
      if (!box.pumpOneNativeRaf()) {
        break;
      }
      while (handled < box.notifications.length) {
        const n = box.notifications[handled]!;
        handled += 1;
        if (n['type'] === 'warmup-complete') {
          box.resumeFromPause();
        } else if (n['type'] === 'screenshot') {
          captured.push({
            key: String(n['key']),
            frame: Number(n['frame']),
          });
          box.advanceWallMs(20);
          box.resumeFromPause();
        }
      }
      if (step >= totalFrames) {
        break;
      }
    }
    return captured;
  }

  it('(a) captures redline-or-overheat on Redline first, then dedicated overheat once upon entering overheat lockout without repeating', () => {
    const shots = runScreenshotSequence((frameNum) => {
      if (frameNum >= 62 && frameNum <= 64) {
        return { heat: 80, inRedlineZone: true, overheated: false };
      }
      if (frameNum >= 65 && frameNum <= 69) {
        return { heat: 100, inRedlineZone: false, overheated: true };
      }
      return { heat: 30, inRedlineZone: false, overheated: false };
    }, 70);

    expect(
      shots,
      '[R80-2] Redline at frame >60 must fire only redline-or-overheat, then overheat lockout must fire dedicated overheat exactly once',
    ).toEqual([
      { key: 'redline-or-overheat', frame: 62 },
      { key: 'overheat', frame: 65 },
    ]);
  });

  it('(b) captures both redline-or-overheat and overheat cleanly across two consecutive frames on an instant overheat jump', () => {
    const shots = runScreenshotSequence((frameNum) => {
      if (frameNum >= 62 && frameNum <= 67) {
        return { heat: 100, inRedlineZone: false, overheated: true };
      }
      return { heat: 30, inRedlineZone: false, overheated: false };
    }, 68);

    expect(
      shots,
      '[R80-2] instant overheat jump (inRedlineZone=false, overheated=true) must capture redline-or-overheat then dedicated overheat on consecutive frames',
    ).toEqual([
      { key: 'redline-or-overheat', frame: 62 },
      { key: 'overheat', frame: 63 },
    ]);
  });

  it('(c) never emits overheat on a 0-overheat run (zero extra screenshot pauses)', () => {
    const shots = runScreenshotSequence((frameNum) => {
      if (frameNum >= 62 && frameNum <= 68) {
        return { heat: 82, inRedlineZone: true, overheated: false };
      }
      return { heat: 30, inRedlineZone: false, overheated: false };
    }, 70);

    expect(
      shots,
      '[R80-2] 0-overheat run must emit redline-or-overheat on Redline and NEVER emit overheat',
    ).toEqual([{ key: 'redline-or-overheat', frame: 62 }]);
  });

  it('(d) never captures overheat in stress mode (even when overheated at frame > 60) or when renderedFrames <= 60', () => {
    const stressShots = runScreenshotSequence(
      (frameNum) => {
        if (frameNum >= 62 && frameNum <= 68) {
          return { heat: 100, inRedlineZone: false, overheated: true };
        }
        return { heat: 30, inRedlineZone: false, overheated: false };
      },
      70,
      'stress',
    );

    expect(
      stressShots.some((s) => s.key === 'overheat'),
      '[R80-2] mode=stress must NEVER capture overheat screenshot even when overheated at frame > 60',
    ).toBe(false);
    expect(
      stressShots.some((s) => s.key === 'redline-or-overheat'),
      '[R80-2] mode=stress must NEVER capture redline-or-overheat screenshot',
    ).toBe(false);
    expect(
      stressShots,
      '[R80-2] mode=stress must still run past frame 60 and capture only its standard early-combat slot',
    ).toEqual([{ key: 'early-combat', frame: 60 }]);

    const earlyOverheatShots = runScreenshotSequence((frameNum) => {
      if (frameNum >= 50 && frameNum <= 60) {
        return { heat: 100, inRedlineZone: false, overheated: true };
      }
      return { heat: 30, inRedlineZone: false, overheated: false };
    }, 68);

    expect(
      earlyOverheatShots,
      '[R80-2] overheated=true only while renderedFrames <= 60 (including frame 60 boundary) must capture neither redline-or-overheat nor overheat',
    ).toEqual([]);
  });
});

describe('[R83-1] Mobile empty-road Cool Pad parity with AshtideScene.computeHoldFire()', () => {
  function makeMobileTurret(
    id: string,
    overrides: Partial<TelemetrySnapshot['turret']> = {},
    options?: { readonly omitShotsFired?: boolean },
  ): TelemetrySnapshot['turret'] {
    return {
      id,
      heat: 30,
      maxHeat: 100,
      overheated: false,
      throttleTier: 1,
      throttleLabel: '标准',
      inRedlineZone: false,
      redlineDamageBonus: 0,
      ...(options?.omitShotsFired === true ? {} : { shotsFired: 0 }),
      ...overrides,
    };
  }

  function runMultiFrameMobileCombat(params: {
    readonly turretId: 'cinderlob' | 'ashlance' | 'mawbore';
    readonly policy?: 'tactical' | 'dumb';
    readonly frames: readonly TelemetrySnapshot[];
  }): {
    readonly box: VmHarnessSandbox;
    readonly activeTouchesByFrame: readonly (readonly number[])[];
  } {
    const box = createVmHarnessSandbox({
      mode: 'normal',
      turretId: params.turretId,
      policy: params.policy ?? 'tactical',
      mobile: true,
      maxFrames: Math.max(20, params.frames.length + 5),
      warmupFrames: 0,
      ticksPerFrame: 1,
      screenshotsEnabled: false,
    });

    box.setTelemetry(params.frames[0]!);
    let step = 0;
    const loop = (): void => {
      step += 1;
      box.advanceWallMs(4);
      if (step < params.frames.length) {
        box.setTelemetry(params.frames[step]!);
      }
      box.registerGameRaf(loop);
    };
    box.registerGameRaf(loop);

    expect(box.pumpOneNativeRaf()).toBe(true);
    expect(box.notifications.some((n) => n['type'] === 'warmup-complete')).toBe(true);
    box.resumeFromPause();

    const activeTouchesByFrame: number[][] = [];
    for (let i = 0; i < params.frames.length; i += 1) {
      expect(box.pumpOneNativeRaf()).toBe(true);
      const lastTouch = box.touchEvents[box.touchEvents.length - 1];
      activeTouchesByFrame.push(lastTouch ? [...lastTouch.touches].sort((a, b) => a - b) : []);
    }
    return { box, activeTouchesByFrame };
  }

  it('(1) cinderlob tactical at heat=78 holds COOL_ID=2 on Mobile empty road, latches through hysteresis (68% -> 60%), and drops cleanly at <= 56% cool floor', () => {
    // Verify non-vacuously that upstream decideThrottleAction leaves holdFire=false at T0 heat=78
    // and T1 heat=68 on empty road so Mobile COOL_ID=2 hold proves hoisted emptyRoadHold + latch.
    const liveBot = createBotPolicyRuntime(readLiveBotCardConstants());
    const t0HotDec = liveBot.decideThrottleAction(
      'tactical',
      'cinderlob',
      {
        tick: 10,
        tide: 1,
        hitstopMs: 0,
        hp: 100,
        maxHp: 100,
        hasEngageable: false,
        ashers: [],
        turret: makeMobileTurret('cinderlob', { heat: 78, throttleTier: 0, throttleLabel: '慢档' }),
      },
      liveBot.createControllerState(),
      [],
    );
    expect(
      t0HotDec.holdFire,
      '[R83-1] upstream decideThrottleAction must leave holdFire=false at cinderlob T0 heat=78 on empty road',
    ).toBe(false);

    // Sequence A: cinderlob Tier 1 at heat=78 (next shot 22.5% -> 100.5% overheat risk) cooling down
    // across 78 -> 68 -> 60 -> 56 -> 55 on empty road (both T1 and T0 after downshift).
    const t1CoolingRun = runMultiFrameMobileCombat({
      turretId: 'cinderlob',
      policy: 'tactical',
      frames: [
        makeTelemetrySnapshot({
          tick: 10,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 78, throttleTier: 1 }),
        }),
        makeTelemetrySnapshot({
          tick: 11,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 68, throttleTier: 0, throttleLabel: '慢档' }),
        }),
        makeTelemetrySnapshot({
          tick: 12,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 60, throttleTier: 0, throttleLabel: '慢档' }),
        }),
        makeTelemetrySnapshot({
          tick: 13,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 56, throttleTier: 0, throttleLabel: '慢档' }),
        }),
        makeTelemetrySnapshot({
          tick: 14,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 55, throttleTier: 0, throttleLabel: '慢档' }),
        }),
      ],
    });
    expect(
      t1CoolingRun.activeTouchesByFrame,
      '[R83-1] Mobile cinderlob T1->T0 cooling 78 -> 68 -> 60 -> 56 -> 55 on empty road must hold [2] through hysteresis and release at <= 56%',
    ).toEqual([[2], [2], [2], [], []]);
    expect(t1CoolingRun.box.mouseEvents).toHaveLength(0);

    const coolEdges = t1CoolingRun.box.touchEvents
      .filter((e) => e.changedTouches.includes(2) && (e.type === 'touchstart' || e.type === 'touchend'))
      .map((e) => e.type);
    expect(
      coolEdges,
      '[R83-1] Mobile cinderlob cooling across 0.68 boundary must emit exactly 1 touchstart(2) + 1 touchend(2) (zero Cool Pad chatter)',
    ).toEqual(['touchstart', 'touchend']);

    // Sequence B: cinderlob already at Tier 0, heat=78 (where decideThrottleAction.holdFire === false)
    // still holds [2] immediately on Frame 0, stays latched at 68% & 60%, and releases at 56%.
    const t0CoolingRun = runMultiFrameMobileCombat({
      turretId: 'cinderlob',
      policy: 'tactical',
      frames: [
        makeTelemetrySnapshot({
          tick: 20,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 78, throttleTier: 0, throttleLabel: '慢档' }),
        }),
        makeTelemetrySnapshot({
          tick: 21,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 68, throttleTier: 0, throttleLabel: '慢档' }),
        }),
        makeTelemetrySnapshot({
          tick: 22,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 60, throttleTier: 0, throttleLabel: '慢档' }),
        }),
        makeTelemetrySnapshot({
          tick: 23,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 56, throttleTier: 0, throttleLabel: '慢档' }),
        }),
      ],
    });
    expect(
      t0CoolingRun.activeTouchesByFrame,
      '[R83-1] Mobile cinderlob T0 heat=78 -> 68 -> 60 -> 56 must hold [2] via emptyRoadHold and drop at 56%',
    ).toEqual([[2], [2], [2], []]);

    // Sequence C: nextShotThreat below 0.68 on Mobile (cinderlob T3 at heat=55: 0.55 + 0.4275 >= 0.96)
    const tier3ThreatRun = runMultiFrameMobileCombat({
      turretId: 'cinderlob',
      policy: 'tactical',
      frames: [
        makeTelemetrySnapshot({
          tick: 30,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 55, throttleTier: 3, throttleLabel: '超频' }),
        }),
      ],
    });
    expect(
      tier3ThreatRun.activeTouchesByFrame,
      '[R83-1] Mobile cinderlob T3 at heat=55 (nextShotThreat >= 0.96) must hold [2] on empty road',
    ).toEqual([[2]]);
  });

  it('(2) ashlance + #22 chassis-redline-governor at heat=82 (and sensitive empty-road cards #07/#21/#25/#26/#49) holds COOL_ID=2 on Mobile empty road and releases to [1] on engageable target', () => {
    const redlineGovRun = runMultiFrameMobileCombat({
      turretId: 'ashlance',
      policy: 'tactical',
      frames: [
        makeTelemetrySnapshot({
          tick: 40,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeMobileTurret('ashlance', {
            heat: 82,
            throttleTier: 0,
            throttleLabel: '慢档',
            inRedlineZone: true,
            redlineDamageBonus: 0.2,
          }),
        }),
        makeTelemetrySnapshot({
          tick: 41,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeMobileTurret('ashlance', {
            heat: 82,
            throttleTier: 1,
            inRedlineZone: true,
            redlineDamageBonus: 0.2,
          }),
        }),
        makeTelemetrySnapshot({
          tick: 42,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeMobileTurret('ashlance', { heat: 50, throttleTier: 1 }),
        }),
        makeTelemetrySnapshot({
          tick: 43,
          ashers: [makeAsherSnapshot({ id: 8301, simX: 270, simY: 360 })],
          appliedUpgrades: ['chassis-redline-governor'],
          turret: makeMobileTurret('ashlance', { heat: 50, throttleTier: 1 }),
        }),
      ],
    });
    expect(
      redlineGovRun.activeTouchesByFrame,
      '[R83-1] Mobile ashlance + #22 redline-governor must hold [2] at heat=82 (T0/T1) & heat=50 on empty road and release to [1] on engageable target',
    ).toEqual([[2], [2], [2], [1]]);
    expect(redlineGovRun.box.mouseEvents).toHaveLength(0);

    // Sync check: Mobile empty-road Cool Pad hold syncs botController.lastHoldFire=true so an omitted-shotsFired
    // +12% jump on the next frame does NOT falsely arm #19 vent barrier (releases Cool Pad to [1]).
    const syncedHoldRun = runMultiFrameMobileCombat({
      turretId: 'ashlance',
      policy: 'tactical',
      frames: [
        makeTelemetrySnapshot({
          tick: 50,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeMobileTurret('ashlance', { heat: 68 }, { omitShotsFired: true }),
        }),
        makeTelemetrySnapshot({
          tick: 51,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [makeAsherSnapshot({ id: 8302, simX: 270, simY: 300 })],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeMobileTurret(
            'ashlance',
            { heat: 80, inRedlineZone: true, redlineDamageBonus: 0.2 },
            { omitShotsFired: true },
          ),
        }),
      ],
    });
    expect(
      syncedHoldRun.activeTouchesByFrame,
      '[R83-1] Mobile empty-road [2] hold must sync botController.lastHoldFire=true, suppressing phantom +12% shot on Frame 2 and releasing to [1]',
    ).toEqual([[2], [1]]);
  });

  it('(3) ashlance + #19 at safe mid-heat (heat=56) still releases COOL_ID=2 ([]) on Mobile empty road (preserving R79-4a Case A)', () => {
    const safeMidHeatRun = runMultiFrameMobileCombat({
      turretId: 'ashlance',
      policy: 'tactical',
      frames: [
        makeTelemetrySnapshot({
          tick: 60,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeMobileTurret('ashlance', { heat: 56 }, { omitShotsFired: true }),
        }),
        makeTelemetrySnapshot({
          tick: 61,
          tide: 1,
          phase: 'combat',
          hp: 60,
          maxHp: 100,
          ashers: [makeAsherSnapshot({ id: 8303, simX: 270, simY: 300 })],
          appliedUpgrades: ['survival-emergency-purge-shield'],
          turret: makeMobileTurret('ashlance', { heat: 68 }, { omitShotsFired: true }),
        }),
      ],
    });
    expect(
      safeMidHeatRun.activeTouchesByFrame[0],
      '[R83-1] ashlance + #19 at safe mid-heat=56 on Mobile empty road must NOT hold COOL_ID=2 ([])',
    ).toEqual([]);
    expect(
      safeMidHeatRun.activeTouchesByFrame[1],
      '[R83-1] Frame 1 [] keeps lastHoldFire=false so genuine +12% shot on Frame 2 arms #19 ([1, 2])',
    ).toEqual([1, 2]);
  });

  it('(4) non-finite heat on Mobile empty road applies conservative COOL_ID=2 fail-safe WITHOUT latching the subsequent safe frame (R74-7 parity)', () => {
    const nonFiniteCases: readonly { readonly label: string; readonly heat: number }[] = [
      { label: 'NaN', heat: Number.NaN },
      { label: '-Infinity', heat: Number.NEGATIVE_INFINITY },
      { label: '+Infinity', heat: Number.POSITIVE_INFINITY },
    ];
    for (const tc of nonFiniteCases) {
      const run = runMultiFrameMobileCombat({
        turretId: 'ashlance',
        policy: 'tactical',
        frames: [
          makeTelemetrySnapshot({
            tick: 70,
            ashers: [],
            appliedUpgrades: [],
            turret: makeMobileTurret('ashlance', { heat: tc.heat, maxHeat: 100 }),
          }),
          makeTelemetrySnapshot({
            tick: 71,
            ashers: [],
            appliedUpgrades: [],
            turret: makeMobileTurret('ashlance', { heat: 58, maxHeat: 100 }),
          }),
        ],
      });
      expect(
        run.activeTouchesByFrame,
        `[R83-1 / R74-7] Mobile non-finite heat (${tc.label}) must hold [2] via upstream fail-safe on Frame 1 and immediately release to [] at heat=58 on Frame 2 (no hysteresis latch)`,
      ).toEqual([[2], []]);
    }

    // Invalid maxHeat on Mobile empty road must never hold COOL_ID=2 (both vanilla and special cards like #22)
    for (const badMaxHeat of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      const malformedRun = runMultiFrameMobileCombat({
        turretId: 'ashlance',
        policy: 'tactical',
        frames: [
          makeTelemetrySnapshot({
            tick: 80,
            ashers: [],
            appliedUpgrades: [],
            turret: makeMobileTurret('ashlance', { heat: 78, maxHeat: badMaxHeat }),
          }),
        ],
      });
      expect(
        malformedRun.activeTouchesByFrame,
        `[R83-1] Mobile invalid maxHeat=${String(badMaxHeat)} must NOT hold COOL_ID=2 on empty road`,
      ).toEqual([[]]);

      const malformedSpecialRun = runMultiFrameMobileCombat({
        turretId: 'ashlance',
        policy: 'tactical',
        frames: [
          makeTelemetrySnapshot({
            tick: 81,
            ashers: [],
            appliedUpgrades: ['chassis-redline-governor'],
            turret: makeMobileTurret('ashlance', { heat: 50, maxHeat: badMaxHeat }),
          }),
        ],
      });
      expect(
        malformedSpecialRun.activeTouchesByFrame,
        `[R85-4] Mobile invalid maxHeat=${String(badMaxHeat)} with #22 chassis-redline-governor must NOT bypass hasValidHeat or hold COOL_ID=2 on empty road`,
      ).toEqual([[]]);
    }
  });

  it('(5) dumb policy on Mobile empty road NEVER holds COOL_ID=2 even at heat=78 or with #22/#07', () => {
    const dumbRun = runMultiFrameMobileCombat({
      turretId: 'cinderlob',
      policy: 'dumb',
      frames: [
        makeTelemetrySnapshot({
          tick: 90,
          ashers: [],
          appliedUpgrades: ['chassis-redline-governor', 'chassis-cold-bore-chamber'],
          turret: makeMobileTurret('cinderlob', { heat: 78, throttleTier: 1 }),
        }),
        makeTelemetrySnapshot({
          tick: 91,
          ashers: [],
          appliedUpgrades: [],
          turret: makeMobileTurret('cinderlob', { heat: 78, throttleTier: 0, throttleLabel: '慢档' }),
        }),
      ],
    });
    expect(
      dumbRun.activeTouchesByFrame,
      '[R83-1] dumb policy on Mobile empty road must NEVER press COOL_ID=2 ([], [])',
    ).toEqual([[], []]);
    expect(dumbRun.box.touchEvents).toHaveLength(0);
  });
});

describe('[R97-1] formatComparableMultiRunSpreadSummary reflects aggregate p50HighVarianceWarning (combatFrameWorkMs.p50 || simActive.p50)', () => {
  type SpreadSummaryInput = Parameters<typeof formatComparableMultiRunSpreadSummary>[0];

  it('prints highVarianceWarning=true matching formatComparableHighVarianceWarning when simActive.p50 > 15% while combatFrameWorkMs.p50 <= 15%', () => {
    const hitstopMaskedResult: SpreadSummaryInput = {
      comparable: true,
      issues: [],
      spread: {
        count: 3,
        min: 1.45,
        median: 1.5,
        max: 1.54,
        spreadRatio: 0.06,
        highVarianceWarning: false,
      },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
      simActiveSpread: {
        count: 3,
        min: 2.0,
        median: 2.2,
        max: 2.4,
        spreadRatio: 0.1818,
        highVarianceWarning: true,
      },
    };

    const summary = formatComparableMultiRunSpreadSummary(hitstopMaskedResult);
    const warning = formatComparableHighVarianceWarning(hitstopMaskedResult);

    expect(warning).not.toBeNull();
    expect(warning!).toContain('simActive.p50=18.2% (> 15%)');
    expect(summary).toContain('spreadRatio=6.0%');
    expect(summary).toContain('highVarianceWarning=true tailHighVarianceWarning=false');
    expect(summary).toContain('simActiveSpreadRatio=18.2%');
  });

  it('derives highVarianceWarning fail-closed from own spread/simActiveSpread when p50HighVarianceWarning is omitted or non-boolean, and ignores prototype pollution', () => {
    const legacyOmittedAggregate = {
      comparable: true,
      issues: [],
      spread: {
        count: 3,
        min: 1.45,
        median: 1.5,
        max: 1.54,
        spreadRatio: 0.06,
        highVarianceWarning: false,
      },
      tailHighVarianceWarning: false,
      simActiveSpread: {
        count: 3,
        min: 2.0,
        median: 2.2,
        max: 2.4,
        spreadRatio: 0.1818,
        highVarianceWarning: true,
      },
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(legacyOmittedAggregate)).toContain(
      'highVarianceWarning=true tailHighVarianceWarning=false',
    );

    const legacyClean = {
      comparable: true,
      issues: [],
      spread: {
        count: 3,
        min: 1.48,
        median: 1.5,
        max: 1.52,
        spreadRatio: 0.0267,
        highVarianceWarning: false,
      },
      simActiveSpread: {
        count: 3,
        min: 1.48,
        median: 1.5,
        max: 1.52,
        spreadRatio: 0.0267,
        highVarianceWarning: false,
      },
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(legacyClean)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    const malformedNonBoolAggregate = {
      comparable: true,
      issues: [],
      p50HighVarianceWarning: Object.create(null),
      tailHighVarianceWarning: false,
      spread: {
        count: 3,
        min: 1.48,
        median: 1.5,
        max: 1.52,
        spreadRatio: 0.0267,
        highVarianceWarning: false,
      },
      simActiveSpread: {
        count: 3,
        min: 2.0,
        median: 2.2,
        max: 2.4,
        spreadRatio: 0.1818,
        highVarianceWarning: true,
      },
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(malformedNonBoolAggregate)).toContain(
      'highVarianceWarning=true tailHighVarianceWarning=false',
    );

    const protoPollutedAggregate = Object.assign(
      Object.create({
        p50HighVarianceWarning: true,
        simActiveSpread: {
          count: 3,
          min: 2.0,
          median: 2.2,
          max: 2.4,
          spreadRatio: 0.1818,
          highVarianceWarning: true,
        },
      }) as Record<string, unknown>,
      {
        comparable: true,
        issues: [],
        spread: {
          count: 3,
          min: 1.48,
          median: 1.5,
          max: 1.52,
          spreadRatio: 0.0267,
          highVarianceWarning: false,
        },
        tailHighVarianceWarning: false,
      },
    ) as unknown as SpreadSummaryInput;
    const protoSummary = formatComparableMultiRunSpreadSummary(protoPollutedAggregate);
    expect(protoSummary).toContain('highVarianceWarning=false tailHighVarianceWarning=false');
    expect(protoSummary).not.toContain('simActiveSpreadRatio=');
    expect(formatComparableHighVarianceWarning(protoPollutedAggregate)).toBeNull();

    const protoPollutedSubFlag = {
      comparable: true,
      issues: [],
      spread: Object.assign(
        Object.create({ highVarianceWarning: true }) as Record<string, unknown>,
        { count: 3, min: 1.48, median: 1.5, max: 1.52, spreadRatio: 0.0267 },
      ),
      simActiveSpread: Object.assign(
        Object.create({ highVarianceWarning: true }) as Record<string, unknown>,
        { count: 3, min: 1.48, median: 1.5, max: 1.52, spreadRatio: 0.0267 },
      ),
      tailHighVarianceWarning: false,
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(protoPollutedSubFlag)).toContain(
      'highVarianceWarning=n/a tailHighVarianceWarning=false',
    );
    expect(formatComparableHighVarianceWarning(protoPollutedSubFlag)).toBeNull();
  });
});

describe('[R99-1] Fail-closed OR aggregation for highVarianceWarning/tailHighVarianceWarning and formatRunSummary difficultyGate hardening', () => {
  type SpreadSummaryInput = Parameters<typeof formatComparableMultiRunSpreadSummary>[0];

  const makeSpreadMetric = (
    spreadRatio: number,
    highVarianceWarning: boolean,
  ) => ({
    count: 3,
    min: 1.5,
    median: 1.5,
    max: Number((1.5 * (1 + spreadRatio)).toFixed(3)),
    spreadRatio,
    highVarianceWarning,
  });

  it('forces highVarianceWarning=true and tailHighVarianceWarning=true on contradictory false or malformed top-level flags when an own sub-metric is true', () => {
    const contradictoryP50: SpreadSummaryInput = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      simActiveSpread: makeSpreadMetric(0.22, true),
    };
    const p50Summary = formatComparableMultiRunSpreadSummary(contradictoryP50);
    expect(p50Summary).toContain('highVarianceWarning=true tailHighVarianceWarning=false');
    expect(formatComparableHighVarianceWarning(contradictoryP50)).not.toBeNull();

    const contradictorySpreadP50: SpreadSummaryInput = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.22, true),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    };
    expect(formatComparableMultiRunSpreadSummary(contradictorySpreadP50)).toContain(
      'highVarianceWarning=true tailHighVarianceWarning=false',
    );

    const contradictoryTailP99: SpreadSummaryInput = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeSpreadMetric(0.1, false),
        p99: makeSpreadMetric(0.45, true),
      },
    };
    const tailSummary = formatComparableMultiRunSpreadSummary(contradictoryTailP99);
    expect(tailSummary).toContain('highVarianceWarning=false tailHighVarianceWarning=true');
    expect(formatComparableHighVarianceWarning(contradictoryTailP99)).not.toBeNull();

    const contradictorySimTailP95: SpreadSummaryInput = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      simActiveTailSpread: {
        p95: makeSpreadMetric(0.32, true),
        p99: makeSpreadMetric(0.1, false),
      },
    };
    expect(formatComparableMultiRunSpreadSummary(contradictorySimTailP95)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=true',
    );

    const malformedTailTopWithTrueSub = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: Object.create(null),
      tailSpread: {
        p95: makeSpreadMetric(0.1, false),
        p99: makeSpreadMetric(0.42, true),
      },
    } as unknown as SpreadSummaryInput;
    const malformedTailSummary = formatComparableMultiRunSpreadSummary(malformedTailTopWithTrueSub);
    expect(malformedTailSummary).toContain('highVarianceWarning=false tailHighVarianceWarning=true');
    expect(malformedTailSummary).not.toContain('tailHighVarianceWarning=[object]');
  });

  it('prints tailHighVarianceWarning=n/a (never un-evidenced false) when top-level is omitted and tail sub-records are absent, null, or prototype-polluted', () => {
    const absentTail = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(absentTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    const nullTail = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: null,
      simActiveTailSpread: null,
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(nullTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    const protoPollutedTailSubRecords = Object.assign(
      Object.create({
        tailHighVarianceWarning: true,
        tailSpread: {
          p95: makeSpreadMetric(0.4, true),
          p99: makeSpreadMetric(0.5, true),
        },
        simActiveTailSpread: {
          p95: makeSpreadMetric(0.4, true),
          p99: makeSpreadMetric(0.5, true),
        },
      }) as Record<string, unknown>,
      {
        comparable: true,
        issues: [],
        spread: makeSpreadMetric(0.04, false),
        p50HighVarianceWarning: false,
      },
    ) as unknown as SpreadSummaryInput;
    const protoTailSummary = formatComparableMultiRunSpreadSummary(protoPollutedTailSubRecords);
    expect(protoTailSummary).toContain('highVarianceWarning=false tailHighVarianceWarning=n/a');
    expect(formatComparableHighVarianceWarning(protoPollutedTailSubRecords)).toBeNull();

    const protoPollutedTailSubFlags = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: Object.assign(Object.create({ highVarianceWarning: true }) as Record<string, unknown>, {
          count: 3,
          min: 2,
          median: 2,
          max: 2,
          spreadRatio: 0,
        }),
        p99: Object.assign(Object.create({ highVarianceWarning: false }) as Record<string, unknown>, {
          count: 3,
          min: 3,
          median: 3,
          max: 3,
          spreadRatio: 0,
        }),
      },
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(protoPollutedTailSubFlags)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    const cleanOwnTailSubFlags = {
      comparable: true,
      issues: [],
      spread: makeSpreadMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: makeSpreadMetric(0.1, false),
        p99: makeSpreadMetric(0.1, false),
      },
    } as unknown as SpreadSummaryInput;
    expect(formatComparableMultiRunSpreadSummary(cleanOwnTailSubFlags)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );
  });

  it('hardens formatRunSummary difficultyGate so evaluated=true with passed=false and 0 alarms never prints PASS', () => {
    const makeSummaryReport = (
      difficultyGate: Record<string, unknown>,
    ): PlaytestRunReport => ({
      schemaVersion: 1,
      timestampIso: '2026-12-14T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261129',
      mode: 'normal',
      policy: 'dumb',
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: 'dumb',
        policyVersion: 'dumb-v1',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        viewport: {
          width: 540,
          height: 960,
          dpr: 1,
          mobile: false,
          backingWidth: 540,
          backingHeight: 960,
          textResolution: 1,
        },
      },
      gameplay: {
        outcome: 'defeat',
        turretId: 'ashrain',
        simTurretId: 'ashrain',
        policy: 'dumb',
        selectedTurretConfirmed: 'ashrain',
        unlockedCardCount: 16,
        metaLoadStatus: 'ok',
        seed: 20261129,
        requestedSeed: 20261129,
        startTide: null,
        requestedStartTide: null,
        stressTargetCount: null,
        finalHp: 0,
        maxHp: 100,
        finalTide: 1,
        finalTick: 10,
        renderedFrames: 10,
        warmupFrames: 0,
        measuredFrames: 10,
        combatFrames: 10,
        kills: 5,
        overheatCount: 0,
        redlineFrames: 0,
        redlineFrameRatio: 0,
        overheatedFrames: 0,
        overheatedFrameRatio: 0,
        throttleTierFrames: [0, 10, 0, 0],
        throttleDownCount: 0,
        throttleUpCount: 0,
        observedThrottleChanges: 0,
        upgradesPickedCount: 0,
        upgradesPicked: [],
        appliedUpgrades: [],
        preAppliedUpgrades: [],
        bossEncountered: false,
        bossDisplayName: null,
        bossEncounters: [],
        tideTimeline: [
          {
            tide: 1,
            startTick: 0,
            endTick: 10,
            hpStart: 100,
            hpEnd: 0,
            hpLost: 100,
            killsInTide: 5,
            overheatsInTide: 0,
            peakConcurrent: 4,
            combatFrames: 10,
            redlineFrames: 0,
            overheatedFrames: 0,
            throttleTierFrames: [0, 10, 0, 0],
          },
        ],
        peakConcurrentByTide: { '1': 4 },
        damageOverlapsPeak: 0,
        consoleErrorCount: 0,
        seenAshlingKinds: { crawler: 5 },
        offeredCardIds: {},
        unrecognizedAshlingKinds: [],
        unrecognizedOfferedCardIds: [],
        lastRunAshEarned: 0,
        deathContext: null,
      },
      difficultyGate: difficultyGate as unknown as PlaytestRunReport['difficultyGate'],
      performance: {
        wallDurationMs: 40,
        combatWallDurationMs: 40,
        screenshotPauseMs: 0,
        warmupFrames: 0,
        measuredFrames: 10,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs: { count: 9, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
        frameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
        combatRafDtMs: { count: 9, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
        combatFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
        simActiveCombatFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
        perfByTide: {
          '1': {
            combatFrames: 10,
            simActiveCombatFrames: 10,
            peakConcurrent: 4,
            frameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
            simActiveFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [20],
        heapTimeline: [{ frame: 10, usedMb: 20 }],
        heapPeakMb: 20,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: 10,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: 10, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: { startMb: 18, peakMb: 20, endMb: 20, slopeMbPer1kFrames: 200 },
        cdpHeapSummary: { startMb: 18, peakMb: 20, endMb: 20, slopeMbPer1kFrames: 200 },
      },
      screenshots: [],
      consoleErrors: [],
    });

    const inconsistentFail = formatRunSummary(
      'InconsistentGate',
      makeSummaryReport({
        evaluated: true,
        passed: false,
        alarms: [],
        hpLostThroughTide9: 10,
        hpLostThroughTide10: 10,
        hpByTide: { '1': 90 },
      }),
    );
    expect(inconsistentFail).not.toContain('difficultyGate: PASS');
    expect(inconsistentFail).toContain('difficultyGate: FAIL');

    const legitimatePass = formatRunSummary(
      'LegitPass',
      makeSummaryReport({
        evaluated: true,
        passed: true,
        alarms: [],
        hpLostThroughTide9: 10,
        hpLostThroughTide10: 10,
        hpByTide: { '1': 90 },
      }),
    );
    expect(legitimatePass).toContain('difficultyGate: PASS');

    const notEvaluated = formatRunSummary(
      'NotEvaluated',
      makeSummaryReport({
        evaluated: false,
        passed: true,
        alarms: [],
        hpLostThroughTide9: null,
        hpLostThroughTide10: null,
        hpByTide: {},
      }),
    );
    expect(notEvaluated).toContain('difficultyGate: N/A');

    const missingPassed = formatRunSummary(
      'MissingPassed',
      makeSummaryReport({
        evaluated: true,
        alarms: [],
        hpLostThroughTide9: 10,
        hpLostThroughTide10: 10,
        hpByTide: { '1': 90 },
      }),
    );
    expect(missingPassed).not.toContain('difficultyGate: PASS');
    expect(missingPassed).toContain('difficultyGate: <invalid>');
  });
});

describe('[R99-4] combatRafDtMs.count zero/positive asymmetry, resolved spread thresholds provenance/validation, and warning formatter reuse', () => {
  const makeCleanNormalReport = (overrides?: {
    readonly combatFrames?: number;
    readonly combatRafDtMs?: PlaytestRunReport['performance']['combatRafDtMs'];
    readonly combatFrameWorkMs?: PlaytestRunReport['performance']['combatFrameWorkMs'];
    readonly simActiveCombatFrameWorkMs?: PlaytestRunReport['performance']['simActiveCombatFrameWorkMs'];
  }): PlaytestRunReport => {
    const frames = overrides?.combatFrames ?? 3;
    const cfw = overrides?.combatFrameWorkMs ?? {
      count: frames,
      min: 1.0,
      avg: 1.0,
      p50: 1.0,
      p95: 1.0,
      p99: 1.0,
      max: 1.0,
    };
    const simCfw = overrides?.simActiveCombatFrameWorkMs ?? cfw;
    const rafDtMs = {
      count: Math.max(0, frames - 1),
      min: 4.0,
      avg: 4.0,
      p50: 4.0,
      p95: 4.0,
      p99: 4.0,
      max: 4.0,
    };
    const combatRafDtMs = overrides?.combatRafDtMs ?? rafDtMs;
    const wallDurationMs = frames * 4;
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: 'defeat',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'dumb',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261129,
      requestedSeed: 20261129,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 0,
      maxHp: 100,
      finalTide: 1,
      finalTick: frames,
      renderedFrames: frames,
      warmupFrames: 0,
      measuredFrames: frames,
      combatFrames: frames,
      kills: 2,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, frames, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: frames,
          hpStart: 100,
          hpEnd: 0,
          hpLost: 100,
          killsInTide: 2,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: frames,
          redlineFrames: 0,
          overheatedFrames: 0,
          throttleTierFrames: [0, frames, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 2 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: {
        tick: frames,
        tide: 1,
        turretOverheated: false,
        turretHeatRatio: 0.3,
        throttleTier: 1,
        activeAsherCount: 2,
        reserveCount: 0,
        activeByKind: { crawler: 2 },
        nearDefenseLineTop5: [],
        bossAlive: false,
        bossDisplayName: null,
        bossFormIndex: 0,
        bossHpRatio: null,
      },
    };
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-14T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261129',
      mode: 'normal',
      policy: 'dumb',
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: 'dumb',
        policyVersion: 'dumb-v1',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        viewport: {
          width: 540,
          height: 960,
          dpr: 1,
          mobile: false,
          backingWidth: 540,
          backingHeight: 960,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
      performance: {
        wallDurationMs,
        combatWallDurationMs: wallDurationMs,
        screenshotPauseMs: 0,
        warmupFrames: 0,
        measuredFrames: frames,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs,
        frameWorkMs: cfw,
        combatRafDtMs,
        combatFrameWorkMs: cfw,
        simActiveCombatFrameWorkMs: simCfw,
        perfByTide: {
          '1': {
            combatFrames: frames,
            simActiveCombatFrames: frames,
            peakConcurrent: 4,
            frameWorkMs: cfw,
            simActiveFrameWorkMs: simCfw,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: frames,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: frames, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: frames, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: frames, usedMb: 20 },
        ]),
      },
      screenshots: [],
      consoleErrors: [],
    };
  };

  it('rejects series mixing combatRafDtMs.count === 0 and > 0 as incomparable even when each run passes single-run provenance', () => {
    const runWithZeroCombatRaf = makeCleanNormalReport({
      combatFrames: 3,
      combatRafDtMs: { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 },
    });
    const runWithPositiveCombatRaf = makeCleanNormalReport({
      combatFrames: 3,
      combatRafDtMs: { count: 2, min: 4.0, avg: 4.0, p50: 4.0, p95: 4.0, p99: 4.0, max: 4.0 },
    });

    // Both single runs are provenance-clean on their own
    expect(validateRunProvenance(runWithZeroCombatRaf, 'run0')).toEqual([]);
    expect(validateRunProvenance(runWithPositiveCombatRaf, 'run1')).toEqual([]);

    // Positive controls: all-positive and all-zero remain comparable
    expect(
      evaluateComparableMultiRunSpread([runWithPositiveCombatRaf, runWithPositiveCombatRaf])
        .comparable,
    ).toBe(true);
    expect(
      evaluateComparableMultiRunSpread([runWithZeroCombatRaf, runWithZeroCombatRaf]).comparable,
    ).toBe(true);

    // Mixed 0 vs >0 MUST fail comparability with explicit combatRafDtMs.count issue
    const mixedRes = evaluateComparableMultiRunSpread([
      runWithZeroCombatRaf,
      runWithPositiveCombatRaf,
    ]);
    expect(mixedRes.comparable).toBe(false);
    expect(
      mixedRes.issues.some(
        (issue) =>
          issue.includes('performance.combatRafDtMs.count') && issue.includes('0') && issue.includes('>0'),
      ),
    ).toBe(true);
  });

  it('records resolved thresholds on all return paths and reuses result.thresholds in formatComparableHighVarianceWarning without repeating options', () => {
    const rLow = makeCleanNormalReport({
      combatFrames: 10,
      combatFrameWorkMs: { count: 10, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 },
    });
    const rHigh = makeCleanNormalReport({
      combatFrames: 10,
      combatFrameWorkMs: { count: 10, min: 1.0, avg: 1.62, p50: 1.62, p95: 2.24, p99: 2.95, max: 3.5 },
    });

    // Custom tight thresholds 0.05 / 0.10 / 0.15: spreads are p50=8%, p95=12%, p99=18%
    const customRes = evaluateComparableMultiRunSpread([rLow, rLow, rHigh], 0.05, {
      tailP95WarnThresholdRatio: 0.1,
      tailP99WarnThresholdRatio: 0.15,
    });
    expect(customRes.comparable).toBe(true);
    expect(customRes.thresholds).toEqual({
      p50: 0.05,
      p95: 0.1,
      p99: 0.15,
    });

    // Calling formatComparableHighVarianceWarning(customRes) WITHOUT repeating threshold args MUST use customRes.thresholds
    const warning = formatComparableHighVarianceWarning(customRes);
    expect(warning).not.toBeNull();
    expect(warning!).toContain('p50=8.0% (> 5%)');
    expect(warning!).toContain('p95=12.0% (> 10%)');
    expect(warning!).toContain('p99=18.0% (> 15%)');
    expect(warning!).not.toContain('flagged metric(s)');

    // Explicit caller threshold override still takes precedence over result.thresholds
    const overriddenWarn = formatComparableHighVarianceWarning(customRes, 0.15, {
      tailP95WarnThresholdRatio: 0.25,
      tailP99WarnThresholdRatio: 0.35,
    });
    expect(overriddenWarn).not.toBeNull();
    expect(overriddenWarn!).toContain('flagged metric(s): p50(spreadRatio=8.0%)');

    // Non-array early return path ALSO records resolved thresholds
    const nonArrayRes = evaluateComparableMultiRunSpread(
      null as unknown as readonly PlaytestRunReport[],
      0.05,
      { tailP95WarnThresholdRatio: 0.1, tailP99WarnThresholdRatio: 0.15 },
    );
    expect(nonArrayRes.comparable).toBe(false);
    expect(nonArrayRes.thresholds).toEqual({
      p50: 0.05,
      p95: 0.1,
      p99: 0.15,
    });

    // Prototype-inherited or invalid result.thresholds in formatComparableHighVarianceWarning falls back safely to defaults
    const protoThresholdsResult = Object.assign(
      Object.create({ thresholds: { p50: 0.01, p95: 0.01, p99: 0.01 } }) as Record<string, unknown>,
      {
        comparable: true,
        issues: [],
        spread: { count: 3, min: 1.5, median: 1.5, max: 1.8, spreadRatio: 0.2, highVarianceWarning: true },
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      },
    ) as unknown as Parameters<typeof formatComparableHighVarianceWarning>[0];
    expect(formatComparableHighVarianceWarning(protoThresholdsResult)).toContain('p50=20.0% (> 15%)');

    const badThresholdsResult = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0, p95: Number.NaN, p99: -0.1 },
      spread: { count: 3, min: 1.5, median: 1.5, max: 1.8, spreadRatio: 0.2, highVarianceWarning: true },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as Parameters<typeof formatComparableHighVarianceWarning>[0];
    expect(formatComparableHighVarianceWarning(badThresholdsResult)).toContain('p50=20.0% (> 15%)');
  });

  it('flags invalid (NaN, Infinity, <= 0, non-object options) and inverted (p95 < p50 or p99 < p95) caller threshold overrides as comparable=false', () => {
    const r1 = makeCleanNormalReport({ combatFrames: 10 });
    const r2 = makeCleanNormalReport({ combatFrames: 10 });

    // Default omitted overrides stay comparable with 0.15 / 0.25 / 0.35
    const defaultRes = evaluateComparableMultiRunSpread([r1, r2]);
    expect(defaultRes.comparable).toBe(true);
    expect(defaultRes.issues).toEqual([]);
    expect(defaultRes.thresholds).toEqual({
      p50: 0.15,
      p95: 0.25,
      p99: 0.35,
    });

    // Non-object options overrides MUST flag incomparable
    for (const badOpts of [null, [], 'invalid', 123] as unknown[]) {
      const badOptsRes = evaluateComparableMultiRunSpread(
        [r1, r2],
        0.15,
        badOpts as Parameters<typeof evaluateComparableMultiRunSpread>[2],
      );
      expect(badOptsRes.comparable).toBe(false);
      expect(badOptsRes.issues.some((e) => e.includes('comparable spread options'))).toBe(true);
    }

    // Invalid warnThresholdRatio overrides: NaN, Infinity, 0, negative
    for (const badP50 of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -0.05]) {
      const res = evaluateComparableMultiRunSpread([r1, r2], badP50);
      expect(res.comparable, `expected comparable=false for warnThresholdRatio=${String(badP50)}`).toBe(
        false,
      );
      expect(res.issues.some((e) => e.includes('warnThresholdRatio'))).toBe(true);
    }

    // Invalid tail threshold overrides: NaN, Infinity, 0, negative
    for (const badTail of [Number.NaN, Number.POSITIVE_INFINITY, 0, -0.1]) {
      const res95 = evaluateComparableMultiRunSpread([r1, r2], 0.15, {
        tailP95WarnThresholdRatio: badTail,
      });
      expect(res95.comparable, `expected comparable=false for tailP95=${String(badTail)}`).toBe(false);
      expect(res95.issues.some((e) => e.includes('tailP95WarnThresholdRatio'))).toBe(true);

      const res99 = evaluateComparableMultiRunSpread([r1, r2], 0.15, {
        tailP99WarnThresholdRatio: badTail,
      });
      expect(res99.comparable, `expected comparable=false for tailP99=${String(badTail)}`).toBe(false);
      expect(res99.issues.some((e) => e.includes('tailP99WarnThresholdRatio'))).toBe(true);
    }

    // Inverted overrides: p95 < p50
    const invertedP95 = evaluateComparableMultiRunSpread([r1, r2], 0.2, {
      tailP95WarnThresholdRatio: 0.1,
    });
    expect(invertedP95.comparable).toBe(false);
    expect(invertedP95.issues.some((e) => e.includes('p95') && e.includes('p50'))).toBe(true);

    // Inverted overrides: p99 < p95
    const invertedP99 = evaluateComparableMultiRunSpread([r1, r2], 0.15, {
      tailP95WarnThresholdRatio: 0.3,
      tailP99WarnThresholdRatio: 0.2,
    });
    expect(invertedP99.comparable).toBe(false);
    expect(invertedP99.issues.some((e) => e.includes('p99') && e.includes('p95'))).toBe(true);
  });
});

describe('[R97-3] mockRunnerDependencies eliminates real git subprocess spawns and stays deterministic in non-git directories', () => {
  it('intercepts all 4 readGitMetadata git probes in-process with deterministic provenance even against a non-git temp dir', async () => {
    vi.resetModules();
    const mock = createManagedMockCdpHarness({
      initialHeapUsedMb: 20,
      onCollectGarbage: () => 20,
      setupGame: () => undefined,
    });
    const deps = mockRunnerDependencies(mock.CdpClientClass);
    const nonGitDir = mkdtempSync(join(tmpdir(), 'ashtide-r97-3-nongit-'));
    try {
      const { readGitMetadata } = await import('../../tools/playtest/runner.ts');
      const meta = readGitMetadata(nonGitDir);
      expect(deps.gitSpawnCalls).toHaveLength(4);
      expect(meta.gitCommit).toBe(MOCK_RUNNER_GIT_COMMIT);
      expect(meta.gitDirty).toBe(false);
      expect(meta.gameDirty).toBe(false);
      expect(meta.qaHarnessDirty).toBe(false);
      expect(typeof meta.gameTreeHash).toBe('string');
      expect(meta.gameTreeHash!.length).toBeGreaterThan(0);
      expect(typeof meta.qaHarnessTreeHash).toBe('string');
      expect(meta.qaHarnessTreeHash!.length).toBe(12);

      const childProc = await import('node:child_process');
      expect(() => childProc.spawnSync('not-git', ['--version'])).toThrow(
        /Unexpected spawnSync command/,
      );
    } finally {
      rmSync(nonGitDir, { recursive: true, force: true });
      mock.closeActiveClient();
      await mock.waitForSimExit();
      vi.doUnmock('../../tools/playtest/process-manager.ts');
      vi.doUnmock('../../tools/playtest/cdp.ts');
      vi.doUnmock('node:child_process');
      vi.resetModules();
    }
  });
});

describe('[R98-3] buildDeterminismVerificationReport & runDeterminismVerification fail closed on normal-mode timeouts unless own allowNormalTimeout: true', () => {
  const makeDeterminismFixture = (overrides?: {
    readonly mode?: 'normal' | 'stress';
    readonly outcome?: 'victory' | 'defeat' | 'timeout' | 'stress_complete';
  }): PlaytestRunReport => {
    const mode = overrides?.mode ?? 'normal';
    const outcome =
      overrides?.outcome ?? (mode === 'stress' ? 'stress_complete' : 'victory');
    const frames = 10;
    const cfw = { count: frames, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 };
    const rafDtMs = { count: frames - 1, min: 4.0, avg: 4.0, p50: 4.0, p95: 4.0, p99: 4.0, max: 4.0 };
    const wallDurationMs = frames * 4;
    const isDefeat = outcome === 'defeat';
    const finalHp = isDefeat ? 0 : outcome === 'timeout' ? 60 : 90;
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome,
      turretId: 'ashrain',
      simTurretId: mode === 'stress' ? 'autocannon' : 'ashrain',
      policy: 'tactical',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261129,
      requestedSeed: 20261129,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: mode === 'stress' ? 200 : null,
      finalHp,
      maxHp: 100,
      finalTide: 1,
      finalTick: frames,
      renderedFrames: frames,
      warmupFrames: 0,
      measuredFrames: frames,
      combatFrames: frames,
      kills: 4,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, frames, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: frames,
          hpStart: 100,
          hpEnd: finalHp,
          hpLost: 100 - finalHp,
          killsInTide: 4,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: frames,
          redlineFrames: 0,
          overheatedFrames: 0,
          throttleTierFrames: [0, frames, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 4 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: isDefeat
        ? {
            tick: frames,
            tide: 1,
            turretOverheated: false,
            turretHeatRatio: 0.3,
            throttleTier: 1,
            activeAsherCount: 2,
            reserveCount: 0,
            activeByKind: { crawler: 2 },
            nearDefenseLineTop5: [],
            bossAlive: false,
            bossDisplayName: null,
            bossFormIndex: 0,
            bossHpRatio: null,
          }
        : null,
    };

    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261129',
      mode,
      policy: 'tactical',
      noHitstop: mode === 'stress',
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: mode === 'stress' ? 'uncapped' : 'fast',
        policy: 'tactical',
        policyVersion: 'tactical-v1',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        viewport: {
          width: 1280,
          height: 720,
          dpr: 1,
          mobile: false,
          backingWidth: 1280,
          backingHeight: 720,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, mode),
      performance: {
        wallDurationMs,
        combatWallDurationMs: wallDurationMs,
        screenshotPauseMs: 0,
        warmupFrames: 0,
        measuredFrames: frames,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs,
        frameWorkMs: cfw,
        combatRafDtMs: rafDtMs,
        combatFrameWorkMs: cfw,
        simActiveCombatFrameWorkMs: cfw,
        perfByTide: {
          '1': {
            combatFrames: frames,
            simActiveCombatFrames: frames,
            peakConcurrent: 4,
            frameWorkMs: cfw,
            simActiveFrameWorkMs: cfw,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: frames,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: frames, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: frames, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: frames, usedMb: 20 },
        ]),
      },
      screenshots: [],
      consoleErrors: [],
    };
  };

  it('rejects paired normal-mode outcome="timeout" runs by default (fail-closed) with run1.provenance & run2.provenance timeout errors', () => {
    const run1 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });
    const run2 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });

    const report = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261129, mode: 'normal' },
      run1,
      run2,
    );
    expect(report.verified).toBe(false);
    const run1Prov = report.mismatches.find((m) => m.field === 'run1.provenance');
    const run2Prov = report.mismatches.find((m) => m.field === 'run2.provenance');
    expect(run1Prov).toBeDefined();
    expect(run2Prov).toBeDefined();
    expect(Array.isArray(run1Prov?.run1)).toBe(true);
    expect(Array.isArray(run2Prov?.run2)).toBe(true);
    expect(
      (run1Prov?.run1 as readonly string[]).some((msg) => msg.includes('gameplay.outcome=timeout')),
    ).toBe(true);
    expect(
      (run2Prov?.run2 as readonly string[]).some((msg) => msg.includes('gameplay.outcome=timeout')),
    ).toBe(true);
  });

  it('rejects prototype-polluted and non-boolean allowNormalTimeout values (strict own === true guard)', () => {
    const run1 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });
    const run2 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });

    // 1. Prototype-inherited allowNormalTimeout on options object (own turret/seed/mode valid)
    const protoInheritedOpts = Object.assign(
      Object.create({ allowNormalTimeout: true }) as Record<string, unknown>,
      { turret: 'ashrain', seed: 20261129, mode: 'normal' },
    ) as Parameters<typeof buildDeterminismVerificationReport>[0];
    const inheritedRes = buildDeterminismVerificationReport(protoInheritedOpts, run1, run2);
    expect(inheritedRes.verified).toBe(false);
    expect(inheritedRes.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
    expect(inheritedRes.mismatches.some((m) => m.field === 'run2.provenance')).toBe(true);

    // 2. Pure Object.create({ allowNormalTimeout: true }) fails closed
    const bareProtoOpts = Object.create({
      allowNormalTimeout: true,
    }) as Parameters<typeof buildDeterminismVerificationReport>[0];
    const bareProtoRes = buildDeterminismVerificationReport(bareProtoOpts, run1, run2);
    expect(bareProtoRes.verified).toBe(false);
    expect(bareProtoRes.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
    expect(bareProtoRes.mismatches.some((m) => m.field === 'run2.provenance')).toBe(true);

    // 3. Global Object.prototype.allowNormalTimeout = true pollution fails closed
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'allowNormalTimeout', {
      value: true,
      configurable: true,
      writable: true,
    });
    try {
      const pollutedRes = buildDeterminismVerificationReport(
        { turret: 'ashrain', seed: 20261129, mode: 'normal' },
        run1,
        run2,
      );
      expect(pollutedRes.verified).toBe(false);
      expect(pollutedRes.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
      expect(pollutedRes.mismatches.some((m) => m.field === 'run2.provenance')).toBe(true);
    } finally {
      delete objProto['allowNormalTimeout'];
    }

    // 4. Non-boolean truthy own values ('true', 1) fail closed
    for (const badFlag of ['true', 1, {}] as unknown[]) {
      const truthyRes = buildDeterminismVerificationReport(
        {
          turret: 'ashrain',
          seed: 20261129,
          mode: 'normal',
          allowNormalTimeout: badFlag as boolean,
        } as Parameters<typeof buildDeterminismVerificationReport>[0],
        run1,
        run2,
      );
      expect(truthyRes.verified).toBe(false);
      expect(truthyRes.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
    }
  });

  it('accepts matched normal timeouts with explicit own allowNormalTimeout: true, while keeping stress timeouts rejected', () => {
    const normalTimeout1 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });
    const normalTimeout2 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });

    const optedIn = buildDeterminismVerificationReport(
      {
        turret: 'ashrain',
        seed: 20261129,
        mode: 'normal',
        allowNormalTimeout: true,
      },
      normalTimeout1,
      normalTimeout2,
    );
    expect(optedIn.verified).toBe(true);
    expect(optedIn.mismatches).toEqual([]);

    // Stress-mode timeout MUST still fail closed even with allowNormalTimeout: true
    const stressTimeout1 = makeDeterminismFixture({ mode: 'stress', outcome: 'timeout' });
    const stressTimeout2 = makeDeterminismFixture({ mode: 'stress', outcome: 'timeout' });
    const stressOptedIn = buildDeterminismVerificationReport(
      {
        turret: 'ashrain',
        seed: 20261129,
        mode: 'stress',
        allowNormalTimeout: true,
      },
      stressTimeout1,
      stressTimeout2,
    );
    expect(stressOptedIn.verified).toBe(false);
    expect(stressOptedIn.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
    expect(stressOptedIn.mismatches.some((m) => m.field === 'run2.provenance')).toBe(true);
  });

  it('preserves verified=true, mismatches=[] for normal victory, normal defeat, and stress stress_complete pairs', () => {
    const victory1 = makeDeterminismFixture({ mode: 'normal', outcome: 'victory' });
    const victory2 = makeDeterminismFixture({ mode: 'normal', outcome: 'victory' });
    const victoryRes = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261129, mode: 'normal' },
      victory1,
      victory2,
    );
    expect(victoryRes.verified).toBe(true);
    expect(victoryRes.mismatches).toEqual([]);

    const defeat1 = makeDeterminismFixture({ mode: 'normal', outcome: 'defeat' });
    const defeat2 = makeDeterminismFixture({ mode: 'normal', outcome: 'defeat' });
    const defeatRes = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261129, mode: 'normal' },
      defeat1,
      defeat2,
    );
    expect(defeatRes.verified).toBe(true);
    expect(defeatRes.mismatches).toEqual([]);

    const stress1 = makeDeterminismFixture({ mode: 'stress', outcome: 'stress_complete' });
    const stress2 = makeDeterminismFixture({ mode: 'stress', outcome: 'stress_complete' });
    const stressRes = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261129, mode: 'stress' },
      stress1,
      stress2,
    );
    expect(stressRes.verified).toBe(true);
    expect(stressRes.mismatches).toEqual([]);

    // CLI finalizer parity sanity check with parseCliArgs defaults
    const cliDefaultArgs = parseCliArgs(['--verify-determinism']);
    expect(cliDefaultArgs.allowTimeout).toBe(false);
    expect(finalizeCliDeterminismVerification(victoryRes).report.verified).toBe(true);
  });

  it('forwards CLI --allow-timeout cleanly via buildCliDeterminismRunOptions while staying fail-closed by default and under prototype pollution', () => {
    const run1 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });
    const run2 = makeDeterminismFixture({ mode: 'normal', outcome: 'timeout' });
    const baseRunOpts = {
      turret: 'ashrain' as const,
      seed: 20261129,
      mode: 'normal' as const,
    };

    // 1. Default CLI `--verify-determinism` omits --allow-timeout -> allowNormalTimeout=false -> both layers fail closed
    const strictArgs = parseCliArgs(['--verify-determinism']);
    const strictDetOpts = buildCliDeterminismRunOptions(strictArgs, baseRunOpts);
    expect(Object.hasOwn(strictDetOpts, 'allowNormalTimeout')).toBe(true);
    expect(strictDetOpts.allowNormalTimeout).toBe(false);
    const strictRaw = buildDeterminismVerificationReport(
      {
        turret: strictDetOpts.turret ?? 'ashrain',
        seed: strictDetOpts.seed ?? 20261129,
        mode: strictDetOpts.mode ?? 'normal',
        allowNormalTimeout: strictDetOpts.allowNormalTimeout,
      },
      run1,
      run2,
    );
    expect(strictRaw.verified).toBe(false);
    expect(
      finalizeCliDeterminismVerification(strictRaw, { allowTimeout: strictArgs.allowTimeout })
        .report.verified,
    ).toBe(false);

    // 2. CLI `--verify-determinism --allow-timeout` -> allowNormalTimeout=true -> both runner & CLI finalizer pass
    const allowArgs = parseCliArgs(['--verify-determinism', '--allow-timeout']);
    const allowDetOpts = buildCliDeterminismRunOptions(allowArgs, baseRunOpts);
    expect(Object.hasOwn(allowDetOpts, 'allowNormalTimeout')).toBe(true);
    expect(allowDetOpts.allowNormalTimeout).toBe(true);
    const allowRaw = buildDeterminismVerificationReport(
      {
        turret: allowDetOpts.turret ?? 'ashrain',
        seed: allowDetOpts.seed ?? 20261129,
        mode: allowDetOpts.mode ?? 'normal',
        allowNormalTimeout: allowDetOpts.allowNormalTimeout,
      },
      run1,
      run2,
    );
    expect(allowRaw.verified).toBe(true);
    expect(allowRaw.mismatches).toEqual([]);
    const allowFinalized = finalizeCliDeterminismVerification(allowRaw, {
      allowTimeout: allowArgs.allowTimeout,
      enforcePerfByTideSum: true,
    });
    expect(allowFinalized.report.verified).toBe(true);
    expect(allowFinalized.report.mismatches).toEqual([]);

    // 3. Prototype-polluted allowTimeout MUST NOT flip allowNormalTimeout on (and MUST override stray runOptions flag)
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'allowTimeout', {
      value: true,
      configurable: true,
      writable: true,
    });
    try {
      const protoArgs = Object.create({
        allowTimeout: true,
      }) as Parameters<typeof buildCliDeterminismRunOptions>[0];
      const protoDetOpts = buildCliDeterminismRunOptions(protoArgs, {
        ...baseRunOpts,
        allowNormalTimeout: true,
      } as Parameters<typeof buildCliDeterminismRunOptions>[1]);
      expect(Object.hasOwn(protoDetOpts, 'allowNormalTimeout')).toBe(true);
      expect(protoDetOpts.allowNormalTimeout).toBe(false);
    } finally {
      delete objProto['allowTimeout'];
    }
  });

  it('enforces default fail-closed, prototype-pollution immunity, and explicit own allowNormalTimeout: true end-to-end in runDeterminismVerification', async () => {
    const createTimeoutHarness = (): ManagedMockCdpHarness =>
      createManagedMockCdpHarness({
        initialHeapUsedMb: 20,
        onCollectGarbage: () => 20,
        setupGame: ({ box, setCurrentFrame }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'combat',
              hp: 100,
              maxHp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(4),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: step,
                tide: 1,
                phase: 'combat',
                hp: 100,
                maxHp: 100,
                turret: makeTurret(1, false),
                horde: makeHorde(4),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

    const runMockedDeterminism = async (
      opts: Parameters<typeof import('../../tools/playtest/runner.ts').runDeterminismVerification>[0],
    ) => {
      vi.resetModules();
      const mocks: readonly ManagedMockCdpHarness[] = [
        createTimeoutHarness(),
        createTimeoutHarness(),
      ];
      let nextIdx = 0;
      function PairedMockCdpClient() {
        const harness = mocks[nextIdx];
        nextIdx += 1;
        if (harness === undefined) {
          throw new Error(`Unexpected CdpClient instantiation #${nextIdx}`);
        }
        return new harness.CdpClientClass();
      }
      mockRunnerDependencies(
        PairedMockCdpClient as unknown as ManagedMockCdpHarness['CdpClientClass'],
      );
      try {
        const { runDeterminismVerification } = await import('../../tools/playtest/runner.ts');
        return await runDeterminismVerification(opts);
      } finally {
        for (const m of mocks) {
          m.closeActiveClient();
          await m.waitForSimExit();
        }
        vi.doUnmock('../../tools/playtest/process-manager.ts');
        vi.doUnmock('../../tools/playtest/cdp.ts');
        vi.doUnmock('node:child_process');
        vi.resetModules();
      }
    };

    const baseOpts = {
      turret: 'ashrain' as const,
      seed: 20261129,
      mode: 'normal' as const,
      policy: 'dumb' as const,
      warmupFrames: 0,
      maxFrames: 6,
      ticksPerFrame: 1,
    };

    // 1. Default runDeterminismVerification rejects matched normal-mode timeouts
    const strictReport = await runMockedDeterminism(baseOpts);
    expect(strictReport.run1.gameplay.outcome).toBe('timeout');
    expect(strictReport.run2.gameplay.outcome).toBe('timeout');
    expect(strictReport.verified).toBe(false);
    expect(strictReport.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
    expect(strictReport.mismatches.some((m) => m.field === 'run2.provenance')).toBe(true);

    // 2. Prototype-polluted allowNormalTimeout MUST still fail closed
    const protoOpts = Object.assign(
      Object.create({ allowNormalTimeout: true }) as Record<string, unknown>,
      baseOpts,
    ) as Parameters<typeof import('../../tools/playtest/runner.ts').runDeterminismVerification>[0];
    const protoReport = await runMockedDeterminism(protoOpts);
    expect(protoReport.verified).toBe(false);
    expect(protoReport.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
    expect(protoReport.mismatches.some((m) => m.field === 'run2.provenance')).toBe(true);

    // 3. Explicit own allowNormalTimeout: true passes matched normal-mode timeouts cleanly
    const allowedReport = await runMockedDeterminism({
      ...baseOpts,
      allowNormalTimeout: true,
    });
    expect(allowedReport.run1.gameplay.outcome).toBe('timeout');
    expect(allowedReport.run2.gameplay.outcome).toBe('timeout');
    expect(allowedReport.verified).toBe(true);
    expect(allowedReport.mismatches).toEqual([]);
  });
});

describe('[R101-5] Fail-closed difficultyGate formatting, partial threshold override preservation, and summary-vs-warning variance parity', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const makeSummaryFixture = (difficultyGate: unknown): PlaytestRunReport => ({
    schemaVersion: 1,
    timestampIso: '2026-12-20T00:00:00.000Z',
    url: 'http://127.0.0.1:4173/?seed=20261129',
    mode: 'normal',
    policy: 'dumb',
    noHitstop: false,
    ticksPerFrame: 1,
    environment: {
      gitCommit: '01234567',
      gitDirty: false,
      gameTreeHash: 'abcdef123456',
      gameDirty: false,
      qaHarnessTreeHash: '123456abcdef',
      qaHarnessDirty: false,
      phaserMode: 'slim',
      unlockAllCards: false,
      startTide: null,
      screenshotsEnabled: false,
      pace: 'fast',
      policy: 'dumb',
      policyVersion: 'dumb-v1',
      chromeFlags: ['--headless=new'],
      chromeVersion: 'HeadlessChrome/158.0.0.0',
      rendererType: 'webgl2',
      webglVendor: 'Google Inc.',
      webglRenderer: 'ANGLE',
      crossOriginIsolated: true,
      timerResolutionMs: 0.005,
      reducedMotion: false,
      nodeVersion: 'v22.0.0',
      platform: 'win32',
      viewport: {
        width: 540,
        height: 960,
        dpr: 1,
        mobile: false,
        backingWidth: 540,
        backingHeight: 960,
        textResolution: 1,
      },
    },
    gameplay: {
      outcome: 'defeat',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'dumb',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261129,
      requestedSeed: 20261129,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 0,
      maxHp: 100,
      finalTide: 1,
      finalTick: 10,
      renderedFrames: 10,
      warmupFrames: 0,
      measuredFrames: 10,
      combatFrames: 10,
      kills: 5,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, 10, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: 10,
          hpStart: 100,
          hpEnd: 0,
          hpLost: 100,
          killsInTide: 5,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: 10,
          redlineFrames: 0,
          overheatedFrames: 0,
          throttleTierFrames: [0, 10, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 5 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: null,
    },
    difficultyGate: difficultyGate as PlaytestRunReport['difficultyGate'],
    performance: {
      wallDurationMs: 40,
      combatWallDurationMs: 40,
      screenshotPauseMs: 0,
      warmupFrames: 0,
      measuredFrames: 10,
      hitstopFrozenFrames: 0,
      hitstopFrozenFrameRatio: 0,
      effectiveFps: 250,
      combatEffectiveFps: 250,
      rafDtMs: { count: 9, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
      frameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
      combatRafDtMs: { count: 9, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
      combatFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
      simActiveCombatFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
      perfByTide: {
        '1': {
          combatFrames: 10,
          simActiveCombatFrames: 10,
          peakConcurrent: 4,
          frameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
          simActiveFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
        },
      },
      longTaskCount: 0,
      maxLongTaskMs: 0,
      bootLongTaskCount: 0,
      bootMaxLongTaskMs: 0,
      combatLongTaskCount: 0,
      combatMaxLongTaskMs: 0,
      combatLongTasks: [],
      heapSamplesMb: [20],
      heapTimeline: [{ frame: 10, usedMb: 20 }],
      heapPeakMb: 20,
      cdpJsHeapUsedMb: 20,
      cdpJsHeapTotalMb: 32,
      cdpPostGcStartMb: 18,
      cdpPostGcStartFrame: 0,
      cdpPostGcEndMb: 20,
      cdpPostGcEndFrame: 10,
      cdpRetainedDeltaMb: 2,
      cdpHeapTimeline: [
        { frame: 0, tide: 1, usedMb: 18 },
        { frame: 10, tide: 1, usedMb: 20 },
      ],
      heapSummarySource: 'cdp_timeline',
      heapSummary: { startMb: 18, peakMb: 20, endMb: 20, slopeMbPer1kFrames: 200 },
      cdpHeapSummary: { startMb: 18, peakMb: 20, endMb: 20, slopeMbPer1kFrames: 200 },
    },
    screenshots: [],
    consoleErrors: [],
  });

  const makeMetric = (
    spreadRatio: number,
    highVarianceWarning: unknown,
    overrides?: { readonly count?: number; readonly min?: number; readonly median?: number; readonly max?: number },
  ) => {
    const min = overrides?.min ?? 1.5;
    const median = overrides?.median ?? 1.5;
    const max = overrides?.max ?? Number((min + median * (Number.isFinite(spreadRatio) ? spreadRatio : 0)).toFixed(4));
    return {
      count: overrides?.count ?? 3,
      min,
      median,
      max,
      spreadRatio,
      highVarianceWarning,
    };
  };

  it('[Hole 1A] fails closed on non-boolean passed when evaluated=false and invalid hpLostThroughTide10 when evaluated=true', () => {
    // 1. evaluated=false with non-boolean or inherited passed MUST render <invalid>, NEVER N/A
    for (const badPassed of ['corrupt', undefined, null, 0, 1, {}] as unknown[]) {
      const out = formatRunSummary(
        'BadPassedNotEval',
        makeSummaryFixture({
          evaluated: false,
          passed: badPassed,
          alarms: [],
          hpLostThroughTide9: null,
          hpLostThroughTide10: null,
          hpByTide: {},
        }),
      );
      expect(out, `passed=${String(badPassed)} must not print N/A`).not.toContain('difficultyGate: N/A');
      expect(out, `passed=${String(badPassed)} must print <invalid>`).toContain('difficultyGate: <invalid>');
    }

    const inheritedPassedGate = Object.assign(
      Object.create({ passed: true }) as Record<string, unknown>,
      {
        evaluated: false,
        alarms: [],
        hpLostThroughTide9: 0,
        hpLostThroughTide10: 0,
        hpByTide: {},
      },
    );
    const inheritedPassedOut = formatRunSummary('ProtoPassed', makeSummaryFixture(inheritedPassedGate));
    expect(inheritedPassedOut).not.toContain('difficultyGate: N/A');
    expect(inheritedPassedOut).toContain('difficultyGate: <invalid>');

    // 2. evaluated=true, passed=true, alarms=[] with missing/null/non-finite/negative/inherited hpLostThroughTide10 MUST NOT print PASS
    const badHpLostCases: readonly [string, Record<string, unknown>][] = [
      ['missing', { evaluated: true, passed: true, alarms: [], hpByTide: {} }],
      ['null', { evaluated: true, passed: true, alarms: [], hpLostThroughTide10: null, hpByTide: {} }],
      ['undefined', { evaluated: true, passed: true, alarms: [], hpLostThroughTide10: undefined, hpByTide: {} }],
      ['NaN', { evaluated: true, passed: true, alarms: [], hpLostThroughTide10: Number.NaN, hpByTide: {} }],
      ['Infinity', { evaluated: true, passed: true, alarms: [], hpLostThroughTide10: Number.POSITIVE_INFINITY, hpByTide: {} }],
      ['negative', { evaluated: true, passed: true, alarms: [], hpLostThroughTide10: -1, hpByTide: {} }],
      ['string', { evaluated: true, passed: true, alarms: [], hpLostThroughTide10: '10', hpByTide: {} }],
      [
        'inherited',
        Object.assign(Object.create({ hpLostThroughTide10: 10 }) as Record<string, unknown>, {
          evaluated: true,
          passed: true,
          alarms: [],
          hpByTide: {},
        }),
      ],
    ];
    for (const [label, gate] of badHpLostCases) {
      const out = formatRunSummary(`EvalBadHp-${label}`, makeSummaryFixture(gate));
      expect(out, `case=${label} must not print PASS`).not.toContain('difficultyGate: PASS');
      expect(out, `case=${label} must print <invalid>`).toContain('difficultyGate: <invalid>');
    }

    // 3. evaluated=false, passed=true with invalid hpLostThroughTide10 (-5, NaN, missing) MUST NOT print N/A
    for (const badNotEvalHp of [-5, Number.NaN, Number.POSITIVE_INFINITY, 'bad'] as unknown[]) {
      const out = formatRunSummary(
        'NotEvalBadHp',
        makeSummaryFixture({
          evaluated: false,
          passed: true,
          alarms: [],
          hpLostThroughTide10: badNotEvalHp,
          hpByTide: {},
        }),
      );
      expect(out).not.toContain('difficultyGate: N/A');
      expect(out).toContain('difficultyGate: <invalid>');
    }

    // 4. Positive controls: valid evaluated=true PASS and valid evaluated=false N/A (0 or null)
    const validPass = formatRunSummary(
      'ValidPassZero',
      makeSummaryFixture({
        evaluated: true,
        passed: true,
        alarms: [],
        hpLostThroughTide9: 0,
        hpLostThroughTide10: 0,
        hpByTide: { '1': 100 },
      }),
    );
    expect(validPass).toContain('difficultyGate: PASS (T1-T10 hpLost=0)');

    const validNotEvalZero = formatRunSummary(
      'ValidNotEvalZero',
      makeSummaryFixture({
        evaluated: false,
        passed: true,
        alarms: [],
        hpLostThroughTide9: 0,
        hpLostThroughTide10: 0,
        hpByTide: {},
      }),
    );
    expect(validNotEvalZero).toContain('difficultyGate: N/A (T1-T10 hpLost=0)');

    const validNotEvalNull = formatRunSummary(
      'ValidNotEvalNull',
      makeSummaryFixture({
        evaluated: false,
        passed: true,
        alarms: [],
        hpLostThroughTide9: null,
        hpLostThroughTide10: null,
        hpByTide: {},
      }),
    );
    expect(validNotEvalNull).toContain('difficultyGate: N/A (T1-T10 hpLost=n/a)');
  });

  it('[Hole 1B] fails closed on malformed alarm entries and flags contradictory evaluated/passed state when alarms.length > 0', () => {
    // 1. Malformed alarm entries (including sparse hole) MUST render '  <invalid>' (never '  undefined', '  123', blank, or inherited message)
    const malformedAlarms: unknown[] = [
      {},
      { message: '' },
      { message: '   ' },
      { message: 123 },
      Object.create({ message: 'inherited-alarm-msg' }),
      null,
    ];
    malformedAlarms.length = 7; // index 6 is a sparse hole
    const malformedSummary = formatRunSummary(
      'MalformedAlarms',
      makeSummaryFixture({
        evaluated: true,
        passed: false,
        alarms: malformedAlarms,
        hpLostThroughTide9: 0,
        hpLostThroughTide10: 0,
        hpByTide: { '1': 100 },
      }),
    );
    const alarmLines = malformedSummary
      .split('\n')
      .filter((line) => line.startsWith('  ') && !/^  (?:gameplay|hpByTide|peaksByTide|coverage|perf|screenshots)/.test(line));
    expect(alarmLines).toEqual([
      '  <invalid>',
      '  <invalid>',
      '  <invalid>',
      '  <invalid>',
      '  <invalid>',
      '  <invalid>',
      '  <invalid>',
    ]);
    expect(malformedSummary).not.toContain('  undefined');
    expect(malformedSummary).not.toContain('  123');
    expect(malformedSummary).not.toContain('inherited-alarm-msg');

    // 2. Contradictory evaluated/passed with alarms.length > 0 MUST prepend fail-closed difficultyGate: <invalid> line AND keep printing alarms
    const contradictoryCases: readonly [string, Record<string, unknown>, string][] = [
      [
        'eval-false-pass-true',
        {
          evaluated: false,
          passed: true,
          alarms: [{ message: '[DIFFICULTY ALARM] contradiction A' }],
        },
        '  [DIFFICULTY ALARM] contradiction A',
      ],
      [
        'eval-true-pass-true',
        {
          evaluated: true,
          passed: true,
          alarms: [{ message: '[DIFFICULTY ALARM] contradiction B' }],
        },
        '  [DIFFICULTY ALARM] contradiction B',
      ],
      [
        'eval-true-pass-corrupt-bad-msg',
        {
          evaluated: true,
          passed: 'corrupt',
          alarms: [{ message: '   ' }],
        },
        '  <invalid>',
      ],
      [
        'inherited-eval-pass',
        Object.assign(Object.create({ evaluated: true, passed: false }) as Record<string, unknown>, {
          alarms: [{ message: '[DIFFICULTY ALARM] contradiction C' }],
        }),
        '  [DIFFICULTY ALARM] contradiction C',
      ],
    ];
    for (const [label, gate, expectedAlarmLine] of contradictoryCases) {
      const out = formatRunSummary(`Contra-${label}`, makeSummaryFixture(gate));
      const lines = out.split('\n');
      const invalidIdx = lines.findIndex(
        (l) => l.includes('difficultyGate: <invalid>') && l.includes('inconsistent: alarms=1'),
      );
      const alarmIdx = lines.indexOf(expectedAlarmLine);
      expect(invalidIdx, `${label} must prepend invalid inconsistency line`).toBeGreaterThan(-1);
      expect(alarmIdx, `${label} must still render alarm line`).toBeGreaterThan(invalidIdx);
    }

    // 3. Positive control: honest evaluated=true, passed=false with valid alarm prints alarm cleanly without <invalid>
    const validAlarmOut = formatRunSummary(
      'ValidAlarm',
      makeSummaryFixture({
        evaluated: true,
        passed: false,
        alarms: [{ message: '[DIFFICULTY ALARM] honest alarm' }],
        hpLostThroughTide9: 0,
        hpLostThroughTide10: 0,
        hpByTide: { '1': 100 },
      }),
    );
    expect(validAlarmOut).toContain('  [DIFFICULTY ALARM] honest alarm');
    expect(validAlarmOut).not.toContain('difficultyGate: <invalid>');
  });

  it('[Sub-Bug 2] preserves un-overridden result.thresholds fields on empty {} or partial overrides in both warning and summary formatters', () => {
    const customFlaggedRes = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.05, p95: 0.1, p99: 0.15 },
      spread: makeMetric(0.08, true),
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
      tailSpread: {
        p95: makeMetric(0.12, true),
        p99: makeMetric(0.18, true),
      },
    } as unknown as SpreadInput;

    // 1. Empty options {} MUST NOT discard result.thresholds
    const emptyOptsWarn = formatComparableHighVarianceWarning(customFlaggedRes, undefined, {});
    expect(emptyOptsWarn).not.toBeNull();
    expect(emptyOptsWarn!).toContain('p50=8.0% (> 5%)');
    expect(emptyOptsWarn!).toContain('p95=12.0% (> 10%)');
    expect(emptyOptsWarn!).toContain('p99=18.0% (> 15%)');
    expect(emptyOptsWarn!).not.toContain('flagged metric(s)');

    // 2. Partial monotonic p95 override MUST preserve result.thresholds.p50 (5%) and result.thresholds.p99 (15%)
    const partialP95Warn = formatComparableHighVarianceWarning(customFlaggedRes, undefined, {
      tailP95WarnThresholdRatio: 0.14,
    });
    expect(partialP95Warn).not.toBeNull();
    expect(partialP95Warn!).toContain('p50=8.0% (> 5%)');
    expect(partialP95Warn!).toContain('p99=18.0% (> 15%)');
    expect(partialP95Warn!).toContain('flagged metric(s): p95(spreadRatio=12.0%)');

    // 3. Partial monotonic p50 override MUST preserve result.thresholds.p95 (10%) and result.thresholds.p99 (15%)
    const partialP50Warn = formatComparableHighVarianceWarning(customFlaggedRes, 0.1);
    expect(partialP50Warn).not.toBeNull();
    expect(partialP50Warn!).toContain('p95=12.0% (> 10%)');
    expect(partialP50Warn!).toContain('p99=18.0% (> 15%)');
    expect(partialP50Warn!).toContain('flagged metric(s): p50(spreadRatio=8.0%)');

    // 4. Partial p99 override MUST preserve result.thresholds.p50 (5%) and result.thresholds.p95 (10%)
    const partialP99Warn = formatComparableHighVarianceWarning(customFlaggedRes, undefined, {
      tailP99WarnThresholdRatio: 0.5,
    });
    expect(partialP99Warn).not.toBeNull();
    expect(partialP99Warn!).toContain('p50=8.0% (> 5%)');
    expect(partialP99Warn!).toContain('p95=12.0% (> 10%)');
    expect(partialP99Warn!).toContain('flagged metric(s): p99(spreadRatio=18.0%)');

    // 5. Prototype-polluted options (including global Object.prototype) MUST NOT override result.thresholds
    const protoOpts = Object.create({
      tailP95WarnThresholdRatio: 0.9,
      tailP99WarnThresholdRatio: 0.9,
    }) as Parameters<typeof formatComparableHighVarianceWarning>[2];
    const protoOptsWarn = formatComparableHighVarianceWarning(customFlaggedRes, undefined, protoOpts);
    expect(protoOptsWarn).not.toBeNull();
    expect(protoOptsWarn!).toContain('p50=8.0% (> 5%)');
    expect(protoOptsWarn!).toContain('p95=12.0% (> 10%)');
    expect(protoOptsWarn!).toContain('p99=18.0% (> 15%)');

    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'tailP95WarnThresholdRatio', {
      value: 0.9,
      configurable: true,
      writable: true,
    });
    try {
      const globalProtoWarn = formatComparableHighVarianceWarning(customFlaggedRes, undefined, {});
      expect(globalProtoWarn).not.toBeNull();
      expect(globalProtoWarn!).toContain('p50=8.0% (> 5%)');
      expect(globalProtoWarn!).toContain('p95=12.0% (> 10%)');
      expect(globalProtoWarn!).toContain('p99=18.0% (> 15%)');
    } finally {
      delete objProto['tailP95WarnThresholdRatio'];
    }

    // 6. formatComparableMultiRunSpreadSummary shares identical threshold merge logic on tampered false flags
    const tamperedCustomRes = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.05, p95: 0.1, p99: 0.15 },
      spread: makeMetric(0.08, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.12, false),
        p99: makeMetric(0.05, false),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(tamperedCustomRes)).toContain(
      'highVarianceWarning=true tailHighVarianceWarning=true',
    );
    expect(formatComparableMultiRunSpreadSummary(tamperedCustomRes, undefined, {})).toContain(
      'highVarianceWarning=true tailHighVarianceWarning=true',
    );
    expect(
      formatComparableMultiRunSpreadSummary(tamperedCustomRes, undefined, {
        tailP95WarnThresholdRatio: 0.15,
      }),
    ).toContain('highVarianceWarning=true tailHighVarianceWarning=false');
  });

  it('[Sub-Bug 3] never returns null on non-boolean highVarianceWarning flags or tampered false flags with exceeded spreadRatio / Infinity / min <= 0', () => {
    // 1. Non-boolean own p50HighVarianceWarning / tailHighVarianceWarning / metric highVarianceWarning MUST emit <invalid> warning (never null)
    const badFlagCases: readonly [string, unknown][] = [
      ['string-true', 'true'],
      ['string-false', 'false'],
      ['null', null],
      ['own-undefined', undefined],
      ['number-1', 1],
      ['null-proto-obj', Object.create(null)],
    ];
    for (const [label, badFlag] of badFlagCases) {
      const badTopP50 = {
        comparable: true,
        issues: [],
        spread: makeMetric(0.02, false),
        p50HighVarianceWarning: badFlag,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const w1 = formatComparableHighVarianceWarning(badTopP50);
      expect(w1, `bad p50HighVarianceWarning=${label} must not return null`).not.toBeNull();
      expect(w1!).toContain('HIGH VARIANCE WARNING:');
      expect(w1!).toContain('<invalid>');
      expect(formatComparableMultiRunSpreadSummary(badTopP50)).toContain('highVarianceWarning=<invalid>');

      const badTopTail = {
        comparable: true,
        issues: [],
        spread: makeMetric(0.02, false),
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: badFlag,
      } as unknown as SpreadInput;
      const w2 = formatComparableHighVarianceWarning(badTopTail);
      expect(w2, `bad tailHighVarianceWarning=${label} must not return null`).not.toBeNull();
      expect(w2!).toContain('HIGH VARIANCE WARNING:');
      expect(w2!).toContain('<invalid>');
      expect(formatComparableMultiRunSpreadSummary(badTopTail)).toContain('tailHighVarianceWarning=<invalid>');

      const badMetricFlag = {
        comparable: true,
        issues: [],
        spread: makeMetric(0.02, false),
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
        tailSpread: {
          p95: makeMetric(0.05, badFlag),
          p99: makeMetric(0.05, false),
        },
      } as unknown as SpreadInput;
      const w3 = formatComparableHighVarianceWarning(badMetricFlag);
      expect(w3, `bad p95.highVarianceWarning=${label} must not return null`).not.toBeNull();
      expect(w3!).toContain('HIGH VARIANCE WARNING:');
      expect(w3!).toContain('<invalid>');
      expect(formatComparableMultiRunSpreadSummary(badMetricFlag)).toContain('tailHighVarianceWarning=<invalid>');
    }

    // 2. Tampered highVarianceWarning: false with spreadRatio > metricThreshold MUST emit warning (both with and without result.thresholds)
    const tamperedDefaultP50 = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.25, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const tamperedDefaultWarn = formatComparableHighVarianceWarning(tamperedDefaultP50);
    expect(tamperedDefaultWarn).not.toBeNull();
    expect(tamperedDefaultWarn!).toContain('HIGH VARIANCE WARNING:');
    expect(tamperedDefaultWarn!).toContain('p50');
    expect(tamperedDefaultWarn!).toContain('25.0% > 15%');
    expect(tamperedDefaultWarn!).toContain('highVarianceWarning=false');

    const tamperedCustomTail = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.05, p95: 0.1, p99: 0.15 },
      spread: makeMetric(0.02, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      simActiveTailSpread: {
        p95: makeMetric(0.04, false),
        p99: makeMetric(0.2, false),
      },
    } as unknown as SpreadInput;
    const tamperedTailWarn = formatComparableHighVarianceWarning(tamperedCustomTail);
    expect(tamperedTailWarn).not.toBeNull();
    expect(tamperedTailWarn!).toContain('simActive.p99');
    expect(tamperedTailWarn!).toContain('20.0% > 15%');
    expect(tamperedTailWarn!).toContain('highVarianceWarning=false');
    expect(formatComparableMultiRunSpreadSummary(tamperedCustomTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=true',
    );

    // 3. Tampered highVarianceWarning: false with Infinity spreadRatio or min <= 0 MUST emit warning (never null)
    const tamperedInf = {
      comparable: true,
      issues: [],
      spread: makeMetric(Number.POSITIVE_INFINITY, false, { min: 0, median: 0, max: 1.5 }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const infWarn = formatComparableHighVarianceWarning(tamperedInf);
    expect(infWarn).not.toBeNull();
    expect(infWarn!).toContain('HIGH VARIANCE WARNING:');
    expect(infWarn!).toContain('Infinity > 15%');
    expect(formatComparableMultiRunSpreadSummary(tamperedInf)).toContain('highVarianceWarning=true');

    const tamperedZeroMin = {
      comparable: true,
      issues: [],
      spread: makeMetric(0, false, { min: 0, median: 0, max: 0 }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const zeroMinWarn = formatComparableHighVarianceWarning(tamperedZeroMin);
    expect(zeroMinWarn).not.toBeNull();
    expect(zeroMinWarn!).toContain('HIGH VARIANCE WARNING:');
    expect(zeroMinWarn!).toContain('min=0ms <= 0ms');
    expect(formatComparableMultiRunSpreadSummary(tamperedZeroMin)).toContain('highVarianceWarning=true');

    // 4. Clean comparable=false with count=0 (incomparable early return) still returns null, while comparable=false with count>=2 & exceeded/invalid fails closed
    const incomparableClean = {
      comparable: false,
      issues: ['viewport mismatch'],
      spread: makeMetric(0, false, { count: 0, min: 0, median: 0, max: 0 }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(incomparableClean)).toBeNull();

    const incomparableBadFlag = {
      comparable: false,
      issues: ['viewport mismatch'],
      spread: makeMetric(0.02, 'corrupt'),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const incomparableBadWarn = formatComparableHighVarianceWarning(incomparableBadFlag);
    expect(incomparableBadWarn).not.toBeNull();
    expect(incomparableBadWarn!).toContain('<invalid>');
  });
});

describe('[R101-5 R2 / R102-7] Monotonic thresholds, fail-closed corrupted thresholds, -Infinity min, partial-tail guard, and threshold provenance visibility', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const makeMetric = (
    spreadRatio: number,
    highVarianceWarning: unknown,
    overrides?: { readonly count?: number; readonly min?: number; readonly median?: number; readonly max?: number },
  ) => {
    const min = overrides?.min ?? 1.5;
    const median = overrides?.median ?? 1.5;
    const max =
      overrides?.max ??
      Number((min + median * (Number.isFinite(spreadRatio) ? spreadRatio : 0)).toFixed(4));
    return {
      count: overrides?.count ?? 3,
      min,
      median,
      max,
      spreadRatio,
      highVarianceWarning,
    };
  };

  it('[Item 1 / P1] rejects inverted result.thresholds (p95 < p50 || p99 < p95) and prevents inverted or invalid partial overrides from bypassing monotonic thresholds', () => {
    // 1. Inverted result.thresholds ({0.5, 0.2, 0.1}) with spreadRatio=0.30 tampered false MUST fall back to defaults (15%/25%/35%)
    const invertedAll = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.5, p95: 0.2, p99: 0.1 },
      spread: makeMetric(0.3, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const invertedAllWarn = formatComparableHighVarianceWarning(invertedAll);
    expect(invertedAllWarn).not.toBeNull();
    expect(invertedAllWarn!).toContain('30.0% > 15%');
    const invertedAllSummary = formatComparableMultiRunSpreadSummary(invertedAll);
    expect(invertedAllSummary).toContain('highVarianceWarning=true');
    expect(invertedAllSummary).toContain('thresholds=<invalid:fallback-defaults>');

    // 2. Inverted result.thresholds with ONLY p99 < p95 ({0.15, 0.5, 0.25}) MUST also be rejected
    const invertedTail = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.5, p99: 0.25 },
      spread: makeMetric(0.05, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.35, false),
        p99: makeMetric(0.1, false),
      },
    } as unknown as SpreadInput;
    const invertedTailWarn = formatComparableHighVarianceWarning(invertedTail);
    expect(invertedTailWarn).not.toBeNull();
    expect(invertedTailWarn!).toContain('p95(spreadRatio=35.0% > 25%');
    const invertedTailSummary = formatComparableMultiRunSpreadSummary(invertedTail);
    expect(invertedTailSummary).toContain('tailHighVarianceWarning=true');
    expect(invertedTailSummary).toContain('thresholds=<invalid:fallback-defaults>');

    // 3. Partial caller override producing inverted tuple against stored {0.15, 0.25, 0.35}:
    //    (a) explicit { tailP95WarnThresholdRatio: 0.10 } (p95 < stored p50) MUST NOT produce inverted thresholds
    //        and [R105-5] MUST surface override=<invalid> in warning instead of silently returning null
    const defaultStored = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeMetric(0.05, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.12, false),
        p99: makeMetric(0.12, false),
      },
    } as unknown as SpreadInput;
    const invertedP95OverrideWarn = formatComparableHighVarianceWarning(defaultStored, undefined, {
      tailP95WarnThresholdRatio: 0.1,
    });
    expect(invertedP95OverrideWarn).not.toBeNull();
    expect(invertedP95OverrideWarn!).toContain('invalid flag(s): override=<invalid>');
    expect(invertedP95OverrideWarn!).not.toContain('p95(');
    expect(
      formatComparableMultiRunSpreadSummary(defaultStored, undefined, {
        tailP95WarnThresholdRatio: 0.1,
      }),
    ).toContain('thresholds=<invalid:fallback-defaults>');

    //    (b) explicitly inverted warnThresholdRatio=0.50 with tailP95WarnThresholdRatio=0.25 vs stored {0.15, 0.25, 0.35} MUST NOT bypass p50=30%
    const tamperedDefaultStored = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeMetric(0.3, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const invertedPartialP50Warn = formatComparableHighVarianceWarning(tamperedDefaultStored, 0.5, {
      tailP95WarnThresholdRatio: 0.25,
    });
    expect(invertedPartialP50Warn).not.toBeNull();
    expect(invertedPartialP50Warn!).toContain('30.0% > 15%');
    expect(invertedPartialP50Warn!).toContain('override=<invalid>');
    const invertedPartialP50Summary = formatComparableMultiRunSpreadSummary(
      tamperedDefaultStored,
      0.5,
      { tailP95WarnThresholdRatio: 0.25 },
    );
    expect(invertedPartialP50Summary).toContain('highVarianceWarning=true');
    expect(invertedPartialP50Summary).toContain('thresholds=<invalid:fallback-defaults>');

    // 4. Inverted caller override WITHOUT stored result.thresholds MUST fail closed to monotonic defaults (15%/25%/35%)
    const noStoredHighP50 = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.3, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.35, false),
        p99: makeMetric(0.1, false),
      },
    } as unknown as SpreadInput;
    const invertedCallerP50Warn = formatComparableHighVarianceWarning(noStoredHighP50, 0.5, {
      tailP95WarnThresholdRatio: 0.1,
    });
    expect(invertedCallerP50Warn).not.toBeNull();
    expect(invertedCallerP50Warn!).toContain('30.0% > 15%');
    expect(
      formatComparableMultiRunSpreadSummary(noStoredHighP50, 0.5, {
        tailP95WarnThresholdRatio: 0.1,
      }),
    ).toContain('highVarianceWarning=true tailHighVarianceWarning=true');

    const invertedCallerTailWarn = formatComparableHighVarianceWarning(noStoredHighP50, 0.15, {
      tailP95WarnThresholdRatio: 0.45,
      tailP99WarnThresholdRatio: 0.4,
    });
    expect(invertedCallerTailWarn).not.toBeNull();
    expect(invertedCallerTailWarn!).toContain('p95(spreadRatio=35.0% > 25%');

    // 5. Invalid caller override against relaxed stored {0.5, 0.8, 1.0} fails closed to defaults, while against tight {0.05, 0.1, 0.15} preserves tight thresholds
    const relaxedStoredTampered = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.5, p95: 0.8, p99: 1.0 },
      spread: makeMetric(0.3, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const relaxedBadOverrideWarn = formatComparableHighVarianceWarning(
      relaxedStoredTampered,
      Number.NaN,
    );
    expect(relaxedBadOverrideWarn).not.toBeNull();
    expect(relaxedBadOverrideWarn!).toContain('30.0% > 15%');
    const relaxedBadOverrideSummary = formatComparableMultiRunSpreadSummary(
      relaxedStoredTampered,
      Number.NaN,
    );
    expect(relaxedBadOverrideSummary).toContain('highVarianceWarning=true');
    expect(relaxedBadOverrideSummary).toContain('thresholds=<invalid:fallback-defaults>');

    const tightStoredTampered = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.05, p95: 0.1, p99: 0.15 },
      spread: makeMetric(0.08, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const tightBadOverrideWarn = formatComparableHighVarianceWarning(
      tightStoredTampered,
      Number.NaN,
    );
    expect(tightBadOverrideWarn).not.toBeNull();
    expect(tightBadOverrideWarn!).toContain('8.0% > 5%');
    const tightBadOverrideSummary = formatComparableMultiRunSpreadSummary(
      tightStoredTampered,
      Number.NaN,
    );
    expect(tightBadOverrideSummary).toContain('highVarianceWarning=true');
    expect(tightBadOverrideSummary).toContain('thresholds=p50:5%/p95:10%/p99:15% (override=<invalid>)');
  });

  it('[Item 2 / P1] closes corrupted-own-thresholds and empty/invalid-override fail-open downgrade in formatComparableMultiRunSpreadSummary while keeping omitted-threshold legacy parity', () => {
    const corruptedThresholdCases: readonly [string, unknown][] = [
      ['null', null],
      ['own-undefined', undefined],
      ['empty-obj', {}],
      ['NaN-p50', { p50: Number.NaN, p95: 0.25, p99: 0.35 }],
      ['negative-p50', { p50: -1, p95: 0.25, p99: 0.35 }],
      ['inverted', { p50: 0.5, p95: 0.2, p99: 0.1 }],
    ];
    for (const [label, badThresholds] of corruptedThresholdCases) {
      const res = {
        comparable: true,
        issues: [],
        thresholds: badThresholds,
        spread: makeMetric(0.5, false),
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const summary = formatComparableMultiRunSpreadSummary(res);
      expect(summary, `corrupted own thresholds=${label} must force highVarianceWarning=true`).toContain(
        'highVarianceWarning=true',
      );
      expect(summary, `corrupted own thresholds=${label} must disclose invalid fallback`).toContain(
        'thresholds=<invalid:fallback-defaults>',
      );
      const warn = formatComparableHighVarianceWarning(res);
      expect(warn, `corrupted own thresholds=${label} warning must enforce 15% default`).not.toBeNull();
      expect(warn!).toContain('50.0% > 15%');
    }

    // Omitted own thresholds + empty {} or invalid caller override MUST NOT fail open to highVarianceWarning=false
    const noOwnThresholdsHighSpread = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.5, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;

    const emptyOptsSummary = formatComparableMultiRunSpreadSummary(
      noOwnThresholdsHighSpread,
      undefined,
      {},
    );
    expect(emptyOptsSummary).toContain('highVarianceWarning=true');
    expect(emptyOptsSummary).not.toContain('thresholds=');

    for (const badWarn of [Number.NaN, -1, 0, Number.POSITIVE_INFINITY]) {
      const badArgSummary = formatComparableMultiRunSpreadSummary(
        noOwnThresholdsHighSpread,
        badWarn,
      );
      expect(badArgSummary, `bad warnThresholdRatio=${String(badWarn)} must fail closed`).toContain(
        'highVarianceWarning=true',
      );
      expect(badArgSummary).toContain('thresholds=<invalid:fallback-defaults>');
    }
    const badOptsSummary = formatComparableMultiRunSpreadSummary(
      noOwnThresholdsHighSpread,
      undefined,
      { tailP95WarnThresholdRatio: -0.1 },
    );
    expect(badOptsSummary).toContain('highVarianceWarning=true');
    expect(badOptsSummary).toContain('thresholds=<invalid:fallback-defaults>');

    // Legacy omitted-thresholds AND omitted-args control (preserves r40 L28835/28871/28904/29087 parity)
    const legacyOmittedSummary = formatComparableMultiRunSpreadSummary(noOwnThresholdsHighSpread);
    expect(legacyOmittedSummary).toContain('highVarianceWarning=false');
    expect(legacyOmittedSummary).not.toContain('thresholds=');
  });

  it('[Item 3 / P2] catches min === Number.NEGATIVE_INFINITY in inspectMetricSpread across warning and summary formatters', () => {
    const negInfMinP50 = {
      comparable: true,
      issues: [],
      spread: makeMetric(0, false, { min: Number.NEGATIVE_INFINITY, median: 1.5, max: 1.5 }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const negInfP50Warn = formatComparableHighVarianceWarning(negInfMinP50);
    expect(negInfP50Warn).not.toBeNull();
    expect(negInfP50Warn!).toContain('min=-Infinityms <= 0ms');
    const negInfP50Summary = formatComparableMultiRunSpreadSummary(negInfMinP50);
    expect(negInfP50Summary).toContain('highVarianceWarning=true');
    expect(negInfP50Summary).not.toContain('highVarianceWarning=false');

    const negInfMinTail = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.02, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0, false, { min: Number.NEGATIVE_INFINITY, median: 2.0, max: 2.0 }),
        p99: makeMetric(0.02, false),
      },
    } as unknown as SpreadInput;
    const negInfTailWarn = formatComparableHighVarianceWarning(negInfMinTail);
    expect(negInfTailWarn).not.toBeNull();
    expect(negInfTailWarn!).toContain('p95(min=-Infinityms <= 0ms');
    expect(formatComparableMultiRunSpreadSummary(negInfMinTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=true',
    );
  });

  it('[Item 4 / P2] refuses tailHighVarianceWarning=false when top-level is omitted and only a subset of mandatory tail sub-metrics is present', () => {
    // 1. Only tailSpread.p95=false (p99 missing) -> tailHighVarianceWarning=n/a
    const p95OnlyFalse = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.1, false),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(p95OnlyFalse)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    // 2. Only tailSpread.p99=false (p95 missing) -> tailHighVarianceWarning=n/a
    const p99OnlyFalse = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p99: makeMetric(0.1, false),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(p99OnlyFalse)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    // 3. tailSpread.p95=false with prototype-inherited tailSpread.p99.highVarianceWarning=false -> n/a
    const protoP99False = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.1, false),
        p99: Object.assign(Object.create({ highVarianceWarning: false }) as Record<string, unknown>, {
          count: 3,
          min: 2,
          median: 2,
          max: 2.2,
          spreadRatio: 0.1,
        }),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(protoP99False)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    // 4. tailSpread present & clean, but simActiveTailSpread only provides p95=false (missing simActive p99) -> n/a
    const partialSimTail = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.1, false),
        p99: makeMetric(0.1, false),
      },
      simActiveTailSpread: {
        p95: makeMetric(0.1, false),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(partialSimTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    // 5. Partial tail with ANY true STILL returns true, and ANY non-boolean STILL returns <invalid>
    const partialTailTrue = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.3, true),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(partialTailTrue)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=true',
    );

    const partialTailInvalid = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.1, 'corrupt'),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(partialTailInvalid)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=<invalid>',
    );

    // 6. Positive controls: complete tailSpread (both p95 & p99 false, no simActiveTailSpread) and complete 4-metric tail return false
    const completeTail = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      p50HighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.1, false),
        p99: makeMetric(0.1, false),
      },
      simActiveTailSpread: {
        p95: makeMetric(0.1, false),
        p99: makeMetric(0.1, false),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(completeTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );

    // 7. Omitted p50HighVarianceWarning with only simActiveSpread=false (spread missing own flag) -> highVarianceWarning=n/a
    const simActiveOnlyP50False = {
      comparable: true,
      issues: [],
      spread: { count: 3, min: 1.5, median: 1.5, max: 1.56, spreadRatio: 0.04 },
      simActiveSpread: makeMetric(0.04, false),
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(simActiveOnlyP50False)).toContain(
      'highVarianceWarning=n/a tailHighVarianceWarning=false',
    );
  });

  it('[Item 5 / P2] discloses non-default and invalid-fallback thresholds in formatComparableMultiRunSpreadSummary while preserving default-threshold formatting parity', () => {
    // 1. Default thresholds (explicit 0.15/0.25/0.35 or omitted) MUST NOT append thresholds=
    const explicitDefaults = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeMetric(0.05, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(explicitDefaults)).not.toContain('thresholds=');

    // 2. Relaxed custom thresholds (50%/80%/100%) MUST NEVER be hidden in summary even when warnings are false
    const relaxedCustom = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.5, p95: 0.8, p99: 1.0 },
      spread: makeMetric(0.4, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeMetric(0.6, false),
        p99: makeMetric(0.9, false),
      },
    } as unknown as SpreadInput;
    const relaxedSummary = formatComparableMultiRunSpreadSummary(relaxedCustom);
    expect(relaxedSummary).toContain('highVarianceWarning=false tailHighVarianceWarning=false');
    expect(relaxedSummary).toContain('thresholds=p50:50%/p95:80%/p99:100%');

    // 3. Tight custom thresholds (5%/10%/15%) MUST also be disclosed
    const tightCustom = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.05, p95: 0.1, p99: 0.15 },
      spread: makeMetric(0.02, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(tightCustom)).toContain(
      'thresholds=p50:5%/p95:10%/p99:15%',
    );

    // 4. Caller-supplied non-default override (0.45 -> 45%/45%/45%) MUST be disclosed
    const omittedThresholds = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.4, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(omittedThresholds, 0.45)).toContain(
      'thresholds=p50:45%/p95:45%/p99:45%',
    );

    // 5. Invalid own thresholds MUST disclose thresholds=<invalid:fallback-defaults>
    const corruptedOwn = {
      comparable: true,
      issues: [],
      thresholds: { p50: Number.NaN, p95: 0.25, p99: 0.35 },
      spread: makeMetric(0.05, false),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(corruptedOwn)).toContain(
      'thresholds=<invalid:fallback-defaults>',
    );
  });

  it('[R101-5 R3] treats explicit null simActiveSpread / simActiveTailSpread as n/a and non-plain corrupted primitives/arrays as <invalid> (never false, tightened by R110-5) when top-level flags are omitted while preserving omitted and explicit undefined parity', () => {
    const malformedOptionalCases: readonly [string, unknown, 'n/a' | '<invalid>'][] = [
      ['null', null, 'n/a'],
      ['string', 'corrupt', '<invalid>'],
      ['number', 123, '<invalid>'],
      ['boolean', false, '<invalid>'],
      ['array', [], '<invalid>'],
    ];

    for (const [label, malformedValue, expectedLabel] of malformedOptionalCases) {
      const malformedSimActiveP50 = {
        comparable: true,
        issues: [],
        spread: makeMetric(0.04, false),
        simActiveSpread: malformedValue,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const p50Summary = formatComparableMultiRunSpreadSummary(malformedSimActiveP50);
      expect(
        p50Summary,
        `simActiveSpread=${label} with omitted p50HighVarianceWarning must emit ${expectedLabel} (not false)`,
      ).toContain(`highVarianceWarning=${expectedLabel} tailHighVarianceWarning=false`);

      const malformedSimActiveTail = {
        comparable: true,
        issues: [],
        spread: makeMetric(0.04, false),
        p50HighVarianceWarning: false,
        tailSpread: {
          p95: makeMetric(0.1, false),
          p99: makeMetric(0.1, false),
        },
        simActiveTailSpread: malformedValue,
      } as unknown as SpreadInput;
      const tailSummary = formatComparableMultiRunSpreadSummary(malformedSimActiveTail);
      expect(
        tailSummary,
        `simActiveTailSpread=${label} with omitted tailHighVarianceWarning must emit ${expectedLabel} (not false)`,
      ).toContain(`highVarianceWarning=false tailHighVarianceWarning=${expectedLabel}`);
    }

    // Positive controls: omitted optional simActiveSpread / simActiveTailSpread STILL emit false cleanly
    const omittedOptionalProps = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      tailSpread: {
        p95: makeMetric(0.1, false),
        p99: makeMetric(0.1, false),
      },
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(omittedOptionalProps)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );

    // Positive controls: explicit undefined optional simActiveSpread / simActiveTailSpread STILL emit false cleanly (r40:28761 / r62:9766 parity)
    const explicitUndefinedOptionalProps = {
      comparable: true,
      issues: [],
      spread: makeMetric(0.04, false),
      simActiveSpread: undefined,
      tailSpread: {
        p95: makeMetric(0.1, false),
        p99: makeMetric(0.1, false),
      },
      simActiveTailSpread: undefined,
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(explicitUndefinedOptionalProps)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );
  });
});

describe('[R102-6] Determinism verification rejects zero-combat vacuous timeouts and silent run-option drift across runner & CLI', () => {
  const zeroStats = { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };

  const makeR102Report = (overrides?: {
    readonly turret?: 'ashrain' | 'cinderlob';
    readonly seed?: number;
    readonly mode?: 'normal' | 'stress';
    readonly outcome?: 'victory' | 'defeat' | 'timeout' | 'stress_complete';
    readonly policy?: 'tactical' | 'dumb';
    readonly policyVersion?: string;
    readonly startTide?: number | null;
    readonly ticksPerFrame?: number;
    readonly noHitstop?: boolean;
    readonly unlockAllCards?: boolean;
    readonly pace?: 'fast' | 'uncapped' | 'vsync';
    readonly mobile?: boolean;
    readonly omitViewportMobile?: boolean;
    readonly viewportWidth?: number;
    readonly viewportHeight?: number;
    readonly dpr?: number;
    readonly warmupFrames?: number;
    readonly measuredFrames?: number;
    readonly combatFrames?: number;
    readonly finalTick?: number;
    readonly cfwCount?: number;
    readonly screenshotsEnabled?: boolean;
  }): PlaytestRunReport => {
    const turret = overrides?.turret ?? 'ashrain';
    const seed = overrides?.seed ?? 20261129;
    const mode = overrides?.mode ?? 'normal';
    const outcome =
      overrides?.outcome ?? (mode === 'stress' ? 'stress_complete' : 'victory');
    const policy = overrides?.policy ?? 'tactical';
    const policyVersion =
      overrides?.policyVersion ?? (policy === 'dumb' ? 'dumb-v1' : 'tactical-v2');
    const startTide = overrides?.startTide !== undefined ? overrides.startTide : null;
    const ticksPerFrame = overrides?.ticksPerFrame ?? 1;
    const noHitstop = overrides?.noHitstop ?? (mode === 'stress');
    const unlockAllCards =
      overrides?.unlockAllCards ?? (startTide !== null);
    const pace = overrides?.pace ?? (mode === 'stress' ? 'uncapped' : 'fast');
    const mobile = overrides?.mobile ?? false;
    const viewportWidth = overrides?.viewportWidth ?? (mobile ? 390 : 1280);
    const viewportHeight = overrides?.viewportHeight ?? (mobile ? 844 : 720);
    const dpr = overrides?.dpr ?? (mobile ? 3 : 1);
    const warmupFrames = overrides?.warmupFrames ?? 0;
    const measuredFrames = overrides?.measuredFrames ?? 10;
    const combatFrames = overrides?.combatFrames ?? measuredFrames;
    const finalTick = overrides?.finalTick ?? combatFrames;
    const renderedFrames = warmupFrames + measuredFrames;
    const effectiveTide = startTide ?? 1;
    const cfwCount = overrides?.cfwCount ?? combatFrames;
    const cfw =
      cfwCount > 0
        ? { count: cfwCount, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 }
        : zeroStats;
    const measuredWork =
      measuredFrames > 0
        ? { count: measuredFrames, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 }
        : zeroStats;
    const rafDtMs =
      measuredFrames > 1
        ? { count: measuredFrames - 1, min: 4.0, avg: 4.0, p50: 4.0, p95: 4.0, p99: 4.0, max: 4.0 }
        : zeroStats;
    const combatRafDtMs =
      combatFrames > 1
        ? { count: combatFrames - 1, min: 4.0, avg: 4.0, p50: 4.0, p95: 4.0, p99: 4.0, max: 4.0 }
        : zeroStats;
    const wallDurationMs = measuredFrames * 4;
    const combatWallDurationMs = combatFrames > 0 ? combatFrames * 4 : 0;
    const isDefeat = outcome === 'defeat';
    const finalHp = isDefeat ? 0 : outcome === 'timeout' ? 100 : 90;
    const kills = combatFrames > 0 ? 4 : 0;
    const screenshotsEnabled = overrides?.screenshotsEnabled ?? false;

    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome,
      turretId: turret,
      simTurretId: mode === 'stress' ? 'autocannon' : turret,
      policy,
      selectedTurretConfirmed: turret,
      unlockedCardCount: unlockAllCards ? 52 : 16,
      metaLoadStatus: 'ok',
      seed,
      requestedSeed: seed,
      startTide,
      requestedStartTide: startTide,
      stressTargetCount: mode === 'stress' ? 200 : null,
      finalHp,
      maxHp: 100,
      finalTide: effectiveTide,
      finalTick,
      renderedFrames,
      warmupFrames,
      measuredFrames,
      combatFrames,
      kills,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: combatFrames > 0 ? [0, combatFrames, 0, 0] : [0, 0, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline:
        measuredFrames > 0
          ? [
              {
                tide: effectiveTide,
                startTick: 0,
                endTick: finalTick,
                hpStart: 100,
                hpEnd: finalHp,
                hpLost: 100 - finalHp,
                killsInTide: kills,
                overheatsInTide: 0,
                peakConcurrent: combatFrames > 0 ? 4 : 0,
                combatFrames,
                redlineFrames: 0,
                overheatedFrames: 0,
                throttleTierFrames: combatFrames > 0 ? [0, combatFrames, 0, 0] : [0, 0, 0, 0],
              },
            ]
          : [],
      peakConcurrentByTide: combatFrames > 0 ? { [String(effectiveTide)]: 4 } : {},
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: combatFrames > 0 ? { crawler: 4 } : {},
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: isDefeat
        ? {
            tick: finalTick,
            tide: effectiveTide,
            turretOverheated: false,
            turretHeatRatio: 0.3,
            throttleTier: 1,
            activeAsherCount: 2,
            reserveCount: 0,
            activeByKind: { crawler: 2 },
            nearDefenseLineTop5: [],
            bossAlive: false,
            bossDisplayName: null,
            bossFormIndex: 0,
            bossHpRatio: null,
          }
        : null,
    };

    const viewport: PlaytestRunReport['environment']['viewport'] = overrides?.omitViewportMobile
      ? {
          width: viewportWidth,
          height: viewportHeight,
          dpr,
          backingWidth: Math.round(viewportWidth * dpr),
          backingHeight: Math.round(viewportHeight * dpr),
          textResolution: dpr,
        }
      : {
          width: viewportWidth,
          height: viewportHeight,
          dpr,
          mobile,
          backingWidth: Math.round(viewportWidth * dpr),
          backingHeight: Math.round(viewportHeight * dpr),
          textResolution: dpr,
        };

    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: `http://127.0.0.1:4173/?seed=${seed}`,
      mode,
      policy,
      noHitstop,
      ticksPerFrame,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards,
        startTide,
        screenshotsEnabled,
        pace,
        policy,
        policyVersion,
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        ...(mobile ? { mobileUserAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile' } : { mobileUserAgent: null }),
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        viewport,
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, mode),
      performance: {
        wallDurationMs,
        combatWallDurationMs,
        screenshotPauseMs: 0,
        warmupFrames,
        measuredFrames,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: wallDurationMs > 0 ? 250 : 0,
        combatEffectiveFps: combatWallDurationMs > 0 ? 250 : 0,
        rafDtMs,
        frameWorkMs: measuredWork,
        combatRafDtMs,
        combatFrameWorkMs: cfw,
        simActiveCombatFrameWorkMs: cfw,
        perfByTide:
          combatFrames > 0
            ? {
                [String(effectiveTide)]: {
                  combatFrames,
                  simActiveCombatFrames: combatFrames,
                  peakConcurrent: 4,
                  frameWorkMs: cfw,
                  simActiveFrameWorkMs: cfw,
                },
              }
            : {},
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: warmupFrames,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: renderedFrames,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: warmupFrames, tide: effectiveTide, usedMb: 18 },
          { frame: renderedFrames, tide: effectiveTide, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: warmupFrames, usedMb: 18 },
          { frame: renderedFrames, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: warmupFrames, usedMb: 18 },
          { frame: renderedFrames, usedMb: 20 },
        ]),
      },
      screenshots: screenshotsEnabled
        ? [
            {
              key: 'final',
              path: '/tmp/shots/final.png',
              frame: renderedFrames,
              tick: finalTick,
              tide: effectiveTide,
              phase:
                outcome === 'victory'
                  ? 'victory'
                  : outcome === 'defeat'
                    ? 'defeat'
                    : 'combat',
              bytes: 8192,
            },
          ]
        : [],
      consoleErrors: [],
    };
  };

  const makeTamperedPassVerification = (
    run1: PlaytestRunReport,
    run2: PlaytestRunReport,
  ): ReturnType<typeof buildDeterminismVerificationReport> => ({
    schemaVersion: 1,
    timestampIso: '2026-12-20T00:00:00.000Z',
    verified: true,
    turret: run1.gameplay.turretId,
    seed: run1.gameplay.requestedSeed,
    mode: run1.mode,
    mismatches: [],
    run1,
    run2,
  });

  it('[Sub-Bug 1] rejects zero-combat vacuous timeout pairs (combatFrames <= 0, finalTick <= 0, cfw.count <= 0, non-finite, proto-polluted) even when allowNormalTimeout/allowTimeout is true', () => {
    const zeroCombatTimeout = makeR102Report({
      outcome: 'timeout',
      measuredFrames: 6,
      combatFrames: 0,
      finalTick: 0,
      cfwCount: 0,
    });
    // Single-run validateRunReport retains [R65-2] pre-combat timeout allowance under allowTimeout: true
    expect(validateRunReport('Run 1', zeroCombatTimeout, { allowTimeout: true }).ok).toBe(true);

    // 1. Both combatFrames=0 and finalTick=0 MUST fail buildDeterminismVerificationReport even with allowNormalTimeout: true
    const builtZero = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261129, mode: 'normal', allowNormalTimeout: true },
      zeroCombatTimeout,
      zeroCombatTimeout,
    );
    expect(builtZero.verified).toBe(false);
    const r1ZeroProv = builtZero.mismatches.find((m) => m.field === 'run1.provenance');
    const r2ZeroProv = builtZero.mismatches.find((m) => m.field === 'run2.provenance');
    expect(r1ZeroProv).toBeDefined();
    expect(r2ZeroProv).toBeDefined();
    expect(
      (r1ZeroProv?.run1 as readonly string[]).some((msg) => msg.includes('combatFrames')),
    ).toBe(true);
    expect(
      (r1ZeroProv?.run1 as readonly string[]).some((msg) => msg.includes('finalTick')),
    ).toBe(true);

    // 2. Tampered { verified: true, mismatches: [] } zero-combat timeout MUST ALSO fail finalizeCliDeterminismVerification with allowTimeout: true
    const cliTamperedZero = finalizeCliDeterminismVerification(
      makeTamperedPassVerification(zeroCombatTimeout, zeroCombatTimeout),
      { allowTimeout: true, enforcePerfByTideSum: true },
    );
    expect(cliTamperedZero.report.verified).toBe(false);
    expect(
      cliTamperedZero.report.mismatches.some(
        (m) =>
          m.field === 'run1.provenance' &&
          Array.isArray(m.run1) &&
          m.run1.some((msg) => typeof msg === 'string' && msg.includes('combatFrames')),
      ),
    ).toBe(true);
    expect(
      cliTamperedZero.report.mismatches.some(
        (m) =>
          m.field === 'run2.provenance' &&
          Array.isArray(m.run2) &&
          m.run2.some((msg) => typeof msg === 'string' && msg.includes('finalTick')),
      ),
    ).toBe(true);

    // 3. Passing builtZero through finalizeCliDeterminismVerification must not duplicate run1.provenance / run2.provenance
    const cliWrappedZero = finalizeCliDeterminismVerification(builtZero, {
      allowTimeout: true,
      enforcePerfByTideSum: true,
    });
    expect(cliWrappedZero.report.verified).toBe(false);
    expect(cliWrappedZero.report.mismatches.filter((m) => m.field === 'run1.provenance')).toHaveLength(1);
    expect(cliWrappedZero.report.mismatches.filter((m) => m.field === 'run2.provenance')).toHaveLength(1);

    // 4. combatFrames=0 with finalTick>0 MUST fail
    const zeroCombatPosTick = makeR102Report({
      outcome: 'timeout',
      measuredFrames: 6,
      combatFrames: 0,
      finalTick: 6,
      cfwCount: 0,
    });
    expect(
      buildDeterminismVerificationReport(
        { turret: 'ashrain', seed: 20261129, mode: 'normal', allowNormalTimeout: true },
        zeroCombatPosTick,
        zeroCombatPosTick,
      ).verified,
    ).toBe(false);
    expect(
      finalizeCliDeterminismVerification(
        makeTamperedPassVerification(zeroCombatPosTick, zeroCombatPosTick),
        { allowTimeout: true },
      ).report.verified,
    ).toBe(false);

    // 5. combatFrames>0 with finalTick=0 MUST fail
    const posCombatZeroTick = makeR102Report({
      outcome: 'timeout',
      measuredFrames: 6,
      combatFrames: 6,
      finalTick: 0,
      cfwCount: 6,
    });
    expect(
      buildDeterminismVerificationReport(
        { turret: 'ashrain', seed: 20261129, mode: 'normal', allowNormalTimeout: true },
        posCombatZeroTick,
        posCombatZeroTick,
      ).verified,
    ).toBe(false);
    expect(
      finalizeCliDeterminismVerification(
        makeTamperedPassVerification(posCombatZeroTick, posCombatZeroTick),
        { allowTimeout: true },
      ).report.verified,
    ).toBe(false);

    // 6. combatFrames>0 & finalTick>0 with combatFrameWorkMs.count=0 MUST fail consistency check
    const zeroCfwCount = makeR102Report({
      outcome: 'timeout',
      measuredFrames: 6,
      combatFrames: 6,
      finalTick: 6,
      cfwCount: 0,
    });
    expect(
      buildDeterminismVerificationReport(
        { turret: 'ashrain', seed: 20261129, mode: 'normal', allowNormalTimeout: true },
        zeroCfwCount,
        zeroCfwCount,
      ).verified,
    ).toBe(false);
    expect(
      finalizeCliDeterminismVerification(
        makeTamperedPassVerification(zeroCfwCount, zeroCfwCount),
        { allowTimeout: true },
      ).report.verified,
    ).toBe(false);

    // 7. Non-finite / negative combatFrames & finalTick and Object.prototype pollution bypass attempts MUST fail
    for (const [badLabel, badCombat, badTick] of [
      ['NaN-combatFrames', Number.NaN, 6],
      ['Inf-combatFrames', Number.POSITIVE_INFINITY, 6],
      ['neg-combatFrames', -1, 6],
      ['NaN-finalTick', 6, Number.NaN],
      ['Inf-finalTick', 6, Number.POSITIVE_INFINITY],
      ['neg-finalTick', 6, -1],
    ] as const) {
      const badRun = {
        ...zeroCombatTimeout,
        gameplay: {
          ...zeroCombatTimeout.gameplay,
          combatFrames: badCombat,
          finalTick: badTick,
        },
      } as PlaytestRunReport;
      expect(
        buildDeterminismVerificationReport(
          { turret: 'ashrain', seed: 20261129, mode: 'normal', allowNormalTimeout: true },
          badRun,
          badRun,
        ).verified,
        `runner must reject ${badLabel}`,
      ).toBe(false);
      expect(
        finalizeCliDeterminismVerification(
          makeTamperedPassVerification(badRun, badRun),
          { allowTimeout: true },
        ).report.verified,
        `CLI finalizer must reject ${badLabel}`,
      ).toBe(false);
    }

    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'combatFrames', { value: 10, configurable: true, writable: true });
    Object.defineProperty(objProto, 'finalTick', { value: 10, configurable: true, writable: true });
    Object.defineProperty(objProto, 'count', { value: 10, configurable: true, writable: true });
    try {
      const strippedGameplay = { ...zeroCombatTimeout.gameplay } as Record<string, unknown>;
      delete strippedGameplay['combatFrames'];
      delete strippedGameplay['finalTick'];
      const strippedCfw = { ...zeroCombatTimeout.performance.combatFrameWorkMs } as Record<string, unknown>;
      delete strippedCfw['count'];
      const protoRun = {
        ...zeroCombatTimeout,
        gameplay: strippedGameplay,
        performance: {
          ...zeroCombatTimeout.performance,
          combatFrameWorkMs: strippedCfw,
        },
      } as unknown as PlaytestRunReport;

      expect(
        buildDeterminismVerificationReport(
          { turret: 'ashrain', seed: 20261129, mode: 'normal', allowNormalTimeout: true },
          protoRun,
          protoRun,
        ).verified,
      ).toBe(false);
      expect(
        finalizeCliDeterminismVerification(
          makeTamperedPassVerification(protoRun, protoRun),
          { allowTimeout: true },
        ).report.verified,
      ).toBe(false);
    } finally {
      delete objProto['combatFrames'];
      delete objProto['finalTick'];
      delete objProto['count'];
    }

    // 8. Positive control: matched normal timeout WITH positive combat execution (combatFrames>0 && finalTick>0) still passes under allowNormalTimeout/allowTimeout: true
    const validCombatTimeout = makeR102Report({
      outcome: 'timeout',
      measuredFrames: 6,
      combatFrames: 6,
      finalTick: 6,
      cfwCount: 6,
    });
    const validBuilt = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261129, mode: 'normal', allowNormalTimeout: true },
      validCombatTimeout,
      validCombatTimeout,
    );
    expect(validBuilt.verified).toBe(true);
    expect(validBuilt.mismatches).toEqual([]);
    const validCli = finalizeCliDeterminismVerification(validBuilt, {
      allowTimeout: true,
      enforcePerfByTideSum: true,
    });
    expect(validCli.report.verified).toBe(true);
    expect(validCli.report.mismatches).toEqual([]);
  });

  it('[Sub-Bug 1] rejects paired pre-combat hang end-to-end in runDeterminismVerification even with allowNormalTimeout: true', async () => {
    const createPreCombatHangHarness = (): ManagedMockCdpHarness =>
      createManagedMockCdpHarness({
        initialHeapUsedMb: 20,
        onCollectGarbage: () => 20,
        setupGame: ({ box, setCurrentFrame }) => {
          let step = 0;
          box.setTelemetry(
            makeTelemetrySnapshot({
              tick: 0,
              tide: 1,
              phase: 'intermission',
              hp: 100,
              maxHp: 100,
              turret: makeTurret(1, false),
              horde: makeHorde(0),
            }),
          );
          const gameLoop = (): void => {
            step += 1;
            setCurrentFrame(step);
            box.advanceWallMs(4);
            box.setTelemetry(
              makeTelemetrySnapshot({
                tick: 0,
                tide: 1,
                phase: 'intermission',
                hp: 100,
                maxHp: 100,
                turret: makeTurret(1, false),
                horde: makeHorde(0),
              }),
            );
            box.registerGameRaf(gameLoop);
          };
          box.registerGameRaf(gameLoop);
        },
      });

    vi.resetModules();
    const mocks: readonly ManagedMockCdpHarness[] = [
      createPreCombatHangHarness(),
      createPreCombatHangHarness(),
    ];
    let nextIdx = 0;
    function PairedHangCdpClient() {
      const harness = mocks[nextIdx];
      nextIdx += 1;
      if (harness === undefined) {
        throw new Error(`Unexpected CdpClient instantiation #${nextIdx}`);
      }
      return new harness.CdpClientClass();
    }
    mockRunnerDependencies(
      PairedHangCdpClient as unknown as ManagedMockCdpHarness['CdpClientClass'],
    );
    try {
      const { runDeterminismVerification } = await import('../../tools/playtest/runner.ts');
      const report = await runDeterminismVerification({
        turret: 'ashrain',
        seed: 20261129,
        mode: 'normal',
        policy: 'dumb',
        warmupFrames: 0,
        maxFrames: 6,
        ticksPerFrame: 1,
        allowNormalTimeout: true,
      });
      expect(report.run1.gameplay.outcome).toBe('timeout');
      expect(report.run1.gameplay.combatFrames).toBe(0);
      expect(report.run1.gameplay.finalTick).toBe(0);
      expect(report.verified).toBe(false);
      expect(report.mismatches.some((m) => m.field === 'run1.provenance')).toBe(true);
      expect(report.mismatches.some((m) => m.field === 'run2.provenance')).toBe(true);
      expect(
        finalizeCliDeterminismVerification(report, {
          allowTimeout: true,
          enforcePerfByTideSum: true,
        }).report.verified,
      ).toBe(false);
    } finally {
      for (const m of mocks) {
        m.closeActiveClient();
        await m.waitForSimExit();
      }
      vi.doUnmock('../../tools/playtest/process-manager.ts');
      vi.doUnmock('../../tools/playtest/cdp.ts');
      vi.doUnmock('node:child_process');
      vi.resetModules();
    }
  });

  it('[Sub-Bug 2] catches paired silent option drift across policy, startTide, ticksPerFrame, noHitstop, unlockAllCards, pace, mobile, viewport, dpr, warmupFrames, maxFrames, and screenshotsEnabled in both runner and CLI finalizer', () => {
    const customNormalExpected = {
      turret: 'cinderlob' as const,
      seed: 424242,
      mode: 'normal' as const,
      policy: 'tactical' as const,
      startTide: 10,
      ticksPerFrame: 2,
      noHitstop: false,
      unlockAllCards: true,
      pace: 'vsync' as const,
      mobile: true,
      viewportWidth: 390,
      viewportHeight: 844,
      dpr: 3,
      warmupFrames: 60,
      maxFrames: 1000,
      screenshotsEnabled: false,
    };
    const matchingNormalRun = makeR102Report({
      turret: 'cinderlob',
      seed: 424242,
      mode: 'normal',
      outcome: 'victory',
      policy: 'tactical',
      policyVersion: 'tactical-v2',
      startTide: 10,
      ticksPerFrame: 2,
      noHitstop: false,
      unlockAllCards: true,
      pace: 'vsync',
      mobile: true,
      viewportWidth: 390,
      viewportHeight: 844,
      dpr: 3,
      warmupFrames: 60,
      measuredFrames: 10,
      combatFrames: 10,
      finalTick: 20,
      screenshotsEnabled: false,
    });

    // Positive control: full custom normal configuration passes both layers cleanly
    const builtCustomNormal = buildDeterminismVerificationReport(
      customNormalExpected,
      matchingNormalRun,
      matchingNormalRun,
    );
    expect(builtCustomNormal.verified).toBe(true);
    expect(builtCustomNormal.mismatches).toEqual([]);
    const cliCustomNormal = finalizeCliDeterminismVerification(
      builtCustomNormal,
      { enforcePerfByTideSum: true },
      customNormalExpected,
    );
    expect(cliCustomNormal.report.verified).toBe(true);
    expect(cliCustomNormal.report.mismatches).toEqual([]);
    const cliCustomNormalViaOptBag = finalizeCliDeterminismVerification(builtCustomNormal, {
      enforcePerfByTideSum: true,
      expectedOptions: customNormalExpected,
    });
    expect(cliCustomNormalViaOptBag.report.verified).toBe(true);
    expect(cliCustomNormalViaOptBag.report.mismatches).toEqual([]);

    // Positive control: full custom stress configuration passes both layers cleanly
    const customStressExpected = {
      turret: 'ashrain' as const,
      seed: 999999,
      mode: 'stress' as const,
      policy: 'dumb' as const,
      startTide: null,
      ticksPerFrame: 3,
      noHitstop: true,
      unlockAllCards: false,
      pace: 'uncapped' as const,
      mobile: false,
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 1,
      warmupFrames: 120,
      maxFrames: 20,
      screenshotsEnabled: false,
    };
    const matchingStressRun = makeR102Report({
      turret: 'ashrain',
      seed: 999999,
      mode: 'stress',
      outcome: 'stress_complete',
      policy: 'dumb',
      policyVersion: 'dumb-v1',
      startTide: null,
      ticksPerFrame: 3,
      noHitstop: true,
      unlockAllCards: false,
      pace: 'uncapped',
      mobile: false,
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 1,
      warmupFrames: 120,
      measuredFrames: 20,
      combatFrames: 20,
      finalTick: 60,
      screenshotsEnabled: false,
    });
    const builtCustomStress = buildDeterminismVerificationReport(
      customStressExpected,
      matchingStressRun,
      matchingStressRun,
    );
    expect(builtCustomStress.verified).toBe(true);
    expect(builtCustomStress.mismatches).toEqual([]);
    expect(
      finalizeCliDeterminismVerification(
        builtCustomStress,
        { enforcePerfByTideSum: true },
        customStressExpected,
      ).report.verified,
    ).toBe(true);

    // Paired silent drift matrix: BOTH runs are identical & individually valid, yet drifted from requested options
    const driftCases: ReadonlyArray<{
      readonly name: string;
      readonly expected: BuildDeterminismVerificationOptions;
      readonly driftedRun: PlaytestRunReport;
      readonly expectedField: string;
    }> = [
      {
        name: 'policy tactical -> dumb',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, policy: 'dumb', policyVersion: 'dumb-v1', measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.policy',
      },
      {
        name: 'policyVersion tactical-v2 -> tactical-v1 drift',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, policy: 'tactical', policyVersion: 'tactical-v1', measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.policy',
      },
      {
        name: 'startTide 10 -> null',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, startTide: null, unlockAllCards: true, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.startTide',
      },
      {
        name: 'startTide null -> 10',
        expected: { ...customNormalExpected, startTide: null },
        driftedRun: makeR102Report({ ...customNormalExpected, startTide: 10, unlockAllCards: true, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.startTide',
      },
      {
        name: 'ticksPerFrame 2 -> 1',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, ticksPerFrame: 1, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.ticksPerFrame',
      },
      {
        name: 'noHitstop true -> false (stress)',
        expected: { ...customStressExpected },
        driftedRun: makeR102Report({ ...customStressExpected, outcome: 'stress_complete', noHitstop: false, measuredFrames: 20, combatFrames: 20, finalTick: 60 }),
        expectedField: 'options.noHitstop',
      },
      {
        name: 'noHitstop false -> true (stress)',
        expected: { ...customStressExpected, noHitstop: false },
        driftedRun: makeR102Report({ ...customStressExpected, outcome: 'stress_complete', noHitstop: true, measuredFrames: 20, combatFrames: 20, finalTick: 60 }),
        expectedField: 'options.noHitstop',
      },
      {
        name: 'unlockAllCards true -> false',
        expected: { ...customNormalExpected, startTide: null, unlockAllCards: true },
        driftedRun: makeR102Report({ ...customNormalExpected, startTide: null, unlockAllCards: false, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.unlockAllCards',
      },
      {
        name: 'unlockAllCards false -> true',
        expected: { ...customNormalExpected, startTide: null, unlockAllCards: false },
        driftedRun: makeR102Report({ ...customNormalExpected, startTide: null, unlockAllCards: true, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.unlockAllCards',
      },
      {
        name: 'pace vsync -> fast',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, pace: 'fast', measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.pace',
      },
      {
        name: 'mobile true -> false',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, mobile: false, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.mobile',
      },
      {
        name: 'mobile true -> omitted viewport.mobile',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, mobile: false, omitViewportMobile: true, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.mobile',
      },
      {
        name: 'mobile false -> true',
        expected: { ...customNormalExpected, mobile: false },
        driftedRun: matchingNormalRun,
        expectedField: 'options.mobile',
      },
      {
        name: 'viewportWidth 390 -> 1280',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, viewportWidth: 1280, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.viewportWidth',
      },
      {
        name: 'viewportHeight 844 -> 720',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, viewportHeight: 720, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.viewportHeight',
      },
      {
        name: 'dpr 3 -> 1',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, dpr: 1, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.dpr',
      },
      {
        name: 'warmupFrames 60 -> 0',
        expected: { ...customNormalExpected },
        driftedRun: makeR102Report({ ...customNormalExpected, warmupFrames: 0, measuredFrames: 10, combatFrames: 10, finalTick: 20 }),
        expectedField: 'options.warmupFrames',
      },
      {
        name: 'maxFrames 100 -> stress measuredFrames 20',
        expected: { ...customStressExpected, maxFrames: 100 },
        driftedRun: makeR102Report({ ...customStressExpected, outcome: 'stress_complete', measuredFrames: 20, combatFrames: 20, finalTick: 60 }),
        expectedField: 'options.maxFrames',
      },
      {
        name: 'maxFrames 5 -> victory measuredFrames 10',
        expected: { ...customNormalExpected, maxFrames: 5 },
        driftedRun: matchingNormalRun,
        expectedField: 'options.maxFrames',
      },
      {
        name: 'screenshotsEnabled true -> false',
        expected: { ...customNormalExpected, screenshotsEnabled: true },
        driftedRun: matchingNormalRun,
        expectedField: 'options.screenshotsEnabled',
      },
      {
        name: 'screenshotDir set -> screenshotsEnabled false',
        expected: { ...customNormalExpected, screenshotsEnabled: undefined, screenshotDir: '/tmp/shots' },
        driftedRun: matchingNormalRun,
        expectedField: 'options.screenshotsEnabled',
      },
      {
        name: 'turret drift (CLI + runner)',
        expected: { ...customNormalExpected, turret: 'ashrain' },
        driftedRun: matchingNormalRun,
        expectedField: 'options.turret',
      },
      {
        name: 'seed drift (CLI + runner)',
        expected: { ...customNormalExpected, seed: 111111 },
        driftedRun: matchingNormalRun,
        expectedField: 'options.seed',
      },
      {
        name: 'mode drift (CLI + runner)',
        expected: { ...customNormalExpected, mode: 'stress', startTide: null },
        driftedRun: matchingNormalRun,
        expectedField: 'options.mode',
      },
    ];

    for (const tc of driftCases) {
      const built = buildDeterminismVerificationReport(
        tc.expected,
        tc.driftedRun,
        tc.driftedRun,
      );
      expect(built.verified, `runner drift case "${tc.name}" must fail`).toBe(false);
      expect(
        built.mismatches.some((m) => m.field === tc.expectedField),
        `runner drift case "${tc.name}" must report ${tc.expectedField} (got ${JSON.stringify(built.mismatches)})`,
      ).toBe(true);

      // Tampered CLI verification payload with verified:true, mismatches:[] MUST ALSO catch drift via 3rd-arg expectedOptions AND 2nd-arg options.expectedOptions
      const cliTampered = finalizeCliDeterminismVerification(
        makeTamperedPassVerification(tc.driftedRun, tc.driftedRun),
        { enforcePerfByTideSum: true },
        tc.expected,
      );
      expect(cliTampered.report.verified, `CLI tampered drift case "${tc.name}" must fail`).toBe(false);
      expect(
        cliTampered.report.mismatches.some((m) => m.field === tc.expectedField),
        `CLI tampered drift case "${tc.name}" must report ${tc.expectedField}`,
      ).toBe(true);

      const cliTamperedOptBag = finalizeCliDeterminismVerification(
        makeTamperedPassVerification(tc.driftedRun, tc.driftedRun),
        { enforcePerfByTideSum: true, expectedOptions: tc.expected },
      );
      expect(
        cliTamperedOptBag.report.verified,
        `CLI options.expectedOptions drift case "${tc.name}" must fail`,
      ).toBe(false);
      expect(
        cliTamperedOptBag.report.mismatches.some((m) => m.field === tc.expectedField),
        `CLI options.expectedOptions drift case "${tc.name}" must report ${tc.expectedField}`,
      ).toBe(true);

      // Wrapping runner output in CLI finalizer with identical expectedOptions MUST NOT duplicate options.* mismatch
      const cliWrapped = finalizeCliDeterminismVerification(
        built,
        { enforcePerfByTideSum: true },
        tc.expected,
      );
      expect(cliWrapped.report.verified).toBe(false);
      expect(
        cliWrapped.report.mismatches.filter((m) => m.field === tc.expectedField),
      ).toHaveLength(1);
    }
  });

  it('[Sub-Bug 2] preserves backward compatibility for minimal {turret,seed,mode} callers, resists prototype pollution, and fails closed on invalid options', () => {
    const customRun = makeR102Report({
      turret: 'cinderlob',
      seed: 424242,
      mode: 'normal',
      outcome: 'victory',
      policy: 'dumb',
      policyVersion: 'dumb-v1',
      startTide: 10,
      ticksPerFrame: 2,
      noHitstop: false,
      unlockAllCards: true,
      pace: 'vsync',
      mobile: true,
      viewportWidth: 390,
      viewportHeight: 844,
      dpr: 3,
      warmupFrames: 60,
      measuredFrames: 10,
      combatFrames: 10,
      finalTick: 20,
    });

    // 1. Minimal caller passing ONLY { turret, seed, mode } MUST STILL PASS without falsely failing omitted options
    const minimalBuilt = buildDeterminismVerificationReport(
      { turret: 'cinderlob', seed: 424242, mode: 'normal' },
      customRun,
      customRun,
    );
    expect(minimalBuilt.verified).toBe(true);
    expect(minimalBuilt.mismatches).toEqual([]);
    expect(finalizeCliDeterminismVerification(minimalBuilt).report.verified).toBe(true);

    // 2. Global Object.prototype pollution MUST NOT inject spurious option constraints OR satisfy explicit requested options
    const objProto = Object.prototype as Record<string, unknown>;
    const pollutedProps: Readonly<Record<string, unknown>> = {
      policy: 'tactical',
      startTide: 5,
      ticksPerFrame: 3,
      noHitstop: true,
      unlockAllCards: false,
      pace: 'fast',
      mobile: false,
      width: 1920,
      viewportWidth: 1920,
      viewportHeight: 1080,
      dpr: 2,
      warmupFrames: 120,
      maxFrames: 1,
      screenshotsEnabled: true,
      screenshotDir: '/tmp/polluted',
      expectedOptions: { policy: 'tactical' },
    };
    for (const [key, val] of Object.entries(pollutedProps)) {
      Object.defineProperty(objProto, key, { value: val, configurable: true, writable: true });
    }
    try {
      // Minimal callers remain unaffected by Object.prototype pollution
      const minimalUnderPollution = buildDeterminismVerificationReport(
        { turret: 'cinderlob', seed: 424242, mode: 'normal' },
        customRun,
        customRun,
      );
      expect(minimalUnderPollution.verified).toBe(true);
      expect(minimalUnderPollution.mismatches).toEqual([]);
      const cliMinimalUnderPollution = finalizeCliDeterminismVerification(minimalUnderPollution);
      expect(cliMinimalUnderPollution.report.verified).toBe(true);

      // Runs inheriting matching option fields from Object.prototype (missing own properties) MUST FAIL explicit requested options
      const strippedVp = { ...customRun.environment.viewport } as Record<string, unknown>;
      delete strippedVp['width'];
      expect(Object.prototype.hasOwnProperty.call(strippedVp, 'width')).toBe(false);
      expect(strippedVp['width']).toBe(1920);
      const protoInheritedRun = {
        ...customRun,
        environment: {
          ...customRun.environment,
          viewport: strippedVp,
        },
      } as unknown as PlaytestRunReport;
      const protoTargetBuilt = buildDeterminismVerificationReport(
        {
          turret: 'cinderlob',
          seed: 424242,
          mode: 'normal',
          viewportWidth: 1920,
        },
        protoInheritedRun,
        protoInheritedRun,
      );
      expect(protoTargetBuilt.verified).toBe(false);
      expect(protoTargetBuilt.mismatches.some((m) => m.field === 'options.viewportWidth')).toBe(
        true,
      );
    } finally {
      for (const key of Object.keys(pollutedProps)) {
        delete objProto[key];
      }
    }

    // 3. Invalid option values and malformed expectedOptions MUST fail closed
    const invalidOptionCases: ReadonlyArray<{
      readonly label: string;
      readonly opts: Record<string, unknown>;
      readonly field: string;
    }> = [
      { label: 'policy=bogus', opts: { policy: 'bogus' }, field: 'options.policy' },
      { label: 'startTide=1', opts: { startTide: 1 }, field: 'options.startTide' },
      { label: 'startTide=21', opts: { startTide: 21 }, field: 'options.startTide' },
      { label: 'stress+startTide=10', opts: { mode: 'stress', startTide: 10 }, field: 'options.startTide' },
      { label: 'normal+noHitstop=true', opts: { mode: 'normal', noHitstop: true }, field: 'options.noHitstop' },
      { label: 'ticksPerFrame=4', opts: { ticksPerFrame: 4 }, field: 'options.ticksPerFrame' },
      { label: 'dpr=99', opts: { dpr: 99 }, field: 'options.dpr' },
      { label: 'warmupFrames=-1', opts: { warmupFrames: -1 }, field: 'options.warmupFrames' },
      { label: 'maxFrames=0', opts: { maxFrames: 0 }, field: 'options.maxFrames' },
      { label: 'screenshotsEnabled="yes"', opts: { screenshotsEnabled: 'yes' }, field: 'options.screenshotsEnabled' },
      {
        label: 'contradictory screenshotsEnabled+screenshotDir',
        opts: { screenshotsEnabled: true, screenshotDir: '' },
        field: 'options.screenshotsEnabled',
      },
    ];
    for (const ic of invalidOptionCases) {
      const builtInvalid = buildDeterminismVerificationReport(
        {
          turret: 'cinderlob',
          seed: 424242,
          mode: 'normal',
          ...ic.opts,
        } as unknown as BuildDeterminismVerificationOptions,
        customRun,
        customRun,
      );
      expect(builtInvalid.verified, `invalid option ${ic.label} must fail runner`).toBe(false);
      expect(builtInvalid.mismatches.some((m) => m.field === ic.field)).toBe(true);

      const cliInvalid = finalizeCliDeterminismVerification(
        minimalBuilt,
        undefined,
        ic.opts as unknown as DeterminismExpectedOptions,
      );
      expect(cliInvalid.report.verified, `invalid option ${ic.label} must fail CLI`).toBe(false);
      expect(cliInvalid.report.mismatches.some((m) => m.field === ic.field)).toBe(true);
    }

    for (const malformedExpected of [null, [], 'bad', 123] as unknown[]) {
      const cliMalformedArg = finalizeCliDeterminismVerification(
        minimalBuilt,
        undefined,
        malformedExpected as DeterminismExpectedOptions,
      );
      expect(cliMalformedArg.report.verified).toBe(false);
      expect(cliMalformedArg.report.mismatches.some((m) => m.field === 'options')).toBe(true);

      const cliMalformedBag = finalizeCliDeterminismVerification(minimalBuilt, {
        expectedOptions: malformedExpected as DeterminismExpectedOptions,
      });
      expect(cliMalformedBag.report.verified).toBe(false);
      expect(
        cliMalformedBag.report.mismatches.some((m) => m.field === 'options.expectedOptions'),
      ).toBe(true);
    }
  });

  it('[Sub-Bug 2] wires CLI parseCliArgs -> buildCliDeterminismExpectedOptions -> finalizeCliDeterminismVerification end-to-end and blocks full option drift', () => {
    const cliArgs = parseCliArgs([
      '--verify-determinism',
      '--turret=cinderlob',
      '--seed=424242',
      '--policy=tactical',
      '--start-tide=10',
      '--ticks-per-frame=2',
      '--mobile',
      '--pace=vsync',
      '--warmup-frames=60',
    ]);
    const cliRunOptions = {
      turret: cliArgs.turret,
      seed: cliArgs.seed,
      mode: cliArgs.mode,
      policy: cliArgs.policy,
      ...(cliArgs.noHitstop !== undefined ? { noHitstop: cliArgs.noHitstop } : {}),
      ...(cliArgs.unlockAllCards ? { unlockAllCards: true } : {}),
      ...(cliArgs.startTide !== undefined ? { startTide: cliArgs.startTide } : {}),
      ticksPerFrame: cliArgs.ticksPerFrame,
      viewportWidth: cliArgs.viewportWidth,
      viewportHeight: cliArgs.viewportHeight,
      dpr: cliArgs.dpr,
      mobile: cliArgs.mobile,
      port: cliArgs.port,
      tmpRoot: cliArgs.tmpRoot,
      ...(cliArgs.maxFrames !== undefined ? { maxFrames: cliArgs.maxFrames } : {}),
      ...(cliArgs.warmupFrames !== undefined ? { warmupFrames: cliArgs.warmupFrames } : {}),
      ...(cliArgs.pace !== undefined ? { pace: cliArgs.pace } : {}),
      ...(cliArgs.screenshotDir !== undefined ? { screenshotDir: cliArgs.screenshotDir } : {}),
      ...(cliArgs.chromePath !== undefined ? { chromePath: cliArgs.chromePath } : {}),
    };
    const expectedFromCli = buildCliDeterminismExpectedOptions(cliRunOptions);
    expect(expectedFromCli).toEqual({
      turret: 'cinderlob',
      seed: 424242,
      mode: 'normal',
      policy: 'tactical',
      startTide: 10,
      ticksPerFrame: 2,
      noHitstop: false,
      unlockAllCards: true,
      pace: 'vsync',
      mobile: true,
      viewportWidth: 390,
      viewportHeight: 844,
      dpr: 3,
      warmupFrames: 60,
      maxFrames: 60_000,
      screenshotsEnabled: false,
    });

    // Matching CLI run passes end-to-end
    const matchingRun = makeR102Report({
      turret: 'cinderlob',
      seed: 424242,
      mode: 'normal',
      outcome: 'victory',
      policy: 'tactical',
      policyVersion: 'tactical-v2',
      startTide: 10,
      ticksPerFrame: 2,
      noHitstop: false,
      unlockAllCards: true,
      pace: 'vsync',
      mobile: true,
      viewportWidth: 390,
      viewportHeight: 844,
      dpr: 3,
      warmupFrames: 60,
      measuredFrames: 10,
      combatFrames: 10,
      finalTick: 20,
      screenshotsEnabled: false,
    });
    const passCli = finalizeCliDeterminismVerification(
      makeTamperedPassVerification(matchingRun, matchingRun),
      { allowTimeout: cliArgs.allowTimeout, enforcePerfByTideSum: true },
      expectedFromCli,
    );
    expect(passCli.report.verified).toBe(true);
    expect(passCli.report.mismatches).toEqual([]);

    // Paired silent drift back to defaults (policy=dumb, startTide=null, tpf=1, mobile=false, unlockAllCards=false, pace=fast, 1280x720@1, warmup=0) MUST fail with all drifted fields reported
    const driftedDefaultRun = makeR102Report({
      turret: 'cinderlob',
      seed: 424242,
      mode: 'normal',
      outcome: 'victory',
      policy: 'dumb',
      policyVersion: 'dumb-v1',
      startTide: null,
      ticksPerFrame: 1,
      noHitstop: false,
      unlockAllCards: false,
      pace: 'fast',
      mobile: false,
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 1,
      warmupFrames: 0,
      measuredFrames: 10,
      combatFrames: 10,
      finalTick: 20,
      screenshotsEnabled: false,
    });
    const failCli = finalizeCliDeterminismVerification(
      makeTamperedPassVerification(driftedDefaultRun, driftedDefaultRun),
      { allowTimeout: cliArgs.allowTimeout, enforcePerfByTideSum: true },
      expectedFromCli,
    );
    expect(failCli.report.verified).toBe(false);
    const mismatchFields = new Set(failCli.report.mismatches.map((m) => m.field));
    for (const expectedField of [
      'options.policy',
      'options.startTide',
      'options.ticksPerFrame',
      'options.unlockAllCards',
      'options.pace',
      'options.mobile',
      'options.viewportWidth',
      'options.viewportHeight',
      'options.dpr',
      'options.warmupFrames',
    ]) {
      expect(
        mismatchFields.has(expectedField),
        `CLI full-drift check must report ${expectedField} (got ${JSON.stringify([...mismatchFields])})`,
      ).toBe(true);
    }

    // Prototype pollution immunity on buildCliDeterminismExpectedOptions
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'startTide', { value: 15, configurable: true, writable: true });
    Object.defineProperty(objProto, 'unlockAllCards', { value: true, configurable: true, writable: true });
    Object.defineProperty(objProto, 'screenshotDir', { value: '/tmp/polluted', configurable: true, writable: true });
    try {
      const cleanDefaultExpected = buildCliDeterminismExpectedOptions({
        turret: 'ashrain',
        seed: 20261129,
        mode: 'normal',
      });
      expect(cleanDefaultExpected.startTide).toBe(null);
      expect(cleanDefaultExpected.unlockAllCards).toBe(false);
      expect(cleanDefaultExpected.screenshotsEnabled).toBe(false);
    } finally {
      delete objProto['startTide'];
      delete objProto['unlockAllCards'];
      delete objProto['screenshotDir'];
    }
  });

  it('[P2-1a] guards buildCliDeterminismExpectedOptions(undefined/null) against polluted Object.prototype.startTide/noHitstop/screenshotDir', () => {
    const objProto = Object.prototype as Record<string, unknown>;
    const cliPolluted: Readonly<Record<string, unknown>> = {
      startTide: 15,
      noHitstop: true,
      unlockAllCards: true,
      screenshotDir: '/tmp/polluted',
    };
    for (const [k, v] of Object.entries(cliPolluted)) {
      Object.defineProperty(objProto, k, { value: v, configurable: true, writable: true });
    }
    try {
      for (const nonPlain of [undefined, null] as unknown[]) {
        const expected = buildCliDeterminismExpectedOptions(
          nonPlain as Partial<PlaytestRunOptions>,
        );
        expect(expected.turret).toBe('ashrain');
        expect(expected.mode).toBe('normal');
        expect(expected.startTide).toBe(null);
        expect(expected.noHitstop).toBe(false);
        expect(expected.unlockAllCards).toBe(false);
        expect(expected.screenshotsEnabled).toBe(false);
      }
    } finally {
      for (const k of Object.keys(cliPolluted)) {
        delete objProto[k];
      }
    }
  });

  it('[P2-1b] guards runDeterminismVerification(undefined/null) against polluted Object.prototype.startTide/noHitstop/screenshotDir/port', async () => {
    const objProto = Object.prototype as Record<string, unknown>;
    vi.resetModules();
    const capturedPorts: number[] = [];
    vi.doMock('../../tools/playtest/process-manager.ts', () => ({
      DEFAULT_PLAYTEST_PORT: 4173,
      DEFAULT_TMP_ROOT: tmpdir(),
      resolveChromePath: () => 'mock-chrome',
      ensureViteServer: async (_projectRoot: string, port: number) => {
        capturedPorts.push(port);
        throw new Error('SENTINEL_AFTER_NORMALIZE');
      },
      launchHeadlessChrome: async () => {
        throw new Error('Unexpected launchHeadlessChrome call');
      },
    }));
    const runnerPolluted: Readonly<Record<string, unknown>> = {
      startTide: 15,
      noHitstop: true,
      screenshotDir: '/tmp/polluted',
      port: 59999,
    };
    try {
      const { runDeterminismVerification } = await import('../../tools/playtest/runner.ts');
      for (const [k, v] of Object.entries(runnerPolluted)) {
        Object.defineProperty(objProto, k, { value: v, configurable: true, writable: true });
      }
      try {
        await expect(runDeterminismVerification(undefined)).rejects.toThrow(
          'SENTINEL_AFTER_NORMALIZE',
        );
        await expect(
          runDeterminismVerification(null as unknown as Partial<PlaytestRunOptions>),
        ).rejects.toThrow('SENTINEL_AFTER_NORMALIZE');
        expect(capturedPorts).toEqual([4173, 4173]);
      } finally {
        for (const k of Object.keys(runnerPolluted)) {
          delete objProto[k];
        }
      }
    } finally {
      vi.doUnmock('../../tools/playtest/process-manager.ts');
      vi.resetModules();
    }
  });

  it('[P2-1c] guards resolveEffectiveDeterminismExpectedOptions(null/stripped) against TypeError and Object.prototype pollution', () => {
    const objProto = Object.prototype as Record<string, unknown>;
    const resolvePolluted: Readonly<Record<string, unknown>> = {
      turret: 'cinderlob',
      seed: 999,
      mode: 'stress',
      policy: 'dumb',
      startTide: 15,
      ticksPerFrame: 3,
      noHitstop: true,
      unlockAllCards: true,
      pace: 'vsync',
      mobile: true,
      viewportWidth: 1920,
      viewportHeight: 1080,
      dpr: 2,
      warmupFrames: 120,
      maxFrames: 1,
      screenshotDir: '/tmp/polluted',
    };
    for (const [k, v] of Object.entries(resolvePolluted)) {
      Object.defineProperty(objProto, k, { value: v, configurable: true, writable: true });
    }
    try {
      const fromNull = resolveEffectiveDeterminismExpectedOptions(
        null as unknown as PlaytestRunOptions,
      );
      expect(fromNull).toEqual({
        turret: undefined,
        seed: undefined,
        mode: undefined,
        policy: undefined,
        startTide: null,
        ticksPerFrame: undefined,
        noHitstop: undefined,
        unlockAllCards: false,
        pace: undefined,
        mobile: undefined,
        viewportWidth: undefined,
        viewportHeight: undefined,
        dpr: undefined,
        warmupFrames: undefined,
        maxFrames: undefined,
        screenshotsEnabled: false,
      });

      const fromStripped = resolveEffectiveDeterminismExpectedOptions({
        turret: 'ashrain',
        seed: 20261129,
        mode: 'normal',
      } as unknown as PlaytestRunOptions);
      expect(fromStripped).toEqual({
        turret: 'ashrain',
        seed: 20261129,
        mode: 'normal',
        policy: undefined,
        startTide: null,
        ticksPerFrame: undefined,
        noHitstop: undefined,
        unlockAllCards: false,
        pace: undefined,
        mobile: undefined,
        viewportWidth: undefined,
        viewportHeight: undefined,
        dpr: undefined,
        warmupFrames: undefined,
        maxFrames: undefined,
        screenshotsEnabled: false,
      });
    } finally {
      for (const k of Object.keys(resolvePolluted)) {
        delete objProto[k];
      }
    }
  });

  it('[P2-1d] guards collectDeterminismExpectedOptionMismatches(..., {}) against polluted Object.prototype.requireCoreOptions = true', () => {
    const objProto = Object.prototype as Record<string, unknown>;
    const cleanRun = makeR102Report({
      turret: 'ashrain',
      seed: 20261129,
      mode: 'normal',
      outcome: 'victory',
      policy: 'tactical',
      policyVersion: 'tactical-v2',
      measuredFrames: 10,
      combatFrames: 10,
      finalTick: 20,
    });
    Object.defineProperty(objProto, 'requireCoreOptions', {
      value: true,
      configurable: true,
      writable: true,
    });
    try {
      const mismatchesFromEmptyConfig = collectDeterminismExpectedOptionMismatches(
        { policy: 'tactical' },
        cleanRun,
        cleanRun,
        {},
      );
      expect(mismatchesFromEmptyConfig).toEqual([]);

      const mismatchesFromExplicitRequireCore = collectDeterminismExpectedOptionMismatches(
        { policy: 'tactical' },
        cleanRun,
        cleanRun,
        { requireCoreOptions: true },
      );
      const requiredFields = new Set(mismatchesFromExplicitRequireCore.map((m) => m.field));
      expect(requiredFields.has('options.turret')).toBe(true);
      expect(requiredFields.has('options.seed')).toBe(true);
      expect(requiredFields.has('options.mode')).toBe(true);
    } finally {
      delete objProto['requireCoreOptions'];
    }
  });
});

describe('[R104-4 / R104-5] inspectMetricSpread sample-bound integrity and formatRunSummary alarm-branch hpLostThroughTide10 validation', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const makeCleanMetric = (
    overrides?: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> => ({
    count: 3,
    min: 1.5,
    median: 1.6,
    max: 1.7,
    spreadRatio: 0.125,
    highVarianceWarning: false,
    ...overrides,
  });

  const makeR104SummaryReport = (difficultyGate: Record<string, unknown>): PlaytestRunReport => ({
    schemaVersion: 1,
    timestampIso: '2026-12-20T00:00:00.000Z',
    url: 'http://127.0.0.1:4173/?seed=20261129',
    mode: 'normal',
    policy: 'dumb',
    noHitstop: false,
    ticksPerFrame: 1,
    environment: {
      gitCommit: '01234567',
      gitDirty: false,
      gameTreeHash: 'abcdef123456',
      gameDirty: false,
      qaHarnessTreeHash: '123456abcdef',
      qaHarnessDirty: false,
      phaserMode: 'slim',
      unlockAllCards: false,
      startTide: null,
      screenshotsEnabled: false,
      pace: 'fast',
      policy: 'dumb',
      policyVersion: 'dumb-v1',
      chromeFlags: ['--headless=new'],
      chromeVersion: 'HeadlessChrome/158.0.0.0',
      rendererType: 'webgl2',
      webglVendor: 'Google Inc.',
      webglRenderer: 'ANGLE',
      crossOriginIsolated: true,
      timerResolutionMs: 0.005,
      reducedMotion: false,
      nodeVersion: 'v22.0.0',
      platform: 'win32',
      viewport: {
        width: 540,
        height: 960,
        dpr: 1,
        mobile: false,
        backingWidth: 540,
        backingHeight: 960,
        textResolution: 1,
      },
    },
    gameplay: {
      outcome: 'victory',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'dumb',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261129,
      requestedSeed: 20261129,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 100,
      maxHp: 100,
      finalTide: 10,
      finalTick: 100,
      renderedFrames: 10,
      warmupFrames: 0,
      measuredFrames: 10,
      combatFrames: 10,
      kills: 20,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, 10, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: 100,
          hpStart: 100,
          hpEnd: 100,
          hpLost: 0,
          killsInTide: 20,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: 10,
          redlineFrames: 0,
          overheatedFrames: 0,
          throttleTierFrames: [0, 10, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 20 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: null,
    },
    difficultyGate: difficultyGate as unknown as PlaytestRunReport['difficultyGate'],
    performance: {
      wallDurationMs: 40,
      combatWallDurationMs: 40,
      screenshotPauseMs: 0,
      warmupFrames: 0,
      measuredFrames: 10,
      hitstopFrozenFrames: 0,
      hitstopFrozenFrameRatio: 0,
      effectiveFps: 250,
      combatEffectiveFps: 250,
      rafDtMs: { count: 9, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
      frameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
      combatRafDtMs: { count: 9, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
      combatFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
      simActiveCombatFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
      perfByTide: {
        '1': {
          combatFrames: 10,
          simActiveCombatFrames: 10,
          peakConcurrent: 4,
          frameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
          simActiveFrameWorkMs: { count: 10, min: 1, avg: 1, p50: 1, p95: 1, p99: 1, max: 1 },
        },
      },
      longTaskCount: 0,
      maxLongTaskMs: 0,
      bootLongTaskCount: 0,
      bootMaxLongTaskMs: 0,
      combatLongTaskCount: 0,
      combatMaxLongTaskMs: 0,
      combatLongTasks: [],
      heapSamplesMb: [20],
      heapTimeline: [{ frame: 10, usedMb: 20 }],
      heapPeakMb: 20,
      cdpJsHeapUsedMb: 20,
      cdpJsHeapTotalMb: 32,
      cdpPostGcStartMb: 18,
      cdpPostGcStartFrame: 0,
      cdpPostGcEndMb: 20,
      cdpPostGcEndFrame: 10,
      cdpRetainedDeltaMb: 2,
      cdpHeapTimeline: [
        { frame: 0, tide: 1, usedMb: 18 },
        { frame: 10, tide: 1, usedMb: 20 },
      ],
      heapSummarySource: 'cdp_timeline',
      heapSummary: { startMb: 18, peakMb: 20, endMb: 20, slopeMbPer1kFrames: 200 },
      cdpHeapSummary: { startMb: 18, peakMb: 20, endMb: 20, slopeMbPer1kFrames: 200 },
    },
    screenshots: [],
    consoleErrors: [],
  });

  it('[R104-4] rejects own NaN/non-finite/non-number, non-positive median/max, and inverted min/median/max across warning and summary formatters while preserving omitted-field prototype parity', () => {
    // 1. Exact audit repro: min=NaN, median=0, max=NaN with highVarianceWarning=false MUST NOT return null or print highVarianceWarning=false
    const nanZeroRepro = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        count: 3,
        min: Number.NaN,
        median: 0,
        max: Number.NaN,
        spreadRatio: 0.05,
        highVarianceWarning: false,
      },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const nanZeroWarn = formatComparableHighVarianceWarning(nanZeroRepro);
    expect(nanZeroWarn).not.toBeNull();
    expect(nanZeroWarn!).toContain('HIGH VARIANCE WARNING:');
    expect(nanZeroWarn!).toContain('invalid sample(s): p50(min=NaNms, median=0ms, max=NaNms)');
    expect(nanZeroWarn!).toContain('median=0ms <= 0ms');
    const nanZeroSummary = formatComparableMultiRunSpreadSummary(nanZeroRepro);
    expect(nanZeroSummary).not.toContain('highVarianceWarning=false');
    expect(nanZeroSummary).toContain('highVarianceWarning=true');

    // 2. Corrupted own min/median/max (NaN, +Infinity, string, null, own undefined, null-proto obj) with positive finite peers -> warning + <invalid>
    const invalidSampleCases: readonly [string, Record<string, unknown>, string][] = [
      ['min-NaN', makeCleanMetric({ min: Number.NaN }), 'p50(min=NaNms, median=1.6ms, max=1.7ms)'],
      ['median-NaN', makeCleanMetric({ median: Number.NaN }), 'p50(min=1.5ms, median=NaNms, max=1.7ms)'],
      ['max-NaN', makeCleanMetric({ max: Number.NaN }), 'p50(min=1.5ms, median=1.6ms, max=NaNms)'],
      ['min-posInf', makeCleanMetric({ min: Number.POSITIVE_INFINITY }), 'p50(min=Infinityms, median=1.6ms, max=1.7ms)'],
      ['max-posInf', makeCleanMetric({ max: Number.POSITIVE_INFINITY }), 'p50(min=1.5ms, median=1.6ms, max=Infinityms)'],
      ['min-string', makeCleanMetric({ min: 'bad' }), 'p50(min=badms, median=1.6ms, max=1.7ms)'],
      ['median-null', makeCleanMetric({ median: null }), 'p50(min=1.5ms, median=nullms, max=1.7ms)'],
      ['max-own-undefined', makeCleanMetric({ max: undefined }), 'p50(min=1.5ms, median=1.6ms, max=undefinedms)'],
      ['min-null-proto', makeCleanMetric({ min: Object.create(null) }), 'p50(min=[object]ms, median=1.6ms, max=1.7ms)'],
      // Inverted positive finite bounds
      ['max-lt-min', makeCleanMetric({ min: 5, median: 3, max: 1 }), 'p50(min=5ms, median=3ms, max=1ms)'],
      ['median-gt-max', makeCleanMetric({ min: 1, median: 10, max: 2 }), 'p50(min=1ms, median=10ms, max=2ms)'],
      ['median-lt-min', makeCleanMetric({ min: 5, median: 2, max: 10 }), 'p50(min=5ms, median=2ms, max=10ms)'],
      [
        'sparse-max-lt-min',
        { count: 3, min: 5, max: 1, spreadRatio: 0.05, highVarianceWarning: false },
        'p50(min=5ms, max=1ms)',
      ],
      [
        'sparse-median-gt-max',
        { count: 3, median: 10, max: 2, spreadRatio: 0.05, highVarianceWarning: false },
        'p50(median=10ms, max=2ms)',
      ],
    ];
    for (const [label, badSpread, expectedFragment] of invalidSampleCases) {
      const res = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: badSpread,
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const warn = formatComparableHighVarianceWarning(res);
      expect(warn, `case=${label} warning must not be null`).not.toBeNull();
      expect(warn!, `case=${label} warning must include invalid sample section`).toContain(
        `invalid sample(s): ${expectedFragment}`,
      );
      const summary = formatComparableMultiRunSpreadSummary(res);
      expect(summary, `case=${label} summary must not print highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );
      expect(summary, `case=${label} summary must print highVarianceWarning=<invalid>`).toContain(
        'highVarianceWarning=<invalid>',
      );
    }

    // 3. Non-positive own median / max (with positive min or omitted min) MUST fail closed without blaming min
    const nonPosMedianMaxCases: readonly [string, Record<string, unknown>, string][] = [
      ['median-neg', makeCleanMetric({ min: 1.5, median: -5, max: 2 }), 'median=-5ms <= 0ms'],
      ['median-zero', makeCleanMetric({ min: 1.5, median: 0, max: 2 }), 'median=0ms <= 0ms'],
      ['max-zero', makeCleanMetric({ min: 1.5, median: 1.5, max: 0 }), 'max=0ms <= 0ms'],
      ['max-negInf', makeCleanMetric({ min: 1.5, median: 1.5, max: Number.NEGATIVE_INFINITY }), 'max=-Infinityms <= 0ms'],
      [
        'omitted-min-median-zero',
        { count: 3, median: 0, max: 2, spreadRatio: 0.05, highVarianceWarning: false },
        'median=0ms <= 0ms',
      ],
    ];
    for (const [label, nonPosSpread, expectedNonPos] of nonPosMedianMaxCases) {
      const res = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: nonPosSpread,
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const warn = formatComparableHighVarianceWarning(res);
      expect(warn, `case=${label} warning must not be null`).not.toBeNull();
      expect(warn!, `case=${label} must report accurate non-positive bound`).toContain(expectedNonPos);
      expect(warn!, `case=${label} must not falsely report min <= 0ms`).not.toContain('min=1.5ms <= 0ms');
      const summary = formatComparableMultiRunSpreadSummary(res);
      expect(summary, `case=${label} summary must print highVarianceWarning=true`).toContain(
        'highVarianceWarning=true',
      );
    }

    // 4. Tail and simActive metrics propagate invalid sample bounds to warning and aggregate labels
    const badTailAndSim = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric(),
      simActiveSpread: makeCleanMetric({ min: 5, median: 3, max: 1 }),
      tailSpread: {
        p95: makeCleanMetric(),
        p99: makeCleanMetric({ median: Number.NaN }),
      },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const badTailAndSimWarn = formatComparableHighVarianceWarning(badTailAndSim);
    expect(badTailAndSimWarn).not.toBeNull();
    expect(badTailAndSimWarn!).toContain('simActive.p50(min=5ms, median=3ms, max=1ms)');
    expect(badTailAndSimWarn!).toContain('p99(min=1.5ms, median=NaNms, max=1.7ms)');
    const badTailAndSimSummary = formatComparableMultiRunSpreadSummary(badTailAndSim);
    expect(badTailAndSimSummary).toContain(
      'highVarianceWarning=<invalid> tailHighVarianceWarning=<invalid>',
    );

    // 4b. Flagged metric (highVarianceWarning=true) with corrupted sample bounds still emits invalid sample(s) and keeps highVarianceWarning=true
    const flaggedInvalidSample = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric({ min: Number.NaN, highVarianceWarning: true }),
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const flaggedInvalidWarn = formatComparableHighVarianceWarning(flaggedInvalidSample);
    expect(flaggedInvalidWarn).not.toBeNull();
    expect(flaggedInvalidWarn!).toContain('invalid sample(s): p50(min=NaNms, median=1.6ms, max=1.7ms)');
    expect(formatComparableMultiRunSpreadSummary(flaggedInvalidSample)).toContain(
      'highVarianceWarning=true tailHighVarianceWarning=false',
    );

    // 5. Prototype-pollution guard (including Object.prototype) & R108-3 partial-bounds fail-closed
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'min', { value: Number.NaN, configurable: true, writable: true });
    Object.defineProperty(objProto, 'median', { value: -5, configurable: true, writable: true });
    Object.defineProperty(objProto, 'max', { value: 'bad', configurable: true, writable: true });
    try {
      const completeOwnClean = {
        comparable: true,
        issues: [],
        spread: { count: 3, min: 1.9, median: 2, max: 2, spreadRatio: 0.05, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(completeOwnClean)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(completeOwnClean)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );
      const singleSampleClean = {
        comparable: true,
        issues: [],
        spread: { count: 1, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(singleSampleClean)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(singleSampleClean)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );
      // Partial-bounds metric omits own min: fails closed as min=<missing> without leaking Object.prototype.min=NaN
      const partialOwnOmittedMin = {
        comparable: true,
        issues: [],
        spread: { count: 3, median: 2, max: 2, spreadRatio: 0.05, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const partialOwnWarn = formatComparableHighVarianceWarning(partialOwnOmittedMin);
      expect(partialOwnWarn).not.toBeNull();
      expect(partialOwnWarn!).toContain('invalid sample(s): p50(min=<missing>, median=2ms, max=2ms)');
      expect(partialOwnWarn!).not.toContain('min=NaNms');
      expect(formatComparableMultiRunSpreadSummary(partialOwnOmittedMin)).toContain(
        'highVarianceWarning=<invalid> tailHighVarianceWarning=false',
      );
    } finally {
      delete objProto['min'];
      delete objProto['median'];
      delete objProto['max'];
    }
  });

  it('[R104-5] validates hpLostThroughTide10 integrity in formatRunSummary when difficultyGate.alarms.length > 0 without regressing valid alarms', () => {
    const alarmMsg = '[DIFFICULTY ALARM] dumb survived T10 with 0 damage';
    const invalidAlarmHpCases: readonly [string, Record<string, unknown>, string][] = [
      [
        'negative',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: -999,
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=-999',
      ],
      [
        'NaN',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: Number.NaN,
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=NaN',
      ],
      [
        'Infinity',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: Number.POSITIVE_INFINITY,
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=Infinity',
      ],
      [
        'null',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: null,
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=n/a',
      ],
      [
        'own-undefined',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: undefined,
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=n/a',
      ],
      [
        'omitted',
        {
          evaluated: true,
          passed: false,
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=n/a',
      ],
      [
        'string',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: '10',
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=10',
      ],
      [
        'null-proto-obj',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: Object.create(null),
          alarms: [{ message: alarmMsg }],
        },
        'invalid hpLostThroughTide10=[object]',
      ],
      [
        'inherited-proto',
        Object.assign(Object.create({ hpLostThroughTide10: 0 }) as Record<string, unknown>, {
          evaluated: true,
          passed: false,
          alarms: [{ message: alarmMsg }],
        }),
        'invalid hpLostThroughTide10=n/a',
      ],
    ];

    for (const [label, gate, expectedReason] of invalidAlarmHpCases) {
      const out = formatRunSummary(`R104-5-${label}`, makeR104SummaryReport(gate));
      const lines = out.split('\n');
      const invalidIdx = lines.findIndex(
        (l) =>
          l.includes('difficultyGate: <invalid>') &&
          l.includes(`inconsistent: evaluated=true with ${expectedReason}`),
      );
      const alarmIdx = lines.indexOf(`  ${alarmMsg}`);
      expect(invalidIdx, `case=${label} must prepend invalid hpLostThroughTide10 diagnostic`).toBeGreaterThan(-1);
      expect(alarmIdx, `case=${label} must still render alarm line after diagnostic`).toBeGreaterThan(invalidIdx);
    }

    // Global Object.prototype.hpLostThroughTide10 pollution MUST NOT bypass alarm-branch validation
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'hpLostThroughTide10', {
      value: 0,
      configurable: true,
      writable: true,
    });
    try {
      const protoPollutedOut = formatRunSummary(
        'R104-5-GlobalProto',
        makeR104SummaryReport({
          evaluated: true,
          passed: false,
          alarms: [{ message: alarmMsg }],
        }),
      );
      expect(protoPollutedOut).toContain(
        'difficultyGate: <invalid> (inconsistent: evaluated=true with invalid hpLostThroughTide10=n/a)',
      );
      expect(protoPollutedOut).toContain(`  ${alarmMsg}`);
    } finally {
      delete objProto['hpLostThroughTide10'];
    }

    // Multiple alarms + malformed alarm with invalid hpLostThroughTide10 keeps every alarm line after the diagnostic
    const multiAlarmInvalidHp = formatRunSummary(
      'R104-5-MultiAlarm',
      makeR104SummaryReport({
        evaluated: true,
        passed: false,
        hpLostThroughTide10: -5,
        alarms: [{ message: alarmMsg }, { message: '   ' }, { message: '[DIFFICULTY ALARM] second alarm' }],
      }),
    );
    const multiLines = multiAlarmInvalidHp.split('\n');
    const multiInvalidIdx = multiLines.indexOf(
      '  difficultyGate: <invalid> (inconsistent: evaluated=true with invalid hpLostThroughTide10=-5)',
    );
    expect(multiInvalidIdx).toBeGreaterThan(-1);
    expect(multiLines.slice(multiInvalidIdx + 1, multiInvalidIdx + 4)).toEqual([
      `  ${alarmMsg}`,
      '  <invalid>',
      '  [DIFFICULTY ALARM] second alarm',
    ]);

    // Positive controls: valid hpLostThroughTide10 (0 or positive finite) prints alarm cleanly without <invalid>
    for (const validHp of [0, 12.5]) {
      const validOut = formatRunSummary(
        `R104-5-Valid-${validHp}`,
        makeR104SummaryReport({
          evaluated: true,
          passed: false,
          hpLostThroughTide10: validHp,
          alarms: [{ message: alarmMsg }],
        }),
      );
      expect(validOut).toContain(`  ${alarmMsg}`);
      expect(validOut).not.toContain('difficultyGate: <invalid>');
    }
  });
});

describe('[R105-5] Threshold invalidity warning parity, symmetric flagged invalid-ratio reporting, and stats.ts auto-lift override parity', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const makeCleanMetric = (
    overrides?: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> => {
    const hasExplicitBounds =
      overrides !== undefined &&
      ('min' in overrides || 'median' in overrides || 'max' in overrides);
    const rawRatio =
      overrides !== undefined && 'spreadRatio' in overrides ? overrides['spreadRatio'] : 0.05;
    const consistentBounds =
      !hasExplicitBounds &&
      typeof rawRatio === 'number' &&
      Number.isFinite(rawRatio) &&
      rawRatio >= 0
        ? { min: 1.5, median: 1.5, max: Number((1.5 * (1 + rawRatio)).toFixed(4)) }
        : { min: 1.5, median: 1.6, max: 1.7 };
    return {
      count: 3,
      ...consistentBounds,
      spreadRatio: 0.05,
      highVarianceWarning: false,
      ...overrides,
    };
  };

  const makeComparableReport = (
    p50: number,
    p95: number,
    p99: number,
  ): PlaytestRunReport => {
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: 'defeat',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'dumb',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261129,
      requestedSeed: 20261129,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 0,
      maxHp: 100,
      finalTide: 1,
      finalTick: 10,
      renderedFrames: 10,
      warmupFrames: 0,
      measuredFrames: 10,
      combatFrames: 10,
      kills: 2,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, 10, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: 10,
          hpStart: 100,
          hpEnd: 0,
          hpLost: 100,
          killsInTide: 2,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: 10,
          redlineFrames: 0,
          overheatedFrames: 0,
          throttleTierFrames: [0, 10, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 2 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: {
        tick: 10,
        tide: 1,
        turretOverheated: false,
        turretHeatRatio: 0.3,
        throttleTier: 1,
        activeAsherCount: 2,
        reserveCount: 0,
        activeByKind: { crawler: 2 },
        nearDefenseLineTop5: [],
        bossAlive: false,
        bossDisplayName: null,
        bossFormIndex: 0,
        bossHpRatio: null,
      },
    };
    const cfw = { count: 10, min: 1, avg: p50, p50, p95, p99, max: p99 + 0.2 };
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261129',
      mode: 'normal',
      policy: 'dumb',
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: 'dumb',
        policyVersion: 'dumb-v1',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        viewport: {
          width: 540,
          height: 960,
          dpr: 1,
          mobile: false,
          backingWidth: 540,
          backingHeight: 960,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
      performance: {
        wallDurationMs: 80,
        combatWallDurationMs: 80,
        screenshotPauseMs: 0,
        warmupFrames: 0,
        measuredFrames: 10,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 125,
        combatEffectiveFps: 125,
        rafDtMs: { count: 9, min: 8, avg: 8, p50: 8, p95: 8, p99: 8, max: 8 },
        frameWorkMs: cfw,
        combatRafDtMs: { count: 9, min: 8, avg: 8, p50: 8, p95: 8, p99: 8, max: 8 },
        combatFrameWorkMs: cfw,
        simActiveCombatFrameWorkMs: cfw,
        perfByTide: {
          '1': {
            combatFrames: 10,
            simActiveCombatFrames: 10,
            peakConcurrent: 4,
            frameWorkMs: cfw,
            simActiveFrameWorkMs: cfw,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: 10,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: 10, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
      },
      screenshots: [],
      consoleErrors: [],
    };
  };

  it('[R105-5.1] never returns null from formatComparableHighVarianceWarning when result.thresholds or caller override is corrupted/inverted even with spreadRatio <= 15%', () => {
    const corruptedOwnCases: readonly [string, unknown][] = [
      ['inverted-p95-lt-p50', { p50: 0.2, p95: 0.1, p99: 0.35 }],
      ['inverted-p99-lt-p95', { p50: 0.15, p95: 0.4, p99: 0.2 }],
      ['nan-p50', { p50: Number.NaN, p95: 0.25, p99: 0.35 }],
      ['zero-p50', { p50: 0, p95: 0.25, p99: 0.35 }],
      ['neg-p95', { p50: 0.15, p95: -0.25, p99: 0.35 }],
      ['inf-p99', { p50: 0.15, p95: 0.25, p99: Number.POSITIVE_INFINITY }],
      ['null', null],
      ['own-undefined', undefined],
      ['empty-obj', {}],
      ['string', 'corrupt'],
    ];
    for (const [label, badThresholds] of corruptedOwnCases) {
      const cleanSpreadBadThresholds = {
        comparable: true,
        issues: [],
        thresholds: badThresholds,
        spread: makeCleanMetric({ spreadRatio: 0.05 }),
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const warn = formatComparableHighVarianceWarning(cleanSpreadBadThresholds);
      expect(warn, `corrupted result.thresholds=${label} must never return null`).not.toBeNull();
      expect(warn!, `corrupted result.thresholds=${label} must report thresholds=<invalid>`).toContain(
        'invalid flag(s): thresholds=<invalid>',
      );
      expect(formatComparableMultiRunSpreadSummary(cleanSpreadBadThresholds)).toContain(
        'thresholds=<invalid:fallback-defaults>',
      );
    }

    // Invalid caller overrides with clean spreadRatio <= 15% MUST NOT return null
    const cleanDefault = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric({ spreadRatio: 0.05 }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;

    const invalidOverrideCalls: readonly [
      string,
      number | undefined,
      Parameters<typeof formatComparableHighVarianceWarning>[2],
    ][] = [
      ['warn-NaN', Number.NaN, undefined],
      ['warn-zero', 0, undefined],
      ['warn-neg', -0.1, undefined],
      ['warn-posInf', Number.POSITIVE_INFINITY, undefined],
      ['warn-negInf', Number.NEGATIVE_INFINITY, undefined],
      ['opts-null', undefined, null as unknown as Parameters<typeof formatComparableHighVarianceWarning>[2]],
      ['opts-array', undefined, [] as unknown as Parameters<typeof formatComparableHighVarianceWarning>[2]],
      ['opts-string', undefined, 'bad' as unknown as Parameters<typeof formatComparableHighVarianceWarning>[2]],
      ['opt-p95-NaN', undefined, { tailP95WarnThresholdRatio: Number.NaN }],
      ['opt-p95-zero', undefined, { tailP95WarnThresholdRatio: 0 }],
      ['opt-p99-neg', undefined, { tailP99WarnThresholdRatio: -0.2 }],
      ['inverted-p50-p95', 0.2, { tailP95WarnThresholdRatio: 0.1 }],
      ['inverted-p95-p99', undefined, { tailP95WarnThresholdRatio: 0.4, tailP99WarnThresholdRatio: 0.3 }],
      ['inverted-p95-lt-stored-p50', undefined, { tailP95WarnThresholdRatio: 0.1 }],
      ['inverted-p99-lt-stored-p95', undefined, { tailP99WarnThresholdRatio: 0.2 }],
      ['inverted-p99-lt-lifted-p95', 0.4, { tailP99WarnThresholdRatio: 0.35 }],
    ];
    for (const [label, warnArg, optsArg] of invalidOverrideCalls) {
      const warn = formatComparableHighVarianceWarning(cleanDefault, warnArg, optsArg);
      expect(warn, `invalid override=${label} must never return null`).not.toBeNull();
      expect(warn!, `invalid override=${label} must report override=<invalid>`).toContain(
        'invalid flag(s): override=<invalid>',
      );
      expect(formatComparableMultiRunSpreadSummary(cleanDefault, warnArg, optsArg)).toContain(
        'thresholds=<invalid:fallback-defaults>',
      );
    }

    // Both corrupted result.thresholds AND invalid caller override report both invalid markers
    const bothInvalidRes = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.2, p95: 0.1, p99: 0.35 },
      spread: makeCleanMetric({ spreadRatio: 0.05 }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const bothInvalidWarn = formatComparableHighVarianceWarning(bothInvalidRes, -0.5);
    expect(bothInvalidWarn).not.toBeNull();
    expect(bothInvalidWarn!).toContain('thresholds=<invalid>');
    expect(bothInvalidWarn!).toContain('override=<invalid>');
    expect(formatComparableMultiRunSpreadSummary(bothInvalidRes, -0.5)).toContain(
      'thresholds=<invalid:fallback-defaults>',
    );

    // Corrupted stored thresholds + valid caller override still flags thresholds=<invalid> without blaming override
    const corruptedStoredValidOverrideWarn = formatComparableHighVarianceWarning(
      bothInvalidRes,
      0.3,
    );
    expect(corruptedStoredValidOverrideWarn).not.toBeNull();
    expect(corruptedStoredValidOverrideWarn!).toContain('thresholds=<invalid>');
    expect(corruptedStoredValidOverrideWarn!).not.toContain('override=<invalid>');
    expect(formatComparableMultiRunSpreadSummary(bothInvalidRes, 0.3)).toContain(
      'thresholds=p50:30%/p95:30%/p99:35% (storedThresholds=<invalid>)',
    );

    // Prototype-inherited corrupted thresholds MUST be ignored so clean legacy results still return null
    const protoBadThresholds = Object.assign(
      Object.create({ thresholds: { p50: 0.2, p95: 0.1, p99: 0.35 } }) as Record<string, unknown>,
      {
        comparable: true,
        issues: [],
        spread: makeCleanMetric({ spreadRatio: 0.05 }),
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      },
    ) as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(protoBadThresholds)).toBeNull();
  });

  it('[R105-5.2] reports corrupted spreadRatio and sample bounds symmetrically when highVarianceWarning=true alongside other flagged metrics', () => {
    const invalidRatios: readonly [string, unknown, string][] = [
      ['NaN', Number.NaN, 'NaN'],
      ['negative', -0.5, '-0.5'],
      ['negInf', Number.NEGATIVE_INFINITY, '-Infinity'],
      ['string', 'corrupt', 'corrupt'],
      ['null', null, 'null'],
      ['own-undefined', undefined, 'undefined'],
      ['null-proto-obj', Object.create(null), '[object]'],
    ];

    for (const [label, badRatio, rendered] of invalidRatios) {
      // Paired with another genuinely exceeded metric (p95=35% > 25%) -> corrupted flagged p50 MUST NOT be silently dropped
      const pairedRes = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: makeCleanMetric({ spreadRatio: badRatio, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: true,
        tailSpread: {
          p95: makeCleanMetric({ spreadRatio: 0.35, highVarianceWarning: true }),
          p99: makeCleanMetric({ spreadRatio: 0.05, highVarianceWarning: false }),
        },
      } as unknown as SpreadInput;
      const pairedWarn = formatComparableHighVarianceWarning(pairedRes);
      expect(pairedWarn, `paired flagged invalid ratio=${label} must not be null`).not.toBeNull();
      expect(pairedWarn!).toContain('p95=35.0% (> 25%)');
      expect(pairedWarn!, `paired flagged invalid ratio=${label} must NOT omit p50`).toContain(
        `invalid ratio(s): p50(spreadRatio=<invalid> (got ${rendered}))`,
      );
      expect(pairedWarn!).not.toContain('p50=n/a');
      expect(pairedWarn!).not.toContain('p50=-Infinity');

      // Standalone flagged metric with invalid ratio -> emits invalid ratio(s) directly (never null, never (> 15%))
      const soloRes = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: makeCleanMetric({ spreadRatio: badRatio, highVarianceWarning: true }),
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const soloWarn = formatComparableHighVarianceWarning(soloRes);
      expect(soloWarn, `solo flagged invalid ratio=${label} must not be null`).not.toBeNull();
      expect(soloWarn!).toContain(`invalid ratio(s): p50(spreadRatio=<invalid> (got ${rendered}))`);
      expect(soloWarn!).not.toContain('(> 15%)');
    }

    // Tail / simActive flagged metrics with invalid ratio + invalid sample bounds alongside exceeded p50 are never omitted
    const combinedFlaggedRes = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric({ spreadRatio: 0.22, highVarianceWarning: true }),
      simActiveSpread: makeCleanMetric({ min: 5, median: 3, max: 1, spreadRatio: -0.25, highVarianceWarning: true }),
      tailSpread: {
        p95: makeCleanMetric({ min: 0, median: 1.5, max: 1.5, spreadRatio: -0.5, highVarianceWarning: true }),
        p99: makeCleanMetric({ min: Number.NaN, median: 1.6, max: 1.7, spreadRatio: 0.05, highVarianceWarning: true }),
      },
      simActiveTailSpread: {
        p95: makeCleanMetric({ spreadRatio: 0.05, highVarianceWarning: false }),
        p99: makeCleanMetric({ spreadRatio: Number.NaN, highVarianceWarning: true }),
      },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const combinedWarn = formatComparableHighVarianceWarning(combinedFlaggedRes);
    expect(combinedWarn).not.toBeNull();
    expect(combinedWarn!).toContain('p50=22.0% (> 15%)');
    expect(combinedWarn!).toContain('non-positive sample(s): p95(min=0ms <= 0ms, spreadRatio=-50.0%)');
    expect(combinedWarn!).toContain('simActive.p50(min=5ms, median=3ms, max=1ms)');
    expect(combinedWarn!).toContain('p99(min=NaNms, median=1.6ms, max=1.7ms)');
    expect(combinedWarn!).toContain('simActive.p50(spreadRatio=<invalid> (got -0.25))');
    expect(combinedWarn!).toContain('p95(spreadRatio=<invalid> (got -0.5))');
    expect(combinedWarn!).toContain('simActive.p99(spreadRatio=<invalid> (got NaN))');

    // Symmetric unflagged branch: non-positive sample AND invalid ratio on the same unflagged metric reports both
    const unflaggedNonPosAndBadRatio = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric({ min: 0, median: 1.5, max: 1.5, spreadRatio: -0.5, highVarianceWarning: false }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const unflaggedWarn = formatComparableHighVarianceWarning(unflaggedNonPosAndBadRatio);
    expect(unflaggedWarn).not.toBeNull();
    expect(unflaggedWarn!).toContain('min=0ms <= 0ms');
    expect(unflaggedWarn!).toContain('p50(spreadRatio=<invalid> (got -0.5), highVarianceWarning=false)');

    // Prototype-inherited invalid spreadRatio on a partial-bounds flagged metric (no own min/spreadRatio) MUST report missing own fields without leaking inherited NaN from prototype
    const protoBadRatioSparse = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: Object.assign(
        Object.create({ spreadRatio: Number.NaN }) as Record<string, unknown>,
        { count: 3, median: 1.6, max: 1.7, highVarianceWarning: true },
      ),
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
      tailSpread: {
        p95: makeCleanMetric({ spreadRatio: 0.35, highVarianceWarning: true }),
        p99: makeCleanMetric({ spreadRatio: 0.05, highVarianceWarning: false }),
      },
    } as unknown as SpreadInput;
    const protoBadRatioSparseWarn = formatComparableHighVarianceWarning(protoBadRatioSparse);
    expect(protoBadRatioSparseWarn).not.toBeNull();
    expect(protoBadRatioSparseWarn!).toContain('p95=35.0% (> 25%)');
    expect(protoBadRatioSparseWarn!).toContain(
      'invalid sample(s): p50(min=<missing>, median=1.6ms, max=1.7ms)',
    );
    expect(protoBadRatioSparseWarn!).toContain(
      'invalid ratio(s): p50(spreadRatio=<missing>, derived>=6.2%)',
    );
    expect(protoBadRatioSparseWarn!).not.toContain('got NaN');

    // When all three own bounds (min/median/max) ARE present and own spreadRatio is omitted (with inherited NaN on prototype),
    // report missing own spreadRatio without leaking inherited NaN from prototype
    const protoBadRatioFullBounds = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: Object.assign(
        Object.create({ spreadRatio: Number.NaN }) as Record<string, unknown>,
        { count: 3, min: 1.5, median: 1.6, max: 1.7, highVarianceWarning: true },
      ),
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
      tailSpread: {
        p95: makeCleanMetric({ spreadRatio: 0.35, highVarianceWarning: true }),
        p99: makeCleanMetric({ spreadRatio: 0.05, highVarianceWarning: false }),
      },
    } as unknown as SpreadInput;
    const protoBadRatioFullWarn = formatComparableHighVarianceWarning(protoBadRatioFullBounds);
    expect(protoBadRatioFullWarn).not.toBeNull();
    expect(protoBadRatioFullWarn!).toContain('p95=35.0% (> 25%)');
    expect(protoBadRatioFullWarn!).toContain(
      'invalid ratio(s): p50(spreadRatio=<missing>, derived=12.5%)',
    );
    expect(protoBadRatioFullWarn!).not.toContain('got NaN');
  });

  it('[R105-5.3] auto-lifts omitted p95/p99 caller overrides against stored result.thresholds identically to resolveComparableSpreadThresholds while rejecting explicitly inverted overrides', () => {
    // End-to-end result produced by evaluateComparableMultiRunSpread (carries own thresholds: {0.15, 0.25, 0.35})
    // Spreads: p50 = (2.56 - 2.00) / 2.00 = 28%, p95 = (3.84 - 3.00) / 3.00 = 28%, p99 = (5.28 - 4.00) / 4.00 = 32%
    const rBase = makeComparableReport(2.0, 3.0, 4.0);
    const rSpread28 = makeComparableReport(2.56, 3.84, 5.28);
    const evaluatedDefault = evaluateComparableMultiRunSpread([rBase, rBase, rSpread28]);
    expect(evaluatedDefault.comparable).toBe(true);
    expect(evaluatedDefault.thresholds).toEqual({ p50: 0.15, p95: 0.25, p99: 0.35 });

    // 1. Explicit p50=0.30 only (without tail options) MUST auto-lift to {0.30, 0.30, 0.35}, NOT reject as override=<invalid>
    const lifted30Summary = formatComparableMultiRunSpreadSummary(evaluatedDefault, 0.3);
    expect(lifted30Summary).toContain('thresholds=p50:30%/p95:30%/p99:35%');
    expect(lifted30Summary).not.toContain('invalid');
    expect(lifted30Summary).not.toContain('fallback-defaults');
    const lifted30Warn = formatComparableHighVarianceWarning(evaluatedDefault, 0.3);
    expect(lifted30Warn).not.toBeNull();
    // Spread ratios (28%, 28%, 32%) are below lifted {30%, 30%, 35%}, so flagged metrics appear under flagged metric(s), NOT > 15% and NOT override=<invalid>
    expect(lifted30Warn!).toContain('flagged metric(s):');
    expect(lifted30Warn!).not.toContain('override=<invalid>');
    expect(lifted30Warn!).not.toContain('(> 15%)');
    expect(lifted30Warn!).not.toContain('(> 25%)');

    // Clean unflagged result with stored {0.15, 0.25, 0.35} and spreads 28%/28%/32% + caller override warnThresholdRatio=0.30 -> null warning & clean summary
    const storedDefaultSpread28 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric({ spreadRatio: 0.28, highVarianceWarning: false }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeCleanMetric({ spreadRatio: 0.28, highVarianceWarning: false }),
        p99: makeCleanMetric({ spreadRatio: 0.32, highVarianceWarning: false }),
      },
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(storedDefaultSpread28, 0.3)).toBeNull();
    const clean30Summary = formatComparableMultiRunSpreadSummary(storedDefaultSpread28, 0.3);
    expect(clean30Summary).toContain('highVarianceWarning=false tailHighVarianceWarning=false');
    expect(clean30Summary).toContain('thresholds=p50:30%/p95:30%/p99:35%');
    expect(clean30Summary).not.toContain('invalid');

    // Explicit undefined options fields behave identically to omitted options fields
    expect(
      formatComparableHighVarianceWarning(storedDefaultSpread28, 0.3, {
        tailP95WarnThresholdRatio: undefined,
        tailP99WarnThresholdRatio: undefined,
      }),
    ).toBeNull();
    expect(
      formatComparableMultiRunSpreadSummary(storedDefaultSpread28, 0.3, {
        tailP95WarnThresholdRatio: undefined,
        tailP99WarnThresholdRatio: undefined,
      }),
    ).toContain('thresholds=p50:30%/p95:30%/p99:35%');

    // 2. Explicit p50=0.45 (> stored p95=0.25 and > stored p99=0.35) auto-lifts BOTH p95 and p99 to 0.45
    const storedDefaultSpread40 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric({ spreadRatio: 0.4, highVarianceWarning: false }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeCleanMetric({ spreadRatio: 0.42, highVarianceWarning: false }),
        p99: makeCleanMetric({ spreadRatio: 0.44, highVarianceWarning: false }),
      },
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(storedDefaultSpread40, 0.45)).toBeNull();
    const lifted45Summary = formatComparableMultiRunSpreadSummary(storedDefaultSpread40, 0.45);
    expect(lifted45Summary).toContain('highVarianceWarning=false tailHighVarianceWarning=false');
    expect(lifted45Summary).toContain('thresholds=p50:45%/p95:45%/p99:45%');

    // Exceeding the auto-lifted threshold (p95=32% > auto-lifted 30%) STILL triggers warning against 30%
    const storedDefaultP95OverLifted = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: makeCleanMetric({ spreadRatio: 0.28, highVarianceWarning: false }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeCleanMetric({ spreadRatio: 0.32, highVarianceWarning: false }),
        p99: makeCleanMetric({ spreadRatio: 0.34, highVarianceWarning: false }),
      },
    } as unknown as SpreadInput;
    const overLiftedWarn = formatComparableHighVarianceWarning(storedDefaultP95OverLifted, 0.3);
    expect(overLiftedWarn).not.toBeNull();
    expect(overLiftedWarn!).toContain('p95(spreadRatio=32.0% > 30%');
    expect(overLiftedWarn!).not.toContain('override=<invalid>');

    // 3. Explicit p50 + p95 only -> auto-lifts omitted p99 to Math.max(p50, p95, base.p99)
    const liftedP50P95Summary = formatComparableMultiRunSpreadSummary(
      storedDefaultSpread40,
      0.2,
      { tailP95WarnThresholdRatio: 0.45 },
    );
    expect(liftedP50P95Summary).toContain('thresholds=p50:20%/p95:45%/p99:45%');
    expect(liftedP50P95Summary).toContain('highVarianceWarning=true tailHighVarianceWarning=false');

    // 4. Explicit p95 only (> stored p99) -> preserves stored p50 and auto-lifts omitted p99
    const liftedP95OnlySummary = formatComparableMultiRunSpreadSummary(
      storedDefaultSpread40,
      undefined,
      { tailP95WarnThresholdRatio: 0.45 },
    );
    expect(liftedP95OnlySummary).toContain('thresholds=p50:15%/p95:45%/p99:45%');
    expect(liftedP95OnlySummary).toContain('highVarianceWarning=true tailHighVarianceWarning=false');

    // 5. Explicit p99 only (>= stored p95) -> preserves stored p50 and p95
    const p99OnlySummary = formatComparableMultiRunSpreadSummary(
      storedDefaultSpread28,
      undefined,
      { tailP99WarnThresholdRatio: 0.5 },
    );
    expect(p99OnlySummary).toContain('thresholds=p50:15%/p95:25%/p99:50%');
    expect(p99OnlySummary).toContain('highVarianceWarning=true tailHighVarianceWarning=true');

    // 6. Explicit p50 + p99 only (p99 >= auto-lifted p95) -> auto-lifts omitted p95
    const p50P99Summary = formatComparableMultiRunSpreadSummary(storedDefaultSpread28, 0.3, {
      tailP99WarnThresholdRatio: 0.5,
    });
    expect(p50P99Summary).toContain('thresholds=p50:30%/p95:30%/p99:50%');
    expect(p50P99Summary).toContain('highVarianceWarning=false tailHighVarianceWarning=false');
    expect(
      formatComparableHighVarianceWarning(storedDefaultSpread28, 0.3, {
        tailP99WarnThresholdRatio: 0.5,
      }),
    ).toBeNull();

    // 7. Tight stored custom thresholds {0.05, 0.10, 0.15} auto-lift omitted tails cleanly
    const tightStored = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.05, p95: 0.1, p99: 0.15 },
      spread: makeCleanMetric({ spreadRatio: 0.11, highVarianceWarning: false }),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
      tailSpread: {
        p95: makeCleanMetric({ spreadRatio: 0.11, highVarianceWarning: false }),
        p99: makeCleanMetric({ spreadRatio: 0.14, highVarianceWarning: false }),
      },
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(tightStored, 0.12)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(tightStored, 0.12)).toContain(
      'thresholds=p50:12%/p95:12%/p99:15%',
    );
    expect(formatComparableMultiRunSpreadSummary(tightStored, 0.2)).toContain(
      'thresholds=p50:20%/p95:20%/p99:20%',
    );
    expect(
      formatComparableMultiRunSpreadSummary(tightStored, undefined, {
        tailP95WarnThresholdRatio: 0.2,
      }),
    ).toContain('thresholds=p50:5%/p95:20%/p99:20%');

    // 8. Explicitly inverted caller overrides MUST STILL be rejected against both default and tight stored thresholds
    const invertedAgainstTightWarn = formatComparableHighVarianceWarning(tightStored, 0.2, {
      tailP95WarnThresholdRatio: 0.1,
    });
    expect(invertedAgainstTightWarn).not.toBeNull();
    expect(invertedAgainstTightWarn!).toContain('p50(spreadRatio=11.0% > 5%');
    expect(invertedAgainstTightWarn!).toContain('override=<invalid>');
    expect(
      formatComparableMultiRunSpreadSummary(tightStored, 0.2, { tailP95WarnThresholdRatio: 0.1 }),
    ).toContain('thresholds=p50:5%/p95:10%/p99:15% (override=<invalid>)');

    const invertedP95P99Warn = formatComparableHighVarianceWarning(
      storedDefaultSpread28,
      undefined,
      { tailP95WarnThresholdRatio: 0.4, tailP99WarnThresholdRatio: 0.3 },
    );
    expect(invertedP95P99Warn).not.toBeNull();
    expect(invertedP95P99Warn!).toContain('p50(spreadRatio=28.0% > 15%');
    expect(invertedP95P99Warn!).toContain('override=<invalid>');
    expect(
      formatComparableMultiRunSpreadSummary(storedDefaultSpread28, undefined, {
        tailP95WarnThresholdRatio: 0.4,
        tailP99WarnThresholdRatio: 0.3,
      }),
    ).toContain('thresholds=<invalid:fallback-defaults>');

    // 9. Prototype-polluted Object.prototype tail thresholds cannot poison auto-lift for warnThresholdRatio=0.30
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'tailP95WarnThresholdRatio', {
      value: 0.05,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(objProto, 'tailP99WarnThresholdRatio', {
      value: 0.05,
      configurable: true,
      writable: true,
    });
    try {
      expect(formatComparableHighVarianceWarning(storedDefaultSpread28, 0.3, {})).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(storedDefaultSpread28, 0.3, {})).toContain(
        'thresholds=p50:30%/p95:30%/p99:35%',
      );
    } finally {
      delete objProto['tailP95WarnThresholdRatio'];
      delete objProto['tailP99WarnThresholdRatio'];
    }
  });
});

describe('[R106-2 / R106-3] formatRunSummary #99 missing-timeline difficultyGate parity and inspectMetricSpread (max-min)/median contradiction & missing spreadRatio closure', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const makeTideEntry = (
    tide: number,
    hpStart: number,
    hpEnd: number,
    hpLost: number,
  ): PlaytestRunReport['gameplay']['tideTimeline'][number] => ({
    tide,
    startTick: (tide - 1) * 100 + 1,
    endTick: tide * 100,
    hpStart,
    hpEnd,
    hpLost,
    killsInTide: 10,
    overheatsInTide: 0,
    peakConcurrent: 4,
    combatFrames: 10,
    redlineFrames: 0,
    overheatedFrames: 0,
    throttleTierFrames: [0, 10, 0, 0] as const,
  });

  const makeR106RunReport = (overrides?: {
    readonly mode?: PlaytestRunReport['mode'];
    readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
    readonly difficultyGate?: Record<string, unknown>;
    readonly p50?: number;
    readonly p95?: number;
    readonly p99?: number;
  }): PlaytestRunReport => {
    const mode = overrides?.mode ?? 'normal';
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: 'defeat',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'dumb',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261129,
      requestedSeed: 20261129,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 0,
      maxHp: 120,
      finalTide: 12,
      finalTick: 1200,
      renderedFrames: 100,
      warmupFrames: 0,
      measuredFrames: 100,
      combatFrames: 100,
      kills: 200,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, 100, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 200 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: null,
      ...overrides?.gameplay,
    };
    const p50 = overrides?.p50 ?? 1.5;
    const p95 = overrides?.p95 ?? 2.5;
    const p99 = overrides?.p99 ?? 3.5;
    const cfw = { count: 100, min: 1.0, avg: p50, p50, p95, p99, max: p99 + 0.5 };
    const computedGate = evaluateDifficultyGate(gameplay, mode);
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261129',
      mode,
      policy: gameplay.policy,
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: gameplay.startTide,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: gameplay.policy,
        policyVersion: gameplay.policy === 'dumb' ? 'dumb-v1' : 'tactical-v1',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        viewport: {
          width: 540,
          height: 960,
          dpr: 1,
          mobile: false,
          backingWidth: 540,
          backingHeight: 960,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: (overrides?.difficultyGate ??
        computedGate) as unknown as PlaytestRunReport['difficultyGate'],
      performance: {
        wallDurationMs: 400,
        combatWallDurationMs: 400,
        screenshotPauseMs: 0,
        warmupFrames: gameplay.warmupFrames,
        measuredFrames: gameplay.measuredFrames,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs: { count: 99, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
        frameWorkMs: cfw,
        combatRafDtMs: { count: 99, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
        combatFrameWorkMs: cfw,
        simActiveCombatFrameWorkMs: cfw,
        perfByTide: {
          '1': {
            combatFrames: 100,
            simActiveCombatFrames: 100,
            peakConcurrent: 4,
            frameWorkMs: cfw,
            simActiveFrameWorkMs: cfw,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: 100,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: 100, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 100, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 100, usedMb: 20 },
        ]),
      },
      screenshots: [],
      consoleErrors: [],
    };
  };

  const makeConsistentMetric = (
    min: number,
    median: number,
    max: number,
    highVarianceWarning = false,
  ): Record<string, unknown> => ({
    count: 3,
    min,
    median,
    max,
    spreadRatio: Number(((max - min) / median).toFixed(4)),
    highVarianceWarning,
  });

  it('[R106-2] accepts genuine #99 missing-T1..T10 evaluateDifficultyGate null hpLostThroughTide10 cleanly in formatRunSummary while still failing closed on forged null with T1..T10 entries or mismatched context', () => {
    // 1. Round-trip evaluateDifficultyGate -> validateDifficultyGateIntegrity -> formatRunSummary on genuine #99 missing T1..T10 cases
    const genuineMissingTimelineCases: readonly [
      string,
      Partial<PlaytestRunReport['gameplay']>,
      readonly string[],
    ][] = [
      ['empty-timeline-t12-defeat', { finalTide: 12, outcome: 'defeat', tideTimeline: [] }, ['dumb_no_damage_past_t10']],
      [
        't11-t12-only-timeline',
        {
          finalTide: 12,
          outcome: 'defeat',
          tideTimeline: [makeTideEntry(11, 120, 60, 60), makeTideEntry(12, 60, 0, 60)],
        },
        ['dumb_no_damage_past_t10'],
      ],
      [
        'empty-timeline-t10-victory',
        { finalTide: 10, outcome: 'victory', finalHp: 120, tideTimeline: [] },
        ['dumb_no_damage_past_t10', 'dumb_cleared_t20'],
      ],
      ['empty-timeline-t10-defeat', { finalTide: 10, outcome: 'defeat', tideTimeline: [] }, ['dumb_zero_damage_t1_t9']],
      [
        'empty-timeline-t16-defeat',
        { finalTide: 16, outcome: 'defeat', tideTimeline: [] },
        ['dumb_no_damage_past_t10', 'dumb_cleared_t15'],
      ],
      [
        'empty-timeline-t20-victory',
        { finalTide: 20, outcome: 'victory', finalHp: 120, tideTimeline: [] },
        ['dumb_no_damage_past_t10', 'dumb_cleared_t20'],
      ],
      [
        't11-only-plus-corrupt-non-plain-entry',
        {
          finalTide: 12,
          outcome: 'defeat',
          tideTimeline: [
            makeTideEntry(11, 120, 60, 60),
            new Date() as unknown as PlaytestRunReport['gameplay']['tideTimeline'][number],
          ],
        },
        ['dumb_no_damage_past_t10'],
      ],
    ];

    for (const [label, gameplayOverride, expectedCodes] of genuineMissingTimelineCases) {
      const report = makeR106RunReport({ gameplay: gameplayOverride });
      expect(report.difficultyGate.evaluated, `${label} must be evaluated=true`).toBe(true);
      expect(report.difficultyGate.passed, `${label} must fail closed`).toBe(false);
      expect(report.difficultyGate.hpLostThroughTide10, `${label} must have hpLostThroughTide10=null`).toBeNull();
      expect(
        report.difficultyGate.alarms.map((a) => a.code),
        `${label} must match exact alarm codes`,
      ).toEqual([...expectedCodes]);
      expect(
        validateDifficultyGateIntegrity(report, `R106-2-${label}`),
        `${label} must pass validateDifficultyGateIntegrity`,
      ).toEqual([]);

      const out = formatRunSummary(`R106-2-${label}`, report);
      expect(out, `${label} MUST NOT emit difficultyGate: <invalid>`).not.toContain(
        'difficultyGate: <invalid>',
      );
      for (const alarm of report.difficultyGate.alarms) {
        expect(out, `${label} must print alarm cleanly`).toContain(`  ${alarm.message}`);
      }
    }

    // 2. Forged hpLostThroughTide10: null when ANY T1..T10 timeline entry IS present MUST STILL emit <invalid>
    const alarmMsg = '[DIFFICULTY ALARM] dumb missing T1..T10 evidence';
    const withT1EntryReport = makeR106RunReport({
      gameplay: {
        finalTide: 12,
        outcome: 'defeat',
        tideTimeline: [makeTideEntry(1, 120, 120, 0)],
      },
      difficultyGate: {
        evaluated: true,
        passed: false,
        hpLostThroughTide9: null,
        hpLostThroughTide10: null,
        hpByTide: { '1': 120 },
        alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
      },
    });
    const withT1Out = formatRunSummary('R106-2-WithT1Null', withT1EntryReport);
    expect(withT1Out).toContain(
      'difficultyGate: <invalid> (inconsistent: evaluated=true with invalid hpLostThroughTide10=n/a)',
    );
    expect(withT1Out).toContain(`  ${alarmMsg}`);

    // Even a T3 entry with corrupted hpStart/hpLost counts as sawAnyTideUpTo10=true in evaluateDifficultyGate (hpLostThroughTide10=0, NOT null)
    const withCorruptedT3Report = makeR106RunReport({
      gameplay: {
        finalTide: 12,
        outcome: 'defeat',
        tideTimeline: [
          {
            ...makeTideEntry(3, 120, 120, 0),
            hpStart: null,
            hpEnd: null,
            hpLost: Number.NaN,
          },
        ],
      },
      difficultyGate: {
        evaluated: true,
        passed: false,
        hpLostThroughTide9: null,
        hpLostThroughTide10: null,
        hpByTide: { '3': null },
        alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
      },
    });
    expect(formatRunSummary('R106-2-CorruptT3Null', withCorruptedT3Report)).toContain(
      'difficultyGate: <invalid> (inconsistent: evaluated=true with invalid hpLostThroughTide10=n/a)',
    );

    // 3. Even with empty tideTimeline: [], non-null invalid values (undefined/omitted/negative/NaN/Infinity/inherited null) MUST STILL fail closed
    const badValuesOnEmptyTimeline: readonly [string, Record<string, unknown>][] = [
      [
        'own-undefined',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: undefined,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        },
      ],
      [
        'omitted',
        {
          evaluated: true,
          passed: false,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        },
      ],
      [
        'negative',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: -1,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        },
      ],
      [
        'NaN',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: Number.NaN,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        },
      ],
      [
        'Infinity',
        {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: Number.POSITIVE_INFINITY,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        },
      ],
      [
        'inherited-null',
        Object.assign(Object.create({ hpLostThroughTide10: null }) as Record<string, unknown>, {
          evaluated: true,
          passed: false,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        }),
      ],
    ];
    for (const [label, gate] of badValuesOnEmptyTimeline) {
      const out = formatRunSummary(
        `R106-2-EmptyBad-${label}`,
        makeR106RunReport({ gameplay: { finalTide: 12, tideTimeline: [] }, difficultyGate: gate }),
      );
      expect(out, `empty timeline + ${label} must still emit <invalid>`).toContain(
        'difficultyGate: <invalid>',
      );
    }

    // 4. Spoofed null hpLostThroughTide10 on wrong mode/policy/finalTide/startTide/warmup/alarm-code/0-alarm-pass MUST STILL emit <invalid>
    const spoofedNullContexts: readonly [string, PlaytestRunReport][] = [
      [
        'stress-mode',
        makeR106RunReport({
          mode: 'stress',
          gameplay: { finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'tactical-policy-wrong-alarm-code',
        makeR106RunReport({
          gameplay: { policy: 'tactical', finalTide: 5, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'tactical-policy-t8-bogus-t8-alarm',
        makeR106RunReport({
          gameplay: { policy: 'tactical', finalTide: 8, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'tactical_died_before_t8', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'finalTide-9',
        makeR106RunReport({
          gameplay: { finalTide: 9, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'jump-startTide-5',
        makeR106RunReport({
          gameplay: { startTide: 5, finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'warmup-truncated',
        makeR106RunReport({
          gameplay: { warmupFrames: 30, finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'non-array-timeline',
        makeR106RunReport({
          gameplay: {
            finalTide: 12,
            tideTimeline: null as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
          },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'wrong-alarm-code-missing',
        makeR106RunReport({
          gameplay: { finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ message: alarmMsg }],
          },
        }),
      ],
      [
        'wrong-alarm-code-t10-defeat-with-t10-cleared-code',
        makeR106RunReport({
          gameplay: { finalTide: 10, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'passed-true-zero-alarms-null-hp',
        makeR106RunReport({
          gameplay: { finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'warmup-omitted',
        (() => {
          const r = makeR106RunReport({
            gameplay: { finalTide: 12, tideTimeline: [] },
            difficultyGate: {
              evaluated: true,
              passed: false,
              hpLostThroughTide10: null,
              alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
            },
          });
          delete (r.gameplay as unknown as Record<string, unknown>)['warmupFrames'];
          return r;
        })(),
      ],
      [
        'warmup-negative',
        makeR106RunReport({
          gameplay: { warmupFrames: -1, finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'warmup-NaN',
        makeR106RunReport({
          gameplay: { warmupFrames: Number.NaN, finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'warmup-string-30',
        makeR106RunReport({
          gameplay: {
            warmupFrames: '30' as unknown as number,
            finalTide: 12,
            tideTimeline: [],
          },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'warmup-unsafe-int',
        makeR106RunReport({
          gameplay: { warmupFrames: 9007199254740992, finalTide: 12, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        't16-defeat-missing-dumb_cleared_t15',
        makeR106RunReport({
          gameplay: { finalTide: 16, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        't20-victory-missing-dumb_cleared_t20',
        makeR106RunReport({
          gameplay: { finalTide: 20, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        't16-defeat-swapped-alarm-order',
        makeR106RunReport({
          gameplay: { finalTide: 16, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [
              { code: 'dumb_cleared_t15', notify: '@tide-sys', message: alarmMsg },
              { code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg },
            ],
          },
        }),
      ],
      [
        't12-extra-bogus-alarm',
        makeR106RunReport({
          gameplay: { finalTide: 12, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [
              { code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg },
              { code: 'bogus_extra', notify: '@tide-sys', message: 'extra' },
            ],
          },
        }),
      ],
      [
        't16-sparse-hole-in-alarms',
        (() => {
          const sparseAlarms = new Array<unknown>(2);
          sparseAlarms[0] = {
            code: 'dumb_no_damage_past_t10',
            notify: '@tide-sys',
            message: alarmMsg,
          };
          return makeR106RunReport({
            gameplay: { finalTide: 16, outcome: 'defeat', tideTimeline: [] },
            difficultyGate: {
              evaluated: true,
              passed: false,
              hpLostThroughTide10: null,
              alarms: sparseAlarms,
            },
          });
        })(),
      ],
      [
        'alarm-bad-notify',
        makeR106RunReport({
          gameplay: { finalTide: 12, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@other', message: alarmMsg }],
          },
        }),
      ],
      [
        'alarm-missing-notify',
        makeR106RunReport({
          gameplay: { finalTide: 12, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', message: alarmMsg }],
          },
        }),
      ],
      [
        'alarm-untrimmed-message',
        makeR106RunReport({
          gameplay: { finalTide: 12, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: ` ${alarmMsg} ` }],
          },
        }),
      ],
      [
        'alarm-non-strict-plain-date-instance',
        makeR106RunReport({
          gameplay: { finalTide: 12, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide10: null,
            alarms: [
              Object.assign(new Date(), {
                code: 'dumb_no_damage_past_t10',
                notify: '@tide-sys',
                message: alarmMsg,
              }),
            ],
          },
        }),
      ],
    ];

    for (const [label, report] of spoofedNullContexts) {
      const out = formatRunSummary(`R106-2-Spoof-${label}`, report);
      expect(out, `spoofed null context=${label} must emit <invalid>`).toContain(
        'difficultyGate: <invalid>',
      );
    }

    // 5. Prototype pollution on Object.prototype MUST NOT trick missing-timeline null allowance
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'hpLostThroughTide10', {
      value: null,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(objProto, 'code', {
      value: 'dumb_no_damage_past_t10',
      configurable: true,
      writable: true,
    });
    Object.defineProperty(objProto, 'notify', {
      value: '@tide-sys',
      configurable: true,
      writable: true,
    });
    Object.defineProperty(objProto, 'warmupFrames', {
      value: 0,
      configurable: true,
      writable: true,
    });
    try {
      const protoOmittedHp = makeR106RunReport({
        gameplay: { finalTide: 12, tideTimeline: [] },
        difficultyGate: {
          evaluated: true,
          passed: false,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        },
      });
      expect(formatRunSummary('R106-2-ProtoHpNull', protoOmittedHp)).toContain(
        'difficultyGate: <invalid>',
      );
      const protoOmittedCode = makeR106RunReport({
        gameplay: { finalTide: 12, tideTimeline: [] },
        difficultyGate: {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: null,
          alarms: [{ notify: '@tide-sys', message: alarmMsg }],
        },
      });
      expect(formatRunSummary('R106-2-ProtoAlarmCode', protoOmittedCode)).toContain(
        'difficultyGate: <invalid>',
      );
      const protoOmittedNotify = makeR106RunReport({
        gameplay: { finalTide: 12, tideTimeline: [] },
        difficultyGate: {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: null,
          alarms: [{ code: 'dumb_no_damage_past_t10', message: alarmMsg }],
        },
      });
      expect(formatRunSummary('R106-2-ProtoAlarmNotify', protoOmittedNotify)).toContain(
        'difficultyGate: <invalid>',
      );
      const protoOmittedWarmup = makeR106RunReport({
        gameplay: { finalTide: 12, tideTimeline: [] },
        difficultyGate: {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: null,
          alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
        },
      });
      delete (protoOmittedWarmup.gameplay as unknown as Record<string, unknown>)['warmupFrames'];
      expect(formatRunSummary('R106-2-ProtoWarmup', protoOmittedWarmup)).toContain(
        'difficultyGate: <invalid>',
      );
    } finally {
      delete objProto['hpLostThroughTide10'];
      delete objProto['code'];
      delete objProto['notify'];
      delete objProto['warmupFrames'];
    }
  });

  it('[R106-3] catches forged low spreadRatio and omitted spreadRatio against (max-min)/median across all 6 metrics while preserving honest rounding tolerance and sparse legacy parity', () => {
    const cleanP50 = makeConsistentMetric(1.5, 1.55, 1.6, false); // derived=0.0645 <= 0.15
    const cleanP95 = makeConsistentMetric(2.0, 2.1, 2.2, false); // derived=0.0952 <= 0.25
    const cleanP99 = makeConsistentMetric(3.0, 3.1, 3.2, false); // derived=0.0645 <= 0.35

    // 1. Exact audit repro #1: forged low spreadRatio: 0.05 on { count: 3, min: 10, median: 12, max: 20 } (derivedRatio = 83.3% > 15%)
    const forgedLowP50 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 12, max: 20, spreadRatio: 0.05, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const forgedLowWarn = formatComparableHighVarianceWarning(forgedLowP50);
    expect(forgedLowWarn).not.toBeNull();
    expect(forgedLowWarn!).toContain('HIGH VARIANCE WARNING:');
    expect(forgedLowWarn!).toContain('p50(derived=83.3% > 15%, spreadRatio=5.0% != derived, highVarianceWarning=false)');
    expect(forgedLowWarn!).not.toContain('spreadRatio=5.0% > 15%');
    const forgedLowSummary = formatComparableMultiRunSpreadSummary(forgedLowP50);
    expect(forgedLowSummary).not.toContain('highVarianceWarning=false');
    expect(forgedLowSummary).toContain('highVarianceWarning=true');

    // Same forged low spreadRatio WITHOUT thresholds field -> warning non-null & summary prints <invalid> (NEVER false)
    const forgedLowNoThresholds = {
      comparable: true,
      issues: [],
      spread: { count: 3, min: 10, median: 12, max: 20, spreadRatio: 0.05, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(forgedLowNoThresholds)).not.toBeNull();
    const forgedLowNoThrSummary = formatComparableMultiRunSpreadSummary(forgedLowNoThresholds);
    expect(forgedLowNoThrSummary).not.toContain('highVarianceWarning=false');
    expect(forgedLowNoThrSummary).toContain('highVarianceWarning=<invalid>');

    // 2. Exact audit repro #2: omitted own spreadRatio on { count: 3, min: 10, median: 12, max: 20, highVarianceWarning: false }
    const omittedRatioHigh = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 12, max: 20, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const omittedHighWarn = formatComparableHighVarianceWarning(omittedRatioHigh);
    expect(omittedHighWarn).not.toBeNull();
    expect(omittedHighWarn!).toContain('p50(derived=83.3% > 15%, spreadRatio=<missing>, highVarianceWarning=false)');
    expect(omittedHighWarn!).not.toContain('spreadRatio=n/a > 15%');
    const omittedHighSummary = formatComparableMultiRunSpreadSummary(omittedRatioHigh);
    expect(omittedHighSummary).not.toContain('highVarianceWarning=false');
    expect(omittedHighSummary).toContain('highVarianceWarning=true');

    // Omitted own spreadRatio with sub-threshold bounds { min: 10, median: 10.5, max: 11 } (derived=9.5% <= 15%) STILL fails closed
    const omittedRatioSub = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 10.5, max: 11, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const omittedSubWarn = formatComparableHighVarianceWarning(omittedRatioSub);
    expect(omittedSubWarn).not.toBeNull();
    expect(omittedSubWarn!).toContain('p50(spreadRatio=<missing>, derived=9.5%, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(omittedRatioSub)).toContain('highVarianceWarning=<invalid>');

    // Sub-threshold forged mismatch (derived=10.9% vs forged 1.0%) -> warning non-null & summary prints <invalid>
    const subThresholdMismatch = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 11, max: 11.2, spreadRatio: 0.01, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const subMismatchWarn = formatComparableHighVarianceWarning(subThresholdMismatch);
    expect(subMismatchWarn).not.toBeNull();
    expect(subMismatchWarn!).toContain('p50(spreadRatio=1.0% != derived 10.9%, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(subThresholdMismatch)).toContain('highVarianceWarning=<invalid>');

    // Forged-flat bounds (derived=0.0% vs reported 10.0%) and malformed negative ratio with high derived spread (83.3% > 15%)
    const forgedFlatBounds = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 10, max: 10, spreadRatio: 0.1, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const flatBoundsWarn = formatComparableHighVarianceWarning(forgedFlatBounds);
    expect(flatBoundsWarn).not.toBeNull();
    expect(flatBoundsWarn!).toContain('p50(spreadRatio=10.0% != derived 0.0%, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(forgedFlatBounds)).toContain('highVarianceWarning=<invalid>');

    const malformedRatioHighDerived = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 12, max: 20, spreadRatio: -0.5, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const malformedHighWarn = formatComparableHighVarianceWarning(malformedRatioHighDerived);
    expect(malformedHighWarn).not.toBeNull();
    expect(malformedHighWarn!).toContain(
      'p50(derived=83.3% > 15%, spreadRatio=<invalid> (got -0.5), highVarianceWarning=false)',
    );
    expect(malformedHighWarn!).not.toContain('spreadRatio=-50.0% > 15%');
    expect(formatComparableMultiRunSpreadSummary(malformedRatioHighDerived)).toContain(
      'highVarianceWarning=true',
    );

    const understatedAboveThreshold = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 12, max: 20, spreadRatio: 0.2, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const understatedAboveWarn = formatComparableHighVarianceWarning(understatedAboveThreshold);
    expect(understatedAboveWarn).not.toBeNull();
    expect(understatedAboveWarn!).toContain('p50(spreadRatio=20.0% > 15%, highVarianceWarning=false)');
    expect(understatedAboveWarn!).toContain('p50(spreadRatio=20.0% != derived 83.3%, highVarianceWarning=false)');

    // Flagged metric (highVarianceWarning=true) with forged low or omitted spreadRatio reports derived exceedance without printing 5.0% > 15%
    const flaggedForgedLow = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 12, max: 20, spreadRatio: 0.05, highVarianceWarning: true },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const flaggedForgedWarn = formatComparableHighVarianceWarning(flaggedForgedLow);
    expect(flaggedForgedWarn).not.toBeNull();
    expect(flaggedForgedWarn!).toContain('p50(derived=83.3% > 15%)');
    expect(flaggedForgedWarn!).toContain('invalid ratio(s): p50(spreadRatio=5.0% != derived 83.3%)');
    expect(flaggedForgedWarn!).not.toContain('p50=5.0%');

    // Blocker 3: Always surface hasRatioMismatch even when reportedRatioExceeded=true & derivedRatioExceeded=false (flagged, unflagged, and forged +Infinity)
    const overstatedFlagged = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 10, max: 10, spreadRatio: 0.5, highVarianceWarning: true },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const overstatedFlaggedWarn = formatComparableHighVarianceWarning(overstatedFlagged);
    expect(overstatedFlaggedWarn).not.toBeNull();
    expect(overstatedFlaggedWarn!).toContain('p50=50.0% (> 15%)');
    expect(overstatedFlaggedWarn!).toContain('invalid ratio(s): p50(spreadRatio=50.0% != derived 0.0%)');

    const overstatedUnflagged = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 10, median: 10, max: 10, spreadRatio: 0.5, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const overstatedUnflaggedWarn = formatComparableHighVarianceWarning(overstatedUnflagged);
    expect(overstatedUnflaggedWarn).not.toBeNull();
    expect(overstatedUnflaggedWarn!).toContain('p50(spreadRatio=50.0% > 15%, highVarianceWarning=false)');
    expect(overstatedUnflaggedWarn!).toContain('p50(spreadRatio=50.0% != derived 0.0%, highVarianceWarning=false)');

    const forgedInfFlagged = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        count: 3,
        min: 10,
        median: 10,
        max: 10,
        spreadRatio: Number.POSITIVE_INFINITY,
        highVarianceWarning: true,
      },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const forgedInfFlaggedWarn = formatComparableHighVarianceWarning(forgedInfFlagged);
    expect(forgedInfFlaggedWarn).not.toBeNull();
    expect(forgedInfFlaggedWarn!).toContain('p50=Infinity (> 15%)');
    expect(forgedInfFlaggedWarn!).toContain('invalid ratio(s): p50(spreadRatio=Infinity != derived 0.0%)');

    const forgedInfUnflagged = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        count: 3,
        min: 10,
        median: 10,
        max: 10,
        spreadRatio: Number.POSITIVE_INFINITY,
        highVarianceWarning: false,
      },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const forgedInfUnflaggedWarn = formatComparableHighVarianceWarning(forgedInfUnflagged);
    expect(forgedInfUnflaggedWarn).not.toBeNull();
    expect(forgedInfUnflaggedWarn!).toContain('p50(spreadRatio=Infinity > 15%, highVarianceWarning=false)');
    expect(forgedInfUnflaggedWarn!).toContain('p50(spreadRatio=Infinity != derived 0.0%, highVarianceWarning=false)');

    // Genuine overflow +Infinity (unbounded ratio from finite extremes) does NOT falsely flag != derived
    const genuineInfFlagged = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        count: 3,
        min: 1e-10,
        median: 1e-10,
        max: 1e308,
        spreadRatio: Number.POSITIVE_INFINITY,
        highVarianceWarning: true,
      },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const genuineInfWarn = formatComparableHighVarianceWarning(genuineInfFlagged);
    expect(genuineInfWarn).not.toBeNull();
    expect(genuineInfWarn!).toContain('p50=Infinity (> 15%)');
    expect(genuineInfWarn!).not.toContain('!= derived');

    // Blocker 1: Exact 3-decimal/4-decimal rounding interval arithmetic closes sub-0.005 smuggling, tight thresholds, and tiny unrounded values
    const smugglingRepros: readonly [string, SpreadInput, string][] = [
      [
        'p50-10-10-11.54-0.149',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: { count: 3, min: 10, median: 10, max: 11.54, spreadRatio: 0.149, highVarianceWarning: false },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'highVarianceWarning=true',
      ],
      [
        'p50-10-10-11.549-0.15',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: { count: 3, min: 10, median: 10, max: 11.549, spreadRatio: 0.15, highVarianceWarning: false },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'highVarianceWarning=true',
      ],
      [
        'p50-2-2-2.309-0.1499',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: { count: 3, min: 2, median: 2, max: 2.309, spreadRatio: 0.1499, highVarianceWarning: false },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'highVarianceWarning=true',
      ],
      [
        'p95-10-10-12.549-0.25',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: cleanP50,
          tailSpread: {
            p95: { count: 3, min: 10, median: 10, max: 12.549, spreadRatio: 0.25, highVarianceWarning: false },
            p99: cleanP99,
          },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'tailHighVarianceWarning=true',
      ],
      [
        'p99-10-10-13.549-0.35',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: cleanP50,
          tailSpread: {
            p95: cleanP95,
            p99: { count: 3, min: 10, median: 10, max: 13.549, spreadRatio: 0.35, highVarianceWarning: false },
          },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'tailHighVarianceWarning=true',
      ],
      [
        'tight-threshold-0.004',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.004, p95: 0.01, p99: 0.02 },
          spread: { count: 3, min: 10, median: 10, max: 10.09, spreadRatio: 0.004, highVarianceWarning: false },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'highVarianceWarning=true',
      ],
      [
        'tiny-unrounded-forged-ratio',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: {
            count: 3,
            min: 1e-308,
            median: 1e-308,
            max: 1e-300,
            spreadRatio: 0.05,
            highVarianceWarning: false,
          },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'highVarianceWarning=true',
      ],
    ];
    for (const [label, input, expectedSummaryToken] of smugglingRepros) {
      const warn = formatComparableHighVarianceWarning(input);
      expect(warn, `smuggling repro ${label} must emit warning`).not.toBeNull();
      expect(warn!, `smuggling repro ${label} must cite != derived`).toContain('!= derived');
      const summary = formatComparableMultiRunSpreadSummary(input);
      expect(summary, `smuggling repro ${label} summary must flag`).toContain(expectedSummaryToken);
      const noThresholdInput = { ...(input as unknown as Record<string, unknown>) };
      delete noThresholdInput['thresholds'];
      const noThrSummary = formatComparableMultiRunSpreadSummary(
        noThresholdInput as unknown as SpreadInput,
      );
      expect(noThrSummary, `smuggling repro ${label} without thresholds must flag <invalid>`).toContain(
        expectedSummaryToken.replace('=true', '=<invalid>'),
      );
    }

    // Prototype-inherited spreadRatio MUST NOT satisfy own spreadRatio requirement when min/median/max are all own
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'spreadRatio', {
      value: 0.0952,
      configurable: true,
      writable: true,
    });
    try {
      const protoRatioBypass = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: { count: 3, min: 10, median: 10.5, max: 11, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const protoBypassWarn = formatComparableHighVarianceWarning(protoRatioBypass);
      expect(protoBypassWarn).not.toBeNull();
      expect(protoBypassWarn!).toContain('spreadRatio=<missing>');
      expect(formatComparableMultiRunSpreadSummary(protoRatioBypass)).toContain(
        'highVarianceWarning=<invalid>',
      );
    } finally {
      delete objProto['spreadRatio'];
    }

    // 3. All 6 metrics coverage: spread, simActiveSpread, tailSpread.{p95,p99}, simActiveTailSpread.{p95,p99}
    const forgedBad = { count: 3, min: 10, median: 12, max: 20, spreadRatio: 0.05, highVarianceWarning: false };
    const omittedBad = { count: 3, min: 10, median: 12, max: 20, highVarianceWarning: false };
    const metricSlots: readonly [
      string,
      string,
      string,
      (badMetric: Record<string, unknown>) => SpreadInput,
    ][] = [
      [
        'p50',
        '15%',
        'highVarianceWarning=true',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: bad,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p50',
        '15%',
        'highVarianceWarning=true',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: bad,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'p95',
        '25%',
        'tailHighVarianceWarning=true',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: bad, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'p99',
        '35%',
        'tailHighVarianceWarning=true',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: bad },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p95',
        '25%',
        'tailHighVarianceWarning=true',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: bad, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p99',
        '35%',
        'tailHighVarianceWarning=true',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: bad },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
    ];

    for (const [metricName, thresholdPct, expectedSummaryFlag, buildInput] of metricSlots) {
      const forgedRes = buildInput(forgedBad);
      const forgedW = formatComparableHighVarianceWarning(forgedRes);
      expect(forgedW, `${metricName} forged-low warning must not be null`).not.toBeNull();
      expect(forgedW!).toContain(`${metricName}(derived=83.3% > ${thresholdPct}, spreadRatio=5.0% != derived`);
      expect(formatComparableMultiRunSpreadSummary(forgedRes)).toContain(expectedSummaryFlag);

      const omittedRes = buildInput(omittedBad);
      const omittedW = formatComparableHighVarianceWarning(omittedRes);
      expect(omittedW, `${metricName} omitted-ratio warning must not be null`).not.toBeNull();
      expect(omittedW!).toContain(`${metricName}(derived=83.3% > ${thresholdPct}, spreadRatio=<missing>`);
      expect(formatComparableMultiRunSpreadSummary(omittedRes)).toContain(expectedSummaryFlag);
    }

    // 4. Honest 3-decimal/4-decimal rounded interval positive controls (including small-median & boundary 0.15 outputs from evaluateMultiRunSpread)
    const genuineRoundedEvals: readonly [string, ReturnType<typeof evaluateMultiRunSpread>][] = [
      ['small-0.008-0.009', evaluateMultiRunSpread([0.008, 0.009], 0.15)],
      ['small-0.05049-0.05151', evaluateMultiRunSpread([0.05049, 0.05049, 0.05151], 0.15)],
      ['small-0.14949-0.15051', evaluateMultiRunSpread([0.14949, 0.14951, 0.15051], 0.15)],
      ['boundary-1.49949-1.72451', evaluateMultiRunSpread([1.49949, 1.50049, 1.72451], 0.15)],
    ];
    expect(genuineRoundedEvals[0]![1]).toMatchObject({
      min: 0.008,
      median: 0.009,
      max: 0.009,
      spreadRatio: 0.1176,
      highVarianceWarning: false,
    });
    expect(genuineRoundedEvals[1]![1]).toMatchObject({
      min: 0.05,
      median: 0.05,
      max: 0.052,
      spreadRatio: 0.0202,
      highVarianceWarning: false,
    });
    expect(genuineRoundedEvals[2]![1]).toMatchObject({
      min: 0.149,
      median: 0.15,
      max: 0.151,
      spreadRatio: 0.0068,
      highVarianceWarning: false,
    });
    expect(genuineRoundedEvals[3]![1]).toMatchObject({
      spreadRatio: 0.15,
      highVarianceWarning: false,
    });
    for (const [label, metricEval] of genuineRoundedEvals) {
      const genuineInput = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: metricEval,
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(
        formatComparableHighVarianceWarning(genuineInput),
        `genuine evaluateMultiRunSpread ${label} must pass with null warning`,
      ).toBeNull();
      expect(
        formatComparableMultiRunSpreadSummary(genuineInput),
        `genuine evaluateMultiRunSpread ${label} summary must stay highVarianceWarning=false`,
      ).toContain('highVarianceWarning=false');
    }

    const honestBoundaryEval = genuineRoundedEvals[3]![1];
    const honestRoundedInput = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: honestBoundaryEval,
      simActiveSpread: evaluateMultiRunSpread([1.483, 1.5, 1.517], 0.15),
      tailSpread: {
        p95: evaluateMultiRunSpread([2.123, 2.345, 2.567], 0.25),
        p99: { count: 3, min: 1.5, median: 2.0, max: 2.2, spreadRatio: 0.35, highVarianceWarning: false },
      },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(honestRoundedInput)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(honestRoundedInput)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );

    // End-to-end evaluateComparableMultiRunSpread clean 3-run control
    const cleanDeathCtx: NonNullable<PlaytestRunReport['gameplay']['deathContext']> = {
      tick: 100,
      tide: 1,
      turretOverheated: false,
      turretHeatRatio: 0.3,
      throttleTier: 1,
      activeAsherCount: 2,
      reserveCount: 0,
      activeByKind: { crawler: 2 },
      nearDefenseLineTop5: [],
      bossAlive: false,
      bossDisplayName: null,
      bossFormIndex: 0,
      bossHpRatio: null,
    };
    const e2eTide1Entry: PlaytestRunReport['gameplay']['tideTimeline'][number] = {
      ...makeTideEntry(1, 120, 0, 120),
      killsInTide: 200,
      combatFrames: 100,
      throttleTierFrames: [0, 100, 0, 0] as const,
    };
    const rA = makeR106RunReport({
      gameplay: {
        finalTide: 1,
        finalTick: 100,
        tideTimeline: [e2eTide1Entry],
        deathContext: cleanDeathCtx,
      },
      p50: 1.512,
      p95: 2.413,
      p99: 3.314,
    });
    const rB = makeR106RunReport({
      gameplay: {
        finalTide: 1,
        finalTick: 100,
        tideTimeline: [e2eTide1Entry],
        deathContext: cleanDeathCtx,
      },
      p50: 1.588,
      p95: 2.617,
      p99: 3.719,
    });
    const e2eSpread = evaluateComparableMultiRunSpread([rA, rA, rB]);
    expect(e2eSpread.issues).toEqual([]);
    expect(e2eSpread.comparable).toBe(true);
    expect(formatComparableHighVarianceWarning(e2eSpread)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(e2eSpread)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );

    // Partial-bounds metric omitting min on count >= 2 fails closed ([R108-3]); single-sample count < 2 omitting bounds remains clean
    const sparsePartialBounds = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, median: 2, max: 2, spreadRatio: 0.05, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(sparsePartialBounds)).toContain(
      'invalid sample(s): p50(min=<missing>, median=2ms, max=2ms)',
    );
    expect(formatComparableMultiRunSpreadSummary(sparsePartialBounds)).toContain(
      'highVarianceWarning=<invalid> tailHighVarianceWarning=false',
    );
    const sparseSingleSample = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 1, spreadRatio: 0, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(sparseSingleSample)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(sparseSingleSample)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );
  });
});

describe('[R107-3] Comparable multi-run spread warning & summary fail-closed completeness', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const makeConsistentMetric = (
    min: number,
    median: number,
    max: number,
    highVarianceWarning: boolean,
  ): Record<string, unknown> => ({
    count: 3,
    min,
    median,
    max,
    spreadRatio: Number(((max - min) / median).toFixed(4)),
    highVarianceWarning,
  });

  const cleanP50 = makeConsistentMetric(1.5, 1.55, 1.6, false);
  const cleanP95 = makeConsistentMetric(2.0, 2.1, 2.2, false);
  const cleanP99 = makeConsistentMetric(3.0, 3.1, 3.2, false);
  const exceededP50 = makeConsistentMetric(1.0, 1.0, 1.3, true); // 30.0% > 15%
  const exceededP95 = makeConsistentMetric(2.0, 2.0, 2.8, true); // 40.0% > 25%

  it('[R107-3.1] surfaces non-positive sample(s) independently of ratioExceeded across flagged and unflagged metrics', () => {
    // 1. Real evaluateMultiRunSpread([0, 1.0, 2.0], 0.15) -> spreadRatio=2.0 (> 15%) AND min=0 <= 0
    const realZeroMin = evaluateMultiRunSpread([0, 1.0, 2.0], 0.15);
    expect(realZeroMin).toEqual({
      count: 3,
      min: 0,
      median: 1,
      max: 2,
      spreadRatio: 2,
      highVarianceWarning: true,
    });
    const flaggedZeroMinInput = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: realZeroMin,
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const flaggedZeroMinWarn = formatComparableHighVarianceWarning(flaggedZeroMinInput);
    expect(flaggedZeroMinWarn).not.toBeNull();
    expect(flaggedZeroMinWarn!).toContain('p50=200.0% (> 15%)');
    expect(flaggedZeroMinWarn!).toContain(
      'non-positive sample(s): p50(min=0ms <= 0ms, spreadRatio=200.0%)',
    );
    expect(flaggedZeroMinWarn!).not.toContain('p50HighVarianceWarning=true');
    expect(formatComparableMultiRunSpreadSummary(flaggedZeroMinInput)).toContain(
      'highVarianceWarning=true tailHighVarianceWarning=false',
    );

    // 2. Real negative sample on flagged tail p95 -> both ratioExceeded and non-positive surfaced
    const realNegTail = evaluateMultiRunSpread([-0.5, 1.0, 2.0], 0.25);
    expect(realNegTail).toMatchObject({
      count: 3,
      min: -0.5,
      median: 1,
      max: 2,
      spreadRatio: 2.5,
      highVarianceWarning: true,
    });
    const flaggedNegTailInput = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: realNegTail, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const flaggedNegTailWarn = formatComparableHighVarianceWarning(flaggedNegTailInput);
    expect(flaggedNegTailWarn).not.toBeNull();
    expect(flaggedNegTailWarn!).toContain('p95=250.0% (> 25%)');
    expect(flaggedNegTailWarn!).toContain(
      'non-positive sample(s): p95(min=-0.5ms <= 0ms, spreadRatio=250.0%)',
    );
    expect(flaggedNegTailWarn!).not.toContain('tailHighVarianceWarning=true');

    // 3. Flagged +Infinity spreadRatio with min=0, median=0 -> surfaces both Infinity (> 15%) and non-positive bounds
    const flaggedInfZeroInput = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        count: 3,
        min: 0,
        median: 0,
        max: 1.5,
        spreadRatio: Number.POSITIVE_INFINITY,
        highVarianceWarning: true,
      },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const flaggedInfZeroWarn = formatComparableHighVarianceWarning(flaggedInfZeroInput);
    expect(flaggedInfZeroWarn).not.toBeNull();
    expect(flaggedInfZeroWarn!).toContain('p50=Infinity (> 15%)');
    expect(flaggedInfZeroWarn!).toContain(
      'non-positive sample(s): p50(min=0ms <= 0ms, median=0ms <= 0ms, spreadRatio=Infinity)',
    );

    // 4. Unflagged negative/zero sample with ratioExceeded across all 6 metric slots
    const unflaggedNeg = {
      count: 3,
      min: -1,
      median: 1,
      max: 2,
      spreadRatio: 3.0,
      highVarianceWarning: false,
    };
    const unflaggedSlots: readonly [string, string, SpreadInput][] = [
      [
        'p50',
        '15%',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: unflaggedNeg,
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
      ],
      [
        'simActive.p50',
        '15%',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: cleanP50,
          simActiveSpread: unflaggedNeg,
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
      ],
      [
        'p95',
        '25%',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: cleanP50,
          tailSpread: { p95: unflaggedNeg, p99: cleanP99 },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
      ],
      [
        'p99',
        '35%',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: cleanP50,
          tailSpread: { p95: cleanP95, p99: unflaggedNeg },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
      ],
      [
        'simActive.p95',
        '25%',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: cleanP50,
          simActiveTailSpread: { p95: unflaggedNeg, p99: cleanP99 },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
      ],
      [
        'simActive.p99',
        '35%',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: cleanP50,
          simActiveTailSpread: { p95: cleanP95, p99: unflaggedNeg },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
      ],
    ];
    for (const [metricName, thresholdPct, input] of unflaggedSlots) {
      const warn = formatComparableHighVarianceWarning(input);
      expect(warn, `unflagged ${metricName} must emit warning`).not.toBeNull();
      expect(warn!, `unflagged ${metricName} must include ratioExceeded`).toContain(
        `${metricName}(spreadRatio=300.0% > ${thresholdPct}, highVarianceWarning=false)`,
      );
      expect(warn!, `unflagged ${metricName} must also include non-positive sample`).toContain(
        `${metricName}(min=-1ms <= 0ms, spreadRatio=300.0%, highVarianceWarning=false)`,
      );
    }

    // 5. Unflagged non-positive median with ratioExceeded AND inverted bounds surfaces all three
    const unflaggedMedianZero = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        count: 3,
        min: 1.5,
        median: 0,
        max: 2,
        spreadRatio: 2.0,
        highVarianceWarning: false,
      },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const unflaggedMedianZeroWarn = formatComparableHighVarianceWarning(unflaggedMedianZero);
    expect(unflaggedMedianZeroWarn).not.toBeNull();
    expect(unflaggedMedianZeroWarn!).toContain(
      'invalid sample(s): p50(min=1.5ms, median=0ms, max=2ms)',
    );
    expect(unflaggedMedianZeroWarn!).toContain(
      'p50(spreadRatio=200.0% > 15%, highVarianceWarning=false)',
    );
    expect(unflaggedMedianZeroWarn!).toContain(
      'p50(median=0ms <= 0ms, spreadRatio=200.0%, highVarianceWarning=false)',
    );
  });

  it('[R107-3.2] never drops flagged spreadRatio === 0 or flagged !validSamples (count < 2) metrics alongside exceeded metrics or invalid flags', () => {
    const flaggedZeroSpread = {
      count: 3,
      min: 1.5,
      median: 1.5,
      max: 1.5,
      spreadRatio: 0,
      highVarianceWarning: true,
    };

    // 1. Flagged spreadRatio === 0 paired with p95=40% MUST appear in flagged metric(s)
    const zeroPairedWithP95 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: flaggedZeroSpread,
      tailSpread: { p95: exceededP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const zeroPairedWarn = formatComparableHighVarianceWarning(zeroPairedWithP95);
    expect(zeroPairedWarn).not.toBeNull();
    expect(zeroPairedWarn!).toContain('p95=40.0% (> 25%)');
    expect(zeroPairedWarn!).toContain('flagged metric(s): p50(spreadRatio=0.0%)');
    expect(zeroPairedWarn!).not.toContain('p50HighVarianceWarning=true');

    // 2. Flagged spreadRatio === 0 paired with invalidFlagParts (corrupted thresholds)
    const zeroPairedWithInvalidFlags = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.5, p95: 0.2, p99: 0.1 },
      spread: flaggedZeroSpread,
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const zeroInvalidFlagWarn = formatComparableHighVarianceWarning(zeroPairedWithInvalidFlags);
    expect(zeroInvalidFlagWarn).not.toBeNull();
    expect(zeroInvalidFlagWarn!).toContain('flagged metric(s): p50(spreadRatio=0.0%)');
    expect(zeroInvalidFlagWarn!).toContain('invalid flag(s): thresholds=<invalid>');

    // 3. Flagged count < 2 (!validSamples) paired with p95=40% MUST NOT be silently skipped
    const count1PairedWithP95 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 1, spreadRatio: 0.5, highVarianceWarning: true },
      tailSpread: { p95: exceededP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const count1PairedWarn = formatComparableHighVarianceWarning(count1PairedWithP95);
    expect(count1PairedWarn).not.toBeNull();
    expect(count1PairedWarn!).toContain('p95=40.0% (> 25%)');
    expect(count1PairedWarn!).toContain('flagged metric(s): p50(count=1, spreadRatio=50.0%)');
    expect(count1PairedWarn!).not.toContain('p50HighVarianceWarning=true');

    // 4. Flagged count=0 on simActive.p50 paired with p95=40%
    const count0SimActive = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      simActiveSpread: {
        count: 0,
        min: 0,
        median: 0,
        max: 0,
        spreadRatio: 0,
        highVarianceWarning: true,
      },
      tailSpread: { p95: exceededP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const count0SimWarn = formatComparableHighVarianceWarning(count0SimActive);
    expect(count0SimWarn).not.toBeNull();
    expect(count0SimWarn!).toContain('p95=40.0% (> 25%)');
    expect(count0SimWarn!).toContain(
      'flagged metric(s): simActive.p50(count=0, spreadRatio=0.0%)',
    );

    // 5. Flagged !validSamples WITH invalid sample bounds AND malformed spreadRatio inspects & reports all anomalies
    const count1CorruptAll = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        count: 1,
        min: Number.NaN,
        median: 1.5,
        max: 1.7,
        spreadRatio: -0.5,
        highVarianceWarning: true,
      },
      tailSpread: { p95: exceededP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const count1CorruptWarn = formatComparableHighVarianceWarning(count1CorruptAll);
    expect(count1CorruptWarn).not.toBeNull();
    expect(count1CorruptWarn!).toContain('p95=40.0% (> 25%)');
    expect(count1CorruptWarn!).toContain(
      'invalid sample(s): p50(min=NaNms, median=1.5ms, max=1.7ms)',
    );
    expect(count1CorruptWarn!).toContain(
      'invalid ratio(s): p50(spreadRatio=<invalid> (got -0.5))',
    );
    expect(count1CorruptWarn!).toContain('flagged metric(s): p50(count=1, spreadRatio=-50.0%)');

    // 6. Flagged !validSamples with inverted bounds standalone
    const count1Inverted = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 1, min: 5, median: 3, max: 1, spreadRatio: 0.2, highVarianceWarning: true },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const count1InvertedWarn = formatComparableHighVarianceWarning(count1Inverted);
    expect(count1InvertedWarn).not.toBeNull();
    expect(count1InvertedWarn!).toContain('invalid sample(s): p50(min=5ms, median=3ms, max=1ms)');
    expect(count1InvertedWarn!).toContain('flagged metric(s): p50(count=1, spreadRatio=20.0%)');

    // 7. Prototype pollution guard on flagged !validSamples (inherited count/spreadRatio/min must not leak)
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'count', { value: 99, configurable: true, writable: true });
    Object.defineProperty(objProto, 'spreadRatio', {
      value: -0.9,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(objProto, 'min', {
      value: Number.NaN,
      configurable: true,
      writable: true,
    });
    try {
      const protoFlaggedMissingCount = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: { highVarianceWarning: true },
        tailSpread: { p95: exceededP95, p99: cleanP99 },
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: true,
      } as unknown as SpreadInput;
      const protoWarn = formatComparableHighVarianceWarning(protoFlaggedMissingCount);
      expect(protoWarn).not.toBeNull();
      expect(protoWarn!).toContain('flagged metric(s): p50(count=undefined, spreadRatio=n/a)');
      expect(protoWarn!).not.toContain('count=99');
      expect(protoWarn!).not.toContain('-0.9');
      expect(protoWarn!).not.toContain('min=NaNms');
    } finally {
      delete objProto['count'];
      delete objProto['spreadRatio'];
      delete objProto['min'];
    }

    // 8. Positive control: unflagged count=0 / count=1 clean results still return null
    const unflaggedEmpty = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: evaluateMultiRunSpread([], 0.15),
      simActiveSpread: evaluateMultiRunSpread([1.5], 0.15),
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(unflaggedEmpty)).toBeNull();
  });

  it('[R107-3.3] preserves conflicting top-level p50HighVarianceWarning=true and tailHighVarianceWarning=true when other sections exist without redundant normal output', () => {
    // 1. Conflicting p50HighVarianceWarning=true (with clean unflagged p50) + exceeded p95=40%
    const conflictTopP50 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: exceededP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const conflictTopP50Warn = formatComparableHighVarianceWarning(conflictTopP50);
    expect(conflictTopP50Warn).not.toBeNull();
    expect(conflictTopP50Warn!).toContain('p95=40.0% (> 25%)');
    expect(conflictTopP50Warn!).toContain('flagged metric(s): p50HighVarianceWarning=true');
    expect(conflictTopP50Warn!).not.toContain('tailHighVarianceWarning=true');

    // 2. Conflicting tailHighVarianceWarning=true (with clean unflagged p95/p99) + exceeded p50=30%
    const conflictTopTail = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: exceededP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const conflictTopTailWarn = formatComparableHighVarianceWarning(conflictTopTail);
    expect(conflictTopTailWarn).not.toBeNull();
    expect(conflictTopTailWarn!).toContain('p50=30.0% (> 15%)');
    expect(conflictTopTailWarn!).toContain('flagged metric(s): tailHighVarianceWarning=true');
    expect(conflictTopTailWarn!).not.toContain('p50HighVarianceWarning=true');

    // 3. Both top-level flags true with clean unflagged metrics + invalidFlagParts (corrupted thresholds)
    const conflictBothWithBadThresholds = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.5, p95: 0.2, p99: 0.1 },
      spread: cleanP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const conflictBothWarn = formatComparableHighVarianceWarning(conflictBothWithBadThresholds);
    expect(conflictBothWarn).not.toBeNull();
    expect(conflictBothWarn!).toContain(
      'flagged metric(s): p50HighVarianceWarning=true, tailHighVarianceWarning=true',
    );
    expect(conflictBothWarn!).toContain('invalid flag(s): thresholds=<invalid>');

    // 4. p50HighVarianceWarning=true with corrupted p50.highVarianceWarning='bad' + exceeded p95=40%
    const conflictWithBadSubFlag = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { ...cleanP50, highVarianceWarning: 'bad' },
      tailSpread: { p95: exceededP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const conflictSubFlagWarn = formatComparableHighVarianceWarning(conflictWithBadSubFlag);
    expect(conflictSubFlagWarn).not.toBeNull();
    expect(conflictSubFlagWarn!).toContain('p95=40.0% (> 25%)');
    expect(conflictSubFlagWarn!).toContain('flagged metric(s): p50HighVarianceWarning=true');
    expect(conflictSubFlagWarn!).toContain(
      'invalid flag(s): p50.highVarianceWarning=<invalid> (got bad)',
    );

    // 5. Normal controls MUST NOT redundantly append p50HighVarianceWarning=true / tailHighVarianceWarning=true
    const normalP50 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: exceededP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const normalP50Warn = formatComparableHighVarianceWarning(normalP50);
    expect(normalP50Warn).not.toBeNull();
    expect(normalP50Warn!).toContain('p50=30.0% (> 15%)');
    expect(normalP50Warn!).not.toContain('p50HighVarianceWarning=true');
    expect(normalP50Warn!).not.toContain('flagged metric(s)');

    const normalSimP50 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      simActiveSpread: makeConsistentMetric(1.0, 1.0, 1.25, true), // 25% > 15%
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const normalSimP50Warn = formatComparableHighVarianceWarning(normalSimP50);
    expect(normalSimP50Warn).not.toBeNull();
    expect(normalSimP50Warn!).toContain('simActive.p50=25.0% (> 15%)');
    expect(normalSimP50Warn!).not.toContain('p50HighVarianceWarning=true');
    expect(normalSimP50Warn!).not.toContain('flagged metric(s)');

    const normalSimP99 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      simActiveTailSpread: { p95: cleanP95, p99: makeConsistentMetric(2.0, 2.0, 3.0, true) }, // 50% > 35%
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const normalSimP99Warn = formatComparableHighVarianceWarning(normalSimP99);
    expect(normalSimP99Warn).not.toBeNull();
    expect(normalSimP99Warn!).toContain('simActive.p99=50.0% (> 35%)');
    expect(normalSimP99Warn!).not.toContain('tailHighVarianceWarning=true');
    expect(normalSimP99Warn!).not.toContain('flagged metric(s)');

    // 6. Standalone top-level flag fallback preserved when no other sections exist
    const standaloneTopP50 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(standaloneTopP50)).toContain(
      'p50 variance flagged (p50HighVarianceWarning=true;',
    );
    const standaloneTopTail = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(standaloneTopTail)).toContain(
      'tail variance flagged (tailHighVarianceWarning=true;',
    );
  });

  it('[R107-3.4] discloses both invalid stored thresholds and invalid caller override in formatComparableMultiRunSpreadSummary', () => {
    const corruptedStoredRes = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.2, p95: 0.1, p99: 0.35 },
      spread: cleanP50,
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;

    const doubleInvalidOverrides: readonly [
      string,
      number | undefined,
      Parameters<typeof formatComparableMultiRunSpreadSummary>[2],
    ][] = [
      ['neg-warn', -0.5, undefined],
      ['nan-warn', Number.NaN, undefined],
      ['inverted-p95-vs-default-p50', undefined, { tailP95WarnThresholdRatio: 0.1 }],
      ['inverted-p99-vs-p95', 0.2, { tailP95WarnThresholdRatio: 0.4, tailP99WarnThresholdRatio: 0.3 }],
      [
        'non-object-options',
        undefined,
        null as unknown as Parameters<typeof formatComparableMultiRunSpreadSummary>[2],
      ],
    ];
    for (const [label, warnArg, optsArg] of doubleInvalidOverrides) {
      const summary = formatComparableMultiRunSpreadSummary(corruptedStoredRes, warnArg, optsArg);
      expect(
        summary,
        `double-invalid ${label} summary must disclose both fallback-defaults and override=<invalid>`,
      ).toContain('thresholds=<invalid:fallback-defaults> (override=<invalid>)');
      const warn = formatComparableHighVarianceWarning(corruptedStoredRes, warnArg, optsArg);
      expect(warn, `double-invalid ${label} warning must not be null`).not.toBeNull();
      expect(warn!).toContain('thresholds=<invalid>');
      expect(warn!).toContain('override=<invalid>');
    }

    // Single-invalid controls: corrupted stored thresholds ONLY (no override or valid override) MUST NOT blame override
    const storedOnlySummary = formatComparableMultiRunSpreadSummary(corruptedStoredRes);
    expect(storedOnlySummary).toContain('thresholds=<invalid:fallback-defaults>');
    expect(storedOnlySummary).not.toContain('override=<invalid>');

    const storedInvalidValidDefaultOverrideSummary = formatComparableMultiRunSpreadSummary(
      corruptedStoredRes,
      0.15,
    );
    expect(storedInvalidValidDefaultOverrideSummary).toContain(
      'thresholds=<invalid:fallback-defaults>',
    );
    expect(storedInvalidValidDefaultOverrideSummary).not.toContain('override=<invalid>');

    const storedInvalidValidCustomOverrideSummary = formatComparableMultiRunSpreadSummary(
      corruptedStoredRes,
      0.3,
    );
    expect(storedInvalidValidCustomOverrideSummary).toContain(
      'thresholds=p50:30%/p95:30%/p99:35% (storedThresholds=<invalid>)',
    );
    expect(storedInvalidValidCustomOverrideSummary).not.toContain('override=<invalid>');

    // Single-invalid control: valid tight stored thresholds + invalid caller override MUST preserve tight thresholds and NOT blame storedThresholds
    const validTightStoredRes = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.05, p95: 0.1, p99: 0.15 },
      spread: cleanP50,
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const tightInvalidOverrideSummary = formatComparableMultiRunSpreadSummary(
      validTightStoredRes,
      Number.NaN,
    );
    expect(tightInvalidOverrideSummary).toContain(
      'thresholds=p50:5%/p95:10%/p99:15% (override=<invalid>)',
    );
    expect(tightInvalidOverrideSummary).not.toContain('storedThresholds=<invalid>');
  });
});

describe('[R108-2 / R108-3] formatRunSummary missing-timeline difficultyGate parity and inspectMetricSpread partial/missing-bounds hardening', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const makeR108TideEntry = (
    tide: number,
    hpStart: number,
    hpEnd: number,
    hpLost: number,
  ): PlaytestRunReport['gameplay']['tideTimeline'][number] => ({
    tide,
    startTick: (tide - 1) * 100,
    endTick: tide * 100,
    hpStart,
    hpEnd,
    hpLost,
    killsInTide: 20,
    overheatsInTide: 0,
    peakConcurrent: 4,
    combatFrames: 100,
    redlineFrames: 0,
    overheatedFrames: 0,
    throttleTierFrames: [0, 100, 0, 0] as const,
  });

  const makeR108RunReport = (overrides?: {
    readonly mode?: PlaytestRunReport['mode'];
    readonly gameplay?: Partial<PlaytestRunReport['gameplay']>;
    readonly difficultyGate?: Record<string, unknown>;
  }): PlaytestRunReport => {
    const mode = overrides?.mode ?? 'normal';
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: 'defeat',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'dumb',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261129,
      requestedSeed: 20261129,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 0,
      maxHp: 120,
      finalTide: 12,
      finalTick: 1200,
      renderedFrames: 100,
      warmupFrames: 0,
      measuredFrames: 100,
      combatFrames: 100,
      kills: 200,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, 100, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 200 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: null,
      ...overrides?.gameplay,
    };
    const cfw = { count: 100, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.5, p99: 3.5, max: 4.0 };
    const computedGate = evaluateDifficultyGate(gameplay, mode);
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261129',
      mode,
      policy: gameplay.policy,
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: gameplay.startTide,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: gameplay.policy,
        policyVersion: gameplay.policy === 'dumb' ? 'dumb-v1' : 'tactical-v1',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        viewport: {
          width: 540,
          height: 960,
          dpr: 1,
          mobile: false,
          backingWidth: 540,
          backingHeight: 960,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: (overrides?.difficultyGate ??
        computedGate) as unknown as PlaytestRunReport['difficultyGate'],
      performance: {
        wallDurationMs: 400,
        combatWallDurationMs: 400,
        screenshotPauseMs: 0,
        warmupFrames: gameplay.warmupFrames,
        measuredFrames: gameplay.measuredFrames,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs: { count: 99, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
        frameWorkMs: cfw,
        combatRafDtMs: { count: 99, min: 4, avg: 4, p50: 4, p95: 4, p99: 4, max: 4 },
        combatFrameWorkMs: cfw,
        simActiveCombatFrameWorkMs: cfw,
        perfByTide: {
          '1': {
            combatFrames: 100,
            simActiveCombatFrames: 100,
            peakConcurrent: 4,
            frameWorkMs: cfw,
            simActiveFrameWorkMs: cfw,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: 100,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: 100, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 100, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 100, usedMb: 20 },
        ]),
      },
      screenshots: [],
      consoleErrors: [],
    };
  };

  it('[R108-2] accepts all 4 legitimate evaluateDifficultyGate null-hpLostThroughTide10 outputs across dumb & tactical policies while failing closed on spoofed/mismatched contexts', () => {
    // 1. All 4 verified R108-2 legitimate round-trips (+ boundary variants) from evaluateDifficultyGate -> validateDifficultyGateIntegrity -> formatRunSummary
    const legitimateCases: readonly [
      string,
      Partial<PlaytestRunReport['gameplay']>,
      boolean,
      readonly string[],
    ][] = [
      // (1) tactical T5 defeat -> tactical_died_before_t8
      [
        'tactical-t5-defeat-empty',
        { policy: 'tactical', finalTide: 5, outcome: 'defeat', tideTimeline: [] },
        false,
        ['tactical_died_before_t8'],
      ],
      [
        'tactical-t7-defeat-empty',
        { policy: 'tactical', finalTide: 7, outcome: 'defeat', tideTimeline: [] },
        false,
        ['tactical_died_before_t8'],
      ],
      // (2) dumb T9 defeat -> alarms: [], passed: true
      [
        'dumb-t9-defeat-empty',
        { policy: 'dumb', finalTide: 9, outcome: 'defeat', tideTimeline: [] },
        true,
        [],
      ],
      [
        'dumb-t1-defeat-empty',
        { policy: 'dumb', finalTide: 1, outcome: 'defeat', tideTimeline: [] },
        true,
        [],
      ],
      [
        'dumb-t7-timeout-empty',
        { policy: 'dumb', finalTide: 7, outcome: 'timeout', finalHp: 80, tideTimeline: [] },
        true,
        [],
      ],
      // (3) tactical T12 victory -> alarms: [], passed: true
      [
        'tactical-t12-victory-t11-t12-only',
        {
          policy: 'tactical',
          finalTide: 12,
          outcome: 'victory',
          finalHp: 120,
          tideTimeline: [makeR108TideEntry(11, 120, 120, 0), makeR108TideEntry(12, 120, 120, 0)],
        },
        true,
        [],
      ],
      [
        'tactical-t12-victory-empty',
        { policy: 'tactical', finalTide: 12, outcome: 'victory', finalHp: 120, tideTimeline: [] },
        true,
        [],
      ],
      [
        'tactical-t8-defeat-empty',
        { policy: 'tactical', finalTide: 8, outcome: 'defeat', tideTimeline: [] },
        true,
        [],
      ],
      [
        'tactical-t5-timeout-empty',
        { policy: 'tactical', finalTide: 5, outcome: 'timeout', finalHp: 100, tideTimeline: [] },
        true,
        [],
      ],
      // (4) dumb T5 victory -> dumb_cleared_t20
      [
        'dumb-t5-victory-empty',
        { policy: 'dumb', finalTide: 5, outcome: 'victory', finalHp: 120, tideTimeline: [] },
        false,
        ['dumb_cleared_t20'],
      ],
      [
        'dumb-t9-victory-empty',
        { policy: 'dumb', finalTide: 9, outcome: 'victory', finalHp: 120, tideTimeline: [] },
        false,
        ['dumb_cleared_t20'],
      ],
    ];

    for (const [label, gameplayOverride, expectedPassed, expectedCodes] of legitimateCases) {
      const report = makeR108RunReport({ gameplay: gameplayOverride });
      expect(report.difficultyGate.evaluated, `${label} evaluated`).toBe(true);
      expect(report.difficultyGate.passed, `${label} passed`).toBe(expectedPassed);
      expect(report.difficultyGate.hpLostThroughTide10, `${label} hpLostT10`).toBeNull();
      expect(
        report.difficultyGate.alarms.map((a) => a.code),
        `${label} alarm codes`,
      ).toEqual([...expectedCodes]);
      expect(
        validateDifficultyGateIntegrity(report, `R108-2-${label}`),
        `${label} validateDifficultyGateIntegrity`,
      ).toEqual([]);

      const out = formatRunSummary(`R108-2-${label}`, report);
      expect(out, `${label} MUST NOT emit difficultyGate: <invalid>`).not.toContain(
        'difficultyGate: <invalid>',
      );
      if (expectedPassed) {
        expect(out, `${label} must emit PASS (T1-T10 hpLost=n/a)`).toContain(
          '  difficultyGate: PASS (T1-T10 hpLost=n/a)',
        );
      } else {
        for (const alarm of report.difficultyGate.alarms) {
          expect(out, `${label} must emit alarm message`).toContain(`  ${alarm.message}`);
        }
      }
    }

    // 2. Spoofed / mismatched null hpLostThroughTide10 contexts MUST STILL emit difficultyGate: <invalid>
    const alarmMsg = '[DIFFICULTY ALARM] synthetic gate alarm';
    const spoofedCases: readonly [string, PlaytestRunReport][] = [
      [
        'tactical-t5-defeat-suppressed-pass',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 5, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t5-defeat-wrong-code',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 5, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'tactical-t5-defeat-wrong-notify-tide-qa',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 5, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [{ code: 'tactical_died_before_t8', notify: '@tide-qa', message: alarmMsg }],
          },
        }),
      ],
      [
        'tactical-t8-defeat-bogus-t8-alarm',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 8, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [{ code: 'tactical_died_before_t8', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'tactical-t5-victory-bogus-t8-alarm',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 5, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [{ code: 'tactical_died_before_t8', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'dumb-t5-victory-suppressed-pass',
        makeR108RunReport({
          gameplay: { policy: 'dumb', finalTide: 5, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'dumb-t5-victory-extra-t10-alarm',
        makeR108RunReport({
          gameplay: { policy: 'dumb', finalTide: 5, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [
              { code: 'dumb_no_damage_past_t10', notify: '@tide-sys', message: alarmMsg },
              { code: 'dumb_cleared_t20', notify: '@tide-sys', message: alarmMsg },
            ],
          },
        }),
      ],
      [
        'dumb-t9-defeat-bogus-alarm',
        makeR108RunReport({
          gameplay: { policy: 'dumb', finalTide: 9, outcome: 'defeat', tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [{ code: 'dumb_zero_damage_t1_t9', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'tactical-t12-victory-with-t1-entry-forged-null',
        makeR108RunReport({
          gameplay: {
            policy: 'tactical',
            finalTide: 12,
            outcome: 'victory',
            finalHp: 120,
            tideTimeline: [makeR108TideEntry(1, 120, 100, 20)],
          },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'dumb-t9-defeat-with-t3-entry-forged-null',
        makeR108RunReport({
          gameplay: {
            policy: 'dumb',
            finalTide: 9,
            outcome: 'defeat',
            tideTimeline: [makeR108TideEntry(3, 120, 80, 40)],
          },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t5-defeat-with-t1-entry-forged-null',
        makeR108RunReport({
          gameplay: {
            policy: 'tactical',
            finalTide: 5,
            outcome: 'defeat',
            tideTimeline: [makeR108TideEntry(1, 120, 100, 20)],
          },
          difficultyGate: {
            evaluated: true,
            passed: false,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [{ code: 'tactical_died_before_t8', notify: '@tide-sys', message: alarmMsg }],
          },
        }),
      ],
      [
        'tactical-t12-victory-contradictory-hp9',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 12, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: 15,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t12-victory-contradictory-hpByTide-t1',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 12, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            hpByTide: { '1': 120 },
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t12-victory-malformed-hpByTide-null',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 12, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            hpByTide: null,
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t12-victory-warmup-nonzero',
        makeR108RunReport({
          gameplay: {
            policy: 'tactical',
            warmupFrames: 30,
            finalTide: 12,
            outcome: 'victory',
            finalHp: 120,
            tideTimeline: [],
          },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t12-victory-jump-start',
        makeR108RunReport({
          gameplay: {
            policy: 'tactical',
            startTide: 5,
            finalTide: 12,
            outcome: 'victory',
            finalHp: 120,
            tideTimeline: [],
          },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t12-victory-stress-mode',
        makeR108RunReport({
          mode: 'stress',
          gameplay: { policy: 'tactical', finalTide: 12, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'unknown-policy-forged-pass-null',
        makeR108RunReport({
          gameplay: {
            policy: 'custom' as unknown as PlaytestRunReport['gameplay']['policy'],
            finalTide: 12,
            outcome: 'victory',
            finalHp: 120,
            tideTimeline: [],
          },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'finalTide-zero-forged-pass-null',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 0, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            hpLostThroughTide10: null,
            alarms: [],
          },
        }),
      ],
      [
        'tactical-t12-victory-omitted-hp10',
        makeR108RunReport({
          gameplay: { policy: 'tactical', finalTide: 12, outcome: 'victory', finalHp: 120, tideTimeline: [] },
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide9: null,
            alarms: [],
          },
        }),
      ],
    ];

    for (const [label, report] of spoofedCases) {
      const out = formatRunSummary(`R108-2-Spoof-${label}`, report);
      expect(out, `spoofed case=${label} MUST emit difficultyGate: <invalid>`).toContain(
        'difficultyGate: <invalid>',
      );
      expect(out, `spoofed case=${label} MUST NOT emit difficultyGate: PASS`).not.toContain(
        'difficultyGate: PASS',
      );
    }

    // Inherited hpLostThroughTide10: null on Object.prototype MUST NOT pass PASS branch
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'hpLostThroughTide10', {
      value: null,
      configurable: true,
      writable: true,
    });
    try {
      const protoNullPass = makeR108RunReport({
        gameplay: { policy: 'tactical', finalTide: 12, outcome: 'victory', finalHp: 120, tideTimeline: [] },
        difficultyGate: { evaluated: true, passed: true, alarms: [] },
      });
      const out = formatRunSummary('R108-2-ProtoNullPass', protoNullPass);
      expect(out).toContain('difficultyGate: <invalid>');
      expect(out).not.toContain('difficultyGate: PASS');
    } finally {
      delete objProto['hpLostThroughTide10'];
    }
  });

  it('[R108-3] catches forged low/high/omitted spreadRatio and partial/missing bounds across all 6 metrics while preserving rounding tolerance and prototype-stripped legacy guards', () => {
    const cleanP50 = { count: 3, min: 1.5, median: 1.55, max: 1.6, spreadRatio: 0.0645, highVarianceWarning: false };
    const cleanP95 = { count: 3, min: 2.0, median: 2.1, max: 2.2, spreadRatio: 0.0952, highVarianceWarning: false };
    const cleanP99 = { count: 3, min: 3.0, median: 3.1, max: 3.2, spreadRatio: 0.0645, highVarianceWarning: false };

    // 1. Exact R108-3 repro #1: omits median, forged low spreadRatio (provable lower bound (5-1)/5 = 80.0% > 15%)
    const repro1 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 1.0, max: 5.0, spreadRatio: 0.05, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warn1 = formatComparableHighVarianceWarning(repro1);
    expect(warn1).not.toBeNull();
    expect(warn1!).toContain('invalid sample(s): p50(min=1ms, median=<missing>, max=5ms)');
    expect(warn1!).toContain('p50(derived>=80.0% > 15%, spreadRatio=5.0% != derived, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(repro1)).toContain('highVarianceWarning=true');
    expect(formatComparableMultiRunSpreadSummary(repro1)).not.toContain('highVarianceWarning=false');

    // 2. Exact R108-3 repro #2: omits median AND spreadRatio (provable lower bound 80.0% > 15%)
    const repro2 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 1.0, max: 5.0, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warn2 = formatComparableHighVarianceWarning(repro2);
    expect(warn2).not.toBeNull();
    expect(warn2!).toContain('invalid sample(s): p50(min=1ms, median=<missing>, max=5ms)');
    expect(warn2!).toContain('p50(derived>=80.0% > 15%, spreadRatio=<missing>, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(repro2)).toContain('highVarianceWarning=true');
    expect(formatComparableMultiRunSpreadSummary(repro2)).not.toContain('highVarianceWarning=false');

    // 3. Exact R108-3 repro #3: omits min, forged low spreadRatio (provable lower bound (5-2)/2 = 150.0% > 15%)
    const repro3 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, median: 2.0, max: 5.0, spreadRatio: 0.05, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warn3 = formatComparableHighVarianceWarning(repro3);
    expect(warn3).not.toBeNull();
    expect(warn3!).toContain('invalid sample(s): p50(min=<missing>, median=2ms, max=5ms)');
    expect(warn3!).toContain('p50(derived>=150.0% > 15%, spreadRatio=5.0% != derived, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(repro3)).toContain('highVarianceWarning=true');
    expect(formatComparableMultiRunSpreadSummary(repro3)).not.toContain('highVarianceWarning=false');

    // 4. Exact R108-3 repro #4: omits ALL bounds AND spreadRatio, claims highVarianceWarning: false
    const repro4 = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warn4 = formatComparableHighVarianceWarning(repro4);
    expect(warn4).not.toBeNull();
    expect(warn4!).toContain('invalid sample(s): p50(min=<missing>, median=<missing>, max=<missing>)');
    expect(warn4!).toContain('p50(spreadRatio=<missing>, highVarianceWarning=false)');
    const summary4 = formatComparableMultiRunSpreadSummary(repro4);
    expect(summary4).toContain('highVarianceWarning=<invalid>');
    expect(summary4).not.toContain('highVarianceWarning=false');

    // 5. Missing max (min + median only): lower bound (2-1)/2 = 50.0% > 15%, and sub-threshold forged low (1.1-1.0)/1.1 = 9.1% vs 1.0%
    const missingMaxExceeded = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 1.0, median: 2.0, spreadRatio: 0.05, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warnMissingMax = formatComparableHighVarianceWarning(missingMaxExceeded);
    expect(warnMissingMax).not.toBeNull();
    expect(warnMissingMax!).toContain('invalid sample(s): p50(min=1ms, median=2ms, max=<missing>)');
    expect(warnMissingMax!).toContain('p50(derived>=50.0% > 15%, spreadRatio=5.0% != derived, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(missingMaxExceeded)).toContain('highVarianceWarning=true');

    const missingMaxSubThresholdForged = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 1.0, median: 1.1, spreadRatio: 0.01, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warnMissingMaxSub = formatComparableHighVarianceWarning(missingMaxSubThresholdForged);
    expect(warnMissingMaxSub).not.toBeNull();
    expect(warnMissingMaxSub!).toContain('invalid sample(s): p50(min=1ms, median=1.1ms, max=<missing>)');
    expect(warnMissingMaxSub!).toContain('p50(spreadRatio=1.0% != derived >=9.1%, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(missingMaxSubThresholdForged)).toContain(
      'highVarianceWarning=<invalid>',
    );

    // 6. Missing median with upper-bound violation (min===max===2.0 with forged ratio 0.05, and min=1, max=2 with ratio 5.0 > 100%)
    const equalMinMaxForged = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 2.0, max: 2.0, spreadRatio: 0.05, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warnEqualMinMax = formatComparableHighVarianceWarning(equalMinMaxForged);
    expect(warnEqualMinMax).not.toBeNull();
    expect(warnEqualMinMax!).toContain('invalid sample(s): p50(min=2ms, median=<missing>, max=2ms)');
    expect(warnEqualMinMax!).toContain('p50(spreadRatio=5.0% != derived <=0.0%, highVarianceWarning=false)');
    expect(formatComparableMultiRunSpreadSummary(equalMinMaxForged)).toContain('highVarianceWarning=<invalid>');

    const missingMedianOverUpper = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 1.0, max: 2.0, spreadRatio: 5.0, highVarianceWarning: true },
      p50HighVarianceWarning: true,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warnOverUpper = formatComparableHighVarianceWarning(missingMedianOverUpper);
    expect(warnOverUpper).not.toBeNull();
    expect(warnOverUpper!).toContain('p50=500.0% (> 15%)');
    expect(warnOverUpper!).toContain('invalid ratio(s): p50(spreadRatio=500.0% != derived <=100.0%)');

    // 7. Deleting 1, 2, or all 3 bounds while forging low ratio / clean claim NEVER silently passes
    const deleteBoundAttacks: readonly [string, Record<string, unknown>, string][] = [
      [
        'delete-min-only',
        { count: 3, median: 2.0, max: 2.0, spreadRatio: 0.05, highVarianceWarning: false },
        'p50(min=<missing>, median=2ms, max=2ms)',
      ],
      [
        'delete-min-and-max',
        { count: 3, median: 2.0, spreadRatio: 0.05, highVarianceWarning: false },
        'p50(min=<missing>, median=2ms, max=<missing>)',
      ],
      [
        'delete-all-three-bounds',
        { count: 3, spreadRatio: 0.05, highVarianceWarning: false },
        'p50(min=<missing>, median=<missing>, max=<missing>)',
      ],
    ];
    for (const [label, badSpread, expectedSample] of deleteBoundAttacks) {
      const input = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: badSpread,
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const warn = formatComparableHighVarianceWarning(input);
      expect(warn, `${label} must emit warning`).not.toBeNull();
      expect(warn!, `${label} must report missing sample bounds`).toContain(
        `invalid sample(s): ${expectedSample}`,
      );
      const summary = formatComparableMultiRunSpreadSummary(input);
      expect(summary, `${label} must NOT print highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );
      expect(summary, `${label} must print highVarianceWarning=<invalid>`).toContain(
        'highVarianceWarning=<invalid>',
      );
    }

    // 8. Top-level p50HighVarianceWarning=false with bare { count: 3 } metric MUST fail closed
    const bareWithTopFalse = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const warnBareTopFalse = formatComparableHighVarianceWarning(bareWithTopFalse);
    expect(warnBareTopFalse).not.toBeNull();
    expect(warnBareTopFalse!).toContain('spreadRatio=<missing>');
    expect(formatComparableMultiRunSpreadSummary(bareWithTopFalse)).toContain(
      'highVarianceWarning=<invalid>',
    );

    // 9. Unflagged partial bounds WITHOUT any own flags or spreadRatio STILL catch provable lower-bound breach
    const unflaggedNoRatioBreach = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 1.0, max: 5.0 },
    } as unknown as SpreadInput;
    const warnUnflaggedBreach = formatComparableHighVarianceWarning(unflaggedNoRatioBreach);
    expect(warnUnflaggedBreach).not.toBeNull();
    expect(warnUnflaggedBreach!).toContain('derived>=80.0% > 15%, spreadRatio=<missing>');
    expect(warnUnflaggedBreach!).not.toContain('got undefined');
    expect(formatComparableMultiRunSpreadSummary(unflaggedNoRatioBreach)).toContain(
      'highVarianceWarning=true',
    );

    // 10. All 6 metric slots catch R108-3 partial-bound forgery and bare { count: 3, highVarianceWarning: false }
    const badPartial = { count: 3, min: 1.0, max: 5.0, spreadRatio: 0.05, highVarianceWarning: false };
    const badBare = { count: 3, highVarianceWarning: false };
    const slotBuilders: readonly [string, string, string, (bad: Record<string, unknown>) => SpreadInput][] = [
      [
        'p50',
        '15%',
        'highVarianceWarning',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: bad,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p50',
        '15%',
        'highVarianceWarning',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: bad,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'p95',
        '25%',
        'tailHighVarianceWarning',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: bad, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'p99',
        '35%',
        'tailHighVarianceWarning',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: bad },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p95',
        '25%',
        'tailHighVarianceWarning',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: bad, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p99',
        '35%',
        'tailHighVarianceWarning',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: bad },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
    ];
    for (const [slotName, thrPct, summaryFlag, build] of slotBuilders) {
      const partialRes = build(badPartial);
      const partialW = formatComparableHighVarianceWarning(partialRes);
      expect(partialW, `${slotName} partial must warn`).not.toBeNull();
      expect(partialW!).toContain(`${slotName}(derived>=80.0% > ${thrPct}, spreadRatio=5.0% != derived`);
      expect(formatComparableMultiRunSpreadSummary(partialRes)).toContain(`${summaryFlag}=true`);

      const bareRes = build(badBare);
      const bareW = formatComparableHighVarianceWarning(bareRes);
      expect(bareW, `${slotName} bare must warn`).not.toBeNull();
      expect(bareW!).toContain(`${slotName}(spreadRatio=<missing>, highVarianceWarning=false)`);
      expect(formatComparableMultiRunSpreadSummary(bareRes)).toContain(`${summaryFlag}=<invalid>`);
    }

    // 11. Rounding-boundary tolerance on partial bounds: [1.499, ?, 1.725] allows 0.15 without spurious != derived
    const roundingBoundaryPartial = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { count: 3, min: 1.499, max: 1.725, spreadRatio: 0.15, highVarianceWarning: false },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const roundingPartialWarn = formatComparableHighVarianceWarning(roundingBoundaryPartial);
    expect(roundingPartialWarn).not.toBeNull();
    expect(roundingPartialWarn!).toContain('invalid sample(s): p50(min=1.499ms, median=<missing>, max=1.725ms)');
    expect(roundingPartialWarn!).not.toContain('!= derived');
    expect(formatComparableMultiRunSpreadSummary(roundingBoundaryPartial)).toContain(
      'highVarianceWarning=<invalid>',
    );

    // 12. Prototype pollution MUST NOT satisfy own bounds or own spreadRatio on bare { count: 3, highVarianceWarning: false }
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'min', { value: 1.9, configurable: true, writable: true });
    Object.defineProperty(objProto, 'median', { value: 2.0, configurable: true, writable: true });
    Object.defineProperty(objProto, 'max', { value: 2.0, configurable: true, writable: true });
    Object.defineProperty(objProto, 'spreadRatio', { value: 0.05, configurable: true, writable: true });
    try {
      const protoBare = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: { count: 3, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const protoBareWarn = formatComparableHighVarianceWarning(protoBare);
      expect(protoBareWarn).not.toBeNull();
      expect(protoBareWarn!).toContain('min=<missing>, median=<missing>, max=<missing>');
      expect(protoBareWarn!).toContain('spreadRatio=<missing>');
      expect(formatComparableMultiRunSpreadSummary(protoBare)).toContain('highVarianceWarning=<invalid>');
    } finally {
      delete objProto['min'];
      delete objProto['median'];
      delete objProto['max'];
      delete objProto['spreadRatio'];
    }
  });
});

describe('[R109-6] Safe-integer count enforcement and unflagged !validSamples fail-closed symmetry across spread warning & summary formatters', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const cleanP50 = {
    count: 3,
    min: 1.5,
    median: 1.55,
    max: 1.6,
    spreadRatio: 0.0645,
    highVarianceWarning: false,
  };
  const cleanP95 = {
    count: 3,
    min: 2.0,
    median: 2.1,
    max: 2.2,
    spreadRatio: 0.0952,
    highVarianceWarning: false,
  };
  const cleanP99 = {
    count: 3,
    min: 3.0,
    median: 3.1,
    max: 3.2,
    spreadRatio: 0.0645,
    highVarianceWarning: false,
  };

  it('[R109-6] rejects non-safe-integer, fractional, negative, non-finite, non-number, and omitted count fail-closed across warning and summary formatters', () => {
    const invalidCountCases: readonly [string, Record<string, unknown>, string, string][] = [
      [
        'fractional-2.5-forged-low',
        { count: 2.5, min: 1, median: 2, max: 5, spreadRatio: 0.05, highVarianceWarning: false },
        'p50(count=<invalid> (got 2.5))',
        'count=<invalid:2.5>',
      ],
      [
        'fractional-2.5-consistent-bounds',
        { count: 2.5, min: 1.5, median: 1.55, max: 1.6, spreadRatio: 0.0645, highVarianceWarning: false },
        'p50(count=<invalid> (got 2.5))',
        'count=<invalid:2.5>',
      ],
      [
        'fractional-1.5',
        { count: 1.5, min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        'p50(count=<invalid> (got 1.5))',
        'count=<invalid:1.5>',
      ],
      [
        'unsafe-int-max-safe-plus-1',
        {
          count: Number.MAX_SAFE_INTEGER + 1,
          min: 1.5,
          median: 1.55,
          max: 1.6,
          spreadRatio: 0.0645,
          highVarianceWarning: false,
        },
        `p50(count=<invalid> (got ${String(Number.MAX_SAFE_INTEGER + 1)}))`,
        `count=<invalid:${String(Number.MAX_SAFE_INTEGER + 1)}>`,
      ],
      [
        'unsafe-max-value',
        {
          count: Number.MAX_VALUE,
          min: 1.5,
          median: 1.55,
          max: 1.6,
          spreadRatio: 0.0645,
          highVarianceWarning: false,
        },
        `p50(count=<invalid> (got ${String(Number.MAX_VALUE)}))`,
        `count=<invalid:${String(Number.MAX_VALUE)}>`,
      ],
      [
        'negative-count',
        { count: -1, min: 0, median: 0, max: 0, spreadRatio: 0, highVarianceWarning: false },
        'p50(count=<invalid> (got -1))',
        'count=<invalid:-1>',
      ],
      [
        'nan-count',
        { count: Number.NaN, min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        'p50(count=<invalid> (got NaN))',
        'count=<invalid:NaN>',
      ],
      [
        'pos-inf-count',
        {
          count: Number.POSITIVE_INFINITY,
          min: 1.5,
          median: 1.5,
          max: 1.5,
          spreadRatio: 0,
          highVarianceWarning: false,
        },
        'p50(count=<invalid> (got Infinity))',
        'count=<invalid:Infinity>',
      ],
      [
        'string-count',
        { count: '3', min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        'p50(count=<invalid> (got 3))',
        'count=<invalid:3>',
      ],
      [
        'null-count',
        { count: null, min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        'p50(count=<invalid> (got null))',
        'count=<invalid:null>',
      ],
      [
        'own-undefined-count',
        { count: undefined, min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        'p50(count=<invalid> (got undefined))',
        'count=<invalid:undefined>',
      ],
      [
        'null-proto-count',
        {
          count: Object.create(null),
          min: 1.5,
          median: 1.5,
          max: 1.5,
          spreadRatio: 0,
          highVarianceWarning: false,
        },
        'p50(count=<invalid> (got [object]))',
        'count=<invalid:[object]>',
      ],
      [
        'omitted-count',
        { min: 1, median: 2, max: 5, spreadRatio: 0.05, highVarianceWarning: false },
        'p50(count=<missing>)',
        'count=n/a',
      ],
    ];

    for (const [label, badSpread, expectedWarn, expectedCountToken] of invalidCountCases) {
      const res = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: badSpread,
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const warn = formatComparableHighVarianceWarning(res);
      expect(warn, `invalid count case=${label} must emit warning`).not.toBeNull();
      expect(warn!, `invalid count case=${label} must cite invalid/missing count`).toContain(
        `invalid sample(s): ${expectedWarn}`,
      );
      const summary = formatComparableMultiRunSpreadSummary(res);
      expect(summary, `invalid count case=${label} summary must NOT print highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );
      expect(summary, `invalid count case=${label} summary must print highVarianceWarning=<invalid>`).toContain(
        'highVarianceWarning=<invalid>',
      );
      expect(summary, `invalid count case=${label} summary must mark count`).toContain(expectedCountToken);
    }

    // Invalid count (2.5) with omitted metric & top-level flags STILL fails closed
    const omittedFlagBadCount = {
      comparable: true,
      issues: [],
      spread: { count: 2.5, min: 1, median: 2, max: 5, spreadRatio: 0.05 },
    } as unknown as SpreadInput;
    const omittedFlagWarn = formatComparableHighVarianceWarning(omittedFlagBadCount);
    expect(omittedFlagWarn).not.toBeNull();
    expect(omittedFlagWarn!).toContain('invalid sample(s): p50(count=<invalid> (got 2.5))');
    expect(formatComparableMultiRunSpreadSummary(omittedFlagBadCount)).toContain(
      'highVarianceWarning=<invalid>',
    );
  });

  it('[R109-6] fails closed symmetrically when metricFlag.value !== true and !validSamples (count=0/1/missing/invalid) carries corrupted bounds or ratios across all 6 metric slots', () => {
    // 1. Exact R109-6 repros with highVarianceWarning: false AND with highVarianceWarning omitted
    const unflaggedCorruptCases: readonly [string, Record<string, unknown>, readonly string[]][] = [
      [
        'count1-inverted-and-neg-ratio-false',
        { count: 1, min: 5, median: 2, max: 1, spreadRatio: -0.5, highVarianceWarning: false },
        [
          'invalid sample(s): p50(min=5ms, median=2ms, max=1ms)',
          'p50(spreadRatio=<invalid> (got -0.5), highVarianceWarning=false)',
        ],
      ],
      [
        'count1-inverted-and-neg-ratio-omitted',
        { count: 1, min: 5, median: 2, max: 1, spreadRatio: -0.5 },
        [
          'invalid sample(s): p50(min=5ms, median=2ms, max=1ms)',
          'p50(spreadRatio=<invalid> (got -0.5))',
        ],
      ],
      [
        'count1-nan-min-and-string-ratio-false',
        { count: 1, min: Number.NaN, spreadRatio: 'bad', highVarianceWarning: false },
        [
          'invalid sample(s): p50(min=NaNms)',
          'p50(spreadRatio=<invalid> (got bad), highVarianceWarning=false)',
        ],
      ],
      [
        'count1-unequal-bounds-and-nonzero-ratio',
        { count: 1, min: 1, median: 2, max: 5, spreadRatio: 0.05, highVarianceWarning: false },
        [
          'invalid sample(s): p50(count=1, min=1ms, median=2ms, max=5ms)',
          'p50(spreadRatio=5.0% != derived 0.0%, highVarianceWarning=false)',
        ],
      ],
      [
        'count1-pos-inf-ratio',
        {
          count: 1,
          min: 2,
          median: 2,
          max: 2,
          spreadRatio: Number.POSITIVE_INFINITY,
          highVarianceWarning: false,
        },
        ['p50(spreadRatio=Infinity != derived 0.0%, highVarianceWarning=false)'],
      ],
      [
        'count0-nan-min',
        { count: 0, min: Number.NaN, median: 0, max: 0, spreadRatio: 0, highVarianceWarning: false },
        ['invalid sample(s): p50(min=NaNms, median=0ms, max=0ms)'],
      ],
      [
        'count0-inverted-bounds',
        { count: 0, min: 5, median: 2, max: 1, spreadRatio: 0, highVarianceWarning: false },
        ['invalid sample(s): p50(min=5ms, median=2ms, max=1ms)'],
      ],
      [
        'count0-nonzero-bounds',
        { count: 0, min: 1, median: 1, max: 1, spreadRatio: 0, highVarianceWarning: false },
        ['invalid sample(s): p50(count=0, min=1ms, median=1ms, max=1ms)'],
      ],
      [
        'count0-neg-ratio',
        { count: 0, min: 0, median: 0, max: 0, spreadRatio: -0.5, highVarianceWarning: false },
        ['p50(spreadRatio=<invalid> (got -0.5), highVarianceWarning=false)'],
      ],
      [
        'count0-nan-ratio',
        { count: 0, min: 0, median: 0, max: 0, spreadRatio: Number.NaN, highVarianceWarning: false },
        ['p50(spreadRatio=<invalid> (got NaN), highVarianceWarning=false)'],
      ],
      [
        'missing-count-inverted-and-neg-ratio',
        { min: 5, median: 2, max: 1, spreadRatio: -0.5, highVarianceWarning: false },
        [
          'invalid sample(s): p50(count=<missing>, min=5ms, median=2ms, max=1ms)',
          'p50(spreadRatio=<invalid> (got -0.5), highVarianceWarning=false)',
        ],
      ],
      [
        'count2.5-with-pos-inf-ratio',
        {
          count: 2.5,
          min: 1,
          median: 2,
          max: 5,
          spreadRatio: Number.POSITIVE_INFINITY,
          highVarianceWarning: false,
        },
        [
          'invalid sample(s): p50(count=<invalid> (got 2.5))',
          'p50(spreadRatio=<invalid> (got Infinity), highVarianceWarning=false)',
        ],
      ],
    ];

    for (const [label, badSpread, expectedFragments] of unflaggedCorruptCases) {
      const hasOwnFlag = Object.prototype.hasOwnProperty.call(badSpread, 'highVarianceWarning');
      const res = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: badSpread,
        ...(hasOwnFlag ? { p50HighVarianceWarning: false } : {}),
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const warn = formatComparableHighVarianceWarning(res);
      expect(warn, `unflagged !validSamples case=${label} must emit warning`).not.toBeNull();
      for (const frag of expectedFragments) {
        expect(warn!, `unflagged !validSamples case=${label} missing fragment`).toContain(frag);
      }
      const summary = formatComparableMultiRunSpreadSummary(res);
      expect(summary, `case=${label} must NOT print highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );
      expect(summary, `case=${label} must print highVarianceWarning=<invalid>`).toContain(
        'highVarianceWarning=<invalid>',
      );
    }

    // 2. All 6 metric slots catch BOTH non-safe-integer count (2.5) AND unflagged count=1 corrupted bounds/ratio
    const badCount25 = {
      count: 2.5,
      min: 1,
      median: 2,
      max: 5,
      spreadRatio: 0.05,
      highVarianceWarning: false,
    };
    const badCount1Corrupt = {
      count: 1,
      min: 5,
      median: 2,
      max: 1,
      spreadRatio: -0.5,
      highVarianceWarning: false,
    };
    const slotSpecs: readonly [
      string,
      'highVarianceWarning' | 'tailHighVarianceWarning',
      string | null,
      (bad: Record<string, unknown>) => SpreadInput,
    ][] = [
      [
        'p50',
        'highVarianceWarning',
        null,
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: bad,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p50',
        'highVarianceWarning',
        'simActiveSpreadRatio=',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: bad,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'p95',
        'tailHighVarianceWarning',
        'p95SpreadRatio=',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: bad, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'p99',
        'tailHighVarianceWarning',
        'p99SpreadRatio=',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: bad },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p95',
        'tailHighVarianceWarning',
        'simActiveP95SpreadRatio=',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: bad, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p99',
        'tailHighVarianceWarning',
        'simActiveP99SpreadRatio=',
        (bad) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: bad },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
    ];

    for (const [slotName, summaryFlag, ratioNotePrefix, build] of slotSpecs) {
      const res25 = build(badCount25);
      const warn25 = formatComparableHighVarianceWarning(res25);
      expect(warn25, `${slotName} count=2.5 must warn`).not.toBeNull();
      expect(warn25!).toContain(`invalid sample(s): ${slotName}(count=<invalid> (got 2.5))`);
      const summary25 = formatComparableMultiRunSpreadSummary(res25);
      expect(summary25, `${slotName} count=2.5 summary must mark ${summaryFlag}=<invalid>`).toContain(
        `${summaryFlag}=<invalid>`,
      );
      expect(summary25, `${slotName} count=2.5 summary must NOT print ${summaryFlag}=false`).not.toContain(
        `${summaryFlag}=false`,
      );
      if (ratioNotePrefix !== null) {
        expect(
          summary25,
          `${slotName} count=2.5 must NOT emit ${ratioNotePrefix} via hasValidSpreadSamples`,
        ).not.toContain(ratioNotePrefix);
      }

      const resC1 = build(badCount1Corrupt);
      const warnC1 = formatComparableHighVarianceWarning(resC1);
      expect(warnC1, `${slotName} count=1 corrupt must warn`).not.toBeNull();
      expect(warnC1!).toContain(`invalid sample(s): ${slotName}(min=5ms, median=2ms, max=1ms)`);
      expect(warnC1!).toContain(
        `${slotName}(spreadRatio=<invalid> (got -0.5), highVarianceWarning=false)`,
      );
      const summaryC1 = formatComparableMultiRunSpreadSummary(resC1);
      expect(summaryC1, `${slotName} count=1 corrupt summary must mark ${summaryFlag}=<invalid>`).toContain(
        `${summaryFlag}=<invalid>`,
      );
      expect(summaryC1, `${slotName} count=1 corrupt summary must NOT print ${summaryFlag}=false`).not.toContain(
        `${summaryFlag}=false`,
      );
    }
  });

  it('[R109-6] preserves zero false positives on legitimate clean count=0, count=1, MAX_SAFE_INTEGER, and prototype-polluted inputs', () => {
    // 1. Clean count=0 and count=1 (full, evaluateMultiRunSpread-produced, and sparse)
    const cleanZeroAndOne: readonly [string, SpreadInput, string][] = [
      [
        'explicit-count0-zero-bounds',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: { count: 0, min: 0, median: 0, max: 0, spreadRatio: 0, highVarianceWarning: false },
          simActiveSpread: evaluateMultiRunSpread([], 0.15),
          tailSpread: {
            p95: evaluateMultiRunSpread([], 0.25),
            p99: evaluateMultiRunSpread([], 0.35),
          },
          simActiveTailSpread: {
            p95: evaluateMultiRunSpread([], 0.25),
            p99: evaluateMultiRunSpread([], 0.35),
          },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'count=0',
      ],
      [
        'explicit-count1-equal-bounds',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: { count: 1, min: 2, median: 2, max: 2, spreadRatio: 0, highVarianceWarning: false },
          simActiveSpread: evaluateMultiRunSpread([2], 0.15),
          tailSpread: {
            p95: evaluateMultiRunSpread([3], 0.25),
            p99: evaluateMultiRunSpread([4], 0.35),
          },
          simActiveTailSpread: {
            p95: evaluateMultiRunSpread([0], 0.25),
            p99: evaluateMultiRunSpread([1.5], 0.35),
          },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'count=1',
      ],
      [
        'sparse-count1-clean',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: { count: 1, spreadRatio: 0, highVarianceWarning: false },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        'count=1',
      ],
      [
        'max-safe-integer-clean',
        {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: {
            count: Number.MAX_SAFE_INTEGER,
            min: 1.5,
            median: 1.55,
            max: 1.6,
            spreadRatio: 0.0645,
            highVarianceWarning: false,
          },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput,
        `count=${String(Number.MAX_SAFE_INTEGER)}`,
      ],
    ];

    for (const [label, cleanInput, expectedCount] of cleanZeroAndOne) {
      expect(
        formatComparableHighVarianceWarning(cleanInput),
        `clean control ${label} must return null`,
      ).toBeNull();
      const summary = formatComparableMultiRunSpreadSummary(cleanInput);
      expect(summary, `clean control ${label} must preserve ${expectedCount}`).toContain(expectedCount);
      expect(summary, `clean control ${label} must print clean false flags`).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );
    }

    // 2. Prototype-pollution guard: Object.prototype.count = 2.5 + poisoned bounds/ratio MUST NOT trigger false positives on clean entries or leak 2.5 into missing-count warnings
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'count', { value: 2.5, configurable: true, writable: true });
    Object.defineProperty(objProto, 'min', { value: Number.NaN, configurable: true, writable: true });
    Object.defineProperty(objProto, 'max', { value: -5, configurable: true, writable: true });
    Object.defineProperty(objProto, 'spreadRatio', { value: -0.5, configurable: true, writable: true });
    try {
      const protoCleanCount0 = {
        comparable: true,
        issues: [],
        spread: { count: 0, min: 0, median: 0, max: 0, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(protoCleanCount0)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(protoCleanCount0)).toContain(
        'count=0 metric=combatFrameWorkMs.p50 min=0ms median=0ms max=0ms spreadRatio=0.0% highVarianceWarning=false tailHighVarianceWarning=false',
      );

      const protoCleanCount1Sparse = {
        comparable: true,
        issues: [],
        spread: { count: 1, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(protoCleanCount1Sparse)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(protoCleanCount1Sparse)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );

      const protoMissingOwnCount = {
        comparable: true,
        issues: [],
        spread: { min: 1.5, median: 1.5, max: 1.5, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const protoMissingWarn = formatComparableHighVarianceWarning(protoMissingOwnCount);
      expect(protoMissingWarn).not.toBeNull();
      expect(protoMissingWarn!).toContain('invalid sample(s): p50(count=<missing>)');
      expect(protoMissingWarn!).not.toContain('2.5');
      const protoMissingSummary = formatComparableMultiRunSpreadSummary(protoMissingOwnCount);
      expect(protoMissingSummary).toContain('count=n/a');
      expect(protoMissingSummary).toContain('highVarianceWarning=<invalid>');
      expect(protoMissingSummary).not.toContain('2.5');
    } finally {
      delete objProto['count'];
      delete objProto['min'];
      delete objProto['max'];
      delete objProto['spreadRatio'];
    }
  });
});

describe('[R110-5] Fail-closed guard for negative !validSamples bounds and non-plain corrupted own sub-records across warning & summary formatters', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];

  const cleanP50 = {
    count: 3,
    min: 1.5,
    median: 1.55,
    max: 1.6,
    spreadRatio: 0.0645,
    highVarianceWarning: false,
  };
  const cleanP95 = {
    count: 3,
    min: 2.0,
    median: 2.1,
    max: 2.2,
    spreadRatio: 0.0952,
    highVarianceWarning: false,
  };
  const cleanP99 = {
    count: 3,
    min: 3.0,
    median: 3.1,
    max: 3.2,
    spreadRatio: 0.0645,
    highVarianceWarning: false,
  };

  it('[R110-5] fails closed on strictly negative (< 0) !validSamples bounds across all 6 metric slots in warning and summary formatters', () => {
    const slotSpecs: readonly [
      string,
      'highVarianceWarning' | 'tailHighVarianceWarning',
      (bad: Record<string, unknown>, omitFlags?: boolean) => SpreadInput,
    ][] = [
      [
        'p50',
        'highVarianceWarning',
        (bad, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: bad,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p50',
        'highVarianceWarning',
        (bad, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: bad,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'p95',
        'tailHighVarianceWarning',
        (bad, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: bad, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'p99',
        'tailHighVarianceWarning',
        (bad, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: bad },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p95',
        'tailHighVarianceWarning',
        (bad, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: bad, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActive.p99',
        'tailHighVarianceWarning',
        (bad, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: bad },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
    ];

    const evalNegSingle = evaluateMultiRunSpread([-5], 0.15) as unknown as Record<string, unknown>;
    // [R111-4A] Producer evaluateMultiRunSpread([-5], 0.15) now flags highVarianceWarning=true on negative single sample
    expect(evalNegSingle['highVarianceWarning']).toBe(true);
    const negativeCases: readonly [
      string,
      Record<string, unknown>,
      string,
      boolean,
      'true' | '<invalid>',
    ][] = [
      ['eval-single-neg5', evalNegSingle, 'min=-5ms, median=-5ms, max=-5ms', false, 'true'],
      [
        'unflagged-single-neg5',
        { count: 1, min: -5, median: -5, max: -5, spreadRatio: 0, highVarianceWarning: false },
        'min=-5ms, median=-5ms, max=-5ms',
        false,
        '<invalid>',
      ],
      [
        'sparse-min-neg5',
        { count: 1, min: -5, spreadRatio: 0, highVarianceWarning: false },
        'min=-5ms',
        false,
        '<invalid>',
      ],
      [
        'sparse-median-neg025',
        { count: 1, median: -0.25, spreadRatio: 0, highVarianceWarning: false },
        'median=-0.25ms',
        false,
        '<invalid>',
      ],
      [
        'sparse-max-neg1',
        { count: 1, max: -1, spreadRatio: 0, highVarianceWarning: false },
        'max=-1ms',
        false,
        '<invalid>',
      ],
      [
        'omitted-flags-neg5',
        { count: 1, min: -5, median: -5, max: -5, spreadRatio: 0 },
        'min=-5ms, median=-5ms, max=-5ms',
        true,
        '<invalid>',
      ],
    ];

    for (const [slotName, summaryFlag, build] of slotSpecs) {
      for (const [
        caseLabel,
        badEntry,
        expectedFields,
        omitFlags,
        expectedSummaryFlag,
      ] of negativeCases) {
        const res = build(badEntry, omitFlags);
        const warn = formatComparableHighVarianceWarning(res);
        expect(warn, `${slotName} / ${caseLabel} must emit warning`).not.toBeNull();
        expect(warn!, `${slotName} / ${caseLabel} must report invalid sample(s)`).toContain(
          `invalid sample(s): ${slotName}(${expectedFields})`,
        );
        const summary = formatComparableMultiRunSpreadSummary(res);
        expect(
          summary,
          `${slotName} / ${caseLabel} summary must mark ${summaryFlag}=${expectedSummaryFlag}`,
        ).toContain(`${summaryFlag}=${expectedSummaryFlag}`);
        expect(
          summary,
          `${slotName} / ${caseLabel} summary must NOT print ${summaryFlag}=false`,
        ).not.toContain(`${summaryFlag}=false`);
      }
    }
  });

  it('[R110-5] fails closed across all 8 own sub-record slots when injected with string/array/number/boolean/Symbol/function/Date corrupted values', () => {
    const slotSpecs: readonly [
      string,
      string,
      'highVarianceWarning' | 'tailHighVarianceWarning',
      (corrupt: unknown, omitFlags?: boolean) => SpreadInput,
    ][] = [
      [
        'spread',
        'p50',
        'highVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: corrupt,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveSpread',
        'simActive.p50',
        'highVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: corrupt,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread',
        'tailSpread',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: corrupt,
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread.p95',
        'p95',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: corrupt, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread.p99',
        'p99',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: corrupt },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread',
        'simActiveTailSpread',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: corrupt,
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread.p95',
        'simActive.p95',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: corrupt, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread.p99',
        'simActive.p99',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: corrupt },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
    ];

    const corruptPayloads: readonly [string, unknown, string][] = [
      ['string', 'corrupt', 'corrupt'],
      ['array', [1, 2], '[array]'],
      ['number', 123, '123'],
      ['boolean', true, 'true'],
      ['symbol', Symbol('bad'), 'Symbol(bad)'],
      ['function', (): number => 1, '[function]'],
      ['date', new Date('2026-01-01T00:00:00.000Z'), '[object]'],
      [
        'date-with-spoofed-tag-and-fields',
        Object.assign(new Date('2026-01-01T00:00:00.000Z'), {
          [Symbol.toStringTag]: 'Object',
          count: 3,
          min: 1.5,
          median: 1.55,
          max: 1.6,
          spreadRatio: 0.0645,
          highVarianceWarning: false,
          p95: cleanP95,
          p99: cleanP99,
        }),
        '[object]',
      ],
      ['map', new Map<string, number>(), '[object]'],
      ['regexp', /bad/, '[object]'],
    ];

    for (const [slotKey, warnLabel, summaryFlag, build] of slotSpecs) {
      for (const [payloadLabel, payload, expectedGot] of corruptPayloads) {
        for (const omitFlags of [false, true]) {
          const res = build(payload, omitFlags);
          const warn = formatComparableHighVarianceWarning(res);
          expect(
            warn,
            `${slotKey} / ${payloadLabel} (omitFlags=${String(omitFlags)}) must emit warning`,
          ).not.toBeNull();
          expect(
            warn!,
            `${slotKey} / ${payloadLabel} must cite invalid sub-record entry`,
          ).toContain(`invalid sample(s): ${warnLabel}(entry=<invalid>, got ${expectedGot})`);

          const summary = formatComparableMultiRunSpreadSummary(res);
          expect(
            summary,
            `${slotKey} / ${payloadLabel} (omitFlags=${String(omitFlags)}) must mark ${summaryFlag}=<invalid>`,
          ).toContain(`${summaryFlag}=<invalid>`);
          expect(
            summary,
            `${slotKey} / ${payloadLabel} (omitFlags=${String(omitFlags)}) must NOT print ${summaryFlag}=false`,
          ).not.toContain(`${summaryFlag}=false`);
        }
      }
    }

    // Verify section attribution: corrupted tailSpread marks tail section so top-level tailHighVarianceWarning=true is NOT duplicated into flagged metric(s)
    const flaggedCorruptTail = {
      comparable: true,
      issues: [],
      spread: cleanP50,
      tailSpread: [1, 2],
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: true,
    } as unknown as SpreadInput;
    const flaggedCorruptTailWarn = formatComparableHighVarianceWarning(flaggedCorruptTail);
    expect(flaggedCorruptTailWarn).not.toBeNull();
    expect(flaggedCorruptTailWarn!).toContain(
      'invalid sample(s): tailSpread(entry=<invalid>, got [array])',
    );
    expect(flaggedCorruptTailWarn!).not.toContain('flagged metric(s): tailHighVarianceWarning=true');
    expect(formatComparableMultiRunSpreadSummary(flaggedCorruptTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=true',
    );
  });

  it('[R110-5] preserves zero false positives for count=1 0ms clean controls, null/undefined/Object.create(null) sub-records, and Object.prototype pollution', () => {
    // 1. Clean count=0 and count=1 0ms controls across all 6 slots
    const cleanZeroSingle = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: evaluateMultiRunSpread([0], 0.15),
      simActiveSpread: { count: 1, min: -0, median: 0, max: 0, spreadRatio: 0, highVarianceWarning: false },
      tailSpread: {
        p95: evaluateMultiRunSpread([0], 0.25),
        p99: evaluateMultiRunSpread([], 0.35),
      },
      simActiveTailSpread: {
        p95: { count: 1, min: 0, spreadRatio: 0, highVarianceWarning: false },
        p99: evaluateMultiRunSpread([2.5], 0.35),
      },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(cleanZeroSingle)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(cleanZeroSingle)).toContain(
      'count=1 metric=combatFrameWorkMs.p50 min=0ms median=0ms max=0ms spreadRatio=0.0% highVarianceWarning=false tailHighVarianceWarning=false',
    );

    // 2. null / undefined sub-record contract preservation (nullTail -> n/a, explicit undefined optional -> false)
    const nullTail = {
      comparable: true,
      issues: [],
      spread: cleanP50,
      p50HighVarianceWarning: false,
      tailSpread: null,
      simActiveTailSpread: null,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(nullTail)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(nullTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    const nullInnerTail = {
      comparable: true,
      issues: [],
      spread: cleanP50,
      simActiveSpread: undefined,
      p50HighVarianceWarning: false,
      tailSpread: { p95: null, p99: undefined },
      simActiveTailSpread: undefined,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(nullInnerTail)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(nullInnerTail)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=n/a',
    );

    // 3. Valid Object.create(null) sub-records work cleanly with zero false positives
    const nullProtoTail = Object.assign(Object.create(null) as Record<string, unknown>, {
      p95: Object.assign(Object.create(null) as Record<string, unknown>, cleanP95),
      p99: Object.assign(Object.create(null) as Record<string, unknown>, cleanP99),
    });
    const nullProtoClean = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: Object.assign(Object.create(null) as Record<string, unknown>, cleanP50),
      tailSpread: nullProtoTail,
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(nullProtoClean)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(nullProtoClean)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );

    // 4. Prototype-pollution guard: poisoned Object.prototype sub-record keys and negative bounds MUST NOT trigger false positives
    const objProto = Object.prototype as Record<string, unknown>;
    Object.defineProperty(objProto, 'spread', { value: 'corrupt', configurable: true, writable: true });
    Object.defineProperty(objProto, 'simActiveSpread', { value: [1, 2], configurable: true, writable: true });
    Object.defineProperty(objProto, 'tailSpread', { value: [1], configurable: true, writable: true });
    Object.defineProperty(objProto, 'simActiveTailSpread', {
      value: new Date('2026-01-01T00:00:00.000Z'),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(objProto, 'p95', { value: Symbol('proto-p95'), configurable: true, writable: true });
    Object.defineProperty(objProto, 'p99', { value: 123, configurable: true, writable: true });
    Object.defineProperty(objProto, 'min', { value: -5, configurable: true, writable: true });
    Object.defineProperty(objProto, 'median', { value: -5, configurable: true, writable: true });
    Object.defineProperty(objProto, 'max', { value: -5, configurable: true, writable: true });
    try {
      const protoSparseCount1 = {
        comparable: true,
        issues: [],
        spread: { count: 1, spreadRatio: 0, highVarianceWarning: false },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(protoSparseCount1)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(protoSparseCount1)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );

      const protoEmptyTail = {
        comparable: true,
        issues: [],
        spread: cleanP50,
        tailSpread: {},
        p50HighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(protoEmptyTail)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(protoEmptyTail)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=n/a',
      );

      const protoOmittedSpread = {
        comparable: true,
        issues: [],
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(protoOmittedSpread)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(protoOmittedSpread)).toContain(
        'highVarianceWarning=n/a tailHighVarianceWarning=n/a',
      );
    } finally {
      delete objProto['spread'];
      delete objProto['simActiveSpread'];
      delete objProto['tailSpread'];
      delete objProto['simActiveTailSpread'];
      delete objProto['p95'];
      delete objProto['p99'];
      delete objProto['min'];
      delete objProto['median'];
      delete objProto['max'];
    }
  });

  it('[R110-5 R2] fails closed without throwing on revoked Proxies across all 8 sub-record slots, top-level result, issues, thresholds, options, and scalar fields', () => {
    const makeRevokedObjectProxy = (): unknown => {
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();
      return proxy;
    };
    const makeRevokedArrayProxy = (): unknown => {
      const { proxy, revoke } = Proxy.revocable<unknown[]>([], {});
      revoke();
      return proxy;
    };
    const makeRevokedFunctionProxy = (): unknown => {
      const { proxy, revoke } = Proxy.revocable((): number => 1, {});
      revoke();
      return proxy;
    };

    const slotSpecs: readonly [
      string,
      string,
      'highVarianceWarning' | 'tailHighVarianceWarning',
      (corrupt: unknown, omitFlags?: boolean) => SpreadInput,
    ][] = [
      [
        'spread',
        'p50',
        'highVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: corrupt,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveSpread',
        'simActive.p50',
        'highVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: corrupt,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread',
        'tailSpread',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: corrupt,
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread.p95',
        'p95',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: corrupt, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread.p99',
        'p99',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: corrupt },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread',
        'simActiveTailSpread',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: corrupt,
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread.p95',
        'simActive.p95',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: corrupt, p99: cleanP99 },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread.p99',
        'simActive.p99',
        'tailHighVarianceWarning',
        (corrupt, omitFlags = false) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: corrupt },
            ...(omitFlags ? {} : { p50HighVarianceWarning: false, tailHighVarianceWarning: false }),
          }) as unknown as SpreadInput,
      ],
    ];

    const revokedPayloads: readonly [string, () => unknown, string][] = [
      ['revoked-object-proxy', makeRevokedObjectProxy, '[object]'],
      ['revoked-array-proxy', makeRevokedArrayProxy, '[object]'],
      ['revoked-function-proxy', makeRevokedFunctionProxy, '[function]'],
    ];

    for (const [slotKey, warnLabel, summaryFlag, build] of slotSpecs) {
      for (const [payloadLabel, makePayload, expectedGot] of revokedPayloads) {
        for (const omitFlags of [false, true]) {
          const res = build(makePayload(), omitFlags);
          const warn = formatComparableHighVarianceWarning(res);
          expect(
            warn,
            `${slotKey} / ${payloadLabel} (omitFlags=${String(omitFlags)}) must emit warning`,
          ).not.toBeNull();
          expect(
            warn!,
            `${slotKey} / ${payloadLabel} must report entry=<invalid>, got ${expectedGot}`,
          ).toContain(`invalid sample(s): ${warnLabel}(entry=<invalid>, got ${expectedGot})`);

          const summary = formatComparableMultiRunSpreadSummary(res);
          expect(
            summary,
            `${slotKey} / ${payloadLabel} (omitFlags=${String(omitFlags)}) must mark ${summaryFlag}=<invalid>`,
          ).toContain(`${summaryFlag}=<invalid>`);
          expect(
            summary,
            `${slotKey} / ${payloadLabel} (omitFlags=${String(omitFlags)}) must NOT print ${summaryFlag}=false`,
          ).not.toContain(`${summaryFlag}=false`);
        }
      }
    }

    // Top-level revoked Proxy as result (object / array / function targets)
    const revokedTopObj = makeRevokedObjectProxy() as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(revokedTopObj)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(revokedTopObj)).toBe(
      '[MultiRunSpread] <invalid result: object>',
    );

    const revokedTopArr = makeRevokedArrayProxy() as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(revokedTopArr)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(revokedTopArr)).toBe(
      '[MultiRunSpread] <invalid result: object>',
    );

    const revokedTopFn = makeRevokedFunctionProxy() as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(revokedTopFn)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(revokedTopFn)).toBe(
      '[MultiRunSpread] <invalid result: function>',
    );

    // Revoked Proxy in issues, thresholds, options, and scalar fields
    const revokedIssues = {
      comparable: true,
      issues: makeRevokedObjectProxy(),
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(revokedIssues)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(revokedIssues)).toContain('issues=n/a');

    const throwingIssuesLen = {
      comparable: true,
      issues: new Proxy<unknown[]>([], {
        get() {
          throw new Error('boom-issues-length');
        },
      }),
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(throwingIssuesLen)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(throwingIssuesLen)).toContain('issues=n/a');

    const revokedThresholds = {
      comparable: true,
      issues: [],
      thresholds: makeRevokedObjectProxy(),
      spread: cleanP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(revokedThresholds)).toContain(
      'thresholds=<invalid>',
    );
    expect(formatComparableMultiRunSpreadSummary(revokedThresholds)).toContain(
      'thresholds=<invalid:fallback-defaults>',
    );

    const cleanResult = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const revokedOptions = makeRevokedObjectProxy() as unknown as Parameters<
      typeof formatComparableHighVarianceWarning
    >[2];
    expect(formatComparableHighVarianceWarning(cleanResult, undefined, revokedOptions)).toContain(
      'override=<invalid>',
    );
    expect(
      formatComparableMultiRunSpreadSummary(cleanResult, undefined, revokedOptions),
    ).toContain('thresholds=<invalid:fallback-defaults>');

    const revokedScalars = {
      comparable: makeRevokedObjectProxy(),
      issues: [],
      spread: {
        count: makeRevokedObjectProxy(),
        min: makeRevokedObjectProxy(),
        median: makeRevokedObjectProxy(),
        max: makeRevokedObjectProxy(),
        spreadRatio: makeRevokedObjectProxy(),
        highVarianceWarning: makeRevokedObjectProxy(),
      },
      p50HighVarianceWarning: makeRevokedObjectProxy(),
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const scalarWarn = formatComparableHighVarianceWarning(revokedScalars);
    expect(scalarWarn).not.toBeNull();
    expect(scalarWarn!).toContain('count=<invalid> (got [object])');
    expect(scalarWarn!).toContain('p50HighVarianceWarning=<invalid> (got [object])');
    const scalarSummary = formatComparableMultiRunSpreadSummary(revokedScalars);
    expect(scalarSummary).toContain('comparable=[object]');
    expect(scalarSummary).toContain('count=<invalid:[object]>');
    expect(scalarSummary).toContain('highVarianceWarning=<invalid>');
  });

  it('[R110-5 R2] fails closed without throwing on throwing [Symbol.toStringTag] Proxy, throwing getPrototypeOf Proxy, and throwing own getters / Proxy traps', () => {
    const makeThrowingToStringTagProxy = (): unknown =>
      new Proxy(
        { ...cleanP50, p95: cleanP95, p99: cleanP99 },
        {
          get(target, prop, receiver) {
            if (prop === Symbol.toStringTag) {
              throw new Error('boom-toStringTag');
            }
            return Reflect.get(target, prop, receiver);
          },
        },
      );

    const makeThrowingGetProtoProxy = (): unknown =>
      new Proxy(
        { ...cleanP50, p95: cleanP95, p99: cleanP99 },
        {
          getPrototypeOf() {
            throw new Error('boom-getPrototypeOf');
          },
        },
      );

    const makeSelfRevokingOnGetProtoProxy = (): unknown => {
      const { proxy, revoke } = Proxy.revocable(
        { ...cleanP50, p95: cleanP95, p99: cleanP99 },
        {
          getPrototypeOf(target) {
            revoke();
            return Object.getPrototypeOf(target);
          },
        },
      );
      return proxy;
    };

    const slotSpecs: readonly [
      string,
      string,
      'highVarianceWarning' | 'tailHighVarianceWarning',
      (corrupt: unknown) => SpreadInput,
    ][] = [
      [
        'spread',
        'p50',
        'highVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: corrupt,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveSpread',
        'simActive.p50',
        'highVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: corrupt,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread',
        'tailSpread',
        'tailHighVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: corrupt,
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread.p95',
        'p95',
        'tailHighVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: corrupt, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'tailSpread.p99',
        'p99',
        'tailHighVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: corrupt },
            simActiveTailSpread: { p95: cleanP95, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread',
        'simActiveTailSpread',
        'tailHighVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: corrupt,
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread.p95',
        'simActive.p95',
        'tailHighVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: corrupt, p99: cleanP99 },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
      [
        'simActiveTailSpread.p99',
        'simActive.p99',
        'tailHighVarianceWarning',
        (corrupt) =>
          ({
            comparable: true,
            issues: [],
            thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
            spread: cleanP50,
            simActiveSpread: cleanP50,
            tailSpread: { p95: cleanP95, p99: cleanP99 },
            simActiveTailSpread: { p95: cleanP95, p99: corrupt },
            p50HighVarianceWarning: false,
            tailHighVarianceWarning: false,
          }) as unknown as SpreadInput,
      ],
    ];

    const hostileProxies: readonly [string, () => unknown][] = [
      ['throwing-toStringTag-proxy', makeThrowingToStringTagProxy],
      ['throwing-getPrototypeOf-proxy', makeThrowingGetProtoProxy],
      ['self-revoking-getPrototypeOf-proxy', makeSelfRevokingOnGetProtoProxy],
    ];

    for (const [slotKey, warnLabel, summaryFlag, build] of slotSpecs) {
      for (const [proxyLabel, makeProxy] of hostileProxies) {
        const res = build(makeProxy());
        const warn = formatComparableHighVarianceWarning(res);
        expect(warn, `${slotKey} / ${proxyLabel} must emit warning`).not.toBeNull();
        expect(warn!, `${slotKey} / ${proxyLabel} must report entry=<invalid>, got [object]`).toContain(
          `invalid sample(s): ${warnLabel}(entry=<invalid>, got [object])`,
        );

        const summary = formatComparableMultiRunSpreadSummary(res);
        expect(summary, `${slotKey} / ${proxyLabel} must mark ${summaryFlag}=<invalid>`).toContain(
          `${summaryFlag}=<invalid>`,
        );
        expect(summary, `${slotKey} / ${proxyLabel} must NOT print ${summaryFlag}=false`).not.toContain(
          `${summaryFlag}=false`,
        );
      }
    }

    // Throwing own getters on sub-records, thresholds, flags, metric fields, and options
    const throwingSubRecordGetters = {
      comparable: true,
      issues: [],
      get spread() {
        throw new Error('boom-spread');
      },
      get simActiveSpread() {
        throw new Error('boom-simActiveSpread');
      },
      get tailSpread() {
        throw new Error('boom-tailSpread');
      },
      get simActiveTailSpread() {
        throw new Error('boom-simActiveTailSpread');
      },
      get thresholds() {
        throw new Error('boom-thresholds');
      },
      get p50HighVarianceWarning() {
        throw new Error('boom-p50Flag');
      },
      get tailHighVarianceWarning() {
        throw new Error('boom-tailFlag');
      },
    } as unknown as SpreadInput;
    const throwingOptions = {
      get tailP95WarnThresholdRatio() {
        throw new Error('boom-opt-p95');
      },
    } as unknown as Parameters<typeof formatComparableHighVarianceWarning>[2];
    const getterWarn = formatComparableHighVarianceWarning(
      throwingSubRecordGetters,
      undefined,
      throwingOptions,
    );
    expect(getterWarn).not.toBeNull();
    expect(getterWarn!).toContain('p50(entry=<invalid>, got <thrown>)');
    expect(getterWarn!).toContain('simActive.p50(entry=<invalid>, got <thrown>)');
    expect(getterWarn!).toContain('tailSpread(entry=<invalid>, got <thrown>)');
    expect(getterWarn!).toContain('simActiveTailSpread(entry=<invalid>, got <thrown>)');
    expect(getterWarn!).toContain('thresholds=<invalid>');
    expect(getterWarn!).toContain('override=<invalid>');
    expect(getterWarn!).toContain('p50HighVarianceWarning=<invalid> (got <thrown>)');
    expect(getterWarn!).toContain('tailHighVarianceWarning=<invalid> (got <thrown>)');
    const getterSummary = formatComparableMultiRunSpreadSummary(
      throwingSubRecordGetters,
      undefined,
      throwingOptions,
    );
    expect(getterSummary).toContain('highVarianceWarning=<invalid> tailHighVarianceWarning=<invalid>');
    expect(getterSummary).toContain('thresholds=<invalid:fallback-defaults> (override=<invalid>)');

    // Throwing own getters inside a metric entry (count / min / spreadRatio / highVarianceWarning)
    const throwingMetricFields = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: {
        get count() {
          throw new Error('boom-count');
        },
        get min() {
          throw new Error('boom-min');
        },
        median: 1.55,
        max: 1.6,
        get spreadRatio() {
          throw new Error('boom-ratio');
        },
        get highVarianceWarning() {
          throw new Error('boom-metric-flag');
        },
      },
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const fieldWarn = formatComparableHighVarianceWarning(throwingMetricFields);
    expect(fieldWarn).not.toBeNull();
    expect(fieldWarn!).toContain('count=<invalid> (got <thrown>)');
    expect(fieldWarn!).toContain('p50.highVarianceWarning=<invalid> (got <thrown>)');
    const fieldSummary = formatComparableMultiRunSpreadSummary(throwingMetricFields);
    expect(fieldSummary).toContain('count=<invalid:<thrown>>');
    expect(fieldSummary).toContain('highVarianceWarning=<invalid>');

    // Proxy with throwing getOwnPropertyDescriptor trap on top-level result & on spread
    // ([R113-2] top-level Proxy is now fail-closed immediately via isPlainSubRecord as <invalid result: proxy>
    // without invoking any Proxy trap; spread-slot Proxy is rejected as entry=<invalid>.)
    const throwingOwnDescProxy = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('boom-ownDesc');
        },
      },
    ) as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(throwingOwnDescProxy)).toContain(
      '<invalid result: proxy>',
    );
    expect(formatComparableMultiRunSpreadSummary(throwingOwnDescProxy)).toBe(
      '[MultiRunSpread] <invalid result: proxy>',
    );
    const throwingOwnDescSpread = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: throwingOwnDescProxy,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(throwingOwnDescSpread)).toContain(
      'p50(entry=<invalid>, got [object])',
    );
    expect(formatComparableMultiRunSpreadSummary(throwingOwnDescSpread)).toContain(
      'highVarianceWarning=<invalid>',
    );
  });

  it('[R110-5 R2] remains immune to temporary Object.prototype[Symbol.toStringTag] pollution while still rejecting exotic built-ins and class instances', () => {
    const captureArguments = function (..._args: unknown[]): IArguments {
      return arguments;
    };

    // Baseline check outside pollution: arguments object is intercepted as non-plain
    const cleanWithArgs = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: captureArguments(1, 2),
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(cleanWithArgs)).toContain(
      'invalid sample(s): p50(entry=<invalid>, got [object])',
    );
    expect(formatComparableMultiRunSpreadSummary(cleanWithArgs)).toContain(
      'highVarianceWarning=<invalid>',
    );

    const objProto = Object.prototype as Record<PropertyKey, unknown>;
    const hadOwnTag = Object.prototype.hasOwnProperty.call(objProto, Symbol.toStringTag);
    const prevDescriptor = hadOwnTag
      ? Object.getOwnPropertyDescriptor(objProto, Symbol.toStringTag)
      : undefined;

    Object.defineProperty(objProto, Symbol.toStringTag, {
      value: 'PollutedObjectTag',
      configurable: true,
      writable: true,
    });
    try {
      // 1. Plain objects, Object.create(null), chained null-proto, and plain-proto objects MUST pass with zero false positives
      const chainedNullProtoSpread = Object.assign(
        Object.create(Object.create(null)) as Record<string, unknown>,
        cleanP50,
      );
      const plainProtoP99 = Object.assign(
        Object.create({ highVarianceWarning: true }) as Record<string, unknown>,
        cleanP99,
      );
      const cleanUnderPollution = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: cleanP50,
        simActiveSpread: chainedNullProtoSpread,
        tailSpread: {
          p95: Object.assign(Object.create(null) as Record<string, unknown>, cleanP95),
          p99: plainProtoP99,
        },
        simActiveTailSpread: Object.assign(Object.create(null) as Record<string, unknown>, {
          p95: cleanP95,
          p99: cleanP99,
        }),
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(cleanUnderPollution)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(cleanUnderPollution)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );

      // 2. Built-in exotic objects and class instances MUST still be rejected under Symbol.toStringTag pollution
      class CustomSpread {
        readonly count = 3;
        readonly min = 1.5;
        readonly median = 1.55;
        readonly max = 1.6;
        readonly spreadRatio = 0.0645;
        readonly highVarianceWarning = false;
      }
      const nullProtoDate = Object.setPrototypeOf(new Date('2026-01-01T00:00:00.000Z'), null);
      const nullProtoArgs = Object.setPrototypeOf(captureArguments(1, 2), null);
      const exoticPayloads: readonly [string, unknown][] = [
        ['Date', new Date('2026-01-01T00:00:00.000Z')],
        ['RegExp', /bad/],
        ['Map', new Map<string, number>()],
        ['Set', new Set<number>()],
        ['Error', new Error('boom')],
        ['TypedArray', new Uint8Array(2)],
        ['ClassInstance', new CustomSpread()],
        ['NullProtoDate', nullProtoDate],
        ['NullProtoArguments', nullProtoArgs],
      ];
      for (const [label, payload] of exoticPayloads) {
        const res = {
          comparable: true,
          issues: [],
          thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
          spread: payload,
          tailSpread: { p95: cleanP95, p99: cleanP99 },
          p50HighVarianceWarning: false,
          tailHighVarianceWarning: false,
        } as unknown as SpreadInput;
        const warn = formatComparableHighVarianceWarning(res);
        expect(warn, `${label} must be rejected under Symbol.toStringTag pollution`).not.toBeNull();
        expect(warn!, `${label} must report invalid entry`).toContain(
          'invalid sample(s): p50(entry=<invalid>, got [object])',
        );
        const summary = formatComparableMultiRunSpreadSummary(res);
        expect(summary, `${label} summary must mark highVarianceWarning=<invalid>`).toContain(
          'highVarianceWarning=<invalid>',
        );
      }
    } finally {
      if (hadOwnTag && prevDescriptor !== undefined) {
        Object.defineProperty(objProto, Symbol.toStringTag, prevDescriptor);
      } else {
        delete objProto[Symbol.toStringTag];
      }
    }
    expect(Object.prototype.toString.call({})).toBe('[object Object]');
  });

  it('[R110-5 R3] [P1-1] rejects exotic built-ins under Symbol.toStringTag pollution, forged tags, and Proxy wrappers, and never invokes throwing Object.prototype[Symbol.toStringTag] getter on plain records', () => {
    const captureArguments = function (..._args: unknown[]): IArguments {
      return arguments;
    };
    const buildSpreadSlot = (payload: unknown): SpreadInput =>
      ({
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: payload,
        tailSpread: { p95: cleanP95, p99: cleanP99 },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      }) as unknown as SpreadInput;

    const objProto = Object.prototype as Record<PropertyKey, unknown>;
    const hadOwnTag = Object.prototype.hasOwnProperty.call(objProto, Symbol.toStringTag);
    const prevDescriptor = hadOwnTag
      ? Object.getOwnPropertyDescriptor(objProto, Symbol.toStringTag)
      : undefined;

    // 1. Under Object.prototype[Symbol.toStringTag] string pollution, native arguments and
    //    Object.setPrototypeOf(new Date(), Object.prototype) MUST still be rejected.
    Object.defineProperty(objProto, Symbol.toStringTag, {
      value: 'PollutedObjectTag',
      configurable: true,
      writable: true,
    });
    try {
      const pollutedExotics: readonly [string, unknown][] = [
        ['native-arguments', captureArguments(1, 2)],
        [
          'date-with-object-prototype',
          Object.setPrototypeOf(new Date('2026-01-01T00:00:00.000Z'), Object.prototype),
        ],
        ['map-with-object-prototype', Object.setPrototypeOf(new Map<string, number>(), Object.prototype)],
      ];
      for (const [label, payload] of pollutedExotics) {
        const res = buildSpreadSlot(payload);
        const warn = formatComparableHighVarianceWarning(res);
        expect(warn, `${label} must be rejected under PollutedObjectTag`).not.toBeNull();
        expect(warn!, `${label} must report invalid sample entry`).toContain(
          'invalid sample(s): p50(entry=<invalid>, got [object])',
        );
        const summary = formatComparableMultiRunSpreadSummary(res);
        expect(summary, `${label} summary must mark highVarianceWarning=<invalid>`).toContain(
          'highVarianceWarning=<invalid>',
        );
      }
    } finally {
      if (hadOwnTag && prevDescriptor !== undefined) {
        Object.defineProperty(objProto, Symbol.toStringTag, prevDescriptor);
      } else {
        delete objProto[Symbol.toStringTag];
      }
    }

    // 2. Without pollution, forged [Symbol.toStringTag]: 'Object' on arguments/null-proto Date
    //    and Proxy(arguments) / Proxy(Date) MUST be rejected.
    const forgedAndProxied: readonly [string, unknown][] = [
      [
        'forged-tag-arguments',
        Object.assign(captureArguments(1, 2), { [Symbol.toStringTag]: 'Object', ...cleanP50 }),
      ],
      [
        'forged-tag-null-proto-date',
        Object.assign(Object.setPrototypeOf(new Date('2026-01-01T00:00:00.000Z'), null), {
          [Symbol.toStringTag]: 'Object',
          ...cleanP50,
        }),
      ],
      ['proxy-arguments', new Proxy(captureArguments(1, 2), {})],
      ['proxy-date', new Proxy(new Date('2026-01-01T00:00:00.000Z'), {})],
      ['own-toStringTag-plain', Object.assign({}, cleanP50, { [Symbol.toStringTag]: 'CustomTag' })],
      [
        'proto-toStringTag-plain',
        Object.assign(
          Object.create({ [Symbol.toStringTag]: 'CustomTag' }) as Record<string, unknown>,
          cleanP50,
        ),
      ],
      [
        'proto-exotic-null-date',
        Object.assign(
          Object.create(Object.setPrototypeOf(new Date('2026-01-01T00:00:00.000Z'), null)) as Record<
            string,
            unknown
          >,
          cleanP50,
        ),
      ],
    ];
    for (const [label, payload] of forgedAndProxied) {
      const res = buildSpreadSlot(payload);
      const warn = formatComparableHighVarianceWarning(res);
      expect(warn, `${label} must be rejected`).not.toBeNull();
      expect(warn!, `${label} must report invalid sample entry`).toContain(
        'invalid sample(s): p50(entry=<invalid>, got [object])',
      );
      const summary = formatComparableMultiRunSpreadSummary(res);
      expect(summary, `${label} summary must mark highVarianceWarning=<invalid>`).toContain(
        'highVarianceWarning=<invalid>',
      );
    }

    // 3. When Object.prototype[Symbol.toStringTag] is a throwing getter, all legitimate plain
    //    records MUST pass cleanly with zero false positives while exotic objects still fail closed.
    const argsSample = captureArguments(1, 2);
    const dateSample = new Date('2026-01-01T00:00:00.000Z');
    const proxyArgsSample = new Proxy(captureArguments(1, 2), {});
    const cleanChainedNull = Object.assign(
      Object.create(Object.create(null)) as Record<string, unknown>,
      cleanP50,
    );
    const cleanPlainProto = Object.assign(
      Object.create({ inheritedFlag: true }) as Record<string, unknown>,
      cleanP99,
    );
    const cleanUnderThrowingGetter = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: { ...cleanP50 },
      simActiveSpread: cleanChainedNull,
      tailSpread: {
        p95: Object.assign(Object.create(null) as Record<string, unknown>, cleanP95),
        p99: cleanPlainProto,
      },
      simActiveTailSpread: { p95: { ...cleanP95 }, p99: { ...cleanP99 } },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;

    Object.defineProperty(objProto, Symbol.toStringTag, {
      get() {
        throw new Error('boom-object-prototype-toStringTag');
      },
      configurable: true,
    });
    try {
      expect(formatComparableHighVarianceWarning(cleanUnderThrowingGetter)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(cleanUnderThrowingGetter)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );

      for (const [label, payload] of [
        ['throwing-proto-tag/arguments', argsSample],
        ['throwing-proto-tag/date', dateSample],
        ['throwing-proto-tag/proxy-arguments', proxyArgsSample],
      ] as const) {
        const res = buildSpreadSlot(payload);
        expect(formatComparableHighVarianceWarning(res), label).toContain(
          'invalid sample(s): p50(entry=<invalid>, got [object])',
        );
        expect(formatComparableMultiRunSpreadSummary(res), label).toContain(
          'highVarianceWarning=<invalid>',
        );
      }
    } finally {
      if (hadOwnTag && prevDescriptor !== undefined) {
        Object.defineProperty(objProto, Symbol.toStringTag, prevDescriptor);
      } else {
        delete objProto[Symbol.toStringTag];
      }
    }
  });

  it('[R110-5 R3] [P1-2] reads entry.highVarianceWarning at most once with identical warning/summary semantics across stateful getter transitions', () => {
    const makeStatefulFlagResult = (
      slot: 'p50' | 'p95',
      onRead: (callIndex: number) => unknown,
    ): { readonly res: SpreadInput; readonly getReads: () => number } => {
      let reads = 0;
      const base = slot === 'p50' ? cleanP50 : cleanP95;
      const entry: Record<string, unknown> = {
        count: base.count,
        min: base.min,
        median: base.median,
        max: base.max,
        spreadRatio: base.spreadRatio,
      };
      Object.defineProperty(entry, 'highVarianceWarning', {
        enumerable: true,
        configurable: true,
        get() {
          reads += 1;
          return onRead(reads);
        },
      });
      const res = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: slot === 'p50' ? entry : cleanP50,
        tailSpread: {
          p95: slot === 'p95' ? entry : cleanP95,
          p99: cleanP99,
        },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      return { res, getReads: () => reads };
    };

    // Case 1: 1st throw -> 2nd false (must NOT fail-open in summary or diverge from warning)
    for (const [slot, warnField, summaryField] of [
      ['p50', 'p50.highVarianceWarning', 'highVarianceWarning'],
      ['p95', 'p95.highVarianceWarning', 'tailHighVarianceWarning'],
    ] as const) {
      const warnCase = makeStatefulFlagResult(slot, (n) => {
        if (n === 1) {
          throw new Error('boom-first-read');
        }
        return false;
      });
      const warn = formatComparableHighVarianceWarning(warnCase.res);
      expect(warn, `${slot} case1 warn`).not.toBeNull();
      expect(warn!, `${slot} case1 warn text`).toContain(`${warnField}=<invalid> (got <thrown>)`);
      expect(warnCase.getReads(), `${slot} case1 warn read count`).toBe(1);

      const sumCase = makeStatefulFlagResult(slot, (n) => {
        if (n === 1) {
          throw new Error('boom-first-read');
        }
        return false;
      });
      const summary = formatComparableMultiRunSpreadSummary(sumCase.res);
      expect(summary, `${slot} case1 summary`).toContain(`${summaryField}=<invalid>`);
      expect(summary, `${slot} case1 summary must not fail-open`).not.toContain(
        `${summaryField}=false`,
      );
      expect(sumCase.getReads(), `${slot} case1 summary read count`).toBe(1);
    }

    // Case 2: 1st true -> 2nd false (must NOT fail-open in summary; warning activeFlags must keep highVarianceWarning=true)
    {
      const warnCase = makeStatefulFlagResult('p50', (n) => n === 1);
      const warn = formatComparableHighVarianceWarning(warnCase.res);
      expect(warn).not.toBeNull();
      expect(warn!).toContain('flagged metric(s): p50(spreadRatio=6.5%)');
      expect(warn!).toContain('(highVarianceWarning=true;');
      expect(warnCase.getReads()).toBe(1);

      const sumCase = makeStatefulFlagResult('p50', (n) => n === 1);
      const summary = formatComparableMultiRunSpreadSummary(sumCase.res);
      expect(summary).toContain('highVarianceWarning=true');
      expect(summary).not.toContain('highVarianceWarning=false');
      expect(sumCase.getReads()).toBe(1);
    }

    // Case 3: 1st false -> 2nd throw (both warning and summary must observe only 1st read = false)
    {
      const warnCase = makeStatefulFlagResult('p50', (n) => {
        if (n === 1) {
          return false;
        }
        throw new Error('boom-second-read');
      });
      expect(formatComparableHighVarianceWarning(warnCase.res)).toBeNull();
      expect(warnCase.getReads()).toBe(1);

      const sumCase = makeStatefulFlagResult('p50', (n) => {
        if (n === 1) {
          return false;
        }
        throw new Error('boom-second-read');
      });
      expect(formatComparableMultiRunSpreadSummary(sumCase.res)).toContain(
        'highVarianceWarning=false',
      );
      expect(sumCase.getReads()).toBe(1);
    }

    // Case 4: 3rd-read flip (1st true, 2nd true, 3rd false) on onlyFlaggedOnly path
    {
      const warnCase = makeStatefulFlagResult('p50', (n) => n < 3);
      const warn = formatComparableHighVarianceWarning(warnCase.res);
      expect(warn).not.toBeNull();
      expect(warn!).toContain('(highVarianceWarning=true;');
      expect(warnCase.getReads()).toBe(1);

      const sumCase = makeStatefulFlagResult('p50', (n) => n < 3);
      const summary = formatComparableMultiRunSpreadSummary(sumCase.res);
      expect(summary).toContain('highVarianceWarning=true');
      expect(sumCase.getReads()).toBe(1);
    }

    // Case 4b: top-level fallback path (topP50Warning=true, entry.highVarianceWarning 1st false -> 2nd true)
    {
      let reads = 0;
      const entry: Record<string, unknown> = {
        count: cleanP50.count,
        min: cleanP50.min,
        median: cleanP50.median,
        max: cleanP50.max,
        spreadRatio: cleanP50.spreadRatio,
      };
      Object.defineProperty(entry, 'highVarianceWarning', {
        enumerable: true,
        configurable: true,
        get() {
          reads += 1;
          return reads > 1;
        },
      });
      const res = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: entry,
        tailSpread: { p95: cleanP95, p99: cleanP99 },
        p50HighVarianceWarning: true,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      const warn = formatComparableHighVarianceWarning(res);
      expect(warn).not.toBeNull();
      expect(warn!).toContain('p50 variance flagged (p50HighVarianceWarning=true;');
      expect(reads).toBe(1);
    }
  });

  it('[R110-5 R3] [P1-3] reads each metric property at most once across all 6 slots and avoids self-contradictory summary output on stateful getters', () => {
    const metricProps = ['count', 'min', 'median', 'max', 'spreadRatio', 'highVarianceWarning'] as const;
    type MetricProp = (typeof metricProps)[number];
    type CounterMap = Record<MetricProp, number>;

    const makeInstrumentedEntry = (
      source: Readonly<Record<MetricProp, unknown>>,
    ): { readonly entry: Record<string, unknown>; readonly counts: CounterMap } => {
      const counts: CounterMap = {
        count: 0,
        min: 0,
        median: 0,
        max: 0,
        spreadRatio: 0,
        highVarianceWarning: 0,
      };
      const entry: Record<string, unknown> = {};
      for (const prop of metricProps) {
        Object.defineProperty(entry, prop, {
          enumerable: true,
          configurable: true,
          get() {
            counts[prop] += 1;
            return source[prop];
          },
        });
      }
      return { entry, counts };
    };

    const buildInstrumentedResult = (): {
      readonly res: SpreadInput;
      readonly slotCounts: Readonly<Record<string, CounterMap>>;
    } => {
      const p50 = makeInstrumentedEntry(cleanP50);
      const simP50 = makeInstrumentedEntry(cleanP50);
      const p95 = makeInstrumentedEntry(cleanP95);
      const p99 = makeInstrumentedEntry(cleanP99);
      const simP95 = makeInstrumentedEntry(cleanP95);
      const simP99 = makeInstrumentedEntry(cleanP99);
      const res = {
        comparable: true,
        issues: [],
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: p50.entry,
        simActiveSpread: simP50.entry,
        tailSpread: { p95: p95.entry, p99: p99.entry },
        simActiveTailSpread: { p95: simP95.entry, p99: simP99.entry },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      return {
        res,
        slotCounts: {
          spread: p50.counts,
          simActiveSpread: simP50.counts,
          'tailSpread.p95': p95.counts,
          'tailSpread.p99': p99.counts,
          'simActiveTailSpread.p95': simP95.counts,
          'simActiveTailSpread.p99': simP99.counts,
        },
      };
    };

    // Single-read audit for formatComparableHighVarianceWarning
    const warnAudit = buildInstrumentedResult();
    expect(formatComparableHighVarianceWarning(warnAudit.res)).toBeNull();
    for (const [slotName, counts] of Object.entries(warnAudit.slotCounts)) {
      for (const prop of metricProps) {
        expect(counts[prop], `warning read count for ${slotName}.${prop}`).toBeLessThanOrEqual(1);
      }
    }

    // Single-read audit for formatComparableMultiRunSpreadSummary
    const summaryAudit = buildInstrumentedResult();
    const summaryLine = formatComparableMultiRunSpreadSummary(summaryAudit.res);
    expect(summaryLine).toContain('highVarianceWarning=false tailHighVarianceWarning=false');
    expect(summaryLine).toContain('simActiveSpreadRatio=6.5%');
    expect(summaryLine).toContain('p95SpreadRatio=9.5%');
    expect(summaryLine).toContain('p99SpreadRatio=6.5%');
    expect(summaryLine).toContain('simActiveP95SpreadRatio=9.5%');
    expect(summaryLine).toContain('simActiveP99SpreadRatio=6.5%');
    for (const [slotName, counts] of Object.entries(summaryAudit.slotCounts)) {
      for (const prop of metricProps) {
        expect(counts[prop], `summary read count for ${slotName}.${prop}`).toBeLessThanOrEqual(1);
      }
    }

    // Stateful tailSpread.p95.spreadRatio getter (1st 0.0952 -> 2nd 9.99) must not print 999.0%
    let p95RatioReads = 0;
    const flippingP95: Record<string, unknown> = {
      count: cleanP95.count,
      min: cleanP95.min,
      median: cleanP95.median,
      max: cleanP95.max,
      highVarianceWarning: false,
    };
    Object.defineProperty(flippingP95, 'spreadRatio', {
      enumerable: true,
      configurable: true,
      get() {
        p95RatioReads += 1;
        return p95RatioReads === 1 ? cleanP95.spreadRatio : 9.99;
      },
    });
    const flippingP95Res = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: flippingP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const flippingP95Summary = formatComparableMultiRunSpreadSummary(flippingP95Res);
    expect(flippingP95Summary).toContain('tailHighVarianceWarning=false');
    expect(flippingP95Summary).toContain('p95SpreadRatio=9.5%');
    expect(flippingP95Summary).not.toContain('999.0%');
    expect(p95RatioReads).toBe(1);

    // Stateful simActiveSpread.count getter (1st 1 -> 2nd 3) must not emit simActiveSpreadRatio
    let simActiveCountReads = 0;
    const flippingSimActive: Record<string, unknown> = {
      min: 1.5,
      median: 1.5,
      max: 1.5,
      spreadRatio: 0,
      highVarianceWarning: false,
    };
    Object.defineProperty(flippingSimActive, 'count', {
      enumerable: true,
      configurable: true,
      get() {
        simActiveCountReads += 1;
        return simActiveCountReads === 1 ? 1 : 3;
      },
    });
    const flippingSimActiveRes = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      simActiveSpread: flippingSimActive,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    const flippingSimActiveSummary = formatComparableMultiRunSpreadSummary(flippingSimActiveRes);
    expect(flippingSimActiveSummary).not.toContain('simActiveSpreadRatio=');
    expect(simActiveCountReads).toBe(1);
  });

  it('[R110-5 R3] [P2-1] rejects exotic and non-plain options in resolveEffectiveComparableSpreadThresholds consistently with result.thresholds', () => {
    const captureArguments = function (..._args: unknown[]): IArguments {
      return arguments;
    };
    class CustomOptions {
      readonly tailP95WarnThresholdRatio = 0.25;
      readonly tailP99WarnThresholdRatio = 0.35;
    }
    const cleanResult = {
      comparable: true,
      issues: [],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;

    const invalidOptionPayloads: readonly [string, unknown][] = [
      ['Date', new Date('2026-01-01T00:00:00.000Z')],
      ['Map', new Map<string, number>()],
      ['RegExp', /bad/],
      ['arguments', captureArguments(1, 2)],
      ['CustomClass', new CustomOptions()],
      [
        'throwing-proxy',
        new Proxy(
          {},
          {
            get() {
              throw new Error('boom-options-proxy');
            },
          },
        ),
      ],
    ];

    for (const [label, badOpt] of invalidOptionPayloads) {
      const typedOpt = badOpt as unknown as Parameters<
        typeof formatComparableHighVarianceWarning
      >[2];
      const warn = formatComparableHighVarianceWarning(cleanResult, undefined, typedOpt);
      expect(warn, `${label} options must emit warning`).not.toBeNull();
      expect(warn!, `${label} options must report override=<invalid>`).toContain(
        'override=<invalid>',
      );
      const summary = formatComparableMultiRunSpreadSummary(cleanResult, undefined, typedOpt);
      expect(summary, `${label} options summary must report invalid fallback`).toContain(
        'thresholds=<invalid:fallback-defaults>',
      );
    }

    // Legitimate plain and null-prototype options still pass cleanly
    const plainOpt = { tailP95WarnThresholdRatio: 0.25, tailP99WarnThresholdRatio: 0.35 };
    expect(formatComparableHighVarianceWarning(cleanResult, undefined, plainOpt)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(cleanResult, undefined, plainOpt)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );
    const nullProtoOpt = Object.assign(
      Object.create(null) as Record<string, unknown>,
      plainOpt,
    ) as Parameters<typeof formatComparableHighVarianceWarning>[2];
    expect(formatComparableHighVarianceWarning(cleanResult, undefined, nullProtoOpt)).toBeNull();
  });

  it('[R110-5 R3] [P2-2] safeArrayLength rejects non-integer and unsafe-integer lengths from Array Proxies', () => {
    const forgedLengths: readonly [string, number][] = [
      ['fractional-1.5', 1.5],
      ['unsafe-integer', Number.MAX_SAFE_INTEGER + 2],
      ['negative', -1],
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
    ];

    for (const [label, forgedLen] of forgedLengths) {
      const forgedIssues = new Proxy<unknown[]>([], {
        get(target, prop, receiver) {
          if (prop === 'length') {
            return forgedLen;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      const res = {
        comparable: true,
        issues: forgedIssues,
        thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
        spread: cleanP50,
        tailSpread: { p95: cleanP95, p99: cleanP99 },
        p50HighVarianceWarning: false,
        tailHighVarianceWarning: false,
      } as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(res), `${label} warning`).toBeNull();
      const summary = formatComparableMultiRunSpreadSummary(res);
      expect(summary, `${label} must print issues=n/a`).toContain('issues=n/a');
      expect(summary, `${label} must not leak forged length`).not.toContain(
        `issues=${String(forgedLen)}`,
      );
    }

    // Valid integer array length still formats normally
    const validIssuesRes = {
      comparable: true,
      issues: ['i1', 'i2'],
      thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
      spread: cleanP50,
      tailSpread: { p95: cleanP95, p99: cleanP99 },
      p50HighVarianceWarning: false,
      tailHighVarianceWarning: false,
    } as unknown as SpreadInput;
    expect(formatComparableMultiRunSpreadSummary(validIssuesRes)).toContain('issues=2');
  });
});

describe('[R111-4B] formatMultiRunSpreadSummary prototype-pollution, bad-sample, exotic/proxy, single-read & threshold fail-closed hardening', () => {
  type MultiRunReportInput = Parameters<typeof formatMultiRunSpreadSummary>[0];

  const makePerfReport = (p50: unknown): Pick<PlaytestRunReport, 'performance'> =>
    ({
      performance: {
        combatFrameWorkMs: { p50 },
      },
    }) as unknown as Pick<PlaytestRunReport, 'performance'>;

  it('[R111-4B] blocks Object.prototype & Array.prototype pollution across p50, combatFrameWorkMs, performance, sparse indices, and Symbol.toStringTag', () => {
    const objProto = Object.prototype as Record<string, unknown>;
    const arrProto = Array.prototype as unknown as Record<string, unknown>;

    // 1. Object.prototype.p50 pollution with empty combatFrameWorkMs objects
    try {
      Object.defineProperty(objProto, 'p50', {
        value: 1.0,
        configurable: true,
        writable: true,
      });
      const poisonedP50 = [
        { performance: { combatFrameWorkMs: {} } },
        { performance: { combatFrameWorkMs: {} } },
      ] as unknown as MultiRunReportInput;
      const out = formatMultiRunSpreadSummary(poisonedP50);
      expect(out).toBe(
        '[MultiRunSpread] count=0 metric=combatFrameWorkMs.p50 min=<invalid> median=<invalid> max=<invalid> spreadRatio=<invalid> highVarianceWarning=<invalid> invalidReports=2',
      );
      expect(out).not.toContain('count=2');
      expect(out).not.toContain('highVarianceWarning=false');

      // Valid own p50 reports remain clean even while Object.prototype.p50 is polluted
      expect(formatMultiRunSpreadSummary([makePerfReport(2.0), makePerfReport(2.04), makePerfReport(2.08)])).toBe(
        '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=2ms median=2.04ms max=2.08ms spreadRatio=3.9% highVarianceWarning=false',
      );
    } finally {
      delete objProto['p50'];
    }

    // 2. Object.prototype.combatFrameWorkMs pollution with empty performance objects
    try {
      Object.defineProperty(objProto, 'combatFrameWorkMs', {
        value: { p50: 1.0 },
        configurable: true,
        writable: true,
      });
      const poisonedCfw = [
        { performance: {} },
        { performance: {} },
      ] as unknown as MultiRunReportInput;
      const out = formatMultiRunSpreadSummary(poisonedCfw);
      expect(out).toContain('count=0');
      expect(out).toContain('highVarianceWarning=<invalid>');
      expect(out).toContain('invalidReports=2');
      expect(out).not.toContain('highVarianceWarning=false');
    } finally {
      delete objProto['combatFrameWorkMs'];
    }

    // 3. Object.prototype.performance pollution with empty report objects
    try {
      Object.defineProperty(objProto, 'performance', {
        value: { combatFrameWorkMs: { p50: 1.0 } },
        configurable: true,
        writable: true,
      });
      const poisonedPerf = [{}, {}] as unknown as MultiRunReportInput;
      const out = formatMultiRunSpreadSummary(poisonedPerf);
      expect(out).toContain('count=0');
      expect(out).toContain('highVarianceWarning=<invalid>');
      expect(out).toContain('invalidReports=2');
      expect(out).not.toContain('highVarianceWarning=false');
    } finally {
      delete objProto['performance'];
    }

    // 4. Object.prototype[1] & Array.prototype[1] pollution with sparse array tail hole
    for (const [label, targetProto] of [
      ['Object.prototype[1]', objProto],
      ['Array.prototype[1]', arrProto],
    ] as const) {
      try {
        Object.defineProperty(targetProto, '1', {
          value: makePerfReport(1.5),
          configurable: true,
          writable: true,
        });
        const sparse = new Array<Pick<PlaytestRunReport, 'performance'>>(2);
        sparse[0] = makePerfReport(1.5);
        const out = formatMultiRunSpreadSummary(sparse);
        expect(out, `${label} must keep valid count=1`).toContain('count=1');
        expect(out, `${label} must mark highVarianceWarning=<invalid>`).toContain(
          'highVarianceWarning=<invalid>',
        );
        expect(out, `${label} must disclose invalidReports=1`).toContain('invalidReports=1');
        expect(out, `${label} must not emit highVarianceWarning=false`).not.toContain(
          'highVarianceWarning=false',
        );
      } finally {
        delete targetProto['1'];
      }
    }

    // 5. Throwing Object.prototype[Symbol.toStringTag] getter must never be invoked on plain reports
    let tagReads = 0;
    const tagProto = Object.prototype as Record<PropertyKey, unknown>;
    try {
      Object.defineProperty(tagProto, Symbol.toStringTag, {
        configurable: true,
        get() {
          tagReads += 1;
          throw new Error('boom-proto-toStringTag');
        },
      });
      const out = formatMultiRunSpreadSummary([
        makePerfReport(2.0),
        makePerfReport(2.04),
        makePerfReport(2.08),
      ]);
      expect(out).toBe(
        '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=2ms median=2.04ms max=2.08ms spreadRatio=3.9% highVarianceWarning=false',
      );
      expect(tagReads).toBe(0);
    } finally {
      delete tagProto[Symbol.toStringTag];
    }
  });

  it('[R111-4B] never silently drops NaN, negative, missing, non-plain, exotic, sparse-hole, revoked-Proxy, or throwing-getter reports', () => {
    const validA = makePerfReport(2.0);
    const validB = makePerfReport(2.0);

    const revokedReport = Proxy.revocable({ performance: { combatFrameWorkMs: { p50: 2.0 } } }, {});
    revokedReport.revoke();
    const revokedPerf = Proxy.revocable({ combatFrameWorkMs: { p50: 2.0 } }, {});
    revokedPerf.revoke();
    const revokedCfw = Proxy.revocable({ p50: 2.0 }, {});
    revokedCfw.revoke();

    class CustomReport {
      readonly performance = { combatFrameWorkMs: { p50: 2.0 } };
    }
    class CustomPerf {
      readonly combatFrameWorkMs = { p50: 2.0 };
    }
    class CustomCfw {
      readonly p50 = 2.0;
    }

    const throwingPerfReport: Record<string, unknown> = {};
    Object.defineProperty(throwingPerfReport, 'performance', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom-perf');
      },
    });
    const throwingCfwPerf: Record<string, unknown> = {};
    Object.defineProperty(throwingCfwPerf, 'combatFrameWorkMs', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom-cfw');
      },
    });
    const throwingP50Cfw: Record<string, unknown> = {};
    Object.defineProperty(throwingP50Cfw, 'p50', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom-p50');
      },
    });

    const badReportEntries: readonly [string, unknown][] = [
      ['p50-NaN', makePerfReport(Number.NaN)],
      ['p50-PosInf', makePerfReport(Number.POSITIVE_INFINITY)],
      ['p50-NegInf', makePerfReport(Number.NEGATIVE_INFINITY)],
      ['p50-negative-5', makePerfReport(-5)],
      ['p50-negative-small', makePerfReport(-0.001)],
      ['p50-string', makePerfReport('2.0')],
      ['p50-boxed-number', makePerfReport(new Number(2.0))],
      ['p50-bigint', makePerfReport(2n)],
      ['p50-null', makePerfReport(null)],
      ['p50-undefined', makePerfReport(undefined)],
      ['p50-missing', { performance: { combatFrameWorkMs: {} } }],
      [
        'p50-inherited-plain-proto',
        { performance: { combatFrameWorkMs: Object.create({ p50: 2.0 }) } },
      ],
      [
        'report-throwing-proto-proxy',
        new Proxy(
          {},
          {
            getPrototypeOf() {
              throw new Error('boom-getPrototypeOf');
            },
          },
        ),
      ],
      ['cfw-null', { performance: { combatFrameWorkMs: null } }],
      ['cfw-array', { performance: { combatFrameWorkMs: Object.assign([], { p50: 2.0 }) } }],
      ['cfw-Date', { performance: { combatFrameWorkMs: Object.assign(new Date(), { p50: 2.0 }) } }],
      ['cfw-Map', { performance: { combatFrameWorkMs: Object.assign(new Map(), { p50: 2.0 }) } }],
      ['cfw-class', { performance: { combatFrameWorkMs: new CustomCfw() } }],
      ['cfw-forged-tag', { performance: { combatFrameWorkMs: { [Symbol.toStringTag]: 'Fake', p50: 2.0 } } }],
      ['cfw-live-proxy', { performance: { combatFrameWorkMs: new Proxy({ p50: 2.0 }, {}) } }],
      ['cfw-revoked-proxy', { performance: { combatFrameWorkMs: revokedCfw.proxy } }],
      ['perf-null', { performance: null }],
      ['perf-Date', { performance: Object.assign(new Date(), { combatFrameWorkMs: { p50: 2.0 } }) }],
      ['perf-class', { performance: new CustomPerf() }],
      ['perf-live-proxy', { performance: new Proxy({ combatFrameWorkMs: { p50: 2.0 } }, {}) }],
      ['perf-revoked-proxy', { performance: revokedPerf.proxy }],
      ['report-null', null],
      ['report-undefined', undefined],
      ['report-number', 42],
      ['report-array', Object.assign([], { performance: { combatFrameWorkMs: { p50: 2.0 } } })],
      ['report-Date', Object.assign(new Date(), { performance: { combatFrameWorkMs: { p50: 2.0 } } })],
      ['report-class', new CustomReport()],
      ['report-live-proxy', new Proxy({ performance: { combatFrameWorkMs: { p50: 2.0 } } }, {})],
      ['report-revoked-proxy', revokedReport.proxy],
      ['throwing-perf-getter', throwingPerfReport],
      ['throwing-cfw-getter', { performance: throwingCfwPerf }],
      ['throwing-p50-getter', { performance: { combatFrameWorkMs: throwingP50Cfw } }],
    ];

    for (const [label, badEntry] of badReportEntries) {
      const batch = [validA, validB, badEntry] as unknown as MultiRunReportInput;
      let out = '';
      expect(() => {
        out = formatMultiRunSpreadSummary(batch);
      }, `${label} must not throw`).not.toThrow();
      expect(out, `${label} must report valid count=2`).toContain('count=2');
      expect(out, `${label} must mark highVarianceWarning=<invalid>`).toContain(
        'highVarianceWarning=<invalid>',
      );
      expect(out, `${label} must disclose invalidReports=1`).toContain('invalidReports=1');
      expect(out, `${label} must not emit highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );
    }

    // Sparse array hole alongside 2 valid reports
    const sparseMixed = new Array<Pick<PlaytestRunReport, 'performance'>>(3);
    sparseMixed[0] = validA;
    sparseMixed[1] = validB;
    const sparseMixedOut = formatMultiRunSpreadSummary(sparseMixed);
    expect(sparseMixedOut).toContain('count=2');
    expect(sparseMixedOut).toContain('highVarianceWarning=<invalid>');
    expect(sparseMixedOut).toContain('invalidReports=1');
    expect(sparseMixedOut).not.toContain('highVarianceWarning=false');

    // Throwing array element getter at index 2
    const throwingElemArr: unknown[] = [validA, validB];
    Object.defineProperty(throwingElemArr, '2', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom-array-element');
      },
    });
    const throwingElemOut = formatMultiRunSpreadSummary(
      throwingElemArr as unknown as MultiRunReportInput,
    );
    expect(throwingElemOut).toContain('count=2');
    expect(throwingElemOut).toContain('highVarianceWarning=<invalid>');
    expect(throwingElemOut).toContain('invalidReports=1');
    expect(throwingElemOut).not.toContain('highVarianceWarning=false');

    // Single negative p50 and all-invalid batches must never pretend count > 0 or emit fake 0ms/false
    for (const [label, allBad, expectedInvalid] of [
      ['single-neg5', [makePerfReport(-5)], 1],
      ['all-NaN-and-neg', [makePerfReport(Number.NaN), makePerfReport(-5)], 2],
      ['all-sparse-2', new Array<Pick<PlaytestRunReport, 'performance'>>(2), 2],
      ['all-null-revoked', [null, revokedReport.proxy], 2],
    ] as const) {
      const out = formatMultiRunSpreadSummary(allBad as unknown as MultiRunReportInput);
      expect(out, `${label} exact invalid summary`).toBe(
        `[MultiRunSpread] count=0 metric=combatFrameWorkMs.p50 min=<invalid> median=<invalid> max=<invalid> spreadRatio=<invalid> highVarianceWarning=<invalid> invalidReports=${expectedInvalid}`,
      );
      expect(out, `${label} must not emit highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );
    }

    // Non-negative p50 === 0 controls preserve existing contract
    expect(
      formatMultiRunSpreadSummary([makePerfReport(0), makePerfReport(0), makePerfReport(3.0)]),
    ).toBe(
      '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=0ms median=0ms max=3ms spreadRatio=Infinity highVarianceWarning=true',
    );
    expect(formatMultiRunSpreadSummary([makePerfReport(0), makePerfReport(0)])).toBe(
      '[MultiRunSpread] count=2 metric=combatFrameWorkMs.p50 min=0ms median=0ms max=0ms spreadRatio=0.0% highVarianceWarning=true',
    );
    expect(formatMultiRunSpreadSummary([makePerfReport(0)])).toBe(
      '[MultiRunSpread] count=1 metric=combatFrameWorkMs.p50 min=0ms median=0ms max=0ms spreadRatio=0.0% highVarianceWarning=false',
    );
    expect(formatMultiRunSpreadSummary([makePerfReport(-0)])).toBe(
      '[MultiRunSpread] count=1 metric=combatFrameWorkMs.p50 min=0ms median=0ms max=0ms spreadRatio=0.0% highVarianceWarning=false',
    );
  });

  it('[R111-4B] fails closed without throwing on non-array / Proxy top-level reports and invalid warnThresholdRatio', () => {
    const revokedArr = Proxy.revocable([makePerfReport(2.0), makePerfReport(2.0)], {});
    revokedArr.revoke();

    const throwingLenProxy = new Proxy<unknown[]>([], {
      get(_target, prop) {
        if (prop === 'length') {
          throw new Error('boom-length');
        }
        return undefined;
      },
    });
    const hugeLenProxy = new Proxy<unknown[]>([], {
      get(target, prop, receiver) {
        if (prop === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const fractionalLenProxy = new Proxy<unknown[]>([], {
      get(target, prop, receiver) {
        if (prop === 'length') {
          return 1.5;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const liveArrayProxy = new Proxy([makePerfReport(2.0), makePerfReport(2.0)], {});

    const invalidTopLevelReports: readonly [string, unknown][] = [
      ['null', null],
      ['undefined', undefined],
      ['number', 123],
      ['string', 'bad'],
      ['plain-object', { 0: makePerfReport(2.0), length: 1 }],
      ['Set', new Set([makePerfReport(2.0)])],
      ['Float64Array', new Float64Array([2.0, 2.0])],
      ['symbol', Symbol('reports')],
      ['revoked-array-proxy', revokedArr.proxy],
      ['throwing-length-proxy', throwingLenProxy],
      ['huge-length-proxy', hugeLenProxy],
      ['fractional-length-proxy', fractionalLenProxy],
      ['live-array-proxy', liveArrayProxy],
    ];

    for (const [label, badReports] of invalidTopLevelReports) {
      let out = '';
      expect(() => {
        out = formatMultiRunSpreadSummary(badReports as unknown as MultiRunReportInput);
      }, `${label} must not throw`).not.toThrow();
      expect(out, `${label} must report <invalid reports: ...>`).toMatch(
        /^\[MultiRunSpread\] <invalid reports: [^>]+>$/,
      );
      expect(out, `${label} must not emit highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );
      expect(out, `${label} must not emit count=`).not.toContain('count=');
    }

    // Invalid warnThresholdRatio values fail closed across valid batch, empty batch, mixed batch, and invalid top-level
    const revokedThreshold = Proxy.revocable({}, {});
    revokedThreshold.revoke();
    const invalidThresholds: readonly [string, unknown][] = [
      ['NaN', Number.NaN],
      ['PosInf', Number.POSITIVE_INFINITY],
      ['NegInf', Number.NEGATIVE_INFINITY],
      ['zero', 0],
      ['neg-zero', -0],
      ['negative', -0.15],
      ['null', null],
      ['string', '0.15'],
      ['object', {}],
      [
        'throwing-coercion-object',
        {
          valueOf() {
            throw new Error('boom-valueOf');
          },
          toString() {
            throw new Error('boom-toString');
          },
        },
      ],
      ['symbol', Symbol('threshold')],
      ['revoked-proxy', revokedThreshold.proxy],
    ];
    const cleanBatch = [makePerfReport(2.0), makePerfReport(2.04), makePerfReport(2.08)];

    for (const [label, badThreshold] of invalidThresholds) {
      let out = '';
      expect(() => {
        out = formatMultiRunSpreadSummary(cleanBatch, badThreshold as unknown as number);
      }, `threshold ${label} on clean batch must not throw`).not.toThrow();
      expect(out, `threshold ${label} must mark highVarianceWarning=<invalid>`).toContain(
        'highVarianceWarning=<invalid>',
      );
      expect(out, `threshold ${label} must disclose warnThresholdRatio=<invalid>`).toContain(
        'warnThresholdRatio=<invalid>',
      );
      expect(out, `threshold ${label} must not emit highVarianceWarning=false`).not.toContain(
        'highVarianceWarning=false',
      );

      const emptyOut = formatMultiRunSpreadSummary([], badThreshold as unknown as number);
      expect(emptyOut, `threshold ${label} on empty batch`).toContain(
        'highVarianceWarning=<invalid> warnThresholdRatio=<invalid>',
      );
      expect(emptyOut, `threshold ${label} on empty batch must not emit false`).not.toContain(
        'highVarianceWarning=false',
      );
    }

    // Combined invalid report + invalid threshold discloses both
    const bothBadOut = formatMultiRunSpreadSummary(
      [makePerfReport(2.0), makePerfReport(2.0), makePerfReport(Number.NaN)],
      -0.1,
    );
    expect(bothBadOut).toContain('count=2');
    expect(bothBadOut).toContain('highVarianceWarning=<invalid>');
    expect(bothBadOut).toContain('invalidReports=1');
    expect(bothBadOut).toContain('warnThresholdRatio=<invalid>');

    // Combined invalid top-level + invalid threshold discloses both
    const topAndThresholdBad = formatMultiRunSpreadSummary(
      null as unknown as MultiRunReportInput,
      Number.NaN,
    );
    expect(topAndThresholdBad).toBe(
      '[MultiRunSpread] <invalid reports: null> warnThresholdRatio=<invalid>',
    );
  });

  it('[R111-4B] reads each element and nested property at most once and preserves exact format for valid inputs', () => {
    // 1. Single-read instrumentation across array index, performance, combatFrameWorkMs, and p50
    const counts = {
      elem0: 0,
      elem1: 0,
      perf0: 0,
      perf1: 0,
      cfw0: 0,
      cfw1: 0,
      p50_0: 0,
      p50_1: 0,
    };

    const makeInstrumentedReport = (
      p50Value: number,
      keys: {
        perf: 'perf0' | 'perf1';
        cfw: 'cfw0' | 'cfw1';
        p50: 'p50_0' | 'p50_1';
      },
    ): Record<string, unknown> => {
      const cfw: Record<string, unknown> = {};
      Object.defineProperty(cfw, 'p50', {
        enumerable: true,
        configurable: true,
        get() {
          counts[keys.p50] += 1;
          return p50Value;
        },
      });
      const perf: Record<string, unknown> = {};
      Object.defineProperty(perf, 'combatFrameWorkMs', {
        enumerable: true,
        configurable: true,
        get() {
          counts[keys.cfw] += 1;
          return cfw;
        },
      });
      const report: Record<string, unknown> = {};
      Object.defineProperty(report, 'performance', {
        enumerable: true,
        configurable: true,
        get() {
          counts[keys.perf] += 1;
          return perf;
        },
      });
      return report;
    };

    const r0 = makeInstrumentedReport(2.0, { perf: 'perf0', cfw: 'cfw0', p50: 'p50_0' });
    const r1 = makeInstrumentedReport(2.04, { perf: 'perf1', cfw: 'cfw1', p50: 'p50_1' });
    const instrumentedReports: unknown[] = [];
    Object.defineProperty(instrumentedReports, '0', {
      enumerable: true,
      configurable: true,
      get() {
        counts.elem0 += 1;
        return r0;
      },
    });
    Object.defineProperty(instrumentedReports, '1', {
      enumerable: true,
      configurable: true,
      get() {
        counts.elem1 += 1;
        return r1;
      },
    });

    const singleReadOut = formatMultiRunSpreadSummary(
      instrumentedReports as unknown as MultiRunReportInput,
    );
    expect(singleReadOut).toBe(
      '[MultiRunSpread] count=2 metric=combatFrameWorkMs.p50 min=2ms median=2.02ms max=2.04ms spreadRatio=2.0% highVarianceWarning=false',
    );
    for (const [key, readCount] of Object.entries(counts)) {
      expect(readCount, `read count for ${key}`).toBe(1);
    }

    // 2. Stateful p50 getter: 1st valid -> 2nd throw succeeds; 1st throw -> 2nd valid fails closed
    let validThenThrowReads = 0;
    const validThenThrowCfw: Record<string, unknown> = {};
    Object.defineProperty(validThenThrowCfw, 'p50', {
      enumerable: true,
      configurable: true,
      get() {
        validThenThrowReads += 1;
        if (validThenThrowReads === 1) {
          return 2.04;
        }
        throw new Error('boom-second-read');
      },
    });
    expect(
      formatMultiRunSpreadSummary([
        makePerfReport(2.0),
        { performance: { combatFrameWorkMs: validThenThrowCfw } } as unknown as Pick<
          PlaytestRunReport,
          'performance'
        >,
      ]),
    ).toBe(
      '[MultiRunSpread] count=2 metric=combatFrameWorkMs.p50 min=2ms median=2.02ms max=2.04ms spreadRatio=2.0% highVarianceWarning=false',
    );
    expect(validThenThrowReads).toBe(1);

    let throwThenValidReads = 0;
    const throwThenValidCfw: Record<string, unknown> = {};
    Object.defineProperty(throwThenValidCfw, 'p50', {
      enumerable: true,
      configurable: true,
      get() {
        throwThenValidReads += 1;
        if (throwThenValidReads === 1) {
          throw new Error('boom-first-read');
        }
        return 2.04;
      },
    });
    const throwFirstOut = formatMultiRunSpreadSummary([
      makePerfReport(2.0),
      { performance: { combatFrameWorkMs: throwThenValidCfw } } as unknown as Pick<
        PlaytestRunReport,
        'performance'
      >,
    ]);
    expect(throwFirstOut).toContain('count=1');
    expect(throwFirstOut).toContain('highVarianceWarning=<invalid>');
    expect(throwFirstOut).toContain('invalidReports=1');
    expect(throwFirstOut).not.toContain('highVarianceWarning=false');
    expect(throwThenValidReads).toBe(1);

    // 3. Full-valid positive controls (default threshold, custom valid threshold, single, empty, Object.create(null))
    expect(
      formatMultiRunSpreadSummary([
        makePerfReport(1.94),
        makePerfReport(2.955),
        makePerfReport(2.817),
      ]),
    ).toBe(
      '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=1.94ms median=2.817ms max=2.955ms spreadRatio=36.0% highVarianceWarning=true',
    );
    expect(
      formatMultiRunSpreadSummary(
        [makePerfReport(1.94), makePerfReport(2.955), makePerfReport(2.817)],
        0.5,
      ),
    ).toBe(
      '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=1.94ms median=2.817ms max=2.955ms spreadRatio=36.0% highVarianceWarning=false',
    );
    expect(
      formatMultiRunSpreadSummary(
        [makePerfReport(2.0), makePerfReport(2.04), makePerfReport(2.08)],
        0.02,
      ),
    ).toBe(
      '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=2ms median=2.04ms max=2.08ms spreadRatio=3.9% highVarianceWarning=true',
    );
    expect(formatMultiRunSpreadSummary([makePerfReport(2.5)])).toBe(
      '[MultiRunSpread] count=1 metric=combatFrameWorkMs.p50 min=2.5ms median=2.5ms max=2.5ms spreadRatio=0.0% highVarianceWarning=false',
    );
    expect(formatMultiRunSpreadSummary([])).toBe(
      '[MultiRunSpread] count=0 metric=combatFrameWorkMs.p50 min=0ms median=0ms max=0ms spreadRatio=0.0% highVarianceWarning=false',
    );

    const makeNullProtoReport = (p50: number): Pick<PlaytestRunReport, 'performance'> => {
      const cfw = Object.assign(Object.create(null) as Record<string, unknown>, { p50 });
      const perf = Object.assign(Object.create(null) as Record<string, unknown>, {
        combatFrameWorkMs: cfw,
      });
      return Object.assign(Object.create(null) as Record<string, unknown>, {
        performance: perf,
      }) as unknown as Pick<PlaytestRunReport, 'performance'>;
    };
    expect(
      formatMultiRunSpreadSummary([
        makeNullProtoReport(2.0),
        makeNullProtoReport(2.04),
        makeNullProtoReport(2.08),
      ]),
    ).toBe(
      '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=2ms median=2.04ms max=2.08ms spreadRatio=3.9% highVarianceWarning=false',
    );
  });
});

describe('[R111-4B R2] formatMultiRunSpreadSummary sparse-array DoS, non-plain-array, and prototype index 0 pollution hardening', () => {
  type MultiRunReportInput = Parameters<typeof formatMultiRunSpreadSummary>[0];

  const makePerfReport = (p50: unknown): Pick<PlaytestRunReport, 'performance'> =>
    ({
      performance: {
        combatFrameWorkMs: { p50 },
      },
    }) as unknown as Pick<PlaytestRunReport, 'performance'>;

  it('[R111-4B R2] handles huge sparse arrays in O(ownKeys) deterministically without CPU DoS and ignores non-index own properties', () => {
    // Warm up JIT/module paths before checking the secondary anti-DoS wall-clock ceiling.
    formatMultiRunSpreadSummary([makePerfReport(2.0)]);

    // Deterministic O(ownKeys) complexity probe:
    // - Non-enumerable getters on unpopulated hole indices of Array.prototype catch any O(length)
    //   prototype-traversing index scan (reports[i], for..of, forEach) with zero wall-clock noise.
    // - Own-key enumeration & own-property check counters catch any O(length) hasOwnProperty /
    //   getOwnPropertyDescriptor scan while proving O(ownKeys) invariance as array.length scales.
    const runSparseWithDeterministicGuards = (
      sparseInput: readonly unknown[],
      holeProbeKeys: readonly string[],
    ): {
      readonly output: string;
      readonly holeAccesses: number;
      readonly ownKeyEnumCalls: number;
      readonly ownPropCheckCalls: number;
      readonly elapsedMs: number;
    } => {
      const arrProto = Array.prototype as unknown as Record<string, unknown>;
      const priorHoleDescriptors = new Map<string, PropertyDescriptor | undefined>();
      const origHasOwnProperty = Object.prototype.hasOwnProperty;
      const origHasOwn = Object.hasOwn;
      const origGetOwnPropertyNames = Object.getOwnPropertyNames;
      const origObjectKeys = Object.keys;
      const origReflectOwnKeys = Reflect.ownKeys;
      const origGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;

      let holeAccesses = 0;
      let ownKeyEnumCalls = 0;
      let ownPropCheckCalls = 0;

      try {
        for (const key of holeProbeKeys) {
          priorHoleDescriptors.set(key, origGetOwnPropertyDescriptor(arrProto, key));
          Object.defineProperty(arrProto, key, {
            configurable: true,
            enumerable: false,
            get() {
              holeAccesses += 1;
              return makePerfReport(999);
            },
          });
        }

        Object.prototype.hasOwnProperty = function trackedHasOwnProperty(
          this: unknown,
          prop: PropertyKey,
        ): boolean {
          if (this === sparseInput) {
            ownPropCheckCalls += 1;
          }
          return origHasOwnProperty.call(this, prop);
        };
        Object.hasOwn = function trackedHasOwn(obj: object, prop: PropertyKey): boolean {
          if (obj === sparseInput) {
            ownPropCheckCalls += 1;
          }
          return origHasOwn(obj, prop);
        };
        Object.getOwnPropertyNames = function trackedGetOwnPropertyNames(obj: unknown): string[] {
          if (obj === sparseInput) {
            ownKeyEnumCalls += 1;
          }
          return origGetOwnPropertyNames(obj);
        };
        Object.keys = function trackedObjectKeys(obj: NonNullable<unknown>): string[] {
          if (obj === sparseInput) {
            ownKeyEnumCalls += 1;
          }
          return origObjectKeys(obj);
        };
        Reflect.ownKeys = function trackedReflectOwnKeys(obj: object): (string | symbol)[] {
          if (obj === sparseInput) {
            ownKeyEnumCalls += 1;
          }
          return origReflectOwnKeys(obj);
        };
        Object.getOwnPropertyDescriptor = function trackedGetOwnPropertyDescriptor(
          obj: unknown,
          prop: PropertyKey,
        ): PropertyDescriptor | undefined {
          if (obj === sparseInput) {
            ownPropCheckCalls += 1;
          }
          return origGetOwnPropertyDescriptor(obj, prop);
        };

        const startMs = performance.now();
        const output = formatMultiRunSpreadSummary(sparseInput as unknown as MultiRunReportInput);
        const elapsedMs = performance.now() - startMs;
        return { output, holeAccesses, ownKeyEnumCalls, ownPropCheckCalls, elapsedMs };
      } finally {
        Object.getOwnPropertyDescriptor = origGetOwnPropertyDescriptor;
        Reflect.ownKeys = origReflectOwnKeys;
        Object.keys = origObjectKeys;
        Object.getOwnPropertyNames = origGetOwnPropertyNames;
        Object.hasOwn = origHasOwn;
        Object.prototype.hasOwnProperty = origHasOwnProperty;
        for (const [key, prior] of priorHoleDescriptors) {
          if (prior === undefined) {
            delete arrProto[key];
          } else {
            Object.defineProperty(arrProto, key, prior);
          }
        }
      }
    };

    // 1. 10M sparse array (first check so pre-fix O(length) scan fails fast without hanging)
    const sparse10M: unknown[] = [];
    sparse10M[0] = makePerfReport(2.0);
    sparse10M.length = 10_000_000;
    const res10M = runSparseWithDeterministicGuards(sparse10M, ['1', '500000']);
    expect(res10M.holeAccesses, '10M sparse array must not probe unpopulated holes').toBe(0);
    expect(res10M.ownKeyEnumCalls, '10M sparse array must enumerate own keys once').toBe(1);
    expect(res10M.ownPropCheckCalls, '10M sparse array own-prop checks must stay O(ownKeys)').toBeLessThanOrEqual(3);
    expect(res10M.output).toBe(
      '[MultiRunSpread] count=1 metric=combatFrameWorkMs.p50 min=2ms median=2ms max=2ms spreadRatio=0.0% highVarianceWarning=<invalid> invalidReports=9999999',
    );

    // 2. 1e9 sparse array (100x larger length with identical ownKeys -> identical O(ownKeys) work)
    const sparse1B: unknown[] = [];
    sparse1B[0] = makePerfReport(2.0);
    sparse1B.length = 1_000_000_000;
    const res1B = runSparseWithDeterministicGuards(sparse1B, ['1', '500000', '999999998']);
    expect(res1B.holeAccesses, '1e9 sparse array must not probe unpopulated holes').toBe(0);
    expect(res1B.ownKeyEnumCalls, '1e9 sparse array must enumerate own keys once').toBe(1);
    expect(
      res1B.ownPropCheckCalls,
      '1e9 sparse array own-prop checks must stay invariant to 100x length growth',
    ).toBe(res10M.ownPropCheckCalls);
    expect(res1B.output).toBe(
      '[MultiRunSpread] count=1 metric=combatFrameWorkMs.p50 min=2ms median=2ms max=2ms spreadRatio=0.0% highVarianceWarning=<invalid> invalidReports=999999999',
    );

    // 3. Max-length empty sparse array (2**32 - 1)
    const sparseMax = new Array<Pick<PlaytestRunReport, 'performance'>>(2 ** 32 - 1);
    const resMax = runSparseWithDeterministicGuards(sparseMax, [
      '0',
      '1',
      '500000',
      '999999998',
      '4294967294',
    ]);
    expect(resMax.holeAccesses, '2**32-1 sparse array must not probe unpopulated holes').toBe(0);
    expect(resMax.ownKeyEnumCalls, '2**32-1 sparse array must enumerate own keys once').toBe(1);
    expect(resMax.ownPropCheckCalls, '2**32-1 sparse array own-prop checks must stay O(1)').toBeLessThanOrEqual(2);
    expect(resMax.output).toBe(
      '[MultiRunSpread] count=0 metric=combatFrameWorkMs.p50 min=<invalid> median=<invalid> max=<invalid> spreadRatio=<invalid> highVarianceWarning=<invalid> invalidReports=4294967295',
    );

    // 4. Huge sparse array with two distant valid reports + extra non-index own properties
    const sparseTwo: unknown[] = [];
    sparseTwo[0] = makePerfReport(1.0);
    sparseTwo[999_999_999] = makePerfReport(3.0);
    const sparseTwoRec = sparseTwo as unknown as Record<string, unknown>;
    sparseTwoRec['extra'] = makePerfReport(999);
    sparseTwoRec['-1'] = makePerfReport(999);
    sparseTwoRec['01'] = makePerfReport(999);
    sparseTwoRec['1.5'] = makePerfReport(999);
    sparseTwoRec['4294967295'] = makePerfReport(999);
    const resTwo = runSparseWithDeterministicGuards(sparseTwo, ['1', '500000', '999999998']);
    expect(resTwo.holeAccesses, 'distant sparse array must not probe unpopulated holes').toBe(0);
    expect(resTwo.ownKeyEnumCalls, 'distant sparse array must enumerate own keys once').toBe(1);
    expect(
      resTwo.ownPropCheckCalls,
      'distant sparse array own-prop checks must stay O(ownKeys)',
    ).toBeLessThanOrEqual(4);
    expect(resTwo.output).toBe(
      '[MultiRunSpread] count=2 metric=combatFrameWorkMs.p50 min=1ms median=2ms max=3ms spreadRatio=100.0% highVarianceWarning=<invalid> invalidReports=999999998',
    );

    // Generous secondary anti-DoS wall-clock ceiling across all 4 sparse arrays (~6.3B total length).
    const totalSparseElapsedMs =
      res10M.elapsedMs + res1B.elapsedMs + resMax.elapsedMs + resTwo.elapsedMs;
    expect(
      totalSparseElapsedMs,
      `combined sparse-array DoS backstop took ${totalSparseElapsedMs.toFixed(2)}ms`,
    ).toBeLessThan(2000);

    // 5. Dense valid array with extra non-index own string properties ignores them cleanly
    const denseExtra: unknown[] = [makePerfReport(2.0), makePerfReport(2.04), makePerfReport(2.08)];
    const denseExtraRec = denseExtra as unknown as Record<string, unknown>;
    denseExtraRec['extra'] = makePerfReport(999);
    denseExtraRec['-1'] = makePerfReport(999);
    denseExtraRec['01'] = makePerfReport(999);
    denseExtraRec['1.5'] = makePerfReport(999);
    denseExtraRec['4294967295'] = makePerfReport(999);
    expect(formatMultiRunSpreadSummary(denseExtra as unknown as MultiRunReportInput)).toBe(
      '[MultiRunSpread] count=3 metric=combatFrameWorkMs.p50 min=2ms median=2.04ms max=2.08ms spreadRatio=3.9% highVarianceWarning=false',
    );

    // 6. Larger dense batch (>1024 items) exercises Float64Array growth cleanly
    const largeDense: Pick<PlaytestRunReport, 'performance'>[] = [];
    for (let i = 0; i < 1200; i += 1) {
      largeDense.push(makePerfReport(i === 0 ? 1.0 : i === 1199 ? 3.0 : 2.0));
    }
    expect(formatMultiRunSpreadSummary(largeDense)).toBe(
      '[MultiRunSpread] count=1200 metric=combatFrameWorkMs.p50 min=1ms median=2ms max=3ms spreadRatio=100.0% highVarianceWarning=true',
    );
  });

  it('[R111-4B R2] rejects Array subclasses, mutated-prototype arrays, and own Symbol.toStringTag arrays as non-plain-array', () => {
    class MyArr extends Array<Pick<PlaytestRunReport, 'performance'>> {}
    const subArr = new MyArr(makePerfReport(2.0), makePerfReport(2.04));

    const customProtoArr = Object.setPrototypeOf(
      [makePerfReport(2.0), makePerfReport(2.04)],
      Object.create(Array.prototype),
    );
    const nullProtoArr = Object.setPrototypeOf(
      [makePerfReport(2.0), makePerfReport(2.04)],
      null,
    );
    const proxyProtoArr = Object.setPrototypeOf(
      [makePerfReport(2.0), makePerfReport(2.04)],
      new Proxy(Array.prototype, {}),
    );
    const revokedProto = Proxy.revocable(Array.prototype, {});
    const revokedProtoArr = Object.setPrototypeOf(
      [makePerfReport(2.0), makePerfReport(2.04)],
      revokedProto.proxy,
    );
    revokedProto.revoke();

    const taggedArr = [makePerfReport(2.0), makePerfReport(2.04)];
    Object.defineProperty(taggedArr, Symbol.toStringTag, {
      value: 'NotArray',
      configurable: true,
    });

    let ownTagGetterCalls = 0;
    const throwingTagArr = [makePerfReport(2.0), makePerfReport(2.04)];
    Object.defineProperty(throwingTagArr, Symbol.toStringTag, {
      configurable: true,
      get() {
        ownTagGetterCalls += 1;
        throw new Error('boom-own-array-toStringTag');
      },
    });

    const nonPlainCases: readonly [string, unknown][] = [
      ['MyArr-subclass', subArr],
      ['custom-proto', customProtoArr],
      ['null-proto', nullProtoArr],
      ['proxy-proto', proxyProtoArr],
      ['revoked-proxy-proto', revokedProtoArr],
      ['own-Symbol.toStringTag', taggedArr],
      ['own-throwing-Symbol.toStringTag', throwingTagArr],
    ];

    for (const [label, arr] of nonPlainCases) {
      let out = '';
      expect(() => {
        out = formatMultiRunSpreadSummary(arr as unknown as MultiRunReportInput);
      }, `${label} must not throw`).not.toThrow();
      expect(out, `${label} must fail closed as non-plain-array`).toBe(
        '[MultiRunSpread] <invalid reports: non-plain-array>',
      );
      expect(
        formatMultiRunSpreadSummary(arr as unknown as MultiRunReportInput, -0.1),
        `${label} with invalid threshold must disclose both`,
      ).toBe('[MultiRunSpread] <invalid reports: non-plain-array> warnThresholdRatio=<invalid>');
    }
    expect(ownTagGetterCalls).toBe(0);

    // Distinction: live Array Proxy remains <invalid reports: proxy>, revoked Proxy remains proxy/object
    const liveProxy = new Proxy([makePerfReport(2.0), makePerfReport(2.04)], {});
    expect(formatMultiRunSpreadSummary(liveProxy as unknown as MultiRunReportInput)).toBe(
      '[MultiRunSpread] <invalid reports: proxy>',
    );
    const revokedTop = Proxy.revocable([makePerfReport(2.0), makePerfReport(2.04)], {});
    revokedTop.revoke();
    expect(formatMultiRunSpreadSummary(revokedTop.proxy as unknown as MultiRunReportInput)).toMatch(
      /^\[MultiRunSpread\] <invalid reports: (proxy|object)>$/,
    );
  });

  it('[R111-4B R2] stays immune to Object.prototype["0"] and Array.prototype["0"] readonly/getter/noop-setter pollution', () => {
    const objProto = Object.prototype as Record<string, unknown>;
    const arrProto = Array.prototype as unknown as Record<string, unknown>;
    const highVarBatch = [makePerfReport(1.0), makePerfReport(100.0)];
    const expectedHighVar =
      '[MultiRunSpread] count=2 metric=combatFrameWorkMs.p50 min=1ms median=50.5ms max=100ms spreadRatio=196.0% highVarianceWarning=true';

    const pollutionCases: readonly {
      readonly label: string;
      readonly target: Record<string, unknown>;
      readonly descriptor: PropertyDescriptor;
    }[] = [
      {
        label: 'Object.prototype["0"] readonly data property',
        target: objProto,
        descriptor: {
          value: 999,
          writable: false,
          configurable: true,
        },
      },
      {
        label: 'Array.prototype["0"] getter-only',
        target: arrProto,
        descriptor: {
          get() {
            return 100.0;
          },
          configurable: true,
        },
      },
      {
        label: 'Array.prototype["0"] getter + noop setter',
        target: arrProto,
        descriptor: {
          get() {
            return 100.0;
          },
          set() {
            // intentionally swallows writes to index 0
          },
          configurable: true,
        },
      },
      {
        label: 'Object.prototype["0"] getter + noop setter',
        target: objProto,
        descriptor: {
          get() {
            return 100.0;
          },
          set() {
            // intentionally swallows writes to index 0
          },
          configurable: true,
        },
      },
    ];

    const multiBatch: Pick<PlaytestRunReport, 'performance'>[] = [];
    for (let i = 0; i < 12; i += 1) {
      multiBatch.push(makePerfReport(i === 0 ? 1.0 : i === 11 ? 100.0 : 50.5));
    }

    for (const { label, target, descriptor } of pollutionCases) {
      let out = '';
      let multiOut = '';
      let caughtError: unknown = null;
      try {
        Object.defineProperty(target, '0', descriptor);
        out = formatMultiRunSpreadSummary(highVarBatch);
        multiOut = formatMultiRunSpreadSummary(multiBatch);
      } catch (err) {
        caughtError = err;
      } finally {
        delete target['0'];
      }
      expect(caughtError, `${label} must not throw`).toBeNull();
      expect(out, `${label} must preserve exact highVarianceWarning=true output`).toBe(
        expectedHighVar,
      );
      expect(multiOut, `${label} 12-item growth batch must stay exact`).toBe(
        '[MultiRunSpread] count=12 metric=combatFrameWorkMs.p50 min=1ms median=50.5ms max=100ms spreadRatio=196.0% highVarianceWarning=true',
      );
    }

    // 1:1 exact parity between Float64Array spread calculation and evaluateMultiRunSpread across edge series
    const paritySeries: readonly [string, readonly number[], number][] = [
      ['empty', [], 0.15],
      ['single-zero', [0], 0.15],
      ['single-neg-zero', [-0], 0.15],
      ['two-zeros', [0, 0], 0.15],
      ['zero-and-positive', [0, 0, 3.0], 0.15],
      ['exact-threshold-boundary-pass', [1.85, 2.0, 2.15], 0.15],
      ['just-above-threshold-warn', [1.849, 2.0, 2.15], 0.15],
      ['even-unsorted', [5.1234, 2.9876, 4.5555, 3.1111], 0.15],
      ['odd-unsorted-custom-threshold', [9.9999, 1.0001, 5.5, 3.3333, 7.7777], 1.5],
      ['extreme-overflow-ratio', [0, 1e-308, 1e308], 0.15],
      ['extreme-finite-diff', [1e307, 2e307, 3e307], 0.15],
    ];
    for (const [label, values, threshold] of paritySeries) {
      const ref = evaluateMultiRunSpread(values, threshold);
      const refPct =
        Number.isFinite(ref.spreadRatio) && Number.isFinite(ref.spreadRatio * 100)
          ? `${(ref.spreadRatio * 100).toFixed(1)}%`
          : 'Infinity';
      const expectedLine = `[MultiRunSpread] count=${ref.count} metric=combatFrameWorkMs.p50 min=${ref.min}ms median=${ref.median}ms max=${ref.max}ms spreadRatio=${refPct} highVarianceWarning=${String(ref.highVarianceWarning)}`;
      const actualLine = formatMultiRunSpreadSummary(
        values.map((v) => makePerfReport(v)),
        threshold,
      );
      expect(actualLine, `1:1 parity with evaluateMultiRunSpread for ${label}`).toBe(expectedLine);
    }
  });
});

describe('[R113-2] Revoked-Proxy API safety, top-level exotic result hardening, and reparented non-util.types built-in brand probes', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];
  type SpreadOptionsInput = Parameters<typeof formatComparableHighVarianceWarning>[2];
  type MultiRunReportInput = Parameters<typeof formatMultiRunSpreadSummary>[0];
  type DeterminismVerifInput = Parameters<typeof finalizeCliDeterminismVerification>[0];
  type DeterminismOptsInput = Parameters<typeof finalizeCliDeterminismVerification>[1];
  type DeterminismExpectedInput = Parameters<typeof finalizeCliDeterminismVerification>[2];
  type PolicyPairEvalInput = Parameters<typeof formatPolicyPairSummary>[1];

  const cleanP50 = evaluateMultiRunSpread([1.5, 1.55, 1.6], 0.15);
  const cleanP95 = evaluateMultiRunSpread([2.0, 2.1, 2.2], 0.25);
  const cleanP99 = evaluateMultiRunSpread([3.0, 3.1, 3.2], 0.35);
  const highVarP50 = evaluateMultiRunSpread([1.0, 2.0, 3.0], 0.15);

  const makeCleanResult = (): Record<string, unknown> => ({
    comparable: true,
    issues: [],
    thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
    spread: { ...cleanP50 },
    simActiveSpread: { ...cleanP50 },
    tailSpread: { p95: { ...cleanP95 }, p99: { ...cleanP99 } },
    simActiveTailSpread: { p95: { ...cleanP95 }, p99: { ...cleanP99 } },
    p50HighVarianceWarning: false,
    tailHighVarianceWarning: false,
  });

  const makeRevokedObjectProxy = (): unknown => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const makeRevokedArrayProxy = (): unknown => {
    const { proxy, revoke } = Proxy.revocable<unknown[]>([], {});
    revoke();
    return proxy;
  };
  const makeRevokedFunctionProxy = (): unknown => {
    const { proxy, revoke } = Proxy.revocable((): number => 1, {});
    revoke();
    return proxy;
  };

  const makeMinimalRunReport = (): PlaytestRunReport => {
    const stats10 = { count: 10, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 };
    const dt9 = { count: 9, min: 4.0, avg: 4.0, p50: 4.0, p95: 4.0, p99: 4.0, max: 4.0 };
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: 'victory',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'tactical',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261220,
      requestedSeed: 20261220,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 90,
      maxHp: 100,
      finalTide: 1,
      finalTick: 10,
      renderedFrames: 10,
      warmupFrames: 0,
      measuredFrames: 10,
      combatFrames: 10,
      kills: 4,
      overheatCount: 0,
      redlineFrames: 0,
      redlineFrameRatio: 0,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [0, 10, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: 10,
          hpStart: 100,
          hpEnd: 90,
          hpLost: 10,
          killsInTide: 4,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: 10,
          redlineFrames: 0,
          overheatedFrames: 0,
          throttleTierFrames: [0, 10, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 4 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: null,
    };
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261220',
      mode: 'normal',
      policy: 'tactical',
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: 'tactical',
        policyVersion: 'tactical-v2',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        mobileUserAgent: null,
        nodeVersion: 'v26.0.0',
        platform: 'win32',
        viewport: {
          width: 1280,
          height: 720,
          dpr: 1,
          mobile: false,
          backingWidth: 1280,
          backingHeight: 720,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
      performance: {
        wallDurationMs: 40,
        combatWallDurationMs: 40,
        screenshotPauseMs: 0,
        warmupFrames: 0,
        measuredFrames: 10,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs: dt9,
        frameWorkMs: stats10,
        combatRafDtMs: dt9,
        combatFrameWorkMs: stats10,
        simActiveCombatFrameWorkMs: stats10,
        perfByTide: {
          '1': {
            combatFrames: 10,
            simActiveCombatFrames: 10,
            peakConcurrent: 4,
            frameWorkMs: stats10,
            simActiveFrameWorkMs: stats10,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: 10,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: 10, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
      },
      consoleErrors: [],
      screenshots: [],
    };
  };

  it('[R113-2.1] handles revoked Proxies without throwing across validateRunReport, formatRunSummary, finalizeCliDeterminismVerification, and formatPolicyPairSummary', () => {
    const cleanRep = makeMinimalRunReport();
    expect(validateRunReport('clean', cleanRep).ok).toBe(true);

    const revokedTargets: readonly [string, () => unknown, string][] = [
      ['revoked-object', makeRevokedObjectProxy, 'object'],
      ['revoked-array', makeRevokedArrayProxy, 'object'],
      ['revoked-function', makeRevokedFunctionProxy, 'function'],
    ];

    for (const [label, makeRevoked, expectedKind] of revokedTargets) {
      // 1. validateRunReport top-level revoked Proxy
      let vr: ReturnType<typeof validateRunReport> | undefined;
      expect(() => {
        vr = validateRunReport('run1', makeRevoked() as unknown as PlaytestRunReport);
      }, `validateRunReport top-level ${label}`).not.toThrow();
      expect(vr?.ok).toBe(false);
      expect(vr?.errors.join(' | ')).toContain(`Invalid report object (got ${expectedKind})`);

      // 2. validateRunReport consoleErrors: [revoked] and consoleErrors: revoked
      let vrEntry: ReturnType<typeof validateRunReport> | undefined;
      expect(() => {
        vrEntry = validateRunReport('run1', {
          ...cleanRep,
          consoleErrors: [makeRevoked()] as unknown as PlaytestRunReport['consoleErrors'],
        });
      }, `validateRunReport consoleErrors[0] ${label}`).not.toThrow();
      expect(vrEntry?.ok).toBe(false);
      expect(vrEntry?.errors.join(' | ')).toContain(
        `Invalid consoleErrors[0]: expected object (got ${expectedKind})`,
      );

      let vrArr: ReturnType<typeof validateRunReport> | undefined;
      expect(() => {
        vrArr = validateRunReport('run1', {
          ...cleanRep,
          consoleErrors: makeRevoked() as unknown as PlaytestRunReport['consoleErrors'],
        });
      }, `validateRunReport consoleErrors root ${label}`).not.toThrow();
      expect(vrArr?.ok).toBe(false);
      expect(vrArr?.errors.join(' | ')).toContain(
        `Invalid consoleErrors: expected array (got ${expectedKind})`,
      );

      // 3. formatRunSummary top-level revoked Proxy
      let summary = '';
      expect(() => {
        summary = formatRunSummary('run1', makeRevoked() as unknown as PlaytestRunReport);
      }, `formatRunSummary top-level ${label}`).not.toThrow();
      expect(summary).toBe(`[run1] <invalid report: ${expectedKind}>`);

      // 4. finalizeCliDeterminismVerification top-level revoked Proxy
      let detRes: ReturnType<typeof finalizeCliDeterminismVerification> | undefined;
      expect(() => {
        detRes = finalizeCliDeterminismVerification(makeRevoked() as unknown as DeterminismVerifInput);
      }, `finalizeCliDeterminismVerification top-level ${label}`).not.toThrow();
      expect(detRes?.report.verified).toBe(false);
      expect(detRes?.run1Validation.ok).toBe(false);
      expect(detRes?.run2Validation.ok).toBe(false);
      expect(detRes?.report.mismatches).toEqual(
        expect.arrayContaining([
          { field: 'verification', run1: `<invalid:${expectedKind}>`, run2: null },
        ]),
      );

      // 5. finalizeCliDeterminismVerification expectedOptions & options.expectedOptions revoked Proxy
      const cleanVerif = buildDeterminismVerificationReport(
        { turret: 'ashrain', seed: 20261220, mode: 'normal' },
        cleanRep,
        makeMinimalRunReport(),
      );
      expect(finalizeCliDeterminismVerification(cleanVerif).report.verified).toBe(true);
      let detExpected3rd: ReturnType<typeof finalizeCliDeterminismVerification> | undefined;
      expect(() => {
        detExpected3rd = finalizeCliDeterminismVerification(
          cleanVerif,
          undefined,
          makeRevoked() as unknown as DeterminismExpectedInput,
        );
      }, `finalizeCliDeterminismVerification 3rd-arg expectedOptions ${label}`).not.toThrow();
      expect(detExpected3rd?.report.verified).toBe(false);
      expect(detExpected3rd?.report.mismatches).toEqual(
        expect.arrayContaining([
          { field: 'options', run1: `<invalid:${expectedKind}>`, run2: null },
        ]),
      );

      let detExpectedProp: ReturnType<typeof finalizeCliDeterminismVerification> | undefined;
      expect(() => {
        detExpectedProp = finalizeCliDeterminismVerification(cleanVerif, {
          expectedOptions: makeRevoked() as unknown as DeterminismExpectedInput,
        });
      }, `finalizeCliDeterminismVerification options.expectedOptions ${label}`).not.toThrow();
      expect(detExpectedProp?.report.verified).toBe(false);
      expect(detExpectedProp?.report.mismatches).toEqual(
        expect.arrayContaining([
          { field: 'options.expectedOptions', run1: `<invalid:${expectedKind}>`, run2: null },
        ]),
      );
    }

    // Additional nested revoked Proxy array/field slots across all 4 APIs
    const nestedRevokedRep = {
      ...cleanRep,
      screenshots: makeRevokedArrayProxy(),
      difficultyGate: {
        evaluated: true,
        passed: true,
        hpLostThroughTide10: 0,
        alarms: makeRevokedArrayProxy(),
      },
      gameplay: {
        ...cleanRep.gameplay,
        tideTimeline: makeRevokedArrayProxy(),
        bossEncounters: makeRevokedArrayProxy(),
        throttleTierFrames: makeRevokedArrayProxy(),
        preAppliedUpgrades: makeRevokedArrayProxy(),
        unrecognizedAshlingKinds: makeRevokedArrayProxy(),
        unrecognizedOfferedCardIds: makeRevokedObjectProxy(),
      },
    } as unknown as PlaytestRunReport;

    let nestedSummary = '';
    expect(() => {
      nestedSummary = formatRunSummary('nested', nestedRevokedRep);
    }).not.toThrow();
    expect(nestedSummary).toContain('hpByTide: <invalid>');
    expect(nestedSummary).toContain('difficultyGate: <invalid>');
    expect(nestedSummary).toContain('boss=<invalid>');
    expect(nestedSummary).toContain('screenshots (<invalid>): <invalid>');

    expect(() => {
      const vr = validateRunReport(
        'nested-opts',
        {
          ...cleanRep,
          gameplay: {
            ...cleanRep.gameplay,
            unrecognizedAshlingKinds: makeRevokedArrayProxy() as unknown as string[],
            unrecognizedOfferedCardIds: makeRevokedObjectProxy() as unknown as string[],
          },
        },
        makeRevokedObjectProxy() as unknown as Parameters<typeof validateRunReport>[2],
      );
      expect(vr.ok).toBe(false);
    }).not.toThrow();

    const cleanVerif = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261220, mode: 'normal' },
      cleanRep,
      makeMinimalRunReport(),
    );
    expect(() => {
      const res = finalizeCliDeterminismVerification(
        {
          ...cleanVerif,
          mismatches: makeRevokedArrayProxy() as unknown as DeterminismVerifInput['mismatches'],
        },
        makeRevokedObjectProxy() as unknown as DeterminismOptsInput,
      );
      expect(res.report.verified).toBe(false);
      expect(res.report.mismatches).toEqual(
        expect.arrayContaining([
          { field: 'verification.mismatches', run1: '<invalid:object>', run2: null },
        ]),
      );
    }).not.toThrow();

    expect(() => {
      const res = finalizeCliDeterminismVerification({
        ...cleanVerif,
        mismatches: [
          makeRevokedObjectProxy(),
          { field: 'run1.provenance', run1: makeRevokedArrayProxy(), run2: null },
        ] as unknown as DeterminismVerifInput['mismatches'],
        run1: makeRevokedObjectProxy() as unknown as PlaytestRunReport,
        run2: makeRevokedArrayProxy() as unknown as PlaytestRunReport,
      });
      expect(res.report.verified).toBe(false);
    }).not.toThrow();

    expect(() => {
      const pairLine = formatPolicyPairSummary(cleanRep, {
        passed: true,
        tacticalTier0Ratio: 0.9,
        alarms: makeRevokedArrayProxy(),
      } as unknown as PolicyPairEvalInput);
      expect(pairLine).toContain('alarms=n/a');
    }).not.toThrow();
  });

  it('[R113-2.2] rejects exotic, class-instance, and live-Proxy top-level result via isPlainSubRecord while preserving non-object and plain-prototype contracts', () => {
    class CustomResult {
      readonly comparable = true;
      readonly issues: readonly string[] = [];
      readonly thresholds = { p50: 0.15, p95: 0.25, p99: 0.35 };
      readonly spread = { ...cleanP50 };
      readonly tailSpread = { p95: { ...cleanP95 }, p99: { ...cleanP99 } };
      readonly p50HighVarianceWarning = false;
      readonly tailHighVarianceWarning = false;
    }

    const cleanResult = makeCleanResult();
    expect(formatComparableHighVarianceWarning(cleanResult as unknown as SpreadInput)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(cleanResult as unknown as SpreadInput)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );

    const exoticTopCases: readonly [string, unknown, 'non-plain-object' | 'proxy'][] = [
      ['Date+cleanResult', Object.assign(new Date('2026-01-01T00:00:00.000Z'), cleanResult), 'non-plain-object'],
      ['Map+cleanResult', Object.assign(new Map<string, number>(), cleanResult), 'non-plain-object'],
      ['Set+cleanResult', Object.assign(new Set<number>(), cleanResult), 'non-plain-object'],
      ['CustomClass', new CustomResult(), 'non-plain-object'],
      [
        'reparented-URL+cleanResult',
        Object.assign(
          Object.setPrototypeOf(new URL('https://example.com'), Object.prototype) as Record<string, unknown>,
          cleanResult,
        ),
        'non-plain-object',
      ],
      [
        'own-Symbol.toStringTag+cleanResult',
        Object.assign({}, cleanResult, { [Symbol.toStringTag]: 'ForgedResult' }),
        'non-plain-object',
      ],
      ['live-Proxy(cleanResult)', new Proxy(cleanResult, {}), 'proxy'],
    ];

    for (const [label, payload, expectedKind] of exoticTopCases) {
      const typed = payload as unknown as SpreadInput;
      const summary = formatComparableMultiRunSpreadSummary(typed);
      expect(summary, `${label} summary must fail closed`).toBe(
        `[MultiRunSpread] <invalid result: ${expectedKind}>`,
      );
      const warn = formatComparableHighVarianceWarning(typed);
      expect(warn, `${label} warning must fail closed (non-null)`).not.toBeNull();
      expect(warn!, `${label} warning must disclose <invalid result: ${expectedKind}>`).toContain(
        `<invalid result: ${expectedKind}>`,
      );
    }

    // Live Array Proxy top-level summary reports proxy, plain array reports array
    expect(
      formatComparableMultiRunSpreadSummary(new Proxy([], {}) as unknown as SpreadInput),
    ).toBe('[MultiRunSpread] <invalid result: proxy>');
    expect(formatComparableMultiRunSpreadSummary([] as unknown as SpreadInput)).toBe(
      '[MultiRunSpread] <invalid result: array>',
    );

    // Exotic top-level carrying high-variance fields MUST stay non-null (never silently drop warning)
    const highVarDate = Object.assign(new Date('2026-01-01T00:00:00.000Z'), {
      ...cleanResult,
      spread: { ...highVarP50 },
      p50HighVarianceWarning: true,
    }) as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(highVarDate)).toContain(
      '<invalid result: non-plain-object>',
    );
    expect(formatComparableMultiRunSpreadSummary(highVarDate)).toBe(
      '[MultiRunSpread] <invalid result: non-plain-object>',
    );

    // Existing contract preserved for null / undefined / primitives / array
    for (const [val, expectedKind] of [
      [null, 'null'],
      [undefined, 'undefined'],
      ['bad', 'string'],
      [123, 'number'],
      [true, 'boolean'],
      [[], 'array'],
    ] as const) {
      expect(
        formatComparableHighVarianceWarning(val as unknown as SpreadInput),
        `warning(${expectedKind})`,
      ).toBeNull();
      expect(
        formatComparableMultiRunSpreadSummary(val as unknown as SpreadInput),
        `summary(${expectedKind})`,
      ).toBe(`[MultiRunSpread] <invalid result: ${expectedKind}>`);
    }

    // Legitimate Object.create(null) and plain-prototype Object.create({ ... }) top-level results still pass
    const nullProtoTop = Object.assign(
      Object.create(null) as Record<string, unknown>,
      cleanResult,
    ) as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(nullProtoTop)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(nullProtoTop)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );

    const plainProtoTop = Object.assign(
      Object.create({ p50HighVarianceWarning: true }) as Record<string, unknown>,
      cleanResult,
    ) as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(plainProtoTop)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary(plainProtoTop)).toContain(
      'highVarianceWarning=false tailHighVarianceWarning=false',
    );
  });

  it('[R113-2.3] blocks reparented non-util.types built-ins via zero-side-effect brand probes without false positives under throwing Symbol.toStringTag', () => {
    const cleanResult = makeCleanResult() as unknown as SpreadInput;
    const validOptsObj = { tailP95WarnThresholdRatio: 0.25, tailP99WarnThresholdRatio: 0.35 };

    // Verify FinalizationRegistry probe causes zero side effects on registered tokens
    const trackedToken = { id: 'keep-me' };
    const trackedTarget = {};
    const trackedFr = new FinalizationRegistry(() => {});
    trackedFr.register(trackedTarget, 'held', trackedToken);
    const reparentedTrackedFr = Object.assign(
      Object.setPrototypeOf(trackedFr, Object.prototype) as Record<string, unknown>,
      cleanP50,
    );
    const frRes = { ...makeCleanResult(), spread: reparentedTrackedFr } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(frRes)).toContain(
      'invalid sample(s): p50(entry=<invalid>, got [object])',
    );
    expect(formatComparableMultiRunSpreadSummary(frRes)).toContain('highVarianceWarning=<invalid>');
    expect(
      FinalizationRegistry.prototype.unregister.call(trackedFr, trackedToken),
      'FinalizationRegistry brand probe must not unregister user tokens',
    ).toBe(true);

    const makeReparentedBuiltins = (
      targetProto: object | null,
    ): readonly [string, object][] => {
      const reparent = <T extends object>(inst: T): T =>
        Object.setPrototypeOf(inst, targetProto) as T;
      const mc = new MessageChannel();
      mc.port1.close();
      mc.port2.close();
      const bc = new BroadcastChannel('r113-2-probe');
      bc.close();
      return [
        ['URL', reparent(new URL('https://example.com'))],
        ['URLSearchParams', reparent(new URLSearchParams('a=1'))],
        ['WeakRef', reparent(new WeakRef({}))],
        ['FinalizationRegistry', reparent(new FinalizationRegistry(() => {}))],
        ['TextEncoder', reparent(new TextEncoder())],
        ['TextDecoder', reparent(new TextDecoder())],
        ['AbortController', reparent(new AbortController())],
        ['AbortSignal', reparent(new AbortController().signal)],
        ['EventTarget', reparent(new EventTarget())],
        ['Event', reparent(new Event('r113'))],
        ['Headers', reparent(new Headers({ 'x-test': '1' }))],
        ['Request', reparent(new Request('https://example.com'))],
        ['Response', reparent(new Response('ok'))],
        ['FormData', reparent(new FormData())],
        ['Blob', reparent(new Blob(['abc']))],
        ['MessagePort', reparent(mc.port1)],
        ['BroadcastChannel', reparent(bc)],
        ['Intl.DateTimeFormat', reparent(new Intl.DateTimeFormat('en'))],
        ['Intl.NumberFormat', reparent(new Intl.NumberFormat('en'))],
        ['Intl.Collator', reparent(new Intl.Collator('en'))],
        ['Intl.PluralRules', reparent(new Intl.PluralRules('en'))],
        ['Intl.RelativeTimeFormat', reparent(new Intl.RelativeTimeFormat('en'))],
        ['Intl.ListFormat', reparent(new Intl.ListFormat('en'))],
        ['Intl.Segmenter', reparent(new Intl.Segmenter('en'))],
        ['Intl.DisplayNames', reparent(new Intl.DisplayNames('en', { type: 'region' }))],
      ];
    };

    for (const [protoLabel, targetProto] of [
      ['Object.prototype', Object.prototype],
      ['null', null],
    ] as const) {
      for (const [name, inst] of makeReparentedBuiltins(targetProto)) {
        const tag = `${name}@${protoLabel}`;

        // 1. Sub-record slot: spread (carrying valid cleanP50 own props)
        const payloadSpread = Object.assign(inst, cleanP50);
        const spreadRes = {
          ...makeCleanResult(),
          spread: payloadSpread,
        } as unknown as SpreadInput;
        expect(
          formatComparableHighVarianceWarning(spreadRes),
          `${tag} in spread slot warning`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
        expect(
          formatComparableMultiRunSpreadSummary(spreadRes),
          `${tag} in spread slot summary`,
        ).toContain('highVarianceWarning=<invalid>');

        // 2. Options slot (carrying valid threshold override own props)
        const payloadOpt = Object.assign(inst, validOptsObj) as unknown as SpreadOptionsInput;
        expect(
          formatComparableHighVarianceWarning(cleanResult, undefined, payloadOpt),
          `${tag} in options warning`,
        ).toContain('override=<invalid>');
        expect(
          formatComparableMultiRunSpreadSummary(cleanResult, undefined, payloadOpt),
          `${tag} in options summary`,
        ).toContain('thresholds=<invalid:fallback-defaults>');
      }
    }

    // 3. Reparented built-in hidden on prototype chain & in formatMultiRunSpreadSummary
    const protoHiddenUrl = Object.assign(
      Object.create(Object.setPrototypeOf(new URL('https://example.com'), null)) as Record<
        string,
        unknown
      >,
      cleanP50,
    );
    expect(
      formatComparableHighVarianceWarning({
        ...makeCleanResult(),
        tailSpread: { p95: protoHiddenUrl, p99: { ...cleanP99 } },
      } as unknown as SpreadInput),
    ).toContain('invalid sample(s): p95(entry=<invalid>, got [object])');

    const reparentedWeakRefPerf = Object.assign(
      Object.setPrototypeOf(new WeakRef({}), Object.prototype) as Record<string, unknown>,
      { p50: 2.0 },
    );
    expect(
      formatMultiRunSpreadSummary([
        { performance: { combatFrameWorkMs: { p50: 2.0 } } },
        { performance: { combatFrameWorkMs: reparentedWeakRefPerf } },
      ] as unknown as MultiRunReportInput),
    ).toContain('highVarianceWarning=<invalid> invalidReports=1');

    // 4. Throwing Object.prototype[Symbol.toStringTag] getter: 0 invocations, 0 false positives on plain objects, 100% rejection on reparented built-ins
    const objProto = Object.prototype as Record<PropertyKey, unknown>;
    const hadOwnTag = Object.prototype.hasOwnProperty.call(objProto, Symbol.toStringTag);
    const prevDescriptor = hadOwnTag
      ? Object.getOwnPropertyDescriptor(objProto, Symbol.toStringTag)
      : undefined;
    let tagGetterCalls = 0;

    // Plain object carrying same-named own props as brand getters MUST NOT false-positive
    const plainWithLookalikeProps = {
      ...cleanP50,
      href: 'https://example.com/',
      size: 1,
      encoding: 'utf-8',
      signal: {},
      aborted: false,
      type: 'click',
      url: 'https://example.com/',
      status: 200,
      name: 'chan',
    };
    const cleanUnderThrowingTag = {
      ...makeCleanResult(),
      spread: plainWithLookalikeProps,
      simActiveSpread: Object.assign(Object.create(null) as Record<string, unknown>, plainWithLookalikeProps),
      tailSpread: {
        p95: Object.assign(
          Object.create({ inheritedFlag: true }) as Record<string, unknown>,
          cleanP95,
        ),
        p99: { ...cleanP99 },
      },
    } as unknown as SpreadInput;

    const reparentedUnderTag: readonly [string, unknown][] = [
      ['URL', Object.assign(Object.setPrototypeOf(new URL('https://example.com'), Object.prototype), cleanP50)],
      ['URLSearchParams', Object.assign(Object.setPrototypeOf(new URLSearchParams('k=v'), Object.prototype), cleanP50)],
      ['WeakRef', Object.assign(Object.setPrototypeOf(new WeakRef({}), Object.prototype), cleanP50)],
      ['FinalizationRegistry', Object.assign(Object.setPrototypeOf(new FinalizationRegistry(() => {}), Object.prototype), cleanP50)],
      ['TextEncoder', Object.assign(Object.setPrototypeOf(new TextEncoder(), Object.prototype), cleanP50)],
      ['AbortController', Object.assign(Object.setPrototypeOf(new AbortController(), Object.prototype), cleanP50)],
      ['Intl.DateTimeFormat', Object.assign(Object.setPrototypeOf(new Intl.DateTimeFormat('en'), Object.prototype), cleanP50)],
    ];

    Object.defineProperty(objProto, Symbol.toStringTag, {
      configurable: true,
      get() {
        tagGetterCalls += 1;
        throw new Error('boom-r113-2-toStringTag');
      },
    });
    try {
      expect(formatComparableHighVarianceWarning(cleanUnderThrowingTag)).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(cleanUnderThrowingTag)).toContain(
        'highVarianceWarning=false tailHighVarianceWarning=false',
      );
      for (const [label, payload] of reparentedUnderTag) {
        const res = { ...makeCleanResult(), spread: payload } as unknown as SpreadInput;
        expect(formatComparableHighVarianceWarning(res), `${label} under throwing tag`).toContain(
          'invalid sample(s): p50(entry=<invalid>, got [object])',
        );
        expect(
          formatComparableMultiRunSpreadSummary(res),
          `${label} summary under throwing tag`,
        ).toContain('highVarianceWarning=<invalid>');
      }
      expect(tagGetterCalls, 'brand probes must never invoke Object.prototype[Symbol.toStringTag]').toBe(0);
    } finally {
      if (hadOwnTag && prevDescriptor !== undefined) {
        Object.defineProperty(objProto, Symbol.toStringTag, prevDescriptor);
      } else {
        delete objProto[Symbol.toStringTag];
      }
    }
  });

  it('[R113-2 R2.1] formatRunSummary handles revoked Proxies in all 5 nested sub-object slots and nested collection/record slots without throwing', () => {
    const cleanRep = makeMinimalRunReport();
    const revokedPayloads: readonly [string, () => unknown][] = [
      ['revoked-object', makeRevokedObjectProxy],
      ['revoked-array', makeRevokedArrayProxy],
      ['revoked-function', makeRevokedFunctionProxy],
    ];

    const fiveNestedSlotCases: readonly [
      string,
      (payload: unknown) => PlaytestRunReport,
      string,
    ][] = [
      [
        'environment.viewport',
        (payload) =>
          ({
            ...cleanRep,
            environment: { ...cleanRep.environment, viewport: payload },
          }) as unknown as PlaytestRunReport,
        'vp=undefinedxundefined@undefinedx',
      ],
      [
        'performance.rafDtMs',
        (payload) =>
          ({
            ...cleanRep,
            performance: { ...cleanRep.performance, rafDtMs: payload },
          }) as unknown as PlaytestRunReport,
        'rafDt(p50/p95/p99)=undefined/undefined/undefinedms',
      ],
      [
        'performance.combatFrameWorkMs',
        (payload) =>
          ({
            ...cleanRep,
            performance: { ...cleanRep.performance, combatFrameWorkMs: payload },
          }) as unknown as PlaytestRunReport,
        'combatWork(p50/p95/p99)=undefined/undefined/undefinedms',
      ],
      [
        'performance.simActiveCombatFrameWorkMs',
        (payload) =>
          ({
            ...cleanRep,
            performance: { ...cleanRep.performance, simActiveCombatFrameWorkMs: payload },
          }) as unknown as PlaytestRunReport,
        'simActive=undefined/undefined/undefinedms',
      ],
      [
        'performance.heapSummary',
        (payload) =>
          ({
            ...cleanRep,
            performance: { ...cleanRep.performance, heapSummary: payload },
          }) as unknown as PlaytestRunReport,
        'heapSlope=n/aMB/1kf',
      ],
    ];

    for (const [slotName, buildReport, expectedFragment] of fiveNestedSlotCases) {
      for (const [payloadLabel, makePayload] of revokedPayloads) {
        let out = '';
        expect(() => {
          out = formatRunSummary('r2-nested', buildReport(makePayload()));
        }, `formatRunSummary ${slotName} (${payloadLabel}) must not throw`).not.toThrow();
        expect(out, `formatRunSummary ${slotName} (${payloadLabel})`).toContain(expectedFragment);
      }
    }

    // Also verify revoked Proxies in other nested record/element slots never throw
    for (const [payloadLabel, makePayload] of revokedPayloads) {
      const otherNestedRep = {
        ...cleanRep,
        environment: makePayload(),
        performance: makePayload(),
        gameplay: {
          ...cleanRep.gameplay,
          peakConcurrentByTide: makePayload(),
          seenAshlingKinds: makePayload(),
          tideTimeline: [makePayload()],
          bossEncounters: [makePayload()],
        },
        screenshots: [makePayload()],
      } as unknown as PlaytestRunReport;
      let out = '';
      expect(() => {
        out = formatRunSummary('r2-other', otherNestedRep);
      }, `formatRunSummary other nested (${payloadLabel}) must not throw`).not.toThrow();
      expect(out).toContain('peaksByTide: <invalid>');
      expect(out).toContain('hpByTide: <invalid>');
      expect(out).toContain('seenKinds=<invalid>');
      expect(out).toContain('boss=<invalid>');
      expect(out).toContain('screenshots (1): <invalid>');
    }
  });

  it('[R113-2 R2.2] top-level live Array/Function/Object Proxies fail closed consistently as <invalid result: proxy> in both Warning and Summary with 0 traps while preserving revoked Proxy and plain contracts', () => {
    const cleanResult = makeCleanResult();
    const expectedWarning =
      '[MultiRunSpread] HIGH VARIANCE WARNING: invalid result (<invalid result: proxy>) — cross-build attribution requires interleaved A/B re-test.';
    const expectedSummary = '[MultiRunSpread] <invalid result: proxy>';

    const makeSpyHandler = (
      traps: string[],
    ): ProxyHandler<object> =>
      new Proxy<ProxyHandler<object>>(
        {},
        {
          get(_target, trapName) {
            traps.push(String(trapName));
            return (...args: unknown[]) => {
              const reflectFn: unknown = Reflect.get(Reflect, trapName);
              if (typeof reflectFn === 'function') {
                return Reflect.apply(
                  reflectFn as (...fnArgs: readonly unknown[]) => unknown,
                  Reflect,
                  args,
                );
              }
              return undefined;
            };
          },
        },
      );

    const liveProxyCases: readonly [string, () => object][] = [
      ['live-array-proxy', () => []],
      ['live-function-proxy', () => () => {}],
      ['live-object-proxy', () => ({ ...cleanResult })],
    ];

    for (const [label, makeTarget] of liveProxyCases) {
      const traps: string[] = [];
      const proxyInput = new Proxy(makeTarget(), makeSpyHandler(traps)) as unknown as SpreadInput;
      expect(
        formatComparableHighVarianceWarning(proxyInput),
        `${label} Warning must fail closed as <invalid result: proxy>`,
      ).toBe(expectedWarning);
      expect(
        formatComparableMultiRunSpreadSummary(proxyInput),
        `${label} Summary must fail closed as <invalid result: proxy>`,
      ).toBe(expectedSummary);
      expect(traps, `${label} must trigger 0 Proxy handler traps`).toEqual([]);
    }

    // Preserve [R110-5 R2] revoked top-level Proxy contract
    for (const [label, makeRevoked, expectedKind] of [
      ['revoked-object', makeRevokedObjectProxy, 'object'],
      ['revoked-array', makeRevokedArrayProxy, 'object'],
      ['revoked-function', makeRevokedFunctionProxy, 'function'],
    ] as const) {
      const revoked = makeRevoked() as unknown as SpreadInput;
      expect(formatComparableHighVarianceWarning(revoked), `${label} Warning`).toBeNull();
      expect(formatComparableMultiRunSpreadSummary(revoked), `${label} Summary`).toBe(
        `[MultiRunSpread] <invalid result: ${expectedKind}>`,
      );
    }

    // Preserve plain array & plain function contracts
    expect(formatComparableHighVarianceWarning([] as unknown as SpreadInput)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary([] as unknown as SpreadInput)).toBe(
      '[MultiRunSpread] <invalid result: array>',
    );
    expect(formatComparableHighVarianceWarning((() => {}) as unknown as SpreadInput)).toBeNull();
    expect(formatComparableMultiRunSpreadSummary((() => {}) as unknown as SpreadInput)).toBe(
      '[MultiRunSpread] <invalid result: function>',
    );
  });

  it('[R113-2 R2.3] isPlainSubRecord rejects Proxy on prototype chain before running native brand probes with 0 traps and 0 internal Symbol leaks', () => {
    const cleanResult = makeCleanResult();
    const validOptsObj = { tailP95WarnThresholdRatio: 0.25, tailP99WarnThresholdRatio: 0.35 };

    const makeSpyProtoProxy = (): {
      readonly proxy: object;
      readonly traps: string[];
      readonly leakedSymbols: symbol[];
    } => {
      const traps: string[] = [];
      const leakedSymbols: symbol[] = [];
      const handler: ProxyHandler<object> = new Proxy<ProxyHandler<object>>(
        {},
        {
          get(_target, trapName) {
            return (...args: unknown[]) => {
              traps.push(String(trapName));
              if (trapName === 'get' && typeof args[1] === 'symbol') {
                leakedSymbols.push(args[1]);
              }
              const reflectFn: unknown = Reflect.get(Reflect, trapName);
              if (typeof reflectFn === 'function') {
                return Reflect.apply(
                  reflectFn as (...fnArgs: readonly unknown[]) => unknown,
                  Reflect,
                  args,
                );
              }
              return undefined;
            };
          },
        },
      );
      return { proxy: new Proxy({}, handler), traps, leakedSymbols };
    };

    // 1. Direct prototype is spyProxy in sub-record slot (`spread`)
    const direct = makeSpyProtoProxy();
    const directPayload = Object.assign(
      Object.create(direct.proxy) as Record<string, unknown>,
      cleanP50,
    );
    direct.traps.length = 0;
    direct.leakedSymbols.length = 0;
    const directRes = { ...cleanResult, spread: directPayload } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(directRes)).toContain(
      'invalid sample(s): p50(entry=<invalid>, got [object])',
    );
    expect(formatComparableMultiRunSpreadSummary(directRes)).toContain(
      'highVarianceWarning=<invalid>',
    );
    expect(direct.traps, 'Object.create(spyProxy) must trigger 0 traps').toEqual([]);
    expect(direct.leakedSymbols, 'Object.create(spyProxy) must leak 0 Symbols').toEqual([]);

    // 2. Depth-2 prototype chain contains spyProxy
    const deep = makeSpyProtoProxy();
    const deepPayload = Object.assign(
      Object.create(Object.create(deep.proxy) as object) as Record<string, unknown>,
      cleanP50,
    );
    deep.traps.length = 0;
    deep.leakedSymbols.length = 0;
    const deepRes = { ...cleanResult, spread: deepPayload } as unknown as SpreadInput;
    expect(formatComparableHighVarianceWarning(deepRes)).toContain(
      'invalid sample(s): p50(entry=<invalid>, got [object])',
    );
    expect(formatComparableMultiRunSpreadSummary(deepRes)).toContain(
      'highVarianceWarning=<invalid>',
    );
    expect(deep.traps, 'Object.create(Object.create(spyProxy)) must trigger 0 traps').toEqual([]);
    expect(deep.leakedSymbols, 'depth-2 spyProxy must leak 0 Symbols').toEqual([]);

    // 3. Top-level result and options with spyProxy on prototype chain
    const topSpy = makeSpyProtoProxy();
    const topPayload = Object.assign(
      Object.create(topSpy.proxy) as Record<string, unknown>,
      cleanResult,
    ) as unknown as SpreadInput;
    topSpy.traps.length = 0;
    topSpy.leakedSymbols.length = 0;
    expect(formatComparableHighVarianceWarning(topPayload)).toContain(
      '<invalid result: non-plain-object>',
    );
    expect(formatComparableMultiRunSpreadSummary(topPayload)).toBe(
      '[MultiRunSpread] <invalid result: non-plain-object>',
    );
    expect(topSpy.traps, 'top-level Object.create(spyProxy) must trigger 0 traps').toEqual([]);
    expect(topSpy.leakedSymbols).toEqual([]);

    const optSpy = makeSpyProtoProxy();
    const optPayload = Object.assign(
      Object.create(optSpy.proxy) as Record<string, unknown>,
      validOptsObj,
    ) as unknown as SpreadOptionsInput;
    optSpy.traps.length = 0;
    optSpy.leakedSymbols.length = 0;
    expect(
      formatComparableHighVarianceWarning(cleanResult as unknown as SpreadInput, undefined, optPayload),
    ).toContain('override=<invalid>');
    expect(
      formatComparableMultiRunSpreadSummary(cleanResult as unknown as SpreadInput, undefined, optPayload),
    ).toContain('thresholds=<invalid:fallback-defaults>');
    expect(optSpy.traps, 'options Object.create(spyProxy) must trigger 0 traps').toEqual([]);
    expect(optSpy.leakedSymbols).toEqual([]);

    // 4. formatMultiRunSpreadSummary with reparented array pointing to spyProxy
    const arrSpy = makeSpyProtoProxy();
    const arrPayload = Object.setPrototypeOf([], arrSpy.proxy) as unknown as MultiRunReportInput;
    arrSpy.traps.length = 0;
    arrSpy.leakedSymbols.length = 0;
    expect(formatMultiRunSpreadSummary(arrPayload)).toBe(
      '[MultiRunSpread] <invalid reports: non-plain-array>',
    );
    expect(arrSpy.traps, 'reparented Array -> spyProxy must trigger 0 traps').toEqual([]);
    expect(arrSpy.leakedSymbols).toEqual([]);
  });
});

describe('[R115-2 / R114-3] CLI readOwnIndexSafe, formatRunSummary/formatPolicyPairSummary hardening, Node v26 native brand probes, and rawSpreadRatio threshold parity', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];
  type SpreadOptionsInput = Parameters<typeof formatComparableHighVarianceWarning>[2];
  type MultiRunReportInput = Parameters<typeof formatMultiRunSpreadSummary>[0];
  type PolicyPairEvalInput = Parameters<typeof formatPolicyPairSummary>[1];

  const cleanP50 = evaluateMultiRunSpread([1.5, 1.55, 1.6], 0.15);
  const cleanP95 = evaluateMultiRunSpread([2.0, 2.1, 2.2], 0.25);
  const cleanP99 = evaluateMultiRunSpread([3.0, 3.1, 3.2], 0.35);

  const makeCleanResult = (): Record<string, unknown> => ({
    comparable: true,
    issues: [],
    thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
    spread: { ...cleanP50 },
    simActiveSpread: { ...cleanP50 },
    tailSpread: { p95: { ...cleanP95 }, p99: { ...cleanP99 } },
    simActiveTailSpread: { p95: { ...cleanP95 }, p99: { ...cleanP99 } },
    p50HighVarianceWarning: false,
    tailHighVarianceWarning: false,
  });

  const makeValidRunReport = (): PlaytestRunReport => {
    const stats10 = { count: 10, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 };
    const dt9 = { count: 9, min: 4.0, avg: 4.0, p50: 4.0, p95: 4.0, p99: 4.0, max: 4.0 };
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: 'victory',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'tactical',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261220,
      requestedSeed: 20261220,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 90,
      maxHp: 100,
      finalTide: 1,
      finalTick: 10,
      renderedFrames: 10,
      warmupFrames: 0,
      measuredFrames: 10,
      combatFrames: 10,
      kills: 4,
      overheatCount: 0,
      redlineFrames: 2,
      redlineFrameRatio: 0.2,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [2, 8, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: 10,
          hpStart: 100,
          hpEnd: 90,
          hpLost: 10,
          killsInTide: 4,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: 10,
          redlineFrames: 2,
          overheatedFrames: 0,
          throttleTierFrames: [2, 8, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 4 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: null,
    };
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261220',
      mode: 'normal',
      policy: 'tactical',
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: 'tactical',
        policyVersion: 'tactical-v2',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        mobileUserAgent: null,
        nodeVersion: 'v26.0.0',
        platform: 'win32',
        viewport: {
          width: 1280,
          height: 720,
          dpr: 1,
          mobile: false,
          backingWidth: 1280,
          backingHeight: 720,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
      performance: {
        wallDurationMs: 40,
        combatWallDurationMs: 40,
        screenshotPauseMs: 0,
        warmupFrames: 0,
        measuredFrames: 10,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs: dt9,
        frameWorkMs: stats10,
        combatRafDtMs: dt9,
        combatFrameWorkMs: stats10,
        simActiveCombatFrameWorkMs: stats10,
        perfByTide: {
          '1': {
            combatFrames: 10,
            simActiveCombatFrames: 10,
            peakConcurrent: 4,
            frameWorkMs: stats10,
            simActiveFrameWorkMs: stats10,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: 10,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: 10, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
      },
      consoleErrors: [],
      screenshots: [],
    };
  };

  it('[R115-2.1] protects array indexing, summary fields, and single-read invariants across validateRunReport, finalizeCliDeterminismVerification, printConsoleErrors, and formatRunSummary', async () => {
    const cleanRep = makeValidRunReport();
    expect(validateRunReport('clean', cleanRep).ok).toBe(true);

    const makeThrowingIndexProxy = (): unknown[] =>
      new Proxy<unknown[]>([{}], {
        get(_target, prop) {
          if (prop === 'length') {
            return 1;
          }
          throw new Error(`boom-get-${String(prop)}`);
        },
      });
    const makeThrowingGopdProxy = (): unknown[] =>
      new Proxy<unknown[]>([{}], {
        getOwnPropertyDescriptor() {
          throw new Error('boom-gopd');
        },
      });
    const makeThrowingGetterArray = (): unknown[] => {
      const arr: unknown[] = [];
      Object.defineProperty(arr, 0, {
        enumerable: true,
        configurable: true,
        get() {
          throw new Error('boom-elem-getter');
        },
      });
      return arr;
    };

    const hostileArrays: readonly [string, () => unknown[]][] = [
      ['throwing-get-proxy', makeThrowingIndexProxy],
      ['throwing-gopd-proxy', makeThrowingGopdProxy],
      ['throwing-elem-getter', makeThrowingGetterArray],
    ];

    for (const [label, makeHostileArr] of hostileArrays) {
      const badConsoleRep = {
        ...cleanRep,
        consoleErrors: makeHostileArr(),
      } as unknown as PlaytestRunReport;

      let vr: ReturnType<typeof validateRunReport> | undefined;
      expect(() => {
        vr = validateRunReport('run1', badConsoleRep);
      }, `validateRunReport ${label} must not throw`).not.toThrow();
      expect(vr?.ok, `validateRunReport ${label} must fail closed`).toBe(false);
      expect(vr?.errors.join(' | '), `validateRunReport ${label} error`).toContain(
        label.includes('proxy') ? 'Invalid consoleErrors: expected array (got proxy)' : 'consoleErrors[0]',
      );

      const verif = buildDeterminismVerificationReport(
        { turret: 'ashrain', seed: 20261220, mode: 'normal' },
        cleanRep,
        makeValidRunReport(),
      );
      let detRes: ReturnType<typeof finalizeCliDeterminismVerification> | undefined;
      expect(() => {
        detRes = finalizeCliDeterminismVerification({
          ...verif,
          run1: badConsoleRep,
        });
      }, `finalizeCliDeterminismVerification ${label} must not throw`).not.toThrow();
      expect(detRes?.report.verified, `finalizeCliDeterminismVerification ${label}`).toBe(false);
      expect(detRes?.run1Validation.ok, `run1Validation ${label}`).toBe(false);
    }

    const cliMod = await import('../../tools/playtest/cli.ts');
    expect(typeof (cliMod as Record<string, unknown>)['printConsoleErrors']).toBe('function');
    const printConsoleErrorsFn = (cliMod as unknown as {
      readonly printConsoleErrors: (label: string, report: PlaytestRunReport) => void;
    }).printConsoleErrors;

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const [label, makeHostileArr] of hostileArrays) {
        const badConsoleRep = {
          ...cleanRep,
          consoleErrors: makeHostileArr(),
        } as unknown as PlaytestRunReport;
        expect(() => {
          printConsoleErrorsFn('run1', badConsoleRep);
        }, `printConsoleErrors ${label} must not throw`).not.toThrow();
      }
    } finally {
      errSpy.mockRestore();
    }

    // Throwing getters across formatRunSummary fields & nested arrays must never crash
    const throwingGameplay: Record<string, unknown> = {
      ...cleanRep.gameplay,
    };
    for (const key of [
      'peakConcurrentByTide',
      'seenAshlingKinds',
      'tideTimeline',
      'bossEncounters',
      'throttleTierFrames',
      'outcome',
      'turretId',
      'simTurretId',
      'startTide',
      'combatFrames',
      'unrecognizedAshlingKinds',
      'unrecognizedOfferedCardIds',
      'preAppliedUpgrades',
    ]) {
      Object.defineProperty(throwingGameplay, key, {
        enumerable: true,
        configurable: true,
        get() {
          throw new Error(`boom-gameplay-${key}`);
        },
      });
    }
    const throwingReport: Record<string, unknown> = {
      ...cleanRep,
      gameplay: throwingGameplay,
      performance: Object.defineProperties(
        { ...cleanRep.performance },
        {
          wallDurationMs: { enumerable: true, get() { throw new Error('boom-wall'); } },
          screenshotPauseMs: { enumerable: true, get() { throw new Error('boom-pause'); } },
          warmupFrames: { enumerable: true, get() { throw new Error('boom-warmup'); } },
          combatEffectiveFps: { enumerable: true, get() { throw new Error('boom-fps'); } },
        },
      ),
      environment: Object.defineProperties(
        { ...cleanRep.environment },
        {
          gameTreeHash: { enumerable: true, get() { throw new Error('boom-hash'); } },
          policyVersion: { enumerable: true, get() { throw new Error('boom-policy'); } },
        },
      ),
      difficultyGate: Object.defineProperties(
        { ...cleanRep.difficultyGate },
        {
          hpLostThroughTide10: { enumerable: true, get() { throw new Error('boom-hp10'); } },
        },
      ),
    };
    Object.defineProperty(throwingReport, 'screenshots', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom-screenshots');
      },
    });
    Object.defineProperty(throwingReport, 'mode', {
      enumerable: true,
      configurable: true,
      get() {
        throw new Error('boom-mode');
      },
    });

    let throwingSummary = '';
    expect(() => {
      throwingSummary = formatRunSummary(
        'throwing',
        throwingReport as unknown as PlaytestRunReport,
      );
    }, 'formatRunSummary with throwing getters must not throw').not.toThrow();
    expect(throwingSummary).toContain('peaksByTide: <invalid>');
    expect(throwingSummary).toContain('seenKinds=<invalid>');
    expect(throwingSummary).toContain('hpByTide: <invalid>');
    expect(throwingSummary).toContain('boss=<invalid>');
    expect(throwingSummary).toContain('screenshots (<invalid>): <invalid>');

    // Hostile throwing arrays in tideTimeline / bossEncounters / screenshots / throttleTierFrames / difficultyGate.alarms
    for (const [label, makeHostileArr] of hostileArrays) {
      const hostileNestedRep = {
        ...cleanRep,
        screenshots: makeHostileArr(),
        difficultyGate: {
          evaluated: true,
          passed: false,
          hpLostThroughTide10: 10,
          alarms: makeHostileArr(),
        },
        gameplay: {
          ...cleanRep.gameplay,
          tideTimeline: makeHostileArr(),
          bossEncounters: makeHostileArr(),
          throttleTierFrames: makeHostileArr(),
        },
      } as unknown as PlaytestRunReport;
      let out = '';
      expect(() => {
        out = formatRunSummary(`hostile-${label}`, hostileNestedRep);
      }, `formatRunSummary hostile arrays (${label}) must not throw`).not.toThrow();
      expect(out).toContain('hpByTide: <invalid>');
      expect(out).toContain('boss=<invalid>');
      expect(out).toContain(
        label.includes('proxy')
          ? 'screenshots (<invalid>): <invalid>'
          : 'screenshots (1): <invalid>',
      );
    }

    // Single-read invariant across formatRunSummary fields (0 double-reads!)
    const readCounts: Record<string, number> = {};
    const trackGetter = (
      target: Record<string, unknown>,
      key: string,
      value: unknown,
    ): void => {
      readCounts[key] = 0;
      Object.defineProperty(target, key, {
        enumerable: true,
        configurable: true,
        get() {
          readCounts[key] = (readCounts[key] ?? 0) + 1;
          return value;
        },
      });
    };
    const trackedThrottleArr: unknown[] = [2, 8, 0, 0];
    let throttle0Reads = 0;
    Object.defineProperty(trackedThrottleArr, 0, {
      enumerable: true,
      configurable: true,
      get() {
        throttle0Reads += 1;
        return 2;
      },
    });
    const singleReadGameplay: Record<string, unknown> = { ...cleanRep.gameplay };
    trackGetter(singleReadGameplay, 'peakConcurrentByTide', { '1': 4 });
    trackGetter(singleReadGameplay, 'seenAshlingKinds', { crawler: 4 });
    trackGetter(singleReadGameplay, 'tideTimeline', cleanRep.gameplay.tideTimeline);
    trackGetter(singleReadGameplay, 'bossEncounters', [{ tide: 5, defeated: true }]);
    trackGetter(singleReadGameplay, 'throttleTierFrames', trackedThrottleArr);
    trackGetter(singleReadGameplay, 'startTide', 3);
    trackGetter(singleReadGameplay, 'combatFrames', 10);
    const singleReadPerf: Record<string, unknown> = { ...cleanRep.performance };
    trackGetter(singleReadPerf, 'screenshotPauseMs', 12);
    trackGetter(singleReadPerf, 'warmupFrames', 5);
    trackGetter(singleReadPerf, 'wallDurationMs', 250);
    const singleReadReport: Record<string, unknown> = {
      ...cleanRep,
      gameplay: singleReadGameplay,
      performance: singleReadPerf,
    };
    trackGetter(singleReadReport, 'screenshots', [
      { key: 'end', path: 'end.png', bytes: 4096 },
    ]);

    const trackedSummary = formatRunSummary(
      'single-read',
      singleReadReport as unknown as PlaytestRunReport,
    );
    expect(trackedSummary).toContain('peaksByTide: T1:4');
    expect(trackedSummary).toContain('seenKinds=crawler:4');
    expect(trackedSummary).toContain('t0=20.0%');
    expect(trackedSummary).toContain('boss=T5:defeated');
    expect(trackedSummary).toContain('screenshots (1): end=end.png(4096B)');
    for (const [field, count] of Object.entries(readCounts)) {
      expect(count, `formatRunSummary must read ${field} exactly once`).toBe(1);
    }
    expect(throttle0Reads, 'formatRunSummary must read throttleTierFrames[0] exactly once').toBe(1);
  });

  it('[R115-2.2] formatPolicyPairSummary eliminates bare reads, throwing Proxy/getter crashes, and prototype-chain forged PASS', () => {
    const cleanRep = makeValidRunReport();

    // 1. Prototype-chain forged PASS (0 own properties) MUST NOT print passed=true / 50.0% / alarms=0
    const forgedPairEval = Object.create({
      passed: true,
      tacticalTier0Ratio: 0.5,
      alarms: [],
    }) as PolicyPairEvalInput;
    const forgedReport = {
      ...cleanRep,
      gameplay: Object.create({
        turretId: 'ashrain',
        redlineFrames: 5,
        combatFrames: 10,
        redlineFrameRatio: 0.5,
      }),
    } as unknown as PlaytestRunReport;

    const forgedSummary = formatPolicyPairSummary(forgedReport, forgedPairEval);
    expect(forgedSummary).not.toContain('passed=true');
    expect(forgedSummary).not.toContain('tacticalTier0Ratio=50.0%');
    expect(forgedSummary).not.toContain('alarms=0');
    expect(forgedSummary).not.toContain('turret=ashrain');
    expect(forgedSummary).not.toContain('redline=50.0%');
    expect(forgedSummary).toBe(
      '[PolicyPairGate] turret=n/a passed=undefined tacticalTier0Ratio=n/a redline=n/a alarms=n/a',
    );

    // 2. Throwing gameplay getter, throwing pairEval getters, and throwing live Proxy inputs never throw (0 traps on Proxy)
    const throwingGameplayRep: Record<string, unknown> = {};
    Object.defineProperty(throwingGameplayRep, 'gameplay', {
      enumerable: true,
      get() {
        throw new Error('boom-gameplay');
      },
    });
    const throwingPairEval: Record<string, unknown> = {};
    for (const key of ['passed', 'tacticalTier0Ratio', 'alarms']) {
      Object.defineProperty(throwingPairEval, key, {
        enumerable: true,
        get() {
          throw new Error(`boom-${key}`);
        },
      });
    }
    let outThrowing = '';
    expect(() => {
      outThrowing = formatPolicyPairSummary(
        throwingGameplayRep as unknown as PlaytestRunReport,
        throwingPairEval as unknown as PolicyPairEvalInput,
      );
    }).not.toThrow();
    expect(outThrowing).not.toContain('passed=true');
    expect(outThrowing).toContain('turret=n/a');
    expect(outThrowing).toContain('tacticalTier0Ratio=n/a');
    expect(outThrowing).toContain('alarms=n/a');

    const proxyTraps: string[] = [];
    const makeThrowingSpyProxy = (target: object): unknown =>
      new Proxy(
        target,
        new Proxy<ProxyHandler<object>>(
          {},
          {
            get(_t, trapName) {
              return () => {
                proxyTraps.push(String(trapName));
                throw new Error(`boom-trap-${String(trapName)}`);
              };
            },
          },
        ),
      );
    let outProxy = '';
    expect(() => {
      outProxy = formatPolicyPairSummary(
        makeThrowingSpyProxy(cleanRep) as unknown as PlaytestRunReport,
        makeThrowingSpyProxy({
          passed: true,
          tacticalTier0Ratio: 0.5,
          alarms: [],
        }) as unknown as PolicyPairEvalInput,
      );
    }).not.toThrow();
    expect(proxyTraps, 'formatPolicyPairSummary must trigger 0 traps on live Proxy inputs').toEqual(
      [],
    );
    expect(outProxy).toBe(
      '[PolicyPairGate] turret=n/a passed=undefined tacticalTier0Ratio=n/a redline=n/a alarms=n/a',
    );

    // 3. Throwing element getter inside alarms array fails closed without throwing
    const throwingAlarmsArr: unknown[] = [];
    Object.defineProperty(throwingAlarmsArr, 0, {
      enumerable: true,
      get() {
        throw new Error('boom-alarm-0');
      },
    });
    let outBadAlarm = '';
    expect(() => {
      outBadAlarm = formatPolicyPairSummary(cleanRep, {
        passed: false,
        tacticalTier0Ratio: 0.2,
        alarms: throwingAlarmsArr,
      } as unknown as PolicyPairEvalInput);
    }).not.toThrow();
    expect(outBadAlarm).toContain('alarms=<invalid>');

    // 4. Single-read check on tacticalReport.gameplay & clean control
    let gameplayReads = 0;
    const singleReadRep: Record<string, unknown> = {};
    Object.defineProperty(singleReadRep, 'gameplay', {
      enumerable: true,
      get() {
        gameplayReads += 1;
        return cleanRep.gameplay;
      },
    });
    const cleanPairLine = formatPolicyPairSummary(
      singleReadRep as unknown as PlaytestRunReport,
      { passed: true, tacticalTier0Ratio: 0.5, alarms: [] },
    );
    expect(gameplayReads, 'formatPolicyPairSummary must read gameplay once').toBe(1);
    expect(cleanPairLine).toBe(
      '[PolicyPairGate] turret=ashrain passed=true tacticalTier0Ratio=50.0% redline=20.0% alarms=0',
    );
  });

  it('[R115-2.3] loadNativeBrandProbes blocks all 11+ Node v26 reparented built-in/WebIDL classes with 0 Proxy traps, 0 Symbol leaks, 0 IteratorHelper exhaustion, and 0 handle leaks', () => {
    const cleanResult = makeCleanResult() as unknown as SpreadInput;
    const validOptsObj = { tailP95WarnThresholdRatio: 0.25, tailP99WarnThresholdRatio: 0.35 };
    const getHandleCount = (): number => {
      const fn: unknown = Reflect.get(process, '_getActiveHandles');
      if (typeof fn !== 'function') {
        return 0;
      }
      const handles: unknown = Reflect.apply(fn as () => unknown, process, []);
      return Array.isArray(handles) ? handles.length : 0;
    };

    const handlesBefore = getHandleCount();

    const makeReparentedNode26Builtins = (
      targetProto: object | null,
    ): readonly [string, object, (() => void)?][] => {
      const reparent = <T extends object>(inst: T): T =>
        Object.setPrototypeOf(inst, targetProto) as T;

      const mc = new MessageChannel();
      mc.port1.close();
      mc.port2.close();

      const rs1 = new ReadableStream();
      const reader = rs1.getReader();

      const rs1Released = new ReadableStream();
      const releasedReader = rs1Released.getReader();
      releasedReader.releaseLock();

      const rs2 = new ReadableStream({ type: 'bytes' });
      const byobReader = rs2.getReader({ mode: 'byob' });

      const ws = new WritableStream();
      const writer = ws.getWriter();

      const wsReleased = new WritableStream();
      const releasedWriter = wsReleased.getWriter();
      releasedWriter.releaseLock();

      const pm = performance.mark('r115-2-mark');
      const pmeas = performance.measure('r115-2-measure', 'r115-2-mark');
      performance.clearMarks('r115-2-mark');
      performance.clearMeasures('r115-2-measure');

      const entries: [string, object, (() => void)?][] = [
        ['MessagePort(port1)', reparent(mc.port1)],
        ['MessagePort(port2)', reparent(mc.port2)],
        ['ByteLengthQueuingStrategy', reparent(new ByteLengthQueuingStrategy({ highWaterMark: 16 }))],
        ['CountQueuingStrategy', reparent(new CountQueuingStrategy({ highWaterMark: 4 }))],
        [
          'ReadableStreamDefaultReader(locked)',
          reparent(reader),
          () => {
            Object.setPrototypeOf(reader, ReadableStreamDefaultReader.prototype);
            reader.releaseLock();
          },
        ],
        ['ReadableStreamDefaultReader(released)', reparent(releasedReader)],
        [
          'ReadableStreamBYOBReader',
          reparent(byobReader),
          () => {
            Object.setPrototypeOf(byobReader, ReadableStreamBYOBReader.prototype);
            byobReader.releaseLock();
          },
        ],
        [
          'WritableStreamDefaultWriter(locked)',
          reparent(writer),
          () => {
            Object.setPrototypeOf(writer, WritableStreamDefaultWriter.prototype);
            writer.releaseLock();
          },
        ],
        ['WritableStreamDefaultWriter(released)', reparent(releasedWriter)],
        ['PerformanceMark', reparent(pm)],
        ['PerformanceMeasure', reparent(pmeas)],
      ];

      if (typeof Object.getOwnPropertyDescriptor(MessageChannel.prototype, 'port1')?.get === 'function') {
        entries.push(['MessageChannel', reparent(mc)]);
      }

      const urlPatternCtor: unknown = Reflect.get(globalThis, 'URLPattern');
      if (typeof urlPatternCtor === 'function') {
        entries.push([
          'URLPattern',
          reparent(
            Reflect.construct(urlPatternCtor as new (init: object) => object, [{ pathname: '/a' }]),
          ),
        ]);
      }

      const wasmNs: unknown = Reflect.get(globalThis, 'WebAssembly');
      if (typeof wasmNs === 'object' && wasmNs !== null) {
        const memCtor: unknown = Reflect.get(wasmNs, 'Memory');
        if (typeof memCtor === 'function') {
          entries.push([
            'WebAssembly.Memory',
            reparent(Reflect.construct(memCtor as new (d: object) => object, [{ initial: 1 }])),
          ]);
        }
        const tableCtor: unknown = Reflect.get(wasmNs, 'Table');
        if (typeof tableCtor === 'function') {
          entries.push([
            'WebAssembly.Table',
            reparent(
              Reflect.construct(tableCtor as new (d: object) => object, [
                { initial: 1, element: 'anyfunc' },
              ]),
            ),
          ]);
        }
        const globalCtor: unknown = Reflect.get(wasmNs, 'Global');
        if (typeof globalCtor === 'function') {
          entries.push([
            'WebAssembly.Global',
            reparent(
              Reflect.construct(globalCtor as new (d: object, v: number) => object, [
                { value: 'i32', mutable: false },
                42,
              ]),
            ),
          ]);
        }
        const modCtor: unknown = Reflect.get(wasmNs, 'Module');
        const instCtor: unknown = Reflect.get(wasmNs, 'Instance');
        if (typeof modCtor === 'function') {
          const minimalWasm = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
          const modObj = Reflect.construct(modCtor as new (b: Uint8Array) => object, [minimalWasm]);
          if (typeof instCtor === 'function') {
            const instObj = Reflect.construct(instCtor as new (m: object) => object, [modObj]);
            entries.push(['WebAssembly.Instance', reparent(instObj)]);
          }
          entries.push(['WebAssembly.Module', reparent(modObj)]);
        }
      }

      const temporalObj: unknown = Reflect.get(globalThis, 'Temporal');
      if (typeof temporalObj === 'object' && temporalObj !== null) {
        const temporalSpecs: readonly [string, unknown][] = [
          ['PlainDate', '2026-12-20'],
          ['Instant', '2026-12-20T00:00:00Z'],
          ['Duration', { seconds: 5 }],
          ['PlainTime', '12:34:56'],
          ['PlainDateTime', '2026-12-20T12:34:56'],
          ['ZonedDateTime', '2026-12-20T12:34:56[UTC]'],
          ['PlainYearMonth', '2026-12'],
          ['PlainMonthDay', '12-20'],
        ];
        for (const [tName, tArg] of temporalSpecs) {
          const ctor: unknown = Reflect.get(temporalObj, tName);
          if (typeof ctor === 'function') {
            const fromFn: unknown = Reflect.get(ctor, 'from');
            if (typeof fromFn === 'function') {
              const inst = Reflect.apply(
                fromFn as (arg: unknown) => object,
                ctor,
                [tArg],
              );
              entries.push([`Temporal.${tName}`, reparent(inst)]);
            }
          }
        }
      }

      return entries;
    };

    for (const [protoLabel, targetProto] of [
      ['Object.prototype', Object.prototype],
      ['null', null],
    ] as const) {
      for (const [name, inst, cleanup] of makeReparentedNode26Builtins(targetProto)) {
        const tag = `${name}@${protoLabel}`;
        try {
          const payloadSpread = Object.assign(inst, cleanP50);
          const spreadRes = {
            ...makeCleanResult(),
            spread: payloadSpread,
          } as unknown as SpreadInput;
          expect(
            formatComparableHighVarianceWarning(spreadRes),
            `${tag} in spread warning`,
          ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
          expect(
            formatComparableMultiRunSpreadSummary(spreadRes),
            `${tag} in spread summary`,
          ).toContain('highVarianceWarning=<invalid>');

          const payloadOpt = Object.assign(inst, validOptsObj) as unknown as SpreadOptionsInput;
          expect(
            formatComparableHighVarianceWarning(cleanResult, undefined, payloadOpt),
            `${tag} in options warning`,
          ).toContain('override=<invalid>');
          expect(
            formatComparableMultiRunSpreadSummary(cleanResult, undefined, payloadOpt),
            `${tag} in options summary`,
          ).toContain('thresholds=<invalid:fallback-defaults>');

          const protoWrapped = Object.assign(
            Object.create(inst) as Record<string, unknown>,
            cleanP50,
          );
          expect(
            formatComparableHighVarianceWarning({
              ...makeCleanResult(),
              spread: protoWrapped,
            } as unknown as SpreadInput),
            `Object.create(${tag}) warning`,
          ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
        } finally {
          cleanup?.();
        }
      }
    }

    // IteratorHelper: reparented to Object.prototype, null, and Object.create(reparented)
    // MUST be rejected with ZERO mapper calls and ZERO iterator exhaustion!
    const iterProto: unknown = Reflect.get(globalThis, 'Iterator');
    if (typeof iterProto === 'function') {
      for (const [protoLabel, targetProto] of [
        ['Object.prototype', Object.prototype],
        ['null', null],
      ] as const) {
        let mapperCalls = 0;
        const arrIter = [10, 20].values() as unknown as {
          map: (fn: (x: number) => number) => Iterator<number>;
        };
        const helper = arrIter.map((x: number) => {
          mapperCalls += 1;
          return x * 2;
        });
        const origHelperProto = Object.getPrototypeOf(helper) as object;
        Object.setPrototypeOf(helper, targetProto);
        Object.assign(helper, cleanP50);

        const helperRes = {
          ...makeCleanResult(),
          spread: helper,
        } as unknown as SpreadInput;
        expect(
          formatComparableHighVarianceWarning(helperRes),
          `IteratorHelper@${protoLabel} warning`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
        expect(
          formatComparableMultiRunSpreadSummary(helperRes),
          `IteratorHelper@${protoLabel} summary`,
        ).toContain('highVarianceWarning=<invalid>');

        const wrappedHelper = Object.assign(
          Object.create(helper) as Record<string, unknown>,
          cleanP50,
        );
        expect(
          formatComparableHighVarianceWarning({
            ...makeCleanResult(),
            spread: wrappedHelper,
          } as unknown as SpreadInput),
          `Object.create(IteratorHelper@${protoLabel}) warning`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');

        expect(
          mapperCalls,
          `IteratorHelper@${protoLabel} brand probe must NOT invoke mapper`,
        ).toBe(0);
        Object.setPrototypeOf(helper, origHelperProto);
        expect(
          helper.next(),
          `IteratorHelper@${protoLabel} must NOT be exhausted by brand probe`,
        ).toEqual({ value: 20, done: false });
        expect(mapperCalls).toBe(1);
      }
    }

    // Array Iterator & String Iterator (reparented to Object.prototype, null, and Object.create):
    // MUST be rejected with ZERO exhaustion!
    for (const [protoLabel, targetProto] of [
      ['Object.prototype', Object.prototype],
      ['null', null],
    ] as const) {
      const iterCases: readonly [string, Iterator<unknown>, unknown][] = [
        ['ArrayIterator', [101, 202].values(), 101],
        ['StringIterator', 'ab'[Symbol.iterator](), 'a'],
      ];
      for (const [iterName, iterInst, firstExpected] of iterCases) {
        const origProto = Object.getPrototypeOf(iterInst) as object;
        Object.setPrototypeOf(iterInst, targetProto);
        Object.assign(iterInst, cleanP50);
        expect(
          formatComparableHighVarianceWarning({
            ...makeCleanResult(),
            spread: iterInst,
          } as unknown as SpreadInput),
          `${iterName}@${protoLabel} warning`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
        expect(
          formatComparableMultiRunSpreadSummary({
            ...makeCleanResult(),
            spread: iterInst,
          } as unknown as SpreadInput),
          `${iterName}@${protoLabel} summary`,
        ).toContain('highVarianceWarning=<invalid>');
        expect(
          formatComparableHighVarianceWarning({
            ...makeCleanResult(),
            spread: Object.assign(Object.create(iterInst) as Record<string, unknown>, cleanP50),
          } as unknown as SpreadInput),
          `Object.create(${iterName}@${protoLabel}) warning`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
        Object.setPrototypeOf(iterInst, origProto);
        expect(
          iterInst.next(),
          `${iterName}@${protoLabel} must NOT be exhausted by brand probe`,
        ).toEqual({ value: firstExpected, done: false });
      }
    }

    // Guardrail: 0 Proxy traps & 0 Symbol leaks on Object.create(spyProxy) and lookalike { port1: spyProxy, port2: spyProxy }
    const makeSpyProxy = (): {
      readonly proxy: object;
      readonly traps: string[];
      readonly leakedSymbols: symbol[];
    } => {
      const traps: string[] = [];
      const leakedSymbols: symbol[] = [];
      const handler: ProxyHandler<object> = new Proxy<ProxyHandler<object>>(
        {},
        {
          get(_t, trapName) {
            return (...args: unknown[]) => {
              traps.push(String(trapName));
              if (trapName === 'get' && typeof args[1] === 'symbol') {
                leakedSymbols.push(args[1]);
              }
              const reflectFn: unknown = Reflect.get(Reflect, trapName);
              if (typeof reflectFn === 'function') {
                return Reflect.apply(
                  reflectFn as (...fnArgs: readonly unknown[]) => unknown,
                  Reflect,
                  args,
                );
              }
              return undefined;
            };
          },
        },
      );
      return { proxy: new Proxy({}, handler), traps, leakedSymbols };
    };

    const protoSpy = makeSpyProxy();
    const protoSpyPayload = Object.assign(
      Object.create(protoSpy.proxy) as Record<string, unknown>,
      cleanP50,
    );
    protoSpy.traps.length = 0;
    protoSpy.leakedSymbols.length = 0;
    expect(
      formatComparableHighVarianceWarning({
        ...makeCleanResult(),
        spread: protoSpyPayload,
      } as unknown as SpreadInput),
    ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
    expect(protoSpy.traps).toEqual([]);
    expect(protoSpy.leakedSymbols).toEqual([]);

    const portSpy = makeSpyProxy();
    const plainWithProxyPorts = {
      ...cleanP50,
      port1: portSpy.proxy,
      port2: portSpy.proxy,
    };
    portSpy.traps.length = 0;
    portSpy.leakedSymbols.length = 0;
    expect(
      formatComparableHighVarianceWarning({
        ...makeCleanResult(),
        spread: plainWithProxyPorts,
      } as unknown as SpreadInput),
    ).toBeNull();
    expect(portSpy.traps, 'MessageChannel probe must trigger 0 traps on plain { port1: spyProxy }').toEqual([]);
    expect(portSpy.leakedSymbols).toEqual([]);

    // Guardrail: 0 false positives on plain {} / Object.create(null) carrying lookalike properties
    const lookalikePlain = {
      ...cleanP50,
      port1: {},
      port2: {},
      highWaterMark: 16,
      closed: Promise.resolve(),
      desiredSize: 1,
      entryType: 'mark',
      name: 'm',
      startTime: 0,
      detail: null,
      protocol: 'https',
      year: 2026,
      epochNanoseconds: 0n,
      years: 1,
    };
    const lookalikeNullProto = Object.assign(
      Object.create(null) as Record<string, unknown>,
      lookalikePlain,
    );
    expect(
      formatComparableHighVarianceWarning({
        ...makeCleanResult(),
        spread: lookalikePlain,
        simActiveSpread: lookalikeNullProto,
      } as unknown as SpreadInput),
    ).toBeNull();
    expect(
      formatComparableMultiRunSpreadSummary({
        ...makeCleanResult(),
        spread: lookalikePlain,
        simActiveSpread: lookalikeNullProto,
      } as unknown as SpreadInput),
    ).toContain('highVarianceWarning=false tailHighVarianceWarning=false');

    // Guardrail: 0 active handle leaks
    const handlesAfter = getHandleCount();
    expect(handlesAfter - handlesBefore, 'native brand probes must leak 0 active handles').toBe(0);
  });

  it('[R114-3] evaluateFloat64MultiRunSpread uses unrounded rawSpreadRatio for highVarianceWarning while preserving 4-decimal display rounding', () => {
    const makePerf = (p50: number): Pick<PlaytestRunReport, 'performance'> =>
      ({
        performance: {
          combatFrameWorkMs: { p50 },
        },
      }) as unknown as Pick<PlaytestRunReport, 'performance'>;

    // 1. (11.622 - 10) / 10.811 = 0.15003237... > 0.15 (rounds to 0.1500 / 15.0%)
    const justAbove15 = formatMultiRunSpreadSummary(
      [makePerf(10), makePerf(11.622)] as unknown as MultiRunReportInput,
      0.15,
    );
    expect(justAbove15).toContain('spreadRatio=15.0%');
    expect(justAbove15).toContain('highVarianceWarning=true');

    // Control: (11.621 - 10) / 10.8105 = 0.1499468... <= 0.15
    const justBelow15 = formatMultiRunSpreadSummary(
      [makePerf(10), makePerf(11.621)] as unknown as MultiRunReportInput,
      0.15,
    );
    expect(justBelow15).toContain('highVarianceWarning=false');

    // 2. (10.0004 - 10) / 10.0002 = 3.99992e-5 > 1e-5 (rounds to 0.0000 / 0.0%)
    const tinyThresholdExceeded = formatMultiRunSpreadSummary(
      [makePerf(10), makePerf(10.0004)] as unknown as MultiRunReportInput,
      1e-5,
    );
    expect(tinyThresholdExceeded).toContain('spreadRatio=0.0%');
    expect(tinyThresholdExceeded).toContain('highVarianceWarning=true');

    // Control: identical samples with tiny threshold remain false
    const tinyThresholdExact = formatMultiRunSpreadSummary(
      [makePerf(10), makePerf(10)] as unknown as MultiRunReportInput,
      1e-5,
    );
    expect(tinyThresholdExact).toContain('highVarianceWarning=false');
  });
});

describe('[R115-2 R2] Zero-side-effect DefaultSerializer V8 header probe, single-read invariants, O(1) sparse/Proxy array hardening, and MessageChannel DTO parity', () => {
  type SpreadInput = Parameters<typeof formatComparableHighVarianceWarning>[0];
  type PolicyPairEvalInput = Parameters<typeof formatPolicyPairSummary>[1];

  const cleanP50 = evaluateMultiRunSpread([1.5, 1.55, 1.6], 0.15);
  const cleanP95 = evaluateMultiRunSpread([2.0, 2.1, 2.2], 0.25);
  const cleanP99 = evaluateMultiRunSpread([3.0, 3.1, 3.2], 0.35);

  const makeCleanResult = (): Record<string, unknown> => ({
    comparable: true,
    issues: [],
    thresholds: { p50: 0.15, p95: 0.25, p99: 0.35 },
    spread: { ...cleanP50 },
    simActiveSpread: { ...cleanP50 },
    tailSpread: { p95: { ...cleanP95 }, p99: { ...cleanP99 } },
    simActiveTailSpread: { p95: { ...cleanP95 }, p99: { ...cleanP99 } },
    p50HighVarianceWarning: false,
    tailHighVarianceWarning: false,
  });

  const makeValidRunReport = (): PlaytestRunReport => {
    const stats10 = { count: 10, min: 1.0, avg: 1.5, p50: 1.5, p95: 2.0, p99: 2.5, max: 3.0 };
    const dt9 = { count: 9, min: 4.0, avg: 4.0, p50: 4.0, p95: 4.0, p99: 4.0, max: 4.0 };
    const gameplay: PlaytestRunReport['gameplay'] = {
      outcome: 'victory',
      turretId: 'ashrain',
      simTurretId: 'ashrain',
      policy: 'tactical',
      selectedTurretConfirmed: 'ashrain',
      unlockedCardCount: 16,
      metaLoadStatus: 'ok',
      seed: 20261220,
      requestedSeed: 20261220,
      startTide: null,
      requestedStartTide: null,
      stressTargetCount: null,
      finalHp: 90,
      maxHp: 100,
      finalTide: 1,
      finalTick: 10,
      renderedFrames: 10,
      warmupFrames: 0,
      measuredFrames: 10,
      combatFrames: 10,
      kills: 4,
      overheatCount: 0,
      redlineFrames: 2,
      redlineFrameRatio: 0.2,
      overheatedFrames: 0,
      overheatedFrameRatio: 0,
      throttleTierFrames: [2, 8, 0, 0],
      throttleDownCount: 0,
      throttleUpCount: 0,
      observedThrottleChanges: 0,
      upgradesPickedCount: 0,
      upgradesPicked: [],
      appliedUpgrades: [],
      preAppliedUpgrades: [],
      bossEncountered: false,
      bossDisplayName: null,
      bossEncounters: [],
      tideTimeline: [
        {
          tide: 1,
          startTick: 0,
          endTick: 10,
          hpStart: 100,
          hpEnd: 90,
          hpLost: 10,
          killsInTide: 4,
          overheatsInTide: 0,
          peakConcurrent: 4,
          combatFrames: 10,
          redlineFrames: 2,
          overheatedFrames: 0,
          throttleTierFrames: [2, 8, 0, 0],
        },
      ],
      peakConcurrentByTide: { '1': 4 },
      damageOverlapsPeak: 0,
      consoleErrorCount: 0,
      seenAshlingKinds: { crawler: 4 },
      offeredCardIds: {},
      unrecognizedAshlingKinds: [],
      unrecognizedOfferedCardIds: [],
      lastRunAshEarned: 0,
      deathContext: null,
    };
    return {
      schemaVersion: 1,
      timestampIso: '2026-12-20T00:00:00.000Z',
      url: 'http://127.0.0.1:4173/?seed=20261220',
      mode: 'normal',
      policy: 'tactical',
      noHitstop: false,
      ticksPerFrame: 1,
      environment: {
        gitCommit: '01234567',
        gitDirty: false,
        gameTreeHash: 'abcdef123456',
        gameDirty: false,
        qaHarnessTreeHash: '123456abcdef',
        qaHarnessDirty: false,
        phaserMode: 'slim',
        unlockAllCards: false,
        startTide: null,
        screenshotsEnabled: false,
        pace: 'fast',
        policy: 'tactical',
        policyVersion: 'tactical-v2',
        chromeFlags: ['--headless=new'],
        chromeVersion: 'HeadlessChrome/158.0.0.0',
        rendererType: 'webgl2',
        webglVendor: 'Google Inc.',
        webglRenderer: 'ANGLE',
        crossOriginIsolated: true,
        timerResolutionMs: 0.005,
        reducedMotion: false,
        mobileUserAgent: null,
        nodeVersion: 'v26.0.0',
        platform: 'win32',
        viewport: {
          width: 1280,
          height: 720,
          dpr: 1,
          mobile: false,
          backingWidth: 1280,
          backingHeight: 720,
          textResolution: 1,
        },
      },
      gameplay,
      difficultyGate: evaluateDifficultyGate(gameplay, 'normal'),
      performance: {
        wallDurationMs: 40,
        combatWallDurationMs: 40,
        screenshotPauseMs: 0,
        warmupFrames: 0,
        measuredFrames: 10,
        hitstopFrozenFrames: 0,
        hitstopFrozenFrameRatio: 0,
        effectiveFps: 250,
        combatEffectiveFps: 250,
        rafDtMs: dt9,
        frameWorkMs: stats10,
        combatRafDtMs: dt9,
        combatFrameWorkMs: stats10,
        simActiveCombatFrameWorkMs: stats10,
        perfByTide: {
          '1': {
            combatFrames: 10,
            simActiveCombatFrames: 10,
            peakConcurrent: 4,
            frameWorkMs: stats10,
            simActiveFrameWorkMs: stats10,
          },
        },
        longTaskCount: 0,
        maxLongTaskMs: 0,
        bootLongTaskCount: 0,
        bootMaxLongTaskMs: 0,
        combatLongTaskCount: 0,
        combatMaxLongTaskMs: 0,
        combatLongTasks: [],
        heapSamplesMb: [],
        heapTimeline: [],
        heapPeakMb: null,
        cdpJsHeapUsedMb: 20,
        cdpJsHeapTotalMb: 32,
        cdpPostGcStartMb: 18,
        cdpPostGcStartFrame: 0,
        cdpPostGcEndMb: 20,
        cdpPostGcEndFrame: 10,
        cdpRetainedDeltaMb: 2,
        cdpHeapTimeline: [
          { frame: 0, tide: 1, usedMb: 18 },
          { frame: 10, tide: 1, usedMb: 20 },
        ],
        heapSummarySource: 'cdp_timeline',
        heapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
        cdpHeapSummary: computeHeapSummary([
          { frame: 0, usedMb: 18 },
          { frame: 10, usedMb: 20 },
        ]),
      },
      consoleErrors: [],
      screenshots: [],
    };
  };

  it('[R115-2 R2 / P1-1] DefaultSerializer V8 header-byte probe blocks all non-flat, top-level, and throwing reparented iterators and Intl.Segments with 0 exhaustion, 0 getter calls, and 0 false positives', () => {
    const assertRejectedInSpreadAndTopLevel = (
      tag: string,
      makeFresh: () => {
        readonly inst: object;
        readonly origProto: object;
        readonly verifyUntouched: () => void;
      },
    ): void => {
      for (const [protoLabel, targetProto] of [
        ['Object.prototype', Object.prototype],
        ['null', null],
      ] as const) {
        // 1. Non-flat spread payload { ...cleanP50, extra: {} } and Object.create(reparented)
        const spreadCase = makeFresh();
        Object.setPrototypeOf(spreadCase.inst, targetProto);
        Object.assign(spreadCase.inst, cleanP50, { extra: { nested: true } });
        expect(
          formatComparableHighVarianceWarning({
            ...makeCleanResult(),
            spread: spreadCase.inst,
          } as unknown as SpreadInput),
          `${tag}@${protoLabel} non-flat spread warning`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
        expect(
          formatComparableMultiRunSpreadSummary({
            ...makeCleanResult(),
            spread: spreadCase.inst,
          } as unknown as SpreadInput),
          `${tag}@${protoLabel} non-flat spread summary`,
        ).toContain('highVarianceWarning=<invalid>');
        expect(
          formatComparableHighVarianceWarning({
            ...makeCleanResult(),
            spread: Object.assign(Object.create(spreadCase.inst) as Record<string, unknown>, cleanP50),
          } as unknown as SpreadInput),
          `Object.create(${tag}@${protoLabel}) non-flat spread warning`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
        Object.setPrototypeOf(spreadCase.inst, spreadCase.origProto);
        spreadCase.verifyUntouched();

        // 2. Top-level result payload { ...makeCleanResult() }
        const topCase = makeFresh();
        Object.setPrototypeOf(topCase.inst, targetProto);
        Object.assign(topCase.inst, makeCleanResult());
        expect(
          formatComparableHighVarianceWarning(topCase.inst as unknown as SpreadInput),
          `${tag}@${protoLabel} top-level warning`,
        ).toContain('invalid result');
        expect(
          formatComparableMultiRunSpreadSummary(topCase.inst as unknown as SpreadInput),
          `${tag}@${protoLabel} top-level summary`,
        ).toContain('<invalid result');
        Object.setPrototypeOf(topCase.inst, topCase.origProto);
        topCase.verifyUntouched();
      }
    };

    const iterCtor: unknown = Reflect.get(globalThis, 'Iterator');
    const iterFromFn: unknown =
      typeof iterCtor === 'function' ? Reflect.get(iterCtor, 'from') : undefined;

    // 1. IteratorHelper (non-flat & top-level): 0 underlyingReturnCalls, 0 mapperCalls, firstNext unexhausted
    if (typeof iterFromFn === 'function') {
      assertRejectedInSpreadAndTopLevel('IteratorHelper[nonflat]', () => {
        let underlyingReturnCalls = 0;
        let mapperCalls = 0;
        let idx = 0;
        const backing = [10, 20];
        const underlying = {
          next(): IteratorResult<number> {
            if (idx < backing.length) {
              const value = backing[idx]!;
              idx += 1;
              return { value, done: false };
            }
            return { value: undefined, done: true };
          },
          return(): IteratorResult<number> {
            underlyingReturnCalls += 1;
            return { value: undefined, done: true };
          },
        };
        const wrapped = Reflect.apply(
          iterFromFn as (x: unknown) => { map: (fn: (v: number) => number) => Iterator<number> },
          iterCtor,
          [underlying],
        );
        const helper = wrapped.map((x: number) => {
          mapperCalls += 1;
          return x * 2;
        });
        const origProto = Object.getPrototypeOf(helper) as object;
        return {
          inst: helper,
          origProto,
          verifyUntouched: () => {
            expect(underlyingReturnCalls, 'IteratorHelper underlying.return must not be called').toBe(0);
            expect(mapperCalls, 'IteratorHelper mapper must not be called').toBe(0);
            expect(helper.next(), 'IteratorHelper firstNext must remain unexhausted').toEqual({
              value: 20,
              done: false,
            });
          },
        };
      });

      // 2. IteratorHelper[throwing-return + extra:{}]
      assertRejectedInSpreadAndTopLevel('IteratorHelper[throwing-return]', () => {
        let underlyingReturnCalls = 0;
        let idx = 0;
        const backing = [10, 20];
        const underlying = {
          next(): IteratorResult<number> {
            if (idx < backing.length) {
              const value = backing[idx]!;
              idx += 1;
              return { value, done: false };
            }
            return { value: undefined, done: true };
          },
          return(): IteratorResult<number> {
            underlyingReturnCalls += 1;
            throw new Error('boom-underlying-return');
          },
        };
        const wrapped = Reflect.apply(
          iterFromFn as (x: unknown) => { map: (fn: (v: number) => number) => Iterator<number> },
          iterCtor,
          [underlying],
        );
        const helper = wrapped.map((x: number) => x + 1);
        const origProto = Object.getPrototypeOf(helper) as object;
        return {
          inst: helper,
          origProto,
          verifyUntouched: () => {
            expect(underlyingReturnCalls).toBe(0);
            expect(helper.next()).toEqual({ value: 11, done: false });
          },
        };
      });

      // 7. WrapForValidIterator[nonflat]
      assertRejectedInSpreadAndTopLevel('WrapForValidIterator[nonflat]', () => {
        let nextCalls = 0;
        let returnCalls = 0;
        const wrapped = Reflect.apply(
          iterFromFn as (x: unknown) => Iterator<number>,
          iterCtor,
          [
            {
              next(): IteratorResult<number> {
                nextCalls += 1;
                return { value: 77, done: false };
              },
              return(): IteratorResult<number> {
                returnCalls += 1;
                return { value: undefined, done: true };
              },
            },
          ],
        );
        const origProto = Object.getPrototypeOf(wrapped) as object;
        return {
          inst: wrapped,
          origProto,
          verifyUntouched: () => {
            expect(nextCalls).toBe(0);
            expect(returnCalls).toBe(0);
            expect(wrapped.next()).toEqual({ value: 77, done: false });
          },
        };
      });
    }

    // 3. ArrayIterator[nonflat]
    assertRejectedInSpreadAndTopLevel('ArrayIterator[nonflat]', () => {
      const iter = [101, 202].values();
      const origProto = Object.getPrototypeOf(iter) as object;
      return {
        inst: iter,
        origProto,
        verifyUntouched: () => {
          expect(iter.next()).toEqual({ value: 101, done: false });
        },
      };
    });

    // 4. StringIterator[nonflat]
    assertRejectedInSpreadAndTopLevel('StringIterator[nonflat]', () => {
      const iter = 'ab'[Symbol.iterator]();
      const origProto = Object.getPrototypeOf(iter) as object;
      return {
        inst: iter,
        origProto,
        verifyUntouched: () => {
          expect(iter.next()).toEqual({ value: 'a', done: false });
        },
      };
    });

    // 5. RegExpStringIterator[nonflat]
    assertRejectedInSpreadAndTopLevel('RegExpStringIterator[nonflat]', () => {
      const iter = 'ab'.matchAll(/a/g);
      const origProto = Object.getPrototypeOf(iter) as object;
      return {
        inst: iter,
        origProto,
        verifyUntouched: () => {
          const first = iter.next();
          expect(first.done).toBe(false);
          expect(first.value?.[0]).toBe('a');
        },
      };
    });

    // 6. RegExpStringIterator[throwing-exec + extra:{}]
    assertRejectedInSpreadAndTopLevel('RegExpStringIterator[throwing-exec]', () => {
      let execCalls = 0;
      const re = /a/g;
      re.exec = () => {
        execCalls += 1;
        throw new Error('boom-regexp-exec');
      };
      const iter = 'ab'.matchAll(re);
      const origProto = Object.getPrototypeOf(iter) as object;
      return {
        inst: iter,
        origProto,
        verifyUntouched: () => {
          expect(execCalls).toBe(0);
        },
      };
    });

    // 8. Intl.Segments[nonflat] (plus with own throwing getter)
    assertRejectedInSpreadAndTopLevel('Intl.Segments[nonflat]', () => {
      const segs = new Intl.Segmenter('en', { granularity: 'grapheme' }).segment('ab');
      const origProto = Object.getPrototypeOf(segs) as object;
      return {
        inst: segs,
        origProto,
        verifyUntouched: () => {
          expect(segs.containing(0)?.segment).toBe('a');
        },
      };
    });
    {
      let segGetterCalls = 0;
      const segsWithGetter = Object.setPrototypeOf(
        new Intl.Segmenter('en', { granularity: 'grapheme' }).segment('ab'),
        Object.prototype,
      ) as Record<string, unknown>;
      Object.assign(segsWithGetter, cleanP50);
      Object.defineProperty(segsWithGetter, 'hostileGetter', {
        enumerable: true,
        configurable: true,
        get() {
          segGetterCalls += 1;
          throw new Error('boom-seg-getter');
        },
      });
      expect(
        formatComparableHighVarianceWarning({
          ...makeCleanResult(),
          spread: segsWithGetter,
        } as unknown as SpreadInput),
      ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
      expect(segGetterCalls).toBe(0);
    }

    // 9. SegmentIterator[nonflat]
    assertRejectedInSpreadAndTopLevel('SegmentIterator[nonflat]', () => {
      const iter = new Intl.Segmenter('en', { granularity: 'grapheme' }).segment('ab')[
        Symbol.iterator
      ]();
      const origProto = Object.getPrototypeOf(iter) as object;
      return {
        inst: iter,
        origProto,
        verifyUntouched: () => {
          const first = iter.next();
          expect(first.done).toBe(false);
          expect(first.value?.segment).toBe('a');
        },
      };
    });

    // 10. Legitimate plain objects (nested, functions, Symbols, circular refs, side-effect getters) -> 0 false positives, 0 getter calls
    let sideEffectGetterCalls = 0;
    const plainWithOwnGetter: Record<string, unknown> = { ...cleanP50 };
    Object.defineProperty(plainWithOwnGetter, 'sideEffect', {
      enumerable: true,
      configurable: true,
      get() {
        sideEffectGetterCalls += 1;
        return 1;
      },
    });
    const nestedGetterChild: Record<string, unknown> = {};
    Object.defineProperty(nestedGetterChild, 'sideEffectNested', {
      enumerable: true,
      configurable: true,
      get() {
        sideEffectGetterCalls += 1;
        return 1;
      },
    });
    const plainCircular: Record<string, unknown> = { ...cleanP50 };
    plainCircular['self'] = plainCircular;

    const plainGetterAtK0: Record<string, unknown> = {};
    Object.defineProperty(plainGetterAtK0, 'firstGetter', {
      enumerable: true,
      configurable: true,
      get() {
        sideEffectGetterCalls += 1;
        return 1;
      },
    });
    Object.assign(plainGetterAtK0, cleanP50);

    const plainManyPropsWithGetter: Record<string, unknown> = {
      ...cleanP50,
      extra: nestedGetterChild,
    };
    for (let i = 0; i < 4097; i += 1) {
      plainManyPropsWithGetter[`k${i}`] = i;
    }

    const validPlainPayloads: readonly [string, Record<string, unknown>][] = [
      ['nested', { ...cleanP50, extra: { deep: { ok: true } } }],
      ['function', { ...cleanP50, fn: () => 42 }],
      ['symbol', { ...cleanP50, sym: Symbol('legit') }],
      ['circular', plainCircular],
      ['own-side-effect-getter', plainWithOwnGetter],
      ['getter-at-k0', plainGetterAtK0],
      ['nested-side-effect-getter', { ...cleanP50, extra: nestedGetterChild }],
      ['sealed', Object.seal({ ...cleanP50 })],
      ['frozen', Object.freeze({ ...cleanP50 })],
      ['4097-props-with-nested-getter', plainManyPropsWithGetter],
    ];
    for (const [label, payload] of validPlainPayloads) {
      expect(
        formatComparableHighVarianceWarning({
          ...makeCleanResult(),
          spread: payload,
        } as unknown as SpreadInput),
        `legitimate plain object (${label}) must NOT false-positive`,
      ).toBeNull();
      expect(
        formatComparableMultiRunSpreadSummary({
          ...makeCleanResult(),
          spread: payload,
        } as unknown as SpreadInput),
        `legitimate plain object (${label}) summary`,
      ).toContain('highVarianceWarning=false');
    }
    expect(sideEffectGetterCalls, 'brand probe must trigger 0 user getter calls').toBe(0);
    expect(
      typeof Object.getOwnPropertyDescriptor(plainGetterAtK0, 'firstGetter')?.get,
      'O(1) Symbol short-circuit must restore exact getter descriptor on k0',
    ).toBe('function');

    // 11. S2D-4A R3 hardening: reparented iterators with own getters (configurable & non-configurable),
    // 4097 props, frozen, or frozen with Map/Set getters MUST ALL be blocked with 0 getter calls!
    let hostileIterGetterCalls = 0;
    const makeReparentedArrayIter = (): Record<string, unknown> =>
      Object.setPrototypeOf([101, 202].values(), Object.prototype) as Record<string, unknown>;

    const iterConfigGetter = makeReparentedArrayIter();
    Object.defineProperty(iterConfigGetter, 'g0', {
      enumerable: true,
      configurable: true,
      get() {
        hostileIterGetterCalls += 1;
        return 1;
      },
    });
    Object.assign(iterConfigGetter, cleanP50);

    const iterNonConfigGetter = makeReparentedArrayIter();
    Object.defineProperty(iterNonConfigGetter, 'g0', {
      enumerable: true,
      configurable: false,
      get() {
        hostileIterGetterCalls += 1;
        return 1;
      },
    });
    Object.assign(iterNonConfigGetter, cleanP50);

    const iterFrozenNonConfigGetter = makeReparentedArrayIter();
    Object.defineProperty(iterFrozenNonConfigGetter, 'g0', {
      enumerable: true,
      configurable: false,
      get() {
        hostileIterGetterCalls += 1;
        return 1;
      },
    });
    Object.assign(iterFrozenNonConfigGetter, cleanP50);
    Object.freeze(iterFrozenNonConfigGetter);

    const iterHugeProps = makeReparentedArrayIter();
    Object.assign(iterHugeProps, cleanP50);
    for (let i = 0; i < 4097; i += 1) {
      iterHugeProps[`p${i}`] = i;
    }

    const iterFrozen = Object.freeze(Object.assign(makeReparentedArrayIter(), cleanP50));

    const mapWithGetterChild: Record<string, unknown> = {};
    Object.defineProperty(mapWithGetterChild, 'boom', {
      enumerable: true,
      configurable: false,
      get() {
        hostileIterGetterCalls += 1;
        return 1;
      },
    });
    const iterFrozenMapGetter = Object.freeze(
      Object.assign(makeReparentedArrayIter(), cleanP50, {
        extraMap: new Map([['k', mapWithGetterChild]]),
      }),
    );

    for (const [label, hostile] of [
      ['reparented-iter-config-getter', iterConfigGetter],
      ['reparented-iter-nonconfig-getter', iterNonConfigGetter],
      ['reparented-iter-frozen-nonconfig-getter', iterFrozenNonConfigGetter],
      ['reparented-iter-4097-props', iterHugeProps],
      ['reparented-iter-frozen', iterFrozen],
      ['reparented-iter-frozen-map-getter', iterFrozenMapGetter],
    ] as const) {
      expect(
        formatComparableHighVarianceWarning({
          ...makeCleanResult(),
          spread: hostile,
        } as unknown as SpreadInput),
        `${label} must be blocked`,
      ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
    }
    expect(hostileIterGetterCalls, 'hostile reparented iter getters must never be called').toBe(0);
  });

  it('[R115-2 R2 / P1-2] eliminates double-reads in formatRunSummary (blocking forged difficultyGate: PASS) and single-scans unrecognizedAshlingKinds/unrecognizedOfferedCardIds in validateRunReport', () => {
    const baseRep = makeValidRunReport();

    // 1. One-step switching report.gameplay getter MUST NOT forge difficultyGate: PASS
    let gpReads = 0;
    let modeReads = 0;
    let gateEvalReads = 0;
    let gatePassedReads = 0;
    let gateHp10Reads = 0;
    let timelineReads = 0;

    const realGameplay: Record<string, unknown> = { ...baseRep.gameplay };
    Object.defineProperty(realGameplay, 'tideTimeline', {
      enumerable: true,
      configurable: true,
      get() {
        timelineReads += 1;
        return baseRep.gameplay.tideTimeline;
      },
    });
    const forgedMissingTimelineGameplay: Record<string, unknown> = {
      ...baseRep.gameplay,
      policy: 'tactical',
      startTide: null,
      requestedStartTide: null,
      warmupFrames: 0,
      finalTide: 10,
      outcome: 'victory',
      tideTimeline: [],
    };
    const trackedGate: Record<string, unknown> = { alarms: [] };
    Object.defineProperty(trackedGate, 'evaluated', {
      enumerable: true,
      configurable: true,
      get() {
        gateEvalReads += 1;
        return true;
      },
    });
    Object.defineProperty(trackedGate, 'passed', {
      enumerable: true,
      configurable: true,
      get() {
        gatePassedReads += 1;
        return true;
      },
    });
    Object.defineProperty(trackedGate, 'hpLostThroughTide10', {
      enumerable: true,
      configurable: true,
      get() {
        gateHp10Reads += 1;
        return null;
      },
    });
    const switchingReport: Record<string, unknown> = {
      ...baseRep,
      difficultyGate: trackedGate,
    };
    Object.defineProperty(switchingReport, 'gameplay', {
      enumerable: true,
      configurable: true,
      get() {
        gpReads += 1;
        return gpReads === 1 ? realGameplay : forgedMissingTimelineGameplay;
      },
    });
    Object.defineProperty(switchingReport, 'mode', {
      enumerable: true,
      configurable: true,
      get() {
        modeReads += 1;
        return 'normal';
      },
    });

    const summary = formatRunSummary('forged-pass', switchingReport as unknown as PlaytestRunReport);
    expect(gpReads, 'report.gameplay must be read once').toBe(1);
    expect(modeReads, 'report.mode must be read once').toBe(1);
    expect(gateEvalReads, 'difficultyGate.evaluated must be read once').toBe(1);
    expect(gatePassedReads, 'difficultyGate.passed must be read once').toBe(1);
    expect(gateHp10Reads, 'difficultyGate.hpLostThroughTide10 must be read once').toBe(1);
    expect(timelineReads, 'gameplay.tideTimeline must be read once').toBe(1);
    expect(summary).not.toContain('difficultyGate: PASS');
    expect(summary).toContain('difficultyGate: <invalid>');

    // 2. Switching unrecognizedAshlingKinds[0] & unrecognizedOfferedCardIds[0] in validateRunReport -> single read
    let ashling0Reads = 0;
    const switchingAshlings: unknown[] = [];
    Object.defineProperty(switchingAshlings, 0, {
      enumerable: true,
      configurable: true,
      get() {
        ashling0Reads += 1;
        return ashling0Reads === 1 ? 'phantom-ashling' : 'mutated-on-second-read';
      },
    });
    let card0Reads = 0;
    const switchingCards: unknown[] = [];
    Object.defineProperty(switchingCards, 0, {
      enumerable: true,
      configurable: true,
      get() {
        card0Reads += 1;
        return card0Reads === 1 ? 'phantom-card' : 99999;
      },
    });

    const vr = validateRunReport('single-scan', {
      ...baseRep,
      gameplay: {
        ...baseRep.gameplay,
        unrecognizedAshlingKinds: switchingAshlings as unknown as readonly string[],
        unrecognizedOfferedCardIds: switchingCards as unknown as readonly string[],
      },
    });
    expect(vr.ok).toBe(false);
    expect(ashling0Reads, 'unrecognizedAshlingKinds[0] must be read exactly once').toBe(1);
    expect(card0Reads, 'unrecognizedOfferedCardIds[0] must be read exactly once').toBe(1);
    const joinedErrs = vr.errors.join(' | ');
    expect(joinedErrs).toContain('phantom-ashling');
    expect(joinedErrs).toContain('phantom-card');
    expect(joinedErrs).not.toContain('mutated-on-second-read');
  });

  it('[R115-2 R2 / P1-3 & P1-4] fails closed in O(1) deterministically on huge sparse arrays across all 6 CLI entry points and blocks consoleErrors Proxy bypass with 0 Proxy traps', async () => {
    const baseRep = makeValidRunReport();
    const cliMod = await import('../../tools/playtest/cli.ts');
    const printConsoleErrorsFn = (cliMod as unknown as {
      readonly printConsoleErrors: (label: string, report: PlaytestRunReport) => void;
    }).printConsoleErrors;

    // 1. Proxy array spoofing length=0 on consoleErrors & entity ID lists MUST fail closed with 0 Proxy traps
    const proxyTraps: string[] = [];
    const makeLengthZeroSpyProxy = (backing: unknown[]): unknown[] =>
      new Proxy(backing, {
        get(target, prop, receiver) {
          proxyTraps.push(`get:${String(prop)}`);
          return prop === 'length' ? 0 : Reflect.get(target, prop, receiver);
        },
        getOwnPropertyDescriptor(target, prop) {
          proxyTraps.push(`gopd:${String(prop)}`);
          return Reflect.getOwnPropertyDescriptor(target, prop);
        },
        ownKeys(target) {
          proxyTraps.push('ownKeys');
          return Reflect.ownKeys(target);
        },
        getPrototypeOf(target) {
          proxyTraps.push('getPrototypeOf');
          return Reflect.getPrototypeOf(target);
        },
      });

    const spoofedConsoleErrorsProxy = makeLengthZeroSpyProxy([
      { source: 'exception', text: 'REAL CRASH' },
    ]);
    const vrProxy = validateRunReport('proxy-ce', {
      ...baseRep,
      consoleErrors: spoofedConsoleErrorsProxy as unknown as PlaytestRunReport['consoleErrors'],
    });
    expect(vrProxy.ok, 'validateRunReport must fail closed on Proxy consoleErrors').toBe(false);
    expect(proxyTraps, 'validateRunReport must trigger 0 traps on Proxy consoleErrors').toEqual([]);

    const vrEntityProxy = validateRunReport('proxy-entities', {
      ...baseRep,
      gameplay: {
        ...baseRep.gameplay,
        unrecognizedAshlingKinds: makeLengthZeroSpyProxy(['secret-ashling']) as unknown as readonly string[],
        unrecognizedOfferedCardIds: makeLengthZeroSpyProxy(['secret-card']) as unknown as readonly string[],
      },
    });
    expect(vrEntityProxy.ok, 'validateRunReport must fail closed on Proxy entity lists').toBe(false);
    expect(proxyTraps, 'validateRunReport must trigger 0 traps on Proxy entity lists').toEqual([]);

    const errSpyProxy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      printConsoleErrorsFn('proxy-ce', {
        ...baseRep,
        consoleErrors: spoofedConsoleErrorsProxy as unknown as PlaytestRunReport['consoleErrors'],
      });
    } finally {
      errSpyProxy.mockRestore();
    }
    formatRunSummary('proxy-summary', {
      ...baseRep,
      screenshots: makeLengthZeroSpyProxy([{}]) as unknown as PlaytestRunReport['screenshots'],
      difficultyGate: {
        evaluated: true,
        passed: true,
        hpLostThroughTide10: null,
        alarms: makeLengthZeroSpyProxy([{}]),
      } as unknown as PlaytestRunReport['difficultyGate'],
      gameplay: {
        ...baseRep.gameplay,
        tideTimeline: makeLengthZeroSpyProxy([{}]) as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
        bossEncounters: makeLengthZeroSpyProxy([{}]) as unknown as PlaytestRunReport['gameplay']['bossEncounters'],
        throttleTierFrames: makeLengthZeroSpyProxy([1, 2, 3, 4]) as unknown as PlaytestRunReport['gameplay']['throttleTierFrames'],
        unrecognizedAshlingKinds: makeLengthZeroSpyProxy(['x']) as unknown as readonly string[],
        unrecognizedOfferedCardIds: makeLengthZeroSpyProxy(['y']) as unknown as readonly string[],
      },
    });
    formatPolicyPairSummary(baseRep, {
      passed: true,
      tacticalTier0Ratio: 0.5,
      alarms: makeLengthZeroSpyProxy([{}]),
    } as unknown as PolicyPairEvalInput);
    expect(proxyTraps, 'all CLI entry points must trigger 0 traps on Proxy arrays').toEqual([]);

    // 2. Huge sparse arrays (length=1e9 and length=200_000) fail-closed in O(1) deterministically across all 6 CLI entry points
    // Warm up finalizeCliDeterminismVerification JIT/module path before checking the secondary anti-DoS wall-clock backstop.
    const warmVerif = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261220, mode: 'normal' },
      baseRep,
      makeValidRunReport(),
    );
    expect(finalizeCliDeterminismVerification(warmVerif).report.verified).toBe(true);

    interface HugeSparseGuardResult<T> {
      readonly result: T;
      readonly holeAccesses: number;
      readonly ownKeyEnumCalls: number;
      readonly ownIndexPropChecks: number;
      readonly ownPropCheckCalls: number;
      readonly elapsedMs: number;
    }

    const runWithHugeSparseArrayGuards = <T>(
      trackedTargets: ReadonlySet<object>,
      fn: () => T,
    ): HugeSparseGuardResult<T> => {
      const holeProbeKeys = ['0', '1', '100000', '199999'] as const;
      const arrProto = Array.prototype as unknown as Record<string, unknown>;
      const priorHoleDescriptors = new Map<string, PropertyDescriptor | undefined>();
      const origHasOwnProperty = Object.prototype.hasOwnProperty;
      const origHasOwn = Object.hasOwn;
      const origGetOwnPropertyNames = Object.getOwnPropertyNames;
      const origObjectKeys = Object.keys;
      const origReflectOwnKeys = Reflect.ownKeys;
      const origGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;

      let holeAccesses = 0;
      let ownKeyEnumCalls = 0;
      let ownIndexPropChecks = 0;
      let ownPropCheckCalls = 0;

      try {
        for (const key of holeProbeKeys) {
          priorHoleDescriptors.set(key, origGetOwnPropertyDescriptor(arrProto, key));
          Object.defineProperty(arrProto, key, {
            configurable: true,
            enumerable: false,
            get(this: unknown) {
              if (typeof this === 'object' && this !== null && trackedTargets.has(this)) {
                holeAccesses += 1;
              }
              return undefined;
            },
            set(this: unknown, value: unknown) {
              if (typeof this === 'object' && this !== null) {
                Object.defineProperty(this, key, {
                  value,
                  writable: true,
                  enumerable: true,
                  configurable: true,
                });
              }
            },
          });
        }

        Object.prototype.hasOwnProperty = function trackedHasOwnProperty(
          this: unknown,
          prop: PropertyKey,
        ): boolean {
          if (typeof this === 'object' && this !== null && trackedTargets.has(this)) {
            ownPropCheckCalls += 1;
            if (prop !== Symbol.toStringTag) {
              ownIndexPropChecks += 1;
            }
          }
          return origHasOwnProperty.call(this, prop);
        };
        Object.hasOwn = function trackedHasOwn(obj: object, prop: PropertyKey): boolean {
          if (trackedTargets.has(obj)) {
            ownPropCheckCalls += 1;
            if (prop !== Symbol.toStringTag) {
              ownIndexPropChecks += 1;
            }
          }
          return origHasOwn(obj, prop);
        };
        Object.getOwnPropertyNames = function trackedGetOwnPropertyNames(obj: unknown): string[] {
          if (typeof obj === 'object' && obj !== null && trackedTargets.has(obj)) {
            ownKeyEnumCalls += 1;
          }
          return origGetOwnPropertyNames(obj);
        };
        Object.keys = function trackedObjectKeys(obj: NonNullable<unknown>): string[] {
          if (typeof obj === 'object' && trackedTargets.has(obj)) {
            ownKeyEnumCalls += 1;
          }
          return origObjectKeys(obj);
        };
        Reflect.ownKeys = function trackedReflectOwnKeys(obj: object): (string | symbol)[] {
          if (trackedTargets.has(obj)) {
            ownKeyEnumCalls += 1;
          }
          return origReflectOwnKeys(obj);
        };
        Object.getOwnPropertyDescriptor = function trackedGetOwnPropertyDescriptor(
          obj: unknown,
          prop: PropertyKey,
        ): PropertyDescriptor | undefined {
          if (typeof obj === 'object' && obj !== null && trackedTargets.has(obj)) {
            ownPropCheckCalls += 1;
            if (prop !== Symbol.toStringTag) {
              ownIndexPropChecks += 1;
            }
          }
          return origGetOwnPropertyDescriptor(obj, prop);
        };

        const startMs = performance.now();
        const result = fn();
        const elapsedMs = performance.now() - startMs;
        return {
          result,
          holeAccesses,
          ownKeyEnumCalls,
          ownIndexPropChecks,
          ownPropCheckCalls,
          elapsedMs,
        };
      } finally {
        Object.getOwnPropertyDescriptor = origGetOwnPropertyDescriptor;
        Reflect.ownKeys = origReflectOwnKeys;
        Object.keys = origObjectKeys;
        Object.getOwnPropertyNames = origGetOwnPropertyNames;
        Object.hasOwn = origHasOwn;
        Object.prototype.hasOwnProperty = origHasOwnProperty;
        for (const [key, prior] of priorHoleDescriptors) {
          if (prior === undefined) {
            delete arrProto[key];
          } else {
            Object.defineProperty(arrProto, key, prior);
          }
        }
      }
    };

    const assertHugeSparseO1 = (
      entryLabel: string,
      guarded: HugeSparseGuardResult<unknown>,
      trackedCount: number,
    ): void => {
      expect(
        guarded.holeAccesses,
        `${entryLabel} must not probe unpopulated sparse holes`,
      ).toBe(0);
      expect(
        guarded.ownKeyEnumCalls,
        `${entryLabel} must reject oversized sparse array before own-key enumeration`,
      ).toBe(0);
      expect(
        guarded.ownIndexPropChecks,
        `${entryLabel} must not scan sparse array indices via hasOwnProperty/hasOwn/getOwnPropertyDescriptor`,
      ).toBe(0);
      expect(
        guarded.ownPropCheckCalls,
        `${entryLabel} total own-prop checks must remain O(1) per tracked sparse array`,
      ).toBeLessThanOrEqual(trackedCount * 2);
      expect(
        guarded.elapsedMs,
        `${entryLabel} anti-DoS backstop took ${guarded.elapsedMs.toFixed(2)}ms`,
      ).toBeLessThan(2000);
    };

    for (const sparseLen of [1_000_000_000, 200_000] as const) {
      const makeHugeSparse = (): unknown[] => new Array<unknown>(sparseLen);

      // Entry 1: validateRunReport
      {
        const sparseCe = makeHugeSparse();
        const sparseAshlings = makeHugeSparse();
        const sparseCards = makeHugeSparse();
        const tracked = new Set<object>([sparseCe, sparseAshlings, sparseCards]);
        const badRep: PlaytestRunReport = {
          ...baseRep,
          consoleErrors: sparseCe as unknown as PlaytestRunReport['consoleErrors'],
          gameplay: {
            ...baseRep.gameplay,
            unrecognizedAshlingKinds: sparseAshlings as unknown as readonly string[],
            unrecognizedOfferedCardIds: sparseCards as unknown as readonly string[],
          },
        };
        const guarded = runWithHugeSparseArrayGuards(tracked, () =>
          validateRunReport(`huge-sparse-${sparseLen}`, badRep),
        );
        expect(guarded.result.ok).toBe(false);
        expect(guarded.result.errors.join(' | ')).toContain('exceeds safety limit');
        assertHugeSparseO1(`validateRunReport sparse(${sparseLen})`, guarded, tracked.size);
      }

      // Entry 2: printConsoleErrors
      {
        const sparseCe = makeHugeSparse();
        const tracked = new Set<object>([sparseCe]);
        const badRep: PlaytestRunReport = {
          ...baseRep,
          consoleErrors: sparseCe as unknown as PlaytestRunReport['consoleErrors'],
        };
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
          const guarded = runWithHugeSparseArrayGuards(tracked, () =>
            printConsoleErrorsFn(`huge-sparse-${sparseLen}`, badRep),
          );
          assertHugeSparseO1(`printConsoleErrors sparse(${sparseLen})`, guarded, tracked.size);
          expect(errSpy).toHaveBeenCalledTimes(1);
        } finally {
          errSpy.mockRestore();
        }
      }

      // Entry 3 & 4: formatRunSummary (tideTimeline, difficultyGate.alarms, bossEncounters, screenshots, throttleTierFrames) & missing-timeline gate
      {
        const sparseShots = makeHugeSparse();
        const sparseAlarms = makeHugeSparse();
        const sparseTimeline = makeHugeSparse();
        const sparseBosses = makeHugeSparse();
        const sparseTiers = makeHugeSparse();
        const tracked = new Set<object>([
          sparseShots,
          sparseAlarms,
          sparseTimeline,
          sparseBosses,
          sparseTiers,
        ]);
        const badRep: PlaytestRunReport = {
          ...baseRep,
          screenshots: sparseShots as unknown as PlaytestRunReport['screenshots'],
          difficultyGate: {
            evaluated: true,
            passed: true,
            hpLostThroughTide10: null,
            alarms: sparseAlarms,
          } as unknown as PlaytestRunReport['difficultyGate'],
          gameplay: {
            ...baseRep.gameplay,
            tideTimeline: sparseTimeline as unknown as PlaytestRunReport['gameplay']['tideTimeline'],
            bossEncounters: sparseBosses as unknown as PlaytestRunReport['gameplay']['bossEncounters'],
            throttleTierFrames: sparseTiers as unknown as PlaytestRunReport['gameplay']['throttleTierFrames'],
          },
        };
        const guarded = runWithHugeSparseArrayGuards(tracked, () =>
          formatRunSummary(`huge-sparse-${sparseLen}`, badRep),
        );
        assertHugeSparseO1(`formatRunSummary sparse(${sparseLen})`, guarded, tracked.size);
        expect(guarded.result).toContain('hpByTide: <invalid>');
        expect(guarded.result).toContain('difficultyGate: <invalid>');
        expect(guarded.result).toContain('boss=<invalid>');
        expect(guarded.result).toContain('screenshots (<invalid>): <invalid>');
      }

      // Entry 5: finalizeCliDeterminismVerification (rawMismatches & appendUncoveredProvenanceIssues)
      {
        const verif = buildDeterminismVerificationReport(
          { turret: 'ashrain', seed: 20261220, mode: 'normal' },
          baseRep,
          makeValidRunReport(),
        );
        const sparseMismatches = makeHugeSparse();
        const tracked1 = new Set<object>([sparseMismatches]);
        const badVerif1 = {
          ...verif,
          mismatches: sparseMismatches as unknown as typeof verif.mismatches,
        };
        const guarded1 = runWithHugeSparseArrayGuards(tracked1, () =>
          finalizeCliDeterminismVerification(badVerif1),
        );
        expect(guarded1.result.report.verified).toBe(false);
        assertHugeSparseO1(
          `finalizeCliDeterminismVerification mismatches sparse(${sparseLen})`,
          guarded1,
          tracked1.size,
        );

        const sparseProvList = makeHugeSparse();
        const tracked2 = new Set<object>([sparseProvList]);
        const badVerif2 = {
          ...verif,
          run1: { ...baseRep, gameplay: { ...baseRep.gameplay, combatFrames: 0 } },
          mismatches: [
            {
              field: 'run1.provenance',
              run1: sparseProvList,
              run2: null,
            },
          ],
        };
        const guarded2 = runWithHugeSparseArrayGuards(tracked2, () =>
          finalizeCliDeterminismVerification(badVerif2),
        );
        expect(guarded2.result.report.verified).toBe(false);
        assertHugeSparseO1(
          `finalizeCliDeterminismVerification provenance list sparse(${sparseLen})`,
          guarded2,
          tracked2.size,
        );
      }

      // Entry 6: formatPolicyPairSummary alarms
      {
        const sparseAlarms = makeHugeSparse();
        const tracked = new Set<object>([sparseAlarms]);
        const badEval = {
          passed: false,
          tacticalTier0Ratio: 0.25,
          alarms: sparseAlarms,
        } as unknown as PolicyPairEvalInput;
        const guarded = runWithHugeSparseArrayGuards(tracked, () =>
          formatPolicyPairSummary(baseRep, badEval),
        );
        assertHugeSparseO1(`formatPolicyPairSummary sparse(${sparseLen})`, guarded, tracked.size);
        expect(guarded.result).toContain('alarms=<invalid>');
      }
    }
  });

  it('[R115-2 R2 / P2-5] does not falsely reject plain DTO { port1: realPort1, port2: realPort2 } while blocking non-reparented MessageChannel and reparented MessagePort', () => {
    const mc = new MessageChannel();
    mc.port1.close();
    mc.port2.close();

    // 1. Plain DTO carrying real MessagePort instances MUST NOT be falsely rejected
    const plainDtoWithRealPorts = {
      ...cleanP50,
      port1: mc.port1,
      port2: mc.port2,
    };
    expect(
      formatComparableHighVarianceWarning({
        ...makeCleanResult(),
        spread: plainDtoWithRealPorts,
      } as unknown as SpreadInput),
      'plain DTO { port1: mc.port1, port2: mc.port2 } must NOT be falsely rejected',
    ).toBeNull();
    expect(
      formatComparableMultiRunSpreadSummary({
        ...makeCleanResult(),
        spread: plainDtoWithRealPorts,
      } as unknown as SpreadInput),
    ).toContain('highVarianceWarning=false');

    // 2. Non-reparented MessageChannel instance IS still rejected by Phase 1
    const nonReparentedMc = Object.assign(mc, cleanP50);
    expect(
      formatComparableHighVarianceWarning({
        ...makeCleanResult(),
        spread: nonReparentedMc,
      } as unknown as SpreadInput),
    ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');

    // 3. Reparented MessagePort instances (port1 & port2) ARE still rejected by MessagePort brand probe
    for (const [protoLabel, targetProto] of [
      ['Object.prototype', Object.prototype],
      ['null', null],
    ] as const) {
      const mc2 = new MessageChannel();
      mc2.port1.close();
      mc2.port2.close();
      for (const [portName, port] of [
        ['port1', mc2.port1],
        ['port2', mc2.port2],
      ] as const) {
        Object.setPrototypeOf(port, targetProto);
        Object.assign(port, cleanP50);
        expect(
          formatComparableHighVarianceWarning({
            ...makeCleanResult(),
            spread: port,
          } as unknown as SpreadInput),
          `reparented MessagePort(${portName})@${protoLabel}`,
        ).toContain('invalid sample(s): p50(entry=<invalid>, got [object])');
      }
    }
  });

  it('[R115-2 R3 / P1-1] finalizeCliDeterminismVerification passes sanitized run1/run2 to compareDeterminism & observed-combat validators (0 Proxy traps and O(1) deterministic guards on huge dense/Proxy arrays)', () => {
    const baseRep1 = makeValidRunReport();
    const baseRep2 = makeValidRunReport();
    const baseVerif = buildDeterminismVerificationReport(
      { turret: 'ashrain', seed: 20261220, mode: 'normal' },
      baseRep1,
      baseRep2,
    );
    // Warm up JIT outside timing loop
    expect(finalizeCliDeterminismVerification(baseVerif).report.verified).toBe(true);

    const proxyTraps: string[] = [];
    const makeArraySpyProxy = (backing: unknown[], fakeLength?: number): unknown[] =>
      new Proxy(backing, {
        get(target, prop, receiver) {
          proxyTraps.push(`get:${String(prop)}`);
          if (fakeLength !== undefined && prop === 'length') {
            return fakeLength;
          }
          return Reflect.get(target, prop, receiver);
        },
        getOwnPropertyDescriptor(target, prop) {
          proxyTraps.push(`gopd:${String(prop)}`);
          return Reflect.getOwnPropertyDescriptor(target, prop);
        },
        ownKeys(target) {
          proxyTraps.push('ownKeys');
          return Reflect.ownKeys(target);
        },
        getPrototypeOf(target) {
          proxyTraps.push('getPrototypeOf');
          return Reflect.getPrototypeOf(target);
        },
        has(target, prop) {
          proxyTraps.push(`has:${String(prop)}`);
          return Reflect.has(target, prop);
        },
      });

    let denseElementReads = 0;
    const denseHuge = new Array<string>(200_000).fill('x');
    for (const probeIdx of ['0', '100000', '199999'] as const) {
      Object.defineProperty(denseHuge, probeIdx, {
        enumerable: true,
        configurable: true,
        get() {
          denseElementReads += 1;
          return 'x';
        },
      });
    }

    const runWithDenseScanGuards = <T>(
      target: object,
      fn: () => T,
    ): {
      readonly result: T;
      readonly ownKeyEnumCalls: number;
      readonly ownIndexPropChecks: number;
      readonly ownPropCheckCalls: number;
      readonly elapsedMs: number;
    } => {
      const origHasOwnProperty = Object.prototype.hasOwnProperty;
      const origHasOwn = Object.hasOwn;
      const origGetOwnPropertyNames = Object.getOwnPropertyNames;
      const origObjectKeys = Object.keys;
      const origReflectOwnKeys = Reflect.ownKeys;
      const origGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;

      let ownKeyEnumCalls = 0;
      let ownIndexPropChecks = 0;
      let ownPropCheckCalls = 0;

      try {
        Object.prototype.hasOwnProperty = function trackedHasOwnProperty(
          this: unknown,
          prop: PropertyKey,
        ): boolean {
          if (this === target) {
            ownPropCheckCalls += 1;
            if (prop !== Symbol.toStringTag) {
              ownIndexPropChecks += 1;
            }
          }
          return origHasOwnProperty.call(this, prop);
        };
        Object.hasOwn = function trackedHasOwn(obj: object, prop: PropertyKey): boolean {
          if (obj === target) {
            ownPropCheckCalls += 1;
            if (prop !== Symbol.toStringTag) {
              ownIndexPropChecks += 1;
            }
          }
          return origHasOwn(obj, prop);
        };
        Object.getOwnPropertyNames = function trackedGetOwnPropertyNames(obj: unknown): string[] {
          if (obj === target) {
            ownKeyEnumCalls += 1;
          }
          return origGetOwnPropertyNames(obj);
        };
        Object.keys = function trackedObjectKeys(obj: NonNullable<unknown>): string[] {
          if (obj === target) {
            ownKeyEnumCalls += 1;
          }
          return origObjectKeys(obj);
        };
        Reflect.ownKeys = function trackedReflectOwnKeys(obj: object): (string | symbol)[] {
          if (obj === target) {
            ownKeyEnumCalls += 1;
          }
          return origReflectOwnKeys(obj);
        };
        Object.getOwnPropertyDescriptor = function trackedGetOwnPropertyDescriptor(
          obj: unknown,
          prop: PropertyKey,
        ): PropertyDescriptor | undefined {
          if (obj === target) {
            ownPropCheckCalls += 1;
            if (prop !== Symbol.toStringTag) {
              ownIndexPropChecks += 1;
            }
          }
          return origGetOwnPropertyDescriptor(obj, prop);
        };

        const startMs = performance.now();
        const result = fn();
        const elapsedMs = performance.now() - startMs;
        return { result, ownKeyEnumCalls, ownIndexPropChecks, ownPropCheckCalls, elapsedMs };
      } finally {
        Object.getOwnPropertyDescriptor = origGetOwnPropertyDescriptor;
        Reflect.ownKeys = origReflectOwnKeys;
        Object.keys = origObjectKeys;
        Object.getOwnPropertyNames = origGetOwnPropertyNames;
        Object.hasOwn = origHasOwn;
        Object.prototype.hasOwnProperty = origHasOwnProperty;
      }
    };

    const arrayCases: readonly [string, () => unknown][] = [
      ['proxy-len-0', () => makeArraySpyProxy([{ source: 'exception', text: 'CRASH' }], 0)],
      ['proxy-len-100k', () => makeArraySpyProxy([], 100_000)],
      ['proxy-len-1e9', () => makeArraySpyProxy([], 1_000_000_000)],
      ['dense-200k', () => denseHuge],
    ];

    for (const [label, makeBadArr] of arrayCases) {
      // 1. det.run1.consoleErrors
      {
        const tampered = {
          ...baseVerif,
          verified: true,
          mismatches: [],
          run1: {
            ...makeValidRunReport(),
            consoleErrors: makeBadArr() as unknown as PlaytestRunReport['consoleErrors'],
          },
        };
        const guarded = runWithDenseScanGuards(denseHuge, () =>
          finalizeCliDeterminismVerification(tampered),
        );
        expect(guarded.result.report.verified, `consoleErrors ${label} must set verified=false`).toBe(
          false,
        );
        expect(
          guarded.result.run1Validation.ok,
          `consoleErrors ${label} must fail run1Validation`,
        ).toBe(false);
        expect(proxyTraps, `consoleErrors ${label} must trigger 0 Proxy traps`).toEqual([]);
        if (label === 'dense-200k') {
          expect(denseElementReads, 'consoleErrors dense-200k must read 0 array elements').toBe(0);
          expect(
            guarded.ownKeyEnumCalls,
            'consoleErrors dense-200k must reject before own-key enumeration',
          ).toBe(0);
          expect(
            guarded.ownIndexPropChecks,
            'consoleErrors dense-200k must perform 0 index property checks',
          ).toBe(0);
          expect(
            guarded.ownPropCheckCalls,
            'consoleErrors dense-200k total own-prop checks must remain O(1)',
          ).toBeLessThanOrEqual(2);
          expect(guarded.result.run1Validation.errors.join(' | ')).toContain('exceeds safety limit');
        }
        expect(
          guarded.elapsedMs,
          `consoleErrors ${label} anti-DoS backstop took ${guarded.elapsedMs.toFixed(2)}ms`,
        ).toBeLessThan(2000);
      }

      // 2. det.run1.gameplay.unrecognizedAshlingKinds
      {
        const r1 = makeValidRunReport();
        const tampered = {
          ...baseVerif,
          verified: true,
          mismatches: [],
          run1: {
            ...r1,
            gameplay: {
              ...r1.gameplay,
              unrecognizedAshlingKinds: makeBadArr() as unknown as readonly string[],
            },
          },
        };
        const guarded = runWithDenseScanGuards(denseHuge, () =>
          finalizeCliDeterminismVerification(tampered),
        );
        expect(
          guarded.result.report.verified,
          `unrecognizedAshlingKinds ${label} must set verified=false`,
        ).toBe(false);
        expect(
          guarded.result.run1Validation.ok,
          `unrecognizedAshlingKinds ${label} must fail run1Validation`,
        ).toBe(false);
        expect(
          proxyTraps,
          `unrecognizedAshlingKinds ${label} must trigger 0 Proxy traps`,
        ).toEqual([]);
        if (label === 'dense-200k') {
          expect(
            denseElementReads,
            'unrecognizedAshlingKinds dense-200k must read 0 array elements',
          ).toBe(0);
          expect(
            guarded.ownKeyEnumCalls,
            'unrecognizedAshlingKinds dense-200k must reject before own-key enumeration',
          ).toBe(0);
          expect(
            guarded.ownIndexPropChecks,
            'unrecognizedAshlingKinds dense-200k must perform 0 index property checks',
          ).toBe(0);
          expect(
            guarded.ownPropCheckCalls,
            'unrecognizedAshlingKinds dense-200k total own-prop checks must remain O(1)',
          ).toBeLessThanOrEqual(2);
          expect(guarded.result.run1Validation.errors.join(' | ')).toContain('exceeds safety limit');
        }
        expect(
          guarded.elapsedMs,
          `unrecognizedAshlingKinds ${label} anti-DoS backstop took ${guarded.elapsedMs.toFixed(2)}ms`,
        ).toBeLessThan(2000);
      }

      // 3. det.run1.gameplay.unrecognizedOfferedCardIds
      {
        const r1 = makeValidRunReport();
        const tampered = {
          ...baseVerif,
          verified: true,
          mismatches: [],
          run1: {
            ...r1,
            gameplay: {
              ...r1.gameplay,
              unrecognizedOfferedCardIds: makeBadArr() as unknown as readonly string[],
            },
          },
        };
        const guarded = runWithDenseScanGuards(denseHuge, () =>
          finalizeCliDeterminismVerification(tampered),
        );
        expect(
          guarded.result.report.verified,
          `unrecognizedOfferedCardIds ${label} must set verified=false`,
        ).toBe(false);
        expect(
          guarded.result.run1Validation.ok,
          `unrecognizedOfferedCardIds ${label} must fail run1Validation`,
        ).toBe(false);
        expect(
          proxyTraps,
          `unrecognizedOfferedCardIds ${label} must trigger 0 Proxy traps`,
        ).toEqual([]);
        if (label === 'dense-200k') {
          expect(
            denseElementReads,
            'unrecognizedOfferedCardIds dense-200k must read 0 array elements',
          ).toBe(0);
          expect(
            guarded.ownKeyEnumCalls,
            'unrecognizedOfferedCardIds dense-200k must reject before own-key enumeration',
          ).toBe(0);
          expect(
            guarded.ownIndexPropChecks,
            'unrecognizedOfferedCardIds dense-200k must perform 0 index property checks',
          ).toBe(0);
          expect(
            guarded.ownPropCheckCalls,
            'unrecognizedOfferedCardIds dense-200k total own-prop checks must remain O(1)',
          ).toBeLessThanOrEqual(2);
          expect(guarded.result.run1Validation.errors.join(' | ')).toContain('exceeds safety limit');
        }
        expect(
          guarded.elapsedMs,
          `unrecognizedOfferedCardIds ${label} anti-DoS backstop took ${guarded.elapsedMs.toFixed(2)}ms`,
        ).toBeLessThan(2000);
      }
    }

    // 4. Hostile live Proxy on run1 / run1.gameplay / run1.performance / run1.environment in finalizeCliDeterminismVerification
    const objTraps: string[] = [];
    const makeAllTrapProxy = <T extends object>(target: T): T => {
      const handler: ProxyHandler<T> = new Proxy<ProxyHandler<T>>(
        {},
        {
          get(_h, trapName) {
            return (...args: unknown[]) => {
              objTraps.push(String(trapName));
              const fn: unknown = Reflect.get(Reflect, trapName);
              return typeof fn === 'function'
                ? Reflect.apply(fn as (...a: readonly unknown[]) => unknown, Reflect, args)
                : undefined;
            };
          },
        },
      );
      return new Proxy(target, handler);
    };

    const proxyRunCases: readonly [string, PlaytestRunReport][] = [
      ['proxy-run1', makeAllTrapProxy(makeValidRunReport())],
      [
        'proxy-run1.gameplay',
        { ...makeValidRunReport(), gameplay: makeAllTrapProxy(makeValidRunReport().gameplay) },
      ],
      [
        'proxy-run1.performance',
        {
          ...makeValidRunReport(),
          performance: makeAllTrapProxy(makeValidRunReport().performance),
        },
      ],
      [
        'proxy-run1.environment',
        {
          ...makeValidRunReport(),
          environment: makeAllTrapProxy(makeValidRunReport().environment),
        },
      ],
    ];
    for (const [label, hostileRun1] of proxyRunCases) {
      const res = finalizeCliDeterminismVerification(
        {
          ...baseVerif,
          verified: true,
          mismatches: [],
          run1: hostileRun1,
        },
        undefined,
        { turret: 'ashrain', seed: 20261220, mode: 'normal' },
      );
      expect(res.report.verified, `${label} must set verified=false`).toBe(false);
      expect(res.run1Validation.ok, `${label} must fail run1Validation`).toBe(false);
      expect(objTraps, `${label} must trigger 0 Proxy traps across finalizeCliDeterminismVerification`).toEqual([]);
    }
  });

  it('[R115-2 R3 / P1-2] validateRunReport single-reads and fails closed on one-shot throwing/switching getters for mode, turretId, selectedTurretConfirmed, and scalar fields', () => {
    // 1. report.mode throws on read #1, returns 'normal' on read #2+
    {
      let modeReads = 0;
      const rep: Record<string, unknown> = { ...makeValidRunReport() };
      Object.defineProperty(rep, 'mode', {
        enumerable: true,
        configurable: true,
        get() {
          modeReads += 1;
          if (modeReads === 1) {
            throw new Error('one-shot mode boom');
          }
          return 'normal';
        },
      });
      const vr = validateRunReport('one-shot-mode', rep as unknown as PlaytestRunReport);
      expect(vr.ok, 'one-shot throwing mode getter must fail closed').toBe(false);
      expect(modeReads, 'report.mode must be read exactly once').toBe(1);
      expect(vr.errors.join(' | ')).toContain(
        '[one-shot-mode] Invalid mode: unreadable/throwing property',
      );
    }

    // 2. report.mode inside finalizeCliDeterminismVerification -> still 1 read & verified=false
    {
      let modeReads = 0;
      const rep: Record<string, unknown> = { ...makeValidRunReport() };
      Object.defineProperty(rep, 'mode', {
        enumerable: true,
        configurable: true,
        get() {
          modeReads += 1;
          if (modeReads === 1) {
            throw new Error('one-shot mode boom in det');
          }
          return 'normal';
        },
      });
      const verif = buildDeterminismVerificationReport(
        { turret: 'ashrain', seed: 20261220, mode: 'normal' },
        makeValidRunReport(),
        makeValidRunReport(),
      );
      const detRes = finalizeCliDeterminismVerification({
        ...verif,
        verified: true,
        mismatches: [],
        run1: rep as unknown as PlaytestRunReport,
      });
      expect(detRes.report.verified).toBe(false);
      expect(detRes.run1Validation.ok).toBe(false);
      expect(modeReads, 'report.mode in finalizeCliDeterminismVerification must be read once').toBe(
        1,
      );
    }

    // 3. gameplay.turretId and gameplay.selectedTurretConfirmed one-shot throwing getters (both normal and stress)
    const makeStressValidReport = (): PlaytestRunReport => {
      const base = makeValidRunReport();
      const stressGameplay: PlaytestRunReport['gameplay'] = {
        ...base.gameplay,
        outcome: 'stress_complete',
        simTurretId: 'autocannon',
        stressTargetCount: 200,
        selectedTurretConfirmed: null,
      };
      return {
        ...base,
        mode: 'stress',
        gameplay: stressGameplay,
        difficultyGate: evaluateDifficultyGate(stressGameplay, 'stress'),
      };
    };
    expect(validateRunReport('clean-stress', makeStressValidReport()).ok).toBe(true);

    const scalarThrowingCases: readonly [
      string,
      () => PlaytestRunReport,
      'gameplay' | 'environment',
      string,
      unknown,
    ][] = [
      ['normal.turretId', makeValidRunReport, 'gameplay', 'turretId', 'ashrain'],
      [
        'normal.selectedTurretConfirmed',
        makeValidRunReport,
        'gameplay',
        'selectedTurretConfirmed',
        'ashrain',
      ],
      ['stress.turretId', makeStressValidReport, 'gameplay', 'turretId', 'ashrain'],
      [
        'stress.selectedTurretConfirmed',
        makeStressValidReport,
        'gameplay',
        'selectedTurretConfirmed',
        null,
      ],
      ['normal.metaLoadStatus', makeValidRunReport, 'gameplay', 'metaLoadStatus', 'ok'],
      ['normal.requestedSeed', makeValidRunReport, 'gameplay', 'requestedSeed', 20261220],
      ['normal.seed', makeValidRunReport, 'gameplay', 'seed', 20261220],
      ['normal.requestedStartTide', makeValidRunReport, 'gameplay', 'requestedStartTide', null],
      ['normal.startTide', makeValidRunReport, 'gameplay', 'startTide', null],
      ['normal.consoleErrorCount', makeValidRunReport, 'gameplay', 'consoleErrorCount', 0],
      [
        'normal.crossOriginIsolated',
        makeValidRunReport,
        'environment',
        'crossOriginIsolated',
        true,
      ],
      ['normal.timerResolutionMs', makeValidRunReport, 'environment', 'timerResolutionMs', 0.005],
    ];

    for (const [label, makeRep, section, key, secondReadVal] of scalarThrowingCases) {
      let reads = 0;
      const base = makeRep();
      const clonedSection: Record<string, unknown> = {
        ...(base[section] as unknown as Record<string, unknown>),
      };
      Object.defineProperty(clonedSection, key, {
        enumerable: true,
        configurable: true,
        get() {
          reads += 1;
          if (reads === 1) {
            throw new Error(`one-shot ${label} boom`);
          }
          return secondReadVal;
        },
      });
      const rep: PlaytestRunReport = {
        ...base,
        [section]: clonedSection,
      } as unknown as PlaytestRunReport;
      const vr = validateRunReport(label, rep);
      expect(vr.ok, `${label} one-shot throwing getter must fail closed`).toBe(false);
      expect(reads, `${label} must be read exactly once`).toBe(1);
    }
  });

  it('[R115-2 R3 / P1-3] validateRunReport fails closed on live Proxies for report/gameplay/performance/environment with 0 Proxy traps', () => {
    const traps: string[] = [];
    const makeZeroTrapProxy = <T extends object>(target: T): T => {
      const handler: ProxyHandler<T> = new Proxy<ProxyHandler<T>>(
        {},
        {
          get(_h, trapName) {
            return (...args: unknown[]) => {
              traps.push(String(trapName));
              const fn: unknown = Reflect.get(Reflect, trapName);
              return typeof fn === 'function'
                ? Reflect.apply(fn as (...a: readonly unknown[]) => unknown, Reflect, args)
                : undefined;
            };
          },
        },
      );
      return new Proxy(target, handler);
    };

    const base = makeValidRunReport();

    // 1. Top-level live Proxy report
    const topRes = validateRunReport('live-top-proxy', makeZeroTrapProxy(base));
    expect(topRes.ok).toBe(false);
    expect(topRes.errors.join(' | ')).toContain('Invalid report object (got proxy)');
    expect(traps, 'top-level live Proxy report must trigger 0 traps').toEqual([]);

    // 2. Section live Proxies (gameplay / performance / environment)
    const sectionCases: readonly ['gameplay' | 'performance' | 'environment', PlaytestRunReport][] =
      [
        ['gameplay', { ...base, gameplay: makeZeroTrapProxy(base.gameplay) }],
        ['performance', { ...base, performance: makeZeroTrapProxy(base.performance) }],
        ['environment', { ...base, environment: makeZeroTrapProxy(base.environment) }],
      ];
    for (const [secName, rep] of sectionCases) {
      const res = validateRunReport(`live-${secName}-proxy`, rep);
      expect(res.ok, `live Proxy ${secName} must fail closed`).toBe(false);
      expect(res.errors.join(' | ')).toContain(secName);
      expect(traps, `live Proxy ${secName} must trigger 0 traps`).toEqual([]);
    }

    // 3. Live Proxy consoleErrors[0] entry & live Proxy options
    const ceEntryRes = validateRunReport('live-ce-entry-proxy', {
      ...base,
      consoleErrors: [
        makeZeroTrapProxy({ source: 'exception', text: 'boom' }),
      ] as unknown as PlaytestRunReport['consoleErrors'],
    });
    expect(ceEntryRes.ok).toBe(false);
    expect(traps, 'live Proxy consoleErrors[0] must trigger 0 traps').toEqual([]);

    const optRes = validateRunReport(
      'live-options-proxy',
      base,
      makeZeroTrapProxy({ allowTimeout: true }) as unknown as Parameters<
        typeof validateRunReport
      >[2],
    );
    expect(optRes.ok).toBe(true);
    expect(traps, 'live Proxy options must trigger 0 traps').toEqual([]);

    // 4. Revoked Proxy top-level parity preserved
    const { proxy: revokedObj, revoke: revokeObj } = Proxy.revocable({}, {});
    revokeObj();
    const revokedRes = validateRunReport(
      'revoked-top',
      revokedObj as unknown as PlaytestRunReport,
    );
    expect(revokedRes.ok).toBe(false);
    expect(revokedRes.errors.join(' | ')).toContain('Invalid report object (got object)');
  });

  it('[R115-2 R3 / P2-4] makeSafeForV8HeaderProbePredicate rejects oversized boxed String and RegExp.source inside frozen objects deterministically before V8 serialization while allowing small ones', () => {
    const bigPayload = 'a'.repeat(2_000_000);
    const boxedBigStr = new String(bigPayload);
    const bigRegex = new RegExp(bigPayload);

    // Shadow valueOf / source to ensure cached intrinsics are used rather than own properties
    let shadowedValueOfCalls = 0;
    const shadowedBoxedStr = new String(bigPayload);
    Object.defineProperty(shadowedBoxedStr, 'valueOf', {
      value: () => {
        shadowedValueOfCalls += 1;
        return '';
      },
      enumerable: false,
      configurable: true,
    });
    let shadowedSourceCalls = 0;
    const shadowedBigRegex = new RegExp(bigPayload);
    Object.defineProperty(shadowedBigRegex, 'source', {
      get: () => {
        shadowedSourceCalls += 1;
        return '';
      },
      enumerable: false,
      configurable: true,
    });

    const frozenSmall = Object.freeze({
      ...cleanP50,
      s: new String('ok'),
      r: /ok/i,
    });

    const oversizedCases: readonly [string, Record<string, unknown>][] = [
      ['frozen-boxed-string-2MB', Object.freeze({ ...cleanP50, s: boxedBigStr })],
      ['frozen-regexp-2MB', Object.freeze({ ...cleanP50, r: bigRegex })],
      ['frozen-shadowed-boxed-string-2MB', Object.freeze({ ...cleanP50, s: shadowedBoxedStr })],
      ['frozen-shadowed-regexp-2MB', Object.freeze({ ...cleanP50, r: shadowedBigRegex })],
    ];

    // Deterministic serialization guard: verify the live V8 DefaultSerializer.writeValue path is
    // invoked for small frozen objects (positive control) and strictly bypassed (0 calls) for every
    // oversized frozen boxed String / RegExp payload.
    interface V8SerializerPrototypeLike {
      writeValue: (value: unknown) => boolean;
    }
    const getBuiltinModule: unknown =
      typeof process === 'object' && process !== null
        ? Reflect.get(process, 'getBuiltinModule')
        : undefined;
    expect(
      typeof getBuiltinModule,
      'Node runtime must expose process.getBuiltinModule for deterministic V8 serializer spy',
    ).toBe('function');
    const v8Mod: unknown = (getBuiltinModule as (id: string) => unknown).call(process, 'node:v8');
    expect(v8Mod !== null && typeof v8Mod === 'object').toBe(true);
    const serializerCtor: unknown = Reflect.get(v8Mod as object, 'Serializer');
    expect(typeof serializerCtor).toBe('function');
    const serializerProto: unknown = Reflect.get(serializerCtor as object, 'prototype');
    expect(serializerProto !== null && typeof serializerProto === 'object').toBe(true);

    const writeValueSpy = vi.spyOn(
      serializerProto as V8SerializerPrototypeLike,
      'writeValue',
    );
    try {
      // Warm up JIT & confirm small boxed String / small RegExp are NOT falsely rejected
      expect(
        formatComparableHighVarianceWarning({
          ...makeCleanResult(),
          spread: frozenSmall,
        } as unknown as SpreadInput),
        'small boxed String and RegExp inside frozen object must not false-positive',
      ).toBeNull();
      const smallSerializeCalls = writeValueSpy.mock.calls.filter(
        ([arg]) => arg === frozenSmall,
      ).length;
      expect(
        smallSerializeCalls,
        'small frozen object must reach V8 DefaultSerializer.writeValue (proving spy intercepts live probe)',
      ).toBeGreaterThanOrEqual(1);

      for (const [label, payload] of oversizedCases) {
        writeValueSpy.mockClear();
        const t0 = performance.now();
        const warn = formatComparableHighVarianceWarning({
          ...makeCleanResult(),
          spread: payload,
        } as unknown as SpreadInput);
        const elapsedMs = performance.now() - t0;
        expect(warn, `${label} warning must fail closed`).toContain(
          'invalid sample(s): p50(entry=<invalid>, got [object])',
        );
        expect(
          writeValueSpy.mock.calls.filter(([arg]) => arg === payload).length,
          `${label} warning must reject before V8 DefaultSerializer.writeValue is invoked`,
        ).toBe(0);
        expect(
          elapsedMs,
          `${label} anti-DoS backstop took ${elapsedMs.toFixed(2)}ms`,
        ).toBeLessThan(2000);

        writeValueSpy.mockClear();
        const summary = formatComparableMultiRunSpreadSummary({
          ...makeCleanResult(),
          spread: payload,
        } as unknown as SpreadInput);
        expect(summary, `${label} summary must fail closed`).toContain(
          'highVarianceWarning=<invalid>',
        );
        expect(
          writeValueSpy.mock.calls.filter(([arg]) => arg === payload).length,
          `${label} summary must reject before V8 DefaultSerializer.writeValue is invoked`,
        ).toBe(0);
      }
    } finally {
      writeValueSpy.mockRestore();
    }
    expect(shadowedValueOfCalls, 'shadowed boxed String.valueOf must never be invoked').toBe(0);
    expect(shadowedSourceCalls, 'shadowed RegExp.source must never be invoked').toBe(0);
  });
});
