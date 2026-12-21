/**
 * Pure, zero-GC, framework-light knockback displacement afterimages & hit-recoil module.
 * Zero engine/DOM/nondeterministic imports, zero strokePath calls on WebGL or Canvas2D,
 * 100% clipped to clipBounds, WCAG 1.4.11 (>= 3.0:1 vs #25282f) and strictly monotonic luminance.
 */

import {
  DEFAULT_ACCESSIBILITY,
  clamp,
  clamp01,
  lerp,
  sanitizeCooldownDtMs,
  type AccessibilitySettings,
} from './config';
import type { AshlingVisualGraphicsLike } from './ashlingVisuals';
import { tryFillConvexPolyFanFastBatch } from './fastGraphicsBatch';
import type { GraphicsLike, TurretClipBounds } from './turretVisuals';

// ---------------------------------------------------------------------------
// Part 1 Constants & Types: KnockbackAfterimagePool
// ---------------------------------------------------------------------------

/** Reference asphalt tone used for WCAG 1.4.11 contrast verification. */
export const KNOCKBACK_ASPHALT_HEX = 0x25282f;
export const MAX_KNOCKBACK_AFTERIMAGES = 32;
export const MIN_KNOCKBACK_AFTERIMAGE_PX = 5;
export const MIN_BOSS_KNOCKBACK_AFTERIMAGE_PX = 8;
export const KNOCKBACK_AFTERIMAGE_MIN_LIFE_MS = 160;
export const KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS = 250;
/** WCAG 2.1 SC 2.3.1 bright-flash refractory interval (>= 340ms => <= 2.94 Hz < 3 Hz). */
export const KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS = 340;
/** WCAG 2.1 SC 2.3.1 alpha ceiling on 340ms-throttled (!bright) slots (keeps 1..32 stacked |ΔL| < 0.09 over dark & #FFFDF7). */
export const KNOCKBACK_THROTTLED_ALPHA_SCALE = 0.1;
/** High-contrast dark contour backing behind bright knockback afterimages & skid streaks (WCAG 1.4.11 >= 3.0:1). */
export const KNOCKBACK_BACKING_HEX = 0x0d1015;
const MAX_SAFE_KNOCKBACK_COORD_ABS = 1e6;
const MAX_SAFE_KNOCKBACK_BOUNDS_ABS = 1e6;
const MAX_SAFE_KNOCKBACK_RADIUS = 1e4;
const MAX_SAFE_CLIP_VERTEX_ABS = 2e6;
/** 12-step rounded macro-quantization (`q(1%)=0`, `q(5%)=1/12>0`) guaranteeing 0% < 5% and 0 float & 0 8-bit inversions across all built-in/custom rims & fade levels. */
const KNOCKBACK_FLASH_MACRO_STEPS = 12;

function isPoisonedOrExpiredSlot(elapsedMs: number, lifeMs: number): boolean {
  return (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    !Number.isFinite(lifeMs) ||
    lifeMs <= 0 ||
    elapsedMs >= lifeMs
  );
}

export const KNOCKBACK_NORMAL_RIM_STEADY_HEX = 0x94a3b8;
export const KNOCKBACK_NORMAL_RIM_FLASH_HEX = 0xe2e8f0;
export const KNOCKBACK_CRIT_RIM_STEADY_HEX = 0xd99226;
export const KNOCKBACK_CRIT_RIM_FLASH_HEX = 0xfde047;
export const KNOCKBACK_REDLINE_RIM_STEADY_HEX = 0xe08a38;
export const KNOCKBACK_REDLINE_RIM_FLASH_HEX = 0xfb9648;
export const KNOCKBACK_FILL_DEFAULT_HEX = 0x1e2430;
export const KNOCKBACK_SKID_NORMAL_STEADY_HEX = 0x9aa4b2;
export const KNOCKBACK_SKID_NORMAL_FLASH_HEX = 0xdbeafe;
export const KNOCKBACK_SKID_EMBER_STEADY_HEX = 0xd99224;
export const KNOCKBACK_SKID_EMBER_FLASH_HEX = 0xfbc43c;

export interface KnockbackAfterimageParams {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly radius: number;
  readonly isBoss?: boolean | undefined;
  readonly isCrit?: boolean | undefined;
  readonly isRedline?: boolean | undefined;
  readonly rimHex?: number | undefined;
  readonly fillHex?: number | undefined;
  /** Optional simulation tick for coalescing simultaneous AoE knockbacks into one WCAG bright-flash burst. */
  readonly tick?: number | undefined;
  /** Optional explicit override (`false` forces steady non-flashing palette). */
  readonly bright?: boolean | undefined;
}

export interface KnockbackAfterimageSnapshot {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly radius: number;
  readonly ghostCount: number;
  readonly isBoss: boolean;
  readonly isCrit: boolean;
  readonly isRedline: boolean;
  readonly bright: boolean;
  readonly elapsedMs: number;
  readonly lifeMs: number;
}

interface MutableKnockbackSlot {
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  dirX: number;
  dirY: number;
  dist: number;
  radius: number;
  ghostCount: number;
  isBoss: boolean;
  isCrit: boolean;
  isRedline: boolean;
  bright: boolean;
  seq: number;
  rimSteadyHex: number;
  rimFlashHex: number;
  skidSteadyHex: number;
  skidFlashHex: number;
  fillHex: number;
  elapsedMs: number;
  lifeMs: number;
}

// ---------------------------------------------------------------------------
// Part 2 Constants & Types: HitRecoilController
// ---------------------------------------------------------------------------

export const MAX_HIT_RECOIL_ENTRIES = 96;
export const MAX_HIT_RECOIL_PX = 5.5;
export const MAX_BOSS_HIT_RECOIL_PX = 3.2;
export const HIT_RECOIL_NORMAL_MS = 95;
export const HIT_RECOIL_CRIT_MS = 120;

export interface HitRecoilOffset {
  readonly active: boolean;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly squashX: number;
  readonly squashY: number;
}

export interface MutableHitRecoilOffset {
  active: boolean;
  offsetX: number;
  offsetY: number;
  squashX: number;
  squashY: number;
}

// ---------------------------------------------------------------------------
// Pre-allocated Scratch Buffers & Static Lookup Tables (Zero-GC)
// ---------------------------------------------------------------------------

const GHOST_FRACS_2 = new Float64Array([0.0, 0.45]);
const GHOST_SCALES_2 = new Float64Array([0.84, 0.94]);
const GHOST_TAPERS_2 = new Float64Array([0.82, 1.0]);

const GHOST_FRACS_3 = new Float64Array([0.0, 0.34, 0.66]);
const GHOST_SCALES_3 = new Float64Array([0.84, 0.89, 0.94]);
const GHOST_TAPERS_3 = new Float64Array([0.82, 0.91, 1.0]);

const BACKING_BASE_ALPHA = 0.86;
const BACKING_GHOST_EXPAND_PX = 1.6;
const BACKING_SKID_EXPAND_PX = 1.2;

const RIM_BASE_ALPHA = 0.78;
const RIM_FLASH_ALPHA_BOOST = 0.14;
const FILL_BASE_ALPHA = 0.26;
const FILL_FLASH_ALPHA_BOOST = 0.1;
const SKID_BASE_ALPHA = 0.72;
const SKID_FLASH_ALPHA_BOOST = 0.14;
const RIM_SHELL_EXPAND_PX = 2.0;
const SKID_LATERAL_OFFSET_RATIO = 0.42;
const SKID_END_PATH_RATIO = 0.94;
const MIN_DRAW_FADE = 0.005;

