import type { TurretDelivery } from '../data/types.ts';
import { MAX_AIM_ANGLE, MIN_AIM_ANGLE } from '../sim/constants.ts';
import {
  fillPolyCanvas2DSplitXY,
  hasCanvas2DPolyMethods,
  hasFastFillTriangle,
} from './canvas2dFallback';
import { clamp, clamp01 } from './config';
import type { GraphicsLike } from './turretVisuals';

/** Pulse frequency for active aim-preview highlights (strictly <= 1.6 Hz per WCAG 2.1 SC 2.3.1). */
export const TURRET_AIM_PREVIEW_PULSE_HZ = 1.4;

export interface TurretAimPreviewInput {
  readonly delivery: TurretDelivery;
  readonly turretX: number;
  readonly turretY: number;
  readonly aimX: number;
  readonly aimY: number;
  readonly aimAngle: number;
  readonly roadLeft: number;
  readonly roadRight: number;
  readonly topEngageY: number;
  /** Optional visual top clip plane (e.g. Boss HP bar bottom) that clips rendered geometry without shifting sim landing coordinates. */
  readonly clipTopY?: number;
  readonly defenseLineY: number;
  readonly heatRatio: number;
  readonly spreadRad?: number;
  readonly heatSpreadRad: number;
  readonly range: number;
  readonly optimalRangeMax: number;
  readonly blastRadius: number;
  readonly shotsFired?: number;
  readonly inRedline: boolean;
  readonly overheated: boolean;
  readonly flashVisible: boolean;
  readonly flashIntensity: number;
  readonly timeMs: number;
  readonly reducedMotion?: boolean | undefined;
}

const TWO_PI = Math.PI * 2;
const DEFAULT_ROAD_LEFT = 50;
const DEFAULT_ROAD_RIGHT = 490;
const DEFAULT_TOP_ENGAGE_Y = 74;
const DEFAULT_DEFENSE_LINE_Y = 820;
const DEFAULT_RANGE = 900;
const DEFAULT_OPTIMAL_RANGE = 270;
const DEFAULT_BLAST_RADIUS = 70;
const DEFAULT_BLADE_WIDTH = 26;

const MORTAR_DEFENSE_MARGIN = 12;
const BLADE_DEFENSE_MARGIN = 24;
const CURSOR_DEFENSE_MARGIN = 12;
const BLADE_MAX_FLANK_ARC = 24;

// Base half-angles in radians matching src/data/turrets.ts (spreadDeg * PI / 360)
const BREACH_SCATTER_BASE_HALF_RAD = (19 * Math.PI) / 360;
const RAPID_STREAM_BASE_HALF_RAD = (1.4 * Math.PI) / 360;

// Batched WCAG 1.4.11 dark backing underneath steady aim-preview ground cues (>= 3.05:1 over 2x Bulwark/Warder & #bc8025)
const AIM_PREVIEW_BACKING_COLOR = 0x0d1015;
const AIM_PREVIEW_BACKING_ALPHA = 0.85;
const AIM_PREVIEW_BACKING_PAD_PX = 2.0;

// WCAG 1.4.11 (>= 3.0:1 over #25282f) and channel-wise monotonic (steady <= flash) color pairs
const COLOR_MORTAR_STEADY = 0xf5a646;
const COLOR_MORTAR_FLASH = 0xfde047;

const COLOR_SCATTER_STEADY = 0xf2a84b;
const COLOR_SCATTER_FLASH = 0xfde05c;
const COLOR_SCATTER_ARC_STEADY = 0xf2a84b;
const COLOR_SCATTER_ARC_FLASH = 0xfccf4d;

const COLOR_BLADE_OUT_STEADY = 0x82c4e8;
const COLOR_BLADE_OUT_FLASH = 0xc2ecff;
const COLOR_BLADE_RET_STEADY = 0xf2a33c;
const COLOR_BLADE_RET_FLASH = 0xfef08a;

const COLOR_LANCE_COOL_STEADY = 0x62c4f2;
const COLOR_LANCE_COOL_FLASH = 0xa8ebff;
const COLOR_LANCE_GOLD_STEADY = 0xf2a63d;
const COLOR_LANCE_GOLD_FLASH = 0xfde047;
const COLOR_LANCE_CORE_GOLD_STEADY = 0xfae29c;
const COLOR_LANCE_CORE_GOLD_FLASH = 0xfffbeb;

const COLOR_SLUG_STEEL_STEADY = 0xd9cbb5;
const COLOR_SLUG_STEEL_FLASH = 0xfff7e6;
const COLOR_SLUG_GOLD_STEADY = 0xf0a848;
const COLOR_SLUG_GOLD_FLASH = 0xfde058;

const COLOR_RAPID_COOL_STEADY = 0x72c2f0;
const COLOR_RAPID_COOL_FLASH = 0xb0e8ff;
const COLOR_RAPID_WARM_STEADY = 0xf2a84b;
const COLOR_RAPID_WARM_FLASH = 0xfccf4d;

const COLOR_REDLINE_STEADY = 0xf2a33c;
const COLOR_REDLINE_FLASH = 0xfde047;
const COLOR_OVERHEAT_STEADY = 0xfca474;
const COLOR_OVERHEAT_FLASH = 0xffb48a;

function buildUnitCircleTable(segs: number): Float32Array {
  const count = Math.max(3, Math.trunc(segs));
  const table = new Float32Array(count * 2);
  const step = TWO_PI / count;
  for (let i = 0; i < count; i += 1) {
    const a = i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

const UNIT_CIRCLE_24 = buildUnitCircleTable(24);

// Module-level primitive scratch coordinates to guarantee zero per-call object allocations
let clampedAimX = 0;
let clampedAimY = 0;
let clipSegX0 = 0;
let clipSegY0 = 0;
let clipSegX1 = 0;
let clipSegY1 = 0;

const MAX_SAFE_WORLD_COORD = 1e6;
const MAX_SAFE_TIME_MS = 1e12;
const MAX_SAFE_FLASH_INTENSITY = 1e6;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function finiteCoordOr(value: number, fallback: number): number {
  return Number.isFinite(value) && Math.abs(value) <= MAX_SAFE_WORLD_COORD ? value : fallback;
}

function finitePositiveRangeOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 && value <= MAX_SAFE_WORLD_COORD ? value : fallback;
}

function effectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (
    flashVisible !== true ||
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_SAFE_FLASH_INTENSITY
  ) {
    return 0;
  }
  return clamp01(flashIntensity);
}

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function computePulseAlpha(
  baseAlpha: number,
  boostAlpha: number,
  pulseAmp: number,
  effFlash: number,
  pulse01: number,
): number {
  return clamp(baseAlpha + (boostAlpha + pulseAmp * pulse01) * effFlash, baseAlpha, 0.98);
}

function clampPointWithinBounds(
  rawX: number,
  rawY: number,
  originX: number,
  originY: number,
  maxRange: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  let cx = clamp(rawX, minX, maxX);
  let cy = clamp(rawY, minY, maxY);
  if (maxRange > 0) {
    const dx = cx - originX;
    const dy = cy - originY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRange && dist > 1e-6) {
      const scale = maxRange / dist;
      cx = clamp(originX + dx * scale, minX, maxX);
      cy = clamp(originY + dy * scale, minY, maxY);
    }
  }
  clampedAimX = cx;
  clampedAimY = cy;
}

function computeClippedRayDistance(
  originX: number,
  originY: number,
  cos: number,
  sin: number,
  maxRange: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): number {
  let maxT = maxRange;
  if (cos > 1e-6) {
    maxT = Math.min(maxT, (maxX - originX) / cos);
  } else if (cos < -1e-6) {
    maxT = Math.min(maxT, (minX - originX) / cos);
  }
  if (sin > 1e-6) {
    maxT = Math.min(maxT, (maxY - originY) / sin);
  } else if (sin < -1e-6) {
    maxT = Math.min(maxT, (minY - originY) / sin);
  }
  return Math.max(0, maxT);
}

let clipMinX = Number.NEGATIVE_INFINITY;
let clipMaxX = Number.POSITIVE_INFINITY;
let clipMinY = Number.NEGATIVE_INFINITY;
let clipMaxY = Number.POSITIVE_INFINITY;
let pendingStyleActive = false;
let pendingStyleColor = 0;
let pendingStyleAlpha = 0;
const clipPolyX0 = new Float64Array(12);
const clipPolyY0 = new Float64Array(12);
const clipPolyX1 = new Float64Array(12);
const clipPolyY1 = new Float64Array(12);

function setLazyFillStyle(color: number, alpha: number): void {
  pendingStyleColor = color;
  pendingStyleAlpha = alpha;
  pendingStyleActive = true;
}

function flushLazyFillStyle(g: GraphicsLike): void {
  if (pendingStyleActive) {
    g.fillStyle(pendingStyleColor, pendingStyleAlpha);
    pendingStyleActive = false;
  }
}

function polygonArea2XY(xs: Float64Array, ys: Float64Array, count: number): number {
  if (count < 3) {
    return 0;
  }
  const x0 = xs[0]!;
  const y0 = ys[0]!;
  let area2 = 0;
  for (let i = 1; i < count - 1; i += 1) {
    const ax = xs[i]! - x0;
    const ay = ys[i]! - y0;
    const bx = xs[i + 1]! - x0;
    const by = ys[i + 1]! - y0;
    area2 += ax * by - ay * bx;
  }
  return area2;
}

function clampBetween(value: number, a: number, b: number): number {
  return a <= b ? clamp(value, a, b) : clamp(value, b, a);
}

