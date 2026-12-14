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
import { resolveSafeIntensity01, sanitizeVisualTimeSec } from './config';
import {
  tryFillConvexPolyFanFastBatch,
  tryFillQuadFastBatch,
} from './fastGraphicsBatch';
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
export const TELEGRAPH_DEFAULT_CLIP_BOUNDS: TelegraphClipBounds = /*#__PURE__*/ Object.freeze({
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
> = /*#__PURE__*/ Object.freeze({
  area_blast: /*#__PURE__*/ Object.freeze({
    standard: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_AREA_STANDARD_STEADY_HEX,
      flashHex: TELEGRAPH_AREA_STANDARD_FLASH_HEX,
      baseFgAlpha: 0.86,
    }),
    critical: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
      flashHex: TELEGRAPH_AREA_CRITICAL_FLASH_HEX,
      baseFgAlpha: 0.88,
    }),
    boss: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_AREA_BOSS_STEADY_HEX,
      flashHex: TELEGRAPH_AREA_BOSS_FLASH_HEX,
      baseFgAlpha: 0.9,
    }),
  }),
  lane_charge: /*#__PURE__*/ Object.freeze({
    standard: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_LANE_STANDARD_STEADY_HEX,
      flashHex: TELEGRAPH_LANE_STANDARD_FLASH_HEX,
      baseFgAlpha: 0.88,
    }),
    critical: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_LANE_CRITICAL_STEADY_HEX,
      flashHex: TELEGRAPH_LANE_CRITICAL_FLASH_HEX,
      baseFgAlpha: 0.9,
    }),
    boss: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_LANE_BOSS_STEADY_HEX,
      flashHex: TELEGRAPH_LANE_BOSS_FLASH_HEX,
      baseFgAlpha: 0.92,
    }),
  }),
  ranged_drop: /*#__PURE__*/ Object.freeze({
    standard: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_DROP_STANDARD_STEADY_HEX,
      flashHex: TELEGRAPH_DROP_STANDARD_FLASH_HEX,
      baseFgAlpha: 0.86,
    }),
    critical: /*#__PURE__*/ Object.freeze({
      steadyHex: TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
      flashHex: TELEGRAPH_DROP_CRITICAL_FLASH_HEX,
      baseFgAlpha: 0.88,
    }),
    boss: /*#__PURE__*/ Object.freeze({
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
  /**
   * Optional cooldown-throttled calm flag (`R113-1`).
   * When `true`, omits Pass-1 `#0d1015` dark backing (preventing `|ΔL| >= 0.10` dark notches over
   * bright `#FFFDF7` hit-flash targets), locks colors to calm Flash-OFF steady hues, and emits a
   * single non-self-overlapping outer octagon for `ranged_drop` cues.
   */
  readonly throttled?: boolean | undefined;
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
const MAX_TELEGRAPH_BATCH_COUNT = 256;
const STRICT_INSIDE_MAX_COORD = 65_536;
const MIN_F32_DEGEN_CHECK_COORD = 16_384;
const MAX_PRECLIP_F32_DEGEN_CHECK_COORD = 1e8;
const MAX_F32_DEGEN_CHECK_COORD = 1e11;
const MAX_F32_FINITE_COORD = 3.4028234663852886e38;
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

// Flat packed palette LUT [steadyHex, flashHex, baseFgAlpha] indexed by (kindIdx * 3 + urgencyIdx) * 3
const TELEGRAPH_PALETTE_FLAT = [
  TELEGRAPH_AREA_STANDARD_STEADY_HEX, TELEGRAPH_AREA_STANDARD_FLASH_HEX, 0.86,
  TELEGRAPH_AREA_CRITICAL_STEADY_HEX, TELEGRAPH_AREA_CRITICAL_FLASH_HEX, 0.88,
  TELEGRAPH_AREA_BOSS_STEADY_HEX, TELEGRAPH_AREA_BOSS_FLASH_HEX, 0.9,
  TELEGRAPH_LANE_STANDARD_STEADY_HEX, TELEGRAPH_LANE_STANDARD_FLASH_HEX, 0.88,
  TELEGRAPH_LANE_CRITICAL_STEADY_HEX, TELEGRAPH_LANE_CRITICAL_FLASH_HEX, 0.9,
  TELEGRAPH_LANE_BOSS_STEADY_HEX, TELEGRAPH_LANE_BOSS_FLASH_HEX, 0.92,
  TELEGRAPH_DROP_STANDARD_STEADY_HEX, TELEGRAPH_DROP_STANDARD_FLASH_HEX, 0.86,
  TELEGRAPH_DROP_CRITICAL_STEADY_HEX, TELEGRAPH_DROP_CRITICAL_FLASH_HEX, 0.88,
  TELEGRAPH_DROP_BOSS_STEADY_HEX, TELEGRAPH_DROP_BOSS_FLASH_HEX, 0.9,
];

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
  const target =
    out != null && typeof out === 'object' && !Array.isArray(out)
      ? out
      : createTelegraphToneScratch();
  const safeUrgency = resolveUrgency(urgency);
  const kindIdx = kind === 'area_blast' ? 0 : kind === 'lane_charge' ? 1 : kind === 'ranged_drop' ? 2 : -1;
  const urgIdx = safeUrgency === 'boss' ? 2 : safeUrgency === 'critical' ? 1 : 0;
  const urgencyWeight = resolveUrgencyWeight(safeUrgency);

  target.backingColor = TELEGRAPH_BACKING_HEX;
  target.urgencyWeight = urgencyWeight;

  const base = kindIdx >= 0 ? (kindIdx * 3 + urgIdx) * 3 : -1;
  const steadyHex = base >= 0 ? TELEGRAPH_PALETTE_FLAT[base]! : TELEGRAPH_AREA_STANDARD_STEADY_HEX;

  if (
    base < 0 ||
    !Number.isFinite(progress) ||
    progress < 0 ||
    progress >= 1 ||
    !Number.isFinite(alpha) ||
    alpha <= 0
  ) {
    target.backingAlpha = 0;
    target.fgColor = steadyHex;
    target.fgAlpha = 0;
    target.accentColor = steadyHex;
    target.accentAlpha = 0;
    target.pulsePhase = 0;
    target.effectiveFlash = 0;
    return target;
  }

  const flashHex = TELEGRAPH_PALETTE_FLAT[base + 1]!;
  const baseFgAlpha = TELEGRAPH_PALETTE_FLAT[base + 2]!;
  const p = progress;
  const alphaScale = alpha > 1 ? 1 : alpha;
  const isReducedMotion = reducedMotion === true;
  const clampedFlash =
    flashVisible === true && !isReducedMotion ? resolveSafeIntensity01(true, flashIntensity) : 0;
  const isFlashOn = clampedFlash > 0;

  let pulsePhase = 0;
  let effectiveFlash = 0;
  if (isFlashOn) {
    const safeTimeSec = sanitizeVisualTimeSec(timeMs);
    pulsePhase = 0.5 + 0.5 * Math.sin(safeTimeSec * TELEGRAPH_PULSE_HZ * TWO_PI);
    effectiveFlash = clampedFlash * (0.45 + 0.55 * pulsePhase);
  }

  const fgColor = isFlashOn ? lerpHexColor(steadyHex, flashHex, effectiveFlash) : steadyHex;
  const backingAlpha = Math.min(0.94, TELEGRAPH_BACKING_BASE_ALPHA + 0.06 * p) * alphaScale;
  const fgAlpha =
    Math.min(0.98, baseFgAlpha + (0.94 - baseFgAlpha) * p + 0.04 * effectiveFlash) *
    alphaScale;

  target.backingAlpha = backingAlpha;
  target.fgColor = fgColor;
  target.fgAlpha = fgAlpha;
  target.accentColor = fgColor;
  target.accentAlpha = fgAlpha;
  target.pulsePhase = pulsePhase;
  target.effectiveFlash = effectiveFlash;
  return target;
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
  const isX = plane < 2;
  const isMin = (plane & 1) === 0;
  let outCount = 0;
  let prevX = src[(srcCount - 1) * 2]!;
  let prevY = src[(srcCount - 1) * 2 + 1]!;
  let prevP = isX ? prevX : prevY;
  let prevIn = isMin ? prevP >= bound : prevP <= bound;
  let prevStrictlyIn = isMin ? prevP > bound : prevP < bound;

  for (let i = 0; i < srcCount; i += 1) {
    const curX = src[i * 2]!;
    const curY = src[i * 2 + 1]!;
    const curP = isX ? curX : curY;
    const curIn = isMin ? curP >= bound : curP <= bound;
    const curStrictlyIn = isMin ? curP > bound : curP < bound;

    if (curIn !== prevIn && (prevIn ? prevStrictlyIn : curStrictlyIn)) {
      const dp = curP - prevP;
      let rawT: number;
      if (Number.isFinite(dp)) {
        rawT = dp !== 0 ? (bound - prevP) / dp : 0;
      } else {
        const halfDp = curP * 0.5 - prevP * 0.5;
        rawT = halfDp !== 0 ? (bound * 0.5 - prevP * 0.5) / halfDp : 0;
      }
      const t = !(rawT > 0) ? 0 : rawT >= 1 ? 1 : rawT;
      const prevO = isX ? prevY : prevX;
      const curO = isX ? curY : curX;
      const dO = curO - prevO;
      const rawO = Number.isFinite(dO) ? prevO + dO * t : prevO * (1 - t) + curO * t;
      const loO = prevO <= curO ? prevO : curO;
      const hiO = prevO <= curO ? curO : prevO;
      const clampedO = !Number.isFinite(rawO) ? loO : rawO < loO ? loO : rawO > hiO ? hiO : rawO;
      dst[outCount * 2] = isX ? bound : clampedO;
      dst[outCount * 2 + 1] = isX ? clampedO : bound;
      outCount += 1;
    }
    if (curIn) {
      dst[outCount * 2] = curX;
      dst[outCount * 2 + 1] = curY;
      outCount += 1;
    }
    prevX = curX;
    prevY = curY;
    prevP = curP;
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
  forceF32DegenCheck = false,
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
  const maxAbs = maxAbsX > maxAbsY ? maxAbsX : maxAbsY;
  if (maxAbs > MAX_F32_FINITE_COORD) {
    return false;
  }
  let area2 = 0;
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

  const apMinX = pMinX < 0 ? -pMinX : pMinX;
  const apMaxX = pMaxX < 0 ? -pMaxX : pMaxX;
  const apMinY = pMinY < 0 ? -pMinY : pMinY;
  const apMaxY = pMaxY < 0 ? -pMaxY : pMaxY;
  const preClipMaxX = apMinX > apMaxX ? apMinX : apMaxX;
  const preClipMaxY = apMinY > apMaxY ? apMinY : apMaxY;
  const preClipMaxAbs = preClipMaxX > preClipMaxY ? preClipMaxX : preClipMaxY;

  if (
    hasFastTri &&
    maxAbs <= MAX_F32_DEGEN_CHECK_COORD &&
    (forceF32DegenCheck ||
      maxAbs >= MIN_F32_DEGEN_CHECK_COORD ||
      preClipMaxAbs <= MAX_PRECLIP_F32_DEGEN_CHECK_COORD)
  ) {
    const fvx0 = Math.fround(vx0);
    const fvy0 = Math.fround(vy0);
    let hasNonDegenF32Tri = false;
    for (let i = 1; i < count - 1; i += 1) {
      const fx1 = Math.fround(src[i * 2]!);
      const fy1 = Math.fround(src[i * 2 + 1]!);
      const fx2 = Math.fround(src[(i + 1) * 2]!);
      const fy2 = Math.fround(src[(i + 1) * 2 + 1]!);
      if (Math.abs((fx1 - fvx0) * (fy2 - fvy0) - (fy1 - fvy0) * (fx2 - fvx0)) > 0) {
        hasNonDegenF32Tri = true;
        break;
      }
    }
    if (!hasNonDegenF32Tri) {
      return false;
    }
  }

  applyFillStyleCached(g, color, alpha, scratch);
  if (hasFastTri) {
    if (
      count === 4
        ? tryFillQuadFastBatch(
            g,
            vx0,
            vy0,
            src[2]!,
            src[3]!,
            src[4]!,
            src[5]!,
            src[6]!,
            src[7]!,
          )
        : tryFillConvexPolyFanFastBatch(g, src, count)
    ) {
      return true;
    }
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
  forceF32DegenCheck = false,
): boolean {
  TELEGRAPH_CLIP_BUF_A[0] = x0;
  TELEGRAPH_CLIP_BUF_A[1] = y0;
  TELEGRAPH_CLIP_BUF_A[2] = x1;
  TELEGRAPH_CLIP_BUF_A[3] = y1;
  TELEGRAPH_CLIP_BUF_A[4] = x2;
  TELEGRAPH_CLIP_BUF_A[5] = y2;
  TELEGRAPH_CLIP_BUF_A[6] = x3;
  TELEGRAPH_CLIP_BUF_A[7] = y3;
  return fillClippedConvexPolyFromBufA(
    g,
    4,
    color,
    alpha,
    scratch,
    minX,
    maxX,
    minY,
    maxY,
    hasFastTri,
    forceF32DegenCheck,
  );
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
  forceF32DegenCheck = false,
): boolean {
  TELEGRAPH_CLIP_BUF_A[0] = x0;
  TELEGRAPH_CLIP_BUF_A[1] = y0;
  TELEGRAPH_CLIP_BUF_A[2] = x1;
  TELEGRAPH_CLIP_BUF_A[3] = y1;
  TELEGRAPH_CLIP_BUF_A[4] = x2;
  TELEGRAPH_CLIP_BUF_A[5] = y2;
  return fillClippedConvexPolyFromBufA(
    g,
    3,
    color,
    alpha,
    scratch,
    minX,
    maxX,
    minY,
    maxY,
    hasFastTri,
    forceF32DegenCheck,
  );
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
  forceF32DegenCheck = false,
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
          forceF32DegenCheck,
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
        forceF32DegenCheck,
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
  hasFastTri: boolean,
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
  const halfW = width * 0.5;
  const segMinX = (sx0 < sx1 ? sx0 : sx1) - halfW;
  const segMaxX = (sx0 > sx1 ? sx0 : sx1) + halfW;
  const segMinY = (sy0 < sy1 ? sy0 : sy1) - halfW;
  const segMaxY = (sy0 > sy1 ? sy0 : sy1) + halfW;
  const clippedMinX = segMinX > clipBounds.minX ? segMinX : clipBounds.minX;
  const clippedMaxX = segMaxX < clipBounds.maxX ? segMaxX : clipBounds.maxX;
  const clippedMinY = segMinY > clipBounds.minY ? segMinY : clipBounds.minY;
  const clippedMaxY = segMaxY < clipBounds.maxY ? segMaxY : clipBounds.maxY;
  const clippedMaxCoord = Math.max(
    Math.abs(clippedMinX),
    Math.abs(clippedMaxX),
    Math.abs(clippedMinY),
    Math.abs(clippedMaxY),
  );
  const needsF32DegenCheck =
    hasFastTri && clippedMaxCoord <= MAX_F32_DEGEN_CHECK_COORD;
  const needsF32OverflowCheck = clippedMaxCoord > MAX_F32_FINITE_COORD;
  if (needsF32DegenCheck || needsF32OverflowCheck) {
    const sdx = sx1 - sx0;
    const sdy = sy1 - sy0;
    const sLen = Math.hypot(sdx, sdy);
    if (!Number.isFinite(sLen) || !(sLen > 3.1622776601683795e-5) || !(sLen * width > 1e-6)) {
      return false;
    }
    const nx = (-sdy / sLen) * halfW;
    const ny = (sdx / sLen) * halfW;
    return fillClippedQuadBatched(
      g,
      sx0 + nx,
      sy0 + ny,
      sx1 + nx,
      sy1 + ny,
      sx1 - nx,
      sy1 - ny,
      sx0 - nx,
      sy0 - ny,
      color,
      alpha,
      scratch,
      clipBounds.minX,
      clipBounds.maxX,
      clipBounds.minY,
      clipBounds.maxY,
      hasFastTri,
      true,
    );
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
      true,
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
      true,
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
let telegraphProbeHasF32Area = false;
let telegraphProbeMaxAbs = 0;
const TELEGRAPH_PROBE_BATCH_SCRATCH: FillStyleBatchScratch = createFillStyleBatchScratch();
const TELEGRAPH_PROBE_WEBGL_GFX: TelegraphGraphicsLike = {
  fillStyle() {},
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
    telegraphProbeHit = true;
    const ax0 = x0 < 0 ? -x0 : x0;
    const ay0 = y0 < 0 ? -y0 : y0;
    const ax1 = x1 < 0 ? -x1 : x1;
    const ay1 = y1 < 0 ? -y1 : y1;
    const ax2 = x2 < 0 ? -x2 : x2;
    const ay2 = y2 < 0 ? -y2 : y2;
    if (ax0 > telegraphProbeMaxAbs) telegraphProbeMaxAbs = ax0;
    if (ay0 > telegraphProbeMaxAbs) telegraphProbeMaxAbs = ay0;
    if (ax1 > telegraphProbeMaxAbs) telegraphProbeMaxAbs = ax1;
    if (ay1 > telegraphProbeMaxAbs) telegraphProbeMaxAbs = ay1;
    if (ax2 > telegraphProbeMaxAbs) telegraphProbeMaxAbs = ax2;
    if (ay2 > telegraphProbeMaxAbs) telegraphProbeMaxAbs = ay2;
    if (!telegraphProbeHasF32Area) {
      const fx0 = Math.fround(x0);
      const fy0 = Math.fround(y0);
      const fx1 = Math.fround(x1);
      const fy1 = Math.fround(y1);
      const fx2 = Math.fround(x2);
      const fy2 = Math.fround(y2);
      if (Math.abs((fx1 - fx0) * (fy2 - fy0) - (fy1 - fy0) * (fx2 - fx0)) > 0) {
        telegraphProbeHasF32Area = true;
      }
    }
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

function canCueRoughlyOverlapClip(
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
  if (kind === 'lane_charge') {
    const halfW = width * 0.5 + 2.4 + 0.6 * urgencyWeight;
    const yPad = 14 + 0.4 * urgencyWeight;
    const botY = y + laneLength;
    if (!Number.isFinite(halfW) || !Number.isFinite(botY)) {
      return false;
    }
    const xSlop = Math.abs(x) * 1e-12 + halfW * 1e-12;
    const ySlop = Math.abs(y) * 1e-12 + Math.abs(botY) * 1e-12 + yPad * 1e-12;
    return (
      x + halfW + xSlop > minX &&
      x - halfW - xSlop < maxX &&
      botY + yPad + ySlop > minY &&
      y - yPad - ySlop < maxY
    );
  }
  const ext =
    kind === 'area_blast'
      ? radius + 6 + (2.4 + 0.6 * urgencyWeight) * SEC_16
      : radius + 18 + (2.2 + 0.55 * urgencyWeight) * SEC_8;
  if (!Number.isFinite(ext)) {
    return false;
  }
  const slop = Math.abs(x) * 1e-12 + Math.abs(y) * 1e-12 + ext * 1e-12;
  return (
    x + ext + slop > minX &&
    x - ext - slop < maxX &&
    y + ext + slop > minY &&
    y - ext - slop < maxY
  );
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
  // At high coordinate magnitudes (|coord| > 65_536) or sub-0.05px lane_charge spans, defer to the
  // exact foreground probe so WebGL Float32 / Float64 ULP collapse cannot skip Pass-2 foreground
  // while still emitting Pass-1 padded dark backing.
  if (
    !(Math.abs(x) <= STRICT_INSIDE_MAX_COORD) ||
    !(Math.abs(y) <= STRICT_INSIDE_MAX_COORD) ||
    !(radius <= STRICT_INSIDE_MAX_COORD) ||
    !(width <= STRICT_INSIDE_MAX_COORD) ||
    !(laneLength <= STRICT_INSIDE_MAX_COORD)
  ) {
    return false;
  }
  if (kind === 'lane_charge') {
    if (laneLength < 0.05) {
      return false;
    }
    const halfW = width * 0.5 + (2.4 + 0.6 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX);
    const yPad = 2.0 + 0.4 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX;
    const botY = y + laneLength;
    return (
      Number.isFinite(halfW) &&
      Math.abs(x) + halfW <= STRICT_INSIDE_MAX_COORD &&
      Math.abs(y - yPad) <= STRICT_INSIDE_MAX_COORD &&
      Math.abs(botY + yPad) <= STRICT_INSIDE_MAX_COORD &&
      x - halfW >= minX &&
      x + halfW <= maxX &&
      y - yPad >= minY &&
      botY + yPad <= maxY
    );
  }
  const padExtent =
    kind === 'area_blast'
      ? radius + 6 + (2.4 + 0.6 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX) * SEC_16
      : radius + 18 + (2.2 + 0.55 * urgencyWeight + TELEGRAPH_BACKING_PAD_PX) * SEC_8;
  return (
    Number.isFinite(padExtent) &&
    Math.abs(x) + padExtent <= STRICT_INSIDE_MAX_COORD &&
    Math.abs(y) + padExtent <= STRICT_INSIDE_MAX_COORD &&
    x - padExtent >= minX &&
    x + padExtent <= maxX &&
    y - padExtent >= minY &&
    y + padExtent <= maxY
  );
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
      true,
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
        hasFastTri,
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
      true,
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
      hasFastTri,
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
      hasFastTri,
    )
  ) {
    emitted = true;
  }

  // 2. Compact horizontal corner end-brackets framing origin & impact boundary
  const capLen = Math.min(halfW * 0.46, 12);
  if (capLen >= 2) {
    for (let row = 0; row < 2; row += 1) {
      const capY = row === 0 ? topY : botY;
      if (fillPaddedSegmentBatched(g, leftX, capY, leftX + capLen, capY, capW, endPad, color, alpha, scratch, clipBounds, hasFastTri)) emitted = true;
      if (fillPaddedSegmentBatched(g, rightX - capLen, capY, rightX, capY, capW, endPad, color, alpha, scratch, clipBounds, hasFastTri)) emitted = true;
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
  throttledCalm = false,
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

  // Cooldown-throttled calm cues omit inner diamond/dot/arrow so no sub-primitive can double-composite.
  if (throttledCalm) {
    return emitted;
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
      true,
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
      true,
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
      hasFastTri,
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
      hasFastTri,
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
      hasFastTri,
    )
  ) {
    emitted = true;
  }

  return emitted;
}

function emitCuePass(
  g: TelegraphGraphicsLike,
  kind: TelegraphKind,
  x: number,
  y: number,
  radius: number,
  width: number,
  laneLength: number,
  progress: number,
  incomingAngle: number,
  urgencyWeight: number,
  isBacking: boolean,
  color: number,
  alpha: number,
  scratch: FillStyleBatchScratch,
  clipBounds: TelegraphClipBounds,
  hasFastTri: boolean,
  throttledCalm = false,
): boolean {
  if (kind === 'area_blast') {
    return emitAreaBlastPass(g, x, y, radius, progress, urgencyWeight, isBacking, color, alpha, scratch, clipBounds, hasFastTri);
  }
  if (kind === 'lane_charge') {
    return emitLaneChargePass(g, x, y, width, laneLength, progress, urgencyWeight, isBacking, color, alpha, scratch, clipBounds, hasFastTri);
  }
  return emitRangedDropPass(
    g,
    x,
    y,
    radius,
    progress,
    incomingAngle,
    urgencyWeight,
    isBacking,
    color,
    alpha,
    scratch,
    clipBounds,
    hasFastTri,
    throttledCalm,
  );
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
  if (
    g == null ||
    typeof g !== 'object' ||
    spec == null ||
    typeof spec !== 'object' ||
    options == null ||
    typeof options !== 'object' ||
    options.clipBounds == null ||
    typeof options.clipBounds !== 'object'
  ) {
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
  const isThrottledCalm = spec.throttled === true;
  const effectiveFlashVisible = !isThrottledCalm && options.flashVisible === true;
  const effectiveDrawBacking = drawBacking && !isThrottledCalm;
  if (!effectiveDrawBacking && !drawForeground) {
    return false;
  }
  const tone = fillTelegraphTone(
    INTERNAL_TONE_SCRATCH,
    kind,
    urgency,
    spec.progress,
    effectiveFlashVisible,
    isThrottledCalm ? 0 : options.flashIntensity,
    options.timeMs,
    reducedMotion,
    rawAlpha,
  );
  if (!(tone.fgAlpha > 0) || !(tone.backingAlpha > 0)) {
    return false;
  }

  // O(1) outer-AABB reject + exact zero-GC foreground probe for straddling cues before Pass 1 backing:
  // guarantees 100% mathematical iff between Pass 1 #0d1015 backing and Pass 2 bright foreground
  // across every corner, chamfer, end-cap, and tilted arrowhead angle on both WebGL and Canvas2D.
  if (
    !canCueRoughlyOverlapClip(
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
    return false;
  }

  const cueStrictlyInside = isCueStrictlyInsideClip(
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
  );
  const needsUltraHighCoordF32Guard =
    hasFastTri &&
    !cueStrictlyInside &&
    (Math.abs(spec.x) > MAX_F32_DEGEN_CHECK_COORD ||
      Math.abs(spec.y) > MAX_F32_DEGEN_CHECK_COORD ||
      radius > MAX_F32_DEGEN_CHECK_COORD ||
      width > MAX_F32_DEGEN_CHECK_COORD ||
      laneLength > MAX_F32_DEGEN_CHECK_COORD ||
      Math.abs(minX) > MAX_F32_DEGEN_CHECK_COORD ||
      Math.abs(maxX) > MAX_F32_DEGEN_CHECK_COORD ||
      Math.abs(minY) > MAX_F32_DEGEN_CHECK_COORD ||
      Math.abs(maxY) > MAX_F32_DEGEN_CHECK_COORD);

  let backingUsePad = true;

  if ((effectiveDrawBacking && !cueStrictlyInside) || needsUltraHighCoordF32Guard) {
    telegraphProbeHit = false;
    telegraphProbeHasF32Area = false;
    telegraphProbeMaxAbs = 0;
    resetFillStyleBatch(TELEGRAPH_PROBE_BATCH_SCRATCH);
    emitCuePass(
      hasFastTri ? TELEGRAPH_PROBE_WEBGL_GFX : TELEGRAPH_PROBE_CANVAS2D_GFX,
      kind,
      spec.x,
      spec.y,
      radius,
      width,
      laneLength,
      spec.progress,
      incomingAngle,
      tone.urgencyWeight,
      false,
      tone.fgColor,
      tone.fgAlpha,
      TELEGRAPH_PROBE_BATCH_SCRATCH,
      clipBounds,
      hasFastTri,
      isThrottledCalm,
    );
    if (!telegraphProbeHit) {
      return false;
    }
    if (hasFastTri && !telegraphProbeHasF32Area) {
      if (telegraphProbeMaxAbs > MAX_F32_DEGEN_CHECK_COORD) {
        // In (1e11, 3.4e38], reject cues whose foreground collapses to zero Float32 area while
        // Pass-1 padded backing crosses a Float32 ULP midpoint and would draw a giant orphan dark
        // bar (R147-1), while preserving float64 parity cues where both passes collapse identically.
        telegraphProbeHit = false;
        telegraphProbeHasF32Area = false;
        telegraphProbeMaxAbs = 0;
        resetFillStyleBatch(TELEGRAPH_PROBE_BATCH_SCRATCH);
        emitCuePass(
          TELEGRAPH_PROBE_WEBGL_GFX,
          kind,
          spec.x,
          spec.y,
          radius,
          width,
          laneLength,
          spec.progress,
          incomingAngle,
          tone.urgencyWeight,
          true,
          tone.backingColor,
          tone.backingAlpha,
          TELEGRAPH_PROBE_BATCH_SCRATCH,
          clipBounds,
          true,
          isThrottledCalm,
        );
        if (telegraphProbeHasF32Area) {
          return false;
        }
      } else {
        // For extreme preClipMaxAbs > 1e8 grazing cues whose clipped vertices lie within [-1e11, 1e11]
        // and whose Pass-2 foreground collapses to zero Float32 area (e.g. R110 Repro D1 float64 ULP
        // overshoot), suppress Pass-1 backing padding so Pass-1 matches Pass-2's exact zero-Float32-area
        // silhouette (bkF32Pos === 0: zero orphan #0d1015 dark bar on WebGL GPU).
        backingUsePad = false;
      }
    }
  }

  let scratch: FillStyleBatchScratch;
  if (
    options.batchScratch != null &&
    typeof options.batchScratch === 'object' &&
    !Array.isArray(options.batchScratch)
  ) {
    scratch = options.batchScratch;
  } else {
    resetFillStyleBatch(INTERNAL_BATCH_SCRATCH);
    scratch = INTERNAL_BATCH_SCRATCH;
  }

  let emitted = false;

  // Pass 1: Strict Plan-A dark backing (#0d1015) emitted BEFORE any bright foreground triangle
  if (
    effectiveDrawBacking &&
    emitCuePass(
      g,
      kind,
      spec.x,
      spec.y,
      radius,
      width,
      laneLength,
      spec.progress,
      incomingAngle,
      tone.urgencyWeight,
      backingUsePad,
      tone.backingColor,
      tone.backingAlpha,
      scratch,
      clipBounds,
      hasFastTri,
      isThrottledCalm,
    )
  ) {
    emitted = true;
  }

  // Pass 2: Bright WCAG-verified foreground geometry
  if (
    drawForeground &&
    emitCuePass(
      g,
      kind,
      spec.x,
      spec.y,
      radius,
      width,
      laneLength,
      spec.progress,
      incomingAngle,
      tone.urgencyWeight,
      false,
      tone.fgColor,
      tone.fgAlpha,
      scratch,
      clipBounds,
      hasFastTri,
      isThrottledCalm,
    )
  ) {
    emitted = true;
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
  clipBounds: null as unknown as TelegraphClipBounds,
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
  passMode: TelegraphPassMode = 'both',
): number {
  if (
    g == null ||
    typeof g !== 'object' ||
    specs == null ||
    typeof specs !== 'object' ||
    clipBounds == null ||
    typeof clipBounds !== 'object' ||
    !Number.isFinite(count) ||
    !(count > 0)
  ) {
    return 0;
  }
  const rawLen = specs.length;
  if (typeof rawLen !== 'number' || !Number.isFinite(rawLen) || !(rawLen > 0)) {
    return 0;
  }
  const n = Math.min(Math.floor(count), Math.floor(rawLen), MAX_TELEGRAPH_BATCH_COUNT);
  if (n <= 0) {
    return 0;
  }
  const drawBacking = passMode === 'both' || passMode === 'backing';
  const drawForeground = passMode === 'both' || passMode === 'foreground';
  if (!drawBacking && !drawForeground) {
    return 0;
  }

  resetFillStyleBatch(INTERNAL_BATCH_SCRATCH);
  INTERNAL_BATCH_PASS_OPTS.clipBounds = clipBounds;
  INTERNAL_BATCH_PASS_OPTS.flashVisible = flashVisible === true;
  INTERNAL_BATCH_PASS_OPTS.flashIntensity = flashIntensity;
  INTERNAL_BATCH_PASS_OPTS.timeMs = timeMs;
  INTERNAL_BATCH_PASS_OPTS.reducedMotion = reducedMotion === true;
  INTERNAL_BATCH_PASS_OPTS.batchScratch = INTERNAL_BATCH_SCRATCH;

  let backingDrawnCount = 0;
  if (drawBacking) {
    // Pass 1: Emit ALL #0d1015 dark backing across every cue in the batch first
    INTERNAL_BATCH_PASS_OPTS.passMode = 'backing';
    for (let i = 0; i < n; i += 1) {
      const spec = specs[i];
      if (spec && drawTelegraphCue(g, spec, INTERNAL_BATCH_PASS_OPTS)) {
        backingDrawnCount += 1;
      }
    }
  }

  let fgDrawnCount = 0;
  if (drawForeground) {
    // Pass 2: Emit ALL bright foreground cues on top of the complete backing layer
    INTERNAL_BATCH_PASS_OPTS.passMode = 'foreground';
    for (let i = 0; i < n; i += 1) {
      const spec = specs[i];
      if (spec && drawTelegraphCue(g, spec, INTERNAL_BATCH_PASS_OPTS)) {
        fgDrawnCount += 1;
      }
    }
  }

  return drawForeground ? fgDrawnCount : backingDrawnCount;
}
