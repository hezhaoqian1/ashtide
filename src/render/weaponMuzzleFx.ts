/**
 * Pure, zero-GC, framework-agnostic differentiated muzzle-flash renderer for all 6 turret deliveries.
 * Zero engine/DOM/nondeterministic imports, zero stroked path calls on WebGL triangle-batch or
 * 2D path-fill backends, exact Sutherland-Hodgman clipping to clipBounds, Pass-1 0x0d1015 dark
 * backing (0.88..0.90), WCAG 1.4.11 (>= 3.19:1 vs #333845 at Flash-OFF onset & >= 3.05:1 over
 * #bc8025), strictly monotonic 101-step Flash-OFF..ON luminance (R75-F3 + R83-F1), and WCAG 2.1
 * SC 2.3.1 unbacked 10-gon <= 0.14 alpha cap (R74-F4) on 340ms-throttled repeats.
 */

import type { RecoilTier, TurretDelivery } from '../data/types';
import {
  clamp,
  clamp01,
  resolveSafeIntensity01,
  type AccessibilitySettings,
} from './config';
import {
  tryFillConvexPolyFanFastBatch,
  tryFillQuadFastBatch,
} from './fastGraphicsBatch';
import type { TurretClipBounds } from './turretVisuals';

// ---------------------------------------------------------------------------
// Exported Constants
// ---------------------------------------------------------------------------

/** Pass-1 dark contrast backing hex behind bright muzzle flashes (0.88 @ 0% -> 0.90 @ 100%). */
export const WEAPON_MUZZLE_BACKING_HEX = 0x0d1015;

/** Bright Flash-ON outer plume color in normal thermal band (amber). */
export const WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX = 0xf59e0b;

/** Bright Flash-ON outer plume color in Redline thermal band (molten orange, monotonic over 0xe87a38). */
export const WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX = 0xff8c3a;

/** Bright Flash-ON inner core color in normal thermal band (pure white). */
export const WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX = 0xffffff;

/** Bright Flash-ON inner core color in Redline thermal band (molten gold). */
export const WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX = 0xfde047;

/** Steady Flash-OFF / throttled ember color in normal band (WCAG >= 3.24:1 vs #333845 @ 0.76). */
export const WEAPON_MUZZLE_EMBER_NORMAL_HEX = 0xd99226;

/** Steady Flash-OFF / throttled ember color in Redline band (WCAG >= 3.20:1 vs #333845 @ 0.82). */
export const WEAPON_MUZZLE_EMBER_REDLINE_HEX = 0xe87a38;

/** WCAG 2.1 SC 2.3.1 alpha ceiling on 340ms-throttled (!bright) repeats (R74-F4: |ΔL| < 0.085 even stacked with acid). */
export const WEAPON_MUZZLE_THROTTLED_MAX_ALPHA = 0.14;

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

// Zero-GC exact foreground probe sinks for grazing-clip Pass-1 backing guard (1:1 WebGL & 2D path parity)
let weaponMuzzleProbeHit = false;
const WEAPON_MUZZLE_PROBE_WEBGL_GFX: WeaponMuzzleGraphicsLike = {
  fillStyle() {},
  fillTriangle() {
    weaponMuzzleProbeHit = true;
  },
  beginPath() {},
  moveTo() {},
  lineTo() {},
  closePath() {},
  fillPath() {
    weaponMuzzleProbeHit = true;
  },
};
const WEAPON_MUZZLE_PROBE_PATH2D_GFX: WeaponMuzzleGraphicsLike = {
  fillStyle() {},
  beginPath() {},
  moveTo() {},
  lineTo() {},
  closePath() {},
  fillPath() {
    weaponMuzzleProbeHit = true;
  },
};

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

/** Reusable 16-vertex scratch buffers for clipped 8-gon cores and 10-gon throttled disks (Zero-GC). */
const POLY_CLIP_A = new Float64Array(32);
const POLY_CLIP_B = new Float64Array(32);

/** Reusable 4-vertex local quad padding scratch buffers (Zero-GC). */
const PAD_X_SCRATCH = new Float64Array(4);
const PAD_Y_SCRATCH = new Float64Array(4);
const PAD_NX_SCRATCH = new Float64Array(4);
const PAD_NY_SCRATCH = new Float64Array(4);

