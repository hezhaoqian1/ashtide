import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TRANSIENT_FX_BASE_ROUTINE_RING_CAP,
  TRANSIENT_FX_CONGESTION_FULL,
  TRANSIENT_FX_CONGESTION_START,
  TRANSIENT_FX_MIN_ROUTINE_RING_CAP,
  TRANSIENT_FX_MIN_SECONDARY_DETAIL_SCALE,
  TRANSIENT_FX_MIN_STROKE_WIDTH_PX,
  TRANSIENT_FX_MIN_STROKE_WIDTH_SCALE,
  createTransientFxCongestionScratch,
  fillTransientFxCongestionProfile,
  resolveTransientFxStrokeWidth,
  type TransientFxCongestionProfile,
} from '../src/render/index.ts';
import {
  drawArcChainBolt,
  drawConcussionShockRing,
  drawEmberDetonationBurst,
  drawFuelAirDetonation,
  drawResonanceCraterFx,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, type SimState } from '../src/sim/index.ts';

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedCanvasOp {
  readonly order: number;
  readonly kind: 'fillPath' | 'strokePath' | 'fillRect' | 'strokeRect' | 'fillCircle' | 'strokeCircle';
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly cx: number;
  readonly cy: number;
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly pointCount: number;
  readonly points?: ReadonlyArray<readonly [number, number]>;
}

