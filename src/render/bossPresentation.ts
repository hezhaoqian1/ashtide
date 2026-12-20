import { TIDEBRINGER_BY_ID, getTidebringerWarningLeadTicks } from '../data/tidebringers';
import type { TidebringerId, TidebringerRuleOverride } from '../data/types';
import { BOSS_ENGAGE_Y } from '../sim/constants';
import {
  MAX_SAFE_VISUAL_TIME_MS,
  clamp,
  clamp01,
  resolveSafeIntensity01,
  sanitizeDtMs,
  sanitizeVisualTimeSec,
  type AccessibilitySettings,
} from './config';
import { getTidebringerFormProfile, getTidebringerVisualBundle } from './tidebringerRegistry';

/** Fixed simulation tick rate (Hz) used to align warning lead ticks with seconds. */
export const BOSS_SIM_TICK_RATE = 60;
/** Default fixed step duration in milliseconds (60Hz). */
export const BOSS_FIXED_DT_MS = 1000 / BOSS_SIM_TICK_RATE;

/** Pre-arrival warning lead time in ticks (120 ticks = 2.0s at 60Hz). */
export const WARNING_LEAD_TICKS = 120;
/**
 * Screen-edge vignette oscillation rate in Hz.
 * Strictly below 2.0 Hz to comply with WCAG 2.1 SC 2.3.1 (Three Flashes or Below Threshold).
 */
export const WARNING_PULSE_HZ = 1.65;
/** Steady non-flashing warning border alpha when flashEnabled is false. */
export const WARNING_STEADY_ALPHA = 0.55;
/** Pulsing red edge vignette color (3.92:1 vs #25282f asphalt, 5.13:1 vs #0b0e14 trough). */
export const WARNING_EDGE_FLASH_COLOR = 0xef4444;
/** Steady high-contrast amber-crimson warning border when flash is off (4.63:1 vs #25282f asphalt). */
export const WARNING_EDGE_STEADY_COLOR = 0xd97706;
/** Center-corridor chevron color in standard flash mode (5.26:1 vs #25282f asphalt). */
export const WARNING_CORRIDOR_FLASH_COLOR = 0xf97316;
/** Center-corridor chevron color in flash-safe steady mode (4.63:1 vs #25282f asphalt). */
export const WARNING_CORRIDOR_STEADY_COLOR = 0xd97706;
/** Banner slide/fade-in duration in ms (keeps >= 1.88s full readability across the 2.0s pre-arrival span). */
export const WARNING_BANNER_FADE_IN_MS = 120;
/** Initial vertical slide offset (px) for the warning banner intro envelope. */
export const WARNING_BANNER_SLIDE_PX = 18;
/** Spatial chevron scroll speed down the highway (cycles/sec). */
export const WARNING_CHEVRON_SCROLL_SPEED = 1.2;

/** Default highway geometry matching src/sim/constants.ts. */
export const DEFAULT_BOSS_ROAD_LEFT = 50;
export const DEFAULT_BOSS_ROAD_RIGHT = 490;
export const DEFAULT_BOSS_CENTER_LANE_X = 270;

/** Minimum colossal Boss visual radius (44px = 2.59x a 17px crawler). */
export const BOSS_MIN_VISUAL_RADIUS = 44;
/** Multiplier converting sim collision radius (e.g. 28.5px) into colossal visual radius (44px). */
export const BOSS_VISUAL_RADIUS_SCALE = 1.55;
/** Top HUD bar bottom edge (px). */
export const DEFAULT_TOP_HUD_BOTTOM_Y = 66;
/** Dedicated Top Boss HP bar layout (fits cleanly in y = 66..108 right below the 66px top HUD). */
export const BOSS_BAR_X = 60;
export const BOSS_BAR_Y = 72;
export const BOSS_BAR_W = 420;
export const BOSS_BAR_H = 16;
export const BOSS_BAR_PANEL_Y = 66;
export const BOSS_BAR_PANEL_H = 42;
/** Combined bottom edge of top HUD + Boss HP bar panel (66 + 42 = 108). */
export const DEFAULT_BOSS_TOP_CLEAR_Y = BOSS_BAR_PANEL_Y + BOSS_BAR_PANEL_H;
/** Combined bottom edge of top HUD + Boss HP bar + live Law Badge for rule-override Bosses (130px). */
export const DEFAULT_RULE_OVERRIDE_BOSS_TOP_CLEAR_Y = 130;
/** Starting simY where walk-in entryProgress begins climbing from 0. */
export const BOSS_WALK_IN_START_Y = 24;
/** Target simY where a 44px-radius Boss is completely clear below the Boss HP bar (108 + 44 = 152). */
export const BOSS_WALK_IN_FULL_FRAME_Y = DEFAULT_BOSS_TOP_CLEAR_Y + BOSS_MIN_VISUAL_RADIUS;
/** Walk-in fraction (`(simY + r) / (engageY + r)`) at which the Top Boss HP Bar begins smoothly fading in (0.60 -> 1.0). */
export const BOSS_BAR_WALK_IN_FADE_START = 0.6;

/** Reference surface colors used for contrast-safe rendering. */
export const BOSS_ASPHALT_HEX = 0x25282f;
export const BOSS_BAR_TROUGH_HEX = 0x0b0e14;
export const BOSS_BAR_TRAIL_HEX = 0xf4efe6;

/** Boss HP bar drain-out duration after defeat (ms). */
export const BOSS_BAR_KILL_DRAIN_MS = 350;
/** Delayed bone-white damage trail hold duration before decay (ms). */
export const BOSS_HP_TRAIL_HOLD_MS = 160;
/** Smooth damage trail decay rate (full-bar ratio per second). */
export const BOSS_HP_TRAIL_DECAY_PER_SEC = 0.85;
/** Rapid bone-white drain speed after Boss defeat (full-bar ratio per second). */
export const BOSS_BAR_KILL_TRAIL_DECAY_PER_SEC = 3.2;

/** Phase transition reaction timing and intensity ceilings. */
export const PHASE_FLASH_DURATION_MS = 420;
export const PHASE_FLASH_MAX_ALPHA = 0.85;
export const PHASE_FLASH_STEADY_ALPHA = 0.55;
export const PHASE_CALLOUT_DURATION_MS = 1400;
export const SHATTERED_NOTCH_BURST_MS = 750;

/** T20 Ashencrown imminent law-switch pre-warning lead windows & WCAG-safe palette constants. */
export const ASHENCROWN_LAW_CYCLE_WARN_SEC = 1.5;
export const ASHENCROWN_LAW_CYCLE_WARN_TICKS = Math.round(
  ASHENCROWN_LAW_CYCLE_WARN_SEC * BOSS_SIM_TICK_RATE,
);
export const ASHENCROWN_LAW_THRESHOLD_WARN_MARGIN = 0.06;
export const ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX = 0x0d1015;
export const ASHENCROWN_LAW_TELEGRAPH_BACKING_ALPHA = 0.85;
/** Strictly below 2.0 Hz (WCAG 2.1 SC 2.3.1 safe) gentle highlight pulse. */
export const ASHENCROWN_LAW_TELEGRAPH_PULSE_HZ = 1.4;

/** Visual corridor parting geometry for non-boss grunts. */
export const PARTING_MAX_OFFSET_PX = 58;
export const PARTING_CORRIDOR_HALF_WIDTH = 110;
export const PARTING_Y_FULL_END = 560;
export const PARTING_Y_FADE_END = 800;

const TWO_PI = Math.PI * 2;
const GENERIC_BOSS_TITLE = '执潮者';
const IRONSPINE_SUBTITLE = '铁脊重甲单位压境 · 清理中路防线';
const VEILCASTER_SUBTITLE = '织盾链结展开 · 优先转火斩断侧翼护盾随从';
const BREACHFANG_SUBTITLE = '熔牙高频冲锋 · 趁蓄力前摇红线集火打断';
const ASHENCROWN_SUBTITLE = '终潮降临 · 三律改写全局规则';
const GENERIC_BOSS_SUBTITLE = '重甲执潮单位压境 · 清理中路防线';
const EMPTY_NOTCHES: readonly number[] = [];
const MAX_PENDING_INCOMING_SHIFTS = 4;

interface MutablePendingIncomingShift {
  bossId: number | null;
  fromForm: BossFormIndex;
  toForm: BossFormIndex;
  tidebringerId: string | undefined;
  seq: number;
}

export type BossFormIndex = 1 | 2 | 3;
export type AshencrownLawKind = TidebringerRuleOverride['kind'];
export type AshencrownLawImminentReason = 'cycle' | 'threshold';

export interface AshencrownLawTelegraphInput {
  readonly tidebringerId?: TidebringerId | string;
  readonly formIndex: number;
  readonly hpRatio: number;
  readonly bossAlive?: boolean;
  readonly isEntering?: boolean;
  readonly phaseTransitionTicks?: number;
  readonly lawCycleTicksLeft?: number;
  readonly lawCycleRemainingSec?: number;
  readonly nextLawKind?: AshencrownLawKind | null;
}

export interface MutableAshencrownLawTelegraphInput {
  tidebringerId: TidebringerId | string | undefined;
  formIndex: number;
  hpRatio: number;
  bossAlive: boolean;
  isEntering: boolean;
  phaseTransitionTicks: number;
  lawCycleTicksLeft: number | undefined;
  lawCycleRemainingSec: number | undefined;
  nextLawKind: AshencrownLawKind | null;
}

export interface AshencrownLawTelegraphState {
  active: boolean;
  imminentLawKind: AshencrownLawKind | null;
  imminentLawIndex: BossFormIndex | null;
  imminentReason: AshencrownLawImminentReason | null;
  urgency01: number;
  remainingSec: number | null;
  thresholdRatio: number | null;
  hpMarginRatio: number | null;
  nextLawLabel: string;
  calloutText: string;
  badgeTagText: string;
}

export interface AshencrownLawTelegraphToneOptions {
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean;
  readonly highContrast?: boolean;
}

export interface MutableAshencrownLawTelegraphToneOptions {
  flashEnabled: boolean;
  flashIntensity: number;
  reducedMotion: boolean;
  highContrast: boolean;
}

export interface AshencrownLawTelegraphTone {
  backingColor: number;
  backingAlpha: number;
  accentColor: number;
  accentAlpha: number;
  textColorCss: string;
  isSteady: boolean;
  pulse01: number;
}

export interface BossPendingSpawnSpecInput {
  readonly isBoss?: boolean;
  readonly name: string;
  readonly tidebringerId?: TidebringerId | string;
}

export interface BossPendingSpawnInput {
  readonly spawnAtTick: number;
  readonly laneX: number | null;
  readonly spec: BossPendingSpawnSpecInput;
}

export interface BossSnapshot {
  readonly id: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
  readonly maxShield: number;
  readonly formIndex: number;
  readonly tidebringerId?: TidebringerId | string;
  readonly telegraphKind?: 'heat_flare' | 'lunge_surge' | 'ranged_barrage' | null;
  readonly phaseTransitionTicks?: number;
  readonly entranceComplete?: boolean;
  readonly activeRuleOverride?: TidebringerRuleOverride | null;
  readonly lawCycleTicksLeft?: number;
  readonly nextLawKind?: AshencrownLawKind | null;
}

export interface BossPresentationInput {
  readonly tide: number;
  readonly tideTick: number;
  readonly pendingSpawns: readonly BossPendingSpawnInput[];
  readonly activeBoss: BossSnapshot | null;
  readonly enteringBoss?: BossSnapshot | null;
  readonly visualTimeMs?: number;
  readonly dtMs?: number;
  readonly flashEnabled?: boolean;
  readonly flashIntensity?: number;
  readonly reducedMotion?: boolean;
  readonly roadLeft?: number;
  readonly roadRight?: number;
  readonly topHudBottomY?: number;
}

export type BossFlashAccessibility = Pick<AccessibilitySettings, 'flashEnabled' | 'flashIntensity'> & {
  readonly reducedMotion?: boolean;
};

export interface BossFormVisualProfile {
  readonly formIndex: BossFormIndex;
  readonly phaseBanner: string;
  readonly phaseCallout: string;
  readonly barFill: number;
  readonly barTrim: number;
  readonly hullFill: number;
  readonly hullRim: number;
  readonly coreColor: number;
  readonly shieldColor: number;
  readonly flashBurstColor: number;
}

export interface MutableBossFormVisualProfile {
  formIndex: BossFormIndex;
  phaseBanner: string;
  phaseCallout: string;
  barFill: number;
  barTrim: number;
  hullFill: number;
  hullRim: number;
  coreColor: number;
  shieldColor: number;
  flashBurstColor: number;
}

export interface BossWalkInLayout {
  readonly renderY: number;
  readonly entryProgress: number;
  readonly fullyInFrame: boolean;
}

export interface MutableBossWalkInLayout {
  renderY: number;
  entryProgress: number;
  fullyInFrame: boolean;
}

export interface BossWarningState {
  warningActive: boolean;
  warningProgress: number;
  warningIntensity: number;
  edgePulseAlpha: number;
  edgeColor: number;
  edgeIsSteady: boolean;
  bannerTitle: string;
  bannerSubtitle: string;
  bannerAlpha: number;
  bannerSlideOffsetY: number;
  justTriggeredWarningHorn: boolean;
  corridorLaneX: number;
  corridorAlpha: number;
  corridorColor: number;
  chevronPhase: number;
  ticksUntilSpawn: number;
}

export interface BossWalkInState {
  active: boolean;
  simY: number;
  renderY: number;
  visualRadius: number;
  entryProgress: number;
  fullyInFrame: boolean;
}

export interface BossBarState {
  visible: boolean;
  alpha: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly panelY: number;
  readonly panelHeight: number;
  displayName: string;
  formIndex: BossFormIndex;
  formLabel: string;
  profile: BossFormVisualProfile;
  hpRatio: number;
  hpTrailRatio: number;
  shieldRatio: number;
  hpCurrent: number;
  hpMax: number;
  shieldCurrent: number;
  shieldMax: number;
  notches: readonly number[];
  phaseFlashAlpha: number;
  phaseFlashIsSteady: boolean;
  phaseBarFlashT: number;
  phaseCalloutText: string;
  phaseCalloutAlpha: number;
  justShiftedPhase: boolean;
  shatteredNotchRatio: number | null;
  shatteredNotchAlpha: number;
  readonly lawTelegraph: AshencrownLawTelegraphState;
}

export interface BossPresentationState {
  readonly warning: BossWarningState;
  readonly walkIn: BossWalkInState;
  readonly bar: BossBarState;
}

const FORM_PROFILES_FLASH: Readonly<Record<BossFormIndex, BossFormVisualProfile>> = {
  1: {
    formIndex: 1,
    phaseBanner: 'Ⅰ 铁脊坚壁',
    phaseCallout: '形态一 · 铁脊坚壁',
    barFill: 0xdc2626,
    barTrim: 0x7dd3fc,
    hullFill: 0x334155,
    hullRim: 0x7dd3fc,
    coreColor: 0x38bdf8,
    shieldColor: 0x38bdf8,
    flashBurstColor: 0xfef3c7,
  },
  2: {
    formIndex: 2,
    phaseBanner: 'Ⅱ 裂脊召潮',
    phaseCallout: '形态二 · 裂脊召潮',
    barFill: 0xf97316,
    barTrim: 0xfbbf24,
    hullFill: 0x4f261c,
    hullRim: 0xfbbf24,
    coreColor: 0xf59e0b,
    shieldColor: 0x38bdf8,
    flashBurstColor: 0xfef08a,
  },
  3: {
    formIndex: 3,
    phaseBanner: 'Ⅲ 灼核碾线',
    phaseCallout: '形态三 · 灼核碾线',
    barFill: 0xef4444,
    barTrim: 0xfde047,
    hullFill: 0x6b1414,
    hullRim: 0xfca5a5,
    coreColor: 0xfef08a,
    shieldColor: 0x38bdf8,
    flashBurstColor: 0xfffbeb,
  },
};

const FORM_PROFILES_STEADY: Readonly<Record<BossFormIndex, BossFormVisualProfile>> = {
  1: {
    formIndex: 1,
    phaseBanner: 'Ⅰ 铁脊坚壁',
    phaseCallout: '形态一 · 铁脊坚壁',
    barFill: 0xdc2626,
    barTrim: 0x6bbcd8,
    hullFill: 0x334155,
    hullRim: 0x6bbcd8,
    coreColor: 0x5ea3cc,
    shieldColor: 0x5ea3cc,
    flashBurstColor: 0xd97706,
  },
  2: {
    formIndex: 2,
    phaseBanner: 'Ⅱ 裂脊召潮',
    phaseCallout: '形态二 · 裂脊召潮',
    barFill: 0xd97706,
    barTrim: 0xd99226,
    hullFill: 0x4f261c,
    hullRim: 0xd99226,
    coreColor: 0xd98a1f,
    shieldColor: 0x5ea3cc,
    flashBurstColor: 0xd99226,
  },
  3: {
    formIndex: 3,
    phaseBanner: 'Ⅲ 灼核碾线',
    phaseCallout: '形态三 · 灼核碾线',
    barFill: 0xdc2626,
    barTrim: 0xe0be48,
    hullFill: 0x6b1414,
    hullRim: 0xe08989,
    coreColor: 0xdcc86c,
    shieldColor: 0x5ea3cc,
    flashBurstColor: 0xe0be48,
  },
};

