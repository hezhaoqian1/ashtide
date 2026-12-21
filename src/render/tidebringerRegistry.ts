import { TIDEBRINGER_BY_ID, getTidebringerWarningLeadTicks } from '../data/tidebringers';
import { lerpHexColor, type BossExplosionStageKind } from './bossDeathFx';
import type { BossFormIndex, BossFormVisualProfile } from './bossPresentation';
import { clamp, clamp01, lerp, resolveSafeIntensity01 } from './config';

/** Reference asphalt tone used for WCAG 1.4.11 contrast verification (matches BOSS_ASPHALT_HEX). */
export const TIDEBRINGER_ASPHALT_HEX = 0x25282f;
/** Reference Boss HP bar trough tone (matches BOSS_BAR_TROUGH_HEX). */
export const TIDEBRINGER_BAR_TROUGH_HEX = 0x0b0e14;
/** WCAG 2.1 SC 2.3.1 warning oscillation upper ceiling (strictly below 2.0 Hz). */
export const TIDEBRINGER_MAX_WARNING_PULSE_HZ = 2.0;
/** WCAG 2.1 SC 2.3.1 large-area death core glow alpha ceiling (matches BOSS_DEATH_MAX_CORE_GLOW_ALPHA). */
export const TIDEBRINGER_MAX_CORE_GLOW_ALPHA = 0.62;
/** Camera shake displacement ceiling (matches BOSS_DEATH_MAX_SHAKE_PX). */
export const TIDEBRINGER_MAX_SHAKE_PX = 6.5;
/** Steady non-flash silhouette ring color baseline (matches BOSS_DEATH_NON_FLASH_RING_COLOR). */
export const TIDEBRINGER_NON_FLASH_RING_COLOR = 0xd4a56a;
/** Imperial solar gold accent trim reserved for Tide 20 Grand Finale warning rails. */
export const TIDEBRINGER_IMPERIAL_GOLD_HEX = 0xfbbf24;

export const TIDEBRINGER_TIERS = [1, 2, 3, 4] as const;
export type TidebringerTier = (typeof TIDEBRINGER_TIERS)[number];

export type BossSilhouetteArchetype =
  | 'ironspine_juggernaut'
  | 'slagcore_colossus'
  | 'veilcaster_prism'
  | 'breachfang_ram'
  | 'abyssal_broodlord'
  | 'ashen_sovereign';

export type TidebringerWarningAudioProfile =
  | 'ironspine_horn'
  | 'molten_siren'
  | 'abyss_drone'
  | 'finale_brass_choir';

export type TidebringerDeathAudioFinaleKind = 'standard' | 'heavy' | 'abyssal' | 'grand_finale';

export type TidebringerDetonationStageKind =
  | BossExplosionStageKind
  | 'abyssal_rupture'
  | 'sovereign_crown_collapse'
  | 'finale_supernova';

export interface TidebringerWarningTheme {
  readonly warningLeadTicks: number;
  readonly pulseHz: number;
  readonly edgeFlashColor: number;
  readonly edgeSteadyColor: number;
  readonly corridorFlashColor: number;
  readonly corridorSteadyColor: number;
  readonly doubleCorridorRails: boolean;
  readonly imperialGoldTrimColor: number | null;
  readonly defaultBannerTitle: string;
  readonly defaultBannerSubtitle: string;
  readonly audioProfile: TidebringerWarningAudioProfile;
}

export interface TidebringerDeathProfile {
  readonly isGrandFinale: boolean;
  readonly killHitstopMs: number;
  readonly totalDurationMs: number;
  readonly detonationTimestampsMs: readonly number[];
  readonly detonationStageKinds: readonly TidebringerDetonationStageKind[];
  readonly scrapCount: number;
  readonly smokeCount: number;
  readonly ashfallCurtainDurationMs: number;
  readonly primaryCoreColorFlash: number;
  readonly primaryCoreColorSteady: number;
  readonly secondaryShockColorFlash: number;
  readonly secondaryShockColorSteady: number;
  readonly maxCoreGlowAlpha: number;
  readonly maxShakePx: number;
  readonly audioFinaleKind: TidebringerDeathAudioFinaleKind;
}

export interface TidebringerVisualBundle {
  readonly tier: TidebringerTier;
  readonly idPattern: string;
  readonly defaultDisplayName: string;
  readonly silhouette: BossSilhouetteArchetype;
  readonly visualRadiusMultiplier: number;
  readonly defaultNotches: readonly number[];
  readonly warning: TidebringerWarningTheme;
  readonly formsFlash: Readonly<Record<BossFormIndex, BossFormVisualProfile>>;
  readonly formsSteady: Readonly<Record<BossFormIndex, BossFormVisualProfile>>;
  readonly death: TidebringerDeathProfile;
}

export const KNOWN_BOSS_ABILITY_KINDS = [
  'lunge_surge',
  'heat_flare',
  'summon_escort',
  'shield_overcharge',
  'ash_barrage',
  'gravity_pull',
  'fissure_slam',
  'overclock_nova',
] as const;

export type BossAbilityKind = (typeof KNOWN_BOSS_ABILITY_KINDS)[number];

export type BossAbilityTelegraphShape =
  | 'lane_arrow'
  | 'radial_heat'
  | 'flank_portals'
  | 'hex_aegis'
  | 'salvo_cones'
  | 'vortex_pull'
  | 'fissure_line'
  | 'nova_rings'
  | 'generic_ring';

export interface BossAbilityTelegraphVisual {
  readonly abilityKind: string;
  readonly shape: BossAbilityTelegraphShape;
  readonly label: string;
  readonly ringColor: number;
  readonly coreColor: number;
  readonly accentColor: number;
  readonly ringAlpha: number;
  readonly fillAlpha: number;
  readonly accentAlpha: number;
  readonly strokeWidthPx: number;
  readonly radiusScale: number;
  readonly progress: number;
  readonly isSteady: boolean;
  readonly isImminent: boolean;
}

export interface MutableBossAbilityTelegraphVisual {
  abilityKind: string;
  shape: BossAbilityTelegraphShape;
  label: string;
  ringColor: number;
  coreColor: number;
  accentColor: number;
  ringAlpha: number;
  fillAlpha: number;
  accentAlpha: number;
  strokeWidthPx: number;
  radiusScale: number;
  progress: number;
  isSteady: boolean;
  isImminent: boolean;
}

interface AbilityTelegraphPreset {
  readonly canonicalKind: string;
  readonly shape: BossAbilityTelegraphShape;
  readonly label: string;
  readonly ringFlashColor: number;
  readonly ringSteadyColor: number;
  readonly coreFlashColor: number;
  readonly coreSteadyColor: number;
  readonly accentFlashColor: number;
  readonly accentSteadyColor: number;
  readonly radiusStart: number;
  readonly radiusEnd: number;
  readonly strokeStartPx: number;
  readonly strokeEndPx: number;
}

function freezeValue<T>(value: T): Readonly<T> {
  return Object.freeze(value);
}

const ROMAN_PREFIX_BY_FORM: Readonly<Record<BossFormIndex, string>> = freezeValue<
  Record<BossFormIndex, string>
>({
  1: 'Ⅰ',
  2: 'Ⅱ',
  3: 'Ⅲ',
});

const CN_PREFIX_BY_FORM: Readonly<Record<BossFormIndex, string>> = freezeValue<
  Record<BossFormIndex, string>
>({
  1: '形态一',
  2: '形态二',
  3: '形态三',
});

const IRONSPINE_DEF = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
const IRONSPINE_RAW_NOTCHES: number[] = [];
for (let i = 1; i < IRONSPINE_DEF.phases.length; i += 1) {
  const ratio = IRONSPINE_DEF.phases[i]?.hpThresholdRatio;
  if (ratio !== undefined && Number.isFinite(ratio) && ratio > 0 && ratio < 1) {
    IRONSPINE_RAW_NOTCHES.push(ratio);
  }
}

