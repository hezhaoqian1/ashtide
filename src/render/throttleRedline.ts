import { clamp, clamp01 } from './config';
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

export type HeatZoneKind = 'cool' | 'warm' | 'redline' | 'critical' | 'overheated';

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
}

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

const TURRET_TIER_COLORS: readonly [number, number, number, number] = [
  0x7dd3fc,
  0xe2e8f0,
  0xfbbf24,
  0xf97316,
];

const REDLINE_BADGE_CACHE: readonly string[] = Array.from(
  { length: 201 },
  (_, pct) => `红线 +${pct}%`,
);

function formatRedlineBonusBadge(bonusRatio: number): string {
  const pct = Math.max(0, Math.round(bonusRatio * 100));
  return pct < REDLINE_BADGE_CACHE.length ? REDLINE_BADGE_CACHE[pct]! : `红线 +${pct}%`;
}

function sanitizeFinite(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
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
  };
}

export function resolveThrottleRedlineState(
  input: ThrottleRedlineInput,
  accessibility: Pick<AccessibilitySettings, 'flashEnabled' | 'flashIntensity'>,
  out?: MutableThrottleRedlineState,
): ThrottleRedlineState {
  const state = out ?? createThrottleRedlineScratch();

  const hasSimThrottle =
    input.throttleTier !== undefined && Number.isFinite(input.throttleTier);
  const tier: ThrottleTier = hasSimThrottle
    ? toThrottleTier(input.throttleTier ?? 1)
    : 1;

  const trimmedLabel =
    typeof input.throttleLabel === 'string' ? input.throttleLabel.trim() : '';
  const tierLabel = trimmedLabel.length > 0 ? trimmedLabel : THROTTLE_TIER_LABELS[tier];

  const heatRatio = clamp01(input.heatRatio);
  const overheated = Boolean(input.overheated);

  const rawMin = clamp01(sanitizeFinite(input.redlineMinRatio, DEFAULT_REDLINE_MIN_RATIO));
  const rawMax = clamp01(sanitizeFinite(input.redlineMaxRatio, DEFAULT_REDLINE_MAX_RATIO));
  const redlineMinRatio = Math.min(rawMin, rawMax);
  const redlineMaxRatio = Math.max(rawMin, rawMax);

  const redlineDamageBonus = Math.max(
    0,
    sanitizeFinite(input.redlineDamageBonus, DEFAULT_REDLINE_DAMAGE_BONUS),
  );

  const inRedlineZone = overheated
    ? false
    : typeof input.inRedlineZone === 'boolean'
      ? input.inRedlineZone
      : heatRatio >= redlineMinRatio && heatRatio <= redlineMaxRatio;
  const inCriticalZone = !overheated && !inRedlineZone && heatRatio > redlineMaxRatio;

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

  const flashIntensity = clamp01(sanitizeFinite(accessibility.flashIntensity, 1));
  const flashVisible = Boolean(accessibility.flashEnabled) && flashIntensity > 0;
  const timeSec = sanitizeFinite(input.visualTimeMs, 0) * 0.001;

  const barFillColor = resolveBarFillColor(zone);

  let redlineBracketColor: number;
  let redlineBracketAlpha: number;
  if (inRedlineZone) {
    redlineBracketColor = flashVisible ? BRACKET_COLOR_ACTIVE_FLASH : BRACKET_COLOR_ACTIVE_STEADY;
    redlineBracketAlpha = 0.96;
  } else if (inCriticalZone) {
    redlineBracketColor = BRACKET_COLOR_INACTIVE;
    redlineBracketAlpha = 0.85;
  } else {
    redlineBracketColor = BRACKET_COLOR_INACTIVE;
    redlineBracketAlpha = 0.78;
  }

  let redlineGlowAlpha = 0;
  if (inRedlineZone && flashVisible) {
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * REDLINE_PULSE_HZ);
    redlineGlowAlpha = clamp(
      (REDLINE_GLOW_BASE_ALPHA + REDLINE_GLOW_SWING_ALPHA * pulse) * flashIntensity,
      0,
      REDLINE_GLOW_MAX_ALPHA,
    );
  }

  const redlineSteadyBorderAlpha =
    inRedlineZone && !flashVisible ? REDLINE_STEADY_BORDER_ALPHA : 0;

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
    const shimmerPulse = 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * OVERDRIVE_SHIMMER_HZ);
    overdriveShimmerAlpha = clamp(
      (OVERDRIVE_SHIMMER_BASE_ALPHA + OVERDRIVE_SHIMMER_SWING_ALPHA * shimmerPulse) *
        flashIntensity,
      0,
      OVERDRIVE_SHIMMER_MAX_ALPHA * flashIntensity,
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
    if (flashVisible) {
      const linearDecay = 1 - switchElapsed / THROTTLE_SWITCH_FLASH_MS;
      switchFlashAlpha = clamp(
        SWITCH_FLASH_MAX_ALPHA * linearDecay * flashIntensity,
        0,
        SWITCH_FLASH_MAX_ALPHA,
      );
    } else {
      switchSteadyRimAlpha = SWITCH_STEADY_RIM_ALPHA;
    }
  }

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

  return state;
}

function pointInButtonRect(px: number, py: number, rect: ThrottleButtonRect): boolean {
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
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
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
      ? Math.max(0, rawBonus)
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

export function resolveHordeKillHitstopKind(input: HordeKillHitstopInput): HitstopKind | null {
  if (input.isBoss) {
    return 'boss_kill';
  }

  const activeCount = Number.isFinite(input.activeAsherCount) ? input.activeAsherCount : 0;
  if (activeCount < HORDE_HITSTOP_DENSE_THRESHOLD) {
    return 'kill';
  }

  const sameTickKills = Number.isFinite(input.sameTickKillCount) ? input.sameTickKillCount : 0;
  const radius = Number.isFinite(input.radius) ? input.radius : 0;

  if (
    input.isCrit ||
    sameTickKills >= HORDE_MULTIKILL_THRESHOLD ||
    radius >= HORDE_ELITE_RADIUS_PX ||
    input.kind === 'slag-carapace' ||
    input.kind === 'ash_armored' ||
    input.kind === 'fissure-husk' ||
    input.kind === 'ember-spitter' ||
    input.kind === 'armored' ||
    input.kind === 'warden' ||
    input.kind.startsWith('tidebringer-')
  ) {
    return 'kill';
  }

  return null;
}

export function resolveHordeHitHitstopKind(input: HordeHitHitstopInput): HitstopKind | null {
  if (input.isCrit) {
    return 'crit';
  }

  if (input.armorMitigated) {
    return 'armored';
  }

  const activeCount = Number.isFinite(input.activeAsherCount) ? input.activeAsherCount : 0;
  if (activeCount < HORDE_HITSTOP_DENSE_THRESHOLD) {
    return 'normal';
  }

  const hardness = Number.isFinite(input.hardness) ? input.hardness : 0;
  if (hardness >= HORDE_ELITE_HARDNESS) {
    return 'armored';
  }

  return null;
}
