import type Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import type { TidebringerId } from '../src/data/types.ts';
import type { BossFormIndex } from '../src/render/bossPresentation.ts';
import { getTidebringerFormProfile, getTidebringerVisualBundle } from '../src/render/tidebringerRegistry.ts';

interface DirectSceneFastTelemetry {
  quadHits: number;
  fanHits: number;
  forceReject: boolean;
}

const tel: DirectSceneFastTelemetry = {
  quadHits: 0,
  fanHits: 0,
  forceReject: false,
};

function resetTel(forceReject = false): void {
  tel.quadHits = 0;
  tel.fanHits = 0;
  tel.forceReject = forceReject;
}

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Math: { Clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)) },
  },
}));

vi.mock('../src/render/fastGraphicsBatch.ts', async (importOriginal) => {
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
      if (tel.forceReject) return false;
      const ok = actual.tryFillQuadFastBatch(gfx, x0, y0, x1, y1, x2, y2, x3, y3);
      if (ok) tel.quadHits += 1;
      return ok;
    },
    tryFillConvexPolyFanFastBatch(gfx: unknown, verts: ArrayLike<number>, count: number): boolean {
      if (tel.forceReject) return false;
      const ok = actual.tryFillConvexPolyFanFastBatch(gfx, verts, count);
      if (ok) tel.fanHits += 1;
      return ok;
    },
  };
});

import { getFastWebGLGraphicsBatchStats, installFastWebGLGraphicsBatch } from '../src/render/fastGraphicsBatch.ts';

const {
  AshtideScene,
  drawPolyArcFast,
  fillMiteredChevronFast,
  fillMiteredHorizontalChevronFast,
  fillPolyDisk,
  fillQuadFast,
  strokeClosedPolyFast,
} = await import('../src/game/AshtideScene.ts');