const TIER1_NOTCHES: readonly number[] = freezeValue<readonly number[]>(
  IRONSPINE_RAW_NOTCHES.length > 0 ? IRONSPINE_RAW_NOTCHES : [0.65, 0.3],
);
const VEILCASTER_DEF = TIDEBRINGER_BY_ID['tidebringer-veilcaster'];
const VEILCASTER_RAW_NOTCHES: number[] = [];
for (let i = 1; i < VEILCASTER_DEF.phases.length; i += 1) {
  const ratio = VEILCASTER_DEF.phases[i]?.hpThresholdRatio;
  if (ratio !== undefined && Number.isFinite(ratio) && ratio > 0 && ratio < 1) {
    VEILCASTER_RAW_NOTCHES.push(ratio);
  }
}
const VEILCASTER_NOTCHES: readonly number[] = freezeValue<readonly number[]>(
  VEILCASTER_RAW_NOTCHES.length > 0 ? VEILCASTER_RAW_NOTCHES : [0.65, 0.32],
);
const BREACHFANG_DEF = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
const BREACHFANG_RAW_NOTCHES: number[] = [];
for (let i = 1; i < BREACHFANG_DEF.phases.length; i += 1) {
  const ratio = BREACHFANG_DEF.phases[i]?.hpThresholdRatio;
  if (ratio !== undefined && Number.isFinite(ratio) && ratio > 0 && ratio < 1) {
    BREACHFANG_RAW_NOTCHES.push(ratio);
  }
}
const BREACHFANG_NOTCHES: readonly number[] = freezeValue<readonly number[]>(
  BREACHFANG_RAW_NOTCHES.length > 0 ? BREACHFANG_RAW_NOTCHES : [0.65, 0.3],
);
const ASHENCROWN_DEF = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
const ASHENCROWN_RAW_NOTCHES: number[] = [];
for (let i = 1; i < ASHENCROWN_DEF.phases.length; i += 1) {
  const ratio = ASHENCROWN_DEF.phases[i]?.hpThresholdRatio;
  if (ratio !== undefined && Number.isFinite(ratio) && ratio > 0 && ratio < 1) {
    ASHENCROWN_RAW_NOTCHES.push(ratio);
  }
}
const ASHENCROWN_NOTCHES: readonly number[] = freezeValue<readonly number[]>(
  ASHENCROWN_RAW_NOTCHES.length > 0 ? ASHENCROWN_RAW_NOTCHES : [0.66, 0.33],
);
const STANDARD_NOTCHES: readonly number[] = freezeValue<readonly number[]>([0.65, 0.3]);
const FINALE_NOTCHES: readonly number[] = freezeValue<readonly number[]>([0.75, 0.5, 0.25]);

const TIER1_PHASE1_NAME = IRONSPINE_DEF.phases[0].name;
const TIER1_PHASE2_NAME = IRONSPINE_DEF.phases[1].name;
const TIER1_PHASE3_NAME = IRONSPINE_DEF.phases[2].name;

const VEILCASTER_PHASE1_NAME = VEILCASTER_DEF.phases[0].name;
const VEILCASTER_PHASE2_NAME = VEILCASTER_DEF.phases[1].name;
const VEILCASTER_PHASE3_NAME = VEILCASTER_DEF.phases[2].name;

const BREACHFANG_PHASE1_NAME = BREACHFANG_DEF.phases[0].name;
const BREACHFANG_PHASE2_NAME = BREACHFANG_DEF.phases[1].name;
const BREACHFANG_PHASE3_NAME = BREACHFANG_DEF.phases[2].name;

const ASHENCROWN_PHASE1_NAME = ASHENCROWN_DEF.phases[0].name;
const ASHENCROWN_PHASE2_NAME = ASHENCROWN_DEF.phases[1].name;
const ASHENCROWN_PHASE3_NAME = ASHENCROWN_DEF.phases[2].name;

function createFrozenFormProfile(
  formIndex: BossFormIndex,
  phaseName: string,
  colors: Omit<BossFormVisualProfile, 'formIndex' | 'phaseBanner' | 'phaseCallout'>,
): BossFormVisualProfile {
  return freezeValue<BossFormVisualProfile>({
    formIndex,
    phaseBanner: `${ROMAN_PREFIX_BY_FORM[formIndex]} ${phaseName}`,
    phaseCallout: `${CN_PREFIX_BY_FORM[formIndex]} · ${phaseName}`,
    barFill: colors.barFill,
    barTrim: colors.barTrim,
    hullFill: colors.hullFill,
    hullRim: colors.hullRim,
    coreColor: colors.coreColor,
    shieldColor: colors.shieldColor,
    flashBurstColor: colors.flashBurstColor,
  });
}

// Tier 1 (Tide 5): 铁脊执潮者 (Ironspine Juggernaut) — steel carapace, cold cyan core -> molten crimson meltdown.
const TIER1_BUNDLE: TidebringerVisualBundle = freezeValue<TidebringerVisualBundle>({
  tier: 1,
  idPattern: 'tidebringer-ironspine',
  defaultDisplayName: '执潮者 · 铁脊',
  silhouette: 'ironspine_juggernaut',
  visualRadiusMultiplier: 1.0,
  defaultNotches: TIER1_NOTCHES,
  warning: freezeValue<TidebringerWarningTheme>({
    warningLeadTicks: 120,
    pulseHz: 1.65,
    edgeFlashColor: 0xef4444,
    edgeSteadyColor: 0xd4503a,
    corridorFlashColor: 0xf97316,
    corridorSteadyColor: 0xd97706,
    doubleCorridorRails: false,
    imperialGoldTrimColor: null,
    defaultBannerTitle: '执潮者 · 铁脊',
    defaultBannerSubtitle: '铁脊重甲单位压境 · 清理中路防线',
    audioProfile: 'ironspine_horn',
  }),
  formsFlash: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, TIER1_PHASE1_NAME, {
      barFill: 0xdc2626,
      barTrim: 0x7dd3fc,
      hullFill: 0x334155,
      hullRim: 0x7dd3fc,
      coreColor: 0x38bdf8,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfef3c7,
    }),
    2: createFrozenFormProfile(2, TIER1_PHASE2_NAME, {
      barFill: 0xf97316,
      barTrim: 0xfbbf24,
      hullFill: 0x4f261c,
      hullRim: 0xfbbf24,
      coreColor: 0xf59e0b,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfef08a,
    }),
    3: createFrozenFormProfile(3, TIER1_PHASE3_NAME, {
      barFill: 0xef4444,
      barTrim: 0xfde047,
      hullFill: 0x6b1414,
      hullRim: 0xfca5a5,
      coreColor: 0xfef08a,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfffbeb,
    }),
  }),
  formsSteady: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, TIER1_PHASE1_NAME, {
      barFill: 0xdc2626,
      barTrim: 0x6bbcd8,
      hullFill: 0x334155,
      hullRim: 0x6bbcd8,
      coreColor: 0x5ea3cc,
      shieldColor: 0x5ea3cc,
      flashBurstColor: 0xd97706,
    }),
    2: createFrozenFormProfile(2, TIER1_PHASE2_NAME, {
      barFill: 0xd97706,
      barTrim: 0xd99226,
      hullFill: 0x4f261c,
      hullRim: 0xd99226,
      coreColor: 0xd98a1f,
      shieldColor: 0x5ea3cc,
      flashBurstColor: 0xd99226,
    }),
    3: createFrozenFormProfile(3, TIER1_PHASE3_NAME, {
      barFill: 0xdc2626,
      barTrim: 0xe0be48,
      hullFill: 0x6b1414,
      hullRim: 0xe08989,
      coreColor: 0xdcc86c,
      shieldColor: 0x5ea3cc,
      flashBurstColor: 0xe0be48,
    }),
  }),
  death: freezeValue<TidebringerDeathProfile>({
    isGrandFinale: false,
    killHitstopMs: 115,
    totalDurationMs: 2600,
    detonationTimestampsMs: freezeValue<readonly number[]>([0, 135, 265, 410]),
    detonationStageKinds: freezeValue<readonly TidebringerDetonationStageKind[]>([
      'primary_core',
      'left_carapace',
      'right_spine',
      'furnace_collapse',
    ]),
    scrapCount: 38,
    smokeCount: 15,
    ashfallCurtainDurationMs: 0,
    primaryCoreColorFlash: 0xffb454,
    primaryCoreColorSteady: 0xd9923b,
    secondaryShockColorFlash: 0xff9f43,
    secondaryShockColorSteady: TIDEBRINGER_NON_FLASH_RING_COLOR,
    maxCoreGlowAlpha: 0.54,
    maxShakePx: 6.2,
    audioFinaleKind: 'standard',
  }),
});

