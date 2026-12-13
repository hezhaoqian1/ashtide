import { describe, expect, it, vi } from 'vitest';
import { TURRET_DELIVERIES, type RecoilTier, type TurretDelivery } from '../src/data/types.ts';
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
import {
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  drawTelegraphCue,
  drawTelegraphCueBatch,
  type TelegraphClipBounds,
  type TelegraphCueSpec,
  type TelegraphGraphicsLike,
  type TelegraphUrgency,
} from '../src/render/telegraphVisuals';
import {
  WEAPON_MUZZLE_BACKING_HEX,
  drawWeaponMuzzleFlash,
  type WeaponMuzzleClipBounds,
  type WeaponMuzzleDrawInput,
  type WeaponMuzzleGraphicsLike,
} from '../src/render/weaponMuzzleFx';

type CombinedGraphicsLike = TelegraphGraphicsLike & WeaponMuzzleGraphicsLike;

const HIGHWAY_CLIP: TelegraphClipBounds = {
  minX: TELEGRAPH_DEFAULT_CLIP_BOUNDS.minX,
  maxX: TELEGRAPH_DEFAULT_CLIP_BOUNDS.maxX,
  minY: TELEGRAPH_DEFAULT_CLIP_BOUNDS.minY,
  maxY: TELEGRAPH_DEFAULT_CLIP_BOUNDS.maxY,
};

const A11Y_FLASH_ON: AccessibilitySettings = {
  flashEnabled: true,
  flashIntensity: 1.0,
  shakeEnabled: true,
  shakeIntensity: 1.0,
  reducedMotion: false,
};

const A11Y_FLASH_PARTIAL: AccessibilitySettings = {
  flashEnabled: true,
  flashIntensity: 0.45,
  shakeEnabled: true,
  shakeIntensity: 0.5,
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
  flashIntensity: 1.0,
  shakeEnabled: false,
  shakeIntensity: 0,
  reducedMotion: true,
};

const ALL_URGENCIES: readonly TelegraphUrgency[] = ['standard', 'critical', 'boss'];
const ALL_RECOIL_TIERS: readonly RecoilTier[] = ['light', 'medium', 'heavy'];

const OCTAGON_CORE_DELIVERIES: ReadonlySet<TurretDelivery> = new Set([
  'pierce_slug',
  'rapid_stream',
  'escalating_lance',
]);

interface CapturedVertexBuffer {
  f32: Float32Array;
  u32: Uint32Array;
  vertexCount: number;
  materializedLegacyCmds: Array<number | boolean>;
}

interface FastHarnessOptions {
  forceFillTriangleFallback?: boolean;
  camMatrix?: { a: number; b: number; c: number; d: number; e: number; f: number };
  vertexCapacity?: number;
}

function unpackRgbFromU32(packed: number): number {
  return packed & 0xffffff;
}

function createWebGLFastHarness(opts?: FastHarnessOptions) {
  const mat = opts?.camMatrix ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const vertexCapacity = opts?.vertexCapacity ?? 32_000;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const flushedChunks: Array<{ f32: Float32Array; u32: Uint32Array; vertexCount: number }> = [];
  const materializedLegacyCmds: Array<number | boolean> = [];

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
    renderWebGL() {
      for (let i = 0; i < gfx.commandBuffer.length; i += 1) {
        materializedLegacyCmds.push(gfx.commandBuffer[i]!);
      }
    },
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
    materializedLegacyCmds.length = 0;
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
      materializedLegacyCmds: materializedLegacyCmds.slice(),
    };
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

function assertBackingBeforeForeground(
  label: string,
  snap: CapturedVertexBuffer,
  backingHex: number,
  expectBackingPresent = true,
): void {
  let seenNonBacking = false;
  let backingVerts = 0;
  let foregroundVerts = 0;
  for (let v = 0; v < snap.vertexCount; v += 1) {
    const rgb = unpackRgbFromU32(snap.u32[v * 7 + 6]!);
    if (rgb === backingHex) {
      expect(
        seenNonBacking,
        `${label}: backing vertex ${v} appeared AFTER foreground vertex (violates 2-Pass order)`,
      ).toBe(false);
      backingVerts += 1;
    } else {
      seenNonBacking = true;
      foregroundVerts += 1;
    }
  }
  if (expectBackingPresent) {
    expect(backingVerts, `${label}: Pass-1 backing emitted`).toBeGreaterThan(0);
  }
  expect(foregroundVerts, `${label}: Pass-2 foreground emitted`).toBeGreaterThan(0);
}

function assertExactFastVsBaselineParity(
  label: string,
  drawFn: (g: CombinedGraphicsLike) => void,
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
  drawFn(fastH.gfx as unknown as CombinedGraphicsLike);
  const fastTelemetry = {
    quadHits: directTelemetry.quadHits,
    quadTris: directTelemetry.quadTris,
    fanHits: directTelemetry.fanHits,
    fanTris: directTelemetry.fanTris,
    fanCounts: [...directTelemetry.fanCounts],
  };
  const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;

  resetDirectTelemetry();
  drawFn(refH.gfx as unknown as CombinedGraphicsLike);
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
  expect(
    refTelemetry.quadHits + refTelemetry.fanHits,
    `${label}: baseline bypassed direct emitters`,
  ).toBe(0);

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
    quadHits: fastTelemetry.quadHits,
    fanHits: fastTelemetry.fanHits,
    fanCounts: fastTelemetry.fanCounts,
    refFallbackTris: refH.counters.fillTriangleWrapperCalls,
    fillStyleCalls: fastH.counters.fillStyleCalls,
    fillRectCalls: fastH.counters.fillRectWrapperCalls,
    snap: fastSnap,
  };
}

