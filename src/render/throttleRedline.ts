import { lerpHexRgbMonotonic } from './bossPresentation';
import { clamp, clamp01, resolveSafeIntensity01, sanitizeVisualTimeSec } from './config';
import type { AccessibilitySettings } from './config';
import type { HitstopKind } from './hitstop';

export type HitstopEventKind = HitstopKind;

export type ThrottleTier = 0 | 1 | 2 | 3;

export const THROTTLE_TIER_LABELS: readonly [string, string, string, string] = [
  '省热',
  '标准',
  '急射',
  '超频',
];

export const DEFAULT_REDLINE_MIN_RATIO = 0.7;
export const DEFAULT_REDLINE_MAX_RATIO = 0.9;
export const DEFAULT_REDLINE_DAMAGE_BONUS = 0.28;
export const REDLINE_PULSE_HZ = 1.75;
export const OVERDRIVE_SHIMMER_HZ = 1.4;
export const THROTTLE_SWITCH_FLASH_MS = 180;
export const REDLINE_ENTER_FLASH_MS = 280;
export const DANGER_URGENT_PULSE_HZ = 2.55;
export const TURRET_DANGER_MAX_JITTER_PX = 2.5;
export const OVERHEAT_BARREL_RETRACT_PX = 4.5;
export const BARREL_GLOW_START_RATIO = 0.45;
export const BARREL_GLOW_MAX_ALPHA = 0.68;
export const BARREL_GLOW_PULSE_HZ = REDLINE_PULSE_HZ;
export const TURRET_DARK_BG_HEX = 0x1c212b;
export const HEAT_TREND_DEADBAND_PER_SEC = 1.5;
export const HEAT_TREND_IDLE_HEAT_RATIO = 0.01;

export type HeatZoneKind = 'cool' | 'warm' | 'redline' | 'critical' | 'overheated';
export type HeatTrendKind = 'rising' | 'steady' | 'cooling';
export type HeatTrendSymbol = '▲' | '◆' | '▼' | '';

export interface ThrottleRedlineInput {
  readonly heatRatio: number;
  readonly overheated: boolean;
  readonly visualTimeMs: number;
  readonly throttleTier?: number;
  readonly throttleLabel?: string;
  readonly inRedlineZone?: boolean;
  readonly redlineMinRatio?: number;
  readonly redlineMaxRatio?: number;
  readonly redlineDamageBonus?: number;
  readonly switchFlashElapsedMs?: number;
  readonly redlineEnterElapsedMs?: number;
  readonly heatDeltaPerSec?: number;
  readonly shakeEnabled?: boolean;
  readonly shakeIntensity?: number;
}

export interface ThrottleRedlineState {
  readonly hasSimThrottle: boolean;
  readonly tier: ThrottleTier;
  readonly tierLabel: string;
  readonly heatRatio: number;
  readonly redlineMinRatio: number;
  readonly redlineMaxRatio: number;
  readonly redlineDamageBonus: number;
  readonly zone: HeatZoneKind;
  readonly inRedlineZone: boolean;
  readonly inCriticalZone: boolean;
  readonly barFillColor: number;
  readonly redlineBracketColor: number;
  readonly redlineBracketAlpha: number;
  readonly redlineGlowAlpha: number;
  readonly redlineSteadyBorderAlpha: number;
  readonly redlineBadgeText: string;
  readonly redlineBadgeColorCss: string;
  readonly turretTierColor: number;
  readonly overdriveShimmerAlpha: number;
  readonly switchFlashAlpha: number;
  readonly switchSteadyRimAlpha: number;
  readonly redlineEnterFlashAlpha: number;
  readonly redlineEnterSteadyRingAlpha: number;
  readonly redlineEnterRingScale: number;
  readonly projectileRedlineBoost: boolean;
  readonly barrelHotAuraAlpha: number;
  readonly barrelGlowColor: number;
  readonly barrelGlowAlpha: number;
  readonly inDangerZone: boolean;
  readonly dangerUrgency: number;
  readonly dangerUrgentPulseAlpha: number;
  readonly turretJitterX: number;
  readonly turretJitterY: number;
  readonly overheatBarrelRetractPx: number;
  readonly dangerBorderColor: number;
  readonly dangerBorderAlpha: number;
  readonly heatTrend: HeatTrendKind;
  readonly heatTrendSymbol: HeatTrendSymbol;
  readonly heatTrendColor: number;
  readonly heatTrendColorCss: string;
  readonly turretLedColor: number;
  readonly turretTagText: string;
  readonly turretTagColorCss: string;
}

export interface MutableThrottleRedlineState {
  hasSimThrottle: boolean;
  tier: ThrottleTier;
  tierLabel: string;
  heatRatio: number;
  redlineMinRatio: number;
  redlineMaxRatio: number;
  redlineDamageBonus: number;
  zone: HeatZoneKind;
  inRedlineZone: boolean;
  inCriticalZone: boolean;
  barFillColor: number;
  redlineBracketColor: number;
  redlineBracketAlpha: number;
  redlineGlowAlpha: number;
  redlineSteadyBorderAlpha: number;
  redlineBadgeText: string;
  redlineBadgeColorCss: string;
  turretTierColor: number;
  overdriveShimmerAlpha: number;
  switchFlashAlpha: number;
  switchSteadyRimAlpha: number;
  redlineEnterFlashAlpha: number;
  redlineEnterSteadyRingAlpha: number;
  redlineEnterRingScale: number;
  projectileRedlineBoost: boolean;
  barrelHotAuraAlpha: number;
  barrelGlowColor: number;
  barrelGlowAlpha: number;
  inDangerZone: boolean;
  dangerUrgency: number;
  dangerUrgentPulseAlpha: number;
  turretJitterX: number;
  turretJitterY: number;
  overheatBarrelRetractPx: number;
  dangerBorderColor: number;
  dangerBorderAlpha: number;
  heatTrend: HeatTrendKind;
  heatTrendSymbol: HeatTrendSymbol;
  heatTrendColor: number;
  heatTrendColorCss: string;
  turretLedColor: number;
  turretTagText: string;
  turretTagColorCss: string;
}

export type ThrottleRedlineRenderState = ThrottleRedlineState;
export type MutableThrottleRedlineRenderState = MutableThrottleRedlineState;

export interface ThrottleButtonRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface ThrottleControlsLayout {
  readonly down: ThrottleButtonRect;
  readonly badge: ThrottleButtonRect;
  readonly up: ThrottleButtonRect;
}

export const DEFAULT_THROTTLE_CONTROLS_LAYOUT: ThrottleControlsLayout = {
  down: { x: 250, y: 917, w: 38, h: 32 },
  badge: { x: 290, y: 917, w: 42, h: 32 },
  up: { x: 334, y: 917, w: 38, h: 32 },
};

