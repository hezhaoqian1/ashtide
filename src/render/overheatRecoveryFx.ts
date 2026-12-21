/**
 * Pure, zero-GC, framework-agnostic pneumatic overheat-recovery visual feedback controller.
 *
 * Emits a crisp 260ms ice-cyan unlock cue across three coordinated, strictly non-overlapping layers:
 * 1. Inward-snapping barrel-lock collar chevrons clamping symmetrically onto both barrel flanks;
 * 2. Twin lateral cold-vent purge wedges streaming cleanly outward along +/-perp;
 * 3. Dark-backed 16-segment precomputed chassis cool-ready confirmation ring around the turret base.
 *
 * Safety & accessibility guarantees:
 * - Zero engine/DOM/nondeterministic imports, zero stroked path calls on WebGL triangle-batch
 *   or 2D path-fill backends, exact shared Float64Array(16) Sutherland-Hodgman clipping to clipBounds;
 * - Lazy fillStyle commitment (0 primitives and 0 fillStyle calls when clipped empty);
 * - WCAG >= 4.5:1 onset contrast vs #2f343e chassis & #333845 asphalt in Flash-OFF steady state;
 * - Strictly monotonic 0%..100% float & 8-bit blended luminance with zero white-hot core in Flash-OFF;
 * - Reduced-motion (`reducedMotion === true`) freezes snapping/expanding kinematics to steady seated
 *   lock geometry with zero oscillation while fading alpha smoothly;
 * - WCAG 2.1 SC 2.3.1 340ms bright-flash refractory cooldown (<= 2.94 Hz < 3.0 Hz) with unbacked
 *   <= 0.15x throttled attenuation (alpha <= 0.132 <= 0.14) guaranteeing DeltaL < 0.085 < 0.09,
 *   zero dark backing, and zero bright core highlight on !bright (matching R44/R74).
 */

import type { RecoilTier } from '../data/types';
import {
  clamp,
  clamp01,
  lerp,
  resolveSafeIntensity01,
  sanitizeCooldownDtMs,
  type AccessibilitySettings,
} from './config';
import { tryFillConvexPolyFanFastBatch } from './fastGraphicsBatch';
import type { TurretClipBounds } from './turretVisuals';

// ---------------------------------------------------------------------------
// Exported Constants
// ---------------------------------------------------------------------------

/** Total duration of the crisp pneumatic unlock feedback cue in ms. */
export const OVERHEAT_RECOVERY_DURATION_MS = 260;

/** WCAG 2.1 SC 2.3.1 bright-flash refractory interval (>= 340ms => <= 2.94 Hz < 3.0 Hz). */
export const OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS = 340;

/**
 * WCAG 2.1 SC 2.3.1 highlight attenuation scale on 340ms-throttled (!bright) repeats
 * (unbacked steady cyan alpha <= 0.88 * 0.15 = 0.132 <= 0.14, guaranteeing DeltaL < 0.085
 * even when composited with throttled muzzle/impact rings).
 */
export const OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE = 0.15;

/** Deep slate backing hex framing the bright unlock ring, collar chevrons, and purge wedges. */
export const OVERHEAT_RECOVERY_BACKING_HEX = 0x0f172a;

/** Ice-cyan Flash-OFF steady tone (WCAG >= 4.60:1 vs #333845 asphalt & >= 4.87:1 vs #2f343e chassis). */
export const OVERHEAT_RECOVERY_CYAN_STEADY_HEX = 0x38bdf8;

/** Ice-cyan Flash-ON peak tone (channel-wise >= steady hex for strict luminance monotonicity). */
export const OVERHEAT_RECOVERY_CYAN_FLASH_HEX = 0x7dd3fc;

/** Inner mechanical accent Flash-OFF steady tone (channel-wise <= flash core; never emits white-hot core). */
export const OVERHEAT_RECOVERY_CORE_STEADY_HEX = 0x7dd3fc;

/** Inner mechanical accent Flash-ON peak tone (only interpolated when bright && flashT > 0). */
export const OVERHEAT_RECOVERY_CORE_FLASH_HEX = 0xe0f2fe;

// ---------------------------------------------------------------------------
// Exported Types
// ---------------------------------------------------------------------------

export type OverheatRecoveryPassMode = 'both' | 'backing' | 'foreground';

export interface OverheatRecoveryTriggerInput {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly barrelLength?: number | undefined;
  readonly recoilTier?: RecoilTier | undefined;
}

/**
 * Minimal framework-agnostic graphics surface compatible with WebGL triangle-batch
 * (`fillTriangle`) and 2D path-fill (`beginPath`/`moveTo`/`lineTo`/`closePath`/`fillPath`)
 * renderers, as well as `GraphicsLike` and `AshlingVisualGraphicsLike`. Never invokes stroked paths.
 */
export interface OverheatRecoveryGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  fillTriangle?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): unknown;
  beginPath?(): unknown;
  moveTo?(x: number, y: number): unknown;
  lineTo?(x: number, y: number): unknown;
  closePath?(): unknown;
  fillPath?(): unknown;
}

export type OverheatRecoveryClipBounds = TurretClipBounds;

