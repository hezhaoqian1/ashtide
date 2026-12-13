import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
  tryFillConvexPolyFanFastBatch,
  tryFillPentagonFanFastBatch,
  tryFillQuadFastBatch,
  tryFillStarPolyFastBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  createFillStyleBatchScratch,
  emitSwarmLodWedgeFast,
  fillThickLineBatched,
} from '../src/render/graphicsBatch.ts';
import {
  fillStarPolyFast,
  fillStyledConvexPolyFast,
  fillStyledQuadFast,
} from '../src/render/ashlingVisuals.ts';
import type { TurretClipBounds } from '../src/render/turretVisuals.ts';

interface CapturedVertexBuffer {
  f32: Float32Array;
  u32: Uint32Array;
  vertexCount: number;
}

function createWebGLFastHarness(
  camMatrix?: {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: number;
  },
  opts?: { vertexCapacity?: number; textureUnit?: number },
) {
  const mat = camMatrix ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const vertexCapacity = opts?.vertexCapacity ?? 6000;
  const textureUnit = opts?.textureUnit ?? 0;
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
      pipeline.currentUnit = textureUnit;
      return textureUnit;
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
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      gfx.commandBuffer.push(6, lineWidth, color, alpha);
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
      gfx.commandBuffer.push(9);
      return gfx;
    },
    renderWebGL() {},
    renderCanvas() {},
    preDestroy() {},
  };

  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

  const renderAndSnapshot = (): CapturedVertexBuffer => {
    flushedChunks.length = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    (gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
      renderer,
      gfx,
      camera,
    );
    pipeline.flush();
    expect(flushedChunks).toHaveLength(1);
    return flushedChunks[0]!;
  };

  const renderAndCollectAll = (): CapturedVertexBuffer & { chunkCount: number } => {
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
    return {
      f32: mergedF32,
      u32: mergedU32,
      vertexCount: totalVerts,
      chunkCount: flushedChunks.length,
    };
  };

  return { gfx, pipeline, renderer, camera, renderAndSnapshot, renderAndCollectAll };
}

