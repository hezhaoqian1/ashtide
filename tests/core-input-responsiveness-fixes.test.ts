import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import type { AccessibilitySettings } from '../src/render/config.ts';
import { DEFAULT_THROTTLE_CONTROLS_LAYOUT } from '../src/render/throttleRedline.ts';
import {
  DEFAULT_ASHER_SPEC,
  TICK_RATE,
  TURRET_X,
  createSimState,
  rollUpgradeChoices,
  turretDefToCreateSimOptions,
  type AsherSpec,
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
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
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

import { AshtideScene } from '../src/game/AshtideScene.ts';

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  heldDesktopAimPointerId: number | null;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  pillPointerCaptured: boolean;
  leftClickBuffered: boolean;
  fireInputBufferMs: number;
  activePointerIds: Set<number>;
  armoryOpen: boolean;
  audioMuted: boolean;
  upgradeInputLockMs: number;
  pendingCardIndex: number | null;
  pendingThrottleDelta: number;
  wasManualCoolActive: boolean;
  manualCoolEngageMs: number;
  manualCoolBarrelTwitchMs: number;
  manualCoolSteamCooldownMs: number;
  particles: Array<{ active: boolean; kind: 'spark' | 'shard' | 'steam' }>;
  spaceKey?: { isDown: boolean; emit: (ev: string, ...args: unknown[]) => void };
  accessibility: AccessibilitySettings;
  hitstopController: {
    trigger(
      kind: 'normal' | 'armored' | 'crit' | 'kill' | 'boss_kill',
      durationOverrideMs?: number,
    ): boolean;
    isFrozen: boolean;
    remainingMs: number;
    reset(): void;
  };
  touchTracker: {
    onPointerDown(ev: {
      pointerId: number;
      x: number;
      y: number;
      wasTouch: boolean;
      role: 'aim' | 'cool' | 'ui';
      nowMs?: number;
    }): void;
    onPointerUp(pointerId: number, nowMs?: number): void;
    isUiPointerCaptured(id: number): boolean;
    isPointerSuppressed(id: number): boolean;
    isAimPointerActive(): boolean;
    isCoolPadHeld(): boolean;
    getAimPointerId(): number | null;
  };
  soundEngine: {
    playHeatVent(isKillVent?: boolean): boolean;
  };
  computeHoldFire(): boolean;
  isManualCoolEngaged(): boolean;
  enterUpgradePhase(): void;
  openArmory(inputLockMs?: number): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
};

