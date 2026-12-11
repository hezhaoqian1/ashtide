/**
 * Pure, zero-GC, framework-agnostic differentiated muzzle-flash renderer for all 6 turret deliveries.
 * Zero engine/DOM/nondeterministic imports, zero stroked path calls on WebGL triangle-batch or
 * 2D path-fill backends, exact Sutherland-Hodgman clipping to clipBounds, WCAG 1.4.11
 * (>= 3.19:1 vs #333845 at Flash-OFF onset), strictly monotonic Flash-OFF..ON luminance,
 * and WCAG 2.1 SC 2.3.1 single-layer <= 0.35 alpha cap (DeltaL < 0.085 < 0.09) on throttled repeats.
 */

import type { RecoilTier, TurretDelivery } from '../data/types';
import {
  clamp,
  clamp01,
  resolveSafeIntensity01,
  type AccessibilitySettings,
} from './config';
import type { TurretClipBounds } from './turretVisuals';

// ---------------------------------------------------------------------------
// Exported Constants
// ---------------------------------------------------------------------------

/** Bright Flash-ON outer plume color in normal thermal band (amber). */
export const WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX = 0xf59e0b;

/** Bright Flash-ON outer plume color in Redline thermal band (molten orange-crimson). */
export const WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX = 0xff6b2b;

/** Bright Flash-ON inner core color in normal thermal band (pure white). */
export const WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX = 0xffffff;

/** Bright Flash-ON inner core color in Redline thermal band (molten gold). */
export const WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX = 0xfde047;

/** Steady Flash-OFF / throttled ember color in normal band (WCAG >= 3.24:1 vs #333845 @ 0.76). */
export const WEAPON_MUZZLE_EMBER_NORMAL_HEX = 0xd99226;

/** Steady Flash-OFF / throttled ember color in Redline band (WCAG >= 3.20:1 vs #333845 @ 0.82). */
export const WEAPON_MUZZLE_EMBER_REDLINE_HEX = 0xe87a38;

/** WCAG 2.1 SC 2.3.1 alpha ceiling on 340ms-throttled (!bright) repeats (DeltaL < 0.085 < 0.09). */
export const WEAPON_MUZZLE_THROTTLED_MAX_ALPHA = 0.35;

// ---------------------------------------------------------------------------
// Exported Types
// ---------------------------------------------------------------------------

export interface WeaponMuzzleDrawInput {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  /** Normalized remaining lifetime ratio (`remainingMs / totalMs`), expected in `(0, 1]`. */
  readonly t: number;
  readonly delivery: TurretDelivery;
  readonly recoilTier: RecoilTier;
  readonly inRedline: boolean;
  readonly bright: boolean;
  /** Monotonic firing sequence counter for rotary-barrel alternation and blade spin direction. */
  readonly shotSeq?: number | undefined;
}

/**
 * Minimal framework-agnostic graphics surface compatible with AshlingVisualGraphicsLike,
 * GraphicsLike, and triangle-batch / 2D path-fill renderers. Never invokes stroke calls.
 */
export interface WeaponMuzzleGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  fillTriangle?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath?(): unknown;
  fillPath?(): unknown;
}

export type WeaponMuzzleClipBounds = TurretClipBounds;

// ---------------------------------------------------------------------------
// Pre-allocated Scratch Buffers & Precomputed Constants (Zero-GC)
// ---------------------------------------------------------------------------

const MAX_SAFE_COORD_ABS = 999_000;
const MAX_SAFE_BOUNDS_ABS = 1e6;

/** Restrained geometric multiplier for Flash-OFF unthrottled steady silhouettes. */
const FLASH_OFF_STEADY_GEOM_SCALE = 0.84;

/** Precomputed trig constants for delayed_mortar (+/-60 deg) and breach_scatter (+/-14 deg). */
const COS_60 = 0.5;
const SIN_60 = 0.8660254037844386;
const ANGLE_14_RAD = (14 * Math.PI) / 180;
const COS_14 = Math.cos(ANGLE_14_RAD);
const SIN_14 = Math.sin(ANGLE_14_RAD);

/** Reusable 8-vertex scratch buffers for exact Sutherland-Hodgman quad clipping (Zero-GC). */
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

// ---------------------------------------------------------------------------
// Exported Accessibility Resolver
// ---------------------------------------------------------------------------