// Tier 2 (Tide 10): 熔核执潮者 (Slagcore Colossus) — volcanic furnace armor & incandescent magma vents.
const TIER2_BUNDLE: TidebringerVisualBundle = freezeValue<TidebringerVisualBundle>({
  tier: 2,
  idPattern: 'tidebringer-slagcore',
  defaultDisplayName: '执潮者 · 熔核',
  silhouette: 'slagcore_colossus',
  visualRadiusMultiplier: 1.06,
  defaultNotches: STANDARD_NOTCHES,
  warning: freezeValue<TidebringerWarningTheme>({
    warningLeadTicks: 120,
    pulseHz: 1.75,
    edgeFlashColor: 0xf97316,
    edgeSteadyColor: 0xd96b1f,
    corridorFlashColor: 0xfbbf24,
    corridorSteadyColor: 0xd99226,
    doubleCorridorRails: false,
    imperialGoldTrimColor: null,
    defaultBannerTitle: '执潮者 · 熔核',
    defaultBannerSubtitle: '熔核巨像压境 · 谨防灼流与重甲',
    audioProfile: 'molten_siren',
  }),
  formsFlash: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, '熔壳筑垒', {
      barFill: 0xf97316,
      barTrim: 0xfbbf24,
      hullFill: 0x3f2d24,
      hullRim: 0xfbbf24,
      coreColor: 0xfb923c,
      shieldColor: 0x5eead4,
      flashBurstColor: 0xfef3c7,
    }),
    2: createFrozenFormProfile(2, '炉心倾泻', {
      barFill: 0xfb923c,
      barTrim: 0xfde047,
      hullFill: 0x5c2718,
      hullRim: 0xfde047,
      coreColor: 0xfbbf24,
      shieldColor: 0x5eead4,
      flashBurstColor: 0xfef08a,
    }),
    3: createFrozenFormProfile(3, '炽渣崩塌', {
      barFill: 0xf87171,
      barTrim: 0xfef08a,
      hullFill: 0x741d15,
      hullRim: 0xfdba74,
      coreColor: 0xfffbeb,
      shieldColor: 0x5eead4,
      flashBurstColor: 0xfffbeb,
    }),
  }),
  formsSteady: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, '熔壳筑垒', {
      barFill: 0xd96b1f,
      barTrim: 0xd99226,
      hullFill: 0x3f2d24,
      hullRim: 0xd99226,
      coreColor: 0xd97c30,
      shieldColor: 0x4cc4b2,
      flashBurstColor: 0xd99226,
    }),
    2: createFrozenFormProfile(2, '炉心倾泻', {
      barFill: 0xd97c30,
      barTrim: 0xdcb93a,
      hullFill: 0x5c2718,
      hullRim: 0xdcb93a,
      coreColor: 0xd99824,
      shieldColor: 0x4cc4b2,
      flashBurstColor: 0xdcb93a,
    }),
    3: createFrozenFormProfile(3, '炽渣崩塌', {
      barFill: 0xdc4c4c,
      barTrim: 0xdcc85e,
      hullFill: 0x741d15,
      hullRim: 0xd99b5d,
      coreColor: 0xe0d18c,
      shieldColor: 0x4cc4b2,
      flashBurstColor: 0xdcc85e,
    }),
  }),
  death: freezeValue<TidebringerDeathProfile>({
    isGrandFinale: false,
    killHitstopMs: 125,
    totalDurationMs: 2900,
    detonationTimestampsMs: freezeValue<readonly number[]>([0, 140, 285, 440]),
    detonationStageKinds: freezeValue<readonly TidebringerDetonationStageKind[]>([
      'primary_core',
      'left_carapace',
      'right_spine',
      'furnace_collapse',
    ]),
    scrapCount: 42,
    smokeCount: 16,
    ashfallCurtainDurationMs: 0,
    primaryCoreColorFlash: 0xffc247,
    primaryCoreColorSteady: 0xdda034,
    secondaryShockColorFlash: 0xff8c38,
    secondaryShockColorSteady: 0xd47a32,
    maxCoreGlowAlpha: 0.56,
    maxShakePx: 6.3,
    audioFinaleKind: 'heavy',
  }),
});

// Tier 2 (Tide 10 — Bespoke Tidebringer #2): 灰幕铸潮者 (Veilcaster) — prism hex-altar, icy-cyan -> amber-gold -> crimson-rose.
export const VEILCASTER_BUNDLE: TidebringerVisualBundle = freezeValue<TidebringerVisualBundle>({
  tier: 2,
  idPattern: 'tidebringer-veilcaster',
  defaultDisplayName: '执潮者 · 灰幕',
  silhouette: 'veilcaster_prism',
  visualRadiusMultiplier: 1.06,
  defaultNotches: VEILCASTER_NOTCHES,
  warning: freezeValue<TidebringerWarningTheme>({
    warningLeadTicks: getTidebringerWarningLeadTicks('tidebringer-veilcaster'),
    pulseHz: 1.75,
    edgeFlashColor: 0x38bdf8,
    edgeSteadyColor: 0x2fa8dc,
    corridorFlashColor: 0x7dd3fc,
    corridorSteadyColor: 0x5ea3cc,
    doubleCorridorRails: false,
    imperialGoldTrimColor: null,
    defaultBannerTitle: '执潮者 · 灰幕',
    defaultBannerSubtitle: '灰幕压境 · 先斩双锚破盾',
    audioProfile: 'molten_siren',
  }),
  formsFlash: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, VEILCASTER_PHASE1_NAME, {
      barFill: 0x38bdf8,
      barTrim: 0x7dd3fc,
      hullFill: 0x26203d,
      hullRim: 0x7dd3fc,
      coreColor: 0xbae6fd,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0x7dd3fc,
    }),
    2: createFrozenFormProfile(2, VEILCASTER_PHASE2_NAME, {
      barFill: 0xf59e0b,
      barTrim: 0xfbbf24,
      hullFill: 0x351e42,
      hullRim: 0xfbbf24,
      coreColor: 0xfde68a,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfbbf24,
    }),
    3: createFrozenFormProfile(3, VEILCASTER_PHASE3_NAME, {
      barFill: 0xf43f5e,
      barTrim: 0xfb7185,
      hullFill: 0x43182e,
      hullRim: 0xfb7185,
      coreColor: 0xfecdd3,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfb7185,
    }),
  }),
  formsSteady: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, VEILCASTER_PHASE1_NAME, {
      barFill: 0x2fa8dc,
      barTrim: 0x5ea3cc,
      hullFill: 0x26203d,
      hullRim: 0x5ea3cc,
      coreColor: 0x7dd3fc,
      shieldColor: 0x2fa8dc,
      flashBurstColor: 0x5ea3cc,
    }),
    2: createFrozenFormProfile(2, VEILCASTER_PHASE2_NAME, {
      barFill: 0xd98a1f,
      barTrim: 0xd99226,
      hullFill: 0x351e42,
      hullRim: 0xd99226,
      coreColor: 0xd9a83c,
      shieldColor: 0x2fa8dc,
      flashBurstColor: 0xd99226,
    }),
    3: createFrozenFormProfile(3, VEILCASTER_PHASE3_NAME, {
      barFill: 0xdc3b57,
      barTrim: 0xd96b6b,
      hullFill: 0x43182e,
      hullRim: 0xd96b6b,
      coreColor: 0xe09aa6,
      shieldColor: 0x2fa8dc,
      flashBurstColor: 0xd96b6b,
    }),
  }),
  death: freezeValue<TidebringerDeathProfile>({
    isGrandFinale: false,
    killHitstopMs: 125,
    totalDurationMs: 2900,
    detonationTimestampsMs: freezeValue<readonly number[]>([0, 140, 285, 440]),
    detonationStageKinds: freezeValue<readonly TidebringerDetonationStageKind[]>([
      'primary_core',
      'left_carapace',
      'right_spine',
      'furnace_collapse',
    ]),
    scrapCount: 42,
    smokeCount: 16,
    ashfallCurtainDurationMs: 0,
    primaryCoreColorFlash: 0xbae6fd,
    primaryCoreColorSteady: 0x7dd3fc,
    secondaryShockColorFlash: 0x7dd3fc,
    secondaryShockColorSteady: 0x67b8de,
    maxCoreGlowAlpha: 0.56,
    maxShakePx: 6.3,
    audioFinaleKind: 'heavy',
  }),
});

