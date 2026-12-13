import {
  tryFillConvexPolyFanFastBatch,
  tryFillPentagonFanFastBatch,
  tryFillQuadFastBatch,
} from './fastGraphicsBatch';
import type { TurretClipBounds } from './turretVisuals';

export interface BatchGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => unknown;
  beginPath?: () => unknown;
  moveTo?: (x: number, y: number) => unknown;
  lineTo?: (x: number, y: number) => unknown;
  closePath?: () => unknown;
  fillPath?: () => unknown;
}

export interface FillStyleBatchScratch {
  hasStyle: boolean;
  color: number;
  alpha: number;
}

export type FillStyleBatcher = FillStyleBatchScratch;

// Preallocated zero-GC Sutherland-Hodgman ping-pong buffers (max 8 verts after clipping a 4-vert quad against 4 planes)
const BATCH_CLIP_BUF_A = new Float64Array(24);
const BATCH_CLIP_BUF_B = new Float64Array(24);

/**
 * Allocates a reusable zero-GC fillStyle deduplication scratch for a closed render loop.
 */
export function createFillStyleBatchScratch(): FillStyleBatchScratch {
  return {
    hasStyle: false,
    color: 0,
    alpha: 0,
  };
}

/**
 * Resets a fillStyle batch scratch at the start of a closed loop (or after any external direct fillStyle draw).
 */
export function resetFillStyleBatch(scratch: FillStyleBatchScratch): void {
  scratch.hasStyle = false;
  scratch.color = 0;
  scratch.alpha = 0;
}

/**
 * Applies `g.fillStyle(color, alpha)` only when `(color, alpha)` differs from the cached state.
 * Rejects non-finite `color` or `alpha` without mutating cache or emitting invalid styles.
 * Returns `true` iff `g.fillStyle` was emitted.
 */
export function applyFillStyleCached(
  g: BatchGraphicsLike,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
): boolean {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    !scratch ||
    typeof scratch !== 'object' ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha)
  ) {
    return false;
  }
  const normColor = color === 0 ? 0 : color;
  const normAlpha = alpha === 0 ? 0 : alpha;
  if (scratch.hasStyle && scratch.color === normColor && scratch.alpha === normAlpha) {
    return false;
  }
  g.fillStyle(normColor, normAlpha);
  scratch.hasStyle = true;
  scratch.color = normColor;
  scratch.alpha = normAlpha;
  return true;
}

/**
 * Strict-interior WebGL fast path for the 5-vertex `swarm_lod` directional grunt wedge.
 * Emits bit-for-bit identical 3 triangles directly from stack locals when strictly inside `clipBounds`,
 * avoiding scratch-array writes and per-vertex clip checks. Returns `false` when straddling/outside/invalid/Canvas2D
 * so the caller falls back cleanly to clipped `fillConvexPolyFan`.
 */
export function emitSwarmLodWedgeFast(
  g: BatchGraphicsLike,
  cx: number,
  cy: number,
  radius: number,
  clipBounds: TurretClipBounds,
  hasFastTri: boolean,
): boolean {
  if (
    !hasFastTri ||
    !g ||
    typeof g !== 'object' ||
    typeof g.fillTriangle !== 'function' ||
    !clipBounds ||
    typeof clipBounds !== 'object' ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(radius) ||
    !(radius > 0) ||
    !Number.isFinite(clipBounds.minX) ||
    !Number.isFinite(clipBounds.maxX) ||
    !Number.isFinite(clipBounds.minY) ||
    !Number.isFinite(clipBounds.maxY) ||
    !(clipBounds.minX < clipBounds.maxX) ||
    !(clipBounds.minY < clipBounds.maxY)
  ) {
    return false;
  }
  const x2 = cx + radius * 0.96;
  const x4 = cx - radius * 0.96;
  const y0 = cy - radius * 0.82;
  const y3 = cy + radius * 1.14;
  if (
    x4 < clipBounds.minX ||
    x2 > clipBounds.maxX ||
    y0 < clipBounds.minY ||
    y3 > clipBounds.maxY
  ) {
    return false;
  }
  const x0 = cx - radius * 0.72;
  const x1 = cx + radius * 0.72;
  const y2 = cy + radius * 0.14;
  if (!tryFillPentagonFanFastBatch(g, x0, y0, x1, y0, x2, y2, cx, y3, x4, y2)) {
    g.fillTriangle(x0, y0, x1, y0, x2, y2);
    g.fillTriangle(x0, y0, x2, y2, cx, y3);
    g.fillTriangle(x0, y0, cx, y3, x4, y2);
  }
  return true;
}