export interface OptionalSimThrottleFields {
  readonly throttleTier?: ThrottleTier;
  readonly throttleLabel?: string;
  readonly inRedlineZone?: boolean;
  readonly redlineMinRatio?: number;
  readonly redlineMaxRatio?: number;
  readonly redlineDamageBonus?: number;
}

export interface MutableOptionalSimThrottleFields {
  throttleTier?: ThrottleTier;
  throttleLabel?: string;
  inRedlineZone?: boolean;
  redlineMinRatio?: number;
  redlineMaxRatio?: number;
  redlineDamageBonus?: number;
}

export const HORDE_HITSTOP_DENSE_THRESHOLD = 16;
export const HORDE_MULTIKILL_THRESHOLD = 3;
export const HORDE_ELITE_RADIUS_PX = 20;
export const HORDE_ELITE_HARDNESS = 0.45;

export interface HordeKillHitstopInput {
  readonly activeAsherCount: number;
  readonly isBoss: boolean;
  readonly isCrit: boolean;
  readonly radius: number;
  readonly kind: string;
  readonly sameTickKillCount: number;
}

export interface HordeHitHitstopInput {
  readonly activeAsherCount: number;
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly hardness: number;
}

const TWO_PI = Math.PI * 2;
const WARM_HEAT_THRESHOLD = 0.45;

const BAR_COLOR_COOL = 0x38bdf8;
const BAR_COLOR_WARM = 0xf2a649;
const BAR_COLOR_REDLINE = 0xfbbf24;
const BAR_COLOR_CRITICAL = 0xf87171;
const BAR_COLOR_OVERHEATED = 0xef4444;

const BRACKET_COLOR_ACTIVE_FLASH = 0xfbbf24;
const BRACKET_COLOR_ACTIVE_STEADY = 0xd99226;
const BRACKET_COLOR_INACTIVE = 0x9fb0c2;

const BADGE_COLOR_REDLINE_CSS = '#fcd34d';
const BADGE_COLOR_CRITICAL_CSS = '#fca5a5';
const BADGE_COLOR_INACTIVE_CSS = '#9fb0c2';

const REDLINE_GLOW_BASE_ALPHA = 0.18;
const REDLINE_GLOW_SWING_ALPHA = 0.34;
const REDLINE_GLOW_MAX_ALPHA = 0.52;
const REDLINE_STEADY_BORDER_ALPHA = 0.88;

const OVERDRIVE_SHIMMER_BASE_ALPHA = 0.1;
const OVERDRIVE_SHIMMER_SWING_ALPHA = 0.2;
const OVERDRIVE_SHIMMER_MAX_ALPHA = 0.3;

const SWITCH_FLASH_MAX_ALPHA = 0.65;
const SWITCH_STEADY_RIM_ALPHA = 0.85;

const REDLINE_ENTER_FLASH_MAX_ALPHA = 0.85;
const REDLINE_ENTER_STEADY_RING_ALPHA = 0.78;
const REDLINE_ENTER_RING_START_SCALE = 1.0;
const REDLINE_ENTER_RING_SCALE_SPAN = 0.85;

const BARREL_HOT_AURA_REDLINE_STEADY_ALPHA = 0.22;
const BARREL_HOT_AURA_REDLINE_FLASH_BOOST = 0.02;
const BARREL_HOT_AURA_REDLINE_PULSE_SWING = 0.14;
const BARREL_HOT_AURA_REDLINE_MAX_ALPHA = 0.38;
const BARREL_HOT_AURA_DANGER_STEADY_ALPHA = 0.28;
const BARREL_HOT_AURA_DANGER_FLASH_BOOST = 0.06;
const BARREL_HOT_AURA_DANGER_PULSE_SWING = 0.18;
const BARREL_HOT_AURA_DANGER_MAX_ALPHA = 0.52;
const BARREL_HOT_AURA_OVERHEAT_ALPHA = 0.2;

const DANGER_URGENT_STEADY_ALPHA = 0.74;
const DANGER_URGENT_FLASH_BOOST = 0.06;
const DANGER_URGENT_PULSE_SWING_ALPHA = 0.15;
const DANGER_URGENT_PULSE_MAX_ALPHA = 0.95;

const TURRET_JITTER_BASE_AMP_PX = 1.1;
const TURRET_JITTER_URGENCY_SPAN_PX = 1.4;
// Strictly below 60 FPS Nyquist (30 Hz) to eliminate frame-to-frame sign-flip aliasing flicker
const TURRET_JITTER_X_FREQ_A_HZ = 11;
const TURRET_JITTER_X_FREQ_B_HZ = 17;
const TURRET_JITTER_Y_FREQ_A_HZ = 13;
const TURRET_JITTER_Y_FREQ_B_HZ = 19;

// Peripheral turret barrel thermal glow & imminent-overheat collar palette.
// Every flash & steady tone meets blended WCAG 1.4.11 >= 3.0:1 over BOTH the dark turret body (0x1c212b)
// and the recessed 0x11151d thermal vent slot across warm, redline, danger, and overheat with strict
// channel-wise non-decreasing ramps (dR >= 0, dG >= 0, dB >= 0) so float & 8-bit blended luminance stay
// monotonic across all 101 flash steps (0%..100%).
const BARREL_GLOW_COLOR_WARM_FLASH = 0xf59e2f;
const BARREL_GLOW_COLOR_WARM_STEADY = 0xd99226;
const BARREL_GLOW_COLOR_REDLINE_FLASH = 0xff7c48;
const BARREL_GLOW_COLOR_REDLINE_STEADY = 0xfc7c48;
const BARREL_GLOW_COLOR_DANGER_FLASH = 0xfb923c;
const BARREL_GLOW_COLOR_DANGER_STEADY = 0xf58c3c;
const BARREL_GLOW_COLOR_OVERHEAT_FLASH = 0xff8484;
const BARREL_GLOW_COLOR_OVERHEAT_STEADY = 0xf27a7a;

const BARREL_GLOW_WARM_START_STEADY_ALPHA = 0.585;
const BARREL_GLOW_WARM_END_STEADY_ALPHA = 0.591;
const BARREL_GLOW_REDLINE_START_STEADY_ALPHA = 0.592;
const BARREL_GLOW_REDLINE_END_STEADY_ALPHA = 0.6;
const BARREL_GLOW_DANGER_START_STEADY_ALPHA = 0.602;
const BARREL_GLOW_DANGER_END_STEADY_ALPHA = 0.606;
const BARREL_GLOW_OVERHEAT_STEADY_BASE = 0.608;
const BARREL_GLOW_OVERHEAT_STEADY_SPAN = 0.007;
const BARREL_GLOW_FLASH_BOOST_RATIO = 0.065;
const BARREL_GLOW_PULSE_REDLINE_SWING = 0.024;
const BARREL_GLOW_PULSE_DANGER_SWING = 0.028;
const BARREL_GLOW_PULSE_OVERHEAT_SWING = 0.036;

