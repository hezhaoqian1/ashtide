/**
 * Pure, zero-GC, read-only ranged telegraph visualizer for `ember-spitter` (烬喉远吐).
 * Renderer-agnostic, zero-DOM, deterministic imports; zero strokePath calls on WebGL or Canvas2D,
 * 100% clipped to clipBounds (including Boss HP Bar / Law Badge clearance),
 * WCAG 1.4.11 (>= 3.0:1 vs #25282f) and strictly monotonic Flash-OFF..ON luminance,
 * continuous breathing pulse strictly < 2.0 Hz (1.5 Hz) to respect WCAG 2.1 SC 2.3.1.
 */

import {
  DEFAULT_ACCESSIBILITY,
  clamp,
  clamp01,
  lerp,
  type AccessibilitySettings,
} from './config';
import type { AshlingVisualGraphicsLike } from './ashlingVisuals';
import { tryFillConvexPolyFanFastBatch } from './fastGraphicsBatch';
import type { GraphicsLike, TurretClipBounds } from './turretVisuals';

/** Reference asphalt tone used for WCAG 1.4.11 contrast checks. */
export const RANGED_TELEGRAPH_ASPHALT_HEX = 0x25282f;
/** Highway top engage line matching `TOP_ENGAGE_Y` in sim constants. */
export const RANGED_TELEGRAPH_TOP_ENGAGE_Y = 74;
/** `ember-spitter` visible pre-spit telegraph duration in 60Hz ticks (33 ticks = 0.55s). */
export const EMBER_SPITTER_TELEGRAPH_TICKS = 33;
/** Charge progress threshold entering final imminent lock-on state (~0.15s / 9 ticks remaining). */
export const EMBER_SPITTER_IMMINENT_RATIO = 0.72;
/** Smooth breathing pulse frequency in Hz (strictly < 2.0 Hz WCAG 2.1 SC 2.3.1 ceiling). */
export const EMBER_SPITTER_PULSE_HZ = 1.5;
/** Stop-line tolerance in px matching sim `SCORCH_HEXER_STOP_TOLERANCE_PX` (`1e-6`). */
export const EMBER_SPITTER_STOP_TOLERANCE_PX = 1e-6;

/** Dark outline backing for high contrast over asphalt and 1x/2x Bulwark aura. */
export const EMBER_SPITTER_BACKING_HEX = 0x0d1015;
/** Steady (Flash-OFF) toxic-emerald contracting bracket color (>= 6.1:1 blended vs #25282f). */
export const EMBER_SPITTER_BRACKET_STEADY_HEX = 0x6ee79c;
/** Flash-ON peak acid-chartreuse bracket color (strictly brighter than steady). */
export const EMBER_SPITTER_BRACKET_FLASH_HEX = 0xbef264;
/** Steady (Flash-OFF) swelling acid-sac core color (>= 5.3:1 blended vs #25282f). */
export const EMBER_SPITTER_SAC_STEADY_HEX = 0x84cc48;
/** Flash-ON peak acid-sac core color (strictly brighter than steady). */
export const EMBER_SPITTER_SAC_FLASH_HEX = 0xd9f99d;
/** Steady (Flash-OFF) imminent downward acid-jet tip color (>= 7.3:1 blended vs #25282f). */
export const EMBER_SPITTER_IMMINENT_STEADY_HEX = 0xa3e635;
/** Flash-ON peak imminent downward acid-jet tip color (strictly brighter than steady). */
export const EMBER_SPITTER_IMMINENT_FLASH_HEX = 0xecfccb;

export interface RangedTelegraphAsherLike {
  readonly kind: string;
  readonly isBoss?: boolean | undefined;
  readonly hp: number;
  readonly y: number;
  readonly radius: number;
  readonly stopRange?: number | undefined;
  readonly rangedAttackIntervalTicks?: number | undefined;
  readonly rangedCooldownTicks?: number | undefined;
  readonly chargeInterruptStaggerTicks?: number | undefined;
  readonly phaseTransitionTicks?: number | undefined;
}

export interface EmberSpitterTelegraphState {
  readonly active: boolean;
  readonly chargeRatio: number;
  readonly imminent: boolean;
  readonly ticksRemaining: number;
}

export interface MutableEmberSpitterTelegraphState {
  active: boolean;
  chargeRatio: number;
  imminent: boolean;
  ticksRemaining: number;
}

