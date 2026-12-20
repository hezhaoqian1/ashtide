import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  FIXED_DT_MS,
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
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
    public width = 96;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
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
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setPadding(): this { return this; }
    public setFixedSize(): this { return this; }
    public setStroke(): this { return this; }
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class SpyGraphics {
    public nanCount = 0;
    public strokePathCount = 0;
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.nanCount = 0;
      this.strokePathCount = 0;
      return this;
    }
    private checkNums(...nums: number[]): void {
      for (let i = 0; i < nums.length; i += 1) {
        if (!Number.isFinite(nums[i]!)) {
          this.nanCount += 1;
        }
      }
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkNums(color, alpha);
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number, r = 0): this {
      this.checkNums(x, y, w, h, r);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number, r = 0): this {
      this.checkNums(x, y, w, h, r);
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2);
      return this;
    }
    public strokeTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2);
      return this;
    }
    public lineBetween(x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x1, y1, x2, y2);
      return this;
    }
    public arc(x: number, y: number, r: number, startAngle: number, endAngle: number): this {
      this.checkNums(x, y, r, startAngle, endAngle);
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public lineTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCount += 1;
      return this;
    }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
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
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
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
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new SpyGraphics(),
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

interface SpyGfxProbe {
  nanCount: number;
  strokePathCount: number;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  accumulatorMs: number;
  currentRenderAlpha: number;
  lastUpdateClockMs: number;
  spaceKey: { isDown: boolean };
  hitstopController: {
    trigger(kind: 'kill' | 'crit', durationOverrideMs?: number): boolean;
    readonly isFrozen: boolean;
    readonly remainingMs: number;
    reset(): void;
  };
  renderInterp: { snap(sim: SimState): void };
  worldGfx: SpyGfxProbe;
  hudGfx: SpyGfxProbe;
}

const MAX_TICKS_PER_FRAME = 4;
const MAX_ACCUMULATOR_MS = FIXED_DT_MS * MAX_TICKS_PER_FRAME;
const mountedScenes: SceneProbe[] = [];

