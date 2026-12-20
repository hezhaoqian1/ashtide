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
  FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX,
  FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX,
  FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX,
  FIELD_REPAIR_EMPOWER_CHARGE_HEX,
  FIELD_REPAIR_EMPOWER_DARK_BACK_HEX,
  FIELD_REPAIR_EMPOWER_PULSE_HZ,
  FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX,
  drawFieldRepairEmpowerCue,
  drawTurretFieldRepairEmpowerCue,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import {
  DEFENSE_LINE_Y,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  createSimState,
  stepSim,
  type Asher,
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
    public clearCalls = 0;
    public nanCount = 0;
    public strokePathCalls = 0;
    public fillStyleCalls = 0;
    public draws: RecordedDraw[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCalls += 1;
      this.draws.length = 0;
      this.nanCount = 0;
      this.strokePathCalls = 0;
      this.fillStyleCalls = 0;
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
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r, this.alpha);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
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
    public strokeTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2);
      return this;
    }
    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkNums(x0, y0, x1, y1);
      return this;
    }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public lineTo(x: number, y: number): this { this.checkNums(x, y); return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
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

interface SpyGfxInst extends GraphicsLike {
  clearCalls: number;
  nanCount: number;
  strokePathCalls: number;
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
  spaceKey: { isDown: boolean };
  worldGfx: SpyGfxInst;
  fxGfx: SpyGfxInst;
  soundEngine: {
    playHeatVent(isKillVent?: boolean): boolean;
  };
  recordSimHeatStep(
    heatBefore: number,
    wasOverheated: boolean,
    phaseBefore: SimState['phase'],
    hadKillEvent: boolean,
    isHoldingFire: boolean,
    killVentRefunded?: boolean,
  ): void;
  create(): void;
  update(time: number, delta: number): void;
  drawTurret(
    g: SpyGfxInst,
    fx: SpyGfxInst,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
    deferOverheatRecoveryFx?: boolean,
  ): boolean;
}

const WORLD_CLIP_BOUNDS: TurretClipBounds = Object.freeze({
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: 66,
  maxY: 906,
});

function createDirectSpyGfx(): SpyGfxInst {
  const draws: RecordedDraw[] = [];
  let color = 0;
  let alpha = 1;
  const gfx: SpyGfxInst = {
    clearCalls: 0,
    nanCount: 0,
    strokePathCalls: 0,
    fillStyleCalls: 0,
    draws,
    clear() {
      gfx.clearCalls += 1;
      draws.length = 0;
      gfx.nanCount = 0;
      gfx.strokePathCalls = 0;
      gfx.fillStyleCalls = 0;
      return gfx;
    },
    fillStyle(c: number, a = 1) {
      if (!Number.isFinite(c) || !Number.isFinite(a)) gfx.nanCount += 1;
      color = c;
      alpha = a;
      gfx.fillStyleCalls += 1;
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      if (!Number.isFinite(w) || !Number.isFinite(c) || !Number.isFinite(a)) gfx.nanCount += 1;
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || !Number.isFinite(alpha)) {
        gfx.nanCount += 1;
      }
      draws.push({ kind: 'rect', color, alpha, x, y, w, h });
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      if (
        !Number.isFinite(x0) || !Number.isFinite(y0) ||
        !Number.isFinite(x1) || !Number.isFinite(y1) ||
        !Number.isFinite(x2) || !Number.isFinite(y2) ||
        !Number.isFinite(alpha)
      ) {
        gfx.nanCount += 1;
      }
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
    if (d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX) {
      if (seenBright) {
        violations += 1;
      }
    } else {
      seenBright = true;
    }
  }
  return violations;
}

function makeTestAsher(id: number, x: number, y: number, hp: number): Asher {
  return {
    id,
    kind: 'grunt',
    name: '残骸灰者',
    archetype: 'grunt',
    isBoss: false,
    x,
    y,
    vx: 0,
    vy: 20,
    radius: 14,
    hp,
    maxHp: hp,
    armor: 0,
    shield: 0,
    maxShield: 0,
    speed: 20,
    breachDamage: 5,
    scoreValue: 10,
    hitFlashMs: 0,
    slowTicksLeft: 0,
    slowMult: 1,
    stunTicksLeft: 0,
    lastHitTick: -1,
  } as unknown as Asher;
}

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 12401): SceneProbe {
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

describe('Feature #124 — #14 Field Repair Post-Hold Empower Cue (turretVisuals)', () => {
  it('early-exits with 0 draw calls when disabled (unset/<=0/NaN/Infinity) or when none of the 3 states are active', () => {
    const g = createDirectSpyGfx();
    const disabledSecs: ReadonlyArray<number | undefined> = [
      undefined,
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];
    for (const sec of disabledSecs) {
      g.clear();
      const code = drawFieldRepairEmpowerCue(
        g, TURRET_X, TURRET_Y, sec, 1.0, true, 60, 4, 6, 500, false, WORLD_CLIP_BOUNDS,
      );
      expect(code).toBe(0);
      expect(g.draws).toHaveLength(0);
      expect(g.fillStyleCalls).toBe(0);
      expect(g.strokePathCalls).toBe(0);
    }

    // Enabled empowerSec, but all 3 states inactive / sanitized to 0
    g.clear();
    expect(
      drawFieldRepairEmpowerCue(
        g, TURRET_X, TURRET_Y, 1.5, 0, false, 0, 0, 6, 500, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(0);
    expect(g.draws).toHaveLength(0);

    // Negative / NaN / Infinity transient values must fail closed to 0 draws
    g.clear();
    expect(
      drawFieldRepairEmpowerCue(
        g,
        TURRET_X,
        TURRET_Y,
        1.5,
        Number.NaN,
        false,
        Number.POSITIVE_INFINITY,
        Number.NaN,
        6,
        500,
        false,
        WORLD_CLIP_BOUNDS,
      ),
    ).toBe(0);
    expect(g.draws).toHaveLength(0);

    // Incomplete State 3 (ticksLeft > 0 but volleysLeft <= 0 or undefined) must NOT draw State 3
    g.clear();
    expect(
      drawFieldRepairEmpowerCue(
        g, TURRET_X, TURRET_Y, 1.5, 0, false, 40, 0, 6, 500, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(0);
    expect(g.draws).toHaveLength(0);

    // Scene adapter null/undefined/disabled cardMods -> 0 draw calls
    expect(drawTurretFieldRepairEmpowerCue(g, TURRET_X, TURRET_Y, null, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawTurretFieldRepairEmpowerCue(g, TURRET_X, TURRET_Y, undefined, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(drawTurretFieldRepairEmpowerCue(g, TURRET_X, TURRET_Y, {}, 500, false, WORLD_CLIP_BOUNDS)).toBe(0);
    expect(g.draws).toHaveLength(0);
    expect(g.fillStyleCalls).toBe(0);
  });

  it('State 1 (Charging): draws emerald-cyan lower-shoulder charging bar over 0x0b0e14 dark backing scaling with clamp(repairedHp / 1.5, 0, 1) and WCAG >= 3.0:1 at rendered alpha', () => {
    const gLow = createDirectSpyGfx();
    const gMid = createDirectSpyGfx();
    const gFull = createDirectSpyGfx();
    const gOver = createDirectSpyGfx();

    expect(drawFieldRepairEmpowerCue(gLow, TURRET_X, TURRET_Y, 1.5, 0.3, false, undefined, undefined, 6, 200, false, WORLD_CLIP_BOUNDS)).toBe(1);
    expect(drawFieldRepairEmpowerCue(gMid, TURRET_X, TURRET_Y, 1.5, 0.75, false, undefined, undefined, 6, 200, false, WORLD_CLIP_BOUNDS)).toBe(1);
    expect(drawFieldRepairEmpowerCue(gFull, TURRET_X, TURRET_Y, 1.5, 1.5, false, undefined, undefined, 6, 200, false, WORLD_CLIP_BOUNDS)).toBe(1);
    expect(drawFieldRepairEmpowerCue(gOver, TURRET_X, TURRET_Y, 1.5, 9.9, false, undefined, undefined, 6, 200, false, WORLD_CLIP_BOUNDS)).toBe(1);

    for (const g of [gLow, gMid, gFull, gOver]) {
      expect(g.nanCount).toBe(0);
      expect(g.strokePathCalls).toBe(0);
      expect(countDarkAfterBright(g.draws)).toBe(0);
      const darks = g.draws.filter((d) => d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
      const fills = g.draws.filter((d) => d.color === FIELD_REPAIR_EMPOWER_CHARGE_HEX);
      expect(darks).toHaveLength(1);
      expect(fills).toHaveLength(1);
    }

    const barW = (g: SpyGfxInst) => {
      const f = g.draws.find((d) => d.kind === 'rect' && d.color === FIELD_REPAIR_EMPOWER_CHARGE_HEX);
      return f && f.kind === 'rect' ? f.w : 0;
    };
    expect(barW(gLow)).toBeGreaterThan(0);
    expect(barW(gMid)).toBeGreaterThan(barW(gLow));
    expect(barW(gFull)).toBeGreaterThan(barW(gMid));
    expect(barW(gOver)).toBeCloseTo(barW(gFull), 6);

    // WCAG 1.4.11 >= 3.0:1 using ACTUAL rendered (color, alpha) composited over 0x0b0e14@0.94 over real road/bunker surfaces
    const backDraw = gMid.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX)!;
    const chargeDraw = gMid.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_CHARGE_HEX)!;
    const rimDraw = gMid.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX)!;
    for (const bgHex of [0x2f343e, 0x25282f, 0x1d2026, 0x475569]) {
      const compositedBack = blendOver(hexToRgb(backDraw.color), backDraw.alpha, hexToRgb(bgHex));
      const chargeEff = blendOver(hexToRgb(chargeDraw.color), chargeDraw.alpha, compositedBack);
      const rimEff = blendOver(hexToRgb(rimDraw.color), rimDraw.alpha, compositedBack);
      expect(contrastRatio(chargeEff, compositedBack)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(rimEff, compositedBack)).toBeGreaterThanOrEqual(3.5);
    }
  });

  it('State 2 (Armed): draws cyan/gold twin lock brackets + full-lit ready pips (1..6) with <=2.0Hz breathing and 0Hz reducedMotion static freeze', () => {
    expect(FIELD_REPAIR_EMPOWER_PULSE_HZ).toBeGreaterThan(0);
    expect(FIELD_REPAIR_EMPOWER_PULSE_HZ).toBeLessThanOrEqual(2.0);

    // Check breathing at peak vs trough when reducedMotion = false
    const periodMs = 1000 / FIELD_REPAIR_EMPOWER_PULSE_HZ;
    const gPeak = createDirectSpyGfx();
    const gTrough = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gPeak, TURRET_X, TURRET_Y, 1.5, 1.5, true, undefined, undefined, 4, periodMs * 0.25, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(2);
    expect(
      drawFieldRepairEmpowerCue(
        gTrough, TURRET_X, TURRET_Y, 1.5, 1.5, true, undefined, undefined, 4, periodMs * 0.75, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(2);

    expect(gPeak.strokePathCalls).toBe(0);
    expect(gPeak.nanCount).toBe(0);
    expect(countDarkAfterBright(gPeak.draws)).toBe(0);

    const peakCyan = gPeak.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX)!;
    const troughCyan = gTrough.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX)!;
    expect(peakCyan).toBeDefined();
    expect(troughCyan).toBeDefined();
    expect(peakCyan.alpha).toBeGreaterThan(troughCyan.alpha);

    // Even at trough, WCAG 1.4.11 contrast over 0x0b0e14 stays >= 3.0:1
    const darkRgb = hexToRgb(FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
    expect(
      contrastRatio(blendOver(hexToRgb(troughCyan.color), troughCyan.alpha, darkRgb), darkRgb),
    ).toBeGreaterThanOrEqual(3.0);

    // Gold ready pips: 4 corner tips + maxVolleys pips (4) = 8 gold rects
    const goldCount4 = gPeak.draws.filter((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX).length;
    const gSix = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gSix, TURRET_X, TURRET_Y, 1.5, 1.5, true, undefined, undefined, 6, 0, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(2);
    const goldCount6 = gSix.draws.filter((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX).length;
    expect(goldCount6 - goldCount4).toBe(2);

    // reducedMotion === true must be strictly 0 Hz static across all timestamps
    const gRmA = createDirectSpyGfx();
    const gRmB = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gRmA, TURRET_X, TURRET_Y, 1.5, 1.5, true, undefined, undefined, 5, periodMs * 0.25, true, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(2);
    expect(
      drawFieldRepairEmpowerCue(
        gRmB, TURRET_X, TURRET_Y, 1.5, 1.5, true, undefined, undefined, 5, periodMs * 0.75, true, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(2);
    expect(gRmA.draws).toEqual(gRmB.draws);
  });

  it('State 3 (Active): draws amber-gold volley pips (volleysLeft/maxVolleys in 1..6) + remaining-duration progress bar, prioritizing Active > Armed > Charging', () => {
    const gFull = createDirectSpyGfx();
    const gMid = createDirectSpyGfx();
    const gLow = createDirectSpyGfx();

    // Active overrides armed=true and repairedHp=1.5
    expect(
      drawFieldRepairEmpowerCue(
        gFull, TURRET_X, TURRET_Y, 1.5, 1.5, true, 90, 6, 6, 100, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(3);
    expect(
      drawFieldRepairEmpowerCue(
        gMid, TURRET_X, TURRET_Y, 1.5, 0, false, 45, 3, 6, 100, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(3);
    expect(
      drawFieldRepairEmpowerCue(
        gLow, TURRET_X, TURRET_Y, 1.5, 0, false, 15, 1, 6, 100, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(3);

    for (const g of [gFull, gMid, gLow]) {
      expect(g.nanCount).toBe(0);
      expect(g.strokePathCalls).toBe(0);
      expect(countDarkAfterBright(g.draws)).toBe(0);
    }

    // Lit amber pips + 1 pod duration bar => 1 + volleysLeft amber rects
    const amberCount = (g: SpyGfxInst) =>
      g.draws.filter((d) => d.color === FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX).length;
    expect(amberCount(gFull)).toBe(1 + 6);
    expect(amberCount(gMid)).toBe(1 + 3);
    expect(amberCount(gLow)).toBe(1 + 1);

    // Spent slots emit 4 slate border rects per empty slot (hollow 0x0b0e14 well)
    const rimCount = (g: SpyGfxInst) =>
      g.draws.filter((d) => d.color === FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX).length;
    expect(rimCount(gFull)).toBe(0);
    expect(rimCount(gMid)).toBe(3 * 4);
    expect(rimCount(gLow)).toBe(5 * 4);

    // Pod duration bar width shrinks proportionally with ticksLeft / (empowerSec * 60)
    const podBarW = (g: SpyGfxInst) => {
      const bars = g.draws.filter(
        (d): d is Extract<RecordedDraw, { kind: 'rect' }> =>
          d.kind === 'rect' &&
          d.color === FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX &&
          d.x > TURRET_X + 47 &&
          d.y > TURRET_Y + 24,
      );
      expect(bars).toHaveLength(1);
      return bars[0]!.w;
    };
    expect(podBarW(gFull)).toBeGreaterThan(podBarW(gMid));
    expect(podBarW(gMid)).toBeGreaterThan(podBarW(gLow));
    expect(podBarW(gMid) / podBarW(gFull)).toBeCloseTo(0.5, 2);

    // WCAG 1.4.11 >= 3.0:1 using ACTUAL rendered (color, alpha) composited over 0x0b0e14@0.94 over real surfaces
    const s3Back = gMid.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX)!;
    const s3Amber = gMid.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX)!;
    const s3Gold = gMid.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX)!;
    const s3Rim = gMid.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX)!;
    for (const bgHex of [0x2f343e, 0x25282f, 0x1d2026, 0x475569]) {
      const compositedBack = blendOver(hexToRgb(s3Back.color), s3Back.alpha, hexToRgb(bgHex));
      for (const draw of [s3Amber, s3Gold, s3Rim]) {
        const eff = blendOver(hexToRgb(draw.color), draw.alpha, compositedBack);
        expect(contrastRatio(eff, compositedBack)).toBeGreaterThanOrEqual(3.0);
      }
    }

    // Clamp volleysLeft > maxVolleys and out-of-range maxVolleys cleanly
    const gClamp = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gClamp, TURRET_X, TURRET_Y, 2.0, 0, false, 999, 99, 3.9, 100, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(3);
    expect(amberCount(gClamp)).toBe(1 + 3);
    expect(rimCount(gClamp)).toBe(0);
    expect(gClamp.nanCount).toBe(0);
  });

  it('maintains zero geometry overlap with #51 cooling vents, r<=44.5 turret rings, -0.16rad low-elevation barrels, tagBox, #24/#44 strips, real touch cool pad, defense line, and bottom HUD bar across all 3 states + auto-flips near right clip edge & lazy fillStyle when fully clipped', () => {
    const forbiddenBoxes = [
      { label: '#51 slag-plate cooling vents (r<=44.55, y±7.65)', minX: TURRET_X - 44.55, maxX: TURRET_X + 44.55, minY: TURRET_Y - 7.65, maxY: TURRET_Y + 7.65 },
      { label: 'low-elevation -0.16 rad barrels (escalating_lance r=49, pierce_slug r=45, rapid_stream r=38.8)', minX: TURRET_X - 50, maxX: TURRET_X + 50, minY: TURRET_Y - 20, maxY: TURRET_Y + 12 },
      { label: 'tagBox', minX: TURRET_X + 48, maxX: TURRET_X + 48 + 64, minY: TURRET_Y - 8, maxY: TURRET_Y + 12 },
      { label: '#24 furnace strip', minX: 136, maxX: 210, minY: 846, maxY: 862 },
      { label: '#44 capacitor strip', minX: 136, maxX: 210, minY: 868, maxY: 884 },
      { label: 'armory pill', minX: 0, maxX: 112, minY: 830, maxY: 906 },
      { label: 'real TOUCH_COOL_PAD_HIT_RECT', minX: 414, maxX: 528, minY: 851, maxY: 905 },
      { label: 'defense line stripe', minX: 0, maxX: 540, minY: 0, maxY: DEFENSE_LINE_Y + 6 },
      { label: 'bottom HUD bar', minX: 0, maxX: 540, minY: 906, maxY: 960 },
      { label: 'throttle 4-pip arc', minX: TURRET_X - 24, maxX: TURRET_X + 24, minY: TURRET_Y + 31, maxY: TURRET_Y + 37 },
    ];

    const stateSetups: ReadonlyArray<{
      label: string;
      repairedHp: number | undefined;
      armed: boolean | undefined;
      ticksLeft: number | undefined;
      volleysLeft: number | undefined;
    }> = [
      { label: 'State 1 Charging', repairedHp: 1.0, armed: false, ticksLeft: undefined, volleysLeft: undefined },
      { label: 'State 2 Armed', repairedHp: 1.5, armed: true, ticksLeft: undefined, volleysLeft: undefined },
      { label: 'State 3 Active', repairedHp: 0, armed: false, ticksLeft: 60, volleysLeft: 4 },
    ];

    for (const s of stateSetups) {
      const g = createDirectSpyGfx();
      drawFieldRepairEmpowerCue(
        g, TURRET_X, TURRET_Y, 1.5, s.repairedHp, s.armed, s.ticksLeft, s.volleysLeft, 6, 250, false, WORLD_CLIP_BOUNDS,
      );
      expect(g.draws.length).toBeGreaterThan(0);
      for (const d of g.draws) {
        const b = drawBounds(d);
        expect(b.minX).toBeGreaterThanOrEqual(WORLD_CLIP_BOUNDS.minX);
        expect(b.maxX).toBeLessThanOrEqual(WORLD_CLIP_BOUNDS.maxX);
        expect(b.minY).toBeGreaterThanOrEqual(WORLD_CLIP_BOUNDS.minY);
        expect(b.maxY).toBeLessThanOrEqual(WORLD_CLIP_BOUNDS.maxY);
        // Closest point to (TURRET_X, TURRET_Y) strictly outside r <= 44.5 turret status/danger/#49/#51 rings
        const nearestDx = Math.max(b.minX - TURRET_X, 0, TURRET_X - b.maxX);
        const nearestDy = Math.max(b.minY - TURRET_Y, 0, TURRET_Y - b.maxY);
        expect(
          Math.hypot(nearestDx, nearestDy),
          `${s.label} rect (${b.minX},${b.minY})..(${b.maxX},${b.maxY}) breached r=44.5 turret ring envelope`,
        ).toBeGreaterThan(44.5);
        for (const box of forbiddenBoxes) {
          expect(
            rectsOverlap(b, box),
            `${s.label} rect (${b.minX},${b.minY})..(${b.maxX},${b.maxY}) overlapped ${box.label}`,
          ).toBe(false);
        }
      }
    }

    // Right-edge turret (cx=430 inside clipBounds maxX=490): pod auto-flips to left shoulder so all 6 pips survive unclipped
    const gRight = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gRight, 430, TURRET_Y, 1.5, 0, false, 60, 4, 6, 500, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(3);
    const rightAmberPips = gRight.draws.filter(
      (d): d is Extract<RecordedDraw, { kind: 'rect' }> =>
        d.kind === 'rect' && d.color === FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX && d.h === 5,
    );
    expect(rightAmberPips).toHaveLength(4);
    for (const d of gRight.draws) {
      const b = drawBounds(d);
      expect(b.minX).toBeGreaterThanOrEqual(WORLD_CLIP_BOUNDS.minX + 2);
      expect(b.maxX).toBeLessThanOrEqual(WORLD_CLIP_BOUNDS.maxX - 2);
      expect(b.maxX).toBeLessThan(430); // flipped cleanly onto left shoulder
    }

    // Completely outside clipBounds -> returns 0 with 0 draws AND 0 fillStyle calls (lazy fillStyle)
    for (const s of stateSetups) {
      const gOff = createDirectSpyGfx();
      expect(
        drawFieldRepairEmpowerCue(
          gOff, 900, TURRET_Y, 1.5, s.repairedHp, s.armed, s.ticksLeft, s.volleysLeft, 6, 250, false, WORLD_CLIP_BOUNDS,
        ),
      ).toBe(0);
      expect(gOff.draws).toHaveLength(0);
      expect(gOff.fillStyleCalls).toBe(0);
    }
  });

  it('routes through FastGraphicsBatch zero-strokePath fast path on WebGL Graphics and handles corrupted inputs safely', () => {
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
    const installed = installFastWebGLGraphicsBatch(mockWebGLGfx);
    expect(installed).toBe(true);
    mockWebGLGfx.clear();

    const code = drawFieldRepairEmpowerCue(
      mockWebGLGfx as unknown as GraphicsLike,
      TURRET_X,
      TURRET_Y,
      1.5,
      0,
      false,
      60,
      4,
      6,
      500,
      false,
      WORLD_CLIP_BOUNDS,
    );
    expect(code).toBe(3);
    const stats = getFastWebGLGraphicsBatchStats(mockWebGLGfx);
    expect(stats).not.toBeNull();
    expect(stats!.triCount).toBeGreaterThan(0);

    // Corrupted coords/time/clipBounds must never throw or emit NaN
    const gBad = createDirectSpyGfx();
    expect(
      drawFieldRepairEmpowerCue(
        gBad, Number.NaN, TURRET_Y, 1.5, 1.0, true, 60, 4, 6, Number.NaN, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(0);
    expect(gBad.draws).toHaveLength(0);
    expect(
      drawFieldRepairEmpowerCue(
        gBad, TURRET_X, TURRET_Y, 1.5, 1.5, true, undefined, undefined, 6, Number.NaN, false, WORLD_CLIP_BOUNDS,
      ),
    ).toBe(2);
    expect(gBad.nanCount).toBe(0);
  });
});

describe('Feature #124 — #14 AshtideScene.drawTurret Integration', () => {
  it('preserves 100% baseline zero-draw parity when fieldRepairPostHoldEmpowerSec is unset, and renders live State 1 -> 2 -> 3 transitions via real stepSim', () => {
    const scene = createTestScene(12402);

    // Baseline (unset): 0 #14 draws
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX),
    ).toBe(false);

    // Enable #14 with post-hold empower on real sim
    scene.sim.hp = 60;
    scene.sim.maxHp = 100;
    scene.sim.tideState.hasFiredInTide = true;
    scene.sim.ashers = [makeTestAsher(1, TURRET_X, 340, 200)];
    scene.sim.turret.fireCooldown = 0;
    scene.sim.cardMods.fieldRepairHoldDelaySec = 0.5;
    scene.sim.cardMods.fieldRepairPerSec = 6.8;
    scene.sim.cardMods.fieldRepairMaxPerTide = 18;
    scene.sim.cardMods.fieldRepairUsedInTide = 0;
    scene.sim.cardMods.fieldRepairPostHoldEmpowerSec = 1.5;
    scene.sim.cardMods.fieldRepairPostHoldDamageMult = 1.25;
    scene.sim.cardMods.fieldRepairPostHoldArmorShredBonus = 0.1;
    scene.sim.cardMods.fieldRepairPostHoldMaxVolleys = 4;

    // Step voluntary hold past 0.50s (30 ticks) to heal ~0.5..1.0 HP (State 1 Charging)
    for (let t = 0; t < 36; t += 1) {
      stepSim(scene.sim, { aimX: TURRET_X, aimY: 340, holdFire: false });
    }
    expect(scene.sim.cardMods.fieldRepairCurrentHoldRepairedHp).toBeGreaterThan(0);
    expect(scene.sim.cardMods.fieldRepairRepairedDuringCurrentHold).toBeUndefined();

    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(scene.worldGfx.nanCount).toBe(0);
    expect(scene.worldGfx.strokePathCalls).toBe(0);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_CHARGE_HEX),
    ).toBe(true);

    // Continue holding until repaired >= 1.5 HP (State 2 Armed)
    for (let t = 0; t < 20; t += 1) {
      stepSim(scene.sim, { aimX: TURRET_X, aimY: 340, holdFire: false });
    }
    expect(scene.sim.cardMods.fieldRepairRepairedDuringCurrentHold).toBe(true);

    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(scene.worldGfx.nanCount).toBe(0);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX),
    ).toBe(true);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX),
    ).toBe(true);

    // Resume firing: activates empower burst & consumes volley 1 of 4 -> 3 volleys left (State 3 Active)
    stepSim(scene.sim, { aimX: TURRET_X, aimY: 340, holdFire: true });
    expect(scene.sim.cardMods.fieldRepairPostHoldEmpowerTicksLeft).toBeGreaterThan(0);
    expect(scene.sim.cardMods.fieldRepairPostHoldVolleysLeft).toBe(3);

    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(scene.worldGfx.nanCount).toBe(0);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX),
    ).toBe(true);

    // Hidden cleanly on overheat, non-combat phase, or armoryOpen
    scene.sim.turret.overheated = true;
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX),
    ).toBe(false);

    scene.sim.turret.overheated = false;
    scene.sim.phase = 'upgrade';
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX),
    ).toBe(false);

    scene.sim.phase = 'combat';
    scene.armoryOpen = true;
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    expect(
      scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX),
    ).toBe(false);
    scene.armoryOpen = false;

    // reducedMotion === true in scene freezes State 2 breathing at 0 Hz
    scene.sim.cardMods.fieldRepairPostHoldEmpowerTicksLeft = undefined;
    scene.sim.cardMods.fieldRepairPostHoldVolleysLeft = undefined;
    scene.sim.cardMods.fieldRepairRepairedDuringCurrentHold = true;
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: true };
    scene.visualTimeMs = 167;
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    const rmCyanA = scene.worldGfx.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX)!;
    scene.visualTimeMs = 500;
    scene.worldGfx.clear();
    scene.fxGfx.clear();
    scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
    const rmCyanB = scene.worldGfx.draws.find((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX)!;
    expect(rmCyanA.alpha).toBe(rmCyanB.alpha);
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY };

    // Corrupted visualTimeMs (NaN / Infinity / 1e15) sanitized via safeTurretTimeMs -> 0 NaN draws
    for (const badClock of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e15]) {
      scene.visualTimeMs = badClock;
      scene.worldGfx.clear();
      scene.fxGfx.clear();
      scene.drawTurret(scene.worldGfx, scene.fxGfx, -Math.PI * 0.5, 0);
      expect(scene.worldGfx.nanCount).toBe(0);
      expect(scene.fxGfx.nanCount).toBe(0);
      expect(
        scene.worldGfx.draws.some((d) => d.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX),
      ).toBe(true);
    }
  });
});

