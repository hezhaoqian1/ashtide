import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer';
import { MAX_SAFE_VISUAL_TIME_MS } from '../src/render/config';
import type { RenderWorldSnapshot } from '../src/render/contracts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch';
import { FeedbackPipeline } from '../src/render/feedbackPipeline';
import {
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  drawTelegraphCue,
  drawTelegraphCueBatch,
  type TelegraphClipBounds,
  type TelegraphCueSpec,
  type TelegraphGraphicsLike,
} from '../src/render/telegraphVisuals';

// ============================================================================
// Shared Recording Spies (WebGL, Canvas2D, and CanvasRenderer Context)
// ============================================================================

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly pts: readonly number[];
}

class TelegraphWebGLSpy implements TelegraphGraphicsLike {
  readonly triangles: RecordedTri[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  recordGeometry = true;
  private curColor = 0;
  private curAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteArgs += 1;
    }
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nonFiniteArgs += 1;
    }
    if (this.recordGeometry) {
      this.triangles.push({
        order: this.seq++,
        color: this.curColor,
        alpha: this.curAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
    } else {
      this.seq += 1;
    }
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class TelegraphCanvas2DSpy implements TelegraphGraphicsLike {
  readonly polygons: RecordedPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  recordGeometry = true;
  private curColor = 0;
  private curAlpha = 1;
  private seq = 0;
  private curPts: number[] = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteArgs += 1;
    }
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }

  beginPath(): this {
    if (this.recordGeometry) {
      this.curPts = [];
    }
    return this;
  }

  moveTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nonFiniteArgs += 1;
    }
    if (this.recordGeometry) {
      this.curPts.push(x, y);
    }
    return this;
  }

  lineTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nonFiniteArgs += 1;
    }
    if (this.recordGeometry) {
      this.curPts.push(x, y);
    }
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    if (this.recordGeometry) {
      this.polygons.push({
        order: this.seq++,
        color: this.curColor,
        alpha: this.curAlpha,
        pts: this.curPts.slice(),
      });
    } else {
      this.seq += 1;
    }
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

function triFloat32Area2(t: RecordedTri): number {
  const fx0 = Math.fround(t.x0);
  const fy0 = Math.fround(t.y0);
  const fx1 = Math.fround(t.x1);
  const fy1 = Math.fround(t.y1);
  const fx2 = Math.fround(t.x2);
  const fy2 = Math.fround(t.y2);
  return Math.abs((fx1 - fx0) * (fy2 - fy0) - (fy1 - fy0) * (fx2 - fx0));
}

