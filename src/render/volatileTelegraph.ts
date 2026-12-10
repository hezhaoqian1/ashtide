/**
 * Pure, zero-GC, read-only breach countdown telegraph visualizer for volatile self-destruct
 * ashers (`flare-skitter` / `selfDestructOnAttack === true`).
 * Renderer-agnostic, zero-DOM, deterministic imports; zero strokePath calls on
 * WebGL or Canvas2D, 100% clipped to `clipBounds` and `y <= Math.min(clipBounds.maxY, defenseLineY)`
 * (including Boss HP Bar / Law Badge clearance), WCAG 1.4.11 (>= 3.0:1 across all 4 asphalt
 * surfaces plus 1x/2x `ash-warder` teal aura), strictly monotonic Flash-OFF..ON luminance,
 * continuous pulse strictly < 2.0 Hz (1.6 Hz) with completely steady Flash-OFF geometry & tone.
 */

import {
  DEFAULT_ACCESSIBILITY,
  clamp,
  clamp01,
  lerp,
  type AccessibilitySettings,
} from './config';
import {
  fillClippedQuadCanvas2D,
  fillClippedTriangleCanvas2D,
  type AshlingVisualGraphicsLike,
} from './ashlingVisuals';
import {
  fillClippedTriangle,
  type GraphicsLike,
  type TurretClipBounds,
} from './turretVisuals';

/** Reference asphalt tone used for WCAG 1.4.11 contrast checks. */
export const VOLATILE_TELEGRAPH_ASPHALT_HEX = 0x25282f;
/** Highway top engage line matching `TOP_ENGAGE_Y` in sim constants. */
export const VOLATILE_TELEGRAPH_TOP_ENGAGE_Y = 74;
/** Default forward speed (px/s) matching `flare-skitter` data spec. */
export const VOLATILE_DEFAULT_SPEED_PX_S = 112;
/** Minimum clamped base speed (px/s) for volatile breach ETA calculation. */
export const VOLATILE_SPEED_MIN_PX_S = 20;
/** Maximum clamped base speed (px/s) for volatile breach ETA calculation. */
export const VOLATILE_SPEED_MAX_PX_S = 400;
/** Minimum clamped snare speed multiplier. */
export const VOLATILE_SNARE_MIN = 0.15;
/** Maximum clamped snare speed multiplier. */
export const VOLATILE_SNARE_MAX = 1;
/** Floor for effective forward speed (px/s) under heavy snare. */
export const VOLATILE_EFF_SPEED_MIN_PX_S = 18;
/** Pre-breach lead time in seconds (~2.2s approach span). */
export const VOLATILE_LEAD_TIME_SEC = 2.2;
/** Minimum breach telegraph distance span in px. */
export const VOLATILE_WINDOW_MIN_PX = 180;
/** Maximum breach telegraph distance span in px. */
export const VOLATILE_WINDOW_MAX_PX = 260;
/** Urgency threshold where forward breach dashes and defense-line landing diamond appear. */
export const VOLATILE_LANE_URGENCY_MIN = 0.3;
/** Urgency threshold entering final imminent lock-on priority (~0.6s remaining). */
export const VOLATILE_IMMINENT_URGENCY = 0.72;
/** Outer bracket radius scale at urgency = 0. */
export const VOLATILE_BRACKET_START_SCALE = 1.56;
/** Tightened bracket radius scale at urgency = 1. */
export const VOLATILE_BRACKET_END_SCALE = 1.04;
/** Smooth breathing pulse frequency in Hz (strictly < 2.0 Hz WCAG 2.1 SC 2.3.1 ceiling). */
export const VOLATILE_TELEGRAPH_PULSE_HZ = 1.6;

/** Dark backing outline for high contrast over asphalt surfaces and 1x/2x `ash-warder` aura. */
export const VOLATILE_BACKING_HEX = 0x0d1015;
/** Steady (Flash-OFF) warm golden-amber foreground for brackets, dashes & landing diamond. */
export const VOLATILE_AMBER_STEADY_HEX = 0xd99226;
/** Flash-ON peak warm golden-amber foreground (strictly brighter than steady). */
export const VOLATILE_AMBER_FLASH_HEX = 0xfba83c;
/** Steady (Flash-OFF) imminent lock-on gold foreground for inner ring & twin sprint arrows. */
export const VOLATILE_IMMINENT_STEADY_HEX = 0xf59e0b;
/** Flash-ON peak imminent lock-on gold foreground (strictly brighter than steady). */
export const VOLATILE_IMMINENT_FLASH_HEX = 0xfde047;