const RETICLE_START_SCALE = 1.48;
const RETICLE_END_SCALE = 0.96;
const IMMINENT_TIP_MAX_SCALE = 0.75;
const TWO_PI = Math.PI * 2;
const MAX_SAFE_COORD_ABS = 1e6;
const MAX_SAFE_BOUNDS_ABS = 1e6;
const MAX_SAFE_RADIUS = 1e4;
const MAX_SAFE_CLIP_VERTEX_ABS = 2e6;
const MAX_SAFE_TICKS = 1e6;
const MAX_SAFE_HP = 1e12;
/** 24-step flash macro-quantization guaranteeing 0 raw/float/8-bit luminance inversions across 0..100% while preserving 8-tier strict monotonicity. */
const RANGED_FLASH_MACRO_STEPS = 24;

/** Reusable 8-vertex scratch buffers for exact Sutherland-Hodgman quad/tri clipping (Zero-GC). */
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

// Precomputed 4 corner-arc bracket directions (NE, SE, SW, NW) — strictly zero-GC
const BRACKET_DIR_COS = new Float64Array([
  Math.SQRT1_2,
  Math.SQRT1_2,
  -Math.SQRT1_2,
  -Math.SQRT1_2,
]);
const BRACKET_DIR_SIN = new Float64Array([
  -Math.SQRT1_2,
  Math.SQRT1_2,
  Math.SQRT1_2,
  -Math.SQRT1_2,
]);
// Precomputed 6-gon unit circle vertices for swelling acid sac (strictly zero-GC)
const SAC_HEX_COS = new Float64Array([
  1,
  0.5,
  -0.5,
  -1,
  -0.5,
  0.5,
]);
const SAC_HEX_SIN = new Float64Array([
  0,
  0.8660254037844386,
  0.8660254037844386,
  0,
  -0.8660254037844386,
  -0.8660254037844386,
]);

export function createEmberSpitterTelegraphScratch(): MutableEmberSpitterTelegraphState {
  return {
    active: false,
    chargeRatio: 0,
    imminent: false,
    ticksRemaining: 0,
  };
}

function resetTelegraphOut(out: MutableEmberSpitterTelegraphState): EmberSpitterTelegraphState {
  out.active = false;
  out.chargeRatio = 0;
  out.imminent = false;
  out.ticksRemaining = 0;
  return out;
}

/**
 * Pure zero-GC, read-only sampler reading existing hashed `rangedCooldownTicks` on an `ember-spitter`.
 * Activates ONLY in the genuine final 0.55s (33 ticks) pre-spit phase while halted at `stopY`,
 * alive, un-staggered, and inside the engageable highway corridor.
 * Automatically extinguishes on knockback out of `stopRange`, death, stagger/freeze, or out-of-bounds.
 */