const ROMAN_PREFIXES: readonly [string, string, string] = ['Ⅰ', 'Ⅱ', 'Ⅲ'];
const CN_FORM_PREFIXES: readonly [string, string, string] = ['形态一', '形态二', '形态三'];

// Precompute data-driven notch ratios, labels, callouts, and form visual profiles once at module load (zero 60Hz allocations).
// Null-prototype records ensure prototype-chain keys (`toString`, `constructor`, `valueOf`, `hasOwnProperty`, `__proto__`)
// never resolve to inherited Object.prototype members.
const NOTCHES_BY_TIDEBRINGER_ID: Record<string, readonly number[]> = Object.create(null) as Record<
  string,
  readonly number[]
>;
const HAS_RULE_OVERRIDE_BY_TIDEBRINGER_ID: Record<string, boolean> = Object.create(null) as Record<
  string,
  boolean
>;
const FORM_LABELS_BY_TIDEBRINGER_ID: Record<string, readonly [string, string, string]> =
  Object.create(null) as Record<string, readonly [string, string, string]>;
const PHASE_CALLOUTS_BY_TIDEBRINGER_ID: Record<string, readonly [string, string, string]> =
  Object.create(null) as Record<string, readonly [string, string, string]>;
const FORM_PROFILES_FLASH_BY_ID: Record<
  string,
  Readonly<Record<BossFormIndex, BossFormVisualProfile>>
> = Object.create(null) as Record<string, Readonly<Record<BossFormIndex, BossFormVisualProfile>>>;
const FORM_PROFILES_STEADY_BY_ID: Record<
  string,
  Readonly<Record<BossFormIndex, BossFormVisualProfile>>
> = Object.create(null) as Record<string, Readonly<Record<BossFormIndex, BossFormVisualProfile>>>;
const BOSS_NAME_SUFFIXES = [GENERIC_BOSS_TITLE, '铸潮者', '冲潮者'] as const;

for (const id of Object.keys(TIDEBRINGER_BY_ID) as TidebringerId[]) {
  const def = TIDEBRINGER_BY_ID[id];
  const notches: number[] = [];
  for (let i = 1; i < def.phases.length; i += 1) {
    const ratio = def.phases[i]?.hpThresholdRatio;
    if (ratio !== undefined && Number.isFinite(ratio) && ratio > 0 && ratio < 1) {
      notches.push(ratio);
    }
  }
  NOTCHES_BY_TIDEBRINGER_ID[id] = notches;
  HAS_RULE_OVERRIDE_BY_TIDEBRINGER_ID[id] = def.phases.some(
    (phase) => phase?.ruleOverride !== undefined,
  );

  const p0 = def.phases[0].name;
  const p1 = def.phases[1].name;
  const p2 = def.phases[2].name;
  FORM_LABELS_BY_TIDEBRINGER_ID[id] = [
    `${ROMAN_PREFIXES[0]} ${p0}`,
    `${ROMAN_PREFIXES[1]} ${p1}`,
    `${ROMAN_PREFIXES[2]} ${p2}`,
  ];
  PHASE_CALLOUTS_BY_TIDEBRINGER_ID[id] = [
    `${CN_FORM_PREFIXES[0]} · ${p0}`,
    `${CN_FORM_PREFIXES[1]} · ${p1}`,
    `${CN_FORM_PREFIXES[2]} · ${p2}`,
  ];

  if (id === 'tidebringer-ironspine') {
    FORM_PROFILES_FLASH_BY_ID[id] = FORM_PROFILES_FLASH;
    FORM_PROFILES_STEADY_BY_ID[id] = FORM_PROFILES_STEADY;
  } else {
    const visualBundle = getTidebringerVisualBundle(def.tideNumber, id);
    FORM_PROFILES_FLASH_BY_ID[id] = Object.freeze<Record<BossFormIndex, BossFormVisualProfile>>({
      1: getTidebringerFormProfile(visualBundle, 1, true, p0),
      2: getTidebringerFormProfile(visualBundle, 2, true, p1),
      3: getTidebringerFormProfile(visualBundle, 3, true, p2),
    });
    FORM_PROFILES_STEADY_BY_ID[id] = Object.freeze<Record<BossFormIndex, BossFormVisualProfile>>({
      1: getTidebringerFormProfile(visualBundle, 1, false, p0),
      2: getTidebringerFormProfile(visualBundle, 2, false, p1),
      3: getTidebringerFormProfile(visualBundle, 3, false, p2),
    });
  }
}

const DEFAULT_TIDEBRINGER_NOTCHES: readonly number[] =
  NOTCHES_BY_TIDEBRINGER_ID['tidebringer-ironspine'] ?? [0.65, 0.3];

interface PrecomputedAshencrownLawMeta {
  readonly index: BossFormIndex;
  readonly kind: AshencrownLawKind;
  readonly label: string;
  readonly cycleCallout: string;
  readonly thresholdCallout: string;
  readonly cycleBadgeTag: string;
  readonly thresholdBadgeTag: string;
  readonly steadyHex: number;
  readonly flashPeakHex: number;
  readonly highContrastHex: number;
  readonly steadyAlpha: number;
  readonly flashAlphaSpan: number;
  readonly steadyTextCss: string;
  readonly flashTextCss: string;
}

const ASHENCROWN_LAW_PALETTE: Readonly<
  Record<
    AshencrownLawKind,
    Pick<
      PrecomputedAshencrownLawMeta,
      | 'steadyHex'
      | 'flashPeakHex'
      | 'highContrastHex'
      | 'steadyAlpha'
      | 'flashAlphaSpan'
      | 'steadyTextCss'
      | 'flashTextCss'
    >
  >
> = {
  thermal_suppression: {
    steadyHex: 0x5ea3cc,
    flashPeakHex: 0x7dd3fc,
    highContrastHex: 0x93c5fd,
    steadyAlpha: 0.82,
    flashAlphaSpan: 0.14,
    steadyTextCss: '#9ccce3',
    flashTextCss: '#e0f2fe',
  },
  swarm_tempo_surge: {
    steadyHex: 0xd99a24,
    flashPeakHex: 0xfbbf24,
    highContrastHex: 0xfde047,
    steadyAlpha: 0.84,
    flashAlphaSpan: 0.12,
    steadyTextCss: '#e0c98a',
    flashTextCss: '#fef3c7',
  },
  redline_brinkmanship: {
    steadyHex: 0xe8677a,
    flashPeakHex: 0xfb7185,
    highContrastHex: 0xfda4af,
    steadyAlpha: 0.86,
    flashAlphaSpan: 0.1,
    steadyTextCss: '#e5aeb6',
    flashTextCss: '#ffe4e6',
  },
};

const ASHENCROWN_LAW_META_BY_INDEX: Readonly<Record<BossFormIndex, PrecomputedAshencrownLawMeta>> =
  (() => {
    const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    const build = (idx: BossFormIndex, fallbackKind: AshencrownLawKind, fallbackLabel: string): PrecomputedAshencrownLawMeta => {
      const rule = def.phases[idx - 1]?.ruleOverride;
      const kind = rule?.kind ?? fallbackKind;
      const label = rule?.label ?? fallbackLabel;
      const pal = ASHENCROWN_LAW_PALETTE[kind];
      return {
        index: idx,
        kind,
        label,
        cycleCallout: `即将换律 · ${label}`,
        thresholdCallout: `临近变相 · ${label}`,
        cycleBadgeTag: `[即将换律 · ${label}]`,
        thresholdBadgeTag: `[临近变相 · ${label}]`,
        ...pal,
      };
    };
    return {
      1: build(1, 'thermal_suppression', '热律封锁'),
      2: build(2, 'swarm_tempo_surge', '灰潮沸腾'),
      3: build(3, 'redline_brinkmanship', '红线死斗'),
    };
  })();

const ASHENCROWN_LAW_META_BY_KIND: Readonly<Record<AshencrownLawKind, PrecomputedAshencrownLawMeta>> = {
  thermal_suppression: ASHENCROWN_LAW_META_BY_INDEX[1],
  swarm_tempo_surge: ASHENCROWN_LAW_META_BY_INDEX[2],
  redline_brinkmanship: ASHENCROWN_LAW_META_BY_INDEX[3],
};

