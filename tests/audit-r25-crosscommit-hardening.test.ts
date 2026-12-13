import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => {
  class MockScene {
    add: unknown;
    cameras: unknown;
    events: unknown;
    input: unknown;
    scale: unknown;
    textures: unknown;
    time: unknown;
    constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Math: {
        Clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
      },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            P: 80,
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
    Scene: MockScene,
  };
});

const fastBatchStarTelemetry = {
  starHits: 0,
  starTris: 0,
};

vi.mock('../src/render/fastGraphicsBatch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/fastGraphicsBatch.ts')>();
  return {
    ...actual,
    tryFillStarPolyFastBatch(
      gfx: unknown,
      cx: number,
      cy: number,
      verts: ArrayLike<number>,
      count: number,
    ): boolean {
      const ok = actual.tryFillStarPolyFastBatch(gfx, cx, cy, verts, count);
      if (ok) {
        fastBatchStarTelemetry.starHits += 1;
        fastBatchStarTelemetry.starTris += count;
      }
      return ok;
    },
  };
});

import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
  tryFillConvexPolyFanFastBatch,
  tryFillStarPolyFastBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  fillClippedConvexPolyCanvas2D,
  fillStyledClippedRectFast,
  fillStyledConvexPolyFast,
  fillStyledQuadFast,
  fillStyledStarPolyFast,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import {
  createFillStyleBatchScratch,
  emitSwarmLodWedgeFast,
  fillThickLineBatched,
  type BatchGraphicsLike,
} from '../src/render/graphicsBatch.ts';
import {
  createDefenseLineThreatScratch,
  drawDefenseLineProximityCue,
  type DefenseLineGraphicsLike,
  type DefenseLineThreatState,
} from '../src/render/defenseLineVisuals.ts';
import {
  drawClimaxVictoryCrest,
  type VictoryOutroGraphicsLike,
} from '../src/render/victoryOutro.ts';
import {
  arcSurvivesClipBounds,
  drawPrecomputedArcFast,
  drawPrecomputedRingFast,
  fillConvexPolyFan,
  fillThickLineFast,
  fillTriangleFan,
} from '../src/game/AshtideScene.ts';
import type { TurretClipBounds } from '../src/render/turretVisuals.ts';
import type Phaser from 'phaser';

const HIGHWAY_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

function createInstalledWebGLMock() {
  const pipeline = {
    vertexCount: 0,
    vertexCapacity: 4096,
    currentBatch: null,
    vertexViewF32: new Float32Array(4096 * 7),
    vertexViewU32: new Uint32Array(4096 * 7),
    setGameObject() {},
    batchTri() {},
    flush() {},
    manager: { set() {} },
  };
  let fillStyleCalls = 0;
  let fillTriangleWrapperCalls = 0;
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
    fillStyleCalls += 1;
    return installedFillStyle.call(gfx, c, a) as typeof gfx;
  };
  return {
    gfx,
    get fillStyleCalls() {
      return fillStyleCalls;
    },
    get fillTriangleWrapperCalls() {
      return fillTriangleWrapperCalls;
    },
    resetCounters() {
      fillStyleCalls = 0;
      fillTriangleWrapperCalls = 0;
    },
  };
}

function createSimpleWebGLTracker() {
  let fillStyleCalls = 0;
  let fillTriangleCalls = 0;
  let fillRectCalls = 0;
  const gfx = {
    fillStyle(_c: number, _a = 1) {
      fillStyleCalls += 1;
      return gfx;
    },
    fillRect(_x: number, _y: number, _w: number, _h: number) {
      fillRectCalls += 1;
      return gfx;
    },
    fillTriangle(_x0: number, _y0: number, _x1: number, _y1: number, _x2: number, _y2: number) {
      fillTriangleCalls += 1;
      return gfx;
    },
    beginPath() {
      return gfx;
    },
    moveTo() {
      return gfx;
    },
    lineTo() {
      return gfx;
    },
    closePath() {
      return gfx;
    },
    fillPath() {
      return gfx;
    },
    strokePath() {
      return gfx;
    },
    lineStyle() {
      return gfx;
    },
  };
  return {
    gfx,
    get fillStyleCalls() {
      return fillStyleCalls;
    },
    get fillTriangleCalls() {
      return fillTriangleCalls;
    },
    get fillRectCalls() {
      return fillRectCalls;
    },
  };
}

