import type { RecoilTier, TurretDelivery } from '../data/types.ts';
import {
  DEFAULT_REDLINE_MAX_RATIO,
} from './throttleRedline';
import {
  fillPolyCanvas2DInterleaved,
  fillTriangleCanvas2D,
  hasCanvas2DPolyMethods,
  hasFastFillTriangle,
} from './canvas2dFallback';
import { clamp, clamp01, lerp, sanitizeVisualTimeSec } from './config';
import { tryFillConvexPolyFanFastBatch, tryFillQuadFastBatch } from './fastGraphicsBatch';

/** Reference asphalt tone used for WCAG 1.4.11 contrast verification. */
export const TURRET_VISUALS_ASPHALT_HEX = 0x25282f;

export type ReturningBladePhase = 'outbound' | 'hover' | 'return';
export type DeliveryProjectilePassMode = 'both' | 'backing' | 'foreground';
export type BurnZonePassMode = 'both' | 'backing' | 'foreground';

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

/**
 * Dual-backend graphics surface for muzzle flash rendering:
 * - WebGL fast path when `typeof fillTriangle === 'function'` (0 strokePath, 0 fillPath, 0 earcut)
 * - Canvas2D fallback via closed polygon `beginPath`/`moveTo`/`lineTo`/`closePath`/`fillPath`
 */
export interface MuzzleFlashGraphicsLike {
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

export interface TurretMuzzleFlashOptions {
  x: number;
  y: number;
  angle: number;
  /** Normalized remaining flash lifetime in (0, 1] (remainingMs / totalMs). */
  progress: number;
  /** Combined redline & recoil-tier scale factor (> 0). */
  scale: number;
  delivery: TurretDelivery;
  inRedline: boolean;
  /** True when the shot fired in the overheat danger zone (`heatRatio > dangerThreshold`, non-overheated). */
  inDangerZone?: boolean | undefined;
  /** True when accessibility Flash is enabled and flashIntensity > 0. */
  flashVisible: boolean;
  /** Accessibility flash intensity in [0, 1]. */
  flashIntensity: number;
  /** False when cadence-throttled (< 3 Hz anti-strobe cap). */
  bright: boolean;
  /** Optional AABB clip rectangle (e.g. WORLD_PROJECTILE_CLIP_BOUNDS) constraining both WebGL & Canvas2D muzzle ink. */
  clipBounds?: TurretClipBounds | undefined;
  /** Optional Plan-A 2-Pass mode: `'backing'` emits dark contour only, `'foreground'` (default) emits outer + core. */
  passMode?: 'backing' | 'foreground' | undefined;
  /** Optional outward dark-backing contour pad in px (used only in `passMode: 'backing'`, default `2`). */
  backingPadPx?: number | undefined;
  /** Optional dark-backing hex color (used only in `passMode: 'backing'`, default `0x0d1015`). */
  backingColor?: number | undefined;
  /** Optional dark-backing alpha (used only in `passMode: 'backing'`). */
  backingAlpha?: number | undefined;
  /** Optional outer plume color override (e.g., `lerpColorMonotonic` 101-step scene ramp). */
  outerColorOverride?: number | undefined;
  /** Optional outer plume alpha override (e.g., exact scene monotonicity or `0.14 * t` throttled cap). */
  outerAlphaOverride?: number | undefined;
  /** Optional bright core alpha override (e.g., `0.96 * fi * t` continuous 0%->100% ramp). */
  coreAlphaOverride?: number | undefined;
  /** When true, smoothly interpolates `modeScale` from `MUZZLE_FLASH_OFF_SIZE_SCALE` (0%) to `1.0` (100%) by `flashIntensity`. */
  smoothMorph?: boolean | undefined;
  /** Optional 1-based fire sequence counter for deterministic twin-barrel / rotary muzzle alternation (0/undefined = centered baseline). */
  shotSeq?: number | undefined;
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
  /** True when a straight-line projectile has wall-banked off a highway guardrail (#28). */
  readonly hasWallBounced?: boolean | undefined;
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
  /** Optional rear-tail clearance clamp in px for escalating_lance, pierce_slug, rapid_stream, and breach_scatter so freshly fired shots stay clear of the muzzle tip. */
  readonly muzzleTailClampDist?: number | undefined;
  /** Optional cumulative projectile travel distance in px for breach_scatter range-falloff visual taper. */
  readonly traveledDist?: number | undefined;
  /** Optional optimal full-damage range limit in px (e.g. 220px for mawbore, 345px with choke bore). */
  readonly optimalRangeMax?: number | undefined;
  /** Optional far attenuation range ceiling in px (e.g. 760px for mawbore). */
  readonly falloffMaxRange?: number | undefined;
  /** Optional far-range damage multiplier (< 1 enables falloff; >= 1 or non-finite disables falloff matching sim). */
  readonly farRangeDamageMult?: number | undefined;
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
export const TURRET_FEEL_SAFETY_CAPS = /*#__PURE__*/ Object.freeze({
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
const MORTAR_TERMINAL_PROGRESS_START = 0.7;
const MORTAR_TERMINAL_PROGRESS_SPAN = 0.3;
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
// [M5-13B] Exact -0.32px edge-normal inset on breach_scatter Pass-2 primary diamond inside unchanged Pass-1
// 0x0d1015 backing -> uniform 1.52px obsidian contour rim on all 4 edges with 0.00px outer/rear clearance expansion
// (100% preserves SCATTER_DIAMOND_BACK_EXTEND_PX, rawLatHalf, and r >= 38.5px muzzle wall clearance).
const SCATTER_DIAMOND_FG_INSET_PX = 0.32;
const SCATTER_DIAMOND_FG_INSET_RATIO = SCATTER_DIAMOND_FG_INSET_PX / BACKING_TRIANGLE_PAD_PX;
const SCATTER_DIAMOND_FG_FRONT_INSET_PX =
  SCATTER_DIAMOND_FRONT_EXTEND_PX * SCATTER_DIAMOND_FG_INSET_RATIO;
const SCATTER_DIAMOND_FG_BACK_INSET_PX =
  SCATTER_DIAMOND_BACK_EXTEND_PX * SCATTER_DIAMOND_FG_INSET_RATIO;
const SCATTER_DIAMOND_FG_LATERAL_INSET_PX =
  SCATTER_DIAMOND_SIDE_LATERAL_EXTEND_PX * SCATTER_DIAMOND_FG_INSET_RATIO;
const SCATTER_DIAMOND_FG_SIDE_AXIAL_SHIFT_PX =
  SCATTER_DIAMOND_SIDE_AXIAL_SHIFT_PX * SCATTER_DIAMOND_FG_INSET_RATIO;
const SCATTER_FAN_REAR_PX = 16;
const SCATTER_FAN_REAR_BACKING_PX = SCATTER_FAN_REAR_PX + BACKING_TRIANGLE_PAD_PX;
const SCATTER_S1_REAR_BACKING_PX = 8.5 + 3.0 + BACKING_TRIANGLE_PAD_PX;
const SCATTER_S2_REAR_BACKING_PX = 11.5 + 2.8 + BACKING_TRIANGLE_PAD_PX;
const BURN_ZONE_PULSE_HZ = 1.55;
const BURN_ZONE_FLECK_COUNT = 6;
const BURN_ZONE_SLAG_VEIN_COUNT = 4;
const BURN_ZONE_ORBIT_SPARK_COUNT = 5;
const MAX_DELIVERY_VISUAL_RADIUS = 2048;
const MAX_MORTAR_VISUAL_BLAST_RADIUS = 2048;
const MAX_BURN_ZONE_VISUAL_RADIUS = 2048;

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
// Obsidian dark contour backing matching M5-5 live barrel contour (0x0c0f14, WCAG >= 10.75:1 vs steel trim / >= 11.36:1 vs crown lip)
// used where existing audit tests assert exact 0x0d1015 counts (mortar crown/sight fin, blade disc teeth).
const COLOR_BARREL_CONTOUR_DARK = 0x0c0f14;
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

/**
 * High-contrast protruding barrel crown, mouth-lip & cooling-rib highlight ramps
 * (strictly channel-wise & luminance-wise monotonic steady <= flash):
 * - Machined steel trim (0xb8c3d1 -> 0xd6e0ec): WCAG 1.4.11 >= 5.78:1 over #374151, >= 8.71:1 over #1f242d, >= 10.70:1 over #0d1015.
 * - Steel-amber crown/mouth lip (0xe3c389 -> 0xf7dda0): WCAG 1.4.11 >= 6.10:1 over #374151, >= 9.20:1 over #1f242d, >= 11.30:1 over #0d1015.
 */
export const TURRET_BARREL_STEEL_TRIM_STEADY_HEX = 0xb8c3d1;
export const TURRET_BARREL_STEEL_TRIM_FLASH_HEX = 0xd6e0ec;
export const TURRET_BARREL_MORTAR_LIP_STEADY_HEX = 0xe3c389;
export const TURRET_BARREL_MORTAR_LIP_FLASH_HEX = 0xf7dda0;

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
const LANCE_GOLD_REDLINE_STEADY = 0xffc652;
const LANCE_GOLD_REDLINE_FLASH = 0xfff282;
const LANCE_CORE_GOLD_STEADY = 0xfae29c;
const LANCE_CORE_GOLD_FLASH = 0xfffbeb;

const PIERCE_WAKE_REDLINE_FLASH = 0xfff08a;
// [M5-28] Ricochet (#05) & guardrail bankshot (#28) deflected-bolt electric palettes
// (strictly channel-wise monotonic steady <= flash, max channel <= 0xfe, alpha <= 0.98,
// WCAG >= 3.07:1 bare & over 2x Bulwark aura across all 101 Flash steps, dRGB >= 90 vs unbounced):
const RAPID_BOUNCED_OUTER_STEADY = 0x56c8f2;
const RAPID_BOUNCED_OUTER_FLASH = 0x7ce0fc;
const RAPID_BOUNCED_OUTER_REDLINE_STEADY = 0x6ad6fa;
const RAPID_BOUNCED_OUTER_REDLINE_FLASH = 0x98ecfe;
const RAPID_BOUNCED_CORE_STEADY = 0xf6e6b8;
const RAPID_BOUNCED_CORE_FLASH = 0xfef4c8;
// [M5-36] rapid_stream (ashrain) live multi-pierce (piercedCount 1..3+) thermal bolt escalation endpoints
// (strictly channel-wise monotonic steady <= flash & base <= peak, max channel <= 0xfe, alpha <= 0.98,
// WCAG >= 3.32:1 bare & over 2x Bulwark aura across all 101 Flash steps, M5-28 deflected dRGB >= 127):
const RAPID_PIERCE_OUTER_STEADY = 0xfeca66;
const RAPID_PIERCE_OUTER_FLASH = 0xfee68a;
const RAPID_PIERCE_OUTER_REDLINE_STEADY = 0xfeca64;
const RAPID_PIERCE_OUTER_REDLINE_FLASH = 0xfef294;
const RAPID_BOUNCED_PIERCE_OUTER_STEADY = 0x76dcf8;
const RAPID_BOUNCED_PIERCE_OUTER_FLASH = 0xa2ecfe;
const RAPID_BOUNCED_PIERCE_OUTER_REDLINE_STEADY = 0x8ae6fc;
const RAPID_BOUNCED_PIERCE_OUTER_REDLINE_FLASH = 0xb8f4fe;

const PIERCE_BOUNCED_WAKE_STEADY = 0x54c6f0;
const PIERCE_BOUNCED_WAKE_TIER3_STEADY = 0x72daf8;
const PIERCE_BOUNCED_WAKE_FLASH = 0x7ee0fc;
const PIERCE_BOUNCED_WAKE_TIER3_FLASH = 0x8ce8fe;
const PIERCE_BOUNCED_WAKE_REDLINE_FLASH = 0x8ee6fe;
const PIERCE_BOUNCED_WAKE_TIER3_REDLINE_FLASH = 0xa0f0fe;

const LANCE_BOUNCED_VIOLET_STEADY = 0xe8a6fe;
const LANCE_BOUNCED_VIOLET_FLASH = 0xfeb2fe;
const LANCE_BOUNCED_ROSE_STEADY = 0xfeacdc;
const LANCE_BOUNCED_ROSE_FLASH = 0xfebce6;
const LANCE_BOUNCED_ROSE_REDLINE_STEADY = 0xfeb0f0;
const LANCE_BOUNCED_ROSE_REDLINE_FLASH = 0xfebcf4;
const LANCE_BOUNCED_CORE_VIOLET_STEADY = 0xf0d6fe;
const LANCE_BOUNCED_CORE_VIOLET_FLASH = 0xfaeafe;
const LANCE_BOUNCED_CORE_ROSE_STEADY = 0xfedaf0;
const LANCE_BOUNCED_CORE_ROSE_FLASH = 0xfeeef8;

const MORTAR_RETICLE_STEADY = 0xf5a646;
const MORTAR_RETICLE_FLASH = 0xfde047;
const MORTAR_RETICLE_REDLINE_STEADY = 0xffbe4f;
const MORTAR_RETICLE_REDLINE_FLASH = 0xfff078;
// [M5-15] Incandescent lock-on terminal gold-white ramp (progress in (0.70, 1.0]):
// Strictly channel-wise monotonic vs MORTAR_RETICLE_* and steady <= flash (0 float & 0 8-bit inversions across 101 Flash steps).
const MORTAR_TERMINAL_STEADY = 0xffcf5c;
const MORTAR_TERMINAL_FLASH = 0xfff099;
const MORTAR_TERMINAL_REDLINE_STEADY = 0xffe07d;
const MORTAR_TERMINAL_REDLINE_FLASH = 0xfff9c2;

const BLADE_OUTBOUND_STEADY = 0x82bedc;
const BLADE_OUTBOUND_FLASH = 0xbae6fd;
const BLADE_OUTBOUND_REDLINE_STEADY = 0x8fd0ee;
const BLADE_OUTBOUND_REDLINE_FLASH = 0xd0f0ff;
const BLADE_HOT_STEADY = 0xf5a646;
const BLADE_HOT_FLASH = 0xfef08a;
const BLADE_HOT_REDLINE_STEADY = 0xffca5a;
const BLADE_HOT_REDLINE_FLASH = 0xfff8b8;
// [M5-32] Live multi-cleave thermal escalation endpoints (strictly channel-wise monotonic steady <= flash
// and base <= cleavePeak; outbound stays cool B > R distinct from amber hot-phase baseline; WCAG >= 3.05:1):
const BLADE_OUTBOUND_CLEAVE_STEADY = 0xb0eee8;
const BLADE_OUTBOUND_CLEAVE_FLASH = 0xd8f8fe;
const BLADE_OUTBOUND_REDLINE_CLEAVE_STEADY = 0xc2f0f6;
const BLADE_OUTBOUND_REDLINE_CLEAVE_FLASH = 0xe4faff;
const BLADE_HOT_CLEAVE_STEADY = 0xfecc72;
const BLADE_HOT_CLEAVE_FLASH = 0xfef8be;
const BLADE_HOT_REDLINE_CLEAVE_STEADY = 0xffe492;
const BLADE_HOT_REDLINE_CLEAVE_FLASH = 0xfffce4;
const BLADE_HUB_CLEAVE_WARM = 0xfee08c;

const SCATTER_GLOW_STEADY = 0xf2ab44;
const SCATTER_GLOW_REDLINE_FLASH = 0xffe65c;
// [M5-24] Cooled smoky-copper far-range falloff ember ramp (channel-wise monotonic steady <= flash,
// WCAG >= 3.13:1 bare across all 5 surfaces & >= 3.25:1 over #333845+2x Bulwark aura, >= 5.41:1 Pass-1 backed over #464b56+2x):
const SCATTER_GLOW_FAR_STEADY = 0xe0a674;
const SCATTER_GLOW_FAR_FLASH = 0xf0c088;
const SCATTER_GLOW_FAR_REDLINE_FLASH = 0xf6cc8c;
// [M5-13B] Forged tungsten-steel cyan buckshot diamond core (channel-wise monotonic 0x2e8fc6 -> 0x3497d0 @ 0.96 -> 1.00):
// WCAG >= 3.14:1 & dRGB >= 229 directly vs normal white blast core, >= 2.40:1 & dRGB >= 253 vs redline yellow core,
// >= 3.35:1 vs obsidian 0x0d1015@0.85 rim over blast core, >= 3.13:1 bare over #333845, and CVD-safe vs warm amber petals.
const SCATTER_CORE_STEADY = 0x2e8fc6;
const SCATTER_CORE_FLASH = 0x3497d0;
const BURN_CHAR_OUTER = 0x141316;
const BURN_CHAR_INNER = 0x221714;
const BURN_RIM_STEADY = 0xff8e4a;
const BURN_RIM_FLASH = 0xffae5e;
const BURN_FLECK_STEADY = 0xf4a644;
const BURN_FLECK_FLASH = 0xffac5e;
// [M5-33] Fresh-impact incandescent thermal cooling endpoints (first 30% of crater life, lifeRatio in (0.70, 1.0]).
// Channel-wise monotonic (STEADY <= FRESH_STEADY <= FRESH_FLASH & FLASH <= FRESH_FLASH), zero 0xffffff blowout,
// 0 float & 0 8-bit Flash inversions across 101 steps on #181c23..#464b56, and 100% bit-exact at lifeRatio <= 0.70.
const BURN_FRESH_LIFE_START = 0.7;
const BURN_FRESH_LIFE_SPAN = 0.3;
const BURN_RIM_FRESH_STEADY = 0xffba64;
const BURN_RIM_FRESH_FLASH = 0xffda8c;
const BURN_FLECK_FRESH_STEADY = 0xfec86a;
const BURN_FLECK_FRESH_FLASH = 0xffe492;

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

function buildMuzzleArcStripTable(
  segments: number,
  startPhi: number,
  endPhi: number,
  rInFn: (u: number) => number,
  rOutFn: (u: number) => number,
): Float32Array {
  const count = segments + 1;
  const table = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    const u = i / segments;
    const phi = startPhi + (endPhi - startPhi) * u;
    const off = i * 4;
    table[off] = Math.cos(phi);
    table[off + 1] = Math.sin(phi);
    table[off + 2] = rInFn(u);
    table[off + 3] = rOutFn(u);
  }
  return table;
}

const UNIT_CIRCLE_8 = buildUnitCircleTable(8);
const UNIT_CIRCLE_10 = buildUnitCircleTable(10);
const UNIT_CIRCLE_12 = buildUnitCircleTable(12);
const UNIT_CIRCLE_16 = buildUnitCircleTable(16);
const UNIT_CIRCLE_20 = buildUnitCircleTable(20);
const BURN_JAGGED_RING_16 = buildJaggedRingTable(16);

// Precomputed zero-GC geometry LUTs for 6-turret bespoke muzzle flash silhouettes.
// Each arc strip table packs 4 floats per sample: [cos(phi), sin(phi), rIn, rOut].
// delayed_mortar (cinderlob): thick cupped upward crescent (r in [7.0, 13.6]) + detached outer propellant halo ring (r in [16.2, 18.8]).
const MORTAR_CRESCENT_OUTER_LUT = buildMuzzleArcStripTable(
  6,
  -1.2,
  1.2,
  (u) => 13.6 - 6.6 * (0.2 + 0.8 * Math.cos((u - 0.5) * Math.PI)),
  () => 13.6,
);
const MORTAR_HALO_OUTER_LUT = buildMuzzleArcStripTable(
  8,
  -1.52,
  1.52,
  () => 16.2,
  () => 18.8,
);
const MORTAR_CRESCENT_CORE_LUT = buildMuzzleArcStripTable(
  6,
  -0.95,
  0.95,
  (u) => 12.2 - 3.8 * (0.25 + 0.75 * Math.cos((u - 0.5) * Math.PI)),
  () => 12.2,
);

// returning_blade (tidereel): asymmetric swept twin rotary launch arcs with strict 0.28 rad angular gap (-0.78 < -0.50).
const BLADE_PRIMARY_OUTER_LUT = buildMuzzleArcStripTable(
  7,
  -0.5,
  1.25,
  (u) => 13.5 + 8.0 * u - (1.0 + 5.2 * Math.sin(u * Math.PI)),
  (u) => 13.5 + 8.0 * u,
);
const BLADE_SECONDARY_OUTER_LUT = buildMuzzleArcStripTable(
  5,
  -1.58,
  -0.78,
  (u) => 10.5 + 3.7 * u - (0.9 + 3.2 * Math.sin(u * Math.PI)),
  (u) => 10.5 + 3.7 * u,
);
const BLADE_PRIMARY_CORE_LUT = buildMuzzleArcStripTable(
  6,
  -0.32,
  1.08,
  (u) => 14.3 + 6.4 * u - (0.7 + 2.4 * Math.sin(u * Math.PI)),
  (u) => 14.3 + 6.4 * u,
);
const BLADE_SECONDARY_CORE_LUT = buildMuzzleArcStripTable(
  4,
  -1.42,
  -0.92,
  (u) => 11.0 + 2.6 * u - (0.6 + 1.4 * Math.sin(u * Math.PI)),
  (u) => 11.0 + 2.6 * u,
);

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

function sanitizeTurretVisualTimeSec(timeMs: number): number {
  return sanitizeVisualTimeSec(timeMs);
}

const MAX_SAFE_TURRET_INTENSITY = 1e6;
const TURRET_TONE_MACRO_STEPS = 12;

function effectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (
    flashVisible !== true ||
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_SAFE_TURRET_INTENSITY
  ) {
    return 0;
  }
  return clamp01(flashIntensity);
}

function quantizeTurretFlash(effFlash: number): number {
  if (effFlash <= 0) {
    return 0;
  }
  if (effFlash >= 1) {
    return 1;
  }
  return Math.round(effFlash * TURRET_TONE_MACRO_STEPS) / TURRET_TONE_MACRO_STEPS;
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
  if (proj.delivery !== undefined && proj.delivery !== null) {
    return proj.delivery;
  }
  const weapon = typeof proj.weaponId === 'string' ? proj.weaponId.trim().toLowerCase() : '';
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
// Preallocated convex polygon clip buffers for Canvas2D muzzle disks (10 verts -> <= 14 verts = 28 floats <= 32).
const MUZZLE_CLIP_BUF_A = new Float64Array(32);
const MUZZLE_CLIP_BUF_B = new Float64Array(32);
// Preallocated convex polygon fan scratch (up to 20 verts = 40 floats) for direct WebGL fast-batch disks.
const POLY_FAN_SCRATCH = new Float64Array(40);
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

function clipPolyAxis(
  inBuf: Float64Array,
  inCount: number,
  plane: 0 | 1 | 2 | 3,
  bound: number,
  outBuf: Float64Array,
): number {
  const isX = plane < 2;
  const isMin = (plane & 1) === 0;
  let outCount = 0;
  let px = inBuf[(inCount - 1) * 2]!;
  let py = inBuf[(inCount - 1) * 2 + 1]!;
  let pp = isX ? px : py;
  let pIn = isMin ? pp >= bound : pp <= bound;
  for (let i = 0; i < inCount; i += 1) {
    const cx = inBuf[i * 2]!;
    const cy = inBuf[i * 2 + 1]!;
    const cp = isX ? cx : cy;
    const cIn = isMin ? cp >= bound : cp <= bound;
    if (cIn) {
      if (!pIn && (isMin ? cp > bound : cp < bound)) {
        const t = clamp01((bound - pp) / (cp - pp));
        outBuf[outCount * 2] = isX ? bound : clampBetween(px + (cx - px) * t, px, cx);
        outBuf[outCount * 2 + 1] = isX ? clampBetween(py + (cy - py) * t, py, cy) : bound;
        outCount += 1;
      }
      outBuf[outCount * 2] = cx;
      outBuf[outCount * 2 + 1] = cy;
      outCount += 1;
    } else if (pIn && (isMin ? pp > bound : pp < bound)) {
      const t = clamp01((bound - pp) / (cp - pp));
      outBuf[outCount * 2] = isX ? bound : clampBetween(px + (cx - px) * t, px, cx);
      outBuf[outCount * 2 + 1] = isX ? clampBetween(py + (cy - py) * t, py, cy) : bound;
      outCount += 1;
    }
    px = cx;
    py = cy;
    pp = cp;
    pIn = cIn;
  }
  return outCount;
}

const MAX_SAFE_TURRET_CLIP_COORD = 1e6;
const MAX_SAFE_TURRET_CLIP_VERTEX = 1_020_000;
const MAX_SAFE_TURRET_RADIUS = 1e4;

function hasNonZeroPolyArea(buf: Float64Array, count: number): boolean {
  const ox = buf[0]!;
  const oy = buf[1]!;
  let area2 = 0;
  for (let i = 1; i + 1 < count; i += 1) {
    area2 +=
      (buf[i * 2]! - ox) * (buf[(i + 1) * 2 + 1]! - oy) -
      (buf[i * 2 + 1]! - oy) * (buf[(i + 1) * 2]! - ox);
  }
  return Math.abs(area2) > 1e-6;
}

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
    if (!(Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)) > 1e-6)) {
      return;
    }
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
    count = clipPolyAxis(cur, count, 0, minX, next);
    if (count < 3) {
      return;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxX > maxX) {
    count = clipPolyAxis(cur, count, 1, maxX, next);
    if (count < 3) {
      return;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMinY < minY) {
    count = clipPolyAxis(cur, count, 2, minY, next);
    if (count < 3) {
      return;
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }
  if (tMaxY > maxY) {
    count = clipPolyAxis(cur, count, 3, maxY, next);
    if (count < 3) {
      return;
    }
    cur = next;
  }

  if (!hasNonZeroPolyArea(cur, count)) {
    return;
  }
  if (pendingStyleActive) {
    g.fillStyle(pendingStyleColor, pendingStyleAlpha);
    pendingStyleActive = false;
  }
  if (!fastTri) {
    fillPolyCanvas2DInterleaved(g, cur, count);
    return;
  }
  if (count >= 4 && tryFillConvexPolyFanFastBatch(g, cur, count)) {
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
    if (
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
      Math.abs(y2) > MAX_SAFE_TURRET_CLIP_VERTEX
    ) {
      return;
    }
    const area2 = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (!(Math.abs(area2) > 1e-6)) {
      return;
    }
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
    emitTriangle(g, ax, ay, bx, by, cx, cy);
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
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(x3) ||
    !Number.isFinite(y3)
  ) {
    return;
  }
  const qMinX = Math.min(x0, x1, x2, x3);
  const qMaxX = Math.max(x0, x1, x2, x3);
  const qMinY = Math.min(y0, y1, y2, y3);
  const qMaxY = Math.max(y0, y1, y2, y3);
  if (activeClipEnabled) {
    if (
      isInvalidTurretClipBounds(activeClipMinX, activeClipMaxX, activeClipMinY, activeClipMaxY) ||
      qMaxX <= activeClipMinX ||
      qMinX >= activeClipMaxX ||
      qMaxY <= activeClipMinY ||
      qMinY >= activeClipMaxY
    ) {
      return;
    }
    if (
      !(
        qMinX >= activeClipMinX &&
        qMaxX <= activeClipMaxX &&
        qMinY >= activeClipMinY &&
        qMaxY <= activeClipMaxY
      )
    ) {
      emitTriangle(g, x0, y0, x1, y1, x2, y2);
      emitTriangle(g, x0, y0, x2, y2, x3, y3);
      return;
    }
  } else if (
    Math.abs(qMinX) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(qMaxX) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(qMinY) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(qMaxY) > MAX_SAFE_TURRET_CLIP_VERTEX
  ) {
    return;
  }
  const tri1NonZero = Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)) > 1e-6;
  const tri2NonZero = Math.abs((x2 - x0) * (y3 - y0) - (y2 - y0) * (x3 - x0)) > 1e-6;
  if (!tri1NonZero && !tri2NonZero) {
    return;
  }
  if (!tri1NonZero || !tri2NonZero) {
    if (tri1NonZero) {
      emitTriangle(g, x0, y0, x1, y1, x2, y2);
    }
    if (tri2NonZero) {
      emitTriangle(g, x0, y0, x2, y2, x3, y3);
    }
    return;
  }
  if (pendingStyleActive) {
    g.fillStyle(pendingStyleColor, pendingStyleAlpha);
    pendingStyleActive = false;
  }
  if (hasFastFillTriangle(g)) {
    if (!tryFillQuadFastBatch(g, x0, y0, x1, y1, x2, y2, x3, y3)) {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
      g.fillTriangle(x0, y0, x2, y2, x3, y3);
    }
  } else {
    fillTriangleCanvas2D(g, x0, y0, x1, y1, x2, y2);
    fillTriangleCanvas2D(g, x0, y0, x2, y2, x3, y3);
  }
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

function fillSymmetricRectPair(
  g: GraphicsLike,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  axialStart: number,
  axialEnd: number,
  lateralAbs: number,
  halfW: number,
): void {
  fillRotatedRectOffset(g, cx, cy, cos, sin, perpX, perpY, axialStart, axialEnd, -lateralAbs, halfW);
  fillRotatedRectOffset(g, cx, cy, cos, sin, perpX, perpY, axialStart, axialEnd, lateralAbs, halfW);
}

function fillSymmetricTrapezoidPair(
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
  lateralAbs: number,
): void {
  fillRotatedTrapezoid(g, cx, cy, cos, sin, perpX, perpY, axialStart, halfWStart, axialEnd, halfWEnd, -lateralAbs);
  fillRotatedTrapezoid(g, cx, cy, cos, sin, perpX, perpY, axialStart, halfWStart, axialEnd, halfWEnd, lateralAbs);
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
  if (!Number.isFinite(lenSq) || !(lenSq > 1e-8) || !Number.isFinite(width) || !(width > 0) || !(alpha > 0)) {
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
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || !(r > 1e-4)) {
    return;
  }
  const count = table.length >> 1;
  if (count < 3) {
    return;
  }
  if (activeClipEnabled) {
    if (
      isInvalidTurretClipBounds(activeClipMinX, activeClipMaxX, activeClipMinY, activeClipMaxY) ||
      cx + r <= activeClipMinX ||
      cx - r >= activeClipMaxX ||
      cy + r <= activeClipMinY ||
      cy - r >= activeClipMaxY
    ) {
      return;
    }
  } else if (
    Math.abs(cx) + r > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(cy) + r > MAX_SAFE_TURRET_CLIP_VERTEX
  ) {
    return;
  }
  if (
    hasFastFillTriangle(g) &&
    count <= 20 &&
    Math.abs(cx) + r <= MAX_SAFE_TURRET_CLIP_VERTEX &&
    Math.abs(cy) + r <= MAX_SAFE_TURRET_CLIP_VERTEX &&
    (!activeClipEnabled ||
      (cx - r >= activeClipMinX &&
        cx + r <= activeClipMaxX &&
        cy - r >= activeClipMinY &&
        cy + r <= activeClipMaxY))
  ) {
    for (let i = 0; i < count; i += 1) {
      POLY_FAN_SCRATCH[i * 2] = cx + table[i * 2]! * r;
      POLY_FAN_SCRATCH[i * 2 + 1] = cy + table[i * 2 + 1]! * r;
    }
    if (!hasNonZeroPolyArea(POLY_FAN_SCRATCH, count)) {
      return;
    }
    const p0x = POLY_FAN_SCRATCH[0]!;
    const p0y = POLY_FAN_SCRATCH[1]!;
    let allTrisNonZero = true;
    for (let i = 1; i + 1 < count; i += 1) {
      const ax = POLY_FAN_SCRATCH[i * 2]! - p0x;
      const ay = POLY_FAN_SCRATCH[i * 2 + 1]! - p0y;
      const bx = POLY_FAN_SCRATCH[(i + 1) * 2]! - p0x;
      const by = POLY_FAN_SCRATCH[(i + 1) * 2 + 1]! - p0y;
      if (!(Math.abs(ax * by - ay * bx) > 1e-6)) {
        allTrisNonZero = false;
        break;
      }
    }
    if (allTrisNonZero) {
      if (pendingStyleActive) {
        g.fillStyle(pendingStyleColor, pendingStyleAlpha);
        pendingStyleActive = false;
      }
      if (tryFillConvexPolyFanFastBatch(g, POLY_FAN_SCRATCH, count)) {
        return;
      }
      for (let i = 1; i + 1 < count; i += 1) {
        g.fillTriangle(
          p0x,
          p0y,
          POLY_FAN_SCRATCH[i * 2]!,
          POLY_FAN_SCRATCH[i * 2 + 1]!,
          POLY_FAN_SCRATCH[(i + 1) * 2]!,
          POLY_FAN_SCRATCH[(i + 1) * 2 + 1]!,
        );
      }
      return;
    }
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
  setPendingFillStyle(outlineColor, 1);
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
  setPendingFillStyle(fillColor, 1);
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
  inDangerZone?: boolean,
): MutableTurretThermalVisualTone {
  const h = clamp01(finiteOr(heatRatio, 0));
  const effFlash = quantizeTurretFlash(effectiveFlash(flashVisible, flashIntensity));
  const overheatedActive = overheated === true;
  const redlineActive = inRedline === true;
  const dangerActive =
    inDangerZone === true ||
    (inDangerZone === undefined && !redlineActive && h > DEFAULT_REDLINE_MAX_RATIO);

  if (overheatedActive || dangerActive) {
    out.color = effFlash > 0 ? lerpColorHex(THERMAL_CRITICAL_STEADY, THERMAL_CRITICAL_FLASH, effFlash) : THERMAL_CRITICAL_STEADY;
    out.alpha = lerp(0.84, 0.96, effFlash);
    out.accentColor = effFlash > 0 ? lerpColorHex(THERMAL_REDLINE_STEADY, THERMAL_REDLINE_FLASH, effFlash) : THERMAL_REDLINE_STEADY;
    out.accentAlpha = lerp(0.78, 0.94, effFlash);
    return out;
  }

  if (redlineActive) {
    out.color = effFlash > 0 ? lerpColorHex(THERMAL_REDLINE_STEADY, THERMAL_REDLINE_FLASH, effFlash) : THERMAL_REDLINE_STEADY;
    out.alpha = lerp(0.8, 0.96, effFlash);
    out.accentColor = effFlash > 0 ? lerpColorHex(THERMAL_WARM_STEADY, THERMAL_REDLINE_FLASH, effFlash) : THERMAL_WARM_STEADY;
    out.accentAlpha = lerp(0.78, 0.92, effFlash);
    return out;
  }

  if (h >= 0.45) {
    out.color = effFlash > 0 ? lerpColorHex(THERMAL_WARM_STEADY, THERMAL_WARM_FLASH, effFlash) : THERMAL_WARM_STEADY;
    out.alpha = lerp(0.78, 0.92, effFlash);
    out.accentColor = effFlash > 0 ? lerpColorHex(THERMAL_WARM_STEADY, THERMAL_REDLINE_FLASH, effFlash) : THERMAL_WARM_STEADY;
    out.accentAlpha = lerp(0.78, 0.92, effFlash);
    return out;
  }

  out.color = effFlash > 0 ? lerpColorHex(THERMAL_COOL_STEADY, THERMAL_COOL_FLASH, effFlash) : THERMAL_COOL_STEADY;
  out.alpha = lerp(0.8, 0.92, effFlash);
  out.accentColor = effFlash > 0 ? lerpColorHex(THERMAL_COOL_STEADY, THERMAL_COOL_FLASH, effFlash) : THERMAL_COOL_STEADY;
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
  inDangerZone?: boolean,
): TurretThermalVisualTone {
  return fillTurretThermalPalette(
    { color: 0, alpha: 0, accentColor: 0, accentAlpha: 0 },
    heatRatio,
    inRedline,
    flashVisible,
    flashIntensity,
    overheated,
    inDangerZone,
  );
}

let lastBurnZonePulse01 = 0;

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
    lastBurnZonePulse01 = 0;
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
  const timeSec = reducedMotion ? 0 : sanitizeTurretVisualTimeSec(timeMs);
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * BURN_ZONE_PULSE_HZ)
      : 0;
  lastBurnZonePulse01 = pulse01;
  const freshT =
    lifeRatio > BURN_FRESH_LIFE_START
      ? clamp01((lifeRatio - BURN_FRESH_LIFE_START) / BURN_FRESH_LIFE_SPAN)
      : 0;

