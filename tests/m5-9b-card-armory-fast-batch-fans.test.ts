import { describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';

interface DirectFastBatchTelemetry {
  quadHits: number;
  quadTris: number;
  pentagonHits: number;
  pentagonTris: number;
  fanHits: number;
  fanTris: number;
  fanCounts: number[];
}

const directTelemetry: DirectFastBatchTelemetry = {
  quadHits: 0,
  quadTris: 0,
  pentagonHits: 0,
  pentagonTris: 0,
  fanHits: 0,
  fanTris: 0,
  fanCounts: [],
};

function resetDirectTelemetry(): void {
  directTelemetry.quadHits = 0;
  directTelemetry.quadTris = 0;
  directTelemetry.pentagonHits = 0;
  directTelemetry.pentagonTris = 0;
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
    tryFillPentagonFanFastBatch(
      gfx: unknown,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
      x4: number,
      y4: number,
    ): boolean {
      const ok = actual.tryFillPentagonFanFastBatch(gfx, x0, y0, x1, y1, x2, y2, x3, y3, x4, y4);
      if (ok) {
        directTelemetry.pentagonHits += 1;
        directTelemetry.pentagonTris += 3;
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
  tryFillConvexPolyFanFastBatch,
} from '../src/render/fastGraphicsBatch';
import {
  VISUAL_CARD_ARCHETYPES,
  VISUAL_CARD_RARITIES,
  drawArcChainBolt,
  drawArchetypeVectorIcon,
  drawAsherExpansionMarkers,
  drawUpgradeCardChrome,
  drawWorldDeployable,
  fillPolyDisk,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
  type UpgradeCardChromeParams,
} from '../src/render/cardFaceVisuals';
import {
  drawArmoryOwnedBonusBadge,
  drawTurretShowcaseModal,
} from '../src/game/armoryShowcaseRenderer';
import { TurretShowcaseController } from '../src/game/turretShowcase';
import { drawTouchAimTether } from '../src/game/onboardingTouchRenderer';
import type { GraphicsLike } from '../src/render/turretVisuals';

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
  const vertexCapacity = opts?.vertexCapacity ?? 32_000;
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
      counters.fillTriangleWrapperCalls += 1;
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

  // Track fillTriangle wrapper calls on the fast path WITHOUT overriding gfx.fillTriangle
  // unless forceFillTriangleFallback is requested (overriding gfx.fillTriangle intentionally
  // causes resolveDirectFastBatchState to reject so 100% of draws fall back to fillTriangle).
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
  };
  const check = (v: number): void => {
    if (!Number.isFinite(v)) {
      stats.hasNonFinite = true;
    }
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
      check(x);
      check(y);
      check(w);
      check(h);
      stats.fillRectCalls += 1;
      return gfx;
    },
    beginPath() {
      return gfx;
    },
    moveTo(x: number, y: number) {
      check(x);
      check(y);
      stats.vertexCount += 1;
      return gfx;
    },
    lineTo(x: number, y: number) {
      check(x);
      check(y);
      stats.vertexCount += 1;
      return gfx;
    },
    closePath() {
      return gfx;
    },
    fillPath() {
      stats.fillPathCalls += 1;
      return gfx;
    },
    strokePath() {
      stats.strokePathCalls += 1;
      return gfx;
    },
  };
  expect('fillTriangle' in gfx).toBe(false);
  return { gfx, stats };
}

type CombinedGraphics = ProceduralGraphicsLike & GraphicsLike;

