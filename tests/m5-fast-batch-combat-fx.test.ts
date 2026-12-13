import { describe, expect, it, vi } from 'vitest';
import type { TurretDelivery } from '../src/data/types.ts';
import type { AccessibilitySettings } from '../src/render/config.ts';

interface DirectFastBatchTelemetry {
  quadHits: number;
  quadTris: number;
  fanHits: number;
  fanTris: number;
}

const directTelemetry: DirectFastBatchTelemetry = {
  quadHits: 0,
  quadTris: 0,
  fanHits: 0,
  fanTris: 0,
};

function resetDirectTelemetry(): void {
  directTelemetry.quadHits = 0;
  directTelemetry.quadTris = 0;
  directTelemetry.fanHits = 0;
  directTelemetry.fanTris = 0;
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
  drawBurnZone,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  drawTurretMuzzleFlash,
  fillClippedTriangle,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
  type TurretMuzzleFlashOptions,
} from '../src/render/turretVisuals';
import { ArmorDeflectFxPool } from '../src/render/armorDeflectFx';
import {
  OverheatRecoveryFxController,
  type OverheatRecoveryPassMode,
} from '../src/render/overheatRecoveryFx';
import { KnockbackAfterimagePool } from '../src/render/knockbackFeedback';
import {
  collectDefenseLineThreats,
  createDefenseLineThreatScratch,
  drawDefenseLineProximityCue,
} from '../src/render/defenseLineVisuals';
import {
  drawTurretAimPreview,
  type TurretAimPreviewInput,
} from '../src/render/turretAimPreview';

const ALL_DELIVERIES: readonly TurretDelivery[] = [
  'rapid_stream',
  'pierce_slug',
  'breach_scatter',
  'escalating_lance',
  'delayed_mortar',
  'returning_blade',
];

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

function assertExactFastVsBaselineParity(
  label: string,
  drawFn: (g: GraphicsLike) => void,
  opts?: {
    expectAllTrisDirect?: boolean;
    expectDirectQuadOrFan?: boolean;
    allowZeroTris?: boolean;
    camMatrix?: { a: number; b: number; c: number; d: number; e: number; f: number };
  },
): {
  triCount: number;
  directTris: number;
  quadHits: number;
  fanHits: number;
  refFallbackTris: number;
  fillStyleCalls: number;
  snap: CapturedVertexBuffer;
} {
  const fastH = createWebGLFastHarness({ camMatrix: opts?.camMatrix });
  const refH = createWebGLFastHarness({
    forceFillTriangleFallback: true,
    camMatrix: opts?.camMatrix,
  });

  resetDirectTelemetry();
  drawFn(fastH.gfx as unknown as GraphicsLike);
  const fastTelemetry = { ...directTelemetry };
  const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;

  resetDirectTelemetry();
  drawFn(refH.gfx as unknown as GraphicsLike);
  const refTelemetry = { ...directTelemetry };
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

  const directTris = fastTelemetry.quadTris + fastTelemetry.fanTris;
  if (opts?.expectDirectQuadOrFan !== false && !opts?.allowZeroTris) {
    expect(directTris, `${label}: direct fast batch emitted triangles`).toBeGreaterThan(0);
  }
  expect(refTelemetry.quadHits + refTelemetry.fanHits, `${label}: baseline bypassed direct emitters`).toBe(
    0,
  );
  if (opts?.expectAllTrisDirect) {
    expect(directTris, `${label}: 100% of triangles routed via direct fast batch (0 fillTriangle fallback)`).toBe(
      fastStats.triCount,
    );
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
    refFallbackTris: refH.counters.fillTriangleWrapperCalls,
    fillStyleCalls: fastH.counters.fillStyleCalls,
    snap: fastSnap,
  };
}

function makeAimPreviewInput(
  delivery: TurretDelivery,
  overrides?: Partial<TurretAimPreviewInput>,
): TurretAimPreviewInput {
  return {
    delivery,
    turretX: 270,
    turretY: 855,
    aimX: 280,
    aimY: 360,
    aimAngle: -Math.PI * 0.5 + 0.04,
    roadLeft: HIGHWAY_CLIP.minX,
    roadRight: HIGHWAY_CLIP.maxX,
    topEngageY: HIGHWAY_CLIP.minY,
    defenseLineY: HIGHWAY_CLIP.maxY,
    heatRatio: 0.65,
    heatSpreadRad: 0.04,
    range: 780,
    optimalRangeMax: 270,
    blastRadius: 68,
    shotsFired: 4,
    inRedline: true,
    overheated: false,
    flashVisible: true,
    flashIntensity: 0.85,
    timeMs: 420,
    reducedMotion: false,
    ...overrides,
  };
}

