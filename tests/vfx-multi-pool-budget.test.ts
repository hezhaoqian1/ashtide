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
  spawnImpactRing: (
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lifeMs: number,
    alpha?: number,
    bright?: boolean,
    renderColorHint?: number,
    highPriority?: boolean,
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

  // -------------------------------------------------------------------------
  // 4. Live AshtideScene Multi-Pool Congestion Wiring Integration Tests
  // -------------------------------------------------------------------------
  describe('Live AshtideScene.renderWorld multi-pool congestion wiring', () => {
    function totalTriArea(tris: readonly RecordedTri[]): number {
      let sum = 0;
      for (const t of tris) {
        sum += Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (t.y1 - t.y0)) * 0.5;
      }
      return sum;
    }

    function trisNearCenter(
      tris: readonly RecordedTri[],
      cx: number,
      cy: number,
      maxDist: number,
    ): RecordedTri[] {
      return tris.filter((t) => {
        const mx = (t.x0 + t.x1 + t.x2) / 3;
        const my = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(mx - cx, my - cy) <= maxDist;
      });
    }

    function assertAllTrisFiniteAndHighwayClipped(
      tris: readonly RecordedTri[],
      label: string,
    ): void {
      for (const t of tris) {
        expect(
          Number.isFinite(t.x0) &&
            Number.isFinite(t.y0) &&
            Number.isFinite(t.x1) &&
            Number.isFinite(t.y1) &&
            Number.isFinite(t.x2) &&
            Number.isFinite(t.y2) &&
            Number.isFinite(t.alpha),
          `${label}: all triangle coords/alpha finite`,
        ).toBe(true);
        for (const [vx, vy] of [
          [t.x0, t.y0],
          [t.x1, t.y1],
          [t.x2, t.y2],
        ] as const) {
          expect(vx, `${label}: vx >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
          expect(vx, `${label}: vx <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
          expect(vy, `${label}: vy >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
          expect(vy, `${label}: vy <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
        }
      }
    }

    function assertAllC2dOpsFiniteAndHighwayClipped(
      ops: readonly RecordedCanvasOp[],
      label: string,
    ): void {
      for (const op of ops) {
        expect(
          Number.isFinite(op.minX) &&
            Number.isFinite(op.maxX) &&
            Number.isFinite(op.minY) &&
            Number.isFinite(op.maxY) &&
            Number.isFinite(op.lineWidth) &&
            Number.isFinite(op.alpha),
          `${label}: Canvas2D op finite`,
        ).toBe(true);
        expect(op.minX, `${label}: minX >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(op.maxX, `${label}: maxX <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
        expect(op.minY, `${label}: minY >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
        expect(op.maxY, `${label}: maxY <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
      }
    }

    function seedChainSweep(
      slot: ChainSweepSlot,
      cx: number,
      cy: number,
      tier: 'single' | 'sweep' | 'collapse',
    ): void {
      slot.active = true;
      slot.tier = tier;
      slot.x = cx;
      slot.y = cy;
      slot.spanRadius = 32;
      slot.ringAlpha = 0.85;
      slot.bright = true;
      slot.pointCount = 3;
      slot.xs[0] = cx - 24;
      slot.ys[0] = cy;
      slot.xs[1] = cx;
      slot.ys[1] = cy - 12;
      slot.xs[2] = cx + 24;
      slot.ys[2] = cy;
      slot.elapsedMs = 20;
      slot.lifeMs = 260;
    }

    it('preserves 100% bit-identical sparse parity (<= 8 active FX across all 6 pools) on WebGL and Canvas2D', () => {
      // Compare a single ring rendered alone (count = 1) vs the exact same ring rendered alongside
      // 7 other valid FX across the other 5 pools (count = 8 === TRANSIENT_FX_CONGESTION_START).
      for (const useCanvas2D of [false, true]) {
        const { s, worldGfx, fxGfx } = createSceneHarness(useCanvas2D);
        try {
          // Capture empty baseline (note: aim reticle is drawn AFTER transient FX at y=760 on fxGfx)
          worldGfx.clear();
          fxGfx.clear();
          s.renderWorld(1);
          expect(s.countActiveTransientFx()).toBe(0);
          expect(s.getTransientFxCongestionProfile()).toEqual({
            congestionT: 0,
            strokeWidthScale: 1,
            secondaryDetailScale: 1,
            routineRingCap: TRANSIENT_FX_BASE_ROUTINE_RING_CAP,
          });

          // 1 active impactRing alone at (160, 220)
          const r0 = s.impactRings[0]!;
          r0.active = true;
          r0.x = 160;
          r0.y = 220;
          r0.startRadius = 10;
          r0.endRadius = 30;
          r0.color = 0xfbbf24;
          r0.alpha = 0.85;
          r0.bright = true;
          r0.highPriority = false;
          r0.elapsedMs = 20;
          r0.lifeMs = 200;

          // Render ring in isolation first, then with 7 additional FX at far coords
          worldGfx.clear();
          fxGfx.clear();
          s.renderWorld(1);
          expect(s.countActiveTransientFx()).toBe(1);
          const singleRingTris = useCanvas2D
            ? []
            : trisNearCenter((fxGfx as WebGLRecordingGraphics).triangles, 160, 220, 40).map(
                ({ order: _order, ...rest }) => rest,
              );
          const singleRingOps = useCanvas2D
            ? (fxGfx as Canvas2DRecordingGraphics).ops
                .filter((op) => Math.hypot(op.cx - 160, op.cy - 220) <= 40)
                .map(({ order: _order, ...rest }) => rest)
            : [];

          // Now add 7 more valid FX across all 6 pools (total = 8 === TRANSIENT_FX_CONGESTION_START)
          const r1 = s.impactRings[1]!;
          r1.active = true; r1.x = 360; r1.y = 220; r1.startRadius = 10; r1.endRadius = 28;
          r1.color = 0xf8fafc; r1.alpha = 0.7; r1.bright = true; r1.highPriority = false; r1.elapsedMs = 30; r1.lifeMs = 200;

          seedChainSweep(s.chainSweeps[0]!, 340, 340, 'collapse');

          const arc0 = s.arcChainFxPool[0]!;
          arc0.active = true; arc0.fromX = 280; arc0.fromY = 440; arc0.toX = 390; arc0.toY = 460;
          arc0.viaPylon = false; arc0.bright = true; arc0.seed = 11; arc0.remainingMs = 120; arc0.lifeMs = 160;
          const arc1 = s.arcChainFxPool[1]!;
          arc1.active = true; arc1.fromX = 280; arc1.fromY = 480; arc1.toX = 390; arc1.toY = 500;
          arc1.viaPylon = true; arc1.bright = true; arc1.seed = 12; arc1.remainingMs = 100; arc1.lifeMs = 160;

          const ok0 = s.overkillRingFxPool[0]!;
          ok0.active = true; ok0.x = 350; ok0.y = 560; ok0.radius = 48; ok0.angle = Number.NaN;
          ok0.bright = true; ok0.remainingMs = 140; ok0.lifeMs = 180;

          const emb0 = s.emberBurstFxPool[0]!;
          emb0.active = true; emb0.x = 220; emb0.y = 560; emb0.radius = 44; emb0.charges = 3;
          emb0.bright = true; emb0.seed = 21; emb0.remainingMs = 160; emb0.lifeMs = 200;

          const fa0 = s.fuelAirFxPool[0]!;
          fa0.active = true; fa0.x = 270; fa0.y = 650; fa0.radiusPx = 56;
          fa0.bright = true; fa0.seed = 31; fa0.remainingMs = 280; fa0.lifeMs = 360;

          expect(s.countActiveTransientFx()).toBe(8);
          worldGfx.clear();
          fxGfx.clear();
          s.renderWorld(1);

          const prof = s.getTransientFxCongestionProfile();
          expect(prof.congestionT).toBe(0);
          expect(prof.strokeWidthScale).toBe(1);
          expect(prof.secondaryDetailScale).toBe(1);
          expect(prof.routineRingCap).toBe(24);

          if (!useCanvas2D) {
            const glFx = fxGfx as WebGLRecordingGraphics;
            expect(glFx.strokePathCount).toBe(0);
            expect(glFx.fillPathCount).toBe(0);
            expect(glFx.nanCount).toBe(0);
            const eightFxRingTris = trisNearCenter(
              glFx.triangles,
              160,
              220,
              40,
            ).map(({ order: _order, ...rest }) => rest);
            expect(eightFxRingTris.length).toBeGreaterThan(0);
            expect(eightFxRingTris).toEqual(singleRingTris);
          } else {
            const c2dFx = fxGfx as Canvas2DRecordingGraphics;
            const eightFxRingOps = c2dFx.ops
              .filter((op) => Math.hypot(op.cx - 160, op.cy - 220) <= 40)
              .map(({ order: _order, ...rest }) => rest);
            expect(eightFxRingOps.length).toBeGreaterThan(0);
            expect(eightFxRingOps).toEqual(singleRingOps);
          }
        } finally {
          s.events.emit('shutdown');
        }
      }
    });

    it('caps routine impactRings strictly to 12 freshest under peak congestion, preserves 100% of highPriority rings unslimmed, and maintains exact 1:1 Pass 1 backing / Pass 2 foreground parity', () => {
      for (const useCanvas2D of [false, true]) {
        for (const priorOverlay of [false, true]) {
          // Test BOTH forward and reverse age ordering + dynamic > 24 pool length (28 slots: 4 old highPriority + 24 routine)
          for (const reverseAges of [false, true]) {
            const { s, worldGfx, fxGfx } = createSceneHarness(useCanvas2D);
            try {
              // Capture empty baseline before seeding
              worldGfx.clear();
              fxGfx.clear();
              s.renderWorld(1);
              const baseWorldTris = useCanvas2D ? 0 : (worldGfx as WebGLRecordingGraphics).triangles.length;

              // Optionally trigger hasPriorWorldFxOverlay via a single non-counted blastBand at the top edge
              // (so Pass 1 dark backings draw onto fxGfx instead of worldGfx)
              if (priorOverlay) {
                const b = s.blastBands[0] as unknown as {
                  active: boolean; leftX: number; rightX: number; startY: number; endY: number; elapsedMs: number; lifeMs: number; bright: boolean;
                };
                b.active = true;
                b.leftX = ROAD_LEFT;
                b.rightX = ROAD_RIGHT;
                b.startY = TOP_ENGAGE_Y + 2;
                b.endY = TOP_ENGAGE_Y + 6;
                b.elapsedMs = 10;
                b.lifeMs = 200;
                b.bright = true;
              }

              // Expand pool beyond 24 (28 slots total) to exercise dynamic impactRingDrawMask growth
              while (s.impactRings.length < 28) {
                s.impactRings.push({
                  active: false,
                  x: 0,
                  y: 0,
                  startRadius: 8,
                  endRadius: 20,
                  color: 0xfbbf24,
                  alpha: 0.85,
                  bright: true,
                  highPriority: false,
                  elapsedMs: 0,
                  lifeMs: 200,
                });
              }

              // 4 OLD highPriority (Boss) rings placed on row y = 190 (elapsedMs = 170/200 -> progress 0.85)
              const hpCenters: Array<readonly [number, number]> = [
                [120, 190],
                [220, 190],
                [320, 190],
                [420, 190],
              ];
              for (let h = 0; h < 4; h += 1) {
                const ring = s.impactRings[h]!;
                ring.active = true;
                ring.x = hpCenters[h]![0];
                ring.y = hpCenters[h]![1];
                ring.startRadius = 10;
                ring.endRadius = 16;
                ring.color = 0x7dd3fc;
                ring.alpha = 0.9;
                ring.bright = true;
                ring.highPriority = true;
                ring.elapsedMs = 170;
                ring.lifeMs = 200;
              }

              // 24 routine rings laid out on a non-overlapping 4x6 grid inside the highway
              const routineMeta: Array<{ idx: number; cx: number; cy: number; elapsedMs: number; isFresh: boolean }> = [];
              for (let k = 0; k < 24; k += 1) {
                const slotIdx = 4 + k;
                const col = k % 4;
                const row = Math.floor(k / 4);
                const cx = 120 + col * 100;
                const cy = 260 + row * 72;
                const ageRank = reverseAges ? 23 - k : k; // 0..11 are freshest, 12..23 are oldest
                const elapsedMs = 4 + ageRank * 7; // 4ms .. 165ms (< 200ms)
                const ring = s.impactRings[slotIdx]!;
                ring.active = true;
                ring.x = cx;
                ring.y = cy;
                ring.startRadius = 10;
                ring.endRadius = 16;
                ring.color = 0xfbbf24;
                ring.alpha = 0.85;
                ring.bright = true;
                ring.highPriority = false;
                ring.elapsedMs = elapsedMs;
                ring.lifeMs = 200;
                routineMeta.push({ idx: slotIdx, cx, cy, elapsedMs, isFresh: ageRank < 12 });
              }

              expect(s.countActiveTransientFx()).toBe(28);
              worldGfx.clear();
              fxGfx.clear();
              s.renderWorld(1);

              const prof = s.getTransientFxCongestionProfile();
              expect(prof.congestionT).toBe(1);
              expect(prof.strokeWidthScale).toBeCloseTo(TRANSIENT_FX_MIN_STROKE_WIDTH_SCALE, 6);
              expect(prof.secondaryDetailScale).toBeCloseTo(TRANSIENT_FX_MIN_SECONDARY_DETAIL_SCALE, 6);
              expect(prof.routineRingCap).toBe(TRANSIENT_FX_MIN_ROUTINE_RING_CAP);

              if (!useCanvas2D) {
                const glWorld = worldGfx as WebGLRecordingGraphics;
                const glFx = fxGfx as WebGLRecordingGraphics;
                expect(glFx.strokePathCount).toBe(0);
                expect(glFx.fillPathCount).toBe(0);
                expect(glFx.nanCount).toBe(0);
                expect(glWorld.nanCount).toBe(0);

                // Collect ring triangles strictly in the ring band (150 <= y < 700, excluding top-edge blastBand at y=66..70 & aim reticle at y=760)
                const fxRingBandTris = glFx.triangles.filter((t) => {
                  const my = (t.y0 + t.y1 + t.y2) / 3;
                  return my >= 150 && my < 700;
                });
                const ringBackTris = priorOverlay
                  ? fxRingBandTris.filter((t) => t.color === 0x0d1015)
                  : glWorld.triangles.slice(baseWorldTris).filter((t) => t.color === 0x0d1015);
                const ringFgTris = fxRingBandTris.filter(
                  (t) => t.color !== 0x0d1015 && (t.color === 0x7dd3fc || t.color === 0xfbbf24),
                );

                assertAllTrisFiniteAndHighwayClipped(ringBackTris, 'WebGL peak congestion Pass 1 backings');
                assertAllTrisFiniteAndHighwayClipped(ringFgTris, 'WebGL peak congestion Pass 2 foregrounds');

                // Each 14-seg ring = 28 triangles. Exact 16 drawn rings (4 highPriority + 12 freshest routine)
                expect(ringBackTris.length, 'Pass 1 dark backing count === 16 rings (28 tris each)').toBe(16 * 28);
                expect(ringFgTris.length, 'Pass 2 bright foreground count === 16 rings (28 tris each)').toBe(16 * 28);

                // Strict painter's order when both on fxGfx: ALL Pass 1 backings precede ALL Pass 2 foregrounds
                if (priorOverlay) {
                  const maxBackOrder = Math.max(...ringBackTris.map((t) => t.order));
                  const minFgOrder = Math.min(...ringFgTris.map((t) => t.order));
                  expect(maxBackOrder).toBeLessThan(minFgOrder);
                }

                // Verify ALL 4 highPriority rings present with EXACT unslimmed baseRingWidth!
                const hpT = 170 / 200;
                const expectedHpW = 3.5 * (1 - hpT) + 1; // 1.525px (unslimmed! if slimmed would be 1.2px)
                for (const [hx, hy] of hpCenters) {
                  const backHere = trisNearCenter(ringBackTris, hx, hy, 26);
                  const fgHere = trisNearCenter(ringFgTris, hx, hy, 26);
                  expect(backHere.length, `highPriority (${hx},${hy}) has Pass 1 backing`).toBe(28);
                  expect(fgHere.length, `highPriority (${hx},${hy}) has Pass 2 foreground`).toBe(28);
                  expect(measureAnnularRingThickness(fgHere, hx, hy)).toBeCloseTo(expectedHpW, 2);
                  expect(measureAnnularRingThickness(backHere, hx, hy)).toBeCloseTo(expectedHpW + 2.0, 2);
                }

                // Verify EXACTLY the 12 freshest routine rings are drawn (slimmed by 0.68x) and the 12 oldest are DROPPED (0 backing, 0 fg)!
                let keptRoutineCount = 0;
                let droppedRoutineCount = 0;
                for (const rm of routineMeta) {
                  const backHere = trisNearCenter(ringBackTris, rm.cx, rm.cy, 26);
                  const fgHere = trisNearCenter(ringFgTris, rm.cx, rm.cy, 26);
                  if (rm.isFresh) {
                    keptRoutineCount += 1;
                    expect(backHere.length, `fresh routine (${rm.cx},${rm.cy}) has Pass 1 backing`).toBe(28);
                    expect(fgHere.length, `fresh routine (${rm.cx},${rm.cy}) has Pass 2 foreground`).toBe(28);
                    const rt = rm.elapsedMs / 200;
                    const baseW = 3.5 * (1 - rt) + 1;
                    const expectedSlimW = resolveTransientFxStrokeWidth(baseW, 0.68);
                    expect(expectedSlimW).toBeLessThan(baseW);
                    expect(measureAnnularRingThickness(fgHere, rm.cx, rm.cy)).toBeCloseTo(expectedSlimW, 2);
                    expect(measureAnnularRingThickness(backHere, rm.cx, rm.cy)).toBeCloseTo(expectedSlimW + 2.0, 2);
                  } else {
                    droppedRoutineCount += 1;
                    expect(backHere.length, `dropped routine (${rm.cx},${rm.cy}) emits 0 Pass 1 orphan backing`).toBe(0);
                    expect(fgHere.length, `dropped routine (${rm.cx},${rm.cy}) emits 0 Pass 2 foreground`).toBe(0);
                  }
                }
                expect(keptRoutineCount).toBe(12);
                expect(droppedRoutineCount).toBe(12);
              } else {
                const c2dFx = fxGfx as Canvas2DRecordingGraphics;
                const strokeOps = c2dFx.ops.filter(
                  (op) => op.kind === 'strokePath' && op.cy >= 150 && op.cy < 700,
                );
                const backOps = strokeOps.filter((op) => op.color === 0x0d1015);
                const fgOps = strokeOps.filter((op) => op.color === 0x7dd3fc || op.color === 0xfbbf24);
                assertAllC2dOpsFiniteAndHighwayClipped(backOps, 'Canvas2D peak congestion Pass 1');
                assertAllC2dOpsFiniteAndHighwayClipped(fgOps, 'Canvas2D peak congestion Pass 2');
                expect(backOps.length, 'Canvas2D Pass 1 backing count === 16').toBe(16);
                expect(fgOps.length, 'Canvas2D Pass 2 foreground count === 16').toBe(16);
                expect(Math.max(...backOps.map((o) => o.order))).toBeLessThan(
                  Math.min(...fgOps.map((o) => o.order)),
                );

                // Verify highPriority unslimmed & fresh routine slimmed on Canvas2D too
                const hpT = 170 / 200;
                const expectedHpW = 3.5 * (1 - hpT) + 1;
                for (const [hx, hy] of hpCenters) {
                  const fgOp = fgOps.find((o) => Math.hypot(o.cx - hx, o.cy - hy) <= 26);
                  const backOp = backOps.find((o) => Math.hypot(o.cx - hx, o.cy - hy) <= 26);
                  expect(fgOp).toBeDefined();
                  expect(backOp).toBeDefined();
                  expect(fgOp!.lineWidth).toBeCloseTo(expectedHpW, 4);
                  expect(backOp!.lineWidth).toBeCloseTo(expectedHpW + 2.0, 4);
                }
                for (const rm of routineMeta) {
                  const fgOp = fgOps.find((o) => Math.hypot(o.cx - rm.cx, o.cy - rm.cy) <= 26);
                  const backOp = backOps.find((o) => Math.hypot(o.cx - rm.cx, o.cy - rm.cy) <= 26);
                  if (rm.isFresh) {
                    const baseW = 3.5 * (1 - rm.elapsedMs / 200) + 1;
                    const expectedSlimW = resolveTransientFxStrokeWidth(baseW, 0.68);
                    expect(fgOp).toBeDefined();
                    expect(backOp).toBeDefined();
                    expect(fgOp!.lineWidth).toBeCloseTo(expectedSlimW, 4);
                    expect(backOp!.lineWidth).toBeCloseTo(expectedSlimW + 2.0, 4);
                  } else {
                    expect(fgOp).toBeUndefined();
                    expect(backOp).toBeUndefined();
                  }
                }
              }
            } finally {
              s.events.emit('shutdown');
            }
          }
        }
      }
    });

    it('slims chainSweeps, overkillRingFxPool, emberBurstFxPool, arcChainFxPool, and fuelAirFxPool geometry cleanly under peak multi-pool congestion on both WebGL and Canvas2D with 0 NaN and strict highway clipping', () => {
      type PoolKey = 'chainSweep' | 'overkill' | 'ember' | 'arcChain' | 'fuelAir';
      const targetCx = 270;
      const targetCy = 460;

      const seedTargetFx = (s: SceneInternals, key: PoolKey): void => {
        if (key === 'chainSweep') {
          seedChainSweep(s.chainSweeps[0]!, targetCx, targetCy, 'collapse');
        } else if (key === 'overkill') {
          const e = s.overkillRingFxPool[0]!;
          e.active = true; e.x = targetCx; e.y = targetCy; e.radius = 60; e.angle = -Math.PI * 0.5;
          e.bright = true; e.remainingMs = 160; e.lifeMs = 180;
        } else if (key === 'ember') {
          const e = s.emberBurstFxPool[0]!;
          e.active = true; e.x = targetCx; e.y = targetCy; e.radius = 56; e.charges = 4;
          e.bright = true; e.seed = 41; e.remainingMs = 180; e.lifeMs = 200;
        } else if (key === 'arcChain') {
          const e = s.arcChainFxPool[0]!;
          e.active = true; e.fromX = targetCx - 60; e.fromY = targetCy; e.toX = targetCx + 60; e.toY = targetCy;
          e.viaPylon = false; e.bright = true; e.seed = 42; e.remainingMs = 140; e.lifeMs = 160;
        } else {
          const e = s.fuelAirFxPool[0]!;
          e.active = true; e.x = targetCx; e.y = targetCy; e.radiusPx = 68;
          e.bright = true; e.seed = 43; e.remainingMs = 300; e.lifeMs = 360;
        }
      };

      // Seed 24 filler FX in the upper highway band (y <= 240) far away from targetCy = 460
      const seedUpperBandCongestion = (s: SceneInternals): void => {
        for (let i = 0; i < 16; i += 1) {
          const r = s.impactRings[i]!;
          r.active = true;
          r.x = 120 + (i % 8) * 42;
          r.y = 165 + Math.floor(i / 8) * 36;
          r.startRadius = 6;
          r.endRadius = 14;
          r.color = 0xfbbf24;
          r.alpha = 0.7;
          r.bright = true;
          r.highPriority = false;
          r.elapsedMs = 10 + i * 4;
          r.lifeMs = 200;
        }
        for (let i = 1; i <= 8; i += 1) {
          const a = s.arcChainFxPool[i]!;
          a.active = true;
          a.fromX = 120 + i * 24;
          a.fromY = 175;
          a.toX = 145 + i * 24;
          a.toY = 215;
          a.viaPylon = false;
          a.bright = true;
          a.seed = 100 + i;
          a.remainingMs = 110;
          a.lifeMs = 160;
        }
      };

      for (const useCanvas2D of [false, true]) {
        for (const poolKey of ['chainSweep', 'overkill', 'ember', 'arcChain', 'fuelAir'] as const) {
          const { s, fxGfx } = createSceneHarness(useCanvas2D);
          try {
            // 1. Sparse render (count = 1 -> congestionT = 0)
            seedTargetFx(s, poolKey);
            expect(s.countActiveTransientFx()).toBe(1);
            fxGfx.clear();
            s.renderWorld(1);
            expect(s.getTransientFxCongestionProfile().congestionT).toBe(0);

            const sparseTris = useCanvas2D
              ? []
              : trisNearCenter((fxGfx as WebGLRecordingGraphics).triangles, targetCx, targetCy, 95);
            const sparseOps = useCanvas2D
              ? (fxGfx as Canvas2DRecordingGraphics).ops.filter(
                  (op) => op.maxY >= targetCy - 95 && op.minY <= targetCy + 95,
                )
              : [];

            // 2. Peak congestion render (count = 25 >= 24 -> congestionT = 1, 0.68x / 0.50x)
            seedUpperBandCongestion(s);
            expect(s.countActiveTransientFx()).toBe(25);
            fxGfx.clear();
            s.renderWorld(1);
            const prof = s.getTransientFxCongestionProfile();
            expect(prof.congestionT).toBe(1);
            expect(prof.strokeWidthScale).toBeCloseTo(0.68, 6);
            expect(prof.secondaryDetailScale).toBeCloseTo(0.5, 6);

            if (!useCanvas2D) {
              const glFx = fxGfx as WebGLRecordingGraphics;
              expect(glFx.strokePathCount, `WebGL ${poolKey}: 0 strokePath`).toBe(0);
              expect(glFx.fillPathCount, `WebGL ${poolKey}: 0 fillPath`).toBe(0);
              expect(glFx.nanCount, `WebGL ${poolKey}: 0 NaN`).toBe(0);
              const congTris = trisNearCenter(glFx.triangles, targetCx, targetCy, 95);
              expect(sparseTris.length, `WebGL ${poolKey}: sparse non-empty`).toBeGreaterThan(0);
              expect(congTris.length, `WebGL ${poolKey}: congested non-empty`).toBeGreaterThan(0);
              assertAllTrisFiniteAndHighwayClipped(congTris, `WebGL ${poolKey} congested`);

              if (poolKey === 'ember' || poolKey === 'fuelAir') {
                expect(
                  congTris.length,
                  `WebGL ${poolKey}: secondaryDetailScale=0.5 emits strictly fewer triangles (${congTris.length} < ${sparseTris.length})`,
                ).toBeLessThan(sparseTris.length);
              }
              expect(
                totalTriArea(congTris),
                `WebGL ${poolKey}: congested geometry area slims cleanly vs sparse`,
              ).toBeLessThan(totalTriArea(sparseTris) * 0.96);
            } else {
              const c2dFx = fxGfx as Canvas2DRecordingGraphics;
              const congOps = c2dFx.ops.filter(
                (op) => op.maxY >= targetCy - 95 && op.minY <= targetCy + 95,
              );
              expect(sparseOps.length, `Canvas2D ${poolKey}: sparse non-empty`).toBeGreaterThan(0);
              expect(congOps.length, `Canvas2D ${poolKey}: congested non-empty`).toBeGreaterThan(0);
              assertAllC2dOpsFiniteAndHighwayClipped(congOps, `Canvas2D ${poolKey} congested`);

              const strokeSum = (ops: readonly RecordedCanvasOp[]): number =>
                ops.reduce((acc, op) => acc + (op.kind === 'strokePath' ? op.lineWidth : 0), 0);
              const boxArea = (ops: readonly RecordedCanvasOp[]): number =>
                ops.reduce((acc, op) => acc + Math.max(0, op.maxX - op.minX) * Math.max(0, op.maxY - op.minY), 0);

              if (poolKey === 'ember') {
                expect(congOps.length, 'Canvas2D ember: fewer shrapnel ops').toBeLessThan(sparseOps.length);
              }
              if (strokeSum(sparseOps) > 0) {
                expect(
                  strokeSum(congOps),
                  `Canvas2D ${poolKey}: strokePath lineWidth sum slims under congestion`,
                ).toBeLessThan(strokeSum(sparseOps));
              } else {
                expect(
                  boxArea(congOps),
                  `Canvas2D ${poolKey}: filled primitive area slims under congestion`,
                ).toBeLessThan(boxArea(sparseOps));
              }
            }
          } finally {
            s.events.emit('shutdown');
          }
        }
      }
    });

    it('never lets invalid/corrupted/expired slots inflate congestion count across all 6 pools, protects highPriority rings from routine eviction, and resets congestion scratch cleanly', () => {
      const { s, worldGfx, fxGfx } = createSceneHarness(false);
      const glFx = fxGfx as WebGLRecordingGraphics;
      try {
        // 1. Seed 4 valid active FX across 4 pools (count = 4 <= 8 -> sparse 1.0x)
        const r0 = s.impactRings[0]!;
        r0.active = true; r0.x = 170; r0.y = 300; r0.startRadius = 10; r0.endRadius = 32;
        r0.color = 0xfbbf24; r0.alpha = 0.85; r0.bright = true; r0.highPriority = false; r0.elapsedMs = 20; r0.lifeMs = 200;

        seedChainSweep(s.chainSweeps[0]!, 340, 300, 'collapse');

        const emb0 = s.emberBurstFxPool[0]!;
        emb0.active = true; emb0.x = 220; emb0.y = 480; emb0.radius = 52; emb0.charges = 4;
        emb0.bright = true; emb0.seed = 51; emb0.remainingMs = 150; emb0.lifeMs = 200;

        const fa0 = s.fuelAirFxPool[0]!;
        fa0.active = true; fa0.x = 340; fa0.y = 540; fa0.radiusPx = 64;
        fa0.bright = true; fa0.seed = 52; fa0.remainingMs = 260; fa0.lifeMs = 360;

        expect(s.countActiveTransientFx()).toBe(4);
        worldGfx.clear();
        glFx.clear();
        s.renderWorld(1);
        const cleanTris = glFx.triangles.slice();
        const cleanWorldTris = (worldGfx as WebGLRecordingGraphics).triangles.slice();
        const cleanFillStyles = glFx.fillStyleCount;

        // 2. Now pollute 23+ OTHER slots across ALL 6 pools with NaN / <=0 / +Infinity / expired / NaN-coord / NaN-alpha values
        const badRings: Array<[number, number, number, number]> = [
          [Number.NaN, 200, 270, 0.85],
          [-5, 200, 270, 0.85],
          [200, 200, 270, 0.85],
          [250, 200, 270, 0.85],
          [10, 0, 270, 0.85],
          [10, -10, 270, 0.85],
          [10, Number.NaN, 270, 0.85],
          [10, Number.POSITIVE_INFINITY, 270, 0.85],
          [10, 200, Number.NaN, 0.85],
          [10, 200, 270, Number.NaN],
        ];
        for (let i = 0; i < badRings.length; i += 1) {
          const r = s.impactRings[1 + i]!;
          r.active = true;
          r.x = badRings[i]![2];
          r.y = 360;
          r.startRadius = 8;
          r.endRadius = 30;
          r.color = 0xfbbf24;
          r.alpha = badRings[i]![3];
          r.bright = true;
          r.highPriority = false;
          r.elapsedMs = badRings[i]![0];
          r.lifeMs = badRings[i]![1];
        }
        // Invalid chainSweeps
        const cs1 = s.chainSweeps[1]!;
        seedChainSweep(cs1, 270, 360, 'sweep'); cs1.elapsedMs = Number.NaN;
        const cs2 = s.chainSweeps[2]!;
        seedChainSweep(cs2, 270, 360, 'sweep'); cs2.elapsedMs = cs2.lifeMs;
        const cs3 = s.chainSweeps[3]!;
        seedChainSweep(cs3, 270, 360, 'sweep'); cs3.lifeMs = 0;
        const cs4 = s.chainSweeps[4]!;
        seedChainSweep(cs4, 270, 360, 'sweep'); cs4.spanRadius = Number.NaN;
        // Invalid arcChainFxPool
        for (let i = 0; i < 4; i += 1) {
          const a = s.arcChainFxPool[i]!;
          a.active = true; a.fromX = 180; a.fromY = 300; a.toX = 320; a.toY = 320;
          a.bright = true; a.seed = i;
          a.remainingMs = i === 0 ? 0 : i === 1 ? -10 : i === 2 ? Number.NaN : Number.POSITIVE_INFINITY;
          a.lifeMs = i === 3 ? Number.NaN : 160;
        }
        // Invalid overkillRingFxPool
        for (let i = 0; i < 3; i += 1) {
          const o = s.overkillRingFxPool[i]!;
          o.active = true; o.x = 270; o.y = 360; o.radius = 48; o.angle = Number.NaN; o.bright = true;
          o.remainingMs = i === 0 ? 0 : 100;
          o.lifeMs = i === 1 ? 0 : i === 2 ? Number.POSITIVE_INFINITY : 180;
        }
        // Invalid emberBurstFxPool
        const eb1 = s.emberBurstFxPool[1]!;
        eb1.active = true; eb1.x = 270; eb1.y = 360; eb1.radius = 48; eb1.charges = 2; eb1.bright = true;
        eb1.remainingMs = Number.NaN; eb1.lifeMs = 200;
        const eb2 = s.emberBurstFxPool[2]!;
        eb2.active = true; eb2.x = 270; eb2.y = 360; eb2.radius = 48; eb2.charges = 2; eb2.bright = true;
        eb2.remainingMs = 100; eb2.lifeMs = -5;
        // Invalid fuelAirFxPool
        const fa1 = s.fuelAirFxPool[1]!;
        fa1.active = true; fa1.x = 270; fa1.y = 360; fa1.radiusPx = 60; fa1.bright = true;
        fa1.remainingMs = -1; fa1.lifeMs = 300;
        const fa2 = s.fuelAirFxPool[2]!;
        fa2.active = true; fa2.x = 270; fa2.y = 360; fa2.radiusPx = 60; fa2.bright = true;
        fa2.remainingMs = Number.POSITIVE_INFINITY; fa2.lifeMs = 300;

        // Despite 4 valid + 22 invalid = 26 active flags, congestion MUST stay strictly at count = 4 (sparse 1.0x)!
        expect(s.countActiveTransientFx()).toBe(4);
        worldGfx.clear();
        glFx.clear();
        s.renderWorld(1);

        expect(s.getTransientFxCongestionProfile()).toEqual({
          congestionT: 0,
          strokeWidthScale: 1,
          secondaryDetailScale: 1,
          routineRingCap: TRANSIENT_FX_BASE_ROUTINE_RING_CAP,
        });
        expect(glFx.nanCount).toBe(0);
        expect(glFx.fillStyleCount).toBe(cleanFillStyles);
        expect(glFx.triangles).toEqual(cleanTris);
        expect((worldGfx as WebGLRecordingGraphics).triangles).toEqual(cleanWorldTris);

        // 3. Verify spawnImpactRing protects highPriority rings from routine eviction when pool is physically full
        clearAllPools(s);
        s.spawnImpactRing(270, 220, 20, 96, 0x7dd3fc, 260, 0.9, true, 0x7dd3fc, true);
        expect(s.impactRings.filter((r) => r.active && r.highPriority)).toHaveLength(1);
        for (let k = 0; k < 40; k += 1) {
          s.spawnImpactRing(140 + (k % 6) * 40, 320 + (k % 4) * 40, 8, 30, 0xfbbf24, 180, 0.72, true, 0, false);
        }
        const survivingHp = s.impactRings.filter((r) => r.active && r.highPriority);
        expect(survivingHp).toHaveLength(1);
        expect(survivingHp[0]!.x).toBe(270);
        expect(survivingHp[0]!.y).toBe(220);

        // 4. Verify midpoint ramp (16 active FX -> congestionT = 0.5, strokeWidthScale = 0.84, secondaryDetailScale = 0.75, routineRingCap = 18)
        clearAllPools(s);
        for (let k = 0; k < 16; k += 1) {
          const r = s.impactRings[k]!;
          r.active = true;
          r.x = 120 + (k % 4) * 100;
          r.y = 220 + Math.floor(k / 4) * 90;
          r.startRadius = 10;
          r.endRadius = 20;
          r.color = 0xfbbf24;
          r.alpha = 0.85;
          r.bright = true;
          r.highPriority = false;
          r.elapsedMs = 20;
          r.lifeMs = 200;
        }
        expect(s.countActiveTransientFx()).toBe(16);
        glFx.clear();
        s.renderWorld(1);
        const midProf = s.getTransientFxCongestionProfile();
        expect(midProf.congestionT).toBeCloseTo(0.5, 6);
        expect(midProf.strokeWidthScale).toBeCloseTo(0.84, 6);
        expect(midProf.secondaryDetailScale).toBeCloseTo(0.75, 6);
        expect(midProf.routineRingCap).toBe(18);

        // 5. Verify renderWorld congestion followed by resetTransientWorldFxPools clears profile & highPriority
        for (let k = 16; k < 24; k += 1) {
          const r = s.impactRings[k]!;
          r.active = true;
          r.x = 120 + (k % 4) * 100;
          r.y = 580;
          r.startRadius = 10;
          r.endRadius = 20;
          r.color = 0xfbbf24;
          r.alpha = 0.85;
          r.bright = true;
          r.highPriority = k === 23;
          r.elapsedMs = 20;
          r.lifeMs = 200;
        }
        glFx.clear();
        s.renderWorld(1);
        expect(s.getTransientFxCongestionProfile().congestionT).toBe(1);
        s.resetTransientWorldFxPools();
        expect(s.countActiveTransientFx()).toBe(0);
        expect(s.impactRings.some((r) => r.highPriority)).toBe(false);
        expect(s.getTransientFxCongestionProfile()).toEqual({
          congestionT: 0,
          strokeWidthScale: 1,
          secondaryDetailScale: 1,
          routineRingCap: TRANSIENT_FX_BASE_ROUTINE_RING_CAP,
        });

        // 6. [Section B Audit P1-1, P2-1, P2-2] Throttled !bright anti-strobe cap <= 2 with priority-aware eviction,
        // geometry-invalid expansion pool exclusion in countActiveTransientFx, and shutdown() profile reset!
        // P1-1a: 3 throttled highPriority rings in one tick (e.g., Coolant Backwash counterplayBreak) MUST cap strictly at 2!
        clearAllPools(s);
        s.spawnImpactRing(270, 200, 12, 48, 0xd4a56a, 240, 0.15, false, 0, true);
        s.spawnImpactRing(270, 800, 14, 52, 0xd4a56a, 240, 0.15, false, 0, true);
        s.spawnImpactRing(270, 800, 18, 66, 0xd4a56a, 240, 0.15, false, 0, true);
        const throttledAfter3Hp = s.impactRings.filter((r) => r.active && r.bright === false);
        expect(throttledAfter3Hp, 'P1-1a: 3 throttled highPriority rings cap strictly at MAX_CONCURRENT_THROTTLED_FX_SLOTS=2').toHaveLength(2);
        expect(throttledAfter3Hp.every((r) => r.highPriority === true)).toBe(true);

        // P1-1b: Incoming routine throttled rings MUST NOT evict highPriority throttled rings NOR exceed cap 2
        s.spawnImpactRing(140, 320, 8, 28, 0xd4a56a, 240, 0.15, false, 0, false);
        s.spawnImpactRing(380, 320, 8, 28, 0xd4a56a, 240, 0.15, false, 0, false);
        const throttledAfterRoutine = s.impactRings.filter((r) => r.active && r.bright === false);
        expect(throttledAfterRoutine, 'P1-1b: routine throttled rings never push active throttled past 2').toHaveLength(2);
        expect(throttledAfterRoutine.every((r) => r.highPriority === true), 'P1-1b: both highPriority throttled rings survive routine spam').toBe(true);

        // P1-1c: 1 routine throttled + 1 highPriority throttled + 1 new highPriority throttled -> evicts routine, keeps BOTH highPriority (cap=2)
        clearAllPools(s);
        s.spawnImpactRing(140, 320, 8, 28, 0xd4a56a, 240, 0.15, false, 0, false);
        s.spawnImpactRing(270, 220, 14, 52, 0xd4a56a, 240, 0.15, false, 0, true);
        s.spawnImpactRing(270, 760, 16, 56, 0xd4a56a, 240, 0.15, false, 0, true);
        const throttledPriorityMix = s.impactRings.filter((r) => r.active && r.bright === false);
        expect(throttledPriorityMix, 'P1-1c: mixed throttled cap stays strictly 2').toHaveLength(2);
        expect(throttledPriorityMix.every((r) => r.highPriority === true), 'P1-1c: incoming highPriority evicts routine slot before existing highPriority').toBe(true);

        // P2-1: Geometry-invalid expansion slots (NaN coords / radius <= 0) must NOT inflate countActiveTransientFx()
        clearAllPools(s);
        const badArc = s.arcChainFxPool[0]!;
        badArc.active = true; badArc.fromX = Number.NaN; badArc.fromY = 200; badArc.toX = 300; badArc.toY = 250;
        badArc.remainingMs = 150; badArc.lifeMs = 200;
        const badOk = s.overkillRingFxPool[0]!;
        badOk.active = true; badOk.x = 200; badOk.y = 300; badOk.radius = 0; badOk.remainingMs = 150; badOk.lifeMs = 200;
        const badEm = s.emberBurstFxPool[0]!;
        badEm.active = true; badEm.x = 220; badEm.y = 320; badEm.radius = -4; badEm.remainingMs = 150; badEm.lifeMs = 200;
        const badFa = s.fuelAirFxPool[0]!;
        badFa.active = true; badFa.x = 240; badFa.y = Number.NaN; badFa.radiusPx = 40; badFa.remainingMs = 150; badFa.lifeMs = 200;
        const badFa2 = s.fuelAirFxPool[1]!;
        badFa2.active = true; badFa2.x = 240; badFa2.y = 360; badFa2.radiusPx = 0; badFa2.remainingMs = 150; badFa2.lifeMs = 200;
        expect(s.countActiveTransientFx(), 'P2-1: geometry-invalid expansion slots emit 0 count').toBe(0);

        // P2-2: shutdown() during peak congestion resets transientFxCongestionScratch back to sparse 1.0x
        clearAllPools(s);
        for (let k = 0; k < 24; k += 1) {
          const r = s.impactRings[k]!;
          r.active = true; r.x = 120 + (k % 4) * 90; r.y = 240 + Math.floor(k / 4) * 60;
          r.startRadius = 10; r.endRadius = 24; r.color = 0xfbbf24; r.alpha = 0.85;
          r.bright = true; r.highPriority = false; r.elapsedMs = 20; r.lifeMs = 200;
        }
        s.renderWorld(1);
        expect(s.getTransientFxCongestionProfile().congestionT).toBe(1);
        s.events.emit('shutdown');
        expect(s.getTransientFxCongestionProfile(), 'P2-2: shutdown() resets transientFxCongestionScratch to sparse').toEqual({
          congestionT: 0,
          strokeWidthScale: 1,
          secondaryDetailScale: 1,
          routineRingCap: TRANSIENT_FX_BASE_ROUTINE_RING_CAP,
        });
      } finally {
        s.events.emit('shutdown');
      }
    });
  });
});