function makeStaticTideProvider(
  spec: AsherSpec,
  options: { readonly count: number; readonly startDelayTicks: number },
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `RespFix 第 ${tide} 潮`,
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

function makeCombatSim(turretId: TurretId, seed: number): SimState {
  const sim = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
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
}

function makeUpgradeSim(seed: number): SimState {
  const sim = createSimState(seed, {
    totalTides: 5,
    enableUpgrades: true,
    tideProvider: makeStaticTideProvider(
      { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
      { count: 1, startDelayTicks: 9999 },
    ),
  });
  sim.phase = 'upgrade';
  sim.activeDraftKind = 'rule_card';
  sim.upgradeChoices = rollUpgradeChoices(sim, 4);
  sim.ashers = [];
  sim.turret.shotsFired = 0;
  sim.turret.fireCooldown = 0;
  return sim;
}

function makeMousePointer(
  x: number,
  y: number,
  button: 0 | 2,
  leftDown: boolean,
  rightDown = false,
  id = 0,
  wasCanceled = false,
) {
  return {
    id,
    x,
    y,
    button,
    wasTouch: false,
    wasCanceled,
    pointerType: 'mouse',
    isDown: leftDown || rightDown,
    leftButtonDown: () => leftDown,
    rightButtonDown: () => rightDown,
  };
}

describe('Core Input Responsiveness P1/P2 Fixes', () => {
  let windowListeners: Map<string, Set<(...args: unknown[]) => void>>;
  let docListeners: Map<string, Set<(...args: unknown[]) => void>>;

  beforeEach(() => {
    windowListeners = new Map();
    docListeners = new Map();
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      location: { search: '?seed=8201' },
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
    (globalThis as unknown as { document: unknown }).document = {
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as unknown as { window?: unknown }).window;
    delete (globalThis as unknown as { document?: unknown }).document;
  });

  const emitWindow = (ev: string, ...args: unknown[]) => {
    for (const fn of [...(windowListeners.get(ev) ?? [])]) {
      fn(...args);
    }
  };

  describe('[P1-1] fireInputBufferMs pauses during Hitstop freeze & partial-unfreeze frames while honoring cancellations', () => {
    it('preserves full 120ms buffer across 145ms Boss/Climax hitstop freeze, deducts only effDt on partial-unfreeze, fires cleanly on unfreeze, and preserves 120Hz non-hitstop decay', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        s.sim = makeCombatSim('ridgebreaker', 8201);
        s.sim.turret.fireCooldown = 0.04;
        let nowMs = 1000;
        scene.update(nowMs, fixedDtMs); // seed monotonic clock
        s.sim.turret.fireCooldown = 0.04;

        // Enter 145ms Boss/Climax hitstop freeze
        expect(s.hitstopController.trigger('boss_kill', 145)).toBe(true);
        expect(s.hitstopController.isFrozen).toBe(true);

        // Quick LMB click & release during hitstop freeze
        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.pointerDownLeft).toBe(false);
        expect(s.fireInputBufferMs).toBe(120);

        // 8 frozen frames (8 * 16.6667 = 133.333ms < 145ms): buffer MUST NOT burn down!
        for (let i = 0; i < 8; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
          expect(s.hitstopController.isFrozen, `frame ${i + 1} still frozen`).toBe(true);
          expect(s.fireInputBufferMs, `frame ${i + 1} buffer preserved`).toBe(120);
          expect(s.sim.turret.shotsFired).toBe(0);
        }

        // Partial-unfreeze frame: remaining freeze is ~11.6667ms; delta is 16.6667ms -> effDt ~5ms
        const expectedEffDt = fixedDtMs - s.hitstopController.remainingMs;
        expect(expectedEffDt).toBeGreaterThan(1);
        expect(expectedEffDt).toBeLessThan(fixedDtMs - 5);
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.hitstopController.isFrozen).toBe(false);
        expect(s.fireInputBufferMs).toBeCloseTo(120 - expectedEffDt, 3);
        expect(s.sim.turret.shotsFired).toBe(0);

        // Advance until fireCooldown (0.04s -> 3 ticks) completes -> MUST fire exact 1 shot!
        for (let i = 0; i < 4; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(s.sim.turret.shotsFired).toBe(1);
        expect(s.fireInputBufferMs).toBe(0);

        // Control: non-hitstop 120Hz 8ms sub-tick STILL drains strictly 8ms
        s.sim = makeCombatSim('cinderlob', 8202);
        s.sim.turret.fireCooldown = 0.8;
        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.fireInputBufferMs).toBe(120);
        nowMs += 8;
        scene.update(nowMs, 8);
        expect(s.fireInputBufferMs).toBeCloseTo(112, 5);

        // Mid-frame hitstop on a 50ms multi-tick frame: tick 1 triggers hitstop and breaks out of the
        // fixed-step loop; the unexecuted frozen tail (33.33ms) MUST NOT burn down fireInputBufferMs!
        s.hitstopController.reset();
        s.sim = makeCombatSim('cinderlob', 8204);
        s.sim.turret.fireCooldown = 0.5;
        s.fireInputBufferMs = 120;
        const consumeSpy = vi.spyOn(
          scene as unknown as { consumeSimEvents: (...args: unknown[]) => boolean },
          'consumeSimEvents',
        ).mockImplementationOnce(() => {
          s.hitstopController.trigger('boss_kill', 115);
          return true;
        });
        nowMs += 50;
        scene.update(nowMs, 50);
        consumeSpy.mockRestore();
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.fireInputBufferMs).toBeCloseTo(120 - fixedDtMs, 3);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('still cancels fireInputBufferMs during hitstop freeze on Space, RMB, Touch CoolPad, overheat, or leaving combat', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;
      let nowMs = 2000;

      const armInFreeze = () => {
        s.hitstopController.reset();
        s.sim = makeCombatSim('ridgebreaker', 8203);
        s.sim.turret.fireCooldown = 0.2;
        s.pointerDownRight = false;
        if (s.spaceKey) s.spaceKey.isDown = false;
        s.touchTracker.onPointerUp(99, nowMs);
        expect(s.hitstopController.trigger('boss_kill', 145)).toBe(true);
        s.fireInputBufferMs = 120;
      };

      try {
        scene.update(nowMs, fixedDtMs);

        // Space held during freeze clears buffer
        armInFreeze();
        s.spaceKey!.isDown = true;
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
        s.spaceKey!.isDown = false;

        // RMB held during freeze clears buffer
        armInFreeze();
        s.pointerDownRight = true;
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
        s.pointerDownRight = false;

        // Touch Cool Pad held during freeze clears buffer
        armInFreeze();
        s.touchTracker.onPointerDown({
          pointerId: 99,
          x: 470,
          y: 865,
          wasTouch: true,
          role: 'cool',
          nowMs,
        });
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
        s.touchTracker.onPointerUp(99, nowMs);

        // Overheat during freeze clears buffer
        armInFreeze();
        s.sim.turret.overheated = true;
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);

        // Leaving combat (intermission) during freeze clears buffer
        armInFreeze();
        s.sim.phase = 'intermission';
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.hitstopController.isFrozen).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('[P1-2] fireInputBufferMs evaluates computeHoldFire() BEFORE decrementing on each fixed tick', () => {
    it('fires a click buffered 118ms before refire ready (last ~16.67ms of 120ms window) and never double-fires on multi-tick frames', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        // 1. Click 118ms before refire ready (reaches cooldown<=0 on tick 8, when ~3.33ms buffer remains)
        s.sim = makeCombatSim('ridgebreaker', 8210);
        let nowMs = 3000;
        scene.update(nowMs, fixedDtMs);
        s.sim.turret.fireCooldown = 0.118;

        s.input.emit('pointerdown', makeMousePointer(270, 380, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 380, 0, false));
        expect(s.fireInputBufferMs).toBe(120);

        for (let tick = 0; tick < 7; tick += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
          expect(s.sim.turret.shotsFired, `tick ${tick + 1} still chambering`).toBe(0);
        }
        expect(s.fireInputBufferMs).toBeGreaterThan(0);
        expect(s.fireInputBufferMs).toBeLessThan(fixedDtMs);

        // Tick 8: fireCooldown hits 0 -> MUST fire instead of clipping the final ~3.33ms before computeHoldFire()!
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.sim.turret.shotsFired).toBe(1);
        expect(s.fireInputBufferMs).toBe(0);

        // 2. Final sub-tick remainder (10ms left, fireCooldown=0.010s) fires on exact ready tick
        s.sim = makeCombatSim('ridgebreaker', 8211);
        s.sim.turret.fireCooldown = 0.01;
        s.fireInputBufferMs = 10;
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.sim.turret.shotsFired).toBe(1);
        expect(s.fireInputBufferMs).toBe(0);

        // 3. Expired buffer when cooldown is NOT ready: decays to 0 after stepSim and does NOT fire on following tick
        s.sim = makeCombatSim('ridgebreaker', 8212);
        s.sim.turret.fireCooldown = 0.025; // ready on tick 2, not tick 1
        s.fireInputBufferMs = 10;
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.sim.turret.shotsFired).toBe(0);
        expect(s.fireInputBufferMs).toBe(0);
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.sim.turret.shotsFired).toBe(0);

        // 4. Multi-tick frame (50ms = 3 ticks) consumes buffer on the ready tick with exact 1 shot (no double-fire)
        s.sim = makeCombatSim('ashrain', 8213);
        s.sim.turret.fireCooldown = 0.01;
        s.fireInputBufferMs = 120;
        nowMs += 50;
        scene.update(nowMs, 50);
        expect(s.sim.turret.shotsFired).toBe(1);
        expect(s.fireInputBufferMs).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('[P1-3] Desktop RMB over Top HUD / Bottom Bar, Chorded LMB+RMB, and pointerup aim continuity', () => {
    it('3a. arms desktop RMB cool-vent & full pneumatic feel over Top HUD (y<66) and Bottom Bar (y>=906) without UI capture or aim freeze, while keeping LMB UI capture & modal gating intact', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        s.sim = makeCombatSim('ashrain', 8220);
        const ventSpy = vi.spyOn(s.soundEngine, 'playHeatVent');
        let nowMs = 4000;
        scene.update(nowMs, fixedDtMs);
        ventSpy.mockClear();

        // Set battlefield aim & hot barrel & armed fire buffer
        s.input.emit('pointermove', makeMousePointer(270, 380, 0, false, false));
        expect(s.aimX).toBe(270);
        expect(s.aimY).toBe(380);
        s.sim.turret.heat = 65;
        s.fireInputBufferMs = 120;

        // Desktop RMB down over Top HUD (y = 20)
        s.input.emit('pointerdown', makeMousePointer(140, 20, 2, false, true));
        expect(s.pointerDownRight).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        expect(s.pillPointerCaptured).toBe(false);
        expect(s.aimX).toBe(270);
        expect(s.aimY).toBe(380); // NEVER snaps into Top HUD!
        expect(s.computeHoldFire()).toBe(false);
        expect(s.isManualCoolEngaged()).toBe(true);

        // 4ms sub-tick triggers full Rank #2 pneumatic cool-vent rising-edge feel
        nowMs += 4;
        scene.update(nowMs, 4);
        expect(ventSpy).toHaveBeenCalledTimes(1);
        expect(ventSpy).toHaveBeenLastCalledWith(false);
        expect(s.manualCoolEngageMs).toBe(160);
        expect(s.manualCoolBarrelTwitchMs).toBe(95);
        expect(s.particles.some((p) => p.active && p.kind === 'steam')).toBe(true);

        // Dragging mouse while holding RMB MUST smoothly track aim (never frozen!)
        s.input.emit('pointermove', makeMousePointer(355, 310, 2, false, true));
        expect(s.aimX).toBe(355);
        expect(s.aimY).toBe(310);

        // Release RMB -> cleans up cleanly
        s.input.emit('pointerup', makeMousePointer(355, 310, 2, false, false));
        expect(s.pointerDownRight).toBe(false);
        expect(s.activePointerIds.size).toBe(0);
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(s.wasManualCoolActive).toBe(false);

        // Desktop RMB down over Bottom Bar directly over [M] pill (411, 933)
        ventSpy.mockClear();
        s.manualCoolSteamCooldownMs = 0;
        s.sim.turret.heat = 65;
        s.fireInputBufferMs = 120;
        const mutedBefore = s.audioMuted;
        s.input.emit('pointerdown', makeMousePointer(411, 933, 2, false, true));
        expect(s.audioMuted).toBe(mutedBefore); // RMB must NOT toggle [M] pill
        expect(s.pointerDownRight).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        expect(s.pillPointerCaptured).toBe(false);
        expect(s.aimX).toBe(355);
        expect(s.aimY).toBe(310); // NEVER snaps into Bottom Bar!
        expect(s.isManualCoolEngaged()).toBe(true);

        nowMs += 4;
        scene.update(nowMs, 4);
        expect(ventSpy).toHaveBeenCalledTimes(1);
        expect(s.manualCoolEngageMs).toBe(160);
        expect(s.manualCoolBarrelTwitchMs).toBe(95);

        // Dragging while holding RMB from Bottom Bar updates aim immediately
        s.input.emit('pointermove', makeMousePointer(220, 420, 2, false, true));
        expect(s.aimX).toBe(220);
        expect(s.aimY).toBe(420);
        s.input.emit('pointerup', makeMousePointer(220, 420, 2, false, false));
        expect(s.pointerDownRight).toBe(false);
        expect(s.activePointerIds.size).toBe(0);

        // Intermission phase also supports RMB over Top HUD & Bottom Bar without UI lock
        s.sim.phase = 'intermission';
        s.input.emit('pointerdown', makeMousePointer(160, 18, 2, false, true));
        expect(s.pointerDownRight).toBe(true);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        s.input.emit('pointermove', makeMousePointer(310, 360, 2, false, true));
        expect(s.aimX).toBe(310);
        expect(s.aimY).toBe(360);
        s.input.emit('pointerup', makeMousePointer(310, 360, 2, false, false));
        expect(s.pointerDownRight).toBe(false);

        s.input.emit('pointerdown', makeMousePointer(200, 930, 2, false, true));
        expect(s.pointerDownRight).toBe(true);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        s.input.emit('pointerup', makeMousePointer(200, 930, 2, false, false));
        expect(s.pointerDownRight).toBe(false);

        // Modal / end overlays MUST NOT arm pointerDownRight via Top HUD or Bottom Bar
        for (const phase of ['upgrade', 'victory', 'defeat'] as const) {
          s.sim.phase = phase;
          s.input.emit('pointerdown', makeMousePointer(200, 930, 2, false, true));
          expect(s.pointerDownRight, `phase=${phase} bottom bar`).toBe(false);
          s.input.emit('pointerup', makeMousePointer(200, 930, 2, false, false));
          s.input.emit('pointerdown', makeMousePointer(200, 20, 2, false, true));
          expect(s.pointerDownRight, `phase=${phase} top hud`).toBe(false);
          s.input.emit('pointerup', makeMousePointer(200, 20, 2, false, false));
        }

        // Armory open MUST NOT arm pointerDownRight
        s.sim.phase = 'combat';
        s.openArmory(0);
        s.input.emit('pointerdown', makeMousePointer(200, 20, 2, false, true));
        expect(s.pointerDownRight).toBe(false);
        s.input.emit('pointerup', makeMousePointer(200, 20, 2, false, false));
        s.armoryOpen = false;

        // Control: desktop LMB over Top HUD and Bottom Bar STILL captures 'ui'
        s.input.emit('pointerdown', makeMousePointer(200, 20, 0, true, false));
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
        expect(s.pillPointerCaptured).toBe(true);
        s.input.emit('pointerup', makeMousePointer(200, 20, 0, false, false));
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);

        s.input.emit('pointerdown', makeMousePointer(200, 930, 0, true, false));
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
        expect(s.pillPointerCaptured).toBe(true);
        s.input.emit('pointerup', makeMousePointer(200, 930, 0, false, false));
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('3b. classifies LMB click while RMB is held as isLeftClick (HUD pills & throttle work, battlefield LMB records pointerDownLeft while RMB cool-vent keeps precedence)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = makeCombatSim('ashrain', 8221);
        s.sim.turret.heat = 50;

        // Hold RMB first
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, false, true));
        expect(s.pointerDownRight).toBe(true);

        // Chorded LMB click on [M] accessibility pill (411, 933) while RMB held -> MUST toggle mute!
        const mutedBefore = s.audioMuted;
        s.input.emit('pointerdown', makeMousePointer(411, 933, 0, true, true));
        expect(s.audioMuted).toBe(!mutedBefore);
        expect(s.pointerDownRight).toBe(true);
        s.input.emit('pointerup', makeMousePointer(411, 933, 0, false, true));
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        expect(s.pointerDownRight).toBe(true);

        // Chorded LMB click on Bottom Bar Throttle [+] button while RMB held -> MUST queue throttle delta!
        const upBtn = DEFAULT_THROTTLE_CONTROLS_LAYOUT.up;
        s.pendingThrottleDelta = 0;
        s.input.emit(
          'pointerdown',
          makeMousePointer(upBtn.x + upBtn.w * 0.5, upBtn.y + upBtn.h * 0.5, 0, true, true),
        );
        expect(s.pendingThrottleDelta).toBe(1);
        expect(s.pointerDownRight).toBe(true);
        s.input.emit(
          'pointerup',
          makeMousePointer(upBtn.x + upBtn.w * 0.5, upBtn.y + upBtn.h * 0.5, 0, false, true),
        );
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        expect(s.pointerDownRight).toBe(true);

        // Chorded LMB down on battlefield while RMB held -> records pointerDownLeft & aim pointer, yet RMB cooling still wins!
        s.input.emit('pointerdown', makeMousePointer(315, 345, 0, true, true));
        expect(s.pointerDownLeft).toBe(true);
        expect(s.heldDesktopAimPointerId).toBe(0);
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.pointerDownRight).toBe(true);
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.computeHoldFire()).toBe(false);
        expect(s.isManualCoolEngaged()).toBe(true);

        // Release RMB while LMB stays held -> seamlessly resumes firing without re-click!
        s.input.emit('pointerup', makeMousePointer(315, 345, 2, true, false));
        expect(s.pointerDownRight).toBe(false);
        expect(s.pointerDownLeft).toBe(true);
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.computeHoldFire()).toBe(true);

        // Release LMB -> clean teardown
        s.input.emit('pointerup', makeMousePointer(315, 345, 0, false, false));
        expect(s.pointerDownLeft).toBe(false);
        expect(s.touchTracker.getAimPointerId()).toBeNull();
        expect(s.activePointerIds.size).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('3c. keeps desktop pointerId=0 active in touchTracker when RMB releases while LMB stays held, while right-only release, cancel, and blur still clean up', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = makeCombatSim('ashrain', 8222);

        // Hold LMB on battlefield -> pointerId 0 owns aim
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true, false));
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.pointerDownLeft).toBe(true);
        expect(s.heldDesktopAimPointerId).toBe(0);

        // Press RMB on battlefield while LMB stays held -> cools without evicting aim pointer
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, true, true));
        expect(s.pointerDownRight).toBe(true);
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.computeHoldFire()).toBe(false);

        // Release RMB while LMB remains physically down -> MUST NOT evict pointerId 0!
        s.input.emit('pointerup', makeMousePointer(270, 400, 2, true, false));
        expect(s.touchTracker.isAimPointerActive()).toBe(true);
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.activePointerIds.has(0)).toBe(true);
        expect(s.pointerDownRight).toBe(false);
        expect(s.pointerDownLeft).toBe(true);
        expect(s.heldDesktopAimPointerId).toBe(0);
        expect(s.computeHoldFire()).toBe(true);

        // Press RMB over Top HUD while LMB stays held -> also preserves pointerId 0 across RMB release
        s.input.emit('pointerdown', makeMousePointer(200, 20, 2, true, true));
        expect(s.pointerDownRight).toBe(true);
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        expect(s.computeHoldFire()).toBe(false);
        s.input.emit('pointerup', makeMousePointer(200, 20, 2, true, false));
        expect(s.touchTracker.isAimPointerActive()).toBe(true);
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.activePointerIds.has(0)).toBe(true);
        expect(s.pointerDownRight).toBe(false);
        expect(s.pointerDownLeft).toBe(true);
        expect(s.heldDesktopAimPointerId).toBe(0);
        expect(s.computeHoldFire()).toBe(true);

        // Dragging while holding LMB continues tracking aim smoothly
        s.input.emit('pointermove', makeMousePointer(330, 320, 0, true, false));
        expect(s.aimX).toBe(330);
        expect(s.aimY).toBe(320);

        // Final LMB release evicts pointerId 0 cleanly
        s.input.emit('pointerup', makeMousePointer(330, 320, 0, false, false));
        expect(s.touchTracker.isAimPointerActive()).toBe(false);
        expect(s.touchTracker.getAimPointerId()).toBeNull();
        expect(s.pointerDownLeft).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
        expect(s.activePointerIds.size).toBe(0);

        // Control 1: Right-only press + release calls onPointerUp & clears state cleanly
        const onUpSpy = vi.spyOn(s.touchTracker, 'onPointerUp');
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, false, true));
        expect(s.pointerDownRight).toBe(true);
        s.input.emit('pointerup', makeMousePointer(270, 400, 2, false, false));
        expect(onUpSpy).toHaveBeenCalledWith(0, expect.any(Number));
        expect(s.pointerDownRight).toBe(false);
        expect(s.activePointerIds.size).toBe(0);
        onUpSpy.mockRestore();

        // Control 2: pointerup with wasCanceled=true while LMB+RMB held still cleans up pointerId 0
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true, false));
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, true, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 2, true, false, 0, true));
        expect(s.touchTracker.isAimPointerActive()).toBe(false);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.pointerDownRight).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
        expect(s.activePointerIds.size).toBe(0);

        // Control 3: window blur while LMB+RMB held still cleans up everything
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true, false));
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, true, true));
        emitWindow('blur');
        expect(s.touchTracker.isAimPointerActive()).toBe(false);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.pointerDownRight).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
        expect(s.activePointerIds.size).toBe(0);

        // Control 4: UI-captured LMB (on Top HUD) + chorded RMB release MUST NOT turn UI LMB into combat firing
        s.input.emit('pointerdown', makeMousePointer(200, 20, 0, true, false));
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
        expect(s.pillPointerCaptured).toBe(true);
        expect(s.pointerDownLeft).toBe(false);
        s.input.emit('pointerdown', makeMousePointer(200, 20, 2, true, true));
        expect(s.pointerDownRight).toBe(true);
        s.input.emit('pointerup', makeMousePointer(200, 20, 2, true, false));
        expect(s.pointerDownRight).toBe(false);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(true);
        expect(s.pillPointerCaptured).toBe(true);
        expect(s.pointerDownLeft).toBe(false);
        s.input.emit('pointerup', makeMousePointer(200, 20, 0, false, false));
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        expect(s.pillPointerCaptured).toBe(false);
        expect(s.activePointerIds.size).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('3d. preserves macOS Ctrl+Click right-click emulation (button=0, leftDown=false, rightDown=true) over Top HUD, [M] pill, and battlefield without toggling UI or claiming desktop aim', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = makeCombatSim('ashrain', 8223);
        s.sim.turret.heat = 60;
        s.input.emit('pointermove', makeMousePointer(270, 380, 0, false, false));

        // macOS Ctrl+Click over Top HUD (y = 20): engages RMB cool-vent without UI capture or aim snap
        s.fireInputBufferMs = 120;
        s.input.emit('pointerdown', makeMousePointer(150, 20, 0, false, true));
        expect(s.pointerDownRight).toBe(true);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.heldDesktopAimPointerId).toBeNull();
        expect(s.touchTracker.isAimPointerActive()).toBe(false);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        expect(s.aimX).toBe(270);
        expect(s.aimY).toBe(380);
        expect(s.isManualCoolEngaged()).toBe(true);
        s.input.emit('pointerup', makeMousePointer(150, 20, 0, false, false));
        expect(s.pointerDownRight).toBe(false);
        expect(s.activePointerIds.size).toBe(0);

        // macOS Ctrl+Click over [M] accessibility pill (411, 933): MUST NOT toggle mute or capture UI
        const mutedBefore = s.audioMuted;
        s.input.emit('pointerdown', makeMousePointer(411, 933, 0, false, true));
        expect(s.audioMuted).toBe(mutedBefore);
        expect(s.pointerDownRight).toBe(true);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.touchTracker.isUiPointerCaptured(0)).toBe(false);
        s.input.emit('pointerup', makeMousePointer(411, 933, 0, false, false));
        expect(s.pointerDownRight).toBe(false);

        // macOS Ctrl+Click on battlefield: engages cool-vent and NEVER claims LMB / desktop aim pointer
        s.fireInputBufferMs = 120;
        s.input.emit('pointerdown', makeMousePointer(310, 350, 0, false, true));
        expect(s.pointerDownRight).toBe(true);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.fireInputBufferMs).toBe(0);
        expect(s.heldDesktopAimPointerId).toBeNull();
        expect(s.touchTracker.isAimPointerActive()).toBe(false);
        expect(s.computeHoldFire()).toBe(false);
        expect(s.isManualCoolEngaged()).toBe(true);
        s.input.emit('pointerup', makeMousePointer(310, 350, 0, false, false));
        expect(s.pointerDownRight).toBe(false);
        expect(s.activePointerIds.size).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('3e. keeps modal-suppressed LMB (isPointerSuppressed(0) after Armory [H]/[ESC] beginModalSession) from flipping pointerDownLeft=true or clearing pillPointerCaptured on chorded RMB release', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = makeCombatSim('ashrain', 8224);

        // Hold chorded LMB + RMB on battlefield
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true, false));
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, true, true));
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.pointerDownLeft).toBe(true);
        expect(s.pointerDownRight).toBe(true);

        // Open Armory via [H] and close via [ESC] -> pointer 0 is modal-suppressed until LMB lifts
        const keyH = s.keysByCode.get(72)!;
        const keyEsc = s.keysByCode.get(27)!;
        keyH.emit('down', keyH, { repeat: false });
        expect(s.armoryOpen).toBe(true);
        expect(s.touchTracker.isPointerSuppressed(0)).toBe(true);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.pointerDownRight).toBe(false);
        keyEsc.emit('down', keyEsc, { repeat: false });
        expect(s.armoryOpen).toBe(false);
        expect(s.touchTracker.isPointerSuppressed(0)).toBe(true);
        expect(s.pointerDownLeft).toBe(false);

        // Simulate pillPointerCaptured also set (e.g. closeArmoryResumeRun(true)) & release chorded RMB while LMB stays held
        s.pillPointerCaptured = true;
        s.input.emit('pointerup', makeMousePointer(270, 400, 2, true, false));
        expect(s.touchTracker.isPointerSuppressed(0)).toBe(true);
        expect(s.pointerDownRight).toBe(false);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.pillPointerCaptured).toBe(true);

        // Releasing LMB finally clears modal suppression & pillPointerCaptured cleanly
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false, false));
        expect(s.touchTracker.isPointerSuppressed(0)).toBe(false);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.pillPointerCaptured).toBe(false);
        expect(s.activePointerIds.size).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('3f. battlefield LMB+RMB with LMB released first clears pointerDownLeft, calls touchTracker.onPointerUp(0), and preserves pointerDownRight=true until RMB releases', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        s.sim = makeCombatSim('ashrain', 8225);
        s.sim.turret.heat = 55;

        // Hold LMB then chord RMB on battlefield
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true, false));
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, true, true));
        expect(s.touchTracker.getAimPointerId()).toBe(0);
        expect(s.pointerDownLeft).toBe(true);
        expect(s.pointerDownRight).toBe(true);

        // Release LMB first while RMB remains held
        const onUpSpy = vi.spyOn(s.touchTracker, 'onPointerUp');
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false, true));
        expect(onUpSpy).toHaveBeenCalledWith(0, expect.any(Number));
        expect(s.touchTracker.isAimPointerActive()).toBe(false);
        expect(s.touchTracker.getAimPointerId()).toBeNull();
        expect(s.pointerDownLeft).toBe(false);
        expect(s.heldDesktopAimPointerId).toBeNull();
        expect(s.pointerDownRight).toBe(true);
        expect(s.activePointerIds.has(0)).toBe(true);
        expect(s.isManualCoolEngaged()).toBe(true);
        onUpSpy.mockRestore();

        // Mouse drag while RMB stays held continues updating aim smoothly
        s.input.emit('pointermove', makeMousePointer(340, 320, 2, false, true));
        expect(s.aimX).toBe(340);
        expect(s.aimY).toBe(320);
        expect(s.pointerDownRight).toBe(true);

        // Finally release RMB -> clears pointerDownRight & activePointerIds cleanly
        s.input.emit('pointerup', makeMousePointer(340, 320, 2, false, false));
        expect(s.pointerDownRight).toBe(false);
        expect(s.pointerDownLeft).toBe(false);
        expect(s.activePointerIds.size).toBe(0);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('[P1-4] Upgrade Card Hotkeys (1-4 & Numpad 1-4) reject OS key-repeat events', () => {
    it('ignores repeat=true across all 8 card hotkeys (including held key across 240ms lockout) while non-repeat presses queue normally', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        s.sim = makeUpgradeSim(8230);
        s.enterUpgradePhase();
        expect(s.upgradeInputLockMs).toBeGreaterThan(0);

        // Holding [1] during 240ms lockout -> initial down rejected by lockout
        const key1 = s.keysByCode.get(49)!;
        key1.emit('down', key1, { repeat: false });
        expect(s.pendingCardIndex).toBeNull();

        // Advance past 240ms lockout
        let nowMs = 5000;
        for (let i = 0; i < 16; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(s.upgradeInputLockMs).toBe(0);

        // OS key-repeat across ALL 8 bindings (1..4 and NUMPAD_1..NUMPAD_4) MUST NOT auto-pick!
        for (const code of [49, 50, 51, 52, 97, 98, 99, 100]) {
          const k = s.keysByCode.get(code)!;
          k.emit('down', k, { repeat: true });
          expect(s.pendingCardIndex, `repeat keyCode=${code} must be ignored`).toBeNull();
        }

        // Intentional fresh press (repeat: false) on [1] queues card 0
        key1.emit('down', key1, { repeat: false });
        expect(s.pendingCardIndex).toBe(0);

        // Intentional fresh press on NUMPAD_2 queues card 1
        s.pendingCardIndex = null;
        const num2 = s.keysByCode.get(98)!;
        num2.emit('down', num2, { repeat: false });
        expect(s.pendingCardIndex).toBe(1);

        // Synthetic down with no event object still works
        s.pendingCardIndex = null;
        const key3 = s.keysByCode.get(51)!;
        key3.emit('down', key3);
        expect(s.pendingCardIndex).toBe(2);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });

  describe('[P2-1] Accessibility Hotkeys (M / V / B) reject OS key-repeat events', () => {
    it('ignores repeat=true on M, V, and B while non-repeat presses toggle/cycle normally', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;

      try {
        const keyM = s.keysByCode.get(77)!;
        const keyV = s.keysByCode.get(86)!;
        const keyB = s.keysByCode.get(66)!;

        const initMuted = s.audioMuted;
        const initShakeEnabled = s.accessibility.shakeEnabled;
        const initShakeIntensity = s.accessibility.shakeIntensity;
        const initFlashEnabled = s.accessibility.flashEnabled;
        const initFlashIntensity = s.accessibility.flashIntensity;

        // OS key-repeat MUST NOT toggle/cycle any accessibility setting
        keyM.emit('down', keyM, { repeat: true });
        keyV.emit('down', keyV, { repeat: true });
        keyB.emit('down', keyB, { repeat: true });

        expect(s.audioMuted).toBe(initMuted);
        expect(s.accessibility.shakeEnabled).toBe(initShakeEnabled);
        expect(s.accessibility.shakeIntensity).toBe(initShakeIntensity);
        expect(s.accessibility.flashEnabled).toBe(initFlashEnabled);
        expect(s.accessibility.flashIntensity).toBe(initFlashIntensity);

        // Non-repeat presses toggle/cycle normally
        keyM.emit('down', keyM, { repeat: false });
        expect(s.audioMuted).toBe(!initMuted);

        keyV.emit('down', keyV, { repeat: false });
        expect(
          s.accessibility.shakeEnabled !== initShakeEnabled ||
            s.accessibility.shakeIntensity !== initShakeIntensity,
        ).toBe(true);

        keyB.emit('down', keyB, { repeat: false });
        expect(
          s.accessibility.flashEnabled !== initFlashEnabled ||
            s.accessibility.flashIntensity !== initFlashIntensity,
        ).toBe(true);

        // Event-less synthetic down call also still toggles normally
        const mutedAfterFirst = s.audioMuted;
        keyM.emit('down', keyM);
        expect(s.audioMuted).toBe(!mutedAfterFirst);
      } finally {
        scene.events.emit('shutdown');
      }
    });
  });
});