export function sampleEmberSpitterTelegraphInto(
  asher: RangedTelegraphAsherLike | null | undefined,
  defenseLineY: number,
  out: MutableEmberSpitterTelegraphState,
  topEngageY = RANGED_TELEGRAPH_TOP_ENGAGE_Y,
): EmberSpitterTelegraphState {
  if (
    asher === null ||
    asher === undefined ||
    typeof asher !== 'object' ||
    asher.kind !== 'ember-spitter' ||
    asher.isBoss === true ||
    !Number.isFinite(asher.hp) ||
    asher.hp <= 0 ||
    asher.hp > MAX_SAFE_HP ||
    !Number.isFinite(asher.y) ||
    Math.abs(asher.y) > MAX_SAFE_COORD_ABS ||
    !Number.isFinite(asher.radius) ||
    asher.radius <= 0 ||
    asher.radius > MAX_SAFE_RADIUS ||
    !Number.isFinite(defenseLineY) ||
    Math.abs(defenseLineY) > MAX_SAFE_COORD_ABS ||
    !Number.isFinite(topEngageY) ||
    Math.abs(topEngageY) > MAX_SAFE_COORD_ABS
  ) {
    return resetTelegraphOut(out);
  }

  // Match engine.ts freeze/stagger gate: staggered or phase-transitioning ashers do not tick ranged cooldown
  if (
    (asher.chargeInterruptStaggerTicks !== undefined &&
      (!Number.isFinite(asher.chargeInterruptStaggerTicks) ||
        Math.abs(asher.chargeInterruptStaggerTicks) > MAX_SAFE_TICKS ||
        asher.chargeInterruptStaggerTicks > 0)) ||
    (asher.phaseTransitionTicks !== undefined &&
      (!Number.isFinite(asher.phaseTransitionTicks) ||
        Math.abs(asher.phaseTransitionTicks) > MAX_SAFE_TICKS ||
        asher.phaseTransitionTicks > 0))
  ) {
    return resetTelegraphOut(out);
  }

  // Must be physically inside the engageable highway corridor (above defense line and past top engage line)
  if (asher.y + asher.radius <= topEngageY || asher.y >= defenseLineY) {
    return resetTelegraphOut(out);
  }

  const stopRange = asher.stopRange;
  const interval = asher.rangedAttackIntervalTicks;
  const cooldown = asher.rangedCooldownTicks;
  if (
    stopRange === undefined ||
    !Number.isFinite(stopRange) ||
    stopRange <= 0 ||
    stopRange > MAX_SAFE_COORD_ABS ||
    interval === undefined ||
    !Number.isFinite(interval) ||
    interval <= 0 ||
    interval > MAX_SAFE_TICKS ||
    cooldown === undefined ||
    !Number.isFinite(cooldown)
  ) {
    return resetTelegraphOut(out);
  }

  // Must be parked at/within its ranged firing line (1:1 parity with engine.ts SCORCH_HEXER_STOP_TOLERANCE_PX)
  const stopY = defenseLineY - stopRange;
  if (asher.y < stopY - EMBER_SPITTER_STOP_TOLERANCE_PX) {
    return resetTelegraphOut(out);
  }

  const windowTicks = Math.min(EMBER_SPITTER_TELEGRAPH_TICKS, interval);
  if (windowTicks <= 0 || cooldown <= 0 || cooldown > windowTicks) {
    return resetTelegraphOut(out);
  }

  // Linearly ramps from 0 at cooldown === windowTicks up to 1.0 right before firing (cooldown <= 1)
  const chargeRatio =
    windowTicks <= 1 ? 1 : clamp01((windowTicks - cooldown) / (windowTicks - 1));
  out.active = true;
  out.chargeRatio = chargeRatio;
  out.imminent = chargeRatio >= EMBER_SPITTER_IMMINENT_RATIO;
  out.ticksRemaining = cooldown;
  return out;
}