/**
 * Zero-GC accessibility flash intensity resolver for weapon muzzle flashes:
 * fails closed to `0` (Flash-OFF) on `null`/`undefined`, `flashEnabled !== true`,
 * `<= 0`, `NaN`, `+/-Infinity`, or `> 1e6`; gently clamps finite positive values (`2.5 -> 1.0`).
 */
export function resolveWeaponMuzzleFlashIntensity(
  accessibility?: Pick<AccessibilitySettings, 'flashEnabled' | 'flashIntensity'> | null,
): number {
  if (accessibility === null || accessibility === undefined || typeof accessibility !== 'object') {
    return 0;
  }
  return resolveSafeIntensity01(accessibility.flashEnabled === true, accessibility.flashIntensity);
}

// ---------------------------------------------------------------------------
// Internal Validation & Shared Sutherland-Hodgman Clipping Pipeline (Zero-GC)
// ---------------------------------------------------------------------------

function normalizeUnitComponent(v: number): number {
  return Math.abs(v) < 1e-12 ? 0 : v;
}

function isValidClipBounds(
  bounds: WeaponMuzzleClipBounds | null | undefined,
): bounds is WeaponMuzzleClipBounds {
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

function fillQuad(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  CLIP_BUF_A[0] = x0;
  CLIP_BUF_A[1] = y0;
  CLIP_BUF_A[2] = x1;
  CLIP_BUF_A[3] = y1;
  CLIP_BUF_A[4] = x2;
  CLIP_BUF_A[5] = y2;
  CLIP_BUF_A[6] = x3;
  CLIP_BUF_A[7] = y3;

  let count = 4;
  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;

    // Fast AABB reject before polygon clipping
    if (
      (x0 <= minX && x1 <= minX && x2 <= minX && x3 <= minX) ||
      (x0 >= maxX && x1 >= maxX && x2 >= maxX && x3 >= maxX) ||
      (y0 <= minY && y1 <= minY && y2 <= minY && y3 <= minY) ||
      (y0 >= maxY && y1 >= maxY && y2 >= maxY && y3 >= maxY)
    ) {
      return;
    }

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

  // Lazy pass-level fillStyle: committed only once a polygon is genuinely visible
  if (!activePassStyleApplied) {
    g.fillStyle(activePassColor, activePassAlpha);
    activePassStyleApplied = true;
  }

  if (fastWebGL) {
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

  g.beginPath();
  g.moveTo(p0x, p0y);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(CLIP_BUF_A[i * 2]!, CLIP_BUF_A[i * 2 + 1]!);
  }
  g.closePath!();
  g.fillPath!();
}

/**
 * Transforms a convex quad in muzzle-local `(forward, lateral)` coordinates into world space
 * and submits it through the shared zero-GC clipping pipeline.
 */
function fillLocalQuad(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  mx: number,
  my: number,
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
  fillQuad(
    g,
    fastWebGL,
    clipBounds,
    mx + cos * f0 + perpX * l0,
    my + sin * f0 + perpY * l0,
    mx + cos * f1 + perpX * l1,
    my + sin * f1 + perpY * l1,
    mx + cos * f2 + perpX * l2,
    my + sin * f2 + perpY * l2,
    mx + cos * f3 + perpX * l3,
    my + sin * f3 + perpY * l3,
  );
}

/**
 * Draws a strictly convex 4-vertex kite along local unit direction `(dirF, dirL)` starting from
 * local origin `(origF, origL)`.
 */
function fillLocalAngledKite(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  origF: number,
  origL: number,
  dirF: number,
  dirL: number,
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
  const nF = -dirL;
  const nL = dirF;

  fillLocalQuad(
    g,
    fastWebGL,
    clipBounds,
    mx,
    my,
    cos,
    sin,
    perpX,
    perpY,
    origF + dirF * tailDist,
    origL + dirL * tailDist,
    origF + dirF * midDist + nF * halfW,
    origL + dirL * midDist + nL * halfW,
    origF + dirF * tipDist,
    origL + dirL * tipDist,
    origF + dirF * midDist - nF * halfW,
    origL + dirL * midDist - nL * halfW,
  );
}

// ---------------------------------------------------------------------------
// Per-Delivery Geometry Builders (Strictly Convex, Strictly Non-Overlapping)
// ---------------------------------------------------------------------------

/**
 * Emits the outer plume geometry for bright Flash-ON (`modeScale = 1.0`) or steady Flash-OFF
 * (`modeScale = 0.84`). Every sub-polygon within a delivery is strictly convex and strictly
 * non-overlapping (disjoint or edge-abutting) to guarantee clean translucent blending.
 */
function drawWeaponOuterGeometry(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  delivery: TurretDelivery,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  baseTip: number,
  baseSide: number,
  rlScale: number,
  modeScale: number,
  seqSign: 1 | -1,
): void {
  const tip = baseTip * modeScale;
  const side = baseSide * modeScale;
  const unit = rlScale * modeScale;

  switch (delivery) {
    case 'pierce_slug': {
      // 1.38x elongated forward rail spear
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.28 * side,
        0,
        0.2 * tip,
        0.56 * side,
        1.38 * tip,
        0,
        0.2 * tip,
        -0.56 * side,
      );
      // Symmetrical swept-back muzzle-brake exhaust wings (strictly outside |l| >= 0.62*side > 0.56*side)
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0.16 * side,
        0.62 * side,
        0.02 * side,
        1.18 * side,
        -0.54 * side,
        1.68 * side,
        -0.34 * side,
        0.96 * side,
      );
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0.16 * side,
        -0.62 * side,
        -0.34 * side,
        -0.96 * side,
        -0.54 * side,
        -1.68 * side,
        0.02 * side,
        -1.18 * side,
      );
      return;
    }

    case 'rapid_stream': {
      // Compact anti-clutter central rotary plume
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -1.6 * unit,
        0,
        0.22 * tip,
        0.2 * side,
        0.66 * tip,
        0,
        0.22 * tip,
        -0.2 * side,
      );
      // Alternating rotary secondary barrel spark tongue at +/-3.5px * rlScale (strictly disjoint)
      const rotaryOffset = seqSign * 3.5 * rlScale;
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0.05 * tip,
        rotaryOffset,
        0.24 * tip,
        rotaryOffset + 0.11 * side,
        0.56 * tip,
        rotaryOffset,
        0.24 * tip,
        rotaryOffset - 0.11 * side,
      );
      return;
    }

    case 'delayed_mortar': {
      // Wide cupped heavy mortar main plume (base + abutting crown cap, zero overlap)
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.22 * side,
        -0.56 * side,
        0.52 * tip,
        -0.92 * side,
        0.52 * tip,
        0.92 * side,
        -0.22 * side,
        0.56 * side,
      );
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0.52 * tip,
        -0.92 * side,
        0.84 * tip,
        -0.46 * side,
        0.84 * tip,
        0.46 * side,
        0.52 * tip,
        0.92 * side,
      );
      // Left & right +/-60 deg wide-bore propellant blast ears (strictly outside |l| > 0.92*side)
      fillLocalAngledKite(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0,
        0,
        COS_60,
        SIN_60,
        1.22 * side,
        2.28 * side,
        0.36,
        0.36 * side,
      );
      fillLocalAngledKite(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0,
        0,
        COS_60,
        -SIN_60,
        1.22 * side,
        2.28 * side,
        0.36,
        0.36 * side,
      );
      return;
    }

    case 'breach_scatter': {
      // Triple-prong 19 deg scatter crown: central spear + +/-14 deg flanking fan tongues
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.18 * side,
        0,
        0.34 * tip,
        0.28 * side,
        1.06 * tip,
        0,
        0.34 * tip,
        -0.28 * side,
      );
      fillLocalAngledKite(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0,
        0.42 * side,
        COS_14,
        SIN_14,
        0,
        0.96 * tip,
        0.34,
        0.24 * side,
      );
      fillLocalAngledKite(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0,
        -0.42 * side,
        COS_14,
        -SIN_14,
        0,
        0.96 * tip,
        0.34,
        0.24 * side,
      );
      return;
    }

    case 'escalating_lance': {
      // Ultra-slender high-velocity magnetic lance needle (1.55x forward reach, 0.62x narrow width)
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.22 * side,
        0,
        0.24 * tip,
        0.31 * side,
        1.55 * tip,
        0,
        0.24 * tip,
        -0.31 * side,
      );
      // Rear-muzzle twin swept magnetic rail accelerator fins (strictly outside |l| >= 0.35*side > 0.31*side)
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0.26 * side,
        0.35 * side,
        -0.14 * side,
        0.62 * side,
        -0.72 * side,
        0.48 * side,
        -0.32 * side,
        0.35 * side,
      );
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0.26 * side,
        -0.35 * side,
        -0.32 * side,
        -0.35 * side,
        -0.72 * side,
        -0.48 * side,
        -0.14 * side,
        -0.62 * side,
      );
      return;
    }

    case 'returning_blade': {
      // Asymmetric tangential curved launch slash + lateral spin-cut tail fin (chirality from seqSign)
      if (seqSign === 1) {
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          -0.18 * side,
          -0.28 * side,
          0.36 * tip,
          0.52 * side,
          0.96 * tip,
          0.38 * side,
          0.44 * tip,
          -0.06 * side,
        );
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          0.14 * tip,
          0.62 * side,
          -0.08 * side,
          1.28 * side,
          -0.64 * side,
          1.1 * side,
          -0.26 * side,
          0.56 * side,
        );
      } else {
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          -0.18 * side,
          0.28 * side,
          0.44 * tip,
          0.06 * side,
          0.96 * tip,
          -0.38 * side,
          0.36 * tip,
          -0.52 * side,
        );
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          0.14 * tip,
          -0.62 * side,
          -0.26 * side,
          -0.56 * side,
          -0.64 * side,
          -1.1 * side,
          -0.08 * side,
          -1.28 * side,
        );
      }
      return;
    }

    default: {
      const _exhaustive: never = delivery;
      void _exhaustive;
    }
  }
}

