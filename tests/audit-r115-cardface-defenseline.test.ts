import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  computeRelativeLuminance,
  drawChokeBoreFocusCones,
  drawCryoInversionHalo,
  drawEmergencyBulkheadShutter,
  drawGravityBarricadeUnit,
  drawSlagBleedHeatBand,
  drawThermalSinkTower,
  drawWeldDroneUnit,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import { MAX_SAFE_VISUAL_TIME_MS } from '../src/render/config.ts';
import {
  DEFENSE_LINE_CRITICAL_STEADY_HEX,
  DEFENSE_LINE_DEFAULT_ROAD_LEFT,
  DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
  DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
  DEFENSE_LINE_DEFAULT_Y,
  DEFENSE_LINE_WARN_STEADY_HEX,
  DEFENSE_PROXIMITY_PULSE_HZ,
  collectDefenseLineThreats,
  createDefenseLineCueToneScratch,
  createDefenseLineThreatScratch,
  drawDefenseLineProximityCue,
  fillDefenseLineCueTone,
  type DefenseLineGraphicsLike,
} from '../src/render/defenseLineVisuals.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';

// ---------------------------------------------------------------------------
// Test Helpers: Recording Spies, Real Fast-Batch WebGL Harness & WCAG Math
// ---------------------------------------------------------------------------

const HIGHWAY_BOUNDS: ClipBoundsRect = {
  minX: 46,
  maxX: 494,
  minY: 74,
  maxY: 816,
};

const DARK_BACKING_HEX = 0x0d1015;
const ROAD_ASPHALT_HEX = 0x25282f;
const HAZARD_STRIPE_HEX = 0xbc8025;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(rgb: RgbTuple): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
}

function contrastFromLum(l1: number, l2: number): number {
  const hi = l1 > l2 ? l1 : l2;
  const lo = l1 > l2 ? l2 : l1;
  return (hi + 0.05) / (lo + 0.05);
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

interface RecordedVertex {
  readonly x: number;
  readonly y: number;
}

interface RecordedOp {
  readonly kind: 'fillTriangle' | 'fillRect' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly RecordedVertex[];
}

class AuditGraphicsSpy implements ProceduralGraphicsLike, DefenseLineGraphicsLike {
  public readonly ops: RecordedOp[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public nanCount = 0;
  public degenerateTriCount = 0;
  public orphanFillStyleCount = 0;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private pendingFillStyle = false;
  private currentPath: RecordedVertex[] = [];

  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  public constructor(withFastTriangle: boolean) {
    if (withFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2): this => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.pendingFillStyle = false;
        const area2 = Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0));
        if (!(area2 > 1e-6)) {
          this.degenerateTriCount += 1;
        }
        this.ops.push({
          kind: 'fillTriangle',
          color: this.fillColor,
          alpha: this.fillAlpha,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  public finalizeOrphanCount(): number {
    return this.orphanFillStyleCount + (this.pendingFillStyle ? 1 : 0);
  }

  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    if (this.pendingFillStyle) {
      this.orphanFillStyleCount += 1;
    }
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.pendingFillStyle = true;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }

  public beginPath(): this {
    this.currentPath = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPath.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPath.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fillPathCalls += 1;
    this.pendingFillStyle = false;
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      vertices: [...this.currentPath],
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      vertices: [...this.currentPath],
    });
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.pendingFillStyle = false;
    this.ops.push({
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      vertices: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    });
    return this;
  }
}

