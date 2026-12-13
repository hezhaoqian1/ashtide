import { afterEach, describe, expect, it, vi } from 'vitest';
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

// ---------------------------------------------------------------------------
// Telegraph WebGL & Canvas2D Recording Graphics Helpers
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedPoly {
  readonly order: number;
  readonly points: readonly (readonly [number, number])[];
  readonly color: number;
  readonly alpha: number;
}

class WebGLRecordingGraphics implements TelegraphGraphicsLike {
  fillColor = 0xffffff;
  fillAlpha = 1;
  orderSeq = 0;
  triangles: RecordedTri[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  recordGeometry = true;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    if (this.recordGeometry) {
      this.triangles.push({
        order: this.orderSeq++,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
    } else {
      this.orderSeq += 1;
    }
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class Canvas2DRecordingGraphics implements TelegraphGraphicsLike {
  fillColor = 0xffffff;
  fillAlpha = 1;
  orderSeq = 0;
  polygons: RecordedPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  recordGeometry = true;
  private currentPts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }

  beginPath(): this {
    if (this.recordGeometry) {
      this.currentPts = [];
    }
    return this;
  }

  moveTo(x: number, y: number): this {
    if (this.recordGeometry) {
      this.currentPts.push([x, y]);
    }
    return this;
  }

  lineTo(x: number, y: number): this {
    if (this.recordGeometry) {
      this.currentPts.push([x, y]);
    }
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    if (this.recordGeometry) {
      this.polygons.push({
        order: this.orderSeq++,
        points: this.currentPts,
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
    } else {
      this.orderSeq += 1;
    }
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

function assertAllWebGLTrisInBounds(
  tris: readonly RecordedTri[],
  bounds: TelegraphClipBounds,
  label: string,
): void {
  for (const t of tris) {
    for (const x of [t.x0, t.x1, t.x2]) {
      expect(Number.isFinite(x), `${label}: finite x`).toBe(true);
      expect(x, `${label}: x >= minX`).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
      expect(x, `${label}: x <= maxX`).toBeLessThanOrEqual(bounds.maxX + 1e-6);
    }
    for (const y of [t.y0, t.y1, t.y2]) {
      expect(Number.isFinite(y), `${label}: finite y`).toBe(true);
      expect(y, `${label}: y >= minY`).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
      expect(y, `${label}: y <= maxY`).toBeLessThanOrEqual(bounds.maxY + 1e-6);
    }
  }
}

function assertAllCanvas2DPolysInBounds(
  polys: readonly RecordedPoly[],
  bounds: TelegraphClipBounds,
  label: string,
): void {
  for (const p of polys) {
    expect(p.points.length, `${label}: poly >= 3 verts`).toBeGreaterThanOrEqual(3);
    for (const [x, y] of p.points) {
      expect(Number.isFinite(x), `${label}: finite x`).toBe(true);
      expect(Number.isFinite(y), `${label}: finite y`).toBe(true);
      expect(x, `${label}: x >= minX`).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
      expect(x, `${label}: x <= maxX`).toBeLessThanOrEqual(bounds.maxX + 1e-6);
      expect(y, `${label}: y >= minY`).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
      expect(y, `${label}: y <= maxY`).toBeLessThanOrEqual(bounds.maxY + 1e-6);
    }
  }
}

function assertZeroOrphanTelegraphCue(
  spec: TelegraphCueSpec,
  bounds: TelegraphClipBounds,
  label: string,
): void {
  const wg = new WebGLRecordingGraphics();
  const c2d = new Canvas2DRecordingGraphics();
  const opts = {
    clipBounds: bounds,
    flashVisible: true,
    flashIntensity: 1,
    timeMs: 166,
  } as const;

  const wgDrawn = drawTelegraphCue(wg, spec, opts);
  const c2dDrawn = drawTelegraphCue(c2d, spec, opts);

  expect(wgDrawn, `${label} WebGL return`).toBe(false);
  expect(c2dDrawn, `${label} Canvas2D return`).toBe(false);
  expect(wg.triangles, `${label} WebGL 0 orphan #0d1015 tris`).toHaveLength(0);
  expect(wg.fillStyleCalls, `${label} WebGL 0 fillStyle calls`).toBe(0);
  expect(wg.strokePathCalls, `${label} WebGL 0 strokePath calls`).toBe(0);
  expect(c2d.polygons, `${label} Canvas2D 0 orphan #0d1015 polys`).toHaveLength(0);
  expect(c2d.fillStyleCalls, `${label} Canvas2D 0 fillStyle calls`).toBe(0);
  expect(c2d.strokePathCalls, `${label} Canvas2D 0 strokePath calls`).toBe(0);
}

function assertTwoPassVisibleTelegraphCue(
  spec: TelegraphCueSpec,
  bounds: TelegraphClipBounds,
  label: string,
): void {
  const wg = new WebGLRecordingGraphics();
  const c2d = new Canvas2DRecordingGraphics();
  const opts = {
    clipBounds: bounds,
    flashVisible: true,
    flashIntensity: 1,
    timeMs: 166,
  } as const;

  expect(drawTelegraphCue(wg, spec, opts), `${label} WebGL drawn`).toBe(true);
  expect(drawTelegraphCue(c2d, spec, opts), `${label} Canvas2D drawn`).toBe(true);
  expect(wg.strokePathCalls).toBe(0);
  expect(c2d.strokePathCalls).toBe(0);

  const wgBk = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX);
  const wgFg = wg.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX);
  expect(wgBk.length, `${label} WebGL backing tris > 0`).toBeGreaterThan(0);
  expect(wgFg.length, `${label} WebGL foreground tris > 0`).toBeGreaterThan(0);
  expect(Math.max(...wgBk.map((t) => t.order)), `${label} WebGL Pass-1 before Pass-2`).toBeLessThan(
    Math.min(...wgFg.map((t) => t.order)),
  );
  assertAllWebGLTrisInBounds(wg.triangles, bounds, `${label} WebGL`);

  const c2dBk = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX);
  const c2dFg = c2d.polygons.filter((p) => p.color !== TELEGRAPH_BACKING_HEX);
  expect(c2dBk.length, `${label} Canvas2D backing polys > 0`).toBeGreaterThan(0);
  expect(c2dFg.length, `${label} Canvas2D foreground polys > 0`).toBeGreaterThan(0);
  expect(
    Math.max(...c2dBk.map((p) => p.order)),
    `${label} Canvas2D Pass-1 before Pass-2`,
  ).toBeLessThan(Math.min(...c2dFg.map((p) => p.order)));
  assertAllCanvas2DPolysInBounds(c2d.polygons, bounds, `${label} Canvas2D`);
}

function assertExactBackingForegroundParity(
  spec: TelegraphCueSpec,
  bounds: TelegraphClipBounds,
  label: string,
): void {
  const wg = new WebGLRecordingGraphics();
  const c2d = new Canvas2DRecordingGraphics();
  const opts = {
    clipBounds: bounds,
    flashVisible: true,
    flashIntensity: 1,
    timeMs: 166,
  } as const;

  const wgDrawn = drawTelegraphCue(wg, spec, opts);
  const c2dDrawn = drawTelegraphCue(c2d, spec, opts);

  const wgBkCount = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).length;
  const wgFgCount = wg.triangles.length - wgBkCount;
  const c2dBkCount = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length;
  const c2dFgCount = c2d.polygons.length - c2dBkCount;

  expect(
    wgBkCount > 0,
    `${label} WebGL zero orphan backing / zero unbacked fg (bk=${wgBkCount}, fg=${wgFgCount})`,
  ).toBe(wgFgCount > 0);
  expect(
    c2dBkCount > 0,
    `${label} Canvas2D zero orphan backing / zero unbacked fg (bk=${c2dBkCount}, fg=${c2dFgCount})`,
  ).toBe(c2dFgCount > 0);
  expect(wgDrawn, `${label} WebGL return parity`).toBe(wgFgCount > 0);
  expect(c2dDrawn, `${label} Canvas2D return parity`).toBe(c2dFgCount > 0);

  if (wgFgCount === 0) {
    expect(wg.fillStyleCalls, `${label} WebGL 0 fillStyle when culled`).toBe(0);
    expect(c2d.fillStyleCalls, `${label} Canvas2D 0 fillStyle when culled`).toBe(0);
  }
}

// ===========================================================================
// 1. [R110-P1-2a] Corner-Clipped ranged_drop Zero Orphan Dark Backing
// ===========================================================================

describe('R110-P1-2a: ranged_drop corner-clip exact shaft & barb pre-cull eliminates orphan #0d1015 slivers', () => {
  const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS; // minX=50, maxX=490, minY=74, maxY=826

  it('emits ZERO orphan #0d1015 backing ops for audit repro & all 4 symmetric shaft/barb corner-clip misses while preserving truly overlapping shafts & barbs', () => {
    const cornerMissCases: ReadonlyArray<{ readonly label: string; readonly spec: TelegraphCueSpec }> =
      [
        // Exact R110-P1-2a audit repro (top-left corner (50, 74): shaft centerline x+y=122 is 1.414px > fgHalfW=1.05px)
        {
          label: 'top-left shaft corner miss (x=20, y=102, -pi/4)',
          spec: {
            kind: 'ranged_drop',
            x: 20,
            y: 102,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: -Math.PI / 4,
          },
        },
        // Symmetric top-right corner (490, 74)
        {
          label: 'top-right shaft corner miss (x=520, y=102, -3pi/4)',
          spec: {
            kind: 'ranged_drop',
            x: 520,
            y: 102,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: (-3 * Math.PI) / 4,
          },
        },
        // Symmetric bottom-left corner (50, 826)
        {
          label: 'bottom-left shaft corner miss (x=20, y=798, +pi/4)',
          spec: {
            kind: 'ranged_drop',
            x: 20,
            y: 798,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: Math.PI / 4,
          },
        },
        // Symmetric bottom-right corner (490, 826)
        {
          label: 'bottom-right shaft corner miss (x=520, y=798, +3pi/4)',
          spec: {
            kind: 'ranged_drop',
            x: 520,
            y: 798,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: (3 * Math.PI) / 4,
          },
        },
        // Rotated +32 deg barb-only corner miss (AABB [..50.42]x[..74.44] overlaps (50,74), butt-cap line x+y=123.52 < 124, backing endPad reaches (50.60,74.62))
        {
          label: 'top-left +32deg barb corner miss (x=16.6, y=62.2, +13 deg)',
          spec: {
            kind: 'ranged_drop',
            x: 16.6,
            y: 62.2,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: (13 * Math.PI) / 180,
          },
        },
        // Symmetric top-right -32 deg barb-only corner miss
        {
          label: 'top-right -32deg barb corner miss (x=523.4, y=62.2, +167 deg)',
          spec: {
            kind: 'ranged_drop',
            x: 523.4,
            y: 62.2,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: (167 * Math.PI) / 180,
          },
        },
      ];

    for (const tc of cornerMissCases) {
      assertZeroOrphanTelegraphCue(tc.spec, bounds, tc.label);
    }

    // Batch check across all 6 corner-miss cues: 0 emitted, 0 tris, 0 fillStyle calls
    const wgBatch = new WebGLRecordingGraphics();
    const c2dBatch = new Canvas2DRecordingGraphics();
    const specs = cornerMissCases.map((tc) => tc.spec);
    expect(drawTelegraphCueBatch(wgBatch, specs, specs.length, bounds, true, 1, 166, false)).toBe(0);
    expect(drawTelegraphCueBatch(c2dBatch, specs, specs.length, bounds, true, 1, 166, false)).toBe(0);
    expect(wgBatch.triangles).toHaveLength(0);
    expect(wgBatch.fillStyleCalls).toBe(0);
    expect(c2dBatch.polygons).toHaveLength(0);
    expect(c2dBatch.fillStyleCalls).toBe(0);

    // Positive controls: truly overlapping corner shaft, corner barb & octagon MUST emit full 2-Pass
    const positiveCases: ReadonlyArray<{ readonly label: string; readonly spec: TelegraphCueSpec }> =
      [
        {
          label: 'top-left shaft truly overlapping corner (x=21.2, y=102, -pi/4)',
          spec: {
            kind: 'ranged_drop',
            x: 21.2,
            y: 102,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: -Math.PI / 4,
          },
        },
        {
          label: 'bottom-right shaft truly overlapping corner (x=518.8, y=798, +3pi/4)',
          spec: {
            kind: 'ranged_drop',
            x: 518.8,
            y: 798,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: (3 * Math.PI) / 4,
          },
        },
        {
          label: 'top-left +32deg barb truly overlapping corner (x=17.6, y=62.2, +13 deg)',
          spec: {
            kind: 'ranged_drop',
            x: 17.6,
            y: 62.2,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: (13 * Math.PI) / 180,
          },
        },
        {
          label: 'top-left octagon chamfer truly overlapping corner',
          spec: {
            kind: 'ranged_drop',
            x: 31,
            y: 55,
            radius: 30,
            progress: 0.5,
            incomingAngleRad: -Math.PI / 2,
          },
        },
      ];

    for (const tc of positiveCases) {
      assertTwoPassVisibleTelegraphCue(tc.spec, bounds, tc.label);
    }
  });

  it('maintains exact (backing > 0) === (foreground > 0) parity across a dense deterministic corner-grazing sweep of angles, positions & urgencies', () => {
    const urgencies: readonly TelegraphUrgency[] = ['standard', 'critical', 'boss'];
    const angles = [
      -Math.PI / 4,
      (-3 * Math.PI) / 4,
      Math.PI / 4,
      (3 * Math.PI) / 4,
      (77 * Math.PI) / 180,
      (-13 * Math.PI) / 180,
      (167 * Math.PI) / 180,
    ];
    for (const urgency of urgencies) {
      for (const angle of angles) {
        for (let dx = -3; dx <= 3; dx += 0.75) {
          assertExactBackingForegroundParity(
            {
              kind: 'ranged_drop',
              x: 20 + dx,
              y: 102,
              radius: 30,
              progress: 0.5,
              incomingAngleRad: angle,
              urgency,
            },
            bounds,
            `ranged_drop sweep u=${urgency} a=${angle.toFixed(2)} dx=${dx}`,
          );
        }
      }
    }
  });

  it('preserves exact float64 parity in ranged_drop outer octagon & barb pre-cull against trig-table, chamfer & ULP rounding overshoot (Repro D1, D2, D3)', () => {
    // Repro D1 (Outer octagon trig-table 1-ULP overshoot):
    // At radius = 1.4e8, Math.cos(Math.PI / 8 + 4 * (2 * Math.PI / 8)) in UNIT_OCTAGON_8 differs by 1 ULP
    // from -Math.cos(Math.PI / 8), pushing the left outer vertex strictly past maxX = 490 into clipBounds
    // while the analytical `dx < octExtent` pre-filter rejected dx === octExtent and falsely culled the cue.
    const d1Radius = 1.4e8;
    const d1OctOuterR = d1Radius + 1.1 * (1 / Math.cos(Math.PI / 8));
    const d1OctExtent = d1OctOuterR * Math.cos(Math.PI / 8);
    const reproD1Spec: TelegraphCueSpec = {
      kind: 'ranged_drop',
      x: 490 + d1OctExtent,
      y: 450 + d1OctOuterR * Math.sin(Math.PI / 8),
      radius: d1Radius,
      progress: 0.5,
      incomingAngleRad: 0,
      urgency: 'standard',
    };
    assertTwoPassVisibleTelegraphCue(
      reproD1Spec,
      bounds,
      'Repro D1 float64 ranged_drop trig-table 1-ULP overshoot',
    );
    const wgBatchD1 = new WebGLRecordingGraphics();
    const c2dBatchD1 = new Canvas2DRecordingGraphics();
    expect(drawTelegraphCueBatch(wgBatchD1, [reproD1Spec], 1, bounds, true, 1, 166, false)).toBe(1);
    expect(drawTelegraphCueBatch(c2dBatchD1, [reproD1Spec], 1, bounds, true, 1, 166, false)).toBe(1);
    expect(wgBatchD1.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(wgBatchD1.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(c2dBatchD1.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(c2dBatchD1.polygons.filter((p) => p.color !== TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);

    // Repro D2 (Outer octagon chamfer vertex rounding overshoot):
    // At y = 72057594037927952 (2**56 + 16, ULP = 16), cy + uy * octOuterR rounds down onto the clip edge
    // so the outer octagon chamfer quad overlaps clipBounds with positive area, whereas the analytical
    // `dx + dy < octChamfer` pre-filter rejected it due to float64 rounding mismatch.
    const reproD2Spec: TelegraphCueSpec = {
      kind: 'ranged_drop',
      x: 270,
      y: 72057594037927952,
      radius: 20.6,
      progress: 0.5,
      incomingAngleRad: Math.PI / 2,
      urgency: 'standard',
    };
    const reproD2Bounds: TelegraphClipBounds = {
      minX: 240,
      maxX: 257,
      minY: 72057594037927904,
      maxY: 72057594037927936,
    };
    assertTwoPassVisibleTelegraphCue(
      reproD2Spec,
      reproD2Bounds,
      'Repro D2 float64 ranged_drop chamfer vertex rounding overshoot',
    );
    const wgBatchD2 = new WebGLRecordingGraphics();
    const c2dBatchD2 = new Canvas2DRecordingGraphics();
    expect(drawTelegraphCueBatch(wgBatchD2, [reproD2Spec], 1, reproD2Bounds, true, 1, 166, false)).toBe(1);
    expect(drawTelegraphCueBatch(c2dBatchD2, [reproD2Spec], 1, reproD2Bounds, true, 1, 166, false)).toBe(1);
    expect(wgBatchD2.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(wgBatchD2.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(c2dBatchD2.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(c2dBatchD2.polygons.filter((p) => p.color !== TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);

    // Repro D3 (Barb float64 ULP-rounding overshoot past MIN_SEGMENT_LEN_PX):
    // At x = 2**39 (ULP = 2**-13 ≈ 1.22e-4 > 1e-4), y = 2**56, radius = 0.000277, barbLen = 9.972e-5 <= 1e-4,
    // yet tipX + b2x * barbLen rounds up by 1 ULP so the actual barb segment length exceeds MIN_SEGMENT_LEN_PX
    // and emits visible Pass-1/Pass-2 barb geometry (never falsely culled by barbLen > MIN_SEGMENT_LEN_PX).
    const d3X = 549755813888; // 2**39
    const d3Y = 72057594037927936; // 2**56
    const reproD3Spec: TelegraphCueSpec = {
      kind: 'ranged_drop',
      x: d3X,
      y: d3Y,
      radius: 0.000277,
      progress: 0.5,
      incomingAngleRad: Math.PI / 2 - 0.25,
      urgency: 'standard',
    };
    const reproD3Bounds: TelegraphClipBounds = {
      minX: d3X - 10,
      maxX: d3X + 10,
      minY: d3Y - 16,
      maxY: d3Y + 16,
    };
    assertTwoPassVisibleTelegraphCue(
      reproD3Spec,
      reproD3Bounds,
      'Repro D3 float64 ranged_drop barb ULP rounding overshoot',
    );
    const wgBatchD3 = new WebGLRecordingGraphics();
    const c2dBatchD3 = new Canvas2DRecordingGraphics();
    expect(drawTelegraphCueBatch(wgBatchD3, [reproD3Spec], 1, reproD3Bounds, true, 1, 166, false)).toBe(1);
    expect(drawTelegraphCueBatch(c2dBatchD3, [reproD3Spec], 1, reproD3Bounds, true, 1, 166, false)).toBe(1);
    expect(wgBatchD3.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(wgBatchD3.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(c2dBatchD3.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
    expect(c2dBatchD3.polygons.filter((p) => p.color !== TELEGRAPH_BACKING_HEX).length).toBeGreaterThan(0);
  });
});

// ===========================================================================
// 2. [R110-P1-2b] Corner-Clipped lane_charge Zero Orphan Dark Backing
// ===========================================================================

describe('R110-P1-2b: lane_charge per-primitive pre-cull eliminates orphan #0d1015 corner slivers', () => {
  const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS; // minX=50, maxX=490, minY=74, maxY=826

  it('emits ZERO orphan #0d1015 backing ops for audit repro & all 4 symmetric corner-clip misses while preserving truly overlapping rails, caps, and chevrons', () => {
    const cornerMissCases: ReadonlyArray<{ readonly label: string; readonly spec: TelegraphCueSpec }> =
      [
        // Exact R110-P1-2b audit repro (bottom-left (50, 826): rails start at y=826.5 > 826, top-right cap ends at x=50 <= 50)
        {
          label: 'bottom-left corner miss (x=20, y=826.5)',
          spec: {
            kind: 'lane_charge',
            x: 20,
            y: 826.5,
            width: 60,
            length: 100,
            progress: 0.5,
          },
        },
        // Symmetric bottom-right (490, 826): rails start at y=826.5 > 826, top-left cap starts at x=490 >= 490
        {
          label: 'bottom-right corner miss (x=520, y=826.5)',
          spec: {
            kind: 'lane_charge',
            x: 520,
            y: 826.5,
            width: 60,
            length: 100,
            progress: 0.5,
          },
        },
        // Symmetric top-left (50, 74): rails end at botY=73.5 < 74, bottom-right cap ends at x=50 <= 50
        {
          label: 'top-left corner miss (x=20, y=-26.5)',
          spec: {
            kind: 'lane_charge',
            x: 20,
            y: -26.5,
            width: 60,
            length: 100,
            progress: 0.5,
          },
        },
        // Symmetric top-right (490, 74): rails end at botY=73.5 < 74, bottom-left cap starts at x=490 >= 490
        {
          label: 'top-right corner miss (x=520, y=-26.5)',
          spec: {
            kind: 'lane_charge',
            x: 520,
            y: -26.5,
            width: 60,
            length: 100,
            progress: 0.5,
          },
        },
      ];

    for (const tc of cornerMissCases) {
      assertZeroOrphanTelegraphCue(tc.spec, bounds, tc.label);
    }

    // Center cap-gap edge miss: clipBounds sits strictly between left cap [220..232] and right cap [308..320] above topY=826.5
    assertZeroOrphanTelegraphCue(
      { kind: 'lane_charge', x: 270, y: 826.5, width: 100, length: 100, progress: 0.5 },
      { minX: 250, maxX: 290, minY: 74, maxY: 826 },
      'cap-gap edge miss',
    );

    // Chevron-wing corner graze: clip window sits inside chevron AABB [239..301]x[312.7..333.3] below fg wing (<=321.67) but inside backing wing (<=323.06)
    assertZeroOrphanTelegraphCue(
      { kind: 'lane_charge', x: 270, y: 200, width: 100, length: 200, progress: 0.5 },
      { minX: 242, maxX: 250, minY: 322.2, maxY: 332 },
      'chevron-wing corner graze miss',
    );

    // Batch check across all 4 corner-miss cues
    const wgBatch = new WebGLRecordingGraphics();
    const c2dBatch = new Canvas2DRecordingGraphics();
    const specs = cornerMissCases.map((tc) => tc.spec);
    expect(drawTelegraphCueBatch(wgBatch, specs, specs.length, bounds, true, 1, 166, false)).toBe(0);
    expect(drawTelegraphCueBatch(c2dBatch, specs, specs.length, bounds, true, 1, 166, false)).toBe(0);
    expect(wgBatch.triangles).toHaveLength(0);
    expect(wgBatch.fillStyleCalls).toBe(0);
    expect(c2dBatch.polygons).toHaveLength(0);
    expect(c2dBatch.fillStyleCalls).toBe(0);

    // Positive controls: truly overlapping rail, cap, and chevron MUST emit full 2-Pass
    const positiveCases: ReadonlyArray<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds?: TelegraphClipBounds;
    }> = [
      {
        label: 'truly overlapping right rail (x=20, y=824.5)',
        spec: { kind: 'lane_charge', x: 20, y: 824.5, width: 60, length: 100, progress: 0.5 },
      },
      {
        label: 'truly overlapping top-right cap (x=21.5, y=826.5)',
        spec: { kind: 'lane_charge', x: 21.5, y: 826.5, width: 60, length: 100, progress: 0.5 },
      },
      {
        label: 'truly overlapping chevron-only interior window',
        spec: { kind: 'lane_charge', x: 270, y: 200, width: 100, length: 200, progress: 0.5 },
        clipBounds: { minX: 250, maxX: 290, minY: 220, maxY: 380 },
      },
    ];

    for (const tc of positiveCases) {
      assertTwoPassVisibleTelegraphCue(tc.spec, tc.clipBounds ?? bounds, tc.label);
    }
  });

  it('maintains exact (backing > 0) === (foreground > 0) parity across a deterministic corner-grazing sweep of positions, widths & urgencies', () => {
    const urgencies: readonly TelegraphUrgency[] = ['standard', 'critical', 'boss'];
    for (const urgency of urgencies) {
      for (let dx = -2; dx <= 2; dx += 0.5) {
        for (let dy = -2; dy <= 2; dy += 0.5) {
          assertExactBackingForegroundParity(
            {
              kind: 'lane_charge',
              x: 20 + dx,
              y: 826.5 + dy,
              width: 60,
              length: 100,
              progress: 0.5,
              urgency,
            },
            bounds,
            `lane_charge sweep u=${urgency} dx=${dx} dy=${dy}`,
          );
        }
      }
    }
  });

  it('preserves exact float64 parity in lane_charge chevron dy/vt & hasRails pre-cull at extreme coordinates (Repro A, B, C)', () => {
    // Repro A (False positive orphan backing): at y = 2**55 - 4, tipY - chevH rounds so dy = 4 < chevH = 4.5,
    // causing actual vt (1.981 < 2 = half-ULP below 2**55) to collapse wing/tip quads to zero area in Pass-2
    // fillChevronBatched (0 foreground ops); hoisted-vt pre-cull previously emitted orphan #0d1015 backing.
    const reproASpec: TelegraphCueSpec = {
      kind: 'lane_charge',
      x: 270,
      y: 36028797018963964, // 2**55 - 4
      width: 13.8,
      length: 22,
      progress: 0,
      urgency: 'standard',
    };
    const reproABounds: TelegraphClipBounds = {
      minX: 268,
      maxX: 272,
      minY: 36028797018963956,
      maxY: 36028797018963968,
    };
    assertZeroOrphanTelegraphCue(reproASpec, reproABounds, 'Repro A float64 chevron zero orphan backing');

    const wgBatchA = new WebGLRecordingGraphics();
    const c2dBatchA = new Canvas2DRecordingGraphics();
    expect(drawTelegraphCueBatch(wgBatchA, [reproASpec], 1, reproABounds, true, 1, 166, false)).toBe(0);
    expect(drawTelegraphCueBatch(c2dBatchA, [reproASpec], 1, reproABounds, true, 1, 166, false)).toBe(0);
    expect(wgBatchA.triangles).toHaveLength(0);
    expect(wgBatchA.fillStyleCalls).toBe(0);
    expect(c2dBatchA.polygons).toHaveLength(0);
    expect(c2dBatchA.fillStyleCalls).toBe(0);

    // Repro B (False negative visible chevron): at y = 2**55 (ULP=8), width = 14.4 with boss urgency
    // (railFgW = 3.0 -> innerHalfW = 2.5 >= 2.5 enables chevrons) inflates dy = tipY - wingY = 8 > chevH = 4.5,
    // expanding actual vt (4.275 > 4 = half-ULP at 2**55) so tBot = 2**55 + 16 > minY = 2**55 + 8 while hoisted vt
    // (2.625 < 4) rounded chevMaxY down to minY and falsely culled the visible foreground chevron.
    const reproBSpec: TelegraphCueSpec = {
      kind: 'lane_charge',
      x: 270,
      y: 36028797018963968, // 2**55
      width: 14.4,
      length: 22,
      progress: 0,
      urgency: 'boss',
    };
    const reproBBounds: TelegraphClipBounds = {
      minX: 268,
      maxX: 272,
      minY: 36028797018963976,
      maxY: 36028797018963992,
    };
    assertTwoPassVisibleTelegraphCue(
      reproBSpec,
      reproBBounds,
      'Repro B float64 chevron per-chevron dy/vt visible',
    );
    const wgBatchB = new WebGLRecordingGraphics();
    const c2dBatchB = new Canvas2DRecordingGraphics();
    expect(drawTelegraphCueBatch(wgBatchB, [reproBSpec], 1, reproBBounds, true, 1, 166, false)).toBe(1);
    expect(drawTelegraphCueBatch(c2dBatchB, [reproBSpec], 1, reproBBounds, true, 1, 166, false)).toBe(1);
    // Also verify width = 13.8 with boss urgency (innerHalfW = 2.2 < 2.5 -> chevrons disabled) stays zero-orphan parity
    assertExactBackingForegroundParity(
      { ...reproBSpec, width: 13.8 },
      reproBBounds,
      'Repro B sub-threshold boss width=13.8 parity',
    );

    // Repro B2 (Chevron vt ULP inflation strictly past botY): at y = 2**55, progress = 0.99, boss urgency,
    // botY = 2**55 + 24, hoisted vt (2.93 < 4) rounds chevMaxY down to 2**55 + 24 === minY while actual
    // dy = 8 expands vt (4.77 > 4) so tBot rounds up to 2**55 + 32 inside clipBounds.
    const reproB2Spec: TelegraphCueSpec = {
      kind: 'lane_charge',
      x: 270,
      y: 36028797018963968, // 2**55
      width: 14.4,
      length: 22,
      progress: 0.99,
      urgency: 'boss',
    };
    const reproB2Bounds: TelegraphClipBounds = {
      minX: 268,
      maxX: 272,
      minY: 36028797018963992,
      maxY: 36028797018964008,
    };
    assertTwoPassVisibleTelegraphCue(
      reproB2Spec,
      reproB2Bounds,
      'Repro B2 float64 chevron vt ULP inflation past botY',
    );
    const wgBatchB2 = new WebGLRecordingGraphics();
    const c2dBatchB2 = new Canvas2DRecordingGraphics();
    expect(drawTelegraphCueBatch(wgBatchB2, [reproB2Spec], 1, reproB2Bounds, true, 1, 166, false)).toBe(1);
    expect(drawTelegraphCueBatch(c2dBatchB2, [reproB2Spec], 1, reproB2Bounds, true, 1, 166, false)).toBe(1);

    // Repro C (hasRails float64 rounding): topY = 1e12, laneLength = 1e-4, width = 8 ->
    // botY = topY + laneLength rounds up so botY - topY > MIN_SEGMENT_LEN_PX (1e-4), drawing visible rails
    // with Pass-1 backing & Pass-2 foreground (caps & chevrons disabled at width=8, length=1e-4).
    const reproCSpec: TelegraphCueSpec = {
      kind: 'lane_charge',
      x: 270,
      y: 1e12,
      width: 8,
      length: 1e-4,
      progress: 0.5,
    };
    const reproCBounds: TelegraphClipBounds = {
      minX: 250,
      maxX: 290,
      minY: 1e12 - 10,
      maxY: 1e12 + 10,
    };
    assertTwoPassVisibleTelegraphCue(
      reproCSpec,
      reproCBounds,
      'Repro C float64 hasRails (botY - topY > MIN_SEGMENT_LEN_PX)',
    );
    const wgBatchC = new WebGLRecordingGraphics();
    const c2dBatchC = new Canvas2DRecordingGraphics();
    expect(drawTelegraphCueBatch(wgBatchC, [reproCSpec], 1, reproCBounds, true, 1, 166, false)).toBe(1);
    expect(drawTelegraphCueBatch(c2dBatchC, [reproCSpec], 1, reproCBounds, true, 1, 166, false)).toBe(1);
  });

  it('keeps corner-straddling pre-cull 100% zero-GC across 60 frames of ranged_drop & lane_charge corner clips', () => {
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    const concatSpy = vi.spyOn(Array.prototype, 'concat');

    const wg = new WebGLRecordingGraphics();
    wg.recordGeometry = false;
    const c2d = new Canvas2DRecordingGraphics();
    c2d.recordGeometry = false;

    const batch: readonly TelegraphCueSpec[] = [
      { kind: 'ranged_drop', x: 20, y: 102, radius: 30, progress: 0.5, incomingAngleRad: -Math.PI / 4 },
      { kind: 'ranged_drop', x: 21.2, y: 102, radius: 30, progress: 0.5, incomingAngleRad: -Math.PI / 4 },
      { kind: 'lane_charge', x: 20, y: 826.5, width: 60, length: 100, progress: 0.5 },
      { kind: 'lane_charge', x: 20, y: 824.5, width: 60, length: 100, progress: 0.5 },
    ];

    for (let f = 0; f < 60; f += 1) {
      const tMs = f * 16.67;
      expect(drawTelegraphCueBatch(wg, batch, batch.length, bounds, true, 1, tMs, false)).toBe(2);
      expect(drawTelegraphCueBatch(c2d, batch, batch.length, bounds, false, 0, tMs, true)).toBe(2);
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
    expect(concatSpy).toHaveBeenCalledTimes(0);
  });

  it('preserves float64 parity for area_blast cardinal tick trig drift & extreme-coord strict-interior ULP collapse (Repro E1, E2)', () => {
    // Repro E1 (area_blast cardinal North tick trig X-drift):
    // At radius = 1e16, UNIT_RADIAL_8[12] = Math.cos(3*Math.PI/2) ≈ -1.837e-16 shifts the North tick X by -1.837px
    // (> tickFgHalfW = 1.05px), so a tight `dx > tickFgHalfW` corner branch switched to `diagOut` and falsely culled it.
    const e1Radius = 1e16;
    const reproE1Spec: TelegraphCueSpec = {
      kind: 'area_blast',
      x: 270,
      y: 74 + e1Radius + 3.5,
      radius: e1Radius,
      progress: 0.5,
      urgency: 'standard',
    };
    const reproE1Bounds: TelegraphClipBounds = {
      minX: 50,
      maxX: 268.8,
      minY: 0,
      maxY: 74,
    };
    assertTwoPassVisibleTelegraphCue(
      reproE1Spec,
      reproE1Bounds,
      'Repro E1 float64 area_blast cardinal tick trig X-drift',
    );

    // Repro E2 (Strict-interior extreme-coord ULP collapse):
    // At x = y = 2**56 (ULP below = 8, half-ULP = 4), radius = 2 collapses Pass-2 foreground (rOut = 3.19 < 4)
    // to 0 area while Pass-1 backing (rOut = 4.49 > 4) would emit orphan #0d1015 triangles if strict-interior
    // skipped the exact foreground probe.
    const e2Coord = 72057594037927936; // 2**56
    const reproE2Spec: TelegraphCueSpec = {
      kind: 'ranged_drop',
      x: e2Coord,
      y: e2Coord,
      radius: 2,
      progress: 0.5,
      incomingAngleRad: 0,
      urgency: 'standard',
    };
    const reproE2Bounds: TelegraphClipBounds = {
      minX: e2Coord - 100,
      maxX: e2Coord + 100,
      minY: e2Coord - 100,
      maxY: e2Coord + 100,
    };
    assertZeroOrphanTelegraphCue(
      reproE2Spec,
      reproE2Bounds,
      'Repro E2 float64 extreme-coord strict-interior zero orphan backing',
    );
  });
});
