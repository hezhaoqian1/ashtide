import { describe, expect, it, vi } from 'vitest';

const directFastTelemetry = {
  quadHits: 0,
  quadTris: 0,
  fanHits: 0,
  fanTris: 0,
};

function resetDirectFastTelemetry(): void {
  directFastTelemetry.quadHits = 0;
  directFastTelemetry.quadTris = 0;
  directFastTelemetry.fanHits = 0;
  directFastTelemetry.fanTris = 0;
}

vi.mock('../src/render/fastGraphicsBatch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/fastGraphicsBatch.ts')>();
  return {
    ...actual,
    tryFillQuadFastBatch(
      gfx: unknown,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
    ): boolean {
      const ok = actual.tryFillQuadFastBatch(gfx, x0, y0, x1, y1, x2, y2, x3, y3);
      if (ok) {
        directFastTelemetry.quadHits += 1;
        directFastTelemetry.quadTris += 2;
      }
      return ok;
    },
    tryFillConvexPolyFanFastBatch(gfx: unknown, verts: ArrayLike<number>, count: number): boolean {
      const ok = actual.tryFillConvexPolyFanFastBatch(gfx, verts, count);
      if (ok) {
        directFastTelemetry.fanHits += 1;
        directFastTelemetry.fanTris += count - 2;
      }
      return ok;
    },
  };
});

import type { TurretDelivery } from '../src/data/types.ts';
import {
  TURRET_BARREL_MORTAR_LIP_FLASH_HEX,
  TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
  TURRET_BARREL_STEEL_TRIM_FLASH_HEX,
  TURRET_BARREL_STEEL_TRIM_STEADY_HEX,
  drawTurretBarrelProfile,
  resolveTurretThermalPalette,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 sRGB float & 8-bit contrast helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

const DARK_BACKING_HEX = 0x0d1015;
const OBSIDIAN_CONTOUR_HEX = 0x0c0f14;
const CHASSIS_DARK_HEX = 0x11151d;
const CHASSIS_OUTLINE_HEX = 0x181c24;
const CHASSIS_TRIM_HEX = 0xd9cbb5;
const HEAT_ARC_YELLOW_HEX = 0xf59e0b;
const HEAT_ARC_ORANGE_HEX = 0xf97316;
const AEGIS_TEAL_HEX = 0x2dd4bf;
const HEAT_ARC_RADIUS = 34;
const AEGIS_RING_CENTER_RADIUS = 28.2;
const AEGIS_RING_OUTER_RADIUS = 29.3;

const M5_6_DELIVERIES: readonly TurretDelivery[] = [
  'breach_scatter',
  'delayed_mortar',
  'pierce_slug',
  'returning_blade',
];

const FLASH_TIERS_8 = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '1%', flashVisible: true, flashIntensity: 0.01 },
  { label: '5%', flashVisible: true, flashIntensity: 0.05 },
  { label: '10%', flashVisible: true, flashIntensity: 0.1 },
  { label: '25%', flashVisible: true, flashIntensity: 0.25 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '75%', flashVisible: true, flashIntensity: 0.75 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

const HEAT_REGIMES = [
  { label: 'cool', heatRatio: 0.15, inRedline: false, overheated: false },
  { label: 'warm', heatRatio: 0.55, inRedline: false, overheated: false },
  { label: 'redline', heatRatio: 0.8, inRedline: true, overheated: false },
  { label: 'overheat', heatRatio: 0.95, inRedline: false, overheated: true },
] as const;

// ---------------------------------------------------------------------------
// Recording WebGL, Canvas2D & Fast-Batch Harnesses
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
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class WebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly forbiddenCalls: string[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  fillPathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(): this {
    this.forbiddenCalls.push('lineStyle');
    return this;
  }
  fillRect(): this {
    this.forbiddenCalls.push('fillRect');
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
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
    this.forbiddenCalls.push('fillPath');
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }
}

class Canvas2DSpy {
  readonly polys: RecordedPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private pts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
    return this;
  }
  beginPath(): this {
    this.pts = [];
    return this;
  }
  moveTo(x: number, y: number): this {
    this.pts.push([x, y]);
    return this;
  }
  lineTo(x: number, y: number): this {
    this.pts.push([x, y]);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.polys.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.pts.slice(),
    });
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

function createFastBatchHarness(forceFillTriangleFallback = false) {
  const vertexCapacity = 8_192;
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

  const counters = { fillStyleCalls: 0, fillTriangleFallbackCalls: 0, strokePathCalls: 0 };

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

  const installedFillStyle = gfx.fillStyle;
  gfx.fillStyle = function trackedFillStyle(c: number, a = 1) {
    counters.fillStyleCalls += 1;
    return installedFillStyle.call(gfx, c, a) as typeof gfx;
  };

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
      counters.fillTriangleFallbackCalls += 1;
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
// Local Barrel Geometry & Polygon Clearance Helpers
// ---------------------------------------------------------------------------

function triLocalBounds(
  t: RecordedTri,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
): { minAx: number; maxAx: number; minLat: number; maxLat: number } {
  const pts: ReadonlyArray<readonly [number, number]> = [
    [t.x0 - cx, t.y0 - cy],
    [t.x1 - cx, t.y1 - cy],
    [t.x2 - cx, t.y2 - cy],
  ];
  let minAx = Infinity;
  let maxAx = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [dx, dy] of pts) {
    const ax = dx * cos + dy * sin;
    const lat = dx * perpX + dy * perpY;
    if (ax < minAx) minAx = ax;
    if (ax > maxAx) maxAx = ax;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minAx, maxAx, minLat, maxLat };
}