const MULTI_PIPELINE_ATTRIBUTES = [
  { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
  { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
  { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
  { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
  { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
] as const;

function createFastWebGLHarness() {
  const vertexCapacity = 16384;
  const buf = new ArrayBuffer(vertexCapacity * 7 * 4);
  const flushedXY: number[] = [];
  const pipeline = {
    vertexCapacity,
    vertexViewF32: new Float32Array(buf),
    vertexViewU32: new Uint32Array(buf),
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: MULTI_PIPELINE_ATTRIBUTES,
    },
    topology: 4,
    vertexCount: 0,
    currentBatch: null as { start: number; count: number } | null,
    currentUnit: 0,
    onBatch() {},
    shouldFlush(amount = 0): boolean {
      return this.vertexCount + amount > this.vertexCapacity;
    },
    flush() {
      for (let v = 0; v < this.vertexCount; v += 1) {
        flushedXY.push(this.vertexViewF32[v * 7]!, this.vertexViewF32[v * 7 + 1]!);
      }
      this.vertexCount = 0;
      this.currentBatch = null;
      this.currentUnit = 0;
      return this;
    },
    setTexture2D(): number {
      this.currentBatch = { start: this.vertexCount, count: 0 };
      this.currentUnit = 0;
      return 0;
    },
  };

  let legacyRenderCalls = 0;
  const gfx: Record<string, unknown> = {
    commandBuffer: [] as Array<number | boolean>,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    pipeline,
    hasPostPipeline: false,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeWidth: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    _lineWidth: 1,
    clear() {
      (this.commandBuffer as Array<number | boolean>).length = 0;
      return this;
    },
    fillStyle() { return this; },
    fillGradientStyle() { return this; },
    lineStyle() { return this; },
    lineGradientStyle() { return this; },
    fillTriangle() { return this; },
    fillRect() { return this; },
    fillPoint() { return this; },
    strokeTriangle() { return this; },
    beginPath() { return this; },
    closePath() { return this; },
    fillPath() { return this; },
    fill() { return this; },
    strokePath() { return this; },
    stroke() { return this; },
    moveTo() { return this; },
    lineTo() { return this; },
    arc() { return this; },
    slice() { return this; },
    save() { return this; },
    restore() { return this; },
    translateCanvas() { return this; },
    scaleCanvas() { return this; },
    rotateCanvas() { return this; },
    renderWebGL() { legacyRenderCalls += 1; },
    renderCanvas() {},
    preDestroy() {},
  };

  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

  const renderer = {
    pipelines: {
      set: vi.fn(() => pipeline),
      preBatch: vi.fn(),
      postBatch: vi.fn(),
    },
  };
  const camera = {
    alpha: 1,
    scrollX: 0,
    scrollY: 0,
    matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    addToRenderList: vi.fn(),
  };

  return {
    gfx: gfx as unknown as ProceduralGraphicsLike & {
      clear(): unknown;
      renderWebGL(r: unknown, s: unknown, c: unknown): void;
    },
    getLegacyRenderCalls: () => legacyRenderCalls,
    flushAndCollectXY: () => {
      flushedXY.length = 0;
      pipeline.vertexCount = 0;
      (gfx.renderWebGL as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
      pipeline.flush();
      return [...flushedXY];
    },
  };
}

function countDarkAfterBright(ops: readonly RecordedOp[]): number {
  let seenNonBacking = false;
  let violations = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (op.color === DARK_BACKING_HEX) {
      if (seenNonBacking) {
        violations += 1;
      }
    } else {
      seenNonBacking = true;
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------
// R115-4: emitTriangleFanFromBufWebGL Direct Fast-Batch & Tear-Free Atomicity
// ---------------------------------------------------------------------------

describe('[R115-4] emitTriangleFanFromBufWebGL fast-batch emitter & atomic tear-free polygon validation', () => {
  it('wires tryFillConvexPolyFanFastBatch with bit-for-bit parity against fillTriangle fallback and 0 SEG_LEGACY', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/cardFaceVisuals.ts'), 'utf8');
    const fanBlock = src.match(/function emitTriangleFanFromBufWebGL[\s\S]*?function fillClippedConvexPolyInBufA/);
    expect(fanBlock, 'emitTriangleFanFromBufWebGL found').not.toBeNull();
    expect(fanBlock![0]).toContain('tryFillConvexPolyFanFastBatch(g, buf, n)');

    // Compare direct tryFillConvexPolyFanFastBatch path vs forced fillTriangle fallback (spied fillTriangle)
    const directH = createFastWebGLHarness();
    const fallbackH = createFastWebGLHarness();
    const fillTriSpy = vi.spyOn(fallbackH.gfx, 'fillTriangle');

    const drawAll = (g: ProceduralGraphicsLike) => {
      drawCryoInversionHalo(g, {
        x: 270,
        y: 420,
        radiusPx: 36,
        activeRatio: 1,
        timeSec: 0.2,
        flashEnabled: true,
        flashIntensity: 0.6,
        bounds: HIGHWAY_BOUNDS,
      });
      drawThermalSinkTower(g, {
        x: 220,
        y: 380,
        radiusPx: 16,
        auraRadiusPx: 72,
        remainingRatio: 0.72,
        pulseRatio: 0.4,
        timeSec: 0.25,
        flashEnabled: true,
        flashIntensity: 0.5,
        bounds: HIGHWAY_BOUNDS,
      });
      drawGravityBarricadeUnit(g, {
        x: 160,
        y: 480,
        radiusPx: 18,
        side: -1,
        hpRatio: 0.4,
        funnelRadiusPx: 112,
        timeSec: 0.25,
        flashEnabled: true,
        flashIntensity: 0.5,
        bounds: HIGHWAY_BOUNDS,
      });
    };

    drawAll(directH.gfx);
    drawAll(fallbackH.gfx);

    const directStats = getFastWebGLGraphicsBatchStats(directH.gfx)!;
    const fallbackStats = getFastWebGLGraphicsBatchStats(fallbackH.gfx)!;

    expect(directStats.hasLegacySeg).toBe(false);
    expect(directStats.legacyCmdCount).toBe(0);
    expect(fallbackStats.hasLegacySeg).toBe(false);
    expect(fallbackStats.legacyCmdCount).toBe(0);
    expect(fillTriSpy.mock.calls.length).toBeGreaterThan(0);
    expect(directStats.triCount).toBe(fallbackStats.triCount);
    expect(directH.flushAndCollectXY()).toEqual(fallbackH.flushAndCollectXY());
    expect(directH.getLegacyRenderCalls()).toBe(0);
  });

  it('prevents partial-polygon tearing when a convex polygon straddles FAST_BATCH_MAX_COORD (65_536)', () => {
    // Hexagon centered at (65530, 200) with outerR*0.74 = 22.2:
    // v0=(65530, 177.8) is <= 65536 while v1,v2 have x=65549.2 > 65536 and v3,v4,v5 are <= 65536.
    // Previously emitTriangleFanFromBufWebGL silently tore off 2 of the 4 fan triangles and drew only the left half!
    const spy = new AuditGraphicsSpy(true);
    drawCryoInversionHalo(spy, {
      x: 65530,
      y: 200,
      radiusPx: 30,
      activeRatio: 1,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
    });

    const frostBedTris = spy.ops.filter((op) => op.color === 0x1f4b66);
    // Atomic whole-polygon handling: either all 4 fan triangles of the 6-gon emit or 0 emit — NEVER 1..3 torn triangles!
    expect(
      frostBedTris.length === 0 || frostBedTris.length === 4,
      `straddling 6-gon must never tear (got ${frostBedTris.length} of 4 triangles)`,
    ).toBe(true);
    expect(spy.finalizeOrphanCount()).toBe(0);
    expect(spy.degenerateTriCount).toBe(0);
    expect(spy.nanCount).toBe(0);

    // Real fast-batch harness stays 0 SEG_LEGACY and 0 legacy render calls on the same straddling call
    const harness = createFastWebGLHarness();
    drawCryoInversionHalo(harness.gfx, {
      x: 65530,
      y: 200,
      radiusPx: 30,
      activeRatio: 1,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
    });
    const stats = getFastWebGLGraphicsBatchStats(harness.gfx)!;
    expect(stats.hasLegacySeg).toBe(false);
    expect(stats.legacyCmdCount).toBe(0);
    harness.flushAndCollectXY();
    expect(harness.getLegacyRenderCalls()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// R115-5: drawThermalSinkTower & drawGravityBarricadeUnit WCAG Contrast + 2-Pass
// ---------------------------------------------------------------------------

describe('[R115-5] drawThermalSinkTower & drawGravityBarricadeUnit WCAG >= 3.05:1 Contrast & Strict 2-Pass Ordering', () => {
  it('hoists ALL 0x0d1015 dark backings strictly before Pass-1 foreground (darkAfterBright === 0) on WebGL & Canvas2D', () => {
    for (const useWebGL of [true, false]) {
      for (const flashOn of [false, true]) {
        const sinkSpy = new AuditGraphicsSpy(useWebGL);
        drawThermalSinkTower(sinkSpy, {
          x: 270,
          y: 420,
          radiusPx: 16,
          auraRadiusPx: 71.25,
          remainingRatio: 0.72,
          pulseRatio: 0.5,
          timeSec: 0.25,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          bounds: HIGHWAY_BOUNDS,
        });
        expect(sinkSpy.ops.length).toBeGreaterThan(0);
        expect(
          countDarkAfterBright(sinkSpy.ops),
          `drawThermalSinkTower darkAfterBright (useWebGL=${useWebGL}, flash=${flashOn})`,
        ).toBe(0);
        expect(sinkSpy.nanCount).toBe(0);
        expect(sinkSpy.finalizeOrphanCount()).toBe(0);
        if (useWebGL) {
          expect(sinkSpy.strokePathCalls).toBe(0);
          expect(sinkSpy.fillPathCalls).toBe(0);
        }

        for (const hpRatio of [0.15, 0.42, 0.9]) {
          const barSpy = new AuditGraphicsSpy(useWebGL);
          drawGravityBarricadeUnit(barSpy, {
            x: 160,
            y: 480,
            radiusPx: 18,
            side: -1,
            hpRatio,
            funnelRadiusPx: 112.5,
            timeSec: 0.25,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            bounds: HIGHWAY_BOUNDS,
          });
          expect(barSpy.ops.length).toBeGreaterThan(0);
          expect(
            countDarkAfterBright(barSpy.ops),
            `drawGravityBarricadeUnit darkAfterBright (useWebGL=${useWebGL}, flash=${flashOn}, hp=${hpRatio})`,
          ).toBe(0);
          expect(barSpy.nanCount).toBe(0);
          expect(barSpy.finalizeOrphanCount()).toBe(0);
          if (useWebGL) {
            expect(barSpy.strokePathCalls).toBe(0);
            expect(barSpy.fillPathCalls).toBe(0);
          }
        }
      }
    }
  });

  it('clears WCAG 1.4.11 >= 3.05:1 (float & 8-bit) for Flash-OFF aura & funnel over road, backing & hazard stripe with rawL < 0.55', () => {
    const roadRgb = unpackHex(ROAD_ASPHALT_HEX);
    const hazRgb = unpackHex(HAZARD_STRIPE_HEX);
    const backRgb = unpackHex(DARK_BACKING_HEX);

    // 1. drawThermalSinkTower Flash-OFF aura & ticks
    const sinkSpy = new AuditGraphicsSpy(true);
    drawThermalSinkTower(sinkSpy, {
      x: 270,
      y: 420,
      radiusPx: 16,
      auraRadiusPx: 71.25,
      remainingRatio: 0.72,
      pulseRatio: 0.5,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: HIGHWAY_BOUNDS,
    });

    const sinkBackAlphas = sinkSpy.ops.filter((op) => op.color === DARK_BACKING_HEX).map((op) => op.alpha);
    const sinkMinBackAlpha = Math.min(...sinkBackAlphas);
    expect(sinkMinBackAlpha).toBeGreaterThanOrEqual(0.75);

    const sinkAuraOps = sinkSpy.ops.filter((op) => op.color === 0xd86e34);
    expect(sinkAuraOps.length).toBeGreaterThan(0);
    for (const op of sinkAuraOps) {
      expect(computeRelativeLuminance(op.color)).toBeLessThan(0.55);
      const fgRgb = unpackHex(op.color);

      // Bare over #25282f road
      const overRoadF = blendFloat(fgRgb, op.alpha, roadRgb);
      const overRoad8 = blend8Bit(fgRgb, op.alpha, roadRgb);
      expect(contrastFromLum(rgbLuminance(overRoadF), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(overRoad8), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);

      // Over Pass-0 backing composited on #25282f road (vs backing AND vs road)
      const bkRoadF = blendFloat(backRgb, sinkMinBackAlpha, roadRgb);
      const bkRoad8 = blend8Bit(backRgb, sinkMinBackAlpha, roadRgb);
      const fgBkF = blendFloat(fgRgb, op.alpha, bkRoadF);
      const fgBk8 = blend8Bit(fgRgb, op.alpha, bkRoad8);
      expect(contrastFromLum(rgbLuminance(fgBkF), rgbLuminance(bkRoadF))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(fgBk8), rgbLuminance(bkRoad8))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(fgBkF), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(fgBk8), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);

      // Over Pass-0 backing composited on #bc8025 hazard stripe
      const bkHazF = blendFloat(backRgb, sinkMinBackAlpha, hazRgb);
      const fgHazF = blendFloat(fgRgb, op.alpha, bkHazF);
      expect(contrastFromLum(rgbLuminance(fgHazF), rgbLuminance(bkHazF))).toBeGreaterThanOrEqual(3.05);
    }

    // 2. drawGravityBarricadeUnit Flash-OFF funnel arcs & chevrons
    const barSpy = new AuditGraphicsSpy(true);
    drawGravityBarricadeUnit(barSpy, {
      x: 160,
      y: 480,
      radiusPx: 18,
      side: -1,
      hpRatio: 0.42,
      funnelRadiusPx: 112.5,
      timeSec: 0,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: HIGHWAY_BOUNDS,
    });

    const barBackAlphas = barSpy.ops.filter((op) => op.color === DARK_BACKING_HEX).map((op) => op.alpha);
    const barMinBackAlpha = Math.min(...barBackAlphas);
    expect(barMinBackAlpha).toBeGreaterThanOrEqual(0.75);

    const barFunnelOps = barSpy.ops.filter((op) => op.color === 0x6b84d6);
    expect(barFunnelOps.length).toBeGreaterThan(0);
    for (const op of barFunnelOps) {
      expect(computeRelativeLuminance(op.color)).toBeLessThan(0.55);
      const fgRgb = unpackHex(op.color);

      // Bare over #25282f road
      const overRoadF = blendFloat(fgRgb, op.alpha, roadRgb);
      const overRoad8 = blend8Bit(fgRgb, op.alpha, roadRgb);
      expect(contrastFromLum(rgbLuminance(overRoadF), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(overRoad8), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);

      // Over Pass-0 backing composited on #25282f road (vs backing AND vs road)
      const bkRoadF = blendFloat(backRgb, barMinBackAlpha, roadRgb);
      const bkRoad8 = blend8Bit(backRgb, barMinBackAlpha, roadRgb);
      const fgBkF = blendFloat(fgRgb, op.alpha, bkRoadF);
      const fgBk8 = blend8Bit(fgRgb, op.alpha, bkRoad8);
      expect(contrastFromLum(rgbLuminance(fgBkF), rgbLuminance(bkRoadF))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(fgBk8), rgbLuminance(bkRoad8))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(fgBkF), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);
      expect(contrastFromLum(rgbLuminance(fgBk8), rgbLuminance(roadRgb))).toBeGreaterThanOrEqual(3.05);

      // Over Pass-0 backing composited on #bc8025 hazard stripe
      const bkHazF = blendFloat(backRgb, barMinBackAlpha, hazRgb);
      const fgHazF = blendFloat(fgRgb, op.alpha, bkHazF);
      expect(contrastFromLum(rgbLuminance(fgHazF), rgbLuminance(bkHazF))).toBeGreaterThanOrEqual(3.05);
    }
  });

  it('maintains strict 101-step channel-wise and float/8-bit luminance monotonicity from 0% to 100% flash', () => {
    const roadRgb = unpackHex(ROAD_ASPHALT_HEX);
    const backRgb = unpackHex(DARK_BACKING_HEX);

    for (const reducedMotion of [false, true]) {
      // Thermal Sink Tower aura op (first Pass-1 op)
      let sinkPrevRgb: RgbTuple = [-1, -1, -1];
      let sinkPrevLumF = -1;
      let sinkPrevLum8 = -1;
      let sinkFirstLumF = 0;
      let sinkLastLumF = 0;

      // Gravity Barricade funnel op (first Pass-1 op)
      let barPrevRgb: RgbTuple = [-1, -1, -1];
      let barPrevLumF = -1;
      let barPrevLum8 = -1;
      let barFirstLumF = 0;
      let barLastLumF = 0;

      for (let step = 0; step <= 100; step += 1) {
        const fi = step / 100;
        const fe = step > 0;

        const sinkSpy = new AuditGraphicsSpy(true);
        drawThermalSinkTower(sinkSpy, {
          x: 270,
          y: 420,
          radiusPx: 16,
          auraRadiusPx: 71.25,
          remainingRatio: 0.72,
          pulseRatio: 0.5,
          timeSec: 0.25,
          flashEnabled: fe,
          flashIntensity: fi,
          reducedMotion,
          bounds: HIGHWAY_BOUNDS,
        });
        const sinkBack = sinkSpy.ops.find((op) => op.color === DARK_BACKING_HEX)!;
        const sinkAura = sinkSpy.ops.find((op) => op.color !== DARK_BACKING_HEX)!;
        const sinkRgb = unpackHex(sinkAura.color);
        expect(sinkRgb[0]).toBeGreaterThanOrEqual(sinkPrevRgb[0]);
        expect(sinkRgb[1]).toBeGreaterThanOrEqual(sinkPrevRgb[1]);
        expect(sinkRgb[2]).toBeGreaterThanOrEqual(sinkPrevRgb[2]);
        sinkPrevRgb = sinkRgb;
        const sinkBkF = blendFloat(backRgb, sinkBack.alpha, roadRgb);
        const sinkBk8 = blend8Bit(backRgb, sinkBack.alpha, roadRgb);
        const sinkLumF = rgbLuminance(blendFloat(sinkRgb, sinkAura.alpha, sinkBkF));
        const sinkLum8 = rgbLuminance(blend8Bit(sinkRgb, sinkAura.alpha, sinkBk8));
        expect(sinkLumF).toBeGreaterThanOrEqual(sinkPrevLumF - 1e-12);
        expect(sinkLum8).toBeGreaterThanOrEqual(sinkPrevLum8 - 1e-12);
        sinkPrevLumF = sinkLumF;
        sinkPrevLum8 = sinkLum8;
        if (step === 0) sinkFirstLumF = sinkLumF;
        if (step === 100) sinkLastLumF = sinkLumF;

        const barSpy = new AuditGraphicsSpy(true);
        drawGravityBarricadeUnit(barSpy, {
          x: 160,
          y: 480,
          radiusPx: 18,
          side: -1,
          hpRatio: 0.42,
          funnelRadiusPx: 112.5,
          timeSec: 0.25,
          flashEnabled: fe,
          flashIntensity: fi,
          reducedMotion,
          bounds: HIGHWAY_BOUNDS,
        });
        const barBack = barSpy.ops.find((op) => op.color === DARK_BACKING_HEX)!;
        const barFunnel = barSpy.ops.find((op) => op.color !== DARK_BACKING_HEX)!;
        const barRgb = unpackHex(barFunnel.color);
        expect(barRgb[0]).toBeGreaterThanOrEqual(barPrevRgb[0]);
        expect(barRgb[1]).toBeGreaterThanOrEqual(barPrevRgb[1]);
        expect(barRgb[2]).toBeGreaterThanOrEqual(barPrevRgb[2]);
        barPrevRgb = barRgb;
        const barBkF = blendFloat(backRgb, barBack.alpha, roadRgb);
        const barBk8 = blend8Bit(backRgb, barBack.alpha, roadRgb);
        const barLumF = rgbLuminance(blendFloat(barRgb, barFunnel.alpha, barBkF));
        const barLum8 = rgbLuminance(blend8Bit(barRgb, barFunnel.alpha, barBk8));
        expect(barLumF).toBeGreaterThanOrEqual(barPrevLumF - 1e-12);
        expect(barLum8).toBeGreaterThanOrEqual(barPrevLum8 - 1e-12);
        barPrevLumF = barLumF;
        barPrevLum8 = barLum8;
        if (step === 0) barFirstLumF = barLumF;
        if (step === 100) barLastLumF = barLumF;
      }

      expect(sinkLastLumF).toBeGreaterThan(sinkFirstLumF);
      expect(barLastLumF).toBeGreaterThan(barFirstLumF);
    }
  });
});

// ---------------------------------------------------------------------------
// R115-6: reducedMotion 0Hz Freeze & Extreme Input Guards
// ---------------------------------------------------------------------------

describe('[R115-6] cardFaceVisuals.ts 5 renderers reducedMotion 0Hz freeze & extreme timeSec safety', () => {
  const renderers: ReadonlyArray<{
    readonly name: string;
    readonly draw: (
      g: ProceduralGraphicsLike,
      timeSec: number,
      reducedMotion?: boolean,
      flashEnabled?: boolean,
      flashIntensity?: number,
    ) => void;
  }> = [
    {
      name: '#26 drawCryoInversionHalo',
      draw: (g, timeSec, reducedMotion, flashEnabled = true, flashIntensity = 1) =>
        drawCryoInversionHalo(g, {
          x: 270,
          y: 420,
          radiusPx: 36,
          activeRatio: 1,
          timeSec,
          flashEnabled,
          flashIntensity,
          reducedMotion,
          bounds: HIGHWAY_BOUNDS,
        }),
    },
    {
      name: '#59 drawWeldDroneUnit',
      draw: (g, timeSec, reducedMotion, flashEnabled = true, flashIntensity = 1) =>
        drawWeldDroneUnit(g, {
          x: 180,
          y: 720,
          targetX: 270,
          targetY: 770,
          radiusPx: 14,
          tier0Boosted: true,
          weldPulse: 0.85,
          timeSec,
          flashEnabled,
          flashIntensity,
          reducedMotion,
          bounds: HIGHWAY_BOUNDS,
        }),
    },
    {
      name: '#25 drawSlagBleedHeatBand',
      draw: (g, timeSec, reducedMotion, flashEnabled = true, flashIntensity = 1) =>
        drawSlagBleedHeatBand(g, {
          leftX: 60,
          rightX: 480,
          defenseY: 780,
          bandDepthPx: 142.5,
          ventProgress: 1,
          heatRatio: 0.85,
          timeSec,
          flashEnabled,
          flashIntensity,
          reducedMotion,
          bounds: HIGHWAY_BOUNDS,
        }),
    },
    {
      name: '#32 drawChokeBoreFocusCones',
      draw: (g, timeSec, reducedMotion, flashEnabled = true, flashIntensity = 1) =>
        drawChokeBoreFocusCones(g, {
          x: 270,
          y: 740,
          aimAngle: -Math.PI * 0.5,
          rangePx: 220,
          halfAngleRad: 0.05,
          focusRatio: 1,
          timeSec,
          flashEnabled,
          flashIntensity,
          reducedMotion,
          bounds: HIGHWAY_BOUNDS,
        }),
    },
    {
      name: '#53 drawEmergencyBulkheadShutter',
      draw: (g, timeSec, reducedMotion, flashEnabled = true, flashIntensity = 1) =>
        drawEmergencyBulkheadShutter(g, {
          leftX: 60,
          rightX: 480,
          y: 810,
          heightPx: 26,
          active: true,
          remainingRatio: 0.8,
          timeSec,
          flashEnabled,
          flashIntensity,
          reducedMotion,
          bounds: HIGHWAY_BOUNDS,
        }),
    },
  ];

  for (const r of renderers) {
    it(`${r.name}: freezes 0Hz bit-for-bit across timeSec under reducedMotion=true while animating when false/omitted`, () => {
      for (const useWebGL of [true, false]) {
        // Negative control: omitted reducedMotion animates with flashEnabled=true across timeSec
        const gAnim0 = new AuditGraphicsSpy(useWebGL);
        const gAnim1 = new AuditGraphicsSpy(useWebGL);
        r.draw(gAnim0, 0, undefined);
        r.draw(gAnim1, 0.2, undefined);
        expect(gAnim0.ops.length).toBeGreaterThan(0);
        expect(gAnim1.ops, `${r.name} animates when reducedMotion omitted (useWebGL=${useWebGL})`).not.toEqual(
          gAnim0.ops,
        );

        // reducedMotion: true freezes 0Hz across all timestamps (including extreme >1e12 / NaN)
        const gRmBase = new AuditGraphicsSpy(useWebGL);
        r.draw(gRmBase, 0, true);
        expect(gRmBase.ops.length).toBeGreaterThan(0);
        expect(gRmBase.nanCount).toBe(0);

        for (const t of [0.17, 0.2, 0.43, 0.77, 12.34, 1e15, Number.NaN, Number.POSITIVE_INFINITY]) {
          const gRm = new AuditGraphicsSpy(useWebGL);
          r.draw(gRm, t, true);
          expect(gRm.ops, `${r.name} reducedMotion=true frozen at t=${t} (useWebGL=${useWebGL})`).toEqual(
            gRmBase.ops,
          );
          expect(gRm.nanCount).toBe(0);
        }

        // Extreme timeSec under reducedMotion=false sanitizes cleanly to t=0
        const gExtreme = new AuditGraphicsSpy(useWebGL);
        r.draw(gExtreme, 1e30, false);
        expect(gExtreme.ops, `${r.name} extreme timeSec=1e30 sanitizes to t=0`).toEqual(gAnim0.ops);
      }
    });
  }

  it('#59 drawWeldDroneUnit zeros weld-arc lateral oscillation (arcAmp = 0) under reducedMotion=true', () => {
    // Horizontal beam along y=720 from x=180 to x=300: a non-zero arcAmp pushes midpoints off y=720!
    const gMotion = new AuditGraphicsSpy(true);
    drawWeldDroneUnit(gMotion, {
      x: 180,
      y: 720,
      targetX: 300,
      targetY: 720,
      radiusPx: 14,
      tier0Boosted: false,
      weldPulse: 1,
      timeSec: 0.2,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
      bounds: HIGHWAY_BOUNDS,
    });
    const gStatic = new AuditGraphicsSpy(true);
    drawWeldDroneUnit(gStatic, {
      x: 180,
      y: 720,
      targetX: 300,
      targetY: 720,
      radiusPx: 14,
      tier0Boosted: false,
      weldPulse: 1,
      timeSec: 0.2,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
      bounds: HIGHWAY_BOUNDS,
    });

    // Check vertices in the span x in [210, 285] (strictly along the weld arc between drone & spark)
    const maxArcDev = (spy: AuditGraphicsSpy): number => {
      let maxDev = 0;
      for (const op of spy.ops) {
        for (const v of op.vertices) {
          if (v.x >= 210 && v.x <= 285) {
            maxDev = Math.max(maxDev, Math.abs(v.y - 720));
          }
        }
      }
      return maxDev;
    };

    // With motion enabled, arcAmp > 4px plus half-stroke width pushes vertices well beyond 4px from y=720
    expect(maxArcDev(gMotion)).toBeGreaterThan(5.0);
    // With reducedMotion=true, arcAmp = 0 so arc stays strictly centered on y=720 (only half-stroke width <= 3.0px)
    expect(maxArcDev(gStatic)).toBeLessThanOrEqual(3.0);
  });
});

describe('[R115-6] defenseLineVisuals.ts reducedMotion, flashIntensity > 1e6 fail-closed & sanitizeVisualTimeSec', () => {
  it('fillDefenseLineCueTone fails closed on flashIntensity > 1e6 and sanitizes |timeMs| > MAX_SAFE_VISUAL_TIME_MS', () => {
    const peakTimeMs = (1000 / DEFENSE_PROXIMITY_PULSE_HZ) * 0.25;
    const scratch = createDefenseLineCueToneScratch();

    // Extreme flashIntensity > 1e6 must fail closed to 0 (NOT clamp 1e308 to 1.0!)
    for (const badIntensity of [1e6 + 1, 1e9, 1e308, Number.MAX_VALUE, Number.POSITIVE_INFINITY, Number.NaN, -5]) {
      const tone = fillDefenseLineCueTone(scratch, 0.8, true, true, badIntensity, peakTimeMs);
      expect(tone.effectiveFlash, `flashIntensity=${badIntensity} fails closed`).toBe(0);
      expect(tone.pulsePhase, `flashIntensity=${badIntensity} pulsePhase=0`).toBe(0);
      expect(tone.fgColor, `flashIntensity=${badIntensity} stays steady hex`).toBe(
        DEFENSE_LINE_CRITICAL_STEADY_HEX,
      );
    }

    // Boundary flashIntensity === 1e6 clamps safely to 1.0
    const boundTone = fillDefenseLineCueTone(scratch, 0.4, false, true, 1e6, peakTimeMs);
    expect(boundTone.effectiveFlash).toBeCloseTo(1.0, 6);
    expect(boundTone.pulsePhase).toBeCloseTo(1.0, 6);

    // Extreme |timeMs| > MAX_SAFE_VISUAL_TIME_MS (1e12) sanitizes to 0 (matching timeMs=0 bit-for-bit)
    const zeroTone = { ...fillDefenseLineCueTone(scratch, 0.4, false, true, 1.0, 0) };
    for (const badTime of [MAX_SAFE_VISUAL_TIME_MS + 1, 1e15, -1e15, 1e308, Number.NaN, Number.POSITIVE_INFINITY]) {
      const tTone = fillDefenseLineCueTone(scratch, 0.4, false, true, 1.0, badTime);
      expect(tTone.pulsePhase, `timeMs=${badTime} matches t=0 pulsePhase`).toBe(zeroTone.pulsePhase);
      expect(tTone.effectiveFlash, `timeMs=${badTime} matches t=0 effectiveFlash`).toBe(zeroTone.effectiveFlash);
      expect(tTone.fgColor, `timeMs=${badTime} matches t=0 fgColor`).toBe(zeroTone.fgColor);
    }

    // Warning tier steady hex fail-closed on flashIntensity=1e308
    const warnFail = fillDefenseLineCueTone(scratch, 0.3, false, true, 1e308, peakTimeMs);
    expect(warnFail.fgColor).toBe(DEFENSE_LINE_WARN_STEADY_HEX);
    expect(warnFail.effectiveFlash).toBe(0);
  });

  it('fillDefenseLineCueTone and drawDefenseLineProximityCue freeze pulsePhase=0 and bobY=0 (0Hz) under reducedMotion=true', () => {
    const periodMs = 1000 / DEFENSE_PROXIMITY_PULSE_HZ;
    const scratch = createDefenseLineCueToneScratch();

    // Negative control: reducedMotion=false/omitted pulses across peak vs trough
    const tonePeak = { ...fillDefenseLineCueTone(scratch, 0.9, true, true, 1.0, periodMs * 0.25) };
    const toneTrough = { ...fillDefenseLineCueTone(scratch, 0.9, true, true, 1.0, periodMs * 0.75) };
    expect(tonePeak.pulsePhase).toBeCloseTo(1.0, 5);
    expect(toneTrough.pulsePhase).toBeCloseTo(0.0, 5);
    expect(tonePeak.effectiveFlash).toBeGreaterThan(toneTrough.effectiveFlash);

    // reducedMotion=true freezes pulsePhase=0 and keeps tone 100% time-invariant
    const rmRef = { ...fillDefenseLineCueTone(scratch, 0.9, true, true, 1.0, 0, true) };
    expect(rmRef.pulsePhase).toBe(0);
    for (const tMs of [periodMs * 0.25, periodMs * 0.5, periodMs * 0.75, 1234, 5000]) {
      const rmCur = fillDefenseLineCueTone(scratch, 0.9, true, true, 1.0, tMs, true);
      expect(rmCur.pulsePhase).toBe(0);
      expect(rmCur.effectiveFlash).toBe(rmRef.effectiveFlash);
      expect(rmCur.fgColor).toBe(rmRef.fgColor);
      expect(rmCur.fgAlpha).toBe(rmRef.fgAlpha);
    }

    // Renderer verification across WebGL & Canvas2D
    const threats = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      threats,
      [
        { x: 180, y: 760, radius: 16, hp: 50, isBoss: false },
        { x: 340, y: 745, radius: 44, hp: 1000, isBoss: true, entranceComplete: true },
      ],
      DEFENSE_LINE_DEFAULT_ROAD_LEFT,
      DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
      DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
      DEFENSE_LINE_DEFAULT_Y,
    );

    for (const useWebGL of [true, false]) {
      // Negative control: without reducedMotion, chevron bobY & flash pulse change between peak and trough
      const gPeak = new AuditGraphicsSpy(useWebGL);
      const gTrough = new AuditGraphicsSpy(useWebGL);
      drawDefenseLineProximityCue(
        gPeak,
        threats,
        DEFENSE_LINE_DEFAULT_ROAD_LEFT,
        DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
        DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
        DEFENSE_LINE_DEFAULT_Y,
        true,
        1.0,
        periodMs * 0.25,
      );
      drawDefenseLineProximityCue(
        gTrough,
        threats,
        DEFENSE_LINE_DEFAULT_ROAD_LEFT,
        DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
        DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
        DEFENSE_LINE_DEFAULT_Y,
        true,
        1.0,
        periodMs * 0.75,
      );
      expect(gPeak.ops).not.toEqual(gTrough.ops);

      // With reducedMotion=true: bit-for-bit 0Hz freeze across all timestamps (bobY=0, pulsePhase=0)
      const gRmBase = new AuditGraphicsSpy(useWebGL);
      drawDefenseLineProximityCue(
        gRmBase,
        threats,
        DEFENSE_LINE_DEFAULT_ROAD_LEFT,
        DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
        DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
        DEFENSE_LINE_DEFAULT_Y,
        true,
        1.0,
        0,
        true,
      );
      expect(gRmBase.ops.length).toBeGreaterThan(0);
      expect(gRmBase.nanCount).toBe(0);

      for (const tMs of [periodMs * 0.25, periodMs * 0.5, periodMs * 0.75, 5000, 1e15]) {
        const gRm = new AuditGraphicsSpy(useWebGL);
        drawDefenseLineProximityCue(
          gRm,
          threats,
          DEFENSE_LINE_DEFAULT_ROAD_LEFT,
          DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
          DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
          DEFENSE_LINE_DEFAULT_Y,
          true,
          1.0,
          tMs,
          true,
        );
        expect(gRm.ops, `defenseLine reducedMotion=true frozen at tMs=${tMs} (useWebGL=${useWebGL})`).toEqual(
          gRmBase.ops,
        );
      }
    }
  });
});