const DANGER_BORDER_COLOR_FLASH = 0xfb923c;
const DANGER_BORDER_COLOR_STEADY = 0xe66a2e;
const DANGER_BORDER_OVERHEAT_COLOR_FLASH = 0xf87171;
const DANGER_BORDER_OVERHEAT_COLOR_STEADY = 0xe05d52;

const DANGER_BORDER_STEADY_ALPHA = 0.8;
const DANGER_BORDER_FLASH_BOOST = 0.08;
const DANGER_BORDER_PULSE_SWING = 0.08;
const DANGER_BORDER_OVERHEAT_STEADY_ALPHA = 0.84;
const DANGER_BORDER_OVERHEAT_FLASH_BOOST = 0.06;
const DANGER_BORDER_OVERHEAT_PULSE_SWING = 0.08;
const DANGER_BORDER_MAX_ALPHA = 0.98;

const TURRET_TIER_COLORS: readonly [number, number, number, number] = [
  0x7dd3fc,
  0xe2e8f0,
  0xfbbf24,
  0xf97316,
];

// Heat trend indicator palette (WCAG 1.4.3 >= 4.5:1 over #0d1015 bottom HUD & #181c23 turret bunker).
const HEAT_TREND_COLOR_RISING = 0xfb923c;
const HEAT_TREND_COLOR_RISING_CSS = '#fb923c';
const HEAT_TREND_COLOR_RISING_DANGER = 0xf87171;
const HEAT_TREND_COLOR_RISING_DANGER_CSS = '#f87171';
const HEAT_TREND_COLOR_STEADY_REDLINE = 0xfde047;
const HEAT_TREND_COLOR_STEADY_REDLINE_CSS = '#fde047';
const HEAT_TREND_COLOR_STEADY_OTHER = 0xcbd5e1;
const HEAT_TREND_COLOR_STEADY_OTHER_CSS = '#cbd5e1';
const HEAT_TREND_COLOR_COOLING = 0x7dd3fc;
const HEAT_TREND_COLOR_COOLING_CSS = '#7dd3fc';

// Turret cap thermal LED palette (WCAG 1.4.11 >= 3.0:1 over dark LED bezel #0f172a & turret #1c212b;
// flash vs steady pairs enforce strict luminance monotonicity lum(0%) <= lum(50%) <= lum(100%)).
const TURRET_LED_COLOR_COOL = 0x38bdf8;
const TURRET_LED_COLOR_WARM = 0xf59e0b;
const TURRET_LED_COLOR_REDLINE_FLASH = 0xfde047;
const TURRET_LED_COLOR_REDLINE_STEADY = 0xfbbf24;
const TURRET_LED_COLOR_DANGER_FLASH = 0xfb923c;
const TURRET_LED_COLOR_DANGER_STEADY = 0xe66a2e;
const TURRET_LED_COLOR_OVERHEAT_FLASH = 0xf87171;
const TURRET_LED_COLOR_OVERHEAT_STEADY = 0xe05d52;

// Turret-adjacent compact tier pill CSS colors (WCAG 1.4.3 >= 4.5:1 over #0d1015 & #181c23).
const TURRET_TAG_COLORS_CSS: readonly [string, string, string, string] = [
  '#7dd3fc',
  '#e2e8f0',
  '#fde047',
  '#fb923c',
];

type TurretTagRow = readonly [string, string, string, string];

// Static pre-built lookup table TURRET_TAG_CACHE[tier][trendIdx] -> zero per-frame string allocation.
// trendIdx: 0 = idle cold (''), 1 = rising ('▲'), 2 = steady ('◆'), 3 = cooling ('▼').
const TURRET_TAG_CACHE: readonly [TurretTagRow, TurretTagRow, TurretTagRow, TurretTagRow] = [
  [
    THROTTLE_TIER_LABELS[0],
    `${THROTTLE_TIER_LABELS[0]} ▲`,
    `${THROTTLE_TIER_LABELS[0]} ◆`,
    `${THROTTLE_TIER_LABELS[0]} ▼`,
  ],
  [
    THROTTLE_TIER_LABELS[1],
    `${THROTTLE_TIER_LABELS[1]} ▲`,
    `${THROTTLE_TIER_LABELS[1]} ◆`,
    `${THROTTLE_TIER_LABELS[1]} ▼`,
  ],
  [
    THROTTLE_TIER_LABELS[2],
    `${THROTTLE_TIER_LABELS[2]} ▲`,
    `${THROTTLE_TIER_LABELS[2]} ◆`,
    `${THROTTLE_TIER_LABELS[2]} ▼`,
  ],
  [
    THROTTLE_TIER_LABELS[3],
    `${THROTTLE_TIER_LABELS[3]} ▲`,
    `${THROTTLE_TIER_LABELS[3]} ◆`,
    `${THROTTLE_TIER_LABELS[3]} ▼`,
  ],
];

const MAX_REDLINE_DAMAGE_BONUS = 100;

const REDLINE_BADGE_CACHE: readonly string[] = Array.from(
  { length: 201 },
  (_, pct) => `红线 +${pct}%`,
);

function formatRedlineBonusBadge(bonusRatio: number): string {
  const safeRatio =
    Number.isFinite(bonusRatio) && bonusRatio > 0
      ? Math.min(MAX_REDLINE_DAMAGE_BONUS, bonusRatio)
      : 0;
  const pct = Math.round(safeRatio * 100);
  if (!Number.isFinite(pct) || pct <= 0) {
    return REDLINE_BADGE_CACHE[0]!;
  }
  return pct < REDLINE_BADGE_CACHE.length ? REDLINE_BADGE_CACHE[pct]! : `红线 +${pct}%`;
}