export type OverheatRecoveryAccessibilityLike = Pick<
  AccessibilitySettings,
  'flashEnabled' | 'flashIntensity' | 'reducedMotion'
>;

export interface OverheatRecoverySnapshot {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly barrelLength: number;
  readonly recoilTier: RecoilTier;
  readonly bright: boolean;
  readonly elapsedMs: number;
  readonly durationMs: number;
  readonly progress: number;
}

export interface MutableOverheatRecoverySnapshot {
  x: number;
  y: number;
  angle: number;
  barrelLength: number;
  recoilTier: RecoilTier;
  bright: boolean;
  elapsedMs: number;
  durationMs: number;
  progress: number;
}

interface MutableOverheatRecoverySlot {
  active: boolean;
  x: number;
  y: number;
  angle: number;
  cos: number;
  sin: number;
  perpX: number;
  perpY: number;
  barrelLength: number;
  recoilTier: RecoilTier;
  bright: boolean;
  elapsedMs: number;
}

// ---------------------------------------------------------------------------
// Pre-allocated Scratch Buffers & Precomputed Tables (Zero-GC)
// ---------------------------------------------------------------------------

const MAX_SAFE_COORD_ABS = 999_000;
const MAX_SAFE_BOUNDS_ABS = 1e6;
const MAX_SAFE_ANGLE_ABS = 1e6;

const DEFAULT_BARREL_LENGTH = 34;
const MIN_BARREL_LENGTH = 18;
const MAX_BARREL_LENGTH = 64;
const MIN_DRAW_ALPHA = 0.005;

const BACKING_BASE_ALPHA = 0.86;
const CYAN_BASE_ALPHA = 0.88;
const CYAN_FLASH_ALPHA_BOOST = 0.08;
const CORE_BASE_ALPHA = 0.74;
const CORE_FLASH_ALPHA_BOOST = 0.22;

const RING_SEGMENTS = 16;
const TWO_PI = Math.PI * 2;

/** Slight crisp rearward rake for lateral pressurized cold-vent purge wedges (unit vector). */
const VENT_DIR_F = -0.18;
const VENT_DIR_L = Math.sqrt(1 - VENT_DIR_F * VENT_DIR_F);

/** Precomputed 16-segment unit circle table (cos, sin pairs) for zero-GC ring emission. */
const UNIT_CIRCLE_16 = buildUnitCircleTable(RING_SEGMENTS);

/** Reusable 8-vertex double buffers for exact Sutherland-Hodgman quad clipping (Zero-GC). */
const CLIP_BUF_A = new Float64Array(16);
const CLIP_BUF_B = new Float64Array(16);

/** Module-local lazy style commitment state for the current render pass (Zero-GC). */
let activePassColor = 0;
let activePassAlpha = 0;
let activePassStyleApplied = false;