const RECOIL_BASE_NORMAL_PX = 3.4;
const RECOIL_BASE_CRIT_PX = 5.4;
const RECOIL_BASE_NORMAL_SQUASH = 0.11;
const RECOIL_BASE_CRIT_SQUASH = 0.15;
const RECOIL_BOSS_NORMAL_PX = 2.2;
const RECOIL_BOSS_CRIT_PX = 3.2;
const RECOIL_BOSS_NORMAL_SQUASH = 0.04;
const RECOIL_BOSS_CRIT_SQUASH = 0.058;
const RECOIL_SQUASH_X_RATIO = 0.75;
const RECOIL_HASH_TABLE_SIZE = 256;
const RECOIL_HASH_TABLE_MASK = RECOIL_HASH_TABLE_SIZE - 1;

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

// ---------------------------------------------------------------------------
// Internal Pure Color, Bounds & Drawing Helpers
// ---------------------------------------------------------------------------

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

function quantizeFlashStep(t: number, steps: number): number {
  if (!Number.isFinite(t) || t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  return steps > 0 ? Math.round(t * steps) / steps : t;
}

function srgbChannelToLinear(c8: number): number {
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
  const lr1 = srgbChannelToLinear(r1);
  const lg1 = srgbChannelToLinear(g1);
  const lb1 = srgbChannelToLinear(b1);
  const lr2 = srgbChannelToLinear(r2);
  const lg2 = srgbChannelToLinear(g2);
  const lb2 = srgbChannelToLinear(b2);
  const l1 = 0.2126 * lr1 + 0.7152 * lg1 + 0.0722 * lb1;
  const l2 = 0.2126 * lr2 + 0.7152 * lg2 + 0.0722 * lb2;
  if (l2 <= l1) {
    return lerpColorHex(a, b, k);
  }
  const lTarget = l1 + (l2 - l1) * k;
  const rCap = r2 > r1 ? 0.2126 * (lr2 - lr1) : 0;
  const gCap = g2 > g1 ? 0.7152 * (lg2 - lg1) : 0;
  if (rCap >= gCap && r2 > r1) {
    const g = Math.round(lerp(g1, g2, k));
    const bl = Math.round(lerp(b1, b2, k));
    const needR =
      (lTarget - 0.7152 * srgbChannelToLinear(g) - 0.0722 * srgbChannelToLinear(bl)) / 0.2126;
    const r = clamp(linearToSrgbByte(needR), r1, r2);
    return ((r << 16) | (g << 8) | bl) >>> 0;
  }
  if (g2 > g1) {
    const r = Math.round(lerp(r1, r2, k));
    const bl = Math.round(lerp(b1, b2, k));
    const needG =
      (lTarget - 0.2126 * srgbChannelToLinear(r) - 0.0722 * srgbChannelToLinear(bl)) / 0.7152;
    const g = clamp(linearToSrgbByte(needG), g1, g2);
    return ((r << 16) | (g << 8) | bl) >>> 0;
  }
  const r = Math.round(lerp(r1, r2, k));
  const g = Math.round(lerp(g1, g2, k));
  const needB =
    (lTarget - 0.2126 * srgbChannelToLinear(r) - 0.7152 * srgbChannelToLinear(g)) / 0.0722;
  const bl = clamp(linearToSrgbByte(needB), b1, b2);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function relativeLuminanceHex(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

const ASPHALT_LUM = relativeLuminanceHex(KNOCKBACK_ASPHALT_HEX);

function blendedContrastOverAsphalt(fgHex: number, alpha: number): number {
  const a = clamp01(alpha);
  const bgR = (KNOCKBACK_ASPHALT_HEX >>> 16) & 0xff;
  const bgG = (KNOCKBACK_ASPHALT_HEX >>> 8) & 0xff;
  const bgB = KNOCKBACK_ASPHALT_HEX & 0xff;
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + bgR * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + bgG * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + bgB * (1 - a));
  const blended = ((r << 16) | (g << 8) | b) >>> 0;
  const lum = relativeLuminanceHex(blended);
  const lighter = lum > ASPHALT_LUM ? lum : ASPHALT_LUM;
  const darker = lum > ASPHALT_LUM ? ASPHALT_LUM : lum;
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureWcagSafeCustomRimSteady(customHex: number): number {
  const blended = lerpColorHex(KNOCKBACK_NORMAL_RIM_STEADY_HEX, customHex, 0.55);
  if (blendedContrastOverAsphalt(blended, RIM_BASE_ALPHA) >= 3.1) {
    return blended;
  }
  let lo = 0;
  let hi = 1;
  let resolved = KNOCKBACK_NORMAL_RIM_FLASH_HEX;
  for (let i = 0; i < 7; i += 1) {
    const mid = (lo + hi) * 0.5;
    const candidate = lerpColorHex(blended, KNOCKBACK_NORMAL_RIM_FLASH_HEX, mid);
    if (blendedContrastOverAsphalt(candidate, RIM_BASE_ALPHA) >= 3.1) {
      resolved = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return resolved;
}

function deriveMonotonicFlashFromSteady(steadyHex: number): number {
  const sr = (steadyHex >>> 16) & 0xff;
  const sg = (steadyHex >>> 8) & 0xff;
  const sb = steadyHex & 0xff;
  const fr = Math.max(sr, Math.round(lerp(sr, 0xf8, 0.65)));
  const fg = Math.max(sg, Math.round(lerp(sg, 0xfa, 0.65)));
  const fb = Math.max(sb, Math.round(lerp(sb, 0xfc, 0.65)));
  return ((fr << 16) | (fg << 8) | fb) >>> 0;
}

function sanitizeColorHex(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0 || value > 0xffffff) {
    return undefined;
  }
  return Math.trunc(value) >>> 0;
}

function resolveEffectiveFlash(
  accessibility: AccessibilitySettings | null | undefined,
): number {
  if (
    !accessibility ||
    typeof accessibility !== 'object' ||
    accessibility.flashEnabled !== true ||
    accessibility.reducedMotion === true ||
    !Number.isFinite(accessibility.flashIntensity) ||
    accessibility.flashIntensity <= 0 ||
    accessibility.flashIntensity > MAX_SAFE_KNOCKBACK_COORD_ABS
  ) {
    return 0;
  }
  return clamp01(accessibility.flashIntensity);
}

function isValidClipBounds(
  bounds: TurretClipBounds | null | undefined,
): bounds is TurretClipBounds {
  return (
    bounds !== null &&
    bounds !== undefined &&
    typeof bounds === 'object' &&
    Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.minY) &&
    Number.isFinite(bounds.maxY) &&
    Math.abs(bounds.minX) <= MAX_SAFE_KNOCKBACK_BOUNDS_ABS &&
    Math.abs(bounds.maxX) <= MAX_SAFE_KNOCKBACK_BOUNDS_ABS &&
    Math.abs(bounds.minY) <= MAX_SAFE_KNOCKBACK_BOUNDS_ABS &&
    Math.abs(bounds.maxY) <= MAX_SAFE_KNOCKBACK_BOUNDS_ABS &&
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

function fillClippedQuad(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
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
  CLIP_BUF_A[6] = x3;
  CLIP_BUF_A[7] = y3;
  fillClippedScratchPoly(g, fastWebGL, 4, minX, maxX, minY, maxY);
}

function isQuadVisibleInClip(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (
    !isSafeClipVertexCoord(x0) ||
    !isSafeClipVertexCoord(y0) ||
    !isSafeClipVertexCoord(x1) ||
    !isSafeClipVertexCoord(y1) ||
    !isSafeClipVertexCoord(x2) ||
    !isSafeClipVertexCoord(y2) ||
    !isSafeClipVertexCoord(x3) ||
    !isSafeClipVertexCoord(y3)
  ) {
    return false;
  }
  if (
    (x0 <= minX && x1 <= minX && x2 <= minX && x3 <= minX) ||
    (x0 >= maxX && x1 >= maxX && x2 >= maxX && x3 >= maxX) ||
    (y0 <= minY && y1 <= minY && y2 <= minY && y3 <= minY) ||
    (y0 >= maxY && y1 >= maxY && y2 >= maxY && y3 >= maxY)
  ) {
    return false;
  }
  if (
    x0 >= minX &&
    x0 <= maxX &&
    y0 >= minY &&
    y0 <= maxY &&
    x1 >= minX &&
    x1 <= maxX &&
    y1 >= minY &&
    y1 <= maxY &&
    x2 >= minX &&
    x2 <= maxX &&
    y2 >= minY &&
    y2 <= maxY &&
    x3 >= minX &&
    x3 <= maxX &&
    y3 >= minY &&
    y3 <= maxY
  ) {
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

function isGhostHullVisibleInClip(
  cx: number,
  cy: number,
  r: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 1e-3) {
    return false;
  }
  const rxRear = 0.72 * r;
  const ryRear = 0.82 * r;
  const rxMid = 0.94 * r;
  const ryMid = 0.14 * r;
  const v0x = cx - rxRear;
  const v0y = cy - ryRear;
  const v1x = cx + rxRear;
  const v1y = cy - ryRear;
  const v2x = cx + rxMid;
  const v2y = cy + ryMid;
  const v3x = cx;
  const v3y = cy + 1.08 * r;
  const v4x = cx - rxMid;
  const v4y = cy + ryMid;
  if (
    !isSafeClipVertexCoord(v0x) ||
    !isSafeClipVertexCoord(v0y) ||
    !isSafeClipVertexCoord(v1x) ||
    !isSafeClipVertexCoord(v1y) ||
    !isSafeClipVertexCoord(v2x) ||
    !isSafeClipVertexCoord(v2y) ||
    !isSafeClipVertexCoord(v3x) ||
    !isSafeClipVertexCoord(v3y) ||
    !isSafeClipVertexCoord(v4x) ||
    !isSafeClipVertexCoord(v4y)
  ) {
    return false;
  }
  if (v2x <= minX || v4x >= maxX || v3y <= minY || v0y >= maxY) {
    return false;
  }
  if (v4x >= minX && v2x <= maxX && v0y >= minY && v3y <= maxY) {
    return true;
  }
  CLIP_BUF_A[0] = v0x;
  CLIP_BUF_A[1] = v0y;
  CLIP_BUF_A[2] = v1x;
  CLIP_BUF_A[3] = v1y;
  CLIP_BUF_A[4] = v2x;
  CLIP_BUF_A[5] = v2y;
  CLIP_BUF_A[6] = v3x;
  CLIP_BUF_A[7] = v3y;
  CLIP_BUF_A[8] = v4x;
  CLIP_BUF_A[9] = v4y;
  let count = clipPolyHalfPlane(CLIP_BUF_A, 5, CLIP_BUF_B, 0, minX);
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

function drawGhostHullFan(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  cx: number,
  cy: number,
  r: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  // 5-vertex forward-pointing convex wedge hull:
  // v0: rear-left (-0.72r, -0.82r)
  // v1: rear-right (+0.72r, -0.82r)
  // v2: mid-right (+0.94r, +0.14r)
  // v3: nose (0, +1.08r)
  // v4: mid-left (-0.94r, +0.14r)
  const rxRear = 0.72 * r;
  const ryRear = 0.82 * r;
  const rxMid = 0.94 * r;
  const ryMid = 0.14 * r;
  const v0x = cx - rxRear;
  const v0y = cy - ryRear;
  const v1x = cx + rxRear;
  const v1y = cy - ryRear;
  const v2x = cx + rxMid;
  const v2y = cy + ryMid;
  const v3x = cx;
  const v3y = cy + 1.08 * r;
  const v4x = cx - rxMid;
  const v4y = cy + ryMid;

  if (
    fastWebGL &&
    r > 1e-3 &&
    v4x >= minX &&
    v2x <= maxX &&
    v0y >= minY &&
    v3y <= maxY &&
    isSafeClipVertexCoord(v4x) &&
    isSafeClipVertexCoord(v2x) &&
    isSafeClipVertexCoord(v0y) &&
    isSafeClipVertexCoord(v3y)
  ) {
    CLIP_BUF_A[0] = v0x;
    CLIP_BUF_A[1] = v0y;
    CLIP_BUF_A[2] = v1x;
    CLIP_BUF_A[3] = v1y;
    CLIP_BUF_A[4] = v2x;
    CLIP_BUF_A[5] = v2y;
    CLIP_BUF_A[6] = v3x;
    CLIP_BUF_A[7] = v3y;
    CLIP_BUF_A[8] = v4x;
    CLIP_BUF_A[9] = v4y;
    if (!activePassStyleApplied) {
      g.fillStyle(activePassColor, activePassAlpha);
      activePassStyleApplied = true;
    }
    if (tryFillConvexPolyFanFastBatch(g, CLIP_BUF_A, 5)) {
      return;
    }
  }

  fillClippedTri(g, fastWebGL, v0x, v0y, v1x, v1y, v2x, v2y, minX, maxX, minY, maxY);
  fillClippedTri(g, fastWebGL, v0x, v0y, v2x, v2y, v3x, v3y, minX, maxX, minY, maxY);
  fillClippedTri(g, fastWebGL, v0x, v0y, v3x, v3y, v4x, v4y, minX, maxX, minY, maxY);
}

// ---------------------------------------------------------------------------
// Part 1: KnockbackAfterimagePool
// ---------------------------------------------------------------------------

export class KnockbackAfterimagePool {
  private readonly slots: MutableKnockbackSlot[];
  private count = 0;
  private nextSeq = 1;
  private brightCooldownMs = 0;
  private brightBurstTick = -1;
  private brightBurstState = false;

  constructor() {
    this.slots = new Array<MutableKnockbackSlot>(MAX_KNOCKBACK_AFTERIMAGES);
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
      this.slots[i] = {
        active: false,
        fromX: 0,
        fromY: 0,
        toX: 0,
        toY: 0,
        dirX: 0,
        dirY: -1,
        dist: 0,
        radius: 0,
        ghostCount: 2,
        isBoss: false,
        isCrit: false,
        isRedline: false,
        bright: true,
        seq: 0,
        rimSteadyHex: KNOCKBACK_NORMAL_RIM_STEADY_HEX,
        rimFlashHex: KNOCKBACK_NORMAL_RIM_FLASH_HEX,
        skidSteadyHex: KNOCKBACK_SKID_NORMAL_STEADY_HEX,
        skidFlashHex: KNOCKBACK_SKID_NORMAL_FLASH_HEX,
        fillHex: KNOCKBACK_FILL_DEFAULT_HEX,
        elapsedMs: 0,
        lifeMs: KNOCKBACK_AFTERIMAGE_MIN_LIFE_MS,
      };
    }
  }

  private acquireBrightState(
    tick: number | undefined,
    explicitBright: boolean | undefined,
  ): boolean {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS
    ) {
      this.brightCooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
      this.brightBurstTick = -1;
      this.brightBurstState = false;
    } else if (this.brightCooldownMs === 0) {
      this.brightCooldownMs = 0;
    }
    if (explicitBright !== undefined && explicitBright !== true) {
      return false;
    }
    if (tick !== undefined && Number.isFinite(tick)) {
      const safeTick = Math.trunc(tick);
      if (safeTick >= 0 && safeTick === this.brightBurstTick && this.brightCooldownMs > 0) {
        return this.brightBurstState;
      }
      if (this.brightCooldownMs <= 0) {
        this.brightCooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
        this.brightBurstTick = safeTick;
        this.brightBurstState = true;
        return true;
      }
      this.brightBurstTick = safeTick;
      this.brightBurstState = false;
      return false;
    }
    if (this.brightCooldownMs <= 0) {
      this.brightCooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
      this.brightBurstTick = -1;
      this.brightBurstState = false;
      return true;
    }
    return false;
  }

  public recordKnockback(params: KnockbackAfterimageParams): boolean {
    if (
      !params ||
      typeof params !== 'object' ||
      !Number.isFinite(params.fromX) ||
      !Number.isFinite(params.fromY) ||
      !Number.isFinite(params.toX) ||
      !Number.isFinite(params.toY) ||
      !Number.isFinite(params.radius) ||
      params.radius <= 0 ||
      params.radius > MAX_SAFE_KNOCKBACK_RADIUS ||
      Math.abs(params.fromX) > MAX_SAFE_KNOCKBACK_COORD_ABS ||
      Math.abs(params.fromY) > MAX_SAFE_KNOCKBACK_COORD_ABS ||
      Math.abs(params.toX) > MAX_SAFE_KNOCKBACK_COORD_ABS ||
      Math.abs(params.toY) > MAX_SAFE_KNOCKBACK_COORD_ABS
    ) {
      return false;
    }

    const dx = params.toX - params.fromX;
    const dy = params.toY - params.fromY;
    const dist = Math.hypot(dx, dy);
    const pad = params.radius * 1.12 + 3.0;
    const isBoss = params.isBoss === true;
    const minDist = isBoss ? MIN_BOSS_KNOCKBACK_AFTERIMAGE_PX : MIN_KNOCKBACK_AFTERIMAGE_PX;

    // Require finite geometry bounds and genuine upward highway knockback (toward smaller Y)
    // so extreme overflows or normal downward marching never trigger.
    if (
      !Number.isFinite(dist) ||
      !Number.isFinite(pad) ||
      !Number.isFinite(params.fromX - pad) ||
      !Number.isFinite(params.fromX + pad) ||
      !Number.isFinite(params.toX - pad) ||
      !Number.isFinite(params.toX + pad) ||
      !Number.isFinite(params.fromY - pad) ||
      !Number.isFinite(params.fromY + pad) ||
      !Number.isFinite(params.toY - pad) ||
      !Number.isFinite(params.toY + pad) ||
      dist < minDist ||
      params.fromY - params.toY < minDist * 0.5
    ) {
      return false;
    }

    let slotIndex = -1;
    let bestProgress = -1;
    let bestIsBoss = true;
    let bestSeq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
      const candidate = this.slots[i]!;
      if (!candidate.active || isPoisonedOrExpiredSlot(candidate.elapsedMs, candidate.lifeMs)) {
        slotIndex = i;
        break;
      }
      const progress = candidate.elapsedMs / candidate.lifeMs;
      if (
        progress > bestProgress + 1e-6 ||
        (Math.abs(progress - bestProgress) <= 1e-6 &&
          ((!candidate.isBoss && bestIsBoss) ||
            (candidate.isBoss === bestIsBoss && candidate.seq < bestSeq)))
      ) {
        slotIndex = i;
        bestProgress = progress;
        bestIsBoss = candidate.isBoss;
        bestSeq = candidate.seq;
      }
    }
    if (slotIndex === -1) {
      slotIndex = 0;
    }

    const slot = this.slots[slotIndex]!;
    const reusingInactive = !slot.active;
    const isCrit = params.isCrit === true;
    const isRedline = params.isRedline === true;
    const bright = this.acquireBrightState(params.tick, params.bright);
    const ghostCount = dist >= 26 || isBoss ? 3 : 2;
    const lifeMs = clamp(
      160 + dist * 1.4 + (isCrit ? 22 : 0) + (isBoss ? 25 : 0),
      KNOCKBACK_AFTERIMAGE_MIN_LIFE_MS,
      KNOCKBACK_AFTERIMAGE_MAX_LIFE_MS,
    );

    let rimSteadyHex = KNOCKBACK_NORMAL_RIM_STEADY_HEX;
    let rimFlashHex = KNOCKBACK_NORMAL_RIM_FLASH_HEX;
    const sanitizedRim = sanitizeColorHex(params.rimHex);
    if (isCrit) {
      rimSteadyHex = KNOCKBACK_CRIT_RIM_STEADY_HEX;
      rimFlashHex = KNOCKBACK_CRIT_RIM_FLASH_HEX;
    } else if (isRedline) {
      rimSteadyHex = KNOCKBACK_REDLINE_RIM_STEADY_HEX;
      rimFlashHex = KNOCKBACK_REDLINE_RIM_FLASH_HEX;
    } else if (sanitizedRim !== undefined) {
      rimSteadyHex = ensureWcagSafeCustomRimSteady(sanitizedRim);
      rimFlashHex = deriveMonotonicFlashFromSteady(rimSteadyHex);
    }

    const useEmberSkid = isCrit || isRedline;
    const skidSteadyHex = useEmberSkid
      ? KNOCKBACK_SKID_EMBER_STEADY_HEX
      : KNOCKBACK_SKID_NORMAL_STEADY_HEX;
    const skidFlashHex = useEmberSkid
      ? KNOCKBACK_SKID_EMBER_FLASH_HEX
      : KNOCKBACK_SKID_NORMAL_FLASH_HEX;

    const sanitizedFill = sanitizeColorHex(params.fillHex);
    const fillHex = sanitizedFill !== undefined ? sanitizedFill : KNOCKBACK_FILL_DEFAULT_HEX;

    slot.active = true;
    slot.fromX = params.fromX;
    slot.fromY = params.fromY;
    slot.toX = params.toX;
    slot.toY = params.toY;
    slot.dirX = dx / dist;
    slot.dirY = dy / dist;
    slot.dist = dist;
    slot.radius = params.radius;
    slot.ghostCount = ghostCount;
    slot.isBoss = isBoss;
    slot.isCrit = isCrit;
    slot.isRedline = isRedline;
    slot.bright = bright;
    slot.seq = this.nextSeq;
    this.nextSeq += 1;
    slot.rimSteadyHex = rimSteadyHex;
    slot.rimFlashHex = rimFlashHex;
    slot.skidSteadyHex = skidSteadyHex;
    slot.skidFlashHex = skidFlashHex;
    slot.fillHex = fillHex;
    slot.elapsedMs = 0;
    slot.lifeMs = lifeMs;

    if (reusingInactive && this.count < MAX_KNOCKBACK_AFTERIMAGES) {
      this.count += 1;
    }
    return true;
  }

  /**
   * Advances only the WCAG 2.1 SC 2.3.1 bright-flash refractory timer using wall-clock dtMs,
   * so cooldown keeps draining even during hitstop freeze or when zero slots are active.
   */
  public tickBrightCooldown(dtMs: number): void {
    const dt = sanitizeCooldownDtMs(dtMs);
    if (!Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs < 0) {
      this.brightCooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
      this.brightBurstTick = -1;
      this.brightBurstState = false;
      return;
    }
    let clamped = this.brightCooldownMs;
    if (clamped > KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS) {
      clamped = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
      this.brightBurstTick = -1;
      this.brightBurstState = false;
    }
    if (dt > 0) {
      this.brightBurstTick = -1;
      this.brightBurstState = false;
    }
    if (dt <= 0 || clamped <= 0) {
      this.brightCooldownMs = clamped === 0 ? 0 : clamped;
      return;
    }
    const next = clamped - dt;
    this.brightCooldownMs = next <= 0 ? 0 : next;
  }

  /**
   * Cross-pool WCAG 2.1 SC 2.3.1 bright-flash interlock:
   * raises the refractory cooldown up to `KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS` (340ms) when a peer
   * pool opens a bright burst and clears same-tick burst reuse so combined flashes stay <= 2.94 Hz.
   */
  public notifyExternalBrightBurst(cooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS): void {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS
    ) {
      this.brightCooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
      this.brightBurstTick = -1;
      this.brightBurstState = false;
    } else if (this.brightCooldownMs === 0) {
      this.brightCooldownMs = 0;
    }
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const clamped = Math.min(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS, cooldownMs);
    if (clamped > this.brightCooldownMs) {
      this.brightCooldownMs = clamped;
    }
    this.brightBurstTick = -1;
    this.brightBurstState = false;
  }

  public update(dtMs: number, tickCooldown = true): void {
    const dt = sanitizeCooldownDtMs(dtMs);
    if (tickCooldown === true) {
      if (!Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs < 0) {
        this.brightCooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
        this.brightBurstTick = -1;
        this.brightBurstState = false;
      } else {
        let clamped = this.brightCooldownMs;
        if (clamped > KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS) {
          clamped = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
          this.brightBurstTick = -1;
          this.brightBurstState = false;
        }
        if (dt > 0) {
          this.brightBurstTick = -1;
          this.brightBurstState = false;
          if (clamped > 0) {
            const next = clamped - dt;
            this.brightCooldownMs = next <= 0 ? 0 : next;
          } else {
            this.brightCooldownMs = 0;
          }
        } else {
          this.brightCooldownMs = clamped === 0 ? 0 : clamped;
        }
      }
    } else if (dt > 0) {
      this.brightBurstTick = -1;
      this.brightBurstState = false;
    }
    if (this.count === 0) {
      return;
    }
    let live = 0;
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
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
        slot.lifeMs = KNOCKBACK_AFTERIMAGE_MIN_LIFE_MS;
        continue;
      }
      slot.elapsedMs = nextElapsed;
      live += 1;
    }
    this.count = live;
  }

  public render(
    g: AshlingVisualGraphicsLike,
    clipBounds: TurretClipBounds,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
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
    if (!fastWebGL && !isCanvas2DPathGraphics(g)) {
      return;
    }
    const globalFlashT = resolveEffectiveFlash(accessibility);
    const qFlashT = quantizeFlashStep(globalFlashT, KNOCKBACK_FLASH_MACRO_STEPS);
    const reducedMotion =
      accessibility !== null &&
      accessibility !== undefined &&
      typeof accessibility === 'object' &&
      accessibility.reducedMotion === true;

    let throttledCount = 0;
    let hasBrightSlot = false;
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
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
    const throttledNormAlpha = KNOCKBACK_THROTTLED_ALPHA_SCALE / Math.max(1, throttledCount);

    // Pool-level Pass-1: ALL bright-slot 0x0d1015@0.86 dark contour backings strictly BEFORE ANY foreground (darkAfterBright === 0).
    // Throttled (!bright) slots emit 0 dark backing.
    if (hasBrightSlot) {
      for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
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
        const rimPeakAlpha = RIM_BASE_ALPHA + RIM_FLASH_ALPHA_BOOST * qFlashT;
        const skidPeakAlpha = SKID_BASE_ALPHA + SKID_FLASH_ALPHA_BOOST * qFlashT;
        const skidAlpha = fade * skidPeakAlpha;
        const maxGhostRimAlpha = fade * rimPeakAlpha;
        if (
          backingAlpha <= MIN_DRAW_FADE ||
          (maxGhostRimAlpha <= MIN_DRAW_FADE && skidAlpha <= MIN_DRAW_FADE)
        ) {
          continue;
        }

        const pad = slot.radius * 1.12 + 3.0 + BACKING_GHOST_EXPAND_PX;
        const sMinX = (slot.fromX < slot.toX ? slot.fromX : slot.toX) - pad;
        const sMaxX = (slot.fromX > slot.toX ? slot.fromX : slot.toX) + pad;
        const sMinY = (slot.fromY < slot.toY ? slot.fromY : slot.toY) - pad;
        const sMaxY = (slot.fromY > slot.toY ? slot.fromY : slot.toY) + pad;
        if (sMaxX <= minX || sMinX >= maxX || sMaxY <= minY || sMinY >= maxY) {
          continue;
        }

        beginLazyPassStyle(KNOCKBACK_BACKING_HEX, backingAlpha);

        if (skidAlpha > MIN_DRAW_FADE) {
          const ux = slot.dirX;
          const uy = slot.dirY;
          const px = -uy;
          const py = ux;
          const lat = slot.radius * SKID_LATERAL_OFFSET_RATIO;
          const endSpan = slot.dist * SKID_END_PATH_RATIO;
          const fgStartHalfW = clamp(slot.radius * 0.13, Math.min(1.1, slot.radius * 0.25), 2.8);
          const fgEndHalfW = fgStartHalfW * 0.38;
          const startHalfW = fgStartHalfW + BACKING_SKID_EXPAND_PX;
          const endHalfW = startHalfW * 0.48;
          const skidEndX = slot.fromX + ux * endSpan;
          const skidEndY = slot.fromY + uy * endSpan;
          const skidPadX = (lat + fgStartHalfW) * Math.abs(px);
          const skidPadY = (lat + fgStartHalfW) * Math.abs(py);
          const skidMinX = (slot.fromX < skidEndX ? slot.fromX : skidEndX) - skidPadX;
          const skidMaxX = (slot.fromX > skidEndX ? slot.fromX : skidEndX) + skidPadX;
          const skidMinY = (slot.fromY < skidEndY ? slot.fromY : skidEndY) - skidPadY;
          const skidMaxY = (slot.fromY > skidEndY ? slot.fromY : skidEndY) + skidPadY;

          if (skidMaxX > minX && skidMinX < maxX && skidMaxY > minY && skidMinY < maxY) {
            for (let side = -1; side <= 1; side += 2) {
              const offsetX = px * (side * lat);
              const offsetY = py * (side * lat);
              const fgSx = slot.fromX + offsetX;
              const fgSy = slot.fromY + offsetY;
              const fgEx = fgSx + ux * endSpan;
              const fgEy = fgSy + uy * endSpan;
              const fgSwx = px * fgStartHalfW;
              const fgSwy = py * fgStartHalfW;
              const fgEwx = px * fgEndHalfW;
              const fgEwy = py * fgEndHalfW;
              if (
                !isQuadVisibleInClip(
                  fgSx - fgSwx,
                  fgSy - fgSwy,
                  fgSx + fgSwx,
                  fgSy + fgSwy,
                  fgEx + fgEwx,
                  fgEy + fgEwy,
                  fgEx - fgEwx,
                  fgEy - fgEwy,
                  minX,
                  maxX,
                  minY,
                  maxY,
                )
              ) {
                continue;
              }
              const sx = fgSx - ux * BACKING_SKID_EXPAND_PX;
              const sy = fgSy - uy * BACKING_SKID_EXPAND_PX;
              const ex = fgEx + ux * BACKING_SKID_EXPAND_PX;
              const ey = fgEy + uy * BACKING_SKID_EXPAND_PX;
              const swx = px * startHalfW;
              const swy = py * startHalfW;
              const ewx = px * endHalfW;
              const ewy = py * endHalfW;
              fillClippedQuad(
                g,
                fastWebGL,
                sx - swx,
                sy - swy,
                sx + swx,
                sy + swy,
                ex + ewx,
                ey + ewy,
                ex - ewx,
                ey - ewy,
                minX,
                maxX,
                minY,
                maxY,
              );
            }
          }
        }

        if (maxGhostRimAlpha > MIN_DRAW_FADE) {
          const ghostCount = slot.ghostCount === 3 ? 3 : 2;
          const fracs = ghostCount === 3 ? GHOST_FRACS_3 : GHOST_FRACS_2;
          const scales = ghostCount === 3 ? GHOST_SCALES_3 : GHOST_SCALES_2;
          const tapers = ghostCount === 3 ? GHOST_TAPERS_3 : GHOST_TAPERS_2;
          const startK = reducedMotion ? ghostCount - 1 : 0;
          for (let k = startK; k < ghostCount; k += 1) {
            if (maxGhostRimAlpha * tapers[k]! <= MIN_DRAW_FADE) {
              continue;
            }
            const frac = fracs[k]!;
            const scale = scales[k]!;
            const gx = lerp(slot.fromX, slot.toX, frac);
            const gy = lerp(slot.fromY, slot.toY, frac);
            const fgOuterR = slot.radius * scale + RIM_SHELL_EXPAND_PX;
            if (!isGhostHullVisibleInClip(gx, gy, fgOuterR, minX, maxX, minY, maxY)) {
              continue;
            }
            const backR = fgOuterR + BACKING_GHOST_EXPAND_PX;
            drawGhostHullFan(g, fastWebGL, gx, gy, backR, minX, maxX, minY, maxY);
          }
        }
      }
    }

    // Pool-level Pass-2: ALL bright foregrounds + !bright unbacked single-layer throttled silhouettes.
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active || isPoisonedOrExpiredSlot(slot.elapsedMs, slot.lifeMs)) {
        continue;
      }

      const progress = clamp01(slot.lifeMs > 0 ? slot.elapsedMs / slot.lifeMs : 1);
      const remain = 1 - progress;
      if (remain <= 0) {
        continue;
      }

      const skidFade = remain * Math.sqrt(remain);
      const ghostFade = skidFade;

      // Conservative whole-slot AABB early reject before any fillStyle/geometry work.
      const pad = slot.radius * 1.12 + 3.0;
      const sMinX = (slot.fromX < slot.toX ? slot.fromX : slot.toX) - pad;
      const sMaxX = (slot.fromX > slot.toX ? slot.fromX : slot.toX) + pad;
      const sMinY = (slot.fromY < slot.toY ? slot.fromY : slot.toY) - pad;
      const sMaxY = (slot.fromY > slot.toY ? slot.fromY : slot.toY) + pad;
      if (sMaxX <= minX || sMinX >= maxX || sMaxY <= minY || sMinY >= maxY) {
        continue;
      }

      if (!slot.bright) {
        // Throttled repeat (!bright): zero dark backing, zero twin skids, single leading rim silhouette scaled by 1/K.
        const throttledAlpha = ghostFade * throttledNormAlpha;
        if (ghostFade > MIN_DRAW_FADE && throttledAlpha > 0.001) {
          const ghostCount = slot.ghostCount === 3 ? 3 : 2;
          const fracs = ghostCount === 3 ? GHOST_FRACS_3 : GHOST_FRACS_2;
          const scales = ghostCount === 3 ? GHOST_SCALES_3 : GHOST_SCALES_2;
          const k = ghostCount - 1;
          const gx = lerp(slot.fromX, slot.toX, fracs[k]!);
          const gy = lerp(slot.fromY, slot.toY, fracs[k]!);
          const outerR = slot.radius * scales[k]! + RIM_SHELL_EXPAND_PX;
          if (
            gx + 0.94 * outerR > minX &&
            gx - 0.94 * outerR < maxX &&
            gy + 1.08 * outerR > minY &&
            gy - 0.82 * outerR < maxY
          ) {
            beginLazyPassStyle(slot.rimSteadyHex, throttledAlpha);
            drawGhostHullFan(g, fastWebGL, gx, gy, outerR, minX, maxX, minY, maxY);
          }
        }
        continue;
      }

      const slotFlashT = qFlashT;
      const rimPeakAlpha = RIM_BASE_ALPHA + RIM_FLASH_ALPHA_BOOST * slotFlashT;
      const fillPeakAlpha = FILL_BASE_ALPHA + FILL_FLASH_ALPHA_BOOST * slotFlashT;
      const skidPeakAlpha = SKID_BASE_ALPHA + SKID_FLASH_ALPHA_BOOST * slotFlashT;
      const skidAlpha = skidFade * skidPeakAlpha;
      const maxGhostRimAlpha = ghostFade * rimPeakAlpha;
      if (maxGhostRimAlpha <= MIN_DRAW_FADE && skidAlpha <= MIN_DRAW_FADE) {
        continue;
      }

      // 1. Twin narrow tapered asphalt friction skid streaks along knockback vector.
      if (skidAlpha > MIN_DRAW_FADE) {
        const ux = slot.dirX;
        const uy = slot.dirY;
        const px = -uy;
        const py = ux;
        const lat = slot.radius * SKID_LATERAL_OFFSET_RATIO;
        const endSpan = slot.dist * SKID_END_PATH_RATIO;
        const startHalfW = clamp(slot.radius * 0.13, Math.min(1.1, slot.radius * 0.25), 2.8);
        const endHalfW = startHalfW * 0.38;
        const skidEndX = slot.fromX + ux * endSpan;
        const skidEndY = slot.fromY + uy * endSpan;
        const skidPadX = (lat + startHalfW) * Math.abs(px);
        const skidPadY = (lat + startHalfW) * Math.abs(py);
        const skidMinX = (slot.fromX < skidEndX ? slot.fromX : skidEndX) - skidPadX;
        const skidMaxX = (slot.fromX > skidEndX ? slot.fromX : skidEndX) + skidPadX;
        const skidMinY = (slot.fromY < skidEndY ? slot.fromY : skidEndY) - skidPadY;
        const skidMaxY = (slot.fromY > skidEndY ? slot.fromY : skidEndY) + skidPadY;

        if (skidMaxX > minX && skidMinX < maxX && skidMaxY > minY && skidMinY < maxY) {
          const skidColor =
            slotFlashT > 0
              ? lerpHexRgbMonotonic(slot.skidSteadyHex, slot.skidFlashHex, slotFlashT)
              : slot.skidSteadyHex;

          beginLazyPassStyle(skidColor, skidAlpha);

          for (let side = -1; side <= 1; side += 2) {
            const offsetX = px * (side * lat);
            const offsetY = py * (side * lat);
            const sx = slot.fromX + offsetX;
            const sy = slot.fromY + offsetY;
            const ex = sx + ux * endSpan;
            const ey = sy + uy * endSpan;

            const swx = px * startHalfW;
            const swy = py * startHalfW;
            const ewx = px * endHalfW;
            const ewy = py * endHalfW;

            fillClippedQuad(
              g,
              fastWebGL,
              sx - swx,
              sy - swy,
              sx + swx,
              sy + swy,
              ex + ewx,
              ey + ewy,
              ex - ewx,
              ey - ewy,
              minX,
              maxX,
              minY,
              maxY,
            );
          }
        }
      }

      // 2. Trailing directional chevron/wedge afterimage silhouettes (oldest -> leading; single leading under reducedMotion).
      if (maxGhostRimAlpha > MIN_DRAW_FADE) {
        const rimColor =
          slotFlashT > 0
            ? lerpHexRgbMonotonic(slot.rimSteadyHex, slot.rimFlashHex, slotFlashT)
            : slot.rimSteadyHex;
        const ghostCount = slot.ghostCount === 3 ? 3 : 2;
        const fracs = ghostCount === 3 ? GHOST_FRACS_3 : GHOST_FRACS_2;
        const scales = ghostCount === 3 ? GHOST_SCALES_3 : GHOST_SCALES_2;
        const tapers = ghostCount === 3 ? GHOST_TAPERS_3 : GHOST_TAPERS_2;
        const startK = reducedMotion ? ghostCount - 1 : 0;

        for (let k = startK; k < ghostCount; k += 1) {
          const frac = fracs[k]!;
          const scale = scales[k]!;
          const rankTaper = tapers[k]!;
          const gx = lerp(slot.fromX, slot.toX, frac);
          const gy = lerp(slot.fromY, slot.toY, frac);
          const innerR = slot.radius * scale;
          const outerR = innerR + RIM_SHELL_EXPAND_PX;
          if (
            gx + 0.94 * outerR <= minX ||
            gx - 0.94 * outerR >= maxX ||
            gy + 1.08 * outerR <= minY ||
            gy - 0.82 * outerR >= maxY
          ) {
            continue;
          }
          const rimAlpha = ghostFade * rankTaper * rimPeakAlpha;
          const fillAlpha = ghostFade * rankTaper * fillPeakAlpha;

          if (rimAlpha > MIN_DRAW_FADE) {
            beginLazyPassStyle(rimColor, rimAlpha);
            drawGhostHullFan(g, fastWebGL, gx, gy, outerR, minX, maxX, minY, maxY);
          }
          if (
            fillAlpha > MIN_DRAW_FADE &&
            gx + 0.94 * innerR > minX &&
            gx - 0.94 * innerR < maxX &&
            gy + 1.08 * innerR > minY &&
            gy - 0.82 * innerR < maxY
          ) {
            beginLazyPassStyle(slot.fillHex, fillAlpha);
            drawGhostHullFan(g, fastWebGL, gx, gy, innerR, minX, maxX, minY, maxY);
          }
        }
      }
    }
  }

  public reset(preserveBrightCooldown = false): void {
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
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
        this.brightCooldownMs > KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS
      ) {
        this.brightCooldownMs = KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
      } else if (this.brightCooldownMs === 0) {
        this.brightCooldownMs = 0;
      }
    } else {
      this.brightCooldownMs = 0;
    }
    this.brightBurstTick = -1;
    this.brightBurstState = false;
  }

  public clear(): void {
    this.reset(false);
  }

  public get activeCount(): number {
    return this.count;
  }

  public get brightCooldownRemainingMs(): number {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS
    ) {
      return KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS;
    }
    return this.brightCooldownMs === 0 ? 0 : this.brightCooldownMs;
  }

  public getActiveSnapshots(): readonly KnockbackAfterimageSnapshot[] {
    const snapshots: KnockbackAfterimageSnapshot[] = [];
    for (let i = 0; i < MAX_KNOCKBACK_AFTERIMAGES; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active || isPoisonedOrExpiredSlot(slot.elapsedMs, slot.lifeMs)) {
        continue;
      }
      snapshots.push({
        fromX: slot.fromX,
        fromY: slot.fromY,
        toX: slot.toX,
        toY: slot.toY,
        radius: slot.radius,
        ghostCount: slot.ghostCount,
        isBoss: slot.isBoss,
        isCrit: slot.isCrit,
        isRedline: slot.isRedline,
        bright: slot.bright,
        elapsedMs: slot.elapsedMs,
        lifeMs: slot.lifeMs,
      });
    }
    return snapshots;
  }
}