function sanitizeFinite(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function lerpHexColor(steadyHex: number, flashHex: number, t: number): number {
  if (t <= 0) {
    return steadyHex;
  }
  if (t >= 1) {
    return flashHex;
  }
  const sr = (steadyHex >>> 16) & 0xff;
  const sg = (steadyHex >>> 8) & 0xff;
  const sb = steadyHex & 0xff;
  const fr = (flashHex >>> 16) & 0xff;
  const fg = (flashHex >>> 8) & 0xff;
  const fb = flashHex & 0xff;
  const r = Math.round(sr + (fr - sr) * t) & 0xff;
  const g = Math.round(sg + (fg - sg) * t) & 0xff;
  const b = Math.round(sb + (fb - sb) * t) & 0xff;
  return (r << 16) | (g << 8) | b;
}

function toThrottleTier(value: number): ThrottleTier {
  const rounded = Math.round(clamp(value, 0, 3));
  if (rounded <= 0) {
    return 0;
  }
  if (rounded === 1) {
    return 1;
  }
  if (rounded === 2) {
    return 2;
  }
  return 3;
}

function resolveBarFillColor(zone: HeatZoneKind): number {
  switch (zone) {
    case 'overheated':
      return BAR_COLOR_OVERHEATED;
    case 'critical':
      return BAR_COLOR_CRITICAL;
    case 'redline':
      return BAR_COLOR_REDLINE;
    case 'warm':
      return BAR_COLOR_WARM;
    case 'cool':
      return BAR_COLOR_COOL;
  }
}

export function createThrottleRedlineScratch(): MutableThrottleRedlineState {
  return {
    hasSimThrottle: false,
    tier: 1,
    tierLabel: THROTTLE_TIER_LABELS[1],
    heatRatio: 0,
    redlineMinRatio: DEFAULT_REDLINE_MIN_RATIO,
    redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
    redlineDamageBonus: DEFAULT_REDLINE_DAMAGE_BONUS,
    zone: 'cool',
    inRedlineZone: false,
    inCriticalZone: false,
    barFillColor: BAR_COLOR_COOL,
    redlineBracketColor: BRACKET_COLOR_INACTIVE,
    redlineBracketAlpha: 0.78,
    redlineGlowAlpha: 0,
    redlineSteadyBorderAlpha: 0,
    redlineBadgeText: '',
    redlineBadgeColorCss: BADGE_COLOR_INACTIVE_CSS,
    turretTierColor: TURRET_TIER_COLORS[1],
    overdriveShimmerAlpha: 0,
    switchFlashAlpha: 0,
    switchSteadyRimAlpha: 0,
    redlineEnterFlashAlpha: 0,
    redlineEnterSteadyRingAlpha: 0,
    redlineEnterRingScale: 0,
    projectileRedlineBoost: false,
    barrelHotAuraAlpha: 0,
    barrelGlowColor: BARREL_GLOW_COLOR_WARM_FLASH,
    barrelGlowAlpha: 0,
    inDangerZone: false,
    dangerUrgency: 0,
    dangerUrgentPulseAlpha: 0,
    turretJitterX: 0,
    turretJitterY: 0,
    overheatBarrelRetractPx: 0,
    dangerBorderColor: DANGER_BORDER_COLOR_FLASH,
    dangerBorderAlpha: 0,
    heatTrend: 'steady',
    heatTrendSymbol: '',
    heatTrendColor: HEAT_TREND_COLOR_STEADY_OTHER,
    heatTrendColorCss: HEAT_TREND_COLOR_STEADY_OTHER_CSS,
    turretLedColor: TURRET_LED_COLOR_COOL,
    turretTagText: '',
    turretTagColorCss: TURRET_TAG_COLORS_CSS[1],
  };
}

function resetThrottleRedlineScratch(
  state: MutableThrottleRedlineState,
): MutableThrottleRedlineState {
  state.hasSimThrottle = false;
  state.tier = 1;
  state.tierLabel = THROTTLE_TIER_LABELS[1];
  state.heatRatio = 0;
  state.redlineMinRatio = DEFAULT_REDLINE_MIN_RATIO;
  state.redlineMaxRatio = DEFAULT_REDLINE_MAX_RATIO;
  state.redlineDamageBonus = DEFAULT_REDLINE_DAMAGE_BONUS;
  state.zone = 'cool';
  state.inRedlineZone = false;
  state.inCriticalZone = false;
  state.barFillColor = BAR_COLOR_COOL;
  state.redlineBracketColor = BRACKET_COLOR_INACTIVE;
  state.redlineBracketAlpha = 0.78;
  state.redlineGlowAlpha = 0;
  state.redlineSteadyBorderAlpha = 0;
  state.redlineBadgeText = '';
  state.redlineBadgeColorCss = BADGE_COLOR_INACTIVE_CSS;
  state.turretTierColor = TURRET_TIER_COLORS[1];
  state.overdriveShimmerAlpha = 0;
  state.switchFlashAlpha = 0;
  state.switchSteadyRimAlpha = 0;
  state.redlineEnterFlashAlpha = 0;
  state.redlineEnterSteadyRingAlpha = 0;
  state.redlineEnterRingScale = 0;
  state.projectileRedlineBoost = false;
  state.barrelHotAuraAlpha = 0;
  state.barrelGlowColor = BARREL_GLOW_COLOR_WARM_FLASH;
  state.barrelGlowAlpha = 0;
  state.inDangerZone = false;
  state.dangerUrgency = 0;
  state.dangerUrgentPulseAlpha = 0;
  state.turretJitterX = 0;
  state.turretJitterY = 0;
  state.overheatBarrelRetractPx = 0;
  state.dangerBorderColor = DANGER_BORDER_COLOR_FLASH;
  state.dangerBorderAlpha = 0;
  state.heatTrend = 'steady';
  state.heatTrendSymbol = '';
  state.heatTrendColor = HEAT_TREND_COLOR_STEADY_OTHER;
  state.heatTrendColorCss = HEAT_TREND_COLOR_STEADY_OTHER_CSS;
  state.turretLedColor = TURRET_LED_COLOR_COOL;
  state.turretTagText = '';
  state.turretTagColorCss = TURRET_TAG_COLORS_CSS[1];
  return state;
}

export type ThrottleRedlineAccessibility = Pick<
  AccessibilitySettings,
  'flashEnabled' | 'flashIntensity'
> & {
  readonly reducedMotion?: boolean;
};

export function resolveThrottleRedlineState(
  input: ThrottleRedlineInput,
  accessibility: ThrottleRedlineAccessibility,
  out?: MutableThrottleRedlineState,
): ThrottleRedlineState {
  const state = out ?? createThrottleRedlineScratch();
  if (input == null || typeof input !== 'object') {
    return resetThrottleRedlineScratch(state);
  }

  const hasSimThrottle =
    input.throttleTier !== undefined && Number.isFinite(input.throttleTier);
  const tier: ThrottleTier = hasSimThrottle
    ? toThrottleTier(input.throttleTier ?? 1)
    : 1;

  const trimmedLabel =
    typeof input.throttleLabel === 'string' ? input.throttleLabel.trim() : '';
  const tierLabel = trimmedLabel.length > 0 ? trimmedLabel : THROTTLE_TIER_LABELS[tier];

  const heatRatio = typeof input.heatRatio === 'number' ? clamp01(input.heatRatio) : 0;
  const overheated = input.overheated === true;

  const rawMin = clamp01(sanitizeFinite(input.redlineMinRatio, DEFAULT_REDLINE_MIN_RATIO));
  const rawMax = clamp01(sanitizeFinite(input.redlineMaxRatio, DEFAULT_REDLINE_MAX_RATIO));
  const redlineMinRatio = Math.min(rawMin, rawMax);
  const redlineMaxRatio = Math.max(rawMin, rawMax);

  const redlineDamageBonus = clamp(
    sanitizeFinite(input.redlineDamageBonus, DEFAULT_REDLINE_DAMAGE_BONUS),
    0,
    MAX_REDLINE_DAMAGE_BONUS,
  );

  const inRedlineZone = overheated
    ? false
    : typeof input.inRedlineZone === 'boolean'
      ? input.inRedlineZone
      : heatRatio >= redlineMinRatio && heatRatio <= redlineMaxRatio;
  const dangerThreshold = Math.max(redlineMaxRatio, DEFAULT_REDLINE_MAX_RATIO);
  const inCriticalZone = !overheated && !inRedlineZone && heatRatio > dangerThreshold;
  const inDangerZone = !overheated && heatRatio >= dangerThreshold;

  let zone: HeatZoneKind;
  if (overheated) {
    zone = 'overheated';
  } else if (inCriticalZone) {
    zone = 'critical';
  } else if (inRedlineZone) {
    zone = 'redline';
  } else if (heatRatio >= WARM_HEAT_THRESHOLD) {
    zone = 'warm';
  } else {
    zone = 'cool';
  }

  const hasA11yObj = accessibility != null && typeof accessibility === 'object';
  const reducedMotion = hasA11yObj && accessibility.reducedMotion === true;
  const flashEnabled = hasA11yObj && accessibility.flashEnabled === true;
  const rawFlashIntensity = hasA11yObj ? accessibility.flashIntensity : 0;
  // Note: `main` R76 contract (`tests/audit-r76-throttle-redline-smooth.test.ts:729-741`) explicitly
  // specifies `flashIntensity: undefined | NaN -> 1` when `flashEnabled` is true, while `±Infinity` /
  // `1e308` / `MAX_VALUE` / `<= 0` / `null` fail closed to `0` via `resolveSafeIntensity01`.
  const flashIntensity = !hasA11yObj
    ? 0
    : rawFlashIntensity === undefined || Number.isNaN(rawFlashIntensity)
      ? flashEnabled
        ? 1
        : 0
      : resolveSafeIntensity01(flashEnabled, rawFlashIntensity);
  const flashVisible = flashIntensity > 0;
  const effFlash = flashVisible ? flashIntensity : 0;
  const timeSec = sanitizeVisualTimeSec(input.visualTimeMs);

  const barFillColor = resolveBarFillColor(zone);

  let redlineBracketColor: number;
  let redlineBracketAlpha: number;
  if (inRedlineZone) {
    redlineBracketColor = lerpHexRgbMonotonic(
      BRACKET_COLOR_ACTIVE_STEADY,
      BRACKET_COLOR_ACTIVE_FLASH,
      effFlash,
    );
    redlineBracketAlpha = 0.96;
  } else if (inCriticalZone) {
    redlineBracketColor = BRACKET_COLOR_INACTIVE;
    redlineBracketAlpha = 0.85;
  } else {
    redlineBracketColor = BRACKET_COLOR_INACTIVE;
    redlineBracketAlpha = 0.78;
  }

  const redlinePulse =
    !reducedMotion && flashVisible && (inRedlineZone || inDangerZone || overheated)
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * REDLINE_PULSE_HZ)
      : 0;

  let redlineGlowAlpha = 0;
  if (inRedlineZone && flashVisible) {
    redlineGlowAlpha = clamp(
      (REDLINE_GLOW_BASE_ALPHA + REDLINE_GLOW_SWING_ALPHA * redlinePulse) * effFlash,
      0,
      REDLINE_GLOW_MAX_ALPHA,
    );
  }

  // Steady baseline border stays active across 0%..100% while redlineGlowAlpha layers on top as a
  // monotonic flash increment so combined coverage 1 - (1 - steady)*(1 - glow) never inverts 0% > 100%.
  const redlineSteadyBorderAlpha = inRedlineZone ? REDLINE_STEADY_BORDER_ALPHA : 0;

  let redlineBadgeText = '';
  let redlineBadgeColorCss = BADGE_COLOR_INACTIVE_CSS;
  if (hasSimThrottle && inRedlineZone) {
    redlineBadgeText = formatRedlineBonusBadge(redlineDamageBonus);
    redlineBadgeColorCss = BADGE_COLOR_REDLINE_CSS;
  } else if (hasSimThrottle && inCriticalZone) {
    redlineBadgeText = '临界';
    redlineBadgeColorCss = BADGE_COLOR_CRITICAL_CSS;
  }

  const turretTierColor = TURRET_TIER_COLORS[tier];

  let overdriveShimmerAlpha = 0;
  if (hasSimThrottle && tier === 3 && !overheated && flashVisible) {
    const shimmerPulse = reducedMotion
      ? 0
      : 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * OVERDRIVE_SHIMMER_HZ);
    overdriveShimmerAlpha = clamp(
      (OVERDRIVE_SHIMMER_BASE_ALPHA + OVERDRIVE_SHIMMER_SWING_ALPHA * shimmerPulse) * effFlash,
      0,
      OVERDRIVE_SHIMMER_MAX_ALPHA * effFlash,
    );
  }

  let switchFlashAlpha = 0;
  let switchSteadyRimAlpha = 0;
  const switchElapsed = input.switchFlashElapsedMs;
  if (
    switchElapsed !== undefined &&
    Number.isFinite(switchElapsed) &&
    switchElapsed >= 0 &&
    switchElapsed < THROTTLE_SWITCH_FLASH_MS
  ) {
    if (effFlash > 0) {
      const linearDecay = 1 - switchElapsed / THROTTLE_SWITCH_FLASH_MS;
      switchFlashAlpha = clamp(
        SWITCH_FLASH_MAX_ALPHA * linearDecay * effFlash,
        0,
        SWITCH_FLASH_MAX_ALPHA,
      );
    }
    switchSteadyRimAlpha = SWITCH_STEADY_RIM_ALPHA;
  }

  let redlineEnterFlashAlpha = 0;
  let redlineEnterSteadyRingAlpha = 0;
  let redlineEnterRingScale = 0;
  const redlineEnterElapsed = input.redlineEnterElapsedMs;
  if (
    redlineEnterElapsed !== undefined &&
    Number.isFinite(redlineEnterElapsed) &&
    redlineEnterElapsed >= 0 &&
    redlineEnterElapsed < REDLINE_ENTER_FLASH_MS
  ) {
    const enterProgress = redlineEnterElapsed / REDLINE_ENTER_FLASH_MS;
    const invProgress = 1 - enterProgress;
    const easeOutQuad = 1 - invProgress * invProgress;
    redlineEnterRingScale = reducedMotion
      ? REDLINE_ENTER_RING_START_SCALE
      : REDLINE_ENTER_RING_START_SCALE + REDLINE_ENTER_RING_SCALE_SPAN * easeOutQuad;
    if (effFlash > 0) {
      redlineEnterFlashAlpha = clamp(
        REDLINE_ENTER_FLASH_MAX_ALPHA * invProgress * invProgress * effFlash,
        0,
        REDLINE_ENTER_FLASH_MAX_ALPHA,
      );
    }
    redlineEnterSteadyRingAlpha = REDLINE_ENTER_STEADY_RING_ALPHA;
  }

  const projectileRedlineBoost = inRedlineZone && !overheated;

  const dangerUrgency =
    inDangerZone && !overheated
      ? clamp01((heatRatio - dangerThreshold) / Math.max(0.01, 1 - dangerThreshold))
      : 0;

  const dangerUrgentPulse =
    !reducedMotion && flashVisible && inDangerZone && !overheated
      ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * DANGER_URGENT_PULSE_HZ)
      : 0;

  let dangerUrgentPulseAlpha = 0;
  if (inDangerZone && !overheated) {
    dangerUrgentPulseAlpha = flashVisible
      ? clamp(
          DANGER_URGENT_STEADY_ALPHA +
            (DANGER_URGENT_FLASH_BOOST + DANGER_URGENT_PULSE_SWING_ALPHA * dangerUrgentPulse) *
              flashIntensity,
          0,
          DANGER_URGENT_PULSE_MAX_ALPHA,
        )
      : DANGER_URGENT_STEADY_ALPHA;
  }

  let barrelHotAuraAlpha = 0;
  if (overheated) {
    barrelHotAuraAlpha = BARREL_HOT_AURA_OVERHEAT_ALPHA;
  } else if (inDangerZone) {
    barrelHotAuraAlpha = flashVisible
      ? clamp(
          BARREL_HOT_AURA_DANGER_STEADY_ALPHA +
            (BARREL_HOT_AURA_DANGER_FLASH_BOOST +
              BARREL_HOT_AURA_DANGER_PULSE_SWING * dangerUrgentPulse) *
              flashIntensity,
          0,
          BARREL_HOT_AURA_DANGER_MAX_ALPHA,
        )
      : BARREL_HOT_AURA_DANGER_STEADY_ALPHA;
  } else if (inRedlineZone) {
    barrelHotAuraAlpha = flashVisible
      ? clamp(
          BARREL_HOT_AURA_REDLINE_STEADY_ALPHA +
            (BARREL_HOT_AURA_REDLINE_FLASH_BOOST +
              BARREL_HOT_AURA_REDLINE_PULSE_SWING * redlinePulse) *
              flashIntensity,
          0,
          BARREL_HOT_AURA_REDLINE_MAX_ALPHA,
        )
      : BARREL_HOT_AURA_REDLINE_STEADY_ALPHA;
  }

  const shakeEnabled = input.shakeEnabled !== undefined ? input.shakeEnabled === true : true;
  const rawShakeIntensity = input.shakeIntensity;
  const shakeIntensity =
    rawShakeIntensity === undefined
      ? resolveSafeIntensity01(shakeEnabled, 1)
      : resolveSafeIntensity01(shakeEnabled, rawShakeIntensity);
  let turretJitterX = 0;
  let turretJitterY = 0;
  if (!reducedMotion && inDangerZone && !overheated && shakeEnabled && shakeIntensity > 0) {
    const jitterAmp = Math.min(
      TURRET_DANGER_MAX_JITTER_PX,
      (TURRET_JITTER_BASE_AMP_PX + TURRET_JITTER_URGENCY_SPAN_PX * dangerUrgency) * shakeIntensity,
    );
    const rawX =
      0.65 * Math.sin(timeSec * TWO_PI * TURRET_JITTER_X_FREQ_A_HZ) +
      0.35 * Math.cos(timeSec * TWO_PI * TURRET_JITTER_X_FREQ_B_HZ);
    const rawY =
      0.65 * Math.cos(timeSec * TWO_PI * TURRET_JITTER_Y_FREQ_A_HZ) +
      0.35 * Math.sin(timeSec * TWO_PI * TURRET_JITTER_Y_FREQ_B_HZ);
    const mag = Math.hypot(rawX, rawY);
    const norm = mag > 1 ? 1 / mag : 1;
    turretJitterX = rawX * norm * jitterAmp || 0;
    turretJitterY = rawY * norm * jitterAmp || 0;
  }

  const overheatBarrelRetractPx = overheated ? OVERHEAT_BARREL_RETRACT_PX : 0;

  let barrelGlowColor: number;
  if (overheated) {
    barrelGlowColor = lerpHexColor(
      BARREL_GLOW_COLOR_OVERHEAT_STEADY,
      BARREL_GLOW_COLOR_OVERHEAT_FLASH,
      effFlash,
    );
  } else if (inDangerZone) {
    barrelGlowColor = lerpHexColor(
      BARREL_GLOW_COLOR_DANGER_STEADY,
      BARREL_GLOW_COLOR_DANGER_FLASH,
      effFlash,
    );
  } else if (inRedlineZone) {
    barrelGlowColor = lerpHexColor(
      BARREL_GLOW_COLOR_REDLINE_STEADY,
      BARREL_GLOW_COLOR_REDLINE_FLASH,
      effFlash,
    );
  } else {
    barrelGlowColor = lerpHexColor(
      BARREL_GLOW_COLOR_WARM_STEADY,
      BARREL_GLOW_COLOR_WARM_FLASH,
      effFlash,
    );
  }

  let barrelGlowAlpha = 0;
  if (overheated || heatRatio >= BARREL_GLOW_START_RATIO) {
    let steadyGlowAlpha: number;
    if (overheated) {
      steadyGlowAlpha =
        BARREL_GLOW_OVERHEAT_STEADY_BASE + heatRatio * BARREL_GLOW_OVERHEAT_STEADY_SPAN;
    } else if (heatRatio >= dangerThreshold) {
      const dangerT = clamp01((heatRatio - dangerThreshold) / Math.max(0.01, 1 - dangerThreshold));
      steadyGlowAlpha =
        BARREL_GLOW_DANGER_START_STEADY_ALPHA +
        dangerT * (BARREL_GLOW_DANGER_END_STEADY_ALPHA - BARREL_GLOW_DANGER_START_STEADY_ALPHA);
    } else if (heatRatio >= redlineMinRatio) {
      const rlT = clamp01(
        (heatRatio - redlineMinRatio) / Math.max(0.01, redlineMaxRatio - redlineMinRatio),
      );
      steadyGlowAlpha =
        BARREL_GLOW_REDLINE_START_STEADY_ALPHA +
        rlT * (BARREL_GLOW_REDLINE_END_STEADY_ALPHA - BARREL_GLOW_REDLINE_START_STEADY_ALPHA);
    } else {
      const warmT = clamp01(
        (heatRatio - BARREL_GLOW_START_RATIO) /
          Math.max(0.01, redlineMinRatio - BARREL_GLOW_START_RATIO),
      );
      steadyGlowAlpha =
        BARREL_GLOW_WARM_START_STEADY_ALPHA +
        warmT * (BARREL_GLOW_WARM_END_STEADY_ALPHA - BARREL_GLOW_WARM_START_STEADY_ALPHA);
    }
    if (flashVisible) {
      let pulseSwing = 0;
      if (overheated) {
        pulseSwing = BARREL_GLOW_PULSE_OVERHEAT_SWING;
      } else if (inDangerZone) {
        pulseSwing = BARREL_GLOW_PULSE_DANGER_SWING;
      } else if (inRedlineZone) {
        pulseSwing = BARREL_GLOW_PULSE_REDLINE_SWING;
      }
      barrelGlowAlpha = clamp(
        steadyGlowAlpha * (1 + BARREL_GLOW_FLASH_BOOST_RATIO * flashIntensity) +
          pulseSwing * redlinePulse * flashIntensity,
        0,
        BARREL_GLOW_MAX_ALPHA,
      );
    } else {
      barrelGlowAlpha = steadyGlowAlpha;
    }
  }

  let dangerBorderColor = lerpHexColor(
    DANGER_BORDER_COLOR_STEADY,
    DANGER_BORDER_COLOR_FLASH,
    effFlash,
  );
  let dangerBorderAlpha = 0;
  if (overheated) {
    dangerBorderColor = lerpHexColor(
      DANGER_BORDER_OVERHEAT_COLOR_STEADY,
      DANGER_BORDER_OVERHEAT_COLOR_FLASH,
      effFlash,
    );
    dangerBorderAlpha = flashVisible
      ? clamp(
          DANGER_BORDER_OVERHEAT_STEADY_ALPHA +
            (DANGER_BORDER_OVERHEAT_FLASH_BOOST +
              DANGER_BORDER_OVERHEAT_PULSE_SWING * redlinePulse) *
              flashIntensity,
          0,
          DANGER_BORDER_MAX_ALPHA,
        )
      : DANGER_BORDER_OVERHEAT_STEADY_ALPHA;
  } else if (inDangerZone) {
    dangerBorderAlpha = flashVisible
      ? clamp(
          DANGER_BORDER_STEADY_ALPHA +
            (DANGER_BORDER_FLASH_BOOST + DANGER_BORDER_PULSE_SWING * redlinePulse) *
              flashIntensity,
          0,
          DANGER_BORDER_MAX_ALPHA,
        )
      : DANGER_BORDER_STEADY_ALPHA;
  }

  const heatDeltaPerSec = sanitizeFinite(input.heatDeltaPerSec, 0);
  let heatTrend: HeatTrendKind;
  if (overheated) {
    heatTrend = 'cooling';
  } else if (heatDeltaPerSec > HEAT_TREND_DEADBAND_PER_SEC) {
    heatTrend = 'rising';
  } else if (heatDeltaPerSec < -HEAT_TREND_DEADBAND_PER_SEC) {
    heatTrend = 'cooling';
  } else {
    heatTrend = 'steady';
  }

  let heatTrendSymbol: HeatTrendSymbol;
  let trendSlot: 0 | 1 | 2 | 3;
  if (!overheated && heatRatio <= HEAT_TREND_IDLE_HEAT_RATIO && heatTrend === 'steady') {
    heatTrendSymbol = '';
    trendSlot = 0;
  } else if (heatTrend === 'rising') {
    heatTrendSymbol = '▲';
    trendSlot = 1;
  } else if (heatTrend === 'cooling') {
    heatTrendSymbol = '▼';
    trendSlot = 3;
  } else {
    heatTrendSymbol = '◆';
    trendSlot = 2;
  }

  let heatTrendColor: number;
  let heatTrendColorCss: string;
  if (heatTrend === 'cooling') {
    heatTrendColor = HEAT_TREND_COLOR_COOLING;
    heatTrendColorCss = HEAT_TREND_COLOR_COOLING_CSS;
  } else if (heatTrend === 'rising') {
    if (inDangerZone || inCriticalZone) {
      heatTrendColor = HEAT_TREND_COLOR_RISING_DANGER;
      heatTrendColorCss = HEAT_TREND_COLOR_RISING_DANGER_CSS;
    } else {
      heatTrendColor = HEAT_TREND_COLOR_RISING;
      heatTrendColorCss = HEAT_TREND_COLOR_RISING_CSS;
    }
  } else if (inRedlineZone) {
    heatTrendColor = HEAT_TREND_COLOR_STEADY_REDLINE;
    heatTrendColorCss = HEAT_TREND_COLOR_STEADY_REDLINE_CSS;
  } else {
    heatTrendColor = HEAT_TREND_COLOR_STEADY_OTHER;
    heatTrendColorCss = HEAT_TREND_COLOR_STEADY_OTHER_CSS;
  }

  let turretLedColor: number;
  if (overheated) {
    turretLedColor = lerpHexColor(
      TURRET_LED_COLOR_OVERHEAT_STEADY,
      TURRET_LED_COLOR_OVERHEAT_FLASH,
      effFlash,
    );
  } else if (inDangerZone || inCriticalZone) {
    turretLedColor = lerpHexColor(
      TURRET_LED_COLOR_DANGER_STEADY,
      TURRET_LED_COLOR_DANGER_FLASH,
      effFlash,
    );
  } else if (inRedlineZone) {
    turretLedColor = lerpHexColor(
      TURRET_LED_COLOR_REDLINE_STEADY,
      TURRET_LED_COLOR_REDLINE_FLASH,
      effFlash,
    );
  } else if (heatRatio >= WARM_HEAT_THRESHOLD) {
    turretLedColor = TURRET_LED_COLOR_WARM;
  } else {
    turretLedColor = TURRET_LED_COLOR_COOL;
  }

  const turretTagText = hasSimThrottle ? TURRET_TAG_CACHE[tier][trendSlot] : '';
  const turretTagColorCss = TURRET_TAG_COLORS_CSS[tier];

  state.hasSimThrottle = hasSimThrottle;
  state.tier = tier;
  state.tierLabel = tierLabel;
  state.heatRatio = heatRatio;
  state.redlineMinRatio = redlineMinRatio;
  state.redlineMaxRatio = redlineMaxRatio;
  state.redlineDamageBonus = redlineDamageBonus;
  state.zone = zone;
  state.inRedlineZone = inRedlineZone;
  state.inCriticalZone = inCriticalZone;
  state.barFillColor = barFillColor;
  state.redlineBracketColor = redlineBracketColor;
  state.redlineBracketAlpha = redlineBracketAlpha;
  state.redlineGlowAlpha = redlineGlowAlpha;
  state.redlineSteadyBorderAlpha = redlineSteadyBorderAlpha;
  state.redlineBadgeText = redlineBadgeText;
  state.redlineBadgeColorCss = redlineBadgeColorCss;
  state.turretTierColor = turretTierColor;
  state.overdriveShimmerAlpha = overdriveShimmerAlpha;
  state.switchFlashAlpha = switchFlashAlpha;
  state.switchSteadyRimAlpha = switchSteadyRimAlpha;
  state.redlineEnterFlashAlpha = redlineEnterFlashAlpha;
  state.redlineEnterSteadyRingAlpha = redlineEnterSteadyRingAlpha;
  state.redlineEnterRingScale = redlineEnterRingScale;
  state.projectileRedlineBoost = projectileRedlineBoost;
  state.barrelHotAuraAlpha = barrelHotAuraAlpha;
  state.barrelGlowColor = barrelGlowColor;
  state.barrelGlowAlpha = barrelGlowAlpha;
  state.inDangerZone = inDangerZone;
  state.dangerUrgency = dangerUrgency;
  state.dangerUrgentPulseAlpha = dangerUrgentPulseAlpha;
  state.turretJitterX = turretJitterX;
  state.turretJitterY = turretJitterY;
  state.overheatBarrelRetractPx = overheatBarrelRetractPx;
  state.dangerBorderColor = dangerBorderColor;
  state.dangerBorderAlpha = dangerBorderAlpha;
  state.heatTrend = heatTrend;
  state.heatTrendSymbol = heatTrendSymbol;
  state.heatTrendColor = heatTrendColor;
  state.heatTrendColorCss = heatTrendColorCss;
  state.turretLedColor = turretLedColor;
  state.turretTagText = turretTagText;
  state.turretTagColorCss = turretTagColorCss;

  return state;
}