function createCanvas2DTracker() {
  let fillStyleCalls = 0;
  let fillPathCalls = 0;
  let fillRectCalls = 0;
  let strokePathCalls = 0;
  const polyVertCounts: number[] = [];
  let curVerts = 0;
  const gfx = {
    fillStyle(_c: number, _a = 1) {
      fillStyleCalls += 1;
      return gfx;
    },
    lineStyle(_w: number, _c: number, _a = 1) {
      return gfx;
    },
    fillRect(_x: number, _y: number, _w: number, _h: number) {
      fillRectCalls += 1;
      return gfx;
    },
    beginPath() {
      curVerts = 0;
      return gfx;
    },
    moveTo(_x: number, _y: number) {
      curVerts += 1;
      return gfx;
    },
    lineTo(_x: number, _y: number) {
      curVerts += 1;
      return gfx;
    },
    closePath() {
      return gfx;
    },
    fillPath() {
      fillPathCalls += 1;
      polyVertCounts.push(curVerts);
      curVerts = 0;
      return gfx;
    },
    strokePath() {
      strokePathCalls += 1;
      curVerts = 0;
      return gfx;
    },
  };
  return {
    gfx,
    polyVertCounts,
    get fillStyleCalls() {
      return fillStyleCalls;
    },
    get fillPathCalls() {
      return fillPathCalls;
    },
    get fillRectCalls() {
      return fillRectCalls;
    },
    get strokePathCalls() {
      return strokePathCalls;
    },
  };
}