// ---------------------------------------------------------------------------
// Part 2: HitRecoilController
// ---------------------------------------------------------------------------

export function createHitRecoilOffsetScratch(): MutableHitRecoilOffset {
  return {
    active: false,
    offsetX: 0,
    offsetY: 0,
    squashX: 1,
    squashY: 1,
  };
}

export class HitRecoilController {
  private readonly ids = new Int32Array(MAX_HIT_RECOIL_ENTRIES);
  private readonly dirXs = new Float64Array(MAX_HIT_RECOIL_ENTRIES);
  private readonly dirYs = new Float64Array(MAX_HIT_RECOIL_ENTRIES);
  private readonly peakPxs = new Float64Array(MAX_HIT_RECOIL_ENTRIES);
  private readonly peakSquashes = new Float64Array(MAX_HIT_RECOIL_ENTRIES);
  private readonly elapsedMss = new Float64Array(MAX_HIT_RECOIL_ENTRIES);
  private readonly durationMss = new Float64Array(MAX_HIT_RECOIL_ENTRIES);
  // Fixed open-addressed hash table (load factor <= 96/256 = 0.375) with backward-shift delete:
  // strictly zero Map/Object heap allocations in 60Hz hot paths.
  private readonly tableSlot = new Int16Array(RECOIL_HASH_TABLE_SIZE);
  private count = 0;