function pointInButtonRect(px: number, py: number, rect: ThrottleButtonRect): boolean {
  if (!rect || typeof rect !== 'object') {
    return false;
  }
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.w) ||
    !Number.isFinite(rect.h) ||
    rect.w <= 0 ||
    rect.h <= 0
  ) {
    return false;
  }
  return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
}

export function hitTestThrottleControl(
  px: number,
  py: number,
  layout: ThrottleControlsLayout = DEFAULT_THROTTLE_CONTROLS_LAYOUT,
): 'down' | 'up' | null {
  if (!Number.isFinite(px) || !Number.isFinite(py) || !layout || typeof layout !== 'object') {
    return null;
  }
  if (pointInButtonRect(px, py, layout.down)) {
    return 'down';
  }
  if (pointInButtonRect(px, py, layout.up)) {
    return 'up';
  }
  return null;
}

function isObjectRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readOptionalTurretThrottle(
  turret: unknown,
  out?: MutableOptionalSimThrottleFields,
): OptionalSimThrottleFields | null {
  if (!isObjectRecord(turret)) {
    return null;
  }

  const rawTier = turret['throttleTier'];
  if (typeof rawTier !== 'number' || !Number.isFinite(rawTier)) {
    return null;
  }

  const throttleTier = toThrottleTier(rawTier);

  const rawLabel = turret['throttleLabel'];
  const trimmedLabel = typeof rawLabel === 'string' ? rawLabel.trim() : '';
  const throttleLabel = trimmedLabel.length > 0 ? trimmedLabel : undefined;

  const rawInRedline = turret['inRedlineZone'];
  const inRedlineZone = typeof rawInRedline === 'boolean' ? rawInRedline : undefined;

  const rawMin = turret['redlineMinRatio'];
  const redlineMinRatio =
    typeof rawMin === 'number' && Number.isFinite(rawMin) ? clamp01(rawMin) : undefined;

  const rawMax = turret['redlineMaxRatio'];
  const redlineMaxRatio =
    typeof rawMax === 'number' && Number.isFinite(rawMax) ? clamp01(rawMax) : undefined;

  const rawBonus = turret['redlineDamageBonus'];
  const redlineDamageBonus =
    typeof rawBonus === 'number' && Number.isFinite(rawBonus)
      ? clamp(rawBonus, 0, MAX_REDLINE_DAMAGE_BONUS)
      : undefined;

  if (out !== undefined) {
    out.throttleTier = throttleTier;
    out.throttleLabel = throttleLabel;
    out.inRedlineZone = inRedlineZone;
    out.redlineMinRatio = redlineMinRatio;
    out.redlineMaxRatio = redlineMaxRatio;
    out.redlineDamageBonus = redlineDamageBonus;
    return out;
  }

  const extracted: MutableOptionalSimThrottleFields = { throttleTier };
  if (throttleLabel !== undefined) {
    extracted.throttleLabel = throttleLabel;
  }
  if (inRedlineZone !== undefined) {
    extracted.inRedlineZone = inRedlineZone;
  }
  if (redlineMinRatio !== undefined) {
    extracted.redlineMinRatio = redlineMinRatio;
  }
  if (redlineMaxRatio !== undefined) {
    extracted.redlineMaxRatio = redlineMaxRatio;
  }
  if (redlineDamageBonus !== undefined) {
    extracted.redlineDamageBonus = redlineDamageBonus;
  }
  return extracted;
}