export interface VolatileTelegraphAsherLike {
  readonly kind: string;
  readonly isBoss?: boolean | undefined;
  readonly selfDestructOnAttack?: boolean | undefined;
  readonly hp: number;
  readonly y: number;
  readonly radius: number;
  readonly speed?: number | undefined;
  readonly snareTicksLeft?: number | undefined;
  readonly snareSpeedMult?: number | undefined;
  readonly quenchSlowTicksLeft?: number | undefined;
  readonly quenchSlowSpeedMult?: number | undefined;
  readonly kbResist?: number | undefined;
  readonly phaseTransitionTicks?: number | undefined;
  readonly chargeInterruptStaggerTicks?: number | undefined;
}

export interface VolatileBreachTelegraphState {
  readonly active: boolean;
  readonly urgency: number;
  readonly imminent: boolean;
  readonly etaSec: number;
  readonly distToDefensePx: number;
}

export interface MutableVolatileBreachTelegraphState {
  active: boolean;
  urgency: number;
  imminent: boolean;
  etaSec: number;
  distToDefensePx: number;
}

const TWO_PI = Math.PI * 2;
const MAX_SAFE_COORD_ABS = 1e6;
const MAX_SAFE_RADIUS = 1e4;
const MAX_SAFE_TICKS = 1e6;
const MAX_SAFE_HP = 1e12;
const MAX_SAFE_TIME_MS = 1e12;
const MAX_LAW_SPEED_MULT = 2.5;

// Precomputed 4 diagonal corner directions (NE, SE, SW, NW) — strictly zero-GC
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

// Precomputed 6-sided unit ring vertices for compact imminent inner ring — strictly zero-GC
const INNER_RING_COS = new Float64Array([
  1,
  0.5,
  -0.5,
  -1,
  -0.5,
  0.5,
]);
const INNER_RING_SIN = new Float64Array([
  0,
  0.8660254037844386,
  0.8660254037844386,
  0,
  -0.8660254037844386,
  -0.8660254037844386,
]);

export function createVolatileBreachTelegraphScratch(): MutableVolatileBreachTelegraphState {
  return {
    active: false,
    urgency: 0,
    imminent: false,
    etaSec: 0,
    distToDefensePx: 0,
  };
}

function resetVolatileTelegraphOut(
  out: MutableVolatileBreachTelegraphState,
): VolatileBreachTelegraphState {
  out.active = false;
  out.urgency = 0;
  out.imminent = false;
  out.etaSec = 0;
  out.distToDefensePx = 0;
  return out;
}

/**
 * Zero-GC safe flash intensity resolver matching `normalizeAccessibility` semantics:
 * fails closed to `0` (identical to Flash-OFF) on `null`/`undefined`, `flashEnabled === false`,
 * `<= 0`, `NaN`, `±Infinity`, or extreme magnitudes (`> 1e6` such as `±1e308`).
 */
export function resolveSafeFlash(
  accessibility: AccessibilitySettings | null | undefined,
): number {
  if (
    accessibility === null ||
    accessibility === undefined ||
    !accessibility.flashEnabled ||
    !Number.isFinite(accessibility.flashIntensity) ||
    accessibility.flashIntensity <= 0 ||
    accessibility.flashIntensity > MAX_SAFE_COORD_ABS
  ) {
    return 0;
  }
  return clamp01(accessibility.flashIntensity);
}

/**
 * Pure, zero-GC, read-only breach countdown evaluator for volatile self-destruct units
 * (`selfDestructOnAttack === true` or `kind === 'flare-skitter'`).
 * Fails closed (`active = false`) for Bosses, dead/non-volatile/un-engaged/past-line units,
 * phase-transitioning units, or any non-finite / out-of-range (`±1e308`) numeric input.
 */