  constructor() {
    this.tableSlot.fill(-1);
  }

  private hashKey(key: number): number {
    return (Math.imul(key, 2654435761) >>> 0) & RECOIL_HASH_TABLE_MASK;
  }

  private isValidTargetId(targetId: number): boolean {
    return (
      Number.isFinite(targetId) &&
      Math.trunc(targetId) === targetId &&
      targetId >= -2147483648 &&
      targetId <= 2147483647
    );
  }

  private findDenseIndex(key: number): number {
    if (this.count === 0) {
      return -1;
    }
    const table = this.tableSlot;
    const ids = this.ids;
    let bucket = this.hashKey(key);
    while (true) {
      const denseIdx = table[bucket]!;
      if (denseIdx === -1) {
        return -1;
      }
      if (ids[denseIdx] === key) {
        return denseIdx;
      }
      bucket = (bucket + 1) & RECOIL_HASH_TABLE_MASK;
    }
  }

  private insertTableIndex(key: number, denseIdx: number): void {
    const table = this.tableSlot;
    let bucket = this.hashKey(key);
    while (table[bucket]! !== -1) {
      bucket = (bucket + 1) & RECOIL_HASH_TABLE_MASK;
    }
    table[bucket] = denseIdx;
  }

  private updateTableIndex(key: number, newDenseIdx: number): void {
    const table = this.tableSlot;
    const ids = this.ids;
    let bucket = this.hashKey(key);
    while (true) {
      const denseIdx = table[bucket]!;
      if (denseIdx === -1) {
        return;
      }
      if (ids[denseIdx] === key) {
        table[bucket] = newDenseIdx;
        return;
      }
      bucket = (bucket + 1) & RECOIL_HASH_TABLE_MASK;
    }
  }

