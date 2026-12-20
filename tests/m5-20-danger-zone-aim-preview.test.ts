import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  TURRET_AIM_PREVIEW_PULSE_HZ,
  createBulwarkAuraToneScratch,
  drawTurretAimPreview,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  turretDefToSimSpec,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Constants & Reference Palettes
// ---------------------------------------------------------------------------

const AIM_PREVIEW_BACKING_COLOR = 0x0d1015;
const AIM_PREVIEW_BACKING_ALPHA = 0.85;

const COLOR_OVERHEAT_STEADY = 0xfca474;
const COLOR_OVERHEAT_FLASH = 0xffb48a;
const COLOR_REDLINE_STEADY = 0xf2a33c;
const COLOR_LANCE_GOLD_STEADY = 0xf2a63d;

const ALL_SIX_TURRETS = [
  { id: 'ashrain' as const, delivery: 'rapid_stream' as const, hasOverheatExpansion: true, coldOrNormalHex: 0x72c2f0, redlineHex: COLOR_REDLINE_STEADY },
  { id: 'ridgebreaker' as const, delivery: 'pierce_slug' as const, hasOverheatExpansion: true, coldOrNormalHex: 0xd9cbb5, redlineHex: COLOR_REDLINE_STEADY },
  { id: 'mawbore' as const, delivery: 'breach_scatter' as const, hasOverheatExpansion: true, coldOrNormalHex: 0xf2a84b, redlineHex: COLOR_REDLINE_STEADY },
  { id: 'ashlance' as const, delivery: 'escalating_lance' as const, hasOverheatExpansion: true, coldOrNormalHex: 0x62c4f2, redlineHex: COLOR_LANCE_GOLD_STEADY },
  { id: 'cinderlob' as const, delivery: 'delayed_mortar' as const, hasOverheatExpansion: false, coldOrNormalHex: 0xf5a646, redlineHex: COLOR_REDLINE_STEADY },
  { id: 'tidereel' as const, delivery: 'returning_blade' as const, hasOverheatExpansion: true, coldOrNormalHex: 0x82c4e8, redlineHex: COLOR_REDLINE_STEADY },
] as const;

const FORBIDDEN_NON_DANGER_COLORS = new Set<number>([
  0x62c4f2, // ashlance cool cyan
  0xa8ebff, // ashlance cool flash
  0x82c4e8, // tidereel cool blue
  0xc2ecff, // tidereel cool flash
  0xd9cbb5, // ridgebreaker cool steel
  0xfff7e6, // ridgebreaker cool flash
  0x72c2f0, // ashrain cool cyan
  0xb0e8ff, // ashrain cool flash
  0xf2a33c, // redline steady
  0xfde047, // redline / mortar / lance gold flash
  0xf2a63d, // lance gold steady
  0xfae29c, // lance core gold steady
  0xfffbeb, // lance core gold flash
  0xf5a646, // mortar steady
  0xf2a84b, // scatter / rapid warm steady
  0xfde05c, // scatter flash
  0xfccf4d, // scatter arc / rapid warm flash
  0xfef08a, // blade return flash
  0xf0a848, // slug chevron gold steady
  0xfde058, // slug chevron gold flash
]);

const ASPHALT_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#333845', hex: 0x333845 },
] as const;

const SHOULDER_SURFACE = { label: '#464b56', hex: 0x464b56 } as const;
const ALL_SURFACES = [...ASPHALT_SURFACES, SHOULDER_SURFACE] as const;

const AURA_LAYERS = [
  { label: 'bare', count: 0 as const },
  { label: '1x-aura', count: 1 as const },
  { label: '2x-aura', count: 2 as const },
] as const;

// Exact 1.35Hz Bulwark aura peak/trough & 1.4Hz AimPreview peak/trough timestamps
const BULWARK_PERIOD_MS = 1000 / BULWARK_AURA_PULSE_HZ;
const BULWARK_PEAK_MS = BULWARK_PERIOD_MS * 0.25; // ~185.19ms
const BULWARK_TROUGH_MS = BULWARK_PERIOD_MS * 0.75; // ~555.56ms

const AIM_PERIOD_MS = 1000 / TURRET_AIM_PREVIEW_PULSE_HZ;
const AIM_PEAK_MS = AIM_PERIOD_MS * 0.25; // ~178.57ms
const AIM_TROUGH_MS = AIM_PERIOD_MS * 0.75; // ~535.71ms

const MIN_MAIN_WCAG_CR = 3.05;
const MIN_BACKED_WCAG_CR = 5.5;
const MAX_SAFE_ALPHA_CEILING = 0.99;

// ---------------------------------------------------------------------------
// Recording Spies (WebGL + Canvas2D + Fast-Batch Harness)
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class WebGLSpyGraphics implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  nanCount = 0;
  depth = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  clear(): this {
    this.triangles.length = 0;
    this.fillStyles.length = 0;
    this.forbiddenCalls.length = 0;
    this.strokePathCalls = 0;
    this.nanCount = 0;
    this.seq = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nanCount += 1;
    }
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    this.fillStyles.push({ color: this.fillColor, alpha });
    return this;
  }
  lineStyle(): this {
    this.forbiddenCalls.push('lineStyle');
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      this.nanCount += 1;
    }
    this.forbiddenCalls.push('fillRect');
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nanCount += 1;
    }
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }
  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
}

class SceneWorldSpyGraphics implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  nanCount = 0;
  depth = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  clear(): this {
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    this.nanCount = 0;
    this.seq = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) this.nanCount += 1;
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      this.nanCount += 1;
    }
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nanCount += 1;
    }
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
}

class Canvas2DSpyGraphics {
  readonly polys: RecordedPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nanCount = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;
  private pts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) this.nanCount += 1;
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  beginPath(): this {
    this.pts = [];
    return this;
  }
  moveTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) this.nanCount += 1;
    this.pts.push([x, y]);
    return this;
  }
  lineTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) this.nanCount += 1;
    this.pts.push([x, y]);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    if (this.pts.length >= 3) {
      this.polys.push({
        order: this.seq++,
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: this.pts.slice(),
      });
    }
    this.pts = [];
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