function makeStationaryAsher(id = 901): Asher {
  return {
    id,
    kind: 'ash_crawler',
    name: '蠕行灰者',
    archetype: 'crawler',
    x: 270,
    y: 120,
    vx: 0,
    vy: 0,
    radius: 17,
    hp: 5000,
    maxHp: 5000,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

function mountCombatScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(20261220, turretDefToCreateSimOptions(spec));
  s.sim.phase = 'combat';
  s.sim.tideState.pendingSpawns = [];
  s.sim.ashers = [makeStationaryAsher(901)];
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.armoryOpen = false;
  s.spaceKey.isDown = true; // hold Space so turret stays silent and never triggers hitstop
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
  s.prefersReducedMotion = false;
  s.renderInterp.snap(s.sim);
  s.accumulatorMs = 0;
  mountedScenes.push(s);
  return { scene, s };
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    mountedScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

describe('[R148-1 · P1] AshtideScene accumulatorMs Pre-Increment Self-Healing', () => {
  it('Counterexample A: self-heals NaN / -Infinity / negative poison before += effDt instead of permanently stalling sim.tick at 0 ticks/s', () => {
    const { scene, s } = mountCombatScene();
    let clockMs = 1000;

    for (const poisoned of [Number.NaN, Number.NEGATIVE_INFINITY, -1e9, -0.001] as const) {
      s.accumulatorMs = poisoned;
      const tickBefore = s.sim.tick;

      // Single normal 60Hz frame must immediately self-heal and run strictly 1 sim tick
      clockMs += FIXED_DT_MS;
      scene.update(clockMs, FIXED_DT_MS);
      expect(
        s.sim.tick,
        `poisoned accumulatorMs=${String(poisoned)} must recover and step +1 tick on frame 1`,
      ).toBe(tickBefore + 1);
      expect(Number.isFinite(s.accumulatorMs)).toBe(true);
      expect(s.accumulatorMs).toBeCloseTo(0, 6);
      expect(Number.isFinite(s.currentRenderAlpha)).toBe(true);
      expect(s.currentRenderAlpha).toBeGreaterThanOrEqual(0);
      expect(s.currentRenderAlpha).toBeLessThanOrEqual(1);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.hudGfx.strokePathCount).toBe(0);

      // Next 4 normal 60Hz frames advance 4 more ticks without lingering corruption
      for (let f = 0; f < 4; f += 1) {
        clockMs += FIXED_DT_MS;
        scene.update(clockMs, FIXED_DT_MS);
      }
      expect(
        s.sim.tick,
        `poisoned accumulatorMs=${String(poisoned)} must advance 5 total ticks across 5 frames`,
      ).toBe(tickBefore + 5);

      // Sub-tick recovery: 8ms frame heals to 8ms (0 ticks), then 10ms frame steps +1 tick with ~1.3333ms remainder
      s.accumulatorMs = poisoned;
      const subTickBefore = s.sim.tick;
      clockMs += 8;
      scene.update(clockMs, 8);
      expect(s.sim.tick, `sub-tick 8ms after ${String(poisoned)} runs 0 ticks`).toBe(subTickBefore);
      expect(s.accumulatorMs, `sub-tick 8ms after ${String(poisoned)} retains 8ms`).toBeCloseTo(8, 6);

      clockMs += 10;
      scene.update(clockMs, 10);
      expect(s.sim.tick, `sub-tick 8+10ms after ${String(poisoned)} steps +1 tick`).toBe(
        subTickBefore + 1,
      );
      expect(s.accumulatorMs).toBeCloseTo(18 - FIXED_DT_MS, 6);
    }
  });

  it('Counterexample B: self-heals +Infinity / 1e9 / over-cap poison before += effDt so a 16.67ms frame runs 1 tick (and an 8ms frame runs 0 ticks) instead of 4 phantom ticks', () => {
    const { scene, s } = mountCombatScene();
    let clockMs = 2000;

    for (const poisoned of [
      Number.POSITIVE_INFINITY,
      1e9,
      MAX_ACCUMULATOR_MS + 1,
      MAX_ACCUMULATOR_MS + 1e-4,
    ] as const) {
      s.accumulatorMs = poisoned;
      const tickBefore = s.sim.tick;

      // Single 16.67ms frame must NOT execute MAX_TICKS_PER_FRAME (4) phantom teleport ticks
      clockMs += FIXED_DT_MS;
      scene.update(clockMs, FIXED_DT_MS);
      expect(
        s.sim.tick,
        `overflow accumulatorMs=${String(poisoned)} must heal to 0 and step +1 tick, not +4 phantom ticks`,
      ).toBe(tickBefore + 1);
      expect(Number.isFinite(s.accumulatorMs)).toBe(true);
      expect(s.accumulatorMs).toBeCloseTo(0, 6);
      expect(Number.isFinite(s.currentRenderAlpha)).toBe(true);
      expect(s.currentRenderAlpha).toBeGreaterThanOrEqual(0);
      expect(s.currentRenderAlpha).toBeLessThanOrEqual(1);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);

      // Sub-tick 8ms frame must run strictly 0 ticks (NOT 4 phantom ticks) and preserve 8ms
      s.accumulatorMs = poisoned;
      const subTickBefore = s.sim.tick;
      clockMs += 8;
      scene.update(clockMs, 8);
      expect(
        s.sim.tick,
        `overflow accumulatorMs=${String(poisoned)} on 8ms frame must step 0 ticks`,
      ).toBe(subTickBefore);
      expect(s.accumulatorMs).toBeCloseTo(8, 6);

      clockMs += 10;
      scene.update(clockMs, 10);
      expect(s.sim.tick).toBe(subTickBefore + 1);
      expect(s.accumulatorMs).toBeCloseTo(18 - FIXED_DT_MS, 6);
    }
  });

  it('preserves legal accumulatorMs (15.0ms quality-scene baseline, exact 4*FIXED_DT_MS ceiling, 20x50ms cadence) and heals intermission phase identically', () => {
    const { scene, s } = mountCombatScene();
    let clockMs = 3000;

    // 1. quality-scene.test.ts:1994-2016 compatibility: legal 15.0ms + 16.0ms = 31.0ms -> +1 tick, ~14.3333ms remainder
    s.accumulatorMs = 15.0;
    const t0 = s.sim.tick;
    clockMs += 16;
    scene.update(clockMs, 16);
    expect(s.sim.tick).toBe(t0 + 1);
    expect(s.accumulatorMs).toBeCloseTo(31.0 - FIXED_DT_MS, 4);

    // 2. Legal 15.0ms + 50.0ms = 65.0ms -> +3 ticks (50ms), exact 15.0ms remainder preserved
    s.accumulatorMs = 15.0;
    const t1 = s.sim.tick;
    clockMs += 50;
    scene.update(clockMs, 50);
    expect(s.sim.tick).toBe(t1 + 3);
    expect(s.accumulatorMs).toBeCloseTo(15.0, 4);

    // 3. Exact upper boundary (FIXED_DT_MS * MAX_TICKS_PER_FRAME) is legal and NOT cleared
    s.accumulatorMs = MAX_ACCUMULATOR_MS;
    const t2 = s.sim.tick;
    clockMs += 8;
    scene.update(clockMs, 8);
    expect(s.sim.tick).toBe(t2 + MAX_TICKS_PER_FRAME);
    expect(s.accumulatorMs).toBeCloseTo(8, 4);

    // 4. R56-7 cadence: 20 consecutive delta=50 frames from 0 run strictly 3 ticks/frame with 0 remainder
    s.accumulatorMs = 0;
    const t3 = s.sim.tick;
    for (let frame = 0; frame < 20; frame += 1) {
      const before = s.sim.tick;
      clockMs += 50;
      scene.update(clockMs, 50);
      expect(s.sim.tick - before, `frame ${frame} delta=50 runs strictly 3 ticks`).toBe(3);
      expect(s.accumulatorMs, `frame ${frame} delta=50 leaves accumulatorMs === 0`).toBe(0);
    }
    expect(s.sim.tick).toBe(t3 + 60);

    // 5. Intermission phase shares the same fixed-timestep accumulator loop and heals identically
    s.sim.phase = 'intermission';
    s.sim.tideState.intermissionTicksLeft = 180;
    for (const poisoned of [Number.NaN, -1e9, Number.POSITIVE_INFINITY, 1e9] as const) {
      s.accumulatorMs = poisoned;
      const before = s.sim.tick;
      clockMs += FIXED_DT_MS;
      scene.update(clockMs, FIXED_DT_MS);
      expect(s.sim.phase).toBe('intermission');
      expect(
        s.sim.tick,
        `intermission poisoned=${String(poisoned)} heals and runs +1 tick`,
      ).toBe(before + 1);
      expect(s.accumulatorMs).toBeCloseTo(0, 6);
    }
  });

  it('Counterexample C [R148-1-B]: self-heals poisoned accumulatorMs immediately during hitstop-frozen and delta=0 frames without 1.0 -> 0.6/0.48 renderAlpha backward jump, while preserving legal values', () => {
    const { scene, s } = mountCombatScene();
    let clockMs = 4000;

    const allPoisoned = [
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      -1e9,
      -0.001,
      Number.POSITIVE_INFINITY,
      1e9,
      MAX_ACCUMULATOR_MS + 1,
      MAX_ACCUMULATOR_MS + 1e-4,
    ] as const;

    // 1. Hitstop-frozen frame (hitstopStep.frozen === true, effDt === 0):
    //    must heal on frame 1 so renderAlpha stays 0 (never 1.0) and unfreeze advances smoothly 0 -> 0.6
    for (const poisoned of allPoisoned) {
      s.hitstopController.reset();
      expect(s.hitstopController.trigger('kill', 50)).toBe(true);
      expect(s.hitstopController.isFrozen).toBe(true);
      s.accumulatorMs = poisoned;
      const tickBefore = s.sim.tick;

      clockMs += 16;
      scene.update(clockMs, 16);
      expect(s.hitstopController.isFrozen, `still frozen after 16ms/50ms`).toBe(true);
      expect(s.sim.tick, `hitstop frozen frame runs 0 ticks for ${String(poisoned)}`).toBe(tickBefore);
      expect(
        s.accumulatorMs,
        `hitstop frozen frame must immediately heal poisoned=${String(poisoned)} to 0`,
      ).toBe(0);
      expect(
        s.currentRenderAlpha,
        `hitstop frozen frame renderAlpha must be 0 (not 1.0) for ${String(poisoned)}`,
      ).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);

      // Unfreeze frame: exact remaining freeze + 10ms effective dt -> renderAlpha advances smoothly 0 -> 0.6
      const alphaBeforeUnfreeze = s.currentRenderAlpha;
      const remAfterFreeze = s.hitstopController.remainingMs;
      expect(remAfterFreeze).toBeGreaterThan(0);
      expect(remAfterFreeze).toBeLessThanOrEqual(40);
      const unfreezeDt = remAfterFreeze + 10;
      clockMs += unfreezeDt;
      scene.update(clockMs, unfreezeDt);
      expect(s.hitstopController.isFrozen).toBe(false);
      expect(s.sim.tick).toBe(tickBefore);
      expect(s.accumulatorMs).toBeCloseTo(10, 4);
      expect(s.currentRenderAlpha).toBeCloseTo(10 / FIXED_DT_MS, 4);
      expect(s.currentRenderAlpha).toBeGreaterThanOrEqual(alphaBeforeUnfreeze);
    }

    // 2. Zero-delta frame (delta === 0, effDt === 0):
    //    must heal on frame 1 so renderAlpha stays 0 (never 1.0) and next 8ms sub-tick advances smoothly 0 -> 0.48
    for (const poisoned of allPoisoned) {
      s.hitstopController.reset();
      s.accumulatorMs = poisoned;
      const tickBefore = s.sim.tick;

      scene.update(clockMs, 0);
      expect(s.sim.tick, `delta=0 runs 0 ticks for ${String(poisoned)}`).toBe(tickBefore);
      expect(
        s.accumulatorMs,
        `delta=0 frame must immediately heal poisoned=${String(poisoned)} to 0`,
      ).toBe(0);
      expect(
        s.currentRenderAlpha,
        `delta=0 frame renderAlpha must be 0 (not 1.0) for ${String(poisoned)}`,
      ).toBe(0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.hudGfx.nanCount).toBe(0);

      const alphaBeforeSubTick = s.currentRenderAlpha;
      clockMs += 8;
      scene.update(clockMs, 8);
      expect(s.sim.tick).toBe(tickBefore);
      expect(s.accumulatorMs).toBeCloseTo(8, 4);
      expect(s.currentRenderAlpha).toBeCloseTo(8 / FIXED_DT_MS, 4);
      expect(s.currentRenderAlpha).toBeGreaterThanOrEqual(alphaBeforeSubTick);
    }

    // 3. Legal accumulatorMs values remain untouched across hitstop-frozen and delta=0 frames
    for (const legal of [10, 15.0, FIXED_DT_MS, MAX_ACCUMULATOR_MS] as const) {
      s.hitstopController.reset();
      expect(s.hitstopController.trigger('kill', 50)).toBe(true);
      s.accumulatorMs = legal;
      const tickBefore = s.sim.tick;
      clockMs += 16;
      scene.update(clockMs, 16);
      expect(s.sim.tick).toBe(tickBefore);
      expect(
        s.accumulatorMs,
        `hitstop frozen frame must preserve legal accumulatorMs=${legal}`,
      ).toBeCloseTo(legal, 6);

      s.hitstopController.reset();
      s.accumulatorMs = legal;
      scene.update(clockMs, 0);
      expect(s.sim.tick).toBe(tickBefore);
      expect(
        s.accumulatorMs,
        `delta=0 frame must preserve legal accumulatorMs=${legal}`,
      ).toBeCloseTo(legal, 6);
    }
  });

  it('preserves playtest-harness.test.ts:28597-28600 source-code literal lock lines and guards accumulatorMs before upgrade/hitstop/zero-dt branches', () => {
    const sceneSource = readFileSync(
      resolve(process.cwd(), 'src/game/AshtideScene.ts'),
      'utf8',
    );
    expect(sceneSource).toContain('const MAX_TICKS_PER_FRAME = 4;');
    expect(sceneSource).toContain(
      'while (this.accumulatorMs >= FIXED_DT_MS - 1e-9 && ticksRan < MAX_TICKS_PER_FRAME)',
    );
    expect(sceneSource).toContain(
      'this.accumulatorMs = Math.max(0, this.accumulatorMs - FIXED_DT_MS);',
    );

    const visualFxMarker =
      'this.updateVisualEffects(rawDt, effDt, frozenDt, wallSafeDt, safeBufferDtMs);';
    const upgradeBranchMarker = "if (this.sim.phase === 'upgrade') {";
    const visualFxIdx = sceneSource.indexOf(visualFxMarker);
    expect(visualFxIdx).toBeGreaterThan(-1);
    const upgradeIdx = sceneSource.indexOf(upgradeBranchMarker, visualFxIdx);
    expect(upgradeIdx).toBeGreaterThan(visualFxIdx);
    const preBranchSlice = sceneSource.slice(visualFxIdx, upgradeIdx);
    expect(preBranchSlice).toContain('!Number.isFinite(this.accumulatorMs)');
    expect(preBranchSlice).toContain('this.accumulatorMs < 0');
    expect(preBranchSlice).toContain('this.accumulatorMs > FIXED_DT_MS * MAX_TICKS_PER_FRAME');
    expect(preBranchSlice).toContain('this.accumulatorMs = 0;');
  });
});