/**
 * Emits the bright Flash-ON inner core geometry (pure white normal / molten gold Redline),
 * tailored to each delivery silhouette.
 */
function drawWeaponCoreGeometry(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  delivery: TurretDelivery,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  tip: number,
  side: number,
  seqSign: 1 | -1,
): void {
  switch (delivery) {
    case 'pierce_slug': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.08 * side,
        0,
        0.2 * tip,
        0.26 * side,
        0.76 * tip,
        0,
        0.2 * tip,
        -0.26 * side,
      );
      return;
    }

    case 'rapid_stream': {
      const off = seqSign * 0.06 * side;
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.05 * side,
        off,
        0.16 * tip,
        off + 0.13 * side,
        0.44 * tip,
        off,
        0.16 * tip,
        off - 0.13 * side,
      );
      return;
    }

    case 'delayed_mortar': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.06 * side,
        -0.34 * side,
        0.48 * tip,
        -0.54 * side,
        0.48 * tip,
        0.54 * side,
        -0.06 * side,
        0.34 * side,
      );
      return;
    }

    case 'breach_scatter': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0,
        0,
        0.24 * tip,
        0.14 * side,
        0.6 * tip,
        0,
        0.24 * tip,
        -0.14 * side,
      );
      fillLocalAngledKite(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0,
        0.42 * side,
        COS_14,
        SIN_14,
        0.04 * tip,
        0.52 * tip,
        0.34,
        0.11 * side,
      );
      fillLocalAngledKite(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        0,
        -0.42 * side,
        COS_14,
        -SIN_14,
        0.04 * tip,
        0.52 * tip,
        0.34,
        0.11 * side,
      );
      return;
    }

    case 'escalating_lance': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.08 * side,
        0,
        0.24 * tip,
        0.15 * side,
        0.96 * tip,
        0,
        0.24 * tip,
        -0.15 * side,
      );
      return;
    }

    case 'returning_blade': {
      if (seqSign === 1) {
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          -0.04 * side,
          -0.08 * side,
          0.28 * tip,
          0.28 * side,
          0.64 * tip,
          0.22 * side,
          0.3 * tip,
          0,
        );
      } else {
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          -0.04 * side,
          0.08 * side,
          0.3 * tip,
          0,
          0.64 * tip,
          -0.22 * side,
          0.28 * tip,
          -0.28 * side,
        );
      }
      return;
    }

    default: {
      const _exhaustive: never = delivery;
      void _exhaustive;
    }
  }
}

