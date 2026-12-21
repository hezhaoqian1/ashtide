/**
 * Pure, zero-GC, framework-light metallic armor-deflection ricochet & glance feedback module.
 * Zero engine/DOM/nondeterministic imports, zero stroked path calls on WebGL or Canvas2D,
 * 100% clipped to clipBounds, WCAG 1.4.11 (>= 3.05:1 vs #25282f and #333845),
 * strictly monotonic Flash-OFF..ON luminance, and WCAG 2.1 SC 2.3.1 340ms bright-flash cooldown.
 */

import {
  clamp,
  clamp01,
  lerp,
  resolveSafeIntensity01,
  type AccessibilitySettings,
} from './config';
import type { AshlingVisualGraphicsLike } from './ashlingVisuals';
import { tryFillConvexPolyFanFastBatch } from './fastGraphicsBatch';
import type { GraphicsLike, TurretClipBounds } from './turretVisuals';

// ---------------------------------------------------------------------------
// Exported Constants
// ---------------------------------------------------------------------------

/** Fixed pre-allocated capacity for simultaneous armor-deflection cues. */
export const MAX_ARMOR_DEFLECT_CUES = 18;

/** WCAG 2.1 SC 2.3.1 bright-flash refractory interval (>= 340ms => <= 2.94 Hz < 3 Hz). */
export const ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS = 340;

/** WCAG 2.1 SC 2.3.1 highlight attenuation ceiling on 340ms-throttled (!bright) slots (keeps 1..18 stacked |ΔL| < 0.09 over dark & #FFFDF7). */
export const ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE = 0.1;

/** Cue duration bounds in ms (scales gently with hardness, mitigation ratio, and crit). */
export const ARMOR_DEFLECT_MIN_LIFE_MS = 115;
export const ARMOR_DEFLECT_MAX_LIFE_MS = 165;

/** Reference asphalt tones used for WCAG 1.4.11 contrast verification. */
export const ARMOR_DEFLECT_ASPHALT_HEX = 0x25282f;
export const ARMOR_DEFLECT_ELEVATED_ASPHALT_HEX = 0x333845;

/** Dark metallic backing framing the glance chevron and needles over bright or busy road tiles. */
export const ARMOR_DEFLECT_BACKING_HEX = 0x131720;

/** Cold brushed-steel steady palette (Flash-OFF, WCAG >= 4.0:1 vs #333845 and >= 4.9:1 vs #25282f). */
export const ARMOR_DEFLECT_STEEL_STEADY_HEX = 0x9eaec2;
/** Cold brushed-steel bright flash peak (channel-wise brighter than steady). */
export const ARMOR_DEFLECT_STEEL_FLASH_HEX = 0xdbe5f2;

/** Redline heated titanium-steel steady palette (distinct from soft orange sparks and ice-blue shield). */
export const ARMOR_DEFLECT_REDLINE_STEADY_HEX = 0xb6b4b0;
/** Redline heated titanium-steel bright flash peak (channel-wise brighter than steady). */
export const ARMOR_DEFLECT_REDLINE_FLASH_HEX = 0xf0ece4;

/** Crit armor-piercing gold core steady palette (Flash-OFF, WCAG >= 4.2:1 vs #333845). */
export const ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX = 0xd9a738;
/** Crit armor-piercing gold core bright flash peak (channel-wise brighter than steady). */
export const ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX = 0xfde047;

// ---------------------------------------------------------------------------
// Exported Types
// ---------------------------------------------------------------------------

export interface ArmorDeflectTriggerInput {
  readonly x: number;
  readonly y: number;
  readonly impactAngle: number;
  readonly hardness?: number | undefined;
  readonly isCrit?: boolean | undefined;
  readonly isRedline?: boolean | undefined;
  readonly armorMitigatedRatio?: number | undefined;
}

export interface ArmorDeflectGraphicsLike extends AshlingVisualGraphicsLike {
  fillPoints?(
    points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
    closeShape?: boolean,
    closePath?: boolean,
  ): unknown;
}

export type ArmorDeflectClipBounds = TurretClipBounds;

export interface ArmorDeflectCueSnapshot {
  readonly x: number;
  readonly y: number;
  readonly impactAngle: number;
  readonly hardness: number;
  readonly isCrit: boolean;
  readonly isRedline: boolean;
  readonly armorMitigatedRatio: number;
  readonly needleCount: number;
  readonly bright: boolean;
  readonly elapsedMs: number;
  readonly lifeMs: number;
}

interface MutableArmorDeflectSlot {
  active: boolean;
  x: number;
  y: number;
  impactAngle: number;
  cosImpact: number;
  sinImpact: number;
  cosNormal: number;
  sinNormal: number;
  n0x: number;
  n0y: number;
  n1x: number;
  n1y: number;
  n2x: number;
  n2y: number;
  hardness: number;
  isCrit: boolean;
  isRedline: boolean;
  armorMitigatedRatio: number;
  needleCount: number;
  bright: boolean;
  seq: number;
  elapsedMs: number;
  lifeMs: number;
}

// ---------------------------------------------------------------------------
// Pre-allocated Scratch Buffers & Static Lookup Tables (Zero-GC)
// ---------------------------------------------------------------------------

const MAX_SAFE_COORD_ABS = 999_000;
const MAX_SAFE_BOUNDS_ABS = 1e6;
const MAX_SAFE_DT_MS = 1e6;
const MIN_DRAW_FADE = 0.005;

const DEFAULT_HARDNESS = 0.7;
const DEFAULT_MITIGATED_RATIO = 0.5;

const BACKING_BASE_ALPHA = 0.86;
const STEEL_BASE_ALPHA = 0.82;
const STEEL_FLASH_ALPHA_BOOST = 0.14;
const CRIT_BASE_ALPHA = 0.84;
const CRIT_FLASH_ALPHA_BOOST = 0.14;

