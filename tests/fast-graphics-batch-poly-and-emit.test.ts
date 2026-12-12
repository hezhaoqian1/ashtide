import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
  tryFillConvexPolyFanFastBatch,
  tryFillQuadFastBatch,
  tryFillStarPolyFastBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { fillStyledConvexPolyFast, fillStyledQuadFast } from '../src/render/ashlingVisuals.ts';
import type { TurretClipBounds } from '../src/render/turretVisuals.ts';

interface CapturedVertexBuffer {
  f32: Float32Array;
  u32: Uint32Array;
  vertexCount: number;
}

function createWebGLFastHarness(camMatrix?: {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}) {
  const mat = camMatrix ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const vertexCapacity = 6000;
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

  return { gfx, pipeline, renderer, camera, renderAndSnapshot };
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
  });
});
