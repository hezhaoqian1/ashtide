import { describe, expect, it } from 'vitest';
import {
  fillClippedTriangleCanvas2D,
  fillThickLineFast,
  writeExpansionAshlingHullVerts,
  type AshlingVisualGraphicsLike,
  type AshlingVisualSnapshot,
} from '../src/render/ashlingVisuals.ts';

function createWebGLSpy(): {
  g: AshlingVisualGraphicsLike;
  fillStyleCalls: number;
  triangles: Array<readonly [number, number, number, number, number, number]>;
} {
  let fillStyleCalls = 0;
  const triangles: Array<readonly [number, number, number, number, number, number]> = [];
  const g: AshlingVisualGraphicsLike = {
    fillStyle() {
      fillStyleCalls += 1;
    },
    fillRect() {},
    lineStyle() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fillPath() {},
    strokePath() {},
    fillTriangle(x0, y0, x1, y1, x2, y2) {
      triangles.push([x0, y0, x1, y1, x2, y2]);
    },
  };
  return {
    g,
    get fillStyleCalls() {
      return fillStyleCalls;
    },
    triangles,
  };
}

function createCanvas2DSpy(): {
  g: AshlingVisualGraphicsLike;
  points: Array<readonly [number, number]>;
  fillPathCalls: number;
} {
  const points: Array<readonly [number, number]> = [];
  let fillPathCalls = 0;
  const g: AshlingVisualGraphicsLike = {
    fillStyle() {},
    fillRect() {},
    lineStyle() {},
    beginPath() {},
    moveTo(x, y) {
      points.push([x, y]);
    },
    lineTo(x, y) {
      points.push([x, y]);
    },
    closePath() {},
    fillPath() {
      fillPathCalls += 1;
    },
    strokePath() {},
  };
  return {
    g,
    points,
    get fillPathCalls() {
      return fillPathCalls;
    },
  };
}