function assertFastVsFallbackParity(
  label: string,
  drawFn: (g: CombinedGraphics) => void,
  opts?: {
    expectZeroFallbackTris?: boolean;
    expectDirectTris?: boolean;
    camMatrix?: { a: number; b: number; c: number; d: number; e: number; f: number };
  },
) {
  const fastH = createWebGLFastHarness({ camMatrix: opts?.camMatrix });
  const refH = createWebGLFastHarness({
    forceFillTriangleFallback: true,
    camMatrix: opts?.camMatrix,
  });

  resetDirectTelemetry();
  drawFn(fastH.gfx as unknown as CombinedGraphics);
  const fastTelemetry = {
    quadHits: directTelemetry.quadHits,
    quadTris: directTelemetry.quadTris,
    pentagonHits: directTelemetry.pentagonHits,
    pentagonTris: directTelemetry.pentagonTris,
    fanHits: directTelemetry.fanHits,
    fanTris: directTelemetry.fanTris,
    fanCounts: [...directTelemetry.fanCounts],
  };
  const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;

  resetDirectTelemetry();
  drawFn(refH.gfx as unknown as CombinedGraphics);
  const refTelemetry = {
    quadHits: directTelemetry.quadHits,
    pentagonHits: directTelemetry.pentagonHits,
    fanHits: directTelemetry.fanHits,
  };
  const refStats = getFastWebGLGraphicsBatchStats(refH.gfx)!;

  expect(fastStats, `${label}: fast batch installed`).not.toBeNull();
  expect(fastStats.triCount, `${label}: emitted > 0 triangles`).toBeGreaterThan(0);
  expect(fastStats.hasFastSeg, `${label}: hasFastSeg === true`).toBe(true);
  expect(fastStats.hasLegacySeg, `${label}: 0 legacy segments`).toBe(false);
  expect(fastStats.legacyCmdCount, `${label}: 0 legacy cmds`).toBe(0);
  expect(fastH.gfx.commandBuffer.length, `${label}: 0 commandBuffer churn`).toBe(0);
  expect(fastH.counters.strokePathCalls, `${label}: 0 WebGL strokePath`).toBe(0);
  expect(fastH.counters.fillPathCalls, `${label}: 0 WebGL fillPath`).toBe(0);

  const directTris =
    fastTelemetry.quadTris + fastTelemetry.pentagonTris + fastTelemetry.fanTris;
  if (opts?.expectDirectTris !== false) {
    expect(directTris, `${label}: direct fast batch emitted triangles`).toBeGreaterThan(0);
  }
  expect(
    refTelemetry.quadHits + refTelemetry.pentagonHits + refTelemetry.fanHits,
    `${label}: forced fallback bypassed direct emitters`,
  ).toBe(0);

  // Non-rect triangles = triCount - fillRectWrapperCalls * 2 (each visible rect adds 2 tris).
  // Under forced fallback, EVERY non-rect triangle invoked gfx.fillTriangle!
  const fallbackTrisOnFast = refH.counters.fillTriangleWrapperCalls - directTris;
  expect(fallbackTrisOnFast, `${label}: non-negative single-tri residual`).toBeGreaterThanOrEqual(0);
  if (opts?.expectZeroFallbackTris) {
    expect(
      fallbackTrisOnFast,
      `${label}: 0 fallback fillTriangle wrapper calls (100% direct fast-batch)`,
    ).toBe(0);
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
  expect(fastSnap.vertexCount, `${label}: vertexCount parity`).toBe(refSnap.vertexCount);
  expect(fastSnap.vertexCount, `${label}: vertexCount === triCount * 3`).toBe(
    fastStats.triCount * 3,
  );
  expect(Array.from(fastSnap.u32), `${label}: exact packed uint32 color/alpha parity`).toEqual(
    Array.from(refSnap.u32),
  );
  expect(Array.from(fastSnap.f32), `${label}: exact float32 vertex parity`).toEqual(
    Array.from(refSnap.f32),
  );

  return {
    triCount: fastStats.triCount,
    directTris,
    fallbackTrisOnFast,
    refFillTriangleCalls: refH.counters.fillTriangleWrapperCalls,
    ...fastTelemetry,
  };
}

describe('[M5-9B / #361 Part 6] Direct WebGL Fast-Batch Fans: cardFaceVisuals, armoryShowcaseRenderer & onboardingTouchRenderer', () => {
  it('1. cardFaceVisuals.ts: fillPolyDisk routes 6/8/12/16/24-gon fans with 0 fallback fillTriangle calls & exact Float32/Uint32 parity', () => {
    const rotatedMat = { a: 0.94, b: 0.34, c: -0.34, d: 0.94, e: 12, f: -8 };
    const res = assertFastVsFallbackParity(
      'cardFaceVisuals:fillPolyDisk:allTables',
      (g) => {
        g.fillStyle(0xf59e0b, 0.92);
        fillPolyDisk(g, 120, 180, 14, 6);
        fillPolyDisk(g, 160, 180, 16, 8);
        fillPolyDisk(g, 200, 180, 18, 12);
        fillPolyDisk(g, 240, 180, 20, 16);
        fillPolyDisk(g, 280, 180, 22, 24);
      },
      { expectZeroFallbackTris: true, camMatrix: rotatedMat },
    );
    expect(res.fanCounts).toEqual([6, 8, 12, 16, 24]);
    expect(res.triCount).toBe((6 - 2) + (8 - 2) + (12 - 2) + (16 - 2) + (24 - 2));
    expect(res.refFillTriangleCalls).toBe(res.triCount);

    // [Audit R56 #3 P1] High-coordinate (> 65_536) fails closed cleanly in fillPolyDisk (cardFaceVisuals.ts b14483b2)
    // with 0 triangles & 0 legacy fallback segments, and tryFillConvexPolyFanFastBatch rejects > 65_536 directly.
    const highH = createWebGLFastHarness();
    highH.gfx.fillStyle(0xf59e0b, 1);
    fillPolyDisk(highH.gfx as unknown as ProceduralGraphicsLike, 70_000, 200, 16, 8);
    const highStats = getFastWebGLGraphicsBatchStats(highH.gfx)!;
    expect(highStats.hasLegacySeg).toBe(false);
    expect(highStats.triCount).toBe(0);
    expect(highH.counters.fillTriangleWrapperCalls).toBe(0);
    expect(
      tryFillConvexPolyFanFastBatch(
        highH.gfx,
        new Float64Array([70_000, 200, 70_016, 200, 70_000, 216]),
        3,
      ),
    ).toBe(false);
  });

  it('2. cardFaceVisuals.ts: drawArchetypeVectorIcon routes all 6 archetypes (fillPolyDisk, pierce spearhead quad, fillFlatHex, fillConvexQuad, fillDiamond, fillConvexTablePoly) with bit-for-bit parity', () => {
    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      const res = assertFastVsFallbackParity(
        `cardFaceVisuals:icon:${archetype}`,
        (g) => {
          drawArchetypeVectorIcon(g, archetype, 270, 320, 22, 0x38bdf8);
        },
        {
          // summon also renders 2 single-triangle spire tips via fillSingleTriangle
          expectZeroFallbackTris: archetype !== 'summon',
        },
      );
      if (archetype === 'summon') {
        expect(res.fallbackTrisOnFast).toBe(2);
        expect(res.fanHits).toBeGreaterThanOrEqual(1);
      } else if (archetype === 'pierce') {
        expect(res.quadHits).toBeGreaterThanOrEqual(1);
      } else if (archetype === 'blast') {
        expect(res.fanCounts).toContain(6);
        expect(res.quadHits).toBe(4);
      } else if (archetype === 'shield') {
        expect(res.fanCounts).toContain(6);
      }
    }
  });

  it('3. cardFaceVisuals.ts: drawUpgradeCardChrome routes fillChamferedCard, fillChamferedPill, fillFlatHex, fillDiamond, fillConvexQuad & both header/left-stripe quad+pentagon branches with bit-for-bit parity', () => {
    const rotatedMat = { a: 0.98, b: -0.2, c: 0.2, d: 0.98, e: 6, f: 4 };
    let observedPentagons = 0;
    let observedQuads = 0;
    let observedChamferedCard6 = 0;
    let observedChamferedPill8 = 0;

    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      for (const rarity of VISUAL_CARD_RARITIES) {
        const baseParams: UpgradeCardChromeParams = {
          x: 40,
          y: 180,
          w: 460,
          h: 164,
          chamfer: 12,
          archetype,
          rarity,
          isHovered: rarity === 'relic',
          isFieldTuning: rarity === 'rare',
          hasSynergy: true,
          hasSameArchetype: rarity === 'relic',
          flashEnabled: true,
          flashIntensity: 0.85,
          visualTimeMs: 420,
        };
        const res = assertFastVsFallbackParity(
          `cardChrome:std:${archetype}:${rarity}`,
          (g) => {
            drawUpgradeCardChrome(g, baseParams);
          },
          {
            expectZeroFallbackTris: archetype !== 'summon',
            camMatrix: rotatedMat,
          },
        );
        observedPentagons += res.pentagonHits;
        observedQuads += res.quadHits;
        observedChamferedCard6 += res.fanCounts.filter((c) => c === 6).length;
        observedChamferedPill8 += res.fanCounts.filter((c) => c === 8).length;
      }
    }

    // Exercise 0 < c < stripeW (5-vertex pentagon left stripe) & headerCut >= headerH (4-vertex quad header)
    const smallChamferStripe = assertFastVsFallbackParity(
      'cardChrome:smallChamferLeftStripePentagon',
      (g) => {
        drawUpgradeCardChrome(g, {
          x: 40,
          y: 180,
          w: 240,
          h: 164,
          chamfer: 5,
          archetype: 'thermal',
          rarity: 'common',
          isHovered: false,
          isFieldTuning: false,
          hasSynergy: false,
          flashEnabled: false,
          flashIntensity: 0,
          visualTimeMs: 0,
        });
      },
      { expectZeroFallbackTris: true },
    );
    // Header (pentagon) + left stripe (pentagon) = 2 pentagon hits
    expect(smallChamferStripe.pentagonHits).toBe(2);

    const shortHeaderQuad = assertFastVsFallbackParity(
      'cardChrome:shortHeaderQuad',
      (g) => {
        drawUpgradeCardChrome(g, {
          x: 40,
          y: 180,
          w: 180,
          h: 60,
          chamfer: 21,
          archetype: 'thermal',
          rarity: 'common',
          isHovered: false,
          isFieldTuning: false,
          hasSynergy: false,
          flashEnabled: false,
          flashIntensity: 0,
          visualTimeMs: 0,
        });
      },
      { expectZeroFallbackTris: true },
    );
    // Header (quad, headerCut === headerH) + left stripe (quad, c >= stripeW) -> 0 pentagons, >= 2 quads
    expect(shortHeaderQuad.pentagonHits).toBe(0);
    expect(shortHeaderQuad.quadHits).toBeGreaterThanOrEqual(2);

    expect(observedPentagons).toBeGreaterThan(0);
    expect(observedQuads).toBeGreaterThan(0);
    expect(observedChamferedCard6).toBeGreaterThan(0);
    expect(observedChamferedPill8).toBeGreaterThan(0);
  });

  it('4. cardFaceVisuals.ts: hot combat deployables & clipped diamonds (full quad + single-half clipped 3-vert fan) emit 0 fallback fillTriangle calls with exact Float32/Uint32 parity', () => {
    const deployables = [
      { kind: 'shoulder_autocannon', x: 64, y: 420, radius: 14, side: -1 as const, remainingTicks: 300, maxTicks: 600, relayCooldownTicks: 0, ammoCharges: 5, maxAmmoCharges: 8 },
      { kind: 'arc_pylon', x: 270, y: 360, radius: 16, side: 0 as const, remainingTicks: 240, maxTicks: 480, relayCooldownTicks: 12 },
      { kind: 'thermal_sink_tower', x: 180, y: 460, radius: 15, side: 0 as const, remainingTicks: 200, maxTicks: 400, relayCooldownTicks: 0, actionCooldownTicks: 4 },
      { kind: 'gravity_barricade', x: 360, y: 500, radius: 16, side: 1 as const, remainingTicks: 200, maxTicks: 400, relayCooldownTicks: 0, hp: 70, maxHp: 95 },
      { kind: 'custom_fallback_unit', x: 240, y: 540, radius: 14, side: 0 as const, remainingTicks: 100, maxTicks: 200, relayCooldownTicks: 0 },
    ];
    for (const dep of deployables) {
      assertFastVsFallbackParity(
        `deployable:${dep.kind}`,
        (g) => {
          drawWorldDeployable(g, dep, {
            flashEnabled: true,
            flashIntensity: 0.9,
            visualTimeMs: 420,
            reducedMotion: false,
          });
        },
        { expectZeroFallbackTris: true },
      );
    }

    // Exercise fillClippedDiamondRect across full interior diamond, right-half-only clip, and left-half-only clip
    const markerInput = { ruptureActive: true, emberCharges: 3, arcAnchorActive: true };
    const fullClip: ClipBoundsRect = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
    assertFastVsFallbackParity(
      'markers:fullClip',
      (g) => {
        drawAsherExpansionMarkers(g, 270, 360, 18, markerInput, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: fullClip,
        });
      },
      { expectZeroFallbackTris: true },
    );
    const rightHalfRes = assertFastVsFallbackParity(
      'markers:rightHalfClipDiamond',
      (g) => {
        drawAsherExpansionMarkers(g, 270, 360, 18, markerInput, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: { minX: 270, maxX: 490, minY: 74, maxY: 820 },
        });
      },
      { expectZeroFallbackTris: true },
    );
    expect(rightHalfRes.fanCounts).toContain(3);

    const leftHalfRes = assertFastVsFallbackParity(
      'markers:leftHalfClipDiamond',
      (g) => {
        drawAsherExpansionMarkers(g, 270, 360, 18, markerInput, {
          flashEnabled: true,
          flashIntensity: 1,
          clipBounds: { minX: 50, maxX: 270, minY: 74, maxY: 820 },
        });
      },
      { expectZeroFallbackTris: true },
    );
    expect(leftHalfRes.fanCounts).toContain(3);

    assertFastVsFallbackParity(
      'arcChainBolt:clipped',
      (g) => {
        drawArcChainBolt(g, 60, 260, 270, 360, {
          viaPylon: true,
          stormPylon: true,
          alpha: 0.95,
          flashEnabled: true,
          flashIntensity: 0.9,
          seed: 7,
          clipBounds: fullClip,
        });
      },
      { expectZeroFallbackTris: true },
    );
  });

  it('5. armoryShowcaseRenderer.ts: drawArmoryOwnedBonusBadge (0 fallback calls) & drawTurretShowcaseModal across all 6 turrets route fillQuad + fillPolyDisk via fast batch with exact Float32/Uint32 parity', () => {
    const badgeRes = assertFastVsFallbackParity(
      'armoryShowcase:ownedBonusBadge',
      (g) => {
        drawArmoryOwnedBonusBadge(g, { x: 24, y: 190, w: 234, h: 68 });
      },
      { expectZeroFallbackTris: true },
    );
    expect(badgeRes.quadHits).toBe(2);

    const turretIds = Object.keys(TURRET_BY_ID) as TurretId[];
    const rotatedMat = { a: 0.96, b: 0.28, c: -0.28, d: 0.96, e: 10, f: -6 };

    for (const turretId of turretIds) {
      const ctrl = new TurretShowcaseController();
      ctrl.open(turretId, 'preview');
      // Advance simulation ~1.4s so projectiles, hit sparks, rings, armored dummy & burn zones are active
      for (let i = 0; i < 84; i += 1) {
        ctrl.step(16.6667);
      }
      const state = ctrl.getRenderState();
      const res = assertFastVsFallbackParity(
        `armoryShowcase:modal:${turretId}`,
        (g) => {
          drawTurretShowcaseModal(g, state, {
            flashEnabled: true,
            flashIntensity: 0.9,
            visualTimeMs: 420,
            launchButtonTone: 'amber',
            showTurretSwitchers: true,
            activeTurretIndex: 0,
            turretCount: 6,
            equippedTurretIndex: 0,
            unlockedTurretMask: 0x3f,
            affordableTurretMask: 0,
            isTouchMode: true,
            switchPulseDir: 1,
            switchPulseRatio: 0.6,
            reducedMotion: false,
          });
        },
        { camMatrix: rotatedMat },
      );
      expect(res.quadHits, `${turretId}: fillQuad routed via tryFillQuadFastBatch`).toBeGreaterThan(0);
      expect(res.fanHits, `${turretId}: fillPolyDisk routed via tryFillConvexPolyFanFastBatch`).toBeGreaterThan(0);
      expect(res.fanCounts, `${turretId}: 8-vertex disk fans emitted`).toContain(8);
    }
  });

  it('6. onboardingTouchRenderer.ts: drawTouchAimTether routes both backing & foreground contact diamonds via tryFillQuadFastBatch with 0 fallback fillTriangle calls & exact Float32/Uint32 parity', () => {
    const rotatedMat = { a: 0.95, b: -0.31, c: 0.31, d: 0.95, e: 14, f: -10 };
    const cases = [
      { label: 'flashOff', finger: { x: 270, y: 500, aimX: 270, aimY: 458 }, flashEnabled: false, flashIntensity: 0 },
      { label: 'flash50', finger: { x: 270, y: 500, aimX: 270, aimY: 458 }, flashEnabled: true, flashIntensity: 0.5 },
      { label: 'flash100', finger: { x: 270, y: 500, aimX: 270, aimY: 458 }, flashEnabled: true, flashIntensity: 1.0 },
      { label: 'edgeClamped', finger: { x: -40, y: -20, aimX: 620, aimY: 1100 }, flashEnabled: true, flashIntensity: 0.8 },
      { label: 'zeroDistContact', finger: { x: 270, y: 300, aimX: 270, aimY: 300 }, flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    for (const tc of cases) {
      const res = assertFastVsFallbackParity(
        `onboardingTouch:tether:${tc.label}`,
        (g) => {
          drawTouchAimTether(g, tc.finger, tc.flashEnabled, tc.flashIntensity);
        },
        { expectZeroFallbackTris: true, camMatrix: rotatedMat },
      );
      expect(res.quadHits, `${tc.label}: 2 diamonds = 2 fast-batch quad hits`).toBe(2);
      expect(res.refFillTriangleCalls, `${tc.label}: forced fallback called fillTriangle 4 times`).toBe(4);
    }
  });

  it('7. Canvas2D fallback (no fillTriangle) & null/NaN/degenerate safety remain unchanged across all 3 modules', () => {
    const c2d = createCanvas2DMock();
    const g2d = c2d.gfx as unknown as ProceduralGraphicsLike;

    // cardFaceVisuals Canvas2D draws cleanly with 0 non-finite coords and uses fillPath
    g2d.fillStyle(0xf59e0b, 0.9);
    fillPolyDisk(g2d, 120, 180, 14, 12);
    for (const archetype of VISUAL_CARD_ARCHETYPES) {
      drawArchetypeVectorIcon(g2d, archetype, 270, 320, 20, 0x38bdf8);
    }
    drawUpgradeCardChrome(g2d, {
      x: 40,
      y: 180,
      w: 460,
      h: 164,
      chamfer: 10,
      archetype: 'pierce',
      rarity: 'relic',
      isHovered: true,
      isFieldTuning: false,
      hasSynergy: true,
      flashEnabled: true,
      flashIntensity: 0.8,
      visualTimeMs: 300,
    });
    drawWorldDeployable(
      g2d,
      {
        kind: 'shoulder_autocannon',
        x: 70,
        y: 420,
        radius: 14,
        side: -1,
        remainingTicks: 200,
        maxTicks: 400,
        relayCooldownTicks: 0,
      },
      { flashEnabled: true, flashIntensity: 0.8, visualTimeMs: 250 },
    );
    drawAsherExpansionMarkers(
      g2d,
      270,
      360,
      18,
      { ruptureActive: true, emberCharges: 3, arcAnchorActive: true },
      { flashEnabled: true, flashIntensity: 1, clipBounds: { minX: 270, maxX: 490, minY: 74, maxY: 820 } },
    );

    expect(c2d.stats.hasNonFinite).toBe(false);
    expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);

    // Null / NaN / degenerate fail-closed checks on WebGL fast-batch harness
    const fastH = createWebGLFastHarness();
    const g = fastH.gfx as unknown as CombinedGraphics;
    expect(() => fillPolyDisk(null as unknown as ProceduralGraphicsLike, 100, 100, 12, 8)).not.toThrow();
    expect(() => fillPolyDisk(g, Number.NaN, 100, 12, 8)).not.toThrow();
    expect(() => fillPolyDisk(g, 100, 100, -5, 8)).not.toThrow();
    expect(() => drawUpgradeCardChrome(g, null as unknown as UpgradeCardChromeParams)).not.toThrow();
    expect(() =>
      drawUpgradeCardChrome(g, {
        x: Number.NaN,
        y: 100,
        w: 200,
        h: 100,
        chamfer: 10,
        archetype: 'thermal',
        rarity: 'common',
        isHovered: false,
        isFieldTuning: false,
        hasSynergy: false,
        flashEnabled: false,
        flashIntensity: 0,
        visualTimeMs: 0,
      }),
    ).not.toThrow();
    expect(() => drawArmoryOwnedBonusBadge(g, { x: Number.NaN, y: 0, w: 0, h: 0 })).not.toThrow();
    expect(() => drawTouchAimTether(g, null, true, 1)).not.toThrow();
    expect(() =>
      drawTouchAimTether(g, { x: Number.NaN, y: 200, aimX: 200, aimY: 160 }, true, 1),
    ).not.toThrow();
    expect(() =>
      drawTouchAimTether(g, { x: 200, y: Number.POSITIVE_INFINITY, aimX: 200, aimY: 160 }, true, 1),
    ).not.toThrow();

    const stats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;
    expect(stats.triCount).toBe(0);
    expect(stats.hasLegacySeg).toBe(false);
    expect(fastH.counters.fillStyleCalls).toBe(0);
  });
});
