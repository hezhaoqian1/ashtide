import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyFillStyleCached,
  createFillStyleBatchScratch,
  emitSwarmLodWedgeFast,
  fillThickLineBatched,
  resetFillStyleBatch,
  type FillStyleBatchScratch,
  type FillStyleBatcher,
} from '../src/render/graphicsBatch.ts';
import {
  CINDER_BROOD_RIM_FLASH_HEX,
  DEFAULT_ACCESSIBILITY,
  SWARM_LOD_CRAWLER_FAR_STROKE_HEX,
  SWARM_LOD_CRAWLER_NEAR_STROKE_HEX,
  SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
  SWARM_LOD_ROUTINE_RIM_EXPAND_PX,
  SWARM_LOD_SPRINTER_FAR_STROKE_HEX,
  SWARM_LOD_SPRINTER_NEAR_STROKE_HEX,
  applyFillStyleCached as applyFillStyleCachedFromIndex,
  computeBossVisualRadius,
  createFillStyleBatchScratch as createFillStyleBatchScratchFromIndex,
  emitSwarmLodWedgeFast as emitSwarmLodWedgeFastFromIndex,
  fillClippedTriangle,
  fillThickLineBatched as fillThickLineBatchedFromIndex,
  resetFillStyleBatch as resetFillStyleBatchFromIndex,
  resolveSwarmLodHullOutline,
  type AccessibilitySettings,
  type HordeSpecialFxController,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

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

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedFillStyleCall {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedCanvasOp {
  readonly order: number;
  readonly kind: 'fillPath' | 'strokePath' | 'fillRect' | 'strokeRect';
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly color: number;
  readonly alpha: number;
  readonly pointCount: number;
}

class WebGLRecordingGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public lineWidth = 1;
  public depth = 0;
  public opSeq = 0;
  public fillStyleCalls: RecordedFillStyleCall[] = [];
  public triangles: RecordedTri[] = [];
  public rects: RecordedRect[] = [];
  public strokePathCount = 0;
  public fillPathCount = 0;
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
    this.fillStyleCalls.length = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
    this.strokePathCount = 0;
    this.fillPathCount = 0;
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
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls.push({ order: this.opSeq++, color, alpha });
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
    this.rects.push({
      order: this.opSeq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }

  public strokeRect(): this {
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

class Canvas2DRecordingGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public lineWidth = 1;
  public depth = 0;
  public opSeq = 0;
  public fillStyleCalls: RecordedFillStyleCall[] = [];
  public ops: RecordedCanvasOp[] = [];
  public nanCount = 0;
  private pathXs: number[] = [];
  private pathYs: number[] = [];

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  public clear(): this {
    this.opSeq = 0;
    this.fillStyleCalls.length = 0;
    this.ops.length = 0;
    this.nanCount = 0;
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
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls.push({ order: this.opSeq++, color, alpha });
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
    this.ops.push({
      order: this.opSeq++,
      kind: 'fillRect',
      minX: x,
      maxX: x + w,
      minY: y,
      maxY: y + h,
      color: this.fillColor,
      alpha: this.fillAlpha,
      pointCount: 4,
    });
    return this;
  }

  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.ops.push({
      order: this.opSeq++,
      kind: 'strokeRect',
      minX: x,
      maxX: x + w,
      minY: y,
      maxY: y + h,
      color: this.lineColor,
      alpha: this.lineAlpha,
      pointCount: 4,
    });
    return this;
  }

  public beginPath(): this {
    this.pathXs.length = 0;
    this.pathYs.length = 0;
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    if (this.pathXs.length > 0) {
      let minX = this.pathXs[0]!;
      let maxX = minX;
      let minY = this.pathYs[0]!;
      let maxY = minY;
      for (let i = 1; i < this.pathXs.length; i += 1) {
        const x = this.pathXs[i]!;
        const y = this.pathYs[i]!;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      this.ops.push({
        order: this.opSeq++,
        kind: 'fillPath',
        minX,
        maxX,
        minY,
        maxY,
        color: this.fillColor,
        alpha: this.fillAlpha,
        pointCount: this.pathXs.length,
      });
    }
    return this;
  }

  public strokePath(): this {
    if (this.pathXs.length > 0) {
      let minX = this.pathXs[0]!;
      let maxX = minX;
      let minY = this.pathYs[0]!;
      let maxY = minY;
      for (let i = 1; i < this.pathXs.length; i += 1) {
        const x = this.pathXs[i]!;
        const y = this.pathYs[i]!;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      this.ops.push({
        order: this.opSeq++,
        kind: 'strokePath',
        minX,
        maxX,
        minY,
        maxY,
        color: this.lineColor,
        alpha: this.lineAlpha,
        pointCount: this.pathXs.length,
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
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public depth = 0;
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubGraphics {
    public depth = 0;
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillTriangle(): this {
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
    public strokePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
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

import { AshtideScene, fillThickLineFast } from '../src/game/AshtideScene.ts';

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: DEFENSE_LINE_Y,
};

interface ParticleSlot {
  active: boolean;
  kind: 'spark' | 'shard' | 'steam';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  rotation: number;
  vRot: number;
  priority: 1 | 2 | 3;
  clipToHighway?: boolean;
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

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  worldGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  fxGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  hudGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  particles: ParticleSlot[];
  chainSweeps: ChainSweepSlot[];
  impactRings: Array<{ active: boolean }>;
  blastBands: Array<{ active: boolean }>;
  barrageBoltPool: Array<{ active: boolean }>;
  arcChainFxPool: Array<{ active: boolean }>;
  overkillRingFxPool: Array<{ active: boolean }>;
  emberBurstFxPool: Array<{ active: boolean }>;
  fuelAirFxPool: Array<{ active: boolean }>;
  quenchConeFxPool: Array<{ active: boolean }>;
  bulwarkSlamFxPool: Array<{ active: boolean }>;
  bankshotSparkFxPool: Array<{ active: boolean }>;
  muzzleFlash: { remainingMs: number };
  hordeSpecialFx: HordeSpecialFxController;
  bossDeathFx: { reset: () => void };
  hitFlashController: {
    activeCount: number;
    reset: () => void;
    trigger: (
      id: string,
      hardness: number,
      armorMitigated?: boolean,
    ) => number;
  };
  idStringCache: Map<number, string>;
  lastFrameSwarmLodCount: number;
  aimX: number;
  aimY: number;
  renderWorld: (renderAlpha?: number) => void;
  drawAsher: (
    g: WebGLRecordingGraphics | Canvas2DRecordingGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'swarm_lod' | 'standard' | 'elite',
    skipGroundAura?: boolean,
  ) => void;
  drawHordeSpecialFx: (
    fx: WebGLRecordingGraphics | Canvas2DRecordingGraphics,
    flashVisible: boolean,
  ) => void;
  events: { emit: (event: string, ...args: unknown[]) => void };
}

function makeGrunt(id: number, x: number, y: number, radius = 15): Asher {
  return {
    id,
    kind: 'ash-crawler',
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: 30,
    radius,
    hp: 40,
    maxHp: 40,
    shield: 0,
    maxShield: 0,
    armor: 0,
    speed: 30,
    contactDamage: 8,
    scoreValue: 10,
    isBoss: false,
    formIndex: 0,
  } as unknown as Asher;
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9001,
    kind: 'tidebringer-ironspine',
    tidebringerId: 'tidebringer-ironspine',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 0,
    radius: 38,
    hp: 900,
    maxHp: 1200,
    shield: 0,
    maxShield: 120,
    armor: 6,
    speed: 20,
    contactDamage: 24,
    scoreValue: 400,
    isBoss: true,
    formIndex: 3,
    telegraphKind: 'lunge_surge',
    telegraphTicksLeft: 25,
    telegraphTotalTicks: 50,
    ...overrides,
  } as unknown as Asher;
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
  s.hitFlashController.reset();
  s.aimX = 270;
  s.aimY = 760;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
  };
  for (const pool of [
    s.particles,
    s.chainSweeps,
    s.impactRings,
    s.blastBands,
    s.barrageBoltPool,
    s.arcChainFxPool,
    s.overkillRingFxPool,
    s.emberBurstFxPool,
    s.fuelAirFxPool,
    s.quenchConeFxPool,
    s.bulwarkSlamFxPool,
    s.bankshotSparkFxPool,
  ]) {
    for (let i = 0; i < pool.length; i += 1) {
      pool[i]!.active = false;
    }
  }
  return { scene, s, worldGfx, fxGfx };
}

/** Reference clipped 5-vertex directional wedge fan mirroring `drawAsher` + `fillConvexPolyFan`. */
function emitReferenceSwarmWedgeWebGL(
  g: WebGLRecordingGraphics,
  cx: number,
  cy: number,
  r: number,
  clipBounds: TurretClipBounds,
): void {
  const verts = new Float64Array(10);
  verts[0] = cx - r * 0.72;
  verts[1] = cy - r * 0.82;
  verts[2] = cx + r * 0.72;
  verts[3] = cy - r * 0.82;
  verts[4] = cx + r * 0.96;
  verts[5] = cy + r * 0.14;
  verts[6] = cx;
  verts[7] = cy + r * 1.14;
  verts[8] = cx - r * 0.96;
  verts[9] = cy + r * 0.14;

  let needsClip = false;
  for (let i = 0; i < 5; i += 1) {
    const vx = verts[i * 2]!;
    const vy = verts[i * 2 + 1]!;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
      return;
    }
    if (
      vx < clipBounds.minX ||
      vx > clipBounds.maxX ||
      vy < clipBounds.minY ||
      vy > clipBounds.maxY
    ) {
      needsClip = true;
    }
  }
  const x0 = verts[0]!;
  const y0 = verts[1]!;
  for (let i = 1; i < 4; i += 1) {
    if (needsClip) {
      fillClippedTriangle(
        g,
        x0,
        y0,
        verts[i * 2]!,
        verts[i * 2 + 1]!,
        verts[(i + 1) * 2]!,
        verts[(i + 1) * 2 + 1]!,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
    } else {
      g.fillTriangle(
        x0,
        y0,
        verts[i * 2]!,
        verts[i * 2 + 1]!,
        verts[(i + 1) * 2]!,
        verts[(i + 1) * 2 + 1]!,
      );
    }
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('P3-7 graphicsBatch pure module unit tests', () => {
  it('re-exports all batching helpers cleanly from src/render/index.ts', () => {
    expect(createFillStyleBatchScratchFromIndex).toBe(createFillStyleBatchScratch);
    expect(resetFillStyleBatchFromIndex).toBe(resetFillStyleBatch);
    expect(applyFillStyleCachedFromIndex).toBe(applyFillStyleCached);
    expect(emitSwarmLodWedgeFastFromIndex).toBe(emitSwarmLodWedgeFast);
    expect(fillThickLineBatchedFromIndex).toBe(fillThickLineBatched);
  });

  it('FillStyleBatcher dedups identical (color, alpha), switches on change, resets cleanly, handles 0 vs -0, and rejects non-finite values with zero allocations', () => {
    const g = new WebGLRecordingGraphics();
    const scratch: FillStyleBatcher = createFillStyleBatchScratch();
    const initialRef: FillStyleBatchScratch = scratch;

    expect(scratch.hasStyle).toBe(false);

    // 1. First style emits; identical subsequent calls dedup
    expect(applyFillStyleCached(g, 0xfbbf24, 0.85, scratch)).toBe(true);
    expect(applyFillStyleCached(g, 0xfbbf24, 0.85, scratch)).toBe(false);
    expect(applyFillStyleCached(g, 0xfbbf24, 0.85, scratch)).toBe(false);
    expect(g.fillStyleCalls).toHaveLength(1);
    expect(g.fillStyleCalls[0]).toMatchObject({ color: 0xfbbf24, alpha: 0.85 });

    // 2. Color change emits
    expect(applyFillStyleCached(g, 0x0d1015, 0.85, scratch)).toBe(true);
    expect(g.fillStyleCalls).toHaveLength(2);
    expect(g.fillStyleCalls[1]).toMatchObject({ color: 0x0d1015, alpha: 0.85 });

    // 3. Tiny exact alpha difference emits (no epsilon drift)
    expect(applyFillStyleCached(g, 0x0d1015, 0.85 + 1e-12, scratch)).toBe(true);
    expect(g.fillStyleCalls).toHaveLength(3);

    // 4. Reset forces re-emit of identical (color, alpha)
    resetFillStyleBatch(scratch);
    expect(scratch.hasStyle).toBe(false);
    expect(applyFillStyleCached(g, 0x0d1015, 0.85 + 1e-12, scratch)).toBe(true);
    expect(g.fillStyleCalls).toHaveLength(4);

    // 5. Pure black (0) & alpha 0 vs -0 preserve exact numeric equality (0 === -0)
    resetFillStyleBatch(scratch);
    expect(applyFillStyleCached(g, 0x000000, 0, scratch)).toBe(true);
    expect(applyFillStyleCached(g, -0, -0, scratch)).toBe(false);
    expect(applyFillStyleCached(g, 0, -0, scratch)).toBe(false);
    expect(g.fillStyleCalls).toHaveLength(5);

    // 6. Non-finite color or alpha rejected without calling g.fillStyle or corrupting cached style
    expect(applyFillStyleCached(g, Number.NaN, 0.5, scratch)).toBe(false);
    expect(applyFillStyleCached(g, 0xff0000, Number.NaN, scratch)).toBe(false);
    expect(applyFillStyleCached(g, Number.POSITIVE_INFINITY, 1, scratch)).toBe(false);
    expect(applyFillStyleCached(g, 0xff0000, Number.NEGATIVE_INFINITY, scratch)).toBe(false);
    expect(g.fillStyleCalls).toHaveLength(5);
    expect(g.nanCount).toBe(0);
    // Previously cached (0, 0) must still be intact
    expect(applyFillStyleCached(g, 0, 0, scratch)).toBe(false);
    expect(g.fillStyleCalls).toHaveLength(5);
    // Same scratch object mutated in place (zero allocations)
    expect(scratch).toBe(initialRef);
  });

  it('emitSwarmLodWedgeFast has bit-for-bit triangle coordinate parity with clipped fillConvexPolyFan and falls back on boundary/off-highway/invalid/Canvas2D', () => {
    const interiorCases = [
      { cx: 270, cy: 360, r: 15 },
      { cx: 270, cy: 480, r: 17.6 },
      { cx: ROAD_LEFT + 15 * 0.96, cy: TOP_ENGAGE_Y + 15 * 0.82, r: 15 }, // exact top-left interior edge
      { cx: ROAD_RIGHT - 15 * 0.96, cy: DEFENSE_LINE_Y - 15 * 1.14, r: 15 }, // exact bottom-right interior edge
    ];

    for (const c of interiorCases) {
      const fastG = new WebGLRecordingGraphics();
      const refG = new WebGLRecordingGraphics();
      fastG.fillStyle(0x4e5460, 1);
      refG.fillStyle(0x4e5460, 1);

      const usedFast = emitSwarmLodWedgeFast(fastG, c.cx, c.cy, c.r, HIGHWAY_CLIP, true);
      emitReferenceSwarmWedgeWebGL(refG, c.cx, c.cy, c.r, HIGHWAY_CLIP);

      expect(usedFast).toBe(true);
      expect(fastG.triangles).toHaveLength(3);
      expect(refG.triangles).toHaveLength(3);
      for (let i = 0; i < 3; i += 1) {
        const ft = fastG.triangles[i]!;
        const rt = refG.triangles[i]!;
        expect(Object.is(ft.x0, rt.x0)).toBe(true);
        expect(Object.is(ft.y0, rt.y0)).toBe(true);
        expect(Object.is(ft.x1, rt.x1)).toBe(true);
        expect(Object.is(ft.y1, rt.y1)).toBe(true);
        expect(Object.is(ft.x2, rt.x2)).toBe(true);
        expect(Object.is(ft.y2, rt.y2)).toBe(true);
      }
      expect(fastG.nanCount).toBe(0);
    }

    // Boundary-straddling (all 4 edges), off-highway, non-finite, <= 0, malformed clipBounds
    const fallbackCases: Array<{
      label: string;
      cx: number;
      cy: number;
      r: number;
      clip: TurretClipBounds;
      hasFastTri: boolean;
    }> = [
      { label: 'left-straddle', cx: ROAD_LEFT + 5, cy: 360, r: 16, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'right-straddle', cx: ROAD_RIGHT - 5, cy: 360, r: 16, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'top-straddle', cx: 270, cy: TOP_ENGAGE_Y + 4, r: 16, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'bottom-straddle', cx: 270, cy: DEFENSE_LINE_Y - 5, r: 16, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'off-highway', cx: -100, cy: -100, r: 16, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'nan-cx', cx: Number.NaN, cy: 360, r: 16, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'inf-r', cx: 270, cy: 360, r: Number.POSITIVE_INFINITY, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'zero-r', cx: 270, cy: 360, r: 0, clip: HIGHWAY_CLIP, hasFastTri: true },
      { label: 'neg-r', cx: 270, cy: 360, r: -12, clip: HIGHWAY_CLIP, hasFastTri: true },
      {
        label: 'inverted-clip',
        cx: 270,
        cy: 360,
        r: 15,
        clip: { minX: 400, maxX: 100, minY: 0, maxY: 800 },
        hasFastTri: true,
      },
      { label: 'canvas2d-flag-false', cx: 270, cy: 360, r: 15, clip: HIGHWAY_CLIP, hasFastTri: false },
    ];

    for (const tc of fallbackCases) {
      const g = new WebGLRecordingGraphics();
      const usedFast = emitSwarmLodWedgeFast(g, tc.cx, tc.cy, tc.r, tc.clip, tc.hasFastTri);
      expect(usedFast, tc.label).toBe(false);
      expect(g.triangles, tc.label).toHaveLength(0);
      expect(g.nanCount, tc.label).toBe(0);
    }

    // Canvas2D surface without fillTriangle method even if caller mistakenly passed true
    const c2d = new Canvas2DRecordingGraphics();
    expect(emitSwarmLodWedgeFast(c2d, 270, 360, 15, HIGHWAY_CLIP, true)).toBe(false);
    expect(c2d.ops).toHaveLength(0);
  });

  it('fillThickLineBatched dedups consecutive segments in WebGL & clipped Canvas2D, culls off-highway cleanly, and preserves strict highway clipping', () => {
    // 1. WebGL: 10 homogeneous segments + 1 off-highway segment of another color + 5 same-color segments => strictly 1 fillStyle!
    const wg = new WebGLRecordingGraphics();
    const scratch = createFillStyleBatchScratch();
    for (let i = 0; i < 10; i += 1) {
      fillThickLineBatched(wg, 140 + i * 20, 300, 140 + i * 20, 330, 2.4, 0xfbbf24, 0.9, scratch, HIGHWAY_CLIP);
    }
    // Off-highway segment with different color must emit 0 fillStyle and not pollute cache
    fillThickLineBatched(wg, -40, 300, -40, 330, 2.4, 0xff0000, 0.9, scratch, HIGHWAY_CLIP);
    // Invalid NaN / zero-length segments must not pollute cache
    fillThickLineBatched(wg, Number.NaN, 300, 200, 330, 2.4, 0x00ff00, 0.9, scratch, HIGHWAY_CLIP);
    fillThickLineBatched(wg, 200, 300, 200, 300, 2.4, 0x00ff00, 0.9, scratch, HIGHWAY_CLIP);
    // 5 more segments of original style (0xfbbf24, 0.9) — still 0 new fillStyle switches!
    for (let i = 0; i < 5; i += 1) {
      fillThickLineBatched(wg, 160 + i * 20, 400, 180 + i * 20, 420, 2.4, 0xfbbf24, 0.9, scratch, HIGHWAY_CLIP);
    }
    // Straddling segment with new color switches fillStyle once and clips strictly within HIGHWAY_CLIP
    fillThickLineBatched(wg, ROAD_LEFT - 20, 450, ROAD_LEFT + 30, 450, 4, 0x0d1015, 0.86, scratch, HIGHWAY_CLIP);

    expect(wg.strokePathCount).toBe(0);
    expect(wg.nanCount).toBe(0);
    expect(wg.fillStyleCalls).toHaveLength(2);
    expect(wg.fillStyleCalls[0]).toMatchObject({ color: 0xfbbf24, alpha: 0.9 });
    expect(wg.fillStyleCalls[1]).toMatchObject({ color: 0x0d1015, alpha: 0.86 });
    expect(wg.triangles.length).toBeGreaterThanOrEqual(32);
    for (const tri of wg.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(HIGHWAY_CLIP.minX - 1e-6);
        expect(x).toBeLessThanOrEqual(HIGHWAY_CLIP.maxX + 1e-6);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(HIGHWAY_CLIP.minY - 1e-6);
        expect(y).toBeLessThanOrEqual(HIGHWAY_CLIP.maxY + 1e-6);
      }
    }

    // 2. Canvas2D clipped: off-highway emits 0 fillStyle, 6 visible homogeneous segments emit strictly 1 fillStyle
    const cg = new Canvas2DRecordingGraphics();
    resetFillStyleBatch(scratch);
    fillThickLineBatched(cg, -50, 300, -50, 330, 2.4, 0xff0000, 0.9, scratch, HIGHWAY_CLIP);
    expect(cg.fillStyleCalls).toHaveLength(0);
    for (let i = 0; i < 6; i += 1) {
      fillThickLineBatched(cg, 150 + i * 20, 320, 150 + i * 20, 350, 2.4, 0xfbbf24, 0.9, scratch, HIGHWAY_CLIP);
    }
    expect(cg.fillStyleCalls).toHaveLength(1);
    expect(cg.ops.filter((o) => o.kind === 'fillPath')).toHaveLength(6);
    expect(cg.nanCount).toBe(0);
  });
});

describe('P3-7 AshtideScene live renderWorld parity & fillStyle batching reduction', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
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

  it('renders 180 swarm_lod grunts (interior + boundary straddlers + active hit-flash) with 0 strokePath, 0 NaN, exact clipping/flash parity, and Canvas2D parity', () => {
    const { s, worldGfx } = createSceneHarness(false);
    try {
      const wg = worldGfx as WebGLRecordingGraphics;
      const ashers: Asher[] = [];
      for (let i = 0; i < 180; i += 1) {
        const col = i % 10;
        const row = Math.floor(i / 10);
        // Place most strictly interior, plus intentional left/right/top boundary straddlers
        let x = ROAD_LEFT + 32 + col * ((ROAD_RIGHT - ROAD_LEFT - 64) / 9);
        let y = TOP_ENGAGE_Y + 30 + row * 24;
        if (i === 0) x = ROAD_LEFT + 4; // left edge straddler
        if (i === 1) x = ROAD_RIGHT - 4; // right edge straddler
        if (i === 2) y = TOP_ENGAGE_Y + 3; // top edge straddler
        ashers.push(makeGrunt(1000 + i, x, y, 15));
      }
      s.sim.ashers = ashers;

      // Trigger controlled hard-hit flash on an interior swarm_lod grunt (#10)
      const flashTarget = ashers[10]!;
      s.hitFlashController.trigger(String(flashTarget.id), 0.9, true);

      // 1. Flash-ON renderWorld pass
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.renderWorld(1);

      expect(s.lastFrameSwarmLodCount).toBeGreaterThanOrEqual(150);
      expect(wg.strokePathCount).toBe(0);
      expect(wg.nanCount).toBe(0);
      expect(s.idStringCache.get(flashTarget.id)).toBe(String(flashTarget.id));

      // Flash-ON white hit-flash overlay (0xfffdf7) must be emitted as 3 interior wedge triangles
      const whiteFlashTris = wg.triangles.filter((t) => t.color === 0xfffdf7 && t.alpha > 0.01);
      expect(whiteFlashTris.length).toBe(3);

      // Every hull wedge triangle for all 180 grunts (including straddlers) must clip strictly inside highway
      const hullFillTris = wg.triangles.filter((t) => t.color === 0x4e5460 && t.alpha === 1);
      expect(hullFillTris.length).toBeGreaterThanOrEqual(180 * 3);
      for (const tri of hullFillTris) {
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
          expect(x).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
        }
      }

      // 2. Flash-OFF renderWorld pass: non-flash dark-backed outline cue on interior swarm_lod grunt
      // verifies HULL_VERTS_SCRATCH is populated on demand when controlledFlash.active fires!
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const isolatedG = new WebGLRecordingGraphics();
      s.drawAsher(isolatedG, flashTarget, flashTarget.x, flashTarget.y, 180, 'swarm_lod');
      expect(isolatedG.strokePathCount).toBe(0);
      expect(isolatedG.nanCount).toBe(0);
      // Hard-hit non-flash cue uses 0x0d1015 dark backing + 0x9fd4e8 cyan outline (5 edges x 2 tris = 10 tris each)
      const cueBackTris = isolatedG.triangles.filter((t) => t.color === 0x0d1015);
      const cueFgTris = isolatedG.triangles.filter((t) => t.color === 0x9fd4e8);
      expect(cueBackTris.length).toBe(10);
      expect(cueFgTris.length).toBe(10);
      // Interior spine (1 rect) + 2 eyes (2 rects) emitted directly via fillRect
      expect(isolatedG.rects.length).toBe(3);

      // 3. Canvas2D fallback draws interior & straddling swarm_lod grunts with strict highway clipping
      const c2d = new Canvas2DRecordingGraphics();
      s.drawAsher(c2d, ashers[0]!, ashers[0]!.x, ashers[0]!.y, 180, 'swarm_lod');
      s.drawAsher(c2d, ashers[10]!, ashers[10]!.x, ashers[10]!.y, 180, 'swarm_lod');
      expect(c2d.nanCount).toBe(0);
      const fillPaths = c2d.ops.filter((o) => o.kind === 'fillPath');
      expect(fillPaths.length).toBeGreaterThanOrEqual(4);
      for (const op of fillPaths) {
        expect(op.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(op.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        expect(op.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(op.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('eliminates redundant fillStyle switches across 60 sparks + shards + steam, chainSweeps, drawHordeSpecialFx, and Boss lunge_surge chevrons with 0 strokePath, 0 NaN, and exact painter order', () => {
    const { s, worldGfx, fxGfx } = createSceneHarness(false);
    try {
      const wg = worldGfx as WebGLRecordingGraphics;
      const fx = fxGfx as WebGLRecordingGraphics;

      // Baseline renderWorld with empty pools to measure turret/baseline fxGfx fillStyle calls
      s.renderWorld(1);
      const baselineFxFillStyles = fx.fillStyleCalls.length;

      // 1. 60 homogeneous sparks in renderWorld -> strictly +1 fx.fillStyle call (was +60, 59 saved!)
      for (let i = 0; i < 60; i += 1) {
        const slot = s.particles[i]!;
        slot.active = true;
        slot.kind = 'spark';
        slot.x = 140 + (i % 12) * 24;
        slot.y = 240 + Math.floor(i / 12) * 36;
        slot.vx = 100;
        slot.vy = -120;
        slot.size = 4;
        slot.color = 0xfbbf24;
        slot.alpha = 0.8;
        slot.elapsedMs = 40;
        slot.lifeMs = 240;
        slot.rotation = 0;
        slot.vRot = 0;
        slot.priority = 1;
        slot.clipToHighway = true;
      }
      s.renderWorld(1);
      expect(fx.strokePathCount).toBe(0);
      expect(fx.nanCount).toBe(0);
      const sparksAddedFillStyles = fx.fillStyleCalls.length - baselineFxFillStyles;
      expect(sparksAddedFillStyles).toBe(1);
      // All 60 sparks still emitted 2 triangles each = 120 triangles
      const sparkTris = fx.triangles.filter((t) => t.color === 0xfbbf24);
      expect(sparkTris.length).toBeGreaterThanOrEqual(120);

      // 1b. Mix sparks -> steam -> homogeneous shards -> homogeneous sparks (verifies steam never leaves stale fillStyle)
      const steamSlot = s.particles[60]!;
      steamSlot.active = true;
      steamSlot.kind = 'steam';
      steamSlot.x = 270;
      steamSlot.y = 700;
      steamSlot.vx = 0;
      steamSlot.vy = -20;
      steamSlot.size = 10;
      steamSlot.color = 0xcbd5e1;
      steamSlot.alpha = 0.6;
      steamSlot.elapsedMs = 80;
      steamSlot.lifeMs = 400;
      steamSlot.rotation = 0;
      steamSlot.vRot = 0;
      steamSlot.priority = 1;

      for (let i = 61; i < 71; i += 1) {
        const sh = s.particles[i]!;
        sh.active = true;
        sh.kind = 'shard';
        sh.x = 160 + (i - 61) * 20;
        sh.y = 380;
        sh.vx = 20;
        sh.vy = 20;
        sh.size = 6;
        sh.color = 0xffd84a;
        sh.alpha = 0.9;
        sh.elapsedMs = 30;
        sh.lifeMs = 300;
        sh.rotation = 0.4;
        sh.vRot = 0;
        sh.priority = 1;
        sh.clipToHighway = true;
      }
      for (let i = 71; i < 80; i += 1) {
        const sp = s.particles[i]!;
        sp.active = true;
        sp.kind = 'spark';
        sp.x = 160 + (i - 71) * 20;
        sp.y = 440;
        sp.vx = 80;
        sp.vy = -80;
        sp.size = 4;
        sp.color = 0xfbbf24;
        sp.alpha = 0.8;
        sp.elapsedMs = 40;
        sp.lifeMs = 240;
        sp.rotation = 0;
        sp.vRot = 0;
        sp.priority = 1;
        sp.clipToHighway = true;
      }
      s.renderWorld(1);
      // 1 (60 sparks) + 2 (steam outer + inner) + 1 (10 shards) + 1 (9 trailing sparks) = 5 (was 81, 76 saved!)
      const mixedParticlesAddedFillStyles = fx.fillStyleCalls.length - baselineFxFillStyles;
      expect(mixedParticlesAddedFillStyles).toBe(5);
      // Verify trailing sparks actually received 0xfbbf24 (not stale shard color 0xffd84a!)
      const trailingSparkStyleCalls = fx.fillStyleCalls.filter((c) => c.color === 0xfbbf24);
      expect(trailingSparkStyleCalls.length).toBeGreaterThanOrEqual(2);

      // Clear particles before testing chainSweeps
      for (let i = 0; i < s.particles.length; i += 1) {
        s.particles[i]!.active = false;
      }

      // 2. Multi-segment chainSweep (6 points = 5 segments, Flash-ON):
      // Before: 1 cloud + 5 dark + 5 outer + 5 inner = 16 fillStyle calls.
      // After:  1 cloud + 1 dark + 1 outer + 1 inner = 4 fillStyle calls (12 saved!).
      const sweep = s.chainSweeps[0]!;
      sweep.active = true;
      sweep.tier = 'collapse';
      sweep.x = 270;
      sweep.y = 400;
      sweep.spanRadius = 48;
      sweep.ringAlpha = 0.96;
      sweep.bright = true;
      sweep.pointCount = 6;
      sweep.elapsedMs = 40;
      sweep.lifeMs = 300;
      const pts: Array<[number, number]> = [
        [170, 360],
        [210, 385],
        [250, 370],
        [290, 415],
        [330, 395],
        [370, 430],
      ];
      for (let p = 0; p < pts.length; p += 1) {
        sweep.xs[p] = pts[p]![0];
        sweep.ys[p] = pts[p]![1];
      }
      s.renderWorld(1);
      expect(fx.strokePathCount).toBe(0);
      expect(fx.nanCount).toBe(0);
      const chainSweepAddedFillStyles = fx.fillStyleCalls.length - baselineFxFillStyles;
      expect(chainSweepAddedFillStyles).toBe(4);
      // Verify all 5 outer + 5 inner segments still emitted (10 tris each) and ALL outer precede ALL inner (P3-1)
      const outerSweepTris = fx.triangles.filter((t) => t.color === 0xfbbf24);
      const innerSweepTris = fx.triangles.filter((t) => t.color === 0xfef3c7);
      expect(outerSweepTris.length).toBe(10);
      expect(innerSweepTris.length).toBe(10);
      expect(Math.max(...outerSweepTris.map((t) => t.order))).toBeLessThan(
        Math.min(...innerSweepTris.map((t) => t.order)),
      );
      sweep.active = false;

      // 3. drawHordeSpecialFx (heat diamond + 3-way split + volatile detonation + kiln-ram enrage)
      // Verify Global Pass-1 (dark backing) strictly precedes Global Pass-2 (foreground) on each bright channel.
      const a11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1,
      };
      const hordeChannels: ReadonlyArray<{ label: string; trigger: () => void }> = [
        {
          label: 'heat-impact',
          trigger: () => {
            s.hordeSpecialFx.triggerSpitterAttack(270, 360, 270, 560, a11y, 'heat');
            s.hordeSpecialFx.update(175, a11y);
          },
        },
        {
          label: 'split',
          trigger: () => s.hordeSpecialFx.triggerSplitterRupture(200, 400, 16, a11y, 3),
        },
        {
          label: 'volatile',
          trigger: () => s.hordeSpecialFx.triggerVolatileDetonation(340, 420, 36, a11y, 12),
        },
        {
          label: 'enrage',
          trigger: () => s.hordeSpecialFx.triggerEnrageIgnition(270, 310, 18, a11y),
        },
      ];
      for (const ch of hordeChannels) {
        s.hordeSpecialFx.reset();
        ch.trigger();
        const hordeFx = new WebGLRecordingGraphics();
        s.drawHordeSpecialFx(hordeFx, true);
        expect(hordeFx.strokePathCount, `P3-1 ${ch.label} 0 strokePath`).toBe(0);
        expect(hordeFx.nanCount, `P3-1 ${ch.label} 0 NaN`).toBe(0);
        const regBack = hordeFx.triangles.filter((t) => t.color === 0x0d1015);
        const regFg = hordeFx.triangles.filter((t) => t.color !== 0x0d1015);
        expect(regBack.length, `P3-1 ${ch.label} emits dark backing tris`).toBeGreaterThan(0);
        expect(regFg.length, `P3-1 ${ch.label} emits foreground tris`).toBeGreaterThan(0);
        expect(
          Math.max(...regBack.map((t) => t.order)),
          `P3-1 ${ch.label}: all dark backing precedes all foreground`,
        ).toBeLessThan(Math.min(...regFg.map((t) => t.order)));
      }

      // 4. Boss lunge_surge 3-chevron telegraph:
      // 6 backing arms (0x0d1015 @ 0.86) share strictly 1 fillStyle (was 6, 5 saved!)
      // and all 6 backing arms paint strictly BEFORE all 6 foreground arms.
      const boss = makeBoss({
        x: 270,
        y: 260,
        radius: 38,
        speed: 65,
        formIndex: 3,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 50,
      });
      const bossG = new WebGLRecordingGraphics();
      s.drawAsher(bossG, boss, boss.x, boss.y, 1, 'elite', true);
      expect(bossG.strokePathCount).toBe(0);
      expect(bossG.nanCount).toBe(0);

      const rBoss = computeBossVisualRadius(boss.radius);
      const interruptArcR = rBoss + 24;
      // [R38-4] main uses BOSS_RING_BACKING_ALPHA = 0.85; batched per-chevron reduces 12 fillStyle switches -> <= 6
      const chevronBackTris = bossG.triangles.filter(
        (t) =>
          t.color === 0x0d1015 &&
          Math.abs(t.alpha - 0.85) < 1e-4 &&
          Math.min(t.y0, t.y1, t.y2) >= boss.y + interruptArcR + 7,
      );
      // 3 chevrons x 2 arms x 2 tris = 12 backing triangles
      expect(chevronBackTris).toHaveLength(12);

      const minBackOrder = Math.min(...chevronBackTris.map((t) => t.order));
      const maxBackOrder = Math.max(...chevronBackTris.map((t) => t.order));
      const chevronFgTris = bossG.triangles.filter(
        (t) =>
          t.color !== 0x0d1015 &&
          t.order > minBackOrder &&
          Math.min(t.y0, t.y1, t.y2) >= boss.y + interruptArcR + 7,
      );
      expect(chevronFgTris).toHaveLength(12);
      const maxFgOrder = Math.max(...chevronFgTris.map((t) => t.order));
      // Total fillStyle switches across all 3 chevrons (12 arm draws) <= 6 (2 per chevron instead of 4 per chevron!)
      const chevronStyleCalls = bossG.fillStyleCalls.filter(
        (c) => c.order >= minBackOrder - 1 && c.order < maxFgOrder,
      );
      expect(chevronStyleCalls.length).toBeGreaterThanOrEqual(2);
      expect(chevronStyleCalls.length).toBeLessThanOrEqual(6);
      expect(minBackOrder).toBeLessThan(Math.min(...chevronFgTris.map((t) => t.order)));
      expect(maxBackOrder).toBeLessThan(maxFgOrder);

      // 5. Combined stress renderWorld frame (180 swarm_lod + 60 sparks + chainSweep + hordeSpecialFx + lunge_surge boss)
      const stressAshers: Asher[] = [boss];
      for (let i = 0; i < 180; i += 1) {
        stressAshers.push(
          makeGrunt(
            2000 + i,
            ROAD_LEFT + 32 + (i % 10) * 40,
            TOP_ENGAGE_Y + 30 + Math.floor(i / 10) * 24,
            15,
          ),
        );
      }
      s.sim.ashers = stressAshers;
      for (let i = 0; i < 60; i += 1) {
        s.particles[i]!.active = true;
      }
      sweep.active = true;
      s.renderWorld(1);
      expect(wg.strokePathCount).toBe(0);
      expect(wg.nanCount).toBe(0);
      expect(fx.strokePathCount).toBe(0);
      expect(fx.nanCount).toBe(0);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[R1 Audit P1-1, P1-2, P2-1, P2-2, P3-3] guards fillThickLineBatched against 1e308/1e160 overflow, boundary/corner grazing, incapable graphics, and particles NaN ghost draws', () => {
    const scratch = createFillStyleBatchScratch();

    // P1-1a: -1e308 -> +1e308 overflows dx to +Infinity -> must return false, 0 fillStyle, 0 triangles, scratch untouched
    const wg1 = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    expect(fillThickLineBatched(wg1, -1e308, 100, 1e308, 100, 4, 0xfbbf24, 0.9, scratch)).toBe(false);
    expect(wg1.fillStyleCalls).toHaveLength(0);
    expect(wg1.triangles).toHaveLength(0);
    expect(wg1.nanCount).toBe(0);
    expect(scratch.hasStyle).toBe(false);

    // P1-1b: Short segment with width=1e308 -> finite unit normal * halfW must emit finite non-NaN quad (or reject cleanly), NEVER NaN/Infinity!
    const wg2 = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    const drewHugeW = fillThickLineBatched(wg2, 200, 300, 200 + 1e-4, 300, 1e308, 0xfbbf24, 0.9, scratch);
    expect(wg2.nanCount, 'P1-1b: zero NaN/Infinity emitted for short segment + huge width').toBe(0);
    if (drewHugeW) {
      expect(wg2.triangles.length).toBe(2);
    } else {
      expect(wg2.fillStyleCalls).toHaveLength(0);
      expect(scratch.hasStyle).toBe(false);
    }

    // P1-1c: Huge coordinate 1e160 crossing HIGHWAY_CLIP must NOT collapse 4px width to a 0px sliver (Math.hypot avoids lenSq overflow!)
    const wg3 = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    expect(fillThickLineBatched(wg3, 200, 300, 1e160, 300, 4, 0xfbbf24, 0.9, scratch, HIGHWAY_CLIP)).toBe(true);
    expect(wg3.nanCount).toBe(0);
    expect(wg3.triangles.length).toBeGreaterThanOrEqual(2);
    let minY3 = Infinity;
    let maxY3 = -Infinity;
    for (const t of wg3.triangles) {
      minY3 = Math.min(minY3, t.y0, t.y1, t.y2);
      maxY3 = Math.max(maxY3, t.y0, t.y1, t.y2);
    }
    expect(maxY3 - minY3, 'P1-1c: 4px line at x=1e160 preserves exact 4px thickness inside clip').toBeCloseTo(4, 3);

    // P1-2a: Edge grazing minX (qMaxX === minX) -> must return false, 0 fillStyle, 0 triangles, scratch untouched
    const wgGrazeEdge = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    expect(
      fillThickLineBatched(
        wgGrazeEdge,
        ROAD_LEFT - 2,
        300,
        ROAD_LEFT - 2,
        400,
        4,
        0xff0000,
        0.9,
        scratch,
        HIGHWAY_CLIP,
      ),
    ).toBe(false);
    expect(wgGrazeEdge.fillStyleCalls).toHaveLength(0);
    expect(wgGrazeEdge.triangles).toHaveLength(0);
    expect(scratch.hasStyle).toBe(false);

    // P1-2b (Audit #4 P1): Diagonal corner grazing whose AABB STRICTLY overlaps HIGHWAY_CLIP
    // (must bypass line 320 AABB reject and genuinely exercise Sutherland-Hodgman + post-clip area2 guard!)
    const wgGrazeCorner = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    const halfDiag = 2 * Math.SQRT2;
    // Centerline passes through (ROAD_LEFT - halfDiag, TOP_ENGAGE_Y - halfDiag) with slope -1 and halfW=4;
    // endpoints at (-10, +10) and (+10, -10) along the diagonal strictly straddle x=ROAD_LEFT and y=TOP_ENGAGE_Y,
    // while the right-lower edge lies exactly on x + y = ROAD_LEFT + TOP_ENGAGE_Y (single point intersection at corner).
    expect(
      fillThickLineBatched(
        wgGrazeCorner,
        ROAD_LEFT - halfDiag - 10,
        TOP_ENGAGE_Y - halfDiag + 10,
        ROAD_LEFT - halfDiag + 10,
        TOP_ENGAGE_Y - halfDiag - 10,
        8,
        0xff0000,
        0.9,
        scratch,
        HIGHWAY_CLIP,
      ),
    ).toBe(false);
    expect(wgGrazeCorner.fillStyleCalls).toHaveLength(0);
    expect(wgGrazeCorner.triangles).toHaveLength(0);
    expect(scratch.hasStyle).toBe(false);

    // P1-2c (Audit #4 P1): Sub-epsilon corner sliver (+1e-6 nudge -> clipped triangle count===3 with area2 < 1e-6)
    // specifically requires post-clip area2 rejection (fails if lines 384-396 are deleted!).
    const wgCornerSliver = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    expect(
      fillThickLineBatched(
        wgCornerSliver,
        ROAD_LEFT - halfDiag - 10 + 1e-5,
        TOP_ENGAGE_Y - halfDiag + 10 + 1e-5,
        ROAD_LEFT - halfDiag + 10 + 1e-5,
        TOP_ENGAGE_Y - halfDiag - 10 + 1e-5,
        8,
        0xff0000,
        0.9,
        scratch,
        HIGHWAY_CLIP,
      ),
    ).toBe(false);
    expect(wgCornerSliver.fillStyleCalls).toHaveLength(0);
    expect(wgCornerSliver.triangles).toHaveLength(0);
    expect(scratch.hasStyle).toBe(false);

    // Audit #4 P1: Huge finite clip box (1e160) straddling valid diagonal must NOT drop due to unscaled area2 overflow!
    const wgHugeClip = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    const hugeClip: TurretClipBounds = { minX: -1e160, maxX: 1e160, minY: -1e160, maxY: 1e160 };
    expect(
      fillThickLineBatched(
        wgHugeClip,
        -1.5e160,
        -1.5e160,
        1.5e160,
        1.5e160,
        1e150,
        0xfbbf24,
        0.9,
        scratch,
        hugeClip,
      ),
      'Audit #4 P1: valid diagonal across huge finite clipBounds must draw instead of dropping on area2 overflow',
    ).toBe(true);
    expect(wgHugeClip.nanCount).toBe(0);
    expect(wgHugeClip.triangles.length).toBeGreaterThanOrEqual(2);

    // R1 P2: High-aspect-ratio valid line (width=4 inside 1e160 clip box & 1e101x1000 clip box) must NOT drop via isotropic invScale!
    const wgHighAspect1 = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    expect(
      fillThickLineBatched(
        wgHighAspect1,
        -1.5e160,
        300,
        1.5e160,
        300,
        4,
        0xfbbf24,
        0.9,
        scratch,
        hugeClip,
      ),
      'R1 P2: valid 4px horizontal line spanning huge 1e160 clipBounds must draw',
    ).toBe(true);
    expect(wgHighAspect1.nanCount).toBe(0);
    expect(wgHighAspect1.triangles.length).toBeGreaterThanOrEqual(2);

    const wgHighAspect2 = new WebGLRecordingGraphics();
    resetFillStyleBatch(scratch);
    expect(
      fillThickLineBatched(
        wgHighAspect2,
        0,
        300,
        1e102,
        300,
        4,
        0xfbbf24,
        0.9,
        scratch,
        { minX: 0, maxX: 1e101, minY: 0, maxY: 1000 },
      ),
      'R1 P2: valid 4px line inside asymmetric 1e101x1000 clipBounds must draw',
    ).toBe(true);
    expect(wgHighAspect2.nanCount).toBe(0);
    expect(wgHighAspect2.triangles.length).toBeGreaterThanOrEqual(2);

    // P2-2: Incapable BatchGraphicsLike (fillStyle only, no fillTriangle / no Canvas2D path methods) -> false, 0 fillStyle, scratch untouched
    let incapableFillCalls = 0;
    const incapableG = {
      fillStyle: () => {
        incapableFillCalls += 1;
      },
    };
    resetFillStyleBatch(scratch);
    expect(fillThickLineBatched(incapableG, 200, 300, 260, 340, 4, 0xfbbf24, 0.9, scratch)).toBe(false);
    expect(incapableFillCalls).toBe(0);
    expect(scratch.hasStyle).toBe(false);
    expect(fillThickLineBatched(incapableG, ROAD_LEFT - 10, 300, ROAD_LEFT + 30, 300, 4, 0xfbbf24, 0.9, scratch, HIGHWAY_CLIP)).toBe(false);
    expect(incapableFillCalls).toBe(0);
    expect(scratch.hasStyle).toBe(false);

    // P2-1 & P3-3: Live particles loop must NEVER draw ghost geometry with stale spark color on NaN shard/steam,
    // and off-highway shards must NOT emit avoidable fillStyle switches!
    const { s, worldGfx, fxGfx } = createSceneHarness(false);
    try {
      const fx = fxGfx as WebGLRecordingGraphics;
      s.renderWorld(1);
      const baseCalls = fx.fillStyleCalls.length;
      const baseTris = fx.triangles.length;

      // Slot 0: valid gold spark (0xfbbf24)
      const sp = s.particles[0]!;
      sp.active = true;
      sp.kind = 'spark';
      sp.x = 220;
      sp.y = 320;
      sp.vx = 100;
      sp.vy = -80;
      sp.size = 4;
      sp.color = 0xfbbf24;
      sp.alpha = 0.8;
      sp.elapsedMs = 20;
      sp.lifeMs = 200;
      sp.rotation = 0;
      sp.vRot = 0;
      sp.priority = 1;
      sp.clipToHighway = true;

      // Slot 1: corrupted NaN-color shard (must emit 0 ghost triangles!)
      const badShard = s.particles[1]!;
      badShard.active = true;
      badShard.kind = 'shard';
      badShard.x = 260;
      badShard.y = 380;
      badShard.vx = 0;
      badShard.vy = 0;
      badShard.size = 8;
      badShard.color = Number.NaN;
      badShard.alpha = 0.9;
      badShard.elapsedMs = 10;
      badShard.lifeMs = 200;
      badShard.rotation = 0.3;
      badShard.vRot = 0;
      badShard.priority = 1;
      badShard.clipToHighway = true;

      // Slot 2: corrupted NaN-alpha steam (must emit 0 ghost disks!)
      const badSteam = s.particles[2]!;
      badSteam.active = true;
      badSteam.kind = 'steam';
      badSteam.x = 300;
      badSteam.y = 420;
      badSteam.vx = 0;
      badSteam.vy = -10;
      badSteam.size = 10;
      badSteam.color = 0xcbd5e1;
      badSteam.alpha = Number.NaN;
      badSteam.elapsedMs = 10;
      badSteam.lifeMs = 300;
      badSteam.rotation = 0;
      badSteam.vRot = 0;
      badSteam.priority = 1;

      // Slot 3: completely off-highway valid shard with distinct color (P3-3: must emit 0 fillStyle & 0 tris!)
      const offShard = s.particles[3]!;
      offShard.active = true;
      offShard.kind = 'shard';
      offShard.x = -120;
      offShard.y = 380;
      offShard.vx = 0;
      offShard.vy = 0;
      offShard.size = 8;
      offShard.color = 0x38bdf8;
      offShard.alpha = 0.9;
      offShard.elapsedMs = 10;
      offShard.lifeMs = 200;
      offShard.rotation = 0;
      offShard.vRot = 0;
      offShard.priority = 1;
      offShard.clipToHighway = true;

      // Slot 4 ([Audit P2-4]): NaN-color bright spark alongside valid bright spark (must emit 0 orphan dark backing bars!)
      const badSpark = s.particles[4]!;
      badSpark.active = true;
      badSpark.kind = 'spark';
      badSpark.x = 240;
      badSpark.y = 360;
      badSpark.vx = 100;
      badSpark.vy = -80;
      badSpark.size = 4;
      badSpark.color = Number.NaN;
      badSpark.alpha = 0.8;
      badSpark.elapsedMs = 20;
      badSpark.lifeMs = 200;
      badSpark.rotation = 0;
      badSpark.vRot = 0;
      badSpark.priority = 1;
      badSpark.clipToHighway = true;
      (badSpark as unknown as { bright?: boolean }).bright = true;

      // Slot 5 ([Audit P3]): overflowing rotated shard (x=1e308, size=1.7e308 -> sx1=+Infinity, sx3=-1.14e307 straddling clip; must emit 0 orphan fillStyle!)
      const hugeShard = s.particles[5]!;
      hugeShard.active = true;
      hugeShard.kind = 'shard';
      hugeShard.x = 1e308;
      hugeShard.y = 380;
      hugeShard.vx = 0;
      hugeShard.vy = 0;
      hugeShard.size = 1.7e308;
      hugeShard.color = 0x38bdf8;
      hugeShard.alpha = 0.9;
      hugeShard.elapsedMs = 10;
      hugeShard.lifeMs = 200;
      hugeShard.rotation = 0.4;
      hugeShard.vRot = 0;
      hugeShard.priority = 1;
      hugeShard.clipToHighway = true;

      // Also verify [Audit P2-6]: minimal Canvas2D graphics surface omitting optional closePath still renders via fillThickLineBatched
      let minimalFillPaths = 0;
      const minimalC2d = {
        fillStyle: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        fillPath: () => { minimalFillPaths += 1; },
      };
      const minBatch = createFillStyleBatchScratch();
      expect(
        fillThickLineBatched(minimalC2d, 120, 200, 320, 200, 4, 0xfbbf24, 0.9, minBatch, HIGHWAY_CLIP),
        'P2-6: fillThickLineBatched supports Canvas2D surfaces omitting optional closePath',
      ).toBe(true);
      expect(minimalFillPaths).toBe(1);

      const wg = worldGfx as WebGLRecordingGraphics;
      s.renderWorld(1);
      expect(fx.nanCount).toBe(0);
      expect(wg.nanCount).toBe(0);
      const sparkBackTris = [...wg.triangles, ...fx.triangles].filter(
        (t) => t.color === 0x0d1015 && Math.abs(t.alpha - 0.8 * 0.88) < 1e-4,
      );
      expect(sparkBackTris.length, 'P2-4: only 1 valid bright spark emits dark backing (2 tris, 0 orphan for NaN-color spark)').toBe(2);
      expect(fx.fillStyleCalls.length - baseCalls, 'P2-1/P3-3/P3: only valid spark emits fillStyle (1)').toBe(1);
      expect(fx.triangles.length - baseTris, 'P2-1/P3-3: only valid spark emits 2 triangles (0 ghost shard/steam)').toBe(2);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[Audit #3 P1 & Audit #6 P2] hardens fillThickLineFast overflow/AABB cull, batches ranged_barrage (<=4) & drawBarrageBolts (<=5), and skips off-highway hordeSpecialFx head styles', () => {
    // 1. Audit #3 P1: fillThickLineFast overflow / NaN / 0px sliver / off-highway AABB cull
    const g1 = new WebGLRecordingGraphics();
    fillThickLineFast(g1 as unknown as Phaser.GameObjects.Graphics, -1e308, 100, 1e308, 100, 4, 0xfbbf24, 0.9);
    expect(g1.nanCount, 'Audit #3: -1e308..+1e308 emits 0 NaN').toBe(0);
    expect(g1.fillStyleCalls, 'Audit #3: overflowing segment emits 0 fillStyle').toHaveLength(0);
    expect(g1.triangles, 'Audit #3: overflowing segment emits 0 triangles').toHaveLength(0);

    const g2 = new WebGLRecordingGraphics();
    fillThickLineFast(g2 as unknown as Phaser.GameObjects.Graphics, 200, 300, 200 + 1e-4, 300, 1e308, 0xfbbf24, 0.9);
    expect(g2.nanCount, 'Audit #3: short segment + 1e308 width emits 0 NaN/Infinity').toBe(0);

    const g3 = new WebGLRecordingGraphics();
    fillThickLineFast(g3 as unknown as Phaser.GameObjects.Graphics, 200, 300, 1e160, 300, 4, 0xfbbf24, 0.9, HIGHWAY_CLIP);
    expect(g3.nanCount).toBe(0);
    expect(g3.triangles.length).toBeGreaterThanOrEqual(2);
    let minY3 = Infinity;
    let maxY3 = -Infinity;
    for (const t of g3.triangles) {
      minY3 = Math.min(minY3, t.y0, t.y1, t.y2);
      maxY3 = Math.max(maxY3, t.y0, t.y1, t.y2);
    }
    expect(maxY3 - minY3, 'Audit #3: 1e160 segment preserves 4px thickness inside clip (no 0px sliver)').toBeCloseTo(4, 3);

    const gOff = new WebGLRecordingGraphics();
    fillThickLineFast(gOff as unknown as Phaser.GameObjects.Graphics, -100, 300, -20, 300, 4, 0xfbbf24, 0.9, HIGHWAY_CLIP);
    expect(gOff.fillStyleCalls, 'Audit #3: off-highway segment emits 0 fillStyle calls').toHaveLength(0);
    expect(gOff.triangles).toHaveLength(0);

    // 2. Audit #6 P2: ranged_barrage batches all dark beam/crossbar backings & foregrounds to <= 4 fillStyle switches (down from 18..36!)
    const { s } = createSceneHarness(false);
    try {
      const veil = makeBoss({
        id: 9601,
        x: 270,
        y: 260,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        formIndex: 3,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 50,
      });
      const bossG = new WebGLRecordingGraphics();
      s.drawAsher(bossG, veil, veil.x, veil.y, 1, 'elite', true);
      expect(bossG.strokePathCount).toBe(0);
      expect(bossG.nanCount).toBe(0);
      // Inspect crossbar & beam triangles at/near defense line (y >= defY - 14)
      const defY = s.sim.world.defenseLineY;
      const barrageTris = bossG.triangles.filter(
        (t) => Math.max(t.y0, t.y1, t.y2) >= defY - 14,
      );
      expect(barrageTris.length, 'multi-bolt barrage emits beams + crossbars (>= 18 quads = 36+ tris)').toBeGreaterThanOrEqual(36);
      const minBarrageOrder = Math.min(...barrageTris.map((t) => t.order));
      const maxBarrageOrder = Math.max(...barrageTris.map((t) => t.order));
      const barrageStyleCalls = bossG.fillStyleCalls.filter(
        (c) => c.order >= minBarrageOrder - 1 && c.order <= maxBarrageOrder,
      );
      expect(barrageStyleCalls.length, 'Audit #6: 6-bolt ranged_barrage uses <= 4 batched fillStyle switches instead of 36').toBeLessThanOrEqual(4);
      const beamBackTris = barrageTris.filter((t) => t.color === 0x0b0e14);
      const crossbarBackTris = barrageTris.filter((t) => t.color === 0x0d1015);
      const fgTris = barrageTris.filter((t) => t.color !== 0x0b0e14 && t.color !== 0x0d1015);
      expect(beamBackTris.length, 'ranged_barrage emits beam dark backings').toBeGreaterThanOrEqual(6);
      expect(crossbarBackTris.length, 'ranged_barrage emits crossbar dark backings').toBeGreaterThanOrEqual(12);
      expect(Math.max(...beamBackTris.map((t) => t.order)), 'Pass 1 beam backings precede all foregrounds').toBeLessThan(
        Math.min(...fgTris.map((t) => t.order)),
      );
      expect(Math.max(...crossbarBackTris.map((t) => t.order)), 'Pass 3 crossbar backings precede Pass 4 crossbar foregrounds').toBeLessThan(
        Math.max(...fgTris.map((t) => t.order)),
      );

      // 3. Audit #6 P2: 6-bolt simultaneous drawBarrageBolts volley batches to <= 5 fillStyle switches (down from 30!)
      const boltExt = s as unknown as {
        barrageBoltPool: Array<{ active: boolean; elapsedMs: number; lifeMs: number; sx: number; sy: number; tx: number; ty: number }>;
        drawBarrageBolts: (fx: WebGLRecordingGraphics, flashVisible: boolean, flashIntensity: number) => void;
      };
      for (const b of boltExt.barrageBoltPool) b.active = false;
      for (let i = 0; i < 6; i += 1) {
        const b = boltExt.barrageBoltPool[i]!;
        b.active = true;
        b.elapsedMs = 120;
        b.lifeMs = 360;
        b.sx = 150 + i * 48;
        b.sy = 240;
        b.tx = 150 + i * 48;
        b.ty = 760;
      }
      const boltG = new WebGLRecordingGraphics();
      boltExt.drawBarrageBolts(boltG, true, 1.0);
      expect(boltG.nanCount).toBe(0);
      expect(boltG.triangles.length, '6-bolt volley renders all trails (36) + 8-gon heads (72) = 108 tris').toBe(108);
      expect(boltG.fillStyleCalls.length, 'Audit #6: 6 simultaneous barrage bolts batch to <= 5 fillStyle calls instead of 30').toBeLessThanOrEqual(5);
      const boltBackTris = boltG.triangles.filter((t) => t.color === 0x0d1015);
      const boltFgTris = boltG.triangles.filter((t) => t.color !== 0x0d1015);
      const boltCoreTris = boltG.triangles.filter((t) => t.color === 0xfef08a);
      // 6-bolt volley: 12 fg shaft tris + 36 fg head octagon tris share boltColor (0xfbbf24); head octagons must cap core endpoints (P1-2)
      const boltHeadTris = boltG.triangles.filter((t) => t.color === 0xfbbf24).slice(12);
      expect(Math.max(...boltBackTris.map((t) => t.order)), 'Audit #6: all drawBarrageBolts backings precede all foregrounds').toBeLessThan(
        Math.min(...boltFgTris.map((t) => t.order)),
      );
      expect(boltCoreTris.length, '6 bolts emit 12 bright core tris').toBe(12);
      expect(boltHeadTris.length, '6 bolts emit 36 head octagon tris').toBe(36);
      expect(
        Math.max(...boltCoreTris.map((t) => t.order)),
        'P1-2: drawBarrageBolts bright cores (0xfef08a) must paint strictly BEFORE head octagons so head caps core cleanly',
      ).toBeLessThan(Math.min(...boltHeadTris.map((t) => t.order)));

      // 4. Audit #6 P2: Off-highway hordeSpecialFx spit bolt head emits 0 fillStyle calls
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(-120, 300, -120, 520, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 }, 'acid');
      s.hordeSpecialFx.update(80, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 });
      const offFxG = new WebGLRecordingGraphics();
      (s as unknown as { drawHordeSpecialFx: (g: WebGLRecordingGraphics, flash: boolean) => void }).drawHordeSpecialFx(offFxG, true);
      expect(offFxG.triangles, 'off-highway spit bolt emits 0 triangles').toHaveLength(0);
      expect(offFxG.fillStyleCalls, 'Audit #6: off-highway spit bolt head emits 0 wasted fillStyle calls').toHaveLength(0);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[Commit #29 · rapid_stream 3-pass batching] collapses 60 rapid_stream & redline projectiles from 120-180 fillStyle switches to <=3 with strict casing<sheath<core painter order, Canvas2D parity & NaN guards', () => {
    const { s, fxGfx } = createSceneHarness(false);
    try {
      const fx = fxGfx as WebGLRecordingGraphics;
      // 1. Baseline empty frame
      s.sim.projectiles = [];
      s.renderWorld(1);
      const baseCalls = fx.fillStyleCalls.length;
      const baseTris = fx.triangles.length;

      // 2. 60 homogeneous normal rapid_stream shots: 180 fillStyle -> 3 fillStyle (dark backing + outer sheath + bright core)!
      const normalShots = [];
      for (let i = 0; i < 60; i += 1) {
        normalShots.push({
          id: 5000 + i,
          x: ROAD_LEFT + 30 + (i % 10) * 40,
          y: TOP_ENGAGE_Y + 60 + Math.floor(i / 10) * 80,
          vx: 0,
          vy: -640,
          radius: 4,
          damage: 18,
          isCrit: false,
          piercedCount: 0,
          bouncedCount: 0,
          inRedline: false,
          isDeployableShot: false,
          delivery: 'rapid_stream',
        });
      }
      s.sim.projectiles = normalShots as unknown as SimState['projectiles'];
      s.renderWorld(1);
      expect(fx.nanCount).toBe(0);
      expect(fx.strokePathCount).toBe(0);
      expect(fx.triangles.length - baseTris, '60 normal shots emit 60*(2 dark + 2 outer + 2 core) = 360 tris').toBe(360);
      expect(fx.fillStyleCalls.length - baseCalls, '60 normal rapid_stream shots collapse 180 fillStyle -> 3').toBe(3);

      // 3. 60 redline rapid_stream shots: 180 fillStyle -> 3 fillStyle, AND ALL dark casings (0x0d1015) strictly before ALL outer sheaths (0xff451a) strictly before ALL bright cores (0xfde047)!
      const redlineShots = normalShots.map((p, idx) => ({
        ...p,
        id: 6000 + idx,
        inRedline: true,
      }));
      s.sim.projectiles = redlineShots as unknown as SimState['projectiles'];
      s.renderWorld(1);
      expect(fx.nanCount).toBe(0);
      expect(fx.strokePathCount).toBe(0);
      expect(fx.triangles.length - baseTris, '60 redline shots emit 60*(2 dark + 2 sheath + 2 core) = 360 tris').toBe(360);
      expect(fx.fillStyleCalls.length - baseCalls, '60 redline rapid_stream shots collapse 180 fillStyle -> 3').toBe(3);

      const darkTris = fx.triangles.filter((t) => t.color === 0x0d1015);
      const sheathTris = fx.triangles.filter((t) => t.color === 0xff451a);
      const coreTris = fx.triangles.filter((t) => t.color === 0xfde047);
      expect(darkTris).toHaveLength(120);
      expect(sheathTris).toHaveLength(120);
      expect(coreTris).toHaveLength(120);
      expect(
        Math.max(...darkTris.map((t) => t.order)),
        'ALL redline dark casings must paint strictly BEFORE ANY outer sheath (no neighbor notching)',
      ).toBeLessThan(Math.min(...sheathTris.map((t) => t.order)));
      expect(
        Math.max(...sheathTris.map((t) => t.order)),
        'ALL outer sheaths must paint strictly BEFORE ANY bright core',
      ).toBeLessThan(Math.min(...coreTris.map((t) => t.order)));

      // 4. Corrupted NaN/Infinity/off-highway projectiles emit 0 NaN & 0 extra fillStyle calls
      s.sim.projectiles = [
        { ...normalShots[0]!, id: 7001, x: Number.NaN, y: 400 },
        { ...normalShots[0]!, id: 7002, x: 270, y: 400, vx: Number.POSITIVE_INFINITY, vy: -600 },
        { ...normalShots[0]!, id: 7003, x: -200, y: 400, inRedline: true },
      ] as unknown as SimState['projectiles'];
      s.renderWorld(1);
      expect(fx.nanCount, 'corrupted NaN/Infinity projectiles emit 0 NaN').toBe(0);
      expect(fx.fillStyleCalls.length - baseCalls, 'corrupted/off-highway projectiles emit 0 extra fillStyle').toBe(0);
      expect(fx.triangles.length - baseTris, 'corrupted/off-highway projectiles emit 0 triangles').toBe(0);

      // 4b. [Audit P1-3] Mixed delivery: deployable rapid_stream pellets MUST paint strictly BEFORE hero deliveries (e.g., delayed_mortar / pierce_slug)
      // and all dark backings across both deliveries strictly precede all foregrounds.
      s.sim.projectiles = [
        {
          ...normalShots[0]!,
          id: 7101,
          x: 270,
          y: 440,
          isDeployableShot: true,
          delivery: undefined,
        },
        {
          ...normalShots[0]!,
          id: 7102,
          x: 270,
          y: 440,
          radius: 9,
          delivery: 'delayed_mortar',
          mortarTargetX: 270,
          mortarTargetY: 320,
          mortarStartX: 270,
          mortarStartY: 740,
          mortarFlightTicks: 30,
          mortarTotalTicks: 60,
        },
      ] as unknown as SimState['projectiles'];
      s.renderWorld(1);
      expect(fx.nanCount, 'P1-3 mixed delivery emits 0 NaN').toBe(0);
      // Deployable rapid_stream core uses 0xd8fff6 (Flash-ON 100%); mortar shell foreground uses amber/orange > 0x0d1015
      const deployCoreTris = fx.triangles.filter((t) => t.color === 0xd8fff6);
      const mortarFgTris = fx.triangles.filter(
        (t) =>
          t.color !== 0x0d1015 &&
          t.color !== 0x4de0c8 &&
          t.color !== 0xd8fff6 &&
          t.order >= baseTris &&
          Math.max(t.y0, t.y1, t.y2) < 620,
      );
      expect(deployCoreTris.length, 'P1-3 deployable rapid_stream core emitted').toBe(2);
      expect(mortarFgTris.length, 'P1-3 hero delayed_mortar foreground emitted').toBeGreaterThan(0);
      expect(
        Math.max(...deployCoreTris.map((t) => t.order)),
        'P1-3: minor deployable rapid_stream foreground must paint strictly BEFORE hero delayed_mortar foreground',
      ).toBeLessThan(Math.min(...mortarFgTris.map((t) => t.order)));
    } finally {
      s.events.emit('shutdown');
    }

    // 5. Canvas2D parity + >128 capacity growth (160 shots, zero crash, 0 projectile strokePath, 0 NaN)
    const { s: s2d, fxGfx: fx2dGfx } = createSceneHarness(true);
    try {
      const fx2d = fx2dGfx as Canvas2DRecordingGraphics;
      s2d.sim.projectiles = [];
      s2d.renderWorld(1);
      const base2dStrokePaths = fx2d.ops.filter((o) => o.kind === 'strokePath').length;
      const base2dFillPaths = fx2d.ops.filter((o) => o.kind === 'fillPath').length;
      const manyShots = [];
      for (let i = 0; i < 160; i += 1) {
        manyShots.push({
          id: 8000 + i,
          x: ROAD_LEFT + 30 + (i % 10) * 40,
          y: TOP_ENGAGE_Y + 40 + Math.floor(i / 10) * 42,
          vx: 0,
          vy: -640,
          radius: 4,
          damage: 18,
          isCrit: i % 5 === 0,
          piercedCount: 0,
          bouncedCount: i % 7 === 0 ? 1 : 0,
          inRedline: i % 2 === 0,
          isDeployableShot: false,
          delivery: 'rapid_stream',
        });
      }
      s2d.sim.projectiles = manyShots as unknown as SimState['projectiles'];
      s2d.renderWorld(1);
      expect(fx2d.nanCount).toBe(0);
      expect(
        fx2d.ops.filter((o) => o.kind === 'strokePath').length - base2dStrokePaths,
        'rapid_stream Canvas2D emits 0 extra strokePath ops',
      ).toBe(0);
      expect(
        fx2d.ops.filter((o) => o.kind === 'fillPath').length - base2dFillPaths,
      ).toBeGreaterThanOrEqual(160 * 3);
    } finally {
      s2d.events.emit('shutdown');
    }
  });

  it('wires resolveSwarmLodHullOutline + emitSwarmLodWedgeFast live in AshtideScene swarm_lod (rim slimming, depth ramp, non-declutter invariants, zero orphan fillStyle, straddle+Flash-OFF HULL_VERTS_SCRATCH parity & Canvas2D parity)', () => {
    const { s } = createSceneHarness(false);
    try {
      const r = 14;
      const cx = 270;
      const farY = 140;
      const midY = 540;

      const bboxOf = (tris: readonly RecordedTri[]) => {
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const t of tris) {
          minX = Math.min(minX, t.x0, t.x1, t.x2);
          maxX = Math.max(maxX, t.x0, t.x1, t.x2);
          minY = Math.min(minY, t.y0, t.y1, t.y2);
          maxY = Math.max(maxY, t.y0, t.y1, t.y2);
        }
        return { minX, maxX, minY, maxY };
      };

      // 1. Distant routine 5-vert crawler & sprinter: slimmed r + 1.15 outer rim & depth-ramped calm outline color
      const farCrawler = { ...makeGrunt(4101, cx, farY, r), kind: 'ash-dragger' } as unknown as Asher;
      const midCrawler = { ...makeGrunt(4102, cx, midY, r), kind: 'ash-dragger' } as unknown as Asher;
      const farSprinter = {
        ...makeGrunt(4103, cx, farY, r),
        kind: 'cinder-dart',
        archetype: 'sprinter',
      } as unknown as Asher;
      const midSprinter = {
        ...makeGrunt(4104, cx, midY, r),
        kind: 'cinder-dart',
        archetype: 'sprinter',
      } as unknown as Asher;

      for (const [label, unit, baseStroke, farHex, nearHex] of [
        ['far crawler', farCrawler, 0xa9aeb5, SWARM_LOD_CRAWLER_FAR_STROKE_HEX, SWARM_LOD_CRAWLER_NEAR_STROKE_HEX],
        ['mid crawler', midCrawler, 0xa9aeb5, SWARM_LOD_CRAWLER_FAR_STROKE_HEX, SWARM_LOD_CRAWLER_NEAR_STROKE_HEX],
        ['far sprinter', farSprinter, 0xf59e0b, SWARM_LOD_SPRINTER_FAR_STROKE_HEX, SWARM_LOD_SPRINTER_NEAR_STROKE_HEX],
        ['mid sprinter', midSprinter, 0xf59e0b, SWARM_LOD_SPRINTER_FAR_STROKE_HEX, SWARM_LOD_SPRINTER_NEAR_STROKE_HEX],
      ] as const) {
        const expected = resolveSwarmLodHullOutline(unit, 'swarm_lod', baseStroke, r, unit.y, DEFENSE_LINE_Y);
        expect(expected.isDecluttered, label).toBe(true);
        expect(expected.rimExpandPx, label).toBe(SWARM_LOD_ROUTINE_RIM_EXPAND_PX);
        expect(expected.strokeColor, `${label} calm color differs from standard`).not.toBe(baseStroke);
        expect(expected.strokeColor, `${label} within depth ramp`).toBeGreaterThanOrEqual(
          Math.min(farHex, nearHex),
        );
        expect(expected.strokeColor, `${label} within depth ramp`).toBeLessThanOrEqual(
          Math.max(farHex, nearHex),
        );

        const g = new WebGLRecordingGraphics();
        s.drawAsher(g, unit, unit.x, unit.y, 120, 'swarm_lod');
        expect(g.strokePathCount, label).toBe(0);
        expect(g.nanCount, label).toBe(0);

        const rimTris = g.triangles.filter((t) => t.color === expected.strokeColor && t.alpha === 1);
        expect(rimTris, `${label} emits exact 3 fast-path outer rim tris`).toHaveLength(3);
        const rimBox = bboxOf(rimTris);
        const slimRo = r + SWARM_LOD_ROUTINE_RIM_EXPAND_PX;
        expect(rimBox.minX, label).toBeCloseTo(cx - slimRo * 0.96, 6);
        expect(rimBox.maxX, label).toBeCloseTo(cx + slimRo * 0.96, 6);
        expect(rimBox.minY, label).toBeCloseTo(unit.y - slimRo * 0.82, 6);
        expect(rimBox.maxY, label).toBeCloseTo(unit.y + slimRo * 1.14, 6);

        // Bit-for-bit triangle coordinate parity with clipped reference wedge
        const refG = new WebGLRecordingGraphics();
        refG.fillStyle(expected.strokeColor, 1);
        emitReferenceSwarmWedgeWebGL(refG, unit.x, unit.y, slimRo, HIGHWAY_CLIP);
        for (let i = 0; i < 3; i += 1) {
          expect(Object.is(rimTris[i]!.x0, refG.triangles[i]!.x0), `${label} tri ${i} x0`).toBe(true);
          expect(Object.is(rimTris[i]!.y0, refG.triangles[i]!.y0), `${label} tri ${i} y0`).toBe(true);
          expect(Object.is(rimTris[i]!.x1, refG.triangles[i]!.x1), `${label} tri ${i} x1`).toBe(true);
          expect(Object.is(rimTris[i]!.y1, refG.triangles[i]!.y1), `${label} tri ${i} y1`).toBe(true);
          expect(Object.is(rimTris[i]!.x2, refG.triangles[i]!.x2), `${label} tri ${i} x2`).toBe(true);
          expect(Object.is(rimTris[i]!.y2, refG.triangles[i]!.y2), `${label} tri ${i} y2`).toBe(true);
        }
      }

      // 2. ZERO behavior change for #2 ash-mite (4-vert), #12 kiln-ram (6-vert), #7..#11 expansion species,
      // near-line grunts, elites/affixed, shielded/armored/enraged/volatile/heat/Bulwark/splitter units
      const fullRo = r + SWARM_LOD_DEFAULT_RIM_EXPAND_PX;

      // 2a. #2 ash-mite (4-vert diamond) retains exact r + 1.8 and untouched 0xf59e0b
      const mite = {
        ...makeGrunt(4110, cx, farY, r),
        kind: 'ash-mite',
        archetype: 'sprinter',
      } as unknown as Asher;
      const miteG = new WebGLRecordingGraphics();
      s.drawAsher(miteG, mite, mite.x, mite.y, 120, 'swarm_lod');
      const miteRim = miteG.triangles.filter((t) => t.color === 0xf59e0b && t.alpha === 1);
      expect(miteRim).toHaveLength(2); // 4-vert diamond = 2 fan triangles
      expect(bboxOf(miteRim).minX).toBeCloseTo(cx - fullRo * 1.04, 6);
      expect(bboxOf(miteRim).minY).toBeCloseTo(farY - fullRo * 0.82, 6);

      // 2b. #12 kiln-ram (6-vert anvil) retains exact r + 1.8 + dark backing rb = r + 3.4
      const kilnRam = {
        ...makeGrunt(4111, cx, farY, r),
        kind: 'kiln-ram',
        archetype: 'armored',
        armor: 14,
      } as unknown as Asher;
      const kilnG = new WebGLRecordingGraphics();
      s.drawAsher(kilnG, kilnRam, kilnRam.x, kilnRam.y, 120, 'swarm_lod');
      const kilnBack = kilnG.triangles.filter((t) => t.color === 0x0d1015 && t.alpha === 0.84);
      expect(kilnBack).toHaveLength(4); // 6-vert convex poly = 4 fan triangles
      expect(bboxOf(kilnBack).minY).toBeCloseTo(farY - (fullRo + 1.6) * 0.86, 6);

      // 2c. Untouched 5-vert units (near-line, shielded, armored>=12, enraged, volatile, heat, Bulwark, splitter, eliteAffix, #7..#11)
      const untouched5VertCases: Array<{ label: string; unit: Asher; expectedStroke: number }> = [
        {
          label: 'near-line crawler',
          unit: { ...makeGrunt(4120, cx, DEFENSE_LINE_Y - 220, r), kind: 'ash-dragger' } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: 'shielded crawler',
          unit: { ...makeGrunt(4121, cx, farY, r), kind: 'ash-dragger', shield: 30, maxShield: 30 } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: 'armored>=12 crawler',
          unit: { ...makeGrunt(4122, cx, farY, r), kind: 'ash-dragger', armor: 14 } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: 'enraged sprinter',
          unit: { ...makeGrunt(4123, cx, farY, r), kind: 'cinder-dart', archetype: 'sprinter', enraged: true } as unknown as Asher,
          expectedStroke: 0xf59e0b,
        },
        {
          label: 'volatile crawler',
          unit: { ...makeGrunt(4124, cx, farY, r), kind: 'ash-dragger', selfDestructOnAttack: true } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: 'heat-attack crawler',
          unit: { ...makeGrunt(4125, cx, farY, r), kind: 'ash-dragger', turretHeatOnHit: 12 } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: 'Bulwark emitter crawler',
          unit: {
            ...makeGrunt(4126, cx, farY, r),
            kind: 'ash-dragger',
            bulwarkAura: { radius: 100, damageReduction: 0.25 },
          } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: 'splitter crawler',
          unit: { ...makeGrunt(4127, cx, farY, r), kind: 'ash-dragger', splitIntoId: 'ash-mite' } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: 'eliteAffix crawler',
          unit: { ...makeGrunt(4128, cx, farY, r), kind: 'ash-dragger', eliteAffix: 'scorch-wake' } as unknown as Asher,
          expectedStroke: 0xa9aeb5,
        },
        {
          label: '#7 slag-aegis (needsHullDarkBacking)',
          unit: { ...makeGrunt(4129, cx, farY, r), kind: 'slag-aegis', archetype: 'armored', armor: 14, shield: 40, maxShield: 40 } as unknown as Asher,
          expectedStroke: 0xcbd5e1, // Flash=1.0 default harness
        },
        {
          label: '#8 scorch-hexer (needsHullDarkBacking)',
          unit: { ...makeGrunt(4130, cx, farY, r), kind: 'scorch-hexer', archetype: 'spitter' } as unknown as Asher,
          expectedStroke: 0xfba83c,
        },
        {
          label: '#9 ash-warder (needsHullDarkBacking)',
          unit: {
            ...makeGrunt(4131, cx, farY, r),
            kind: 'ash-warder',
            archetype: 'crawler',
            bulwarkAura: { radius: 96, damageReduction: 0.3 },
          } as unknown as Asher,
          expectedStroke: 0x2dd4bf,
        },
        {
          label: '#10 flare-skitter (needsHullDarkBacking)',
          unit: { ...makeGrunt(4132, cx, farY, r), kind: 'flare-skitter', archetype: 'sprinter' } as unknown as Asher,
          expectedStroke: 0xfba83c,
        },
        {
          label: '#11 cinder-brood (needsHullDarkBacking)',
          unit: { ...makeGrunt(4133, cx, farY, r), kind: 'cinder-brood', archetype: 'splitter', splitIntoId: 'ash-mite' } as unknown as Asher,
          expectedStroke: CINDER_BROOD_RIM_FLASH_HEX,
        },
      ];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      for (const tc of untouched5VertCases) {
        const g = new WebGLRecordingGraphics();
        s.drawAsher(g, tc.unit, tc.unit.x, tc.unit.y, 120, 'swarm_lod');
        expect(g.strokePathCount, tc.label).toBe(0);
        expect(g.nanCount, tc.label).toBe(0);
        const rimTris = g.triangles.filter((t) => t.color === tc.expectedStroke && t.alpha === 1);
        expect(rimTris.length, `${tc.label} untouched rim tris`).toBeGreaterThanOrEqual(3);
        const rimBox = bboxOf(rimTris.slice(0, 3));
        expect(rimBox.minX, `${tc.label} keeps full r + 1.8`).toBeCloseTo(cx - fullRo * 0.96, 5);
        expect(rimBox.minY, `${tc.label} keeps full r + 1.8 top`).toBeCloseTo(tc.unit.y - fullRo * 0.82, 5);
      }

      // 3. Outer-straddles / inner-interior boundary case + Flash-OFF on-demand HULL_VERTS_SCRATCH population
      // & Flash-ON white hit-flash fast-path + straddle clipping parity!
      // Place grunt so outer slim rim (r + 1.15) straddles ROAD_LEFT while inner hull (r) stays strictly inside ROAD_LEFT.
      const straddleCx = ROAD_LEFT + r * 0.96 + 0.4;
      const straddleGrunt = { ...makeGrunt(4140, straddleCx, 260, r), kind: 'ash-dragger' } as unknown as Asher;
      s.hitFlashController.trigger(String(straddleGrunt.id), 0.9, true);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const straddleG = new WebGLRecordingGraphics();
      s.drawAsher(straddleG, straddleGrunt, straddleGrunt.x, straddleGrunt.y, 120, 'swarm_lod');
      expect(straddleG.strokePathCount).toBe(0);
      expect(straddleG.nanCount).toBe(0);
      // Outer rim clipped strictly >= ROAD_LEFT; inner hull uses fast path; Flash-OFF cue populated on demand at inner radius r!
      const cueBackTris = straddleG.triangles.filter((t) => t.color === 0x0d1015);
      const cueFgTris = straddleG.triangles.filter((t) => t.color === 0x9fd4e8);
      // 5 edges x 2 tris = 10 base tris, plus extra tris when the 2.2px/4.0px stroke clips against ROAD_LEFT
      expect(cueBackTris.length).toBeGreaterThanOrEqual(10);
      expect(cueFgTris.length).toBeGreaterThanOrEqual(10);
      // Verify cue outline is centered at inner radius r (top edge at cy - r * 0.82 - 1.1, NOT stale wedgeRo!)
      const cueTopMinY = Math.min(...cueFgTris.map((t) => Math.min(t.y0, t.y1, t.y2)));
      const innerTopY = straddleGrunt.y - r * 0.82;
      expect(cueTopMinY).toBeCloseTo(innerTopY - 1.1, 4);
      for (const t of straddleG.triangles) {
        expect(Math.min(t.x0, t.x1, t.x2)).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
      }

      // 3b. Flash-ON white hit-flash fast-path bit-for-bit parity on interior grunt + clipped fallback on inner-straddling grunt
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const flashInteriorG = new WebGLRecordingGraphics();
      s.hitFlashController.trigger(String(farCrawler.id), 0.9, true);
      s.drawAsher(flashInteriorG, farCrawler, farCrawler.x, farCrawler.y, 120, 'swarm_lod');
      const whiteFastTris = flashInteriorG.triangles.filter((t) => t.color === 0xfffdf7 && t.alpha > 0.01);
      expect(whiteFastTris).toHaveLength(3);
      const refWhiteG = new WebGLRecordingGraphics();
      refWhiteG.fillStyle(0xfffdf7, whiteFastTris[0]!.alpha);
      emitReferenceSwarmWedgeWebGL(refWhiteG, farCrawler.x, farCrawler.y, r, HIGHWAY_CLIP);
      for (let i = 0; i < 3; i += 1) {
        expect(Object.is(whiteFastTris[i]!.x0, refWhiteG.triangles[i]!.x0)).toBe(true);
        expect(Object.is(whiteFastTris[i]!.y0, refWhiteG.triangles[i]!.y0)).toBe(true);
        expect(Object.is(whiteFastTris[i]!.x1, refWhiteG.triangles[i]!.x1)).toBe(true);
        expect(Object.is(whiteFastTris[i]!.y1, refWhiteG.triangles[i]!.y1)).toBe(true);
        expect(Object.is(whiteFastTris[i]!.x2, refWhiteG.triangles[i]!.x2)).toBe(true);
        expect(Object.is(whiteFastTris[i]!.y2, refWhiteG.triangles[i]!.y2)).toBe(true);
      }

      const deepStraddleGrunt = { ...makeGrunt(4142, ROAD_LEFT + 4, 260, r), kind: 'ash-dragger' } as unknown as Asher;
      s.hitFlashController.trigger(String(deepStraddleGrunt.id), 0.9, true);
      const deepStraddleG = new WebGLRecordingGraphics();
      s.drawAsher(deepStraddleG, deepStraddleGrunt, deepStraddleGrunt.x, deepStraddleGrunt.y, 120, 'swarm_lod');
      const whiteClippedTris = deepStraddleG.triangles.filter((t) => t.color === 0xfffdf7 && t.alpha > 0.01);
      expect(whiteClippedTris.length).toBeGreaterThanOrEqual(3);
      for (const t of whiteClippedTris) {
        expect(Math.min(t.x0, t.x1, t.x2)).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(Math.max(t.x0, t.x1, t.x2)).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }

      // 4. Fully occluded grunt above bodyClip emits 0 triangles & 0 orphan fillStyle (even with active hit-flash)
      const occludedGrunt = { ...makeGrunt(4141, cx, TOP_ENGAGE_Y - 40, r), kind: 'ash-dragger' } as unknown as Asher;
      s.hitFlashController.trigger(String(occludedGrunt.id), 0.9, true);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      const occG = new WebGLRecordingGraphics();
      s.drawAsher(occG, occludedGrunt, occludedGrunt.x, occludedGrunt.y, 120, 'swarm_lod');
      expect(occG.triangles).toHaveLength(0);
      expect(occG.fillStyleCalls).toHaveLength(0);
      expect(occG.nanCount).toBe(0);

      // 5. Canvas2D parity for interior + boundary-straddling decluttered crawler & sprinter
      const c2d = new Canvas2DRecordingGraphics();
      const expectedFarCrawler = resolveSwarmLodHullOutline(farCrawler, 'swarm_lod', 0xa9aeb5, r, farY, DEFENSE_LINE_Y);
      const expectedFarSprinter = resolveSwarmLodHullOutline(farSprinter, 'swarm_lod', 0xf59e0b, r, farY, DEFENSE_LINE_Y);
      s.drawAsher(c2d, farCrawler, farCrawler.x, farCrawler.y, 120, 'swarm_lod');
      s.drawAsher(c2d, farSprinter, farSprinter.x, farSprinter.y, 120, 'swarm_lod');
      s.drawAsher(c2d, straddleGrunt, straddleGrunt.x, straddleGrunt.y, 120, 'swarm_lod');
      expect(c2d.nanCount).toBe(0);
      expect(c2d.ops.filter((o) => o.kind === 'strokePath')).toHaveLength(0);
      const c2dCrawlerRim = c2d.ops.find((o) => o.kind === 'fillPath' && o.color === expectedFarCrawler.strokeColor);
      const c2dSprinterRim = c2d.ops.find((o) => o.kind === 'fillPath' && o.color === expectedFarSprinter.strokeColor);
      expect(c2dCrawlerRim).toBeDefined();
      expect(c2dSprinterRim).toBeDefined();
      expect(c2dCrawlerRim!.maxX - c2dCrawlerRim!.minX).toBeCloseTo((r + SWARM_LOD_ROUTINE_RIM_EXPAND_PX) * 1.92, 5);
      expect(c2dSprinterRim!.maxX - c2dSprinterRim!.minX).toBeCloseTo((r + SWARM_LOD_ROUTINE_RIM_EXPAND_PX) * 1.92, 5);
      for (const op of c2d.ops.filter((o) => o.kind === 'fillPath')) {
        expect(op.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(op.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
        expect(op.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(op.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }

      // [R3 Audit Part B #3 (P2)]: resolveSwarmLodHullOutline enforces its own non-declutter invariant for eliteAffix units
      const affixedCrawlerOutline = resolveSwarmLodHullOutline(
        {
          archetype: 'crawler',
          kind: 'ash-dragger',
          isBoss: false,
          y: 140,
          radius: 14,
          eliteAffix: 'scorch-wake',
        },
        'swarm_lod',
        0xa9aeb5,
        14,
        140,
        DEFENSE_LINE_Y,
      );
      expect(affixedCrawlerOutline.isDecluttered).toBe(false);
      expect(affixedCrawlerOutline.outerRadius).toBeCloseTo(15.8, 5);
      expect(affixedCrawlerOutline.strokeColor).toBe(0xa9aeb5);
    } finally {
      s.events.emit('shutdown');
    }
  });
});