function clipConvexPolyAgainstPlane(
  src: Float64Array,
  srcCount: number,
  dst: Float64Array,
  plane: 0 | 1 | 2 | 3,
  bound: number,
): number {
  if (srcCount < 3) {
    return 0;
  }
  let outCount = 0;
  let prevX = src[(srcCount - 1) * 2]!;
  let prevY = src[(srcCount - 1) * 2 + 1]!;
  let prevIn =
    plane === 0
      ? prevX >= bound
      : plane === 1
        ? prevX <= bound
        : plane === 2
          ? prevY >= bound
          : prevY <= bound;
  let prevStrictlyIn =
    plane === 0
      ? prevX > bound
      : plane === 1
        ? prevX < bound
        : plane === 2
          ? prevY > bound
          : prevY < bound;

  for (let i = 0; i < srcCount; i += 1) {
    const curX = src[i * 2]!;
    const curY = src[i * 2 + 1]!;
    const curIn =
      plane === 0
        ? curX >= bound
        : plane === 1
          ? curX <= bound
          : plane === 2
            ? curY >= bound
            : curY <= bound;
    const curStrictlyIn =
      plane === 0
        ? curX > bound
        : plane === 1
          ? curX < bound
          : plane === 2
            ? curY > bound
            : curY < bound;

    if (curIn !== prevIn && (prevIn ? prevStrictlyIn : curStrictlyIn)) {
      let ix: number;
      let iy: number;
      if (plane === 0 || plane === 1) {
        const dx = curX - prevX;
        let rawT: number;
        if (Number.isFinite(dx)) {
          rawT = dx !== 0 ? (bound - prevX) / dx : 0;
        } else {
          const halfDx = curX * 0.5 - prevX * 0.5;
          rawT = halfDx !== 0 ? (bound * 0.5 - prevX * 0.5) / halfDx : 0;
        }
        const t = !(rawT > 0) ? 0 : rawT >= 1 ? 1 : rawT;
        const dyEdge = curY - prevY;
        const rawIy = Number.isFinite(dyEdge) ? prevY + dyEdge * t : prevY * (1 - t) + curY * t;
        const loY = prevY <= curY ? prevY : curY;
        const hiY = prevY <= curY ? curY : prevY;
        ix = bound;
        iy = !Number.isFinite(rawIy) ? loY : rawIy < loY ? loY : rawIy > hiY ? hiY : rawIy;
      } else {
        const dy = curY - prevY;
        let rawT: number;
        if (Number.isFinite(dy)) {
          rawT = dy !== 0 ? (bound - prevY) / dy : 0;
        } else {
          const halfDy = curY * 0.5 - prevY * 0.5;
          rawT = halfDy !== 0 ? (bound * 0.5 - prevY * 0.5) / halfDy : 0;
        }
        const t = !(rawT > 0) ? 0 : rawT >= 1 ? 1 : rawT;
        const dxEdge = curX - prevX;
        const rawIx = Number.isFinite(dxEdge) ? prevX + dxEdge * t : prevX * (1 - t) + curX * t;
        const loX = prevX <= curX ? prevX : curX;
        const hiX = prevX <= curX ? curX : prevX;
        ix = !Number.isFinite(rawIx) ? loX : rawIx < loX ? loX : rawIx > hiX ? hiX : rawIx;
        iy = bound;
      }
      dst[outCount * 2] = ix;
      dst[outCount * 2 + 1] = iy;
      outCount += 1;
    }
    if (curIn) {
      dst[outCount * 2] = curX;
      dst[outCount * 2 + 1] = curY;
      outCount += 1;
    }
    prevX = curX;
    prevY = curY;
    prevIn = curIn;
    prevStrictlyIn = curStrictlyIn;
  }
  return outCount;
}

/**
 * Draws a thick line segment as a clipped convex quad while deduplicating `g.fillStyle(color, alpha)`
 * through `scratch`. Off-highway / grazing / invalid / zero-length / incapable-graphics calls return
 * `false` BEFORE mutating `scratch` or calling `g.fillStyle`.
 */
