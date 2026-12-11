import type { RecoilTier, TurretDelivery } from '../data/types.ts';
import {
  fillPolyCanvas2DInterleaved,
  fillTriangleCanvas2D,
  hasCanvas2DPolyMethods,
  hasFastFillTriangle,
} from './canvas2dFallback';
import { clamp, clamp01, lerp } from './config';

/** Reference asphalt tone used for WCAG 1.4.11 contrast verification. */
export const TURRET_VISUALS_ASPHALT_HEX = 0x25282f;

export type ReturningBladePhase = 'outbound' | 'hover' | 'return';
export type DeliveryProjectilePassMode = 'both' | 'backing' | 'foreground';

/**
 * Minimal framework-light graphics surface structurally compatible with Phaser Graphics.
 * Deliberately excludes earcut/circle/rounded-rect/fillPath methods so every renderer
 * stays strictly zero-earcut and zero-allocation.
 */
export interface GraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(lineWidth: number, color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
  fillTriangle(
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
  strokePath(): unknown;
}

export interface DeliveryProjectileSnapshot {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly delivery?: TurretDelivery | undefined;
  readonly weaponId?: string | undefined;
  readonly isCrit?: boolean | undefined;
  readonly inRedline?: boolean | undefined;
  readonly piercedCount?: number | undefined;
  readonly bouncedCount?: number | undefined;
  /** Target landing X for delayed_mortar impact reticle. */
  readonly targetX?: number | undefined;
  /** Target landing Y for delayed_mortar impact reticle. */
  readonly targetY?: number | undefined;
  /** Exact detonation blast radius for delayed_mortar (or cutting width for returning_blade). */
  readonly blastRadius?: number | undefined;
  /** Normalized parabolic flight progress in [0, 1] for delayed_mortar. */
  readonly fuseProgress?: number | undefined;
  /** Sim Projectile alias for normalized parabolic flight progress in [0, 1]. */
  readonly mortarProgress?: number | undefined;
  /** Optional tick countdown alternative when fuseProgress is omitted. */
  readonly fuseTicksLeft?: number | undefined;
  /** Sim Projectile alias for remaining fuse ticks. */
  readonly fuseRemainingTicks?: number | undefined;
  /** Optional total fuse ticks alternative when fuseProgress is omitted. */
  readonly fuseTotalTicks?: number | undefined;
  /** Sim Projectile alias for total fuse ticks. */
  readonly fuseTicks?: number | undefined;
  /** Active phase for returning_blade ('outbound' | 'hover' | 'return'). */
  readonly bladePhase?: ReturningBladePhase | undefined;
  /** Alternate phase alias for returning_blade. */
  readonly phase?: ReturningBladePhase | undefined;
  readonly isHovering?: boolean | undefined;
  readonly isReturning?: boolean | undefined;
}

export interface BurnZoneSnapshot {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly remainingTicks: number;
  readonly maxTicks: number;
}

/** Axis-aligned clipping rectangle constraining rendered turret primitives (e.g. highway + HUD bounds). */
export interface TurretClipBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** Alias for burn-zone clipping callers. */
export type BurnZoneClipBounds = TurretClipBounds;

export interface TurretThermalVisualTone {
  readonly color: number;
  readonly alpha: number;
  readonly accentColor: number;
  readonly accentAlpha: number;
}

export interface BurnZoneVisualTone {
  readonly rimColor: number;
  readonly rimAlpha: number;
  readonly fleckColor: number;
  readonly fleckAlpha: number;
  readonly fade: number;
}

export interface TurretCameraShakePreset {
  /** Trauma added on firing (0 for rapid_stream to prevent sustained motion sickness). */
  readonly fireTrauma: number;
  /** Trauma added on impact or detonation (deepest for delayed_mortar blasts). */
  readonly impactTrauma: number;
  /** Whether impacts/detonations may use the heavy directional shake envelope. */
  readonly heavyImpact: boolean;
  /** Bounded peak offset in px (strictly <= 5.0 normal / <= 6.5 heavy). */
  readonly maxOffsetPx: number;
  /** Bounded camera roll in radians (0 for non-heavy, strictly <= 0.003 rad max). */
  readonly maxRotationRad: number;
}

export interface TurretFeelProfile {
  readonly delivery: TurretDelivery;
  readonly recoilTier: RecoilTier;
  /** Barrel recoil impulse in px (strictly <= TURRET_FEEL_SAFETY_CAPS.maxRecoilImpulsePx). */
  readonly recoilImpulsePx: number;
  /** Normalized hitstop scale in (0, 1] aligned to DESIGN.md [30..60ms] budget. */
  readonly hitstopMsScale: number;
  /** Target hitstop freeze duration in ms ([30..60ms]). */
  readonly targetHitstopMs: number;
  /** Anti-motion-sickness-capped camera shake preset. */
  readonly cameraShake: TurretCameraShakePreset;
}

export interface TurretHitstopTimings {
  readonly normalMs: number;
  readonly armoredMs: number;
  readonly critMs: number;
  readonly killMs: number;
}

export interface MutableTurretHitstopTimings {
  normalMs: number;
  armoredMs: number;
  critMs: number;
  killMs: number;
}

/** Anti-motion-sickness and tactile budget ceilings aligned with src/render/config.ts. */
export const TURRET_FEEL_SAFETY_CAPS = Object.freeze({
  maxRecoilImpulsePx: 14,
  minHitstopMs: 30,
  maxHitstopMs: 60,
  maxHitstopScale: 1.0,
  maxFireShakeTrauma: 0.32,
  maxDetonationShakeTrauma: 0.48,
  maxNormalShakeOffsetPx: 5.0,
  maxHeavyShakeOffsetPx: 6.5,
  maxShakeRotationRad: 0.003,
});

const TWO_PI = Math.PI * 2;
const GOLDEN_RATIO_CONJUGATE = 0.6180339887498949;
const MORTAR_RETICLE_PULSE_HZ = 1.45;
// 4-fold tooth-pass frequency = 4 * spinRateRadPerMs * 1000 / TWO_PI (< 3.0 Hz WCAG 2.1 SC 2.3.1):
// outbound: 0.0030 rad/ms -> 1.91 Hz; hot (hover/return): 0.0044 rad/ms -> 2.80 Hz
const BLADE_OUTBOUND_SPIN_RAD_PER_MS = 0.003;
const BLADE_HOT_SPIN_RAD_PER_MS = 0.0044;
const BACKING_TRIANGLE_PAD_PX = 1.2;
const BACKING_TRIANGLE_MAX_MITER = 16;
const MORTAR_FIN_BASE_RATIO = 1.45;
const MORTAR_FIN_TIP_RATIO = 0.4;
const MORTAR_FIN_HALF_WIDTH_RATIO = 0.92;
const SCATTER_DIAMOND_FRONT_RATIO = 1.35;
const SCATTER_DIAMOND_BACK_RATIO = 0.95;
const SCATTER_DIAMOND_HALF_W_RATIO = 0.85;
const SCATTER_DIAMOND_FRONT_SIDE = Math.hypot(
  SCATTER_DIAMOND_FRONT_RATIO,
  SCATTER_DIAMOND_HALF_W_RATIO,
);
const SCATTER_DIAMOND_BACK_SIDE = Math.hypot(
  SCATTER_DIAMOND_BACK_RATIO,
  SCATTER_DIAMOND_HALF_W_RATIO,
);
const SCATTER_DIAMOND_FRONT_EXTEND_PX =
  (BACKING_TRIANGLE_PAD_PX * SCATTER_DIAMOND_FRONT_SIDE) / SCATTER_DIAMOND_HALF_W_RATIO;
const SCATTER_DIAMOND_BACK_EXTEND_PX =
  (BACKING_TRIANGLE_PAD_PX * SCATTER_DIAMOND_BACK_SIDE) / SCATTER_DIAMOND_HALF_W_RATIO;
const SCATTER_DIAMOND_SIDE_LATERAL_EXTEND_PX =
  (BACKING_TRIANGLE_PAD_PX * (SCATTER_DIAMOND_FRONT_SIDE + SCATTER_DIAMOND_BACK_SIDE)) /
  (SCATTER_DIAMOND_FRONT_RATIO + SCATTER_DIAMOND_BACK_RATIO);
const SCATTER_DIAMOND_SIDE_AXIAL_SHIFT_PX =
  (BACKING_TRIANGLE_PAD_PX *
    (SCATTER_DIAMOND_BACK_RATIO * SCATTER_DIAMOND_FRONT_SIDE -
      SCATTER_DIAMOND_FRONT_RATIO * SCATTER_DIAMOND_BACK_SIDE)) /
  (SCATTER_DIAMOND_HALF_W_RATIO *
    (SCATTER_DIAMOND_FRONT_RATIO + SCATTER_DIAMOND_BACK_RATIO));
const BURN_ZONE_PULSE_HZ = 1.55;
const BURN_ZONE_FLECK_COUNT = 6;
const BURN_ZONE_SLAG_VEIN_COUNT = 4;
const BURN_ZONE_ORBIT_SPARK_COUNT = 5;

// 4 short staggered asymmetric kinked slag veins: [baseAngle, rStart, rMid, midAngleDelta, rEnd, endAngleDelta, coreW]
const BURN_SLAG_VEIN_TABLE = new Float64Array([
  0.26, 0.15, 0.42, 0.27, 0.66, -0.08, 1.85,
  1.88, 0.21, 0.44, -0.29, 0.61, 0.11, 1.6,
  3.62, 0.16, 0.39, 0.25, 0.68, -0.07, 1.75,
  5.14, 0.22, 0.45, -0.26, 0.58, 0.12, 1.5,
]);

// 5 orbiting/flickering crater ember sparks: [baseAngle, orbitRadiusFrac, angularVelRadPerSec, flickerHz (<2.0Hz), sizePx]
const BURN_ORBIT_SPARK_TABLE = new Float64Array([
  0.55, 0.26, 0.54, 1.18, 2.2,
  1.82, 0.4, -0.46, 1.36, 1.9,
  3.08, 0.52, 0.41, 1.52, 2.1,
  4.36, 0.64, -0.38, 1.66, 1.8,
  5.58, 0.74, 0.34, 1.78, 2.0,
]);

// Industrial heavy-metal chassis tones matching src/render/palette.ts.
const COLOR_PROJECTILE_CASING_DARK = 0x0d1015;
// Batched WCAG 1.4.11 dark backing underneath steady ground cues (>= 3.05:1 over 2x Bulwark/Warder & #bc8025)
const GROUND_CUE_BACKING_COLOR = COLOR_PROJECTILE_CASING_DARK;
const GROUND_CUE_BACKING_ALPHA = 0.85;
const GROUND_CUE_BACKING_PAD_PX = 2.0;
const COLOR_CHASSIS_DARK = 0x11151d;
const COLOR_CHASSIS_OUTLINE = 0x181c24;
const COLOR_CHASSIS_SHADOW = 0x2b3038;
const COLOR_CHASSIS_BASE = 0x4a525d;
const COLOR_CHASSIS_MID = 0x5d6775;
const COLOR_MORTAR_CASING = 0x687382;
const COLOR_CHASSIS_STEEL = 0x7e8896;
const COLOR_CHASSIS_BRIGHT = 0x9aa4b2;
const COLOR_DART_ALLOY = 0xb6c0ce;
const COLOR_CHASSIS_TRIM = 0xd9cbb5;

// Thermal & emissive pairs guaranteeing WCAG 1.4.11 >= 3.0:1 over #25282f
// AND strict channel-wise monotonicity steady <= flash so lum(0%) <= lum(50%) <= lum(100%).
const THERMAL_COOL_STEADY = 0x67b8e8;
const THERMAL_COOL_FLASH = 0x9be2ff;
const THERMAL_WARM_STEADY = 0xf2a844;
const THERMAL_WARM_FLASH = 0xfccf4d;
const THERMAL_REDLINE_STEADY = 0xf2a33c;
const THERMAL_REDLINE_FLASH = 0xfde047;
const THERMAL_CRITICAL_STEADY = 0xfca474;
const THERMAL_CRITICAL_FLASH = 0xffa67a;

const LANCE_CYAN_STEADY = 0x62c2f0;
const LANCE_CYAN_FLASH = 0x9be5ff;
const LANCE_CORE_CYAN_STEADY = 0xc2e9ff;
const LANCE_CORE_CYAN_FLASH = 0xf0f9ff;
const LANCE_GOLD_STEADY = 0xf2a63d;
const LANCE_GOLD_FLASH = 0xfde047;
const LANCE_CORE_GOLD_STEADY = 0xfae29c;
const LANCE_CORE_GOLD_FLASH = 0xfffbeb;

const MORTAR_RETICLE_STEADY = 0xf5a646;
const MORTAR_RETICLE_FLASH = 0xfde047;

const BLADE_OUTBOUND_STEADY = 0x82bedc;
const BLADE_OUTBOUND_FLASH = 0xbae6fd;
const BLADE_HOT_STEADY = 0xf5a646;
const BLADE_HOT_FLASH = 0xfef08a;

const BURN_CHAR_OUTER = 0x141316;
const BURN_CHAR_INNER = 0x221714;
const BURN_RIM_STEADY = 0xf2ab44;
const BURN_RIM_FLASH = 0xfde047;
const BURN_FLECK_STEADY = 0xf4a644;
const BURN_FLECK_FLASH = 0xfef08a;

function buildUnitCircleTable(segs: number): Float32Array {
  const count = Math.max(3, Math.trunc(segs));
  const table = new Float32Array(count * 2);
  const step = TWO_PI / count;
  for (let i = 0; i < count; i += 1) {
    const a = i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

function buildJaggedRingTable(segs: number): Float32Array {
  const count = Math.max(3, Math.trunc(segs));
  const table = new Float32Array(count * 2);
  const step = TWO_PI / count;
  for (let i = 0; i < count; i += 1) {
    const a = i * step;
    // Keep peak radial factor strictly <= 1.0 so jagged burn craters never exceed caller-clamped radius bounds
    const jitter = 0.94 + 0.036 * Math.sin(a * 3 + 0.4) + 0.024 * Math.cos(a * 5 - 0.7);
    table[i * 2] = Math.cos(a) * jitter;
    table[i * 2 + 1] = Math.sin(a) * jitter;
  }
  return table;
}

const UNIT_CIRCLE_8 = buildUnitCircleTable(8);
const UNIT_CIRCLE_12 = buildUnitCircleTable(12);
const UNIT_CIRCLE_16 = buildUnitCircleTable(16);
const UNIT_CIRCLE_20 = buildUnitCircleTable(20);
const BURN_JAGGED_RING_16 = buildJaggedRingTable(16);

const LANCE_RING_OFFSETS = [16, 24.5, 33] as const;
const LANCE_RING_HALF_WS = [7.0, 5.8, 4.6] as const;

interface MutableTurretThermalVisualTone {
  color: number;
  alpha: number;
  accentColor: number;
  accentAlpha: number;
}

interface MutableBurnZoneVisualTone {
  rimColor: number;
  rimAlpha: number;
  fleckColor: number;
  fleckAlpha: number;
  fade: number;
}

const barrelThermalScratch: MutableTurretThermalVisualTone = {
  color: THERMAL_COOL_STEADY,
  alpha: 0.8,
  accentColor: THERMAL_COOL_STEADY,
  accentAlpha: 0.8,
};

const burnZoneToneScratch: MutableBurnZoneVisualTone = {
  rimColor: BURN_RIM_STEADY,
  rimAlpha: 0,
  fleckColor: BURN_FLECK_STEADY,
  fleckAlpha: 0,
  fade: 0,
};

const TURRET_FEEL_PROFILES: Readonly<Record<TurretDelivery, TurretFeelProfile>> = Object.freeze({
  rapid_stream: Object.freeze({
    delivery: 'rapid_stream',
    recoilTier: 'light',
    recoilImpulsePx: 3.5,
    hitstopMsScale: 0.55,
    targetHitstopMs: 32,
    cameraShake: Object.freeze({
      fireTrauma: 0,
      impactTrauma: 0.08,
      heavyImpact: false,
      maxOffsetPx: 3.5,
      maxRotationRad: 0,
    }),
  }),
  pierce_slug: Object.freeze({
    delivery: 'pierce_slug',
    recoilTier: 'heavy',
    recoilImpulsePx: 11.5,
    hitstopMsScale: 0.95,
    targetHitstopMs: 56,
    cameraShake: Object.freeze({
      fireTrauma: 0.24,
      impactTrauma: 0.34,
      heavyImpact: true,
      maxOffsetPx: 6.0,
      maxRotationRad: 0.002,
    }),
  }),
  breach_scatter: Object.freeze({
    delivery: 'breach_scatter',
    recoilTier: 'heavy',
    recoilImpulsePx: 10.5,
    hitstopMsScale: 0.88,
    targetHitstopMs: 52,
    cameraShake: Object.freeze({
      fireTrauma: 0.26,
      impactTrauma: 0.3,
      heavyImpact: true,
      maxOffsetPx: 5.8,
      maxRotationRad: 0.002,
    }),
  }),
  escalating_lance: Object.freeze({
    delivery: 'escalating_lance',
    recoilTier: 'medium',
    recoilImpulsePx: 6.0,
    hitstopMsScale: 0.72,
    targetHitstopMs: 42,
    cameraShake: Object.freeze({
      fireTrauma: 0.12,
      impactTrauma: 0.22,
      heavyImpact: false,
      maxOffsetPx: 5.0,
      maxRotationRad: 0,
    }),
  }),
  delayed_mortar: Object.freeze({
    delivery: 'delayed_mortar',
    recoilTier: 'medium',
    recoilImpulsePx: 7.5,
    hitstopMsScale: 0.82,
    targetHitstopMs: 48,
    cameraShake: Object.freeze({
      fireTrauma: 0.16,
      impactTrauma: 0.44,
      heavyImpact: true,
      maxOffsetPx: 6.5,
      maxRotationRad: 0.0028,
    }),
  }),
  returning_blade: Object.freeze({
    delivery: 'returning_blade',
    recoilTier: 'medium',
    recoilImpulsePx: 6.5,
    hitstopMsScale: 0.75,
    targetHitstopMs: 44,
    cameraShake: Object.freeze({
      fireTrauma: 0.1,
      impactTrauma: 0.2,
      heavyImpact: false,
      maxOffsetPx: 4.8,
      maxRotationRad: 0,
    }),
  }),
});

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

const MAX_SAFE_TURRET_INTENSITY = 1e6;

function effectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (
    !flashVisible ||
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_SAFE_TURRET_INTENSITY
  ) {
    return 0;
  }
  return clamp01(flashIntensity);
}

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function resolveProjectileDelivery(proj: DeliveryProjectileSnapshot): TurretDelivery {
  if (proj.delivery !== undefined) {
    return proj.delivery;
  }
  const weapon = (proj.weaponId ?? '').trim().toLowerCase();
  switch (weapon) {
    case 'ridgebreaker':
    case 'heavy_cannon':
    case 'pierce_slug':
      return 'pierce_slug';
    case 'mawbore':
    case 'scattergun':
    case 'scatter_gun':
    case 'breach_scatter':
      return 'breach_scatter';
    case 'ashlance':
    case 'pierce_lance':
    case 'escalating_lance':
      return 'escalating_lance';
    case 'cinderlob':
    case 'incendiary_mortar':
    case 'delayed_mortar':
      return 'delayed_mortar';
    case 'tidereel':
    case 'boomerang_blade':
    case 'returning_blade':
      return 'returning_blade';
    default:
      return 'rapid_stream';
  }
}

function resolveBladePhase(proj: DeliveryProjectileSnapshot): ReturningBladePhase {
  if (proj.bladePhase === 'hover' || proj.bladePhase === 'return' || proj.bladePhase === 'outbound') {
    return proj.bladePhase;
  }
  if (proj.phase === 'hover' || proj.phase === 'return' || proj.phase === 'outbound') {
    return proj.phase;
  }
  if (proj.isReturning) {
    return 'return';
  }
  if (proj.isHovering) {
    return 'hover';
  }
  return 'outbound';
}

function resolveMortarProgress(proj: DeliveryProjectileSnapshot): number {
  if (proj.fuseProgress !== undefined && Number.isFinite(proj.fuseProgress)) {
    return clamp01(proj.fuseProgress);
  }
  if (proj.mortarProgress !== undefined && Number.isFinite(proj.mortarProgress)) {
    return clamp01(proj.mortarProgress);
  }
  const ticksLeft = proj.fuseTicksLeft ?? proj.fuseRemainingTicks;
  const totalTicks = proj.fuseTotalTicks ?? proj.fuseTicks;
  if (
    ticksLeft !== undefined &&
    totalTicks !== undefined &&
    Number.isFinite(ticksLeft) &&
    Number.isFinite(totalTicks) &&
    totalTicks > 0
  ) {
    return clamp01(1 - ticksLeft / totalTicks);
  }
  return 0.5;
}

// Preallocated ping-pong vertex buffers (interleaved x,y pairs) for zero-GC triangle-to-AABB clipping.
// A triangle (3 verts) clipped against 4 half-planes produces at most 7 vertices = 14 floats (<= 16).
const CLIP_TRI_BUF_A = new Float64Array(16);
const CLIP_TRI_BUF_B = new Float64Array(16);
// Preallocated scratch for 4 sawblade teeth (4 * 6 = 24 floats: x0, y0, xTip, yTip, xBack, yBack).
const BLADE_TOOTH_VERT_SCRATCH = new Float64Array(24);
// Preallocated scratch for 4 kinked slag veins (4 * 7 = 28 floats: p0x, p0y, p1x, p1y, p2x, p2y, coreW).
const BURN_SLAG_VEIN_SCRATCH = new Float64Array(BURN_ZONE_SLAG_VEIN_COUNT * 7);

let activeClipEnabled = false;
let activeClipMinX = 0;
let activeClipMaxX = 0;
let activeClipMinY = 0;
let activeClipMaxY = 0;

function isUsableTurretGraphics(g: GraphicsLike | null | undefined): g is GraphicsLike {
  return Boolean(
    g &&
      typeof g === 'object' &&
      typeof g.fillStyle === 'function' &&
      (hasFastFillTriangle(g) || hasCanvas2DPolyMethods(g)),
  );
}

let pendingStyleActive = false;
let pendingStyleColor = 0;
let pendingStyleAlpha = 1;

function setPendingFillStyle(color: number, alpha: number): void {
  pendingStyleActive = true;
  pendingStyleColor = color;
  pendingStyleAlpha = alpha;
}

function clampBetween(value: number, a: number, b: number): number {
  return a <= b ? clamp(value, a, b) : clamp(value, b, a);
}

function clipPolyMinX(
  inBuf: Float64Array,
  inCount: number,
  boundX: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = px >= boundX;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cx >= boundX;
    if (cIn) {
      if (!pIn && cx > boundX) {
        const t = clamp01((boundX - px) / (cx - px));
        outBuf[outCount * 2] = boundX;
        outBuf[outCount * 2 + 1] = clampBetween(py + (cy - py) * t, py, cy);
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && px > boundX) {
      const t = clamp01((boundX - px) / (cx - px));
      outBuf[outCount * 2] = boundX;
      outBuf[outCount * 2 + 1] = clampBetween(py + (cy - py) * t, py, cy);
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyMaxX(
  inBuf: Float64Array,
  inCount: number,
  boundX: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = px <= boundX;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cx <= boundX;
    if (cIn) {
      if (!pIn && cx < boundX) {
        const t = clamp01((boundX - px) / (cx - px));
        outBuf[outCount * 2] = boundX;
        outBuf[outCount * 2 + 1] = clampBetween(py + (cy - py) * t, py, cy);
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && px < boundX) {
      const t = clamp01((boundX - px) / (cx - px));
      outBuf[outCount * 2] = boundX;
      outBuf[outCount * 2 + 1] = clampBetween(py + (cy - py) * t, py, cy);
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyMinY(
  inBuf: Float64Array,
  inCount: number,
  boundY: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = py >= boundY;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cy >= boundY;
    if (cIn) {
      if (!pIn && cy > boundY) {
        const t = clamp01((boundY - py) / (cy - py));
        outBuf[outCount * 2] = clampBetween(px + (cx - px) * t, px, cx);
        outBuf[outCount * 2 + 1] = boundY;
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && py > boundY) {
      const t = clamp01((boundY - py) / (cy - py));
      outBuf[outCount * 2] = clampBetween(px + (cx - px) * t, px, cx);
      outBuf[outCount * 2 + 1] = boundY;
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

function clipPolyMaxY(
  inBuf: Float64Array,
  inCount: number,
  boundY: number,
  outBuf: Float64Array,
): number {
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pIn = py <= boundY;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cIn = cy <= boundY;
    if (cIn) {
      if (!pIn && cy < boundY) {
        const t = clamp01((boundY - py) / (cy - py));
        outBuf[outCount * 2] = clampBetween(px + (cx - px) * t, px, cx);
        outBuf[outCount * 2 + 1] = boundY;
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && py < boundY) {
      const t = clamp01((boundY - py) / (cy - py));
      outBuf[outCount * 2] = clampBetween(px + (cx - px) * t, px, cx);
      outBuf[outCount * 2 + 1] = boundY;
      outCount += 1;
    }
    px = cx;
    py = cy;
    pIn = cIn;
  }
  return outCount;
}

const MAX_SAFE_TURRET_CLIP_COORD = 1e6;
const MAX_SAFE_TURRET_CLIP_VERTEX = 1_020_000;
const MAX_SAFE_TURRET_RADIUS = 1e4;

function isInvalidTurretClipBounds(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  return (
    !Number.isFinite(minX) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxY) ||
    Math.abs(minX) > MAX_SAFE_TURRET_CLIP_COORD ||
    Math.abs(maxX) > MAX_SAFE_TURRET_CLIP_COORD ||
    Math.abs(minY) > MAX_SAFE_TURRET_CLIP_COORD ||
    Math.abs(maxY) > MAX_SAFE_TURRET_CLIP_COORD ||
    minX >= maxX ||
    minY >= maxY
  );
}

export function fillClippedTriangle(
  g: GraphicsLike,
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
  if (
    !g ||
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    Math.abs(x0) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(y0) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(x1) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(y1) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(x2) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(y2) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    isInvalidTurretClipBounds(minX, maxX, minY, maxY)
  ) {
    return;
  }
  const tMinX = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
  const tMaxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
  const tMinY = y0 < y1 ? (y0 < y2 ? y0 : y2) : y1 < y2 ? y1 : y2;
  const tMaxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : y1 > y2 ? y1 : y2;

  if (tMaxX <= minX || tMinX >= maxX || tMaxY <= minY || tMinY >= maxY) {
    return;
  }
  const fastTri = hasFastFillTriangle(g);
  if (tMinX >= minX && tMaxX <= maxX && tMinY >= minY && tMaxY <= maxY) {
    if (pendingStyleActive) {
      g.fillStyle(pendingStyleColor, pendingStyleAlpha);
      pendingStyleActive = false;
    }
    if (fastTri) {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
    } else {
      fillTriangleCanvas2D(g, x0, y0, x1, y1, x2, y2);
    }
    return;
  }

  CLIP_TRI_BUF_A[0] = x0;
  CLIP_TRI_BUF_A[1] = y0;
  CLIP_TRI_BUF_A[2] = x1;
  CLIP_TRI_BUF_A[3] = y1;
  CLIP_TRI_BUF_A[4] = x2;
  CLIP_TRI_BUF_A[5] = y2;

  let count = 3;
  let cur = CLIP_TRI_BUF_A;
  let next = CLIP_TRI_BUF_B;

  if (tMinX < minX) {
    count = clipPolyMinX(cur, count, minX, next);
    if (count < 3) {
      return;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxX > maxX) {
    count = clipPolyMaxX(cur, count, maxX, next);
    if (count < 3) {
      return;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMinY < minY) {
    count = clipPolyMinY(cur, count, minY, next);
    if (count < 3) {
      return;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxY > maxY) {
    count = clipPolyMaxY(cur, count, maxY, next);
    if (count < 3) {
      return;
    }
    cur = next;
  }

  if (pendingStyleActive) {
    g.fillStyle(pendingStyleColor, pendingStyleAlpha);
    pendingStyleActive = false;
  }
  if (!fastTri) {
    fillPolyCanvas2DInterleaved(g, cur, count);
    return;
  }
  const ax = cur[0]!;
  const ay = cur[1]!;
  for (let i = 1; i + 1 < count; i += 1) {
    g.fillTriangle(
      ax,
      ay,
      cur[i * 2]!,
      cur[i * 2 + 1]!,
      cur[(i + 1) * 2]!,
      cur[(i + 1) * 2 + 1]!,
    );
  }
}

function emitTriangle(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  if (!activeClipEnabled) {
    if (pendingStyleActive) {
      g.fillStyle(pendingStyleColor, pendingStyleAlpha);
      pendingStyleActive = false;
    }
    if (hasFastFillTriangle(g)) {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
    } else {
      fillTriangleCanvas2D(g, x0, y0, x1, y1, x2, y2);
    }
    return;
  }
  fillClippedTriangle(
    g,
    x0,
    y0,
    x1,
    y1,
    x2,
    y2,
    activeClipMinX,
    activeClipMaxX,
    activeClipMinY,
    activeClipMaxY,
  );
}

/**
 * Emits a zero-GC outward edge-normal offset backing triangle maintaining exact `padPx`
 * perpendicular clearance along all 3 edges (winding-agnostic, overflow-safe, degenerate-guarded).
 */
function emitOffsetBackingTriangle(
  g: GraphicsLike,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  padPx: number,
  clip = true,
): void {
  if (
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(padPx)
  ) {
    return;
  }
  const abx = bx - ax;
  const aby = by - ay;
  const bcx = cx - bx;
  const bcy = cy - by;
  const cax = ax - cx;
  const cay = ay - cy;
  const lenAB = Math.hypot(abx, aby);
  const lenBC = Math.hypot(bcx, bcy);
  const lenCA = Math.hypot(cax, cay);
  if (
    !Number.isFinite(lenAB) ||
    !Number.isFinite(lenBC) ||
    !Number.isFinite(lenCA) ||
    !(lenAB > 1e-6) ||
    !(lenBC > 1e-6) ||
    !(lenCA > 1e-6)
  ) {
    return;
  }
  const uABx = abx / lenAB;
  const uABy = aby / lenAB;
  const uBCx = bcx / lenBC;
  const uBCy = bcy / lenBC;
  const uCAx = cax / lenCA;
  const uCAy = cay / lenCA;
  // Signed sin(angle at A) = cross(uAB, -uCA) matches sign of cross(B-A, C-A) without overflow.
  const sinA = uABy * uCAx - uABx * uCAy;
  if (!(Math.abs(sinA) > 1e-6) || !(Math.abs(sinA) * lenAB * lenCA > 1e-8)) {
    return;
  }
  if (!(padPx > 0)) {
    if (clip) {
      emitTriangle(g, ax, ay, bx, by, cx, cy);
    } else {
      g.fillTriangle(ax, ay, bx, by, cx, cy);
    }
    return;
  }

  const sign = sinA > 0 ? 1 : -1;
  const nABx = sign * uABy;
  const nABy = -sign * uABx;
  const nBCx = sign * uBCy;
  const nBCy = -sign * uBCx;
  const nCAx = sign * uCAy;
  const nCAy = -sign * uCAx;

  const maxMiterLen = padPx * BACKING_TRIANGLE_MAX_MITER;
  const maxMiterSq = maxMiterLen * maxMiterLen;
  const minDenom = 1e-6;

  // Vertex A (intersection of outward-offset lines CA and AB): nCA·ΔA = nAB·ΔA = padPx
  const denomA = 1 + nCAx * nABx + nCAy * nABy;
  if (!(denomA > minDenom)) {
    return;
  }
  let dAx = (padPx * (nCAx + nABx)) / denomA;
  let dAy = (padPx * (nCAy + nABy)) / denomA;
  const magASq = dAx * dAx + dAy * dAy;
  if (magASq > maxMiterSq) {
    const scale = maxMiterLen / Math.sqrt(magASq);
    dAx *= scale;
    dAy *= scale;
  }

  // Vertex B (intersection of outward-offset lines AB and BC)
  const denomB = 1 + nABx * nBCx + nABy * nBCy;
  if (!(denomB > minDenom)) {
    return;
  }
  let dBx = (padPx * (nABx + nBCx)) / denomB;
  let dBy = (padPx * (nABy + nBCy)) / denomB;
  const magBSq = dBx * dBx + dBy * dBy;
  if (magBSq > maxMiterSq) {
    const scale = maxMiterLen / Math.sqrt(magBSq);
    dBx *= scale;
    dBy *= scale;
  }

  // Vertex C (intersection of outward-offset lines BC and CA)
  const denomC = 1 + nBCx * nCAx + nBCy * nCAy;
  if (!(denomC > minDenom)) {
    return;
  }
  let dCx = (padPx * (nBCx + nCAx)) / denomC;
  let dCy = (padPx * (nBCy + nCAy)) / denomC;
  const magCSq = dCx * dCx + dCy * dCy;
  if (magCSq > maxMiterSq) {
    const scale = maxMiterLen / Math.sqrt(magCSq);
    dCx *= scale;
    dCy *= scale;
  }

  const ox0 = ax + dAx;
  const oy0 = ay + dAy;
  const ox1 = bx + dBx;
  const oy1 = by + dBy;
  const ox2 = cx + dCx;
  const oy2 = cy + dCy;
  if (
    !Number.isFinite(ox0) ||
    !Number.isFinite(oy0) ||
    !Number.isFinite(ox1) ||
    !Number.isFinite(oy1) ||
    !Number.isFinite(ox2) ||
    !Number.isFinite(oy2)
  ) {
    return;
  }
  if (clip) {
    emitTriangle(g, ox0, oy0, ox1, oy1, ox2, oy2);
  } else {
    emitTriangle(g, ox0, oy0, ox1, oy1, ox2, oy2);
  }
}

function fillQuad(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  emitTriangle(g, x0, y0, x1, y1, x2, y2);
  emitTriangle(g, x0, y0, x2, y2, x3, y3);
}

function fillRotatedRectOffset(
  g: GraphicsLike,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  axialStart: number,
  axialEnd: number,
  lateralCenter: number,
  halfW: number,
): void {
  const latA = lateralCenter + halfW;
  const latB = lateralCenter - halfW;
  const x0 = cx + cos * axialStart + perpX * latA;
  const y0 = cy + sin * axialStart + perpY * latA;
  const x1 = cx + cos * axialEnd + perpX * latA;
  const y1 = cy + sin * axialEnd + perpY * latA;
  const x2 = cx + cos * axialEnd + perpX * latB;
  const y2 = cy + sin * axialEnd + perpY * latB;
  const x3 = cx + cos * axialStart + perpX * latB;
  const y3 = cy + sin * axialStart + perpY * latB;
  fillQuad(g, x0, y0, x1, y1, x2, y2, x3, y3);
}

function fillRotatedTrapezoid(
  g: GraphicsLike,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  axialStart: number,
  halfWStart: number,
  axialEnd: number,
  halfWEnd: number,
  lateralCenter = 0,
): void {
  const x0 = cx + cos * axialStart + perpX * (lateralCenter + halfWStart);
  const y0 = cy + sin * axialStart + perpY * (lateralCenter + halfWStart);
  const x1 = cx + cos * axialEnd + perpX * (lateralCenter + halfWEnd);
  const y1 = cy + sin * axialEnd + perpY * (lateralCenter + halfWEnd);
  const x2 = cx + cos * axialEnd + perpX * (lateralCenter - halfWEnd);
  const y2 = cy + sin * axialEnd + perpY * (lateralCenter - halfWEnd);
  const x3 = cx + cos * axialStart + perpX * (lateralCenter - halfWStart);
  const y3 = cy + sin * axialStart + perpY * (lateralCenter - halfWStart);
  fillQuad(g, x0, y0, x1, y1, x2, y2, x3, y3);
}

function fillThickLine(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (!(lenSq > 1e-8) || !(width > 0) || !(alpha > 0)) {
    return;
  }
  const invLen = (width * 0.5) / Math.sqrt(lenSq);
  const nx = -dy * invLen;
  const ny = dx * invLen;
  setPendingFillStyle(color, alpha);
  fillQuad(g, x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
  pendingStyleActive = false;
}

function fillThickLineStyled(
  g: GraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (!(lenSq > 1e-8) || !(width > 0)) {
    return;
  }
  const invLen = (width * 0.5) / Math.sqrt(lenSq);
  const nx = -dy * invLen;
  const ny = dx * invLen;
  fillQuad(g, x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
}

function fillPolyDisk(
  g: GraphicsLike,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
): void {
  if (!(r > 0)) {
    return;
  }
  const count = table.length >> 1;
  if (count < 3) {
    return;
  }
  const firstX = cx + table[0]! * r;
  const firstY = cy + table[1]! * r;
  let px = cx + table[2]! * r;
  let py = cy + table[3]! * r;
  for (let i = 2; i < count; i += 1) {
    const nx = cx + table[i * 2]! * r;
    const ny = cy + table[i * 2 + 1]! * r;
    emitTriangle(g, firstX, firstY, px, py, nx, ny);
    px = nx;
    py = ny;
  }
}

function fillPolyRing(
  g: GraphicsLike,
  cx: number,
  cy: number,
  r: number,
  width: number,
  table: Float32Array,
  dashStride = 1,
): void {
  if (!(r > 0) || !(width > 0)) {
    return;
  }
  const count = table.length >> 1;
  if (count < 3) {
    return;
  }
  const halfW = width * 0.5;
  const innerR = Math.max(0, r - halfW);
  const outerR = r + halfW;
  const stride = Math.max(1, Math.trunc(dashStride));

  for (let i = 0; i < count; i += stride) {
    const next = i + 1 < count ? i + 1 : 0;
    const ux0 = table[i * 2]!;
    const uy0 = table[i * 2 + 1]!;
    const ux1 = table[next * 2]!;
    const uy1 = table[next * 2 + 1]!;
    fillQuad(
      g,
      cx + ux0 * innerR,
      cy + uy0 * innerR,
      cx + ux0 * outerR,
      cy + uy0 * outerR,
      cx + ux1 * outerR,
      cy + uy1 * outerR,
      cx + ux1 * innerR,
      cy + uy1 * innerR,
    );
  }
}

function fillOutlinedBox(
  g: GraphicsLike,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  axialStart: number,
  axialEnd: number,
  lateralCenter: number,
  halfW: number,
  fillColor: number,
  outlineColor = COLOR_CHASSIS_OUTLINE,
  borderPx = 1.25,
): void {
  g.fillStyle(outlineColor, 1);
  fillRotatedRectOffset(
    g,
    cx,
    cy,
    cos,
    sin,
    perpX,
    perpY,
    axialStart - borderPx,
    axialEnd + borderPx,
    lateralCenter,
    halfW + borderPx,
  );
  g.fillStyle(fillColor, 1);
  fillRotatedRectOffset(
    g,
    cx,
    cy,
    cos,
    sin,
    perpX,
    perpY,
    axialStart,
    axialEnd,
    lateralCenter,
    halfW,
  );
}

function fillTurretThermalPalette(
  out: MutableTurretThermalVisualTone,
  heatRatio: number,
  inRedline: boolean,
  flashVisible: boolean,
  flashIntensity: number,
  overheated = false,
): MutableTurretThermalVisualTone {
  const h = clamp01(finiteOr(heatRatio, 0));
  const effFlash = effectiveFlash(flashVisible, flashIntensity);

  if (overheated || (!inRedline && h >= 0.9)) {
    out.color = lerpColorHex(THERMAL_CRITICAL_STEADY, THERMAL_CRITICAL_FLASH, effFlash);
    out.alpha = lerp(0.84, 0.96, effFlash);
    out.accentColor = lerpColorHex(THERMAL_REDLINE_STEADY, THERMAL_REDLINE_FLASH, effFlash);
    out.accentAlpha = lerp(0.78, 0.94, effFlash);
    return out;
  }

  if (inRedline) {
    out.color = lerpColorHex(THERMAL_REDLINE_STEADY, THERMAL_REDLINE_FLASH, effFlash);
    out.alpha = lerp(0.8, 0.96, effFlash);
    out.accentColor = lerpColorHex(THERMAL_WARM_STEADY, THERMAL_REDLINE_FLASH, effFlash);
    out.accentAlpha = lerp(0.78, 0.92, effFlash);
    return out;
  }

  if (h >= 0.45) {
    out.color = lerpColorHex(THERMAL_WARM_STEADY, THERMAL_WARM_FLASH, effFlash);
    out.alpha = lerp(0.78, 0.92, effFlash);
    out.accentColor = lerpColorHex(THERMAL_WARM_STEADY, THERMAL_REDLINE_FLASH, effFlash);
    out.accentAlpha = lerp(0.78, 0.92, effFlash);
    return out;
  }

  out.color = lerpColorHex(THERMAL_COOL_STEADY, THERMAL_COOL_FLASH, effFlash);
  out.alpha = lerp(0.8, 0.92, effFlash);
  out.accentColor = lerpColorHex(THERMAL_COOL_STEADY, THERMAL_COOL_FLASH, effFlash);
  out.accentAlpha = lerp(0.8, 0.9, effFlash);
  return out;
}

/**
 * Resolves WCAG 1.4.11 (>= 3.0:1 over #25282f) and strictly flash-monotonic
 * (lum(0%) <= lum(50%) <= lum(100%)) thermal barrel glow tones.
 */
export function resolveTurretThermalPalette(
  heatRatio: number,
  inRedline: boolean,
  flashVisible: boolean,
  flashIntensity: number,
  overheated = false,
): TurretThermalVisualTone {
  return fillTurretThermalPalette(
    { color: 0, alpha: 0, accentColor: 0, accentAlpha: 0 },
    heatRatio,
    inRedline,
    flashVisible,
    flashIntensity,
    overheated,
  );
}

function fillBurnZoneVisualTone(
  out: MutableBurnZoneVisualTone,
  remainingTicks: number,
  maxTicks: number,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
): MutableBurnZoneVisualTone {
  const safeMax = finiteOr(maxTicks, 0);
  const safeRem = finiteOr(remainingTicks, 0);
  if (safeMax <= 0 || safeRem <= 0) {
    out.rimColor = BURN_RIM_STEADY;
    out.rimAlpha = 0;
    out.fleckColor = BURN_FLECK_STEADY;
    out.fleckAlpha = 0;
    out.fade = 0;
    return out;
  }

  const lifeRatio = clamp01(safeRem / safeMax);
  const fade = lifeRatio >= 0.15 ? 1 : lifeRatio / 0.15;
  const effFlash = effectiveFlash(flashVisible, flashIntensity);
  const timeSec = reducedMotion ? 0 : finiteOr(timeMs, 0) * 0.001;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * BURN_ZONE_PULSE_HZ)
      : 0;

  out.rimColor = lerpColorHex(BURN_RIM_STEADY, BURN_RIM_FLASH, effFlash);
  out.rimAlpha = clamp((0.78 + (0.08 + 0.08 * pulse01) * effFlash) * fade, 0, 0.96);
  out.fleckColor = lerpColorHex(BURN_FLECK_STEADY, BURN_FLECK_FLASH, effFlash);
  out.fleckAlpha = clamp((0.78 + 0.18 * effFlash) * fade, 0, 0.96);
  out.fade = fade;
  return out;
}

/**
 * Resolves WCAG 1.4.11 (>= 3.0:1 over #25282f) and strictly flash-monotonic
 * burn-zone ember rim and rising-fleck tones.
 */
export function resolveBurnZoneVisualTone(
  remainingTicks: number,
  maxTicks: number,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
): BurnZoneVisualTone {
  return fillBurnZoneVisualTone(
    { rimColor: 0, rimAlpha: 0, fleckColor: 0, fleckAlpha: 0, fade: 0 },
    remainingTicks,
    maxTicks,
    flashVisible,
    flashIntensity,
    timeMs,
    reducedMotion,
  );
}

/**
 * Returns the frozen tactile recoil, hitstop, and anti-motion-sickness camera shake
 * profile for any of the 6 canonical turret deliveries.
 */
export function getTurretFeelProfile(delivery: TurretDelivery): TurretFeelProfile {
  return TURRET_FEEL_PROFILES[delivery] ?? TURRET_FEEL_PROFILES.rapid_stream;
}

/**
 * Resolves turret-calibrated hitstop durations (`armoredMs <= normalMs < critMs < killMs`,
 * strictly bounded within `[30..60]ms`) from optional `spec.feel.hitstopMs` with fallback
 * to `getTurretFeelProfile(delivery).targetHitstopMs`. Accepts an optional caller-owned
 * `out` scratch object for zero-GC synchronization.
 */
export function resolveTurretHitstopTimings(
  hitstopMs: number | undefined,
  delivery: TurretDelivery,
  out?: MutableTurretHitstopTimings,
): TurretHitstopTimings {
  const resolvedHitstopMs =
    hitstopMs !== undefined && Number.isFinite(hitstopMs) && hitstopMs > 0
      ? hitstopMs
      : getTurretFeelProfile(delivery).targetHitstopMs;
  const base = clamp(
    Math.round(resolvedHitstopMs),
    TURRET_FEEL_SAFETY_CAPS.minHitstopMs,
    TURRET_FEEL_SAFETY_CAPS.maxHitstopMs,
  );
  const normalMs = clamp(Math.round(base * 0.8), 30, 48);
  const armoredMs = clamp(normalMs - 2, 30, 46);
  const critMs = clamp(Math.round(base + 2), 36, 56);
  const killMs = clamp(critMs + 4, 42, 60);

  if (out !== undefined) {
    out.normalMs = normalMs;
    out.armoredMs = armoredMs;
    out.critMs = critMs;
    out.killMs = killMs;
    return out;
  }

  return {
    normalMs,
    armoredMs,
    critMs,
    killMs,
  };
}

/**
 * Renders the unmistakable industrial gun barrel silhouette for all 6 canonical turrets,
 * rotated along `angle`, kicked back by `recoilPx`, with progressive WCAG-safe thermal glow.
 * Strictly zero-earcut (uses only `fillTriangle` / `fillStyle`).
 */
export function drawTurretBarrelProfile(
  g: GraphicsLike,
  cx: number,
  cy: number,
  angle: number,
  recoilPx: number,
  delivery: TurretDelivery,
  heatRatio: number,
  inRedline: boolean,
  flashVisible: boolean,
  flashIntensity: number,
  overheated = false,
): void {
  if (
    !isUsableTurretGraphics(g) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    Math.abs(cx) > MAX_SAFE_TURRET_CLIP_COORD ||
    Math.abs(cy) > MAX_SAFE_TURRET_CLIP_COORD
  ) {
    return;
  }
  const safeCx = cx;
  const safeCy = cy;
  const safeAngle = finiteOr(angle, -Math.PI * 0.5);
  const safeRecoil = clamp(finiteOr(recoilPx, 0), -4, 18);
  const safeHeat = clamp01(finiteOr(heatRatio, 0));

  const cos = Math.cos(safeAngle);
  const sin = Math.sin(safeAngle);
  const perpX = -sin;
  const perpY = cos;
  const thermal = fillTurretThermalPalette(
    barrelThermalScratch,
    safeHeat,
    inRedline,
    flashVisible,
    flashIntensity,
    overheated,
  );
  const hotTint = overheated ? 0.62 : inRedline ? 0.52 : safeHeat * 0.45;
  const shroudMetal = lerpColorHex(COLOR_CHASSIS_BASE, 0x993424, hotTint);
  const barrelSteel = lerpColorHex(
    COLOR_CHASSIS_STEEL,
    thermal.color,
    overheated ? 0.52 : inRedline ? 0.46 : safeHeat * 0.35,
  );

  switch (delivery) {
    case 'rapid_stream': {
      // 骤雨: twin-rail rotary autocannon emerging from ventilated heat shroud
      const s = 6 - safeRecoil;
      // Twin parallel rotary autocannon barrels painted BEFORE shroud so dark barrel outlines never slice glowing shroud louvers
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 32, -3.9, 2.0, barrelSteel);
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 32, 3.9, 2.0, barrelSteel);
      // Armored ventilated heat shroud over rear barrel stubs
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 21, 0, 8.6, shroudMetal);
      // Recessed dark thermal vent cavity along shroud
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 3, s + 19, 0, 4.6);
      // 3 ventilated heat louver slots glowing with thermal state (100% unobstructed)
      g.fillStyle(thermal.color, thermal.alpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 4.5, s + 7.2, 0, 3.6);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 9.2, s + 11.9, 0, 3.6);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 13.9, s + 16.6, 0, 3.6);
      // Forward rotary stabilizer clamp collar
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 24, s + 27.5, 0, 6.4, COLOR_CHASSIS_TRIM);
      // Recessed dark groove + central thermal tracer rail between barrels (WCAG >= 4.8:1 over 0x11151d)
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 17.4, s + 31.1, 0, 2.1);
      g.fillStyle(thermal.color, thermal.alpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 18, s + 30.5, 0, 1.3);
      break;
    }

    case 'pierce_slug': {
      // 断脊: long heavy twin-beam rail barrel with bulky muzzle brake
      const s = 4 - safeRecoil;
      // Heavy reinforced breech block
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 14, 0, 10.6, COLOR_CHASSIS_SHADOW);
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 3, s + 12, 0, 8.2, shroudMetal);
      // Long twin-beam heavy rail bars
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10, s + 40, -5.4, 2.6, barrelSteel);
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10, s + 40, 5.4, 2.6, barrelSteel);
      // Twin electromagnetic stabilizer cross-bridges
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 18, s + 21, 0, 8.6, COLOR_CHASSIS_MID);
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28, s + 31, 0, 8.2, COLOR_CHASSIS_MID);
      // Recessed dark central rail accelerator track painted above bridges so plasma channel sits on 0x11151d (>= 4.8:1)
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11, s + 39, 0, 3.2);
      // Glowing rail plasma channel down the center
      g.fillStyle(thermal.color, thermal.alpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 38, 0, 2.1);
      // Bulky flared heavy muzzle brake with side exhaust notches
      g.fillStyle(COLOR_CHASSIS_OUTLINE, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 36, 8.8, s + 45.5, 11.4);
      g.fillStyle(COLOR_CHASSIS_STEEL, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 37, 7.6, s + 44.3, 10.0);
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 39.2, s + 42.2, -7.2, 1.8);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 39.2, s + 42.2, 7.2, 1.8);
      // Recessed dark muzzle thermal vent groove seating accent strip at WCAG >= 4.8:1
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 41.7, s + 45.1, 0, 5.2);
      g.fillStyle(thermal.accentColor, thermal.accentAlpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 42.4, s + 44.6, 0, 4.4);
      break;
    }

    case 'breach_scatter': {
      // 裂口: short wide flared twin-choke heavy shotgun maw
      const s = 4 - safeRecoil;
      // Wide armored shotgun breech
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 13, 0, 11.2, shroudMetal);
      // Twin side-by-side heavy choke tubes flaring outward
      g.fillStyle(COLOR_CHASSIS_OUTLINE, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11, 4.6, s + 26.5, 6.2, -5.2);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11, 4.6, s + 26.5, 6.2, 5.2);
      g.fillStyle(barrelSteel, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, 3.4, s + 25.4, 4.8, -5.2);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, 3.4, s + 25.4, 4.8, 5.2);
      // Wide flared front shotgun maw cowling
      g.fillStyle(COLOR_CHASSIS_OUTLINE, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 20.5, 10.6, s + 29.8, 14.6);
      g.fillStyle(COLOR_CHASSIS_MID, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 21.6, 9.4, s + 28.6, 13.2);
      // Recessed twin dark choke throats + bright heated breach lip
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 24.4, s + 28.6, -5.4, 3.4);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 24.4, s + 28.6, 5.4, 3.4);
      g.fillStyle(thermal.color, thermal.alpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 25.2, s + 28.2, -5.4, 2.2);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 25.2, s + 28.2, 5.4, 2.2);
      // Central thermal rib on receiver
      g.fillStyle(COLOR_CHASSIS_TRIM, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 5, s + 21, 0, 1.8);
      break;
    }

    case 'escalating_lance': {
      // 贯灰: ultra-slender long magnetic needle spear with 3 capacitor rings
      const s = 5 - safeRecoil;
      // Tapered magnetic accelerator housing
      g.fillStyle(COLOR_CHASSIS_OUTLINE, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s, 7.2, s + 14.5, 4.4);
      g.fillStyle(shroudMetal, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 1, 6.0, s + 13.5, 3.2);
      // Ultra-slender long magnetic needle shaft
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 42, 0, 2.3, COLOR_CHASSIS_BRIGHT, COLOR_CHASSIS_OUTLINE, 1.0);
      // Recessed dark magnetic spine channel + luminous central spine painted BEFORE rings & spearhead (WCAG >= 4.8:1 over 0x11151d)
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11.4, s + 41.2, 0, 1.7);
      g.fillStyle(thermal.accentColor, thermal.accentAlpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 41.0, 0, 1.0);
      // 3 distinct electromagnetic capacitor rings wrapping cleanly OVER shaft & spine (zero-allocation module constants)
      for (let i = 0; i < 3; i += 1) {
        const ax = s + LANCE_RING_OFFSETS[i]!;
        const hw = LANCE_RING_HALF_WS[i]!;
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, ax, ax + 3.2, 0, hw, COLOR_CHASSIS_SHADOW, COLOR_CHASSIS_OUTLINE, 1.0);
        g.fillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, ax + 0.35, ax + 2.85, 0, hw - 0.4);
        g.fillStyle(thermal.color, thermal.alpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, ax + 0.7, ax + 2.5, 0, hw - 0.9);
      }
      // Dark spearhead base collar + exact +1.2px 0x0d1015 normal-offset backing seating razor spearhead cleanly (WCAG >= 5.9:1, strict 2-Pass)
      const tipBase = s + 41;
      const tipEnd = s + 48.5;
      const tipAx = safeCx + cos * tipBase + perpX * 2.8;
      const tipAy = safeCy + sin * tipBase + perpY * 2.8;
      const tipBx = safeCx + cos * tipEnd;
      const tipBy = safeCy + sin * tipEnd;
      const tipCx = safeCx + cos * tipBase - perpX * 2.8;
      const tipCy = safeCy + sin * tipBase - perpY * 2.8;
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 40.6, s + 42.2, 0, 3.0);
      g.fillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
      emitOffsetBackingTriangle(g, tipAx, tipAy, tipBx, tipBy, tipCx, tipCy, BACKING_TRIANGLE_PAD_PX, false);
      g.fillStyle(thermal.color, thermal.alpha);
      emitTriangle(g, tipAx, tipAy, tipBx, tipBy, tipCx, tipCy);
      break;
    }

    case 'delayed_mortar': {
      // 余烬: thick stubby angled siege mortar tube with reinforced breech ring
      const s = 3 - safeRecoil;
      // Reinforced circular/octagonal breech drum & brass-trim collar
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 10.5, 0, 12.2, COLOR_CHASSIS_SHADOW);
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 7.5, s + 11.5, 0, 13.0, COLOR_CHASSIS_TRIM);
      // Twin external hydraulic recoil struts
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 9, s + 21.5, -10.5, 2.0, COLOR_CHASSIS_STEEL);
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 9, s + 21.5, 10.5, 2.0, COLOR_CHASSIS_STEEL);
      // Thick stubby siege mortar tube
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10.5, s + 25.5, 0, 9.4, shroudMetal);
      // Heavy chamfered mortar muzzle crown
      g.fillStyle(COLOR_CHASSIS_OUTLINE, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 23.5, 10.4, s + 29.5, 11.8);
      g.fillStyle(COLOR_CHASSIS_STEEL, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 24.4, 9.3, s + 28.6, 10.6);
      // Recessed dark hollow mortar bore + glowing thermal charge collar
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 24.8, s + 28.8, 0, 6.6);
      g.fillStyle(thermal.color, thermal.alpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 25.6, s + 28.0, 0, 5.2);
      // Recessed dark vent groove + thermal pressure band mid-tube (WCAG >= 4.8:1 over 0x11151d)
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 15.2, s + 19.6, 0, 8.4);
      g.fillStyle(thermal.accentColor, thermal.accentAlpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 16, s + 18.8, 0, 7.6);
      break;
    }

    case 'returning_blade': {
      // 折潮: forked rail launcher cradle holding a slotted sawblade disc
      const s = 4 - safeRecoil;
      // Compact rotary drive housing
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 12, 0, 9.4, shroudMetal);
      // Wide forked launcher rail arms framing an open cradle
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10, s + 31.5, -9.8, 2.3, barrelSteel);
      fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10, s + 31.5, 9.8, 2.3, barrelSteel);
      // Beveled inward launcher rail prongs at the fork tips (strict 2-Pass: dark 0x181c24 backing before bright trim)
      g.fillStyle(COLOR_CHASSIS_OUTLINE, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.3, 3.75, s + 36.2, 2.2, -9.2);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.3, 3.75, s + 36.2, 2.2, 9.2);
      g.fillStyle(COLOR_CHASSIS_TRIM, 1);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 29.5, 2.3, s + 35, 1.0, -9.2);
      fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 29.5, 2.3, s + 35, 1.0, 9.2);
      // Recessed dark guide grooves + glowing rail guide strips on inner fork faces
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11.8, s + 30.2, -7.2, 1.8);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11.8, s + 30.2, 7.2, 1.8);
      g.fillStyle(thermal.color, thermal.alpha);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12.5, s + 29.5, -7.2, 1.1);
      fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12.5, s + 29.5, 7.2, 1.1);
      // Slotted sawblade disc seated inside the forked launcher cradle
      const discAxial = s + 21.5 + Math.min(2, safeRecoil * 0.2);
      const discX = safeCx + cos * discAxial;
      const discY = safeCy + sin * discAxial;
      const discR = 7.4;
      g.fillStyle(COLOR_CHASSIS_OUTLINE, 1);
      fillPolyDisk(g, discX, discY, discR + 1.1, UNIT_CIRCLE_8);
      g.fillStyle(COLOR_CHASSIS_BRIGHT, 1);
      fillPolyDisk(g, discX, discY, discR, UNIT_CIRCLE_8);
      // 4 protruding sawblade teeth on the loaded disc (strict 2-Pass: +1.2px 0x0d1015 normal-offset backing before all foreground teeth, WCAG >= 5.9:1)
      g.fillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
      for (let t = 0; t < 4; t += 1) {
        const a = safeAngle + t * (Math.PI * 0.5) + 0.35;
        const aNext = a + 0.42;
        const tipA = a + 0.16;
        const x0 = discX + Math.cos(a) * (discR - 0.1);
        const y0 = discY + Math.sin(a) * (discR - 0.1);
        const xTip = discX + Math.cos(tipA) * (discR + 2.9);
        const yTip = discY + Math.sin(tipA) * (discR + 2.9);
        const xBack = discX + Math.cos(aNext) * (discR - 0.1);
        const yBack = discY + Math.sin(aNext) * (discR - 0.1);
        const base = t * 6;
        BLADE_TOOTH_VERT_SCRATCH[base] = x0;
        BLADE_TOOTH_VERT_SCRATCH[base + 1] = y0;
        BLADE_TOOTH_VERT_SCRATCH[base + 2] = xTip;
        BLADE_TOOTH_VERT_SCRATCH[base + 3] = yTip;
        BLADE_TOOTH_VERT_SCRATCH[base + 4] = xBack;
        BLADE_TOOTH_VERT_SCRATCH[base + 5] = yBack;
        emitOffsetBackingTriangle(
          g,
          x0,
          y0,
          xTip,
          yTip,
          xBack,
          yBack,
          BACKING_TRIANGLE_PAD_PX,
          false,
        );
      }
      g.fillStyle(thermal.color, thermal.alpha);
      for (let t = 0; t < 4; t += 1) {
        const base = t * 6;
        emitTriangle(
          g,
          BLADE_TOOTH_VERT_SCRATCH[base]!,
          BLADE_TOOTH_VERT_SCRATCH[base + 1]!,
          BLADE_TOOTH_VERT_SCRATCH[base + 2]!,
          BLADE_TOOTH_VERT_SCRATCH[base + 3]!,
          BLADE_TOOTH_VERT_SCRATCH[base + 4]!,
          BLADE_TOOTH_VERT_SCRATCH[base + 5]!,
        );
      }
      // Dark recessed rim groove + heated rim ring + central slotted arbor hole (WCAG >= 4.8:1 over 0x11151d)
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillPolyRing(g, discX, discY, discR - 1.4, 2.8, UNIT_CIRCLE_8);
      g.fillStyle(thermal.accentColor, thermal.accentAlpha);
      fillPolyRing(g, discX, discY, discR - 1.4, 1.6, UNIT_CIRCLE_8);
      g.fillStyle(COLOR_CHASSIS_DARK, 1);
      fillPolyDisk(g, discX, discY, 2.5, UNIT_CIRCLE_8);
      break;
    }
  }
}

