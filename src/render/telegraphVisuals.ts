/**
 * Unified cross-enemy danger telegraph visual grammar & procedural renderer.
 *
 * Implements 3 distinct, instantly readable combat telegraph archetypes:
 * - `area_blast`: concentric contracting countdown ring + 8 radial hazard ticks (Volatile / Mortar / Boss AoE)
 * - `lane_charge`: clipped parallel corridor rails + end brackets + advancing downward V-chevrons (Charger / Ironspine / Rush)
 * - `ranged_drop`: chamfered octagon outer reticle + contracting inner diamond core + incoming directional indicator (Spitter / Heat-hex)
 *
 * Hard contracts:
 * - Pure TypeScript: ZERO Phaser / DOM imports.
 * - Zero per-frame heap allocations (preallocated trig tables, clip buffers, tone & fillStyle batch scratch).
 * - Strict Plan-A 2-Pass ordering: ALL `#0d1015` dark backing emits strictly BEFORE ANY bright foreground
 *   on both WebGL (`fillTriangle`, 0 `strokePath` calls) and Canvas2D filled-polygon fallback.
 * - WCAG 2.1 SC 1.4.11: >= 3.10:1 float & 8-bit contrast across `#0d1015`, `#25282f`, `#333845`, `#685434`,
 *   `#bc8025` hazard stripes, and 2x Bulwark/Warder aura stacks; channel-wise monotonic `steady <= flash`.
 * - WCAG 2.1 SC 2.3.1: pulse rate strictly < 2.0 Hz (`1.5 Hz`), 100% time-invariant when
 *   `flashVisible === false` OR `reducedMotion === true` OR `flashIntensity <= 0`.
 * - Fail-closed boundary hardening: non-finite values, `progress < 0` or `>= 1`, `radius <= 0`, `width <= 0`,
 *   inverted `clipBounds`, or `alpha <= 0` emit 0 draw calls, 0 `NaN` vertices, and 0 throws.
 */

import { lerpHexColor } from './bossDeathFx';
import { clamp01 } from './config';
import {
  applyFillStyleCached,
  createFillStyleBatchScratch,
  fillThickLineBatched,
  resetFillStyleBatch,
  type FillStyleBatchScratch,
} from './graphicsBatch';
import type { TurretClipBounds } from './turretVisuals';

export type TelegraphKind = 'area_blast' | 'lane_charge' | 'ranged_drop';
export type TelegraphUrgency = 'standard' | 'critical' | 'boss';
export type TelegraphPassMode = 'both' | 'backing' | 'foreground';
export type TelegraphClipBounds = TurretClipBounds;

/** Reference asphalt tone used for WCAG 1.4.11 contrast verification. */
export const TELEGRAPH_ASPHALT_HEX = 0x25282f;

/** Plan-A dark backing hex guaranteeing >= 6.23:1 backed CR over #bc8025 & 2x Bulwark/Warder auras. */
export const TELEGRAPH_BACKING_HEX = 0x0d1015;
export const TELEGRAPH_BACKING_BASE_ALPHA = 0.84;
/** Total stroke widening for dark backing (+2.4px => 1.2px dark halo on each side of bright ink). */
export const TELEGRAPH_BACKING_PAD_PX = 2.4;

/** Telegraph pulse frequency in Hz (strictly < 2.0 Hz per WCAG 2.1 SC 2.3.1). */
export const TELEGRAPH_PULSE_HZ = 1.5;

/** Default combat-highway clip rectangle aligned with ROAD_LEFT..ROAD_RIGHT & TOP_ENGAGE_Y..DEFENSE_LINE_Y+6. */
export const TELEGRAPH_DEFAULT_CLIP_BOUNDS: TelegraphClipBounds = Object.freeze({
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 826,
});

// ---------------------------------------------------------------------------
// WCAG 1.4.11 verified, channel-wise monotonic palettes (steady <= flash,
// standard <= critical <= boss within every kind).
// All 9 pairs clear >= 3.13:1 BARE over #0d1015/#25282f/#333845/#685434 and
// >= 6.23:1 BACKED over #bc8025 & 2x Bulwark/Warder aura (both float & 8-bit).
// ---------------------------------------------------------------------------

/** `area_blast` molten amber-gold ramps (Volatile / Mortar / Boss AoE). */
export const TELEGRAPH_AREA_STANDARD_STEADY_HEX = 0xf5b445;
export const TELEGRAPH_AREA_STANDARD_FLASH_HEX = 0xfde04a;
export const TELEGRAPH_AREA_CRITICAL_STEADY_HEX = 0xf8c254;
export const TELEGRAPH_AREA_CRITICAL_FLASH_HEX = 0xfee872;
export const TELEGRAPH_AREA_BOSS_STEADY_HEX = 0xffce6b;
export const TELEGRAPH_AREA_BOSS_FLASH_HEX = 0xfff099;

/** `lane_charge` rush coral-ember ramps (Charger / Ironspine / Rush corridor). */
export const TELEGRAPH_LANE_STANDARD_STEADY_HEX = 0xff9e70;
export const TELEGRAPH_LANE_STANDARD_FLASH_HEX = 0xffbe8c;
export const TELEGRAPH_LANE_CRITICAL_STEADY_HEX = 0xffa882;
export const TELEGRAPH_LANE_CRITICAL_FLASH_HEX = 0xffcaa6;
export const TELEGRAPH_LANE_BOSS_STEADY_HEX = 0xffb494;
export const TELEGRAPH_LANE_BOSS_FLASH_HEX = 0xffd6bc;

/** `ranged_drop` acid-chartreuse ramps (Spitter acid / Heat-hex targeted drop). */
export const TELEGRAPH_DROP_STANDARD_STEADY_HEX = 0xa6e246;
export const TELEGRAPH_DROP_STANDARD_FLASH_HEX = 0xd2f87a;
export const TELEGRAPH_DROP_CRITICAL_STEADY_HEX = 0xb8ea58;
export const TELEGRAPH_DROP_CRITICAL_FLASH_HEX = 0xe0fc90;
export const TELEGRAPH_DROP_BOSS_STEADY_HEX = 0xccf270;
export const TELEGRAPH_DROP_BOSS_FLASH_HEX = 0xeeffad;

export interface TelegraphPalettePair {
  readonly steadyHex: number;
  readonly flashHex: number;
  readonly baseFgAlpha: number;
}

export const TELEGRAPH_PALETTES: Readonly<
  Record<TelegraphKind, Readonly<Record<TelegraphUrgency, TelegraphPalettePair>>>
> = Object.freeze({
  area_blast: Object.freeze({
    standard: Object.freeze({
      steadyHex: TELEGRAPH_AREA_STANDARD_STEADY_HEX,
      flashHex: TELEGRAPH_AREA_STANDARD_FLASH_HEX,
      baseFgAlpha: 0.86,
    }),
    critical: Object.freeze({
      steadyHex: TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
      flashHex: TELEGRAPH_AREA_CRITICAL_FLASH_HEX,
      baseFgAlpha: 0.88,
    }),
    boss: Object.freeze({
      steadyHex: TELEGRAPH_AREA_BOSS_STEADY_HEX,
      flashHex: TELEGRAPH_AREA_BOSS_FLASH_HEX,
      baseFgAlpha: 0.9,
    }),
  }),
  lane_charge: Object.freeze({
    standard: Object.freeze({
      steadyHex: TELEGRAPH_LANE_STANDARD_STEADY_HEX,
      flashHex: TELEGRAPH_LANE_STANDARD_FLASH_HEX,
      baseFgAlpha: 0.88,
    }),
    critical: Object.freeze({
      steadyHex: TELEGRAPH_LANE_CRITICAL_STEADY_HEX,
      flashHex: TELEGRAPH_LANE_CRITICAL_FLASH_HEX,
      baseFgAlpha: 0.9,
    }),
    boss: Object.freeze({
      steadyHex: TELEGRAPH_LANE_BOSS_STEADY_HEX,
      flashHex: TELEGRAPH_LANE_BOSS_FLASH_HEX,
      baseFgAlpha: 0.92,
    }),
  }),
  ranged_drop: Object.freeze({
    standard: Object.freeze({
      steadyHex: TELEGRAPH_DROP_STANDARD_STEADY_HEX,
      flashHex: TELEGRAPH_DROP_STANDARD_FLASH_HEX,
      baseFgAlpha: 0.86,
    }),
    critical: Object.freeze({
      steadyHex: TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
      flashHex: TELEGRAPH_DROP_CRITICAL_FLASH_HEX,
      baseFgAlpha: 0.88,
    }),
    boss: Object.freeze({
      steadyHex: TELEGRAPH_DROP_BOSS_STEADY_HEX,
      flashHex: TELEGRAPH_DROP_BOSS_FLASH_HEX,
      baseFgAlpha: 0.9,
    }),
  }),
});

