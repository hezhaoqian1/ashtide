import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import type { StorageLike } from '../../src/meta/types.ts';
import {
  buildBrowserHarnessScript,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import type { CdpCloseListener, CdpEventListener } from '../../tools/playtest/cdp.ts';
import { validateRunReport } from '../../tools/playtest/cli.ts';
import { buildPlaytestMetaStoragePayload } from '../../tools/playtest/meta-seed.ts';
import { buildPerfByTide } from '../../tools/playtest/runner.ts';
import { validateCoreSingleRunProvenance } from '../../tools/playtest/stats.ts';
import type {
  HarnessResultPayload,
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
  __ashtideTelemetry?: () => TelemetrySnapshot;
  __playtestResume?: () => void;
  __playtestGetResult?: () => HarnessResultPayload;
}

interface VmHarnessSandboxOptions {
  readonly omitPerformanceMemory?: boolean;
}

interface VmHarnessSandbox {
  readonly notifications: Array<Record<string, unknown>>;
  readonly setTelemetry: (snapshot: TelemetrySnapshot) => void;
  readonly setUsedHeapBytes: (bytes: number) => void;
  readonly advanceWallMs: (ms: number) => void;
  readonly registerGameRaf: (cb: (virtualNow: number) => void) => number;
  readonly pumpOneNativeRaf: () => boolean;
  readonly resumeFromPause: () => void;
  readonly getResult: () => HarnessResultPayload;
}

function createVmHarnessSandboxFromScript(
  script: string,
  onNotify?: (rawPayload: string, parsed: Record<string, unknown>) => void,
  options?: VmHarnessSandboxOptions,
): VmHarnessSandbox {
  let wallMs = 1000;
  let probingTimer = true;
  let probeClockMs = 1000;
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
      // no-op in VM sandbox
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
      nativeRafQueue.delete(id);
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

  fakeWindow.__ashtideTelemetry = (): TelemetrySnapshot => currentTelemetry;

  return {
    notifications,
    setTelemetry: (snapshot: TelemetrySnapshot) => {
      currentTelemetry = snapshot;
    },
    setUsedHeapBytes: (bytes: number) => {
      memoryObj.usedJSHeapSize = bytes;
    },
    advanceWallMs: (ms: number) => {
      wallMs += ms;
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
    metaSeed,
  });
  return createVmHarnessSandboxFromScript(script);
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

interface RecordedCdpHeapCall {
  readonly method: string;
  readonly pausedWindow: 'warmup-complete' | 'end-phase-enter' | 'done' | null;
  readonly frame: number;
}

describe('[R62-6] Zero unpaused Performance.getMetrics CDP injection during live progress events', () => {
  it('emits 0 unpaused Performance.getMetrics calls during live progress notifications while preserving paused warmup-complete and end-phase-enter CDP heap snapshots', async () => {
    vi.resetModules();

    const recordedHeapCalls: RecordedCdpHeapCall[] = [];
    const progressFramesSeen: number[] = [];
    let activePauseWindow: 'warmup-complete' | 'end-phase-enter' | 'done' | null = null;
    let currentFrame = 0;
    let heapUsedMb = 10;
    let heapTotalMb = 64;
    let resumeWaiter: (() => void) | null = null;

    class MockCdpClient {
      private readonly listeners = new Map<string, Set<CdpEventListener>>();
      private readonly closeListeners = new Set<CdpCloseListener>();
      private harnessScript = '';
      private sandbox: VmHarnessSandbox | null = null;

      public on(event: string, listener: CdpEventListener): void {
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
        this.closeListeners.add(listener);
        return () => {
          this.closeListeners.delete(listener);
        };
      }

      public async connect(): Promise<void> {
        // mock transport ready
      }

      public close(): void {
        this.listeners.clear();
        this.closeListeners.clear();
      }

      private emit(event: string, params: Record<string, unknown>): void {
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
        if (method === 'Browser.getVersion') {
          return { product: 'HeadlessChrome/Mock' } as TResult;
        }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          this.harnessScript = typeof params?.['source'] === 'string' ? params['source'] : '';
          return {} as TResult;
        }
        if (method === 'HeapProfiler.collectGarbage') {
          recordedHeapCalls.push({
            method,
            pausedWindow: activePauseWindow,
            frame: currentFrame,
          });
          if (activePauseWindow === 'warmup-complete') {
            heapUsedMb = 12.5;
          } else if (activePauseWindow === 'end-phase-enter') {
            heapUsedMb = 21.25;
          }
          return {} as TResult;
        }
        if (method === 'Performance.getMetrics') {
          recordedHeapCalls.push({
            method,
            pausedWindow: activePauseWindow,
            frame: currentFrame,
          });
          return {
            metrics: [
              { name: 'JSHeapUsedSize', value: heapUsedMb * 1024 * 1024 },
              { name: 'JSHeapTotalSize', value: heapTotalMb * 1024 * 1024 },
            ],
          } as TResult;
        }
        if (method === 'Page.navigate') {
          void this.runSimulatedNormalGame();
          return {} as TResult;
        }
        return {} as TResult;
      }

      public async evaluate<TResult = unknown>(expression: string): Promise<TResult> {
        if (expression === 'window.__playtestResume()') {
          activePauseWindow = null;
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

      private async runSimulatedNormalGame(): Promise<void> {
        const box = createVmHarnessSandboxFromScript(this.harnessScript, (rawPayload, parsed) => {
          const msgType = parsed['type'];
          if (msgType === 'warmup-complete') {
            activePauseWindow = 'warmup-complete';
          } else if (msgType === 'end-phase-enter') {
            activePauseWindow = 'end-phase-enter';
          } else if (msgType === 'done') {
            activePauseWindow = 'done';
          } else if (msgType === 'progress') {
            progressFramesSeen.push(Number(parsed['frame']));
          }
          this.emit('Runtime.bindingCalled', {
            name: '__playtestNotify',
            payload: rawPayload,
          });
        });
        this.sandbox = box;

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
          currentFrame = step;
          box.advanceWallMs(4);
          box.setUsedHeapBytes((30 + Math.min(20, Math.floor(step / 60))) * 1024 * 1024);
          if (step < lethalStep) {
            heapUsedMb = step <= warmupFrames ? 28.5 : 44.5;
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
            heapUsedMb = 48.75;
            heapTotalMb = 96;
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

        // Pump frames while yielding on progress & pause windows so any async CDP call runs in its real window
        for (let guard = 0; guard < 1500; guard += 1) {
          if (activePauseWindow === 'done') {
            break;
          }
          if (activePauseWindow === 'warmup-complete' || activePauseWindow === 'end-phase-enter') {
            await new Promise<void>((resolve) => {
              resumeWaiter = resolve;
            });
            continue;
          }
          const prevProgressCount = progressFramesSeen.length;
          if (!box.pumpOneNativeRaf()) {
            break;
          }
          if (progressFramesSeen.length > prevProgressCount) {
            // Yield event loop while rAF is LIVE (not paused) so any unpaused async CDP call fires now!
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }
      }
    }

    vi.doMock('../../tools/playtest/process-manager.ts', () => ({
      DEFAULT_PLAYTEST_PORT: 4173,
      DEFAULT_TMP_ROOT: tmpdir(),
      resolveChromePath: () => 'mock-chrome',
      ensureViteServer: async () => ({
        baseUrl: 'http://127.0.0.1:4173',
        port: 4173,
        reused: true,
        reusePath: 'reused-existing',
        stop: async () => undefined,
      }),
      launchHeadlessChrome: async () => ({
        debugPort: 9222,
        chromeFlags: ['--headless=new'],
        isAlive: () => true,
        onExit: () => () => undefined,
        stop: async () => undefined,
      }),
    }));

    vi.doMock('../../tools/playtest/cdp.ts', () => ({
      CdpClient: MockCdpClient,
      waitForPageTarget: async () => ({
        id: 'mock-page',
        type: 'page',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/mock',
      }),
    }));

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
      expect(progressFramesSeen).toEqual([602, 1202]);

      // [R62-6] CRITICAL: 0 unpaused Performance.getMetrics calls during live combat / progress events!
      const unpausedMetricsCalls = recordedHeapCalls.filter(
        (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
      );
      expect(
        unpausedMetricsCalls,
        '[R62-6] live progress events must NOT send unpaused Performance.getMetrics to the renderer',
      ).toEqual([]);

      // Warmup-complete paused window sampling (pre-GC start + GC + post-GC start) MUST remain intact
      const warmupCalls = recordedHeapCalls.filter((c) => c.pausedWindow === 'warmup-complete');
      expect(warmupCalls.map((c) => c.method)).toEqual([
        'Performance.getMetrics',
        'HeapProfiler.collectGarbage',
        'Performance.getMetrics',
      ]);
      expect(report.performance.cdpPostGcStartMb).toBe(12.5);
      expect(report.performance.cdpPostGcStartFrame).toBe(2);

      // End-phase-enter paused window sampling (pre-GC + GC + post-GC) MUST remain intact
      const endPhaseCalls = recordedHeapCalls.filter((c) => c.pausedWindow === 'end-phase-enter');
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
        { frame: 2, tide: 1, usedMb: 28.5 },
        { frame: 1262, tide: 1, usedMb: 48.75 },
      ]);
      expect(report.performance.cdpHeapSummary.startMb).toBe(28.5);
      expect(report.performance.cdpHeapSummary.endMb).toBe(48.75);

      // Synchronous performance.memory timeline remains intact for mid-run heap tracking
      expect(report.performance.heapSummarySource).toBe('performance_memory');
      expect(report.performance.heapTimeline.length).toBeGreaterThanOrEqual(20);
      expect(report.performance.heapSummary.startMb).not.toBeNull();
      expect(report.performance.heapSummary.endMb).not.toBeNull();
    } finally {
      vi.doUnmock('../../tools/playtest/process-manager.ts');
      vi.doUnmock('../../tools/playtest/cdp.ts');
      vi.resetModules();
    }
  });

  it('emits 0 unpaused Performance.getMetrics calls during >=600-frame stress runs while preserving paused warmup-complete and post-done pre-getResult CDP heap capture', async () => {
    vi.resetModules();

    const recordedHeapCalls: RecordedCdpHeapCall[] = [];
    const progressFramesSeen: number[] = [];
    let activePauseWindow: 'warmup-complete' | 'end-phase-enter' | 'done' | null = null;
    let currentFrame = 0;
    let heapUsedMb = 10;
    let resumeWaiter: (() => void) | null = null;

    class MockStressCdpClient {
      private readonly listeners = new Map<string, Set<CdpEventListener>>();
      private harnessScript = '';
      private sandbox: VmHarnessSandbox | null = null;

      public on(event: string, listener: CdpEventListener): void {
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

      public onClose(): () => void {
        return () => undefined;
      }

      public async connect(): Promise<void> {}

      public close(): void {
        this.listeners.clear();
      }

      private emit(event: string, params: Record<string, unknown>): void {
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
        if (method === 'Browser.getVersion') {
          return { product: 'HeadlessChrome/Mock' } as TResult;
        }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          this.harnessScript = typeof params?.['source'] === 'string' ? params['source'] : '';
          return {} as TResult;
        }
        if (method === 'HeapProfiler.collectGarbage') {
          recordedHeapCalls.push({
            method,
            pausedWindow: activePauseWindow,
            frame: currentFrame,
          });
          heapUsedMb = activePauseWindow === 'warmup-complete' ? 11.0 : 19.5;
          return {} as TResult;
        }
        if (method === 'Performance.getMetrics') {
          recordedHeapCalls.push({
            method,
            pausedWindow: activePauseWindow,
            frame: currentFrame,
          });
          return {
            metrics: [
              { name: 'JSHeapUsedSize', value: heapUsedMb * 1024 * 1024 },
              { name: 'JSHeapTotalSize', value: 80 * 1024 * 1024 },
            ],
          } as TResult;
        }
        if (method === 'Page.navigate') {
          void this.runSimulatedStressGame();
          return {} as TResult;
        }
        return {} as TResult;
      }

      public async evaluate<TResult = unknown>(expression: string): Promise<TResult> {
        if (expression === 'window.__playtestResume()') {
          activePauseWindow = null;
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

      private async runSimulatedStressGame(): Promise<void> {
        const box = createVmHarnessSandboxFromScript(this.harnessScript, (rawPayload, parsed) => {
          const msgType = parsed['type'];
          if (msgType === 'warmup-complete') {
            activePauseWindow = 'warmup-complete';
          } else if (msgType === 'done') {
            activePauseWindow = 'done';
          } else if (msgType === 'progress') {
            progressFramesSeen.push(Number(parsed['frame']));
          }
          this.emit('Runtime.bindingCalled', {
            name: '__playtestNotify',
            payload: rawPayload,
          });
        });
        this.sandbox = box;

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
          currentFrame = step;
          box.advanceWallMs(2);
          heapUsedMb = step <= 2 ? 32.5 : 55.25;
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

        for (let guard = 0; guard < 800; guard += 1) {
          if (activePauseWindow === 'done') {
            break;
          }
          if (activePauseWindow === 'warmup-complete') {
            await new Promise<void>((resolve) => {
              resumeWaiter = resolve;
            });
            continue;
          }
          const prevProgressCount = progressFramesSeen.length;
          if (!box.pumpOneNativeRaf()) {
            break;
          }
          if (progressFramesSeen.length > prevProgressCount) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }
      }
    }

    vi.doMock('../../tools/playtest/process-manager.ts', () => ({
      DEFAULT_PLAYTEST_PORT: 4173,
      DEFAULT_TMP_ROOT: tmpdir(),
      resolveChromePath: () => 'mock-chrome',
      ensureViteServer: async () => ({
        baseUrl: 'http://127.0.0.1:4173',
        port: 4173,
        reused: true,
        reusePath: 'reused-existing',
        stop: async () => undefined,
      }),
      launchHeadlessChrome: async () => ({
        debugPort: 9222,
        chromeFlags: ['--headless=new'],
        isAlive: () => true,
        onExit: () => () => undefined,
        stop: async () => undefined,
      }),
    }));

    vi.doMock('../../tools/playtest/cdp.ts', () => ({
      CdpClient: MockStressCdpClient,
      waitForPageTarget: async () => ({
        id: 'mock-page',
        type: 'page',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/mock',
      }),
    }));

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

      expect(progressFramesSeen).toEqual([602]);
      expect(
        recordedHeapCalls.filter(
          (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
        ),
        '[R62-6] stress progress event must NOT send unpaused Performance.getMetrics',
      ).toEqual([]);
      expect(
        recordedHeapCalls
          .filter((c) => c.pausedWindow === 'warmup-complete')
          .map((c) => c.method),
      ).toEqual([
        'Performance.getMetrics',
        'HeapProfiler.collectGarbage',
        'Performance.getMetrics',
      ]);
      expect(report.performance.cdpPostGcStartMb).toBe(11.0);
      expect(report.performance.cdpJsHeapUsedMb).toBe(55.25);
      expect(report.performance.cdpPostGcEndMb).toBe(19.5);
      expect(report.performance.cdpRetainedDeltaMb).toBe(8.5);
      expect(report.performance.cdpHeapTimeline).toEqual([
        { frame: 2, tide: 1, usedMb: 32.5 },
        { frame: 652, tide: 1, usedMb: 55.25 },
      ]);
      expect(report.performance.cdpHeapSummary.startMb).toBe(32.5);
      expect(report.performance.cdpHeapSummary.endMb).toBe(55.25);
    } finally {
      vi.doUnmock('../../tools/playtest/process-manager.ts');
      vi.doUnmock('../../tools/playtest/cdp.ts');
      vi.resetModules();
    }
  });

  it('falls back cleanly to a 2-endpoint cdp_timeline with distinct startMb < endMb, 0 unpaused Performance.getMetrics, and valid report provenance when window.performance.memory is undefined (including warmupFrames=0)', async () => {
    vi.resetModules();

    const recordedHeapCalls: RecordedCdpHeapCall[] = [];
    const progressFramesSeen: number[] = [];
    let activePauseWindow: 'warmup-complete' | 'end-phase-enter' | 'done' | null = null;
    let currentFrame = 0;
    let heapUsedMb = 24.5;
    let heapTotalMb = 64;
    let resumeWaiter: (() => void) | null = null;

    class MockFallbackCdpClient {
      private readonly listeners = new Map<string, Set<CdpEventListener>>();
      private harnessScript = '';
      private sandbox: VmHarnessSandbox | null = null;

      public on(event: string, listener: CdpEventListener): void {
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

      public onClose(): () => void {
        return () => undefined;
      }

      public async connect(): Promise<void> {}

      public close(): void {
        this.listeners.clear();
      }

      private emit(event: string, params: Record<string, unknown>): void {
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
        if (method === 'Browser.getVersion') {
          return { product: 'HeadlessChrome/Mock' } as TResult;
        }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
          this.harnessScript = typeof params?.['source'] === 'string' ? params['source'] : '';
          return {} as TResult;
        }
        if (method === 'HeapProfiler.collectGarbage') {
          recordedHeapCalls.push({
            method,
            pausedWindow: activePauseWindow,
            frame: currentFrame,
          });
          if (activePauseWindow === 'warmup-complete') {
            heapUsedMb = 14.0;
          } else if (activePauseWindow === 'end-phase-enter') {
            heapUsedMb = 22.75;
          }
          return {} as TResult;
        }
        if (method === 'Performance.getMetrics') {
          recordedHeapCalls.push({
            method,
            pausedWindow: activePauseWindow,
            frame: currentFrame,
          });
          return {
            metrics: [
              { name: 'JSHeapUsedSize', value: heapUsedMb * 1024 * 1024 },
              { name: 'JSHeapTotalSize', value: heapTotalMb * 1024 * 1024 },
            ],
          } as TResult;
        }
        if (method === 'Page.navigate') {
          void this.runSimulatedFallbackGame();
          return {} as TResult;
        }
        return {} as TResult;
      }

      public async evaluate<TResult = unknown>(expression: string): Promise<TResult> {
        if (expression === 'window.__playtestResume()') {
          activePauseWindow = null;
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

      private async runSimulatedFallbackGame(): Promise<void> {
        const box = createVmHarnessSandboxFromScript(
          this.harnessScript,
          (rawPayload, parsed) => {
            const msgType = parsed['type'];
            if (msgType === 'warmup-complete') {
              activePauseWindow = 'warmup-complete';
            } else if (msgType === 'end-phase-enter') {
              activePauseWindow = 'end-phase-enter';
            } else if (msgType === 'done') {
              activePauseWindow = 'done';
            } else if (msgType === 'progress') {
              progressFramesSeen.push(Number(parsed['frame']));
            }
            this.emit('Runtime.bindingCalled', {
              name: '__playtestNotify',
              payload: rawPayload,
            });
          },
          { omitPerformanceMemory: true },
        );
        this.sandbox = box;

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
          currentFrame = step;
          box.advanceWallMs(4);
          if (step < lethalStep) {
            heapUsedMb = 41.0;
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
            heapUsedMb = 52.25;
            heapTotalMb = 96;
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

        for (let guard = 0; guard < 800; guard += 1) {
          if (activePauseWindow === 'done') {
            break;
          }
          if (activePauseWindow === 'warmup-complete' || activePauseWindow === 'end-phase-enter') {
            await new Promise<void>((resolve) => {
              resumeWaiter = resolve;
            });
            continue;
          }
          const prevProgressCount = progressFramesSeen.length;
          if (!box.pumpOneNativeRaf()) {
            break;
          }
          if (progressFramesSeen.length > prevProgressCount) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }
      }
    }

    vi.doMock('../../tools/playtest/process-manager.ts', () => ({
      DEFAULT_PLAYTEST_PORT: 4173,
      DEFAULT_TMP_ROOT: tmpdir(),
      resolveChromePath: () => 'mock-chrome',
      ensureViteServer: async () => ({
        baseUrl: 'http://127.0.0.1:4173',
        port: 4173,
        reused: true,
        reusePath: 'reused-existing',
        stop: async () => undefined,
      }),
      launchHeadlessChrome: async () => ({
        debugPort: 9222,
        chromeFlags: ['--headless=new'],
        isAlive: () => true,
        onExit: () => () => undefined,
        stop: async () => undefined,
      }),
    }));

    vi.doMock('../../tools/playtest/cdp.ts', () => ({
      CdpClient: MockFallbackCdpClient,
      waitForPageTarget: async () => ({
        id: 'mock-page',
        type: 'page',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/mock',
      }),
    }));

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

      expect(progressFramesSeen).toEqual([600]);
      expect(
        recordedHeapCalls.filter(
          (c) => c.method === 'Performance.getMetrics' && c.pausedWindow === null,
        ),
        '[R62-6] fallback run must emit 0 unpaused Performance.getMetrics calls',
      ).toEqual([]);

      const warmupCalls = recordedHeapCalls.filter((c) => c.pausedWindow === 'warmup-complete');
      expect(warmupCalls.map((c) => c.method)).toEqual([
        'Performance.getMetrics',
        'HeapProfiler.collectGarbage',
        'Performance.getMetrics',
      ]);
      expect(warmupCalls.every((c) => c.frame === 0)).toBe(true);

      // performance.memory was undefined -> clean fallback to 2-endpoint cdp_timeline
      expect(report.performance.heapTimeline).toEqual([]);
      expect(report.performance.heapPeakMb).toBeNull();
      expect(report.performance.heapSummarySource).toBe('cdp_timeline');
      expect(report.performance.cdpHeapTimeline.length).toBeGreaterThanOrEqual(2);
      expect(report.performance.cdpHeapTimeline).toEqual([
        { frame: 0, tide: 1, usedMb: 24.5 },
        { frame: 650, tide: 1, usedMb: 52.25 },
      ]);
      expect(report.performance.cdpHeapSummary.startMb).toBe(24.5);
      expect(report.performance.cdpHeapSummary.endMb).toBe(52.25);
      expect(report.performance.cdpHeapSummary.startMb!).toBeLessThan(
        report.performance.cdpHeapSummary.endMb!,
      );
      expect(report.performance.heapSummary.startMb).toBe(24.5);
      expect(report.performance.heapSummary.endMb).toBe(52.25);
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
      vi.doUnmock('../../tools/playtest/process-manager.ts');
      vi.doUnmock('../../tools/playtest/cdp.ts');
      vi.resetModules();
    }
  });
});