// Fast-batch WebGL harness mirroring Phaser Graphics + MultiPipeline
function createFastBatchHarness(forceFillTriangleFallback: boolean) {
  const vertexCapacity = 4096;
  const f32 = new Float32Array(vertexCapacity * 7);
  const u32 = new Uint32Array(f32.buffer);
  const flushed: Array<{ f32: Float32Array; u32: Uint32Array; vertexCount: number }> = [];

  const pipeline = {
    vertexViewF32: f32,
    vertexViewU32: u32,
    vertexCapacity,
    vertexCount: 0,
    currentBatch: null as { start: number; count: number } | null,
    currentUnit: 0,
    topology: 4,
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: [
        { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
        { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
        { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
        { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
        { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
      ],
    },
    shouldFlush(amount = 0) {
      return pipeline.vertexCount + amount > vertexCapacity;
    },
    setTexture2D() {
      pipeline.currentBatch = { start: pipeline.vertexCount, count: 0 };
      pipeline.currentUnit = 0;
      return 0;
    },
    flush() {
      if (pipeline.vertexCount > 0) {
        const words = pipeline.vertexCount * 7;
        flushed.push({
          f32: new Float32Array(f32.slice(0, words)),
          u32: new Uint32Array(u32.slice(0, words)),
          vertexCount: pipeline.vertexCount,
        });
      }
      pipeline.vertexCount = 0;
      pipeline.currentBatch = null;
    },
  };

  const renderer = {
    pipelines: {
      set: () => pipeline,
      preBatch: () => {},
      postBatch: () => {},
    },
  };

  const camera = {
    alpha: 1,
    scrollX: 0,
    scrollY: 0,
    matrix: { matrix: [1, 0, 0, 1, 0, 0] },
    addToRenderList: () => {},
  };

  const counters = { strokePathCalls: 0 };
  const gfx = {
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    alpha: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    pipeline,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    defaultStrokeWidth: 1,
    _lineWidth: 1,
    commandBuffer: [] as Array<number | boolean>,
    clear() {
      gfx.commandBuffer.length = 0;
      return gfx;
    },
    fillStyle(c: number, a = 1) {
      gfx.commandBuffer.push(7, c, a);
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      gfx.commandBuffer.push(6, w, c, a);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      gfx.commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      gfx.commandBuffer.push(3, x, y, w, h);
      return gfx;
    },
    beginPath() {
      gfx.commandBuffer.push(1);
      return gfx;
    },
    moveTo(x: number, y: number) {
      gfx.commandBuffer.push(5, x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      gfx.commandBuffer.push(4, x, y);
      return gfx;
    },
    closePath() {
      gfx.commandBuffer.push(2);
      return gfx;
    },
    fillPath() {
      gfx.commandBuffer.push(8);
      return gfx;
    },
    strokePath() {
      counters.strokePathCalls += 1;
      gfx.commandBuffer.push(9);
      return gfx;
    },
    renderWebGL() {},
    renderCanvas() {},
    preDestroy() {},
  };

  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

  if (forceFillTriangleFallback) {
    const installedFillTriangle = gfx.fillTriangle;
    gfx.fillTriangle = function fallbackFillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) {
      return installedFillTriangle.call(gfx, x0, y0, x1, y1, x2, y2) as typeof gfx;
    };
  }

  const render = () => {
    flushed.length = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    (gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
    pipeline.flush();
    let total = 0;
    for (const c of flushed) total += c.vertexCount;
    const outF32 = new Float32Array(total * 7);
    const outU32 = new Uint32Array(total * 7);
    let off = 0;
    for (const c of flushed) {
      outF32.set(c.f32, off);
      outU32.set(c.u32, off);
      off += c.vertexCount * 7;
    }
    return { f32: outF32, u32: outU32, vertexCount: total };
  };

  return { gfx, counters, render };
}

// ---------------------------------------------------------------------------
// Phaser Mock for Live AshtideScene.renderWorld() End-to-End Wiring Verification
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Set<(...args: unknown[]) => void>>();
    public on(event: string, fn: (...args: unknown[]) => void): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    public once(event: string, fn: (...args: unknown[]) => void): this {
      const wrap = (...args: unknown[]) => {
        this.off(event, wrap);
        fn(...args);
      };
      return this.on(event, wrap);
    }
    public off(event: string, fn: (...args: unknown[]) => void): this {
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
    public setRotation(): this { return this; }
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
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneInternals {
  sim: SimState;
  worldGfx: SceneWorldSpyGraphics;
  fxGfx: SceneWorldSpyGraphics;
  aimX: number;
  aimY: number;
  armoryOpen: boolean;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  aimPreviewScratch: TurretAimPreviewInput & { inDangerZone?: boolean };
  events: { emit(ev: string): void };
  create(): void;
  renderWorld(renderAlpha?: number): void;
}

const activeScenes: SceneInternals[] = [];

function mountSceneForTurret(turretId: (typeof ALL_SIX_TURRETS)[number]['id']): {
  s: SceneInternals;
  worldGfx: SceneWorldSpyGraphics;
  fxGfx: SceneWorldSpyGraphics;
} {
  const scene = new AshtideScene();
  const s = scene as unknown as SceneInternals;
  s.create();
  activeScenes.push(s);
  const worldGfx = new SceneWorldSpyGraphics();
  const fxGfx = new SceneWorldSpyGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.armoryOpen = false;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.aimX = TURRET_X;
  s.aimY = 400;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: false,
    flashIntensity: 0,
    reducedMotion: false,
  };
  const def = TURRET_BY_ID[turretId];
  s.sim.turret.spec = { ...turretDefToSimSpec(def), maxHeat: 100 };
  s.sim.turret.aimAngle = -Math.PI * 0.5;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.redlineMinRatio = 0.7;
  s.sim.turret.redlineMaxRatio = 0.9;
  return { s, worldGfx, fxGfx };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    activeScenes.pop()!.events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// Helpers: Input Builder, WCAG Math, Contiguous Triangle Subsequence Matcher
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function lerpColorHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = unpackHex(a);
  const [r2, g2, b2] = unpackHex(b);
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function resolveAuraBg(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 1 | 2,
): { readonly f: RgbTuple; readonly b8: RgbTuple } {
  const fill = unpackHex(aura.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fill, aura.fillAlpha, f);
    b8 = blend8Bit(fill, aura.fillAlpha, b8);
  }
  return { f, b8 };
}

function makeAimInput(
  delivery: TurretDelivery,
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  const def =
    delivery === 'delayed_mortar'
      ? TURRET_BY_ID.cinderlob
      : delivery === 'breach_scatter'
        ? TURRET_BY_ID.mawbore
        : delivery === 'returning_blade'
          ? TURRET_BY_ID.tidereel
          : delivery === 'escalating_lance'
            ? TURRET_BY_ID.ashlance
            : delivery === 'pierce_slug'
              ? TURRET_BY_ID.ridgebreaker
              : TURRET_BY_ID.ashrain;
  const spec = turretDefToSimSpec(def);
  const turretX = overrides.turretX ?? TURRET_X;
  const turretY = overrides.turretY ?? TURRET_Y;
  const aimX = overrides.aimX ?? TURRET_X;
  const aimY = overrides.aimY ?? 400;
  const dx = aimX - turretX;
  const dy = aimY - turretY;
  const aimAngle = overrides.aimAngle ?? (Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : -Math.PI * 0.5);

  return {
    delivery,
    turretX,
    turretY,
    aimX,
    aimY,
    aimAngle,
    roadLeft: ROAD_LEFT,
    roadRight: ROAD_RIGHT,
    topEngageY: TOP_ENGAGE_Y,
    defenseLineY: DEFENSE_LINE_Y,
    heatRatio: 0.94,
    spreadRad: spec.spreadRad,
    heatSpreadRad: spec.heatSpreadRad ?? 0,
    range: spec.range ?? 900,
    optimalRangeMax: spec.optimalRangeMax ?? 270,
    blastRadius: spec.blastRadius ?? 70,
    shotsFired: 0,
    inRedline: false,
    overheated: false,
    flashVisible: false,
    flashIntensity: 0,
    timeMs: AIM_TROUGH_MS,
    reducedMotion: false,
    ...overrides,
  };
}

function extractVertices(tris: readonly RecordedTri[]): readonly (readonly [number, number, number, number, number, number])[] {
  return tris.map((t) => [t.x0, t.y0, t.x1, t.y1, t.x2, t.y2] as const);
}

function triAlmostEqual(a: RecordedTri, b: RecordedTri): boolean {
  return (
    a.color === b.color &&
    Math.abs(a.alpha - b.alpha) <= 1e-6 &&
    Math.abs(a.x0 - b.x0) <= 1e-4 &&
    Math.abs(a.y0 - b.y0) <= 1e-4 &&
    Math.abs(a.x1 - b.x1) <= 1e-4 &&
    Math.abs(a.y1 - b.y1) <= 1e-4 &&
    Math.abs(a.x2 - b.x2) <= 1e-4 &&
    Math.abs(a.y2 - b.y2) <= 1e-4
  );
}

function findContiguousTriSubsequence(
  haystack: readonly RecordedTri[],
  needle: readonly RecordedTri[],
): number {
  if (needle.length === 0 || needle.length > haystack.length) return -1;
  outer: for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (!triAlmostEqual(haystack[i + j]!, needle[j]!)) {
        continue outer;
      }
    }
    return i;
  }
  return -1;
}

function assertTwoPassAndClean(spy: WebGLSpyGraphics, label: string): void {
  expect(spy.strokePathCalls, `${label}: 0 strokePath`).toBe(0);
  expect(spy.forbiddenCalls, `${label}: 0 forbidden calls`).toEqual([]);
  expect(spy.nanCount, `${label}: 0 NaNs`).toBe(0);
  expect(spy.triangles.length, `${label}: emitted triangles`).toBeGreaterThan(0);

  let maxBackingOrder = -1;
  let minForegroundOrder = Number.POSITIVE_INFINITY;
  let backingCount = 0;
  let fgCount = 0;
  for (const tri of spy.triangles) {
    if (tri.color === AIM_PREVIEW_BACKING_COLOR) {
      expect(tri.alpha, `${label}: backing alpha === 0.85`).toBeCloseTo(AIM_PREVIEW_BACKING_ALPHA, 6);
      if (tri.order > maxBackingOrder) maxBackingOrder = tri.order;
      backingCount += 1;
    } else {
      expect(tri.alpha, `${label}: foreground alpha < 0.99`).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
      if (tri.order < minForegroundOrder) minForegroundOrder = tri.order;
      fgCount += 1;
    }
  }
  expect(backingCount, `${label}: has dark backing pass`).toBeGreaterThan(0);
  expect(fgCount, `${label}: has foreground pass`).toBeGreaterThan(0);
  expect(
    maxBackingOrder,
    `${label}: strict 2-Pass (all 0x0d1015 backing strictly precedes all foreground)`,
  ).toBeLessThan(minForegroundOrder);
}

// ---------------------------------------------------------------------------
// M5-20 Test Suite
// ---------------------------------------------------------------------------

describe('M5-20: 6/6 Turret Aim Preview inDangerZone Visual Warning Parity', () => {
  it('1. All 6 deliveries switch to WCAG coral (0xfca474 -> 0xffb48a) under inDangerZone=true (both inRedline=false cliff & inRedline=true widened edge), keep exact active (!overheated) compact geometry with 0 extra triangles, 0 strokePath, and strict 2-Pass', () => {
    const flashCases = [
      { label: '0%', flashVisible: false, flashIntensity: 0, expectedColor: COLOR_OVERHEAT_STEADY },
      { label: '50%', flashVisible: true, flashIntensity: 0.5, expectedColor: lerpColorHex(COLOR_OVERHEAT_STEADY, COLOR_OVERHEAT_FLASH, 0.5) },
      { label: '100%', flashVisible: true, flashIntensity: 1.0, expectedColor: COLOR_OVERHEAT_FLASH },
    ] as const;

    for (const turret of ALL_SIX_TURRETS) {
      for (const inRedline of [false, true] as const) {
        for (const fc of flashCases) {
          const gBaseline = new WebGLSpyGraphics();
          const gDanger = new WebGLSpyGraphics();
          const gOverheated = new WebGLSpyGraphics();

          const common: Partial<TurretAimPreviewInput> = {
            heatRatio: 0.94,
            inRedline,
            flashVisible: fc.flashVisible,
            flashIntensity: fc.flashIntensity,
            timeMs: AIM_PEAK_MS,
            // Ensure escalating_lance & pierce_slug also exercise flanking spread ticks
            spreadRad: turret.delivery === 'escalating_lance' || turret.delivery === 'pierce_slug' ? 0.06 : undefined,
          };

          drawTurretAimPreview(gBaseline, makeAimInput(turret.delivery, { ...common, overheated: false, inDangerZone: false }));
          drawTurretAimPreview(gDanger, makeAimInput(turret.delivery, { ...common, overheated: false, inDangerZone: true }));
          drawTurretAimPreview(gOverheated, makeAimInput(turret.delivery, { ...common, overheated: true, inDangerZone: false }));

          const tag = `${turret.delivery}(inRedline=${inRedline},flash=${fc.label})`;
          assertTwoPassAndClean(gDanger, tag);

          // 0 extra triangles & 100% identical vertex geometry to active (!overheated) baseline
          expect(gDanger.triangles.length, `${tag}: 0 extra triangles vs active baseline`).toBe(
            gBaseline.triangles.length,
          );
          expect(extractVertices(gDanger.triangles), `${tag}: exact active compact geometry parity`).toEqual(
            extractVertices(gBaseline.triangles),
          );

          // Every foreground triangle uses exact coral danger color (0xfca474 -> 0xffb48a)
          const fgTris = gDanger.triangles.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR);
          expect(fgTris.length, `${tag}: non-empty foreground`).toBeGreaterThan(0);
          for (const tri of fgTris) {
            expect(tri.color, `${tag}: foreground hex === 0x${fc.expectedColor.toString(16)}`).toBe(
              fc.expectedColor,
            );
            expect(
              FORBIDDEN_NON_DANGER_COLORS.has(tri.color),
              `${tag}: zero cold/normal/redline color leak`,
            ).toBe(false);
          }

          // Geometry distinction vs overheated=true for all 5 reticle-clearance deliveries
          if (turret.hasOverheatExpansion) {
            expect(
              extractVertices(gDanger.triangles),
              `${tag}: active compact geometry strictly distinct from overheated expanded geometry`,
            ).not.toEqual(extractVertices(gOverheated.triangles));
          }
        }
      }
    }

    // Explicit compact-vs-expanded clearance radius spot checks on all 5 reticle-clearance deliveries:
    // A. breach_scatter: cursor ticks sit around radial 16..20 (not 23..27)
    {
      const gD = new WebGLSpyGraphics();
      const gO = new WebGLSpyGraphics();
      drawTurretAimPreview(gD, makeAimInput('breach_scatter', { aimX: 270, aimY: 400, inDangerZone: true, overheated: false }));
      drawTurretAimPreview(gO, makeAimInput('breach_scatter', { aimX: 270, aimY: 400, inDangerZone: false, overheated: true }));
      const cursorTickMinDx = (spy: WebGLSpyGraphics) => {
        const nearCursor = spy.triangles.filter(
          (t) => t.color !== AIM_PREVIEW_BACKING_COLOR && Math.abs((t.y0 + t.y1 + t.y2) / 3 - 400) < 20,
        );
        return Math.min(...nearCursor.map((t) => Math.min(Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270))));
      };
      expect(cursorTickMinDx(gD)).toBeLessThan(18);
      expect(cursorTickMinDx(gO)).toBeGreaterThan(21);
    }

    // B. returning_blade: apex diamond radius d=21 (not 32.5)
    {
      const gD = new WebGLSpyGraphics();
      const gO = new WebGLSpyGraphics();
      drawTurretAimPreview(gD, makeAimInput('returning_blade', { aimX: 270, aimY: 400, inDangerZone: true, overheated: false }));
      drawTurretAimPreview(gO, makeAimInput('returning_blade', { aimX: 270, aimY: 400, inDangerZone: false, overheated: true }));
      const topMostY = (spy: WebGLSpyGraphics) =>
        Math.min(...spy.triangles.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR).flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(400 - topMostY(gD)).toBeCloseTo(22.1, 0);
      expect(400 - topMostY(gO)).toBeCloseTo(33.6, 0);
    }

    // C. escalating_lance: forward chevron tip at offset 23 (not 31)
    {
      const gD = new WebGLSpyGraphics();
      const gO = new WebGLSpyGraphics();
      drawTurretAimPreview(gD, makeAimInput('escalating_lance', { aimX: 270, aimY: 400, inDangerZone: true, overheated: false }));
      drawTurretAimPreview(gO, makeAimInput('escalating_lance', { aimX: 270, aimY: 400, inDangerZone: false, overheated: true }));
      // Last 4 foreground tris are the forward chevron wings (2 tris per wing)
      const chevronTipY = (spy: WebGLSpyGraphics) => {
        const fg = spy.triangles.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR);
        const chev = fg.slice(-4);
        return Math.min(...chev.flatMap((t) => [t.y0, t.y1, t.y2]));
      };
      expect(400 - chevronTipY(gD)).toBeLessThan(26);
      expect(400 - chevronTipY(gO)).toBeGreaterThan(29);
    }

    // D. pierce_slug: lateral twin bracket at 19px (not 25px) and chevron at 20px (not 30.5px)
    {
      const gD = new WebGLSpyGraphics();
      const gO = new WebGLSpyGraphics();
      drawTurretAimPreview(gD, makeAimInput('pierce_slug', { aimX: 270, aimY: 400, inDangerZone: true, overheated: false }));
      drawTurretAimPreview(gO, makeAimInput('pierce_slug', { aimX: 270, aimY: 400, inDangerZone: false, overheated: true }));
      const maxAbsDx = (spy: WebGLSpyGraphics) =>
        Math.max(...spy.triangles.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR).flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]));
      expect(maxAbsDx(gD)).toBeCloseTo(20.4, 0);
      expect(maxAbsDx(gO)).toBeCloseTo(26.4, 0);
    }

    // E. rapid_stream: baseBloomMin=18 (not 25) AND edge-clamped minClearR=14.5 (not 22.5)
    {
      const gD = new WebGLSpyGraphics();
      const gO = new WebGLSpyGraphics();
      drawTurretAimPreview(gD, makeAimInput('rapid_stream', { aimX: 270, aimY: 400, heatRatio: 0.94, inDangerZone: true, overheated: false }));
      drawTurretAimPreview(gO, makeAimInput('rapid_stream', { aimX: 270, aimY: 400, heatRatio: 0.94, inDangerZone: false, overheated: true }));
      const maxAbsDx = (spy: WebGLSpyGraphics) =>
        Math.max(...spy.triangles.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR).flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]));
      expect(maxAbsDx(gO) - maxAbsDx(gD)).toBeGreaterThan(6.0);

      // Edge-clamped bracket at distance ~18px from cursor renders under inDangerZone (minClearR=14.5)
      // but is suppressed under overheated (minClearR=22.5)
      const gEdgeD = new WebGLSpyGraphics();
      const gEdgeO = new WebGLSpyGraphics();
      drawTurretAimPreview(
        gEdgeD,
        makeAimInput('rapid_stream', {
          aimX: ROAD_LEFT + 30, // bracketMinX = ROAD_LEFT + 11 => left bracket distance ~19px (between 14.5 and 22.5)
          aimY: 400,
          aimAngle: -Math.PI * 0.5,
          heatRatio: 0.94,
          inDangerZone: true,
          overheated: false,
        }),
      );
      drawTurretAimPreview(
        gEdgeO,
        makeAimInput('rapid_stream', {
          aimX: ROAD_LEFT + 30,
          aimY: 400,
          aimAngle: -Math.PI * 0.5,
          heatRatio: 0.94,
          inDangerZone: false,
          overheated: true,
        }),
      );
      expect(gEdgeD.triangles.length).toBeGreaterThan(gEdgeO.triangles.length);
    }
  });

  it('2. 100% backward compatibility (omitted/undefined/false), strict overheated > inDangerZone precedence, non-boolean truthy fail-closed, and malformed Flash fail-closed', () => {
    const truthyNonBooleans: readonly { readonly label: string; readonly value: unknown }[] = [
      { label: '1', value: 1 },
      { label: '"true"', value: 'true' },
      { label: '{}', value: {} },
      { label: '[]', value: [] },
      { label: 'NaN', value: Number.NaN },
      { label: 'Infinity', value: Number.POSITIVE_INFINITY },
      { label: 'null', value: null },
    ];

    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      // 2A. Omitted vs undefined vs false bit-exact across cool, redline, overheated regimes
      for (const regime of [
        { label: 'cool', heatRatio: 0.2, inRedline: false, overheated: false },
        { label: 'redline', heatRatio: 0.85, inRedline: true, overheated: false },
        { label: 'overheated', heatRatio: 1.0, inRedline: false, overheated: true },
      ] as const) {
        const gOmitted = new WebGLSpyGraphics();
        const gUndef = new WebGLSpyGraphics();
        const gFalse = new WebGLSpyGraphics();

        const base = makeAimInput(delivery, {
          heatRatio: regime.heatRatio,
          inRedline: regime.inRedline,
          overheated: regime.overheated,
          flashVisible: true,
          flashIntensity: 0.6,
          timeMs: AIM_PEAK_MS,
        });
        drawTurretAimPreview(gOmitted, base);
        drawTurretAimPreview(gUndef, { ...base, inDangerZone: undefined });
        drawTurretAimPreview(gFalse, { ...base, inDangerZone: false });

        expect(gUndef.triangles, `${delivery}/${regime.label} undefined == omitted`).toEqual(gOmitted.triangles);
        expect(gFalse.triangles, `${delivery}/${regime.label} false == omitted`).toEqual(gOmitted.triangles);
        expect(gFalse.fillStyles, `${delivery}/${regime.label} fillStyle order == omitted`).toEqual(gOmitted.fillStyles);
      }

      // 2B. Non-boolean truthy inDangerZone strictly fails closed to false
      const gSafeBaseline = new WebGLSpyGraphics();
      const baseRedline = makeAimInput(delivery, {
        heatRatio: 0.85,
        inRedline: false,
        overheated: false,
        flashVisible: false,
        flashIntensity: 0,
      });
      drawTurretAimPreview(gSafeBaseline, { ...baseRedline, inDangerZone: false });

      for (const bad of truthyNonBooleans) {
        const gBad = new WebGLSpyGraphics();
        drawTurretAimPreview(gBad, {
          ...baseRedline,
          inDangerZone: bad.value as unknown as boolean,
        });
        expect(
          gBad.triangles,
          `${delivery}: inDangerZone=${bad.label} must fail closed to baseline`,
        ).toEqual(gSafeBaseline.triangles);
      }

      // 2C. overheated=true strictly overrides inDangerZone=true (preserves expanded overheat geometry)
      const gOverOnly = new WebGLSpyGraphics();
      const gOverAndDanger = new WebGLSpyGraphics();
      drawTurretAimPreview(
        gOverOnly,
        makeAimInput(delivery, { overheated: true, inDangerZone: false, flashVisible: true, flashIntensity: 0.8 }),
      );
      drawTurretAimPreview(
        gOverAndDanger,
        makeAimInput(delivery, { overheated: true, inDangerZone: true, flashVisible: true, flashIntensity: 0.8 }),
      );
      expect(
        gOverAndDanger.triangles,
        `${delivery}: overheated=true && inDangerZone=true === overheated=true`,
      ).toEqual(gOverOnly.triangles);

      // 2D. Truthy non-boolean overheated fails closed so valid inDangerZone=true still uses compact danger mode
      const gDangerOnly = new WebGLSpyGraphics();
      const gBadOverWithDanger = new WebGLSpyGraphics();
      drawTurretAimPreview(
        gDangerOnly,
        makeAimInput(delivery, { overheated: false, inDangerZone: true }),
      );
      drawTurretAimPreview(
        gBadOverWithDanger,
        makeAimInput(delivery, { overheated: 1 as unknown as boolean, inDangerZone: true }),
      );
      expect(
        gBadOverWithDanger.triangles,
        `${delivery}: truthy non-bool overheated fails closed while inDangerZone=true stays active`,
      ).toEqual(gDangerOnly.triangles);
      expect(
        gBadOverWithDanger.triangles
          .filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR)
          .every((t) => t.color === COLOR_OVERHEAT_STEADY),
        `${delivery}: truthy non-bool overheated + inDangerZone=true emits coral 0xfca474`,
      ).toBe(true);

      // 2E. Malformed Flash values under inDangerZone=true fail closed to Flash-OFF coral
      const gFlashOff = new WebGLSpyGraphics();
      drawTurretAimPreview(
        gFlashOff,
        makeAimInput(delivery, { inDangerZone: true, flashVisible: false, flashIntensity: 0 }),
      );
      for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5, 1e308] as const) {
        const gBadFlash = new WebGLSpyGraphics();
        drawTurretAimPreview(
          gBadFlash,
          makeAimInput(delivery, { inDangerZone: true, flashVisible: true, flashIntensity: badFlash }),
        );
        expect(gBadFlash.nanCount).toBe(0);
        expect(
          gBadFlash.triangles,
          `${delivery}: badFlash=${String(badFlash)} fails closed to Flash-OFF coral`,
        ).toEqual(gFlashOff.triangles);
      }
    }
  });

  it('3. WCAG 1.4.11 + 101-step Flash monotonicity (0 float & 0 8-bit inversions) across all 6 deliveries under inDangerZone=true x #181c23/#25282f/#333845/#464b56 x 0/1/2x Bulwark aura (1.35Hz peak 185.19ms / trough 555.56ms) x AimPreview (1.4Hz peak 178.57ms / trough 535.71ms)', () => {
    const bulwarkPhases = [
      { label: 'bulwark-trough@555.56ms', timeMs: BULWARK_TROUGH_MS },
      { label: 'bulwark-peak@185.19ms', timeMs: BULWARK_PEAK_MS },
    ] as const;

    const aimPhases = [
      { label: 'aim-trough@535.71ms', timeMs: AIM_TROUGH_MS },
      { label: 'aim-peak@178.57ms', timeMs: AIM_PEAK_MS },
    ] as const;

    // Precompute exact Bulwark aura tones across 101 Flash steps for both 1.35Hz trough & peak
    const auraTable = bulwarkPhases.map((bp) => ({
      label: bp.label,
      tones: Array.from({ length: 101 }, (_, step) => {
        const scratch = createBulwarkAuraToneScratch();
        fillBulwarkAuraVisualTone(scratch, step > 0, step / 100, bp.timeMs);
        return { ...scratch };
      }),
    }));

    // Verify channel-wise non-decreasing coral endpoints
    const [r0, g0, b0] = unpackHex(COLOR_OVERHEAT_STEADY);
    const [r1, g1, b1] = unpackHex(COLOR_OVERHEAT_FLASH);
    expect(r0).toBeLessThanOrEqual(r1);
    expect(g0).toBeLessThanOrEqual(g1);
    expect(b0).toBeLessThanOrEqual(b1);

    const backingRgb = unpackHex(AIM_PREVIEW_BACKING_COLOR);

    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      for (const aimPhase of aimPhases) {
        // Capture min-alpha foreground triangle (worst-case contrast) AND max-alpha foreground triangle (alpha ceiling) at each of 101 steps
        const samples101: Array<{
          readonly step: number;
          readonly color: number;
          readonly minAlpha: number;
          readonly maxAlpha: number;
        }> = [];

        for (let step = 0; step <= 100; step += 1) {
          const g = new WebGLSpyGraphics();
          drawTurretAimPreview(
            g,
            makeAimInput(delivery, {
              heatRatio: 0.94,
              inRedline: false,
              overheated: false,
              inDangerZone: true,
              flashVisible: step > 0,
              flashIntensity: step / 100,
              timeMs: aimPhase.timeMs,
              reducedMotion: false,
            }),
          );
          expect(g.strokePathCalls).toBe(0);
          expect(g.nanCount).toBe(0);

          const fg = g.triangles.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR);
          expect(fg.length, `${delivery}@${aimPhase.label} step=${step} has fg tris`).toBeGreaterThan(0);

          let minAlpha = Number.POSITIVE_INFINITY;
          let maxAlpha = Number.NEGATIVE_INFINITY;
          const color = fg[0]!.color;
          for (const tri of fg) {
            expect(tri.color, `${delivery} step=${step}: uniform coral color`).toBe(color);
            if (tri.alpha < minAlpha) minAlpha = tri.alpha;
            if (tri.alpha > maxAlpha) maxAlpha = tri.alpha;
          }
          expect(maxAlpha, `${delivery}@${aimPhase.label} step=${step}: alpha < 0.99`).toBeLessThan(
            MAX_SAFE_ALPHA_CEILING,
          );
          samples101.push({ step, color, minAlpha, maxAlpha });
        }

        // Sweep both minAlpha (primary channel) and maxAlpha (secondary channel such as arc/ret/core/chevron/tick)
        // across all 4 surfaces x {bare, 1x, 2x Bulwark} x {Bulwark trough, Bulwark peak} x 101 steps
        for (const channel of ['minAlpha', 'maxAlpha'] as const) {
          for (const bp of auraTable) {
            for (const surf of ALL_SURFACES) {
              for (const layer of AURA_LAYERS) {
                const isShoulderWithAura = surf.hex === SHOULDER_SURFACE.hex && layer.count > 0;
                let prevF = -1;
                let prev8 = -1;

                for (let step = 0; step <= 100; step += 1) {
                  const s = samples101[step]!;
                  const alpha = s[channel];
                  const aura = bp.tones[step]!;
                  const bg = resolveAuraBg(surf.hex, aura, layer.count);
                  const fgRgb = unpackHex(s.color);

                  // Unbacked compositing (exact audit-r40 formula)
                  const outF = blendFloat(fgRgb, alpha, bg.f);
                  const out8 = blend8Bit(fgRgb, alpha, bg.b8);
                  const lOutF = rgbLum(outF);
                  const lBgF = rgbLum(bg.f);
                  const lOut8 = rgbLum(out8);
                  const lBg8 = rgbLum(bg.b8);

                  if (!isShoulderWithAura) {
                    // #181c23/#25282f/#333845 x {bare, 1x, 2x} & bare #464b56: strict >= 3.05:1 even unbacked
                    expect(
                      contrastRatio(lOutF, lBgF),
                      `${delivery}:${channel} ${aimPhase.label} ${bp.label} ${surf.label}+${layer.label} step=${step} float CR >= 3.05`,
                    ).toBeGreaterThanOrEqual(MIN_MAIN_WCAG_CR);
                    expect(
                      contrastRatio(lOut8, lBg8),
                      `${delivery}:${channel} ${aimPhase.label} ${bp.label} ${surf.label}+${layer.label} step=${step} 8-bit CR >= 3.05`,
                    ).toBeGreaterThanOrEqual(MIN_MAIN_WCAG_CR);
                  } else {
                    // #464b56 + 1x/2x Bulwark: 2-Pass dark backing (0x0d1015@0.85) guarantees >= 5.5:1 foreground contrast
                    const bkF = blendFloat(backingRgb, AIM_PREVIEW_BACKING_ALPHA, bg.f);
                    const bk8 = blend8Bit(backingRgb, AIM_PREVIEW_BACKING_ALPHA, bg.b8);
                    const backedOutF = blendFloat(fgRgb, alpha, bkF);
                    const backedOut8 = blend8Bit(fgRgb, alpha, bk8);
                    expect(
                      contrastRatio(rgbLum(backedOutF), rgbLum(bkF)),
                      `${delivery}:${channel} ${aimPhase.label} ${bp.label} ${surf.label}+${layer.label} step=${step} backed float CR >= 5.5`,
                    ).toBeGreaterThanOrEqual(MIN_BACKED_WCAG_CR);
                    expect(
                      contrastRatio(rgbLum(backedOut8), rgbLum(bk8)),
                      `${delivery}:${channel} ${aimPhase.label} ${bp.label} ${surf.label}+${layer.label} step=${step} backed 8-bit CR >= 5.5`,
                    ).toBeGreaterThanOrEqual(MIN_BACKED_WCAG_CR);
                  }

                  // 0 float & 0 8-bit luminance inversions across all 101 steps on every surface x layer x phase
                  if (prevF >= 0) {
                    expect(
                      lOutF,
                      `${delivery}:${channel} ${aimPhase.label} ${bp.label} ${surf.label}+${layer.label} float 0-inversion ${step - 1}->${step}`,
                    ).toBeGreaterThanOrEqual(prevF - 1e-12);
                    expect(
                      lOut8,
                      `${delivery}:${channel} ${aimPhase.label} ${bp.label} ${surf.label}+${layer.label} 8-bit 0-inversion ${step - 1}->${step}`,
                    ).toBeGreaterThanOrEqual(prev8 - 1e-12);
                  }
                  prevF = lOutF;
                  prev8 = lOut8;
                }
              }
            }
          }
        }
      }
    }
  });

  it('4. Canvas2D fallback parity, WebGL fast-batch parity, zero per-frame allocations, reducedMotion=true time-invariance, and live AshtideScene.renderWorld() end-to-end wiring for all 6 turrets', () => {
    // 4A. Canvas2D parity, WebGL fast-batch parity, and reducedMotion=true time-invariance across all 6 deliveries
    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      const inpDanger100 = makeAimInput(delivery, {
        heatRatio: 0.94,
        inRedline: false,
        overheated: false,
        inDangerZone: true,
        flashVisible: true,
        flashIntensity: 1.0,
        timeMs: AIM_PEAK_MS,
        reducedMotion: false,
      });

      // Canvas2D fallback parity (0 strokePath, 0 NaNs, strict 2-Pass backing before coral foreground, exact quad parity)
      const wgl = new WebGLSpyGraphics();
      const c2d = new Canvas2DSpyGraphics();
      drawTurretAimPreview(wgl, inpDanger100);
      drawTurretAimPreview(c2d as unknown as GraphicsLike, inpDanger100);

      expect(c2d.strokePathCalls, `${delivery} c2d: 0 strokePath`).toBe(0);
      expect(c2d.nanCount, `${delivery} c2d: 0 NaNs`).toBe(0);
      expect(c2d.polys.length, `${delivery} c2d: non-empty polys`).toBeGreaterThan(0);
      expect(wgl.triangles.length, `${delivery} c2d vs wgl quad parity`).toBe(c2d.polys.length * 2);

      let c2dMaxBkOrder = -1;
      let c2dMinFgOrder = Number.POSITIVE_INFINITY;
      for (const poly of c2d.polys) {
        if (poly.color === AIM_PREVIEW_BACKING_COLOR) {
          if (poly.order > c2dMaxBkOrder) c2dMaxBkOrder = poly.order;
        } else {
          expect(poly.color, `${delivery} c2d: coral danger flash hex`).toBe(COLOR_OVERHEAT_FLASH);
          expect(poly.alpha, `${delivery} c2d: alpha < 0.99`).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
          if (poly.order < c2dMinFgOrder) c2dMinFgOrder = poly.order;
        }
      }
      expect(c2dMaxBkOrder, `${delivery} c2d: strict 2-Pass ordering`).toBeLessThan(c2dMinFgOrder);

      // WebGL fast-batch exact float32/u32 buffer parity vs reference fillTriangle
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      drawTurretAimPreview(fast.gfx as unknown as GraphicsLike, inpDanger100);
      drawTurretAimPreview(ref.gfx as unknown as GraphicsLike, inpDanger100);
      expect(getFastWebGLGraphicsBatchStats(fast.gfx)!.hasLegacySeg).toBe(false);
      expect(fast.counters.strokePathCalls).toBe(0);
      const fastBuf = fast.render();
      const refBuf = ref.render();
      expect(fastBuf.vertexCount).toBeGreaterThan(0);
      expect(Array.from(fastBuf.f32)).toEqual(Array.from(refBuf.f32));
      expect(Array.from(fastBuf.u32)).toEqual(Array.from(refBuf.u32));

      // reducedMotion=true time-invariance across arbitrary timestamps (0, peak, trough, large)
      const rmRef = new WebGLSpyGraphics();
      drawTurretAimPreview(rmRef, { ...inpDanger100, reducedMotion: true, timeMs: 0 });
      for (const t of [AIM_PEAK_MS, AIM_TROUGH_MS, 4219.5, 98765.4] as const) {
        const rmAtT = new WebGLSpyGraphics();
        drawTurretAimPreview(rmAtT, { ...inpDanger100, reducedMotion: true, timeMs: t });
        expect(rmAtT.triangles, `${delivery} reducedMotion=true time-invariant @ t=${t}`).toEqual(
          rmRef.triangles,
        );
      }

      // Non-vacuous motion check: reducedMotion=false pulses strictly higher alpha at peak vs trough
      const gTrough = new WebGLSpyGraphics();
      const gPeak = new WebGLSpyGraphics();
      drawTurretAimPreview(gTrough, { ...inpDanger100, reducedMotion: false, timeMs: AIM_TROUGH_MS });
      drawTurretAimPreview(gPeak, { ...inpDanger100, reducedMotion: false, timeMs: AIM_PEAK_MS });
      const troughAlpha = gTrough.triangles.find((t) => t.color !== AIM_PREVIEW_BACKING_COLOR)!.alpha;
      const peakAlpha = gPeak.triangles.find((t) => t.color !== AIM_PREVIEW_BACKING_COLOR)!.alpha;
      expect(peakAlpha, `${delivery} reducedMotion=false peak > trough`).toBeGreaterThan(troughAlpha);
    }

    // 4B. Zero per-frame Array allocations across 60 frames with inDangerZone=true
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    try {
      const hot = createFastBatchHarness(false);
      for (let f = 0; f < 60; f += 1) {
        hot.gfx.clear();
        const delivery = TURRET_DELIVERIES[f % TURRET_DELIVERIES.length]!;
        drawTurretAimPreview(
          hot.gfx as unknown as GraphicsLike,
          makeAimInput(delivery, {
            heatRatio: 0.92 + (f % 7) * 0.01,
            inRedline: f % 2 === 0,
            overheated: false,
            inDangerZone: true,
            flashVisible: f % 3 !== 0,
            flashIntensity: (f % 11) / 10,
            timeMs: f * 16.67,
          }),
        );
      }
      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
    } finally {
      filterSpy.mockRestore();
      mapSpy.mockRestore();
      sliceSpy.mockRestore();
    }

    // 4C. Live AshtideScene.renderWorld() end-to-end wiring for all 6 canonical turrets
    for (const turret of ALL_SIX_TURRETS) {
      const { s, worldGfx, fxGfx } = mountSceneForTurret(turret.id);

      const renderScenario = (opts: {
        heat: number;
        inRedlineZone: boolean;
        redlineMaxRatio: number;
        overheated: boolean;
      }) => {
        s.sim.turret.heat = opts.heat;
        s.sim.turret.inRedlineZone = opts.inRedlineZone;
        s.sim.turret.redlineMaxRatio = opts.redlineMaxRatio;
        s.sim.turret.overheated = opts.overheated;
        s.visualTimeMs += 16;
        s.renderWorld(1);
        expect(worldGfx.strokePathCalls, `${turret.id}: 0 worldGfx strokePath`).toBe(0);
        expect(fxGfx.strokePathCalls, `${turret.id}: 0 fxGfx strokePath`).toBe(0);
        expect(worldGfx.nanCount, `${turret.id}: 0 worldGfx NaNs`).toBe(0);
        expect(fxGfx.nanCount, `${turret.id}: 0 fxGfx NaNs`).toBe(0);

        // Reproduce exact aim-preview triangles from the scratch passed by renderWorld() and confirm they
        // appear contiguously in worldGfx.triangles!
        const refSpy = new WebGLSpyGraphics();
        drawTurretAimPreview(refSpy, s.aimPreviewScratch);
        const matchIdx = findContiguousTriSubsequence(worldGfx.triangles, refSpy.triangles);
        expect(
          matchIdx,
          `${turret.id} (heat=${opts.heat}, redline=${opts.inRedlineZone}, max=${opts.redlineMaxRatio}, overheated=${opts.overheated}): aim preview triangles emitted contiguously on worldGfx`,
        ).toBeGreaterThanOrEqual(0);
        return {
          inDangerZone: s.aimPreviewScratch.inDangerZone,
          overheated: s.aimPreviewScratch.overheated,
          previewTris: refSpy.triangles.slice(),
        };
      };

      // Case 1: Safe redline (heat=80, max=0.90) -> inDangerZone=false -> redline gold, NOT coral
      const safeRedline = renderScenario({ heat: 80, inRedlineZone: true, redlineMaxRatio: 0.9, overheated: false });
      expect(safeRedline.inDangerZone, `${turret.id} h=80: inDangerZone === false`).toBe(false);
      expect(
        safeRedline.previewTris.some((t) => t.color === turret.redlineHex),
        `${turret.id} h=80: emits redline gold`,
      ).toBe(true);
      expect(
        safeRedline.previewTris.some((t) => t.color === COLOR_OVERHEAT_STEADY),
        `${turret.id} h=80: does NOT emit coral`,
      ).toBe(false);

      // Case 2: [R160-4 Option A] Exact 90.0% stays redline (inDangerZone=false); 90.1% enters danger coral!
      const at90 = renderScenario({ heat: 90, inRedlineZone: true, redlineMaxRatio: 0.9, overheated: false });
      expect(at90.inDangerZone, `${turret.id} h=90: inDangerZone === false`).toBe(false);
      expect(
        at90.previewTris.some((t) => t.color === turret.redlineHex),
        `${turret.id} h=90: stays redline gold`,
      ).toBe(true);

      const edge90 = renderScenario({ heat: 90.1, inRedlineZone: false, redlineMaxRatio: 0.9, overheated: false });
      expect(edge90.inDangerZone, `${turret.id} h=90.1: inDangerZone === true`).toBe(true);
      expect(
        edge90.previewTris.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR).every((t) => t.color === COLOR_OVERHEAT_STEADY),
        `${turret.id} h=90.1: all foreground coral 0xfca474`,
      ).toBe(true);

      // Case 3: Post-redline cliff (heat=95, inRedlineZone=false, max=0.90, overheated=false) -> inDangerZone=true -> coral, NO fallback to cold cyan/blue/steel/warm!
      const cliff95 = renderScenario({ heat: 95, inRedlineZone: false, redlineMaxRatio: 0.9, overheated: false });
      expect(cliff95.inDangerZone, `${turret.id} h=95: inDangerZone === true`).toBe(true);
      expect(cliff95.overheated, `${turret.id} h=95: overheated === false`).toBe(false);
      const cliffFg = cliff95.previewTris.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR);
      expect(cliffFg.length).toBeGreaterThan(0);
      expect(
        cliffFg.every((t) => t.color === COLOR_OVERHEAT_STEADY),
        `${turret.id} h=95: emits coral 0xfca474 (never falls back to cold 0x${turret.coldOrNormalHex.toString(16)})`,
      ).toBe(true);
      expect(
        cliffFg.some((t) => t.color === turret.coldOrNormalHex),
        `${turret.id} h=95: zero fallback to cold/normal color`,
      ).toBe(false);

      // Case 4: Widened redline below danger threshold (heat=90, inRedlineZone=true, max=0.94) -> stays redline gold
      const widened90 = renderScenario({ heat: 90, inRedlineZone: true, redlineMaxRatio: 0.94, overheated: false });
      expect(widened90.inDangerZone, `${turret.id} widened h=90<0.94: inDangerZone === false`).toBe(false);
      expect(
        widened90.previewTris.some((t) => t.color === turret.redlineHex),
        `${turret.id} widened h=90<0.94: stays redline gold`,
      ).toBe(true);

      // Case 5: [R160-4 Option A] Widened redline exact 94% stays redline; 94.1% switches to coral
      const widenedAt94 = renderScenario({ heat: 94, inRedlineZone: true, redlineMaxRatio: 0.94, overheated: false });
      expect(widenedAt94.inDangerZone, `${turret.id} widened h=94==0.94: inDangerZone === false`).toBe(false);
      expect(
        widenedAt94.previewTris.some((t) => t.color === turret.redlineHex),
        `${turret.id} widened h=94==0.94: stays redline gold`,
      ).toBe(true);

      const widened94 = renderScenario({ heat: 94.1, inRedlineZone: false, redlineMaxRatio: 0.94, overheated: false });
      expect(widened94.inDangerZone, `${turret.id} widened h=94.1>0.94: inDangerZone === true`).toBe(true);
      expect(
        widened94.previewTris.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR).every((t) => t.color === COLOR_OVERHEAT_STEADY),
        `${turret.id} widened h=94.1>0.94: emits coral 0xfca474`,
      ).toBe(true);

      // Case 6: Overheated (heat=100, overheated=true) -> expanded overheat geometry distinct from h=95 compact danger geometry
      const overheated100 = renderScenario({ heat: 100, inRedlineZone: false, redlineMaxRatio: 0.9, overheated: true });
      expect(overheated100.inDangerZone, `${turret.id} overheated: inDangerZone === false`).toBe(false);
      expect(overheated100.overheated, `${turret.id} overheated: overheated === true`).toBe(true);
      if (turret.hasOverheatExpansion) {
        expect(
          extractVertices(cliff95.previewTris),
          `${turret.id}: live renderWorld() h=95 danger compact geometry strictly distinct from h=100 overheated expanded geometry`,
        ).not.toEqual(extractVertices(overheated100.previewTris));
      }

      // Case 7 [Audit R41 RECENT-4 P2]: Fallback throttleTier=undefined keeps aimPreviewScratch.inRedline unified with sampleThrottleRedlineState().inRedlineZone
      const savedTier = s.sim.turret.throttleTier;
      (s.sim.turret as unknown as { throttleTier: number | undefined }).throttleTier = undefined;
      s.sim.turret.heat = 80;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.redlineMaxRatio = 0.9;
      s.sim.turret.overheated = false;
      s.visualTimeMs += 16;
      s.renderWorld(1);
      expect(
        s.aimPreviewScratch.inRedline,
        `${turret.id}: throttleTier=undefined fallback keeps aimPreviewScratch.inRedline === true matching drawTurret redlineState`,
      ).toBe(true);
      s.sim.turret.throttleTier = savedTier;

      // Case 8 [Audit R41 RECENT-4 P2]: Live renderWorld() Flash-ON (1.0) & reducedMotion=true wiring parity
      s.accessibility = {
        ...s.accessibility,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: false,
      };
      const cliffFlashOn = renderScenario({ heat: 95, inRedlineZone: false, redlineMaxRatio: 0.9, overheated: false });
      const cliffFlashOnFg = cliffFlashOn.previewTris.filter((t) => t.color !== AIM_PREVIEW_BACKING_COLOR);
      expect(cliffFlashOnFg.length).toBeGreaterThan(0);
      expect(
        cliffFlashOnFg.every((t) => t.color === COLOR_OVERHEAT_FLASH),
        `${turret.id} live renderWorld Flash-ON 100%: all foreground coral 0xffb48a`,
      ).toBe(true);

      s.accessibility = {
        ...s.accessibility,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: true,
      };
      const cliffRmA = renderScenario({ heat: 95, inRedlineZone: false, redlineMaxRatio: 0.9, overheated: false });
      s.visualTimeMs += 317;
      const cliffRmB = renderScenario({ heat: 95, inRedlineZone: false, redlineMaxRatio: 0.9, overheated: false });
      expect(
        cliffRmB.previewTris,
        `${turret.id} live renderWorld reducedMotion=true: time-invariant steady coral`,
      ).toEqual(cliffRmA.previewTris);
    }
  });
});