function clipPolyAgainstMinX(
  inX: Float64Array,
  inY: Float64Array,
  inCount: number,
  boundX: number,
  outX: Float64Array,
  outY: Float64Array,
): number {
  let outCount = 0;
  let px = inX[inCount - 1]!;
  let py = inY[inCount - 1]!;
  let pIn = px >= boundX;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inX[i]!;
    const cy = inY[i]!;
    const cIn = cx >= boundX;
    if (cIn) {
      if (!pIn && cx > boundX) {
        const t = clamp01((boundX - px) / (cx - px));
        outX[outCount] = boundX;
        outY[outCount] = clampBetween(py + (cy - py) * t, py, cy);
        outCount += 1;
      }
      outX[outCount] = cx;
      outY[outCount] = cy;
      outCount += 1;
    } else if (pIn && px > boundX) {
      const t = clamp01((boundX - px) / (cx - px));
      outX[outCount] = boundX;
      outY[outCount] = clampBetween(py + (cy - py) * t, py, cy);
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyAgainstMaxX(
  inX: Float64Array,
  inY: Float64Array,
  inCount: number,
  boundX: number,
  outX: Float64Array,
  outY: Float64Array,
): number {
  let outCount = 0;
  let px = inX[inCount - 1]!;
  let py = inY[inCount - 1]!;
  let pIn = px <= boundX;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inX[i]!;
    const cy = inY[i]!;
    const cIn = cx <= boundX;
    if (cIn) {
      if (!pIn && cx < boundX) {
        const t = clamp01((boundX - px) / (cx - px));
        outX[outCount] = boundX;
        outY[outCount] = clampBetween(py + (cy - py) * t, py, cy);
        outCount += 1;
      }
      outX[outCount] = cx;
      outY[outCount] = cy;
      outCount += 1;
    } else if (pIn && px < boundX) {
      const t = clamp01((boundX - px) / (cx - px));
      outX[outCount] = boundX;
      outY[outCount] = clampBetween(py + (cy - py) * t, py, cy);
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyAgainstMinY(
  inX: Float64Array,
  inY: Float64Array,
  inCount: number,
  boundY: number,
  outX: Float64Array,
  outY: Float64Array,
): number {
  let outCount = 0;
  let px = inX[inCount - 1]!;
  let py = inY[inCount - 1]!;
  let pIn = py >= boundY;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inX[i]!;
    const cy = inY[i]!;
    const cIn = cy >= boundY;
    if (cIn) {
      if (!pIn && cy > boundY) {
        const t = clamp01((boundY - py) / (cy - py));
        outX[outCount] = clampBetween(px + (cx - px) * t, px, cx);
        outY[outCount] = boundY;
        outCount += 1;
      }
      outX[outCount] = cx;
      outY[outCount] = cy;
      outCount += 1;
    } else if (pIn && py > boundY) {
      const t = clamp01((boundY - py) / (cy - py));
      outX[outCount] = clampBetween(px + (cx - px) * t, px, cx);
      outY[outCount] = boundY;
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyAgainstMaxY(
  inX: Float64Array,
  inY: Float64Array,
  inCount: number,
  boundY: number,
  outX: Float64Array,
  outY: Float64Array,
): number {
  let outCount = 0;
  let px = inX[inCount - 1]!;
  let py = inY[inCount - 1]!;
  let pIn = py <= boundY;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inX[i]!;
    const cy = inY[i]!;
    const cIn = cy <= boundY;
    if (cIn) {
      if (!pIn && cy < boundY) {
        const t = clamp01((boundY - py) / (cy - py));
        outX[outCount] = clampBetween(px + (cx - px) * t, px, cx);
        outY[outCount] = boundY;
        outCount += 1;
      }
      outX[outCount] = cx;
      outY[outCount] = cy;
      outCount += 1;
    } else if (pIn && py < boundY) {
      const t = clamp01((boundY - py) / (cy - py));
      outX[outCount] = clampBetween(px + (cx - px) * t, px, cx);
      outY[outCount] = boundY;
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function fillQuad(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(x3) ||
    !Number.isFinite(y3)
  ) {
    return;
  }
  const qMinX = Math.min(x0, x1, x2, x3);
  const qMaxX = Math.max(x0, x1, x2, x3);
  const qMinY = Math.min(y0, y1, y2, y3);
  const qMaxY = Math.max(y0, y1, y2, y3);
  if (
    clipMinX >= clipMaxX ||
    clipMinY >= clipMaxY ||
    qMaxX <= clipMinX ||
    qMinX >= clipMaxX ||
    qMaxY <= clipMinY ||
    qMinY >= clipMaxY
  ) {
    return;
  }
  if (qMinX >= clipMinX && qMaxX <= clipMaxX && qMinY >= clipMinY && qMaxY <= clipMaxY) {
    const area2 =
      (x1 - x0) * (y2 - y0) -
      (y1 - y0) * (x2 - x0) +
      (x2 - x0) * (y3 - y0) -
      (y2 - y0) * (x3 - x0);
    if (!(Math.abs(area2) > 1e-6)) {
      return;
    }
    flushLazyFillStyle(g);
    if (hasFastFillTriangle(g)) {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
      g.fillTriangle(x0, y0, x2, y2, x3, y3);
    } else {
      clipPolyX0[0] = x0;
      clipPolyY0[0] = y0;
      clipPolyX0[1] = x1;
      clipPolyY0[1] = y1;
      clipPolyX0[2] = x2;
      clipPolyY0[2] = y2;
      clipPolyX0[3] = x3;
      clipPolyY0[3] = y3;
      fillPolyCanvas2DSplitXY(g, clipPolyX0, clipPolyY0, 4);
    }
    return;
  }
  clipPolyX0[0] = x0;
  clipPolyY0[0] = y0;
  clipPolyX0[1] = x1;
  clipPolyY0[1] = y1;
  clipPolyX0[2] = x2;
  clipPolyY0[2] = y2;
  clipPolyX0[3] = x3;
  clipPolyY0[3] = y3;
  let count = 4;
  let curX = clipPolyX0;
  let curY = clipPolyY0;
  let nextX = clipPolyX1;
  let nextY = clipPolyY1;
  if (qMinX < clipMinX) {
    count = clipPolyAgainstMinX(curX, curY, count, clipMinX, nextX, nextY);
    if (count < 3) {
      return;
    }
    const tmpX = curX;
    const tmpY = curY;
    curX = nextX;
    curY = nextY;
    nextX = tmpX;
    nextY = tmpY;
  }
  if (qMaxX > clipMaxX) {
    count = clipPolyAgainstMaxX(curX, curY, count, clipMaxX, nextX, nextY);
    if (count < 3) {
      return;
    }
    const tmpX = curX;
    const tmpY = curY;
    curX = nextX;
    curY = nextY;
    nextX = tmpX;
    nextY = tmpY;
  }
  if (qMinY < clipMinY) {
    count = clipPolyAgainstMinY(curX, curY, count, clipMinY, nextX, nextY);
    if (count < 3) {
      return;
    }
    const tmpX = curX;
    const tmpY = curY;
    curX = nextX;
    curY = nextY;
    nextX = tmpX;
    nextY = tmpY;
  }
  if (qMaxY > clipMaxY) {
    count = clipPolyAgainstMaxY(curX, curY, count, clipMaxY, nextX, nextY);
    if (count < 3) {
      return;
    }
    curX = nextX;
    curY = nextY;
  }
  if (count < 3) {
    return;
  }
  for (let i = 0; i < count; i += 1) {
    const vx = curX[i]!;
    const vy = curY[i]!;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
      return;
    }
    curX[i] = clamp(vx, clipMinX, clipMaxX);
    curY[i] = clamp(vy, clipMinY, clipMaxY);
  }
  if (!(Math.abs(polygonArea2XY(curX, curY, count)) > 1e-6)) {
    return;
  }
  flushLazyFillStyle(g);
  if (!hasFastFillTriangle(g)) {
    fillPolyCanvas2DSplitXY(g, curX, curY, count);
    return;
  }
  const ax = curX[0]!;
  const ay = curY[0]!;
  for (let i = 1; i + 1 < count; i += 1) {
    g.fillTriangle(ax, ay, curX[i]!, curY[i]!, curX[i + 1]!, curY[i + 1]!);
  }
}

function fillThickLine(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (
    !Number.isFinite(len) ||
    !(len > 1e-4) ||
    !Number.isFinite(width) ||
    !(width > 0) ||
    !Number.isFinite(alpha) ||
    !(alpha > 0)
  ) {
    return;
  }
  const invLen = (width * 0.5) / len;
  const nx = -dy * invLen;
  const ny = dx * invLen;
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
    return;
  }
  setLazyFillStyle(color, alpha);
  fillQuad(g, x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
  pendingStyleActive = false;
}

function fillThickLineStyled(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || !(len > 1e-4) || !Number.isFinite(width) || !(width > 0)) {
    return;
  }
  const invLen = (width * 0.5) / len;
  const nx = -dy * invLen;
  const ny = dx * invLen;
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
    return;
  }
  fillQuad(g, x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
}

/**
 * Zero-allocation Liang-Barsky 2D segment clipper against axis-aligned rect [minX, maxX] x [minY, maxY].
 * Writes clipped endpoints to module-level scratch scalars `clipSegX0..clipSegY1` and returns true if visible.
 */
function clipSegToRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(minX) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxY)
  ) {
    return false;
  }
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return false;
  }
  let t0 = 0;
  let t1 = 1;

  if (dx === 0) {
    if (x0 < minX || x0 > maxX) {
      return false;
    }
  } else {
    const tLeft = (minX - x0) / dx;
    const tRight = (maxX - x0) / dx;
    if (!Number.isFinite(tLeft) || !Number.isFinite(tRight)) {
      return false;
    }
    if (dx < 0) {
      if (tLeft < t1) t1 = tLeft;
      if (tRight > t0) t0 = tRight;
    } else {
      if (tLeft > t0) t0 = tLeft;
      if (tRight < t1) t1 = tRight;
    }
    if (t0 > t1) {
      return false;
    }
  }

  if (dy === 0) {
    if (y0 < minY || y0 > maxY) {
      return false;
    }
  } else {
    const tTop = (minY - y0) / dy;
    const tBot = (maxY - y0) / dy;
    if (!Number.isFinite(tTop) || !Number.isFinite(tBot)) {
      return false;
    }
    if (dy < 0) {
      if (tTop < t1) t1 = tTop;
      if (tBot > t0) t0 = tBot;
    } else {
      if (tTop > t0) t0 = tTop;
      if (tBot < t1) t1 = tBot;
    }
    if (t0 > t1) {
      return false;
    }
  }

  const cx0 = x0 + dx * t0;
  const cy0 = y0 + dy * t0;
  const cx1 = x0 + dx * t1;
  const cy1 = y0 + dy * t1;
  if (
    !Number.isFinite(cx0) ||
    !Number.isFinite(cy0) ||
    !Number.isFinite(cx1) ||
    !Number.isFinite(cy1)
  ) {
    return false;
  }
  const clippedLen = Math.hypot(cx1 - cx0, cy1 - cy0);
  if (!Number.isFinite(clippedLen) || clippedLen < 0.5) {
    return false;
  }
  clipSegX0 = cx0;
  clipSegY0 = cy0;
  clipSegX1 = cx1;
  clipSegY1 = cy1;
  return true;
}

function fillClippedThickLineStyled(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  clipMinX: number,
  clipMaxX: number,
  clipMinY: number,
  clipMaxY: number,
): void {
  if (clipSegToRect(x0, y0, x1, y1, clipMinX, clipMaxX, clipMinY, clipMaxY)) {
    fillThickLineStyled(g, clipSegX0, clipSegY0, clipSegX1, clipSegY1, width);
  }
}

function fillClippedPolyRing(
  g: GraphicsLike,
  cx: number,
  cy: number,
  r: number,
  width: number,
  table: Float32Array,
  dashStride: number,
  clipMinX: number,
  clipMaxX: number,
  clipMinY: number,
  clipMaxY: number,
): void {
  if (!(r > 0) || !(width > 0)) {
    return;
  }
  const count = table.length >> 1;
  if (count < 3) {
    return;
  }
  const stride = Math.max(1, Math.trunc(dashStride));

  for (let i = 0; i < count; i += stride) {
    const next = i + 1 < count ? i + 1 : 0;
    const ux0 = table[i * 2]!;
    const uy0 = table[i * 2 + 1]!;
    const ux1 = table[next * 2]!;
    const uy1 = table[next * 2 + 1]!;
    if (
      clipSegToRect(
        cx + ux0 * r,
        cy + uy0 * r,
        cx + ux1 * r,
        cy + uy1 * r,
        clipMinX,
        clipMaxX,
        clipMinY,
        clipMaxY,
      )
    ) {
      fillThickLineStyled(g, clipSegX0, clipSegY0, clipSegX1, clipSegY1, width);
    }
  }
}

function fillDashedArcStyled(
  g: GraphicsLike,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  dashCount: number,
  width: number,
): void {
  if (!(r > 0) || !(width > 0) || dashCount < 1) {
    return;
  }
  const span = endAngle - startAngle;
  if (Math.abs(span) <= 1e-5) {
    return;
  }
  const slotSpan = span / dashCount;
  const dashRatio = 0.62;
  const halfW = width * 0.5;
  const innerR = Math.max(0.5, r - halfW);
  const outerR = r + halfW;

  for (let i = 0; i < dashCount; i += 1) {
    const a0 = startAngle + (i + (1 - dashRatio) * 0.5) * slotSpan;
    const a1 = a0 + slotSpan * dashRatio;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    fillQuad(
      g,
      cx + c0 * innerR,
      cy + s0 * innerR,
      cx + c0 * outerR,
      cy + s0 * outerR,
      cx + c1 * outerR,
      cy + s1 * outerR,
      cx + c1 * innerR,
      cy + s1 * innerR,
    );
  }
}

function fillDashedArc(
  g: GraphicsLike,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  dashCount: number,
  width: number,
  color: number,
  alpha: number,
): void {
  if (!Number.isFinite(alpha) || !(alpha > 0)) {
    return;
  }
  setLazyFillStyle(color, alpha);
  fillDashedArcStyled(g, cx, cy, r, startAngle, endAngle, dashCount, width);
  pendingStyleActive = false;
}

function fillChevronStyled(
  g: GraphicsLike,
  tipX: number,
  tipY: number,
  dirX: number,
  dirY: number,
  perpX: number,
  perpY: number,
  wingBack: number,
  wingSpan: number,
  thickness: number,
): void {
  const leftX = tipX - dirX * wingBack + perpX * wingSpan;
  const leftY = tipY - dirY * wingBack + perpY * wingSpan;
  const rightX = tipX - dirX * wingBack - perpX * wingSpan;
  const rightY = tipY - dirY * wingBack - perpY * wingSpan;
  fillThickLineStyled(g, leftX, leftY, tipX, tipY, thickness);
  fillThickLineStyled(g, rightX, rightY, tipX, tipY, thickness);
}

function fillChevron(
  g: GraphicsLike,
  tipX: number,
  tipY: number,
  dirX: number,
  dirY: number,
  perpX: number,
  perpY: number,
  wingBack: number,
  wingSpan: number,
  thickness: number,
  color: number,
  alpha: number,
): void {
  if (!Number.isFinite(alpha) || !(alpha > 0)) {
    return;
  }
  setLazyFillStyle(color, alpha);
  fillChevronStyled(g, tipX, tipY, dirX, dirY, perpX, perpY, wingBack, wingSpan, thickness);
  pendingStyleActive = false;
}

function drawDelayedMortarPreview(
  g: GraphicsLike,
  turretX: number,
  turretY: number,
  rawAimX: number,
  rawAimY: number,
  minX: number,
  maxX: number,
  minY: number,
  defenseLineY: number,
  maxDefenseMortarY: number,
  range: number,
  blastRadius: number,
  inRedline: boolean,
  overheated: boolean,
  effFlash: number,
  pulse01: number,
): void {
  clampPointWithinBounds(
    rawAimX,
    rawAimY,
    turretX,
    turretY,
    range,
    minX,
    maxX,
    minY,
    maxDefenseMortarY,
  );
  const landX = clampedAimX;
  const landY = clampedAimY;
  const blastR = clamp(finitePositiveRangeOr(blastRadius, DEFAULT_BLAST_RADIUS), 14, 400);

  // Clip centerlines against [minX+3, maxX-3] x [max(minY, clipMinY)+2.4, defenseLineY-6.4] so even +/-2.3px
  // dark-backed thick-line vertices stay strictly inside [minX, maxX] x [clipMinY, defenseLineY-4] without shifting landY.
  const localClipMinX = minX + 3;
  const localClipMaxX = maxX - 3;
  const localClipMinY = Math.max(minY, clipMinY) + 2.4;
  const localClipMaxY = defenseLineY - 6.4;
  const hasClipRect = localClipMinX < localClipMaxX && localClipMinY < localClipMaxY;

  const baseColor = overheated
    ? lerpColorHex(COLOR_OVERHEAT_STEADY, COLOR_OVERHEAT_FLASH, effFlash)
    : inRedline
      ? lerpColorHex(COLOR_REDLINE_STEADY, COLOR_REDLINE_FLASH, effFlash)
      : lerpColorHex(COLOR_MORTAR_STEADY, COLOR_MORTAR_FLASH, effFlash);
  const ringAlpha = computePulseAlpha(0.86, 0.06, 0.06, effFlash, pulse01);
  const tickAlpha = computePulseAlpha(0.88, 0.06, 0.04, effFlash, pulse01);

  const perimIn = Math.max(6, blastR - 6);
  const perimOut = blastR + 4;
  const diamondMaxY = Math.max(minY, defenseLineY - 4);
  const dx = turretX - landX;
  const dy = turretY - landY;
  const dist = Math.hypot(dx, dy);
  const hasArcTick =
    hasClipRect &&
    dist > blastR + 28 &&
    clipSegToRect(
      landX + (dx / dist) * (blastR + 12),
      landY + (dy / dist) * (blastR + 12),
      landX + (dx / dist) * (blastR + 22),
      landY + (dy / dist) * (blastR + 22),
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
  const arcX0 = clipSegX0;
  const arcY0 = clipSegY0;
  const arcX1 = clipSegX1;
  const arcY1 = clipSegY1;

  // Pass 1: Batched 0x0d1015 dark backing underneath dashed ring, cardinal ticks, drop diamond & incoming arc tick
  setLazyFillStyle(AIM_PREVIEW_BACKING_COLOR, AIM_PREVIEW_BACKING_ALPHA);
  if (hasClipRect) {
    fillClippedPolyRing(
      g,
      landX,
      landY,
      blastR,
      2.6 + AIM_PREVIEW_BACKING_PAD_PX,
      UNIT_CIRCLE_24,
      2,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
    fillClippedThickLineStyled(
      g,
      landX - perimOut,
      landY,
      landX - perimIn,
      landY,
      2.2 + AIM_PREVIEW_BACKING_PAD_PX,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
    fillClippedThickLineStyled(
      g,
      landX + perimIn,
      landY,
      landX + perimOut,
      landY,
      2.2 + AIM_PREVIEW_BACKING_PAD_PX,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
    fillClippedThickLineStyled(
      g,
      landX,
      landY - perimOut,
      landX,
      landY - perimIn,
      2.2 + AIM_PREVIEW_BACKING_PAD_PX,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
    fillClippedThickLineStyled(
      g,
      landX,
      landY + perimIn,
      landX,
      landY + perimOut,
      2.2 + AIM_PREVIEW_BACKING_PAD_PX,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
  }
  const backDiamondR = 3.0 + AIM_PREVIEW_BACKING_PAD_PX * 0.5;
  fillQuad(
    g,
    clamp(landX, minX, maxX),
    clamp(landY - backDiamondR, minY, diamondMaxY),
    clamp(landX + backDiamondR, minX, maxX),
    clamp(landY, minY, diamondMaxY),
    clamp(landX, minX, maxX),
    clamp(landY + backDiamondR, minY, diamondMaxY),
    clamp(landX - backDiamondR, minX, maxX),
    clamp(landY, minY, diamondMaxY),
  );
  if (hasArcTick) {
    fillThickLineStyled(g, arcX0, arcY0, arcX1, arcY1, 2.0 + AIM_PREVIEW_BACKING_PAD_PX);
  }

  // Pass 2: Foreground dashed blast-radius landing preview ring (exact blastRadius, clipped cleanly to highway rect)
  if (hasClipRect) {
    setLazyFillStyle(baseColor, ringAlpha);
    fillClippedPolyRing(
      g,
      landX,
      landY,
      blastR,
      2.6,
      UNIT_CIRCLE_24,
      2,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
  }

  // 2. Four cardinal perimeter bracket ticks at exact blastRadius boundary (clipped to highway rect)
  setLazyFillStyle(baseColor, tickAlpha);
  if (hasClipRect) {
    fillClippedThickLineStyled(
      g,
      landX - perimOut,
      landY,
      landX - perimIn,
      landY,
      2.2,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
    fillClippedThickLineStyled(
      g,
      landX + perimIn,
      landY,
      landX + perimOut,
      landY,
      2.2,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
    fillClippedThickLineStyled(
      g,
      landX,
      landY - perimOut,
      landX,
      landY - perimIn,
      2.2,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
    fillClippedThickLineStyled(
      g,
      landX,
      landY + perimIn,
      landX,
      landY + perimOut,
      2.2,
      localClipMinX,
      localClipMaxX,
      localClipMinY,
      localClipMaxY,
    );
  }

  // 3. Surgical drop center diamond (avoids redundant +-3.5..11px cross arms behind generic reticle;
  //    clamped strictly inside highway rect so edge/corner aims never protrude outside guardrails/HUD)
  fillQuad(
    g,
    clamp(landX, minX, maxX),
    clamp(landY - 3.0, minY, diamondMaxY),
    clamp(landX + 3.0, minX, maxX),
    clamp(landY, minY, diamondMaxY),
    clamp(landX, minX, maxX),
    clamp(landY + 3.0, minY, diamondMaxY),
    clamp(landX - 3.0, minX, maxX),
    clamp(landY, minY, diamondMaxY),
  );

  // 4. Subtle incoming arc indicator ticks toward turret origin (clipped to highway rect)
  if (hasArcTick) {
    fillThickLine(g, arcX0, arcY0, arcX1, arcY1, 2.0, baseColor, ringAlpha);
  }
}

function drawBreachScatterPreview(
  g: GraphicsLike,
  turretX: number,
  turretY: number,
  rawAimX: number,
  rawAimY: number,
  aimAngle: number,
  minX: number,
  maxX: number,
  minY: number,
  maxCursorY: number,
  range: number,
  optimalRangeMax: number,
  heatRatio: number,
  spreadRad: number | undefined,
  heatSpreadRad: number,
  inRedline: boolean,
  overheated: boolean,
  effFlash: number,
  pulse01: number,
): void {
  const baseHalfRad =
    spreadRad !== undefined && Number.isFinite(spreadRad) && spreadRad >= 0
      ? spreadRad
      : BREACH_SCATTER_BASE_HALF_RAD;
  const coneHalfRad = clamp(
    baseHalfRad + heatRatio * heatSpreadRad,
    0.05,
    Math.PI * 0.42,
  );
  const sweetSpotR = clamp(
    finitePositiveRangeOr(optimalRangeMax, DEFAULT_OPTIMAL_RANGE),
    40,
    Math.max(60, range),
  );

  const coneColor = overheated
    ? lerpColorHex(COLOR_OVERHEAT_STEADY, COLOR_OVERHEAT_FLASH, effFlash)
    : inRedline
      ? lerpColorHex(COLOR_REDLINE_STEADY, COLOR_REDLINE_FLASH, effFlash)
      : lerpColorHex(COLOR_SCATTER_STEADY, COLOR_SCATTER_FLASH, effFlash);
  const arcColor = overheated
    ? coneColor
    : lerpColorHex(COLOR_SCATTER_ARC_STEADY, COLOR_SCATTER_ARC_FLASH, effFlash);

  const coneAlpha = computePulseAlpha(0.8, 0.08, 0.06, effFlash, pulse01);
  const arcAlpha = computePulseAlpha(0.84, 0.08, 0.06, effFlash, pulse01);

  const clampedAimAngle = clamp(aimAngle, MIN_AIM_ANGLE, MAX_AIM_ANGLE);
  const leftAngle = Math.max(MIN_AIM_ANGLE, clampedAimAngle - coneHalfRad);
  const rightAngle = Math.min(MAX_AIM_ANGLE, clampedAimAngle + coneHalfRad);
  const lCos = Math.cos(leftAngle);
  const lSin = Math.sin(leftAngle);
  const rCos = Math.cos(rightAngle);
  const rSin = Math.sin(rightAngle);

  const lPerpX = -lSin;
  const lPerpY = lCos;
  const rPerpX = -rSin;
  const rPerpY = rCos;

  clampPointWithinBounds(rawAimX, rawAimY, turretX, turretY, range, minX, maxX, minY, maxCursorY);
  const cx = clampedAimX;
  const cy = clampedAimY;
  const cos = Math.cos(aimAngle);
  const sin = Math.sin(aimAngle);
  const perpX = -sin;
  const perpY = cos;
  const scatterIn = overheated ? 23 : 16;
  const scatterOut = overheated ? 27 : 20;

  // Pass 1: Batched 0x0d1015 dark backing underneath spread-cone ticks, sweet-spot arc, caliper serifs & cursor ticks
  setLazyFillStyle(AIM_PREVIEW_BACKING_COLOR, AIM_PREVIEW_BACKING_ALPHA);
  for (let s = 0; s < 3; s += 1) {
    const r0 = sweetSpotR * (0.28 + s * 0.26);
    const r1 = sweetSpotR * (0.42 + s * 0.26);
    const segEnd = s === 2 ? sweetSpotR : r1;
    fillThickLineStyled(
      g,
      turretX + lCos * r0,
      turretY + lSin * r0,
      turretX + lCos * segEnd,
      turretY + lSin * segEnd,
      2.2 + AIM_PREVIEW_BACKING_PAD_PX,
    );
    fillThickLineStyled(
      g,
      turretX + rCos * r0,
      turretY + rSin * r0,
      turretX + rCos * segEnd,
      turretY + rSin * segEnd,
      2.2 + AIM_PREVIEW_BACKING_PAD_PX,
    );
  }
  fillDashedArcStyled(
    g,
    turretX,
    turretY,
    sweetSpotR,
    leftAngle,
    rightAngle,
    5,
    2.4 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    turretX + lCos * sweetSpotR,
    turretY + lSin * sweetSpotR,
    turretX + lCos * sweetSpotR - lPerpX * 7,
    turretY + lSin * sweetSpotR - lPerpY * 7,
    2.2 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    turretX + rCos * sweetSpotR,
    turretY + rSin * sweetSpotR,
    turretX + rCos * sweetSpotR + rPerpX * 7,
    turretY + rSin * sweetSpotR + rPerpY * 7,
    2.2 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    cx + perpX * scatterIn - cos * 5,
    cy + perpY * scatterIn - sin * 5,
    cx + perpX * scatterOut + cos * 6,
    cy + perpY * scatterOut + sin * 6,
    2.2 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    cx - perpX * scatterIn - cos * 5,
    cy - perpY * scatterIn - sin * 5,
    cx - perpX * scatterOut + cos * 6,
    cy - perpY * scatterOut + sin * 6,
    2.2 + AIM_PREVIEW_BACKING_PAD_PX,
  );

  // Pass 2: Foreground spread-cone directional ticks, dashed sweet-spot arc, caliper serifs & cursor ticks
  setLazyFillStyle(coneColor, coneAlpha);
  for (let s = 0; s < 3; s += 1) {
    const r0 = sweetSpotR * (0.28 + s * 0.26);
    const r1 = sweetSpotR * (0.42 + s * 0.26);
    const segEnd = s === 2 ? sweetSpotR : r1;
    fillThickLineStyled(
      g,
      turretX + lCos * r0,
      turretY + lSin * r0,
      turretX + lCos * segEnd,
      turretY + lSin * segEnd,
      2.2,
    );
    fillThickLineStyled(
      g,
      turretX + rCos * r0,
      turretY + rSin * r0,
      turretX + rCos * segEnd,
      turretY + rSin * segEnd,
      2.2,
    );
  }

  // 2. Subtle dashed optimal-range (sweet-spot) arc centered on turret within aim cone
  fillDashedArc(g, turretX, turretY, sweetSpotR, leftAngle, rightAngle, 5, 2.4, arcColor, arcAlpha);

  // Inward caliper serifs anchoring the sweet-spot arc ends & cursor twin directional spread ticks
  setLazyFillStyle(coneColor, coneAlpha);
  fillThickLineStyled(
    g,
    turretX + lCos * sweetSpotR,
    turretY + lSin * sweetSpotR,
    turretX + lCos * sweetSpotR - lPerpX * 7,
    turretY + lSin * sweetSpotR - lPerpY * 7,
    2.2,
  );
  fillThickLineStyled(
    g,
    turretX + rCos * sweetSpotR,
    turretY + rSin * sweetSpotR,
    turretX + rCos * sweetSpotR + rPerpX * 7,
    turretY + rSin * sweetSpotR + rPerpY * 7,
    2.2,
  );
  fillThickLineStyled(
    g,
    cx + perpX * scatterIn - cos * 5,
    cy + perpY * scatterIn - sin * 5,
    cx + perpX * scatterOut + cos * 6,
    cy + perpY * scatterOut + sin * 6,
    2.2,
  );
  fillThickLineStyled(
    g,
    cx - perpX * scatterIn - cos * 5,
    cy - perpY * scatterIn - sin * 5,
    cx - perpX * scatterOut + cos * 6,
    cy - perpY * scatterOut + sin * 6,
    2.2,
  );
}

function drawReturningBladePreview(
  g: GraphicsLike,
  turretX: number,
  turretY: number,
  rawAimX: number,
  rawAimY: number,
  minX: number,
  maxX: number,
  minY: number,
  maxDefenseBladeY: number,
  range: number,
  blastRadius: number,
  shotsFired: number,
  inRedline: boolean,
  overheated: boolean,
  effFlash: number,
  pulse01: number,
): void {
  clampPointWithinBounds(
    rawAimX,
    rawAimY,
    turretX,
    turretY,
    range,
    minX,
    maxX,
    minY,
    maxDefenseBladeY,
  );
  const apexX = clampedAimX;
  const apexY = clampedAimY;

  const outColor = overheated
    ? lerpColorHex(COLOR_OVERHEAT_STEADY, COLOR_OVERHEAT_FLASH, effFlash)
    : inRedline
      ? lerpColorHex(COLOR_REDLINE_STEADY, COLOR_REDLINE_FLASH, effFlash)
      : lerpColorHex(COLOR_BLADE_OUT_STEADY, COLOR_BLADE_OUT_FLASH, effFlash);
  const retColor = overheated
    ? outColor
    : lerpColorHex(COLOR_BLADE_RET_STEADY, COLOR_BLADE_RET_FLASH, effFlash);

  const outAlpha = computePulseAlpha(0.78, 0.08, 0.06, effFlash, pulse01);
  const retAlpha = computePulseAlpha(0.82, 0.08, 0.08, effFlash, pulse01);

  // 1. Apex turnaround diamond bracket centered on clamped apex (clears r=10px reticle >=11.8px & r=18px overheat ring >=20.5px including +2px backing)
  const d = overheated ? 32.5 : 21;
  const arm = 6.5;

  // 2. Subtle dotted/dashed curved return flank indicator showing 134% return sweep path
  const chordX = turretX - apexX;
  const chordY = turretY - apexY;
  const chordLen = Math.hypot(chordX, chordY);
  const midX = minX * 0.5 + maxX * 0.5;
  const normalizedShots = Number.isFinite(shotsFired) ? Math.trunc(shotsFired) : 0;
  const flankSign =
    Math.abs(apexX - midX) > 10
      ? apexX > midX
        ? -1
        : 1
      : normalizedShots % 2 === 0
        ? 1
        : -1;
  const perpX = chordLen > 1e-4 ? -chordY / chordLen : 1;
  const perpY = chordLen > 1e-4 ? chordX / chordLen : 0;
  const bladeWidth = finitePositiveRangeOr(blastRadius, DEFAULT_BLADE_WIDTH);
  const peakArc = flankSign * Math.min(bladeWidth * 0.85, BLADE_MAX_FLANK_ARC);
  const bladeRadius = clamp(bladeWidth * 0.55, 7.5, 18);
  const padMinX = minX + bladeRadius;
  const padMaxX = Math.max(padMinX, maxX - bladeRadius);

  const apexClearR = overheated ? 24 : 15;
  const dashCount = 7;

  // Pass 1: Batched 0x0d1015 dark backing underneath apex diamond, outbound ticks, curved return dashes & chevron
  setLazyFillStyle(AIM_PREVIEW_BACKING_COLOR, AIM_PREVIEW_BACKING_ALPHA);
  const backDiamondW = 2.2 + AIM_PREVIEW_BACKING_PAD_PX;
  fillThickLineStyled(g, apexX - arm, apexY - d + arm, apexX, apexY - d, backDiamondW);
  fillThickLineStyled(g, apexX, apexY - d, apexX + arm, apexY - d + arm, backDiamondW);
  fillThickLineStyled(g, apexX + d - arm, apexY - arm, apexX + d, apexY, backDiamondW);
  fillThickLineStyled(g, apexX + d, apexY, apexX + d - arm, apexY + arm, backDiamondW);
  fillThickLineStyled(g, apexX + arm, apexY + d - arm, apexX, apexY + d, backDiamondW);
  fillThickLineStyled(g, apexX, apexY + d, apexX - arm, apexY + d - arm, backDiamondW);
  fillThickLineStyled(g, apexX - d + arm, apexY + arm, apexX - d, apexY, backDiamondW);
  fillThickLineStyled(g, apexX - d, apexY, apexX - d + arm, apexY - arm, backDiamondW);

  if (chordLen > 48) {
    const ox = -chordX / chordLen;
    const oy = -chordY / chordLen;
    const maxOutboundDist = chordLen - apexClearR;
    for (let k = 0; k < 3; k += 1) {
      const dist0 = chordLen * (0.28 + k * 0.18);
      const dist1 = Math.min(dist0 + 12, maxOutboundDist);
      if (dist1 - dist0 < 3) {
        continue;
      }
      fillThickLineStyled(
        g,
        turretX + ox * dist0,
        turretY + oy * dist0,
        turretX + ox * dist1,
        turretY + oy * dist1,
        1.8 + AIM_PREVIEW_BACKING_PAD_PX,
      );
    }
  }

  for (let i = 0; i < dashCount; i += 1) {
    const t0 = 0.08 + i * 0.118;
    const t1 = t0 + 0.068;
    const arc0 = 4 * t0 * (1 - t0);
    const arc1 = 4 * t1 * (1 - t1);
    let x0 = clamp(apexX + chordX * t0 + perpX * peakArc * arc0, padMinX, padMaxX);
    let y0 = apexY + chordY * t0 + perpY * peakArc * arc0;
    const x1 = clamp(apexX + chordX * t1 + perpX * peakArc * arc1, padMinX, padMaxX);
    const y1 = apexY + chordY * t1 + perpY * peakArc * arc1;
    const d1Apex = Math.hypot(x1 - apexX, y1 - apexY);
    if (d1Apex <= apexClearR) {
      continue;
    }
    const d0Apex = Math.hypot(x0 - apexX, y0 - apexY);
    if (d0Apex < apexClearR) {
      const segDx0 = x1 - x0;
      const segDy0 = y1 - y0;
      const segLen0 = Math.hypot(segDx0, segDy0);
      if (segLen0 <= 1e-4) {
        continue;
      }
      const trim = Math.min(0.95, (apexClearR - d0Apex) / Math.max(1e-4, d1Apex - d0Apex));
      x0 += segDx0 * trim;
      y0 += segDy0 * trim;
      if (Math.hypot(x1 - x0, y1 - y0) < 2.5) {
        continue;
      }
    }
    fillThickLineStyled(g, x0, y0, x1, y1, 2.4 + AIM_PREVIEW_BACKING_PAD_PX);

    if (i === 3 && d1Apex > apexClearR + 7) {
      const segDx = x1 - x0;
      const segDy = y1 - y0;
      const segLen = Math.hypot(segDx, segDy);
      if (segLen > 1e-4) {
        const sx = segDx / segLen;
        const sy = segDy / segLen;
        fillChevronStyled(g, x1, y1, sx, sy, -sy, sx, 6, 5, 2.2 + AIM_PREVIEW_BACKING_PAD_PX);
      }
    }
  }

  // Pass 2: Foreground apex turnaround diamond + outbound guide ticks
  setLazyFillStyle(outColor, outAlpha);
  // Top vertex corner
  fillThickLineStyled(g, apexX - arm, apexY - d + arm, apexX, apexY - d, 2.2);
  fillThickLineStyled(g, apexX, apexY - d, apexX + arm, apexY - d + arm, 2.2);
  // Right vertex corner
  fillThickLineStyled(g, apexX + d - arm, apexY - arm, apexX + d, apexY, 2.2);
  fillThickLineStyled(g, apexX + d, apexY, apexX + d - arm, apexY + arm, 2.2);
  // Bottom vertex corner
  fillThickLineStyled(g, apexX + arm, apexY + d - arm, apexX, apexY + d, 2.2);
  fillThickLineStyled(g, apexX, apexY + d, apexX - arm, apexY + d - arm, 2.2);
  // Left vertex corner
  fillThickLineStyled(g, apexX - d + arm, apexY + arm, apexX - d, apexY, 2.2);
  fillThickLineStyled(g, apexX - d, apexY, apexX - d + arm, apexY - arm, 2.2);

  // Subtle outbound guide ticks along direct line (clipped outside apex cursor/overheat clearance)
  if (chordLen > 48) {
    const ox = -chordX / chordLen;
    const oy = -chordY / chordLen;
    const maxOutboundDist = chordLen - apexClearR;
    for (let k = 0; k < 3; k += 1) {
      const dist0 = chordLen * (0.28 + k * 0.18);
      const dist1 = Math.min(dist0 + 12, maxOutboundDist);
      if (dist1 - dist0 < 3) {
        continue;
      }
      fillThickLineStyled(
        g,
        turretX + ox * dist0,
        turretY + oy * dist0,
        turretX + ox * dist1,
        turretY + oy * dist1,
        1.8,
      );
    }
  }

  // Hot 134% curved return flank dashes from apex back toward turret (respecting apex cursor/overheat clearance)
  setLazyFillStyle(retColor, retAlpha);
  for (let i = 0; i < dashCount; i += 1) {
    const t0 = 0.08 + i * 0.118;
    const t1 = t0 + 0.068;
    const arc0 = 4 * t0 * (1 - t0);
    const arc1 = 4 * t1 * (1 - t1);
    let x0 = clamp(apexX + chordX * t0 + perpX * peakArc * arc0, padMinX, padMaxX);
    let y0 = apexY + chordY * t0 + perpY * peakArc * arc0;
    const x1 = clamp(apexX + chordX * t1 + perpX * peakArc * arc1, padMinX, padMaxX);
    const y1 = apexY + chordY * t1 + perpY * peakArc * arc1;
    const d1Apex = Math.hypot(x1 - apexX, y1 - apexY);
    if (d1Apex <= apexClearR) {
      continue;
    }
    const d0Apex = Math.hypot(x0 - apexX, y0 - apexY);
    if (d0Apex < apexClearR) {
      const segDx0 = x1 - x0;
      const segDy0 = y1 - y0;
      const segLen0 = Math.hypot(segDx0, segDy0);
      if (segLen0 <= 1e-4) {
        continue;
      }
      const trim = Math.min(0.95, (apexClearR - d0Apex) / Math.max(1e-4, d1Apex - d0Apex));
      x0 += segDx0 * trim;
      y0 += segDy0 * trim;
      if (Math.hypot(x1 - x0, y1 - y0) < 2.5) {
        continue;
      }
    }
    fillThickLineStyled(g, x0, y0, x1, y1, 2.4);

    // Return-direction arrowhead chevron on mid-return dash (only when outside apex clearance)
    if (i === 3 && d1Apex > apexClearR + 7) {
      const segDx = x1 - x0;
      const segDy = y1 - y0;
      const segLen = Math.hypot(segDx, segDy);
      if (segLen > 1e-4) {
        const sx = segDx / segLen;
        const sy = segDy / segLen;
        fillChevronStyled(g, x1, y1, sx, sy, -sy, sx, 6, 5, 2.2);
      }
    }
  }
}

function drawFlankingSpreadTicks(
  g: GraphicsLike,
  turretX: number,
  turretY: number,
  cursorX: number,
  cursorY: number,
  aimAngle: number,
  spreadRad: number,
  minX: number,
  maxX: number,
  minY: number,
  maxRayY: number,
  range: number,
  clearR: number,
  segmentCount: number,
  maxSegLen: number,
  segRatio: number,
  thickness: number,
  pass: 'backing' | 'foreground',
): void {
  if (!(spreadRad > 1e-4) || !(thickness > 0) || segmentCount < 1) {
    return;
  }
  const vx = cursorX - turretX;
  const vy = cursorY - turretY;
  const backThickness = thickness + AIM_PREVIEW_BACKING_PAD_PX;
  const exclRadius = clearR + backThickness * 0.6;
  const exclRadiusSq = exclRadius * exclRadius;
  const startD = 58;
  const drawWidth = pass === 'backing' ? backThickness : thickness;
  const clampedAim = clamp(aimAngle, MIN_AIM_ANGLE, MAX_AIM_ANGLE);

  for (let side = -1; side <= 1; side += 2) {
    const flankAngle = clamp(clampedAim + side * spreadRad, MIN_AIM_ANGLE, MAX_AIM_ANGLE);
    if (Math.abs(flankAngle - clampedAim) < 1e-4) {
      continue;
    }
    const fCos = Math.cos(flankAngle);
    const fSin = Math.sin(flankAngle);
    const clippedDist = computeClippedRayDistance(
      turretX,
      turretY,
      fCos,
      fSin,
      range,
      minX,
      maxX,
      minY,
      maxRayY,
    );
    if (clippedDist <= startD + 14) {
      continue;
    }
    const spanD = clippedDist - startD;
    const stepD = spanD / segmentCount;
    const segLen = Math.min(maxSegLen, stepD * segRatio);
    if (segLen < 4) {
      continue;
    }

    const fCursorDist = vx * fCos + vy * fSin;
    const fCursorPerp = Math.abs(-vx * fSin + vy * fCos);
    const hasExcl = fCursorPerp < exclRadius;
    const halfChord = hasExcl
      ? Math.sqrt(Math.max(0, exclRadiusSq - fCursorPerp * fCursorPerp))
      : 0;
    const exclMin = fCursorDist - halfChord;
    const exclMax = fCursorDist + halfChord;

    for (let i = 0; i < segmentCount; i += 1) {
      const d0 = startD + i * stepD;
      const d1 = Math.min(clippedDist, d0 + segLen);
      if (d1 - d0 < 4) {
        continue;
      }
      if (!hasExcl || d1 <= exclMin || d0 >= exclMax) {
        fillThickLineStyled(
          g,
          turretX + fCos * d0,
          turretY + fSin * d0,
          turretX + fCos * d1,
          turretY + fSin * d1,
          drawWidth,
        );
      } else {
        const leftEnd = Math.min(d1, exclMin);
        if (leftEnd - d0 >= 4) {
          fillThickLineStyled(
            g,
            turretX + fCos * d0,
            turretY + fSin * d0,
            turretX + fCos * leftEnd,
            turretY + fSin * leftEnd,
            drawWidth,
          );
        }
        const rightStart = Math.max(d0, exclMax);
        if (d1 - rightStart >= 4) {
          fillThickLineStyled(
            g,
            turretX + fCos * rightStart,
            turretY + fSin * rightStart,
            turretX + fCos * d1,
            turretY + fSin * d1,
            drawWidth,
          );
        }
      }
    }
  }
}

function drawEscalatingLancePreview(
  g: GraphicsLike,
  turretX: number,
  turretY: number,
  rawAimX: number,
  rawAimY: number,
  aimAngle: number,
  minX: number,
  maxX: number,
  minY: number,
  maxCursorY: number,
  range: number,
  spreadRad: number,
  inRedline: boolean,
  overheated: boolean,
  effFlash: number,
  pulse01: number,
): void {
  const cos = Math.cos(aimAngle);
  const sin = Math.sin(aimAngle);
  const perpX = -sin;
  const perpY = cos;

  const railColor = overheated
    ? lerpColorHex(COLOR_OVERHEAT_STEADY, COLOR_OVERHEAT_FLASH, effFlash)
    : inRedline
      ? lerpColorHex(COLOR_LANCE_GOLD_STEADY, COLOR_LANCE_GOLD_FLASH, effFlash)
      : lerpColorHex(COLOR_LANCE_COOL_STEADY, COLOR_LANCE_COOL_FLASH, effFlash);
  const coreColor = overheated
    ? railColor
    : inRedline
      ? lerpColorHex(COLOR_LANCE_CORE_GOLD_STEADY, COLOR_LANCE_CORE_GOLD_FLASH, effFlash)
      : railColor;

  const railAlpha = computePulseAlpha(0.8, 0.08, 0.08, effFlash, pulse01);
  const coreAlpha = computePulseAlpha(0.84, 0.08, 0.06, effFlash, pulse01);

  clampPointWithinBounds(rawAimX, rawAimY, turretX, turretY, range, minX, maxX, minY, maxCursorY);
  const cursorX = clampedAimX;
  const cursorY = clampedAimY;
  const cursorDist = (cursorX - turretX) * cos + (cursorY - turretY) * sin;
  const cursorPerp = Math.abs(-(cursorX - turretX) * sin + (cursorY - turretY) * cos);
  const clearR = overheated ? 23 : 14;
  const railThickness = inRedline ? 2.4 : 2.0;
  const backRailThickness = railThickness + AIM_PREVIEW_BACKING_PAD_PX;
  const exclRadius = clearR + backRailThickness * 0.6;
  const hasExclusion = cursorPerp < exclRadius;
  const halfChord = hasExclusion
    ? Math.sqrt(Math.max(0, exclRadius * exclRadius - cursorPerp * cursorPerp))
    : 0;
  const exclMin = cursorDist - halfChord;
  const exclMax = cursorDist + halfChord;

  const clippedDist = computeClippedRayDistance(
    turretX,
    turretY,
    cos,
    sin,
    range,
    minX,
    maxX,
    minY,
    maxCursorY + CURSOR_DEFENSE_MARGIN,
  );
  const startD = 54;
  const endD = Math.max(startD + 40, clippedDist);
  const spanD = endD - startD;

  // 1. Crisp long segmented piercing rail ticks along the aim axis (clipped outside cursor/overheat exclusion zone)
  const segmentCount = 7;
  const stepD = spanD / segmentCount;
  const segLen = Math.min(28, stepD * 0.56);
  const chevronOffset = overheated ? 31 : 23;

  // Pass 1: Batched 0x0d1015 dark backing underneath rail ticks, capacitor hash ticks & cursor spearhead chevron
  setLazyFillStyle(AIM_PREVIEW_BACKING_COLOR, AIM_PREVIEW_BACKING_ALPHA);
  for (let i = 0; i < segmentCount; i += 1) {
    const d0 = startD + i * stepD;
    const d1 = d0 + segLen;
    if (!hasExclusion || d1 <= exclMin || d0 >= exclMax) {
      fillThickLineStyled(
        g,
        turretX + cos * d0,
        turretY + sin * d0,
        turretX + cos * d1,
        turretY + sin * d1,
        backRailThickness,
      );
    } else {
      const leftEnd = Math.min(d1, exclMin);
      if (leftEnd - d0 >= 4) {
        fillThickLineStyled(
          g,
          turretX + cos * d0,
          turretY + sin * d0,
          turretX + cos * leftEnd,
          turretY + sin * leftEnd,
          backRailThickness,
        );
      }
      const rightStart = Math.max(d0, exclMax);
      if (d1 - rightStart >= 4) {
        fillThickLineStyled(
          g,
          turretX + cos * rightStart,
          turretY + sin * rightStart,
          turretX + cos * d1,
          turretY + sin * d1,
          backRailThickness,
        );
      }
    }
    if (i % 2 === 1) {
      const midD = d0 * 0.5 + d1 * 0.5;
      if (!hasExclusion || Math.abs(midD - cursorDist) >= exclRadius + 2) {
        const mx = turretX + cos * midD;
        const my = turretY + sin * midD;
        fillThickLineStyled(
          g,
          mx - perpX * 5.5,
          my - perpY * 5.5,
          mx + perpX * 5.5,
          my + perpY * 5.5,
          1.8 + AIM_PREVIEW_BACKING_PAD_PX,
        );
      }
    }
  }
  fillChevronStyled(
    g,
    cursorX + cos * chevronOffset,
    cursorY + sin * chevronOffset,
    cos,
    sin,
    perpX,
    perpY,
    7.5,
    6,
    2.2 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  if (spreadRad > 1e-4 && railAlpha > 0) {
    drawFlankingSpreadTicks(
      g,
      turretX,
      turretY,
      cursorX,
      cursorY,
      aimAngle,
      spreadRad,
      minX,
      maxX,
      minY,
      maxCursorY + CURSOR_DEFENSE_MARGIN,
      range,
      clearR,
      5,
      22,
      0.45,
      1.8,
      'backing',
    );
  }

  // Pass 2: Foreground rail ticks, flanking spread ticks, capacitor hash ticks & cursor spearhead chevron
  setLazyFillStyle(railColor, railAlpha);
  for (let i = 0; i < segmentCount; i += 1) {
    const d0 = startD + i * stepD;
    const d1 = d0 + segLen;
    if (!hasExclusion || d1 <= exclMin || d0 >= exclMax) {
      fillThickLineStyled(
        g,
        turretX + cos * d0,
        turretY + sin * d0,
        turretX + cos * d1,
        turretY + sin * d1,
        railThickness,
      );
    } else {
      const leftEnd = Math.min(d1, exclMin);
      if (leftEnd - d0 >= 4) {
        fillThickLineStyled(
          g,
          turretX + cos * d0,
          turretY + sin * d0,
          turretX + cos * leftEnd,
          turretY + sin * leftEnd,
          railThickness,
        );
      }
      const rightStart = Math.max(d0, exclMax);
      if (d1 - rightStart >= 4) {
        fillThickLineStyled(
          g,
          turretX + cos * rightStart,
          turretY + sin * rightStart,
          turretX + cos * d1,
          turretY + sin * d1,
          railThickness,
        );
      }
    }
  }
  if (spreadRad > 1e-4 && railAlpha > 0) {
    drawFlankingSpreadTicks(
      g,
      turretX,
      turretY,
      cursorX,
      cursorY,
      aimAngle,
      spreadRad,
      minX,
      maxX,
      minY,
      maxCursorY + CURSOR_DEFENSE_MARGIN,
      range,
      clearR,
      5,
      22,
      0.45,
      1.8,
      'foreground',
    );
  }
  setLazyFillStyle(coreColor, coreAlpha);
  for (let i = 1; i < segmentCount; i += 2) {
    const d0 = startD + i * stepD;
    const midD = d0 + segLen * 0.5;
    if (!hasExclusion || Math.abs(midD - cursorDist) >= exclRadius + 2) {
      const mx = turretX + cos * midD;
      const my = turretY + sin * midD;
      fillThickLineStyled(
        g,
        mx - perpX * 5.5,
        my - perpY * 5.5,
        mx + perpX * 5.5,
        my + perpY * 5.5,
        1.8,
      );
    }
  }

  // 2. Piercing needle cursor spearhead offset outside generic r=10px reticle (and r=18px overheat ring)
  fillChevronStyled(
    g,
    cursorX + cos * chevronOffset,
    cursorY + sin * chevronOffset,
    cos,
    sin,
    perpX,
    perpY,
    7.5,
    6,
    2.2,
  );
}

function drawPierceSlugPreview(
  g: GraphicsLike,
  turretX: number,
  turretY: number,
  rawAimX: number,
  rawAimY: number,
  aimAngle: number,
  minX: number,
  maxX: number,
  minY: number,
  maxCursorY: number,
  range: number,
  spreadRad: number,
  inRedline: boolean,
  overheated: boolean,
  effFlash: number,
  pulse01: number,
): void {
  clampPointWithinBounds(rawAimX, rawAimY, turretX, turretY, range, minX, maxX, minY, maxCursorY);
  const cx = clampedAimX;
  const cy = clampedAimY;
  const cos = Math.cos(aimAngle);
  const sin = Math.sin(aimAngle);
  const perpX = -sin;
  const perpY = cos;

  const bracketColor = overheated
    ? lerpColorHex(COLOR_OVERHEAT_STEADY, COLOR_OVERHEAT_FLASH, effFlash)
    : inRedline
      ? lerpColorHex(COLOR_REDLINE_STEADY, COLOR_REDLINE_FLASH, effFlash)
      : lerpColorHex(COLOR_SLUG_STEEL_STEADY, COLOR_SLUG_STEEL_FLASH, effFlash);
  const chevronColor = overheated
    ? bracketColor
    : lerpColorHex(COLOR_SLUG_GOLD_STEADY, COLOR_SLUG_GOLD_FLASH, effFlash);

  const bracketAlpha = computePulseAlpha(0.82, 0.08, 0.06, effFlash, pulse01);
  const chevronAlpha = computePulseAlpha(0.84, 0.08, 0.06, effFlash, pulse01);

  // 1. Heavy railgun twin bracket reticle ([ ]) clear of r=10px crosshair & r=18px overheat cooldown ring
  const lateral = overheated ? 25 : 19;
  const halfH = 11;
  const serif = 4.0;
  const lx = cx + perpX * lateral;
  const ly = cy + perpY * lateral;
  const rx = cx - perpX * lateral;
  const ry = cy - perpY * lateral;
  const leadNear = overheated ? 24 : 16;
  const leadFar = leadNear + 16;
  const chevronOffset = overheated ? 30.5 : 20;

  // Pass 1: Batched 0x0d1015 dark backing underneath rail brackets, lead-in ticks & forward chevron
  setLazyFillStyle(AIM_PREVIEW_BACKING_COLOR, AIM_PREVIEW_BACKING_ALPHA);
  fillThickLineStyled(g, lx - cos * halfH, ly - sin * halfH, lx + cos * halfH, ly + sin * halfH, 2.8 + AIM_PREVIEW_BACKING_PAD_PX);
  fillThickLineStyled(
    g,
    lx + cos * halfH,
    ly + sin * halfH,
    lx + cos * halfH - perpX * serif,
    ly + sin * halfH - perpY * serif,
    2.4 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    lx - cos * halfH,
    ly - sin * halfH,
    lx - cos * halfH - perpX * serif,
    ly - sin * halfH - perpY * serif,
    2.4 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(g, rx - cos * halfH, ry - sin * halfH, rx + cos * halfH, ry + sin * halfH, 2.8 + AIM_PREVIEW_BACKING_PAD_PX);
  fillThickLineStyled(
    g,
    rx + cos * halfH,
    ry + sin * halfH,
    rx + cos * halfH + perpX * serif,
    ry + sin * halfH + perpY * serif,
    2.4 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    rx - cos * halfH,
    ry - sin * halfH,
    rx - cos * halfH + perpX * serif,
    ry - sin * halfH + perpY * serif,
    2.4 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    cx - cos * leadFar + perpX * 4.5,
    cy - sin * leadFar + perpY * 4.5,
    cx - cos * leadNear + perpX * 4.5,
    cy - sin * leadNear + perpY * 4.5,
    2.0 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillThickLineStyled(
    g,
    cx - cos * leadFar - perpX * 4.5,
    cy - sin * leadFar - perpY * 4.5,
    cx - cos * leadNear - perpX * 4.5,
    cy - sin * leadNear - perpY * 4.5,
    2.0 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  fillChevronStyled(
    g,
    cx + cos * chevronOffset,
    cy + sin * chevronOffset,
    cos,
    sin,
    perpX,
    perpY,
    8.5,
    8.5,
    2.6 + AIM_PREVIEW_BACKING_PAD_PX,
  );
  if (spreadRad > 1e-4 && bracketAlpha > 0) {
    drawFlankingSpreadTicks(
      g,
      turretX,
      turretY,
      cx,
      cy,
      aimAngle,
      spreadRad,
      minX,
      maxX,
      minY,
      maxCursorY + CURSOR_DEFENSE_MARGIN,
      range,
      overheated ? 23 : 14,
      4,
      22,
      0.42,
      2.0,
      'backing',
    );
  }

  // Pass 2: Foreground heavy rail brackets + lead-in ticks + flanking spread ticks + forward knockback chevron
  setLazyFillStyle(bracketColor, bracketAlpha);

  // Left heavy rail bracket
  fillThickLineStyled(g, lx - cos * halfH, ly - sin * halfH, lx + cos * halfH, ly + sin * halfH, 2.8);
  fillThickLineStyled(
    g,
    lx + cos * halfH,
    ly + sin * halfH,
    lx + cos * halfH - perpX * serif,
    ly + sin * halfH - perpY * serif,
    2.4,
  );
  fillThickLineStyled(
    g,
    lx - cos * halfH,
    ly - sin * halfH,
    lx - cos * halfH - perpX * serif,
    ly - sin * halfH - perpY * serif,
    2.4,
  );

  // Right heavy rail bracket
  fillThickLineStyled(g, rx - cos * halfH, ry - sin * halfH, rx + cos * halfH, ry + sin * halfH, 2.8);
  fillThickLineStyled(
    g,
    rx + cos * halfH,
    ry + sin * halfH,
    rx + cos * halfH + perpX * serif,
    ry + sin * halfH + perpY * serif,
    2.4,
  );
  fillThickLineStyled(
    g,
    rx - cos * halfH,
    ry - sin * halfH,
    rx - cos * halfH + perpX * serif,
    ry - sin * halfH + perpY * serif,
    2.4,
  );

  // Twin parallel rail lead-in ticks behind reticle
  fillThickLineStyled(
    g,
    cx - cos * leadFar + perpX * 4.5,
    cy - sin * leadFar + perpY * 4.5,
    cx - cos * leadNear + perpX * 4.5,
    cy - sin * leadNear + perpY * 4.5,
    2.0,
  );
  fillThickLineStyled(
    g,
    cx - cos * leadFar - perpX * 4.5,
    cy - sin * leadFar - perpY * 4.5,
    cx - cos * leadNear - perpX * 4.5,
    cy - sin * leadNear - perpY * 4.5,
    2.0,
  );

  // Twin flanking spread-fan guide ticks when upgrades (e.g. Trifurcate Prism) add angular spread
  if (spreadRad > 1e-4 && bracketAlpha > 0) {
    drawFlankingSpreadTicks(
      g,
      turretX,
      turretY,
      cx,
      cy,
      aimAngle,
      spreadRad,
      minX,
      maxX,
      minY,
      maxCursorY + CURSOR_DEFENSE_MARGIN,
      range,
      overheated ? 23 : 14,
      4,
      22,
      0.42,
      2.0,
      'foreground',
    );
  }

  // 2. Crisp forward knockback chevron tick ahead of reticle (clears r=18px overheat ring)
  fillChevron(
    g,
    cx + cos * chevronOffset,
    cy + sin * chevronOffset,
    cos,
    sin,
    perpX,
    perpY,
    8.5,
    8.5,
    2.6,
    chevronColor,
    chevronAlpha,
  );
}

function pointToSegDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-9) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  const projX = ax + abx * t;
  const projY = ay + aby * t;
  const dx = px - projX;
  const dy = py - projY;
  return dx * dx + dy * dy;
}

function tryDrawRapidBracket(
  g: GraphicsLike,
  cx: number,
  cy: number,
  rawX: number,
  rawY: number,
  bCos: number,
  bSin: number,
  bPerpX: number,
  bPerpY: number,
  sidePerpX: number,
  sidePerpY: number,
  serifSign: number,
  bracketMinX: number,
  bracketMaxX: number,
  bracketMinY: number,
  bracketMaxY: number,
  minClearSq: number,
  widthPad = 0,
): void {
  const bx = clamp(rawX, bracketMinX, bracketMaxX);
  const by = clamp(rawY, bracketMinY, bracketMaxY);
  // Suppress clipped edge-side bracket if clamping flips it across the aim ray or pushes it into reticle/overheat ring
  if ((bx - cx) * sidePerpX + (by - cy) * sidePerpY <= 1e-4) {
    return;
  }
  const p0x = bx - bCos * 8;
  const p0y = by - bSin * 8;
  const p1x = bx + bCos * 8;
  const p1y = by + bSin * 8;
  const p2x = p1x + serifSign * bPerpX * 3.5;
  const p2y = p1y + serifSign * bPerpY * 3.5;
  const p3x = p0x + serifSign * bPerpX * 3.5;
  const p3y = p0y + serifSign * bPerpY * 3.5;
  if (
    pointToSegDistSq(cx, cy, p0x, p0y, p1x, p1y) < minClearSq ||
    pointToSegDistSq(cx, cy, p1x, p1y, p2x, p2y) < minClearSq ||
    pointToSegDistSq(cx, cy, p0x, p0y, p3x, p3y) < minClearSq
  ) {
    return;
  }
  fillThickLineStyled(g, p0x, p0y, p1x, p1y, 2.2 + widthPad);
  fillThickLineStyled(g, p1x, p1y, p2x, p2y, 2.0 + widthPad);
  fillThickLineStyled(g, p0x, p0y, p3x, p3y, 2.0 + widthPad);
}

function drawRapidStreamPreview(
  g: GraphicsLike,
  turretX: number,
  turretY: number,
  rawAimX: number,
  rawAimY: number,
  aimAngle: number,
  minX: number,
  maxX: number,
  minY: number,
  maxCursorY: number,
  range: number,
  heatRatio: number,
  spreadRad: number | undefined,
  heatSpreadRad: number,
  inRedline: boolean,
  overheated: boolean,
  effFlash: number,
  pulse01: number,
): void {
  clampPointWithinBounds(rawAimX, rawAimY, turretX, turretY, range, minX, maxX, minY, maxCursorY);
  const cx = clampedAimX;
  const cy = clampedAimY;
  const cos = Math.cos(aimAngle);
  const sin = Math.sin(aimAngle);
  const perpX = -sin;
  const perpY = cos;

  const cursorDist = Math.max(60, Math.hypot(cx - turretX, cy - turretY));
  const baseHalfSpread =
    spreadRad !== undefined && Number.isFinite(spreadRad) && spreadRad >= 0
      ? spreadRad
      : RAPID_STREAM_BASE_HALF_RAD;
  const totalHalfSpread = clamp(
    baseHalfSpread + heatRatio * heatSpreadRad,
    0,
    Math.PI * 0.4,
  );
  const baseBloomMin = overheated ? 25 : 18;
  const bloomHalfPx = clamp(baseBloomMin + cursorDist * Math.sin(totalHalfSpread), baseBloomMin, 130);
  const tiltRad = clamp(totalHalfSpread * 1.15, 0, 0.55);

  let steadyColor = COLOR_RAPID_COOL_STEADY;
  let flashColor = COLOR_RAPID_COOL_FLASH;
  if (overheated) {
    steadyColor = COLOR_OVERHEAT_STEADY;
    flashColor = COLOR_OVERHEAT_FLASH;
  } else if (inRedline) {
    steadyColor = COLOR_REDLINE_STEADY;
    flashColor = COLOR_REDLINE_FLASH;
  } else if (heatRatio >= 0.45) {
    const warmT = clamp01((heatRatio - 0.45) / 0.45);
    steadyColor = lerpColorHex(COLOR_RAPID_COOL_STEADY, COLOR_RAPID_WARM_STEADY, warmT);
    flashColor = lerpColorHex(COLOR_RAPID_COOL_FLASH, COLOR_RAPID_WARM_FLASH, warmT);
  }

  const color = lerpColorHex(steadyColor, flashColor, effFlash);
  const alpha = computePulseAlpha(0.78, 0.1, 0.08, effFlash, pulse01);

  // Left & right dynamic bloom bracket ticks (clamped inside road guardrails with 11px vertex pad so zero stroke
  // pixel protrudes past guardrails, and suppressed on the clipped wall side whenever clamping would enter the
  // r=10px reticle ring / r=18px overheat cooldown ring or flip across the aim axis)
  const edgePad = 11;
  if (minX + edgePad > maxX - edgePad || minY + edgePad > maxCursorY - edgePad) {
    return;
  }
  const bracketMinX = minX + edgePad;
  const bracketMaxX = maxX - edgePad;
  const bracketMinY = minY + edgePad;
  const bracketMaxY = maxCursorY - edgePad;
  const minClearR = overheated ? 22.5 : 14.5;
  const minClearSq = minClearR * minClearR;

  const lCos = Math.cos(aimAngle - tiltRad);
  const lSin = Math.sin(aimAngle - tiltRad);
  const rCos = Math.cos(aimAngle + tiltRad);
  const rSin = Math.sin(aimAngle + tiltRad);

  // Pass 1: Batched 0x0d1015 dark backing underneath left & right dynamic bloom brackets
  setLazyFillStyle(AIM_PREVIEW_BACKING_COLOR, AIM_PREVIEW_BACKING_ALPHA);
  tryDrawRapidBracket(
    g,
    cx,
    cy,
    cx + perpX * bloomHalfPx,
    cy + perpY * bloomHalfPx,
    lCos,
    lSin,
    -lSin,
    lCos,
    perpX,
    perpY,
    -1,
    bracketMinX,
    bracketMaxX,
    bracketMinY,
    bracketMaxY,
    minClearSq,
    AIM_PREVIEW_BACKING_PAD_PX,
  );
  tryDrawRapidBracket(
    g,
    cx,
    cy,
    cx - perpX * bloomHalfPx,
    cy - perpY * bloomHalfPx,
    rCos,
    rSin,
    -rSin,
    rCos,
    -perpX,
    -perpY,
    1,
    bracketMinX,
    bracketMaxX,
    bracketMinY,
    bracketMaxY,
    minClearSq,
    AIM_PREVIEW_BACKING_PAD_PX,
  );

  // Pass 2: Foreground left & right dynamic bloom brackets
  setLazyFillStyle(color, alpha);
  tryDrawRapidBracket(
    g,
    cx,
    cy,
    cx + perpX * bloomHalfPx,
    cy + perpY * bloomHalfPx,
    lCos,
    lSin,
    -lSin,
    lCos,
    perpX,
    perpY,
    -1,
    bracketMinX,
    bracketMaxX,
    bracketMinY,
    bracketMaxY,
    minClearSq,
  );
  tryDrawRapidBracket(
    g,
    cx,
    cy,
    cx - perpX * bloomHalfPx,
    cy - perpY * bloomHalfPx,
    rCos,
    rSin,
    -rSin,
    rCos,
    -perpX,
    -perpY,
    1,
    bracketMinX,
    bracketMaxX,
    bracketMinY,
    bracketMaxY,
    minClearSq,
  );
}

/**
 * Renders zero-earcut, zero-allocation, WCAG 1.4.11 (>= 3.0:1 over #25282f) and
 * flash-monotonic tactical aim-preview cues tailored to each of the 6 canonical turrets.
 */
export function drawTurretAimPreview(g: GraphicsLike, input: TurretAimPreviewInput): void {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    (!hasFastFillTriangle(g) && !hasCanvas2DPolyMethods(g)) ||
    !input ||
    typeof input !== 'object'
  ) {
    return;
  }
  const turretX = finiteCoordOr(input.turretX, 270);
  const turretY = finiteCoordOr(input.turretY, DEFAULT_DEFENSE_LINE_Y);

  const rawRoadLeft = finiteCoordOr(input.roadLeft, DEFAULT_ROAD_LEFT);
  const rawRoadRight = finiteCoordOr(input.roadRight, DEFAULT_ROAD_RIGHT);
  const minX = Math.min(rawRoadLeft, rawRoadRight);
  const maxX = Math.max(rawRoadLeft, rawRoadRight);

  const rawTopEngageY = finiteCoordOr(input.topEngageY, DEFAULT_TOP_ENGAGE_Y);
  const rawDefenseLineY = finiteCoordOr(input.defenseLineY, DEFAULT_DEFENSE_LINE_Y);
  const topEngageY = Math.min(rawTopEngageY, rawDefenseLineY);
  const defenseLineY = Math.max(rawTopEngageY, rawDefenseLineY);
  const maxMortarZoneY = Math.max(topEngageY, defenseLineY - MORTAR_DEFENSE_MARGIN);
  const maxBladeZoneY = Math.max(topEngageY, defenseLineY - BLADE_DEFENSE_MARGIN);
  const maxCursorY = Math.max(topEngageY, defenseLineY - CURSOR_DEFENSE_MARGIN);

  const rawAimAngle = input.aimAngle;
  let aimAngle: number;
  if (Number.isFinite(rawAimAngle) && Math.abs(rawAimAngle) <= MAX_SAFE_WORLD_COORD) {
    aimAngle = rawAimAngle;
  } else if (
    Number.isFinite(input.aimX) &&
    Math.abs(input.aimX) <= MAX_SAFE_WORLD_COORD &&
    Number.isFinite(input.aimY) &&
    Math.abs(input.aimY) <= MAX_SAFE_WORLD_COORD
  ) {
    const dx = input.aimX - turretX;
    const dy = input.aimY - turretY;
    aimAngle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : -Math.PI * 0.5;
  } else {
    aimAngle = -Math.PI * 0.5;
  }

  const range = finitePositiveRangeOr(input.range, DEFAULT_RANGE);
  const fallbackDist = Math.min(360, range * 0.5);
  const aimX = finiteCoordOr(input.aimX, turretX + Math.cos(aimAngle) * fallbackDist);
  const aimY = finiteCoordOr(input.aimY, turretY + Math.sin(aimAngle) * fallbackDist);

  const heatRatio = clamp01(finiteOr(input.heatRatio, 0));
  const clampedSpreadRad =
    input.spreadRad !== undefined && Number.isFinite(input.spreadRad)
      ? clamp(input.spreadRad, 0, Math.PI * 0.45)
      : 0;
  const heatSpreadRad = clamp(finiteOr(input.heatSpreadRad, 0), 0, Math.PI * 0.45);
  const shotsFired = finiteOr(input.shotsFired ?? 0, 0);
  const effFlash = effectiveFlash(input.flashVisible === true, input.flashIntensity);
  const safeTimeMs =
    Number.isFinite(input.timeMs) && Math.abs(input.timeMs) <= MAX_SAFE_TIME_MS ? input.timeMs : 0;
  const timeSec = (safeTimeMs * 0.001) % 600;
  const pulse01 =
    effFlash > 0 && input.reducedMotion !== true
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * TURRET_AIM_PREVIEW_PULSE_HZ)
      : 0;
  const inRedline = Boolean(input.inRedline);
  const overheated = Boolean(input.overheated);

  const prevClipMinX = clipMinX;
  const prevClipMaxX = clipMaxX;
  const prevClipMinY = clipMinY;
  const prevClipMaxY = clipMaxY;
  const prevStyleActive = pendingStyleActive;
  const prevStyleColor = pendingStyleColor;
  const prevStyleAlpha = pendingStyleAlpha;
  clipMinX = minX;
  clipMaxX = maxX;
  clipMinY =
    input.clipTopY !== undefined &&
    Number.isFinite(input.clipTopY) &&
    Math.abs(input.clipTopY) <= MAX_SAFE_WORLD_COORD
      ? clamp(input.clipTopY, topEngageY, defenseLineY)
      : topEngageY;
  clipMaxY = defenseLineY;
  pendingStyleActive = false;
  if (clipMinX >= clipMaxX || clipMinY >= clipMaxY) {
    clipMinX = prevClipMinX;
    clipMaxX = prevClipMaxX;
    clipMinY = prevClipMinY;
    clipMaxY = prevClipMaxY;
    pendingStyleActive = prevStyleActive;
    pendingStyleColor = prevStyleColor;
    pendingStyleAlpha = prevStyleAlpha;
    return;
  }
  try {
    switch (input.delivery) {
      case 'delayed_mortar':
        drawDelayedMortarPreview(
          g,
          turretX,
          turretY,
          aimX,
          aimY,
          minX,
          maxX,
          topEngageY,
          defenseLineY,
          maxMortarZoneY,
          range,
          input.blastRadius,
          inRedline,
          overheated,
          effFlash,
          pulse01,
        );
        break;

      case 'breach_scatter':
        drawBreachScatterPreview(
          g,
          turretX,
          turretY,
          aimX,
          aimY,
          aimAngle,
          minX,
          maxX,
          topEngageY,
          maxCursorY,
          range,
          input.optimalRangeMax,
          heatRatio,
          input.spreadRad,
          heatSpreadRad,
          inRedline,
          overheated,
          effFlash,
          pulse01,
        );
        break;

      case 'returning_blade':
        drawReturningBladePreview(
          g,
          turretX,
          turretY,
          aimX,
          aimY,
          minX,
          maxX,
          topEngageY,
          maxBladeZoneY,
          range,
          input.blastRadius,
          shotsFired,
          inRedline,
          overheated,
          effFlash,
          pulse01,
        );
        break;

      case 'escalating_lance':
        drawEscalatingLancePreview(
          g,
          turretX,
          turretY,
          aimX,
          aimY,
          aimAngle,
          minX,
          maxX,
          topEngageY,
          maxCursorY,
          range,
          clampedSpreadRad,
          inRedline,
          overheated,
          effFlash,
          pulse01,
        );
        break;

      case 'pierce_slug':
        drawPierceSlugPreview(
          g,
          turretX,
          turretY,
          aimX,
          aimY,
          aimAngle,
          minX,
          maxX,
          topEngageY,
          maxCursorY,
          range,
          clampedSpreadRad,
          inRedline,
          overheated,
          effFlash,
          pulse01,
        );
        break;

      case 'rapid_stream':
      default:
        drawRapidStreamPreview(
          g,
          turretX,
          turretY,
          aimX,
          aimY,
          aimAngle,
          minX,
          maxX,
          topEngageY,
          maxCursorY,
          range,
          heatRatio,
          input.spreadRad,
          heatSpreadRad,
          inRedline,
          overheated,
          effFlash,
          pulse01,
        );
        break;
    }
  } finally {
    clipMinX = prevClipMinX;
    clipMaxX = prevClipMaxX;
    clipMinY = prevClipMinY;
    clipMaxY = prevClipMaxY;
    pendingStyleActive = prevStyleActive;
    pendingStyleColor = prevStyleColor;
    pendingStyleAlpha = prevStyleAlpha;
  }
}
