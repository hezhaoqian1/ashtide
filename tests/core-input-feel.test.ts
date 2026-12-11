import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import { computeBossVisualRadius } from '../src/render/bossPresentation.ts';
import { THROTTLE_SWITCH_FLASH_MS, type ThrottleRedlineState } from '../src/render/throttleRedline.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  createSimState,
  rollUpgradeChoices,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
    public listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public currentFillColor = 0;
    public currentFillAlpha = 1;
    public recordTriangles = false;
    public recordRects = false;
    public strokePathCalls = 0;
    public readonly triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public readonly rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.triangles.length = 0;
      this.rects.length = 0;
      this.strokePathCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(x = 0, y = 0, w = 0, h = 0): this {
      if (this.recordRects) {
        this.rects.push({
          x,
          y,
          w,
          h,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public strokeRect(): this { return this; }
    public fillTriangle(
      x0 = 0,
      y0 = 0,
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
    ): this {
      if (this.recordTriangles) {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { this.strokePathCalls += 1; return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly createdKeys: StubKey[] = [];
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
        dispatch: (type: string, ev: unknown) => {
          for (const fn of [...(this.canvasListeners.get(type) ?? [])]) {
            fn(ev);
          }
        },
      },
    };
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          this.createdKeys.push(k);
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import {
  AshtideScene,
  computeOverheatReticleLabelY,
} from '../src/game/AshtideScene.ts';

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  preUpgradeAimX: number;
  preUpgradeAimY: number;
  heldDesktopAimPointerId: number | null;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  leftClickBuffered: boolean;
  fireInputBufferMs: number;
  suppressLeftFireUntilRelease: boolean;
  armoryOpen: boolean;
  upgradeInputLockMs: number;
  pendingCardIndex: number | null;
  pendingThrottleDelta: number;
  throttleSwitchFlashMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  reticleHitConfirmMs: number;
  reticleHitConfirmTotalMs: number;
  reticleHitConfirmKind: 0 | 1 | 2 | 3 | 4 | 5;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleRecoilKickPx: number;
  bannerTimerMs: number;
  onboardingFlow: { syncExternalProgress(progress: { completed?: boolean }): boolean };
  prefersReducedMotion: boolean;
  bossPresentation: {
    getState(): {
      warning: { warningActive: boolean; bannerAlpha: number; bannerSlideOffsetY: number };
    };
  };
  overheatUnlockReticleMs: number;
  overheatUnlockBrightCooldownMs: number;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  sweepCalloutTimerMs: number;
  sweepCalloutLabel: {
    x: number;
    y: number;
    width: number;
    text: string;
    visible: boolean;
    setPosition(x: number, y: number): unknown;
    setVisible(v: boolean): unknown;
  };
  overheatReticleLabel: {
    x: number;
    y: number;
    width: number;
    text: string;
    visible: boolean;
  };
  lastHeatMode: string;
  heatStatusLabel: {
    text: string;
    visible: boolean;
  };
  spaceKey?: { isDown: boolean; emit: (ev: string, ...args: unknown[]) => void };
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  impactRings: Array<{ active: boolean; color: number }>;
  hitstopController: {
    trigger(
      kind: 'normal' | 'armored' | 'crit' | 'kill' | 'boss_kill',
      durationOverrideMs?: number,
    ): boolean;
    isFrozen: boolean;
    remainingMs: number;
  };
  touchTracker: {
    isPointerSuppressed(id: number): boolean;
    isAimPointerActive(): boolean;
    isTouchModeActive(): boolean;
    getAimPointerId(): number | null;
  };
  soundEngine: {
    consumeSimEvents(events: readonly SimEvent[]): void;
    playThrottleChange(tier: number, prevTier?: number): boolean;
    playOverheat(entered: boolean): boolean;
  };
  fxGfx: {
    recordTriangles: boolean;
    recordRects: boolean;
    strokePathCalls: number;
    clear(): void;
    triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }>;
    rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }>;
  };
  hudGfx: {
    recordTriangles: boolean;
    recordRects: boolean;
    strokePathCalls: number;
    clear(): void;
    triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }>;
    rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }>;
  };
  enterUpgradePhase(): void;
  openArmory(inputLockMs?: number): void;
  openTurretShowcase(turretId: TurretId, mode: 'unlock' | 'preview', applyEntryInputLock?: boolean): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
  computeHoldFire(): boolean;
  consumeSimEvents(events: readonly SimEvent[], overheatedBeforeTick?: boolean): boolean;
  sampleThrottleRedlineState(): ThrottleRedlineState;
  showBossCounterplayCallout(
    text: string,
    worldX: number,
    worldY: number,
    colorCss: string,
    durationMs: number,
    bossKind: 'interrupt' | 'tether',
  ): void;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  startNewRun(seed: number): void;
};