/**
 * Renders unmistakable, zero-earcut projectile visuals for all 6 canonical turret deliveries,
 * including parabolic mortar arc scaling + ground impact reticle and spinning 4-tooth sawblade
 * phases (`outbound` vs hotter `hover`/`return`).
 *
 * `passMode` (`'both' | 'backing' | 'foreground'`, default `'both'`) allows callers with dense
 * overlapping projectiles to emit all dark backings/shadows globally before all bright foregrounds.
 */
export function drawDeliveryProjectile(
  g: GraphicsLike,
  proj: DeliveryProjectileSnapshot,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reticleClipBounds?: TurretClipBounds,
  reducedMotion = false,
  passMode: DeliveryProjectilePassMode = 'both',
): void {
  if (
    !isUsableTurretGraphics(g) ||
    !proj ||
    typeof proj !== 'object' ||
    !Number.isFinite(proj.x) ||
    !Number.isFinite(proj.y) ||
    Math.abs(proj.x) > MAX_SAFE_TURRET_CLIP_COORD ||
    Math.abs(proj.y) > MAX_SAFE_TURRET_CLIP_COORD ||
    (proj.radius !== undefined &&
      (!Number.isFinite(proj.radius) || proj.radius < 0 || proj.radius > MAX_SAFE_TURRET_RADIUS)) ||
    (proj.targetX !== undefined &&
      (!Number.isFinite(proj.targetX) || Math.abs(proj.targetX) > MAX_SAFE_TURRET_CLIP_COORD)) ||
    (proj.targetY !== undefined &&
      (!Number.isFinite(proj.targetY) || Math.abs(proj.targetY) > MAX_SAFE_TURRET_CLIP_COORD)) ||
    (proj.blastRadius !== undefined &&
      (!Number.isFinite(proj.blastRadius) ||
        proj.blastRadius < 0 ||
        proj.blastRadius > MAX_SAFE_TURRET_RADIUS))
  ) {
    return;
  }
  const prevClipEnabled = activeClipEnabled;
  const prevClipMinX = activeClipMinX;
  const prevClipMaxX = activeClipMaxX;
  const prevClipMinY = activeClipMinY;
  const prevClipMaxY = activeClipMaxY;
  if (clipBounds !== undefined) {
    if (!clipBounds || typeof clipBounds !== 'object') {
      return;
    }
    const cMinX = clipBounds.minX;
    const cMaxX = clipBounds.maxX;
    const cMinY = clipBounds.minY;
    const cMaxY = clipBounds.maxY;
    if (isInvalidTurretClipBounds(cMinX, cMaxX, cMinY, cMaxY)) {
      return;
    }
    activeClipEnabled = true;
    activeClipMinX = cMinX;
    activeClipMaxX = cMaxX;
    activeClipMinY = cMinY;
    activeClipMaxY = cMaxY;
  } else {
    activeClipEnabled = false;
  }
  const baseClipEnabled = activeClipEnabled;
  const baseClipMinX = activeClipMinX;
  const baseClipMaxX = activeClipMaxX;
  const baseClipMinY = activeClipMinY;
  const baseClipMaxY = activeClipMaxY;

  const prevPendingStyleActive = pendingStyleActive;
  const prevPendingStyleColor = pendingStyleColor;
  const prevPendingStyleAlpha = pendingStyleAlpha;
  pendingStyleActive = false;

  const drawBacking = passMode !== 'foreground';
  const drawForeground = passMode !== 'backing';

  try {
    const px = finiteOr(proj.x, 0);
    const py = finiteOr(proj.y, 0);
    const vx = finiteOr(proj.vx, 0);
    const vy = finiteOr(proj.vy, -1);
    const radius = Math.max(2, finiteOr(proj.radius, 5));
    const delivery = resolveProjectileDelivery(proj);
    const effFlash = effectiveFlash(flashVisible, flashIntensity);
    const timeSec = finiteOr(timeMs, 0) * 0.001;
    const isRedline = Boolean(proj.inRedline);
    const isCrit = Boolean(proj.isCrit);

    const speed = Math.hypot(vx, vy);
    const hasDir = Number.isFinite(speed) && speed > 1e-4;
    const dirX = hasDir ? vx / speed : 0;
    const dirY = hasDir ? vy / speed : -1;
    const perpX = -dirY;
    const perpY = dirX;

    switch (delivery) {
      case 'rapid_stream': {
        // Crisp rapid autocannon tracer bolt
        const tailLen = (isRedline ? 30 : 22) + (isCrit ? 6 : 0);
        const outerW = isRedline ? 6.2 : 4.4;
        const coreW = isRedline ? 3.2 : 2.3;

        if (drawBacking) {
          // Pass 1: Batched 0x0d1015 dark backing underneath tracer bolt & core tip (single fillStyle, +2.0px)
          setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
          fillThickLineStyled(
            g,
            px - dirX * tailLen,
            py - dirY * tailLen,
            px + dirX * (radius * 1.25),
            py + dirY * (radius * 1.25),
            outerW + GROUND_CUE_BACKING_PAD_PX,
          );
        }

        if (drawForeground) {
          const outerColor = isRedline
            ? lerpColorHex(THERMAL_REDLINE_STEADY, THERMAL_REDLINE_FLASH, effFlash)
            : lerpColorHex(THERMAL_WARM_STEADY, THERMAL_WARM_FLASH, effFlash);
          const outerAlpha = lerp(0.84, 0.94, effFlash);
          const coreColor = lerpColorHex(0xf4e3b8, 0xfffbeb, effFlash);
          const coreAlpha = lerp(0.9, 1.0, effFlash);

          // Pass 2: Foreground outer bolt + incandescent tracer core
          fillThickLine(
            g,
            px - dirX * tailLen,
            py - dirY * tailLen,
            px + dirX * (radius * 1.15),
            py + dirY * (radius * 1.15),
            outerW,
            outerColor,
            outerAlpha,
          );
          fillThickLine(
            g,
            px - dirX * (tailLen * 0.58),
            py - dirY * (tailLen * 0.58),
            px + dirX * (radius * 1.25),
            py + dirY * (radius * 1.25),
            coreW,
            coreColor,
            coreAlpha,
          );
        }
        break;
      }

      case 'pierce_slug': {
        // 断脊: blazing heavy armor-piercing tungsten dart with long molten wake
        const wakeLen = (isRedline ? 56 : 46) + (isCrit ? 10 : 0);
        const bodyLen = Math.max(16, radius * 2.4);
        const halfW = Math.max(3.6, radius * 0.72);

        const wakeAx = px - dirX * wakeLen;
        const wakeAy = py - dirY * wakeLen;
        const wakeBx = px - dirX * 4 + perpX * (halfW * 1.35);
        const wakeBy = py - dirY * 4 + perpY * (halfW * 1.35);
        const wakeCx = px - dirX * 4 - perpX * (halfW * 1.35);
        const wakeCy = py - dirY * 4 - perpY * (halfW * 1.35);
        const noseAx = px + dirX * (bodyLen * 0.3) + perpX * halfW;
        const noseAy = py + dirY * (bodyLen * 0.3) + perpY * halfW;
        const noseBx = px + dirX * (bodyLen * 0.95);
        const noseBy = py + dirY * (bodyLen * 0.95);
        const noseCx = px + dirX * (bodyLen * 0.3) - perpX * halfW;
        const noseCy = py + dirY * (bodyLen * 0.3) - perpY * halfW;

        if (drawBacking) {
          // Pass 1: Batched 0x0d1015 dark backing underneath molten wake, nosecone & trailing spine (+1.2px exact edge-normal offset),
          // followed by opaque 0x0d1015 outer dart casing strictly before Pass-2 molten wake & alloy body.
          setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
          emitOffsetBackingTriangle(g, wakeAx, wakeAy, wakeBx, wakeBy, wakeCx, wakeCy, BACKING_TRIANGLE_PAD_PX);
          emitOffsetBackingTriangle(g, noseAx, noseAy, noseBx, noseBy, noseCx, noseCy, BACKING_TRIANGLE_PAD_PX);
          fillThickLineStyled(
            g,
            px - dirX * (wakeLen * 0.55),
            py - dirY * (wakeLen * 0.55),
            px + dirX * (bodyLen * 0.75),
            py + dirY * (bodyLen * 0.75),
            3.0 + GROUND_CUE_BACKING_PAD_PX,
          );
          setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
          fillRotatedTrapezoid(
            g,
            px,
            py,
            dirX,
            dirY,
            perpX,
            perpY,
            -bodyLen * 0.55 - 1.2,
            halfW * 0.85 + 1.2,
            bodyLen * 0.35 + 1.0,
            halfW * 0.65 + 1.2,
          );
        }

        if (drawForeground) {
          const wakeColor = lerpColorHex(0xf5a646, 0xfdce52, effFlash);
          const wakeAlpha = lerp(0.84, 0.94, effFlash);
          const coreColor = lerpColorHex(0xf7d88a, 0xfffdf2, effFlash);
          const coreAlpha = lerp(0.92, 1.0, effFlash);

          // Pass 2: Tapered molten wake flare behind tungsten dart -> lifted dart alloy body (>= 3.05:1 over 2x Bulwark) -> recessed accelerator channel -> nosecone & spine
          setPendingFillStyle(wakeColor, wakeAlpha);
          emitTriangle(g, wakeAx, wakeAy, wakeBx, wakeBy, wakeCx, wakeCy);
          setPendingFillStyle(COLOR_DART_ALLOY, 1);
          fillRotatedTrapezoid(g, px, py, dirX, dirY, perpX, perpY, -bodyLen * 0.55, halfW * 0.85, bodyLen * 0.35, halfW * 0.65);
          // Recessed dark central accelerator channel seating blazing tungsten spine at WCAG >= 7.8:1
          fillThickLine(
            g,
            px - dirX * (bodyLen * 0.55),
            py - dirY * (bodyLen * 0.55),
            px + dirX * (bodyLen * 0.36),
            py + dirY * (bodyLen * 0.36),
            4.6,
            COLOR_CHASSIS_DARK,
            1,
          );
          // Sharp armor-piercing dart nosecone + blazing internal tungsten spine (batched coreColor fillStyle)
          setPendingFillStyle(coreColor, coreAlpha);
          emitTriangle(g, noseAx, noseAy, noseBx, noseBy, noseCx, noseCy);
          fillThickLineStyled(
            g,
            px - dirX * (wakeLen * 0.55),
            py - dirY * (wakeLen * 0.55),
            px + dirX * (bodyLen * 0.75),
            py + dirY * (bodyLen * 0.75),
            3.0,
          );
        }
        break;
      }

      case 'breach_scatter': {
        // 裂口: hot staggered buckshot ember shards
        const shardR = Math.max(4.5, radius * 0.95);
        const s1x = px - dirX * 8.5 + perpX * (shardR * 0.95);
        const s1y = py - dirY * 8.5 + perpY * (shardR * 0.95);
        const s2x = px - dirX * 11.5 - perpX * (shardR * 0.9);
        const s2y = py - dirY * 11.5 - perpY * (shardR * 0.9);

        const fanAx = px - dirX * 16 + perpX * (shardR * 1.25);
        const fanAy = py - dirY * 16 + perpY * (shardR * 1.25);
        const fanBx = px + dirX * (shardR * 1.2);
        const fanBy = py + dirY * (shardR * 1.2);
        const fanCx = px - dirX * 16 - perpX * (shardR * 1.25);
        const fanCy = py - dirY * 16 - perpY * (shardR * 1.25);
        const s1Ax = s1x + dirX * 3.8;
        const s1Ay = s1y + dirY * 3.8;
        const s1Bx = s1x - dirX * 3.0 + perpX * 2.2;
        const s1By = s1y - dirY * 3.0 + perpY * 2.2;
        const s1Cx = s1x - dirX * 3.0 - perpX * 2.2;
        const s1Cy = s1y - dirY * 3.0 - perpY * 2.2;
        const s2Ax = s2x + dirX * 3.5;
        const s2Ay = s2y + dirY * 3.5;
        const s2Bx = s2x - dirX * 2.8 + perpX * 2.0;
        const s2By = s2y - dirY * 2.8 + perpY * 2.0;
        const s2Cx = s2x - dirX * 2.8 - perpX * 2.0;
        const s2Cy = s2y - dirY * 2.8 - perpY * 2.0;
        const diamFront = shardR * SCATTER_DIAMOND_FRONT_RATIO;
        const diamBack = shardR * SCATTER_DIAMOND_BACK_RATIO;
        const diamHalfW = shardR * SCATTER_DIAMOND_HALF_W_RATIO;
        const diamBkHalfW = diamHalfW + SCATTER_DIAMOND_SIDE_LATERAL_EXTEND_PX;

        if (drawBacking) {
          // Pass 1: Batched 0x0d1015 dark backing underneath buckshot fan, primary diamond & splinters (exact +1.2px edge-normal offset)
          setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
          emitOffsetBackingTriangle(g, fanAx, fanAy, fanBx, fanBy, fanCx, fanCy, BACKING_TRIANGLE_PAD_PX);
          fillQuad(
            g,
            px + dirX * (diamFront + SCATTER_DIAMOND_FRONT_EXTEND_PX),
            py + dirY * (diamFront + SCATTER_DIAMOND_FRONT_EXTEND_PX),
            px + dirX * SCATTER_DIAMOND_SIDE_AXIAL_SHIFT_PX + perpX * diamBkHalfW,
            py + dirY * SCATTER_DIAMOND_SIDE_AXIAL_SHIFT_PX + perpY * diamBkHalfW,
            px - dirX * (diamBack + SCATTER_DIAMOND_BACK_EXTEND_PX),
            py - dirY * (diamBack + SCATTER_DIAMOND_BACK_EXTEND_PX),
            px + dirX * SCATTER_DIAMOND_SIDE_AXIAL_SHIFT_PX - perpX * diamBkHalfW,
            py + dirY * SCATTER_DIAMOND_SIDE_AXIAL_SHIFT_PX - perpY * diamBkHalfW,
          );
          emitOffsetBackingTriangle(g, s1Ax, s1Ay, s1Bx, s1By, s1Cx, s1Cy, BACKING_TRIANGLE_PAD_PX);
          emitOffsetBackingTriangle(g, s2Ax, s2Ay, s2Bx, s2By, s2Cx, s2Cy, BACKING_TRIANGLE_PAD_PX);
        }

        if (drawForeground) {
          const glowColor = lerpColorHex(BURN_RIM_STEADY, THERMAL_WARM_FLASH, effFlash);
          const glowAlpha = lerp(0.78, 0.94, effFlash);
          const coreColor = lerpColorHex(0xf7c96e, 0xfff3c4, effFlash);
          const coreAlpha = lerp(0.9, 1.0, effFlash);

          // Pass 2: Short wide hot buckshot fan wake + jagged diamond + trailing splinters
          setPendingFillStyle(glowColor, glowAlpha);
          emitTriangle(g, fanAx, fanAy, fanBx, fanBy, fanCx, fanCy);
          // Jagged primary buckshot diamond shard
          setPendingFillStyle(coreColor, coreAlpha);
          fillQuad(
            g,
            px + dirX * diamFront,
            py + dirY * diamFront,
            px + perpX * diamHalfW,
            py + perpY * diamHalfW,
            px - dirX * diamBack,
            py - dirY * diamBack,
            px - perpX * diamHalfW,
            py - perpY * diamHalfW,
          );
          // Two staggered trailing hot slag splinters
          setPendingFillStyle(glowColor, glowAlpha);
          emitTriangle(g, s1Ax, s1Ay, s1Bx, s1By, s1Cx, s1Cy);
          emitTriangle(g, s2Ax, s2Ay, s2Bx, s2By, s2Cx, s2Cy);
        }
        break;
      }

      case 'escalating_lance': {
        // 贯灰: bold cyan/amber-gold magnetic spear with lead stabilization collar & pierce escalation
        const pierced = Math.max(0, Math.trunc(finiteOr(proj.piercedCount, 0)));
        const ramp = clamp01(pierced / 5);
        const spearLen = 38 + ramp * 22 + (isRedline ? 6 : 0);
        const sheathW = 5.2 + ramp * 2.6;
        const coreW = 2.2 + ramp * 1.4;
        // Always render 1 lead magnetic stabilization collar at pierced=0 so the lance reads distinctly over the 6px center dash,
        // escalating to 2..4 electrostatic penetration chevrons as piercedCount climbs.
        const chevronCount = Math.min(4, 1 + pierced);
        const chevronW = 2.0;

        const spearHalfW = sheathW * 0.84;
        const spearAx = px + dirX * 8 + perpX * spearHalfW;
        const spearAy = py + dirY * 8 + perpY * spearHalfW;
        const spearBx = px + dirX * 21;
        const spearBy = py + dirY * 21;
        const spearCx = px + dirX * 8 - perpX * spearHalfW;
        const spearCy = py + dirY * 8 - perpY * spearHalfW;

        if (drawBacking) {
          // Pass 1: Batched 0x0d1015 dark backing underneath lance sheath (capped at +11 inside spearhead), spearhead (+1.2px exact edge-normal) & chevrons (single fillStyle)
          setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
          fillThickLineStyled(
            g,
            px - dirX * spearLen,
            py - dirY * spearLen,
            px + dirX * 11,
            py + dirY * 11,
            sheathW + GROUND_CUE_BACKING_PAD_PX,
          );
          emitOffsetBackingTriangle(g, spearAx, spearAy, spearBx, spearBy, spearCx, spearCy, BACKING_TRIANGLE_PAD_PX);
          for (let c = 0; c < chevronCount; c += 1) {
            const back = 6 + c * 9;
            const wing = 6.2 + ramp * 3.0 - c * 0.55;
            const cxPt = px - dirX * back;
            const cyPt = py - dirY * back;
            fillThickLineStyled(
              g,
              cxPt + dirX * 3.6,
              cyPt + dirY * 3.6,
              cxPt - dirX * 3.8 + perpX * wing,
              cyPt - dirY * 3.8 + perpY * wing,
              chevronW + GROUND_CUE_BACKING_PAD_PX,
            );
            fillThickLineStyled(
              g,
              cxPt + dirX * 3.6,
              cyPt + dirY * 3.6,
              cxPt - dirX * 3.8 - perpX * wing,
              cyPt - dirY * 3.8 - perpY * wing,
              chevronW + GROUND_CUE_BACKING_PAD_PX,
            );
          }
        }

        if (drawForeground) {
          const outerSteady = lerpColorHex(LANCE_CYAN_STEADY, LANCE_GOLD_STEADY, ramp);
          const outerFlash = lerpColorHex(LANCE_CYAN_FLASH, LANCE_GOLD_FLASH, ramp);
          const outerColor = lerpColorHex(outerSteady, outerFlash, effFlash);
          const outerAlpha = lerp(0.78, 0.95, effFlash);

          const coreSteady = lerpColorHex(LANCE_CORE_CYAN_STEADY, LANCE_CORE_GOLD_STEADY, ramp);
          const coreFlash = lerpColorHex(LANCE_CORE_CYAN_FLASH, LANCE_CORE_GOLD_FLASH, ramp);
          const coreColor = lerpColorHex(coreSteady, coreFlash, effFlash);
          const coreAlpha = lerp(0.92, 1.0, effFlash);

          // Pass 2: Bold magnetic needle sheath (+11 recessed inside spearhead) -> spearhead -> outerColor chevrons -> continuous incandescent coreColor spine
          fillThickLine(
            g,
            px - dirX * spearLen,
            py - dirY * spearLen,
            px + dirX * 11,
            py + dirY * 11,
            sheathW,
            outerColor,
            outerAlpha,
          );
          // Needle spearhead triangle (kept at fgTris[2] for downstream silhouette geometry invariants)
          setPendingFillStyle(coreColor, coreAlpha);
          emitTriangle(g, spearAx, spearAy, spearBx, spearBy, spearCx, spearCy);
          // Lead stabilization collar (pierced=0) + escalating electrostatic penetration chevrons (1..4 rings, dir <= -2.4)
          // emitted strictly BEFORE the incandescent spine so dark outerColor chevrons never break the bright spine.
          setPendingFillStyle(outerColor, outerAlpha);
          for (let c = 0; c < chevronCount; c += 1) {
            const back = 6 + c * 9;
            const wing = 6.2 + ramp * 3.0 - c * 0.55;
            const cxPt = px - dirX * back;
            const cyPt = py - dirY * back;
            fillThickLineStyled(
              g,
              cxPt + dirX * 3.6,
              cyPt + dirY * 3.6,
              cxPt - dirX * 3.8 + perpX * wing,
              cyPt - dirY * 3.8 + perpY * wing,
              chevronW,
            );
            fillThickLineStyled(
              g,
              cxPt + dirX * 3.6,
              cyPt + dirY * 3.6,
              cxPt - dirX * 3.8 - perpX * wing,
              cyPt - dirY * 3.8 - perpY * wing,
              chevronW,
            );
          }
          // Continuous incandescent needle spine strictly ABOVE sheath & chevrons
          fillThickLine(
            g,
            px - dirX * (spearLen * 0.8),
            py - dirY * (spearLen * 0.8),
            px + dirX * 16,
            py + dirY * 16,
            coreW,
            coreColor,
            coreAlpha,
          );
        }
        break;
      }

      case 'delayed_mortar': {
        // 余烬: ground impact reticle showing exact blastRadius + parabolic arcing mortar shell
        const progress = resolveMortarProgress(proj);
        const blastR = Math.max(12, finiteOr(proj.blastRadius, Math.max(radius * 3, 52)));
        const targetX = finiteOr(proj.targetX, px);
        const targetY = finiteOr(proj.targetY, py);

        const reticleColor = drawForeground
          ? lerpColorHex(MORTAR_RETICLE_STEADY, MORTAR_RETICLE_FLASH, effFlash)
          : MORTAR_RETICLE_STEADY;

        // 1. Ground impact blastRadius reticle (precomputed polygon segments, ZERO arc/strokeCircle)
        // Optional reticleClipBounds keeps the ground reticle strictly inside the combat highway while
        // clipBounds allows the launching airborne mortar shell to emerge visibly from the turret barrel.
        let drawReticle = true;
        if (reticleClipBounds !== undefined) {
          if (!reticleClipBounds || typeof reticleClipBounds !== 'object') {
            drawReticle = false;
          } else {
            const rMinX = reticleClipBounds.minX;
            const rMaxX = reticleClipBounds.maxX;
            const rMinY = reticleClipBounds.minY;
            const rMaxY = reticleClipBounds.maxY;
            if (isInvalidTurretClipBounds(rMinX, rMaxX, rMinY, rMaxY)) {
              drawReticle = false;
            } else {
              activeClipEnabled = true;
              activeClipMinX = rMinX;
              activeClipMaxX = rMaxX;
              activeClipMinY = rMinY;
              activeClipMaxY = rMaxY;
            }
          }
        }
        if (drawReticle) {
          const countdownR = Math.max(4, blastR * (1 - progress * 0.85));
          const tickIn = Math.max(2, blastR - 7);
          const tickOut = blastR + 4;

          if (drawBacking) {
            // Pass 1: Batched 0x0d1015 dark backing underneath ground impact reticle rings & cardinal ticks
            setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
            fillPolyRing(g, targetX, targetY, blastR, 2.8 + GROUND_CUE_BACKING_PAD_PX, UNIT_CIRCLE_20, 2);
            fillPolyRing(g, targetX, targetY, countdownR, 2.0 + GROUND_CUE_BACKING_PAD_PX, UNIT_CIRCLE_16, 1);
            fillThickLineStyled(g, targetX + tickIn, targetY, targetX + tickOut, targetY, 2.2 + GROUND_CUE_BACKING_PAD_PX);
            fillThickLineStyled(g, targetX - tickIn, targetY, targetX - tickOut, targetY, 2.2 + GROUND_CUE_BACKING_PAD_PX);
            fillThickLineStyled(g, targetX, targetY + tickIn, targetX, targetY + tickOut, 2.2 + GROUND_CUE_BACKING_PAD_PX);
            fillThickLineStyled(g, targetX, targetY - tickIn, targetX, targetY - tickOut, 2.2 + GROUND_CUE_BACKING_PAD_PX);
          }

          if (drawForeground) {
            const pulse01 =
              effFlash > 0 && !reducedMotion
                ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * MORTAR_RETICLE_PULSE_HZ)
                : 0;
            const reticleAlpha = clamp(0.86 + (0.04 + 0.06 * pulse01) * effFlash, 0.86, 0.96);
            const innerReticleAlpha = clamp(0.82 + (0.06 + 0.06 * pulse01) * effFlash, 0.82, 0.94);

            // Pass 2: Foreground outer blast ring, shrinking fuse countdown ring & 4 cardinal bracket ticks
            setPendingFillStyle(reticleColor, reticleAlpha);
            fillPolyRing(g, targetX, targetY, blastR, 2.8, UNIT_CIRCLE_20, 2);
            fillThickLineStyled(g, targetX + tickIn, targetY, targetX + tickOut, targetY, 2.2);
            fillThickLineStyled(g, targetX - tickIn, targetY, targetX - tickOut, targetY, 2.2);
            fillThickLineStyled(g, targetX, targetY + tickIn, targetX, targetY + tickOut, 2.2);
            fillThickLineStyled(g, targetX, targetY - tickIn, targetX, targetY - tickOut, 2.2);

            // Shrinking fuse-countdown inner ring converging toward detonation center
            setPendingFillStyle(reticleColor, innerReticleAlpha);
            fillPolyRing(g, targetX, targetY, countdownR, 2.0, UNIT_CIRCLE_16, 1);
          }
        }

        // Restore projectile clipBounds for the airborne parabolic mortar shell & drop-shadow
        pendingStyleActive = false;
        activeClipEnabled = baseClipEnabled;
        activeClipMinX = baseClipMinX;
        activeClipMaxX = baseClipMaxX;
        activeClipMinY = baseClipMinY;
        activeClipMaxY = baseClipMaxY;

        // 2. Parabolic arcing mortar shell (scales up at mid-arc via sin(pi * progress))
        const arcLift = Math.sin(Math.PI * progress);
        const shellScale = 1 + 0.48 * arcLift;
        const shellR = Math.max(5.5, radius * 0.95) * shellScale;
        const shadowOffsetY = arcLift * 14;

        const finBaseDist = shellR * MORTAR_FIN_BASE_RATIO;
        const finTipDist = shellR * MORTAR_FIN_TIP_RATIO;
        const finHalfW = shellR * MORTAR_FIN_HALF_WIDTH_RATIO;
        const finAx = px - dirX * finBaseDist + perpX * finHalfW;
        const finAy = py - dirY * finBaseDist + perpY * finHalfW;
        const finBx = px - dirX * finTipDist;
        const finBy = py - dirY * finTipDist;
        const finCx = px - dirX * finBaseDist - perpX * finHalfW;
        const finCy = py - dirY * finBaseDist - perpY * finHalfW;

        if (drawBacking) {
          // Ground drop-shadow indicating height above asphalt
          setPendingFillStyle(COLOR_CHASSIS_DARK, 0.42);
          fillPolyDisk(g, px, py + shadowOffsetY, shellR * 0.78, UNIT_CIRCLE_8);

          // Pass 1 (shell): Batched 0x0d1015 @ 1.0 dark outer casing for bomb body & rear stabilizer fins (+1.2px exact perpendicular offset)
          // Emitting bomb outline before fin backing avoids dark-outline slicing of the bright fin while keeping fin backing immediately before the fin.
          setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
          fillPolyDisk(g, px, py, shellR + 1.2, UNIT_CIRCLE_12);
          emitOffsetBackingTriangle(g, finAx, finAy, finBx, finBy, finCx, finCy, BACKING_TRIANGLE_PAD_PX);
        }

        if (drawForeground) {
          // Pass 2 (shell): Bright stabilizer fin -> lifted 0x687382 bomb body (>= 3.05:1) -> dark recessed nose collar -> glowing warhead cap
          setPendingFillStyle(COLOR_CHASSIS_TRIM, 1);
          emitTriangle(g, finAx, finAy, finBx, finBy, finCx, finCy);
          setPendingFillStyle(COLOR_MORTAR_CASING, 1);
          fillPolyDisk(g, px, py, shellR, UNIT_CIRCLE_12);
          const warheadX = px + dirX * (shellR * 0.28);
          const warheadY = py + dirY * (shellR * 0.28);
          setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
          fillPolyDisk(g, warheadX, warheadY, shellR * 0.66, UNIT_CIRCLE_8);
          // Glowing incandescent incendiary warhead cap
          setPendingFillStyle(reticleColor, clamp(0.84 + 0.14 * effFlash, 0.84, 0.98));
          fillPolyDisk(g, warheadX, warheadY, shellR * 0.5, UNIT_CIRCLE_8);
        }
        break;
      }

      case 'returning_blade': {
        // 折潮: rotating 4-tooth industrial sawblade with WCAG-safe < 3.0 Hz tooth-pass rate,
        // glowing visibly hotter (1.34x sweep boost) and spinning faster during 'hover' and 'return' phases
        const phase = resolveBladePhase(proj);
        const isHotPhase = phase === 'hover' || phase === 'return';
        const spinRateRadPerMs = isHotPhase
          ? BLADE_HOT_SPIN_RAD_PER_MS
          : BLADE_OUTBOUND_SPIN_RAD_PER_MS;
        const spinAngle = reducedMotion ? 0 : finiteOr(timeMs, 0) * spinRateRadPerMs;

        const bladeR = Math.max(9.5, radius * (isHotPhase ? 1.24 : 1.05));
        const outerRingR = bladeR + (isHotPhase ? 2.8 : 1.4);
        const outerRingW = isHotPhase ? 3.2 : 2.0;
        const toothOuterR = bladeR + (isHotPhase ? 5.2 : 3.8);
        const toothInnerR = bladeR * 0.64;

        // Precompute 4 sawblade tooth vertices once in module scratch so 'both' stays <= 24 trig calls
        // and independent 'backing'/'foreground' passes never read stale vertices from another blade.
        for (let t = 0; t < 4; t += 1) {
          const a0 = spinAngle + t * (Math.PI * 0.5);
          const aTip = a0 + 0.22;
          const aBack = a0 + 0.72;
          const base = t * 6;
          BLADE_TOOTH_VERT_SCRATCH[base] = px + Math.cos(a0) * toothInnerR;
          BLADE_TOOTH_VERT_SCRATCH[base + 1] = py + Math.sin(a0) * toothInnerR;
          BLADE_TOOTH_VERT_SCRATCH[base + 2] = px + Math.cos(aTip) * toothOuterR;
          BLADE_TOOTH_VERT_SCRATCH[base + 3] = py + Math.sin(aTip) * toothOuterR;
          BLADE_TOOTH_VERT_SCRATCH[base + 4] = px + Math.cos(aBack) * toothInnerR;
          BLADE_TOOTH_VERT_SCRATCH[base + 5] = py + Math.sin(aBack) * toothInnerR;
        }

        if (drawBacking) {
          // Pass 1: Batched 0x0d1015 dark backing underneath outer cutting-arc ring & 4 sawblade teeth (+1.2px exact edge-normal offset),
          // followed by opaque 0x0d1015 hub disc outer casing.
          setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
          fillPolyRing(g, px, py, outerRingR, outerRingW + GROUND_CUE_BACKING_PAD_PX, UNIT_CIRCLE_16);
          for (let t = 0; t < 4; t += 1) {
            const base = t * 6;
            emitOffsetBackingTriangle(
              g,
              BLADE_TOOTH_VERT_SCRATCH[base]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 1]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 2]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 3]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 4]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 5]!,
              BACKING_TRIANGLE_PAD_PX,
            );
          }
          setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
          fillPolyDisk(g, px, py, bladeR * 0.78 + 1.0, UNIT_CIRCLE_8);
        }

        if (drawForeground) {
          const rimColor = isHotPhase
            ? lerpColorHex(BLADE_HOT_STEADY, BLADE_HOT_FLASH, effFlash)
            : lerpColorHex(BLADE_OUTBOUND_STEADY, BLADE_OUTBOUND_FLASH, effFlash);
          const rimAlpha = isHotPhase
            ? lerp(0.84, 0.98, effFlash)
            : lerp(0.78, 0.9, effFlash);
          const hubFill = isHotPhase
            ? lerpColorHex(COLOR_CHASSIS_STEEL, BLADE_HOT_STEADY, 0.45)
            : COLOR_CHASSIS_STEEL;

          // Pass 2: Outer kinetic cutting-arc glow ring + 4 swept industrial sawblade teeth (reusing cached vertices)
          setPendingFillStyle(rimColor, rimAlpha);
          fillPolyRing(g, px, py, outerRingR, outerRingW, UNIT_CIRCLE_16);
          for (let t = 0; t < 4; t += 1) {
            const base = t * 6;
            emitTriangle(
              g,
              BLADE_TOOTH_VERT_SCRATCH[base]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 1]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 2]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 3]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 4]!,
              BLADE_TOOTH_VERT_SCRATCH[base + 5]!,
            );
          }

          // Octagonal metallic saw disc body + dark recessed thermal groove (WCAG >= 5.0:1) + central dark arbor cutout
          setPendingFillStyle(hubFill, 1);
          fillPolyDisk(g, px, py, bladeR * 0.78, UNIT_CIRCLE_8);
          setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
          fillPolyRing(g, px, py, bladeR * 0.5, isHotPhase ? 3.8 : 3.0, UNIT_CIRCLE_8);
          setPendingFillStyle(rimColor, rimAlpha);
          fillPolyRing(g, px, py, bladeR * 0.5, isHotPhase ? 2.2 : 1.5, UNIT_CIRCLE_8);
          setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
          fillPolyDisk(g, px, py, bladeR * 0.26, UNIT_CIRCLE_8);
        }
        break;
      }
    }
  } finally {
    pendingStyleActive = prevPendingStyleActive;
    pendingStyleColor = prevPendingStyleColor;
    pendingStyleAlpha = prevPendingStyleAlpha;
    activeClipEnabled = prevClipEnabled;
    activeClipMinX = prevClipMinX;
    activeClipMaxX = prevClipMaxX;
    activeClipMinY = prevClipMinY;
    activeClipMaxY = prevClipMaxY;
  }
}

