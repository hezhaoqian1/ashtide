import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery, type TurretId } from '../src/data/types.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  DEFAULT_REDLINE_MAX_RATIO,
  applySceneMuzzleFlashForegroundOverrides,
  createBulwarkAuraToneScratch,
  createTurretMuzzleFlashScratch,
  drawTurretMuzzleFlash,
  fillBulwarkAuraVisualTone,
  isMuzzleFlashDangerShot,
  resolveMuzzleFlashDangerOuterHex,
  resolveThrottleRedlineState,
  resolveTurretThermalPalette,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type MuzzleFlashGraphicsLike,
  type TurretClipBounds,
  type TurretMuzzleFlashOptions,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  stepSim,
  type FireEvent,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { hashSimState } from '../src/sim/hash.ts';

// ---------------------------------------------------------------------------
// Constants & Reference Thermal Palettes
// ---------------------------------------------------------------------------

const DARK_BACKING_HEX = 0x0d1015;

const MUZZLE_OUTER_NORMAL_HEX = 0xf59e0b;
const MUZZLE_OUTER_REDLINE_HEX = 0xff6b2b;
const MUZZLE_OUTER_REDLINE_SCENE_HEX = 0xff8c3a;
const MUZZLE_EMBER_NORMAL_HEX = 0xd99226;
const MUZZLE_EMBER_REDLINE_HEX = 0xe87a38;
const MUZZLE_CORE_NORMAL_HEX = 0xffffff;
const MUZZLE_CORE_REDLINE_HEX = 0xfde047;

// M5-26 canonical danger-zone muzzle flash coral-crimson-orange palette
const MUZZLE_EMBER_DANGER_HEX = 0xfea88c;
const MUZZLE_OUTER_DANGER_HEX = 0xfec0a4;
const MUZZLE_CORE_DANGER_HEX = 0xfee2cc;

const FORBIDDEN_NON_DANGER_HEXES = new Set<number>([
  MUZZLE_OUTER_NORMAL_HEX,
  MUZZLE_OUTER_REDLINE_HEX,
  MUZZLE_OUTER_REDLINE_SCENE_HEX,
  MUZZLE_EMBER_NORMAL_HEX,
  MUZZLE_EMBER_REDLINE_HEX,
  MUZZLE_CORE_NORMAL_HEX,
  MUZZLE_CORE_REDLINE_HEX,
]);

const CANONICAL_TURRETS: ReadonlyArray<{
  readonly turretId: TurretId;
  readonly delivery: TurretDelivery;
  readonly tierScale: number;
}> = [
  { turretId: 'ridgebreaker', delivery: 'pierce_slug', tierScale: 1.24 },
  { turretId: 'ashrain', delivery: 'rapid_stream', tierScale: 1.0 },
  { turretId: 'cinderlob', delivery: 'delayed_mortar', tierScale: 1.08 },
  { turretId: 'mawbore', delivery: 'breach_scatter', tierScale: 1.24 },
  { turretId: 'ashlance', delivery: 'escalating_lance', tierScale: 1.08 },
  { turretId: 'tidereel', delivery: 'returning_blade', tierScale: 1.08 },
];

const FIVE_BARE_ASPHALT_SURFACES = [
  { label: '#25282f', hex: 0x25282f },
  { label: '#2c303a', hex: 0x2c303a },
  { label: '#333845', hex: 0x333845 },
  { label: '#3b404d', hex: 0x3b404d },
  { label: '#464b56', hex: 0x464b56 },
] as const;

const BULWARK_SURFACES = [
  { label: '#25282f', hex: 0x25282f },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
] as const;

const BULWARK_PERIOD_MS = 1000 / BULWARK_AURA_PULSE_HZ;
const BULWARK_PEAK_MS = BULWARK_PERIOD_MS * 0.25; // ~185.19ms
const BULWARK_TROUGH_MS = BULWARK_PERIOD_MS * 0.75; // ~555.56ms

const MIN_WCAG_CR = 3.05;
const MIN_AUDIT_R22_UNDERLAY_CR = 3.0;
const MAX_DANGER_ALPHA_CAP = 0.96;
const MAX_SAFE_ALPHA_CEILING = 0.99;

// ---------------------------------------------------------------------------
// Color / WCAG / 0x-1x-2x Bulwark Compositing Math (Float & 8-Bit)
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function hasAny255Channel(hex: number): boolean {
  const [r, g, b] = unpackHex(hex);
  return r === 255 || g === 255 || b === 255;
}

function isPureWhite255(hex: number): boolean {
  const [r, g, b] = unpackHex(hex);
  return r === 255 && g === 255 && b === 255;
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

function rgbDist(a: number, b: number): number {
  const [r1, g1, b1] = unpackHex(a);
  const [r2, g2, b2] = unpackHex(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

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

class WebGLMuzzleSpy implements MuzzleFlashGraphicsLike {
  readonly triangles: RecordedTri[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  fillPathCalls = 0;
  nanCount = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private seq = 0;

  clear(): this {
    this.triangles.length = 0;
    this.fillStyleCalls = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.nanCount = 0;
    this.seq = 0;
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) this.nanCount += 1;
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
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
    this.fillPathCalls += 1;
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class Canvas2DMuzzleSpy implements MuzzleFlashGraphicsLike {
  readonly polys: RecordedPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nanCount = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private seq = 0;
  private pts: Array<readonly [number, number]> = [];

  clear(): this {
    this.polys.length = 0;
    this.fillStyleCalls = 0;
    this.strokePathCalls = 0;
    this.nanCount = 0;
    this.seq = 0;
    this.pts = [];
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) this.nanCount += 1;
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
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

function createFastBatchHarness(forceFillTriangleFallback: boolean) {
  const vertexCapacity = 4096;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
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

  return {
    gfx,
    counters,
    render() {
      flushed.length = 0;
      pipeline.vertexCount = 0;
      pipeline.currentBatch = null;
      (gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        renderer,
        gfx,
        camera,
      );
      pipeline.flush();
      let totalVerts = 0;
      for (const f of flushed) totalVerts += f.vertexCount;
      const outF32 = new Float32Array(totalVerts * 7);
      const outU32 = new Uint32Array(totalVerts * 7);
      let off = 0;
      for (const f of flushed) {
        outF32.set(f.f32, off);
        outU32.set(f.u32, off);
        off += f.vertexCount * 7;
      }
      return { vertexCount: totalVerts, f32: outF32, u32: outU32 };
    },
  };
}

function makeMuzzleOpts(
  delivery: TurretDelivery,
  overrides: Partial<TurretMuzzleFlashOptions> = {},
): TurretMuzzleFlashOptions {
  return {
    x: TURRET_X,
    y: TURRET_Y - 40,
    angle: -Math.PI * 0.5,
    progress: 1,
    scale: 1.24,
    delivery,
    inRedline: false,
    flashVisible: true,
    flashIntensity: 1,
    bright: true,
    ...overrides,
  };
}

function triBBox(tris: readonly RecordedTri[]) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    for (const x of [t.x0, t.x1, t.x2]) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    for (const y of [t.y0, t.y1, t.y2]) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
}

function polyBBox(polys: readonly RecordedPoly[]) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of polys) {
    for (const [x, y] of p.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
}

// ---------------------------------------------------------------------------
// Hoisted Phaser Mock for Live AshtideScene E2E Harness
// ---------------------------------------------------------------------------

type ListenerFn = (...args: readonly unknown[]) => void;

interface SceneShape {
  readonly order: number;
  readonly kind: 'tri' | 'fillPath' | 'rect' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

const { MockSceneBase, SceneWebGLSpy, SceneCanvas2DSpy } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();
    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }
    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }
    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }
    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();
    public exists(key: string): boolean {
      return this.keys.has(key);
    }
    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class SceneCanvas2DSpy {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly shapes: SceneShape[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    protected orderCounter = 0;
    protected fillColor = 0xffffff;
    protected fillAlpha = 1;
    protected lineColor = 0xffffff;
    protected lineAlpha = 1;
    private pathPts: Array<readonly [number, number]> = [];
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }
    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) this.nanCount += 1;
      }
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    }
    public clear(): this {
      this.shapes.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.orderCounter = 0;
      this.pathPts = [];
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.fillColor = color >>> 0;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      this.lineColor = color >>> 0;
      this.lineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'rect',
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public beginPath(): this {
      this.pathPts = [];
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'fillPath',
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: this.pathPts.slice(),
      });
      this.pathPts = [];
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'strokePath',
        color: this.lineColor,
        alpha: this.lineAlpha,
        points: this.pathPts.slice(),
      });
      this.pathPts = [];
      return this;
    }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class SceneWebGLSpy extends SceneCanvas2DSpy {
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'tri',
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: [
          [x0, y0],
          [x1, y1],
          [x2, y2],
        ],
      });
      return this;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void { this.destroyed = true; }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      const res = typeof style.resolution === 'number' ? style.resolution : 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        color: typeof style.color === 'string' ? style.color : '#ffffff',
        fontSize: typeof style.fontSize === 'string' ? style.fontSize : '16px',
        stroke: typeof style.stroke === 'string' ? style.stroke : '#000000',
        strokeThickness: typeof style.strokeThickness === 'number' ? style.strokeThickness : 0,
        resolution: res,
        setStyle: (next) => this.setStyle(next),
      };
    }
    public setResolution(res: number): this { this.style.resolution = res; return this; }
    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(next: string): this { this.text = next; return this; }
    public setColor(color: string): this { this.style.color = color; return this; }
    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') this.style.strokeThickness = style.strokeThickness;
      return this;
    }
    public setLineSpacing(): this { return this; }
    public setWordWrapWidth(): this { return this; }
    public destroy(): void { this.destroyed = true; }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly scale = Object.assign(new MockEventEmitter(), { width: 540, height: 960 });
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor() {},
        setViewport() {},
        setOrigin() {},
        setScroll() {},
        setZoom() {},
        setRotation() {},
      },
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      activePointer: {
        x: 270,
        y: 400,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      mouse: { disableContextMenu() {} },
      keyboard: { addKey: () => new MockKey() },
    });
    public readonly add = {
      graphics: () => new SceneWebGLSpy(this.textures),
      image: (x: number, y: number, key: string) => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, SceneWebGLSpy, SceneCanvas2DSpy };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MountedScene = {
  sim: SimState;
  accessibility: AccessibilitySettings;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    inDangerZone: boolean;
    bright: boolean;
  };
  muzzleFlashBrightCooldownMs: number;
  turretMuzzleFlashScratch: TurretMuzzleFlashOptions;
  worldGfx: InstanceType<typeof SceneWebGLSpy> | InstanceType<typeof SceneCanvas2DSpy>;
  fxGfx: InstanceType<typeof SceneWebGLSpy> | InstanceType<typeof SceneCanvas2DSpy>;
  textures: { exists(k: string): boolean };
  events: { emit(ev: string): void };
  renderInterp: { captureBeforeTick(sim: SimState): void };
  visualTimeMs: number;
  armoryOpen: boolean;
  consumeSimEvents(events: readonly SimEvent[]): void;
  renderWorld(alpha: number): void;
  drawTurret(g: unknown, fx: unknown, angle: number, recoil: number): void;
  startNewRun(seed?: number): void;
  enterUpgradePhase(): void;
};