/**
 * Emits a strictly single-layer, zero-self-overlap compact ember quad for 340ms cooldown-throttled
 * repeats (`!bright`), preventing double-alpha stacking from exceeding DeltaL < 0.085 < 0.09.
 */
function drawWeaponThrottledGeometry(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  delivery: TurretDelivery,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  tip: number,
  side: number,
  rlScale: number,
  seqSign: 1 | -1,
): void {
  switch (delivery) {
    case 'pierce_slug': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -1.8 * rlScale,
        0,
        0.18 * tip,
        0.34 * side,
        0.78 * tip,
        0,
        0.18 * tip,
        -0.34 * side,
      );
      return;
    }

    case 'rapid_stream': {
      const off = seqSign * 2.0 * rlScale;
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -1.0 * rlScale,
        off,
        0.16 * tip,
        off + 0.16 * side,
        0.48 * tip,
        off,
        0.16 * tip,
        off - 0.16 * side,
      );
      return;
    }

    case 'delayed_mortar': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.14 * side,
        -0.42 * side,
        0.5 * tip,
        -0.64 * side,
        0.5 * tip,
        0.64 * side,
        -0.14 * side,
        0.42 * side,
      );
      return;
    }

    case 'breach_scatter': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.12 * side,
        -0.24 * side,
        0.56 * tip,
        -0.66 * side,
        0.56 * tip,
        0.66 * side,
        -0.12 * side,
        0.24 * side,
      );
      return;
    }

    case 'escalating_lance': {
      fillLocalQuad(
        g,
        fastWebGL,
        clipBounds,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        -0.14 * side,
        0,
        0.22 * tip,
        0.2 * side,
        0.92 * tip,
        0,
        0.22 * tip,
        -0.2 * side,
      );
      return;
    }

    case 'returning_blade': {
      if (seqSign === 1) {
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          -0.12 * side,
          -0.16 * side,
          0.26 * tip,
          0.42 * side,
          0.64 * tip,
          0.28 * side,
          0.28 * tip,
          -0.02 * side,
        );
      } else {
        fillLocalQuad(
          g,
          fastWebGL,
          clipBounds,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          -0.12 * side,
          0.16 * side,
          0.28 * tip,
          0.02 * side,
          0.64 * tip,
          -0.28 * side,
          0.26 * tip,
          -0.42 * side,
        );
      }
      return;
    }

    default: {
      const _exhaustive: never = delivery;
      void _exhaustive;
    }
  }
}