/**
 * Renders cinderlob's persistent ground scorch/burn zone with dark charred base,
 * WCAG-safe pulsing ember rim (>= 3.0:1 over #25282f, monotonic 0% <= 50% <= 100%),
 * and deterministic rising ember flecks — strictly zero arc/circle calls.
 */
export function drawBurnZone(
  g: GraphicsLike,
  zone: BurnZoneSnapshot,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
): void {
  if (
    !isUsableTurretGraphics(g) ||
    !zone ||
    typeof zone !== 'object' ||
    !Number.isFinite(zone.x) ||
    !Number.isFinite(zone.y) ||
    !Number.isFinite(zone.radius) ||
    Math.abs(zone.x) > MAX_SAFE_TURRET_CLIP_COORD ||
    Math.abs(zone.y) > MAX_SAFE_TURRET_CLIP_COORD ||
    zone.radius <= 0 ||
    zone.radius > MAX_SAFE_TURRET_RADIUS
  ) {
    return;
  }
  const x = zone.x;
  const y = zone.y;
  const radius = zone.radius;

  const prevClipEnabled = activeClipEnabled;
  const prevClipMinX = activeClipMinX;
  const prevClipMaxX = activeClipMaxX;
  const prevClipMinY = activeClipMinY;
  const prevClipMaxY = activeClipMaxY;
  if (clipBounds !== undefined) {
    if (!clipBounds || typeof clipBounds !== 'object') {
      return;
    }
    const cMinX = clipBounds.minX;
    const cMaxX = clipBounds.maxX;
    const cMinY = clipBounds.minY;
    const cMaxY = clipBounds.maxY;
    if (
      isInvalidTurretClipBounds(cMinX, cMaxX, cMinY, cMaxY) ||
      x + radius <= cMinX ||
      x - radius >= cMaxX ||
      y + radius <= cMinY ||
      y - radius >= cMaxY
    ) {
      return;
    }
    activeClipEnabled = true;
    activeClipMinX = cMinX;
    activeClipMaxX = cMaxX;
    activeClipMinY = cMinY;
    activeClipMaxY = cMaxY;
  } else {
    activeClipEnabled = false;
  }

  try {
    const tone = fillBurnZoneVisualTone(
      burnZoneToneScratch,
      zone.remainingTicks,
      zone.maxTicks,
      flashVisible,
      flashIntensity,
      timeMs,
      reducedMotion,
    );
    if (tone.fade <= 0) {
      return;
    }

    const timeSec = reducedMotion ? 0 : finiteOr(timeMs, 0) * 0.001;
    const effFlash = effectiveFlash(flashVisible, flashIntensity);
    const pulse01 =
      effFlash > 0 && !reducedMotion
        ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * BURN_ZONE_PULSE_HZ)
        : 0;
    const seedBase = x * 0.013 + y * 0.007;
    const craterRot = (x * 0.017 + y * 0.011) % TWO_PI;

    // 1. Dark charred scorch crater base (pure precomputed polygon triangle fan)
    g.fillStyle(BURN_CHAR_OUTER, 0.56 * tone.fade);
    fillPolyDisk(g, x, y, radius, UNIT_CIRCLE_16);
    g.fillStyle(BURN_CHAR_INNER, 0.44 * tone.fade);
    fillPolyDisk(g, x, y, radius * 0.72, UNIT_CIRCLE_12);

    // 2. Soft warm molten-ember inner ring (r * 0.56, monotonic <= 0.14 Flash-OFF / <= 0.24 Flash-ON)
    const innerRingAlpha = clamp((0.14 + (0.06 + 0.04 * pulse01) * effFlash) * tone.fade, 0, 0.24);
    const innerRingW = Math.min(Math.max(2.4, radius * 0.085), radius * 0.44);
    g.fillStyle(tone.rimColor, innerRingAlpha);
    fillPolyRing(g, x, y, radius * 0.56, innerRingW, UNIT_CIRCLE_16);

    // 3. Four staggered asymmetric kinked 2-segment slag fracture veins (r * 0.15..0.68, strict 2-Pass with batched fillStyle)
    const recessAlpha = 0.86 * tone.fade;
    const veinCoreAlpha = tone.rimAlpha * 0.92;
    const veinTipAlpha = tone.rimAlpha * 0.86;
    const maxVeinW = radius * 0.62;
    // Pass 1: Batched dark scorched fracture recess backing (all 8 segments strictly before any bright core)
    if (recessAlpha > 0) {
      g.fillStyle(BURN_CHAR_OUTER, recessAlpha);
    }
    for (let v = 0; v < BURN_ZONE_SLAG_VEIN_COUNT; v += 1) {
      const off = v * 7;
      const baseAngle = craterRot + BURN_SLAG_VEIN_TABLE[off]!;
      const r0 = radius * BURN_SLAG_VEIN_TABLE[off + 1]!;
      const r1 = radius * BURN_SLAG_VEIN_TABLE[off + 2]!;
      const a1 = baseAngle + BURN_SLAG_VEIN_TABLE[off + 3]!;
      const r2 = radius * BURN_SLAG_VEIN_TABLE[off + 4]!;
      const a2 = baseAngle + BURN_SLAG_VEIN_TABLE[off + 5]!;
      const coreW = Math.min(BURN_SLAG_VEIN_TABLE[off + 6]!, maxVeinW * 0.72);
      const recessW1 = Math.min(coreW + 2.2, maxVeinW);
      const recessW2 = Math.min(coreW + 1.8, maxVeinW);

      const p0x = x + Math.cos(baseAngle) * r0;
      const p0y = y + Math.sin(baseAngle) * r0;
      const p1x = x + Math.cos(a1) * r1;
      const p1y = y + Math.sin(a1) * r1;
      const p2x = x + Math.cos(a2) * r2;
      const p2y = y + Math.sin(a2) * r2;

      BURN_SLAG_VEIN_SCRATCH[off] = p0x;
      BURN_SLAG_VEIN_SCRATCH[off + 1] = p0y;
      BURN_SLAG_VEIN_SCRATCH[off + 2] = p1x;
      BURN_SLAG_VEIN_SCRATCH[off + 3] = p1y;
      BURN_SLAG_VEIN_SCRATCH[off + 4] = p2x;
      BURN_SLAG_VEIN_SCRATCH[off + 5] = p2y;
      BURN_SLAG_VEIN_SCRATCH[off + 6] = coreW;

      if (recessAlpha > 0) {
        fillThickLineStyled(g, p0x, p0y, p1x, p1y, recessW1);
        fillThickLineStyled(g, p1x, p1y, p2x, p2y, recessW2);
      }
    }
    // Pass 2: Batched glowing molten ember inner cores & outer tips
    if (veinCoreAlpha > 0) {
      g.fillStyle(tone.rimColor, veinCoreAlpha);
      for (let v = 0; v < BURN_ZONE_SLAG_VEIN_COUNT; v += 1) {
        const off = v * 7;
        fillThickLineStyled(
          g,
          BURN_SLAG_VEIN_SCRATCH[off]!,
          BURN_SLAG_VEIN_SCRATCH[off + 1]!,
          BURN_SLAG_VEIN_SCRATCH[off + 2]!,
          BURN_SLAG_VEIN_SCRATCH[off + 3]!,
          BURN_SLAG_VEIN_SCRATCH[off + 6]!,
        );
      }
    }
    if (veinTipAlpha > 0) {
      g.fillStyle(tone.fleckColor, veinTipAlpha);
      for (let v = 0; v < BURN_ZONE_SLAG_VEIN_COUNT; v += 1) {
        const off = v * 7;
        fillThickLineStyled(
          g,
          BURN_SLAG_VEIN_SCRATCH[off + 2]!,
          BURN_SLAG_VEIN_SCRATCH[off + 3]!,
          BURN_SLAG_VEIN_SCRATCH[off + 4]!,
          BURN_SLAG_VEIN_SCRATCH[off + 5]!,
          BURN_SLAG_VEIN_SCRATCH[off + 6]! * 0.78,
        );
      }
    }

    // 4. Pulsing jagged WCAG-safe outer ember rim (bounded strictly inside radius for all radius > 0) + crackling inner ember highlights
    const outerRimW = Math.min(3.2, radius * 0.45);
    const outerBackW = Math.min(outerRimW + GROUND_CUE_BACKING_PAD_PX, radius * 0.72);
    const outerRimR = Math.max(outerBackW * 0.5, radius - outerBackW * 0.5);
    const innerRimW = Math.min(1.6, radius * 0.24);
    const innerBackW = Math.min(innerRimW + GROUND_CUE_BACKING_PAD_PX, radius * 0.48);
    const innerRimR = Math.min(radius * 0.86, Math.max(innerBackW * 0.5, radius - innerBackW * 0.5));

    // Pass 1: Batched 0x0d1015 dark backing rings strictly underneath outer & inner ember rims
    g.fillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA * tone.fade);
    fillPolyRing(g, x, y, outerRimR, outerBackW, BURN_JAGGED_RING_16);
    fillPolyRing(g, x, y, innerRimR, innerBackW, BURN_JAGGED_RING_16, 2);

    // Pass 2: Foreground outer & inner ember rims
    g.fillStyle(tone.rimColor, tone.rimAlpha);
    fillPolyRing(g, x, y, outerRimR, outerRimW, BURN_JAGGED_RING_16);
    g.fillStyle(tone.fleckColor, tone.rimAlpha * 0.84);
    fillPolyRing(g, x, y, innerRimR, innerRimW, BURN_JAGGED_RING_16, 2);

    // 5. Five tiny orbiting/flickering ember sparks (< 2.0 Hz flicker, Flash-OFF steady, WCAG >= 3.0:1)
    const maxOrbitSparkSize = radius * 0.24;
    for (let k = 0; k < BURN_ZONE_ORBIT_SPARK_COUNT; k += 1) {
      const off = k * 5;
      const orbAngle =
        craterRot + BURN_ORBIT_SPARK_TABLE[off]! + timeSec * BURN_ORBIT_SPARK_TABLE[off + 2]!;
      const orbR = radius * BURN_ORBIT_SPARK_TABLE[off + 1]!;
      const sparkHz = BURN_ORBIT_SPARK_TABLE[off + 3]!;
      const sparkFlicker01 =
        effFlash > 0 && !reducedMotion
          ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * sparkHz + seedBase * 3.7 + k * 1.9)
          : 0;
      const sparkSize = Math.min(
        BURN_ORBIT_SPARK_TABLE[off + 4]! * (0.85 + 0.25 * sparkFlicker01 * effFlash),
        maxOrbitSparkSize,
      );
      const sparkAlpha = clamp(
        (0.72 + (0.14 + 0.1 * sparkFlicker01) * effFlash) * tone.fade,
        0,
        0.96,
      );
      const sx = x + Math.cos(orbAngle) * orbR;
      const sy = y + Math.sin(orbAngle) * orbR * 0.88;

      g.fillStyle(tone.fleckColor, sparkAlpha);
      fillQuad(
        g,
        sx,
        sy - sparkSize,
        sx + sparkSize * 0.85,
        sy,
        sx,
        sy + sparkSize,
        sx - sparkSize * 0.85,
        sy,
      );
    }

    // 6. Deterministic rising ember flecks (triangle sparks drifting upward, clamped inside radius, WCAG >= 3.0:1)
    const maxFleckSize = radius * 0.25;
    const maxFleckSway = Math.min(3.5, radius * 0.15);
    for (let i = 0; i < BURN_ZONE_FLECK_COUNT; i += 1) {
      const phaseRaw = seedBase + (i + 0.5) * GOLDEN_RATIO_CONJUGATE + timeSec * (0.45 + (i % 3) * 0.14);
      const cycle = phaseRaw - Math.floor(phaseRaw);
      const angle = (i * 2.3999632 + seedBase * 5.1) % TWO_PI;
      const radialDist = radius * (0.18 + ((i * 7) % 10) * 0.068);
      const env = Math.sin(cycle * Math.PI);
      const size = Math.min((2.4 + (i % 3) * 0.7) * (0.65 + 0.35 * env), maxFleckSize);
      const padX = size * 0.85;
      const padTop = size * 1.25;
      const padBottom = size * 0.65;
      const fx = clamp(
        x + Math.cos(angle) * radialDist + Math.sin(cycle * TWO_PI + i) * maxFleckSway,
        x - radius + padX,
        x + radius - padX,
      );
      const fy = clamp(
        y + Math.sin(angle) * radialDist * 0.75 - cycle * Math.min(28, radius * 0.46),
        y - radius + padTop,
        y + radius - padBottom,
      );
      const fleckAlpha = tone.fleckAlpha * (0.92 + 0.08 * env);

      g.fillStyle(tone.fleckColor, fleckAlpha);
      emitTriangle(
        g,
        fx,
        fy - padTop,
        fx + padX,
        fy + padBottom,
        fx - padX,
        fy + padBottom,
      );
    }
  } finally {
    activeClipEnabled = prevClipEnabled;
    activeClipMinX = prevClipMinX;
    activeClipMaxX = prevClipMaxX;
    activeClipMinY = prevClipMinY;
    activeClipMaxY = prevClipMaxY;
  }
}