/** Deterministic grazing needle offsets as multiples of PI, strictly inside [0.36, 0.48]. */
const NEEDLE_LEFT_PI_OFFSETS = new Float64Array([
  0.41, 0.44, 0.39, 0.46, 0.42, 0.45, 0.38, 0.43,
]);
const NEEDLE_RIGHT_PI_OFFSETS = new Float64Array([
  0.43, 0.39, 0.45, 0.40, 0.46, 0.41, 0.44, 0.38,
]);
const NEEDLE_THIRD_PI_OFFSETS = new Float64Array([
  0.365, 0.472, 0.37, 0.468, 0.375, 0.475, 0.368, 0.47,
]);

/** Reusable 8-vertex scratch buffers for exact Sutherland-Hodgman quad clipping (Zero-GC, WebGL/Canvas2D identical). */
const CLIP_BUF_A = new Float64Array(16);
const CLIP_BUF_B = new Float64Array(16);

/** Module-local lazy style commitment state for current render pass (Zero-GC). */
let activePassColor = 0;
let activePassAlpha = 0;
let activePassStyleApplied = false;

function beginLazyPassStyle(color: number, alpha: number): void {
  activePassColor = color;
  activePassAlpha = alpha;
  activePassStyleApplied = false;
}

function clipPolyHalfPlane(
  src: Float64Array,
  srcCount: number,
  dst: Float64Array,
  edge: 0 | 1 | 2 | 3,
  bound: number,
): number {
  let outCount = 0;
  let ax = src[(srcCount - 1) * 2]!;
  let ay = src[(srcCount - 1) * 2 + 1]!;
  let aIn =
    edge === 0 ? ax >= bound : edge === 1 ? ax <= bound : edge === 2 ? ay >= bound : ay <= bound;
  for (let i = 0; i < srcCount; i += 1) {
    const bx = src[i * 2]!;
    const by = src[i * 2 + 1]!;
    const bIn =
      edge === 0 ? bx >= bound : edge === 1 ? bx <= bound : edge === 2 ? by >= bound : by <= bound;
    if (aIn !== bIn) {
      const denom = edge < 2 ? bx - ax : by - ay;
      if (Math.abs(denom) > 1e-12) {
        const t = edge < 2 ? (bound - ax) / denom : (bound - ay) / denom;
        dst[outCount * 2] = edge < 2 ? bound : ax + (bx - ax) * t;
        dst[outCount * 2 + 1] = edge < 2 ? ay + (by - ay) * t : bound;
        outCount += 1;
      }
    }
    if (bIn) {
      dst[outCount * 2] = bx;
      dst[outCount * 2 + 1] = by;
      outCount += 1;
    }
    ax = bx;
    ay = by;
    aIn = bIn;
  }
  return outCount;
}

// ---------------------------------------------------------------------------
// Internal Pure Validation, Color & Geometry Helpers
// ---------------------------------------------------------------------------

function normalizeUnitComponent(v: number): number {
  return Math.abs(v) < 1e-12 ? 0 : v;
}

function sanitizeSafeDtMs(dtMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > MAX_SAFE_DT_MS) {
    return 0;
  }
  return dtMs;
}

function isPoisonedOrExpiredSlot(elapsedMs: number, lifeMs: number): boolean {
  return (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    !Number.isFinite(lifeMs) ||
    lifeMs <= 0 ||
    elapsedMs >= lifeMs
  );
}

/**
 * Zero-GC accessibility flash resolver:
 * fails closed to `0` (Flash-OFF) for `null`/`undefined`, `flashEnabled === false`,
 * `<= 0`, `NaN`, `±Infinity`, or `> 1e6`; gently clamps finite positive values (e.g. `2.5 -> 1.0`).
 */
export function resolveArmorDeflectFlash(
  accessibility: AccessibilitySettings | null | undefined,
): number {
  if (
    accessibility === null ||
    accessibility === undefined ||
    typeof accessibility !== 'object' ||
    accessibility.flashEnabled !== true ||
    accessibility.reducedMotion === true
  ) {
    return 0;
  }
  return resolveSafeIntensity01(true, accessibility.flashIntensity);
}

function isValidClipBounds(
  bounds: ArmorDeflectClipBounds | null | undefined,
): bounds is ArmorDeflectClipBounds {
  return (
    bounds !== null &&
    bounds !== undefined &&
    Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.minY) &&
    Number.isFinite(bounds.maxY) &&
    Math.abs(bounds.minX) <= MAX_SAFE_BOUNDS_ABS &&
    Math.abs(bounds.maxX) <= MAX_SAFE_BOUNDS_ABS &&
    Math.abs(bounds.minY) <= MAX_SAFE_BOUNDS_ABS &&
    Math.abs(bounds.maxY) <= MAX_SAFE_BOUNDS_ABS &&
    bounds.minX < bounds.maxX &&
    bounds.minY < bounds.maxY
  );
}