function makeStaticTideProvider(
  spec: AsherSpec,
  options: { readonly count: number; readonly startDelayTicks: number },
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `InputFeel 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [
      {
        spec,
        count: options.count,
        spawnIntervalTicks: 60,
        startDelayTicks: options.startDelayTicks,
        laneX: [TURRET_X],
      },
    ],
  });
}

function makeMousePointer(
  x: number,
  y: number,
  button: 0 | 2,
  leftDown: boolean,
  rightDown = false,
  id = 0,
) {
  return {
    id,
    x,
    y,
    button,
    wasTouch: false,
    wasCanceled: false,
    pointerType: 'mouse',
    isDown: leftDown || rightDown,
    leftButtonDown: () => leftDown,
    rightButtonDown: () => rightDown,
  };
}

function makeTouchPointer(
  x: number,
  y: number,
  isDown: boolean,
  id = 1,
  touchIdentifier = 11,
) {
  return {
    id,
    x,
    y,
    button: 0,
    wasTouch: true,
    wasCanceled: false,
    pointerType: 'touch',
    isDown,
    leftButtonDown: () => isDown,
    rightButtonDown: () => false,
    event: {
      changedTouches: [{ identifier: touchIdentifier }],
      touches: isDown ? [{ identifier: touchIdentifier }] : [],
    },
  };
}

function makeUpgradeReadySim(seed: number, chainedDraft = false): SimState {
  const sim = createSimState(seed, {
    totalTides: 5,
    enableUpgrades: true,
    tideProvider: (tide) => ({
      tide,
      name: `InputFeel 第 ${tide} 潮`,
      isBossTide: false,
      intermissionTicks: 60,
      groups:
        chainedDraft && tide === 2
          ? []
          : [
              {
                spec: { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
                count: 1,
                spawnIntervalTicks: 60,
                startDelayTicks: 9999,
                laneX: [TURRET_X],
              },
            ],
    }),
  });
  sim.phase = 'upgrade';
  sim.activeDraftKind = 'rule_card';
  sim.upgradeChoices = rollUpgradeChoices(sim, 4);
  sim.ashers = [];
  sim.turret.shotsFired = 0;
  sim.turret.fireCooldown = 0;
  return sim;
}

describe('Core Tactile Input-Feel Polish (按下去爽)', () => {
  let windowListeners: Map<string, Set<(...args: unknown[]) => void>>;
  let docListeners: Map<string, Set<(...args: unknown[]) => void>>;
  let mockDoc: {
    hidden: boolean;
    addEventListener: (ev: string, fn: (...args: unknown[]) => void) => void;
    removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => void;
  };

  beforeEach(() => {
    windowListeners = new Map();
    docListeners = new Map();
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      location: { search: '?seed=7101' },
      addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        let set = windowListeners.get(ev);
        if (!set) {
          set = new Set();
          windowListeners.set(ev, set);
        }
        set.add(fn);
      },
      removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        windowListeners.get(ev)?.delete(fn);
      },
    };
    mockDoc = {
      hidden: false,
      addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        let set = docListeners.get(ev);
        if (!set) {
          set = new Set();
          docListeners.set(ev, set);
        }
        set.add(fn);
      },
      removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        docListeners.get(ev)?.delete(fn);
      },
    };
    (globalThis as unknown as { document: unknown }).document = mockDoc;
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
    delete (globalThis as unknown as { document?: unknown }).document;
  });

  const emitWindow = (ev: string, ...args: unknown[]) => {
    for (const fn of [...(windowListeners.get(ev) ?? [])]) {
      fn(...args);
    }
  };
  const emitDocument = (ev: string, ...args: unknown[]) => {
    for (const fn of [...(docListeners.get(ev) ?? [])]) {
      fn(...args);
    }
  };

  describe('1. Upgrade card pick -> combat resume aim preservation & held-LMB continuity', () => {
    it('restores pre-upgrade highway aim on card click (never snaps barrel/aim to bottom-left card edge) while keeping suppressLeftFireUntilRelease until mouseup', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        s.sim = makeUpgradeReadySim(7101, false);
        s.sim.phase = 'combat';
        // Player aims up-right down the highway
        s.input.emit('pointermove', makeMousePointer(330, 260, 0, false));
        expect(s.aimX).toBe(330);
        expect(s.aimY).toBe(260);
        const expectedAngle = Math.atan2(260 - TURRET_Y, 330 - TURRET_X);
        s.sim.turret.aimAngle = expectedAngle;

        // Transition into upgrade modal
        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;

        // Player hovers & clicks Card 4 bottom-left corner (78, 730) near the left shoulder
        s.input.emit('pointermove', makeMousePointer(78, 730, 0, false));
        s.input.emit('pointerdown', makeMousePointer(78, 730, 0, true));
        expect(s.pendingCardIndex).toBe(3);

        scene.update(100, fixedDtMs);
        expect(s.sim.phase).not.toBe('upgrade');
        // Highway aim MUST be preserved — NEVER snapped sideways onto the card click corner!
        expect(s.aimX).toBe(330);
        expect(s.aimY).toBe(260);
        expect(s.sim.turret.aimAngle).toBeCloseTo(expectedAngle, 3);
        // Mouse click on modal card still suppresses click-through fire until mouseup
        expect(s.suppressLeftFireUntilRelease).toBe(true);
        expect(s.pointerDownLeft).toBe(false);

        s.input.emit('pointerup', makeMousePointer(78, 730, 0, false));
        expect(s.suppressLeftFireUntilRelease).toBe(false);

        // Intentional mouse move after mouse card pick MUST immediately own aim (restored aim never overwrites it)
        s.input.emit('pointermove', makeMousePointer(190, 420, 0, false));
        expect(s.aimX).toBe(190);
        expect(s.aimY).toBe(420);
        scene.update(120, fixedDtMs);
        expect(s.aimX).toBe(190);
        expect(s.aimY).toBe(420);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('clears heldDesktopAimPointerId on window pointercancel (during & before upgrade), visibilitychange, touch switch during upgrade, hybrid touch-mode quiet window release, and UI pointerdown branches', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        // 1. window pointercancel DURING upgrade MUST clear heldDesktopAimPointerId (no stuck fire on [1])
        s.sim = makeUpgradeReadySim(7120, false);
        s.sim.phase = 'combat';
        s.input.emit('pointerdown', makeMousePointer(280, 320, 0, true, false, 0));
        expect(s.heldDesktopAimPointerId).toBe(0);
        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;

        emitWindow('pointercancel', { pointerId: 0, pointerType: 'mouse' });
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(100, fixedDtMs);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.sim.phase = 'combat';
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.shotsFired = 0;
        scene.update(120, fixedDtMs);
        expect(s.sim.turret.shotsFired).toBe(0);

        // 2. window pointercancel RIGHT BEFORE upgrade MUST clear heldDesktopAimPointerId (no ghost re-arm after upgrade)
        s.sim = makeUpgradeReadySim(7121, false);
        s.sim.phase = 'combat';
        s.input.emit('pointerdown', makeMousePointer(290, 310, 0, true, false, 0));
        expect(s.heldDesktopAimPointerId).toBe(0);
        emitWindow('pointercancel', { pointerId: 0, pointerType: 'mouse' });
        expect(s.pointerDownLeft).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(140, fixedDtMs);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();

        // 3. document visibilitychange (hidden=true) during upgrade clears heldDesktopAimPointerId
        s.sim = makeUpgradeReadySim(7122, false);
        s.sim.phase = 'combat';
        s.input.emit('pointerdown', makeMousePointer(300, 300, 0, true, false, 0));
        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;
        mockDoc.hidden = true;
        emitDocument('visibilitychange');
        mockDoc.hidden = false;
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(160, fixedDtMs);
        expect(s.pointerDownLeft).toBe(false);

        // 4. Desktop UI pointerdown (topHud y<66, bottomBar y>=906, a11yPill) clears heldDesktopAimPointerId when !isAimPointerActive()
        s.sim = makeUpgradeReadySim(7124, false);
        s.sim.phase = 'combat';
        s.heldDesktopAimPointerId = 0;
        s.input.emit('pointerdown', makeMousePointer(270, 20, 0, true, false, 0)); // topHud
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.input.emit('pointerup', makeMousePointer(270, 20, 0, false, false, 0));

        s.heldDesktopAimPointerId = 0;
        s.input.emit('pointerdown', makeMousePointer(270, 930, 0, true, false, 0)); // bottomBar
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.input.emit('pointerup', makeMousePointer(270, 930, 0, false, false, 0));

        s.heldDesktopAimPointerId = 0;
        s.input.emit('pointerdown', makeMousePointer(460, 933, 0, true, false, 0)); // a11yPill (SHAKE_PILL)
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.input.emit('pointerup', makeMousePointer(460, 933, 0, false, false, 0));

        // 5. Touch switch during upgrade (touch mode active on exit) MUST NOT re-arm AND MUST clear heldDesktopAimPointerId
        s.sim = makeUpgradeReadySim(7123, false);
        s.sim.phase = 'combat';
        s.input.emit('pointerdown', makeMousePointer(305, 295, 0, true, false, 0));
        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;
        // Out-of-bounds touch activates touchMode without hitting upgrade card branch
        s.input.emit('pointerdown', makeTouchPointer(-10, -10, true, 7, 77));
        expect(s.touchTracker.isTouchModeActive()).toBe(true);
        // Mouse release pointermove during 500ms hybrid touch-mode quiet window MUST clear heldDesktopAimPointerId
        s.heldDesktopAimPointerId = 0;
        s.input.emit('pointermove', makeMousePointer(305, 295, 0, false, false, 0));
        expect(s.heldDesktopAimPointerId).toBeNull();
        // Even if heldDesktopAimPointerId were still set on touch-mode upgrade exit, exiting without re-arm clears it
        s.heldDesktopAimPointerId = 0;
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(180, fixedDtMs);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
        s.input.emit('pointerup', makeTouchPointer(-10, -10, false, 7, 77));

        // 6. window touchcancel clears heldDesktopAimPointerId when no aim pointer remains active
        s.input.emit('pointerdown', makeTouchPointer(270, 360, true, 8, 88));
        s.heldDesktopAimPointerId = 0;
        emitWindow('touchcancel', { changedTouches: [{ identifier: 88 }] });
        expect(s.pointerDownLeft).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('guards preUpgradeAimX/Y with finiteness and [0, WORLD_WIDTH] x [0, WORLD_HEIGHT] clamping in enterUpgradePhase()', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        // Non-finite aim falls back to (TURRET_X, 300)
        s.sim = makeUpgradeReadySim(7125, false);
        s.aimX = Number.NaN;
        s.aimY = Number.POSITIVE_INFINITY;
        s.enterUpgradePhase();
        expect(s.preUpgradeAimX).toBe(TURRET_X);
        expect(s.preUpgradeAimY).toBe(300);
        s.upgradeInputLockMs = 0;
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(100, fixedDtMs);
        expect(s.aimX).toBe(TURRET_X);
        expect(s.aimY).toBe(300);

        // Out-of-bounds finite aim clamps to [0, WORLD_WIDTH] x [0, WORLD_HEIGHT]
        s.sim = makeUpgradeReadySim(7126, false);
        s.aimX = -140;
        s.aimY = WORLD_HEIGHT + 250;
        s.enterUpgradePhase();
        expect(s.preUpgradeAimX).toBe(0);
        expect(s.preUpgradeAimY).toBe(WORLD_HEIGHT);
        s.upgradeInputLockMs = 0;
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(120, fixedDtMs);
        expect(s.aimX).toBe(0);
        expect(s.aimY).toBe(WORLD_HEIGHT);

        s.sim = makeUpgradeReadySim(7127, false);
        s.aimX = WORLD_WIDTH + 99;
        s.aimY = -42;
        s.enterUpgradePhase();
        expect(s.preUpgradeAimX).toBe(WORLD_WIDTH);
        expect(s.preUpgradeAimY).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('keeps held desktop LMB aiming & firing seamlessly across keyboard [1]-[4] card picks (including chained double drafts), and never sticks if released or blurred during upgrade', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        // Part A: Upgrade draft picked via keyboard [1] while holding desktop LMB (including chained enterUpgradePhase)
        s.sim = makeUpgradeReadySim(7102, false);
        s.sim.phase = 'combat';
        s.input.emit('pointerdown', makeMousePointer(310, 290, 0, true));
        expect(s.pointerDownLeft).toBe(true);
        expect(s.aimX).toBe(310);
        expect(s.aimY).toBe(290);

        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;
        expect(s.pointerDownLeft).toBe(false);
        expect(s.touchTracker.isPointerSuppressed(0)).toBe(true);

        // Hover Card 3 while still holding LMB, then enter a chained upgrade draft (must preserve original 310, 290!)
        s.input.emit('pointermove', makeMousePointer(85, 580, 0, true));
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;
        expect(s.pointerDownLeft).toBe(false);

        // Press [1] -> exits upgrade back to active play
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        expect(s.pendingCardIndex).toBe(0);
        scene.update(100, fixedDtMs);
        const phaseAfterPick: string = s.sim.phase;
        expect(phaseAfterPick === 'combat' || phaseAfterPick === 'intermission').toBe(true);

        // Pre-upgrade highway aim restored & held LMB immediately re-armed with ZERO suppression freeze!
        expect(s.aimX).toBe(310);
        expect(s.aimY).toBe(290);
        expect(s.pointerDownLeft).toBe(true);
        expect(s.touchTracker.isPointerSuppressed(0)).toBe(false);

        // Moving mouse while STILL holding LMB tracks aim immediately (never frozen!)
        s.input.emit('pointermove', makeMousePointer(240, 340, 0, true));
        expect(s.aimX).toBe(240);
        expect(s.aimY).toBe(340);
        expect(s.pointerDownLeft).toBe(true);

        // Verify immediate manual fire on next combat tick
        s.sim.phase = 'combat';
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.shotsFired = 0;
        scene.update(140, fixedDtMs);
        expect(s.sim.turret.shotsFired).toBeGreaterThanOrEqual(1);

        // Part B: Releasing LMB during upgrade before [1] pick MUST NOT ghost-resume fire
        s.sim = makeUpgradeReadySim(7103, false);
        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;
        s.input.emit('pointerup', makeMousePointer(240, 340, 0, false));
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(160, fixedDtMs);
        expect(s.pointerDownLeft).toBe(false);

        // Part C: Window blur during upgrade clears held LMB so [1] pick resumes cleanly without stuck fire
        s.sim = makeUpgradeReadySim(7104, false);
        s.sim.phase = 'combat';
        s.input.emit('pointerdown', makeMousePointer(270, 320, 0, true));
        s.sim.phase = 'upgrade';
        s.enterUpgradePhase();
        s.upgradeInputLockMs = 0;
        emitWindow('blur');
        s.keysByCode.get(49)?.emit('down', {}, { repeat: false });
        scene.update(180, fixedDtMs);
        expect(s.pointerDownLeft).toBe(false);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('2. Throttle shift responsiveness (W/S, Up/Down, multi-notch wheel, same-frame 120Hz/hitstop HUD)', () => {
    it('supports W/S and ArrowUp/ArrowDown alongside Q/E (preserving E as last registered key and zero leaks on shutdown)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        expect(s.createdKeys[s.createdKeys.length - 1]?.code).toBe(69); // E remains last key!
        expect(s.sim.turret.throttleTier).toBe(1);

        // W upshifts 1 -> 2, repeat ignored
        s.keysByCode.get(87)?.emit('down', {}, { repeat: true });
        scene.update(100, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(1);

        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        scene.update(120, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(2);

        // ArrowUp upshifts 2 -> 3
        s.keysByCode.get(38)?.emit('down', {}, { repeat: false });
        scene.update(140, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(3);

        // S downshifts 3 -> 2
        s.keysByCode.get(83)?.emit('down', {}, { repeat: false });
        scene.update(160, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(2);

        // ArrowDown downshifts 2 -> 1
        s.keysByCode.get(40)?.emit('down', {}, { repeat: false });
        scene.update(180, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(1);

        // Rapid double-tap W within 1 frame jumps cleanly 1 -> 3
        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        scene.update(200, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(3);
      } finally {
        scene.events.emit('shutdown');
      }

      // Zero leaked keyboard listeners after shutdown
      for (const code of [87, 83, 38, 40, 81, 69]) {
        expect(s.keysByCode.get(code)?.listenerCount('down') ?? 0, `key ${code} cleaned`).toBe(0);
      }
    });

    it('preserves coalesced 2-notch & 3-notch mouse wheel scrolls while keeping single-notch 100/120px strictly 1 step', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;
      const mkWheel = (deltaY: number, deltaMode = 0) => ({
        deltaY,
        deltaMode,
        preventDefault: vi.fn(),
      });

      try {
        s.sim.turret.throttleTier = 1;

        // 2 coalesced upward notches (-240px) in 1 wheel event shifts cleanly 1 -> 3
        s.game.canvas.dispatch('wheel', mkWheel(-240));
        scene.update(100, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(3);

        // 2 coalesced downward notches (+200px) shifts cleanly 3 -> 1
        s.game.canvas.dispatch('wheel', mkWheel(200));
        scene.update(120, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(1);

        // Line-mode 2 notches (deltaMode=1, deltaY=-6 -> -216px) shifts 1 -> 3
        s.game.canvas.dispatch('wheel', mkWheel(-6, 1));
        scene.update(140, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(3);

        // 3 coalesced downward notches (+360px) sweeps cleanly 3 -> 0
        s.game.canvas.dispatch('wheel', mkWheel(360));
        scene.update(160, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(0);

        // Single notch (-120px and -100px) STILL shifts strictly +1 each
        s.game.canvas.dispatch('wheel', mkWheel(-120));
        scene.update(180, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(1);

        s.game.canvas.dispatch('wheel', mkWheel(-100));
        scene.update(200, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(2);

        // NaN / Infinity / overflow / 0 wheel deltas are safely ignored without mutating tier or calling preventDefault
        for (const badEv of [
          mkWheel(Number.NaN),
          mkWheel(Number.POSITIVE_INFINITY),
          mkWheel(Number.NEGATIVE_INFINITY),
          mkWheel(0),
          mkWheel(1e308, 2),
        ]) {
          s.game.canvas.dispatch('wheel', badEv);
          expect(badEv.preventDefault).not.toHaveBeenCalled();
        }
        scene.update(220, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(2);

        // Fine trackpad sub-threshold deltas accumulate cleanly across events within 220ms
        s.game.canvas.dispatch('wheel', mkWheel(-12));
        s.game.canvas.dispatch('wheel', mkWheel(-12));
        scene.update(240, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(2); // -24px < 32px threshold
        s.game.canvas.dispatch('wheel', mkWheel(-12)); // -36px >= 32px -> +1 step
        scene.update(260, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(3);

        // Inverted-sign reversal resets accumulator cleanly before counting in the new direction
        s.game.canvas.dispatch('wheel', mkWheel(-20));
        s.game.canvas.dispatch('wheel', mkWheel(18)); // sign flip -> resets -20 to 0, accum = +18 (< 32)
        scene.update(280, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(3);
        s.game.canvas.dispatch('wheel', mkWheel(18)); // +36px >= 32px -> -1 step (3 -> 2)
        scene.update(300, fixedDtMs);
        expect(s.sim.turret.throttleTier).toBe(2);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('updates throttle HUD state & switch-flash on the VERY SAME frame even at 120Hz sub-tick (ticksRan=0) or during hitstop freeze, without mutating sim state or duplicating audio', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const consumeAudioSpy = vi.spyOn(s.soundEngine, 'consumeSimEvents');
      const directThrottleSpy = vi.spyOn(s.soundEngine, 'playThrottleChange');

      try {
        s.sim.phase = 'combat';
        s.sim.turret.throttleTier = 1;
        s.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
        scene.update(100, 16.67); // seed cleanly
        consumeAudioSpy.mockClear();
        directThrottleSpy.mockClear();

        // 1. 120Hz sub-tick frame (rawDt = 8ms < 16.67ms -> ticksRan = 0):
        // Pressing E immediately updates presented tier -> 2 & arms switch flash on frame 1!
        s.keysByCode.get(69)?.emit('down', {}, { repeat: false });
        scene.update(108, 8);
        expect(s.sim.turret.throttleTier).toBe(1); // sim NOT mutated outside stepSim!
        const subTickState = s.sampleThrottleRedlineState();
        expect(subTickState.tier).toBe(2);
        expect(subTickState.tierLabel).toBe('急射');
        const flashAfterSubTick = s.throttleSwitchFlashMs;
        expect(flashAfterSubTick).toBeGreaterThan(0);
        expect(flashAfterSubTick).toBeLessThan(THROTTLE_SWITCH_FLASH_MS);

        // Next 9ms crosses FIXED_DT_MS -> stepSim commits tier 2 & emits exactly 1 throttle_change event
        // throttleSwitchFlashMs MUST advance monotonically (NEVER snap back to 0 on already-previewed commit!)
        scene.update(117, 9);
        expect(s.sim.turret.throttleTier).toBe(2);
        expect(s.throttleSwitchFlashMs).toBeGreaterThan(flashAfterSubTick);
        expect(s.throttleSwitchFlashMs).toBeLessThan(THROTTLE_SWITCH_FLASH_MS);
        const throttleEvents = consumeAudioSpy.mock.calls
          .flatMap((c) => c[0])
          .filter((e) => e.type === 'throttle_change');
        expect(throttleEvents).toHaveLength(1);
        expect(throttleEvents[0]).toMatchObject({ type: 'throttle_change', tier: 2, prevTier: 1 });
        expect(directThrottleSpy).toHaveBeenCalledTimes(0);

        // 2. Hitstop freeze (60ms): pressing E during freeze STILL updates HUD immediately on same frame,
        // and releasing hitstop to commit tier 3 MUST NOT double-flash throttleSwitchFlashMs backwards!
        expect(s.hitstopController.trigger('boss_kill', 60)).toBe(true);
        s.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
        s.keysByCode.get(69)?.emit('down', {}, { repeat: false });
        scene.update(134, 16.67);
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.sim.turret.throttleTier).toBe(2); // sim frozen during hitstop
        const hitstopState = s.sampleThrottleRedlineState();
        expect(hitstopState.tier).toBe(3);
        expect(hitstopState.tierLabel).toBe('超频');
        const flashHitstopF1 = s.throttleSwitchFlashMs;
        expect(flashHitstopF1).toBeGreaterThan(0);
        expect(flashHitstopF1).toBeLessThan(THROTTLE_SWITCH_FLASH_MS);

        scene.update(150.67, 16.67);
        scene.update(167.34, 16.67);
        expect(s.hitstopController.isFrozen).toBe(true);
        const flashBeforeHitstopRelease = s.throttleSwitchFlashMs;
        expect(flashBeforeHitstopRelease).toBeGreaterThan(flashHitstopF1);

        // Release hitstop & commit tier 3 -> strictly monotonic (no second snap-to-0 flash!)
        scene.update(194, 26.67);
        expect(s.hitstopController.isFrozen).toBe(false);
        expect(s.sim.turret.throttleTier).toBe(3);
        expect(s.throttleSwitchFlashMs).toBeGreaterThan(flashBeforeHitstopRelease);

        // 3. Rapid 1 -> 2 -> 1 reversal before sim commits still flashes cleanly on the downshift,
        // and genuine non-previewed sim throttle_change events still arm the flash.
        s.sim.turret.throttleTier = 1;
        scene.update(212, 16.67);
        s.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
        s.keysByCode.get(69)?.emit('down', {}, { repeat: false }); // 1 -> 2
        scene.update(220, 8);
        expect(s.throttleSwitchFlashMs).toBeGreaterThan(0);
        s.keysByCode.get(81)?.emit('down', {}, { repeat: false }); // 2 -> 1 reversal
        expect(s.throttleSwitchFlashMs).toBe(0);
        scene.update(229, 9);
        expect(s.sim.turret.throttleTier).toBe(1);
        expect(s.throttleSwitchFlashMs).toBeGreaterThan(0);

        s.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
        s.consumeSimEvents([{ type: 'throttle_change', tick: 99, tier: 2, prevTier: 1 }]);
        expect(s.throttleSwitchFlashMs).toBe(0);
      } finally {
        consumeAudioSpy.mockRestore();
        directThrottleSpy.mockRestore();
        scene.events.emit('shutdown');
      }
    });
  });

  describe('3. Overheat unlock cooled-&-ready reticle confirmation ring (zero-GC, WCAG monotonic, <= 2.94 Hz safe)', () => {
    it('arms a 180ms reticle confirmation snap-in ring on combat overheat unlock without adding impactRings, satisfies WCAG >= 3.0:1 & Flash 0%..100% monotonicity, and clears cleanly on modal/re-overheat', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      const srgbToLin = (c: number) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      const blendFloat = (fgHex: number, alpha: number, bgRgb: readonly [number, number, number]) => {
        const a = Math.max(0, Math.min(1, alpha));
        return [
          ((fgHex >>> 16) & 255) * a + bgRgb[0] * (1 - a),
          ((fgHex >>> 8) & 255) * a + bgRgb[1] * (1 - a),
          (fgHex & 255) * a + bgRgb[2] * (1 - a),
        ] as const;
      };
      const blend8 = (fgHex: number, alpha: number, bgRgb: readonly [number, number, number]) => {
        const a = Math.max(0, Math.min(1, alpha));
        return [
          Math.round(((fgHex >>> 16) & 255) * a + bgRgb[0] * (1 - a)),
          Math.round(((fgHex >>> 8) & 255) * a + bgRgb[1] * (1 - a)),
          Math.round((fgHex & 255) * a + bgRgb[2] * (1 - a)),
        ] as const;
      };
      const rgbLum = (rgb: readonly [number, number, number]) =>
        0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);

      try {
        s.sim = createSimState(7109, {
          totalTides: 1,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        s.sim.phase = 'combat';
        s.sim.ashers = [];
        s.aimX = 270;
        s.aimY = 360;
        s.sim.turret.overheated = true;
        s.sim.turret.overheatExtraLockTicks = 0;
        const unlockThreshold =
          s.sim.turret.spec.maxHeat * s.sim.turret.spec.overheatUnlockRatio;
        s.sim.turret.heat = unlockThreshold + 0.05;
        for (const r of s.impactRings) r.active = false;

        // Exact combat tick unlocks overheat -> arms reticle snap-in timer while keeping impactRings === 1
        scene.update(100, fixedDtMs);
        expect(s.sim.turret.overheated).toBe(false);
        expect(s.overheatUnlockReticleMs).toBeGreaterThan(0);
        expect(s.impactRings.filter((r) => r.active)).toHaveLength(1);

        // Verify zero strokePath WebGL fast-path triangles around reticle (270, 360), WCAG >= 3.0:1 & strict monotonicity
        s.fxGfx.recordTriangles = true;
        const flashLevels = [
          { flashEnabled: false, flashIntensity: 0 },
          { flashEnabled: true, flashIntensity: 0.01 },
          { flashEnabled: true, flashIntensity: 0.25 },
          { flashEnabled: true, flashIntensity: 0.5 },
          { flashEnabled: true, flashIntensity: 1.0 },
        ] as const;

        for (const bgHex of [0x25282f, 0x2f343e, 0xbc8025] as const) {
          const baseRgb = [(bgHex >>> 16) & 255, (bgHex >>> 8) & 255, bgHex & 255] as const;
          let prevLum8 = -1;
          let prevLumF = -1;

          for (const lvl of flashLevels) {
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
            s.overheatUnlockReticleMs = 180;
            s.fxGfx.clear();
            s.renderWorld(1);
            expect(s.fxGfx.strokePathCalls).toBe(0);

            // Find the dark backing & foreground cool-ready ring triangles at radius ~18px around (270, 360)
            const reticleTris = s.fxGfx.triangles.filter((tri) => {
              const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
              const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
              const d = Math.hypot(cx - 270, cy - 360);
              return d >= 14.5 && d <= 21.5;
            });
            const backTri = reticleTris.find((t) => t.color === 0x090b10);
            const fgTri = reticleTris.find((t) => t.color !== 0x090b10);
            expect(backTri, `dark backing ring @ flash=${lvl.flashIntensity}`).toBeDefined();
            expect(fgTri, `cool-ready fg ring @ flash=${lvl.flashIntensity}`).toBeDefined();

            const back8 = blend8(backTri!.color, backTri!.alpha, baseRgb);
            const backF = blendFloat(backTri!.color, backTri!.alpha, baseRgb);
            const fg8 = blend8(fgTri!.color, fgTri!.alpha, back8);
            const fgF = blendFloat(fgTri!.color, fgTri!.alpha, backF);

            const lumBack8 = rgbLum(back8);
            const lumFg8 = rgbLum(fg8);
            const lumFgF = rgbLum(fgF);
            const cr = (Math.max(lumFg8, lumBack8) + 0.05) / (Math.min(lumFg8, lumBack8) + 0.05);
            expect(
              cr,
              `WCAG CR >= 3.0 over #${bgHex.toString(16)} @ flash=${lvl.flashIntensity}`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(lumFg8).toBeGreaterThanOrEqual(prevLum8 - 1e-9);
            expect(lumFgF).toBeGreaterThanOrEqual(prevLumF - 1e-9);
            prevLum8 = lumFg8;
            prevLumF = lumFgF;
          }
        }
        s.fxGfx.recordTriangles = false;

        // Decays cleanly to 0 over 180ms & pauses during hitstop
        s.overheatUnlockReticleMs = 120;
        expect(s.hitstopController.trigger('boss_kill', 50)).toBe(true);
        scene.update(120, fixedDtMs);
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.overheatUnlockReticleMs).toBe(120); // paused during hitstop!
        scene.update(170, 50); // hitstop finishes (~16.67ms effective dt)
        expect(s.hitstopController.isFrozen).toBe(false);
        scene.update(220, 50);
        scene.update(270, 50);
        scene.update(320, 50);
        expect(s.overheatUnlockReticleMs).toBe(0);

        // Upgrade-phase / run-end overheat unlock MUST NOT arm reticle ring
        s.sim.phase = 'upgrade';
        s.consumeSimEvents([{ type: 'overheat', tick: 300, entered: false }]);
        expect(s.overheatUnlockReticleMs).toBe(0);

        s.sim.phase = 'combat';
        s.consumeSimEvents([
          { type: 'overheat', tick: 301, entered: false },
          { type: 'run_end', tick: 301, outcome: 'victory', finalTide: 1, kills: 10, score: 100 },
        ]);
        expect(s.overheatUnlockReticleMs).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('enforces 340ms (<= 2.94 Hz) anti-strobe refractory cooldown, wallSafeDt spoofed-delta parity, and lifecycle resets (preserving cooldown across re-overheat)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = createSimState(7130, {
          totalTides: 1,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        s.sim.phase = 'combat';
        s.sim.ashers = [];
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 0;

        // Seed monotonic wall clock at t = 1000ms
        scene.update(1000, 16.67);
        expect(s.overheatUnlockBrightCooldownMs).toBe(0);

        // 1. First combat overheat unlock arms BOTH 180ms reticle ring and 340ms refractory gate
        s.consumeSimEvents([{ type: 'overheat', tick: 10, entered: false }]);
        expect(s.overheatUnlockReticleMs).toBe(180);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);

        // 2. Spoofed/inflated delta (wall clock +4ms, delta = 50ms) drains BOTH strictly by wallSafeDt (4ms)!
        scene.update(1004, 50);
        expect(s.overheatUnlockReticleMs).toBeCloseTo(176, 5);
        expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(336, 5);

        // 3. Non-monotonic backwards timestamp drains NEITHER timer (wallSafeDt = 0)
        scene.update(990, 50);
        expect(s.overheatUnlockReticleMs).toBeCloseTo(176, 5);
        expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(336, 5);

        // 4. Re-overheat (entered: true) clears reticle ring to 0 WITHOUT resetting 340ms refractory cooldown!
        s.consumeSimEvents([{ type: 'overheat', tick: 11, entered: true }]);
        expect(s.overheatUnlockReticleMs).toBe(0);
        expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(336, 5);

        // 5. Rapid second unlock 200ms later (still inside 340ms gate) MUST be suppressed
        for (let t = 1054; t <= 1204; t += 50) {
          scene.update(t, 50);
        }
        expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(136, 5);
        s.consumeSimEvents([{ type: 'overheat', tick: 12, entered: false }]);
        expect(s.overheatUnlockReticleMs).toBe(0);
        expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(136, 5);

        // 6. Once >= 340ms real wall-clock time elapses, unlock re-arms cleanly
        for (let t = 1254; t <= 1404; t += 50) {
          scene.update(t, 50);
        }
        expect(s.overheatUnlockBrightCooldownMs).toBe(0);
        s.consumeSimEvents([{ type: 'overheat', tick: 13, entered: false }]);
        expect(s.overheatUnlockReticleMs).toBe(180);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);

        // 7. [R68-P1-1] Live transitions clear reticle ring while preserving active 340ms refractory cooldown; shutdown zeroes both
        s.enterUpgradePhase();
        expect(s.overheatUnlockReticleMs).toBe(0);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);

        s.sim.phase = 'combat';
        s.overheatUnlockBrightCooldownMs = 0;
        s.consumeSimEvents([{ type: 'overheat', tick: 14, entered: false }]);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);
        s.freezeEndPhaseVisuals('defeat');
        expect(s.overheatUnlockReticleMs).toBe(0);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);

        s.sim.phase = 'combat';
        s.overheatUnlockBrightCooldownMs = 0;
        s.consumeSimEvents([{ type: 'overheat', tick: 15, entered: false }]);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);
        s.startNewRun(7131);
        expect(s.overheatUnlockReticleMs).toBe(0);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);

        s.sim.phase = 'combat';
        s.overheatUnlockBrightCooldownMs = 0;
        s.consumeSimEvents([{ type: 'overheat', tick: 16, entered: false }]);
        expect(s.overheatUnlockBrightCooldownMs).toBe(340);
      } finally {
        scene.events.emit('shutdown');
      }
      expect(s.overheatUnlockReticleMs).toBe(0);
      expect(s.overheatUnlockBrightCooldownMs).toBe(0);
    });
  });

  describe('4. R3 120ms Wall-Clock Non-Overheat Refire-Cooldown Fire-Input Buffer (zero swallowed clicks & anti-surprise-fire safe)', () => {
    const makeHeavyCombatSim = (turretId: TurretId, seed: number): SimState => {
      const sim = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
        totalTides: 1,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      sim.phase = 'combat';
      sim.ashers = [];
      sim.turret.overheated = false;
      sim.turret.heat = 0;
      sim.turret.shotsFired = 0;
      return sim;
    };

    it('snaps off frame-0 chamber-ready shot after early LMB release during non-overheat refire cooldown, decays monotonically via wallSafeDt (immune to spoofed/backwards/NaN/huge dt), and never surprise-fires from overheated quick taps', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        // 1. Early LMB tap (released immediately) 80ms before ridgebreaker refire ready -> fires exact 1 shot on frame-0 ready & clears buffer
        s.sim = makeHeavyCombatSim('ridgebreaker', 7301);
        s.sim.turret.fireCooldown = 0.08;
        scene.update(1000, fixedDtMs); // seed wall clock cleanly
        s.sim.turret.fireCooldown = 0.08;

        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.pointerDownLeft).toBe(false);
        expect(s.fireInputBufferMs).toBe(120);

        let nowMs = 1000;
        for (let tick = 0; tick < 4; tick += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
          expect(s.sim.turret.shotsFired, `tick ${tick + 1} still chambering`).toBe(0);
          expect(s.fireInputBufferMs, `tick ${tick + 1} buffer still armed`).toBeGreaterThan(0);
        }
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.sim.turret.shotsFired).toBe(1);
        expect(s.fireInputBufferMs).toBe(0);

        // 2. Wall-safe decay invariants (120Hz sub-tick, spoofed delta, backwards time, NaN/Infinity/negative dt, huge dt cap)
        s.sim = makeHeavyCombatSim('cinderlob', 7302);
        s.sim.turret.fireCooldown = 0.9;
        nowMs = 2000;
        scene.update(nowMs, fixedDtMs); // seed clock
        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.fireInputBufferMs).toBe(120);

        // 120Hz sub-tick (8ms, ticksRan === 0): decays strictly by 8ms
        nowMs += 8;
        scene.update(nowMs, 8);
        expect(s.fireInputBufferMs).toBeCloseTo(112, 5);

        // Spoofed/inflated delta (wall +4ms, delta = 50ms): decays strictly by 4ms
        nowMs += 4;
        scene.update(nowMs, 50);
        expect(s.fireInputBufferMs).toBeCloseTo(108, 5);

        // Backwards timestamp (wall -20ms): decays by 0ms
        scene.update(nowMs - 20, 50);
        expect(s.fireInputBufferMs).toBeCloseTo(108, 5);

        // NaN / Infinity / negative delta or NaN time: decays by 0ms & stays finite
        scene.update(nowMs + 16, Number.NaN);
        expect(Number.isFinite(s.fireInputBufferMs)).toBe(true);
        expect(s.fireInputBufferMs).toBeCloseTo(108, 5);

        scene.update(Number.NaN, 16.67);
        expect(s.fireInputBufferMs).toBeCloseTo(108, 5);

        scene.update(nowMs + 16, -25);
        expect(s.fireInputBufferMs).toBeCloseTo(108, 5);

        scene.update(nowMs + 16, Number.POSITIVE_INFINITY);
        expect(s.fireInputBufferMs).toBeCloseTo(108, 5);

        // Huge finite delta jump (5000ms): capped at MAX_FRAME_DELTA_MS (50ms), never wipes 108ms buffer in 1 frame
        nowMs += 5000;
        scene.update(nowMs, 5000);
        expect(s.fireInputBufferMs).toBeCloseTo(58, 5);

        // 3. Anti-surprise-fire overheat contract: clicking LMB while overheated NEVER arms fireInputBufferMs,
        // and produces 0 surprise shots when overheat unlocks 2 ticks later; holding LMB across unlock still fires seamlessly!
        s.sim = makeHeavyCombatSim('ashlance', 7303);
        s.sim.turret.overheated = true;
        s.sim.turret.overheatExtraLockTicks = 0;
        const unlockThreshold =
          s.sim.turret.spec.maxHeat * s.sim.turret.spec.overheatUnlockRatio;
        s.sim.turret.heat = unlockThreshold + (s.sim.turret.spec.overheatCoolRate / TICK_RATE) * 1.5;

        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.leftClickBuffered).toBe(false);
        for (let i = 0; i < 5; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(s.sim.turret.overheated).toBe(false);
        expect(s.sim.turret.shotsFired).toBe(0);

        // Entering overheat while fireInputBufferMs > 0 clears it immediately
        s.sim = makeHeavyCombatSim('ridgebreaker', 7304);
        s.sim.turret.fireCooldown = 0.08;
        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.fireInputBufferMs).toBe(120);
        s.sim.turret.overheated = true;
        s.consumeSimEvents([{ type: 'overheat', tick: 10, entered: true }]);
        expect(s.fireInputBufferMs).toBe(0);

        // Continuously holding LMB across overheat unlock still fires immediately once unlocked
        s.sim = makeHeavyCombatSim('ridgebreaker', 7305);
        s.sim.turret.overheated = true;
        s.sim.turret.overheatExtraLockTicks = 0;
        s.sim.turret.heat =
          s.sim.turret.spec.maxHeat * s.sim.turret.spec.overheatUnlockRatio +
          (s.sim.turret.spec.overheatCoolRate / TICK_RATE) * 1.5;
        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        expect(s.pointerDownLeft).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
        for (let i = 0; i < 4; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(s.sim.turret.overheated).toBe(false);
        expect(s.sim.turret.shotsFired).toBeGreaterThanOrEqual(1);
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('clears fireInputBufferMs immediately on Space cooling (held or pressed), RMB cooling, Armory, Showcase, Upgrade, non-combat transitions, restart, blur, pointercancel, and shutdown', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      const armBuffer = () => {
        s.armoryOpen = false;
        s.sim = makeHeavyCombatSim('ridgebreaker', 7310);
        s.sim.turret.fireCooldown = 0.08;
        s.pointerDownRight = false;
        if (s.spaceKey) s.spaceKey.isDown = false;
        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.fireInputBufferMs).toBe(120);
      };

      try {
        // Space held while clicking LMB MUST NOT arm fireInputBufferMs (cooling wins!)
        s.sim = makeHeavyCombatSim('ridgebreaker', 7311);
        s.sim.turret.fireCooldown = 0.08;
        s.spaceKey!.isDown = true;
        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.computeHoldFire()).toBe(false);
        s.spaceKey!.isDown = false;

        // Pressing Space clears already-armed fireInputBufferMs immediately
        armBuffer();
        s.spaceKey!.isDown = true;
        s.spaceKey!.emit('down', s.spaceKey, { repeat: false });
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.computeHoldFire()).toBe(false);
        s.spaceKey!.isDown = false;

        // Even if spaceKey.isDown is flipped without down event, computeHoldFire() & update() honor cooling
        armBuffer();
        s.spaceKey!.isDown = true;
        expect(s.computeHoldFire()).toBe(false);
        scene.update(100, fixedDtMs);
        expect(s.fireInputBufferMs).toBe(0);
        s.spaceKey!.isDown = false;

        // R3 R2 [P2] renderHud() Space-cool parity: matches computeHoldFire() 1:1 when leftClickBuffered is true without held LMB
        s.sim = makeHeavyCombatSim('ridgebreaker', 7313);
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.4;
        s.pointerDownLeft = false;
        s.pointerDownRight = false;
        s.leftClickBuffered = true;
        s.spaceKey!.isDown = true;
        expect(s.computeHoldFire()).toBe(false);
        s.renderHud();
        expect(s.lastHeatMode).toBe('manual_pause');
        expect(s.heatStatusLabel.text).toContain('停火散热');

        // Active held LMB still overrides Space in both computeHoldFire() and renderHud()
        s.pointerDownLeft = true;
        s.leftClickBuffered = false;
        expect(s.computeHoldFire()).toBe(true);
        s.renderHud();
        expect(s.lastHeatMode).toBe('normal');
        s.pointerDownLeft = false;
        s.spaceKey!.isDown = false;

        // Pressing RMB clears fireInputBufferMs immediately
        armBuffer();
        s.input.emit('pointerdown', makeMousePointer(270, 380, 2, false, true));
        expect(s.fireInputBufferMs).toBe(0);
        s.input.emit('pointerup', makeMousePointer(270, 380, 2, false, false));

        // Opening Armory clears fireInputBufferMs
        armBuffer();
        s.openArmory(0);
        expect(s.fireInputBufferMs).toBe(0);

        // Opening Showcase clears fireInputBufferMs
        s.fireInputBufferMs = 120;
        s.openTurretShowcase('ridgebreaker', 'preview', false);
        expect(s.fireInputBufferMs).toBe(0);
        s.armoryOpen = false;

        // Entering Upgrade clears fireInputBufferMs
        armBuffer();
        s.enterUpgradePhase();
        expect(s.fireInputBufferMs).toBe(0);

        // Non-combat transition (intermission) clears fireInputBufferMs on update
        armBuffer();
        s.sim.phase = 'intermission';
        scene.update(140, fixedDtMs);
        expect(s.fireInputBufferMs).toBe(0);

        // Victory / defeat clears fireInputBufferMs
        armBuffer();
        s.freezeEndPhaseVisuals('victory');
        expect(s.fireInputBufferMs).toBe(0);

        // Restart / startNewRun clears fireInputBufferMs
        armBuffer();
        s.startNewRun(7312);
        expect(s.fireInputBufferMs).toBe(0);

        // Window blur clears fireInputBufferMs
        armBuffer();
        emitWindow('blur');
        expect(s.fireInputBufferMs).toBe(0);

        // pointercancel clears fireInputBufferMs
        armBuffer();
        emitWindow('pointercancel', { pointerId: 0, pointerType: 'mouse' });
        expect(s.fireInputBufferMs).toBe(0);

        // Armed before shutdown -> shutdown clears fireInputBufferMs
        armBuffer();
      } finally {
        scene.events.emit('shutdown');
      }
      expect(s.fireInputBufferMs).toBe(0);
    });
  });

  describe('5. R3 Smart Overheat-Reticle Boss-Callout Dodge (R48 Breachfang P3)', () => {
    it('pure computeOverheatReticleLabelY preserves normal placement, flips clear of Boss hull & Boss counterplay callout, and clamps cleanly inside [minY, DEFENSE_LINE_Y - 18]', () => {
      const base = {
        reticleX: 270,
        reticleY: 380,
        labelHalfW: 40,
        minY: 124,
        maxY: DEFENSE_LINE_Y - 6,
        bossMaxY: DEFENSE_LINE_Y - 18,
        bossWarnVisible: false,
        warnAvoidTop: 202,
        hintActive: false,
        hintY: 772,
        calloutActive: false,
        calloutX: 270,
        calloutY: 318,
        calloutHalfW: 52,
        bossActive: false,
        bossX: 270,
        bossY: 380,
        bossVisualRadius: 48,
      };

      // 1. Normal position (no Boss overlap): reticleY + 28
      expect(computeOverheatReticleLabelY(base)).toBe(408);

      // 2. Boss hull present, aiming off to left lane (x=90, outside Boss horizontal span) -> normal position
      expect(computeOverheatReticleLabelY({ ...base, bossActive: true, reticleX: 90 })).toBe(408);

      // 3. Aiming directly on Breachfang hull (270, 380, r=48) -> flips cleanly OUTSIDE Boss hull [316..444]
      const hullOnlyY = computeOverheatReticleLabelY({ ...base, bossActive: true });
      expect(Math.abs(hullOnlyY - 380)).toBeGreaterThanOrEqual(48 + 16);
      expect(hullOnlyY).toBeGreaterThanOrEqual(base.minY);
      expect(hullOnlyY).toBeLessThanOrEqual(DEFENSE_LINE_Y - 18);

      // 4. R48 Breachfang + cyan "冲锋打断!" callout ABOVE Boss (y=318): flips BELOW Boss hull (>= 444) so BOTH stay unobstructed!
      const withCalloutAbove = computeOverheatReticleLabelY({
        ...base,
        bossActive: true,
        calloutActive: true,
        calloutY: 318,
      });
      expect(withCalloutAbove).toBeGreaterThanOrEqual(380 + 48 + 16);
      expect(Math.abs(withCalloutAbove - 318)).toBeGreaterThanOrEqual(24);
      expect(withCalloutAbove).toBeLessThanOrEqual(DEFENSE_LINE_Y - 18);

      // 5. Boss + callout BELOW Boss (y=438): flips ABOVE Boss hull (<= 316) so BOTH stay unobstructed!
      const withCalloutBelow = computeOverheatReticleLabelY({
        ...base,
        bossActive: true,
        calloutActive: true,
        calloutY: 438,
      });
      expect(withCalloutBelow).toBeLessThanOrEqual(380 - 48 - 16);
      expect(Math.abs(withCalloutBelow - 438)).toBeGreaterThanOrEqual(24);
      expect(withCalloutBelow).toBeGreaterThanOrEqual(base.minY);

      // 6. Top HUD clamping: Boss high on highway (bossY=172, minY=142) -> above Boss out of bounds, flips BELOW Boss!
      const topClampedY = computeOverheatReticleLabelY({
        ...base,
        bossActive: true,
        minY: 142,
        reticleY: 172,
        bossY: 172,
      });
      expect(topClampedY).toBeGreaterThanOrEqual(172 + 48 + 16);
      expect(topClampedY).toBeLessThanOrEqual(DEFENSE_LINE_Y - 18);

      // 7. Bottom clamping: Boss near defense line (bossY=756, bossMaxY=DEFENSE_LINE_Y-18=802) -> flips ABOVE Boss!
      const bottomClampedY = computeOverheatReticleLabelY({
        ...base,
        bossActive: true,
        reticleY: 756,
        bossY: 756,
      });
      expect(bottomClampedY).toBeLessThanOrEqual(756 - 48 - 16);
      expect(bottomClampedY).toBeGreaterThanOrEqual(base.minY);
      expect(bottomClampedY).toBeLessThanOrEqual(DEFENSE_LINE_Y - 18);
    });

    it('guards non-finite bossX/bossY with calloutActive: true without corrupting layout or snapping to minY', () => {
      const base = {
        reticleX: 270,
        reticleY: 380,
        labelHalfW: 40,
        minY: 124,
        maxY: DEFENSE_LINE_Y - 6,
        bossMaxY: DEFENSE_LINE_Y - 18,
        bossWarnVisible: false,
        warnAvoidTop: 202,
        hintActive: false,
        hintY: 772,
        calloutActive: true,
        calloutX: 270,
        calloutY: 385,
        calloutHalfW: 52,
        bossActive: true,
        bossX: 270,
        bossY: 380,
        bossVisualRadius: 48,
      };

      const nanBossY = computeOverheatReticleLabelY({ ...base, bossY: Number.NaN });
      expect(Number.isFinite(nanBossY)).toBe(true);
      expect(nanBossY).toBe(408);

      const infBossY = computeOverheatReticleLabelY({ ...base, bossY: Number.POSITIVE_INFINITY });
      expect(Number.isFinite(infBossY)).toBe(true);
      expect(infBossY).toBe(408);

      const nanBossX = computeOverheatReticleLabelY({ ...base, bossX: Number.NaN });
      expect(Number.isFinite(nanBossX)).toBe(true);
      expect(nanBossX).toBe(408);
    });

    it('lands cleanly at y=298 below Boss Warning banner when bossWarnVisible blocks belowBossY and aboveBossY < minY instead of jumping to 802', () => {
      const y = computeOverheatReticleLabelY({
        reticleX: 270,
        reticleY: 190,
        labelHalfW: 40,
        minY: 142,
        maxY: DEFENSE_LINE_Y - 6,
        bossMaxY: DEFENSE_LINE_Y - 18,
        bossWarnVisible: true,
        warnAvoidTop: 202,
        hintActive: false,
        hintY: 772,
        calloutActive: false,
        calloutX: 270,
        calloutY: 318,
        calloutHalfW: 52,
        bossActive: true,
        bossX: 270,
        bossY: 190,
        bossVisualRadius: 50,
      });
      expect(y).toBe(298);

      // If Boss hull or active callout also occupies y=298, y=298 is NOT chosen erroneously
      const calloutOn298Y = computeOverheatReticleLabelY({
        reticleX: 270,
        reticleY: 190,
        labelHalfW: 40,
        minY: 142,
        maxY: DEFENSE_LINE_Y - 6,
        bossMaxY: DEFENSE_LINE_Y - 18,
        bossWarnVisible: true,
        warnAvoidTop: 202,
        hintActive: false,
        hintY: 772,
        calloutActive: true,
        calloutX: 270,
        calloutY: 294,
        calloutHalfW: 52,
        bossActive: true,
        bossX: 270,
        bossY: 190,
        bossVisualRadius: 50,
      });
      expect(Math.abs(calloutOn298Y - 294)).toBeGreaterThanOrEqual(24);
      expect(calloutOn298Y).toBeGreaterThanOrEqual(298);
    });

    it('live renderWorld with Breachfang + "冲锋打断!" keeps overheatReticleLabel 100% clear of BOTH Boss hull and callout', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = createSimState(7320, {
          totalTides: 15,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        s.sim.phase = 'combat';
        const breachfang: Asher = {
          id: 9001,
          kind: 'tidebringer-breachfang',
          name: '执潮者 · 蚀壁',
          tidebringerId: 'tidebringer-breachfang',
          archetype: 'warden',
          isBoss: true,
          x: 270,
          y: 380,
          vx: 0,
          vy: 0,
          radius: 48,
          hp: 5000,
          maxHp: 5000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          hardness: 0.35,
          speed: 0,
          contactDamage: 20,
          reward: 0,
          formIndex: 1,
          hitFlashMs: 0,
          entranceComplete: true,
          phaseTransitionTicks: 0,
          chargeInterruptStaggerTicks: 90,
        };
        s.sim.ashers = [breachfang];
        s.sim.turret.overheated = true;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
        s.bossBarBoundsApplied = true;
        s.aimX = 270;
        s.aimY = 380;

        // Trigger active Boss counterplay callout ("冲锋打断!") right above Breachfang
        s.showBossCounterplayCallout('冲锋打断!', 270, 380, '#67e8f9', 1200, 'interrupt');
        expect(s.sweepCalloutTimerMs).toBeGreaterThan(0);
        expect(s.sweepCalloutLabel.visible).toBe(true);

        s.renderWorld(1);
        const visualRadius = computeBossVisualRadius(breachfang.radius);
        expect(s.overheatReticleLabel.visible).toBe(true);
        expect(Math.abs(s.overheatReticleLabel.y - 380)).toBeGreaterThanOrEqual(visualRadius + 16);
        expect(
          Math.abs(s.overheatReticleLabel.y - s.sweepCalloutLabel.y),
        ).toBeGreaterThanOrEqual(24);
        expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(124);
        expect(s.overheatReticleLabel.y).toBeLessThanOrEqual(DEFENSE_LINE_Y - 18);

        // Aiming clear of Breachfang on far-left lane returns to normal reticleY + 28
        s.aimX = 90;
        s.aimY = 380;
        s.renderWorld(1);
        expect(s.overheatReticleLabel.y).toBe(408);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('6. R3 Subtle Non-Strobing Reticle Throttle Gear-Shift Micro-Cue (160ms, WCAG |ΔL| < 0.085, zero-GC)', () => {
    it('arms directional 160ms peripheral chevron cue on combat W/S/Up/Down/wheel shifts, decays via monotonic wallSafeDt, and clears on reset/non-combat', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;
      const mkWheel = (deltaY: number) => ({ deltaY, deltaMode: 0, preventDefault: vi.fn() });

      try {
        s.sim.phase = 'combat';
        s.sim.turret.throttleTier = 1;
        scene.update(1000, fixedDtMs); // seed clock

        // W upshift -> arms 160ms dir=+1
        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        expect(s.reticleThrottleShiftMs).toBe(160);
        expect(s.reticleThrottleShiftDir).toBe(1);

        // Spoofed inflated delta (wall +4ms, delta = 50ms) decays strictly by 4ms
        scene.update(1004, 50);
        expect(s.reticleThrottleShiftMs).toBeCloseTo(156, 5);
        expect(s.reticleThrottleShiftDir).toBe(1);

        // Backwards timestamp decays by 0ms
        scene.update(990, 50);
        expect(s.reticleThrottleShiftMs).toBeCloseTo(156, 5);

        // Downshift via wheel down (+120px) switches cleanly to dir=-1, 160ms
        s.game.canvas.dispatch('wheel', mkWheel(120));
        expect(s.reticleThrottleShiftMs).toBe(160);
        expect(s.reticleThrottleShiftDir).toBe(-1);

        // Decays cleanly to 0 after >= 160ms wall time & resets dir to 0
        for (let t = 1044; t <= 1204; t += 40) {
          scene.update(t, 40);
        }
        expect(s.reticleThrottleShiftMs).toBe(0);
        expect(s.reticleThrottleShiftDir).toBe(0);

        // Clamped boundary no-op (tier=0 + S downshift) does NOT arm cue
        s.sim.turret.throttleTier = 0;
        s.keysByCode.get(83)?.emit('down', {}, { repeat: false });
        expect(s.reticleThrottleShiftMs).toBe(0);
        expect(s.reticleThrottleShiftDir).toBe(0);

        // Non-combat (intermission) does NOT arm cue
        s.sim.phase = 'intermission';
        s.sim.turret.throttleTier = 1;
        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        expect(s.reticleThrottleShiftMs).toBe(0);
        expect(s.reticleThrottleShiftDir).toBe(0);

        // Lifecycle resets clear cue immediately
        s.sim.phase = 'combat';
        s.sim.turret.throttleTier = 1;
        s.keysByCode.get(38)?.emit('down', {}, { repeat: false }); // ArrowUp
        expect(s.reticleThrottleShiftMs).toBe(160);
        s.openArmory(0);
        expect(s.reticleThrottleShiftMs).toBe(0);
        expect(s.reticleThrottleShiftDir).toBe(0);
        s.armoryOpen = false;

        s.keysByCode.get(40)?.emit('down', {}, { repeat: false }); // ArrowDown
        expect(s.reticleThrottleShiftMs).toBe(160);
        s.enterUpgradePhase();
        expect(s.reticleThrottleShiftMs).toBe(0);
        expect(s.reticleThrottleShiftDir).toBe(0);

        s.sim.phase = 'combat';
        s.sim.turret.throttleTier = 1;
        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        expect(s.reticleThrottleShiftMs).toBe(160);
        s.freezeEndPhaseVisuals('defeat');
        expect(s.reticleThrottleShiftMs).toBe(0);

        s.sim.phase = 'combat';
        s.sim.turret.throttleTier = 1;
        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        expect(s.reticleThrottleShiftMs).toBe(160);
        s.startNewRun(7330);
        expect(s.reticleThrottleShiftMs).toBe(0);
        expect(s.reticleThrottleShiftDir).toBe(0);

        s.sim.phase = 'combat';
        s.sim.turret.throttleTier = 1;
        s.keysByCode.get(87)?.emit('down', {}, { repeat: false });
        expect(s.reticleThrottleShiftMs).toBe(160);
      } finally {
        scene.events.emit('shutdown');
      }
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);
    });

    it('renders zero-strokePath peripheral chevrons with directional nudge, steady alpha <= 0.32 for Flash-OFF & reducedMotion, monotonic Flash 0%..100%, and strict |ΔL| < 0.085 across all surfaces', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      const srgbToLin = (c: number) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      const rgbLum = (rgb: readonly [number, number, number]) =>
        0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
      const unpack = (h: number) => [(h >>> 16) & 255, (h >>> 8) & 255, h & 255] as const;
      const blendF = (fg: number, a: number, bg: readonly [number, number, number]) => {
        const [r, g, b] = unpack(fg);
        return [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)] as const;
      };
      const blend8 = (fg: number, a: number, bg: readonly [number, number, number]) => {
        const [r, g, b] = unpack(fg);
        return [
          Math.round(r * a + bg[0] * (1 - a)),
          Math.round(g * a + bg[1] * (1 - a)),
          Math.round(b * a + bg[2] * (1 - a)),
        ] as const;
      };

      type Pt = { readonly x: number; readonly y: number };
      const cross2 = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
      const toCcwTri = (t: {
        x0: number;
        y0: number;
        x1: number;
        y1: number;
        x2: number;
        y2: number;
      }): [Pt, Pt, Pt] | null => {
        const p0: Pt = { x: t.x0, y: t.y0 };
        const p1: Pt = { x: t.x1, y: t.y1 };
        const p2: Pt = { x: t.x2, y: t.y2 };
        const area2 = cross2(p1.x - p0.x, p1.y - p0.y, p2.x - p0.x, p2.y - p0.y);
        if (Math.abs(area2) <= 1e-12) return null;
        return area2 > 0 ? [p0, p1, p2] : [p0, p2, p1];
      };
      const triIntersectionArea = (
        a: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number },
        b: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number },
      ): number => {
        const triA = toCcwTri(a);
        const triB = toCcwTri(b);
        if (!triA || !triB) return 0;
        let poly: Pt[] = [triA[0], triA[1], triA[2]];
        for (let e = 0; e < 3; e += 1) {
          const c0 = triB[e]!;
          const c1 = triB[(e + 1) % 3]!;
          const cx = c1.x - c0.x;
          const cy = c1.y - c0.y;
          const input = poly;
          poly = [];
          if (input.length === 0) return 0;
          for (let i = 0; i < input.length; i += 1) {
            const sPt = input[i]!;
            const ePt = input[(i + 1) % input.length]!;
            const sIn = cross2(cx, cy, sPt.x - c0.x, sPt.y - c0.y) >= 0;
            const eIn = cross2(cx, cy, ePt.x - c0.x, ePt.y - c0.y) >= 0;
            const clipHit = (): Pt => {
              const dx = ePt.x - sPt.x;
              const dy = ePt.y - sPt.y;
              const denom = cross2(dx, dy, cx, cy);
              if (Math.abs(denom) <= 1e-15) return sPt;
              const t = cross2(c0.x - sPt.x, c0.y - sPt.y, cx, cy) / denom;
              return { x: sPt.x + t * dx, y: sPt.y + t * dy };
            };
            if (eIn) {
              if (!sIn) poly.push(clipHit());
              poly.push(ePt);
            } else if (sIn) {
              poly.push(clipHit());
            }
          }
        }
        if (poly.length < 3) return 0;
        let area2 = 0;
        for (let i = 0; i < poly.length; i += 1) {
          const p = poly[i]!;
          const q = poly[(i + 1) % poly.length]!;
          area2 += p.x * q.y - q.x * p.y;
        }
        return Math.abs(area2) * 0.5;
      };
      const totalTriArea = (
        tris: ReadonlyArray<{
          x0: number;
          y0: number;
          x1: number;
          y1: number;
          x2: number;
          y2: number;
        }>,
      ): number =>
        tris.reduce(
          (acc, t) =>
            acc + Math.abs(cross2(t.x1 - t.x0, t.y1 - t.y0, t.x2 - t.x0, t.y2 - t.y0)) * 0.5,
          0,
        );
      const totalTriOverlapArea = (
        tris: ReadonlyArray<{
          x0: number;
          y0: number;
          x1: number;
          y1: number;
          x2: number;
          y2: number;
        }>,
      ): number => {
        let sum = 0;
        for (let i = 0; i < tris.length; i += 1) {
          for (let j = i + 1; j < tris.length; j += 1) {
            sum += triIntersectionArea(tris[i]!, tris[j]!);
          }
        }
        return sum;
      };

      try {
        s.sim.phase = 'combat';
        s.sim.ashers = [];
        s.sim.turret.overheated = false;
        s.aimX = 270;
        s.aimY = 360;
        s.fxGfx.recordTriangles = true;

        const collectShiftTris = () =>
          s.fxGfx.triangles.filter((tri) => {
            const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
            const dx = Math.abs(cx - 270);
            const dy = Math.abs(cy - 360);
            return dx >= 19 && dx <= 28 && dy <= 10;
          });

        // 1. Directional nudge: upshift (+1) sits above reticleY, downshift (-1) sits below reticleY, reducedMotion stays centered
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.prefersReducedMotion = false;
        s.reticleThrottleShiftMs = 160;
        s.reticleThrottleShiftDir = 1;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        const upTris = collectShiftTris();
        expect(upTris).toHaveLength(8);
        expect(totalTriArea(upTris)).toBeCloseTo(43.9436, 2);
        expect(totalTriOverlapArea(upTris), 'upshift chevron zero self-overlap').toBeLessThanOrEqual(1e-6);
        const upMeanY =
          upTris.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / upTris.length;
        expect(upMeanY).toBeLessThan(360);

        s.reticleThrottleShiftMs = 160;
        s.reticleThrottleShiftDir = -1;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        const downTris = collectShiftTris();
        expect(downTris).toHaveLength(8);
        expect(totalTriArea(downTris)).toBeCloseTo(43.9436, 2);
        expect(totalTriOverlapArea(downTris), 'downshift chevron zero self-overlap').toBeLessThanOrEqual(1e-6);
        const downMeanY =
          downTris.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / downTris.length;
        expect(downMeanY).toBeGreaterThan(360);
        expect(upTris[0]!.color).not.toBe(downTris[0]!.color);

        // reducedMotion = true: steady calm alpha <= 0.32 AND zero vertical motion nudge (centered at 360)
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion: true,
        };
        s.reticleThrottleShiftMs = 160;
        s.reticleThrottleShiftDir = 1;
        s.fxGfx.clear();
        s.renderWorld(1);
        const rmTris = collectShiftTris();
        expect(rmTris).toHaveLength(8);
        expect(totalTriOverlapArea(rmTris), 'reducedMotion chevron zero self-overlap').toBeLessThanOrEqual(1e-6);
        const rmMeanY =
          rmTris.reduce((acc, t) => acc + (t.y0 + t.y1 + t.y2) / 3, 0) / rmTris.length;
        expect(rmMeanY).toBeCloseTo(360, 0);
        for (const t of rmTris) {
          expect(t.alpha).toBeLessThanOrEqual(0.32);
        }

        // 2. WCAG 2.1 SC 2.3.1 audit across Flash 0%..100%, reducedMotion, ALL 6+ road surfaces, #bc8025 hazard stripe, & 1x/2x Warder/Bulwark/emerald-teal auras
        const flashLevels = [
          { flashEnabled: false, flashIntensity: 0, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 0.25, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 0.5, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
        ] as const;
        const auraLayers = [
          { tag: 'warder', hex: 0x67e8f9, alpha: 0.14 },
          { tag: 'bulwarkBlue', hex: 0x38bdf8, alpha: 0.14 },
          { tag: 'bulwarkAmber', hex: 0xfbbf24, alpha: 0.18 },
          { tag: 'emeraldTeal', hex: 0x2dd4bf, alpha: 0.14 },
        ] as const;
        const surfaces: Array<{
          label: string;
          rgbF: readonly [number, number, number];
          rgb8: readonly [number, number, number];
        }> = [];
        for (const hex of [
          0x181c23,
          0x1e2027,
          0x25282f,
          0x2f343e,
          0x333845,
          0x464b56,
          0x4e5460,
          0xbc8025,
        ] as const) {
          const baseRgb = unpack(hex);
          surfaces.push({ label: `#${hex.toString(16)}`, rgbF: baseRgb, rgb8: baseRgb });
          for (const aura of auraLayers) {
            const f1 = blendF(aura.hex, aura.alpha, baseRgb);
            const b1 = blend8(aura.hex, aura.alpha, baseRgb);
            surfaces.push({ label: `#${hex.toString(16)}+1x${aura.tag}`, rgbF: f1, rgb8: b1 });
            const f2 = blendF(aura.hex, aura.alpha, f1);
            const b2 = blend8(aura.hex, aura.alpha, b1);
            surfaces.push({ label: `#${hex.toString(16)}+2x${aura.tag}`, rgbF: f2, rgb8: b2 });
          }
        }

        for (const dir of [1, -1] as const) {
          const sampled: Array<{
            fi: number;
            reducedMotion: boolean;
            color: number;
            alpha: number;
          }> = [];
          for (const lvl of flashLevels) {
            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: lvl.flashEnabled,
              flashIntensity: lvl.flashIntensity,
              reducedMotion: lvl.reducedMotion,
            };
            s.prefersReducedMotion = false;
            s.reticleThrottleShiftMs = 160;
            s.reticleThrottleShiftDir = dir;
            s.fxGfx.clear();
            s.renderWorld(1);
            expect(s.fxGfx.strokePathCalls).toBe(0);
            const tris = collectShiftTris();
            expect(tris).toHaveLength(8);
            expect(
              totalTriOverlapArea(tris),
              `dir=${dir} fi=${lvl.flashIntensity} rm=${lvl.reducedMotion} zero self-overlap`,
            ).toBeLessThanOrEqual(1e-6);
            if (!lvl.flashEnabled || lvl.reducedMotion) {
              expect(tris[0]!.alpha).toBeLessThanOrEqual(0.32);
            }
            sampled.push({
              fi: lvl.flashIntensity,
              reducedMotion: lvl.reducedMotion,
              color: tris[0]!.color,
              alpha: tris[0]!.alpha,
            });
          }

          for (const surf of surfaces) {
            const bgLumF = rgbLum(surf.rgbF);
            const bgLum8 = rgbLum(surf.rgb8);
            let prevF = -1;
            let prev8 = -1;
            for (const pt of sampled) {
              const lf = rgbLum(blendF(pt.color, pt.alpha, surf.rgbF));
              const l8 = rgbLum(blend8(pt.color, pt.alpha, surf.rgb8));
              expect(
                Math.abs(lf - bgLumF),
                `dir=${dir} ${surf.label} fi=${pt.fi} rm=${pt.reducedMotion} float |ΔL| < 0.085`,
              ).toBeLessThan(0.085);
              expect(
                Math.abs(l8 - bgLum8),
                `dir=${dir} ${surf.label} fi=${pt.fi} rm=${pt.reducedMotion} 8-bit |ΔL| < 0.085`,
              ).toBeLessThan(0.085);
              if (!pt.reducedMotion && !surf.label.startsWith('#bc8025+')) {
                expect(lf).toBeGreaterThanOrEqual(prevF - 1e-9);
                expect(l8).toBeGreaterThanOrEqual(prev8 - 1e-9);
                prevF = lf;
                prev8 = l8;
              }
            }
          }
        }
        s.fxGfx.recordTriangles = false;
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('7. Tactile Reticle Recoil Kick + 5-Tier Diagonal Hit-Confirm Micro-Ticks', () => {
    const collectCardinalFgTicks = (
      rects: ReadonlyArray<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>,
      rx: number,
      ry: number,
    ) => {
      const horiz = rects.filter(
        (r) =>
          Math.abs(r.w - 9) < 1e-6 &&
          Math.abs(r.h - 1.6) < 1e-6 &&
          Math.abs(r.y - (ry - 0.8)) < 1e-6,
      );
      const vert = rects.filter(
        (r) =>
          Math.abs(r.w - 1.6) < 1e-6 &&
          Math.abs(r.h - 9) < 1e-6 &&
          Math.abs(r.x - (rx - 0.8)) < 1e-6,
      );
      const left = horiz.find((r) => r.x < rx);
      const right = horiz.find((r) => r.x > rx);
      const top = vert.find((r) => r.y < ry);
      const bottom = vert.find((r) => r.y > ry);
      return { left, right, top, bottom };
    };

    const collectCardinalBackTicks = (
      rects: ReadonlyArray<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>,
      rx: number,
      ry: number,
      thick: number,
    ) => {
      const horiz = rects.filter(
        (r) =>
          r.color === 0x090b10 &&
          Math.abs(r.w - 10) < 1e-6 &&
          Math.abs(r.h - thick) < 1e-6 &&
          Math.abs(r.y - (ry - thick * 0.5)) < 1e-6,
      );
      const vert = rects.filter(
        (r) =>
          r.color === 0x090b10 &&
          Math.abs(r.w - thick) < 1e-6 &&
          Math.abs(r.h - 10) < 1e-6 &&
          Math.abs(r.x - (rx - thick * 0.5)) < 1e-6,
      );
      return {
        left: horiz.find((r) => r.x < rx),
        right: horiz.find((r) => r.x > rx),
        top: vert.find((r) => r.y < ry),
        bottom: vert.find((r) => r.y > ry),
      };
    };

    it('expands all 4 cardinal crosshair ticks symmetrically per turret weight tier and Redline (+0.6px, <= 3.00px cap), mirrors on Boss-warn HUD, adds 0 draw calls, and stays strictly 0px when overheated/non-combat/armory/reducedMotion/non-finite', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        const turretOrder: readonly TurretId[] = [
          'ashrain',
          'ashlance',
          'tidereel',
          'cinderlob',
          'mawbore',
          'ridgebreaker',
        ];
        const rx = 270;
        const ry = 360;
        const kicksByTurret: Record<string, number> = {};

        for (const turretId of turretOrder) {
          const def = TURRET_BY_ID[turretId];
          s.sim = createSimState(7401, {
            ...turretDefToCreateSimOptions(def),
            totalTides: 3,
          });
          s.sim.phase = 'combat';
          s.sim.ashers = [];
          s.sim.turret.overheated = false;
          s.sim.turret.inRedlineZone = false;
          s.armoryOpen = false;
          s.prefersReducedMotion = false;
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };
          s.aimX = rx;
          s.aimY = ry;

          // Baseline (recoil = 0)
          s.sim.turret.recoil = 0;
          s.fxGfx.recordRects = true;
          s.fxGfx.clear();
          s.renderWorld(1);
          const baseRectCount = s.fxGfx.rects.length;
          const baseFg = collectCardinalFgTicks(s.fxGfx.rects, rx, ry);
          expect(baseFg.left?.x).toBeCloseTo(rx - 15, 6);
          expect(baseFg.right?.x).toBeCloseTo(rx + 6, 6);
          expect(baseFg.top?.y).toBeCloseTo(ry - 15, 6);
          expect(baseFg.bottom?.y).toBeCloseTo(ry + 6, 6);

          // Full recoil (recoil = 1, non-redline)
          s.sim.turret.recoil = 1;
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.rects.length, `${turretId} zero extra draw calls`).toBe(baseRectCount);

          const kickedFg = collectCardinalFgTicks(s.fxGfx.rects, rx, ry);
          const kickedBack = collectCardinalBackTicks(s.fxGfx.rects, rx, ry, 3.6);
          expect(kickedFg.left).toBeDefined();
          expect(kickedFg.right).toBeDefined();
          expect(kickedFg.top).toBeDefined();
          expect(kickedFg.bottom).toBeDefined();
          expect(kickedBack.left).toBeDefined();
          expect(kickedBack.right).toBeDefined();
          expect(kickedBack.top).toBeDefined();
          expect(kickedBack.bottom).toBeDefined();

          const kickLeft = rx - 15 - kickedFg.left!.x;
          const kickRight = kickedFg.right!.x - (rx + 6);
          const kickTop = ry - 15 - kickedFg.top!.y;
          const kickBottom = kickedFg.bottom!.y - (ry + 6);
          expect(kickLeft).toBeGreaterThan(1.0);
          expect(kickRight).toBeCloseTo(kickLeft, 6);
          expect(kickTop).toBeCloseTo(kickLeft, 6);
          expect(kickBottom).toBeCloseTo(kickLeft, 6);

          // Dark backing ticks move identically to preserve 0.5px border
          expect(rx - 15.5 - kickedBack.left!.x).toBeCloseTo(kickLeft, 6);
          expect(kickedBack.right!.x - (rx + 5.5)).toBeCloseTo(kickLeft, 6);
          expect(ry - 15.5 - kickedBack.top!.y).toBeCloseTo(kickLeft, 6);
          expect(kickedBack.bottom!.y - (ry + 5.5)).toBeCloseTo(kickLeft, 6);

          kicksByTurret[turretId] = kickLeft;

          // Redline active (+0.6px * recoilNorm extra punch, hard-capped <= 3.00px)
          s.sim.turret.inRedlineZone = true;
          s.sim.turret.recoil = 1;
          s.fxGfx.clear();
          s.renderWorld(1);
          const redlineFg = collectCardinalFgTicks(s.fxGfx.rects, rx, ry);
          const redlineKick = rx - 15 - redlineFg.left!.x;
          expect(redlineKick - kickLeft, `${turretId} redline +0.6px`).toBeCloseTo(0.6, 5);
          expect(redlineKick, `${turretId} redline hard cap <= 3.00px`).toBeLessThanOrEqual(3.0 + 1e-6);

          s.sim.turret.recoil = 0.5;
          s.fxGfx.clear();
          s.renderWorld(1);
          const halfRedlineFg = collectCardinalFgTicks(s.fxGfx.rects, rx, ry);
          expect(rx - 15 - halfRedlineFg.left!.x).toBeCloseTo((kickLeft + 0.6) * 0.5, 5);
        }

        // Monotonic calibrated tier progression [3.5..11.5] -> [1.10..2.40] (Redline <= 3.00px):
        // ashrain 1.10 < ashlance 1.50625 < tidereel 1.5875 < cinderlob 1.750 < mawbore 2.2375 < ridgebreaker 2.400
        expect(kicksByTurret.ashrain!).toBeCloseTo(1.1, 5);
        expect(kicksByTurret.ashlance!).toBeGreaterThan(kicksByTurret.ashrain!);
        expect(kicksByTurret.ashlance!).toBeCloseTo(1.50625, 5);
        expect(kicksByTurret.tidereel!).toBeGreaterThan(kicksByTurret.ashlance!);
        expect(kicksByTurret.tidereel!).toBeCloseTo(1.5875, 5);
        expect(kicksByTurret.cinderlob!).toBeGreaterThan(kicksByTurret.tidereel!);
        expect(kicksByTurret.cinderlob!).toBeCloseTo(1.75, 5);
        expect(kicksByTurret.mawbore!).toBeGreaterThan(kicksByTurret.cinderlob!);
        expect(kicksByTurret.mawbore!).toBeCloseTo(2.2375, 5);
        expect(kicksByTurret.ridgebreaker!).toBeGreaterThan(kicksByTurret.mawbore!);
        expect(kicksByTurret.ridgebreaker!).toBeCloseTo(2.4, 5);

        // Boss-warn HUD mirror replicates exact recoil kick on hudGfx
        const warnRx = 270;
        const warnRy = 250;
        s.aimX = warnRx;
        s.aimY = warnRy;
        s.sim.phase = 'combat';
        s.sim.turret.overheated = false;
        s.sim.turret.inRedlineZone = true;
        s.sim.turret.recoil = 1;
        const presState = s.bossPresentation.getState();
        presState.warning.warningActive = true;
        presState.warning.bannerAlpha = 1;
        presState.warning.bannerSlideOffsetY = 0;

        s.fxGfx.clear();
        s.renderWorld(1);
        const worldKick = warnRx - 15 - collectCardinalFgTicks(s.fxGfx.rects, warnRx, warnRy).left!.x;
        expect(worldKick).toBeCloseTo(kicksByTurret.ridgebreaker! + 0.6, 5);
        expect(worldKick).toBeCloseTo(3.0, 5);

        s.hudGfx.recordRects = true;
        s.hudGfx.clear();
        s.renderHud();
        const hudFg = collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy);
        const hudBack = collectCardinalBackTicks(s.hudGfx.rects, warnRx, warnRy, 3.2);
        expect(hudFg.left).toBeDefined();
        expect(warnRx - 15 - hudFg.left!.x).toBeCloseTo(worldKick, 5);
        expect(hudFg.right!.x - (warnRx + 6)).toBeCloseTo(worldKick, 5);
        expect(warnRy - 15 - hudFg.top!.y).toBeCloseTo(worldKick, 5);
        expect(hudFg.bottom!.y - (warnRy + 6)).toBeCloseTo(worldKick, 5);
        expect(warnRx - 15.5 - hudBack.left!.x).toBeCloseTo(worldKick, 5);
        expect(hudBack.right!.x - (warnRx + 5.5)).toBeCloseTo(worldKick, 5);

        // Minor Test Hardening: calling renderHud() DIRECTLY after toggling overheated / armoryOpen / reducedMotion
        // WITHOUT calling renderWorld() first MUST NOT leak stale lastReticleRecoilKickPx!
        expect(s.lastReticleRecoilKickPx).toBeCloseTo(worldKick, 5);
        expect(s.lastReticleRecoilKickPx).toBeGreaterThan(0);

        s.sim.turret.overheated = true;
        s.hudGfx.clear();
        s.renderHud();
        const staleOverheatHudFg = collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy);
        expect(staleOverheatHudFg.left?.x, 'direct renderHud overheated left=0px').toBeCloseTo(warnRx - 15, 6);
        expect(staleOverheatHudFg.right?.x, 'direct renderHud overheated right=0px').toBeCloseTo(warnRx + 6, 6);
        expect(staleOverheatHudFg.top?.y, 'direct renderHud overheated top=0px').toBeCloseTo(warnRy - 15, 6);
        expect(staleOverheatHudFg.bottom?.y, 'direct renderHud overheated bottom=0px').toBeCloseTo(warnRy + 6, 6);
        s.sim.turret.overheated = false;
        expect(s.lastReticleRecoilKickPx).toBeGreaterThan(0);

        s.armoryOpen = true;
        s.hudGfx.clear();
        s.renderHud();
        const staleArmoryHudFg = collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy);
        expect(staleArmoryHudFg.left, 'direct renderHud armoryOpen omits ghost reticle').toBeUndefined();
        expect(staleArmoryHudFg.right).toBeUndefined();
        expect(staleArmoryHudFg.top).toBeUndefined();
        expect(staleArmoryHudFg.bottom).toBeUndefined();
        s.armoryOpen = false;
        expect(s.lastReticleRecoilKickPx).toBeGreaterThan(0);

        s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: true };
        s.hudGfx.clear();
        s.renderHud();
        const staleRmHudFg = collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy);
        expect(staleRmHudFg.left?.x, 'direct renderHud reducedMotion left=0px').toBeCloseTo(warnRx - 15, 6);
        expect(staleRmHudFg.right?.x, 'direct renderHud reducedMotion right=0px').toBeCloseTo(warnRx + 6, 6);
        expect(staleRmHudFg.top?.y, 'direct renderHud reducedMotion top=0px').toBeCloseTo(warnRy - 15, 6);
        expect(staleRmHudFg.bottom?.y, 'direct renderHud reducedMotion bottom=0px').toBeCloseTo(warnRy + 6, 6);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };
        expect(s.lastReticleRecoilKickPx).toBeGreaterThan(0);

        s.prefersReducedMotion = true;
        s.hudGfx.clear();
        s.renderHud();
        const stalePrefRmHudFg = collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy);
        expect(stalePrefRmHudFg.left?.x, 'direct renderHud prefersReducedMotion left=0px').toBeCloseTo(warnRx - 15, 6);
        s.prefersReducedMotion = false;

        s.sim.phase = 'intermission';
        s.hudGfx.clear();
        s.renderHud();
        const staleIntermissionHudFg = collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy);
        expect(staleIntermissionHudFg.left?.x, 'direct renderHud intermission left=0px').toBeCloseTo(warnRx - 15, 6);
        s.sim.phase = 'combat';

        // Strictly 0px in overheated, non-combat, armoryOpen, reducedMotion, prefersReducedMotion, and non-finite recoil
        const assertZeroKick = (label: string) => {
          s.fxGfx.clear();
          s.renderWorld(1);
          const fg = collectCardinalFgTicks(s.fxGfx.rects, warnRx, warnRy);
          expect(fg.left?.x, `${label} world left=0px`).toBeCloseTo(warnRx - 15, 6);
          expect(fg.right?.x, `${label} world right=0px`).toBeCloseTo(warnRx + 6, 6);
          expect(fg.top?.y, `${label} world top=0px`).toBeCloseTo(warnRy - 15, 6);
          expect(fg.bottom?.y, `${label} world bottom=0px`).toBeCloseTo(warnRy + 6, 6);
        };

        s.sim.turret.overheated = true;
        assertZeroKick('overheated');
        s.hudGfx.clear();
        s.renderHud();
        expect(collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy).left?.x).toBeCloseTo(warnRx - 15, 6);
        s.sim.turret.overheated = false;

        s.sim.phase = 'intermission';
        assertZeroKick('intermission');
        s.sim.phase = 'combat';

        s.armoryOpen = true;
        assertZeroKick('armoryOpen');
        s.armoryOpen = false;

        s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: true };
        assertZeroKick('accessibility.reducedMotion');
        s.hudGfx.clear();
        s.renderHud();
        expect(collectCardinalFgTicks(s.hudGfx.rects, warnRx, warnRy).left?.x).toBeCloseTo(warnRx - 15, 6);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };

        s.prefersReducedMotion = true;
        assertZeroKick('prefersReducedMotion');
        s.prefersReducedMotion = false;

        s.sim.turret.recoil = Number.NaN;
        assertZeroKick('NaN recoil');
        s.sim.turret.recoil = Number.POSITIVE_INFINITY;
        assertZeroKick('Infinity recoil');

        presState.warning.warningActive = false;
        s.fxGfx.recordRects = false;
        s.hudGfx.recordRects = false;
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('resolves all 5 hit-confirm tiers via consumeSimEvents with same-tick priority, cross-tick hold protection (45ms), overheat clear, monotonic safeStrobeDtMs decay, and all lifecycle resets', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      const mkHit = (
        overrides: {
          targetId?: number;
          isCrit?: boolean;
          shieldDamage?: number;
          hpDamage?: number;
          damage?: number;
        } = {},
      ): SimEvent => ({
        type: 'hit',
        tick: 10,
        targetId: overrides.targetId ?? 101,
        x: 270,
        y: 360,
        damage: overrides.damage ?? 20,
        isCrit: overrides.isCrit ?? false,
        shieldDamage: overrides.shieldDamage ?? 0,
        hpDamage: overrides.hpDamage ?? 20,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 60,
      });

      const mkKill = (overrides: { targetId?: number; isCrit?: boolean } = {}): SimEvent => ({
        type: 'kill',
        tick: 10,
        targetId: overrides.targetId ?? 101,
        kind: 'crawler',
        x: 270,
        y: 360,
        radius: 17,
        reward: 10,
        isBoss: false,
        isSplit: false,
        overkillDamage: 4,
        angle: -Math.PI / 2,
        isCrit: overrides.isCrit ?? false,
      });

      const mkAsher = (
        overrides: {
          id?: number;
          kind?: string;
          x?: number;
          y?: number;
          radius?: number;
          hp?: number;
          maxHp?: number;
          shield?: number;
          maxShield?: number;
          shieldBlocksPierce?: boolean;
        } = {},
      ): Asher => ({
        id: overrides.id ?? 101,
        kind: overrides.kind ?? 'crawler',
        name: overrides.kind ?? 'crawler',
        archetype: 'crawler',
        isBoss: false,
        formIndex: 0,
        x: overrides.x ?? 270,
        y: overrides.y ?? 360,
        vx: 0,
        vy: 0,
        radius: overrides.radius ?? 17,
        hp: overrides.hp ?? 80,
        maxHp: overrides.maxHp ?? 100,
        shield: overrides.shield ?? 0,
        maxShield: overrides.maxShield ?? 0,
        armor: 0,
        hardness: 0,
        speed: 0,
        contactDamage: 10,
        reward: 5,
        hitFlashMs: 0,
        ...(overrides.shieldBlocksPierce !== undefined
          ? { shieldBlocksPierce: overrides.shieldBlocksPierce }
          : {}),
      });

      try {
        s.sim = createSimState(7402, {
          totalTides: 3,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        s.sim.phase = 'combat';
        s.sim.turret.overheated = false;
        s.sim.turret.inRedlineZone = false;
        s.sim.ashers = [mkAsher({ id: 101, shield: 0 })];
        scene.update(1000, fixedDtMs); // seed monotonic wall clock

        // 1. Tier 1: normal_hit (95ms)
        s.consumeSimEvents([mkHit({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(1);
        expect(s.reticleHitConfirmMs).toBe(95);
        expect(s.reticleHitConfirmTotalMs).toBe(95);

        // 2. Tier 2: redline_hit (105ms) escalates over active Tier 1
        s.sim.turret.inRedlineZone = true;
        s.consumeSimEvents([mkHit({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(2);
        expect(s.reticleHitConfirmMs).toBe(105);
        expect(s.reticleHitConfirmTotalMs).toBe(105);
        s.sim.turret.inRedlineZone = false;

        // 3. Tier 3: shield_block (115ms) escalates over Tier 2
        s.sim.ashers = [mkAsher({ id: 102, kind: 'slag-aegis', shield: 60, maxShield: 100, shieldBlocksPierce: true })];
        s.consumeSimEvents([mkHit({ targetId: 102, shieldDamage: 20, hpDamage: 0 })]);
        expect(s.reticleHitConfirmKind).toBe(3);
        expect(s.reticleHitConfirmMs).toBe(115);
        expect(s.reticleHitConfirmTotalMs).toBe(115);

        // 4a. Tier 4: shield_shatter (130ms) escalates over Tier 3 when shield breaks to 0
        s.sim.ashers = [mkAsher({ id: 102, kind: 'slag-aegis', shield: 0, maxShield: 100, shieldBlocksPierce: true })];
        s.consumeSimEvents([mkHit({ targetId: 102, shieldDamage: 20, hpDamage: 5 })]);
        expect(s.reticleHitConfirmKind).toBe(4);
        expect(s.reticleHitConfirmMs).toBe(130);
        expect(s.reticleHitConfirmTotalMs).toBe(130);

        // 4b. Tier 4: crit (130ms)
        s.reticleHitConfirmMs = 0;
        s.reticleHitConfirmKind = 0;
        s.sim.ashers = [mkAsher({ id: 101 })];
        s.consumeSimEvents([mkHit({ targetId: 101, isCrit: true })]);
        expect(s.reticleHitConfirmKind).toBe(4);
        expect(s.reticleHitConfirmMs).toBe(130);
        expect(s.reticleHitConfirmTotalMs).toBe(130);

        // 5. Tier 5: kill (145ms) escalates over Tier 4
        s.consumeSimEvents([mkKill({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(5);
        expect(s.reticleHitConfirmMs).toBe(145);
        expect(s.reticleHitConfirmTotalMs).toBe(145);

        // 6. Real full-sim isPierceBlockedHit against slag-aegis arms Tier 3 (115ms)
        const aegisScene = new AshtideScene();
        aegisScene.create();
        const aProbe = aegisScene as unknown as SceneProbe;
        try {
          aProbe.sim = createSimState(7403, {
            ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
            totalTides: 3,
            tideProvider: makeStaticTideProvider(
              { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
              { count: 1, startDelayTicks: 9999 },
            ),
          });
          aProbe.sim.phase = 'combat';
          aProbe.sim.turret.overheated = false;
          aProbe.sim.turret.inRedlineZone = false;
          aProbe.sim.turret.spec = { ...aProbe.sim.turret.spec, critChance: 0 };
          aProbe.sim.turret.aimAngle = -Math.PI / 2;
          aProbe.sim.turret.fireCooldown = 0;
          aProbe.aimX = TURRET_X;
          aProbe.aimY = 360;
          aProbe.sim.ashers = [
            mkAsher({
              id: 501,
              kind: 'slag-aegis',
              x: TURRET_X,
              y: 520,
              radius: 26,
              hp: 400,
              maxHp: 400,
              shield: 600,
              maxShield: 600,
              shieldBlocksPierce: true,
            }),
          ];
          aProbe.pointerDownLeft = true;
          let tAegis = 1000;
          aegisScene.update(tAegis, fixedDtMs);
          for (let step = 0; step < 30 && aProbe.reticleHitConfirmKind === 0; step += 1) {
            tAegis += fixedDtMs;
            aegisScene.update(tAegis, fixedDtMs);
          }
          expect(aProbe.reticleHitConfirmKind).toBe(3);
          expect(aProbe.reticleHitConfirmTotalMs).toBe(115);
          expect(aProbe.reticleHitConfirmMs).toBeGreaterThan(80);
        } finally {
          aegisScene.events.emit('shutdown');
        }

        // 7. Same-tick priority is order-independent: 5 > 4 > 3 > 2 > 1
        s.reticleHitConfirmMs = 0;
        s.reticleHitConfirmKind = 0;
        s.sim.ashers = [
          mkAsher({ id: 101 }),
          mkAsher({ id: 102, shield: 80, maxShield: 100 }),
        ];
        s.consumeSimEvents([mkKill({ targetId: 101 }), mkHit({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(5);
        expect(s.reticleHitConfirmMs).toBe(145);

        s.reticleHitConfirmMs = 0;
        s.reticleHitConfirmKind = 0;
        s.sim.turret.inRedlineZone = true;
        s.consumeSimEvents([
          mkHit({ targetId: 101 }), // redline (2)
          mkHit({ targetId: 102, shieldDamage: 15, hpDamage: 0 }), // shield_block (3)
          mkHit({ targetId: 101, isCrit: true }), // crit (4)
          mkHit({ targetId: 101 }), // redline (2)
        ]);
        expect(s.reticleHitConfirmKind).toBe(4);
        expect(s.reticleHitConfirmMs).toBe(130);

        s.reticleHitConfirmMs = 0;
        s.reticleHitConfirmKind = 0;
        s.consumeSimEvents([
          mkHit({ targetId: 102, shieldDamage: 15, hpDamage: 0 }), // shield_block (3)
          mkHit({ targetId: 101 }), // redline (2)
        ]);
        expect(s.reticleHitConfirmKind).toBe(3);
        expect(s.reticleHitConfirmMs).toBe(115);
        s.sim.turret.inRedlineZone = false;

        // 8. Cross-tick hold protection (<= 45ms threshold) + monotonic safeStrobeDtMs decay
        s.reticleHitConfirmKind = 5;
        s.reticleHitConfirmMs = 145;
        s.reticleHitConfirmTotalMs = 145;

        // Spoofed inflated delta (wall +4ms, delta = 50ms) decays strictly by 4ms -> 141ms
        scene.update(1004, 50);
        expect(s.reticleHitConfirmMs).toBeCloseTo(141, 5);
        expect(s.reticleHitConfirmKind).toBe(5);

        // Backwards timestamp decays by 0ms -> 141ms
        scene.update(990, 50);
        expect(s.reticleHitConfirmMs).toBeCloseTo(141, 5);

        // While ms > 45, lower-tier normal hit and crit MUST NOT stomp kill
        s.consumeSimEvents([mkHit({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(5);
        expect(s.reticleHitConfirmMs).toBeCloseTo(141, 5);

        s.consumeSimEvents([mkHit({ targetId: 101, isCrit: true })]);
        expect(s.reticleHitConfirmKind).toBe(5);
        expect(s.reticleHitConfirmMs).toBeCloseTo(141, 5);

        // Equal-tier kill refreshes to full 145ms
        s.consumeSimEvents([mkKill({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(5);
        expect(s.reticleHitConfirmMs).toBe(145);

        // Decay into final <= 45ms window -> lower tier CAN now arm cleanly
        scene.update(1044, 40); // 105ms
        scene.update(1084, 40); // 65ms
        scene.update(1109, 25); // 40ms <= 45ms
        expect(s.reticleHitConfirmMs).toBeCloseTo(40, 5);
        s.consumeSimEvents([mkHit({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(1);
        expect(s.reticleHitConfirmMs).toBe(95);
        expect(s.reticleHitConfirmTotalMs).toBe(95);

        // Decay cleanly to 0 -> kind resets to 0
        for (let t = 1149; t <= 1229; t += 40) {
          scene.update(t, 40);
        }
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);

        // 9. Overheat entered=true immediately clears (even with same-tick kill)
        s.consumeSimEvents([mkKill({ targetId: 101 })]);
        expect(s.reticleHitConfirmKind).toBe(5);
        s.consumeSimEvents([
          mkKill({ targetId: 101 }),
          { type: 'overheat', tick: 12, entered: true },
        ]);
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);

        // Non-combat / run_end / overheated do NOT arm
        s.sim.turret.overheated = true;
        s.consumeSimEvents([mkKill({ targetId: 101 })]);
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);
        s.sim.turret.overheated = false;

        s.sim.phase = 'intermission';
        s.consumeSimEvents([mkKill({ targetId: 101 })]);
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);
        s.sim.phase = 'combat';

        s.consumeSimEvents([
          mkKill({ targetId: 101 }),
          { type: 'run_end', tick: 20, outcome: 'victory', finalTide: 3, kills: 10, score: 100 },
        ]);
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);

        // 10. All lifecycle resets clear immediately
        const armKill = () => {
          s.sim.phase = 'combat';
          s.sim.turret.overheated = false;
          s.armoryOpen = false;
          s.consumeSimEvents([mkKill({ targetId: 101 })]);
          expect(s.reticleHitConfirmKind).toBe(5);
          expect(s.reticleHitConfirmMs).toBe(145);
        };

        armKill();
        s.openArmory(0);
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);
        s.armoryOpen = false;

        armKill();
        s.openTurretShowcase('ashrain', 'preview', false);
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);

        armKill();
        s.enterUpgradePhase();
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);

        armKill();
        s.freezeEndPhaseVisuals('defeat');
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);

        armKill();
        s.startNewRun(7410);
        expect(s.reticleHitConfirmMs).toBe(0);
        expect(s.reticleHitConfirmKind).toBe(0);

        armKill();
      } finally {
        scene.events.emit('shutdown');
      }
      expect(s.reticleHitConfirmMs).toBe(0);
      expect(s.reticleHitConfirmKind).toBe(0);
    });

    it('renders 8 disjoint 45-degree diagonal hit-confirm triangles (0 strokePath, 0 self-overlap, |dx,dy|<=15px disjoint from throttle chevrons, outward pop vs inward shield-block deflect, reducedMotion zero radial motion, and WCAG float+8-bit |ΔL| < 0.085 + Flash monotonicity across all 5 tiers x 72 surfaces)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      const srgbToLin = (c: number) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      const rgbLum = (rgb: readonly [number, number, number]) =>
        0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
      const unpack = (h: number) => [(h >>> 16) & 255, (h >>> 8) & 255, h & 255] as const;
      const blendF = (fg: number, a: number, bg: readonly [number, number, number]) => {
        const [r, g, b] = unpack(fg);
        return [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)] as const;
      };
      const blend8 = (fg: number, a: number, bg: readonly [number, number, number]) => {
        const [r, g, b] = unpack(fg);
        return [
          Math.round(r * a + bg[0] * (1 - a)),
          Math.round(g * a + bg[1] * (1 - a)),
          Math.round(b * a + bg[2] * (1 - a)),
        ] as const;
      };

      type Pt = { readonly x: number; readonly y: number };
      const cross2 = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
      const toCcwTri = (t: {
        x0: number;
        y0: number;
        x1: number;
        y1: number;
        x2: number;
        y2: number;
      }): [Pt, Pt, Pt] | null => {
        const p0: Pt = { x: t.x0, y: t.y0 };
        const p1: Pt = { x: t.x1, y: t.y1 };
        const p2: Pt = { x: t.x2, y: t.y2 };
        const area2 = cross2(p1.x - p0.x, p1.y - p0.y, p2.x - p0.x, p2.y - p0.y);
        if (Math.abs(area2) <= 1e-12) return null;
        return area2 > 0 ? [p0, p1, p2] : [p0, p2, p1];
      };
      const triIntersectionArea = (
        a: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number },
        b: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number },
      ): number => {
        const triA = toCcwTri(a);
        const triB = toCcwTri(b);
        if (!triA || !triB) return 0;
        let poly: Pt[] = [triA[0], triA[1], triA[2]];
        for (let e = 0; e < 3; e += 1) {
          const c0 = triB[e]!;
          const c1 = triB[(e + 1) % 3]!;
          const cx = c1.x - c0.x;
          const cy = c1.y - c0.y;
          const input = poly;
          poly = [];
          if (input.length === 0) return 0;
          for (let i = 0; i < input.length; i += 1) {
            const sPt = input[i]!;
            const ePt = input[(i + 1) % input.length]!;
            const sIn = cross2(cx, cy, sPt.x - c0.x, sPt.y - c0.y) >= 0;
            const eIn = cross2(cx, cy, ePt.x - c0.x, ePt.y - c0.y) >= 0;
            const clipHit = (): Pt => {
              const dx = ePt.x - sPt.x;
              const dy = ePt.y - sPt.y;
              const denom = cross2(dx, dy, cx, cy);
              if (Math.abs(denom) <= 1e-15) return sPt;
              const t = cross2(c0.x - sPt.x, c0.y - sPt.y, cx, cy) / denom;
              return { x: sPt.x + t * dx, y: sPt.y + t * dy };
            };
            if (eIn) {
              if (!sIn) poly.push(clipHit());
              poly.push(ePt);
            } else if (sIn) {
              poly.push(clipHit());
            }
          }
        }
        if (poly.length < 3) return 0;
        let area2 = 0;
        for (let i = 0; i < poly.length; i += 1) {
          const p = poly[i]!;
          const q = poly[(i + 1) % poly.length]!;
          area2 += p.x * q.y - q.x * p.y;
        }
        return Math.abs(area2) * 0.5;
      };
      const totalTriOverlapArea = (
        tris: ReadonlyArray<{
          x0: number;
          y0: number;
          x1: number;
          y1: number;
          x2: number;
          y2: number;
        }>,
      ): number => {
        let sum = 0;
        for (let i = 0; i < tris.length; i += 1) {
          for (let j = i + 1; j < tris.length; j += 1) {
            sum += triIntersectionArea(tris[i]!, tris[j]!);
          }
        }
        return sum;
      };

      try {
        const rx = 270;
        const ry = 360;
        s.sim.phase = 'combat';
        s.sim.ashers = [];
        s.sim.turret.overheated = false;
        s.armoryOpen = false;
        s.aimX = rx;
        s.aimY = ry;
        s.fxGfx.recordTriangles = true;

        const collectHitConfirmTris = () =>
          s.fxGfx.triangles.filter((tri) => {
            if (tri.alpha > 0.35 || tri.alpha <= 0) return false;
            const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
            return Math.abs(cx - rx) <= 15 && Math.abs(cy - ry) <= 15;
          });

        const collectShiftTris = () =>
          s.fxGfx.triangles.filter((tri) => {
            const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
            const dx = Math.abs(cx - rx);
            const dy = Math.abs(cy - ry);
            return dx >= 19 && dx <= 28 && dy <= 10;
          });

        const meanRadius = (
          tris: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number; x2: number; y2: number }>,
        ) =>
          tris.reduce(
            (acc, t) =>
              acc + Math.hypot((t.x0 + t.x1 + t.x2) / 3 - rx, (t.y0 + t.y1 + t.y2) / 3 - ry),
            0,
          ) / Math.max(1, tris.length);

        const tierSpecs = [
          { kind: 1 as const, dur: 95, sign: 1 },
          { kind: 2 as const, dur: 105, sign: 1 },
          { kind: 3 as const, dur: 115, sign: -1 },
          { kind: 4 as const, dur: 130, sign: 1 },
          { kind: 5 as const, dur: 145, sign: 1 },
        ] as const;

        // 1. Disjointness from throttle-shift chevrons when BOTH are active simultaneously
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.prefersReducedMotion = false;
        s.reticleThrottleShiftMs = 160;
        s.reticleThrottleShiftDir = 1;
        s.reticleHitConfirmKind = 5;
        s.reticleHitConfirmMs = 145;
        s.reticleHitConfirmTotalMs = 145;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        const coHitTris = collectHitConfirmTris();
        const coShiftTris = collectShiftTris();
        expect(coHitTris).toHaveLength(8);
        expect(coShiftTris).toHaveLength(8);
        expect(totalTriOverlapArea([...coHitTris, ...coShiftTris])).toBeLessThanOrEqual(1e-6);
        s.reticleThrottleShiftMs = 0;
        s.reticleThrottleShiftDir = 0;

        // 2. Hidden when overheated, non-combat, or armoryOpen
        s.sim.turret.overheated = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(collectHitConfirmTris()).toHaveLength(0);
        s.sim.turret.overheated = false;

        s.sim.phase = 'intermission';
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(collectHitConfirmTris()).toHaveLength(0);
        s.sim.phase = 'combat';

        s.armoryOpen = true;
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(collectHitConfirmTris()).toHaveLength(0);
        s.armoryOpen = false;

        // 3. Build all 72 WCAG surfaces (#181c23..#bc8025 x bare/1x/2x Warder/BulwarkBlue/BulwarkAmber/EmeraldTeal)
        const flashLevels = [
          { flashEnabled: false, flashIntensity: 0, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 0.01, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 0.25, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 0.5, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
          { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
        ] as const;
        const auraLayers = [
          { tag: 'warder', hex: 0x67e8f9, alpha: 0.14 },
          { tag: 'bulwarkBlue', hex: 0x38bdf8, alpha: 0.14 },
          { tag: 'bulwarkAmber', hex: 0xfbbf24, alpha: 0.18 },
          { tag: 'emeraldTeal', hex: 0x2dd4bf, alpha: 0.14 },
        ] as const;
        const surfaces: Array<{
          label: string;
          rgbF: readonly [number, number, number];
          rgb8: readonly [number, number, number];
        }> = [];
        for (const hex of [
          0x181c23,
          0x1e2027,
          0x25282f,
          0x2f343e,
          0x333845,
          0x464b56,
          0x4e5460,
          0xbc8025,
        ] as const) {
          const baseRgb = unpack(hex);
          surfaces.push({ label: `#${hex.toString(16)}`, rgbF: baseRgb, rgb8: baseRgb });
          for (const aura of auraLayers) {
            const f1 = blendF(aura.hex, aura.alpha, baseRgb);
            const b1 = blend8(aura.hex, aura.alpha, baseRgb);
            surfaces.push({ label: `#${hex.toString(16)}+1x${aura.tag}`, rgbF: f1, rgb8: b1 });
            const f2 = blendF(aura.hex, aura.alpha, f1);
            const b2 = blend8(aura.hex, aura.alpha, b1);
            surfaces.push({ label: `#${hex.toString(16)}+2x${aura.tag}`, rgbF: f2, rgb8: b2 });
          }
        }
        expect(surfaces).toHaveLength(72);

        // 4. Per-tier geometry, pop vs inward deflect, reducedMotion invariance, zero-overlap & 72-surface WCAG audit
        for (const tier of tierSpecs) {
          // Onset motion vs reducedMotion
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
          s.prefersReducedMotion = false;
          s.reticleHitConfirmKind = tier.kind;
          s.reticleHitConfirmMs = tier.dur;
          s.reticleHitConfirmTotalMs = tier.dur;
          s.fxGfx.clear();
          s.renderWorld(1);
          const activeTris = collectHitConfirmTris();
          expect(activeTris, `tier=${tier.kind} 8 tris`).toHaveLength(8);
          for (const t of activeTris) {
            for (const [px, py] of [
              [t.x0, t.y0],
              [t.x1, t.y1],
              [t.x2, t.y2],
            ] as const) {
              expect(Math.abs(px - rx), `tier=${tier.kind} |dx|<=15`).toBeLessThanOrEqual(15);
              expect(Math.abs(py - ry), `tier=${tier.kind} |dy|<=15`).toBeLessThanOrEqual(15);
            }
          }
          const activeR = meanRadius(activeTris);

          // Reduced motion onset & mid-fade -> exact zero radial motion, calm opacity fade
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
          s.reticleHitConfirmMs = tier.dur;
          s.fxGfx.clear();
          s.renderWorld(1);
          const rmOnsetTris = collectHitConfirmTris();
          expect(rmOnsetTris).toHaveLength(8);
          const rmOnsetR = meanRadius(rmOnsetTris);

          s.reticleHitConfirmMs = tier.dur * 0.5;
          s.fxGfx.clear();
          s.renderWorld(1);
          const rmMidTris = collectHitConfirmTris();
          expect(rmMidTris).toHaveLength(8);
          expect(meanRadius(rmMidTris), `tier=${tier.kind} reducedMotion zero radial motion`).toBeCloseTo(rmOnsetR, 6);
          expect(rmMidTris[0]!.alpha).toBeLessThan(rmOnsetTris[0]!.alpha);

          if (tier.sign > 0) {
            expect(activeR, `tier=${tier.kind} outward pop`).toBeGreaterThan(rmOnsetR + 0.4);
          } else {
            expect(activeR, `tier=${tier.kind} inward deflect`).toBeLessThan(rmOnsetR - 0.6);
          }

          // Full Flash 0%..100% + reducedMotion WCAG sweep across 72 surfaces
          const sampled: Array<{
            fi: number;
            reducedMotion: boolean;
            color: number;
            alpha: number;
          }> = [];
          for (const lvl of flashLevels) {
            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: lvl.flashEnabled,
              flashIntensity: lvl.flashIntensity,
              reducedMotion: lvl.reducedMotion,
            };
            s.prefersReducedMotion = false;
            s.reticleHitConfirmKind = tier.kind;
            s.reticleHitConfirmMs = tier.dur;
            s.reticleHitConfirmTotalMs = tier.dur;
            s.fxGfx.clear();
            s.renderWorld(1);
            expect(s.fxGfx.strokePathCalls).toBe(0);
            const tris = collectHitConfirmTris();
            expect(tris).toHaveLength(8);
            expect(
              totalTriOverlapArea(tris),
              `tier=${tier.kind} fi=${lvl.flashIntensity} rm=${lvl.reducedMotion} zero self-overlap`,
            ).toBeLessThanOrEqual(1e-6);
            sampled.push({
              fi: lvl.flashIntensity,
              reducedMotion: lvl.reducedMotion,
              color: tris[0]!.color,
              alpha: tris[0]!.alpha,
            });
          }

          for (const surf of surfaces) {
            const bgLumF = rgbLum(surf.rgbF);
            const bgLum8 = rgbLum(surf.rgb8);
            let prevF = -1;
            let prev8 = -1;
            for (const pt of sampled) {
              const lf = rgbLum(blendF(pt.color, pt.alpha, surf.rgbF));
              const l8 = rgbLum(blend8(pt.color, pt.alpha, surf.rgb8));
              expect(
                Math.abs(lf - bgLumF),
                `tier=${tier.kind} ${surf.label} fi=${pt.fi} rm=${pt.reducedMotion} float |ΔL| < 0.085`,
              ).toBeLessThan(0.085);
              expect(
                Math.abs(l8 - bgLum8),
                `tier=${tier.kind} ${surf.label} fi=${pt.fi} rm=${pt.reducedMotion} 8-bit |ΔL| < 0.085`,
              ).toBeLessThan(0.085);
              if (!pt.reducedMotion && !surf.label.startsWith('#bc8025+')) {
                expect(lf).toBeGreaterThanOrEqual(prevF - 1e-9);
                expect(l8).toBeGreaterThanOrEqual(prev8 - 1e-9);
                prevF = lf;
                prev8 = l8;
              }
            }
          }
        }
        s.fxGfx.recordTriangles = false;
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('keeps all 4 cardinal recoil-kicked ticks (both backing & foreground) strictly disjoint (Sutherland-Hodgman overlap <= 1e-6) from flanking throttle-shift chevrons across all 6 turrets x Redline ON/OFF x shiftProgress and clear of top HUD bar', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      type Pt = { readonly x: number; readonly y: number };
      type Tri = {
        readonly x0: number;
        readonly y0: number;
        readonly x1: number;
        readonly y1: number;
        readonly x2: number;
        readonly y2: number;
      };
      const cross2 = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
      const toCcwTri = (t: Tri): [Pt, Pt, Pt] | null => {
        const p0: Pt = { x: t.x0, y: t.y0 };
        const p1: Pt = { x: t.x1, y: t.y1 };
        const p2: Pt = { x: t.x2, y: t.y2 };
        const area2 = cross2(p1.x - p0.x, p1.y - p0.y, p2.x - p0.x, p2.y - p0.y);
        if (Math.abs(area2) <= 1e-12) return null;
        return area2 > 0 ? [p0, p1, p2] : [p0, p2, p1];
      };
      const triIntersectionArea = (a: Tri, b: Tri): number => {
        const triA = toCcwTri(a);
        const triB = toCcwTri(b);
        if (!triA || !triB) return 0;
        let poly: Pt[] = [triA[0], triA[1], triA[2]];
        for (let e = 0; e < 3; e += 1) {
          const c0 = triB[e]!;
          const c1 = triB[(e + 1) % 3]!;
          const cx = c1.x - c0.x;
          const cy = c1.y - c0.y;
          const input = poly;
          poly = [];
          if (input.length === 0) return 0;
          for (let i = 0; i < input.length; i += 1) {
            const sPt = input[i]!;
            const ePt = input[(i + 1) % input.length]!;
            const sIn = cross2(cx, cy, sPt.x - c0.x, sPt.y - c0.y) >= 0;
            const eIn = cross2(cx, cy, ePt.x - c0.x, ePt.y - c0.y) >= 0;
            const clipHit = (): Pt => {
              const dx = ePt.x - sPt.x;
              const dy = ePt.y - sPt.y;
              const denom = cross2(dx, dy, cx, cy);
              if (Math.abs(denom) <= 1e-15) return sPt;
              const t = cross2(c0.x - sPt.x, c0.y - sPt.y, cx, cy) / denom;
              return { x: sPt.x + t * dx, y: sPt.y + t * dy };
            };
            if (eIn) {
              if (!sIn) poly.push(clipHit());
              poly.push(ePt);
            } else if (sIn) {
              poly.push(clipHit());
            }
          }
        }
        if (poly.length < 3) return 0;
        let area2 = 0;
        for (let i = 0; i < poly.length; i += 1) {
          const p = poly[i]!;
          const q = poly[(i + 1) % poly.length]!;
          area2 += p.x * q.y - q.x * p.y;
        }
        return Math.abs(area2) * 0.5;
      };
      const rectToTris = (r: { x: number; y: number; w: number; h: number }): [Tri, Tri] => [
        { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y, x2: r.x + r.w, y2: r.y + r.h },
        { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h, x2: r.x, y2: r.y + r.h },
      ];

      try {
        const turretOrder: readonly TurretId[] = [
          'ashrain',
          'ashlance',
          'tidereel',
          'cinderlob',
          'mawbore',
          'ridgebreaker',
        ];
        const shiftProgresses = [0, 0.25, 0.4, 0.5, 0.75, 1] as const;
        const rx = 270;
        const ry = 360;

        s.fxGfx.recordRects = true;
        s.fxGfx.recordTriangles = true;

        for (const turretId of turretOrder) {
          const def = TURRET_BY_ID[turretId];
          s.sim = createSimState(7421, {
            ...turretDefToCreateSimOptions(def),
            totalTides: 3,
          });
          s.sim.phase = 'combat';
          s.sim.ashers = [];
          s.sim.turret.overheated = false;
          s.armoryOpen = false;
          s.prefersReducedMotion = false;
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };

          for (const inRedline of [false, true] as const) {
            s.sim.turret.inRedlineZone = inRedline;
            s.sim.turret.recoil = 1;

            // 1. Check Sutherland-Hodgman zero overlap against flanking throttle-shift chevrons
            s.aimX = rx;
            s.aimY = ry;
            for (const shiftDir of [1, -1] as const) {
              for (const shiftProgress of shiftProgresses) {
                s.reticleThrottleShiftMs = 160 * (1 - shiftProgress);
                s.reticleThrottleShiftDir = shiftDir;
                s.fxGfx.clear();
                s.renderWorld(1);

                const fgTicks = collectCardinalFgTicks(s.fxGfx.rects, rx, ry);
                const backTicks = collectCardinalBackTicks(s.fxGfx.rects, rx, ry, 3.6);
                const tickRects = [
                  fgTicks.left,
                  fgTicks.right,
                  fgTicks.top,
                  fgTicks.bottom,
                  backTicks.left,
                  backTicks.right,
                  backTicks.top,
                  backTicks.bottom,
                ];
                for (const rect of tickRects) {
                  expect(rect).toBeDefined();
                }

                // Flanking chevrons remain rock-steady at rx ± 23px
                const chevTris = s.fxGfx.triangles.filter((tri) => {
                  const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
                  const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
                  const dx = Math.abs(cx - rx);
                  const dy = Math.abs(cy - ry);
                  return dx >= 18 && dx <= 28 && dy <= 10;
                });

                if (shiftProgress < 1) {
                  expect(
                    chevTris,
                    `${turretId} redline=${inRedline} dir=${shiftDir} p=${shiftProgress} 8 chevron tris`,
                  ).toHaveLength(8);
                  const leftChev = chevTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 < rx);
                  const rightChev = chevTris.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > rx);
                  expect(leftChev).toHaveLength(4);
                  expect(rightChev).toHaveLength(4);
                  const leftMinX = Math.min(...leftChev.flatMap((t) => [t.x0, t.x1, t.x2]));
                  const leftMaxX = Math.max(...leftChev.flatMap((t) => [t.x0, t.x1, t.x2]));
                  const rightMinX = Math.min(...rightChev.flatMap((t) => [t.x0, t.x1, t.x2]));
                  const rightMaxX = Math.max(...rightChev.flatMap((t) => [t.x0, t.x1, t.x2]));
                  expect((leftMinX + leftMaxX) * 0.5).toBeCloseTo(rx - 23, 3);
                  expect((rightMinX + rightMaxX) * 0.5).toBeCloseTo(rx + 23, 3);
                } else {
                  expect(chevTris).toHaveLength(0);
                }

                // Exact Sutherland-Hodgman polygon intersection area across all 8 cardinal tick rects (4 back + 4 fg) x chevron tris
                let overlapArea = 0;
                for (const rect of tickRects) {
                  const [t0, t1] = rectToTris(rect!);
                  for (const ct of chevTris) {
                    overlapArea += triIntersectionArea(t0, ct) + triIntersectionArea(t1, ct);
                  }
                }
                expect(
                  overlapArea,
                  `${turretId} redline=${inRedline} dir=${shiftDir} shiftProgress=${shiftProgress} overlap <= 1e-6`,
                ).toBeLessThanOrEqual(1e-6);
              }
            }

            // 2. Check top HUD bar clearance at top clamp (aimY=0 -> clampedReticleY=85, top HUD bar occupies y=0..66)
            s.bannerTimerMs = 0;
            s.onboardingFlow.syncExternalProgress({ completed: true });
            s.aimX = rx;
            s.aimY = 0;
            s.reticleThrottleShiftMs = 0;
            s.reticleThrottleShiftDir = 0;
            s.fxGfx.clear();
            s.renderWorld(1);
            expect(s.lastReticleY).toBe(85);
            const topClampBack = collectCardinalBackTicks(s.fxGfx.rects, s.lastReticleX, 85, 3.6);
            const topClampFg = collectCardinalFgTicks(s.fxGfx.rects, s.lastReticleX, 85);
            expect(topClampBack.top, `${turretId} redline=${inRedline} top back`).toBeDefined();
            expect(topClampFg.top, `${turretId} redline=${inRedline} top fg`).toBeDefined();
            expect(
              topClampBack.top!.y,
              `${turretId} redline=${inRedline} top backing clears HUD bar y=66`,
            ).toBeGreaterThanOrEqual(66.0);
            expect(
              topClampFg.top!.y,
              `${turretId} redline=${inRedline} top fg clears HUD bar y=66`,
            ).toBeGreaterThanOrEqual(66.0);
          }
        }
        s.fxGfx.recordRects = false;
        s.fxGfx.recordTriangles = false;
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('classifies Boss shield-shatter + same-tick phase-transition re-shield hits as Tier 4 (130ms gold) via consumeSimEvents while keeping casing-bypass non-shatter hits out of Tier 4', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = createSimState(7422, {
          totalTides: 15,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        s.sim.phase = 'combat';
        s.sim.turret.overheated = false;
        s.sim.turret.inRedlineZone = false;
        s.armoryOpen = false;

        // Live Boss already re-shielded (shield = 200 > 0) after synchronous same-tick phase transition
        const boss: Asher = {
          id: 9101,
          kind: 'tidebringer-breachfang',
          name: '执潮者 · 蚀壁',
          tidebringerId: 'tidebringer-breachfang',
          archetype: 'warden',
          isBoss: true,
          formIndex: 2,
          x: 270,
          y: 340,
          vx: 0,
          vy: 0,
          radius: 48,
          hp: 3500,
          maxHp: 5000,
          shield: 200,
          maxShield: 300,
          armor: 0,
          hardness: 0.35,
          speed: 0,
          contactDamage: 20,
          reward: 0,
          hitFlashMs: 0,
          entranceComplete: true,
          phaseTransitionTicks: 45,
        };
        s.sim.ashers = [boss];
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;

        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 25,
            targetId: boss.id,
            x: boss.x,
            y: boss.y,
            damage: 15,
            isCrit: false,
            shieldDamage: 10,
            hpDamage: 5,
            armorMitigated: 0,
            hardness: 0.35,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 60,
          },
        ]);
        expect(s.reticleHitConfirmKind).toBe(4);
        expect(s.reticleHitConfirmMs).toBe(130);
        expect(s.reticleHitConfirmTotalMs).toBe(130);

        // Negative control: casing-bypass hit (bypassedShield: true) with shield still > 0 MUST NOT classify as shatter (Tier 4)
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 26,
            targetId: boss.id,
            x: boss.x,
            y: boss.y,
            damage: 15,
            isCrit: false,
            shieldDamage: 10,
            hpDamage: 5,
            bypassedShield: true,
            armorMitigated: 0,
            hardness: 0.35,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 60,
          },
        ]);
        expect(s.reticleHitConfirmKind).toBe(1);
        expect(s.reticleHitConfirmMs).toBe(95);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('never arms reticle hit-confirm micro-ticks on zero-damage, negative-damage, or non-finite hit events via consumeSimEvents and handles NaN hpDamage safely', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = createSimState(7423, {
          totalTides: 3,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        s.sim.phase = 'combat';
        s.sim.turret.overheated = false;
        s.sim.turret.inRedlineZone = false;
        s.armoryOpen = false;
        s.sim.ashers = [
          {
            id: 701,
            kind: 'slag-aegis',
            name: 'slag-aegis',
            archetype: 'warden',
            isBoss: false,
            formIndex: 0,
            x: 270,
            y: 360,
            vx: 0,
            vy: 0,
            radius: 22,
            hp: 200,
            maxHp: 200,
            shield: 80,
            maxShield: 100,
            armor: 0,
            hardness: 0,
            speed: 0,
            contactDamage: 10,
            reward: 5,
            hitFlashMs: 0,
          },
        ];

        const invalidHits: Array<{
          label: string;
          damage: number;
          shieldDamage: number;
          hpDamage: number;
          isCrit: boolean;
        }> = [
          { label: 'zero non-crit', damage: 0, shieldDamage: 0, hpDamage: 0, isCrit: false },
          { label: 'zero crit', damage: 0, shieldDamage: 0, hpDamage: 0, isCrit: true },
          { label: 'negative damage', damage: -5, shieldDamage: 0, hpDamage: 0, isCrit: false },
          {
            label: 'NaN non-crit',
            damage: Number.NaN,
            shieldDamage: Number.NaN,
            hpDamage: Number.NaN,
            isCrit: false,
          },
          {
            label: 'NaN crit',
            damage: Number.NaN,
            shieldDamage: Number.NaN,
            hpDamage: Number.NaN,
            isCrit: true,
          },
          {
            label: 'Infinity damage',
            damage: Number.POSITIVE_INFINITY,
            shieldDamage: 0,
            hpDamage: 0,
            isCrit: false,
          },
        ];

        for (const c of invalidHits) {
          s.reticleHitConfirmKind = 0;
          s.reticleHitConfirmMs = 0;
          s.consumeSimEvents([
            {
              type: 'hit',
              tick: 30,
              targetId: 701,
              x: 270,
              y: 360,
              damage: c.damage,
              isCrit: c.isCrit,
              shieldDamage: c.shieldDamage,
              hpDamage: c.hpDamage,
              armorMitigated: 0,
              hardness: 0,
              piercedCount: 0,
              angle: -Math.PI / 2,
              flashMs: 60,
            },
          ]);
          expect(s.reticleHitConfirmKind, `${c.label} kind===0`).toBe(0);
          expect(s.reticleHitConfirmMs, `${c.label} ms===0`).toBe(0);
        }

        // NaN-safe shield-block: finite positive shieldDamage with NaN hpDamage classifies as Tier 3 (shield_block)
        s.reticleHitConfirmKind = 0;
        s.reticleHitConfirmMs = 0;
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 31,
            targetId: 701,
            x: 270,
            y: 360,
            damage: 10,
            isCrit: false,
            shieldDamage: 10,
            hpDamage: Number.NaN,
            armorMitigated: 0,
            hardness: 0,
            piercedCount: 0,
            angle: -Math.PI / 2,
            flashMs: 60,
          },
        ]);
        expect(s.reticleHitConfirmKind).toBe(3);
        expect(s.reticleHitConfirmMs).toBe(115);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });
});