describe('[#361] Combat FX Direct WebGL Fast-Batch Wiring Across All 6 Renderers', () => {
  it('1. turretVisuals.ts: drawTurretBarrelProfile, drawDeliveryProjectile, drawTurretMuzzleFlash, drawBurnZone & fillClippedTriangle route directly via fast batch with exact float32/tint parity', () => {
    const rotatedMat = { a: 0.96, b: 0.28, c: -0.28, d: 0.96, e: 18, f: -12 };

    // 1A. drawTurretBarrelProfile (all 6 canonical deliveries, unclipped)
    for (const delivery of ALL_DELIVERIES) {
      const pureQuadDelivery =
        delivery !== 'escalating_lance' && delivery !== 'returning_blade';
      assertExactFastVsBaselineParity(
        `barrelProfile:${delivery}`,
        (g) => {
          drawTurretBarrelProfile(g, 270, 855, -Math.PI * 0.5 + 0.18, 4.5, delivery, 0.72, true, true, 0.9);
        },
        { expectAllTrisDirect: pureQuadDelivery, camMatrix: rotatedMat },
      );
    }

    // 1B. drawDeliveryProjectile (all 6 deliveries: unclipped, strictly-interior clipped, and straddling clipped)
    for (const delivery of ALL_DELIVERIES) {
      const interiorProj: DeliveryProjectileSnapshot = {
        x: 260,
        y: 420,
        vx: 110,
        vy: -560,
        radius: 7,
        delivery,
        isCrit: true,
        inRedline: true,
        piercedCount: 3,
        targetX: 265,
        targetY: 260,
        blastRadius: 64,
        fuseProgress: 0.48,
        bladePhase: 'return',
      };
      assertExactFastVsBaselineParity(
        `projectile:unclipped:${delivery}`,
        (g) => {
          drawDeliveryProjectile(g, interiorProj, true, 0.9, 320);
        },
      );
      assertExactFastVsBaselineParity(
        `projectile:interiorClip:${delivery}`,
        (g) => {
          drawDeliveryProjectile(g, interiorProj, true, 0.9, 320, HIGHWAY_CLIP, HIGHWAY_CLIP);
        },
      );
      // Straddling top-left corner of clipBounds exercises fillClippedTriangle -> tryFillConvexPolyFanFastBatch
      const cornerProj: DeliveryProjectileSnapshot = {
        ...interiorProj,
        x: 54,
        y: 79,
        targetX: 54,
        targetY: 79,
      };
      assertExactFastVsBaselineParity(
        `projectile:straddleClip:${delivery}`,
        (g) => {
          drawDeliveryProjectile(g, cornerProj, true, 0.9, 320, HIGHWAY_CLIP, HIGHWAY_CLIP);
        },
      );
    }

    // 1C. drawTurretMuzzleFlash (all 6 deliveries, unclipped & strictly-interior clipped -> 100% direct quads/disks)
    for (const delivery of ALL_DELIVERIES) {
      const opts: TurretMuzzleFlashOptions = {
        x: 270,
        y: 460,
        angle: -Math.PI * 0.5 + 0.12,
        progress: 0.85,
        scale: 1.05,
        delivery,
        inRedline: true,
        flashVisible: true,
        flashIntensity: 0.95,
        bright: true,
        shotSeq: 3,
      };
      assertExactFastVsBaselineParity(
        `muzzleFlash:unclipped:${delivery}`,
        (g) => {
          drawTurretMuzzleFlash(g, opts);
        },
        { expectAllTrisDirect: true },
      );
      assertExactFastVsBaselineParity(
        `muzzleFlash:interiorClip:${delivery}`,
        (g) => {
          drawTurretMuzzleFlash(g, { ...opts, clipBounds: HIGHWAY_CLIP });
        },
        { expectAllTrisDirect: true },
      );
      // Border-straddling muzzle flash (straddling left highway edge minX=50) exercises clipped path cleanly
      assertExactFastVsBaselineParity(
        `muzzleFlash:straddleClip:${delivery}`,
        (g) => {
          drawTurretMuzzleFlash(g, { ...opts, x: 52, y: 180, clipBounds: HIGHWAY_CLIP });
        },
        { expectDirectQuadOrFan: false },
      );
    }

    // 1D. drawBurnZone (unclipped, strictly-interior clipped, straddling clipped)
    const interiorZone: BurnZoneSnapshot = {
      x: 260,
      y: 420,
      radius: 56,
      remainingTicks: 140,
      maxTicks: 180,
    };
    assertExactFastVsBaselineParity('burnZone:unclipped', (g) => {
      drawBurnZone(g, interiorZone, true, 0.9, 640);
    });
    assertExactFastVsBaselineParity('burnZone:interiorClip', (g) => {
      drawBurnZone(g, interiorZone, true, 0.9, 640, HIGHWAY_CLIP);
    });
    assertExactFastVsBaselineParity('burnZone:straddleClip', (g) => {
      drawBurnZone(g, { ...interiorZone, x: 58, y: 82 }, true, 0.9, 640, HIGHWAY_CLIP);
    });

    // 1E. fillClippedTriangle clipped count >= 4 directly hits tryFillConvexPolyFanFastBatch
    const clippedTriRes = assertExactFastVsBaselineParity(
      'fillClippedTriangle:count>=4',
      (g) => {
        g.fillStyle(0xfbbf24, 0.9);
        // Large triangle clipped across multiple edges of HIGHWAY_CLIP produces a 5-vertex convex polygon (3 tris)
        fillClippedTriangle(g, 10, 40, 520, 40, 270, 320, 50, 490, 74, 820);
      },
      { expectAllTrisDirect: true },
    );
    expect(clippedTriRes.fanHits).toBe(1);
    expect(clippedTriRes.triCount).toBeGreaterThanOrEqual(2);
  });

  it('2. armorDeflectFx.ts: 100% of interior & clipped deflection quads route directly via fast batch with exact float32/tint parity', () => {
    const pool = new ArmorDeflectFxPool();
    expect(
      pool.trigger({
        x: 260,
        y: 360,
        impactAngle: -Math.PI * 0.42,
        hardness: 0.85,
        isCrit: true,
        isRedline: true,
        armorMitigatedRatio: 0.65,
      }),
    ).toBe(true);
    expect(
      pool.trigger({
        x: 52,
        y: 77,
        impactAngle: -Math.PI * 0.65,
        hardness: 0.7,
        isCrit: true,
        isRedline: false,
        armorMitigatedRatio: 0.55,
      }),
    ).toBe(true);
    pool.update(28);

    assertExactFastVsBaselineParity(
      'armorDeflectFx:interior+clipped',
      (g) => {
        pool.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON);
      },
      { expectAllTrisDirect: true },
    );
  });

  it('3. overheatRecoveryFx.ts: 100% of ring, collar-chevron & vent-wedge quads route directly via fast batch across all 3 passMode modes (both, backing, foreground)', () => {
    const ctrl = new OverheatRecoveryFxController();
    expect(
      ctrl.trigger({
        x: 270,
        y: 740,
        angle: -Math.PI * 0.5 + 0.14,
        barrelLength: 42,
        recoilTier: 'heavy',
      }),
    ).toBe(true);
    ctrl.update(55);

    const modes: readonly OverheatRecoveryPassMode[] = ['both', 'backing', 'foreground'];
    const interiorByMode: Record<OverheatRecoveryPassMode, ReturnType<typeof assertExactFastVsBaselineParity>> = {
      both: assertExactFastVsBaselineParity(
        'overheatRecoveryFx:interior:both',
        (g) => {
          ctrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'both');
        },
        { expectAllTrisDirect: true },
      ),
      backing: assertExactFastVsBaselineParity(
        'overheatRecoveryFx:interior:backing',
        (g) => {
          ctrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'backing');
        },
        { expectAllTrisDirect: true },
      ),
      foreground: assertExactFastVsBaselineParity(
        'overheatRecoveryFx:interior:foreground',
        (g) => {
          ctrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'foreground');
        },
        { expectAllTrisDirect: true },
      ),
    };
    for (const m of modes) {
      expect(interiorByMode[m].triCount).toBeGreaterThan(0);
    }
    // Split-pass parity: backing + foreground === both bit-for-bit
    expect(interiorByMode.backing.triCount + interiorByMode.foreground.triCount).toBe(
      interiorByMode.both.triCount,
    );
    const combinedSplitF32 = new Float32Array(
      interiorByMode.backing.snap.f32.length + interiorByMode.foreground.snap.f32.length,
    );
    combinedSplitF32.set(interiorByMode.backing.snap.f32, 0);
    combinedSplitF32.set(interiorByMode.foreground.snap.f32, interiorByMode.backing.snap.f32.length);
    const combinedSplitU32 = new Uint32Array(
      interiorByMode.backing.snap.u32.length + interiorByMode.foreground.snap.u32.length,
    );
    combinedSplitU32.set(interiorByMode.backing.snap.u32, 0);
    combinedSplitU32.set(interiorByMode.foreground.snap.u32, interiorByMode.backing.snap.u32.length);
    expect(Array.from(combinedSplitF32)).toEqual(Array.from(interiorByMode.both.snap.f32));
    expect(Array.from(combinedSplitU32)).toEqual(Array.from(interiorByMode.both.snap.u32));

    // Straddling bottom/left edge of clipBounds exercises clipped polygon fan fast batch across all 3 passModes
    ctrl.reset(false);
    expect(
      ctrl.trigger({
        x: 62,
        y: 805,
        angle: -Math.PI * 0.35,
        barrelLength: 36,
        recoilTier: 'medium',
      }),
    ).toBe(true);
    ctrl.update(40);
    for (const mode of modes) {
      assertExactFastVsBaselineParity(
        `overheatRecoveryFx:straddleClip:${mode}`,
        (g) => {
          ctrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, mode);
        },
        { expectAllTrisDirect: true },
      );
    }

    // Throttled (!bright) repeat within 340ms: backing emits 0 tris & 0 orphan fillStyle; foreground/both stay 100% direct
    expect(
      ctrl.trigger({
        x: 270,
        y: 740,
        angle: -Math.PI * 0.5,
        barrelLength: 36,
        recoilTier: 'light',
      }),
    ).toBe(true);
    expect(ctrl.getSnapshot()?.bright).toBe(false);
    const throttledBack = assertExactFastVsBaselineParity(
      'overheatRecoveryFx:throttled:backing',
      (g) => {
        ctrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'backing');
      },
      { allowZeroTris: true, expectDirectQuadOrFan: false },
    );
    expect(throttledBack.triCount).toBe(0);
    expect(throttledBack.fillStyleCalls).toBe(0);
    assertExactFastVsBaselineParity(
      'overheatRecoveryFx:throttled:foreground',
      (g) => {
        ctrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'foreground');
      },
      { expectAllTrisDirect: true },
    );
  });

  it('4. knockbackFeedback.ts: 100% of skid quads & 5-vertex ghost hull fans (interior & clipped) route directly via fast batch with exact float32/tint parity', () => {
    const pool = new KnockbackAfterimagePool();
    expect(
      pool.recordKnockback({
        fromX: 250,
        fromY: 460,
        toX: 238,
        toY: 410,
        radius: 18,
        isBoss: true,
        isCrit: true,
        isRedline: true,
        tick: 10,
      }),
    ).toBe(true);
    // Border-straddling knockback afterimage
    expect(
      pool.recordKnockback({
        fromX: 56,
        fromY: 112,
        toX: 46,
        toY: 70,
        radius: 16,
        isBoss: false,
        isCrit: false,
        isRedline: false,
        tick: 11,
      }),
    ).toBe(true);
    pool.update(32);

    assertExactFastVsBaselineParity(
      'knockbackFeedback:interior+straddle',
      (g) => {
        pool.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON);
      },
      { expectAllTrisDirect: true },
    );
  });

  it('5. defenseLineVisuals.ts: proximity rails, caps & chevrons emit 0 legacySegments, route chevron arms via tryFillQuadFastBatch, and preserve main canEmitDefenseLineRect Float32/65536 guards', () => {
    const threatScratch = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      threatScratch,
      [
        { x: 150, y: 760, radius: 16, hp: 100 },
        { x: 270, y: 740, radius: 34, hp: 900, isBoss: true, entranceComplete: true },
        { x: 405, y: 785, radius: 14, hp: 80 },
      ],
      HIGHWAY_CLIP.minX,
      HIGHWAY_CLIP.maxX,
      HIGHWAY_CLIP.minY,
      HIGHWAY_CLIP.maxY,
    );
    expect(threatScratch.count).toBeGreaterThanOrEqual(2);

    const res = assertExactFastVsBaselineParity(
      'defenseLineVisuals:proximityCue',
      (g) => {
        drawDefenseLineProximityCue(
          g,
          threatScratch,
          HIGHWAY_CLIP.minX,
          HIGHWAY_CLIP.maxX,
          HIGHWAY_CLIP.minY,
          HIGHWAY_CLIP.maxY,
          true,
          0.9,
          500,
        );
      },
      { expectDirectQuadOrFan: true },
    );
    // Every chevron has 2 arms x 2 passes (backing + fg) = 4 quad hits per chevron -> >= 8 quadHits
    expect(res.quadHits).toBeGreaterThanOrEqual(8);
    // Rail + backing + caps use fillRect fast path; chevrons use direct fast batch -> 0 fallback fillTriangle calls on fastH
    expect(res.refFallbackTris).toBe(res.directTris);

    // High-coordinate (> 65536) guard preserved from main@01b6a0e3: WebGL returns cleanly with 0 legacy & 0 orphan fillStyle
    const highCoordH = createWebGLFastHarness();
    const highState = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      highState,
      [{ x: 70_100, y: 70_800, radius: 16, hp: 100 }],
      70_000,
      70_300,
      70_050,
      70_820,
    );
    drawDefenseLineProximityCue(highCoordH.gfx, highState, 70_000, 70_300, 70_050, 70_820, false, 0, 0);
    const highStats = getFastWebGLGraphicsBatchStats(highCoordH.gfx)!;
    expect(highStats.triCount).toBe(0);
    expect(highStats.hasLegacySeg).toBe(false);
    expect(highStats.legacyCmdCount).toBe(0);
    expect(highCoordH.counters.fillStyleCalls).toBe(0);

    // Sub-ULP guard within 65536: tight clip sliver never emits SEG_LEGACY
    const tightH = createWebGLFastHarness();
    const tightState = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      tightState,
      [{ x: 40_100, y: 40_800, radius: 16, hp: 100 }],
      40_000,
      40_300,
      40_050,
      40_820,
    );
    drawDefenseLineProximityCue(tightH.gfx, tightState, 40_000, 40_300, 40_050, 40_820, false, 0, 0);
    const tightStats = getFastWebGLGraphicsBatchStats(tightH.gfx)!;
    expect(tightStats.hasLegacySeg).toBe(false);
    expect(tightStats.legacyCmdCount).toBe(0);
  });

  it('6. turretAimPreview.ts: 100% of aim-preview quads & clipped polygons across all 6 deliveries route directly via fast batch with exact float32/tint parity', () => {
    for (const delivery of ALL_DELIVERIES) {
      // Interior aim point
      assertExactFastVsBaselineParity(
        `aimPreview:interior:${delivery}`,
        (g) => {
          drawTurretAimPreview(g, makeAimPreviewInput(delivery));
        },
        { expectAllTrisDirect: true },
      );
      // Border-straddling aim point right on top-left corner + Boss HUD clipTopY
      assertExactFastVsBaselineParity(
        `aimPreview:straddleClip:${delivery}`,
        (g) => {
          drawTurretAimPreview(
            g,
            makeAimPreviewInput(delivery, {
              aimX: 50,
              aimY: 74,
              clipTopY: 132,
              aimAngle: -Math.PI * 0.72,
            }),
          );
        },
        { expectAllTrisDirect: true },
      );
    }
  });

  it('7. Zero orphan fillStyle & 0 triangles on completely-clipped, NaN, 1e308, and degenerate inputs across all 6 modules', () => {
    const h = createWebGLFastHarness();
    const g = h.gfx as unknown as GraphicsLike;
    const assertClean = (label: string) => {
      const stats = getFastWebGLGraphicsBatchStats(h.gfx)!;
      expect(h.counters.fillStyleCalls, `${label}: 0 orphan fillStyle`).toBe(0);
      expect(stats.triCount, `${label}: 0 triangles`).toBe(0);
      expect(stats.hasLegacySeg, `${label}: 0 legacy segments`).toBe(false);
      expect(stats.legacyCmdCount, `${label}: 0 legacy cmds`).toBe(0);
    };

    // 1. turretVisuals: completely clipped + NaN + 1e308 + zero/degenerate + tiny scale/radius
    drawTurretBarrelProfile(g, Number.NaN, 500, 0, 0, 'rapid_stream', 0.5, false, false, 0);
    drawTurretBarrelProfile(g, 1e308, 500, 0, 0, 'pierce_slug', 0.5, false, false, 0);
    for (const delivery of ALL_DELIVERIES) {
      drawDeliveryProjectile(
        g,
        { x: -400, y: -400, vx: 0, vy: -300, radius: 6, delivery, targetX: -400, targetY: -400, blastRadius: 40 },
        true,
        1,
        100,
        HIGHWAY_CLIP,
        HIGHWAY_CLIP,
      );
      drawDeliveryProjectile(
        g,
        { x: Number.NaN, y: 1e308, vx: 0, vy: -300, radius: 6, delivery },
        true,
        1,
        100,
        HIGHWAY_CLIP,
      );
      drawTurretMuzzleFlash(g, {
        x: -300,
        y: -300,
        angle: -Math.PI * 0.5,
        progress: 0.9,
        scale: 1,
        delivery,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        clipBounds: HIGHWAY_CLIP,
      });
      drawTurretMuzzleFlash(g, {
        x: 1e308,
        y: Number.NaN,
        angle: 0,
        progress: 0.9,
        scale: 1,
        delivery,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        clipBounds: HIGHWAY_CLIP,
      });
      // Degenerate sub-1e-4 scale (r <= 1e-4 & collinear/zero-area quads) -> 0 orphan fillStyle, 0 triangles
      drawTurretMuzzleFlash(g, {
        x: 270,
        y: 400,
        angle: -Math.PI * 0.5,
        progress: 0.8,
        scale: 1e-5,
        delivery,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        clipBounds: HIGHWAY_CLIP,
      });
      drawTurretMuzzleFlash(g, {
        x: 270,
        y: 400,
        angle: -Math.PI * 0.5,
        progress: 0.8,
        scale: 1e-5,
        delivery,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
      });
      // Unclipped out-of-range scale / backingPadPx (Audit R22 [P2 #6])
      drawTurretMuzzleFlash(g, {
        x: 270,
        y: 400,
        angle: 0,
        progress: 1,
        scale: 1e39,
        delivery,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
      });
      drawTurretMuzzleFlash(g, {
        x: 270,
        y: 400,
        angle: 0,
        progress: 1,
        scale: 1,
        delivery,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        passMode: 'backing',
        backingPadPx: 1e39,
      });
    }
    // Throttled smoothMorph rapid_stream disk at tiny r <= 1e-4
    drawTurretMuzzleFlash(g, {
      x: 270,
      y: 400,
      angle: 0,
      progress: 0.5,
      scale: 1e-5,
      delivery: 'rapid_stream',
      inRedline: false,
      flashVisible: false,
      flashIntensity: 0,
      bright: false,
      smoothMorph: true,
      clipBounds: HIGHWAY_CLIP,
    });
    drawBurnZone(g, { x: -400, y: -400, radius: 40, remainingTicks: 60, maxTicks: 120 }, true, 1, 200, HIGHWAY_CLIP);
    drawBurnZone(g, { x: 260, y: 400, radius: 0, remainingTicks: 60, maxTicks: 120 }, true, 1, 200, HIGHWAY_CLIP);
    drawBurnZone(g, { x: 260, y: 400, radius: 1e-5, remainingTicks: 60, maxTicks: 120 }, true, 1, 200, HIGHWAY_CLIP);
    drawBurnZone(g, { x: 260, y: 400, radius: 1e-5, remainingTicks: 60, maxTicks: 120 }, true, 1, 200);
    drawBurnZone(g, { x: 1e30, y: 400, radius: 40, remainingTicks: 60, maxTicks: 120 }, true, 1, 200);
    drawBurnZone(g, { x: 1e308, y: Number.NaN, radius: 40, remainingTicks: 60, maxTicks: 120 }, true, 1, 200, HIGHWAY_CLIP);
    assertClean('turretVisuals');

    // 2. armorDeflectFx
    const deflectPool = new ArmorDeflectFxPool();
    expect(deflectPool.trigger({ x: Number.NaN, y: 200, impactAngle: 0 })).toBe(false);
    expect(deflectPool.trigger({ x: 1e308, y: 200, impactAngle: 0 })).toBe(false);
    expect(deflectPool.trigger({ x: -300, y: -300, impactAngle: 0, isCrit: true })).toBe(true);
    deflectPool.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON);
    deflectPool.render(g, { minX: 100, maxX: 100, minY: 0, maxY: 100 }, A11Y_FLASH_ON);
    assertClean('armorDeflectFx');

    // 3. overheatRecoveryFx
    const overheatCtrl = new OverheatRecoveryFxController();
    expect(overheatCtrl.trigger({ x: Number.NaN, y: 200, angle: 0 })).toBe(false);
    expect(overheatCtrl.trigger({ x: 1e308, y: 200, angle: 0 })).toBe(false);
    expect(overheatCtrl.trigger({ x: -300, y: -300, angle: -Math.PI * 0.5 })).toBe(true);
    overheatCtrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'both');
    overheatCtrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'backing');
    overheatCtrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'foreground');
    overheatCtrl.render(g, { minX: 1e308, maxX: 1e308, minY: 0, maxY: 100 }, A11Y_FLASH_ON);
    assertClean('overheatRecoveryFx');

    // 4. knockbackFeedback
    const kbPool = new KnockbackAfterimagePool();
    expect(kbPool.recordKnockback({ fromX: Number.NaN, fromY: 400, toX: 200, toY: 360, radius: 16 })).toBe(false);
    expect(kbPool.recordKnockback({ fromX: 1e308, fromY: 400, toX: 200, toY: 360, radius: 16 })).toBe(false);
    expect(kbPool.recordKnockback({ fromX: -300, fromY: -250, toX: -300, toY: -310, radius: 16 })).toBe(true);
    kbPool.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON);
    kbPool.render(g, { minX: 400, maxX: 100, minY: 74, maxY: 820 }, A11Y_FLASH_ON);
    assertClean('knockbackFeedback');

    // 5. defenseLineVisuals
    const emptyThreats = createDefenseLineThreatScratch();
    collectDefenseLineThreats(emptyThreats, [
      { x: Number.NaN, y: 800, radius: 16, hp: 50 },
      { x: 1e308, y: 800, radius: 16, hp: 50 },
      { x: 260, y: 200, radius: 16, hp: 50 },
    ]);
    drawDefenseLineProximityCue(h.gfx, emptyThreats, 50, 490, 74, 820, true, 1, 100);
    drawDefenseLineProximityCue(h.gfx, emptyThreats, Number.NaN, 490, 74, 820, true, 1, 100);
    assertClean('defenseLineVisuals');

    // 6. turretAimPreview (zero-area bounds, collapsed clipTopY, and genuinely clipped-empty mortar reticle)
    for (const delivery of ALL_DELIVERIES) {
      drawTurretAimPreview(
        g,
        makeAimPreviewInput(delivery, {
          roadLeft: 200,
          roadRight: 200,
          topEngageY: 74,
          defenseLineY: 820,
        }),
      );
      drawTurretAimPreview(
        g,
        makeAimPreviewInput(delivery, {
          roadLeft: 50,
          roadRight: 490,
          topEngageY: 74,
          clipTopY: 900,
          defenseLineY: 820,
        }),
      );
    }
    drawTurretAimPreview(
      g,
      makeAimPreviewInput('delayed_mortar', {
        aimX: 270,
        aimY: 120,
        blastRadius: 16,
        topEngageY: 74,
        clipTopY: 790,
        defenseLineY: 820,
      }),
    );
    assertClean('turretAimPreview');
  });

  it('8. Canvas2D fallback (no fillTriangle) renders cleanly with finite vertices across all 6 modules (0 strokePath on all 5 polygon-fill modules)', () => {
    // 1. turretVisuals (barrel, projectile, muzzle flash, burn zone)
    {
      const c2d = createCanvas2DMock();
      const g = c2d.gfx as unknown as GraphicsLike;
      for (const delivery of ALL_DELIVERIES) {
        drawTurretBarrelProfile(g, 270, 855, -Math.PI * 0.5, 3, delivery, 0.6, true, true, 0.8);
        drawDeliveryProjectile(
          g,
          { x: 260, y: 400, vx: 60, vy: -480, radius: 7, delivery, targetX: 260, targetY: 260, blastRadius: 56, fuseProgress: 0.4, bladePhase: 'hover' },
          true,
          0.8,
          240,
          HIGHWAY_CLIP,
          HIGHWAY_CLIP,
        );
        drawTurretMuzzleFlash(c2d.gfx, {
          x: 270,
          y: 460,
          angle: -Math.PI * 0.5,
          progress: 0.8,
          scale: 1,
          delivery,
          inRedline: true,
          flashVisible: true,
          flashIntensity: 0.8,
          bright: true,
          clipBounds: HIGHWAY_CLIP,
        });
      }
      drawBurnZone(g, { x: 260, y: 400, radius: 52, remainingTicks: 90, maxTicks: 120 }, true, 0.8, 300, HIGHWAY_CLIP);
      expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls).toBe(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
    }

    // 2. armorDeflectFx
    {
      const c2d = createCanvas2DMock();
      const pool = new ArmorDeflectFxPool();
      pool.trigger({ x: 260, y: 360, impactAngle: -1.4, hardness: 0.8, isCrit: true });
      pool.render(c2d.gfx, HIGHWAY_CLIP, A11Y_FLASH_ON);
      expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls).toBe(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
    }

    // 3. overheatRecoveryFx
    {
      const c2d = createCanvas2DMock();
      const ctrl = new OverheatRecoveryFxController();
      ctrl.trigger({ x: 270, y: 740, angle: -Math.PI * 0.5, recoilTier: 'heavy' });
      ctrl.update(45);
      ctrl.render(c2d.gfx, HIGHWAY_CLIP, A11Y_FLASH_ON, 'backing');
      ctrl.render(c2d.gfx, HIGHWAY_CLIP, A11Y_FLASH_ON, 'foreground');
      expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls).toBe(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
    }

    // 4. knockbackFeedback
    {
      const c2d = createCanvas2DMock();
      const pool = new KnockbackAfterimagePool();
      pool.recordKnockback({ fromX: 250, fromY: 460, toX: 242, toY: 410, radius: 16, isCrit: true });
      pool.render(c2d.gfx, HIGHWAY_CLIP, A11Y_FLASH_ON);
      expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls).toBe(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
    }

    // 5. defenseLineVisuals (Canvas2D renders clipped backing/rail fillRects + non-mitered leg strokes cleanly)
    {
      const c2d = createCanvas2DMock();
      const threats = createDefenseLineThreatScratch();
      collectDefenseLineThreats(threats, [{ x: 270, y: 760, radius: 18, hp: 100 }]);
      drawDefenseLineProximityCue(c2d.gfx, threats, 50, 490, 74, 820, true, 0.8, 300);
      expect(c2d.stats.fillRectCalls).toBeGreaterThan(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
    }

    // 6. turretAimPreview
    {
      const c2d = createCanvas2DMock();
      const g = c2d.gfx as unknown as GraphicsLike;
      for (const delivery of ALL_DELIVERIES) {
        drawTurretAimPreview(g, makeAimPreviewInput(delivery));
      }
      expect(c2d.stats.fillPathCalls).toBeGreaterThan(0);
      expect(c2d.stats.strokePathCalls).toBe(0);
      expect(c2d.stats.hasNonFinite).toBe(false);
    }
  });

  it('9. Grazing-clip & MUZZLE_PROBE_GFX parity: passMode=backing suppresses orphan dark smears when unpadded foreground misses clipBounds, and routes interior/straddling backing via fast batch identically', () => {
    for (const delivery of ALL_DELIVERIES) {
      const baseOpts: TurretMuzzleFlashOptions = {
        x: 270,
        y: 460,
        angle: -Math.PI * 0.5,
        progress: 0.9,
        scale: 1,
        delivery,
        inRedline: true,
        flashVisible: true,
        flashIntensity: 0.9,
        bright: true,
        passMode: 'backing',
        backingPadPx: 2.5,
        shotSeq: 2,
      };

      // 9A. Strictly interior backing -> 100% direct fast batch
      assertExactFastVsBaselineParity(
        `muzzleBacking:interior:${delivery}`,
        (g) => {
          drawTurretMuzzleFlash(g, { ...baseOpts, clipBounds: HIGHWAY_CLIP });
        },
        { expectAllTrisDirect: true },
      );

      // 9B. Grazing-clip miss: flash aims LEFT (-PI) starting just to the right of maxX=490 so unpadded
      // foreground (back = -3.5) barely misses clipBounds while pad=3 would cross maxX -> MUZZLE_PROBE_GFX
      // must suppress ALL backing triangles & orphan fillStyle on fastH, refH, and Canvas2D!
      const grazeClip: TurretClipBounds = { minX: 50, maxX: 200, minY: 74, maxY: 820 };
      const grazeOpts: TurretMuzzleFlashOptions = {
        ...baseOpts,
        x: 204.2,
        y: 420,
        angle: 0, // pointing right, away from maxX=200; rear vertex of rapid/pierce/lance is at -3.5 -> 200.7 > 200
        backingPadPx: 3.0,
        clipBounds: grazeClip,
        shotSeq: 0,
      };
      const grazeRes = assertExactFastVsBaselineParity(
        `muzzleBacking:grazeProbe:${delivery}`,
        (g) => {
          drawTurretMuzzleFlash(g, grazeOpts);
        },
        { allowZeroTris: true, expectDirectQuadOrFan: false },
      );
      if (delivery === 'rapid_stream' || delivery === 'pierce_slug' || delivery === 'escalating_lance') {
        expect(grazeRes.triCount, `${delivery}: grazing miss emits 0 dark backing triangles`).toBe(0);
        expect(grazeRes.fillStyleCalls, `${delivery}: grazing miss emits 0 orphan fillStyle`).toBe(0);
        const c2dGraze = createCanvas2DMock();
        drawTurretMuzzleFlash(c2dGraze.gfx, grazeOpts);
        expect(c2dGraze.stats.fillPathCalls, `${delivery}: Canvas2D grazing miss emits 0 backing`).toBe(0);
        expect(c2dGraze.stats.fillStyleCalls, `${delivery}: Canvas2D grazing miss emits 0 orphan fillStyle`).toBe(0);
      }

      // 9C. Grazing-clip HIT: flash at x=201 pointing LEFT (angle=PI) into [50, 200] so unpadded foreground
      // genuinely enters clipBounds while rear vertices straddle maxX=200 -> MUZZLE_PROBE_GFX triggers
      // fillTriangle and real fastH matches refH bit-for-bit across all 6 deliveries!
      assertExactFastVsBaselineParity(
        `muzzleBacking:grazeHit:${delivery}`,
        (g) => {
          drawTurretMuzzleFlash(g, {
            ...baseOpts,
            x: 201,
            y: 420,
            angle: Math.PI,
            backingPadPx: 2.5,
            clipBounds: grazeClip,
          });
        },
        { expectDirectQuadOrFan: false },
      );
    }

    // 9D. Per-disk muzzleDiskOverlapsClip probe (breach_scatter & delayed_mortar): outer arc/petal inside clip
    // while breech/bore core disk at mx + cos * 3.2 sits outside clip -> fastH & refH must match identically!
    const diskProbeClip: TurretClipBounds = { minX: 210, maxX: 490, minY: 74, maxY: 820 };
    for (const delivery of ['breach_scatter', 'delayed_mortar'] as const) {
      assertExactFastVsBaselineParity(
        `muzzleBacking:diskProbe:${delivery}`,
        (g) => {
          drawTurretMuzzleFlash(g, {
            x: 201,
            y: 420,
            angle: 0,
            progress: 1,
            scale: 1,
            delivery,
            inRedline: false,
            flashVisible: true,
            flashIntensity: 0.75,
            bright: true,
            passMode: 'backing',
            backingPadPx: 2.5,
            clipBounds: diskProbeClip,
          });
        },
        { expectDirectQuadOrFan: false },
      );
    }

    // 9E. smoothMorph throttled rapid_stream calm ember disk routes 100% through tryFillConvexPolyFanFastBatch
    const throttledDiskRes = assertExactFastVsBaselineParity(
      'muzzleFlash:smoothMorphThrottledDisk',
      (g) => {
        drawTurretMuzzleFlash(g, {
          x: 270,
          y: 460,
          angle: -Math.PI * 0.5,
          progress: 0.8,
          scale: 1,
          delivery: 'rapid_stream',
          inRedline: false,
          flashVisible: false,
          flashIntensity: 0,
          bright: false,
          smoothMorph: true,
          clipBounds: HIGHWAY_CLIP,
        });
      },
      { expectAllTrisDirect: true },
    );
    expect(throttledDiskRes.fanHits).toBe(1);
    expect(throttledDiskRes.triCount).toBe(8);
  });

  it('10. Near-1e6 coordinates & tiny-radius fillPolyDisk / fillQuad boundary parity (clean fallback >65536, zero orphan fillStyle)', () => {
    const near1e6Clip: TurretClipBounds = { minX: 999_900, maxX: 1_000_000, minY: 0, maxY: 1_000 };

    const assertHighCoordFallbackParity = (label: string, drawFn: (g: GraphicsLike) => void) => {
      const fastH = createWebGLFastHarness();
      const refH = createWebGLFastHarness({ forceFillTriangleFallback: true });

      resetDirectTelemetry();
      drawFn(fastH.gfx as unknown as GraphicsLike);
      const fastDirectHits = directTelemetry.quadHits + directTelemetry.fanHits;
      const fastStats = getFastWebGLGraphicsBatchStats(fastH.gfx)!;

      resetDirectTelemetry();
      drawFn(refH.gfx as unknown as GraphicsLike);
      const refDirectHits = directTelemetry.quadHits + directTelemetry.fanHits;
      const refStats = getFastWebGLGraphicsBatchStats(refH.gfx)!;

      expect(fastDirectHits, `${label}: >65536 bypasses direct fast batch cleanly`).toBe(0);
      expect(refDirectHits, `${label}: baseline bypasses direct fast batch`).toBe(0);
      expect(fastStats.hasLegacySeg, `${label}: >65536 falls back to standard fillTriangle legacy path`).toBe(true);
      expect(fastStats.legacyCmdCount, `${label}: legacyCmdCount parity`).toBe(refStats.legacyCmdCount);
      expect(fastStats.legacyCmdCount, `${label}: emitted non-empty geometry`).toBeGreaterThan(0);
      expect(fastH.counters.fillStyleCalls, `${label}: fillStyleCalls parity`).toBe(refH.counters.fillStyleCalls);
      expect(fastH.counters.fillStyleCalls, `${label}: >0 style committed for visible shapes`).toBeGreaterThan(0);
      expect(refH.counters.fillTriangleWrapperCalls, `${label}: baseline emitted triangles`).toBeGreaterThan(0);
    };

    // 10A. Near-1e6 strictly-interior & straddling muzzle flash (> 65536 fast-batch cap -> clean fillTriangle fallback)
    for (const mx of [999_940, 999_995]) {
      assertHighCoordFallbackParity(`muzzleFlash:near1e6:x=${mx}`, (g) => {
        drawTurretMuzzleFlash(g, {
          x: mx,
          y: 500,
          angle: 0,
          progress: 1,
          scale: 1,
          delivery: 'rapid_stream',
          inRedline: false,
          bright: true,
          flashVisible: true,
          flashIntensity: 1,
          clipBounds: near1e6Clip,
        });
      });
    }

    // 10B. Near-1e6 armorDeflectFx, knockbackFeedback, overheatRecoveryFx fall back cleanly with exact parity
    const nearClipSmall: TurretClipBounds = { minX: 998_000, maxX: 999_000, minY: 100, maxY: 900 };
    const dPool = new ArmorDeflectFxPool();
    expect(dPool.trigger({ x: 998_500, y: 500, impactAngle: -1.5, hardness: 0.8, isCrit: true })).toBe(true);
    assertHighCoordFallbackParity('armorDeflectFx:near1e6', (g) => {
      dPool.render(g, nearClipSmall, A11Y_FLASH_ON);
    });

    const oCtrl = new OverheatRecoveryFxController();
    expect(oCtrl.trigger({ x: 998_500, y: 500, angle: -Math.PI * 0.5, barrelLength: 34, recoilTier: 'medium' })).toBe(true);
    assertHighCoordFallbackParity('overheatRecoveryFx:near1e6', (g) => {
      oCtrl.render(g, nearClipSmall, A11Y_FLASH_ON, 'both');
    });

    const kPool = new KnockbackAfterimagePool();
    expect(
      kPool.recordKnockback({
        fromX: 998_500,
        fromY: 540,
        toX: 998_500,
        toY: 490,
        radius: 16,
        isCrit: true,
      }),
    ).toBe(true);
    assertHighCoordFallbackParity('knockbackFeedback:near1e6', (g) => {
      kPool.render(g, nearClipSmall, A11Y_FLASH_ON);
    });

    // 10C. Ultra-small boundary disk radii (0.0002..0.005 where some 16-gon/10-gon edge tris fall below 1e-6 area):
    // fastH and refH MUST maintain exact triangle + fillStyle parity with 0 orphan fillStyle!
    for (const tinyScale of [0.0001, 0.0005, 0.002]) {
      assertExactFastVsBaselineParity(
        `muzzleFlash:tinyDisk:scale=${tinyScale}`,
        (g) => {
          drawTurretMuzzleFlash(g, {
            x: 270,
            y: 460,
            angle: -Math.PI * 0.5,
            progress: 0.5,
            scale: tinyScale,
            delivery: 'rapid_stream',
            inRedline: false,
            flashVisible: false,
            flashIntensity: 0,
            bright: false,
            smoothMorph: true,
            clipBounds: HIGHWAY_CLIP,
          });
        },
        { allowZeroTris: true, expectDirectQuadOrFan: false },
      );
    }

    // 10D. Large backingPadPx that clamps inner arc radius to 0 in emitMuzzleArcStrip (partial-degenerate quad):
    // fastH and refH MUST emit identical non-degenerate triangles with exact parity!
    assertExactFastVsBaselineParity(
      'muzzleFlash:arcStripClampedInnerZero',
      (g) => {
        drawTurretMuzzleFlash(g, {
          x: 270,
          y: 460,
          angle: -Math.PI * 0.5,
          progress: 0.9,
          scale: 1,
          delivery: 'delayed_mortar',
          inRedline: false,
          flashVisible: true,
          flashIntensity: 1,
          bright: true,
          passMode: 'backing',
          backingPadPx: 20,
          clipBounds: HIGHWAY_CLIP,
        });
      },
      { expectDirectQuadOrFan: false },
    );
  });

  it('11. Aggregate combat frame fillTriangle wrapper call reduction exceeds 95% across all 6 combat FX renderers', () => {
    const deflectPool = new ArmorDeflectFxPool();
    deflectPool.trigger({ x: 260, y: 360, impactAngle: -1.4, hardness: 0.85, isCrit: true, isRedline: true });
    deflectPool.update(25);

    const overheatCtrl = new OverheatRecoveryFxController();
    overheatCtrl.trigger({ x: 270, y: 740, angle: -Math.PI * 0.5, barrelLength: 38, recoilTier: 'heavy' });
    overheatCtrl.update(45);

    const kbPool = new KnockbackAfterimagePool();
    kbPool.recordKnockback({ fromX: 250, fromY: 460, toX: 240, toY: 410, radius: 18, isBoss: true, isCrit: true, tick: 1 });
    kbPool.update(30);

    const threats = createDefenseLineThreatScratch();
    collectDefenseLineThreats(
      threats,
      [
        { x: 160, y: 760, radius: 16, hp: 100 },
        { x: 270, y: 745, radius: 34, hp: 900, isBoss: true, entranceComplete: true },
      ],
      HIGHWAY_CLIP.minX,
      HIGHWAY_CLIP.maxX,
      HIGHWAY_CLIP.minY,
      HIGHWAY_CLIP.maxY,
    );

    const res = assertExactFastVsBaselineParity('aggregateCombatFrame:all6Renderers', (g) => {
      for (const delivery of ALL_DELIVERIES) {
        drawTurretBarrelProfile(g, 270, 855, -Math.PI * 0.5, 3, delivery, 0.7, true, true, 0.9);
        drawTurretAimPreview(g, makeAimPreviewInput(delivery));
        drawDeliveryProjectile(
          g,
          { x: 260, y: 420, vx: 60, vy: -500, radius: 7, delivery, isCrit: true, inRedline: true, targetX: 260, targetY: 260, blastRadius: 60, fuseProgress: 0.5, bladePhase: 'return' },
          true,
          0.9,
          300,
          HIGHWAY_CLIP,
          HIGHWAY_CLIP,
        );
        drawTurretMuzzleFlash(g, {
          x: 270,
          y: 460,
          angle: -Math.PI * 0.5,
          progress: 0.85,
          scale: 1,
          delivery,
          inRedline: true,
          flashVisible: true,
          flashIntensity: 0.9,
          bright: true,
          clipBounds: HIGHWAY_CLIP,
        });
      }
      drawBurnZone(
        g,
        { x: 260, y: 420, radius: 52, remainingTicks: 120, maxTicks: 180 },
        true,
        0.9,
        400,
        HIGHWAY_CLIP,
      );
      deflectPool.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON);
      overheatCtrl.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON, 'both');
      kbPool.render(g, HIGHWAY_CLIP, A11Y_FLASH_ON);
      drawDefenseLineProximityCue(
        g as unknown as Parameters<typeof drawDefenseLineProximityCue>[0],
        threats,
        HIGHWAY_CLIP.minX,
        HIGHWAY_CLIP.maxX,
        HIGHWAY_CLIP.minY,
        HIGHWAY_CLIP.maxY,
        true,
        0.9,
        500,
      );
    });

    const reductionRatio = res.directTris / res.refFallbackTris;
    expect(res.refFallbackTris).toBeGreaterThan(500);
    expect(reductionRatio).toBeGreaterThan(0.95);
  });
});