  private deleteTableKey(key: number): void {
    const table = this.tableSlot;
    const ids = this.ids;
    let bucket = this.hashKey(key);
    while (true) {
      const denseIdx = table[bucket]!;
      if (denseIdx === -1) {
        return;
      }
      if (ids[denseIdx] === key) {
        break;
      }
      bucket = (bucket + 1) & RECOIL_HASH_TABLE_MASK;
    }
    // Knuth Algorithm R backward-shift deletion: zero tombstones, zero rehashing.
    let hole = bucket;
    let cur = (hole + 1) & RECOIL_HASH_TABLE_MASK;
    while (true) {
      const denseIdx = table[cur]!;
      if (denseIdx === -1) {
        table[hole] = -1;
        return;
      }
      const home = this.hashKey(ids[denseIdx]!);
      const holeDist = (hole - home) & RECOIL_HASH_TABLE_MASK;
      const curDist = (cur - home) & RECOIL_HASH_TABLE_MASK;
      if (holeDist < curDist) {
        table[hole] = denseIdx;
        hole = cur;
      }
      cur = (cur + 1) & RECOIL_HASH_TABLE_MASK;
    }
  }

  private removeDenseAt(denseIdx: number): void {
    const removedKey = this.ids[denseIdx]!;
    this.deleteTableKey(removedKey);
    const lastIdx = this.count - 1;
    if (denseIdx !== lastIdx) {
      const movedKey = this.ids[lastIdx]!;
      this.ids[denseIdx] = movedKey;
      this.dirXs[denseIdx] = this.dirXs[lastIdx]!;
      this.dirYs[denseIdx] = this.dirYs[lastIdx]!;
      this.peakPxs[denseIdx] = this.peakPxs[lastIdx]!;
      this.peakSquashes[denseIdx] = this.peakSquashes[lastIdx]!;
      this.elapsedMss[denseIdx] = this.elapsedMss[lastIdx]!;
      this.durationMss[denseIdx] = this.durationMss[lastIdx]!;
      this.updateTableIndex(movedKey, denseIdx);
    }
    this.count = lastIdx;
  }

