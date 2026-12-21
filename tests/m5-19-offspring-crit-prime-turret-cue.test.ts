import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX,
  FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX,
  FIELD_REPAIR_EMPOWER_DARK_BACK_HEX,
  OFFSPRING_CRIT_PRIME_CORE_HEX,
  OFFSPRING_CRIT_PRIME_DARK_BACK_HEX,
  OFFSPRING_CRIT_PRIME_MAGENTA_HEX,
  OFFSPRING_CRIT_PRIME_PULSE_HZ,
  OFFSPRING_CRIT_PRIME_RIM_HEX,
  OFFSPRING_CRIT_SHRED_HEX,
  OFFSPRING_CRIT_SHRED_RIM_HEX,
  TURRET_VISUALS_ASPHALT_HEX,
  drawFieldRepairEmpowerCue,
  drawOffspringCritPrimeCue,
  drawTurretOffspringCritPrimeCue,
  type GraphicsLike,
  type OffspringCritPrimeCardModsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  type SimState,
} from '../src/sim/index.ts';

type RecordedDraw =
  | {
      readonly kind: 'rect';
      readonly color: number;
      readonly alpha: number;
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    }
  | {
      readonly kind: 'tri';
      readonly color: number;
      readonly alpha: number;
      readonly x0: number;
      readonly y0: number;
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    };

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
    public width = 84;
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
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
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
    public color = 0;
    public alpha = 1;
    public nanCount = 0;
    public negZeroCount = 0;
    public strokePathCalls = 0;
    public arcCalls = 0;
    public fillPathCalls = 0;
    public fillStyleCalls = 0;
    public draws: RecordedDraw[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.draws.length = 0;
      this.nanCount = 0;
      this.negZeroCount = 0;
      this.strokePathCalls = 0;
      this.arcCalls = 0;
      this.fillPathCalls = 0;
      this.fillStyleCalls = 0;
      return this;
    }
    private checkNums(...nums: number[]): void {
      for (let i = 0; i < nums.length; i += 1) {
        const v = nums[i]!;
        if (!Number.isFinite(v)) this.nanCount += 1;
        if (Object.is(v, -0)) this.negZeroCount += 1;
      }
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkNums(color, alpha);
      this.color = color;
      this.alpha = alpha;
      this.fillStyleCalls += 1;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h, this.alpha);
      this.draws.push({ kind: 'rect', color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2, this.alpha);
      this.draws.push({
        kind: 'tri',
        color: this.color,
        alpha: this.alpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this {
      this.arcCalls += 1;
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      return this;
    }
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

interface SpyGfxInst extends GraphicsLike {
  nanCount: number;
  negZeroCount: number;
  strokePathCalls: number;
  arcCalls: number;
  fillPathCalls: number;
  fillStyleCalls: number;
  draws: RecordedDraw[];
  clear(): SpyGfxInst;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  visualTimeMs: number;
  lastUpdateClockMs: number;
  simAccumulatorMs: number;
  aimX: number;
  aimY: number;
  worldGfx: SpyGfxInst;
  fxGfx: SpyGfxInst;
  create(): void;
  drawTurret(
    g: SpyGfxInst,
    fx: SpyGfxInst,
    renderAngle: number,
    renderRecoil: number,
  ): boolean;
}

const WORLD_CLIP_BOUNDS: TurretClipBounds = Object.freeze({
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: 74,
  maxY: 906,
});

function createDirectSpyGfx(): SpyGfxInst {
  const draws: RecordedDraw[] = [];
  let color = 0;
  let alpha = 1;
  const check = (...nums: number[]) => {
    for (let i = 0; i < nums.length; i += 1) {
      const v = nums[i]!;
      if (!Number.isFinite(v)) gfx.nanCount += 1;
      if (Object.is(v, -0)) gfx.negZeroCount += 1;
    }
  };
  const gfx: SpyGfxInst = {
    nanCount: 0,
    negZeroCount: 0,
    strokePathCalls: 0,
    arcCalls: 0,
    fillPathCalls: 0,
    fillStyleCalls: 0,
    draws,
    clear() {
      draws.length = 0;
      gfx.nanCount = 0;
      gfx.negZeroCount = 0;
      gfx.strokePathCalls = 0;
      gfx.arcCalls = 0;
      gfx.fillPathCalls = 0;
      gfx.fillStyleCalls = 0;
      return gfx;
    },
    fillStyle(c: number, a = 1) {
      check(c, a);
      color = c;
      alpha = a;
      gfx.fillStyleCalls += 1;
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      check(w, c, a);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      check(x, y, w, h, alpha);
      draws.push({ kind: 'rect', color, alpha, x, y, w, h });
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      check(x0, y0, x1, y1, x2, y2, alpha);
      draws.push({ kind: 'tri', color, alpha, x0, y0, x1, y1, x2, y2 });
      return gfx;
    },
    beginPath() { return gfx; },
    moveTo() { return gfx; },
    lineTo() { return gfx; },
    strokePath() {
      gfx.strokePathCalls += 1;
      return gfx;
    },
  };
  return gfx;
}

type Rgb = readonly [number, number, number];

function hexToRgb(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function blendOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function drawBounds(d: RecordedDraw): { minX: number; maxX: number; minY: number; maxY: number } {
  if (d.kind === 'rect') {
    return { minX: d.x, maxX: d.x + d.w, minY: d.y, maxY: d.y + d.h };
  }
  return {
    minX: Math.min(d.x0, d.x1, d.x2),
    maxX: Math.max(d.x0, d.x1, d.x2),
    minY: Math.min(d.y0, d.y1, d.y2),
    maxY: Math.max(d.y0, d.y1, d.y2),
  };
}

function rectsOverlap(
  a: { minX: number; maxX: number; minY: number; maxY: number },
  b: { minX: number; maxX: number; minY: number; maxY: number },
): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function countDarkAfterBright(draws: readonly RecordedDraw[]): number {
  let seenBright = false;
  let violations = 0;
  for (let i = 0; i < draws.length; i += 1) {
    const d = draws[i]!;
    if (d.color === OFFSPRING_CRIT_PRIME_DARK_BACK_HEX) {
      if (seenBright) violations += 1;
    } else {
      seenBright = true;
    }
  }
  return violations;
}

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 19001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  scene.sim = createSimState(seed);
  scene.sim.phase = 'combat';
  scene.sim.tideState.pendingSpawns.length = 0;
  scene.sim.ashers.length = 0;
  scene.sim.projectiles.length = 0;
  scene.sim.burnZones.length = 0;
  scene.accessibility = { ...DEFAULT_ACCESSIBILITY };
  scene.prefersReducedMotion = false;
  scene.armoryOpen = false;
  scene.visualTimeMs = 1000;
  scene.lastUpdateClockMs = 1000;
  scene.simAccumulatorMs = 0;
  scene.aimX = TURRET_X;
  scene.aimY = 360;
  activeScenes.push(scene);
  return scene;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop()!;
    s.events.emit('shutdown');
  }
});

describe('#19 Offspring Crit Prime & Max-Stack Shred Diegetic Cue (turretVisuals)', () => {
  it('1. early-exits with 0 draws and 0 fillStyle calls when inactive, unset, corrupted, or out of bounds', () => {
    const g = createDirectSpyGfx();

    // Unset / null / empty scene adapter inputs
    expect(drawTurretOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, null, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawTurretOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, undefined, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawTurretOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, {}, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);

    // Primed false + below max stacks / zero shred / non-finite fields
    const inactiveCases: ReadonlyArray<OffspringCritPrimeCardModsLike> = [
      { offspringKillCritPrimed: false, offspringHarvestStacks: 11, offspringMaxStacksPerTide: 12, offspringMaxStacksCritArmorShredBonus: 0.15 },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringMaxStacksCritArmorShredBonus: 0 },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringMaxStacksCritArmorShredBonus: -0.1 },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringMaxStacksCritArmorShredBonus: Number.NaN },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringMaxStacksCritArmorShredBonus: Number.POSITIVE_INFINITY },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 0, offspringMaxStacksCritArmorShredBonus: 0.15 },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: Number.NaN, offspringMaxStacksCritArmorShredBonus: 0.15 },
      { offspringKillCritPrimed: false, offspringHarvestStacks: Number.NaN, offspringMaxStacksPerTide: 12, offspringMaxStacksCritArmorShredBonus: 0.15 },
      { offspringKillCritPrimed: false, offspringHarvestStacks: Number.POSITIVE_INFINITY, offspringMaxStacksPerTide: 12, offspringMaxStacksCritArmorShredBonus: 0.15 },
    ];
    for (const mods of inactiveCases) {
      expect(drawTurretOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, mods, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    }

    // Invalid coords / invalid clipBounds (including null & primitives) / completely outside clipBounds
    expect(drawOffspringCritPrimeCue(g, Number.NaN, TURRET_Y, true, 0, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, TURRET_X, Number.POSITIVE_INFINITY, true, 0, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, 1e6, TURRET_Y, true, 0, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, true, 0, 12, 0.15, 500, false, { minX: 400, maxX: 100, minY: 0, maxY: 900 })).toBe(0);
    expect(drawOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, true, 12, 12, 0.15, 500, false, null as unknown as TurretClipBounds)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, true, 12, 12, 0.15, 500, false, 42 as unknown as TurretClipBounds)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, true, 12, 12, 0.15, 500, false, 'bad' as unknown as TurretClipBounds)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, -400, TURRET_Y, true, 0, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, 900, TURRET_Y, false, 12, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawOffspringCritPrimeCue(g, TURRET_X, 950, true, 12, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);

    expect(g.draws).toHaveLength(0);
    expect(g.fillStyleCalls).toBe(0);
    expect(g.strokePathCalls).toBe(0);
    expect(g.nanCount).toBe(0);
  });

  it('1b. gates cue off for #44 Capacitor Strike & zero-crit #59 Weld Drone Bay while allowing positive-crit #59', () => {
    const g = createDirectSpyGfx();
    const critGatedCases: ReadonlyArray<OffspringCritPrimeCardModsLike> = [
      { offspringKillCritPrimed: true, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02, offspringMaxStacksCritArmorShredBonus: 0.15, hasCapacitorStrike: true },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02, offspringCritMultPerKill: 0.04, hasCapacitorStrike: true },
      { offspringKillCritPrimed: true, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02, hasWeldDroneBay: true, weldCritChanceOverride: 0 },
      { offspringKillCritPrimed: false, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02, hasWeldDroneBay: true, weldCritChanceOverride: 0 },
      { offspringKillCritPrimed: true, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02, hasWeldDroneBay: true, weldCritChanceOverride: undefined },
      { offspringKillCritPrimed: true, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02, hasWeldDroneBay: true, weldCritChanceOverride: Number.NaN },
      { offspringKillCritPrimed: true, offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02, hasWeldDroneBay: true, weldCritChanceOverride: -0.1 },
    ];
    for (const mods of critGatedCases) {
      expect(drawTurretOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, mods, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    }
    expect(g.draws).toHaveLength(0);
    expect(g.fillStyleCalls).toBe(0);

    // #19 + #59 with positive finite weldCritChanceOverride (0.25) remains allowed
    const gWeldPos = createDirectSpyGfx();
    expect(
      drawTurretOffspringCritPrimeCue(
        gWeldPos,
        TURRET_X,
        TURRET_Y,
        {
          offspringKillCritPrimed: true,
          offspringHarvestStacks: 12,
          offspringMaxStacksPerTide: 12,
          offspringCritChancePerKill: 0.02,
          hasWeldDroneBay: true,
          weldCritChanceOverride: 0.25,
        },
        500,
        false,
        WORLD_CLIP_BOUNDS,
      ),
    ).toBe(2);
    expect(gWeldPos.draws.length).toBeGreaterThan(0);
  });

  it('1c. matches engine.ts:4815-4830 stack normalization (Math.trunc + 1_000 cap) and live #841 SPLIT_HARVEST max-stack parity', () => {
    // Fractional & > 1_000 stack normalization parity
    const gInactive = createDirectSpyGfx();
    expect(drawOffspringCritPrimeCue(gInactive, TURRET_X, TURRET_Y, false, 0.5, 0.5, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawOffspringCritPrimeCue(gInactive, TURRET_X, TURRET_Y, false, 11.9, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawOffspringCritPrimeCue(gInactive, TURRET_X, TURRET_Y, false, 999, 1200, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(gInactive.draws).toHaveLength(0);
    expect(gInactive.fillStyleCalls).toBe(0);

    expect(drawOffspringCritPrimeCue(createDirectSpyGfx(), TURRET_X, TURRET_Y, false, 12.5, 12, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(1);
    expect(drawOffspringCritPrimeCue(createDirectSpyGfx(), TURRET_X, TURRET_Y, false, 1500, 1200, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(1);
    expect(drawOffspringCritPrimeCue(createDirectSpyGfx(), TURRET_X, TURRET_Y, false, 1000, 1200, 0.15, 500, false, WORLD_CLIP_BOUNDS)).toBe(1);

    // Live #841 Commit 7M parity: SPLIT_HARVEST CardModifiers without Slice BJ shred/prime fields
    const gLive841 = createDirectSpyGfx();
    expect(
      drawTurretOffspringCritPrimeCue(
        gLive841,
        TURRET_X,
        TURRET_Y,
        {
          offspringHarvestStacks: 12,
          offspringMaxStacksPerTide: 12,
          offspringCritChancePerKill: 0.02,
          offspringCritMultPerKill: 0.04,
          offspringKillCritPrimed: undefined,
          offspringMaxStacksCritArmorShredBonus: undefined,
        },
        500,
        false,
        WORLD_CLIP_BOUNDS,
      ),
    ).toBe(1);
    expect(gLive841.draws.length).toBeGreaterThan(0);
    expect(
      drawTurretOffspringCritPrimeCue(
        createDirectSpyGfx(),
        TURRET_X,
        TURRET_Y,
        { offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0.02 },
        500,
        false,
        WORLD_CLIP_BOUNDS,
      ),
    ).toBe(1);
    expect(
      drawTurretOffspringCritPrimeCue(
        createDirectSpyGfx(),
        TURRET_X,
        TURRET_Y,
        { offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritMultPerKill: 0.04 },
        500,
        false,
        WORLD_CLIP_BOUNDS,
      ),
    ).toBe(1);
    // Still strictly 0 when #19 is not held (all effect fields 0/undefined)
    expect(
      drawTurretOffspringCritPrimeCue(
        createDirectSpyGfx(),
        TURRET_X,
        TURRET_Y,
        { offspringHarvestStacks: 12, offspringMaxStacksPerTide: 12, offspringCritChancePerKill: 0, offspringCritMultPerKill: 0 },
        500,
        false,
        WORLD_CLIP_BOUNDS,
      ),
    ).toBe(0);
  });

  it('2. renders State 1 (max-stack shred), State 2 (guaranteed crit primed), and State 2 + max-stack shred flank wing ticks distinctly', () => {
    // State 1: !isPrimed && isMaxStackShred -> returns 1, 18x14 obsidian pod, violet rim + amber diamond, steady 0Hz
    const gState1A = createDirectSpyGfx();
    const gState1B = createDirectSpyGfx();
    const periodMs = 1000 / OFFSPRING_CRIT_PRIME_PULSE_HZ;
    expect(
      drawOffspringCritPrimeCue(gState1A, TURRET_X, TURRET_Y, false, 12, 12, 0.15, periodMs * 0.25, false, WORLD_CLIP_BOUNDS, 1),
    ).toBe(1);
    expect(
      drawOffspringCritPrimeCue(gState1B, TURRET_X, TURRET_Y, false, 12, 12, 0.15, periodMs * 0.75, true, WORLD_CLIP_BOUNDS, 0),
    ).toBe(1);
    expect(gState1A.draws).toEqual(gState1B.draws);
    expect(gState1A.fillStyleCalls).toBe(3);

    const s1Back = gState1A.draws.find((d) => d.kind === 'rect' && d.color === OFFSPRING_CRIT_PRIME_DARK_BACK_HEX);
    expect(s1Back && s1Back.kind === 'rect' ? [s1Back.x, s1Back.y, s1Back.w, s1Back.h, s1Back.alpha] : null).toEqual([
      TURRET_X - 48 - 18,
      TURRET_Y + 26,
      18,
      14,
      0.94,
    ]);
    const s1Rims = gState1A.draws.filter((d) => d.kind === 'rect' && d.color === OFFSPRING_CRIT_SHRED_RIM_HEX);
    const s1DiamondTris = gState1A.draws.filter((d) => d.kind === 'tri' && d.color === OFFSPRING_CRIT_SHRED_HEX);
    expect(s1Rims).toHaveLength(4);
    expect(s1Rims[0]!.alpha).toBeCloseTo(0.9, 6);
    expect(s1DiamondTris).toHaveLength(2);
    expect(s1DiamondTris[0]!.alpha).toBeCloseTo(0.92, 6);

    // State 2 (primed only): returns 2, 26x14 pod, crit-gold rim + magenta outer diamond + gold core diamond, 0 flank ticks
    const gState2 = createDirectSpyGfx();
    expect(
      drawOffspringCritPrimeCue(gState2, TURRET_X, TURRET_Y, true, 5, 12, 0.15, 0, false, WORLD_CLIP_BOUNDS, 1),
    ).toBe(2);
    expect(gState2.fillStyleCalls).toBe(4);
    const s2Back = gState2.draws.find((d) => d.kind === 'rect' && d.color === OFFSPRING_CRIT_PRIME_DARK_BACK_HEX);
    expect(s2Back && s2Back.kind === 'rect' ? [s2Back.x, s2Back.y, s2Back.w, s2Back.h] : null).toEqual([
      TURRET_X - 48 - 26,
      TURRET_Y + 26,
      26,
      14,
    ]);
    expect(gState2.draws.filter((d) => d.kind === 'rect' && d.color === OFFSPRING_CRIT_PRIME_RIM_HEX)).toHaveLength(4);
    expect(gState2.draws.filter((d) => d.kind === 'tri' && d.color === OFFSPRING_CRIT_PRIME_MAGENTA_HEX)).toHaveLength(2);
    expect(gState2.draws.filter((d) => d.kind === 'tri' && d.color === OFFSPRING_CRIT_PRIME_CORE_HEX)).toHaveLength(2);
    expect(gState2.draws.filter((d) => d.color === OFFSPRING_CRIT_SHRED_HEX)).toHaveLength(0);

    // State 2 + max-stack shred simultaneous: returns 2, same 26x14 pod + 2 flanking amber chevron wings inside pod
    const gState2Shred = createDirectSpyGfx();
    expect(
      drawOffspringCritPrimeCue(gState2Shred, TURRET_X, TURRET_Y, true, 12, 12, 0.15, 0, false, WORLD_CLIP_BOUNDS, 1),
    ).toBe(2);
    expect(gState2Shred.fillStyleCalls).toBe(5);
    const flankWings = gState2Shred.draws.filter(
      (d): d is Extract<RecordedDraw, { kind: 'tri' }> => d.kind === 'tri' && d.color === OFFSPRING_CRIT_SHRED_HEX,
    );
    expect(flankWings).toHaveLength(2);
    const podLeft = TURRET_X - 48 - 26;
    const podRight = TURRET_X - 48;
    const podCenterX = podLeft + 13;
    const leftWingB = drawBounds(flankWings[0]!);
    const rightWingB = drawBounds(flankWings[1]!);
    expect(leftWingB.minX).toBeGreaterThan(podLeft + 1);
    expect(leftWingB.maxX).toBeLessThan(podCenterX - 5);
    expect(rightWingB.minX).toBeGreaterThan(podCenterX + 5);
    expect(rightWingB.maxX).toBeLessThan(podRight - 1);
    expect(leftWingB.minY).toBeGreaterThan(TURRET_Y + 27);
    expect(rightWingB.maxY).toBeLessThan(TURRET_Y + 39);
  });

  it('3. enforces symmetric left lower-shoulder geometry clearance (0 overlap with #14, rings, #51 vents, barrels, tagBox, cool pad) + left-edge auto-flip & partial clipping', () => {
    const g14 = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(g14, TURRET_X, TURRET_Y, 1.5, 0, true, 0, 0, 6, 250, false, WORLD_CLIP_BOUNDS, 1),
    ).toBe(2);
    const r14MinX = Math.min(...g14.draws.map((d) => drawBounds(d).minX));

    const forbiddenBoxes = [
      { label: '#51 slag-plate cooling vents', minX: TURRET_X - 44.55, maxX: TURRET_X + 44.55, minY: TURRET_Y - 7.65, maxY: TURRET_Y + 7.65 },
      { label: 'low-elevation -0.16 rad barrels', minX: TURRET_X - 50, maxX: TURRET_X + 50, minY: TURRET_Y - 20, maxY: TURRET_Y + 12 },
      { label: 'tagBox', minX: TURRET_X + 48, maxX: TURRET_X + 48 + 64, minY: TURRET_Y - 8, maxY: TURRET_Y + 12 },
      { label: '#24 Furnace Overpressure strip', minX: 136, maxX: 210, minY: 846, maxY: 862 },
      { label: '#44 Capacitor Strike strip', minX: 136, maxX: 210, minY: 868, maxY: 884 },
      { label: 'armory pill', minX: 0, maxX: 112, minY: 830, maxY: 906 },
      { label: 'real TOUCH_COOL_PAD_HIT_RECT', minX: 414, maxX: 532, minY: 851, maxY: 905 },
      { label: 'defense line stripe', minX: 0, maxX: 540, minY: 0, maxY: DEFENSE_LINE_Y + 6 },
      { label: 'bottom HUD bar', minX: 0, maxX: 540, minY: 906, maxY: 960 },
      { label: 'throttle 4-pip arc', minX: TURRET_X - 24, maxX: TURRET_X + 24, minY: TURRET_Y + 31, maxY: TURRET_Y + 37 },
    ];

    const configs: ReadonlyArray<{ label: string; primed: boolean; stacks: number }> = [
      { label: 'State 1 Shred', primed: false, stacks: 12 },
      { label: 'State 2 Primed', primed: true, stacks: 3 },
      { label: 'State 2 Primed+Shred', primed: true, stacks: 12 },
    ];

    for (const cfg of configs) {
      const g = createDirectSpyGfx();
      drawOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, cfg.primed, cfg.stacks, 12, 0.15, 250, false, WORLD_CLIP_BOUNDS, 1);
      expect(g.draws.length).toBeGreaterThan(0);
      for (const d of g.draws) {
        const b = drawBounds(d);
        expect(b.minX).toBeGreaterThanOrEqual(WORLD_CLIP_BOUNDS.minX);
        expect(b.maxX).toBeLessThanOrEqual(WORLD_CLIP_BOUNDS.maxX);
        expect(b.minY).toBeGreaterThanOrEqual(WORLD_CLIP_BOUNDS.minY);
        expect(b.maxY).toBeLessThanOrEqual(WORLD_CLIP_BOUNDS.maxY);
        // Strictly clear of #14 right lower-shoulder pod
        expect(b.maxX).toBeLessThan(r14MinX);
        // Strictly outside r <= 44.55 turret rings (hypot(48, 16) = 50.6px)
        const nearestDx = Math.max(b.minX - TURRET_X, 0, TURRET_X - b.maxX);
        const nearestDy = Math.max(b.minY - TURRET_Y, 0, TURRET_Y - b.maxY);
        expect(Math.hypot(nearestDx, nearestDy), `${cfg.label} breached r=44.55 envelope`).toBeGreaterThan(44.55);
        for (const box of forbiddenBoxes) {
          expect(rectsOverlap(b, box), `${cfg.label} overlapped ${box.label}`).toBe(false);
        }
      }
    }

    // Vertical partial clip (bottom half clipped): all rects & triangles stay strictly inside clipBounds
    const partialYClip: TurretClipBounds = { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 74, maxY: TURRET_Y + 33 };
    const gPartial = createDirectSpyGfx();
    expect(
      drawOffspringCritPrimeCue(gPartial, TURRET_X, TURRET_Y, true, 12, 12, 0.15, 250, false, partialYClip, 1),
    ).toBe(2);
    expect(gPartial.draws.length).toBeGreaterThan(0);
    for (const d of gPartial.draws) {
      const b = drawBounds(d);
      expect(b.minY).toBeGreaterThanOrEqual(partialYClip.minY - 1e-6);
      expect(b.maxY).toBeLessThanOrEqual(partialYClip.maxY + 1e-6);
    }
  });

  it('3b. left-edge auto-flip clears simultaneous #14 State 2 & State 3 with 0 overlap and falls back cleanly on tight right edge', () => {
    const leftEdgeClip: TurretClipBounds = { minX: 50, maxX: 490, minY: 0, maxY: 960 };
    const gLeftFlip14S2 = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(gLeftFlip14S2, 100, TURRET_Y, 1.5, 0, true, 0, 0, 6, 250, false, leftEdgeClip, 1),
    ).toBe(2);
    const gLeftFlip14S3 = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(gLeftFlip14S3, 100, TURRET_Y, 1.5, 0, false, 60, 4, 6, 250, false, leftEdgeClip, 1),
    ).toBe(3);
    const gLeftFlip = createDirectSpyGfx();
    expect(
      drawOffspringCritPrimeCue(gLeftFlip, 100, TURRET_Y, true, 12, 12, 0.15, 250, false, leftEdgeClip, 1),
    ).toBe(2);
    for (const d of gLeftFlip.draws) {
      const b = drawBounds(d);
      expect(b.minX).toBeGreaterThanOrEqual(100 + 102);
      expect(b.maxX).toBeLessThanOrEqual(leftEdgeClip.maxX - 2);
      for (const d14 of gLeftFlip14S2.draws) {
        expect(rectsOverlap(b, drawBounds(d14)), 'left-edge flip #19 overlapped #14 State 2').toBe(false);
      }
      for (const d14 of gLeftFlip14S3.draws) {
        expect(rectsOverlap(b, drawBounds(d14)), 'left-edge flip #19 overlapped #14 State 3').toBe(false);
      }
    }

    // Tight right-edge fallback when cx+102+podW > maxX-2 -> falls back to cx+48
    const tightRightClip: TurretClipBounds = { minX: 50, maxX: 200, minY: 0, maxY: 960 };
    const gTightRight = createDirectSpyGfx();
    expect(
      drawOffspringCritPrimeCue(gTightRight, 100, TURRET_Y, true, 12, 12, 0.15, 250, false, tightRightClip, 1),
    ).toBe(2);
    for (const d of gTightRight.draws) {
      const b = drawBounds(d);
      expect(b.minX).toBeGreaterThanOrEqual(100 + 48);
      expect(b.maxX).toBeLessThanOrEqual(tightRightClip.maxX - 2);
    }

    // Narrow clipBounds where neither shoulder fits -> clamps inside [minX+2, maxX-2]
    const narrowClip: TurretClipBounds = { minX: 100, maxX: 160, minY: 74, maxY: 906 };
    const gNarrow = createDirectSpyGfx();
    expect(
      drawOffspringCritPrimeCue(gNarrow, 120, TURRET_Y, true, 12, 12, 0.15, 250, false, narrowClip, 1),
    ).toBe(2);
    for (const d of gNarrow.draws) {
      const b = drawBounds(d);
      expect(b.minX).toBeGreaterThanOrEqual(narrowClip.minX + 2);
      expect(b.maxX).toBeLessThanOrEqual(narrowClip.maxX - 2);
    }
  });

  it('4. satisfies Plan-A 2-pass ordering, WCAG 1.4.11 >= 4.5:1 contrast, 0 strokePath/arc/fillPath, WebGL FastGraphicsBatch & Canvas2D fallback', () => {
    const surfaces = [0x2f343e, TURRET_VISUALS_ASPHALT_HEX, 0x1d2026, 0x475569] as const;

    const states: ReadonlyArray<{ label: string; primed: boolean; stacks: number; fi: number }> = [
      { label: 'State 1 steady', primed: false, stacks: 12, fi: 0 },
      { label: 'State 2 Flash-OFF baseline', primed: true, stacks: 12, fi: 0 },
      { label: 'State 2 Flash-ON peak', primed: true, stacks: 12, fi: 1 },
    ];

    for (const st of states) {
      const g = createDirectSpyGfx();
      const periodMs = 1000 / OFFSPRING_CRIT_PRIME_PULSE_HZ;
      drawOffspringCritPrimeCue(g, TURRET_X, TURRET_Y, st.primed, st.stacks, 12, 0.15, periodMs * 0.25, false, WORLD_CLIP_BOUNDS, st.fi);
      expect(g.nanCount).toBe(0);
      expect(g.negZeroCount).toBe(0);
      expect(g.strokePathCalls).toBe(0);
      expect(g.arcCalls).toBe(0);
      expect(g.fillPathCalls).toBe(0);
      expect(countDarkAfterBright(g.draws), `${st.label}: dark backing must strictly precede foreground`).toBe(0);

      const back = g.draws.find((d) => d.color === OFFSPRING_CRIT_PRIME_DARK_BACK_HEX)!;
      expect(back).toBeDefined();
      const fgDraws = g.draws.filter((d) => d.color !== OFFSPRING_CRIT_PRIME_DARK_BACK_HEX);
      expect(fgDraws.length).toBeGreaterThan(0);

      for (const bgHex of surfaces) {
        const compBack = blendOver(hexToRgb(back.color), back.alpha, hexToRgb(bgHex));
        for (const fg of fgDraws) {
          const compFg = blendOver(hexToRgb(fg.color), fg.alpha, compBack);
          expect(
            contrastRatio(compFg, compBack),
            `${st.label} color=0x${fg.color.toString(16)} over bg=0x${bgHex.toString(16)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }

    // WebGL FastGraphicsBatch: zero strokePath, zero legacy fallback, triCount > 0
    const commandBuffer: unknown[] = [];
    const mockWebGLGfx = {
      commandBuffer,
      scene: { sys: { renderer: { type: 2 } } },
      defaultFillColor: 0xffffff,
      defaultFillAlpha: 1,
      defaultStrokeWidth: 1,
      defaultStrokeColor: 0xffffff,
      defaultStrokeAlpha: 1,
      clear() { commandBuffer.length = 0; return this; },
      fillStyle(c: number, a = 1) { commandBuffer.push(7, c, a); return this; },
      lineStyle() { return this; },
      fillRect(x: number, y: number, w: number, h: number) { commandBuffer.push(3, x, y, w, h); return this; },
      fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
        commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
        return this;
      },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      closePath() { return this; },
      fillPath() { return this; },
      strokePath() { throw new Error('strokePath must never be called'); },
      save() { return this; },
      restore() { return this; },
      translateCanvas() { return this; },
      scaleCanvas() { return this; },
      rotateCanvas() { return this; },
      renderWebGL() {},
      renderCanvas() {},
      destroy() {},
    };
    expect(installFastWebGLGraphicsBatch(mockWebGLGfx)).toBe(true);
    mockWebGLGfx.clear();
    expect(
      drawOffspringCritPrimeCue(
        mockWebGLGfx as unknown as GraphicsLike,
        TURRET_X,
        TURRET_Y,
        true,
        12,
        12,
        0.15,
        250,
        false,
        WORLD_CLIP_BOUNDS,
        1,
      ),
    ).toBe(2);
    const stats = getFastWebGLGraphicsBatchStats(mockWebGLGfx);
    expect(stats).not.toBeNull();
    expect(stats!.triCount).toBe(16);
    expect(stats!.legacyCmdCount).toBe(0);
    expect(stats!.hasLegacySeg).toBe(false);

    // Canvas2D fallback (no fillTriangle, only fillRect + closed poly fillPath): renders cleanly without throwing
    let c2dRects = 0;
    let c2dPolys = 0;
    const mockCanvas2DGfx = {
      fillStyle() { return this; },
      lineStyle() { return this; },
      fillRect() { c2dRects += 1; return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      closePath() { return this; },
      fillPath() { c2dPolys += 1; return this; },
      strokePath() { throw new Error('strokePath must never be called'); },
    };
    expect(
      drawOffspringCritPrimeCue(
        mockCanvas2DGfx as unknown as GraphicsLike,
        TURRET_X,
        TURRET_Y,
        true,
        12,
        12,
        0.15,
        250,
        false,
        WORLD_CLIP_BOUNDS,
        1,
      ),
    ).toBe(2);
    expect(c2dRects).toBe(5);
    expect(c2dPolys).toBe(6);

    // Polygon-only graphics without fillRect and without fillTriangle -> returns 0 cleanly without emitting unbacked diamonds
    let polyOnlyStyleCalls = 0;
    let polyOnlyFillCalls = 0;
    const mockPolyOnlyGfx = {
      fillStyle() { polyOnlyStyleCalls += 1; return this; },
      lineStyle() { return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      closePath() { return this; },
      fillPath() { polyOnlyFillCalls += 1; return this; },
      strokePath() { throw new Error('strokePath must never be called'); },
    };
    expect(
      drawOffspringCritPrimeCue(
        mockPolyOnlyGfx as unknown as GraphicsLike,
        TURRET_X,
        TURRET_Y,
        true,
        12,
        12,
        0.15,
        250,
        false,
        WORLD_CLIP_BOUNDS,
        1,
      ),
    ).toBe(0);
    expect(polyOnlyStyleCalls).toBe(0);
    expect(polyOnlyFillCalls).toBe(0);
  });

  it('5. enforces 0Hz steady Flash-OFF / reducedMotion / hostile flashIntensity (>1e6, NaN, ±Inf, <=0) and monotonic >= Flash-OFF across all phases', () => {
    expect(OFFSPRING_CRIT_PRIME_PULSE_HZ).toBeCloseTo(1.5, 6);
    const periodMs = 1000 / OFFSPRING_CRIT_PRIME_PULSE_HZ;
    const peakTimeMs = periodMs * 0.25;
    const midTimeMs = 0;
    const troughTimeMs = periodMs * 0.75;

    const gReduced = createDirectSpyGfx();
    expect(
      drawOffspringCritPrimeCue(gReduced, TURRET_X, TURRET_Y, true, 12, 12, 0.15, peakTimeMs, true, WORLD_CLIP_BOUNDS, 1),
    ).toBe(2);
    const baseRimAlpha = gReduced.draws.find((d) => d.color === OFFSPRING_CRIT_PRIME_RIM_HEX)!.alpha;
    const baseCoreAlpha = gReduced.draws.find((d) => d.color === OFFSPRING_CRIT_PRIME_CORE_HEX)!.alpha;
    expect(baseRimAlpha).toBeCloseTo(0.88, 6);
    expect(baseCoreAlpha).toBeCloseTo(0.9, 6);

    // reducedMotion === true stays bit-exact 0Hz across peak, mid, trough
    for (const tMs of [midTimeMs, peakTimeMs, troughTimeMs, 12345] as const) {
      const gRm = createDirectSpyGfx();
      expect(
        drawOffspringCritPrimeCue(gRm, TURRET_X, TURRET_Y, true, 12, 12, 0.15, tMs, true, WORLD_CLIP_BOUNDS, 1),
      ).toBe(2);
      expect(gRm.draws).toEqual(gReduced.draws);
    }

    // Flash-OFF (0) and hostile flashIntensity (NaN, ±Inf, -0.5, -0, 1e6+1, 1e308) collapse to bit-exact 0Hz baseline
    const hostileFis = [
      0,
      -0,
      -0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e6 + 1,
      1e7,
      1e308,
    ] as const;
    for (const fi of hostileFis) {
      for (const tMs of [midTimeMs, peakTimeMs, troughTimeMs] as const) {
        const gBad = createDirectSpyGfx();
        expect(
          drawOffspringCritPrimeCue(gBad, TURRET_X, TURRET_Y, true, 12, 12, 0.15, tMs, false, WORLD_CLIP_BOUNDS, fi),
        ).toBe(2);
        expect(gBad.nanCount).toBe(0);
        expect(gBad.negZeroCount).toBe(0);
        expect(gBad.draws, `fi=${String(fi)} t=${tMs}`).toEqual(gReduced.draws);
      }
    }

    // Omitted flashIntensity, 2.5, and 1e6 match flashIntensity = 1.0 bit-identically
    const gOnePeak = createDirectSpyGfx();
    drawOffspringCritPrimeCue(gOnePeak, TURRET_X, TURRET_Y, true, 12, 12, 0.15, peakTimeMs, false, WORLD_CLIP_BOUNDS, 1);
    for (const validFi of [undefined, 2.5, 1e6] as const) {
      const gValid = createDirectSpyGfx();
      drawOffspringCritPrimeCue(gValid, TURRET_X, TURRET_Y, true, 12, 12, 0.15, peakTimeMs, false, WORLD_CLIP_BOUNDS, validFi);
      expect(gValid.draws).toEqual(gOnePeak.draws);
    }

    // Monotonicity across [0, 0.25, 0.5, 0.75, 1.0] and NEVER dipping below Flash-OFF baseline at ANY phase!
    const intensities = [0, 0.25, 0.5, 0.75, 1.0] as const;
    const phaseFracs = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875] as const;
    for (const frac of phaseFracs) {
      const tMs = periodMs * frac;
      let prevRim = -1;
      let prevCore = -1;
      for (const fi of intensities) {
        const gSample = createDirectSpyGfx();
        drawOffspringCritPrimeCue(gSample, TURRET_X, TURRET_Y, true, 12, 12, 0.15, tMs, false, WORLD_CLIP_BOUNDS, fi);
        const rimAlpha = gSample.draws.find((d) => d.color === OFFSPRING_CRIT_PRIME_RIM_HEX)!.alpha;
        const coreAlpha = gSample.draws.find((d) => d.color === OFFSPRING_CRIT_PRIME_CORE_HEX)!.alpha;
        expect(rimAlpha, `phase=${frac} fi=${fi} never below Flash-OFF`).toBeGreaterThanOrEqual(baseRimAlpha - 1e-9);
        expect(coreAlpha, `phase=${frac} fi=${fi} never below Flash-OFF`).toBeGreaterThanOrEqual(baseCoreAlpha - 1e-9);
        expect(rimAlpha).toBeGreaterThanOrEqual(prevRim - 1e-9);
        expect(coreAlpha).toBeGreaterThanOrEqual(prevCore - 1e-9);
        if (frac === 0.25 && prevRim >= 0) {
          expect(rimAlpha).toBeGreaterThan(prevRim);
          expect(coreAlpha).toBeGreaterThan(prevCore);
        }
        prevRim = rimAlpha;
        prevCore = coreAlpha;
      }
    }

    // Corrupted timeMs (NaN, ±Inf, 1e15) never emit NaN
    for (const badTime of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e15] as const) {
      const gBadT = createDirectSpyGfx();
      expect(
        drawOffspringCritPrimeCue(gBadT, TURRET_X, TURRET_Y, true, 12, 12, 0.15, badTime, false, WORLD_CLIP_BOUNDS, 1),
      ).toBe(2);
      expect(gBadT.nanCount).toBe(0);
      expect(gBadT.negZeroCount).toBe(0);
    }
  });
});

describe('#19 Offspring Crit Prime Cue — AshtideScene.drawTurret Integration', () => {
  it('6. renders #19 in combat, obeys Flash/reducedMotion, hides on overheat/armory/non-combat, and coexists with #14 cleanly', () => {
    const scene = createTestScene(19006);
    const periodMs = 1000 / OFFSPRING_CRIT_PRIME_PULSE_HZ;
    const peakTimeMs = periodMs * 0.25;
    const troughTimeMs = periodMs * 0.75;

    const leftShoulderDraws = () =>
      scene.worldGfx.draws.filter((d) => {
        const b = drawBounds(d);
        return b.maxX <= TURRET_X - 47 && b.minY >= TURRET_Y + 25.5;
      });

    // Baseline (unset): 0 draws on left lower shoulder
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(leftShoulderDraws()).toHaveLength(0);

    // Live #841 Commit 7M integration: apply real SPLIT_HARVEST ('tide-split-harvest') at tide 3
    scene.sim.tide = 3;
    expect(applyUpgradeCard(scene.sim, 'tide-split-harvest')).toBe(true);
    expect(scene.sim.cardMods.offspringCritChancePerKill).toBe(0.02);
    expect(scene.sim.cardMods.offspringCritMultPerKill).toBe(0.04);
    expect(scene.sim.cardMods.offspringMaxStacksPerTide).toBe(12);
    expect(scene.sim.cardMods.offspringKillCritPrimed).toBeUndefined();
    expect(scene.sim.cardMods.offspringMaxStacksCritArmorShredBonus).toBeUndefined();

    // Below max stacks (11/12): 0 draws
    scene.sim.cardMods.offspringHarvestStacks = 11;
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(leftShoulderDraws()).toHaveLength(0);

    // Live #841 12/12 max stacks (no Slice BJ fields): emits State 1 violet rim + amber diamond on left lower shoulder!
    scene.sim.cardMods.offspringHarvestStacks = 12;
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(scene.worldGfx.nanCount).toBe(0);
    expect(scene.worldGfx.strokePathCalls).toBe(0);
    const liveS1Left = leftShoulderDraws();
    expect(liveS1Left.some((d) => d.color === OFFSPRING_CRIT_SHRED_RIM_HEX)).toBe(true);
    expect(liveS1Left.some((d) => d.kind === 'tri' && d.color === OFFSPRING_CRIT_SHRED_HEX)).toBe(true);

    // Real sim.expansionMods zero-crit gating (#44 Capacitor Strike & #59 zero-crit Weld Drone Bay)
    scene.sim.expansionMods = {
      hasCapacitorStrike: true,
    } as unknown as SimState['expansionMods'];
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(leftShoulderDraws()).toHaveLength(0);

    scene.sim.expansionMods = {
      hasCapacitorStrike: false,
      hasWeldDroneBay: true,
      weldCritChanceOverride: 0,
    } as unknown as SimState['expansionMods'];
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(leftShoulderDraws()).toHaveLength(0);

    // #59 with positive finite weldCritChanceOverride (0.25) still renders #19 cleanly
    scene.sim.expansionMods = {
      hasCapacitorStrike: false,
      hasWeldDroneBay: true,
      weldCritChanceOverride: 0.25,
    } as unknown as SimState['expansionMods'];
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(leftShoulderDraws().length).toBeGreaterThan(0);
    scene.sim.expansionMods = undefined;

    // Slice BJ State 1 (max-stack shred): emits violet rim + amber diamond on left lower shoulder
    scene.sim.cardMods.offspringKillCritPrimed = undefined;
    scene.sim.cardMods.offspringMaxStacksPerTide = 12;
    scene.sim.cardMods.offspringHarvestStacks = 12;
    scene.sim.cardMods.offspringMaxStacksCritArmorShredBonus = 0.15;
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(scene.worldGfx.nanCount).toBe(0);
    expect(scene.worldGfx.strokePathCalls).toBe(0);
    const s1Left = leftShoulderDraws();
    expect(s1Left.some((d) => d.color === OFFSPRING_CRIT_SHRED_RIM_HEX)).toBe(true);
    expect(s1Left.some((d) => d.kind === 'tri' && d.color === OFFSPRING_CRIT_SHRED_HEX)).toBe(true);

    // State 2 (guaranteed crit primed + max-stack shred): emits gold rim + magenta prism + gold core + flank wings
    scene.sim.cardMods.offspringKillCritPrimed = true;
    scene.visualTimeMs = peakTimeMs;
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    const s2PeakLeft = leftShoulderDraws();
    const peakRim = s2PeakLeft.find((d) => d.color === OFFSPRING_CRIT_PRIME_RIM_HEX);
    const peakMagenta = s2PeakLeft.find((d) => d.kind === 'tri' && d.color === OFFSPRING_CRIT_PRIME_MAGENTA_HEX);
    const peakWings = s2PeakLeft.filter((d) => d.kind === 'tri' && d.color === OFFSPRING_CRIT_SHRED_HEX);
    expect(peakRim?.alpha).toBeCloseTo(1.0, 6);
    expect(peakMagenta).toBeDefined();
    expect(peakWings).toHaveLength(2);

    // Flash-OFF via scene accessibility locks State 2 at exact 0Hz baseline (0.88) across peak & trough
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 1, reducedMotion: false };
    scene.visualTimeMs = peakTimeMs;
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    const offPeakRim = leftShoulderDraws().find((d) => d.color === OFFSPRING_CRIT_PRIME_RIM_HEX);
    scene.visualTimeMs = troughTimeMs;
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    const offTroughRim = leftShoulderDraws().find((d) => d.color === OFFSPRING_CRIT_PRIME_RIM_HEX);
    expect(offPeakRim?.alpha).toBeCloseTo(0.88, 6);
    expect(offTroughRim?.alpha).toBeCloseTo(0.88, 6);

    // Hides when overheated
    scene.sim.turret.overheated = true;
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(leftShoulderDraws()).toHaveLength(0);
    scene.sim.turret.overheated = false;

    // Hides when armoryOpen
    scene.armoryOpen = true;
    scene.worldGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(leftShoulderDraws()).toHaveLength(0);
    scene.armoryOpen = false;

    // Hides when non-combat (upgrade / intermission / boss_intro / victory / defeat)
    for (const phase of ['upgrade', 'intermission', 'boss_intro', 'victory', 'defeat'] as const) {
      scene.sim.phase = phase;
      scene.worldGfx.clear();
      scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
      expect(leftShoulderDraws(), `phase=${phase} must hide #19 cue`).toHaveLength(0);
    }
    scene.sim.phase = 'combat';

    // Coexistence with #14 simultaneously active on the same frame: zero overlap!
    scene.sim.cardMods.fieldRepairPostHoldEmpowerSec = 2.0;
    scene.sim.cardMods.fieldRepairRepairedDuringCurrentHold = true;
    scene.sim.cardMods.fieldRepairPostHoldMaxVolleys = 4;
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
    scene.visualTimeMs = peakTimeMs;
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(scene.worldGfx.nanCount).toBe(0);
    expect(scene.worldGfx.strokePathCalls).toBe(0);

    const cue19Draws = leftShoulderDraws();
    const cue14Draws = scene.worldGfx.draws.filter((d) => {
      const b = drawBounds(d);
      return (
        b.minX >= TURRET_X + 47 &&
        b.minY >= TURRET_Y + 15.5 &&
        (d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX ||
          d.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX ||
          d.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX)
      );
    });
    expect(cue19Draws.length).toBeGreaterThan(0);
    expect(cue14Draws.length).toBeGreaterThan(0);
    for (const d19 of cue19Draws) {
      const b19 = drawBounds(d19);
      for (const d14 of cue14Draws) {
        expect(rectsOverlap(b19, drawBounds(d14))).toBe(false);
      }
    }
  });
});