function createNoopCanvas2DContext(): CanvasRenderingContext2D {
  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    setLineDash() {},
    beginPath() {},
    closePath() {},
    clip() {},
    rect() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    ellipse() {},
    fill() {},
    stroke() {},
    fillRect() {},
    fillText() {},
    strokeText() {},
    measureText(text: string) {
      return { width: String(text).length * 8 };
    },
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

function makeCanvasSnapshot(elapsedMs: number): RenderWorldSnapshot {
  return {
    tick: 1,
    elapsedMs,
    width: 1280,
    height: 720,
    defenseLineY: 610,
    phase: 'combat',
    tide: 1,
    totalTides: 5,
    tideProgress: 0.2,
    kills: 0,
    road: {
      left: 280,
      right: 1000,
      top: 0,
      bottom: 720,
      orientation: 'vertical',
    },
    turret: {
      x: 640,
      y: 640,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 0,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
  };
}

function spawnAllBrightChannels(pipe: FeedbackPipeline, tag: string): void {
  pipe.damageNumbers.spawn({
    x: 420,
    y: 300,
    entityX: 420,
    entityY: 300,
    entityRadius: 24,
    damage: 280,
    isCrit: true,
    armorMitigated: false,
    targetId: `${tag}-crit`,
    revealDelayMs: 0,
  });
  pipe.damageNumbers.spawn({
    x: 520,
    y: 300,
    damage: 55,
    isCrit: false,
    armorMitigated: false,
    targetId: `${tag}-norm`,
    revealDelayMs: 0,
  });
  pipe.particles.emitKillBurst(600, 360, 20, -Math.PI / 2, { isBoss: false });
  pipe.particles.emitMuzzleFlash(640, 520, -Math.PI / 2, true);
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ============================================================================
// R128-2 [P1]: Highway-Coord (< 16,384) Float32 Orphan #0d1015 Backing Closure
// ============================================================================

describe('R128-2 [P1]: Telegraph highway-coord (< 16,384) WebGL Float32 degeneracy eliminates orphan #0d1015 backing', () => {
  const highwayBounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS; // minX=50, maxX=490, minY=74, maxY=826

  it('1A. emits 0 orphan #0d1015 backing AND 0 zero-area Float32 foreground tris for all 4 R128-2 repros plus highway polygon slivers', () => {
    const octOuterR = 30 + (2.2 * 0.5) / Math.cos(Math.PI / 8);
    const octExtent = octOuterR * Math.cos(Math.PI / 8);

    const f32CollapseCases: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      {
        label: 'Repro A: lane_charge rail grazing maxY=826 by 2e-5px (y=825.99998)',
        spec: { kind: 'lane_charge', x: 270, y: 825.99998, width: 8, length: 50, progress: 0.5 },
        clipBounds: highwayBounds,
      },
      {
        label: 'Repro B1: area_blast north cardinal tick grazing maxY=826 by 1e-5px (y=858.99999)',
        spec: { kind: 'area_blast', x: 270, y: 858.99999, radius: 30, progress: 0.5 },
        clipBounds: highwayBounds,
      },
      {
        label: 'Repro B2: ranged_drop shaft tip grazing maxY=826 by 1e-5px (y=869.79999)',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 869.79999,
          radius: 30,
          incomingAngleRad: -Math.PI / 2,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      {
        label: 'Repro C: lane_charge sub-ULP interior at y=10_000 length=0.0004 in [9900, 10100]',
        spec: { kind: 'lane_charge', x: 270, y: 10_000, width: 8, length: 0.0004, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 9_900, maxY: 10_100 },
      },
      {
        label: 'Repro C-clipped: lane_charge clipped to sub-ULP 0.0004px sliver at y=10_000',
        spec: { kind: 'lane_charge', x: 270, y: 10_000, width: 8, length: 50, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 9_900, maxY: 10_000.0004 },
      },
      {
        label: 'Highway octagon sliver: ranged_drop top edge grazing maxY=826 by 1e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 826 + octExtent - 1e-5,
          radius: 30,
          incomingAngleRad: Math.PI / 2,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
    ];

    for (const tc of f32CollapseCases) {
      // Single-cue WebGL across all passModes ('both', 'backing', 'foreground')
      for (const passMode of ['both', 'backing', 'foreground'] as const) {
        const wg = new TelegraphWebGLSpy();
        const drawn = drawTelegraphCue(wg, tc.spec, {
          clipBounds: tc.clipBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
          passMode,
        });
        const bkCount = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).length;
        const fgCount = wg.triangles.length - bkCount;
        const fgNonZeroF32 = wg.triangles.filter(
          (t) => t.color !== TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0,
        ).length;

        expect(drawn, `${tc.label} (${passMode}): WebGL must return false`).toBe(false);
        expect(bkCount, `${tc.label} (${passMode}): 0 orphan #0d1015 backing tris`).toBe(0);
        expect(fgCount, `${tc.label} (${passMode}): 0 degenerate fg tris`).toBe(0);
        expect(fgNonZeroF32, `${tc.label} (${passMode}): 0 f32 fg tris`).toBe(0);
        expect(wg.fillStyleCalls, `${tc.label} (${passMode}): 0 fillStyle calls`).toBe(0);
        expect(wg.strokePathCalls).toBe(0);
        expect(wg.nonFiniteArgs).toBe(0);
      }

      // Batch WebGL API
      const wgBatch = new TelegraphWebGLSpy();
      const batchDrawn = drawTelegraphCueBatch(
        wgBatch,
        [tc.spec],
        1,
        tc.clipBounds,
        true,
        1,
        166,
        false,
      );
      expect(batchDrawn, `${tc.label}: WebGL batch drawnCount === 0`).toBe(0);
      expect(wgBatch.triangles, `${tc.label}: WebGL batch 0 tris`).toHaveLength(0);
      expect(wgBatch.fillStyleCalls, `${tc.label}: WebGL batch 0 fillStyle`).toBe(0);

      // Canvas2D maintains exact (backing > 0) === (foreground > 0) parity
      const c2d = new TelegraphCanvas2DSpy();
      drawTelegraphCue(c2d, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      const c2dBk = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length;
      const c2dFg = c2d.polygons.length - c2dBk;
      expect(c2dBk > 0, `${tc.label}: Canvas2D exact backing/fg parity`).toBe(c2dFg > 0);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.nonFiniteArgs).toBe(0);
    }
  });

  it('1B. preserves visible highway cues (> 1 Float32 ULP penetration) with full 2-Pass backing-before-foreground and 0 per-frame GC', () => {
    const visibleCases: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      {
        label: 'visible lane_charge grazing maxY=826 by 0.1px (y=825.9)',
        spec: { kind: 'lane_charge', x: 270, y: 825.9, width: 8, length: 50, progress: 0.5 },
        clipBounds: highwayBounds,
      },
      {
        label: 'visible area_blast north tick grazing maxY=826 by 0.1px (y=858.9)',
        spec: { kind: 'area_blast', x: 270, y: 858.9, radius: 30, progress: 0.5 },
        clipBounds: highwayBounds,
      },
      {
        label: 'visible ranged_drop shaft grazing maxY=826 by 0.1px (y=869.7)',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 869.7,
          radius: 30,
          incomingAngleRad: -Math.PI / 2,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      {
        label: 'visible lane_charge at y=10_000 with length=0.01 (> F32 ULP)',
        spec: { kind: 'lane_charge', x: 270, y: 10_000, width: 8, length: 0.01, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 9_900, maxY: 10_100 },
      },
    ];

    for (const tc of visibleCases) {
      const wg = new TelegraphWebGLSpy();
      expect(
        drawTelegraphCue(wg, tc.spec, {
          clipBounds: tc.clipBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
        }),
        `${tc.label}: WebGL visible`,
      ).toBe(true);

      const wgBk = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX);
      const wgFg = wg.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX);
      expect(wgBk.length, `${tc.label}: WebGL backing > 0`).toBeGreaterThan(0);
      expect(wgFg.length, `${tc.label}: WebGL foreground > 0`).toBeGreaterThan(0);
      expect(Math.max(...wgBk.map((t) => t.order))).toBeLessThan(
        Math.min(...wgFg.map((t) => t.order)),
      );
      for (const tri of wg.triangles) {
        expect(triFloat32Area2(tri), `${tc.label}: non-degenerate Float32 tri`).toBeGreaterThan(0);
      }

      const c2d = new TelegraphCanvas2DSpy();
      expect(
        drawTelegraphCue(c2d, tc.spec, {
          clipBounds: tc.clipBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
        }),
        `${tc.label}: Canvas2D visible`,
      ).toBe(true);
      expect(c2d.polygons.some((p) => p.color === TELEGRAPH_BACKING_HEX)).toBe(true);
      expect(c2d.polygons.some((p) => p.color !== TELEGRAPH_BACKING_HEX)).toBe(true);
    }

    // Zero-GC verification across 60 frames of mixed highway grazing & visible cues
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    const concatSpy = vi.spyOn(Array.prototype, 'concat');

    const wgGc = new TelegraphWebGLSpy();
    wgGc.recordGeometry = false;
    const gcBatch: readonly TelegraphCueSpec[] = [
      { kind: 'lane_charge', x: 270, y: 825.99998, width: 8, length: 50, progress: 0.5 },
      { kind: 'area_blast', x: 270, y: 858.99999, radius: 30, progress: 0.5 },
      { kind: 'ranged_drop', x: 270, y: 869.79999, radius: 30, incomingAngleRad: -Math.PI / 2, progress: 0.5 },
      { kind: 'lane_charge', x: 270, y: 825.9, width: 8, length: 50, progress: 0.5 },
      { kind: 'area_blast', x: 270, y: 858.9, radius: 30, progress: 0.5 },
    ];
    for (let f = 0; f < 60; f += 1) {
      expect(drawTelegraphCueBatch(wgGc, gcBatch, gcBatch.length, highwayBounds, true, 1, f * 16.67, false)).toBe(2);
    }
    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
    expect(concatSpy).toHaveBeenCalledTimes(0);
  });

  it('1C. [R147-1 P1] eliminates giant 65,536px+ Float32 ULP-midpoint orphan #0d1015 backing bars and SEG_LEGACY splits in (1e11, 3.4e38] (y=1_000_000_028_671) while preserving visible crossings and R110 parity', () => {
    const u12Bounds: TelegraphClipBounds = {
      minX: 50,
      maxX: 490,
      minY: 1_000_000_000_000,
      maxY: 1_000_000_100_000,
    };
    const u15Mid = 1_000_000_020_545_536; // exact Float32 midpoint between 999_999_986_991_104 and +67_108_864
    const u15Bounds: TelegraphClipBounds = {
      minX: 50,
      maxX: 490,
      minY: u15Mid - 100_000,
      maxY: u15Mid + 100_000,
    };

    const r147Cases: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      {
        label: 'R147-1 exact repro: lane_charge y=1_000_000_028_671 length=0.5 (65,536px backing bar)',
        spec: {
          kind: 'lane_charge',
          x: 270,
          y: 1_000_000_028_671,
          width: 8,
          length: 0.5,
          progress: 0.5,
        },
        clipBounds: u12Bounds,
      },
      {
        label: 'R147-1 micro length: lane_charge y=1_000_000_028_671 length=1e-4',
        spec: {
          kind: 'lane_charge',
          x: 270,
          y: 1_000_000_028_671,
          width: 8,
          length: 1e-4,
          progress: 0.5,
        },
        clipBounds: u12Bounds,
      },
      {
        label: 'R147-1 above midpoint: lane_charge y=1_000_000_028_672.5 length=0.5',
        spec: {
          kind: 'lane_charge',
          x: 270,
          y: 1_000_000_028_672.5,
          width: 8,
          length: 0.5,
          progress: 0.5,
        },
        clipBounds: u12Bounds,
      },
      {
        label: 'R147-1 area_blast south tick crossing 1_000_000_028_672 midpoint in backing only',
        spec: {
          kind: 'area_blast',
          x: 270,
          y: 1_000_000_028_671 - 33,
          radius: 30,
          progress: 0.5,
        },
        clipBounds: u12Bounds,
      },
      {
        label: 'R147-1 ranged_drop shaft crossing 1_000_000_028_672 midpoint in backing only',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 1_000_000_028_671 - 43.8,
          radius: 30,
          incomingAngleRad: Math.PI / 2,
          progress: 0.5,
        },
        clipBounds: u12Bounds,
      },
      {
        label: 'R147-1 1e15 ULP midpoint: lane_charge crossing 67,108,864px ULP in backing only',
        spec: {
          kind: 'lane_charge',
          x: 270,
          y: u15Mid - 1,
          width: 8,
          length: 0.5,
          progress: 0.5,
        },
        clipBounds: u15Bounds,
      },
    ];

    for (const tc of r147Cases) {
      for (const passMode of ['both', 'backing', 'foreground'] as const) {
        const wg = new TelegraphWebGLSpy();
        const drawn = drawTelegraphCue(wg, tc.spec, {
          clipBounds: tc.clipBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
          passMode,
        });
        expect(drawn, `${tc.label} (${passMode}): WebGL must return false`).toBe(false);
        expect(wg.triangles, `${tc.label} (${passMode}): 0 orphan dark bar & 0 degenerate fg tris`).toHaveLength(0);
        expect(wg.fillStyleCalls, `${tc.label} (${passMode}): 0 fillStyle calls`).toBe(0);
        expect(wg.strokePathCalls).toBe(0);
        expect(wg.nonFiniteArgs).toBe(0);
      }

      const wgBatch = new TelegraphWebGLSpy();
      expect(
        drawTelegraphCueBatch(wgBatch, [tc.spec], 1, tc.clipBounds, true, 1, 166, false),
        `${tc.label}: WebGL batch drawnCount === 0`,
      ).toBe(0);
      expect(wgBatch.triangles, `${tc.label}: WebGL batch 0 tris`).toHaveLength(0);
      expect(wgBatch.fillStyleCalls, `${tc.label}: WebGL batch 0 fillStyle`).toBe(0);

      // Canvas2D maintains exact float64 (backing > 0) === (foreground > 0) parity
      const c2d = new TelegraphCanvas2DSpy();
      drawTelegraphCue(c2d, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      const c2dBk = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length;
      const c2dFg = c2d.polygons.length - c2dBk;
      expect(c2dBk > 0, `${tc.label}: Canvas2D exact backing/fg parity`).toBe(c2dFg > 0);
    }

    // Fast-batch SEG_LEGACY split guard: R147-1 cue must emit 0 triangles and 0 legacy segments
    const fastGfx = {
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
        fastGfx.commandBuffer.length = 0;
        return fastGfx;
      },
      fillStyle(c: number, a = 1) {
        fastGfx.commandBuffer.push(7, c, a);
        return fastGfx;
      },
      lineStyle(w: number, c: number, a = 1) {
        fastGfx.commandBuffer.push(6, w, c, a);
        return fastGfx;
      },
      fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
        fastGfx.commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
        return fastGfx;
      },
      fillRect(x: number, y: number, w: number, h: number) {
        fastGfx.commandBuffer.push(3, x, y, w, h);
        return fastGfx;
      },
      beginPath() {
        return fastGfx;
      },
      moveTo() {
        return fastGfx;
      },
      lineTo() {
        return fastGfx;
      },
      closePath() {
        return fastGfx;
      },
      fillPath() {
        return fastGfx;
      },
      strokePath() {
        return fastGfx;
      },
      renderWebGL() {},
      renderCanvas() {},
      preDestroy() {},
    };
    expect(installFastWebGLGraphicsBatch(fastGfx)).toBe(true);
    expect(
      drawTelegraphCue(
        fastGfx as unknown as TelegraphGraphicsLike,
        { kind: 'lane_charge', x: 270, y: 1_000_000_028_671, width: 8, length: 0.5, progress: 0.5 },
        { clipBounds: u12Bounds, flashVisible: true, flashIntensity: 1, timeMs: 166 },
      ),
    ).toBe(false);
    const fastStats = getFastWebGLGraphicsBatchStats(fastGfx)!;
    expect(fastStats.triCount).toBe(0);
    expect(fastStats.hasLegacySeg).toBe(false);
    expect(fastStats.legacyCmdCount).toBe(0);

    // Positive control 1: cue crossing midpoint in BOTH foreground & backing emits full 2-Pass
    const wgVis = new TelegraphWebGLSpy();
    expect(
      drawTelegraphCue(
        wgVis,
        { kind: 'lane_charge', x: 270, y: 1_000_000_028_671, width: 8, length: 2.0, progress: 0.5 },
        { clipBounds: u12Bounds, flashVisible: true, flashIntensity: 1, timeMs: 166 },
      ),
    ).toBe(true);
    expect(
      wgVis.triangles.some((t) => t.color === TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0),
    ).toBe(true);
    expect(
      wgVis.triangles.some((t) => t.color !== TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0),
    ).toBe(true);

    // Positive control 2: R110 Repro C (y=1e12, length=1e-4, away from ULP midpoint) stays preserved with 0 f32 backing
    const wgR110C = new TelegraphWebGLSpy();
    expect(
      drawTelegraphCue(
        wgR110C,
        { kind: 'lane_charge', x: 270, y: 1e12, width: 8, length: 1e-4, progress: 0.5 },
        {
          clipBounds: { minX: 250, maxX: 290, minY: 1e12 - 10, maxY: 1e12 + 10 },
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
        },
      ),
    ).toBe(true);
    expect(
      wgR110C.triangles.some((t) => t.color === TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0),
    ).toBe(false);
  });
});