function createFastGraphicsHarness() {
  let fillTriangleWrapperCalls = 0;
  const cmdBuf: Array<number | boolean> = [];
  const gfx: Record<string, unknown> = {
    commandBuffer: cmdBuf,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    pipeline: null,
    defaultFillColor: 0xffffff,
    defaultFillAlpha: 1,
    defaultStrokeWidth: 1,
    defaultStrokeColor: 0xffffff,
    defaultStrokeAlpha: 1,
    _lineWidth: 1,
    renderWebGL() {},
    renderCanvas() {},
    clear() {
      cmdBuf.length = 0;
      return gfx;
    },
    fillStyle(color: number, alpha = 1) {
      gfx.defaultFillColor = color;
      gfx.defaultFillAlpha = alpha;
      cmdBuf.push(7, color, alpha);
      return gfx;
    },
    lineStyle(w: number, color: number, alpha = 1) {
      gfx._lineWidth = w;
      gfx.defaultStrokeWidth = w;
      gfx.defaultStrokeColor = color;
      gfx.defaultStrokeAlpha = alpha;
      cmdBuf.push(6, w, color, alpha);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      cmdBuf.push(3, x, y, w, h);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      fillTriangleWrapperCalls += 1;
      cmdBuf.push(10, x0, y0, x1, y1, x2, y2);
      return gfx;
    },
    beginPath() {
      cmdBuf.push(1);
      return gfx;
    },
    closePath() {
      cmdBuf.push(2);
      return gfx;
    },
    moveTo(x: number, y: number) {
      cmdBuf.push(5, x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      cmdBuf.push(4, x, y);
      return gfx;
    },
    fillPath() {
      cmdBuf.push(8);
      return gfx;
    },
    strokePath() {
      cmdBuf.push(9);
      return gfx;
    },
  };
  const installed = installFastWebGLGraphicsBatch(gfx);
  expect(installed).toBe(true);
  // Capture vertex floats emitted by renderWebGL into a mock pipeline
  const flushVertices = (): { f32: Float32Array; u32: Uint32Array; vertexCount: number } => {
    const capacity = 65_536;
    const f32 = new Float32Array(capacity * 3);
    const u32 = new Uint32Array(f32.buffer);
    const pipeline = {
      vertexViewF32: f32,
      vertexViewU32: u32,
      currentShader: {
        vertexComponentCount: 3,
        vertexSize: 12,
        attributes: [
          { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
          { name: 'inColor', size: 4, type: 5121, normalized: true, offset: 8 },
        ],
      },
      topology: 4,
      vertexCapacity: capacity,
      vertexCount: 0,
      currentBatch: null as { start: number; count: number } | null,
      currentUnit: 0,
      shouldFlush: () => false,
      flush: () => {},
      setTexture2D: () => 0,
    };
    gfx.pipeline = pipeline;
    const renderer = {
      pipelines: {
        set: () => pipeline,
        preBatch() {},
        postBatch() {},
      },
    };
    const camera = {
      alpha: 1,
      scrollX: 0,
      scrollY: 0,
      matrix: { matrix: [1, 0, 0, 1, 0, 0] },
      addToRenderList() {},
    };
    (gfx.renderWebGL as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
    return {
      f32: f32.slice(0, pipeline.vertexCount * 3),
      u32: u32.slice(0, pipeline.vertexCount * 3),
      vertexCount: pipeline.vertexCount,
    };
  };
  return {
    gfx: gfx as unknown as Phaser.GameObjects.Graphics,
    getWrapperCalls: () => fillTriangleWrapperCalls,
    resetWrapperCalls: () => {
      fillTriangleWrapperCalls = 0;
    },
    flushVertices,
  };
}

function srgbToLin(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
function hexLum(hex: number): number {
  return (
    0.2126 * srgbToLin((hex >>> 16) & 0xff) +
    0.7152 * srgbToLin((hex >>> 8) & 0xff) +
    0.0722 * srgbToLin(hex & 0xff)
  );
}
function contrastRatio(fgHex: number, bgHex: number): number {
  const l1 = hexLum(fgHex);
  const l2 = hexLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('[#361 Part 5 + M5-8A Wiring + M5-8B] AshtideScene Hot Primitives Fast-Batch, Ashlance Muzzle Wiring & Boss Form AAA Luminance', () => {
  it('1. [#361 Part 5] fillPolyDisk, drawPolyArcFast & strokeClosedPolyFast route 100% via direct fastGraphicsBatch with bit-for-bit Float32/Uint32 parity & safe fallbacks', () => {
    const drawAll = (g: Phaser.GameObjects.Graphics): void => {
      g.fillStyle(0xf97316, 0.9);
      fillPolyDisk(g, 270, 420, 18, 3);
      fillPolyDisk(g, 270, 420, 24, 16);
      fillPolyDisk(g, 270, 420, 32, 32);
      drawPolyArcFast(g, 270, 760, 34, -Math.PI * 0.8, -Math.PI * 0.2, 12, 3.2, 0xfbbf24, 0.95);
      const poly = new Float64Array([200, 300, 260, 280, 310, 330, 270, 390, 210, 370]);
      strokeClosedPolyFast(g, poly, 5, 2.5, 0x38bdf8, 0.9);
    };

    resetTel(false);
    const fast = createFastGraphicsHarness();
    drawAll(fast.gfx);
    const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
    const fastVerts = fast.flushVertices();

    expect(fast.getWrapperCalls(), '0 fillTriangle wrapper calls on fast-batch path').toBe(0);
    expect(tel.fanHits, '3 fillPolyDisk calls routed via tryFillConvexPolyFanFastBatch').toBe(3);
    expect(tel.quadHits, '12 arc segs + 5 outline edges = 17 quad fast-batch hits').toBe(17);
    expect(fastStats.hasLegacySeg).toBe(false);
    expect(fastStats.triCount).toBe((3 - 2) + (16 - 2) + (32 - 2) + 12 * 2 + 5 * 2);

    // Bit-for-bit parity against legacy fillTriangle fallback (forceReject = true)
    resetTel(true);
    const legacy = createFastGraphicsHarness();
    drawAll(legacy.gfx);
    const legacyVerts = legacy.flushVertices();
    expect(fastVerts.vertexCount).toBe(legacyVerts.vertexCount);
    expect(Array.from(fastVerts.f32)).toEqual(Array.from(legacyVerts.f32));
    expect(Array.from(fastVerts.u32)).toEqual(Array.from(legacyVerts.u32));

    // Boundary fallbacks: segs=64 (> SCENE_DISK_SCRATCH cap 32) and >65_536 coords never drop triangles or throw
    resetTel(false);
    const fallback = createFastGraphicsHarness();
    fallback.gfx.fillStyle(0xfbbf24, 1);
    fillPolyDisk(fallback.gfx, 270, 420, 20, 64);
    expect(getFastWebGLGraphicsBatchStats(fallback.gfx)!.triCount).toBe(62);
    fallback.gfx.clear();
    fallback.gfx.fillStyle(0xfbbf24, 1);
    fillPolyDisk(fallback.gfx, 70_000, 420, 20, 12);
    expect(getFastWebGLGraphicsBatchStats(fallback.gfx)!.hasLegacySeg).toBe(true);

    // [R30 #1] fillQuadFast with clipBounds strictly enclosing quad routes directly via tryFillQuadFastBatch (0 fillTriangle wrappers)
    resetTel(false);
    const qFast = createFastGraphicsHarness();
    qFast.gfx.fillStyle(0x38bdf8, 0.9);
    const clip = { minX: 0, maxX: 540, minY: 0, maxY: 960 };
    fillQuadFast(qFast.gfx, 100, 100, 140, 100, 140, 140, 100, 140, clip);
    fillQuadFast(qFast.gfx, 200, 200, 240, 200, 240, 240, 200, 240);
    // Out-of-bounds quad early-rejects cleanly (0 hits, 0 tris)
    fillQuadFast(qFast.gfx, 600, 600, 640, 600, 640, 640, 600, 640, clip);
    expect(qFast.getWrapperCalls(), 'fillQuadFast clipped-inside + unclipped emits 0 fillTriangle wrappers').toBe(0);
    expect(tel.quadHits, 'fillQuadFast routes both quads via tryFillQuadFastBatch').toBe(2);
    expect(getFastWebGLGraphicsBatchStats(qFast.gfx)!.triCount).toBe(4);

    // [R30 #6] fillMiteredChevronFast & fillMiteredHorizontalChevronFast route via fastGraphicsBatch + reject extreme 1e308/-1e308 NaN/Infinity without fillStyle/fillTriangle + guard Canvas2D/null g
    resetTel(false);
    const chevFast = createFastGraphicsHarness();
    fillMiteredChevronFast(chevFast.gfx, 270, 300, 312, 8, 2.4, 0xfbbf24, 0.9);
    fillMiteredHorizontalChevronFast(chevFast.gfx, 300, 260, 272, 8, 2.4, 0xfbbf24, 0.9);
    expect(chevFast.getWrapperCalls(), 'both mitered chevron helpers emit 0 fillTriangle wrappers').toBe(0);
    expect(tel.quadHits, '2 chevrons x 2 arms = 4 fast-batch quads').toBe(4);
    expect(getFastWebGLGraphicsBatchStats(chevFast.gfx)!.triCount).toBe(8);

    let extremeStyles = 0;
    let extremeTris = 0;
    const extremeSpy = {
      fillStyle() {
        extremeStyles += 1;
        return extremeSpy;
      },
      fillTriangle() {
        extremeTris += 1;
        return extremeSpy;
      },
    } as unknown as Phaser.GameObjects.Graphics;
    fillMiteredChevronFast(extremeSpy, 0, 1e308, -1e308, 10, 4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(extremeSpy, 0, 1e308, -1e308, 10, 4, 0xffffff, 1);
    fillMiteredChevronFast(extremeSpy, 1e50, 10, 0, 10, 4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(extremeSpy, 1e50, 10, 0, 10, 4, 0xffffff, 1);
    fillMiteredChevronFast(extremeSpy, 0, 1e50, 0, 10, 4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(extremeSpy, 0, 1e50, 0, 10, 4, 0xffffff, 1);
    fillMiteredChevronFast(extremeSpy, 270, 300, 312, 8, 2.4, Number.NaN, 1);
    fillMiteredHorizontalChevronFast(extremeSpy, 300, 260, 272, 8, 2.4, Number.NaN, 1);
    expect(extremeStyles, 'extreme 1e308/1e50/NaN-color chevrons emit 0 fillStyle').toBe(0);
    expect(extremeTris, 'extreme 1e308/1e50/NaN-color chevrons emit 0 NaN/Inf triangles').toBe(0);

    // [R30 #2] Null/partial-object & null clipBounds safety across ALL exported #361 Part 5 helpers
    const poly = new Float64Array([100, 100, 140, 100, 120, 140]);
    const partialNoStyle = { fillTriangle() {} } as unknown as Phaser.GameObjects.Graphics;
    const nullG = null as unknown as Phaser.GameObjects.Graphics;
    const nullClip = null as unknown as { minX: number; maxX: number; minY: number; maxY: number };
    expect(() => strokeClosedPolyFast(nullG, poly, 3, 2, 0xffffff, 1)).not.toThrow();
    expect(() => strokeClosedPolyFast(qFast.gfx, null as unknown as Float64Array, 3, 2, 0xffffff, 1)).not.toThrow();
    expect(() => strokeClosedPolyFast(qFast.gfx, poly, 3, 2, 0xffffff, 1, nullClip)).not.toThrow();
    expect(() => strokeClosedPolyFast(partialNoStyle, poly, 3, 2, 0xffffff, 1)).not.toThrow();
    expect(() => fillPolyDisk(nullG, 100, 100, 10, 8)).not.toThrow();
    expect(() => fillPolyDisk(qFast.gfx, 100, 100, 10, 8, nullClip)).not.toThrow();
    expect(() => drawPolyArcFast(nullG, 100, 100, 20, 0, 1, 4, 2, 0xffffff, 1)).not.toThrow();
    expect(() => drawPolyArcFast(qFast.gfx, 100, 100, 20, 0, 1, 4, 2, 0xffffff, 1, nullClip)).not.toThrow();
    expect(() => drawPolyArcFast(partialNoStyle, 100, 100, 20, 0, 1, 4, 2, 0xffffff, 1)).not.toThrow();
    expect(() => fillQuadFast(nullG, 0, 0, 10, 0, 10, 10, 0, 10)).not.toThrow();
    expect(() => fillQuadFast(qFast.gfx, 0, 0, 10, 0, 10, 10, 0, 10, nullClip)).not.toThrow();
    expect(() => fillMiteredChevronFast(nullG, 0, 10, 20, 5, 2, 0xffffff, 1)).not.toThrow();
    expect(() => fillMiteredChevronFast(partialNoStyle, 0, 10, 20, 5, 2, 0xffffff, 1)).not.toThrow();
    expect(() => fillMiteredHorizontalChevronFast(nullG, 0, 10, 20, 5, 2, 0xffffff, 1)).not.toThrow();
    expect(() => fillMiteredHorizontalChevronFast(partialNoStyle, 0, 10, 20, 5, 2, 0xffffff, 1)).not.toThrow();

    // [R30-R2 #1] Canvas2D strokeClosedPolyFast with null clipBounds & forceFilledCanvas2D=true emits unclipped stroke path (not dropped against [0,0]x[0,0])
    let c2dStrokePathCalls = 0;
    const c2dPolySpy = {
      lineStyle: () => c2dPolySpy,
      fillStyle: () => c2dPolySpy,
      beginPath: () => c2dPolySpy,
      moveTo: () => c2dPolySpy,
      lineTo: () => c2dPolySpy,
      closePath: () => c2dPolySpy,
      fillPath: () => c2dPolySpy,
      strokePath: () => {
        c2dStrokePathCalls += 1;
        return c2dPolySpy;
      },
    } as unknown as Phaser.GameObjects.Graphics;
    strokeClosedPolyFast(c2dPolySpy, poly, 3, 2, 0x38bdf8, 1, nullClip, true);
    expect(c2dStrokePathCalls, 'Canvas2D strokeClosedPolyFast(nullClip, forceFilledCanvas2D=true) executes unclipped strokePath').toBe(1);
  });

  it('2. [M5-8A Scene Wiring] AshtideScene.fillDeliveryProjScratch clamps escalating_lance rear tail near muzzle ferrule (r=49) & leaves downrange/deployable/bounced shots unclamped', () => {
    const fillScratch = (
      AshtideScene.prototype as unknown as {
        fillDeliveryProjScratch: (
          p: Record<string, unknown>,
          px: number,
          py: number,
          isRedline: boolean,
        ) => { x?: number; y?: number; muzzleTailClampDist?: number };
      }
    ).fillDeliveryProjScratch;

    const fakeScene = Object.assign(Object.create(AshtideScene.prototype), {
      sim: { turret: { x: 270, y: 820 } },
      deliveryProjScratch: {
        x: 0,
        y: 0,
        vx: 0,
        vy: -1,
        radius: 5,
        delivery: undefined,
        weaponId: 'ashlance',
        isCrit: false,
        inRedline: false,
        piercedCount: 0,
        bouncedCount: 0,
        targetX: undefined,
        targetY: undefined,
        blastRadius: undefined,
        mortarProgress: undefined,
        fuseRemainingTicks: undefined,
        fuseTicks: undefined,
        bladePhase: undefined,
        muzzleTailClampDist: undefined,
      },
    });

    // (a) Emerging escalating_lance shot at r = 55px straight up -> C0 launch projection clears r = 57.5px spearhead backing
    // (clearStart = 61.5, handoff = 97.5, u = (55 - 34) / 63.5 -> renderFwd = 61.5 + u * 36 = 73.4055, clamp = renderFwd - 57.5)
    const nearShot = fillScratch.call(
      fakeScene,
      { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 0 },
      270,
      820 - 55,
      true,
    );
    expect(820 - (nearShot.y ?? 0)).toBeCloseTo(61.5 + ((55 - 34) / (97.5 - 34)) * 36, 4);
    expect((820 - (nearShot.y ?? 0)) - (nearShot.muzzleTailClampDist ?? 0)).toBeCloseTo(57.5, 4);

    // (b) Trifurcate-prism side spear angled 12 deg at r = 34px -> birth projection shifts cleanly past r=57.5 spearhead backing
    const sideAngle = -Math.PI * 0.5 + (12 * Math.PI) / 180;
    const sideShot = fillScratch.call(
      fakeScene,
      {
        vx: Math.cos(sideAngle) * 20,
        vy: Math.sin(sideAngle) * 20,
        radius: 5,
        delivery: 'escalating_lance',
        weaponId: 'ashlance',
        isCrit: false,
        piercedCount: 0,
        bouncedCount: 0,
      },
      270 + Math.cos(sideAngle) * 34,
      820 + Math.sin(sideAngle) * 34,
      false,
    );
    expect(sideShot.muzzleTailClampDist).toBe(4);
    expect(Math.hypot((sideShot.x ?? 0) - 270, (sideShot.y ?? 0) - 820)).toBeCloseTo(61.5, 4);

    // [R30 #4] Huge finite velocity (1.5e308, -1.5e308) where Math.hypot overflows to Infinity still normalizes via atan2 & clamps cleanly
    const hugeVelShot = fillScratch.call(
      fakeScene,
      { vx: 1.5e308, vy: -1.5e308, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 0 },
      270 + Math.SQRT1_2 * 55,
      820 - Math.SQRT1_2 * 55,
      false,
    );
    expect(hugeVelShot.muzzleTailClampDist).toBeCloseTo(61.5 + ((55 - 34) / (97.5 - 34)) * 36 - 57.5, 4);

    // (c) Far downrange (r = 220px), deployable shot, bounced shot, and non-lance deliveries -> undefined
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 0 },
        270,
        820 - 220,
        true,
      ).muzzleTailClampDist,
    ).toBeUndefined();
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 0, isDeployableShot: true },
        270,
        820 - 55,
        false,
      ).muzzleTailClampDist,
    ).toBeUndefined();
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'escalating_lance', weaponId: 'ashlance', isCrit: false, piercedCount: 0, bouncedCount: 1 },
        270,
        820 - 55,
        false,
      ).muzzleTailClampDist,
    ).toBeUndefined();
    // [M5-9A + R33 #1] pierce_slug projects & clamps clear of the r=50.0 flared brake (rear edge pinned at r=50.0), while delayed_mortar stays unclamped
    const slug55 = fillScratch.call(
      fakeScene,
      { vx: 0, vy: -20, radius: 5, delivery: 'pierce_slug', weaponId: 'ridgebreaker', isCrit: false, piercedCount: 0, bouncedCount: 0 },
      270,
      820 - 55,
      false,
    );
    expect(slug55.muzzleTailClampDist).toBeDefined();
    expect((820 - (slug55.y ?? 0)) - slug55.muzzleTailClampDist!).toBeCloseTo(50.0, 4);
    expect(
      fillScratch.call(
        fakeScene,
        { vx: 0, vy: -20, radius: 5, delivery: 'delayed_mortar', weaponId: 'cinderlob', isCrit: false, piercedCount: 0, bouncedCount: 0 },
        270,
        820 - 55,
        false,
      ).muzzleTailClampDist,
    ).toBeUndefined();
  });

  it('3. [M5-8B + R29-R2 note] Boss top bar Form label achieves WCAG AAA >= 8.0:1 across all Tidebringer steady/flash profiles & suppresses HP trough/notches for panelHeight in [38..40]', () => {
    const drawBossHud = (
      AshtideScene.prototype as unknown as { drawBossHudAndWarning: (g: unknown) => void }
    ).drawBossHudAndWarning;

    const runWithTrim = (
      barTrim: number,
      panelHeight = 42,
      extra?: { readonly shatteredNotchAlpha?: number; readonly withAshencrownBridge?: boolean },
    ) => {
      let appliedFormColor = '';
      const rects: Array<{ order: number; x: number; y: number; w: number; h: number; color: number }> = [];
      let curColor = 0;
      let seq = 0;
      const g = {
        fillStyle(c: number) {
          curColor = c;
          return g;
        },
        lineStyle: () => g,
        fillRect(x: number, y: number, w: number, h: number) {
          rects.push({ order: seq++, x, y, w, h, color: curColor });
          return g;
        },
        strokeRect: () => g,
        fillTriangle: () => g,
        beginPath: () => g,
        moveTo: () => g,
        lineTo: () => g,
        closePath: () => g,
        strokePath: () => g,
        fillPath: () => g,
      };
      const makeLabel = () => {
        const l: Record<string, unknown> = {
          visible: false,
          setVisible: () => l,
          setAlpha: () => l,
          setPosition: () => l,
          setScale: () => l,
          setText: () => l,
          setColor: () => l,
        };
        return l;
      };
      const formLabel = makeLabel();
      const fakeScene = {
        sim: { phase: 'combat', turret: { heat: 0, overheated: false, spec: { maxHeat: 100 } } },
        climaxVictoryOutro: { isHoldingSettlement: () => false },
        armoryOpen: false,
        accessibility: { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
        isReducedMotionActive: () => false,
        isFlashVisible: () => true,
        resolveSafeFlashIntensity: () => 1,
        resolveSafeVisualTimeMs: () => 1000,
        renderWorldHasActiveBossScan: true,
        activeBossScratch: extra?.withAshencrownBridge
          ? [
              {
                id: 99,
                isBoss: true,
                tidebringerId: 'tidebringer-ashencrown',
                kind: 'tidebringer-ashencrown',
                hp: 5148,
                maxHp: 7200,
                formIndex: 1,
                y: 220,
                activeLaw: { kind: 'thermal_suppression' },
                nextLawKind: 'swarm_tempo_surge',
                lawCycleTicksLeft: 30,
                phaseTransitionTicks: 0,
              },
            ]
          : [],
        bossPresentation: {
          getState: () => ({
            warning: { warningActive: false, bannerAlpha: 0, bannerSlideOffsetY: 0, vignetteAlpha: 0, bannerTitle: '', bannerSubtitle: '' },
            bar: {
              visible: true,
              alpha: 1,
              panelY: 66,
              panelHeight,
              x: 62,
              width: 416,
              hpRatio: extra?.withAshencrownBridge ? 0.715 : 0.9,
              hpTrailRatio: 0.9,
              shieldRatio: 0.25,
              hpCurrent: extra?.withAshencrownBridge ? 5148 : 6500,
              hpMax: 7200,
              shieldCurrent: 142,
              shieldMax: 200,
              displayName: '执潮者 · 终烬',
              formIndex: 1,
              formLabel: 'Ⅰ 一律·熄冷压膛',
              justShiftedPhase: false,
              phaseBarFlashT: 0,
              phaseFlashAlpha: 0,
              phaseFlashIsSteady: false,
              shatteredNotchAlpha: extra?.shatteredNotchAlpha ?? 0,
              shatteredNotchRatio: extra?.shatteredNotchAlpha ? 0.66 : -1,
              notches: [0.66, 0.33],
              lawTelegraph: { active: false, imminentReason: null, remainingSec: null, imminentLawKind: null },
              profile: { barTrim, barFill: 0xdc2626 },
            },
          }),
        },
        bossLawTelegraphScratch: { active: false, imminentLawKind: null, urgency01: 0, thresholdRatio: null, remainingSec: null },
        bossLawTelegraphInputScratch: {},
        bossLawTelegraphToneScratch: {},
        bossLawTelegraphToneOptsScratch: {},
        resolveBossRuleOverride: (b: { activeLaw?: unknown }) => b?.activeLaw ?? null,
        isShieldTetherVisuallyActive: () => false,
        resolveShieldTetherMaxLinks: () => 0,
        resolveBossStaggerRatio: () => 0,
        resolveBossTelegraphInterruptRatio: () => 0,
        resolveBossHeatFlareAdd: () => 0,
        resolveDisplayedHeatFlareTagCode: () => 0,
        isLaw3RedlineBrinkmanshipHot: () => false,
        heatFlareHudTagHoldCode: 0,
        heatFlareHudTagHoldMs: 0,
        heatFlareHudTagBossId: -1,
        stressTargetCount: 0,
        lastBossBarTrimHex: -1,
        lastBossBarTrimCss: '',
        lastBossBarNameText: '',
        lastBossBarFormText: '',
        lastBossBarHpX: -1,
        lastBossBarAvailW: -1,
        lastBossBarHpCeil: -1,
        lastBossBarMaxHpCeil: -1,
        lastBossBarShieldCeil: -1,
        lastBossBarFormIndex: -1,
        lastBossBarTetherCount: -1,
        lastBossBarInterruptStagger: false,
        lastBossBarTelegraphTagCode: -1,
        lastBossBarHpTextUpdateMs: -1,
        lastBossBarHpScale: 1,
        lastBossBarHpColorKey: -1,
        bossBarNameLabel: makeLabel(),
        bossBarFormLabel: formLabel,
        bossBarHpLabel: makeLabel(),
        bossLawBadgeLabel: makeLabel(),
        bossWarningTitleLabel: makeLabel(),
        bossWarningSubLabel: makeLabel(),
        bossPhaseCalloutLabel: makeLabel(),
        bossPhaseSubLabel: makeLabel(),
        bossBarBoundsApplied: false,
        bossLawBadgeVisible: false,
        syncDamageNumberTopBound() {},
        setTextIfChanged() {},
        setTextAndColorIfChanged(label: unknown, _text: string, color: string) {
          if (label === formLabel) appliedFormColor = color;
        },
        setColorIfChanged() {},
        hideBossLawBadge() {},
        hideBossPhaseCallout() {},
        hideAshlingDebutLabels() {},
        drawAshlingDebutBanner() {},
        clearActiveBossLawSweep() {},
        clearHeatFlareHudTagHold() {},
      };
      drawBossHud.call(fakeScene, g);
      return { appliedFormColor, rects };
    };

    for (const id of Object.keys(TIDEBRINGER_BY_ID) as TidebringerId[]) {
      const def = TIDEBRINGER_BY_ID[id];
      const bundle = getTidebringerVisualBundle(def.tideNumber, id);
      for (const formIndex of [1, 2, 3] as readonly BossFormIndex[]) {
        let steadyLum = 0;
        let flashLum = 0;
        for (const flashVisible of [false, true] as const) {
          const prof = getTidebringerFormProfile(bundle, formIndex, flashVisible);
          const { appliedFormColor } = runWithTrim(prof.barTrim, 42);
          const hex = Number.parseInt(appliedFormColor.slice(1), 16);
          if (flashVisible) {
            flashLum = hexLum(hex);
          } else {
            steadyLum = hexLum(hex);
          }
          for (const bg of [0x151b26, 0x141a24] as const) {
            expect(
              contrastRatio(hex, bg),
              `${id} F${formIndex} flash=${flashVisible} lifted form label ${appliedFormColor} vs #${bg.toString(16)} CR >= 8.0:1 (AAA)`,
            ).toBeGreaterThanOrEqual(8.0);
          }
        }
        // Monotonicity: Flash-ON lifted form label luminance >= steady (Flash-OFF / reducedMotion) luminance
        expect(flashLum, `${id} F${formIndex} flashLum >= steadyLum`).toBeGreaterThanOrEqual(steadyLum - 1e-6);
      }
    }

    // [R30 #5] panelH = 41 & 42 with shattered-notch flare + Ashencrown law-switch beacon/bridge:
    // topmost visible pixel on the 2px bottom separation rim MUST remain 0x06080c (0% overpaint!)
    const sampleTop = (
      rects: ReadonlyArray<{ x: number; y: number; w: number; h: number; color: number }>,
      px: number,
      py: number,
    ) => {
      for (let i = rects.length - 1; i >= 0; i -= 1) {
        const r = rects[i]!;
        if (px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h) return r.color;
      }
      return -1;
    };
    for (const panelH of [41, 42] as const) {
      const { rects } = runWithTrim(0x5ea3cc, panelH, {
        shatteredNotchAlpha: 0.85,
        withAshencrownBridge: true,
      });
      const notchX = 62 + 416 * 0.66;
      const rimMidY = 66 + panelH - 1.5;
      // [R30-R2 #2] Assert Ashencrown law-switch bridge rect (y === 103, w > 20) WAS genuinely emitted strictly BEFORE the panel's 0x06080c bottom rim
      const bridgeRect = rects.find((r) => Math.abs(r.y - 103) < 1e-4 && r.w > 20 && Math.abs(r.h - 3.5) < 1e-4);
      const panelBottomRim = rects.find(
        (r) => r.x === 52 && r.y === 66 + panelH - 2 && r.w === 436 && r.h === 2 && r.color === 0x06080c,
      );
      expect(bridgeRect, `panelH=${panelH}: Ashencrown law-switch bridge rect emitted (non-vacuous)`).toBeDefined();
      expect(panelBottomRim, `panelH=${panelH}: 0x06080c bottom rim emitted`).toBeDefined();
      expect(bridgeRect!.order, `panelH=${panelH}: bridge drawn before bottom rim`).toBeLessThan(panelBottomRim!.order);
      expect(
        sampleTop(rects, notchX, rimMidY),
        `panelH=${panelH} shattered-notch + Ashencrown bridge: rim at (${notchX.toFixed(1)}, ${rimMidY}) stays 0x06080c`,
      ).toBe(0x06080c);
      expect(
        sampleTop(rects, notchX + 20, rimMidY),
        `panelH=${panelH} bridge span: rim stays 0x06080c`,
      ).toBe(0x06080c);
    }

    // R29-R2 minor note: panelHeight 38, 39, 40 suppresses carved notch caps (panelY + 39) so nothing clips into the 2px rim
    for (const panelH of [38, 39, 40] as const) {
      const { rects } = runWithTrim(0x5ea3cc, panelH);
      const rimTop = 66 + panelH - 2;
      for (const r of rects) {
        if (r.color !== 0x0b0e14 && r.color !== 0x06080c) {
          expect(r.y + r.h, `panelH=${panelH}: inner rect bottom <= rimTop(${rimTop})`).toBeLessThanOrEqual(
            rimTop + 1e-6,
          );
        }
      }
    }
  });
});