describe('R24-AUD-3/4/5 ashlingVisuals numeric overflow & buffer-length boundary guards', () => {
  it('[R24-AUD-3] fillThickLineFast survives large coordinate spans without zero-width collapse, NaN vertices, or phantom fillStyle', () => {
    // 1. Span 2e200 overflows dx*dx + dy*dy to Infinity, previously collapsing nx=ny=0 (zero-area quad!)
    const spy200 = createWebGLSpy();
    const ok200 = fillThickLineFast(spy200.g, -1e200, 100, 1e200, 100, 6, 0xffaa00, 0.9);
    expect(ok200).toBe(true);
    expect(spy200.triangles.length).toBeGreaterThan(0);
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const tri of spy200.triangles) {
      for (const coord of tri) {
        expect(Number.isFinite(coord)).toBe(true);
      }
      minY = Math.min(minY, tri[1], tri[3], tri[5]);
      maxY = Math.max(maxY, tri[1], tri[3], tri[5]);
    }
    expect(maxY - minY).toBeCloseTo(6, 4);

    // 2. Overflowing endpoints (-1e308 -> +1e308) recover cleanly via half-scaled normal (finite non-collapsed quad)
    const spy308 = createWebGLSpy();
    const ok308 = fillThickLineFast(spy308.g, -1e308, 100, 1e308, 100, 6, 0xffaa00, 0.9);
    expect(ok308).toBe(true);
    expect(spy308.triangles.length).toBeGreaterThan(0);
    let minY308 = Number.POSITIVE_INFINITY;
    let maxY308 = Number.NEGATIVE_INFINITY;
    for (const tri of spy308.triangles) {
      for (const coord of tri) {
        expect(Number.isFinite(coord)).toBe(true);
      }
      minY308 = Math.min(minY308, tri[1], tri[3], tri[5]);
      maxY308 = Math.max(maxY308, tri[1], tri[3], tri[5]);
    }
    expect(maxY308 - minY308).toBeCloseTo(6, 4);

    // 3a. Overflowing halfLen (diagonal -1.5e308..+1.5e308 -> halfLen = Infinity) fails closed with 0 fillStyle & 0 triangles
    const spyOverflowLen = createWebGLSpy();
    expect(
      fillThickLineFast(spyOverflowLen.g, -1.5e308, -1.5e308, 1.5e308, 1.5e308, 6, 0xffaa00, 0.9),
    ).toBe(false);
    expect(spyOverflowLen.fillStyleCalls).toBe(0);
    expect(spyOverflowLen.triangles).toHaveLength(0);

    // 3b. Overflowing quad corner (y0 = 1e308, width = 1.6e308 -> ay = Infinity) fails closed BEFORE fillStyle
    const spyOverflowCorner = createWebGLSpy();
    expect(
      fillThickLineFast(spyOverflowCorner.g, 0, 1e308, 10, 1e308, 1.6e308, 0xffaa00, 0.9),
    ).toBe(false);
    expect(spyOverflowCorner.fillStyleCalls).toBe(0);
    expect(spyOverflowCorner.triangles).toHaveLength(0);
  });

  it('[R24-AUD-4] writeExpansionAshlingHullVerts guards non-finite coords, r<=0, and undersized out buffers for ash-warder, scorch-hexer, and slag-aegis', () => {
    const cases: readonly { readonly snap: AshlingVisualSnapshot; readonly minLen: number }[] = [
      { snap: { kind: 'ash-warder', shield: 40, maxShield: 40 }, minLen: 16 },
      { snap: { kind: 'scorch-hexer', shield: 0, maxShield: 0 }, minLen: 22 },
      { snap: { kind: 'slag-aegis', shield: 80, maxShield: 80 }, minLen: 12 },
      { snap: { kind: 'slag-aegis', shield: 0, maxShield: 80 }, minLen: 16 },
    ];
    for (const { snap, minLen } of cases) {
      const fullBuf = new Float64Array(32);
      expect(writeExpansionAshlingHullVerts(snap, Number.NaN, 200, 18, 0, fullBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(snap, 200, Number.POSITIVE_INFINITY, 18, 0, fullBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(snap, 200, 200, 0, 0, fullBuf)).toBe(0);
      expect(writeExpansionAshlingHullVerts(snap, 200, 200, -5, 0, fullBuf)).toBe(0);
      expect(
        writeExpansionAshlingHullVerts(snap, 200, 200, 18, 0, new Float64Array(minLen - 2)),
      ).toBe(0);
      expect(writeExpansionAshlingHullVerts(snap, 200, 200, 18, 0, fullBuf)).toBe(minLen / 2);
    }
  });

  it('[R24-AUD-5] fillClippedTriangleCanvas2D keeps all clipped vertices finite and geometrically exact when oblique triangle edges span -1e308..+1e308', () => {
    const spy = createCanvas2DSpy();
    // Lower-right half-plane triangle (y <= x) spanning -1e308..+1e308 clipped to [0, 540] x [0, 960]
    // MUST yield the exact triangle (0, 0) - (540, 540) - (540, 0), NOT NaN or warped rectangle!
    fillClippedTriangleCanvas2D(
      spy.g,
      -1e308,
      -1e308,
      1e308,
      1e308,
      1e308,
      -1e308,
      0,
      540,
      0,
      960,
    );
    expect(spy.fillPathCalls).toBe(1);
    expect(spy.points.length).toBeGreaterThanOrEqual(3);
    for (const [x, y] of spy.points) {
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(-1e-6);
      expect(x).toBeLessThanOrEqual(540 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(-1e-6);
      expect(y).toBeLessThanOrEqual(960 + 1e-6);
      // Every clipped vertex must respect the original diagonal constraint y <= x
      expect(y).toBeLessThanOrEqual(x + 1e-3);
    }
    const hasNear = (tx: number, ty: number) =>
      spy.points.some(([x, y]) => Math.abs(x - tx) < 1e-2 && Math.abs(y - ty) < 1e-2);
    expect(hasNear(0, 0)).toBe(true);
    expect(hasNear(540, 540)).toBe(true);
    expect(hasNear(540, 0)).toBe(true);
  });
});