/** Precomputed unit 10-gon table for unbacked throttled (!bright) ember disks (Zero-GC). */
const UNIT_DISK_10 = new Float64Array(20);
for (let i = 0; i < 10; i += 1) {
  const a = (i / 10) * Math.PI * 2;
  UNIT_DISK_10[i * 2] = Math.cos(a);
  UNIT_DISK_10[i * 2 + 1] = Math.sin(a);
}

/** Module-local lazy style commitment state for current render pass (Zero-GC). */
let activePassColor = 0;
let activePassAlpha = 0;
let activePassStyleApplied = false;

/** Module-local active backing expansion (px) applied by `fillLocalQuad` during Pass-1 dark backing. */
let activeQuadPadPx = 0;

function beginLazyPassStyle(color: number, alpha: number, quadPadPx = 0): void {
  activePassColor = color;
  activePassAlpha = alpha;
  activePassStyleApplied = false;
  activeQuadPadPx = quadPadPx;
}

// ---------------------------------------------------------------------------
// Monotonic Color Ramp Helpers (Synchronized with AshtideScene R83-F1, Zero-GC)
// ---------------------------------------------------------------------------

function srgbByteToLinear(byte: number): number {
  const s = byte / 255;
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

function resolveMonotonicSteps(c1: number, c2: number): number {
  const r1 = (c1 >>> 16) & 0xff;
  const g1 = (c1 >>> 8) & 0xff;
  const b1 = c1 & 0xff;
  const r2 = (c2 >>> 16) & 0xff;
  const g2 = (c2 >>> 8) & 0xff;
  const b2 = c2 & 0xff;
  const dr = r2 - r1;
  const dg = g2 - g1;
  const db = b2 - b1;
  if (dg < 0) {
    const gDrops = -dg;
    return gDrops === 1 ? 12 : Math.max(8, gDrops);
  }
  if (dr < 0) {
    return dg > 0 ? Math.min(16, Math.max(8, Math.floor(dg / 3))) : 1;
  }
  if (db < 0) {
    return dg > 0 ? Math.min(20, Math.max(10, Math.floor(dg / 2))) : 1;
  }
  if (b1 < 108 || b2 < 108) {
    return 24;
  }
  return 0;
}

function quantizeRampStep(t: number, steps: number): number {
  if (!Number.isFinite(t) || t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  return steps > 0 ? Math.round(t * steps) / steps : t;
}

function resolveMuzzleMonotonicAlphaT(c1: number, c2: number, t: number): number {
  if (!Number.isFinite(t) || t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  return quantizeRampStep(t, resolveMonotonicSteps(c1 >>> 0, c2 >>> 0));
}

function lerpHexRgb(c1: number, c2: number, t: number): number {
  const k = clamp01(t);
  const r1 = (c1 >>> 16) & 0xff;
  const g1 = (c1 >>> 8) & 0xff;
  const b1 = c1 & 0xff;
  const r2 = (c2 >>> 16) & 0xff;
  const g2 = (c2 >>> 8) & 0xff;
  const b2 = c2 & 0xff;
  return (
    ((Math.round(r1 + (r2 - r1) * k) << 16) |
      (Math.round(g1 + (g2 - g1) * k) << 8) |
      Math.round(b1 + (b2 - b1) * k)) >>>
    0
  );
}

function lerpHexMonotonic(c1: number, c2: number, t: number): number {
  const base = c1 >>> 0;
  const target = c2 >>> 0;
  const k = clamp01(t);
  if (k <= 0) {
    return base;
  }
  if (k >= 1) {
    return target;
  }
  const r1 = (base >>> 16) & 0xff;
  const g1 = (base >>> 8) & 0xff;
  const b1 = base & 0xff;
  const r2 = (target >>> 16) & 0xff;
  const g2 = (target >>> 8) & 0xff;
  const b2 = target & 0xff;
  const steps = resolveMonotonicSteps(base, target);
  const frac = quantizeRampStep(k, steps);
  if (frac <= 0) {
    return base;
  }
  if (frac >= 1) {
    return target;
  }
  if (r2 >= r1 && g2 >= g1 && b2 >= b1) {
    return (
      ((Math.round(r1 + (r2 - r1) * frac) << 16) |
        (Math.round(g1 + (g2 - g1) * frac) << 8) |
        Math.round(b1 + (b2 - b1) * frac)) >>>
      0
    );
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
    return lerpHexRgb(base, target, k);
  }
  const lTarget = l1 + (l2 - l1) * frac;
  const rCap = r2 > r1 ? 0.2126 * (lr2 - lr1) : 0;
  const gCap = g2 > g1 ? 0.7152 * (lg2 - lg1) : 0;
  if (rCap >= gCap && r2 > r1) {
    const g =
      g2 < g1 && g1 - g2 === 1
        ? Math.round(frac * steps) >= Math.ceil(steps * 0.5)
          ? g2
          : g1
        : Math.round(g1 + (g2 - g1) * frac);
    const b = Math.round(b1 + (b2 - b1) * frac);
    const needR = (lTarget - 0.7152 * srgbByteToLinear(g) - 0.0722 * srgbByteToLinear(b)) / 0.2126;
    const r = clamp(linearToSrgbByte(needR), r1, r2);
    return ((r << 16) | (g << 8) | b) >>> 0;
  }
  if (g2 > g1) {
    const kDec = Math.pow(frac, 1.35);
    const r = Math.round(r1 + (r2 - r1) * (r2 < r1 ? kDec : frac));
    const b = Math.round(b1 + (b2 - b1) * (b2 < b1 ? kDec : frac));
    const needG = (lTarget - 0.2126 * srgbByteToLinear(r) - 0.0722 * srgbByteToLinear(b)) / 0.7152;
    const g = clamp(linearToSrgbByte(needG), g1, g2);
    return ((r << 16) | (g << 8) | b) >>> 0;
  }
  const r = Math.round(r1 + (r2 - r1) * frac);
  const g = Math.round(g1 + (g2 - g1) * frac);
  const needB = (lTarget - 0.2126 * srgbByteToLinear(r) - 0.7152 * srgbByteToLinear(g)) / 0.0722;
  const b = clamp(linearToSrgbByte(needB), b1, b2);
  return ((r << 16) | (g << 8) | b) >>> 0;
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
  accessibility?:
    | (Pick<AccessibilitySettings, 'flashEnabled' | 'flashIntensity'> & {
        readonly reducedMotion?: boolean | undefined;
      })
    | null,
): number {
  if (
    accessibility === null ||
    accessibility === undefined ||
    typeof accessibility !== 'object' ||
    accessibility.reducedMotion === true
  ) {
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
  let aStrict =
    edge === 0 ? ax > bound : edge === 1 ? ax < bound : edge === 2 ? ay > bound : ay < bound;
  for (let i = 0; i < srcCount; i += 1) {
    const bx = src[i * 2]!;
    const by = src[i * 2 + 1]!;
    const bIn =
      edge === 0 ? bx >= bound : edge === 1 ? bx <= bound : edge === 2 ? by >= bound : by <= bound;
    const bStrict =
      edge === 0 ? bx > bound : edge === 1 ? bx < bound : edge === 2 ? by > bound : by < bound;
    if (aIn !== bIn && (aIn ? aStrict : bStrict)) {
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
    aStrict = bStrict;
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
    if (
      count === 4
        ? tryFillQuadFastBatch(
            g,
            p0x,
            p0y,
            CLIP_BUF_A[2]!,
            CLIP_BUF_A[3]!,
            CLIP_BUF_A[4]!,
            CLIP_BUF_A[5]!,
            CLIP_BUF_A[6]!,
            CLIP_BUF_A[7]!,
          )
        : tryFillConvexPolyFanFastBatch(g, CLIP_BUF_A, count)
    ) {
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

  g.beginPath();
  g.moveTo(p0x, p0y);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(CLIP_BUF_A[i * 2]!, CLIP_BUF_A[i * 2 + 1]!);
  }
  g.closePath!();
  g.fillPath!();
}

/**
 * Submits a convex polygon already populated in `POLY_CLIP_A[0..vertCount*2-1]` through
 * exact Sutherland-Hodgman clipping and lazy pass-level fillStyle commitment (Zero-GC).
 */
function fillPolyInScratchA(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  vertCount: number,
): void {
  let count = vertCount;
  if (count < 3) {
    return;
  }
  if (clipBounds !== undefined) {
    const minX = clipBounds.minX;
    const maxX = clipBounds.maxX;
    const minY = clipBounds.minY;
    const maxY = clipBounds.maxY;

    let polyMinX = Number.POSITIVE_INFINITY;
    let polyMaxX = Number.NEGATIVE_INFINITY;
    let polyMinY = Number.POSITIVE_INFINITY;
    let polyMaxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < count; i += 1) {
      const vx = POLY_CLIP_A[i * 2]!;
      const vy = POLY_CLIP_A[i * 2 + 1]!;
      if (vx < polyMinX) polyMinX = vx;
      if (vx > polyMaxX) polyMaxX = vx;
      if (vy < polyMinY) polyMinY = vy;
      if (vy > polyMaxY) polyMaxY = vy;
    }
    if (polyMaxX <= minX || polyMinX >= maxX || polyMaxY <= minY || polyMinY >= maxY) {
      return;
    }
    if (polyMinX < minX || polyMaxX > maxX || polyMinY < minY || polyMaxY > maxY) {
      count = clipPolyHalfPlane(POLY_CLIP_A, count, POLY_CLIP_B, 0, minX);
      if (count < 3) return;
      count = clipPolyHalfPlane(POLY_CLIP_B, count, POLY_CLIP_A, 1, maxX);
      if (count < 3) return;
      count = clipPolyHalfPlane(POLY_CLIP_A, count, POLY_CLIP_B, 2, minY);
      if (count < 3) return;
      count = clipPolyHalfPlane(POLY_CLIP_B, count, POLY_CLIP_A, 3, maxY);
      if (count < 3) return;

      for (let i = 0; i < count; i += 1) {
        const ix = i * 2;
        POLY_CLIP_A[ix] = clamp(POLY_CLIP_A[ix]!, minX, maxX);
        POLY_CLIP_A[ix + 1] = clamp(POLY_CLIP_A[ix + 1]!, minY, maxY);
      }
    }
  }

  const p0x = POLY_CLIP_A[0]!;
  const p0y = POLY_CLIP_A[1]!;
  let area2 = 0;
  for (let i = 1; i < count - 1; i += 1) {
    const ax = POLY_CLIP_A[i * 2]! - p0x;
    const ay = POLY_CLIP_A[i * 2 + 1]! - p0y;
    const bx = POLY_CLIP_A[(i + 1) * 2]! - p0x;
    const by = POLY_CLIP_A[(i + 1) * 2 + 1]! - p0y;
    area2 += ax * by - ay * bx;
  }
  if (!(Math.abs(area2) > 1e-6)) {
    return;
  }

  if (!activePassStyleApplied) {
    g.fillStyle(activePassColor, activePassAlpha);
    activePassStyleApplied = true;
  }

  if (fastWebGL) {
    if (tryFillConvexPolyFanFastBatch(g, POLY_CLIP_A, count)) {
      return;
    }
    for (let i = 1; i < count - 1; i += 1) {
      g.fillTriangle!(
        p0x,
        p0y,
        POLY_CLIP_A[i * 2]!,
        POLY_CLIP_A[i * 2 + 1]!,
        POLY_CLIP_A[(i + 1) * 2]!,
        POLY_CLIP_A[(i + 1) * 2 + 1]!,
      );
    }
    return;
  }

  g.beginPath();
  g.moveTo(p0x, p0y);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(POLY_CLIP_A[i * 2]!, POLY_CLIP_A[i * 2 + 1]!);
  }
  g.closePath!();
  g.fillPath!();
}

/**
 * Draws a convex 10-gon ember disk (exact 8 triangles on WebGL, 1 convex polygon on 2D path-fill)
 * centered at `(cx, cy)` with radius `radius` through the shared zero-GC clipping pipeline.
 */
function fillWorldDisk10(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  cx: number,
  cy: number,
  radius: number,
): void {
  if (!(radius > 1e-4)) {
    return;
  }
  for (let i = 0; i < 10; i += 1) {
    const ix = i * 2;
    POLY_CLIP_A[ix] = cx + UNIT_DISK_10[ix]! * radius;
    POLY_CLIP_A[ix + 1] = cy + UNIT_DISK_10[ix + 1]! * radius;
  }
  fillPolyInScratchA(g, fastWebGL, clipBounds, 10);
}

/**
 * Transforms a convex quad in muzzle-local `(forward, lateral)` coordinates into world space
 * and submits it through the shared zero-GC clipping pipeline. When `activeQuadPadPx > 0`,
 * expands each edge strictly outward by `activeQuadPadPx` (clamped miter <= 2.5x) for Pass-1 backing.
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
  if (activeQuadPadPx > 0) {
    const pad = activeQuadPadPx;
    PAD_X_SCRATCH[0] = f0;
    PAD_Y_SCRATCH[0] = l0;
    PAD_X_SCRATCH[1] = f1;
    PAD_Y_SCRATCH[1] = l1;
    PAD_X_SCRATCH[2] = f2;
    PAD_Y_SCRATCH[2] = l2;
    PAD_X_SCRATCH[3] = f3;
    PAD_Y_SCRATCH[3] = l3;
    const area2 =
      (f1 - f0) * (l2 - l0) -
      (l1 - l0) * (f2 - f0) +
      (f2 - f0) * (l3 - l0) -
      (l2 - l0) * (f3 - f0);
    if (!(Math.abs(area2) > 1e-6)) {
      return;
    }
    const orient = area2 > 0 ? 1 : -1;
    for (let i = 0; i < 4; i += 1) {
      const j = (i + 1) & 3;
      const dx = PAD_X_SCRATCH[j]! - PAD_X_SCRATCH[i]!;
      const dy = PAD_Y_SCRATCH[j]! - PAD_Y_SCRATCH[i]!;
      const len = Math.hypot(dx, dy);
      if (len > 1e-9) {
        PAD_NX_SCRATCH[i] = (orient * dy) / len;
        PAD_NY_SCRATCH[i] = (-orient * dx) / len;
      } else {
        PAD_NX_SCRATCH[i] = 0;
        PAD_NY_SCRATCH[i] = 0;
      }
    }
    for (let i = 0; i < 4; i += 1) {
      const p = (i + 3) & 3;
      const nxP = PAD_NX_SCRATCH[p]!;
      const nyP = PAD_NY_SCRATCH[p]!;
      const nxN = PAD_NX_SCRATCH[i]!;
      const nyN = PAD_NY_SCRATCH[i]!;
      const bx = nxP + nxN;
      const by = nyP + nyN;
      const denom = 1 + nxP * nxN + nyP * nyN;
      let ox: number;
      let oy: number;
      if (denom > 1e-4) {
        ox = (pad * bx) / denom;
        oy = (pad * by) / denom;
        const mLen = Math.hypot(ox, oy);
        const maxMiter = pad * 2.5;
        if (mLen > maxMiter) {
          const scale = maxMiter / mLen;
          ox *= scale;
          oy *= scale;
        }
      } else {
        const bLen = Math.hypot(bx, by);
        if (bLen > 1e-6) {
          ox = (pad * 2.5 * bx) / bLen;
          oy = (pad * 2.5 * by) / bLen;
        } else {
          ox = pad * nxN;
          oy = pad * nyN;
        }
      }
      PAD_X_SCRATCH[i] = PAD_X_SCRATCH[i]! + ox;
      PAD_Y_SCRATCH[i] = PAD_Y_SCRATCH[i]! + oy;
    }
    fillQuad(
      g,
      fastWebGL,
      clipBounds,
      mx + cos * PAD_X_SCRATCH[0]! + perpX * PAD_Y_SCRATCH[0]!,
      my + sin * PAD_X_SCRATCH[0]! + perpY * PAD_Y_SCRATCH[0]!,
      mx + cos * PAD_X_SCRATCH[1]! + perpX * PAD_Y_SCRATCH[1]!,
      my + sin * PAD_X_SCRATCH[1]! + perpY * PAD_Y_SCRATCH[1]!,
      mx + cos * PAD_X_SCRATCH[2]! + perpX * PAD_Y_SCRATCH[2]!,
      my + sin * PAD_X_SCRATCH[2]! + perpY * PAD_Y_SCRATCH[2]!,
      mx + cos * PAD_X_SCRATCH[3]! + perpX * PAD_Y_SCRATCH[3]!,
      my + sin * PAD_X_SCRATCH[3]! + perpY * PAD_Y_SCRATCH[3]!,
    );
    return;
  }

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
 * Submits a smooth convex 8-vertex kite in muzzle-local `(forward, lateral)` coordinates
 * (exact 6 WebGL triangles, 1 convex polygon on 2D path-fill, zero self-overlap).
 */
function fillLocalOctagonKite(
  g: WeaponMuzzleGraphicsLike,
  fastWebGL: boolean,
  clipBounds: WeaponMuzzleClipBounds | undefined,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  tailF: number,
  shoulderF: number,
  tipF: number,
  centerL: number,
  halfW: number,
): void {
  const fA = tailF + (shoulderF - tailF) * 0.45;
  const fB = shoulderF + (tipF - shoulderF) * 0.45;
  const wA = halfW * 0.68;
  const wB = halfW * 0.62;

  POLY_CLIP_A[0] = mx + cos * tailF + perpX * centerL;
  POLY_CLIP_A[1] = my + sin * tailF + perpY * centerL;
  POLY_CLIP_A[2] = mx + cos * fA + perpX * (centerL + wA);
  POLY_CLIP_A[3] = my + sin * fA + perpY * (centerL + wA);
  POLY_CLIP_A[4] = mx + cos * shoulderF + perpX * (centerL + halfW);
  POLY_CLIP_A[5] = my + sin * shoulderF + perpY * (centerL + halfW);
  POLY_CLIP_A[6] = mx + cos * fB + perpX * (centerL + wB);
  POLY_CLIP_A[7] = my + sin * fB + perpY * (centerL + wB);
  POLY_CLIP_A[8] = mx + cos * tipF + perpX * centerL;
  POLY_CLIP_A[9] = my + sin * tipF + perpY * centerL;
  POLY_CLIP_A[10] = mx + cos * fB + perpX * (centerL - wB);
  POLY_CLIP_A[11] = my + sin * fB + perpY * (centerL - wB);
  POLY_CLIP_A[12] = mx + cos * shoulderF + perpX * (centerL - halfW);
  POLY_CLIP_A[13] = my + sin * shoulderF + perpY * (centerL - halfW);
  POLY_CLIP_A[14] = mx + cos * fA + perpX * (centerL - wA);
  POLY_CLIP_A[15] = my + sin * fA + perpY * (centerL - wA);

  fillPolyInScratchA(g, fastWebGL, clipBounds, 8);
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
      fillLocalOctagonKite(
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
        0.2 * tip,
        0.76 * tip,
        0,
        0.26 * side,
      );
      return;
    }

    case 'rapid_stream': {
      const off = seqSign * 0.06 * side;
      fillLocalOctagonKite(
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
        0.16 * tip,
        0.44 * tip,
        off,
        0.13 * side,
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
      fillLocalOctagonKite(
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
        0.24 * tip,
        0.96 * tip,
        0,
        0.15 * side,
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
  accessibility?:
    | (Pick<AccessibilitySettings, 'flashEnabled' | 'flashIntensity'> & {
        readonly reducedMotion?: boolean | undefined;
      })
    | null,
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
  let straddlesClip = false;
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
    straddlesClip =
      mx - maxExtent < validatedClip.minX ||
      mx + maxExtent > validatedClip.maxX ||
      my - maxExtent < validatedClip.minY ||
      my + maxExtent > validatedClip.maxY;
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

  if (bright) {
    // [R75-F3 + R83-F1 + R121-6] Smooth 0%..100% ramp across backing (0.88->0.90), outer plume,
    // geometry scale (0.84->1.00), and luminous core (0->0.96) with zero 0%->1% cliff and zero
    // 101-step float/8-bit inversions on Redline (4 macro steps preserving exact 0%/25%/50%/75%/100%).
    const qRedlineFlash =
      flashT <= 0 ? 0 : flashT >= 1 ? 1 : Math.round(flashT * 4) / 4;
    const muzzleMonoT = inRedline
      ? qRedlineFlash
      : resolveMuzzleMonotonicAlphaT(
          WEAPON_MUZZLE_EMBER_NORMAL_HEX,
          WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
          flashT,
        );
    const modeScale =
      FLASH_OFF_STEADY_GEOM_SCALE + (1 - FLASH_OFF_STEADY_GEOM_SCALE) * flashT;

    // Grazing-clip guard: when flash straddles clipBounds, probe unpadded foreground (Pass 2 / Pass 3)
    // before emitting Pass-1 +2px 0x0d1015 dark backing so grazing edges emit 0 orphan backing triangles.
    if (straddlesClip) {
      const probeGfx = fastWebGL ? WEAPON_MUZZLE_PROBE_WEBGL_GFX : WEAPON_MUZZLE_PROBE_PATH2D_GFX;
      weaponMuzzleProbeHit = false;
      beginLazyPassStyle(WEAPON_MUZZLE_EMBER_NORMAL_HEX, 1, 0);
      drawWeaponOuterGeometry(
        probeGfx,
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
        modeScale,
        seqSign,
      );
      if (!weaponMuzzleProbeHit && flashT > 0 && 0.96 * flashT * fade > 0) {
        beginLazyPassStyle(WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX, 1, 0);
        drawWeaponCoreGeometry(
          probeGfx,
          fastWebGL,
          validatedClip,
          delivery,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          baseTip * modeScale,
          baseSide * modeScale,
          seqSign,
        );
      }
      if (!weaponMuzzleProbeHit) {
        return;
      }
    }

    // Pass 1: +2px 0x0d1015 dark contrast backing (0.88 @ 0% -> 0.90 @ 100%, WCAG >= 3.05:1 over #bc8025 & #181c23..#333845)
    const backAlpha = (0.88 + 0.02 * muzzleMonoT) * fade;
    if (backAlpha > 0) {
      beginLazyPassStyle(WEAPON_MUZZLE_BACKING_HEX, backAlpha, 2);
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
        modeScale,
        seqSign,
      );
    }

    // Pass 2: Monotonic outer flame plume (0xd99226@0.76 -> 0xf59e0b@0.96 normal; 0xe87a38@0.82 -> 0xff8c3a@0.96 Redline)
    const outerColor = inRedline
      ? qRedlineFlash > 0
        ? lerpHexRgb(
            WEAPON_MUZZLE_EMBER_REDLINE_HEX,
            WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX,
            qRedlineFlash,
          )
        : WEAPON_MUZZLE_EMBER_REDLINE_HEX
      : flashT > 0
        ? lerpHexMonotonic(
            WEAPON_MUZZLE_EMBER_NORMAL_HEX,
            WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
            flashT,
          )
        : WEAPON_MUZZLE_EMBER_NORMAL_HEX;
    const outerAlpha = (inRedline ? 0.82 + 0.14 * qRedlineFlash : 0.76 + 0.2 * muzzleMonoT) * fade;
    if (outerAlpha > 0) {
      beginLazyPassStyle(outerColor, outerAlpha, 0);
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
        modeScale,
        seqSign,
      );
    }

    // Pass 3: Luminous white / Redline-gold inner core scaling continuously from 0 -> 0.96 * fade
    if (flashT > 0) {
      const coreColor = inRedline
        ? WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX
        : WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX;
      const coreAlpha = 0.96 * flashT * fade;
      if (coreAlpha > 0) {
        beginLazyPassStyle(coreColor, coreAlpha, 0);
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
          baseTip * modeScale,
          baseSide * modeScale,
          seqSign,
        );
      }
    }
    return;
  }

  // [R74-F4] 340ms cooldown-throttled rapid repeat (!bright): unbacked 10-gon ember disk <= 0.14
  const emberColor = inRedline
    ? WEAPON_MUZZLE_EMBER_REDLINE_HEX
    : WEAPON_MUZZLE_EMBER_NORMAL_HEX;
  const throttledAlpha = WEAPON_MUZZLE_THROTTLED_MAX_ALPHA * fade;
  if (throttledAlpha > 0) {
    const emberRadius = (4 * fade + 2) * rlScale;
    beginLazyPassStyle(emberColor, throttledAlpha, 0);
    fillWorldDisk10(g, fastWebGL, validatedClip, mx + cos * 5, my + sin * 5, emberRadius);
  }
}