function isFastWebGLGraphics(
  g: ArmorDeflectGraphicsLike,
): g is ArmorDeflectGraphicsLike & GraphicsLike {
  return typeof g.fillTriangle === 'function';
}

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  const r = Math.round(lerp(r1, r2, k));
  const g = Math.round(lerp(g1, g2, k));
  const bl = Math.round(lerp(b1, b2, k));
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function fillClippedQuad(
  g: ArmorDeflectGraphicsLike,
  fastWebGL: boolean,
  clipBounds: ArmorDeflectClipBounds,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;

  // Fast AABB reject before polygon clipping
  const qMinX = Math.min(x0, x1, x2, x3);
  const qMaxX = Math.max(x0, x1, x2, x3);
  const qMinY = Math.min(y0, y1, y2, y3);
  const qMaxY = Math.max(y0, y1, y2, y3);
  if (
    !Number.isFinite(qMinX) ||
    !Number.isFinite(qMaxX) ||
    !Number.isFinite(qMinY) ||
    !Number.isFinite(qMaxY) ||
    qMaxX <= minX ||
    qMinX >= maxX ||
    qMaxY <= minY ||
    qMinY >= maxY
  ) {
    return;
  }

  // Exact Sutherland-Hodgman convex-quad clipping (skipped when strictly interior; shared identically by WebGL & Canvas2D)
  CLIP_BUF_A[0] = x0;
  CLIP_BUF_A[1] = y0;
  CLIP_BUF_A[2] = x1;
  CLIP_BUF_A[3] = y1;
  CLIP_BUF_A[4] = x2;
  CLIP_BUF_A[5] = y2;
  CLIP_BUF_A[6] = x3;
  CLIP_BUF_A[7] = y3;

  let count = 4;
  if (!(qMinX >= minX && qMaxX <= maxX && qMinY >= minY && qMaxY <= maxY)) {
    count = clipPolyHalfPlane(CLIP_BUF_A, 4, CLIP_BUF_B, 0, minX);
    if (count < 3) {
      return;
    }
    count = clipPolyHalfPlane(CLIP_BUF_B, count, CLIP_BUF_A, 1, maxX);
    if (count < 3) {
      return;
    }
    count = clipPolyHalfPlane(CLIP_BUF_A, count, CLIP_BUF_B, 2, minY);
    if (count < 3) {
      return;
    }
    count = clipPolyHalfPlane(CLIP_BUF_B, count, CLIP_BUF_A, 3, maxY);
    if (count < 3) {
      return;
    }

    // Clamp clipped vertices strictly inside [minX, maxX] x [minY, maxY] to eliminate 1-ULP rounding overshoot
    for (let i = 0; i < count; i += 1) {
      const xi = i * 2;
      CLIP_BUF_A[xi] = clamp(CLIP_BUF_A[xi]!, minX, maxX);
      CLIP_BUF_A[xi + 1] = clamp(CLIP_BUF_A[xi + 1]!, minY, maxY);
    }
  }

  // Reject degenerate zero-area slivers along boundary edges
  const p0x = CLIP_BUF_A[0]!;
  const p0y = CLIP_BUF_A[1]!;
  let area2 = 0;
  for (let i = 1; i < count - 1; i += 1) {
    const ax = CLIP_BUF_A[i * 2]! - p0x;
    const ay = CLIP_BUF_A[i * 2 + 1]! - p0y;
    const bx = CLIP_BUF_A[(i + 1) * 2]! - p0x;
    const by = CLIP_BUF_A[(i + 1) * 2 + 1]! - p0y;
    area2 += ax * by - ay * bx;
  }
  if (!(Math.abs(area2) > 1e-6)) {
    return;
  }

  if (!fastWebGL && (typeof g.closePath !== 'function' || typeof g.fillPath !== 'function')) {
    return;
  }

  // Lazy pass-level fillStyle: committed only once a clipped polygon is genuinely visible
  if (!activePassStyleApplied) {
    g.fillStyle(activePassColor, activePassAlpha);
    activePassStyleApplied = true;
  }

  if (fastWebGL) {
    if (tryFillConvexPolyFanFastBatch(g, CLIP_BUF_A, count)) {
      return;
    }
    const wg = g as GraphicsLike;
    for (let i = 1; i < count - 1; i += 1) {
      wg.fillTriangle(
        p0x,
        p0y,
        CLIP_BUF_A[i * 2]!,
        CLIP_BUF_A[i * 2 + 1]!,
        CLIP_BUF_A[(i + 1) * 2]!,
        CLIP_BUF_A[(i + 1) * 2 + 1]!,
      );
    }
    return;
  }

  g.beginPath();
  g.moveTo(p0x, p0y);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(CLIP_BUF_A[i * 2]!, CLIP_BUF_A[i * 2 + 1]!);
  }
  g.closePath!();
  g.fillPath!();
}

function isQuadVisibleInClip(
  clipBounds: ArmorDeflectClipBounds,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): boolean {
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;

  const qMinX = Math.min(x0, x1, x2, x3);
  const qMaxX = Math.max(x0, x1, x2, x3);
  const qMinY = Math.min(y0, y1, y2, y3);
  const qMaxY = Math.max(y0, y1, y2, y3);
  if (
    !Number.isFinite(qMinX) ||
    !Number.isFinite(qMaxX) ||
    !Number.isFinite(qMinY) ||
    !Number.isFinite(qMaxY) ||
    qMaxX <= minX ||
    qMinX >= maxX ||
    qMaxY <= minY ||
    qMinY >= maxY
  ) {
    return false;
  }

  if (qMinX >= minX && qMaxX <= maxX && qMinY >= minY && qMaxY <= maxY) {
    const area2 =
      (x1 - x0) * (y2 - y0) -
      (y1 - y0) * (x2 - x0) +
      (x2 - x0) * (y3 - y0) -
      (y2 - y0) * (x3 - x0);
    return Math.abs(area2) > 1e-6;
  }

  CLIP_BUF_A[0] = x0;
  CLIP_BUF_A[1] = y0;
  CLIP_BUF_A[2] = x1;
  CLIP_BUF_A[3] = y1;
  CLIP_BUF_A[4] = x2;
  CLIP_BUF_A[5] = y2;
  CLIP_BUF_A[6] = x3;
  CLIP_BUF_A[7] = y3;

  let count = clipPolyHalfPlane(CLIP_BUF_A, 4, CLIP_BUF_B, 0, minX);
  if (count < 3) return false;
  count = clipPolyHalfPlane(CLIP_BUF_B, count, CLIP_BUF_A, 1, maxX);
  if (count < 3) return false;
  count = clipPolyHalfPlane(CLIP_BUF_A, count, CLIP_BUF_B, 2, minY);
  if (count < 3) return false;
  count = clipPolyHalfPlane(CLIP_BUF_B, count, CLIP_BUF_A, 3, maxY);
  if (count < 3) return false;

  const p0x = clamp(CLIP_BUF_A[0]!, minX, maxX);
  const p0y = clamp(CLIP_BUF_A[1]!, minY, maxY);
  let area2 = 0;
  for (let i = 1; i < count - 1; i += 1) {
    const ax = clamp(CLIP_BUF_A[i * 2]!, minX, maxX) - p0x;
    const ay = clamp(CLIP_BUF_A[i * 2 + 1]!, minY, maxY) - p0y;
    const bx = clamp(CLIP_BUF_A[(i + 1) * 2]!, minX, maxX) - p0x;
    const by = clamp(CLIP_BUF_A[(i + 1) * 2 + 1]!, minY, maxY) - p0y;
    area2 += ax * by - ay * bx;
  }
  return Math.abs(area2) > 1e-6;
}