  if (freshT > 0) {
    const rimSteady = lerpColorHex(BURN_RIM_STEADY, BURN_RIM_FRESH_STEADY, freshT);
    out.rimColor =
      effFlash > 0
        ? lerpColorHex(rimSteady, lerpColorHex(BURN_RIM_FLASH, BURN_RIM_FRESH_FLASH, freshT), effFlash)
        : rimSteady;
    out.rimAlpha = clamp(
      (0.86 + 0.04 * freshT + (0.06 - 0.02 * freshT + (0.04 - 0.02 * freshT) * pulse01) * effFlash) *
        fade,
      0,
      0.96,
    );
    if (reducedMotion) {
      out.fleckColor =
        effFlash > 0 ? lerpColorHex(BURN_FLECK_STEADY, BURN_FLECK_FLASH, effFlash) : BURN_FLECK_STEADY;
    } else {
      const fleckSteady = lerpColorHex(BURN_FLECK_STEADY, BURN_FLECK_FRESH_STEADY, freshT);
      out.fleckColor =
        effFlash > 0
          ? lerpColorHex(
              fleckSteady,
              lerpColorHex(BURN_FLECK_FLASH, BURN_FLECK_FRESH_FLASH, freshT),
              effFlash,
            )
          : fleckSteady;
    }
  } else {
    out.rimColor =
      effFlash > 0 ? lerpColorHex(BURN_RIM_STEADY, BURN_RIM_FLASH, effFlash) : BURN_RIM_STEADY;
    out.rimAlpha = clamp((0.86 + (0.06 + 0.04 * pulse01) * effFlash) * fade, 0, 0.96);
    out.fleckColor =
      effFlash > 0 ? lerpColorHex(BURN_FLECK_STEADY, BURN_FLECK_FLASH, effFlash) : BURN_FLECK_STEADY;
  }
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
  return typeof delivery === 'string' &&
    Object.prototype.hasOwnProperty.call(TURRET_FEEL_PROFILES, delivery)
    ? TURRET_FEEL_PROFILES[delivery]
    : TURRET_FEEL_PROFILES.rapid_stream;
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
  clipBounds?: TurretClipBounds,
  inDangerZone?: boolean,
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
  const prevPendingStyleActive = pendingStyleActive;
  const prevPendingStyleColor = pendingStyleColor;
  const prevPendingStyleAlpha = pendingStyleAlpha;
  pendingStyleActive = false;