describe('Audit R25 cross-commit hardening (8 defects: 5x P1 + 3x P2)', () => {
  it('R25 #1 [P2 · victoryOutro]: fillEllipseFan12 on Canvas2D emits a single 12-vertex polygon (0 interior diagonal seams, 10x fewer halo fillPaths)', () => {
    const c2d = createCanvas2DTracker();
    drawClimaxVictoryCrest(c2d.gfx as unknown as VictoryOutroGraphicsLike, {
      alpha: 1,
      scale: 1,
      visualTimeMs: 420,
    });
    expect(c2d.strokePathCalls).toBe(0);
    // First polygon drawn by drawClimaxVictoryCrest is the interior 12-vertex golden halo.
    // Before fix: Canvas2D emitted 10 separate 3-vertex triangles fanned from v0 (0 12-vert polygons).
    expect(c2d.polyVertCounts[0]).toBe(12);
    expect(c2d.polyVertCounts.filter((n) => n === 12).length).toBe(1);
    // Total fillPathCalls drops by 9 (1 halo 12-gon polygon + 28 wing/crown/gem triangles = 29, down from 38).
    expect(c2d.fillPathCalls).toBe(29);
  });

  it('R25 #3 [P1 · fastGraphicsBatch]: tryFillConvexPolyFanFastBatch & tryFillStarPolyFastBatch reject null/undefined/{} verts cleanly without throwing', () => {
    const wgl = createInstalledWebGLMock();
    wgl.gfx.fillStyle(0xffffff, 1);

    const badVerts = [null, undefined, {}, 'abc', 123] as unknown as ArrayLike<number>[];
    for (const v of badVerts) {
      expect(() => tryFillConvexPolyFanFastBatch(wgl.gfx, v, 3)).not.toThrow();
      expect(tryFillConvexPolyFanFastBatch(wgl.gfx, v, 3)).toBe(false);

      expect(() => tryFillStarPolyFastBatch(wgl.gfx, 270, 320, v, 3)).not.toThrow();
      expect(tryFillStarPolyFastBatch(wgl.gfx, 270, 320, v, 3)).toBe(false);
    }
    const stats = getFastWebGLGraphicsBatchStats(wgl.gfx)!;
    expect(stats.triCount).toBe(0);
  });

  it('R25 #4 [P1 · ashlingVisuals]: exported fast helpers guard null/undefined/partial Graphics and null/{} verts across interior, clipped & unclipped paths', () => {
    const validVerts = new Float64Array([200, 300, 230, 300, 230, 330, 200, 330]);
    const straddleVerts = new Float64Array([40, 300, 80, 300, 80, 330, 40, 330]);
    const badVertsList = [null, undefined, {}, new Float64Array(4)] as unknown as Float64Array[];

    let styleCalls = 0;
    const partialGList = [
      null,
      undefined,
      {},
      {
        fillStyle: () => {
          styleCalls += 1;
        },
      },
      {
        fillStyle: () => {
          styleCalls += 1;
        },
        fillRect: () => {},
      },
      {
        fillTriangle: () => {},
      },
    ] as unknown as AshlingVisualGraphicsLike[];

    const wgl = createSimpleWebGLTracker();
    const c2d = createCanvas2DTracker();

    // Bad verts on valid WebGL & Canvas2D Graphics
    for (const badV of badVertsList) {
      expect(() =>
        fillStyledConvexPolyFast(wgl.gfx as unknown as AshlingVisualGraphicsLike, badV, 4, 0xffffff, 1, HIGHWAY_CLIP, false),
      ).not.toThrow();
      expect(
        fillStyledConvexPolyFast(wgl.gfx as unknown as AshlingVisualGraphicsLike, badV, 4, 0xffffff, 1, HIGHWAY_CLIP, false),
      ).toBe(false);

      expect(() =>
        fillStyledStarPolyFast(wgl.gfx as unknown as AshlingVisualGraphicsLike, 215, 315, badV, 4, 0xffffff, 1, HIGHWAY_CLIP, false),
      ).not.toThrow();
      expect(
        fillStyledStarPolyFast(wgl.gfx as unknown as AshlingVisualGraphicsLike, 215, 315, badV, 4, 0xffffff, 1, HIGHWAY_CLIP, false),
      ).toBe(false);

      expect(() =>
        fillClippedConvexPolyCanvas2D(c2d.gfx as unknown as AshlingVisualGraphicsLike, badV, 4, HIGHWAY_CLIP),
      ).not.toThrow();
      expect(
        fillClippedConvexPolyCanvas2D(c2d.gfx as unknown as AshlingVisualGraphicsLike, badV, 4, HIGHWAY_CLIP),
      ).toBe(false);
    }
    expect(wgl.fillStyleCalls).toBe(0);
    expect(wgl.fillTriangleCalls).toBe(0);
    expect(c2d.fillStyleCalls).toBe(0);
    expect(c2d.fillPathCalls).toBe(0);

    // Null / partial Graphics across all 5 helpers (interior, straddling & unclipped)
    for (const pg of partialGList) {
      for (const verts of [validVerts, straddleVerts]) {
        for (const clip of [HIGHWAY_CLIP, undefined]) {
          expect(() =>
            fillStyledConvexPolyFast(pg, verts, 4, 0xffffff, 1, clip, false),
          ).not.toThrow();
          expect(fillStyledConvexPolyFast(pg, verts, 4, 0xffffff, 1, clip, false)).toBe(false);

          expect(() =>
            fillStyledStarPolyFast(pg, 215, 315, verts, 4, 0xffffff, 1, clip, false),
          ).not.toThrow();
          expect(fillStyledStarPolyFast(pg, 215, 315, verts, 4, 0xffffff, 1, clip, false)).toBe(false);
        }
        expect(() => fillClippedConvexPolyCanvas2D(pg, verts, 4, HIGHWAY_CLIP)).not.toThrow();
        expect(fillClippedConvexPolyCanvas2D(pg, verts, 4, HIGHWAY_CLIP)).toBe(false);
      }

      for (const clip of [HIGHWAY_CLIP, undefined]) {
        expect(() =>
          fillStyledClippedRectFast(pg, 200, 300, 20, 10, 0xffffff, 1, clip, false),
        ).not.toThrow();
        expect(() =>
          fillStyledQuadFast(pg, 200, 300, 220, 300, 220, 320, 200, 320, 0xffffff, 1, clip, false),
        ).not.toThrow();
        expect(() =>
          fillStyledQuadFast(pg, 40, 300, 80, 300, 80, 320, 40, 320, 0xffffff, 1, clip, false),
        ).not.toThrow();
      }
    }
    // Only partialG = { fillStyle, fillRect } can legally draw fillStyledClippedRectFast (2 calls: clipped + unclipped).
    // All polygon/quad/star calls on incapable partial Graphics MUST emit 0 orphan fillStyle!
    expect(styleCalls).toBe(2);
  });

  it('R25 #5 [P2 · ashlingVisuals]: strictly-interior & unclipped zero-area slivers and ±1e308 coords reject cleanly with 0 orphan fillStyle on WebGL & Canvas2D', () => {
    const wgl = createSimpleWebGLTracker();
    const c2d = createCanvas2DTracker();

    const collinearPoly = new Float64Array([200, 300, 210, 300, 220, 300, 230, 300]);
    const hugePoly = new Float64Array([-1e308, 300, 1e308, 300, 220, 330, 200, 330]);

    for (const clip of [HIGHWAY_CLIP, undefined]) {
      // Zero-area interior/unclipped quad
      expect(
        fillStyledQuadFast(
          wgl.gfx as unknown as AshlingVisualGraphicsLike,
          200,
          300,
          210,
          300,
          220,
          300,
          205,
          300,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);
      expect(
        fillStyledQuadFast(
          c2d.gfx as unknown as AshlingVisualGraphicsLike,
          200,
          300,
          210,
          300,
          220,
          300,
          205,
          300,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);

      // Huge ±1e308 quad
      expect(
        fillStyledQuadFast(
          wgl.gfx as unknown as AshlingVisualGraphicsLike,
          -1e308,
          300,
          1e308,
          300,
          220,
          330,
          200,
          330,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);
      expect(
        fillStyledQuadFast(
          c2d.gfx as unknown as AshlingVisualGraphicsLike,
          -1e308,
          300,
          1e308,
          300,
          220,
          330,
          200,
          330,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);

      // Zero-area interior/unclipped convex poly
      expect(
        fillStyledConvexPolyFast(
          wgl.gfx as unknown as AshlingVisualGraphicsLike,
          collinearPoly,
          4,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);
      expect(
        fillStyledConvexPolyFast(
          c2d.gfx as unknown as AshlingVisualGraphicsLike,
          collinearPoly,
          4,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);

      // Huge ±1e308 convex poly
      expect(
        fillStyledConvexPolyFast(
          wgl.gfx as unknown as AshlingVisualGraphicsLike,
          hugePoly,
          4,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);
      expect(
        fillStyledConvexPolyFast(
          c2d.gfx as unknown as AshlingVisualGraphicsLike,
          hugePoly,
          4,
          0xffaa00,
          1,
          clip,
          false,
        ),
      ).toBe(false);
    }

    expect(wgl.fillStyleCalls).toBe(0);
    expect(wgl.fillTriangleCalls).toBe(0);
    expect(c2d.fillStyleCalls).toBe(0);
    expect(c2d.fillPathCalls).toBe(0);
  });

  it('R25 #6 [P1 · graphicsBatch]: emitSwarmLodWedgeFast & fillThickLineBatched guard null/partial Graphics, null clipBounds, and null scratch', () => {
    const scratch = createFillStyleBatchScratch();
    const wgl = createSimpleWebGLTracker();
    const noFillStyleG = { fillTriangle: () => {} } as unknown as BatchGraphicsLike;

    expect(() =>
      emitSwarmLodWedgeFast(null as unknown as BatchGraphicsLike, 200, 300, 12, HIGHWAY_CLIP, true),
    ).not.toThrow();
    expect(
      emitSwarmLodWedgeFast(null as unknown as BatchGraphicsLike, 200, 300, 12, HIGHWAY_CLIP, true),
    ).toBe(false);
    expect(() =>
      emitSwarmLodWedgeFast(
        wgl.gfx as unknown as BatchGraphicsLike,
        200,
        300,
        12,
        null as unknown as TurretClipBounds,
        true,
      ),
    ).not.toThrow();
    expect(
      emitSwarmLodWedgeFast(
        wgl.gfx as unknown as BatchGraphicsLike,
        200,
        300,
        12,
        null as unknown as TurretClipBounds,
        true,
      ),
    ).toBe(false);

    expect(() =>
      fillThickLineBatched(
        null as unknown as BatchGraphicsLike,
        100,
        200,
        200,
        200,
        3,
        0xffffff,
        1,
        scratch,
        HIGHWAY_CLIP,
      ),
    ).not.toThrow();
    expect(
      fillThickLineBatched(
        noFillStyleG,
        100,
        200,
        200,
        200,
        3,
        0xffffff,
        1,
        scratch,
        HIGHWAY_CLIP,
      ),
    ).toBe(false);
    expect(
      fillThickLineBatched(
        wgl.gfx as unknown as BatchGraphicsLike,
        100,
        200,
        200,
        200,
        3,
        0xffffff,
        1,
        null as unknown as ReturnType<typeof createFillStyleBatchScratch>,
        HIGHWAY_CLIP,
      ),
    ).toBe(false);
    expect(
      fillThickLineBatched(
        wgl.gfx as unknown as BatchGraphicsLike,
        100,
        200,
        200,
        200,
        3,
        0xffffff,
        1,
        scratch,
        null as unknown as TurretClipBounds,
      ),
    ).toBe(false);
    expect(wgl.fillStyleCalls).toBe(0);
    expect(wgl.fillTriangleCalls).toBe(0);
  });

  it('R25 #7 [P1 · defenseLineVisuals]: drawDefenseLineProximityCue guards null/partial Graphics and null/corrupted state with 0 orphan draw calls', () => {
    const active = createDefenseLineThreatScratch();
    active.count = 1;
    active.maxUrgency = 0.85;
    active.slots[0]!.x = 270;
    active.slots[0]!.halfWidth = 42;
    active.slots[0]!.urgency = 0.85;
    active.slots[0]!.isBoss = false;

    let styleCalls = 0;
    let rectCalls = 0;
    const partialGraphicsList = [
      null,
      undefined,
      {},
      {
        fillStyle: () => {
          styleCalls += 1;
        },
      },
      {
        fillStyle: () => {
          styleCalls += 1;
        },
        fillRect: () => {
          rectCalls += 1;
        },
      },
    ] as unknown as DefenseLineGraphicsLike[];

    for (const pg of partialGraphicsList) {
      expect(() =>
        drawDefenseLineProximityCue(pg, active, 50, 490, 74, 820, true, 1, 100),
      ).not.toThrow();
    }
    expect(styleCalls).toBe(0);
    expect(rectCalls).toBe(0);

    const wgl = createSimpleWebGLTracker();
    const badStates = [
      null,
      undefined,
      {},
      { count: 1, slots: null },
    ] as unknown as DefenseLineThreatState[];
    for (const bs of badStates) {
      expect(() =>
        drawDefenseLineProximityCue(
          wgl.gfx as unknown as DefenseLineGraphicsLike,
          bs,
          50,
          490,
          74,
          820,
          true,
          1,
          100,
        ),
      ).not.toThrow();
    }
    expect(wgl.fillStyleCalls).toBe(0);
    expect(wgl.fillRectCalls).toBe(0);
  });

  it('R25 #8 [P1 & P2 · AshtideScene]: exported helpers guard null/partial Graphics, null verts/table & null clipBounds, AND unclipped WebGL fillTriangleFan routes via tryFillStarPolyFastBatch', () => {
    const validVerts = new Float64Array([200, 300, 230, 300, 230, 330, 200, 330]);
    const validArcTable = new Float32Array([1, 0, 0, 1, -1, 0]);
    const noFillStyleWebGL = { fillTriangle: () => {} } as unknown as Phaser.GameObjects.Graphics;
    const wgl = createSimpleWebGLTracker();

    // Null Graphics / null verts / null table / null clipBounds across all 6 exported helpers
    for (const badG of [null, undefined, {}, noFillStyleWebGL] as unknown as Phaser.GameObjects.Graphics[]) {
      expect(() => fillConvexPolyFan(badG, validVerts, 4, HIGHWAY_CLIP)).not.toThrow();
      expect(() => fillTriangleFan(badG, 215, 315, validVerts, 4, HIGHWAY_CLIP)).not.toThrow();
      expect(() =>
        fillThickLineFast(badG, 100, 200, 200, 200, 3, 0xffffff, 1, HIGHWAY_CLIP),
      ).not.toThrow();
      expect(() =>
        drawPrecomputedArcFast(badG, 270, 320, 24, validArcTable, 3, 0xffffff, 1, HIGHWAY_CLIP),
      ).not.toThrow();
      expect(() =>
        drawPrecomputedRingFast(badG, 270, 320, 24, 12, 3, 0xffffff, 1, HIGHWAY_CLIP),
      ).not.toThrow();
    }

    expect(
      fillThickLineFast(noFillStyleWebGL, 100, 200, 200, 200, 3, 0xffffff, 1, HIGHWAY_CLIP, false),
    ).toBe(false);
    expect(
      drawPrecomputedArcFast(noFillStyleWebGL, 270, 320, 24, validArcTable, 3, 0xffffff, 1, HIGHWAY_CLIP, false),
    ).toBe(false);
    expect(
      drawPrecomputedRingFast(noFillStyleWebGL, 270, 320, 24, 12, 3, 0xffffff, 1, HIGHWAY_CLIP, false, false),
    ).toBe(false);

    // Null / non-object verts & unitTable & null clipBounds on valid WebGL Graphics
    const wg = wgl.gfx as unknown as Phaser.GameObjects.Graphics;
    for (const badArr of [null, undefined, {}]) {
      expect(() => fillConvexPolyFan(wg, badArr as unknown as Float64Array, 4, HIGHWAY_CLIP)).not.toThrow();
      expect(() => fillTriangleFan(wg, 215, 315, badArr as unknown as Float64Array, 4, HIGHWAY_CLIP)).not.toThrow();
      expect(() =>
        arcSurvivesClipBounds(270, 320, 24, badArr as unknown as Float32Array, 3, HIGHWAY_CLIP),
      ).not.toThrow();
      expect(
        arcSurvivesClipBounds(270, 320, 24, badArr as unknown as Float32Array, 3, HIGHWAY_CLIP),
      ).toBe(false);
      expect(() =>
        drawPrecomputedArcFast(wg, 270, 320, 24, badArr as unknown as Float32Array, 3, 0xffffff, 1, HIGHWAY_CLIP),
      ).not.toThrow();
      expect(
        drawPrecomputedArcFast(wg, 270, 320, 24, badArr as unknown as Float32Array, 3, 0xffffff, 1, HIGHWAY_CLIP),
      ).toBe(false);
    }

    const nullClip = null as unknown as TurretClipBounds;
    expect(() => fillConvexPolyFan(wg, validVerts, 4, nullClip)).not.toThrow();
    expect(() => fillTriangleFan(wg, 215, 315, validVerts, 4, nullClip)).not.toThrow();
    expect(fillThickLineFast(wg, 100, 200, 200, 200, 3, 0xffffff, 1, nullClip)).toBe(false);
    expect(arcSurvivesClipBounds(270, 320, 24, validArcTable, 3, nullClip)).toBe(false);
    expect(drawPrecomputedArcFast(wg, 270, 320, 24, validArcTable, 3, 0xffffff, 1, nullClip)).toBe(false);
    expect(drawPrecomputedRingFast(wg, 270, 320, 24, 12, 3, 0xffffff, 1, nullClip)).toBe(false);
    expect(wgl.fillStyleCalls).toBe(0);
    expect(wgl.fillTriangleCalls).toBe(0);

    // P2: unclipped WebGL fillTriangleFan MUST route through tryFillStarPolyFastBatch (0 fillTriangle fallback)
    const fast = createInstalledWebGLMock();
    fast.gfx.fillStyle(0x38bdf8, 0.9);
    fastBatchStarTelemetry.starHits = 0;
    fastBatchStarTelemetry.starTris = 0;
    fillTriangleFan(
      fast.gfx as unknown as Phaser.GameObjects.Graphics,
      215,
      315,
      validVerts,
      4,
      HIGHWAY_CLIP,
    );
    const stats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
    expect(fastBatchStarTelemetry.starHits).toBe(1);
    expect(fastBatchStarTelemetry.starTris).toBe(4);
    expect(stats.triCount).toBe(4);
    expect(stats.hasLegacySeg).toBe(false);
  });
});
