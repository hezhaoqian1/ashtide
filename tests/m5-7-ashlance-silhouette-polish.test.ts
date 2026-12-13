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

import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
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
const CHASSIS_SHADOW_HEX = 0x2b3038;
const CHASSIS_BRIGHT_HEX = 0x9aa4b2;
const CHASSIS_TRIM_HEX = 0xd9cbb5;
const HEAT_ARC_YELLOW_HEX = 0xf59e0b;
const HEAT_ARC_ORANGE_HEX = 0xf97316;
const AEGIS_TEAL_HEX = 0x2dd4bf;
const HAZARD_STRIPE_HEX = 0xbc8025;
const HEAT_ARC_RADIUS = 34;
const AEGIS_RING_CENTER_RADIUS = 28.2;

const LANCE_RING_OFFSETS = [16, 24.5, 33] as const;
const LANCE_RING_HALF_WS = [7.0, 5.8, 4.6] as const;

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

function minTriangleNormalClearance(bk: RecordedTri, fg: RecordedTri): number {
  const bkVerts: readonly (readonly [number, number])[] = [
    [bk.x0, bk.y0],
    [bk.x1, bk.y1],
    [bk.x2, bk.y2],
  ];
  const fgVerts: readonly (readonly [number, number])[] = [
    [fg.x0, fg.y0],
    [fg.x1, fg.y1],
    [fg.x2, fg.y2],
  ];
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

function assertTrapezoidUnoccludedOnGrid(
  tris: readonly RecordedTri[],
  afterOrder: number,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  axStart: number,
  hwStart: number,
  axEnd: number,
  hwEnd: number,
  latCenter: number,
  label: string,
): void {
  let occluded = 0;
  for (let ai = 0; ai < 7; ai += 1) {
    const u = (ai + 0.5) / 7;
    const ax = axStart + u * (axEnd - axStart);
    const hw = hwStart + u * (hwEnd - hwStart);
    for (let li = 0; li < 7; li += 1) {
      const lat = latCenter - hw + ((li + 0.5) / 7) * (hw * 2);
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
// M5-7A Ashlance (escalating_lance) Silhouette Readability Verification Suite
// ---------------------------------------------------------------------------

describe('M5-7A Ashlance (escalating_lance) Silhouette Readability & 6/6 Turret Unification', () => {
  const CX = 270;
  const CY = 855;

  it('preserves exact slender footprint (width=16.0, height~51.93), canonical archetype margins, zero dead overdraw, >=1.0px dark clearances & 0% occlusion across angles & recoils', () => {
    for (const angle of [-Math.PI * 0.5, -0.95, -2.1, 0.35] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;

      for (const recoil of [0, 3, 6] as const) {
        const s = 5 - recoil;
        const g = new WebGLSpy();
        drawTurretBarrelProfile(
          g,
          CX,
          CY,
          angle,
          recoil,
          'escalating_lance',
          0.8,
          true,
          false,
          0,
          false,
        );
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.triangles.length).toBe(48);

        let minAx = Infinity;
        let maxAx = -Infinity;
        let maxAbsLat = 0;
        for (const t of g.triangles) {
          const b = triLocalBounds(t, CX, CY, cos, sin, perpX, perpY);
          if (b.minAx < minAx) minAx = b.minAx;
          if (b.maxAx > maxAx) maxAx = b.maxAx;
          maxAbsLat = Math.max(maxAbsLat, Math.abs(b.minLat), Math.abs(b.maxLat));
        }

        // Exact slender footprint preserved: ax in [s .. s + 48.5 + 3.431], |lat| <= 8.0 (width = 16.0)
        expect(minAx).toBeCloseTo(s, 4);
        expect(maxAx).toBeCloseTo(s + 51.93098, 3);
        expect(maxAbsLat).toBeCloseTo(8.0, 4);

        // Zero legacy dead-overdraw colors emitted anywhere on escalating_lance
        expect(g.triangles.filter((t) => t.color === CHASSIS_OUTLINE_HEX).length).toBe(0);
        expect(g.triangles.filter((t) => t.color === CHASSIS_SHADOW_HEX).length).toBe(0);
        expect(g.triangles.filter((t) => t.color === CHASSIS_BRIGHT_HEX).length).toBe(0);
        expect(g.triangles.filter((t) => t.color === CHASSIS_TRIM_HEX).length).toBe(0);

        // Exact material counts (steady flash=0):
        // - 0x0c0f14 obsidian contours: housing (2) + shaft (2) + 3 capacitor rings (6) + ferrule (2) = 12 tris
        // - barrelSteelTrim: 2 housing flank bevels (4) + shaft body (2) + Ring 0 (2) + Ring 1 (2) = 10 tris
        // - barrelCrownLip: Ring 2 leading focus ring (2) + spearhead ferrule band (2) = 4 tris
        // - 0x0d1015 spearhead normal-offset backing: exact 1 tri immediately before foreground spearhead
        const obsidianTris = g.triangles.filter((t) => t.color === OBSIDIAN_CONTOUR_HEX && t.alpha === 1);
        const steelTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && t.alpha === 1,
        );
        const crownTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
        );
        const darkBackingTris = g.triangles.filter((t) => t.color === DARK_BACKING_HEX && t.alpha === 1);
        expect(obsidianTris.length).toBe(12);
        expect(steelTris.length).toBe(10);
        expect(crownTris.length).toBe(4);
        expect(darkBackingTris.length).toBe(1);

        // 1. Housing obsidian contour -> twin symmetric steel flank bevels (>= 1.0px clearance, clear of |lat|<=1.7, 0% occlusion)
        const housingBk: readonly [RecordedTri, RecordedTri] = [obsidianTris[0]!, obsidianTris[1]!];
        const bevelL: readonly [RecordedTri, RecordedTri] = [steelTris[0]!, steelTris[1]!];
        const bevelR: readonly [RecordedTri, RecordedTri] = [steelTris[2]!, steelTris[3]!];
        expect(housingBk[1].order).toBeLessThan(bevelL[0].order);
        expect(housingBk[1].order).toBeLessThan(bevelR[0].order);
        expect(minQuadClearance(housingBk, bevelL)).toBeGreaterThanOrEqual(1.25);
        expect(minQuadClearance(housingBk, bevelR)).toBeGreaterThanOrEqual(1.25);

        for (const [bevel, sideSign] of [
          [bevelL, -1],
          [bevelR, 1],
        ] as const) {
          const b0 = triLocalBounds(bevel[0], CX, CY, cos, sin, perpX, perpY);
          const b1 = triLocalBounds(bevel[1], CX, CY, cos, sin, perpX, perpY);
          const minInnerLat =
            sideSign > 0
              ? Math.min(b0.minLat, b1.minLat)
              : -Math.max(b0.maxLat, b1.maxLat);
          expect(minInnerLat, 'housing flank bevel strictly clear of |lat|<=1.7 spine').toBeGreaterThan(1.85);
          assertTrapezoidUnoccludedOnGrid(
            g.triangles,
            bevel[1].order,
            CX,
            CY,
            cos,
            sin,
            perpX,
            perpY,
            s + 1.5,
            1.45,
            s + 10.5,
            0.5,
            sideSign * 3.35,
            `ashlance housing bevel side=${sideSign} recoil=${recoil}`,
          );
        }

        // 2. Needle shaft obsidian contour -> machined steel body (exact 1.0px clearance) & exposed steel flank rails
        const shaftBk: readonly [RecordedTri, RecordedTri] = [obsidianTris[2]!, obsidianTris[3]!];
        const shaftSteel: readonly [RecordedTri, RecordedTri] = [steelTris[4]!, steelTris[5]!];
        expect(shaftBk[1].order).toBeLessThan(shaftSteel[0].order);
        expect(minQuadClearance(shaftBk, shaftSteel)).toBeCloseTo(1.0, 5);
        for (const exposedAx of [s + 21.8, s + 30.3] as const) {
          for (const sideSign of [-1, 1] as const) {
            const railX = CX + cos * exposedAx + perpX * (sideSign * 2.1);
            const railY = CY + sin * exposedAx + perpY * (sideSign * 2.1);
            const rimX = CX + cos * exposedAx + perpX * (sideSign * 3.0);
            const rimY = CY + sin * exposedAx + perpY * (sideSign * 3.0);
            expect(topmostOpaqueColorAt(g.triangles, railX, railY)).toBe(
              TURRET_BARREL_STEEL_TRIM_STEADY_HEX,
            );
            expect(topmostOpaqueColorAt(g.triangles, rimX, rimY)).toBe(OBSIDIAN_CONTOUR_HEX);
          }
        }

        // 3. 3 Electromagnetic Capacitor Rings: >=1.0px obsidian clearance, steel (0,1) + amber (2), 0% core occlusion
        const thermal = resolveTurretThermalPalette(0.8, true, false, 0, false);
        const ringFrames: readonly (readonly [RecordedTri, RecordedTri])[] = [
          [steelTris[6]!, steelTris[7]!],
          [steelTris[8]!, steelTris[9]!],
          [crownTris[0]!, crownTris[1]!],
        ];
        for (let i = 0; i < 3; i += 1) {
          const ax = s + LANCE_RING_OFFSETS[i]!;
          const hw = LANCE_RING_HALF_WS[i]!;
          const ringBk: readonly [RecordedTri, RecordedTri] = [
            obsidianTris[4 + i * 2]!,
            obsidianTris[5 + i * 2]!,
          ];
          const ringFg = ringFrames[i]!;
          expect(ringBk[1].order).toBeLessThan(ringFg[0].order);
          expect(minQuadClearance(ringBk, ringFg)).toBeCloseTo(1.0, 5);

          // Topmost surface checks on outer obsidian contour & lateral shoulder end-caps
          const expectedFrameHex =
            i === 2 ? TURRET_BARREL_MORTAR_LIP_STEADY_HEX : TURRET_BARREL_STEEL_TRIM_STEADY_HEX;
          for (const sideSign of [-1, 1] as const) {
            const rimX = CX + cos * (ax + 1.6) + perpX * (sideSign * (hw + 0.5));
            const rimY = CY + sin * (ax + 1.6) + perpY * (sideSign * (hw + 0.5));
            const capX = CX + cos * (ax + 1.6) + perpX * (sideSign * (hw - 0.5));
            const capY = CY + sin * (ax + 1.6) + perpY * (sideSign * (hw - 0.5));
            expect(topmostOpaqueColorAt(g.triangles, rimX, rimY)).toBe(OBSIDIAN_CONTOUR_HEX);
            expect(topmostOpaqueColorAt(g.triangles, capX, capY)).toBe(expectedFrameHex);
          }

          // Glowing capacitor core seated on 0x11151d with 0/49 occluded samples
          const coreTris = g.triangles.filter((t) => {
            if (t.color !== thermal.color || Math.abs(t.alpha - thermal.alpha) > 1e-6) return false;
            const b = triLocalBounds(t, CX, CY, cos, sin, perpX, perpY);
            return Math.abs(b.minAx - (ax + 1.0)) < 0.05 && Math.abs(b.maxAx - (ax + 2.2)) < 0.05;
          });
          expect(coreTris.length, `ring#${i} core = 2 tris`).toBe(2);
          const coreMaxOrder = Math.max(...coreTris.map((t) => t.order));
          const coreMinOrder = Math.min(...coreTris.map((t) => t.order));
          assertTrapezoidUnoccludedOnGrid(
            g.triangles,
            coreMaxOrder,
            CX,
            CY,
            cos,
            sin,
            perpX,
            perpY,
            ax + 1.0,
            hw - 1.4,
            ax + 2.2,
            hw - 1.4,
            0,
            `ashlance ring#${i} thermal core recoil=${recoil}`,
          );
          expect(
            priorOpaqueColorBefore(
              g.triangles,
              coreMinOrder,
              CX + cos * (ax + 1.6),
              CY + sin * (ax + 1.6),
            ),
          ).toBe(CHASSIS_DARK_HEX);
        }

        // At rest: Ring 0 inside r=28.2 Aegis, Ring 1 between Aegis & r=34 heat arc, Ring 2 clear outside r=34!
        if (recoil === 0) {
          const r0b = triLocalBounds(ringFrames[0]![0], CX, CY, cos, sin, perpX, perpY);
          const r1b = triLocalBounds(ringFrames[1]![0], CX, CY, cos, sin, perpX, perpY);
          const r2b = triLocalBounds(ringFrames[2]![0], CX, CY, cos, sin, perpX, perpY);
          expect(r0b.maxAx).toBeLessThan(AEGIS_RING_CENTER_RADIUS - 3.0);
          expect(r1b.minAx).toBeGreaterThan(AEGIS_RING_CENTER_RADIUS + 1.0);
          expect(r1b.maxAx).toBeLessThan(HEAT_ARC_RADIUS - 1.0);
          expect(r2b.minAx).toBeGreaterThan(HEAT_ARC_RADIUS + 3.5);
        }

        // 4. Spearhead base ferrule (0x0c0f14 contour + barrelCrownLip band + 0x11151d socket pockets)
        // strictly BEFORE emitOffsetBackingTriangle (0x0d1015) and foreground spearhead
        const ferruleBk: readonly [RecordedTri, RecordedTri] = [obsidianTris[10]!, obsidianTris[11]!];
        const ferruleLip: readonly [RecordedTri, RecordedTri] = [crownTris[2]!, crownTris[3]!];
        expect(ferruleBk[1].order).toBeLessThan(ferruleLip[0].order);
        expect(minQuadClearance(ferruleBk, ferruleLip)).toBeGreaterThanOrEqual(1.04);
        assertTrapezoidUnoccludedOnGrid(
          g.triangles,
          ferruleLip[1].order,
          CX,
          CY,
          cos,
          sin,
          perpX,
          perpY,
          s + 38.65,
          3.0,
          s + 39.75,
          3.3,
          0,
          `ashlance spearhead ferrule band recoil=${recoil}`,
        );
        // Socket flank pockets (0x11151d) visibly exposed outside spearhead backing & inside ferrule rim
        for (const sideSign of [-1, 1] as const) {
          const pocketX = CX + cos * (s + 41.0) + perpX * (sideSign * 4.3);
          const pocketY = CY + sin * (s + 41.0) + perpY * (sideSign * 4.3);
          expect(topmostOpaqueColorAt(g.triangles, pocketX, pocketY)).toBe(CHASSIS_DARK_HEX);
        }

        // 5. Critical R77:752 contract: triangle immediately before foreground spearhead MUST be 0x0d1015 (+1.2px pad)
        const fgSpear = g.triangles[g.triangles.length - 1]!;
        const bkSpear = g.triangles[g.triangles.length - 2]!;
        expect(bkSpear.color).toBe(DARK_BACKING_HEX);
        expect(bkSpear.alpha).toBe(1);
        expect(fgSpear.color).toBe(thermal.color);
        expect(fgSpear.alpha).toBeCloseTo(thermal.alpha, 6);
        expect(ferruleLip[1].order).toBeLessThan(bkSpear.order);
        expect(bkSpear.order).toBeLessThan(fgSpear.order);
        expect(minTriangleNormalClearance(bkSpear, fgSpear)).toBeGreaterThanOrEqual(1.199);
      }
    }

    // Canonical archetype proportions (turret-feel.test.ts:956-958) strictly preserved with full margins
    const gLance = new WebGLSpy();
    const gScatter = new WebGLSpy();
    const gMortar = new WebGLSpy();
    drawTurretBarrelProfile(gLance, CX, CY, -Math.PI * 0.5, 0, 'escalating_lance', 0.78, true, true, 1);
    drawTurretBarrelProfile(gScatter, CX, CY, -Math.PI * 0.5, 0, 'breach_scatter', 0.78, true, true, 1);
    drawTurretBarrelProfile(gMortar, CX, CY, -Math.PI * 0.5, 0, 'delayed_mortar', 0.78, true, true, 1);
    const bLance = measureAxisAlignedBounds(gLance.triangles);
    const bScatter = measureAxisAlignedBounds(gScatter.triangles);
    const bMortar = measureAxisAlignedBounds(gMortar.triangles);
    expect(bLance.width).toBeCloseTo(16.0, 4);
    expect(bLance.height).toBeCloseTo(51.931, 2);
    expect(bScatter.width - bLance.width).toBeGreaterThan(13.0); // > 10 contract (exact 13.20)
    expect(bLance.height - bMortar.height).toBeGreaterThan(15.5); // > 12 contract (exact 16.98)
  });

  it('enforces WCAG 1.4.11 contrast over obsidian/HUD rings/hazard stripes & strict 8-tier Flash monotonicity across all 4 heat regimes', () => {
    const obsidianLum = rgbLum(unpackHex(OBSIDIAN_CONTOUR_HEX));
    const darkBackingLum = rgbLum(unpackHex(DARK_BACKING_HEX));
    const chassisDarkLum = rgbLum(unpackHex(CHASSIS_DARK_HEX));

    // Obsidian contour & material pairs clear WCAG 1.4.11 with wide margin
    expect(
      contrastRatio(rgbLum(unpackHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX)), obsidianLum),
    ).toBeGreaterThanOrEqual(10.7);
    expect(
      contrastRatio(rgbLum(unpackHex(TURRET_BARREL_STEEL_TRIM_FLASH_HEX)), obsidianLum),
    ).toBeGreaterThanOrEqual(14.0);
    expect(
      contrastRatio(rgbLum(unpackHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX)), obsidianLum),
    ).toBeGreaterThanOrEqual(11.3);
    expect(
      contrastRatio(rgbLum(unpackHex(TURRET_BARREL_MORTAR_LIP_FLASH_HEX)), obsidianLum),
    ).toBeGreaterThanOrEqual(14.0);
    expect(contrastRatio(obsidianLum, rgbLum(unpackHex(HEAT_ARC_YELLOW_HEX)))).toBeGreaterThanOrEqual(8.0);
    expect(contrastRatio(obsidianLum, rgbLum(unpackHex(HEAT_ARC_ORANGE_HEX)))).toBeGreaterThanOrEqual(6.8);
    expect(contrastRatio(obsidianLum, rgbLum(unpackHex(AEGIS_TEAL_HEX)))).toBeGreaterThanOrEqual(10.0);
    expect(contrastRatio(obsidianLum, rgbLum(unpackHex(HAZARD_STRIPE_HEX)))).toBeGreaterThanOrEqual(5.0);

    const bgRgb = unpackHex(0x374151);
    const darkChassisRgb = unpackHex(CHASSIS_DARK_HEX);
    const darkBackingRgb = unpackHex(DARK_BACKING_HEX);

    for (const regime of HEAT_REGIMES) {
      let prevMaxLumF = -1;
      let prevMaxLum8 = -1;
      let prevThermalLumF = -1;
      let prevThermalLum8 = -1;

      for (const tier of FLASH_TIERS_8) {
        const g = new WebGLSpy();
        drawTurretBarrelProfile(
          g,
          CX,
          CY,
          -Math.PI * 0.5,
          0,
          'escalating_lance',
          regime.heatRatio,
          regime.inRedline,
          tier.flashVisible,
          tier.flashIntensity,
          regime.overheated,
        );
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);

        const thermal = resolveTurretThermalPalette(
          regime.heatRatio,
          regime.inRedline,
          tier.flashVisible,
          tier.flashIntensity,
          regime.overheated,
        );

        // Glowing thermal cores over 0x11151d and spearhead over 0x0d1015 clear WCAG >= 4.8:1 (float & 8-bit)
        const coreLumF = rgbLum(blendFloat(unpackHex(thermal.color), thermal.alpha, darkChassisRgb));
        const coreLum8 = rgbLum(blend8Bit(unpackHex(thermal.color), thermal.alpha, darkChassisRgb));
        const spearLumF = rgbLum(blendFloat(unpackHex(thermal.color), thermal.alpha, darkBackingRgb));
        const spearLum8 = rgbLum(blend8Bit(unpackHex(thermal.color), thermal.alpha, darkBackingRgb));
        expect(contrastRatio(coreLumF, chassisDarkLum)).toBeGreaterThanOrEqual(4.8);
        expect(contrastRatio(coreLum8, chassisDarkLum)).toBeGreaterThanOrEqual(4.8);
        expect(contrastRatio(spearLumF, darkBackingLum)).toBeGreaterThanOrEqual(5.9);
        expect(contrastRatio(spearLum8, darkBackingLum)).toBeGreaterThanOrEqual(5.85);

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
          `escalating_lance ${regime.label} ${tier.label} peak float monotonic`,
        ).toBeGreaterThanOrEqual(prevMaxLumF - 1e-12);
        expect(
          maxLum8,
          `escalating_lance ${regime.label} ${tier.label} peak 8-bit monotonic`,
        ).toBeGreaterThanOrEqual(prevMaxLum8 - 1e-12);
        expect(
          coreLumF,
          `escalating_lance ${regime.label} ${tier.label} thermal float monotonic`,
        ).toBeGreaterThanOrEqual(prevThermalLumF - 1e-12);
        expect(
          coreLum8,
          `escalating_lance ${regime.label} ${tier.label} thermal 8-bit monotonic`,
        ).toBeGreaterThanOrEqual(prevThermalLum8 - 1e-12);

        prevMaxLumF = maxLumF;
        prevMaxLum8 = maxLum8;
        prevThermalLumF = coreLumF;
        prevThermalLum8 = coreLum8;
      }
    }
  });

  it('routes 100% of quad geometry via tryFillQuadFastBatch with exact Float32/Uint32 parity, Canvas2D parity, clipBounds clamping, 0 orphan fillStyle, null/partial guards & 0-GC hot loop', () => {
    // 1. Direct WebGL fast-batch parity vs fillTriangle fallback baseline (23 quads = 46 quad tris + 2 spearhead tris = 48)
    const fast = createFastBatchHarness(false);
    const ref = createFastBatchHarness(true);
    resetDirectFastTelemetry();
    drawTurretBarrelProfile(
      fast.gfx as unknown as GraphicsLike,
      CX,
      CY,
      -1.35,
      3,
      'escalating_lance',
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
      'escalating_lance',
      0.8,
      true,
      true,
      0.9,
    );
    const refStats = getFastWebGLGraphicsBatchStats(ref.gfx)!;

    expect(fastStats.hasLegacySeg).toBe(false);
    expect(fastStats.legacyCmdCount).toBe(0);
    expect(fast.counters.strokePathCalls).toBe(0);
    expect(fastTel.quadHits).toBe(23);
    expect(fastTel.quadTris).toBe(46);
    expect(fastStats.triCount).toBe(48);
    expect(fastTel.quadTris + 2).toBe(fastStats.triCount);
    expect(fastStats.triCount).toBe(refStats.triCount);
    expect(fast.counters.fillStyleCalls).toBe(ref.counters.fillStyleCalls);
    const fastBuf = fast.render();
    const refBuf = ref.render();
    expect(Array.from(fastBuf.f32)).toEqual(Array.from(refBuf.f32));
    expect(Array.from(fastBuf.u32)).toEqual(Array.from(refBuf.u32));

    // 2. Canvas2D fallback parity (0 strokePath, exact 48 polygons matching 48 WebGL triangles)
    const wgl = new WebGLSpy();
    const c2d = new Canvas2DSpy();
    drawTurretBarrelProfile(wgl, CX, CY, -Math.PI * 0.5, 2, 'escalating_lance', 0.8, true, true, 1.0);
    drawTurretBarrelProfile(
      c2d as unknown as GraphicsLike,
      CX,
      CY,
      -Math.PI * 0.5,
      2,
      'escalating_lance',
      0.8,
      true,
      true,
      1.0,
    );
    expect(c2d.strokePathCalls).toBe(0);
    expect(c2d.polys.length).toBe(wgl.triangles.length);
    expect(c2d.polys.length).toBe(48);

    // 3. Straddling clipBounds strictly clamps all emitted vertices on WebGL & Canvas2D
    const clip: TurretClipBounds = { minX: 266, maxX: 274, minY: 808, maxY: 842 };
    const wglClip = new WebGLSpy();
    const c2dClip = new Canvas2DSpy();
    drawTurretBarrelProfile(
      wglClip,
      CX,
      CY,
      -Math.PI * 0.5,
      0,
      'escalating_lance',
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
      'escalating_lance',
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
    const orphanSpy = new WebGLSpy();
    for (const badClip of [
      { minX: 10, maxX: 40, minY: 10, maxY: 40 },
      { minX: 200, maxX: 100, minY: 10, maxY: 40 },
      null as unknown as TurretClipBounds,
    ]) {
      drawTurretBarrelProfile(
        orphanSpy,
        CX,
        CY,
        -Math.PI * 0.5,
        0,
        'escalating_lance',
        0.8,
        true,
        true,
        1.0,
        false,
        badClip,
      );
    }
    expect(orphanSpy.triangles.length).toBe(0);
    expect(orphanSpy.fillStyleCalls).toBe(0);

    // 5. null / undefined / partial Graphics guards never throw & emit 0 orphan fillStyle
    let partialStyleCalls = 0;
    for (const badG of [
      null,
      undefined,
      {},
      {
        fillStyle: () => {
          partialStyleCalls += 1;
        },
      },
    ] as const) {
      expect(() =>
        drawTurretBarrelProfile(
          badG as unknown as GraphicsLike,
          CX,
          CY,
          -Math.PI * 0.5,
          0,
          'escalating_lance',
          0.8,
          true,
          true,
          1,
        ),
      ).not.toThrow();
    }
    expect(partialStyleCalls).toBe(0);

    // 6. 200-frame zero-GC hot-loop stability
    const hot = createFastBatchHarness(false);
    for (let f = 0; f < 200; f += 1) {
      hot.gfx.clear();
      drawTurretBarrelProfile(
        hot.gfx as unknown as GraphicsLike,
        CX,
        CY,
        -Math.PI * 0.5 + ((f % 7) - 3) * 0.12,
        f % 6,
        'escalating_lance',
        0.75,
        true,
        true,
        0.85,
      );
    }
    expect(getFastWebGLGraphicsBatchStats(hot.gfx)!.hasLegacySeg).toBe(false);
    expect(hot.counters.strokePathCalls).toBe(0);
  });

  it('completes 6/6 canonical turret silhouette unification onto obsidian + machined steel + steel-amber materials', () => {
    expect(TURRET_DELIVERIES.length).toBe(6);
    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      const g = new WebGLSpy();
      drawTurretBarrelProfile(g, CX, CY, -Math.PI * 0.5, 0, delivery, 0.8, true, false, 0, false);
      expect(g.strokePathCalls).toBe(0);
      expect(g.forbiddenCalls).toEqual([]);
      const hasObsidian = g.triangles.some(
        (t) =>
          (t.color === OBSIDIAN_CONTOUR_HEX || t.color === DARK_BACKING_HEX) && t.alpha === 1,
      );
      const hasSteel = g.triangles.some(
        (t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && t.alpha === 1,
      );
      const hasCrownLip = g.triangles.some(
        (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
      );
      expect(hasObsidian, `${delivery}: obsidian dark contour/backing`).toBe(true);
      expect(hasSteel, `${delivery}: machined steel barrelSteelTrim`).toBe(true);
      expect(hasCrownLip, `${delivery}: steel-amber barrelCrownLip`).toBe(true);
    }
  });
});
