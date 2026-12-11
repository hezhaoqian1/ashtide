import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TOUCH_AIM_MAX_X,
  TOUCH_AIM_MAX_Y,
  TOUCH_AIM_MIN_X,
  TOUCH_AIM_OFFSET_Y,
  TOUCH_AUDIO_PILL_LEFT_X,
  TOUCH_COOL_PAD_RECT,
  computeTouchAimPoint,
  hitTestTouchCoolPad,
  hitTestTouchThrottleControl,
  isInBottomBarBand,
} from '../../src/game/touchControls.ts';
import type { StorageLike } from '../../src/meta/types.ts';
import { DEFAULT_THROTTLE_CONTROLS_LAYOUT } from '../../src/render/throttleRedline.ts';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../../src/sim/constants.ts';
import { createBotPolicyRuntime } from '../../tools/playtest/bot-policy.ts';
import {
  MOBILE_TOUCH_LAYOUT,
  buildBrowserHarnessScript,
  readLiveBotCardConstants,
  type BrowserHarnessConfig,
} from '../../tools/playtest/browser-harness.ts';
import { buildPlaytestMetaStoragePayload } from '../../tools/playtest/meta-seed.ts';
import { buildDeviceEmulationCommands } from '../../tools/playtest/runner.ts';
import type {
  HarnessResultPayload,
  TelemetryAsherSnapshot,
  TelemetrySnapshot,
  TelemetryUpgradeChoice,
} from '../../tools/playtest/types.ts';

interface CanvasRectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface RecordedTouchPoint {
  readonly identifier: number;
  readonly target: unknown;
  readonly clientX: number;
  readonly clientY: number;
  readonly pageX: number;
  readonly pageY: number;
  readonly screenX: number;
  readonly screenY: number;
}

interface RecordedTouchEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly target: unknown;
  readonly touches: readonly RecordedTouchPoint[];
  readonly targetTouches: readonly RecordedTouchPoint[];
  readonly changedTouches: readonly RecordedTouchPoint[];
}

interface RecordedMouseEvent {
  readonly type: string;
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
  readonly buttons: number;
}

interface RecordedKeyEvent {
  readonly type: string;
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
}

interface RecordedPointerEvent {
  readonly type: string;
}

interface SandboxOptions {
  readonly rect?: CanvasRectLike;
  readonly scrollX?: number;
  readonly scrollY?: number;
  readonly omitTouchConstructors?: boolean;
}

interface TouchHarnessSandbox {
  readonly canvas: unknown;
  readonly rect: CanvasRectLike;
  readonly touchEvents: RecordedTouchEvent[];
  readonly mouseEvents: RecordedMouseEvent[];
  readonly keyEvents: RecordedKeyEvent[];
  readonly pointerEvents: RecordedPointerEvent[];
  readonly notifications: Array<Record<string, unknown>>;
  readonly setTelemetry: (snapshot: TelemetrySnapshot) => void;
  readonly registerGameRaf: (cb: (virtualNow: number) => void) => number;
  readonly pumpOneNativeRaf: () => boolean;
  readonly resumeFromPause: () => void;
  readonly getResult: () => HarnessResultPayload;
}

const PORTRAIT_MOBILE_RECT: CanvasRectLike = {
  left: 0,
  top: 75.33,
  width: 390,
  height: 693.33,
};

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