// Tier 3 (Tide 15): 渊母执潮者 (Abyssal Broodlord) — obsidian-violet bio-chitin, orchid fissures & spore vents.
const TIER3_BUNDLE: TidebringerVisualBundle = freezeValue<TidebringerVisualBundle>({
  tier: 3,
  idPattern: 'tidebringer-abyssal',
  defaultDisplayName: '执潮者 · 渊母',
  silhouette: 'abyssal_broodlord',
  visualRadiusMultiplier: 1.12,
  defaultNotches: STANDARD_NOTCHES,
  warning: freezeValue<TidebringerWarningTheme>({
    warningLeadTicks: 135,
    pulseHz: 1.85,
    edgeFlashColor: 0xe879f9,
    edgeSteadyColor: 0xc06ad6,
    corridorFlashColor: 0xc084fc,
    corridorSteadyColor: 0xa875db,
    doubleCorridorRails: true,
    imperialGoldTrimColor: null,
    defaultBannerTitle: '执潮者 · 渊母',
    defaultBannerSubtitle: '深渊母巢降临 · 优先拦截裂殖援军',
    audioProfile: 'abyss_drone',
  }),
  formsFlash: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, '渊甲护巢', {
      barFill: 0xc084fc,
      barTrim: 0xf0abfc,
      hullFill: 0x2e2340,
      hullRim: 0xf0abfc,
      coreColor: 0xe879f9,
      shieldColor: 0x67e8f9,
      flashBurstColor: 0xf5d0fe,
    }),
    2: createFrozenFormProfile(2, '裂殖潮涌', {
      barFill: 0xe879f9,
      barTrim: 0xa3e635,
      hullFill: 0x441f46,
      hullRim: 0xa3e635,
      coreColor: 0xbef264,
      shieldColor: 0x67e8f9,
      flashBurstColor: 0xecfccb,
    }),
    3: createFrozenFormProfile(3, '蚀骨狂蜕', {
      barFill: 0xf472b6,
      barTrim: 0xf5d0fe,
      hullFill: 0x5b1838,
      hullRim: 0xf9a8d4,
      coreColor: 0xfef08a,
      shieldColor: 0x67e8f9,
      flashBurstColor: 0xfdf4ff,
    }),
  }),
  formsSteady: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, '渊甲护巢', {
      barFill: 0xa871de,
      barTrim: 0xd28de0,
      hullFill: 0x2e2340,
      hullRim: 0xd28de0,
      coreColor: 0xc46ad6,
      shieldColor: 0x54bfd1,
      flashBurstColor: 0xc88ad6,
    }),
    2: createFrozenFormProfile(2, '裂殖潮涌', {
      barFill: 0xc46ad6,
      barTrim: 0x8cc72e,
      hullFill: 0x441f46,
      hullRim: 0x8cc72e,
      coreColor: 0x9cd14f,
      shieldColor: 0x54bfd1,
      flashBurstColor: 0x9cd14f,
    }),
    3: createFrozenFormProfile(3, '蚀骨狂蜕', {
      barFill: 0xd65b9b,
      barTrim: 0xd6a6e0,
      hullFill: 0x5b1838,
      hullRim: 0xd987b3,
      coreColor: 0xdcc85e,
      shieldColor: 0x54bfd1,
      flashBurstColor: 0xd6a6e0,
    }),
  }),
  death: freezeValue<TidebringerDeathProfile>({
    isGrandFinale: false,
    killHitstopMs: 135,
    totalDurationMs: 3200,
    detonationTimestampsMs: freezeValue<readonly number[]>([0, 140, 280, 435, 610]),
    detonationStageKinds: freezeValue<readonly TidebringerDetonationStageKind[]>([
      'primary_core',
      'left_carapace',
      'right_spine',
      'abyssal_rupture',
      'furnace_collapse',
    ]),
    scrapCount: 46,
    smokeCount: 18,
    ashfallCurtainDurationMs: 900,
    primaryCoreColorFlash: 0xf0abfc,
    primaryCoreColorSteady: 0xc88ad6,
    secondaryShockColorFlash: 0xe879f9,
    secondaryShockColorSteady: 0xb874cf,
    maxCoreGlowAlpha: 0.58,
    maxShakePx: 6.4,
    audioFinaleKind: 'abyssal',
  }),
});

// Tier 3 (Tide 15 — Bespoke Tidebringer #3): 蚀壁冲潮者 (Breachfang) — molten siege ram, twin fiery pincer fangs -> split furnace throat -> incandescent battering fury.
export const BREACHFANG_BUNDLE: TidebringerVisualBundle = freezeValue<TidebringerVisualBundle>({
  tier: 3,
  idPattern: 'tidebringer-breachfang',
  defaultDisplayName: '执潮者 · 蚀壁',
  silhouette: 'breachfang_ram',
  visualRadiusMultiplier: 1.12,
  defaultNotches: BREACHFANG_NOTCHES,
  warning: freezeValue<TidebringerWarningTheme>({
    warningLeadTicks: getTidebringerWarningLeadTicks('tidebringer-breachfang'),
    pulseHz: 1.85,
    edgeFlashColor: 0xf97316,
    edgeSteadyColor: 0xd96b1f,
    corridorFlashColor: 0xfbbf24,
    corridorSteadyColor: 0xd99226,
    doubleCorridorRails: true,
    imperialGoldTrimColor: null,
    defaultBannerTitle: '执潮者 · 蚀壁',
    defaultBannerSubtitle: '熔牙高频冲锋 · 趁蓄力前摇红线集火打断',
    audioProfile: 'abyss_drone',
  }),
  formsFlash: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, BREACHFANG_PHASE1_NAME, {
      barFill: 0xf97316,
      barTrim: 0xfb923c,
      hullFill: 0x3a2018,
      hullRim: 0xfb923c,
      coreColor: 0xfed7aa,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfed7aa,
    }),
    2: createFrozenFormProfile(2, BREACHFANG_PHASE2_NAME, {
      barFill: 0xf59e0b,
      barTrim: 0xfde047,
      hullFill: 0x451a14,
      hullRim: 0xfbbf24,
      coreColor: 0xffedd5,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfde047,
    }),
    3: createFrozenFormProfile(3, BREACHFANG_PHASE3_NAME, {
      barFill: 0xef4444,
      barTrim: 0xfde047,
      hullFill: 0x4c1414,
      hullRim: 0xfde047,
      coreColor: 0xfef08a,
      shieldColor: 0x38bdf8,
      flashBurstColor: 0xfef08a,
    }),
  }),
  formsSteady: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, BREACHFANG_PHASE1_NAME, {
      barFill: 0xd96b1f,
      barTrim: 0xd98632,
      hullFill: 0x3a2018,
      hullRim: 0xd98632,
      coreColor: 0xdcb98a,
      shieldColor: 0x2fa8dc,
      flashBurstColor: 0xdcb98a,
    }),
    2: createFrozenFormProfile(2, BREACHFANG_PHASE2_NAME, {
      barFill: 0xd98a1f,
      barTrim: 0xdcb93a,
      hullFill: 0x451a14,
      hullRim: 0xd99226,
      coreColor: 0xe0cba8,
      shieldColor: 0x2fa8dc,
      flashBurstColor: 0xdcb93a,
    }),
    3: createFrozenFormProfile(3, BREACHFANG_PHASE3_NAME, {
      barFill: 0xdc4444,
      barTrim: 0xdcb93a,
      hullFill: 0x4c1414,
      hullRim: 0xdcb93a,
      coreColor: 0xdcc85e,
      shieldColor: 0x2fa8dc,
      flashBurstColor: 0xdcc85e,
    }),
  }),
  death: freezeValue<TidebringerDeathProfile>({
    isGrandFinale: false,
    killHitstopMs: 135,
    totalDurationMs: 3200,
    detonationTimestampsMs: freezeValue<readonly number[]>([0, 140, 280, 435, 610]),
    detonationStageKinds: freezeValue<readonly TidebringerDetonationStageKind[]>([
      'primary_core',
      'left_carapace',
      'right_spine',
      'abyssal_rupture',
      'furnace_collapse',
    ]),
    scrapCount: 46,
    smokeCount: 18,
    ashfallCurtainDurationMs: 900,
    primaryCoreColorFlash: 0xfde047,
    primaryCoreColorSteady: 0xdca83c,
    secondaryShockColorFlash: 0xffa040,
    secondaryShockColorSteady: 0xdca45e,
    maxCoreGlowAlpha: 0.58,
    maxShakePx: 6.4,
    audioFinaleKind: 'abyssal',
  }),
});

