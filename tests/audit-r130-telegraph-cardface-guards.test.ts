import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  drawChamferedCardOutlineFast,
  drawMiteredPolylineFast,
  drawPolygonOutlineFast,
  drawPolylineFast,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  drawTelegraphCue,
  drawTelegraphCueBatch,
  type TelegraphClipBounds,
  type TelegraphCueSpec,
  type TelegraphGraphicsLike,
  type TelegraphUrgency,
} from '../src/render/telegraphVisuals.ts';

// ============================================================================
// Shared Recording Spies (Telegraph & CardFace, WebGL & Canvas2D)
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

class CardFaceSpyGraphics implements ProceduralGraphicsLike {
  drawCalls = 0;
  fillStyleCalls = 0;
  lineStyleCalls = 0;
  beginPathCalls = 0;
  moveToCalls = 0;
  lineToCalls = 0;
  closePathCalls = 0;
  fillRectCalls = 0;
  fillTriangleCalls = 0;
  fillPathCalls = 0;
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  unsafeLineWidthCalls = 0;
  unsafeCoordCalls = 0;
  recordTris = false;
  readonly tris: Array<readonly [number, number, number, number, number, number]> = [];
  readonly fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  constructor(webgl: boolean) {
    if (webgl) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2): this => {
        this.checkCoords(x0, y0, x1, y1, x2, y2);
        this.fillTriangleCalls += 1;
        this.drawCalls += 1;
        if (this.recordTris) {
          this.tris.push([x0, y0, x1, y1, x2, y2]);
        }
        return this;
      };
    }
  }

  private checkFinite(...vals: readonly number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  private checkCoords(...vals: readonly number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      const v = vals[i]!;
      if (!Number.isFinite(v)) {
        this.nonFiniteArgs += 1;
        this.unsafeCoordCalls += 1;
      } else if (Math.abs(v) > 2e6) {
        this.unsafeCoordCalls += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillStyleCalls += 1;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    if (!Number.isFinite(lineWidth) || lineWidth <= 0 || lineWidth > 1e4) {
      this.unsafeLineWidthCalls += 1;
    }
    this.lineStyleCalls += 1;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.checkCoords(x, y, w, h);
    this.fillRectCalls += 1;
    this.drawCalls += 1;
    return this;
  }

  beginPath(): this {
    this.beginPathCalls += 1;
    return this;
  }

  moveTo(x: number, y: number): this {
    this.checkCoords(x, y);
    this.moveToCalls += 1;
    return this;
  }

  lineTo(x: number, y: number): this {
    this.checkCoords(x, y);
    this.lineToCalls += 1;
    return this;
  }

  closePath(): this {
    this.closePathCalls += 1;
    return this;
  }

  fillPath(): this {
    this.fillPathCalls += 1;
    this.drawCalls += 1;
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.drawCalls += 1;
    return this;
  }
}

function assertExactFloat64ArrayBitwiseEqual(
  actual: Float64Array,
  expected: Float64Array,
  label: string,
): void {
  expect(actual.length, `${label}: length preserved`).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    expect(Object.is(actual[i], expected[i]), `${label}: index ${i} must remain unmodified`).toBe(true);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ============================================================================
// 1. R130-1 [P1]: Off-Highway preClipMaxAbs > 65,536 Orphan Dark Backing Closure
// ============================================================================

describe('R130-1 [P1]: Telegraph off-highway preClipMaxAbs > 65,536 eliminates WebGL orphan #0d1015 dark bars', () => {
  const SEC_8 = 1 / Math.cos(Math.PI / 8);
  const SEC_16 = 1 / Math.cos(Math.PI / 16);
  const highwayBounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS; // minX=50, maxX=490, minY=74, maxY=826
  const ux11 = Math.cos((11 * Math.PI) / 8);
  const uy11 = Math.sin((11 * Math.PI) / 8);
  const ux12 = Math.cos((12 * Math.PI) / 8);
  const uy12 = Math.sin((12 * Math.PI) / 8);

  function makeAreaBlastOuterRingGrazeSpec(
    radius: number,
    halfOuterW: number,
    maxY: number,
    penY: number,
    urgency: TelegraphUrgency = 'standard',
  ): TelegraphCueSpec {
    const cx = 520; // Keeps North cardinal tick at x=520 strictly outside maxX=490
    const rOut = radius + halfOuterW * SEC_16;
    const x11 = cx + ux11 * rOut;
    const x12 = cx + ux12 * rOut;
    const t = (490 - x11) / (x12 - x11);
    const relYAt490 = (uy11 + t * (uy12 - uy11)) * rOut;
    return {
      kind: 'area_blast',
      x: cx,
      y: maxY - penY - relYAt490,
      radius,
      progress: 0.5,
      urgency,
    };
  }

  it('1A. emits 0 orphan #0d1015 dark backing & 0 degenerate fg tris for exact R130-1 repro and off-highway ranged_drop / area_blast / lane_charge grazing cues', () => {
    const urgencies: ReadonlyArray<{ readonly urgency: TelegraphUrgency; readonly halfOuterDrop: number; readonly halfOuterBlast: number }> = [
      { urgency: 'standard', halfOuterDrop: 1.1, halfOuterBlast: 1.2 },
      { urgency: 'critical', halfOuterDrop: 1.2375, halfOuterBlast: 1.35 },
      { urgency: 'boss', halfOuterDrop: 1.375, halfOuterBlast: 1.5 },
    ];

    const rejectCases: Array<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds: TelegraphClipBounds;
    }> = [
      // Exact R130-1 audit repro: y=200_826, preClipMaxAbs ≈ 417_304 > 65_536, maxAbs=826 < 16_384
      {
        label: 'Exact R130-1 repro: ranged_drop y=200_826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 200_826,
          radius: (200_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      // Higher off-highway scales (1e6, 1e7, 4e7)
      {
        label: 'Off-highway ranged_drop y=1_000_826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 1_000_826,
          radius: (1_000_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      {
        label: 'Off-highway ranged_drop y=10_000_826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 10_000_826,
          radius: (10_000_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      {
        label: 'Off-highway ranged_drop y=40_000_826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 40_000_826,
          radius: (40_000_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      // Off-highway area_blast North tick grazing maxY=826 by 2e-5px (preClipMaxAbs > 65_536)
      {
        label: 'Off-highway area_blast North tick y=200_826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'area_blast',
          x: 270,
          y: 200_826,
          radius: 200_000 - 6 + 2e-5,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      // Off-highway area_blast 16-gon outer ring (no ticks in bounds) grazing maxY=10_000 (< 16_384)
      {
        label: 'Off-highway area_blast 16-gon ring r=200_000 grazing maxY=10_000 by 4.7e-4px (sub-F32-ULP)',
        spec: makeAreaBlastOuterRingGrazeSpec(200_000, 1.2, 10_000, 4.7e-4),
        clipBounds: { minX: 50, maxX: 490, minY: 9_500, maxY: 10_000 },
      },
      {
        label: 'Off-highway area_blast 16-gon ring r=1e9 grazing maxY=10_000 by 4.7e-4px (sub-F32-ULP)',
        spec: makeAreaBlastOuterRingGrazeSpec(1_000_000_000, 1.2, 10_000, 4.7e-4),
        clipBounds: { minX: 50, maxX: 490, minY: 9_500, maxY: 10_000 },
      },
      // Off-highway lane_charge rail & end-cap grazing maxY=826 with preClipMaxAbs > 65_536
      {
        label: 'Off-highway lane_charge rail y=825.99998 width=8 length=200_000',
        spec: {
          kind: 'lane_charge',
          x: 270,
          y: 825.99998,
          width: 8,
          length: 200_000,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
      {
        label: 'Off-highway lane_charge end-cap y=826.99998 width=40 length=200_000',
        spec: {
          kind: 'lane_charge',
          x: 270,
          y: 826.99998,
          width: 40,
          length: 200_000,
          progress: 0.5,
        },
        clipBounds: highwayBounds,
      },
    ];

    // Add critical & boss urgency variants for y=200_826
    for (const u of urgencies) {
      if (u.urgency === 'standard') continue;
      rejectCases.push({
        label: `Off-highway ranged_drop (${u.urgency}) y=200_826 grazing maxY=826 by 2e-5px`,
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 200_826,
          radius: (200_000 - u.halfOuterDrop + 2e-5) * SEC_8,
          progress: 0.5,
          urgency: u.urgency,
        },
        clipBounds: highwayBounds,
      });
      rejectCases.push({
        label: `Off-highway area_blast 16-gon ring (${u.urgency}) r=200_000 grazing maxY=10_000 by 4.7e-4px`,
        spec: makeAreaBlastOuterRingGrazeSpec(200_000, u.halfOuterBlast, 10_000, 4.7e-4, u.urgency),
        clipBounds: { minX: 50, maxX: 490, minY: 9_500, maxY: 10_000 },
      });
    }

    // Off-highway lane_charge chevron (preClipMaxAbs > 65_536 & > 1e8) grazing minY=512 by 2e-5px
    for (const chevWidth of [200_000, 1_000_000_000] as const) {
      const laneLength = 50;
      const progress = 0.5;
      const halfW = chevWidth * 0.5;
      const innerHalfW = halfW - 2.4 * 0.5 - 3.2;
      const chevHalfW = Math.min(innerHalfW, Math.max(3.5, halfW * 0.62));
      const chevH = Math.min(laneLength * 0.22, Math.max(4.5, chevHalfW * 0.58));
      const chevronCount = laneLength >= 96 ? 3 : laneLength >= 48 ? 2 : 1;
      const spacing = Math.min(laneLength * 0.19, Math.max(chevH + 5, 18));
      const formationH = chevH + (chevronCount - 1) * spacing;
      const padTop = Math.min(6, laneLength * 0.08);
      const padBot = Math.min(6, laneLength * 0.08);
      const travelSpan = Math.max(0, laneLength - padTop - padBot - formationH);
      const chevFgW = 2.1 + 0.3 * progress;
      const wingLen = Math.hypot(chevHalfW, chevH);
      const vt = (chevFgW * 0.5 * wingLen) / chevHalfW;
      const relHeadBot = padTop + formationH + travelSpan * progress + vt;
      const topY = 512 + 2e-5 - relHeadBot;
      rejectCases.push({
        label: `Off-highway lane_charge chevron (width=${chevWidth}) grazing minY=512 by 2e-5px`,
        spec: {
          kind: 'lane_charge',
          x: 270,
          y: topY,
          width: chevWidth,
          length: laneLength,
          progress,
        },
        clipBounds: { minX: 50, maxX: 490, minY: 512, maxY: 826 },
      });
    }

    for (const tc of rejectCases) {
      for (const passMode of ['both', 'backing', 'foreground'] as const) {
        const wg = new TelegraphWebGLSpy();
        const drawn = drawTelegraphCue(wg, tc.spec, {
          clipBounds: tc.clipBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 0,
          reducedMotion: false,
          passMode,
        });
        const bkF32Pos = wg.triangles.filter(
          (t) => t.color === TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0,
        ).length;
        const fgF32Pos = wg.triangles.filter(
          (t) => t.color !== TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0,
        ).length;

        expect(drawn, `${tc.label} (${passMode}): WebGL returns false`).toBe(false);
        expect(wg.triangles, `${tc.label} (${passMode}): 0 tris emitted`).toHaveLength(0);
        expect(bkF32Pos, `${tc.label} (${passMode}): 0 orphan f32 backing tris`).toBe(0);
        expect(fgF32Pos, `${tc.label} (${passMode}): 0 f32 fg tris`).toBe(0);
        expect(wg.fillStyleCalls, `${tc.label} (${passMode}): 0 fillStyle calls`).toBe(0);
        expect(wg.strokePathCalls).toBe(0);
        expect(wg.nonFiniteArgs).toBe(0);
      }

      const wgBatch = new TelegraphWebGLSpy();
      expect(
        drawTelegraphCueBatch(wgBatch, [tc.spec], 1, tc.clipBounds, true, 1, 0, false),
        `${tc.label}: WebGL batch drawnCount === 0`,
      ).toBe(0);
      expect(wgBatch.triangles, `${tc.label}: WebGL batch 0 tris`).toHaveLength(0);
      expect(wgBatch.fillStyleCalls, `${tc.label}: WebGL batch 0 fillStyle`).toBe(0);

      // Canvas2D preserves exact float64 (backing > 0) === (foreground > 0) parity,
      // and every test case genuinely overlaps in float64 (non-trivial Float32 rejection)
      const c2d = new TelegraphCanvas2DSpy();
      drawTelegraphCue(c2d, tc.spec, {
        clipBounds: tc.clipBounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 0,
        reducedMotion: false,
        passMode: 'both',
      });
      const c2dBk = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length;
      const c2dFg = c2d.polygons.length - c2dBk;
      expect(c2dFg, `${tc.label}: non-trivial float64 overlap`).toBeGreaterThan(0);
      expect(c2dBk > 0, `${tc.label}: Canvas2D exact backing/fg parity`).toBe(c2dFg > 0);
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.nonFiniteArgs).toBe(0);
    }

    // Fast-batch integration check on exact R130-1 repro: 0 tris, 0 legacy segments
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
        {
          kind: 'ranged_drop',
          x: 270,
          y: 200_826,
          radius: (200_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
        {
          clipBounds: highwayBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 0,
          reducedMotion: false,
          passMode: 'both',
        },
      ),
    ).toBe(false);
    const fastStats = getFastWebGLGraphicsBatchStats(fastGfx)!;
    expect(fastStats.triCount).toBe(0);
    expect(fastStats.hasLegacySeg).toBe(false);
    expect(fastStats.legacyCmdCount).toBe(0);
  });

  it('1B. closes ultra-far (> 1e8, including R110 Repro D1 scale and 1e9..1e12) grazing cues to 0 Float32-positive orphan #0d1015 backing (bkF32Pos === 0 when fgF32Pos === 0)', () => {
    const d1Radius = 1.4e8;
    const d1OctOuterR = d1Radius + 1.1 * SEC_8;
    const d1OctExtent = d1OctOuterR * Math.cos(Math.PI / 8);

    const ultraFarCases: ReadonlyArray<{ readonly label: string; readonly spec: TelegraphCueSpec }> = [
      {
        label: 'R110 Repro D1 scale (radius=1.4e8, maxAbs=826)',
        spec: {
          kind: 'ranged_drop',
          x: 490 + d1OctExtent,
          y: 450 + d1OctOuterR * Math.sin(Math.PI / 8),
          radius: d1Radius,
          progress: 0.5,
          incomingAngleRad: 0,
          urgency: 'standard',
        },
      },
      {
        label: 'Ultra-far ranged_drop y=2e8+826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 200_000_826,
          radius: (200_000_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
      },
      {
        label: 'Ultra-far ranged_drop y=1e9+826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 1_000_000_826,
          radius: (1_000_000_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
      },
      {
        label: 'Ultra-far ranged_drop y=1e12+826 grazing maxY=826 by 2e-5px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 1_000_000_000_826,
          radius: (1_000_000_000_000 - 1.1 + 2e-5) * SEC_8,
          progress: 0.5,
        },
      },
    ];

    for (const tc of ultraFarCases) {
      for (const passMode of ['both', 'backing', 'foreground'] as const) {
        const wg = new TelegraphWebGLSpy();
        drawTelegraphCue(wg, tc.spec, {
          clipBounds: highwayBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
          reducedMotion: false,
          passMode,
        });
        const bkF32Pos = wg.triangles.filter(
          (t) => t.color === TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0,
        ).length;
        const fgF32Pos = wg.triangles.filter(
          (t) => t.color !== TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0,
        ).length;
        expect(fgF32Pos, `${tc.label} (${passMode}): fg collapses in Float32`).toBe(0);
        expect(bkF32Pos, `${tc.label} (${passMode}): 0 Float32-positive orphan #0d1015 dark bar`).toBe(0);
        expect(wg.nonFiniteArgs).toBe(0);
        expect(wg.strokePathCalls).toBe(0);
      }

      const wgBatch = new TelegraphWebGLSpy();
      drawTelegraphCueBatch(wgBatch, [tc.spec], 1, highwayBounds, true, 1, 166, false);
      const batchBkF32Pos = wgBatch.triangles.filter(
        (t) => t.color === TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0,
      ).length;
      const batchFgF32Pos = wgBatch.triangles.filter(
        (t) => t.color !== TELEGRAPH_BACKING_HEX && triFloat32Area2(t) > 0,
      ).length;
      expect(batchFgF32Pos).toBe(0);
      expect(batchBkF32Pos, `${tc.label}: batch 0 Float32-positive orphan dark bar`).toBe(0);
    }
  });

  it('1C. preserves visible off-highway cues (> 1 Float32 ULP penetration) with full 2-Pass padded backing and 0 per-frame GC', () => {
    const visibleCases: ReadonlyArray<{ readonly label: string; readonly spec: TelegraphCueSpec }> = [
      {
        label: 'Visible ranged_drop y=200_826 penetrating maxY=826 by 0.1px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 200_826,
          radius: (200_000 - 1.1 + 0.1) * SEC_8,
          progress: 0.5,
        },
      },
      {
        label: 'Visible area_blast y=200_826 penetrating maxY=826 by 0.1px',
        spec: {
          kind: 'area_blast',
          x: 270,
          y: 200_826,
          radius: 200_000 - 6 + 0.1,
          progress: 0.5,
        },
      },
      {
        label: 'Visible ultra-far ranged_drop y=2e8+826 penetrating maxY=826 by 0.1px',
        spec: {
          kind: 'ranged_drop',
          x: 270,
          y: 200_000_826,
          radius: (200_000_000 - 1.1 + 0.1) * SEC_8,
          progress: 0.5,
        },
      },
    ];

    for (const tc of visibleCases) {
      const wg = new TelegraphWebGLSpy();
      expect(
        drawTelegraphCue(wg, tc.spec, {
          clipBounds: highwayBounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
          reducedMotion: false,
          passMode: 'both',
        }),
        `${tc.label}: WebGL draws`,
      ).toBe(true);
      const bk = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX);
      const fg = wg.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX);
      expect(bk.some((t) => triFloat32Area2(t) > 0), `${tc.label}: visible f32 backing`).toBe(true);
      expect(fg.some((t) => triFloat32Area2(t) > 0), `${tc.label}: visible f32 fg`).toBe(true);
      expect(Math.max(...bk.map((t) => t.order))).toBeLessThan(Math.min(...fg.map((t) => t.order)));
    }

    // 60-frame zero-GC verification
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    const concatSpy = vi.spyOn(Array.prototype, 'concat');

    const wgGc = new TelegraphWebGLSpy();
    wgGc.recordGeometry = false;
    const gcBatch: readonly TelegraphCueSpec[] = [
      { kind: 'ranged_drop', x: 270, y: 200_826, radius: (200_000 - 1.1 + 2e-5) * SEC_8, progress: 0.5 },
      { kind: 'area_blast', x: 270, y: 200_826, radius: 200_000 - 6 + 2e-5, progress: 0.5 },
      { kind: 'ranged_drop', x: 270, y: 200_826, radius: (200_000 - 1.1 + 0.1) * SEC_8, progress: 0.5 },
    ];
    for (let f = 0; f < 60; f += 1) {
      expect(drawTelegraphCueBatch(wgGc, gcBatch, gcBatch.length, highwayBounds, true, 1, f * 16.67, false)).toBe(1);
    }
    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
    expect(concatSpy).toHaveBeenCalledTimes(0);
  });
});

// ============================================================================
// 2. R130-5 [P1]: cardFaceVisuals Canvas2D Validation & Non-Mutating Miter Scratch
// ============================================================================

describe('R130-5 [P1]: cardFaceVisuals rejects unsafe widths/vertices on Canvas2D & WebGL and never mutates caller coords', () => {
  const CLIP_BOUNDS: ClipBoundsRect = { minX: 0, maxX: 540, minY: 0, maxY: 960 };

  it('2A. drawPolylineFast & drawPolygonOutlineFast reject NaN/Infinity/out-of-range vertices and unsafe stroke widths (1e308, >1e4) across Canvas2D & WebGL, clipped & unclipped', () => {
    const validPoly = new Float64Array([100, 100, 200, 120, 180, 220, 90, 200]);

    const badCoordArrays: ReadonlyArray<{ readonly label: string; readonly coords: Float64Array }> = [
      { label: 'NaN first x', coords: new Float64Array([Number.NaN, 100, 200, 120, 180, 220]) },
      { label: 'NaN middle y', coords: new Float64Array([100, 100, 200, Number.NaN, 180, 220]) },
      { label: '+Infinity last x', coords: new Float64Array([100, 100, 200, 120, Number.POSITIVE_INFINITY, 220]) },
      { label: '-Infinity last y', coords: new Float64Array([100, 100, 200, 120, 180, Number.NEGATIVE_INFINITY]) },
      { label: '1e308 overflow coord', coords: new Float64Array([100, 100, 1e308, 120, 180, 220]) },
      { label: 'out-of-range > 1e6 coord', coords: new Float64Array([100, 100, 200, 1_000_001, 180, 220]) },
      { label: 'out-of-range < -1e6 coord', coords: new Float64Array([100, 100, -1_000_001, 120, 180, 220]) },
    ];

    const badWidths = [1e308, 1e5, 10_001, Number.POSITIVE_INFINITY, Number.NaN, 0, -2];
    const badColors = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

    for (const webgl of [false, true] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const [bLabel, bounds] of [
        ['unclipped', undefined],
        ['clipped', CLIP_BOUNDS],
      ] as const) {
        // Bad vertices
        for (const tc of badCoordArrays) {
          const spyLine = new CardFaceSpyGraphics(webgl);
          const beforeLine = new Float64Array(tc.coords);
          drawPolylineFast(spyLine, tc.coords, 3, 2, 0xf59e0b, 0.9, bounds);
          expect(spyLine.drawCalls, `drawPolylineFast ${mode} ${bLabel} (${tc.label}): 0 draws`).toBe(0);
          expect(spyLine.lineStyleCalls, `drawPolylineFast ${mode} ${bLabel} (${tc.label}): 0 lineStyle`).toBe(0);
          expect(spyLine.fillStyleCalls, `drawPolylineFast ${mode} ${bLabel} (${tc.label}): 0 fillStyle`).toBe(0);
          expect(spyLine.moveToCalls + spyLine.lineToCalls).toBe(0);
          expect(spyLine.nonFiniteArgs).toBe(0);
          assertExactFloat64ArrayBitwiseEqual(tc.coords, beforeLine, `drawPolylineFast ${tc.label}`);

          const spyPoly = new CardFaceSpyGraphics(webgl);
          const beforePoly = new Float64Array(tc.coords);
          drawPolygonOutlineFast(spyPoly, tc.coords, 3, 2, 0x569bc2, 0.9, bounds);
          expect(spyPoly.drawCalls, `drawPolygonOutlineFast ${mode} ${bLabel} (${tc.label}): 0 draws`).toBe(0);
          expect(spyPoly.lineStyleCalls, `drawPolygonOutlineFast ${mode} ${bLabel} (${tc.label}): 0 lineStyle`).toBe(0);
          expect(spyPoly.fillStyleCalls, `drawPolygonOutlineFast ${mode} ${bLabel} (${tc.label}): 0 fillStyle`).toBe(0);
          expect(spyPoly.moveToCalls + spyPoly.lineToCalls).toBe(0);
          expect(spyPoly.nonFiniteArgs).toBe(0);
          assertExactFloat64ArrayBitwiseEqual(tc.coords, beforePoly, `drawPolygonOutlineFast ${tc.label}`);

          const spyMiter = new CardFaceSpyGraphics(webgl);
          const beforeMiter = new Float64Array(tc.coords);
          drawMiteredPolylineFast(spyMiter, tc.coords, 3, 2, 0x3ec8e8, 0.9, bounds);
          expect(spyMiter.drawCalls, `drawMiteredPolylineFast ${mode} ${bLabel} (${tc.label}): 0 draws`).toBe(0);
          expect(spyMiter.lineStyleCalls).toBe(0);
          expect(spyMiter.fillStyleCalls).toBe(0);
          expect(spyMiter.nonFiniteArgs).toBe(0);
          assertExactFloat64ArrayBitwiseEqual(tc.coords, beforeMiter, `drawMiteredPolylineFast ${tc.label}`);
        }

        // Unsafe widths (including 1e308!)
        for (const badW of badWidths) {
          const spyLine = new CardFaceSpyGraphics(webgl);
          drawPolylineFast(spyLine, validPoly, 4, badW, 0xf59e0b, 0.9, bounds);
          expect(spyLine.drawCalls, `drawPolylineFast ${mode} ${bLabel} width=${badW}: 0 draws`).toBe(0);
          expect(spyLine.lineStyleCalls).toBe(0);
          expect(spyLine.fillStyleCalls).toBe(0);
          expect(spyLine.unsafeLineWidthCalls).toBe(0);

          const spyPoly = new CardFaceSpyGraphics(webgl);
          drawPolygonOutlineFast(spyPoly, validPoly, 4, badW, 0x569bc2, 0.9, bounds);
          expect(spyPoly.drawCalls, `drawPolygonOutlineFast ${mode} ${bLabel} width=${badW}: 0 draws`).toBe(0);
          expect(spyPoly.lineStyleCalls).toBe(0);
          expect(spyPoly.fillStyleCalls).toBe(0);
          expect(spyPoly.unsafeLineWidthCalls).toBe(0);

          const spyMiter = new CardFaceSpyGraphics(webgl);
          drawMiteredPolylineFast(spyMiter, validPoly, 4, badW, 0x3ec8e8, 0.9, bounds);
          expect(spyMiter.drawCalls, `drawMiteredPolylineFast ${mode} ${bLabel} width=${badW}: 0 draws`).toBe(0);
          expect(spyMiter.lineStyleCalls).toBe(0);
          expect(spyMiter.fillStyleCalls).toBe(0);
          expect(spyMiter.unsafeLineWidthCalls).toBe(0);
        }

        // Non-finite color
        for (const badColor of badColors) {
          const spyLine = new CardFaceSpyGraphics(webgl);
          drawPolylineFast(spyLine, validPoly, 4, 2, badColor, 0.9, bounds);
          drawPolygonOutlineFast(spyLine, validPoly, 4, 2, badColor, 0.9, bounds);
          drawMiteredPolylineFast(spyLine, validPoly, 4, 2, badColor, 0.9, bounds);
          expect(spyLine.drawCalls, `badColor=${badColor} ${mode} ${bLabel}: 0 draws`).toBe(0);
          expect(spyLine.lineStyleCalls).toBe(0);
          expect(spyLine.fillStyleCalls).toBe(0);
          expect(spyLine.nonFiniteArgs).toBe(0);
        }
      }
    }
  });

  it('2B. drawChamferedCardOutlineFast rejects 1e308/out-of-range coords, dimensions, widths, and non-finite colors on Canvas2D & WebGL', () => {
    for (const webgl of [false, true] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      const spy = new CardFaceSpyGraphics(webgl);
      drawChamferedCardOutlineFast(spy, 1e308, 40, 1e308, 80, 8, 2, 0xd9b25f, 0.9);
      drawChamferedCardOutlineFast(spy, 40, 40, 120, 80, 8, 1e308, 0xd9b25f, 0.9);
      drawChamferedCardOutlineFast(spy, 40, 40, 120, 80, 8, 10_001, 0xd9b25f, 0.9);
      drawChamferedCardOutlineFast(spy, 1_000_001, 40, 120, 80, 8, 2, 0xd9b25f, 0.9);
      drawChamferedCardOutlineFast(spy, 40, 40, 1_000_001, 80, 8, 2, 0xd9b25f, 0.9);
      drawChamferedCardOutlineFast(spy, 40, 40, 120, 80, 8, 2, Number.NaN, 0.9);
      expect(spy.drawCalls, `drawChamferedCardOutlineFast ${mode} invalid: 0 draws`).toBe(0);
      expect(spy.lineStyleCalls).toBe(0);
      expect(spy.fillStyleCalls).toBe(0);
      expect(spy.nonFiniteArgs).toBe(0);
      expect(spy.unsafeLineWidthCalls).toBe(0);
      expect(spy.unsafeCoordCalls).toBe(0);

      // Positive control
      const spyOk = new CardFaceSpyGraphics(webgl);
      drawChamferedCardOutlineFast(spyOk, 48, 120, 220, 140, 10, 2, 0xd9b25f, 0.95);
      expect(spyOk.drawCalls, `drawChamferedCardOutlineFast ${mode} valid draws`).toBeGreaterThan(0);
      expect(spyOk.nonFiniteArgs).toBe(0);
      if (webgl) {
        expect(spyOk.strokePathCalls).toBe(0);
      }
    }
  });

  it('2C. drawMiteredPolylineFast NEVER mutates caller coords Float64Array on valid duplicate-containing, aborted invalid-vertex, or 256-vertex calls (zero 60Hz GC)', () => {
    // 1. Valid polyline with multiple consecutive duplicates (both WebGL and Canvas2D, clipped and unclipped)
    const dupValid = new Float64Array([
      40, 80,
      40, 80,
      40.0002, 80.0001,
      140, 110,
      140, 110,
      240, 60,
      240, 60,
      320, 150,
    ]);
    const dupValidSnapshot = new Float64Array(dupValid);

    for (const webgl of [true, false] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const [bLabel, bounds] of [
        ['unclipped', undefined],
        ['clipped', CLIP_BOUNDS],
      ] as const) {
        const spy = new CardFaceSpyGraphics(webgl);
        spy.recordTris = webgl;
        drawMiteredPolylineFast(spy, dupValid, 8, 3, 0x3ec8e8, 0.85, bounds);
        expect(spy.drawCalls, `${mode} ${bLabel}: draws valid mitered polyline`).toBeGreaterThan(0);
        expect(spy.nonFiniteArgs).toBe(0);
        if (webgl) {
          expect(spy.strokePathCalls).toBe(0);
          // 4 distinct points => 3 segments => 6 triangles
          expect(spy.fillTriangleCalls, `${mode} ${bLabel}: 3 compacted segments => 6 tris`).toBe(6);
        }
        assertExactFloat64ArrayBitwiseEqual(
          dupValid,
          dupValidSnapshot,
          `drawMiteredPolylineFast valid duplicates (${mode} ${bLabel})`,
        );
      }
    }

    // 2. Aborted call: consecutive duplicates BEFORE an invalid vertex (NaN / Infinity / >1e6)
    const dupThenInvalidCases: ReadonlyArray<{ readonly label: string; readonly arr: Float64Array }> = [
      {
        label: 'dup then NaN',
        arr: new Float64Array([10, 10, 10, 10, 50, 50, 90, 20, Number.NaN, 40]),
      },
      {
        label: 'dup then +Infinity',
        arr: new Float64Array([10, 10, 10, 10, 50, 50, Number.POSITIVE_INFINITY, 20, 90, 40]),
      },
      {
        label: 'dup then >1e6',
        arr: new Float64Array([10, 10, 10, 10, 50, 50, 1_000_001, 20, 90, 40]),
      },
    ];
    for (const tc of dupThenInvalidCases) {
      const snapshot = new Float64Array(tc.arr);
      for (const webgl of [true, false] as const) {
        const spy = new CardFaceSpyGraphics(webgl);
        drawMiteredPolylineFast(spy, tc.arr, 5, 3, 0x3ec8e8, 0.85, CLIP_BOUNDS);
        expect(spy.drawCalls, `${tc.label} webgl=${webgl}: 0 draws`).toBe(0);
        expect(spy.fillStyleCalls).toBe(0);
        expect(spy.lineStyleCalls).toBe(0);
        expect(spy.nonFiniteArgs).toBe(0);
        assertExactFloat64ArrayBitwiseEqual(tc.arr, snapshot, `${tc.label} webgl=${webgl}`);
      }
    }

    // 3. Max-cap 256-vertex polyline with embedded duplicates
    const maxCapCoords = new Float64Array(256 * 2);
    for (let i = 0; i < 256; i += 1) {
      const k = i % 3 === 1 ? i - 1 : i; // embed consecutive duplicates
      const a = (k / 256) * Math.PI * 2;
      maxCapCoords[i * 2] = 270 + Math.cos(a) * 140;
      maxCapCoords[i * 2 + 1] = 480 + Math.sin(a) * 140;
    }
    const maxCapSnapshot = new Float64Array(maxCapCoords);
    const spyMax = new CardFaceSpyGraphics(true);
    drawMiteredPolylineFast(spyMax, maxCapCoords, 256, 2.5, 0x3ec8e8, 0.9, CLIP_BOUNDS);
    expect(spyMax.drawCalls).toBeGreaterThan(0);
    expect(spyMax.strokePathCalls).toBe(0);
    expect(spyMax.nonFiniteArgs).toBe(0);
    assertExactFloat64ArrayBitwiseEqual(maxCapCoords, maxCapSnapshot, '256-vertex max-cap');

    // 4. 60-frame zero-GC verification + zero cross-call scratch bleed
    const spyRef = new CardFaceSpyGraphics(true);
    spyRef.recordTris = true;
    drawMiteredPolylineFast(spyRef, dupValid, 8, 3, 0x3ec8e8, 0.85, CLIP_BOUNDS);

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');

    const otherLine = new Float64Array([10, 20, 10, 20, 300, 500, 400, 520]);
    const spyLoop = new CardFaceSpyGraphics(true);
    for (let f = 0; f < 60; f += 1) {
      drawMiteredPolylineFast(spyLoop, otherLine, 4, 2, 0xf59e0b, 0.9, CLIP_BOUNDS);
      drawMiteredPolylineFast(spyLoop, dupValid, 8, 3, 0x3ec8e8, 0.85, CLIP_BOUNDS);
    }
    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);

    const spyAfter = new CardFaceSpyGraphics(true);
    spyAfter.recordTris = true;
    drawMiteredPolylineFast(spyAfter, dupValid, 8, 3, 0x3ec8e8, 0.85, CLIP_BOUNDS);
    expect(spyAfter.tris).toEqual(spyRef.tris);
    assertExactFloat64ArrayBitwiseEqual(dupValid, dupValidSnapshot, 'after 60-frame loop');
  });

  it('2D. positive controls: valid polylines & polygon outlines still render identically on WebGL (0 strokePath) and Canvas2D (unclipped & clipped)', () => {
    const validPoly = new Float64Array([80, 120, 220, 140, 260, 280, 100, 300]);
    const snapshot = new Float64Array(validPoly);

    for (const webgl of [false, true] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const [bLabel, bounds] of [
        ['unclipped', undefined],
        ['clipped', CLIP_BOUNDS],
      ] as const) {
        const spyLine = new CardFaceSpyGraphics(webgl);
        drawPolylineFast(spyLine, validPoly, 4, 2.5, 0xf59e0b, 0.9, bounds);
        expect(spyLine.drawCalls, `drawPolylineFast ${mode} ${bLabel}`).toBeGreaterThan(0);
        expect(spyLine.nonFiniteArgs).toBe(0);
        if (webgl) expect(spyLine.strokePathCalls).toBe(0);
        else expect(spyLine.strokePathCalls).toBeGreaterThan(0);

        const spyPoly = new CardFaceSpyGraphics(webgl);
        drawPolygonOutlineFast(spyPoly, validPoly, 4, 2.5, 0x569bc2, 0.9, bounds);
        expect(spyPoly.drawCalls, `drawPolygonOutlineFast ${mode} ${bLabel}`).toBeGreaterThan(0);
        expect(spyPoly.nonFiniteArgs).toBe(0);
        if (webgl) expect(spyPoly.strokePathCalls).toBe(0);
        else expect(spyPoly.strokePathCalls).toBeGreaterThan(0);
      }
    }
    assertExactFloat64ArrayBitwiseEqual(validPoly, snapshot, 'positive controls');
  });
});
