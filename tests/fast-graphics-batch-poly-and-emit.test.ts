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
      return this.vertexCount + amount > this.vertexCapacity;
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

describe('Commit C5a: FastGraphicsBatch hoisted emitFastRunRange, paired rect unrolling, and recordFillRect fast path', () => {
  it('1. guarantees bit-for-bit f32/u32 parity across isIdentity, isAxisAligned, and rotated affine for mixed fillRect + fillTriangle runs', () => {
    const matrices = [
      { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, // isIdentity
      { a: 1.75, b: 0, c: 0, d: -1.25, e: 14.375, f: -9.625 }, // isAxisAligned
      {
        a: 0.8660254037844387,
        b: 0.5000000000000001,
        c: -0.4999999999999999,
        d: 0.8660254037844386,
        e: 25.37,
        f: -41.93,
      }, // rotated general affine (tests IEEE-754 left-to-right addition order)
    ];

    const populateMixed = (h: ReturnType<typeof createWebGLFastHarness>) => {
      h.camera.alpha = 0.85;
      h.gfx.alpha = 0.9;

      // Run 0: mixed fillRect (pos + neg w/h + fractional) & fillTriangle
      h.gfx.fillStyle(0xf2a649, 0.77);
      h.gfx.fillRect(10.125, 20.375, 33.7, 19.3);
      h.gfx.fillTriangle(12.3, 45.6, 78.9, 11.2, 55.4, 99.8);
      h.gfx.fillRect(120.7, 80.3, -27.4, -15.9);
      h.gfx.fillRect(-14.6, 51.2, 42.8, 13.1);
      h.gfx.fillTriangle(-30.5, -20.25, 14.75, 8.5, -5.125, 44.625);

      // Run 1: pure rects with alpha=1
      h.gfx.fillStyle(0x38bdf8, 1);
      h.gfx.fillRect(0.3, 0.7, 11.1, 22.2);
      h.gfx.fillRect(200.9, -150.4, 51.3, -33.7);

      // Run 2: pure triangles (tests !hasRect path alongside hasRect runs)
      h.gfx.fillStyle(0x22c55e, 0.5);
      h.gfx.fillTriangle(1, 2, 30.5, 40.25, -12.75, 88.125);
    };

    for (const alphaPair of [
      { camAlpha: 1, gfxAlpha: 1 }, // exercises combinedAlpha === 1 fast branch
      { camAlpha: 0.85, gfxAlpha: 0.9 }, // exercises combinedAlpha !== 1 multiply branch
    ]) {
      for (const mat of matrices) {
        // Unrolled paired-rect path (large vertexCapacity = 6000) — must execute on standardShouldFlush === true!
        const unrolledH = createWebGLFastHarness(mat, { vertexCapacity: 6000, textureUnit: 2 });
        const origUnrolledShouldFlush = unrolledH.pipeline.shouldFlush;
        let unrolledShouldFlushGets = 0;
        Object.defineProperty(unrolledH.pipeline, 'shouldFlush', {
          configurable: true,
          get() {
            unrolledShouldFlushGets += 1;
            return origUnrolledShouldFlush;
          },
        });
        populateMixed(unrolledH);
        unrolledH.camera.alpha = alphaPair.camAlpha;
        unrolledH.gfx.alpha = alphaPair.gfxAlpha;
        unrolledShouldFlushGets = 0;
        const unrolledSnap = unrolledH.renderAndSnapshot();
        expect(unrolledShouldFlushGets).toBeLessThanOrEqual(3);

        // Forced single-tri fallback reference (vertexCapacity = 3 -> 1 tri/chunk -> never pairs HEAD+TAIL)
        // Also compare against explicit !standardShouldFlush (spied shouldFlush) for full path parity!
        const singleTriRefH = createWebGLFastHarness(mat, { vertexCapacity: 3, textureUnit: 2 });
        const refShouldFlushSpy = vi.spyOn(singleTriRefH.pipeline, 'shouldFlush');
        populateMixed(singleTriRefH);
        singleTriRefH.camera.alpha = alphaPair.camAlpha;
        singleTriRefH.gfx.alpha = alphaPair.gfxAlpha;
        const singleTriRefSnap = singleTriRefH.renderAndCollectAll();
        expect(refShouldFlushSpy).toHaveBeenCalledTimes(13);

        // 5 rects (10 tris) + 3 triangles = 13 tris = 39 vertices
        expect(unrolledSnap.vertexCount).toBe(39);
        expect(singleTriRefSnap.vertexCount).toBe(39);
        expect(singleTriRefSnap.chunkCount).toBe(13);
        expect(Array.from(unrolledSnap.u32)).toEqual(Array.from(singleTriRefSnap.u32));
        expect(Array.from(unrolledSnap.f32)).toEqual(Array.from(singleTriRefSnap.f32));

        // Also verify first rect (10.125, 20.375, 33.7, 19.3) against independent IEEE-754 formula
        const rx0 = Math.fround(10.125);
        const ry0 = Math.fround(20.375);
        const rx1 = Math.fround(10.125 + 33.7);
        const ry1 = Math.fround(20.375 + 19.3);
        const expectedRectVerts: ReadonlyArray<readonly [number, number, number, number]> = [
          [rx0, ry0, 0, 0],
          [rx0, ry1, 0, 1],
          [rx1, ry1, 1, 1],
          [rx0, ry0, 0, 0],
          [rx1, ry1, 1, 1],
          [rx1, ry0, 1, 0],
        ];
        for (let v = 0; v < 6; v += 1) {
          const [px, py, eu, ev] = expectedRectVerts[v]!;
          const ex = Math.fround(px * mat.a + py * mat.c + mat.e);
          const ey = Math.fround(px * mat.b + py * mat.d + mat.f);
          const off = v * 7;
          expect(unrolledSnap.f32[off]).toBe(ex);
          expect(unrolledSnap.f32[off + 1]).toBe(ey);
          expect(unrolledSnap.f32[off + 2]).toBe(eu);
          expect(unrolledSnap.f32[off + 3]).toBe(ev);
          expect(unrolledSnap.f32[off + 4]).toBe(2);
          expect(unrolledSnap.f32[off + 5]).toBe(2);
        }
      }
    }
  });

  it('2. preserves exact HEAD (0,0),(0,1),(1,1) and TAIL (0,0),(1,1),(1,0) UVs when rects split across vertexCapacity=9 and vertexCapacity=3', () => {
    const matrices = [
      { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      { a: 2, b: 0, c: 0, d: 1.5, e: 10, f: -5 },
      { a: 0.6, b: 0.8, c: -0.8, d: 0.6, e: 17.5, f: 31.25 },
    ];

    const populateSplitSeq = (h: ReturnType<typeof createWebGLFastHarness>) => {
      // Tri layout in single run (9 tris = 27 verts):
      // [0,1] rect0 (HEAD, TAIL)
      // [2,3] rect1 (HEAD at end of cap=9 chunk 0, TAIL at start of cap=9 chunk 1!)
      // [4,5] rect2 (paired HEAD, TAIL right after split TAIL in cap=9 chunk 1!)
      // [6]   normal tri
      // [7,8] rect3 (HEAD, TAIL)
      h.gfx.fillStyle(0xfbbf24, 0.9);
      h.gfx.fillRect(10, 20, 30, 40);
      h.gfx.fillRect(50, 60, 25, 15);
      h.gfx.fillRect(90, 100, 12, 18);
      h.gfx.fillTriangle(5, 5, 15, 5, 10, 15);
      h.gfx.fillRect(130, 140, 22, 11);
    };

    const expectedTriUvs: ReadonlyArray<
      readonly [number, number, number, number, number, number]
    > = [
      [0, 0, 0, 1, 1, 1], // rect0 HEAD
      [0, 0, 1, 1, 1, 0], // rect0 TAIL
      [0, 0, 0, 1, 1, 1], // rect1 HEAD (split across chunk boundary for cap=9)
      [0, 0, 1, 1, 1, 0], // rect1 TAIL (starts chunk 1 for cap=9)
      [0, 0, 0, 1, 1, 1], // rect2 HEAD (paired after split TAIL)
      [0, 0, 1, 1, 1, 0], // rect2 TAIL
      [0, 0, 0, 1, 1, 1], // normal tri
      [0, 0, 0, 1, 1, 1], // rect3 HEAD
      [0, 0, 1, 1, 1, 0], // rect3 TAIL
    ];

    for (const mat of matrices) {
      const fullH = createWebGLFastHarness(mat, { vertexCapacity: 6000, textureUnit: 2 });
      const cap9H = createWebGLFastHarness(mat, { vertexCapacity: 9, textureUnit: 2 });
      const cap3H = createWebGLFastHarness(mat, { vertexCapacity: 3, textureUnit: 2 });
      const cap9CustomH = createWebGLFastHarness(mat, { vertexCapacity: 9, textureUnit: 2 });
      const cap9CustomSpy = vi.spyOn(cap9CustomH.pipeline, 'shouldFlush');

      const origCap9Sf = cap9H.pipeline.shouldFlush;
      let cap9SfGets = 0;
      Object.defineProperty(cap9H.pipeline, 'shouldFlush', {
        configurable: true,
        get() {
          cap9SfGets += 1;
          return origCap9Sf;
        },
      });

      populateSplitSeq(fullH);
      populateSplitSeq(cap9H);
      populateSplitSeq(cap3H);
      populateSplitSeq(cap9CustomH);

      const fullSnap = fullH.renderAndSnapshot();
      cap9SfGets = 0;
      const cap9Snap = cap9H.renderAndCollectAll();
      const cap3Snap = cap3H.renderAndCollectAll();
      const cap9CustomSnap = cap9CustomH.renderAndCollectAll();

      expect(cap9SfGets).toBeLessThanOrEqual(3);
      expect(cap9CustomSpy).toHaveBeenCalledTimes(3);
      expect(cap9Snap.chunkCount).toBe(3); // 9 tris / 3 tris per chunk
      expect(cap3Snap.chunkCount).toBe(9); // 9 tris / 1 tri per chunk
      expect(Array.from(cap9Snap.u32)).toEqual(Array.from(fullSnap.u32));
      expect(Array.from(cap9Snap.f32)).toEqual(Array.from(fullSnap.f32));
      expect(Array.from(cap9Snap.u32)).toEqual(Array.from(cap9CustomSnap.u32));
      expect(Array.from(cap9Snap.f32)).toEqual(Array.from(cap9CustomSnap.f32));
      expect(Array.from(cap3Snap.u32)).toEqual(Array.from(fullSnap.u32));
      expect(Array.from(cap3Snap.f32)).toEqual(Array.from(fullSnap.f32));

      for (const snap of [fullSnap, cap9Snap, cap3Snap]) {
        for (let t = 0; t < expectedTriUvs.length; t += 1) {
          const [u0, v0, u1, v1, u2, v2] = expectedTriUvs[t]!;
          const base = t * 21;
          expect([
            snap.f32[base + 2],
            snap.f32[base + 3],
            snap.f32[base + 9],
            snap.f32[base + 10],
            snap.f32[base + 16],
            snap.f32[base + 17],
          ]).toEqual([u0, v0, u1, v1, u2, v2]);
        }
      }
    }
  });

  it('3. skips per-run shouldFlush for standard Phaser dev/minified/short forms across 100 runs, invokes custom/spied/Proxy shouldFlush every run, ignores empty ranges, and preserves pipeline state on mid-range throw', () => {
    type ShouldFlushFn = (
      this: { vertexCount: number; vertexCapacity: number },
      amount?: number,
    ) => boolean;

    // Exact Phaser 3.90 WebGLPipeline.prototype.shouldFlush dev form
    const phaserDevShouldFlush = (
      new Function(
        'return function (amount)\n{\n    if (amount === undefined) { amount = 0; }\n\n    return (this.vertexCount + amount > this.vertexCapacity);\n};',
      ) as () => ShouldFlushFn
    )();
    // Dev form using void 0
    const phaserDevVoid0ShouldFlush = (
      new Function(
        'return function (amount) { if (amount === void 0) { amount = 0; } return (this.vertexCount + amount > this.vertexCapacity); };',
      ) as () => ShouldFlushFn
    )();
    // Exact Rolldown/esbuild minified dist/assets/phaser-engine-*.js form
    const phaserMinShouldFlush = (
      new Function(
        'return function(e){return e===void 0&&(e=0),this.vertexCount+e>this.vertexCapacity};',
      ) as () => ShouldFlushFn
    )();
    // Standard short form
    const shortObj = {
      shouldFlush(this: { vertexCount: number; vertexCapacity: number }, amount = 0): boolean {
        return this.vertexCount + amount > this.vertexCapacity;
      },
    };

    const draw100Runs = (h: ReturnType<typeof createWebGLFastHarness>) => {
      for (let i = 0; i < 100; i += 1) {
        h.gfx.fillStyle((0x100000 + i * 137) & 0xffffff, 1);
        h.gfx.fillRect(i * 4, 10, 3, 5);
      }
    };

    // 3A: All standard forms skip per-run shouldFlush calls across 100 runs
    for (const stdFn of [
      phaserDevShouldFlush,
      phaserDevVoid0ShouldFlush,
      phaserMinShouldFlush,
      shortObj.shouldFlush,
    ]) {
      const h = createWebGLFastHarness(undefined, { vertexCapacity: 6000 });
      let shouldFlushPropGets = 0;
      Object.defineProperty(h.pipeline, 'shouldFlush', {
        configurable: true,
        get() {
          shouldFlushPropGets += 1;
          return stdFn;
        },
      });
      draw100Runs(h);
      shouldFlushPropGets = 0;
      (h.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        h.renderer,
        h.gfx,
        h.camera,
      );
      // At most 3 property reads (2 in isCompatibleFastPipeline + 1 in emitFastRunRange), NEVER 100 per-run calls!
      expect(shouldFlushPropGets).toBeLessThanOrEqual(3);
      expect(h.pipeline.vertexCount).toBe(600); // 100 rects * 6 verts
      expect(h.pipeline.currentBatch).toEqual({ start: 0, count: 600 });
    }

    // 3A-bis: Standard shouldFlush with tight capacity (99 verts = 33 tris) across 100 runs triggers
    // multi-chunk flushes + refreshes vertexViewF32/vertexViewU32 while STILL skipping per-run shouldFlush!
    {
      const h = createWebGLFastHarness(undefined, { vertexCapacity: 99 });
      let shouldFlushPropGets = 0;
      Object.defineProperty(h.pipeline, 'shouldFlush', {
        configurable: true,
        get() {
          shouldFlushPropGets += 1;
          return phaserMinShouldFlush;
        },
      });
      const flushedCounts: number[] = [];
      const flushedBatchCounts: Array<number | undefined> = [];
      const origFlush = h.pipeline.flush.bind(h.pipeline);
      h.pipeline.flush = () => {
        flushedCounts.push(h.pipeline.vertexCount);
        flushedBatchCounts.push(h.pipeline.currentBatch?.count);
        origFlush();
        // Swap backing ArrayBuffer on flush to verify hoisted f32/u32 views are re-read cleanly
        const nextBuf = new ArrayBuffer(99 * 28);
        h.pipeline.vertexViewF32 = new Float32Array(nextBuf);
        h.pipeline.vertexViewU32 = new Uint32Array(nextBuf);
      };
      draw100Runs(h);
      shouldFlushPropGets = 0;
      (h.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        h.renderer,
        h.gfx,
        h.camera,
      );
      expect(shouldFlushPropGets).toBeLessThanOrEqual(3);
      // 600 verts / 99 cap -> 6 flushes of 99 verts + 6 verts buffered
      expect(flushedCounts).toEqual([99, 99, 99, 99, 99, 99]);
      expect(flushedBatchCounts).toEqual([99, 99, 99, 99, 99, 99]);
      expect(h.pipeline.vertexCount).toBe(6);
      expect(h.pipeline.currentBatch).toEqual({ start: 0, count: 6 });
      // Verify the last rect (i=99 -> x=396) landed in the NEW swapped vertexViewF32!
      expect(h.pipeline.vertexViewF32[0]).toBe(396);
    }

    // 3B: Spied standard shouldFlush MUST be invoked on every single run (100 times)
    {
      const h = createWebGLFastHarness(undefined, { vertexCapacity: 6000 });
      h.pipeline.shouldFlush = phaserDevShouldFlush;
      const spy = vi.spyOn(h.pipeline, 'shouldFlush');
      draw100Runs(h);
      (h.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        h.renderer,
        h.gfx,
        h.camera,
      );
      expect(spy).toHaveBeenCalledTimes(100);
      expect(h.pipeline.vertexCount).toBe(600);
      expect(h.pipeline.currentBatch).toEqual({ start: 0, count: 600 });
    }

    // 3C: Custom extra-statement / wrong-operator / Proxy shouldFlush MUST be invoked every run
    {
      let customCalls = 0;
      const customExtraStmt: ShouldFlushFn = function (amount = 0) {
        customCalls += 1;
        return this.vertexCount + amount > this.vertexCapacity;
      };
      let wrongOpCalls = 0;
      const wrongOpFn: ShouldFlushFn = function (e) {
        wrongOpCalls += 1;
        return e === void 0 && (e = 0), this.vertexCount + e >= this.vertexCapacity;
      };
      let proxyCalls = 0;
      const proxyFn = new Proxy(phaserDevShouldFlush, {
        apply(target, thisArg, argArray) {
          proxyCalls += 1;
          return Reflect.apply(target, thisArg, argArray);
        },
      });
      // Shadowing parameter named `undefined` always resets itself to 0 -> MUST NOT match standard regex!
      let shadowedUndefinedGets = 0;
      const shadowedUndefinedFn = (
        new Function(
          'return function (undefined) { if (undefined === undefined) { undefined = 0; } return this.vertexCount + undefined > this.vertexCapacity; };',
        ) as () => ShouldFlushFn
      )();
      {
        const hShadow = createWebGLFastHarness(undefined, { vertexCapacity: 6000 });
        Object.defineProperty(hShadow.pipeline, 'shouldFlush', {
          configurable: true,
          get() {
            shadowedUndefinedGets += 1;
            return shadowedUndefinedFn;
          },
        });
        draw100Runs(hShadow);
        shadowedUndefinedGets = 0;
        (hShadow.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
          hShadow.renderer,
          hShadow.gfx,
          hShadow.camera,
        );
        expect(shadowedUndefinedGets).toBeGreaterThanOrEqual(100);
      }

      for (const [fn, readCalls] of [
        [customExtraStmt, () => customCalls],
        [wrongOpFn, () => wrongOpCalls],
        [proxyFn, () => proxyCalls],
      ] as ReadonlyArray<readonly [ShouldFlushFn, () => number]>) {
        const h = createWebGLFastHarness(undefined, { vertexCapacity: 6000 });
        h.pipeline.shouldFlush = fn;
        draw100Runs(h);
        (h.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
          h.renderer,
          h.gfx,
          h.camera,
        );
        expect(readCalls()).toBe(100);
        expect(h.pipeline.vertexCount).toBe(600);
      }

      // Custom early-flush threshold (flushes at > 12 even when vertexCapacity = 6000)
      const earlyH = createWebGLFastHarness(undefined, { vertexCapacity: 6000 });
      let earlyFlushes = 0;
      const origFlush = earlyH.pipeline.flush.bind(earlyH.pipeline);
      earlyH.pipeline.flush = () => {
        earlyFlushes += 1;
        origFlush();
      };
      earlyH.pipeline.shouldFlush = function (amount = 0) {
        return this.vertexCount + amount > 12;
      };
      for (let i = 0; i < 6; i += 1) {
        earlyH.gfx.fillStyle(0x111111 + i, 1);
        earlyH.gfx.fillRect(i * 10, 0, 5, 5); // 6 verts each -> flushes after every 2 rects
      }
      (earlyH.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        earlyH.renderer,
        earlyH.gfx,
        earlyH.camera,
      );
      expect(earlyFlushes).toBe(2);
      expect(earlyH.pipeline.vertexCount).toBe(12);
    }

    // 3D: Empty frames & zero-area-only frames NEVER call setTexture2D or flush (even when pipeline is full)
    {
      const h = createWebGLFastHarness(undefined, { vertexCapacity: 18 });
      h.pipeline.shouldFlush = phaserMinShouldFlush;
      const flushSpy = vi.spyOn(h.pipeline, 'flush');
      const texSpy = vi.spyOn(h.pipeline, 'setTexture2D');

      // Pipeline completely full -> empty render must NOT touch flush or setTexture2D
      h.pipeline.vertexCount = 18;
      h.gfx.clear();
      (h.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        h.renderer,
        h.gfx,
        h.camera,
      );
      expect(flushSpy).not.toHaveBeenCalled();
      expect(texSpy).not.toHaveBeenCalled();

      // Zero-area-only frame -> must NOT touch flush or setTexture2D
      h.gfx.fillStyle(0xff0000, 1);
      h.gfx.fillRect(10, 10, 0, 20);
      h.gfx.fillRect(10, 10, 20, 0);
      (h.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        h.renderer,
        h.gfx,
        h.camera,
      );
      expect(flushSpy).not.toHaveBeenCalled();
      expect(texSpy).not.toHaveBeenCalled();
    }

    // 3E: Throwing flush() mid-range preserves exact pipeline.vertexCount & currentBatch.count,
    // and throwing setTexture2D() after a successful flush does NOT clobber reset vertexCount!
    {
      const h = createWebGLFastHarness(undefined, { vertexCapacity: 18 });
      h.pipeline.shouldFlush = phaserMinShouldFlush;
      h.pipeline.flush = () => {
        throw new Error('mid-range flush boom');
      };
      for (let i = 0; i < 6; i += 1) {
        h.gfx.fillStyle(0x200000 + i, 1);
        h.gfx.fillRect(i * 10, 0, 5, 5); // 6 verts/run -> 3 runs = 18 verts, 4th triggers flush
      }
      expect(() =>
        (h.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
          h.renderer,
          h.gfx,
          h.camera,
        ),
      ).toThrow('mid-range flush boom');
      expect(h.pipeline.vertexCount).toBe(18);
      expect(h.pipeline.currentBatch).toEqual({ start: 0, count: 18 });

      // Throwing setTexture2D on 2nd chunk (after 1st flush succeeded & reset vertexCount=0, currentBatch=null)
      const h2 = createWebGLFastHarness(undefined, { vertexCapacity: 18 });
      h2.pipeline.shouldFlush = phaserDevShouldFlush;
      let texCalls = 0;
      const origTex = h2.pipeline.setTexture2D.bind(h2.pipeline);
      h2.pipeline.setTexture2D = () => {
        texCalls += 1;
        if (texCalls === 2) {
          throw new Error('second setTexture2D boom');
        }
        return origTex();
      };
      for (let i = 0; i < 6; i += 1) {
        h2.gfx.fillStyle(0x300000 + i, 1);
        h2.gfx.fillRect(i * 10, 0, 5, 5);
      }
      expect(() =>
        (h2.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
          h2.renderer,
          h2.gfx,
          h2.camera,
        ),
      ).toThrow('second setTexture2D boom');
      expect(h2.pipeline.vertexCount).toBe(0);
      expect(h2.pipeline.currentBatch).toBeNull();

      // 3E-3: flush() throws AFTER resetting vertexCount=0 & currentBatch=null (e.g. AFTER_FLUSH listener throw) ->
      // finally MUST NOT clobber post-reset state with stale vCount!
      const h3 = createWebGLFastHarness(undefined, { vertexCapacity: 18 });
      h3.pipeline.shouldFlush = phaserMinShouldFlush;
      const origFlush3 = h3.pipeline.flush.bind(h3.pipeline);
      h3.pipeline.flush = () => {
        origFlush3();
        throw new Error('post-reset AFTER_FLUSH boom');
      };
      for (let i = 0; i < 6; i += 1) {
        h3.gfx.fillStyle(0x400000 + i, 1);
        h3.gfx.fillRect(i * 10, 0, 5, 5);
      }
      expect(() =>
        (h3.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
          h3.renderer,
          h3.gfx,
          h3.camera,
        ),
      ).toThrow('post-reset AFTER_FLUSH boom');
      expect(h3.pipeline.vertexCount).toBe(0);
      expect(h3.pipeline.currentBatch).toBeNull();

      // 3E-4: No-op flush() leaving availTris <= 0 exits cleanly without infinite loop or OOB write
      const h4 = createWebGLFastHarness(undefined, { vertexCapacity: 18 });
      h4.pipeline.shouldFlush = phaserMinShouldFlush;
      let noopFlushes = 0;
      h4.pipeline.flush = () => {
        noopFlushes += 1;
        // Intentionally fails to free vertexCount (stays 18 === vertexCapacity)
      };
      for (let i = 0; i < 6; i += 1) {
        h4.gfx.fillStyle(0x500000 + i, 1);
        h4.gfx.fillRect(i * 10, 0, 5, 5);
      }
      expect(() =>
        (h4.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
          h4.renderer,
          h4.gfx,
          h4.camera,
        ),
      ).not.toThrow();
      expect(noopFlushes).toBe(1);
      expect(h4.pipeline.vertexCount).toBe(18);
      expect(h4.pipeline.currentBatch).toEqual({ start: 0, count: 18 });

      // 3E-5: setTexture2D() mutating vertexCount mid-range -> subsequent writes land at updated vertexCount * 7
      // (and clean early exit if setTexture2D leaves availTris <= 0)
      const h5 = createWebGLFastHarness(undefined, { vertexCapacity: 18 });
      h5.pipeline.shouldFlush = phaserMinShouldFlush;
      const origTex5 = h5.pipeline.setTexture2D.bind(h5.pipeline);
      h5.pipeline.setTexture2D = () => {
        h5.pipeline.vertexCount = 6; // reserves 6 verts before batch starts
        return origTex5();
      };
      h5.gfx.fillStyle(0x600000, 1);
      h5.gfx.fillRect(77, 88, 10, 12); // 6 verts -> should land at vertex index 6 (slot 42)
      (h5.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        h5.renderer,
        h5.gfx,
        h5.camera,
      );
      expect(h5.pipeline.vertexCount).toBe(12);
      expect(h5.pipeline.currentBatch).toEqual({ start: 6, count: 6 });
      expect(h5.pipeline.vertexViewF32[6 * 7]).toBe(77);
      expect(h5.pipeline.vertexViewF32[6 * 7 + 1]).toBe(88);

      const h6 = createWebGLFastHarness(undefined, { vertexCapacity: 18 });
      h6.pipeline.shouldFlush = phaserMinShouldFlush;
      const origTex6 = h6.pipeline.setTexture2D.bind(h6.pipeline);
      h6.pipeline.setTexture2D = () => {
        h6.pipeline.vertexCount = 17; // leaves only 1 vertex (< 3 -> availTris === 0)
        return origTex6();
      };
      h6.gfx.fillStyle(0x600001, 1);
      h6.gfx.fillRect(10, 20, 5, 5);
      expect(() =>
        (h6.gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
          h6.renderer,
          h6.gfx,
          h6.camera,
        ),
      ).not.toThrow();
      expect(h6.pipeline.vertexCount).toBe(17);
    }
  });

  it('4. handles recordFillRect edge cases (0-area, ±65536, NaN/Infinity, non-number, sub-ULP Float32 collapse, small-but-distinct)', () => {
    const canvasSnapshots: Array<ReadonlyArray<number | boolean>> = [];
    const makeTrackedGfx = () => {
      const h = createWebGLFastHarness();
      h.gfx.clear();
      return h;
    };

    // 4A: 0-area rects (including -0) stay off hasLegacySeg and emit 0 tris
    {
      const h = makeTrackedGfx();
      h.gfx.fillStyle(0x112233, 1);
      h.gfx.fillRect(10, 20, 0, 15);
      h.gfx.fillRect(10, 20, 15, 0);
      h.gfx.fillRect(10, 20, 0, 0);
      h.gfx.fillRect(10, 20, -0, 15);
      const stats = getFastWebGLGraphicsBatchStats(h.gfx)!;
      expect(stats.triCount).toBe(0);
      expect(stats.hasFastSeg).toBe(false);
      expect(stats.hasLegacySeg).toBe(false);
    }

    // 4B: ±65536 inclusive boundary stays FAST; x1/y1 > 65536 routes to LEGACY
    {
      const h = makeTrackedGfx();
      h.gfx.fillStyle(0x22cc88, 1);
      h.gfx.fillRect(-65536, -65536, 65536, 65536); // x1=0, y1=0
      h.gfx.fillRect(65536, 65536, -65536, -65536); // x1=0, y1=0
      const stats = getFastWebGLGraphicsBatchStats(h.gfx)!;
      expect(stats.triCount).toBe(4);
      expect(stats.hasFastSeg).toBe(true);
      expect(stats.hasLegacySeg).toBe(false);

      h.gfx.clear();
      h.gfx.fillStyle(0x22cc88, 1);
      h.gfx.fillRect(65536, 0, 1, 10); // x1 = 65537 > 65536
      h.gfx.fillRect(-65536, 0, -1, 10); // x1 = -65537 < -65536
      const oobStats = getFastWebGLGraphicsBatchStats(h.gfx)!;
      expect(oobStats.triCount).toBe(0);
      expect(oobStats.hasFastSeg).toBe(false);
      expect(oobStats.hasLegacySeg).toBe(true);
    }

    // 4C: NaN / Infinity (both non-zero and zero-area) route to LEGACY
    {
      const badRects: ReadonlyArray<readonly [number, number, number, number]> = [
        [Number.NaN, 0, 10, 10],
        [0, Number.POSITIVE_INFINITY, 10, 10],
        [0, 0, Number.NEGATIVE_INFINITY, 10],
        [0, 0, 10, Number.NaN],
        [Number.NaN, 0, 0, 10],
        [Number.POSITIVE_INFINITY, 0, 10, 0],
      ];
      for (const [x, y, w, ht] of badRects) {
        const h = makeTrackedGfx();
        h.gfx.fillStyle(0xff0000, 1);
        h.gfx.fillRect(x, y, w, ht);
        const stats = getFastWebGLGraphicsBatchStats(h.gfx)!;
        expect(stats.triCount).toBe(0);
        expect(stats.hasFastSeg).toBe(false);
        expect(stats.hasLegacySeg).toBe(true);
      }
    }

    // 4D: Non-number inputs (null, '5', undefined) route to LEGACY (including when width===0)
    {
      const nonNumRects: ReadonlyArray<readonly [unknown, unknown, unknown, unknown]> = [
        [null, 0, 10, 10],
        ['5', 0, 10, 10],
        [0, 0, '10', 10],
        [0, 0, 10, undefined],
        [null, 0, 0, 10],
        ['5', 0, 0, 10],
      ];
      for (const [x, y, w, ht] of nonNumRects) {
        const h = makeTrackedGfx();
        h.gfx.fillStyle(0xff00ff, 1);
        h.gfx.fillRect(
          x as number,
          y as number,
          w as number,
          ht as number,
        );
        const stats = getFastWebGLGraphicsBatchStats(h.gfx)!;
        expect(stats.triCount).toBe(0);
        expect(stats.hasFastSeg).toBe(false);
        expect(stats.hasLegacySeg).toBe(true);
      }
    }

    // 4E: Sub-ULP Float32 collapse (x = 65535, w = 1e-4) -> LEGACY fallback;
    // small-but-distinct (x = 10, w = 0.005; x = 65536, w = -0.01; x = 65535, w = 0.005) -> FAST path
    {
      // Sub-ULP collapse must fall back to legacy preserving exact Float64 coords
      const origCanvas = vi.fn((_r: unknown, src: { commandBuffer: Array<number | boolean> }) => {
        canvasSnapshots.push(src.commandBuffer.slice());
      });
      const rawGfx = {
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        alpha: 1,
        scrollFactorX: 1,
        scrollFactorY: 1,
        pipeline: null,
        defaultFillColor: -1,
        defaultFillAlpha: 1,
        defaultStrokeColor: -1,
        defaultStrokeAlpha: 1,
        defaultStrokeWidth: 1,
        _lineWidth: 1,
        commandBuffer: [] as Array<number | boolean>,
        clear() {
          rawGfx.commandBuffer.length = 0;
          return rawGfx;
        },
        fillStyle(c: number, a = 1) {
          rawGfx.commandBuffer.push(7, c, a);
          return rawGfx;
        },
        fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
          rawGfx.commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
          return rawGfx;
        },
        fillRect(x: number, y: number, w: number, ht: number) {
          rawGfx.commandBuffer.push(3, x, y, w, ht);
          return rawGfx;
        },
        renderWebGL() {},
        renderCanvas: origCanvas,
        preDestroy() {},
      };
      expect(installFastWebGLGraphicsBatch(rawGfx)).toBe(true);
      rawGfx.fillStyle(0x4488cc, 1);
      rawGfx.fillRect(65535, 0, 1e-4, 10);
      rawGfx.fillRect(0, -65535, 10, -1e-4);
      rawGfx.fillRect(65536, 0, -0.001, 10);
      const collapseStats = getFastWebGLGraphicsBatchStats(rawGfx)!;
      expect(collapseStats.triCount).toBe(0);
      expect(collapseStats.hasFastSeg).toBe(false);
      expect(collapseStats.hasLegacySeg).toBe(true);
      (rawGfx.renderCanvas as unknown as (r: unknown, s: unknown, c: unknown) => void)(
        {},
        rawGfx,
        { alpha: 1, scrollX: 0, scrollY: 0, matrix: { matrix: [1, 0, 0, 1, 0, 0] } },
      );
      expect(canvasSnapshots).toHaveLength(1);
      expect(canvasSnapshots[0]).toEqual([
        7,
        0x4488cc,
        1,
        3,
        65535,
        0,
        1e-4,
        10,
        3,
        0,
        -65535,
        10,
        -1e-4,
        3,
        65536,
        0,
        -0.001,
        10,
      ]);

      // Small-but-distinct stays on FAST path
      const hSmall = makeTrackedGfx();
      hSmall.gfx.fillStyle(0x38bdf8, 1);
      hSmall.gfx.fillRect(10, 20, 0.005, 10);
      hSmall.gfx.fillRect(10, 20, 10, 0.005);
      hSmall.gfx.fillRect(65536, 0, -0.01, 10);
      hSmall.gfx.fillRect(65535, 0, 0.005, 10);
      const smallStats = getFastWebGLGraphicsBatchStats(hSmall.gfx)!;
      expect(smallStats.triCount).toBe(8);
      expect(smallStats.hasFastSeg).toBe(true);
      expect(smallStats.hasLegacySeg).toBe(false);
    }
  });
});