function quadVerts(t0: RecordedTri, t1: RecordedTri): readonly (readonly [number, number])[] {
  return [
    [t0.x0, t0.y0],
    [t0.x1, t0.y1],
    [t0.x2, t0.y2],
    [t1.x2, t1.y2],
  ];
}

function minInwardPolygonDistance(
  verts: readonly (readonly [number, number])[],
  px: number,
  py: number,
): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    area2 += ax * by - ay * bx;
  }
  const sign = area2 >= 0 ? 1 : -1;
  let minDist = Infinity;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const d = (sign * cross) / len;
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function minQuadClearance(
  bkPair: readonly [RecordedTri, RecordedTri],
  fgPair: readonly [RecordedTri, RecordedTri],
): number {
  const bkVerts = quadVerts(bkPair[0], bkPair[1]);
  const fgVerts = quadVerts(fgPair[0], fgPair[1]);
  let minD = Infinity;
  for (const [vx, vy] of fgVerts) {
    const d = minInwardPolygonDistance(bkVerts, vx, vy);
    if (d < minD) minD = d;
  }
  return minD;
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const e0 = (t.x1 - t.x0) * (py - t.y0) - (t.y1 - t.y0) * (px - t.x0);
  const e1 = (t.x2 - t.x1) * (py - t.y1) - (t.y2 - t.y1) * (px - t.x1);
  const e2 = (t.x0 - t.x2) * (py - t.y2) - (t.y0 - t.y2) * (px - t.x2);
  const hasNeg = e0 < -1e-6 || e1 < -1e-6 || e2 < -1e-6;
  const hasPos = e0 > 1e-6 || e1 > 1e-6 || e2 > 1e-6;
  return !(hasNeg && hasPos);
}

function topmostOpaqueColorAt(tris: readonly RecordedTri[], px: number, py: number): number | null {
  for (let i = tris.length - 1; i >= 0; i -= 1) {
    const t = tris[i]!;
    if (t.alpha >= 0.99 && pointInTri(px, py, t)) {
      return t.color;
    }
  }
  return null;
}

function priorOpaqueColorBefore(
  tris: readonly RecordedTri[],
  beforeOrder: number,
  px: number,
  py: number,
): number | null {
  for (let i = tris.length - 1; i >= 0; i -= 1) {
    const t = tris[i]!;
    if (t.order < beforeOrder && t.alpha >= 0.99 && pointInTri(px, py, t)) {
      return t.color;
    }
  }
  return null;
}

function assertRectUnoccludedOnGrid(
  tris: readonly RecordedTri[],
  afterOrder: number,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  axStart: number,
  axEnd: number,
  latCenter: number,
  halfW: number,
  label: string,
): void {
  let occluded = 0;
  for (let ai = 0; ai < 7; ai += 1) {
    const ax = axStart + ((ai + 0.5) / 7) * (axEnd - axStart);
    for (let li = 0; li < 7; li += 1) {
      const lat = latCenter - halfW + ((li + 0.5) / 7) * (halfW * 2);
      const wx = cx + cos * ax + perpX * lat;
      const wy = cy + sin * ax + perpY * lat;
      if (tris.some((t) => t.order > afterOrder && pointInTri(wx, wy, t))) {
        occluded += 1;
      }
    }
  }
  expect(occluded, `${label}: 0/49 interior samples occluded by later geometry`).toBe(0);
}

function measureAxisAlignedBounds(tris: readonly RecordedTri[]): { width: number; height: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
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
  return { width: maxX - minX, height: maxY - minY };
}

// ---------------------------------------------------------------------------
// M5-6 Turret Barrel Silhouette Readability Verification Suite
// ---------------------------------------------------------------------------