function lerpHexRgb(fromHex: number, toHex: number, t: number): number {
  const u = clamp01(t);
  const r0 = (fromHex >>> 16) & 0xff;
  const g0 = (fromHex >>> 8) & 0xff;
  const b0 = fromHex & 0xff;
  const r1 = (toHex >>> 16) & 0xff;
  const g1 = (toHex >>> 8) & 0xff;
  const b1 = toHex & 0xff;
  const r = Math.round(r0 + (r1 - r0) * u);
  const g = Math.round(g0 + (g1 - g0) * u);
  const b = Math.round(b0 + (b1 - b0) * u);
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function srgbByteToLinear(channel: number): number {
  const v = channel / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 0) {
    return 0;
  }
  const c = linear >= 1 ? 1 : linear;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

function resolveMonotonicColorSteps(c1: number, c2: number): number {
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
  if (dr < 0 && db < 0) {
    return dg > 0 ? Math.min(12, Math.max(8, Math.floor(dg / 4))) : 1;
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

function lerpHexRgbMonotonicAsc(base: number, target: number, k: number): number {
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
  const steps = resolveMonotonicColorSteps(base, target);
  const frac = steps > 0 ? Math.round(k * steps) / steps : k;
  if (frac <= 0) {
    return base;
  }
  if (frac >= 1) {
    return target;
  }
  if (r2 >= r1 && g2 >= g1 && b2 >= b1) {
    return (
      (Math.round(r1 + (r2 - r1) * frac) << 16) |
      (Math.round(g1 + (g2 - g1) * frac) << 8) |
      Math.round(b1 + (b2 - b1) * frac)
    ) >>> 0;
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

/**
 * Zero-GC luminance-monotonic RGB interpolation preserving exact fromHex (t<=0) & toHex (t>=1) endpoints.
 * Mirrors AshtideScene's lerpColorMonotonic for ascending luminance ramps and symmetrically reverses
 * descending ramps so corridorColor (0xd97706 -> 0xf97316) and edgeColor (0xd97706 -> 0xef4444)
 * have zero 1%-step raw or blended luminance inversions across 0%..100% ([R94-2]).
 */
export function lerpHexRgbMonotonic(fromHex: number, toHex: number, t: number): number {
  if (!Number.isFinite(fromHex)) {
    return 0;
  }
  const base = fromHex >>> 0;
  if (!Number.isFinite(t) || !Number.isFinite(toHex)) {
    return base;
  }
  const target = toHex >>> 0;
  if (base === target) {
    return base;
  }
  const k = clamp01(t);
  if (k <= 0) {
    return base;
  }
  if (k >= 1) {
    return target;
  }
  const l1 =
    0.2126 * srgbByteToLinear((base >>> 16) & 0xff) +
    0.7152 * srgbByteToLinear((base >>> 8) & 0xff) +
    0.0722 * srgbByteToLinear(base & 0xff);
  const l2 =
    0.2126 * srgbByteToLinear((target >>> 16) & 0xff) +
    0.7152 * srgbByteToLinear((target >>> 8) & 0xff) +
    0.0722 * srgbByteToLinear(target & 0xff);
  if (l2 < l1) {
    return lerpHexRgbMonotonicAsc(target, base, 1 - k);
  }
  return lerpHexRgbMonotonicAsc(base, target, k);
}

const ASHENCROWN_LAW_TEXT_RAMP_STEPS = 25;

function parseCssHex6(css: string): number {
  return Number.parseInt(css.slice(1), 16) >>> 0;
}

function formatCssHex6(hex: number): string {
  return `#${(hex >>> 0).toString(16).padStart(6, '0')}`;
}

function buildAshencrownLawTextRamp(steadyCss: string, flashCss: string): readonly string[] {
  const steadyHex = parseCssHex6(steadyCss);
  const flashHex = parseCssHex6(flashCss);
  const ramp: string[] = [];
  for (let step = 0; step <= ASHENCROWN_LAW_TEXT_RAMP_STEPS; step += 1) {
    if (step === 0) {
      ramp.push(steadyCss);
    } else if (step === ASHENCROWN_LAW_TEXT_RAMP_STEPS) {
      ramp.push(flashCss);
    } else {
      const blended = lerpHexRgbMonotonic(
        steadyHex,
        flashHex,
        step / ASHENCROWN_LAW_TEXT_RAMP_STEPS,
      );
      ramp.push(formatCssHex6(blended));
    }
  }
  return Object.freeze(ramp);
}

const ASHENCROWN_LAW_TEXT_RAMP_BY_KIND: Readonly<Record<AshencrownLawKind, readonly string[]>> =
  Object.freeze<Record<AshencrownLawKind, readonly string[]>>({
    thermal_suppression: buildAshencrownLawTextRamp(
      ASHENCROWN_LAW_PALETTE.thermal_suppression.steadyTextCss,
      ASHENCROWN_LAW_PALETTE.thermal_suppression.flashTextCss,
    ),
    swarm_tempo_surge: buildAshencrownLawTextRamp(
      ASHENCROWN_LAW_PALETTE.swarm_tempo_surge.steadyTextCss,
      ASHENCROWN_LAW_PALETTE.swarm_tempo_surge.flashTextCss,
    ),
    redline_brinkmanship: buildAshencrownLawTextRamp(
      ASHENCROWN_LAW_PALETTE.redline_brinkmanship.steadyTextCss,
      ASHENCROWN_LAW_PALETTE.redline_brinkmanship.flashTextCss,
    ),
  });

function resolveAshencrownLawTextColorCss(
  lawKind: AshencrownLawKind,
  flashIntensity: number,
): string {
  const safeKind: AshencrownLawKind =
    typeof lawKind === 'string' && Object.prototype.hasOwnProperty.call(ASHENCROWN_LAW_PALETTE, lawKind)
      ? lawKind
      : 'thermal_suppression';
  const ramp = ASHENCROWN_LAW_TEXT_RAMP_BY_KIND[safeKind];
  const idx = Math.round(clamp01(flashIntensity) * ASHENCROWN_LAW_TEXT_RAMP_STEPS);
  return ramp[idx] ?? ASHENCROWN_LAW_PALETTE[safeKind].steadyTextCss;
}

export function createAshencrownLawTelegraphScratch(): AshencrownLawTelegraphState {
  return {
    active: false,
    imminentLawKind: null,
    imminentLawIndex: null,
    imminentReason: null,
    urgency01: 0,
    remainingSec: null,
    thresholdRatio: null,
    hpMarginRatio: null,
    nextLawLabel: '',
    calloutText: '',
    badgeTagText: '',
  };
}

export function resetAshencrownLawTelegraphState(
  out: AshencrownLawTelegraphState,
): AshencrownLawTelegraphState {
  const target =
    out != null && typeof out === 'object' && !Array.isArray(out)
      ? out
      : createAshencrownLawTelegraphScratch();
  target.active = false;
  target.imminentLawKind = null;
  target.imminentLawIndex = null;
  target.imminentReason = null;
  target.urgency01 = 0;
  target.remainingSec = null;
  target.thresholdRatio = null;
  target.hpMarginRatio = null;
  target.nextLawLabel = '';
  target.calloutText = '';
  target.badgeTagText = '';
  return target;
}

/**
 * Zero-GC evaluator for T20 Ashencrown imminent law-switch pre-warning telemetry.
 * Covers both:
 *   1. Periodic law-cycle countdown (`<= 1.5s` / `<= 90` ticks at 60Hz) -> `imminentReason = 'cycle'`
 *   2. HP proximity above the next phase threshold notch (`<= 6%` HP above SSOT 0.66 / 0.33) -> `imminentReason = 'threshold'`
 * Strictly inactive for non-rule-override bosses, defeated bosses, entering bosses, and active phase transitions.
 */
export function fillAshencrownLawTelegraph(
  out: AshencrownLawTelegraphState,
  input: AshencrownLawTelegraphInput,
): AshencrownLawTelegraphState {
  const target =
    out != null && typeof out === 'object' && !Array.isArray(out)
      ? out
      : createAshencrownLawTelegraphScratch();
  if (
    input == null ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    input.bossAlive === false ||
    input.isEntering === true ||
    (input.phaseTransitionTicks !== undefined &&
      Number.isFinite(input.phaseTransitionTicks) &&
      input.phaseTransitionTicks > 0) ||
    !isTidebringerId(input.tidebringerId)
  ) {
    return resetAshencrownLawTelegraphState(target);
  }

  const def = TIDEBRINGER_BY_ID[input.tidebringerId];
  const formIndex = normalizeBossFormIndex(input.formIndex);
  const currentPhase = def.phases[formIndex - 1];
  if (currentPhase?.ruleOverride === undefined) {
    return resetAshencrownLawTelegraphState(target);
  }

  // 1. Evaluate periodic law-cycle pre-warning window (<= 1.5s / 90 ticks)
  let cycleActive = false;
  let cycleRemainingSec = 0;
  let cycleUrgency = 0;
  let cycleMeta: PrecomputedAshencrownLawMeta | null = null;
  let resolvedSec = Number.NaN;
  if (input.lawCycleTicksLeft !== undefined && Number.isFinite(input.lawCycleTicksLeft)) {
    resolvedSec = input.lawCycleTicksLeft / BOSS_SIM_TICK_RATE;
  } else if (
    input.lawCycleRemainingSec !== undefined &&
    Number.isFinite(input.lawCycleRemainingSec)
  ) {
    resolvedSec = input.lawCycleRemainingSec;
  }
  if (
    Number.isFinite(resolvedSec) &&
    resolvedSec > 0 &&
    resolvedSec <= ASHENCROWN_LAW_CYCLE_WARN_SEC + 1e-6
  ) {
    cycleActive = true;
    cycleRemainingSec = clamp(resolvedSec, 0, ASHENCROWN_LAW_CYCLE_WARN_SEC);
    cycleUrgency = clamp01(1 - cycleRemainingSec / ASHENCROWN_LAW_CYCLE_WARN_SEC);
    if (
      input.nextLawKind !== undefined &&
      input.nextLawKind !== null &&
      Object.prototype.hasOwnProperty.call(ASHENCROWN_LAW_META_BY_KIND, input.nextLawKind)
    ) {
      cycleMeta = ASHENCROWN_LAW_META_BY_KIND[input.nextLawKind];
    } else {
      const nextIdx: BossFormIndex = formIndex === 1 ? 2 : formIndex === 2 ? 3 : 1;
      cycleMeta = ASHENCROWN_LAW_META_BY_INDEX[nextIdx];
    }
  }

  // 2. Evaluate HP proximity above the next phase threshold notch (<= 6% HP above SSOT 0.66 / 0.33)
  let thresholdActive = false;
  let thresholdRatio = 0;
  let hpMarginRatio = 0;
  let thresholdUrgency = 0;
  let thresholdMeta: PrecomputedAshencrownLawMeta | null = null;
  const nextPhase =
    formIndex === 1 ? def.phases[1] : formIndex === 2 ? def.phases[2] : undefined;
  const nextRule = nextPhase?.ruleOverride;
  if (
    nextPhase !== undefined &&
    nextRule !== undefined &&
    Number.isFinite(nextPhase.hpThresholdRatio) &&
    Number.isFinite(input.hpRatio)
  ) {
    const safeHpRatio = clamp01(input.hpRatio);
    const margin = safeHpRatio - nextPhase.hpThresholdRatio;
    if (margin >= -1e-6 && margin <= ASHENCROWN_LAW_THRESHOLD_WARN_MARGIN + 1e-6) {
      thresholdActive = true;
      thresholdRatio = nextPhase.hpThresholdRatio;
      hpMarginRatio = clamp(margin, 0, ASHENCROWN_LAW_THRESHOLD_WARN_MARGIN);
      thresholdUrgency = clamp01(1 - hpMarginRatio / ASHENCROWN_LAW_THRESHOLD_WARN_MARGIN);
      thresholdMeta = ASHENCROWN_LAW_META_BY_KIND[nextRule.kind];
    }
  }

  if (!cycleActive && !thresholdActive) {
    return resetAshencrownLawTelegraphState(target);
  }

  // Dual-window arbitration: higher urgency wins; ties prefer fixed periodic countdown ('cycle')
  const useCycle =
    cycleActive && (!thresholdActive || cycleUrgency >= thresholdUrgency - 1e-9);
  if (useCycle && cycleMeta !== null) {
    target.active = true;
    target.imminentLawKind = cycleMeta.kind;
    target.imminentLawIndex = cycleMeta.index;
    target.imminentReason = 'cycle';
    target.urgency01 = cycleUrgency;
    target.remainingSec = cycleRemainingSec;
    target.thresholdRatio = thresholdActive ? thresholdRatio : null;
    target.hpMarginRatio = thresholdActive ? hpMarginRatio : null;
    target.nextLawLabel = cycleMeta.label;
    target.calloutText = cycleMeta.cycleCallout;
    target.badgeTagText = cycleMeta.cycleBadgeTag;
    return target;
  }

  if (thresholdMeta !== null) {
    target.active = true;
    target.imminentLawKind = thresholdMeta.kind;
    target.imminentLawIndex = thresholdMeta.index;
    target.imminentReason = 'threshold';
    target.urgency01 = thresholdUrgency;
    target.remainingSec = null;
    target.thresholdRatio = thresholdRatio;
    target.hpMarginRatio = hpMarginRatio;
    target.nextLawLabel = thresholdMeta.label;
    target.calloutText = thresholdMeta.thresholdCallout;
    target.badgeTagText = thresholdMeta.thresholdBadgeTag;
    return target;
  }

  return resetAshencrownLawTelegraphState(target);
}

/** Pure allocating convenience wrapper over `fillAshencrownLawTelegraph` for unit tests and read-only snapshots. */
export function computeAshencrownLawTelegraph(
  input: AshencrownLawTelegraphInput,
): AshencrownLawTelegraphState {
  return fillAshencrownLawTelegraph(createAshencrownLawTelegraphScratch(), input);
}

export function createAshencrownLawTelegraphToneScratch(): AshencrownLawTelegraphTone {
  return {
    backingColor: ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX,
    backingAlpha: ASHENCROWN_LAW_TELEGRAPH_BACKING_ALPHA,
    accentColor: ASHENCROWN_LAW_PALETTE.thermal_suppression.steadyHex,
    accentAlpha: ASHENCROWN_LAW_PALETTE.thermal_suppression.steadyAlpha,
    textColorCss: ASHENCROWN_LAW_PALETTE.thermal_suppression.steadyTextCss,
    isSteady: true,
    pulse01: 0,
  };
}

/**
 * Zero-GC WCAG-safe, 8-tier Flash monotonic tone resolver for T20 imminent law-switch highlights.
 * Automatically degrades to a zero-oscillation steady high-contrast highlight border when Flash is OFF,
 * `reducedMotion` is enabled, or `highContrast` is enabled.
 */
export function fillAshencrownLawTelegraphTone(
  out: AshencrownLawTelegraphTone,
  lawKind: AshencrownLawKind,
  urgency01: number,
  visualTimeMs: number,
  options: AshencrownLawTelegraphToneOptions,
): AshencrownLawTelegraphTone {
  const target =
    out != null && typeof out === 'object' && !Array.isArray(out)
      ? out
      : createAshencrownLawTelegraphToneScratch();
  const pal =
    typeof lawKind === 'string' &&
    Object.prototype.hasOwnProperty.call(ASHENCROWN_LAW_PALETTE, lawKind)
      ? ASHENCROWN_LAW_PALETTE[lawKind]
      : ASHENCROWN_LAW_PALETTE.thermal_suppression;
  const hasOptions = options != null && typeof options === 'object' && !Array.isArray(options);
  const safeIntensity = hasOptions
    ? resolveSafeIntensity01(options.flashEnabled === true, options.flashIntensity)
    : 0;
  const flashVisible = safeIntensity > 0;
  const highContrast = hasOptions && options.highContrast === true;
  const reducedMotion = hasOptions && options.reducedMotion === true;
  const steadyMode = !flashVisible || reducedMotion || highContrast;
  const safeUrgency = clamp01(sanitizeFinite(urgency01, 0));

  target.backingColor = ASHENCROWN_LAW_TELEGRAPH_BACKING_HEX;
  target.backingAlpha = ASHENCROWN_LAW_TELEGRAPH_BACKING_ALPHA;

  if (steadyMode) {
    target.isSteady = true;
    target.pulse01 = 0;
    if (highContrast) {
      target.accentColor = pal.highContrastHex;
      target.accentAlpha = 0.96;
      target.textColorCss = pal.flashTextCss;
    } else if (reducedMotion && flashVisible) {
      target.accentColor = lerpHexRgbMonotonic(pal.steadyHex, pal.flashPeakHex, safeIntensity);
      target.accentAlpha = clamp(
        pal.steadyAlpha + pal.flashAlphaSpan * safeIntensity * 0.85,
        0,
        0.96,
      );
      target.textColorCss = resolveAshencrownLawTextColorCss(lawKind, safeIntensity);
    } else {
      target.accentColor = pal.steadyHex;
      target.accentAlpha = pal.steadyAlpha;
      target.textColorCss = pal.steadyTextCss;
    }
    return target;
  }

  const safeTimeSec = sanitizeVisualTimeSec(visualTimeMs);
  const pulsePeriodSec = 1 / ASHENCROWN_LAW_TELEGRAPH_PULSE_HZ;
  const wrappedSec = safeTimeSec % pulsePeriodSec;
  const pulse01 = 0.5 + 0.5 * Math.sin(TWO_PI * ASHENCROWN_LAW_TELEGRAPH_PULSE_HZ * wrappedSec);
  const urgencyLift = 0.65 + 0.35 * pulse01 * (0.7 + 0.3 * safeUrgency);
  target.isSteady = false;
  target.pulse01 = pulse01;
  target.accentColor = lerpHexRgbMonotonic(pal.steadyHex, pal.flashPeakHex, safeIntensity);
  target.accentAlpha = clamp(
    pal.steadyAlpha + pal.flashAlphaSpan * safeIntensity * urgencyLift,
    0,
    0.96,
  );
  target.textColorCss = resolveAshencrownLawTextColorCss(lawKind, safeIntensity);
  return target;
}

function sanitizeFinite(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function resolveSafeFlashIntensity(
  value: number | undefined,
  defaultWhenUndefined: number,
): number {
  if (value === undefined) {
    return resolveSafeIntensity01(true, defaultWhenUndefined);
  }
  return resolveSafeIntensity01(true, value);
}

function fract(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return value - Math.floor(value);
}

function addFiniteMs(base: number, delta: number): number {
  const safeBase = Number.isFinite(base) && base >= 0 ? base : 0;
  const safeDelta = sanitizeDtMs(delta);
  const sum = safeBase + safeDelta;
  return Number.isFinite(sum) ? sum : safeBase;
}

function smoothstep01(t: number): number {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function isTidebringerId(value: string | undefined): value is TidebringerId {
  return value !== undefined && Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, value);
}

export function normalizeBossFormIndex(formIndex: number): BossFormIndex {
  if (!Number.isFinite(formIndex)) {
    return 1;
  }
  const t = Math.trunc(formIndex);
  if (t <= 1) {
    return 1;
  }
  if (t === 2) {
    return 2;
  }
  return 3;
}

export function formatBossDisplayName(rawName?: string, tidebringerId?: string): string {
  let source = typeof rawName === 'string' ? rawName.trim() : '';
  if (source.length === 0 && isTidebringerId(tidebringerId)) {
    source = TIDEBRINGER_BY_ID[tidebringerId].name.trim();
  }
  if (source.length === 0 || source === GENERIC_BOSS_TITLE) {
    return GENERIC_BOSS_TITLE;
  }

  if (source.startsWith('执潮者 · ')) {
    return source;
  }
  if (source.startsWith('执潮者·')) {
    const rest = source.slice('执潮者·'.length).trim();
    return rest.length > 0 ? `${GENERIC_BOSS_TITLE} · ${rest}` : GENERIC_BOSS_TITLE;
  }
  for (let i = 0; i < BOSS_NAME_SUFFIXES.length; i += 1) {
    const suffix = BOSS_NAME_SUFFIXES[i]!;
    if (source.endsWith(suffix) && source.length > suffix.length) {
      const epithet = source.slice(0, source.length - suffix.length).trim();
      if (epithet.length > 0) {
        return `${GENERIC_BOSS_TITLE} · ${epithet}`;
      }
      return GENERIC_BOSS_TITLE;
    }
  }
  return `${GENERIC_BOSS_TITLE} · ${source}`;
}

export function formatBossWarningSubtitle(rawName?: string, tidebringerId?: string): string {
  if (tidebringerId === 'tidebringer-ironspine') {
    return IRONSPINE_SUBTITLE;
  }
  if (typeof rawName === 'string' && rawName.includes('铁脊')) {
    return IRONSPINE_SUBTITLE;
  }
  if (tidebringerId === 'tidebringer-veilcaster') {
    return VEILCASTER_SUBTITLE;
  }
  if (typeof rawName === 'string' && rawName.includes('灰幕')) {
    return VEILCASTER_SUBTITLE;
  }
  if (tidebringerId === 'tidebringer-breachfang') {
    return BREACHFANG_SUBTITLE;
  }
  if (typeof rawName === 'string' && rawName.includes('蚀壁')) {
    return BREACHFANG_SUBTITLE;
  }
  if (tidebringerId === 'tidebringer-ashencrown') {
    return ASHENCROWN_SUBTITLE;
  }
  if (typeof rawName === 'string' && rawName.includes('终烬')) {
    return ASHENCROWN_SUBTITLE;
  }
  if (isTidebringerId(tidebringerId)) {
    const dataSubtitle = TIDEBRINGER_BY_ID[tidebringerId].subtitle.trim();
    if (dataSubtitle.length > 0) {
      return dataSubtitle;
    }
  }
  return GENERIC_BOSS_SUBTITLE;
}

function lookupFrozenBossFormVisualProfile(
  normalized: BossFormIndex,
  flashVisible: boolean,
  tidebringerId?: string,
): BossFormVisualProfile {
  if (tidebringerId === undefined || tidebringerId === 'tidebringer-ironspine') {
    return flashVisible ? FORM_PROFILES_FLASH[normalized] : FORM_PROFILES_STEADY[normalized];
  }
  const precomputed = flashVisible
    ? FORM_PROFILES_FLASH_BY_ID[tidebringerId]
    : FORM_PROFILES_STEADY_BY_ID[tidebringerId];
  if (precomputed !== undefined) {
    return precomputed[normalized];
  }
  const bundle = getTidebringerVisualBundle(5, tidebringerId);
  return getTidebringerFormProfile(bundle, normalized, flashVisible);
}

export function createBossFormVisualProfileScratch(): MutableBossFormVisualProfile {
  const base = FORM_PROFILES_STEADY[1];
  return {
    formIndex: base.formIndex,
    phaseBanner: base.phaseBanner,
    phaseCallout: base.phaseCallout,
    barFill: base.barFill,
    barTrim: base.barTrim,
    hullFill: base.hullFill,
    hullRim: base.hullRim,
    coreColor: base.coreColor,
    shieldColor: base.shieldColor,
    flashBurstColor: base.flashBurstColor,
  };
}

/**
 * Zero-GC monotonic Boss form visual profile resolver across the 0%..100% Flash ramp.
 * Copies exact STEADY (t <= 0) or FLASH (t >= 1) endpoints and applies `lerpHexRgbMonotonic`
 * across all 7 color channels for intermediate `0 < t < 1` intensities.
 */
export function fillBossFormVisualProfile(
  out: MutableBossFormVisualProfile,
  formIndex: BossFormIndex | number,
  flashIntensity: number,
  tidebringerId?: string,
): BossFormVisualProfile {
  const target =
    out != null && typeof out === 'object' && !Array.isArray(out)
      ? out
      : createBossFormVisualProfileScratch();
  const normalized = normalizeBossFormIndex(formIndex);
  const t = resolveSafeIntensity01(true, flashIntensity);
  if (t <= 0) {
    const steady = lookupFrozenBossFormVisualProfile(normalized, false, tidebringerId);
    target.formIndex = steady.formIndex;
    target.phaseBanner = steady.phaseBanner;
    target.phaseCallout = steady.phaseCallout;
    target.barFill = steady.barFill;
    target.barTrim = steady.barTrim;
    target.hullFill = steady.hullFill;
    target.hullRim = steady.hullRim;
    target.coreColor = steady.coreColor;
    target.shieldColor = steady.shieldColor;
    target.flashBurstColor = steady.flashBurstColor;
    return target;
  }
  if (t >= 1) {
    const flash = lookupFrozenBossFormVisualProfile(normalized, true, tidebringerId);
    target.formIndex = flash.formIndex;
    target.phaseBanner = flash.phaseBanner;
    target.phaseCallout = flash.phaseCallout;
    target.barFill = flash.barFill;
    target.barTrim = flash.barTrim;
    target.hullFill = flash.hullFill;
    target.hullRim = flash.hullRim;
    target.coreColor = flash.coreColor;
    target.shieldColor = flash.shieldColor;
    target.flashBurstColor = flash.flashBurstColor;
    return target;
  }
  const steady = lookupFrozenBossFormVisualProfile(normalized, false, tidebringerId);
  const flash = lookupFrozenBossFormVisualProfile(normalized, true, tidebringerId);
  target.formIndex = flash.formIndex;
  target.phaseBanner = flash.phaseBanner;
  target.phaseCallout = flash.phaseCallout;
  target.barFill = lerpHexRgbMonotonic(steady.barFill, flash.barFill, t);
  target.barTrim = lerpHexRgbMonotonic(steady.barTrim, flash.barTrim, t);
  target.hullFill = lerpHexRgbMonotonic(steady.hullFill, flash.hullFill, t);
  target.hullRim = lerpHexRgbMonotonic(steady.hullRim, flash.hullRim, t);
  target.coreColor = lerpHexRgbMonotonic(steady.coreColor, flash.coreColor, t);
  target.shieldColor = lerpHexRgbMonotonic(steady.shieldColor, flash.shieldColor, t);
  target.flashBurstColor = lerpHexRgbMonotonic(steady.flashBurstColor, flash.flashBurstColor, t);
  return target;
}

export function getBossFormVisualProfile(
  formIndex: BossFormIndex | number,
  flashVisible: boolean,
  tidebringerId?: string,
  flashIntensity?: number,
): BossFormVisualProfile {
  const normalized = normalizeBossFormIndex(formIndex);
  if (flashVisible !== true) {
    return lookupFrozenBossFormVisualProfile(normalized, false, tidebringerId);
  }
  if (flashIntensity === undefined) {
    return lookupFrozenBossFormVisualProfile(normalized, true, tidebringerId);
  }
  const t = resolveSafeIntensity01(true, flashIntensity);
  if (t <= 0) {
    return lookupFrozenBossFormVisualProfile(normalized, false, tidebringerId);
  }
  if (t >= 1) {
    return lookupFrozenBossFormVisualProfile(normalized, true, tidebringerId);
  }
  return fillBossFormVisualProfile(
    createBossFormVisualProfileScratch(),
    normalized,
    t,
    tidebringerId,
  );
}

export function getBossPhaseNotches(tidebringerId?: string): readonly number[] {
  if (tidebringerId !== undefined) {
    const found = NOTCHES_BY_TIDEBRINGER_ID[tidebringerId];
    if (found !== undefined) {
      return found;
    }
  }
  return EMPTY_NOTCHES;
}

function hasBossRuleOverride(boss: BossSnapshot): boolean {
  if (boss.activeRuleOverride != null) {
    return true;
  }
  const tbId = boss.tidebringerId;
  if (tbId !== undefined && HAS_RULE_OVERRIDE_BY_TIDEBRINGER_ID[tbId] === true) {
    return true;
  }
  return false;
}

function getBossFormLabel(formIndex: BossFormIndex, tidebringerId?: string): string {
  if (tidebringerId !== undefined) {
    const labels = FORM_LABELS_BY_TIDEBRINGER_ID[tidebringerId];
    if (labels !== undefined) {
      return labels[formIndex - 1] ?? FORM_PROFILES_FLASH[formIndex].phaseBanner;
    }
  }
  return FORM_PROFILES_FLASH[formIndex].phaseBanner;
}

function getBossPhaseCallout(formIndex: BossFormIndex, tidebringerId?: string): string {
  if (tidebringerId !== undefined) {
    const callouts = PHASE_CALLOUTS_BY_TIDEBRINGER_ID[tidebringerId];
    if (callouts !== undefined) {
      return callouts[formIndex - 1] ?? FORM_PROFILES_FLASH[formIndex].phaseCallout;
    }
  }
  return FORM_PROFILES_FLASH[formIndex].phaseCallout;
}

/**
 * Computes the colossal visual radius of a Boss from its simulation collision radius.
 * Unified colossal Boss specs (simRadius >= 44, e.g. Ironspine = 44px) map 1:1 with zero double-scaling,
 * while legacy smaller inputs (e.g. 28.5 -> 44, 28 -> 44, 34 -> 53) preserve historical scaling.
 */
export function computeBossVisualRadius(simRadius: number): number {
  const safeRadius =
    Number.isFinite(simRadius) && simRadius > 0 && simRadius <= 1e4
      ? simRadius
      : BOSS_MIN_VISUAL_RADIUS;
  if (safeRadius >= BOSS_MIN_VISUAL_RADIUS) {
    return Math.min(1e4, Math.round(safeRadius));
  }
  return Math.max(BOSS_MIN_VISUAL_RADIUS, Math.round(safeRadius * BOSS_VISUAL_RADIUS_SCALE));
}

/**
 * Tracks Boss walk-in progress below the top HUD and dedicated Boss HP bar.
 * By default `topHudBottomY` is the combined bottom edge of the top HUD + Boss HP bar (108px),
 * so a 44px-radius Boss reaches `fullyInFrame = true` at `simY >= 152` (top edge `152 - 44 = 108`).
 */
export function computeBossWalkInRenderY(
  simY: number,
  visualRadius: number,
  topHudBottomY = DEFAULT_BOSS_TOP_CLEAR_Y,
  out?: MutableBossWalkInLayout,
): BossWalkInLayout {
  const safeSimY = Number.isFinite(simY) ? clamp(simY, -1e6, 1e6) : BOSS_WALK_IN_START_Y;
  const safeVisualRadius =
    Number.isFinite(visualRadius) && visualRadius > 0 && visualRadius <= 1e4
      ? visualRadius
      : BOSS_MIN_VISUAL_RADIUS;
  const rawTopClearY = sanitizeFinite(topHudBottomY, DEFAULT_BOSS_TOP_CLEAR_Y);
  const safeTopClearY =
    Math.abs(rawTopClearY) <= 1e6 ? rawTopClearY : DEFAULT_BOSS_TOP_CLEAR_Y;

  const fullFrameY = safeTopClearY + safeVisualRadius;
  const span = Math.max(1, fullFrameY - BOSS_WALK_IN_START_Y);
  const entryProgress = clamp01((safeSimY - BOSS_WALK_IN_START_Y) / span);
  const fullyInFrame = safeSimY >= fullFrameY;
  const renderY = safeSimY;

  if (out != null && typeof out === 'object' && !Array.isArray(out)) {
    out.renderY = renderY;
    out.entryProgress = entryProgress;
    out.fullyInFrame = fullyInFrame;
    return out;
  }

  return {
    renderY,
    entryProgress,
    fullyInFrame,
  };
}

/**
 * [Commit #89K / R60-C3-1] Computes the dedicated Top Boss HP Bar alpha during Boss walk-in.
 * Keeps the upper-lane Boss completely unobstructed (`0`) while spawning and descending behind
 * the top HUD + Boss bar band (`simY = -r` through 60% of walk-in), smoothly fades in via
 * cubic smoothstep across `0.60 -> 1.0`, and locks to `1` once `entranceComplete === true`
 * or `simY >= engageY`.
 */
export function computeBossBarWalkInAlpha(
  simY: number,
  radius: number,
  engageY: number,
  entranceComplete?: boolean,
): number {
  if (entranceComplete === true) {
    return 1;
  }
  const safeRadius =
    Number.isFinite(radius) && radius > 0 ? Math.min(200, radius) : BOSS_MIN_VISUAL_RADIUS;
  const rawEngageY = sanitizeFinite(engageY, BOSS_WALK_IN_FULL_FRAME_Y);
  const safeEngageY = Math.abs(rawEngageY) <= 1e6 ? rawEngageY : BOSS_WALK_IN_FULL_FRAME_Y;
  const safeSimY = sanitizeFinite(simY, -safeRadius);
  if (safeSimY >= safeEngageY) {
    return 1;
  }
  const denom = Math.max(1, safeEngageY + safeRadius);
  const walkInProgress = clamp01((safeSimY + safeRadius) / denom);
  if (walkInProgress <= BOSS_BAR_WALK_IN_FADE_START) {
    return 0;
  }
  return smoothstep01(
    (walkInProgress - BOSS_BAR_WALK_IN_FADE_START) / (1 - BOSS_BAR_WALK_IN_FADE_START),
  );
}

/**
 * Computes a deterministic visual horizontal offset pushing non-boss grunts outward
 * from the Boss arrival corridor toward the side lanes (`±36..58px`, strictly clamped inside road walls).
 * Never displaces the Boss itself.
 */
export function computePartingVisualOffsetX(
  asherX: number,
  asherY: number,
  isBoss: boolean,
  corridorLaneX: number,
  warningIntensity: number,
  roadLeft = DEFAULT_BOSS_ROAD_LEFT,
  roadRight = DEFAULT_BOSS_ROAD_RIGHT,
  asherRadius = 17,
): number {
  if (isBoss) {
    return 0;
  }
  if (!Number.isFinite(warningIntensity) || warningIntensity <= 0) {
    return 0;
  }

  const intensity = clamp01(warningIntensity);
  const safeLeft = sanitizeFinite(roadLeft, DEFAULT_BOSS_ROAD_LEFT);
  const safeRight = sanitizeFinite(roadRight, DEFAULT_BOSS_ROAD_RIGHT);
  const roadBoundsValid =
    Math.abs(safeLeft) <= 1e6 && Math.abs(safeRight) <= 1e6 && safeRight > safeLeft;
  const left = roadBoundsValid ? safeLeft : DEFAULT_BOSS_ROAD_LEFT;
  const right = roadBoundsValid ? safeRight : DEFAULT_BOSS_ROAD_RIGHT;
  const roadWidth = right - left;
  if (!Number.isFinite(roadWidth) || roadWidth <= 2) {
    return 0;
  }

  const roadMidX = left * 0.5 + right * 0.5;
  const safeX = Number.isFinite(asherX) && Math.abs(asherX) <= 1e6 ? asherX : roadMidX;
  const safeY = Number.isFinite(asherY) && Math.abs(asherY) <= 1e6 ? asherY : 200;
  const safeCorridorX =
    Number.isFinite(corridorLaneX) && Math.abs(corridorLaneX) <= 1e6 ? corridorLaneX : roadMidX;

  // Grunts in the upper/mid arrival highway part cleanly; units right at the defense wall relax naturally.
  let yWeight = 1;
  if (safeY > PARTING_Y_FULL_END) {
    if (safeY >= PARTING_Y_FADE_END) {
      return 0;
    }
    yWeight = 1 - smoothstep01((safeY - PARTING_Y_FULL_END) / (PARTING_Y_FADE_END - PARTING_Y_FULL_END));
  }

  const dx = safeX - safeCorridorX;
  const absDx = Math.abs(dx);
  if (absDx >= PARTING_CORRIDOR_HALF_WIDTH) {
    return 0;
  }

  // Smooth lateral falloff: 58px at corridor center, ~37..54px inside Boss silhouette, 0 at corridor edge.
  const lateralWeight = 1 - smoothstep01(absDx / PARTING_CORRIDOR_HALF_WIDTH);

  // Deterministic outward side selection with zero vertical jitter as grunts march downward.
  let direction: number;
  if (dx > 0) {
    direction = 1;
  } else if (dx < 0) {
    direction = -1;
  } else {
    direction = safeCorridorX - left >= right - safeCorridorX ? -1 : 1;
  }

  const rawOffset = direction * PARTING_MAX_OFFSET_PX * lateralWeight * intensity * yWeight;
  if (rawOffset === 0) {
    return 0;
  }

  const safeRadius =
    Number.isFinite(asherRadius) && asherRadius > 0 && asherRadius <= 1e4 ? asherRadius : 17;
  const wallMargin = Math.min(Math.max(12, safeRadius), roadWidth * 0.25);
  const minX = left + wallMargin;
  const maxX = right - wallMargin;

  let clampedTargetX: number;
  if (rawOffset < 0) {
    const floorX = Math.max(left, Math.min(safeX, minX));
    clampedTargetX = Math.max(floorX, safeX + rawOffset);
  } else {
    const ceilX = Math.min(right, Math.max(safeX, maxX));
    clampedTargetX = Math.min(ceilX, safeX + rawOffset);
  }

  const finalOffset = clampedTargetX - safeX;
  return Number.isFinite(finalOffset) && finalOffset !== 0 ? finalOffset : 0;
}

export function getBossWarningLeadTicks(tidebringerId?: string, _tide = 5): number {
  return getTidebringerWarningLeadTicks(tidebringerId);
}

const MAX_BOSS_PENDING_SPAWN_SCAN = 4096;

function findIncomingBossPendingSpawn(
  pendingSpawns: readonly BossPendingSpawnInput[],
  tideTick: number,
  tide: number,
): BossPendingSpawnInput | null {
  if (pendingSpawns == null || typeof pendingSpawns !== 'object') {
    return null;
  }
  const rawLen = pendingSpawns.length;
  if (typeof rawLen !== 'number' || !Number.isFinite(rawLen) || !(rawLen > 0)) {
    return null;
  }
  const len = Math.min(Math.floor(rawLen), MAX_BOSS_PENDING_SPAWN_SCAN);
  if (len <= 0) {
    return null;
  }
  let best: BossPendingSpawnInput | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (let i = 0; i < len; i += 1) {
    const entry = pendingSpawns[i];
    if (
      entry == null ||
      typeof entry !== 'object' ||
      entry.spec == null ||
      typeof entry.spec !== 'object' ||
      entry.spec.isBoss !== true
    ) {
      continue;
    }
    const delta = entry.spawnAtTick - tideTick;
    if (delta >= 0 && delta < bestDelta) {
      best = entry;
      bestDelta = delta;
    }
  }
  if (best === null) {
    return null;
  }
  const leadTicks = getBossWarningLeadTicks(best.spec.tidebringerId, tide);
  return bestDelta <= leadTicks ? best : null;
}

function findUpcomingBossPendingSpawn(
  pendingSpawns: readonly BossPendingSpawnInput[],
  tideTick: number,
): BossPendingSpawnInput | null {
  if (pendingSpawns == null || typeof pendingSpawns !== 'object') {
    return null;
  }
  const rawLen = pendingSpawns.length;
  if (typeof rawLen !== 'number' || !Number.isFinite(rawLen) || !(rawLen > 0)) {
    return null;
  }
  const len = Math.min(Math.floor(rawLen), MAX_BOSS_PENDING_SPAWN_SCAN);
  if (len <= 0) {
    return null;
  }
  let best: BossPendingSpawnInput | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (let i = 0; i < len; i += 1) {
    const entry = pendingSpawns[i];
    if (
      entry == null ||
      typeof entry !== 'object' ||
      entry.spec == null ||
      typeof entry.spec !== 'object' ||
      entry.spec.isBoss !== true
    ) {
      continue;
    }
    const delta = entry.spawnAtTick - tideTick;
    if (delta >= 0 && delta < bestDelta) {
      best = entry;
      bestDelta = delta;
    }
  }
  return best;
}

function decayBoundedTimerMs(rawMs: number, dtMs: number, maxMs: number): number {
  if (!Number.isFinite(rawMs) || rawMs <= 0) {
    return 0;
  }
  const step = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  return Math.max(0, Math.min(rawMs, maxMs) - step);
}

function computePhaseCalloutAlpha(remainingMs: number): number {
  const boundedMs = decayBoundedTimerMs(remainingMs, 0, PHASE_CALLOUT_DURATION_MS);
  if (boundedMs <= 0) {
    return 0;
  }
  const elapsedMs = PHASE_CALLOUT_DURATION_MS - boundedMs;
  const fadeIn = clamp01((elapsedMs + 25) / 80);
  const fadeOut = clamp01(boundedMs / 300);
  return Math.min(fadeIn, fadeOut);
}

/**
 * Stateful, zero-GC hot-path Boss presentation controller.
 * Manages pre-arrival warning choreography, 2.5x colossal walk-in state,
 * center-corridor parting cues, top dedicated Boss HP bar with delayed trail & notches,
 * and phase-transition flash/callout/shattered-notch reactions.
 */
export class BossPresentationController {
  private readonly warningState: BossWarningState;
  private readonly walkInState: BossWalkInState;
  private readonly barState: BossBarState;
  private readonly state: BossPresentationState;
  private readonly walkInScratch: MutableBossWalkInLayout;
  private readonly lawTelegraphInputScratch: MutableAshencrownLawTelegraphInput;
  private readonly barProfileScratch: MutableBossFormVisualProfile;

  private lastTide: number | null = null;
  private lastTideTick = -1;
  private lastVisualTimeMs: number | null = null;
  private elapsedMs = 0;

  private warningHornFiredForTide: number | null = null;
  private warningHornFiredSpawnTick = -1;
  private readonly firedHornBossIds: number[] = [-1, -1, -1, -1];
  private firedHornBossCount = 0;
  private pendingHornAwaitingBossBind = false;
  private activeWarningPendingSpawnTick: number | null = null;
  private wasWarningActive = false;
  private warningElapsedMs = 0;
  private warningTimeMs = 0;
  private lastCorridorLaneX = DEFAULT_BOSS_CENTER_LANE_X;
  private lastWarningWalkInTaper = 1;

  private trackedBossId: number | null = null;
  private walkInCompletedBossId: number | null = null;
  private hadAliveBoss = false;
  private lastBossFormIndex: BossFormIndex = 1;
  private lastTriggeredPhaseForm: BossFormIndex = 1;
  private initialBoundFormWithoutReaction: BossFormIndex | null = null;
  private lastBossTidebringerId: string | undefined = undefined;
  private prevHpRatio = 1;
  private hpTrailRatio = 0;
  private hpTrailHoldMs = 0;
  private killDrainMsLeft = 0;

  private phaseFlashRemainingMs = 0;
  private phaseCalloutRemainingMs = 0;
  private phaseCalloutTextCache = '';
  private shatteredNotchRatio: number | null = null;
  private shatteredNotchRemainingMs = 0;
  private explicitShiftLatch = false;
  private awaitingSnapshotPhaseForm: BossFormIndex | null = null;
  private readonly pendingIncomingShifts: readonly MutablePendingIncomingShift[];
  private pendingIncomingShiftSeq = 0;

  private lastFlashEnabled = true;
  private lastFlashIntensity = 1;
  private lastReducedMotion = false;

  private cachedRawBossName = '';
  private cachedTidebringerId: string | undefined = undefined;
  private cachedDisplayName = GENERIC_BOSS_TITLE;
  private cachedSubtitle = GENERIC_BOSS_SUBTITLE;

  constructor() {
    const pendingIncomingShifts: MutablePendingIncomingShift[] = [];
    for (let i = 0; i < MAX_PENDING_INCOMING_SHIFTS; i += 1) {
      pendingIncomingShifts.push({
        bossId: null,
        fromForm: 1,
        toForm: 1,
        tidebringerId: undefined,
        seq: 0,
      });
    }
    this.pendingIncomingShifts = pendingIncomingShifts;

    this.walkInScratch = {
      renderY: 0,
      entryProgress: 0,
      fullyInFrame: false,
    };

    this.lawTelegraphInputScratch = {
      tidebringerId: undefined,
      formIndex: 1,
      hpRatio: 1,
      bossAlive: false,
      isEntering: false,
      phaseTransitionTicks: 0,
      lawCycleTicksLeft: undefined,
      lawCycleRemainingSec: undefined,
      nextLawKind: null,
    };

    this.barProfileScratch = createBossFormVisualProfileScratch();

    this.warningState = {
      warningActive: false,
      warningProgress: 0,
      warningIntensity: 0,
      edgePulseAlpha: 0,
      edgeColor: WARNING_EDGE_FLASH_COLOR,
      edgeIsSteady: false,
      bannerTitle: GENERIC_BOSS_TITLE,
      bannerSubtitle: GENERIC_BOSS_SUBTITLE,
      bannerAlpha: 0,
      bannerSlideOffsetY: -WARNING_BANNER_SLIDE_PX,
      justTriggeredWarningHorn: false,
      corridorLaneX: DEFAULT_BOSS_CENTER_LANE_X,
      corridorAlpha: 0,
      corridorColor: WARNING_CORRIDOR_FLASH_COLOR,
      chevronPhase: 0,
      ticksUntilSpawn: 0,
    };

    this.walkInState = {
      active: false,
      simY: 0,
      renderY: 0,
      visualRadius: BOSS_MIN_VISUAL_RADIUS,
      entryProgress: 0,
      fullyInFrame: false,
    };

    this.barState = {
      visible: false,
      alpha: 0,
      x: BOSS_BAR_X,
      y: BOSS_BAR_Y,
      width: BOSS_BAR_W,
      height: BOSS_BAR_H,
      panelY: BOSS_BAR_PANEL_Y,
      panelHeight: BOSS_BAR_PANEL_H,
      displayName: GENERIC_BOSS_TITLE,
      formIndex: 1,
      formLabel: FORM_PROFILES_FLASH[1].phaseBanner,
      profile: FORM_PROFILES_FLASH[1],
      hpRatio: 0,
      hpTrailRatio: 0,
      shieldRatio: 0,
      hpCurrent: 0,
      hpMax: 0,
      shieldCurrent: 0,
      shieldMax: 0,
      notches: EMPTY_NOTCHES,
      phaseFlashAlpha: 0,
      phaseFlashIsSteady: false,
      phaseBarFlashT: 0,
      phaseCalloutText: '',
      phaseCalloutAlpha: 0,
      justShiftedPhase: false,
      shatteredNotchRatio: null,
      shatteredNotchAlpha: 0,
      lawTelegraph: createAshencrownLawTelegraphScratch(),
    };

    this.state = {
      warning: this.warningState,
      walkIn: this.walkInState,
      bar: this.barState,
    };
  }

  reset(): void {
    this.lastTide = null;
    this.lastTideTick = -1;
    this.lastVisualTimeMs = null;
    this.elapsedMs = 0;

    this.warningHornFiredForTide = null;
    this.warningHornFiredSpawnTick = -1;
    this.clearFiredHornBossIds();
    this.activeWarningPendingSpawnTick = null;
    this.wasWarningActive = false;
    this.warningElapsedMs = 0;
    this.warningTimeMs = 0;
    this.lastCorridorLaneX = DEFAULT_BOSS_CENTER_LANE_X;
    this.lastWarningWalkInTaper = 1;

    this.trackedBossId = null;
    this.walkInCompletedBossId = null;
    this.hadAliveBoss = false;
    this.lastBossFormIndex = 1;
    this.lastTriggeredPhaseForm = 1;
    this.initialBoundFormWithoutReaction = null;
    this.lastBossTidebringerId = undefined;
    this.prevHpRatio = 1;
    this.hpTrailRatio = 0;
    this.hpTrailHoldMs = 0;
    this.killDrainMsLeft = 0;

    this.phaseFlashRemainingMs = 0;
    this.phaseCalloutRemainingMs = 0;
    this.phaseCalloutTextCache = '';
    this.shatteredNotchRatio = null;
    this.shatteredNotchRemainingMs = 0;
    this.explicitShiftLatch = false;
    this.awaitingSnapshotPhaseForm = null;
    this.clearPendingIncomingShift();

    this.cachedRawBossName = '';
    this.cachedTidebringerId = undefined;
    this.cachedDisplayName = GENERIC_BOSS_TITLE;
    this.cachedSubtitle = GENERIC_BOSS_SUBTITLE;

    this.warningState.bannerTitle = GENERIC_BOSS_TITLE;
    this.warningState.bannerSubtitle = GENERIC_BOSS_SUBTITLE;
    this.warningState.chevronPhase = 0;
    this.barState.displayName = GENERIC_BOSS_TITLE;

    this.resetWarningOutputs(DEFAULT_BOSS_CENTER_LANE_X);
    this.resetWalkInOutputs();
    this.resetBarOutputs();
  }

  getState(): BossPresentationState {
    return this.state;
  }

  /**
   * Immediately re-syncs active warning/bar colors and phase-flash outputs when [B] flash
   * accessibility changes while paused, in Armory, or during hitstop (zero allocations).
   */
  syncAccessibility(accessibility: BossFlashAccessibility): BossPresentationState {
    const hasA11y =
      accessibility != null && typeof accessibility === 'object' && !Array.isArray(accessibility);
    const flashEnabled = hasA11y && accessibility.flashEnabled === true;
    const safeIntensity = hasA11y
      ? accessibility.flashIntensity !== undefined
        ? resolveSafeFlashIntensity(accessibility.flashIntensity, 1)
        : flashEnabled
          ? 1
          : 0
      : 0;
    const flashIntensity = flashEnabled ? safeIntensity : 0;
    const reducedMotion =
      hasA11y && accessibility.reducedMotion !== undefined
        ? accessibility.reducedMotion === true
        : this.lastReducedMotion;
    const flashVisible = flashEnabled && flashIntensity > 0;
    const effectiveFlashVisible = flashVisible && !reducedMotion;
    this.lastFlashEnabled = flashEnabled;
    this.lastFlashIntensity = safeIntensity;
    this.lastReducedMotion = reducedMotion;

    const warning = this.warningState;
    const effectiveFi = effectiveFlashVisible ? flashIntensity : 0;
    if (warning.warningActive) {
      const walkInTaper = this.lastWarningWalkInTaper;
      const pulsePeriodSec = 1 / WARNING_PULSE_HZ;
      const pulseTimeSec =
        sanitizeVisualTimeSec(this.lastVisualTimeMs ?? this.warningTimeMs) % pulsePeriodSec;
      this.applyWarningFlashOutputs(
        walkInTaper,
        flashVisible,
        flashIntensity,
        pulseTimeSec,
        reducedMotion,
      );
      if (reducedMotion) {
        warning.chevronPhase = 0;
        warning.bannerSlideOffsetY = 0;
      }
    } else {
      this.applyHiddenWarningAccessibility(effectiveFlashVisible, effectiveFi);
    }

    const bar = this.barState;
    if (bar.visible) {
      bar.formIndex = this.lastBossFormIndex;
      bar.formLabel = getBossFormLabel(this.lastBossFormIndex, this.lastBossTidebringerId);
      bar.profile = this.resolveBarProfile(
        this.lastBossFormIndex,
        effectiveFi,
        this.lastBossTidebringerId,
      );
      this.syncPhaseOutputs(flashEnabled, flashIntensity);
    } else {
      const hiddenTbId = this.lastBossTidebringerId ?? this.cachedTidebringerId;
      bar.profile = this.resolveBarProfile(bar.formIndex, effectiveFi, hiddenTbId);
      bar.phaseFlashIsSteady = !effectiveFlashVisible;
    }

    return this.state;
  }

  private resolveBarProfile(
    formIndex: BossFormIndex,
    effectiveFlashIntensity: number,
    tidebringerId: string | undefined,
  ): BossFormVisualProfile {
    if (effectiveFlashIntensity <= 0) {
      return lookupFrozenBossFormVisualProfile(formIndex, false, tidebringerId);
    }
    if (effectiveFlashIntensity >= 1) {
      return lookupFrozenBossFormVisualProfile(formIndex, true, tidebringerId);
    }
    return fillBossFormVisualProfile(
      this.barProfileScratch,
      formIndex,
      effectiveFlashIntensity,
      tidebringerId,
    );
  }

  private clearFiredHornBossIds(): void {
    this.firedHornBossIds[0] = -1;
    this.firedHornBossIds[1] = -1;
    this.firedHornBossIds[2] = -1;
    this.firedHornBossIds[3] = -1;
    this.firedHornBossCount = 0;
    this.pendingHornAwaitingBossBind = false;
  }

  private hasFiredHornBossId(bossId: number): boolean {
    const count = this.firedHornBossCount;
    for (let i = 0; i < count; i += 1) {
      if (this.firedHornBossIds[i] === bossId) {
        return true;
      }
    }
    return false;
  }

  private recordFiredHornBossId(bossId: number): void {
    if (this.hasFiredHornBossId(bossId)) {
      return;
    }
    if (this.firedHornBossCount < this.firedHornBossIds.length) {
      this.firedHornBossIds[this.firedHornBossCount] = bossId;
      this.firedHornBossCount += 1;
    } else {
      this.firedHornBossIds[0] = this.firedHornBossIds[1]!;
      this.firedHornBossIds[1] = this.firedHornBossIds[2]!;
      this.firedHornBossIds[2] = this.firedHornBossIds[3]!;
      this.firedHornBossIds[3] = bossId;
    }
  }

  private clearPendingIncomingShift(): void {
    for (let i = 0; i < MAX_PENDING_INCOMING_SHIFTS; i += 1) {
      const slot = this.pendingIncomingShifts[i];
      if (slot === undefined) {
        continue;
      }
      slot.bossId = null;
      slot.fromForm = 1;
      slot.toForm = 1;
      slot.tidebringerId = undefined;
      slot.seq = 0;
    }
    this.pendingIncomingShiftSeq = 0;
  }

  /**
   * Explicitly notifies the controller of a Boss phase transition (e.g. from `boss_phase_change` SimEvent).
   * Safe to call alongside `update()` — duplicate transitions to the same `toForm` are automatically deduplicated.
   */
  onPhaseChange(
    fromForm: number,
    toForm: number,
    accessibility?: BossFlashAccessibility,
    tidebringerId?: string,
    bossId?: number,
  ): BossBarState {
    const normalizedFrom = normalizeBossFormIndex(fromForm);
    const normalizedTo = normalizeBossFormIndex(toForm);
    if (normalizedTo <= normalizedFrom) {
      return this.barState;
    }

    const scopedBossId = typeof bossId === 'number' && Number.isFinite(bossId) ? bossId : null;
    const isDistinctIncomingBoss = scopedBossId !== null && scopedBossId !== this.trackedBossId;
    if (isDistinctIncomingBoss) {
      // [R45-P1-3 / R47-C2-1 / R90-D1] Stage distinct incoming Boss shifts in a fixed 4-slot zero-GC pool
      // with monotonic oldest-first eviction (surviving arbitrary per-slot consumption without cursor drift).
      let matchedSlot: MutablePendingIncomingShift | null = null;
      let freeSlot: MutablePendingIncomingShift | null = null;
      let oldestSlot: MutablePendingIncomingShift | null = null;
      for (let i = 0; i < MAX_PENDING_INCOMING_SHIFTS; i += 1) {
        const slot = this.pendingIncomingShifts[i];
        if (slot === undefined) {
          continue;
        }
        if (slot.bossId === scopedBossId) {
          matchedSlot = slot;
          break;
        }
        if (freeSlot === null && slot.bossId === null) {
          freeSlot = slot;
        }
        if (slot.bossId !== null && (oldestSlot === null || slot.seq < oldestSlot.seq)) {
          oldestSlot = slot;
        }
      }

      if (matchedSlot !== null) {
        if (normalizedTo <= matchedSlot.toForm) {
          return this.barState;
        }
        matchedSlot.toForm = normalizedTo;
        if (tidebringerId !== undefined) {
          matchedSlot.tidebringerId = tidebringerId;
        }
        this.pendingIncomingShiftSeq += 1;
        matchedSlot.seq = this.pendingIncomingShiftSeq;
        return this.barState;
      }

      const targetSlot = freeSlot ?? oldestSlot;
      if (targetSlot !== null) {
        this.pendingIncomingShiftSeq += 1;
        targetSlot.bossId = scopedBossId;
        targetSlot.fromForm = normalizedFrom;
        targetSlot.toForm = normalizedTo;
        targetSlot.tidebringerId = tidebringerId;
        targetSlot.seq = this.pendingIncomingShiftSeq;
      }
      return this.barState;
    }

    // [R26-R4 / R11-3] Deduplicate repeat phase transitions, block regressions, and ignore phase events during kill-drain,
    // while allowing exactly one explicit onPhaseChange() when a Boss was first bound mid-form (formIndex > 1) without prior reaction.
    const isUnfiredInitialBoundForm =
      this.initialBoundFormWithoutReaction !== null &&
      normalizedTo === this.initialBoundFormWithoutReaction;
    if (
      (normalizedTo <= this.lastTriggeredPhaseForm && !isUnfiredInitialBoundForm) ||
      decayBoundedTimerMs(this.killDrainMsLeft, 0, BOSS_BAR_KILL_DRAIN_MS) > 0
    ) {
      return this.barState;
    }
    if (tidebringerId !== undefined) {
      this.lastBossTidebringerId = tidebringerId;
    }

    const hasA11y =
      accessibility != null && typeof accessibility === 'object' && !Array.isArray(accessibility);
    const flashEnabled =
      accessibility === undefined
        ? this.lastFlashEnabled === true
        : hasA11y && accessibility.flashEnabled === true;
    const safeIntensity =
      accessibility === undefined
        ? resolveSafeFlashIntensity(undefined, this.lastFlashIntensity)
        : hasA11y
          ? accessibility.flashIntensity !== undefined
            ? resolveSafeFlashIntensity(accessibility.flashIntensity, this.lastFlashIntensity)
            : flashEnabled
              ? resolveSafeFlashIntensity(undefined, this.lastFlashIntensity)
              : 0
          : 0;
    const flashIntensity = flashEnabled ? safeIntensity : 0;
    this.lastFlashEnabled = flashEnabled;
    this.lastFlashIntensity = safeIntensity;
    if (hasA11y && accessibility.reducedMotion !== undefined) {
      this.lastReducedMotion = accessibility.reducedMotion === true;
    }

    this.triggerPhaseReaction(
      normalizedFrom,
      normalizedTo,
      this.lastBossTidebringerId,
      flashEnabled,
      flashIntensity,
    );
    this.explicitShiftLatch = true;
    this.awaitingSnapshotPhaseForm = normalizedTo;
    return this.barState;
  }

  update(
    input: BossPresentationInput,
    dtMs?: number,
    accessibility?: BossFlashAccessibility,
  ): BossPresentationState {
    if (input == null || typeof input !== 'object' || Array.isArray(input)) {
      if (accessibility !== undefined) {
        this.syncAccessibility(accessibility);
      } else {
        this.lastFlashEnabled = false;
        this.lastFlashIntensity = 0;
      }
      this.resetWarningOutputs(DEFAULT_BOSS_CENTER_LANE_X);
      this.resetWalkInOutputs();
      this.resetBarOutputs();
      return this.state;
    }

    const safeTide = Math.trunc(sanitizeFinite(input.tide, 1));
    const safeTideTick = sanitizeFinite(input.tideTick, 0);

    const rawRoadLeft = sanitizeFinite(input.roadLeft, DEFAULT_BOSS_ROAD_LEFT);
    const rawRoadRight = sanitizeFinite(input.roadRight, DEFAULT_BOSS_ROAD_RIGHT);
    const roadBoundsValid =
      Math.abs(rawRoadLeft) <= 1e6 && Math.abs(rawRoadRight) <= 1e6 && rawRoadRight > rawRoadLeft;
    const roadLeft = roadBoundsValid ? rawRoadLeft : DEFAULT_BOSS_ROAD_LEFT;
    const roadRight = roadBoundsValid ? rawRoadRight : DEFAULT_BOSS_ROAD_RIGHT;
    const roadCenterX = roadLeft * 0.5 + roadRight * 0.5;

    // Detect tide changes or run restarts (tideTick rewound) and reset per-tide latches cleanly.
    if (
      this.lastTide !== null &&
      (safeTide !== this.lastTide || safeTideTick < this.lastTideTick)
    ) {
      this.resetForNewTide(roadCenterX);
    }
    this.lastTide = safeTide;
    this.lastTideTick = safeTideTick;

    // Resolve deterministic step delta & clock (capped <= 60_000ms per update so huge jumps never overflow accumulators).
    const MAX_BOSS_STEP_DT_MS = 60_000;
    const hasVisualTime =
      input.visualTimeMs !== undefined &&
      Number.isFinite(input.visualTimeMs) &&
      Math.abs(input.visualTimeMs) <= MAX_SAFE_VISUAL_TIME_MS;
    let effectiveDtMs: number;
    if (dtMs !== undefined) {
      effectiveDtMs = Math.min(MAX_BOSS_STEP_DT_MS, sanitizeDtMs(dtMs));
    } else if (input.dtMs !== undefined) {
      effectiveDtMs = Math.min(MAX_BOSS_STEP_DT_MS, sanitizeDtMs(input.dtMs));
    } else if (hasVisualTime) {
      const rawDelta =
        this.lastVisualTimeMs !== null
          ? sanitizeDtMs((input.visualTimeMs as number) - this.lastVisualTimeMs)
          : BOSS_FIXED_DT_MS;
      effectiveDtMs = rawDelta > 0 ? Math.min(MAX_BOSS_STEP_DT_MS, rawDelta) : 0;
    } else {
      effectiveDtMs = BOSS_FIXED_DT_MS;
    }
    this.lastVisualTimeMs = hasVisualTime ? (input.visualTimeMs as number) : null;
    this.elapsedMs = addFiniteMs(this.elapsedMs, effectiveDtMs);

    const hasA11y =
      accessibility != null && typeof accessibility === 'object' && !Array.isArray(accessibility);
    const flashEnabled =
      accessibility !== undefined
        ? hasA11y && accessibility.flashEnabled === true
        : input.flashEnabled !== undefined
          ? input.flashEnabled === true
          : true;
    const rawFlashIntensity =
      accessibility !== undefined
        ? hasA11y
          ? accessibility.flashIntensity !== undefined
            ? accessibility.flashIntensity
            : flashEnabled
              ? input.flashIntensity
              : 0
          : 0
        : input.flashIntensity;
    const safeIntensity = resolveSafeFlashIntensity(rawFlashIntensity, 1);
    const flashIntensity = flashEnabled ? safeIntensity : 0;
    const reducedMotion =
      (hasA11y && accessibility.reducedMotion !== undefined
        ? accessibility.reducedMotion
        : input.reducedMotion !== undefined
          ? input.reducedMotion
          : this.lastReducedMotion) === true;
    const flashVisible = flashEnabled && flashIntensity > 0;
    this.lastFlashEnabled = flashEnabled;
    this.lastFlashIntensity = safeIntensity;
    this.lastReducedMotion = reducedMotion;

    // 1. Evaluate Boss walk-in state (if an alive Boss is active).
    const rawActiveBoss = input.activeBoss;
    const activeBoss =
      rawActiveBoss != null && typeof rawActiveBoss === 'object' && !Array.isArray(rawActiveBoss)
        ? rawActiveBoss
        : null;
    const bossAlive = activeBoss !== null && sanitizeFinite(activeBoss.hp, 0) > 0;
    const rawEnteringBoss = input.enteringBoss;
    const enteringBoss =
      rawEnteringBoss != null &&
      typeof rawEnteringBoss === 'object' &&
      !Array.isArray(rawEnteringBoss)
        ? rawEnteringBoss
        : null;
    const enteringBossAlive = enteringBoss !== null && sanitizeFinite(enteringBoss.hp, 0) > 0;
    const walkInBoss = enteringBossAlive ? enteringBoss : bossAlive ? activeBoss : null;
    const walkInBossAlive = walkInBoss !== null;
    let activeBossIsEntering = false;
    let activeBossBarAlpha = 1;

    if (walkInBossAlive) {
      const hasRuleOverride = hasBossRuleOverride(walkInBoss);
      const defaultTopClearY = hasRuleOverride
        ? DEFAULT_RULE_OVERRIDE_BOSS_TOP_CLEAR_Y
        : DEFAULT_BOSS_TOP_CLEAR_Y;
      // [R55-C1-2] When an explicit enteringBoss drives walk-in (e.g. non-Law Ironspine entering while
      // Ashencrown's Law Badge sets topHudBottomY=130), use walkInBoss's own rule-override clearance so
      // entryProgress tapers smoothly to 1.0 on its exact simEngageY tick with zero 0.370->0 snap.
      const rawTopHudBottomY = sanitizeFinite(input.topHudBottomY, defaultTopClearY);
      const safeTopHudBottomY =
        Math.abs(rawTopHudBottomY) <= 1e6 ? rawTopHudBottomY : defaultTopClearY;
      const topClearY = enteringBossAlive ? defaultTopClearY : safeTopHudBottomY;
      const visualRadius = computeBossVisualRadius(walkInBoss.radius);
      const walk = computeBossWalkInRenderY(
        walkInBoss.y,
        visualRadius,
        topClearY,
        this.walkInScratch,
      );
      const safeSimY = sanitizeFinite(walkInBoss.y, 0);
      const safeSimRadius =
        Number.isFinite(walkInBoss.radius) && walkInBoss.radius > 0
          ? Math.min(200, walkInBoss.radius)
          : 0;
      const simEngageY = Math.max(BOSS_ENGAGE_Y, defaultTopClearY + safeSimRadius);
      // [R35-C1-1] Align walkIn.fullyInFrame with sim isBossEntering & rule-override topClearY (130px):
      // explicit entranceComplete === true marks fullyInFrame immediately; explicit entranceComplete === false
      // below simEngageY prevents premature walkInCompletedBossId latching even if a caller passes topHudBottomY=108.
      const isSimStillEntering = walkInBoss.entranceComplete === false && safeSimY < simEngageY;
      const fullyInFrame =
        walkInBoss.entranceComplete === true
          ? true
          : isSimStillEntering
            ? false
            : walk.fullyInFrame;
      let entryProgress = walk.entryProgress;
      if (fullyInFrame) {
        entryProgress = 1;
      } else if (isSimStillEntering) {
        const simSpan = Math.max(1, simEngageY - BOSS_WALK_IN_START_Y);
        const simProgress = clamp01((safeSimY - BOSS_WALK_IN_START_Y) / simSpan);
        entryProgress = Math.min(entryProgress, simProgress, 0.99);
      } else if (entryProgress >= 1) {
        entryProgress = 0.99;
      }
      this.walkInState.active = true;
      this.walkInState.simY = safeSimY;
      this.walkInState.renderY = walk.renderY;
      this.walkInState.visualRadius = visualRadius;
      this.walkInState.entryProgress = entryProgress;
      this.walkInState.fullyInFrame = fullyInFrame;
      if (fullyInFrame) {
        this.walkInCompletedBossId = walkInBoss.id;
      }
      if (bossAlive) {
        if (walkInBoss === activeBoss) {
          activeBossIsEntering = !fullyInFrame;
          const activeBarRadius = safeSimRadius > 0 ? safeSimRadius : visualRadius;
          const activeBarEngageY = Math.max(simEngageY, topClearY + visualRadius);
          activeBossBarAlpha =
            fullyInFrame || this.walkInCompletedBossId === activeBoss.id
              ? 1
              : computeBossBarWalkInAlpha(
                  safeSimY,
                  activeBarRadius,
                  activeBarEngageY,
                  activeBoss.entranceComplete,
                );
        } else {
          const activeHasRuleOverride = hasBossRuleOverride(activeBoss);
          const activeDefaultTopClearY = activeHasRuleOverride
            ? DEFAULT_RULE_OVERRIDE_BOSS_TOP_CLEAR_Y
            : DEFAULT_BOSS_TOP_CLEAR_Y;
          const activeTopClearY = activeDefaultTopClearY;
          const activeVisualRadius = computeBossVisualRadius(activeBoss.radius);
          const activeWalk = computeBossWalkInRenderY(
            activeBoss.y,
            activeVisualRadius,
            activeTopClearY,
            this.walkInScratch,
          );
          const activeSimY = sanitizeFinite(activeBoss.y, 0);
          const activeSimRadius =
            Number.isFinite(activeBoss.radius) && activeBoss.radius > 0
              ? Math.min(200, activeBoss.radius)
              : 0;
          const activeSimEngageY = Math.max(
            BOSS_ENGAGE_Y,
            activeDefaultTopClearY + activeSimRadius,
          );
          const activeSimStillEntering =
            activeBoss.entranceComplete === false && activeSimY < activeSimEngageY;
          const activeFullyInFrame =
            activeBoss.entranceComplete === true
              ? true
              : activeSimStillEntering
                ? false
                : activeWalk.fullyInFrame;
          activeBossIsEntering = !activeFullyInFrame;
          const activeBarRadius = activeSimRadius > 0 ? activeSimRadius : activeVisualRadius;
          const activeBarEngageY = Math.max(
            activeSimEngageY,
            activeTopClearY + activeVisualRadius,
          );
          activeBossBarAlpha =
            activeFullyInFrame || this.walkInCompletedBossId === activeBoss.id
              ? 1
              : computeBossBarWalkInAlpha(
                  activeSimY,
                  activeBarRadius,
                  activeBarEngageY,
                  activeBoss.entranceComplete,
                );
        }
      }
    } else {
      this.resetWalkInOutputs();
    }

    // 2. Evaluate Pre-Arrival Warning & Center-Corridor Parting Cue.
    const incomingPending = findIncomingBossPendingSpawn(
      input.pendingSpawns,
      safeTideTick,
      safeTide,
    );
    const pendingWarning = incomingPending !== null;
    const walkInWarning =
      walkInBossAlive &&
      !this.walkInState.fullyInFrame &&
      this.walkInCompletedBossId !== walkInBoss.id;
    const warningActive = pendingWarning || walkInWarning;

    const warning = this.warningState;
    warning.justTriggeredWarningHorn = false;

    if (warningActive) {
      const nextPendingSpawnTick = pendingWarning ? incomingPending.spawnAtTick : null;
      const isNewPendingBoss =
        nextPendingSpawnTick !== null &&
        nextPendingSpawnTick !== this.activeWarningPendingSpawnTick;

      if (!this.wasWarningActive) {
        this.warningElapsedMs = 0;
        this.warningTimeMs = 0;
      } else {
        this.warningTimeMs = addFiniteMs(this.warningTimeMs, effectiveDtMs);
        if (isNewPendingBoss) {
          this.warningElapsedMs = 0;
        }
      }
      this.warningElapsedMs = addFiniteMs(this.warningElapsedMs, effectiveDtMs);
      this.wasWarningActive = true;
      if (nextPendingSpawnTick !== null) {
        this.activeWarningPendingSpawnTick = nextPendingSpawnTick;
      }

      // [R49-C2-2 / R55-C1-1] Key warning horn deduplication on (tide, spawnAtTick) for pending Bosses
      // and a fixed zero-GC 4-slot firedHornBossIds table for co-entering Boss IDs so switching enteringBoss
      // across co-entering Bosses never double-fires a warning horn.
      if (pendingWarning) {
        if (this.warningHornFiredForTide !== safeTide) {
          this.clearFiredHornBossIds();
          this.warningHornFiredForTide = safeTide;
          this.warningHornFiredSpawnTick = incomingPending.spawnAtTick;
          this.pendingHornAwaitingBossBind = true;
          warning.justTriggeredWarningHorn = true;
        } else if (this.warningHornFiredSpawnTick !== incomingPending.spawnAtTick) {
          if (this.pendingHornAwaitingBossBind && walkInBossAlive && !this.walkInState.fullyInFrame) {
            this.recordFiredHornBossId(walkInBoss.id);
          }
          this.warningHornFiredSpawnTick = incomingPending.spawnAtTick;
          this.pendingHornAwaitingBossBind = true;
          warning.justTriggeredWarningHorn = true;
        }
      } else if (walkInBossAlive) {
        if (this.warningHornFiredForTide !== safeTide) {
          this.clearFiredHornBossIds();
          this.warningHornFiredForTide = safeTide;
          this.warningHornFiredSpawnTick = -1;
          this.recordFiredHornBossId(walkInBoss.id);
          warning.justTriggeredWarningHorn = true;
        } else if (!this.hasFiredHornBossId(walkInBoss.id)) {
          if (this.pendingHornAwaitingBossBind) {
            this.recordFiredHornBossId(walkInBoss.id);
            this.pendingHornAwaitingBossBind = false;
          } else {
            this.warningHornFiredSpawnTick = -1;
            this.recordFiredHornBossId(walkInBoss.id);
            warning.justTriggeredWarningHorn = true;
          }
        }
      }

      const rawName = pendingWarning ? incomingPending.spec.name : walkInBoss!.name;
      const tbId = pendingWarning
        ? incomingPending.spec.tidebringerId
        : walkInBoss!.tidebringerId;
      this.updateCachedIdentity(rawName, tbId);

      // Determine center-corridor lane X clamped safely inside road walls.
      const corridorMinX = roadLeft + BOSS_MIN_VISUAL_RADIUS;
      const corridorMaxX = roadRight - BOSS_MIN_VISUAL_RADIUS;
      let rawLaneX = this.lastCorridorLaneX;
      if (pendingWarning) {
        rawLaneX =
          incomingPending.laneX !== null && Number.isFinite(incomingPending.laneX)
            ? incomingPending.laneX
            : roadCenterX;
      } else if (walkInBossAlive && Number.isFinite(walkInBoss.x)) {
        rawLaneX = walkInBoss.x;
      }
      const corridorLaneX =
        corridorMinX <= corridorMaxX
          ? clamp(rawLaneX, corridorMinX, corridorMaxX)
          : roadCenterX;
      this.lastCorridorLaneX = corridorLaneX;

      let warningProgress: number;
      let ticksUntilSpawn: number;
      let ticksSinceWarningStart: number;
      let walkInTaper: number;
      let bannerWalkInTaper: number;
      let warningIntensity: number;
      let corridorAlpha: number;

      let activeLeadTicks = WARNING_LEAD_TICKS;
      if (pendingWarning) {
        ticksUntilSpawn = Math.max(0, incomingPending.spawnAtTick - safeTideTick);
        // [R49-C2-2 / R57-C1-1] Honor pure-data SSOT warningLeadTicks (T5/T10/T15=120, T20=90)
        // in strict lockstep with src/sim/tide.ts, and clamp denominator to spawnAtTick for short-lead Bosses.
        const resolvedLeadTicks = getBossWarningLeadTicks(
          incomingPending.spec.tidebringerId,
          safeTide,
        );
        const effectiveLeadTicks = Math.min(
          resolvedLeadTicks,
          Math.max(1, incomingPending.spawnAtTick),
        );
        activeLeadTicks = effectiveLeadTicks;
        warningProgress = clamp01(1 - ticksUntilSpawn / effectiveLeadTicks);
        ticksSinceWarningStart = Math.max(0, effectiveLeadTicks - ticksUntilSpawn);
        walkInTaper = 1;
        bannerWalkInTaper = 1;
        warningIntensity = smoothstep01(clamp01(0.25 + warningProgress * 0.95));
        corridorAlpha = clamp(0.35 + 0.55 * smoothstep01(warningProgress), 0, 0.9);
      } else {
        ticksUntilSpawn = 0;
        warningProgress = 1;
        activeLeadTicks = walkInBossAlive
          ? getBossWarningLeadTicks(walkInBoss.tidebringerId, safeTide)
          : WARNING_LEAD_TICKS;
        ticksSinceWarningStart = activeLeadTicks;
        const entryProgress = this.walkInState.entryProgress;
        walkInTaper = entryProgress <= 0.65 ? 1 : clamp01((1 - entryProgress) / 0.35);
        bannerWalkInTaper = clamp01((0.55 - entryProgress) / 0.4);
        warningIntensity = walkInTaper;
        corridorAlpha = 0.88 * walkInTaper;
      }

      // Banner slide/fade envelope: >= 1.8s full readability across the 2.0s pre-arrival span,
      // tapering smoothly across entryProgress [0.15, 0.55] before Boss descends into mid-screen.
      const fadeInT =
        ticksSinceWarningStart > activeLeadTicks * 0.08
          ? 1
          : clamp01(this.warningElapsedMs / WARNING_BANNER_FADE_IN_MS);
      const bannerAlpha = easeOutCubic(fadeInT) * bannerWalkInTaper;
      const bannerSlideOffsetY = reducedMotion
        ? 0
        : -WARNING_BANNER_SLIDE_PX * (1 - easeOutCubic(fadeInT));

      // Red pulsing edge vignette at 1.65 Hz (< 2.0 Hz WCAG 2.1 SC 2.3.1), ramping continuously from
      // steady 0.55 amber-crimson (0%) to full pulsing red (100%) with zero 0% -> 1% cliff.
      const pulsePeriodSec = 1 / WARNING_PULSE_HZ;
      const rawPulseMs = hasVisualTime ? (input.visualTimeMs as number) : this.warningTimeMs;
      const pulseTimeSec = sanitizeVisualTimeSec(rawPulseMs) % pulsePeriodSec;

      this.lastWarningWalkInTaper = walkInTaper;
      warning.warningActive = true;
      warning.warningProgress = warningProgress;
      warning.warningIntensity = warningIntensity;
      this.applyWarningFlashOutputs(
        walkInTaper,
        flashVisible,
        flashIntensity,
        pulseTimeSec,
        reducedMotion,
      );
      warning.bannerTitle = this.cachedDisplayName;
      warning.bannerSubtitle = this.cachedSubtitle;
      warning.bannerAlpha = bannerAlpha;
      warning.bannerSlideOffsetY = bannerSlideOffsetY;
      warning.corridorLaneX = corridorLaneX;
      warning.corridorAlpha = corridorAlpha;
      const chevronPeriodSec = 1 / WARNING_CHEVRON_SCROLL_SPEED;
      const rawChevronMs = hasVisualTime ? (input.visualTimeMs as number) : this.elapsedMs;
      warning.chevronPhase = reducedMotion
        ? 0
        : fract(
            (sanitizeVisualTimeSec(rawChevronMs) % chevronPeriodSec) *
              WARNING_CHEVRON_SCROLL_SPEED,
          );
      warning.ticksUntilSpawn = ticksUntilSpawn;
    } else {
      this.wasWarningActive = false;
      this.activeWarningPendingSpawnTick = null;
      this.pendingHornAwaitingBossBind = false;
      this.warningElapsedMs = 0;
      this.warningTimeMs = 0;
      this.lastWarningWalkInTaper = 1;
      this.resetWarningOutputs(this.lastCorridorLaneX);
    }

    // 3. Evaluate Dedicated Top Boss HP Bar, Delayed Damage Trail, and Phase-Switch Reaction.
    const upcomingBossPending =
      !bossAlive &&
      !this.hadAliveBoss &&
      decayBoundedTimerMs(this.killDrainMsLeft, 0, BOSS_BAR_KILL_DRAIN_MS) <= 0
        ? (incomingPending ?? findUpcomingBossPendingSpawn(input.pendingSpawns, safeTideTick))
        : null;
    this.updateBossBar(
      activeBoss,
      bossAlive,
      effectiveDtMs,
      flashEnabled,
      flashIntensity,
      upcomingBossPending,
      activeBossIsEntering,
      activeBossBarAlpha,
    );

    return this.state;
  }

  private applyWarningFlashOutputs(
    walkInTaper: number,
    flashVisible: boolean,
    flashIntensity: number,
    pulseTimeSec: number,
    reducedMotion: boolean,
  ): void {
    const warning = this.warningState;
    if (!flashVisible || reducedMotion) {
      warning.edgeIsSteady = true;
      warning.edgeColor = WARNING_EDGE_STEADY_COLOR;
      warning.edgePulseAlpha = WARNING_STEADY_ALPHA * walkInTaper;
      warning.corridorColor = WARNING_CORRIDOR_STEADY_COLOR;
      return;
    }

    const fi = clamp01(flashIntensity);
    const pulse01 = 0.5 + 0.5 * Math.sin(TWO_PI * WARNING_PULSE_HZ * pulseTimeSec);
    const fullPulseAlpha = 0.18 + 0.52 * pulse01;
    const baseAlpha =
      fi >= 1
        ? fullPulseAlpha
        : WARNING_STEADY_ALPHA + (fullPulseAlpha - WARNING_STEADY_ALPHA) * fi;
    warning.edgeIsSteady = false;
    warning.edgePulseAlpha = baseAlpha * walkInTaper;
    warning.edgeColor =
      fi >= 1
        ? WARNING_EDGE_FLASH_COLOR
        : lerpHexRgbMonotonic(WARNING_EDGE_STEADY_COLOR, WARNING_EDGE_FLASH_COLOR, fi);
    warning.corridorColor =
      fi >= 1
        ? WARNING_CORRIDOR_FLASH_COLOR
        : lerpHexRgbMonotonic(WARNING_CORRIDOR_STEADY_COLOR, WARNING_CORRIDOR_FLASH_COLOR, fi);
  }

  private updateCachedIdentity(rawName: string, tidebringerId?: string): void {
    if (rawName === this.cachedRawBossName && tidebringerId === this.cachedTidebringerId) {
      return;
    }
    this.cachedRawBossName = rawName;
    this.cachedTidebringerId = tidebringerId;
    this.cachedDisplayName = formatBossDisplayName(rawName, tidebringerId);
    this.cachedSubtitle = formatBossWarningSubtitle(rawName, tidebringerId);
  }

  private triggerPhaseReaction(
    _fromForm: BossFormIndex,
    toForm: BossFormIndex,
    tidebringerId: string | undefined,
    flashEnabled: boolean,
    flashIntensity: number,
  ): void {
    const flashVisible = flashEnabled && flashIntensity > 0 && !this.lastReducedMotion;
    this.lastBossFormIndex = toForm;
    this.lastTriggeredPhaseForm = toForm;
    this.initialBoundFormWithoutReaction = null;
    this.phaseFlashRemainingMs = PHASE_FLASH_DURATION_MS;
    this.phaseCalloutRemainingMs = PHASE_CALLOUT_DURATION_MS;
    this.phaseCalloutTextCache = getBossPhaseCallout(toForm, tidebringerId);

    const activeNotches =
      tidebringerId !== undefined ? getBossPhaseNotches(tidebringerId) : this.barState.notches;
    const notchIndex = toForm - 2;
    let shattered: number | null = null;
    if (notchIndex >= 0) {
      if (notchIndex < activeNotches.length) {
        shattered = activeNotches[notchIndex] ?? null;
      } else if (notchIndex < DEFAULT_TIDEBRINGER_NOTCHES.length) {
        shattered = DEFAULT_TIDEBRINGER_NOTCHES[notchIndex] ?? null;
      }
    }
    this.shatteredNotchRatio = shattered;
    this.shatteredNotchRemainingMs = shattered !== null ? SHATTERED_NOTCH_BURST_MS : 0;

    const bar = this.barState;
    bar.formIndex = toForm;
    bar.formLabel = getBossFormLabel(toForm, tidebringerId);
    bar.profile = this.resolveBarProfile(
      toForm,
      flashVisible ? clamp01(flashIntensity) : 0,
      tidebringerId,
    );
    bar.justShiftedPhase = true;
    resetAshencrownLawTelegraphState(bar.lawTelegraph);
    this.syncPhaseOutputs(flashEnabled, flashIntensity);
  }

  private syncPhaseOutputs(flashEnabled: boolean, flashIntensity: number): void {
    const bar = this.barState;
    const flashVisible = flashEnabled && flashIntensity > 0 && !this.lastReducedMotion;
    this.phaseFlashRemainingMs = decayBoundedTimerMs(
      this.phaseFlashRemainingMs,
      0,
      PHASE_FLASH_DURATION_MS,
    );
    this.phaseCalloutRemainingMs = decayBoundedTimerMs(
      this.phaseCalloutRemainingMs,
      0,
      PHASE_CALLOUT_DURATION_MS,
    );
    this.shatteredNotchRemainingMs = decayBoundedTimerMs(
      this.shatteredNotchRemainingMs,
      0,
      SHATTERED_NOTCH_BURST_MS,
    );

    if (this.phaseFlashRemainingMs > 0) {
      const flashRatio = clamp01(this.phaseFlashRemainingMs / PHASE_FLASH_DURATION_MS);
      // [R49-C3-2] Smoothly decay steady baseline with flashRatio and ramp monotonically across 0%..100%
      // to eliminate the 64.7x 0%->1% cliff, 0%>50% inversion, and 420ms hard snap.
      const steadyAlpha = PHASE_FLASH_STEADY_ALPHA * flashRatio;
      if (flashVisible) {
        const fi = clamp01(flashIntensity);
        bar.phaseFlashAlpha =
          steadyAlpha + (PHASE_FLASH_MAX_ALPHA - PHASE_FLASH_STEADY_ALPHA) * flashRatio * fi;
        bar.phaseBarFlashT = flashRatio * fi;
        bar.phaseFlashIsSteady = false;
      } else {
        bar.phaseFlashAlpha = steadyAlpha;
        bar.phaseBarFlashT = 0;
        bar.phaseFlashIsSteady = true;
      }
    } else {
      bar.phaseFlashAlpha = 0;
      bar.phaseBarFlashT = 0;
      bar.phaseFlashIsSteady = false;
    }

    if (this.phaseCalloutRemainingMs > 0) {
      bar.phaseCalloutText = this.phaseCalloutTextCache;
      bar.phaseCalloutAlpha = computePhaseCalloutAlpha(this.phaseCalloutRemainingMs);
    } else {
      bar.phaseCalloutText = '';
      bar.phaseCalloutAlpha = 0;
    }

    bar.shatteredNotchRatio = this.shatteredNotchRatio;
    bar.shatteredNotchAlpha =
      this.shatteredNotchRemainingMs > 0
        ? clamp01(this.shatteredNotchRemainingMs / SHATTERED_NOTCH_BURST_MS)
        : 0;
  }

  private updateBossBar(
    activeBoss: BossSnapshot | null,
    bossAlive: boolean,
    dtMs: number,
    flashEnabled: boolean,
    flashIntensity: number,
    upcomingBossPending: BossPendingSpawnInput | null = null,
    activeBossIsEntering = !this.walkInState.fullyInFrame,
    activeBossBarAlpha = 1,
  ): void {
    const bar = this.barState;
    const flashVisible = flashEnabled && flashIntensity > 0 && !this.lastReducedMotion;
    const effectiveFlashIntensity = flashVisible ? clamp01(flashIntensity) : 0;

    if (bossAlive && activeBoss !== null) {
      const hpMax = Math.max(1, sanitizeFinite(activeBoss.maxHp, 1));
      const hpCurrent = clamp(sanitizeFinite(activeBoss.hp, 0), 0, hpMax);
      const hpRatio = clamp01(hpCurrent / hpMax);

      const shieldMax = Math.max(0, sanitizeFinite(activeBoss.maxShield, 0));
      const rawShield = Math.max(0, sanitizeFinite(activeBoss.shield, 0));
      const shieldCurrent = shieldMax > 0 ? clamp(rawShield, 0, shieldMax) : rawShield;
      const shieldRatio = shieldMax > 0 ? clamp01(shieldCurrent / shieldMax) : 0;

      const formIndex = normalizeBossFormIndex(activeBoss.formIndex);
      const tbId = activeBoss.tidebringerId;
      this.updateCachedIdentity(activeBoss.name, tbId);

      const isNewBoss = this.trackedBossId !== activeBoss.id;
      let consumeExplicitShift = false;
      let shiftedThisTick = false;

      if (isNewBoss) {
        let matchedPendingIncoming = false;
        let pendingFrom: BossFormIndex = 1;
        let pendingTo: BossFormIndex = 1;
        let pendingTbId: string | undefined = undefined;
        for (let i = 0; i < MAX_PENDING_INCOMING_SHIFTS; i += 1) {
          const slot = this.pendingIncomingShifts[i];
          if (slot !== undefined && slot.bossId === activeBoss.id) {
            matchedPendingIncoming = true;
            pendingFrom = slot.fromForm;
            pendingTo = slot.toForm;
            pendingTbId = slot.tidebringerId;
            // [R90-D1] Consume ONLY the matched slot so concurrent Boss #3's staged shift survives
            slot.bossId = null;
            slot.fromForm = 1;
            slot.toForm = 1;
            slot.tidebringerId = undefined;
            slot.seq = 0;
            break;
          }
        }

        this.trackedBossId = activeBoss.id;
        this.hadAliveBoss = true;
        this.killDrainMsLeft = 0;
        this.lastBossFormIndex = formIndex;
        this.lastBossTidebringerId = tbId;
        this.prevHpRatio = hpRatio;
        this.hpTrailRatio = hpRatio;
        this.hpTrailHoldMs = 0;
        this.explicitShiftLatch = false;

        if (matchedPendingIncoming) {
          // [R45-P1-3] Fire staged incoming Boss phase reaction on frame-0 bind using authoritative Boss identity & form
          const effectiveToForm: BossFormIndex = formIndex > pendingTo ? formIndex : pendingTo;
          const effectiveTbId = tbId ?? pendingTbId;
          this.triggerPhaseReaction(
            pendingFrom,
            effectiveToForm,
            effectiveTbId,
            flashEnabled,
            flashIntensity,
          );
          this.awaitingSnapshotPhaseForm = formIndex < effectiveToForm ? effectiveToForm : null;
          shiftedThisTick = true;
        } else {
          // [R29-R3] Unconditionally clear stale/late phase-switch latch & VFX whenever a new Boss binds (even after kill-drain trackedBossId === null)
          bar.justShiftedPhase = false;
          this.lastTriggeredPhaseForm = formIndex;
          this.initialBoundFormWithoutReaction = formIndex > 1 ? formIndex : null;
          this.awaitingSnapshotPhaseForm = null;
          this.phaseFlashRemainingMs = 0;
          this.phaseCalloutRemainingMs = 0;
          this.phaseCalloutTextCache = '';
          this.shatteredNotchRatio = null;
          this.shatteredNotchRemainingMs = 0;
        }
      } else {
        // [R90-D1] Keep pendingIncomingShifts intact while tracked Boss A stays alive so concurrent Boss B's staged shift survives until takeover
        consumeExplicitShift = this.explicitShiftLatch;
        this.explicitShiftLatch = false;
        bar.justShiftedPhase = consumeExplicitShift;

        this.hadAliveBoss = true;
        this.killDrainMsLeft = 0;
        this.lastBossTidebringerId = tbId;

        const tookDamage = hpRatio < this.prevHpRatio - 1e-6;
        if (tookDamage) {
          if (this.prevHpRatio > this.hpTrailRatio) {
            this.hpTrailRatio = this.prevHpRatio;
          }
          this.hpTrailHoldMs = BOSS_HP_TRAIL_HOLD_MS;
        } else if (hpRatio > this.hpTrailRatio) {
          this.hpTrailRatio = hpRatio;
          this.hpTrailHoldMs = 0;
        } else {
          const holdMs = decayBoundedTimerMs(this.hpTrailHoldMs, 0, BOSS_HP_TRAIL_HOLD_MS);
          if (this.hpTrailRatio > hpRatio && dtMs > 0) {
            if (holdMs > 0) {
              if (dtMs <= holdMs) {
                this.hpTrailHoldMs = decayBoundedTimerMs(holdMs, dtMs, BOSS_HP_TRAIL_HOLD_MS);
              } else {
                const decayMs = dtMs - holdMs;
                this.hpTrailHoldMs = 0;
                this.hpTrailRatio = Math.max(
                  hpRatio,
                  this.hpTrailRatio - BOSS_HP_TRAIL_DECAY_PER_SEC * (decayMs * 0.001),
                );
              }
            } else {
              this.hpTrailHoldMs = 0;
              this.hpTrailRatio = Math.max(
                hpRatio,
                this.hpTrailRatio - BOSS_HP_TRAIL_DECAY_PER_SEC * (dtMs * 0.001),
              );
            }
          } else {
            this.hpTrailHoldMs = decayBoundedTimerMs(holdMs, dtMs, BOSS_HP_TRAIL_HOLD_MS);
          }
        }
        this.prevHpRatio = hpRatio;

        if (formIndex > this.lastBossFormIndex && formIndex > this.lastTriggeredPhaseForm) {
          this.triggerPhaseReaction(
            this.lastBossFormIndex,
            formIndex,
            tbId,
            flashEnabled,
            flashIntensity,
          );
          shiftedThisTick = true;
        }
      }

      // [R26-R4 / R140-3] Preserve frame-0 peak when a shift happens on this tick (dtMs = 0 still sanitizes & clamps).
      const phaseDecayDtMs = !shiftedThisTick && !consumeExplicitShift && dtMs > 0 ? dtMs : 0;
      this.phaseFlashRemainingMs = decayBoundedTimerMs(
        this.phaseFlashRemainingMs,
        phaseDecayDtMs,
        PHASE_FLASH_DURATION_MS,
      );
      this.phaseCalloutRemainingMs = decayBoundedTimerMs(
        this.phaseCalloutRemainingMs,
        phaseDecayDtMs,
        PHASE_CALLOUT_DURATION_MS,
      );
      this.shatteredNotchRemainingMs = decayBoundedTimerMs(
        this.shatteredNotchRemainingMs,
        phaseDecayDtMs,
        SHATTERED_NOTCH_BURST_MS,
      );

      // [R47-C2-1] While awaiting a lagging snapshot to catch up to an explicitly triggered phase shift,
      // keep HUD form, label, profile, accessibility cache, and law telegraph aligned to that triggered form;
      // clear the floor as soon as activeBoss.formIndex catches up so subsequent explicit snapshot form changes stay honored.
      if (this.awaitingSnapshotPhaseForm !== null && formIndex >= this.awaitingSnapshotPhaseForm) {
        this.awaitingSnapshotPhaseForm = null;
      }
      const effectiveFormIndex: BossFormIndex =
        this.awaitingSnapshotPhaseForm !== null && this.awaitingSnapshotPhaseForm > formIndex
          ? this.awaitingSnapshotPhaseForm
          : formIndex;
      this.lastBossFormIndex = effectiveFormIndex;

      bar.visible = true;
      bar.alpha = clamp01(activeBossBarAlpha);
      bar.displayName = this.cachedDisplayName;
      bar.formIndex = effectiveFormIndex;
      bar.formLabel = getBossFormLabel(effectiveFormIndex, tbId);
      bar.profile = this.resolveBarProfile(effectiveFormIndex, effectiveFlashIntensity, tbId);
      bar.hpRatio = hpRatio;
      bar.hpTrailRatio = clamp(this.hpTrailRatio, hpRatio, 1);
      bar.shieldRatio = shieldRatio;
      bar.hpCurrent = hpCurrent;
      bar.hpMax = hpMax;
      bar.shieldCurrent = shieldCurrent;
      bar.shieldMax = shieldMax;
      bar.notches = getBossPhaseNotches(tbId);
      const ltIn = this.lawTelegraphInputScratch;
      ltIn.tidebringerId = tbId;
      ltIn.formIndex = effectiveFormIndex;
      ltIn.hpRatio = hpRatio;
      ltIn.bossAlive = true;
      // [R34-4 / R35-C1-1 / R54-C1-1] Keep activeBoss law telegraph aligned with activeBoss's own entrance state
      // even when a distinct enteringBoss drives walkInState & warning presentation.
      ltIn.isEntering = activeBossIsEntering;
      ltIn.phaseTransitionTicks = sanitizeFinite(activeBoss.phaseTransitionTicks, 0);
      ltIn.lawCycleTicksLeft = activeBoss.lawCycleTicksLeft;
      ltIn.lawCycleRemainingSec = undefined;
      ltIn.nextLawKind = activeBoss.nextLawKind ?? null;
      fillAshencrownLawTelegraph(bar.lawTelegraph, ltIn);
      this.syncPhaseOutputs(flashEnabled, flashIntensity);
      return;
    }

    // Boss defeated or absent: perform brief 350ms drain-out if a Boss was just killed.
    // [R84-F6] Preserve staged incoming-Boss phase shifts across active kill-drain frames so an incoming Boss
    // binding mid-drain still triggers its frame-0 phase reaction; clear once kill-drain completes or when idle.
    this.explicitShiftLatch = false;
    this.awaitingSnapshotPhaseForm = null;
    this.initialBoundFormWithoutReaction = null;
    bar.justShiftedPhase = false;
    if (this.hadAliveBoss) {
      this.hadAliveBoss = false;
      this.killDrainMsLeft = BOSS_BAR_KILL_DRAIN_MS;
      if (this.prevHpRatio > this.hpTrailRatio) {
        this.hpTrailRatio = this.prevHpRatio;
      }
      this.hpTrailHoldMs = 0;
      this.prevHpRatio = 0;

      // [R26-R4] Clear residual phase-switch flash, callout, and notch burst immediately on Boss death kill-drain
      this.phaseFlashRemainingMs = 0;
      this.phaseCalloutRemainingMs = 0;
      this.phaseCalloutTextCache = '';
      this.shatteredNotchRatio = null;
      this.shatteredNotchRemainingMs = 0;
      bar.justShiftedPhase = false;

      bar.visible = true;
      bar.alpha = 1;
      bar.formIndex = this.lastBossFormIndex;
      bar.formLabel = getBossFormLabel(this.lastBossFormIndex, this.lastBossTidebringerId);
      bar.hpRatio = 0;
      bar.hpCurrent = 0;
      bar.hpTrailRatio = clamp01(this.hpTrailRatio);
      bar.shieldRatio = 0;
      bar.shieldCurrent = 0;
      bar.profile = this.resolveBarProfile(
        this.lastBossFormIndex,
        effectiveFlashIntensity,
        this.lastBossTidebringerId,
      );
      resetAshencrownLawTelegraphState(bar.lawTelegraph);
      this.syncPhaseOutputs(flashEnabled, flashIntensity);
      return;
    }

    const prevKillDrainMs = decayBoundedTimerMs(this.killDrainMsLeft, 0, BOSS_BAR_KILL_DRAIN_MS);
    if (prevKillDrainMs > 0) {
      this.killDrainMsLeft = decayBoundedTimerMs(prevKillDrainMs, dtMs, BOSS_BAR_KILL_DRAIN_MS);
      this.hpTrailRatio = Math.max(
        0,
        this.hpTrailRatio - BOSS_BAR_KILL_TRAIL_DECAY_PER_SEC * (dtMs * 0.001),
      );
      this.phaseFlashRemainingMs = decayBoundedTimerMs(
        this.phaseFlashRemainingMs,
        dtMs,
        PHASE_FLASH_DURATION_MS,
      );
      this.phaseCalloutRemainingMs = decayBoundedTimerMs(
        this.phaseCalloutRemainingMs,
        dtMs,
        PHASE_CALLOUT_DURATION_MS,
      );
      this.shatteredNotchRemainingMs = decayBoundedTimerMs(
        this.shatteredNotchRemainingMs,
        dtMs,
        SHATTERED_NOTCH_BURST_MS,
      );

      if (this.killDrainMsLeft > 0) {
        bar.visible = true;
        bar.alpha = clamp01(this.killDrainMsLeft / BOSS_BAR_KILL_DRAIN_MS);
        bar.formIndex = this.lastBossFormIndex;
        bar.formLabel = getBossFormLabel(this.lastBossFormIndex, this.lastBossTidebringerId);
        bar.hpRatio = 0;
        bar.hpCurrent = 0;
        bar.hpTrailRatio = clamp01(this.hpTrailRatio);
        bar.shieldRatio = 0;
        bar.shieldCurrent = 0;
        bar.profile = this.resolveBarProfile(
          this.lastBossFormIndex,
          effectiveFlashIntensity,
          this.lastBossTidebringerId,
        );
        resetAshencrownLawTelegraphState(bar.lawTelegraph);
        this.syncPhaseOutputs(flashEnabled, flashIntensity);
        return;
      }

      this.trackedBossId = null;
      this.walkInCompletedBossId = null;
      this.lastBossFormIndex = 1;
      this.lastTriggeredPhaseForm = 1;
      this.initialBoundFormWithoutReaction = null;
      this.explicitShiftLatch = false;
      this.awaitingSnapshotPhaseForm = null;
      this.clearPendingIncomingShift();
      this.lastBossTidebringerId = undefined;
      this.shatteredNotchRatio = null;
      this.shatteredNotchRemainingMs = 0;
      this.phaseFlashRemainingMs = 0;
      this.phaseCalloutRemainingMs = 0;
      this.phaseCalloutTextCache = '';
      this.resetBarOutputs();
      return;
    }

    if (this.killDrainMsLeft !== 0) {
      this.killDrainMsLeft = 0;
      this.trackedBossId = null;
      this.walkInCompletedBossId = null;
      this.lastBossFormIndex = 1;
      this.lastTriggeredPhaseForm = 1;
      this.initialBoundFormWithoutReaction = null;
      this.lastBossTidebringerId = undefined;
      this.shatteredNotchRatio = null;
      this.phaseCalloutTextCache = '';
    }
    this.hpTrailHoldMs = 0;
    this.phaseFlashRemainingMs = 0;
    this.phaseCalloutRemainingMs = 0;
    this.shatteredNotchRemainingMs = 0;
    this.clearPendingIncomingShift();
    this.resetBarOutputs();
    if (upcomingBossPending !== null) {
      const tbId = upcomingBossPending.spec.tidebringerId;
      this.updateCachedIdentity(upcomingBossPending.spec.name, tbId);
      bar.displayName = this.cachedDisplayName;
      bar.formIndex = 1;
      bar.formLabel = getBossFormLabel(1, tbId);
      bar.profile = this.resolveBarProfile(1, effectiveFlashIntensity, tbId);
      bar.notches = getBossPhaseNotches(tbId);
    } else {
      bar.displayName = GENERIC_BOSS_TITLE;
    }
  }

  private resetForNewTide(roadCenterX: number): void {
    this.warningHornFiredForTide = null;
    this.warningHornFiredSpawnTick = -1;
    this.clearFiredHornBossIds();
    this.activeWarningPendingSpawnTick = null;
    this.wasWarningActive = false;
    this.warningElapsedMs = 0;
    this.warningTimeMs = 0;
    this.lastCorridorLaneX = roadCenterX;

    this.trackedBossId = null;
    this.walkInCompletedBossId = null;
    this.hadAliveBoss = false;
    this.lastBossFormIndex = 1;
    this.lastTriggeredPhaseForm = 1;
    this.initialBoundFormWithoutReaction = null;
    this.lastBossTidebringerId = undefined;
    this.prevHpRatio = 1;
    this.hpTrailRatio = 0;
    this.hpTrailHoldMs = 0;
    this.killDrainMsLeft = 0;

    this.phaseFlashRemainingMs = 0;
    this.phaseCalloutRemainingMs = 0;
    this.phaseCalloutTextCache = '';
    this.shatteredNotchRatio = null;
    this.shatteredNotchRemainingMs = 0;
    this.explicitShiftLatch = false;
    this.awaitingSnapshotPhaseForm = null;
    this.clearPendingIncomingShift();

    this.cachedRawBossName = '';
    this.cachedTidebringerId = undefined;
    this.cachedDisplayName = GENERIC_BOSS_TITLE;
    this.cachedSubtitle = GENERIC_BOSS_SUBTITLE;

    this.warningState.bannerTitle = GENERIC_BOSS_TITLE;
    this.warningState.bannerSubtitle = GENERIC_BOSS_SUBTITLE;
    this.warningState.chevronPhase = 0;
    this.barState.displayName = GENERIC_BOSS_TITLE;

    this.resetWarningOutputs(roadCenterX);
    this.resetWalkInOutputs();
    this.resetBarOutputs();
  }

  private applyHiddenWarningAccessibility(
    effectiveFlashVisible: boolean,
    effectiveFi: number,
  ): void {
    const warning = this.warningState;
    if (!effectiveFlashVisible) {
      warning.edgeIsSteady = true;
      warning.edgeColor = WARNING_EDGE_STEADY_COLOR;
      warning.corridorColor = WARNING_CORRIDOR_STEADY_COLOR;
      return;
    }
    const fi = clamp01(effectiveFi);
    warning.edgeIsSteady = false;
    warning.edgeColor =
      fi >= 1
        ? WARNING_EDGE_FLASH_COLOR
        : lerpHexRgbMonotonic(WARNING_EDGE_STEADY_COLOR, WARNING_EDGE_FLASH_COLOR, fi);
    warning.corridorColor =
      fi >= 1
        ? WARNING_CORRIDOR_FLASH_COLOR
        : lerpHexRgbMonotonic(WARNING_CORRIDOR_STEADY_COLOR, WARNING_CORRIDOR_FLASH_COLOR, fi);
  }

  private resetWarningOutputs(corridorLaneX: number): void {
    this.lastWarningWalkInTaper = 1;
    const warning = this.warningState;
    const effectiveFlashVisible =
      this.lastFlashEnabled && this.lastFlashIntensity > 0 && !this.lastReducedMotion;
    const effectiveFi = effectiveFlashVisible ? clamp01(this.lastFlashIntensity) : 0;
    warning.warningActive = false;
    warning.warningProgress = 0;
    warning.warningIntensity = 0;
    warning.edgePulseAlpha = 0;
    this.applyHiddenWarningAccessibility(effectiveFlashVisible, effectiveFi);
    warning.bannerAlpha = 0;
    warning.bannerSlideOffsetY = -WARNING_BANNER_SLIDE_PX;
    warning.justTriggeredWarningHorn = false;
    warning.corridorLaneX = corridorLaneX;
    warning.corridorAlpha = 0;
    warning.ticksUntilSpawn = 0;
  }

  private resetWalkInOutputs(): void {
    const walkIn = this.walkInState;
    walkIn.active = false;
    walkIn.simY = 0;
    walkIn.renderY = 0;
    walkIn.visualRadius = BOSS_MIN_VISUAL_RADIUS;
    walkIn.entryProgress = 0;
    walkIn.fullyInFrame = false;
  }

  private resetBarOutputs(): void {
    const bar = this.barState;
    const effectiveFlashVisible =
      this.lastFlashEnabled && this.lastFlashIntensity > 0 && !this.lastReducedMotion;
    const effectiveFi = effectiveFlashVisible ? clamp01(this.lastFlashIntensity) : 0;
    bar.visible = false;
    bar.alpha = 0;
    bar.formIndex = 1;
    bar.formLabel = FORM_PROFILES_FLASH[1].phaseBanner;
    bar.profile = this.resolveBarProfile(1, effectiveFi, undefined);
    bar.hpRatio = 0;
    bar.hpTrailRatio = 0;
    bar.shieldRatio = 0;
    bar.hpCurrent = 0;
    bar.hpMax = 0;
    bar.shieldCurrent = 0;
    bar.shieldMax = 0;
    bar.notches = EMPTY_NOTCHES;
    bar.phaseFlashAlpha = 0;
    bar.phaseFlashIsSteady = !effectiveFlashVisible;
    bar.phaseBarFlashT = 0;
    bar.phaseCalloutText = '';
    bar.phaseCalloutAlpha = 0;
    bar.justShiftedPhase = false;
    bar.shatteredNotchRatio = null;
    bar.shatteredNotchAlpha = 0;
    resetAshencrownLawTelegraphState(bar.lawTelegraph);
  }
}