// ============================================================================
// R128-5 [P2]: CanvasRenderer.advanceCooldowns 1e308 Timestamp Poisoning Guard
// ============================================================================

describe('R128-5 [P2]: CanvasRenderer.advanceCooldowns rejects out-of-range/non-finite elapsedMs without poisoning lastElapsedMs', () => {
  const POISONED_TIMESTAMPS: ReadonlyArray<{ readonly label: string; readonly value: number }> = [
    { label: '1e308', value: 1e308 },
    { label: '-1e308', value: -1e308 },
    { label: '1e20', value: 1e20 },
    { label: '-1e20', value: -1e20 },
    { label: 'MAX_SAFE_VISUAL_TIME_MS + 1', value: MAX_SAFE_VISUAL_TIME_MS + 1 },
    { label: '-(MAX_SAFE_VISUAL_TIME_MS + 1)', value: -(MAX_SAFE_VISUAL_TIME_MS + 1) },
    { label: 'NaN', value: Number.NaN },
    { label: '+Infinity', value: Number.POSITIVE_INFINITY },
    { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
  ];

  it('2A. Frame-1 poisoned elapsedMs fails closed (frameDt=0) WITHOUT latching lastElapsedMs so subsequent 100 -> 500 -> 1000 frames drain 340ms strobe cooldowns cleanly', () => {
    for (const tc of POISONED_TIMESTAMPS) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 12805,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      spawnAllBrightChannels(pipe, `f1-${tc.label}`);

      // Frame 1: poisoned elapsedMs without explicit options.dtMs
      renderer.render(ctx, makeCanvasSnapshot(tc.value), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `${tc.label} F1 global`).toBe(340);
      expect(renderer.critSlashBrightCooldownMs, `${tc.label} F1 crit`).toBe(340);
      expect(renderer.normalBaselineBrightCooldownMs, `${tc.label} F1 normal`).toBe(340);
      expect(renderer.particleBrightCooldownMs, `${tc.label} F1 particle`).toBe(340);
      expect(renderer.muzzleFlashBrightCooldownMs, `${tc.label} F1 muzzle`).toBe(340);

      // Frame 2: first valid normal frame anchors lastElapsedMs = 100
      renderer.render(ctx, makeCanvasSnapshot(100), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `${tc.label} F2 anchor@100`).toBe(340);

      // Frame 3: +100ms elapsed -> cooldowns drop 340 -> 240 (NOT wedged at 340!)
      renderer.render(ctx, makeCanvasSnapshot(200), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `${tc.label} F3 @200 global`).toBe(240);
      expect(renderer.critSlashBrightCooldownMs, `${tc.label} F3 @200 crit`).toBe(240);
      expect(renderer.normalBaselineBrightCooldownMs, `${tc.label} F3 @200 normal`).toBe(240);
      expect(renderer.particleBrightCooldownMs, `${tc.label} F3 @200 particle`).toBe(240);
      expect(renderer.muzzleFlashBrightCooldownMs, `${tc.label} F3 @200 muzzle`).toBe(240);

      // Frame 4: +300ms elapsed (@500ms) -> 340ms cooldowns expire completely to 0
      renderer.render(ctx, makeCanvasSnapshot(500), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `${tc.label} F4 @500 global`).toBe(0);
      expect(renderer.critSlashBrightCooldownMs, `${tc.label} F4 @500 crit`).toBe(0);
      expect(renderer.normalBaselineBrightCooldownMs, `${tc.label} F4 @500 normal`).toBe(0);
      expect(renderer.particleBrightCooldownMs, `${tc.label} F4 @500 particle`).toBe(0);
      expect(renderer.muzzleFlashBrightCooldownMs, `${tc.label} F4 @500 muzzle`).toBe(0);

      // Frame 5: @1000ms with fresh burst re-arms cleanly, then @1400ms drains to 0
      spawnAllBrightChannels(pipe, `f5-${tc.label}`);
      renderer.render(ctx, makeCanvasSnapshot(1000), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `${tc.label} F5 @1000 re-armed`).toBe(340);
      renderer.render(ctx, makeCanvasSnapshot(1400), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs, `${tc.label} F6 @1400 drained`).toBe(0);
    }
  });

  it('2B. mid-stream poisoned elapsedMs blocks age-fallback leak without corrupting lastElapsedMs, explicit dtMs + 1e308 never latches, and valid boundary timestamps still advance', () => {
    // 1. Mid-stream poisoned elapsedMs with advancing tracked item/particle ages
    for (const tc of POISONED_TIMESTAMPS) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 12806,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      spawnAllBrightChannels(pipe, `mid-${tc.label}`);

      // Frame 1: valid anchor at 100ms
      renderer.render(ctx, makeCanvasSnapshot(100), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(340);

      // Advance tracked item/particle ageMs by +400ms, then submit poisoned elapsedMs
      pipe.step(400);
      renderer.render(ctx, makeCanvasSnapshot(tc.value), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        renderer.globalBrightCooldownMs,
        `mid-stream ${tc.label}: must fail closed (no age-fallback bypass)`,
      ).toBe(340);
      expect(renderer.critSlashBrightCooldownMs, `mid-stream ${tc.label}: crit`).toBe(340);

      // Next valid frame at 500ms (+400ms from preserved anchor 100ms) drains cleanly to 0
      renderer.render(ctx, makeCanvasSnapshot(500), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        renderer.globalBrightCooldownMs,
        `mid-stream ${tc.label}: preserved anchor 100->500 drains to 0`,
      ).toBe(0);
    }

    // 2. Explicit options.dtMs + poisoned snapshot.elapsedMs on Frame 1 must NOT latch lastElapsedMs
    for (const badElapsed of [1e308, -1e308, 1e20]) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 12807,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      spawnAllBrightChannels(pipe, `dt-${badElapsed}`);

      renderer.render(ctx, makeCanvasSnapshot(badElapsed), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(340);

      // Subsequent frames without explicit dtMs at 100 -> 500 must drain cleanly
      renderer.render(ctx, makeCanvasSnapshot(100), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      renderer.render(ctx, makeCanvasSnapshot(500), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        renderer.globalBrightCooldownMs,
        `explicit dtMs + elapsedMs=${badElapsed} must not poison subsequent elapsedMs progression`,
      ).toBe(0);
    }

    // 3. Valid boundary timestamp near MAX_SAFE_VISUAL_TIME_MS (1e12) still advances cleanly
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 12808,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const ctx = createNoopCanvas2DContext();
      spawnAllBrightChannels(pipe, 'max-safe');

      renderer.render(ctx, makeCanvasSnapshot(MAX_SAFE_VISUAL_TIME_MS - 500), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(340);

      renderer.render(ctx, makeCanvasSnapshot(MAX_SAFE_VISUAL_TIME_MS), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(0);
    }
  });
});