const activeScenes: MountedScene[] = [];

function mountCleanScene(turretId: TurretId, seed = 6260): MountedScene {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { search: `?turret=${turretId}` },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g.document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as MountedScene;
  s.startNewRun(seed);
  s.armoryOpen = false;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.fireCooldown = 0;
  s.sim.turret.recoil = 0;
  s.muzzleFlashBrightCooldownMs = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  activeScenes.push(s);
  return s;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      sc.events.emit('shutdown');
    } catch {
      // ignore teardown errors in stubbed test env
    }
  }
});

// ---------------------------------------------------------------------------
// M5-26 Comprehensive Test Suite
// ---------------------------------------------------------------------------

describe('M5-26: 6/6 Turret drawTurretMuzzleFlash inDangerZone Thermal Parity', () => {
  it('1. 100% bit-exact backward compatibility when inDangerZone is omitted, false, or non-boolean truthy across all 6 deliveries', () => {
    const scratch = createTurretMuzzleFlashScratch();
    expect(scratch.inDangerZone, 'createTurretMuzzleFlashScratch initializes inDangerZone=false').toBe(false);

    const nonBooleanHostiles: readonly unknown[] = [1, 'true', {}, [], Symbol('danger'), true ? '1' : '0'];

    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      for (const inRedline of [false, true] as const) {
        for (const bright of [true, false] as const) {
          for (const smoothMorph of [false, true] as const) {
            for (const passMode of ['backing', 'foreground'] as const) {
              for (const shotSeq of [undefined, 1, 2] as const) {
                for (const fi of [0, 0.5, 1] as const) {
                  const baseOpts = makeMuzzleOpts(delivery, {
                    inRedline,
                    bright,
                    smoothMorph,
                    passMode,
                    shotSeq,
                    flashVisible: fi > 0,
                    flashIntensity: fi,
                  });
                  const refSpy = new WebGLMuzzleSpy();
                  drawTurretMuzzleFlash(refSpy, baseOpts);

                  const falseSpy = new WebGLMuzzleSpy();
                  drawTurretMuzzleFlash(falseSpy, { ...baseOpts, inDangerZone: false });
                  expect(
                    falseSpy.triangles,
                    `${delivery} rl=${inRedline} b=${bright} sm=${smoothMorph} pm=${passMode} seq=${String(shotSeq)} fi=${fi}: inDangerZone=false bit-identical to omitted`,
                  ).toEqual(refSpy.triangles);

                  if (fi === 1 && passMode === 'foreground' && shotSeq === 1) {
                    for (const hostile of nonBooleanHostiles) {
                      const hostileSpy = new WebGLMuzzleSpy();
                      drawTurretMuzzleFlash(hostileSpy, {
                        ...baseOpts,
                        inDangerZone: hostile as unknown as boolean,
                      });
                      expect(
                        hostileSpy.triangles,
                        `${delivery} hostile inDangerZone=${String(hostile)}: strictly fail-closed to baseline`,
                      ).toEqual(refSpy.triangles);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  });

  it('2. all 6 deliveries emit distinct coral-danger plume & core under inDangerZone=true (taking priority over inRedline) with 0 extra tris, 0 extra trig, 0 GC, alpha <= 0.96, and pureWhite255 === 0', () => {
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');

    try {
      for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
        for (const flashOn of [false, true] as const) {
          const baseNormal = makeMuzzleOpts(delivery, {
            inRedline: false,
            inDangerZone: false,
            flashVisible: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            bright: true,
          });
          const baseRedline = makeMuzzleOpts(delivery, {
            inRedline: true,
            inDangerZone: false,
            flashVisible: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            bright: true,
          });
          const dangerAlone = makeMuzzleOpts(delivery, {
            inRedline: false,
            inDangerZone: true,
            flashVisible: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            bright: true,
          });
          const dangerWithRedline = makeMuzzleOpts(delivery, {
            inRedline: true,
            inDangerZone: true,
            flashVisible: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            bright: true,
          });

          cosSpy.mockClear();
          sinSpy.mockClear();
          const normSpy = new WebGLMuzzleSpy();
          drawTurretMuzzleFlash(normSpy, baseNormal);
          const normTrig = cosSpy.mock.calls.length + sinSpy.mock.calls.length;

          const rlSpy = new WebGLMuzzleSpy();
          drawTurretMuzzleFlash(rlSpy, baseRedline);

          cosSpy.mockClear();
          sinSpy.mockClear();
          filterSpy.mockClear();
          mapSpy.mockClear();
          sliceSpy.mockClear();
          const dangerSpy = new WebGLMuzzleSpy();
          drawTurretMuzzleFlash(dangerSpy, dangerAlone);
          const dangerTrig = cosSpy.mock.calls.length + sinSpy.mock.calls.length;

          const bothSpy = new WebGLMuzzleSpy();
          drawTurretMuzzleFlash(bothSpy, dangerWithRedline);

          expect(dangerSpy.nanCount, `${delivery} flash=${flashOn}: 0 NaNs`).toBe(0);
          expect(dangerSpy.strokePathCalls, `${delivery} flash=${flashOn}: 0 strokePath`).toBe(0);
          expect(dangerSpy.triangles.length, `${delivery} flash=${flashOn}: exact 0 extra tris vs baseline`).toBe(
            normSpy.triangles.length,
          );
          expect(dangerTrig, `${delivery} flash=${flashOn}: exact 0 extra trig calls`).toBe(normTrig);
          expect(filterSpy, `${delivery}: 0 Array.filter allocations`).not.toHaveBeenCalled();
          expect(mapSpy, `${delivery}: 0 Array.map allocations`).not.toHaveBeenCalled();
          expect(sliceSpy, `${delivery}: 0 Array.slice allocations`).not.toHaveBeenCalled();

          // inDangerZone takes strict visual priority over inRedline when both are true
          expect(
            bothSpy.triangles,
            `${delivery} flash=${flashOn}: inDangerZone=true + inRedline=true identical to inDangerZone=true alone`,
          ).toEqual(dangerSpy.triangles);

          // Exact geometry identity (vertices + backing pass 0-extra-tri parity) vs baseline
          const stripStyle = (t: RecordedTri) => ({
            x0: t.x0, y0: t.y0, x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2,
          });
          expect(
            dangerSpy.triangles.map(stripStyle),
            `${delivery} flash=${flashOn}: exact vertex geometry identity vs baseline`,
          ).toEqual(normSpy.triangles.map(stripStyle));
          const normBkSpy = new WebGLMuzzleSpy();
          const dangerBkSpy = new WebGLMuzzleSpy();
          drawTurretMuzzleFlash(normBkSpy, { ...baseNormal, passMode: 'backing', backingPadPx: 2 });
          drawTurretMuzzleFlash(dangerBkSpy, { ...dangerAlone, passMode: 'backing', backingPadPx: 2 });
          expect(
            dangerBkSpy.triangles,
            `${delivery} flash=${flashOn}: passMode='backing' 100% identical to baseline (0 extra tris)`,
          ).toEqual(normBkSpy.triangles);

          // Distinct coral-danger colors vs normal & redline
          const expectedOuter = flashOn ? MUZZLE_OUTER_DANGER_HEX : MUZZLE_EMBER_DANGER_HEX;
          const colors = new Set(dangerSpy.triangles.map((t) => t.color));
          expect(
            colors.has(expectedOuter),
            `${delivery} flash=${flashOn}: emits danger outer 0x${expectedOuter.toString(16)}`,
          ).toBe(true);
          if (flashOn) {
            expect(
              colors.has(MUZZLE_CORE_DANGER_HEX),
              `${delivery} flash=true: emits danger core 0x${MUZZLE_CORE_DANGER_HEX.toString(16)}`,
            ).toBe(true);
          } else {
            expect(colors.size, `${delivery} flash=false: single steady danger ember tone`).toBe(1);
          }

          for (const tri of dangerSpy.triangles) {
            expect(
              FORBIDDEN_NON_DANGER_HEXES.has(tri.color),
              `${delivery} flash=${flashOn}: never falls back to normal/redline 0x${tri.color.toString(16)}`,
            ).toBe(false);
            expect(isPureWhite255(tri.color), `${delivery}: pureWhite255 === 0`).toBe(false);
            expect(hasAny255Channel(tri.color), `${delivery}: no 255 whiteout channel`).toBe(false);
            expect(tri.alpha, `${delivery}: alpha <= 0.96`).toBeLessThanOrEqual(MAX_DANGER_ALPHA_CAP + 1e-9);
            expect(tri.alpha, `${delivery}: alpha < 0.99`).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
          }

          // Clear perceptual separation from normal & redline outer colors
          const normOuter = normSpy.triangles[0]!.color;
          const rlOuter = rlSpy.triangles[0]!.color;
          expect(rgbDist(expectedOuter, normOuter), `${delivery} distinct from normal`).toBeGreaterThanOrEqual(90);
          expect(rgbDist(expectedOuter, rlOuter), `${delivery} distinct from redline`).toBeGreaterThanOrEqual(90);
        }
      }
    } finally {
      cosSpy.mockRestore();
      sinSpy.mockRestore();
      filterSpy.mockRestore();
      mapSpy.mockRestore();
      sliceSpy.mockRestore();
    }
  });

  it('3. 101-step Flash monotonicity (0 float & 0 8-bit inversions, smooth 0%->1% ΔL < 0.02) + WCAG 1.4.11 >= 3.05:1 over all 5 bare asphalt tones, Pass-1 0x0d1015@0.88 backed & 1x/2x Bulwark aura peak/trough — direct drawTurretMuzzleFlash AND AshtideScene Pass-2 override ramp', () => {
    const bulwarkPhases = [
      { label: 'bulwark-trough@555.56ms', timeMs: BULWARK_TROUGH_MS },
      { label: 'bulwark-peak@185.19ms', timeMs: BULWARK_PEAK_MS },
    ] as const;

    const auraTable = bulwarkPhases.map((bp) => ({
      label: bp.label,
      tones: Array.from({ length: 101 }, (_, step) => {
        const scratch = createBulwarkAuraToneScratch();
        fillBulwarkAuraVisualTone(scratch, step > 0, step / 100, bp.timeMs);
        return { ...scratch };
      }),
    }));

    const backRgb = unpackHex(DARK_BACKING_HEX);

    // 3A. Sample 101 steps directly from drawTurretMuzzleFlash (smoothMorph=true)
    const directSamples = Array.from({ length: 101 }, (_, step) => {
      const fi = step / 100;
      const bkSpy = new WebGLMuzzleSpy();
      const fgSpy = new WebGLMuzzleSpy();
      const base = makeMuzzleOpts('pierce_slug', {
        inRedline: false,
        inDangerZone: true,
        bright: true,
        smoothMorph: true,
        flashVisible: step > 0,
        flashIntensity: fi,
      });
      drawTurretMuzzleFlash(bkSpy, { ...base, passMode: 'backing', backingPadPx: 2 });
      drawTurretMuzzleFlash(fgSpy, { ...base, passMode: 'foreground' });

      expect(bkSpy.triangles.length, `direct step=${step}: backing emitted`).toBeGreaterThan(0);
      expect(fgSpy.triangles.length, `direct step=${step}: fg emitted`).toBeGreaterThan(0);
      const outerTri = fgSpy.triangles[0]!;
      const coreTri = fgSpy.triangles.find((t) => t.color === MUZZLE_CORE_DANGER_HEX);
      if (step === 0) {
        expect(outerTri.color).toBe(MUZZLE_EMBER_DANGER_HEX);
        expect(coreTri).toBeUndefined();
      } else if (step === 100) {
        expect(outerTri.color).toBe(MUZZLE_OUTER_DANGER_HEX);
        expect(coreTri).toBeDefined();
      }
      expect(hasAny255Channel(outerTri.color), `direct step=${step}: outer no 255`).toBe(false);
      expect(outerTri.alpha, `direct step=${step}: outer alpha <= 0.96`).toBeLessThanOrEqual(
        MAX_DANGER_ALPHA_CAP + 1e-9,
      );
      if (coreTri !== undefined) {
        expect(hasAny255Channel(coreTri.color), `direct step=${step}: core no 255`).toBe(false);
        expect(coreTri.alpha, `direct step=${step}: core alpha <= 0.96`).toBeLessThanOrEqual(
          MAX_DANGER_ALPHA_CAP + 1e-9,
        );
      }
      return {
        step,
        backAlpha: bkSpy.triangles[0]!.alpha,
        outerColor: outerTri.color,
        outerAlpha: outerTri.alpha,
        coreColor: coreTri?.color ?? MUZZLE_CORE_DANGER_HEX,
        coreAlpha: coreTri?.alpha ?? 0,
      };
    });

    // 3B. Sample 101 steps from live AshtideScene.drawTurret Pass-1 + Pass-2 override ramp
    const s = mountCleanScene('ridgebreaker', 6263);
    const sceneSamples = Array.from({ length: 101 }, (_, step) => {
      const fi = step / 100;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: step > 0,
        flashIntensity: fi,
        shakeEnabled: false,
        shakeIntensity: 0,
      };
      s.sim.turret.heat = 0;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      s.muzzleFlash = {
        x: TURRET_X,
        y: TURRET_Y - 49.5,
        angle: -Math.PI * 0.5,
        remainingMs: 52,
        totalMs: 52,
        inRedline: false,
        inDangerZone: true,
        bright: true,
      };
      const wGfx = new SceneWebGLSpy(s.textures as never);
      const fGfx = new SceneWebGLSpy(s.textures as never);
      s.drawTurret(wGfx, fGfx, -Math.PI * 0.5, 0);

      const darkShapes = fGfx.shapes.filter((sh) => sh.color === DARK_BACKING_HEX);
      const fgShapes = fGfx.shapes.filter((sh) => sh.color !== DARK_BACKING_HEX);
      expect(darkShapes.length, `scene step=${step}: Pass-1 backing present`).toBeGreaterThan(0);
      expect(fgShapes.length, `scene step=${step}: Pass-2 fg present`).toBeGreaterThan(0);

      const outerShape = fgShapes[0]!;
      const coreShape = fgShapes.find((sh) => sh.color === MUZZLE_CORE_DANGER_HEX);
      if (step === 0) {
        expect(outerShape.color).toBe(MUZZLE_EMBER_DANGER_HEX);
        expect(coreShape).toBeUndefined();
      } else if (step === 100) {
        expect(outerShape.color).toBe(MUZZLE_OUTER_DANGER_HEX);
        expect(coreShape).toBeDefined();
      }
      expect(hasAny255Channel(outerShape.color), `scene step=${step}: outer no 255`).toBe(false);
      expect(outerShape.alpha, `scene step=${step}: outer alpha <= 0.96`).toBeLessThanOrEqual(
        MAX_DANGER_ALPHA_CAP + 1e-9,
      );
      if (coreShape !== undefined) {
        expect(hasAny255Channel(coreShape.color), `scene step=${step}: core no 255`).toBe(false);
        expect(coreShape.alpha, `scene step=${step}: core alpha <= 0.96`).toBeLessThanOrEqual(
          MAX_DANGER_ALPHA_CAP + 1e-9,
        );
      }
      return {
        step,
        backAlpha: darkShapes[0]!.alpha,
        outerColor: outerShape.color,
        outerAlpha: outerShape.alpha,
        coreColor: coreShape?.color ?? MUZZLE_CORE_DANGER_HEX,
        coreAlpha: coreShape?.alpha ?? 0,
      };
    });

    const verifyRamp = (
      pathLabel: string,
      samples: readonly {
        readonly step: number;
        readonly backAlpha: number;
        readonly outerColor: number;
        readonly outerAlpha: number;
        readonly coreColor: number;
        readonly coreAlpha: number;
      }[],
      checkCoreSmooth01: boolean,
    ) => {
      // Channel-wise monotonic endpoints 0% <= 100%
      const firstRgb = unpackHex(samples[0]!.outerColor);
      const lastRgb = unpackHex(samples[100]!.outerColor);
      expect(firstRgb[0]).toBeLessThanOrEqual(lastRgb[0]);
      expect(firstRgb[1]).toBeLessThanOrEqual(lastRgb[1]);
      expect(firstRgb[2]).toBeLessThanOrEqual(lastRgb[2]);

      // 1) All 5 bare asphalt surfaces (bare + Pass-1 0x0d1015@0.88 backed)
      for (const surf of FIVE_BARE_ASPHALT_SURFACES) {
        const bgRgb = unpackHex(surf.hex);
        const bgLum = rgbLum(bgRgb);
        let prevBareF = -1;
        let prevBare8 = -1;
        let prevBackedF = -1;
        let prevBacked8 = -1;
        let prevCoreF = -1;
        let prevCore8 = -1;

        for (let step = 0; step <= 100; step += 1) {
          const sp = samples[step]!;
          const fgRgb = unpackHex(sp.outerColor);

          const bareF = blendFloat(fgRgb, sp.outerAlpha, bgRgb);
          const bare8 = blend8Bit(fgRgb, sp.outerAlpha, bgRgb);
          const lBareF = rgbLum(bareF);
          const lBare8 = rgbLum(bare8);
          expect(
            contrastRatio(lBareF, bgLum),
            `${pathLabel} bare ${surf.label} step=${step} float CR >= 3.05`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(
            contrastRatio(lBare8, bgLum),
            `${pathLabel} bare ${surf.label} step=${step} 8-bit CR >= 3.05`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

          // Pass-1 0x0d1015@0.88..0.90 backed
          const bkF = blendFloat(backRgb, sp.backAlpha, bgRgb);
          const bk8 = blend8Bit(backRgb, sp.backAlpha, bgRgb);
          const backedF = blendFloat(fgRgb, sp.outerAlpha, bkF);
          const backed8 = blend8Bit(fgRgb, sp.outerAlpha, bk8);
          const lBackedF = rgbLum(backedF);
          const lBacked8 = rgbLum(backed8);
          expect(
            contrastRatio(lBackedF, rgbLum(bkF)),
            `${pathLabel} backed ${surf.label} step=${step} float CR >= 3.05`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(
            contrastRatio(lBacked8, rgbLum(bk8)),
            `${pathLabel} backed ${surf.label} step=${step} 8-bit CR >= 3.05`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

          // Core over outer over Pass-1 backing
          const coreRgb = unpackHex(sp.coreColor);
          const compCoreF = sp.coreAlpha > 0 ? blendFloat(coreRgb, sp.coreAlpha, backedF) : backedF;
          const compCore8 = sp.coreAlpha > 0 ? blend8Bit(coreRgb, sp.coreAlpha, backed8) : backed8;
          const lCoreF = rgbLum(compCoreF);
          const lCore8 = rgbLum(compCore8);

          if (step === 1) {
            expect(
              Math.abs(lBareF - prevBareF),
              `${pathLabel} bare ${surf.label} smooth 0%->1% ΔL < 0.02`,
            ).toBeLessThan(0.02);
            expect(
              Math.abs(lBackedF - prevBackedF),
              `${pathLabel} backed ${surf.label} smooth 0%->1% ΔL < 0.02`,
            ).toBeLessThan(0.02);
            if (checkCoreSmooth01) {
              expect(
                Math.abs(lCoreF - prevCoreF),
                `${pathLabel} core ${surf.label} smooth 0%->1% ΔL < 0.02`,
              ).toBeLessThan(0.02);
            }
          }

          if (prevBareF >= 0) {
            expect(lBareF, `${pathLabel} bare ${surf.label} float 0-inv ${step - 1}->${step}`).toBeGreaterThanOrEqual(
              prevBareF - 1e-12,
            );
            expect(lBare8, `${pathLabel} bare ${surf.label} 8-bit 0-inv ${step - 1}->${step}`).toBeGreaterThanOrEqual(
              prevBare8 - 1e-12,
            );
            expect(
              lBackedF,
              `${pathLabel} backed ${surf.label} float 0-inv ${step - 1}->${step}`,
            ).toBeGreaterThanOrEqual(prevBackedF - 1e-12);
            expect(
              lBacked8,
              `${pathLabel} backed ${surf.label} 8-bit 0-inv ${step - 1}->${step}`,
            ).toBeGreaterThanOrEqual(prevBacked8 - 1e-12);
            expect(lCoreF, `${pathLabel} core ${surf.label} float 0-inv ${step - 1}->${step}`).toBeGreaterThanOrEqual(
              prevCoreF - 1e-12,
            );
            expect(lCore8, `${pathLabel} core ${surf.label} 8-bit 0-inv ${step - 1}->${step}`).toBeGreaterThanOrEqual(
              prevCore8 - 1e-12,
            );
          }

          prevBareF = lBareF;
          prevBare8 = lBare8;
          prevBackedF = lBackedF;
          prevBacked8 = lBacked8;
          prevCoreF = lCoreF;
          prevCore8 = lCore8;
        }
      }

      // 2) 1x/2x Bulwark aura at exact peak (185.19ms) & trough (555.56ms) over #25282f, #333845, #464b56
      for (const bp of auraTable) {
        for (const surf of BULWARK_SURFACES) {
          for (const layers of [1, 2] as const) {
            let prevF = -1;
            let prev8 = -1;
            let prevBkF = -1;
            let prevBk8 = -1;

            for (let step = 0; step <= 100; step += 1) {
              const sp = samples[step]!;
              const bg = resolveAuraBg(surf.hex, bp.tones[step]!, layers);
              const fgRgb = unpackHex(sp.outerColor);

              const outF = blendFloat(fgRgb, sp.outerAlpha, bg.f);
              const out8 = blend8Bit(fgRgb, sp.outerAlpha, bg.b8);
              const lF = rgbLum(outF);
              const l8 = rgbLum(out8);
              expect(
                contrastRatio(lF, rgbLum(bg.f)),
                `${pathLabel} ${surf.label}+${layers}x ${bp.label} step=${step} unbacked float CR >= 3.05`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
              expect(
                contrastRatio(l8, rgbLum(bg.b8)),
                `${pathLabel} ${surf.label}+${layers}x ${bp.label} step=${step} unbacked 8-bit CR >= 3.05`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

              const bkF = blendFloat(backRgb, sp.backAlpha, bg.f);
              const bk8 = blend8Bit(backRgb, sp.backAlpha, bg.b8);
              const backedF = blendFloat(fgRgb, sp.outerAlpha, bkF);
              const backed8 = blend8Bit(fgRgb, sp.outerAlpha, bk8);
              const lBkF = rgbLum(backedF);
              const lBk8 = rgbLum(backed8);
              expect(
                contrastRatio(lBkF, rgbLum(bkF)),
                `${pathLabel} ${surf.label}+${layers}x ${bp.label} step=${step} backed float CR >= 3.05`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
              expect(
                contrastRatio(lBk8, rgbLum(bk8)),
                `${pathLabel} ${surf.label}+${layers}x ${bp.label} step=${step} backed 8-bit CR >= 3.05`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

              if (prevF >= 0) {
                expect(
                  lF,
                  `${pathLabel} ${surf.label}+${layers}x ${bp.label} float 0-inv ${step - 1}->${step}`,
                ).toBeGreaterThanOrEqual(prevF - 1e-12);
                expect(
                  l8,
                  `${pathLabel} ${surf.label}+${layers}x ${bp.label} 8-bit 0-inv ${step - 1}->${step}`,
                ).toBeGreaterThanOrEqual(prev8 - 1e-12);
                expect(
                  lBkF,
                  `${pathLabel} backed ${surf.label}+${layers}x ${bp.label} float 0-inv ${step - 1}->${step}`,
                ).toBeGreaterThanOrEqual(prevBkF - 1e-12);
                expect(
                  lBk8,
                  `${pathLabel} backed ${surf.label}+${layers}x ${bp.label} 8-bit 0-inv ${step - 1}->${step}`,
                ).toBeGreaterThanOrEqual(prevBk8 - 1e-12);
              }
              prevF = lF;
              prev8 = l8;
              prevBkF = lBkF;
              prevBk8 = lBk8;
            }
          }
        }
      }
    };

    verifyRamp('direct-drawTurretMuzzleFlash', directSamples, true);
    verifyRamp('scene-Pass2-override', sceneSamples, true);

    // [Audit R46 P2-2] Verify all 6 deliveries satisfy smooth 0%->1% core & outer ramp and Pass-1 backing across all 6 silhouettes
    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      const s0 = new WebGLMuzzleSpy();
      const s1 = new WebGLMuzzleSpy();
      const s100 = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(
        s0,
        makeMuzzleOpts(delivery, { inDangerZone: true, smoothMorph: true, flashVisible: false, flashIntensity: 0 }),
      );
      drawTurretMuzzleFlash(
        s1,
        makeMuzzleOpts(delivery, { inDangerZone: true, smoothMorph: true, flashVisible: true, flashIntensity: 0.01 }),
      );
      drawTurretMuzzleFlash(
        s100,
        makeMuzzleOpts(delivery, { inDangerZone: true, smoothMorph: true, flashVisible: true, flashIntensity: 1 }),
      );
      const core1 = s1.triangles.find((t) => t.color === MUZZLE_CORE_DANGER_HEX);
      const core100 = s100.triangles.find((t) => t.color === MUZZLE_CORE_DANGER_HEX);
      expect(core1, `${delivery}@1% emits smooth danger core`).toBeDefined();
      expect(core100, `${delivery}@100% emits full danger core`).toBeDefined();
      expect(core1!.alpha, `${delivery}@1% smooth core alpha <= 0.015`).toBeLessThanOrEqual(0.015);
      expect(core100!.alpha, `${delivery}@100% exact 0.96 core alpha`).toBeCloseTo(0.96, 6);
      const bg25 = unpackHex(0x25282f);
      const out0 = s0.triangles[0]!;
      const out1 = s1.triangles[0]!;
      const dLCore01 =
        rgbLum(blendFloat(unpackHex(core1!.color), core1!.alpha, blendFloat(unpackHex(out1.color), out1.alpha, bg25))) -
        rgbLum(blendFloat(unpackHex(out0.color), out0.alpha, bg25));
      expect(dLCore01, `${delivery} 0%->1% core ΔL < 0.02`).toBeLessThan(0.02);
    }
  });

  it('4. Plan-A 2-Pass order, WebGL fast-batch vs reference & Canvas2D fallback parity, clipBounds parity, Flash fail-closed hardening, !bright throttled 0.14*t cap, and audit-r22 underlay CR >= 3.0', () => {
    const straddleClip: TurretClipBounds = {
      minX: TURRET_X - 18,
      maxX: TURRET_X + 18,
      minY: TURRET_Y - 62,
      maxY: TURRET_Y - 36,
    };

    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      const dangerOpts = makeMuzzleOpts(delivery, {
        inRedline: false,
        inDangerZone: true,
        bright: true,
        smoothMorph: true,
        flashVisible: true,
        flashIntensity: 0.85,
      });

      // 4A. Plan-A 2-Pass order (0x0d1015 backing strictly before coral foreground)
      const twoPassSpy = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(twoPassSpy, { ...dangerOpts, passMode: 'backing', backingPadPx: 2 });
      drawTurretMuzzleFlash(twoPassSpy, { ...dangerOpts, passMode: 'foreground' });
      const bkTris = twoPassSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const fgTris = twoPassSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      expect(bkTris.length, `${delivery}: backing emitted`).toBeGreaterThan(0);
      expect(fgTris.length, `${delivery}: fg emitted`).toBeGreaterThan(0);
      expect(
        Math.max(...bkTris.map((t) => t.order)),
        `${delivery}: all 0x0d1015 backings strictly precede foreground`,
      ).toBeLessThan(Math.min(...fgTris.map((t) => t.order)));

      // 4B. WebGL fast-batch vs reference fillTriangle exact float32/u32 buffer parity
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      drawTurretMuzzleFlash(fast.gfx as unknown as MuzzleFlashGraphicsLike, {
        ...dangerOpts,
        passMode: 'backing',
        backingPadPx: 2,
      });
      drawTurretMuzzleFlash(fast.gfx as unknown as MuzzleFlashGraphicsLike, {
        ...dangerOpts,
        passMode: 'foreground',
      });
      drawTurretMuzzleFlash(ref.gfx as unknown as MuzzleFlashGraphicsLike, {
        ...dangerOpts,
        passMode: 'backing',
        backingPadPx: 2,
      });
      drawTurretMuzzleFlash(ref.gfx as unknown as MuzzleFlashGraphicsLike, {
        ...dangerOpts,
        passMode: 'foreground',
      });
      expect(getFastWebGLGraphicsBatchStats(fast.gfx)!.hasLegacySeg).toBe(false);
      expect(fast.counters.strokePathCalls).toBe(0);
      const fastBuf = fast.render();
      const refBuf = ref.render();
      expect(fastBuf.vertexCount).toBeGreaterThan(0);
      expect(Array.from(fastBuf.f32)).toEqual(Array.from(refBuf.f32));
      expect(Array.from(fastBuf.u32)).toEqual(Array.from(refBuf.u32));

      // 4C. Canvas2D fallback parity (0 strokePath, 0 NaNs, matching bbox & danger colors)
      const wglSpy = new WebGLMuzzleSpy();
      const c2dSpy = new Canvas2DMuzzleSpy();
      const opts100 = makeMuzzleOpts(delivery, {
        inRedline: false,
        inDangerZone: true,
        bright: true,
        flashVisible: true,
        flashIntensity: 1.0,
      });
      drawTurretMuzzleFlash(wglSpy, opts100);
      drawTurretMuzzleFlash(c2dSpy, opts100);
      expect(c2dSpy.strokePathCalls, `${delivery} c2d: 0 strokePath`).toBe(0);
      expect(c2dSpy.nanCount, `${delivery} c2d: 0 NaNs`).toBe(0);
      expect(c2dSpy.polys.length, `${delivery} c2d: non-empty`).toBeGreaterThan(0);
      expect(c2dSpy.polys.some((p) => p.color === MUZZLE_OUTER_DANGER_HEX)).toBe(true);
      expect(c2dSpy.polys.some((p) => p.color === MUZZLE_CORE_DANGER_HEX)).toBe(true);
      const wBox = triBBox(wglSpy.triangles);
      const cBox = polyBBox(c2dSpy.polys);
      expect(cBox.minX).toBeCloseTo(wBox.minX, 3);
      expect(cBox.maxX).toBeCloseTo(wBox.maxX, 3);
      expect(cBox.minY).toBeCloseTo(wBox.minY, 3);
      expect(cBox.maxY).toBeCloseTo(wBox.maxY, 3);

      // 4D. clipBounds parity (WebGL & Canvas2D strictly within clip rect)
      const wglClip = new WebGLMuzzleSpy();
      const c2dClip = new Canvas2DMuzzleSpy();
      const clippedOpts = { ...opts100, clipBounds: straddleClip };
      drawTurretMuzzleFlash(wglClip, clippedOpts);
      drawTurretMuzzleFlash(c2dClip, clippedOpts);
      expect(wglClip.triangles.length, `${delivery} wgl clip non-empty`).toBeGreaterThan(0);
      expect(c2dClip.polys.length, `${delivery} c2d clip non-empty`).toBeGreaterThan(0);
      for (const t of wglClip.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(straddleClip.minX - 1e-6);
          expect(x).toBeLessThanOrEqual(straddleClip.maxX + 1e-6);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(straddleClip.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(straddleClip.maxY + 1e-6);
        }
      }
      for (const p of c2dClip.polys) {
        for (const [x, y] of p.points) {
          expect(x).toBeGreaterThanOrEqual(straddleClip.minX - 1e-6);
          expect(x).toBeLessThanOrEqual(straddleClip.maxX + 1e-6);
          expect(y).toBeGreaterThanOrEqual(straddleClip.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(straddleClip.maxY + 1e-6);
        }
      }
    }

    // 4E. Flash fail-closed hardening under inDangerZone=true
    const offRef = new WebGLMuzzleSpy();
    drawTurretMuzzleFlash(
      offRef,
      makeMuzzleOpts('pierce_slug', {
        inDangerZone: true,
        flashVisible: false,
        flashIntensity: 0,
        smoothMorph: true,
      }),
    );
    const maxRef = new WebGLMuzzleSpy();
    drawTurretMuzzleFlash(
      maxRef,
      makeMuzzleOpts('pierce_slug', {
        inDangerZone: true,
        flashVisible: true,
        flashIntensity: 1.0,
        smoothMorph: true,
      }),
    );
    // Negative / huge finite (> 1e6) fails closed to Flash-OFF; non-finite NaN/Inf fails closed to 0 draws (existing contract)
    for (const badClosed of [-0.5, 1e308] as const) {
      const spy = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(
        spy,
        makeMuzzleOpts('pierce_slug', {
          inDangerZone: true,
          flashVisible: true,
          flashIntensity: badClosed,
          smoothMorph: true,
        }),
      );
      expect(spy.triangles, `flashIntensity=${badClosed} fails closed to Flash-OFF`).toEqual(offRef.triangles);
    }
    for (const nonFin of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const spy = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(
        spy,
        makeMuzzleOpts('pierce_slug', {
          inDangerZone: true,
          flashVisible: true,
          flashIntensity: nonFin,
          smoothMorph: true,
        }),
      );
      expect(spy.triangles, `non-finite flashIntensity=${String(nonFin)} fails closed`).toHaveLength(0);
    }
    const clampedSpy = new WebGLMuzzleSpy();
    drawTurretMuzzleFlash(
      clampedSpy,
      makeMuzzleOpts('pierce_slug', {
        inDangerZone: true,
        flashVisible: true,
        flashIntensity: 2.5,
        smoothMorph: true,
      }),
    );
    expect(clampedSpy.triangles, 'finite > 1 clamps cleanly to 1.0').toEqual(maxRef.triangles);

    // 4F. !bright throttled cap (0.14 * t in scene, unbacked, danger ember hex, 0 core, ΔL < 0.085)
    const sThrottled = mountCleanScene('mawbore', 6264);
    for (const progress of [1.0, 0.5] as const) {
      sThrottled.muzzleFlash = {
        x: TURRET_X,
        y: TURRET_Y - 37.6,
        angle: -Math.PI * 0.5,
        remainingMs: 52 * progress,
        totalMs: 52,
        inRedline: false,
        inDangerZone: true,
        bright: false,
      };
      const wGfx = new SceneWebGLSpy(sThrottled.textures as never);
      const fGfx = new SceneWebGLSpy(sThrottled.textures as never);
      sThrottled.drawTurret(wGfx, fGfx, -Math.PI * 0.5, 0);
      expect(fGfx.strokePathCalls).toBe(0);
      expect(fGfx.shapes.length).toBeGreaterThan(0);
      expect(
        fGfx.shapes.some((sh) => sh.color === DARK_BACKING_HEX),
        `!bright progress=${progress}: strictly unbacked`,
      ).toBe(false);
      expect(
        fGfx.shapes.every((sh) => sh.color === MUZZLE_EMBER_DANGER_HEX),
        `!bright progress=${progress}: emits danger ember 0x${MUZZLE_EMBER_DANGER_HEX.toString(16)}`,
      ).toBe(true);
      expect(
        fGfx.shapes.every((sh) => Math.abs(sh.alpha - 0.14 * progress) < 1e-6),
        `!bright progress=${progress}: exact 0.14 * t alpha cap`,
      ).toBe(true);
      // Verify anti-strobe deltaL < 0.085 over all 5 asphalts, 2x Bulwark aura, and #685434 centerline
      for (const surfHex of [0x25282f, 0x2c303a, 0x333845, 0x3b404d, 0x464b56, 0x416674, 0x685434] as const) {
        const bg = unpackHex(surfHex);
        const dL = rgbLum(blendFloat(unpackHex(MUZZLE_EMBER_DANGER_HEX), 0.14 * progress, bg)) - rgbLum(bg);
        expect(dL, `scene !bright progress=${progress} over 0x${surfHex.toString(16)} ΔL < 0.085`).toBeLessThan(0.085);
      }
    }

    // 4G. [Audit R46 P1-1] Direct drawTurretMuzzleFlash !bright danger-zone MUST clear ΔL < 0.085 across ALL 6 deliveries & 8 combat surfaces (incl. #685434)
    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      const directThrottledSpy = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(
        directThrottledSpy,
        makeMuzzleOpts(delivery, {
          inRedline: false,
          inDangerZone: true,
          flashVisible: true,
          flashIntensity: 1,
          bright: false,
          progress: 1,
        }),
      );
      expect(directThrottledSpy.triangles.length, `${delivery} direct !bright emits triangles`).toBeGreaterThan(0);
      for (const tri of directThrottledSpy.triangles) {
        expect(tri.color, `${delivery} direct !bright uses danger ember hex`).toBe(MUZZLE_EMBER_DANGER_HEX);
        for (const surfHex of [0x25282f, 0x2c303a, 0x333845, 0x3b404d, 0x464b56, 0x416674, 0x685434] as const) {
          const bg = unpackHex(surfHex);
          const dL = rgbLum(blendFloat(unpackHex(tri.color), tri.alpha, bg)) - rgbLum(bg);
          expect(
            dL,
            `${delivery} direct !bright alpha=${tri.alpha.toFixed(3)} over 0x${surfHex.toString(16)} ΔL < 0.085`,
          ).toBeLessThan(0.085);
        }
      }
    }

    // 4H. [Audit R46 P2-2] Grazing-clip & sub-epsilon MUZZLE_PROBE_GFX zero-orphan-backing guard under inDangerZone=true
    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      const fgRefSpy = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(
        fgRefSpy,
        makeMuzzleOpts(delivery, {
          inDangerZone: true,
          passMode: 'foreground',
          flashVisible: true,
          flashIntensity: 1,
        }),
      );
      const fgBox = triBBox(fgRefSpy.triangles);
      // Clip rectangle sits 0.5px outside unpadded foreground yet strictly inside the +2px backing pad -> 0 orphan tris & 0 fillStyle calls!
      const grazingClip: TurretClipBounds = {
        minX: fgBox.maxX + 0.5,
        maxX: fgBox.maxX + 20,
        minY: fgBox.minY - 4,
        maxY: fgBox.maxY + 4,
      };
      const orphanClipSpy = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(
        orphanClipSpy,
        makeMuzzleOpts(delivery, {
          inDangerZone: true,
          passMode: 'backing',
          backingPadPx: 2,
          flashVisible: true,
          flashIntensity: 1,
          clipBounds: grazingClip,
        }),
      );
      expect(orphanClipSpy.triangles.length, `${delivery} grazing-clip backing emits 0 orphan tris`).toBe(0);
      expect(orphanClipSpy.fillStyleCalls, `${delivery} grazing-clip backing emits 0 fillStyle calls`).toBe(0);

      const subEpsSpy = new WebGLMuzzleSpy();
      drawTurretMuzzleFlash(
        subEpsSpy,
        makeMuzzleOpts(delivery, {
          inDangerZone: true,
          passMode: 'backing',
          backingPadPx: 2,
          scale: 1e-9,
        }),
      );
      expect(subEpsSpy.triangles.length, `${delivery} sub-epsilon backing emits 0 orphan tris`).toBe(0);
      expect(subEpsSpy.fillStyleCalls, `${delivery} sub-epsilon backing emits 0 fillStyle calls`).toBe(0);
    }

    // 4I. [Audit R46 P1-2 & P2-2 + R158-3 P2 + R160-4 P2] Direct fail-closed hardening of exported helpers:
    // isMuzzleFlashDangerShot AND throttleRedline.resolveThrottleRedlineState.inDangerZone MUST BOTH use strict `>`
    // matching sim isInRedlineZone (<= redlineMaxRatio), throttleRedline inCriticalZone (> dangerThreshold),
    // and soundEngine M5-27 (> dangerThreshold) so exact 0.90 (or widened redlineMaxRatio) never splits HUD/aura/flash/audio!
    expect(isMuzzleFlashDangerShot(false, 0.899, 0.9)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, 0.9, 0.9)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, 0.9001, 0.9)).toBe(true);
    {
      const a11yOn = { flashEnabled: true, flashIntensity: 1 };
      const mkThrottleIn = (heatRatio: number, redlineMaxRatio = 0.9, overheated = false) => ({
        heatRatio,
        redlineMinRatio: 0.7,
        redlineMaxRatio,
        redlineDamageBonus: 0.45,
        overheated,
        throttleTier: 3 as const,
        visualTimeMs: 250,
      });
      for (const [hr, rm, expected] of [
        [0.899, 0.9, false],
        [0.9, 0.9, false],
        [0.9001, 0.9, true],
        [0.94, 0.94, false],
        [0.9401, 0.94, true],
        [0.9, 0.35, false],
        [0.9001, 0.35, true],
        [1.0, 1.0, false],
      ] as const) {
        const tr = resolveThrottleRedlineState(mkThrottleIn(hr, rm, false), a11yOn);
        expect(tr.inDangerZone, `R160-4 throttleRedline.inDangerZone(${hr}, max=${rm}) === ${expected}`).toBe(expected);
        expect(isMuzzleFlashDangerShot(false, hr, rm), `R160-4 isMuzzleFlashDangerShot(${hr}, max=${rm}) === ${expected}`).toBe(expected);
        expect(tr.inDangerZone, `R160-4 strict parity(${hr}, max=${rm})`).toBe(isMuzzleFlashDangerShot(false, hr, rm));
      }
      expect(resolveThrottleRedlineState(mkThrottleIn(0.95, 0.9, true), a11yOn).inDangerZone).toBe(false);

      // [Audit R52-R2 #2 P1] throttleRedline barrelGlowAlpha stays at redline end (0.600) at exact 0.90 (and 1.0/1.0, #26 0.90),
      // NEVER jumping to danger start (0.602) while inDangerZone === false!
      const a11yOff = { flashEnabled: false, flashIntensity: 0 };
      expect(resolveThrottleRedlineState(mkThrottleIn(0.9, 0.9, false), a11yOff).barrelGlowAlpha).toBeCloseTo(0.6, 6);
      expect(resolveThrottleRedlineState(mkThrottleIn(0.901, 0.9, false), a11yOff).barrelGlowAlpha).toBeGreaterThan(0.602);
      expect(resolveThrottleRedlineState(mkThrottleIn(1.0, 1.0, false), a11yOff).barrelGlowAlpha).toBeCloseTo(0.6, 6);
      expect(
        resolveThrottleRedlineState(
          { ...mkThrottleIn(0.9, 0.3, false), redlineMinRatio: 0.1 },
          a11yOff,
        ).barrelGlowAlpha,
      ).toBeCloseTo(0.6, 6);

      // [Audit R52-R2 #3 P1 + R53B #1 P1] resolveTurretThermalPalette:
      // - legacy 5-arg omitted: exact 0.90 stays warm 0xf2a844, strictly > 0.90 (0.901) promotes to critical 0xfca474
      // - explicit inDangerZone=false: authoritative non-danger (e.g. widened redlineMaxRatio=0.95 + #26 at 0.92) stays warm 0xf2a844!
      expect(resolveTurretThermalPalette(0.9, false, false, 0, false).color).toBe(0xf2a844);
      expect(resolveTurretThermalPalette(0.901, false, false, 0, false).color).toBe(0xfca474);
      expect(resolveTurretThermalPalette(0.92, false, false, 0, false, false).color).toBe(0xf2a844);

      // [Audit R52-R2 #4 P2] resolveThrottleRedlineState fails CLOSED on heatRatio = +Infinity (matching isMuzzleFlashDangerShot & soundEngine)
      const infTr = resolveThrottleRedlineState(mkThrottleIn(Number.POSITIVE_INFINITY, 0.9, false), a11yOn);
      expect(infTr.heatRatio).toBe(0);
      expect(infTr.inDangerZone).toBe(false);
      expect(infTr.zone).toBe('cool');
    }
    expect(isMuzzleFlashDangerShot(false, 0.94, 0.95)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, 0.95, 0.95)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, 0.9501, 0.95)).toBe(true);
    expect(isMuzzleFlashDangerShot(false, 0.92, -0.5)).toBe(true);
    expect(isMuzzleFlashDangerShot(false, 0.92, Number.NaN)).toBe(true);
    expect(isMuzzleFlashDangerShot(false, 0.92, undefined as unknown as number)).toBe(true);
    expect(isMuzzleFlashDangerShot(false, 0.99, 1.5)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, 1.0, 1.5)).toBe(false);
    expect(isMuzzleFlashDangerShot(true, 0.99, 0.9)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, Number.NaN, 0.9)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, Number.POSITIVE_INFINITY, 0.9)).toBe(false);
    expect(isMuzzleFlashDangerShot(false, Number.NEGATIVE_INFINITY, 0.9)).toBe(false);

    // resolveMuzzleFlashDangerOuterHex MUST fail closed on 1e308 / MAX_VALUE / non-finite / <= 0
    for (const badFi of [0, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e7, 1e308, Number.MAX_VALUE] as const) {
      expect(
        resolveMuzzleFlashDangerOuterHex(badFi),
        `resolveMuzzleFlashDangerOuterHex(${String(badFi)}) fails closed to Flash-OFF ember`,
      ).toBe(MUZZLE_EMBER_DANGER_HEX);
    }
    expect(resolveMuzzleFlashDangerOuterHex(1)).toBe(MUZZLE_OUTER_DANGER_HEX);
    expect(resolveMuzzleFlashDangerOuterHex(2.5)).toBe(MUZZLE_OUTER_DANGER_HEX);

    // applySceneMuzzleFlashForegroundOverrides MUST handle null mf, strict === true booleans, and out-of-range/NaN/1e308 scalars
    expect(() =>
      applySceneMuzzleFlashForegroundOverrides(
        null as unknown as TurretMuzzleFlashOptions,
        true,
        false,
        true,
        1,
        1,
        1,
        MUZZLE_OUTER_NORMAL_HEX,
      ),
    ).not.toThrow();

    // Non-boolean truthy inDangerZone ('true', 1, {}) must NOT leak danger color; non-boolean bright ('false') must stay !bright 0.14 cap
    {
      const mfHostile = createTurretMuzzleFlashScratch();
      applySceneMuzzleFlashForegroundOverrides(
        mfHostile,
        'true' as unknown as boolean,
        false,
        true,
        1,
        1,
        1,
        MUZZLE_OUTER_NORMAL_HEX,
      );
      expect(mfHostile.outerColorOverride, "non-boolean inDangerZone='true' stays normal").toBe(MUZZLE_OUTER_NORMAL_HEX);

      const mfHostileBright = createTurretMuzzleFlashScratch();
      applySceneMuzzleFlashForegroundOverrides(
        mfHostileBright,
        true,
        false,
        'false' as unknown as boolean,
        1,
        1,
        1,
        MUZZLE_OUTER_NORMAL_HEX,
      );
      expect(mfHostileBright.outerAlphaOverride, "non-boolean bright='false' enforces 0.14 throttled cap").toBeCloseTo(
        0.14,
        6,
      );
      expect(mfHostileBright.coreAlphaOverride, "non-boolean bright='false' keeps 0 core").toBe(0);
    }

    // Scalar bounds: muzzleFi=2.5 clamps <= 0.96; muzzleFi=1e308 / NaN / -16 fails closed to Flash-OFF 0.90*t & 0 core; muzzleT=2.5 clamps to 1
    {
      const mfHi = createTurretMuzzleFlashScratch();
      applySceneMuzzleFlashForegroundOverrides(mfHi, true, false, true, 2.5, 2.5, 2.5, MUZZLE_OUTER_NORMAL_HEX);
      expect(mfHi.outerAlphaOverride, 'muzzleFi=2.5, muzzleT=2.5 outerAlpha <= 0.96').toBeLessThanOrEqual(0.96 + 1e-9);
      expect(mfHi.coreAlphaOverride, 'muzzleFi=2.5, muzzleT=2.5 coreAlpha <= 0.96').toBeLessThanOrEqual(0.96 + 1e-9);

      for (const badFi of [1e308, Number.NaN, -16] as const) {
        const mfBad = createTurretMuzzleFlashScratch();
        applySceneMuzzleFlashForegroundOverrides(mfBad, true, false, true, badFi, 1, 1, MUZZLE_OUTER_NORMAL_HEX);
        expect(mfBad.outerColorOverride, `badFi=${String(badFi)} fails closed to Flash-OFF ember`).toBe(
          MUZZLE_EMBER_DANGER_HEX,
        );
        expect(mfBad.outerAlphaOverride, `badFi=${String(badFi)} fails closed to 0.90`).toBeCloseTo(0.9, 6);
        expect(mfBad.coreAlphaOverride, `badFi=${String(badFi)} fails closed to 0 core`).toBe(0);
      }

      const mfThrottledT = createTurretMuzzleFlashScratch();
      applySceneMuzzleFlashForegroundOverrides(mfThrottledT, true, false, false, 1, 1, 2.5, MUZZLE_OUTER_NORMAL_HEX);
      expect(mfThrottledT.outerAlphaOverride, '!bright muzzleT=2.5 clamps to 0.14').toBeCloseTo(0.14, 6);

      const mfBadNormalColor = createTurretMuzzleFlashScratch();
      applySceneMuzzleFlashForegroundOverrides(mfBadNormalColor, false, false, true, 0.5, 0.5, 1, Number.NaN);
      expect(mfBadNormalColor.outerColorOverride, 'NaN normalColorOn falls back to normal ember hex').toBe(
        MUZZLE_EMBER_NORMAL_HEX,
      );
    }

    // 4G. audit-r22 underlay CR >= 3.0 across all dark chassis / recess / asphalt underlays
    for (const underlayHex of [0x0d1015, 0x11151d, 0x181c24, 0x25282f, 0x333845, 0x464b56, 0x4a525d] as const) {
      const bg = unpackHex(underlayHex);
      const bgL = rgbLum(bg);
      const emberOut = blendFloat(unpackHex(MUZZLE_EMBER_DANGER_HEX), 0.9, bg);
      const flashOut = blendFloat(unpackHex(MUZZLE_OUTER_DANGER_HEX), 0.96, bg);
      expect(
        contrastRatio(rgbLum(emberOut), bgL),
        `audit-r22 danger ember over 0x${underlayHex.toString(16)} CR >= 3.0`,
      ).toBeGreaterThanOrEqual(MIN_AUDIT_R22_UNDERLAY_CR);
      expect(
        contrastRatio(rgbLum(flashOut), bgL),
        `audit-r22 danger flash over 0x${underlayHex.toString(16)} CR >= 3.0`,
      ).toBeGreaterThanOrEqual(MIN_AUDIT_R22_UNDERLAY_CR);
    }
  });

  it('5. Real stepSim + AshtideScene.consumeSimEvents + renderWorld(1) E2E across all 6 turrets: cold, redline, danger zone (heat>=90%, inRedline=false, scale stays 1.32x), widened redlineMaxRatio, overheated fail-closed, and clean shutdown/reset', () => {
    for (const { turretId, delivery, tierScale } of CANONICAL_TURRETS) {
      const s = mountCleanScene(turretId, 6265 + turretId.length);
      const maxHeat = s.sim.turret.spec.maxHeat;

      const fireAndRender = (opts: {
        label: string;
        preHeatRatio: number;
        redlineMaxRatio: number;
        flashOn: boolean;
        patchFireEv?: (ev: FireEvent) => FireEvent;
      }) => {
        s.sim.ashers = [];
        s.sim.projectiles = [];
        s.sim.burnZones = [];
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.recoil = 0;
        s.sim.turret.redlineMaxRatio = opts.redlineMaxRatio;
        s.sim.turret.heat = maxHeat * opts.preHeatRatio;
        s.sim.turret.inRedlineZone =
          opts.preHeatRatio >= s.sim.turret.redlineMinRatio &&
          opts.preHeatRatio <= opts.redlineMaxRatio;
        s.muzzleFlashBrightCooldownMs = 0;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: opts.flashOn,
          flashIntensity: opts.flashOn ? 1.0 : 0,
          shakeEnabled: false,
          shakeIntensity: 0,
          reducedMotion: false,
        };

        s.renderInterp.captureBeforeTick(s.sim);
        const rawEvents = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
        const fireEv = rawEvents.find((e): e is FireEvent => e.type === 'fire');
        expect(fireEv, `${turretId} (${opts.label}): stepSim emits fire event`).toBeDefined();

        const events =
          opts.patchFireEv !== undefined
            ? rawEvents.map((e) => (e.type === 'fire' ? opts.patchFireEv!(e) : e))
            : rawEvents;

        // If the shot itself crossed 100% into overheat in sim, keep turret non-overheated only when testing patched heatRatio < 1
        if (opts.patchFireEv !== undefined) {
          s.sim.turret.overheated = false;
          s.sim.turret.heat = maxHeat * Math.min(0.96, opts.preHeatRatio);
        }

        const hashBefore = hashSimState(s.sim);
        s.consumeSimEvents(events);
        expect(hashSimState(s.sim), `${turretId} (${opts.label}): consumeSimEvents preserves SimState`).toBe(
          hashBefore,
        );

        // Render via real renderWorld(1) (isolate muzzle flash cleanly from projectiles while keeping turret state intact)
        s.sim.projectiles = [];
        s.sim.ashers = [];
        const worldGfx = new SceneWebGLSpy(s.textures as never);
        const fxGfx = new SceneWebGLSpy(s.textures as never);
        s.worldGfx = worldGfx;
        s.fxGfx = fxGfx;
        s.visualTimeMs += 16;
        s.renderWorld(1);

        expect(worldGfx.strokePathCalls, `${turretId} (${opts.label}): 0 worldGfx strokePath`).toBe(0);
        expect(fxGfx.strokePathCalls, `${turretId} (${opts.label}): 0 fxGfx strokePath`).toBe(0);
        expect(worldGfx.nanCount + fxGfx.nanCount, `${turretId} (${opts.label}): 0 NaNs`).toBe(0);

        return {
          fxShapes: fxGfx.shapes.slice(),
          muzzleFlash: { ...s.muzzleFlash },
          scratch: { ...s.turretMuzzleFlashScratch },
          fireEv: events.find((e): e is FireEvent => e.type === 'fire')!,
        };
      };

      // Case A: Cold shot (heatRatio = 0.25) -> inRedline=false, inDangerZone=false, normal 1.0x scale
      const cold = fireAndRender({
        label: 'cold@0.25',
        preHeatRatio: 0.2,
        redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
        flashOn: true,
        patchFireEv: (ev) => ({ ...ev, heatRatio: 0.25, inRedline: false }),
      });
      expect(cold.muzzleFlash.inDangerZone, `${turretId} cold: inDangerZone === false`).toBe(false);
      expect(cold.muzzleFlash.inRedline, `${turretId} cold: inRedline === false`).toBe(false);
      expect(cold.scratch.inDangerZone, `${turretId} cold: scratch.inDangerZone === false`).toBe(false);
      expect(cold.scratch.scale, `${turretId} cold: scale = 1.0 * tierScale`).toBeCloseTo(tierScale, 5);
      expect(
        cold.fxShapes.some((sh) => sh.color === MUZZLE_OUTER_NORMAL_HEX),
        `${turretId} cold: paints normal amber 0xf59e0b`,
      ).toBe(true);
      expect(
        cold.fxShapes.some((sh) => sh.color === MUZZLE_OUTER_DANGER_HEX),
        `${turretId} cold: does NOT paint danger coral`,
      ).toBe(false);

      // Case B: Redline shot (heatRatio = 0.78) -> inRedline=true, inDangerZone=false, 1.32x scale
      const redline = fireAndRender({
        label: 'redline@0.78',
        preHeatRatio: 0.75,
        redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
        flashOn: true,
        patchFireEv: (ev) => ({ ...ev, heatRatio: 0.78, inRedline: true }),
      });
      expect(redline.muzzleFlash.inDangerZone, `${turretId} redline: inDangerZone === false`).toBe(false);
      expect(redline.muzzleFlash.inRedline, `${turretId} redline: inRedline === true`).toBe(true);
      expect(redline.scratch.scale, `${turretId} redline: scale = 1.32 * tierScale`).toBeCloseTo(
        1.32 * tierScale,
        5,
      );
      expect(
        redline.fxShapes.some((sh) => sh.color === MUZZLE_OUTER_REDLINE_SCENE_HEX),
        `${turretId} redline: paints redline orange 0xff8c3a`,
      ).toBe(true);
      expect(
        redline.fxShapes.some((sh) => sh.color === MUZZLE_OUTER_DANGER_HEX),
        `${turretId} redline: does NOT paint danger coral`,
      ).toBe(false);

      // Case C: Danger-zone post-redline cliff (heatRatio = 0.94, inRedline = false) ->
      // inDangerZone === true, scale stays 1.32 * tierScale (NEVER drops back to 1.0x!), exact coral-danger plume on fxGfx!
      const danger = fireAndRender({
        label: 'danger@0.94',
        preHeatRatio: 0.91,
        redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
        flashOn: true,
        patchFireEv: (ev) => ({ ...ev, heatRatio: 0.94, inRedline: false }),
      });
      expect(danger.muzzleFlash.inDangerZone, `${turretId} danger@0.94: inDangerZone === true`).toBe(true);
      expect(danger.muzzleFlash.inRedline, `${turretId} danger@0.94: inRedline === false`).toBe(false);
      expect(danger.scratch.inDangerZone, `${turretId} danger@0.94: scratch.inDangerZone === true`).toBe(true);
      expect(danger.scratch.delivery, `${turretId} danger@0.94: scratch.delivery === ${delivery}`).toBe(delivery);
      expect(
        danger.scratch.scale,
        `${turretId} danger@0.94: scale MUST stay 1.32 * tierScale (never snap down to 1.0x!)`,
      ).toBeCloseTo(1.32 * tierScale, 5);
      expect(
        danger.fxShapes.some((sh) => sh.color === MUZZLE_OUTER_DANGER_HEX),
        `${turretId} danger@0.94 Flash-ON: paints coral-danger outer 0x${MUZZLE_OUTER_DANGER_HEX.toString(16)} on fxGfx`,
      ).toBe(true);
      expect(
        danger.fxShapes.some((sh) => sh.color === MUZZLE_CORE_DANGER_HEX),
        `${turretId} danger@0.94 Flash-ON: paints coral-danger core 0x${MUZZLE_CORE_DANGER_HEX.toString(16)} on fxGfx`,
      ).toBe(true);
      expect(
        danger.fxShapes.some((sh) => sh.color === MUZZLE_OUTER_NORMAL_HEX || sh.color === MUZZLE_OUTER_REDLINE_SCENE_HEX),
        `${turretId} danger@0.94: zero fallback to normal/redline outer hex`,
      ).toBe(false);

      // Verify Flash-OFF danger-zone renderWorld(1) paints MUZZLE_EMBER_DANGER_HEX with 0 core
      const dangerOff = fireAndRender({
        label: 'danger@0.94-off',
        preHeatRatio: 0.91,
        redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
        flashOn: false,
        patchFireEv: (ev) => ({ ...ev, heatRatio: 0.94, inRedline: false }),
      });
      expect(
        dangerOff.fxShapes.some((sh) => sh.color === MUZZLE_EMBER_DANGER_HEX),
        `${turretId} danger@0.94 Flash-OFF: paints danger ember 0x${MUZZLE_EMBER_DANGER_HEX.toString(16)}`,
      ).toBe(true);
      expect(
        dangerOff.fxShapes.some((sh) => sh.color === MUZZLE_CORE_DANGER_HEX),
        `${turretId} danger@0.94 Flash-OFF: 0 bright core`,
      ).toBe(false);

      // Case D: [R158-3 P2] Canonical widened redlineMaxRatio (0.94): heatRatio=0.91 & exact boundary 0.94 stay redline
      // (inDangerZone=false, matching sim isInRedlineZone <=0.94 & soundEngine M5-27 strict >), while 0.95 > 0.94 enters danger!
      const widenedBelow = fireAndRender({
        label: 'widened-0.91<0.94',
        preHeatRatio: 0.88,
        redlineMaxRatio: 0.94,
        flashOn: true,
        patchFireEv: (ev) => ({ ...ev, heatRatio: 0.91, inRedline: true }),
      });
      expect(widenedBelow.muzzleFlash.inDangerZone, `${turretId} widened 0.91 < 0.94: inDangerZone === false`).toBe(
        false,
      );

      const widenedEdge = fireAndRender({
        label: 'widened-0.94==0.94',
        preHeatRatio: 0.91,
        redlineMaxRatio: 0.94,
        flashOn: true,
        patchFireEv: (ev) => ({ ...ev, heatRatio: 0.94, inRedline: true }),
      });
      expect(widenedEdge.muzzleFlash.inDangerZone, `${turretId} widened 0.94 == 0.94 stays redline (inDangerZone === false)`).toBe(
        false,
      );

      const widenedAbove = fireAndRender({
        label: 'widened-0.95>0.94',
        preHeatRatio: 0.92,
        redlineMaxRatio: 0.94,
        flashOn: true,
        patchFireEv: (ev) => ({ ...ev, heatRatio: 0.95, inRedline: false }),
      });
      expect(widenedAbove.muzzleFlash.inDangerZone, `${turretId} widened 0.95 > 0.94: inDangerZone === true`).toBe(
        true,
      );

      // Case E: Overheated fail-closed (turret.overheated === true -> inDangerZone === false)
      // and non-finite ev.heatRatio -> inDangerZone === false
      s.sim.turret.overheated = true;
      s.sim.turret.redlineMaxRatio = DEFAULT_REDLINE_MAX_RATIO;
      s.muzzleFlashBrightCooldownMs = 0;
      s.consumeSimEvents([
        {
          type: 'fire',
          tick: 99,
          weaponId: TURRET_BY_ID[turretId].id,
          delivery,
          muzzleX: TURRET_X,
          muzzleY: TURRET_Y - 34,
          angle: -Math.PI * 0.5,
          heatRatio: 0.96,
          inRedline: false,
        },
      ]);
      expect(s.muzzleFlash.inDangerZone, `${turretId} overheated=true: fail-closed inDangerZone === false`).toBe(false);

      s.sim.turret.overheated = false;
      s.consumeSimEvents([
        {
          type: 'fire',
          tick: 100,
          weaponId: TURRET_BY_ID[turretId].id,
          delivery,
          muzzleX: TURRET_X,
          muzzleY: TURRET_Y - 34,
          angle: -Math.PI * 0.5,
          heatRatio: Number.NaN,
          inRedline: false,
        },
      ]);
      expect(s.muzzleFlash.inDangerZone, `${turretId} heatRatio=NaN: fail-closed inDangerZone === false`).toBe(false);

      // Case F: Clean reset on enterUpgradePhase / startNewRun / shutdown
      s.muzzleFlash.inDangerZone = true;
      s.muzzleFlash.remainingMs = 40;
      s.enterUpgradePhase();
      expect(s.muzzleFlash.inDangerZone, `${turretId} enterUpgradePhase resets inDangerZone=false`).toBe(false);
      expect(s.muzzleFlash.remainingMs).toBe(0);

      s.muzzleFlash.inDangerZone = true;
      s.muzzleFlash.remainingMs = 40;
      s.startNewRun(6299);
      expect(s.muzzleFlash.inDangerZone, `${turretId} startNewRun resets inDangerZone=false`).toBe(false);

      s.muzzleFlash.inDangerZone = true;
      s.muzzleFlash.remainingMs = 40;
      s.events.emit('shutdown');
      expect(s.muzzleFlash.inDangerZone, `${turretId} shutdown resets inDangerZone=false`).toBe(false);
    }

    // Also verify all 6 turrets produce authentic danger-zone fire events directly from unmodified stepSim
    // when starting just below 0.94 heat (without patching fireEv)
    for (const { turretId } of CANONICAL_TURRETS) {
      const s = mountCleanScene(turretId, 6310 + turretId.length);
      const maxHeat = s.sim.turret.spec.maxHeat;
      const heatPerShot = s.sim.turret.spec.heatPerShot;
      // Pick pre-shot heat so post-shot heatRatio lands squarely in [0.91, 0.97] without overheating (< 100%)
      const targetPreHeat = Math.max(0, Math.min(maxHeat * 0.93, maxHeat * 0.95 - heatPerShot));
      s.sim.turret.heat = targetPreHeat;
      s.sim.turret.overheated = false;
      s.sim.turret.fireCooldown = 0;
      s.muzzleFlashBrightCooldownMs = 0;
      s.renderInterp.captureBeforeTick(s.sim);
      const events = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
      const fireEv = events.find((e): e is FireEvent => e.type === 'fire');
      expect(fireEv, `${turretId} raw stepSim: fire event emitted`).toBeDefined();
      expect(fireEv!.heatRatio, `${turretId} raw stepSim: post-shot heatRatio >= 0.90`).toBeGreaterThanOrEqual(0.9);
      expect(s.sim.turret.overheated, `${turretId} raw stepSim: did not overheat`).toBe(false);

      s.consumeSimEvents(events);
      expect(s.muzzleFlash.inDangerZone, `${turretId} raw stepSim: sets muzzleFlash.inDangerZone=true`).toBe(true);

      s.sim.projectiles = [];
      const wGfx = new SceneWebGLSpy(s.textures as never);
      const fGfx = new SceneWebGLSpy(s.textures as never);
      s.worldGfx = wGfx;
      s.fxGfx = fGfx;
      s.renderWorld(1);
      expect(fGfx.strokePathCalls).toBe(0);
      expect(
        fGfx.shapes.some((sh) => sh.color === MUZZLE_OUTER_DANGER_HEX),
        `${turretId} raw stepSim renderWorld(1): paints coral-danger outer plume`,
      ).toBe(true);
    }

    // [Audit R48-1 P1 & R48-4 P2] Real unpatched stepSim overheat-climax shots (heatRatio=1.0 + overheat(entered:true) in same tick)
    // MUST preserve inDangerZone=true and 1.32x coral-danger muzzle flash (both 3-arg live call AND 1-arg call), NEVER snapping down to 1.0x cold amber!
    for (const { turretId } of CANONICAL_TURRETS) {
      for (const passExplicitBeforeFlag of [true, false] as const) {
        const s = mountCleanScene(turretId, 6340 + turretId.length + (passExplicitBeforeFlag ? 100 : 0));
        const maxHeat = s.sim.turret.spec.maxHeat;
        s.sim.turret.heat = maxHeat - 0.05;
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 0;
        s.muzzleFlashBrightCooldownMs = 0;
        s.renderInterp.captureBeforeTick(s.sim);
        const overheatedBefore = s.sim.turret.overheated;
        const events = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
        const fireEv = events.find((e): e is FireEvent => e.type === 'fire');
        const ovEv = events.find((e) => e.type === 'overheat' && e.entered === true);
        expect(fireEv, `${turretId} climax: fire event emitted`).toBeDefined();
        expect(ovEv, `${turretId} climax: same-tick overheat(entered:true) emitted`).toBeDefined();
        expect(s.sim.turret.overheated, `${turretId} climax: post-step turret.overheated is true`).toBe(true);

        if (passExplicitBeforeFlag) {
          (
            s as unknown as {
              consumeSimEvents: (evs: readonly SimEvent[], overheatedBefore?: boolean, phaseBefore?: string) => void;
            }
          ).consumeSimEvents(events, overheatedBefore, 'combat');
        } else {
          s.consumeSimEvents(events);
        }
        expect(
          s.muzzleFlash.inDangerZone,
          `${turretId} climax (explicit=${passExplicitBeforeFlag}): overheat-climax shot preserves inDangerZone=true`,
        ).toBe(true);

        s.sim.projectiles = [];
        const wGfx = new SceneWebGLSpy(s.textures as never);
        const fGfx = new SceneWebGLSpy(s.textures as never);
        s.worldGfx = wGfx;
        s.fxGfx = fGfx;
        s.renderWorld(1);
        expect(fGfx.strokePathCalls).toBe(0);
        expect(
          fGfx.shapes.some((sh) => sh.color === MUZZLE_OUTER_DANGER_HEX),
          `${turretId} climax (explicit=${passExplicitBeforeFlag}): paints coral-danger outer 0xfec0a4 (not cold amber)`,
        ).toBe(true);
        expect(
          fGfx.shapes.some((sh) => sh.color === MUZZLE_CORE_DANGER_HEX),
          `${turretId} climax (explicit=${passExplicitBeforeFlag}): paints coral-danger core 0xfee2cc (not 0xffffff)`,
        ).toBe(true);
        expect(
          fGfx.shapes.some((sh) => sh.color === MUZZLE_OUTER_NORMAL_HEX || sh.color === MUZZLE_CORE_NORMAL_HEX),
          `${turretId} climax (explicit=${passExplicitBeforeFlag}): zero cold amber/white fallback`,
        ).toBe(false);
      }
    }

    // [Audit R48-1 P1] #22 chassis-redline-governor forces overheat at heat >= 0.90 on same tick -> danger coral MUST still fire!
    {
      const sGov = mountCleanScene('ashrain', 6360);
      sGov.sim.tide = 3;
      expect(
        applyUpgradeCard(sGov.sim, 'chassis-redline-governor', ALL_UPGRADE_CARDS),
        'apply #22 chassis-redline-governor',
      ).toBe(true);
      const maxHeat = sGov.sim.turret.spec.maxHeat;
      sGov.sim.turret.heat = maxHeat * 0.895;
      sGov.sim.turret.overheated = false;
      sGov.sim.turret.fireCooldown = 0;
      sGov.muzzleFlashBrightCooldownMs = 0;
      const evsGov = stepSim(sGov.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
      const fireGov = evsGov.find((e): e is FireEvent => e.type === 'fire');
      const ovGov = evsGov.find((e) => e.type === 'overheat' && e.entered === true);
      expect(fireGov, '#22 governor fire emitted').toBeDefined();
      expect(fireGov!.heatRatio, '#22 governor heatRatio >= 0.90').toBeGreaterThanOrEqual(0.9);
      expect(ovGov, '#22 governor forces same-tick overheat').toBeDefined();
      expect(sGov.sim.turret.overheated).toBe(true);
      (
        sGov as unknown as {
          consumeSimEvents: (evs: readonly SimEvent[], overheatedBefore?: boolean, phaseBefore?: string) => void;
        }
      ).consumeSimEvents(evsGov, false, 'combat');
      expect(sGov.muzzleFlash.inDangerZone, '#22 governor danger shot preserves inDangerZone=true').toBe(true);
    }

    // [Audit R48-4 P2] #26 chassis-cryo-inversion-core (redline [0.10, 0.35]) live stepSim parity:
    // 0.22 -> redline only, 0.60 -> warm normal, 0.94 -> danger coral (inDangerZone=true, inRedline=false)
    {
      const sCryo = mountCleanScene('ashrain', 6370);
      sCryo.sim.tide = 5;
      expect(
        applyUpgradeCard(sCryo.sim, 'chassis-cryo-inversion-core', ALL_UPGRADE_CARDS),
        'apply #26 chassis-cryo-inversion-core',
      ).toBe(true);
      const maxHeat = sCryo.sim.turret.spec.maxHeat;
      const heatPerShot = sCryo.sim.turret.spec.heatPerShot;
      for (const [label, targetPost, expRedline, expDanger] of [
        ['cryo-redline', 0.22, true, false],
        ['cryo-warm', 0.6, false, false],
        ['cryo-danger', 0.94, false, true],
      ] as const) {
        sCryo.sim.turret.heat = Math.max(0, targetPost * maxHeat - heatPerShot);
        sCryo.sim.turret.overheated = false;
        sCryo.sim.turret.fireCooldown = 0;
        sCryo.muzzleFlashBrightCooldownMs = 0;
        const evs = stepSim(sCryo.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
        const fireEv = evs.find((e): e is FireEvent => e.type === 'fire');
        expect(fireEv, `#26 ${label}: real fire event emitted`).toBeDefined();
        (
          sCryo as unknown as {
            consumeSimEvents: (evs: readonly SimEvent[], overheatedBefore?: boolean, phaseBefore?: string) => void;
          }
        ).consumeSimEvents(evs, false, 'combat');
        expect(sCryo.muzzleFlash.inRedline, `${label} inRedline`).toBe(expRedline);
        expect(sCryo.muzzleFlash.inDangerZone, `${label} inDangerZone`).toBe(expDanger);
      }
    }

    // [Audit R50-1 P2] 1-arg vs 3-arg multi-transition overheat(true/false) interleaving & non-boolean ev.entered fail-closed
    {
      const mkFire = (tick: number, heatRatio: number, inRedline?: boolean): FireEvent => ({
        type: 'fire',
        tick,
        weaponId: 'ridgebreaker',
        delivery: 'pierce_slug',
        muzzleX: TURRET_X,
        muzzleY: TURRET_Y - 50,
        angle: -Math.PI * 0.5,
        heatRatio,
        ...(inRedline !== undefined ? { inRedline } : {}),
      });

      // Repro A: [overheat(true), overheat(false), fire(0.95), overheat(true)] with post-step overheated=true
      const sA1 = mountCleanScene('ridgebreaker', 6380);
      const sA3 = mountCleanScene('ridgebreaker', 6381);
      const batchA: SimEvent[] = [
        { type: 'overheat', tick: 200, entered: true },
        { type: 'overheat', tick: 200, entered: false },
        mkFire(200, 0.95, false),
        { type: 'overheat', tick: 200, entered: true },
      ];
      sA1.sim.turret.overheated = true;
      sA3.sim.turret.overheated = true;
      sA1.consumeSimEvents(batchA);
      (sA3 as unknown as { consumeSimEvents: (e: readonly SimEvent[], ob?: boolean, pb?: string) => void }).consumeSimEvents(
        batchA,
        false,
        'combat',
      );
      expect(sA3.muzzleFlash.inDangerZone, 'R50-1 Repro A 3-arg preserves inDangerZone=true').toBe(true);
      expect(sA1.muzzleFlash.inDangerZone, 'R50-1 Repro A 1-arg matches 3-arg (inDangerZone=true)').toBe(true);

      // Repro B1: [overheat(true), fire(0.95), overheat(false)] with post-step overheated=false
      const sB1 = mountCleanScene('ridgebreaker', 6382);
      const sB3 = mountCleanScene('ridgebreaker', 6383);
      const batchB: SimEvent[] = [
        { type: 'overheat', tick: 201, entered: true },
        mkFire(201, 0.95, false),
        { type: 'overheat', tick: 201, entered: false },
      ];
      sB1.sim.turret.overheated = false;
      sB3.sim.turret.overheated = false;
      sB1.consumeSimEvents(batchB);
      (sB3 as unknown as { consumeSimEvents: (e: readonly SimEvent[], ob?: boolean, pb?: string) => void }).consumeSimEvents(
        batchB,
        false,
        'combat',
      );
      expect(sB3.muzzleFlash.inDangerZone, 'R50-1 Repro B1 3-arg suppresses inDangerZone while overheated').toBe(false);
      expect(sB1.muzzleFlash.inDangerZone, 'R50-1 Repro B1 1-arg matches 3-arg (inDangerZone=false)').toBe(false);

      // Repro B2: [fire(0.95), overheat(false)] (turret was overheated before tick, unlocked after) -> inDangerZone=false
      const sB2 = mountCleanScene('ridgebreaker', 6384);
      const batchB2: SimEvent[] = [mkFire(202, 0.95, false), { type: 'overheat', tick: 202, entered: false }];
      sB2.sim.turret.overheated = false;
      sB2.consumeSimEvents(batchB2);
      expect(sB2.muzzleFlash.inDangerZone, 'R50-1 Repro B2 1-arg infers pre-tick overheated=true -> false').toBe(false);

      // Repro C: Non-boolean truthy ev.entered ('yes') MUST normalize via === true (no split between inRedline & inDangerZone)
      const sC = mountCleanScene('ridgebreaker', 6385);
      sC.sim.turret.overheated = false;
      const batchC: SimEvent[] = [
        { type: 'overheat', tick: 203, entered: 'yes' as unknown as boolean },
        mkFire(203, 0.82),
      ];
      (sC as unknown as { consumeSimEvents: (e: readonly SimEvent[], ob?: boolean, pb?: string) => void }).consumeSimEvents(
        batchC,
        false,
        'combat',
      );
      expect(sC.muzzleFlash.inRedline, 'R50-1 Repro C non-boolean entered=yes normalizes to false -> inRedline=true').toBe(true);
      expect(sC.muzzleFlash.inDangerZone, 'R50-1 Repro C heat=0.82 -> inDangerZone=false').toBe(false);
    }
  });
});