  public trigger(
    targetId: number,
    impactAngleRad: number,
    hardness: number,
    isCrit = false,
    isBoss = false,
  ): boolean {
    if (!this.isValidTargetId(targetId)) {
      return false;
    }
    const key = targetId | 0;

    let dirX: number;
    let dirY: number;
    if (
      Number.isFinite(impactAngleRad) &&
      Math.abs(impactAngleRad) <= MAX_SAFE_KNOCKBACK_COORD_ABS
    ) {
      const rawX = Math.cos(impactAngleRad);
      const rawY = Math.sin(impactAngleRad);
      dirX = Math.abs(rawX) < 1e-12 ? 0 : rawX;
      dirY = Math.abs(rawY) < 1e-12 ? 0 : rawY;
    } else {
      dirX = 0;
      dirY = -1;
    }
    const h = clamp01(
      Number.isFinite(hardness) && Math.abs(hardness) <= MAX_SAFE_KNOCKBACK_COORD_ABS
        ? hardness
        : 0,
    );
    const damp = clamp(1 - h * 0.72, 0.25, 1);

    const safeIsCrit = isCrit === true;
    const safeIsBoss = isBoss === true;
    const capPx = safeIsBoss ? MAX_BOSS_HIT_RECOIL_PX : MAX_HIT_RECOIL_PX;
    const basePx = safeIsBoss
      ? safeIsCrit
        ? RECOIL_BOSS_CRIT_PX
        : RECOIL_BOSS_NORMAL_PX
      : safeIsCrit
        ? RECOIL_BASE_CRIT_PX
        : RECOIL_BASE_NORMAL_PX;
    const newMag = Math.min(capPx, basePx * damp);

    const capSquash = safeIsBoss ? RECOIL_BOSS_CRIT_SQUASH : RECOIL_BASE_CRIT_SQUASH;
    const baseSquash = safeIsBoss
      ? safeIsCrit
        ? RECOIL_BOSS_CRIT_SQUASH
        : RECOIL_BOSS_NORMAL_SQUASH
      : safeIsCrit
        ? RECOIL_BASE_CRIT_SQUASH
        : RECOIL_BASE_NORMAL_SQUASH;
    const newSquash = Math.min(capSquash, baseSquash * damp);
    const newDurationMs = safeIsCrit ? HIT_RECOIL_CRIT_MS : HIT_RECOIL_NORMAL_MS;

    const existingIdx = this.findDenseIndex(key);
    if (existingIdx !== -1) {
      const prevDur = this.durationMss[existingIdx]!;
      const prevElapsed = this.elapsedMss[existingIdx]!;
      let remainingMag = 0;
      let remainingSquash = 0;
      let remainingMs = 0;
      if (!isPoisonedOrExpiredSlot(prevElapsed, prevDur)) {
        const prevT = clamp01(prevElapsed / prevDur);
        const prevInv = 1 - prevT;
        const prevEnv = prevInv * prevInv;
        const rawMag = this.peakPxs[existingIdx]! * prevEnv;
        const rawSquash = this.peakSquashes[existingIdx]! * prevEnv;
        remainingMag = Number.isFinite(rawMag) && rawMag > 0 ? rawMag : 0;
        remainingSquash = Number.isFinite(rawSquash) && rawSquash > 0 ? rawSquash : 0;
        remainingMs = Math.max(0, prevDur - prevElapsed);
      }

      this.dirXs[existingIdx] = dirX;
      this.dirYs[existingIdx] = dirY;
      this.peakPxs[existingIdx] = Math.min(capPx, Math.max(remainingMag, newMag));
      this.peakSquashes[existingIdx] = Math.min(capSquash, Math.max(remainingSquash, newSquash));
      this.elapsedMss[existingIdx] = 0;
      this.durationMss[existingIdx] = Math.max(remainingMs, newDurationMs);
      return true;
    }

    if (this.count >= MAX_HIT_RECOIL_ENTRIES) {
      let evictIdx = 0;
      let evictProgress = -1;
      for (let i = 0; i < this.count; i += 1) {
        const elapsed = this.elapsedMss[i]!;
        const dur = this.durationMss[i]!;
        if (isPoisonedOrExpiredSlot(elapsed, dur)) {
          evictIdx = i;
          break;
        }
        const progress = elapsed / dur;
        if (progress > evictProgress) {
          evictProgress = progress;
          evictIdx = i;
        }
      }
      this.removeDenseAt(evictIdx);
    }

    const idx = this.count;
    this.ids[idx] = key;
    this.dirXs[idx] = dirX;
    this.dirYs[idx] = dirY;
    this.peakPxs[idx] = newMag;
    this.peakSquashes[idx] = newSquash;
    this.elapsedMss[idx] = 0;
    this.durationMss[idx] = newDurationMs;
    this.count = idx + 1;
    this.insertTableIndex(key, idx);
    return true;
  }

