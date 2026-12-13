import { describe, expect, it, vi } from 'vitest';
import type { AccessibilitySettings } from '../src/render/config.ts';

interface DirectFastBatchTelemetry {
  quadHits: number;
  quadTris: number;
  fanHits: number;
  fanTris: number;
  fanCounts: number[];
}

const directTelemetry: DirectFastBatchTelemetry = {
  quadHits: 0,
  quadTris: 0,
  fanHits: 0,
  fanTris: 0,
  fanCounts: [],
};

function resetDirectTelemetry(): void {
  directTelemetry.quadHits = 0;
  directTelemetry.quadTris = 0;
  directTelemetry.fanHits = 0;
  directTelemetry.fanTris = 0;
  directTelemetry.fanCounts.length = 0;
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
        directTelemetry.quadHits += 1;
        directTelemetry.quadTris += 2;
      }
      return ok;
    },
    tryFillConvexPolyFanFastBatch(gfx: unknown, verts: ArrayLike<number>, count: number): boolean {
      const ok = actual.tryFillConvexPolyFanFastBatch(gfx, verts, count);
      if (ok) {
        directTelemetry.fanHits += 1;
        directTelemetry.fanTris += count - 2;
        directTelemetry.fanCounts.push(count);
      }
      return ok;
    },
  };
});

import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch';
import type { AshlingVisualGraphicsLike } from '../src/render/ashlingVisuals';
import type { GraphicsLike, TurretClipBounds } from '../src/render/turretVisuals';
import {
  drawEmberSpitterTelegraph,
  type EmberSpitterTelegraphState,
} from '../src/render/rangedTelegraph';
import {
  drawVolatileBreachTelegraph,
  type VolatileBreachTelegraphState,
} from '../src/render/volatileTelegraph';
import {
  CLIMAX_OUTRO_WORLD_HEIGHT,
  CLIMAX_OUTRO_WORLD_WIDTH,
  ClimaxVictoryOutroController,
  drawClimaxTideRecede,
  drawClimaxVictoryCrest,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro';

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

const A11Y_FLASH_ON: AccessibilitySettings = {
  flashEnabled: true,
  flashIntensity: 1.0,
  shakeEnabled: true,
  shakeIntensity: 1.0,
  reducedMotion: false,
};

const A11Y_FLASH_OFF: AccessibilitySettings = {
  flashEnabled: false,
  flashIntensity: 0,
  shakeEnabled: false,
  shakeIntensity: 0,
  reducedMotion: false,
};

const A11Y_REDUCED_MOTION: AccessibilitySettings = {
  flashEnabled: true,
  flashIntensity: 0.75,
  shakeEnabled: false,
  shakeIntensity: 0,
  reducedMotion: true,
};

interface CapturedVertexBuffer {
  f32: Float32Array;
  u32: Uint32Array;
  vertexCount: number;
}

interface FastHarnessOptions {
  forceFillTriangleFallback?: boolean;
  camMatrix?: { a: number; b: number; c: number; d: number; e: number; f: number };
  vertexCapacity?: number;
}

function createWebGLFastHarness(opts?: FastHarnessOptions) {
  const mat = opts?.camMatrix ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const vertexCapacity = opts?.vertexCapacity ?? 24_000;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const flushedChunks: CapturedVertexBuffer[] = [];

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
        flushedChunks.push({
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
    matrix: {
      matrix: [mat.a, mat.b, mat.c, mat.d, mat.e, mat.f],
    },
    addToRenderList: () => {},
  };

  const counters = {
    fillStyleCalls: 0,
    fillTriangleWrapperCalls: 0,
    fillRectWrapperCalls: 0,
    strokePathCalls: 0,
    fillPathCalls: 0,
  };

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
      counters.fillPathCalls += 1;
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

  const installedFillRect = gfx.fillRect;
  gfx.fillRect = function trackedFillRect(x: number, y: number, w: number, h: number) {
    counters.fillRectWrapperCalls += 1;
    return installedFillRect.call(gfx, x, y, w, h) as typeof gfx;
  };

  // When forceFillTriangleFallback is true, wrap gfx.fillTriangle so resolveDirectFastBatchState
  // returns null, forcing 100% fallback to standard fillTriangle() while still feeding the real
  // WebGL vertex pipeline for exact bit-for-bit vertex buffer comparison.
  if (opts?.forceFillTriangleFallback) {
    const installedFillTriangle = gfx.fillTriangle;
    gfx.fillTriangle = function fallbackFillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) {
      counters.fillTriangleWrapperCalls += 1;
      return installedFillTriangle.call(gfx, x0, y0, x1, y1, x2, y2) as typeof gfx;
    };
  }

  const renderAndCollect = (): CapturedVertexBuffer => {
    flushedChunks.length = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    (gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
      renderer,
      gfx,
      camera,
    );
    pipeline.flush();
    let totalVerts = 0;
    for (const c of flushedChunks) {
      totalVerts += c.vertexCount;
    }
    const mergedF32 = new Float32Array(totalVerts * 7);
    const mergedU32 = new Uint32Array(totalVerts * 7);
    let offset = 0;
    for (const c of flushedChunks) {
      mergedF32.set(c.f32, offset);
      mergedU32.set(c.u32, offset);
      offset += c.vertexCount * 7;
    }
    return { f32: mergedF32, u32: mergedU32, vertexCount: totalVerts };
  };

  return { gfx, counters, renderAndCollect };
}

function createCanvas2DMock() {
  const stats = {
    fillStyleCalls: 0,
    lineStyleCalls: 0,
    fillRectCalls: 0,
    fillPathCalls: 0,
    strokePathCalls: 0,
    vertexCount: 0,
    hasNonFinite: false,
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
    totalPolyArea: 0,
    totalRectArea: 0,
  };
  let curPath: Array<{ x: number; y: number }> = [];

  const check = (v: number): void => {
    if (!Number.isFinite(v)) {
      stats.hasNonFinite = true;
    }
  };
  const trackPt = (x: number, y: number): void => {
    check(x);
    check(y);
    if (x < stats.minX) stats.minX = x;
    if (x > stats.maxX) stats.maxX = x;
    if (y < stats.minY) stats.minY = y;
    if (y > stats.maxY) stats.maxY = y;
  };

  const gfx = {
    fillStyle(color: number, alpha = 1) {
      check(color);
      check(alpha);
      stats.fillStyleCalls += 1;
      return gfx;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      check(lineWidth);
      check(color);
      check(alpha);
      stats.lineStyleCalls += 1;
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      trackPt(x, y);
      trackPt(x + w, y + h);
      check(w);
      check(h);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        stats.totalRectArea += w * h;
      }
      stats.fillRectCalls += 1;
      return gfx;
    },
    beginPath() {
      curPath = [];
      return gfx;
    },
    moveTo(x: number, y: number) {
      trackPt(x, y);
      curPath.push({ x, y });
      stats.vertexCount += 1;
      return gfx;
    },
    lineTo(x: number, y: number) {
      trackPt(x, y);
      curPath.push({ x, y });
      stats.vertexCount += 1;
      return gfx;
    },
    closePath() {
      return gfx;
    },
    fillPath() {
      stats.fillPathCalls += 1;
      if (curPath.length >= 3) {
        const p0 = curPath[0]!;
        let area2 = 0;
        for (let i = 1; i < curPath.length - 1; i += 1) {
          const a = curPath[i]!;
          const b = curPath[i + 1]!;
          area2 += (a.x - p0.x) * (b.y - p0.y) - (a.y - p0.y) * (b.x - p0.x);
        }
        stats.totalPolyArea += Math.abs(area2) * 0.5;
      }
      curPath = [];
      return gfx;
    },
    strokePath() {
      stats.strokePathCalls += 1;
      curPath = [];
      return gfx;
    },
  };
  expect('fillTriangle' in gfx).toBe(false);
  return { gfx, stats };
}

