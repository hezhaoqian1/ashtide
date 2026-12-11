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
  reticleGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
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
  const reticleGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  const hudGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  worldGfx.setDepth(s.worldGfx.depth);
  fxGfx.setDepth(s.fxGfx.depth);
  reticleGfx.setDepth(s.reticleGfx.depth);
  hudGfx.setDepth(s.hudGfx.depth);
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.reticleGfx = reticleGfx;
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
  return { scene, s, worldGfx, fxGfx, reticleGfx, hudGfx };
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

/**
 * Adds 24 distant background filler FX distributed across all 6 pools in the bottom half
 * (`y = 580..720`), leaving the probe zone (`y = 200..440`) 100% spatially isolated.
 */
function populateCongestionFillers(s: SceneInternals, skipPool?: 'ring' | 'sweep' | 'arc' | 'overkill' | 'ember' | 'fuelAir'): void {
  // 6 routine impact rings (slots 2..7 so slot 0/1 remain free for probes)
  if (skipPool !== 'ring') {
    for (let i = 0; i < 6; i += 1) {
      const r = s.impactRings[2 + i]!;
      r.active = true;
      r.x = 120 + i * 50;
      r.y = 620;
      r.startRadius = 10;
      r.endRadius = 24;
      r.color = 0xfbbf24;
      r.alpha = 0.72;
      r.bright = true;
      r.highPriority = false;
      r.elapsedMs = 40;
      r.lifeMs = 200;
    }
  } else {
    // Still add 6 fillers into arcChain slots 10..15 so total >= 24
    for (let i = 0; i < 6; i += 1) {
      const a = s.arcChainFxPool[10 + i]!;
      a.active = true;
      a.fromX = 110 + i * 50;
      a.fromY = 640;
      a.toX = 140 + i * 50;
      a.toY = 660;
      a.viaPylon = false;
      a.bright = true;
      a.seed = 900 + i;
      a.remainingMs = 120;
      a.lifeMs = 150;
    }
  }
  // 4 chain sweeps (slots 1..4)
  for (let i = 0; i < 4; i += 1) {
    const c = s.chainSweeps[1 + i]!;
    c.active = true;
    c.tier = 'sweep';
    c.x = 130 + i * 80;
    c.y = 660;
    c.spanRadius = 22;
    c.ringAlpha = 0.72;
    c.bright = true;
    c.pointCount = 2;
    c.xs[0] = 120 + i * 80;
    c.ys[0] = 660;
    c.xs[1] = 145 + i * 80;
    c.ys[1] = 665;
    c.elapsedMs = 30;
    c.lifeMs = 240;
  }
  // 6 arc chains (slots 1..6)
  for (let i = 0; i < 6; i += 1) {
    const a = s.arcChainFxPool[1 + i]!;
    a.active = true;
    a.fromX = 110 + i * 50;
    a.fromY = 690;
    a.toX = 145 + i * 50;
    a.toY = 700;
    a.viaPylon = false;
    a.bright = true;
    a.seed = 200 + i;
    a.remainingMs = 120;
    a.lifeMs = 150;
  }
  // 4 overkill rings (slots 1..4)
  for (let i = 0; i < 4; i += 1) {
    const o = s.overkillRingFxPool[1 + i]!;
    o.active = true;
    o.x = 130 + i * 80;
    o.y = 700;
    o.radius = 28;
    o.angle = Number.NaN;
    o.bright = true;
    o.remainingMs = 180;
    o.lifeMs = 240;
  }
  // 4 ember bursts (slots 1..4)
  for (let i = 0; i < 4; i += 1) {
    const e = s.emberBurstFxPool[1 + i]!;
    e.active = true;
    e.x = 130 + i * 80;
    e.y = 710;
    e.radius = 26;
    e.charges = 1;
    e.bright = true;
    e.seed = 400 + i;
    e.remainingMs = 180;
    e.lifeMs = 240;
  }
  // 2 fuel-air blasts (slots 1..2)
  for (let i = 0; i < 2; i += 1) {
    const f = s.fuelAirFxPool[1 + i]!;
    f.active = true;
    f.x = 160 + i * 200;
    f.y = 715;
    f.radiusPx = 32;
    f.bright = true;
    f.seed = 600 + i;
    f.remainingMs = 240;
    f.lifeMs = 380;
  }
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

/** Measures the transverse thickness (Y-span) of horizontal segment quads. */
function measureHorizontalStrokeThickness(tris: readonly RecordedTri[]): number {
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    for (const y of [t.y0, t.y1, t.y2]) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxY - minY;
}

function trisInBand(
  tris: readonly RecordedTri[],
  minY: number,
  maxY: number,
  minX = 0,
  maxX = 600,
): RecordedTri[] {
  return tris.filter((t) => {
    const cx = (t.x0 + t.x1 + t.x2) / 3;
    const cy = (t.y0 + t.y1 + t.y2) / 3;
    return cx >= minX && cx <= maxX && cy >= minY && cy <= maxY;
  });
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
          const pad = op.kind === 'strokePath' ? op.lineWidth * 0.5 : 0;
          expect(op.minX - pad, `${label}: minX - halfW >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
          expect(op.maxX + pad, `${label}: maxX + halfW <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
          expect(op.minY - pad, `${label}: minY - halfW >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
          expect(op.maxY + pad, `${label}: maxY + halfW <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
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
  describe('Live AshtideScene multi-pool transient FX density budget', () => {
    it('renders 1.0x exact widths when sparse and measurably slims routine impactRings, chainSweeps, overkillRing, emberBurst, arcChain & fuelAir at >= 24 active with 0 WebGL strokePath and 0 scratch reallocation', () => {
      const { scene, s, fxGfx } = createSceneHarness(false);
      try {
        const glFx = fxGfx as WebGLRecordingGraphics;
      const initialScratchRef = s.transientFxCongestionScratch;
      expect(scene.getTransientFxCongestionProfile()).toBe(initialScratchRef);

      // --- 1. Routine impactRing: sparse 4.5px vs congested 3.06px ---
      clearAllPools(s);
      const ringProbe = s.impactRings[0]!;
      ringProbe.active = true;
      ringProbe.x = 270;
      ringProbe.y = 300;
      ringProbe.startRadius = 32;
      ringProbe.endRadius = 64;
      ringProbe.color = 0xfbbf24;
      ringProbe.alpha = 0.9;
      ringProbe.bright = true;
      ringProbe.highPriority = false;
      ringProbe.elapsedMs = 0;
      ringProbe.lifeMs = 200;

      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      expect(s.countActiveTransientFx()).toBe(1);
      expect(s.transientFxCongestionScratch.strokeWidthScale).toBe(1);
      const sparseRingTris = trisInBand(glFx.triangles, 220, 380);
      const sparseRingThick = measureAnnularRingThickness(sparseRingTris, 270, 300);
      expect(sparseRingThick).toBeCloseTo(4.5, 3);

      populateCongestionFillers(s);
      expect(s.countActiveTransientFx()).toBeGreaterThanOrEqual(24);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      expect(s.transientFxCongestionScratch).toBe(initialScratchRef);
      expect(scene.getTransientFxCongestionProfile()).toBe(initialScratchRef);
      expect(s.transientFxCongestionScratch.congestionT).toBe(1);
      expect(s.transientFxCongestionScratch.strokeWidthScale).toBeCloseTo(0.68, 6);
      const congRingTris = trisInBand(glFx.triangles, 220, 380);
      const congRingThick = measureAnnularRingThickness(congRingTris, 270, 300);
      expect(congRingThick).toBeCloseTo(4.5 * 0.68, 3);
      expect(congRingThick).toBeLessThan(sparseRingThick);
      expect(congRingTris[0]!.color).toBe(sparseRingTris[0]!.color);
      expect(congRingTris[0]!.alpha).toBeCloseTo(sparseRingTris[0]!.alpha, 6);

      // --- 2. chainSweep: sparse 3.2px vs congested 2.176px ---
      clearAllPools(s);
      const sweepProbe = s.chainSweeps[0]!;
      sweepProbe.active = true;
      sweepProbe.tier = 'collapse';
      sweepProbe.x = 270;
      sweepProbe.y = 300;
      sweepProbe.spanRadius = 30;
      sweepProbe.ringAlpha = 0.96;
      sweepProbe.bright = true;
      sweepProbe.pointCount = 2;
      sweepProbe.xs[0] = 210;
      sweepProbe.ys[0] = 300;
      sweepProbe.xs[1] = 330;
      sweepProbe.ys[1] = 300;
      sweepProbe.elapsedMs = 0;
      sweepProbe.lifeMs = 320;

      glFx.clear();
      s.renderWorld(1);
      const sparseSweepOuter = trisInBand(glFx.triangles, 260, 340).filter((t) => t.color === 0xfbbf24);
      const sparseSweepThick = measureHorizontalStrokeThickness(sparseSweepOuter);
      expect(sparseSweepThick).toBeCloseTo(3.2, 3);

      populateCongestionFillers(s);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      const congSweepOuter = trisInBand(glFx.triangles, 260, 340).filter((t) => t.color === 0xfbbf24);
      const congSweepThick = measureHorizontalStrokeThickness(congSweepOuter);
      expect(congSweepThick).toBeCloseTo(3.2 * 0.68, 3);
      expect(congSweepOuter[0]!.alpha).toBeCloseTo(sparseSweepOuter[0]!.alpha, 6);

      // --- 3. overkillRingFxPool: sparse 3.8px vs congested 2.584px ---
      clearAllPools(s);
      const okProbe = s.overkillRingFxPool[0]!;
      okProbe.active = true;
      okProbe.x = 270;
      okProbe.y = 300;
      okProbe.radius = 64;
      okProbe.angle = Number.NaN;
      okProbe.bright = true;
      okProbe.remainingMs = 240;
      okProbe.lifeMs = 240;

      glFx.clear();
      s.renderWorld(1);
      const sparseOkOuter = trisInBand(glFx.triangles, 220, 380).filter((t) => t.color === 0xffb4ba);
      const sparseOkThick = measureAnnularRingThickness(sparseOkOuter, 270, 300);
      expect(sparseOkThick).toBeCloseTo(3.8, 3);

      populateCongestionFillers(s);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      const congOkOuter = trisInBand(glFx.triangles, 220, 380).filter((t) => t.color === 0xffb4ba);
      const congOkThick = measureAnnularRingThickness(congOkOuter, 270, 300);
      expect(congOkThick).toBeCloseTo(3.8 * 0.68, 3);
      expect(congOkOuter[0]!.alpha).toBeCloseTo(sparseOkOuter[0]!.alpha, 6);

      // --- 4. emberBurstFxPool: sparse 3.6px ring + 12 shards vs congested 2.448px ring + 6 shards ---
      clearAllPools(s);
      const ebProbe = s.emberBurstFxPool[0]!;
      ebProbe.active = true;
      ebProbe.x = 270;
      ebProbe.y = 300;
      ebProbe.radius = 58;
      ebProbe.charges = 4;
      ebProbe.bright = true;
      ebProbe.seed = 36;
      ebProbe.remainingMs = 240;
      ebProbe.lifeMs = 240;

      glFx.clear();
      s.renderWorld(1);
      const sparseEbTris = trisInBand(glFx.triangles, 220, 380);
      const sparseEbRing = sparseEbTris.filter((t) => t.color === 0xffb4ba);
      const sparseEbShards = sparseEbTris.filter((t) => t.color === 0xffd28c);
      const sparseEbThick = measureAnnularRingThickness(sparseEbRing, 270, 300);
      expect(sparseEbThick).toBeCloseTo(3.6, 3);
      expect(sparseEbShards.length).toBe(24); // 12 diamonds * 2 tris

      populateCongestionFillers(s);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      const congEbTris = trisInBand(glFx.triangles, 220, 380);
      const congEbRing = congEbTris.filter((t) => t.color === 0xffb4ba);
      const congEbShards = congEbTris.filter((t) => t.color === 0xffd28c);
      const congEbThick = measureAnnularRingThickness(congEbRing, 270, 300);
      expect(congEbThick).toBeCloseTo(3.6 * 0.68, 3);
      expect(congEbShards.length).toBe(12); // 6 diamonds * 2 tris (halved by secondaryDetailScale=0.5)
      expect(congEbRing[0]!.alpha).toBeCloseTo(sparseEbRing[0]!.alpha, 6);
      expect(congEbShards[0]!.alpha).toBeCloseTo(sparseEbShards[0]!.alpha, 6);

      // --- 5. arcChainFxPool: sparse full halo+core vs congested slimmer halo+core ---
      clearAllPools(s);
      const arcProbe = s.arcChainFxPool[0]!;
      arcProbe.active = true;
      arcProbe.fromX = 180;
      arcProbe.fromY = 300;
      arcProbe.toX = 360;
      arcProbe.toY = 300;
      arcProbe.viaPylon = false;
      arcProbe.bright = true;
      arcProbe.seed = 42;
      arcProbe.remainingMs = 150;
      arcProbe.lifeMs = 150;

      glFx.clear();
      s.renderWorld(1);
      const sparseArcTris = trisInBand(glFx.triangles, 250, 350);
      const sparseArcHalo = sparseArcTris.filter((t) => t.color === 0xe3d474);
      const sparseArcCore = sparseArcTris.filter((t) => t.color === 0xf7eda0);
      const triArea = (tris: readonly RecordedTri[]) =>
        tris.reduce(
          (acc, t) =>
            acc + Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (t.y1 - t.y0)) * 0.5,
          0,
        );
      const sparseHaloArea = triArea(sparseArcHalo);
      const sparseCoreArea = triArea(sparseArcCore);

      populateCongestionFillers(s);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      const congArcTris = trisInBand(glFx.triangles, 250, 350);
      const congArcHalo = congArcTris.filter((t) => t.color === 0xe3d474);
      const congArcCore = congArcTris.filter((t) => t.color === 0xf7eda0);
      expect(triArea(congArcHalo)).toBeLessThan(sparseHaloArea * 0.72);
      expect(triArea(congArcCore)).toBeLessThan(sparseCoreArea * 0.8);
      expect(congArcHalo[0]!.alpha).toBeCloseTo(sparseArcHalo[0]!.alpha, 6);
      expect(congArcCore[0]!.alpha).toBeCloseTo(sparseArcCore[0]!.alpha, 6);

      // --- 6. fuelAirFxPool: sparse 4.4px outer ring + 6 streaks vs congested 2.992px outer ring + 3 streaks ---
      clearAllPools(s);
      const faProbe = s.fuelAirFxPool[0]!;
      faProbe.active = true;
      faProbe.x = 270;
      faProbe.y = 300;
      faProbe.radiusPx = 88;
      faProbe.bright = true;
      faProbe.seed = 37;
      faProbe.remainingMs = 380;
      faProbe.lifeMs = 380;

      glFx.clear();
      s.renderWorld(1);
      const sparseFaTris = trisInBand(glFx.triangles, 200, 400);
      const sparseFaOuterRing = sparseFaTris.filter((t) => t.color === 0xffb86e && t.alpha > 0.8);
      const sparseFaInnerAndStreaks = sparseFaTris.filter((t) => t.color === 0xffe082);
      const sparseFaOuterThick = measureAnnularRingThickness(sparseFaOuterRing, 270, 300);
      expect(sparseFaOuterThick).toBeCloseTo(4.4, 2);

      populateCongestionFillers(s);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      const congFaTris = trisInBand(glFx.triangles, 200, 400);
      const congFaOuterRing = congFaTris.filter((t) => t.color === 0xffb86e && t.alpha > 0.8);
      const congFaInnerAndStreaks = congFaTris.filter((t) => t.color === 0xffe082);
      const congFaOuterThick = measureAnnularRingThickness(congFaOuterRing, 270, 300);
      expect(congFaOuterThick).toBeCloseTo(4.4 * 0.68, 2);
      // 3 fewer streaks * 2 tris/streak = 6 fewer 0xffe082 tris
      expect(congFaInnerAndStreaks.length).toBe(sparseFaInnerAndStreaks.length - 6);
      expect(congFaOuterRing[0]!.alpha).toBeCloseTo(sparseFaOuterRing[0]!.alpha, 6);

      // Scratch never reallocated across all 12 renderWorld passes
      expect(s.transientFxCongestionScratch).toBe(initialScratchRef);
      expect(glFx.nanCount).toBe(0);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('keeps highPriority Boss impactRings 100% untouched full thickness and caps excess routine impactRings at routineRingCap (12) under peak congestion', () => {
      const { s, fxGfx } = createSceneHarness(false);
      try {
        const glFx = fxGfx as WebGLRecordingGraphics;
      const initialScratchRef = s.transientFxCongestionScratch;

      // 20 active routine rings (slots 0..18 + slot 19):
      // Put the freshest ring (`elapsedMs = 0`) in slot 19 (index >= 12) to prove top-K sorts by freshness, not slot index!
      // Slots 0..10 have `elapsedMs = 10..60`, slots 11..18 have `elapsedMs = 120..190` (older -> culled by cap=12).
      // + 2 active highPriority Boss rings (slots 20..21)
      // + 1 corrupted NaN routine ring (slot 22 — must NOT inflate count or draw)
      // + 12 active expansion FX in bottom band => 20 + 12 = 32 active transient FX (>= 24)
      clearAllPools(s);
      for (let i = 0; i < 20; i += 1) {
        const r = s.impactRings[i]!;
        r.active = true;
        const isFreshSet = i < 11 || i === 19;
        const freshIdx = i === 19 ? 11 : i;
        const oldIdx = i - 11;
        r.x = isFreshSet ? 110 + (freshIdx % 4) * 95 : 110 + (oldIdx % 4) * 95;
        r.y = isFreshSet
          ? 160 + Math.floor(freshIdx / 4) * 60
          : 380 + Math.floor(oldIdx / 4) * 55;
        r.startRadius = 16;
        r.endRadius = 32;
        r.color = 0xfbbf24;
        r.alpha = 0.85;
        r.bright = true;
        r.highPriority = false;
        r.elapsedMs = i === 19 ? 0 : i < 11 ? 10 + i * 5 : 120 + oldIdx * 8;
        r.lifeMs = 200;
      }

      // High-priority Boss ring #1 isolated at (270, 520), t = 0 -> MUST render full 4.5px!
      const bossRing = s.impactRings[20]!;
      bossRing.active = true;
      bossRing.x = 270;
      bossRing.y = 520;
      bossRing.startRadius = 32;
      bossRing.endRadius = 64;
      bossRing.color = 0xef4444;
      bossRing.alpha = 0.92;
      bossRing.bright = true;
      bossRing.highPriority = true;
      bossRing.elapsedMs = 0;
      bossRing.lifeMs = 240;

      // High-priority Boss ring #2 isolated at (380, 520), t = 0 -> MUST also render full 4.5px!
      const bossRing2 = s.impactRings[21]!;
      bossRing2.active = true;
      bossRing2.x = 380;
      bossRing2.y = 520;
      bossRing2.startRadius = 28;
      bossRing2.endRadius = 56;
      bossRing2.color = 0xf87171;
      bossRing2.alpha = 0.92;
      bossRing2.bright = true;
      bossRing2.highPriority = true;
      bossRing2.elapsedMs = 0;
      bossRing2.lifeMs = 240;

      // Corrupted NaN routine ring in slot 22 -> excluded from count & draw
      const corruptRing = s.impactRings[22]!;
      corruptRing.active = true;
      corruptRing.x = 160;
      corruptRing.y = 520;
      corruptRing.elapsedMs = Number.NaN;
      corruptRing.lifeMs = 200;
      corruptRing.highPriority = false;

      // Add 12 expansion FX fillers in y = 660..710
      for (let i = 0; i < 6; i += 1) {
        const a = s.arcChainFxPool[i]!;
        a.active = true;
        a.fromX = 120 + i * 50;
        a.fromY = 670;
        a.toX = 150 + i * 50;
        a.toY = 680;
        a.viaPylon = false;
        a.bright = true;
        a.seed = 10 + i;
        a.remainingMs = 120;
        a.lifeMs = 150;
      }
      for (let i = 0; i < 6; i += 1) {
        const o = s.overkillRingFxPool[i]!;
        o.active = true;
        o.x = 120 + i * 50;
        o.y = 700;
        o.radius = 24;
        o.angle = Number.NaN;
        o.bright = true;
        o.remainingMs = 180;
        o.lifeMs = 240;
      }

      // 20 valid routine rings + 12 expansion FX = 32 (Boss rings + corrupted ring excluded)
      expect(s.countActiveTransientFx()).toBe(32);

      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      expect(glFx.nanCount).toBe(0);
      expect(s.transientFxCongestionScratch).toBe(initialScratchRef);
      expect(s.transientFxCongestionScratch.routineRingCap).toBe(12);

      // 1. Both highPriority Boss rings render at 100% untouched 4.5px thickness!
      const boss1Tris = trisInBand(glFx.triangles, 470, 570, 220, 320).filter((t) => t.color === 0xfca5a5);
      const boss2Tris = trisInBand(glFx.triangles, 470, 570, 330, 430).filter((t) => t.color === 0xfca5a5);
      expect(boss1Tris.length).toBe(28); // 14-seg ring = 28 tris
      expect(boss2Tris.length).toBe(28);
      expect(measureAnnularRingThickness(boss1Tris, 270, 520)).toBeCloseTo(4.5, 3);
      expect(measureAnnularRingThickness(boss2Tris, 380, 520)).toBeCloseTo(4.5, 3);

      // 2. Older routine rings (slots 11..18 at y=380..435) were culled by routineRingCap=12,
      // while freshest 12 routine rings (slots 0..10 + slot 19 at y=160..280) were drawn slimmed!
      const freshRoutineTris = trisInBand(glFx.triangles, 120, 325).filter((t) => t.color === 0xfbbf24);
      const culledOldRoutineTris = trisInBand(glFx.triangles, 350, 465).filter((t) => t.color === 0xfbbf24);
      expect(freshRoutineTris.length).toBe(12 * 28); // exact 12 drawn routine rings
      expect(culledOldRoutineTris.length).toBe(0);

      // Verify slot 19 (elapsedMs=0, freshest routine ring at x=395, y=280) survived top-K and rendered at 4.5 * 0.68 = 3.06px
      const slot19Tris = trisInBand(freshRoutineTris, 255, 305, 370, 420);
      expect(slot19Tris.length).toBe(28);
      expect(measureAnnularRingThickness(slot19Tris, 395, 280)).toBeCloseTo(4.5 * 0.68, 3);
      } finally {
        s.events.emit('shutdown');
      }
    });

    it('preserves Canvas2D slimming parity, Flash-OFF color/alpha invariance, and resets congestion scratch across all lifecycle hooks', () => {
      const { s, fxGfx } = createSceneHarness(true);
      try {
        const c2dFx = fxGfx as Canvas2DRecordingGraphics;
      s.accessibility = {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled: false,
        flashIntensity: 0,
      };

      // Isolated routine impactRing + collapse chainSweep in Canvas2D under Flash-OFF
      const ring = s.impactRings[0]!;
      ring.active = true;
      ring.x = 270;
      ring.y = 260;
      ring.startRadius = 24;
      ring.endRadius = 48;
      ring.color = 0xfbbf24;
      ring.alpha = 0.8;
      ring.bright = true;
      ring.highPriority = false;
      ring.elapsedMs = 0;
      ring.lifeMs = 200;

      const sweep = s.chainSweeps[0]!;
      sweep.active = true;
      sweep.tier = 'collapse';
      sweep.x = 270;
      sweep.y = 360;
      sweep.spanRadius = 28;
      sweep.ringAlpha = 0.85;
      sweep.bright = true;
      sweep.pointCount = 2;
      sweep.xs[0] = 220;
      sweep.ys[0] = 360;
      sweep.xs[1] = 320;
      sweep.ys[1] = 360;
      sweep.elapsedMs = 0;
      sweep.lifeMs = 320;

      c2dFx.clear();
      s.renderWorld(1);
      const sparseRingOp = c2dFx.ops.find((op) => op.kind === 'strokePath' && Math.abs(op.cy - 260) < 35)!;
      const sparseSweepOp = c2dFx.ops.find((op) => op.kind === 'strokePath' && Math.abs(op.cy - 360) < 10)!;
      expect(sparseRingOp).toBeDefined();
      expect(sparseSweepOp).toBeDefined();
      expect(sparseRingOp.lineWidth).toBeCloseTo(4.5, 4);
      expect(sparseSweepOp.lineWidth).toBeCloseTo(3.2, 4);

      populateCongestionFillers(s);
      c2dFx.clear();
      s.renderWorld(1);
      const congRingOp = c2dFx.ops.find((op) => op.kind === 'strokePath' && Math.abs(op.cy - 260) < 35)!;
      const congSweepOp = c2dFx.ops.find((op) => op.kind === 'strokePath' && Math.abs(op.cy - 360) < 10)!;
      expect(congRingOp.lineWidth).toBeCloseTo(4.5 * 0.68, 4);
      expect(congSweepOp.lineWidth).toBeCloseTo(3.2 * 0.68, 4);
      // Exact Flash-OFF color & alpha invariance
      expect(congRingOp.color).toBe(sparseRingOp.color);
      expect(congRingOp.alpha).toBeCloseTo(sparseRingOp.alpha, 6);
      expect(congSweepOp.color).toBe(sparseSweepOp.color);
      expect(congSweepOp.alpha).toBeCloseTo(sparseSweepOp.alpha, 6);

      // Lifecycle hooks reset congestion scratch cleanly back to sparse baseline
      expect(s.transientFxCongestionScratch.congestionT).toBe(1);
      s.resetTransientWorldFxPools();
      expect(s.transientFxCongestionScratch.congestionT).toBe(0);
      expect(s.transientFxCongestionScratch.strokeWidthScale).toBe(1);
      expect(s.transientFxCongestionScratch.secondaryDetailScale).toBe(1);
      expect(s.transientFxCongestionScratch.routineRingCap).toBe(24);

      fillTransientFxCongestionProfile(30, s.transientFxCongestionScratch);
      s.enterUpgradePhase();
      expect(s.transientFxCongestionScratch.congestionT).toBe(0);

      fillTransientFxCongestionProfile(30, s.transientFxCongestionScratch);
      s.freezeEndPhaseVisuals('victory');
      expect(s.transientFxCongestionScratch.congestionT).toBe(0);

      fillTransientFxCongestionProfile(30, s.transientFxCongestionScratch);
      s.startNewRun(12345);
      expect(s.transientFxCongestionScratch.congestionT).toBe(0);

      fillTransientFxCongestionProfile(30, s.transientFxCongestionScratch);
      } finally {
        s.events.emit('shutdown');
      }
      expect(s.transientFxCongestionScratch.congestionT).toBe(0);
    });

    it('keeps boundary activeTransientFxCount === 8 at exact 1.0x and smoothly slims midpoint activeTransientFxCount === 16 to exact 0.84x', () => {
      const { s, fxGfx } = createSceneHarness(false);
      try {
        const glFx = fxGfx as WebGLRecordingGraphics;

      // Probe routine ring at (270, 260) + 7 distant fillers = exact 8 active transient FX
      const ringProbe = s.impactRings[0]!;
      ringProbe.active = true;
      ringProbe.x = 270;
      ringProbe.y = 260;
      ringProbe.startRadius = 32;
      ringProbe.endRadius = 64;
      ringProbe.color = 0xfbbf24;
      ringProbe.alpha = 0.9;
      ringProbe.bright = true;
      ringProbe.highPriority = false;
      ringProbe.elapsedMs = 0;
      ringProbe.lifeMs = 200;

      for (let i = 0; i < 7; i += 1) {
        const a = s.arcChainFxPool[i]!;
        a.active = true;
        a.fromX = 110 + i * 45;
        a.fromY = 660;
        a.toX = 135 + i * 45;
        a.toY = 680;
        a.viaPylon = false;
        a.bright = true;
        a.seed = 50 + i;
        a.remainingMs = 120;
        a.lifeMs = 150;
      }

      expect(s.countActiveTransientFx()).toBe(8);
      glFx.clear();
      s.renderWorld(1);
      expect(s.transientFxCongestionScratch.congestionT).toBe(0);
      expect(s.transientFxCongestionScratch.strokeWidthScale).toBe(1);
      const at8Tris = trisInBand(glFx.triangles, 190, 330);
      expect(measureAnnularRingThickness(at8Tris, 270, 260)).toBeCloseTo(4.5, 3);

      // Add 8 more fillers -> exact 16 active transient FX (midpoint: congestionT = 0.5, strokeWidthScale = 0.84)
      for (let i = 0; i < 8; i += 1) {
        const e = s.emberBurstFxPool[i]!;
        e.active = true;
        e.x = 110 + i * 45;
        e.y = 700;
        e.radius = 24;
        e.charges = 1;
        e.bright = true;
        e.seed = 80 + i;
        e.remainingMs = 180;
        e.lifeMs = 240;
      }

      expect(s.countActiveTransientFx()).toBe(16);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.strokePathCount).toBe(0);
      expect(s.transientFxCongestionScratch.congestionT).toBeCloseTo(0.5, 6);
      expect(s.transientFxCongestionScratch.strokeWidthScale).toBeCloseTo(0.84, 6);
      expect(s.transientFxCongestionScratch.secondaryDetailScale).toBeCloseTo(0.75, 6);
      expect(s.transientFxCongestionScratch.routineRingCap).toBe(18);
      const at16Tris = trisInBand(glFx.triangles, 190, 330);
      expect(measureAnnularRingThickness(at16Tris, 270, 260)).toBeCloseTo(4.5 * 0.84, 3);

      // R1 P2-3: Top-K draw loop paints older fading rings BENEATH fresher routine rings (reverse painter's order!)
      clearAllPools(s);
      const oldRing = s.impactRings[0]!;
      oldRing.active = true;
      oldRing.x = 270;
      oldRing.y = 300;
      oldRing.startRadius = 24;
      oldRing.endRadius = 48;
      oldRing.color = 0xfbbf24;
      oldRing.alpha = 0.8;
      oldRing.bright = true;
      oldRing.highPriority = false;
      oldRing.elapsedMs = 150;
      oldRing.lifeMs = 200;

      const freshRing = s.impactRings[1]!;
      freshRing.active = true;
      freshRing.x = 270;
      freshRing.y = 300;
      freshRing.startRadius = 24;
      freshRing.endRadius = 48;
      freshRing.color = 0x7dd3fc;
      freshRing.alpha = 0.9;
      freshRing.bright = true;
      freshRing.highPriority = false;
      freshRing.elapsedMs = 0;
      freshRing.lifeMs = 200;

      glFx.clear();
      s.drawImpactRingLayer(glFx, true, 1, false, 0.84, 22);
      const oldOrders = glFx.triangles.filter((t) => t.color === 0xfbbf24).map((t) => t.order);
      const freshOrders = glFx.triangles.filter((t) => t.color === 0x7dd3fc).map((t) => t.order);
      expect(oldOrders.length).toBe(28);
      expect(freshOrders.length).toBe(28);
      expect(
        Math.min(...freshOrders),
        'R1 P2-3: fresher routine ring must paint strictly AFTER older fading ring in top-K draw loop',
      ).toBeGreaterThan(Math.max(...oldOrders));

      // R1 P2-4: routineRingCap <= 0 or -Infinity draws strictly 0 routine impact rings
      for (const zeroCap of [0, -5, Number.NEGATIVE_INFINITY]) {
        glFx.clear();
        s.drawImpactRingLayer(glFx, true, 1, false, 1, zeroCap);
        expect(
          glFx.triangles.length,
          `R1 P2-4: routineRingCap=${String(zeroCap)} must draw strictly 0 routine rings`,
        ).toBe(0);
      }

      // A-5: routineRingCap = NaN MUST fail-safe to TRANSIENT_FX_MIN_ROUTINE_RING_CAP (12), matching fillTransientFxCongestionProfile(NaN)
      clearAllPools(s);
      for (let i = 0; i < 20; i += 1) {
        const r = s.impactRings[i]!;
        r.active = true;
        r.x = 120 + (i % 4) * 90;
        r.y = 180 + Math.floor(i / 4) * 70;
        r.startRadius = 16;
        r.endRadius = 32;
        r.color = 0xfbbf24;
        r.alpha = 0.85;
        r.bright = true;
        r.highPriority = false;
        r.elapsedMs = i * 5;
        r.lifeMs = 200;
      }
      glFx.clear();
      s.drawImpactRingLayer(glFx, true, 1, false, 0.68, Number.NaN);
      expect(
        glFx.triangles.length,
        'A-5: drawImpactRingLayer(routineRingCap=NaN) must fail-safe to 12 rings (12 * 28 = 336 tris)',
      ).toBe(TRANSIENT_FX_MIN_ROUTINE_RING_CAP * 28);

      // A-2: Corrupted/zero-draw slots across ALL 6 pools MUST NOT inflate countActiveTransientFx(),
      // MUST NOT evict valid routine impact rings from top-K, MUST NOT emit NaN styles in chainSweeps,
      // and MUST expire on s.update(16, 16) instead of wedging permanently active!
      clearAllPools(s);
      // 1 valid routine impactRing
      const goodRing = s.impactRings[0]!;
      goodRing.active = true;
      goodRing.x = 270;
      goodRing.y = 300;
      goodRing.startRadius = 18;
      goodRing.endRadius = 36;
      goodRing.color = 0xfbbf24;
      goodRing.alpha = 0.85;
      goodRing.bright = true;
      goodRing.highPriority = false;
      goodRing.elapsedMs = 40;
      goodRing.lifeMs = 200;
      // Zero-draw & expired routine impactRings (must not count or evict goodRing)
      const zeroRadRing = s.impactRings[1]!;
      zeroRadRing.active = true;
      zeroRadRing.x = 200;
      zeroRadRing.y = 300;
      zeroRadRing.startRadius = 0;
      zeroRadRing.endRadius = 0;
      zeroRadRing.color = 0xfbbf24;
      zeroRadRing.alpha = 0.85;
      zeroRadRing.bright = true;
      zeroRadRing.highPriority = false;
      zeroRadRing.elapsedMs = 0;
      zeroRadRing.lifeMs = 200;
      const expiredRing = s.impactRings[2]!;
      expiredRing.active = true;
      expiredRing.x = 340;
      expiredRing.y = 300;
      expiredRing.startRadius = 16;
      expiredRing.endRadius = 32;
      expiredRing.color = 0xfbbf24;
      expiredRing.alpha = 0.85;
      expiredRing.bright = true;
      expiredRing.highPriority = false;
      expiredRing.elapsedMs = 200;
      expiredRing.lifeMs = 200;
      // Corrupted chainSweep with NaN elapsedMs
      const badSweep = s.chainSweeps[0]!;
      badSweep.active = true;
      badSweep.tier = 'sweep';
      badSweep.x = 270;
      badSweep.y = 360;
      badSweep.spanRadius = 30;
      badSweep.ringAlpha = 0.9;
      badSweep.pointCount = 2;
      badSweep.xs[0] = 240;
      badSweep.ys[0] = 360;
      badSweep.xs[1] = 300;
      badSweep.ys[1] = 360;
      badSweep.elapsedMs = Number.NaN;
      badSweep.lifeMs = 200;
      // Corrupted slots across arcChain / overkillRing / emberBurst / fuelAir
      for (let i = 0; i < 6; i += 1) {
        const a = s.arcChainFxPool[i]!;
        a.active = true;
        a.fromX = i % 2 === 0 ? Number.NaN : 200;
        a.fromY = 300;
        a.toX = 200;
        a.toY = 300; // zero length when finite
        a.remainingMs = i % 2 === 0 ? 120 : Number.NaN;
        a.lifeMs = 150;
      }
      for (let i = 0; i < 6; i += 1) {
        const o = s.overkillRingFxPool[i]!;
        o.active = true;
        o.x = 270;
        o.y = 320;
        o.radius = i % 2 === 0 ? -10 : 24;
        o.remainingMs = i % 2 === 0 ? 120 : Number.NaN;
        o.lifeMs = 200;
      }
      for (let i = 0; i < 6; i += 1) {
        const e = s.emberBurstFxPool[i]!;
        e.active = true;
        e.x = 270;
        e.y = 340;
        e.radius = i % 2 === 0 ? 0 : 24;
        e.charges = 2;
        e.remainingMs = i % 2 === 0 ? 120 : Number.NaN;
        e.lifeMs = 200;
      }
      for (let i = 0; i < 6; i += 1) {
        const f = s.fuelAirFxPool[i]!;
        f.active = true;
        f.x = 270;
        f.y = 380;
        f.radiusPx = i % 2 === 0 ? -5 : 40;
        f.remainingMs = i % 2 === 0 ? 120 : Number.NaN;
        f.lifeMs = 200;
      }

      expect(s.countActiveTransientFx(), 'A-2: only the 1 valid routine ring should be counted').toBe(1);
      glFx.clear();
      s.renderWorld(1);
      expect(glFx.nanCount, 'A-2: corrupted NaN chainSweep must emit 0 NaN styles/coords').toBe(0);
      expect(s.transientFxCongestionScratch.strokeWidthScale).toBe(1);
      // Cap=1 top-K must select goodRing (not evicted by zeroRadRing at elapsedMs=0)
      glFx.clear();
      s.drawImpactRingLayer(glFx, true, 1, false, 1, 1);
      expect(glFx.triangles.length, 'A-2: zero-draw ring at elapsedMs=0 must not evict valid ring from cap=1').toBe(28);
      // update() must expire NaN-timer slots across all 5 pools instead of leaving them permanently wedged
      s.update(16, 16);
      expect(badSweep.active, 'A-2: NaN chainSweep expires on update()').toBe(false);
      expect(s.arcChainFxPool[1]!.active, 'A-2: NaN arcChain expires on update()').toBe(false);
      expect(s.overkillRingFxPool[1]!.active, 'A-2: NaN overkillRing expires on update()').toBe(false);
      expect(s.emberBurstFxPool[1]!.active, 'A-2: NaN emberBurst expires on update()').toBe(false);
      expect(s.fuelAirFxPool[1]!.active, 'A-2: NaN fuelAir expires on update()').toBe(false);
      } finally {
        s.events.emit('shutdown');
      }
    });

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
          drawFuelAirDetonation(gl, cx, cy, radiusPx, progress, opts);
          drawFuelAirDetonation(c2d, cx, cy, radiusPx, progress, opts);

          expect(gl.triangles.length, `F4 WebGL fuelAir progress=${progress} emits tris`).toBeGreaterThan(0);
          const strokeOps = c2d.ops.filter((op) => op.kind === 'strokePath');
          expect(strokeOps.length, `F4 Canvas2D fuelAir progress=${progress} clip=${Boolean(clip)} emits strokePath`).toBeGreaterThan(0);

          for (const t of gl.triangles) {
            for (const [vx, vy] of [
              [t.x0, t.y0],
              [t.x1, t.y1],
              [t.x2, t.y2],
            ] as const) {
              expect(Math.hypot(vx - cx, vy - cy)).toBeLessThanOrEqual(radiusPx + 1e-3);
            }
          }

          for (const op of strokeOps) {
            const halfW = op.lineWidth * 0.5;
            const maxRadial = Math.max(
              ...(op.points ?? []).map(([px, py]) => Math.hypot(px - cx, py - cy) + halfW),
            );
            expect(
              maxRadial,
              `F4 Canvas2D fuelAir progress=${progress} clip=${Boolean(clip)} lw=${op.lineWidth}: outer radial ink ${maxRadial.toFixed(2)}px must stay <= radiusPx=${radiusPx}px`,
            ).toBeLessThanOrEqual(radiusPx + 1e-3);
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
          expect(
            maxRadial,
            `F4 Canvas2D resonanceCrater clip=${Boolean(clip)} lw=${op.lineWidth}: outer radial ink ${maxRadial.toFixed(2)}px must stay <= radiusPx=${radiusPx}px`,
          ).toBeLessThanOrEqual(radiusPx + 1e-3);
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
        expect(op.minX - halfW, 'F4 edge-clipped Canvas2D stays >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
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
      } finally {
        s.events.emit('shutdown');
      }
    });
  });
});