function makeTelemetry(overrides: Partial<TelemetrySnapshot> = {}): TelemetrySnapshot {
  const ashers = overrides.ashers ?? [makeAsher()];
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
      backingWidth: 540,
      backingHeight: 960,
      zoomX: 1,
      zoomY: 1,
      textResolution: 2,
    },
    ashers,
    projectilesCount: 0,
    stressTargetCount: 0,
    damageNumbers: [],
    pendingDamageNumbers: 0,
    damageOverlaps: 0,
    horde: {
      activeCount: ashers.length,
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
      id: 'ashlance',
      shotsFired: 0,
      heat: 20,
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
      selectedTurretId: 'ashlance',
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

function clientToSim(rect: CanvasRectLike, clientX: number, clientY: number): { x: number; y: number } {
  return {
    x: ((clientX - rect.left) / rect.width) * WORLD_WIDTH,
    y: ((clientY - rect.top) / rect.height) * WORLD_HEIGHT,
  };
}

function snapshotTouchList(rawList: unknown): RecordedTouchPoint[] {
  if (!rawList || typeof rawList !== 'object') {
    return [];
  }
  const arrLike = rawList as ArrayLike<Record<string, unknown>>;
  const out: RecordedTouchPoint[] = [];
  const len = typeof arrLike.length === 'number' ? arrLike.length : 0;
  for (let i = 0; i < len; i += 1) {
    const t = arrLike[i];
    if (!t || typeof t !== 'object') {
      continue;
    }
    out.push({
      identifier: typeof t['identifier'] === 'number' ? t['identifier'] : Number.NaN,
      target: t['target'],
      clientX: typeof t['clientX'] === 'number' ? t['clientX'] : Number.NaN,
      clientY: typeof t['clientY'] === 'number' ? t['clientY'] : Number.NaN,
      pageX: typeof t['pageX'] === 'number' ? t['pageX'] : Number.NaN,
      pageY: typeof t['pageY'] === 'number' ? t['pageY'] : Number.NaN,
      screenX: typeof t['screenX'] === 'number' ? t['screenX'] : Number.NaN,
      screenY: typeof t['screenY'] === 'number' ? t['screenY'] : Number.NaN,
    });
  }
  return out;
}

function createHarnessConfig(
  overrides: Partial<BrowserHarnessConfig> & { readonly mobile?: boolean } = {},
): BrowserHarnessConfig {
  const turretId = overrides.turretId ?? 'ashlance';
  const base: BrowserHarnessConfig = {
    mode: overrides.mode ?? 'normal',
    turretId,
    policy: overrides.policy ?? 'tactical',
    maxFrames: overrides.maxFrames ?? 500,
    warmupFrames: overrides.warmupFrames ?? 0,
    ticksPerFrame: overrides.ticksPerFrame ?? 1,
    screenshotsEnabled: overrides.screenshotsEnabled ?? false,
    metaSeed: overrides.metaSeed ?? buildPlaytestMetaStoragePayload(turretId),
  };
  return {
    ...base,
    ...overrides,
  };
}

function createTouchHarnessSandbox(
  script: string,
  options: SandboxOptions = {},
): TouchHarnessSandbox {
  const rect = options.rect ?? PORTRAIT_MOBILE_RECT;
  const scrollX = options.scrollX ?? 0;
  const scrollY = options.scrollY ?? 0;

  let wallMs = 1000;
  let probingTimer = true;
  let probeClockMs = 1000;
  let currentTelemetry = makeTelemetry();
  const notifications: Array<Record<string, unknown>> = [];
  const touchEvents: RecordedTouchEvent[] = [];
  const mouseEvents: RecordedMouseEvent[] = [];
  const keyEvents: RecordedKeyEvent[] = [];
  const pointerEvents: RecordedPointerEvent[] = [];

  const nativeRafQueue = new Map<number, () => void>();
  let nextNativeRafId = 1;

  class FakeTouch {
    public readonly identifier: number;
    public readonly target: unknown;
    public readonly clientX: number;
    public readonly clientY: number;
    public readonly pageX: number;
    public readonly pageY: number;
    public readonly screenX: number;
    public readonly screenY: number;
    public readonly radiusX: number;
    public readonly radiusY: number;
    public readonly rotationAngle: number;
    public readonly force: number;

    public constructor(init: Record<string, unknown>) {
      this.identifier = Number(init['identifier']);
      this.target = init['target'];
      this.clientX = Number(init['clientX'] ?? 0);
      this.clientY = Number(init['clientY'] ?? 0);
      this.pageX = Number(init['pageX'] ?? 0);
      this.pageY = Number(init['pageY'] ?? 0);
      this.screenX = Number(init['screenX'] ?? 0);
      this.screenY = Number(init['screenY'] ?? 0);
      this.radiusX = Number(init['radiusX'] ?? 0);
      this.radiusY = Number(init['radiusY'] ?? 0);
      this.rotationAngle = Number(init['rotationAngle'] ?? 0);
      this.force = Number(init['force'] ?? 0);
    }
  }

  class FakeTouchEvent {
    public readonly type: string;
    public readonly bubbles: boolean;
    public readonly cancelable: boolean;
    public readonly touches: readonly unknown[];
    public readonly targetTouches: readonly unknown[];
    public readonly changedTouches: readonly unknown[];
    public readonly view: unknown;
    public target: unknown = null;

    public constructor(type: string, init: Record<string, unknown> = {}) {
      this.type = type;
      this.bubbles = Boolean(init['bubbles']);
      this.cancelable = Boolean(init['cancelable']);
      this.touches = Array.isArray(init['touches']) ? init['touches'].slice() : [];
      this.targetTouches = Array.isArray(init['targetTouches']) ? init['targetTouches'].slice() : [];
      this.changedTouches = Array.isArray(init['changedTouches']) ? init['changedTouches'].slice() : [];
      this.view = init['view'];
    }

    public preventDefault(): void {
      // no-op
    }
  }

  class FakeMouseEvent {
    public readonly type: string;
    public readonly clientX: number;
    public readonly clientY: number;
    public readonly button: number;
    public readonly buttons: number;

    public constructor(type: string, init: Record<string, unknown> = {}) {
      this.type = type;
      this.clientX = Number(init['clientX'] ?? 0);
      this.clientY = Number(init['clientY'] ?? 0);
      this.button = Number(init['button'] ?? 0);
      this.buttons = Number(init['buttons'] ?? 0);
    }
  }

  class FakeKeyboardEvent {
    public readonly type: string;
    public readonly key: string;
    public readonly code: string;
    public readonly keyCode: number;
    public readonly which: number;

    public constructor(type: string, init: Record<string, unknown> = {}) {
      this.type = type;
      this.key = String(init['key'] ?? '');
      this.code = String(init['code'] ?? '');
      this.keyCode = Number(init['keyCode'] ?? 0);
      this.which = Number(init['which'] ?? 0);
    }
  }

  class FakePointerEvent {
    public readonly type: string;

    public constructor(type: string) {
      this.type = type;
    }
  }

  class FakeEvent {
    public readonly type: string;
    public readonly bubbles: boolean;
    public readonly cancelable: boolean;
    public target: unknown = null;

    public constructor(type: string, init: Record<string, unknown> = {}) {
      this.type = type;
      this.bubbles = Boolean(init['bubbles']);
      this.cancelable = Boolean(init['cancelable']);
    }

    public preventDefault(): void {
      // no-op
    }
  }

  function recordDispatchedEvent(target: unknown, ev: unknown): boolean {
    if (!ev || typeof ev !== 'object') {
      return true;
    }
    const obj = ev as Record<string, unknown>;
    const type = typeof obj['type'] === 'string' ? obj['type'] : '';
    if (type.startsWith('touch')) {
      touchEvents.push({
        type,
        bubbles: Boolean(obj['bubbles']),
        cancelable: Boolean(obj['cancelable']),
        target: obj['target'] ?? target,
        touches: snapshotTouchList(obj['touches']),
        targetTouches: snapshotTouchList(obj['targetTouches']),
        changedTouches: snapshotTouchList(obj['changedTouches']),
      });
    } else if (type.startsWith('mouse')) {
      mouseEvents.push({
        type,
        clientX: Number(obj['clientX'] ?? 0),
        clientY: Number(obj['clientY'] ?? 0),
        button: Number(obj['button'] ?? 0),
        buttons: Number(obj['buttons'] ?? 0),
      });
    } else if (type.startsWith('key')) {
      keyEvents.push({
        type,
        key: String(obj['key'] ?? ''),
        code: String(obj['code'] ?? ''),
        keyCode: Number(obj['keyCode'] ?? 0),
      });
    } else if (type.startsWith('pointer')) {
      pointerEvents.push({ type });
    }
    return true;
  }

  class FakeHTMLCanvasElement {
    public isConnected = true;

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

    public getBoundingClientRect(): CanvasRectLike {
      return { ...rect };
    }

    public dispatchEvent(ev: unknown): boolean {
      return recordDispatchedEvent(this, ev);
    }
  }

  class FakePerformanceObserver {
    public observe(): void {
      // no-op
    }
    public takeRecords(): readonly unknown[] {
      return [];
    }
  }

  class FakeResizeObserver {
    public observe(): void {
      // no-op
    }
    public disconnect(): void {
      // no-op
    }
  }

  const appCanvas = new FakeHTMLCanvasElement();
  const localStorage = createMemoryStorage();
  const memoryObj = { usedJSHeapSize: 40 * 1024 * 1024 };

  const fakeWindow: {
    location: { protocol: string };
    localStorage: StorageLike;
    crossOriginIsolated: boolean;
    scrollX: number;
    scrollY: number;
    Touch?: typeof FakeTouch;
    TouchEvent?: typeof FakeTouchEvent;
    Event: typeof FakeEvent;
    performance: {
      now: () => number;
      memory: { usedJSHeapSize: number };
    };
    requestAnimationFrame: (cb: (now: number) => void) => number;
    cancelAnimationFrame: (id: number) => void;
    addEventListener: () => void;
    dispatchEvent: (ev: unknown) => boolean;
    __playtestNotify: (raw: string) => void;
    __ashtideTelemetry?: () => TelemetrySnapshot;
    __playtestResume?: () => void;
    __playtestGetResult?: () => HarnessResultPayload;
  } = {
    location: { protocol: 'http:' },
    localStorage,
    crossOriginIsolated: true,
    scrollX,
    scrollY,
    ...(options.omitTouchConstructors === true
      ? {}
      : { Touch: FakeTouch, TouchEvent: FakeTouchEvent }),
    Event: FakeEvent,
    performance: {
      now: () => {
        if (probingTimer) {
          probeClockMs += 0.005;
          return probeClockMs;
        }
        return wallMs;
      },
      memory: memoryObj,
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
    addEventListener: (): void => {
      // no-op
    },
    dispatchEvent: (ev: unknown): boolean => recordDispatchedEvent(fakeWindow, ev),
    __playtestNotify: (raw: string): void => {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      notifications.push(parsed);
    },
  };

  const fakeDocument = {
    querySelector: (selector: string): FakeHTMLCanvasElement | null =>
      selector === '#app canvas' || selector === 'canvas' ? appCanvas : null,
  };

  const initFn = new Function(
    'window',
    'document',
    'HTMLCanvasElement',
    'MouseEvent',
    'KeyboardEvent',
    'PointerEvent',
    'Touch',
    'TouchEvent',
    'Event',
    'PerformanceObserver',
    'ResizeObserver',
    script,
  ) as (
    w: typeof fakeWindow,
    d: typeof fakeDocument,
    canvasCtor: typeof FakeHTMLCanvasElement,
    mouseCtor: typeof FakeMouseEvent,
    keyCtor: typeof FakeKeyboardEvent,
    pointerCtor: typeof FakePointerEvent,
    touchCtor: typeof FakeTouch | undefined,
    touchEventCtor: typeof FakeTouchEvent | undefined,
    eventCtor: typeof FakeEvent,
    perfObsCtor: typeof FakePerformanceObserver,
    resizeObsCtor: typeof FakeResizeObserver,
  ) => void;

  initFn(
    fakeWindow,
    fakeDocument,
    FakeHTMLCanvasElement,
    FakeMouseEvent,
    FakeKeyboardEvent,
    FakePointerEvent,
    options.omitTouchConstructors === true ? undefined : FakeTouch,
    options.omitTouchConstructors === true ? undefined : FakeTouchEvent,
    FakeEvent,
    FakePerformanceObserver,
    FakeResizeObserver,
  );
  probingTimer = false;
  appCanvas.getContext('webgl2');
  fakeWindow.__ashtideTelemetry = () => currentTelemetry;

  return {
    canvas: appCanvas,
    rect,
    touchEvents,
    mouseEvents,
    keyEvents,
    pointerEvents,
    notifications,
    setTelemetry: (snapshot: TelemetrySnapshot): void => {
      currentTelemetry = snapshot;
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
      wallMs += 16.6667;
      fn();
      return true;
    },
    resumeFromPause: (): void => {
      fakeWindow.__playtestResume?.();
    },
    getResult: (): HarnessResultPayload => {
      if (typeof fakeWindow.__playtestGetResult !== 'function') {
        throw new Error('Harness __playtestGetResult was not installed');
      }
      return fakeWindow.__playtestGetResult();
    },
  };
}

function bootAndAdvanceFrame(
  sandbox: TouchHarnessSandbox,
  telemetryProducedByStep?: TelemetrySnapshot,
): void {
  sandbox.registerGameRaf(() => {
    if (telemetryProducedByStep !== undefined) {
      sandbox.setTelemetry(telemetryProducedByStep);
    }
  });
  sandbox.pumpOneNativeRaf();
}

function bootPastInitialWarmupPause(
  sandbox: TouchHarnessSandbox,
  telemetryProducedByFrame1?: TelemetrySnapshot,
): void {
  sandbox.registerGameRaf(() => {
    if (telemetryProducedByFrame1 !== undefined) {
      sandbox.setTelemetry(telemetryProducedByFrame1);
    }
  });
  // First pump emits 'booted' + 'warmup-complete' pause at frame 0 (pendingCallbacks stay queued)
  sandbox.pumpOneNativeRaf();
  sandbox.resumeFromPause();
  // Execute frame 1 after resume (applyBotPolicy sees bootTelemetry; readTelemetry captures frame 1 result)
  sandbox.pumpOneNativeRaf();
}

describe('[R58-5] --mobile 3-finger TouchEvent portrait driver', () => {
  describe('1. Script compilation, runner pass-through, and source SSOT alignment', () => {
    it('compiles via new Function for mobile: true, mobile: false, and omitted mobile with zero PointerEvent references', () => {
      const mobileScript = buildBrowserHarnessScript(createHarnessConfig({ mobile: true }));
      const desktopScript = buildBrowserHarnessScript(createHarnessConfig({ mobile: false }));
      const defaultScript = buildBrowserHarnessScript(createHarnessConfig());

      expect(() => new Function(mobileScript)).not.toThrow();
      expect(() => new Function(desktopScript)).not.toThrow();
      expect(() => new Function(defaultScript)).not.toThrow();

      expect(mobileScript).not.toContain('PointerEvent');
      expect(desktopScript).not.toContain('PointerEvent');
      expect(defaultScript).not.toContain('PointerEvent');
    });

    it('passes mobile flag from tools/playtest/runner.ts into buildBrowserHarnessScript and enables CDP touch emulation', () => {
      const runnerSource = readFileSync(resolve(process.cwd(), 'tools/playtest/runner.ts'), 'utf8');
      const callToken = 'buildBrowserHarnessScript(';
      const callStart = runnerSource.indexOf(callToken);
      expect(callStart).toBeGreaterThanOrEqual(0);
      let parenDepth = 0;
      let callEnd = -1;
      for (let i = callStart + callToken.length - 1; i < runnerSource.length; i += 1) {
        const ch = runnerSource[i];
        if (ch === '(') {
          parenDepth += 1;
        } else if (ch === ')') {
          parenDepth -= 1;
          if (parenDepth === 0) {
            callEnd = i + 1;
            break;
          }
        }
      }
      expect(callEnd).toBeGreaterThan(callStart);
      const harnessCallBlock = runnerSource.slice(callStart, callEnd);
      const runnerPassesMobile =
        /mobile\s*:\s*(?:Boolean\(\s*options\.mobile\s*\)|options\.mobile(?:\s*===\s*true)?)/.test(
          harnessCallBlock,
        );
      expect(runnerPassesMobile).toBe(true);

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
    });

    it('aligns with live src/main.ts activePointers>=3 and src/game/AshtideScene.ts touch/card constants', () => {
      const mainSource = readFileSync(resolve(process.cwd(), 'src/main.ts'), 'utf8');
      const activePointersMatch = /activePointers\s*:\s*(\d+)/.exec(mainSource);
      expect(activePointersMatch).not.toBeNull();
      expect(Number(activePointersMatch?.[1])).toBeGreaterThanOrEqual(3);

      const sceneSource = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
      const readConst = (name: string): number => {
        const match = new RegExp(`const\\s+${name}\\s*=\\s*(-?\\d+)`).exec(sceneSource);
        expect(match, `Expected const ${name} in AshtideScene.ts`).not.toBeNull();
        return Number(match?.[1]);
      };

      expect(sceneSource).toMatch(/if\s*\(\s*ly\s*<\s*66\s*\)/);
      expect(sceneSource).toMatch(/if\s*\(\s*useTouchHit\s*&&\s*ly\s*>\s*850\s*\)/);
      expect(TOUCH_AIM_OFFSET_Y).toBe(-42);
      expect(TOUCH_AIM_MAX_Y - TOUCH_AIM_OFFSET_Y).toBe(850);
      expect(TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w / 2).toBe(473);
      expect(TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h / 2).toBe(875);
      expect(hitTestTouchCoolPad(473, 875, true)).toBe(true);
      expect(DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.w / 2).toBe(269);
      expect(DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.y + DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.h / 2).toBe(933);
      expect(DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.w / 2).toBe(353);
      expect(DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.y + DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.h / 2).toBe(933);
      expect(
        hitTestTouchThrottleControl(269, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true, TOUCH_AUDIO_PILL_LEFT_X),
      ).toBe('down');
      expect(
        hitTestTouchThrottleControl(353, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true, TOUCH_AUDIO_PILL_LEFT_X),
      ).toBe('up');
      expect(isInBottomBarBand(933)).toBe(true);

      expect(readConst('UPGRADE_CARD_X')).toBe(48);
      expect(readConst('UPGRADE_CARD_W')).toBe(444);
      expect(readConst('UPGRADE_CARD_H')).toBe(164);
      expect(readConst('UPGRADE_CARD_START_Y')).toBe(216);
      expect(readConst('UPGRADE_CARD_GAP')).toBe(18);
      expect(readConst('UPGRADE_CARD_COMPACT_H')).toBe(144);
      expect(readConst('UPGRADE_CARD_COMPACT_START_Y')).toBe(201);
      expect(readConst('UPGRADE_CARD_COMPACT_GAP')).toBe(10);
      expect(readConst('UPGRADE_INPUT_LOCK_MS')).toBeLessThan(300);

      // Direct SSOT parity between exported MOBILE_TOUCH_LAYOUT and live game constants
      expect(MOBILE_TOUCH_LAYOUT.aimPointerId).toBe(1);
      expect(MOBILE_TOUCH_LAYOUT.coolPointerId).toBe(2);
      expect(MOBILE_TOUCH_LAYOUT.uiPointerId).toBe(3);
      expect(MOBILE_TOUCH_LAYOUT.aimOffsetY).toBe(TOUCH_AIM_OFFSET_Y);
      expect(MOBILE_TOUCH_LAYOUT.aimRawMinX).toBe(TOUCH_AIM_MIN_X);
      expect(MOBILE_TOUCH_LAYOUT.aimRawMaxX).toBe(TOUCH_AIM_MAX_X);
      expect(MOBILE_TOUCH_LAYOUT.aimRawMinY).toBe(66);
      expect(MOBILE_TOUCH_LAYOUT.aimRawMaxY).toBe(TOUCH_AIM_MAX_Y - TOUCH_AIM_OFFSET_Y);
      expect(MOBILE_TOUCH_LAYOUT.coolPadX).toBe(TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w / 2);
      expect(MOBILE_TOUCH_LAYOUT.coolPadY).toBe(TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h / 2);
      expect(MOBILE_TOUCH_LAYOUT.throttleDownX).toBe(
        DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.w / 2,
      );
      expect(MOBILE_TOUCH_LAYOUT.throttleDownY).toBe(
        DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.y + DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.h / 2,
      );
      expect(MOBILE_TOUCH_LAYOUT.throttleUpX).toBe(
        DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.w / 2,
      );
      expect(MOBILE_TOUCH_LAYOUT.throttleUpY).toBe(
        DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.y + DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.h / 2,
      );
      expect(MOBILE_TOUCH_LAYOUT.upgradeCardCenterX).toBe(
        readConst('UPGRADE_CARD_X') + readConst('UPGRADE_CARD_W') / 2,
      );
      expect(MOBILE_TOUCH_LAYOUT.upgradeCardStandard).toEqual({
        startY: readConst('UPGRADE_CARD_START_Y'),
        cardH: readConst('UPGRADE_CARD_H'),
        gap: readConst('UPGRADE_CARD_GAP'),
      });
      expect(MOBILE_TOUCH_LAYOUT.upgradeCardCompact).toEqual({
        startY: readConst('UPGRADE_CARD_COMPACT_START_Y'),
        cardH: readConst('UPGRADE_CARD_COMPACT_H'),
        gap: readConst('UPGRADE_CARD_COMPACT_GAP'),
      });
    });
  });

  describe('2. Mobile TouchEvent 3-finger gameplay driver (AIM_ID=1, COOL_ID=2, UI_ID=3)', () => {
    it('dispatches AIM_ID=1 with rawY=clamp(aimY+42, 66.5, 849.5) mapped cleanly through canvas rect & scroll offsets, with 0 mouse/key events', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
      );
      const sandbox = createTouchHarnessSandbox(script, {
        rect: PORTRAIT_MOBILE_RECT,
        scrollX: 12,
        scrollY: 24,
      });

      const midAsher = makeAsher({ id: 10, simX: 210, simY: 360 });
      const defenseLineAsher = makeAsher({ id: 11, simX: 480, simY: 820 });
      sandbox.setTelemetry(makeTelemetry({ tick: 1, ashers: [midAsher] }));
      // Frame 1 applies bot policy to midAsher, and step produces defenseLineAsher for Frame 2
      bootPastInitialWarmupPause(sandbox, makeTelemetry({ tick: 2, ashers: [defenseLineAsher] }));

      const expectedMidAim = bot.decideAim('dumb', 'ashlance', [midAsher], [], false, 1);
      const expectedMidRawX = Math.max(TOUCH_AIM_MIN_X, Math.min(TOUCH_AIM_MAX_X, expectedMidAim.aimX));
      const expectedMidRawY = Math.max(66.5, Math.min(849.5, expectedMidAim.aimY + 42));

      expect(sandbox.mouseEvents.length).toBe(0);
      expect(sandbox.keyEvents.length).toBe(0);
      expect(sandbox.pointerEvents.length).toBe(0);
      expect(sandbox.touchEvents.length).toBeGreaterThanOrEqual(1);

      const firstEv = sandbox.touchEvents[0]!;
      expect(firstEv.type).toBe('touchstart');
      expect(firstEv.bubbles).toBe(true);
      expect(firstEv.cancelable).toBe(true);
      expect(firstEv.touches).toHaveLength(1);
      expect(firstEv.targetTouches).toHaveLength(1);
      expect(firstEv.changedTouches).toHaveLength(1);

      const aimTouch = firstEv.changedTouches[0]!;
      expect(aimTouch.identifier).toBe(1);
      expect(aimTouch.target).toBe(sandbox.canvas);

      const expectedClientX = PORTRAIT_MOBILE_RECT.left + (expectedMidRawX / WORLD_WIDTH) * PORTRAIT_MOBILE_RECT.width;
      const expectedClientY = PORTRAIT_MOBILE_RECT.top + (expectedMidRawY / WORLD_HEIGHT) * PORTRAIT_MOBILE_RECT.height;
      expect(aimTouch.clientX).toBeCloseTo(expectedClientX, 4);
      expect(aimTouch.clientY).toBeCloseTo(expectedClientY, 4);
      expect(aimTouch.pageX).toBeCloseTo(expectedClientX + 12, 4);
      expect(aimTouch.pageY).toBeCloseTo(expectedClientY + 24, 4);
      expect(aimTouch.screenX).toBeCloseTo(expectedClientX, 4);
      expect(aimTouch.screenY).toBeCloseTo(expectedClientY, 4);

      const simPt = clientToSim(PORTRAIT_MOBILE_RECT, aimTouch.clientX, aimTouch.clientY);
      const recoveredAim = computeTouchAimPoint(simPt.x, simPt.y);
      expect(recoveredAim.x).toBeCloseTo(expectedMidAim.aimX, 2);
      expect(recoveredAim.y).toBeCloseTo(expectedMidAim.aimY, 2);

      // Frame 2: defense-line enemy at simY=820 -> must emit touchmove and clamp rawY <= 849.5 (0.5px inset inside bunker dead-zone)
      const topAsher = makeAsher({ id: 12, simX: 120, simY: 74 });
      bootAndAdvanceFrame(sandbox, makeTelemetry({ tick: 3, ashers: [topAsher] }));

      const moveEv = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(moveEv.type).toBe('touchmove');
      expect(moveEv.touches).toHaveLength(1);
      expect(moveEv.changedTouches[0]!.identifier).toBe(1);
      const lowSim = clientToSim(
        PORTRAIT_MOBILE_RECT,
        moveEv.changedTouches[0]!.clientX,
        moveEv.changedTouches[0]!.clientY,
      );
      expect(lowSim.y).toBeGreaterThanOrEqual(66.5);
      expect(lowSim.y).toBeLessThanOrEqual(849.5);
      expect(lowSim.y).toBeCloseTo(849.5, 3);
      expect(hitTestTouchCoolPad(lowSim.x, lowSim.y, true)).toBe(false);

      // Frame 3: top engage edge enemy (simY=74) -> rawY >= 66.5 and recovers TOP_ENGAGE_Y
      bootAndAdvanceFrame(sandbox);
      const topMoveEv = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(topMoveEv.type).toBe('touchmove');
      const topSim = clientToSim(
        PORTRAIT_MOBILE_RECT,
        topMoveEv.changedTouches[0]!.clientX,
        topMoveEv.changedTouches[0]!.clientY,
      );
      expect(topSim.y).toBeGreaterThanOrEqual(66.5);
      expect(topSim.y).toBeLessThanOrEqual(849.5);
      expect(computeTouchAimPoint(topSim.x, topSim.y).y).toBeCloseTo(74, 2);

      expect(sandbox.mouseEvents).toHaveLength(0);
      expect(sandbox.keyEvents).toHaveLength(0);
      expect(sandbox.pointerEvents).toHaveLength(0);
    });

    it('holds independent COOL_ID=2 alongside AIM_ID=1 (touches.length===2) and releases COOL_ID=2 back to 1 finger', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'mawbore', policy: 'tactical', mobile: true }),
      );
      const sandbox = createTouchHarnessSandbox(script, { rect: PORTRAIT_MOBILE_RECT });

      // Frame 1: mawbore with close engageable enemy & low heat -> AIM_ID=1 only (holdFire=false)
      const farOutOfRangeSnap = makeTelemetry({
        tick: 2,
        ashers: [makeAsher({ id: 21, simX: 270, simY: 110 })],
        turret: {
          id: 'mawbore',
          shotsFired: 1,
          heat: 25,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          throttleLabel: '标准',
          inRedlineZone: false,
          redlineDamageBonus: 0,
        },
      });
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 1,
          ashers: [makeAsher({ id: 20, simX: 270, simY: 640 })],
          turret: {
            id: 'mawbore',
            shotsFired: 0,
            heat: 15,
            maxHeat: 100,
            overheated: false,
            throttleTier: 1,
            throttleLabel: '标准',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
        }),
      );
      bootPastInitialWarmupPause(sandbox, farOutOfRangeSnap);
      expect(sandbox.touchEvents.some((e) => e.type === 'touchstart' && e.changedTouches[0]?.identifier === 1)).toBe(
        true,
      );
      expect(sandbox.touchEvents.some((e) => e.changedTouches[0]?.identifier === 2)).toBe(false);

      // Frame 2: only far out-of-range enemy for mawbore (simY=110) -> aimDecision.holdFire=true -> COOL_ID=2 touchstart
      const countBeforeCool = sandbox.touchEvents.length;
      const stillFarSnap = makeTelemetry({
        tick: 3,
        ashers: [makeAsher({ id: 21, simX: 290, simY: 120 })],
        turret: {
          id: 'mawbore',
          shotsFired: 1,
          heat: 20,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          throttleLabel: '标准',
          inRedlineZone: false,
          redlineDamageBonus: 0,
        },
      });
      bootAndAdvanceFrame(sandbox, stillFarSnap);

      const coolStartEv = sandbox.touchEvents
        .slice(countBeforeCool)
        .find((e) => e.type === 'touchstart' && e.changedTouches[0]?.identifier === 2);
      expect(coolStartEv).toBeDefined();
      expect(coolStartEv!.touches.map((t) => t.identifier)).toEqual([1, 2]);
      expect(coolStartEv!.targetTouches.map((t) => t.identifier)).toEqual([1, 2]);
      expect(coolStartEv!.changedTouches.map((t) => t.identifier)).toEqual([2]);

      const coolSim = clientToSim(
        PORTRAIT_MOBILE_RECT,
        coolStartEv!.changedTouches[0]!.clientX,
        coolStartEv!.changedTouches[0]!.clientY,
      );
      expect(coolSim.x).toBeCloseTo(473, 3);
      expect(coolSim.y).toBeCloseTo(875, 3);
      expect(hitTestTouchCoolPad(coolSim.x, coolSim.y, true)).toBe(true);

      // Frame 3: still holding cool -> AIM_ID=1 touchmove preserves both fingers, no duplicate COOL_ID=2 touchstart
      const countWhileCool = sandbox.touchEvents.length;
      const closeEngageableSnap = makeTelemetry({
        tick: 4,
        ashers: [makeAsher({ id: 22, simX: 270, simY: 660 })],
        turret: {
          id: 'mawbore',
          shotsFired: 1,
          heat: 15,
          maxHeat: 100,
          overheated: false,
          throttleTier: 1,
          throttleLabel: '标准',
          inRedlineZone: false,
          redlineDamageBonus: 0,
        },
      });
      bootAndAdvanceFrame(sandbox, closeEngageableSnap);

      const whileCoolEvs = sandbox.touchEvents.slice(countWhileCool);
      expect(whileCoolEvs.some((e) => e.type === 'touchstart' && e.changedTouches[0]?.identifier === 2)).toBe(false);
      const aimMoveDuringCool = whileCoolEvs.find(
        (e) => e.type === 'touchmove' && e.changedTouches[0]?.identifier === 1,
      );
      expect(aimMoveDuringCool).toBeDefined();
      expect(aimMoveDuringCool!.touches.map((t) => t.identifier)).toEqual([1, 2]);

      // Frame 4: enemy enters close range -> holdFire=false -> COOL_ID=2 touchend drops active touches back to [1]
      const countBeforeRelease = sandbox.touchEvents.length;
      bootAndAdvanceFrame(sandbox);

      const coolEndEv = sandbox.touchEvents
        .slice(countBeforeRelease)
        .find((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 2);
      expect(coolEndEv).toBeDefined();
      expect(coolEndEv!.touches.map((t) => t.identifier)).toEqual([1]);
      expect(coolEndEv!.targetTouches.map((t) => t.identifier)).toEqual([1]);
      expect(coolEndEv!.changedTouches.map((t) => t.identifier)).toEqual([2]);

      expect(sandbox.mouseEvents).toHaveLength(0);
      expect(sandbox.keyEvents).toHaveLength(0);
      expect(sandbox.pointerEvents).toHaveLength(0);
    });

    it('supports simultaneous 3-finger coexistence (AIM_ID=1 + COOL_ID=2 + UI_ID=3) for throttle down/up taps', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
      );
      const sandbox = createTouchHarnessSandbox(script, { rect: PORTRAIT_MOBILE_RECT });

      // Frame 1: extreme heat (96/100) at Tier 3 with active enemy -> triggers BOTH holdFire=true AND throttle down
      const coolTier0Snap = makeTelemetry({
        tick: 40,
        ashers: [makeAsher({ id: 31, simX: 270, simY: 500 })],
        turret: {
          id: 'ashrain',
          shotsFired: 12,
          heat: 10,
          maxHeat: 100,
          overheated: false,
          throttleTier: 0,
          throttleLabel: '省热',
          inRedlineZone: false,
          redlineDamageBonus: 0,
        },
      });
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [makeAsher({ id: 30, simX: 270, simY: 420 })],
          turret: {
            id: 'ashrain',
            shotsFired: 12,
            heat: 96,
            maxHeat: 100,
            overheated: false,
            throttleTier: 3,
            throttleLabel: '超频',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
        }),
      );
      bootPastInitialWarmupPause(sandbox, coolTier0Snap);

      const downStartEv = sandbox.touchEvents.find(
        (e) => e.type === 'touchstart' && e.changedTouches[0]?.identifier === 3,
      );
      const downEndEv = sandbox.touchEvents.find(
        (e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 3,
      );
      expect(downStartEv).toBeDefined();
      expect(downEndEv).toBeDefined();

      // True 3-finger coexistence on UI_ID=3 touchstart while COOL_ID=2 (pressed first) and AIM_ID=1 are held!
      expect(downStartEv!.touches.map((t) => t.identifier)).toEqual([2, 1, 3]);
      expect(downStartEv!.targetTouches.map((t) => t.identifier)).toEqual([2, 1, 3]);
      expect(downStartEv!.changedTouches.map((t) => t.identifier)).toEqual([3]);

      // Lifting UI_ID=3 drops cleanly back to [2, 1]
      expect(downEndEv!.touches.map((t) => t.identifier)).toEqual([2, 1]);
      expect(downEndEv!.targetTouches.map((t) => t.identifier)).toEqual([2, 1]);
      expect(downEndEv!.changedTouches.map((t) => t.identifier)).toEqual([3]);

      const downSim = clientToSim(
        PORTRAIT_MOBILE_RECT,
        downStartEv!.changedTouches[0]!.clientX,
        downStartEv!.changedTouches[0]!.clientY,
      );
      expect(downSim.x).toBeCloseTo(269, 3);
      expect(downSim.y).toBeCloseTo(933, 3);
      expect(isInBottomBarBand(downSim.y)).toBe(true);
      expect(
        hitTestTouchThrottleControl(
          downSim.x,
          downSim.y,
          DEFAULT_THROTTLE_CONTROLS_LAYOUT,
          true,
          TOUCH_AUDIO_PILL_LEFT_X,
        ),
      ).toBe('down');

      // Frame 2: cooled down to heat=10 at Tier 0 with active enemy -> releases COOL_ID=2 & triggers throttle up tap via UI_ID=3
      const beforeUpCount = sandbox.touchEvents.length;
      bootAndAdvanceFrame(sandbox);

      const upEvs = sandbox.touchEvents.slice(beforeUpCount);
      const upStartEv = upEvs.find(
        (e) => e.type === 'touchstart' && e.changedTouches[0]?.identifier === 3,
      );
      const upEndEv = upEvs.find(
        (e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 3,
      );
      expect(upStartEv).toBeDefined();
      expect(upEndEv).toBeDefined();

      const upSim = clientToSim(
        PORTRAIT_MOBILE_RECT,
        upStartEv!.changedTouches[0]!.clientX,
        upStartEv!.changedTouches[0]!.clientY,
      );
      expect(upSim.x).toBeCloseTo(353, 3);
      expect(upSim.y).toBeCloseTo(933, 3);
      expect(isInBottomBarBand(upSim.y)).toBe(true);
      expect(
        hitTestTouchThrottleControl(
          upSim.x,
          upSim.y,
          DEFAULT_THROTTLE_CONTROLS_LAYOUT,
          true,
          TOUCH_AUDIO_PILL_LEFT_X,
        ),
      ).toBe('up');

      const result = sandbox.getResult();
      expect(result.throttleDownCount).toBeGreaterThanOrEqual(1);
      expect(result.throttleUpCount).toBeGreaterThanOrEqual(1);
      expect(sandbox.mouseEvents).toHaveLength(0);
      expect(sandbox.keyEvents).toHaveLength(0);
      expect(sandbox.pointerEvents).toHaveLength(0);
    });

    it('releases combat touches cleanly on upgrade phase, waits >=300ms, and taps exact standard (3-card) and compact (4-card) card centers via UI_ID=3', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'tactical', mobile: true }),
      );
      const sandbox = createTouchHarnessSandbox(script, { rect: PORTRAIT_MOBILE_RECT });

      // Enter 3-card standard upgrade modal right after Frame 1 combat step
      const threeChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'survival-emergency-purge-shield', name: 'A', kind: 'rule_card' },
        { id: 'ballistics-sniper-horizon', name: 'B', kind: 'rule_card' },
        { id: 'chassis-kill-vent', name: 'C', kind: 'rule_card' },
      ];
      const expectedStdSlot = bot.selectUpgradeChoiceIndex('tactical', 'ashlance', threeChoices, {
        hp: 100,
        maxHp: 100,
        tide: 1,
        appliedCardIds: [],
      });
      expect(expectedStdSlot).toBeGreaterThan(0);
      const upgrade3Snap = makeTelemetry({
        tick: 11,
        phase: 'upgrade',
        activeDraftKind: 'rule_card',
        upgradeChoices: threeChoices,
        ashers: [],
      });

      // Start combat with BOTH AIM_ID=1 and COOL_ID=2 active (heat=96 at Tier 3); Frame 1 transitions sim to 3-card upgrade
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [makeAsher({ id: 40, simX: 270, simY: 420 })],
          turret: {
            id: 'ashlance',
            shotsFired: 5,
            heat: 96,
            maxHeat: 100,
            overheated: false,
            throttleTier: 3,
            throttleLabel: '超频',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
        }),
      );
      bootPastInitialWarmupPause(sandbox, upgrade3Snap);

      // Verify both fingers 2 and 1 are held before phase switch (COOL_ID=2 pressed before AIM_ID=1)
      const preUpgradeLast = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(preUpgradeLast.touches.map((t) => t.identifier)).toEqual([2, 1]);

      const beforeUpgradeCount = sandbox.touchEvents.length;

      // Frame 1 of upgrade (16.67ms): must release COOL_ID=2 and AIM_ID=1 cleanly down to 0 active touches, with NO card tap yet
      bootAndAdvanceFrame(sandbox);
      const releaseEvs = sandbox.touchEvents.slice(beforeUpgradeCount);
      expect(releaseEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 2)).toBe(true);
      expect(releaseEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 1)).toBe(true);
      expect(releaseEvs[releaseEvs.length - 1]!.touches).toHaveLength(0);
      expect(releaseEvs.some((e) => e.changedTouches[0]?.identifier === 3)).toBe(false);

      // Frames 2..17 (elapsed ~283.3ms < 300ms): still ZERO card taps!
      for (let f = 2; f <= 17; f += 1) {
        bootAndAdvanceFrame(sandbox);
      }
      expect(
        sandbox.touchEvents
          .slice(beforeUpgradeCount)
          .some((e) => e.changedTouches[0]?.identifier === 3),
      ).toBe(false);

      // Prepare 4-card compact upgrade draft produced when the 3-card pick is consumed on Frame 18
      const fourChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'tuning-feed-servo', name: 'T1', kind: 'field_tuning' },
        { id: 'tuning-cooling-fins', name: 'T2', kind: 'field_tuning' },
        { id: 'survival-redline-adrenaline', name: 'R3', kind: 'rule_card' },
        { id: 'ballistics-sniper-horizon', name: 'R4', kind: 'rule_card' },
      ];
      const expectedCompactSlot = bot.selectUpgradeChoiceIndex('tactical', 'ashlance', fourChoices, {
        hp: 100,
        maxHp: 100,
        tide: 2,
        appliedCardIds: [threeChoices[expectedStdSlot]!.id],
      });
      expect(expectedCompactSlot).toBeGreaterThan(0);
      const upgrade4Snap = makeTelemetry({
        tick: 12,
        tide: 2,
        phase: 'upgrade',
        activeDraftKind: 'rule_card',
        upgradeChoices: fourChoices,
        appliedUpgrades: [threeChoices[expectedStdSlot]!.id],
        ashers: [],
      });

      // Frame 18 (elapsed = 300ms): MUST tap chosen 3-card standard slot via UI_ID=3, and step transitions to 4-card draft
      const beforeStdTap = sandbox.touchEvents.length;
      bootAndAdvanceFrame(sandbox, upgrade4Snap);
      const stdTapEvs = sandbox.touchEvents.slice(beforeStdTap);
      expect(stdTapEvs.map((e) => e.type)).toEqual(['touchstart', 'touchend']);
      expect(stdTapEvs[0]!.touches.map((t) => t.identifier)).toEqual([3]);
      expect(stdTapEvs[1]!.touches).toHaveLength(0);

      const stdSim = clientToSim(
        PORTRAIT_MOBILE_RECT,
        stdTapEvs[0]!.changedTouches[0]!.clientX,
        stdTapEvs[0]!.changedTouches[0]!.clientY,
      );
      expect(stdSim.x).toBeCloseTo(270, 3);
      expect(stdSim.y).toBeCloseTo(216 + expectedStdSlot * (164 + 18) + 82, 3);

      // Wait 18 frames (300ms) in 4-card compact draft; step 18 consumes pick and transitions back to combat
      const resumeCombatSnap = makeTelemetry({
        tick: 20,
        tide: 2,
        phase: 'combat',
        ashers: [makeAsher({ id: 41, simX: 250, simY: 320 })],
        appliedUpgrades: [threeChoices[expectedStdSlot]!.id, fourChoices[expectedCompactSlot]!.id],
      });
      const beforeCompactTap = sandbox.touchEvents.length;
      for (let f = 1; f <= 17; f += 1) {
        bootAndAdvanceFrame(sandbox);
      }
      bootAndAdvanceFrame(sandbox, resumeCombatSnap);
      const compactTapEvs = sandbox.touchEvents.slice(beforeCompactTap);
      expect(compactTapEvs.map((e) => e.type)).toEqual(['touchstart', 'touchend']);
      expect(compactTapEvs[0]!.changedTouches[0]!.identifier).toBe(3);

      const compactSim = clientToSim(
        PORTRAIT_MOBILE_RECT,
        compactTapEvs[0]!.changedTouches[0]!.clientX,
        compactTapEvs[0]!.changedTouches[0]!.clientY,
      );
      expect(compactSim.x).toBeCloseTo(270, 3);
      expect(compactSim.y).toBeCloseTo(201 + expectedCompactSlot * (144 + 10) + 72, 3);

      // Next frame in combat must cleanly start AIM_ID=1 again
      const beforeResumeCombat = sandbox.touchEvents.length;
      bootAndAdvanceFrame(sandbox);
      const resumeCombatEv = sandbox.touchEvents.slice(beforeResumeCombat)[0];
      expect(resumeCombatEv?.type).toBe('touchstart');
      expect(resumeCombatEv?.changedTouches[0]?.identifier).toBe(1);

      expect(sandbox.mouseEvents).toHaveLength(0);
      expect(sandbox.keyEvents).toHaveLength(0);
      expect(sandbox.pointerEvents).toHaveLength(0);
    });

    it('cleanly releases residual held touches on defeat, victory, and done (maxFrames), and works in fallback mock env without Touch/TouchEvent ctors', () => {
      // 1. Defeat phase transition releases all held touches
      const defeatScript = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
      );
      const defeatSandbox = createTouchHarnessSandbox(defeatScript, {
        rect: PORTRAIT_MOBILE_RECT,
        omitTouchConstructors: true,
      });
      defeatSandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [makeAsher({ id: 50, simX: 270, simY: 400 })],
          turret: {
            id: 'ashrain',
            shotsFired: 5,
            heat: 96,
            maxHeat: 100,
            overheated: false,
            throttleTier: 3,
            throttleLabel: '超频',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
        }),
      );
      // Frame 1 runs in combat and transitions sim to defeat; Frame 2 releases all held touches
      bootPastInitialWarmupPause(
        defeatSandbox,
        makeTelemetry({ tick: 11, phase: 'defeat', hp: 0, ashers: [] }),
      );
      expect(defeatSandbox.touchEvents[defeatSandbox.touchEvents.length - 1]!.touches.length).toBeGreaterThanOrEqual(
        1,
      );

      // Resume from end-phase-enter pause before Frame 2 runs
      defeatSandbox.resumeFromPause();
      const beforeDefeat = defeatSandbox.touchEvents.length;
      bootAndAdvanceFrame(defeatSandbox);
      const defeatEvs = defeatSandbox.touchEvents.slice(beforeDefeat);
      expect(defeatEvs.some((e) => e.type === 'touchend')).toBe(true);
      expect(defeatEvs[defeatEvs.length - 1]!.touches).toHaveLength(0);
      expect(defeatSandbox.mouseEvents).toHaveLength(0);
      expect(defeatSandbox.keyEvents).toHaveLength(0);

      // 2. Victory phase transition releases all held touches
      const victoryScript = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
      );
      const victorySandbox = createTouchHarnessSandbox(victoryScript, { rect: PORTRAIT_MOBILE_RECT });
      victorySandbox.setTelemetry(makeTelemetry({ tick: 1, ashers: [makeAsher({ id: 52, simX: 270, simY: 360 })] }));
      bootPastInitialWarmupPause(
        victorySandbox,
        makeTelemetry({ tick: 2, phase: 'victory', ashers: [] }),
      );
      victorySandbox.resumeFromPause();
      const beforeVictory = victorySandbox.touchEvents.length;
      bootAndAdvanceFrame(victorySandbox);
      const victoryEvs = victorySandbox.touchEvents.slice(beforeVictory);
      expect(victoryEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 1)).toBe(true);
      expect(victoryEvs[victoryEvs.length - 1]!.touches).toHaveLength(0);
      expect(victorySandbox.mouseEvents).toHaveLength(0);
      expect(victorySandbox.keyEvents).toHaveLength(0);

      // 3. maxFrames timeout (done) releases held combat touches cleanly
      const doneScript = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true, maxFrames: 2 }),
      );
      const doneSandbox = createTouchHarnessSandbox(doneScript, { rect: PORTRAIT_MOBILE_RECT });
      doneSandbox.setTelemetry(makeTelemetry({ tick: 1, ashers: [makeAsher({ id: 51, simX: 270, simY: 380 })] }));
      bootPastInitialWarmupPause(doneSandbox);
      // Frame 2 reaches maxFrames=2 -> reachedEnd must emit touchend releasing AIM_ID=1
      doneSandbox.setTelemetry(makeTelemetry({ tick: 2, ashers: [makeAsher({ id: 51, simX: 270, simY: 390 })] }));
      bootAndAdvanceFrame(doneSandbox);

      const lastDoneEv = doneSandbox.touchEvents[doneSandbox.touchEvents.length - 1]!;
      expect(lastDoneEv.type).toBe('touchend');
      expect(lastDoneEv.changedTouches[0]!.identifier).toBe(1);
      expect(lastDoneEv.touches).toHaveLength(0);
      expect(doneSandbox.getResult().finished).toBe(true);
      expect(doneSandbox.getResult().outcome).toBe('timeout');
      expect(doneSandbox.mouseEvents).toHaveLength(0);
      expect(doneSandbox.keyEvents).toHaveLength(0);
      expect(doneSandbox.pointerEvents).toHaveLength(0);
    });

    it('releases AIM_ID=1 on empty road, simY<74, and invulnerable enemies while keeping COOL_ID=2 independent, and releases all touches on intermission/boss_intro', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
      );
      const sandbox = createTouchHarnessSandbox(script, { rect: PORTRAIT_MOBILE_RECT });

      const hotT0Turret = (heat: number) => ({
        id: 'ashrain',
        shotsFired: 10,
        heat,
        maxHeat: 100,
        overheated: false,
        throttleTier: 0,
        throttleLabel: '省热',
        inRedlineZone: false,
        redlineDamageBonus: 0,
      });

      // Frame 1: engageable enemy + heat=96 at Tier 0 -> both COOL_ID=2 and AIM_ID=1 held
      const emptyRoadHotSnap = makeTelemetry({
        tick: 11,
        ashers: [],
        turret: hotT0Turret(92),
      });
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [makeAsher({ id: 70, simX: 270, simY: 420 })],
          turret: hotT0Turret(96),
        }),
      );
      bootPastInitialWarmupPause(sandbox, emptyRoadHotSnap);
      expect(
        sandbox.touchEvents[sandbox.touchEvents.length - 1]!.touches.map((t) => t.identifier).sort(),
      ).toEqual([1, 2]);

      // Frame 2: empty road (ashers: []) while still needing cooling (heat=92 at Tier 0)
      // -> MUST release AIM_ID=1 (preventing blind firing) while COOL_ID=2 stays independently held!
      const beforeEmpty = sandbox.touchEvents.length;
      const aboveTopEngageSnap = makeTelemetry({
        tick: 12,
        ashers: [makeAsher({ id: 71, simX: 270, simY: 50, radius: 14 })],
        turret: hotT0Turret(20),
      });
      bootAndAdvanceFrame(sandbox, aboveTopEngageSnap);

      const emptyEvs = sandbox.touchEvents.slice(beforeEmpty);
      const aimLiftOnEmpty = emptyEvs.find(
        (e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 1,
      );
      expect(aimLiftOnEmpty).toBeDefined();
      expect(aimLiftOnEmpty!.touches.map((t) => t.identifier)).toEqual([2]);
      expect(Number.isFinite(aimLiftOnEmpty!.changedTouches[0]!.clientX)).toBe(true);
      expect(Number.isFinite(aimLiftOnEmpty!.changedTouches[0]!.clientY)).toBe(true);
      expect(emptyEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 2)).toBe(false);

      // Frame 3: enemy above TOP_ENGAGE_Y (simY=50, simY+radius=64 <= 74) + cooled (heat=20)
      // -> releases COOL_ID=2 and does NOT press AIM_ID=1
      const beforeAboveTop = sandbox.touchEvents.length;
      const invulnSnap = makeTelemetry({
        tick: 13,
        ashers: [makeAsher({ id: 72, simX: 270, simY: 360, invulnerable: true })],
        turret: hotT0Turret(20),
      });
      bootAndAdvanceFrame(sandbox, invulnSnap);

      const aboveTopEvs = sandbox.touchEvents.slice(beforeAboveTop);
      expect(aboveTopEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 2)).toBe(true);
      expect(aboveTopEvs.some((e) => e.changedTouches[0]?.identifier === 1)).toBe(false);
      expect(aboveTopEvs[aboveTopEvs.length - 1]!.touches).toHaveLength(0);

      // Frame 4: invulnerable enemy -> AIM_ID=1 stays released (0 touch events dispatched)
      const beforeInvulnIdle = sandbox.touchEvents.length;
      const engageableSnap = makeTelemetry({
        tick: 14,
        ashers: [makeAsher({ id: 73, simX: 270, simY: 360 })],
        turret: hotT0Turret(20),
      });
      bootAndAdvanceFrame(sandbox, engageableSnap);
      expect(sandbox.touchEvents.slice(beforeInvulnIdle)).toHaveLength(0);

      // Frame 5: enemy becomes engageable -> starts AIM_ID=1, then Frame 6 turns invulnerable -> releases AIM_ID=1
      const becameInvulnSnap = makeTelemetry({
        tick: 15,
        ashers: [makeAsher({ id: 73, simX: 270, simY: 360, invulnerable: true })],
        turret: hotT0Turret(20),
      });
      const beforeEngage = sandbox.touchEvents.length;
      bootAndAdvanceFrame(sandbox, becameInvulnSnap);
      const engageEvs = sandbox.touchEvents.slice(beforeEngage);
      expect(engageEvs.some((e) => e.type === 'touchstart' && e.changedTouches[0]?.identifier === 1)).toBe(true);

      const beforeBecameInvuln = sandbox.touchEvents.length;
      const backToHotCombatSnap = makeTelemetry({
        tick: 16,
        ashers: [makeAsher({ id: 74, simX: 270, simY: 400 })],
        turret: hotT0Turret(96),
      });
      bootAndAdvanceFrame(sandbox, backToHotCombatSnap);
      const invulnReleaseEvs = sandbox.touchEvents.slice(beforeBecameInvuln);
      expect(invulnReleaseEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 1)).toBe(true);
      expect(invulnReleaseEvs[invulnReleaseEvs.length - 1]!.touches).toHaveLength(0);

      // Frame 7 -> 8: active COOL_ID=2 + AIM_ID=1 followed by intermission phase -> releases ALL active touches
      const intermissionSnap = makeTelemetry({
        tick: 17,
        phase: 'intermission',
        ashers: [],
        turret: hotT0Turret(50),
      });
      bootAndAdvanceFrame(sandbox, intermissionSnap);
      expect(sandbox.touchEvents[sandbox.touchEvents.length - 1]!.touches.map((t) => t.identifier)).toEqual([
        2, 1,
      ]);

      const beforeIntermission = sandbox.touchEvents.length;
      const preBossCombatSnap = makeTelemetry({
        tick: 18,
        phase: 'combat',
        ashers: [makeAsher({ id: 75, simX: 270, simY: 400 })],
        turret: hotT0Turret(96),
      });
      bootAndAdvanceFrame(sandbox, preBossCombatSnap);
      const intermissionEvs = sandbox.touchEvents.slice(beforeIntermission);
      expect(intermissionEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 2)).toBe(true);
      expect(intermissionEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 1)).toBe(true);
      expect(intermissionEvs[intermissionEvs.length - 1]!.touches).toHaveLength(0);

      // Frame 9 -> 10: active COOL_ID=2 + AIM_ID=1 followed by boss_intro phase -> releases ALL active touches
      const bossIntroSnap = makeTelemetry({
        tick: 19,
        phase: 'boss_intro',
        ashers: [],
        turret: hotT0Turret(50),
      });
      bootAndAdvanceFrame(sandbox, bossIntroSnap);
      expect(sandbox.touchEvents[sandbox.touchEvents.length - 1]!.touches.map((t) => t.identifier)).toEqual([
        2, 1,
      ]);

      const beforeBossIntro = sandbox.touchEvents.length;
      bootAndAdvanceFrame(sandbox);
      const bossIntroEvs = sandbox.touchEvents.slice(beforeBossIntro);
      expect(bossIntroEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 2)).toBe(true);
      expect(bossIntroEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 1)).toBe(true);
      expect(bossIntroEvs[bossIntroEvs.length - 1]!.touches).toHaveLength(0);

      // Also verify dumb policy releases AIM_ID=1 on empty road (no blind firing)
      const dumbScript = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
      );
      const dumbSandbox = createTouchHarnessSandbox(dumbScript, { rect: PORTRAIT_MOBILE_RECT });
      dumbSandbox.setTelemetry(makeTelemetry({ tick: 1, ashers: [makeAsher({ id: 76, simY: 360 })] }));
      bootPastInitialWarmupPause(dumbSandbox, makeTelemetry({ tick: 2, ashers: [] }));
      const beforeDumbEmpty = dumbSandbox.touchEvents.length;
      bootAndAdvanceFrame(dumbSandbox);
      const dumbEmptyEvs = dumbSandbox.touchEvents.slice(beforeDumbEmpty);
      expect(dumbEmptyEvs.some((e) => e.type === 'touchend' && e.changedTouches[0]?.identifier === 1)).toBe(true);
      expect(dumbEmptyEvs[dumbEmptyEvs.length - 1]!.touches).toHaveLength(0);
    });

    it('dispatches COOL_ID=2 touchstart strictly before AIM_ID=1 touchstart when wantHoldFire is true on initial press', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
      );
      const sandbox = createTouchHarnessSandbox(script, { rect: PORTRAIT_MOBILE_RECT });

      sandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [makeAsher({ id: 80, simX: 270, simY: 420 })],
          turret: {
            id: 'ashrain',
            shotsFired: 12,
            heat: 96,
            maxHeat: 100,
            overheated: false,
            throttleTier: 3,
            throttleLabel: '超频',
            inRedlineZone: false,
            redlineDamageBonus: 0,
          },
        }),
      );
      bootPastInitialWarmupPause(sandbox);

      expect(sandbox.touchEvents.length).toBeGreaterThanOrEqual(2);
      const firstEv = sandbox.touchEvents[0]!;
      const secondEv = sandbox.touchEvents[1]!;
      expect(firstEv.type).toBe('touchstart');
      expect(firstEv.changedTouches.map((t) => t.identifier)).toEqual([2]);
      expect(firstEv.touches.map((t) => t.identifier)).toEqual([2]);

      expect(secondEv.type).toBe('touchstart');
      expect(secondEv.changedTouches.map((t) => t.identifier)).toEqual([1]);
      expect(secondEv.touches.map((t) => t.identifier)).toEqual([2, 1]);
    });

    it('clamps defense-line (simY=820) and top (simY=80) aim touches inside [66.5, 849.5] and prevents 414x896 dpr=3 logicalY > 850 overflow', () => {
      const iphone414Rect: CanvasRectLike = {
        left: 0,
        top: 80,
        width: 414,
        height: 736,
      };
      const dpr = 3;
      const backingHeight = 2208;
      const zoomY = backingHeight / WORLD_HEIGHT;

      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
      );
      const sandbox = createTouchHarnessSandbox(script, { rect: iphone414Rect });

      // Frame 1: defense-line enemy at simY=820 -> rawY clamped strictly to 849.5
      const topEnemySnap = makeTelemetry({
        tick: 2,
        ashers: [makeAsher({ id: 91, simX: 270, simY: 80 })],
      });
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 1,
          ashers: [makeAsher({ id: 90, simX: 460, simY: 820 })],
        }),
      );
      bootPastInitialWarmupPause(sandbox, topEnemySnap);

      const lowEv = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(lowEv.type).toBe('touchstart');
      const lowTouch = lowEv.changedTouches[0]!;
      const lowLogicalY = ((lowTouch.clientY - iphone414Rect.top) * dpr) / zoomY;
      expect(lowLogicalY).toBeLessThanOrEqual(850);
      expect(lowLogicalY).toBeGreaterThanOrEqual(66);

      const lowSim = clientToSim(iphone414Rect, lowTouch.clientX, lowTouch.clientY);
      expect(lowSim.y).toBeGreaterThanOrEqual(66.5);
      expect(lowSim.y).toBeLessThanOrEqual(849.5);
      expect(lowSim.y).toBeCloseTo(849.5, 4);

      // Frame 2: top enemy at simY=80 -> rawY inside [66.5, 849.5] and logicalY in [66, 850]
      bootAndAdvanceFrame(sandbox);
      const topEv = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(topEv.type).toBe('touchmove');
      const topTouch = topEv.changedTouches[0]!;
      const topSim = clientToSim(iphone414Rect, topTouch.clientX, topTouch.clientY);
      expect(topSim.y).toBeGreaterThanOrEqual(66.5);
      expect(topSim.y).toBeLessThanOrEqual(849.5);

      const topLogicalY = ((topTouch.clientY - iphone414Rect.top) * dpr) / zoomY;
      expect(topLogicalY).toBeLessThanOrEqual(850);
      expect(topLogicalY).toBeGreaterThanOrEqual(66);
      expect(computeTouchAimPoint(topSim.x, topSim.y).y).toBeCloseTo(80, 2);
    });

    it('guards zero-width and non-finite canvas rects without throwing or dispatching NaN/Infinity TouchEvents', () => {
      const invalidRects: readonly CanvasRectLike[] = [
        { left: 0, top: 0, width: 0, height: 600 },
        { left: Number.NaN, top: 0, width: Number.POSITIVE_INFINITY, height: 600 },
      ];

      const hasAnyNonFiniteCoord = (events: readonly RecordedTouchEvent[]): boolean =>
        events.some((ev) =>
          [...ev.touches, ...ev.targetTouches, ...ev.changedTouches].some(
            (pt) =>
              !Number.isFinite(pt.clientX) ||
              !Number.isFinite(pt.clientY) ||
              !Number.isFinite(pt.pageX) ||
              !Number.isFinite(pt.pageY) ||
              !Number.isFinite(pt.screenX) ||
              !Number.isFinite(pt.screenY),
          ),
        );

      for (const badRect of invalidRects) {
        const script = buildBrowserHarnessScript(
          createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
        );
        const sandbox = createTouchHarnessSandbox(script, { rect: badRect });

        // Combat frame that would otherwise trigger COOL_ID=2 + AIM_ID=1 + UI_ID=3 throttle down
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 10,
            ashers: [makeAsher({ id: 95, simX: 270, simY: 420 })],
            turret: {
              id: 'ashrain',
              shotsFired: 12,
              heat: 96,
              maxHeat: 100,
              overheated: false,
              throttleTier: 3,
              throttleLabel: '超频',
              inRedlineZone: false,
              redlineDamageBonus: 0,
            },
          }),
        );
        expect(() => bootPastInitialWarmupPause(sandbox)).not.toThrow();

        // Upgrade phase >= 300ms that would otherwise trigger UI_ID=3 card tap
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 11,
            phase: 'upgrade',
            activeDraftKind: 'rule_card',
            upgradeChoices: [
              { id: 'ballistics-sniper-horizon', name: 'A', kind: 'rule_card' },
              { id: 'chassis-kill-vent', name: 'B', kind: 'rule_card' },
              { id: 'survival-emergency-purge-shield', name: 'C', kind: 'rule_card' },
            ],
            ashers: [],
          }),
        );
        expect(() => {
          for (let f = 0; f < 19; f += 1) {
            bootAndAdvanceFrame(sandbox);
          }
        }).not.toThrow();

        expect(hasAnyNonFiniteCoord(sandbox.touchEvents)).toBe(false);
        expect(sandbox.touchEvents).toHaveLength(0);
      }
    });
  });

  describe('3. Desktop mobile: false zero-regression contract', () => {
    it('dispatches 0 TouchEvents and preserves desktop MouseEvent + KeyboardEvent controls when mobile is false or omitted', () => {
      for (const mobileFlag of [false, undefined] as const) {
        const script = buildBrowserHarnessScript(
          createHarnessConfig({
            turretId: 'ashrain',
            policy: 'tactical',
            ...(mobileFlag !== undefined ? { mobile: mobileFlag } : {}),
          }),
        );
        const sandbox = createTouchHarnessSandbox(script, {
          rect: { left: 100, top: 0, width: 540, height: 960 },
        });

        // Combat frame triggering aim mousemove + RMB holdFire + KeyQ throttle down
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 10,
            ashers: [makeAsher({ id: 60, simX: 270, simY: 420 })],
            turret: {
              id: 'ashrain',
              shotsFired: 12,
              heat: 96,
              maxHeat: 100,
              overheated: false,
              throttleTier: 3,
              throttleLabel: '超频',
              inRedlineZone: false,
              redlineDamageBonus: 0,
            },
          }),
        );
        bootPastInitialWarmupPause(sandbox);

        // Enter upgrade phase and wait >=300ms for Digit key pick
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 11,
            phase: 'upgrade',
            activeDraftKind: 'rule_card',
            upgradeChoices: [
              { id: 'ballistics-sniper-horizon', name: 'A', kind: 'rule_card' },
              { id: 'chassis-kill-vent', name: 'B', kind: 'rule_card' },
              { id: 'survival-emergency-purge-shield', name: 'C', kind: 'rule_card' },
            ],
            ashers: [],
          }),
        );
        for (let f = 0; f < 19; f += 1) {
          bootAndAdvanceFrame(sandbox);
        }

        expect(sandbox.touchEvents).toHaveLength(0);
        expect(sandbox.pointerEvents).toHaveLength(0);
        expect(sandbox.mouseEvents.some((e) => e.type === 'mousemove')).toBe(true);
        expect(sandbox.mouseEvents.some((e) => e.type === 'mousedown' && e.button === 2)).toBe(true);
        expect(sandbox.mouseEvents.some((e) => e.type === 'mouseup' && e.button === 2)).toBe(true);
        expect(sandbox.keyEvents.some((e) => e.type === 'keydown' && e.code === 'KeyQ')).toBe(true);
        expect(sandbox.keyEvents.some((e) => e.type === 'keydown' && /^Digit[1-4]$/.test(e.code))).toBe(true);
      }
    });
  });
});