class WebGLRecordingGraphics implements ProceduralGraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public lineWidth = 1;
  public depth = 0;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokePathCount = 0;
  public fillPathCount = 0;
  public fillStyleCount = 0;
  public nanCount = 0;

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokePathCount = 0;
    this.fillPathCount = 0;
    this.fillStyleCount = 0;
    this.nanCount = 0;
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCount += 1;
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public fillCircle(): this {
    return this;
  }
  public strokeCircle(): this {
    return this;
  }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.checkFinite(x0, y0, x1, y1, x2, y2);
    this.triangles.push({
      order: this.opSeq++,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public beginPath(): this {
    return this;
  }
  public moveTo(): this {
    return this;
  }
  public lineTo(): this {
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPathCount += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class Canvas2DRecordingGraphics implements ProceduralGraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public lineWidth = 1;
  public depth = 0;
  public opSeq = 0;
  public ops: RecordedCanvasOp[] = [];
  private pathXs: number[] = [];
  private pathYs: number[] = [];

  public clear(): this {
    this.opSeq = 0;
    this.ops.length = 0;
    this.pathXs.length = 0;
    this.pathYs.length = 0;
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    const minX = Math.min(x, x + w);
    const maxX = Math.max(x, x + w);
    const minY = Math.min(y, y + h);
    const maxY = Math.max(y, y + h);
    this.ops.push({
      order: this.opSeq++,
      kind: 'fillRect',
      minX,
      maxX,
      minY,
      maxY,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      pointCount: 4,
    });
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public fillCircle(): this {
    return this;
  }
  public strokeCircle(): this {
    return this;
  }
  public beginPath(): this {
    this.pathXs.length = 0;
    this.pathYs.length = 0;
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    if (this.pathXs.length > 0) {
      const minX = Math.min(...this.pathXs);
      const maxX = Math.max(...this.pathXs);
      const minY = Math.min(...this.pathYs);
      const maxY = Math.max(...this.pathYs);
      this.ops.push({
        order: this.opSeq++,
        kind: 'fillPath',
        minX,
        maxX,
        minY,
        maxY,
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        color: this.fillColor,
        alpha: this.fillAlpha,
        lineWidth: 0,
        pointCount: this.pathXs.length,
      });
    }
    return this;
  }
  public strokePath(): this {
    if (this.pathXs.length > 0) {
      const minX = Math.min(...this.pathXs);
      const maxX = Math.max(...this.pathXs);
      const minY = Math.min(...this.pathYs);
      const maxY = Math.max(...this.pathYs);
      this.ops.push({
        order: this.opSeq++,
        kind: 'strokePath',
        minX,
        maxX,
        minY,
        maxY,
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        color: this.lineColor,
        alpha: this.lineAlpha,
        lineWidth: this.lineWidth,
        pointCount: this.pathXs.length,
        points: this.pathXs.map((px, i) => [px, this.pathYs[i]!] as const),
      });
    }
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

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
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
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
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setStroke(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public depth = 0;
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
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
    public depth = 0;
    public setDepth(d: number): this { this.depth = d; return this; }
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
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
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
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          SPACE: 32,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

const HIGHWAY_CLIP: ClipBoundsRect = {
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: DEFENSE_LINE_Y,
};

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  bright: boolean;
  highPriority: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface ChainSweepSlot {
  active: boolean;
  tier: 'single' | 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright: boolean;
  pointCount: number;
  xs: Float64Array;
  ys: Float64Array;
  elapsedMs: number;
  lifeMs: number;
}

interface ArcChainSlot {
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  viaPylon: boolean;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface OverkillRingSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  angle: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface EmberBurstSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  charges: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface FuelAirSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  worldGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  fxGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  hudGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  particles: Array<{ active: boolean }>;
  blastBands: Array<{ active: boolean }>;
  barrageBoltPool: Array<{ active: boolean }>;
  impactRings: ImpactRingSlot[];
  chainSweeps: ChainSweepSlot[];
  arcChainFxPool: ArcChainSlot[];
  overkillRingFxPool: OverkillRingSlot[];
  emberBurstFxPool: EmberBurstSlot[];
  fuelAirFxPool: FuelAirSlot[];
  quenchConeFxPool: Array<{ active: boolean }>;
  bulwarkSlamFxPool: Array<{ active: boolean }>;
  bankshotSparkFxPool: Array<{ active: boolean }>;
  muzzleFlash: { remainingMs: number };
  hordeSpecialFx: { reset: () => void };
  bossDeathFx: { reset: () => void };
  aimX: number;
  aimY: number;
  transientFxCongestionScratch: TransientFxCongestionProfile;
  countActiveTransientFx: () => number;
  getTransientFxCongestionProfile: () => Readonly<TransientFxCongestionProfile>;
  renderWorld: (renderAlpha?: number) => void;
  drawImpactRingLayer: (
    fx: WebGLRecordingGraphics | Canvas2DRecordingGraphics,
    flashVisible: boolean,
    flashIntensity: number,
    highPriorityOnly: boolean,
    strokeWidthScale?: number,
    routineRingCap?: number,
  ) => void;
  resetTransientWorldFxPools: () => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  startNewRun: (seed: number) => void;
  events: { emit: (event: string, ...args: unknown[]) => void };
  update: (time: number, delta: number) => void;
}

function createSceneHarness(useCanvas2D = false) {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneInternals;
  const worldGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  const fxGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  const hudGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  worldGfx.setDepth(s.worldGfx.depth);
  fxGfx.setDepth(s.fxGfx.depth);
  hudGfx.setDepth(s.hudGfx.depth);
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.sim.deployables = [];
  s.muzzleFlash.remainingMs = 0;
  s.hordeSpecialFx.reset();
  s.bossDeathFx.reset();
  s.aimX = 270;
  s.aimY = 760;
  s.accessibility = {
    shakeEnabled: true,
    shakeIntensity: 1,
    flashEnabled: true,
    flashIntensity: 1,
  };
  clearAllPools(s);
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function clearAllPools(s: SceneInternals): void {
  for (const p of s.particles) p.active = false;
  for (const b of s.blastBands) b.active = false;
  for (const b of s.barrageBoltPool) b.active = false;
  for (const r of s.impactRings) {
    r.active = false;
    r.highPriority = false;
    r.bright = true;
    r.elapsedMs = 0;
    r.lifeMs = 200;
  }
  for (const c of s.chainSweeps) c.active = false;
  for (const a of s.arcChainFxPool) a.active = false;
  for (const o of s.overkillRingFxPool) o.active = false;
  for (const e of s.emberBurstFxPool) e.active = false;
  for (const f of s.fuelAirFxPool) f.active = false;
  for (const q of s.quenchConeFxPool) q.active = false;
  for (const b of s.bulwarkSlamFxPool) b.active = false;
  for (const b of s.bankshotSparkFxPool) b.active = false;
}

/** Measures the radial thickness (maxR - minR) of annular ring triangles around (cx, cy). */
function measureAnnularRingThickness(
  tris: readonly RecordedTri[],
  cx: number,
  cy: number,
): number {
  let minR = Number.POSITIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    const pts: ReadonlyArray<readonly [number, number]> = [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ];
    for (const [x, y] of pts) {
      const r = Math.hypot(x - cx, y - cy);
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
  }
  return maxR - minR;
}

describe('P0-2 Unified Multi-Pool Transient VFX Congestion & Density Budget', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // 1. Pure Zero-GC Congestion Profile Unit Tests
  // -------------------------------------------------------------------------
  describe('fillTransientFxCongestionProfile & resolveTransientFxStrokeWidth', () => {
    it('exports exact threshold and scale constants and clean scratch defaults', () => {
      expect(TRANSIENT_FX_CONGESTION_START).toBe(8);
      expect(TRANSIENT_FX_CONGESTION_FULL).toBe(24);
      expect(TRANSIENT_FX_MIN_STROKE_WIDTH_SCALE).toBeCloseTo(0.68, 6);
      expect(TRANSIENT_FX_MIN_SECONDARY_DETAIL_SCALE).toBeCloseTo(0.5, 6);
      expect(TRANSIENT_FX_MIN_STROKE_WIDTH_PX).toBeCloseTo(1.2, 6);
      expect(TRANSIENT_FX_BASE_ROUTINE_RING_CAP).toBe(24);
      expect(TRANSIENT_FX_MIN_ROUTINE_RING_CAP).toBe(12);

      const scratch = createTransientFxCongestionScratch();
      expect(scratch.congestionT).toBe(0);
      expect(scratch.strokeWidthScale).toBe(1);
      expect(scratch.secondaryDetailScale).toBe(1);
      expect(scratch.routineRingCap).toBe(24);
    });

    it('keeps sparse counts <= 8 at exact 1.0x, ramps monotonically across 8..24, plateaus >= 24, and reuses out scratch zero-GC', () => {
      const scratch = createTransientFxCongestionScratch();

      // Sparse counts <= 8: exact 1.0x untouched
      for (const n of [0, 1, 4, 7, 8]) {
        const ret = fillTransientFxCongestionProfile(n, scratch);
        expect(ret).toBe(scratch);
        expect(scratch.congestionT).toBe(0);
        expect(scratch.strokeWidthScale).toBe(1);
        expect(scratch.secondaryDetailScale).toBe(1);
        expect(scratch.routineRingCap).toBe(24);
      }

      // Monotonic linear ramp across 8..24
      let prevT = 0;
      let prevStroke = 1;
      let prevDetail = 1;
      let prevCap = 24;
      for (let n = 9; n <= 24; n += 1) {
        const ret = fillTransientFxCongestionProfile(n, scratch);
        expect(ret).toBe(scratch);
        expect(scratch.congestionT).toBeGreaterThan(prevT);
        expect(scratch.strokeWidthScale).toBeLessThan(prevStroke);
        expect(scratch.secondaryDetailScale).toBeLessThan(prevDetail);
        expect(scratch.routineRingCap).toBeLessThanOrEqual(prevCap);
        expect(scratch.strokeWidthScale).toBeGreaterThanOrEqual(0.68 - 1e-9);
        expect(scratch.secondaryDetailScale).toBeGreaterThanOrEqual(0.5 - 1e-9);
        expect(scratch.routineRingCap).toBeGreaterThanOrEqual(12);
        prevT = scratch.congestionT;
        prevStroke = scratch.strokeWidthScale;
        prevDetail = scratch.secondaryDetailScale;
        prevCap = scratch.routineRingCap;
      }

      // Exact midpoint at n = 16
      fillTransientFxCongestionProfile(16, scratch);
      expect(scratch.congestionT).toBeCloseTo(0.5, 6);
      expect(scratch.strokeWidthScale).toBeCloseTo(0.84, 6);
      expect(scratch.secondaryDetailScale).toBeCloseTo(0.75, 6);
      expect(scratch.routineRingCap).toBe(18);

      // Exact plateau at >= 24
      for (const n of [24, 25, 48, 88, 9999]) {
        const ret = fillTransientFxCongestionProfile(n, scratch);
        expect(ret).toBe(scratch);
        expect(scratch.congestionT).toBe(1);
        expect(scratch.strokeWidthScale).toBeCloseTo(0.68, 6);
        expect(scratch.secondaryDetailScale).toBeCloseTo(0.5, 6);
        expect(scratch.routineRingCap).toBe(12);
      }
    });

    it('sanitizes NaN -> 1, +Infinity -> 1, -Infinity -> 0, and negative counts -> 0', () => {
      const scratch = createTransientFxCongestionScratch();

      for (const badHigh of [Number.NaN, Number.POSITIVE_INFINITY]) {
        const ret = fillTransientFxCongestionProfile(badHigh, scratch);
        expect(ret).toBe(scratch);
        expect(scratch.congestionT).toBe(1);
        expect(scratch.strokeWidthScale).toBeCloseTo(0.68, 6);
        expect(scratch.secondaryDetailScale).toBeCloseTo(0.5, 6);
        expect(scratch.routineRingCap).toBe(12);
      }

      for (const badLow of [Number.NEGATIVE_INFINITY, -1, -100, -0.001]) {
        const ret = fillTransientFxCongestionProfile(badLow, scratch);
        expect(ret).toBe(scratch);
        expect(scratch.congestionT).toBe(0);
        expect(scratch.strokeWidthScale).toBe(1);
        expect(scratch.secondaryDetailScale).toBe(1);
        expect(scratch.routineRingCap).toBe(24);
      }
    });

    it('resolveTransientFxStrokeWidth preserves sparse widths, scales congested widths with >= 1.2px floor, and never fattens thin fading strokes', () => {
      // Sparse / omitted / NaN scale returns exact baseWidthPx (even if < 1.2)
      expect(resolveTransientFxStrokeWidth(4.5, 1)).toBe(4.5);
      expect(resolveTransientFxStrokeWidth(4.5, undefined)).toBe(4.5);
      expect(resolveTransientFxStrokeWidth(4.5, Number.NaN)).toBe(4.5);
      expect(resolveTransientFxStrokeWidth(0.85, 1)).toBe(0.85);

      // Congested scaling preserves >= 1.2px floor when baseWidthPx >= 1.2px
      expect(resolveTransientFxStrokeWidth(4.5, 0.68)).toBeCloseTo(4.5 * 0.68, 6);
      expect(resolveTransientFxStrokeWidth(1.5, 0.68)).toBeCloseTo(1.2, 6);
      expect(resolveTransientFxStrokeWidth(1.2, 0.68)).toBeCloseTo(1.2, 6);

      // Already-thin fading strokes (< 1.2px) are never artificially thickened
      expect(resolveTransientFxStrokeWidth(0.9, 0.68)).toBeCloseTo(0.9, 6);

      // Non-positive or non-finite baseWidthPx returns 0; non-positive scale clamps to 0.68 floor
      expect(resolveTransientFxStrokeWidth(0, 0.68)).toBe(0);
      expect(resolveTransientFxStrokeWidth(-2, 0.68)).toBe(0);
      expect(resolveTransientFxStrokeWidth(Number.NaN, 0.68)).toBe(0);
      expect(resolveTransientFxStrokeWidth(4.0, 0)).toBeCloseTo(4.0 * 0.68, 6);
      expect(resolveTransientFxStrokeWidth(4.0, -1)).toBeCloseTo(4.0 * 0.68, 6);
    });
  });

  // -------------------------------------------------------------------------
  // 2. Direct Expansion FX Helper Geometry & WCAG Color/Alpha Invariance
  // -------------------------------------------------------------------------
  describe('cardFaceVisuals expansion FX geometric slimming (zero color/alpha drift)', () => {
    it('keeps sparse (1.0, 1.0) bit-for-bit identical to default omitted options and slims congested geometry without changing any color or alpha', () => {
      // A. drawConcussionShockRing (full ring + directional cone)
      const totalTriArea = (tris: readonly RecordedTri[]): number => {
        let sum = 0;
        for (const t of tris) {
          sum += Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (t.y1 - t.y0)) * 0.5;
        }
        return sum;
      };
      for (const angle of [undefined, -Math.PI * 0.5]) {
        const gDefault = new WebGLRecordingGraphics();
        const gSparse = new WebGLRecordingGraphics();
        const gCongested = new WebGLRecordingGraphics();
        drawConcussionShockRing(gDefault, 270, 320, 64, 0, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: HIGHWAY_CLIP,
          angle,
        });
        drawConcussionShockRing(gSparse, 270, 320, 64, 0, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: HIGHWAY_CLIP,
          angle,
          strokeWidthScale: 1,
          secondaryDetailScale: 1,
        });
        drawConcussionShockRing(gCongested, 270, 320, 64, 0, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: HIGHWAY_CLIP,
          angle,
          strokeWidthScale: 0.68,
          secondaryDetailScale: 0.5,
        });
        expect(gDefault.triangles.length, `drawConcussionShockRing(angle=${String(angle)}) non-empty`).toBeGreaterThan(0);
        expect(gSparse.triangles).toEqual(gDefault.triangles);
        expect(gCongested.strokePathCount).toBe(0);
        expect(gCongested.nanCount).toBe(0);
        // R1 P1-1: verify measurable geometric slimming on BOTH full ring AND directional cone!
        const sparseArea = totalTriArea(gSparse.triangles);
        const congArea = totalTriArea(gCongested.triangles);
        expect(
          congArea,
          `R1 P1-1 drawConcussionShockRing(angle=${String(angle)}): congested area (${congArea.toFixed(1)}) must slim cleanly vs sparse (${sparseArea.toFixed(1)})`,
        ).toBeLessThan(sparseArea * 0.85);
        expect(congArea).toBeGreaterThan(sparseArea * 0.45);
        // Exact same unique (color, alpha) palette — ZERO WCAG contrast or Flash drift!
        const paletteDefault = new Set(gDefault.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`));
        const paletteCong = new Set(gCongested.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`));
        expect(paletteCong).toEqual(paletteDefault);
      }

      // R1 P2-2: 1.2px geometric stroke floor MUST NOT be bypassed by pre-multiplying innerDetailFactor!
      // Repro A: directional cone center spine at effFlash=0, progress=0 (unscaled baseSpineW = 1.2px)
      // Must be BIT-FOR-BIT identical in width to sparse unscaled 1.2px spine (polar ribbon chord ~1.1997px, NOT 1.068px!)
      const gSpineSparse = new WebGLRecordingGraphics();
      drawConcussionShockRing(gSpineSparse, 270, 320, 64, 0, {
        flashEnabled: false,
        flashIntensity: 0,
        clipBounds: HIGHWAY_CLIP,
        angle: -Math.PI * 0.5,
        strokeWidthScale: 1,
        secondaryDetailScale: 1,
      });
      const sparseSpineTris = gSpineSparse.triangles.slice(-2);
      const sparseSpineW =
        Math.max(...sparseSpineTris.flatMap((t) => [t.x0, t.x1, t.x2])) -
        Math.min(...sparseSpineTris.flatMap((t) => [t.x0, t.x1, t.x2]));

      const gSpineFloor = new WebGLRecordingGraphics();
      drawConcussionShockRing(gSpineFloor, 270, 320, 64, 0, {
        flashEnabled: false,
        flashIntensity: 0,
        clipBounds: HIGHWAY_CLIP,
        angle: -Math.PI * 0.5,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      // Center directional spine is the final 2 triangles emitted along x = 270 (vertical ribbon -> horizontal width = spineW)
      const spineTris = gSpineFloor.triangles.slice(-2);
      expect(spineTris.length).toBe(2);
      const spineMinX = Math.min(...spineTris.flatMap((t) => [t.x0, t.x1, t.x2]));
      const spineMaxX = Math.max(...spineTris.flatMap((t) => [t.x0, t.x1, t.x2]));
      expect(
        spineMaxX - spineMinX,
        'R1 P2-2: directional spine (unscaled 1.2px) must match unscaled 1.2px floor bit-for-bit under congestion',
      ).toBeCloseTo(sparseSpineW, 6);
      expect(spineMaxX - spineMinX).toBeGreaterThan(1.199);

      // Repro B: full-ring inner ring at effFlash=0, progress=0.15 (unscaled baseInnerW = 1.295px)
      const gInnerFloor = new WebGLRecordingGraphics();
      drawConcussionShockRing(gInnerFloor, 270, 320, 64, 0.15, {
        flashEnabled: false,
        flashIntensity: 0,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      // Inner ring is 8 segs = final 16 triangles
      const innerRingTris = gInnerFloor.triangles.slice(-16);
      expect(innerRingTris.length).toBe(16);
      expect(
        measureAnnularRingThickness(innerRingTris, 270, 320),
        'R1 P2-2: full-ring inner ring (unscaled 1.295px) must respect 1.2px floor under congestion',
      ).toBeGreaterThanOrEqual(1.2 - 1e-4);

      // R1 P1-1: Direct Canvas2D parity, strict highway clipping & degenerate optional scale safety across ALL 4 cardFaceVisuals helpers
      const edgeScales: ReadonlyArray<number | undefined> = [
        undefined,
        Number.NaN,
        0,
        -1,
        2,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];
      const assertC2dClippedAndFinite = (ops: readonly RecordedCanvasOp[], label: string): void => {
        expect(ops.length, `${label}: non-empty Canvas2D ops`).toBeGreaterThan(0);
        for (const op of ops) {
          expect(Number.isFinite(op.minX) && Number.isFinite(op.maxX), `${label}: finite X`).toBe(true);
          expect(Number.isFinite(op.minY) && Number.isFinite(op.maxY), `${label}: finite Y`).toBe(true);
          expect(Number.isFinite(op.lineWidth) && Number.isFinite(op.alpha), `${label}: finite style`).toBe(true);
          expect(op.minX, `${label}: minX >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
          expect(op.maxX, `${label}: maxX <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
          expect(op.minY, `${label}: minY >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
          expect(op.maxY, `${label}: maxY <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
        }
      };
      const c2dBoxArea = (ops: readonly RecordedCanvasOp[]): number =>
        ops.reduce((acc, op) => acc + Math.max(0, op.maxX - op.minX) * Math.max(0, op.maxY - op.minY), 0);
      const c2dStrokeWidthSum = (ops: readonly RecordedCanvasOp[]): number =>
        ops.reduce((acc, op) => acc + (op.kind === 'strokePath' ? op.lineWidth : 0), 0);

      // 4 helpers on Canvas2D: sparse vs congested + edge clipping + degenerate scale inputs
      for (const angle of [undefined, -Math.PI * 0.5]) {
        const cSp = new Canvas2DRecordingGraphics();
        const cCg = new Canvas2DRecordingGraphics();
        drawConcussionShockRing(cSp, ROAD_LEFT + 8, 320, 64, 0, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: HIGHWAY_CLIP,
          angle,
          strokeWidthScale: 1,
          secondaryDetailScale: 1,
        });
        drawConcussionShockRing(cCg, ROAD_LEFT + 8, 320, 64, 0, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: HIGHWAY_CLIP,
          angle,
          strokeWidthScale: 0.68,
          secondaryDetailScale: 0.5,
        });
        assertC2dClippedAndFinite(cSp.ops, `C2D Concussion sparse angle=${String(angle)}`);
        assertC2dClippedAndFinite(cCg.ops, `C2D Concussion cong angle=${String(angle)}`);
        const spStrokeW = c2dStrokeWidthSum(cSp.ops);
        const cgStrokeW = c2dStrokeWidthSum(cCg.ops);
        if (spStrokeW > 0) {
          expect(cgStrokeW, `C2D Concussion angle=${String(angle)}: strokePath lineWidth sum slims`).toBeLessThan(spStrokeW);
        } else {
          expect(c2dBoxArea(cCg.ops), `C2D Concussion angle=${String(angle)}: filled quad area slims`).toBeLessThan(c2dBoxArea(cSp.ops));
        }
      }

      const cArcSp = new Canvas2DRecordingGraphics();
      const cArcCg = new Canvas2DRecordingGraphics();
      drawArcChainBolt(cArcSp, ROAD_LEFT + 4, 300, ROAD_LEFT + 90, 340, {
        viaPylon: false,
        alpha: 1,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 42,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 1,
        secondaryDetailScale: 1,
      });
      drawArcChainBolt(cArcCg, ROAD_LEFT + 4, 300, ROAD_LEFT + 90, 340, {
        viaPylon: false,
        alpha: 1,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 42,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      assertC2dClippedAndFinite(cArcSp.ops, 'C2D ArcChain sparse');
      assertC2dClippedAndFinite(cArcCg.ops, 'C2D ArcChain cong');
      if (c2dStrokeWidthSum(cArcSp.ops) > 0) {
        expect(c2dStrokeWidthSum(cArcCg.ops)).toBeLessThan(c2dStrokeWidthSum(cArcSp.ops));
      } else {
        expect(c2dBoxArea(cArcCg.ops)).toBeLessThan(c2dBoxArea(cArcSp.ops));
      }

      const cEmbSp = new Canvas2DRecordingGraphics();
      const cEmbCg = new Canvas2DRecordingGraphics();
      drawEmberDetonationBurst(cEmbSp, ROAD_RIGHT - 8, 320, 58, 4, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 36,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 1,
        secondaryDetailScale: 1,
      });
      drawEmberDetonationBurst(cEmbCg, ROAD_RIGHT - 8, 320, 58, 4, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 36,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      assertC2dClippedAndFinite(cEmbSp.ops, 'C2D Ember sparse');
      assertC2dClippedAndFinite(cEmbCg.ops, 'C2D Ember cong');
      expect(cEmbCg.ops.length).toBeLessThan(cEmbSp.ops.length);

      const cFaSp = new Canvas2DRecordingGraphics();
      const cFaCg = new Canvas2DRecordingGraphics();
      drawFuelAirDetonation(cFaSp, 270, DEFENSE_LINE_Y - 10, 72, 0.1, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 77,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 1,
        secondaryDetailScale: 1,
      });
      drawFuelAirDetonation(cFaCg, 270, DEFENSE_LINE_Y - 10, 72, 0.1, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 77,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      assertC2dClippedAndFinite(cFaSp.ops, 'C2D FuelAir sparse');
      assertC2dClippedAndFinite(cFaCg.ops, 'C2D FuelAir cong');
      expect(c2dStrokeWidthSum(cFaCg.ops), 'C2D FuelAir stroke widths slim under congestion').toBeLessThan(
        c2dStrokeWidthSum(cFaSp.ops),
      );
      const c2dTotalPoints = (ops: readonly RecordedCanvasOp[]): number =>
        ops.reduce((acc, op) => acc + op.pointCount, 0);
      expect(c2dTotalPoints(cFaCg.ops), 'C2D FuelAir radial ignition streak point count trims 6 -> 3').toBeLessThan(
        c2dTotalPoints(cFaSp.ops),
      );

      for (const badScale of edgeScales) {
        const cEdge = new Canvas2DRecordingGraphics();
        drawArcChainBolt(cEdge, 180, 300, 320, 360, {
          viaPylon: false,
          alpha: 0.9,
          flashEnabled: true,
          flashIntensity: 0.5,
          seed: 7,
          clipBounds: HIGHWAY_CLIP,
          strokeWidthScale: badScale,
          secondaryDetailScale: badScale,
        });
        drawConcussionShockRing(cEdge, 270, 320, 60, 0.2, {
          flashEnabled: true,
          flashIntensity: 0.5,
          clipBounds: HIGHWAY_CLIP,
          angle: -Math.PI * 0.5,
          strokeWidthScale: badScale,
          secondaryDetailScale: badScale,
        });
        drawEmberDetonationBurst(cEdge, 270, 320, 52, 3, 0.2, {
          flashEnabled: true,
          flashIntensity: 0.5,
          seed: 9,
          clipBounds: HIGHWAY_CLIP,
          strokeWidthScale: badScale,
          secondaryDetailScale: badScale,
        });
        drawFuelAirDetonation(cEdge, 270, 320, 64, 0.2, {
          flashEnabled: true,
          flashIntensity: 0.5,
          seed: 11,
          clipBounds: HIGHWAY_CLIP,
          strokeWidthScale: badScale,
          secondaryDetailScale: badScale,
        });
        assertC2dClippedAndFinite(cEdge.ops, `C2D degenerate scale=${String(badScale)}`);
      }

      // B. drawEmberDetonationBurst: sparse == default; congested slims ring & halves shrapnel count with exact same colors/alphas
      const eDef = new WebGLRecordingGraphics();
      const eSparse = new WebGLRecordingGraphics();
      const eCong = new WebGLRecordingGraphics();
      drawEmberDetonationBurst(eDef, 270, 320, 58, 4, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 36,
        clipBounds: HIGHWAY_CLIP,
      });
      drawEmberDetonationBurst(eSparse, 270, 320, 58, 4, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 36,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 1,
        secondaryDetailScale: 1,
      });
      drawEmberDetonationBurst(eCong, 270, 320, 58, 4, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 36,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      expect(eSparse.triangles).toEqual(eDef.triangles);
      expect(eCong.strokePathCount).toBe(0);
      expect(eCong.nanCount).toBe(0);
      expect(eCong.triangles.length).toBeLessThan(eSparse.triangles.length);
      expect(new Set(eCong.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`))).toEqual(
        new Set(eDef.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`)),
      );

      // C. drawFuelAirDetonation: sparse == default; congested slims twin rings & cuts radial streaks 6 -> 3 with exact same colors/alphas
      const fDef = new WebGLRecordingGraphics();
      const fSparse = new WebGLRecordingGraphics();
      const fCong = new WebGLRecordingGraphics();
      drawFuelAirDetonation(fDef, 270, 320, 88, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 37,
        clipBounds: HIGHWAY_CLIP,
      });
      drawFuelAirDetonation(fSparse, 270, 320, 88, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 37,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 1,
        secondaryDetailScale: 1,
      });
      drawFuelAirDetonation(fCong, 270, 320, 88, 0, {
        flashEnabled: true,
        flashIntensity: 1,
        seed: 37,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      expect(fSparse.triangles).toEqual(fDef.triangles);
      expect(fCong.strokePathCount).toBe(0);
      expect(fCong.nanCount).toBe(0);
      expect(fCong.triangles.length).toBeLessThan(fSparse.triangles.length);
      expect(new Set(fCong.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`))).toEqual(
        new Set(fDef.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`)),
      );

      // D. drawArcChainBolt: sparse == default; congested slims halo & core with exact same colors/alphas
      const aDef = new WebGLRecordingGraphics();
      const aSparse = new WebGLRecordingGraphics();
      const aCong = new WebGLRecordingGraphics();
      drawArcChainBolt(aDef, 180, 300, 360, 300, {
        viaPylon: false,
        alpha: 1,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 42,
        clipBounds: HIGHWAY_CLIP,
      });
      drawArcChainBolt(aSparse, 180, 300, 360, 300, {
        viaPylon: false,
        alpha: 1,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 42,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 1,
        secondaryDetailScale: 1,
      });
      drawArcChainBolt(aCong, 180, 300, 360, 300, {
        viaPylon: false,
        alpha: 1,
        flashEnabled: true,
        flashIntensity: 1,
        seed: 42,
        clipBounds: HIGHWAY_CLIP,
        strokeWidthScale: 0.68,
        secondaryDetailScale: 0.5,
      });
      expect(aSparse.triangles).toEqual(aDef.triangles);
      expect(aCong.strokePathCount).toBe(0);
      expect(aCong.nanCount).toBe(0);
      expect(new Set(aCong.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`))).toEqual(
        new Set(aDef.triangles.map((t) => `${t.color}:${t.alpha.toFixed(6)}`)),
      );
    });
  });

  // -------------------------------------------------------------------------
  // 3. Live AshtideScene Integration Tests (Sparse vs Congested, All 6 Pools)
  // -------------------------------------------------------------------------
  describe('Live AshtideScene F4 Canvas2D innerAligned & C-2/Audit #1 P0 non-finite timer guards', () => {
    beforeEach(() => {
      vi.stubGlobal('window', {
        devicePixelRatio: 1,
        location: { search: '' },
        addEventListener: () => {},
        removeEventListener: () => {},
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      });
      vi.stubGlobal('document', { hidden: false, addEventListener: () => {}, removeEventListener: () => {} });
    });
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
    it('[Strict Audit F4] Canvas2D drawRingOutlineFromTableFast & drawArcOutlineFast respect innerAligned=true so drawFuelAirDetonation & drawResonanceCraterFx stay strictly inside radiusPx', () => {
      const cx = 270;
      const cy = 420;
      const radiusPx = 48;
      const bounds: ClipBoundsRect = {
        minX: ROAD_LEFT,
        maxX: ROAD_RIGHT,
        minY: TOP_ENGAGE_Y,
        maxY: DEFENSE_LINE_Y,
      };

      // 1. drawFuelAirDetonation exercises drawArcOutlineFast(..., innerAligned=true) at high progress (outerR -> radiusPx)
      // Including small radiusPx=24 ([Audit P2-5]) where Canvas2D foreground & backing streaks must both stay <= radiusPx & backing >= fg
      for (const testRadius of [48, 24] as const) {
      for (const clip of [undefined, bounds] as const) {
        for (const progress of [0.85, 0.95]) {
          const gl = new WebGLRecordingGraphics();
          const c2d = new Canvas2DRecordingGraphics();
          const opts = {
            flashEnabled: true,
            flashIntensity: 1,
            alphaScale: 1,
            clipBounds: clip,
            strokeWidthScale: 1,
          };
          drawFuelAirDetonation(gl, cx, cy, testRadius, progress, opts);
          drawFuelAirDetonation(c2d, cx, cy, testRadius, progress, opts);

          expect(gl.triangles.length, `F4 WebGL fuelAir r=${testRadius} progress=${progress} emits tris`).toBeGreaterThan(0);
          const strokeOps = c2d.ops.filter((op) => op.kind === 'strokePath');
          expect(strokeOps.length, `F4 Canvas2D fuelAir r=${testRadius} progress=${progress} clip=${Boolean(clip)} emits strokePath`).toBeGreaterThan(0);

          for (const t of gl.triangles) {
            for (const [vx, vy] of [
              [t.x0, t.y0],
              [t.x1, t.y1],
              [t.x2, t.y2],
            ] as const) {
              expect(Math.hypot(vx - cx, vy - cy)).toBeLessThanOrEqual(testRadius + 1e-3);
            }
          }

          for (const op of strokeOps) {
            const halfW = op.lineWidth * 0.5;
            const maxRadial = Math.max(
              ...(op.points ?? []).map(([px, py]) => Math.hypot(px - cx, py - cy) + halfW),
            );
            expect(
              maxRadial,
              `F4 Canvas2D fuelAir r=${testRadius} progress=${progress} clip=${Boolean(clip)} lw=${op.lineWidth}: outer radial ink ${maxRadial.toFixed(2)}px must stay <= radiusPx=${testRadius}px`,
            ).toBeLessThanOrEqual(testRadius + 1e-3);
          }

          // [Audit P2-5] On Canvas2D, dark streak backing endpoint must reach >= foreground streak endpoint (zero unbacked bright tips)
          const streakOps = strokeOps.filter((op) => (op.points?.length ?? 0) === 12);
          if (streakOps.length >= 2) {
            const backStreakMaxR = Math.max(...(streakOps[0]!.points ?? []).map(([px, py]) => Math.hypot(px - cx, py - cy)));
            const fgStreakMaxR = Math.max(...(streakOps[streakOps.length - 1]!.points ?? []).map(([px, py]) => Math.hypot(px - cx, py - cy)));
            expect(
              backStreakMaxR,
              `P2-5 Canvas2D fuelAir r=${testRadius} progress=${progress}: dark backing streak radius (${backStreakMaxR.toFixed(2)}) must cover foreground streak (${fgStreakMaxR.toFixed(2)})`,
            ).toBeGreaterThanOrEqual(fgStreakMaxR - 1e-3);
          }
        }
      }
      }

      // 2. drawResonanceCraterFx (mode='anchor' -> outerR === radiusPx) exercises drawRingOutlineFromTableFast(..., innerAligned=true)
      for (const clip of [undefined, bounds] as const) {
        const gl = new WebGLRecordingGraphics();
        const c2d = new Canvas2DRecordingGraphics();
        const craterOpts = {
          x: cx,
          y: cy,
          radiusPx,
          progress: 0.25,
          stacks: 3,
          mode: 'anchor' as const,
          flashEnabled: true,
          flashIntensity: 1,
          bounds: clip,
        };
        drawResonanceCraterFx(gl, craterOpts);
        drawResonanceCraterFx(c2d, craterOpts);
        const strokeOps = c2d.ops.filter((op) => op.kind === 'strokePath');
        expect(strokeOps.length, `F4 Canvas2D resonanceCrater clip=${Boolean(clip)} emits strokePath`).toBeGreaterThan(0);
        for (const op of strokeOps) {
          const halfW = op.lineWidth * 0.5;
          const maxRadial = Math.max(
            ...(op.points ?? []).map(([px, py]) => Math.hypot(px - cx, py - cy) + halfW),
          );
          // [R82-F2] main's dark backing ring intentionally wraps outerR + 1 (49px); foreground stays <= radiusPx (48px)
          const maxAllowedR = op.color === 0x0d1015 ? radiusPx + 1 : radiusPx;
          expect(
            maxRadial,
            `F4 Canvas2D resonanceCrater clip=${Boolean(clip)} lw=${op.lineWidth}: outer radial ink ${maxRadial.toFixed(2)}px must stay <= ${maxAllowedR}px`,
          ).toBeLessThanOrEqual(maxAllowedR + 1e-3);
        }
      }

      // 3. Edge-clipped near ROAD_LEFT: outer ink respects BOTH clipBounds AND radiusPx
      const edgeCx = ROAD_LEFT + 14;
      const edgeC2d = new Canvas2DRecordingGraphics();
      drawFuelAirDetonation(edgeC2d, edgeCx, cy, radiusPx, 0.9, {
        flashEnabled: true,
        flashIntensity: 1,
        alphaScale: 1,
        clipBounds: bounds,
        strokeWidthScale: 1,
      });
      const edgeStrokes = edgeC2d.ops.filter((op) => op.kind === 'strokePath');
      expect(edgeStrokes.length).toBeGreaterThan(0);
      for (const op of edgeStrokes) {
        const halfW = op.lineWidth * 0.5;
        expect(op.minX, 'F4 edge-clipped Canvas2D stays >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(op.maxX + halfW - edgeCx, 'F4 edge-clipped Canvas2D stays <= radiusPx').toBeLessThanOrEqual(radiusPx + 1e-3);
      }
    });

    it('[Strict Audit C-2 & Audit #1 P0] expires +Infinity & non-positive lifeMs timer slots across all 11 FX pools and emits 0 NaN/wasted styles in pre-update() renderWorld', () => {
      const { s, fxGfx } = createSceneHarness(false);
      const glFx = fxGfx as WebGLRecordingGraphics;
      const ext = s as unknown as {
        particles: Array<{ active: boolean; elapsedMs: number; lifeMs: number; kind: string; x: number; y: number; vx: number; vy: number; size: number; color: number; alpha: number; rotation: number; vRot: number }>;
        blastBands: Array<{ active: boolean; elapsedMs: number; lifeMs: number; leftX: number; rightX: number; startY: number; endY: number }>;
        barrageBoltPool: Array<{ active: boolean; elapsedMs: number; lifeMs: number; sx: number; sy: number; tx: number; ty: number }>;
        bankshotSparkFxPool: Array<{ active: boolean; remainingMs: number; lifeMs: number; x: number; y: number; side: 'left' | 'right'; bright: boolean; seed: number }>;
        quenchConeFxPool: Array<{ active: boolean; remainingMs: number; lifeMs: number; x: number; y: number; angle: number; rangePx: number; halfAngleRad: number; seed: number }>;
        bulwarkSlamFxPool: Array<{ active: boolean; remainingMs: number; lifeMs: number; x: number; y: number; radiusPx: number }>;
        bossDeathFx: { getActiveExplosionsView: () => Array<Record<string, unknown>> };
      };
      try {
        // Baseline empty renderWorld fillStyle/triangle count
        glFx.clear();
        s.renderWorld(1);
        const baseFillCalls = glFx.fillStyleCount;
        const baseTris = glFx.triangles.length;

        // 1. Seed REAL fields with +Infinity/+Infinity & NaN timers across blastBands, barrageBoltPool, steam, and all remaining pools
        const p = ext.particles[0]!;
        p.active = true; p.kind = 'spark'; p.x = 270; p.y = 400; p.vx = 10; p.vy = -10; p.size = 4; p.color = 0xfbbf24; p.alpha = 0.8; p.elapsedMs = 0; p.lifeMs = Number.POSITIVE_INFINITY;
        const steam = ext.particles[1]!;
        steam.active = true; steam.kind = 'steam'; steam.x = 270; steam.y = 420; steam.vx = 0; steam.vy = -12; steam.size = 10; steam.color = 0xcbd5e1; steam.alpha = 0.7; steam.elapsedMs = Number.NaN; steam.lifeMs = 200;
        const band = ext.blastBands[0]!;
        band.active = true; band.elapsedMs = Number.POSITIVE_INFINITY; band.lifeMs = Number.POSITIVE_INFINITY; band.leftX = 120; band.rightX = 420; band.startY = 700; band.endY = 120;
        const bolt = ext.barrageBoltPool[0]!;
        bolt.active = true; bolt.elapsedMs = Number.POSITIVE_INFINITY; bolt.lifeMs = Number.POSITIVE_INFINITY; bolt.sx = 270; bolt.sy = 200; bolt.tx = 270; bolt.ty = 700;
        const sweep = s.chainSweeps[0]!;
        sweep.active = true; sweep.elapsedMs = 0; sweep.lifeMs = Number.POSITIVE_INFINITY;
        const arc = s.arcChainFxPool[0]!;
        arc.active = true; arc.remainingMs = Number.POSITIVE_INFINITY; arc.lifeMs = 150;
        const bank = ext.bankshotSparkFxPool[0]!;
        bank.active = true; bank.x = 55; bank.y = 400; bank.side = 'left'; bank.bright = true; bank.seed = 1; bank.remainingMs = Number.POSITIVE_INFINITY; bank.lifeMs = 150;
        const ok = s.overkillRingFxPool[0]!;
        ok.active = true; ok.remainingMs = 100; ok.lifeMs = Number.POSITIVE_INFINITY;
        const emb = s.emberBurstFxPool[0]!;
        emb.active = true; emb.remainingMs = Number.POSITIVE_INFINITY; emb.lifeMs = Number.POSITIVE_INFINITY;
        const quench = ext.quenchConeFxPool[0]!;
        quench.active = true; quench.x = 270; quench.y = 700; quench.angle = -Math.PI / 2; quench.rangePx = 120; quench.halfAngleRad = 0.4; quench.seed = 1; quench.remainingMs = Number.POSITIVE_INFINITY; quench.lifeMs = 150;
        const fa = s.fuelAirFxPool[0]!;
        fa.active = true; fa.remainingMs = Number.POSITIVE_INFINITY; fa.lifeMs = 200;
        const slam = ext.bulwarkSlamFxPool[0]!;
        slam.active = true; slam.x = 270; slam.y = 400; slam.radiusPx = 48; slam.remainingMs = Number.POSITIVE_INFINITY; slam.lifeMs = 150;

        // Before update(): renderWorld MUST emit 0 NaN/Infinity styles/coords AND 0 wasted fillStyles/triangles for corrupted slots!
        glFx.clear();
        s.renderWorld(1);
        expect(glFx.nanCount, 'Audit #1 P0: renderWorld with Infinity/NaN blastBand/barrageBolt/steam slots emits 0 non-finite styles/coords').toBe(0);
        expect(glFx.fillStyleCount - baseFillCalls, 'Audit #1 P0: corrupted Infinity/NaN slots emit 0 extra fillStyle calls').toBe(0);
        expect(glFx.triangles.length - baseTris, 'Audit #1 P0: corrupted Infinity/NaN slots emit 0 triangles').toBe(0);

        // Single update(16, 16) MUST expire ALL 11 corrupted slots cleanly (zero permanent pool leaks!)
        s.update(16, 16);
        expect(p.active, 'C-2: particles +Infinity lifeMs expires').toBe(false);
        expect(steam.active, 'Audit #1 P0: steam NaN elapsedMs expires').toBe(false);
        expect(band.active, 'C-2: blastBands +Infinity expires').toBe(false);
        expect(bolt.active, 'C-2: barrageBoltPool +Infinity expires').toBe(false);
        expect(sweep.active, 'C-2: chainSweeps +Infinity lifeMs expires').toBe(false);
        expect(arc.active, 'C-2: arcChainFxPool +Infinity remainingMs expires').toBe(false);
        expect(bank.active, 'C-2: bankshotSparkFxPool +Infinity remainingMs expires').toBe(false);
        expect(ok.active, 'C-2: overkillRingFxPool +Infinity lifeMs expires').toBe(false);
        expect(emb.active, 'C-2: emberBurstFxPool +Infinity expires').toBe(false);
        expect(quench.active, 'C-2: quenchConeFxPool +Infinity remainingMs expires').toBe(false);
        expect(fa.active, 'C-2: fuelAirFxPool +Infinity remainingMs expires').toBe(false);
        expect(slam.active, 'C-2: bulwarkSlamFxPool +Infinity remainingMs expires').toBe(false);

        // 2. Audit #1 P0: Negative elapsedMs with lifeMs <= 0 across ALL 4 elapsedMs pools MUST expire immediately (no alpha=+Infinity!)
        p.active = true; p.kind = 'spark'; p.elapsedMs = -100; p.lifeMs = 0; p.alpha = 0.8;
        band.active = true; band.elapsedMs = -100; band.lifeMs = 0;
        bolt.active = true; bolt.elapsedMs = -100; bolt.lifeMs = 0;
        sweep.active = true; sweep.elapsedMs = -100; sweep.lifeMs = 0;
        s.update(16, 16);
        expect(p.active, 'Audit #1 P0: particles (-100, 0) expires immediately').toBe(false);
        expect(Number.isFinite(p.alpha), 'Audit #1 P0: particles alpha never becomes +Infinity').toBe(true);
        expect(band.active, 'Audit #1 P0: blastBands (-100, 0) expires immediately').toBe(false);
        expect(bolt.active, 'Audit #1 P0: barrageBoltPool (-100, 0) expires immediately').toBe(false);
        expect(sweep.active, 'Audit #1 P0: chainSweeps (-100, 0) expires immediately').toBe(false);

        // 3. [Audit P1-1] All remaining 13 FX pools (impactRings, 10 Batch 2B/3A/3B pools, bossFlankCuePool, bossInterruptRecoilTrails):
        // pre-update() renderWorld MUST emit 0 ghost draws & 0 NaN, and update(16, 16) MUST expire invalid lifeMs/durationMs immediately!
        const ext24 = s as unknown as {
          impactRings: Array<{ active: boolean; x: number; y: number; startRadius: number; endRadius: number; color: number; alpha: number; bright: boolean; elapsedMs: number; lifeMs: number }>;
          bossFlankCuePool: Array<{ active: boolean; sx: number; sy: number; cx: number; cy: number; tx: number; ty: number; targetRadius: number; bright: boolean; elapsedMs: number; lifeMs: number }>;
          bossInterruptRecoilTrails: Array<{ active: boolean; x: number; fromY: number; toY: number; radius: number; accentHex: number; elapsedMs: number; durationMs: number }>;
          furnaceBlastFxPool: Array<{ active: boolean; x: number; y: number; radiusPx: number; stacks: number; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          resonanceCraterFxPool: Array<{ active: boolean; x: number; y: number; radiusPx: number; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          capacitorStrikeFxPool: Array<{ active: boolean; x: number; y: number; groundRadiusPx: number; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          slagMineBlastFxPool: Array<{ active: boolean; x: number; y: number; radiusPx: number; empowered: boolean; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          terminalExecutionFxPool: Array<{ active: boolean; x: number; y: number; radiusPx: number; angleRad: number; refunded: boolean; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          cinderletDetonateFxPool: Array<{ active: boolean; x: number; y: number; radiusPx: number; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          trenchSpikeFxPool: Array<{ active: boolean; x: number; y: number; radiusPx: number; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          slagContagionFxPool: Array<{ active: boolean; x: number; y: number; radiusPx: number; targetCount: number; t0x: number; t0y: number; t1x: number; t1y: number; t2x: number; t2y: number; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          shredResonanceFxPool: Array<{ active: boolean; fromX: number; fromY: number; toX: number; toY: number; shredRatio: number; bright: boolean; seed: number; remainingMs: number; lifeMs: number }>;
          emergencyBulkheadFxPool: Array<{ active: boolean; invulnTicks: number; bright: boolean; remainingMs: number; lifeMs: number }>;
        };
        const ir = ext24.impactRings[0]!;
        ir.active = true; ir.x = 270; ir.y = 400; ir.startRadius = 12; ir.endRadius = 40; ir.color = 0xfbbf24; ir.alpha = 0.9; ir.bright = true; ir.elapsedMs = 0; ir.lifeMs = 0;
        const fc = ext24.bossFlankCuePool[0]!;
        fc.active = true; fc.sx = 200; fc.sy = 260; fc.cx = 240; fc.cy = 300; fc.tx = 320; fc.ty = 360; fc.targetRadius = 16; fc.bright = true; fc.elapsedMs = 0; fc.lifeMs = Number.POSITIVE_INFINITY;
        const rt = ext24.bossInterruptRecoilTrails[0]!;
        rt.active = true; rt.x = 270; rt.fromY = 500; rt.toY = 420; rt.radius = 40; rt.accentHex = 0x7dd3fc; rt.elapsedMs = Number.NaN; rt.durationMs = 220;
        const fn = ext24.furnaceBlastFxPool[0]!;
        fn.active = true; fn.x = 270; fn.y = 400; fn.radiusPx = 48; fn.stacks = 2; fn.bright = true; fn.seed = 1; fn.remainingMs = 100; fn.lifeMs = 0;
        const rc = ext24.resonanceCraterFxPool[0]!;
        rc.active = true; rc.x = 270; rc.y = 400; rc.radiusPx = 48; rc.bright = true; rc.seed = 1; rc.remainingMs = 100; rc.lifeMs = Number.NaN;
        const cs = ext24.capacitorStrikeFxPool[0]!;
        cs.active = true; cs.x = 270; cs.y = 400; cs.groundRadiusPx = 42; cs.bright = true; cs.seed = 1; cs.remainingMs = 100; cs.lifeMs = Number.POSITIVE_INFINITY;
        const sm = ext24.slagMineBlastFxPool[0]!;
        sm.active = true; sm.x = 270; sm.y = 400; sm.radiusPx = 44; sm.empowered = true; sm.bright = true; sm.seed = 1; sm.remainingMs = 100; sm.lifeMs = 0;
        const te = ext24.terminalExecutionFxPool[0]!;
        te.active = true; te.x = 270; te.y = 400; te.radiusPx = 36; te.angleRad = 0; te.refunded = false; te.bright = true; te.seed = 1; te.remainingMs = 100; te.lifeMs = 0;
        const cd = ext24.cinderletDetonateFxPool[0]!;
        cd.active = true; cd.x = 270; cd.y = 400; cd.radiusPx = 36; cd.bright = true; cd.seed = 1; cd.remainingMs = 100; cd.lifeMs = Number.NaN;
        const ts = ext24.trenchSpikeFxPool[0]!;
        ts.active = true; ts.x = 270; ts.y = 400; ts.radiusPx = 36; ts.bright = true; ts.seed = 1; ts.remainingMs = 100; ts.lifeMs = Number.POSITIVE_INFINITY;
        const sc = ext24.slagContagionFxPool[0]!;
        sc.active = true; sc.x = 270; sc.y = 400; sc.radiusPx = 36; sc.targetCount = 1; sc.t0x = 290; sc.t0y = 420; sc.t1x = 0; sc.t1y = 0; sc.t2x = 0; sc.t2y = 0; sc.bright = true; sc.seed = 1; sc.remainingMs = 100; sc.lifeMs = 0;
        const sr = ext24.shredResonanceFxPool[0]!;
        sr.active = true; sr.fromX = 240; sr.fromY = 400; sr.toX = 300; sr.toY = 400; sr.shredRatio = 0.5; sr.bright = true; sr.seed = 1; sr.remainingMs = 100; sr.lifeMs = 0;
        const eb = ext24.emergencyBulkheadFxPool[0]!;
        eb.active = true; eb.invulnTicks = 30; eb.bright = true; eb.remainingMs = 100; eb.lifeMs = Number.POSITIVE_INFINITY;

        glFx.clear();
        s.renderWorld(1);
        expect(glFx.nanCount, 'P1-1: all 13 remaining pools emit 0 NaN pre-update()').toBe(0);
        expect(glFx.fillStyleCount - baseFillCalls, 'P1-1: all 13 invalid pools emit 0 extra fillStyle pre-update()').toBe(0);
        expect(glFx.triangles.length - baseTris, 'P1-1: all 13 invalid pools emit 0 ghost triangles pre-update()').toBe(0);

        s.update(16, 16);
        expect(ir.active, 'P1-1: impactRings lifeMs=0 expires').toBe(false);
        expect(fc.active, 'P1-1: bossFlankCuePool lifeMs=+Inf expires').toBe(false);
        expect(rt.active, 'P1-1: bossInterruptRecoilTrails elapsedMs=NaN expires').toBe(false);
        expect(fn.active, 'P1-1: furnaceBlastFxPool lifeMs=0 expires').toBe(false);
        expect(rc.active, 'P1-1: resonanceCraterFxPool lifeMs=NaN expires').toBe(false);
        expect(cs.active, 'P1-1: capacitorStrikeFxPool lifeMs=+Inf expires').toBe(false);
        expect(sm.active, 'P1-1: slagMineBlastFxPool lifeMs=0 expires').toBe(false);
        expect(te.active, 'P1-1: terminalExecutionFxPool lifeMs=0 expires').toBe(false);
        expect(cd.active, 'P1-1: cinderletDetonateFxPool lifeMs=NaN expires').toBe(false);
        expect(ts.active, 'P1-1: trenchSpikeFxPool lifeMs=+Inf expires').toBe(false);
        expect(sc.active, 'P1-1: slagContagionFxPool lifeMs=0 expires').toBe(false);
        expect(sr.active, 'P1-1: shredResonanceFxPool lifeMs=0 expires').toBe(false);
        expect(eb.active, 'P1-1: emergencyBulkheadFxPool lifeMs=+Inf expires').toBe(false);
      } finally {
        s.events.emit('shutdown');
      }
    });
  });
});