function computeCapturedTriangleArea(snap: CapturedVertexBuffer): number {
  const f32 = snap.f32;
  let total = 0;
  for (let v = 0; v + 2 < snap.vertexCount; v += 3) {
    const o0 = v * 7;
    const o1 = (v + 1) * 7;
    const o2 = (v + 2) * 7;
    const x0 = f32[o0]!;
    const y0 = f32[o0 + 1]!;
    const x1 = f32[o1]!;
    const y1 = f32[o1 + 1]!;
    const x2 = f32[o2]!;
    const y2 = f32[o2 + 1]!;
    total += Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)) * 0.5;
  }
  return total;
}

function computeCapturedBBox(snap: CapturedVertexBuffer) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let v = 0; v < snap.vertexCount; v += 1) {
    const x = snap.f32[v * 7]!;
    const y = snap.f32[v * 7 + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

function assertExactFastVsBaselineParity(
  label: string,
  drawFn: (g: AshlingVisualGraphicsLike & GraphicsLike & VictoryOutroGraphicsLike) => void,
  opts?: {
    expectAllTrisDirect?: boolean;
    expectDirectQuadOrFan?: boolean;
    allowZeroTris?: boolean;
    camMatrix?: { a: number; b: number; c: number; d: number; e: number; f: number };
  },
) {
  const fastH = createWebGLFastHarness({ camMatrix: opts?.camMatrix });
  const refH = createWebGLFastHarness({
    forceFillTriangleFallback: true,
    camMatrix: opts?.camMatrix,
  });

  resetDirectTelemetry();
  drawFn(fastH.gfx as unknown as AshlingVisualGraphicsLike & GraphicsLike & VictoryOutroGraphicsLike);
  const fastTelemetry = {
    quadHits: directTelemetry.quadHits,
    quadTris: directTelemetry.quadTris,
    fanHits: directTelemetry.fanHits,
    fanTris: directTelemetry.fanTris,
    fanCounts: [...directTelemetry.fanCounts],
  };
  const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;

  resetDirectTelemetry();
  drawFn(refH.gfx as unknown as AshlingVisualGraphicsLike & GraphicsLike & VictoryOutroGraphicsLike);
  const refTelemetry = {
    quadHits: directTelemetry.quadHits,
    quadTris: directTelemetry.quadTris,
    fanHits: directTelemetry.fanHits,
    fanTris: directTelemetry.fanTris,
  };
  const refStats = getFastWebGLGraphicsBatchStats(refH.gfx)!;

  expect(fastStats, `${label}: fast batch installed`).not.toBeNull();
  if (!opts?.allowZeroTris) {
    expect(fastStats.triCount, `${label}: fastTriangles > 0`).toBeGreaterThan(0);
    expect(fastStats.hasFastSeg, `${label}: hasFastSeg === true`).toBe(true);
  }
  expect(fastStats.hasLegacySeg, `${label}: legacySegments === 0`).toBe(false);
  expect(fastStats.legacyCmdCount, `${label}: legacyCmdCount === 0`).toBe(0);
  expect(fastH.gfx.commandBuffer.length, `${label}: 0 commandBuffer churn`).toBe(0);
  expect(fastH.counters.strokePathCalls, `${label}: 0 WebGL strokePath`).toBe(0);
  expect(fastH.counters.fillPathCalls, `${label}: 0 WebGL fillPath`).toBe(0);

  const directTris = fastTelemetry.quadTris + fastTelemetry.fanTris;
  if (opts?.expectDirectQuadOrFan !== false && !opts?.allowZeroTris) {
    expect(directTris, `${label}: direct fast batch emitted triangles`).toBeGreaterThan(0);
  }
  expect(refTelemetry.quadHits + refTelemetry.fanHits, `${label}: baseline bypassed direct emitters`).toBe(0);

  if (opts?.expectAllTrisDirect) {
    expect(
      directTris,
      `${label}: 100% of triangles routed via direct fast batch (0 fillTriangle fallback)`,
    ).toBe(fastStats.triCount);
    expect(
      refH.counters.fillTriangleWrapperCalls,
      `${label}: baseline invoked fillTriangle wrapper for every triangle`,
    ).toBe(refStats.triCount);
  }

  expect(fastStats.triCount, `${label}: triCount parity`).toBe(refStats.triCount);
  expect(fastStats.runCount, `${label}: runCount parity`).toBe(refStats.runCount);
  expect(fastH.counters.fillStyleCalls, `${label}: fillStyleCalls parity`).toBe(
    refH.counters.fillStyleCalls,
  );
  expect(fastH.counters.fillRectWrapperCalls, `${label}: fillRectCalls parity`).toBe(
    refH.counters.fillRectWrapperCalls,
  );

  const fastSnap = fastH.renderAndCollect();
  const refSnap = refH.renderAndCollect();
  expect(fastSnap.vertexCount, `${label}: WebGL vertexCount parity`).toBe(refSnap.vertexCount);
  expect(fastSnap.vertexCount, `${label}: vertexCount === triCount * 3`).toBe(fastStats.triCount * 3);
  expect(Array.from(fastSnap.u32), `${label}: exact packed uint32 color/alpha parity`).toEqual(
    Array.from(refSnap.u32),
  );
  expect(Array.from(fastSnap.f32), `${label}: exact float32 vertex parity`).toEqual(
    Array.from(refSnap.f32),
  );

  return {
    triCount: fastStats.triCount,
    directTris,
    quadHits: fastTelemetry.quadHits,
    fanHits: fastTelemetry.fanHits,
    fanCounts: fastTelemetry.fanCounts,
    refFallbackTris: refH.counters.fillTriangleWrapperCalls,
    fillStyleCalls: fastH.counters.fillStyleCalls,
    fillRectCalls: fastH.counters.fillRectWrapperCalls,
    snap: fastSnap,
  };
}

describe('[#361] WebGL Fast-Batch Part 2: rangedTelegraph, volatileTelegraph & victoryOutro', () => {
  it('1. rangedTelegraph.ts: routes 100% of brackets, 6-vert interior hex sacs & clipped polys via tryFillConvexPolyFanFastBatch with bit-for-bit Float32/Uint32 parity', () => {
    const rotatedMat = { a: 0.96, b: 0.28, c: -0.28, d: 0.96, e: 14, f: -9 };
    const earlyState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.42,
      imminent: false,
      ticksRemaining: 19,
    };
    const imminentState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.92,
      imminent: true,
      ticksRemaining: 3,
    };

    // 1A. Strictly interior non-imminent & imminent (Flash-ON & Flash-OFF)
    for (const [label, state, a11y, expectedTris] of [
      ['interior:early:flashOn', earlyState, A11Y_FLASH_ON, 24],
      ['interior:imminent:flashOn', imminentState, A11Y_FLASH_ON, 26],
      ['interior:imminent:flashOff', imminentState, A11Y_FLASH_OFF, 26],
      ['interior:imminent:reducedMotion', imminentState, A11Y_REDUCED_MOTION, 26],
    ] as const) {
      const res = assertExactFastVsBaselineParity(
        `rangedTelegraph:${label}`,
        (g) => {
          drawEmberSpitterTelegraph(g, 270, 325, 14, state, 280, HIGHWAY_CLIP, a11y);
        },
        { expectAllTrisDirect: true, camMatrix: rotatedMat },
      );
      expect(res.triCount).toBe(expectedTris);
      // Both backing & foreground hex sacs MUST emit as single 6-vertex fans (count === 6), not 4x 3-vert tris
      expect(res.fanCounts.filter((c) => c === 6)).toEqual([6, 6]);
    }

    // 1B. Straddling all 4 highway edges + Boss HP Bar (114) & Law Badge (134)
    const clipCases: ReadonlyArray<{
      readonly name: string;
      readonly cx: number;
      readonly cy: number;
      readonly bounds: TurretClipBounds;
    }> = [
      { name: 'leftEdge', cx: 52, cy: 325, bounds: HIGHWAY_CLIP },
      { name: 'rightEdge', cx: 488, cy: 325, bounds: HIGHWAY_CLIP },
      { name: 'topEngage', cx: 270, cy: 76, bounds: HIGHWAY_CLIP },
      { name: 'bottomDefense', cx: 270, cy: 816, bounds: HIGHWAY_CLIP },
      { name: 'bossHpBar114', cx: 270, cy: 114, bounds: { minX: 50, maxX: 490, minY: 114, maxY: 820 } },
      { name: 'bossLawBadge134', cx: 270, cy: 134, bounds: { minX: 50, maxX: 490, minY: 134, maxY: 820 } },
      // Hex sac itself straddling left edge -> exercises fillClippedHexDisk -> fillClippedTri clipping fallback
      { name: 'hexSacStraddleLeft', cx: 51, cy: 325, bounds: HIGHWAY_CLIP },
    ];
    for (const tc of clipCases) {
      assertExactFastVsBaselineParity(
        `rangedTelegraph:clip:${tc.name}`,
        (g) => {
          drawEmberSpitterTelegraph(g, tc.cx, tc.cy, 14, imminentState, 250, tc.bounds, A11Y_FLASH_ON);
        },
        { expectAllTrisDirect: true },
      );
    }
  });

  it('2. volatileTelegraph.ts: routes 100% of brackets, lane dashes, landing diamond, inner hex ring & sprint arrows via tryFillConvexPolyFanFastBatch with bit-for-bit Float32/Uint32 parity', () => {
    const rotatedMat = { a: 0.94, b: -0.34, c: 0.34, d: 0.94, e: -12, f: 16 };
    const earlyState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.16,
      imminent: false,
      etaSec: 1.85,
      distToDefensePx: 207,
    };
    const laneState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.54,
      imminent: false,
      etaSec: 1.0,
      distToDefensePx: 112,
    };
    const imminentState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.88,
      imminent: true,
      etaSec: 0.26,
      distToDefensePx: 29.5,
    };

    // 2A. Interior across all 3 escalation tiers & accessibility modes
    for (const [label, cy, state, a11y] of [
      ['early:bracketsOnly', 613, earlyState, A11Y_FLASH_ON],
      ['mid:laneCue', 690, laneState, A11Y_FLASH_ON],
      ['imminent:fullStack:flashOn', 710, imminentState, A11Y_FLASH_ON],
      ['imminent:fullStack:flashOff', 710, imminentState, A11Y_FLASH_OFF],
      ['imminent:fullStack:reducedMotion', 710, imminentState, A11Y_REDUCED_MOTION],
    ] as const) {
      const res = assertExactFastVsBaselineParity(
        `volatileTelegraph:${label}`,
        (g) => {
          drawVolatileBreachTelegraph(g, 270, cy, 12, 820, state, 310, HIGHWAY_CLIP, a11y);
        },
        { expectAllTrisDirect: true, camMatrix: rotatedMat },
      );
      if (state.imminent) {
        expect(res.triCount).toBeGreaterThanOrEqual(72);
      }
    }

    // 2B. Clipped edges & defenseLineY / Boss HUD clearances
    const clipCases: ReadonlyArray<{
      readonly name: string;
      readonly cx: number;
      readonly cy: number;
      readonly defenseLineY: number;
      readonly bounds: TurretClipBounds;
    }> = [
      { name: 'leftEdge', cx: 52, cy: 720, defenseLineY: 820, bounds: HIGHWAY_CLIP },
      { name: 'rightEdge', cx: 488, cy: 720, defenseLineY: 820, bounds: HIGHWAY_CLIP },
      {
        name: 'defenseLineClampsClipMaxY',
        cx: 270,
        cy: 816,
        defenseLineY: 820,
        bounds: { minX: 50, maxX: 490, minY: 74, maxY: 960 },
      },
      {
        name: 'clipMaxYAboveDefenseLine',
        cx: 270,
        cy: 745,
        defenseLineY: 820,
        bounds: { minX: 50, maxX: 490, minY: 74, maxY: 760 },
      },
      {
        name: 'bossHpBar114',
        cx: 270,
        cy: 114,
        defenseLineY: 220,
        bounds: { minX: 50, maxX: 490, minY: 114, maxY: 820 },
      },
      {
        name: 'bossLawBadge134',
        cx: 270,
        cy: 134,
        defenseLineY: 240,
        bounds: { minX: 50, maxX: 490, minY: 134, maxY: 820 },
      },
    ];
    for (const tc of clipCases) {
      assertExactFastVsBaselineParity(
        `volatileTelegraph:clip:${tc.name}`,
        (g) => {
          drawVolatileBreachTelegraph(
            g,
            tc.cx,
            tc.cy,
            12,
            tc.defenseLineY,
            imminentState,
            250,
            tc.bounds,
            A11Y_FLASH_ON,
          );
        },
        { expectAllTrisDirect: true },
      );
    }
  });

  it('3. victoryOutro.ts: routes fillDiamond via tryFillQuadFastBatch and fillEllipseFan12 via tryFillConvexPolyFanFastBatch with bit-for-bit Float32/Uint32 parity (interior & edge-clipped)', () => {
    const rotatedMat = { a: 0.98, b: 0.2, c: -0.2, d: 0.98, e: 8, f: -6 };

    // 3A. Act 2 (tide_recede) across fade-in, steady hold, fade-out, Flash-OFF, Flash-ON & reducedMotion
    for (const [label, targetMs, a11y] of [
      ['act2:fadeIn:flashOn', 1720, A11Y_FLASH_ON],
      ['act2:hold:flashOn', 2400, A11Y_FLASH_ON],
      ['act2:hold:flashOff', 2400, A11Y_FLASH_OFF],
      ['act2:hold:reducedMotion', 2400, A11Y_REDUCED_MOTION],
      ['act2:fadeOut:flashOn', 3300, A11Y_FLASH_ON],
    ] as const) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, a11y);
      const snap = ctrl.update(targetMs, a11y);
      expect(snap.act).toBe('tide_recede');

      const res = assertExactFastVsBaselineParity(
        `victoryOutro:recede:${label}`,
        (g) => {
          drawClimaxTideRecede(g, snap, a11y);
        },
        { camMatrix: rotatedMat },
      );
      // 18 rising motes (outer+inner diamond = 36) + 2 banner frame diamonds = 38 quad hits
      expect(res.quadHits).toBeGreaterThanOrEqual(30);
    }

    // 3B. Act 3 (settlement) lingering motes + ambient dawn glow
    {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, A11Y_FLASH_ON);
      const snap = ctrl.update(3850, A11Y_FLASH_ON);
      expect(snap.act).toBe('settlement');

      const res = assertExactFastVsBaselineParity(
        'victoryOutro:recede:act3Settlement',
        (g) => {
          drawClimaxTideRecede(g, snap, A11Y_FLASH_ON);
        },
        { camMatrix: rotatedMat },
      );
      expect(res.quadHits).toBeGreaterThanOrEqual(30);
      expect(res.directTris / res.refFallbackTris).toBeGreaterThan(0.9);
    }

    // 3C. Act 3 drawClimaxVictoryCrest (interior: 12-gon halo fan + 7 diamond gems/studs)
    for (const [label, input] of [
      ['default:flashOn', { alpha: 1, scale: 1, visualTimeMs: 420, accessibility: A11Y_FLASH_ON }],
      ['default:flashOff', { alpha: 1, scale: 1, visualTimeMs: 420, accessibility: A11Y_FLASH_OFF }],
      ['scaled1.5:reducedMotion', { alpha: 0.9, scale: 1.5, visualTimeMs: 610, accessibility: A11Y_REDUCED_MOTION }],
    ] as const) {
      const res = assertExactFastVsBaselineParity(
        `victoryOutro:crest:${label}`,
        (g) => {
          drawClimaxVictoryCrest(g, input);
        },
        { camMatrix: rotatedMat },
      );
      expect(res.fanHits, `${label}: 12-gon halo emitted as single convex fan`).toBe(1);
      expect(res.fanCounts).toEqual([12]);
      expect(res.quadHits, `${label}: all 7 diamonds routed via tryFillQuadFastBatch`).toBe(7);
      expect(res.directTris).toBe(24); // 10 halo fan tris + 14 diamond tris
    }

    // 3D. Clipped drawClimaxVictoryCrest (straddling viewport edges -> falls back cleanly to fillClampedTriangle)
    for (const [label, input] of [
      ['leftEdgeClip', { centerX: 16, centerY: 180, scale: 1, alpha: 1, visualTimeMs: 250, accessibility: A11Y_FLASH_ON }],
      ['rightEdgeClip', { centerX: 526, centerY: 180, scale: 1, alpha: 1, visualTimeMs: 250, accessibility: A11Y_FLASH_ON }],
      ['topEdgeClip', { centerX: 270, centerY: 8, scale: 1.2, alpha: 1, visualTimeMs: 250, accessibility: A11Y_FLASH_ON }],
      ['extremeCornerClip', { centerX: -500, centerY: 9999, scale: 50, alpha: 1, visualTimeMs: 250, accessibility: A11Y_FLASH_OFF }],
    ] as const) {
      const res = assertExactFastVsBaselineParity(
        `victoryOutro:crestClip:${label}`,
        (g) => {
          drawClimaxVictoryCrest(g, input);
        },
        { expectDirectQuadOrFan: false },
      );
      // Every rendered vertex MUST stay strictly inside [0, 540] x [0, 960]
      const bb = computeCapturedBBox(res.snap);
      expect(bb.minX).toBeGreaterThanOrEqual(0);
      expect(bb.maxX).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_WIDTH);
      expect(bb.minY).toBeGreaterThanOrEqual(0);
      expect(bb.maxY).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_HEIGHT);
    }
  });

  it('4. Measurable fillTriangle wrapper call reduction % across all 3 modules (100% ranged, 100% volatile, >=85% outro, >90% aggregate)', () => {
    const rangedImminent: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.94,
      imminent: true,
      ticksRemaining: 2,
    };
    const volatileImminent: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.86,
      imminent: true,
      etaSec: 0.3,
      distToDefensePx: 34,
    };

    const rangedRes = assertExactFastVsBaselineParity(
      'reduction:rangedTelegraph',
      (g) => {
        drawEmberSpitterTelegraph(g, 270, 325, 14, rangedImminent, 250, HIGHWAY_CLIP, A11Y_FLASH_ON);
      },
      { expectAllTrisDirect: true },
    );

    const volatileRes = assertExactFastVsBaselineParity(
      'reduction:volatileTelegraph',
      (g) => {
        drawVolatileBreachTelegraph(g, 270, 710, 12, 820, volatileImminent, 250, HIGHWAY_CLIP, A11Y_FLASH_ON);
      },
      { expectAllTrisDirect: true },
    );

    const ctrlAct2 = new ClimaxVictoryOutroController();
    ctrlAct2.start(true, A11Y_FLASH_ON);
    const snapAct2 = ctrlAct2.update(2400, A11Y_FLASH_ON);

    const ctrlAct3 = new ClimaxVictoryOutroController();
    ctrlAct3.start(true, A11Y_FLASH_ON);
    const snapAct3 = ctrlAct3.update(3900, A11Y_FLASH_ON);

    const outroRes = assertExactFastVsBaselineParity('reduction:victoryOutro', (g) => {
      drawClimaxTideRecede(g, snapAct2, A11Y_FLASH_ON);
      drawClimaxTideRecede(g, snapAct3, A11Y_FLASH_ON);
      drawClimaxVictoryCrest(g, { alpha: 1, scale: 1, visualTimeMs: 420, accessibility: A11Y_FLASH_ON });
    });

    const rangedPct = (rangedRes.directTris / rangedRes.refFallbackTris) * 100;
    const volatilePct = (volatileRes.directTris / volatileRes.refFallbackTris) * 100;
    const outroPct = (outroRes.directTris / outroRes.refFallbackTris) * 100;

    const totalDirect = rangedRes.directTris + volatileRes.directTris + outroRes.directTris;
    const totalBaselineCalls =
      rangedRes.refFallbackTris + volatileRes.refFallbackTris + outroRes.refFallbackTris;
    const aggregatePct = (totalDirect / totalBaselineCalls) * 100;

    expect(rangedRes.refFallbackTris).toBe(26);
    expect(rangedPct).toBe(100);
    expect(volatileRes.refFallbackTris).toBeGreaterThanOrEqual(72);
    expect(volatilePct).toBe(100);
    expect(outroRes.refFallbackTris).toBeGreaterThanOrEqual(190);
    expect(outroPct).toBeGreaterThanOrEqual(85);
    expect(aggregatePct).toBeGreaterThan(90);
  });

  it('5. Grazing-clip fallback, ultra-tiny radius hex parity & near-±1e6 (>65536) clean fallback parity', () => {
    const rangedImminent: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 4,
    };
    const volatileImminent: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.85,
      imminent: true,
      etaSec: 0.3,
      distToDefensePx: 120,
    };

    // 5A. Grazing-clip miss (coarse AABB overlaps clipBounds, every primitive clips empty -> 0 tris, 0 orphan fillStyle)
    for (const [label, fn] of [
      [
        'ranged:grazeMiss',
        (g: AshlingVisualGraphicsLike) => {
          drawEmberSpitterTelegraph(g, 15, 420, 16, rangedImminent, 0, HIGHWAY_CLIP, A11Y_FLASH_ON);
        },
      ],
      [
        'volatile:grazeMiss',
        (g: AshlingVisualGraphicsLike) => {
          drawVolatileBreachTelegraph(g, 15, 700, 16, 820, volatileImminent, 0, HIGHWAY_CLIP, A11Y_FLASH_ON);
        },
      ],
    ] as const) {
      const res = assertExactFastVsBaselineParity(label, fn, {
        allowZeroTris: true,
        expectDirectQuadOrFan: false,
      });
      expect(res.triCount, `${label}: 0 tris`).toBe(0);
      expect(res.fillStyleCalls, `${label}: 0 orphan fillStyle`).toBe(0);

      const c2d = createCanvas2DMock();
      fn(c2d.gfx);
      expect(c2d.stats.fillPathCalls, `${label}: Canvas2D 0 fillPath`).toBe(0);
      expect(c2d.stats.fillStyleCalls, `${label}: Canvas2D 0 orphan fillStyle`).toBe(0);
    }

    // 5B. Grazing-clip partial hit (only imminent tip / only landing diamond crosses clip edge -> only 2 fillStyle calls)
    const rangedPartial = assertExactFastVsBaselineParity(
      'ranged:grazePartialTip',
      (g) => {
        drawEmberSpitterTelegraph(g, 270, 55, 16, rangedImminent, 0, HIGHWAY_CLIP, A11Y_FLASH_ON);
      },
      { expectAllTrisDirect: true },
    );
    expect(rangedPartial.fillStyleCalls).toBe(2);

    const volatilePartial = assertExactFastVsBaselineParity(
      'volatile:grazePartialDiamond',
      (g) => {
        drawVolatileBreachTelegraph(
          g,
          270,
          700,
          16,
          820,
          volatileImminent,
          0,
          { minX: 50, maxX: 490, minY: 795, maxY: 820 },
          A11Y_FLASH_ON,
        );
      },
      { expectAllTrisDirect: true },
    );
    expect(volatilePartial.fillStyleCalls).toBe(2);

    // 5C. Ultra-tiny radius boundary where fillClippedHexDisk foreground has sub-1e-6 fan triangles
    //     -> fastH and refH MUST emit bit-for-bit identical triangles & fillStyle counts (0 mismatch / 0 orphan)
    for (const tinyRadius of [1e-5, 0.0005, 0.003, 0.0045, 0.0055]) {
      assertExactFastVsBaselineParity(
        `ranged:tinyRadius=${tinyRadius}`,
        (g) => {
          drawEmberSpitterTelegraph(g, 270, 325, tinyRadius, rangedImminent, 120, HIGHWAY_CLIP, A11Y_FLASH_OFF);
        },
        { allowZeroTris: true, expectDirectQuadOrFan: false },
      );
      assertExactFastVsBaselineParity(
        `volatile:tinyRadius=${tinyRadius}`,
        (g) => {
          drawVolatileBreachTelegraph(
            g,
            270,
            710,
            tinyRadius,
            820,
            volatileImminent,
            120,
            HIGHWAY_CLIP,
            A11Y_FLASH_OFF,
          );
        },
        { allowZeroTris: true, expectDirectQuadOrFan: false },
      );
    }

    // 5D. Near-±1e6 (> 65536 fast-batch cap): strictly interior & straddling MUST bypass direct fast batch
    //     and fall back cleanly to standard fillTriangle with exact legacyCmdCount & fillStyleCalls parity!
    const assertHighCoordFallbackParity = (
      label: string,
      drawFn: (g: AshlingVisualGraphicsLike & GraphicsLike) => void,
    ) => {
      const fastH = createWebGLFastHarness();
      const refH = createWebGLFastHarness({ forceFillTriangleFallback: true });

      resetDirectTelemetry();
      drawFn(fastH.gfx as unknown as AshlingVisualGraphicsLike & GraphicsLike);
      const fastDirectHits = directTelemetry.quadHits + directTelemetry.fanHits;
      const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;

      resetDirectTelemetry();
      drawFn(refH.gfx as unknown as AshlingVisualGraphicsLike & GraphicsLike);
      const refDirectHits = directTelemetry.quadHits + directTelemetry.fanHits;
      const refStats = getFastWebGLGraphicsBatchStats(refH.gfx)!;

      expect(fastDirectHits, `${label}: >65536 bypasses direct fast batch cleanly`).toBe(0);
      expect(refDirectHits, `${label}: baseline bypasses direct fast batch`).toBe(0);
      expect(fastStats.hasLegacySeg, `${label}: >65536 routes to standard fillTriangle legacy path`).toBe(true);
      expect(fastStats.legacyCmdCount, `${label}: legacyCmdCount parity`).toBe(refStats.legacyCmdCount);
      expect(fastStats.legacyCmdCount, `${label}: emitted non-empty geometry`).toBeGreaterThan(0);
      expect(fastH.counters.fillStyleCalls, `${label}: fillStyleCalls parity`).toBe(
        refH.counters.fillStyleCalls,
      );
      expect(fastH.counters.fillStyleCalls, `${label}: >0 style committed for visible shapes`).toBeGreaterThan(0);
      expect(refH.counters.fillTriangleWrapperCalls, `${label}: baseline emitted triangles`).toBeGreaterThan(0);
      expect(fastH.gfx.commandBuffer, `${label}: exact legacy commandBuffer vertex/style parity`).toEqual(
        refH.gfx.commandBuffer,
      );
    };

    const posNear1e6: TurretClipBounds = { minX: 999_900, maxX: 1_000_000, minY: 74, maxY: 820 };
    const negNear1e6: TurretClipBounds = { minX: -1_000_000, maxX: -999_900, minY: 74, maxY: 820 };

    for (const [label, cx, bounds] of [
      ['posInterior', 999_950, posNear1e6],
      ['posStraddle', 999_998, posNear1e6],
      ['negInterior', -999_950, negNear1e6],
      ['negStraddle', -999_998, negNear1e6],
    ] as const) {
      assertHighCoordFallbackParity(`ranged:near1e6:${label}`, (g) => {
        drawEmberSpitterTelegraph(g, cx, 420, 16, rangedImminent, 0, bounds, A11Y_FLASH_ON);
      });
      assertHighCoordFallbackParity(`volatile:near1e6:${label}`, (g) => {
        drawVolatileBreachTelegraph(g, cx, 700, 16, 820, volatileImminent, 0, bounds, A11Y_FLASH_ON);
      });
    }
  });

  it('6. NaN / ±Infinity / ±1e308 / zero-area / null & partial Graphics boundary safety with 0 orphan fillStyle', () => {
    const h = createWebGLFastHarness();
    const g = h.gfx as unknown as AshlingVisualGraphicsLike & GraphicsLike & VictoryOutroGraphicsLike;
    const assertClean = (label: string) => {
      const stats = getFastWebGLGraphicsBatchStats(h.gfx)!;
      expect(h.counters.fillStyleCalls, `${label}: 0 orphan fillStyle`).toBe(0);
      expect(stats.triCount, `${label}: 0 triangles`).toBe(0);
      expect(stats.hasLegacySeg, `${label}: 0 legacy segments`).toBe(false);
      expect(stats.legacyCmdCount, `${label}: 0 legacy cmds`).toBe(0);
    };

    const badNums = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
      -1e308,
      Number.MAX_VALUE,
    ] as const;

    const rangedActive: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 3,
    };
    const volatileActive: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.9,
      imminent: true,
      etaSec: 0.25,
      distToDefensePx: 28,
    };

    // 6A. rangedTelegraph hostile / zero-area / inactive inputs
    for (const bad of badNums) {
      drawEmberSpitterTelegraph(g, bad, 325, 14, rangedActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawEmberSpitterTelegraph(g, 270, bad, 14, rangedActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawEmberSpitterTelegraph(g, 270, 325, bad, rangedActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawEmberSpitterTelegraph(
        g,
        270,
        325,
        14,
        rangedActive,
        100,
        { minX: bad, maxX: 490, minY: 74, maxY: 820 },
        A11Y_FLASH_ON,
      );
    }
    drawEmberSpitterTelegraph(g, 270, 325, 0, rangedActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
    drawEmberSpitterTelegraph(
      g,
      270,
      325,
      14,
      rangedActive,
      100,
      { minX: 200, maxX: 200, minY: 74, maxY: 820 },
      A11Y_FLASH_ON,
    );
    drawEmberSpitterTelegraph(
      g,
      270,
      325,
      14,
      { active: false, chargeRatio: 1, imminent: true, ticksRemaining: 1 },
      100,
      HIGHWAY_CLIP,
      A11Y_FLASH_ON,
    );
    assertClean('rangedTelegraph');

    // 6B. volatileTelegraph hostile / zero-area / inactive inputs
    for (const bad of badNums) {
      drawVolatileBreachTelegraph(g, bad, 700, 12, 820, volatileActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawVolatileBreachTelegraph(g, 270, bad, 12, 820, volatileActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawVolatileBreachTelegraph(g, 270, 700, bad, 820, volatileActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawVolatileBreachTelegraph(g, 270, 700, 12, bad, volatileActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawVolatileBreachTelegraph(
        g,
        270,
        700,
        12,
        820,
        volatileActive,
        100,
        { minX: 50, maxX: bad, minY: 74, maxY: 820 },
        A11Y_FLASH_ON,
      );
    }
    drawVolatileBreachTelegraph(g, 270, 700, 0, 820, volatileActive, 100, HIGHWAY_CLIP, A11Y_FLASH_ON);
    drawVolatileBreachTelegraph(
      g,
      270,
      700,
      12,
      820,
      volatileActive,
      100,
      { minX: 50, maxX: 490, minY: 820, maxY: 820 },
      A11Y_FLASH_ON,
    );
    drawVolatileBreachTelegraph(
      g,
      270,
      700,
      12,
      820,
      { active: false, urgency: 1, imminent: true, etaSec: 0, distToDefensePx: 0 },
      100,
      HIGHWAY_CLIP,
      A11Y_FLASH_ON,
    );
    assertClean('volatileTelegraph');

    // 6C. victoryOutro idle / detonation / non-climax / zero-alpha / zero-scale & hostile NaN/±Inf/±1e308 inputs
    const idleCtrl = new ClimaxVictoryOutroController();
    drawClimaxTideRecede(g, idleCtrl.getSnapshot(), A11Y_FLASH_ON);
    const detCtrl = new ClimaxVictoryOutroController();
    detCtrl.start(true, A11Y_FLASH_ON);
    detCtrl.update(800, A11Y_FLASH_ON);
    drawClimaxTideRecede(g, detCtrl.getSnapshot(), A11Y_FLASH_ON);
    const nonClimaxCtrl = new ClimaxVictoryOutroController();
    nonClimaxCtrl.start(false, A11Y_FLASH_ON);
    drawClimaxTideRecede(g, nonClimaxCtrl.getSnapshot(), A11Y_FLASH_ON);
    drawClimaxVictoryCrest(g, { alpha: 0, scale: 1 });
    drawClimaxVictoryCrest(g, { alpha: 1, scale: 0 });
    drawClimaxVictoryCrest(g, { alpha: -1, scale: -2 });
    assertClean('victoryOutro');

    // Hostile NaN / ±Infinity / ±1e308 / Number.MAX_VALUE inputs on victoryOutro crest & recede snapshot
    // MUST never throw, never emit non-finite coords/styles, and stay strictly within [0, 540] x [0, 960].
    {
      const baseAct2Ctrl = new ClimaxVictoryOutroController();
      baseAct2Ctrl.start(true, A11Y_FLASH_ON);
      const baseSnap = baseAct2Ctrl.update(2300, A11Y_FLASH_ON);

      for (const bad of badNums) {
        const crestH = createWebGLFastHarness();
        const crestG = crestH.gfx as unknown as VictoryOutroGraphicsLike;
        expect(() =>
          drawClimaxVictoryCrest(crestG, {
            centerX: bad,
            centerY: 180,
            scale: 1,
            alpha: 1,
            visualTimeMs: bad,
            accessibility: A11Y_FLASH_ON,
          }),
        ).not.toThrow();
        expect(() =>
          drawClimaxVictoryCrest(crestG, {
            centerX: 270,
            centerY: bad,
            scale: bad,
            alpha: bad,
            visualTimeMs: 420,
            accessibility: A11Y_FLASH_ON,
          }),
        ).not.toThrow();
        const crestSnap = crestH.renderAndCollect();
        for (let vi = 0; vi < crestSnap.vertexCount; vi += 1) {
          const vx = crestSnap.f32[vi * 7]!;
          const vy = crestSnap.f32[vi * 7 + 1]!;
          expect(Number.isFinite(vx), `crest bad=${String(bad)} finite x`).toBe(true);
          expect(Number.isFinite(vy), `crest bad=${String(bad)} finite y`).toBe(true);
          expect(vx).toBeGreaterThanOrEqual(0);
          expect(vx).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_WIDTH);
          expect(vy).toBeGreaterThanOrEqual(0);
          expect(vy).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_HEIGHT);
        }

        const corruptedSnap = {
          ...baseSnap,
          elapsedMs: bad,
          actElapsedMs: bad,
          dawnWashAlpha: bad,
          curtainBottomY: bad,
          curtainAlpha: bad,
          bannerAlpha: bad,
          motes: baseSnap.motes.map((m) => ({
            ...m,
            x: bad,
            y: bad,
            radius: bad,
            alpha: bad,
          })),
        };
        const recedeH = createWebGLFastHarness();
        const recedeG = recedeH.gfx as unknown as VictoryOutroGraphicsLike;
        expect(() => drawClimaxTideRecede(recedeG, corruptedSnap, A11Y_FLASH_ON)).not.toThrow();
        const recedeSnap = recedeH.renderAndCollect();
        for (let vi = 0; vi < recedeSnap.vertexCount; vi += 1) {
          const vx = recedeSnap.f32[vi * 7]!;
          const vy = recedeSnap.f32[vi * 7 + 1]!;
          expect(Number.isFinite(vx), `recede bad=${String(bad)} finite x`).toBe(true);
          expect(Number.isFinite(vy), `recede bad=${String(bad)} finite y`).toBe(true);
          expect(vx).toBeGreaterThanOrEqual(0);
          expect(vx).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_WIDTH);
          expect(vy).toBeGreaterThanOrEqual(0);
          expect(vy).toBeLessThanOrEqual(CLIMAX_OUTRO_WORLD_HEIGHT);
        }
      }
    }

    // 6D. null / undefined / partial Graphics never throw across all 3 modules
    const act2Ctrl = new ClimaxVictoryOutroController();
    act2Ctrl.start(true, A11Y_FLASH_ON);
    const act2Snap = act2Ctrl.update(2200, A11Y_FLASH_ON);
    const partialGraphicsList = [
      null,
      undefined,
      {},
      { fillStyle: () => {} },
      { fillStyle: () => {}, fillRect: () => {} },
    ] as const;
    for (const partialG of partialGraphicsList) {
      expect(() =>
        drawEmberSpitterTelegraph(
          partialG as unknown as AshlingVisualGraphicsLike,
          270,
          325,
          14,
          rangedActive,
          200,
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        ),
      ).not.toThrow();
      expect(() =>
        drawVolatileBreachTelegraph(
          partialG as unknown as AshlingVisualGraphicsLike,
          270,
          700,
          12,
          820,
          volatileActive,
          200,
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        ),
      ).not.toThrow();
      expect(() =>
        drawClimaxTideRecede(
          partialG as unknown as VictoryOutroGraphicsLike,
          act2Snap,
          A11Y_FLASH_ON,
        ),
      ).not.toThrow();
      expect(() =>
        drawClimaxVictoryCrest(partialG as unknown as VictoryOutroGraphicsLike, {
          alpha: 1,
          scale: 1,
          accessibility: A11Y_FLASH_ON,
        }),
      ).not.toThrow();
    }
  });

  it('7. Canvas2D fallback (no fillTriangle) parity across all 3 modules (0 strokePath, finite vertices, area/bbox parity vs WebGL)', () => {
    // 7A. rangedTelegraph Canvas2D vs WebGL area & bbox parity (interior + clipped)
    const rangedState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.92,
      imminent: true,
      ticksRemaining: 3,
    };
    for (const [label, cx, cy] of [
      ['interior', 270, 325],
      ['clippedLeft', 52, 325],
    ] as const) {
      const wglRes = assertExactFastVsBaselineParity(
        `c2dParity:ranged:${label}`,
        (g) => {
          drawEmberSpitterTelegraph(g, cx, cy, 14, rangedState, 250, HIGHWAY_CLIP, A11Y_FLASH_ON);
        },
        { expectAllTrisDirect: true },
      );
      const c2d = createCanvas2DMock();
      drawEmberSpitterTelegraph(c2d.gfx, cx, cy, 14, rangedState, 250, HIGHWAY_CLIP, A11Y_FLASH_ON);
      expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls).toBe(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
      expect(c2d.stats.fillStyleCalls).toBe(wglRes.fillStyleCalls);

      const bb = computeCapturedBBox(wglRes.snap);
      expect(c2d.stats.minX).toBeCloseTo(bb.minX, 3);
      expect(c2d.stats.maxX).toBeCloseTo(bb.maxX, 3);
      expect(c2d.stats.minY).toBeCloseTo(bb.minY, 3);
      expect(c2d.stats.maxY).toBeCloseTo(bb.maxY, 3);
      expect(c2d.stats.totalPolyArea).toBeCloseTo(computeCapturedTriangleArea(wglRes.snap), 2);
    }

    // 7B. volatileTelegraph Canvas2D vs WebGL area & bbox parity (interior + clipped)
    const volatileState: VolatileBreachTelegraphState = {
      active: true,
      urgency: 0.88,
      imminent: true,
      etaSec: 0.26,
      distToDefensePx: 29.5,
    };
    for (const [label, cx, cy] of [
      ['interior', 270, 710],
      ['clippedRight', 488, 720],
    ] as const) {
      const wglRes = assertExactFastVsBaselineParity(
        `c2dParity:volatile:${label}`,
        (g) => {
          drawVolatileBreachTelegraph(g, cx, cy, 12, 820, volatileState, 250, HIGHWAY_CLIP, A11Y_FLASH_ON);
        },
        { expectAllTrisDirect: true },
      );
      const c2d = createCanvas2DMock();
      drawVolatileBreachTelegraph(c2d.gfx, cx, cy, 12, 820, volatileState, 250, HIGHWAY_CLIP, A11Y_FLASH_ON);
      expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls).toBe(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
      expect(c2d.stats.fillStyleCalls).toBe(wglRes.fillStyleCalls);

      const bb = computeCapturedBBox(wglRes.snap);
      expect(c2d.stats.minX).toBeCloseTo(bb.minX, 3);
      expect(c2d.stats.maxX).toBeCloseTo(bb.maxX, 3);
      expect(c2d.stats.minY).toBeCloseTo(bb.minY, 3);
      expect(c2d.stats.maxY).toBeCloseTo(bb.maxY, 3);
      expect(c2d.stats.totalPolyArea).toBeCloseTo(computeCapturedTriangleArea(wglRes.snap), 2);
    }

    // 7C. victoryOutro Canvas2D fallback (Act 2 recede, interior & clipped victory crest: exact WebGL fillStyle/bbox/area parity)
    {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, A11Y_FLASH_ON);
      const snapAct2 = ctrl.update(2400, A11Y_FLASH_ON);
      const wglRecede = assertExactFastVsBaselineParity(
        'c2dParity:victoryOutro:recede',
        (g) => {
          drawClimaxTideRecede(g, snapAct2, A11Y_FLASH_ON);
        },
      );
      const c2dRecede = createCanvas2DMock();
      drawClimaxTideRecede(
        c2dRecede.gfx as unknown as VictoryOutroGraphicsLike,
        snapAct2,
        A11Y_FLASH_ON,
      );
      expect(c2dRecede.stats.fillRectCalls).toBe(wglRecede.fillRectCalls);
      expect(c2dRecede.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2dRecede.stats.strokePathCalls).toBe(0);
      expect(c2dRecede.stats.hasNonFinite).toBe(false);
      expect(c2dRecede.stats.fillStyleCalls).toBe(wglRecede.fillStyleCalls);
      const bbRecede = computeCapturedBBox(wglRecede.snap);
      expect(c2dRecede.stats.minX).toBeCloseTo(bbRecede.minX, 3);
      expect(c2dRecede.stats.maxX).toBeCloseTo(bbRecede.maxX, 3);
      expect(c2dRecede.stats.minY).toBeCloseTo(bbRecede.minY, 3);
      expect(c2dRecede.stats.maxY).toBeCloseTo(bbRecede.maxY, 3);
      expect(c2dRecede.stats.totalPolyArea + c2dRecede.stats.totalRectArea).toBeCloseTo(
        computeCapturedTriangleArea(wglRecede.snap),
        1,
      );

      const crestInput = {
        alpha: 1,
        scale: 1,
        visualTimeMs: 420,
        accessibility: A11Y_FLASH_ON,
      };
      const wglCrest = assertExactFastVsBaselineParity(
        'c2dParity:victoryOutro:crest',
        (g) => {
          drawClimaxVictoryCrest(g, crestInput);
        },
      );
      const c2dCrest = createCanvas2DMock();
      drawClimaxVictoryCrest(c2dCrest.gfx as unknown as VictoryOutroGraphicsLike, crestInput);
      expect(c2dCrest.stats.fillRectCalls).toBe(wglCrest.fillRectCalls);
      expect(c2dCrest.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2dCrest.stats.strokePathCalls).toBe(0);
      expect(c2dCrest.stats.hasNonFinite).toBe(false);
      expect(c2dCrest.stats.fillStyleCalls).toBe(wglCrest.fillStyleCalls);
      const bbCrest = computeCapturedBBox(wglCrest.snap);
      expect(c2dCrest.stats.minX).toBeCloseTo(bbCrest.minX, 3);
      expect(c2dCrest.stats.maxX).toBeCloseTo(bbCrest.maxX, 3);
      expect(c2dCrest.stats.minY).toBeCloseTo(bbCrest.minY, 3);
      expect(c2dCrest.stats.maxY).toBeCloseTo(bbCrest.maxY, 3);
      expect(c2dCrest.stats.totalPolyArea + c2dCrest.stats.totalRectArea).toBeCloseTo(
        computeCapturedTriangleArea(wglCrest.snap),
        1,
      );

      const crestClipInput = {
        centerX: 16,
        centerY: 180,
        scale: 1,
        alpha: 1,
        visualTimeMs: 420,
        accessibility: A11Y_FLASH_ON,
      };
      const wglCrestClip = assertExactFastVsBaselineParity(
        'c2dParity:victoryOutro:crestClip',
        (g) => {
          drawClimaxVictoryCrest(g, crestClipInput);
        },
        { expectDirectQuadOrFan: false },
      );
      const c2dCrestClip = createCanvas2DMock();
      drawClimaxVictoryCrest(c2dCrestClip.gfx as unknown as VictoryOutroGraphicsLike, crestClipInput);
      expect(c2dCrestClip.stats.fillRectCalls).toBe(wglCrestClip.fillRectCalls);
      expect(c2dCrestClip.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2dCrestClip.stats.strokePathCalls).toBe(0);
      expect(c2dCrestClip.stats.hasNonFinite).toBe(false);
      expect(c2dCrestClip.stats.fillStyleCalls).toBe(wglCrestClip.fillStyleCalls);
      const bbCrestClip = computeCapturedBBox(wglCrestClip.snap);
      expect(c2dCrestClip.stats.minX).toBeCloseTo(bbCrestClip.minX, 3);
      expect(c2dCrestClip.stats.maxX).toBeCloseTo(bbCrestClip.maxX, 3);
      expect(c2dCrestClip.stats.minY).toBeCloseTo(bbCrestClip.minY, 3);
      expect(c2dCrestClip.stats.maxY).toBeCloseTo(bbCrestClip.maxY, 3);
      expect(c2dCrestClip.stats.totalPolyArea + c2dCrestClip.stats.totalRectArea).toBeCloseTo(
        computeCapturedTriangleArea(wglCrestClip.snap),
        1,
      );
    }
  });
});