function quantizeFlashStep(t: number, steps: number): number {
  if (!Number.isFinite(t) || t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  return steps > 0 ? Math.round(t * steps) / steps : t;
}

function srgbByteToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(v: number): number {
  if (!Number.isFinite(v) || v <= 0) {
    return 0;
  }
  const c = v >= 1 ? 1 : v;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

function lerpHexRgbMonotonic(a: number, b: number, t: number): number {
  const k = clamp01(t);
  if (k <= 0) {
    return a >>> 0;
  }
  if (k >= 1) {
    return b >>> 0;
  }
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  if (r2 >= r1 && g2 >= g1 && b2 >= b1) {
    const r = Math.round(lerp(r1, r2, k));
    const g = Math.round(lerp(g1, g2, k));
    const bl = Math.round(lerp(b1, b2, k));
    return ((r << 16) | (g << 8) | bl) >>> 0;
  }
  const lr1 = srgbByteToLinear(r1);
  const lg1 = srgbByteToLinear(g1);
  const lb1 = srgbByteToLinear(b1);
  const lr2 = srgbByteToLinear(r2);
  const lg2 = srgbByteToLinear(g2);
  const lb2 = srgbByteToLinear(b2);
  const l1 = 0.2126 * lr1 + 0.7152 * lg1 + 0.0722 * lb1;
  const l2 = 0.2126 * lr2 + 0.7152 * lg2 + 0.0722 * lb2;
  if (l2 <= l1) {
    const r = Math.round(lerp(r1, r2, k));
    const g = Math.round(lerp(g1, g2, k));
    const bl = Math.round(lerp(b1, b2, k));
    return ((r << 16) | (g << 8) | bl) >>> 0;
  }
  const lTarget = l1 + (l2 - l1) * k;
  const rCap = r2 > r1 ? 0.2126 * (lr2 - lr1) : 0;
  const gCap = g2 > g1 ? 0.7152 * (lg2 - lg1) : 0;
  if (rCap >= gCap && r2 > r1) {
    const g = Math.round(lerp(g1, g2, k));
    const bl = Math.round(lerp(b1, b2, k));
    const needR = (lTarget - 0.7152 * srgbByteToLinear(g) - 0.0722 * srgbByteToLinear(bl)) / 0.2126;
    const r = clamp(linearToSrgbByte(needR), r1, r2);
    return ((r << 16) | (g << 8) | bl) >>> 0;
  }
  if (g2 > g1) {
    const r = Math.round(lerp(r1, r2, k));
    const bl = Math.round(lerp(b1, b2, k));
    const needG = (lTarget - 0.2126 * srgbByteToLinear(r) - 0.0722 * srgbByteToLinear(bl)) / 0.7152;
    const g = clamp(linearToSrgbByte(needG), g1, g2);
    return ((r << 16) | (g << 8) | bl) >>> 0;
  }
  const r = Math.round(lerp(r1, r2, k));
  const g = Math.round(lerp(g1, g2, k));
  const needB = (lTarget - 0.2126 * srgbByteToLinear(r) - 0.7152 * srgbByteToLinear(g)) / 0.0722;
  const bl = clamp(linearToSrgbByte(needB), b1, b2);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function resolveEffectiveFlash(accessibility: AccessibilitySettings | null | undefined): number {
  if (
    accessibility === null ||
    accessibility === undefined ||
    typeof accessibility !== 'object' ||
    accessibility.flashEnabled !== true ||
    !Number.isFinite(accessibility.flashIntensity) ||
    accessibility.flashIntensity <= 0 ||
    accessibility.flashIntensity > MAX_SAFE_COORD_ABS
  ) {
    return 0;
  }
  return clamp01(accessibility.flashIntensity);
}

function isValidClipBounds(bounds: TurretClipBounds | null | undefined): bounds is TurretClipBounds {
  return (
    bounds !== null &&
    bounds !== undefined &&
    typeof bounds === 'object' &&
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
  g: AshlingVisualGraphicsLike,
): g is AshlingVisualGraphicsLike & GraphicsLike {
  return typeof g.fillTriangle === 'function';
}

function isCanvas2DPathGraphics(g: AshlingVisualGraphicsLike): boolean {
  return (
    typeof g.beginPath === 'function' &&
    typeof g.moveTo === 'function' &&
    typeof g.lineTo === 'function' &&
    typeof g.closePath === 'function' &&
    typeof g.fillPath === 'function'
  );
}

function isSafeClipVertexCoord(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) <= MAX_SAFE_CLIP_VERTEX_ABS;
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
      const aCoord = edge < 2 ? ax : ay;
      const bCoord = edge < 2 ? bx : by;
      const onBound = bIn ? bCoord === bound : aCoord === bound;
      if (!onBound) {
        const denom = bCoord - aCoord;
        if (Math.abs(denom) > 1e-12) {
          const ratio = clamp01((bound - aCoord) / denom);
          dst[outCount * 2] = edge < 2 ? bound : ax + (bx - ax) * ratio;
          dst[outCount * 2 + 1] = edge < 2 ? ay + (by - ay) * ratio : bound;
          outCount += 1;
        }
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

function fillClippedScratchPoly(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  inCount: 3 | 4,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  let pMinX = CLIP_BUF_A[0]!;
  let pMaxX = pMinX;
  let pMinY = CLIP_BUF_A[1]!;
  let pMaxY = pMinY;
  if (!isSafeClipVertexCoord(pMinX) || !isSafeClipVertexCoord(pMinY)) {
    return;
  }
  for (let i = 1; i < inCount; i += 1) {
    const vx = CLIP_BUF_A[i * 2]!;
    const vy = CLIP_BUF_A[i * 2 + 1]!;
    if (!isSafeClipVertexCoord(vx) || !isSafeClipVertexCoord(vy)) {
      return;
    }
    if (vx < pMinX) pMinX = vx;
    else if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    else if (vy > pMaxY) pMaxY = vy;
  }

  // Fast AABB reject before polygon clipping
  if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
    return;
  }

  let count: number = inCount;
  if (pMinX < minX || pMaxX > maxX || pMinY < minY || pMaxY > maxY) {
    count = clipPolyHalfPlane(CLIP_BUF_A, count, CLIP_BUF_B, 0, minX);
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

    // Clamp final clipped coordinates to exact bounds to prevent 1-ULP overshoot at high coords
    for (let i = 0; i < count; i += 1) {
      const ix = i * 2;
      CLIP_BUF_A[ix] = clamp(CLIP_BUF_A[ix]!, minX, maxX);
      CLIP_BUF_A[ix + 1] = clamp(CLIP_BUF_A[ix + 1]!, minY, maxY);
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

  if (!fastWebGL && !isCanvas2DPathGraphics(g)) {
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

function fillClippedTri(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  CLIP_BUF_A[0] = x0;
  CLIP_BUF_A[1] = y0;
  CLIP_BUF_A[2] = x1;
  CLIP_BUF_A[3] = y1;
  CLIP_BUF_A[4] = x2;
  CLIP_BUF_A[5] = y2;
  fillClippedScratchPoly(g, fastWebGL, 3, minX, maxX, minY, maxY);
}

function fillClippedSegmentQuad(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  halfWidth: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-6) || !(halfWidth > 0)) {
    return;
  }
  const nx = (-dy / len) * halfWidth;
  const ny = (dx / len) * halfWidth;
  CLIP_BUF_A[0] = x0 - nx;
  CLIP_BUF_A[1] = y0 - ny;
  CLIP_BUF_A[2] = x0 + nx;
  CLIP_BUF_A[3] = y0 + ny;
  CLIP_BUF_A[4] = x1 + nx;
  CLIP_BUF_A[5] = y1 + ny;
  CLIP_BUF_A[6] = x1 - nx;
  CLIP_BUF_A[7] = y1 - ny;
  fillClippedScratchPoly(g, fastWebGL, 4, minX, maxX, minY, maxY);
}

function fillClippedHexDisk(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  if (
    fastWebGL &&
    rx > 1e-3 &&
    ry > 1e-3 &&
    cx - rx >= minX &&
    cx + rx <= maxX &&
    cy - ry >= minY &&
    cy + ry <= maxY
  ) {
    let allInsideAndSafe = true;
    for (let i = 0; i < 6; i += 1) {
      const vx = cx + SAC_HEX_COS[i]! * rx;
      const vy = cy + SAC_HEX_SIN[i]! * ry;
      if (
        !isSafeClipVertexCoord(vx) ||
        !isSafeClipVertexCoord(vy) ||
        vx < minX ||
        vx > maxX ||
        vy < minY ||
        vy > maxY
      ) {
        allInsideAndSafe = false;
        break;
      }
      CLIP_BUF_A[i * 2] = vx;
      CLIP_BUF_A[i * 2 + 1] = vy;
    }
    if (allInsideAndSafe) {
      const v0x = CLIP_BUF_A[0]!;
      const v0y = CLIP_BUF_A[1]!;
      let allTrisNonZero = true;
      for (let i = 1; i < 5; i += 1) {
        const ax = CLIP_BUF_A[i * 2]! - v0x;
        const ay = CLIP_BUF_A[i * 2 + 1]! - v0y;
        const bx = CLIP_BUF_A[(i + 1) * 2]! - v0x;
        const by = CLIP_BUF_A[(i + 1) * 2 + 1]! - v0y;
        if (!(Math.abs(ax * by - ay * bx) > 1e-6)) {
          allTrisNonZero = false;
          break;
        }
      }
      if (allTrisNonZero) {
        if (!activePassStyleApplied) {
          g.fillStyle(activePassColor, activePassAlpha);
          activePassStyleApplied = true;
        }
        if (tryFillConvexPolyFanFastBatch(g, CLIP_BUF_A, 6)) {
          return;
        }
        const wg = g as GraphicsLike;
        for (let i = 1; i < 5; i += 1) {
          wg.fillTriangle(
            v0x,
            v0y,
            CLIP_BUF_A[i * 2]!,
            CLIP_BUF_A[i * 2 + 1]!,
            CLIP_BUF_A[(i + 1) * 2]!,
            CLIP_BUF_A[(i + 1) * 2 + 1]!,
          );
        }
        return;
      }
    }
  }
  const v0x = cx + SAC_HEX_COS[0]! * rx;
  const v0y = cy + SAC_HEX_SIN[0]! * ry;
  for (let i = 1; i < 5; i += 1) {
    const x1 = cx + SAC_HEX_COS[i]! * rx;
    const y1 = cy + SAC_HEX_SIN[i]! * ry;
    const x2 = cx + SAC_HEX_COS[i + 1]! * rx;
    const y2 = cy + SAC_HEX_SIN[i + 1]! * ry;
    fillClippedTri(g, fastWebGL, v0x, v0y, x1, y1, x2, y2, minX, maxX, minY, maxY);
  }
}

function isScratchPolyVisibleInClip(
  inCount: 3 | 4,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  let pMinX = CLIP_BUF_A[0]!;
  let pMaxX = pMinX;
  let pMinY = CLIP_BUF_A[1]!;
  let pMaxY = pMinY;
  if (!isSafeClipVertexCoord(pMinX) || !isSafeClipVertexCoord(pMinY)) {
    return false;
  }
  for (let i = 1; i < inCount; i += 1) {
    const vx = CLIP_BUF_A[i * 2]!;
    const vy = CLIP_BUF_A[i * 2 + 1]!;
    if (!isSafeClipVertexCoord(vx) || !isSafeClipVertexCoord(vy)) {
      return false;
    }
    if (vx < pMinX) pMinX = vx;
    else if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    else if (vy > pMaxY) pMaxY = vy;
  }

  if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
    return false;
  }

  let count: number = inCount;
  if (pMinX < minX || pMaxX > maxX || pMinY < minY || pMaxY > maxY) {
    count = clipPolyHalfPlane(CLIP_BUF_A, count, CLIP_BUF_B, 0, minX);
    if (count < 3) {
      return false;
    }
    count = clipPolyHalfPlane(CLIP_BUF_B, count, CLIP_BUF_A, 1, maxX);
    if (count < 3) {
      return false;
    }
    count = clipPolyHalfPlane(CLIP_BUF_A, count, CLIP_BUF_B, 2, minY);
    if (count < 3) {
      return false;
    }
    count = clipPolyHalfPlane(CLIP_BUF_B, count, CLIP_BUF_A, 3, maxY);
    if (count < 3) {
      return false;
    }
    for (let i = 0; i < count; i += 1) {
      const ix = i * 2;
      CLIP_BUF_A[ix] = clamp(CLIP_BUF_A[ix]!, minX, maxX);
      CLIP_BUF_A[ix + 1] = clamp(CLIP_BUF_A[ix + 1]!, minY, maxY);
    }
  }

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
  return Math.abs(area2) > 1e-6;
}

function isTriVisibleInClip(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  CLIP_BUF_A[0] = x0;
  CLIP_BUF_A[1] = y0;
  CLIP_BUF_A[2] = x1;
  CLIP_BUF_A[3] = y1;
  CLIP_BUF_A[4] = x2;
  CLIP_BUF_A[5] = y2;
  return isScratchPolyVisibleInClip(3, minX, maxX, minY, maxY);
}

function isSegmentQuadVisibleInClip(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  halfWidth: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-6) || !(halfWidth > 0)) {
    return false;
  }
  const nx = (-dy / len) * halfWidth;
  const ny = (dx / len) * halfWidth;
  CLIP_BUF_A[0] = x0 - nx;
  CLIP_BUF_A[1] = y0 - ny;
  CLIP_BUF_A[2] = x0 + nx;
  CLIP_BUF_A[3] = y0 + ny;
  CLIP_BUF_A[4] = x1 + nx;
  CLIP_BUF_A[5] = y1 + ny;
  CLIP_BUF_A[6] = x1 - nx;
  CLIP_BUF_A[7] = y1 - ny;
  return isScratchPolyVisibleInClip(4, minX, maxX, minY, maxY);
}

function isHexDiskVisibleInClip(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (!(rx > 0) || !(ry > 0) || cx + rx <= minX || cx - rx >= maxX || cy + ry <= minY || cy - ry >= maxY) {
    return false;
  }
  const v0x = cx + SAC_HEX_COS[0]! * rx;
  const v0y = cy + SAC_HEX_SIN[0]! * ry;
  for (let i = 1; i < 5; i += 1) {
    const x1 = cx + SAC_HEX_COS[i]! * rx;
    const y1 = cy + SAC_HEX_SIN[i]! * ry;
    const x2 = cx + SAC_HEX_COS[i + 1]! * rx;
    const y2 = cy + SAC_HEX_SIN[i + 1]! * ry;
    if (isTriVisibleInClip(v0x, v0y, x1, y1, x2, y2, minX, maxX, minY, maxY)) {
      return true;
    }
  }
  return false;
}

/**
 * Renders the zero-GC `ember-spitter` acid-spit telegraph:
 * 1. Contracting 4-corner toxic-emerald aim brackets (1.48r -> 0.96r) with dark outline backing;
 * 2. Swelling lower-thorax acid sac with smooth 1.5 Hz (< 2.0 Hz) breathing pulse;
 * 3. Imminent downward acid-jet tip (<= 0.75r) in the final ~0.15s lock-on phase.
 */
export function drawEmberSpitterTelegraph(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  radius: number,
  telegraph: EmberSpitterTelegraphState,
  visualTimeMs: number,
  clipBounds: TurretClipBounds,
  accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
): void {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    telegraph === null ||
    telegraph === undefined ||
    typeof telegraph !== 'object' ||
    telegraph.active !== true ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    radius > MAX_SAFE_RADIUS ||
    Math.abs(cx) > MAX_SAFE_COORD_ABS ||
    Math.abs(cy) > MAX_SAFE_COORD_ABS ||
    !isValidClipBounds(clipBounds)
  ) {
    return;
  }

  const charge =
    Number.isFinite(telegraph.chargeRatio) && Math.abs(telegraph.chargeRatio) <= MAX_SAFE_COORD_ABS
      ? clamp01(telegraph.chargeRatio)
      : 0;
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;

  const maxExtent = radius * (RETICLE_START_SCALE + 0.3) + 16;
  if (
    cx + maxExtent <= minX ||
    cx - maxExtent >= maxX ||
    cy + maxExtent <= minY ||
    cy - maxExtent >= maxY
  ) {
    return;
  }

  const fastWebGL = isFastWebGLGraphics(g);
  if (!fastWebGL && !isCanvas2DPathGraphics(g)) {
    return;
  }
  const flashT = resolveEffectiveFlash(accessibility);
  const reducedMotion =
    accessibility !== null &&
    accessibility !== undefined &&
    typeof accessibility === 'object' &&
    accessibility.reducedMotion === true;
  const safeTimeSec =
    Number.isFinite(visualTimeMs) && Math.abs(visualTimeMs) <= 1e12
      ? (visualTimeMs * 0.001) % 600
      : 0;
  // Smooth 1.5 Hz (< 2.0 Hz WCAG safe) breathing factor in [0, 1]; strictly 0 (steady geometry) when Flash-OFF or reducedMotion
  const pulse01 =
    flashT > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * EMBER_SPITTER_PULSE_HZ)
      : 0;
  // Modulate sac swell proportionally by flashT (steady geometry at 0 and smooth ramp 0 -> 1)
  const sacPulseScale = 1 + pulse01 * flashT * (0.06 + 0.06 * charge);

  const qFlashT = quantizeFlashStep(flashT, RANGED_FLASH_MACRO_STEPS);
  const bracketColor =
    qFlashT > 0
      ? lerpHexRgbMonotonic(
          EMBER_SPITTER_BRACKET_STEADY_HEX,
          EMBER_SPITTER_BRACKET_FLASH_HEX,
          qFlashT,
        )
      : EMBER_SPITTER_BRACKET_STEADY_HEX;
  const sacColor =
    qFlashT > 0
      ? lerpHexRgbMonotonic(EMBER_SPITTER_SAC_STEADY_HEX, EMBER_SPITTER_SAC_FLASH_HEX, qFlashT)
      : EMBER_SPITTER_SAC_STEADY_HEX;
  const imminentColor =
    qFlashT > 0
      ? lerpHexRgbMonotonic(
          EMBER_SPITTER_IMMINENT_STEADY_HEX,
          EMBER_SPITTER_IMMINENT_FLASH_HEX,
          qFlashT,
        )
      : EMBER_SPITTER_IMMINENT_STEADY_HEX;

  const bracketAlpha = clamp(0.76 + 0.14 * charge + 0.08 * qFlashT, 0.72, 0.98);
  const backingAlpha = clamp(0.78 + 0.12 * charge, 0.74, 0.92);

  // Precompute all 3 layer geometries on stack (Zero-GC) for Plan-A 2-Pass rendering:
  // ALL Pass-0 0x0d1015 dark backings strictly BEFORE ALL Pass-1 bright foregrounds,
  // preserving 3 lazy beginLazyPassStyle groups per pass (6 full / 2 partial).
  // 1. Contracting 4-corner acid reticle brackets (1.48r -> 0.96r)
  const reticleR = radius * lerp(RETICLE_START_SCALE, RETICLE_END_SCALE, charge);
  const halfArm = clamp(radius * (0.28 + 0.1 * charge), 3.2, 12);
  const strokeHalfW = clamp(radius * 0.075, 0.95, 1.9);
  const backHalfW = strokeHalfW + 1.05;

  // 2. Swelling lower-thorax acid sac (sits inside front-lower silhouette)
  const sacCy = cy + radius * 0.34;
  const sacRx = radius * (0.24 + 0.2 * charge) * sacPulseScale;
  const sacRy = radius * (0.2 + 0.18 * charge) * sacPulseScale;
  const sacAlpha = clamp(0.8 + 0.12 * charge + 0.06 * qFlashT, 0.78, 0.98);

  // 3. Imminent lock-on downward acid-jet tip (last ~0.15s, length <= 0.75r)
  const isImminent = telegraph.imminent === true;
  const immT = isImminent
    ? clamp01((charge - EMBER_SPITTER_IMMINENT_RATIO) / (1 - EMBER_SPITTER_IMMINENT_RATIO))
    : 0;
  const tipBaseY = cy + radius * 0.76;
  const tipLen = isImminent ? radius * lerp(0.42, IMMINENT_TIP_MAX_SCALE, immT) : 0;
  const tipHalfW = isImminent ? radius * lerp(0.22, 0.32, immT) : 0;
  const tipY = tipBaseY + tipLen;
  const tipAlpha = isImminent ? clamp(0.84 + 0.08 * immT + 0.08 * qFlashT, 0.82, 1) : 0;

  // --- Pass 0: ALL 0x0d1015 dark backings (3 lazy style groups, foreground-visibility gated) ---
  // 0a. Brackets dark backing
  beginLazyPassStyle(EMBER_SPITTER_BACKING_HEX, backingAlpha);
  for (let i = 0; i < 4; i += 1) {
    const dirX = BRACKET_DIR_COS[i]!;
    const dirY = BRACKET_DIR_SIN[i]!;
    const tx = -dirY;
    const ty = dirX;
    const midX = cx + dirX * reticleR;
    const midY = cy + dirY * reticleR;
    const x0 = midX - tx * halfArm;
    const y0 = midY - ty * halfArm;
    const x1 = midX + tx * halfArm;
    const y1 = midY + ty * halfArm;
    if (isSegmentQuadVisibleInClip(x0, y0, x1, y1, strokeHalfW, minX, maxX, minY, maxY)) {
      fillClippedSegmentQuad(g, fastWebGL, x0, y0, x1, y1, backHalfW, minX, maxX, minY, maxY);
    }
  }

  // 0b. Acid sac dark backing
  beginLazyPassStyle(EMBER_SPITTER_BACKING_HEX, backingAlpha);
  if (isHexDiskVisibleInClip(cx, sacCy, sacRx, sacRy, minX, maxX, minY, maxY)) {
    fillClippedHexDisk(
      g,
      fastWebGL,
      cx,
      sacCy,
      sacRx + 1.4,
      sacRy + 1.4,
      minX,
      maxX,
      minY,
      maxY,
    );
  }

  // 0c. Imminent downward acid-jet tip dark backing
  if (isImminent) {
    beginLazyPassStyle(EMBER_SPITTER_BACKING_HEX, 0.9);
    if (
      isTriVisibleInClip(
        cx - tipHalfW,
        tipBaseY,
        cx + tipHalfW,
        tipBaseY,
        cx,
        tipY,
        minX,
        maxX,
        minY,
        maxY,
      )
    ) {
      fillClippedTri(
        g,
        fastWebGL,
        cx - tipHalfW - 1.5,
        tipBaseY - 1.0,
        cx + tipHalfW + 1.5,
        tipBaseY - 1.0,
        cx,
        tipY + 2.0,
        minX,
        maxX,
        minY,
        maxY,
      );
    }
  }

  // --- Pass 1: ALL bright foregrounds (3 lazy style groups) ---
  // 1a. Foreground toxic-emerald bracket pass
  beginLazyPassStyle(bracketColor, bracketAlpha);
  for (let i = 0; i < 4; i += 1) {
    const dirX = BRACKET_DIR_COS[i]!;
    const dirY = BRACKET_DIR_SIN[i]!;
    const tx = -dirY;
    const ty = dirX;
    const midX = cx + dirX * reticleR;
    const midY = cy + dirY * reticleR;
    fillClippedSegmentQuad(
      g,
      fastWebGL,
      midX - tx * halfArm,
      midY - ty * halfArm,
      midX + tx * halfArm,
      midY + ty * halfArm,
      strokeHalfW,
      minX,
      maxX,
      minY,
      maxY,
    );
  }

  // 1b. Foreground swelling acid sac pass
  beginLazyPassStyle(sacColor, sacAlpha);
  fillClippedHexDisk(g, fastWebGL, cx, sacCy, sacRx, sacRy, minX, maxX, minY, maxY);

  // 1c. Foreground imminent downward acid-jet tip pass
  if (isImminent) {
    beginLazyPassStyle(imminentColor, tipAlpha);
    fillClippedTri(
      g,
      fastWebGL,
      cx - tipHalfW,
      tipBaseY,
      cx + tipHalfW,
      tipBaseY,
      cx,
      tipY,
      minX,
      maxX,
      minY,
      maxY,
    );
  }
}