/**
 * Framework-agnostic graphics surface structurally compatible with Phaser Graphics,
 * WebGL `fillTriangle` fast paths, and Canvas2D filled-polygon fallbacks.
 */
export interface TelegraphGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle?(lineWidth: number, color: number, alpha?: number): unknown;
  fillRect?(x: number, y: number, width: number, height: number): unknown;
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
  strokePath?(): unknown;
}

export interface TelegraphTone {
  backingColor: number;
  backingAlpha: number;
  fgColor: number;
  fgAlpha: number;
  accentColor: number;
  accentAlpha: number;
  pulsePhase: number;
  effectiveFlash: number;
  urgencyWeight: number;
}

export interface TelegraphCueSpec {
  readonly kind: TelegraphKind;
  readonly x: number;
  readonly y: number;
  /** Normalized countdown progress in `[0, 1)`. Values `< 0`, `>= 1`, or non-finite fail-closed. */
  readonly progress: number;
  /** Blast or target radius in px (`> 0`, required for `area_blast` and `ranged_drop`). */
  readonly radius?: number | undefined;
  /** Corridor width in px (`> 0`, required for `lane_charge`). */
  readonly width?: number | undefined;
  /** Corridor length in px down-highway (`+Y`) (`> 0`, required for `lane_charge` unless `endY` is provided). */
  readonly length?: number | undefined;
  /** Optional corridor end Y coordinate for `lane_charge` when `length` is omitted (must satisfy `endY > y`). */
  readonly endY?: number | undefined;
  /** Optional direction angle (radians) from landing point toward incoming source for `ranged_drop` (default `-Math.PI / 2`). */
  readonly incomingAngleRad?: number | undefined;
  /** Escalation tier (`'standard' | 'critical' | 'boss'`, default `'standard'`). */
  readonly urgency?: TelegraphUrgency | undefined;
  /** Optional opacity multiplier in `(0, 1]` (default `1`). Values `<= 0` or non-finite fail-closed. */
  readonly alpha?: number | undefined;
}

export interface TelegraphDrawOptions {
  readonly clipBounds: TelegraphClipBounds;
  readonly flashVisible: boolean;
  readonly flashIntensity: number;
  readonly timeMs: number;
  readonly reducedMotion?: boolean | undefined;
  readonly passMode?: TelegraphPassMode | undefined;
  readonly batchScratch?: FillStyleBatchScratch | undefined;
}

const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;
const BACKING_HALF_PAD_PX = TELEGRAPH_BACKING_PAD_PX * 0.5;
const MIN_SEGMENT_LEN_PX = 1e-4;
const COS_PI_8 = Math.cos(Math.PI / 8);
const SIN_PI_8 = Math.sin(Math.PI / 8);
const INCOMING_BARB_SPREAD_RAD = (32 * Math.PI) / 180;
const INCOMING_BARB_COS = Math.cos(INCOMING_BARB_SPREAD_RAD);
const INCOMING_BARB_SIN = Math.sin(INCOMING_BARB_SPREAD_RAD);