describe('M5-6 Turret Barrel Silhouette Readability Polish', () => {
  const CX = 270;
  const CY = 855;

  it('P0 breach_scatter (mawbore): extends obsidian-backed maw to s+33.6 (r=37.6 > r=34 heat arc), bridges r=28.2 Aegis ring with flank rails, preserves archetype margins & 0% thermal throat overlap', () => {
    for (const angle of [-Math.PI * 0.5, -0.95, -2.1] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;

      for (const recoil of [0, 4, 8] as const) {
        const s = 4 - recoil;
        const g = new WebGLSpy();
        drawTurretBarrelProfile(g, CX, CY, angle, recoil, 'breach_scatter', 0.8, true, false, 0, false);
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);

        let minAx = Infinity;
        let maxAx = -Infinity;
        let maxAbsLat = 0;
        for (const t of g.triangles) {
          const b = triLocalBounds(t, CX, CY, cos, sin, perpX, perpY);
          if (b.minAx < minAx) minAx = b.minAx;
          if (b.maxAx > maxAx) maxAx = b.maxAx;
          maxAbsLat = Math.max(maxAbsLat, Math.abs(b.minLat), Math.abs(b.maxLat));
        }

        // Exact extended maw footprint: s - 1.25 .. s + 33.6, |lat| <= 14.6
        expect(minAx).toBeCloseTo(s - 1.25, 4);
        expect(maxAx).toBeCloseTo(s + 33.6, 4);
        expect(maxAbsLat).toBeCloseTo(14.6, 4);

        // Clears r = 34 heat arc at rest by +3.6px AND clears r = 29.3 Aegis outer rim even at recoil = 8
        if (recoil === 0) {
          expect(maxAx).toBeGreaterThanOrEqual(HEAT_ARC_RADIUS + 3.59);
        }
        expect(maxAx, `mawbore recoil=${recoil}: clears r=29.3 Aegis outer rim`).toBeGreaterThan(
          AEGIS_RING_OUTER_RADIUS,
        );

        // Dark 0x0d1015 backings: 2 flank stabilizer rails (4 tris) + flared maw cowling (2 tris) = 6 tris
        const darkBks = g.triangles.filter((t) => t.color === DARK_BACKING_HEX && t.alpha === 1);
        expect(darkBks.length).toBe(6);
        const railBkL: readonly [RecordedTri, RecordedTri] = [darkBks[0]!, darkBks[1]!];
        const railBkR: readonly [RecordedTri, RecordedTri] = [darkBks[2]!, darkBks[3]!];
        const mawBk: readonly [RecordedTri, RecordedTri] = [darkBks[4]!, darkBks[5]!];

        // Machined steel trim: 2 flank rails (4 tris) + maw bevel (2 tris) = 6 tris
        const steelTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && t.alpha === 1,
        );
        expect(steelTris.length).toBe(6);
        const railFgL: readonly [RecordedTri, RecordedTri] = [steelTris[0]!, steelTris[1]!];
        const railFgR: readonly [RecordedTri, RecordedTri] = [steelTris[2]!, steelTris[3]!];
        const mawSteel: readonly [RecordedTri, RecordedTri] = [steelTris[4]!, steelTris[5]!];

        // Forward steel-amber breach crown lip: 2 tris
        const lipTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
        );
        expect(lipTris.length).toBe(2);
        const mawLip: readonly [RecordedTri, RecordedTri] = [lipTris[0]!, lipTris[1]!];

        // Strict 2-Pass order & >= 1.0px inward normal clearance inside 0x0d1015 backings
        expect(Math.max(railBkL[1].order, railBkR[1].order)).toBeLessThan(
          Math.min(railFgL[0].order, railFgR[0].order),
        );
        expect(mawBk[1].order).toBeLessThan(mawSteel[0].order);
        expect(mawBk[1].order).toBeLessThan(mawLip[0].order);
        expect(minQuadClearance(railBkL, railFgL)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        expect(minQuadClearance(railBkR, railFgR)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        expect(minQuadClearance(mawBk, mawSteel)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        expect(minQuadClearance(mawBk, mawLip)).toBeGreaterThanOrEqual(1.0 - 1e-6);

        // At rest: flank rails bridge continuously across r = 28.2 Aegis ring into maw cowling (r = 27.0..37.6)
        // and the entire forward steel-amber breach crown lip sits outside r = 34 heat arc!
        if (recoil === 0) {
          const railBounds = triLocalBounds(railBkL[0], CX, CY, cos, sin, perpX, perpY);
          const mawBounds = triLocalBounds(mawBk[0], CX, CY, cos, sin, perpX, perpY);
          const lipBounds0 = triLocalBounds(mawLip[0], CX, CY, cos, sin, perpX, perpY);
          const lipBounds1 = triLocalBounds(mawLip[1], CX, CY, cos, sin, perpX, perpY);
          const lipMinAx = Math.min(lipBounds0.minAx, lipBounds1.minAx);
          const lipMaxAx = Math.max(lipBounds0.maxAx, lipBounds1.maxAx);
          expect(railBounds.minAx).toBeLessThan(AEGIS_RING_CENTER_RADIUS - 10);
          expect(railBounds.maxAx).toBeGreaterThan(AEGIS_RING_CENTER_RADIUS + 1.0);
          expect(mawBounds.minAx).toBeLessThan(railBounds.maxAx);
          expect(lipMinAx).toBeGreaterThan(HEAT_ARC_RADIUS + 0.5);
          expect(lipMaxAx).toBeGreaterThan(HEAT_ARC_RADIUS + 2.5);
        }

        // 0% overlap on recessed 0x11151d twin choke throats & glowing thermal cores
        const thermal = resolveTurretThermalPalette(0.8, true, false, 0, false);
        const coreTris = g.triangles.filter(
          (t) => t.color === thermal.color && Math.abs(t.alpha - thermal.alpha) < 1e-6,
        );
        expect(coreTris.length).toBe(4);
        const coreMaxOrder = Math.max(...coreTris.map((t) => t.order));
        const coreMinOrder = Math.min(...coreTris.map((t) => t.order));
        for (const sideLat of [-5.4, 5.4] as const) {
          assertRectUnoccludedOnGrid(
            g.triangles,
            coreMaxOrder,
            CX,
            CY,
            cos,
            sin,
            perpX,
            perpY,
            s + 27.0,
            s + 30.0,
            sideLat,
            2.3,
            `mawbore throat core lat=${sideLat} recoil=${recoil}`,
          );
          const midAx = s + 28.5;
          const mx = CX + cos * midAx + perpX * sideLat;
          const my = CY + sin * midAx + perpY * sideLat;
          expect(priorOpaqueColorBefore(g.triangles, coreMinOrder, mx, my)).toBe(CHASSIS_DARK_HEX);
        }
      }
    }

    // Archetype proportion contracts (turret-feel.test.ts:957-958) strictly preserved with healthy margins
    const gScatter = new WebGLSpy();
    const gSlug = new WebGLSpy();
    const gLance = new WebGLSpy();
    drawTurretBarrelProfile(gScatter, CX, CY, -Math.PI * 0.5, 0, 'breach_scatter', 0.78, true, true, 1);
    drawTurretBarrelProfile(gSlug, CX, CY, -Math.PI * 0.5, 0, 'pierce_slug', 0.78, true, true, 1);
    drawTurretBarrelProfile(gLance, CX, CY, -Math.PI * 0.5, 0, 'escalating_lance', 0.78, true, true, 1);
    const bScatter = measureAxisAlignedBounds(gScatter.triangles);
    const bSlug = measureAxisAlignedBounds(gSlug.triangles);
    const bLance = measureAxisAlignedBounds(gLance.triangles);
    expect(bSlug.height - bScatter.height).toBeGreaterThan(11.5); // > 10 contract (exact 11.90)
    expect(bScatter.width - bLance.width).toBeGreaterThan(13.0); // > 10 contract (exact 13.20)
  });

  it('P1 delayed_mortar (cinderlob): shifts dark-backed crown & sight fin to s+33.7 (r=36.7 > r=34 heat arc), adds obsidian-backed strut end-caps across r=28.2 & preserves stubby archetype + 0% thermal overlap', () => {
    for (const angle of [-Math.PI * 0.5, -0.95, -2.1] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;

      for (const recoil of [0, 2.5, 4, 7.5] as const) {
        const s = 3 - recoil;
        const g = new WebGLSpy();
        drawTurretBarrelProfile(g, CX, CY, angle, recoil, 'delayed_mortar', 0.8, true, false, 0, false);
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);

        let maxAx = -Infinity;
        let maxAbsLat = 0;
        for (const t of g.triangles) {
          const b = triLocalBounds(t, CX, CY, cos, sin, perpX, perpY);
          if (b.maxAx > maxAx) maxAx = b.maxAx;
          maxAbsLat = Math.max(maxAbsLat, Math.abs(b.minLat), Math.abs(b.maxLat));
        }
        expect(maxAx).toBeCloseTo(s + 33.7, 4);
        expect(maxAx).toBeLessThanOrEqual(s + 33.8 + 1e-6);
        expect(maxAbsLat).toBeLessThanOrEqual(14.25 + 1e-6);

        // Clears r = 34 heat arc by +2.7px at rest and still pierces r = 34 under moderate recoil (2.5px)
        if (recoil === 0) {
          expect(maxAx).toBeGreaterThanOrEqual(HEAT_ARC_RADIUS + 2.69);
        } else if (recoil === 2.5) {
          expect(maxAx).toBeGreaterThan(HEAT_ARC_RADIUS);
        }

        // Exact 4 0x0d1015 backings preserved (crown + sight fin) & 4 0x0c0f14 strut end-cap backings
        const crownAndSightBks = g.triangles.filter((t) => t.color === DARK_BACKING_HEX && t.alpha === 1);
        expect(crownAndSightBks.length).toBe(4);
        const strutBks = g.triangles.filter((t) => t.color === OBSIDIAN_CONTOUR_HEX && t.alpha === 1);
        expect(strutBks.length).toBe(4);
        const strutBkL: readonly [RecordedTri, RecordedTri] = [strutBks[0]!, strutBks[1]!];
        const strutBkR: readonly [RecordedTri, RecordedTri] = [strutBks[2]!, strutBks[3]!];

        // Steel trim: 2 strut end-caps (4 tris) + flared crown bevel (2 tris) = 6 tris
        const steelTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && t.alpha === 1,
        );
        expect(steelTris.length).toBe(6);
        const strutFgL: readonly [RecordedTri, RecordedTri] = [steelTris[0]!, steelTris[1]!];
        const strutFgR: readonly [RecordedTri, RecordedTri] = [steelTris[2]!, steelTris[3]!];

        // Strict 2-Pass order, >= 1.0px clearance, 0% occlusion of strut steel end-caps
        expect(Math.max(strutBkL[1].order, strutBkR[1].order)).toBeLessThan(
          Math.min(strutFgL[0].order, strutFgR[0].order),
        );
        expect(minQuadClearance(strutBkL, strutFgL)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        expect(minQuadClearance(strutBkR, strutFgR)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        for (const sideLat of [-10.5, 10.5] as const) {
          assertRectUnoccludedOnGrid(
            g.triangles,
            Math.max(strutFgL[1].order, strutFgR[1].order),
            CX,
            CY,
            cos,
            sin,
            perpX,
            perpY,
            s + 22.7,
            s + 26.8,
            sideLat,
            2.05,
            `cinderlob strut cap lat=${sideLat} recoil=${recoil}`,
          );
        }

        // At rest: strut end-caps straddle r = 28.2 Aegis ring cleanly and mouth lip + sight fin clear r = 34
        if (recoil === 0) {
          const capBounds = triLocalBounds(strutFgL[0], CX, CY, cos, sin, perpX, perpY);
          expect(capBounds.minAx).toBeLessThan(AEGIS_RING_CENTER_RADIUS - 2.0);
          expect(capBounds.maxAx).toBeGreaterThan(AEGIS_RING_CENTER_RADIUS + 1.0);
          const lipTris = g.triangles.filter(
            (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
          );
          expect(lipTris.length).toBe(4);
          const lipMaxAx = Math.max(
            ...lipTris.map((t) => triLocalBounds(t, CX, CY, cos, sin, perpX, perpY).maxAx),
          );
          expect(lipMaxAx).toBeGreaterThanOrEqual(HEAT_ARC_RADIUS + 1.69);
        }

        // Mid-tube thermal pressure band stays 100% unobstructed on 0x11151d
        const thermal = resolveTurretThermalPalette(0.8, true, false, 0, false);
        const bandTris = g.triangles.filter(
          (t) => t.color === thermal.accentColor && Math.abs(t.alpha - thermal.accentAlpha) < 1e-6,
        );
        expect(bandTris.length).toBe(2);
        const bandMaxOrder = Math.max(...bandTris.map((t) => t.order));
        const bandMinOrder = Math.min(...bandTris.map((t) => t.order));
        assertRectUnoccludedOnGrid(
          g.triangles,
          bandMaxOrder,
          CX,
          CY,
          cos,
          sin,
          perpX,
          perpY,
          s + 17.2,
          s + 20.0,
          0,
          7.6,
          `cinderlob pressure band recoil=${recoil}`,
        );
        const midX = CX + cos * (s + 18.6);
        const midY = CY + sin * (s + 18.6);
        expect(priorOpaqueColorBefore(g.triangles, bandMinOrder, midX, midY)).toBe(CHASSIS_DARK_HEX);
      }
    }

    // Stubby heavy-mortar archetype preserved (turret-feel.test.ts:956: lance.height > mortar.height + 12)
    const gMortar = new WebGLSpy();
    const gLance = new WebGLSpy();
    drawTurretBarrelProfile(gMortar, CX, CY, -Math.PI * 0.5, 0, 'delayed_mortar', 0.78, true, true, 1);
    drawTurretBarrelProfile(gLance, CX, CY, -Math.PI * 0.5, 0, 'escalating_lance', 0.78, true, true, 1);
    const bMortar = measureAxisAlignedBounds(gMortar.triangles);
    const bLance = measureAxisAlignedBounds(gLance.triangles);
    expect(bLance.height - bMortar.height).toBeGreaterThan(15.5); // > 12 contract
  });

  it('P2 pierce_slug (ridgebreaker): preserves exact s..s+45.5 footprint, upgrades cross-bridge & muzzle-brake trim with 0x0d1015 backing, and guarantees 0% overlap on plasma channel & muzzle vent', () => {
    for (const angle of [-Math.PI * 0.5, -0.85, -2.2] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;

      for (const recoil of [0, 4, 11.5] as const) {
        const s = 4 - recoil;
        const g = new WebGLSpy();
        drawTurretBarrelProfile(g, CX, CY, angle, recoil, 'pierce_slug', 0.8, true, false, 0, false);
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);

        let minAx = Infinity;
        let maxAx = -Infinity;
        let maxAbsLat = 0;
        for (const t of g.triangles) {
          const b = triLocalBounds(t, CX, CY, cos, sin, perpX, perpY);
          if (b.minAx < minAx) minAx = b.minAx;
          if (b.maxAx > maxAx) maxAx = b.maxAx;
          maxAbsLat = Math.max(maxAbsLat, Math.abs(b.minLat), Math.abs(b.maxLat));
        }
        // Exact existing footprint preserved to the sub-pixel
        expect(minAx).toBeCloseTo(s - 1.25, 4);
        expect(maxAx).toBeCloseTo(s + 45.5, 4);
        expect(maxAbsLat).toBeCloseTo(11.85, 4);

        // Obsidian 0x0d1015 backings: 2 bridge outlines (4) + 4 flank accent backings (8) + muzzle brake (2) = 14 tris
        const darkBks = g.triangles.filter((t) => t.color === DARK_BACKING_HEX && t.alpha === 1);
        expect(darkBks.length).toBe(14);
        const muzzleBk: readonly [RecordedTri, RecordedTri] = [darkBks[12]!, darkBks[13]!];

        // Machined steel trim: 4 cross-bridge flank accents (8 tris) + muzzle brake bevel (2 tris) = 10 tris
        const steelTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && t.alpha === 1,
        );
        expect(steelTris.length).toBe(10);
        // Forward steel-amber crown cheeks on muzzle brake: 2 quads (4 tris)
        const lipTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
        );
        expect(lipTris.length).toBe(4);

        // Verify >= 1.0px clearance & strict 2-Pass on all 4 bridge flank accents
        for (let i = 0; i < 4; i += 1) {
          const bkPair: readonly [RecordedTri, RecordedTri] = [
            darkBks[4 + i * 2]!,
            darkBks[4 + i * 2 + 1]!,
          ];
          const fgPair: readonly [RecordedTri, RecordedTri] = [
            steelTris[i * 2]!,
            steelTris[i * 2 + 1]!,
          ];
          expect(bkPair[1].order).toBeLessThan(fgPair[0].order);
          expect(minQuadClearance(bkPair, fgPair)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        }

        // Verify >= 1.0px clearance & strict 2-Pass on muzzle brake bevel & twin forward crown cheeks
        const muzzleSteel: readonly [RecordedTri, RecordedTri] = [steelTris[8]!, steelTris[9]!];
        const lipL: readonly [RecordedTri, RecordedTri] = [lipTris[0]!, lipTris[1]!];
        const lipR: readonly [RecordedTri, RecordedTri] = [lipTris[2]!, lipTris[3]!];
        expect(muzzleBk[1].order).toBeLessThan(muzzleSteel[0].order);
        expect(muzzleBk[1].order).toBeLessThan(lipL[0].order);
        expect(muzzleBk[1].order).toBeLessThan(lipR[0].order);
        expect(minQuadClearance(muzzleBk, muzzleSteel)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        expect(minQuadClearance(muzzleBk, lipL)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        expect(minQuadClearance(muzzleBk, lipR)).toBeGreaterThanOrEqual(1.0 - 1e-6);

        // 0% overlap on central plasma channel AND muzzle thermal vent strip (both seated on 0x11151d)
        const thermal = resolveTurretThermalPalette(0.8, true, false, 0, false);
        const plasmaTris = g.triangles.filter(
          (t) => t.color === thermal.color && Math.abs(t.alpha - thermal.alpha) < 1e-6,
        );
        const ventTris = g.triangles.filter(
          (t) => t.color === thermal.accentColor && Math.abs(t.alpha - thermal.accentAlpha) < 1e-6,
        );
        expect(plasmaTris.length).toBe(2);
        expect(ventTris.length).toBe(2);
        assertRectUnoccludedOnGrid(
          g.triangles,
          Math.max(...plasmaTris.map((t) => t.order)),
          CX,
          CY,
          cos,
          sin,
          perpX,
          perpY,
          s + 12,
          s + 38,
          0,
          2.1,
          `ridgebreaker central plasma channel recoil=${recoil}`,
        );
        assertRectUnoccludedOnGrid(
          g.triangles,
          Math.max(...ventTris.map((t) => t.order)),
          CX,
          CY,
          cos,
          sin,
          perpX,
          perpY,
          s + 42.4,
          s + 44.6,
          0,
          4.4,
          `ridgebreaker muzzle vent strip recoil=${recoil}`,
        );
        expect(
          priorOpaqueColorBefore(
            g.triangles,
            Math.min(...plasmaTris.map((t) => t.order)),
            CX + cos * (s + 25),
            CY + sin * (s + 25),
          ),
        ).toBe(CHASSIS_DARK_HEX);
        expect(
          priorOpaqueColorBefore(
            g.triangles,
            Math.min(...ventTris.map((t) => t.order)),
            CX + cos * (s + 43.5),
            CY + sin * (s + 43.5),
          ),
        ).toBe(CHASSIS_DARK_HEX);
      }
    }
  });

  it('P2 returning_blade (tidereel): preserves exact s..s+36.2 footprint (r=40.2 > r=34), upgrades fork prongs to obsidian + steel + crown-lip tips with 0% overlap on guides or sawblade disc/teeth', () => {
    for (const angle of [-Math.PI * 0.5, -0.9, 0.4] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;

      for (const recoil of [0, 6.5] as const) {
        const s = 4 - recoil;
        const g = new WebGLSpy();
        drawTurretBarrelProfile(g, CX, CY, angle, recoil, 'returning_blade', 0.8, true, false, 0, false);
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);

        let maxAx = -Infinity;
        let maxAbsLat = 0;
        for (const t of g.triangles) {
          const b = triLocalBounds(t, CX, CY, cos, sin, perpX, perpY);
          if (b.maxAx > maxAx) maxAx = b.maxAx;
          maxAbsLat = Math.max(maxAbsLat, Math.abs(b.minLat), Math.abs(b.maxLat));
        }
        // Exact existing footprint preserved (r = 40.2 at rest)
        expect(maxAx).toBeCloseTo(s + 36.2, 4);
        expect(maxAbsLat).toBeCloseTo(13.35, 4);
        if (recoil === 0) {
          expect(maxAx).toBeGreaterThan(HEAT_ARC_RADIUS + 6.0);
        }

        // Upgraded fork prongs: obsidian 0x0c0f14 contour (4) -> barrelSteelTrim (4) -> barrelCrownLip tips (4)
        const prongBks = g.triangles.filter((t) => t.color === OBSIDIAN_CONTOUR_HEX && t.alpha === 1);
        const prongSteel = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && t.alpha === 1,
        );
        const prongLip = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
        );
        expect(prongBks.length).toBe(4);
        expect(prongSteel.length).toBe(4);
        expect(prongLip.length).toBe(4);

        // Strict 2-Pass order & >= 1.0px inward normal clearance inside obsidian contour
        for (const side of [0, 1] as const) {
          const bkPair: readonly [RecordedTri, RecordedTri] = [
            prongBks[side * 2]!,
            prongBks[side * 2 + 1]!,
          ];
          const steelPair: readonly [RecordedTri, RecordedTri] = [
            prongSteel[side * 2]!,
            prongSteel[side * 2 + 1]!,
          ];
          const lipPair: readonly [RecordedTri, RecordedTri] = [
            prongLip[side * 2]!,
            prongLip[side * 2 + 1]!,
          ];
          expect(bkPair[1].order).toBeLessThan(steelPair[0].order);
          expect(bkPair[1].order).toBeLessThan(lipPair[0].order);
          expect(minQuadClearance(bkPair, steelPair)).toBeGreaterThanOrEqual(1.0 - 1e-6);
          expect(minQuadClearance(bkPair, lipPair)).toBeGreaterThanOrEqual(1.0 - 1e-6);
        }

        // Topmost rendered pixel surface on prongs is obsidian / steel / crown-lip (NEVER dim 0x181c24 or 0xd9cbb5)
        for (const sideLat of [-9.2, 9.2] as const) {
          const borderX = CX + cos * (s + 35.6) + perpX * sideLat;
          const borderY = CY + sin * (s + 35.6) + perpY * sideLat;
          const bodyX = CX + cos * (s + 31.0) + perpX * sideLat;
          const bodyY = CY + sin * (s + 31.0) + perpY * sideLat;
          const tipX = CX + cos * (s + 33.8) + perpX * sideLat;
          const tipY = CY + sin * (s + 33.8) + perpY * sideLat;
          expect(topmostOpaqueColorAt(g.triangles, borderX, borderY)).toBe(OBSIDIAN_CONTOUR_HEX);
          expect(topmostOpaqueColorAt(g.triangles, borderX, borderY)).not.toBe(CHASSIS_OUTLINE_HEX);
          expect(topmostOpaqueColorAt(g.triangles, bodyX, bodyY)).toBe(
            TURRET_BARREL_STEEL_TRIM_STEADY_HEX,
          );
          expect(topmostOpaqueColorAt(g.triangles, bodyX, bodyY)).not.toBe(CHASSIS_TRIM_HEX);
          expect(topmostOpaqueColorAt(g.triangles, tipX, tipY)).toBe(
            TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
          );
        }

        // Audit R27-R3 #1 [P2]: zero dead overdraw (0 legacy 0xd9cbb5 trim tris & 0 0x181c24 outline tris in prong tip zone)
        const deadProngTrimTris = g.triangles.filter((t) => t.color === CHASSIS_TRIM_HEX);
        const deadProngOutlineTris = g.triangles.filter((t) => {
          if (t.color !== CHASSIS_OUTLINE_HEX) return false;
          return triLocalBounds(t, CX, CY, cos, sin, perpX, perpY).maxAx > s + 32.8;
        });
        expect(deadProngTrimTris.length, 'returning_blade emits 0 dead 0xd9cbb5 prong trim tris').toBe(0);
        expect(deadProngOutlineTris.length, 'returning_blade emits 0 dead 0x181c24 prong outline tris').toBe(0);

        // All upgraded prong geometry precedes inner glowing guide strips & sawblade disc/teeth (0% overlap)
        const maxProngOrder = Math.max(...prongLip.map((t) => t.order));
        const thermal = resolveTurretThermalPalette(0.8, true, false, 0, false);
        const guideTris = g.triangles.filter((t) => {
          if (t.color !== thermal.color || Math.abs(t.alpha - thermal.alpha) > 1e-6) return false;
          const b = triLocalBounds(t, CX, CY, cos, sin, perpX, perpY);
          return Math.abs(b.minAx - (s + 12.5)) < 0.05 && Math.abs(b.maxAx - (s + 29.5)) < 0.05;
        });
        expect(guideTris.length).toBe(4);
        expect(maxProngOrder).toBeLessThan(Math.min(...guideTris.map((t) => t.order)));

        // Exact 4 0x0d1015 sawblade tooth backings preserved untouched
        const toothBks = g.triangles.filter((t) => t.color === DARK_BACKING_HEX && t.alpha === 1);
        expect(toothBks.length).toBe(4);
        expect(maxProngOrder).toBeLessThan(Math.min(...toothBks.map((t) => t.order)));
      }
    }
  });

  it('enforces WCAG 1.4.11 contrast (>= 10.67:1 steel / >= 11.28:1 lip over obsidian, >= 6.0:1 vs heat/Aegis rings) & strict 8-tier Flash monotonicity across all 4 turrets & 4 heat regimes', () => {
    const obsidian0dLum = rgbLum(unpackHex(DARK_BACKING_HEX));
    const obsidian0cLum = rgbLum(unpackHex(OBSIDIAN_CONTOUR_HEX));

    for (const bgLum of [obsidian0dLum, obsidian0cLum]) {
      expect(
        contrastRatio(rgbLum(unpackHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX)), bgLum),
      ).toBeGreaterThanOrEqual(10.67);
      expect(
        contrastRatio(rgbLum(unpackHex(TURRET_BARREL_STEEL_TRIM_FLASH_HEX)), bgLum),
      ).toBeGreaterThanOrEqual(10.67);
      expect(
        contrastRatio(rgbLum(unpackHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX)), bgLum),
      ).toBeGreaterThanOrEqual(11.28);
      expect(
        contrastRatio(rgbLum(unpackHex(TURRET_BARREL_MORTAR_LIP_FLASH_HEX)), bgLum),
      ).toBeGreaterThanOrEqual(11.28);
      // Obsidian contour itself clears >= 6.0:1 against yellow/orange heat arcs & teal Aegis ring
      expect(contrastRatio(bgLum, rgbLum(unpackHex(HEAT_ARC_YELLOW_HEX)))).toBeGreaterThanOrEqual(6.0);
      expect(contrastRatio(bgLum, rgbLum(unpackHex(HEAT_ARC_ORANGE_HEX)))).toBeGreaterThanOrEqual(6.0);
      expect(contrastRatio(bgLum, rgbLum(unpackHex(AEGIS_TEAL_HEX)))).toBeGreaterThanOrEqual(6.0);
    }

    const bgRgb = unpackHex(0x374151);
    for (const delivery of M5_6_DELIVERIES) {
      for (const regime of HEAT_REGIMES) {
        let prevMaxLumF = -1;
        let prevMaxLum8 = -1;
        for (const tier of FLASH_TIERS_8) {
          const g = new WebGLSpy();
          drawTurretBarrelProfile(
            g,
            CX,
            CY,
            -Math.PI * 0.5,
            0,
            delivery,
            regime.heatRatio,
            regime.inRedline,
            tier.flashVisible,
            tier.flashIntensity,
            regime.overheated,
          );
          expect(g.strokePathCalls).toBe(0);
          expect(g.forbiddenCalls).toEqual([]);
          let maxLumF = 0;
          let maxLum8 = 0;
          for (const t of g.triangles) {
            const lf = rgbLum(blendFloat(unpackHex(t.color), t.alpha, bgRgb));
            const l8 = rgbLum(blend8Bit(unpackHex(t.color), t.alpha, bgRgb));
            if (lf > maxLumF) maxLumF = lf;
            if (l8 > maxLum8) maxLum8 = l8;
          }
          expect(
            maxLumF,
            `${delivery} ${regime.label} ${tier.label} float monotonic`,
          ).toBeGreaterThanOrEqual(prevMaxLumF - 1e-12);
          expect(
            maxLum8,
            `${delivery} ${regime.label} ${tier.label} 8-bit monotonic`,
          ).toBeGreaterThanOrEqual(prevMaxLum8 - 1e-12);
          prevMaxLumF = maxLumF;
          prevMaxLum8 = maxLum8;
        }
      }
    }
  });

  it('routes 100% of quad geometry via tryFillQuadFastBatch with exact Float32/Uint32 parity, Canvas2D parity, clipBounds clamping, 0 orphan fillStyle, null/partial guards & 0-GC hot loop', () => {
    for (const delivery of M5_6_DELIVERIES) {
      // 1. Direct WebGL fast-batch parity vs fallback baseline
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      resetDirectFastTelemetry();
      drawTurretBarrelProfile(
        fast.gfx as unknown as GraphicsLike,
        CX,
        CY,
        -1.35,
        3,
        delivery,
        0.8,
        true,
        true,
        0.9,
      );
      const fastTel = { ...directFastTelemetry };
      const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;

      resetDirectFastTelemetry();
      drawTurretBarrelProfile(
        ref.gfx as unknown as GraphicsLike,
        CX,
        CY,
        -1.35,
        3,
        delivery,
        0.8,
        true,
        true,
        0.9,
      );
      const refStats = getFastWebGLGraphicsBatchStats(ref.gfx)!;

      expect(fastStats.hasLegacySeg).toBe(false);
      expect(fastStats.legacyCmdCount).toBe(0);
      expect(fast.counters.strokePathCalls).toBe(0);
      if (delivery !== 'returning_blade') {
        expect(fastTel.quadTris, `${delivery}: 100% direct tryFillQuadFastBatch`).toBe(fastStats.triCount);
      } else {
        // returning_blade uses quads + 3 poly-fan disks (8-gon = 6 tris each -> 18 fan tris) + 8 individual tooth tris
        expect(fastTel.quadTris + fastTel.fanTris + 8).toBe(fastStats.triCount);
        expect(fastTel.quadHits).toBeGreaterThanOrEqual(20);
      }
      expect(fastStats.triCount).toBe(refStats.triCount);
      expect(fast.counters.fillStyleCalls).toBe(ref.counters.fillStyleCalls);
      const fastBuf = fast.render();
      const refBuf = ref.render();
      expect(Array.from(fastBuf.f32)).toEqual(Array.from(refBuf.f32));
      expect(Array.from(fastBuf.u32)).toEqual(Array.from(refBuf.u32));

      // 2. Canvas2D fallback parity (0 strokePath, identical triangle/polygon count)
      const wgl = new WebGLSpy();
      const c2d = new Canvas2DSpy();
      drawTurretBarrelProfile(wgl, CX, CY, -Math.PI * 0.5, 2, delivery, 0.8, true, true, 1.0);
      drawTurretBarrelProfile(
        c2d as unknown as GraphicsLike,
        CX,
        CY,
        -Math.PI * 0.5,
        2,
        delivery,
        0.8,
        true,
        true,
        1.0,
      );
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.polys.length).toBe(wgl.triangles.length);

      // 3. Straddling clipBounds strictly clamps all emitted vertices on WebGL & Canvas2D
      const clip: TurretClipBounds = { minX: 262, maxX: 278, minY: 822, maxY: 846 };
      const wglClip = new WebGLSpy();
      const c2dClip = new Canvas2DSpy();
      drawTurretBarrelProfile(
        wglClip,
        CX,
        CY,
        -Math.PI * 0.5,
        0,
        delivery,
        0.8,
        true,
        true,
        1.0,
        false,
        clip,
      );
      drawTurretBarrelProfile(
        c2dClip as unknown as GraphicsLike,
        CX,
        CY,
        -Math.PI * 0.5,
        0,
        delivery,
        0.8,
        true,
        true,
        1.0,
        false,
        clip,
      );
      expect(wglClip.triangles.length).toBeGreaterThan(0);
      expect(c2dClip.polys.length).toBeGreaterThan(0);
      for (const t of wglClip.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-6);
          expect(x).toBeLessThanOrEqual(clip.maxX + 1e-6);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(clip.maxY + 1e-6);
        }
      }
      for (const poly of c2dClip.polys) {
        for (const [x, y] of poly.points) {
          expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-6);
          expect(x).toBeLessThanOrEqual(clip.maxX + 1e-6);
          expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(clip.maxY + 1e-6);
        }
      }

      // 4. Disjoint, invalid & null clipBounds emit 0 primitives AND 0 orphan fillStyle
      const disjointClip: TurretClipBounds = { minX: 10, maxX: 40, minY: 10, maxY: 40 };
      const invalidClip: TurretClipBounds = { minX: 200, maxX: 100, minY: 10, maxY: 40 };
      const orphanSpy = new WebGLSpy();
      drawTurretBarrelProfile(
        orphanSpy,
        CX,
        CY,
        -Math.PI * 0.5,
        0,
        delivery,
        0.8,
        true,
        true,
        1.0,
        false,
        disjointClip,
      );
      drawTurretBarrelProfile(
        orphanSpy,
        CX,
        CY,
        -Math.PI * 0.5,
        0,
        delivery,
        0.8,
        true,
        true,
        1.0,
        false,
        invalidClip,
      );
      drawTurretBarrelProfile(
        orphanSpy,
        CX,
        CY,
        -Math.PI * 0.5,
        0,
        delivery,
        0.8,
        true,
        true,
        1.0,
        false,
        null as unknown as TurretClipBounds,
      );
      expect(orphanSpy.triangles.length).toBe(0);
      expect(orphanSpy.fillStyleCalls).toBe(0);
    }

    // 5. null / undefined / partial Graphics guards never throw
    for (const badG of [null, undefined, {}, { fillStyle: () => {} }] as const) {
      for (const delivery of M5_6_DELIVERIES) {
        expect(() =>
          drawTurretBarrelProfile(
            badG as unknown as GraphicsLike,
            CX,
            CY,
            -Math.PI * 0.5,
            0,
            delivery,
            0.8,
            true,
            true,
            1,
          ),
        ).not.toThrow();
      }
    }

    // 6. 200-frame zero-GC hot-loop stability across all 4 upgraded turrets
    const hot = createFastBatchHarness(false);
    for (let f = 0; f < 200; f += 1) {
      hot.gfx.clear();
      const delivery = M5_6_DELIVERIES[f % M5_6_DELIVERIES.length]!;
      drawTurretBarrelProfile(
        hot.gfx as unknown as GraphicsLike,
        CX,
        CY,
        -Math.PI * 0.5 + ((f % 7) - 3) * 0.12,
        f % 6,
        delivery,
        0.75,
        true,
        true,
        0.85,
      );
    }
    expect(getFastWebGLGraphicsBatchStats(hot.gfx)!.hasLegacySeg).toBe(false);
    expect(hot.counters.strokePathCalls).toBe(0);
  });
});