describe('Commit C3: FastGraphicsBatch direct poly/quad/star emitters & pure-triangle emit paths', () => {
  it('produces bit-for-bit identical WebGL vertex buffers across identity, scaled/translated, rotated, and mixed rect+triangle runs', () => {
    const matrices = [
      { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, // identity
      { a: 2, b: 0, c: 0, d: 1.5, e: 14, f: -9 }, // axis-aligned scaled/translated
      { a: 0.866, b: 0.5, c: -0.5, d: 0.866, e: 25, f: 40 }, // rotated
    ];

    const octVerts = new Float64Array([
      100, 100, 120, 95, 138, 110, 140, 130, 125, 148, 102, 150, 88, 134, 86, 112,
    ]);
    const starVerts = new Float64Array([
      200, 180, 212, 198, 232, 202, 216, 216, 222, 238, 200, 226, 178, 238, 184, 216,
    ]);

    for (const mat of matrices) {
      const refH = createWebGLFastHarness(mat);
      const fastH = createWebGLFastHarness(mat);

      // Reference: standard g.fillTriangle + g.fillRect calls
      refH.gfx.fillStyle(0xf2a649, 0.85);
      for (let i = 1; i < 7; i += 1) {
        refH.gfx.fillTriangle(
          octVerts[0]!,
          octVerts[1]!,
          octVerts[i * 2]!,
          octVerts[i * 2 + 1]!,
          octVerts[(i + 1) * 2]!,
          octVerts[(i + 1) * 2 + 1]!,
        );
      }
      refH.gfx.fillStyle(0x60a5fa, 0.9);
      refH.gfx.fillTriangle(50, 60, 90, 65, 88, 82);
      refH.gfx.fillTriangle(50, 60, 88, 82, 48, 77);
      // Mixed rect + triangle in the SAME color run (must preserve TRI_KIND_RECT_TAIL UVs!)
      refH.gfx.fillRect(300, 310, 40, 24);
      for (let i = 0; i < 8; i += 1) {
        const next = (i + 1) % 8;
        refH.gfx.fillTriangle(
          200,
          210,
          starVerts[i * 2]!,
          starVerts[i * 2 + 1]!,
          starVerts[next * 2]!,
          starVerts[next * 2 + 1]!,
        );
      }

      // Fast direct batch emitters
      fastH.gfx.fillStyle(0xf2a649, 0.85);
      expect(tryFillConvexPolyFanFastBatch(fastH.gfx, octVerts, 8)).toBe(true);
      fastH.gfx.fillStyle(0x60a5fa, 0.9);
      expect(tryFillQuadFastBatch(fastH.gfx, 50, 60, 90, 65, 88, 82, 48, 77)).toBe(true);
      fastH.gfx.fillRect(300, 310, 40, 24);
      expect(tryFillStarPolyFastBatch(fastH.gfx, 200, 210, starVerts, 8)).toBe(true);

      const refSnap = refH.renderAndSnapshot();
      const fastSnap = fastH.renderAndSnapshot();
      expect(fastSnap.vertexCount).toBe(refSnap.vertexCount);
      expect(Array.from(fastSnap.u32)).toEqual(Array.from(refSnap.u32));
      expect(Array.from(fastSnap.f32)).toEqual(Array.from(refSnap.f32));
    }
  });

  it('enforces all fast-batch safety guards (spied fillTriangle bypass, out-of-range/NaN/non-number, active path, shrink hysteresis, preDestroy)', () => {
    const h = createWebGLFastHarness();
    const quadVerts = new Float64Array([10, 10, 30, 10, 30, 30, 10, 30]);

    // 1. No fillStyle yet -> canFastWrite === false -> returns false cleanly
    expect(tryFillConvexPolyFanFastBatch(h.gfx, quadVerts, 4)).toBe(false);
    expect(tryFillQuadFastBatch(h.gfx, 10, 10, 30, 10, 30, 30, 10, 30)).toBe(false);
    expect(tryFillStarPolyFastBatch(h.gfx, 20, 20, quadVerts, 4)).toBe(false);

    h.gfx.fillStyle(0xffffff, 1);

    // 2. Out-of-range, NaN, Infinity, non-number, bad count -> fail closed (return false)
    expect(tryFillQuadFastBatch(h.gfx, 70000, 10, 30, 10, 30, 30, 10, 30)).toBe(false);
    expect(tryFillQuadFastBatch(h.gfx, Number.NaN, 10, 30, 10, 30, 30, 10, 30)).toBe(false);
    expect(
      tryFillQuadFastBatch(h.gfx, null as unknown as number, 10, 30, 10, 30, 30, 10, 30),
    ).toBe(false);
    expect(tryFillConvexPolyFanFastBatch(h.gfx, new Float64Array([0, 0, 1, 1]), 2)).toBe(false);
    expect(tryFillConvexPolyFanFastBatch(h.gfx, quadVerts, 5)).toBe(false);
    expect(tryFillStarPolyFastBatch(h.gfx, Number.POSITIVE_INFINITY, 20, quadVerts, 4)).toBe(false);
    // Late-index NaN / Infinity / > 65536 vertex checks
    expect(tryFillQuadFastBatch(h.gfx, 10, 10, 30, 10, 30, Number.NaN, 10, 30)).toBe(false);
    expect(
      tryFillConvexPolyFanFastBatch(
        h.gfx,
        new Float64Array([10, 10, 30, 10, 30, 30, 10, Number.POSITIVE_INFINITY]),
        4,
      ),
    ).toBe(false);
    expect(
      tryFillStarPolyFastBatch(
        h.gfx,
        20,
        20,
        new Float64Array([10, 10, 30, 10, 70000, 30, 10, 30]),
        4,
      ),
    ).toBe(false);
    expect(getFastWebGLGraphicsBatchStats(h.gfx)?.triCount).toBe(0);

    // 3. Spied gfx.fillTriangle MUST cause direct fast batch to return false so callers invoke the spy!
    const origTri = h.gfx.fillTriangle;
    const spy = vi.spyOn(h.gfx, 'fillTriangle');
    expect(tryFillConvexPolyFanFastBatch(h.gfx, quadVerts, 4)).toBe(false);
    expect(tryFillQuadFastBatch(h.gfx, 10, 10, 30, 10, 30, 30, 10, 30)).toBe(false);
    expect(tryFillStarPolyFastBatch(h.gfx, 20, 20, quadVerts, 4)).toBe(false);
    spy.mockRestore();
    h.gfx.fillTriangle = origTri;

    // 3b. Active path (beginPath -> canFastWrite=false) MUST block all 3 direct emitters until path ends
    h.gfx.beginPath();
    expect(tryFillConvexPolyFanFastBatch(h.gfx, quadVerts, 4)).toBe(false);
    expect(tryFillQuadFastBatch(h.gfx, 10, 10, 30, 10, 30, 30, 10, 30)).toBe(false);
    expect(tryFillStarPolyFastBatch(h.gfx, 20, 20, quadVerts, 4)).toBe(false);
    h.gfx.clear();
    h.gfx.fillStyle(0xffffff, 1);

    // 4. After restoring fillTriangle, fast batch works again; verify run-shrink hysteresis (120 low-usage clears)
    //    preserves runHasRect alignment for mixed rect+tri runs, then preDestroy disables cleanly
    expect(tryFillConvexPolyFanFastBatch(h.gfx, quadVerts, 4)).toBe(true);
    expect(getFastWebGLGraphicsBatchStats(h.gfx)?.triCount).toBe(2);

    // Trigger runCapacity > SHRINK_HIGH_WATERMARK_RUNS (4096) then 120 low-usage clears to fire shrink hysteresis
    for (let i = 0; i < 4200; i += 1) {
      h.gfx.fillStyle((i & 0xffffff) + 1, 1);
      h.gfx.fillRect(10, 10, 4, 4);
    }
    expect(getFastWebGLGraphicsBatchStats(h.gfx)!.runCapacity).toBeGreaterThan(4096);
    for (let f = 0; f < 121; f += 1) {
      h.gfx.clear();
    }
    expect(getFastWebGLGraphicsBatchStats(h.gfx)!.runCapacity).toBe(1024);
    // Verify post-shrink mixed rect + tri run renders exact TRI_KIND_RECT_TAIL UVs without throwing
    h.gfx.fillStyle(0x38bdf8, 1);
    h.gfx.fillRect(20, 30, 40, 20);
    expect(tryFillQuadFastBatch(h.gfx, 100, 100, 120, 100, 120, 120, 100, 120)).toBe(true);
    const postShrinkSnap = h.renderAndSnapshot();
    expect(postShrinkSnap.vertexCount).toBe(12); // 2 rect tris + 2 quad tris = 4 tris = 12 verts
    // Rect tail (tri index 1, vertex 4 -> slot 4*7+2 = u1, vertex 5 -> slot 5*7+3 = v2) has rect-tail UV (1, 0)
    expect(postShrinkSnap.f32[4 * 7 + 2]).toBe(1);
    expect(postShrinkSnap.f32[5 * 7 + 3]).toBe(0);

    h.gfx.preDestroy();
    expect(tryFillConvexPolyFanFastBatch(h.gfx, quadVerts, 4)).toBe(false);
    expect(tryFillQuadFastBatch(h.gfx, 10, 10, 30, 10, 30, 30, 10, 30)).toBe(false);
    expect(tryFillStarPolyFastBatch(h.gfx, 20, 20, quadVerts, 4)).toBe(false);
  });

  it('fillStyledConvexPolyFast and fillStyledQuadFast honor strict-interior fast path, outside/degenerate rejection, and partial clipping parity', () => {
    const bounds: TurretClipBounds = { minX: 40, maxX: 500, minY: 60, maxY: 820 };
    const h = createWebGLFastHarness();
    const g = h.gfx as unknown as Phaser.GameObjects.Graphics;

    // 1. Completely outside -> returns false, emits 0 tris
    const outsideVerts = new Float64Array([5, 100, 20, 100, 20, 120, 5, 120]);
    expect(fillStyledConvexPolyFast(g, outsideVerts, 4, 0xff0000, 1, bounds, false)).toBe(false);
    expect(fillStyledQuadFast(g, 5, 100, 20, 100, 20, 120, 5, 120, 0xff0000, 1, bounds, false)).toBe(
      false,
    );
    expect(getFastWebGLGraphicsBatchStats(h.gfx)?.triCount).toBe(0);

    // 2. Degenerate collinear polygon sitting strictly on minX boundary -> returns false, 0 tris
    const edgeVerts = new Float64Array([40, 100, 40, 120, 40, 140]);
    expect(fillStyledConvexPolyFast(g, edgeVerts, 3, 0xff0000, 1, bounds, false)).toBe(false);
    expect(getFastWebGLGraphicsBatchStats(h.gfx)?.triCount).toBe(0);

    // 3. Strictly interior 6-gon + quad -> fast batch path emits exact 4 + 2 = 6 tris with 1 run
    const insideHex = new Float64Array([
      120, 200, 140, 195, 155, 210, 145, 230, 125, 232, 110, 215,
    ]);
    expect(fillStyledConvexPolyFast(g, insideHex, 6, 0x38bdf8, 0.8, bounds, false)).toBe(true);
    expect(
      fillStyledQuadFast(g, 200, 200, 230, 200, 230, 220, 200, 220, 0x38bdf8, 0.8, bounds, true),
    ).toBe(true);
    expect(getFastWebGLGraphicsBatchStats(h.gfx)?.triCount).toBe(6);
    expect(getFastWebGLGraphicsBatchStats(h.gfx)?.runCount).toBe(1);

    // 4. Partially straddling top edge minY=60 -> clips cleanly (verts clamped >= 60)
    h.gfx.clear();
    const straddle = new Float64Array([100, 40, 140, 40, 140, 90, 100, 90]);
    expect(fillStyledConvexPolyFast(g, straddle, 4, 0xfbbf24, 1, bounds, false)).toBe(true);
    const snap = h.renderAndSnapshot();
    expect(snap.vertexCount).toBeGreaterThanOrEqual(6);
    for (let v = 0; v < snap.vertexCount; v += 1) {
      const y = snap.f32[v * 7 + 1]!;
      expect(y).toBeGreaterThanOrEqual(bounds.minY - 1e-4);
    }

    // 5. fillStarPolyFast unclipped direct fast-batch emission (8-vert star -> 8 tris in 1 run, bit-identical to fillTriangle)
    const starVerts = new Float64Array([
      200, 190, 206, 202, 218, 206, 207, 213, 210, 226, 200, 218, 190, 226, 193, 213,
    ]);
    const refStar = createWebGLFastHarness();
    const fastStar = createWebGLFastHarness();
    refStar.gfx.fillStyle(0xfde047, 0.9);
    for (let i = 0; i < 8; i += 1) {
      const next = (i + 1) % 8;
      refStar.gfx.fillTriangle(
        200,
        210,
        starVerts[i * 2]!,
        starVerts[i * 2 + 1]!,
        starVerts[next * 2]!,
        starVerts[next * 2 + 1]!,
      );
    }
    fastStar.gfx.fillStyle(0xfde047, 0.9);
    fillStarPolyFast(fastStar.gfx as unknown as Phaser.GameObjects.Graphics, 200, 210, starVerts, 8);
    expect(getFastWebGLGraphicsBatchStats(fastStar.gfx)?.triCount).toBe(8);
    expect(Array.from(fastStar.renderAndSnapshot().u32)).toEqual(
      Array.from(refStar.renderAndSnapshot().u32),
    );
  });

  it('[Audit b934d508 · P2 #3] splits multi-chunk pipeline.flush() and propagates non-zero textureUnit identically across pure-triangle and mixed rect+tri loops', () => {
    const matrices = [
      { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, // identity
      { a: 1.5, b: 0, c: 0, d: 1.5, e: 12, f: -8 }, // scale + translate
      { a: 0.8, b: 0.6, c: -0.6, d: 0.8, e: 25, f: 15 }, // rotated
    ];
    const hexVerts = new Float64Array([100, 100, 130, 95, 150, 115, 140, 140, 110, 142, 92, 120]);
    for (const mat of matrices) {
      // Tiny vertexCapacity=18 (6 tris per flush!) and non-zero textureUnit=3
      const refH = createWebGLFastHarness(mat, { vertexCapacity: 18, textureUnit: 3 });
      const fastH = createWebGLFastHarness(mat, { vertexCapacity: 18, textureUnit: 3 });

      // Pure-triangle run (12 tris -> forces 2+ flushes)
      refH.gfx.fillStyle(0x38bdf8, 0.9);
      fastH.gfx.fillStyle(0x38bdf8, 0.9);
      for (let r = 0; r < 3; r += 1) {
        for (let i = 1; i < 5; i += 1) {
          refH.gfx.fillTriangle(
            hexVerts[0]!,
            hexVerts[1]!,
            hexVerts[i * 2]!,
            hexVerts[i * 2 + 1]!,
            hexVerts[(i + 1) * 2]!,
            hexVerts[(i + 1) * 2 + 1]!,
          );
        }
        expect(tryFillConvexPolyFanFastBatch(fastH.gfx, hexVerts, 6)).toBe(true);
      }

      // Mixed rect + tri run (10 tris -> forces multiple flushes across mixed loop)
      refH.gfx.fillStyle(0xfbbf24, 0.85);
      fastH.gfx.fillStyle(0xfbbf24, 0.85);
      for (let r = 0; r < 2; r += 1) {
        refH.gfx.fillRect(20 + r * 30, 40, 18, 12);
        fastH.gfx.fillRect(20 + r * 30, 40, 18, 12);
        refH.gfx.fillTriangle(60, 60, 80, 60, 80, 80);
        refH.gfx.fillTriangle(60, 60, 80, 80, 60, 80);
        expect(tryFillQuadFastBatch(fastH.gfx, 60, 60, 80, 60, 80, 80, 60, 80)).toBe(true);
      }

      const refSnap = refH.renderAndCollectAll();
      const fastSnap = fastH.renderAndCollectAll();
      expect(fastSnap.chunkCount).toBeGreaterThanOrEqual(3);
      expect(fastSnap.chunkCount).toBe(refSnap.chunkCount);
      expect(fastSnap.vertexCount).toBe(refSnap.vertexCount);
      expect(fastSnap.vertexCount).toBe(60); // (12 + 8) tris * 3 verts = 60 verts
      expect(Array.from(fastSnap.u32)).toEqual(Array.from(refSnap.u32));
      expect(Array.from(fastSnap.f32)).toEqual(Array.from(refSnap.f32));
      // Verify every vertex carried non-zero textureUnit === 3 (slot 4 in 7-float vertex)
      for (let v = 0; v < fastSnap.vertexCount; v += 1) {
        expect(fastSnap.f32[v * 7 + 4]).toBe(3);
      }
    }
  });

  it('Commit C4b: tryFillPentagonFanFastBatch, emitSwarmLodWedgeFast, and fillThickLineBatched produce bit-identical buffers and enforce spy/bounds/active-path guards', () => {
    const matrices = [
      { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      { a: 2, b: 0, c: 0, d: 1.5, e: 14, f: -9 },
      { a: 0.866, b: 0.5, c: -0.5, d: 0.866, e: 25, f: 40 },
    ];
    const bounds: TurretClipBounds = { minX: 40, maxX: 500, minY: 60, maxY: 820 };

    for (const mat of matrices) {
      const refH = createWebGLFastHarness(mat);
      const fastH = createWebGLFastHarness(mat);

      // 1. Direct pentagon fan vs 3x fillTriangle parity
      refH.gfx.fillStyle(0xa9aeb5, 0.9);
      refH.gfx.fillTriangle(100, 110, 130, 110, 138, 128);
      refH.gfx.fillTriangle(100, 110, 138, 128, 115, 148);
      refH.gfx.fillTriangle(100, 110, 115, 148, 92, 128);

      fastH.gfx.fillStyle(0xa9aeb5, 0.9);
      expect(tryFillPentagonFanFastBatch(fastH.gfx, 100, 110, 130, 110, 138, 128, 115, 148, 92, 128)).toBe(true);

      // 2. emitSwarmLodWedgeFast direct fast-batch vs manual 3x fillTriangle
      const cx = 220;
      const cy = 340;
      const r = 17;
      const x0 = cx - r * 0.72;
      const x1 = cx + r * 0.72;
      const x2 = cx + r * 0.96;
      const x4 = cx - r * 0.96;
      const y0 = cy - r * 0.82;
      const y2 = cy + r * 0.14;
      const y3 = cy + r * 1.14;
      refH.gfx.fillStyle(0x4e5460, 1);
      refH.gfx.fillTriangle(x0, y0, x1, y0, x2, y2);
      refH.gfx.fillTriangle(x0, y0, x2, y2, cx, y3);
      refH.gfx.fillTriangle(x0, y0, cx, y3, x4, y2);

      fastH.gfx.fillStyle(0x4e5460, 1);
      expect(emitSwarmLodWedgeFast(fastH.gfx, cx, cy, r, bounds, true)).toBe(true);

      // 3. fillThickLineBatched unclipped + edge-clipped + corner-clipped (6-gon >= 5 clipped verts) parity
      const refScratch = createFillStyleBatchScratch();
      const fastScratch = createFillStyleBatchScratch();
      // Force fallback on refH by spying on fillTriangle so refH takes standard fillTriangle path
      const refSpy = vi.spyOn(refH.gfx, 'fillTriangle');
      expect(fillThickLineBatched(refH.gfx, 120, 200, 180, 260, 4, 0xfbbf24, 0.8, refScratch, bounds)).toBe(true);
      expect(fillThickLineBatched(refH.gfx, 120, 40, 180, 100, 4, 0xfbbf24, 0.8, refScratch, bounds)).toBe(true);
      expect(fillThickLineBatched(refH.gfx, 42, 120, 120, 62, 30, 0xfbbf24, 0.8, refScratch, bounds)).toBe(true);
      expect(refSpy).toHaveBeenCalledTimes(8); // 2 (unclipped) + 2 (4-gon edge clip) + 4 (6-gon corner clip)
      refSpy.mockRestore();

      expect(fillThickLineBatched(fastH.gfx, 120, 200, 180, 260, 4, 0xfbbf24, 0.8, fastScratch, bounds)).toBe(true);
      expect(fillThickLineBatched(fastH.gfx, 120, 40, 180, 100, 4, 0xfbbf24, 0.8, fastScratch, bounds)).toBe(true);
      expect(fillThickLineBatched(fastH.gfx, 42, 120, 120, 62, 30, 0xfbbf24, 0.8, fastScratch, bounds)).toBe(true);

      const refSnap = refH.renderAndSnapshot();
      const fastSnap = fastH.renderAndSnapshot();
      expect(fastSnap.vertexCount).toBe(42); // (3 + 3 + 2 + 2 + 4) tris * 3 verts = 42 verts
      expect(fastSnap.vertexCount).toBe(refSnap.vertexCount);
      expect(Array.from(fastSnap.u32)).toEqual(Array.from(refSnap.u32));
      expect(Array.from(fastSnap.f32)).toEqual(Array.from(refSnap.f32));
    }

    // 4. Safety guards: no fillStyle, NaN/Inf/>65536, spied fillTriangle bypass, active path, hasLivePath->pathInterruptedByFast, preDestroy
    const g = createWebGLFastHarness();
    expect(tryFillPentagonFanFastBatch(g.gfx, 0, 0, 10, 0, 12, 8, 5, 14, -2, 8)).toBe(false);
    g.gfx.fillStyle(0xffffff, 1);
    expect(tryFillPentagonFanFastBatch(g.gfx, 0, 0, 10, 0, 12, Number.NaN, 5, 14, -2, 8)).toBe(false);
    expect(tryFillPentagonFanFastBatch(g.gfx, 0, 0, 10, 0, 12, 8, 5, 70000, -2, 8)).toBe(false);
    expect(tryFillPentagonFanFastBatch(g.gfx, 0, 0, 10, 0, 12, 8, 5, 14, -2, Number.POSITIVE_INFINITY)).toBe(false);
    expect(getFastWebGLGraphicsBatchStats(g.gfx)?.triCount).toBe(0);

    // Spied fillTriangle MUST receive all 3 triangles from emitSwarmLodWedgeFast!
    const origTri = g.gfx.fillTriangle;
    const triSpy = vi.spyOn(g.gfx, 'fillTriangle');
    expect(emitSwarmLodWedgeFast(g.gfx, 220, 340, 17, bounds, true)).toBe(true);
    expect(triSpy).toHaveBeenCalledTimes(3);
    triSpy.mockRestore();
    g.gfx.fillTriangle = origTri;

    // Active unfinished path blocks tryFillPentagonFanFastBatch
    g.gfx.beginPath();
    expect(tryFillPentagonFanFastBatch(g.gfx, 0, 0, 10, 0, 12, 8, 5, 14, -2, 8)).toBe(false);
    g.gfx.clear();
    g.gfx.fillStyle(0xffffff, 1);
    expect(tryFillPentagonFanFastBatch(g.gfx, 0, 0, 10, 0, 12, 8, 5, 14, -2, 8)).toBe(true);
    expect(getFastWebGLGraphicsBatchStats(g.gfx)?.triCount).toBe(3);

    // Live filled path interrupted by tryFillPentagonFanFastBatch -> subsequent strokePath MUST set mustMaterializeWebGL=true
    g.gfx.clear();
    g.gfx.fillStyle(0xffffff, 1);
    g.gfx.lineStyle(2, 0x38bdf8, 1);
    g.gfx.beginPath();
    g.gfx.moveTo(10, 10);
    g.gfx.lineTo(30, 10);
    g.gfx.lineTo(20, 30);
    g.gfx.fillPath();
    expect(getFastWebGLGraphicsBatchStats(g.gfx)?.mustMaterializeWebGL).toBe(false);
    expect(tryFillPentagonFanFastBatch(g.gfx, 100, 100, 120, 100, 125, 112, 110, 125, 95, 112)).toBe(true);
    g.gfx.strokePath();
    expect(getFastWebGLGraphicsBatchStats(g.gfx)?.mustMaterializeWebGL).toBe(true);

    g.gfx.preDestroy();
    expect(tryFillPentagonFanFastBatch(g.gfx, 0, 0, 10, 0, 12, 8, 5, 14, -2, 8)).toBe(false);
  });
});