export function computeVolatileBreachTelegraph(
  asher: VolatileTelegraphAsherLike | null | undefined,
  defenseLineY: number,
  out: MutableVolatileBreachTelegraphState,
  topEngageY = VOLATILE_TELEGRAPH_TOP_ENGAGE_Y,
  lawNonBossSpeedMult = 1,
): VolatileBreachTelegraphState {
  if (
    asher === null ||
    asher === undefined ||
    asher.isBoss === true ||
    !(asher.selfDestructOnAttack === true || asher.kind === 'flare-skitter') ||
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
    Math.abs(topEngageY) > MAX_SAFE_COORD_ABS ||
    !Number.isFinite(lawNonBossSpeedMult) ||
    lawNonBossSpeedMult <= 0 ||
    lawNonBossSpeedMult > MAX_SAFE_COORD_ABS
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.speed !== undefined &&
    (!Number.isFinite(asher.speed) || Math.abs(asher.speed) > MAX_SAFE_COORD_ABS || asher.speed <= 0)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.snareTicksLeft !== undefined &&
    (!Number.isFinite(asher.snareTicksLeft) || Math.abs(asher.snareTicksLeft) > MAX_SAFE_TICKS)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.snareSpeedMult !== undefined &&
    (!Number.isFinite(asher.snareSpeedMult) ||
      Math.abs(asher.snareSpeedMult) > MAX_SAFE_COORD_ABS)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.quenchSlowTicksLeft !== undefined &&
    (!Number.isFinite(asher.quenchSlowTicksLeft) ||
      Math.abs(asher.quenchSlowTicksLeft) > MAX_SAFE_TICKS)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.quenchSlowSpeedMult !== undefined &&
    (!Number.isFinite(asher.quenchSlowSpeedMult) ||
      Math.abs(asher.quenchSlowSpeedMult) > MAX_SAFE_COORD_ABS)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.kbResist !== undefined &&
    (!Number.isFinite(asher.kbResist) || Math.abs(asher.kbResist) > MAX_SAFE_COORD_ABS)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.phaseTransitionTicks !== undefined &&
    (!Number.isFinite(asher.phaseTransitionTicks) ||
      Math.abs(asher.phaseTransitionTicks) > MAX_SAFE_TICKS ||
      asher.phaseTransitionTicks > 0)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  if (
    asher.chargeInterruptStaggerTicks !== undefined &&
    (!Number.isFinite(asher.chargeInterruptStaggerTicks) ||
      Math.abs(asher.chargeInterruptStaggerTicks) > MAX_SAFE_TICKS ||
      asher.chargeInterruptStaggerTicks > 0)
  ) {
    return resetVolatileTelegraphOut(out);
  }

  // Must have entered the engageable corridor (y >= 74) and not yet crossed defenseLineY (y < defenseLineY)
  if (asher.y < topEngageY || asher.y >= defenseLineY) {
    return resetVolatileTelegraphOut(out);
  }

  const baseSpeed =
    asher.speed !== undefined
      ? clamp(asher.speed, VOLATILE_SPEED_MIN_PX_S, VOLATILE_SPEED_MAX_PX_S)
      : VOLATILE_DEFAULT_SPEED_PX_S;

  // Align 1:1 with sim/engine.ts:computeEffectiveSnareMult (snare + #23 quench slow + kbResist mitigation)
  const kbResist = asher.kbResist !== undefined ? clamp(asher.kbResist, 0, 1) : 0;
  let slowMult = 1;
  const snareActive =
    asher.snareTicksLeft !== undefined
      ? Math.trunc(asher.snareTicksLeft) > 0
      : asher.snareSpeedMult !== undefined && asher.snareSpeedMult < 1;
  if (snareActive && asher.snareSpeedMult !== undefined) {
    const rawSnare = clamp(asher.snareSpeedMult, VOLATILE_SNARE_MIN, VOLATILE_SNARE_MAX);
    slowMult = Math.min(slowMult, 1 - (1 - rawSnare) * (1 - 0.5 * kbResist));
  }
  const quenchActive =
    asher.quenchSlowTicksLeft !== undefined
      ? Math.trunc(asher.quenchSlowTicksLeft) > 0
      : asher.quenchSlowSpeedMult !== undefined && asher.quenchSlowSpeedMult < 1;
  if (quenchActive && asher.quenchSlowSpeedMult !== undefined) {
    const rawQuench = clamp(asher.quenchSlowSpeedMult, VOLATILE_SNARE_MIN, VOLATILE_SNARE_MAX);
    slowMult = Math.min(slowMult, 1 - (1 - rawQuench) * (1 - 0.5 * kbResist));
  }

  const safeLawMult = clamp(lawNonBossSpeedMult, 1, MAX_LAW_SPEED_MULT);
  const effSpeed = Math.max(VOLATILE_EFF_SPEED_MIN_PX_S, baseSpeed * slowMult * safeLawMult);

  const corridorSpanPx = Math.max(VOLATILE_WINDOW_MAX_PX, defenseLineY - topEngageY);
  const maxWindowPx = Math.min(corridorSpanPx, VOLATILE_WINDOW_MAX_PX * safeLawMult);
  const windowPx = clamp(
    effSpeed * VOLATILE_LEAD_TIME_SEC,
    VOLATILE_WINDOW_MIN_PX,
    maxWindowPx,
  );
  const distToDefensePx = defenseLineY - asher.y;
  if (!(distToDefensePx > 0) || distToDefensePx > windowPx) {
    return resetVolatileTelegraphOut(out);
  }

  const urgency = clamp01(1 - distToDefensePx / windowPx);
  out.active = true;
  out.urgency = urgency;
  out.imminent = urgency >= VOLATILE_IMMINENT_URGENCY;
  out.etaSec = distToDefensePx / effSpeed;
  out.distToDefensePx = distToDefensePx;
  return out;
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

function isValidClipBounds(bounds: TurretClipBounds | null | undefined): bounds is TurretClipBounds {
  return (
    bounds !== null &&
    bounds !== undefined &&
    Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.minY) &&
    Number.isFinite(bounds.maxY) &&
    Math.abs(bounds.minX) <= MAX_SAFE_COORD_ABS &&
    Math.abs(bounds.maxX) <= MAX_SAFE_COORD_ABS &&
    Math.abs(bounds.minY) <= MAX_SAFE_COORD_ABS &&
    Math.abs(bounds.maxY) <= MAX_SAFE_COORD_ABS &&
    bounds.minX < bounds.maxX &&
    bounds.minY < bounds.maxY
  );
}

function isFastWebGLGraphics(
  g: AshlingVisualGraphicsLike,
): g is AshlingVisualGraphicsLike & GraphicsLike {
  return typeof g.fillTriangle === 'function';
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
  if (fastWebGL) {
    fillClippedTriangle(g as GraphicsLike, x0, y0, x1, y1, x2, y2, minX, maxX, minY, maxY);
    return;
  }
  fillClippedTriangleCanvas2D(g, x0, y0, x1, y1, x2, y2, minX, maxX, minY, maxY);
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
  if (fastWebGL) {
    const wg = g as GraphicsLike;
    fillClippedTriangle(wg, x0, y0, x1, y1, x2, y2, minX, maxX, minY, maxY);
    fillClippedTriangle(wg, x0, y0, x2, y2, x3, y3, minX, maxX, minY, maxY);
    return;
  }
  fillClippedQuadCanvas2D(g, x0, y0, x1, y1, x2, y2, x3, y3, minX, maxX, minY, maxY);
}

function drawFourCornerBrackets(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  cx: number,
  cy: number,
  bracketR: number,
  armLen: number,
  halfW: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  const inwardBend = armLen * 0.28;
  for (let i = 0; i < 4; i += 1) {
    const dirX = BRACKET_DIR_COS[i]!;
    const dirY = BRACKET_DIR_SIN[i]!;
    const tx = -dirY;
    const ty = dirX;
    const midX = cx + dirX * bracketR;
    const midY = cy + dirY * bracketR;

    const o0x = midX + dirX * halfW;
    const o0y = midY + dirY * halfW;
    const i0x = midX - dirX * halfW;
    const i0y = midY - dirY * halfW;

    const bendX = dirX * inwardBend;
    const bendY = dirY * inwardBend;
    const armX = tx * armLen;
    const armY = ty * armLen;

    // Left chevron wing (o0 -> oL -> iL -> i0)
    fillClippedQuad(
      g,
      fastWebGL,
      o0x,
      o0y,
      o0x - armX - bendX,
      o0y - armY - bendY,
      i0x - armX - bendX,
      i0y - armY - bendY,
      i0x,
      i0y,
      minX,
      maxX,
      minY,
      maxY,
    );

    // Right chevron wing (o0 -> i0 -> iR -> oR) sharing seam (o0, i0) with zero overlap
    fillClippedQuad(
      g,
      fastWebGL,
      o0x,
      o0y,
      i0x,
      i0y,
      i0x + armX - bendX,
      i0y + armY - bendY,
      o0x + armX - bendX,
      o0y + armY - bendY,
      minX,
      maxX,
      minY,
      maxY,
    );
  }
}

function drawInnerHexRing(
  g: AshlingVisualGraphicsLike,
  fastWebGL: boolean,
  cx: number,
  cy: number,
  rIn: number,
  rOut: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): void {
  const safeIn = Math.max(0.5, rIn);
  if (!(rOut > safeIn)) {
    return;
  }
  for (let i = 0; i < 6; i += 1) {
    const j = i === 5 ? 0 : i + 1;
    const c0 = INNER_RING_COS[i]!;
    const s0 = INNER_RING_SIN[i]!;
    const c1 = INNER_RING_COS[j]!;
    const s1 = INNER_RING_SIN[j]!;
    fillClippedQuad(
      g,
      fastWebGL,
      cx + c0 * safeIn,
      cy + s0 * safeIn,
      cx + c0 * rOut,
      cy + s0 * rOut,
      cx + c1 * rOut,
      cy + s1 * rOut,
      cx + c1 * safeIn,
      cy + s1 * safeIn,
      minX,
      maxX,
      minY,
      maxY,
    );
  }
}

/**
 * Renders the zero-GC volatile self-destruct breach countdown telegraph:
 * 1. Contracting 4-corner warm-amber countdown brackets (`1.56r -> 1.04r`, dark `#0d1015` backing `alpha >= 0.88`);
 * 2. Forward breach dashes (2~3 segments) + inside-line warning diamond when `urgency >= 0.30`;
 * 3. Compact imminent inner hex ring + twin forward sprint arrows when `state.imminent === true` (`urgency >= 0.72`).
 * Emits 0 `strokePath` calls on both WebGL and Canvas2D and strictly clips to
 * `[clipBounds.minX, clipBounds.maxX] x [clipBounds.minY, Math.min(clipBounds.maxY, defenseLineY)]`.
 */
export function drawVolatileBreachTelegraph(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  defenseLineY: number,
  state: VolatileBreachTelegraphState,
  visualTimeMs: number,
  clipBounds: TurretClipBounds,
  accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
): void {
  if (
    !g ||
    state === null ||
    state === undefined ||
    !state.active ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(defenseLineY) ||
    !Number.isFinite(r) ||
    r <= 0 ||
    r > MAX_SAFE_RADIUS ||
    Math.abs(cx) > MAX_SAFE_COORD_ABS ||
    Math.abs(cy) > MAX_SAFE_COORD_ABS ||
    Math.abs(defenseLineY) > MAX_SAFE_COORD_ABS ||
    !isValidClipBounds(clipBounds)
  ) {
    return;
  }

  const minX = clipBounds.minX;
  const maxX = clipBounds.maxX;
  const minY = clipBounds.minY;
  const maxY = Math.min(clipBounds.maxY, defenseLineY);
  if (minY >= maxY) {
    return;
  }

  const urgency =
    Number.isFinite(state.urgency) && Math.abs(state.urgency) <= MAX_SAFE_COORD_ABS
      ? clamp01(state.urgency)
      : 0;
  const showLaneCue = urgency >= VOLATILE_LANE_URGENCY_MIN;

  const maxHalfX = r * (VOLATILE_BRACKET_START_SCALE + 0.45) + 18;
  if (cx + maxHalfX <= minX || cx - maxHalfX >= maxX) {
    return;
  }
  const topExtent = cy - maxHalfX;
  const bottomExtent = showLaneCue ? Math.max(cy + maxHalfX, defenseLineY) : cy + maxHalfX;
  if (topExtent >= maxY || bottomExtent <= minY) {
    return;
  }

  const fastWebGL = isFastWebGLGraphics(g);
  const flashT = resolveSafeFlash(accessibility);
  const hasValidTime = Number.isFinite(visualTimeMs) && Math.abs(visualTimeMs) <= MAX_SAFE_TIME_MS;
  const safeTimeSec = hasValidTime ? (visualTimeMs * 0.001) % 600 : 0;
  // Strictly < 2.0 Hz (1.6 Hz) pulse when Flash-ON; completely steady (0) when Flash-OFF or invalid time
  const pulse01 =
    flashT > 0 && hasValidTime
      ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * VOLATILE_TELEGRAPH_PULSE_HZ)
      : 0;

  const amberColor =
    flashT > 0
      ? lerpColorHex(VOLATILE_AMBER_STEADY_HEX, VOLATILE_AMBER_FLASH_HEX, flashT)
      : VOLATILE_AMBER_STEADY_HEX;
  const imminentColor =
    flashT > 0
      ? lerpColorHex(VOLATILE_IMMINENT_STEADY_HEX, VOLATILE_IMMINENT_FLASH_HEX, flashT)
      : VOLATILE_IMMINENT_STEADY_HEX;

  const backingAlpha = clamp(0.88 + 0.06 * urgency, 0.88, 0.94);
  const amberAlpha = clamp(0.88 + 0.04 * urgency + 0.08 * flashT, 0.88, 1);

  // 1. Contracting 4-corner countdown brackets (1.56r -> 1.04r)
  const bracketR = r * lerp(VOLATILE_BRACKET_START_SCALE, VOLATILE_BRACKET_END_SCALE, urgency);
  const armPulse = 1 + 0.08 * flashT * pulse01;
  const armLen = clamp(r * (0.28 + 0.08 * urgency), 3.4, 11.5) * armPulse;
  const strokeHalfW = clamp(r * 0.08, 1.05, 2.0);
  const backHalfW = strokeHalfW + 1.15;

  g.fillStyle(VOLATILE_BACKING_HEX, backingAlpha);
  drawFourCornerBrackets(
    g,
    fastWebGL,
    cx,
    cy,
    bracketR,
    armLen + 1.4,
    backHalfW,
    minX,
    maxX,
    minY,
    maxY,
  );

  g.fillStyle(amberColor, amberAlpha);
  drawFourCornerBrackets(
    g,
    fastWebGL,
    cx,
    cy,
    bracketR,
    armLen,
    strokeHalfW,
    minX,
    maxX,
    minY,
    maxY,
  );

  // 2. Forward breach dashes (2~3 short segments) + defense-line landing warning diamond (urgency >= 0.30)
  if (showLaneCue) {
    const diamondPulse = 1 + 0.12 * flashT * pulse01;
    const diamondHalfW = clamp(r * (0.44 + 0.16 * urgency), 5.0, 13.5) * diamondPulse;
    const diamondHalfH = clamp(r * (0.36 + 0.12 * urgency), 4.2, 11.0) * diamondPulse;
    const backPadY = 1.5;
    const backPadX = 1.8;
    // Keep the entire landing diamond (including dark backing apex) strictly inside y <= defenseLineY
    const diamondCy = defenseLineY - diamondHalfH - backPadY;

    const dashStartY = cy + r * 0.95;
    const dashEndY = diamondCy - diamondHalfH - 3.5;
    const dashSpanY = dashEndY - dashStartY;
    const dashHalfW = clamp(r * 0.11, 1.3, 2.4);
    const dashBackHalfW = dashHalfW + 1.15;
    const dashCount = dashSpanY >= 78 ? 3 : dashSpanY >= 24 ? 2 : dashSpanY >= 8 ? 1 : 0;

    // Backing pass for dashes + landing diamond
    g.fillStyle(VOLATILE_BACKING_HEX, backingAlpha);
    if (dashCount > 0) {
      const slotH = dashSpanY / dashCount;
      const dashLen = clamp(slotH * 0.54, 4.5, 16.0);
      const halfDashLen = dashLen * 0.5;
      for (let k = 0; k < dashCount; k += 1) {
        const segMidY = dashStartY + slotH * (k + 0.5);
        const y0 = segMidY - halfDashLen - 1.15;
        const y1 = segMidY + halfDashLen + 1.15;
        fillClippedQuad(
          g,
          fastWebGL,
          cx - dashBackHalfW,
          y0,
          cx + dashBackHalfW,
          y0,
          cx + dashBackHalfW,
          y1,
          cx - dashBackHalfW,
          y1,
          minX,
          maxX,
          minY,
          maxY,
        );
      }
    }

    fillClippedQuad(
      g,
      fastWebGL,
      cx,
      diamondCy - diamondHalfH - backPadY,
      cx + diamondHalfW + backPadX,
      diamondCy,
      cx,
      diamondCy + diamondHalfH + backPadY,
      cx - diamondHalfW - backPadX,
      diamondCy,
      minX,
      maxX,
      minY,
      maxY,
    );

    // Foreground amber pass for dashes + landing diamond
    g.fillStyle(amberColor, amberAlpha);
    if (dashCount > 0) {
      const slotH = dashSpanY / dashCount;
      const dashLen = clamp(slotH * 0.54, 4.5, 16.0);
      const halfDashLen = dashLen * 0.5;
      for (let k = 0; k < dashCount; k += 1) {
        const segMidY = dashStartY + slotH * (k + 0.5);
        const y0 = segMidY - halfDashLen;
        const y1 = segMidY + halfDashLen;
        fillClippedQuad(
          g,
          fastWebGL,
          cx - dashHalfW,
          y0,
          cx + dashHalfW,
          y0,
          cx + dashHalfW,
          y1,
          cx - dashHalfW,
          y1,
          minX,
          maxX,
          minY,
          maxY,
        );
      }
    }

    fillClippedQuad(
      g,
      fastWebGL,
      cx,
      diamondCy - diamondHalfH,
      cx + diamondHalfW,
      diamondCy,
      cx,
      diamondCy + diamondHalfH,
      cx - diamondHalfW,
      diamondCy,
      minX,
      maxX,
      minY,
      maxY,
    );
  }

  // 3. Imminent lock-on layer (state.imminent === true, urgency >= 0.72):
  //    compact inner hex ring + twin forward sprint arrows
  if (state.imminent) {
    const immT = clamp01(
      (urgency - VOLATILE_IMMINENT_URGENCY) / (1 - VOLATILE_IMMINENT_URGENCY),
    );
    const immAlpha = clamp(0.9 + 0.02 * immT + 0.08 * flashT, 0.9, 1);

    const ringPulse = 1 + 0.06 * flashT * pulse01;
    const ringR = r * lerp(0.86, 0.76, immT) * ringPulse;
    const ringHalfW = clamp(r * 0.075, 0.95, 1.8);
    const ringBackHalfW = ringHalfW + 1.05;

    const arrowPulse = 1 + 0.08 * flashT * pulse01;
    const pulseSlideY = flashT > 0 ? pulse01 * r * 0.14 * flashT : 0;
    const baseY1 = cy + r * 0.88 + pulseSlideY;
    const len1 = clamp(r * 0.34, 4.0, 8.5);
    const halfW1 = clamp(r * lerp(0.3, 0.38, immT), 3.6, 10.0) * arrowPulse;
    const tipY1 = baseY1 + len1;

    const baseY2 = tipY1 + clamp(r * 0.12, 1.6, 3.5);
    const len2 = len1 * 0.88;
    const halfW2 = halfW1 * 0.78;
    const tipY2 = baseY2 + len2;

    // Dark backing pass for inner ring + twin sprint arrows
    g.fillStyle(VOLATILE_BACKING_HEX, 0.92);
    drawInnerHexRing(
      g,
      fastWebGL,
      cx,
      cy,
      ringR - ringBackHalfW,
      ringR + ringBackHalfW,
      minX,
      maxX,
      minY,
      maxY,
    );
    fillClippedTri(
      g,
      fastWebGL,
      cx - halfW1 - 1.5,
      baseY1 - 1.0,
      cx + halfW1 + 1.5,
      baseY1 - 1.0,
      cx,
      tipY1 + 1.8,
      minX,
      maxX,
      minY,
      maxY,
    );
    fillClippedTri(
      g,
      fastWebGL,
      cx - halfW2 - 1.5,
      baseY2 - 1.0,
      cx + halfW2 + 1.5,
      baseY2 - 1.0,
      cx,
      tipY2 + 1.8,
      minX,
      maxX,
      minY,
      maxY,
    );

    // Foreground imminent gold pass for inner ring + twin sprint arrows
    g.fillStyle(imminentColor, immAlpha);
    drawInnerHexRing(
      g,
      fastWebGL,
      cx,
      cy,
      ringR - ringHalfW,
      ringR + ringHalfW,
      minX,
      maxX,
      minY,
      maxY,
    );
    fillClippedTri(
      g,
      fastWebGL,
      cx - halfW1,
      baseY1,
      cx + halfW1,
      baseY1,
      cx,
      tipY1,
      minX,
      maxX,
      minY,
      maxY,
    );
    fillClippedTri(
      g,
      fastWebGL,
      cx - halfW2,
      baseY2,
      cx + halfW2,
      baseY2,
      cx,
      tipY2,
      minX,
      maxX,
      minY,
      maxY,
    );
  }
}