function isGlanceChevronVisibleInClip(
  clipBounds: ArmorDeflectClipBounds,
  apexX: number,
  apexY: number,
  nx: number,
  ny: number,
  tx: number,
  ty: number,
  armLen: number,
  backSweep: number,
  halfW: number,
): boolean {
  const o0x = apexX + nx * halfW;
  const o0y = apexY + ny * halfW;
  const i0x = apexX - nx * halfW;
  const i0y = apexY - ny * halfW;
  const sweepX = nx * backSweep;
  const sweepY = ny * backSweep;
  const armX = tx * armLen;
  const armY = ty * armLen;

  return (
    isQuadVisibleInClip(
      clipBounds,
      o0x,
      o0y,
      o0x - armX - sweepX,
      o0y - armY - sweepY,
      i0x - armX - sweepX,
      i0y - armY - sweepY,
      i0x,
      i0y,
    ) ||
    isQuadVisibleInClip(
      clipBounds,
      o0x,
      o0y,
      i0x,
      i0y,
      i0x + armX - sweepX,
      i0y + armY - sweepY,
      o0x + armX - sweepX,
      o0y + armY - sweepY,
    )
  );
}

function isRicochetNeedleVisibleInClip(
  clipBounds: ArmorDeflectClipBounds,
  cx: number,
  cy: number,
  ux: number,
  uy: number,
  tailDist: number,
  tipDist: number,
  shoulderFrac: number,
  halfW: number,
): boolean {
  const len = tipDist - tailDist;
  if (!(len > 1e-4) || !(halfW > 1e-4)) {
    return false;
  }
  const midDist = tailDist + len * shoulderFrac;
  const px = -uy;
  const py = ux;
  return isQuadVisibleInClip(
    clipBounds,
    cx + ux * tailDist,
    cy + uy * tailDist,
    cx + ux * midDist + px * halfW,
    cy + uy * midDist + py * halfW,
    cx + ux * tipDist,
    cy + uy * tipDist,
    cx + ux * midDist - px * halfW,
    cy + uy * midDist - py * halfW,
  );
}

/**
 * Draws a two-wing V-shaped metallic glance chevron whose apex points along `(nx, ny)`
 * (`impactAngle + Math.PI`) with a zero-overlap miter seam.
 */
function drawGlanceChevron(
  g: ArmorDeflectGraphicsLike,
  fastWebGL: boolean,
  clipBounds: ArmorDeflectClipBounds,
  apexX: number,
  apexY: number,
  nx: number,
  ny: number,
  tx: number,
  ty: number,
  armLen: number,
  backSweep: number,
  halfW: number,
): void {
  const o0x = apexX + nx * halfW;
  const o0y = apexY + ny * halfW;
  const i0x = apexX - nx * halfW;
  const i0y = apexY - ny * halfW;

  const sweepX = nx * backSweep;
  const sweepY = ny * backSweep;
  const armX = tx * armLen;
  const armY = ty * armLen;

  // Left chevron wing (o0 -> oL -> iL -> i0)
  fillClippedQuad(
    g,
    fastWebGL,
    clipBounds,
    o0x,
    o0y,
    o0x - armX - sweepX,
    o0y - armY - sweepY,
    i0x - armX - sweepX,
    i0y - armY - sweepY,
    i0x,
    i0y,
  );

  // Right chevron wing (o0 -> i0 -> iR -> oR) sharing miter seam (o0, i0)
  fillClippedQuad(
    g,
    fastWebGL,
    clipBounds,
    o0x,
    o0y,
    i0x,
    i0y,
    i0x + armX - sweepX,
    i0y + armY - sweepY,
    o0x + armX - sweepX,
    o0y + armY - sweepY,
  );
}

/**
 * Draws a strictly convex 4-vertex metallic ricochet needle kite along unit direction `(ux, uy)`.
 */
function drawRicochetNeedle(
  g: ArmorDeflectGraphicsLike,
  fastWebGL: boolean,
  clipBounds: ArmorDeflectClipBounds,
  cx: number,
  cy: number,
  ux: number,
  uy: number,
  tailDist: number,
  tipDist: number,
  shoulderFrac: number,
  halfW: number,
): void {
  const len = tipDist - tailDist;
  if (!(len > 1e-4) || !(halfW > 1e-4)) {
    return;
  }
  const midDist = tailDist + len * shoulderFrac;
  const px = -uy;
  const py = ux;

  const v0x = cx + ux * tailDist;
  const v0y = cy + uy * tailDist;
  const v1x = cx + ux * midDist + px * halfW;
  const v1y = cy + uy * midDist + py * halfW;
  const v2x = cx + ux * tipDist;
  const v2y = cy + uy * tipDist;
  const v3x = cx + ux * midDist - px * halfW;
  const v3y = cy + uy * midDist - py * halfW;

  fillClippedQuad(g, fastWebGL, clipBounds, v0x, v0y, v1x, v1y, v2x, v2y, v3x, v3y);
}

// ---------------------------------------------------------------------------
// ArmorDeflectFxPool
// ---------------------------------------------------------------------------

export class ArmorDeflectFxPool {
  private readonly slots: MutableArmorDeflectSlot[];
  private count = 0;
  private nextSeq = 1;
  private brightCooldownMs = 0;

