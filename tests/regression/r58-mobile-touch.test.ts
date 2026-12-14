import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Script, createContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  TOUCH_AIM_MAX_X,
  TOUCH_AIM_MAX_Y,
  TOUCH_AIM_MIN_X,
  TOUCH_AIM_OFFSET_Y,
  TOUCH_AUDIO_PILL_LEFT_X,
  TOUCH_COOL_PAD_RECT,
  TouchInputTracker,
  computeTouchAimPoint,
  hitTestTouchCoolPad,
  hitTestTouchThrottleControl,
  isInBottomBarBand,
  isTouchTapWithinThreshold,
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
import {
  PLAYTEST_MOBILE_PLATFORM,
  PLAYTEST_MOBILE_USER_AGENT,
  RUNTIME_EMULATION_PROBE_EXPRESSION,
  buildDeviceEmulationCommands,
  normalizeRunOptions,
  readRuntimeEmulationProbe,
} from '../../tools/playtest/runner.ts';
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
  readonly onTouchEvent?: (ev: RecordedTouchEvent) => void;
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
  readonly setRect: (nextRect: CanvasRectLike) => void;
  readonly triggerResize: () => number;
  readonly triggerResizeObserver: () => number;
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
  let currentRect: CanvasRectLike = { ...(options.rect ?? PORTRAIT_MOBILE_RECT) };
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
      const recorded: RecordedTouchEvent = {
        type,
        bubbles: Boolean(obj['bubbles']),
        cancelable: Boolean(obj['cancelable']),
        target: obj['target'] ?? target,
        touches: snapshotTouchList(obj['touches']),
        targetTouches: snapshotTouchList(obj['targetTouches']),
        changedTouches: snapshotTouchList(obj['changedTouches']),
      };
      touchEvents.push(recorded);
      options.onTouchEvent?.(recorded);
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
      return { ...currentRect };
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

  type ResizeObserverCallback = (entries: readonly unknown[], observer: FakeResizeObserver) => void;
  interface ResizeObserverRecord {
    readonly callback: ResizeObserverCallback;
    readonly observer: FakeResizeObserver;
    observedTarget: unknown;
  }
  const activeResizeObservers = new Set<ResizeObserverRecord>();
  const windowEventListeners = new Map<string, Set<() => void>>();

  class FakeResizeObserver {
    private readonly record: ResizeObserverRecord;

    public constructor(callback: ResizeObserverCallback) {
      this.record = {
        callback,
        observer: this,
        observedTarget: null,
      };
    }

    public observe(target: unknown): void {
      this.record.observedTarget = target;
      activeResizeObservers.add(this.record);
    }

    public disconnect(): void {
      this.record.observedTarget = null;
      activeResizeObservers.delete(this.record);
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
    addEventListener: (type: string, listener: () => void) => void;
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
    addEventListener: (type: string, listener: () => void): void => {
      if (typeof type !== 'string' || typeof listener !== 'function') {
        return;
      }
      let listeners = windowEventListeners.get(type);
      if (!listeners) {
        listeners = new Set();
        windowEventListeners.set(type, listeners);
      }
      listeners.add(listener);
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
    get rect(): CanvasRectLike {
      return { ...currentRect };
    },
    touchEvents,
    mouseEvents,
    keyEvents,
    pointerEvents,
    notifications,
    setTelemetry: (snapshot: TelemetrySnapshot): void => {
      currentTelemetry = snapshot;
    },
    setRect: (nextRect: CanvasRectLike): void => {
      currentRect = { ...nextRect };
    },
    triggerResize: (): number => {
      const listeners = windowEventListeners.get('resize');
      if (!listeners) {
        return 0;
      }
      let invoked = 0;
      for (const listener of Array.from(listeners)) {
        listener();
        invoked += 1;
      }
      return invoked;
    },
    triggerResizeObserver: (): number => {
      let invoked = 0;
      for (const record of Array.from(activeResizeObservers)) {
        record.callback(
          [{ target: record.observedTarget, contentRect: { ...currentRect } }],
          record.observer,
        );
        invoked += 1;
      }
      return invoked;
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

interface PhaserPointerSlot {
  readonly id: 1 | 2 | 3;
  active: boolean;
  isDown: boolean;
  identifier: number;
  x: number;
  y: number;
}

interface PhaserTouchSlotAssignment {
  readonly eventType: string;
  readonly touchId: number;
  readonly pointerId: 1 | 2 | 3;
  readonly role: 'aim' | 'cool' | 'ui';
}

interface PhaserTouchConsumerTraceEntry {
  readonly eventType: string;
  readonly touchId: number;
  readonly pointerId: 1 | 2 | 3;
  readonly aimActive: boolean;
  readonly aimPointerId: number | null;
  readonly coolHeld: boolean;
  readonly coolPointerId: number | null;
  readonly uiCapturedPointerIds: readonly number[];
  readonly hasActiveTouchPointer: boolean;
  readonly lastAimPoint: { readonly x: number; readonly y: number };
  readonly fireInputBufferMs: number;
  readonly pointerDownLeft: boolean;
  readonly activeSlots: ReadonlyArray<{ readonly pointerId: 1 | 2 | 3; readonly touchId: number }>;
}

interface PhaserTouchConsumer {
  readonly tracker: TouchInputTracker;
  readonly slots: readonly PhaserPointerSlot[];
  readonly throttleActions: Array<'down' | 'up'>;
  readonly upgradePicks: number[];
  readonly slotAssignments: PhaserTouchSlotAssignment[];
  readonly trace: PhaserTouchConsumerTraceEntry[];
  readonly handleTouchEvent: (ev: RecordedTouchEvent) => void;
  readonly advanceSimTick: (dtMs?: number) => void;
  readonly setPhase: (phase: TelemetrySnapshot['phase'], upgradeChoicesCount?: number) => void;
  readonly getFireInputBufferMs: () => number;
  readonly isPointerDownLeft: () => boolean;
  readonly getDroppedTouchStarts: () => number;
  readonly isUiPointerActive: () => boolean;
}

function hitTestUpgradeCardLogical(lx: number, ly: number, choicesCount: number): number {
  if (lx < 48 || lx > 48 + 444 || choicesCount <= 0) {
    return -1;
  }
  const layout =
    choicesCount >= 4
      ? MOBILE_TOUCH_LAYOUT.upgradeCardCompact
      : MOBILE_TOUCH_LAYOUT.upgradeCardStandard;
  for (let i = 0; i < choicesCount; i += 1) {
    const top = layout.startY + i * (layout.cardH + layout.gap);
    if (ly >= top && ly <= top + layout.cardH) {
      return i;
    }
  }
  return -1;
}

/**
 * [R67-3] Mirrors Phaser 3 `InputManager.js:569-583` free-slot allocation across `pointers[1..3]`
 * and routes events into the real `TouchInputTracker` + `AshtideScene.ts` `fireInputBufferMs` /
 * throttle / upgrade tap state machine.
 */
function createPhaserTouchConsumer(
  getRect: () => CanvasRectLike,
): PhaserTouchConsumer {
  const FIRE_INPUT_BUFFER_MS = 120;
  const tracker = new TouchInputTracker({ initialTouchMode: true });
  const slots: [PhaserPointerSlot, PhaserPointerSlot, PhaserPointerSlot] = [
    { id: 1, active: false, isDown: false, identifier: -1, x: 0, y: 0 },
    { id: 2, active: false, isDown: false, identifier: -1, x: 0, y: 0 },
    { id: 3, active: false, isDown: false, identifier: -1, x: 0, y: 0 },
  ];

  let phase: TelemetrySnapshot['phase'] = 'combat';
  let upgradeChoicesCount = 0;
  let nowMs = 1000;
  let fireInputBufferMs = 0;
  let pointerDownLeft = false;
  let droppedTouchStarts = 0;

  let pendingThrottleTap: {
    readonly pointerId: 1 | 2 | 3;
    readonly dir: 'down' | 'up';
    readonly downX: number;
    readonly downY: number;
  } | null = null;
  let pendingUpgradeTap: {
    readonly pointerId: 1 | 2 | 3;
    readonly cardIdx: number;
    readonly downX: number;
    readonly downY: number;
  } | null = null;

  const throttleActions: Array<'down' | 'up'> = [];
  const upgradePicks: number[] = [];
  const slotAssignments: PhaserTouchSlotAssignment[] = [];
  const trace: PhaserTouchConsumerTraceEntry[] = [];

  const getUiCapturedIds = (): number[] => {
    const ids: number[] = [];
    for (let i = 0; i < slots.length; i += 1) {
      const pid = slots[i]!.id;
      if (tracker.isUiPointerCaptured(pid)) {
        ids.push(pid);
      }
    }
    return ids;
  };

  const pushTrace = (eventType: string, touchId: number, pointerId: 1 | 2 | 3): void => {
    const activeSlots: Array<{ readonly pointerId: 1 | 2 | 3; readonly touchId: number }> = [];
    for (let i = 0; i < slots.length; i += 1) {
      const s = slots[i]!;
      if (s.active) {
        activeSlots.push({ pointerId: s.id, touchId: s.identifier });
      }
    }
    trace.push({
      eventType,
      touchId,
      pointerId,
      aimActive: tracker.isAimPointerActive(),
      aimPointerId: tracker.getAimPointerId(),
      coolHeld: tracker.isCoolPadHeld(),
      coolPointerId: tracker.getCoolPointerId(),
      uiCapturedPointerIds: getUiCapturedIds(),
      hasActiveTouchPointer: tracker.hasActiveTouchPointer(),
      lastAimPoint: tracker.getLastAimPoint(),
      fireInputBufferMs,
      pointerDownLeft,
      activeSlots,
    });
  };

  const handlePointerDown = (pointerId: 1 | 2 | 3, touchId: number, lx: number, ly: number): void => {
    if (phase === 'upgrade') {
      tracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch: true, role: 'ui', nowMs });
      pointerDownLeft = false;
      fireInputBufferMs = 0;
      const cardIdx = hitTestUpgradeCardLogical(lx, ly, upgradeChoicesCount);
      if (cardIdx !== -1 && pendingUpgradeTap === null) {
        pendingUpgradeTap = { pointerId, cardIdx, downX: lx, downY: ly };
      }
      slotAssignments.push({ eventType: 'touchstart', touchId, pointerId, role: 'ui' });
      return;
    }

    if (phase !== 'combat') {
      tracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch: true, role: 'ui', nowMs });
      if (!tracker.isAimPointerActive()) {
        pointerDownLeft = false;
        fireInputBufferMs = 0;
      }
      slotAssignments.push({ eventType: 'touchstart', touchId, pointerId, role: 'ui' });
      return;
    }

    if (isInBottomBarBand(ly)) {
      tracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch: true, role: 'ui', nowMs });
      const throttleHit = hitTestTouchThrottleControl(
        lx,
        ly,
        DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        true,
        TOUCH_AUDIO_PILL_LEFT_X,
      );
      if (throttleHit !== null && (pendingThrottleTap === null || pendingThrottleTap.pointerId === pointerId)) {
        pendingThrottleTap = { pointerId, dir: throttleHit, downX: lx, downY: ly };
      }
      if (!tracker.isAimPointerActive()) {
        pointerDownLeft = false;
        fireInputBufferMs = 0;
      }
      slotAssignments.push({ eventType: 'touchstart', touchId, pointerId, role: 'ui' });
      return;
    }

    if (ly < 66) {
      tracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch: true, role: 'ui', nowMs });
      if (!tracker.isAimPointerActive()) {
        pointerDownLeft = false;
        fireInputBufferMs = 0;
      }
      slotAssignments.push({ eventType: 'touchstart', touchId, pointerId, role: 'ui' });
      return;
    }

    if (hitTestTouchCoolPad(lx, ly, true)) {
      tracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch: true, role: 'cool', nowMs });
      // Mirrors AshtideScene.ts:14413 (`this.leftClickBuffered = false`) -> immediately clears fireInputBufferMs
      fireInputBufferMs = 0;
      slotAssignments.push({ eventType: 'touchstart', touchId, pointerId, role: 'cool' });
      return;
    }

    if (ly > 850) {
      tracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch: true, role: 'ui', nowMs });
      if (!tracker.isAimPointerActive()) {
        pointerDownLeft = false;
        fireInputBufferMs = 0;
      }
      slotAssignments.push({ eventType: 'touchstart', touchId, pointerId, role: 'ui' });
      return;
    }

    tracker.onPointerDown({ pointerId, x: lx, y: ly, wasTouch: true, role: 'aim', nowMs });
    pointerDownLeft = true;
    // Mirrors AshtideScene.ts:14452-14477: sets 120ms fireInputBufferMs unless cool pad is already held
    if (tracker.isCoolPadHeld()) {
      fireInputBufferMs = 0;
    } else {
      fireInputBufferMs = FIRE_INPUT_BUFFER_MS;
    }
    slotAssignments.push({ eventType: 'touchstart', touchId, pointerId, role: 'aim' });
  };

  const handlePointerUp = (
    pointerId: 1 | 2 | 3,
    lx: number,
    ly: number,
    canceled: boolean,
  ): void => {
    const wasSuppressed = tracker.isPointerSuppressed(pointerId);
    if (pendingUpgradeTap !== null && pendingUpgradeTap.pointerId === pointerId) {
      const pending = pendingUpgradeTap;
      pendingUpgradeTap = null;
      if (
        !canceled &&
        !wasSuppressed &&
        phase === 'upgrade' &&
        isTouchTapWithinThreshold(pending.downX, pending.downY, lx, ly) &&
        hitTestUpgradeCardLogical(lx, ly, upgradeChoicesCount) === pending.cardIdx
      ) {
        upgradePicks.push(pending.cardIdx);
      }
    }
    if (pendingThrottleTap !== null && pendingThrottleTap.pointerId === pointerId) {
      const pending = pendingThrottleTap;
      pendingThrottleTap = null;
      if (
        !canceled &&
        !wasSuppressed &&
        (phase === 'combat' || phase === 'intermission') &&
        isTouchTapWithinThreshold(pending.downX, pending.downY, lx, ly) &&
        hitTestTouchThrottleControl(
          lx,
          ly,
          DEFAULT_THROTTLE_CONTROLS_LAYOUT,
          true,
          TOUCH_AUDIO_PILL_LEFT_X,
        ) === pending.dir
      ) {
        throttleActions.push(pending.dir);
      }
    }
    if (canceled) {
      tracker.onPointerCancel(pointerId, nowMs);
    } else {
      tracker.onPointerUp(pointerId, nowMs);
    }
    if (tracker.isAimPointerActive()) {
      pointerDownLeft = true;
    } else {
      // Mirrors AshtideScene.ts:14794-14801: normal touchend clears pointerDownLeft but NOT fireInputBufferMs
      pointerDownLeft = false;
      if (canceled) {
        fireInputBufferMs = 0;
      }
    }
  };

  return {
    tracker,
    slots,
    throttleActions,
    upgradePicks,
    slotAssignments,
    trace,
    handleTouchEvent: (ev: RecordedTouchEvent): void => {
      const rect = getRect();
      for (let c = 0; c < ev.changedTouches.length; c += 1) {
        const changed = ev.changedTouches[c]!;
        const logical = clientToSim(rect, changed.clientX, changed.clientY);
        if (ev.type === 'touchstart') {
          let allocated: PhaserPointerSlot | null = null;
          for (let i = 0; i < slots.length; i += 1) {
            const slot = slots[i]!;
            if (!slot.active) {
              slot.active = true;
              slot.isDown = true;
              slot.identifier = changed.identifier;
              slot.x = logical.x;
              slot.y = logical.y;
              allocated = slot;
              break;
            }
          }
          if (allocated === null) {
            droppedTouchStarts += 1;
            continue;
          }
          handlePointerDown(allocated.id, changed.identifier, logical.x, logical.y);
          pushTrace(ev.type, changed.identifier, allocated.id);
        } else if (ev.type === 'touchmove') {
          for (let i = 0; i < slots.length; i += 1) {
            const slot = slots[i]!;
            if (slot.active && slot.identifier === changed.identifier) {
              slot.x = logical.x;
              slot.y = logical.y;
              tracker.onPointerMove({
                pointerId: slot.id,
                x: logical.x,
                y: logical.y,
                isDown: true,
                wasTouch: true,
                nowMs,
              });
              pushTrace(ev.type, changed.identifier, slot.id);
              break;
            }
          }
        } else if (ev.type === 'touchend' || ev.type === 'touchcancel') {
          for (let i = 0; i < slots.length; i += 1) {
            const slot = slots[i]!;
            if (slot.active && slot.identifier === changed.identifier) {
              slot.active = false;
              slot.isDown = false;
              slot.identifier = -1;
              slot.x = logical.x;
              slot.y = logical.y;
              handlePointerUp(slot.id, logical.x, logical.y, ev.type === 'touchcancel');
              pushTrace(ev.type, changed.identifier, slot.id);
              break;
            }
          }
        }
      }
    },
    advanceSimTick: (dtMs = 1000 / 60): void => {
      nowMs += dtMs;
      if (phase !== 'combat' || tracker.isCoolPadHeld()) {
        fireInputBufferMs = 0;
      } else if (fireInputBufferMs > 0) {
        fireInputBufferMs = Math.max(0, fireInputBufferMs - dtMs);
      }
    },
    setPhase: (nextPhase: TelemetrySnapshot['phase'], nextUpgradeChoicesCount = 0): void => {
      phase = nextPhase;
      upgradeChoicesCount = nextUpgradeChoicesCount;
      if (nextPhase === 'upgrade' || nextPhase === 'victory' || nextPhase === 'defeat') {
        tracker.beginModalSession(nowMs);
        fireInputBufferMs = 0;
        pointerDownLeft = false;
        pendingThrottleTap = null;
        pendingUpgradeTap = null;
      }
    },
    getFireInputBufferMs: () => fireInputBufferMs,
    isPointerDownLeft: () => pointerDownLeft,
    getDroppedTouchStarts: () => droppedTouchStarts,
    isUiPointerActive: () => getUiCapturedIds().length > 0,
  };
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
          method: 'Emulation.setEmulatedMedia',
          params: {
            features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
          },
        },
        {
          method: 'Emulation.setTouchEmulationEnabled',
          params: { enabled: true, maxTouchPoints: 5 },
        },
        {
          method: 'Emulation.setUserAgentOverride',
          params: {
            userAgent: PLAYTEST_MOBILE_USER_AGENT,
            platform: PLAYTEST_MOBILE_PLATFORM,
          },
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
      // [R78-5] Within <=8 sim ticks of AIM_ID=1 press, COOL_ID=2 is held across Frame 6 (not a 0ms macro)
      expect(invulnReleaseEvs[invulnReleaseEvs.length - 1]!.touches.map((t) => t.identifier)).toEqual([2]);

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

      // Also verify dumb policy releases AIM_ID=1 on empty road (no blind firing) and lifts >=1-frame flush COOL_ID=2 on next frame
      const dumbScript = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
      );
      const dumbSandbox = createTouchHarnessSandbox(dumbScript, { rect: PORTRAIT_MOBILE_RECT });
      dumbSandbox.setTelemetry(makeTelemetry({ tick: 1, ashers: [makeAsher({ id: 76, simY: 360 })] }));
      bootPastInitialWarmupPause(dumbSandbox, makeTelemetry({ tick: 2, ashers: [] }));
      const beforeDumbEmpty = dumbSandbox.touchEvents.length;
      bootAndAdvanceFrame(dumbSandbox, makeTelemetry({ tick: 3, ashers: [] }));
      const dumbEmptyEvs = dumbSandbox.touchEvents.slice(beforeDumbEmpty);
      expect(dumbEmptyEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
        ['touchend', 1],
        ['touchstart', 2],
      ]);
      expect(dumbEmptyEvs[dumbEmptyEvs.length - 1]!.touches.map((t) => t.identifier)).toEqual([2]);
      const beforeDumbRelease = dumbSandbox.touchEvents.length;
      bootAndAdvanceFrame(dumbSandbox);
      const dumbReleaseEvs = dumbSandbox.touchEvents.slice(beforeDumbRelease);
      expect(dumbReleaseEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
        ['touchend', 2],
      ]);
      expect(dumbReleaseEvs[dumbReleaseEvs.length - 1]!.touches).toHaveLength(0);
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

  describe('4. [R67-2/3/4] Mobile fire-buffer flush, real TouchInputTracker + Phaser slot parity, ResizeObserver/resize cache invalidation, and mobile runner defaults', () => {
    it('[R67-4] normalizeRunOptions defaults to 390x844@3x when mobile: true, respects explicit overrides, and keeps 1280x720@1x on desktop', () => {
      const mobileDefaults = normalizeRunOptions({ mobile: true });
      expect(mobileDefaults.mobile).toBe(true);
      expect(mobileDefaults.viewportWidth).toBe(390);
      expect(mobileDefaults.viewportHeight).toBe(844);
      expect(mobileDefaults.dpr).toBe(3);

      const mobileExplicit = normalizeRunOptions({
        mobile: true,
        viewportWidth: 414,
        viewportHeight: 896,
        dpr: 2,
      });
      expect(mobileExplicit.mobile).toBe(true);
      expect(mobileExplicit.viewportWidth).toBe(414);
      expect(mobileExplicit.viewportHeight).toBe(896);
      expect(mobileExplicit.dpr).toBe(2);

      const mobilePartialOverride = normalizeRunOptions({
        mobile: true,
        viewportWidth: 414,
      });
      expect(mobilePartialOverride.mobile).toBe(true);
      expect(mobilePartialOverride.viewportWidth).toBe(414);
      expect(mobilePartialOverride.viewportHeight).toBe(844);
      expect(mobilePartialOverride.dpr).toBe(3);

      const mobilePartialHeightOverride = normalizeRunOptions({
        mobile: true,
        viewportHeight: 896,
      });
      expect(mobilePartialHeightOverride.mobile).toBe(true);
      expect(mobilePartialHeightOverride.viewportWidth).toBe(390);
      expect(mobilePartialHeightOverride.viewportHeight).toBe(896);
      expect(mobilePartialHeightOverride.dpr).toBe(3);

      const mobilePartialDprOverride = normalizeRunOptions({
        mobile: true,
        dpr: 2,
      });
      expect(mobilePartialDprOverride.mobile).toBe(true);
      expect(mobilePartialDprOverride.viewportWidth).toBe(390);
      expect(mobilePartialDprOverride.viewportHeight).toBe(844);
      expect(mobilePartialDprOverride.dpr).toBe(2);

      const mobileInvalidOverrides = normalizeRunOptions({
        mobile: true,
        viewportWidth: 0,
        viewportHeight: Number.NaN,
        dpr: -1,
      });
      expect(mobileInvalidOverrides.mobile).toBe(true);
      expect(mobileInvalidOverrides.viewportWidth).toBe(390);
      expect(mobileInvalidOverrides.viewportHeight).toBe(844);
      expect(mobileInvalidOverrides.dpr).toBe(3);

      const mobileOutOfRangeOverrides = normalizeRunOptions({
        mobile: true,
        viewportWidth: 390.5,
        viewportHeight: 99999,
        dpr: Number.POSITIVE_INFINITY,
      });
      expect(mobileOutOfRangeOverrides.mobile).toBe(true);
      expect(mobileOutOfRangeOverrides.viewportWidth).toBe(390);
      expect(mobileOutOfRangeOverrides.viewportHeight).toBe(844);
      expect(mobileOutOfRangeOverrides.dpr).toBe(3);

      const desktopExplicit = normalizeRunOptions({ mobile: false });
      expect(desktopExplicit.mobile).toBe(false);
      expect(desktopExplicit.viewportWidth).toBe(1280);
      expect(desktopExplicit.viewportHeight).toBe(720);
      expect(desktopExplicit.dpr).toBe(1);

      const desktopDefault = normalizeRunOptions();
      expect(desktopDefault.mobile).toBe(false);
      expect(desktopDefault.viewportWidth).toBe(1280);
      expect(desktopDefault.viewportHeight).toBe(720);
      expect(desktopDefault.dpr).toBe(1);
    });

    it('[R67-2] flushes residual 120ms fireInputBufferMs via COOL_ID=2 tap when AIM_ID=1 lifts on empty road within <=8 sim ticks, skips cool tap after >8 ticks, and resets across phase switches', () => {
      // Sub-case 1: Fast empty-road lift (delta = 1 <= 8) flushes residual fireInputBufferMs immediately
      {
        const script = buildBrowserHarnessScript(
          createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
        );
        const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
        const sandbox = createTouchHarnessSandbox(script, {
          rect: PORTRAIT_MOBILE_RECT,
          onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
        });

        const targetSnap = makeTelemetry({ tick: 1, ashers: [makeAsher({ id: 201, simX: 270, simY: 360 })] });
        const emptySnap = makeTelemetry({ tick: 2, ashers: [] });
        sandbox.setTelemetry(targetSnap);

        // Frame 1 (renderedFrames=0): touchstart(AIM_ID=1) sets fireInputBufferMs=120, step decays 1 tick -> 103.33ms
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(emptySnap);
        });
        sandbox.pumpOneNativeRaf();
        sandbox.resumeFromPause();
        sandbox.pumpOneNativeRaf();
        expect(consumer.getFireInputBufferMs()).toBeGreaterThan(90);
        expect(consumer.tracker.isAimPointerActive()).toBe(true);

        // Frame 2 (renderedFrames=1, delta=1<=8): empty road lifts AIM_ID=1 and holds COOL_ID=2 across >=1 frame to flush buffer ([R78-5])
        const beforeLift = sandbox.touchEvents.length;
        let bufferAtStepStart = -1;
        sandbox.registerGameRaf(() => {
          bufferAtStepStart = consumer.getFireInputBufferMs();
          consumer.advanceSimTick();
          sandbox.setTelemetry(makeTelemetry({ tick: 3, ashers: [] }));
        });
        sandbox.pumpOneNativeRaf();

        const liftEvs = sandbox.touchEvents.slice(beforeLift);
        expect(liftEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
          ['touchend', 1],
          ['touchstart', 2],
        ]);
        expect(liftEvs[0]!.touches).toEqual([]);
        expect(liftEvs[0]!.targetTouches).toEqual([]);
        expect(liftEvs[1]!.touches.map((t) => t.identifier)).toEqual([2]);
        expect(liftEvs[1]!.targetTouches.map((t) => t.identifier)).toEqual([2]);
        const coolTapPt = clientToSim(
          PORTRAIT_MOBILE_RECT,
          liftEvs[1]!.changedTouches[0]!.clientX,
          liftEvs[1]!.changedTouches[0]!.clientY,
        );
        expect(coolTapPt.x).toBeCloseTo(473, 3);
        expect(coolTapPt.y).toBeCloseTo(875, 3);
        expect(bufferAtStepStart).toBe(0);
        expect(consumer.getFireInputBufferMs()).toBe(0);
        expect(consumer.isPointerDownLeft()).toBe(false);
        expect(consumer.tracker.isAimPointerActive()).toBe(false);
        expect(consumer.tracker.isCoolPadHeld()).toBe(true);
        expect(consumer.tracker.hasActiveTouchPointer()).toBe(true);

        // Frame 3: releases COOL_ID=2 cleanly on subsequent rAF (>=1 frame hold)
        const beforeCoolRelease = sandbox.touchEvents.length;
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
        });
        sandbox.pumpOneNativeRaf();

        const releaseEvs = sandbox.touchEvents.slice(beforeCoolRelease);
        expect(releaseEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
          ['touchend', 2],
        ]);
        expect(releaseEvs[0]!.touches).toEqual([]);
        expect(releaseEvs[0]!.targetTouches).toEqual([]);
        expect(consumer.getFireInputBufferMs()).toBe(0);
        expect(consumer.tracker.isCoolPadHeld()).toBe(false);
        expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
      }

      // Sub-case 2: Exact boundary delta = 8 (<= 8) still flushes via COOL_ID=2 tap
      {
        const script = buildBrowserHarnessScript(
          createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
        );
        const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
        const sandbox = createTouchHarnessSandbox(script, {
          rect: PORTRAIT_MOBILE_RECT,
          onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
        });
        const enemySnap = (tick: number) =>
          makeTelemetry({ tick, ashers: [makeAsher({ id: 202, simX: 270, simY: 360 })] });

        sandbox.setTelemetry(enemySnap(1));
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(enemySnap(2));
        });
        sandbox.pumpOneNativeRaf();
        sandbox.resumeFromPause();
        sandbox.pumpOneNativeRaf(); // renderedFrames becomes 1 (started at 0)

        // Frames 2..8 (renderedFrames=1..7 -> ends at 8); Frame 8 produces empty road for Frame 9 (renderedFrames=8, delta=8)
        for (let f = 2; f <= 8; f += 1) {
          const nextSnap = f === 8 ? makeTelemetry({ tick: f + 1, ashers: [] }) : enemySnap(f + 1);
          sandbox.registerGameRaf(() => {
            consumer.advanceSimTick();
            sandbox.setTelemetry(nextSnap);
          });
          sandbox.pumpOneNativeRaf();
        }

        const beforeBoundaryLift = sandbox.touchEvents.length;
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(makeTelemetry({ tick: 10, ashers: [] }));
        });
        sandbox.pumpOneNativeRaf();

        const boundaryEvs = sandbox.touchEvents.slice(beforeBoundaryLift);
        expect(boundaryEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
          ['touchend', 1],
          ['touchstart', 2],
        ]);
        expect(consumer.getFireInputBufferMs()).toBe(0);
        expect(consumer.tracker.isCoolPadHeld()).toBe(true);

        const beforeBoundaryRelease = sandbox.touchEvents.length;
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
        });
        sandbox.pumpOneNativeRaf();
        expect(
          sandbox.touchEvents
            .slice(beforeBoundaryRelease)
            .map((e) => [e.type, e.changedTouches[0]?.identifier]),
        ).toEqual([['touchend', 2]]);
        expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
      }

      // Sub-case 3: Past window delta = 9 (> 8) emits ONLY touchend(AIM_ID=1) with zero extra COOL_ID=2 tap
      {
        const script = buildBrowserHarnessScript(
          createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
        );
        const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
        const sandbox = createTouchHarnessSandbox(script, {
          rect: PORTRAIT_MOBILE_RECT,
          onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
        });
        const enemySnap = (tick: number) =>
          makeTelemetry({ tick, ashers: [makeAsher({ id: 203, simX: 270, simY: 360 })] });

        sandbox.setTelemetry(enemySnap(1));
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(enemySnap(2));
        });
        sandbox.pumpOneNativeRaf();
        sandbox.resumeFromPause();
        sandbox.pumpOneNativeRaf(); // renderedFrames=1

        // Frames 2..9 (renderedFrames=1..8 -> ends at 9); Frame 9 produces empty road for Frame 10 (renderedFrames=9, delta=9)
        for (let f = 2; f <= 9; f += 1) {
          const nextSnap = f === 9 ? makeTelemetry({ tick: f + 1, ashers: [] }) : enemySnap(f + 1);
          sandbox.registerGameRaf(() => {
            consumer.advanceSimTick();
            sandbox.setTelemetry(nextSnap);
          });
          sandbox.pumpOneNativeRaf();
        }
        // Buffer has already decayed naturally to 0 across 9 ticks (150ms > 120ms)
        expect(consumer.getFireInputBufferMs()).toBe(0);

        const beforeLateLift = sandbox.touchEvents.length;
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
        });
        sandbox.pumpOneNativeRaf();

        const lateEvs = sandbox.touchEvents.slice(beforeLateLift);
        expect(lateEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
          ['touchend', 1],
        ]);
        expect(lateEvs.some((e) => e.changedTouches[0]?.identifier === 2)).toBe(false);
        expect(consumer.getFireInputBufferMs()).toBe(0);

        // Sub-case 4: Phase switch (intermission) resets aimTouchStartSimTick=-1 and aimTouchStartRenderedFrame=-1; subsequent fresh aim + fast empty road flushes cleanly
        const combatAgainSnap = enemySnap(20);
        sandbox.registerGameRaf(() => {
          consumer.setPhase('intermission');
          consumer.advanceSimTick();
          sandbox.setTelemetry(makeTelemetry({ tick: 19, phase: 'intermission', ashers: [] }));
        });
        sandbox.pumpOneNativeRaf();
        sandbox.registerGameRaf(() => {
          consumer.setPhase('combat');
          consumer.advanceSimTick();
          sandbox.setTelemetry(combatAgainSnap);
        });
        sandbox.pumpOneNativeRaf();

        // Fresh touchstart(AIM_ID=1) on combat resume -> clears 2 frames later (delta=2<=8)
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(enemySnap(21));
        });
        sandbox.pumpOneNativeRaf();
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(makeTelemetry({ tick: 22, ashers: [] }));
        });
        sandbox.pumpOneNativeRaf();

        const beforeRearmedFlush = sandbox.touchEvents.length;
        let bufferAfterRearmedFlush = -1;
        sandbox.registerGameRaf(() => {
          bufferAfterRearmedFlush = consumer.getFireInputBufferMs();
          consumer.advanceSimTick();
          sandbox.setTelemetry(makeTelemetry({ tick: 23, ashers: [] }));
        });
        sandbox.pumpOneNativeRaf();

        const rearmedEvs = sandbox.touchEvents.slice(beforeRearmedFlush);
        expect(rearmedEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
          ['touchend', 1],
          ['touchstart', 2],
        ]);
        expect(bufferAfterRearmedFlush).toBe(0);
        expect(consumer.tracker.isCoolPadHeld()).toBe(true);

        const beforeRearmedRelease = sandbox.touchEvents.length;
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
        });
        sandbox.pumpOneNativeRaf();
        expect(
          sandbox.touchEvents
            .slice(beforeRearmedRelease)
            .map((e) => [e.type, e.changedTouches[0]?.identifier]),
        ).toEqual([['touchend', 2]]);
        expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
      }

      // Sub-case 5: If COOL_ID=2 is already held when road empties within <=8 frames, no duplicate COOL_ID=2 tap is emitted
      {
        const script = buildBrowserHarnessScript(
          createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
        );
        const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
        const sandbox = createTouchHarnessSandbox(script, {
          rect: PORTRAIT_MOBILE_RECT,
          onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
        });
        const hotTurret = (heat: number) => ({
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
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 10,
            ashers: [makeAsher({ id: 205, simX: 270, simY: 420 })],
            turret: hotTurret(96),
          }),
        );
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(makeTelemetry({ tick: 11, ashers: [], turret: hotTurret(92) }));
        });
        sandbox.pumpOneNativeRaf();
        sandbox.resumeFromPause();
        sandbox.pumpOneNativeRaf();

        const beforeHotEmpty = sandbox.touchEvents.length;
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
        });
        sandbox.pumpOneNativeRaf();

        const hotEmptyEvs = sandbox.touchEvents.slice(beforeHotEmpty);
        expect(hotEmptyEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
          ['touchend', 1],
        ]);
        expect(consumer.tracker.isCoolPadHeld()).toBe(true);
        expect(consumer.tracker.isAimPointerActive()).toBe(false);
        expect(consumer.getFireInputBufferMs()).toBe(0);
        expect(consumer.getDroppedTouchStarts()).toBe(0);
      }
    });

    it('[R67-2] hitstop freeze: still flushes residual fireInputBufferMs via COOL_ID=2 tap when deltaTick=4<=8 even after 6 frozen frames (deltaRenderedFrames=10>8)', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true }),
      );
      const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
      const sandbox = createTouchHarnessSandbox(script, {
        rect: PORTRAIT_MOBILE_RECT,
        onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
      });
      const enemySnap = (tick: number, hitstopMs = 0) =>
        makeTelemetry({
          tick,
          hitstopMs,
          ashers: [makeAsher({ id: 210, simX: 270, simY: 360 })],
        });

      // Frame 1 (renderedFrames=0, tick=1): AIM_ID=1 touchstart sets fireInputBufferMs=120; 1 active sim tick -> tick=2
      sandbox.setTelemetry(enemySnap(1));
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(enemySnap(2));
      });
      sandbox.pumpOneNativeRaf();
      sandbox.resumeFromPause();
      sandbox.pumpOneNativeRaf();

      // Frames 2..4 (3 more active ticks): tick advances 2 -> 3 -> 4 -> 5, renderedFrames reaches 4
      for (let nextTick = 3; nextTick <= 5; nextTick += 1) {
        const hitstopAtEnd = nextTick === 5 ? 100 : 0;
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
          sandbox.setTelemetry(enemySnap(nextTick, hitstopAtEnd));
        });
        sandbox.pumpOneNativeRaf();
      }
      // After 4 active ticks (66.67ms), fireInputBufferMs still holds ~53.33ms
      expect(consumer.getFireInputBufferMs()).toBeGreaterThan(50);

      // Frames 5..10 (6 hitstop-frozen rendered frames): t.tick stays frozen at 5 and fireInputBufferMs does NOT decay
      // (mirrors AshtideScene.ts:9657-9663,9744-9746); renderedFrames advances 4 -> 10 (> 8).
      for (let frozenIdx = 1; frozenIdx <= 6; frozenIdx += 1) {
        const nextSnap =
          frozenIdx === 6
            ? makeTelemetry({ tick: 5, hitstopMs: 0, ashers: [] })
            : enemySnap(5, Math.max(0, 100 - frozenIdx * 16.67));
        sandbox.registerGameRaf(() => {
          sandbox.setTelemetry(nextSnap);
        });
        sandbox.pumpOneNativeRaf();
      }
      expect(consumer.getFireInputBufferMs()).toBeGreaterThan(50);

      // Frame 11 (renderedFrames=10, deltaRenderedFrames=10>8, but deltaTick=5-1=4<=8):
      // Empty road lifts AIM_ID=1 and MUST still flush non-zero fireInputBufferMs via >=1-frame COOL_ID=2 hold.
      const beforeHitstopLift = sandbox.touchEvents.length;
      let bufferAtStepStart = -1;
      sandbox.registerGameRaf(() => {
        bufferAtStepStart = consumer.getFireInputBufferMs();
        consumer.advanceSimTick();
        sandbox.setTelemetry(makeTelemetry({ tick: 6, hitstopMs: 0, ashers: [] }));
      });
      sandbox.pumpOneNativeRaf();

      const hitstopLiftEvs = sandbox.touchEvents.slice(beforeHitstopLift);
      expect(hitstopLiftEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
        ['touchend', 1],
        ['touchstart', 2],
      ]);
      expect(bufferAtStepStart).toBe(0);
      expect(consumer.getFireInputBufferMs()).toBe(0);
      expect(consumer.tracker.isCoolPadHeld()).toBe(true);

      // Frame 12: releases COOL_ID=2 cleanly on subsequent rAF
      const beforeHitstopRelease = sandbox.touchEvents.length;
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
      });
      sandbox.pumpOneNativeRaf();
      expect(
        sandbox.touchEvents
          .slice(beforeHitstopRelease)
          .map((e) => [e.type, e.changedTouches[0]?.identifier]),
      ).toEqual([['touchend', 2]]);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
    });

    it('[R67-2] ticksPerFrame=3: skips redundant COOL_ID=2 flush tap when deltaTick=12>8 even though deltaRenderedFrames=4<=8', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({
          turretId: 'ashlance',
          policy: 'dumb',
          mobile: true,
          ticksPerFrame: 3,
        }),
      );
      const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
      const sandbox = createTouchHarnessSandbox(script, {
        rect: PORTRAIT_MOBILE_RECT,
        onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
      });
      const enemySnap = (tick: number) =>
        makeTelemetry({ tick, ashers: [makeAsher({ id: 211, simX: 270, simY: 360 })] });

      // Frame 1 (renderedFrames=0, tick=1): touchstart(AIM_ID=1), step runs 3 active ticks -> tick=4
      sandbox.setTelemetry(enemySnap(1));
      sandbox.registerGameRaf(() => {
        for (let k = 0; k < 3; k += 1) {
          consumer.advanceSimTick();
        }
        sandbox.setTelemetry(enemySnap(4));
      });
      sandbox.pumpOneNativeRaf();
      sandbox.resumeFromPause();
      sandbox.pumpOneNativeRaf();

      // Frames 2..4 (3 ticks/frame): tick advances 4 -> 7 -> 10 -> 13; renderedFrames advances 1 -> 4
      for (let frameIdx = 2; frameIdx <= 4; frameIdx += 1) {
        const nextTick = 1 + frameIdx * 3;
        const nextSnap =
          frameIdx === 4 ? makeTelemetry({ tick: nextTick, ashers: [] }) : enemySnap(nextTick);
        sandbox.registerGameRaf(() => {
          for (let k = 0; k < 3; k += 1) {
            consumer.advanceSimTick();
          }
          sandbox.setTelemetry(nextSnap);
        });
        sandbox.pumpOneNativeRaf();
      }
      // 12 sim ticks (200ms > 120ms) already decayed fireInputBufferMs naturally to 0
      expect(consumer.getFireInputBufferMs()).toBe(0);

      // Frame 5 (renderedFrames=4 -> deltaRenderedFrames=4<=8, tick=13 -> deltaTick=12>8):
      // Must emit ONLY touchend(AIM_ID=1) with 0 COOL_ID=2 flush taps.
      const beforeTpf3Lift = sandbox.touchEvents.length;
      sandbox.registerGameRaf(() => {
        for (let k = 0; k < 3; k += 1) {
          consumer.advanceSimTick();
        }
      });
      sandbox.pumpOneNativeRaf();

      const tpf3LiftEvs = sandbox.touchEvents.slice(beforeTpf3Lift);
      expect(tpf3LiftEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
        ['touchend', 1],
      ]);
      expect(tpf3LiftEvs.some((e) => e.changedTouches[0]?.identifier === 2)).toBe(false);
      expect(consumer.getFireInputBufferMs()).toBe(0);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
    });

    it('[R67-2] pre-pressed COOL_ID=2 suppresses flush window even when COOL_ID=2 lifts before <=8-tick empty-road AIM_ID=1 lift', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
      );
      const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
      const sandbox = createTouchHarnessSandbox(script, {
        rect: PORTRAIT_MOBILE_RECT,
        onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
      });
      const makeTurret = (heat: number, throttleTier = 1) => ({
        id: 'ashrain',
        shotsFired: 10,
        heat,
        maxHeat: 100,
        overheated: false,
        throttleTier,
        throttleLabel: throttleTier === 0 ? '省热' : '标准',
        inRedlineZone: false,
        redlineDamageBonus: 0,
      });

      // Frame 1 (tick=10): high heat -> COOL_ID=2 presses strictly before AIM_ID=1, so fireInputBufferMs=0
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [makeAsher({ id: 219, simX: 270, simY: 420 })],
          turret: makeTurret(96, 0),
        }),
      );
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 11,
            ashers: [makeAsher({ id: 219, simX: 270, simY: 430 })],
            turret: makeTurret(15, 1),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();
      sandbox.resumeFromPause();
      sandbox.pumpOneNativeRaf();
      expect(consumer.tracker.isCoolPadHeld()).toBe(true);
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.getFireInputBufferMs()).toBe(0);

      // Frame 2 (tick=11): cooled -> COOL_ID=2 lifts while AIM_ID=1 stays held
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 12,
            ashers: [],
            turret: makeTurret(15, 1),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.getFireInputBufferMs()).toBe(0);

      // Frame 3 (tick=12, deltaTick=2<=8): empty road lifts AIM_ID=1 -> MUST emit 0 redundant COOL_ID=2 flush taps
      const beforePrePressedLift = sandbox.touchEvents.length;
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
      });
      sandbox.pumpOneNativeRaf();

      const prePressedLiftEvs = sandbox.touchEvents.slice(beforePrePressedLift);
      expect(prePressedLiftEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
        ['touchend', 1],
      ]);
      expect(prePressedLiftEvs.some((e) => e.changedTouches[0]?.identifier === 2)).toBe(false);
      expect(consumer.getFireInputBufferMs()).toBe(0);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
    });

    it('[R67-2] mid-hold COOL_ID=2 suppression clears flush window (0 extra COOL_ID=2 taps on <=8-tick empty-road lift) and fresh AIM_ID=1 re-arms flush', () => {
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
      );
      const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
      const sandbox = createTouchHarnessSandbox(script, {
        rect: PORTRAIT_MOBILE_RECT,
        onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
      });
      const makeTurret = (heat: number, throttleTier = 1) => ({
        id: 'ashrain',
        shotsFired: 10,
        heat,
        maxHeat: 100,
        overheated: false,
        throttleTier,
        throttleLabel: throttleTier === 0 ? '省热' : '标准',
        inRedlineZone: false,
        redlineDamageBonus: 0,
      });

      // Frame 1 (tick=10): cool turret -> AIM_ID=1 presses WITHOUT COOL_ID=2 (sets 120ms fireInputBufferMs)
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [makeAsher({ id: 220, simX: 270, simY: 420 })],
          turret: makeTurret(20, 1),
        }),
      );
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 11,
            ashers: [makeAsher({ id: 220, simX: 270, simY: 430 })],
            turret: makeTurret(96, 0),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();
      sandbox.resumeFromPause();
      sandbox.pumpOneNativeRaf();
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.getFireInputBufferMs()).toBeGreaterThan(90);

      // Frame 2 (tick=11): high heat pressure -> mid-hold COOL_ID=2 touchstart immediately clears fireInputBufferMs
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 12,
            ashers: [makeAsher({ id: 220, simX: 270, simY: 440 })],
            turret: makeTurret(15, 1),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.tracker.isCoolPadHeld()).toBe(true);
      expect(consumer.getFireInputBufferMs()).toBe(0);

      // Frame 3 (tick=12): cooled down -> releases COOL_ID=2 while AIM_ID=1 remains continuously held
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 13,
            ashers: [],
            turret: makeTurret(15, 1),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.getFireInputBufferMs()).toBe(0);

      // Frame 4 (tick=13, deltaTick=3<=8): empty road lifts AIM_ID=1 -> MUST emit 0 redundant COOL_ID=2 flush taps
      const beforeSuppressedLift = sandbox.touchEvents.length;
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 20,
            ashers: [makeAsher({ id: 221, simX: 270, simY: 420 })],
            turret: makeTurret(15, 1),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();

      const suppressedLiftEvs = sandbox.touchEvents.slice(beforeSuppressedLift);
      expect(suppressedLiftEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
        ['touchend', 1],
      ]);
      expect(suppressedLiftEvs.some((e) => e.changedTouches[0]?.identifier === 2)).toBe(false);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);

      // Frame 5 (tick=20): fresh AIM_ID=1 press WITHOUT COOL_ID=2 re-arms flush window (fireInputBufferMs > 90)
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 21,
            ashers: [],
            turret: makeTurret(15, 1),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.getFireInputBufferMs()).toBeGreaterThan(90);

      // Frame 6 (tick=21, deltaTick=1<=8): empty road lifts fresh AIM_ID=1 -> MUST flush non-zero buffer via >=1-frame COOL_ID=2 hold
      const beforeRearmedLift = sandbox.touchEvents.length;
      let rearmedBufferAtStepStart = -1;
      sandbox.registerGameRaf(() => {
        rearmedBufferAtStepStart = consumer.getFireInputBufferMs();
        consumer.advanceSimTick();
        sandbox.setTelemetry(
          makeTelemetry({
            tick: 22,
            ashers: [],
            turret: makeTurret(15, 1),
          }),
        );
      });
      sandbox.pumpOneNativeRaf();

      const rearmedLiftEvs = sandbox.touchEvents.slice(beforeRearmedLift);
      expect(rearmedLiftEvs.map((e) => [e.type, e.changedTouches[0]?.identifier])).toEqual([
        ['touchend', 1],
        ['touchstart', 2],
      ]);
      expect(rearmedBufferAtStepStart).toBe(0);
      expect(consumer.getFireInputBufferMs()).toBe(0);
      expect(consumer.tracker.isCoolPadHeld()).toBe(true);

      // Frame 7: releases COOL_ID=2 cleanly on subsequent rAF
      const beforeRearmedRelease = sandbox.touchEvents.length;
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
      });
      sandbox.pumpOneNativeRaf();
      expect(
        sandbox.touchEvents
          .slice(beforeRearmedRelease)
          .map((e) => [e.type, e.changedTouches[0]?.identifier]),
      ).toEqual([['touchend', 2]]);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
    });

    it('[R67-3a] routes 3-finger events through Phaser pointers[1..3] slot allocator into real TouchInputTracker without slot-crossing corruption or orphan pointers', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashrain', policy: 'tactical', mobile: true }),
      );
      const consumer = createPhaserTouchConsumer(() => PORTRAIT_MOBILE_RECT);
      const sandbox = createTouchHarnessSandbox(script, {
        rect: PORTRAIT_MOBILE_RECT,
        onTouchEvent: (ev) => consumer.handleTouchEvent(ev),
      });

      const makeHotTurret = (heat: number, throttleTier: number) => ({
        id: 'ashrain',
        shotsFired: 12,
        heat,
        maxHeat: 100,
        overheated: false,
        throttleTier,
        throttleLabel: throttleTier === 0 ? '省热' : throttleTier === 3 ? '超频' : '标准',
        inRedlineZone: false,
        redlineDamageBonus: 0,
      });

      const frame1Enemy = makeAsher({ id: 301, simX: 210, simY: 420 });
      const frame2Enemy = makeAsher({ id: 302, simX: 340, simY: 460 });
      const expectedAim1 = bot.decideAim('tactical', 'ashrain', [frame1Enemy], [], false, 10);
      const expectedAim2 = bot.decideAim('tactical', 'ashrain', [frame2Enemy], [], false, 40);

      // Frame 1: heat=96 at Tier 3 with active enemy -> COOL_ID=2 presses FIRST (slot pointer.id=1),
      // AIM_ID=1 presses SECOND (slot pointer.id=2 -> crossed with touch.identifier!),
      // UI_ID=3 taps [-] (slot pointer.id=3 -> true 3-finger coexistence!).
      sandbox.setTelemetry(
        makeTelemetry({
          tick: 10,
          ashers: [frame1Enemy],
          turret: makeHotTurret(96, 3),
        }),
      );
      const frame2Snap = makeTelemetry({
        tick: 40,
        ashers: [frame2Enemy],
        turret: makeHotTurret(10, 0),
      });
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(frame2Snap);
      });
      sandbox.pumpOneNativeRaf();
      sandbox.resumeFromPause();
      sandbox.pumpOneNativeRaf();

      // Verify Phaser slot crossing: COOL_ID=2 -> pointer.id=1, AIM_ID=1 -> pointer.id=2, UI_ID=3 -> pointer.id=3
      expect(consumer.slotAssignments.slice(0, 3)).toEqual([
        { eventType: 'touchstart', touchId: 2, pointerId: 1, role: 'cool' },
        { eventType: 'touchstart', touchId: 1, pointerId: 2, role: 'aim' },
        { eventType: 'touchstart', touchId: 3, pointerId: 3, role: 'ui' },
      ]);

      const threeFingerPeak = consumer.trace.find(
        (entry) => entry.eventType === 'touchstart' && entry.touchId === 3,
      );
      expect(threeFingerPeak).toBeDefined();
      expect(threeFingerPeak!.pointerId).toBe(3);
      expect(threeFingerPeak!.activeSlots).toEqual([
        { pointerId: 1, touchId: 2 },
        { pointerId: 2, touchId: 1 },
        { pointerId: 3, touchId: 3 },
      ]);
      expect(threeFingerPeak!.coolHeld).toBe(true);
      expect(threeFingerPeak!.coolPointerId).toBe(1);
      expect(threeFingerPeak!.aimActive).toBe(true);
      expect(threeFingerPeak!.aimPointerId).toBe(2);
      expect(threeFingerPeak!.uiCapturedPointerIds).toEqual([3]);
      expect(threeFingerPeak!.lastAimPoint.x).toBeCloseTo(expectedAim1.aimX, 1);
      expect(threeFingerPeak!.lastAimPoint.y).toBeCloseTo(expectedAim1.aimY, 1);

      // Post-Frame-1 steady state: UI_ID=3 lifted, COOL (slot 1) + AIM (slot 2) stay held cleanly
      expect(consumer.isUiPointerActive()).toBe(false);
      expect(consumer.tracker.isUiPointerCaptured(3)).toBe(false);
      expect(consumer.tracker.isCoolPadHeld()).toBe(true);
      expect(consumer.tracker.getCoolPointerId()).toBe(1);
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.tracker.getAimPointerId()).toBe(2);
      expect(consumer.throttleActions).toEqual(['down']);

      // Frame 2: cooled down (heat=10, Tier 0) -> AIM_ID=1 moves in slot 2, COOL_ID=2 frees slot 1,
      // UI_ID=3 taps [+] and REUSES freed Phaser slot pointer.id=1 while AIM stays in slot 2!
      const traceBeforeFrame2 = consumer.trace.length;
      const frame3EmptySnap = makeTelemetry({
        tick: 41,
        ashers: [],
        turret: makeHotTurret(15, 1),
      });
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(frame3EmptySnap);
      });
      sandbox.pumpOneNativeRaf();

      const frame2Trace = consumer.trace.slice(traceBeforeFrame2);
      const throttleUpStart = frame2Trace.find(
        (entry) => entry.eventType === 'touchstart' && entry.touchId === 3,
      );
      expect(throttleUpStart).toBeDefined();
      expect(throttleUpStart!.pointerId).toBe(1);
      expect(throttleUpStart!.uiCapturedPointerIds).toEqual([1]);
      expect(throttleUpStart!.aimActive).toBe(true);
      expect(throttleUpStart!.aimPointerId).toBe(2);
      expect(throttleUpStart!.coolHeld).toBe(false);

      expect(consumer.isUiPointerActive()).toBe(false);
      expect(consumer.tracker.isUiPointerCaptured(1)).toBe(false);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.tracker.getAimPointerId()).toBe(2);
      expect(consumer.tracker.getLastAimPoint().x).toBeCloseTo(expectedAim2.aimX, 1);
      expect(consumer.tracker.getLastAimPoint().y).toBeCloseTo(expectedAim2.aimY, 1);
      expect(consumer.throttleActions).toEqual(['down', 'up']);

      // Frame 3: empty road after Frame 1 pre-pressed COOL_ID=2 (which suppressed fireInputBufferMs=0
      // per AshtideScene.ts:14452-14458) -> AIM_ID=1 lifts from slot 2 with 0 redundant COOL_ID=2 flush taps
      const traceBeforeEmptyLift = consumer.trace.length;
      const frame4HotCombatSnap = makeTelemetry({
        tick: 42,
        ashers: [makeAsher({ id: 303, simX: 270, simY: 380 })],
        turret: makeHotTurret(96, 2),
      });
      let emptyRoadBufferAtStep = -1;
      sandbox.registerGameRaf(() => {
        emptyRoadBufferAtStep = consumer.getFireInputBufferMs();
        consumer.advanceSimTick();
        sandbox.setTelemetry(frame4HotCombatSnap);
      });
      sandbox.pumpOneNativeRaf();

      const emptyLiftTrace = consumer.trace.slice(traceBeforeEmptyLift);
      expect(emptyLiftTrace.map((e) => [e.eventType, e.touchId])).toEqual([
        ['touchend', 1],
      ]);
      expect(emptyLiftTrace.some((e) => e.touchId === 2)).toBe(false);
      expect(emptyRoadBufferAtStep).toBe(0);
      expect(consumer.tracker.isAimPointerActive()).toBe(false);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.isUiPointerActive()).toBe(false);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
      expect(consumer.slots.every((s) => !s.active)).toBe(true);

      // Frame 4 -> upgrade phase: re-acquire COOL (slot 1) + AIM (slot 2), enter upgrade modal,
      // release all touches cleanly, wait 300ms, and confirm card pick via UI_ID=3.
      const threeChoices: readonly TelemetryUpgradeChoice[] = [
        { id: 'survival-emergency-purge-shield', name: 'A', kind: 'rule_card' },
        { id: 'ballistics-sniper-horizon', name: 'B', kind: 'rule_card' },
        { id: 'chassis-kill-vent', name: 'C', kind: 'rule_card' },
      ];
      const expectedCardSlot = bot.selectUpgradeChoiceIndex('tactical', 'ashrain', threeChoices, {
        hp: 100,
        maxHp: 100,
        tide: 1,
        appliedCardIds: [],
      });
      const upgradeSnap = makeTelemetry({
        tick: 43,
        phase: 'upgrade',
        activeDraftKind: 'rule_card',
        upgradeChoices: threeChoices,
        ashers: [],
        turret: makeHotTurret(50, 1),
      });

      sandbox.registerGameRaf(() => {
        consumer.setPhase('upgrade', threeChoices.length);
        consumer.advanceSimTick();
        sandbox.setTelemetry(upgradeSnap);
      });
      sandbox.pumpOneNativeRaf();

      // Frames 1..17 of upgrade: release held touches cleanly, zero premature card picks
      for (let f = 1; f <= 17; f += 1) {
        sandbox.registerGameRaf(() => {
          consumer.advanceSimTick();
        });
        sandbox.pumpOneNativeRaf();
      }
      expect(consumer.slots.every((s) => !s.active)).toBe(true);
      expect(consumer.tracker.isAimPointerActive()).toBe(false);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.isUiPointerActive()).toBe(false);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
      expect(consumer.upgradePicks).toEqual([]);

      // Frame 18 (300ms): UI_ID=3 taps chosen upgrade card -> confirmed in consumer.upgradePicks
      const resumeCombatSnap = makeTelemetry({
        tick: 44,
        phase: 'combat',
        ashers: [makeAsher({ id: 304, simX: 250, simY: 340 })],
        appliedUpgrades: [threeChoices[expectedCardSlot]!.id],
        turret: makeHotTurret(20, 1),
      });
      sandbox.registerGameRaf(() => {
        consumer.setPhase('combat');
        consumer.advanceSimTick();
        sandbox.setTelemetry(resumeCombatSnap);
      });
      sandbox.pumpOneNativeRaf();

      expect(consumer.upgradePicks).toEqual([expectedCardSlot]);
      expect(consumer.isUiPointerActive()).toBe(false);
      expect(consumer.slots.every((s) => !s.active)).toBe(true);

      // Next combat frame: cleanly re-acquires AIM_ID=1 in slot 1 (cool turret -> sets 120ms fireInputBufferMs)
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
        sandbox.setTelemetry(makeTelemetry({ tick: 45, phase: 'combat', ashers: [], turret: makeHotTurret(20, 1) }));
      });
      sandbox.pumpOneNativeRaf();
      expect(consumer.tracker.isAimPointerActive()).toBe(true);
      expect(consumer.tracker.getAimPointerId()).toBe(1);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.isUiPointerActive()).toBe(false);
      expect(consumer.getFireInputBufferMs()).toBeGreaterThan(90);

      // Immediate next frame empties road (deltaTick=1<=8, no COOL_ID=2 pressed): AIM_ID=1 lifts & COOL_ID=2 holds >=1 frame to flush fireInputBufferMs -> 0
      const traceBeforePostResumeFlush = consumer.trace.length;
      let postResumeBufferAtStep = -1;
      sandbox.registerGameRaf(() => {
        postResumeBufferAtStep = consumer.getFireInputBufferMs();
        consumer.advanceSimTick();
        sandbox.setTelemetry(makeTelemetry({ tick: 46, phase: 'combat', ashers: [], turret: makeHotTurret(20, 1) }));
      });
      sandbox.pumpOneNativeRaf();
      const postResumeFlushTrace = consumer.trace.slice(traceBeforePostResumeFlush);
      expect(postResumeFlushTrace.map((e) => [e.eventType, e.touchId])).toEqual([
        ['touchend', 1],
        ['touchstart', 2],
      ]);
      expect(postResumeBufferAtStep).toBe(0);
      expect(consumer.getFireInputBufferMs()).toBe(0);
      expect(consumer.tracker.isAimPointerActive()).toBe(false);
      expect(consumer.tracker.isCoolPadHeld()).toBe(true);
      expect(consumer.isUiPointerActive()).toBe(false);

      // Next rAF releases COOL_ID=2 cleanly, leaving 0 active Phaser pointer slots
      const traceBeforePostResumeRelease = consumer.trace.length;
      sandbox.registerGameRaf(() => {
        consumer.advanceSimTick();
      });
      sandbox.pumpOneNativeRaf();
      expect(
        consumer.trace.slice(traceBeforePostResumeRelease).map((e) => [e.eventType, e.touchId]),
      ).toEqual([['touchend', 2]]);
      expect(consumer.tracker.isAimPointerActive()).toBe(false);
      expect(consumer.tracker.isCoolPadHeld()).toBe(false);
      expect(consumer.isUiPointerActive()).toBe(false);
      expect(consumer.tracker.hasActiveTouchPointer()).toBe(false);
      expect(consumer.slots.every((s) => !s.active)).toBe(true);
      expect(consumer.getDroppedTouchStarts()).toBe(0);
    });

    it('[R67-3b] invalidates cachedCanvasRect on ResizeObserver and window.resize so next-frame TouchEvents map to the updated canvas rect', () => {
      const bot = createBotPolicyRuntime(readLiveBotCardConstants());
      const script = buildBrowserHarnessScript(
        createHarnessConfig({ turretId: 'ashlance', policy: 'dumb', mobile: true, maxFrames: 4 }),
      );
      const rect1: CanvasRectLike = PORTRAIT_MOBILE_RECT;
      const rect2: CanvasRectLike = { left: 20, top: 40, width: 414, height: 736 };
      const rect3: CanvasRectLike = { left: 16, top: 100, width: 360, height: 640 };

      const sandbox = createTouchHarnessSandbox(script, { rect: rect1 });
      const target = makeAsher({ id: 401, simX: 180, simY: 320 });
      const expectedAim = bot.decideAim('dumb', 'ashlance', [target], [], false, 1);
      const expectedRawX = Math.max(TOUCH_AIM_MIN_X, Math.min(TOUCH_AIM_MAX_X, expectedAim.aimX));
      const expectedRawY = Math.max(66.5, Math.min(849.5, expectedAim.aimY + 42));

      const expectedClientForRect = (r: CanvasRectLike) => ({
        x: r.left + (expectedRawX / WORLD_WIDTH) * r.width,
        y: r.top + (expectedRawY / WORLD_HEIGHT) * r.height,
      });

      // Frame 1: caches rect1 and registers ResizeObserver on canvas
      sandbox.setTelemetry(makeTelemetry({ tick: 1, ashers: [target] }));
      bootPastInitialWarmupPause(sandbox, makeTelemetry({ tick: 2, ashers: [target] }));
      const ev1 = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(ev1.type).toBe('touchstart');
      expect(ev1.changedTouches[0]!.clientX).toBeCloseTo(expectedClientForRect(rect1).x, 4);
      expect(ev1.changedTouches[0]!.clientY).toBeCloseTo(expectedClientForRect(rect1).y, 4);

      // Update rect to rect2 WITHOUT notifying ResizeObserver or window.resize -> still uses cached rect1
      sandbox.setRect(rect2);
      bootAndAdvanceFrame(sandbox, makeTelemetry({ tick: 3, ashers: [target] }));
      const ev2Cached = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(ev2Cached.type).toBe('touchmove');
      expect(ev2Cached.changedTouches[0]!.clientX).toBeCloseTo(expectedClientForRect(rect1).x, 4);
      expect(ev2Cached.changedTouches[0]!.clientY).toBeCloseTo(expectedClientForRect(rect1).y, 4);

      // Trigger ResizeObserver -> invalidates cachedCanvasRect -> Frame 3 immediately maps through rect2!
      expect(sandbox.triggerResizeObserver()).toBe(1);
      bootAndAdvanceFrame(sandbox, makeTelemetry({ tick: 4, ashers: [target] }));
      const ev3Refreshed = sandbox.touchEvents[sandbox.touchEvents.length - 1]!;
      expect(ev3Refreshed.type).toBe('touchmove');
      expect(ev3Refreshed.changedTouches[0]!.clientX).toBeCloseTo(expectedClientForRect(rect2).x, 4);
      expect(ev3Refreshed.changedTouches[0]!.clientY).toBeCloseTo(expectedClientForRect(rect2).y, 4);
      expect(Math.abs(ev3Refreshed.changedTouches[0]!.clientX - expectedClientForRect(rect1).x)).toBeGreaterThan(5);

      // Update rect to rect3 and fire window.resize -> invalidates cachedCanvasRect -> Frame 4 maps through rect3!
      sandbox.setRect(rect3);
      expect(sandbox.triggerResize()).toBeGreaterThanOrEqual(1);
      bootAndAdvanceFrame(sandbox);
      const ev4Move = sandbox.touchEvents.find(
        (e, idx) => idx > 2 && e.type === 'touchmove' && Math.abs(e.changedTouches[0]!.clientX - expectedClientForRect(rect3).x) < 1e-3,
      );
      expect(ev4Move).toBeDefined();
      expect(ev4Move!.changedTouches[0]!.clientX).toBeCloseTo(expectedClientForRect(rect3).x, 4);
      expect(ev4Move!.changedTouches[0]!.clientY).toBeCloseTo(expectedClientForRect(rect3).y, 4);
      expect(Math.abs(expectedClientForRect(rect3).x - expectedClientForRect(rect1).x)).toBeGreaterThan(5);
      expect(Math.abs(expectedClientForRect(rect3).x - expectedClientForRect(rect2).x)).toBeGreaterThan(5);

      // maxFrames=4 finished run -> ResizeObserver must be cleanly disconnected
      expect(sandbox.getResult().finished).toBe(true);
      expect(sandbox.triggerResizeObserver()).toBe(0);
    });
  });

  describe('5. [R87-4 / R88-1] CDP prefers-reduced-motion pinning & --mobile Android UA override for #544 MobilePipeline parity', () => {
    it('[R87-4] buildDeviceEmulationCommands pins prefers-reduced-motion: no-preference for both desktop and mobile, and readRuntimeEmulationProbe evaluates real matchMedia/UA via Runtime.evaluate', async () => {
      const desktopCmds = buildDeviceEmulationCommands({ width: 1280, height: 720 }, 1, false);
      const mobileCmds = buildDeviceEmulationCommands({ width: 390, height: 844 }, 3, true);

      const expectedMediaCmd = {
        method: 'Emulation.setEmulatedMedia',
        params: {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        },
      };

      expect(desktopCmds).toContainEqual(expectedMediaCmd);
      expect(mobileCmds).toContainEqual(expectedMediaCmd);

      const runnerSource = readFileSync(resolve(process.cwd(), 'tools/playtest/runner.ts'), 'utf8');
      const execStart = runnerSource.indexOf('async function executeIsolatedChromeRun(');
      expect(execStart).toBeGreaterThan(-1);
      const execBody = runnerSource.slice(execStart);
      const emulationIdx = execBody.indexOf('buildDeviceEmulationCommands(');
      const navigateIdx = execBody.indexOf("cdp.send('Page.navigate'");
      const probeCallIdx = execBody.indexOf('readRuntimeEmulationProbe(cdp, options.mobile)');
      const closeIdx = execBody.indexOf("cdp.send('Browser.close'");
      expect(emulationIdx).toBeGreaterThan(-1);
      expect(navigateIdx).toBeGreaterThan(-1);
      expect(probeCallIdx).toBeGreaterThan(-1);
      expect(closeIdx).toBeGreaterThan(-1);
      expect(emulationIdx).toBeLessThan(navigateIdx);
      expect(navigateIdx).toBeLessThan(probeCallIdx);
      expect(probeCallIdx).toBeLessThan(closeIdx);
      expect(runnerSource).toContain('prefers-reduced-motion: reduce');
      expect(runnerSource).toContain('reducedMotion:');

      // Execute RUNTIME_EMULATION_PROBE_EXPRESSION inside Node vm against simulated matchMedia/navigator
      const runProbeInVm = (
        reducedMatches: boolean,
        userAgent: string,
        mobile: boolean,
      ) =>
        readRuntimeEmulationProbe(
          {
            evaluate: async <T>(expression: string): Promise<T> => {
              expect(expression).toBe(RUNTIME_EMULATION_PROBE_EXPRESSION);
              const res: unknown = new Script(expression).runInContext(
                createContext({
                  window: {
                    matchMedia: (query: string) => ({
                      matches: query === '(prefers-reduced-motion: reduce)' ? reducedMatches : false,
                    }),
                  },
                  navigator: { userAgent },
                }),
              );
              return res as T;
            },
          },
          mobile,
        );

      const desktopNoPref = await runProbeInVm(
        false,
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        false,
      );
      expect(desktopNoPref).toEqual({ reducedMotion: false, mobileUserAgent: null });

      const desktopReduced = await runProbeInVm(
        true,
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        false,
      );
      expect(desktopReduced).toEqual({ reducedMotion: true, mobileUserAgent: null });

      const mobileOverridden = await runProbeInVm(false, PLAYTEST_MOBILE_USER_AGENT, true);
      expect(mobileOverridden).toEqual({
        reducedMotion: false,
        mobileUserAgent: PLAYTEST_MOBILE_USER_AGENT,
      });

      // If CDP UA override somehow failed on --mobile, probe records the true desktop UA (never fabricates)
      const desktopUaLeak =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
      const mobileFallbackLeak = await runProbeInVm(false, desktopUaLeak, true);
      expect(mobileFallbackLeak).toEqual({
        reducedMotion: false,
        mobileUserAgent: desktopUaLeak,
      });

      // When Runtime.evaluate returns null/undefined, throws, or prototype-only properties (e.g. minimal mock CDP),
      // probe degrades to undefined without fabricating false or a fake UA.
      await expect(
        readRuntimeEmulationProbe(
          { evaluate: async <T>() => null as unknown as T },
          false,
        ),
      ).resolves.toEqual({ reducedMotion: undefined, mobileUserAgent: undefined });
      await expect(
        readRuntimeEmulationProbe(
          {
            evaluate: async <T>() =>
              Object.create({
                reducedMotion: false,
                userAgent: PLAYTEST_MOBILE_USER_AGENT,
              }) as unknown as T,
          },
          true,
        ),
      ).resolves.toEqual({ reducedMotion: undefined, mobileUserAgent: undefined });
      await expect(
        readRuntimeEmulationProbe(
          {
            evaluate: async () => {
              throw new Error('CDP unavailable');
            },
          },
          true,
        ),
      ).resolves.toEqual({ reducedMotion: undefined, mobileUserAgent: undefined });
      // Empty own userAgent on --mobile records explicit null so downstream provenance gates reject it
      const mobileEmptyUa = await runProbeInVm(false, '   ', true);
      expect(mobileEmptyUa).toEqual({ reducedMotion: false, mobileUserAgent: null });
    });

    it('[R87-4 / R88-1] RUNTIME_EMULATION_PROBE_EXPRESSION isolates matchMedia/navigator errors and readRuntimeEmulationProbe degrades safely without fabricating values', async () => {
      const desktopUa =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
      const runProbeInCustomVm = (
        vmGlobals: Record<string, unknown>,
        mobile: boolean,
      ) =>
        readRuntimeEmulationProbe(
          {
            evaluate: async <T>(expression: string): Promise<T> => {
              expect(expression).toBe(RUNTIME_EMULATION_PROBE_EXPRESSION);
              const res: unknown = new Script(expression).runInContext(createContext(vmGlobals));
              return res as T;
            },
          },
          mobile,
        );

      // 1. Empty global {} (no window / navigator): never throws; desktop never fabricates
      // reducedMotion: false or mobileUserAgent: null; mobile records explicit null for fail-closed gate.
      await expect(runProbeInCustomVm({}, false)).resolves.toEqual({
        reducedMotion: undefined,
        mobileUserAgent: undefined,
      });
      await expect(runProbeInCustomVm({}, true)).resolves.toEqual({
        reducedMotion: undefined,
        mobileUserAgent: null,
      });
      await expect(
        runProbeInCustomVm({ window: null, navigator: null }, false),
      ).resolves.toEqual({
        reducedMotion: undefined,
        mobileUserAgent: undefined,
      });

      // 2. window = {} (missing matchMedia) -> reducedMotion === undefined (never coerced to false)
      await expect(
        runProbeInCustomVm({ window: {}, navigator: { userAgent: desktopUa } }, false),
      ).resolves.toEqual({
        reducedMotion: undefined,
        mobileUserAgent: null,
      });
      await expect(runProbeInCustomVm({ window: {} }, false)).resolves.toEqual({
        reducedMotion: undefined,
        mobileUserAgent: undefined,
      });

      // 3. matchMedia returning null / {} / { matches: 'yes' } -> reducedMotion === undefined
      // while navigator.userAgent is still read intact
      for (const malformedMql of [null, {}, { matches: 'yes' }] as const) {
        await expect(
          runProbeInCustomVm(
            {
              window: { matchMedia: () => malformedMql },
              navigator: { userAgent: PLAYTEST_MOBILE_USER_AGENT },
            },
            true,
          ),
        ).resolves.toEqual({
          reducedMotion: undefined,
          mobileUserAgent: PLAYTEST_MOBILE_USER_AGENT,
        });
        await expect(
          runProbeInCustomVm(
            {
              window: { matchMedia: () => malformedMql },
              navigator: { userAgent: desktopUa },
            },
            false,
          ),
        ).resolves.toEqual({
          reducedMotion: undefined,
          mobileUserAgent: null,
        });
      }

      // 4. matchMedia throws while navigator.userAgent is a desktop UA -> --mobile still reads the
      // true desktop UA so downstream provenance gates catch it instead of swallowing the exception
      await expect(
        runProbeInCustomVm(
          {
            window: {
              matchMedia: () => {
                throw new Error('matchMedia unavailable');
              },
            },
            navigator: { userAgent: desktopUa },
          },
          true,
        ),
      ).resolves.toEqual({
        reducedMotion: undefined,
        mobileUserAgent: desktopUa,
      });

      // 5. Array return values from Runtime.evaluate are safely ignored as invalid probe payloads
      const taintedArray = Object.assign([], {
        reducedMotion: false,
        userAgent: PLAYTEST_MOBILE_USER_AGENT,
      });
      for (const arrPayload of [[], taintedArray] as const) {
        await expect(
          readRuntimeEmulationProbe(
            { evaluate: async <T>() => arrPayload as unknown as T },
            false,
          ),
        ).resolves.toEqual({ reducedMotion: undefined, mobileUserAgent: undefined });
        await expect(
          readRuntimeEmulationProbe(
            { evaluate: async <T>() => arrPayload as unknown as T },
            true,
          ),
        ).resolves.toEqual({ reducedMotion: undefined, mobileUserAgent: undefined });
      }
    });

    it('[R88-1] --mobile emits Emulation.setUserAgentOverride (desktop omits it) and real phaser-slim-device-os.cjs resolves os.desktop===false && os.android===true across Win/Linux/macOS', () => {
      const desktopCmds = buildDeviceEmulationCommands({ width: 1280, height: 720 }, 1, false);
      expect(
        desktopCmds.some((cmd) => cmd.method === 'Emulation.setUserAgentOverride'),
      ).toBe(false);

      const mobileCmds = buildDeviceEmulationCommands({ width: 390, height: 844 }, 3, true);
      const uaCmd = mobileCmds.find((cmd) => cmd.method === 'Emulation.setUserAgentOverride');
      expect(uaCmd).toEqual({
        method: 'Emulation.setUserAgentOverride',
        params: {
          userAgent: PLAYTEST_MOBILE_USER_AGENT,
          platform: PLAYTEST_MOBILE_PLATFORM,
        },
      });
      expect(PLAYTEST_MOBILE_PLATFORM).toBe('Android');

      const deviceOsSource = readFileSync(
        resolve(process.cwd(), 'tools/release/phaser-slim-device-os.cjs'),
        'utf8',
      );
      const evalPhaserSlimOs = (
        userAgent: string,
        maxTouchPoints: number,
      ): Record<string, unknown> => {
        const mod: { exports: Record<string, unknown> } = { exports: {} };
        const sandbox = {
          module: mod,
          exports: mod.exports,
          navigator: {
            userAgent,
            appVersion: userAgent.replace(/^Mozilla\//, ''),
            maxTouchPoints,
          },
          window: {
            devicePixelRatio: 3,
          },
        };
        new Script(deviceOsSource).runInContext(createContext(sandbox));
        return mod.exports;
      };

      // Pre-R88-1 cross-host divergence controls (touch enabled without UA override):
      const winControl = evalPhaserSlimOs(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
        5,
      );
      expect(winControl['windows']).toBe(true);
      expect(winControl['desktop']).toBe(true);

      const linuxControl = evalPhaserSlimOs(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
        5,
      );
      expect(linuxControl['linux']).toBe(true);
      expect(linuxControl['desktop']).toBe(true);

      const macControl = evalPhaserSlimOs(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
        5,
      );
      expect(macControl['iOS']).toBe(true);
      expect(macControl['iPad']).toBe(true);
      expect(macControl['desktop']).toBe(false);

      // Post-R88-1 unified PLAYTEST_MOBILE_USER_AGENT -> guaranteed MobilePipeline on Win/Linux/macOS!
      const mobileOverrideOs = evalPhaserSlimOs(PLAYTEST_MOBILE_USER_AGENT, 5);
      expect(mobileOverrideOs['desktop']).toBe(false);
      expect(mobileOverrideOs['android']).toBe(true);
      expect(mobileOverrideOs['windows']).toBe(false);
      expect(mobileOverrideOs['linux']).toBe(false);
      expect(mobileOverrideOs['macOS']).toBe(false);

      // Verify phaser-slim-pipeline-manager.cjs behaviorally selects MOBILE_PIPELINE when !Device.os.desktop
      // (and MULTI_PIPELINE when Device.os.desktop) using real phaser-slim-device-os.cjs output — resilient
      // to internal refactors like #616 deduplicating `useMobile` -> `targetName`.
      const loadCjsInCtx = (
        filePath: string,
        ctx: ReturnType<typeof createContext>,
        reqFn: (id: string) => unknown,
      ): unknown => {
        const src = readFileSync(filePath, 'utf8');
        const mod: { exports: unknown } = { exports: {} };
        const fn = new Script(`(function(require, module, exports) {\n${src}\n})`).runInContext(
          ctx,
        ) as (req: (id: string) => unknown, m: { exports: unknown }, e: unknown) => void;
        fn(reqFn, mod, mod.exports);
        return mod.exports;
      };
      const pmCtx = createContext({ console, Object, Error, Boolean });
      const realClass = loadCjsInCtx(
        resolve(process.cwd(), 'node_modules/phaser/src/utils/Class.js'),
        pmCtx,
        (id: string) => {
          throw new Error(`Unexpected Class.js require: ${id}`);
        },
      );
      const realSlimUnsupported = loadCjsInCtx(
        resolve(process.cwd(), 'tools/release/phaser-slim-unsupported.cjs'),
        pmCtx,
        (id: string) => {
          throw new Error(`Unexpected phaser-slim-unsupported.cjs require: ${id}`);
        },
      );
      const realCustomMap = loadCjsInCtx(
        resolve(process.cwd(), 'tools/release/phaser-slim-map.cjs'),
        pmCtx,
        (id: string) => {
          if (id === './phaser-slim-unsupported.cjs') return realSlimUnsupported;
          throw new Error(`Unexpected phaser-slim-map.cjs require: ${id}`);
        },
      );
      const makeMockPipe = (kind: string) =>
        class MockBuiltInPipeline {
          readonly kind = kind;
          isPostFX = false;
          isPreFX = false;
          hasBooted = false;
          glReset = false;
          name = '';
          manager: unknown = null;
          boot(): void {
            this.hasBooted = true;
          }
          resize(): void {}
          bind(): void {}
          unbind(): void {}
          flush(): void {}
          rebind(): void {}
          destroy(): void {}
        };
      const deviceState: { os: Record<string, unknown> } = { os: mobileOverrideOs };
      const SlimPipelineManager = loadCjsInCtx(
        resolve(process.cwd(), 'tools/release/phaser-slim-pipeline-manager.cjs'),
        pmCtx,
        (id: string) => {
          if (id === './phaser-slim-map.cjs') return realCustomMap;
          if (id === './phaser-slim-unsupported.cjs') return realSlimUnsupported;
          if (id.endsWith('/utils/Class.js')) return realClass;
          if (id.endsWith('/pipelines/const.js')) {
            return {
              MULTI_PIPELINE: 'MultiPipeline',
              SINGLE_PIPELINE: 'SinglePipeline',
              MOBILE_PIPELINE: 'MobilePipeline',
            };
          }
          if (id.endsWith('/device/index.js')) return deviceState;
          if (id.endsWith('/MultiPipeline.js')) return makeMockPipe('multi');
          if (id.endsWith('/MobilePipeline.js')) return makeMockPipe('mobile');
          if (id.endsWith('/array/Each.js')) {
            return (arr: unknown[], cb: (v: unknown) => void) => arr.forEach(cb);
          }
          if (id.endsWith('/array/Remove.js')) {
            return (arr: unknown[], item: unknown) => {
              const idx = arr.indexOf(item);
              if (idx !== -1) arr.splice(idx, 1);
            };
          }
          throw new Error(`Unexpected phaser-slim-pipeline-manager.cjs require: ${id}`);
        },
      ) as new (renderer: unknown) => {
        readonly default: { readonly kind: string } | null;
        readonly MULTI_PIPELINE: { readonly kind: string } | null;
        readonly MOBILE_PIPELINE: { readonly kind: string } | null;
        readonly pipelines: { has: (name: string) => boolean };
        boot: (cfg: unknown, defaultPipeline: string, autoMobilePipeline: boolean) => void;
        destroy: () => void;
      };
      const mockRenderer = {
        game: {},
        width: 390,
        height: 844,
        currentProgram: null,
        hasActiveStencilMask: () => false,
        setBlendMode: () => {},
        gl: {
          DEPTH_TEST: 1,
          CULL_FACE: 2,
          STENCIL_TEST: 3,
          DEPTH_BUFFER_BIT: 4,
          STENCIL_BUFFER_BIT: 8,
          disable: () => {},
          clear: () => {},
          viewport: () => {},
          bindBuffer: () => {},
          useProgram: () => {},
        },
      };

      const pmMobile = new SlimPipelineManager(mockRenderer);
      pmMobile.boot(undefined, 'MultiPipeline', true);
      expect(pmMobile.pipelines.has('MobilePipeline')).toBe(true);
      expect(pmMobile.pipelines.has('MultiPipeline')).toBe(false);
      expect(pmMobile.default).toBe(pmMobile.MOBILE_PIPELINE);
      expect(pmMobile.default?.kind).toBe('mobile');
      pmMobile.destroy();

      deviceState.os = winControl;
      const pmDesktop = new SlimPipelineManager(mockRenderer);
      pmDesktop.boot(undefined, 'MultiPipeline', true);
      expect(pmDesktop.pipelines.has('MultiPipeline')).toBe(true);
      expect(pmDesktop.pipelines.has('MobilePipeline')).toBe(false);
      expect(pmDesktop.default).toBe(pmDesktop.MULTI_PIPELINE);
      expect(pmDesktop.default?.kind).toBe('multi');
      pmDesktop.destroy();
    });
  });
});