describe('Feature #124 — #20 Mutual Fragility Pact Kill-Heat-Vent Audio Sync', () => {
  function spawnLethalProjectileKill(scene: SceneProbe): void {
    // Keep 2 enemies alive so killing 1 stays in 'combat' (does not trigger tide-clear phase transition)
    const target = makeTestAsher(201, TURRET_X, 500, 1);
    const survivor = makeTestAsher(202, TURRET_X + 120, 220, 500);
    scene.sim.ashers = [target, survivor];
    scene.sim.projectiles = [
      {
        id: 901,
        weaponId: 'ashrain',
        x: TURRET_X,
        y: 505,
        prevX: TURRET_X,
        prevY: 515,
        vx: 0,
        vy: -600,
        radius: 6,
        damage: 25,
        baseDamage: 25,
        isCrit: false,
        pierceLeft: 1,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        knockback: 0,
        lifeTicks: 60,
        delivery: 'rapid_stream',
        hitIds: [],
      },
    ];
    // Hold space so turret doesn't auto-fire and alter heat unexpectedly during controlled tests
    scene.spaceKey.isDown = true;
  }

  function stepOneSceneTick(scene: SceneProbe, clockMs = 1020): void {
    scene.lastUpdateClockMs = clockMs - 17;
    scene.simAccumulatorMs = 0;
    scene.update(clockMs, 17);
  }

  it('triggers playHeatVent(true) when #20 mutualFragilityKillHeatRefund actually refunds heat on kill (including mid-decay small refund < 1/60)', () => {
    const scene = createTestScene(12410);
    scene.sim.cardMods.mutualFragilityKillHeatRefund = 0.5;
    scene.sim.turret.heat = 40;
    scene.sim.turret.overheated = false;
    spawnLethalProjectileKill(scene);

    const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
    stepOneSceneTick(scene, 1020);

    const killVentCalls = ventSpy.mock.calls.filter((c) => c[0] === true);
    expect(killVentCalls).toHaveLength(1);
    expect(scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(0.5, 5);

    // Mid-decay small refund (0.01 < 1/60 = 0.01667): after 1/60 decay (0.5 -> 0.48333) + 0.01 = 0.49333 < 0.5,
    // so only exact 1/60 decay tracking detects this real refund!
    const scene2 = createTestScene(124101);
    scene2.sim.cardMods.mutualFragilityKillHeatRefund = 0.01;
    scene2.sim.cardMods.mutualFragilityHeatRefundBudgetUsed = 0.5;
    scene2.sim.turret.heat = 40;
    spawnLethalProjectileKill(scene2);
    const ventSpy2 = vi.spyOn(scene2.soundEngine, 'playHeatVent');
    stepOneSceneTick(scene2, 1020);

    expect(scene2.sim.ashers).toHaveLength(1);
    expect(scene2.sim.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
      0.5 - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC / TICK_RATE + 0.01,
      5,
    );
    const smallRefundCalls = ventSpy2.mock.calls.filter((c) => c[0] === true);
    expect(smallRefundCalls).toHaveLength(1);
  });

  it('does NOT falsely trigger playHeatVent(true) when disabled, turret heat=0, overheated, capped on burn-zone kill, NaN/Infinity budget, or blocked by #22/#26 Redline', () => {
    // 1. Disabled (mutualFragilityKillHeatRefund unset)
    {
      const scene = createTestScene(12411);
      scene.sim.turret.heat = 40;
      spawnLethalProjectileKill(scene);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 2. Cold turret (heat = 0 -> 0 actual refund)
    {
      const scene = createTestScene(12412);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.turret.heat = 0;
      spawnLethalProjectileKill(scene);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 3. Overheated turret
    {
      const scene = createTestScene(12413);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.turret.heat = 100;
      scene.sim.turret.overheated = true;
      scene.sim.turret.overheatExtraLockTicks = 60;
      spawnLethalProjectileKill(scene);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 4. Budget cap already full (1.0) on burn-zone kill BEFORE stepTurret -> 0 actual refund (decays 1.0 -> 59/60)
    {
      const scene = createTestScene(12414);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed = 1.0;
      scene.sim.turret.heat = 40;
      const burningTarget = makeTestAsher(210, TURRET_X, 420, 0.5);
      const survivor = makeTestAsher(211, TURRET_X + 120, 220, 500);
      scene.sim.ashers = [burningTarget, survivor];
      scene.sim.burnZones = [
        {
          id: 701,
          x: TURRET_X,
          y: 420,
          radius: 50,
          dps: 120,
          armorShred: 0,
          remainingTicks: 60,
          maxTicks: 60,
        },
      ];
      scene.spaceKey.isDown = true;
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(1); // confirm burn-zone kill actually happened
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 5. Corrupted NaN / +Infinity / -Infinity budgetUsed -> engine resets to cap 1.0 with 0 refund -> MUST NOT trigger
    for (const badUsed of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const scene = createTestScene(12415);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed = badUsed;
      scene.sim.turret.heat = 40;
      spawnLethalProjectileKill(scene);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(1);
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 6. #22 Redline Governor blocks #20 refund inside Redline (>= redlineMinRatio), even with prior budgetUsed > 0
    {
      const scene = createTestScene(12416);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed = 0.8;
      scene.sim.expansionMods = {
        ...(scene.sim.expansionMods ?? {}),
        hasRedlineGovernor: true,
      } as SimState['expansionMods'];
      scene.sim.turret.heat = 80; // >= 70% redlineMinRatio
      scene.sim.turret.redlineMinRatio = 0.7;
      scene.sim.turret.redlineMaxRatio = 0.9;
      spawnLethalProjectileKill(scene);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(1);
      expect(scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeCloseTo(
        Math.min(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, 0.8) -
          MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC / TICK_RATE,
        5,
      );
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 7. #26 Cryo Inversion blocks #20 refund inside Cryo Redline (<= redlineMaxRatio)
    {
      const scene = createTestScene(12417);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.expansionMods = {
        ...(scene.sim.expansionMods ?? {}),
        hasCryoInversion: true,
      } as SimState['expansionMods'];
      scene.sim.turret.heat = 25; // <= 35% cryo redlineMaxRatio
      scene.sim.turret.redlineMinRatio = 0.1;
      scene.sim.turret.redlineMaxRatio = 0.35;
      spawnLethalProjectileKill(scene);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(1);
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }
  });

  it('preserves full compatibility with #02 kill_heat_vent (both solo #02 and combined #02 + #20)', () => {
    const scene = createTestScene(12420);
    scene.sim.killHeatRefund = 4;
    scene.sim.cardMods.killHeatRefundMaxPerSec = 16;
    scene.sim.cardMods.killHeatRefundBudget = 16;
    scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
    scene.sim.turret.heat = 50;
    spawnLethalProjectileKill(scene);

    const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
    stepOneSceneTick(scene, 1020);

    // #02 refunds cleanly and fires playHeatVent(true) exactly once while #20 skips duplicate refund
    expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(1);
    expect(scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();

    // Combined #02 (exhausted budget = 0) + #20: neither refunds beyond 1-tick refill -> 0 playHeatVent(true) calls
    const sceneCap = createTestScene(12421);
    sceneCap.sim.killHeatRefund = 4;
    sceneCap.sim.cardMods.killHeatRefundMaxPerSec = 16;
    sceneCap.sim.cardMods.killHeatRefundBudget = 0;
    sceneCap.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
    sceneCap.sim.turret.heat = 50;
    spawnLethalProjectileKill(sceneCap);
    const ventSpyCap = vi.spyOn(sceneCap.soundEngine, 'playHeatVent');
    stepOneSceneTick(sceneCap, 1020);
    expect(sceneCap.sim.ashers).toHaveLength(1);
    expect(ventSpyCap.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);

    // Direct recordSimHeatStep fallback (omitting killVentRefunded) also respects #20 refund vs passive cool
    const sceneFb = createTestScene(12422);
    sceneFb.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
    sceneFb.sim.turret.heat = 38.5;
    const ventSpyFb = vi.spyOn(sceneFb.soundEngine, 'playHeatVent');
    sceneFb.recordSimHeatStep(40, false, 'combat', true, true);
    expect(ventSpyFb.mock.calls.filter((c) => c[0] === true)).toHaveLength(1);
  });

  it('triggers playHeatVent(true) on tide-clearing final kill (when engine resets budgetUsed to undefined) AND on pre-decay stepBurnZones small refunds (<= 1/60), while blocking #22/#26 on tide-clear', () => {
    const spawnTideClearingKill = (scene: SceneProbe, id: number): void => {
      scene.sim.tideState.pendingSpawns = [];
      scene.sim.ashers = [makeTestAsher(id, TURRET_X, 500, 1)];
      scene.sim.projectiles = [
        {
          id: 9000 + id,
          weaponId: 'ashrain',
          x: TURRET_X,
          y: 505,
          prevX: TURRET_X,
          prevY: 515,
          vx: 0,
          vy: -600,
          radius: 6,
          damage: 25,
          baseDamage: 25,
          isCrit: false,
          pierceLeft: 1,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          knockback: 0,
          lifeTicks: 60,
          delivery: 'rapid_stream',
          hitIds: [],
        },
      ];
      scene.spaceKey.isDown = true;
    };

    // 1. Tide-clearing final kill: only 1 enemy left + pendingSpawns=[] -> engine clears phase to 'upgrade' & resets budgetUsed=undefined
    {
      const scene = createTestScene(12430);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.turret.heat = 40;
      spawnTideClearingKill(scene, 301);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(0);
      expect(scene.sim.phase).not.toBe('combat');
      expect(scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(1);
    }

    // 2. Tide-clearing final kill blocked by #22 Redline Governor -> MUST NOT fire playHeatVent(true)
    {
      const scene = createTestScene(12431);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.expansionMods = {
        ...(scene.sim.expansionMods ?? {}),
        hasRedlineGovernor: true,
      } as SimState['expansionMods'];
      scene.sim.turret.heat = 80;
      scene.sim.turret.redlineMinRatio = 0.7;
      scene.sim.turret.redlineMaxRatio = 0.9;
      spawnTideClearingKill(scene, 302);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(0);
      expect(scene.sim.phase).not.toBe('combat');
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 2b. Tide-clearing final kill blocked by #26 Cryo Inversion -> MUST NOT fire playHeatVent(true)
    {
      const scene = createTestScene(12434);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 1.0;
      scene.sim.expansionMods = {
        ...(scene.sim.expansionMods ?? {}),
        hasCryoInversion: true,
      } as SimState['expansionMods'];
      scene.sim.turret.heat = 25;
      scene.sim.turret.redlineMinRatio = 0.1;
      scene.sim.turret.redlineMaxRatio = 0.35;
      spawnTideClearingKill(scene, 307);
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(0);
      expect(scene.sim.phase).not.toBe('combat');
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(0);
    }

    // 3. Pre-decay stepBurnZones kill with used=0 & small refund 0.01 <= 1/60: budget decays 0.01 -> undefined in stepTurret, still fires!
    {
      const scene = createTestScene(12432);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 0.01;
      scene.sim.turret.heat = 40;
      const burningTarget = makeTestAsher(303, TURRET_X, 420, 0.5);
      const survivor = makeTestAsher(304, TURRET_X + 120, 220, 500);
      scene.sim.ashers = [burningTarget, survivor];
      scene.sim.burnZones = [
        {
          id: 7303,
          x: TURRET_X,
          y: 420,
          radius: 50,
          dps: 120,
          armorShred: 0,
          remainingTicks: 60,
          maxTicks: 60,
        },
      ];
      scene.spaceKey.isDown = true;
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(1);
      expect(scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(1);
    }

    // 4. Pre-decay stepBurnZones kill with mRefund=0.5 & tiny turret heat=0.01 (actualRefund=0.01 <= cap/60) -> fires!
    {
      const scene = createTestScene(12433);
      scene.sim.cardMods.mutualFragilityKillHeatRefund = 0.5;
      scene.sim.turret.heat = 0.01;
      const burningTarget = makeTestAsher(305, TURRET_X, 420, 0.5);
      const survivor = makeTestAsher(306, TURRET_X + 120, 220, 500);
      scene.sim.ashers = [burningTarget, survivor];
      scene.sim.burnZones = [
        {
          id: 7305,
          x: TURRET_X,
          y: 420,
          radius: 50,
          dps: 120,
          armorShred: 0,
          remainingTicks: 60,
          maxTicks: 60,
        },
      ];
      scene.spaceKey.isDown = true;
      const ventSpy = vi.spyOn(scene.soundEngine, 'playHeatVent');
      stepOneSceneTick(scene, 1020);
      expect(scene.sim.ashers).toHaveLength(1);
      expect(scene.sim.cardMods.mutualFragilityHeatRefundBudgetUsed).toBeUndefined();
      expect(ventSpy.mock.calls.filter((c) => c[0] === true)).toHaveLength(1);
    }
  });
});