describe('[#361] WebGL Fast-Batch Part 3: telegraphVisuals & weaponMuzzleFx', () => {
  it('1. telegraphVisuals.ts: routes 100% of area_blast, lane_charge, ranged_drop & batch cues via direct fast-batch with bit-for-bit Float32/Uint32 parity (interior, straddling, Flash-ON/OFF/reducedMotion, collapsed ring & throttled)', () => {
    const rotatedMat = { a: 0.92, b: 0.39, c: -0.39, d: 0.92, e: 18.5, f: -11.25 };

    // 1A. All 3 telegraph archetypes x 3 urgencies x Flash-ON / Flash-OFF / reducedMotion (strictly interior)
    const interiorSpecs: ReadonlyArray<{ readonly label: string; readonly spec: TelegraphCueSpec }> = [
      {
        label: 'area_blast:mid',
        spec: { kind: 'area_blast', x: 270, y: 380, radius: 58, progress: 0.48 },
      },
      {
        // High progress + compact radius collapses innerR so rIn <= 0.25 on BOTH backing & foreground -> exercises fillClippedTriBatched (3-vert fan)!
        label: 'area_blast:collapsedInner',
        spec: { kind: 'area_blast', x: 270, y: 380, radius: 8, progress: 0.98 },
      },
      {
        label: 'lane_charge:3chevrons',
        spec: { kind: 'lane_charge', x: 270, y: 220, width: 62, length: 180, progress: 0.62 },
      },
      {
        label: 'lane_charge:endYShort',
        spec: { kind: 'lane_charge', x: 270, y: 500, width: 40, endY: 536, progress: 0.35 },
      },
      {
        label: 'ranged_drop:angled',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 440,
          radius: 36,
          progress: 0.55,
          incomingAngleRad: -Math.PI * 0.37,
        },
      },
      {
        label: 'ranged_drop:throttledCalm',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 440,
          radius: 36,
          progress: 0.55,
          throttled: true,
        },
      },
    ];

    for (const entry of interiorSpecs) {
      for (const urgency of ALL_URGENCIES) {
        const spec: TelegraphCueSpec = { ...entry.spec, urgency };
        const resFlashOn = assertExactFastVsBaselineParity(
          `telegraph:${entry.label}:${urgency}:flashOn`,
          (g) => {
            expect(
              drawTelegraphCue(g, spec, {
                clipBounds: HIGHWAY_CLIP,
                flashVisible: true,
                flashIntensity: 0.85,
                timeMs: 310,
                reducedMotion: false,
              }),
            ).toBe(true);
          },
          { expectAllTrisDirect: true, camMatrix: rotatedMat },
        );
        assertBackingBeforeForeground(
          `telegraph:${entry.label}:${urgency}:flashOn`,
          resFlashOn.snap,
          TELEGRAPH_BACKING_HEX,
          spec.throttled !== true,
        );
        if (entry.label === 'area_blast:collapsedInner') {
          // 12 collapsed inner-ring tris x 2 passes = 24 count===3 fans
          expect(resFlashOn.fanCounts.filter((c) => c === 3).length).toBeGreaterThanOrEqual(24);
        }

        const resFlashOff = assertExactFastVsBaselineParity(
          `telegraph:${entry.label}:${urgency}:flashOff`,
          (g) => {
            expect(
              drawTelegraphCue(g, spec, {
                clipBounds: HIGHWAY_CLIP,
                flashVisible: false,
                flashIntensity: 0,
                timeMs: 310,
                reducedMotion: false,
              }),
            ).toBe(true);
          },
          { expectAllTrisDirect: true, camMatrix: rotatedMat },
        );

        const resReduced = assertExactFastVsBaselineParity(
          `telegraph:${entry.label}:${urgency}:reducedMotion`,
          (g) => {
            expect(
              drawTelegraphCue(g, spec, {
                clipBounds: HIGHWAY_CLIP,
                flashVisible: true,
                flashIntensity: 1.0,
                timeMs: 890,
                reducedMotion: true,
              }),
            ).toBe(true);
          },
          { expectAllTrisDirect: true, camMatrix: rotatedMat },
        );

        // reducedMotion === true MUST match Flash-OFF bit-for-bit regardless of timeMs
        expect(Array.from(resReduced.snap.u32)).toEqual(Array.from(resFlashOff.snap.u32));
        expect(Array.from(resReduced.snap.f32)).toEqual(Array.from(resFlashOff.snap.f32));
      }
    }

    // 1B. Straddling all 4 highway edges & corners (produces clipped 3/5/6/7/8-vert convex fans!)
    const straddleSpecs: ReadonlyArray<{ readonly label: string; readonly spec: TelegraphCueSpec }> = [
      { label: 'area:leftEdge', spec: { kind: 'area_blast', x: 52, y: 380, radius: 54, progress: 0.4 } },
      { label: 'area:rightCorner', spec: { kind: 'area_blast', x: 486, y: 80, radius: 54, progress: 0.65 } },
      { label: 'area:bottomEdge', spec: { kind: 'area_blast', x: 270, y: 822, radius: 48, progress: 0.85 } },
      { label: 'lane:leftStraddle', spec: { kind: 'lane_charge', x: 56, y: 200, width: 64, length: 180, progress: 0.5 } },
      { label: 'lane:topBottomClip', spec: { kind: 'lane_charge', x: 270, y: 40, width: 58, length: 820, progress: 0.7 } },
      {
        label: 'drop:topLeftCorner',
        spec: {
          kind: 'ranged_drop',
          x: 56,
          y: 80,
          radius: 42,
          progress: 0.35,
          incomingAngleRad: -Math.PI * 0.72,
        },
      },
      {
        label: 'drop:bullseyePentagonClip',
        spec: {
          kind: 'ranged_drop',
          x: 51,
          y: 400,
          radius: 36,
          progress: 0.5,
          incomingAngleRad: -Math.PI * 0.5,
        },
      },
      {
        label: 'area:tangentLeftPentagon',
        spec: {
          kind: 'area_blast',
          x: 92,
          y: 400,
          radius: 42,
          progress: 0.4,
        },
      },
      {
        label: 'drop:rightBottomCorner',
        spec: {
          kind: 'ranged_drop',
          x: 486,
          y: 820,
          radius: 40,
          progress: 0.6,
          incomingAngleRad: 0.4,
        },
      },
    ];

    let observedClippedNonQuadFan = false;
    for (const tc of straddleSpecs) {
      const res = assertExactFastVsBaselineParity(
        `telegraph:straddle:${tc.label}`,
        (g) => {
          expect(
            drawTelegraphCue(g, tc.spec, {
              clipBounds: HIGHWAY_CLIP,
              flashVisible: true,
              flashIntensity: 0.9,
              timeMs: 420,
              reducedMotion: false,
            }),
          ).toBe(true);
        },
        { expectAllTrisDirect: true, camMatrix: rotatedMat },
      );
      if (res.fanCounts.some((c) => c >= 5 || c === 3)) {
        observedClippedNonQuadFan = true;
      }
      assertBackingBeforeForeground(`telegraph:straddle:${tc.label}`, res.snap, TELEGRAPH_BACKING_HEX);
    }
    expect(
      observedClippedNonQuadFan,
      'straddling clips must exercise non-quad convex fan fast-batch path',
    ).toBe(true);

    // 1C. drawTelegraphCueBatch global Plan-A 2-Pass backing-before-foreground across mixed cues
    const batchSpecs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 220, y: 340, radius: 52, progress: 0.52, urgency: 'boss' },
      { kind: 'lane_charge', x: 310, y: 180, width: 56, length: 210, progress: 0.44, urgency: 'critical' },
      { kind: 'ranged_drop', x: 180, y: 520, radius: 34, progress: 0.72, urgency: 'standard' },
      { kind: 'area_blast', x: 54, y: 400, radius: 44, progress: 0.3, urgency: 'critical' },
    ];
    const batchRes = assertExactFastVsBaselineParity(
      'telegraph:drawTelegraphCueBatch',
      (g) => {
        expect(
          drawTelegraphCueBatch(g, batchSpecs, batchSpecs.length, HIGHWAY_CLIP, true, 0.9, 250, false),
        ).toBe(batchSpecs.length);
      },
      { expectAllTrisDirect: true, camMatrix: rotatedMat },
    );
    assertBackingBeforeForeground('telegraph:drawTelegraphCueBatch', batchRes.snap, TELEGRAPH_BACKING_HEX);
  });

  it('2. weaponMuzzleFx.ts: routes 100% of all 6 turret deliveries (bright 3-pass, Flash-OFF, reducedMotion & throttled 10-gon disk; interior & straddling) via direct fast-batch with bit-for-bit Float32/Uint32 parity', () => {
    const rotatedMat = { a: 0.88, b: -0.47, c: 0.47, d: 0.88, e: -15.5, f: 22.25 };

    // 2A. All 6 deliveries x Redline OFF/ON x shotSeq even/odd x Flash-ON / Flash-partial / Flash-OFF / reducedMotion
    for (const delivery of TURRET_DELIVERIES) {
      for (const inRedline of [false, true] as const) {
        for (const shotSeq of [0, 1] as const) {
          const recoilTier = ALL_RECOIL_TIERS[(shotSeq + (inRedline ? 1 : 0)) % ALL_RECOIL_TIERS.length]!;
          const input: WeaponMuzzleDrawInput = {
            x: 270,
            y: 780,
            angle: -Math.PI * 0.5 + (shotSeq === 1 ? 0.37 : -0.24),
            t: 0.82,
            delivery,
            recoilTier,
            inRedline,
            bright: true,
            shotSeq,
          };

          // Flash-ON (full 3-pass: backing + outer plume + luminous core)
          const resOn = assertExactFastVsBaselineParity(
            `muzzle:${delivery}:rl=${String(inRedline)}:seq=${shotSeq}:flashOn`,
            (g) => {
              drawWeaponMuzzleFlash(g, input, HIGHWAY_CLIP, A11Y_FLASH_ON);
            },
            { expectAllTrisDirect: true, camMatrix: rotatedMat },
          );
          assertBackingBeforeForeground(
            `muzzle:${delivery}:rl=${String(inRedline)}:seq=${shotSeq}:flashOn`,
            resOn.snap,
            WEAPON_MUZZLE_BACKING_HEX,
          );
          expect(resOn.quadHits, `${delivery}: quads routed via tryFillQuadFastBatch`).toBeGreaterThan(0);
          if (OCTAGON_CORE_DELIVERIES.has(delivery)) {
            expect(
              resOn.fanCounts,
              `${delivery}: 8-vertex octagon kite core routed as single 8-vert fan`,
            ).toContain(8);
          }

          // Flash-partial (0.45)
          assertExactFastVsBaselineParity(
            `muzzle:${delivery}:rl=${String(inRedline)}:seq=${shotSeq}:flashPartial`,
            (g) => {
              drawWeaponMuzzleFlash(g, input, HIGHWAY_CLIP, A11Y_FLASH_PARTIAL);
            },
            { expectAllTrisDirect: true, camMatrix: rotatedMat },
          );

          // Flash-OFF (2-pass: backing + steady ember outer plume)
          const resOff = assertExactFastVsBaselineParity(
            `muzzle:${delivery}:rl=${String(inRedline)}:seq=${shotSeq}:flashOff`,
            (g) => {
              drawWeaponMuzzleFlash(g, input, HIGHWAY_CLIP, A11Y_FLASH_OFF);
            },
            { expectAllTrisDirect: true, camMatrix: rotatedMat },
          );
          assertBackingBeforeForeground(
            `muzzle:${delivery}:rl=${String(inRedline)}:seq=${shotSeq}:flashOff`,
            resOff.snap,
            WEAPON_MUZZLE_BACKING_HEX,
          );

          // reducedMotion === true (Core Slice O parity: MUST equal Flash-OFF bit-for-bit!)
          const resReduced = assertExactFastVsBaselineParity(
            `muzzle:${delivery}:rl=${String(inRedline)}:seq=${shotSeq}:reducedMotion`,
            (g) => {
              drawWeaponMuzzleFlash(g, input, HIGHWAY_CLIP, A11Y_REDUCED_MOTION);
            },
            { expectAllTrisDirect: true, camMatrix: rotatedMat },
          );
          expect(Array.from(resReduced.snap.u32)).toEqual(Array.from(resOff.snap.u32));
          expect(Array.from(resReduced.snap.f32)).toEqual(Array.from(resOff.snap.f32));
        }
      }

      // Unclipped path (clipBounds === undefined)
      assertExactFastVsBaselineParity(
        `muzzle:${delivery}:unclipped`,
        (g) => {
          drawWeaponMuzzleFlash(
            g,
            {
              x: 270,
              y: 780,
              angle: -Math.PI * 0.5,
              t: 0.9,
              delivery,
              recoilTier: 'heavy',
              inRedline: true,
              bright: true,
              shotSeq: 3,
            },
            undefined,
            A11Y_FLASH_ON,
          );
        },
        { expectAllTrisDirect: true, camMatrix: rotatedMat },
      );

      // Throttled repeat (!bright -> unbacked 10-gon ember disk via tryFillConvexPolyFanFastBatch)
      const resThrottled = assertExactFastVsBaselineParity(
        `muzzle:${delivery}:throttledDisk10`,
        (g) => {
          drawWeaponMuzzleFlash(
            g,
            {
              x: 270,
              y: 780,
              angle: -Math.PI * 0.4,
              t: 0.85,
              delivery,
              recoilTier: 'medium',
              inRedline: false,
              bright: false,
              shotSeq: 2,
            },
            HIGHWAY_CLIP,
            A11Y_FLASH_ON,
          );
        },
        { expectAllTrisDirect: true, camMatrix: rotatedMat },
      );
      expect(resThrottled.fanHits).toBe(1);
      expect(resThrottled.fanCounts).toEqual([10]);
      expect(resThrottled.triCount).toBe(8);
    }

    // 2B. Straddling all 4 highway clip edges (exercises clipped quads & clipped 8-gon / 10-gon fans!)
    const muzzleEdgeCases: ReadonlyArray<{
      readonly name: string;
      readonly x: number;
      readonly y: number;
      readonly angle: number;
      readonly bright: boolean;
    }> = [
      { name: 'leftEdgeBright', x: 52, y: 400, angle: Math.PI * 0.82, bright: true },
      { name: 'rightEdgeBright', x: 488, y: 400, angle: -0.28, bright: true },
      { name: 'topEdgeBright', x: 270, y: 76, angle: -Math.PI * 0.52, bright: true },
      { name: 'bottomEdgeBright', x: 270, y: 824, angle: Math.PI * 0.44, bright: true },
      { name: 'leftEdgeThrottledDisk10', x: 51, y: 400, angle: Math.PI, bright: false },
      { name: 'bottomCornerThrottledDisk10', x: 489, y: 825, angle: 0.75, bright: false },
    ];
    let observedClippedPoly = false;
    for (const delivery of TURRET_DELIVERIES) {
      for (const tc of muzzleEdgeCases) {
        const res = assertExactFastVsBaselineParity(
          `muzzle:clip:${delivery}:${tc.name}`,
          (g) => {
            drawWeaponMuzzleFlash(
              g,
              {
                x: tc.x,
                y: tc.y,
                angle: tc.angle,
                t: 0.92,
                delivery,
                recoilTier: 'heavy',
                inRedline: true,
                bright: tc.bright,
                shotSeq: 1,
              },
              HIGHWAY_CLIP,
              A11Y_FLASH_ON,
            );
          },
          { expectAllTrisDirect: true, camMatrix: rotatedMat },
        );
        if (res.fanCounts.some((c) => c !== 8 && c !== 10)) {
          observedClippedPoly = true;
        }
        const bb = computeCapturedBBox(res.snap);
        expect(bb.minX).toBeGreaterThanOrEqual(
          Math.min(
            rotatedMat.a * HIGHWAY_CLIP.minX + rotatedMat.c * HIGHWAY_CLIP.minY + rotatedMat.e,
            rotatedMat.a * HIGHWAY_CLIP.maxX + rotatedMat.c * HIGHWAY_CLIP.minY + rotatedMat.e,
            rotatedMat.a * HIGHWAY_CLIP.minX + rotatedMat.c * HIGHWAY_CLIP.maxY + rotatedMat.e,
            rotatedMat.a * HIGHWAY_CLIP.maxX + rotatedMat.c * HIGHWAY_CLIP.maxY + rotatedMat.e,
          ) - 1e-2,
        );
      }
    }
    expect(observedClippedPoly, 'edge straddling must exercise clipped non-default polygon fans').toBe(
      true,
    );
  });

  it('3. Measurable fillTriangle wrapper call reduction % across telegraphVisuals & weaponMuzzleFx (100% interior & clipped)', () => {
    const telegraphRes = assertExactFastVsBaselineParity(
      'reduction:telegraphVisuals',
      (g) => {
        const cues: readonly TelegraphCueSpec[] = [
          { kind: 'area_blast', x: 270, y: 360, radius: 56, progress: 0.45, urgency: 'boss' },
          { kind: 'area_blast', x: 54, y: 380, radius: 48, progress: 0.96, urgency: 'critical' },
          { kind: 'lane_charge', x: 270, y: 180, width: 64, length: 200, progress: 0.55, urgency: 'boss' },
          { kind: 'lane_charge', x: 486, y: 240, width: 60, length: 160, progress: 0.7, urgency: 'standard' },
          { kind: 'ranged_drop', x: 270, y: 480, radius: 38, progress: 0.5, urgency: 'critical' },
          { kind: 'ranged_drop', x: 55, y: 80, radius: 40, progress: 0.65, urgency: 'boss' },
        ];
        drawTelegraphCueBatch(g, cues, cues.length, HIGHWAY_CLIP, true, 1.0, 260, false);
      },
      { expectAllTrisDirect: true },
    );

    const muzzleRes = assertExactFastVsBaselineParity(
      'reduction:weaponMuzzleFx',
      (g) => {
        for (let i = 0; i < TURRET_DELIVERIES.length; i += 1) {
          const delivery = TURRET_DELIVERIES[i]!;
          // Interior bright Flash-ON
          drawWeaponMuzzleFlash(
            g,
            {
              x: 140 + i * 50,
              y: 720,
              angle: -Math.PI * 0.5 + (i - 2.5) * 0.14,
              t: 0.88,
              delivery,
              recoilTier: ALL_RECOIL_TIERS[i % 3]!,
              inRedline: (i & 1) === 1,
              bright: true,
              shotSeq: i,
            },
            HIGHWAY_CLIP,
            A11Y_FLASH_ON,
          );
          // Straddling edge bright Flash-ON
          drawWeaponMuzzleFlash(
            g,
            {
              x: i % 2 === 0 ? 52 : 488,
              y: 300 + i * 60,
              angle: i % 2 === 0 ? Math.PI * 0.8 : -0.25,
              t: 0.9,
              delivery,
              recoilTier: 'heavy',
              inRedline: true,
              bright: true,
              shotSeq: i + 1,
            },
            HIGHWAY_CLIP,
            A11Y_FLASH_ON,
          );
          // Throttled 10-gon disk
          drawWeaponMuzzleFlash(
            g,
            {
              x: 200 + i * 30,
              y: 760,
              angle: -Math.PI * 0.5,
              t: 0.8,
              delivery,
              recoilTier: 'light',
              inRedline: false,
              bright: false,
              shotSeq: i,
            },
            HIGHWAY_CLIP,
            A11Y_FLASH_ON,
          );
        }
      },
      { expectAllTrisDirect: true },
    );

    const telegraphPct = (telegraphRes.directTris / telegraphRes.refFallbackTris) * 100;
    const muzzlePct = (muzzleRes.directTris / muzzleRes.refFallbackTris) * 100;
    const totalDirect = telegraphRes.directTris + muzzleRes.directTris;
    const totalBaseline = telegraphRes.refFallbackTris + muzzleRes.refFallbackTris;
    const aggregatePct = (totalDirect / totalBaseline) * 100;

    expect(telegraphRes.refFallbackTris).toBeGreaterThanOrEqual(400);
    expect(telegraphPct).toBe(100);
    expect(muzzleRes.refFallbackTris).toBeGreaterThanOrEqual(190);
    expect(muzzlePct).toBe(100);
    expect(aggregatePct).toBe(100);
  });

  it('4. Near-±1e6 (>65536 fast-batch cap) & 65536-straddling fallback parity asserting exact commandBuffer & materialized legacy parity', () => {
    const assertHighCoordFallbackParity = (
      label: string,
      drawFn: (g: CombinedGraphicsLike) => void,
    ) => {
      const fastH = createWebGLFastHarness();
      const refH = createWebGLFastHarness({ forceFillTriangleFallback: true });

      resetDirectTelemetry();
      drawFn(fastH.gfx as unknown as CombinedGraphicsLike);
      const fastDirectHits = directTelemetry.quadHits + directTelemetry.fanHits;
      const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;

      resetDirectTelemetry();
      drawFn(refH.gfx as unknown as CombinedGraphicsLike);
      const refDirectHits = directTelemetry.quadHits + directTelemetry.fanHits;
      const refStats = getFastWebGLGraphicsBatchStats(refH.gfx)!;

      expect(fastDirectHits, `${label}: >65536 bypasses direct fast batch cleanly`).toBe(0);
      expect(refDirectHits, `${label}: baseline bypasses direct fast batch`).toBe(0);
      expect(fastStats.triCount, `${label}: 0 fast-segment triangles`).toBe(0);
      expect(fastStats.hasLegacySeg, `${label}: routes to standard fillTriangle legacy path`).toBe(true);
      expect(fastStats.legacyCmdCount, `${label}: legacyCmdCount parity`).toBe(refStats.legacyCmdCount);
      expect(fastStats.legacyCmdCount, `${label}: emitted non-empty geometry`).toBeGreaterThan(0);
      expect(fastH.counters.fillStyleCalls, `${label}: fillStyleCalls parity`).toBe(
        refH.counters.fillStyleCalls,
      );
      expect(fastH.counters.fillStyleCalls, `${label}: >0 style committed`).toBeGreaterThan(0);
      expect(refH.counters.fillTriangleWrapperCalls, `${label}: baseline emitted triangles`).toBeGreaterThan(0);
      expect(fastH.gfx.commandBuffer, `${label}: exact rest commandBuffer parity`).toEqual(
        refH.gfx.commandBuffer,
      );

      // Render WebGL to materialize legacy commandBuffer into origRenderWebGL and verify exact token-for-token equality!
      const fastSnap = fastH.renderAndCollect();
      const refSnap = refH.renderAndCollect();
      expect(fastSnap.materializedLegacyCmds.length, `${label}: materialized legacy cmds > 0`).toBe(
        fastStats.legacyCmdCount,
      );
      expect(
        fastSnap.materializedLegacyCmds,
        `${label}: exact materialized legacy commandBuffer vertex/style parity`,
      ).toEqual(refSnap.materializedLegacyCmds);
    };

    const posTelegraphClip: TelegraphClipBounds = { minX: 999_800, maxX: 1_000_000, minY: 74, maxY: 826 };
    const negTelegraphClip: TelegraphClipBounds = { minX: -1_000_000, maxX: -999_800, minY: 74, maxY: 826 };

    for (const [label, cx, bounds] of [
      ['posInterior', 999_900, posTelegraphClip],
      ['posStraddle', 999_996, posTelegraphClip],
      ['negInterior', -999_900, negTelegraphClip],
      ['negStraddle', -999_996, negTelegraphClip],
    ] as const) {
      for (const spec of [
        { kind: 'area_blast', x: cx, y: 400, radius: 42, progress: 0.45 } as TelegraphCueSpec,
        { kind: 'lane_charge', x: cx, y: 200, width: 52, length: 140, progress: 0.5 } as TelegraphCueSpec,
        { kind: 'ranged_drop', x: cx, y: 420, radius: 32, progress: 0.6 } as TelegraphCueSpec,
      ]) {
        assertHighCoordFallbackParity(`telegraph:near1e6:${spec.kind}:${label}`, (g) => {
          expect(
            drawTelegraphCue(g, spec, {
              clipBounds: bounds,
              flashVisible: true,
              flashIntensity: 0.8,
              timeMs: 220,
              reducedMotion: false,
            }),
          ).toBe(true);
        });
      }
    }

    // weaponMuzzleFx MAX_SAFE_COORD_ABS is 999_000, MAX_SAFE_BOUNDS_ABS is 1e6
    const posMuzzleClip: WeaponMuzzleClipBounds = { minX: 998_800, maxX: 999_100, minY: 74, maxY: 826 };
    const negMuzzleClip: WeaponMuzzleClipBounds = { minX: -999_100, maxX: -998_800, minY: 74, maxY: 826 };

    for (const delivery of TURRET_DELIVERIES) {
      for (const [label, mx, bounds, bright] of [
        ['posInteriorBright', 998_950, posMuzzleClip, true],
        ['posStraddleBright', 998_996, posMuzzleClip, true],
        ['negInteriorBright', -998_950, negMuzzleClip, true],
        ['negStraddleThrottled', -998_998, negMuzzleClip, false],
      ] as const) {
        assertHighCoordFallbackParity(`muzzle:near1e6:${delivery}:${label}`, (g) => {
          drawWeaponMuzzleFlash(
            g,
            {
              x: mx,
              y: 420,
              angle: -Math.PI * 0.45,
              t: 0.9,
              delivery,
              recoilTier: 'heavy',
              inRedline: true,
              bright,
              shotSeq: 1,
            },
            bounds,
            A11Y_FLASH_ON,
          );
        });
      }
    }

    // Exact 65_536 boundary straddle: mixed fast + legacy triangles in the same draw MUST match baseline bit-for-bit!
    const boundaryClip: TelegraphClipBounds = { minX: 65_400, maxX: 65_700, minY: 74, maxY: 826 };
    for (const [label, drawFn] of [
      [
        'telegraph:65536Straddle',
        (g: CombinedGraphicsLike) => {
          drawTelegraphCue(
            g,
            { kind: 'area_blast', x: 65_536, y: 400, radius: 44, progress: 0.5 },
            { clipBounds: boundaryClip, flashVisible: true, flashIntensity: 1, timeMs: 120 },
          );
        },
      ],
      [
        'muzzle:65536Straddle',
        (g: CombinedGraphicsLike) => {
          drawWeaponMuzzleFlash(
            g,
            {
              x: 65_520,
              y: 400,
              angle: 0,
              t: 0.9,
              delivery: 'pierce_slug',
              recoilTier: 'heavy',
              inRedline: true,
              bright: true,
              shotSeq: 0,
            },
            boundaryClip,
            A11Y_FLASH_ON,
          );
        },
      ],
    ] as const) {
      const fastH = createWebGLFastHarness();
      const refH = createWebGLFastHarness({ forceFillTriangleFallback: true });
      drawFn(fastH.gfx as unknown as CombinedGraphicsLike);
      drawFn(refH.gfx as unknown as CombinedGraphicsLike);
      const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;
      const refStats = getFastWebGLGraphicsBatchStats(refH.gfx)!;
      expect(fastStats.triCount, `${label}: fast triCount parity`).toBe(refStats.triCount);
      expect(fastStats.legacyCmdCount, `${label}: legacyCmdCount parity`).toBe(refStats.legacyCmdCount);
      expect(fastStats.triCount, `${label}: mixed fast tris > 0`).toBeGreaterThan(0);
      expect(fastStats.legacyCmdCount, `${label}: mixed legacy cmds > 0`).toBeGreaterThan(0);
      const fastSnap = fastH.renderAndCollect();
      const refSnap = refH.renderAndCollect();
      expect(Array.from(fastSnap.u32), `${label}: fast vertices uint32 parity`).toEqual(
        Array.from(refSnap.u32),
      );
      expect(Array.from(fastSnap.f32), `${label}: fast vertices float32 parity`).toEqual(
        Array.from(refSnap.f32),
      );
      expect(fastSnap.materializedLegacyCmds, `${label}: legacy cmds exact parity`).toEqual(
        refSnap.materializedLegacyCmds,
      );
    }
  });

  it('5. Grazing-clip probe integrity (TELEGRAPH_PROBE_WEBGL_GFX), NaN/±Infinity/±1e308/Number.MAX_VALUE, zero-area & null/partial Graphics safety with 0 orphan fillStyle', () => {
    // 5A. Grazing-clip miss: Pass-1 backing pad WOULD enter clipBounds, but Pass-2 foreground misses!
    //     Proves TELEGRAPH_PROBE_WEBGL_GFX falls through tryFill*FastBatch -> probe.fillTriangle() cleanly.
    const grazeMissCases: ReadonlyArray<{ readonly label: string; readonly drawFn: (g: CombinedGraphicsLike) => void }> = [
      {
        label: 'telegraph:area_blast:grazeMiss',
        // outerR fg ~ 40 + 6 = 46; x=3.5 -> max fg x = 49.5 < 50, while backing pad pushes past 50
        drawFn: (g) => {
          expect(
            drawTelegraphCue(
              g,
              { kind: 'area_blast', x: 3.5, y: 400, radius: 40, progress: 0.4 },
              { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
            ),
          ).toBe(false);
        },
      },
      {
        label: 'telegraph:lane_charge:grazeMiss',
        // halfW = 20, railFgW/2 = 1.2 => max fg x = 28.5 + 21.2 = 49.7 < 50, backing pad pushes past 50
        drawFn: (g) => {
          expect(
            drawTelegraphCue(
              g,
              { kind: 'lane_charge', x: 28.5, y: 200, width: 40, length: 120, progress: 0.5 },
              { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
            ),
          ).toBe(false);
        },
      },
      {
        label: 'telegraph:ranged_drop:grazeMiss',
        // outer octagon radius 30 + outerW/2*SEC_8 ~ 31.2 => x = 18.4 -> max fg x ~ 49.6 < 50
        drawFn: (g) => {
          expect(
            drawTelegraphCue(
              g,
              {
                kind: 'ranged_drop',
                x: 18.4,
                y: 400,
                radius: 30,
                progress: 0.5,
                incomingAngleRad: Math.PI,
              },
              { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
            ),
          ).toBe(false);
        },
      },
      {
        label: 'muzzle:grazeMiss',
        // True grazing band: Pass-1 +2px backing reaches wx=51.585 > minX=50 while unpadded Pass-2/3 stop at wx=48.94 < 50
        drawFn: (g) => {
          drawWeaponMuzzleFlash(
            g,
            {
              x: 43,
              y: 400,
              angle: Math.PI,
              t: 1,
              delivery: 'pierce_slug',
              recoilTier: 'light',
              inRedline: false,
              bright: true,
              shotSeq: 0,
            },
            HIGHWAY_CLIP,
            A11Y_FLASH_ON,
          );
        },
      },
    ];

    for (const tc of grazeMissCases) {
      const res = assertExactFastVsBaselineParity(tc.label, tc.drawFn, {
        allowZeroTris: true,
        expectDirectQuadOrFan: false,
      });
      expect(res.triCount, `${tc.label}: 0 tris`).toBe(0);
      expect(res.fillStyleCalls, `${tc.label}: 0 orphan fillStyle`).toBe(0);

      const c2d = createCanvas2DMock();
      tc.drawFn(c2d.gfx as unknown as CombinedGraphicsLike);
      expect(c2d.stats.fillPathCalls, `${tc.label}: Canvas2D 0 fillPath`).toBe(0);
      expect(c2d.stats.fillStyleCalls, `${tc.label}: Canvas2D 0 orphan fillStyle`).toBe(0);
    }

    // 5B. Grazing-clip minimal hit: probe MUST return true and emit both Pass-1 backing & Pass-2 foreground
    const grazeHitRes = assertExactFastVsBaselineParity(
      'telegraph:area_blast:grazeHit',
      (g) => {
        expect(
          drawTelegraphCue(
            g,
            { kind: 'area_blast', x: 6.5, y: 400, radius: 40, progress: 0.4 },
            { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
          ),
        ).toBe(true);
      },
      { expectAllTrisDirect: true },
    );
    assertBackingBeforeForeground('telegraph:area_blast:grazeHit', grazeHitRes.snap, TELEGRAPH_BACKING_HEX);

    // 5C. Hostile NaN / ±Infinity / ±1e308 / Number.MAX_VALUE / zero-area / invalid clipBounds
    const h = createWebGLFastHarness();
    const g = h.gfx as unknown as CombinedGraphicsLike;
    const assertClean = (label: string) => {
      const stats = getFastWebGLGraphicsBatchStats(h.gfx)!;
      expect(h.counters.fillStyleCalls, `${label}: 0 orphan fillStyle`).toBe(0);
      expect(stats.triCount, `${label}: 0 triangles`).toBe(0);
      expect(stats.hasLegacySeg, `${label}: 0 legacy segments`).toBe(false);
      expect(stats.legacyCmdCount, `${label}: 0 legacy cmds`).toBe(0);
    };

    const nonFiniteNums = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const;

    const badNums = [
      ...nonFiniteNums,
      1e308,
      -1e308,
      Number.MAX_VALUE,
    ] as const;

    // 5C-1. Strict fail-closed inputs (0 triangles, 0 legacy cmds, 0 orphan fillStyle)
    for (const bad of nonFiniteNums) {
      drawTelegraphCue(
        g,
        { kind: 'area_blast', x: bad, y: 400, radius: 40, progress: 0.5 },
        { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
      );
      drawTelegraphCue(
        g,
        { kind: 'area_blast', x: 270, y: bad, radius: 40, progress: 0.5 },
        { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
      );
      drawTelegraphCue(
        g,
        { kind: 'area_blast', x: 270, y: 400, radius: bad, progress: 0.5 },
        { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
      );
      drawTelegraphCue(
        g,
        { kind: 'lane_charge', x: 270, y: 200, width: bad, length: 120, progress: 0.5 },
        { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
      );
      drawTelegraphCue(
        g,
        { kind: 'ranged_drop', x: 270, y: 400, radius: 30, progress: bad },
        { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
      );
      drawTelegraphCue(
        g,
        { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        {
          clipBounds: { minX: bad, maxX: 490, minY: 74, maxY: 826 },
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 100,
        },
      );
    }

    // weaponMuzzleFx rejects ALL non-finite & >999_000 / >1e6 magnitudes (including ±1e308 & Number.MAX_VALUE) with 0 fillStyle
    for (const bad of badNums) {
      for (const delivery of TURRET_DELIVERIES) {
        drawWeaponMuzzleFlash(
          g,
          {
            x: bad,
            y: 400,
            angle: 0,
            t: 0.8,
            delivery,
            recoilTier: 'light',
            inRedline: false,
            bright: true,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        );
        drawWeaponMuzzleFlash(
          g,
          {
            x: 270,
            y: bad,
            angle: 0,
            t: 0.8,
            delivery,
            recoilTier: 'light',
            inRedline: false,
            bright: true,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        );
        drawWeaponMuzzleFlash(
          g,
          {
            x: 270,
            y: 400,
            angle: bad,
            t: 0.8,
            delivery,
            recoilTier: 'light',
            inRedline: false,
            bright: true,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        );
        drawWeaponMuzzleFlash(
          g,
          {
            x: 270,
            y: 400,
            angle: 0,
            t: bad,
            delivery,
            recoilTier: 'light',
            inRedline: false,
            bright: true,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        );
        drawWeaponMuzzleFlash(
          g,
          {
            x: 270,
            y: 400,
            angle: 0,
            t: 0.8,
            delivery,
            recoilTier: 'light',
            inRedline: false,
            bright: true,
          },
          { minX: 50, maxX: bad, minY: 74, maxY: 826 },
          A11Y_FLASH_ON,
        );
      }
    }

    // Zero-area / out-of-range progress / inverted clipBounds / zero alpha / zero t
    drawTelegraphCue(
      g,
      { kind: 'area_blast', x: 270, y: 400, radius: 0, progress: 0.5 },
      { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
    );
    drawTelegraphCue(
      g,
      { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 1 },
      { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
    );
    drawTelegraphCue(
      g,
      { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: -0.01 },
      { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
    );
    drawTelegraphCue(
      g,
      { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5, alpha: 0 },
      { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
    );
    drawTelegraphCue(
      g,
      { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
      {
        clipBounds: { minX: 200, maxX: 200, minY: 74, maxY: 826 },
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 100,
      },
    );
    drawWeaponMuzzleFlash(
      g,
      {
        x: 270,
        y: 400,
        angle: 0,
        t: 0,
        delivery: 'pierce_slug',
        recoilTier: 'light',
        inRedline: false,
        bright: true,
      },
      HIGHWAY_CLIP,
      A11Y_FLASH_ON,
    );
    drawWeaponMuzzleFlash(
      g,
      {
        x: 270,
        y: 400,
        angle: 0,
        t: 0.8,
        delivery: 'pierce_slug',
        recoilTier: 'light',
        inRedline: false,
        bright: true,
      },
      null,
      A11Y_FLASH_ON,
    );
    drawWeaponMuzzleFlash(
      g,
      {
        x: 270,
        y: 400,
        angle: 0,
        t: 0.8,
        delivery: 'pierce_slug',
        recoilTier: 'light',
        inRedline: false,
        bright: true,
      },
      { minX: 490, maxX: 50, minY: 74, maxY: 826 },
      A11Y_FLASH_ON,
    );
    assertClean('hostileInputs');

    // 5C-2. Extreme finite ±1e308 / Number.MAX_VALUE on telegraphVisuals:
    //       MUST never throw, emit strictly finite vertices inside clipBounds, exact fast-vs-baseline parity,
    //       and 0 orphan fillStyle (fillStyleCalls === 0 whenever 0 geometry is emitted).
    for (const huge of [1e308, -1e308, Number.MAX_VALUE] as const) {
      for (const [label, spec, clip] of [
        ['x', { kind: 'area_blast', x: huge, y: 400, radius: 40, progress: 0.5 }, HIGHWAY_CLIP],
        ['y', { kind: 'area_blast', x: 270, y: huge, radius: 40, progress: 0.5 }, HIGHWAY_CLIP],
        ['radius', { kind: 'area_blast', x: 270, y: 400, radius: huge, progress: 0.5 }, HIGHWAY_CLIP],
        ['width', { kind: 'lane_charge', x: 270, y: 200, width: huge, length: 120, progress: 0.5 }, HIGHWAY_CLIP],
        ['clipMinX', { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 }, { minX: huge, maxX: 490, minY: 74, maxY: 826 }],
      ] as ReadonlyArray<readonly [string, TelegraphCueSpec, TelegraphClipBounds]>) {
        const fastH = createWebGLFastHarness();
        const refH = createWebGLFastHarness({ forceFillTriangleFallback: true });
        expect(() =>
          drawTelegraphCue(fastH.gfx as unknown as TelegraphGraphicsLike, spec, {
            clipBounds: clip,
            flashVisible: true,
            flashIntensity: 1,
            timeMs: 100,
          }),
        ).not.toThrow();
        drawTelegraphCue(refH.gfx as unknown as TelegraphGraphicsLike, spec, {
          clipBounds: clip,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 100,
        });
        const fStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;
        const rStats = getFastWebGLGraphicsBatchStats(refH.gfx)!;
        expect(fStats.triCount, `huge ${label}=${huge}: triCount parity`).toBe(rStats.triCount);
        expect(fStats.legacyCmdCount, `huge ${label}=${huge}: legacyCmdCount parity`).toBe(
          rStats.legacyCmdCount,
        );
        expect(fastH.counters.fillStyleCalls, `huge ${label}=${huge}: fillStyle parity`).toBe(
          refH.counters.fillStyleCalls,
        );
        if (fStats.triCount === 0 && fStats.legacyCmdCount === 0) {
          expect(fastH.counters.fillStyleCalls, `huge ${label}=${huge}: 0 orphan fillStyle`).toBe(0);
        }
        const snap = fastH.renderAndCollect();
        const refSnap = refH.renderAndCollect();
        expect(Array.from(snap.f32)).toEqual(Array.from(refSnap.f32));
        expect(Array.from(snap.u32)).toEqual(Array.from(refSnap.u32));
        for (let vi = 0; vi < snap.vertexCount; vi += 1) {
          expect(Number.isFinite(snap.f32[vi * 7]!)).toBe(true);
          expect(Number.isFinite(snap.f32[vi * 7 + 1]!)).toBe(true);
        }
      }
    }

    // 5D. null / undefined / partial Graphics never throw and emit 0 orphan fillStyle
    const partialStyleCounter = { calls: 0 };
    const partialGraphicsList = [
      null,
      undefined,
      {},
      {
        fillStyle: () => {
          partialStyleCounter.calls += 1;
        },
      },
      {
        fillStyle: () => {
          partialStyleCounter.calls += 1;
        },
        fillRect: () => {},
      },
      {
        fillStyle: () => {
          partialStyleCounter.calls += 1;
        },
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
      },
    ] as const;

    for (const partialG of partialGraphicsList) {
      expect(() =>
        drawTelegraphCue(
          partialG as unknown as TelegraphGraphicsLike,
          { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
          { clipBounds: HIGHWAY_CLIP, flashVisible: true, flashIntensity: 1, timeMs: 100 },
        ),
      ).not.toThrow();
      expect(() =>
        drawTelegraphCueBatch(
          partialG as unknown as TelegraphGraphicsLike,
          [{ kind: 'lane_charge', x: 270, y: 200, width: 50, length: 120, progress: 0.5 }],
          1,
          HIGHWAY_CLIP,
          true,
          1,
          100,
        ),
      ).not.toThrow();
      expect(() =>
        drawWeaponMuzzleFlash(
          partialG as unknown as WeaponMuzzleGraphicsLike,
          {
            x: 270,
            y: 400,
            angle: -Math.PI * 0.5,
            t: 0.9,
            delivery: 'pierce_slug',
            recoilTier: 'heavy',
            inRedline: true,
            bright: true,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        ),
      ).not.toThrow();
    }
    expect(partialStyleCounter.calls, 'partial Graphics emitted 0 orphan fillStyle').toBe(0);
  });

  it('6. Canvas2D fallback (no fillTriangle) parity vs WebGL across telegraphVisuals & all 6 weaponMuzzleFx deliveries (fillStyleCalls, bbox, totalPolyArea+totalRectArea, 0 strokePath, 0 non-finite)', () => {
    const assertCanvas2DParity = (label: string, drawFn: (g: CombinedGraphicsLike) => void) => {
      const wglRes = assertExactFastVsBaselineParity(`c2dParity:${label}`, drawFn, {
        expectAllTrisDirect: true,
      });
      const c2d = createCanvas2DMock();
      drawFn(c2d.gfx as unknown as CombinedGraphicsLike);

      expect(c2d.stats.fillPathCalls, `${label}: Canvas2D fillPath > 0`).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls, `${label}: 0 strokePath`).toBe(0);
      expect(c2d.stats.hasNonFinite, `${label}: 0 non-finite`).toBe(false);
      expect(c2d.stats.fillStyleCalls, `${label}: fillStyleCalls parity`).toBe(
        wglRes.fillStyleCalls,
      );
      expect(c2d.stats.fillRectCalls, `${label}: fillRectCalls parity`).toBe(wglRes.fillRectCalls);

      const bb = computeCapturedBBox(wglRes.snap);
      expect(c2d.stats.minX, `${label}: minX parity`).toBeCloseTo(bb.minX, 3);
      expect(c2d.stats.maxX, `${label}: maxX parity`).toBeCloseTo(bb.maxX, 3);
      expect(c2d.stats.minY, `${label}: minY parity`).toBeCloseTo(bb.minY, 3);
      expect(c2d.stats.maxY, `${label}: maxY parity`).toBeCloseTo(bb.maxY, 3);
      expect(
        c2d.stats.totalPolyArea + c2d.stats.totalRectArea,
        `${label}: total filled area parity`,
      ).toBeCloseTo(computeCapturedTriangleArea(wglRes.snap), 1);
    };

    // 6A. telegraphVisuals: all 3 kinds interior + clipped + batch
    for (const [label, spec] of [
      ['telegraph:area_blast:interior', { kind: 'area_blast', x: 270, y: 380, radius: 52, progress: 0.48 }],
      ['telegraph:area_blast:clipped', { kind: 'area_blast', x: 54, y: 380, radius: 52, progress: 0.96 }],
      ['telegraph:lane_charge:interior', { kind: 'lane_charge', x: 270, y: 200, width: 58, length: 170, progress: 0.55 }],
      ['telegraph:lane_charge:clipped', { kind: 'lane_charge', x: 56, y: 50, width: 60, length: 190, progress: 0.65 }],
      ['telegraph:ranged_drop:interior', { kind: 'ranged_drop', x: 270, y: 440, radius: 36, progress: 0.5, incomingAngleRad: -0.9 }],
      ['telegraph:ranged_drop:clipped', { kind: 'ranged_drop', x: 486, y: 80, radius: 38, progress: 0.6, incomingAngleRad: 0.4 }],
    ] as ReadonlyArray<readonly [string, TelegraphCueSpec]>) {
      assertCanvas2DParity(label, (g) => {
        drawTelegraphCue(g, spec, {
          clipBounds: HIGHWAY_CLIP,
          flashVisible: true,
          flashIntensity: 0.85,
          timeMs: 300,
          reducedMotion: false,
        });
      });
    }

    // 6B. weaponMuzzleFx: all 6 deliveries (interior bright Flash-ON, reducedMotion, clipped edge & throttled 10-gon disk)
    for (const delivery of TURRET_DELIVERIES) {
      assertCanvas2DParity(`muzzle:${delivery}:interiorFlashOn`, (g) => {
        drawWeaponMuzzleFlash(
          g,
          {
            x: 270,
            y: 740,
            angle: -Math.PI * 0.44,
            t: 0.88,
            delivery,
            recoilTier: 'heavy',
            inRedline: true,
            bright: true,
            shotSeq: 1,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        );
      });

      assertCanvas2DParity(`muzzle:${delivery}:reducedMotion`, (g) => {
        drawWeaponMuzzleFlash(
          g,
          {
            x: 270,
            y: 740,
            angle: -Math.PI * 0.52,
            t: 0.85,
            delivery,
            recoilTier: 'medium',
            inRedline: false,
            bright: true,
            shotSeq: 0,
          },
          HIGHWAY_CLIP,
          A11Y_REDUCED_MOTION,
        );
      });

      assertCanvas2DParity(`muzzle:${delivery}:clippedLeft`, (g) => {
        drawWeaponMuzzleFlash(
          g,
          {
            x: 53,
            y: 400,
            angle: Math.PI * 0.84,
            t: 0.92,
            delivery,
            recoilTier: 'heavy',
            inRedline: true,
            bright: true,
            shotSeq: 1,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        );
      });

      assertCanvas2DParity(`muzzle:${delivery}:throttledDisk10Clipped`, (g) => {
        drawWeaponMuzzleFlash(
          g,
          {
            x: 52,
            y: 400,
            angle: Math.PI,
            t: 0.9,
            delivery,
            recoilTier: 'heavy',
            inRedline: false,
            bright: false,
            shotSeq: 0,
          },
          HIGHWAY_CLIP,
          A11Y_FLASH_ON,
        );
      });
    }
  });
});
