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
const MAX_SAFE_RADIUS = 1e4;
const MAX_SAFE_TICKS = 1e6;
const MAX_SAFE_HP = 1e12;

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

function resolveEffectiveFlash(accessibility: AccessibilitySettings | null | undefined): number {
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
  const ax = x0 - nx;
  const ay = y0 - ny;
  const bx = x0 + nx;
  const by = y0 + ny;
  const cx = x1 + nx;
  const cy = y1 + ny;
  const ex = x1 - nx;
  const ey = y1 - ny;

  if (fastWebGL) {
    const wg = g as GraphicsLike;
    fillClippedTriangle(wg, ax, ay, bx, by, cx, cy, minX, maxX, minY, maxY);
    fillClippedTriangle(wg, ax, ay, cx, cy, ex, ey, minX, maxX, minY, maxY);
    return;
  }
  fillClippedQuadCanvas2D(g, ax, ay, bx, by, cx, cy, ex, ey, minX, maxX, minY, maxY);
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
    telegraph === null ||
    telegraph === undefined ||
    !telegraph.active ||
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
  const flashT = resolveEffectiveFlash(accessibility);
  const safeTimeSec =
    Number.isFinite(visualTimeMs) && Math.abs(visualTimeMs) <= 1e12
      ? (visualTimeMs * 0.001) % 600
      : 0;
  // Smooth 1.5 Hz (< 2.0 Hz WCAG safe) breathing factor in [0, 1]; strictly 0 (steady geometry) when Flash-OFF
  const pulse01 =
    flashT > 0 ? 0.5 + 0.5 * Math.sin(safeTimeSec * TWO_PI * EMBER_SPITTER_PULSE_HZ) : 0;
  // Modulate sac swell proportionally by flashT (steady geometry at 0 and smooth ramp 0 -> 1)
  const sacPulseScale = 1 + pulse01 * flashT * (0.06 + 0.06 * charge);

  const bracketColor =
    flashT > 0
      ? lerpColorHex(EMBER_SPITTER_BRACKET_STEADY_HEX, EMBER_SPITTER_BRACKET_FLASH_HEX, flashT)
      : EMBER_SPITTER_BRACKET_STEADY_HEX;
  const sacColor =
    flashT > 0
      ? lerpColorHex(EMBER_SPITTER_SAC_STEADY_HEX, EMBER_SPITTER_SAC_FLASH_HEX, flashT)
      : EMBER_SPITTER_SAC_STEADY_HEX;
  const imminentColor =
    flashT > 0
      ? lerpColorHex(EMBER_SPITTER_IMMINENT_STEADY_HEX, EMBER_SPITTER_IMMINENT_FLASH_HEX, flashT)
      : EMBER_SPITTER_IMMINENT_STEADY_HEX;

  const bracketAlpha = clamp(0.76 + 0.14 * charge + 0.08 * flashT, 0.72, 0.98);
  const backingAlpha = clamp(0.78 + 0.12 * charge, 0.74, 0.92);

  // 1. Contracting 4-corner acid reticle brackets (1.48r -> 0.96r)
  const reticleR = radius * lerp(RETICLE_START_SCALE, RETICLE_END_SCALE, charge);
  const halfArm = clamp(radius * (0.28 + 0.1 * charge), 3.2, 12);
  const strokeHalfW = clamp(radius * 0.075, 0.95, 1.9);
  const backHalfW = strokeHalfW + 1.05;

  // Dark backing pass
  g.fillStyle(EMBER_SPITTER_BACKING_HEX, backingAlpha);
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
      backHalfW,
      minX,
      maxX,
      minY,
      maxY,
    );
  }

  // Foreground toxic-emerald bracket pass
  g.fillStyle(bracketColor, bracketAlpha);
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

  // 2. Swelling lower-thorax acid sac (sits inside front-lower silhouette)
  const sacCy = cy + radius * 0.34;
  const sacRx = radius * (0.24 + 0.2 * charge) * sacPulseScale;
  const sacRy = radius * (0.2 + 0.18 * charge) * sacPulseScale;
  const sacAlpha = clamp(0.8 + 0.12 * charge + 0.06 * flashT, 0.78, 0.98);

  g.fillStyle(EMBER_SPITTER_BACKING_HEX, backingAlpha);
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

  g.fillStyle(sacColor, sacAlpha);
  fillClippedHexDisk(g, fastWebGL, cx, sacCy, sacRx, sacRy, minX, maxX, minY, maxY);

  // 3. Imminent lock-on downward acid-jet tip (last ~0.15s, length <= 0.75r)
  if (telegraph.imminent) {
    const immT = clamp01(
      (charge - EMBER_SPITTER_IMMINENT_RATIO) / (1 - EMBER_SPITTER_IMMINENT_RATIO),
    );
    const tipBaseY = cy + radius * 0.76;
    const tipLen = radius * lerp(0.42, IMMINENT_TIP_MAX_SCALE, immT);
    const tipHalfW = radius * lerp(0.22, 0.32, immT);
    const tipY = tipBaseY + tipLen;
    const tipAlpha = clamp(0.84 + 0.08 * immT + 0.08 * flashT, 0.82, 1);

    g.fillStyle(EMBER_SPITTER_BACKING_HEX, 0.9);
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

    g.fillStyle(imminentColor, tipAlpha);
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