  constructor() {
    this.slots = new Array<MutableArmorDeflectSlot>(MAX_ARMOR_DEFLECT_CUES);
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      this.slots[i] = {
        active: false,
        x: 0,
        y: 0,
        impactAngle: -Math.PI * 0.5,
        cosImpact: 0,
        sinImpact: -1,
        cosNormal: 0,
        sinNormal: 1,
        n0x: -1,
        n0y: 0,
        n1x: 1,
        n1y: 0,
        n2x: 1,
        n2y: 0,
        hardness: DEFAULT_HARDNESS,
        isCrit: false,
        isRedline: false,
        armorMitigatedRatio: DEFAULT_MITIGATED_RATIO,
        needleCount: 2,
        bright: true,
        seq: 0,
        elapsedMs: 0,
        lifeMs: ARMOR_DEFLECT_MIN_LIFE_MS,
      };
    }
  }

  /**
   * Triggers a metallic armor-deflection cue at `(x, y)` for an armored hit.
   * Fails closed (returns `false` without mutating state) on `null`/`undefined`,
   * non-finite numbers, or coordinates/values exceeding `1e6` in magnitude.
   */
  public trigger(input: ArmorDeflectTriggerInput | null | undefined): boolean {
    if (input === null || input === undefined || typeof input !== 'object') {
      return false;
    }

    const x = input.x;
    const y = input.y;
    const impactAngle = input.impactAngle;
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(impactAngle) ||
      Math.abs(x) > MAX_SAFE_COORD_ABS ||
      Math.abs(y) > MAX_SAFE_COORD_ABS ||
      Math.abs(impactAngle) > MAX_SAFE_COORD_ABS
    ) {
      return false;
    }

    const rawHardness = input.hardness;
    if (
      rawHardness !== undefined &&
      (!Number.isFinite(rawHardness) || Math.abs(rawHardness) > MAX_SAFE_COORD_ABS)
    ) {
      return false;
    }

    const rawMitigated = input.armorMitigatedRatio;
    if (
      rawMitigated !== undefined &&
      (!Number.isFinite(rawMitigated) || Math.abs(rawMitigated) > MAX_SAFE_COORD_ABS)
    ) {
      return false;
    }

    const hardness = rawHardness === undefined ? DEFAULT_HARDNESS : clamp01(rawHardness);
    const armorMitigatedRatio =
      rawMitigated === undefined ? DEFAULT_MITIGATED_RATIO : clamp01(rawMitigated);
    const isCrit = Boolean(input.isCrit);
    const isRedline = Boolean(input.isRedline);

    let slotIndex = -1;
    let oldestElapsed = -1;
    let oldestSeq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      const candidate = this.slots[i]!;
      if (!candidate.active || isPoisonedOrExpiredSlot(candidate.elapsedMs, candidate.lifeMs)) {
        slotIndex = i;
        break;
      }
      if (
        candidate.elapsedMs > oldestElapsed ||
        (candidate.elapsedMs === oldestElapsed && candidate.seq < oldestSeq)
      ) {
        oldestElapsed = candidate.elapsedMs;
        oldestSeq = candidate.seq;
        slotIndex = i;
      }
    }
    if (slotIndex === -1) {
      slotIndex = 0;
    }

    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
    ) {
      this.brightCooldownMs = ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS;
    }
    let bright = false;
    if (this.brightCooldownMs <= 0) {
      bright = true;
      this.brightCooldownMs = ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS;
    }

    const seq = this.nextSeq;
    this.nextSeq += 1;

    const cosImpact = normalizeUnitComponent(Math.cos(impactAngle));
    const sinImpact = normalizeUnitComponent(Math.sin(impactAngle));
    const cosNormal = normalizeUnitComponent(-cosImpact);
    const sinNormal = normalizeUnitComponent(-sinImpact);

    const seedIdx = seq & 7;
    const angle0 = impactAngle - NEEDLE_LEFT_PI_OFFSETS[seedIdx]! * Math.PI;
    const angle1 = impactAngle + NEEDLE_RIGHT_PI_OFFSETS[seedIdx]! * Math.PI;
    const thirdSign = (seedIdx & 1) === 0 ? 1 : -1;
    const angle2 = impactAngle + thirdSign * NEEDLE_THIRD_PI_OFFSETS[seedIdx]! * Math.PI;

    const needleCount =
      hardness >= 0.65 || armorMitigatedRatio >= 0.45 || isCrit || isRedline ? 3 : 2;
    const lifeMs = clamp(
      ARMOR_DEFLECT_MIN_LIFE_MS +
        hardness * 24 +
        armorMitigatedRatio * 10 +
        (isCrit ? 16 : 0) +
        (isRedline ? 6 : 0),
      ARMOR_DEFLECT_MIN_LIFE_MS,
      ARMOR_DEFLECT_MAX_LIFE_MS,
    );

    const slot = this.slots[slotIndex]!;
    const reusingInactive = !slot.active;
    slot.active = true;
    slot.x = x === 0 ? 0 : x;
    slot.y = y === 0 ? 0 : y;
    slot.impactAngle = impactAngle === 0 ? 0 : impactAngle;
    slot.cosImpact = cosImpact;
    slot.sinImpact = sinImpact;
    slot.cosNormal = cosNormal;
    slot.sinNormal = sinNormal;
    slot.n0x = normalizeUnitComponent(Math.cos(angle0));
    slot.n0y = normalizeUnitComponent(Math.sin(angle0));
    slot.n1x = normalizeUnitComponent(Math.cos(angle1));
    slot.n1y = normalizeUnitComponent(Math.sin(angle1));
    slot.n2x = normalizeUnitComponent(Math.cos(angle2));
    slot.n2y = normalizeUnitComponent(Math.sin(angle2));
    slot.hardness = hardness;
    slot.isCrit = isCrit;
    slot.isRedline = isRedline;
    slot.armorMitigatedRatio = armorMitigatedRatio;
    slot.needleCount = needleCount;
    slot.bright = bright;
    slot.seq = seq;
    slot.elapsedMs = 0;
    slot.lifeMs = lifeMs;

    if (reusingInactive && this.count < MAX_ARMOR_DEFLECT_CUES) {
      this.count += 1;
    }
    return true;
  }

  /**
   * Advances only the WCAG 2.1 SC 2.3.1 340ms bright-flash refractory timer using wall-clock dtMs,
   * so cooldown keeps draining during hitstop freeze or when zero slots are active.
   * Safely ignores `NaN`, non-finite, `<= 0`, or `> 1e6` deltas.
   */
  public tickBrightCooldown(rawDtMs: number): void {
    const dt = sanitizeSafeDtMs(rawDtMs);
    if (!Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs < 0) {
      this.brightCooldownMs = ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS;
      return;
    }
    const clamped =
      this.brightCooldownMs > ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
        ? ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
        : this.brightCooldownMs;
    if (dt <= 0 || clamped <= 0) {
      this.brightCooldownMs = clamped === 0 ? 0 : clamped;
      return;
    }
    this.brightCooldownMs = Math.max(0, clamped - dt);
  }

  /**
   * Cross-pool WCAG 2.1 SC 2.3.1 bright-flash interlock:
   * raises the refractory cooldown up to `ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS` (340ms) when a peer
   * pool opens a bright burst so combined flashes remain strictly <= 2.94 Hz (< 3.0 Hz).
   */
  public notifyExternalBrightBurst(cooldownMs = ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS): void {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
    ) {
      this.brightCooldownMs = ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS;
    }
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const clamped = Math.min(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS, cooldownMs);
    if (clamped > this.brightCooldownMs) {
      this.brightCooldownMs = clamped;
    }
  }

  public update(dtMs: number, tickCooldown = true): void {
    const dt = sanitizeSafeDtMs(dtMs);
    if (tickCooldown) {
      if (!Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs < 0) {
        this.brightCooldownMs = ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS;
      } else {
        const clamped =
          this.brightCooldownMs > ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
            ? ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
            : this.brightCooldownMs;
        this.brightCooldownMs =
          dt > 0 && clamped > 0 ? Math.max(0, clamped - dt) : clamped === 0 ? 0 : clamped;
      }
    }
    if (this.count === 0) {
      return;
    }
    let live = 0;
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        continue;
      }
      const prevElapsed = slot.elapsedMs;
      const lifeMs = slot.lifeMs;
      const nextElapsed = prevElapsed + dt;
      if (
        isPoisonedOrExpiredSlot(prevElapsed, lifeMs) ||
        isPoisonedOrExpiredSlot(nextElapsed, lifeMs)
      ) {
        slot.active = false;
        slot.elapsedMs = 0;
        slot.lifeMs = ARMOR_DEFLECT_MIN_LIFE_MS;
        continue;
      }
      slot.elapsedMs = nextElapsed;
      live += 1;
    }
    this.count = live;
  }

  public reset(preserveBrightCooldown = false): void {
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      const slot = this.slots[i]!;
      slot.active = false;
      slot.elapsedMs = 0;
      slot.bright = true;
      slot.seq = 0;
    }
    this.count = 0;
    this.nextSeq = 1;
    if (preserveBrightCooldown === true) {
      if (
        !Number.isFinite(this.brightCooldownMs) ||
        this.brightCooldownMs < 0 ||
        this.brightCooldownMs > ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
      ) {
        this.brightCooldownMs = ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS;
      } else if (this.brightCooldownMs === 0) {
        this.brightCooldownMs = 0;
      }
    } else {
      this.brightCooldownMs = 0;
    }
  }

  public clear(): void {
    this.reset(false);
  }

  public isActive(): boolean {
    return this.count > 0;
  }

  public getActiveCount(): number {
    return this.count;
  }

  public getBrightCooldownRemainingMs(): number {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS
    ) {
      return ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS;
    }
    return this.brightCooldownMs === 0 ? 0 : this.brightCooldownMs;
  }

  /**
   * Non-hot-path read-only snapshot helper for deterministic inspection and unit testing.
   */
  public getActiveSnapshots(): readonly ArmorDeflectCueSnapshot[] {
    const snapshots: ArmorDeflectCueSnapshot[] = [];
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active || isPoisonedOrExpiredSlot(slot.elapsedMs, slot.lifeMs)) {
        continue;
      }
      snapshots.push({
        x: slot.x,
        y: slot.y,
        impactAngle: slot.impactAngle,
        hardness: slot.hardness,
        isCrit: slot.isCrit,
        isRedline: slot.isRedline,
        armorMitigatedRatio: slot.armorMitigatedRatio,
        needleCount: slot.needleCount,
        bright: slot.bright,
        elapsedMs: slot.elapsedMs,
        lifeMs: slot.lifeMs,
      });
    }
    return snapshots;
  }

  /**
   * Renders all active metallic armor-deflection cues with zero heap allocations:
   * (a) dark-backed metallic glance chevron facing `impactAngle + Math.PI`;
   * (b) 2..3 tangent-grazing metallic ricochet needles (`impactAngle ± (0.36..0.48)*PI`);
   * (c) 1 armor-piercing gold core needle when `isCrit === true`.
   * Emits 0 stroked paths on both WebGL (`fillTriangle`) and Canvas2D (`fillClippedConvexPolyCanvas2D`),
   * and strictly clips all vertices inside `clipBounds`.
   */
  public render(
    g: ArmorDeflectGraphicsLike,
    clipBounds: ArmorDeflectClipBounds,
    accessibility?: AccessibilitySettings | null,
  ): void {
    if (
      !g ||
      typeof g !== 'object' ||
      typeof g.fillStyle !== 'function' ||
      !clipBounds ||
      this.count === 0 ||
      !isValidClipBounds(clipBounds)
    ) {
      return;
    }

    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;
    const fastWebGL = isFastWebGLGraphics(g);
    if (
      !fastWebGL &&
      (typeof g.beginPath !== 'function' ||
        typeof g.moveTo !== 'function' ||
        typeof g.lineTo !== 'function' ||
        typeof g.closePath !== 'function' ||
        typeof g.fillPath !== 'function')
    ) {
      return;
    }
    const globalFlashT = resolveArmorDeflectFlash(accessibility);
    const reducedMotion =
      accessibility !== null &&
      accessibility !== undefined &&
      typeof accessibility === 'object' &&
      accessibility.reducedMotion === true;

    let throttledCount = 0;
    let hasBrightSlot = false;
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active || isPoisonedOrExpiredSlot(slot.elapsedMs, slot.lifeMs)) {
        continue;
      }
      const progress = clamp01(slot.elapsedMs / slot.lifeMs);
      if (1 - progress <= 0) {
        continue;
      }
      if (slot.bright) {
        hasBrightSlot = true;
      } else {
        throttledCount += 1;
      }
    }
    const throttledNormAlpha = ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE / Math.max(1, throttledCount);

    // Pool-level Pass-1: ALL bright-slot dark backings strictly BEFORE ANY foreground (darkAfterBright === 0).
    // Throttled (!bright) slots emit 0 dark backing so rapid repeats never darken #FFFDF7 hit-flash surfaces.
    if (hasBrightSlot) {
      for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
        const slot = this.slots[i]!;
        if (!slot.active || !slot.bright || isPoisonedOrExpiredSlot(slot.elapsedMs, slot.lifeMs)) {
          continue;
        }
        const progress = clamp01(slot.lifeMs > 0 ? slot.elapsedMs / slot.lifeMs : 1);
        const remain = 1 - progress;
        if (remain <= 0) {
          continue;
        }
        const fade = remain * Math.sqrt(remain);
        const backingAlpha = fade * BACKING_BASE_ALPHA;
        const steelAlpha = fade * (STEEL_BASE_ALPHA + STEEL_FLASH_ALPHA_BOOST * globalFlashT);
        const critAlpha = fade * (CRIT_BASE_ALPHA + CRIT_FLASH_ALPHA_BOOST * globalFlashT);
        if (
          backingAlpha <= MIN_DRAW_FADE ||
          (steelAlpha <= MIN_DRAW_FADE && (!slot.isCrit || critAlpha <= MIN_DRAW_FADE))
        ) {
          continue;
        }
        const intensityScale =
          0.88 +
          0.24 * slot.hardness +
          0.14 * slot.armorMitigatedRatio +
          (slot.isCrit ? 0.12 : 0) +
          (slot.isRedline ? 0.06 : 0);
        const maxExtent = 48 * intensityScale;
        const cx = slot.x;
        const cy = slot.y;
        if (
          cx + maxExtent <= minX ||
          cx - maxExtent >= maxX ||
          cy + maxExtent <= minY ||
          cy - maxExtent >= maxY
        ) {
          continue;
        }
        const geomRemain = reducedMotion ? 0.65 : remain;
        const ease = 1 - geomRemain * geomRemain;
        const nx = slot.cosNormal;
        const ny = slot.sinNormal;
        const tx = -ny;
        const ty = nx;
        const widthScale = clamp(intensityScale, 0.9, 1.25);
        const apexTravel = (1.8 + 4.4 * ease) * intensityScale;
        const apexX = cx + nx * apexTravel;
        const apexY = cy + ny * apexTravel;
        const armLen = (7.2 + 4.8 * ease) * intensityScale;
        const chevHalfW = (1.35 + 0.45 * geomRemain) * widthScale;
        const needleHalfW = (1.15 + 0.55 * geomRemain) * widthScale;
        const tailBase = (3.5 + 15.5 * ease) * intensityScale;
        const lenBase = (9.5 + 8.5 * geomRemain) * intensityScale;
        const n0Tail = tailBase;
        const n0Tip = n0Tail + lenBase;
        const n1Tail = (3.5 + 15.5 * ease * 0.96) * intensityScale;
        const n1Tip = n1Tail + lenBase * 0.92;
        const n2Tail = (3.5 + 15.5 * ease * 1.12) * intensityScale;
        const n2Tip = n2Tail + lenBase * 0.78;
        const critTail = (-1.5 + 3.0 * ease) * intensityScale;
        const critTip = critTail + (13.0 + 7.0 * geomRemain) * intensityScale;
        const critHalfW = (1.55 + 0.65 * geomRemain) * clamp(intensityScale, 0.95, 1.25);

        const backSweep = armLen * 0.56;
        beginLazyPassStyle(ARMOR_DEFLECT_BACKING_HEX, backingAlpha);
        if (steelAlpha > MIN_DRAW_FADE) {
          if (
            isGlanceChevronVisibleInClip(
              clipBounds,
              apexX,
              apexY,
              nx,
              ny,
              tx,
              ty,
              armLen,
              backSweep,
              chevHalfW,
            )
          ) {
            drawGlanceChevron(
              g,
              fastWebGL,
              clipBounds,
              apexX,
              apexY,
              nx,
              ny,
              tx,
              ty,
              armLen + 1.6,
              (armLen + 1.6) * 0.56,
              chevHalfW + 1.25,
            );
          }
          if (
            isRicochetNeedleVisibleInClip(
              clipBounds,
              cx,
              cy,
              slot.n0x,
              slot.n0y,
              n0Tail,
              n0Tip,
              0.28,
              needleHalfW,
            )
          ) {
            drawRicochetNeedle(
              g,
              fastWebGL,
              clipBounds,
              cx,
              cy,
              slot.n0x,
              slot.n0y,
              n0Tail - 1.2,
              n0Tip + 1.5,
              0.28,
              needleHalfW + 1.1,
            );
          }
          if (
            isRicochetNeedleVisibleInClip(
              clipBounds,
              cx,
              cy,
              slot.n1x,
              slot.n1y,
              n1Tail,
              n1Tip,
              0.28,
              needleHalfW,
            )
          ) {
            drawRicochetNeedle(
              g,
              fastWebGL,
              clipBounds,
              cx,
              cy,
              slot.n1x,
              slot.n1y,
              n1Tail - 1.2,
              n1Tip + 1.5,
              0.28,
              needleHalfW + 1.1,
            );
          }
          if (
            slot.needleCount >= 3 &&
            isRicochetNeedleVisibleInClip(
              clipBounds,
              cx,
              cy,
              slot.n2x,
              slot.n2y,
              n2Tail,
              n2Tip,
              0.28,
              needleHalfW,
            )
          ) {
            drawRicochetNeedle(
              g,
              fastWebGL,
              clipBounds,
              cx,
              cy,
              slot.n2x,
              slot.n2y,
              n2Tail - 1.2,
              n2Tip + 1.5,
              0.28,
              needleHalfW + 1.1,
            );
          }
        }
        if (
          slot.isCrit &&
          critAlpha > MIN_DRAW_FADE &&
          isRicochetNeedleVisibleInClip(
            clipBounds,
            cx,
            cy,
            slot.cosImpact,
            slot.sinImpact,
            critTail,
            critTip,
            0.3,
            critHalfW,
          )
        ) {
          drawRicochetNeedle(
            g,
            fastWebGL,
            clipBounds,
            cx,
            cy,
            slot.cosImpact,
            slot.sinImpact,
            critTail - 1.3,
            critTip + 1.6,
            0.3,
            critHalfW + 1.15,
          );
        }
      }
    }

    // Pool-level Pass-2: ALL bright metallic steel + crit gold foregrounds & !bright unbacked single-streak cues.
    for (let i = 0; i < MAX_ARMOR_DEFLECT_CUES; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active || isPoisonedOrExpiredSlot(slot.elapsedMs, slot.lifeMs)) {
        continue;
      }

      const progress = clamp01(slot.lifeMs > 0 ? slot.elapsedMs / slot.lifeMs : 1);
      const remain = 1 - progress;
      if (remain <= 0) {
        continue;
      }

      const fade = remain * Math.sqrt(remain);
      const intensityScale =
        0.88 +
        0.24 * slot.hardness +
        0.14 * slot.armorMitigatedRatio +
        (slot.isCrit ? 0.12 : 0) +
        (slot.isRedline ? 0.06 : 0);

      // Conservative whole-slot AABB early reject before any fillStyle or clip work.
      const maxExtent = 48 * intensityScale;
      const cx = slot.x;
      const cy = slot.y;
      if (
        cx + maxExtent <= minX ||
        cx - maxExtent >= maxX ||
        cy + maxExtent <= minY ||
        cy - maxExtent >= maxY
      ) {
        continue;
      }

      const geomRemain = reducedMotion ? 0.65 : remain;
      const ease = 1 - geomRemain * geomRemain;
      const widthScale = clamp(intensityScale, 0.9, 1.25);
      const needleHalfW = (1.15 + 0.55 * geomRemain) * widthScale;
      const tailBase = (3.5 + 15.5 * ease) * intensityScale;
      const lenBase = (9.5 + 8.5 * geomRemain) * intensityScale;
      const n0Tail = tailBase;
      const n0Tip = n0Tail + lenBase;

      const steadySteel = slot.isRedline
        ? ARMOR_DEFLECT_REDLINE_STEADY_HEX
        : ARMOR_DEFLECT_STEEL_STEADY_HEX;

      if (!slot.bright) {
        // Throttled repeat (!bright): zero dark backing, zero crit gold core, single unbacked streak normalized by 1/K.
        const throttledAlpha = fade * throttledNormAlpha;
        if (fade > MIN_DRAW_FADE && throttledAlpha > 0.001) {
          beginLazyPassStyle(steadySteel, throttledAlpha);
          drawRicochetNeedle(
            g,
            fastWebGL,
            clipBounds,
            cx,
            cy,
            slot.n0x,
            slot.n0y,
            n0Tail,
            n0Tip,
            0.28,
            needleHalfW * 0.85,
          );
        }
        continue;
      }

      const slotFlashT = globalFlashT;
      const steelAlpha = fade * (STEEL_BASE_ALPHA + STEEL_FLASH_ALPHA_BOOST * slotFlashT);
      const critAlpha = fade * (CRIT_BASE_ALPHA + CRIT_FLASH_ALPHA_BOOST * slotFlashT);
      if (steelAlpha <= MIN_DRAW_FADE && (!slot.isCrit || critAlpha <= MIN_DRAW_FADE)) {
        continue;
      }

      const nx = slot.cosNormal;
      const ny = slot.sinNormal;
      const tx = -ny;
      const ty = nx;
      // Glance chevron geometry (strictly steady across Flash-OFF / Flash-ON; frozen under reducedMotion).
      const apexTravel = (1.8 + 4.4 * ease) * intensityScale;
      const apexX = cx + nx * apexTravel;
      const apexY = cy + ny * apexTravel;
      const armLen = (7.2 + 4.8 * ease) * intensityScale;
      const backSweep = armLen * 0.56;
      const chevHalfW = (1.35 + 0.45 * geomRemain) * widthScale;

      const n1Tail = (3.5 + 15.5 * ease * 0.96) * intensityScale;
      const n1Tip = n1Tail + lenBase * 0.92;
      const n2Tail = (3.5 + 15.5 * ease * 1.12) * intensityScale;
      const n2Tip = n2Tail + lenBase * 0.78;

      const critTail = (-1.5 + 3.0 * ease) * intensityScale;
      const critTip = critTail + (13.0 + 7.0 * geomRemain) * intensityScale;
      const critHalfW = (1.55 + 0.65 * geomRemain) * clamp(intensityScale, 0.95, 1.25);

      // 2. Metallic steel foreground pass (glance chevron + 2..3 ricochet needles).
      if (steelAlpha > MIN_DRAW_FADE) {
        const flashSteel = slot.isRedline
          ? ARMOR_DEFLECT_REDLINE_FLASH_HEX
          : ARMOR_DEFLECT_STEEL_FLASH_HEX;
        const steelColor =
          slotFlashT > 0 ? lerpColorHex(steadySteel, flashSteel, slotFlashT) : steadySteel;

        beginLazyPassStyle(steelColor, steelAlpha);
        drawGlanceChevron(
          g,
          fastWebGL,
          clipBounds,
          apexX,
          apexY,
          nx,
          ny,
          tx,
          ty,
          armLen,
          backSweep,
          chevHalfW,
        );
        drawRicochetNeedle(
          g,
          fastWebGL,
          clipBounds,
          cx,
          cy,
          slot.n0x,
          slot.n0y,
          n0Tail,
          n0Tip,
          0.28,
          needleHalfW,
        );
        drawRicochetNeedle(
          g,
          fastWebGL,
          clipBounds,
          cx,
          cy,
          slot.n1x,
          slot.n1y,
          n1Tail,
          n1Tip,
          0.28,
          needleHalfW,
        );
        if (slot.needleCount >= 3) {
          drawRicochetNeedle(
            g,
            fastWebGL,
            clipBounds,
            cx,
            cy,
            slot.n2x,
            slot.n2y,
            n2Tail,
            n2Tip,
            0.28,
            needleHalfW,
          );
        }
      }

      // 3. Armor-piercing gold core needle pass (crit hits only).
      if (slot.isCrit && critAlpha > MIN_DRAW_FADE) {
        const critColor =
          slotFlashT > 0
            ? lerpColorHex(
                ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX,
                ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
                slotFlashT,
              )
            : ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX;

        beginLazyPassStyle(critColor, critAlpha);
        drawRicochetNeedle(
          g,
          fastWebGL,
          clipBounds,
          cx,
          cy,
          slot.cosImpact,
          slot.sinImpact,
          critTail,
          critTip,
          0.3,
          critHalfW,
        );
      }
    }
  }
}