function buildUnitCircleTable(segments: number): Float64Array {
  const table = new Float64Array(segments * 2);
  const step = TWO_PI / segments;
  for (let i = 0; i < segments; i += 1) {
    const a = i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

function beginLazyPassStyle(color: number, alpha: number): void {
  activePassColor = color;
  activePassAlpha = alpha;
  activePassStyleApplied = false;
}

// ---------------------------------------------------------------------------
// Exported Accessibility Resolvers
// ---------------------------------------------------------------------------

/**
 * Zero-GC accessibility flash resolver for overheat recovery feedback:
 * strictly requires `typeof accessibility === 'object' && accessibility.flashEnabled === true`,
 * delegates to `resolveSafeIntensity01` (gently clamping e.g. `2.5 -> 1.0`), and fails closed
 * to `0` on `null`, `undefined`, non-objects, non-boolean `'false'`, `<= 0`, `NaN`, `+/-Infinity`,
 * or `> 1e6`.
 */
export function resolveOverheatRecoveryFlash(
  accessibility?: OverheatRecoveryAccessibilityLike | null,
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

/**
 * Strict reduced-motion resolver: returns `true` only when `accessibility` is a non-null object
 * with `accessibility.reducedMotion === true` (fails closed to `false` on malformed/string values).
 */
export function resolveOverheatRecoveryReducedMotion(
  accessibility?: Pick<AccessibilitySettings, 'reducedMotion'> | null,
): boolean {
  return (
    accessibility !== null &&
    accessibility !== undefined &&
    typeof accessibility === 'object' &&
    accessibility.reducedMotion === true
  );
}

// ---------------------------------------------------------------------------
// Internal Validation, Color & Shared Zero-GC Clipping Pipeline
// ---------------------------------------------------------------------------

function normalizeUnitComponent(v: number): number {
  return Math.abs(v) < 1e-12 ? 0 : v;
}

function isValidClipBounds(
  bounds: OverheatRecoveryClipBounds | null | undefined,
): bounds is OverheatRecoveryClipBounds {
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
        const ratio = edge < 2 ? (bound - ax) / denom : (bound - ay) / denom;
        dst[outCount * 2] = edge < 2 ? bound : ax + (bx - ax) * ratio;
        dst[outCount * 2 + 1] = edge < 2 ? ay + (by - ay) * ratio : bound;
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

function fillClippedQuad(
  g: OverheatRecoveryGraphicsLike,
  fastWebGL: boolean,
  clipBounds: OverheatRecoveryClipBounds,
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

  // Fast AABB reject before Sutherland-Hodgman half-plane clipping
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

    // Exact post-clip clamp to eliminate 1-ULP rounding overshoot near high coordinates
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

  // Lazy pass-level fillStyle: committed only once a clipped polygon is genuinely visible
  if (!activePassStyleApplied) {
    g.fillStyle(activePassColor, activePassAlpha);
    activePassStyleApplied = true;
  }

  if (fastWebGL) {
    if (tryFillConvexPolyFanFastBatch(g, CLIP_BUF_A, count)) {
      return;
    }
    for (let i = 1; i < count - 1; i += 1) {
      g.fillTriangle!(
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

  g.beginPath!();
  g.moveTo!(p0x, p0y);
  for (let i = 1; i < count; i += 1) {
    g.lineTo!(CLIP_BUF_A[i * 2]!, CLIP_BUF_A[i * 2 + 1]!);
  }
  g.closePath!();
  g.fillPath!();
}

function fillLocalQuad(
  g: OverheatRecoveryGraphicsLike,
  fastWebGL: boolean,
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  f0: number,
  l0: number,
  f1: number,
  l1: number,
  f2: number,
  l2: number,
  f3: number,
  l3: number,
): void {
  fillClippedQuad(
    g,
    fastWebGL,
    clipBounds,
    cx + cos * f0 + perpX * l0,
    cy + sin * f0 + perpY * l0,
    cx + cos * f1 + perpX * l1,
    cy + sin * f1 + perpY * l1,
    cx + cos * f2 + perpX * l2,
    cy + sin * f2 + perpY * l2,
    cx + cos * f3 + perpX * l3,
    cy + sin * f3 + perpY * l3,
  );
}

function isQuadVisibleInClip(
  clipBounds: OverheatRecoveryClipBounds,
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

function isLocalQuadVisibleInClip(
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  f0: number,
  l0: number,
  f1: number,
  l1: number,
  f2: number,
  l2: number,
  f3: number,
  l3: number,
): boolean {
  return isQuadVisibleInClip(
    clipBounds,
    cx + cos * f0 + perpX * l0,
    cy + sin * f0 + perpY * l0,
    cx + cos * f1 + perpX * l1,
    cy + sin * f1 + perpY * l1,
    cx + cos * f2 + perpX * l2,
    cy + sin * f2 + perpY * l2,
    cx + cos * f3 + perpX * l3,
    cy + sin * f3 + perpY * l3,
  );
}

function drawPrecomputedRing16BackingGated(
  g: OverheatRecoveryGraphicsLike,
  fastWebGL: boolean,
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  fgInnerRadius: number,
  fgOuterRadius: number,
  bkInnerRadius: number,
  bkOuterRadius: number,
): void {
  const fgIn = Math.max(1.5, fgInnerRadius);
  const bkIn = Math.max(1.5, bkInnerRadius);
  if (!(fgOuterRadius > fgIn + 1e-4) || !(bkOuterRadius > bkIn + 1e-4)) {
    return;
  }
  for (let i = 0; i < RING_SEGMENTS; i += 1) {
    const next = (i + 1) & 15;
    const c0 = UNIT_CIRCLE_16[i * 2]!;
    const s0 = UNIT_CIRCLE_16[i * 2 + 1]!;
    const c1 = UNIT_CIRCLE_16[next * 2]!;
    const s1 = UNIT_CIRCLE_16[next * 2 + 1]!;
    if (
      !isQuadVisibleInClip(
        clipBounds,
        cx + c0 * fgIn,
        cy + s0 * fgIn,
        cx + c0 * fgOuterRadius,
        cy + s0 * fgOuterRadius,
        cx + c1 * fgOuterRadius,
        cy + s1 * fgOuterRadius,
        cx + c1 * fgIn,
        cy + s1 * fgIn,
      )
    ) {
      continue;
    }
    fillClippedQuad(
      g,
      fastWebGL,
      clipBounds,
      cx + c0 * bkIn,
      cy + s0 * bkIn,
      cx + c0 * bkOuterRadius,
      cy + s0 * bkOuterRadius,
      cx + c1 * bkOuterRadius,
      cy + s1 * bkOuterRadius,
      cx + c1 * bkIn,
      cy + s1 * bkIn,
    );
  }
}

function isBarrelLockChevronVisibleInClip(
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  collarF: number,
  apexLatDist: number,
  sideSign: 1 | -1,
  armLen: number,
  backSweep: number,
  halfW: number,
): boolean {
  if (!(armLen > 1e-4) || !(halfW > 1e-4)) {
    return false;
  }
  const apexL = sideSign * apexLatDist;
  const nL = -sideSign;
  const tF = sideSign;
  const o0l = apexL + nL * halfW;
  const i0l = apexL - nL * halfW;
  const sweepL = nL * backSweep;
  const armF = tF * armLen;
  return (
    isLocalQuadVisibleInClip(
      clipBounds,
      cx,
      cy,
      cos,
      sin,
      perpX,
      perpY,
      collarF,
      o0l,
      collarF - armF,
      o0l - sweepL,
      collarF - armF,
      i0l - sweepL,
      collarF,
      i0l,
    ) ||
    isLocalQuadVisibleInClip(
      clipBounds,
      cx,
      cy,
      cos,
      sin,
      perpX,
      perpY,
      collarF,
      o0l,
      collarF,
      i0l,
      collarF + armF,
      i0l - sweepL,
      collarF + armF,
      o0l - sweepL,
    )
  );
}

function isColdVentPurgeWedgeVisibleInClip(
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  ventF: number,
  sideSign: 1 | -1,
  tailDist: number,
  tipDist: number,
  shoulderFrac: number,
  halfW: number,
): boolean {
  const len = tipDist - tailDist;
  if (!(len > 1e-4) || !(halfW > 1e-4)) {
    return false;
  }
  const dirF = VENT_DIR_F;
  const dirL = sideSign * VENT_DIR_L;
  const midDist = tailDist + len * shoulderFrac;
  const nF = -dirL;
  const nL = dirF;
  return isLocalQuadVisibleInClip(
    clipBounds,
    cx,
    cy,
    cos,
    sin,
    perpX,
    perpY,
    ventF + dirF * tailDist,
    dirL * tailDist,
    ventF + dirF * midDist + nF * halfW,
    dirL * midDist + nL * halfW,
    ventF + dirF * tipDist,
    dirL * tipDist,
    ventF + dirF * midDist - nF * halfW,
    dirL * midDist - nL * halfW,
  );
}

// ---------------------------------------------------------------------------
// Layer Geometry Builders (Strictly Convex, Strictly Non-Overlapping)
// ---------------------------------------------------------------------------

/**
 * Emits a 16-segment precomputed polygon ring around `(cx, cy)` using `UNIT_CIRCLE_16`.
 * Adjacent segments meet cleanly along shared radial seams with zero self-overlap.
 */
function drawPrecomputedRing16(
  g: OverheatRecoveryGraphicsLike,
  fastWebGL: boolean,
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
): void {
  const rIn = Math.max(1.5, innerRadius);
  if (!(outerRadius > rIn + 1e-4)) {
    return;
  }
  for (let i = 0; i < RING_SEGMENTS; i += 1) {
    const next = (i + 1) & 15;
    const c0 = UNIT_CIRCLE_16[i * 2]!;
    const s0 = UNIT_CIRCLE_16[i * 2 + 1]!;
    const c1 = UNIT_CIRCLE_16[next * 2]!;
    const s1 = UNIT_CIRCLE_16[next * 2 + 1]!;
    fillClippedQuad(
      g,
      fastWebGL,
      clipBounds,
      cx + c0 * rIn,
      cy + s0 * rIn,
      cx + c0 * outerRadius,
      cy + s0 * outerRadius,
      cx + c1 * outerRadius,
      cy + s1 * outerRadius,
      cx + c1 * rIn,
      cy + s1 * rIn,
    );
  }
}

/**
 * Emits one inward-pointing barrel-lock collar chevron on flank `sideSign` (`+1` or `-1`).
 * Apex points inward along `-sideSign * perp` toward the barrel centerline with a zero-overlap miter seam.
 */
function drawBarrelLockChevron(
  g: OverheatRecoveryGraphicsLike,
  fastWebGL: boolean,
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  collarF: number,
  apexLatDist: number,
  sideSign: 1 | -1,
  armLen: number,
  backSweep: number,
  halfW: number,
): void {
  if (!(armLen > 1e-4) || !(halfW > 1e-4)) {
    return;
  }
  const apexL = sideSign * apexLatDist;
  const nL = -sideSign;
  const tF = sideSign;

  const o0l = apexL + nL * halfW;
  const i0l = apexL - nL * halfW;
  const sweepL = nL * backSweep;
  const armF = tF * armLen;

  // Rear / upper wing sharing miter seam (o0, i0)
  fillLocalQuad(
    g,
    fastWebGL,
    clipBounds,
    cx,
    cy,
    cos,
    sin,
    perpX,
    perpY,
    collarF,
    o0l,
    collarF - armF,
    o0l - sweepL,
    collarF - armF,
    i0l - sweepL,
    collarF,
    i0l,
  );

  // Opposite wing sharing miter seam (o0, i0)
  fillLocalQuad(
    g,
    fastWebGL,
    clipBounds,
    cx,
    cy,
    cos,
    sin,
    perpX,
    perpY,
    collarF,
    o0l,
    collarF,
    i0l,
    collarF + armF,
    i0l - sweepL,
    collarF + armF,
    o0l - sweepL,
  );
}

/**
 * Emits one pressurized lateral cold-vent purge wedge on flank `sideSign` (`+1` or `-1`),
 * streaming outward along `(VENT_DIR_F, sideSign * VENT_DIR_L)`.
 */
function drawColdVentPurgeWedge(
  g: OverheatRecoveryGraphicsLike,
  fastWebGL: boolean,
  clipBounds: OverheatRecoveryClipBounds,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  ventF: number,
  sideSign: 1 | -1,
  tailDist: number,
  tipDist: number,
  shoulderFrac: number,
  halfW: number,
): void {
  const len = tipDist - tailDist;
  if (!(len > 1e-4) || !(halfW > 1e-4)) {
    return;
  }
  const dirF = VENT_DIR_F;
  const dirL = sideSign * VENT_DIR_L;
  const midDist = tailDist + len * shoulderFrac;
  const nF = -dirL;
  const nL = dirF;

  fillLocalQuad(
    g,
    fastWebGL,
    clipBounds,
    cx,
    cy,
    cos,
    sin,
    perpX,
    perpY,
    ventF + dirF * tailDist,
    dirL * tailDist,
    ventF + dirF * midDist + nF * halfW,
    dirL * midDist + nL * halfW,
    ventF + dirF * tipDist,
    dirL * tipDist,
    ventF + dirF * midDist - nF * halfW,
    dirL * midDist - nL * halfW,
  );
}

// ---------------------------------------------------------------------------
// OverheatRecoveryFxController (Single-Slot Zero-GC Controller)
// ---------------------------------------------------------------------------

export class OverheatRecoveryFxController {
  private readonly slot: MutableOverheatRecoverySlot;
  private brightCooldownMs = 0;

  constructor() {
    this.slot = {
      active: false,
      x: 0,
      y: 0,
      angle: -Math.PI * 0.5,
      cos: 0,
      sin: -1,
      perpX: 1,
      perpY: 0,
      barrelLength: DEFAULT_BARREL_LENGTH,
      recoilTier: 'medium',
      bright: true,
      elapsedMs: 0,
    };
  }

  /**
   * Triggers the 260ms pneumatic overheat-recovery cue at turret pivot `(x, y)` aimed along `angle`.
   * Fails closed (returns `false` without mutating state or cooldown) on `null`/`undefined`/non-object,
   * non-finite inputs, `|x| > 999_000`, `|y| > 999_000`, `|angle| > 1e6`, invalid `barrelLength`,
   * or unknown `recoilTier`.
   */
  public trigger(input: OverheatRecoveryTriggerInput | null | undefined): boolean {
    if (input === null || input === undefined || typeof input !== 'object') {
      return false;
    }

    const rawX = input.x;
    const rawY = input.y;
    const rawAngle = input.angle;
    if (
      !Number.isFinite(rawX) ||
      !Number.isFinite(rawY) ||
      !Number.isFinite(rawAngle) ||
      Math.abs(rawX) > MAX_SAFE_COORD_ABS ||
      Math.abs(rawY) > MAX_SAFE_COORD_ABS ||
      Math.abs(rawAngle) > MAX_SAFE_ANGLE_ABS
    ) {
      return false;
    }

    const rawBarrelLength = input.barrelLength;
    if (
      rawBarrelLength !== undefined &&
      (!Number.isFinite(rawBarrelLength) ||
        rawBarrelLength <= 0 ||
        rawBarrelLength > MAX_SAFE_BOUNDS_ABS)
    ) {
      return false;
    }

    const rawRecoilTier = input.recoilTier;
    if (
      rawRecoilTier !== undefined &&
      rawRecoilTier !== 'light' &&
      rawRecoilTier !== 'medium' &&
      rawRecoilTier !== 'heavy'
    ) {
      return false;
    }

    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
    ) {
      this.brightCooldownMs = OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS;
    } else if (this.brightCooldownMs === 0) {
      this.brightCooldownMs = 0;
    }
    let bright = false;
    if (this.brightCooldownMs <= 0) {
      bright = true;
      this.brightCooldownMs = OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS;
    }

    const angle = rawAngle === 0 ? 0 : rawAngle;
    const cos = normalizeUnitComponent(Math.cos(angle));
    const sin = normalizeUnitComponent(Math.sin(angle));

    const slot = this.slot;
    slot.active = true;
    slot.x = rawX === 0 ? 0 : rawX;
    slot.y = rawY === 0 ? 0 : rawY;
    slot.angle = angle;
    slot.cos = cos;
    slot.sin = sin;
    slot.perpX = sin === 0 ? 0 : -sin;
    slot.perpY = cos;
    slot.barrelLength =
      rawBarrelLength === undefined
        ? DEFAULT_BARREL_LENGTH
        : clamp(rawBarrelLength, MIN_BARREL_LENGTH, MAX_BARREL_LENGTH);
    slot.recoilTier = rawRecoilTier ?? 'medium';
    slot.bright = bright;
    slot.elapsedMs = 0;
    return true;
  }

  /**
   * Advances only the WCAG 2.1 SC 2.3.1 340ms bright-flash refractory timer using wall-clock dtMs,
   * so cooldown drains accurately across non-combat phases or when no recovery cue is active.
   * Uses `sanitizeCooldownDtMs` (ignores `NaN`, non-finite, `<= 0`, or `> 1e6`).
   */
  public tickBrightCooldown(rawDtMs: number): void {
    const dt = sanitizeCooldownDtMs(rawDtMs);
    if (!Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs < 0) {
      this.brightCooldownMs = OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS;
      return;
    }
    const clamped =
      this.brightCooldownMs > OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
        ? OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
        : this.brightCooldownMs;
    if (dt <= 0 || clamped <= 0) {
      this.brightCooldownMs = clamped === 0 ? 0 : clamped;
      return;
    }
    this.brightCooldownMs = Math.max(0, clamped - dt);
  }

  /**
   * Cross-channel WCAG 2.1 SC 2.3.1 anti-strobe bright-gate interlock hook:
   * monotonically raises the bright refractory cooldown (clamped to `[0, 340]ms`,
   * ignoring non-finite or `<= 0` inputs, zero heap allocations).
   */
  public notifyExternalBrightBurst(
    cooldownMs = OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
  ): void {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
    ) {
      this.brightCooldownMs = OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS;
    } else if (this.brightCooldownMs === 0) {
      this.brightCooldownMs = 0;
    }
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const clamped = Math.min(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS, cooldownMs);
    if (clamped > this.brightCooldownMs) {
      this.brightCooldownMs = clamped;
    }
  }

  /**
   * Advances active cue elapsed time (and optionally bright cooldown when `advanceCooldown === true`).
   * Uses `sanitizeCooldownDtMs` so `1e308 / Number.MAX_VALUE / NaN / <= 0` never bypass cooldown
   * or prematurely clear an active cue.
   */
  public update(effDtMs: number, advanceCooldown = true): void {
    const dt = sanitizeCooldownDtMs(effDtMs);
    if (advanceCooldown === true) {
      if (!Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs < 0) {
        this.brightCooldownMs = OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS;
      } else {
        const clamped =
          this.brightCooldownMs > OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
            ? OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
            : this.brightCooldownMs;
        this.brightCooldownMs =
          dt > 0 && clamped > 0 ? Math.max(0, clamped - dt) : clamped === 0 ? 0 : clamped;
      }
    }
    if (!this.slot.active) {
      return;
    }
    if (!Number.isFinite(this.slot.elapsedMs) || this.slot.elapsedMs < 0) {
      this.slot.active = false;
      this.slot.elapsedMs = 0;
      return;
    }
    if (dt <= 0) {
      return;
    }
    this.slot.elapsedMs += dt;
    if (
      !Number.isFinite(this.slot.elapsedMs) ||
      this.slot.elapsedMs >= OVERHEAT_RECOVERY_DURATION_MS
    ) {
      this.slot.active = false;
      this.slot.elapsedMs = 0;
    }
  }

  /**
   * Clears the active recovery cue; when `preserveCooldown === true`, preserves any active
   * 340ms WCAG 2.3.1 bright-flash refractory cooldown across phase/run transitions.
   */
  public reset(preserveCooldown = false): void {
    const slot = this.slot;
    slot.active = false;
    slot.elapsedMs = 0;
    slot.bright = true;
    if (preserveCooldown === true) {
      if (
        !Number.isFinite(this.brightCooldownMs) ||
        this.brightCooldownMs < 0 ||
        this.brightCooldownMs > OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
      ) {
        this.brightCooldownMs = OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS;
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
    return this.slot.active;
  }

  public hasActiveBrightCooldown(): boolean {
    return !Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs !== 0;
  }

  public getBrightCooldownRemainingMs(): number {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS
    ) {
      return OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS;
    }
    return this.brightCooldownMs === 0 ? 0 : this.brightCooldownMs;
  }

  /**
   * Returns a read-only snapshot of the active recovery cue, or `null` when inactive.
   * When a caller-supplied `out` scratch object is provided, mutates `out` in-place with zero GC.
   */
  public getSnapshot(out?: MutableOverheatRecoverySnapshot): OverheatRecoverySnapshot | null {
    const slot = this.slot;
    if (!slot.active || !Number.isFinite(slot.elapsedMs) || slot.elapsedMs < 0) {
      return null;
    }
    const progress = clamp01(slot.elapsedMs / OVERHEAT_RECOVERY_DURATION_MS);
    if (out !== undefined && out !== null && typeof out === 'object') {
      out.x = slot.x;
      out.y = slot.y;
      out.angle = slot.angle;
      out.barrelLength = slot.barrelLength;
      out.recoilTier = slot.recoilTier;
      out.bright = slot.bright;
      out.elapsedMs = slot.elapsedMs;
      out.durationMs = OVERHEAT_RECOVERY_DURATION_MS;
      out.progress = progress;
      return out;
    }
    return {
      x: slot.x,
      y: slot.y,
      angle: slot.angle,
      barrelLength: slot.barrelLength,
      recoilTier: slot.recoilTier,
      bright: slot.bright,
      elapsedMs: slot.elapsedMs,
      durationMs: OVERHEAT_RECOVERY_DURATION_MS,
      progress,
    };
  }

  /**
   * Renders the active overheat-recovery cue with zero heap allocations:
   * - Pass 1 (bright only): Dark slate backing (`0x0f172a`) for all 3 coordinated layers;
   * - Pass 2: Ice-cyan foreground (`0x38bdf8` steady -> `0x7dd3fc` flash peak) with zero internal overlap;
   * - Pass 3 (bright only): Crisp lock-crest & cold-jet spine (`0x7dd3fc` steady -> `0xe0f2fe` flash peak).
   *
   * On `!bright` throttled repeats, Passes 1 & 3 are strictly suppressed (zero dark backing, zero bright core)
   * and Pass 2 is attenuated by `OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE` (0.15 => alpha <= 0.132 <= 0.14),
   * guaranteeing DeltaL < 0.085 < 0.09 (R44/R74).
   *
   * Under `reducedMotion === true`, snapping/expanding kinematics freeze to steady seated lock geometry
   * with zero oscillation while fading alpha smoothly.
   */
  public render(
    g: OverheatRecoveryGraphicsLike,
    clipBounds: OverheatRecoveryClipBounds,
    accessibility?: OverheatRecoveryAccessibilityLike | null,
    passMode: OverheatRecoveryPassMode = 'both',
  ): void {
    const slot = this.slot;
    if (
      !slot.active ||
      !Number.isFinite(slot.elapsedMs) ||
      slot.elapsedMs < 0 ||
      g === null ||
      g === undefined ||
      typeof g !== 'object' ||
      typeof g.fillStyle !== 'function' ||
      !isValidClipBounds(clipBounds)
    ) {
      return;
    }

    const emitBacking = passMode !== 'foreground';
    const emitForeground = passMode !== 'backing';

    const fastWebGL = typeof g.fillTriangle === 'function';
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

    const progress = clamp01(slot.elapsedMs / OVERHEAT_RECOVERY_DURATION_MS);
    const remain = 1 - progress;
    if (!(remain > 0)) {
      return;
    }

    const fade = remain * Math.sqrt(remain);
    const globalFlashT = resolveOverheatRecoveryFlash(accessibility);
    const reducedMotion = resolveOverheatRecoveryReducedMotion(accessibility);
    const slotFlashT = slot.bright ? globalFlashT : 0;
    const throttleScale = slot.bright ? 1 : OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE;

    // R44/R74: zero dark backing and zero bright core on !bright throttled repeats
    const backingAlpha = slot.bright ? fade * BACKING_BASE_ALPHA : 0;
    const cyanAlpha =
      fade * (CYAN_BASE_ALPHA + CYAN_FLASH_ALPHA_BOOST * slotFlashT) * throttleScale;
    const coreAlpha = slot.bright
      ? fade * (CORE_BASE_ALPHA + CORE_FLASH_ALPHA_BOOST * slotFlashT)
      : 0;

    if (
      (!emitBacking || !(backingAlpha > MIN_DRAW_ALPHA)) &&
      (!emitForeground || (cyanAlpha <= MIN_DRAW_ALPHA && coreAlpha <= MIN_DRAW_ALPHA))
    ) {
      return;
    }

    const tierScale =
      slot.recoilTier === 'heavy' ? 1.12 : slot.recoilTier === 'light' ? 0.94 : 1.0;
    const ringTierScale =
      slot.recoilTier === 'heavy' ? 1.05 : slot.recoilTier === 'light' ? 0.96 : 1.0;
    const widthScale = clamp(tierScale, 0.92, 1.12);

    // Pneumatic kinematics (100% steady across Flash-OFF and Flash-ON; frozen to seated lock under reducedMotion)
    const snapFrac = clamp01(progress / 0.36);
    const snapInv = 1 - snapFrac;
    const snapClosed = reducedMotion ? 1 : 1 - snapInv * snapInv * snapInv;
    const ventEase = reducedMotion ? 0.5 : 1 - remain * remain;
    const ringEase = reducedMotion ? 0.5 : 1 - remain * remain * remain;
    const shapeRemain = reducedMotion ? 0.5 : remain;

    // Layer 3: Chassis cool-ready confirmation ring (expands cleanly r=18.5..26.5 around turret base)
    const ringRadius = (18.5 + 8.0 * ringEase) * ringTierScale;
    const ringHalfW = (1.45 + 0.65 * shapeRemain) * widthScale;
    const ringInner = ringRadius - ringHalfW;
    const ringOuter = ringRadius + ringHalfW;

    // Layer 1: Inward-snapping barrel-lock collar chevrons (clamping symmetrically from |l|=23 -> 11.2)
    const collarF = Math.max(slot.barrelLength * 0.88, 30.8 * ringTierScale);
    const collarApexL = (23.0 - 11.8 * snapClosed) * tierScale;
    const chevArm = (5.4 + 0.8 * shapeRemain) * tierScale;
    const chevBack = chevArm * 0.86;
    const chevHalfW = (1.5 + 0.45 * shapeRemain) * widthScale;

    // Layer 2: Twin lateral cold-vent purge wedges streaming cleanly outward along +/-perp
    const ventF = 4.0;
    const ventTailL = ringOuter + 4.0 + 8.5 * ventEase * tierScale;
    const ventLen = (13.5 + 6.5 * shapeRemain) * tierScale;
    const ventTipL = ventTailL + ventLen;
    const ventHalfW = (2.6 + 1.15 * shapeRemain) * widthScale;

    // Conservative whole-cue AABB early reject before submitting any geometry
    const cx = slot.x;
    const cy = slot.y;
    const maxExtent = Math.max(76, collarF + chevArm + 14) * 1.15;
    if (
      cx + maxExtent <= clipBounds.minX ||
      cx - maxExtent >= clipBounds.maxX ||
      cy + maxExtent <= clipBounds.minY ||
      cy - maxExtent >= clipBounds.maxY
    ) {
      return;
    }

    const cos = slot.cos;
    const sin = slot.sin;
    const perpX = slot.perpX;
    const perpY = slot.perpY;

    // Pass 1 (bright only): Dark slate backing gated per-primitive on unpadded Pass-2 foreground clip survival
    if (emitBacking && backingAlpha > MIN_DRAW_ALPHA && cyanAlpha > MIN_DRAW_ALPHA) {
      beginLazyPassStyle(OVERHEAT_RECOVERY_BACKING_HEX, backingAlpha);
      drawPrecomputedRing16BackingGated(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        ringInner,
        ringOuter,
        ringInner - 1.35,
        ringOuter + 1.35,
      );
      const fgChevSweep = chevArm * 0.86;
      const backArm = chevArm + 1.4;
      const backSweep = backArm * 0.86;
      const backChevHalfW = chevHalfW + 1.15;
      if (
        isBarrelLockChevronVisibleInClip(
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          collarF,
          collarApexL,
          1,
          chevArm,
          fgChevSweep,
          chevHalfW,
        )
      ) {
        drawBarrelLockChevron(
          g,
          fastWebGL,
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          collarF,
          collarApexL,
          1,
          backArm,
          backSweep,
          backChevHalfW,
        );
      }
      if (
        isBarrelLockChevronVisibleInClip(
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          collarF,
          collarApexL,
          -1,
          chevArm,
          fgChevSweep,
          chevHalfW,
        )
      ) {
        drawBarrelLockChevron(
          g,
          fastWebGL,
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          collarF,
          collarApexL,
          -1,
          backArm,
          backSweep,
          backChevHalfW,
        );
      }
      if (
        isColdVentPurgeWedgeVisibleInClip(
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          ventF,
          1,
          ventTailL,
          ventTipL,
          0.3,
          ventHalfW,
        )
      ) {
        drawColdVentPurgeWedge(
          g,
          fastWebGL,
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          ventF,
          1,
          ventTailL - 1.3,
          ventTipL + 1.6,
          0.3,
          ventHalfW + 1.15,
        );
      }
      if (
        isColdVentPurgeWedgeVisibleInClip(
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          ventF,
          -1,
          ventTailL,
          ventTipL,
          0.3,
          ventHalfW,
        )
      ) {
        drawColdVentPurgeWedge(
          g,
          fastWebGL,
          clipBounds,
          cx,
          cy,
          cos,
          sin,
          perpX,
          perpY,
          ventF,
          -1,
          ventTailL - 1.3,
          ventTipL + 1.6,
          0.3,
          ventHalfW + 1.15,
        );
      }
    }

    // Pass 2: Ice-cyan foreground (strictly non-overlapping ring + collar chevrons + purge wedges)
    if (emitForeground && cyanAlpha > MIN_DRAW_ALPHA) {
      const cyanColor =
        slotFlashT > 0
          ? lerpColorHex(
              OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
              OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
              slotFlashT,
            )
          : OVERHEAT_RECOVERY_CYAN_STEADY_HEX;
      beginLazyPassStyle(cyanColor, cyanAlpha);
      drawPrecomputedRing16(g, fastWebGL, clipBounds, cx, cy, ringInner, ringOuter);
      drawBarrelLockChevron(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        collarF,
        collarApexL,
        1,
        chevArm,
        chevBack,
        chevHalfW,
      );
      drawBarrelLockChevron(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        collarF,
        collarApexL,
        -1,
        chevArm,
        chevBack,
        chevHalfW,
      );
      drawColdVentPurgeWedge(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        ventF,
        1,
        ventTailL,
        ventTipL,
        0.3,
        ventHalfW,
      );
      drawColdVentPurgeWedge(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        ventF,
        -1,
        ventTailL,
        ventTipL,
        0.3,
        ventHalfW,
      );
    }

    // Pass 3 (bright only): Crisp inner lock-crest & cold-jet spine (never emits 0xe0f2fe at Flash-OFF)
    if (emitForeground && coreAlpha > MIN_DRAW_ALPHA) {
      const coreColor =
        slotFlashT > 0
          ? lerpColorHex(
              OVERHEAT_RECOVERY_CORE_STEADY_HEX,
              OVERHEAT_RECOVERY_CORE_FLASH_HEX,
              slotFlashT,
            )
          : OVERHEAT_RECOVERY_CORE_STEADY_HEX;
      beginLazyPassStyle(coreColor, coreAlpha);
      const coreArm = chevArm * 0.72;
      const coreBack = coreArm * 0.86;
      const coreChevHalfW = chevHalfW * 0.44;
      drawBarrelLockChevron(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        collarF,
        collarApexL,
        1,
        coreArm,
        coreBack,
        coreChevHalfW,
      );
      drawBarrelLockChevron(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        collarF,
        collarApexL,
        -1,
        coreArm,
        coreBack,
        coreChevHalfW,
      );
      drawColdVentPurgeWedge(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        ventF,
        1,
        ventTailL + ventLen * 0.1,
        ventTailL + ventLen * 0.76,
        0.28,
        ventHalfW * 0.42,
      );
      drawColdVentPurgeWedge(
        g,
        fastWebGL,
        clipBounds,
        cx,
        cy,
        cos,
        sin,
        perpX,
        perpY,
        ventF,
        -1,
        ventTailL + ventLen * 0.1,
        ventTailL + ventLen * 0.76,
        0.28,
        ventHalfW * 0.42,
      );
    }
  }
}