// Tier 4 (Tide 20 — GRAND FINALE): 终末执潮者 · 灰烬君王 (Ashen Sovereign)
// Imperial obsidian crown armor inlaid with solar gold, 6-stage cascading climax, and 2600ms golden ashfall curtain.
const TIER4_BUNDLE: TidebringerVisualBundle = freezeValue<TidebringerVisualBundle>({
  tier: 4,
  idPattern: 'tidebringer-sovereign',
  defaultDisplayName: '终末执潮者 · 灰烬君王',
  silhouette: 'ashen_sovereign',
  visualRadiusMultiplier: 1.24,
  defaultNotches: FINALE_NOTCHES,
  warning: freezeValue<TidebringerWarningTheme>({
    warningLeadTicks: 160,
    pulseHz: 1.92,
    edgeFlashColor: 0xfb7185,
    edgeSteadyColor: 0xd95f70,
    corridorFlashColor: 0xfde047,
    corridorSteadyColor: 0xd99226,
    doubleCorridorRails: true,
    imperialGoldTrimColor: TIDEBRINGER_IMPERIAL_GOLD_HEX,
    defaultBannerTitle: '终末执潮者 · 灰烬君王',
    defaultBannerSubtitle: '终潮降临 · 全线迎战最终执潮者',
    audioProfile: 'finale_brass_choir',
  }),
  formsFlash: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, '烬冕威压', {
      barFill: 0xf87171,
      barTrim: 0xfbbf24,
      hullFill: 0x26232e,
      hullRim: 0xfbbf24,
      coreColor: 0xfcd34d,
      shieldColor: 0x93c5fd,
      flashBurstColor: 0xfef3c7,
    }),
    2: createFrozenFormProfile(2, '灰潮倾天', {
      barFill: 0xfb923c,
      barTrim: 0xfde047,
      hullFill: 0x451a24,
      hullRim: 0xfde047,
      coreColor: 0xfef08a,
      shieldColor: 0x93c5fd,
      flashBurstColor: 0xfffbeb,
    }),
    3: createFrozenFormProfile(3, '终末余烬', {
      barFill: 0xfb7185,
      barTrim: 0xfef08a,
      hullFill: 0x5c1118,
      hullRim: 0xfde68a,
      coreColor: 0xfffbeb,
      shieldColor: 0x93c5fd,
      flashBurstColor: 0xffffff,
    }),
  }),
  formsSteady: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, '烬冕威压', {
      barFill: 0xd95656,
      barTrim: 0xd99a24,
      hullFill: 0x26232e,
      hullRim: 0xd99a24,
      coreColor: 0xdcb03a,
      shieldColor: 0x7ba8db,
      flashBurstColor: 0xd99a24,
    }),
    2: createFrozenFormProfile(2, '灰潮倾天', {
      barFill: 0xd9792b,
      barTrim: 0xdcbb38,
      hullFill: 0x451a24,
      hullRim: 0xdcbb38,
      coreColor: 0xdec85e,
      shieldColor: 0x7ba8db,
      flashBurstColor: 0xdcbb38,
    }),
    3: createFrozenFormProfile(3, '终末余烬', {
      barFill: 0xdc566a,
      barTrim: 0xdec85e,
      hullFill: 0x5c1118,
      hullRim: 0xdcc468,
      coreColor: 0xe5d694,
      shieldColor: 0x7ba8db,
      flashBurstColor: 0xdec85e,
    }),
  }),
  death: freezeValue<TidebringerDeathProfile>({
    isGrandFinale: true,
    killHitstopMs: 160,
    totalDurationMs: 4200,
    detonationTimestampsMs: freezeValue<readonly number[]>([0, 145, 290, 450, 640, 880]),
    detonationStageKinds: freezeValue<readonly TidebringerDetonationStageKind[]>([
      'primary_core',
      'left_carapace',
      'right_spine',
      'abyssal_rupture',
      'sovereign_crown_collapse',
      'finale_supernova',
    ]),
    scrapCount: 56,
    smokeCount: 22,
    ashfallCurtainDurationMs: 2600,
    primaryCoreColorFlash: 0xfef08a,
    primaryCoreColorSteady: 0xdfc45b,
    secondaryShockColorFlash: 0xfbbf24,
    secondaryShockColorSteady: 0xd49d2a,
    maxCoreGlowAlpha: TIDEBRINGER_MAX_CORE_GLOW_ALPHA,
    maxShakePx: TIDEBRINGER_MAX_SHAKE_PX,
    audioFinaleKind: 'grand_finale',
  }),
});

// Tier 4 (Tide 20 — Bespoke Tidebringer #4): 终烬执潮者 · 三律灰冠 (Ashencrown)
// Three-petal imperial obsidian crown encircled by 3 rotating law rings:
//   Form 1 (一律·熄冷压膛): Frost-cyan / imperial gold thermal suppression.
//   Form 2 (二律·灰潮沸腾): Molten-orange / imperial gold swarm tempo surge.
//   Form 3 (三律·红线死斗): Incandescent crimson-gold redline brinkmanship.
export const ASHENCROWN_BUNDLE: TidebringerVisualBundle = freezeValue<TidebringerVisualBundle>({
  tier: 4,
  idPattern: 'tidebringer-ashencrown',
  defaultDisplayName: '执潮者 · 终烬',
  silhouette: 'ashen_sovereign',
  visualRadiusMultiplier: 1.24,
  defaultNotches: ASHENCROWN_NOTCHES,
  warning: freezeValue<TidebringerWarningTheme>({
    warningLeadTicks: getTidebringerWarningLeadTicks('tidebringer-ashencrown'),
    pulseHz: 1.92,
    edgeFlashColor: 0xfb7185,
    edgeSteadyColor: 0xd95f70,
    corridorFlashColor: 0xfde047,
    corridorSteadyColor: 0xd99226,
    doubleCorridorRails: true,
    imperialGoldTrimColor: TIDEBRINGER_IMPERIAL_GOLD_HEX,
    defaultBannerTitle: '执潮者 · 终烬',
    defaultBannerSubtitle: '终潮降临 · 三律改写全局规则',
    audioProfile: 'finale_brass_choir',
  }),
  formsFlash: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, ASHENCROWN_PHASE1_NAME, {
      barFill: 0x38bdf8,
      barTrim: 0xfbbf24,
      hullFill: 0x1e2436,
      hullRim: 0x7dd3fc,
      coreColor: 0xbae6fd,
      shieldColor: 0x93c5fd,
      flashBurstColor: 0xe0f2fe,
    }),
    2: createFrozenFormProfile(2, ASHENCROWN_PHASE2_NAME, {
      barFill: 0xf97316,
      barTrim: 0xfde047,
      hullFill: 0x3b1b20,
      hullRim: 0xfbbf24,
      coreColor: 0xfed7aa,
      shieldColor: 0x93c5fd,
      flashBurstColor: 0xfef3c7,
    }),
    3: createFrozenFormProfile(3, ASHENCROWN_PHASE3_NAME, {
      barFill: 0xfb7185,
      barTrim: 0xfef08a,
      hullFill: 0x4f1018,
      hullRim: 0xfde047,
      coreColor: 0xfffbeb,
      shieldColor: 0x93c5fd,
      flashBurstColor: 0xffffff,
    }),
  }),
  formsSteady: freezeValue<Record<BossFormIndex, BossFormVisualProfile>>({
    1: createFrozenFormProfile(1, ASHENCROWN_PHASE1_NAME, {
      barFill: 0x2fa8dc,
      barTrim: 0xd99a24,
      hullFill: 0x1e2436,
      hullRim: 0x5ea3cc,
      coreColor: 0x89c4e0,
      shieldColor: 0x7ba8db,
      flashBurstColor: 0x9ccce3,
    }),
    2: createFrozenFormProfile(2, ASHENCROWN_PHASE2_NAME, {
      barFill: 0xd96b1f,
      barTrim: 0xdcbb38,
      hullFill: 0x3b1b20,
      hullRim: 0xd99a24,
      coreColor: 0xdcb98a,
      shieldColor: 0x7ba8db,
      flashBurstColor: 0xdcb98a,
    }),
    3: createFrozenFormProfile(3, ASHENCROWN_PHASE3_NAME, {
      barFill: 0xdc566a,
      barTrim: 0xdec85e,
      hullFill: 0x4f1018,
      hullRim: 0xdcb93a,
      coreColor: 0xe5d694,
      shieldColor: 0x7ba8db,
      flashBurstColor: 0xdec85e,
    }),
  }),
  death: freezeValue<TidebringerDeathProfile>({
    isGrandFinale: true,
    killHitstopMs: 145,
    totalDurationMs: 3600,
    detonationTimestampsMs: freezeValue<readonly number[]>([0, 120, 245, 380, 530, 690]),
    detonationStageKinds: freezeValue<readonly TidebringerDetonationStageKind[]>([
      'primary_core',
      'left_carapace',
      'right_spine',
      'abyssal_rupture',
      'sovereign_crown_collapse',
      'finale_supernova',
    ]),
    scrapCount: 56,
    smokeCount: 22,
    ashfallCurtainDurationMs: 2600,
    primaryCoreColorFlash: 0xfef08a,
    primaryCoreColorSteady: 0xdfc45b,
    secondaryShockColorFlash: 0xfbbf24,
    secondaryShockColorSteady: 0xd49d2a,
    maxCoreGlowAlpha: TIDEBRINGER_MAX_CORE_GLOW_ALPHA,
    maxShakePx: TIDEBRINGER_MAX_SHAKE_PX,
    audioFinaleKind: 'grand_finale',
  }),
});

