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

import {
  DEFENSE_LINE_APEX_CAP_FLASH_HEX,
  DEFENSE_LINE_APEX_CAP_STEADY_HEX,
  DEFENSE_LINE_BACKING_HEX,
  DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX,
  DEFENSE_LINE_CLUTCH_URGENCY,
  DEFENSE_PROXIMITY_PULSE_HZ,
  TURRET_BARREL_MORTAR_LIP_FLASH_HEX,
  TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
  TURRET_BARREL_STEEL_TRIM_FLASH_HEX,
  TURRET_BARREL_STEEL_TRIM_STEADY_HEX,
  collectDefenseLineThreats,
  createDefenseLineCueToneScratch,
  createDefenseLineThreatScratch,
  drawDefenseLineProximityCue,
  drawTurretBarrelProfile,
  fillDefenseLineCueTone,
  resolveTurretThermalPalette,
  type DefenseLineGraphicsLike,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 sRGB float & 8-bit exact contrast helpers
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

const CHASSIS_BACKGROUNDS = [
  { label: '#1f242d', hex: 0x1f242d },
  { label: '#374151', hex: 0x374151 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#0d1015', hex: 0x0d1015 },
] as const;

const DARK_BACKING_HEX = 0x0d1015;
const ORANGE_HEAT_ARC_HEX = 0xf97316;
const HAZARD_STRIPE_HEX = 0xbc8025;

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

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface RecordedPoly {
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class WebGLSpy implements GraphicsLike, DefenseLineGraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly rects: RecordedRect[] = [];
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
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.seq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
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
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class Canvas2DSpy {
  readonly rects: RecordedRect[] = [];
  readonly polys: RecordedPoly[] = [];
  readonly strokes: RecordedStroke[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineW = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private seq = 0;
  private pts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(w: number, color: number, alpha = 1): this {
    this.lineW = w;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.seq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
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
    this.strokes.push({
      order: this.seq++,
      width: this.lineW,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.pts.slice(),
    });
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

function triLocalBounds(
  tri: RecordedTri,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
) {
  let minAx = Infinity;
  let maxAx = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [x, y] of [
    [tri.x0, tri.y0],
    [tri.x1, tri.y1],
    [tri.x2, tri.y2],
  ] as const) {
    const dx = x - cx;
    const dy = y - cy;
    const ax = dx * cos + dy * sin;
    const lat = dx * perpX + dy * perpY;
    if (ax < minAx) minAx = ax;
    if (ax > maxAx) maxAx = ax;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minAx, maxAx, minLat, maxLat };
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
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
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const dist = (sign * cross) / len;
    if (dist < minDist) minDist = dist;
  }
  return minDist;
}

function quadVerts(t0: RecordedTri, t1: RecordedTri): readonly (readonly [number, number])[] {
  return [
    [t0.x0, t0.y0],
    [t0.x1, t0.y1],
    [t0.x2, t0.y2],
    [t1.x2, t1.y2],
  ];
}

// ---------------------------------------------------------------------------
// 1. Barrel Readability Upgrades (delayed_mortar & rapid_stream)
// ---------------------------------------------------------------------------

describe('M5-4 Part 1: Mortar & Starter Autocannon Barrel Heading/Recoil Readability', () => {
  it('verifies WCAG 1.4.11 >= 3.5:1 over #1f242d, #374151, #25282f, #0d1015 and strict 8-tier [B] Flash monotonicity for new barrel trim palettes', () => {
    const steelSteady = unpackHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX);
    const steelFlash = unpackHex(TURRET_BARREL_STEEL_TRIM_FLASH_HEX);
    const lipSteady = unpackHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX);
    const lipFlash = unpackHex(TURRET_BARREL_MORTAR_LIP_FLASH_HEX);

    // Channel-wise monotonicity steady <= flash on R, G, B
    for (let ch = 0; ch < 3; ch += 1) {
      expect(steelFlash[ch]!).toBeGreaterThanOrEqual(steelSteady[ch]!);
      expect(lipFlash[ch]!).toBeGreaterThanOrEqual(lipSteady[ch]!);
    }

    // Dark backing 0x0d1015 itself clears >= 6.0:1 against orange heat arc #f97316
    expect(
      contrastRatio(rgbLum(unpackHex(DARK_BACKING_HEX)), rgbLum(unpackHex(ORANGE_HEAT_ARC_HEX))),
    ).toBeGreaterThanOrEqual(6.0);

    for (const bg of CHASSIS_BACKGROUNDS) {
      const bgLum = rgbLum(unpackHex(bg.hex));
      for (const [label, hex] of [
        ['steelTrim steady', TURRET_BARREL_STEEL_TRIM_STEADY_HEX],
        ['steelTrim flash', TURRET_BARREL_STEEL_TRIM_FLASH_HEX],
        ['mortarLip steady', TURRET_BARREL_MORTAR_LIP_STEADY_HEX],
        ['mortarLip flash', TURRET_BARREL_MORTAR_LIP_FLASH_HEX],
      ] as const) {
        const cr = contrastRatio(rgbLum(unpackHex(hex)), bgLum);
        expect(cr, `${label} vs ${bg.label} CR=${cr.toFixed(2)} >= 3.5`).toBeGreaterThanOrEqual(3.5);
      }
    }

    // Rendered barrel triangles maintain strict 8-tier monotonicity across all heat regimes
    const cx = 270;
    const cy = 855;
    for (const delivery of ['delayed_mortar', 'rapid_stream'] as const) {
      for (const [heat, inRedline, overheated] of [
        [0.15, false, false],
        [0.55, false, false],
        [0.8, true, false],
        [0.95, false, true],
      ] as const) {
        let prevMaxLumF = -1;
        let prevMaxLum8 = -1;
        for (const tier of FLASH_TIERS_8) {
          const g = new WebGLSpy();
          drawTurretBarrelProfile(
            g,
            cx,
            cy,
            -Math.PI * 0.5,
            0,
            delivery,
            heat,
            inRedline,
            tier.flashVisible,
            tier.flashIntensity,
            overheated,
          );
          expect(g.strokePathCalls).toBe(0);
          expect(g.rects.length).toBe(0);

          let maxLumF = 0;
          let maxLum8 = 0;
          const bgRgb = unpackHex(0x374151);
          for (const t of g.triangles) {
            const lf = rgbLum(blendFloat(unpackHex(t.color), t.alpha, bgRgb));
            const l8 = rgbLum(blend8Bit(unpackHex(t.color), t.alpha, bgRgb));
            if (lf > maxLumF) maxLumF = lf;
            if (l8 > maxLum8) maxLum8 = l8;
          }
          expect(maxLumF, `${delivery} h=${heat} ${tier.label} float mono`).toBeGreaterThanOrEqual(
            prevMaxLumF - 1e-12,
          );
          expect(maxLum8, `${delivery} h=${heat} ${tier.label} 8-bit mono`).toBeGreaterThanOrEqual(
            prevMaxLum8 - 1e-12,
          );
          prevMaxLumF = maxLumF;
          prevMaxLum8 = maxLum8;
        }
      }
    }
  });

  it('delayed_mortar renders dark-backed flared steel-amber mouth lip + forward aiming sight fin cleanly inside existing footprint across recoil & heat', () => {
    const cx = 270;
    const cy = 855;
    for (const angle of [-Math.PI * 0.5, -0.95, -2.1] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;
      for (const recoil of [0, 4, 7.5] as const) {
        const s = 3 - recoil;
        const g = new WebGLSpy();
        drawTurretBarrelProfile(g, cx, cy, angle, recoil, 'delayed_mortar', 0.8, true, false, 0, false);
        expect(g.strokePathCalls).toBe(0);

        // Stay cleanly inside mortar footprint: axial <= s + 33.8 (M5-6 r=34 heat-arc clearance), |lat| <= 14.25
        let maxAx = -Infinity;
        let maxAbsLat = 0;
        for (const t of g.triangles) {
          const b = triLocalBounds(t, cx, cy, cos, sin, perpX, perpY);
          if (b.maxAx > maxAx) maxAx = b.maxAx;
          maxAbsLat = Math.max(maxAbsLat, Math.abs(b.minLat), Math.abs(b.maxLat));
        }
        expect(maxAx).toBeLessThanOrEqual(s + 33.8 + 1e-6);
        expect(maxAbsLat).toBeLessThanOrEqual(14.25 + 1e-6);

        // Identify flared steel-amber mouth lip (2 tris) and forward aiming sight fin blade (2 tris)
        const lipTris = g.triangles.filter(
          (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
        );
        expect(lipTris.length, `mortar recoil=${recoil}: mouth lip (2) + sight blade (2) = 4 tris`).toBe(4);

        const mouthLip = lipTris.slice(0, 2);
        const sightBlade = lipTris.slice(2, 4);

        // Dark 0x0d1015 backings: flared crown (2) + sight fin (2) = 4 tris
        const darkBks = g.triangles.filter((t) => t.color === DARK_BACKING_HEX && t.alpha === 1);
        expect(darkBks.length).toBe(4);
        const crownBk = darkBks.slice(0, 2);
        const sightBk = darkBks.slice(2, 4);

        // Strict 2-Pass order
        expect(Math.max(crownBk[0]!.order, crownBk[1]!.order)).toBeLessThan(
          Math.min(mouthLip[0]!.order, mouthLip[1]!.order),
        );
        expect(Math.max(sightBk[0]!.order, sightBk[1]!.order)).toBeLessThan(
          Math.min(sightBlade[0]!.order, sightBlade[1]!.order),
        );

        // Sight blade is 100% enclosed inside its 0x0d1015 dark backing with >= 0.95px normal clearance
        const sightBkVerts = quadVerts(sightBk[0]!, sightBk[1]!);
        const sightFgVerts = quadVerts(sightBlade[0]!, sightBlade[1]!);
        for (const [vx, vy] of sightFgVerts) {
          expect(minInwardPolygonDistance(sightBkVerts, vx, vy)).toBeGreaterThanOrEqual(0.95);
        }

        // Flared mouth lip is 100% enclosed inside its 0x0d1015 dark crown backing with >= 0.95px clearance
        const crownBkVerts = quadVerts(crownBk[0]!, crownBk[1]!);
        const lipFgVerts = quadVerts(mouthLip[0]!, mouthLip[1]!);
        for (const [vx, vy] of lipFgVerts) {
          expect(minInwardPolygonDistance(crownBkVerts, vx, vy)).toBeGreaterThanOrEqual(0.95);
        }

        // Even at max mortar recoil (7.5px), mouth lip & sight fin protrude clearly past r = 16 turret cap
        const lipBounds = triLocalBounds(mouthLip[0]!, cx, cy, cos, sin, perpX, perpY);
        const sightBounds = triLocalBounds(sightBlade[0]!, cx, cy, cos, sin, perpX, perpY);
        expect(lipBounds.maxAx).toBeGreaterThan(22);
        expect(sightBounds.maxAx).toBeGreaterThan(22);
      }
    }
  });

  it('rapid_stream renders dark-backed twin cooling-rib highlights + slotted muzzle-brake shroud with 0% louver/tracer occlusion inside existing footprint', () => {
    const cx = 270;
    const cy = 855;
    const angle = -Math.PI * 0.5;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;

    for (const recoil of [0, 3.5] as const) {
      const s = 6 - recoil;
      const g = new WebGLSpy();
      drawTurretBarrelProfile(g, cx, cy, angle, recoil, 'rapid_stream', 0.78, true, false, 0, false);
      expect(g.strokePathCalls).toBe(0);

      // Footprint strictly preserved (maxAx <= s + 33.25, |lat| <= 9.85)
      let maxAx = -Infinity;
      let maxAbsLat = 0;
      for (const t of g.triangles) {
        const b = triLocalBounds(t, cx, cy, cos, sin, perpX, perpY);
        if (b.maxAx > maxAx) maxAx = b.maxAx;
        maxAbsLat = Math.max(maxAbsLat, Math.abs(b.minLat), Math.abs(b.maxLat));
      }
      expect(maxAx).toBeLessThanOrEqual(s + 33.25 + 1e-6);
      expect(maxAbsLat).toBeLessThanOrEqual(9.85 + 1e-6);

      // Twin cooling-rib highlights (4 tris) + slotted muzzle-brake shroud body (2 tris) = 6 steel-trim tris
      const steelTrimTris = g.triangles.filter(
        (t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && t.alpha === 1,
      );
      expect(steelTrimTris.length).toBe(6);

      // Forward muzzle-collar crown bar = 2 steel-amber tris
      const crownTris = g.triangles.filter(
        (t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && t.alpha === 1,
      );
      expect(crownTris.length).toBe(2);

      // 0% occlusion of all 3 glowing louvers & forward thermal tracer rail
      const thermal = resolveTurretThermalPalette(0.78, true, false, 0, false);
      const thermalTris = g.triangles.filter(
        (t) => t.color === thermal.color && Math.abs(t.alpha - thermal.alpha) < 1e-6,
      );
      expect(thermalTris.length).toBe(8); // 3 louvers * 2 + 1 tracer rail * 2
      for (let i = 0; i < thermalTris.length; i += 2) {
        const t0 = thermalTris[i]!;
        const t1 = thermalTris[i + 1]!;
        const maxOrder = Math.max(t0.order, t1.order);
        const midX = (t0.x0 + t0.x1 + t0.x2 + t1.x0 + t1.x1 + t1.x2) / 6;
        const midY = (t0.y0 + t0.y1 + t0.y2 + t1.y0 + t1.y1 + t1.y2) / 6;
        expect(g.triangles.some((later) => later.order > maxOrder && pointInTri(midX, midY, later))).toBe(false);
      }
    }
  });

  it('routes 100% of delayed_mortar & rapid_stream barrel quads via tryFillQuadFastBatch, supports Canvas2D parity, clipBounds, zero-orphan fillStyle, 0 GC & null/partial guards', () => {
    for (const delivery of ['delayed_mortar', 'rapid_stream'] as const) {
      // 1. 100% direct WebGL fast batch parity vs fallback baseline
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      resetDirectFastTelemetry();
      drawTurretBarrelProfile(fast.gfx as unknown as GraphicsLike, 270, 855, -1.35, 3, delivery, 0.8, true, true, 0.9);
      const fastTel = { ...directFastTelemetry };
      const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;

      resetDirectFastTelemetry();
      drawTurretBarrelProfile(ref.gfx as unknown as GraphicsLike, 270, 855, -1.35, 3, delivery, 0.8, true, true, 0.9);
      const refStats = getFastWebGLGraphicsBatchStats(ref.gfx)!;

      expect(fastStats.hasLegacySeg).toBe(false);
      expect(fastStats.legacyCmdCount).toBe(0);
      expect(fast.counters.strokePathCalls).toBe(0);
      expect(fastTel.quadTris, `${delivery}: 100% direct tryFillQuadFastBatch`).toBe(fastStats.triCount);
      expect(fastStats.triCount).toBe(refStats.triCount);
      expect(fast.counters.fillStyleCalls).toBe(ref.counters.fillStyleCalls);
      const fastBuf = fast.render();
      const refBuf = ref.render();
      expect(Array.from(fastBuf.f32)).toEqual(Array.from(refBuf.f32));
      expect(Array.from(fastBuf.u32)).toEqual(Array.from(refBuf.u32));

      // 2. Canvas2D fallback parity (0 strokePath, identical bounding box)
      const wgl = new WebGLSpy();
      const c2d = new Canvas2DSpy();
      drawTurretBarrelProfile(wgl, 270, 855, -Math.PI * 0.5, 2, delivery, 0.8, true, true, 1.0);
      drawTurretBarrelProfile(c2d as unknown as GraphicsLike, 270, 855, -Math.PI * 0.5, 2, delivery, 0.8, true, true, 1.0);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.polys.length).toBe(wgl.triangles.length);

      // 3. Straddling clipBounds strictly clamps all emitted vertices on WebGL & Canvas2D
      const clip: TurretClipBounds = { minX: 262, maxX: 278, minY: 828, maxY: 848 };
      const wglClip = new WebGLSpy();
      const c2dClip = new Canvas2DSpy();
      drawTurretBarrelProfile(wglClip, 270, 855, -Math.PI * 0.5, 0, delivery, 0.8, true, true, 1.0, false, clip);
      drawTurretBarrelProfile(c2dClip as unknown as GraphicsLike, 270, 855, -Math.PI * 0.5, 0, delivery, 0.8, true, true, 1.0, false, clip);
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

      // 4. Disjoint & invalid clipBounds emit 0 primitives AND 0 orphan fillStyle
      const disjointClip: TurretClipBounds = { minX: 10, maxX: 40, minY: 10, maxY: 40 };
      const invalidClip: TurretClipBounds = { minX: 200, maxX: 100, minY: 10, maxY: 40 };
      const orphanSpy = new WebGLSpy();
      drawTurretBarrelProfile(orphanSpy, 270, 855, -Math.PI * 0.5, 0, delivery, 0.8, true, true, 1.0, false, disjointClip);
      drawTurretBarrelProfile(orphanSpy, 270, 855, -Math.PI * 0.5, 0, delivery, 0.8, true, true, 1.0, false, invalidClip);
      drawTurretBarrelProfile(orphanSpy, 270, 855, -Math.PI * 0.5, 0, delivery, 0.8, true, true, 1.0, false, null as unknown as TurretClipBounds);
      expect(orphanSpy.triangles.length).toBe(0);
      expect(orphanSpy.fillStyleCalls).toBe(0);
    }

    // 5. null / undefined / partial Graphics guards
    for (const badG of [null, undefined, {}, { fillStyle: () => {} }] as const) {
      expect(() =>
        drawTurretBarrelProfile(badG as unknown as GraphicsLike, 270, 855, -Math.PI * 0.5, 0, 'delayed_mortar', 0.8, true, true, 1),
      ).not.toThrow();
    }

    // 6. Zero per-frame Array allocations across 60 frames
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    try {
      const fast = createFastBatchHarness(false);
      for (let f = 0; f < 60; f += 1) {
        fast.gfx.clear();
        drawTurretBarrelProfile(fast.gfx as unknown as GraphicsLike, 270, 855, -Math.PI * 0.5, f % 6, 'delayed_mortar', 0.8, true, true, 1);
        drawTurretBarrelProfile(fast.gfx as unknown as GraphicsLike, 270, 855, -Math.PI * 0.5, f % 4, 'rapid_stream', 0.8, true, true, 1);
      }
      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(sortSpy).not.toHaveBeenCalled();
    } finally {
      filterSpy.mockRestore();
      mapSpy.mockRestore();
      sliceSpy.mockRestore();
      sortSpy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Clutch Defense-Line Proximity Chevrons (u >= 0.60, Critical & Boss)
// ---------------------------------------------------------------------------

describe('M5-4 Part 2: Higher-Contrast Clutch Defense-Line Proximity Chevrons', () => {
  it('escalates clutch (u >= 0.60, critical & Boss) chevrons to taller, bolder dark-backed wings + enclosed apex caps rising clearly above the hazard bar without violating clipping', () => {
    const measureLane = (urgency: number, isBoss: boolean, timeMs: number) => {
      const state = createDefenseLineThreatScratch();
      state.count = 1;
      state.maxUrgency = urgency;
      state.hasBossThreat = isBoss;
      state.slots[0]!.x = 270;
      state.slots[0]!.halfWidth = isBoss ? 65 : 32;
      state.slots[0]!.urgency = urgency;
      state.slots[0]!.isBoss = isBoss;

      const wg = new WebGLSpy();
      const c2d = new Canvas2DSpy();
      drawDefenseLineProximityCue(wg, state, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1.0, timeMs);
      drawDefenseLineProximityCue(
        c2d as unknown as DefenseLineGraphicsLike,
        state,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        true,
        1.0,
        timeMs,
      );

      expect(wg.strokePathCalls).toBe(0);
      expect(wg.rects.length).toBe(c2d.rects.length);
      for (let i = 0; i < wg.rects.length; i += 1) {
        expect(wg.rects[i]!.x).toBeCloseTo(c2d.rects[i]!.x, 6);
        expect(wg.rects[i]!.y).toBeCloseTo(c2d.rects[i]!.y, 6);
        expect(wg.rects[i]!.w).toBeCloseTo(c2d.rects[i]!.w, 6);
        expect(wg.rects[i]!.h).toBeCloseTo(c2d.rects[i]!.h, 6);
        expect(wg.rects[i]!.color).toBe(c2d.rects[i]!.color);
        expect(wg.rects[i]!.alpha).toBeCloseTo(c2d.rects[i]!.alpha, 6);
      }

      const maxChevY = DEFENSE_LINE_Y - DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX;
      const bkTris = wg.triangles.filter((t) => t.color === DEFENSE_LINE_BACKING_HEX);
      const fgTris = wg.triangles.filter((t) => t.color !== DEFENSE_LINE_BACKING_HEX);
      let minY = Infinity;
      let maxY = -Infinity;
      for (const t of wg.triangles) {
        for (const y of [t.y0, t.y1, t.y2]) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          expect(y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
          expect(y).toBeGreaterThanOrEqual(DEFENSE_LINE_Y - 30 - 1e-6);
          expect(y).toBeLessThanOrEqual(maxChevY + 1e-6);
        }
      }

      // Apex cap rects are foreground rects strictly above rail (y + h <= maxChevY, w <= 6)
      const apexCaps = wg.rects.filter(
        (r) => r.color !== DEFENSE_LINE_BACKING_HEX && r.y + r.h <= maxChevY + 1e-6 && r.w <= 6,
      );
      // Every apex cap corner sits strictly inside the union of dark 0x0d1015 backing chevron triangles
      for (const cap of apexCaps) {
        expect(cap.y).toBeGreaterThanOrEqual(DEFENSE_LINE_Y - 12 - 1e-6);
        expect(cap.y + cap.h).toBeLessThanOrEqual(maxChevY + 1e-6);
        for (const [px, py] of [
          [cap.x, cap.y],
          [cap.x + cap.w, cap.y],
          [cap.x, cap.y + cap.h],
          [cap.x + cap.w, cap.y + cap.h],
        ] as const) {
          expect(
            bkTris.some((bt) => pointInTri(px, py, bt)),
            `apex cap corner (${px.toFixed(2)}, ${py.toFixed(2)}) covered by 0x0d1015 backing`,
          ).toBe(true);
        }
      }

      // Canvas2D parity: every Canvas2D clutch apex cap corner sits strictly inside the butt-capped 0x0d1015 backing V-strokes
      const c2dApexCaps = c2d.rects.filter(
        (r) => r.color !== DEFENSE_LINE_BACKING_HEX && r.y + r.h <= maxChevY + 1e-6 && r.w <= 6,
      );
      const c2dBkStrokes = c2d.strokes.filter(
        (s) => s.color === DEFENSE_LINE_BACKING_HEX && s.points.length === 2,
      );
      const firstC2dFgStrokeOrder =
        c2d.strokes.find((s) => s.color !== DEFENSE_LINE_BACKING_HEX)?.order ?? Infinity;
      const pointInButtStroke = (px: number, py: number, s: RecordedStroke): boolean => {
        const [x0, y0] = s.points[0]!;
        const [x1, y1] = s.points[1]!;
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (!(len > 1e-6)) return false;
        const along = ((px - x0) * dx + (py - y0) * dy) / len;
        const perp = Math.abs((px - x0) * dy - (py - y0) * dx) / len;
        return along > 0.1 && along < len - 0.1 && perp < s.width * 0.5 - 0.1;
      };
      expect(c2dApexCaps.length).toBe(apexCaps.length);
      for (const cap of c2dApexCaps) {
        for (const [px, py] of [
          [cap.x, cap.y],
          [cap.x + cap.w, cap.y],
          [cap.x, cap.y + cap.h],
          [cap.x + cap.w, cap.y + cap.h],
        ] as const) {
          expect(
            c2dBkStrokes.some(
              (s) => s.order < firstC2dFgStrokeOrder && s.order < cap.order && pointInButtStroke(px, py, s),
            ),
            `Canvas2D apex cap corner (${px.toFixed(2)},${py.toFixed(2)}) covered by butt-capped 0x0d1015 backing V-strokes`,
          ).toBe(true);
        }
      }

      const fgStrokeWidth = c2d.strokes.find((s) => s.color !== DEFENSE_LINE_BACKING_HEX)?.width ?? 0;
      const bkStrokeWidth = c2d.strokes.find((s) => s.color === DEFENSE_LINE_BACKING_HEX)?.width ?? 0;
      return { minY, maxY, height: maxY - minY, fgStrokeWidth, bkStrokeWidth, apexCapCount: apexCaps.length, fgTriCount: fgTris.length };
    };

    const peakMs = (1000 / DEFENSE_PROXIMITY_PULSE_HZ) * 0.25;
    const low = measureLane(0.3, false, peakMs);
    const clutch60 = measureLane(DEFENSE_LINE_CLUTCH_URGENCY, false, peakMs);
    const imminent = measureLane(1.0, false, peakMs);
    const boss = measureLane(0.8, true, peakMs);

    // Low urgency has 0 apex caps; clutch (u >= 0.60), imminent & Boss emit 1 apex cap per chevron
    expect(low.apexCapCount).toBe(0);
    expect(clutch60.apexCapCount).toBeGreaterThanOrEqual(2);
    expect(imminent.apexCapCount).toBeGreaterThanOrEqual(2);
    expect(boss.apexCapCount).toBe(3);

    // Clutch chevrons rise noticeably higher above the y=814 hazard bar and have bolder dark-backed wings
    expect(clutch60.minY).toBeLessThan(low.minY - 3.5);
    expect(imminent.minY).toBeLessThan(clutch60.minY - 2.0);
    expect(boss.minY).toBeLessThan(low.minY - 6.0);
    expect(clutch60.bkStrokeWidth).toBeGreaterThan(low.bkStrokeWidth + 1.0);
    expect(boss.bkStrokeWidth).toBeGreaterThan(low.bkStrokeWidth + 2.0);
    expect(clutch60.fgStrokeWidth).toBeGreaterThan(low.fgStrokeWidth + 0.5);
  });

  it('clears WCAG 1.4.11 float & 8-bit contrast, strict 8-tier [B] Flash monotonicity, and Flash-OFF time invariance for clutch apex caps', () => {
    const steadyRgb = unpackHex(DEFENSE_LINE_APEX_CAP_STEADY_HEX);
    const flashRgb = unpackHex(DEFENSE_LINE_APEX_CAP_FLASH_HEX);
    for (let ch = 0; ch < 3; ch += 1) {
      expect(flashRgb[ch]!).toBeGreaterThanOrEqual(steadyRgb[ch]!);
    }

    const state = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      state,
      [{ x: 270, y: 745, radius: 44, hp: 1000, isBoss: true, entranceComplete: true }],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );

    const periodMs = 1000 / DEFENSE_PROXIMITY_PULSE_HZ;
    const peakMs = periodMs * 0.25;
    const maxChevY = DEFENSE_LINE_Y - DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX;
    const toneScratch = createDefenseLineCueToneScratch();
    const bkRgb = unpackHex(DEFENSE_LINE_BACKING_HEX);
    const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);

    let prevLumF = -1;
    let prevLum8 = -1;
    for (const tier of FLASH_TIERS_8) {
      const wg = new WebGLSpy();
      drawDefenseLineProximityCue(
        wg,
        state,
        ROAD_LEFT,
        ROAD_RIGHT,
        TOP_ENGAGE_Y,
        DEFENSE_LINE_Y,
        tier.flashVisible,
        tier.flashIntensity,
        peakMs,
      );
      const tone = fillDefenseLineCueTone(
        toneScratch,
        state.slots[0]!.urgency,
        true,
        tier.flashVisible,
        tier.flashIntensity,
        peakMs,
      );
      const cap = wg.rects.find(
        (r) => r.color !== DEFENSE_LINE_BACKING_HEX && r.y + r.h <= maxChevY + 1e-6 && r.w <= 6,
      );
      expect(cap, `apex cap present at ${tier.label}`).toBeDefined();
      expect(cap!.alpha).toBeCloseTo(tone.fgAlpha, 6);

      const effBgF = blendFloat(bkRgb, tone.backingAlpha, hazardRgb);
      const effBg8 = blend8Bit(bkRgb, tone.backingAlpha, hazardRgb);
      const capRgb = unpackHex(cap!.color);
      const outF = blendFloat(capRgb, cap!.alpha, effBgF);
      const out8 = blend8Bit(capRgb, cap!.alpha, effBg8);
      const lumF = rgbLum(outF);
      const lum8 = rgbLum(out8);
      expect(contrastRatio(lumF, rgbLum(effBgF)), `backed float CR @${tier.label}`).toBeGreaterThanOrEqual(10.0);
      expect(contrastRatio(lum8, rgbLum(effBg8)), `backed 8-bit CR @${tier.label}`).toBeGreaterThanOrEqual(10.0);
      for (const bareBg of [0x0d1015, 0x25282f, 0x333845, 0x685434] as const) {
        const bgRgbBare = unpackHex(bareBg);
        const bareF = contrastRatio(rgbLum(blendFloat(capRgb, cap!.alpha, bgRgbBare)), rgbLum(bgRgbBare));
        const bare8 = contrastRatio(rgbLum(blend8Bit(capRgb, cap!.alpha, bgRgbBare)), rgbLum(bgRgbBare));
        expect(bareF, `bare float CR @${tier.label} over 0x${bareBg.toString(16)}`).toBeGreaterThanOrEqual(4.5);
        expect(bare8, `bare 8-bit CR @${tier.label} over 0x${bareBg.toString(16)}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(lumF, `8-tier float mono @${tier.label}`).toBeGreaterThanOrEqual(prevLumF - 1e-12);
      expect(lum8, `8-tier 8-bit mono @${tier.label}`).toBeGreaterThanOrEqual(prevLum8 - 1e-12);
      prevLumF = lumF;
      prevLum8 = lum8;
    }

    // Flash-OFF time invariance across timestamps
    const refOff = new WebGLSpy();
    drawDefenseLineProximityCue(refOff, state, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, false, 1, 0);
    for (const t of [166, 333, 500, 1234] as const) {
      const cmp = new WebGLSpy();
      drawDefenseLineProximityCue(cmp, state, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, false, 1, t);
      expect(cmp.rects).toEqual(refOff.rects);
      expect(cmp.triangles).toEqual(refOff.triangles);
    }
  });

  it('routes 100% of clutch & Boss chevron arms via tryFillQuadFastBatch at both trough and peak bob with 0 fallback fillTriangle, preserves Float32/65536 guards, and handles null/partial Graphics safely', () => {
    const state = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      state,
      [
        { x: 110, y: 780, radius: 16, hp: 50, isBoss: false }, // u = 0.83 clutch
        { x: 270, y: 760, radius: 44, hp: 1000, isBoss: true, entranceComplete: true }, // Boss u = 0.89
        { x: 430, y: 798, radius: 16, hp: 50, isBoss: false }, // u = 1.00 imminent
      ],
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(state.count).toBe(3);

    const periodMs = 1000 / DEFENSE_PROXIMITY_PULSE_HZ;
    for (const [label, timeMs] of [
      ['trough', periodMs * 0.75],
      ['peak-bob', periodMs * 0.25],
    ] as const) {
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);

      resetDirectFastTelemetry();
      drawDefenseLineProximityCue(fast.gfx, state, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1.0, timeMs);
      const fastTel = { ...directFastTelemetry };
      const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;

      resetDirectFastTelemetry();
      drawDefenseLineProximityCue(ref.gfx, state, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, true, 1.0, timeMs);
      const refStats = getFastWebGLGraphicsBatchStats(ref.gfx)!;

      expect(fastStats.hasLegacySeg, `${label}: 0 SEG_LEGACY`).toBe(false);
      expect(fastStats.legacyCmdCount, `${label}: 0 legacy cmds`).toBe(0);
      expect(fast.counters.strokePathCalls, `${label}: 0 WebGL strokePath`).toBe(0);
      // Every chevron triangle routes directly via tryFillQuadFastBatch (0 fallback fillTriangle!)
      expect(fastTel.quadTris, `${label}: 100% chevron tris direct`).toBe(ref.counters.fillTriangleFallbackCalls);
      expect(fastTel.quadHits, `${label}: >= 28 quadHits (7 chevrons * 2 arms * 2 passes)`).toBeGreaterThanOrEqual(28);
      expect(fastStats.triCount).toBe(refStats.triCount);
      expect(fast.counters.fillStyleCalls).toBe(ref.counters.fillStyleCalls);
      const fastBuf = fast.render();
      const refBuf = ref.render();
      expect(Array.from(fastBuf.f32)).toEqual(Array.from(refBuf.f32));
      expect(Array.from(fastBuf.u32)).toEqual(Array.from(refBuf.u32));
    }

    // >65536 coordinate guard & null/partial Graphics safety
    const high = createFastBatchHarness(false);
    drawDefenseLineProximityCue(high.gfx, state, 70_000, 70_440, 70_074, 70_820, true, 1, 166);
    const highStats = getFastWebGLGraphicsBatchStats(high.gfx)!;
    expect(highStats.hasLegacySeg).toBe(false);
    expect(highStats.triCount).toBe(0);
    expect(high.counters.fillStyleCalls).toBe(0);

    for (const badG of [null, undefined, {}, { fillStyle: () => {} }, { fillStyle: () => {}, fillRect: () => {} }] as const) {
      expect(() =>
        drawDefenseLineProximityCue(
          badG as unknown as DefenseLineGraphicsLike,
          state,
          ROAD_LEFT,
          ROAD_RIGHT,
          TOP_ENGAGE_Y,
          DEFENSE_LINE_Y,
          true,
          1,
          166,
        ),
      ).not.toThrow();
    }
  });
});