  try {
    const safeCx = cx;
    const safeCy = cy;
    const safeAngle = finiteOr(angle, -Math.PI * 0.5);
    const safeRecoil = clamp(finiteOr(recoilPx, 0), -4, 18);
    const safeHeat = clamp01(finiteOr(heatRatio, 0));

    const cos = Math.cos(safeAngle);
    const sin = Math.sin(safeAngle);
    const perpX = -sin;
    const perpY = cos;
    const effFlash = effectiveFlash(flashVisible, flashIntensity);
    const overheatedActive = overheated === true;
    const redlineActive = inRedline === true;
    const dangerActive =
      inDangerZone === true ||
      (inDangerZone === undefined && !redlineActive && safeHeat > DEFAULT_REDLINE_MAX_RATIO);
    const thermal = fillTurretThermalPalette(
      barrelThermalScratch,
      safeHeat,
      redlineActive,
      flashVisible,
      flashIntensity,
      overheatedActive,
      inDangerZone,
    );
    const hotTint = overheatedActive
      ? 0.62
      : dangerActive
        ? 0.58
        : redlineActive
          ? 0.52
          : safeHeat * 0.45;
    const shroudMetal = lerpColorHex(COLOR_CHASSIS_BASE, 0x993424, hotTint);
    const barrelSteel = lerpColorHex(
      COLOR_CHASSIS_STEEL,
      thermal.color,
      overheatedActive ? 0.52 : dangerActive ? 0.5 : redlineActive ? 0.46 : safeHeat * 0.35,
    );
    const barrelSteelTrim =
      effFlash > 0
        ? lerpColorHex(
            TURRET_BARREL_STEEL_TRIM_STEADY_HEX,
            TURRET_BARREL_STEEL_TRIM_FLASH_HEX,
            effFlash,
          )
        : TURRET_BARREL_STEEL_TRIM_STEADY_HEX;
    const barrelCrownLip =
      effFlash > 0
        ? lerpColorHex(
            TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
            TURRET_BARREL_MORTAR_LIP_FLASH_HEX,
            effFlash,
          )
        : TURRET_BARREL_MORTAR_LIP_STEADY_HEX;

    switch (delivery) {
      case 'rapid_stream': {
        // 骤雨: twin-rail rotary autocannon emerging from ventilated heat shroud with high-contrast cooling ribs & slotted muzzle-brake shroud
        const s = 6 - safeRecoil;
        // Twin parallel rotary autocannon barrels painted BEFORE shroud so dark barrel outlines never slice glowing shroud louvers
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 32, -3.9, 2.0, barrelSteel);
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 32, 3.9, 2.0, barrelSteel);
        // Armored ventilated heat shroud over rear barrel stubs
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 21, 0, 8.6, shroudMetal);
        // Twin dark-backed high-contrast cooling-rib highlights flanking shroud outside recessed vent cavity (lat ±6.6, 0% louver overlap)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 1.6, s + 20.0, -6.6, 1.75);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 1.6, s + 20.0, 6.6, 1.75);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 2.4, s + 19.2, -6.6, 0.95);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 2.4, s + 19.2, 6.6, 0.95);
        // Recessed dark thermal vent cavity along shroud
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 3, s + 19, 0, 4.6);
        // 3 ventilated heat louver slots glowing with thermal state (100% unobstructed)
        setPendingFillStyle(thermal.color, thermal.alpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 4.5, s + 7.2, 0, 3.6);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 9.2, s + 11.9, 0, 3.6);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 13.9, s + 16.6, 0, 3.6);
        // Forward rotary stabilizer clamp collar
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 24, s + 27.5, 0, 6.4, COLOR_CHASSIS_TRIM);
        // High-contrast slotted muzzle-brake shroud at twin barrel tips (painted BEFORE tracer rail for 0% occlusion, inside s+33.25 footprint)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.0, 6.8, s + 33.2, 8.0);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.9, 5.8, s + 32.2, 6.9);
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 29.6, s + 31.3, -4.6, 1.3);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 29.6, s + 31.3, 4.6, 1.3);
        setPendingFillStyle(barrelCrownLip, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 31.3, s + 32.3, 0, 6.6);
        // Recessed dark groove + central thermal tracer rail between barrels (WCAG >= 4.8:1 over 0x11151d)
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 17.4, s + 31.1, 0, 2.1);
        setPendingFillStyle(thermal.color, thermal.alpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 18, s + 30.5, 0, 1.3);
        break;
      }

      case 'pierce_slug': {
        // 断脊: long heavy twin-beam rail barrel with dark-backed machined steel cross-bridge accents & bulky muzzle brake
        const s = 4 - safeRecoil;
        // Heavy reinforced breech block
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 14, 0, 10.6, COLOR_CHASSIS_SHADOW);
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 3, s + 12, 0, 8.2, shroudMetal);
        // Long twin-beam heavy rail bars
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10, s + 40, -5.4, 2.6, barrelSteel);
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10, s + 40, 5.4, 2.6, barrelSteel);
        // Twin electromagnetic stabilizer cross-bridges with obsidian-backed (0x0d1015) machined steel flank accents (outside |lat| <= 3.2 channel)
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 18, s + 21, 0, 8.6, COLOR_CHASSIS_MID, COLOR_PROJECTILE_CASING_DARK);
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28, s + 31, 0, 8.2, COLOR_CHASSIS_MID, COLOR_PROJECTILE_CASING_DARK);
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 17.0, s + 22.0, 6.5, 3.1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 27.0, s + 32.0, 6.35, 2.95);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 18.0, s + 21.0, 6.5, 2.0);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.0, s + 31.0, 6.35, 1.85);
        // Bulky flared heavy muzzle brake (0x0d1015 backing -> barrelSteelTrim bevel -> barrelCrownLip forward cheeks -> 0x11151d side notches),
        // painted BEFORE central plasma channel & muzzle thermal vent strip so both emissive tracks stay 100% unobstructed (0% overlap)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 36, 8.8, s + 45.5, 11.4);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 37.1, 7.6, s + 44.4, 10.0);
        setPendingFillStyle(barrelCrownLip, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 42.5, s + 44.4, 7.55, 1.75);
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 39.2, s + 42.2, 7.2, 1.8);
        // Recessed dark central rail accelerator track & glowing rail plasma channel (WCAG >= 4.8:1 over 0x11151d, 0% overlap)
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11, s + 39, 0, 3.2);
        setPendingFillStyle(thermal.color, thermal.alpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 38, 0, 2.1);
        // Recessed dark muzzle thermal vent groove seating accent strip at WCAG >= 4.8:1 (0% overlap)
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 41.7, s + 45.1, 0, 5.2);
        setPendingFillStyle(thermal.accentColor, thermal.accentAlpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 42.4, s + 44.6, 0, 4.4);
        break;
      }

      case 'breach_scatter': {
        // 裂口: short wide flared twin-choke heavy shotgun maw with obsidian-backed flank stabilizer rails & high-contrast breach crown lip
        const s = 4 - safeRecoil;
        // Wide armored shotgun breech
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 13, 0, 11.2, shroudMetal);
        // Twin side-by-side heavy choke tubes flaring outward into extended maw cowling
        setPendingFillStyle(COLOR_CHASSIS_OUTLINE, 1);
        fillSymmetricTrapezoidPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11, 4.6, s + 28.5, 6.2, 5.2);
        setPendingFillStyle(barrelSteel, 1);
        fillSymmetricTrapezoidPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, 3.4, s + 27.4, 4.8, 5.2);
        // Obsidian-backed (0x0d1015) machined steel outer cheek/flank stabilizer rails bridging across r = 28.2 Aegis ring (|lat| <= 13.4 <= 14.6)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10.5, s + 25.5, 11.2, 2.2);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11.5, s + 24.5, 11.2, 1.1);
        // Central machined rib on receiver leading cleanly into maw cowling
        setPendingFillStyle(COLOR_CHASSIS_TRIM, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 5, s + 23.0, 0, 1.8);
        // Wide flared front shotgun maw cowling extending to s + 33.6 (r = 37.6 at rest, clearing r = 34 heat arc by +3.6px)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 23.0, 11.2, s + 33.6, 14.6);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 24.2, 9.9, s + 32.4, 13.1);
        // Steel-amber forward breach crown lip cleanly framing the mouth rim ahead of twin choke throats (0% overlap)
        setPendingFillStyle(barrelCrownLip, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 30.8, 12.1, s + 32.55, 13.1);
        // Recessed twin dark choke throats + glowing thermal cores (WCAG >= 4.8:1 over 0x11151d, 0% overlap)
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 26.2, s + 30.6, 5.4, 3.5);
        setPendingFillStyle(thermal.color, thermal.alpha);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 27.0, s + 30.0, 5.4, 2.3);
        break;
      }

      case 'escalating_lance': {
        // 贯灰: ultra-slender long magnetic needle spear with obsidian-backed steel flanks, 3 capacitor rings & amber-gold focus ferrule
        const s = 5 - safeRecoil;
        // Tapered magnetic accelerator housing with obsidian 0x0c0f14 contour + twin machined-steel flank bevel strips (0% spine overlap)
        setPendingFillStyle(COLOR_BARREL_CONTOUR_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s, 7.2, s + 14.5, 4.4);
        setPendingFillStyle(shroudMetal, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 1, 6.0, s + 13.5, 3.2);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillSymmetricTrapezoidPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 1.5, 1.45, s + 10.5, 0.5, 3.35);
        // Ultra-slender long magnetic needle shaft (single-pass obsidian 0x0c0f14 contour + machined steel flank rails)
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 41.2, 0, 2.5, barrelSteelTrim, COLOR_BARREL_CONTOUR_DARK, 1.0);
        // Recessed dark magnetic spine channel + luminous central spine painted BEFORE rings & spearhead (WCAG >= 4.8:1 over 0x11151d)
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11.4, s + 41.2, 0, 1.7);
        setPendingFillStyle(thermal.accentColor, thermal.accentAlpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12, s + 41.0, 0, 1.0);
        // 3 distinct electromagnetic capacitor rings wrapping cleanly OVER shaft & spine (zero-allocation module constants):
        // Rings 0 & 1 use machined steel shoulder frames; Ring 2 (r = 38..41.2 clear outside r = 34 heat arc) uses steel-amber focus frame
        for (let i = 0; i < 3; i += 1) {
          const ax = s + LANCE_RING_OFFSETS[i]!;
          const hw = LANCE_RING_HALF_WS[i]!;
          fillOutlinedBox(
            g,
            safeCx,
            safeCy,
            cos,
            sin,
            perpX,
            perpY,
            ax,
            ax + 3.2,
            0,
            hw,
            i === 2 ? barrelCrownLip : barrelSteelTrim,
            COLOR_BARREL_CONTOUR_DARK,
            1.0,
          );
          setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
          fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, ax + 0.65, ax + 2.55, 0, hw - 1.0);
          setPendingFillStyle(thermal.color, thermal.alpha);
          fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, ax + 1.0, ax + 2.2, 0, hw - 1.4);
        }
        // Obsidian-backed steel-amber spearhead mounting ferrule + recessed socket collar strictly BEFORE 0x0d1015 spearhead backing (0% occlusion)
        const tipBase = s + 41;
        const tipEnd = s + 48.5;
        const tipAx = safeCx + cos * tipBase + perpX * 2.8;
        const tipAy = safeCy + sin * tipBase + perpY * 2.8;
        const tipBx = safeCx + cos * tipEnd;
        const tipBy = safeCy + sin * tipEnd;
        const tipCx = safeCx + cos * tipBase - perpX * 2.8;
        const tipCy = safeCy + sin * tipBase - perpY * 2.8;
        setPendingFillStyle(COLOR_BARREL_CONTOUR_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 37.6, 4.2, s + 41.6, 5.0);
        setPendingFillStyle(barrelCrownLip, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 38.65, 3.0, s + 39.75, 3.3);
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 40.1, 4.55, s + 41.3, 4.5);
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        emitOffsetBackingTriangle(g, tipAx, tipAy, tipBx, tipBy, tipCx, tipCy, BACKING_TRIANGLE_PAD_PX, false);
        setPendingFillStyle(thermal.color, thermal.alpha);
        emitTriangle(g, tipAx, tipAy, tipBx, tipBy, tipCx, tipCy);
        break;
      }

      case 'delayed_mortar': {
        // 余烬: thick stubby angled siege mortar tube with dark-backed strut end-caps, flared steel-amber mouth lip & forward aiming sight fin
        const s = 3 - safeRecoil;
        // Reinforced circular/octagonal breech drum & brass-trim collar
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s, s + 10.5, 0, 12.2, COLOR_CHASSIS_SHADOW);
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 7.5, s + 11.5, 0, 13.0, COLOR_CHASSIS_TRIM);
        // Twin external hydraulic recoil struts extending across r = 28.2 into the shifted crown
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 9, s + 25.7, -10.5, 2.0, COLOR_CHASSIS_STEEL);
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 9, s + 25.7, 10.5, 2.0, COLOR_CHASSIS_STEEL);
        // Thick stubby siege mortar tube
        fillOutlinedBox(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 10.5, s + 29.7, 0, 9.4, shroudMetal);
        // Obsidian-backed (0x0c0f14) machined steel end-caps on twin hydraulic recoil struts bridging across r = 28.2 (|lat| <= 13.65 <= 14.25)
        setPendingFillStyle(COLOR_BARREL_CONTOUR_DARK, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 21.6, s + 27.9, 10.5, 3.15);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 22.7, s + 26.8, 10.5, 2.05);
        // Recessed dark vent groove + thermal pressure band mid-tube (WCAG >= 4.8:1 over 0x11151d, 0% overlap with strut caps or sight fin)
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 16.4, s + 20.8, 0, 8.4);
        setPendingFillStyle(thermal.accentColor, thermal.accentAlpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 17.2, s + 20.0, 0, 7.6);
        // Flared dark-backed (0x0d1015) mortar muzzle crown shifted +4.2px to s + 33.7 (r = 36.7 at rest, clearing r = 34 heat arc by +2.7px)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 27.0, 10.6, s + 33.7, 12.8);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.2, 9.4, s + 32.6, 11.2);
        setPendingFillStyle(barrelCrownLip, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 31.0, 10.4, s + 32.7, 11.4);
        // Dark-backed forward aiming sight fin shifted +4.2px to s + 33.7 (emitted BEFORE bore & thermal charge collar so 0% of collar is occluded)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 23.9, 2.65, s + 33.7, 1.65);
        setPendingFillStyle(barrelCrownLip, 1);
        fillRotatedTrapezoid(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 25.0, 1.45, s + 32.7, 0.65);
        // Recessed dark hollow mortar bore + glowing thermal charge collar (0% occlusion)
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.6, s + 32.6, 0, 6.6);
        setPendingFillStyle(thermal.color, thermal.alpha);
        fillRotatedRectOffset(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 29.4, s + 31.8, 0, 5.2);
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
        // Beveled inward launcher rail prongs at the fork tips:
        // single-pass M5-6 obsidian contour (0x0c0f14) + barrelSteelTrim bevel + forward barrelCrownLip prong tips
        // (exact s+28.3..s+36.2 footprint, 0% overlap on guides/disc/teeth, zero dead overdraw)
        setPendingFillStyle(COLOR_BARREL_CONTOUR_DARK, 1);
        fillSymmetricTrapezoidPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 28.3, 3.75, s + 36.2, 2.2, 9.2);
        setPendingFillStyle(barrelSteelTrim, 1);
        fillSymmetricTrapezoidPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 29.5, 2.3, s + 35, 1.0, 9.2);
        setPendingFillStyle(barrelCrownLip, 1);
        fillSymmetricTrapezoidPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 32.6, 1.55, s + 35, 1.0, 9.2);
        // Recessed dark guide grooves + glowing rail guide strips on inner fork faces
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 11.8, s + 30.2, 7.2, 1.8);
        setPendingFillStyle(thermal.color, thermal.alpha);
        fillSymmetricRectPair(g, safeCx, safeCy, cos, sin, perpX, perpY, s + 12.5, s + 29.5, 7.2, 1.1);
        // Slotted sawblade disc seated inside the forked launcher cradle
        const discAxial = s + 21.5 + Math.min(2, safeRecoil * 0.2);
        const discX = safeCx + cos * discAxial;
        const discY = safeCy + sin * discAxial;
        const discR = 7.4;
        setPendingFillStyle(COLOR_CHASSIS_OUTLINE, 1);
        fillPolyDisk(g, discX, discY, discR + 1.1, UNIT_CIRCLE_8);
        setPendingFillStyle(COLOR_CHASSIS_BRIGHT, 1);
        fillPolyDisk(g, discX, discY, discR, UNIT_CIRCLE_8);
        // 4 protruding sawblade teeth on the loaded disc (strict 2-Pass: +1.2px 0x0d1015 normal-offset backing before all foreground teeth, WCAG >= 5.9:1)
        setPendingFillStyle(COLOR_PROJECTILE_CASING_DARK, 1);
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
        setPendingFillStyle(thermal.color, thermal.alpha);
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
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillPolyRing(g, discX, discY, discR - 1.4, 2.8, UNIT_CIRCLE_8);
        setPendingFillStyle(thermal.accentColor, thermal.accentAlpha);
        fillPolyRing(g, discX, discY, discR - 1.4, 1.6, UNIT_CIRCLE_8);
        setPendingFillStyle(COLOR_CHASSIS_DARK, 1);
        fillPolyDisk(g, discX, discY, 2.5, UNIT_CIRCLE_8);
        break;
      }
    }
  } finally {
    activeClipEnabled = prevClipEnabled;
    activeClipMinX = prevClipMinX;
    activeClipMaxX = prevClipMaxX;
    activeClipMinY = prevClipMinY;
    activeClipMaxY = prevClipMaxY;
    pendingStyleActive = prevPendingStyleActive;
    pendingStyleColor = prevPendingStyleColor;
    pendingStyleAlpha = prevPendingStyleAlpha;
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
  scatterForegroundSubpass: 'all' | 'glow' | 'core' = 'all',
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
  const drawScatterGlow = scatterForegroundSubpass !== 'core';
  const drawScatterCore = scatterForegroundSubpass !== 'glow';

  try {
    const px = finiteOr(proj.x, 0);
    const py = finiteOr(proj.y, 0);
    const vx = finiteOr(proj.vx, 0);
    const vy = finiteOr(proj.vy, -1);
    const radius = clamp(finiteOr(proj.radius, 5), 2, MAX_DELIVERY_VISUAL_RADIUS);
    const delivery = resolveProjectileDelivery(proj);
    if (passMode === 'foreground' && scatterForegroundSubpass === 'core' && delivery !== 'breach_scatter') {
      return;
    }
    const effFlash = quantizeTurretFlash(effectiveFlash(flashVisible, flashIntensity));
    const timeSec = sanitizeTurretVisualTimeSec(timeMs);
    const isRedline = Boolean(proj.inRedline);
    const isCrit = Boolean(proj.isCrit);
    const isHeroCrit = proj.isCrit === true;
    const rawBounced = proj.bouncedCount;
    const isBounced =
      typeof rawBounced === 'number' &&
      Number.isFinite(rawBounced) &&
      Math.trunc(rawBounced) >= 1;
    const isDeflected = isBounced || proj.hasWallBounced === true;

    const speed = Math.hypot(vx, vy);
    let dirX = 0;
    let dirY = -1;
    if (Number.isFinite(speed) && speed > 1e-4) {
      dirX = vx / speed;
      dirY = vy / speed;
    } else if (!Number.isFinite(speed)) {
      const ang = Math.atan2(vy, vx);
      dirX = Math.cos(ang);
      dirY = Math.sin(ang);
    }
    const perpX = -dirY;
    const perpY = dirX;

    switch (delivery) {
      case 'rapid_stream': {
        // Crisp rapid autocannon tracer bolt (+ M5-36 live multi-pierce thermal slipstream escalation for piercedCount 1..3+)
        const rawRapidPierce = proj.piercedCount;
        const pierceTier =
          typeof rawRapidPierce === 'number' && Number.isFinite(rawRapidPierce) && rawRapidPierce >= 1
            ? Math.min(3, Math.trunc(rawRapidPierce))
            : 0;
        const pierceT = pierceTier / 3;
        const fullTailLen = (isRedline ? 30 : 22) + (isCrit ? 6 : 0) + pierceTier * 4;
        const rawClamp = proj.muzzleTailClampDist;
        const tailLen =
          rawClamp !== undefined && Number.isFinite(rawClamp)
            ? clamp(rawClamp, 4, fullTailLen)
            : fullTailLen;
        const coreTailLen = Math.min(fullTailLen * 0.58, tailLen);
        const outerW = (isRedline ? 6.2 : 4.4) + pierceTier * 0.4;
        const coreW = (isRedline ? 3.2 : 2.3) + pierceTier * 0.25;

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
          const baseOuterSteady = isDeflected
            ? isRedline
              ? RAPID_BOUNCED_OUTER_REDLINE_STEADY
              : RAPID_BOUNCED_OUTER_STEADY
            : isRedline
              ? THERMAL_REDLINE_STEADY
              : THERMAL_WARM_STEADY;
          const outerSteady =
            pierceTier > 0
              ? lerpColorHex(
                  baseOuterSteady,
                  isDeflected
                    ? isRedline
                      ? RAPID_BOUNCED_PIERCE_OUTER_REDLINE_STEADY
                      : RAPID_BOUNCED_PIERCE_OUTER_STEADY
                    : isRedline
                      ? RAPID_PIERCE_OUTER_REDLINE_STEADY
                      : RAPID_PIERCE_OUTER_STEADY,
                  pierceT,
                )
              : baseOuterSteady;
          let outerColor = outerSteady;
          if (effFlash > 0) {
            const baseOuterFlash = isDeflected
              ? isRedline
                ? RAPID_BOUNCED_OUTER_REDLINE_FLASH
                : RAPID_BOUNCED_OUTER_FLASH
              : isRedline
                ? THERMAL_REDLINE_FLASH
                : THERMAL_WARM_FLASH;
            const outerFlash =
              pierceTier > 0
                ? lerpColorHex(
                    baseOuterFlash,
                    isDeflected
                      ? isRedline
                        ? RAPID_BOUNCED_PIERCE_OUTER_REDLINE_FLASH
                        : RAPID_BOUNCED_PIERCE_OUTER_FLASH
                      : isRedline
                        ? RAPID_PIERCE_OUTER_REDLINE_FLASH
                        : RAPID_PIERCE_OUTER_FLASH,
                    pierceT,
                  )
                : baseOuterFlash;
            outerColor = lerpColorHex(outerSteady, outerFlash, effFlash);
          }
          const outerAlpha = lerp(0.84 + pierceT * 0.06, 0.94 + pierceT * 0.04, effFlash);
          const coreColor =
            effFlash > 0
              ? isDeflected
                ? lerpColorHex(RAPID_BOUNCED_CORE_STEADY, RAPID_BOUNCED_CORE_FLASH, effFlash)
                : lerpColorHex(0xf4e3b8, 0xfffbeb, effFlash)
              : isDeflected
                ? RAPID_BOUNCED_CORE_STEADY
                : 0xf4e3b8;
          const coreAlpha = isDeflected ? lerp(0.9, 0.98, effFlash) : lerp(0.9, 1.0, effFlash);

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
            px - dirX * coreTailLen,
            py - dirY * coreTailLen,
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
        // [M5-23] Mid-flight penetration superheat wake escalation for piercedCount >= 1 (tier 1..3),
        // keeping pierceTier === 0 100% bit-identical to existing baseline geometry, colors & alphas.
        const rawPierced = proj.piercedCount;
        const pierceTier =
          typeof rawPierced === 'number' && Number.isFinite(rawPierced) && rawPierced >= 1
            ? Math.min(3, Math.trunc(rawPierced))
            : 0;
        const fullWakeLen = (isRedline ? 56 : 46) + (isCrit ? 10 : 0) + pierceTier * 6;
        const bodyLen = Math.max(16, radius * 2.4);
        const halfW = Math.max(3.6, radius * 0.72);
        const bodyRear = bodyLen * 0.55;
        const fullWakeHalfW = halfW * ((isRedline ? 1.5 : 1.35) + pierceTier * 0.08);
        let wakeHalfW = fullWakeHalfW;
        const rawClamp = proj.muzzleTailClampDist;
        let wakeLen = fullWakeLen;
        let spineTailLen = fullWakeLen * 0.55;
        if (rawClamp !== undefined && Number.isFinite(rawClamp)) {
          const maxMiterLen = BACKING_TRIANGLE_PAD_PX * BACKING_TRIANGLE_MAX_MITER;
          const casingBack = bodyRear + BACKING_TRIANGLE_PAD_PX;
          const effectiveClamp = Math.max(casingBack, rawClamp);
          const fullApexMiter = Math.min(
            maxMiterLen,
            (BACKING_TRIANGLE_PAD_PX * Math.hypot(fullWakeLen - 4, fullWakeHalfW)) / fullWakeHalfW,
          );
          const fullClampNeeded = fullWakeLen + fullApexMiter;
          // [R33 #4 P2] Short-circuit when effectiveClamp >= fullClampNeeded (incl. 1e155/1e308 & large radii)
          // and taper wakeHalfW linearly by progress tTaper -> 1.0 at fullClampNeeded so width & length reach full
          // silhouette simultaneously with 0.00px C0 discontinuity across ALL radii!
          if (effectiveClamp < fullClampNeeded) {
            const availAlt = effectiveClamp - 4;
            const minWakeHalfW = Math.min(fullWakeHalfW, halfW * 0.65);
            const tTaper = clamp01((effectiveClamp - casingBack) / Math.max(1e-6, fullClampNeeded - casingBack));
            wakeHalfW = minWakeHalfW + (fullWakeHalfW - minWakeHalfW) * tTaper;
            const padRatio = BACKING_TRIANGLE_PAD_PX / wakeHalfW;
            let maxSafeAlt = 0;
            if (availAlt > BACKING_TRIANGLE_PAD_PX && padRatio < 0.95) {
              const denom = 1 - padRatio * padRatio;
              const disc = Math.sqrt(availAlt * availAlt + denom * wakeHalfW * wakeHalfW);
              maxSafeAlt = Math.max(0, (availAlt - padRatio * disc) / denom);
            }
            const miteredSafeWakeLen = 4 + maxSafeAlt;
            const cappedSafeWakeLen = Math.max(miteredSafeWakeLen, effectiveClamp - maxMiterLen);
            wakeLen = clamp(cappedSafeWakeLen, 6, fullWakeLen);
            spineTailLen = Math.min(fullWakeLen * 0.55, Math.max(bodyRear, wakeLen));
          }
        }

        const wakeAx = px - dirX * wakeLen;
        const wakeAy = py - dirY * wakeLen;
        const wakeBx = px - dirX * 4 + perpX * wakeHalfW;
        const wakeBy = py - dirY * 4 + perpY * wakeHalfW;
        const wakeCx = px - dirX * 4 - perpX * wakeHalfW;
        const wakeCy = py - dirY * 4 - perpY * wakeHalfW;
        const noseAx = px + dirX * (bodyLen * 0.3) + perpX * halfW;
        const noseAy = py + dirY * (bodyLen * 0.3) + perpY * halfW;
        const noseBx = px + dirX * (bodyLen * 0.95);
        const noseBy = py + dirY * (bodyLen * 0.95);
        const noseCx = px + dirX * (bodyLen * 0.3) - perpX * halfW;
        const noseCy = py + dirY * (bodyLen * 0.3) - perpY * halfW;

        const spineW = isRedline ? 3.6 : 3.0 + pierceTier * 0.2;
        // [R39 #2 P1][M5-23] Keep any spineW > 3.0 (capped <= 3.6px) strictly inside the tapered nosecone (nose halfW >= 1.828px > 1.80px even at r=2..4,
        // preserving sharp dart tip & >= 1.22px noseBk normal clearance while keeping cold tier-0 bit-identical at 0.75).
        const spineTipDist = bodyLen * (spineW > 3.0 ? 0.62 : 0.75);
        if (drawBacking) {
          // Pass 1: Batched 0x0d1015 dark backing underneath molten wake, nosecone & trailing spine (+1.2px exact edge-normal offset),
          // followed by opaque 0x0d1015 outer dart casing strictly before Pass-2 molten wake & alloy body.
          setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
          emitOffsetBackingTriangle(g, wakeAx, wakeAy, wakeBx, wakeBy, wakeCx, wakeCy, BACKING_TRIANGLE_PAD_PX);
          emitOffsetBackingTriangle(g, noseAx, noseAy, noseBx, noseBy, noseCx, noseCy, BACKING_TRIANGLE_PAD_PX);
          fillThickLineStyled(
            g,
            px - dirX * spineTailLen,
            py - dirY * spineTailLen,
            px + dirX * spineTipDist,
            py + dirY * spineTipDist,
            spineW + GROUND_CUE_BACKING_PAD_PX,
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
            -bodyRear - 1.2,
            halfW * 0.85 + 1.2,
            bodyLen * 0.35 + 1.0,
            halfW * 0.65 + 1.2,
          );
        }

        if (drawForeground) {
          const baseWakeSteady = isDeflected ? PIERCE_BOUNCED_WAKE_STEADY : 0xf5a646;
          const tier3WakeSteady = isDeflected ? PIERCE_BOUNCED_WAKE_TIER3_STEADY : 0xfbc758;
          const wakeSteadyColor =
            pierceTier > 0 ? lerpColorHex(baseWakeSteady, tier3WakeSteady, pierceTier / 3) : baseWakeSteady;
          let wakeColor = wakeSteadyColor;
          if (effFlash > 0) {
            const baseWakeFlash = isDeflected
              ? isRedline
                ? PIERCE_BOUNCED_WAKE_REDLINE_FLASH
                : PIERCE_BOUNCED_WAKE_FLASH
              : isRedline
                ? PIERCE_WAKE_REDLINE_FLASH
                : 0xfdce52;
            const tier3WakeFlash = isDeflected
              ? isRedline
                ? PIERCE_BOUNCED_WAKE_TIER3_REDLINE_FLASH
                : PIERCE_BOUNCED_WAKE_TIER3_FLASH
              : isRedline
                ? 0xfff0a0
                : 0xffe678;
            const wakeFlashColor =
              pierceTier > 0 ? lerpColorHex(baseWakeFlash, tier3WakeFlash, pierceTier / 3) : baseWakeFlash;
            wakeColor = lerpColorHex(wakeSteadyColor, wakeFlashColor, effFlash);
          }
          const wakeAlpha =
            pierceTier > 0
              ? isRedline
                ? lerp(Math.min(0.96, 0.92 + pierceTier * 0.013), 0.98, effFlash)
                : lerp(
                    Math.min(0.92, 0.84 + pierceTier * 0.025),
                    Math.min(0.98, 0.94 + pierceTier * 0.013),
                    effFlash,
                  )
              : isRedline
                ? lerp(0.92, 0.98, effFlash)
                : lerp(0.84, 0.94, effFlash);
          const coreColor = effFlash > 0 ? lerpColorHex(0xf7d88a, 0xfffdf2, effFlash) : 0xf7d88a;
          const coreAlpha = lerp(0.92, 1.0, effFlash);

          // Pass 2: Tapered molten wake flare behind tungsten dart -> lifted dart alloy body (>= 3.05:1 over 2x Bulwark) -> recessed accelerator channel -> nosecone & spine
          setPendingFillStyle(wakeColor, wakeAlpha);
          emitTriangle(g, wakeAx, wakeAy, wakeBx, wakeBy, wakeCx, wakeCy);
          setPendingFillStyle(COLOR_DART_ALLOY, 1);
          fillRotatedTrapezoid(g, px, py, dirX, dirY, perpX, perpY, -bodyRear, halfW * 0.85, bodyLen * 0.35, halfW * 0.65);
          // Recessed dark central accelerator channel seating blazing tungsten spine at WCAG >= 7.8:1
          fillThickLine(
            g,
            px - dirX * bodyRear,
            py - dirY * bodyRear,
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
            px - dirX * spineTailLen,
            py - dirY * spineTailLen,
            px + dirX * spineTipDist,
            py + dirY * spineTipDist,
            spineW,
          );
        }
        break;
      }

      case 'breach_scatter': {
        // 裂口: hot staggered buckshot ember shards
        const shardR = Math.max(4.5, radius * 0.95);
        const diamFront = shardR * SCATTER_DIAMOND_FRONT_RATIO;
        const diamBack = shardR * SCATTER_DIAMOND_BACK_RATIO;
        const diamHalfW = shardR * SCATTER_DIAMOND_HALF_W_RATIO;

        let falloffT = 0;
        let showS1 = false;
        let showS2 = false;
        let fanAx = 0;
        let fanAy = 0;
        let fanBx = 0;
        let fanBy = 0;
        let fanCx = 0;
        let fanCy = 0;
        let s1Ax = 0;
        let s1Ay = 0;
        let s1Bx = 0;
        let s1By = 0;
        let s1Cx = 0;
        let s1Cy = 0;
        let s2Ax = 0;
        let s2Ay = 0;
        let s2Bx = 0;
        let s2By = 0;
        let s2Cx = 0;
        let s2Cy = 0;

        if (drawBacking || drawScatterGlow) {
          const fanFront = shardR * 1.2;
          const fullFanHalfW = shardR * 1.25;
          const rawTraveled = proj.traveledDist;
          const rawOpt = proj.optimalRangeMax;
          const rawFalloffMax = proj.falloffMaxRange;
          const rawFarMult = proj.farRangeDamageMult;
          if (
            (proj.bouncedCount === undefined || proj.bouncedCount === 0) &&
            (rawFarMult === undefined ||
              (typeof rawFarMult === 'number' && Number.isFinite(rawFarMult) && rawFarMult < 1)) &&
            typeof rawTraveled === 'number' &&
            typeof rawOpt === 'number' &&
            typeof rawFalloffMax === 'number' &&
            Number.isFinite(rawTraveled) &&
            Number.isFinite(rawOpt) &&
            Number.isFinite(rawFalloffMax) &&
            rawOpt >= 0 &&
            rawFalloffMax > rawOpt &&
            rawTraveled > rawOpt
          ) {
            falloffT = clamp01((rawTraveled - rawOpt) / (rawFalloffMax - rawOpt));
          }

          const targetFanRear =
            falloffT > 0 ? SCATTER_FAN_REAR_PX * (1 - 0.38 * falloffT) : SCATTER_FAN_REAR_PX;
          let fanRear = targetFanRear;
          let fanHalfW =
            falloffT > 0
              ? fullFanHalfW * ((fanFront + targetFanRear) / (fanFront + SCATTER_FAN_REAR_PX))
              : fullFanHalfW;
          showS1 = true;
          showS2 = true;
          const rawClamp = proj.muzzleTailClampDist;
          if (rawClamp !== undefined && Number.isFinite(rawClamp)) {
            const diamBackLimit = diamBack + SCATTER_DIAMOND_BACK_EXTEND_PX;
            const effectiveClamp = Math.max(diamBackLimit, rawClamp);
            // Short-circuit large finite clamps (incl. >= 17.5, 1e155, 1e308) and large-radius diamonds that already clear full fan + splinters
            if (effectiveClamp < SCATTER_FAN_REAR_BACKING_PX) {
              const clampedFanRear = Math.max(0, effectiveClamp - BACKING_TRIANGLE_PAD_PX);
              if (clampedFanRear < fanRear) {
                fanRear = clampedFanRear;
                // Keep exact fan cone opening angle (W / H = const) so Pass-1 base-corner miter backing never spikes laterally
                fanHalfW = fullFanHalfW * ((fanFront + fanRear) / (fanFront + SCATTER_FAN_REAR_PX));
              }
              showS1 = effectiveClamp >= SCATTER_S1_REAR_BACKING_PX;
              showS2 = effectiveClamp >= SCATTER_S2_REAR_BACKING_PX;
            }
          }

          fanAx = px - dirX * fanRear + perpX * fanHalfW;
          fanAy = py - dirY * fanRear + perpY * fanHalfW;
          fanBx = px + dirX * fanFront;
          fanBy = py + dirY * fanFront;
          fanCx = px - dirX * fanRear - perpX * fanHalfW;
          fanCy = py - dirY * fanRear - perpY * fanHalfW;

          if (showS1) {
            const s1x = px - dirX * 8.5 + perpX * (shardR * 0.95);
            const s1y = py - dirY * 8.5 + perpY * (shardR * 0.95);
            s1Ax = s1x + dirX * 3.8;
            s1Ay = s1y + dirY * 3.8;
            s1Bx = s1x - dirX * 3.0 + perpX * 2.2;
            s1By = s1y - dirY * 3.0 + perpY * 2.2;
            s1Cx = s1x - dirX * 3.0 - perpX * 2.2;
            s1Cy = s1y - dirY * 3.0 - perpY * 2.2;
          }
          if (showS2) {
            const s2x = px - dirX * 11.5 - perpX * (shardR * 0.9);
            const s2y = py - dirY * 11.5 - perpY * (shardR * 0.9);
            s2Ax = s2x + dirX * 3.5;
            s2Ay = s2y + dirY * 3.5;
            s2Bx = s2x - dirX * 2.8 + perpX * 2.0;
            s2By = s2y - dirY * 2.8 + perpY * 2.0;
            s2Cx = s2x - dirX * 2.8 - perpX * 2.0;
            s2Cy = s2y - dirY * 2.8 - perpY * 2.0;
          }
        }

        if (drawBacking) {
          // Pass 1: Batched 0x0d1015 dark backing underneath buckshot fan, primary diamond & splinters (exact +1.2px edge-normal offset)
          const diamBkHalfW = diamHalfW + SCATTER_DIAMOND_SIDE_LATERAL_EXTEND_PX;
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
          if (showS1) {
            emitOffsetBackingTriangle(g, s1Ax, s1Ay, s1Bx, s1By, s1Cx, s1Cy, BACKING_TRIANGLE_PAD_PX);
          }
          if (showS2) {
            emitOffsetBackingTriangle(g, s2Ax, s2Ay, s2Bx, s2By, s2Cx, s2Cy, BACKING_TRIANGLE_PAD_PX);
          }
        }

        if (drawForeground) {
          let glowColor = 0;
          let glowAlpha = 0;
          // Preserve exact single-call triangle order [fan, diamond, splinters] when scatterForegroundSubpass === 'all',
          // while allowing multi-pellet callers to emit all 'glow' (fan+splinters) strictly before all 'core' (cyan diamonds).
          if (drawScatterGlow) {
            const glowSteadyColor =
              falloffT > 0 ? lerpColorHex(SCATTER_GLOW_STEADY, SCATTER_GLOW_FAR_STEADY, falloffT) : SCATTER_GLOW_STEADY;
            if (effFlash > 0) {
              const baseGlowFlash = isRedline ? SCATTER_GLOW_REDLINE_FLASH : THERMAL_WARM_FLASH;
              const glowFlashColor =
                falloffT > 0
                  ? lerpColorHex(
                      baseGlowFlash,
                      isRedline ? SCATTER_GLOW_FAR_REDLINE_FLASH : SCATTER_GLOW_FAR_FLASH,
                      falloffT,
                    )
                  : baseGlowFlash;
              glowColor = lerpColorHex(glowSteadyColor, glowFlashColor, effFlash);
            } else {
              glowColor = glowSteadyColor;
            }
            glowAlpha =
              falloffT > 0
                ? isRedline
                  ? lerp(0.86 - 0.04 * falloffT, 0.98 - 0.06 * falloffT, effFlash)
                  : lerp(0.78, 0.94 - 0.06 * falloffT, effFlash)
                : isRedline
                  ? lerp(0.86, 0.98, effFlash)
                  : lerp(0.78, 0.94, effFlash);
            setPendingFillStyle(glowColor, glowAlpha);
            emitTriangle(g, fanAx, fanAy, fanBx, fanBy, fanCx, fanCy);
          }
          if (drawScatterCore) {
            const coreColor =
              effFlash > 0 ? lerpColorHex(SCATTER_CORE_STEADY, SCATTER_CORE_FLASH, effFlash) : SCATTER_CORE_STEADY;
            const coreAlpha = lerp(0.96, 1.0, effFlash);
            // Jagged primary tungsten-cyan diamond shard (exact -0.32px edge-normal inset inside unchanged Pass-1 backing)
            const fgDiamFront = diamFront - SCATTER_DIAMOND_FG_FRONT_INSET_PX;
            const fgDiamBack = diamBack - SCATTER_DIAMOND_FG_BACK_INSET_PX;
            const fgDiamHalfW = diamHalfW - SCATTER_DIAMOND_FG_LATERAL_INSET_PX;
            setPendingFillStyle(coreColor, coreAlpha);
            fillQuad(
              g,
              px + dirX * fgDiamFront,
              py + dirY * fgDiamFront,
              px - dirX * SCATTER_DIAMOND_FG_SIDE_AXIAL_SHIFT_PX + perpX * fgDiamHalfW,
              py - dirY * SCATTER_DIAMOND_FG_SIDE_AXIAL_SHIFT_PX + perpY * fgDiamHalfW,
              px - dirX * fgDiamBack,
              py - dirY * fgDiamBack,
              px - dirX * SCATTER_DIAMOND_FG_SIDE_AXIAL_SHIFT_PX - perpX * fgDiamHalfW,
              py - dirY * SCATTER_DIAMOND_FG_SIDE_AXIAL_SHIFT_PX - perpY * fgDiamHalfW,
            );
          }
          // Two staggered trailing hot slag splinters (gated identically to Pass-1 backing)
          if (drawScatterGlow && (showS1 || showS2)) {
            if (drawScatterCore) {
              setPendingFillStyle(glowColor, glowAlpha);
            }
            if (showS1) {
              emitTriangle(g, s1Ax, s1Ay, s1Bx, s1By, s1Cx, s1Cy);
            }
            if (showS2) {
              emitTriangle(g, s2Ax, s2Ay, s2Bx, s2By, s2Cx, s2Cy);
            }
          }
        }
        break;
      }

      case 'escalating_lance': {
        // 贯灰: bold cyan/amber-gold magnetic spear with lead stabilization collar & pierce escalation
        const pierced = Math.max(0, Math.trunc(finiteOr(proj.piercedCount, 0)));
        const ramp = clamp01(pierced / 5);
        const spearLen = 38 + ramp * 22 + (isRedline ? 6 : 0) + (isHeroCrit ? 8 : 0);
        const rawClamp = proj.muzzleTailClampDist;
        const tailLen =
          rawClamp !== undefined && Number.isFinite(rawClamp)
            ? clamp(rawClamp, 4, spearLen)
            : spearLen;
        const spineTailLen = Math.min(spearLen * 0.8, tailLen);
        const sheathW = 5.2 + ramp * 2.6 + (isHeroCrit ? 0.8 : 0);
        const coreW = 2.2 + ramp * 1.4 + (isHeroCrit ? 0.8 : 0);
        // Always render 1 lead magnetic stabilization collar at pierced=0 so the lance reads distinctly over the 6px center dash,
        // escalating to 2..4 electrostatic penetration chevrons as piercedCount climbs, skipping any chevron whose angled backing arm extends past tailLen.
        const chevronCount = Math.min(4, 1 + pierced);
        const chevronW = 2.0;
        const chevronBackHalfW = (chevronW + GROUND_CUE_BACKING_PAD_PX) * 0.5;
        let visibleChevronCount = 0;
        for (let c = 0; c < chevronCount; c += 1) {
          const wing = 6.2 + ramp * 3.0 - c * 0.55;
          const wingBackPad = (chevronBackHalfW * wing) / Math.hypot(7.4, wing);
          if (6 + c * 9 + 3.8 + wingBackPad <= tailLen + 1e-6) {
            visibleChevronCount = c + 1;
          } else {
            break;
          }
        }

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
            px - dirX * tailLen,
            py - dirY * tailLen,
            px + dirX * 11,
            py + dirY * 11,
            sheathW + GROUND_CUE_BACKING_PAD_PX,
          );
          emitOffsetBackingTriangle(g, spearAx, spearAy, spearBx, spearBy, spearCx, spearCy, BACKING_TRIANGLE_PAD_PX);
          for (let c = 0; c < visibleChevronCount; c += 1) {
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
          const baseColorRamp = isRedline ? 0.35 + ramp * 0.65 : ramp;
          const colorRamp = isHeroCrit && !isDeflected ? Math.min(1, baseColorRamp + 0.25) : baseColorRamp;
          const outerStartSteady = isDeflected ? LANCE_BOUNCED_VIOLET_STEADY : LANCE_CYAN_STEADY;
          const outerEndSteady = isDeflected
            ? isRedline
              ? LANCE_BOUNCED_ROSE_REDLINE_STEADY
              : LANCE_BOUNCED_ROSE_STEADY
            : isRedline
              ? LANCE_GOLD_REDLINE_STEADY
              : LANCE_GOLD_STEADY;
          const outerSteady = lerpColorHex(outerStartSteady, outerEndSteady, colorRamp);
          let outerColor = outerSteady;
          if (effFlash > 0) {
            const outerStartFlash = isDeflected ? LANCE_BOUNCED_VIOLET_FLASH : LANCE_CYAN_FLASH;
            const outerEndFlash = isDeflected
              ? isRedline
                ? LANCE_BOUNCED_ROSE_REDLINE_FLASH
                : LANCE_BOUNCED_ROSE_FLASH
              : isRedline
                ? LANCE_GOLD_REDLINE_FLASH
                : LANCE_GOLD_FLASH;
            outerColor = lerpColorHex(
              outerSteady,
              lerpColorHex(outerStartFlash, outerEndFlash, colorRamp),
              effFlash,
            );
          }
          const outerAlpha = isDeflected
            ? isRedline
              ? lerp(0.9, 0.98, effFlash)
              : lerp(0.88, 0.98, effFlash)
            : isRedline
              ? lerp(0.88, 0.98, effFlash)
              : lerp(0.78, 0.95, effFlash);

          const coreSteady = isDeflected
            ? lerpColorHex(LANCE_BOUNCED_CORE_VIOLET_STEADY, LANCE_BOUNCED_CORE_ROSE_STEADY, colorRamp)
            : lerpColorHex(LANCE_CORE_CYAN_STEADY, LANCE_CORE_GOLD_STEADY, colorRamp);
          let coreColor = coreSteady;
          if (effFlash > 0) {
            const coreFlash = isDeflected
              ? lerpColorHex(LANCE_BOUNCED_CORE_VIOLET_FLASH, LANCE_BOUNCED_CORE_ROSE_FLASH, colorRamp)
              : lerpColorHex(LANCE_CORE_CYAN_FLASH, LANCE_CORE_GOLD_FLASH, colorRamp);
            coreColor = lerpColorHex(coreSteady, coreFlash, effFlash);
          }
          const coreAlpha = isDeflected ? lerp(0.92, 0.98, effFlash) : lerp(0.92, 1.0, effFlash);

          // Pass 2: Bold magnetic needle sheath (+11 recessed inside spearhead) -> spearhead -> outerColor chevrons -> continuous incandescent coreColor spine
          fillThickLine(
            g,
            px - dirX * tailLen,
            py - dirY * tailLen,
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
          if (visibleChevronCount > 0) {
            setPendingFillStyle(outerColor, outerAlpha);
            for (let c = 0; c < visibleChevronCount; c += 1) {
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
            setPendingFillStyle(coreColor, coreAlpha);
          }
          // Continuous incandescent needle spine strictly ABOVE sheath & chevrons
          fillThickLineStyled(
            g,
            px - dirX * spineTailLen,
            py - dirY * spineTailLen,
            px + dirX * 16,
            py + dirY * 16,
            coreW,
          );
          pendingStyleActive = false;
        }
        break;
      }

      case 'delayed_mortar': {
        // 余烬: ground impact reticle showing exact blastRadius + parabolic arcing mortar shell
        const progress = resolveMortarProgress(proj);
        const terminalT =
          progress > MORTAR_TERMINAL_PROGRESS_START
            ? clamp01((progress - MORTAR_TERMINAL_PROGRESS_START) / MORTAR_TERMINAL_PROGRESS_SPAN)
            : 0;
        const critTerminalT = isHeroCrit ? Math.max(terminalT, 0.45) : terminalT;
        const innerRingW = 2.0 + terminalT + (isHeroCrit ? 0.6 : 0);
        const blastR = clamp(
          finiteOr(proj.blastRadius, Math.max(radius * 3, 52)),
          12,
          MAX_MORTAR_VISUAL_BLAST_RADIUS,
        );
        const targetX = finiteOr(proj.targetX, px);
        const targetY = finiteOr(proj.targetY, py);

        const reticleSteady = isRedline ? MORTAR_RETICLE_REDLINE_STEADY : MORTAR_RETICLE_STEADY;
        const reticleColor =
          drawForeground && effFlash > 0
            ? lerpColorHex(
                reticleSteady,
                isRedline ? MORTAR_RETICLE_REDLINE_FLASH : MORTAR_RETICLE_FLASH,
                effFlash,
              )
            : reticleSteady;
        const terminalPeakSteady = isRedline
          ? MORTAR_TERMINAL_REDLINE_STEADY
          : MORTAR_TERMINAL_STEADY;
        const terminalPeakColor =
          drawForeground && (isRedline || critTerminalT > 0) && effFlash > 0
            ? lerpColorHex(
                terminalPeakSteady,
                isRedline ? MORTAR_TERMINAL_REDLINE_FLASH : MORTAR_TERMINAL_FLASH,
                effFlash,
              )
            : terminalPeakSteady;
        const terminalColor =
          drawForeground && critTerminalT > 0
            ? lerpColorHex(reticleColor, terminalPeakColor, critTerminalT)
            : reticleColor;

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
          // Inward-only cardinal ticks seated flush inside the outer blast ring (zero T/⊥ outer overhang past blastR)
          const tickOut = Math.max(4, blastR - 1.4);
          const tickIn = Math.max(2, tickOut - 6.6);

          if (drawBacking) {
            // Pass 1: Batched 0x0d1015 dark backing underneath ground impact reticle rings & cardinal ticks
            setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
            fillPolyRing(g, targetX, targetY, blastR, 2.8 + GROUND_CUE_BACKING_PAD_PX, UNIT_CIRCLE_20, 2);
            fillPolyRing(g, targetX, targetY, countdownR, innerRingW + GROUND_CUE_BACKING_PAD_PX, UNIT_CIRCLE_16, 1);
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
            // [M5-16B][M5-30] Boost terminal lock-on & critical inner countdown ring alpha (+0.08*critTerminalT, <=0.98) so it clearly outshines the outer ring (100% bit-identical when !isHeroCrit && progress <= 0.70).
            const innerReticleAlpha = clamp(
              0.82 + (0.06 + 0.06 * pulse01) * effFlash + 0.08 * critTerminalT,
              0.82,
              0.98,
            );

            // Pass 2: Foreground outer blast ring, shrinking fuse countdown ring & 4 cardinal bracket ticks
            setPendingFillStyle(reticleColor, reticleAlpha);
            fillPolyRing(g, targetX, targetY, blastR, 2.8, UNIT_CIRCLE_20, 2);
            fillThickLineStyled(g, targetX + tickIn, targetY, targetX + tickOut, targetY, 2.2);
            fillThickLineStyled(g, targetX - tickIn, targetY, targetX - tickOut, targetY, 2.2);
            fillThickLineStyled(g, targetX, targetY + tickIn, targetX, targetY + tickOut, 2.2);
            fillThickLineStyled(g, targetX, targetY - tickIn, targetX, targetY - tickOut, 2.2);

            // Shrinking fuse-countdown inner ring converging toward detonation center
            setPendingFillStyle(terminalColor, innerReticleAlpha);
            fillPolyRing(g, targetX, targetY, countdownR, innerRingW, UNIT_CIRCLE_16, 1);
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
          // Glowing incandescent incendiary warhead cap (crit & redline enlarge/overheat strictly inside the 0.66*shellR recessed collar)
          setPendingFillStyle(
            isRedline ? terminalPeakColor : terminalColor,
            isRedline
              ? clamp(0.9 + 0.1 * effFlash, 0.9, 1.0)
              : clamp(0.84 + 0.14 * effFlash, 0.84, 0.98),
          );
          fillPolyDisk(g, warheadX, warheadY, shellR * (isHeroCrit ? 0.62 : isRedline ? 0.56 : 0.5), UNIT_CIRCLE_8);
        }
        break;
      }

      case 'returning_blade': {
        // 折潮: rotating 4-tooth industrial sawblade with WCAG-safe < 3.0 Hz tooth-pass rate,
        // glowing visibly hotter (1.34x sweep boost) and spinning faster during 'hover' and 'return' phases,
        // plus [M5-32] live multi-cleave thermal escalation keyed strictly to finite piercedCount >= 1 (0..4).
        const phase = resolveBladePhase(proj);
        const isHotPhase = phase === 'hover' || phase === 'return';
        const rawBladePierce = proj.piercedCount;
        const cleaveTier =
          typeof rawBladePierce === 'number' && Number.isFinite(rawBladePierce) && rawBladePierce >= 1
            ? Math.min(4, Math.trunc(rawBladePierce))
            : 0;
        const cleaveT = cleaveTier * 0.25;
        const spinRateRadPerMs = isHotPhase
          ? BLADE_HOT_SPIN_RAD_PER_MS
          : BLADE_OUTBOUND_SPIN_RAD_PER_MS;
        const spinAngle = reducedMotion ? 0 : timeSec * (spinRateRadPerMs * 1000);

        const bladeR = Math.max(9.5, radius * (isHotPhase ? 1.24 : 1.05));
        const outerRingR = bladeR + (isHotPhase ? 2.8 : 1.4);
        const outerRingW = (isHotPhase ? 3.2 : 2.0) + (isHeroCrit ? 0.6 : 0);
        const toothOuterR = bladeR + (isHotPhase ? 5.2 : 3.8);
        const toothInnerR = bladeR * 0.64;
        // [M5-16C + M5-32] Moving return-phase blades (1.34x behind-shield cleave) trail a swept 2-Pass molten slipstream wake
        // along -dir using precomputed (dirX, dirY, perpX, perpY) (0 extra trig, 0 GC, distinct from stationary hover).
        const hasReturnWake = phase === 'return' && (!Number.isFinite(speed) || speed > 1e-4);
        let wakeTailX = 0;
        let wakeTailY = 0;
        let wakeBaseLX = 0;
        let wakeBaseLY = 0;
        let wakeBaseRX = 0;
        let wakeBaseRY = 0;
        let wakeCoreTailX = 0;
        let wakeCoreTailY = 0;
        let wakeCoreLX = 0;
        let wakeCoreLY = 0;
        let wakeCoreRX = 0;
        let wakeCoreRY = 0;
        if (hasReturnWake) {
          const wakeBaseDist = outerRingR;
          const wakeTailDist =
            outerRingR +
            Math.max(isRedline ? 24 : 20, bladeR * (isRedline ? 2.38 : 1.95)) +
            (isHeroCrit ? 6 : 0) +
            cleaveTier * 2.5;
          const wakeHalfW = Math.max(4.6, bladeR * 0.46);
          const wakeCoreTailDist =
            outerRingR +
            Math.max(isRedline ? 16 : 13, bladeR * (isRedline ? 1.62 : 1.3)) +
            (isHeroCrit ? 4 : 0) +
            cleaveTier * 1.75;
          const wakeCoreHalfW = wakeHalfW * 0.46;
          const baseCx = px - dirX * wakeBaseDist;
          const baseCy = py - dirY * wakeBaseDist;
          wakeTailX = px - dirX * wakeTailDist;
          wakeTailY = py - dirY * wakeTailDist;
          wakeBaseLX = baseCx + perpX * wakeHalfW;
          wakeBaseLY = baseCy + perpY * wakeHalfW;
          wakeBaseRX = baseCx - perpX * wakeHalfW;
          wakeBaseRY = baseCy - perpY * wakeHalfW;
          wakeCoreTailX = px - dirX * wakeCoreTailDist;
          wakeCoreTailY = py - dirY * wakeCoreTailDist;
          wakeCoreLX = baseCx + perpX * wakeCoreHalfW;
          wakeCoreLY = baseCy + perpY * wakeCoreHalfW;
          wakeCoreRX = baseCx - perpX * wakeCoreHalfW;
          wakeCoreRY = baseCy - perpY * wakeCoreHalfW;
        }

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
          // Pass 1: Batched 0x0d1015 dark backing underneath return slipstream wake, outer cutting-arc ring & 4 sawblade teeth (+1.2px exact edge-normal offset),
          // followed by opaque 0x0d1015 hub disc outer casing.
          setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA);
          if (hasReturnWake) {
            emitOffsetBackingTriangle(
              g,
              wakeTailX,
              wakeTailY,
              wakeBaseLX,
              wakeBaseLY,
              wakeBaseRX,
              wakeBaseRY,
              BACKING_TRIANGLE_PAD_PX,
            );
          }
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
          const baseRimSteady = isHotPhase
            ? isRedline
              ? BLADE_HOT_REDLINE_STEADY
              : BLADE_HOT_STEADY
            : isRedline
              ? BLADE_OUTBOUND_REDLINE_STEADY
              : BLADE_OUTBOUND_STEADY;
          const baseRimFlash = isHotPhase
            ? isRedline
              ? BLADE_HOT_REDLINE_FLASH
              : BLADE_HOT_FLASH
            : isRedline
              ? BLADE_OUTBOUND_REDLINE_FLASH
              : BLADE_OUTBOUND_FLASH;
          const rimSteady =
            cleaveT > 0
              ? lerpColorHex(
                  baseRimSteady,
                  isHotPhase
                    ? isRedline
                      ? BLADE_HOT_REDLINE_CLEAVE_STEADY
                      : BLADE_HOT_CLEAVE_STEADY
                    : isRedline
                      ? BLADE_OUTBOUND_REDLINE_CLEAVE_STEADY
                      : BLADE_OUTBOUND_CLEAVE_STEADY,
                  cleaveT,
                )
              : baseRimSteady;
          let rimColor = rimSteady;
          if (effFlash > 0) {
            const rimFlash =
              cleaveT > 0
                ? lerpColorHex(
                    baseRimFlash,
                    isHotPhase
                      ? isRedline
                        ? BLADE_HOT_REDLINE_CLEAVE_FLASH
                        : BLADE_HOT_CLEAVE_FLASH
                      : isRedline
                        ? BLADE_OUTBOUND_REDLINE_CLEAVE_FLASH
                        : BLADE_OUTBOUND_CLEAVE_FLASH,
                    cleaveT,
                  )
                : baseRimFlash;
            rimColor = lerpColorHex(rimSteady, rimFlash, effFlash);
          }
          const rimAlpha = isHotPhase
            ? isRedline
              ? lerp(0.88 + cleaveT * 0.04, 0.98, effFlash)
              : lerp(0.84 + cleaveT * 0.06, 0.98, effFlash)
            : isRedline
              ? lerp(0.84 + cleaveT * 0.04, 0.96 + cleaveT * 0.02, effFlash)
              : lerp(0.78 + cleaveT * 0.06, 0.9 + cleaveT * 0.06, effFlash);
          const baseHubFill = isHotPhase
            ? lerpColorHex(
                COLOR_CHASSIS_STEEL,
                isRedline ? BLADE_HOT_REDLINE_STEADY : BLADE_HOT_STEADY,
                isRedline ? 0.58 : 0.45,
              )
            : isRedline
              ? lerpColorHex(COLOR_CHASSIS_STEEL, THERMAL_REDLINE_STEADY, 0.3)
              : COLOR_CHASSIS_STEEL;
          const critHubFill = isHeroCrit
            ? lerpColorHex(baseHubFill, BLADE_HOT_REDLINE_STEADY, isHotPhase ? 0.42 : 0.35)
            : baseHubFill;
          const hubFill =
            cleaveT > 0
              ? lerpColorHex(critHubFill, BLADE_HUB_CLEAVE_WARM, 0.16 + cleaveT * 0.32)
              : critHubFill;

          // [R38 #4 P2] Pass 2: Draw full 2-layer return-cleave molten slipstream (outer wake + inner bright core)
          // strictly BEFORE outer cutting-arc ring & 4 sawblade teeth so the wake never paints over the spinning blade.
          if (hasReturnWake) {
            setPendingFillStyle(rimColor, rimAlpha);
            emitTriangle(g, wakeTailX, wakeTailY, wakeBaseLX, wakeBaseLY, wakeBaseRX, wakeBaseRY);
            setPendingFillStyle(
              effFlash > 0
                ? isRedline
                  ? lerpColorHex(0xfff0a4, 0xfffef0, effFlash)
                  : lerpColorHex(0xfde68a, 0xfffbeb, effFlash)
                : isRedline
                  ? 0xfff0a4
                  : 0xfde68a,
              isRedline ? lerp(0.9, 0.98, effFlash) : lerp(0.86, 0.98, effFlash),
            );
            emitTriangle(
              g,
              wakeCoreTailX,
              wakeCoreTailY,
              wakeCoreLX,
              wakeCoreLY,
              wakeCoreRX,
              wakeCoreRY,
            );
          }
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
          fillPolyRing(
            g,
            px,
            py,
            bladeR * 0.5,
            isHotPhase ? 2.2 + cleaveT * 0.7 : 1.5 + cleaveT * 0.6,
            UNIT_CIRCLE_8,
          );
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

function populateBurnSlagVeins(
  x: number,
  y: number,
  radius: number,
  craterRot: number,
  innerCraterLimit: number,
  maxVeinW: number,
): void {
  for (let v = 0; v < BURN_ZONE_SLAG_VEIN_COUNT; v += 1) {
    const off = v * 7;
    const baseAngle = craterRot + BURN_SLAG_VEIN_TABLE[off]!;
    const rawR0 = radius * BURN_SLAG_VEIN_TABLE[off + 1]!;
    const rawR1 = radius * BURN_SLAG_VEIN_TABLE[off + 2]!;
    const a1 = baseAngle + BURN_SLAG_VEIN_TABLE[off + 3]!;
    const rawR2 = radius * BURN_SLAG_VEIN_TABLE[off + 4]!;
    const a2 = baseAngle + BURN_SLAG_VEIN_TABLE[off + 5]!;
    const coreW = Math.min(BURN_SLAG_VEIN_TABLE[off + 6]!, maxVeinW * 0.72);
    const recessW1 = Math.min(coreW + 2.2, maxVeinW);
    const recessW2 = Math.min(coreW + 1.8, maxVeinW);
    const maxMidR = Math.max(0, innerCraterLimit - recessW1 * 0.5);
    const maxTipR = Math.max(0, innerCraterLimit - recessW2 * 0.5);
    const veinScale = Math.min(
      1,
      rawR1 > 0 ? maxMidR / rawR1 : 1,
      rawR2 > 0 ? maxTipR / rawR2 : 1,
    );
    const r0 = rawR0 * veinScale;
    const r1 = rawR1 * veinScale;
    const r2 = rawR2 * veinScale;
    BURN_SLAG_VEIN_SCRATCH[off] = x + Math.cos(baseAngle) * r0;
    BURN_SLAG_VEIN_SCRATCH[off + 1] = y + Math.sin(baseAngle) * r0;
    BURN_SLAG_VEIN_SCRATCH[off + 2] = x + Math.cos(a1) * r1;
    BURN_SLAG_VEIN_SCRATCH[off + 3] = y + Math.sin(a1) * r1;
    BURN_SLAG_VEIN_SCRATCH[off + 4] = x + Math.cos(a2) * r2;
    BURN_SLAG_VEIN_SCRATCH[off + 5] = y + Math.sin(a2) * r2;
    BURN_SLAG_VEIN_SCRATCH[off + 6] = coreW;
  }
}

/**
 * Renders cinderlob's persistent ground scorch/burn zone with dark charred base,
 * WCAG-safe pulsing ember rim (>= 3.0:1 over #25282f, monotonic 0% <= 50% <= 100%),
 * and deterministic rising ember flecks — strictly zero arc/circle calls.
 *
 * `passMode` (`'both' | 'backing' | 'foreground'`, default `'both'`) enforces strict
 * 2-Pass ordering (all dark crater bases, vein recesses, and rim backings strictly before
 * any bright inner ember ring, glowing slag veins, outer/inner ember rims, sparks, or flecks)
 * and lets multi-zone callers draw all zone backings before all zone foregrounds.
 */
export function drawBurnZone(
  g: GraphicsLike,
  zone: BurnZoneSnapshot,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  clipBounds?: TurretClipBounds,
  reducedMotion = false,
  passMode: BurnZonePassMode = 'both',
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
  const radius = Math.min(zone.radius, MAX_BURN_ZONE_VISUAL_RADIUS);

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

  const prevPendingStyleActive = pendingStyleActive;
  const prevPendingStyleColor = pendingStyleColor;
  const prevPendingStyleAlpha = pendingStyleAlpha;
  pendingStyleActive = false;

  try {
    const drawBacking = passMode !== 'foreground';
    const drawForeground = passMode !== 'backing';

    let fade: number;
    let tone = burnZoneToneScratch;
    if (!drawForeground) {
      // [Audit R60 #3 P2] Backing-only pass only needs fade: skip fillBurnZoneVisualTone color/trig work
      const safeMax = finiteOr(zone.maxTicks, 0);
      const safeRem = finiteOr(zone.remainingTicks, 0);
      if (safeMax <= 0 || safeRem <= 0) {
        return;
      }
      const lifeRatio = clamp01(safeRem / safeMax);
      fade = lifeRatio >= 0.15 ? 1 : lifeRatio / 0.15;
    } else {
      tone = fillBurnZoneVisualTone(
        burnZoneToneScratch,
        zone.remainingTicks,
        zone.maxTicks,
        flashVisible,
        flashIntensity,
        timeMs,
        reducedMotion,
      );
      fade = tone.fade;
    }
    if (fade <= 0) {
      return;
    }

    const craterRot = (x * 0.017 + y * 0.011) % TWO_PI;

    const outerRimW = Math.min(3.2, radius * 0.45);
    const outerBackW = Math.min(outerRimW + GROUND_CUE_BACKING_PAD_PX, radius * 0.72);
    const outerRimR = Math.max(outerBackW * 0.5, radius - outerBackW * 0.5);
    const innerRimW = Math.min(1.6, radius * 0.24);
    const innerBackW = Math.min(innerRimW + GROUND_CUE_BACKING_PAD_PX, radius * 0.48);
    const innerRimR = Math.min(radius * 0.86, Math.max(innerBackW * 0.5, radius - innerBackW * 0.5));
    const innerCraterLimit = Math.max(0, Math.min(outerRimR - outerRimW * 0.5, radius * 0.90));
    const maxVeinW = Math.min(radius * 0.62, innerCraterLimit * 0.72);

    // Pass 1 (strict dark backing): crater char disks -> outer rim dark backing -> 4 slag vein dark recesses -> inner rim dark backing
    if (drawBacking) {
      // 1A. Dark charred scorch crater base (pure precomputed polygon triangle fan)
      setPendingFillStyle(BURN_CHAR_OUTER, 0.56 * fade);
      fillPolyDisk(g, x, y, radius, UNIT_CIRCLE_16);
      setPendingFillStyle(BURN_CHAR_INNER, 0.44 * fade);
      fillPolyDisk(g, x, y, radius * 0.72, UNIT_CIRCLE_12);

      // 1B. Outer jagged ember rim 0x0d1015 dark backing ring
      setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA * fade);
      fillPolyRing(g, x, y, outerRimR, outerBackW, BURN_JAGGED_RING_16);

      // 1C. Batched dark scorched fracture recess backing for all 4 kinked 2-segment slag veins
      const recessAlpha = 0.86 * fade;
      if (recessAlpha > 0) {
        setPendingFillStyle(BURN_CHAR_OUTER, recessAlpha);
      }
      populateBurnSlagVeins(x, y, radius, craterRot, innerCraterLimit, maxVeinW);
      if (recessAlpha > 0) {
        for (let v = 0; v < BURN_ZONE_SLAG_VEIN_COUNT; v += 1) {
          const off = v * 7;
          const coreW = BURN_SLAG_VEIN_SCRATCH[off + 6]!;
          fillThickLineStyled(g, BURN_SLAG_VEIN_SCRATCH[off]!, BURN_SLAG_VEIN_SCRATCH[off + 1]!, BURN_SLAG_VEIN_SCRATCH[off + 2]!, BURN_SLAG_VEIN_SCRATCH[off + 3]!, Math.min(coreW + 2.2, maxVeinW));
          fillThickLineStyled(g, BURN_SLAG_VEIN_SCRATCH[off + 2]!, BURN_SLAG_VEIN_SCRATCH[off + 3]!, BURN_SLAG_VEIN_SCRATCH[off + 4]!, BURN_SLAG_VEIN_SCRATCH[off + 5]!, Math.min(coreW + 1.8, maxVeinW));
        }
      }

      // 1D. Inner jagged ember rim 0x0d1015 dark backing ring
      setPendingFillStyle(GROUND_CUE_BACKING_COLOR, GROUND_CUE_BACKING_ALPHA * fade);
      fillPolyRing(g, x, y, innerRimR, innerBackW, BURN_JAGGED_RING_16, 2);
    }

    if (!drawForeground) {
      return;
    }

    // Pass 2 (strict bright foreground): inner molten ring -> slag vein cores/tips -> outer/inner ember rims -> sparks -> rising flecks
    const timeSec = reducedMotion ? 0 : sanitizeTurretVisualTimeSec(timeMs);
    const effFlash = effectiveFlash(flashVisible, flashIntensity);
    const seedBase = x * 0.013 + y * 0.007;
    const pulse01 = lastBurnZonePulse01;

    // 2. Soft warm molten-ember inner ring (r * 0.56, monotonic <= 0.14 Flash-OFF / <= 0.24 Flash-ON)
    const innerRingAlpha = clamp((0.14 + (0.06 + 0.04 * pulse01) * effFlash) * tone.fade, 0, 0.24);
    const innerRingW = Math.min(Math.max(2.4, radius * 0.085), radius * 0.44);
    setPendingFillStyle(tone.rimColor, innerRingAlpha);
    fillPolyRing(g, x, y, radius * 0.56, innerRingW, UNIT_CIRCLE_16);

    // 3. Batched glowing molten ember slag fracture vein inner cores & outer tips
    const veinCoreAlpha = tone.rimAlpha * 0.92;
    const veinTipAlpha = tone.rimAlpha * 0.86;
    if (!drawBacking && (veinCoreAlpha > 0 || veinTipAlpha > 0)) {
      populateBurnSlagVeins(x, y, radius, craterRot, innerCraterLimit, maxVeinW);
    }
    if (veinCoreAlpha > 0) {
      setPendingFillStyle(tone.rimColor, veinCoreAlpha);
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
      setPendingFillStyle(tone.fleckColor, veinTipAlpha);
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

    // 4. Foreground pulsing jagged WCAG-safe outer ember rim + crackling inner ember highlights
    setPendingFillStyle(tone.rimColor, tone.rimAlpha);
    fillPolyRing(g, x, y, outerRimR, outerRimW, BURN_JAGGED_RING_16);
    setPendingFillStyle(tone.fleckColor, tone.rimAlpha * 0.84);
    fillPolyRing(g, x, y, innerRimR, innerRimW, BURN_JAGGED_RING_16, 2);

    // 5. Five tiny orbiting/flickering ember sparks (< 2.0 Hz flicker, Flash-OFF steady, WCAG >= 3.0:1)
    const maxOrbitSparkSize = Math.min(radius * 0.24, innerCraterLimit);
    const staticOrbitSparkStyle = effFlash === 0 || reducedMotion;
    if (staticOrbitSparkStyle) {
      setPendingFillStyle(
        tone.fleckColor,
        clamp((0.72 + 0.14 * effFlash) * tone.fade, 0, 0.96),
      );
    }
    for (let k = 0; k < BURN_ZONE_ORBIT_SPARK_COUNT; k += 1) {
      const off = k * 5;
      const orbAngle =
        craterRot + BURN_ORBIT_SPARK_TABLE[off]! + timeSec * BURN_ORBIT_SPARK_TABLE[off + 2]!;
      const sparkHz = BURN_ORBIT_SPARK_TABLE[off + 3]!;
      const sparkFlicker01 = !staticOrbitSparkStyle
        ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * sparkHz + seedBase * 3.7 + k * 1.9)
        : 0;
      const sparkSize = Math.min(
        BURN_ORBIT_SPARK_TABLE[off + 4]! * (0.85 + 0.25 * sparkFlicker01 * effFlash),
        maxOrbitSparkSize,
      );
      const maxOrbR = Math.max(0, innerCraterLimit - sparkSize);
      const orbR = Math.min(radius * BURN_ORBIT_SPARK_TABLE[off + 1]!, maxOrbR);
      const sx = x + Math.cos(orbAngle) * orbR;
      const sy = y + Math.sin(orbAngle) * orbR * 0.88;

      if (!staticOrbitSparkStyle) {
        const sparkAlpha = clamp(
          (0.72 + (0.14 + 0.1 * sparkFlicker01) * effFlash) * tone.fade,
          0,
          0.96,
        );
        setPendingFillStyle(tone.fleckColor, sparkAlpha);
      }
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

    // 6. Deterministic rising ember flecks (triangle sparks drifting upward, radially clamped inside crater rim, WCAG >= 3.0:1)
    const maxFleckSize = Math.min(radius * 0.25, innerCraterLimit / 1.25);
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
      let dfx = Math.cos(angle) * radialDist + Math.sin(cycle * TWO_PI + i) * maxFleckSway;
      let dfy = Math.sin(angle) * radialDist * 0.75 - cycle * Math.min(28, radius * 0.46);
      const maxFleckCenterR = Math.max(0, innerCraterLimit - padTop);
      const fleckDistSq = dfx * dfx + dfy * dfy;
      if (fleckDistSq > maxFleckCenterR * maxFleckCenterR) {
        const fleckScale = maxFleckCenterR / Math.sqrt(fleckDistSq);
        dfx *= fleckScale;
        dfy *= fleckScale;
      }
      const fx = x + dfx;
      const fy = y + dfy;
      const fleckAlpha = tone.fleckAlpha * (0.92 + 0.08 * env);

      setPendingFillStyle(tone.fleckColor, fleckAlpha);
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

// Scalar constants for 6-turret bespoke muzzle flash silhouettes (precomputed LUTs & scratch buffers hoisted above drawDeliveryProjectile).
const SCATTER_PETAL_RAD = (22 * Math.PI) / 180;
const SCATTER_PETAL_COS = Math.cos(SCATTER_PETAL_RAD);
const SCATTER_PETAL_SIN = Math.sin(SCATTER_PETAL_RAD);

const MUZZLE_FLASH_OFF_SIZE_SCALE = 0.72;
const MUZZLE_OUTER_NORMAL_HEX = 0xf59e0b;
const MUZZLE_OUTER_REDLINE_HEX = 0xff6b2b;
const MUZZLE_CORE_NORMAL_HEX = 0xffffff;
const MUZZLE_CORE_REDLINE_HEX = 0xfde047;
const MUZZLE_EMBER_NORMAL_HEX = 0xd99226;
const MUZZLE_EMBER_REDLINE_HEX = 0xe87a38;
/** Scorching coral-crimson-orange danger-zone muzzle flash ramp (`heat > 90%`, non-overheated; pureWhite255 = 0, WCAG >= 3.08:1 bare & >= 7.85:1 backed). */
export const MUZZLE_EMBER_DANGER_HEX = 0xfea88c;
export const MUZZLE_OUTER_DANGER_HEX = 0xfec0a4;
export const MUZZLE_CORE_DANGER_HEX = 0xfee2cc;

/**
 * Resolves the danger-zone outer plume hex monotonically from Flash-OFF (`0xfea88c`)
 * to Flash-ON (`0xfec0a4`) across `[0, 1]` with zero float or 8-bit inversions.
 */
export function resolveMuzzleFlashDangerOuterHex(flashIntensity: number): number {
  if (
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_SAFE_TURRET_INTENSITY
  ) {
    return MUZZLE_EMBER_DANGER_HEX;
  }
  if (flashIntensity >= 1) {
    return MUZZLE_OUTER_DANGER_HEX;
  }
  return lerpColorHex(MUZZLE_EMBER_DANGER_HEX, MUZZLE_OUTER_DANGER_HEX, flashIntensity);
}

/**
 * Canonical danger-zone shot classifier unified across `sim` (`isInRedlineZone <= redlineMaxRatio`),
 * `throttleRedline.ts` (`inCriticalZone > dangerThreshold`), and `soundEngine.ts` (`M5-27 > 0.90`):
 * returns true iff `!overheated`, `heatRatio` is finite, and `clamp01(heatRatio) > max(clamp01(redlineMaxRatio), 0.90)`.
 */
export function isMuzzleFlashDangerShot(
  overheated: boolean,
  heatRatio: number,
  redlineMaxRatio: number,
): boolean {
  if (overheated === true || !Number.isFinite(heatRatio)) {
    return false;
  }
  const safeMax = Number.isFinite(redlineMaxRatio) ? clamp01(redlineMaxRatio) : DEFAULT_REDLINE_MAX_RATIO;
  return clamp01(heatRatio) > Math.max(safeMax, DEFAULT_REDLINE_MAX_RATIO);
}

/**
 * Populates Pass-2 foreground color & alpha overrides on `mf` in-place (zero GC) so
 * danger-zone / redline / normal shots share exact 101-step Flash monotonicity & `!bright` 0.14*t cap.
 */
export function applySceneMuzzleFlashForegroundOverrides(
  mf: TurretMuzzleFlashOptions,
  inDangerZone: boolean,
  inRedline: boolean,
  bright: boolean,
  muzzleFi: number,
  muzzleMonoT: number,
  muzzleT: number,
  normalColorOn: number,
): void {
  if (!mf || typeof mf !== 'object') {
    return;
  }
  const isDanger = inDangerZone === true;
  const isRedline = inRedline === true;
  const isBright = bright === true;
  const safeFi = effectiveFlash(true, muzzleFi);
  const safeMonoT =
    Number.isFinite(muzzleMonoT) &&
    muzzleMonoT > 0 &&
    muzzleMonoT <= MAX_SAFE_TURRET_INTENSITY
      ? clamp01(muzzleMonoT)
      : 0;
  const safeT = Number.isFinite(muzzleT) && muzzleT > 0 ? clamp01(muzzleT) : 0;
  const safeNormalOn = Number.isFinite(normalColorOn)
    ? normalColorOn
    : MUZZLE_EMBER_NORMAL_HEX;

  if (isBright) {
    mf.outerColorOverride = isDanger
      ? resolveMuzzleFlashDangerOuterHex(safeFi)
      : isRedline
        ? safeFi > 0
          ? lerpColorHex(MUZZLE_EMBER_REDLINE_HEX, 0xff8c3a, safeFi)
          : MUZZLE_EMBER_REDLINE_HEX
        : safeFi > 0
          ? safeNormalOn
          : MUZZLE_EMBER_NORMAL_HEX;
    mf.outerAlphaOverride =
      (isDanger
        ? 0.9 + 0.06 * safeFi
        : isRedline
          ? 0.82 + 0.14 * safeFi
          : 0.76 + 0.2 * safeMonoT) * safeT;
    mf.coreAlphaOverride = safeFi > 0 ? 0.96 * safeFi * safeT : 0;
  } else {
    mf.outerColorOverride = isDanger
      ? MUZZLE_EMBER_DANGER_HEX
      : isRedline
        ? MUZZLE_EMBER_REDLINE_HEX
        : MUZZLE_EMBER_NORMAL_HEX;
    mf.outerAlphaOverride = 0.14 * safeT;
    mf.coreAlphaOverride = 0;
  }
}

/**
 * Returns the axial distance (px from turret pivot) to each canonical turret's rendered barrel tip,
 * matching `drawTurretBarrelProfile` geometry so bespoke muzzle flashes erupt flush from the muzzle
 * mouth (and `escalating_lance`'s spearhead tip clears its 3rd glowing capacitor ring).
 */
export function getTurretMuzzleTipAxial(delivery: TurretDelivery, recoilPx = 0): number {
  const safeRecoil = Number.isFinite(recoilPx) ? clamp(recoilPx, -4, 18) : 0;
  let baseTip: number;
  switch (delivery) {
    case 'pierce_slug':
      baseTip = 49.5;
      break;
    case 'breach_scatter':
      baseTip = 37.6;
      break;
    case 'escalating_lance':
      baseTip = 53.5;
      break;
    case 'delayed_mortar':
      baseTip = 36.7;
      break;
    case 'returning_blade':
      baseTip = 40.2;
      break;
    case 'rapid_stream':
    default:
      baseTip = 38.8;
      break;
  }
  return Math.max(18, baseTip - safeRecoil);
}

/**
 * Allocates a reusable mutable options scratch object for `drawTurretMuzzleFlash`
 * so scene render loops stay strictly zero-GC.
 */
export function createTurretMuzzleFlashScratch(): TurretMuzzleFlashOptions {
  return {
    x: 0,
    y: 0,
    angle: -Math.PI * 0.5,
    progress: 0,
    scale: 1,
    delivery: 'rapid_stream',
    inRedline: false,
    inDangerZone: false,
    flashVisible: false,
    flashIntensity: 0,
    bright: true,
    clipBounds: undefined,
    passMode: undefined,
    backingPadPx: undefined,
    backingColor: undefined,
    backingAlpha: undefined,
    outerColorOverride: undefined,
    outerAlphaOverride: undefined,
    coreAlphaOverride: undefined,
    smoothMorph: undefined,
    shotSeq: undefined,
  };
}

let muzzleProbeHit = false;
const MUZZLE_PROBE_GFX: MuzzleFlashGraphicsLike = {
  fillStyle() {},
  fillTriangle() {
    muzzleProbeHit = true;
  },
  beginPath() {},
  moveTo() {},
  lineTo() {},
  closePath() {},
  fillPath() {
    muzzleProbeHit = true;
  },
};

function flushPendingMuzzleFillStyle(fx: MuzzleFlashGraphicsLike): void {
  if (pendingStyleActive) {
    fx.fillStyle(pendingStyleColor, pendingStyleAlpha);
    pendingStyleActive = false;
  }
}

function muzzleDiskOverlapsClip(
  useFastTri: boolean,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
): boolean {
  const savedActive = pendingStyleActive;
  const savedColor = pendingStyleColor;
  const savedAlpha = pendingStyleAlpha;
  pendingStyleActive = false;
  muzzleProbeHit = false;
  try {
    emitMuzzleDisk(MUZZLE_PROBE_GFX, useFastTri, cx, cy, r, table);
    return muzzleProbeHit;
  } finally {
    pendingStyleActive = savedActive;
    pendingStyleColor = savedColor;
    pendingStyleAlpha = savedAlpha;
  }
}

function emitClippedConvexPolyCanvas2D(
  fx: MuzzleFlashGraphicsLike,
  inBuf: Float64Array,
  vertCount: number,
): void {
  if (vertCount < 3) {
    return;
  }
  let count = vertCount;
  let cur: Float64Array = inBuf;
  let next: Float64Array = cur === MUZZLE_CLIP_BUF_A ? MUZZLE_CLIP_BUF_B : MUZZLE_CLIP_BUF_A;

  const v0x = cur[0]!;
  const v0y = cur[1]!;
  if (
    !Number.isFinite(v0x) ||
    !Number.isFinite(v0y) ||
    Math.abs(v0x) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(v0y) > MAX_SAFE_TURRET_CLIP_VERTEX
  ) {
    return;
  }
  let pMinX = v0x;
  let pMaxX = v0x;
  let pMinY = v0y;
  let pMaxY = v0y;
  for (let i = 1; i < count; i += 1) {
    const vx = cur[i * 2]!;
    const vy = cur[i * 2 + 1]!;
    if (
      !Number.isFinite(vx) ||
      !Number.isFinite(vy) ||
      Math.abs(vx) > MAX_SAFE_TURRET_CLIP_VERTEX ||
      Math.abs(vy) > MAX_SAFE_TURRET_CLIP_VERTEX
    ) {
      return;
    }
    if (vx < pMinX) pMinX = vx;
    if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    if (vy > pMaxY) pMaxY = vy;
  }

  if (activeClipEnabled) {
    if (
      isInvalidTurretClipBounds(activeClipMinX, activeClipMaxX, activeClipMinY, activeClipMaxY) ||
      pMaxX <= activeClipMinX ||
      pMinX >= activeClipMaxX ||
      pMaxY <= activeClipMinY ||
      pMinY >= activeClipMaxY
    ) {
      return;
    }
    if (pMinX < activeClipMinX) {
      count = clipPolyAxis(cur, count, 0, activeClipMinX, next);
      if (count < 3) return;
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    if (pMaxX > activeClipMaxX) {
      count = clipPolyAxis(cur, count, 1, activeClipMaxX, next);
      if (count < 3) return;
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    if (pMinY < activeClipMinY) {
      count = clipPolyAxis(cur, count, 2, activeClipMinY, next);
      if (count < 3) return;
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    if (pMaxY > activeClipMaxY) {
      count = clipPolyAxis(cur, count, 3, activeClipMaxY, next);
      if (count < 3) return;
      const tmp = cur;
      cur = next;
      next = tmp;
    }
  }

  if (!hasNonZeroPolyArea(cur, count)) {
    return;
  }
  flushPendingMuzzleFillStyle(fx);
  fx.beginPath!();
  fx.moveTo!(cur[0]!, cur[1]!);
  for (let i = 1; i < count; i += 1) {
    fx.lineTo!(cur[i * 2]!, cur[i * 2 + 1]!);
  }
  fx.closePath?.();
  fx.fillPath!();
}

function emitMuzzleQuad(
  fx: MuzzleFlashGraphicsLike,
  useFastTri: boolean,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): void {
  if (useFastTri) {
    fillQuad(fx as unknown as GraphicsLike, x0, y0, x1, y1, x2, y2, x3, y3);
    return;
  }
  if (activeClipEnabled) {
    MUZZLE_CLIP_BUF_A[0] = x0;
    MUZZLE_CLIP_BUF_A[1] = y0;
    MUZZLE_CLIP_BUF_A[2] = x1;
    MUZZLE_CLIP_BUF_A[3] = y1;
    MUZZLE_CLIP_BUF_A[4] = x2;
    MUZZLE_CLIP_BUF_A[5] = y2;
    MUZZLE_CLIP_BUF_A[6] = x3;
    MUZZLE_CLIP_BUF_A[7] = y3;
    emitClippedConvexPolyCanvas2D(fx, MUZZLE_CLIP_BUF_A, 4);
    return;
  }
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(x3) ||
    !Number.isFinite(y3) ||
    Math.abs(x0) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(y0) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(x1) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(y1) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(x2) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(y2) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(x3) > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(y3) > MAX_SAFE_TURRET_CLIP_VERTEX
  ) {
    return;
  }
  const quadArea2 =
    (x1 - x0) * (y2 - y0) -
    (y1 - y0) * (x2 - x0) +
    (x2 - x0) * (y3 - y0) -
    (y2 - y0) * (x3 - x0);
  if (!(Math.abs(quadArea2) > 1e-6)) {
    return;
  }
  flushPendingMuzzleFillStyle(fx);
  fx.beginPath!();
  fx.moveTo!(x0, y0);
  fx.lineTo!(x1, y1);
  fx.lineTo!(x2, y2);
  fx.lineTo!(x3, y3);
  fx.closePath?.();
  fx.fillPath!();
}

function emitMuzzleLocalQuad(
  fx: MuzzleFlashGraphicsLike,
  useFastTri: boolean,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  a0: number,
  l0: number,
  a1: number,
  l1: number,
  a2: number,
  l2: number,
  a3: number,
  l3: number,
): void {
  emitMuzzleQuad(
    fx,
    useFastTri,
    mx + cos * a0 + perpX * l0,
    my + sin * a0 + perpY * l0,
    mx + cos * a1 + perpX * l1,
    my + sin * a1 + perpY * l1,
    mx + cos * a2 + perpX * l2,
    my + sin * a2 + perpY * l2,
    mx + cos * a3 + perpX * l3,
    my + sin * a3 + perpY * l3,
  );
}

function emitMuzzleDisk(
  fx: MuzzleFlashGraphicsLike,
  useFastTri: boolean,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
): void {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || !(r > 1e-4)) {
    return;
  }
  const count = table.length >> 1;
  if (count < 3) {
    return;
  }
  if (useFastTri) {
    fillPolyDisk(fx as unknown as GraphicsLike, cx, cy, r, table);
    return;
  }
  const firstX = cx + table[0]! * r;
  const firstY = cy + table[1]! * r;
  if (activeClipEnabled && count <= 12) {
    for (let i = 0; i < count; i += 1) {
      MUZZLE_CLIP_BUF_A[i * 2] = cx + table[i * 2]! * r;
      MUZZLE_CLIP_BUF_A[i * 2 + 1] = cy + table[i * 2 + 1]! * r;
    }
    emitClippedConvexPolyCanvas2D(fx, MUZZLE_CLIP_BUF_A, count);
    return;
  }
  if (
    Math.abs(cx) + r > MAX_SAFE_TURRET_CLIP_VERTEX ||
    Math.abs(cy) + r > MAX_SAFE_TURRET_CLIP_VERTEX
  ) {
    return;
  }
  const fdx = firstX - cx;
  const fdy = firstY - cy;
  let prevX = fdx;
  let prevY = fdy;
  let area2 = 0;
  for (let i = 1; i < count; i += 1) {
    const vx = table[i * 2]! * r;
    const vy = table[i * 2 + 1]! * r;
    area2 += prevX * vy - prevY * vx;
    prevX = vx;
    prevY = vy;
  }
  area2 += prevX * fdy - prevY * fdx;
  if (!Number.isFinite(area2) || !(Math.abs(area2) > 1e-6)) {
    return;
  }
  flushPendingMuzzleFillStyle(fx);
  fx.beginPath!();
  fx.moveTo!(firstX, firstY);
  for (let i = 1; i < count; i += 1) {
    fx.lineTo!(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  fx.closePath?.();
  fx.fillPath!();
}

function emitMuzzleArcStrip(
  fx: MuzzleFlashGraphicsLike,
  useFastTri: boolean,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  scale: number,
  lut: Float32Array,
  padPx = 0,
): void {
  const count = lut.length >> 2;
  if (count < 2 || !(scale > 0)) {
    return;
  }
  const hasPad = padPx > 0;
  let startTanX = 0;
  let startTanY = 0;
  let endTanX = 0;
  let endTanY = 0;
  if (hasPad) {
    const sDx0 = cos * lut[0]! + perpX * lut[1]!;
    const sDy0 = sin * lut[0]! + perpY * lut[1]!;
    const sDx1 = cos * lut[4]! + perpX * lut[5]!;
    const sDy1 = sin * lut[4]! + perpY * lut[5]!;
    const stx = sDx1 - sDx0;
    const sty = sDy1 - sDy0;
    const stLen = Math.hypot(stx, sty);
    if (stLen > 1e-6) {
      startTanX = (stx / stLen) * padPx;
      startTanY = (sty / stLen) * padPx;
    }
    const lastOff = (count - 1) * 4;
    const prevOff = (count - 2) * 4;
    const eDx0 = cos * lut[prevOff]! + perpX * lut[prevOff + 1]!;
    const eDy0 = sin * lut[prevOff]! + perpY * lut[prevOff + 1]!;
    const eDx1 = cos * lut[lastOff]! + perpX * lut[lastOff + 1]!;
    const eDy1 = sin * lut[lastOff]! + perpY * lut[lastOff + 1]!;
    const etx = eDx1 - eDx0;
    const ety = eDy1 - eDy0;
    const etLen = Math.hypot(etx, ety);
    if (etLen > 1e-6) {
      endTanX = (etx / etLen) * padPx;
      endTanY = (ety / etLen) * padPx;
    }
  }
  if (useFastTri || activeClipEnabled) {
    // Disjoint convex radial quads: on WebGL uses fillClippedTriangle; on Canvas2D with clipBounds
    // avoids non-convex C-shape Sutherland-Hodgman bridge artifacts while keeping strict zero overlap.
    let pC = lut[0]!;
    let pS = lut[1]!;
    let pRIn = hasPad ? Math.max(0, lut[2]! * scale - padPx) : lut[2]! * scale;
    let pROut = lut[3]! * scale + padPx;
    const pDx = cos * pC + perpX * pS;
    const pDy = sin * pC + perpY * pS;
    let pInX = cx + pDx * pRIn - startTanX;
    let pInY = cy + pDy * pRIn - startTanY;
    let pOutX = cx + pDx * pROut - startTanX;
    let pOutY = cy + pDy * pROut - startTanY;

    for (let i = 1; i < count; i += 1) {
      const off = i * 4;
      pC = lut[off]!;
      pS = lut[off + 1]!;
      pRIn = hasPad ? Math.max(0, lut[off + 2]! * scale - padPx) : lut[off + 2]! * scale;
      pROut = lut[off + 3]! * scale + padPx;
      const dx = cos * pC + perpX * pS;
      const dy = sin * pC + perpY * pS;
      const isLast = hasPad && i === count - 1;
      const nInX = cx + dx * pRIn + (isLast ? endTanX : 0);
      const nInY = cy + dy * pRIn + (isLast ? endTanY : 0);
      const nOutX = cx + dx * pROut + (isLast ? endTanX : 0);
      const nOutY = cy + dy * pROut + (isLast ? endTanY : 0);
      emitMuzzleQuad(fx, useFastTri, pInX, pInY, pOutX, pOutY, nOutX, nOutY, nInX, nInY);
      pInX = nInX;
      pInY = nInY;
      pOutX = nOutX;
      pOutY = nOutY;
    }
    return;
  }

  // Validate safe finite vertices and non-zero shifted-origin shoelace area before committing fillStyle (WebGL parity)
  let firstX = 0;
  let firstY = 0;
  let prevDx = 0;
  let prevDy = 0;
  let stripArea2 = 0;
  let hasPrev = false;
  for (let i = 0; i < count; i += 1) {
    const off = i * 4;
    const c = lut[off]!;
    const s = lut[off + 1]!;
    const rOut = lut[off + 3]! * scale + padPx;
    const ox = hasPad ? (i === 0 ? -startTanX : i === count - 1 ? endTanX : 0) : 0;
    const oy = hasPad ? (i === 0 ? -startTanY : i === count - 1 ? endTanY : 0) : 0;
    const wx = cx + (cos * c + perpX * s) * rOut + ox;
    const wy = cy + (sin * c + perpY * s) * rOut + oy;
    if (
      !Number.isFinite(wx) ||
      !Number.isFinite(wy) ||
      Math.abs(wx) > MAX_SAFE_TURRET_CLIP_VERTEX ||
      Math.abs(wy) > MAX_SAFE_TURRET_CLIP_VERTEX
    ) {
      return;
    }
    if (i === 0) {
      firstX = wx;
      firstY = wy;
    } else {
      const dx = wx - firstX;
      const dy = wy - firstY;
      if (hasPrev) {
        stripArea2 += prevDx * dy - prevDy * dx;
      }
      prevDx = dx;
      prevDy = dy;
      hasPrev = true;
    }
  }
  for (let i = count - 1; i >= 0; i -= 1) {
    const off = i * 4;
    const c = lut[off]!;
    const s = lut[off + 1]!;
    const rIn = hasPad ? Math.max(0, lut[off + 2]! * scale - padPx) : lut[off + 2]! * scale;
    const ox = hasPad ? (i === 0 ? -startTanX : i === count - 1 ? endTanX : 0) : 0;
    const oy = hasPad ? (i === 0 ? -startTanY : i === count - 1 ? endTanY : 0) : 0;
    const wx = cx + (cos * c + perpX * s) * rIn + ox;
    const wy = cy + (sin * c + perpY * s) * rIn + oy;
    if (
      !Number.isFinite(wx) ||
      !Number.isFinite(wy) ||
      Math.abs(wx) > MAX_SAFE_TURRET_CLIP_VERTEX ||
      Math.abs(wy) > MAX_SAFE_TURRET_CLIP_VERTEX
    ) {
      return;
    }
    const dx = wx - firstX;
    const dy = wy - firstY;
    if (hasPrev) {
      stripArea2 += prevDx * dy - prevDy * dx;
    }
    prevDx = dx;
    prevDy = dy;
    hasPrev = true;
  }
  if (!(Math.abs(stripArea2) > 1e-6)) {
    return;
  }

  flushPendingMuzzleFillStyle(fx);
  fx.beginPath!();
  for (let i = 0; i < count; i += 1) {
    const off = i * 4;
    const c = lut[off]!;
    const s = lut[off + 1]!;
    const rOut = lut[off + 3]! * scale + padPx;
    const ox = hasPad ? (i === 0 ? -startTanX : i === count - 1 ? endTanX : 0) : 0;
    const oy = hasPad ? (i === 0 ? -startTanY : i === count - 1 ? endTanY : 0) : 0;
    const wx = cx + (cos * c + perpX * s) * rOut + ox;
    const wy = cy + (sin * c + perpY * s) * rOut + oy;
    if (i === 0) {
      fx.moveTo!(wx, wy);
    } else {
      fx.lineTo!(wx, wy);
    }
  }
  for (let i = count - 1; i >= 0; i -= 1) {
    const off = i * 4;
    const c = lut[off]!;
    const s = lut[off + 1]!;
    const rIn = hasPad ? Math.max(0, lut[off + 2]! * scale - padPx) : lut[off + 2]! * scale;
    const ox = hasPad ? (i === 0 ? -startTanX : i === count - 1 ? endTanX : 0) : 0;
    const oy = hasPad ? (i === 0 ? -startTanY : i === count - 1 ? endTanY : 0) : 0;
    const wx = cx + (cos * c + perpX * s) * rIn + ox;
    const wy = cy + (sin * c + perpY * s) * rIn + oy;
    fx.lineTo!(wx, wy);
  }
  fx.closePath?.();
  fx.fillPath!();
}

function emitScatterPetal(
  fx: MuzzleFlashGraphicsLike,
  useFastTri: boolean,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  rootA: number,
  rootL: number,
  dirCos: number,
  dirSin: number,
  petalLen: number,
  shoulderDist: number,
  shoulderHalfW: number,
): void {
  // Perpendicular to (dirCos, dirSin) in local (axial, lateral) space is (-dirSin, dirCos).
  const shCenterA = rootA + dirCos * shoulderDist;
  const shCenterL = rootL + dirSin * shoulderDist;
  emitMuzzleLocalQuad(
    fx,
    useFastTri,
    mx,
    my,
    cos,
    sin,
    perpX,
    perpY,
    rootA,
    rootL,
    shCenterA - dirSin * shoulderHalfW,
    shCenterL + dirCos * shoulderHalfW,
    rootA + dirCos * petalLen,
    rootL + dirSin * petalLen,
    shCenterA + dirSin * shoulderHalfW,
    shCenterL - dirCos * shoulderHalfW,
  );
}

/**
 * Renders an iconic, zero-GC, zero-strokePath bespoke procedural muzzle flash silhouette
 * for each of the 6 canonical turret deliveries:
 * - `rapid_stream` (`ashrain`): compact tight needle diamond + crisp central core
 * - `pierce_slug` (`ridgebreaker`): heavy twin-baffle perpendicular side-port plumes + forward shock diamond
 * - `breach_scatter` (`mawbore`): wide 3-petal radial scatter bloom (-22° / 0° / +22°)
 * - `escalating_lance` (`ashlance`): 2.0x+ elongated narrow axial railgun spear + twin parallel side needles
 * - `delayed_mortar` (`cinderlob`): thick cupped mortar blast crown + detached outer propellant halo ring
 * - `returning_blade` (`tidereel`): swept asymmetric rotary launch crescent (twin directional spin arcs)
 *
 * Strictly preserves exact color/alpha parity, 7-tier Flash luminance monotonicity,
 * WCAG 1.4.11 >= 3.19:1 vs #333845 in unthrottled Flash-OFF, and zero self-overlap
 * (composited ΔL < 0.085 at every pixel) in cadence-throttled (!bright) mode.
 */
function emitMuzzleFlashSilhouette(
  fx: MuzzleFlashGraphicsLike,
  useFastTri: boolean,
  delivery: TurretDelivery,
  mx: number,
  my: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
  t: number,
  scale: number,
  modeScale: number,
  sm: number,
  baseLen: number,
  baseW: number,
  pad: number,
  bright: boolean,
  smoothMorph: boolean,
  isBackingPass: boolean,
  backingCoreEnabled: boolean,
  emitCore: boolean,
  coreAlpha: number,
  intensity: number,
  coreColor: number,
  resolvedBackColor: number,
  resolvedBackAlpha: number,
  checkClipPerDisk: boolean,
  shotParity: number,
): void {
  switch (delivery) {
    case 'pierce_slug': {
      // Heavy twin-baffle muzzle brake blast: deep forward shock diamond + disjoint perpendicular side-port plumes
      const tip = baseLen * 1.22;
      const shoulderA = tip * 0.24;
      const centerW = baseW * 0.56;
      const back = -3.5 * sm;
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        tip + pad,
        0,
        shoulderA,
        centerW + pad,
        back - pad,
        0,
        shoulderA,
        -(centerW + pad),
      );

      // Disjoint twin side-port baffle plumes strictly outside |lat| >= centerW + 1.5 * sm
      const portStartLat = centerW + 1.5 * sm;
      const portEndLat = baseW * 1.98;
      const portMidLat = portStartLat + (portEndLat - portStartLat) * 0.48;
      const portRearMidLat = portStartLat + (portEndLat - portStartLat) * 0.44;
      const portCenterA = 1.8 * sm;
      const portFwdA = portCenterA + 5.2 * sm;
      const portRearA = portCenterA - 4.4 * sm;
      const portTipA = portCenterA - 1.6 * sm;
      const pStart = pad > 0 ? Math.max(0, portStartLat - pad * 0.5) : portStartLat;
      const pEnd = portEndLat + pad;
      const pMid = portMidLat + pad * 0.25;
      const pRearMid = portRearMidLat + pad * 0.25;

      // +mPerp baffle plume
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        portCenterA,
        pStart,
        portFwdA + pad,
        pMid,
        portTipA,
        pEnd,
        portRearA - pad,
        pRearMid,
      );
      // -mPerp baffle plume
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        portCenterA,
        -pStart,
        portFwdA + pad,
        -pMid,
        portTipA,
        -pEnd,
        portRearA - pad,
        -pRearMid,
      );

      if (emitCore && coreAlpha > 0) {
        setPendingFillStyle(coreColor, coreAlpha);
        emitMuzzleLocalQuad(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          tip * 0.64,
          0,
          shoulderA * 0.85,
          centerW * 0.5,
          -1.5 * sm,
          0,
          shoulderA * 0.85,
          -centerW * 0.5,
        );
        const glintLat = portStartLat + (portEndLat - portStartLat) * 0.36;
        const glintHalfL = 3.2 * sm;
        const glintHalfA = 1.8 * sm;
        const glintA = portCenterA + 0.5 * sm;
        emitMuzzleLocalQuad(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          glintA + glintHalfA,
          glintLat,
          glintA,
          glintLat + glintHalfL,
          glintA - glintHalfA,
          glintLat,
          glintA,
          glintLat - glintHalfL,
        );
        emitMuzzleLocalQuad(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          glintA + glintHalfA,
          -glintLat,
          glintA,
          -glintLat + glintHalfL,
          glintA - glintHalfA,
          -glintLat,
          glintA,
          -glintLat - glintHalfL,
        );
      }
      break;
    }

    case 'breach_scatter': {
      // Wide 3-petal radial scatter bloom (-22° / 0° / +22°), strictly separated by |lat| = 3.6 vs 4.8 * sm
      const centerLen = 28.0 * sm;
      const centerShA = 11.5 * sm;
      const centerShW = 3.6 * sm;
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        centerLen + pad,
        0,
        centerShA,
        centerShW + pad,
        1.0 * sm - pad,
        0,
        centerShA,
        -(centerShW + pad),
      );

      const sideRootA = 0.8 * sm;
      const sideRootL = 4.8 * sm;
      const sideLen = 26.5 * sm;
      const sideShDist = 11.2 * sm;
      const sideShHalfW = 3.4 * sm;
      // +22° petal
      emitScatterPetal(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        sideRootA - SCATTER_PETAL_COS * pad * 0.5,
        sideRootL - SCATTER_PETAL_SIN * pad * 0.5,
        SCATTER_PETAL_COS,
        SCATTER_PETAL_SIN,
        sideLen + pad * 1.5,
        sideShDist + pad * 0.5,
        sideShHalfW + pad,
      );
      // -22° petal
      emitScatterPetal(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        sideRootA - SCATTER_PETAL_COS * pad * 0.5,
        -(sideRootL - SCATTER_PETAL_SIN * pad * 0.5),
        SCATTER_PETAL_COS,
        -SCATTER_PETAL_SIN,
        sideLen + pad * 1.5,
        sideShDist + pad * 0.5,
        sideShHalfW + pad,
      );

      if (backingCoreEnabled) {
        const coreCx = mx + cos * 3.0 * sm;
        const coreCy = my + sin * 3.0 * sm;
        const coreR = 3.4 * sm;
        if (!checkClipPerDisk || muzzleDiskOverlapsClip(useFastTri, coreCx, coreCy, coreR, UNIT_CIRCLE_10)) {
          // Back the bright breech core disk smoothly by intensity so 0%->1% stays continuous while 100% gets full backing
          if (intensity < 1) {
            setPendingFillStyle(resolvedBackColor, resolvedBackAlpha * intensity);
          }
          emitMuzzleDisk(fx, useFastTri, coreCx, coreCy, coreR + pad, UNIT_CIRCLE_10);
        }
      }

      if (emitCore && coreAlpha > 0) {
        // [M5-13B] Anchor inner white/yellow breech core tighter to muzzle throat (0.44x center / 0.40x side)
        // so tick-0 scatter pellets emerge promptly into the warm amber outer petals while preserving >= 6 core tris
        // and 100% Pass-1 dark backing enclosure across all scales and Flash tiers.
        setPendingFillStyle(coreColor, coreAlpha);
        emitMuzzleLocalQuad(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          centerLen * 0.44,
          0,
          centerShA * 0.54,
          centerShW * 0.44,
          1.8 * sm,
          0,
          centerShA * 0.54,
          -centerShW * 0.44,
        );
        emitScatterPetal(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          sideRootA + 1.0 * sm,
          sideRootL + 0.4 * sm,
          SCATTER_PETAL_COS,
          SCATTER_PETAL_SIN,
          sideLen * 0.4,
          sideShDist * 0.46,
          sideShHalfW * 0.42,
        );
        emitScatterPetal(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          sideRootA + 1.0 * sm,
          -(sideRootL + 0.4 * sm),
          SCATTER_PETAL_COS,
          -SCATTER_PETAL_SIN,
          sideLen * 0.4,
          sideShDist * 0.46,
          sideShHalfW * 0.42,
        );
        emitMuzzleDisk(fx, useFastTri, mx + cos * 3.0 * sm, my + sin * 3.0 * sm, 3.4 * sm, UNIT_CIRCLE_10);
      }
      break;
    }

    case 'escalating_lance': {
      // 2.0x+ elongated narrow axial railgun spear + disjoint twin parallel rail-discharge side needles
      const spearLen = baseLen * 2.12;
      const spearShA = spearLen * 0.14;
      const spearHalfW = baseW * 0.34;
      const back = -3.5 * sm;
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        spearLen + pad,
        0,
        spearShA,
        spearHalfW + pad,
        back - pad,
        0,
        spearShA,
        -(spearHalfW + pad),
      );

      // Twin parallel rail-discharge side needles strictly outside |lat| >= spearHalfW + 1.55 * sm
      const sideLat = spearHalfW + 3.0 * sm;
      const needleHalfW = 1.45 * sm;
      const needleFront = spearLen * 0.62;
      const needleMid = spearLen * 0.2;
      const needleBack = 2.0 * sm;
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        needleFront + pad,
        sideLat,
        needleMid,
        sideLat + needleHalfW + pad,
        needleBack - pad,
        sideLat,
        needleMid,
        sideLat - needleHalfW - pad,
      );
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        mx,
        my,
        cos,
        sin,
        perpX,
        perpY,
        needleFront + pad,
        -sideLat,
        needleMid,
        -sideLat + needleHalfW + pad,
        needleBack - pad,
        -sideLat,
        needleMid,
        -sideLat - needleHalfW - pad,
      );

      if (emitCore && coreAlpha > 0) {
        setPendingFillStyle(coreColor, coreAlpha);
        emitMuzzleLocalQuad(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          spearLen * 0.78,
          0,
          spearLen * 0.12,
          spearHalfW * 0.46,
          -1.5 * sm,
          0,
          spearLen * 0.12,
          -spearHalfW * 0.46,
        );
        const sideCoreFront = needleFront * 0.72;
        const sideCoreMid = needleMid * 0.95;
        const sideCoreBack = 4.5 * sm;
        const sideCoreHalfW = 0.65 * sm;
        emitMuzzleLocalQuad(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          sideCoreFront,
          sideLat,
          sideCoreMid,
          sideLat + sideCoreHalfW,
          sideCoreBack,
          sideLat,
          sideCoreMid,
          sideLat - sideCoreHalfW,
        );
        emitMuzzleLocalQuad(
          fx,
          useFastTri,
          mx,
          my,
          cos,
          sin,
          perpX,
          perpY,
          sideCoreFront,
          -sideLat,
          sideCoreMid,
          -sideLat + sideCoreHalfW,
          sideCoreBack,
          -sideLat,
          sideCoreMid,
          -sideLat - sideCoreHalfW,
        );
      }
      break;
    }

    case 'delayed_mortar': {
      // Thick cupped mortar blast crown (upward crescent + detached concentric outer propellant halo ring)
      const cx = mx + cos * 4.5 * sm;
      const cy = my + sin * 4.5 * sm;
      emitMuzzleArcStrip(fx, useFastTri, cx, cy, cos, sin, perpX, perpY, sm, MORTAR_CRESCENT_OUTER_LUT, pad);
      emitMuzzleArcStrip(fx, useFastTri, cx, cy, cos, sin, perpX, perpY, sm, MORTAR_HALO_OUTER_LUT, pad);

      if (backingCoreEnabled) {
        const coreCx = mx + cos * 3.2 * sm;
        const coreCy = my + sin * 3.2 * sm;
        const coreR = 3.8 * sm;
        if (!checkClipPerDisk || muzzleDiskOverlapsClip(useFastTri, coreCx, coreCy, coreR, UNIT_CIRCLE_10)) {
          // Back the bright bore core disk smoothly by intensity so 0%->1% stays continuous while 100% gets full backing
          if (intensity < 1) {
            setPendingFillStyle(resolvedBackColor, resolvedBackAlpha * intensity);
          }
          emitMuzzleDisk(fx, useFastTri, coreCx, coreCy, coreR + pad, UNIT_CIRCLE_10);
        }
      }

      if (emitCore && coreAlpha > 0) {
        setPendingFillStyle(coreColor, coreAlpha);
        emitMuzzleArcStrip(fx, useFastTri, cx, cy, cos, sin, perpX, perpY, sm, MORTAR_CRESCENT_CORE_LUT);
        emitMuzzleDisk(fx, useFastTri, mx + cos * 3.2 * sm, my + sin * 3.2 * sm, 3.8 * sm, UNIT_CIRCLE_10);
      }
      break;
    }

    case 'returning_blade': {
      // Swept asymmetric rotary launch crescent (twin curved directional sawblade release arcs; mirrors across odd/even shotSeq)
      const bladeSign = shotParity !== 0 ? -shotParity : 1;
      const bPerpX = perpX * bladeSign;
      const bPerpY = perpY * bladeSign;
      const cx = mx + cos * 5.0 * sm + bPerpX * 1.5 * sm;
      const cy = my + sin * 5.0 * sm + bPerpY * 1.5 * sm;
      emitMuzzleArcStrip(fx, useFastTri, cx, cy, cos, sin, bPerpX, bPerpY, sm, BLADE_PRIMARY_OUTER_LUT, pad);
      emitMuzzleArcStrip(fx, useFastTri, cx, cy, cos, sin, bPerpX, bPerpY, sm, BLADE_SECONDARY_OUTER_LUT, pad);

      if (emitCore && coreAlpha > 0) {
        setPendingFillStyle(coreColor, coreAlpha);
        emitMuzzleArcStrip(fx, useFastTri, cx, cy, cos, sin, bPerpX, bPerpY, sm, BLADE_PRIMARY_CORE_LUT);
        emitMuzzleArcStrip(fx, useFastTri, cx, cy, cos, sin, bPerpX, bPerpY, sm, BLADE_SECONDARY_CORE_LUT);
      }
      break;
    }

    case 'rapid_stream':
    default: {
      const streamLat = shotParity * 1.4 * sm;
      const smx = mx + perpX * streamLat;
      const smy = my + perpY * streamLat;
      if (smoothMorph && !bright && !isBackingPass) {
        // Cadence-throttled (!bright) rapid_stream preserves exact 10-gon calm ember silhouette (8 tris, 0 self-overlap)
        emitMuzzleDisk(
          fx,
          useFastTri,
          smx + cos * 5,
          smy + sin * 5,
          (4 * t + 2) * scale,
          UNIT_CIRCLE_10,
        );
        break;
      }
      // Compact tight high-cadence needle diamond + crisp central core (keeps 8.9/s sightlines clean; alternates twin barrels via shotSeq)
      const tip = baseLen * 0.86;
      const shoulderA = tip * 0.14;
      const halfW = baseW * 0.62;
      const back = -3.2 * sm;
      emitMuzzleLocalQuad(
        fx,
        useFastTri,
        smx,
        smy,
        cos,
        sin,
        perpX,
        perpY,
        tip + pad,
        0,
        shoulderA,
        halfW + pad,
        back - pad,
        0,
        shoulderA,
        -(halfW + pad),
      );

      if (emitCore && coreAlpha > 0) {
        setPendingFillStyle(coreColor, coreAlpha);
        emitMuzzleDisk(
          fx,
          useFastTri,
          smx + cos * 3.8 * sm,
          smy + sin * 3.8 * sm,
          (4.2 * t + 1.8) * scale * (smoothMorph ? modeScale : 1),
          UNIT_CIRCLE_10,
        );
      }
      break;
    }
  }
}

export function drawTurretMuzzleFlash(
  fx: MuzzleFlashGraphicsLike,
  options: TurretMuzzleFlashOptions,
): void {
  if (
    !options ||
    typeof options !== 'object' ||
    !isUsableTurretGraphics(fx as unknown as GraphicsLike)
  ) {
    return;
  }
  const mx = options.x;
  const my = options.y;
  const angle = options.angle;
  const rawProgress = options.progress;
  const scale = options.scale;
  const rawIntensity = options.flashIntensity;
  const bright = options.bright === true;
  const flashVisible = options.flashVisible === true;

  if (
    !Number.isFinite(mx) ||
    !Number.isFinite(my) ||
    Math.abs(mx) > MAX_SAFE_TURRET_CLIP_COORD ||
    Math.abs(my) > MAX_SAFE_TURRET_CLIP_COORD ||
    !Number.isFinite(angle) ||
    !Number.isFinite(rawProgress) ||
    !Number.isFinite(scale) ||
    (flashVisible && bright && !Number.isFinite(rawIntensity)) ||
    !(rawProgress > 0) ||
    !(scale > 0) ||
    scale > MAX_SAFE_TURRET_RADIUS
  ) {
    return;
  }

  const clip = options.clipBounds;
  let useClip = false;
  let cMinX = 0;
  let cMaxX = 0;
  let cMinY = 0;
  let cMaxY = 0;
  if (clip !== undefined) {
    if (
      clip === null ||
      typeof clip !== 'object' ||
      isInvalidTurretClipBounds(clip.minX, clip.maxX, clip.minY, clip.maxY)
    ) {
      return;
    }
    useClip = true;
    cMinX = clip.minX;
    cMaxX = clip.maxX;
    cMinY = clip.minY;
    cMaxY = clip.maxY;
  }

  const useFastTri = hasFastFillTriangle(fx as unknown as GraphicsLike);

  const t = rawProgress > 1 ? 1 : rawProgress;
  const intensity = bright ? effectiveFlash(flashVisible, rawIntensity) : 0;
  const inRedline = options.inRedline === true;
  const inDangerZone = options.inDangerZone === true;
  const coreColor = inDangerZone
    ? MUZZLE_CORE_DANGER_HEX
    : inRedline
      ? MUZZLE_CORE_REDLINE_HEX
      : MUZZLE_CORE_NORMAL_HEX;
  const isBrightFlash = flashVisible && intensity > 0 && bright;
  const rawShotSeq = options.shotSeq;
  const shotParity =
    typeof rawShotSeq === 'number' && Number.isFinite(rawShotSeq) && Math.trunc(rawShotSeq) > 0
      ? (Math.trunc(rawShotSeq) & 1) === 1
        ? -1
        : 1
      : 0;
  const isBackingPass = options.passMode === 'backing';
  if (isBackingPass && !bright) {
    return;
  }
  if (
    isBackingPass &&
    options.backingPadPx !== undefined &&
    Number.isFinite(options.backingPadPx) &&
    options.backingPadPx > MAX_SAFE_TURRET_RADIUS
  ) {
    return;
  }
  const pad = isBackingPass
    ? options.backingPadPx !== undefined
      ? Number.isFinite(options.backingPadPx) && options.backingPadPx >= 0
        ? options.backingPadPx
        : 0
      : 2
    : 0;
  const emitCore = !isBackingPass && isBrightFlash;
  const backingCoreEnabled =
    isBackingPass &&
    isBrightFlash &&
    (options.coreAlphaOverride === undefined ||
      (Number.isFinite(options.coreAlphaOverride) && options.coreAlphaOverride > 0));
  let coreAlpha = 0;
  if (emitCore) {
    if (options.coreAlphaOverride !== undefined) {
      coreAlpha =
        Number.isFinite(options.coreAlphaOverride) && options.coreAlphaOverride > 0
          ? clamp01(options.coreAlphaOverride)
          : 0;
    } else {
      coreAlpha = (inDangerZone ? 0.96 * intensity : 0.52 + 0.44 * intensity) * t;
    }
  }

  const prevClipEnabled = activeClipEnabled;
  const prevClipMinX = activeClipMinX;
  const prevClipMaxX = activeClipMaxX;
  const prevClipMinY = activeClipMinY;
  const prevClipMaxY = activeClipMaxY;
  const prevPendingActive = pendingStyleActive;
  const prevPendingColor = pendingStyleColor;
  const prevPendingAlpha = pendingStyleAlpha;
  activeClipEnabled = useClip;
  activeClipMinX = cMinX;
  activeClipMaxX = cMaxX;
  activeClipMinY = cMinY;
  activeClipMaxY = cMaxY;
  pendingStyleActive = false;
  try {

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const perpX = -sin;
  const perpY = cos;
  const smoothMorph = options.smoothMorph === true;

  const modeScale = smoothMorph
    ? bright
      ? MUZZLE_FLASH_OFF_SIZE_SCALE + (1 - MUZZLE_FLASH_OFF_SIZE_SCALE) * intensity
      : MUZZLE_FLASH_OFF_SIZE_SCALE
    : isBrightFlash
      ? 1
      : MUZZLE_FLASH_OFF_SIZE_SCALE;
  const pulse = 0.31 + 0.69 * t;
  const sm = scale * modeScale * pulse;
  const baseLen = (18 * t + 8) * scale * modeScale;
  const baseW = (8 * t + 3) * scale * modeScale;
  const isRapidThrottledDisk =
    smoothMorph &&
    !bright &&
    !isBackingPass &&
    options.delivery !== 'pierce_slug' &&
    options.delivery !== 'breach_scatter' &&
    options.delivery !== 'escalating_lance' &&
    options.delivery !== 'delayed_mortar' &&
    options.delivery !== 'returning_blade';
  const baseReach = baseLen * 2.5 + baseW + pad * 2 + (shotParity !== 0 ? 2.5 * sm : 0);
  const maxReach = isRapidThrottledDisk ? Math.max(baseReach, 5 + (4 * t + 2) * scale + 2.5 * sm) : baseReach;
  if (
    !Number.isFinite(sm) ||
    !Number.isFinite(maxReach) ||
    maxReach > MAX_SAFE_TURRET_CLIP_VERTEX ||
    !Number.isFinite(mx + maxReach) ||
    !Number.isFinite(mx - maxReach) ||
    !Number.isFinite(my + maxReach) ||
    !Number.isFinite(my - maxReach) ||
    (!useClip &&
      (Math.abs(mx) + maxReach > MAX_SAFE_TURRET_CLIP_VERTEX ||
        Math.abs(my) + maxReach > MAX_SAFE_TURRET_CLIP_VERTEX)) ||
    (useClip &&
      (mx + maxReach <= cMinX ||
        mx - maxReach >= cMaxX ||
        my + maxReach <= cMinY ||
        my - maxReach >= cMaxY))
  ) {
    return;
  }

  // 1. Resolve exact backing / outer / ember color & alpha BEFORE any geometry (fail-closed on non-finite/non-positive overrides; flushed lazily on first visible primitive)
  let resolvedBackColor = 0x0d1015;
  let resolvedBackAlpha = 0;
  let outerColor = 0;
  let outerAlpha = 0;
  if (isBackingPass) {
    if (options.backingColor !== undefined) {
      if (!Number.isFinite(options.backingColor)) {
        return;
      }
      resolvedBackColor = options.backingColor;
    }
    if (options.backingAlpha !== undefined) {
      if (!Number.isFinite(options.backingAlpha) || !(options.backingAlpha > 0)) {
        return;
      }
      resolvedBackAlpha = clamp01(options.backingAlpha);
    } else {
      resolvedBackAlpha = (0.88 + 0.02 * intensity) * t;
    }
    if (!(resolvedBackAlpha > 0)) {
      return;
    }
  } else {
    if (options.outerColorOverride !== undefined) {
      if (!Number.isFinite(options.outerColorOverride)) {
        return;
      }
      outerColor = options.outerColorOverride;
    } else if (inDangerZone) {
      outerColor = isBrightFlash
        ? resolveMuzzleFlashDangerOuterHex(intensity)
        : MUZZLE_EMBER_DANGER_HEX;
    } else if (isBrightFlash) {
      outerColor = inRedline ? MUZZLE_OUTER_REDLINE_HEX : MUZZLE_OUTER_NORMAL_HEX;
    } else {
      outerColor = inRedline ? MUZZLE_EMBER_REDLINE_HEX : MUZZLE_EMBER_NORMAL_HEX;
    }
    if (options.outerAlphaOverride !== undefined) {
      if (!Number.isFinite(options.outerAlphaOverride) || !(options.outerAlphaOverride > 0)) {
        return;
      }
      outerAlpha = clamp01(options.outerAlphaOverride);
    } else if (inDangerZone) {
      outerAlpha = (isBrightFlash ? 0.9 + 0.06 * intensity : bright ? 0.9 : 0.24) * t;
    } else if (isBrightFlash) {
      outerAlpha = (inRedline ? 0.88 + 0.08 * intensity : 0.72 + 0.24 * intensity) * t;
    } else {
      const baseAlpha = bright ? (inRedline ? 0.82 : 0.76) : 0.35;
      outerAlpha = baseAlpha * t;
    }
    if (!(outerAlpha > 0)) {
      return;
    }
  }

  const fullyInsideClip =
    !useClip ||
    (mx - maxReach >= cMinX &&
      mx + maxReach <= cMaxX &&
      my - maxReach >= cMinY &&
      my + maxReach <= cMaxY);

  // Grazing-clip & sub-epsilon guard: when passMode === 'backing' straddles clipBounds or has sub-epsilon dimensions,
  // verify unpadded foreground (pad = 0) actually survives before emitting any #0d1015 dark backing (zero orphan smudge, zero GC).
  if (isBackingPass && ((useClip && !fullyInsideClip) || baseLen * baseW <= 1e-4)) {
    muzzleProbeHit = false;
    pendingStyleActive = false;
    emitMuzzleFlashSilhouette(
      MUZZLE_PROBE_GFX,
      useFastTri,
      options.delivery,
      mx,
      my,
      cos,
      sin,
      perpX,
      perpY,
      t,
      scale,
      modeScale,
      sm,
      baseLen,
      baseW,
      0,
      bright,
      smoothMorph,
      false,
      false,
      backingCoreEnabled,
      backingCoreEnabled ? 1 : 0,
      intensity,
      coreColor,
      resolvedBackColor,
      resolvedBackAlpha,
      false,
      shotParity,
    );
    pendingStyleActive = false;
    if (!muzzleProbeHit) {
      return;
    }
  }

  if (isBackingPass) {
    setPendingFillStyle(resolvedBackColor, resolvedBackAlpha);
  } else {
    setPendingFillStyle(outerColor, outerAlpha);
  }

  // 2. Emit strictly non-overlapping outer silhouette per turret delivery (zero self-overlap in !bright mode)
  emitMuzzleFlashSilhouette(
    fx,
    useFastTri,
    options.delivery,
    mx,
    my,
    cos,
    sin,
    perpX,
    perpY,
    t,
    scale,
    modeScale,
    sm,
    baseLen,
    baseW,
    pad,
    bright,
    smoothMorph,
    isBackingPass,
    backingCoreEnabled,
    emitCore,
    coreAlpha,
    intensity,
    coreColor,
    resolvedBackColor,
    resolvedBackAlpha,
    isBackingPass && useClip && !fullyInsideClip,
    shotParity,
  );
  } finally {
    activeClipEnabled = prevClipEnabled;
    activeClipMinX = prevClipMinX;
    activeClipMaxX = prevClipMaxX;
    activeClipMinY = prevClipMinY;
    activeClipMaxY = prevClipMaxY;
    pendingStyleActive = prevPendingActive;
    pendingStyleColor = prevPendingColor;
    pendingStyleAlpha = prevPendingAlpha;
  }
}

export const FIELD_REPAIR_EMPOWER_DARK_BACK_HEX = 0x0b0e14;
export const FIELD_REPAIR_EMPOWER_CHARGE_HEX = 0x34d399;
export const FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX = 0x38bdf8;
export const FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX = 0xfef08a;
export const FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX = 0xfbbf24;
export const FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX = 0x8a9cb3;
export const FIELD_REPAIR_EMPOWER_MIN_HEAL_HP = 1.5;
export const FIELD_REPAIR_EMPOWER_PULSE_HZ = 1.5;

const FIELD_REPAIR_EMPOWER_MAX_VOLLEYS = 6;
const FIELD_REPAIR_EMPOWER_MAX_SEC = 2.0;
const FIELD_REPAIR_EMPOWER_MAX_TICKS = 120;
const FIELD_REPAIR_EMPOWER_TICK_RATE = 60;
const FIELD_REPAIR_EMPOWER_MAX_COORD = 65_000;
const FIELD_REPAIR_EMPOWER_TWO_PI = Math.PI * 2;

function rectSurvivesFieldRepairClip(
  x: number,
  y: number,
  w: number,
  h: number,
  clipMinX: number,
  clipMaxX: number,
  clipMinY: number,
  clipMaxY: number,
): boolean {
  if (!(w > 1e-4) || !(h > 1e-4)) {
    return false;
  }
  const rx0 = x < clipMinX ? clipMinX : x;
  const rx1 = x + w > clipMaxX ? clipMaxX : x + w;
  if (!(rx1 - rx0 > 1e-4)) {
    return false;
  }
  const ry0 = y < clipMinY ? clipMinY : y;
  const ry1 = y + h > clipMaxY ? clipMaxY : y + h;
  return ry1 - ry0 > 1e-4;
}

function emitFieldRepairEmpowerRect(
  g: GraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  hasClip: boolean,
  clipMinX: number,
  clipMaxX: number,
  clipMinY: number,
  clipMaxY: number,
  color: number,
  alpha: number,
  styleSubmitted: boolean,
): boolean {
  if (!(w > 1e-4) || !(h > 1e-4)) {
    return styleSubmitted;
  }
  let rx0 = x;
  let ry0 = y;
  let rx1 = x + w;
  let ry1 = y + h;
  if (hasClip) {
    if (rx1 <= clipMinX || rx0 >= clipMaxX || ry1 <= clipMinY || ry0 >= clipMaxY) {
      return styleSubmitted;
    }
    if (rx0 < clipMinX) rx0 = clipMinX;
    if (rx1 > clipMaxX) rx1 = clipMaxX;
    if (ry0 < clipMinY) ry0 = clipMinY;
    if (ry1 > clipMaxY) ry1 = clipMaxY;
    if (!(rx1 - rx0 > 1e-4) || !(ry1 - ry0 > 1e-4)) {
      return styleSubmitted;
    }
  }
  if (!styleSubmitted) {
    g.fillStyle(color, alpha);
  }
  if (tryFillQuadFastBatch(g, rx0, ry0, rx1, ry0, rx1, ry1, rx0, ry1)) {
    return true;
  }
  if (typeof g.fillRect === 'function') {
    g.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
    return true;
  }
  if (hasFastFillTriangle(g)) {
    g.fillTriangle(rx0, ry0, rx1, ry0, rx1, ry1);
    g.fillTriangle(rx0, ry0, rx1, ry1, rx0, ry1);
    return true;
  }
  return true;
}

/**
 * Diegetic 3-state turret tactical cue for #14 hold_fire_field_repair post-hold empower:
 * - State 0: disabled (empowerSec unset/<=0), all 3 states inactive, or fully clipped -> 0 draws & 0 fillStyle
 * - State 1 (Charging): emerald-cyan horizontal progress bar scaling with clamp(repairedHp / 1.5, 0, 1)
 * - State 2 (Armed): cyan-gold lock-corner brackets + full-lit ready volley pips (1..6),
 *   breathing <= 2.0 Hz when !reducedMotion and strictly 0 Hz static under reducedMotion
 * - State 3 (Active): amber-gold volley pips (volleysLeft / maxVolleys) + remaining-duration progress bar
 *
 * Strictly zero-GC, zero strokePath, FastGraphicsBatch pure fill, 2-Pass dark backing 0x0b0e14
 * (WCAG 1.4.11 >= 3.0:1 at actual rendered alpha), unified inside the lower-shoulder clearance pod
 * (y in [cy + 16, cy + 32], hypot(48, 16) = 50.6px > 44.55px -> clear of #51 vents, all turret rings,
 * low-elevation -0.16 rad barrels, tagBox, #24/#44 strips, touch cool pad, defense line, and bottom bar).
 */
export function drawFieldRepairEmpowerCue(
  g: GraphicsLike,
  cx: number,
  cy: number,
  empowerSec: number | undefined,
  repairedHp: number | undefined,
  armed: boolean | undefined,
  ticksLeft: number | undefined,
  volleysLeft: number | undefined,
  maxVolleys: number | undefined,
  timeMs: number,
  reducedMotion: boolean,
  clipBounds?: TurretClipBounds,
  flashIntensity = 1,
): 0 | 1 | 2 | 3 {
  if (
    empowerSec === undefined ||
    !Number.isFinite(empowerSec) ||
    empowerSec <= 0 ||
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    (typeof g.fillRect !== 'function' && !hasFastFillTriangle(g)) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    Math.abs(cx) > FIELD_REPAIR_EMPOWER_MAX_COORD ||
    Math.abs(cy) > FIELD_REPAIR_EMPOWER_MAX_COORD
  ) {
    return 0;
  }

  let hasClip = false;
  let cMinX = 0;
  let cMaxX = 0;
  let cMinY = 0;
  let cMaxY = 0;
  if (clipBounds !== undefined) {
    if (
      clipBounds === null ||
      typeof clipBounds !== 'object' ||
      isInvalidTurretClipBounds(
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      )
    ) {
      return 0;
    }
    hasClip = true;
    cMinX = clipBounds.minX;
    cMaxX = clipBounds.maxX;
    cMinY = clipBounds.minY;
    cMaxY = clipBounds.maxY;
  }

  const safeEmpowerSec = clamp(empowerSec, 0, FIELD_REPAIR_EMPOWER_MAX_SEC);
  const safeMaxVolleys =
    maxVolleys !== undefined && Number.isFinite(maxVolleys) && maxVolleys >= 1
      ? clamp(Math.floor(maxVolleys), 1, FIELD_REPAIR_EMPOWER_MAX_VOLLEYS)
      : FIELD_REPAIR_EMPOWER_MAX_VOLLEYS;
  const safeTicksLeft =
    ticksLeft !== undefined && Number.isFinite(ticksLeft) && ticksLeft > 0
      ? clamp(Math.trunc(ticksLeft), 0, FIELD_REPAIR_EMPOWER_MAX_TICKS)
      : 0;
  const safeVolleysLeft =
    volleysLeft !== undefined && Number.isFinite(volleysLeft) && volleysLeft > 0
      ? clamp(Math.trunc(volleysLeft), 0, safeMaxVolleys)
      : 0;
  const isActive = safeTicksLeft > 0 && safeVolleysLeft > 0;
  const isArmed = !isActive && armed === true;
  const safeRepairedHp =
    !isActive &&
    !isArmed &&
    repairedHp !== undefined &&
    Number.isFinite(repairedHp) &&
    repairedHp > 0
      ? repairedHp
      : 0;

  if (!isActive && !isArmed && !(safeRepairedHp > 0)) {
    return 0;
  }

  // Unified lower-shoulder tactical pod beneath tagBox (standard (270,860): x=318..370, y=876..892;
  // auto-flips to left shoulder or clamps inside clipBounds when turret approaches right boundary)
  const pipW = 6.0;
  const pipH = 5.0;
  const pipStep = 8.0;
  const podPadX = 3.0;
  const innerPipsW = safeMaxVolleys * pipW + (safeMaxVolleys - 1) * 2.0;
  const podW = Math.max(22.0, innerPipsW + podPadX * 2.0);
  const podH = isActive ? 16.0 : isArmed ? 13.0 : 11.0;
  const podY = cy + 16.0;
  let podX = cx + 48.0;
  if (hasClip && cx >= cMinX && cx <= cMaxX && podX + podW > cMaxX - 2.0) {
    const leftPodX = cx - 48.0 - podW;
    if (leftPodX >= cMinX + 2.0) {
      podX = leftPodX;
    } else if (cMaxX - cMinX >= podW + 4.0) {
      podX = clamp(podX, cMinX + 2.0, cMaxX - podW - 2.0);
    } else {
      podX = (cMinX + cMaxX - podW) * 0.5;
    }
  }
  if (
    hasClip &&
    (podX + podW <= cMinX + 1e-4 ||
      podX >= cMaxX - 1e-4 ||
      podY + podH <= cMinY + 1e-4 ||
      podY >= cMaxY - 1e-4)
  ) {
    return 0;
  }

  const pipsStartX = podX + (podW - innerPipsW) * 0.5;
  const innerBarW = podW - podPadX * 2.0;

  if (!isActive && !isArmed) {
    const chargeRatio = clamp01(safeRepairedHp / FIELD_REPAIR_EMPOWER_MIN_HEAL_HP);
    const barX = podX + podPadX;
    const barY = podY + 3.0;
    const barH = 5.0;
    const fillW = Math.max(1.5, innerBarW * chargeRatio);

    if (
      hasClip &&
      !rectSurvivesFieldRepairClip(barX, barY, innerBarW, 1.0, cMinX, cMaxX, cMinY, cMaxY) &&
      !rectSurvivesFieldRepairClip(barX, barY + barH - 1.0, innerBarW, 1.0, cMinX, cMaxX, cMinY, cMaxY) &&
      !rectSurvivesFieldRepairClip(barX + innerBarW - 1.5, barY + 1.0, 1.5, barH - 2.0, cMinX, cMaxX, cMinY, cMaxY) &&
      !rectSurvivesFieldRepairClip(barX, barY + 1.0, fillW, barH - 2.0, cMinX, cMaxX, cMinY, cMaxY)
    ) {
      return 0;
    }

    // Pass 1: 0x0b0e14 dark backing strictly before foreground
    const drewBack = emitFieldRepairEmpowerRect(
      g, podX, podY, podW, podH, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_DARK_BACK_HEX, 0.94, false,
    );
    if (!drewBack) {
      return 0;
    }

    // Pass 2: high-contrast slate hollow track rim + 100% right-cap calibration target tick (WCAG 1.4.11 > 5.4:1)
    let rimSet = false;
    rimSet = emitFieldRepairEmpowerRect(
      g, barX, barY, innerBarW, 1.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX, 0.92, rimSet,
    );
    rimSet = emitFieldRepairEmpowerRect(
      g, barX, barY + barH - 1.0, innerBarW, 1.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX, 0.92, rimSet,
    );
    emitFieldRepairEmpowerRect(
      g, barX + innerBarW - 1.5, barY + 1.0, 1.5, barH - 2.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX, 0.92, rimSet,
    );

    // Pass 3: emerald-cyan left-to-right charging bar
    emitFieldRepairEmpowerRect(
      g, barX, barY + 1.0, fillW, barH - 2.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_CHARGE_HEX, 0.96, false,
    );
    return 1;
  }

  if (isArmed) {
    const pipY = podY + 4.0;
    if (hasClip) {
      let fgSurvives =
        rectSurvivesFieldRepairClip(podX + 1.0, podY + 1.0, 1.5, 4.0, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + 1.0, podY + 1.0, 4.5, 1.5, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + 1.0, podY + podH - 5.0, 1.5, 4.0, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + 1.0, podY + podH - 2.5, 4.5, 1.5, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + podW - 2.5, podY + 1.0, 1.5, 4.0, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + podW - 5.5, podY + 1.0, 4.5, 1.5, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + podW - 2.5, podY + podH - 5.0, 1.5, 4.0, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + podW - 5.5, podY + podH - 2.5, 4.5, 1.5, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(podX + 6.5, podY + podH - 2.0, Math.max(2.0, podW - 13.0), 1.0, cMinX, cMaxX, cMinY, cMaxY);
      for (let i = 0; !fgSurvives && i < safeMaxVolleys; i += 1) {
        fgSurvives = rectSurvivesFieldRepairClip(
          pipsStartX + i * pipStep,
          pipY,
          pipW,
          pipH,
          cMinX,
          cMaxX,
          cMinY,
          cMaxY,
        );
      }
      if (!fgSurvives) {
        return 0;
      }
    }

    const safeTimeSec =
      Number.isFinite(timeMs) && Math.abs(timeMs) <= 1e12 ? timeMs * 0.001 : 0;
    const effFlash = effectiveFlash(true, flashIntensity);
    const pulse =
      reducedMotion || effFlash <= 0
        ? 0.5
        : 0.5 + 0.5 * Math.sin(safeTimeSec * FIELD_REPAIR_EMPOWER_PULSE_HZ * FIELD_REPAIR_EMPOWER_TWO_PI) * effFlash;
    const cyanAlpha = 0.84 + 0.16 * pulse;
    const goldAlpha = 0.86 + 0.14 * pulse;

    // Pass 1: unified 0x0b0e14 dark backing for tactical lock-bracket pod
    const drewBack = emitFieldRepairEmpowerRect(
      g, podX, podY, podW, podH, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_DARK_BACK_HEX, 0.94, false,
    );
    if (!drewBack) {
      return 0;
    }

    // Pass 2: sky-cyan 4 corner aiming lock brackets + bottom lock rail inside pod
    let cyanSet = false;
    // Left-top & left-bottom L-brackets
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + 1.0, podY + 1.0, 1.5, 4.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + 1.0, podY + 1.0, 4.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + 1.0, podY + podH - 5.0, 1.5, 4.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + 1.0, podY + podH - 2.5, 4.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    // Right-top & right-bottom L-brackets
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + podW - 2.5, podY + 1.0, 1.5, 4.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + podW - 5.5, podY + 1.0, 4.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + podW - 2.5, podY + podH - 5.0, 1.5, 4.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    cyanSet = emitFieldRepairEmpowerRect(
      g, podX + podW - 5.5, podY + podH - 2.5, 4.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );
    // Bottom cyan lock rail
    emitFieldRepairEmpowerRect(
      g, podX + 6.5, podY + podH - 2.0, Math.max(2.0, podW - 13.0), 1.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX, cyanAlpha, cyanSet,
    );

    // Pass 3: warm pale-gold lock corner tips + full-lit ready volley pips (1..6)
    let goldSet = false;
    goldSet = emitFieldRepairEmpowerRect(
      g, podX + 1.0, podY + 1.0, 1.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX, goldAlpha, goldSet,
    );
    goldSet = emitFieldRepairEmpowerRect(
      g, podX + 1.0, podY + podH - 2.5, 1.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX, goldAlpha, goldSet,
    );
    goldSet = emitFieldRepairEmpowerRect(
      g, podX + podW - 2.5, podY + 1.0, 1.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX, goldAlpha, goldSet,
    );
    goldSet = emitFieldRepairEmpowerRect(
      g, podX + podW - 2.5, podY + podH - 2.5, 1.5, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX, goldAlpha, goldSet,
    );
    for (let i = 0; i < safeMaxVolleys; i += 1) {
      goldSet = emitFieldRepairEmpowerRect(
        g, pipsStartX + i * pipStep, pipY, pipW, pipH, hasClip, cMinX, cMaxX, cMinY, cMaxY,
        FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX, goldAlpha, goldSet,
      );
    }
    return 2;
  }

  // State 3 (Active): amber-gold volley pips + compact remaining-duration progress bar
  const totalTicks = Math.max(1, safeEmpowerSec * FIELD_REPAIR_EMPOWER_TICK_RATE);
  const durationRatio = clamp01(safeTicksLeft / totalTicks);
  const podBarFillW = Math.max(1.5, innerBarW * durationRatio);
  const pipY = podY + 3.0;
  const podBarY = podY + 10.5;
  const podBarH = 3.0;

  if (hasClip) {
    let fgSurvives = rectSurvivesFieldRepairClip(
      podX + podPadX,
      podBarY,
      podBarFillW,
      podBarH,
      cMinX,
      cMaxX,
      cMinY,
      cMaxY,
    );
    for (let i = 0; !fgSurvives && i < safeVolleysLeft; i += 1) {
      fgSurvives = rectSurvivesFieldRepairClip(
        pipsStartX + i * pipStep,
        pipY,
        pipW,
        pipH,
        cMinX,
        cMaxX,
        cMinY,
        cMaxY,
      );
    }
    for (let i = safeVolleysLeft; !fgSurvives && i < safeMaxVolleys; i += 1) {
      const sx = pipsStartX + i * pipStep;
      fgSurvives =
        rectSurvivesFieldRepairClip(sx, pipY, pipW, 1.0, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(sx, pipY + pipH - 1.0, pipW, 1.0, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(sx, pipY + 1.0, 1.0, pipH - 2.0, cMinX, cMaxX, cMinY, cMaxY) ||
        rectSurvivesFieldRepairClip(sx + pipW - 1.0, pipY + 1.0, 1.0, pipH - 2.0, cMinX, cMaxX, cMinY, cMaxY);
    }
    if (!fgSurvives) {
      return 0;
    }
  }

  // Pass 1: unified 0x0b0e14 dark backing for tactical pip/duration pod
  const drewBack = emitFieldRepairEmpowerRect(
    g, podX, podY, podW, podH, hasClip, cMinX, cMaxX, cMinY, cMaxY,
    FIELD_REPAIR_EMPOWER_DARK_BACK_HEX, 0.94, false,
  );
  if (!drewBack) {
    return 0;
  }

  // Pass 2: high-contrast hollow slate rim frames around spent volley slots (zero dark-after-bright, WCAG >= 5.4:1)
  if (safeVolleysLeft < safeMaxVolleys) {
    let rimSet = false;
    for (let i = safeVolleysLeft; i < safeMaxVolleys; i += 1) {
      const sx = pipsStartX + i * pipStep;
      rimSet = emitFieldRepairEmpowerRect(
        g, sx, pipY, pipW, 1.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
        FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX, 0.92, rimSet,
      );
      rimSet = emitFieldRepairEmpowerRect(
        g, sx, pipY + pipH - 1.0, pipW, 1.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
        FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX, 0.92, rimSet,
      );
      rimSet = emitFieldRepairEmpowerRect(
        g, sx, pipY + 1.0, 1.0, pipH - 2.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
        FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX, 0.92, rimSet,
      );
      rimSet = emitFieldRepairEmpowerRect(
        g, sx + pipW - 1.0, pipY + 1.0, 1.0, pipH - 2.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
        FIELD_REPAIR_EMPOWER_SLOT_RIM_HEX, 0.92, rimSet,
      );
    }
  }

  // Pass 3: amber-gold lit volley pips and remaining-duration progress bar
  let amberSet = false;
  for (let i = 0; i < safeVolleysLeft; i += 1) {
    amberSet = emitFieldRepairEmpowerRect(
      g, pipsStartX + i * pipStep, pipY, pipW, pipH, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX, 0.96, amberSet,
    );
  }
  emitFieldRepairEmpowerRect(
    g, podX + podPadX, podBarY, podBarFillW, podBarH, hasClip, cMinX, cMaxX, cMinY, cMaxY,
    FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX, 0.96, amberSet,
  );

  // Pass 4: pale-gold gleams on lit pips + leading edge of duration bar
  let goldSet = false;
  for (let i = 0; i < safeVolleysLeft; i += 1) {
    goldSet = emitFieldRepairEmpowerRect(
      g, pipsStartX + i * pipStep + 1.0, pipY, pipW - 2.0, 1.5, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX, 0.98, goldSet,
    );
  }
  const tipW = Math.min(2.0, podBarFillW);
  emitFieldRepairEmpowerRect(
    g, podX + podPadX + Math.max(0, podBarFillW - tipW), podBarY, tipW, podBarH, hasClip, cMinX, cMaxX, cMinY, cMaxY,
    FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX, 0.98, goldSet,
  );
  return 3;
}

export interface FieldRepairEmpowerCardModsLike {
  readonly fieldRepairPostHoldEmpowerSec?: number;
  readonly fieldRepairCurrentHoldRepairedHp?: number;
  readonly fieldRepairRepairedDuringCurrentHold?: boolean;
  readonly fieldRepairPostHoldEmpowerTicksLeft?: number;
  readonly fieldRepairPostHoldVolleysLeft?: number;
  readonly fieldRepairPostHoldMaxVolleys?: number;
}

/**
 * Zero-GC scene adapter that reads #14 post-hold empower fields inside the `game-render` chunk,
 * early-exiting immediately with 0 draws when unset or inactive.
 */
export function drawTurretFieldRepairEmpowerCue(
  g: GraphicsLike,
  cx: number,
  cy: number,
  cardMods: FieldRepairEmpowerCardModsLike | null | undefined,
  timeMs: number,
  reducedMotion: boolean,
  clipBounds?: TurretClipBounds,
  flashIntensity = 1,
): 0 | 1 | 2 | 3 {
  if (!cardMods) {
    return 0;
  }
  const sec = cardMods.fieldRepairPostHoldEmpowerSec;
  if (sec === undefined || !(sec > 0)) {
    return 0;
  }
  return drawFieldRepairEmpowerCue(
    g,
    cx,
    cy,
    sec,
    cardMods.fieldRepairCurrentHoldRepairedHp,
    cardMods.fieldRepairRepairedDuringCurrentHold,
    cardMods.fieldRepairPostHoldEmpowerTicksLeft,
    cardMods.fieldRepairPostHoldVolleysLeft,
    cardMods.fieldRepairPostHoldMaxVolleys,
    timeMs,
    reducedMotion,
    clipBounds,
    flashIntensity,
  );
}

export const OFFSPRING_CRIT_PRIME_DARK_BACK_HEX = FIELD_REPAIR_EMPOWER_DARK_BACK_HEX;
export const OFFSPRING_CRIT_PRIME_RIM_HEX = 0xfacc15;
export const OFFSPRING_CRIT_PRIME_MAGENTA_HEX = 0xf0abfc;
export const OFFSPRING_CRIT_PRIME_CORE_HEX = FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX;
export const OFFSPRING_CRIT_SHRED_RIM_HEX = 0xd8b4fe;
export const OFFSPRING_CRIT_SHRED_HEX = FIELD_REPAIR_EMPOWER_ACTIVE_AMBER_HEX;
export const OFFSPRING_CRIT_PRIME_PULSE_HZ = FIELD_REPAIR_EMPOWER_PULSE_HZ;

function emitOffspringDiamond(
  g: GraphicsLike,
  dx: number,
  dy: number,
  rx: number,
  ry: number,
  color: number,
  alpha: number,
): void {
  setPendingFillStyle(color, alpha);
  emitTriangle(g, dx, dy - ry, dx + rx, dy, dx - rx, dy);
  emitTriangle(g, dx, dy + ry, dx - rx, dy, dx + rx, dy);
}

function hasFinitePositive(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function normalizeOffspringStacks(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.trunc(Math.min(1_000, Math.max(0, v)))
    : 0;
}

/**
 * Diegetic 2-state turret tactical cue for #19 splitter_frenzy_harvest on the left lower shoulder
 * (cx - 48 - podW, cy + 26; auto-flips to cx + 102 clear of #14 near left clip edge):
 * - State 0: neither guaranteed-crit prime nor max-stack harvest active, zero-crit gated, or clipped -> 0 draws
 * - State 1: max-stack harvest active (18x14 steady 0Hz violet rim + amber shatter diamond)
 * - State 2: guaranteed crit primed (26x14 crit-gold rim + magenta-gold diamond prism, optional
 *   flanking amber max-stack wings, 1.5 Hz breathing strictly >= Flash-OFF baseline when !reducedMotion)
 */
export function drawOffspringCritPrimeCue(
  g: GraphicsLike,
  cx: number,
  cy: number,
  critPrimed: boolean | undefined,
  harvestStacks: number | undefined,
  maxStacksPerTide: number | undefined,
  maxStacksBonus: number | boolean | undefined,
  timeMs: number,
  reducedMotion: boolean,
  clipBounds?: TurretClipBounds,
  flashIntensity = 1,
): 0 | 1 | 2 {
  const isPrimed = critPrimed === true;
  const maxS = normalizeOffspringStacks(maxStacksPerTide);
  const stacks = normalizeOffspringStacks(harvestStacks);
  const isMaxStackActive =
    (maxStacksBonus === true || hasFinitePositive(maxStacksBonus)) && maxS > 0 && stacks >= maxS;
  if (
    (!isPrimed && !isMaxStackActive) ||
    !isUsableTurretGraphics(g) ||
    (typeof g.fillRect !== 'function' && !hasFastFillTriangle(g)) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    Math.abs(cx) > FIELD_REPAIR_EMPOWER_MAX_COORD ||
    Math.abs(cy) > FIELD_REPAIR_EMPOWER_MAX_COORD
  ) {
    return 0;
  }

  let hasClip = false;
  let cMinX = 0;
  let cMaxX = 0;
  let cMinY = 0;
  let cMaxY = 0;
  if (clipBounds !== undefined) {
    if (
      clipBounds === null ||
      typeof clipBounds !== 'object' ||
      isInvalidTurretClipBounds(
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      )
    ) {
      return 0;
    }
    hasClip = true;
    cMinX = clipBounds.minX;
    cMaxX = clipBounds.maxX;
    cMinY = clipBounds.minY;
    cMaxY = clipBounds.maxY;
  }

  const podW = isPrimed ? 26.0 : 18.0;
  const podY = cy + 26.0;
  let podX = cx - 48.0 - podW;
  if (hasClip && cx >= cMinX && cx <= cMaxX && podX < cMinX + 2.0) {
    const rightClearPodX = cx + 102.0;
    const rightPodX = cx + 48.0;
    if (rightClearPodX + podW <= cMaxX - 2.0) {
      podX = rightClearPodX;
    } else if (rightPodX + podW <= cMaxX - 2.0) {
      podX = rightPodX;
    } else if (cMaxX - cMinX >= podW + 4.0) {
      podX = clamp(podX, cMinX + 2.0, cMaxX - podW - 2.0);
    } else {
      podX = (cMinX + cMaxX - podW) * 0.5;
    }
  }

  // Pass 1: obsidian dark backing strictly before all bright foregrounds (also handles full-clip 0-draw exit)
  if (
    !emitFieldRepairEmpowerRect(
      g, podX, podY, podW, 14.0, hasClip, cMinX, cMaxX, cMinY, cMaxY,
      OFFSPRING_CRIT_PRIME_DARK_BACK_HEX, 0.94, false,
    )
  ) {
    return 0;
  }

  const midX = podX + podW * 0.5;
  const midY = podY + 7.0;
  let trimColor = OFFSPRING_CRIT_SHRED_RIM_HEX;
  let trimAlpha = 0.9;
  let coreAlpha = 0.9;
  if (isPrimed) {
    const effFlash = reducedMotion ? 0 : effectiveFlash(true, flashIntensity);
    const pulse =
      effFlash > 0
        ? (0.5 +
            0.5 *
              Math.sin(sanitizeVisualTimeSec(timeMs) * OFFSPRING_CRIT_PRIME_PULSE_HZ * FIELD_REPAIR_EMPOWER_TWO_PI)) *
          effFlash
        : 0;
    trimColor = OFFSPRING_CRIT_PRIME_RIM_HEX;
    trimAlpha = 0.88 + 0.12 * pulse;
    coreAlpha = 0.9 + 0.1 * pulse;
  }

  // Pass 2: crisp 1px outer border trim (shared lazy-style rects)
  let s = emitFieldRepairEmpowerRect(g, podX, podY, podW, 1.0, hasClip, cMinX, cMaxX, cMinY, cMaxY, trimColor, trimAlpha, false);
  s = emitFieldRepairEmpowerRect(g, podX, podY + 13.0, podW, 1.0, hasClip, cMinX, cMaxX, cMinY, cMaxY, trimColor, trimAlpha, s);
  s = emitFieldRepairEmpowerRect(g, podX, podY + 1.0, 1.0, 12.0, hasClip, cMinX, cMaxX, cMinY, cMaxY, trimColor, trimAlpha, s);
  emitFieldRepairEmpowerRect(g, podX + podW - 1.0, podY + 1.0, 1.0, 12.0, hasClip, cMinX, cMaxX, cMinY, cMaxY, trimColor, trimAlpha, s);

  const prevClip = activeClipEnabled;
  const prevMinX = activeClipMinX;
  const prevMaxX = activeClipMaxX;
  const prevMinY = activeClipMinY;
  const prevMaxY = activeClipMaxY;
  const prevPending = pendingStyleActive;
  const prevColor = pendingStyleColor;
  const prevAlpha = pendingStyleAlpha;
  activeClipEnabled = hasClip;
  activeClipMinX = cMinX;
  activeClipMaxX = cMaxX;
  activeClipMinY = cMinY;
  activeClipMaxY = cMaxY;
  try {
    if (!isPrimed) {
      emitOffspringDiamond(g, midX, midY, 4.5, 4.0, OFFSPRING_CRIT_SHRED_HEX, 0.92);
      return 1;
    }
    emitOffspringDiamond(g, midX, midY, 5.0, 4.5, OFFSPRING_CRIT_PRIME_MAGENTA_HEX, trimAlpha);
    emitOffspringDiamond(g, midX, midY, 2.6, 2.4, OFFSPRING_CRIT_PRIME_CORE_HEX, coreAlpha);
    if (isMaxStackActive) {
      setPendingFillStyle(OFFSPRING_CRIT_SHRED_HEX, trimAlpha);
      emitTriangle(g, podX + 2.5, midY, podX + 6.5, midY - 3.0, podX + 6.5, midY + 3.0);
      emitTriangle(g, podX + 23.5, midY, podX + 19.5, midY - 3.0, podX + 19.5, midY + 3.0);
    }
    return 2;
  } finally {
    activeClipEnabled = prevClip;
    activeClipMinX = prevMinX;
    activeClipMaxX = prevMaxX;
    activeClipMinY = prevMinY;
    activeClipMaxY = prevMaxY;
    pendingStyleActive = prevPending;
    pendingStyleColor = prevColor;
    pendingStyleAlpha = prevAlpha;
  }
}

export interface OffspringCritPrimeExpansionModsLike {
  readonly hasCapacitorStrike?: boolean;
  readonly hasWeldDroneBay?: boolean;
  readonly weldCritChanceOverride?: number;
}

export interface OffspringCritPrimeCardModsLike extends OffspringCritPrimeExpansionModsLike {
  readonly offspringCritChancePerKill?: number;
  readonly offspringCritMultPerKill?: number;
  readonly offspringKillCritPrimed?: boolean;
  readonly offspringHarvestStacks?: number;
  readonly offspringMaxStacksPerTide?: number;
  readonly offspringMaxStacksCritArmorShredBonus?: number;
}

function isOffspringCritZeroed(
  mods: OffspringCritPrimeExpansionModsLike | null | undefined,
): boolean {
  return Boolean(
    mods &&
      typeof mods === 'object' &&
      (mods.hasCapacitorStrike === true ||
        (mods.hasWeldDroneBay === true && !hasFinitePositive(mods.weldCritChanceOverride))),
  );
}

/**
 * Zero-GC scene adapter for #19 splitter_frenzy_harvest turret crit-prime & max-stack cue.
 */
export function drawTurretOffspringCritPrimeCue(
  g: GraphicsLike,
  cx: number,
  cy: number,
  cardMods: OffspringCritPrimeCardModsLike | null | undefined,
  timeMs: number,
  reducedMotion: boolean,
  clipBounds?: TurretClipBounds,
  flashIntensity = 1,
  expansionMods?: OffspringCritPrimeExpansionModsLike | null,
): 0 | 1 | 2 {
  if (
    !cardMods ||
    typeof cardMods !== 'object' ||
    isOffspringCritZeroed(cardMods) ||
    isOffspringCritZeroed(expansionMods)
  ) {
    return 0;
  }
  const primed = cardMods.offspringKillCritPrimed === true;
  const hasMaxBonus =
    hasFinitePositive(cardMods.offspringCritChancePerKill) ||
    hasFinitePositive(cardMods.offspringCritMultPerKill) ||
    hasFinitePositive(cardMods.offspringMaxStacksCritArmorShredBonus);
  if (!primed && !hasMaxBonus) {
    return 0;
  }
  return drawOffspringCritPrimeCue(
    g,
    cx,
    cy,
    primed,
    cardMods.offspringHarvestStacks,
    cardMods.offspringMaxStacksPerTide,
    hasMaxBonus,
    timeMs,
    reducedMotion,
    clipBounds,
    flashIntensity,
  );
}