export const TIDEBRINGER_VISUAL_BUNDLES: Readonly<Record<TidebringerTier, TidebringerVisualBundle>> =
  freezeValue<Record<TidebringerTier, TidebringerVisualBundle>>({
    1: TIER1_BUNDLE,
    2: TIER2_BUNDLE,
    3: TIER3_BUNDLE,
    4: TIER4_BUNDLE,
  });

const ABILITY_PRESET_LUNGE_SURGE: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'lunge_surge',
  shape: 'lane_arrow',
  label: '冲锋碾线',
  ringFlashColor: 0xf87171,
  ringSteadyColor: 0xe86262,
  coreFlashColor: 0xfef08a,
  coreSteadyColor: 0xf2dc74,
  accentFlashColor: 0xfde047,
  accentSteadyColor: 0xe8ca3c,
  radiusStart: 1.25,
  radiusEnd: 1.85,
  strokeStartPx: 2.5,
  strokeEndPx: 5.0,
});

const ABILITY_PRESET_HEAT_FLARE: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'heat_flare',
  shape: 'radial_heat',
  label: '灼核热脉',
  ringFlashColor: 0xfb923c,
  ringSteadyColor: 0xeb802d,
  coreFlashColor: 0xfffbeb,
  coreSteadyColor: 0xf5e8b8,
  accentFlashColor: 0xfbbf24,
  accentSteadyColor: 0xe5aa1c,
  radiusStart: 1.35,
  radiusEnd: 2.35,
  strokeStartPx: 2.4,
  strokeEndPx: 4.8,
});

const ABILITY_PRESET_SUMMON_ESCORT: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'summon_escort',
  shape: 'flank_portals',
  label: '召潮援军',
  ringFlashColor: 0xe879f9,
  ringSteadyColor: 0xd468e6,
  coreFlashColor: 0xf5d0fe,
  coreSteadyColor: 0xe6b8f2,
  accentFlashColor: 0xa3e635,
  accentSteadyColor: 0x92d42c,
  radiusStart: 1.4,
  radiusEnd: 2.1,
  strokeStartPx: 2.2,
  strokeEndPx: 4.4,
});

const ABILITY_PRESET_SHIELD_OVERCHARGE: AbilityTelegraphPreset =
  freezeValue<AbilityTelegraphPreset>({
    canonicalKind: 'shield_overcharge',
    shape: 'hex_aegis',
    label: '护盾过载',
    ringFlashColor: 0x38bdf8,
    ringSteadyColor: 0x32aedf,
    coreFlashColor: 0xe0f2fe,
    coreSteadyColor: 0xc9e4f5,
    accentFlashColor: 0x7dd3fc,
    accentSteadyColor: 0x6ec3eb,
    radiusStart: 1.15,
    radiusEnd: 1.55,
    strokeStartPx: 2.6,
    strokeEndPx: 5.2,
  });

const ABILITY_PRESET_ASH_BARRAGE: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'ash_barrage',
  shape: 'salvo_cones',
  label: '灰烬齐射',
  ringFlashColor: 0xff8a4c,
  ringSteadyColor: 0xeb783b,
  coreFlashColor: 0xfed7aa,
  coreSteadyColor: 0xf0c28e,
  accentFlashColor: 0xfcd34d,
  accentSteadyColor: 0xe8bf3c,
  radiusStart: 1.45,
  radiusEnd: 2.45,
  strokeStartPx: 2.2,
  strokeEndPx: 4.6,
});

const ABILITY_PRESET_GRAVITY_PULL: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'gravity_pull',
  shape: 'vortex_pull',
  label: '引力坍缩',
  ringFlashColor: 0xc084fc,
  ringSteadyColor: 0xb074eb,
  coreFlashColor: 0xede9fe,
  coreSteadyColor: 0xdcd2f5,
  accentFlashColor: 0x67e8f9,
  accentSteadyColor: 0x56d4e6,
  radiusStart: 2.4,
  radiusEnd: 1.15,
  strokeStartPx: 2.2,
  strokeEndPx: 4.8,
});

const ABILITY_PRESET_FISSURE_SLAM: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'fissure_slam',
  shape: 'fissure_line',
  label: '裂地重击',
  ringFlashColor: 0xfb7185,
  ringSteadyColor: 0xe86074,
  coreFlashColor: 0xfde68a,
  coreSteadyColor: 0xedd374,
  accentFlashColor: 0xfef3c7,
  accentSteadyColor: 0xede0ad,
  radiusStart: 1.3,
  radiusEnd: 2.2,
  strokeStartPx: 2.8,
  strokeEndPx: 5.6,
});

const ABILITY_PRESET_OVERCLOCK_NOVA: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'overclock_nova',
  shape: 'nova_rings',
  label: '终末超新星',
  ringFlashColor: 0xfbbf24,
  ringSteadyColor: 0xe8ad1c,
  coreFlashColor: 0xfffbeb,
  coreSteadyColor: 0xf5ecc4,
  accentFlashColor: 0xfef08a,
  accentSteadyColor: 0xede074,
  radiusStart: 1.5,
  radiusEnd: 2.8,
  strokeStartPx: 3.0,
  strokeEndPx: 6.0,
});

const ABILITY_PRESET_DEFAULT: AbilityTelegraphPreset = freezeValue<AbilityTelegraphPreset>({
  canonicalKind: 'unknown',
  shape: 'generic_ring',
  label: '高危预警',
  ringFlashColor: 0xf59e0b,
  ringSteadyColor: 0xe38e08,
  coreFlashColor: 0xfef3c7,
  coreSteadyColor: 0xede0ad,
  accentFlashColor: 0xfde68a,
  accentSteadyColor: 0xebd274,
  radiusStart: 1.25,
  radiusEnd: 1.95,
  strokeStartPx: 2.2,
  strokeEndPx: 4.4,
});

// Alpha envelopes chosen so that:
// 1. Even at progress=0, pulse01=0, flashEnabled=false, blended contrast over #25282f asphalt is >= 3.0:1.
// 2. fillAlpha stays strictly <= 0.60 (<= 0.62 WCAG large-area glow ceiling).
// 3. alpha(0%) <= alpha(50%) <= alpha(100%) across all progress & pulse01 with zero 0% > 50% inversion.
const TELEGRAPH_RING_STEADY_START = 0.76;
const TELEGRAPH_RING_STEADY_END = 0.84;
const TELEGRAPH_RING_FLASH_BOOST = 0.04;
const TELEGRAPH_RING_PULSE_SWING = 0.08;
const TELEGRAPH_RING_MAX_ALPHA = 0.96;

const TELEGRAPH_FILL_STEADY_START = 0.48;
const TELEGRAPH_FILL_STEADY_END = 0.52;
const TELEGRAPH_FILL_FLASH_BOOST = 0.03;
const TELEGRAPH_FILL_PULSE_SWING = 0.05;
const TELEGRAPH_FILL_MAX_ALPHA = 0.6;

const TELEGRAPH_ACCENT_STEADY_START = 0.8;
const TELEGRAPH_ACCENT_STEADY_END = 0.88;
const TELEGRAPH_ACCENT_FLASH_BOOST = 0.04;
const TELEGRAPH_ACCENT_PULSE_SWING = 0.06;
const TELEGRAPH_ACCENT_MAX_ALPHA = 0.98;

const TELEGRAPH_IMMINENT_PROGRESS = 0.8;
const MAX_OVERRIDE_FORM_CACHE_SIZE = 64;
const OVERRIDE_FORM_PROFILE_CACHE = new Map<string, BossFormVisualProfile>();

function sanitizeFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function normalizeFormIndex(formIndex: number): BossFormIndex {
  if (!Number.isFinite(formIndex) || formIndex < 2) {
    return 1;
  }
  if (formIndex < 3) {
    return 2;
  }
  return 3;
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

/** Zero-allocation case-insensitive ASCII substring search. */
function includesAsciiCI(haystack: string, needleLower: string): boolean {
  const nLen = needleLower.length;
  const hLen = haystack.length;
  if (nLen === 0 || nLen > hLen) {
    return false;
  }
  const limit = hLen - nLen;
  for (let i = 0; i <= limit; i += 1) {
    let matched = true;
    for (let j = 0; j < nLen; j += 1) {
      let c = haystack.charCodeAt(i + j);
      if (c >= 65 && c <= 90) {
        c += 32;
      }
      if (c !== needleLower.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return true;
    }
  }
  return false;
}

/** Zero-allocation case-insensitive ASCII full-string equality check. */
function equalsAsciiCI(a: string, lowerB: string): boolean {
  if (a.length !== lowerB.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    let c = a.charCodeAt(i);
    if (c >= 65 && c <= 90) {
      c += 32;
    }
    if (c !== lowerB.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/** Detects standalone "20" (e.g. tidebringer-20 / boss20) without misclassifying as Tier 2. */
function hasStandalone20(str: string): boolean {
  const len = str.length;
  for (let i = 0; i <= len - 2; i += 1) {
    if (str.charCodeAt(i) === 50 && str.charCodeAt(i + 1) === 48) {
      const prevIsDigit = i > 0 && isAsciiDigit(str.charCodeAt(i - 1));
      const nextIsDigit = i + 2 < len && isAsciiDigit(str.charCodeAt(i + 2));
      if (!prevIsDigit && !nextIsDigit) {
        return true;
      }
    }
  }
  return false;
}

function stripLeadingRomanPrefix(trimmedName: string): string {
  const firstChar = trimmedName.charCodeAt(0);
  // 'Ⅰ' (0x2160), 'Ⅱ' (0x2161), 'Ⅲ' (0x2162)
  if (firstChar === 0x2160 || firstChar === 0x2161 || firstChar === 0x2162) {
    const rest = trimmedName.slice(1).trim();
    return rest.length > 0 ? rest : trimmedName;
  }
  return trimmedName;
}

function lookupAbilityPreset(abilityKind: string): AbilityTelegraphPreset {
  switch (abilityKind) {
    case 'lunge_surge':
    case 'charge_interrupt':
      return ABILITY_PRESET_LUNGE_SURGE;
    case 'heat_flare':
      return ABILITY_PRESET_HEAT_FLARE;
    case 'summon_escort':
    case 'summon':
      return ABILITY_PRESET_SUMMON_ESCORT;
    case 'shield_overcharge':
    case 'shield_tether':
      return ABILITY_PRESET_SHIELD_OVERCHARGE;
    case 'ash_barrage':
    case 'ranged_barrage':
      return ABILITY_PRESET_ASH_BARRAGE;
    case 'gravity_pull':
      return ABILITY_PRESET_GRAVITY_PULL;
    case 'fissure_slam':
      return ABILITY_PRESET_FISSURE_SLAM;
    case 'overclock_nova':
    case 'rule_override':
      return ABILITY_PRESET_OVERCLOCK_NOVA;
    default:
      break;
  }

  // Case-insensitive match fallback for future/external event casing.
  if (abilityKind.length > 0) {
    if (equalsAsciiCI(abilityKind, 'lunge_surge') || equalsAsciiCI(abilityKind, 'charge_interrupt')) {
      return ABILITY_PRESET_LUNGE_SURGE;
    }
    if (equalsAsciiCI(abilityKind, 'heat_flare')) {
      return ABILITY_PRESET_HEAT_FLARE;
    }
    if (equalsAsciiCI(abilityKind, 'summon_escort') || equalsAsciiCI(abilityKind, 'summon')) {
      return ABILITY_PRESET_SUMMON_ESCORT;
    }
    if (equalsAsciiCI(abilityKind, 'shield_overcharge') || equalsAsciiCI(abilityKind, 'shield_tether')) {
      return ABILITY_PRESET_SHIELD_OVERCHARGE;
    }
    if (equalsAsciiCI(abilityKind, 'ash_barrage') || equalsAsciiCI(abilityKind, 'ranged_barrage')) {
      return ABILITY_PRESET_ASH_BARRAGE;
    }
    if (equalsAsciiCI(abilityKind, 'gravity_pull')) {
      return ABILITY_PRESET_GRAVITY_PULL;
    }
    if (equalsAsciiCI(abilityKind, 'fissure_slam')) {
      return ABILITY_PRESET_FISSURE_SLAM;
    }
    if (equalsAsciiCI(abilityKind, 'overclock_nova') || equalsAsciiCI(abilityKind, 'rule_override')) {
      return ABILITY_PRESET_OVERCLOCK_NOVA;
    }
  }

  return ABILITY_PRESET_DEFAULT;
}

/**
 * Resolves the presentation tier (1..4) for a Tidebringer with zero hot-path allocations.
 * Prioritizes explicit semantic ID tokens (`ironspine`, `veil`/`slag`/`molten`/`furnace`/`cinder`,
 * `breach`/`abyss`/`brood`/`void`/`rot`/`spine3`, `ashencrown`/`sovereign`/`final`/`omega`/`ashlord`/`terminus`,
 * and tier digits `4`/`3`/`2`), then falls back deterministically by tide number.
 */
export function resolveTidebringerTier(
  tide: number,
  tidebringerId?: string | null,
): TidebringerTier {
  if (typeof tidebringerId === 'string' && tidebringerId.length > 0) {
    // Fast-path canonical exact IDs with zero scans or allocations.
    if (tidebringerId === 'tidebringer-ironspine') {
      return 1;
    }
    if (tidebringerId === 'tidebringer-slagcore' || tidebringerId === 'tidebringer-veilcaster') {
      return 2;
    }
    if (tidebringerId === 'tidebringer-abyssal' || tidebringerId === 'tidebringer-breachfang') {
      return 3;
    }
    if (tidebringerId === 'tidebringer-sovereign' || tidebringerId === 'tidebringer-ashencrown') {
      return 4;
    }

    // Tier 4 Grand Finale semantic tokens (highest precedence).
    if (
      includesAsciiCI(tidebringerId, 'ashencrown') ||
      includesAsciiCI(tidebringerId, 'sovereign') ||
      includesAsciiCI(tidebringerId, 'final') ||
      includesAsciiCI(tidebringerId, 'omega') ||
      includesAsciiCI(tidebringerId, 'ashlord') ||
      includesAsciiCI(tidebringerId, 'terminus')
    ) {
      return 4;
    }

    // Tier 3 Abyssal Broodlord / Breachfang semantic tokens.
    if (
      includesAsciiCI(tidebringerId, 'breach') ||
      includesAsciiCI(tidebringerId, 'abyss') ||
      includesAsciiCI(tidebringerId, 'brood') ||
      includesAsciiCI(tidebringerId, 'void') ||
      includesAsciiCI(tidebringerId, 'rot') ||
      includesAsciiCI(tidebringerId, 'spine3')
    ) {
      return 3;
    }

    // Tier 2 Slagcore Colossus / Veilcaster semantic tokens.
    if (
      includesAsciiCI(tidebringerId, 'veil') ||
      includesAsciiCI(tidebringerId, 'slag') ||
      includesAsciiCI(tidebringerId, 'molten') ||
      includesAsciiCI(tidebringerId, 'furnace') ||
      includesAsciiCI(tidebringerId, 'cinder')
    ) {
      return 2;
    }

    // Explicit Tier 1 Ironspine match (case-insensitive / prefixed).
    if (includesAsciiCI(tidebringerId, 'ironspine')) {
      return 1;
    }

    // Numeric tier/tide hints (guard standalone "20" before checking bare "2").
    if (includesAsciiCI(tidebringerId, '4') || hasStandalone20(tidebringerId)) {
      return 4;
    }
    if (includesAsciiCI(tidebringerId, '3')) {
      return 3;
    }
    if (includesAsciiCI(tidebringerId, '2')) {
      return 2;
    }
  }

  if (!Number.isFinite(tide) || tide <= 7) {
    return 1;
  }
  if (tide <= 12) {
    return 2;
  }
  if (tide <= 17) {
    return 3;
  }
  return 4;
}

/**
 * Returns the pre-allocated immutable visual bundle for a Tidebringer (zero per-call allocation).
 */
export function getTidebringerVisualBundle(
  tide: number,
  tidebringerId?: string | null,
): TidebringerVisualBundle {
  if (typeof tidebringerId === 'string' && tidebringerId.length > 0) {
    if (
      tidebringerId === 'tidebringer-veilcaster' ||
      equalsAsciiCI(tidebringerId, 'tidebringer-veilcaster')
    ) {
      return VEILCASTER_BUNDLE;
    }
    if (
      tidebringerId === 'tidebringer-breachfang' ||
      equalsAsciiCI(tidebringerId, 'tidebringer-breachfang')
    ) {
      return BREACHFANG_BUNDLE;
    }
    if (
      tidebringerId === 'tidebringer-ashencrown' ||
      equalsAsciiCI(tidebringerId, 'tidebringer-ashencrown')
    ) {
      return ASHENCROWN_BUNDLE;
    }
  }
  const tier = resolveTidebringerTier(tide, tidebringerId);
  return TIDEBRINGER_VISUAL_BUNDLES[tier];
}

/**
 * Resolves the form visual profile for a Tidebringer bundle.
 * Returns the cached immutable profile directly (zero GC) when `overrideFormName` is omitted,
 * blank, or matches the bundle's built-in phase label; caches forward-compatible custom phase
 * names supplied by `tide-sys` to prevent per-frame churn.
 */
export function getTidebringerFormProfile(
  bundle: TidebringerVisualBundle,
  formIndex: number,
  flashEnabled: boolean,
  overrideFormName?: string,
): BossFormVisualProfile {
  const normalized = normalizeFormIndex(formIndex);
  const base = flashEnabled ? bundle.formsFlash[normalized] : bundle.formsSteady[normalized];

  if (overrideFormName === undefined) {
    return base;
  }

  const trimmed = overrideFormName.trim();
  if (trimmed.length === 0 || trimmed === base.phaseBanner) {
    return base;
  }

  const bareName = stripLeadingRomanPrefix(trimmed);
  const banner = `${ROMAN_PREFIX_BY_FORM[normalized]} ${bareName}`;
  if (banner === base.phaseBanner) {
    return base;
  }

  const cacheKey = `${bundle.idPattern}:${normalized}:${flashEnabled ? 1 : 0}:${bareName}`;
  const cached = OVERRIDE_FORM_PROFILE_CACHE.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const customProfile: BossFormVisualProfile = freezeValue<BossFormVisualProfile>({
    formIndex: normalized,
    phaseBanner: banner,
    phaseCallout: `${CN_PREFIX_BY_FORM[normalized]} · ${bareName}`,
    barFill: base.barFill,
    barTrim: base.barTrim,
    hullFill: base.hullFill,
    hullRim: base.hullRim,
    coreColor: base.coreColor,
    shieldColor: base.shieldColor,
    flashBurstColor: base.flashBurstColor,
  });

  if (OVERRIDE_FORM_PROFILE_CACHE.size >= MAX_OVERRIDE_FORM_CACHE_SIZE) {
    OVERRIDE_FORM_PROFILE_CACHE.clear();
  }
  OVERRIDE_FORM_PROFILE_CACHE.set(cacheKey, customProfile);
  return customProfile;
}

/**
 * Allocates a reusable mutable scratch record for zero-GC `resolveBossAbilityVisual()` calls.
 */
export function createBossAbilityTelegraphScratch(): MutableBossAbilityTelegraphVisual {
  return {
    abilityKind: 'unknown',
    shape: 'generic_ring',
    label: ABILITY_PRESET_DEFAULT.label,
    ringColor: ABILITY_PRESET_DEFAULT.ringSteadyColor,
    coreColor: ABILITY_PRESET_DEFAULT.coreSteadyColor,
    accentColor: ABILITY_PRESET_DEFAULT.accentSteadyColor,
    ringAlpha: TELEGRAPH_RING_STEADY_START,
    fillAlpha: TELEGRAPH_FILL_STEADY_START,
    accentAlpha: TELEGRAPH_ACCENT_STEADY_START,
    strokeWidthPx: ABILITY_PRESET_DEFAULT.strokeStartPx,
    radiusScale: ABILITY_PRESET_DEFAULT.radiusStart,
    progress: 0,
    isSteady: true,
    isImminent: false,
  };
}

/**
 * Resolves deterministic Boss ability telegraph colors, alphas, and geometry with optional
 * scratch output reuse (zero per-frame GC).
 *
 * Accessibility guarantees across ALL 8 known abilities + unknown fallback and ALL
 * `(progress, pulse01) ∈ [0, 1]²`:
 * - Blended ring, core fill, accent, and layered composite meet WCAG 1.4.11 >= 3.0:1 over #25282f asphalt.
 * - Continuous 0%..100% color & alpha ramp (`lerpHexColor` + alpha scaling) with strict luminance
 *   monotonicity across all flash intensities and zero 0% -> 1% color cliff or 0% > 50% inversion.
 * - `fillAlpha` stays strictly <= 0.60 (within 0.62 WCAG large-area glow ceiling).
 * - Steady non-oscillating visual output when `flashEnabled` is false or `flashIntensity <= 0`.
 */
export function resolveBossAbilityVisual(
  abilityKind: string,
  progress: number,
  pulse01: number,
  flashEnabled: boolean,
  flashIntensity: number,
  out?: MutableBossAbilityTelegraphVisual,
): BossAbilityTelegraphVisual {
  const target = out ?? createBossAbilityTelegraphScratch();
  const safeKind = typeof abilityKind === 'string' ? abilityKind : '';
  const preset = lookupAbilityPreset(safeKind);

  const safeProgress = clamp01(sanitizeFinite(progress, 0));
  const safePulse = clamp01(sanitizeFinite(pulse01, 0));
  const effectiveFlash =
    flashEnabled !== true
      ? 0
      : Number.isNaN(flashIntensity)
        ? 1
        : resolveSafeIntensity01(true, flashIntensity);
  const flashVisible = effectiveFlash > 0;

  const ringSteadyAlpha = lerp(
    TELEGRAPH_RING_STEADY_START,
    TELEGRAPH_RING_STEADY_END,
    safeProgress,
  );
  const fillSteadyAlpha = lerp(
    TELEGRAPH_FILL_STEADY_START,
    TELEGRAPH_FILL_STEADY_END,
    safeProgress,
  );
  const accentSteadyAlpha = lerp(
    TELEGRAPH_ACCENT_STEADY_START,
    TELEGRAPH_ACCENT_STEADY_END,
    safeProgress,
  );

  const ringAlpha = flashVisible
    ? clamp(
        ringSteadyAlpha +
          (TELEGRAPH_RING_FLASH_BOOST + TELEGRAPH_RING_PULSE_SWING * safePulse) * effectiveFlash,
        0,
        TELEGRAPH_RING_MAX_ALPHA,
      )
    : ringSteadyAlpha;

  const fillAlpha = flashVisible
    ? clamp(
        fillSteadyAlpha +
          (TELEGRAPH_FILL_FLASH_BOOST + TELEGRAPH_FILL_PULSE_SWING * safePulse) * effectiveFlash,
        0,
        TELEGRAPH_FILL_MAX_ALPHA,
      )
    : fillSteadyAlpha;

  const accentAlpha = flashVisible
    ? clamp(
        accentSteadyAlpha +
          (TELEGRAPH_ACCENT_FLASH_BOOST + TELEGRAPH_ACCENT_PULSE_SWING * safePulse) *
            effectiveFlash,
        0,
        TELEGRAPH_ACCENT_MAX_ALPHA,
      )
    : accentSteadyAlpha;

  target.abilityKind =
    preset === ABILITY_PRESET_DEFAULT
      ? safeKind.length > 0
        ? safeKind
        : 'unknown'
      : preset.canonicalKind;
  target.shape = preset.shape;
  target.label = preset.label;
  target.ringColor =
    effectiveFlash <= 0
      ? preset.ringSteadyColor
      : effectiveFlash >= 1
        ? preset.ringFlashColor
        : lerpHexColor(preset.ringSteadyColor, preset.ringFlashColor, effectiveFlash);
  target.coreColor =
    effectiveFlash <= 0
      ? preset.coreSteadyColor
      : effectiveFlash >= 1
        ? preset.coreFlashColor
        : lerpHexColor(preset.coreSteadyColor, preset.coreFlashColor, effectiveFlash);
  target.accentColor =
    effectiveFlash <= 0
      ? preset.accentSteadyColor
      : effectiveFlash >= 1
        ? preset.accentFlashColor
        : lerpHexColor(preset.accentSteadyColor, preset.accentFlashColor, effectiveFlash);
  target.ringAlpha = ringAlpha;
  target.fillAlpha = fillAlpha;
  target.accentAlpha = accentAlpha;
  target.strokeWidthPx = lerp(preset.strokeStartPx, preset.strokeEndPx, safeProgress);
  target.radiusScale = lerp(preset.radiusStart, preset.radiusEnd, safeProgress);
  target.progress = safeProgress;
  target.isSteady = !flashVisible;
  target.isImminent = safeProgress >= TELEGRAPH_IMMINENT_PROGRESS;

  return target;
}