function sanitizeHordeActiveCount(activeAsherCount: number): number {
  if (activeAsherCount === Number.POSITIVE_INFINITY) {
    return HORDE_HITSTOP_DENSE_THRESHOLD;
  }
  return Number.isFinite(activeAsherCount) ? activeAsherCount : 0;
}

export function resolveHordeKillHitstopKind(input: HordeKillHitstopInput): HitstopKind | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  if (input.isBoss === true) {
    return 'boss_kill';
  }

  const activeCount = sanitizeHordeActiveCount(input.activeAsherCount);
  if (activeCount < HORDE_HITSTOP_DENSE_THRESHOLD) {
    return 'kill';
  }

  const sameTickKills = Number.isFinite(input.sameTickKillCount) ? input.sameTickKillCount : 0;
  const radius = Number.isFinite(input.radius) ? input.radius : 0;

  if (
    input.isCrit === true ||
    sameTickKills >= HORDE_MULTIKILL_THRESHOLD ||
    radius >= HORDE_ELITE_RADIUS_PX ||
    input.kind === 'slag-carapace' ||
    input.kind === 'slag-aegis' ||
    input.kind === 'ash-warder' ||
    input.kind === 'ash_armored' ||
    input.kind === 'fissure-husk' ||
    input.kind === 'cinder-brood' ||
    input.kind === 'ember-spitter' ||
    input.kind === 'scorch-hexer' ||
    input.kind === 'kiln-ram' ||
    input.kind === 'armored' ||
    input.kind === 'warden' ||
    (typeof input.kind === 'string' && input.kind.startsWith('tidebringer-'))
  ) {
    return 'kill';
  }

  return null;
}

export function resolveHordeHitHitstopKind(input: HordeHitHitstopInput): HitstopKind | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  if (input.isCrit === true) {
    return 'crit';
  }

  if (input.armorMitigated === true) {
    return 'armored';
  }

  const activeCount = sanitizeHordeActiveCount(input.activeAsherCount);
  if (activeCount < HORDE_HITSTOP_DENSE_THRESHOLD) {
    return 'normal';
  }

  const hardness = Number.isFinite(input.hardness) ? input.hardness : 0;
  if (hardness >= HORDE_ELITE_HARDNESS) {
    return 'armored';
  }

  return null;
}