  /**
   * Aligns an active downward-pointing recoil (e.g. returning-blade backswing hit)
   * upward when the same tick also delivered physical upward highway knockback.
   */
  public ensureUpwardDirection(targetId: number): void {
    if (!this.isValidTargetId(targetId)) {
      return;
    }
    const idx = this.findDenseIndex(targetId | 0);
    if (idx !== -1 && this.dirYs[idx]! > 0) {
      this.dirYs[idx] = -this.dirYs[idx]!;
    }
  }

  public update(dtMs: number): void {
    const dt = sanitizeCooldownDtMs(dtMs);
    if (this.count <= 0) {
      return;
    }
    for (let i = this.count - 1; i >= 0; i -= 1) {
      const prevElapsed = this.elapsedMss[i]!;
      const durationMs = this.durationMss[i]!;
      const nextElapsed = prevElapsed + dt;
      if (
        isPoisonedOrExpiredSlot(prevElapsed, durationMs) ||
        isPoisonedOrExpiredSlot(nextElapsed, durationMs)
      ) {
        this.removeDenseAt(i);
      } else {
        this.elapsedMss[i] = nextElapsed;
      }
    }
  }

  public sampleInto(targetId: number, out: MutableHitRecoilOffset): HitRecoilOffset {
    if (!this.isValidTargetId(targetId)) {
      out.active = false;
      out.offsetX = 0;
      out.offsetY = 0;
      out.squashX = 1;
      out.squashY = 1;
      return out;
    }

    const idx = this.findDenseIndex(targetId | 0);
    if (idx === -1) {
      out.active = false;
      out.offsetX = 0;
      out.offsetY = 0;
      out.squashX = 1;
      out.squashY = 1;
      return out;
    }

    const elapsed = this.elapsedMss[idx]!;
    const dur = this.durationMss[idx]!;
    if (isPoisonedOrExpiredSlot(elapsed, dur)) {
      out.active = false;
      out.offsetX = 0;
      out.offsetY = 0;
      out.squashX = 1;
      out.squashY = 1;
      return out;
    }

    const t = clamp01(elapsed / dur);
    const inv = 1 - t;
    const env = inv * inv;
    const mag = this.peakPxs[idx]! * env;
    const ox = this.dirXs[idx]! * mag;
    const oy = this.dirYs[idx]! * mag;
    const sq = this.peakSquashes[idx]! * env;

    out.active = true;
    out.offsetX = ox === 0 ? 0 : ox;
    out.offsetY = oy === 0 ? 0 : oy;
    out.squashY = 1 - sq;
    out.squashX = 1 + sq * RECOIL_SQUASH_X_RATIO;
    return out;
  }

  public clearTarget(targetId: number): void {
    if (!this.isValidTargetId(targetId)) {
      return;
    }
    const idx = this.findDenseIndex(targetId | 0);
    if (idx !== -1) {
      this.removeDenseAt(idx);
    }
  }

  public reset(): void {
    if (this.count > 0) {
      this.tableSlot.fill(-1);
      this.count = 0;
    }
  }

  public get activeCount(): number {
    return this.count;
  }
}