// Preallocated unit-polygon tables (zero per-frame trig allocations)
function buildUnitPolyTable(sides: number, angleOffsetRad: number): Float64Array {
  const table = new Float64Array(sides * 2);
  const step = TWO_PI / sides;
  for (let i = 0; i < sides; i += 1) {
    const a = angleOffsetRad + i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

const UNIT_CIRCLE_16 = buildUnitPolyTable(16, 0);
const UNIT_CIRCLE_12 = buildUnitPolyTable(12, 0);
const UNIT_RADIAL_8 = buildUnitPolyTable(8, 0);
const UNIT_OCTAGON_8 = buildUnitPolyTable(8, Math.PI / 8);
const UNIT_DIAMOND_4 = buildUnitPolyTable(4, 0);

// Exact secant (1 / cos(pi / N)) factors for seamless mitered annular polygon rings
const SEC_16 = 1 / Math.cos(Math.PI / 16);
const SEC_12 = 1 / Math.cos(Math.PI / 12);
const SEC_8 = 1 / Math.cos(Math.PI / 8);
const SEC_4 = 1 / Math.cos(Math.PI / 4);

// Preallocated zero-GC Sutherland-Hodgman ping-pong clip buffers (max 8 verts for clipped quad -> 16 floats)
const TELEGRAPH_CLIP_BUF_A = new Float64Array(24);
const TELEGRAPH_CLIP_BUF_B = new Float64Array(24);

/**
 * Allocates a reusable zero-GC `TelegraphTone` scratch object for per-frame rendering.
 */
export function createTelegraphToneScratch(): TelegraphTone {
  return {
    backingColor: TELEGRAPH_BACKING_HEX,
    backingAlpha: 0,
    fgColor: TELEGRAPH_AREA_STANDARD_STEADY_HEX,
    fgAlpha: 0,
    accentColor: TELEGRAPH_AREA_STANDARD_STEADY_HEX,
    accentAlpha: 0,
    pulsePhase: 0,
    effectiveFlash: 0,
    urgencyWeight: 0,
  };
}

const INTERNAL_TONE_SCRATCH = createTelegraphToneScratch();
const INTERNAL_BATCH_SCRATCH = createFillStyleBatchScratch();

function resolveUrgency(urgency: TelegraphUrgency | undefined): TelegraphUrgency {
  if (urgency === 'critical' || urgency === 'boss') {
    return urgency;
  }
  return 'standard';
}

function resolveUrgencyWeight(urgency: TelegraphUrgency): number {
  if (urgency === 'boss') {
    return 1;
  }
  if (urgency === 'critical') {
    return 0.5;
  }
  return 0;
}

function resolvePalettePair(kind: TelegraphKind, urgency: TelegraphUrgency): TelegraphPalettePair | null {
  if (kind === 'area_blast') {
    return TELEGRAPH_PALETTES.area_blast[urgency];
  }
  if (kind === 'lane_charge') {
    return TELEGRAPH_PALETTES.lane_charge[urgency];
  }
  if (kind === 'ranged_drop') {
    return TELEGRAPH_PALETTES.ranged_drop[urgency];
  }
  return null;
}

/**
 * Resolves WCAG 1.4.11 compliant, channel-wise Flash-monotonic, time-invariant (when Flash is OFF or
 * `reducedMotion === true`) telegraph colors and alphas into a preallocated scratch object (zero GC).
 */
export function fillTelegraphTone(
  out: TelegraphTone,
  kind: TelegraphKind,
  urgency: TelegraphUrgency,
  progress: number,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
  alpha = 1,
): TelegraphTone {
  const safeUrgency = resolveUrgency(urgency);
  const pair = resolvePalettePair(kind, safeUrgency);
  const urgencyWeight = resolveUrgencyWeight(safeUrgency);

  out.backingColor = TELEGRAPH_BACKING_HEX;
  out.urgencyWeight = urgencyWeight;

  if (
    pair === null ||
    !Number.isFinite(progress) ||
    progress < 0 ||
    progress >= 1 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    out.backingAlpha = 0;
    out.fgColor = pair ? pair.steadyHex : TELEGRAPH_AREA_STANDARD_STEADY_HEX;
    out.fgAlpha = 0;
    out.accentColor = out.fgColor;
    out.accentAlpha = 0;
    out.pulsePhase = 0;
    out.effectiveFlash = 0;
    return out;
  }

  const p = progress;
  const alphaScale = alpha > 1 ? 1 : alpha;
  const clampedFlash =
    flashVisible && !reducedMotion && Number.isFinite(flashIntensity) && flashIntensity > 0
      ? clamp01(flashIntensity)
      : 0;
  const isFlashOn = clampedFlash > 0;

  let pulsePhase = 0;
  let effectiveFlash = 0;
  if (isFlashOn) {
    const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
    pulsePhase = 0.5 + 0.5 * Math.sin(safeTimeMs * 0.001 * TELEGRAPH_PULSE_HZ * TWO_PI);
    effectiveFlash = clampedFlash * (0.45 + 0.55 * pulsePhase);
  }

  const fgColor = isFlashOn ? lerpHexColor(pair.steadyHex, pair.flashHex, effectiveFlash) : pair.steadyHex;
  const backingAlpha = Math.min(0.94, TELEGRAPH_BACKING_BASE_ALPHA + 0.06 * p) * alphaScale;
  const fgAlpha =
    Math.min(0.98, pair.baseFgAlpha + (0.94 - pair.baseFgAlpha) * p + 0.04 * effectiveFlash) *
    alphaScale;

  out.backingAlpha = backingAlpha;
  out.fgColor = fgColor;
  out.fgAlpha = fgAlpha;
  out.accentColor = fgColor;
  out.accentAlpha = fgAlpha;
  out.pulsePhase = pulsePhase;
  out.effectiveFlash = effectiveFlash;
  return out;
}

// ---------------------------------------------------------------------------
// Zero-GC Clipped Convex Polygon / Annular Ring / Chevron / Tick Primitives
// ---------------------------------------------------------------------------

function clipPolyAgainstPlane(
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

function fillClippedConvexPolyFromBufA(
  g: TelegraphGraphicsLike,
  vertCount: number,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  hasFastTri: boolean,
): boolean {
  if (vertCount < 3 || !(alpha > 0)) {
    return false;
  }
  let pMinX = Number.POSITIVE_INFINITY;
  let pMaxX = Number.NEGATIVE_INFINITY;
  let pMinY = Number.POSITIVE_INFINITY;
  let pMaxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < vertCount; i += 1) {
    const vx = TELEGRAPH_CLIP_BUF_A[i * 2]!;
    const vy = TELEGRAPH_CLIP_BUF_A[i * 2 + 1]!;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
      return false;
    }
    if (vx < pMinX) pMinX = vx;
    if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    if (vy > pMaxY) pMaxY = vy;
  }
  if (pMaxX <= minX || pMinX >= maxX || pMaxY <= minY || pMinY >= maxY) {
    return false;
  }

  let src = TELEGRAPH_CLIP_BUF_A;
  let dst = TELEGRAPH_CLIP_BUF_B;
  let count = vertCount;

  if (pMinX < minX) {
    count = clipPolyAgainstPlane(src, count, dst, 0, minX);
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  if (count >= 3 && pMaxX > maxX) {
    count = clipPolyAgainstPlane(src, count, dst, 1, maxX);
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  if (count >= 3 && pMinY < minY) {
    count = clipPolyAgainstPlane(src, count, dst, 2, minY);
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  if (count >= 3 && pMaxY > maxY) {
    count = clipPolyAgainstPlane(src, count, dst, 3, maxY);
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  if (count < 3) {
    return false;
  }

  const vx0 = src[0]!;
  const vy0 = src[1]!;
  let maxAbsX = 0;
  let maxAbsY = 0;
  for (let i = 0; i < count; i += 1) {
    const vx = src[i * 2]!;
    const vy = src[i * 2 + 1]!;
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
      return false;
    }
    const avx = vx < 0 ? -vx : vx;
    const avy = vy < 0 ? -vy : vy;
    if (avx > maxAbsX) maxAbsX = avx;
    if (avy > maxAbsY) maxAbsY = avy;
  }
  let area2 = 0;
  if (maxAbsX > 1e100 || maxAbsY > 1e100) {
    const invScaleX = maxAbsX > 1e100 ? 1 / maxAbsX : 1;
    const invScaleY = maxAbsY > 1e100 ? 1 / maxAbsY : 1;
    const svx0 = vx0 * invScaleX;
    const svy0 = vy0 * invScaleY;
    for (let i = 1; i < count - 1; i += 1) {
      const ux = src[i * 2]! * invScaleX - svx0;
      const uy = src[i * 2 + 1]! * invScaleY - svy0;
      const wx = src[(i + 1) * 2]! * invScaleX - svx0;
      const wy = src[(i + 1) * 2 + 1]! * invScaleY - svy0;
      area2 += ux * wy - uy * wx;
    }
    if (!Number.isFinite(area2) || !(Math.abs(area2) > 1e-15)) {
      return false;
    }
  } else {
    for (let i = 1; i < count - 1; i += 1) {
      const ux = src[i * 2]! - vx0;
      const uy = src[i * 2 + 1]! - vy0;
      const wx = src[(i + 1) * 2]! - vx0;
      const wy = src[(i + 1) * 2 + 1]! - vy0;
      area2 += ux * wy - uy * wx;
    }
    if (!Number.isFinite(area2) || !(Math.abs(area2) > 1e-6)) {
      return false;
    }
  }

  applyFillStyleCached(g, color, alpha, scratch);
  if (hasFastTri) {
    for (let i = 1; i < count - 1; i += 1) {
      g.fillTriangle!(
        vx0,
        vy0,
        src[i * 2]!,
        src[i * 2 + 1]!,
        src[(i + 1) * 2]!,
        src[(i + 1) * 2 + 1]!,
      );
    }
    return true;
  }

  g.beginPath!();
  g.moveTo!(vx0, vy0);
  for (let i = 1; i < count; i += 1) {
    g.lineTo!(src[i * 2]!, src[i * 2 + 1]!);
  }
  g.closePath?.();
  g.fillPath!();
  return true;
}

function fillClippedQuadBatched(
  g: TelegraphGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  hasFastTri: boolean,
): boolean {
  TELEGRAPH_CLIP_BUF_A[0] = x0;
  TELEGRAPH_CLIP_BUF_A[1] = y0;
  TELEGRAPH_CLIP_BUF_A[2] = x1;
  TELEGRAPH_CLIP_BUF_A[3] = y1;
  TELEGRAPH_CLIP_BUF_A[4] = x2;
  TELEGRAPH_CLIP_BUF_A[5] = y2;
  TELEGRAPH_CLIP_BUF_A[6] = x3;
  TELEGRAPH_CLIP_BUF_A[7] = y3;
  return fillClippedConvexPolyFromBufA(g, 4, color, alpha, scratch, minX, maxX, minY, maxY, hasFastTri);
}

function fillClippedTriBatched(
  g: TelegraphGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  hasFastTri: boolean,
): boolean {
  TELEGRAPH_CLIP_BUF_A[0] = x0;
  TELEGRAPH_CLIP_BUF_A[1] = y0;
  TELEGRAPH_CLIP_BUF_A[2] = x1;
  TELEGRAPH_CLIP_BUF_A[3] = y1;
  TELEGRAPH_CLIP_BUF_A[4] = x2;
  TELEGRAPH_CLIP_BUF_A[5] = y2;
  return fillClippedConvexPolyFromBufA(g, 3, color, alpha, scratch, minX, maxX, minY, maxY, hasFastTri);
}

/**
 * Draws a seamless mitered annular polygon ring (zero corner notches, zero alpha-overlap hot-spots)
 * strictly clipped to `[minX, maxX] x [minY, maxY]`.
 */
function fillMiteredPolyRingBatched(
  g: TelegraphGraphicsLike,
  cx: number,
  cy: number,
  radius: number,
  lineWidth: number,
  unitTable: Float64Array,
  secFactor: number,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  hasFastTri: boolean,
): boolean {
  if (!(radius > 0) || !(lineWidth > 0)) {
    return false;
  }
  const halfMiter = lineWidth * 0.5 * secFactor;
  const rOut = radius + halfMiter;
  const rIn = radius - halfMiter;
  if (cx + rOut <= minX || cx - rOut >= maxX || cy + rOut <= minY || cy - rOut >= maxY) {
    return false;
  }

  const sides = unitTable.length >>> 1;
  let emitted = false;
  if (rIn <= 0.25) {
    // Collapsed solid polygon near arrival core (zero overlap)
    for (let i = 0; i < sides; i += 1) {
      const next = i + 1 < sides ? i + 1 : 0;
      const ux0 = unitTable[i * 2]!;
      const uy0 = unitTable[i * 2 + 1]!;
      const ux1 = unitTable[next * 2]!;
      const uy1 = unitTable[next * 2 + 1]!;
      if (
        fillClippedTriBatched(
          g,
          cx,
          cy,
          cx + ux0 * rOut,
          cy + uy0 * rOut,
          cx + ux1 * rOut,
          cy + uy1 * rOut,
          color,
          alpha,
          scratch,
          minX,
          maxX,
          minY,
          maxY,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    }
    return emitted;
  }

  for (let i = 0; i < sides; i += 1) {
    const next = i + 1 < sides ? i + 1 : 0;
    const ux0 = unitTable[i * 2]!;
    const uy0 = unitTable[i * 2 + 1]!;
    const ux1 = unitTable[next * 2]!;
    const uy1 = unitTable[next * 2 + 1]!;
    if (
      fillClippedQuadBatched(
        g,
        cx + ux0 * rOut,
        cy + uy0 * rOut,
        cx + ux1 * rOut,
        cy + uy1 * rOut,
        cx + ux1 * rIn,
        cy + uy1 * rIn,
        cx + ux0 * rIn,
        cy + uy0 * rIn,
        color,
        alpha,
        scratch,
        minX,
        maxX,
        minY,
        maxY,
        hasFastTri,
      )
    ) {
      emitted = true;
    }
  }
  return emitted;
}

/**
 * Draws a thick line segment optionally padded along both endpoints (for full 4-side dark backing framing).
 */
function fillPaddedSegmentBatched(
  g: TelegraphGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  endPadPx: number,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  clipBounds: TelegraphClipBounds,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || !(len > MIN_SEGMENT_LEN_PX)) {
    return false;
  }
  let sx0 = x0;
  let sy0 = y0;
  let sx1 = x1;
  let sy1 = y1;
  if (endPadPx > 0) {
    const ux = (dx / len) * endPadPx;
    const uy = (dy / len) * endPadPx;
    sx0 -= ux;
    sy0 -= uy;
    sx1 += ux;
    sy1 += uy;
  }
  return fillThickLineBatched(g, sx0, sy0, sx1, sy1, width, color, alpha, scratch, clipBounds);
}

/**
 * Draws a razor-sharp downward-pointing V-chevron (2 clipped quads sharing center seam, zero miter spike).
 */
function fillChevronBatched(
  g: TelegraphGraphicsLike,
  cx: number,
  wingY: number,
  tipY: number,
  halfW: number,
  thickness: number,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  hasFastTri: boolean,
): boolean {
  const dy = tipY - wingY;
  if (!(halfW > 0.5) || !(dy > 0.5) || !(thickness > 0)) {
    return false;
  }
  const wingLen = Math.hypot(halfW, dy);
  const vt = (thickness * 0.5 * wingLen) / halfW;
  const lx = cx - halfW;
  const rx = cx + halfW;
  const wTop = wingY - vt;
  const wBot = wingY + vt;
  const tTop = tipY - vt;
  const tBot = tipY + vt;

  let emitted = false;
  if (
    fillClippedQuadBatched(
      g,
      lx,
      wTop,
      cx,
      tTop,
      cx,
      tBot,
      lx,
      wBot,
      color,
      alpha,
      scratch,
      minX,
      maxX,
      minY,
      maxY,
      hasFastTri,
    )
  ) {
    emitted = true;
  }
  if (
    fillClippedQuadBatched(
      g,
      cx,
      tTop,
      rx,
      wTop,
      rx,
      wBot,
      cx,
      tBot,
      color,
      alpha,
      scratch,
      minX,
      maxX,
      minY,
      maxY,
      hasFastTri,
    )
  ) {
    emitted = true;
  }
  return emitted;
}

// ---------------------------------------------------------------------------
// Zero-GC O(1) Foreground Pre-Cull Guards (Zero Orphan Backing on Grazing Cues)
// ---------------------------------------------------------------------------

// Zero-GC exact foreground probe sinks (1:1 WebGL & Canvas2D clipping parity for straddling cues)
let telegraphProbeHit = false;
const TELEGRAPH_PROBE_BATCH_SCRATCH: FillStyleBatchScratch = createFillStyleBatchScratch();
const TELEGRAPH_PROBE_WEBGL_GFX: TelegraphGraphicsLike = {
  fillStyle() {},
  fillTriangle() {
    telegraphProbeHit = true;
  },
  beginPath() {},
  moveTo() {},
  lineTo() {},
  closePath() {},
  fillPath() {
    telegraphProbeHit = true;
  },
};
const TELEGRAPH_PROBE_CANVAS2D_GFX: TelegraphGraphicsLike = {
  fillStyle() {},
  beginPath() {},
  moveTo() {},
  lineTo() {},
  closePath() {},
  fillPath() {
    telegraphProbeHit = true;
  },
};

function canAreaBlastForegroundOverlap(
  cx: number,
  cy: number,
  radius: number,
  progress: number,
  urgencyWeight: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const outerFgW = 2.4 + 0.6 * urgencyWeight;
  const innerFgW = 2.0 + 0.5 * progress + 0.3 * urgencyWeight;
  const tickFgHalfW = (2.1 + 0.35 * urgencyWeight) * 0.5;
  const outerRingR = radius + outerFgW * 0.5 * SEC_16;
  const innerRingR = radius * (0.92 - 0.78 * progress) + innerFgW * 0.5 * SEC_12;
  const cardinalOut = radius + Math.min(6, Math.max(radius * 0.1, Math.min(3, radius * 0.25)));
  const diagOut = radius + Math.min(3.5, Math.max(radius * 0.05, Math.min(1.8, radius * 0.14)));
  const fgExtent = Math.max(outerRingR, innerRingR, cardinalOut);
  if (!Number.isFinite(fgExtent)) {
    return false;
  }
  if (
    cx + fgExtent <= minX ||
    cx - fgExtent >= maxX ||
    cy + fgExtent <= minY ||
    cy - fgExtent >= maxY
  ) {
    return false;
  }
  // Overflow-safe corner-quadrant circle-vs-AABB quick reject (exact corner grazing is verified by probe)
  const nearX = cx < minX ? minX : cx > maxX ? maxX : cx;
  const nearY = cy < minY ? minY : cy > maxY ? maxY : cy;
  const dx = Math.abs(cx - nearX);
  const dy = Math.abs(cy - nearY);
  if (dx > 0 && dy > 0) {
    const cornerR =
      dx > tickFgHalfW && dy > tickFgHalfW
        ? Math.max(outerRingR, innerRingR, Math.hypot(diagOut, tickFgHalfW))
        : Math.max(outerRingR, innerRingR, Math.hypot(cardinalOut, tickFgHalfW));
    if (Math.hypot(dx, dy) >= cornerR) {
      return false;
    }
  }
  return true;
}

function isCueStrictlyInsideClip(
  kind: TelegraphKind,
  x: number,
  y: number,
  radius: number,
  width: number,
  laneLength: number,
  urgencyWeight: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  if (kind === 'area_blast') {
    const padExtent = radius + 6 + (2.4 + 0.6 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX) * SEC_16;
    return (
      Number.isFinite(padExtent) &&
      x - padExtent >= minX &&
      x + padExtent <= maxX &&
      y - padExtent >= minY &&
      y + padExtent <= maxY
    );
  }
  if (kind === 'lane_charge') {
    const halfW = width * 0.5 + (2.4 + 0.6 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX);
    const yPad = 2.0 + 0.4 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX;
    return (
      Number.isFinite(halfW) &&
      x - halfW >= minX &&
      x + halfW <= maxX &&
      y - yPad >= minY &&
      y + laneLength + yPad <= maxY
    );
  }
  const padExtent = radius + 18 + (2.2 + 0.55 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX) * SEC_8;
  return (
    Number.isFinite(padExtent) &&
    x - padExtent >= minX &&
    x + padExtent <= maxX &&
    y - padExtent >= minY &&
    y + padExtent <= maxY
  );
}

function canLaneChargeForegroundOverlap(
  cx: number,
  topY: number,
  width: number,
  laneLength: number,
  progress: number,
  urgencyWeight: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const halfW = width * 0.5;
  const botY = topY + laneLength;
  if (!Number.isFinite(halfW) || !Number.isFinite(botY)) {
    return false;
  }

  const railFgW = 2.4 + 0.6 * urgencyWeight;
  const railHalfW = railFgW * 0.5;
  const capFgHalfW = (2.0 + 0.4 * urgencyWeight) * 0.5;
  const capLen = Math.min(halfW * 0.46, 12);

  const hasRails = laneLength > MIN_SEGMENT_LEN_PX;
  const hasCaps = capLen >= 2 && capLen > MIN_SEGMENT_LEN_PX;
  const innerHalfW = halfW - railHalfW - 3.2;
  const hasChevrons = innerHalfW >= 2.5 && laneLength >= 14;
  if (!hasRails && !hasCaps && !hasChevrons) {
    return false;
  }

  const xPad = hasRails ? railHalfW : 0;
  const fgMinX = cx - halfW - xPad;
  const fgMaxX = cx + halfW + xPad;
  let fgMinY = hasCaps ? topY - capFgHalfW : topY;
  let fgMaxY = hasCaps ? botY + capFgHalfW : botY;

  if (hasChevrons) {
    const chevHalfW = Math.min(innerHalfW, Math.max(3.5, halfW * 0.62));
    const chevH = Math.min(laneLength * 0.22, Math.max(4.5, chevHalfW * 0.58));
    const chevronCount = laneLength >= 96 ? 3 : laneLength >= 48 ? 2 : 1;
    const spacing = Math.min(laneLength * 0.19, Math.max(chevH + 5, 18));
    const formationH = chevH + (chevronCount - 1) * spacing;
    const padTop = Math.min(6, laneLength * 0.08);
    const padBot = Math.min(6, laneLength * 0.08);
    const travelSpan = Math.max(0, laneLength - padTop - padBot - formationH);
    const headTipY = topY + padTop + formationH + travelSpan * progress;
    const chevFgW = 2.1 + 0.45 * urgencyWeight + 0.3 * progress;
    const vt = (chevFgW * 0.5 * Math.hypot(chevHalfW, chevH)) / chevHalfW;
    const chevMinY = headTipY - (chevronCount - 1) * spacing - chevH - vt;
    const chevMaxY = headTipY + vt;
    if (chevMinY < fgMinY) fgMinY = chevMinY;
    if (chevMaxY > fgMaxY) fgMaxY = chevMaxY;
  }

  return fgMaxX > minX && fgMinX < maxX && fgMaxY > minY && fgMinY < maxY;
}

function canRangedDropForegroundOverlap(
  cx: number,
  cy: number,
  radius: number,
  progress: number,
  incomingAngleRad: number,
  urgencyWeight: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const outerFgW = 2.2 + 0.55 * urgencyWeight;
  const innerFgW = 1.9 + 0.45 * progress + 0.3 * urgencyWeight;
  const indicatorFgW = 2.1 + 0.35 * urgencyWeight;
  const octOuterR = radius + outerFgW * 0.5 * SEC_8;
  // Exact horizontal/vertical half-extent of the pi/8-rotated chamfered octagon
  const octExtent = octOuterR * COS_PI_8;
  const diamondExtent = radius * (0.84 - 0.7 * progress) + innerFgW * 0.5 * SEC_4;
  const dotR = Math.min(2.8, Math.max(0.5, radius * 0.085));
  const baseExtent = Math.max(octExtent, diamondExtent, dotR);
  if (!Number.isFinite(baseExtent)) {
    return false;
  }

  // 1. Check base octagon + inner diamond + bullseye dot (including exact 45-deg L1 corner chamfer plane)
  if (
    cx + baseExtent > minX &&
    cx - baseExtent < maxX &&
    cy + baseExtent > minY &&
    cy - baseExtent < maxY
  ) {
    const nearX = cx < minX ? minX : cx > maxX ? maxX : cx;
    const nearY = cy < minY ? minY : cy > maxY ? maxY : cy;
    const dx = Math.abs(cx - nearX);
    const dy = Math.abs(cy - nearY);
    if (dx === 0 || dy === 0) {
      return true;
    }
    const chamferLimit = Math.max(octOuterR * (COS_PI_8 + SIN_PI_8), diamondExtent, dotR);
    if (dx + dy < chamferLimit) {
      return true;
    }
  }

  // 2. Check exact butt-capped quad extents of incoming shaft & twin arrowhead barbs independently
  const dirX = Math.cos(incomingAngleRad);
  const dirY = Math.sin(incomingAngleRad);
  const tipDist = radius * 0.96;
  const tailDist = radius + Math.min(18, Math.max(radius * 0.46, Math.min(8, radius * 0.7)));
  const tipX = cx + dirX * tipDist;
  const tipY = cy + dirY * tipDist;
  const tailX = cx + dirX * tailDist;
  const tailY = cy + dirY * tailDist;

  if (tailDist - tipDist > MIN_SEGMENT_LEN_PX) {
    const indHalfW = indicatorFgW * 0.5;
    const nx = Math.abs(dirY) * indHalfW;
    const ny = Math.abs(dirX) * indHalfW;
    if (
      Math.max(tipX, tailX) + nx > minX &&
      Math.min(tipX, tailX) - nx < maxX &&
      Math.max(tipY, tailY) + ny > minY &&
      Math.min(tipY, tailY) - ny < maxY
    ) {
      return true;
    }
  }

  const barbLen = Math.min(8, Math.max(radius * 0.24, Math.min(4.5, radius * 0.36)));
  if (barbLen > MIN_SEGMENT_LEN_PX) {
    const barbHalfW = indicatorFgW * 0.9 * 0.5;
    const b1x = dirX * INCOMING_BARB_COS - dirY * INCOMING_BARB_SIN;
    const b1y = dirX * INCOMING_BARB_SIN + dirY * INCOMING_BARB_COS;
    const e1x = tipX + b1x * barbLen;
    const e1y = tipY + b1y * barbLen;
    const n1x = Math.abs(b1y) * barbHalfW;
    const n1y = Math.abs(b1x) * barbHalfW;
    if (
      Math.max(tipX, e1x) + n1x > minX &&
      Math.min(tipX, e1x) - n1x < maxX &&
      Math.max(tipY, e1y) + n1y > minY &&
      Math.min(tipY, e1y) - n1y < maxY
    ) {
      return true;
    }

    const b2x = dirX * INCOMING_BARB_COS + dirY * INCOMING_BARB_SIN;
    const b2y = -dirX * INCOMING_BARB_SIN + dirY * INCOMING_BARB_COS;
    const e2x = tipX + b2x * barbLen;
    const e2y = tipY + b2y * barbLen;
    const n2x = Math.abs(b2y) * barbHalfW;
    const n2y = Math.abs(b2x) * barbHalfW;
    if (
      Math.max(tipX, e2x) + n2x > minX &&
      Math.min(tipX, e2x) - n2x < maxX &&
      Math.max(tipY, e2y) + n2y > minY &&
      Math.min(tipY, e2y) - n2y < maxY
    ) {
      return true;
    }
  }

  return false;
}

// ---------------------------------------------------------------------------
// Per-Kind Pass Emitters (Strictly Plan-A 2-Pass: Pass 1 Backing -> Pass 2 FG)
// ---------------------------------------------------------------------------

function emitAreaBlastPass(
  g: TelegraphGraphicsLike,
  cx: number,
  cy: number,
  radius: number,
  progress: number,
  urgencyWeight: number,
  isBacking: boolean,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  clipBounds: TelegraphClipBounds,
  hasFastTri: boolean,
): boolean {
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;

  const padW = isBacking ? TELEGRAPH_BACKING_PAD_PX : 0;
  const endPad = isBacking ? BACKING_HALF_PAD_PX : 0;

  const outerW = 2.4 + 0.6 * urgencyWeight + padW;
  const innerW = 2.0 + 0.5 * progress + 0.3 * urgencyWeight + padW;
  const tickW = 2.1 + 0.35 * urgencyWeight + padW;
  const innerR = radius * (0.92 - 0.78 * progress);

  let emitted = false;

  // 1. Outer 16-segment circular detonation boundary ring
  if (
    fillMiteredPolyRingBatched(
      g,
      cx,
      cy,
      radius,
      outerW,
      UNIT_CIRCLE_16,
      SEC_16,
      color,
      alpha,
      scratch,
      minX,
      maxX,
      minY,
      maxY,
      hasFastTri,
    )
  ) {
    emitted = true;
  }

  // 2. 8 radial hazard ticks (4 longer cardinal ticks + 4 shorter diagonal hazard ticks)
  const cardinalIn = radius * 0.8;
  const cardinalOut = radius + Math.min(6, Math.max(radius * 0.1, Math.min(3, radius * 0.25)));
  const diagIn = radius * 0.85;
  const diagOut = radius + Math.min(3.5, Math.max(radius * 0.05, Math.min(1.8, radius * 0.14)));

  for (let i = 0; i < 8; i += 1) {
    const ux = UNIT_RADIAL_8[i * 2]!;
    const uy = UNIT_RADIAL_8[i * 2 + 1]!;
    const isCardinal = (i & 1) === 0;
    const r0 = isCardinal ? cardinalIn : diagIn;
    const r1 = isCardinal ? cardinalOut : diagOut;
    if (
      fillPaddedSegmentBatched(
        g,
        cx + ux * r0,
        cy + uy * r0,
        cx + ux * r1,
        cy + uy * r1,
        tickW,
        endPad,
        color,
        alpha,
        scratch,
        clipBounds,
      )
    ) {
      emitted = true;
    }
  }

  // 3. Concentric 12-segment contracting countdown ring
  if (
    fillMiteredPolyRingBatched(
      g,
      cx,
      cy,
      innerR,
      innerW,
      UNIT_CIRCLE_12,
      SEC_12,
      color,
      alpha,
      scratch,
      minX,
      maxX,
      minY,
      maxY,
      hasFastTri,
    )
  ) {
    emitted = true;
  }

  return emitted;
}

function emitLaneChargePass(
  g: TelegraphGraphicsLike,
  cx: number,
  topY: number,
  width: number,
  laneLength: number,
  progress: number,
  urgencyWeight: number,
  isBacking: boolean,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  clipBounds: TelegraphClipBounds,
  hasFastTri: boolean,
): boolean {
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;

  const halfW = width * 0.5;
  const botY = topY + laneLength;
  const padW = isBacking ? TELEGRAPH_BACKING_PAD_PX : 0;
  const endPad = isBacking ? BACKING_HALF_PAD_PX : 0;

  const railFgW = 2.4 + 0.6 * urgencyWeight;
  const railW = railFgW + padW;
  const capW = 2.0 + 0.4 * urgencyWeight + padW;
  const chevFgW = 2.1 + 0.45 * urgencyWeight + 0.3 * progress;
  const chevW = chevFgW + padW;

  const leftX = cx - halfW;
  const rightX = cx + halfW;

  let emitted = false;

  // 1. Parallel left & right corridor rails
  if (
    fillPaddedSegmentBatched(
      g,
      leftX,
      topY,
      leftX,
      botY,
      railW,
      endPad,
      color,
      alpha,
      scratch,
      clipBounds,
    )
  ) {
    emitted = true;
  }
  if (
    fillPaddedSegmentBatched(
      g,
      rightX,
      topY,
      rightX,
      botY,
      railW,
      endPad,
      color,
      alpha,
      scratch,
      clipBounds,
    )
  ) {
    emitted = true;
  }

  // 2. Compact horizontal corner end-brackets framing origin & impact boundary
  const capLen = Math.min(halfW * 0.46, 12);
  if (capLen >= 2) {
    if (
      fillPaddedSegmentBatched(
        g,
        leftX,
        topY,
        leftX + capLen,
        topY,
        capW,
        endPad,
        color,
        alpha,
        scratch,
        clipBounds,
      )
    ) {
      emitted = true;
    }
    if (
      fillPaddedSegmentBatched(
        g,
        rightX - capLen,
        topY,
        rightX,
        topY,
        capW,
        endPad,
        color,
        alpha,
        scratch,
        clipBounds,
      )
    ) {
      emitted = true;
    }
    if (
      fillPaddedSegmentBatched(
        g,
        leftX,
        botY,
        leftX + capLen,
        botY,
        capW,
        endPad,
        color,
        alpha,
        scratch,
        clipBounds,
      )
    ) {
      emitted = true;
    }
    if (
      fillPaddedSegmentBatched(
        g,
        rightX - capLen,
        botY,
        rightX,
        botY,
        capW,
        endPad,
        color,
        alpha,
        scratch,
        clipBounds,
      )
    ) {
      emitted = true;
    }
  }

  // 3. 1-3 advancing downward V-chevrons marching monotonically down-highway (+Y) with `progress`
  const innerHalfW = halfW - railFgW * 0.5 - 3.2;
  if (innerHalfW >= 2.5 && laneLength >= 14) {
    const chevHalfW = Math.min(innerHalfW, Math.max(3.5, halfW * 0.62));
    const chevH = Math.min(laneLength * 0.22, Math.max(4.5, chevHalfW * 0.58));
    const chevronCount = laneLength >= 96 ? 3 : laneLength >= 48 ? 2 : 1;
    const spacing = Math.min(laneLength * 0.19, Math.max(chevH + 5, 18));
    const formationH = chevH + (chevronCount - 1) * spacing;
    const padTop = Math.min(6, laneLength * 0.08);
    const padBot = Math.min(6, laneLength * 0.08);
    const travelSpan = Math.max(0, laneLength - padTop - padBot - formationH);
    const headTipY = topY + padTop + formationH + travelSpan * progress;

    const drawHalfW = isBacking ? chevHalfW + BACKING_HALF_PAD_PX : chevHalfW;
    const slopeScale = drawHalfW / chevHalfW;

    for (let c = 0; c < chevronCount; c += 1) {
      const tipY = headTipY - c * spacing;
      const fgWingY = tipY - chevH;
      const drawWingY = isBacking ? tipY - (tipY - fgWingY) * slopeScale : fgWingY;
      if (
        fillChevronBatched(
          g,
          cx,
          drawWingY,
          tipY,
          drawHalfW,
          chevW,
          color,
          alpha,
          scratch,
          minX,
          maxX,
          minY,
          maxY,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    }
  }

  return emitted;
}

function emitRangedDropPass(
  g: TelegraphGraphicsLike,
  cx: number,
  cy: number,
  radius: number,
  progress: number,
  incomingAngleRad: number,
  urgencyWeight: number,
  isBacking: boolean,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  clipBounds: TelegraphClipBounds,
  hasFastTri: boolean,
): boolean {
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;

  const padW = isBacking ? TELEGRAPH_BACKING_PAD_PX : 0;
  const endPad = isBacking ? BACKING_HALF_PAD_PX : 0;

  const outerW = 2.2 + 0.55 * urgencyWeight + padW;
  const innerW = 1.9 + 0.45 * progress + 0.3 * urgencyWeight + padW;
  const indicatorW = 2.1 + 0.35 * urgencyWeight + padW;
  const innerR = radius * (0.84 - 0.7 * progress);

  let emitted = false;

  // 1. Crisp 8-segment chamfered octagon outer target frame
  if (
    fillMiteredPolyRingBatched(
      g,
      cx,
      cy,
      radius,
      outerW,
      UNIT_OCTAGON_8,
      SEC_8,
      color,
      alpha,
      scratch,
      minX,
      maxX,
      minY,
      maxY,
      hasFastTri,
    )
  ) {
    emitted = true;
  }

  // 2. Contracting 4-point arrival diamond core converging toward (cx, cy)
  if (
    fillMiteredPolyRingBatched(
      g,
      cx,
      cy,
      innerR,
      innerW,
      UNIT_DIAMOND_4,
      SEC_4,
      color,
      alpha,
      scratch,
      minX,
      maxX,
      minY,
      maxY,
      hasFastTri,
    )
  ) {
    emitted = true;
  }

  // 3. Compact bullseye diamond center pip locking exact impact pixel
  const dotR = Math.min(2.8, Math.max(0.5, radius * 0.085)) + (isBacking ? BACKING_HALF_PAD_PX : 0);
  if (
    fillClippedQuadBatched(
      g,
      cx,
      cy - dotR,
      cx + dotR,
      cy,
      cx,
      cy + dotR,
      cx - dotR,
      cy,
      color,
      alpha,
      scratch,
      minX,
      maxX,
      minY,
      maxY,
      hasFastTri,
    )
  ) {
    emitted = true;
  }

  // 4. Directional incoming indicator shaft + twin inward arrowhead barbs pointing toward (cx, cy)
  const dirX = Math.cos(incomingAngleRad);
  const dirY = Math.sin(incomingAngleRad);
  const tipDist = radius * 0.96;
  const tailDist = radius + Math.min(18, Math.max(radius * 0.46, Math.min(8, radius * 0.7)));
  const tipX = cx + dirX * tipDist;
  const tipY = cy + dirY * tipDist;
  const tailX = cx + dirX * tailDist;
  const tailY = cy + dirY * tailDist;

  if (
    fillPaddedSegmentBatched(
      g,
      tipX,
      tipY,
      tailX,
      tailY,
      indicatorW,
      endPad,
      color,
      alpha,
      scratch,
      clipBounds,
    )
  ) {
    emitted = true;
  }

  const barbLen = Math.min(8, Math.max(radius * 0.24, Math.min(4.5, radius * 0.36)));
  // Left & right barbs rotated +/-32 deg outward from `dir` so the arrowhead points inward at (cx, cy)
  const b1x = dirX * INCOMING_BARB_COS - dirY * INCOMING_BARB_SIN;
  const b1y = dirX * INCOMING_BARB_SIN + dirY * INCOMING_BARB_COS;
  const b2x = dirX * INCOMING_BARB_COS + dirY * INCOMING_BARB_SIN;
  const b2y = -dirX * INCOMING_BARB_SIN + dirY * INCOMING_BARB_COS;

  if (
    fillPaddedSegmentBatched(
      g,
      tipX,
      tipY,
      tipX + b1x * barbLen,
      tipY + b1y * barbLen,
      indicatorW * 0.9,
      endPad,
      color,
      alpha,
      scratch,
      clipBounds,
    )
  ) {
    emitted = true;
  }
  if (
    fillPaddedSegmentBatched(
      g,
      tipX,
      tipY,
      tipX + b2x * barbLen,
      tipY + b2y * barbLen,
      indicatorW * 0.9,
      endPad,
      color,
      alpha,
      scratch,
      clipBounds,
    )
  ) {
    emitted = true;
  }

  return emitted;
}

// ---------------------------------------------------------------------------
// Public Zero-GC Drawing Entrypoints
// ---------------------------------------------------------------------------

/**
 * Draws a single danger telegraph cue (`area_blast` | `lane_charge` | `ranged_drop`)
 * with strict Plan-A 2-Pass backing-before-foreground ordering, highway clipping,
 * WCAG 1.4.11 & 2.3.1 compliance, and fail-closed boundary hardening.
 *
 * Returns `true` iff at least one visible primitive was emitted.
 */
export function drawTelegraphCue(
  g: TelegraphGraphicsLike,
  spec: TelegraphCueSpec,
  options: TelegraphDrawOptions,
): boolean {
  if (!g || !spec || !options || !options.clipBounds) {
    return false;
  }
  if (typeof g.fillStyle !== 'function') {
    return false;
  }

  const hasFastTri = typeof g.fillTriangle === 'function';
  const hasCanvasPoly =
    !hasFastTri &&
    typeof g.beginPath === 'function' &&
    typeof g.moveTo === 'function' &&
    typeof g.lineTo === 'function' &&
    typeof g.fillPath === 'function';
  if (!hasFastTri && !hasCanvasPoly) {
    return false;
  }

  const clipBounds = options.clipBounds;
  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = clipBounds.maxY;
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

  if (
    !Number.isFinite(spec.x) ||
    !Number.isFinite(spec.y) ||
    !Number.isFinite(spec.progress) ||
    spec.progress < 0 ||
    spec.progress >= 1 ||
    !Number.isFinite(options.flashIntensity) ||
    !Number.isFinite(options.timeMs)
  ) {
    return false;
  }

  const rawAlpha = spec.alpha === undefined ? 1 : spec.alpha;
  if (!Number.isFinite(rawAlpha) || rawAlpha <= 0) {
    return false;
  }

  const passMode = options.passMode ?? 'both';
  const drawBacking = passMode === 'both' || passMode === 'backing';
  const drawForeground = passMode === 'both' || passMode === 'foreground';
  if (!drawBacking && !drawForeground) {
    return false;
  }

  const kind = spec.kind;
  let radius = 0;
  let width = 0;
  let laneLength = 0;
  let incomingAngle = -HALF_PI;

  if (kind === 'area_blast') {
    if (spec.radius === undefined || !Number.isFinite(spec.radius) || !(spec.radius > 0)) {
      return false;
    }
    radius = spec.radius;
  } else if (kind === 'lane_charge') {
    if (spec.width === undefined || !Number.isFinite(spec.width) || !(spec.width > 0)) {
      return false;
    }
    width = spec.width;
    if (spec.length !== undefined) {
      if (!Number.isFinite(spec.length) || !(spec.length > 0)) {
        return false;
      }
      laneLength = spec.length;
    } else if (spec.endY !== undefined) {
      if (!Number.isFinite(spec.endY) || !(spec.endY > spec.y)) {
        return false;
      }
      laneLength = spec.endY - spec.y;
      if (!Number.isFinite(laneLength) || !(laneLength > 0)) {
        return false;
      }
    } else {
      return false;
    }
    if (!Number.isFinite(spec.y + laneLength)) {
      return false;
    }
  } else if (kind === 'ranged_drop') {
    if (spec.radius === undefined || !Number.isFinite(spec.radius) || !(spec.radius > 0)) {
      return false;
    }
    radius = spec.radius;
    if (spec.incomingAngleRad !== undefined) {
      if (!Number.isFinite(spec.incomingAngleRad)) {
        return false;
      }
      incomingAngle = spec.incomingAngleRad;
    }
  } else {
    return false;
  }

  const urgency = resolveUrgency(spec.urgency);
  const reducedMotion = options.reducedMotion === true;
  const tone = fillTelegraphTone(
    INTERNAL_TONE_SCRATCH,
    kind,
    urgency,
    spec.progress,
    options.flashVisible,
    options.flashIntensity,
    options.timeMs,
    reducedMotion,
    rawAlpha,
  );
  if (!(tone.fgAlpha > 0) || !(tone.backingAlpha > 0)) {
    return false;
  }

  // O(1) zero-GC foreground pre-cull BEFORE Pass 1: prevents grazing off-highway cues
  // from emitting orphan dark `#0d1015` curb backing when foreground cannot intersect clipBounds.
  const canOverlapFg =
    kind === 'area_blast'
      ? canAreaBlastForegroundOverlap(
          spec.x,
          spec.y,
          radius,
          spec.progress,
          tone.urgencyWeight,
          minX,
          maxX,
          minY,
          maxY,
        )
      : kind === 'lane_charge'
        ? canLaneChargeForegroundOverlap(
            spec.x,
            spec.y,
            width,
            laneLength,
            spec.progress,
            tone.urgencyWeight,
            minX,
            maxX,
            minY,
            maxY,
          )
        : canRangedDropForegroundOverlap(
            spec.x,
            spec.y,
            radius,
            spec.progress,
            incomingAngle,
            tone.urgencyWeight,
            minX,
            maxX,
            minY,
            maxY,
          );
  if (!canOverlapFg) {
    return false;
  }

  // Exact zero-GC foreground probe for cues straddling clipBounds before Pass 1 backing:
  // guarantees 100% mathematical iff between Pass 1 #0d1015 backing and Pass 2 bright foreground
  // across every corner, chamfer, end-cap, and tilted arrowhead angle on both WebGL and Canvas2D.
  if (
    drawBacking &&
    !isCueStrictlyInsideClip(
      kind,
      spec.x,
      spec.y,
      radius,
      width,
      laneLength,
      tone.urgencyWeight,
      minX,
      maxX,
      minY,
      maxY,
    )
  ) {
    telegraphProbeHit = false;
    resetFillStyleBatch(TELEGRAPH_PROBE_BATCH_SCRATCH);
    const probeGfx = hasFastTri ? TELEGRAPH_PROBE_WEBGL_GFX : TELEGRAPH_PROBE_CANVAS2D_GFX;
    if (kind === 'area_blast') {
      emitAreaBlastPass(
        probeGfx,
        spec.x,
        spec.y,
        radius,
        spec.progress,
        tone.urgencyWeight,
        false,
        tone.fgColor,
        tone.fgAlpha,
        TELEGRAPH_PROBE_BATCH_SCRATCH,
        clipBounds,
        hasFastTri,
      );
    } else if (kind === 'lane_charge') {
      emitLaneChargePass(
        probeGfx,
        spec.x,
        spec.y,
        width,
        laneLength,
        spec.progress,
        tone.urgencyWeight,
        false,
        tone.fgColor,
        tone.fgAlpha,
        TELEGRAPH_PROBE_BATCH_SCRATCH,
        clipBounds,
        hasFastTri,
      );
    } else {
      emitRangedDropPass(
        probeGfx,
        spec.x,
        spec.y,
        radius,
        spec.progress,
        incomingAngle,
        tone.urgencyWeight,
        false,
        tone.fgColor,
        tone.fgAlpha,
        TELEGRAPH_PROBE_BATCH_SCRATCH,
        clipBounds,
        hasFastTri,
      );
    }
    if (!telegraphProbeHit) {
      return false;
    }
  }

  let scratch: FillStyleBatchScratch;
  if (options.batchScratch !== undefined) {
    scratch = options.batchScratch;
  } else {
    resetFillStyleBatch(INTERNAL_BATCH_SCRATCH);
    scratch = INTERNAL_BATCH_SCRATCH;
  }

  let emitted = false;

  // Pass 1: Strict Plan-A dark backing (#0d1015) emitted BEFORE any bright foreground triangle
  if (drawBacking) {
    if (kind === 'area_blast') {
      if (
        emitAreaBlastPass(
          g,
          spec.x,
          spec.y,
          radius,
          spec.progress,
          tone.urgencyWeight,
          true,
          tone.backingColor,
          tone.backingAlpha,
          scratch,
          clipBounds,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    } else if (kind === 'lane_charge') {
      if (
        emitLaneChargePass(
          g,
          spec.x,
          spec.y,
          width,
          laneLength,
          spec.progress,
          tone.urgencyWeight,
          true,
          tone.backingColor,
          tone.backingAlpha,
          scratch,
          clipBounds,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    } else {
      if (
        emitRangedDropPass(
          g,
          spec.x,
          spec.y,
          radius,
          spec.progress,
          incomingAngle,
          tone.urgencyWeight,
          true,
          tone.backingColor,
          tone.backingAlpha,
          scratch,
          clipBounds,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    }
  }

  // Pass 2: Bright WCAG-verified foreground geometry
  if (drawForeground) {
    if (kind === 'area_blast') {
      if (
        emitAreaBlastPass(
          g,
          spec.x,
          spec.y,
          radius,
          spec.progress,
          tone.urgencyWeight,
          false,
          tone.fgColor,
          tone.fgAlpha,
          scratch,
          clipBounds,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    } else if (kind === 'lane_charge') {
      if (
        emitLaneChargePass(
          g,
          spec.x,
          spec.y,
          width,
          laneLength,
          spec.progress,
          tone.urgencyWeight,
          false,
          tone.fgColor,
          tone.fgAlpha,
          scratch,
          clipBounds,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    } else {
      if (
        emitRangedDropPass(
          g,
          spec.x,
          spec.y,
          radius,
          spec.progress,
          incomingAngle,
          tone.urgencyWeight,
          false,
          tone.fgColor,
          tone.fgAlpha,
          scratch,
          clipBounds,
          hasFastTri,
        )
      ) {
        emitted = true;
      }
    }
  }

  return emitted;
}

// Preallocated reusable options object for zero-GC batch Plan-A 2-Pass rendering
const INTERNAL_BATCH_PASS_OPTS: {
  clipBounds: TelegraphClipBounds;
  flashVisible: boolean;
  flashIntensity: number;
  timeMs: number;
  reducedMotion: boolean;
  passMode: TelegraphPassMode;
  batchScratch: FillStyleBatchScratch;
} = {
  clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  flashVisible: false,
  flashIntensity: 0,
  timeMs: 0,
  reducedMotion: false,
  passMode: 'backing',
  batchScratch: INTERNAL_BATCH_SCRATCH,
};

/**
 * Draws a batch of `count` danger telegraph cues in strict global Plan-A 2-Pass order
 * (ALL cues' `#0d1015` dark backing first, THEN ALL cues' bright foreground) with zero
 * per-frame allocations and deduplicated `fillStyle` state switches.
 *
 * Returns the number of cues that emitted visible geometry.
 */
export function drawTelegraphCueBatch(
  g: TelegraphGraphicsLike,
  specs: readonly TelegraphCueSpec[],
  count: number,
  clipBounds: TelegraphClipBounds,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
): number {
  if (!g || !specs || !clipBounds || !Number.isFinite(count)) {
    return 0;
  }
  const n = Math.min(Math.floor(count), specs.length);
  if (n <= 0) {
    return 0;
  }

  resetFillStyleBatch(INTERNAL_BATCH_SCRATCH);
  INTERNAL_BATCH_PASS_OPTS.clipBounds = clipBounds;
  INTERNAL_BATCH_PASS_OPTS.flashVisible = flashVisible;
  INTERNAL_BATCH_PASS_OPTS.flashIntensity = flashIntensity;
  INTERNAL_BATCH_PASS_OPTS.timeMs = timeMs;
  INTERNAL_BATCH_PASS_OPTS.reducedMotion = reducedMotion;
  INTERNAL_BATCH_PASS_OPTS.batchScratch = INTERNAL_BATCH_SCRATCH;

  // Pass 1: Emit ALL #0d1015 dark backing across every cue in the batch first
  INTERNAL_BATCH_PASS_OPTS.passMode = 'backing';
  for (let i = 0; i < n; i += 1) {
    const spec = specs[i];
    if (spec) {
      drawTelegraphCue(g, spec, INTERNAL_BATCH_PASS_OPTS);
    }
  }

  // Pass 2: Emit ALL bright foreground cues on top of the complete backing layer
  INTERNAL_BATCH_PASS_OPTS.passMode = 'foreground';
  let drawnCount = 0;
  for (let i = 0; i < n; i += 1) {
    const spec = specs[i];
    if (spec && drawTelegraphCue(g, spec, INTERNAL_BATCH_PASS_OPTS)) {
      drawnCount += 1;
    }
  }

  return drawnCount;
}
