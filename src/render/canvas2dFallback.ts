/**
 * Shared zero-GC Canvas2D polygon-fill fallback helpers used ONLY when a Phaser Graphics
 * surface does not expose WebGL `fillTriangle` (i.e. Canvas2D software fallback).
 *
 * WebGL renderers (`typeof g.fillTriangle === 'function'`) NEVER enter these helpers,
 * keeping hot WebGL paths strictly zero-earcut and zero-allocation.
 */

export interface Canvas2DPathSurface {
  beginPath?(): unknown;
  moveTo?(x: number, y: number): unknown;
  lineTo?(x: number, y: number): unknown;
  closePath?(): unknown;
  fillPath?(): unknown;
}

export function hasFastFillTriangle(g: unknown): boolean {
  return Boolean(
    g && typeof g === 'object' && typeof (g as { fillTriangle?: unknown }).fillTriangle === 'function',
  );
}

export function hasCanvas2DPolyMethods(g: unknown): boolean {
  if (!g || typeof g !== 'object') {
    return false;
  }
  const cg = g as Canvas2DPathSurface;
  return (
    typeof cg.beginPath === 'function' &&
    typeof cg.moveTo === 'function' &&
    typeof cg.lineTo === 'function' &&
    typeof cg.closePath === 'function' &&
    typeof cg.fillPath === 'function'
  );
}

/**
 * Fills a convex polygon stored as interleaved `(x, y)` pairs in `buf` on a Canvas2D surface.
 */
export function fillPolyCanvas2DInterleaved(
  g: unknown,
  buf: Float64Array,
  count: number,
): void {
  if (!buf || !Number.isInteger(count) || count < 3 || buf.length < count * 2 || !hasCanvas2DPolyMethods(g)) {
    return;
  }
  const cg = g as Canvas2DPathSurface;
  cg.beginPath!();
  cg.moveTo!(buf[0]!, buf[1]!);
  for (let i = 1; i < count; i += 1) {
    cg.lineTo!(buf[i * 2]!, buf[i * 2 + 1]!);
  }
  cg.closePath!();
  cg.fillPath!();
}

/**
 * Fills a convex polygon stored in parallel `xs`/`ys` buffers on a Canvas2D surface.
 */
export function fillPolyCanvas2DSplitXY(
  g: unknown,
  xs: Float64Array,
  ys: Float64Array,
  count: number,
): void {
  if (
    !xs ||
    !ys ||
    !Number.isInteger(count) ||
    count < 3 ||
    xs.length < count ||
    ys.length < count ||
    !hasCanvas2DPolyMethods(g)
  ) {
    return;
  }
  const cg = g as Canvas2DPathSurface;
  cg.beginPath!();
  cg.moveTo!(xs[0]!, ys[0]!);
  for (let i = 1; i < count; i += 1) {
    cg.lineTo!(xs[i]!, ys[i]!);
  }
  cg.closePath!();
  cg.fillPath!();
}

/**
 * Fills a single triangle `(x0,y0)-(x1,y1)-(x2,y2)` on a Canvas2D surface without allocations.
 */
export function fillTriangleCanvas2D(
  g: unknown,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  if (!hasCanvas2DPolyMethods(g)) {
    return;
  }
  const cg = g as Canvas2DPathSurface;
  cg.beginPath!();
  cg.moveTo!(x0, y0);
  cg.lineTo!(x1, y1);
  cg.lineTo!(x2, y2);
  cg.closePath!();
  cg.fillPath!();
}