export function fillThickLineBatched(
  g: BatchGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  clipBounds?: TurretClipBounds,
): boolean {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    !scratch ||
    typeof scratch !== 'object'
  ) {
    return false;
  }
  const hasFastTri = typeof g.fillTriangle === 'function';
  const hasCanvasPath =
    !hasFastTri &&
    typeof g.beginPath === 'function' &&
    typeof g.moveTo === 'function' &&
    typeof g.lineTo === 'function' &&
    typeof g.fillPath === 'function';
  if (
    (!hasFastTri && !hasCanvasPath) ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(width) ||
    !(width > 0) ||
    !Number.isFinite(color) ||
    !Number.isFinite(alpha) ||
    !(alpha > 0)
  ) {
    return false;
  }
  let hasClip = false;
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  if (clipBounds !== undefined) {
    if (!clipBounds || typeof clipBounds !== 'object') {
      return false;
    }
    minX = clipBounds.minX;
    maxX = clipBounds.maxX;
    minY = clipBounds.minY;
    maxY = clipBounds.maxY;
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxY) ||
      !(minX < maxX) ||
      !(minY < maxY)
    ) {
      return false;
    }
    hasClip = true;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || !(len > 3.1622776601683795e-5) || !(len * width > 1e-6)) {
    return false;
  }
  const halfW = width * 0.5;
  const nx = (-dy / len) * halfW;
  const ny = (dx / len) * halfW;

  const ax = x0 + nx;
  const ay = y0 + ny;
  const bx = x1 + nx;
  const by = y1 + ny;
  const cx = x1 - nx;
  const cy = y1 - ny;
  const ex = x0 - nx;
  const ey = y0 - ny;
  if (
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(ex) ||
    !Number.isFinite(ey)
  ) {
    return false;
  }

  let needsClip = false;
  let qMinX = 0;
  let qMaxX = 0;
  let qMinY = 0;
  let qMaxY = 0;
  if (hasClip) {
    qMinX = Math.min(ax, bx, cx, ex);
    qMaxX = Math.max(ax, bx, cx, ex);
    qMinY = Math.min(ay, by, cy, ey);
    qMaxY = Math.max(ay, by, cy, ey);
    if (qMaxX <= minX || qMinX >= maxX || qMaxY <= minY || qMinY >= maxY) {
      return false;
    }
    needsClip = qMinX < minX || qMaxX > maxX || qMinY < minY || qMaxY > maxY;
  }

  if (!needsClip) {
    if (hasFastTri) {
      const maxAbs = Math.max(
        Math.abs(ax),
        Math.abs(ay),
        Math.abs(bx),
        Math.abs(by),
        Math.abs(cx),
        Math.abs(cy),
        Math.abs(ex),
        Math.abs(ey),
      );
      if (maxAbs <= 65_536) {
        const fax = Math.fround(ax);
        const fay = Math.fround(ay);
        const fbx = Math.fround(bx);
        const fby = Math.fround(by);
        const fcx = Math.fround(cx);
        const fcy = Math.fround(cy);
        const fex = Math.fround(ex);
        const fey = Math.fround(ey);
        const fArea1 = Math.abs((fbx - fax) * (fcy - fay) - (fby - fay) * (fcx - fax));
        const fArea2 = Math.abs((fcx - fax) * (fey - fay) - (fcy - fay) * (fex - fax));
        if (!(fArea1 > 0 || fArea2 > 0)) {
          return false;
        }
      }
      applyFillStyleCached(g, color, alpha, scratch);
      if (!tryFillQuadFastBatch(g, ax, ay, bx, by, cx, cy, ex, ey)) {
        g.fillTriangle!(ax, ay, bx, by, cx, cy);
        g.fillTriangle!(ax, ay, cx, cy, ex, ey);
      }
      return true;
    }
    applyFillStyleCached(g, color, alpha, scratch);
    g.beginPath!();
    g.moveTo!(ax, ay);
    g.lineTo!(bx, by);
    g.lineTo!(cx, cy);
    g.lineTo!(ex, ey);
    g.closePath?.();
    g.fillPath!();
    return true;
  }

  let srcBuf = BATCH_CLIP_BUF_A;
  let dstBuf = BATCH_CLIP_BUF_B;
  srcBuf[0] = ax;
  srcBuf[1] = ay;
  srcBuf[2] = bx;
  srcBuf[3] = by;
  srcBuf[4] = cx;
  srcBuf[5] = cy;
  srcBuf[6] = ex;
  srcBuf[7] = ey;
  let count = 4;

  if (qMinX < minX) {
    count = clipConvexPolyAgainstPlane(srcBuf, count, dstBuf, 0, minX);
    const tmp = srcBuf;
    srcBuf = dstBuf;
    dstBuf = tmp;
  }
  if (count >= 3 && qMaxX > maxX) {
    count = clipConvexPolyAgainstPlane(srcBuf, count, dstBuf, 1, maxX);
    const tmp = srcBuf;
    srcBuf = dstBuf;
    dstBuf = tmp;
  }
  if (count >= 3 && qMinY < minY) {
    count = clipConvexPolyAgainstPlane(srcBuf, count, dstBuf, 2, minY);
    const tmp = srcBuf;
    srcBuf = dstBuf;
    dstBuf = tmp;
  }
  if (count >= 3 && qMaxY > maxY) {
    count = clipConvexPolyAgainstPlane(srcBuf, count, dstBuf, 3, maxY);
    const tmp = srcBuf;
    srcBuf = dstBuf;
    dstBuf = tmp;
  }
  if (count < 3) {
    return false;
  }

  // Reject degenerate zero-area / collinear clipped polygons (e.g. corner/edge grazing)
  // while independently scaling any huge axis (> 1e100) so both diagonal & high-aspect-ratio valid quads
  // inside huge clipBounds preserve exact non-zero area without overflowing or underflowing area2!
  const vx0 = srcBuf[0]!;
  const vy0 = srcBuf[1]!;
  let maxAbsX = 0;
  let maxAbsY = 0;
  for (let i = 0; i < count; i += 1) {
    const vx = srcBuf[i * 2]!;
    const vy = srcBuf[i * 2 + 1]!;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
      return false;
    }
    const avx = vx < 0 ? -vx : vx;
    const avy = vy < 0 ? -vy : vy;
    if (avx > maxAbsX) {
      maxAbsX = avx;
    }
    if (avy > maxAbsY) {
      maxAbsY = avy;
    }
  }
  let area2 = 0;
  if (maxAbsX > 1e100 || maxAbsY > 1e100) {
    const invScaleX = maxAbsX > 1e100 ? 1 / maxAbsX : 1;
    const invScaleY = maxAbsY > 1e100 ? 1 / maxAbsY : 1;
    const svx0 = vx0 * invScaleX;
    const svy0 = vy0 * invScaleY;
    for (let i = 1; i < count - 1; i += 1) {
      const ux = srcBuf[i * 2]! * invScaleX - svx0;
      const uy = srcBuf[i * 2 + 1]! * invScaleY - svy0;
      const wx = srcBuf[(i + 1) * 2]! * invScaleX - svx0;
      const wy = srcBuf[(i + 1) * 2 + 1]! * invScaleY - svy0;
      area2 += ux * wy - uy * wx;
    }
    if (!Number.isFinite(area2) || !(Math.abs(area2) > 1e-15)) {
      return false;
    }
  } else {
    for (let i = 1; i < count - 1; i += 1) {
      const ux = srcBuf[i * 2]! - vx0;
      const uy = srcBuf[i * 2 + 1]! - vy0;
      const wx = srcBuf[(i + 1) * 2]! - vx0;
      const wy = srcBuf[(i + 1) * 2 + 1]! - vy0;
      area2 += ux * wy - uy * wx;
    }
    if (!Number.isFinite(area2) || !(Math.abs(area2) > 1e-6)) {
      return false;
    }
  }

  applyFillStyleCached(g, color, alpha, scratch);
  if (hasFastTri) {
    if (!tryFillConvexPolyFanFastBatch(g, srcBuf, count)) {
      for (let i = 1; i < count - 1; i += 1) {
        g.fillTriangle!(
          vx0,
          vy0,
          srcBuf[i * 2]!,
          srcBuf[i * 2 + 1]!,
          srcBuf[(i + 1) * 2]!,
          srcBuf[(i + 1) * 2 + 1]!,
        );
      }
    }
    return true;
  }
  g.beginPath!();
  g.moveTo!(vx0, vy0);
  for (let i = 1; i < count; i += 1) {
    g.lineTo!(srcBuf[i * 2]!, srcBuf[i * 2 + 1]!);
  }
  g.closePath?.();
  g.fillPath!();
  return true;
}