// ---------------------------------------------------------------------------
// Public Render Entrypoint
// ---------------------------------------------------------------------------

/**
 * Renders a differentiated weapon muzzle flash for one of the 6 `TurretDelivery` archetypes.
 *
 * Fail-closed guarantees:
 * - Returns silently with 0 `fillStyle` calls on missing/malformed `g` or `input`,
 *   non-finite / non-positive / out-of-range `t`, non-finite or `> 999_000` `x`/`y`/`angle`,
 *   `clipBounds === null`, or invalid `clipBounds` (`min >= max`, non-finite, `|v| > 1e6`).
 * - When `clipBounds === undefined`, renders unclipped for direct compatibility with callers
 *   that draw into an unbounded muzzle layer.
 * - Uses lazy `fillStyle` commitment so off-bounds or fully-clipped flashes emit 0 `fillStyle` calls.
 */
export function drawWeaponMuzzleFlash(
  g: WeaponMuzzleGraphicsLike,
  input: WeaponMuzzleDrawInput,
  clipBounds?: WeaponMuzzleClipBounds | null,
  accessibility?: Pick<AccessibilitySettings, 'flashEnabled' | 'flashIntensity'> | null,
): void {
  if (
    g === null ||
    g === undefined ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    input === null ||
    input === undefined ||
    typeof input !== 'object'
  ) {
    return;
  }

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

  let validatedClip: WeaponMuzzleClipBounds | undefined;
  if (clipBounds !== undefined) {
    if (!isValidClipBounds(clipBounds)) {
      return;
    }
    validatedClip = clipBounds;
  }

  const rawX = input.x;
  const rawY = input.y;
  const rawAngle = input.angle;
  const rawT = input.t;

  if (
    !Number.isFinite(rawX) ||
    !Number.isFinite(rawY) ||
    !Number.isFinite(rawAngle) ||
    !Number.isFinite(rawT) ||
    rawT <= 0 ||
    rawT > MAX_SAFE_COORD_ABS ||
    Math.abs(rawX) > MAX_SAFE_COORD_ABS ||
    Math.abs(rawY) > MAX_SAFE_COORD_ABS ||
    Math.abs(rawAngle) > MAX_SAFE_COORD_ABS
  ) {
    return;
  }

  const delivery = input.delivery;
  if (
    delivery !== 'pierce_slug' &&
    delivery !== 'rapid_stream' &&
    delivery !== 'delayed_mortar' &&
    delivery !== 'breach_scatter' &&
    delivery !== 'escalating_lance' &&
    delivery !== 'returning_blade'
  ) {
    return;
  }

  const fade = clamp01(rawT);
  if (!(fade > 0)) {
    return;
  }

  const mx = rawX === 0 ? 0 : rawX;
  const my = rawY === 0 ? 0 : rawY;
  const angle = rawAngle === 0 ? 0 : rawAngle;
  const inRedline = input.inRedline === true;
  const bright = input.bright === true;

  const tierScale =
    input.recoilTier === 'heavy' ? 1.24 : input.recoilTier === 'medium' ? 1.08 : 1.0;
  const rlScale = (inRedline ? 1.32 : 1.0) * tierScale;

  // Conservative whole-flash AABB early reject before trig or fillStyle work
  if (validatedClip !== undefined) {
    const maxExtent = 68 * rlScale;
    if (
      mx + maxExtent <= validatedClip.minX ||
      mx - maxExtent >= validatedClip.maxX ||
      my + maxExtent <= validatedClip.minY ||
      my - maxExtent >= validatedClip.maxY
    ) {
      return;
    }
  }

  const cos = normalizeUnitComponent(Math.cos(angle));
  const sin = normalizeUnitComponent(Math.sin(angle));
  const perpX = sin === 0 ? 0 : -sin;
  const perpY = cos;

  const rawSeq = input.shotSeq;
  const seqOdd =
    rawSeq !== undefined &&
    Number.isFinite(rawSeq) &&
    Math.abs(rawSeq) <= Number.MAX_SAFE_INTEGER &&
    Math.trunc(rawSeq) % 2 !== 0;
  const seqSign: 1 | -1 = seqOdd ? -1 : 1;

  const baseTip = (18 * fade + 8) * rlScale;
  const baseSide = (8 * fade + 3) * rlScale;
  const flashT = resolveWeaponMuzzleFlashIntensity(accessibility);

  if (bright && flashT > 0) {
    // Bright + Flash-ON: outer flame layer + tailored luminous inner core
    const outerColor = inRedline
      ? WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX
      : WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX;
    const outerAlpha = (inRedline ? 0.88 + 0.08 * flashT : 0.72 + 0.24 * flashT) * fade;
    if (outerAlpha > 0) {
      beginLazyPassStyle(outerColor, outerAlpha);
      drawWeaponOuterGeometry(
        g,
        fastWebGL,
        validatedClip,
        delivery,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        baseTip,
        baseSide,
        rlScale,
        1.0,
        seqSign,
      );
    }

    const coreColor = inRedline
      ? WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX
      : WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX;
    const coreAlpha = (0.52 + 0.44 * flashT) * fade;
    if (coreAlpha > 0) {
      beginLazyPassStyle(coreColor, coreAlpha);
      drawWeaponCoreGeometry(
        g,
        fastWebGL,
        validatedClip,
        delivery,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        baseTip,
        baseSide,
        seqSign,
      );
    }
    return;
  }

  const emberColor = inRedline
    ? WEAPON_MUZZLE_EMBER_REDLINE_HEX
    : WEAPON_MUZZLE_EMBER_NORMAL_HEX;

  if (bright) {
    // Flash-OFF unthrottled steady plume: WCAG >= 3.19:1 vs #333845, zero white/gold core
    const steadyAlpha = (inRedline ? 0.82 : 0.76) * fade;
    if (steadyAlpha > 0) {
      beginLazyPassStyle(emberColor, steadyAlpha);
      drawWeaponOuterGeometry(
        g,
        fastWebGL,
        validatedClip,
        delivery,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        baseTip,
        baseSide,
        rlScale,
        FLASH_OFF_STEADY_GEOM_SCALE,
        seqSign,
      );
    }
    return;
  }

  // 340ms cooldown-throttled rapid repeat (!bright): single compact non-overlapping ember <= 0.35
  const throttledAlpha = WEAPON_MUZZLE_THROTTLED_MAX_ALPHA * fade;
  if (throttledAlpha > 0) {
    beginLazyPassStyle(emberColor, throttledAlpha);
    drawWeaponThrottledGeometry(
      g,
      fastWebGL,
      validatedClip,
      delivery,
      mx,
      my,
      cos,
      sin,
      perpX,
      perpY,
      baseTip,
      baseSide,
      rlScale,
      seqSign,
    );
  }
}
