import { CARD_BY_ID } from '../data/cards.ts';
import { BATCH3A_CARD_BY_ID, BATCH3B_CARD_BY_ID, BATCH4A1_CARD_BY_ID, BATCH4B1_CARD_BY_ID, BATCH4B2_CARD_BY_ID, EXPANSION_CARD_BY_ID, type AllExpansionCardEffect, type ExpansionCardEffect, type StagedBatch4ACardEffect, type StagedBatch4B1CardEffect, type StagedBatch4B2CardEffect } from '../data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../data/tidebringers.ts';
import {
  ARMOR_MITIGATION_SCALE,
  BLADE_MAX_FLANK_ARC,
  BOSS_ENGAGE_Y,
  BOSS_SURGE_SNARE_FLOOR_MULT,
  clampThrottleTier,
  clearScratchArray,
  computeFlareSkitterPounceSpeedMult,
  DEFAULT_AIM_ANGLE,
  DEFAULT_MAX_HP,
  DEFAULT_TURRET_SPEC,
  FIXED_DT,
  getThrottleTierSpec,
  isBossLungeSurging,
  isBossPendingPhase1ArrivalSync,
  isInRedlineZone,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MIN_COLD_BORE_GEARSHIFT_HEAT_MULT,
  MIN_MOVING_ASHER_SPEED,
  REDLINE_MIN_RATIO,
  resolveColdBoreHeatFloor,
  resolveEffectiveKnockbackResist,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
} from './constants.ts';
import { nextRange } from './rng.ts';
import {
  MAX_DEPLOYABLES,
  type Asher,
  type BurnZone,
  type DeployableEntity,
  type DeployableKind,
  type ElectricFilament,
  type ExpansionCardModifiers,
  type PainShackleLink,
  type Projectile,
  type SimEvent,
  type SimInput,
  type SimState,
  type ThrottleTier,
  type VacuumSlipstreamLane,
} from './types.ts';

export function createDefaultExpansionCardModifiers(): ExpansionCardModifiers {
  return {
    hasGearshiftSurge: false,
    gearshiftTriggerCooldownTicks: 0,
    gearshiftWindowDurationTicks: 0,
    gearshiftMinShots: 0,
    gearshiftMaxShots: 0,
    gearshiftSurgeHeatMult: 1,
    gearshiftSurgeDamageMult: 1,
    gearshiftBonusCritChance: 0,
    gearshiftStaleThresholdTicks: 0,
    gearshiftStaleHeatMult: 1,
    gearshiftCooldownTicks: 0,
    gearshiftSurgeActive: false,
    gearshiftSurgeOriginTier: -1,
    gearshiftSurgeWindowTicks: 0,
    gearshiftSurgeExpireTicks: 0,
    gearshiftSurgeShotsUsed: 0,
    sameTierFiringTicks: 0,
    gearshiftHoldReleaseTicks: 0,
    hasRedlineGovernor: false,
    redlineGovHeatMult: 1,
    redlineGovPierceBonus: 0,
    redlineGovMortarBlastMult: 1,
    redlineGovArmorShredBonus: 0,
    redlineGovForcedOverheatRatio: 1,
    redlineGovSubRedlineDamageMult: 1,
    hasSkewerRupture: false,
    skewerFirstHitDamageMult: 1,
    skewerPerPierceBonus: 0,
    skewerMaxRampStacks: 0,
    skewerTotalPierceRampHardCap: 0,
    skewerRuptureIncomingBonus: 0,
    skewerRuptureDurationTicks: 0,
    guardrailMaxWallBounces: 0,
    guardrailUnbankedDamageMult: 1,
    guardrailBankedDamageMult: 1,
    guardrailBankedPierceBonus: 0,
    guardrailBankedArmorShredBonus: 0,
    guardrailBankedRangeMult: 1,
    hasOverkillConcussion: false,
    overkillDirectDamageMult: 1,
    overkillTransferRatio: 0,
    overkillRadiusRoadUnits: 0,
    overkillConeHalfAngleDeg: 0,
    overkillArmorShred: 0,
    overkillKnockbackRoadUnits: 0,
    overkillMaxBaseDamageMult: 0,
    overkillMaxTriggersPerTick: 0,
    overkillTriggersThisTick: 0,
    overkillVolleyIds: [],
    hasEmberDetonator: false,
    emberDirectDamageMult: 1,
    emberMaxChargesPerTarget: 0,
    emberMaxGlobalCharges: 0,
    emberChargeDurationTicks: 0,
    emberAttachCooldownTicks: 0,
    emberHoldFireDetonateTicks: 0,
    emberFlatBlastDamage: 0,
    emberBaseDamageScale: 0,
    emberAutoOverloadDamageMult: 1,
    emberBlastRadiusRoadUnits: 0,
    emberArmorShred: 0,
    emberBurnDurationTicks: 0,
    emberBurnDps: 0,
    emberHoldFireTicks: 0,
    globalEmberChargeCount: 0,
    emberVolleyPlants: [],
    hasArcConductor: false,
    arcDirectDamageMult: 1,
    arcAnchorDurationTicks: 0,
    arcMaxGlobalAnchors: 0,
    arcChainRadiusRoadUnits: 0,
    arcMaxHops: 0,
    arcDamageRatio: 0,
    arcArmorShred: 0,
    arcDischargeCooldownDurationTicks: 0,
    arcDischargeCooldownTicks: 0,
    lastArcDischargeTick: -1,
    hasAegisDischarge: false,
    aegisTideStartShield: 0,
    aegisMinMaxBarrier: 0,
    aegisHitsPerRefill: 0,
    aegisShieldRefillAmount: 0,
    aegisForgeCooldownResetTicks: 0,
    aegisShieldCostPerTrigger: 0,
    aegisDischargeIntervalTicks: 0,
    aegisEmpoweredDamageMult: 1,
    aegisUnempoweredDirectMult: 1,
    aegisEmpoweredArmorShredBonus: 0,
    aegisEmpoweredKnockbackRoadUnits: 0,
    aegisUnshieldedIncomingMult: 1,
    aegisHitCounter: 0,
    aegisForgeCooldownTicks: 0,
    aegisDischargeCooldownTicks: 0,
    aegisEmpoweredWindowTicks: 0,
    aegisEmpoweredMaxShots: 0,
    aegisEmpoweredRemainingTicks: 0,
    aegisEmpoweredShotsLeft: 0,
    aegisMaxShieldForgedPerTide: 0,
    aegisForgedInTide: 0,
    hasShoulderAutocannon: false,
    shoulderFireIntervalTicks: 0,
    shoulderTurretDamage: 0,
    shoulderTurretArmorShred: 0,
    shoulderTurretRangePx: 0,
    shoulderMaxAmmoCharges: 0,
    shoulderTideStartAmmoCharges: 0,
    shoulderHeatPerCharge: 0,
    shoulderMinBaseHeatFloorRatio: 0,
    shoulderAmmoCharges: 0,
    shoulderChargeHeatAccumulator: 0,
    lastMainHitAsherId: 0,
    lastMainHitTick: -1,
    hasArcPylon: false,
    pylonHeatThreshold: 0,
    pylonMinBaseHeatFloorRatio: 0,
    pylonLifetimeTicks: 0,
    pylonMaxActive: 0,
    pylonPulseIntervalTicks: 0,
    pylonPulseRadiusRoadUnits: 0,
    pylonPulseMaxTargets: 0,
    pylonPulseDamage: 0,
    pylonPulseArmorShred: 0,
    pylonRelayRadiusRoadUnits: 0,
    pylonRelayMaxTargets: 0,
    pylonRelayDamageRatio: 0,
    pylonRelayArmorShred: 0,
    pylonRelayCooldownDurationTicks: 0,
    pylonGlobalRelayCooldownTicks: 0,
    pylonDirectDamageMult: 1,
    pylonHeatAccumulator: 0,
    hasQuenchDischarge: false,
    quenchMinHeatRatio: 0.6,
    quenchCooldownResetTicks: 0,
    quenchCooldownTicks: 0,
    quenchMinVentHeat: 0,
    quenchMaxVentHeat: 0,
    quenchRangeRoadUnits: 0,
    quenchConeHalfAngleDeg: 0,
    quenchBaseDamage: 0,
    quenchDamagePerVentedHeat: 0,
    quenchArmorShred: 0,
    quenchSlowSpeedMult: 1,
    quenchSlowDurationTicks: 0,
    quenchCoolTierFireRateMult: 0.65,
    quenchRecoveryDurationTicks: 0,
    quenchRecoveryTicks: 0,
    hasCasingBypass: false,
    casingBypassRatio: 0,
    casingHeavyArmorShredBonus: 0,
    casingUnshieldedDamageMult: 1,
    casingSuppressShieldBreak: false,
    hasScorchFuelAir: false,
    fuelAirArmingGraceTicks: 0,
    fuelAirBlastRadiusMult: 1,
    fuelAirMaxBlastRadiusPx: 0,
    fuelAirRemainingBurnRatio: 0,
    fuelAirFlatBonusDamage: 0,
    fuelAirMinDamageCap: 0,
    fuelAirMaxBaseDamageCapMult: 0,
    fuelAirArmorShred: 0,
    fuelAirMaxDetonationsPerTick: 0,
    fuelAirDetonationsThisTick: 0,
    fuelAirHeatMult: 1,
    fuelAirMortarBlastMult: 1,
    hasPainShackle: false,
    shackleLinkTimeoutTicks: 0,
    shackleLinkMaxDistRoadUnits: 0,
    shackleDurationTicks: 0,
    shackleMaxActiveLinks: 0,
    shackleBreakDistRoadUnits: 0,
    shackleTransferRatio: 0,
    shackleBossTransferRatio: 0,
    shackleMaxBaseDamageCapMult: 0,
    shackleActiveHeatMult: 1,
    shackleArmorShred: 0.5,
    shackleDirectDamageMult: 1,
    lastShackleTargetId: 0,
    lastShackleHitTick: -1,
    lastShackleVolleyId: -1,
    hasBulwarkSlam: false,
    bulwarkTideStartShield: 0,
    bulwarkMinMaxBarrier: 0,
    bulwarkAbsorbThreshold: 0,
    bulwarkMinShatterAbsorb: 0,
    bulwarkCooldownResetTicks: 0,
    bulwarkCooldownTicks: 0,
    bulwarkMaxCycleAbsorbCap: 0,
    bulwarkSlamRadiusRoadUnits: 0,
    bulwarkBaseDamage: 0,
    bulwarkDamagePerAbsorbed: 0,
    bulwarkArmorShred: 0,
    bulwarkKnockbackRoadUnits: 0,
    bulwarkKbResistBypassRatio: 0,
    bulwarkNormalKnockbackMult: 1,
    bulwarkDirectDamageMult: 1,
    bulwarkAbsorbedAccum: 0,
    bulwarkRebuiltInTide: 0,
    hasFurnaceOverpressure: false, furnaceStacks: 0, furnaceHeatAccum: 0, furnaceIdleTicks: 0,
    furnaceOverpressureArmed: false, furnaceLastBlastShotSeq: 0, hasVacuumSlipstream: false,
    hasResonanceCrater: false, resonanceAnchorX: 0, resonanceAnchorY: 0, resonanceAnchorStacks: 0,
    resonanceAnchorExpireTick: -1, resonanceCooldownTicks: 0, resonanceMatchedVolleyId: 0,
    resonanceMatchedVolleyIds: [], resonancePendingVolleyId: 0, resonancePendingX: 0, resonancePendingY: 0,
    hasCapacitorStrike: false, capacitorConvertedBaseCrit: 0, capacitorChargeCount: 0,
    capacitorCooldownTicks: 0, capacitorLastVolleyId: 0, capacitorVolleyHitsUsed: 0, capacitorDecayTicks: 0, capacitorLastTargetId: 0,
    capacitorVolleyIds: [], capacitorVolleyHits: [],
    hasSlagMineStake: false, slagMineSpawnCooldownTicks: 0, slagMineLastFireTick: -1,
    lastOfferedRuleCardIds: [],
    consecutiveNoExpansionDrafts: 0,
    poolCardIds: [],
    emptyCardPool: false,
  };
}

export function getOrCreateExpansionMods(state: SimState): ExpansionCardModifiers {
  if (state.expansionMods === undefined) {
    state.expansionMods = createDefaultExpansionCardModifiers();
  }
  return state.expansionMods;
}

export function getUnshieldedIncomingDamageMultExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasAegisDischarge !== true) {
    return 1;
  }
  if (state.cardMods.ventBarrierHp > 0) {
    return 1;
  }
  return sanitizeFinite(em.aegisUnshieldedIncomingMult, 1.16, 1, 10);
}

export const EXPANSION_MAX_BURN_ZONES = 16;
export const EXPANSION_COND_MULT_SOFT_START = 4.0;
export const EXPANSION_COND_MULT_HARD_CEILING = 5.5;
export const EXPANSION_HEAT_MULT_FLOOR = 0.65;
const CROSS_TIDE_BARRIER_RETENTION_CAP = 24;
const PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS = 4;
const FUEL_AIR_TARGET_COOLDOWN_TICKS = 15;

export function getCrossTideBarrierRetentionCap(state: SimState): number {
  const cm = state.cardMods;
  let cap = CROSS_TIDE_BARRIER_RETENTION_CAP;
  if (cm.hasManualVentBarrier) {
    const purgeEffect = CARD_BY_ID['survival-emergency-purge-shield']?.ruleHook.effects.find(
      (e) => e.kind === 'manual_vent_barrier',
    );
    const purgeMax =
      purgeEffect && purgeEffect.kind === 'manual_vent_barrier'
        ? sanitizeFinite(purgeEffect.maxBarrier, 36, CROSS_TIDE_BARRIER_RETENTION_CAP, 1_000_000)
        : 36;
    cap = Math.max(cap, purgeMax);
  }
  const em = state.expansionMods;
  if (em?.hasWeldDroneBay === true) {
    const weldCap = sanitizeFinite(em.weldBarrierCap, WELD_CFG.barrierCap, 1, 36);
    cap = Math.max(cap, weldCap);
  }
  if (em?.hasSlagPlateConverter === true) {
    const ratio = clamp(
      sanitizeFinite(em.slagPlateBarrierCapRatio, SLAG_PLATE_CFG.barrierCapMaxHpRatio, 0.1, 2),
      0.1,
      2,
    );
    const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
    const slagCap = Math.max(1, Math.round(safeMaxHp * ratio));
    cap = Math.max(cap, slagCap);
  }
  if (em?.hasThermalShieldCapacitor === true) {
    const cap54 = sanitizeFinite(
      em.thermalShieldCap,
      THERMAL_SHIELD_CFG.shieldCap,
      1,
      1_000_000,
    );
    cap = Math.max(cap, cap54);
  }
  if (
    cm.hasManualVentBarrier ||
    em?.hasWeldDroneBay === true ||
    em?.hasSlagPlateConverter === true ||
    em?.hasThermalShieldCapacitor === true
  ) {
    return Math.min(sanitizeFinite(cm.ventBarrierMax, cap, 0, 1_000_000), cap);
  }
  return cap;
}
const ASHLANCE_NATIVE_RAMP_MAX_STACKS = 6;
const ARC_PRECRIT_TRIGGER_CAP_MULT = 2.0;
const PYLON_RELAY_SHARED_ARC_BUDGET = 5;
const EMBER_TRANSFER_RADIUS_PX = 80 * ROAD_TO_WORLD_SCALE;
const EMBER_MAX_PLANTS_PER_PROJECTILE = 2;
const EMBER_MAX_PLANTS_PER_VOLLEY = 3;
const EMBER_VOLLEY_HISTORY_MAX_ENTRIES = 16;
const EMBER_MAX_BURN_ZONES_PER_DETONATION = 4;
const BULWARK_REBUILD_RANGE_PX = 160 * ROAD_TO_WORLD_SCALE;
const BULWARK_REBUILD_AMOUNT = 2;
const BULWARK_MAX_REBUILD_PER_TIDE = 8;
const FURNACE_BLAST_KNOCKBACK_ROAD_UNITS = 35;
const ARC_TRANSFER_RADIUS_PX = 120 * ROAD_TO_WORLD_SCALE;
const SHOULDER_LEFT_X = 34;
const SHOULDER_RIGHT_X = 506;
const SHOULDER_Y = 710;
const SHOULDER_PROJECTILE_SPEED = 960;
const SHOULDER_PROJECTILE_RADIUS = 4;
const SHOULDER_MAIN_HIT_PRIORITY_TICKS = 90;
const PYLON_RADIUS_PX = 18;
const PYLON_MIN_X = 78;
const PYLON_MAX_X = 462;
const PYLON_MIN_Y = 180;
const PYLON_MAX_Y = 740;
const GEARSHIFT_EXPIRE_TICKS = 180;
const GEARSHIFT_RELEASE_DECAY_DELAY_TICKS = 30;
const GUARDRAIL_MIN_UPWARD_SLOPE = 0.15;

export const EXPANSION_IMPLEMENTED_EFFECT_KIND_LIST = [
  'throttle_gearshift_surge',
  'redline_governor_valve',
  'skewer_rupture_ramp',
  'guardrail_bankshot_ricochet',
  'overkill_concussion_blast',
  'ember_detonator_charges',
  'arc_conductor_web',
  'aegis_shield_discharge',
  'shoulder_autocannon_pair',
  'arc_pylon_beacon_deploy',
  'quench_discharge_cone',
  'casing_bypass_core',
  'scorch_fuel_air_blast',
  'pain_shackle_link',
  'kinetic_bulwark_slam',
  'furnace_overpressure_chamber',
  'vacuum_slipstream_lane',
  'resonance_crater_anchor',
  'capacitor_five_hit_strike',
  'slag_mine_stake_deploy',
  'cryo_inversion_redline',
  'terminal_pierce_execution',
  'cluster_cinderlets_on_crit',
  'trench_baffle_thorns',
  'weld_drone_bay',
  'slag_bleed_heat_band',
  'choke_bore_sabot',
  'slag_contagion_spread',
  'shred_resonance_arc',
  'emergency_bulkhead_last_stand',
  'volatile_ashfall_tide',
  'storm_pylon_surge_tide',
  'thermal_shield_capacitor',
  'thermal_sink_tower_deploy',
  'gravity_barricade_rig',
  'kiln_draft_bellows_tide',
  'rail_corridor_protocol_tide',
  'shatter_breach_charge',
  'twin_beam_filament',
  'slag_plate_converter',
] as const satisfies readonly AllExpansionCardEffect['kind'][];

const EXPANSION_IMPLEMENTED_EFFECT_KINDS: ReadonlySet<string> = new Set(
  EXPANSION_IMPLEMENTED_EFFECT_KIND_LIST,
);

export function isImplementedExpansionEffect(
  effect: { readonly kind: string },
): effect is AllExpansionCardEffect {
  return EXPANSION_IMPLEMENTED_EFFECT_KINDS.has(effect.kind);
}

export type ExpansionDamageSource =
  | 'direct_projectile'
  | 'returning_blade'
  | 'mortar_direct'
  | 'overkill_blast'
  | 'ember_detonate'
  | 'arc_chain'
  | 'deployable_shot'
  | 'burn_zone'
  | 'corpse_shrapnel'
  | 'overheat_blast'
  | 'counter_salvo'
  | 'quench_cone'
  | 'fuel_air_blast'
  | 'bulwark_slam'
  | 'furnace_blast'
  | 'resonance_crater'
  | 'capacitor_strike'
  | 'slag_mine_blast'
  | 'cinderlet_blast'
  | 'trench_spike'
  | 'slag_bleed'
  | 'slag_contagion'
  | 'shred_resonance'
  | 'thermal_sink_aura'
  | 'gravity_barricade_blast'
  | 'volatile_ashfall_blast'
  | 'storm_pylon_chain'
  | 'shatter_breach_cone'
  | 'electric_filament';

export interface ExpansionDamageParams {
  readonly rawDamage: number;
  readonly armorShred: number;
  readonly hitX: number;
  readonly hitY: number;
  readonly angle: number;
  readonly isCrit: boolean;
  readonly piercedCount: number;
  readonly shrapnelDepth?: number;
  readonly isDot?: boolean;
  readonly damageSource: ExpansionDamageSource;
}

export interface ExpansionDamageOutcome {
  appliedDamage: number;
  clampedOrBlocked: boolean;
  effectiveArmorShred?: number;
  shieldBeforeHit?: number;
  hardnessAtHit?: number;
  critMultApplied?: number;
}

export interface ExternalTurretDamageResult {
  readonly blockedByAegis: boolean;
  readonly blockedByInvuln: boolean;
  readonly appliedDamage: number;
}

export interface ExpansionDamageCallbacks {
  readonly applyDamage: (
    state: SimState,
    asher: Asher,
    params: ExpansionDamageParams,
    events: SimEvent[],
    outcomeOut?: ExpansionDamageOutcome,
  ) => void;
  readonly queueKnockback?: (asher: Asher, rawKnockbackPx: number) => void;
  readonly applyImmediateKnockback?: (
    state: SimState,
    targets: readonly Asher[],
    rawKnockbackPx: number,
  ) => void;
  readonly applyImmediateCustomKnockback?: (
    state: SimState,
    entries: ReadonlyArray<{ readonly asher: Asher; readonly pushPx: number }>,
    clampBehindWallEdge?: boolean,
  ) => void;
  readonly markAsherKilled?: () => void;
  readonly syncGridAdditions?: () => void;
  readonly applyExternalTurretDamage?: (
    state: SimState,
    source: Asher,
    rawDamage: number,
    events: SimEvent[],
  ) => ExternalTurretDamageResult | void;
}

export interface ExpansionShotMods {
  directDamageMult: number;
  burnDpsMult: number;
  bonusCritChance: number;
  heatMult: number;
  extraArmorShred: number;
  extraPierce: number;
  mortarBlastMult: number;
  extraKnockbackPerProj: number;
  isShieldEmpowered: boolean;
  shieldEmpowerDamageMult?: number;
  shieldEmpowerArmorShredBonus?: number;
  gearshiftSurgeDamageMult?: number;
  gearshiftSurgeHeatMult?: number;
  gearshiftSurgeBonusCrit?: number;
  isAegisForgeShot: boolean;
  wallBouncesLeft: number;
  suppressRedlineDamageBonus: boolean;
  extraSpreadRad: number;
  furnaceBlastStacks: number;
  furnaceBlastShotSeq: number;
  furnaceOutboundMult: number;
}

// Module-level zero-allocation scratch buffers for 60Hz hot path
export const expansionShotModsScratch: ExpansionShotMods = {
  directDamageMult: 1,
  burnDpsMult: 1,
  bonusCritChance: 0,
  heatMult: 1,
  extraArmorShred: 0,
  extraPierce: 0,
  mortarBlastMult: 1,
  extraKnockbackPerProj: 0,
  isShieldEmpowered: false,
  shieldEmpowerDamageMult: 1,
  shieldEmpowerArmorShredBonus: 0,
  gearshiftSurgeDamageMult: 1,
  gearshiftSurgeHeatMult: 1,
  gearshiftSurgeBonusCrit: 0,
  isAegisForgeShot: false,
  wallBouncesLeft: 0,
  suppressRedlineDamageBonus: false,
  extraSpreadRad: 0,
  furnaceBlastStacks: 0,
  furnaceBlastShotSeq: 0,
  furnaceOutboundMult: 1,
};

const overkillTargetsScratch: Asher[] = [];
const overkillSurvivedScratch: Asher[] = [];
const emberBlastTargetsScratch: Asher[] = [];
const emberTargetBlastCountScratch = new Map<number, number>();
const emberMassQueueScratch: Asher[] = [];
const emberMassXScratch: number[] = [];
const emberMassYScratch: number[] = [];
const emberMassChargesScratch: number[] = [];
const emberMassCarrierIdsScratch: number[] = [];
const arcVisitedAsherIdsScratch: number[] = [];
const arcVisitedPylonIdsScratch: number[] = [];
const pylonPulseCandidatesScratch: Asher[] = [];
const pylonPulseDistSqScratch: number[] = [];
const pylonRelayCandidatesScratch: Asher[] = [];
const pylonRelayDistSqScratch: number[] = [];
const pylonRelayHitIdsScratch: number[] = [];
const pylonRelayAnchoredTargetsScratch: Asher[] = [];
const pylonRelayAnchoredXScratch: number[] = [];
const pylonRelayAnchoredYScratch: number[] = [];
const pylonRelayAnchoredTriggerDmgScratch: number[] = [];
const pylonRelayOutcomeScratch: ExpansionDamageOutcome = {
  appliedDamage: 0,
  clampedOrBlocked: false,
};
const quenchTargetsScratch: Asher[] = [];
const fuelAirTargetsScratch: Asher[] = [];
const shacklePartnerIdsScratch: number[] = [];
const shackleActiveLinksScratch: PainShackleLink[] = [];
const bulwarkTargetsScratch: Asher[] = [];
const bulwarkKbEntryPool: Array<{ asher: Asher; pushPx: number }> = [];
const bulwarkKbEntriesScratch: Array<{ readonly asher: Asher; readonly pushPx: number }> = [];
const batch2bBlastTargetsScratch: Asher[] = [];
const batch2bBlastSurvivedScratch: Asher[] = [];
const capacitorVisitedIdsScratch: number[] = [];
const SLAG_MINE_STAKE_RADIUS_PX = 14;
const SLAG_MINE_MIN_SPACING_SQ = 56 * 56;
function readBatch2BEffect<K extends ExpansionCardEffect['kind']>(cardId: string, kind: K): Extract<ExpansionCardEffect, { readonly kind: K }> {
  const eff = EXPANSION_CARD_BY_ID[cardId]?.ruleHook.effects[0];
  if (eff === undefined || eff.kind !== kind) throw new Error(`Missing Batch 2B config ${cardId}/${kind}`);
  return eff as Extract<ExpansionCardEffect, { readonly kind: K }>;
}
const FURNACE_CFG = readBatch2BEffect('chassis-furnace-overpressure', 'furnace_overpressure_chamber');
const FUEL_AIR_CFG = readBatch2BEffect('ballistics-scorch-fuel-air', 'scorch_fuel_air_blast');
const VACUUM_CFG = readBatch2BEffect('ballistics-vacuum-slipstream', 'vacuum_slipstream_lane');
const QUENCH_CFG = readBatch2BEffect('chassis-quench-discharge', 'quench_discharge_cone');
const RESONANCE_CFG = readBatch2BEffect('ballistics-resonance-crater', 'resonance_crater_anchor');
const CAPACITOR_CFG = readBatch2BEffect('ballistics-capacitor-strike', 'capacitor_five_hit_strike');
const SLAG_MINE_CFG = readBatch2BEffect('ballistics-slag-mine-stake', 'slag_mine_stake_deploy');
const trenchSpikeTargetsScratch: Asher[] = [];
const cinderletOverlapIdsScratch: number[] = [];
const cinderletOverlapCountsScratch: number[] = [];
const CRYO_FIRE_RATE_MULT_FLOOR = 0.55;
const WELD_DRONE_LEFT_X = 96;
const WELD_DRONE_RIGHT_X = 444;
const WELD_DRONE_Y = 826;
const WELD_DRONE_RADIUS_PX = 12;
const MAX_WELD_DRONES = 2;
function readBatch3AEffect<K extends ExpansionCardEffect['kind']>(cardId: string, kind: K): Extract<ExpansionCardEffect, { readonly kind: K }> {
  const eff = BATCH3A_CARD_BY_ID[cardId]?.ruleHook.effects[0];
  if (eff === undefined || eff.kind !== kind) throw new Error(`Missing Batch 3A config ${cardId}/${kind}`);
  return eff as Extract<ExpansionCardEffect, { readonly kind: K }>;
}
const CRYO_CFG = readBatch3AEffect('chassis-cryo-inversion-core', 'cryo_inversion_redline');
const TERMINAL_CFG = readBatch3AEffect('ballistics-terminal-execution', 'terminal_pierce_execution');
const CINDERLET_CFG = readBatch3AEffect('ballistics-cluster-cinderlets', 'cluster_cinderlets_on_crit');
const TRENCH_CFG = readBatch3AEffect('survival-trench-baffle', 'trench_baffle_thorns');
const WELD_CFG = readBatch3AEffect('survival-weld-drone-bay', 'weld_drone_bay');
function readBatch3BEffect<K extends ExpansionCardEffect['kind']>(cardId: string, kind: K): Extract<ExpansionCardEffect, { readonly kind: K }> {
  const eff = BATCH3B_CARD_BY_ID[cardId]?.ruleHook.effects[0];
  if (eff === undefined || eff.kind !== kind) throw new Error(`Missing Batch 3B config ${cardId}/${kind}`);
  return eff as Extract<ExpansionCardEffect, { readonly kind: K }>;
}
const SLAG_BLEED_CFG = readBatch3BEffect('chassis-slag-bleed-cooler', 'slag_bleed_heat_band');
const CHOKE_BORE_CFG = readBatch3BEffect('chassis-choke-bore-sabot', 'choke_bore_sabot');
const CONTAGION_CFG = readBatch3BEffect('ballistics-slag-contagion', 'slag_contagion_spread');
const SHRED_RES_CFG = readBatch3BEffect('ballistics-shred-resonance', 'shred_resonance_arc');
const BULKHEAD_CFG = readBatch3BEffect('survival-emergency-bulkhead', 'emergency_bulkhead_last_stand');
function readBatch4B1Effect<K extends StagedBatch4B1CardEffect['kind']>(cardId: string, kind: K): Extract<StagedBatch4B1CardEffect, { readonly kind: K }> {
  const eff = BATCH4B1_CARD_BY_ID[cardId]?.ruleHook.effects[0];
  if (eff === undefined || eff.kind !== kind) throw new Error(`Missing Batch 4B-1 config ${cardId}/${kind}`);
  return eff as Extract<StagedBatch4B1CardEffect, { readonly kind: K }>;
}
const VOLATILE_ASHFALL_CFG = readBatch4B1Effect('tide-volatile-ashfall', 'volatile_ashfall_tide');
const STORM_PYLON_CFG = readBatch4B1Effect('tide-storm-pylon-surge', 'storm_pylon_surge_tide');
const THERMAL_SHIELD_CFG = readBatch4B1Effect('survival-thermal-shield-capacitor', 'thermal_shield_capacitor');
const MAX_VOLATILE_DETONATIONS_PER_TRIGGER = 4;
const VOLATILE_CASCADE_HOP_DECAY = 0.75;
const VOLATILE_CASCADE_MIN_MULT = 0.5;
const VOLATILE_BOSS_DAMAGE_CAP_MULT = 2;
const STORM_PYLON_COOLDOWN_TICKS = 27;
const STORM_PYLON_HOP_DECAY = 0.9;
const volatileQueueScratch: Asher[] = [];
const volatileProcessedIdsScratch: number[] = [];
const volatileTargetsScratch: Asher[] = [];
let volatileDetonationLoopActive = false;
const stormChainVisitedIdsScratch: number[] = [];
let stormChainLoopActive = false;
const thermalShieldBuyoutScratch = {
  active: false,
  consumed: 0,
  cancelled: false,
  cutTicks: 0,
  cutSec: 0,
  resetHeat: 0,
};
function readBatch4B2Effect<K extends StagedBatch4B2CardEffect['kind']>(cardId: string, kind: K): Extract<StagedBatch4B2CardEffect, { readonly kind: K }> {
  const eff = BATCH4B2_CARD_BY_ID[cardId]?.ruleHook.effects[0];
  if (eff === undefined || eff.kind !== kind) throw new Error(`Missing Batch 4B-2 config ${cardId}/${kind}`);
  return eff as Extract<StagedBatch4B2CardEffect, { readonly kind: K }>;
}
const THERMAL_SINK_CFG = readBatch4B2Effect('chassis-thermal-sink-tower', 'thermal_sink_tower_deploy');
const GRAVITY_BARRICADE_CFG = readBatch4B2Effect('tide-gravity-barricade-rig', 'gravity_barricade_rig');
const THERMAL_SINK_RADIUS_PX = 16;
const THERMAL_SINK_PULSE_INTERVAL_TICKS = 15;
const THERMAL_SINK_MIN_Y = 180;
const THERMAL_SINK_MAX_Y = 740;
const THERMAL_SINK_EDGE_INSET_PX = 34;
const GRAVITY_BARRICADE_LEFT_X = 160;
const GRAVITY_BARRICADE_RIGHT_X = 380;
const GRAVITY_BARRICADE_Y = 480;
const GRAVITY_BARRICADE_PERSIST_TICKS = 999_999;
const GRAVITY_BARRICADE_CHEW_INTERVAL_TICKS = 30;
const GRAVITY_BARRICADE_CHEW_PAD_PX = 12;
const thermalSinkTargetsScratch: Asher[] = [];
function readBatch4AEffect<K extends StagedBatch4ACardEffect['kind']>(cardId: string, kind: K): Extract<StagedBatch4ACardEffect, { readonly kind: K }> {
  const eff = BATCH4A1_CARD_BY_ID[cardId]?.ruleHook.effects[0];
  if (eff === undefined || eff.kind !== kind) throw new Error(`Missing Batch 4A config ${cardId}/${kind}`);
  return eff as Extract<StagedBatch4ACardEffect, { readonly kind: K }>;
}
const KILN_DRAFT_CFG = readBatch4AEffect('tide-kiln-draft-bellows', 'kiln_draft_bellows_tide');
const RAIL_CORRIDOR_CFG = readBatch4AEffect('tide-rail-corridor-protocol', 'rail_corridor_protocol_tide');
const SHATTER_BREACH_CFG = readBatch4AEffect('ballistics-shatter-breach-charge', 'shatter_breach_charge');
const TWIN_BEAM_CFG = readBatch4AEffect('chassis-twin-beam-filament', 'twin_beam_filament');
const SLAG_PLATE_CFG = readBatch4AEffect('survival-slag-plate-converter', 'slag_plate_converter');
const FILAMENT_HALF_WIDTH_PX = 8;
const shatterBreachTargetsScratch: Asher[] = [];
const shatterBreachSurvivedScratch: Asher[] = [];
let shatterBreachLoopActive = false;
let expansionSideKillSeq = 0;

export function getExpansionSideKillSeq(): number {
  return expansionSideKillSeq;
}

export function notifyExpansionSideKill(): void {
  expansionSideKillSeq += 1;
}
const filamentTargetsScratch: Asher[] = [];
const slagBleedTargetsScratch: Asher[] = [];

const scorchBurnTargetsScratch: Asher[] = [];
let scorchBurnInitialTicksScratch = new Float64Array(256);
let scorchBurnInitialDpsScratch = new Float64Array(256);
let scorchBurnInitialShredScratch = new Float64Array(256);
function ensureScorchBurnSnapshotCapacity(needed: number): void {
  if (needed <= scorchBurnInitialTicksScratch.length) {
    return;
  }
  let cap = scorchBurnInitialTicksScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  scorchBurnInitialTicksScratch = new Float64Array(cap);
  scorchBurnInitialDpsScratch = new Float64Array(cap);
  scorchBurnInitialShredScratch = new Float64Array(cap);
}
const scorchWonIdsScratch: number[] = [];
const scorchBurnMergedIdsScratch: number[] = [];
let scorchBurnDecayTrackingActive = false;
const deferredScorchDecayAshersScratch: Asher[] = [];
const deferredScorchDecayPriorTicksScratch: number[] = [];
const shredArcTargetsScratch: Asher[] = [];
const shredArcDistSqScratch: number[] = [];
const contagionTargetsScratch: readonly Asher[][] = [[], [], []];
const contagionDistSqScratch: readonly number[][] = [[], [], []];
const contagionTxScratch: readonly number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
const contagionTyScratch: readonly number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
const SLAG_CONTAGION_COOLDOWN_TICKS = 15;
let slagContagionChainDepth = 0;
let slagContagionDepth2Count = 0;
let lastSlagContagionAddedEmber = false;
interface SlagContagionFiredTracker {
  tick: number;
  ids: number[];
}
const slagContagionFiredByState = new WeakMap<SimState, SlagContagionFiredTracker>();
const slagMineBlastKilledScratch: Asher[] = [];

function getSlagContagionFiredTracker(
  state: SimState,
  create: boolean,
): SlagContagionFiredTracker | undefined {
  let tracker = slagContagionFiredByState.get(state);
  if (tracker === undefined) {
    if (!create) return undefined;
    tracker = { tick: state.tick, ids: [] };
    slagContagionFiredByState.set(state, tracker);
    return tracker;
  }
  if (tracker.tick !== state.tick) {
    tracker.tick = state.tick;
    clearScratchArray(tracker.ids);
  }
  return tracker;
}

function clearSlagContagionFiredForAsher(state: SimState, asherId: number): void {
  const tracker = getSlagContagionFiredTracker(state, false);
  if (tracker === undefined) return;
  const ids = tracker.ids;
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    if (ids[i] === asherId) {
      const last = ids.length - 1;
      ids[i] = ids[last]!;
      ids.length = last;
    }
  }
}

function markSlagContagionFiredForAsher(state: SimState, asherId: number): void {
  const tracker = getSlagContagionFiredTracker(state, true)!;
  const ids = tracker.ids;
  for (let i = 0; i < ids.length; i += 1) {
    if (ids[i] === asherId) return;
  }
  ids.push(asherId);
}

export function hasSlagContagionFiredForAsherExpansion(state: SimState, asherId: number): boolean {
  const tracker = getSlagContagionFiredTracker(state, false);
  if (tracker === undefined) {
    return false;
  }
  const ids = tracker.ids;
  for (let i = 0; i < ids.length; i += 1) {
    if (ids[i] === asherId) return true;
  }
  return false;
}
const segmentCircleScratch = { tHit: 0, hitX: 0, hitY: 0 };
const shoulderInterceptScratch = { vx: 0, vy: -SHOULDER_PROJECTILE_SPEED, aimX: 0, aimY: 0 };

interface MutableExpansionDamageParams {
  rawDamage: number;
  armorShred: number;
  hitX: number;
  hitY: number;
  angle: number;
  isCrit: boolean;
  piercedCount: number;
  shrapnelDepth: number | undefined;
  isDot: boolean | undefined;
  damageSource: ExpansionDamageSource;
}

const EXPANSION_DAMAGE_SCRATCH_POOL: readonly MutableExpansionDamageParams[] = [
  {
    rawDamage: 0.5,
    armorShred: 0.5,
    hitX: 0.5,
    hitY: 0.5,
    angle: 0.5,
    isCrit: false,
    piercedCount: 0,
    shrapnelDepth: undefined,
    isDot: undefined,
    damageSource: 'arc_chain',
  },
  {
    rawDamage: 0.5,
    armorShred: 0.5,
    hitX: 0.5,
    hitY: 0.5,
    angle: 0.5,
    isCrit: false,
    piercedCount: 0,
    shrapnelDepth: undefined,
    isDot: undefined,
    damageSource: 'arc_chain',
  },
  {
    rawDamage: 0.5,
    armorShred: 0.5,
    hitX: 0.5,
    hitY: 0.5,
    angle: 0.5,
    isCrit: false,
    piercedCount: 0,
    shrapnelDepth: undefined,
    isDot: undefined,
    damageSource: 'arc_chain',
  },
  {
    rawDamage: 0.5,
    armorShred: 0.5,
    hitX: 0.5,
    hitY: 0.5,
    angle: 0.5,
    isCrit: false,
    piercedCount: 0,
    shrapnelDepth: undefined,
    isDot: undefined,
    damageSource: 'arc_chain',
  },
];
let expansionDamageScratchDepth = 0;

function invokeExpansionApplyDamage(
  callbacks: ExpansionDamageCallbacks,
  state: SimState,
  target: Asher,
  rawDamage: number,
  armorShred: number,
  hitX: number,
  hitY: number,
  angle: number,
  damageSource: ExpansionDamageSource,
  events: SimEvent[],
  shrapnelDepth?: number,
  outcomeOut?: ExpansionDamageOutcome,
  isDot?: boolean,
): void {
  const depth = expansionDamageScratchDepth;
  const slot: MutableExpansionDamageParams =
    depth < EXPANSION_DAMAGE_SCRATCH_POOL.length
      ? EXPANSION_DAMAGE_SCRATCH_POOL[depth]!
      : {
          rawDamage: 0,
          armorShred: 0,
          hitX: 0,
          hitY: 0,
          angle: 0,
          isCrit: false,
          piercedCount: 0,
          shrapnelDepth: undefined,
          isDot: undefined,
          damageSource,
        };
  slot.rawDamage = rawDamage;
  slot.armorShred = armorShred;
  slot.hitX = hitX;
  slot.hitY = hitY;
  slot.angle = angle;
  slot.isCrit = false;
  slot.piercedCount = 0;
  slot.shrapnelDepth = shrapnelDepth;
  slot.isDot = isDot;
  slot.damageSource = damageSource;
  expansionDamageScratchDepth = depth + 1;
  try {
    callbacks.applyDamage(state, target, slot, events, outcomeOut);
  } finally {
    expansionDamageScratchDepth = depth;
  }
}

function getOrInitDeployables(state: SimState): DeployableEntity[] {
  if (!Array.isArray(state.deployables)) {
    state.deployables = [];
  }
  return state.deployables;
}

function getOrInitPainShackles(state: SimState): PainShackleLink[] {
  if (!Array.isArray(state.painShackles)) {
    state.painShackles = [];
  }
  return state.painShackles;
}

function getOrInitVacuumLanes(state: SimState): VacuumSlipstreamLane[] {
  if (!Array.isArray(state.vacuumLanes)) state.vacuumLanes = [];
  return state.vacuumLanes;
}

export function getGlobalKnockbackMultExpansion(state: SimState): number {
  const em = state.expansionMods;
  return em?.hasVacuumSlipstream === true
    ? sanitizeFinite(em.vacuumKnockbackMult, VACUUM_CFG.knockbackMultiplier, 0, 10)
    : 1;
}

export function getOverheatCoolRateMultExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined) return 1;
  let mult = 1;
  if (em.hasFurnaceOverpressure === true) {
    const stacks = Math.trunc(em.furnaceStacks ?? 0);
    if (stacks >= 5) {
      mult = 10 / 7;
    } else if (stacks >= 3) {
      mult = 4 / 3;
    } else if (stacks >= 2) {
      mult = 1.25;
    }
  }
  if (em.hasCryoInversion === true) {
    const red = clamp(sanitizeFinite(em.cryoOverheatLockReductionRatio, CRYO_CFG.overheatLockReductionRatio, 0, 0.9), 0, 0.9);
    if (red > 0) mult *= 1 / (1 - red);
  }
  return mult;
}

export function getCryoHotFireRateMultExpansion(state: SimState, heatRatioOverride?: number): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasCryoInversion !== true) return 1;
  let ratio: number;
  if (heatRatioOverride !== undefined) {
    ratio = clamp(sanitizeFinite(heatRatioOverride, 0, 0, 1), 0, 1);
  } else {
    const maxHeat = sanitizeFinite(state.turret.spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
    ratio = maxHeat > 0 ? clamp(sanitizeFinite(state.turret.heat, 0, 0, 1_000_000) / maxHeat, 0, 1) : 0;
  }
  const lowMin = clamp(sanitizeFinite(state.turret.redlineMinRatio, CRYO_CFG.lowRedlineMinRatio, 0, 1), 0, 1);
  const lowMax = clamp(sanitizeFinite(state.turret.redlineMaxRatio, CRYO_CFG.lowRedlineMaxRatio, lowMin, 1), lowMin, 1);
  if (!state.turret.overheated && ratio >= lowMin - 1e-9 && ratio <= lowMax + 1e-9) {
    return sanitizeFinite(
      em.cryoRedlineFireRateMult,
      CRYO_CFG.coldFireRateMultiplier,
      0.1,
      10,
    );
  }
  const startRatio = clamp(sanitizeFinite(em.cryoHotPenaltyStartRatio, CRYO_CFG.hotFireRatePenaltyStartRatio, 0, 1), 0, 1);
  if (ratio <= startRatio + 1e-9) return 1;
  const penaltyPer10 = sanitizeFinite(em.cryoHotPenaltyPer10Pct, CRYO_CFG.hotFireRatePenaltyPer10Pct, 0, 1);
  return Math.max(CRYO_FIRE_RATE_MULT_FLOOR, 1 - (ratio - startRatio) * 10 * penaltyPer10);
}

export function isShieldBreakSuppressedExpansion(state: SimState): boolean {
  const em = state.expansionMods;
  return em !== undefined && em.hasCasingBypass === true && em.casingSuppressShieldBreak === true;
}

export function computeExpansionThrottleFireRateMult(
  state: SimState,
  tier: ThrottleTier,
  baseTierFireRateMult: number,
  overrideQuenchRecoveryActive?: boolean,
): number {
  const em = state.expansionMods;
  const recoveryActive =
    overrideQuenchRecoveryActive !== undefined
      ? overrideQuenchRecoveryActive
      : (em?.quenchRecoveryTicks ?? 0) > 0;
  if (em !== undefined && em.hasQuenchDischarge === true && (tier === 0 || recoveryActive)) {
    return sanitizeFinite(
      em.quenchCoolTierFireRateMult,
      QUENCH_CFG.coolTierFireRateMultiplier,
      0.05,
      10,
    );
  }
  return baseTierFireRateMult;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function round2(value: number): number {
  const rounded = Number(value.toFixed(2));
  return rounded === 0 ? 0 : rounded;
}

function round4(value: number): number {
  const rounded = Number(value.toFixed(4));
  return rounded === 0 ? 0 : rounded;
}

function sanitizeFinite(
  value: number | undefined,
  fallback: number,
  min: number,
  max?: number,
): number {
  const safe = typeof value === 'number' && value - value === 0 ? value : fallback;
  const lowered = safe < min ? min : safe;
  const clamped = max !== undefined && lowered > max ? max : lowered;
  return clamped === 0 ? 0 : clamped;
}

function sanitizeInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const truncated = Math.trunc(sanitizeFinite(value, fallback, min, max));
  return truncated === 0 ? 0 : truncated;
}

function safeAngle(angle: number, fallback = DEFAULT_AIM_ANGLE): number {
  if (!Number.isFinite(angle)) {
    return fallback;
  }
  return angle === 0 ? 0 : angle;
}

function decrementFiniteTicks(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.max(0, Math.trunc(value) - 1);
}

function getEffectiveCritMultiplier(state: SimState): number {
  const spec = state.turret.spec;
  const cm = state.cardMods;
  const maxStacks = Math.max(
    0,
    Math.trunc(sanitizeFinite(cm.offspringMaxStacksPerTide, 0, 0, 1_000)),
  );
  const stacks =
    maxStacks > 0
      ? Math.max(0, Math.trunc(sanitizeFinite(cm.offspringHarvestStacks, 0, 0, maxStacks)))
      : 0;
  const bonusMult = stacks * sanitizeFinite(cm.offspringCritMultPerKill, 0, 0, 100);
  let mult = Math.max(
    1,
    sanitizeFinite(spec.critMultiplier, DEFAULT_TURRET_SPEC.critMultiplier, 1, 100) +
      bonusMult +
      getKilnDraftCritMultBonusExpansion(state),
  );
  const em = state.expansionMods;
  if (em !== undefined && em.hasClusterCinderlets === true) {
    const cap = sanitizeFinite(em.cinderletMaxCritMultCap, CINDERLET_CFG.maxCritMultiplierCap, 1, 10);
    if (mult > cap) mult = cap;
  }
  return mult;
}

function resolveAppliedCritMult(state: SimState, applied?: number): number {
  return applied !== undefined && Number.isFinite(applied) && applied > 1
    ? applied
    : getEffectiveCritMultiplier(state);
}

const CHARGE_RELEASE_DAMAGE_MULT_BY_CARD_ID: Record<string, number> = Object.create(null);
const CHARGE_RELEASE_FIRE_RATE_MULT_BY_CARD_ID: Record<string, number> = Object.create(null);
const SPLIT_PROJECTILE_DAMAGE_MULT_BY_CARD_ID: Record<string, number> = Object.create(null);
const SPLIT_PROJECTILE_COUNT_MULT_BY_CARD_ID: Record<string, number> = Object.create(null);
for (const card of Object.values(CARD_BY_ID)) {
  const effects = card.ruleHook.effects;
  for (let e = 0; e < effects.length; e += 1) {
    const eff = effects[e]!;
    if (eff.kind === 'charge_release_cadence') {
      const d = sanitizeFinite(eff.damageMultiplier, 1, 0.01, 100);
      const f = sanitizeFinite(eff.fireRateMultiplier, 1, 0.01, 100);
      if (d > 0) {
        CHARGE_RELEASE_DAMAGE_MULT_BY_CARD_ID[card.id] =
          (CHARGE_RELEASE_DAMAGE_MULT_BY_CARD_ID[card.id] ?? 1) * d;
      }
      if (f > 0) {
        CHARGE_RELEASE_FIRE_RATE_MULT_BY_CARD_ID[card.id] =
          (CHARGE_RELEASE_FIRE_RATE_MULT_BY_CARD_ID[card.id] ?? 1) * f;
      }
    } else if (eff.kind === 'split_projectile') {
      const sd = sanitizeFinite(eff.damageMultiplier, 1, 0.01, 100);
      if (sd > 0 && sd < 1) {
        SPLIT_PROJECTILE_DAMAGE_MULT_BY_CARD_ID[card.id] =
          (SPLIT_PROJECTILE_DAMAGE_MULT_BY_CARD_ID[card.id] ?? 1) * sd;
      }
      const sc = sanitizeFinite(eff.countMultiplier, 1, 1, 24);
      if (sc > 1) {
        SPLIT_PROJECTILE_COUNT_MULT_BY_CARD_ID[card.id] =
          (SPLIT_PROJECTILE_COUNT_MULT_BY_CARD_ID[card.id] ?? 1) * sc;
      }
    }
  }
}

export function getChargeReleaseDamageMult(state: SimState): number {
  const recorded = state.cardMods.chargeReleaseDamageMult;
  if (recorded !== undefined && Number.isFinite(recorded) && recorded > 1) {
    return sanitizeFinite(recorded, 1, 1, 100);
  }
  const applied = state.appliedUpgrades;
  if (applied.length === 0) {
    return 1;
  }
  let mult = 1;
  for (let i = 0; i < applied.length; i += 1) {
    const d = CHARGE_RELEASE_DAMAGE_MULT_BY_CARD_ID[applied[i]!];
    if (d !== undefined) {
      mult *= d;
    }
  }
  return mult;
}

function getChargeReleaseFireRateMult(state: SimState): number {
  const applied = state.appliedUpgrades;
  if (applied.length === 0) {
    return 1;
  }
  let mult = 1;
  for (let i = 0; i < applied.length; i += 1) {
    const f = CHARGE_RELEASE_FIRE_RATE_MULT_BY_CARD_ID[applied[i]!];
    if (f !== undefined) {
      mult *= f;
    }
  }
  return mult;
}

/**
 * Returns turret base per-shot damage with any #08 `charge_release_cadence`
 * per-shot lump inflation (`1.61x` traded for `0.62x` fireRate) divided out.
 * Zero-GC at 60Hz and strictly bit-identical when #08 is not owned.
 */
export function getUninflatedTurretBaseDamage(state: SimState): number {
  const specDmg = sanitizeFinite(
    state.turret.spec.damage,
    DEFAULT_TURRET_SPEC.damage,
    0,
    1_000_000_000,
  );
  if (!(specDmg > 0)) {
    return specDmg;
  }
  const chargeDmgMult = getChargeReleaseDamageMult(state);
  return chargeDmgMult > 1 ? specDmg / chargeDmgMult : specDmg;
}

/**
 * Returns per-pellet turret base damage with BOTH #08 lump inflation AND
 * #01 split_projectile per-beam division (0.42x) normalized out, WITHOUT
 * multiplying by native scatter pellet count (e.g. mawbore's 5 pellets).
 * Used for per-pellet effects (#36 ember detonator) or effects with dedicated
 * multi-pellet formulas (#35 overkill concussion, #43 pain shackle). Zero-GC at 60Hz.
 */
function getUninflatedPelletBaseDamage(state: SimState): number {
  const base = getUninflatedTurretBaseDamage(state);
  if (!(base > 0)) {
    return base;
  }
  const applied = state.appliedUpgrades;
  if (applied.length === 0) {
    return base;
  }
  let splitMult = 1;
  for (let i = 0; i < applied.length; i += 1) {
    const m = SPLIT_PROJECTILE_DAMAGE_MULT_BY_CARD_ID[applied[i]!];
    if (m !== undefined && m > 0 && m < 1) {
      splitMult *= m;
    }
  }
  return splitMult < 1 ? base / splitMult : base;
}

/**
 * Returns native turret pellet count per volley with any #01 split_projectile
 * countMultiplier divided out (`mawbore` = 5, single-slug turrets = 1 even with #01).
 * Zero-GC at 60Hz.
 */
function getNativeTurretPelletCount(state: SimState): number {
  const specCount = sanitizeInt(
    state.turret.spec.projectileCount,
    DEFAULT_TURRET_SPEC.projectileCount,
    1,
    64,
  );
  if (specCount <= 1) {
    return 1;
  }
  const applied = state.appliedUpgrades;
  if (applied.length === 0) {
    return specCount;
  }
  let splitCountMult = 1;
  for (let i = 0; i < applied.length; i += 1) {
    const c = SPLIT_PROJECTILE_COUNT_MULT_BY_CARD_ID[applied[i]!];
    if (c !== undefined && c > 1) {
      splitCountMult *= c;
    }
  }
  return splitCountMult > 1 ? Math.max(1, Math.round(specCount / splitCountMult)) : specCount;
}

/**
 * Returns full volley-level turret base damage with BOTH #08 lump inflation AND
 * #01 split_projectile per-beam division (0.42x) normalized out, multiplied by
 * native turret pellet count (`mawbore` 5 * 56 = 280; single-pellet turrets stay
 * bit-identical). Used by capped/additive volley-gated proc effects (#37 fuel-air cap,
 * #38 crater, #39 cinderlets, #44 capacitor, #45 contagion). Zero-GC at 60Hz.
 */
function getUninflatedVolleyBaseDamage(state: SimState): number {
  const pelletBase = getUninflatedPelletBaseDamage(state);
  if (!(pelletBase > 0)) {
    return pelletBase;
  }
  const nativePellets = getNativeTurretPelletCount(state);
  return nativePellets > 1 ? pelletBase * nativePellets : pelletBase;
}

const NATIVE_SCATTER_CLOSE_CAP_MULT = 2.875;
const NATIVE_SCATTER_PER_EXTRA_PELLET_GAIN = 0.46875;
const NATIVE_SCATTER_CONVERGENCE_KNEE_RATIO = 0.97;

/**
 * Returns effective projectile travel distance to `(targetX, targetY)`, using the
 * true bounced path length for #28 wall-banked shots (blocking Euclidean shortcuts).
 * Zero-GC at 60Hz.
 */
function computeProjectileEffectiveDist(
  proj: Projectile | undefined,
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
): number {
  let effectiveDist = Math.hypot(targetX - originX, targetY - originY);
  if (
    proj !== undefined &&
    proj.hasWallBounced === true &&
    proj.traveledDist !== undefined &&
    Number.isFinite(proj.traveledDist)
  ) {
    const segStepDist = Math.hypot(proj.x - proj.prevX, proj.y - proj.prevY);
    const distAtSegStart = Math.max(0, proj.traveledDist - segStepDist);
    const bouncedPathDist = distAtSegStart + Math.hypot(targetX - proj.prevX, targetY - proj.prevY);
    if (bouncedPathDist > effectiveDist) {
      effectiveDist = bouncedPathDist;
    }
  }
  return effectiveDist;
}

/**
 * Returns the close-range sublinear single-pellet trigger multiplier for native
 * multi-pellet scatter turrets (`nativePellets = 1 -> 1`, `mawbore` 5 pellets -> `2.875`,
 * capped <= `2.875`). Rescues close-range CD-gated traps on #42/#46/#56 without
 * unbounded 5x graze fabrication. Zero-GC at 60Hz.
 */
function getNativeScatterCloseMult(state: SimState): number {
  const nativePellets = getNativeTurretPelletCount(state);
  if (nativePellets <= 1) {
    return 1;
  }
  return Math.min(
    NATIVE_SCATTER_CLOSE_CAP_MULT,
    1 + (nativePellets - 1) * NATIVE_SCATTER_PER_EXTRA_PELLET_GAIN,
  );
}

/**
 * Returns uninflated single-hit scatter trigger base damage used as the cap reference
 * for CD-gated single-pellet hit triggers (#42, #46, #56): `pelletBase * closeMult`
 * (`mawbore`: 56 * 2.875 = 161; all 5 single-pellet turrets stay bit-identical).
 * Zero-GC at 60Hz.
 */
function getUninflatedScatterTriggerBaseDamage(state: SimState): number {
  const pelletBase = getUninflatedPelletBaseDamage(state);
  if (!(pelletBase > 0)) {
    return pelletBase;
  }
  const closeMult = getNativeScatterCloseMult(state);
  return closeMult > 1 ? pelletBase * closeMult : pelletBase;
}

/**
 * Evaluates distance-tapered native scatter single-hit compensation at `effectiveDist`
 * for CD-gated single-pellet triggers (#42, #46, #56).
 * Fails closed (`return 1`) on any non-finite / non-positive range field on `proj` or
 * `state.turret.spec` (`optimalRangeMax`, `maxRange`, `range`, `falloffMaxRange`) or
 * `!(optimalMax < falloffRange)`.
 * Inside `kneeDist = optimalMax * 0.97` (`213.4px` on mawbore; `334.65px` with #32),
 * returns `getNativeScatterCloseMult(state)` (`2.875x` on mawbore). Beyond `kneeDist`,
 * tapers inverse-cubically `clamp(closeMult * (kneeDist / effectiveDist)^3, 1, closeMult)`
 * down to `1.0x` by `~304px` on mawbore (tracking real 1-pellet fan convergence),
 * closing mid-range 1-pellet graze humps while staying 100% bit-identical (`1.0x`) on
 * all 5 single-pellet turrets. Zero-GC at 60Hz.
 */
function getNativeScatterSingleHitMultAtDist(
  state: SimState,
  proj: Projectile | undefined,
  effectiveDist: number,
): number {
  const closeMult = getNativeScatterCloseMult(state);
  if (!(closeMult > 1)) {
    return 1;
  }
  if (!Number.isFinite(effectiveDist) || effectiveDist < 0) {
    return 1;
  }
  const spec = state.turret.spec;
  if (
    (proj?.falloffMaxRange !== undefined &&
      !(Number.isFinite(proj.falloffMaxRange) && proj.falloffMaxRange > 0)) ||
    (proj?.maxRange !== undefined &&
      !(Number.isFinite(proj.maxRange) && proj.maxRange > 0)) ||
    (spec.range !== undefined &&
      !(Number.isFinite(spec.range) && spec.range > 0)) ||
    (proj?.optimalRangeMax !== undefined &&
      !(Number.isFinite(proj.optimalRangeMax) && proj.optimalRangeMax > 0)) ||
    (spec.optimalRangeMax !== undefined &&
      !(Number.isFinite(spec.optimalRangeMax) && spec.optimalRangeMax > 0))
  ) {
    return 1;
  }
  const falloffRange = proj?.falloffMaxRange ?? proj?.maxRange ?? spec.range;
  const optimalMax = proj?.optimalRangeMax ?? spec.optimalRangeMax;
  if (
    falloffRange === undefined ||
    optimalMax === undefined ||
    !(optimalMax > 0 && falloffRange > 0 && optimalMax < falloffRange)
  ) {
    return 1;
  }
  const kneeDist = optimalMax * NATIVE_SCATTER_CONVERGENCE_KNEE_RATIO;
  if (!(kneeDist > 0)) {
    return 1;
  }
  if (!(effectiveDist > kneeDist)) {
    return closeMult;
  }
  const invDist = kneeDist / effectiveDist;
  return clamp(closeMult * invDist * invDist * invDist, 1, closeMult);
}

/**
 * Returns distance-tapered native scatter single-hit compensation for CD-gated
 * single-pellet triggers (#42, #46, #56) at `(targetX, targetY)`. Zero-GC at 60Hz.
 */
function getNativeScatterSingleHitMult(
  state: SimState,
  proj: Projectile | undefined,
  targetX: number,
  targetY: number,
): number {
  const closeMult = getNativeScatterCloseMult(state);
  if (!(closeMult > 1)) {
    return 1;
  }
  const ox = proj?.originX ?? state.turret.x;
  const oy = proj?.originY ?? state.turret.y;
  const effectiveDist = computeProjectileEffectiveDist(proj, ox, oy, targetX, targetY);
  return getNativeScatterSingleHitMultAtDist(state, proj, effectiveDist);
}

/**
 * Returns single-pellet split/scatter restoration factor for #42/#46:
 * preserves FULL #01 split_projectile un-scaling (1 / 0.42 = 2.381x) and combines
 * it cleanly (zero double-counting) with distance-tapered native scatter
 * compensation (`getNativeScatterSingleHitMult`). Zero-GC at 60Hz.
 */
function getScatterSingleHitSplitInv(
  state: SimState,
  proj: Projectile | undefined,
  targetX: number,
  targetY: number,
): number {
  const specDmg = getUninflatedTurretBaseDamage(state);
  const pelletSpecDmg = getUninflatedPelletBaseDamage(state);
  const prismSplitInv = specDmg > 0 && pelletSpecDmg > specDmg ? pelletSpecDmg / specDmg : 1;
  const nativeScatterMult = getNativeScatterSingleHitMult(state, proj, targetX, targetY);
  return nativeScatterMult > 1 ? prismSplitInv * nativeScatterMult : prismSplitInv;
}

const CHARGE_PROC_NORM_SAMPLES = 48;
const CHARGE_PROC_NORM_EPS = 1e-9;
const CHARGE_PROC_NORM_MAX_TICKS = 4_096;

function estimateDiscrete60HzTicksPerProc(fireRate: number, cdTicks: number): number {
  if (!Number.isFinite(fireRate) || fireRate <= 0) {
    return Math.max(1, cdTicks);
  }
  const shotPeriod = 1 / fireRate;
  // Fast O(1) shortcut for non-CD-saturated turrets (e.g., mawbore/ashlance):
  // when shotPeriod >= (cdTicks + 1) * FIXED_DT, every shot is strictly >= cdTicks integer ticks apart.
  if (shotPeriod >= (cdTicks + 1) * FIXED_DT) {
    return TICK_RATE / fireRate;
  }
  let cd = 0;
  let tick = 0;
  let lastProcTick = -cdTicks;
  let firstProcTick = -1;
  let procs = 0;
  const maxTicks = Math.min(
    CHARGE_PROC_NORM_MAX_TICKS,
    Math.max(256, (cdTicks + 2) * (CHARGE_PROC_NORM_SAMPLES + 4) * 3),
  );
  while (procs < CHARGE_PROC_NORM_SAMPLES && tick < maxTicks) {
    if (cd > 0) {
      cd -= FIXED_DT;
    }
    let fired = false;
    let shots = 0;
    while (cd <= CHARGE_PROC_NORM_EPS && shots < 4) {
      cd += shotPeriod;
      fired = true;
      shots += 1;
    }
    if (fired && tick - lastProcTick >= cdTicks) {
      lastProcTick = tick;
      if (firstProcTick < 0) {
        firstProcTick = tick;
      } else {
        procs += 1;
      }
    }
    tick += 1;
  }
  if (procs > 0 && lastProcTick > firstProcTick) {
    return (lastProcTick - firstProcTick) / procs;
  }
  return Math.max(cdTicks, TICK_RATE / fireRate);
}

/**
 * Exact discrete 60Hz cooldown-saturation normalization for #08 `charge_release_cadence`
 * (`damageMultiplier: 1.61`, `fireRateMultiplier: 0.62`) on fixed-cooldown proc triggers
 * (`#43` 4t, `#42` 12t, `#56` 24t).
 *
 * Mirrors `engine.ts` 60Hz `fireCooldown` accumulation with zero GC allocations, avoiding
 * continuous `Math.ceil` cliff aliasing while returning `1` in O(1) whenever #08 is inactive
 * or the turret/tier is not cooldown-saturated (e.g. `mawbore`/`ashlance`).
 */
export function getChargeReleaseCooldownProcNorm(
  state: SimState,
  procCooldownTicks: number,
): number {
  const chargeDmgMult = getChargeReleaseDamageMult(state);
  const chargeFrMult = getChargeReleaseFireRateMult(state);
  if (!(chargeDmgMult > 1) || !(chargeFrMult > 0 && chargeFrMult < 1)) {
    return 1;
  }
  const cdTicks = Math.max(1, Math.trunc(sanitizeFinite(procCooldownTicks, 1, 1, 60_000)));
  const baseFireRate = sanitizeFinite(
    state.turret.spec.fireRate,
    DEFAULT_TURRET_SPEC.fireRate,
    0.01,
    1_000,
  );
  const tier = clampThrottleTier(state.turret.throttleTier);
  const tierSpec = getThrottleTierSpec(tier);
  const tierFireRateMult = computeExpansionThrottleFireRateMult(
    state,
    tier,
    tierSpec.fireRateMult,
  );
  const cm = state.cardMods;
  const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
  const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
  const missingTenPct =
    safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
  const post08FireRate = sanitizeFinite(
    baseFireRate *
      tierFireRateMult *
      tuningFireRateMult *
      computeCombinedCardFireRateMultExpansion(state, missingTenPct),
    baseFireRate,
    0.01,
    1_000,
  );
  const pre08FireRate = post08FireRate / chargeFrMult;
  const avgTicksPerProcPre = estimateDiscrete60HzTicksPerProc(pre08FireRate, cdTicks);
  const avgTicksPerProcPost = estimateDiscrete60HzTicksPerProc(post08FireRate, cdTicks);
  const rawDpsRatio = (avgTicksPerProcPre / avgTicksPerProcPost) * chargeDmgMult;
  return rawDpsRatio > 1 ? Math.min(1, 1 / rawDpsRatio) : 1;
}

export function getEffectiveEmberAttachCooldownTicks(state: SimState): number {
  const em = state.expansionMods;
  const floorTicks = Math.max(
    1,
    Math.trunc(sanitizeFinite(em?.emberAttachCooldownTicks, 15, 1, 60_000)),
  );
  const floorSec = floorTicks / TICK_RATE;
  const baseFireRate = Math.max(
    0.1,
    sanitizeFinite(state.turret.spec.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.1, 1_000),
  );
  const tier = clampThrottleTier(state.turret.throttleTier);
  const tierSpec = getThrottleTierSpec(tier);
  const tierFireRateMult = computeExpansionThrottleFireRateMult(
    state,
    tier,
    tierSpec.fireRateMult,
  );
  const tuningFireRateMult = 1 + sanitizeFinite(state.cardMods?.tuningFireRateBonus, 0, 0, 100);
  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
  const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
  const missingTenPct =
    safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
  const effectiveFireRate = sanitizeFinite(
    baseFireRate *
      tierFireRateMult *
      tuningFireRateMult *
      computeCombinedCardFireRateMultExpansion(state, missingTenPct),
    baseFireRate,
    0.1,
    1_000,
  );
  const refFireRate = Math.max(baseFireRate, effectiveFireRate);
  const effectiveAttachCdSec = Math.max(floorSec, 0.9 / refFireRate);
  return sanitizeInt(Math.round(effectiveAttachCdSec * TICK_RATE), 15, 1, 36_000);
}

function isAsherInvulnerable(asher: Asher): boolean {
  let engageY = BOSS_ENGAGE_Y;
  if (asher.isBoss) {
    const safeRadius = Number.isFinite(asher.radius)
      ? Math.max(0, Math.min(200, asher.radius))
      : 0;
    let hasRuleOverride = false;
    if (
      typeof asher.tidebringerId === 'string' &&
      Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, asher.tidebringerId)
    ) {
      const def = TIDEBRINGER_BY_ID[asher.tidebringerId];
      const phaseIdx = (asher.formIndex ?? 1) - 1;
      hasRuleOverride = def?.phases[phaseIdx]?.ruleOverride !== undefined;
    }
    engageY = Math.max(BOSS_ENGAGE_Y, (hasRuleOverride ? 130 : 108) + safeRadius);
  }
  const entering = asher.isBoss && asher.entranceComplete !== true && asher.y < engageY;
  return (
    (asher.phaseTransitionTicks ?? 0) > 0 ||
    entering ||
    isBossPendingPhase1ArrivalSync(asher)
  );
}

export function isAsherEngageable(asher: Asher, currentTick?: number): boolean {
  if (
    asher.isOffspring === true &&
    currentTick !== undefined &&
    asher.offspringSpawnTick === currentTick
  ) {
    return false;
  }
  return (
    asher.hp > 0 &&
    !isAsherInvulnerable(asher) &&
    asher.y + asher.radius > TOP_ENGAGE_Y
  );
}

function compareAshersById(a: Asher, b: Asher): number {
  return a.id - b.id;
}

function hasId(list: readonly number[], id: number): boolean {
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === id) {
      return true;
    }
  }
  return false;
}

function compactDeadAshersInPlace(state: SimState): void {
  const ashers = state.ashers;
  let write = 0;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.hp > 0) {
      ashers[write] = a;
      write += 1;
    } else {
      releaseAsherEmberCharges(state, a);
    }
  }
  ashers.length = write;
}

function testSegmentCircle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  combinedRadius: number,
): boolean {
  if (
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(combinedRadius) ||
    combinedRadius < 0
  ) {
    return false;
  }
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const rSq = combinedRadius * combinedRadius;
  const c = fx * fx + fy * fy - rSq;
  if (c <= 0) {
    segmentCircleScratch.tHit = 0;
    segmentCircleScratch.hitX = ax;
    segmentCircleScratch.hitY = ay;
    return true;
  }
  const a = dx * dx + dy * dy;
  if (!(a > 1e-12)) {
    return false;
  }
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (!(disc >= 0)) {
    return false;
  }
  const tEntry = (-b - Math.sqrt(disc)) / (2 * a);
  if (!(tEntry >= 0 && tEntry <= 1)) {
    return false;
  }
  segmentCircleScratch.tHit = tEntry;
  segmentCircleScratch.hitX = ax + tEntry * dx;
  segmentCircleScratch.hitY = ay + tEntry * dy;
  return true;
}

function evictOldestNonPermanentDeployable(
  deployables: DeployableEntity[],
  kindFilter?: DeployableKind,
  excludeKind?: DeployableKind,
): boolean {
  let bestIdx = -1;
  let bestTick = Number.POSITIVE_INFINITY;
  let bestId = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.permanent) {
      continue;
    }
    if (kindFilter !== undefined && d.kind !== kindFilter) {
      continue;
    }
    if (excludeKind !== undefined && d.kind === excludeKind) {
      continue;
    }
    if (
      d.createdAtTick < bestTick ||
      (d.createdAtTick === bestTick && d.id < bestId)
    ) {
      bestTick = d.createdAtTick;
      bestId = d.id;
      bestIdx = i;
    }
  }
  if (bestIdx >= 0) {
    deployables.splice(bestIdx, 1);
    return true;
  }
  return false;
}

/**
 * Counts non-permanent highway fortifications against MAX_DEPLOYABLES (9 = #56(2)+#57(3)+#58(2)+#60(2)),
 * strictly separating permanent turret wall mounts (#55 shoulder_autocannon, #59 weld_drone) so wall
 * mounts never truncate or deadlock highway deployables in either the 50-card or 60-card pool (R63-3).
 */
function countHighwayDeployables(deployables: readonly DeployableEntity[]): number {
  let count = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    if (!deployables[i]!.permanent) count += 1;
  }
  return count;
}

export function ensureShoulderAutocannons(
  state: SimState,
  events?: SimEvent[],
): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasShoulderAutocannon !== true) {
    return;
  }
  const deployables = getOrInitDeployables(state);
  let hasLeft = false;
  let hasRight = false;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.kind === 'shoulder_autocannon') {
      if (d.side === -1) {
        hasLeft = true;
      } else if (d.side === 1) {
        hasRight = true;
      }
    }
  }

  const spawnSide = (side: -1 | 1, x: number): void => {
    const id = state.nextEntityId;
    state.nextEntityId += 1;
    deployables.push({
      id,
      kind: 'shoulder_autocannon',
      x,
      y: SHOULDER_Y,
      radius: 14,
      permanent: true,
      remainingTicks: -1,
      maxTicks: -1,
      actionCooldownTicks: 0,
      relayCooldownTicks: 0,
      hp: 0,
      maxHp: 0,
      createdAtTick: state.tick,
      side,
    });
    if (events !== undefined) {
      events.push({
        type: 'deployable_spawn',
        tick: state.tick,
        deployableId: id,
        kind: 'shoulder_autocannon',
        x,
        y: SHOULDER_Y,
      });
    }
  };

  if (!hasLeft) {
    spawnSide(-1, SHOULDER_LEFT_X);
  }
  if (!hasRight) {
    spawnSide(1, SHOULDER_RIGHT_X);
  }
}

export function applyExpansionCardEffect(
  state: SimState,
  effect: AllExpansionCardEffect,
): void {
  const cm = state.cardMods;
  const em = getOrCreateExpansionMods(state);

  switch (effect.kind) {
    case 'throttle_gearshift_surge': {
      em.hasGearshiftSurge = true;
      em.gearshiftTriggerCooldownTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.triggerCooldownSec, 2.6, 0.05, 60) * TICK_RATE),
      );
      em.gearshiftWindowDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.windowSec, 0.8, 0.05, 60) * TICK_RATE),
      );
      em.gearshiftMinShots = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.minShots, 1, 1, 50)),
      );
      em.gearshiftMaxShots = Math.max(
        em.gearshiftMinShots,
        Math.trunc(sanitizeFinite(effect.maxShots, 4, 1, 100)),
      );
      em.gearshiftSurgeHeatMult = round4(
        sanitizeFinite(effect.surgeHeatMultiplier, 0.65, 0.05, 10),
      );
      em.gearshiftSurgeDamageMult = round4(
        sanitizeFinite(effect.surgeDamageMultiplier, 1.12, 0.1, 10),
      );
      em.gearshiftBonusCritChance = round4(
        clamp(sanitizeFinite(effect.bonusCritChance, 0.14, 0, 1), 0, 1),
      );
      em.gearshiftStaleThresholdTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.staleTierThresholdSec, 2.2, 0.05, 60) * TICK_RATE),
      );
      em.gearshiftStaleHeatMult = round4(
        sanitizeFinite(effect.staleTierHeatMultiplier, 1.3, 1, 10),
      );
      em.gearshiftCooldownTicks = 0;
      em.gearshiftSurgeActive = false;
      em.gearshiftSurgeOriginTier = -1;
      em.gearshiftSurgeStartedDownshift = false;
      em.gearshiftSurgeWindowTicks = 0;
      em.gearshiftSurgeExpireTicks = 0;
      em.gearshiftSurgeShotsUsed = 0;
      em.sameTierFiringTicks = 0;
      em.gearshiftHoldReleaseTicks = 0;
      break;
    }

    case 'redline_governor_valve': {
      em.hasRedlineGovernor = true;
      em.redlineGovHeatMult = round4(
        sanitizeFinite(effect.redlineHeatMultiplier, 0.88, 0, 10),
      );
      em.redlineGovPierceBonus = Math.max(
        0,
        Math.trunc(sanitizeFinite(effect.redlinePierceBonus, 1, 0, 50)),
      );
      em.redlineGovMortarBlastMult = round4(
        sanitizeFinite(effect.redlineMortarBlastMult, 1.15, 0.1, 10),
      );
      em.redlineGovArmorShredBonus = round4(
        clamp(sanitizeFinite(effect.redlineArmorShredBonus, 0.04, 0, 1), 0, 1),
      );
      em.redlineGovForcedOverheatRatio = round4(
        clamp(sanitizeFinite(effect.forcedOverheatRatio, 0.9, 0.1, 1), 0.1, 1),
      );
      em.redlineGovSubRedlineDamageMult = round4(
        sanitizeFinite(effect.subRedlineDamageMultiplier, 0.7, 0.05, 10),
      );
      break;
    }

    case 'skewer_rupture_ramp': {
      em.hasSkewerRupture = true;
      em.skewerFirstHitDamageMult = round4(
        sanitizeFinite(effect.firstHitDamageMultiplier, 0.94, 0.05, 10),
      );
      em.skewerPerPierceBonus = round4(
        sanitizeFinite(effect.perPierceDamageBonus, 0.18, 0, 10),
      );
      em.skewerMaxRampStacks = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxRampStacks, 4, 1, 50)),
      );
      em.skewerTotalPierceRampHardCap = round4(
        sanitizeFinite(effect.totalPierceRampHardCap, 2.75, 1, 100),
      );
      em.skewerRuptureIncomingBonus = round4(
        sanitizeFinite(effect.ruptureIncomingBonus, 0.18, 0, 10),
      );
      em.skewerRuptureDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.ruptureDurationSec, 4.0, 0.05, 120) * TICK_RATE),
      );
      break;
    }

    case 'guardrail_bankshot_ricochet': {
      em.guardrailMaxWallBounces = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxWallBounces, 1, 1, 5)),
      );
      em.guardrailUnbankedDamageMult = round4(
        sanitizeFinite(effect.unbankedDamageMultiplier, 0.72, 0.05, 10),
      );
      em.guardrailBankedDamageMult = round4(
        sanitizeFinite(effect.bankedDamageMultiplier, 1.01, 0.05, 10),
      );
      em.guardrailBankedPierceBonus = Math.max(
        0,
        Math.trunc(sanitizeFinite(effect.bankedPierceBonus, 1, 0, 50)),
      );
      em.guardrailBankedArmorShredBonus = round4(
        clamp(sanitizeFinite(effect.bankedArmorShredBonus, 0, 0, 1), 0, 1),
      );
      em.guardrailBankedRangeMult = round4(
        sanitizeFinite(effect.bankedRangeMultiplier, 1.0, 0.5, 10),
      );
      break;
    }

    case 'overkill_concussion_blast': {
      em.hasOverkillConcussion = true;
      em.overkillDirectDamageMult = round4(
        sanitizeFinite(effect.directDamageMultiplier, 0.9, 0.05, 10),
      );
      em.overkillTransferRatio = round4(
        sanitizeFinite(effect.overkillTransferRatio, 0.55, 0, 10),
      );
      em.overkillRadiusRoadUnits = round2(
        sanitizeFinite(effect.radiusRoadUnits, 80, 1, 10_000),
      );
      em.overkillConeHalfAngleDeg = round2(
        sanitizeFinite(effect.coneHalfAngleDeg, 45, 5, 180),
      );
      em.overkillArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, 0.4, 0, 1), 0, 1),
      );
      em.overkillKnockbackRoadUnits = round2(
        sanitizeFinite(effect.knockbackRoadUnits, 24, 0, 10_000),
      );
      em.overkillMaxBaseDamageMult = round4(
        sanitizeFinite(effect.maxBlastBaseDamageMult, 0.95, 0.1, 100),
      );
      em.overkillMaxTriggersPerTick = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxTriggersPerTick, 1, 1, 20)),
      );
      em.overkillTriggersThisTick = 0;
      if (Array.isArray(em.overkillVolleyIds)) em.overkillVolleyIds.length = 0;
      else em.overkillVolleyIds = [];
      break;
    }

    case 'ember_detonator_charges': {
      em.hasEmberDetonator = true;
      em.emberDirectDamageMult = round4(
        sanitizeFinite(effect.directDamageMultiplier, 0.8, 0.05, 10),
      );
      em.emberMaxChargesPerTarget = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxChargesPerTarget, 4, 1, 50)),
      );
      em.emberMaxGlobalCharges = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxGlobalCharges, 40, 1, 500)),
      );
      em.emberChargeDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.chargeDurationSec, 6.0, 0.1, 120) * TICK_RATE),
      );
      em.emberAttachCooldownTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.perTargetAttachCooldownSec, 0.25, 0.01, 10) * TICK_RATE),
      );
      em.emberHoldFireDetonateTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.holdFireDetonateSec, 0.5, 0.05, 60) * TICK_RATE),
      );
      em.emberFlatBlastDamage = round2(
        sanitizeFinite(effect.flatBlastDamage, 3, 0, 1_000_000),
      );
      em.emberBaseDamageScale = round4(
        sanitizeFinite(effect.baseDamageScale, 0.14, 0, 100),
      );
      em.emberAutoOverloadDamageMult = round4(
        sanitizeFinite(effect.autoOverloadDamageMultiplier, 0.5, 0.05, 10),
      );
      em.emberBlastRadiusRoadUnits = round2(
        sanitizeFinite(effect.blastRadiusRoadUnits, 56, 1, 10_000),
      );
      em.emberArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, 0.35, 0, 1), 0, 1),
      );
      em.emberBurnDurationTicks = Math.max(
        0,
        Math.round(sanitizeFinite(effect.burnDurationSec, 1.1, 0, 120) * TICK_RATE),
      );
      em.emberBurnDps = round2(sanitizeFinite(effect.burnDps, 10, 0, 1_000_000));
      em.emberHoldFireTicks = 0;
      em.globalEmberChargeCount = 0;
      if (Array.isArray(em.emberVolleyPlants)) em.emberVolleyPlants.length = 0;
      else em.emberVolleyPlants = [];
      break;
    }

    case 'arc_conductor_web': {
      em.hasArcConductor = true;
      em.arcDirectDamageMult = round4(
        sanitizeFinite(effect.directDamageMultiplier, 0.92, 0.05, 10),
      );
      em.arcAnchorDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.anchorDurationSec, 4.5, 0.1, 120) * TICK_RATE),
      );
      em.arcMaxGlobalAnchors = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxGlobalAnchors, 8, 1, 100)),
      );
      em.arcChainRadiusRoadUnits = round2(
        sanitizeFinite(effect.chainSearchRadiusRoadUnits, 165, 1, 10_000),
      );
      em.arcMaxHops = Math.max(1, Math.trunc(sanitizeFinite(effect.maxHops, 4, 1, 20)));
      em.arcDamageRatio = round4(
        sanitizeFinite(effect.arcDamageRatio, 0.5, 0, 10),
      );
      em.arcArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, 0.52, 0, 1), 0, 1),
      );
      em.arcDischargeCooldownDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.dischargeCooldownSec, 0.2, 0.02, 60) * TICK_RATE),
      );
      em.arcDischargeCooldownTicks = 0;
      em.lastArcDischargeTick = -1;
      break;
    }

    case 'aegis_shield_discharge': {
      em.hasAegisDischarge = true;
      const minMax = round2(sanitizeFinite(effect.minMaxBarrier, 36, 1, 1_000_000));
      em.aegisMinMaxBarrier = minMax;
      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
      const tideStart = round2(sanitizeFinite(effect.tideStartShield, 14, 0, 1_000_000));
      em.aegisTideStartShield = tideStart;
      em.aegisHitsPerRefill = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.hitsPerShieldRefill, 2, 1, 1_000)),
      );
      em.aegisShieldRefillAmount = round2(
        sanitizeFinite(effect.shieldRefillAmount, 4, 0, 1_000_000),
      );
      em.aegisForgeCooldownResetTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.forgeCooldownSec, 0.45, 0.02, 60) * TICK_RATE),
      );
      em.aegisMaxShieldForgedPerTide = round2(
        sanitizeFinite(effect.maxShieldForgedPerTide, 36, 0, 1_000_000),
      );
      em.aegisForgedInTide = 0;
      em.aegisShieldCostPerTrigger = round2(
        sanitizeFinite(effect.shieldCostPerTrigger, 4, 0.1, 1_000_000),
      );
      em.aegisDischargeIntervalTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.minDischargeIntervalSec, 0.3, 0.02, 60) * TICK_RATE),
      );
      em.aegisEmpoweredWindowTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.empoweredWindowSec, 0.4, 0.02, 60) * TICK_RATE),
      );
      em.aegisEmpoweredMaxShots = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.empoweredMaxShots, 4, 1, 50)),
      );
      em.aegisEmpoweredRemainingTicks = 0;
      em.aegisEmpoweredShotsLeft = 0;
      em.aegisEmpoweredDamageMult = round4(
        sanitizeFinite(effect.empoweredDamageMultiplier, 1.32, 0.1, 10),
      );
      em.aegisUnempoweredDirectMult = round4(
        sanitizeFinite(effect.unempoweredDirectDamageMultiplier, 0.95, 0.05, 10),
      );
      em.aegisEmpoweredArmorShredBonus = round4(
        clamp(sanitizeFinite(effect.empoweredArmorShredBonus, 0.18, 0, 1), 0, 1),
      );
      em.aegisEmpoweredKnockbackRoadUnits = round2(
        sanitizeFinite(effect.empoweredKnockbackBonusRoadUnits, 15, 0, 10_000),
      );
      em.aegisUnshieldedIncomingMult = round4(
        sanitizeFinite(effect.unshieldedIncomingDamageMultiplier, 1.16, 1, 10),
      );
      em.aegisHitCounter = em.aegisHitCounter ?? 0;
      em.aegisForgeCooldownTicks = 0;
      em.aegisDischargeCooldownTicks = 0;
      const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
      cm.ventBarrierHp = Math.min(cm.ventBarrierMax, round2(curBar + tideStart));
      break;
    }

    case 'shoulder_autocannon_pair': {
      em.hasShoulderAutocannon = true;
      const rate = sanitizeFinite(effect.turretFireRate, 3.2, 0.1, 60);
      em.shoulderFireIntervalTicks = Math.max(1, Math.round(TICK_RATE / rate));
      em.shoulderTurretDamage = round2(sanitizeFinite(effect.turretDamage, 10, 0, 1_000_000));
      em.shoulderTurretArmorShred = round4(
        clamp(sanitizeFinite(effect.turretArmorShred, 0.3, 0, 1), 0, 1),
      );
      em.shoulderTurretRangePx = round2(
        sanitizeFinite(effect.turretRangeRoadUnits, 400, 1, 10_000) * ROAD_TO_WORLD_SCALE,
      );
      em.shoulderMaxAmmoCharges = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxAmmoCharges, 12, 1, 200)),
      );
      em.shoulderTideStartAmmoCharges = Math.min(
        em.shoulderMaxAmmoCharges,
        Math.max(0, Math.trunc(sanitizeFinite(effect.tideStartAmmoCharges, 3, 0, 200))),
      );
      em.shoulderHeatPerCharge = round2(
        sanitizeFinite(effect.heatPerCharge, 10, 0.1, 1_000_000),
      );
      em.shoulderMinBaseHeatFloorRatio = round4(
        clamp(sanitizeFinite(effect.minBaseHeatFloorRatio, 0.85, 0, 10), 0, 10),
      );
      em.shoulderAmmoCharges = em.shoulderTideStartAmmoCharges;
      em.shoulderChargeHeatAccumulator = 0;
      em.lastMainHitAsherId = 0;
      em.lastMainHitTick = -1;

      const spec = state.turret.spec;
      const baseFireRate = sanitizeFinite(
        spec.fireRate,
        DEFAULT_TURRET_SPEC.fireRate,
        0.01,
        1_000,
      );
      const baseHeatPerShot = sanitizeFinite(
        spec.heatPerShot,
        DEFAULT_TURRET_SPEC.heatPerShot,
        0,
        1_000_000,
      );
      const frMult = sanitizeFinite(effect.mainTurretFireRateMultiplier, 0.94, 0.05, 10);
      const heatMult = sanitizeFinite(effect.mainTurretHeatMultiplier, 1.08, 0.05, 10);
      state.turret.spec = {
        ...spec,
        fireRate: sanitizeFinite(round4(baseFireRate * frMult), baseFireRate, 0.01, 1_000),
        heatPerShot: round4(baseHeatPerShot * heatMult),
      };

      ensureShoulderAutocannons(state);
      break;
    }

    case 'arc_pylon_beacon_deploy': {
      em.hasArcPylon = true;
      em.pylonHeatThreshold = round2(
        sanitizeFinite(effect.heatSpentThreshold, 125, 1, 1_000_000),
      );
      em.pylonMinBaseHeatFloorRatio = round4(
        clamp(sanitizeFinite(effect.minBaseHeatFloorRatio, 0.85, 0, 10), 0, 10),
      );
      em.pylonLifetimeTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.pylonLifetimeSec, 10.0, 0.1, 600) * TICK_RATE),
      );
      em.pylonMaxActive = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxActivePylons, 2, 1, MAX_DEPLOYABLES)),
      );
      em.pylonPulseIntervalTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.pulseIntervalSec, 1.5, 0.05, 60) * TICK_RATE),
      );
      em.pylonPulseRadiusRoadUnits = round2(
        sanitizeFinite(effect.pulseRadiusRoadUnits, 115, 1, 10_000),
      );
      em.pylonPulseMaxTargets = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.pulseMaxTargets, 1, 1, 50)),
      );
      em.pylonPulseDamage = round2(sanitizeFinite(effect.pulseDamage, 14, 0, 1_000_000));
      em.pylonPulseArmorShred = round4(
        clamp(sanitizeFinite(effect.pulseArmorShred, 0.35, 0, 1), 0, 1),
      );
      em.pylonRelayRadiusRoadUnits = round2(
        sanitizeFinite(effect.relayRadiusRoadUnits, 160, 1, 10_000),
      );
      em.pylonRelayMaxTargets = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.relayMaxTargets, 3, 1, 50)),
      );
      em.pylonRelayDamageRatio = round4(
        sanitizeFinite(effect.relayDamageRatio, 0.35, 0, 10),
      );
      em.pylonRelayArmorShred = round4(
        clamp(sanitizeFinite(effect.relayArmorShred, 0.45, 0, 1), 0, 1),
      );
      em.pylonRelayCooldownDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.relayCooldownSec, 0.65, 0.02, 60) * TICK_RATE),
      );
      em.pylonGlobalRelayCooldownTicks = 0;
      em.pylonDirectDamageMult = round4(
        sanitizeFinite(effect.mainTurretDirectDamageMultiplier, 0.92, 0.05, 10),
      );
      em.pylonHeatAccumulator = em.pylonHeatAccumulator ?? 0;
      break;
    }

    case 'quench_discharge_cone': {
      em.hasQuenchDischarge = true;
      em.quenchMinHeatRatio = round4(
        clamp(sanitizeFinite(effect.minHeatRatio, QUENCH_CFG.minHeatRatio, 0, 1), 0, 1),
      );
      em.quenchCooldownResetTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.cooldownSec, QUENCH_CFG.cooldownSec, 0.05, 120) * TICK_RATE),
      );
      em.quenchCooldownTicks = 0;
      em.quenchMaxVentHeat = round2(sanitizeFinite(effect.maxVentHeat, QUENCH_CFG.maxVentHeat, 0, 1_000_000));
      em.quenchMinVentHeat = round2(clamp(sanitizeFinite(effect.minVentHeat, QUENCH_CFG.minVentHeat, 0, em.quenchMaxVentHeat), 0, em.quenchMaxVentHeat));
      em.quenchRangeRoadUnits = round2(
        sanitizeFinite(effect.rangeRoadUnits, QUENCH_CFG.rangeRoadUnits, 1, 10_000),
      );
      em.quenchConeHalfAngleDeg = round2(
        clamp(sanitizeFinite(effect.coneHalfAngleDeg, QUENCH_CFG.coneHalfAngleDeg, 1, 180), 1, 180),
      );
      em.quenchBaseDamage = round2(sanitizeFinite(effect.baseDamage, QUENCH_CFG.baseDamage, 0, 1_000_000));
      em.quenchDamagePerVentedHeat = round4(
        sanitizeFinite(effect.damagePerVentedHeat, QUENCH_CFG.damagePerVentedHeat, 0, 100),
      );
      em.quenchArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, QUENCH_CFG.armorShred, 0, 1), 0, 1),
      );
      em.quenchSlowSpeedMult = round4(
        clamp(sanitizeFinite(effect.slowSpeedMultiplier, QUENCH_CFG.slowSpeedMultiplier, 0.05, 1), 0.05, 1),
      );
      em.quenchSlowDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.slowDurationSec, QUENCH_CFG.slowDurationSec, 0.05, 120) * TICK_RATE),
      );
      em.quenchCoolTierFireRateMult = round4(
        sanitizeFinite(effect.coolTierFireRateMultiplier, QUENCH_CFG.coolTierFireRateMultiplier, 0.05, 10),
      );
      em.quenchRecoveryDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.recoveryDurationSec, QUENCH_CFG.recoveryDurationSec, 0.05, 60) * TICK_RATE),
      );
      em.quenchRecoveryTicks = 0;
      break;
    }

    case 'casing_bypass_core': {
      em.hasCasingBypass = true;
      em.casingBypassRatio = round4(
        clamp(sanitizeFinite(effect.shieldBypassRatio, 0.48, 0, 1), 0, 1),
      );
      em.casingHeavyArmorShredBonus = round4(
        clamp(sanitizeFinite(effect.heavyArmorShredBonus, 0.25, 0, 1), 0, 1),
      );
      em.casingUnshieldedDamageMult = round4(
        sanitizeFinite(effect.unshieldedDamageMultiplier, 0.84, 0.05, 10),
      );
      em.casingSuppressShieldBreak = effect.suppressShieldBreakTriggers !== false;
      if (effect.heatPerShotMultiplier !== undefined) {
        const casingHeatMult = round4(sanitizeFinite(effect.heatPerShotMultiplier, 1, 0.05, 10));
        if (casingHeatMult !== 1) {
          const spec = state.turret.spec;
          const baseHeatPerShot = sanitizeFinite(
            spec.heatPerShot,
            DEFAULT_TURRET_SPEC.heatPerShot,
            0,
            1_000_000,
          );
          state.turret.spec = {
            ...spec,
            heatPerShot: round4(baseHeatPerShot * casingHeatMult),
          };
        }
      }
      break;
    }

    case 'scorch_fuel_air_blast': {
      em.hasScorchFuelAir = true;
      em.fuelAirArmingGraceTicks = Math.max(
        0,
        Math.round(sanitizeFinite(effect.armingGraceSec, FUEL_AIR_CFG.armingGraceSec, 0, 60) * TICK_RATE),
      );
      em.fuelAirBlastRadiusMult = round4(
        sanitizeFinite(effect.blastRadiusMultiplier, FUEL_AIR_CFG.blastRadiusMultiplier, 0.1, 10),
      );
      em.fuelAirMaxBlastRadiusPx = round2(
        sanitizeFinite(effect.maxBlastRadiusPx, FUEL_AIR_CFG.maxBlastRadiusPx, 1, 10_000),
      );
      em.fuelAirRemainingBurnRatio = round4(
        sanitizeFinite(effect.remainingBurnDamageRatio, FUEL_AIR_CFG.remainingBurnDamageRatio, 0, 100),
      );
      em.fuelAirFlatBonusDamage = round2(
        sanitizeFinite(effect.flatBonusDamage, FUEL_AIR_CFG.flatBonusDamage, 0, 1_000_000),
      );
      em.fuelAirMinDamageCap = round2(
        sanitizeFinite(effect.minDamageCap, FUEL_AIR_CFG.minDamageCap, 1, 1_000_000),
      );
      em.fuelAirMaxBaseDamageCapMult = round4(
        sanitizeFinite(effect.maxBaseDamageCapMult, FUEL_AIR_CFG.maxBaseDamageCapMult, 0.1, 100),
      );
      em.fuelAirArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, FUEL_AIR_CFG.armorShred, 0, 1), 0, 1),
      );
      em.fuelAirMaxDetonationsPerTick = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxDetonationsPerTick, FUEL_AIR_CFG.maxDetonationsPerTick, 1, 20)),
      );
      em.fuelAirDetonationsThisTick = 0;
      const heatMult = round4(sanitizeFinite(effect.heatPerShotMultiplier, FUEL_AIR_CFG.heatPerShotMultiplier, 0.05, 10));
      em.fuelAirHeatMult = heatMult;
      em.fuelAirMortarBlastMult = round4(
        sanitizeFinite(effect.mortarBlastRadiusMultiplier, FUEL_AIR_CFG.mortarBlastRadiusMultiplier, 0.1, 10),
      );

      const spec = state.turret.spec;
      const baseHeatPerShot = sanitizeFinite(
        spec.heatPerShot,
        DEFAULT_TURRET_SPEC.heatPerShot,
        0,
        1_000_000,
      );
      state.turret.spec = {
        ...spec,
        heatPerShot: round4(baseHeatPerShot * heatMult),
      };
      break;
    }

    case 'pain_shackle_link': {
      em.hasPainShackle = true;
      em.shackleLinkTimeoutTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.linkTimeoutSec, 2.5, 0.05, 60) * TICK_RATE),
      );
      em.shackleLinkMaxDistRoadUnits = round2(
        sanitizeFinite(effect.linkMaxDistRoadUnits, 240, 1, 10_000),
      );
      em.shackleDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.linkDurationSec, 6.0, 0.05, 120) * TICK_RATE),
      );
      em.shackleMaxActiveLinks = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxActiveLinks, 3, 1, 20)),
      );
      em.shackleBreakDistRoadUnits = round2(
        sanitizeFinite(effect.breakDistRoadUnits, 300, 1, 10_000),
      );
      em.shackleTransferRatio = round4(
        clamp(sanitizeFinite(effect.transferRatio, 0.4, 0, 2), 0, 2),
      );
      em.shackleBossTransferRatio = round4(
        clamp(sanitizeFinite(effect.bossTransferRatio, 0.35, 0, 2), 0, 2),
      );
      em.shackleMaxBaseDamageCapMult = round4(
        sanitizeFinite(effect.maxBaseDamageCapMult, 2.0, 0.1, 100),
      );
      em.shackleActiveHeatMult = round4(
        sanitizeFinite(effect.activeHeatMultiplier, 1.12, 1, 10),
      );
      em.shackleArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, 0.65, 0, 1), 0, 1),
      );
      em.shackleDirectDamageMult = round4(
        sanitizeFinite(effect.directDamageMultiplier, 0.98, 0.05, 10),
      );
      em.lastShackleTargetId = 0;
      em.lastShackleHitTick = -1;
      em.lastShackleVolleyId = -1;
      if (Array.isArray(em.shackleSplitBoostVolleyIds)) em.shackleSplitBoostVolleyIds.length = 0;
      else em.shackleSplitBoostVolleyIds = [];
      break;
    }

    case 'kinetic_bulwark_slam': {
      em.hasBulwarkSlam = true;
      const minMax = round2(sanitizeFinite(effect.minMaxBarrier, 36, 1, 1_000_000));
      em.bulwarkMinMaxBarrier = minMax;
      const tideStart = round2(sanitizeFinite(effect.tideStartShield, 10, 0, 1_000_000));
      em.bulwarkTideStartShield = tideStart;
      em.bulwarkAbsorbThreshold = round2(
        sanitizeFinite(effect.absorbTriggerThreshold, 14, 0.1, 1_000_000),
      );
      em.bulwarkMinShatterAbsorb = round2(
        sanitizeFinite(effect.minShatterAbsorb, 10, 0, em.bulwarkAbsorbThreshold),
      );
      em.bulwarkCooldownResetTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.cooldownSec, 2.8, 0.05, 120) * TICK_RATE),
      );
      em.bulwarkCooldownTicks = 0;
      em.bulwarkMaxCycleAbsorbCap = round2(
        sanitizeFinite(effect.maxCycleAbsorbCap, 36, 0, 1_000_000),
      );
      em.bulwarkSlamRadiusRoadUnits = round2(
        sanitizeFinite(effect.slamRadiusRoadUnits, 225, 1, 10_000),
      );
      em.bulwarkBaseDamage = round2(sanitizeFinite(effect.baseDamage, 40, 0, 1_000_000));
      em.bulwarkDamagePerAbsorbed = round4(
        sanitizeFinite(effect.damagePerAbsorbed, 1.2, 0, 100),
      );
      em.bulwarkArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, 0.45, 0, 1), 0, 1),
      );
      em.bulwarkKnockbackRoadUnits = round2(
        sanitizeFinite(effect.knockbackRoadUnits, 92, 0, 10_000),
      );
      em.bulwarkKbResistBypassRatio = round4(
        clamp(sanitizeFinite(effect.kbResistBypassRatio, 0.5, 0, 1), 0, 1),
      );
      const normalKbMult = round4(
        sanitizeFinite(effect.normalKnockbackMultiplier, 0.5, 0, 10),
      );
      em.bulwarkNormalKnockbackMult = normalKbMult;
      em.bulwarkDirectDamageMult = round4(
        sanitizeFinite(effect.directDamageMultiplier, 0.92, 0.05, 10),
      );
      em.bulwarkAbsorbedAccum = 0;
      em.bulwarkRebuiltInTide = 0;
      em.bulwarkActiveVentDelayTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.activeVentHoldSec, 0.35, 0.05, 60) * TICK_RATE),
      );
      em.bulwarkActiveVentBarrierCost = round2(
        sanitizeFinite(effect.activeVentBarrierCost, 10, 1, 1_000_000),
      );
      em.bulwarkActiveVentMinBarrier = round2(
        sanitizeFinite(
          effect.activeVentMinBarrier,
          em.bulwarkActiveVentBarrierCost,
          em.bulwarkActiveVentBarrierCost,
          1_000_000,
        ),
      );
      em.bulwarkActiveVentTicks = 0;

      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
      const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
      cm.ventBarrierHp = Math.min(cm.ventBarrierMax, round2(curBar + tideStart));

      const spec = state.turret.spec;
      if (spec.knockback !== undefined) {
        const baseKb = sanitizeFinite(spec.knockback, 0, 0, 10_000);
        state.turret.spec = {
          ...spec,
          knockback: round4(baseKb * normalKbMult),
        };
      }
      break;
    }

    case 'furnace_overpressure_chamber': {
      em.hasFurnaceOverpressure = true;
      em.furnaceHeatPerStack = round2(sanitizeFinite(effect.heatPerStack, FURNACE_CFG.heatPerStack, 1, 1000));
      em.furnaceMaxStacks = Math.max(1, Math.trunc(sanitizeFinite(effect.maxStacks, FURNACE_CFG.maxStacks, 1, 20)));
      em.furnaceIdleResetTicks = Math.max(1, Math.round(sanitizeFinite(effect.idleResetSec, FURNACE_CFG.idleResetSec, 0.05, 60) * TICK_RATE));
      em.furnaceDirectDamageBonusPerStack = round4(sanitizeFinite(effect.directDamageBonusPerStack, FURNACE_CFG.directDamageBonusPerStack, 0, 10));
      em.furnaceBlastRadiusRoadUnits = round2(sanitizeFinite(effect.blastRadiusRoadUnits, FURNACE_CFG.blastRadiusRoadUnits, 1, 10_000));
      em.furnaceBlastDamagePerStack = round2(sanitizeFinite(effect.blastDamagePerStack, FURNACE_CFG.blastDamagePerStack, 0, 1_000_000));
      em.furnaceBlastDamageCap = round2(sanitizeFinite(effect.blastDamageCap, FURNACE_CFG.blastDamageCap, 1, 1_000_000));
      em.furnaceBlastArmorShred = round4(clamp(sanitizeFinite(effect.blastArmorShred, FURNACE_CFG.blastArmorShred, 0, 1), 0, 1));
      em.furnaceTier3SpreadAddDeg = round2(sanitizeFinite(effect.tier3SpreadAddDeg, FURNACE_CFG.tier3SpreadAddDeg, 0, 90));
      resetBatch2BCombatState(em, true);
      if (state.turret.throttleTier === 3) state.turret.inRedlineZone = false;
      break;
    }

    case 'vacuum_slipstream_lane': {
      em.hasVacuumSlipstream = true;
      em.vacuumMinDistinctHits = Math.max(1, Math.trunc(sanitizeFinite(effect.minDistinctHits, VACUUM_CFG.minDistinctHits, 1, 20)));
      em.vacuumLaneDurationTicks = Math.max(1, Math.round(sanitizeFinite(effect.laneDurationSec, VACUUM_CFG.laneDurationSec, 0.05, 60) * TICK_RATE));
      em.vacuumLaneWidthRoadUnits = round2(sanitizeFinite(effect.laneWidthRoadUnits, VACUUM_CFG.laneWidthRoadUnits, 1, 10_000));
      em.vacuumMaxActiveLanes = Math.max(1, Math.trunc(sanitizeFinite(effect.maxActiveLanes, VACUUM_CFG.maxActiveLanes, 1, 16)));
      em.vacuumPullSpeedRoadUnitsPerSec = round2(sanitizeFinite(effect.pullSpeedRoadUnitsPerSec, VACUUM_CFG.pullSpeedRoadUnitsPerSec, 0, 10_000));
      em.vacuumBossInLaneDamageBonus = round4(sanitizeFinite(effect.bossInLaneDamageBonus, VACUUM_CFG.bossInLaneDamageBonus, 0, 10));
      em.vacuumKnockbackMult = round4(sanitizeFinite(effect.knockbackMultiplier, VACUUM_CFG.knockbackMultiplier, 0, 10));
      const spec = state.turret.spec;
      const baseHeat = sanitizeFinite(spec.heatPerShot, DEFAULT_TURRET_SPEC.heatPerShot, 0, 1_000_000);
      state.turret.spec = { ...spec, heatPerShot: round4(baseHeat * round4(sanitizeFinite(effect.heatPerShotMultiplier, VACUUM_CFG.heatPerShotMultiplier, 0.05, 10))) };
      break;
    }

    case 'resonance_crater_anchor': {
      em.hasResonanceCrater = true;
      em.resonanceAnchorRadiusRoadUnits = round2(sanitizeFinite(effect.anchorRadiusRoadUnits, RESONANCE_CFG.anchorRadiusRoadUnits, 1, 10_000));
      em.resonanceAnchorDurationTicks = Math.max(1, Math.round(sanitizeFinite(effect.anchorDurationSec, RESONANCE_CFG.anchorDurationSec, 0.05, 60) * TICK_RATE));
      em.resonanceRequiredStacks = Math.max(1, Math.trunc(sanitizeFinite(effect.requiredStacks, RESONANCE_CFG.requiredStacks, 1, 20)));
      em.resonanceMaxStacksPerVolley = Math.max(1, Math.trunc(sanitizeFinite(effect.maxStacksPerVolley, RESONANCE_CFG.maxStacksPerVolley, 1, 20)));
      em.resonanceCooldownResetTicks = Math.max(1, Math.round(sanitizeFinite(effect.cooldownSec, RESONANCE_CFG.cooldownSec, 0.05, 60) * TICK_RATE));
      em.resonanceCraterRadiusRoadUnits = round2(sanitizeFinite(effect.craterRadiusRoadUnits, RESONANCE_CFG.craterRadiusRoadUnits, 1, 10_000));
      em.resonanceDamageScalePerStack = round4(sanitizeFinite(effect.damageScalePerStack, RESONANCE_CFG.damageScalePerStack, 0, 100));
      em.resonanceMaxDamageCap = round2(sanitizeFinite(effect.maxDamageCap, RESONANCE_CFG.maxDamageCap, 1, 1_000_000));
      em.resonanceArmorShred = round4(clamp(sanitizeFinite(effect.armorShred, RESONANCE_CFG.armorShred, 0, 1), 0, 1));
      em.resonanceKnockbackRoadUnits = round2(sanitizeFinite(effect.knockbackRoadUnits, RESONANCE_CFG.knockbackRoadUnits, 0, 10_000));
      em.resonanceOffAnchorDamageMult = round4(sanitizeFinite(effect.offAnchorDamageMultiplier, RESONANCE_CFG.offAnchorDamageMultiplier, 0.05, 10));
      em.resonanceAnchorX = 0; em.resonanceAnchorY = 0;
      resetBatch2BCombatState(em, true);
      break;
    }

    case 'capacitor_five_hit_strike': {
      em.hasCapacitorStrike = true;
      em.capacitorHitsRequired = Math.max(1, Math.trunc(sanitizeFinite(effect.hitsRequired, CAPACITOR_CFG.hitsRequired, 1, 50)));
      em.capacitorMaxHitsPerVolley = Math.max(1, Math.trunc(sanitizeFinite(effect.maxHitsPerVolley, CAPACITOR_CFG.maxHitsPerVolley, 1, 20)));
      em.capacitorCooldownResetTicks = Math.max(1, Math.round(sanitizeFinite(effect.cooldownSec, CAPACITOR_CFG.cooldownSec, 0.05, 60) * TICK_RATE));
      em.capacitorChainRadiusRoadUnits = round2(sanitizeFinite(effect.chainRadiusRoadUnits, CAPACITOR_CFG.chainRadiusRoadUnits, 1, 10_000));
      em.capacitorMaxHops = Math.max(1, Math.trunc(sanitizeFinite(effect.maxHops, CAPACITOR_CFG.maxHops, 1, 20)));
      em.capacitorBaseDamage = round2(sanitizeFinite(effect.baseDamage, CAPACITOR_CFG.baseDamage, 0, 1_000_000));
      em.capacitorBaseDamageScale = round4(sanitizeFinite(effect.baseDamageScale, CAPACITOR_CFG.baseDamageScale, 0, 100));
      em.capacitorCritConversionScale = round4(sanitizeFinite(effect.critConversionScale, CAPACITOR_CFG.critConversionScale, 0, 100));
      em.capacitorDamageCap = round2(sanitizeFinite(effect.damageCap, CAPACITOR_CFG.damageCap, 1, 1_000_000));
      em.capacitorArmorShred = round4(clamp(sanitizeFinite(effect.armorShred, CAPACITOR_CFG.armorShred, 0, 1), 0, 1));
      em.capacitorStunDurationTicks = Math.max(1, Math.round(sanitizeFinite(effect.stunDurationSec, CAPACITOR_CFG.stunDurationSec, 0.02, 30) * TICK_RATE));
      em.capacitorStunImmunityTicks = Math.max(1, Math.round(sanitizeFinite(effect.stunImmunitySec, CAPACITOR_CFG.stunImmunitySec, 0.05, 60) * TICK_RATE));
      const spec = state.turret.spec;
      em.capacitorConvertedBaseCrit = round4(clamp(
        sanitizeFinite(em.capacitorConvertedBaseCrit, 0, 0, 1) + clamp(sanitizeFinite(spec.critChance, 0, 0, 1), 0, 1), 0, 1,
      ));
      resetBatch2BCombatState(em, true);
      state.turret.spec = { ...spec, critChance: 0 };
      break;
    }

    case 'slag_mine_stake_deploy': {
      em.hasSlagMineStake = true;
      em.slagMineSpawnIntervalTicks = Math.max(1, Math.round(sanitizeFinite(effect.spawnIntervalSec, SLAG_MINE_CFG.spawnIntervalSec, 0.1, 120) * TICK_RATE));
      em.slagMineActiveFireSpanTicks = Math.max(1, Math.round(sanitizeFinite(effect.activeFireSpanSec, SLAG_MINE_CFG.activeFireSpanSec, 0.05, 120) * TICK_RATE));
      em.slagMineArmingDelayTicks = Math.max(1, Math.round(sanitizeFinite(effect.armingDelaySec, SLAG_MINE_CFG.armingDelaySec, 0, 30) * TICK_RATE));
      em.slagMineStakeLifetimeTicks = Math.max(60, Math.round(sanitizeFinite(effect.stakeLifetimeSec, SLAG_MINE_CFG.stakeLifetimeSec, 1, 300) * TICK_RATE));
      em.slagMineMaxActiveStakes = Math.max(1, Math.trunc(sanitizeFinite(effect.maxActiveStakes, SLAG_MINE_CFG.maxActiveStakes, 1, MAX_DEPLOYABLES)));
      em.slagMineProximityTriggerRoadUnits = round2(sanitizeFinite(effect.proximityTriggerRoadUnits, SLAG_MINE_CFG.proximityTriggerRoadUnits, 1, 10_000));
      em.slagMineProximityDamage = round2(sanitizeFinite(effect.proximityDamage, SLAG_MINE_CFG.proximityDamage, 0, 1_000_000));
      em.slagMineProximityBlastRoadUnits = round2(sanitizeFinite(effect.proximityBlastRoadUnits, SLAG_MINE_CFG.proximityBlastRoadUnits, 1, 10_000));
      em.slagMineProximityArmorShred = round4(clamp(sanitizeFinite(effect.proximityArmorShred, SLAG_MINE_CFG.proximityArmorShred, 0, 1), 0, 1));
      em.slagMineEmpoweredDamage = round2(sanitizeFinite(effect.empoweredDamage, SLAG_MINE_CFG.empoweredDamage, 0, 1_000_000));
      em.slagMineEmpoweredBlastRoadUnits = round2(sanitizeFinite(effect.empoweredBlastRoadUnits, SLAG_MINE_CFG.empoweredBlastRoadUnits, 1, 10_000));
      em.slagMineEmpoweredArmorShred = round4(clamp(sanitizeFinite(effect.empoweredArmorShred, SLAG_MINE_CFG.empoweredArmorShred, 0, 1), 0, 1));
      em.slagMineEmpoweredKnockbackRoadUnits = round2(sanitizeFinite(effect.empoweredKnockbackRoadUnits, SLAG_MINE_CFG.empoweredKnockbackRoadUnits, 0, 10_000));
      em.slagMineBurnRadiusRoadUnits = round2(sanitizeFinite(effect.burnRadiusRoadUnits, SLAG_MINE_CFG.burnRadiusRoadUnits, 0, 10_000));
      em.slagMineBurnDurationTicks = Math.max(0, Math.round(sanitizeFinite(effect.burnDurationSec, SLAG_MINE_CFG.burnDurationSec, 0, 60) * TICK_RATE));
      em.slagMineBurnDps = round2(sanitizeFinite(effect.burnDps, SLAG_MINE_CFG.burnDps, 0, 1_000_000));
      em.slagMineDirectDamageMult = round4(sanitizeFinite(effect.directDamageMultiplier, SLAG_MINE_CFG.directDamageMultiplier, 0.05, 10));
      resetBatch2BCombatState(em, true);
      const spec = state.turret.spec;
      const nextSpeed = Math.max(1, round2(sanitizeFinite(spec.projectileSpeed, DEFAULT_TURRET_SPEC.projectileSpeed, 1, 100_000) * sanitizeFinite(effect.projectileSpeedMultiplier, SLAG_MINE_CFG.projectileSpeedMultiplier, 0.1, 10)));
      const fuseAddSec = sanitizeFinite(effect.mortarFuseAddSec, 0, 0, 10);
      state.turret.spec = spec.delivery === 'delayed_mortar'
        ? { ...spec, projectileSpeed: nextSpeed, fuseSec: round4(sanitizeFinite(spec.fuseSec, 0.5, 0.05, 30) + fuseAddSec) }
        : { ...spec, projectileSpeed: nextSpeed };
      break;
    }

    case 'cryo_inversion_redline': {
      em.hasCryoInversion = true;
      const lowMin = round4(clamp(sanitizeFinite(effect.lowRedlineMinRatio, CRYO_CFG.lowRedlineMinRatio, 0, 1), 0, 1));
      const lowMax = round4(clamp(sanitizeFinite(effect.lowRedlineMaxRatio, CRYO_CFG.lowRedlineMaxRatio, lowMin, 1), lowMin, 1));
      em.cryoRedlineFireRateMult = round4(sanitizeFinite(effect.coldFireRateMultiplier, CRYO_CFG.coldFireRateMultiplier, 0.1, 10));
      em.cryoRedlineArmorShredBonus = round4(clamp(sanitizeFinite(effect.cryoRedlineArmorShredBonus, CRYO_CFG.cryoRedlineArmorShredBonus, 0, 1), 0, 1));
      em.cryoHotPenaltyStartRatio = round4(clamp(sanitizeFinite(effect.hotFireRatePenaltyStartRatio, CRYO_CFG.hotFireRatePenaltyStartRatio, 0, 1), 0, 1));
      em.cryoHotPenaltyPer10Pct = round4(clamp(sanitizeFinite(effect.hotFireRatePenaltyPer10Pct, CRYO_CFG.hotFireRatePenaltyPer10Pct, 0, 1), 0, 1));
      em.cryoOverheatLockReductionRatio = round4(clamp(sanitizeFinite(effect.overheatLockReductionRatio, CRYO_CFG.overheatLockReductionRatio, 0, 0.9), 0, 0.9));
      const spec = state.turret.spec;
      const passiveCoolMult = sanitizeFinite(effect.passiveCoolMultiplier, CRYO_CFG.passiveCoolMultiplier, 0.05, 10);
      state.turret.spec = { ...spec, coolRate: Math.max(0, round2(sanitizeFinite(spec.coolRate, DEFAULT_TURRET_SPEC.coolRate, 0, 1_000_000) * passiveCoolMult)) };
      if (passiveCoolMult < 1) {
        const prevPermCoolPenalty = sanitizeFinite(cm.permanentPassiveCoolPenaltyMult, 1, 0, 1);
        cm.permanentPassiveCoolPenaltyMult = round4(clamp(prevPermCoolPenalty * passiveCoolMult, 0, 1));
      }
      state.turret.redlineMinRatio = lowMin; state.turret.redlineMaxRatio = lowMax;
      state.turret.inRedlineZone = isInRedlineZone(state.turret.heat, sanitizeFinite(state.turret.spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000), state.turret.overheated, lowMin, lowMax);
      break;
    }
    case 'terminal_pierce_execution': {
      em.hasTerminalExecution = true;
      em.terminalInitialPierceDelta = Math.trunc(sanitizeFinite(effect.initialPierceDelta, TERMINAL_CFG.initialPierceDelta, -20, 0));
      if (effect.maxStartingPierceLeft !== undefined) {
        em.terminalMaxStartingPierceLeft = Math.max(0, Math.trunc(sanitizeFinite(effect.maxStartingPierceLeft, 2, 0, 20)));
      }
      em.terminalDamageMult = round4(sanitizeFinite(effect.terminalDamageMultiplier, TERMINAL_CFG.terminalDamageMultiplier, 0.1, 10));
      em.terminalGuaranteedCrit = effect.terminalGuaranteedCrit !== false;
      em.terminalKillPierceRefund = Math.max(1, Math.trunc(sanitizeFinite(effect.killPierceRefund, TERMINAL_CFG.killPierceRefund, 1, 20)));
      em.terminalMaxRefundsPerProj = Math.max(0, Math.trunc(sanitizeFinite(effect.maxRefundsPerProjectile, TERMINAL_CFG.maxRefundsPerProjectile, 0, 20)));
      break;
    }
    case 'cluster_cinderlets_on_crit': {
      em.hasClusterCinderlets = true; em.cinderletCooldownTicks = 0;
      em.cinderletCount = Math.max(1, Math.trunc(sanitizeFinite(effect.cinderletCount, CINDERLET_CFG.cinderletCount, 1, 20)));
      em.cinderletCooldownResetTicks = Math.max(1, Math.round(sanitizeFinite(effect.triggerCooldownSec, CINDERLET_CFG.triggerCooldownSec, 0.05, 60) * TICK_RATE));
      em.cinderletScatterRadiusRoadUnits = round2(sanitizeFinite(effect.scatterRadiusRoadUnits, CINDERLET_CFG.scatterRadiusRoadUnits, 1, 10_000));
      em.cinderletBlastRadiusRoadUnits = round2(sanitizeFinite(effect.blastRadiusRoadUnits, CINDERLET_CFG.blastRadiusRoadUnits, 1, 10_000));
      const defaultArmingSec = CINDERLET_CFG.armingSec ?? 0.25;
      em.cinderletArmingTicks = Math.max(0, Math.round(sanitizeFinite(effect.armingSec, defaultArmingSec, 0, 60) * TICK_RATE));
      em.cinderletFuseTicks = Math.max(1, Math.round(sanitizeFinite(effect.fuseSec, CINDERLET_CFG.fuseSec, 0.05, 60) * TICK_RATE));
      em.cinderletFlatDamage = round2(sanitizeFinite(effect.flatDamage, CINDERLET_CFG.flatDamage, 0, 1_000_000));
      em.cinderletBaseDamageScale = round4(sanitizeFinite(effect.baseDamageScale, CINDERLET_CFG.baseDamageScale, 0, 100));
      em.cinderletDamageCap = round2(sanitizeFinite(effect.damageCap, CINDERLET_CFG.damageCap, 1, 1_000_000));
      em.cinderletArmorShred = round4(clamp(sanitizeFinite(effect.armorShred, CINDERLET_CFG.armorShred, 0, 1), 0, 1));
      em.cinderletMaxCritMultCap = round4(sanitizeFinite(effect.maxCritMultiplierCap, CINDERLET_CFG.maxCritMultiplierCap, 1, 10));
      em.cinderletMaxGlobal = Math.max(1, Math.trunc(sanitizeFinite(effect.maxGlobalCinderlets, CINDERLET_CFG.maxGlobalCinderlets, 1, 100)));
      break;
    }
    case 'trench_baffle_thorns': {
      em.hasTrenchBaffle = true; em.trenchSpikeCooldownTicks = 0;
      em.trenchMeleeDamageMult = round4(sanitizeFinite(effect.meleeDamageTakenMultiplier, TRENCH_CFG.meleeDamageTakenMultiplier, 0.05, 10));
      em.trenchRangedDamageMult = round4(sanitizeFinite(effect.rangedDamageTakenMultiplier, TRENCH_CFG.rangedDamageTakenMultiplier, 0.05, 10));
      em.trenchSpikeRadiusRoadUnits = round2(sanitizeFinite(effect.spikeRadiusRoadUnits, TRENCH_CFG.spikeRadiusRoadUnits, 1, 10_000));
      em.trenchSpikeDamage = round2(sanitizeFinite(effect.spikeDamage, TRENCH_CFG.spikeDamage, 0, 1_000_000));
      em.trenchSpikeArmorShred = round4(clamp(sanitizeFinite(effect.spikeArmorShred, TRENCH_CFG.spikeArmorShred, 0, 1), 0, 1));
      em.trenchSpikeCooldownResetTicks = Math.max(1, Math.round(sanitizeFinite(effect.spikeCooldownSec, TRENCH_CFG.spikeCooldownSec, 0.05, 60) * TICK_RATE));
      break;
    }
    case 'weld_drone_bay': {
      em.hasWeldDroneBay = true;
      em.weldDroneCount = Math.max(1, Math.min(MAX_WELD_DRONES, Math.trunc(sanitizeFinite(effect.droneCount, WELD_CFG.droneCount, 1, MAX_WELD_DRONES))));
      em.weldIntervalTicks = Math.max(1, Math.round(sanitizeFinite(effect.intervalSec, WELD_CFG.intervalSec, 0.1, 120) * TICK_RATE));
      em.weldTier0SpeedMult = round4(sanitizeFinite(effect.tier0SpeedMultiplier, WELD_CFG.tier0SpeedMultiplier, 0.1, 10));
      em.weldActiveFireSpanTicks = Math.max(1, Math.round(sanitizeFinite(effect.activeFireSpanSec, WELD_CFG.activeFireSpanSec, 0.05, 120) * TICK_RATE));
      em.weldBarrierGrant = round2(sanitizeFinite(effect.barrierGrant, WELD_CFG.barrierGrant, 0, 1_000_000));
      const barrierCap = round2(sanitizeFinite(effect.barrierCap, WELD_CFG.barrierCap, 1, 1_000_000));
      em.weldBarrierCap = barrierCap;
      em.weldMaxBarrierPerTide = round2(sanitizeFinite(effect.maxBarrierPerTide, WELD_CFG.maxBarrierPerTide, 0, 1_000_000));
      em.weldHullRepairAmount = round2(sanitizeFinite(effect.hullRepairAmount, WELD_CFG.hullRepairAmount, 0, 1_000_000));
      em.weldMaxHullRepairPerTide = round2(sanitizeFinite(effect.maxHullRepairPerTide, WELD_CFG.maxHullRepairPerTide, 0, 1_000_000));
      const critOverride = round4(clamp(sanitizeFinite(effect.critChanceOverride, WELD_CFG.critChanceOverride, 0, 1), 0, 1));
      em.weldCritChanceOverride = critOverride;
      em.weldTimerTicks = 0; em.weldLastFireTick = -1; em.weldBarrierGrantedInTide = 0; em.weldHullRepairedInTide = 0; em.weldPulseSeq = 0;
      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), barrierCap);
      cm.tideRepairMultiplier = round4(sanitizeFinite(cm.tideRepairMultiplier, 1, 0, 100) * sanitizeFinite(effect.tideRepairMultiplier, WELD_CFG.tideRepairMultiplier, 0, 100));
      if (critOverride <= 0) state.turret.spec = { ...state.turret.spec, critChance: 0 };
      ensureWeldDrones(state);
      break;
    }

    case 'slag_bleed_heat_band': {
      em.hasSlagBleedCooler = true;
      em.slagBleedDelayTicks = Math.max(1, Math.round(sanitizeFinite(effect.ceaseFireDelaySec, SLAG_BLEED_CFG.ceaseFireDelaySec, 0.02, 30) * TICK_RATE));
      em.slagBleedBandDepthRoadUnits = round2(sanitizeFinite(effect.bandDepthRoadUnits, SLAG_BLEED_CFG.bandDepthRoadUnits, 1, 10_000));
      em.slagBleedFiringCoolMult = round4(clamp(sanitizeFinite(effect.firingCoolMultiplier, SLAG_BLEED_CFG.firingCoolMultiplier, 0, 10), 0, 10));
      em.slagBleedVentingCoolMult = round4(clamp(sanitizeFinite(effect.ventingCoolMultiplier, SLAG_BLEED_CFG.ventingCoolMultiplier, 0, 10), 0, 10));
      em.slagBleedDpsPerCoolRate = round4(sanitizeFinite(effect.dpsPerCoolRate, SLAG_BLEED_CFG.dpsPerCoolRate, 0, 100));
      em.slagBleedMaxBandDps = round2(sanitizeFinite(effect.maxBandDps, SLAG_BLEED_CFG.maxBandDps, 0, 10_000));
      em.slagBleedArmorShred = round4(clamp(sanitizeFinite(effect.armorShred, SLAG_BLEED_CFG.armorShred, 0, 1), 0, 1));
      em.slagBleedSlowSpeedMult = round4(clamp(sanitizeFinite(effect.slowSpeedMultiplier, SLAG_BLEED_CFG.slowSpeedMultiplier, 0.1, 1), 0.1, 1));
      em.slagBleedCeaseTicks = 0; em.slagBleedActive = false; em.slagBleedHeatRatio = 0; em.slagBleedCurrentDps = 0;
      break;
    }
    case 'choke_bore_sabot': {
      em.hasChokeBoreSabot = true;
      const spreadMult = round4(clamp(sanitizeFinite(effect.spreadMultiplier, CHOKE_BORE_CFG.spreadMultiplier, 0.01, 1), 0.01, 1));
      em.chokeBoreSpreadMult = spreadMult;
      em.chokeBorePierceDamageBonusPerStack = round4(clamp(sanitizeFinite(effect.pierceDamageBonusPerStack, CHOKE_BORE_CFG.pierceDamageBonusPerStack, 0, 5), 0, 5));
      em.chokeBorePierceDamageMaxStacks = Math.max(0, Math.trunc(sanitizeFinite(effect.pierceDamageMaxStacks, CHOKE_BORE_CFG.pierceDamageMaxStacks, 0, 20)));
      em.chokeBoreFirstPierceHeatRefundRatio = round4(clamp(sanitizeFinite(effect.firstPierceHeatRefundRatio, CHOKE_BORE_CFG.firstPierceHeatRefundRatio, 0, 0.5), 0, 0.5));
      const spec = state.turret.spec; const specRange = sanitizeFinite(spec.range, 0, 0, 100_000);
      const optMinPx = round2(sanitizeFinite(effect.optimalRangeMinRoadUnits, CHOKE_BORE_CFG.optimalRangeMinRoadUnits, 0, 100_000) * ROAD_TO_WORLD_SCALE);
      const curOpt = sanitizeFinite(spec.optimalRangeMax, specRange, 0, 100_000);
      const baseFr = sanitizeFinite(spec.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.01, 1_000);
      state.turret.spec = {
        ...spec,
        spreadRad: round4(sanitizeFinite(spec.spreadRad, DEFAULT_TURRET_SPEC.spreadRad, 0, Math.PI / 2) * spreadMult),
        heatSpreadRad: round4(sanitizeFinite(spec.heatSpreadRad, 0, 0, Math.PI / 2) * spreadMult),
        projectileSpeed: Math.max(1, round2(sanitizeFinite(spec.projectileSpeed, DEFAULT_TURRET_SPEC.projectileSpeed, 1, 100_000) * sanitizeFinite(effect.projectileSpeedMultiplier, CHOKE_BORE_CFG.projectileSpeedMultiplier, 0.1, 10))),
        pierce: Math.max(0, Math.trunc(sanitizeFinite(spec.pierce, DEFAULT_TURRET_SPEC.pierce, 0, 1_000))) + Math.max(0, Math.trunc(sanitizeFinite(effect.pierceBonus, CHOKE_BORE_CFG.pierceBonus, 0, 20))),
        optimalRangeMax: specRange > 0 ? Math.min(specRange, Math.max(curOpt, optMinPx)) : Math.max(curOpt, optMinPx),
        fireRate: sanitizeFinite(round4(baseFr * sanitizeFinite(effect.fireRateMultiplier, CHOKE_BORE_CFG.fireRateMultiplier, 0.05, 10)), baseFr, 0.01, 1_000),
        heatPerShot: round4(sanitizeFinite(spec.heatPerShot, DEFAULT_TURRET_SPEC.heatPerShot, 0, 1_000_000) * sanitizeFinite(effect.heatPerShotMultiplier, CHOKE_BORE_CFG.heatPerShotMultiplier, 0.05, 10)),
      };
      break;
    }
    case 'slag_contagion_spread': {
      em.hasSlagContagion = true; em.slagContagionTriggersThisTick = 0; em.slagContagionCooldownTicksLeft = 0;
      em.slagContagionRadiusRoadUnits = round2(sanitizeFinite(effect.radiusRoadUnits, CONTAGION_CFG.radiusRoadUnits, 1, 10_000));
      em.slagContagionMaxTargets = Math.max(1, Math.min(3, Math.trunc(sanitizeFinite(effect.maxTargets, CONTAGION_CFG.maxTargets, 1, 3))));
      em.slagContagionBlightDamage = round2(sanitizeFinite(effect.blightDamage, CONTAGION_CFG.blightDamage, 0, 1_000_000));
      em.slagContagionArmorShred = round4(clamp(sanitizeFinite(effect.armorShred, CONTAGION_CFG.armorShred, 0, 1), 0, 1));
      em.slagContagionMaxBaseCapMult = round4(sanitizeFinite(effect.maxBaseDamageCapMult, CONTAGION_CFG.maxBaseDamageCapMult, 0.1, 100));
      em.slagContagionMaxChainDepth = Math.max(1, Math.min(2, Math.trunc(sanitizeFinite(effect.maxChainDepth, CONTAGION_CFG.maxChainDepth, 1, 2))));
      em.slagContagionMaxTriggersPerTick = Math.max(1, Math.trunc(sanitizeFinite(effect.maxTriggersPerTick, CONTAGION_CFG.maxTriggersPerTick, 1, 10)));
      em.slagContagionCleanTargetMult = round4(sanitizeFinite(effect.cleanTargetDamageMultiplier, CONTAGION_CFG.cleanTargetDamageMultiplier, 0.05, 10));
      break;
    }
    case 'shred_resonance_arc': {
      em.hasShredResonance = true; em.shredResonanceCooldownTicks = 0;
      em.shredResonanceMinHardness = round4(clamp(sanitizeFinite(effect.minTargetHardness, SHRED_RES_CFG.minTargetHardness, 0, 1), 0, 1));
      em.shredResonanceShredPerArc = round4(clamp(sanitizeFinite(effect.shredPerArc, SHRED_RES_CFG.shredPerArc, 0.01, 1), 0.01, 1));
      em.shredResonanceMaxArcs = Math.max(1, Math.trunc(sanitizeFinite(effect.maxArcs, SHRED_RES_CFG.maxArcs, 1, 10)));
      em.shredResonanceRadiusRoadUnits = round2(sanitizeFinite(effect.arcRadiusRoadUnits, SHRED_RES_CFG.arcRadiusRoadUnits, 1, 10_000));
      em.shredResonanceArcDamageRatio = round4(sanitizeFinite(effect.arcDamageRatio, SHRED_RES_CFG.arcDamageRatio, 0, 10));
      em.shredResonanceMaxBaseCapMult = round4(sanitizeFinite(effect.maxBaseDamageCapMult, SHRED_RES_CFG.maxBaseDamageCapMult, 0.1, 100));
      em.shredResonanceCooldownResetTicks = Math.max(1, Math.round(sanitizeFinite(effect.cooldownSec, SHRED_RES_CFG.cooldownSec, 0.02, 60) * TICK_RATE));
      em.shredResonanceMitigationReduction = round4(clamp(sanitizeFinite(effect.shieldMitigationReduction, SHRED_RES_CFG.shieldMitigationReduction, 0, 1), 0, 1));
      em.shredResonanceDebuffTicks = Math.max(1, Math.round(sanitizeFinite(effect.debuffDurationSec, SHRED_RES_CFG.debuffDurationSec, 0.05, 120) * TICK_RATE));
      em.shredResonanceSoftTargetMult = round4(sanitizeFinite(effect.softTargetDamageMultiplier, SHRED_RES_CFG.softTargetDamageMultiplier, 0.05, 10));
      break;
    }
    case 'emergency_bulkhead_last_stand': {
      em.hasEmergencyBulkhead = true; em.bulkheadUsedThisTide = false; em.bulkheadInvulnTicksLeft = 0; em.bulkheadCoolPenaltyActive = false;
      em.bulkheadInvulnDurationTicks = Math.max(1, Math.round(sanitizeFinite(effect.invulnDurationSec, BULKHEAD_CFG.invulnDurationSec, 0.05, 60) * TICK_RATE));
      em.bulkheadFireRateBoostMult = round4(sanitizeFinite(effect.fireRateBoostMultiplier, BULKHEAD_CFG.fireRateBoostMultiplier, 0.1, 10));
      em.bulkheadPostTriggerCoolMult = round4(clamp(sanitizeFinite(effect.postTriggerCoolMultiplier, BULKHEAD_CFG.postTriggerCoolMultiplier, 0.05, 10), 0.05, 10));
      em.bulkheadMinHullLossRatio = round4(clamp(sanitizeFinite(effect.minHullLossRatioOnTrigger, 0.1, 0, 1), 0, 1));
      const hpMult = sanitizeFinite(effect.maxHpMultiplier, BULKHEAD_CFG.maxHpMultiplier, 0.05, 100);
      cm.maxHpMultiplier = round4(sanitizeFinite(cm.maxHpMultiplier, 1, 0.05, 100) * hpMult);
      const nextMaxHp = Math.max(1, Math.round(sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000) * hpMult));
      state.maxHp = nextMaxHp;
      if (state.hp > nextMaxHp) state.hp = normalizeHpLocal(nextMaxHp, nextMaxHp);
      syncSlagPlateBarrierCapExpansion(state);
      break;
    }

    case 'volatile_ashfall_tide': {
      em.hasVolatileAshfall = true;
      em.volatileAshfallEveryNth = Math.max(1, Math.trunc(sanitizeFinite(effect.everyNthSpawn, VOLATILE_ASHFALL_CFG.everyNthSpawn, 1, 100)));
      em.volatileAshfallHpMult = round4(sanitizeFinite(effect.hpMultiplier, VOLATILE_ASHFALL_CFG.hpMultiplier, 0.1, 10));
      em.volatileAshfallSpeedMult = round4(sanitizeFinite(effect.speedMultiplier, VOLATILE_ASHFALL_CFG.speedMultiplier, 0.1, 10));
      em.volatileAshfallSafeDistRoadUnits = round2(sanitizeFinite(effect.safeDistanceRoadUnits, VOLATILE_ASHFALL_CFG.safeDistanceRoadUnits, 0, 10_000));
      em.volatileAshfallBlastRadiusRoadUnits = round2(sanitizeFinite(effect.blastRadiusRoadUnits, VOLATILE_ASHFALL_CFG.blastRadiusRoadUnits, 1, 10_000));
      em.volatileAshfallBlastDamage = round2(sanitizeFinite(effect.blastDamage, VOLATILE_ASHFALL_CFG.blastDamage, 0, 1_000_000));
      em.volatileAshfallBlastArmorShred = round4(clamp(sanitizeFinite(effect.blastArmorShred, VOLATILE_ASHFALL_CFG.blastArmorShred, 0, 1), 0, 1));
      em.volatileAshfallNearTurretDamage = round2(sanitizeFinite(effect.nearBlastTurretDamage, VOLATILE_ASHFALL_CFG.nearBlastTurretDamage, 0, 1_000_000));
      em.volatileAshfallSpawnCounter = 0;
      break;
    }

    case 'storm_pylon_surge_tide': {
      em.hasStormPylonSurge = true;
      em.stormPylonExtraSpittersPerTide = Math.max(0, Math.trunc(sanitizeFinite(effect.extraSpittersPerTide, STORM_PYLON_CFG.extraSpittersPerTide, 0, 50)));
      em.stormPylonMinExtraTide = Math.max(1, Math.trunc(sanitizeFinite(effect.minExtraTide, STORM_PYLON_CFG.minExtraTide, 1, 100)));
      em.stormPylonSpitterRangeBonusRoadUnits = round2(sanitizeFinite(effect.spitterRangeBonusRoadUnits, STORM_PYLON_CFG.spitterRangeBonusRoadUnits, 0, 2_000));
      em.stormPylonChainMaxHops = Math.max(1, Math.trunc(sanitizeFinite(effect.chainMaxHops, STORM_PYLON_CFG.chainMaxHops, 1, 50)));
      em.stormPylonChainDamage = round2(sanitizeFinite(effect.chainDamage, STORM_PYLON_CFG.chainDamage, 0, 1_000_000));
      em.stormPylonChainArmorShred = round4(clamp(sanitizeFinite(effect.chainArmorShred, STORM_PYLON_CFG.chainArmorShred, 0, 1), 0, 1));
      em.stormPylonHeatVentOnKill = round2(sanitizeFinite(effect.heatVentOnKill, STORM_PYLON_CFG.heatVentOnKill, 0, 1_000));
      em.stormPylonCooldownTicks = 0;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const a = state.ashers[i]!;
        if (!a.isBoss && a.hp > 0 && a.archetype === 'spitter' && (a.stopRange ?? 0) > 0) {
          a.stopRange = computeStormPylonSpitterStopRangeExpansion(state, a.stopRange!, a.radius);
        }
      }
      break;
    }

    case 'thermal_shield_capacitor': {
      em.hasThermalShieldCapacitor = true;
      const tideStart = round2(sanitizeFinite(effect.tideStartShield, THERMAL_SHIELD_CFG.tideStartShield, 0, 1_000_000));
      const shieldCap = round2(sanitizeFinite(effect.shieldCap, THERMAL_SHIELD_CFG.shieldCap, 1, 1_000_000));
      em.thermalShieldTideStart = tideStart;
      em.thermalShieldIntervalTicks = Math.max(1, Math.round(sanitizeFinite(effect.periodicIntervalSec, THERMAL_SHIELD_CFG.periodicIntervalSec, 0.1, 600) * TICK_RATE));
      em.thermalShieldPeriodicGrant = round2(sanitizeFinite(effect.periodicShieldGrant, THERMAL_SHIELD_CFG.periodicShieldGrant, 0, 1_000_000));
      em.thermalShieldCap = shieldCap;
      em.thermalShieldLockCutPerShieldSec = round4(sanitizeFinite(effect.lockReductionSecPerShield, THERMAL_SHIELD_CFG.lockReductionSecPerShield, 0, 10));
      em.thermalShieldCancelThreshold = round2(sanitizeFinite(effect.cancelOverheatThreshold, THERMAL_SHIELD_CFG.cancelOverheatThreshold, 0, 1_000_000));
      em.thermalShieldCancelHeatRatio = round4(clamp(sanitizeFinite(effect.cancelHeatResetRatio, THERMAL_SHIELD_CFG.cancelHeatResetRatio, 0, 1), 0, 1));
      const coolMult = round4(clamp(sanitizeFinite(effect.passiveCoolMultiplier, THERMAL_SHIELD_CFG.passiveCoolMultiplier, 0.05, 10), 0.05, 10));
      em.thermalShieldPassiveCoolMult = coolMult;
      em.thermalShieldTimerTicks = 0;
      em.thermalShieldLastFireTick = -1;
      em.thermalShieldMaxRegenPerTide = round2(sanitizeFinite(effect.maxBarrierRegenPerTide, 30, 0, 1_000_000));
      em.thermalShieldRegenUsedInTide = 0;
      em.thermalShieldMaxCancelsPerTide = Math.max(0, Math.trunc(sanitizeFinite(effect.maxOverheatCancelsPerTide, 2, 0, 100)));
      em.thermalShieldCancelsUsedInTide = 0;
      const spec = state.turret.spec;
      const prevCool = sanitizeFinite(spec.coolRate, DEFAULT_TURRET_SPEC.coolRate, 0, 1_000_000);
      state.turret.spec = { ...spec, coolRate: Math.max(0, round4(prevCool * coolMult)) };
      if (coolMult < 1) {
        const prevPermCoolPenalty = sanitizeFinite(cm.permanentPassiveCoolPenaltyMult, 1, 0, 1);
        cm.permanentPassiveCoolPenaltyMult = round4(clamp(prevPermCoolPenalty * coolMult, 0, 1));
      }
      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), shieldCap);
      const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
      const floorGrant = Math.min(cm.ventBarrierMax, shieldCap, tideStart);
      if (curBar < floorGrant) {
        cm.ventBarrierHp = floorGrant;
      }
      break;
    }

    case 'thermal_sink_tower_deploy': {
      em.hasThermalSinkTower = true;
      em.thermalSinkHeatThresholdRatio = round4(clamp(sanitizeFinite(effect.heatThresholdRatio, THERMAL_SINK_CFG.heatThresholdRatio, 0.1, 1), 0.1, 1));
      em.thermalSinkCooldownResetTicks = Math.max(1, Math.round(sanitizeFinite(effect.cooldownSec, THERMAL_SINK_CFG.cooldownSec, 0.1, 120) * TICK_RATE));
      em.thermalSinkCooldownTicks = 0;
      em.thermalSinkDeployDistanceRoadUnits = round2(sanitizeFinite(effect.deployDistanceRoadUnits, THERMAL_SINK_CFG.deployDistanceRoadUnits, 10, 5_000));
      em.thermalSinkLifetimeTicks = Math.max(1, Math.round(sanitizeFinite(effect.lifetimeSec, THERMAL_SINK_CFG.lifetimeSec, 0.5, 300) * TICK_RATE));
      em.thermalSinkMaxActiveTowers = Math.max(1, Math.min(MAX_DEPLOYABLES, Math.trunc(sanitizeFinite(effect.maxActiveTowers, THERMAL_SINK_CFG.maxActiveTowers, 1, MAX_DEPLOYABLES))));
      em.thermalSinkBonusCoolPerSecPerTower = round4(sanitizeFinite(effect.bonusCoolPerSecPerTower, THERMAL_SINK_CFG.bonusCoolPerSecPerTower, 0, 1_000));
      em.thermalSinkAuraRadiusRoadUnits = round2(sanitizeFinite(effect.auraRadiusRoadUnits, THERMAL_SINK_CFG.auraRadiusRoadUnits, 1, 10_000));
      em.thermalSinkAuraDps = round2(sanitizeFinite(effect.auraDps, THERMAL_SINK_CFG.auraDps, 0, 1_000_000));
      em.thermalSinkAuraArmorShred = round4(clamp(sanitizeFinite(effect.auraArmorShred, THERMAL_SINK_CFG.auraArmorShred, 0, 1), 0, 1));
      const spec = state.turret.spec;
      const prevMaxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 1, 1_000_000);
      const maxHeatMult = round4(clamp(sanitizeFinite(effect.maxHeatMultiplier, THERMAL_SINK_CFG.maxHeatMultiplier, 0.1, 10), 0.1, 10));
      if (maxHeatMult !== 1) {
        const prevMaxHeatMult = sanitizeFinite(cm.maxHeatMultiplier, 1, 0.05, 10);
        cm.maxHeatMultiplier = round4(clamp(prevMaxHeatMult * maxHeatMult, 0.05, 10));
      }
      const nextMaxHeat = Math.max(1, round4(prevMaxHeat * maxHeatMult));
      const prevOverheatCool = sanitizeFinite(spec.overheatCoolRate, DEFAULT_TURRET_SPEC.overheatCoolRate, 0, 1_000_000);
      const nextOverheatCool =
        prevMaxHeat > 0
          ? round4(Math.min(1_000_000, prevOverheatCool * (nextMaxHeat / prevMaxHeat)))
          : prevOverheatCool;
      state.turret.spec = { ...spec, maxHeat: nextMaxHeat, overheatCoolRate: nextOverheatCool };
      if (state.turret.heat > nextMaxHeat) {
        state.turret.heat = nextMaxHeat;
      }
      break;
    }

    case 'gravity_barricade_rig': {
      em.hasGravityBarricadeRig = true;
      em.gravityBarricadeEnemyVitalityMult = round4(clamp(sanitizeFinite(effect.enemyVitalityMultiplier, GRAVITY_BARRICADE_CFG.enemyVitalityMultiplier, 0.1, 10), 0.1, 10));
      em.gravityBarricadeMaxHp = round2(sanitizeFinite(effect.barricadeHp, GRAVITY_BARRICADE_CFG.barricadeHp, 1, 1_000_000));
      em.gravityBarricadeRadiusPx = round2(sanitizeFinite(effect.barricadeRadiusPx, GRAVITY_BARRICADE_CFG.barricadeRadiusPx, 4, 200));
      em.gravityBarricadeSlowRadiusRoadUnits = round2(sanitizeFinite(effect.slowRadiusRoadUnits, GRAVITY_BARRICADE_CFG.slowRadiusRoadUnits, 1, 10_000));
      em.gravityBarricadeSlowSpeedMult = round4(clamp(sanitizeFinite(effect.slowSpeedMultiplier, GRAVITY_BARRICADE_CFG.slowSpeedMultiplier, 0.05, 1), 0.05, 1));
      em.gravityBarricadePullSpeedPxPerSec = round2(sanitizeFinite(effect.pullSpeedPxPerSec, GRAVITY_BARRICADE_CFG.pullSpeedPxPerSec, 0, 2_000));
      em.gravityBarricadeBlastRadiusRoadUnits = round2(sanitizeFinite(effect.blastRadiusRoadUnits, GRAVITY_BARRICADE_CFG.blastRadiusRoadUnits, 1, 10_000));
      em.gravityBarricadeBlastDamage = round2(sanitizeFinite(effect.blastDamage, GRAVITY_BARRICADE_CFG.blastDamage, 0, 1_000_000));
      em.gravityBarricadeBlastArmorShred = round4(clamp(sanitizeFinite(effect.blastArmorShred, GRAVITY_BARRICADE_CFG.blastArmorShred, 0, 1), 0, 1));
      em.gravityBarricadeRebuildTicks = Math.max(1, Math.round(sanitizeFinite(effect.rebuildSec, GRAVITY_BARRICADE_CFG.rebuildSec, 0.5, 300) * TICK_RATE));
      em.gravityBarricadeLeftRebuildTicks = 0;
      em.gravityBarricadeRightRebuildTicks = 0;
      if (state.phase === 'combat') {
        ensureGravityBarricades(state);
      }
      break;
    }

    case 'kiln_draft_bellows_tide': {
      em.hasKilnDraftBellows = true;
      const intervalTicks = Math.max(1, Math.round(sanitizeFinite(effect.intervalSec, KILN_DRAFT_CFG.intervalSec, 1, 300) * TICK_RATE));
      em.kilnDraftIntervalTicks = intervalTicks;
      em.kilnDraftDurationTicks = Math.max(1, Math.round(sanitizeFinite(effect.durationSec, KILN_DRAFT_CFG.durationSec, 0.25, 120) * TICK_RATE));
      em.kilnDraftForcedHeatPerSec = round4(sanitizeFinite(effect.forcedHeatPerSec, KILN_DRAFT_CFG.forcedHeatPerSec, 0, 200));
      em.kilnDraftEnemySpeedMult = round4(clamp(sanitizeFinite(effect.enemySpeedMultiplier, KILN_DRAFT_CFG.enemySpeedMultiplier, 0.5, 3), 0.5, 3));
      em.kilnDraftBurnDurationTicks = Math.max(1, Math.round(sanitizeFinite(effect.burnDurationSec, KILN_DRAFT_CFG.burnDurationSec, 0.1, 60) * TICK_RATE));
      em.kilnDraftBurnDps = round2(sanitizeFinite(effect.burnDps, KILN_DRAFT_CFG.burnDps, 0, 10_000));
      em.kilnDraftBurnArmorShred = round4(clamp(sanitizeFinite(effect.burnArmorShred, KILN_DRAFT_CFG.burnArmorShred, 0, 1), 0, 1));
      em.kilnDraftCritMultBonus = round4(sanitizeFinite(effect.critMultiplierBonus, KILN_DRAFT_CFG.critMultiplierBonus, 0, 5));
      em.kilnDraftCooldownTicks = intervalTicks;
      em.kilnDraftActiveTicks = 0;
      break;
    }

    case 'rail_corridor_protocol_tide': {
      em.hasRailCorridorProtocol = true;
      em.railCorridorLeftX = round2(sanitizeFinite(effect.leftRailX, RAIL_CORRIDOR_CFG.leftRailX, 40, 500));
      em.railCorridorRightX = round2(sanitizeFinite(effect.rightRailX, RAIL_CORRIDOR_CFG.rightRailX, 40, 500));
      em.railCorridorHalfJitterPx = round2(sanitizeFinite(effect.halfJitterPx, RAIL_CORRIDOR_CFG.halfJitterPx, 0, 200));
      em.railCorridorYBandPx = round2(sanitizeFinite(effect.mutualYBandRoadUnits, RAIL_CORRIDOR_CFG.mutualYBandRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE);
      em.railCorridorMutualDr = round4(clamp(sanitizeFinite(effect.mutualDamageReduction, RAIL_CORRIDOR_CFG.mutualDamageReduction, 0, 0.8), 0, 0.8));
      em.railCorridorSpawnParity = 0;
      break;
    }

    case 'shatter_breach_charge': {
      em.hasShatterBreachCharge = true;
      em.shatterBreachConeLengthRoadUnits = round2(sanitizeFinite(effect.coneLengthRoadUnits, SHATTER_BREACH_CFG.coneLengthRoadUnits, 10, 10_000));
      em.shatterBreachConeHalfAngleDeg = round2(clamp(sanitizeFinite(effect.coneHalfAngleDeg, SHATTER_BREACH_CFG.coneHalfAngleDeg, 5, 90), 5, 90));
      em.shatterBreachShieldDamageRatio = round4(sanitizeFinite(effect.shieldDamageRatio, SHATTER_BREACH_CFG.shieldDamageRatio, 0, 5));
      em.shatterBreachMaxDamageCap = round2(sanitizeFinite(effect.maxDamageCap, SHATTER_BREACH_CFG.maxDamageCap, 1, 1_000_000));
      em.shatterBreachArmorShred = round4(clamp(sanitizeFinite(effect.armorShred, SHATTER_BREACH_CFG.armorShred, 0, 1), 0, 1));
      em.shatterBreachKnockbackRoadUnits = round2(sanitizeFinite(effect.knockbackRoadUnits, SHATTER_BREACH_CFG.knockbackRoadUnits, 0, 10_000));
      em.shatterBreachShieldEfficiencyMult = round4(clamp(sanitizeFinite(effect.shieldDamageEfficiencyMultiplier, SHATTER_BREACH_CFG.shieldDamageEfficiencyMultiplier, 0.1, 2), 0.1, 2));
      break;
    }

    case 'twin_beam_filament': {
      em.hasTwinBeamFilament = true;
      em.filamentWindowTicks = Math.max(1, Math.round(sanitizeFinite(effect.windowSec, TWIN_BEAM_CFG.windowSec, 0.1, 60) * TICK_RATE));
      em.filamentMinDistRoadUnits = round2(sanitizeFinite(effect.minDistanceRoadUnits, TWIN_BEAM_CFG.minDistanceRoadUnits, 1, 5_000));
      em.filamentMaxDistRoadUnits = round2(sanitizeFinite(effect.maxDistanceRoadUnits, TWIN_BEAM_CFG.maxDistanceRoadUnits, 1, 10_000));
      em.filamentDurationTicks = Math.max(1, Math.round(sanitizeFinite(effect.durationSec, TWIN_BEAM_CFG.durationSec, 0.1, 120) * TICK_RATE));
      em.filamentMaxActive = Math.max(1, Math.min(12, Math.trunc(sanitizeFinite(effect.maxActive, TWIN_BEAM_CFG.maxActive, 1, 12))));
      em.filamentPulseIntervalTicks = Math.max(1, Math.round(sanitizeFinite(effect.pulseIntervalSec, TWIN_BEAM_CFG.pulseIntervalSec, 0.05, 10) * TICK_RATE));
      em.filamentPulseDamage = round2(sanitizeFinite(effect.pulseDamage, TWIN_BEAM_CFG.pulseDamage, 0, 1_000_000));
      em.filamentArmorShred = round4(clamp(sanitizeFinite(effect.armorShred, TWIN_BEAM_CFG.armorShred, 0, 1), 0, 1));
      em.filamentSlowSpeedMult = round4(clamp(sanitizeFinite(effect.slowSpeedMultiplier, TWIN_BEAM_CFG.slowSpeedMultiplier, 0.1, 1), 0.1, 1));
      em.filamentSameSpotDamageMult = round4(clamp(sanitizeFinite(effect.sameSpotDamageMultiplier, TWIN_BEAM_CFG.sameSpotDamageMultiplier, 0.1, 2), 0.1, 2));
      em.filamentLastHitX = 0;
      em.filamentLastHitY = 0;
      em.filamentLastHitTick = -999;
      em.filamentLastVolleyId = 0;
      em.filamentLastVolleyPenalized = false;
      clearTwinBeamPendingVolley(em);
      em.filamentPrevHitX = 0;
      em.filamentPrevHitY = 0;
      em.filamentPrevHitTick = -999;
      break;
    }

    case 'slag_plate_converter': {
      em.hasSlagPlateConverter = true;
      em.slagPlateConversionMult = round4(sanitizeFinite(effect.conversionMultiplier, SLAG_PLATE_CFG.conversionMultiplier, 0.1, 10));
      const capRatio = round4(clamp(sanitizeFinite(effect.barrierCapMaxHpRatio, SLAG_PLATE_CFG.barrierCapMaxHpRatio, 0.1, 2), 0.1, 2));
      em.slagPlateBarrierCapRatio = capRatio;
      em.slagPlateMaxBarrierPerTide = round2(sanitizeFinite(effect.maxBarrierPerTide, SLAG_PLATE_CFG.maxBarrierPerTide, 0, 1_000_000));
      em.slagPlateBarrierConvertedInTide = 0;
      em.slagPlateShieldCoolMult = round4(clamp(sanitizeFinite(effect.shieldedCoolMultiplier, SLAG_PLATE_CFG.shieldedCoolMultiplier, 0.1, 5), 0.1, 5));
      em.slagPlateTuningHealMult = round4(clamp(sanitizeFinite(effect.tuningHealMultiplier, SLAG_PLATE_CFG.tuningHealMultiplier, 0, 2), 0, 2));
      syncSlagPlateBarrierCapExpansion(state);
      break;
    }

    default: {
      const _exhaustive: never = effect;
      void _exhaustive;
    }
  }
}

export function onBeginTideExpansion(state: SimState, events: SimEvent[]): void {
  const deployables = getOrInitDeployables(state);
  let write = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.permanent) {
      d.actionCooldownTicks = 0;
      d.relayCooldownTicks = 0;
      deployables[write] = d;
      write += 1;
    }
  }
  deployables.length = write;
  if (Array.isArray(state.painShackles)) {
    state.painShackles.length = 0;
  }
  if (Array.isArray(state.vacuumLanes)) {
    state.vacuumLanes.length = 0;
  }
  if (Array.isArray(state.cinderlets)) {
    state.cinderlets.length = 0;
  }
  if (Array.isArray(state.filaments)) {
    state.filaments.length = 0;
  }

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const cm = state.cardMods;
  if (em.hasGearshiftSurge === true) {
    em.gearshiftCooldownTicks = 0;
    em.gearshiftSurgeActive = false;
    em.gearshiftSurgeOriginTier = -1;
    em.gearshiftSurgeStartedDownshift = false;
    em.gearshiftSurgeWindowTicks = 0;
    em.gearshiftSurgeExpireTicks = 0;
    em.gearshiftSurgeShotsUsed = 0;
    em.sameTierFiringTicks = 0;
    em.gearshiftHoldReleaseTicks = 0;
  }
  if (em.hasOverkillConcussion === true) {
    em.overkillTriggersThisTick = 0;
    if (Array.isArray(em.overkillVolleyIds)) em.overkillVolleyIds.length = 0;
    else em.overkillVolleyIds = [];
  }
  if (em.hasEmberDetonator === true) {
    em.emberHoldFireTicks = 0;
    em.globalEmberChargeCount = 0;
    if (Array.isArray(em.emberVolleyPlants)) em.emberVolleyPlants.length = 0;
    else em.emberVolleyPlants = [];
  }
  if (em.hasArcConductor === true) {
    em.arcDischargeCooldownTicks = 0;
    em.lastArcDischargeTick = -1;
  }
  if (em.hasAegisDischarge === true) {
    em.aegisDischargeCooldownTicks = 0;
    em.aegisForgeCooldownTicks = 0;
    em.aegisEmpoweredRemainingTicks = 0;
    em.aegisEmpoweredShotsLeft = 0;
    em.aegisHitCounter = 0;
    em.aegisForgedInTide = 0;
    const minMax = sanitizeFinite(em.aegisMinMaxBarrier, 36, 1, 1_000_000);
    cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
    const tideStart = sanitizeFinite(em.aegisTideStartShield, 14, 0, 1_000_000);
    const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
    const retentionCap = getCrossTideBarrierRetentionCap(state);
    cm.ventBarrierHp = Math.min(
      cm.ventBarrierMax,
      Math.min(Math.max(curBar, round2(tideStart)), retentionCap),
    );
  }
  if (em.hasShoulderAutocannon === true) {
    const maxCharges = sanitizeInt(em.shoulderMaxAmmoCharges, 12, 1, 1_000);
    const startCharges = sanitizeInt(em.shoulderTideStartAmmoCharges, 3, 0, maxCharges);
    em.shoulderAmmoCharges = startCharges;
    em.shoulderChargeHeatAccumulator = 0;
    em.lastMainHitTick = -1;
    em.lastMainHitAsherId = 0;
    ensureShoulderAutocannons(state, events);
  }
  if (em.hasArcPylon === true) {
    em.pylonGlobalRelayCooldownTicks = 0;
    em.pylonHeatAccumulator = 0;
  }
  if (em.hasQuenchDischarge === true) {
    em.quenchCooldownTicks = 0;
    em.quenchRecoveryTicks = 0;
  }
  if (em.hasScorchFuelAir === true) {
    em.fuelAirDetonationsThisTick = 0;
  }
  if (em.hasPainShackle === true) {
    em.lastShackleTargetId = 0;
    em.lastShackleHitTick = -1;
    em.lastShackleVolleyId = -1;
    if (Array.isArray(em.shackleSplitBoostVolleyIds)) em.shackleSplitBoostVolleyIds.length = 0;
    else em.shackleSplitBoostVolleyIds = [];
  }
  if (em.hasBulwarkSlam === true) {
    em.bulwarkCooldownTicks = 0;
    em.bulwarkAbsorbedAccum = 0;
    em.bulwarkRebuiltInTide = 0;
    em.bulwarkActiveVentTicks = 0;
    const minMax = sanitizeFinite(em.bulwarkMinMaxBarrier, 36, 1, 1_000_000);
    cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
    const tideStart = sanitizeFinite(em.bulwarkTideStartShield, 10, 0, 1_000_000);
    const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
    const retentionCap = getCrossTideBarrierRetentionCap(state);
    cm.ventBarrierHp = Math.min(
      cm.ventBarrierMax,
      Math.min(Math.max(curBar, round2(tideStart)), retentionCap),
    );
  }
  resetBatch2BCombatState(em, true);
  resetBatch3ACombatState(state, em, true, events);
  resetBatch3BCombatState(em, true);
  resetBatch4B1CombatState(state, em, true);
  resetBatch4B2CombatState(state, em, true, events);
  resetBatch4ACombatState(state, em, true);
}

export function onLeaveCombatExpansion(state: SimState): void {
  slagContagionFiredByState.delete(state);
  const deployables = getOrInitDeployables(state);
  let write = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.permanent) {
      d.actionCooldownTicks = 0;
      d.relayCooldownTicks = 0;
      deployables[write] = d;
      write += 1;
    }
  }
  deployables.length = write;
  if (Array.isArray(state.painShackles)) {
    state.painShackles.length = 0;
  }
  if (Array.isArray(state.vacuumLanes)) {
    state.vacuumLanes.length = 0;
  }
  if (Array.isArray(state.cinderlets)) {
    state.cinderlets.length = 0;
  }
  if (Array.isArray(state.filaments)) {
    state.filaments.length = 0;
  }

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  if (em.hasGearshiftSurge === true) {
    em.gearshiftSurgeActive = false;
    em.gearshiftSurgeOriginTier = -1;
    em.gearshiftSurgeStartedDownshift = false;
    em.gearshiftSurgeWindowTicks = 0;
    em.gearshiftSurgeExpireTicks = 0;
    em.gearshiftSurgeShotsUsed = 0;
    em.sameTierFiringTicks = 0;
    em.gearshiftHoldReleaseTicks = 0;
  }
  if (em.hasOverkillConcussion === true) {
    em.overkillTriggersThisTick = 0;
    if (Array.isArray(em.overkillVolleyIds)) em.overkillVolleyIds.length = 0;
    else em.overkillVolleyIds = [];
  }
  if (em.hasEmberDetonator === true) {
    em.emberHoldFireTicks = 0;
    em.globalEmberChargeCount = 0;
    if (Array.isArray(em.emberVolleyPlants)) em.emberVolleyPlants.length = 0;
    else em.emberVolleyPlants = [];
  }
  if (em.hasArcConductor === true) {
    em.lastArcDischargeTick = -1;
  }
  if (em.hasAegisDischarge === true) {
    em.aegisEmpoweredRemainingTicks = 0;
    em.aegisEmpoweredShotsLeft = 0;
  }
  if (em.hasShoulderAutocannon === true) {
    em.lastMainHitTick = -1;
    em.lastMainHitAsherId = 0;
  }
  if (em.hasArcPylon === true) {
    em.pylonGlobalRelayCooldownTicks = 0;
    em.pylonHeatAccumulator = 0;
  }
  if (em.hasQuenchDischarge === true) {
    em.quenchRecoveryTicks = 0;
  }
  if (em.hasScorchFuelAir === true) {
    em.fuelAirDetonationsThisTick = 0;
  }
  if (em.hasPainShackle === true) {
    em.lastShackleTargetId = 0;
    em.lastShackleHitTick = -1;
    em.lastShackleVolleyId = -1;
    if (Array.isArray(em.shackleSplitBoostVolleyIds)) em.shackleSplitBoostVolleyIds.length = 0;
  }
  if (em.hasBulwarkSlam === true) {
    em.bulwarkAbsorbedAccum = 0;
    em.bulwarkActiveVentTicks = 0;
  }
  resetBatch2BCombatState(em, false);
  resetBatch3ACombatState(state, em, false);
  resetBatch3BCombatState(em, false);
  resetBatch4B1CombatState(state, em, false);
  resetBatch4B2CombatState(state, em, false);
  resetBatch4ACombatState(state, em, false);
}

export function onEnterOverheatExpansion(state: SimState): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  if (em.hasGearshiftSurge === true) {
    em.gearshiftSurgeActive = false;
    em.gearshiftSurgeOriginTier = -1;
    em.gearshiftSurgeStartedDownshift = false;
    em.gearshiftSurgeWindowTicks = 0;
    em.gearshiftSurgeExpireTicks = 0;
    em.sameTierFiringTicks = 0;
    em.gearshiftHoldReleaseTicks = 0;
  }
  if (em.hasAegisDischarge === true) {
    em.aegisEmpoweredRemainingTicks = 0;
    em.aegisEmpoweredShotsLeft = 0;
  }
  if (em.hasBulwarkSlam === true) {
    em.bulwarkAbsorbedAccum = 0;
    em.bulwarkActiveVentTicks = 0;
  }
  // #24 窑压蓄爆膛: retain stacks across overheat and arm first post-overheat shot!
  if (em.hasFurnaceOverpressure === true) {
    em.furnaceHeatAccum = 0; em.furnaceIdleTicks = 0;
    if ((em.furnaceStacks ?? 0) > 0) em.furnaceOverpressureArmed = true;
  }
  if (em.hasSlagBleedCooler === true) {
    em.slagBleedCeaseTicks = 0; em.slagBleedActive = false; em.slagBleedHeatRatio = 0; em.slagBleedCurrentDps = 0;
  }
}

function findLiveAsherById(state: SimState, id: number): Asher | null {
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.id === id) {
      return a.hp > 0 ? a : null;
    }
  }
  return null;
}

export function pruneDeadPainShackles(state: SimState): void {
  const shackles = state.painShackles;
  if (!Array.isArray(shackles) || shackles.length === 0) {
    return;
  }
  let write = 0;
  for (let i = 0; i < shackles.length; i += 1) {
    const link = shackles[i]!;
    if (!Number.isFinite(link.remainingTicks) || link.remainingTicks <= 0) {
      continue;
    }
    const a = findLiveAsherById(state, link.aId);
    const b = findLiveAsherById(state, link.bId);
    if (a === null || b === null) {
      continue;
    }
    shackles[write] = link;
    write += 1;
  }
  shackles.length = write;
}

export function hasActivePainShackle(state: SimState): boolean {
  const shackles = state.painShackles;
  if (!Array.isArray(shackles) || shackles.length === 0) {
    return false;
  }
  for (let i = 0; i < shackles.length; i += 1) {
    const link = shackles[i]!;
    if (link.remainingTicks <= 0) {
      continue;
    }
    const a = findLiveAsherById(state, link.aId);
    if (a === null || !isAsherEngageable(a, state.tick)) {
      continue;
    }
    const b = findLiveAsherById(state, link.bId);
    if (b === null || !isAsherEngageable(b, state.tick)) {
      continue;
    }
    return true;
  }
  return false;
}

function decrementExpansionCooldownCounter(raw: number | undefined, maxTicks = 60 * TICK_RATE): number {
  if (raw === undefined || raw === 0 || Number.isNaN(raw) || raw <= 0) {
    return 0;
  }
  const clamped = raw === Number.POSITIVE_INFINITY || raw > maxTicks ? maxTicks : Math.trunc(raw);
  return Math.max(0, clamped - 1);
}

function decrementExpansionEffectTimer(raw: number | undefined, maxTicks = 60 * TICK_RATE): number {
  if (raw === undefined || !Number.isFinite(raw) || raw <= 0) {
    return 0;
  }
  const clamped = raw > maxTicks ? maxTicks : Math.trunc(raw);
  return Math.max(0, clamped - 1);
}

/**
 * Unconditionally ticks expansion cooldowns and asher debuff timers at start of tick.
 * Ensures #21 gearshiftCooldownTicks, #23 quenchCooldownTicks, and #50 bulwarkCooldownTicks
 * always count down, #35/#37 per-tick counters reset cleanly, #43 pain shackles decay/snap,
 * #56 global relay cooldown decays, and #36 expiring ember charges cleanly deduct from globalEmberChargeCount.
 */
export function stepExpansionTickTimers(state: SimState): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }

  if (em.hasOverkillConcussion === true && (em.overkillTriggersThisTick ?? 0) !== 0) {
    em.overkillTriggersThisTick = 0;
  }
  if (em.hasScorchFuelAir === true && (em.fuelAirDetonationsThisTick ?? 0) !== 0) {
    em.fuelAirDetonationsThisTick = 0;
  }
  if (em.hasGearshiftSurge === true && em.gearshiftCooldownTicks !== undefined && em.gearshiftCooldownTicks !== 0) {
    em.gearshiftCooldownTicks = decrementExpansionCooldownCounter(em.gearshiftCooldownTicks);
  }
  if (em.hasQuenchDischarge === true && em.quenchCooldownTicks !== undefined && em.quenchCooldownTicks !== 0) {
    em.quenchCooldownTicks = decrementExpansionCooldownCounter(em.quenchCooldownTicks);
  }
  if (em.hasQuenchDischarge === true && em.quenchRecoveryTicks !== undefined && em.quenchRecoveryTicks !== 0) {
    const wasActive = em.quenchRecoveryTicks > 0;
    const nextRecovery = decrementExpansionCooldownCounter(em.quenchRecoveryTicks);
    em.quenchRecoveryTicks = nextRecovery;
    if (
      wasActive &&
      nextRecovery === 0 &&
      !state.turret.overheated &&
      Number.isFinite(state.turret.fireCooldown) &&
      state.turret.fireCooldown > 0
    ) {
      const curTier = clampThrottleTier(state.turret.throttleTier);
      const baseTierMult = getThrottleTierSpec(curTier).fireRateMult;
      const prevMult = computeExpansionThrottleFireRateMult(state, curTier, baseTierMult, true);
      const nextMult = computeExpansionThrottleFireRateMult(state, curTier, baseTierMult, false);
      if (prevMult > 0 && nextMult > prevMult) {
        state.turret.fireCooldown = Math.max(
          0,
          state.turret.fireCooldown * clamp(prevMult / nextMult, 0.05, 1),
        );
      }
    }
  }
  if (em.hasBulwarkSlam === true && em.bulwarkCooldownTicks !== undefined && em.bulwarkCooldownTicks !== 0) {
    em.bulwarkCooldownTicks = decrementExpansionCooldownCounter(em.bulwarkCooldownTicks);
  }
  if (em.hasArcConductor === true && em.arcDischargeCooldownTicks !== undefined && em.arcDischargeCooldownTicks !== 0) {
    em.arcDischargeCooldownTicks = decrementExpansionCooldownCounter(em.arcDischargeCooldownTicks);
  }
  if (em.hasAegisDischarge === true && em.aegisDischargeCooldownTicks !== undefined && em.aegisDischargeCooldownTicks !== 0) {
    em.aegisDischargeCooldownTicks = decrementExpansionCooldownCounter(em.aegisDischargeCooldownTicks);
  }
  if (em.hasAegisDischarge === true && em.aegisForgeCooldownTicks !== undefined && em.aegisForgeCooldownTicks !== 0) {
    em.aegisForgeCooldownTicks = decrementExpansionCooldownCounter(em.aegisForgeCooldownTicks);
  }
  if (em.hasAegisDischarge === true && em.aegisEmpoweredRemainingTicks !== undefined && em.aegisEmpoweredRemainingTicks !== 0) {
    const nextEmpRem = decrementExpansionEffectTimer(em.aegisEmpoweredRemainingTicks);
    em.aegisEmpoweredRemainingTicks = nextEmpRem;
    if (nextEmpRem <= 0) {
      em.aegisEmpoweredShotsLeft = 0;
    }
  }
  if (em.hasArcPylon === true && em.pylonGlobalRelayCooldownTicks !== undefined && em.pylonGlobalRelayCooldownTicks !== 0) {
    em.pylonGlobalRelayCooldownTicks = decrementExpansionCooldownCounter(em.pylonGlobalRelayCooldownTicks);
  }
  if (em.hasResonanceCrater === true && em.resonanceCooldownTicks !== undefined && em.resonanceCooldownTicks !== 0) em.resonanceCooldownTicks = decrementExpansionCooldownCounter(em.resonanceCooldownTicks);
  if (em.hasCapacitorStrike === true && em.capacitorCooldownTicks !== undefined && em.capacitorCooldownTicks !== 0) em.capacitorCooldownTicks = decrementExpansionCooldownCounter(em.capacitorCooldownTicks);
  if (em.hasClusterCinderlets === true && em.cinderletCooldownTicks !== undefined && em.cinderletCooldownTicks !== 0) em.cinderletCooldownTicks = decrementExpansionCooldownCounter(em.cinderletCooldownTicks);
  if (em.hasTrenchBaffle === true && em.trenchSpikeCooldownTicks !== undefined && em.trenchSpikeCooldownTicks !== 0) em.trenchSpikeCooldownTicks = decrementExpansionCooldownCounter(em.trenchSpikeCooldownTicks);
  if (em.hasSlagContagion === true) {
    if ((em.slagContagionTriggersThisTick ?? 0) !== 0) em.slagContagionTriggersThisTick = 0;
    if (em.slagContagionCooldownTicksLeft !== undefined && em.slagContagionCooldownTicksLeft !== 0) {
      em.slagContagionCooldownTicksLeft = decrementExpansionCooldownCounter(em.slagContagionCooldownTicksLeft);
    }
  }
  if (em.hasShredResonance === true && em.shredResonanceCooldownTicks !== undefined && em.shredResonanceCooldownTicks !== 0) em.shredResonanceCooldownTicks = decrementExpansionCooldownCounter(em.shredResonanceCooldownTicks);
  if (em.hasStormPylonSurge === true && em.stormPylonCooldownTicks !== undefined && em.stormPylonCooldownTicks !== 0) {
    em.stormPylonCooldownTicks = decrementExpansionCooldownCounter(em.stormPylonCooldownTicks);
  }
  if (em.hasThermalSinkTower === true && em.thermalSinkCooldownTicks !== undefined && em.thermalSinkCooldownTicks !== 0) {
    em.thermalSinkCooldownTicks = decrementExpansionCooldownCounter(em.thermalSinkCooldownTicks);
  }

  if (
    em.hasEmergencyBulkhead === true &&
    em.bulkheadInvulnTicksLeft !== undefined &&
    !Number.isFinite(em.bulkheadInvulnTicksLeft)
  ) {
    em.bulkheadInvulnTicksLeft = 0;
  }
  if (
    em.hasKilnDraftBellows === true &&
    em.kilnDraftActiveTicks !== undefined &&
    !Number.isFinite(em.kilnDraftActiveTicks)
  ) {
    em.kilnDraftActiveTicks = 0;
    if ((em.kilnDraftCooldownTicks ?? 0) <= 0 || !Number.isFinite(em.kilnDraftCooldownTicks ?? 0)) {
      em.kilnDraftCooldownTicks = getSafeKilnDraftIntervalTicks(em);
    }
  }

  if (state.phase !== 'combat') {
    return;
  }

  if (em.hasEmergencyBulkhead === true && em.bulkheadInvulnTicksLeft !== undefined && em.bulkheadInvulnTicksLeft !== 0) {
    em.bulkheadInvulnTicksLeft = decrementExpansionEffectTimer(em.bulkheadInvulnTicksLeft);
  }

  if (em.hasResonanceCrater === true) {
    if ((em.resonancePendingVolleyId ?? 0) > 0) {
      const anchorR =
        sanitizeFinite(
          em.resonanceAnchorRadiusRoadUnits,
          RESONANCE_CFG.anchorRadiusRoadUnits,
          1,
          10_000,
        ) * ROAD_TO_WORLD_SCALE;
      if (
        !hasResonanceVolleyContinuePotential(
          state,
          undefined,
          em.resonancePendingVolleyId,
          em.resonanceAnchorX ?? 0,
          em.resonanceAnchorY ?? 0,
          anchorR,
        )
      ) {
        commitPendingResonanceAnchor(state, em);
      }
    }
    const rawAnchorStacks = em.resonanceAnchorStacks ?? 0;
    const rawAnchorExpire = em.resonanceAnchorExpireTick ?? -1;
    if (
      !Number.isFinite(rawAnchorStacks) ||
      !Number.isFinite(rawAnchorExpire) ||
      ((rawAnchorStacks !== 0 || rawAnchorExpire >= 0) && state.tick > rawAnchorExpire)
    ) {
      em.resonanceAnchorStacks = 0; em.resonanceAnchorExpireTick = -1;
    }
  }
  if (em.hasCapacitorStrike === true) {
    if (em.capacitorChargeCount !== undefined && em.capacitorChargeCount !== 0) {
      if (!Number.isFinite(em.capacitorChargeCount) || em.capacitorChargeCount <= 0) {
        em.capacitorChargeCount = 0;
        em.capacitorDecayTicks = 0;
        em.capacitorLastTargetId = 0;
      } else {
        const rawDecay = em.capacitorDecayTicks ?? 0;
        if (!Number.isFinite(rawDecay)) {
          em.capacitorDecayTicks = 0;
        } else {
          const curDecay = Math.min(Math.trunc(rawDecay), 60 * TICK_RATE);
          if (curDecay <= 0) {
            em.capacitorDecayTicks = CAPACITOR_DECAY_INITIAL_TICKS - 1;
          } else if (curDecay <= 1) {
            const nextCharge = Math.max(0, Math.min(100, Math.trunc(em.capacitorChargeCount)) - 1);
            em.capacitorChargeCount = nextCharge;
            em.capacitorDecayTicks = nextCharge > 0 ? CAPACITOR_DECAY_STEP_TICKS : 0;
            if (nextCharge === 0) em.capacitorLastTargetId = 0;
          } else {
            em.capacitorDecayTicks = curDecay - 1;
          }
        }
      }
    } else if (em.capacitorDecayTicks !== undefined && !Number.isFinite(em.capacitorDecayTicks)) {
      em.capacitorDecayTicks = 0;
    }
  }
  const vacuumLanes = state.vacuumLanes;
  if (Array.isArray(vacuumLanes) && vacuumLanes.length > 0) {
    let laneWrite = 0;
    for (let i = 0; i < vacuumLanes.length; i += 1) {
      const lane = vacuumLanes[i]!;
      lane.remainingTicks = decrementExpansionEffectTimer(lane.remainingTicks);
      if (lane.remainingTicks > 0) { vacuumLanes[laneWrite] = lane; laneWrite += 1; }
    }
    vacuumLanes.length = laneWrite;
  }

  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!(a.hp > 0)) {
      continue;
    }
    if (a.ruptureMarkTicksLeft !== undefined && a.ruptureMarkTicksLeft !== 0) {
      const nextRupture = decrementExpansionEffectTimer(a.ruptureMarkTicksLeft);
      a.ruptureMarkTicksLeft = nextRupture;
      if (nextRupture <= 0) {
        a.ruptureBonusRatio = 0;
      }
    }
    if (a.quenchSlowTicksLeft !== undefined && a.quenchSlowTicksLeft !== 0) {
      const nextQuenchSlow = decrementExpansionEffectTimer(a.quenchSlowTicksLeft);
      a.quenchSlowTicksLeft = nextQuenchSlow;
      if (nextQuenchSlow <= 0) {
        a.quenchSlowSpeedMult = 1;
      }
    }
    if (a.slagBleedSlowTicksLeft !== undefined && a.slagBleedSlowTicksLeft !== 0) {
      const nextSlagSlow = decrementExpansionEffectTimer(a.slagBleedSlowTicksLeft);
      a.slagBleedSlowTicksLeft = nextSlagSlow;
      if (nextSlagSlow <= 0) a.slagBleedSlowSpeedMult = 1;
    }
    if (a.barricadeSlowTicksLeft !== undefined && a.barricadeSlowTicksLeft !== 0) {
      const nextBarSlow = decrementExpansionEffectTimer(a.barricadeSlowTicksLeft);
      a.barricadeSlowTicksLeft = nextBarSlow;
      if (nextBarSlow <= 0) a.barricadeSlowSpeedMult = 1;
    }
    if (a.filamentSlowTicksLeft !== undefined && a.filamentSlowTicksLeft !== 0) {
      const nextFilSlow = decrementExpansionEffectTimer(a.filamentSlowTicksLeft);
      a.filamentSlowTicksLeft = nextFilSlow;
      if (nextFilSlow <= 0) a.filamentSlowSpeedMult = 1;
    }
    if (a.shredResonanceTicksLeft !== undefined && a.shredResonanceTicksLeft !== 0) {
      const nextShredDebuff = decrementExpansionEffectTimer(a.shredResonanceTicksLeft);
      a.shredResonanceTicksLeft = nextShredDebuff;
      if (nextShredDebuff <= 0) a.shredResonanceReduction = 0;
    }
    if (a.stunTicksLeft !== undefined && a.stunTicksLeft !== 0) {
      a.stunTicksLeft = decrementExpansionEffectTimer(a.stunTicksLeft);
    }
    if (a.arcAnchorTicksLeft !== undefined && a.arcAnchorTicksLeft !== 0) {
      a.arcAnchorTicksLeft = decrementExpansionEffectTimer(a.arcAnchorTicksLeft);
    }
    if (a.emberChargeCount !== undefined && a.emberChargeCount !== 0) {
      if (!Number.isFinite(a.emberChargeCount) || a.emberChargeCount <= 0) {
        a.emberChargeCount = 0;
        a.emberChargeTicksLeft = 0;
      } else {
        const nextTicks = decrementExpansionEffectTimer(a.emberChargeTicksLeft);
        a.emberChargeTicksLeft = nextTicks;
        if (nextTicks <= 0) {
          const expiredCharges = Math.max(0, Math.trunc(a.emberChargeCount));
          a.emberChargeCount = 0;
          if (expiredCharges > 0 && em.hasEmberDetonator === true) {
            em.globalEmberChargeCount = Math.max(
              0,
              Math.trunc(sanitizeFinite(em.globalEmberChargeCount, 0, 0, 10_000)) - expiredCharges,
            );
          }
        }
      }
    }
  }

  // #43 痛觉铁链: decrement remainingTicks & prune dead/missing/out-of-range (>225px) links
  const shackles = state.painShackles;
  if (Array.isArray(shackles) && shackles.length > 0) {
    const breakDistPx =
      sanitizeFinite(em.shackleBreakDistRoadUnits, 300, 1, 10_000) * ROAD_TO_WORLD_SCALE;
    const breakDistSq = breakDistPx * breakDistPx;
    let write = 0;
    for (let i = 0; i < shackles.length; i += 1) {
      const link = shackles[i]!;
      const nextRem = decrementExpansionEffectTimer(link.remainingTicks);
      link.remainingTicks = nextRem;
      if (nextRem <= 0) {
        continue;
      }
      if (link.cooldownTicksLeft !== undefined && link.cooldownTicksLeft !== 0) {
        link.cooldownTicksLeft = decrementExpansionCooldownCounter(link.cooldownTicksLeft);
      }
      const a = findLiveAsherById(state, link.aId);
      const b = findLiveAsherById(state, link.bId);
      if (a === null || b === null) {
        continue;
      }
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      if (dx * dx + dy * dy > breakDistSq + 1e-9) {
        continue;
      }
      shackles[write] = link;
      write += 1;
    }
    shackles.length = write;
  }
}

export function onThrottleChangeExpansion(
  state: SimState,
  prevTier: ThrottleTier,
  nextTier: ThrottleTier,
  events?: SimEvent[],
  callbacks?: ExpansionDamageCallbacks,
): boolean {
  const em = state.expansionMods;
  if (
    em === undefined ||
    nextTier === prevTier ||
    state.phase !== 'combat' ||
    state.turret.overheated
  ) {
    return false;
  }

  let gearshiftTriggered = false;
  // #21 换档脉涌: only a successful surge trigger resets stale-tier tax; shifting during cooldown cannot cheese it,
  // and flicking straight back to the origin tier with 0 shots fired strips offensive damage/crit while preserving 0.65x heat vent (7e5e8190 F2:
  // blocks 1-tick T1->T0->T1 offensive flick macros while keeping genuine multi-step T0->T1->T2 shifts & post-shot downshifts intact).
  if (em.hasGearshiftSurge === true) {
    if ((em.gearshiftCooldownTicks ?? 0) <= 0) {
      em.sameTierFiringTicks = 0;
      em.gearshiftHoldReleaseTicks = 0;
      em.gearshiftCooldownTicks = sanitizeInt(em.gearshiftTriggerCooldownTicks, 156, 0, 36_000);
      em.gearshiftSurgeActive = true;
      em.gearshiftSurgeOriginTier = prevTier;
      em.gearshiftSurgeStartedDownshift = nextTier < prevTier;
      em.gearshiftSurgeWindowTicks = sanitizeInt(em.gearshiftWindowDurationTicks, 48, 0, 36_000);
      em.gearshiftSurgeExpireTicks = GEARSHIFT_EXPIRE_TICKS;
      em.gearshiftSurgeShotsUsed = 0;
      gearshiftTriggered = true;
    } else if (
      em.gearshiftSurgeActive === true &&
      (em.gearshiftSurgeOriginTier ?? -1) >= 0 &&
      (em.gearshiftSurgeOriginTier ?? -1) <= 3 &&
      nextTier === em.gearshiftSurgeOriginTier &&
      ((em.gearshiftSurgeShotsUsed ?? 0) === 0 ||
        ((em.gearshiftSurgeShotsUsed ?? 0) <= 1 &&
          em.gearshiftSurgeStartedDownshift === true &&
          (em.gearshiftWindowDurationTicks ?? 48) - (em.gearshiftSurgeWindowTicks ?? 0) < 18))
    ) {
      // Sentinel 4 = flicked back to camped origin tier (0 shots fired in any direction, or downshift-initiated surge with <= 1 shot returning to origin within < 0.30s — closes both 1->0->1 and 2-step 1->0->2->1):
      // strip offensive damage (+12%) & crit (+14%) payoff while keeping defensive 0.65x heat discount intact for vent cycles.
      em.gearshiftSurgeOriginTier = 4;
      em.gearshiftSurgeStartedDownshift = false;
    }
  }

  // #24 窑压蓄爆膛: leaving Tier 3 while unarmed resets furnace pressure stacks
  if (em.hasFurnaceOverpressure === true && prevTier === 3 && nextTier !== 3 && em.furnaceOverpressureArmed !== true) {
    em.furnaceStacks = 0; em.furnaceHeatAccum = 0; em.furnaceIdleTicks = 0;
  }

  // #23 骤冷卸压弹: high heat (>=60%) active shift into Tier 0 from Tier >= 1 vents 10–22 heat by excess above 45% and fires 340u/24deg cryo cone
  if (
    em.hasQuenchDischarge === true &&
    nextTier === 0 &&
    prevTier >= 1 &&
    (em.quenchCooldownTicks ?? 0) <= 0 &&
    events !== undefined &&
    callbacks !== undefined
  ) {
    const turret = state.turret;
    const maxHeat = sanitizeFinite(
      turret.spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
    const heatRatio = maxHeat > 0 ? clamp(curHeat / maxHeat, 0, 1) : 0;
    const minHeatRatio = clamp(sanitizeFinite(em.quenchMinHeatRatio, QUENCH_CFG.minHeatRatio, 0, 1), 0, 1);

    if (heatRatio >= minHeatRatio - 1e-9) {
      const maxVent = sanitizeFinite(em.quenchMaxVentHeat, QUENCH_CFG.maxVentHeat, 0, 1_000_000);
      const minVent = clamp(sanitizeFinite(em.quenchMinVentHeat, QUENCH_CFG.minVentHeat, 0, maxVent), 0, maxVent);
      const rawVentedHeat = round4(
        Math.min(
          curHeat,
          Math.min(maxVent, Math.max(minVent, Math.max(0, curHeat - maxHeat * 0.45) * 0.72)),
        ),
      );
      const coldFloorHeat = resolveColdBoreHeatFloor(
        state.cardMods.coldBoreColdThreshold,
        maxHeat,
      );
      const cryoFloor = resolveCryoInversionHeatFloor(state);
      const minFloor = Math.max(coldFloorHeat, cryoFloor);
      const cappedForCold =
        coldFloorHeat > 0
          ? curHeat <= coldFloorHeat
            ? 0
            : Math.min(rawVentedHeat, Math.max(0, curHeat - coldFloorHeat))
          : rawVentedHeat;
      const expandedVentedHeat =
        cappedForCold > 0 ? clampExpansionHeatRefund(state, cappedForCold) : 0;
      const nextHeat =
        expandedVentedHeat > 0
          ? minFloor > 0
            ? Math.min(curHeat, Math.max(minFloor, round4(curHeat - expandedVentedHeat)))
            : Math.max(0, round4(curHeat - expandedVentedHeat))
          : curHeat;
      const ventedHeat =
        minFloor > 0 ? round4(Math.max(0, curHeat - nextHeat)) : expandedVentedHeat;
      // [R93-1 & R94-1] When #22 Redline Governor, #26 Cryo Inversion, or #07 cold-bore floor
      // locks cooling to 0, skip triggering #23 completely so it never consumes 4.8s CD,
      // applies 0.7s recovery tax, disarms #16 ventBarrierArmed, or fires a zero-vent weak cone.
      if (rawVentedHeat > 0 && ventedHeat <= 0) {
        return gearshiftTriggered;
      }
      const defaultQuenchCd = Math.max(1, Math.round(QUENCH_CFG.cooldownSec * TICK_RATE));
      const defaultQuenchRec = Math.max(1, Math.round(QUENCH_CFG.recoveryDurationSec * TICK_RATE));
      em.quenchCooldownTicks = Math.max(
        1,
        Math.trunc(
          sanitizeFinite(
            (em.quenchCooldownResetTicks ?? 0) > 0 ? em.quenchCooldownResetTicks : defaultQuenchCd,
            defaultQuenchCd,
            1,
            120 * TICK_RATE,
          ),
        ),
      );
      em.quenchRecoveryTicks = Math.max(
        1,
        Math.trunc(
          sanitizeFinite(
            em.quenchRecoveryDurationTicks > 0 ? em.quenchRecoveryDurationTicks : defaultQuenchRec,
            defaultQuenchRec,
            1,
            60 * TICK_RATE,
          ),
        ),
      );
      // Disarm #16 passive vent barrier so instant quench dump cannot complete passive +62 shield loop
      state.cardMods.ventBarrierArmed = false;
      if (ventedHeat > 0) {
        turret.heat = nextHeat;
      }

      const rangePx =
        sanitizeFinite(em.quenchRangeRoadUnits, QUENCH_CFG.rangeRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
      const halfAngleDeg = clamp(
        sanitizeFinite(em.quenchConeHalfAngleDeg, QUENCH_CFG.coneHalfAngleDeg, 1, 180),
        1,
        180,
      );
      const halfAngleRad = (halfAngleDeg * Math.PI) / 180;
      const coneAngle = safeAngle(turret.aimAngle, DEFAULT_AIM_ANGLE);
      const turretX = Number.isFinite(turret.x) ? turret.x : TURRET_X;
      const turretY = Number.isFinite(turret.y) ? turret.y : TURRET_Y;
      const coneUx = Math.cos(coneAngle);
      const coneUy = Math.sin(coneAngle);
      const baseDmg = sanitizeFinite(em.quenchBaseDamage, QUENCH_CFG.baseDamage, 0, 1_000_000);
      const dmgPerVented = sanitizeFinite(em.quenchDamagePerVentedHeat, QUENCH_CFG.damagePerVentedHeat, 0, 100);
      const rawConeDamage = baseDmg + ventedHeat * dmgPerVented;
      const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
      const coneDamage = tuningMult === 1 ? rawConeDamage : rawConeDamage * tuningMult;
      const armorShred = clamp(sanitizeFinite(em.quenchArmorShred, QUENCH_CFG.armorShred, 0, 1), 0, 1);
      const slowMult = clamp(
        sanitizeFinite(em.quenchSlowSpeedMult, QUENCH_CFG.slowSpeedMultiplier, 0.05, 1),
        0.05,
        1,
      );
      const defaultQuenchSlow = Math.max(1, Math.round(QUENCH_CFG.slowDurationSec * TICK_RATE));
      const slowTicks = Math.max(
        1,
        Math.trunc(
          sanitizeFinite(
            (em.quenchSlowDurationTicks ?? 0) > 0 ? em.quenchSlowDurationTicks : defaultQuenchSlow,
            defaultQuenchSlow,
            1,
            120 * TICK_RATE,
          ),
        ),
      );

      clearScratchArray(quenchTargetsScratch);
      const sideKillsBeforeQuench = expansionSideKillSeq;
      let anyKilled = false;
      let hitCount = 0;
      try {
        const ashers = state.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (!isAsherEngageable(a, state.tick)) {
            continue;
          }
          const dx = a.x - turretX;
          const dy = a.y - turretY;
          const distSq = dx * dx + dy * dy;
          const reach = rangePx + a.radius;
          if (!(distSq <= reach * reach)) {
            continue;
          }
          const dist = Math.sqrt(distSq);
          if (dist > a.radius + 1e-9) {
            const cosDelta = clamp((dx * coneUx + dy * coneUy) / dist, -1, 1);
            const deltaAngle = Math.acos(cosDelta);
            const angRadius = Math.asin(clamp(a.radius / dist, 0, 1));
            if (!(deltaAngle <= halfAngleRad + angRadius + 1e-9)) {
              continue;
            }
          } else if (!Number.isFinite(dist)) {
            continue;
          }
          quenchTargetsScratch.push(a);
        }
        if (quenchTargetsScratch.length > 1) {
          quenchTargetsScratch.sort(compareAshersById);
        }

        for (let i = 0; i < quenchTargetsScratch.length; i += 1) {
          const target = quenchTargetsScratch[i]!;
          if (!isAsherEngageable(target, state.tick)) {
            continue;
          }
          const dx = target.x - turretX;
          const dy = target.y - turretY;
          const hitAngle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : coneAngle;
          invokeExpansionApplyDamage(
            callbacks,
            state,
            target,
            coneDamage,
            armorShred,
            target.x,
            target.y,
            hitAngle,
            'quench_cone',
            events,
            2,
          );
          hitCount += 1;
          if (target.hp <= 0) {
            anyKilled = true;
            callbacks.markAsherKilled?.();
            if (
              em.hasSlagContagion === true &&
              state.phase === 'combat' &&
              !hasSlagContagionFiredForAsherExpansion(state, target.id)
            ) {
              target.quenchSlowTicksLeft = Math.max(
                sanitizeInt(target.quenchSlowTicksLeft, 0, 0, 36_000),
                slowTicks,
              );
              target.quenchSlowSpeedMult = slowMult;
              handleSlagContagionOnKill(state, target, 0, 0, 0, events, callbacks);
            }
          } else {
            target.quenchSlowTicksLeft = Math.max(
              sanitizeInt(target.quenchSlowTicksLeft, 0, 0, 36_000),
              slowTicks,
            );
            target.quenchSlowSpeedMult = slowMult;
          }
          callbacks.syncGridAdditions?.();
        }
      } finally {
        clearScratchArray(quenchTargetsScratch);
      }

      if (anyKilled || expansionSideKillSeq !== sideKillsBeforeQuench) {
        compactDeadAshersInPlace(state);
        pruneDeadPainShackles(state);
      }

      events.push({
        type: 'quench_cone',
        tick: state.tick,
        x: turretX,
        y: turretY,
        angle: coneAngle,
        rangePx,
        halfAngleRad,
        ventedHeat,
        hitCount,
      });
    }
  }

  return gearshiftTriggered;
}

export function shouldTriggerOverheatExpansion(
  state: SimState,
  maxHeat: number,
): boolean {
  if (!(maxHeat > 0)) {
    return false;
  }
  const em = state.expansionMods;
  if (em !== undefined && em.hasRedlineGovernor === true) {
    const forcedRatio = clamp(
      sanitizeFinite(em.redlineGovForcedOverheatRatio, 0.9, 0.1, 1),
      0.1,
      1,
    );
    return state.turret.heat >= maxHeat * forcedRatio - 1e-9;
  }
  return state.turret.heat >= maxHeat;
}

/**
 * Returns true when #22 chassis-redline-governor is actively locking cooling inside its Redline
 * band (`heatRatio >= redlineMinRatio - 1e-9`), matching `engine.ts` (`applyMutualFragilityKillHeatRefund`).
 */
export function isRedlineGovernorCoolingLocked(state: SimState, preHeat?: number): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasRedlineGovernor !== true) {
    return false;
  }
  const turret = state.turret;
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  if (!(maxHeat > 0)) {
    return false;
  }
  const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  const checkHeat =
    preHeat !== undefined && Number.isFinite(preHeat)
      ? Math.max(curHeat, preHeat)
      : curHeat;
  const heatRatio = clamp(checkHeat / maxHeat, 0, 1);
  const redlineMinRatio = clamp(
    sanitizeFinite(turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
    0,
    1,
  );
  return heatRatio >= redlineMinRatio - 1e-9;
}

/**
 * Returns true when #26 chassis-cryo-inversion-core blocks a heat refund:
 * either turret heat (or preHeat) is already inside/below Cryo Redline (`<= redlineMaxRatio`),
 * or subtracting `refundAmount` would pull heat from above Cryo Redline back down into it.
 * Matches `engine.ts` (`applyMutualFragilityKillHeatRefund` [R85-4]).
 */
export function isCryoInversionCoolingBlocked(
  state: SimState,
  refundAmount: number,
  preHeat?: number,
): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasCryoInversion !== true) {
    return false;
  }
  const turret = state.turret;
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  if (!(maxHeat > 0)) {
    return false;
  }
  const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  const checkHeat =
    preHeat !== undefined && Number.isFinite(preHeat)
      ? Math.min(curHeat, Math.max(0, preHeat))
      : curHeat;
  const heatRatio = clamp(checkHeat / maxHeat, 0, 1);
  const cryoMinRatio = clamp(sanitizeFinite(turret.redlineMinRatio, 0.1, 0, 1), 0, 1);
  const cryoMaxRatio = clamp(
    sanitizeFinite(turret.redlineMaxRatio, 0.35, cryoMinRatio, 1),
    cryoMinRatio,
    1,
  );
  if (heatRatio <= cryoMaxRatio + 1e-9) {
    return true;
  }
  const cryoHeatFloor = maxHeat * cryoMaxRatio;
  const safeRefund = sanitizeFinite(refundAmount, 0, 0, 1_000_000);
  if (cryoHeatFloor > 0 && safeRefund > 0) {
    const postHeat = curHeat - safeRefund;
    if (postHeat <= cryoHeatFloor + 1e-9 || round4(postHeat) <= cryoHeatFloor + 1e-9) {
      return true;
    }
  }
  return false;
}

/**
 * Computes the exclusive heat floor strictly above #26 Cryo Inversion's low-heat Redline
 * (`redlineMaxRatio`, default 35%), preserved across `round4` so cooling refunds from above
 * smoothly clamp just outside Cryo Redline instead of dropping to 0 or crossing into it.
 * Returns `0` when #26 is inactive.
 */
export function resolveCryoInversionHeatFloor(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasCryoInversion !== true) {
    return 0;
  }
  const turret = state.turret;
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  if (!(maxHeat > 0)) {
    return 0;
  }
  const cryoMinRatio = clamp(sanitizeFinite(turret.redlineMinRatio, 0.1, 0, 1), 0, 1);
  const cryoMaxRatio = clamp(
    sanitizeFinite(turret.redlineMaxRatio, 0.35, cryoMinRatio, 1),
    cryoMinRatio,
    1,
  );
  const rawFloor = maxHeat * cryoMaxRatio;
  if (!(rawFloor > 0)) {
    return 0;
  }
  const eps = Math.max(1e-4, maxHeat * 2e-6);
  const floorHeat = rawFloor + eps;
  return floorHeat > maxHeat ? maxHeat : floorHeat;
}

/**
 * Computes the allowed heat refund after enforcing both #22 Redline Governor cooling lock
 * (checked against `Math.max(curHeat, effectiveHeat, redlinePreHeat)`) and #26 Cryo Inversion
 * smooth floor clamping against `effectiveHeat` (so same-tick deferred flares with
 * `effectiveHeat = curHeat + netHeat` are evaluated at actual post-flare heat rather than
 * discarding `netHeat`, and `(35%, 41%]` smoothly clamps to `35% + eps` instead of returning 0).
 */
export function clampExpansionHeatRefund(
  state: SimState,
  refundAmount: number,
  effectiveHeat?: number,
  redlinePreHeat?: number,
): number {
  const safeRefund = sanitizeFinite(refundAmount, 0, 0, 1_000_000);
  if (!(safeRefund > 0)) {
    return 0;
  }
  const curHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
  const baseHeat =
    effectiveHeat !== undefined && Number.isFinite(effectiveHeat)
      ? Math.max(0, effectiveHeat)
      : curHeat;
  const lockCheckHeat =
    redlinePreHeat !== undefined && Number.isFinite(redlinePreHeat)
      ? Math.max(baseHeat, redlinePreHeat)
      : baseHeat;
  if (isRedlineGovernorCoolingLocked(state, lockCheckHeat)) {
    return 0;
  }
  const cryoFloor = resolveCryoInversionHeatFloor(state);
  if (cryoFloor > 0) {
    if (baseHeat <= cryoFloor) {
      return 0;
    }
    const maxVentable = Math.max(0, baseHeat - cryoFloor);
    return Math.min(safeRefund, maxVentable);
  }
  return safeRefund;
}

/**
 * Unified expansion cooling-refund guard covering both #22 Redline Governor cooling lock
 * and #26 Cryo Inversion Redline cooling block/floor.
 */
export function isExpansionCoolingRefundBlocked(
  state: SimState,
  refundAmount: number,
  preHeat?: number,
): boolean {
  return (
    isRedlineGovernorCoolingLocked(state, preHeat) ||
    isCryoInversionCoolingBlocked(state, refundAmount, preHeat)
  );
}

/**
 * Computes expansion passive cooling multiplier: while #22 红线稳压阀 is inside its live
 * Redline band [redlineMinRatio, forcedOverheatRatio), regulates passive cooling back to base
 * coolRate by neutralizing tuningCoolRateBonus (1 / (1 + tuningCoolRateBonus)).
 * This prevents infinite Tier-1 Redline sustain with 3x/5x cooling-fins on tidereel while keeping
 * redlineHeatMultiplier = 0.88, 0x-tuning bot parity, and full cooling-fins value below Redline.
 * Pure baseline runs return 1.
 */
function resolveSlagBleedDelayTicks(em: ExpansionCardModifiers): number {
  const defaultTicks = Math.max(1, Math.round(SLAG_BLEED_CFG.ceaseFireDelaySec * TICK_RATE));
  return Math.max(
    1,
    Math.trunc(sanitizeFinite(em.slagBleedDelayTicks, defaultTicks, 1, 30 * TICK_RATE)),
  );
}

function resolveSlagBleedCoolMult(
  state: SimState,
  em: ExpansionCardModifiers,
  forContinuousFire: boolean,
): number {
  if (state.phase === 'combat' && em.hasSlagBleedCooler === true) {
    const delayTicks = resolveSlagBleedDelayTicks(em);
    if (forContinuousFire || sanitizeFinite(em.slagBleedCeaseTicks, 0, 0, 60_000) < delayTicks) {
      return clamp(
        sanitizeFinite(em.slagBleedFiringCoolMult, SLAG_BLEED_CFG.firingCoolMultiplier, 0, 10),
        0,
        10,
      );
    }
    if (em.slagBleedActive === true || sanitizeFinite(state.turret.heat, 0, 0, 1_000_000) > 0) {
      return clamp(
        sanitizeFinite(em.slagBleedVentingCoolMult, SLAG_BLEED_CFG.ventingCoolMultiplier, 0, 10),
        0,
        10,
      );
    }
  }
  return 1;
}

function resolveBulkheadCoolMult(em: ExpansionCardModifiers): number {
  return em.hasEmergencyBulkhead === true && em.bulkheadCoolPenaltyActive === true
    ? clamp(
        sanitizeFinite(em.bulkheadPostTriggerCoolMult, BULKHEAD_CFG.postTriggerCoolMultiplier, 0.05, 10),
        0.05,
        10,
      )
    : 1;
}

/**
 * Computes the penalty-only (<= 1) expansion passive cooling multiplier from #25 firing slow-cool
 * and #53 post-trigger bulkhead slow-cool, explicitly excluding >1x boosts such as #51 slagPlateCoolMult
 * and #25 venting acceleration. Used to scale #58 thermalSinkFlatCool without boost leaks.
 */
export function computeExpansionPassiveCoolPenaltyMult(
  state: SimState,
  forContinuousFire = false,
): number {
  const em = state.expansionMods;
  if (em === undefined || state.turret.overheated) {
    return 1;
  }
  const slagBleedMult = resolveSlagBleedCoolMult(state, em, forContinuousFire);
  const bulkheadMult = resolveBulkheadCoolMult(em);
  return Math.min(1, slagBleedMult) * Math.min(1, bulkheadMult);
}

export function computeExpansionPassiveCoolMult(state: SimState, forContinuousFire = false): number {
  const em = state.expansionMods;
  if (em === undefined || state.turret.overheated) {
    return 1;
  }
  const slagBleedMult = resolveSlagBleedCoolMult(state, em, forContinuousFire);
  const bulkheadMult = resolveBulkheadCoolMult(em);
  const maxHeat = sanitizeFinite(
    state.turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const heatRatio =
    maxHeat > 0 ? clamp(sanitizeFinite(state.turret.heat, 0, 0, maxHeat) / maxHeat, 0, 1) : 0;
  let inCryoRedline = false;
  if (em.hasCryoInversion === true && maxHeat > 0) {
    const cryoMin = clamp(
      sanitizeFinite(state.turret.redlineMinRatio, CRYO_CFG.lowRedlineMinRatio, 0, 1),
      0,
      1,
    );
    const cryoMax = clamp(
      sanitizeFinite(state.turret.redlineMaxRatio, CRYO_CFG.lowRedlineMaxRatio, cryoMin, 1),
      cryoMin,
      1,
    );
    inCryoRedline = heatRatio >= cryoMin - 1e-9 && heatRatio <= cryoMax + 1e-9;
  }
  const slagPlateCoolMult =
    em.hasSlagPlateConverter === true &&
    !inCryoRedline &&
    sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, 1_000_000_000) > 0
      ? clamp(sanitizeFinite(em.slagPlateShieldCoolMult, SLAG_PLATE_CFG.shieldedCoolMultiplier, 0.1, 5), 0.1, 5)
      : 1;
  const baseMult = slagBleedMult * bulkheadMult * slagPlateCoolMult;
  if (em.hasRedlineGovernor !== true) {
    return baseMult;
  }
  const tuningCoolBonus = sanitizeFinite(state.cardMods.tuningCoolRateBonus, 0, 0, 100);
  if (!(tuningCoolBonus > 0) && !(baseMult > 1)) {
    return baseMult;
  }
  if (!(maxHeat > 0)) {
    return baseMult;
  }
  const redlineMinRatio = clamp(
    sanitizeFinite(state.turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
    0,
    1,
  );
  const forcedRatio = clamp(
    sanitizeFinite(em.redlineGovForcedOverheatRatio, 0.9, 0.1, 1),
    0.1,
    1,
  );
  if (heatRatio >= redlineMinRatio - 1e-9 && heatRatio < forcedRatio - 1e-9) {
    // #22 locks passive cooling strictly to base coolRate inside Redline (neutralizing tuning cooling AND >1x cooling boosts such as #51)
    return (1 / (1 + tuningCoolBonus)) * Math.min(1, baseMult);
  }
  return baseMult;
}

/**
 * Returns true when #07 cold_bore_burst is actively empowering a shot at `heatRatio`
 * (not overheated, `heatRatio * 100 <= coldThreshold + 1e-6`, and at least one positive
 * cold-bore multiplier/shred effect is present). Shared SSOT across #21 shot/upshift heat
 * flooring and #44 non-projectile fallback crit conversion.
 */
function isColdBoreActiveAtHeatRatio(state: SimState, heatRatio: number): boolean {
  const cm = state.cardMods;
  if (state.turret.overheated) {
    return false;
  }
  const coldThreshold = sanitizeFinite(cm.coldBoreColdThreshold, 0, 0, 100);
  if (!(coldThreshold > 0)) {
    return false;
  }
  const shotHeatPct = clamp(heatRatio, 0, 1) * 100;
  if (shotHeatPct > coldThreshold + 1e-6) {
    return false;
  }
  const coldDmg = sanitizeFinite(cm.coldBoreColdDamageMult, 1, 0, 100);
  const coldShield =
    cm.coldBoreColdShieldDamageMult !== undefined
      ? sanitizeFinite(cm.coldBoreColdShieldDamageMult, 1, 1, 1.6)
      : 1;
  const coldShred = clamp(sanitizeFinite(cm.coldBoreColdArmorShredBonus, 0, 0, 1), 0, 1);
  const coldPierce = Math.max(0, Math.trunc(sanitizeFinite(cm.coldBorePierceBonus ?? 0, 0, 0, 10)));
  return coldDmg > 1 || coldShield > 1 || coldShred > 0 || coldPierce > 0;
}

/**
 * Computes the combined #21 x #22 heat multiplier (clamped >= EXPANSION_HEAT_MULT_FLOOR)
 * for mid-cooldown throttle upshift heatUpgradeDelta.
 * Pure baseline runs (state.expansionMods === undefined) return 1.
 */
export function computeExpansionUpshiftHeatMult(
  state: SimState,
  gearshiftSurgeTriggered: boolean,
): number {
  const em = state.expansionMods;
  if (em === undefined) {
    return 1;
  }

  let mult = 1;
  let reduced = false;
  const maxHeat = sanitizeFinite(
    state.turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const heatRatio =
    maxHeat > 0 ? clamp(sanitizeFinite(state.turret.heat, 0, 0, maxHeat) / maxHeat, 0, 1) : 0;

  if (
    em.hasGearshiftSurge === true &&
    (gearshiftSurgeTriggered || em.gearshiftSurgeActive === true)
  ) {
    const rawGearshiftHeatMult = sanitizeFinite(em.gearshiftSurgeHeatMult, 0.65, 0.05, 10);
    // [R93-2] Enforce >= MIN_COLD_BORE_GEARSHIFT_HEAT_MULT on mid-cooldown upshift delta inside #07 cold-bore
    const effGearshiftHeatMult = isColdBoreActiveAtHeatRatio(state, heatRatio)
      ? Math.max(rawGearshiftHeatMult, MIN_COLD_BORE_GEARSHIFT_HEAT_MULT)
      : rawGearshiftHeatMult;
    mult *= effGearshiftHeatMult;
    reduced = true;
  }

  if (em.hasRedlineGovernor === true && !state.turret.overheated) {
    if (maxHeat > 0) {
      const redlineMinRatio = clamp(
        sanitizeFinite(state.turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
        0,
        1,
      );
      const forcedRatio = clamp(
        sanitizeFinite(em.redlineGovForcedOverheatRatio, 0.9, 0.1, 1),
        0.1,
        1,
      );
      if (heatRatio >= redlineMinRatio - 1e-9 && heatRatio < forcedRatio - 1e-9) {
        mult *= sanitizeFinite(em.redlineGovHeatMult, 0.88, 0, 10);
        reduced = true;
      }
    }
  }

  if (reduced && mult < EXPANSION_HEAT_MULT_FLOOR) {
    return EXPANSION_HEAT_MULT_FLOOR;
  }
  return mult;
}

export function computeExpansionShotMods(
  state: SimState,
  heatRatioBeforeShot: number,
  redlineMinRatio: number,
  projectileCount: number,
  snareKnockbackMult: number,
  out: ExpansionShotMods,
  events: SimEvent[],
): void {
  out.directDamageMult = 1;
  out.burnDpsMult = 1;
  out.bonusCritChance = 0;
  out.heatMult = 1;
  out.extraArmorShred = 0;
  out.extraPierce = 0;
  out.mortarBlastMult = 1;
  out.extraKnockbackPerProj = 0;
  out.isShieldEmpowered = false;
  out.shieldEmpowerDamageMult = 1;
  out.shieldEmpowerArmorShredBonus = 0;
  out.gearshiftSurgeDamageMult = 1;
  out.gearshiftSurgeHeatMult = 1;
  out.gearshiftSurgeBonusCrit = 0;
  out.isAegisForgeShot = false;
  out.wallBouncesLeft = 0;
  out.suppressRedlineDamageBonus = false;
  out.extraSpreadRad = 0;
  out.furnaceBlastStacks = 0;
  out.furnaceBlastShotSeq = 0;
  out.furnaceOutboundMult = 1;

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const cm = state.cardMods;
  const safeHeatRatio = sanitizeFinite(heatRatioBeforeShot, 0, 0, 1);
  const safeRedlineMin = sanitizeFinite(redlineMinRatio, REDLINE_MIN_RATIO, 0, 1);

  // #33 末穿断头刃: main-gun projectiles spawn with initialPierceDelta (-1), clamped >= 0 at spawn
  if (em.hasTerminalExecution === true) {
    out.extraPierce += Math.trunc(em.terminalInitialPierceDelta ?? TERMINAL_CFG.initialPierceDelta);
  }

  // #24 窑压蓄爆膛: Tier 3 & armed shot lose native redline +45% dmg; Tier 3 adds +3deg total spread (half-angle, armed shot exempt); armed shot consumes stacks (ridgebreaker/ashlance)
  if (em.hasFurnaceOverpressure === true) {
    const isFurnaceArmedShot = em.furnaceOverpressureArmed === true && (em.furnaceStacks ?? 0) > 0;
    const spreadDeg = sanitizeFinite(em.furnaceTier3SpreadAddDeg, FURNACE_CFG.tier3SpreadAddDeg, 0, 90);
    if (state.turret.throttleTier === 3 || isFurnaceArmedShot) {
      out.suppressRedlineDamageBonus = true;
    }
    if (state.turret.throttleTier === 3 && !isFurnaceArmedShot) {
      out.extraSpreadRad += (spreadDeg * Math.PI) / 180 / 2;
    }
    if (isFurnaceArmedShot) {
      const maxStacks = Math.max(1, Math.trunc(sanitizeFinite(em.furnaceMaxStacks, FURNACE_CFG.maxStacks, 1, 20)));
      const directPerStack = sanitizeFinite(em.furnaceDirectDamageBonusPerStack, FURNACE_CFG.directDamageBonusPerStack, 0, 10);
      const consumed = Math.min(maxStacks, Math.max(0, Math.trunc(em.furnaceStacks)));
      const armedMult = 1 + consumed * directPerStack;
      out.directDamageMult *= armedMult;
      out.furnaceOutboundMult = armedMult;
      out.furnaceBlastStacks = consumed;
      out.furnaceBlastShotSeq = state.turret.shotsFired + 1;
      em.furnaceStacks = 0; em.furnaceHeatAccum = 0; em.furnaceIdleTicks = 0; em.furnaceOverpressureArmed = false;
    }
  }

  // #21 换档脉涌: positive 0.65x heat & +12% surge direct/return/mortar-main damage / +14% crit (never forces redline; stripped if sentinel 4)
  if (em.hasGearshiftSurge === true) {
    const minShots = sanitizeInt(em.gearshiftMinShots, 1, 1, 50);
    const maxShots = sanitizeInt(em.gearshiftMaxShots, 4, 1, 100);
    const shotsUsed = sanitizeInt(em.gearshiftSurgeShotsUsed, 0, 0, 10_000);
    const spanTicks = sanitizeInt(em.gearshiftSurgeWindowTicks, 0, 0, 36_000);
    const expireTicks = sanitizeInt(em.gearshiftSurgeExpireTicks, 0, 0, 36_000);
    const surgeApplies =
      em.gearshiftSurgeActive === true &&
      expireTicks > 0 &&
      shotsUsed < maxShots &&
      (spanTicks > 0 || shotsUsed < minShots);

    if (surgeApplies) {
      const coldBoreActiveNow = isColdBoreActiveAtHeatRatio(state, heatRatioBeforeShot);
      const rawGearshiftHeatMult = sanitizeFinite(em.gearshiftSurgeHeatMult, 0.65, 0.05, 10);
      // [R93-2] Inside #07 cold-bore band, raise #21 surge heat floor to >= 0.85 BEFORE
      // EXPANSION_HEAT_MULT_FLOOR clamping and suppress #21 bonus crit to 0.
      const gearshiftHeatMult = coldBoreActiveNow
        ? Math.max(rawGearshiftHeatMult, MIN_COLD_BORE_GEARSHIFT_HEAT_MULT)
        : rawGearshiftHeatMult;
      out.heatMult *= gearshiftHeatMult;
      out.gearshiftSurgeHeatMult = gearshiftHeatMult;
      if (em.gearshiftSurgeOriginTier !== 4) {
        const gearshiftDmgMult = sanitizeFinite(em.gearshiftSurgeDamageMult, 1.12, 0.1, 10);
        out.gearshiftSurgeDamageMult = gearshiftDmgMult;
        out.directDamageMult *= gearshiftDmgMult;
        const gearshiftCrit = coldBoreActiveNow
          ? 0
          : sanitizeFinite(em.gearshiftBonusCritChance, 0.14, 0, 1);
        out.gearshiftSurgeBonusCrit = gearshiftCrit;
        out.bonusCritChance += gearshiftCrit;
      }
      const nextUsed = shotsUsed + 1;
      em.gearshiftSurgeShotsUsed = nextUsed;
      em.gearshiftSurgeExpireTicks = GEARSHIFT_EXPIRE_TICKS;
      if (nextUsed >= maxShots || (spanTicks <= 0 && nextUsed >= minShots)) {
        em.gearshiftSurgeActive = false;
        em.gearshiftSurgeOriginTier = -1;
        em.gearshiftSurgeStartedDownshift = false;
      }
    } else if (
      sanitizeInt(em.sameTierFiringTicks, 0, 0, 1_000_000) >=
      sanitizeInt(em.gearshiftStaleThresholdTicks, 132, 1, 36_000)
    ) {
      out.heatMult *= sanitizeFinite(em.gearshiftStaleHeatMult, 1.3, 1, 10);
    }
  }

  // #26 逆温淬冷芯: inside Cryo Redline [10%, 35%] while not overheated, superconducting barrel grants +12% armor shred (paired with +10% fire rate)
  if (em.hasCryoInversion === true && !state.turret.overheated) {
    const cryoMaxRatio = clamp(
      sanitizeFinite(state.turret.redlineMaxRatio, CRYO_CFG.lowRedlineMaxRatio, redlineMinRatio, 1),
      redlineMinRatio,
      1,
    );
    if (heatRatioBeforeShot >= redlineMinRatio - 1e-9 && heatRatioBeforeShot <= cryoMaxRatio + 1e-9) {
      out.extraArmorShred += clamp(
        sanitizeFinite(em.cryoRedlineArmorShredBonus, CRYO_CFG.cryoRedlineArmorShredBonus, 0, 1),
        0,
        1,
      );
    }
  }

  // #22 红线稳压阀 (strictly evaluates REAL heatRatioBeforeShot)
  if (em.hasRedlineGovernor === true) {
    const forcedRatio = clamp(
      sanitizeFinite(em.redlineGovForcedOverheatRatio, 0.9, 0.1, 1),
      0.1,
      1,
    );
    if (safeHeatRatio < safeRedlineMin - 1e-9) {
      const subMult = sanitizeFinite(em.redlineGovSubRedlineDamageMult, 0.7, 0.05, 10);
      out.directDamageMult *= subMult;
      out.burnDpsMult *= subMult;
    } else if (
      !state.turret.overheated &&
      safeHeatRatio >= safeRedlineMin - 1e-9 &&
      safeHeatRatio < forcedRatio - 1e-9
    ) {
      out.heatMult *= sanitizeFinite(em.redlineGovHeatMult, 0.88, 0, 10);
      out.extraArmorShred += clamp(
        sanitizeFinite(em.redlineGovArmorShredBonus, 0.04, 0, 1),
        0,
        1,
      );
      if (
        state.turret.spec.delivery !== 'rapid_stream' ||
        (Math.trunc(state.turret.shotsFired) & 1) === 0
      ) {
        out.extraPierce += sanitizeInt(em.redlineGovPierceBonus, 1, 0, 50);
      }
      out.mortarBlastMult *= sanitizeFinite(
        em.redlineGovMortarBlastMult,
        1.15,
        0.1,
        10,
      );
    }
  }

  // Clamp combined #21 x #22 heat reduction floor >= 0.65 before heat surcharges (#43)
  if (out.heatMult < EXPANSION_HEAT_MULT_FLOOR) {
    out.heatMult = EXPANSION_HEAT_MULT_FLOOR;
  }

  // #29 护栏折轨
  const maxWallBounces = sanitizeInt(em.guardrailMaxWallBounces, 0, 0, 100);
  if (maxWallBounces > 0) {
    out.wallBouncesLeft = maxWallBounces;
  }

  // Direct-damage-only tradeoffs (#35, #36, #42, #56, #50 — burn zones unaffected)
  if (em.hasOverkillConcussion === true) {
    out.directDamageMult *= sanitizeFinite(em.overkillDirectDamageMult, 0.9, 0.05, 10);
  }
  if (em.hasEmberDetonator === true) {
    out.directDamageMult *= sanitizeFinite(em.emberDirectDamageMult, 0.8, 0.05, 10);
  }
  if (em.hasArcConductor === true) {
    out.directDamageMult *= sanitizeFinite(em.arcDirectDamageMult, 0.92, 0.05, 10);
  }
  if (em.hasArcPylon === true) {
    out.directDamageMult *= sanitizeFinite(em.pylonDirectDamageMult, 0.92, 0.05, 10);
  }
  if (em.hasBulwarkSlam === true) {
    out.directDamageMult *= sanitizeFinite(em.bulwarkDirectDamageMult, 0.92, 0.05, 10);
  }
  if (em.hasPainShackle === true) {
    out.directDamageMult *= sanitizeFinite(em.shackleDirectDamageMult, 0.98, 0.05, 10);
  }
  if (em.hasSlagMineStake === true) {
    out.directDamageMult *= sanitizeFinite(
      em.slagMineDirectDamageMult,
      SLAG_MINE_CFG.directDamageMultiplier,
      0.05,
      10,
    );
  }

  // #37 焦域油气爆: non-fuel-air mortar main blast radius × 0.95
  if (em.hasScorchFuelAir === true) {
    out.mortarBlastMult *= sanitizeFinite(em.fuelAirMortarBlastMult, 0.95, 0.1, 10);
  }

  // #43 痛觉铁链: while at least 1 active shackle with engageable endpoints exists on field, heatPerShot × 1.12
  if (em.hasPainShackle === true && hasActivePainShackle(state)) {
    out.heatMult *= sanitizeFinite(em.shackleActiveHeatMult, 1.12, 1, 10);
  }

  // #49 蓄盾重轰: Tier 0 forges shield on hits; Tier 2/3 spends 4 shield to open 0.40s (1-4 shots) empower span (1.32x);
  // unempowered main shots (Tier 0, Tier 1, or Tier 2/3 without active span/discharge) deal 0.95x direct damage (burn unaffected).
  if (em.hasAegisDischarge === true) {
    const unempMult = sanitizeFinite(em.aegisUnempoweredDirectMult, 0.95, 0.05, 10);
    const applyAegisEmpower = (): void => {
      const aegisDmgMult = sanitizeFinite(em.aegisEmpoweredDamageMult, 1.32, 0.1, 10);
      const aegisShredBonus = clamp(
        sanitizeFinite(em.aegisEmpoweredArmorShredBonus, 0.18, 0, 1),
        0,
        1,
      );
      out.isShieldEmpowered = true;
      out.shieldEmpowerDamageMult = aegisDmgMult;
      out.shieldEmpowerArmorShredBonus = aegisShredBonus;
      out.directDamageMult *= aegisDmgMult;
      out.extraArmorShred += aegisShredBonus;
      const totalKbPx =
        sanitizeFinite(em.aegisEmpoweredKnockbackRoadUnits, 15, 0, 10_000) *
        ROAD_TO_WORLD_SCALE;
      const safeCount = sanitizeInt(projectileCount, 1, 1, 1_000);
      const bulwarkKbMult =
        em.hasBulwarkSlam === true
          ? sanitizeFinite(em.bulwarkNormalKnockbackMult, 0.5, 0, 10)
          : 1;
      void snareKnockbackMult;
      out.extraKnockbackPerProj =
        (totalKbPx / safeCount) * bulwarkKbMult * getGlobalKnockbackMultExpansion(state);
    };

    if (state.turret.throttleTier === 0) {
      out.isAegisForgeShot = true;
      out.directDamageMult *= unempMult;
    } else if (state.turret.throttleTier >= 2) {
      const activeSpanTicks = sanitizeInt(em.aegisEmpoweredRemainingTicks, 0, 0, 36_000);
      const activeShotsLeft = sanitizeInt(em.aegisEmpoweredShotsLeft, 0, 0, 100);
      if (activeSpanTicks > 0 && activeShotsLeft > 0) {
        const nextShotsLeft = activeShotsLeft - 1;
        em.aegisEmpoweredShotsLeft = nextShotsLeft;
        if (nextShotsLeft <= 0) {
          em.aegisEmpoweredRemainingTicks = 0;
        }
        applyAegisEmpower();
      } else {
        const cost = sanitizeFinite(em.aegisShieldCostPerTrigger, 4, 0.1, 1_000_000);
        const curBarrier = sanitizeFinite(cm.ventBarrierHp, 0, 0, 1_000_000);
        if (
          curBarrier >= cost - 1e-9 &&
          (em.aegisDischargeCooldownTicks ?? 0) <= 0
        ) {
          cm.ventBarrierHp = Math.max(0, round2(curBarrier - cost));
          em.aegisDischargeCooldownTicks = sanitizeInt(
            em.aegisDischargeIntervalTicks,
            18,
            0,
            36_000,
          );
          const maxSpanShots = sanitizeInt(
            em.aegisEmpoweredMaxShots > 0 ? em.aegisEmpoweredMaxShots : 4,
            4,
            1,
            100,
          );
          const followUpShots = maxSpanShots - 1;
          if (followUpShots > 0) {
            const spanTicks = sanitizeInt(
              em.aegisEmpoweredWindowTicks > 0 ? em.aegisEmpoweredWindowTicks : 24,
              24,
              1,
              36_000,
            );
            em.aegisEmpoweredRemainingTicks = spanTicks;
            em.aegisEmpoweredShotsLeft = followUpShots;
          } else {
            em.aegisEmpoweredRemainingTicks = 0;
            em.aegisEmpoweredShotsLeft = 0;
          }
          applyAegisEmpower();
          events.push({
            type: 'shield_discharge',
            tick: state.tick,
            shieldSpent: cost,
            shieldRemaining: cm.ventBarrierHp,
          });
        } else {
          out.directDamageMult *= unempMult;
        }
      }
    } else {
      out.directDamageMult *= unempMult;
    }
  }

  // #24 窑压蓄爆膛: single armed post-overheat discharge shot adds 0 heat so Cycle 2+ reliably reaches all 5 stacks
  if (out.furnaceBlastStacks > 0) out.heatMult = 0;
}

export function onMainTurretPostFireExpansion(
  state: SimState,
  input: SimInput,
  actualHeatAdded: number,
  baseHeatPerShot: number,
  events: SimEvent[],
): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }

  const safeActualHeat = sanitizeFinite(actualHeatAdded, 0, 0, 1_000_000);
  const safeBaseHeat = sanitizeFinite(baseHeatPerShot, 0, 0, 1_000_000);

  // #55 路肩自律哨炮: strictly Tier 1/2/3 main shots accumulate heat-equivalent ammo charges (cap 12)
  if (em.hasShoulderAutocannon === true && state.turret.throttleTier >= 1) {
    const maxCharges = sanitizeInt(em.shoulderMaxAmmoCharges, 12, 1, 1_000);
    let curCharges = sanitizeInt(em.shoulderAmmoCharges, 0, 0, maxCharges);
    if (curCharges >= maxCharges) {
      em.shoulderAmmoCharges = curCharges;
      em.shoulderChargeHeatAccumulator = 0;
    } else {
      const heatPerCharge = sanitizeFinite(em.shoulderHeatPerCharge, 10, 0.1, 1_000_000);
      const floorRatio = sanitizeFinite(em.shoulderMinBaseHeatFloorRatio, 0.85, 0, 10);
      const heatCredit = Math.max(safeActualHeat, safeBaseHeat * floorRatio);
      let acc =
        sanitizeFinite(em.shoulderChargeHeatAccumulator, 0, 0, 1_000_000) + heatCredit;
      const gained = Math.max(
        0,
        Math.min(maxCharges - curCharges, Math.floor((acc + 1e-9) / heatPerCharge)),
      );
      curCharges += gained;
      acc = curCharges >= maxCharges ? 0 : Math.max(0, round4(acc - gained * heatPerCharge));
      em.shoulderAmmoCharges = curCharges;
      em.shoulderChargeHeatAccumulator = acc;
    }
  }

  // #56 公路导电塔: accumulate equivalent heat & spawn arc_pylon at clamped aim
  if (em.hasArcPylon === true) {
    const floorRatio = sanitizeFinite(em.pylonMinBaseHeatFloorRatio, 0.85, 0, 10);
    const threshold = sanitizeFinite(em.pylonHeatThreshold, 125, 1, 1_000_000);
    const heatCredit = Math.max(safeActualHeat, safeBaseHeat * floorRatio);
    let acc = sanitizeFinite(em.pylonHeatAccumulator, 0, 0, 1_000_000) + heatCredit;

    if (acc >= threshold - 1e-9) {
      const turret = state.turret;
      const aimAngle = safeAngle(turret.aimAngle, DEFAULT_AIM_ANGLE);
      const defaultPylonY = (PYLON_MIN_Y + PYLON_MAX_Y) * 0.5;
      const fallbackX = Number.isFinite(turret.x)
        ? turret.x + Math.cos(aimAngle) * 320
        : TURRET_X;
      const fallbackY = Number.isFinite(turret.y)
        ? turret.y + Math.sin(aimAngle) * 320
        : defaultPylonY;
      const rawX = Number.isFinite(input.aimX)
        ? input.aimX
        : Number.isFinite(fallbackX)
          ? fallbackX
          : TURRET_X;
      const rawY = Number.isFinite(input.aimY)
        ? input.aimY
        : Number.isFinite(fallbackY)
          ? fallbackY
          : defaultPylonY;
      const px = clamp(rawX, PYLON_MIN_X, PYLON_MAX_X);
      const py = clamp(rawY, PYLON_MIN_Y, PYLON_MAX_Y);
      const maxActive = sanitizeInt(em.pylonMaxActive, 2, 1, MAX_DEPLOYABLES);
      const lifetimeTicks = sanitizeInt(em.pylonLifetimeTicks, 600, 1, 36_000);
      const pulseIntervalTicks = sanitizeInt(em.pylonPulseIntervalTicks, 90, 1, 36_000);

      const triggers = Math.max(0, Math.floor((acc + 1e-9) / threshold));
      const spawns = Math.min(triggers, maxActive);
      acc = Math.max(0, round4(acc - triggers * threshold));
      for (let s = 0; s < spawns; s += 1) {
        spawnArcPylon(state, px, py, maxActive, lifetimeTicks, pulseIntervalTicks, events);
      }
    }
    em.pylonHeatAccumulator = round4(acc);
  }

  // #24 窑压蓄爆膛: Tier-3 firing builds +1 stack per 10 heat spent (max 5 = 50 heat), retained across overheat
  if (em.hasFurnaceOverpressure === true && state.phase === 'combat' && state.turret.throttleTier === 3 && em.furnaceOverpressureArmed !== true && expansionShotModsScratch.furnaceBlastStacks <= 0) {
    const maxS = Math.max(1, Math.trunc(sanitizeFinite(em.furnaceMaxStacks, FURNACE_CFG.maxStacks, 1, 20)));
    let stacks = Math.max(0, Math.trunc(em.furnaceStacks ?? 0));
    if (stacks >= maxS) em.furnaceHeatAccum = 0;
    else {
      const step = sanitizeFinite(em.furnaceHeatPerStack, FURNACE_CFG.heatPerStack, 1, 1000);
      let acc = sanitizeFinite(em.furnaceHeatAccum, 0, 0, 1_000_000) + Math.max(0, actualHeatAdded);
      while (acc >= step - 1e-9 && stacks < maxS) { acc = Math.max(0, round4(acc - step)); stacks += 1; }
      em.furnaceStacks = stacks; em.furnaceHeatAccum = stacks >= maxS ? 0 : round4(acc);
    }
    em.furnaceIdleTicks = 0;
  }

  // #57 震雷地桩: track latest main-turret fire tick for active-firing guard
  if (em.hasSlagMineStake === true) em.slagMineLastFireTick = state.tick;
  // #59 焊修机蜂坞: track latest main-turret fire tick for active-combat engagement guard
  if (em.hasWeldDroneBay === true) em.weldLastFireTick = state.tick;
  // #54 吸热稳盾槽: track latest main-turret fire tick to prevent idle slow-stalling barrier farming
  if (em.hasThermalShieldCapacitor === true) em.thermalShieldLastFireTick = state.tick;
  // #58 散热导炉桩: deploy thermal_sink_tower immediately when non-overheated shot reaches >= 80% heat
  if (em.hasThermalSinkTower === true && state.phase === 'combat') {
    const maxHeat = sanitizeFinite(state.turret.spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
    if (!state.turret.overheated && maxHeat > 0 && !shouldTriggerOverheatExpansion(state, maxHeat)) {
      tryTriggerThermalSinkTower(state, em, state.turret.heat, maxHeat, events);
    }
  }
}

function spawnArcPylon(
  state: SimState,
  x: number,
  y: number,
  maxActive: number,
  lifetimeTicks: number,
  pulseIntervalTicks: number,
  events: SimEvent[],
): void {
  const deployables = getOrInitDeployables(state);
  let activePylons = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    if (deployables[i]!.kind === 'arc_pylon') {
      activePylons += 1;
    }
  }
  while (activePylons >= maxActive) {
    if (!evictOldestNonPermanentDeployable(deployables, 'arc_pylon')) {
      break;
    }
    activePylons -= 1;
  }
  while (countHighwayDeployables(deployables) >= MAX_DEPLOYABLES) {
    if (!evictOldestNonPermanentDeployable(deployables, undefined, 'gravity_barricade')) {
      return;
    }
  }

  const id = state.nextEntityId;
  state.nextEntityId += 1;
  deployables.push({
    id,
    kind: 'arc_pylon',
    x,
    y,
    radius: PYLON_RADIUS_PX,
    permanent: false,
    remainingTicks: lifetimeTicks,
    maxTicks: lifetimeTicks,
    actionCooldownTicks: pulseIntervalTicks,
    relayCooldownTicks: 0,
    hp: 0,
    maxHp: 0,
    createdAtTick: state.tick,
    side: 0,
  });

  events.push({
    type: 'deployable_spawn',
    tick: state.tick,
    deployableId: id,
    kind: 'arc_pylon',
    x,
    y,
  });
}

function detonateEmberAtPosition(
  state: SimState,
  detX: number,
  detY: number,
  charges: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  isAutoOverload = false,
  overlapCounts?: Map<number, number>,
  allowBurnZone = true,
  carrierId?: number,
): boolean {
  const em = state.expansionMods;
  const safeCharges = sanitizeInt(charges, 0, 0, 100);
  if (safeCharges <= 0 || em === undefined) {
    return false;
  }

  const flatDmg = sanitizeFinite(em.emberFlatBlastDamage, 3, 0, 1_000_000);
  const scale = sanitizeFinite(em.emberBaseDamageScale, 0.14, 0, 100);
  const overloadMult = isAutoOverload
    ? sanitizeFinite(em.emberAutoOverloadDamageMult, 0.5, 0.05, 10)
    : 1;
  const specDmg = getUninflatedPelletBaseDamage(state);
  const blastDamage = safeCharges * (flatDmg + specDmg * scale) * overloadMult;
  const radiusPx =
    sanitizeFinite(em.emberBlastRadiusRoadUnits, 56, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const armorShred = clamp(sanitizeFinite(em.emberArmorShred, 0.35, 0, 1), 0, 1);

  clearScratchArray(emberBlastTargetsScratch);
  let anyKilled = false;
  let hitCount = 0;
  const eventsStart = events.length;
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const other = ashers[i]!;
      if (!isAsherEngageable(other, state.tick)) {
        continue;
      }
      const dx = other.x - detX;
      const dy = other.y - detY;
      const reach = radiusPx + other.radius;
      if (other.id === carrierId || dx * dx + dy * dy <= reach * reach) {
        emberBlastTargetsScratch.push(other);
      }
    }
    if (emberBlastTargetsScratch.length > 1) {
      emberBlastTargetsScratch.sort(compareAshersById);
    }

    for (let i = 0; i < emberBlastTargetsScratch.length; i += 1) {
      const target = emberBlastTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) {
        continue;
      }
      let overlapMult = 1;
      if (overlapCounts !== undefined) {
        const prevHits = overlapCounts.get(target.id) ?? 0;
        overlapCounts.set(target.id, prevHits + 1);
        if (prevHits === 0) {
          overlapMult = 1;
        } else if (prevHits === 1) {
          overlapMult = 0.5;
        } else if (prevHits === 2) {
          overlapMult = 0.25;
        } else {
          continue;
        }
      }
      const effectiveBlastDamage = blastDamage * overlapMult;
      const dx = target.x - detX;
      const dy = target.y - detY;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      invokeExpansionApplyDamage(
        callbacks,
        state,
        target,
        effectiveBlastDamage,
        armorShred,
        target.x,
        target.y,
        angle,
        'ember_detonate',
        events,
        1,
      );
      hitCount += 1;
      if (target.hp <= 0) {
        anyKilled = true;
        callbacks.markAsherKilled?.();
      }
      callbacks.syncGridAdditions?.();
    }
  } finally {
    clearScratchArray(emberBlastTargetsScratch);
  }

  // Only intentional 0.50s hold-fire detonation leaves a burn zone (capped at <= 4 per detonation burst); 4-stack auto-overload pops early without burn zone
  const burnDurationTicks = sanitizeInt(em.emberBurnDurationTicks, 66, 0, 36_000);
  const burnDps = sanitizeFinite(em.emberBurnDps, 10, 0, 1_000_000);
  if (
    !isAutoOverload &&
    allowBurnZone &&
    state.phase === 'combat' &&
    burnDurationTicks > 0 &&
    burnDps > 0 &&
    state.burnZones.length < EXPANSION_MAX_BURN_ZONES
  ) {
    const zoneId = state.nextEntityId;
    state.nextEntityId += 1;
    state.burnZones.push({
      id: zoneId,
      x: detX,
      y: detY,
      radius: radiusPx,
      dps: burnDps,
      armorShred,
      remainingTicks: burnDurationTicks,
      maxTicks: burnDurationTicks,
      createdAtTick: state.tick,
    });
  }

  events.push({
    type: 'ember_detonate',
    tick: state.tick,
    x: detX,
    y: detY,
    radiusPx,
    charges: safeCharges,
    damage: blastDamage,
    hitCount,
    eventSpan: events.length - eventsStart,
  });

  return anyKilled;
}

function detonateEmberTarget(
  state: SimState,
  carrier: Asher,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  originX?: number,
  originY?: number,
): boolean {
  const em = state.expansionMods;
  const charges = sanitizeInt(carrier.emberChargeCount, 0, 0, 100);
  carrier.emberChargeCount = 0;
  carrier.emberChargeTicksLeft = 0;
  if (em === undefined) {
    return false;
  }

  const curGlobal = sanitizeInt(em.globalEmberChargeCount, 0, 0, 10_000);
  em.globalEmberChargeCount = Math.max(0, curGlobal - charges);
  if (charges <= 0) {
    return false;
  }

  const detX = originX ?? carrier.x;
  const detY = originY ?? carrier.y;
  return detonateEmberAtPosition(
    state,
    detX,
    detY,
    charges,
    events,
    callbacks,
    true,
    undefined,
    true,
    carrier.id,
  );
}

export function stepTurretPostFireExpansion(
  state: SimState,
  input: SimInput,
  firedThisTick: boolean,
  wantsFire: boolean,
  overheatedBeforeThrottle: boolean,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  effectivePassiveCoolRate = 0,
  heatBeforePassiveCool = 0,
): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const turret = state.turret;

  // #54 吸热稳盾槽: periodic barrier recharge during active combat engagement (runs post-fire so firing tick #1 counts!)
  if (
    em.hasThermalShieldCapacitor === true &&
    state.phase === 'combat' &&
    state.hp > 0 &&
    !turret.overheated
  ) {
    stepThermalShieldCapacitorRecharge(state, em);
  }
  // #47 跨发弧丝: step & pulse active electric filaments
  if (state.phase === 'combat' && Array.isArray(state.filaments) && state.filaments.length > 0) {
    stepFilamentsExpansion(state, em, events, callbacks);
  }

  // #21 换档脉涌: surge span decay & stale-tier counter
  if (em.hasGearshiftSurge === true && state.phase === 'combat') {
    if (em.gearshiftSurgeActive === true) {
      const nextSpan = decrementExpansionEffectTimer(em.gearshiftSurgeWindowTicks);
      em.gearshiftSurgeWindowTicks = nextSpan;
      if (firedThisTick) {
        em.gearshiftSurgeExpireTicks = GEARSHIFT_EXPIRE_TICKS;
      } else {
        em.gearshiftSurgeExpireTicks = decrementExpansionEffectTimer(em.gearshiftSurgeExpireTicks);
      }
      const minShots = sanitizeInt(em.gearshiftMinShots, 1, 1, 50);
      const maxShots = sanitizeInt(em.gearshiftMaxShots, 4, 1, 100);
      const shotsUsed = sanitizeInt(em.gearshiftSurgeShotsUsed, 0, 0, 10_000);
      if (
        em.gearshiftSurgeExpireTicks <= 0 ||
        shotsUsed >= maxShots ||
        (nextSpan <= 0 && shotsUsed >= minShots)
      ) {
        em.gearshiftSurgeActive = false;
        em.gearshiftSurgeOriginTier = -1;
        em.gearshiftSurgeStartedDownshift = false;
      }
    }

    if (wantsFire && !turret.overheated) {
      em.gearshiftHoldReleaseTicks = 0;
      em.sameTierFiringTicks = sanitizeInt(em.sameTierFiringTicks, 0, 0, 1_000_000) + 1;
    } else {
      const releaseTicks = sanitizeInt(em.gearshiftHoldReleaseTicks, 0, 0, 1_000_000) + 1;
      em.gearshiftHoldReleaseTicks = releaseTicks;
      if (releaseTicks > GEARSHIFT_RELEASE_DECAY_DELAY_TICKS) {
        em.sameTierFiringTicks = Math.max(
          0,
          sanitizeInt(em.sameTierFiringTicks, 0, 0, 1_000_000) - 2,
        );
      }
    }
  }

  // #36 埋信引燃栓: intentional cease-fire (holdFire:false && !overheated) for 30 ticks -> 100% mass detonation + 1.1s burn zones;
  // accidental overheat lasting 30 ticks -> 0.50x overload detonation with ZERO burn zones.
  if (em.hasEmberDetonator === true) {
    void overheatedBeforeThrottle;
    if (
      state.phase === 'combat' &&
      !firedThisTick &&
      (input.holdFire === false || state.turret.overheated)
    ) {
      const nextHold = sanitizeInt(em.emberHoldFireTicks, 0, 0, 1_000_000) + 1;
      em.emberHoldFireTicks = nextHold;
      const requiredTicks = sanitizeInt(em.emberHoldFireDetonateTicks, 30, 1, 36_000);
      const rawGlobalEmber = em.globalEmberChargeCount ?? 0;
      let curGlobalEmber: number;
      if (!Number.isFinite(rawGlobalEmber) || rawGlobalEmber < 0) {
        let rebuiltGlobalEmber = 0;
        const ashers = state.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp > 0) {
            rebuiltGlobalEmber += sanitizeInt(a.emberChargeCount, 0, 0, 100);
          }
        }
        curGlobalEmber = sanitizeInt(rebuiltGlobalEmber, 0, 0, 10_000);
        em.globalEmberChargeCount = curGlobalEmber;
      } else {
        curGlobalEmber = sanitizeInt(rawGlobalEmber, 0, 0, 10_000);
      }
      if (nextHold >= requiredTicks && curGlobalEmber > 0) {
        const isOverheatOverload = state.turret.overheated === true;
        clearScratchArray(emberMassQueueScratch);
        clearScratchArray(emberMassXScratch);
        clearScratchArray(emberMassYScratch);
        clearScratchArray(emberMassChargesScratch);
        clearScratchArray(emberMassCarrierIdsScratch);
        emberTargetBlastCountScratch.clear();
        const sideKillsBeforeEmber = expansionSideKillSeq;
        let anyKilled = false;
        try {
          const ashers = state.ashers;
          for (let i = 0; i < ashers.length; i += 1) {
            const a = ashers[i]!;
            if (a.hp > 0 && (a.emberChargeCount ?? 0) > 0) {
              emberMassQueueScratch.push(a);
            }
          }
          if (emberMassQueueScratch.length > 1) {
            emberMassQueueScratch.sort(compareAshersById);
          }
          // Snapshot all living carriers and clear charges up front so earlier blasts killing
          // adjacent carriers do not erase their charges during synchronous mass detonation.
          let totalDetonatedCharges = 0;
          for (let i = 0; i < emberMassQueueScratch.length; i += 1) {
            const carrier = emberMassQueueScratch[i]!;
            const charges = sanitizeInt(carrier.emberChargeCount, 0, 0, 100);
            carrier.emberChargeCount = 0;
            carrier.emberChargeTicksLeft = 0;
            if (charges <= 0) {
              continue;
            }
            totalDetonatedCharges += charges;
            emberMassXScratch.push(carrier.x);
            emberMassYScratch.push(carrier.y);
            emberMassChargesScratch.push(charges);
            emberMassCarrierIdsScratch.push(carrier.id);
          }
          if (totalDetonatedCharges > 0) {
            em.globalEmberChargeCount = Math.max(0, curGlobalEmber - totalDetonatedCharges);
          }
          let burnZonesSpawnedThisBurst = 0;
          for (let i = 0; i < emberMassChargesScratch.length; i += 1) {
            const zonesBefore = state.burnZones.length;
            if (
              detonateEmberAtPosition(
                state,
                emberMassXScratch[i]!,
                emberMassYScratch[i]!,
                emberMassChargesScratch[i]!,
                events,
                callbacks,
                isOverheatOverload,
                emberTargetBlastCountScratch,
                burnZonesSpawnedThisBurst < EMBER_MAX_BURN_ZONES_PER_DETONATION,
                emberMassCarrierIdsScratch[i]!,
              )
            ) {
              anyKilled = true;
            }
            if (state.burnZones.length > zonesBefore) {
              burnZonesSpawnedThisBurst += 1;
            }
          }
        } finally {
          clearScratchArray(emberMassQueueScratch);
          clearScratchArray(emberMassXScratch);
          clearScratchArray(emberMassYScratch);
          clearScratchArray(emberMassChargesScratch);
          clearScratchArray(emberMassCarrierIdsScratch);
          emberTargetBlastCountScratch.clear();
        }
        em.emberHoldFireTicks = 0;
        if (anyKilled || expansionSideKillSeq !== sideKillsBeforeEmber) {
          compactDeadAshersInPlace(state);
          pruneDeadPainShackles(state);
        }
      }
    } else {
      em.emberHoldFireTicks = 0;
    }
  }

  // #24 窑压蓄爆膛: retain stacks across overheat, decay unarmed stacks on idle/tier leave
  if (em.hasFurnaceOverpressure === true && state.phase === 'combat') {
    if (turret.overheated) {
      em.furnaceHeatAccum = 0; em.furnaceIdleTicks = 0;
      if ((em.furnaceStacks ?? 0) > 0) em.furnaceOverpressureArmed = true;
    } else if (em.furnaceOverpressureArmed !== true) {
      if (turret.throttleTier !== 3) {
        em.furnaceStacks = 0; em.furnaceHeatAccum = 0; em.furnaceIdleTicks = 0;
      } else if (wantsFire) {
        em.furnaceIdleTicks = 0;
      } else if ((em.furnaceStacks ?? 0) > 0 || (em.furnaceHeatAccum ?? 0) > 0) {
        const nextIdle = Math.trunc(em.furnaceIdleTicks ?? 0) + 1;
        const idleResetTicks = Math.max(1, Math.trunc(em.furnaceIdleResetTicks ?? Math.round(FURNACE_CFG.idleResetSec * TICK_RATE)));
        if (nextIdle >= idleResetTicks) {
          em.furnaceStacks = 0; em.furnaceHeatAccum = 0; em.furnaceIdleTicks = 0;
        } else em.furnaceIdleTicks = nextIdle;
      }
    }
  }

  // #25 沥渣导热管: deploy defense-line heat band while cooling with non-zero heat after >= 0.25s cease-fire
  if (em.hasSlagBleedCooler === true) {
    stepSlagBleedHeatBand(
      state,
      em,
      firedThisTick,
      wantsFire,
      overheatedBeforeThrottle,
      effectivePassiveCoolRate,
      heatBeforePassiveCool,
      events,
      callbacks,
    );
  }

  // #50 破罩反震壁: active kinetic vent (cease-fire 0.35s with >= 10 barrier & enemy in 225u semicircle -> spend 10 barrier to fire bulwark_slam)
  if (em.hasBulwarkSlam === true) {
    stepBulwarkActiveVent(
      state,
      em,
      input,
      firedThisTick,
      wantsFire,
      overheatedBeforeThrottle,
      effectivePassiveCoolRate,
      heatBeforePassiveCool,
      events,
      callbacks,
    );
  }

  // #58 散热导炉桩: catch non-overheated heat >= 80% crossing (e.g., cooldown ready at high heat or enemy heat-on-hit)
  if (
    em.hasThermalSinkTower === true &&
    state.phase === 'combat' &&
    !turret.overheated &&
    !overheatedBeforeThrottle &&
    (em.thermalSinkCooldownTicks ?? 0) <= 0
  ) {
    const maxHeat = sanitizeFinite(turret.spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
    if (maxHeat > 0) {
      tryTriggerThermalSinkTower(state, em, heatBeforePassiveCool, maxHeat, events);
    }
  }
}

/**
 * Returns a projectile's monotonic cumulative enemy pierce count across #28 guardrail wall-bounces
 * (falling back cleanly to per-segment `piercedCount` whenever `totalPiercedCount` is unset or non-finite).
 */
export function getCumulativePiercedCount(proj: Projectile | undefined): number {
  if (proj === undefined) {
    return 0;
  }
  const seg = sanitizeInt(proj.piercedCount, 0, 0, 1_000);
  if (proj.totalPiercedCount === undefined) {
    return seg;
  }
  const total = sanitizeInt(proj.totalPiercedCount, 0, 0, 1_000);
  return total > seg ? total : seg;
}

export interface ColdBorePierceCapInfo {
  skewerMult: number;
  chokeMult: number;
  appliedJointMult: number;
}

/**
 * Computes combined damage multiplier for #28 Skewer Rupture (merged additively with
 * projectile native pierceDamageRamp and hard-capped at totalPierceRampHardCap = 2.75x),
 * #29 Guardrail Bankshot (unbanked 0.72x / banked 1.01x), and #32 Choke-Bore Sabot,
 * routing #07 cold-bore joint caps cleanly across #28/#32 without altering native ramp.
 */
export function computePierceAndBankshotMult(
  state: SimState,
  proj: Projectile,
  piercedSoFar: number,
  isLinearBallistic: boolean,
  outColdBoreInfo?: ColdBorePierceCapInfo,
): number {
  if (outColdBoreInfo !== undefined) {
    outColdBoreInfo.skewerMult = 1;
    outColdBoreInfo.chokeMult = 1;
    outColdBoreInfo.appliedJointMult = 0;
  }
  if (proj.isDeployableShot === true) {
    return 1;
  }

  const em = state.expansionMods;
  const nativeRamp =
    piercedSoFar > 0 && proj.pierceDamageRamp !== undefined && proj.pierceDamageRamp > 0
      ? proj.pierceDamageRamp
      : 0;
  const nativeCappedN = Math.min(piercedSoFar, ASHLANCE_NATIVE_RAMP_MAX_STACKS);
  const nativeMult = 1 + nativeCappedN * nativeRamp;
  let mult = 1;
  let skewerActiveOnPierce = false;
  let skewerMergedMult = 1;
  let skewerCardBoost = 1;

  if (
    em !== undefined &&
    em.hasSkewerRupture === true &&
    proj.bouncedCount === 0 &&
    proj.isRicochetShot !== true
  ) {
    const safePiercedSoFar = sanitizeInt(piercedSoFar, 0, 0, 1_000);
    const totalFromProj =
      proj.totalPiercedCount !== undefined
        ? sanitizeInt(proj.totalPiercedCount, 0, 0, 1_000)
        : 0;
    const cumulativePierced =
      totalFromProj > safePiercedSoFar ? totalFromProj : safePiercedSoFar;
    if (cumulativePierced === 0) {
      mult *= sanitizeFinite(em.skewerFirstHitDamageMult, 0.94, 0.05, 10);
    } else {
      const maxStacks = sanitizeInt(em.skewerMaxRampStacks, 4, 1, 50);
      const perPierce = sanitizeFinite(em.skewerPerPierceBonus, 0.18, 0, 10);
      const cappedN = Math.min(cumulativePierced, maxStacks);
      const rawHardCap = sanitizeFinite(em.skewerTotalPierceRampHardCap, 2.75, 0, 100);
      const hardCap = rawHardCap > 0 ? rawHardCap : 2.75;
      // Merge additively with ashlance native pierceDamageRamp and clamp <= totalPierceRampHardCap (2.75x)
      skewerActiveOnPierce = true;
      skewerMergedMult = Math.min(nativeMult + cappedN * perPierce, hardCap);
      skewerCardBoost =
        nativeMult > 0 && skewerMergedMult > nativeMult ? skewerMergedMult / nativeMult : 1;
    }
  } else if (nativeRamp > 0) {
    mult *= nativeMult;
  }

  if (
    em !== undefined &&
    isLinearBallistic &&
    proj.bouncedCount === 0 &&
    proj.isRicochetShot !== true &&
    (em.guardrailMaxWallBounces ?? 0) > 0
  ) {
    mult *=
      proj.hasWallBounced === true
        ? sanitizeFinite(em.guardrailBankedDamageMult, 1.01, 0.05, 10)
        : sanitizeFinite(em.guardrailUnbankedDamageMult, 0.72, 0.05, 10);
  }

  // #32 缩膛收束套: Sabot Multi-Pierce Kinetic Punch (+15% on 2nd target, +30% cap on 3rd+ target)
  let chokeCardBoost = 1;
  if (
    em !== undefined &&
    em.hasChokeBoreSabot === true &&
    proj.bouncedCount === 0 &&
    proj.isRicochetShot !== true &&
    piercedSoFar >= 1
  ) {
    const maxStacks = Math.max(
      0,
      Math.trunc(sanitizeFinite(em.chokeBorePierceDamageMaxStacks, CHOKE_BORE_CFG.pierceDamageMaxStacks, 0, 20)),
    );
    const perStack = clamp(
      sanitizeFinite(em.chokeBorePierceDamageBonusPerStack, CHOKE_BORE_CFG.pierceDamageBonusPerStack, 0, 5),
      0,
      5,
    );
    chokeCardBoost = 1 + Math.min(maxStacks, piercedSoFar) * perStack;
  }

  // [R91-2 & R92-1] Bound #07 cold_bore_burst x (#28 skewer | #32 choke) combined pierce-ramp
  // direct mult under MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT while keeping solo #07/#28/#32,
  // warm shots, Target 1, and ashlance native ramp bit-exact.
  const bakedColdDirect =
    proj.coldBoreJointDirectMult !== undefined &&
    Number.isFinite(proj.coldBoreJointDirectMult) &&
    proj.coldBoreJointDirectMult > 0 &&
    proj.bouncedCount === 0 &&
    proj.isRicochetShot !== true
      ? sanitizeFinite(proj.coldBoreJointDirectMult, 0, 0, 100)
      : 0;
  let appliedJointMult = 0;

  if (bakedColdDirect > 1 && (skewerCardBoost > 1 || chokeCardBoost > 1)) {
    const soloColdDirect = sanitizeFinite(state.cardMods.coldBoreColdDamageMult, 1, 0, 100);
    const uncappedPierceJoint = bakedColdDirect * skewerCardBoost * chokeCardBoost;
    const directCap = Math.max(
      MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
      bakedColdDirect,
      soloColdDirect,
      skewerCardBoost,
      chokeCardBoost,
    );
    const effectivePierceJoint =
      uncappedPierceJoint > directCap ? directCap : uncappedPierceJoint;
    if (skewerActiveOnPierce) {
      mult *=
        (skewerMergedMult <= nativeMult ? skewerMergedMult : nativeMult) *
        (effectivePierceJoint / bakedColdDirect);
    } else {
      mult *= effectivePierceJoint / bakedColdDirect;
    }
    appliedJointMult = effectivePierceJoint;
  } else {
    if (skewerActiveOnPierce) {
      mult *= skewerMergedMult;
    }
    if (chokeCardBoost !== 1) {
      mult *= chokeCardBoost;
    }
    if (bakedColdDirect > 0) {
      appliedJointMult = bakedColdDirect * skewerCardBoost * chokeCardBoost;
    }
  }

  if (outColdBoreInfo !== undefined) {
    outColdBoreInfo.skewerMult = skewerCardBoost;
    outColdBoreInfo.chokeMult = chokeCardBoost;
    outColdBoreInfo.appliedJointMult = appliedJointMult;
  }

  return mult;
}

/**
 * Anti-nuke conditional multiplier guardrail active ONLY when expansion damage boosts or
 * rupture marks are present (zero impact on baseline 20-card numerical parity).
 * Smoothly soft-caps effective non-crit conditional multiplier above 4.0x toward <= 5.5x.
 */
export function applyExpansionConditionalDamageSoftCap(
  state: SimState,
  asher: Asher,
  rawDamage: number,
  isCrit: boolean,
  effectiveCritMult: number,
  bladeReturnMult = 1,
): number {
  const em = state.expansionMods;
  const hasExpansionBoost =
    em !== undefined &&
    (em.hasSkewerRupture === true ||
      (em.guardrailMaxWallBounces ?? 0) > 0 ||
      em.hasAegisDischarge === true ||
      em.hasGearshiftSurge === true ||
      em.hasRedlineGovernor === true ||
      em.hasFurnaceOverpressure === true ||
      em.hasVacuumSlipstream === true ||
      em.hasCryoInversion === true ||
      em.hasTerminalExecution === true ||
      em.hasChokeBoreSabot === true ||
      em.hasKilnDraftBellows === true);
  const ruptureBonus =
    (asher.ruptureMarkTicksLeft ?? 0) > 0
      ? clamp(sanitizeFinite(asher.ruptureBonusRatio, 0, 0, 10), 0, 10)
      : 0;
  if (!hasExpansionBoost && ruptureBonus <= 0) {
    return rawDamage;
  }
  if (!(rawDamage > 0)) {
    return rawDamage;
  }

  const specDmg = sanitizeFinite(
    state.turret.spec.damage,
    DEFAULT_TURRET_SPEC.damage,
    0,
    1_000_000_000,
  );
  const tuningMult = 1 + sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100);
  const safeBladeMult = sanitizeFinite(bladeReturnMult, 1, 0.1, 10);
  const critMult = isCrit ? Math.max(1, sanitizeFinite(effectiveCritMult, 1, 1, 100)) : 1;
  const refUnit = specDmg * tuningMult * safeBladeMult * critMult;
  if (!(refUnit > 0)) {
    return rawDamage;
  }

  const ruptureMult = 1 + ruptureBonus;
  const condMult = (rawDamage * ruptureMult) / refUnit;
  let outDmg = rawDamage;
  if (condMult > EXPANSION_COND_MULT_SOFT_START) {
    const headroom = EXPANSION_COND_MULT_HARD_CEILING - EXPANSION_COND_MULT_SOFT_START;
    const excess = condMult - EXPANSION_COND_MULT_SOFT_START;
    const cappedCondMult =
      EXPANSION_COND_MULT_SOFT_START + headroom * (excess / (excess + headroom));
    outDmg = (cappedCondMult * refUnit) / ruptureMult;
  }
  // Universal crit-inclusive anti-nuke guardrail (6.5x -> <= 8.0x of uninflated base*tuningMult across all turrets, incl. #08)
  if (hasExpansionBoost && critMult > 1) {
    const baseUnit = getUninflatedTurretBaseDamage(state) * tuningMult;
    if (baseUnit > 0) {
      const totalMult = (outDmg * ruptureMult) / baseUnit;
      if (totalMult > 6.5) {
        const totalHeadroom = 1.5;
        const totalExcess = totalMult - 6.5;
        const cappedTotalMult = 6.5 + totalHeadroom * (totalExcess / (totalExcess + totalHeadroom));
        outDmg = (cappedTotalMult * baseUnit) / ruptureMult;
      }
    }
  }
  return outDmg;
}

/**
 * Checks whether a moving linear projectile crossed roadLeft or roadRight with remaining wallBouncesLeft.
 * If so, clamps (proj.x, proj.y) to the wall crossing point for pre-wall sweeping, and returns the
 * wall side ('left' | 'right'); call `commitGuardrailBounce` after pre-wall hit resolution if unconsumed.
 */
export function prepareGuardrailWallContact(
  state: SimState,
  proj: Projectile,
  prevDistBeforeStep: number,
): 'left' | 'right' | null {
  if (
    proj.isDeployableShot === true ||
    proj.isRicochetShot === true ||
    proj.bouncedCount !== 0 ||
    sanitizeInt(proj.wallBouncesLeft, 0, 0, 100) <= 0
  ) {
    return null;
  }
  const roadLeft = state.world.roadLeft;
  const roadRight = state.world.roadRight;
  let side: 'left' | 'right' | null = null;
  let boundaryX = 0;
  let clampedX = 0;
  if (proj.x <= roadLeft) {
    side = 'left';
    boundaryX = roadLeft;
    clampedX = roadLeft + 0.5;
  } else if (proj.x >= roadRight) {
    side = 'right';
    boundaryX = roadRight;
    clampedX = roadRight - 0.5;
  } else {
    return null;
  }

  const dx = proj.x - proj.prevX;
  const dy = proj.y - proj.prevY;
  const tWall = Math.abs(dx) > 1e-9 ? clamp((boundaryX - proj.prevX) / dx, 0, 1) : 0;
  const wallY = proj.prevY + dy * tWall;
  if (wallY < -8 || wallY > state.world.height) {
    return null;
  }
  proj.x = clampedX;
  proj.y = wallY;
  if (proj.maxRange !== undefined && proj.maxRange > 0) {
    proj.traveledDist = prevDistBeforeStep + Math.hypot(clampedX - proj.prevX, wallY - proj.prevY);
  }
  return side;
}

export function commitGuardrailBounce(
  state: SimState,
  proj: Projectile,
  side: 'left' | 'right',
  events: SimEvent[],
): void {
  const em = state.expansionMods;
  const origSpeed = Math.hypot(proj.vx, proj.vy);
  const absVx = Math.abs(proj.vx);
  let nextVx = side === 'left' ? absVx : -absVx;
  if (absVx <= 1e-6 && origSpeed > 1e-6) {
    nextVx = side === 'left' ? origSpeed * 0.25 : -origSpeed * 0.25;
  }
  let nextVy = proj.vy;
  const maxAllowedVy = -Math.abs(nextVx) * GUARDRAIL_MIN_UPWARD_SLOPE;
  if (nextVy > maxAllowedVy) {
    nextVy = maxAllowedVy;
  }
  const nextSpeed = Math.hypot(nextVx, nextVy);
  if (origSpeed > 1e-6 && nextSpeed > 1e-6) {
    const scale = origSpeed / nextSpeed;
    nextVx *= scale;
    nextVy *= scale;
  }

  proj.vx = nextVx;
  proj.vy = nextVy;
  proj.prevX = proj.x;
  proj.prevY = proj.y;
  proj.wallBouncesLeft = Math.max(0, sanitizeInt(proj.wallBouncesLeft, 1, 0, 100) - 1);
  proj.hasWallBounced = true;
  // Preserve proj.hitIds so enemies hit pre-bounce can never suffer a 0.72 + 1.01 double-hit;
  // preserve monotonic totalPiercedCount across wall reflection for #29 skewer / #31 casing bypass
  // while resetting per-segment piercedCount = 0 so native pierce ramp restarts cleanly post-bounce.
  const prevTotalPierced = Math.max(
    sanitizeInt(proj.piercedCount, 0, 0, 1_000),
    sanitizeInt(proj.totalPiercedCount, 0, 0, 1_000),
  );
  if (prevTotalPierced > 0) {
    proj.totalPiercedCount = prevTotalPierced;
  } else if (proj.totalPiercedCount !== undefined) {
    proj.totalPiercedCount = undefined;
  }
  proj.piercedCount = 0;
  proj.pierceLeft =
    sanitizeInt(proj.pierceLeft, 0, 0, 1_000) +
    sanitizeInt(em?.guardrailBankedPierceBonus, 1, 0, 50);
  proj.armorShredBonus = clamp(
    sanitizeFinite(proj.armorShredBonus, 0, 0, 1) +
      clamp(sanitizeFinite(em?.guardrailBankedArmorShredBonus, 0, 0, 1), 0, 1),
    0,
    1,
  );
  if (proj.maxRange !== undefined && proj.maxRange > 0) {
    if (proj.falloffMaxRange === undefined) {
      proj.falloffMaxRange = proj.maxRange;
    }
    const rangeMult = sanitizeFinite(em?.guardrailBankedRangeMult, 1.0, 0.5, 10);
    proj.maxRange = proj.maxRange * rangeMult;
  }

  events.push({
    type: 'guardrail_bounce',
    tick: state.tick,
    x: proj.x,
    y: proj.y,
    side,
  });
}

function findNearestLiveAsherNearPoint(
  state: SimState,
  cx: number,
  cy: number,
  searchRadiusPx: number,
  excludeIds?: readonly number[],
): Asher | null {
  let best: Asher | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a, state.tick)) {
      continue;
    }
    if (excludeIds !== undefined && hasId(excludeIds, a.id)) {
      continue;
    }
    const dx = a.x - cx;
    const dy = a.y - cy;
    const distSq = dx * dx + dy * dy;
    const reach = searchRadiusPx + a.radius;
    if (distSq <= reach * reach) {
      if (
        distSq < bestDistSq ||
        (distSq === bestDistSq && best !== null && a.id < best.id)
      ) {
        bestDistSq = distSq;
        best = a;
      }
    }
  }
  return best;
}

function triggerArcConductorChain(
  state: SimState,
  startX: number,
  startY: number,
  startAsher: Asher | null,
  triggerDamage: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  preVisitedPylonId?: number,
  preVisitedAsherIds?: readonly number[],
  maxTotalArcEvents?: number,
  gatingCooldownTicksOverride?: number,
): number {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasArcConductor !== true ||
    !((em.arcDischargeCooldownTicks ?? 0) <= 0) ||
    !(triggerDamage > 0) ||
    (maxTotalArcEvents !== undefined && maxTotalArcEvents <= 0)
  ) {
    return 0;
  }

  const searchRadiusPx =
    sanitizeFinite(em.arcChainRadiusRoadUnits, 165, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const baseMaxHops = sanitizeInt(em.arcMaxHops, 4, 1, 50);
  const arcCooldownTicks = sanitizeInt(em.arcDischargeCooldownDurationTicks, 12, 1, 36_000);
  const normCooldownTicks =
    gatingCooldownTicksOverride !== undefined
      ? sanitizeInt(gatingCooldownTicksOverride, arcCooldownTicks, 1, 36_000)
      : arcCooldownTicks;
  const arcProcNorm = getChargeReleaseCooldownProcNorm(state, normCooldownTicks);
  const normalizedTriggerDmg = arcProcNorm < 1 ? triggerDamage * arcProcNorm : triggerDamage;
  const scatterBaseDmg = getUninflatedScatterTriggerBaseDamage(state);
  const cappedTriggerDmg =
    scatterBaseDmg > 0
      ? Math.min(normalizedTriggerDmg, scatterBaseDmg * ARC_PRECRIT_TRIGGER_CAP_MULT)
      : normalizedTriggerDmg;
  const arcDamage = cappedTriggerDmg * sanitizeFinite(em.arcDamageRatio, 0.5, 0, 10);
  const arcShred = clamp(sanitizeFinite(em.arcArmorShred, 0.52, 0, 1), 0, 1);

  clearScratchArray(arcVisitedAsherIdsScratch);
  clearScratchArray(arcVisitedPylonIdsScratch);
  if (startAsher !== null) {
    arcVisitedAsherIdsScratch.push(startAsher.id);
  }
  if (preVisitedAsherIds !== undefined) {
    for (let i = 0; i < preVisitedAsherIds.length; i += 1) {
      const preId = preVisitedAsherIds[i]!;
      if (!hasId(arcVisitedAsherIdsScratch, preId)) {
        arcVisitedAsherIdsScratch.push(preId);
      }
    }
  }
  if (preVisitedPylonId !== undefined) {
    arcVisitedPylonIdsScratch.push(preVisitedPylonId);
  }

  let curX = startX;
  let curY = startY;
  let curIsFromPylon = false;
  let pylonReboundUsed = false;
  let hopsLimit =
    maxTotalArcEvents !== undefined ? Math.min(baseMaxHops, maxTotalArcEvents) : baseMaxHops;
  let hopsDone = 0;

  try {
    while (hopsDone < hopsLimit) {
      if (curIsFromPylon) {
        // Rebound 1 hop from arc_pylon strictly to an UNVISITED living engageable asher
        const reboundTarget = findNearestLiveAsherNearPoint(
          state,
          curX,
          curY,
          searchRadiusPx,
          arcVisitedAsherIdsScratch,
        );
        if (reboundTarget === null) {
          break;
        }
        reboundTarget.arcAnchorTicksLeft = 0;
        arcVisitedAsherIdsScratch.push(reboundTarget.id);
        const hitX = reboundTarget.x;
        const hitY = reboundTarget.y;
        const dx = hitX - curX;
        const dy = hitY - curY;
        const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
        invokeExpansionApplyDamage(
          callbacks,
          state,
          reboundTarget,
          arcDamage,
          arcShred,
          hitX,
          hitY,
          angle,
          'arc_chain',
          events,
          2,
        );
        if (reboundTarget.hp <= 0) {
          callbacks.markAsherKilled?.();
        }
        callbacks.syncGridAdditions?.();
        events.push({
          type: 'arc_chain',
          tick: state.tick,
          fromX: curX,
          fromY: curY,
          toX: hitX,
          toY: hitY,
          damage: arcDamage,
          viaPylon: true,
          arcSource: 'conductor',
        });
        curX = hitX;
        curY = hitY;
        curIsFromPylon = false;
        hopsDone += 1;
        continue;
      }

      // Search nearest unvisited anchored asher or (if !pylonReboundUsed and budget permits 2 events) unvisited arc_pylon with an unvisited live target nearby
      let bestAsher: Asher | null = null;
      let bestAsherDistSq = Number.POSITIVE_INFINITY;
      const ashers = state.ashers;
      for (let i = 0; i < ashers.length; i += 1) {
        const a = ashers[i]!;
        if (
          !isAsherEngageable(a, state.tick) ||
          !((a.arcAnchorTicksLeft ?? 0) > 0) ||
          hasId(arcVisitedAsherIdsScratch, a.id)
        ) {
          continue;
        }
        const dx = a.x - curX;
        const dy = a.y - curY;
        const distSq = dx * dx + dy * dy;
        const reach = searchRadiusPx + a.radius;
        if (distSq <= reach * reach) {
          if (
            distSq < bestAsherDistSq ||
            (distSq === bestAsherDistSq && bestAsher !== null && a.id < bestAsher.id)
          ) {
            bestAsherDistSq = distSq;
            bestAsher = a;
          }
        }
      }

      let bestPylon: DeployableEntity | null = null;
      let bestPylonDistSq = Number.POSITIVE_INFINITY;
      const pylonBudgetAllows =
        maxTotalArcEvents === undefined || hopsDone + 2 <= maxTotalArcEvents;
      if (!pylonReboundUsed && pylonBudgetAllows && Array.isArray(state.deployables)) {
        const deployables = state.deployables;
        for (let i = 0; i < deployables.length; i += 1) {
          const d = deployables[i]!;
          if (
            d.kind !== 'arc_pylon' ||
            (!d.permanent && (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0)) ||
            !Number.isFinite(d.x) ||
            !Number.isFinite(d.y) ||
            !Number.isFinite(d.radius) ||
            d.radius < 0 ||
            hasId(arcVisitedPylonIdsScratch, d.id)
          ) {
            continue;
          }
          const dx = d.x - curX;
          const dy = d.y - curY;
          const distSq = dx * dx + dy * dy;
          const reach = searchRadiusPx + d.radius;
          if (Number.isFinite(reach) && reach >= 0 && Number.isFinite(distSq) && distSq <= reach * reach) {
            // Only hop to a pylon if there is at least one unvisited live engageable target within rebound radius
            if (
              findNearestLiveAsherNearPoint(
                state,
                d.x,
                d.y,
                searchRadiusPx,
                arcVisitedAsherIdsScratch,
              ) === null
            ) {
              continue;
            }
            if (
              distSq < bestPylonDistSq ||
              (distSq === bestPylonDistSq && bestPylon !== null && d.id < bestPylon.id)
            ) {
              bestPylonDistSq = distSq;
              bestPylon = d;
            }
          }
        }
      }

      if (bestAsher === null && bestPylon === null) {
        break;
      }

      const pickAsher =
        bestAsher !== null &&
        (bestPylon === null || bestAsherDistSq <= bestPylonDistSq);

      if (pickAsher && bestAsher !== null) {
        bestAsher.arcAnchorTicksLeft = 0;
        arcVisitedAsherIdsScratch.push(bestAsher.id);
        const hitX = bestAsher.x;
        const hitY = bestAsher.y;
        const dx = hitX - curX;
        const dy = hitY - curY;
        const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
        invokeExpansionApplyDamage(
          callbacks,
          state,
          bestAsher,
          arcDamage,
          arcShred,
          hitX,
          hitY,
          angle,
          'arc_chain',
          events,
          2,
        );
        if (bestAsher.hp <= 0) {
          callbacks.markAsherKilled?.();
        }
        callbacks.syncGridAdditions?.();
        events.push({
          type: 'arc_chain',
          tick: state.tick,
          fromX: curX,
          fromY: curY,
          toX: hitX,
          toY: hitY,
          damage: arcDamage,
          viaPylon: false,
          arcSource: 'conductor',
        });
        curX = hitX;
        curY = hitY;
        curIsFromPylon = false;
        hopsDone += 1;
      } else if (bestPylon !== null) {
        arcVisitedPylonIdsScratch.push(bestPylon.id);
        pylonReboundUsed = true;
        hopsLimit =
          maxTotalArcEvents !== undefined
            ? Math.min(baseMaxHops + 1, maxTotalArcEvents)
            : baseMaxHops + 1;
        events.push({
          type: 'arc_chain',
          tick: state.tick,
          fromX: curX,
          fromY: curY,
          toX: bestPylon.x,
          toY: bestPylon.y,
          damage: 0,
          viaPylon: true,
          arcSource: 'conductor',
        });
        curX = bestPylon.x;
        curY = bestPylon.y;
        curIsFromPylon = true;
        hopsDone += 1;
      }
    }
  } finally {
    clearScratchArray(arcVisitedAsherIdsScratch);
    clearScratchArray(arcVisitedPylonIdsScratch);
  }

  // Empty-hop protection: only consume cooldown and start anchor if >= 1 valid hop occurred
  if (hopsDone >= 1) {
    em.arcDischargeCooldownTicks = sanitizeInt(
      em.arcDischargeCooldownDurationTicks,
      12,
      1,
      36_000,
    );
    em.lastArcDischargeTick = state.tick;
    if (startAsher !== null) {
      startAsher.arcAnchorTicksLeft = 0;
    }
  }

  return hopsDone;
}

function findOldestLivingEmberCarrier(state: SimState, excludeAsherId: number): Asher | null {
  let oldest: Asher | null = null;
  let oldestRemTicks = Number.POSITIVE_INFINITY;
  let oldestAttachTick = Number.POSITIVE_INFINITY;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    const aCharges = sanitizeInt(a.emberChargeCount, 0, 0, 100);
    if (a.id === excludeAsherId || a.hp <= 0 || aCharges <= 0) {
      continue;
    }
    const rawRem = a.emberChargeTicksLeft;
    const rem =
      rawRem !== undefined && Number.isFinite(rawRem) ? rawRem : Number.POSITIVE_INFINITY;
    const rawAtt = a.emberLastAttachTick;
    const att = rawAtt !== undefined && Number.isFinite(rawAtt) ? rawAtt : -999;
    if (
      rem < oldestRemTicks ||
      (rem === oldestRemTicks &&
        (att < oldestAttachTick || (att === oldestAttachTick && oldest !== null && a.id < oldest.id)))
    ) {
      oldestRemTicks = rem;
      oldestAttachTick = att;
      oldest = a;
    }
  }
  return oldest;
}

function attachEmberChargeToTarget(
  state: SimState,
  target: Asher,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  detonateOriginX?: number,
  detonateOriginY?: number,
): boolean {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasEmberDetonator !== true ||
    !isAsherEngageable(target, state.tick)
  ) {
    return false;
  }
  const attachCd = getEffectiveEmberAttachCooldownTicks(state);
  const maxGlobal = sanitizeInt(em.emberMaxGlobalCharges, 40, 1, 10_000);
  const maxPerTarget = sanitizeInt(em.emberMaxChargesPerTarget, 4, 1, 100);
  const rawLastAttach = target.emberLastAttachTick;
  const lastAttach =
    rawLastAttach !== undefined && Number.isFinite(rawLastAttach) ? rawLastAttach : -999;
  if (state.tick - lastAttach < attachCd) {
    return false;
  }
  let globalCount = sanitizeInt(em.globalEmberChargeCount, 0, 0, 10_000);
  if (globalCount >= maxGlobal) {
    // At global cap (40): evict 1 charge from oldest carrier (lowest remaining ticks, tie-break lowest attach tick, then lowest id)
    const oldest = findOldestLivingEmberCarrier(state, target.id);
    if (oldest === null) {
      return false;
    }
    const nextOldestCount = Math.max(0, sanitizeInt(oldest.emberChargeCount, 0, 0, 100) - 1);
    oldest.emberChargeCount = nextOldestCount;
    if (nextOldestCount <= 0) {
      oldest.emberChargeTicksLeft = 0;
    }
    globalCount = Math.max(0, globalCount - 1);
    em.globalEmberChargeCount = globalCount;
  }

  const nextCharges = sanitizeInt(target.emberChargeCount, 0, 0, 100) + 1;
  target.emberChargeCount = nextCharges;
  target.emberChargeTicksLeft = sanitizeInt(em.emberChargeDurationTicks, 360, 1, 36_000);
  target.emberLastAttachTick = state.tick;
  em.globalEmberChargeCount = globalCount + 1;
  if (nextCharges >= maxPerTarget) {
    detonateEmberTarget(state, target, events, callbacks, detonateOriginX, detonateOriginY);
  }
  return true;
}

function findEmberTransferTarget(
  state: SimState,
  deadAsher: Asher,
  originX = deadAsher.x,
  originY = deadAsher.y,
): Asher | null {
  const em = state.expansionMods;
  if (em === undefined) {
    return null;
  }
  const attachCd = getEffectiveEmberAttachCooldownTicks(state);
  const maxPerTarget = sanitizeInt(em.emberMaxChargesPerTarget, 4, 1, 100);
  let best: Asher | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    const aCharges = sanitizeInt(a.emberChargeCount, 0, 0, 100);
    const rawLastAttach = a.emberLastAttachTick;
    const aLastAttach =
      rawLastAttach !== undefined && Number.isFinite(rawLastAttach) ? rawLastAttach : -999;
    if (
      a.id === deadAsher.id ||
      !isAsherEngageable(a, state.tick) ||
      aCharges >= maxPerTarget ||
      state.tick - aLastAttach < attachCd
    ) {
      continue;
    }
    const dx = a.x - originX;
    const dy = a.y - originY;
    const distSq = dx * dx + dy * dy;
    const reach = EMBER_TRANSFER_RADIUS_PX + a.radius;
    if (distSq <= reach * reach) {
      if (
        distSq < bestDistSq ||
        (distSq === bestDistSq && best !== null && a.id < best.id)
      ) {
        bestDistSq = distSq;
        best = a;
      }
    }
  }
  return best;
}

function plantArcAnchorOnAsher(state: SimState, target: Asher): void {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasArcConductor !== true ||
    !isAsherEngageable(target, state.tick) ||
    em.lastArcDischargeTick === state.tick
  ) {
    return;
  }
  target.arcAnchorTicksLeft = sanitizeInt(em.arcAnchorDurationTicks, 270, 1, 36_000);
  target.arcAnchorAttachedTick = state.tick;
  const maxAnchors = sanitizeInt(em.arcMaxGlobalAnchors, 8, 1, 100);
  let anchoredCount = 0;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.hp > 0 && (a.arcAnchorTicksLeft ?? 0) > 0) {
      anchoredCount += 1;
    }
  }
  while (anchoredCount > maxAnchors) {
    let oldest: Asher | null = null;
    let oldestTick = Number.POSITIVE_INFINITY;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.id === target.id || !(a.hp > 0) || !((a.arcAnchorTicksLeft ?? 0) > 0)) {
        continue;
      }
      const rawT = a.arcAnchorAttachedTick;
      const t = rawT !== undefined && Number.isFinite(rawT) ? rawT : -999;
      if (t < oldestTick || (t === oldestTick && oldest !== null && a.id < oldest.id)) {
        oldestTick = t;
        oldest = a;
      }
    }
    if (oldest === null) {
      break;
    }
    oldest.arcAnchorTicksLeft = 0;
    anchoredCount -= 1;
  }
}

function findArcTransferTarget(
  state: SimState,
  deadAsher: Asher,
  originX = deadAsher.x,
  originY = deadAsher.y,
): Asher | null {
  let bestUnanchored: Asher | null = null;
  let bestUnanchoredDistSq = Number.POSITIVE_INFINITY;
  let bestAny: Asher | null = null;
  let bestAnyDistSq = Number.POSITIVE_INFINITY;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.id === deadAsher.id || !isAsherEngageable(a, state.tick)) {
      continue;
    }
    const dx = a.x - originX;
    const dy = a.y - originY;
    const distSq = dx * dx + dy * dy;
    const reach = ARC_TRANSFER_RADIUS_PX + a.radius;
    if (distSq <= reach * reach) {
      if (!((a.arcAnchorTicksLeft ?? 0) > 0)) {
        if (
          distSq < bestUnanchoredDistSq ||
          (distSq === bestUnanchoredDistSq && bestUnanchored !== null && a.id < bestUnanchored.id)
        ) {
          bestUnanchoredDistSq = distSq;
          bestUnanchored = a;
        }
      }
      if (
        distSq < bestAnyDistSq ||
        (distSq === bestAnyDistSq && bestAny !== null && a.id < bestAny.id)
      ) {
        bestAnyDistSq = distSq;
        bestAny = a;
      }
    }
  }
  return bestUnanchored ?? bestAny;
}

function detonateFuelAirBurnZone(
  state: SimState,
  zoneIndex: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  triggerAsherId?: number,
  triggerOriginX?: number,
  triggerOriginY?: number,
): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasScorchFuelAir !== true) {
    return false;
  }
  const maxPerTick = sanitizeInt(
    em.fuelAirMaxDetonationsPerTick,
    FUEL_AIR_CFG.maxDetonationsPerTick,
    1,
    50,
  );
  const usedThisTick = sanitizeInt(em.fuelAirDetonationsThisTick ?? 0, maxPerTick, 0, 1_000);
  if (!(usedThisTick < maxPerTick)) {
    return false;
  }
  const zone: BurnZone | undefined = state.burnZones[zoneIndex];
  if (zone === undefined) {
    return false;
  }

  state.burnZones.splice(zoneIndex, 1);
  em.fuelAirDetonationsThisTick = usedThisTick + 1;

  const remainingTicks = sanitizeFinite(zone.remainingTicks, 0, 0, 36_000);
  const zoneDps = sanitizeFinite(zone.dps, 0, 0, 1_000_000);
  const zoneRadius = sanitizeFinite(zone.radius, 0, 0, 10_000);
  const remainingSec = remainingTicks / TICK_RATE;
  const remainingTotalBurn = zoneDps * remainingSec;
  const radiusMult = sanitizeFinite(em.fuelAirBlastRadiusMult, FUEL_AIR_CFG.blastRadiusMultiplier, 0.1, 10);
  const maxRadiusPx = sanitizeFinite(em.fuelAirMaxBlastRadiusPx, FUEL_AIR_CFG.maxBlastRadiusPx, 1, 10_000);
  const blastRadius = Math.min(maxRadiusPx, zoneRadius * radiusMult);

  const burnRatio = sanitizeFinite(em.fuelAirRemainingBurnRatio, FUEL_AIR_CFG.remainingBurnDamageRatio, 0, 100);
  const flatBonus = sanitizeFinite(em.fuelAirFlatBonusDamage, FUEL_AIR_CFG.flatBonusDamage, 0, 1_000_000);
  const minCap = sanitizeFinite(em.fuelAirMinDamageCap, FUEL_AIR_CFG.minDamageCap, 1, 1_000_000);
  const baseCapMult = sanitizeFinite(em.fuelAirMaxBaseDamageCapMult, FUEL_AIR_CFG.maxBaseDamageCapMult, 0.1, 100);
  const specDmg = getUninflatedVolleyBaseDamage(state);
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const damageCap = Math.min(minCap, Math.max(95, specDmg * baseCapMult));
  const preTuningRemainingBurn =
    zone.dpsIncludesTuning === true && tuningMult > 0
      ? remainingTotalBurn / tuningMult
      : remainingTotalBurn;
  // [SPOT-03] Scale flatBonus by remaining zone life fraction & cap relative to remaining burn so dying/micro zones cannot explode 254x;
  // for slow-cadence delayed_mortar shells (0.86s-1.33s), floor flatFrac >= 0.70 with an 8x burn cap so 2nd-shell detonations stay net-positive.
  const isDelayedMortar = state.turret.spec.delivery === 'delayed_mortar';
  const lifeFrac =
    zone.maxTicks > 0 ? clamp(sanitizeFinite(zone.remainingTicks / zone.maxTicks, 1, 0, 1), 0, 1) : 1;
  const flatFrac = isDelayedMortar ? Math.max(0.7, lifeFrac) : lifeFrac;
  const flatCapMult = isDelayedMortar ? 8.0 : 2.5;
  const scaledFlat = Math.min(flatBonus * flatFrac, preTuningRemainingBurn * flatCapMult);
  const blastDamage = Math.min(preTuningRemainingBurn * burnRatio + scaledFlat, damageCap) * tuningMult;
  const armorShred = clamp(sanitizeFinite(em.fuelAirArmorShred, FUEL_AIR_CFG.armorShred, 0, 1), 0, 1);

  const hasTriggerOrigin =
    triggerAsherId !== undefined &&
    triggerOriginX !== undefined &&
    triggerOriginY !== undefined;

  let hitCount = 0;
  const eventsStart = events.length;
  clearScratchArray(fuelAirTargetsScratch);
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const other = ashers[i]!;
      const lastHit = other.lastFuelAirHitTick;
      if (
        !isAsherEngageable(other, state.tick) ||
        (lastHit !== undefined && lastHit >= 0 && state.tick - lastHit < FUEL_AIR_TARGET_COOLDOWN_TICKS)
      ) {
        continue;
      }
      const dx = other.x - zone.x;
      const dy = other.y - zone.y;
      const reach = blastRadius + other.radius;
      const reachSq = reach * reach;
      let inRange = dx * dx + dy * dy <= reachSq;
      if (!inRange && hasTriggerOrigin && other.id === triggerAsherId) {
        const tdx = triggerOriginX - zone.x;
        const tdy = triggerOriginY - zone.y;
        inRange = tdx * tdx + tdy * tdy <= reachSq;
      }
      if (inRange) {
        fuelAirTargetsScratch.push(other);
      }
    }
    if (fuelAirTargetsScratch.length > 1) {
      fuelAirTargetsScratch.sort(compareAshersById);
    }

    for (let i = 0; i < fuelAirTargetsScratch.length; i += 1) {
      const target = fuelAirTargetsScratch[i]!;
      const lastHit = target.lastFuelAirHitTick;
      if (
        !isAsherEngageable(target, state.tick) ||
        (lastHit !== undefined && lastHit >= 0 && state.tick - lastHit < FUEL_AIR_TARGET_COOLDOWN_TICKS)
      ) {
        continue;
      }
      target.lastFuelAirHitTick = state.tick;
      const dx = target.x - zone.x;
      const dy = target.y - zone.y;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      const eventsBefore = events.length;
      invokeExpansionApplyDamage(
        callbacks,
        state,
        target,
        blastDamage,
        armorShred,
        target.x,
        target.y,
        angle,
        'fuel_air_blast',
        events,
        2,
      );
      if (events.length > eventsBefore && events[eventsBefore]?.type === 'hit') {
        hitCount += 1;
      }
      if (target.hp <= 0) {
        callbacks.markAsherKilled?.();
      }
      callbacks.syncGridAdditions?.();
    }
  } finally {
    clearScratchArray(fuelAirTargetsScratch);
  }

  events.push({
    type: 'fuel_air_blast',
    tick: state.tick,
    x: zone.x,
    y: zone.y,
    radiusPx: blastRadius,
    damage: blastDamage,
    hitCount,
    eventSpan: events.length - eventsStart,
  });

  return true;
}

function triggerFuelAirForCircleOverlap(
  state: SimState,
  cx: number,
  cy: number,
  overlapRadiusPx: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  triggerAsherId?: number,
  triggerOriginX?: number,
  triggerOriginY?: number,
): boolean {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasScorchFuelAir !== true ||
    state.burnZones.length === 0
  ) {
    return false;
  }
  const maxPerTick = sanitizeInt(
    em.fuelAirMaxDetonationsPerTick,
    FUEL_AIR_CFG.maxDetonationsPerTick,
    1,
    50,
  );
  const usedThisTick = sanitizeInt(em.fuelAirDetonationsThisTick ?? 0, maxPerTick, 0, 1_000);
  if (!(usedThisTick < maxPerTick)) {
    return false;
  }

  const defaultGraceTicks = Math.round(FUEL_AIR_CFG.armingGraceSec * TICK_RATE);
  const graceTicks = sanitizeInt(em.fuelAirArmingGraceTicks, defaultGraceTicks, 0, 36_000);
  const radiusMult = sanitizeFinite(em.fuelAirBlastRadiusMult, FUEL_AIR_CFG.blastRadiusMultiplier, 0.1, 10);
  const maxRadiusPx = sanitizeFinite(em.fuelAirMaxBlastRadiusPx, FUEL_AIR_CFG.maxBlastRadiusPx, 1, 10_000);
  let bestIdx = -1;
  let bestId = Number.POSITIVE_INFINITY;
  const zones = state.burnZones;
  for (let i = 0; i < zones.length; i += 1) {
    const z = zones[i]!;
    const zRem = sanitizeFinite(z.remainingTicks, 0, 0, 36_000);
    const zRadius = sanitizeFinite(z.radius, 0, 0, 10_000);
    const zDps = sanitizeFinite(z.dps, 0, 0, 1_000_000);
    if (
      zRem <= 0 ||
      zRadius <= 0 ||
      zDps <= 0 ||
      !Number.isFinite(z.x) ||
      !Number.isFinite(z.y)
    ) {
      continue;
    }
    const age = state.tick - (z.createdAtTick ?? 0);
    if (!(age >= graceTicks)) {
      continue;
    }
    const dx = cx - z.x;
    const dy = cy - z.y;
    const reach = zRadius + overlapRadiusPx;
    if (dx * dx + dy * dy <= reach * reach) {
      const blastRadius = Math.min(maxRadiusPx, zRadius * radiusMult);
      if (
        !hasFuelAirEligibleAsherInRadius(
          state,
          z.x,
          z.y,
          blastRadius,
          triggerAsherId,
          triggerOriginX,
          triggerOriginY,
        )
      ) {
        continue;
      }
      if (z.id < bestId) {
        bestId = z.id;
        bestIdx = i;
      }
    }
  }
  if (bestIdx < 0) {
    return false;
  }
  return detonateFuelAirBurnZone(
    state,
    bestIdx,
    events,
    callbacks,
    triggerAsherId,
    triggerOriginX,
    triggerOriginY,
  );
}

export function checkMortarFuelAirDetonationExpansion(
  state: SimState,
  tx: number,
  ty: number,
  blastRadius: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): boolean {
  return triggerFuelAirForCircleOverlap(state, tx, ty, blastRadius, events, callbacks);
}

function hasActiveShackleForAsher(
  shackles: readonly PainShackleLink[] | undefined,
  asherId: number,
): boolean {
  if (!Array.isArray(shackles) || shackles.length === 0) {
    return false;
  }
  for (let i = 0; i < shackles.length; i += 1) {
    const link = shackles[i]!;
    if (link.remainingTicks > 0 && (link.aId === asherId || link.bId === asherId)) {
      return true;
    }
  }
  return false;
}

function handlePainShackleMainHit(
  state: SimState,
  target: Asher,
  rawHitDamage: number,
  isCrit: boolean,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  originX = target.x,
  originY = target.y,
  sourceProjectile?: Projectile,
  clampedAppliedDamage?: number,
  isSecondaryPierceHit = false,
  critMultApplied?: number,
): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasPainShackle !== true) {
    return;
  }

  const linkTimeout = sanitizeInt(em.shackleLinkTimeoutTicks, 150, 1, 36_000);
  const linkMaxDistPx =
    sanitizeFinite(em.shackleLinkMaxDistRoadUnits, 240, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const durationTicks = sanitizeInt(em.shackleDurationTicks, 360, 1, 36_000);
  const maxActiveLinks = sanitizeInt(em.shackleMaxActiveLinks, 3, 1, 50);
  const sourceVolleyId =
    sourceProjectile !== undefined ? Math.max(0, Math.trunc(sourceProjectile.volleyId ?? 0)) : 0;
  // Distinguish tidereel outbound vs delayed 140% return leg so same-leg multi-hits stay
  // blocked while the delayed return pass transfers normally after cooldown (2477f4bf #1).
  const sourcePassKey =
    sourceVolleyId > 0
      ? sourceProjectile?.bladePhase === 'return'
        ? -sourceVolleyId
        : sourceVolleyId
      : 0;

  // Create or refresh link between previous target and current engageable target.
  // Pierced/secondary hits (piercedBeforeHit > 0 || hadPriorHit) MUST NOT sever/thrash
  // an existing active shackle on either endpoint (a12180df D1) while still allowing
  // unlinked 2-target piercing shots to establish an initial link (preserving R48-D2).
  if (isAsherEngageable(target, state.tick)) {
    const prevId = sanitizeInt(em.lastShackleTargetId, 0, 0, Number.MAX_SAFE_INTEGER);
    const prevTick =
      em.lastShackleHitTick !== undefined && Number.isFinite(em.lastShackleHitTick)
        ? Math.trunc(em.lastShackleHitTick)
        : -1;
    const prevVolleyId = Math.trunc(em.lastShackleVolleyId ?? -1);
    const isSameVolleySplitHit = sourceVolleyId > 0 && prevVolleyId === sourceVolleyId;
    const isNonOverwritingHit =
      isSecondaryPierceHit || isSameVolleySplitHit || sourceProjectile?.isSplitSideBeam === true;
    let createdNewLink = false;
    if (
      prevId > 0 &&
      prevId !== target.id &&
      prevTick >= 0 &&
      state.tick - prevTick <= linkTimeout
    ) {
      const prevAsher = findLiveAsherById(state, prevId);
      if (prevAsher !== null && isAsherEngageable(prevAsher, state.tick)) {
        const dx = originX - prevAsher.x;
        const dy = originY - prevAsher.y;
        if (dx * dx + dy * dy <= linkMaxDistPx * linkMaxDistPx + 1e-9) {
          pruneDeadPainShackles(state);
          const shackles = getOrInitPainShackles(state);
          let existing: PainShackleLink | null = null;
          for (let i = 0; i < shackles.length; i += 1) {
            const link = shackles[i]!;
            if (
              (link.aId === prevAsher.id && link.bId === target.id) ||
              (link.aId === target.id && link.bId === prevAsher.id)
            ) {
              existing = link;
              break;
            }
          }
          if (existing !== null) {
            existing.remainingTicks = durationTicks;
            existing.maxTicks = durationTicks;
          } else if (
            !isNonOverwritingHit ||
            (!hasActiveShackleForAsher(shackles, prevAsher.id) &&
              !hasActiveShackleForAsher(shackles, target.id))
          ) {
            // Preserve remaining 4-tick (0.07s) cooldown across link replacement / dead-endpoint pruning
            // so multi-pellet volleys or deep-pierce ashlance hitting A->B->C cannot reset cooldownTicksLeft to 0.
            let inheritedCooldownTicks = 0;
            for (let i = 0; i < shackles.length; i += 1) {
              const link = shackles[i]!;
              if (
                link.aId === prevAsher.id ||
                link.bId === prevAsher.id ||
                link.aId === target.id ||
                link.bId === target.id
              ) {
                const remCd = sanitizeInt(
                  link.cooldownTicksLeft ?? 0,
                  PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS,
                  0,
                  36_000,
                );
                if (remCd > inheritedCooldownTicks) {
                  inheritedCooldownTicks = remCd;
                }
              }
            }
            const pRecv = prevAsher.lastPainShackleTransferTick;
            if (pRecv !== undefined && Number.isFinite(pRecv) && pRecv >= 0) {
              const rem = PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS - (state.tick - pRecv);
              if (rem > inheritedCooldownTicks) inheritedCooldownTicks = rem;
            }
            const pSend = prevAsher.lastPainShackleSourceTick;
            if (pSend !== undefined && Number.isFinite(pSend) && pSend >= 0) {
              const rem = PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS - (state.tick - pSend);
              if (rem > inheritedCooldownTicks) inheritedCooldownTicks = rem;
            }
            const tRecv = target.lastPainShackleTransferTick;
            if (tRecv !== undefined && Number.isFinite(tRecv) && tRecv >= 0) {
              const rem = PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS - (state.tick - tRecv);
              if (rem > inheritedCooldownTicks) inheritedCooldownTicks = rem;
            }
            const tSend = target.lastPainShackleSourceTick;
            if (tSend !== undefined && Number.isFinite(tSend) && tSend >= 0) {
              const rem = PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS - (state.tick - tSend);
              if (rem > inheritedCooldownTicks) inheritedCooldownTicks = rem;
            }
            // Enforce max 1 active pain shackle per enemy (prune any existing link containing either endpoint)
            let write = 0;
            for (let i = 0; i < shackles.length; i += 1) {
              const link = shackles[i]!;
              if (
                link.aId === prevAsher.id ||
                link.bId === prevAsher.id ||
                link.aId === target.id ||
                link.bId === target.id
              ) {
                continue;
              }
              shackles[write] = link;
              write += 1;
            }
            shackles.length = write;
            while (shackles.length >= maxActiveLinks) {
              let oldestIdx = 0;
              let oldestId = shackles[0]!.id;
              for (let i = 1; i < shackles.length; i += 1) {
                if (shackles[i]!.id < oldestId) {
                  oldestId = shackles[i]!.id;
                  oldestIdx = i;
                }
              }
              shackles.splice(oldestIdx, 1);
            }
            const linkId = state.nextEntityId;
            state.nextEntityId += 1;
            const sameVolley =
              prevTick === state.tick || (sourceVolleyId > 0 && prevVolleyId === sourceVolleyId);
            const initialCooldownTicks = sanitizeInt(
              sameVolley
                ? Math.max(inheritedCooldownTicks, PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS)
                : inheritedCooldownTicks,
              PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS,
              0,
              36_000,
            );
            shackles.push({
              id: linkId,
              aId: prevAsher.id,
              bId: target.id,
              remainingTicks: durationTicks,
              maxTicks: durationTicks,
              cooldownTicksLeft: initialCooldownTicks,
            });
            createdNewLink = true;
          }
        }
      }
    }
    const isPrimaryCenterHit = !isSecondaryPierceHit && sourceProjectile?.isSplitSideBeam !== true;
    if (
      isPrimaryCenterHit ||
      createdNewLink ||
      prevId <= 0 ||
      prevTick < 0 ||
      state.tick - prevTick > linkTimeout
    ) {
      em.lastShackleTargetId = target.id;
      em.lastShackleHitTick = state.tick;
      em.lastShackleVolleyId = sourceVolleyId > 0 ? sourceVolleyId : -1;
    }
  }

  // Damage propagation across all active shackles involving target.id (even if this hit killed target)
  const shackles = state.painShackles;
  if (!Array.isArray(shackles) || shackles.length === 0) {
    return;
  }

  clearScratchArray(shacklePartnerIdsScratch);
  clearScratchArray(shackleActiveLinksScratch);
  try {
    for (let i = 0; i < shackles.length; i += 1) {
      const link = shackles[i]!;
      if (
        !Number.isFinite(link.remainingTicks) ||
        link.remainingTicks <= 0 ||
        !((link.cooldownTicksLeft ?? 0) <= 0) ||
        (sourcePassKey !== 0 && link.lastTransferVolleyId === sourcePassKey)
      ) {
        continue;
      }
      if (link.aId === target.id) {
        shacklePartnerIdsScratch.push(link.bId);
        shackleActiveLinksScratch.push(link);
      } else if (link.bId === target.id) {
        shacklePartnerIdsScratch.push(link.aId);
        shackleActiveLinksScratch.push(link);
      }
    }

    if (
      shacklePartnerIdsScratch.length > 0 &&
      rawHitDamage > 0 &&
      (clampedAppliedDamage === undefined || clampedAppliedDamage > 0)
    ) {
      const rawPreCrit = isCrit
        ? rawHitDamage / resolveAppliedCritMult(state, critMultApplied ?? sourceProjectile?.critMultApplied)
        : rawHitDamage;
      const shackleDirectMult = sanitizeFinite(em.shackleDirectDamageMult, 0.98, 0.05, 10);
      const shackleTaxInv = shackleDirectMult < 1 ? 1 / shackleDirectMult : 1;
      const taxRestoredPreCrit = shackleTaxInv > 1 ? rawPreCrit * shackleTaxInv : rawPreCrit;
      const specDmg = getUninflatedTurretBaseDamage(state);
      const volleySpecDmg = getUninflatedPelletBaseDamage(state);
      const rawSplitInv = specDmg > 0 && volleySpecDmg > specDmg ? volleySpecDmg / specDmg : 1;
      let volleyAlreadySplitBoosted = false;
      if (rawSplitInv > 1 && sourceVolleyId > 0 && Array.isArray(em.shackleSplitBoostVolleyIds)) {
        const boostIds = em.shackleSplitBoostVolleyIds;
        for (let bi = 0; bi < boostIds.length; bi += 1) {
          if (boostIds[bi] === sourceVolleyId) {
            volleyAlreadySplitBoosted = true;
            break;
          }
        }
      }
      const canUseSplitInv = rawSplitInv > 1 && !volleyAlreadySplitBoosted;
      const splitInv = canUseSplitInv ? rawSplitInv : 1;
      const splitRestoredPreCrit = splitInv > 1 ? taxRestoredPreCrit * splitInv : taxRestoredPreCrit;
      const effectivePreCrit =
        clampedAppliedDamage !== undefined
          ? Math.min(splitRestoredPreCrit, Math.max(0, clampedAppliedDamage))
          : splitRestoredPreCrit;
      const shackleProcNorm = getChargeReleaseCooldownProcNorm(
        state,
        PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS,
      );
      const normalizedPreCrit =
        shackleProcNorm < 1 ? effectivePreCrit * shackleProcNorm : effectivePreCrit;
      const capMult = sanitizeFinite(em.shackleMaxBaseDamageCapMult, 2.0, 0.1, 100);
      const cappedPreCrit =
        volleySpecDmg > 0 ? Math.min(normalizedPreCrit, volleySpecDmg * capMult) : normalizedPreCrit;
      const normalRatio = clamp(sanitizeFinite(em.shackleTransferRatio, 0.4, 0, 2), 0, 2);
      const bossRatio = clamp(
        sanitizeFinite(em.shackleBossTransferRatio, 0.35, 0, 2),
        0,
        2,
      );

      const sourceLastSend = target.lastPainShackleSourceTick;
      const sourceOnCooldown =
        sourceLastSend !== undefined &&
        sourceLastSend >= 0 &&
        state.tick - sourceLastSend < PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS;
      const sourceX = originX;
      const sourceY = originY;
      for (let i = 0; i < shacklePartnerIdsScratch.length; i += 1) {
        if (sourceOnCooldown) {
          break;
        }
        const partner = findLiveAsherById(state, shacklePartnerIdsScratch[i]!);
        if (partner === null || !isAsherEngageable(partner, state.tick)) {
          continue;
        }
        const partnerLastRecv = partner.lastPainShackleTransferTick;
        if (
          partnerLastRecv !== undefined &&
          partnerLastRecv >= 0 &&
          state.tick - partnerLastRecv < PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS
        ) {
          continue;
        }
        const ratio = partner.isBoss ? bossRatio : normalRatio;
        const transferDmg = cappedPreCrit * ratio;
        if (!(transferDmg > 0)) {
          continue;
        }
        shackleActiveLinksScratch[i]!.cooldownTicksLeft = PAIN_SHACKLE_TRANSFER_COOLDOWN_TICKS;
        if (sourcePassKey !== 0) {
          shackleActiveLinksScratch[i]!.lastTransferVolleyId = sourcePassKey;
        }
        partner.lastPainShackleTransferTick = state.tick;
        target.lastPainShackleSourceTick = state.tick;
        if (splitInv > 1 && sourceVolleyId > 0) {
          const boostIds = Array.isArray(em.shackleSplitBoostVolleyIds)
            ? em.shackleSplitBoostVolleyIds
            : (em.shackleSplitBoostVolleyIds = []);
          let foundBoost = false;
          for (let bi = 0; bi < boostIds.length; bi += 1) {
            if (boostIds[bi] === sourceVolleyId) {
              foundBoost = true;
              break;
            }
          }
          if (!foundBoost) {
            if (boostIds.length < 8) {
              boostIds.push(sourceVolleyId);
            } else {
              let oldestIdx = 0;
              let oldestId = Number.MAX_SAFE_INTEGER;
              for (let bi = 0; bi < boostIds.length; bi += 1) {
                const id = boostIds[bi] ?? -1;
                if (id < oldestId) {
                  oldestId = id;
                  oldestIdx = bi;
                }
              }
              boostIds[oldestIdx] = sourceVolleyId;
            }
          }
        }
        const hitX = partner.x;
        const hitY = partner.y;
        const dx = hitX - sourceX;
        const dy = hitY - sourceY;
        const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
        const shackleArmorShred = clamp(
          sanitizeFinite(em.shackleArmorShred, 0.65, 0, 1),
          0,
          1,
        );
        invokeExpansionApplyDamage(
          callbacks,
          state,
          partner,
          transferDmg,
          shackleArmorShred,
          hitX,
          hitY,
          angle,
          'arc_chain',
          events,
          2,
        );
        if (partner.hp <= 0) {
          callbacks.markAsherKilled?.();
        }
        callbacks.syncGridAdditions?.();
        events.push({
          type: 'arc_chain',
          tick: state.tick,
          fromX: sourceX,
          fromY: sourceY,
          toX: hitX,
          toY: hitY,
          damage: transferDmg,
          viaPylon: false,
          arcSource: 'shackle',
        });
      }
    }
  } finally {
    clearScratchArray(shacklePartnerIdsScratch);
    clearScratchArray(shackleActiveLinksScratch);
  }

  pruneDeadPainShackles(state);
}

function collectBulwarkSemicircleTargets(
  state: SimState,
  originX: number,
  originY: number,
  radiusPx: number,
): number {
  clearScratchArray(bulwarkTargetsScratch);
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a, state.tick)) {
      continue;
    }
    const dx = a.x - originX;
    const dy = a.y - originY;
    const reach = radiusPx + a.radius;
    if (a.y <= originY + a.radius + 1e-9 && dx * dx + dy * dy <= reach * reach + 1e-9) {
      bulwarkTargetsScratch.push(a);
    }
  }
  return bulwarkTargetsScratch.length;
}

function executeKineticBulwarkSlam(
  state: SimState,
  em: ExpansionCardModifiers,
  cycleAbsorbedRaw: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  compactDeadAshers: boolean,
  barrierCostToDeduct = 0,
  clearAbsorbedAccum = false,
): boolean {
  const radiusPx =
    sanitizeFinite(em.bulwarkSlamRadiusRoadUnits, 225, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const originX = state.turret.x;
  const originY = state.world.defenseLineY;

  // 7e5e8190 F8: pre-scan semicircle for >=1 live engageable target BEFORE spending barrier,
  // burning 2.80s CD, or emitting bulwark_slam, preventing phantom hitCount:0 slams.
  if (collectBulwarkSemicircleTargets(state, originX, originY, radiusPx) === 0) {
    return false;
  }

  if (barrierCostToDeduct > 0) {
    const curBar = sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, 1_000_000);
    state.cardMods.ventBarrierHp = Math.max(0, round2(curBar - barrierCostToDeduct));
  }

  const cap = sanitizeFinite(em.bulwarkMaxCycleAbsorbCap, 36, 0, 1_000_000);
  const threshold = sanitizeFinite(em.bulwarkAbsorbThreshold, 14, 0.1, 1_000_000);
  const cycleAbsorbed = Math.min(Math.max(0, cycleAbsorbedRaw), cap);

  em.bulwarkCooldownTicks = sanitizeInt(em.bulwarkCooldownResetTicks, 168, 1, 36_000);
  em.bulwarkActiveVentTicks = 0;
  if (clearAbsorbedAccum) {
    em.bulwarkAbsorbedAccum = 0;
  }

  const scale = clamp(cycleAbsorbed / threshold, 0, 1);
  const baseDmg = sanitizeFinite(em.bulwarkBaseDamage, 40, 0, 1_000_000);
  const dmgPerAbsorbed = sanitizeFinite(em.bulwarkDamagePerAbsorbed, 1.2, 0, 100);
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const slamDamage = (baseDmg * scale + cycleAbsorbed * dmgPerAbsorbed) * tuningMult;
  const armorShred = clamp(sanitizeFinite(em.bulwarkArmorShred, 0.45, 0, 1), 0, 1);
  const snareKbMult =
    sanitizeFinite(state.cardMods.snareKnockbackMult, 1, 0, 100) *
    getGlobalKnockbackMultExpansion(state);
  const rawKbPx =
    sanitizeFinite(em.bulwarkKnockbackRoadUnits, 92, 0, 10_000) *
    ROAD_TO_WORLD_SCALE *
    scale *
    snareKbMult;
  const resistBypass = clamp(
    sanitizeFinite(em.bulwarkKbResistBypassRatio, 0.5, 0, 1),
    0,
    1,
  );

  clearScratchArray(bulwarkKbEntriesScratch);
  const sideKillsBeforeBulwark = expansionSideKillSeq;
  let hitCount = 0;
  let kbUsedCount = 0;
  let anyKilled = false;
  try {
    if (bulwarkTargetsScratch.length > 1) {
      bulwarkTargetsScratch.sort(compareAshersById);
    }

    for (let i = 0; i < bulwarkTargetsScratch.length; i += 1) {
      const target = bulwarkTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) {
        continue;
      }
      const dx = target.x - originX;
      const dy = target.y - originY;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      invokeExpansionApplyDamage(
        callbacks,
        state,
        target,
        slamDamage,
        armorShred,
        target.x,
        target.y,
        angle,
        'bulwark_slam',
        events,
        2,
      );
      hitCount += 1;
      if (target.hp <= 0) {
        anyKilled = true;
        callbacks.markAsherKilled?.();
      } else if (rawKbPx > 0 && !isAsherInvulnerable(target)) {
        const kbResist = clamp(sanitizeFinite(target.kbResist, 0, 0, 1), 0, 1);
        const effKb = rawKbPx * (1 - (1 - resistBypass) * kbResist);
        if (effKb > 0) {
          let entry = bulwarkKbEntryPool[kbUsedCount];
          if (entry === undefined) {
            entry = { asher: target, pushPx: effKb };
            bulwarkKbEntryPool[kbUsedCount] = entry;
          } else {
            entry.asher = target;
            entry.pushPx = effKb;
          }
          bulwarkKbEntriesScratch[kbUsedCount] = entry;
          kbUsedCount += 1;
        }
      }
    }

    if (kbUsedCount > 0) {
      bulwarkKbEntriesScratch.length = kbUsedCount;
      callbacks.applyImmediateCustomKnockback?.(state, bulwarkKbEntriesScratch, true);
    }
  } finally {
    clearScratchArray(bulwarkTargetsScratch);
    clearScratchArray(bulwarkKbEntriesScratch);
    for (let i = 0; i < kbUsedCount; i += 1) {
      (bulwarkKbEntryPool[i]! as { asher: Asher | null }).asher = null;
    }
  }

  if (compactDeadAshers && (anyKilled || expansionSideKillSeq !== sideKillsBeforeBulwark)) {
    compactDeadAshersInPlace(state);
  }
  pruneDeadPainShackles(state);

  events.push({
    type: 'bulwark_slam',
    tick: state.tick,
    x: originX,
    y: originY,
    radiusPx,
    damage: slamDamage,
    hitCount,
  });

  return true;
}

function canGrantManualVentBarrierInTideExpansion(cm: SimState['cardMods']): boolean {
  const maxGrants = Math.trunc(
    sanitizeFinite(cm.ventBarrierMaxGrantsPerTide ?? 0, 0, 0, 1_000),
  );
  if (maxGrants <= 0) {
    return true;
  }
  const grantsUsed = Math.trunc(
    sanitizeFinite(cm.ventBarrierGrantsInTide ?? 0, 0, 0, 1_000),
  );
  return grantsUsed < maxGrants;
}

function shouldBulwarkYieldToManualVentBarrier(
  state: SimState,
  effectivePassiveCoolRate: number,
  heatBeforePassiveCool: number,
): boolean {
  const cm = state.cardMods;
  if (cm.hasManualVentBarrier !== true || cm.ventBarrierArmed !== true) {
    return false;
  }
  if (!canGrantManualVentBarrierInTideExpansion(cm)) {
    return false;
  }
  const grant = sanitizeFinite(cm.ventBarrierGrant, 0, 0, 1_000_000);
  const maxBar = sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000);
  if (!(grant > 0 && maxBar > 0)) {
    return false;
  }
  const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, maxBar);
  if (!(curBar < maxBar - 1e-9)) {
    return false;
  }
  if (!Number.isFinite(effectivePassiveCoolRate) || effectivePassiveCoolRate <= 1e-9) {
    return false;
  }
  const maxHeat = sanitizeFinite(
    state.turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  if (!(maxHeat > 0)) {
    return false;
  }
  const curHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
  const prevHeat = sanitizeFinite(heatBeforePassiveCool, curHeat, 0, 1_000_000);
  if (curHeat >= prevHeat - 1e-9) {
    return false;
  }
  const coolTarget = sanitizeFinite(cm.ventBarrierCoolTargetHeat, 0, 0, 100);
  const curHeatPct = (curHeat / maxHeat) * 100;
  return curHeatPct > coolTarget + 1e-9;
}

function shouldBulwarkYieldToEmberDetonator(
  state: SimState,
  em: ExpansionCardModifiers,
): boolean {
  if (em.hasEmberDetonator !== true) {
    return false;
  }
  const holdTicks = sanitizeInt(em.emberHoldFireTicks, 0, 0, 1_000_000);
  const requiredTicks = sanitizeInt(em.emberHoldFireDetonateTicks, 30, 1, 36_000);
  if (holdTicks <= 0 || holdTicks >= requiredTicks) {
    return false;
  }
  const rawGlobalEmber = em.globalEmberChargeCount ?? 0;
  const globalEmber =
    !Number.isFinite(rawGlobalEmber) || rawGlobalEmber < 0
      ? -1
      : sanitizeInt(rawGlobalEmber, 0, 0, 10_000);
  if (globalEmber === 0) {
    return false;
  }
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.hp > 0 && sanitizeInt(a.emberChargeCount, 0, 0, 100) > 0) {
      return true;
    }
  }
  return false;
}

function shouldBulwarkActiveVentYield(
  state: SimState,
  em: ExpansionCardModifiers,
  effectivePassiveCoolRate: number,
  heatBeforePassiveCool: number,
): boolean {
  return (
    shouldBulwarkYieldToManualVentBarrier(
      state,
      effectivePassiveCoolRate,
      heatBeforePassiveCool,
    ) || shouldBulwarkYieldToEmberDetonator(state, em)
  );
}

function stepBulwarkActiveVent(
  state: SimState,
  em: ExpansionCardModifiers,
  input: SimInput,
  firedThisTick: boolean,
  wantsFire: boolean,
  overheatedBeforeThrottle: boolean,
  effectivePassiveCoolRate: number,
  heatBeforePassiveCool: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): void {
  const turret = state.turret;
  const delayTicks = sanitizeInt(em.bulwarkActiveVentDelayTicks, 21, 1, 36_000);
  const barrierCost = sanitizeFinite(em.bulwarkActiveVentBarrierCost, 10, 1, 1_000_000);
  const minBarrier = Math.max(
    barrierCost,
    sanitizeFinite(em.bulwarkActiveVentMinBarrier, barrierCost, 1, 1_000_000),
  );
  const curBarrier = sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, 1_000_000);

  const canCharge =
    state.phase === 'combat' &&
    state.hp > 0 &&
    !turret.overheated &&
    !overheatedBeforeThrottle &&
    !firedThisTick &&
    !wantsFire &&
    input.holdFire === false &&
    Number.isFinite(turret.fireCooldown) &&
    turret.fireCooldown <= 1e-6 &&
    (em.bulwarkCooldownTicks ?? 0) <= 0 &&
    curBarrier >= minBarrier - 1e-9;

  if (!canCharge) {
    em.bulwarkActiveVentTicks = 0;
    return;
  }

  if (
    shouldBulwarkActiveVentYield(
      state,
      em,
      effectivePassiveCoolRate,
      heatBeforePassiveCool,
    )
  ) {
    em.bulwarkActiveVentTicks = 0;
    return;
  }

  const nextTicks = Math.min(
    delayTicks,
    sanitizeInt(em.bulwarkActiveVentTicks, 0, 0, 1_000_000) + 1,
  );
  em.bulwarkActiveVentTicks = nextTicks;

  if (nextTicks >= delayTicks) {
    executeKineticBulwarkSlam(
      state,
      em,
      barrierCost,
      events,
      callbacks,
      true,
      barrierCost,
      false,
    );
  }
}

export function onBarrierAbsorbedExpansion(
  state: SimState,
  absorbed: number,
  prevBarrier: number,
  nextBarrier: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): boolean {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasBulwarkSlam !== true ||
    state.phase !== 'combat' ||
    !(absorbed > 0)
  ) {
    return false;
  }

  const cap = sanitizeFinite(em.bulwarkMaxCycleAbsorbCap, 36, 0, 1_000_000);
  const nextAccum = Math.min(
    cap,
    round2(sanitizeFinite(em.bulwarkAbsorbedAccum, 0, 0, 1_000_000) + absorbed),
  );
  em.bulwarkAbsorbedAccum = nextAccum;

  const threshold = sanitizeFinite(em.bulwarkAbsorbThreshold, 14, 0.1, 1_000_000);
  const minShatter = sanitizeFinite(
    em.bulwarkMinShatterAbsorb > 0 ? em.bulwarkMinShatterAbsorb : 10,
    10,
    0,
    threshold,
  );
  const shattered = prevBarrier > 0 && nextBarrier <= 1e-9;
  const shatterQualifies = shattered && nextAccum >= minShatter - 1e-9;
  if (
    !((em.bulwarkCooldownTicks ?? 0) <= 0) ||
    (nextAccum < threshold - 1e-9 && !shatterQualifies)
  ) {
    return false;
  }

  if (
    !executeKineticBulwarkSlam(state, em, nextAccum, events, callbacks, false, 0, true)
  ) {
    em.bulwarkAbsorbedAccum = Math.min(nextAccum, cap);
    return false;
  }

  return true;
}

function getEmberVolleyPlantCount(em: ExpansionCardModifiers, volleyId: number): number {
  const hist = em.emberVolleyPlants;
  if (!Array.isArray(hist)) return 0;
  for (let i = 0; i + 1 < hist.length; i += 2) {
    if (hist[i] === volleyId) {
      const n = hist[i + 1] ?? 0;
      return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
    }
  }
  return 0;
}

function recordEmberVolleyPlant(em: ExpansionCardModifiers, volleyId: number): void {
  const hist = Array.isArray(em.emberVolleyPlants) ? em.emberVolleyPlants : (em.emberVolleyPlants = []);
  for (let i = 0; i + 1 < hist.length; i += 2) {
    if (hist[i] === volleyId) {
      const prev = hist[i + 1] ?? 0;
      hist[i + 1] = (Number.isFinite(prev) ? Math.max(0, Math.trunc(prev)) : 0) + 1;
      return;
    }
  }
  const maxLen = EMBER_VOLLEY_HISTORY_MAX_ENTRIES * 2;
  if (hist.length >= maxLen) {
    let oldestIdx = 0;
    let oldestId = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i + 1 < hist.length; i += 2) {
      const id = hist[i] ?? -1;
      if (id < oldestId) {
        oldestId = id;
        oldestIdx = i;
      }
    }
    hist[oldestIdx] = volleyId;
    hist[oldestIdx + 1] = 1;
    return;
  }
  hist.push(volleyId, 1);
}

export function onMainHitAsherExpansion(
  state: SimState,
  asher: Asher,
  wasAnchoredBeforeHit: boolean,
  rawHitDamage: number,
  piercedBeforeHit: number,
  isLinearOrBlade: boolean,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  emberChargesBeforeHit = 0,
  isAegisForgeShot = false,
  isCrit = false,
  isRicochetShot = false,
  hadPriorHit = false,
  sourceProjectile?: Projectile,
  preHitX?: number,
  preHitY?: number,
  clampedAppliedDamage?: number,
  hitOutcome?: ExpansionDamageOutcome,
  skipTwinBeamFilament = false,
  sourceProjWillContinuePierce = false,
  canRefundTerminalOnKill = false,
  preHitHeat?: number,
): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const hitOriginX = preHitX ?? asher.x;
  const hitOriginY = preHitY ?? asher.y;

  // #55 路肩自律哨炮: track priority target hit by main turret
  if (em.hasShoulderAutocannon === true) {
    em.lastMainHitAsherId = asher.id;
    em.lastMainHitTick = state.tick;
  }

  // #49 蓄盾重轰: Tier 0 main hits forge +4 shield per 2 hits, gated by 0.45s (27-tick) forge cooldown and maxShieldForgedPerTide (36)
  if (em.hasAegisDischarge === true && isAegisForgeShot) {
    const maxPerTide = sanitizeFinite(em.aegisMaxShieldForgedPerTide, 36, 0, 1_000_000);
    const forgedInTide = sanitizeFinite(em.aegisForgedInTide, 0, 0, 1_000_000);
    const rawForgeCd = em.aegisForgeCooldownTicks ?? 0;
    if (Number.isFinite(rawForgeCd) && rawForgeCd <= 0 && forgedInTide < maxPerTide - 1e-9) {
      const cm = state.cardMods;
      const hitsPerRefill = sanitizeInt(em.aegisHitsPerRefill, 2, 1, 50);
      const refillAmount = sanitizeFinite(em.aegisShieldRefillAmount, 4, 0, 1_000_000);
      const minMax = sanitizeFinite(em.aegisMinMaxBarrier, 36, 1, 1_000_000);
      const forgeResetTicks = sanitizeInt(em.aegisForgeCooldownResetTicks, 27, 1, 36_000);
      const counter = sanitizeInt(em.aegisHitCounter, 0, 0, 1_000) + 1;
      if (counter >= hitsPerRefill) {
        em.aegisHitCounter = 0;
        em.aegisForgeCooldownTicks = forgeResetTicks;
        cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
        const prevBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
        const allowedGrant = Math.min(refillAmount, Math.max(0, round2(maxPerTide - forgedInTide)));
        if (allowedGrant > 0) {
          const nextBar = Math.min(cm.ventBarrierMax, round2(prevBar + allowedGrant));
          const realized = round2(Math.max(0, nextBar - prevBar));
          cm.ventBarrierHp = nextBar;
          if (realized > 0) {
            em.aegisForgedInTide = round2(forgedInTide + realized);
          }
        }
      } else {
        em.aegisHitCounter = counter;
      }
    }
  }

  // #28/#29 贯脊裂隙: mark 2nd+ cumulatively pierced targets (preserving cross-bounce pierces from #28 guardrail) with rupture (+18% incoming all-source damage for 4.0s)
  const safePiercedBeforeHit = sanitizeInt(piercedBeforeHit, 0, 0, 1_000);
  const totalPiercedFromProj =
    sourceProjectile?.totalPiercedCount !== undefined
      ? sanitizeInt(sourceProjectile.totalPiercedCount, 0, 0, 1_000)
      : 0;
  const cumulativePiercedBeforeHit =
    totalPiercedFromProj > safePiercedBeforeHit ? totalPiercedFromProj : safePiercedBeforeHit;
  if (
    em.hasSkewerRupture === true &&
    isLinearOrBlade &&
    !isRicochetShot &&
    cumulativePiercedBeforeHit >= 1 &&
    isAsherEngageable(asher, state.tick)
  ) {
    asher.ruptureMarkTicksLeft = sanitizeInt(em.skewerRuptureDurationTicks, 240, 1, 36_000);
    asher.ruptureBonusRatio = Math.max(
      sanitizeFinite(asher.ruptureBonusRatio, 0, 0, 10),
      sanitizeFinite(em.skewerRuptureIncomingBonus, 0.18, 0, 10),
    );
  }

  // #32 缩膛收束套: Sabot Multi-Pierce Heat Bleed — on a primary projectile's first pierced hit
  // (piercedBeforeHit === 1, non-ricochet, non-wall-bounced, non-deployable, non-counter-salvo),
  // unconditionally consume its shot-heat bleed entitlement once and bleed 8% of that projectile's
  // actual paid shot-heat share while not overheated.
  if (
    em.hasChokeBoreSabot === true &&
    isLinearOrBlade &&
    !isRicochetShot &&
    sourceProjectile !== undefined &&
    sourceProjectile.hasWallBounced !== true &&
    piercedBeforeHit === 1
  ) {
    const paidHeatShare = sanitizeFinite(sourceProjectile.shotHeatPerProjectile, 0, 0, 1_000_000);
    sourceProjectile.shotHeatPerProjectile = undefined;
    if (!state.turret.overheated) {
      const refundRatio = clamp(
        sanitizeFinite(
          em.chokeBoreFirstPierceHeatRefundRatio,
          CHOKE_BORE_CFG.firstPierceHeatRefundRatio,
          0,
          0.5,
        ),
        0,
        0.5,
      );
      if (paidHeatShare > 0 && refundRatio > 0) {
        const rawRefund = paidHeatShare * refundRatio;
        const curHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
        const maxHeat = sanitizeFinite(
          state.turret.spec.maxHeat,
          DEFAULT_TURRET_SPEC.maxHeat,
          0,
          1_000_000,
        );
        // [R91-2] Under #07 cold_bore_burst, #32 first-pierce heat refund cannot vent inside
        // or pull turret heat down into the cold-bore band.
        const coldFloorHeat = resolveColdBoreHeatFloor(
          state.cardMods.coldBoreColdThreshold,
          maxHeat,
        );
        const refund =
          coldFloorHeat > 0
            ? curHeat <= coldFloorHeat
              ? 0
              : Math.min(rawRefund, Math.max(0, curHeat - coldFloorHeat))
            : rawRefund;
        const allowedRefund =
          refund > 0 && curHeat > 0
            ? clampExpansionHeatRefund(state, refund, curHeat, preHitHeat)
            : 0;
        if (allowedRefund > 0) {
          const cryoFloor = resolveCryoInversionHeatFloor(state);
          const minFloor = Math.max(coldFloorHeat, cryoFloor);
          state.turret.heat =
            minFloor > 0
              ? Math.min(curHeat, Math.max(minFloor, round4(curHeat - allowedRefund)))
              : Math.max(0, round4(curHeat - allowedRefund));
          const rMin = clamp(sanitizeFinite(state.turret.redlineMinRatio, 0.7, 0, 1), 0, 1);
          const rMax = clamp(sanitizeFinite(state.turret.redlineMaxRatio, 0.9, rMin, 1), rMin, 1);
          const suppressRedline =
            em.hasFurnaceOverpressure === true &&
            (state.turret.throttleTier === 3 ||
              (em.furnaceOverpressureArmed === true && (em.furnaceStacks ?? 0) > 0));
          state.turret.inRedlineZone =
            !suppressRedline &&
            isInRedlineZone(state.turret.heat, maxHeat, state.turret.overheated, rMin, rMax);
        }
      }
    }
  }

  // R67-1: #45 one-shot kill ordering parity for #28/#27/#36/#42 on dead targets
  // (applied post-kill so -15% clean-target tax & #28 non-self-buff stay intact)
  let skipEmberForDeadContagion = false;
  let skipArcTransferForDeadContagion = false;
  if (
    asher.hp <= 0 &&
    em.hasSlagContagion === true &&
    state.phase === 'combat' &&
    !hasSlagContagionFiredForAsherExpansion(state, asher.id)
  ) {
    const appliedPositive = clampedAppliedDamage === undefined || clampedAppliedDamage > 0;
    let postKillStatusAdded = false;
    if (
      em.hasSkewerRupture === true &&
      isLinearOrBlade &&
      !isRicochetShot &&
      cumulativePiercedBeforeHit >= 1 &&
      appliedPositive
    ) {
      asher.ruptureMarkTicksLeft = sanitizeInt(em.skewerRuptureDurationTicks, 240, 1, 36_000);
      asher.ruptureBonusRatio = Math.max(
        sanitizeFinite(asher.ruptureBonusRatio, 0, 0, 10),
        sanitizeFinite(em.skewerRuptureIncomingBonus, 0.18, 0, 10),
      );
      postKillStatusAdded = true;
    }
    if (isKilnDraftWindActive(em) && !isRicochetShot && appliedPositive) {
      applyKilnDraftBurnOnHit(state, em, asher);
      if ((asher.scorchBurnTicksLeft ?? 0) > 0) {
        postKillStatusAdded = true;
      }
    }
    let pendingDeadEmberCount = 0;
    let pendingDeadEmberTicks = 0;
    let emberProjQuotaUsed = 0;
    let emberVolleyId = 0;
    let emberEvictBudget = 0;
    if (
      em.hasEmberDetonator === true &&
      !isRicochetShot &&
      emberChargesBeforeHit <= 0 &&
      appliedPositive
    ) {
      emberProjQuotaUsed =
        sourceProjectile !== undefined
          ? Math.max(0, Math.trunc(sourceProjectile.emberPlantsCount ?? 0))
          : 0;
      emberVolleyId =
        sourceProjectile !== undefined
          ? Math.max(0, Math.trunc(sourceProjectile.emberVolleyId ?? 0))
          : 0;
      const emberVolleyQuotaUsed = emberVolleyId > 0 ? getEmberVolleyPlantCount(em, emberVolleyId) : 0;
      if (
        (sourceProjectile === undefined || emberProjQuotaUsed < EMBER_MAX_PLANTS_PER_PROJECTILE) &&
        (emberVolleyId <= 0 || emberVolleyQuotaUsed < EMBER_MAX_PLANTS_PER_VOLLEY)
      ) {
        const attachCd = getEffectiveEmberAttachCooldownTicks(state);
        const rawLastAttach = asher.emberLastAttachTick;
        const lastAttach =
          rawLastAttach !== undefined && Number.isFinite(rawLastAttach) ? rawLastAttach : -999;
        if (state.tick - lastAttach >= attachCd) {
          const maxGlobal = sanitizeInt(em.emberMaxGlobalCharges, 40, 1, 10_000);
          const globalCount = sanitizeInt(em.globalEmberChargeCount, 0, 0, 10_000);
          let canAttachEmber = true;
          if (globalCount >= maxGlobal) {
            if (findOldestLivingEmberCarrier(state, asher.id) === null) {
              canAttachEmber = false;
            } else {
              emberEvictBudget = 1;
            }
          }
          if (canAttachEmber) {
            pendingDeadEmberCount = 1;
            pendingDeadEmberTicks = sanitizeInt(em.emberChargeDurationTicks, 360, 1, 36_000);
            postKillStatusAdded = true;
          }
        }
      }
    }
    let pendingDeadArcTicks = 0;
    if (
      em.hasArcConductor === true &&
      !isRicochetShot &&
      !wasAnchoredBeforeHit &&
      em.lastArcDischargeTick !== state.tick &&
      appliedPositive
    ) {
      pendingDeadArcTicks = sanitizeInt(em.arcAnchorDurationTicks, 270, 1, 36_000);
      postKillStatusAdded = true;
    }
    if (postKillStatusAdded) {
      const prevLastAddedEmber = lastSlagContagionAddedEmber;
      lastSlagContagionAddedEmber = false;
      let contagionFired = false;
      let contagionAddedEmber = false;
      try {
        contagionFired = handleSlagContagionOnKill(
          state,
          asher,
          pendingDeadEmberCount,
          pendingDeadEmberTicks,
          pendingDeadArcTicks,
          events,
          callbacks,
          emberEvictBudget,
          true,
        );
        contagionAddedEmber = contagionFired && lastSlagContagionAddedEmber;
      } finally {
        lastSlagContagionAddedEmber = prevLastAddedEmber;
      }
      if (contagionFired) {
        if (pendingDeadEmberCount > 0) {
          skipEmberForDeadContagion = true;
        }
        if (pendingDeadEmberCount > 0 && contagionAddedEmber) {
          if (sourceProjectile !== undefined) {
            sourceProjectile.emberPlantsCount = emberProjQuotaUsed + 1;
          }
          if (emberVolleyId > 0) {
            recordEmberVolleyPlant(em, emberVolleyId);
          }
        }
        if (pendingDeadArcTicks > 0) {
          skipArcTransferForDeadContagion = true;
        }
      }
    }
  }

  // #36 埋信引燃栓: #05 ricochet shots CANNOT attach or transfer ember charges;
  // cap per projectile <= 2 AND per multi-pellet volley <= 3
  if (!skipEmberForDeadContagion && em.hasEmberDetonator === true && !isRicochetShot) {
    const projPlants =
      sourceProjectile !== undefined
        ? Math.max(0, Math.trunc(sourceProjectile.emberPlantsCount ?? 0))
        : 0;
    const volleyId =
      sourceProjectile !== undefined
        ? Math.max(0, Math.trunc(sourceProjectile.emberVolleyId ?? 0))
        : 0;
    const volleyPlants = volleyId > 0 ? getEmberVolleyPlantCount(em, volleyId) : 0;
    if (
      (sourceProjectile === undefined || projPlants < EMBER_MAX_PLANTS_PER_PROJECTILE) &&
      (volleyId <= 0 || volleyPlants < EMBER_MAX_PLANTS_PER_VOLLEY)
    ) {
      let planted = false;
      if (asher.hp > 0) {
        planted = attachEmberChargeToTarget(
          state,
          asher,
          events,
          callbacks,
          hitOriginX,
          hitOriginY,
        );
      } else if (emberChargesBeforeHit <= 0) {
        const transferTarget = findEmberTransferTarget(state, asher, hitOriginX, hitOriginY);
        if (transferTarget !== null) {
          planted = attachEmberChargeToTarget(state, transferTarget, events, callbacks);
        }
      }
      if (planted) {
        if (sourceProjectile !== undefined) {
          sourceProjectile.emberPlantsCount = projPlants + 1;
        }
        if (volleyId > 0) {
          recordEmberVolleyPlant(em, volleyId);
        }
      }
    }
  }

  // #42 导弧磁锚: #05 ricochet shots CANNOT plant, transfer, or trigger anchors;
  // undo ONLY #42's own direct tax (never other stacked cards' direct taxes), honor Boss phase-gate clamp, clamped <= 2.0x spec.damage
  if (em.hasArcConductor === true && !isRicochetShot) {
    if (wasAnchoredBeforeHit) {
      if (
        (em.arcDischargeCooldownTicks ?? 0) <= 0 &&
        (clampedAppliedDamage === undefined || clampedAppliedDamage > 0)
      ) {
        const rawPreCrit = isCrit
          ? rawHitDamage / resolveAppliedCritMult(state, hitOutcome?.critMultApplied ?? sourceProjectile?.critMultApplied)
          : rawHitDamage;
        const ownTaxMult = sanitizeFinite(em.arcDirectDamageMult, 0.92, 0.05, 10);
        const unClampedTriggerDmg = ownTaxMult < 1 ? rawPreCrit / ownTaxMult : rawPreCrit;
        const splitInv = getScatterSingleHitSplitInv(state, sourceProjectile, hitOriginX, hitOriginY);
        const splitRestoredTriggerDmg =
          splitInv > 1 ? unClampedTriggerDmg * splitInv : unClampedTriggerDmg;
        const preCritTriggerDmg =
          clampedAppliedDamage !== undefined
            ? Math.min(splitRestoredTriggerDmg, Math.max(0, clampedAppliedDamage))
            : splitRestoredTriggerDmg;
        triggerArcConductorChain(
          state,
          hitOriginX,
          hitOriginY,
          asher,
          preCritTriggerDmg,
          events,
          callbacks,
        );
      }
    } else if (asher.hp > 0) {
      if (isAsherEngageable(asher, state.tick)) {
        plantArcAnchorOnAsher(state, asher);
      }
    } else if (!skipArcTransferForDeadContagion) {
      const transferTarget = findArcTransferTarget(state, asher, hitOriginX, hitOriginY);
      if (transferTarget !== null) {
        plantArcAnchorOnAsher(state, transferTarget);
      }
    }
  }

  // #37 焦域油气爆: main non-ricochet direct/blade hit on asher inside armed BurnZone triggers fuel-air detonation
  if (em.hasScorchFuelAir === true && isLinearOrBlade && !isRicochetShot) {
    triggerFuelAirForCircleOverlap(
      state,
      hitOriginX,
      hitOriginY,
      asher.radius,
      events,
      callbacks,
      asher.id,
      hitOriginX,
      hitOriginY,
    );
  }

  // #43 痛觉铁链: main non-ricochet direct/blade hit forms/refreshes shackles and propagates 40% (35% vs boss) pre-crit direct damage
  if (em.hasPainShackle === true && isLinearOrBlade && !isRicochetShot) {
    handlePainShackleMainHit(
      state,
      asher,
      rawHitDamage,
      isCrit,
      events,
      callbacks,
      hitOriginX,
      hitOriginY,
      sourceProjectile,
      clampedAppliedDamage,
      piercedBeforeHit > 0 || hadPriorHit,
      hitOutcome?.critMultApplied ?? sourceProjectile?.critMultApplied,
    );
  }

  // Batch 2B main-hit procs (non-ricochet main hits only, shrapnelDepth === 0; guards Boss phase-gate invuln)
  if (!isRicochetShot) {
    const impactX = isLinearOrBlade ? hitOriginX : (sourceProjectile?.targetX ?? sourceProjectile?.x ?? hitOriginX);
    const impactY = isLinearOrBlade ? hitOriginY : (sourceProjectile?.targetY ?? sourceProjectile?.y ?? hitOriginY);
    const volleyId = sourceProjectile?.volleyId ?? 0;
    if (em.hasFurnaceOverpressure === true && sourceProjectile !== undefined && (sourceProjectile.furnaceBlastStacks ?? 0) > 0) {
      const stacks = Math.max(0, Math.trunc(sourceProjectile.furnaceBlastStacks!)); const shotSeq = Math.max(0, Math.trunc(sourceProjectile.furnaceBlastShotSeq ?? 0));
      sourceProjectile.furnaceBlastStacks = 0;
      if (stacks > 0 && (shotSeq === 0 || em.furnaceLastBlastShotSeq !== shotSeq)) {
        em.furnaceLastBlastShotSeq = shotSeq; detonateFurnaceOverpressureBlast(state, impactX, impactY, stacks, events, callbacks);
      }
    }
    const bossInvulnPostHit = asher.hp > 0 && asher.isBoss && !isAsherEngageable(asher, state.tick);
    if (!bossInvulnPostHit) {
      if (em.hasVacuumSlipstream === true && isLinearOrBlade && sourceProjectile !== undefined) handleVacuumSlipstreamHit(state, sourceProjectile, asher.id, asher.isBoss, impactX, impactY);
      if (em.hasCapacitorStrike === true) handleCapacitorStrikeHit(state, asher, sourceProjectile, impactX, impactY, volleyId, piercedBeforeHit, events, callbacks);
    }
    // #39 集束裂渣子雷: non-ricochet main-gun crit spawns delayed cinderlet mines (cooldown 0.40s; breach_scatter applies distance falloff; skipped on 0-damage Boss phase-gate invuln hits)
    if (
      em.hasClusterCinderlets === true &&
      isCrit === true &&
      state.phase === 'combat' &&
      (em.cinderletCooldownTicks ?? 0) <= 0 &&
      (clampedAppliedDamage === undefined || clampedAppliedDamage > 0)
    ) {
      const cinderletFalloff =
        sourceProjectile !== undefined &&
        (sourceProjectile.delivery ?? state.turret.spec.delivery) === 'breach_scatter'
          ? computeProjectileRangeFalloffMult(
              sourceProjectile,
              sourceProjectile.originX ?? state.turret.x,
              sourceProjectile.originY ?? state.turret.y,
              impactX,
              impactY,
            )
          : 1;
      spawnClusterCinderlets(state, impactX, impactY, cinderletFalloff);
    }
    // #46 蚀甲共鸣链: non-ricochet main hit on shielded/hard-shelled target fires shred-scaled resonance arcs
    if (em.hasShredResonance === true && state.phase === 'combat' && (em.shredResonanceCooldownTicks ?? 0) <= 0) {
      handleShredResonanceHit(state, asher, rawHitDamage, isCrit, hitOriginX, hitOriginY, events, callbacks, clampedAppliedDamage, hitOutcome, sourceProjectile);
    }
    // #27 灰窑鼓风潮: during active kiln draft wind, main non-ricochet hit applies max non-stacking 2.0s scorch burn
    if (
      isKilnDraftWindActive(em) &&
      state.phase === 'combat' &&
      isAsherEngageable(asher, state.tick) &&
      (clampedAppliedDamage === undefined || clampedAppliedDamage > 0)
    ) {
      applyKilnDraftBurnOnHit(state, em, asher);
    }
    // #34 同点共振坑: evaluate after all damage-dealing on-hit procs (#36/#42/#37/#43/#26/#30/#46) so
    // `canRefundTerminalOnKill && asher.hp <= 0` matches post-call `tryRefundTerminalPierceExpansion` 1:1.
    if (!bossInvulnPostHit && em.hasResonanceCrater === true) {
      const projWillContinueForResonance =
        sourceProjWillContinuePierce || (canRefundTerminalOnKill && asher.hp <= 0);
      handleResonanceCraterHit(state, asher, sourceProjectile, impactX, impactY, volleyId, events, callbacks, projWillContinueForResonance);
    }
    // #47 跨发弧丝: record first hit per monotonic volley (or aim-closest first-contact hit on multi-pellet volleys)
    // anchored strictly at the hit target's pre-hit center (never mortar blast center targetX/targetY)
    if (
      !skipTwinBeamFilament &&
      em.hasTwinBeamFilament === true &&
      state.phase === 'combat' &&
      (clampedAppliedDamage === undefined || clampedAppliedDamage > 0)
    ) {
      const projWillContinueForFilament =
        sourceProjWillContinuePierce || (canRefundTerminalOnKill && asher.hp <= 0);
      handleTwinBeamFilamentHit(
        state,
        em,
        hitOriginX,
        hitOriginY,
        volleyId,
        events,
        sourceProjectile,
        projWillContinueForFilament,
      );
    }
  }
}

export function releaseAsherEmberCharges(state: SimState, asher: Asher): void {
  if (asher.emberChargeCount !== undefined && asher.emberChargeCount !== 0) {
    const charges = sanitizeInt(asher.emberChargeCount, 0, 0, 100);
    asher.emberChargeCount = 0;
    asher.emberChargeTicksLeft = 0;
    const em = state.expansionMods;
    if (em !== undefined && em.hasEmberDetonator === true) {
      const curGlobal = sanitizeInt(em.globalEmberChargeCount, 0, 0, 10_000);
      em.globalEmberChargeCount = Math.max(0, curGlobal - charges);
    }
  }
  if (asher.arcAnchorTicksLeft !== undefined && asher.arcAnchorTicksLeft !== 0) {
    asher.arcAnchorTicksLeft = 0;
  }
}

export function onAsherKilledExpansion(
  state: SimState,
  deadAsher: Asher,
  overkillDamage: number,
  damageSource: ExpansionDamageSource | undefined,
  hitAngle: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  isCrit = false,
  isRicochetShot = false,
  volleyId = 0,
  critMultApplied?: number,
  preKillHeat?: number,
): void {
  // Snapshot ember/arc statuses BEFORE releaseAsherEmberCharges clears them so #45 contagion sees them
  const deadEmberCount = Math.max(0, Math.trunc(deadAsher.emberChargeCount ?? 0));
  const deadEmberTicks = Math.max(0, Math.trunc(deadAsher.emberChargeTicksLeft ?? 0));
  const deadArcTicks = Math.max(0, Math.trunc(deadAsher.arcAnchorTicksLeft ?? 0));
  // Always deduct non-detonated ember charges on death without exploding
  releaseAsherEmberCharges(state, deadAsher);

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const cm = state.cardMods;

  // #45 灰疫传裂: spread active negative statuses + ash-blight damage on death (before #35 early returns)
  if (em.hasSlagContagion === true && state.phase === 'combat') {
    clearSlagContagionFiredForAsher(state, deadAsher.id);
    handleSlagContagionOnKill(state, deadAsher, deadEmberCount, deadEmberTicks, deadArcTicks, events, callbacks);
  }

  // #41 硝灰爆燃潮: volatile asher far-kill AoE (>150u) or near-line turret blast (<=150u)
  if (em.hasVolatileAshfall === true && deadAsher.isVolatileAshfall === true && state.phase === 'combat') {
    handleVolatileAshfallOnKill(state, deadAsher, events, callbacks);
  }

  // #48 雷暴压境潮: spitter or boss-escort kill triggers 6-hop highway storm chain + 12 heat vent
  if (em.hasStormPylonSurge === true && state.phase === 'combat') {
    handleStormPylonSurgeOnKill(state, deadAsher, damageSource, events, callbacks, preKillHeat);
  }

  // #50 破罩反震壁: close-defense kill (excluding #50's own bulwark_slam) within 160 road units (120px) of defenseLineY rebuilds +2 barrier (capped at 8/tide)
  if (
    em.hasBulwarkSlam === true &&
    state.phase === 'combat' &&
    damageSource !== 'bulwark_slam' &&
    deadAsher.y >= state.world.defenseLineY - BULWARK_REBUILD_RANGE_PX - 1e-9
  ) {
    const rebuilt = sanitizeFinite(em.bulwarkRebuiltInTide, 0, 0, 1_000_000);
    const remainingBudget = Math.max(0, round2(BULWARK_MAX_REBUILD_PER_TIDE - rebuilt));
    if (remainingBudget > 0) {
      const minMax = sanitizeFinite(em.bulwarkMinMaxBarrier, 36, 1, 1_000_000);
      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
      const prevBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
      const allowed = Math.min(BULWARK_REBUILD_AMOUNT, remainingBudget);
      const nextBar = Math.min(cm.ventBarrierMax, round2(prevBar + allowed));
      const realized = round2(Math.max(0, nextBar - prevBar));
      if (realized > 0) {
        cm.ventBarrierHp = nextBar;
        em.bulwarkRebuiltInTide = round2(rebuilt + realized);
      }
    }
  }

  // #35 溢伤震爆: directional 90° piercing concussion cone along travel angle
  // (non-ricochet direct/returning_blade kills only; pre-crit overkill * 0.55, capped <= 0.95x volley base damage, radius 80 road units, max 1 trigger/tick & per volley, max 1 blast hit per target per tick, shrapnelDepth=2)
  const preCritOverkill =
    isCrit === true ? overkillDamage / resolveAppliedCritMult(state, critMultApplied) : overkillDamage;
  if (
    em.hasOverkillConcussion === true &&
    !isRicochetShot &&
    preCritOverkill >= 1 &&
    (damageSource === 'direct_projectile' || damageSource === 'returning_blade')
  ) {
    const maxPerTick = sanitizeInt(em.overkillMaxTriggersPerTick, 1, 1, 100);
    const triggersSoFar = sanitizeInt(em.overkillTriggersThisTick, 0, 0, 1_000);
    if (triggersSoFar >= maxPerTick) {
      return;
    }
    if (volleyId > 0 && Array.isArray(em.overkillVolleyIds)) {
      for (let i = 0; i < em.overkillVolleyIds.length; i += 1) {
        if (em.overkillVolleyIds[i] === volleyId) {
          return;
        }
      }
    }

    const transferRatio = sanitizeFinite(em.overkillTransferRatio, 0.55, 0, 10);
    const maxCapMult = sanitizeFinite(em.overkillMaxBaseDamageMult, 0.95, 0.1, 100);
    const specDmg = getUninflatedTurretBaseDamage(state);
    const volleySpecDmg = getUninflatedPelletBaseDamage(state);
    const splitInv = specDmg > 0 && volleySpecDmg > specDmg ? volleySpecDmg / specDmg : 1;
    const nativePellets =
      state.turret.spec.delivery === 'breach_scatter'
        ? Math.max(1, Math.trunc(state.turret.spec.projectileCount ?? 1))
        : 1;
    const multiPelletOverkillScale =
      splitInv > 1
        ? splitInv
        : nativePellets > 1
          ? Math.min(2.25, Math.sqrt(nativePellets))
          : 1;
    const blastCap =
      splitInv > 1
        ? volleySpecDmg * maxCapMult
        : nativePellets > 1
          ? Math.min(specDmg * maxCapMult * Math.min(1.6, Math.sqrt(nativePellets)), 110)
          : specDmg * maxCapMult;
    const blastDmg = Math.min(preCritOverkill * multiPelletOverkillScale * transferRatio, blastCap);
    if (blastDmg > 0) {
      const coneAngle = safeAngle(hitAngle, DEFAULT_AIM_ANGLE);
      const halfAngleRad =
        (clamp(sanitizeFinite(em.overkillConeHalfAngleDeg, 45, 5, 180), 5, 180) * Math.PI) /
        180;
      const cosHalf = Math.cos(halfAngleRad);
      const coneUx = Math.cos(coneAngle);
      const coneUy = Math.sin(coneAngle);

      const radiusPx =
        sanitizeFinite(em.overkillRadiusRoadUnits, 80, 1, 10_000) * ROAD_TO_WORLD_SCALE;
      const armorShred = clamp(sanitizeFinite(em.overkillArmorShred, 0.4, 0, 1), 0, 1);
      const snareKbMult =
        sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100) *
        getGlobalKnockbackMultExpansion(state);
      const kbPx =
        sanitizeFinite(em.overkillKnockbackRoadUnits, 24, 0, 10_000) *
        ROAD_TO_WORLD_SCALE *
        snareKbMult;

      clearScratchArray(overkillTargetsScratch);
      clearScratchArray(overkillSurvivedScratch);
      let hitCount = 0;
      try {
        const ashers = state.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const other = ashers[i]!;
          if (
            other.id === deadAsher.id ||
            !isAsherEngageable(other, state.tick) ||
            other.lastOverkillHitTick === state.tick
          ) {
            continue;
          }
          const dx = other.x - deadAsher.x;
          const dy = other.y - deadAsher.y;
          const distSq = dx * dx + dy * dy;
          const reach = radiusPx + other.radius;
          if (!(distSq <= reach * reach)) {
            continue;
          }
          const dist = Math.sqrt(distSq);
          if (!Number.isFinite(dist)) {
            continue;
          }
          if (dist > 1e-9 && !(dx * coneUx + dy * coneUy >= dist * cosHalf - 1e-9)) {
            continue;
          }
          overkillTargetsScratch.push(other);
        }
        if (overkillTargetsScratch.length === 0) {
          return;
        }
        em.overkillTriggersThisTick = triggersSoFar + 1;
        if (volleyId > 0) {
          const ids = Array.isArray(em.overkillVolleyIds)
            ? em.overkillVolleyIds
            : (em.overkillVolleyIds = []);
          if (ids.length < 8) {
            ids.push(volleyId);
          } else {
            let oldestIdx = 0;
            let oldestId = Number.MAX_SAFE_INTEGER;
            for (let i = 0; i < ids.length; i += 1) {
              const id = ids[i] ?? -1;
              if (id < oldestId) {
                oldestId = id;
                oldestIdx = i;
              }
            }
            ids[oldestIdx] = volleyId;
          }
        }
        if (overkillTargetsScratch.length > 1) {
          overkillTargetsScratch.sort(compareAshersById);
        }

        for (let i = 0; i < overkillTargetsScratch.length; i += 1) {
          const target = overkillTargetsScratch[i]!;
          if (!isAsherEngageable(target, state.tick) || target.lastOverkillHitTick === state.tick) {
            continue;
          }
          target.lastOverkillHitTick = state.tick;
          const dx = target.x - deadAsher.x;
          const dy = target.y - deadAsher.y;
          const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : coneAngle;
          invokeExpansionApplyDamage(
            callbacks,
            state,
            target,
            blastDmg,
            armorShred,
            target.x,
            target.y,
            angle,
            'overkill_blast',
            events,
            1,
          );
          hitCount += 1;
          if (target.hp <= 0) {
            callbacks.markAsherKilled?.();
          } else if (kbPx > 0) {
            if (callbacks.queueKnockback !== undefined) {
              callbacks.queueKnockback(target, kbPx);
            } else {
              overkillSurvivedScratch.push(target);
            }
          }
          callbacks.syncGridAdditions?.();
        }

        if (
          overkillSurvivedScratch.length > 0 &&
          callbacks.applyImmediateKnockback !== undefined &&
          kbPx > 0
        ) {
          callbacks.applyImmediateKnockback(state, overkillSurvivedScratch, kbPx);
        }
      } finally {
        clearScratchArray(overkillTargetsScratch);
        clearScratchArray(overkillSurvivedScratch);
      }

      events.push({
        type: 'overkill_blast',
        tick: state.tick,
        x: deadAsher.x,
        y: deadAsher.y,
        radiusPx,
        damage: blastDmg,
        hitCount,
        angle: coneAngle,
      });
    }
  }
}

function collectNearestAshersInRadius(
  state: SimState,
  cx: number,
  cy: number,
  radiusPx: number,
  maxTargets: number,
  outAshers: Asher[],
  outDistSq: number[],
  excludeAsherId?: number,
): void {
  clearScratchArray(outAshers);
  clearScratchArray(outDistSq);
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(radiusPx) ||
    !Number.isFinite(maxTargets) ||
    maxTargets <= 0 ||
    !(radiusPx > 0)
  ) {
    return;
  }
  const safeMaxTargets = Math.trunc(maxTargets);
  if (safeMaxTargets <= 0) {
    return;
  }
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if ((excludeAsherId !== undefined && a.id === excludeAsherId) || !isAsherEngageable(a, state.tick)) {
      continue;
    }
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.radius) || a.radius < 0) {
      continue;
    }
    const dx = a.x - cx;
    const dy = a.y - cy;
    const distSq = dx * dx + dy * dy;
    const reach = radiusPx + a.radius;
    if (!(distSq <= reach * reach)) {
      continue;
    }
    // Insertion into top-K sorted by (distSq asc, id asc)
    let insertPos = outAshers.length;
    while (insertPos > 0) {
      const prevDistSq = outDistSq[insertPos - 1]!;
      const prevAsher = outAshers[insertPos - 1]!;
      if (
        distSq < prevDistSq ||
        (distSq === prevDistSq && a.id < prevAsher.id)
      ) {
        insertPos -= 1;
      } else {
        break;
      }
    }
    if (insertPos >= safeMaxTargets) {
      continue;
    }
    const limit = Math.min(outAshers.length, safeMaxTargets - 1);
    for (let j = limit; j > insertPos; j -= 1) {
      outAshers[j] = outAshers[j - 1]!;
      outDistSq[j] = outDistSq[j - 1]!;
    }
    outAshers[insertPos] = a;
    outDistSq[insertPos] = distSq;
    if (outAshers.length > safeMaxTargets) {
      outAshers.length = safeMaxTargets;
      outDistSq.length = safeMaxTargets;
    }
  }
}

function computeAsherSnareSpeedMult(asher: Asher): number {
  const snareTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.snareTicksLeft, 0, 0, 1_000_000)),
  );
  const quenchTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.quenchSlowTicksLeft, 0, 0, 1_000_000)),
  );
  const hasSlagSlow = (asher.slagBleedSlowTicksLeft ?? 0) > 0;
  const hasBarSlow = (asher.barricadeSlowTicksLeft ?? 0) > 0;
  const hasFilSlow = (asher.filamentSlowTicksLeft ?? 0) > 0;
  if (snareTicks <= 0 && quenchTicks <= 0 && !hasSlagSlow && !hasBarSlow && !hasFilSlow) {
    return 1;
  }
  const kbResist = resolveEffectiveKnockbackResist(asher);
  let mult = 1;
  if (snareTicks > 0) {
    const rawSnareMult = clamp(sanitizeFinite(asher.snareSpeedMult, 1, 0.01, 1), 0.01, 1);
    mult = Math.min(mult, 1 - (1 - rawSnareMult) * (1 - 0.5 * kbResist));
  }
  if (quenchTicks > 0) {
    const rawQuenchMult = clamp(
      sanitizeFinite(asher.quenchSlowSpeedMult, 1, 0.01, 1),
      0.01,
      1,
    );
    mult = Math.min(mult, 1 - (1 - rawQuenchMult) * (1 - 0.5 * kbResist));
  }
  if (hasSlagSlow) {
    const rawSlagMult = clamp(sanitizeFinite(asher.slagBleedSlowSpeedMult, 1, 0.01, 1), 0.01, 1);
    const heavyResist = Math.max(kbResist, clamp(sanitizeFinite(asher.hardness, 0, 0, 1), 0, 1) * 0.5);
    mult = Math.min(mult, 1 - (1 - rawSlagMult) * (1 - 0.5 * heavyResist));
  }
  if (hasBarSlow) {
    const rawBarMult = clamp(sanitizeFinite(asher.barricadeSlowSpeedMult, 1, 0.01, 1), 0.01, 1);
    const bossAdjusted = asher.isBoss === true ? 1 - (1 - rawBarMult) * 0.5 : rawBarMult;
    mult = Math.min(mult, 1 - (1 - bossAdjusted) * (1 - 0.5 * kbResist));
  }
  if (hasFilSlow) {
    const rawFilMult = clamp(sanitizeFinite(asher.filamentSlowSpeedMult, 1, 0.01, 1), 0.01, 1);
    const bossAdjusted = asher.isBoss === true ? 1 - (1 - rawFilMult) * 0.5 : rawFilMult;
    mult = Math.min(mult, 1 - (1 - bossAdjusted) * (1 - 0.5 * kbResist));
  }
  if (isBossLungeSurging(asher)) {
    return Math.max(BOSS_SURGE_SNARE_FLOOR_MULT, mult);
  }
  return mult;
}

function computeShoulderLeadIntercept(
  originX: number,
  originY: number,
  target: Asher,
  speed: number,
  world: SimState['world'],
  lawNonBossSpeedMult = 1,
): void {
  const rx = target.x - originX;
  const ry = target.y - originY;
  const isBossTarget = target.isBoss;
  const isStopped =
    (target.phaseTransitionTicks ?? 0) > 0 ||
    (target.chargeInterruptStaggerTicks ?? 0) > 0 ||
    (!isBossTarget && (target.stunTicksLeft ?? 0) > 0);
  const tvx = isStopped ? 0 : sanitizeFinite(target.vx, 0, -5_000, 5_000);
  let tvy = 0;
  if (!isStopped) {
    const snareMult = computeAsherSnareSpeedMult(target);
    const effectiveMoveMult = isBossTarget
      ? snareMult
      : snareMult *
        clamp(sanitizeFinite(lawNonBossSpeedMult, 1, 0.5, 7.5), 0.5, 7.5) *
        computeFlareSkitterPounceSpeedMult(target, world.defenseLineY);
    tvy = sanitizeFinite(target.vy, 0, -5_000, 5_000) * effectiveMoveMult;
  }

  let predX = target.x;
  let predY = target.y;

  if ((tvx !== 0 || tvy !== 0) && speed > 1e-6) {
    const a = tvx * tvx + tvy * tvy - speed * speed;
    const b = 2 * (rx * tvx + ry * tvy);
    const c = rx * rx + ry * ry;
    let tIntercept: number | null = null;

    if (Math.abs(a) > 1e-6) {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sqrtDisc = Math.sqrt(disc);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        if (t1 > 0 && t2 > 0) {
          tIntercept = Math.min(t1, t2);
        } else if (t1 > 0) {
          tIntercept = t1;
        } else if (t2 > 0) {
          tIntercept = t2;
        }
      }
    } else if (b < -1e-6) {
      const tLinear = -c / b;
      if (tLinear > 0) {
        tIntercept = tLinear;
      }
    }

    if (tIntercept !== null && Number.isFinite(tIntercept)) {
      let tEffective = tIntercept;
      const rawStopRange = sanitizeFinite(target.stopRange, 0, 0, 10_000);
      const stopY =
        rawStopRange > 0
          ? Math.min(world.defenseLineY, world.defenseLineY - rawStopRange)
          : world.defenseLineY;
      // Never clamp backwards above target.y if a ranged/standoff unit was displaced past stopY.
      const clampY = Math.min(world.defenseLineY, Math.max(target.y, stopY));
      if (tvy > 0 && target.y + tvy * tEffective > clampY) {
        tEffective = Math.max(0, (clampY - target.y) / tvy);
      }
      const safeR = sanitizeFinite(target.radius, 0, 0, 1_000);
      const boundMinX = world.roadLeft + safeR;
      const boundMaxX = world.roadRight - safeR;
      const rawPredX = target.x + tvx * tEffective;
      predX =
        boundMinX <= boundMaxX
          ? clamp(rawPredX, Math.min(target.x, boundMinX), Math.max(target.x, boundMaxX))
          : rawPredX;
      predY = Math.min(clampY, target.y + tvy * tEffective);
    }
  }

  const aimDx = predX - originX;
  const aimDy = predY - originY;
  const aimDist = Math.hypot(aimDx, aimDy);
  if (aimDist > 1e-6) {
    shoulderInterceptScratch.vx = (aimDx / aimDist) * speed;
    shoulderInterceptScratch.vy = (aimDy / aimDist) * speed;
  } else {
    const directDist = Math.hypot(rx, ry);
    shoulderInterceptScratch.vx = directDist > 1e-6 ? (rx / directDist) * speed : 0;
    shoulderInterceptScratch.vy = directDist > 1e-6 ? (ry / directDist) * speed : -speed;
  }
  shoulderInterceptScratch.aimX = predX;
  shoulderInterceptScratch.aimY = predY;
}

function findShoulderTarget(
  state: SimState,
  x: number,
  y: number,
  rangePx: number,
): Asher | null {
  const em = state.expansionMods;
  const ashers = state.ashers;

  // Priority 1: last target hit by main turret within 90 ticks
  const priorityId = em?.lastMainHitAsherId ?? 0;
  const priorityTick = em?.lastMainHitTick ?? -1;
  if (
    priorityId > 0 &&
    priorityTick >= 0 &&
    state.tick - priorityTick <= SHOULDER_MAIN_HIT_PRIORITY_TICKS
  ) {
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.id === priorityId && isAsherEngageable(a, state.tick)) {
        const dx = a.x - x;
        const dy = a.y - y;
        const reach = rangePx + a.radius;
        if (dx * dx + dy * dy <= reach * reach) {
          return a;
        }
        break;
      }
    }
  }

  // Priority 2: closest to defense line (largest y), tie-break lowest id
  let best: Asher | null = null;
  let bestY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a, state.tick)) {
      continue;
    }
    const dx = a.x - x;
    const dy = a.y - y;
    const reach = rangePx + a.radius;
    if (dx * dx + dy * dy > reach * reach) {
      continue;
    }
    if (a.y > bestY || (a.y === bestY && best !== null && a.id < best.id)) {
      bestY = a.y;
      best = a;
    }
  }
  return best;
}

export function stepDeployablesExpansion(
  state: SimState,
  input: SimInput,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  lawNonBossSpeedMult = 1,
): void {
  if (state.phase !== 'combat') {
    return;
  }

  const em = state.expansionMods;
  // #57 震雷地桩: plant shootable stake every 3.50s ONLY while actively firing (fired within last 2.0s)
  if (em !== undefined && em.hasSlagMineStake === true) {
    const defaultActiveSpan = Math.max(1, Math.round(SLAG_MINE_CFG.activeFireSpanSec * TICK_RATE));
    const activeSpan = sanitizeInt(em.slagMineActiveFireSpanTicks, defaultActiveSpan, 1, 36_000);
    const rawLastFire = em.slagMineLastFireTick;
    const hasValidLastFire = typeof rawLastFire === 'number' && Number.isFinite(rawLastFire);
    const lastFire = hasValidLastFire ? Math.trunc(rawLastFire) : -1;
    if (hasValidLastFire && lastFire >= 0 && lastFire <= state.tick && state.tick - lastFire <= activeSpan) {
      const defaultSpawnInterval = Math.max(1, Math.round(SLAG_MINE_CFG.spawnIntervalSec * TICK_RATE));
      const safeInterval = sanitizeInt(em.slagMineSpawnIntervalTicks, defaultSpawnInterval, 1, 36_000);
      const rawCd = em.slagMineSpawnCooldownTicks;
      const curCd = rawCd === undefined ? 0 : sanitizeInt(rawCd, safeInterval, 0, 36_000);
      const nextCd = Math.max(0, curCd - 1);
      if (nextCd <= 0) {
        em.slagMineSpawnCooldownTicks = spawnSlagMineStake(state, events) ? safeInterval : 0;
      } else em.slagMineSpawnCooldownTicks = nextCd;
    }
  }

  if (em !== undefined && em.hasWeldDroneBay === true) {
    stepWeldDroneBay(state, events);
  }
  if (Array.isArray(state.cinderlets) && state.cinderlets.length > 0) {
    stepCinderletsExpansion(state, events, callbacks);
  }
  if (em !== undefined && em.hasGravityBarricadeRig === true) {
    stepGravityBarricadeRebuilds(state, em, events);
  }

  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return;
  }
  // #55 路肩自律哨炮: silent charging while main holds fire in Tier 1/2/3; fires close-defense cover salvo strictly when !overheated && (holdFire:false || Tier 0)
  const shoulderActive =
    em?.hasShoulderAutocannon === true &&
    !state.turret.overheated &&
    (input.holdFire === false || state.turret.throttleTier === 0);
  const shoulderIntervalTicks = sanitizeInt(em?.shoulderFireIntervalTicks, 19, 1, 36_000);
  const baseShoulderDmg = sanitizeFinite(em?.shoulderTurretDamage, 10, 0, 1_000_000);
  const cm = state.cardMods;
  const shoulderDmgScale =
    1 +
    Math.max(0, sanitizeFinite(cm.tuningDamageBonus, 0, 0, 100)) +
    Math.max(0, sanitizeFinite(cm.activeTideDamageBonus, 0, 0, 100));
  const shoulderDmg = round2(baseShoulderDmg * shoulderDmgScale);
  const shoulderShred = clamp(sanitizeFinite(em?.shoulderTurretArmorShred, 0.3, 0, 1), 0, 1);
  const shoulderRangePx = sanitizeFinite(
    em?.shoulderTurretRangePx ?? 400 * ROAD_TO_WORLD_SCALE,
    400 * ROAD_TO_WORLD_SCALE,
    1,
    10_000,
  );

  const pylonPulseInterval = sanitizeInt(em?.pylonPulseIntervalTicks, 90, 1, 36_000);
  const pylonPulseRadiusPx =
    sanitizeFinite(em?.pylonPulseRadiusRoadUnits, 115, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const pylonPulseMaxTargets = sanitizeInt(em?.pylonPulseMaxTargets, 1, 1, 50);
  const pylonPulseDmg = sanitizeFinite(em?.pylonPulseDamage, 14, 0, 1_000_000);
  const pylonPulseShred = clamp(
    sanitizeFinite(em?.pylonPulseArmorShred, 0.35, 0, 1),
    0,
    1,
  );

  const sideKillsBeforeDeployables = expansionSideKillSeq;
  let anyAsherKilled = false;
  let write = 0;

  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;

    if (d.kind === 'shoulder_autocannon') {
      if (d.actionCooldownTicks !== 0) {
        d.actionCooldownTicks = decrementFiniteTicks(d.actionCooldownTicks);
      }
      if (d.relayCooldownTicks !== 0) {
        d.relayCooldownTicks = decrementFiniteTicks(d.relayCooldownTicks);
      }
      if (em !== undefined && !Number.isFinite(em.shoulderAmmoCharges)) {
        em.shoulderAmmoCharges = 0;
      }
      if (shoulderActive && em !== undefined && (em.shoulderAmmoCharges ?? 0) > 0) {
        if (d.actionCooldownTicks <= 0 && (em.shoulderAmmoCharges ?? 0) > 0) {
          const target = findShoulderTarget(state, d.x, d.y, shoulderRangePx);
          if (target !== null) {
            d.actionCooldownTicks = shoulderIntervalTicks;
            const curAmmo = sanitizeInt(em.shoulderAmmoCharges, 0, 0, 1_000);
            em.shoulderAmmoCharges = Math.max(0, curAmmo - 1);
            computeShoulderLeadIntercept(
              d.x,
              d.y,
              target,
              SHOULDER_PROJECTILE_SPEED,
              state.world,
              lawNonBossSpeedMult,
            );
            const projId = state.nextEntityId;
            state.nextEntityId += 1;
            state.projectiles.push({
              id: projId,
              weaponId: 'shoulder_autocannon',
              x: d.x,
              y: d.y,
              prevX: d.x,
              prevY: d.y,
              vx: shoulderInterceptScratch.vx,
              vy: shoulderInterceptScratch.vy,
              radius: SHOULDER_PROJECTILE_RADIUS,
              damage: shoulderDmg,
              baseDamage: shoulderDmg,
              isCrit: false,
              pierceLeft: 0,
              piercedCount: 0,
              bouncesLeft: 0,
              bouncedCount: 0,
              armorShredBonus: shoulderShred,
              hitIds: [],
              lifeTicks: 0,
              originX: d.x,
              originY: d.y,
              traveledDist: 0,
              maxRange: shoulderRangePx,
              knockback: 0,
              isDeployableShot: true,
            });
            events.push({
              type: 'deployable_fire',
              tick: state.tick,
              deployableId: d.id,
              kind: 'shoulder_autocannon',
              x: d.x,
              y: d.y,
              targetX: shoulderInterceptScratch.aimX,
              targetY: shoulderInterceptScratch.aimY,
            });
          }
        }
      }
      deployables[write] = d;
      write += 1;
      continue;
    }

    if (d.kind === 'arc_pylon') {
      if (d.createdAtTick === state.tick) {
        if (!Number.isFinite(d.relayCooldownTicks)) {
          d.relayCooldownTicks = 0;
        }
        if (!Number.isFinite(d.actionCooldownTicks)) {
          d.actionCooldownTicks = 0;
        }
        if (!d.permanent && (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0)) {
          d.remainingTicks = 0;
          continue;
        }
        deployables[write] = d;
        write += 1;
        continue;
      }
      if (d.relayCooldownTicks !== 0) {
        d.relayCooldownTicks = decrementFiniteTicks(d.relayCooldownTicks);
      }
      if (!d.permanent) {
        d.remainingTicks = decrementFiniteTicks(d.remainingTicks);
        if (d.remainingTicks <= 0) {
          continue;
        }
      }
      if (d.actionCooldownTicks !== 0) {
        d.actionCooldownTicks = decrementFiniteTicks(d.actionCooldownTicks);
      }
      if (d.actionCooldownTicks <= 0) {
        clearScratchArray(pylonPulseCandidatesScratch);
        clearScratchArray(pylonPulseDistSqScratch);
        let pulsedAny = false;
        try {
          collectNearestAshersInRadius(
            state,
            d.x,
            d.y,
            pylonPulseRadiusPx,
            pylonPulseMaxTargets,
            pylonPulseCandidatesScratch,
            pylonPulseDistSqScratch,
          );
          for (let k = 0; k < pylonPulseCandidatesScratch.length; k += 1) {
            const target = pylonPulseCandidatesScratch[k]!;
            if (!isAsherEngageable(target, state.tick)) {
              continue;
            }
            pulsedAny = true;
            const hitX = target.x;
            const hitY = target.y;
            const dx = hitX - d.x;
            const dy = hitY - d.y;
            const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
            invokeExpansionApplyDamage(
              callbacks,
              state,
              target,
              pylonPulseDmg,
              pylonPulseShred,
              hitX,
              hitY,
              angle,
              'arc_chain',
              events,
              2,
            );
            if (target.hp <= 0) {
              anyAsherKilled = true;
            }
            events.push({
              type: 'arc_chain',
              tick: state.tick,
              fromX: d.x,
              fromY: d.y,
              toX: hitX,
              toY: hitY,
              damage: pylonPulseDmg,
              viaPylon: true,
              arcSource: 'pylon',
            });
          }
        } finally {
          clearScratchArray(pylonPulseCandidatesScratch);
          clearScratchArray(pylonPulseDistSqScratch);
        }
        if (pulsedAny) {
          d.actionCooldownTicks = pylonPulseInterval;
        }
      }
      deployables[write] = d;
      write += 1;
      continue;
    }

    if (d.kind === 'slag_mine_stake') {
      if (d.createdAtTick === state.tick) {
        if (!d.permanent && (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0)) {
          d.remainingTicks = 0;
          continue;
        }
        deployables[write] = d;
        write += 1;
        continue;
      }
      if (!d.permanent) {
        d.remainingTicks = decrementFiniteTicks(d.remainingTicks);
        if (d.remainingTicks <= 0) continue;
      }
      if (Number.isFinite(d.actionCooldownTicks) && d.actionCooldownTicks > 0) {
        d.actionCooldownTicks = Math.max(0, Math.trunc(d.actionCooldownTicks) - 1);
      } else if (
        Number.isFinite(d.actionCooldownTicks) &&
        d.actionCooldownTicks <= 0 &&
        Number.isFinite(d.x) &&
        Number.isFinite(d.y) &&
        Number.isFinite(d.radius) &&
        d.radius >= 0
      ) {
        const proxTrigRoad = sanitizeFinite(em?.slagMineProximityTriggerRoadUnits, SLAG_MINE_CFG.proximityTriggerRoadUnits, 1, 10_000);
        if (hasEngageableAsherInRadius(state, d.x, d.y, proxTrigRoad * ROAD_TO_WORLD_SCALE)) {
          d.remainingTicks = 0;
          if (detonateSlagMineStake(state, d, false, events, callbacks)) anyAsherKilled = true;
          continue;
        }
      }
      deployables[write] = d;
      write += 1;
      continue;
    }

    if (d.kind === 'thermal_sink_tower') {
      if (d.createdAtTick === state.tick) {
        if (!Number.isFinite(d.actionCooldownTicks)) {
          d.actionCooldownTicks = 0;
        }
        if (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0) {
          d.remainingTicks = 0;
          continue;
        }
        deployables[write] = d;
        write += 1;
        continue;
      }
      if (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0) {
        d.remainingTicks = 0;
        continue;
      }
      d.remainingTicks = decrementFiniteTicks(d.remainingTicks);
      if (d.actionCooldownTicks !== 0) {
        d.actionCooldownTicks = decrementFiniteTicks(d.actionCooldownTicks);
      }
      if (d.actionCooldownTicks <= 0) {
        if (
          Number.isFinite(d.x) &&
          Number.isFinite(d.y) &&
          Number.isFinite(d.radius) &&
          d.radius >= 0 &&
          pulseThermalSinkTowerAura(state, em, d, events, callbacks)
        ) {
          anyAsherKilled = true;
        }
        d.actionCooldownTicks = THERMAL_SINK_PULSE_INTERVAL_TICKS;
      }
      if (d.remainingTicks <= 0) {
        continue;
      }
      deployables[write] = d;
      write += 1;
      continue;
    }

    if (d.kind === 'gravity_barricade') {
      if (!Number.isFinite(d.hp) || d.hp <= 0) {
        if (detonateGravityBarricade(state, em, d, events, callbacks)) {
          anyAsherKilled = true;
        }
        continue;
      }
      if (d.createdAtTick !== state.tick) {
        if (d.actionCooldownTicks !== 0) {
          d.actionCooldownTicks = decrementExpansionCooldownCounter(d.actionCooldownTicks, 60 * TICK_RATE);
        }
        if (d.actionCooldownTicks <= 0) {
          const chewDmg = computeGravityBarricadeChewDamage(state, d);
          if (chewDmg > 0) {
            d.hp = Math.max(0, round2(d.hp - chewDmg));
            d.actionCooldownTicks = GRAVITY_BARRICADE_CHEW_INTERVAL_TICKS;
            if (d.hp <= 0) {
              if (detonateGravityBarricade(state, em, d, events, callbacks)) {
                anyAsherKilled = true;
              }
              continue;
            }
          }
        }
      }
      applyGravityBarricadeFieldSlow(state, em, d);
      deployables[write] = d;
      write += 1;
      continue;
    }

    // Generic deployable lifetime fallback
    if (d.actionCooldownTicks !== 0) {
      d.actionCooldownTicks = decrementFiniteTicks(d.actionCooldownTicks);
    }
    if (d.relayCooldownTicks !== 0) {
      d.relayCooldownTicks = decrementFiniteTicks(d.relayCooldownTicks);
    }
    if (!d.permanent) {
      d.remainingTicks = decrementFiniteTicks(d.remainingTicks);
      if (d.remainingTicks <= 0) {
        continue;
      }
    }
    deployables[write] = d;
    write += 1;
  }

  deployables.length = write;

  if (anyAsherKilled || expansionSideKillSeq !== sideKillsBeforeDeployables) {
    compactDeadAshersInPlace(state);
    pruneDeadPainShackles(state);
  }
}

function hasEngageableAsherInRadius(
  state: SimState,
  cx: number,
  cy: number,
  radiusPx: number,
  triggerAsherId?: number,
  triggerOriginX?: number,
  triggerOriginY?: number,
): boolean {
  if (!(radiusPx > 0)) {
    return false;
  }
  const hasTriggerOrigin =
    triggerAsherId !== undefined &&
    triggerOriginX !== undefined &&
    triggerOriginY !== undefined;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a, state.tick)) {
      continue;
    }
    const dx = a.x - cx;
    const dy = a.y - cy;
    const reach = radiusPx + a.radius;
    const reachSq = reach * reach;
    if (dx * dx + dy * dy <= reachSq) {
      return true;
    }
    if (hasTriggerOrigin && a.id === triggerAsherId) {
      const tdx = triggerOriginX - cx;
      const tdy = triggerOriginY - cy;
      if (tdx * tdx + tdy * tdy <= reachSq) {
        return true;
      }
    }
  }
  return false;
}

function hasFuelAirEligibleAsherInRadius(
  state: SimState,
  cx: number,
  cy: number,
  radiusPx: number,
  triggerAsherId?: number,
  triggerOriginX?: number,
  triggerOriginY?: number,
): boolean {
  if (!(radiusPx > 0)) {
    return false;
  }
  const hasTriggerOrigin =
    triggerAsherId !== undefined &&
    triggerOriginX !== undefined &&
    triggerOriginY !== undefined;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a, state.tick)) {
      continue;
    }
    const lastHit = a.lastFuelAirHitTick;
    if (
      lastHit !== undefined &&
      lastHit >= 0 &&
      state.tick - lastHit < FUEL_AIR_TARGET_COOLDOWN_TICKS
    ) {
      continue;
    }
    const dx = a.x - cx;
    const dy = a.y - cy;
    const reach = radiusPx + a.radius;
    const reachSq = reach * reach;
    if (dx * dx + dy * dy <= reachSq) {
      return true;
    }
    if (hasTriggerOrigin && a.id === triggerAsherId) {
      const tdx = triggerOriginX - cx;
      const tdy = triggerOriginY - cy;
      if (tdx * tdx + tdy * tdy <= reachSq) {
        return true;
      }
    }
  }
  return false;
}

function triggerArcPylonRelay(
  state: SimState,
  pylon: DeployableEntity,
  preRelayTriggerDamage: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  scatterSourceProj?: Projectile,
): boolean {
  const em = state.expansionMods;
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const relayMaxTargets = sanitizeInt(em?.pylonRelayMaxTargets, 3, 1, 50);
  const relayCooldown = sanitizeInt(em?.pylonRelayCooldownDurationTicks, 39, 1, 36_000);
  const relayProcNorm = getChargeReleaseCooldownProcNorm(state, relayCooldown);
  const scatterBaseDmg = getUninflatedScatterTriggerBaseDamage(state);
  const relayRatio = sanitizeFinite(em?.pylonRelayDamageRatio, 0.35, 0, 10);
  const rawPreRelayDmg = Math.max(0, preRelayTriggerDamage);
  let relayDmg = 0;
  if (scatterSourceProj === undefined) {
    const normalizedPreRelayDmg =
      relayProcNorm < 1 ? rawPreRelayDmg * relayProcNorm : rawPreRelayDmg;
    const safePreRelayDmg =
      scatterBaseDmg > 0
        ? Math.min(normalizedPreRelayDmg, scatterBaseDmg * ARC_PRECRIT_TRIGGER_CAP_MULT)
        : normalizedPreRelayDmg;
    relayDmg = safePreRelayDmg * relayRatio;
    if (!(relayDmg > 0)) {
      return false;
    }
  } else if (!(rawPreRelayDmg > 0 && relayRatio > 0)) {
    return false;
  }
  const relayShred = clamp(sanitizeFinite(em?.pylonRelayArmorShred, 0.45, 0, 1), 0, 1);

  clearScratchArray(pylonRelayCandidatesScratch);
  clearScratchArray(pylonRelayDistSqScratch);
  clearScratchArray(pylonRelayHitIdsScratch);
  clearScratchArray(pylonRelayAnchoredTargetsScratch);
  clearScratchArray(pylonRelayAnchoredXScratch);
  clearScratchArray(pylonRelayAnchoredYScratch);
  clearScratchArray(pylonRelayAnchoredTriggerDmgScratch);
  try {
    collectNearestAshersInRadius(
      state,
      pylon.x,
      pylon.y,
      relayRadiusPx,
      relayMaxTargets,
      pylonRelayCandidatesScratch,
      pylonRelayDistSqScratch,
    );
    // Empty-pylon protection: never burn per-pylon or global shared relay cooldown if 0 targets in range
    if (pylonRelayCandidatesScratch.length === 0) {
      return false;
    }
    pylon.relayCooldownTicks = relayCooldown;
    if (em !== undefined) {
      em.pylonGlobalRelayCooldownTicks = relayCooldown;
    }
    const scatterOriginX =
      scatterSourceProj !== undefined ? (scatterSourceProj.originX ?? state.turret.x) : 0;
    const scatterOriginY =
      scatterSourceProj !== undefined ? (scatterSourceProj.originY ?? state.turret.y) : 0;
    const distToPylon =
      scatterSourceProj !== undefined
        ? computeProjectileEffectiveDist(
            scatterSourceProj,
            scatterOriginX,
            scatterOriginY,
            pylon.x,
            pylon.y,
          )
        : 0;
    let relayArcsEmitted = 0;
    for (let k = 0; k < pylonRelayCandidatesScratch.length; k += 1) {
      const target = pylonRelayCandidatesScratch[k]!;
      if (!isAsherEngageable(target, state.tick)) {
        continue;
      }
      const wasAnchored = (target.arcAnchorTicksLeft ?? 0) > 0;
      const hitX = target.x;
      const hitY = target.y;
      let targetRawPreRelayDmg = rawPreRelayDmg;
      let targetRelayDmg = relayDmg;
      if (scatterSourceProj !== undefined) {
        // [Slice AC R3 P0-1] Native scatter turrets evaluate both scatter taper and range falloff
        // conservatively at max(distToPylon, distToTarget), closing forward-pylon double-taper bypass
        // on both #56 relays and #56 -> #42 linkage while keeping all 5 single-pellet turrets bit-identical.
        const distToTarget = computeProjectileEffectiveDist(
          scatterSourceProj,
          scatterOriginX,
          scatterOriginY,
          hitX,
          hitY,
        );
        const conservativeDist =
          Number.isFinite(distToPylon) && Number.isFinite(distToTarget)
            ? Math.max(distToPylon, distToTarget)
            : Number.NaN;
        const nativeScatterMult = getNativeScatterSingleHitMultAtDist(
          state,
          scatterSourceProj,
          conservativeDist,
        );
        const falloffMult = computeProjectileRangeFalloffMultAtDist(
          scatterSourceProj,
          conservativeDist,
        );
        targetRawPreRelayDmg = Math.max(
          0,
          rawPreRelayDmg * (nativeScatterMult > 1 ? nativeScatterMult : 1) * falloffMult,
        );
        const targetNormPreRelayDmg =
          relayProcNorm < 1 ? targetRawPreRelayDmg * relayProcNorm : targetRawPreRelayDmg;
        const targetSafePreRelayDmg =
          scatterBaseDmg > 0
            ? Math.min(targetNormPreRelayDmg, scatterBaseDmg * ARC_PRECRIT_TRIGGER_CAP_MULT)
            : targetNormPreRelayDmg;
        targetRelayDmg = targetSafePreRelayDmg * relayRatio;
        if (!(targetRelayDmg > 0)) {
          continue;
        }
      }
      const dx = hitX - pylon.x;
      const dy = hitY - pylon.y;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      pylonRelayOutcomeScratch.appliedDamage = 0;
      pylonRelayOutcomeScratch.clampedOrBlocked = false;
      invokeExpansionApplyDamage(
        callbacks,
        state,
        target,
        targetRelayDmg,
        relayShred,
        hitX,
        hitY,
        angle,
        'arc_chain',
        events,
        2,
        pylonRelayOutcomeScratch,
      );
      pylonRelayHitIdsScratch.push(target.id);
      if (target.hp <= 0) {
        callbacks.markAsherKilled?.();
      }
      callbacks.syncGridAdditions?.();
      events.push({
        type: 'arc_chain',
        tick: state.tick,
        fromX: pylon.x,
        fromY: pylon.y,
        toX: hitX,
        toY: hitY,
        damage: targetRelayDmg,
        viaPylon: true,
        arcSource: 'pylon',
      });
      relayArcsEmitted += 1;
      if (wasAnchored) {
        // [R51-D2] Honor Boss phase-gate clampedAppliedDamage on #56 -> #42 linkage:
        // 0 applied damage skips #42 chain entirely; clamped damage caps trigger dmg to appliedDamage.
        if (pylonRelayOutcomeScratch.clampedOrBlocked) {
          const clampedApplied = Math.max(0, pylonRelayOutcomeScratch.appliedDamage);
          if (clampedApplied > 0) {
            pylonRelayAnchoredTargetsScratch.push(target);
            pylonRelayAnchoredXScratch.push(hitX);
            pylonRelayAnchoredYScratch.push(hitY);
            pylonRelayAnchoredTriggerDmgScratch.push(Math.min(targetRawPreRelayDmg, clampedApplied));
          }
        } else {
          pylonRelayAnchoredTargetsScratch.push(target);
          pylonRelayAnchoredXScratch.push(hitX);
          pylonRelayAnchoredYScratch.push(hitY);
          pylonRelayAnchoredTriggerDmgScratch.push(targetRawPreRelayDmg);
        }
      }
    }

    // Linkage with #42 导弧磁锚: pass un-normalized pre-crit (or R51-D2 phase-clamped) trigger dmg
    // + #56's relayCooldown gating override (triggerArcConductorChain normalizes once with #56's
    // 39t gating cadence + 2.0x cap, zero double-normalization, exact #42/#56 = 0.50/0.35
    // across all 4 throttle tiers!), enforce PYLON_RELAY_SHARED_ARC_BUDGET (5) across #56 relay +
    // #42 chain, and pass triggering pylon.id + relay-electrocuted IDs as pre-visited to prevent double hits!
    let remainingArcBudget = Math.max(0, PYLON_RELAY_SHARED_ARC_BUDGET - relayArcsEmitted);
    if (
      em !== undefined &&
      em.hasArcConductor === true &&
      (em.arcDischargeCooldownTicks ?? 0) <= 0 &&
      pylonRelayAnchoredTargetsScratch.length > 0 &&
      remainingArcBudget > 0
    ) {
      for (let k = 0; k < pylonRelayAnchoredTargetsScratch.length; k += 1) {
        if (!((em.arcDischargeCooldownTicks ?? 0) <= 0) || remainingArcBudget <= 0) {
          break;
        }
        const anchoredTarget = pylonRelayAnchoredTargetsScratch[k]!;
        const used = triggerArcConductorChain(
          state,
          pylonRelayAnchoredXScratch[k]!,
          pylonRelayAnchoredYScratch[k]!,
          anchoredTarget,
          pylonRelayAnchoredTriggerDmgScratch[k]!,
          events,
          callbacks,
          pylon.id,
          pylonRelayHitIdsScratch,
          remainingArcBudget,
          relayCooldown,
        );
        remainingArcBudget = Math.max(0, remainingArcBudget - used);
      }
    }
    return true;
  } finally {
    clearScratchArray(pylonRelayCandidatesScratch);
    clearScratchArray(pylonRelayDistSqScratch);
    clearScratchArray(pylonRelayHitIdsScratch);
    clearScratchArray(pylonRelayAnchoredTargetsScratch);
    clearScratchArray(pylonRelayAnchoredXScratch);
    clearScratchArray(pylonRelayAnchoredYScratch);
    clearScratchArray(pylonRelayAnchoredTriggerDmgScratch);
    pylonRelayOutcomeScratch.appliedDamage = 0;
    pylonRelayOutcomeScratch.clampedOrBlocked = false;
  }
}

export function computeProjectileRangeFalloffMultAtDist(
  proj: Projectile,
  effectiveDist: number,
): number {
  const falloffRange =
    proj.falloffMaxRange !== undefined && proj.falloffMaxRange > 0
      ? proj.falloffMaxRange
      : proj.maxRange;
  const farMult =
    proj.farRangeDamageMult !== undefined && Number.isFinite(proj.farRangeDamageMult)
      ? proj.farRangeDamageMult <= 0
        ? 0
        : proj.farRangeDamageMult
      : 1;
  if (
    proj.bouncedCount !== 0 ||
    !(farMult < 1) ||
    falloffRange === undefined ||
    !Number.isFinite(falloffRange) ||
    proj.optimalRangeMax === undefined ||
    !Number.isFinite(proj.optimalRangeMax) ||
    proj.optimalRangeMax < 0 ||
    !(proj.optimalRangeMax < falloffRange)
  ) {
    return 1;
  }
  if (!Number.isFinite(effectiveDist)) {
    return farMult;
  }
  if (effectiveDist <= proj.optimalRangeMax) {
    return 1;
  }
  const span = falloffRange - proj.optimalRangeMax;
  const t = span > 0 ? clamp((effectiveDist - proj.optimalRangeMax) / span, 0, 1) : 1;
  return clamp(1 - t * (1 - farMult), 0, 1);
}

/**
 * Canonical weapon distance falloff multiplier shared by direct enemy hits (engine.ts)
 * and #56 pylon relays (cardsExpansion.ts), preserving pre-bankshot falloffMaxRange
 * and evaluating bounced path distance for wall-banked shots (blocking Euclidean bypass).
 */
export function computeProjectileRangeFalloffMult(
  proj: Projectile,
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
): number {
  const falloffRange =
    proj.falloffMaxRange !== undefined && proj.falloffMaxRange > 0
      ? proj.falloffMaxRange
      : proj.maxRange;
  const farMult =
    proj.farRangeDamageMult !== undefined && Number.isFinite(proj.farRangeDamageMult)
      ? proj.farRangeDamageMult <= 0
        ? 0
        : proj.farRangeDamageMult
      : 1;
  if (
    proj.bouncedCount !== 0 ||
    !(farMult < 1) ||
    falloffRange === undefined ||
    !Number.isFinite(falloffRange) ||
    proj.optimalRangeMax === undefined ||
    !Number.isFinite(proj.optimalRangeMax) ||
    proj.optimalRangeMax < 0 ||
    !(proj.optimalRangeMax < falloffRange)
  ) {
    return 1;
  }
  const effectiveDist = computeProjectileEffectiveDist(proj, originX, originY, targetX, targetY);
  return computeProjectileRangeFalloffMultAtDist(proj, effectiveDist);
}

function computePylonRelayTriggerDamage(
  state: SimState,
  proj: Projectile,
  pylonX: number,
  pylonY: number,
  deferNativeScatterDist = false,
): number {
  const em = state.expansionMods;
  let dmg = sanitizeFinite(proj.damage, 0, 0);
  if (proj.isCrit === true) {
    dmg /= resolveAppliedCritMult(state, proj.critMultApplied);
  }
  // Undo ONLY #56's own direct tax (never other stacked cards' direct taxes), clamped <= 2.0x scatter trigger base damage
  const ownTaxMult = sanitizeFinite(em?.pylonDirectDamageMult, 0.92, 0.05, 10);
  if (ownTaxMult < 1) {
    dmg /= ownTaxMult;
  }
  const specDmg = getUninflatedTurretBaseDamage(state);
  const pelletSpecDmg = getUninflatedPelletBaseDamage(state);
  const prismSplitInv = specDmg > 0 && pelletSpecDmg > specDmg ? pelletSpecDmg / specDmg : 1;
  if (prismSplitInv > 1) {
    // Cap #01 single-beam pylon graze restoration at 0.75x base damage
    // so an outer split beam never grants full 100% relay on top of 3 free pass-through beams
    dmg *= Math.max(1, prismSplitInv * 0.75);
  }
  if (!deferNativeScatterDist) {
    const nativeScatterMult = getNativeScatterSingleHitMult(state, proj, pylonX, pylonY);
    if (nativeScatterMult > 1) {
      dmg *= nativeScatterMult;
    }

    const ox = proj.originX ?? state.turret.x;
    const oy = proj.originY ?? state.turret.y;
    dmg *= computeProjectileRangeFalloffMult(proj, ox, oy, pylonX, pylonY);
  }

  if (
    em !== undefined &&
    proj.delivery !== 'returning_blade' &&
    proj.delivery !== 'delayed_mortar' &&
    proj.bouncedCount === 0 &&
    proj.isRicochetShot !== true &&
    (em.guardrailMaxWallBounces ?? 0) > 0
  ) {
    dmg *=
      proj.hasWallBounced === true
        ? sanitizeFinite(em.guardrailBankedDamageMult, 1.01, 0.05, 10)
        : sanitizeFinite(em.guardrailUnbankedDamageMult, 0.72, 0.05, 10);
  }
  return dmg;
}

export type PylonRelayOutcome = 'none' | 'relayed' | 'consumed';

export function peekEarliestProjectilePylonMetricExpansion(
  state: SimState,
  proj: Projectile,
  overrideCircleRadius?: number,
  maxSegmentT?: number,
): number {
  if (
    proj.isDeployableShot === true ||
    proj.isRicochetShot === true ||
    proj.bouncedCount > 0
  ) {
    return Number.POSITIVE_INFINITY;
  }
  if (proj.delivery === 'returning_blade' && proj.pierceLeft < 0) {
    return Number.POSITIVE_INFINITY;
  }
  const em = state.expansionMods;
  const globalCd = em?.pylonGlobalRelayCooldownTicks ?? 0;
  if (!Number.isFinite(globalCd) || globalCd > 0) {
    return Number.POSITIVE_INFINITY;
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const projRadius = overrideCircleRadius ?? proj.radius;
  if (
    !Number.isFinite(projRadius) ||
    projRadius < 0 ||
    (overrideCircleRadius !== undefined && (!Number.isFinite(proj.x) || !Number.isFinite(proj.y)))
  ) {
    return Number.POSITIVE_INFINITY;
  }
  let bestMetric = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'arc_pylon' ||
      (!d.permanent && (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0)) ||
      !Number.isFinite(d.relayCooldownTicks) ||
      d.relayCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) {
      continue;
    }
    const combinedR = projRadius + d.radius;
    if (!Number.isFinite(combinedR) || combinedR < 0) {
      continue;
    }
    let hit: boolean;
    let metric: number;
    if (overrideCircleRadius !== undefined) {
      const dx = proj.x - d.x;
      const dy = proj.y - d.y;
      const distSq = dx * dx + dy * dy;
      hit = Number.isFinite(distSq) && distSq <= combinedR * combinedR;
      if (hit && maxSegmentT !== undefined && !(distSq <= maxSegmentT + 1e-9)) {
        hit = false;
      }
      metric = distSq;
    } else {
      hit = testSegmentCircle(proj.prevX, proj.prevY, proj.x, proj.y, d.x, d.y, combinedR);
      if (hit && maxSegmentT !== undefined && !(segmentCircleScratch.tHit <= maxSegmentT + 1e-9)) {
        hit = false;
      }
      metric = segmentCircleScratch.tHit;
    }
    if (
      hit &&
      metric < bestMetric &&
      hasEngageableAsherInRadius(state, d.x, d.y, relayRadiusPx)
    ) {
      bestMetric = metric;
    }
  }
  return bestMetric;
}

export function checkProjectilePylonRelayExpansion(
  state: SimState,
  proj: Projectile,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  overrideCircleRadius?: number,
  maxSegmentT?: number,
): PylonRelayOutcome {
  if (
    proj.isDeployableShot === true ||
    proj.isRicochetShot === true ||
    proj.bouncedCount > 0
  ) {
    return 'none';
  }
  if (proj.delivery === 'returning_blade' && proj.pierceLeft < 0) {
    return 'none';
  }
  const em = state.expansionMods;
  const globalCd = em?.pylonGlobalRelayCooldownTicks ?? 0;
  if (!Number.isFinite(globalCd) || globalCd > 0) {
    return 'none';
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return 'none';
  }
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const projRadius = overrideCircleRadius ?? proj.radius;
  if (
    !Number.isFinite(projRadius) ||
    projRadius < 0 ||
    (overrideCircleRadius !== undefined && (!Number.isFinite(proj.x) || !Number.isFinite(proj.y)))
  ) {
    return 'none';
  }
  let bestPylon: DeployableEntity | null = null;
  let bestMetric = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'arc_pylon' ||
      (!d.permanent && (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0)) ||
      !Number.isFinite(d.relayCooldownTicks) ||
      d.relayCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) {
      continue;
    }
    const combinedR = projRadius + d.radius;
    if (!Number.isFinite(combinedR) || combinedR < 0) {
      continue;
    }
    let hit: boolean;
    let metric: number;
    if (overrideCircleRadius !== undefined) {
      const dx = proj.x - d.x;
      const dy = proj.y - d.y;
      const distSq = dx * dx + dy * dy;
      hit = Number.isFinite(distSq) && distSq <= combinedR * combinedR;
      if (hit && maxSegmentT !== undefined && !(distSq <= maxSegmentT + 1e-9)) {
        hit = false;
      }
      metric = distSq;
    } else {
      hit = testSegmentCircle(proj.prevX, proj.prevY, proj.x, proj.y, d.x, d.y, combinedR);
      if (hit && maxSegmentT !== undefined && !(segmentCircleScratch.tHit <= maxSegmentT + 1e-9)) {
        hit = false;
      }
      metric = segmentCircleScratch.tHit;
    }
    if (
      hit &&
      hasEngageableAsherInRadius(state, d.x, d.y, relayRadiusPx) &&
      (metric < bestMetric || (metric === bestMetric && bestPylon !== null && d.id < bestPylon.id))
    ) {
      bestMetric = metric;
      bestPylon = d;
    }
  }
  if (bestPylon !== null) {
    const usePerTargetScatterDist = getNativeScatterCloseMult(state) > 1;
    const triggerDamage = computePylonRelayTriggerDamage(
      state,
      proj,
      bestPylon.x,
      bestPylon.y,
      usePerTargetScatterDist,
    );
    if (
      triggerArcPylonRelay(
        state,
        bestPylon,
        triggerDamage,
        events,
        callbacks,
        usePerTargetScatterDist ? proj : undefined,
      )
    ) {
      // Pass-through relay does NOT consume projectile pierce (0.40s global cooldown & shared arc budget <= 5 still enforced)
      return 'relayed';
    }
  }
  return 'none';
}

export function peekEarliestMortarPylonDistSqExpansion(
  state: SimState,
  tx: number,
  ty: number,
  blastRadius: number,
): number {
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(blastRadius) || blastRadius < 0) {
    return Number.POSITIVE_INFINITY;
  }
  const em = state.expansionMods;
  const globalCd = em?.pylonGlobalRelayCooldownTicks ?? 0;
  if (!Number.isFinite(globalCd) || globalCd > 0) {
    return Number.POSITIVE_INFINITY;
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'arc_pylon' ||
      (!d.permanent && (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0)) ||
      !Number.isFinite(d.relayCooldownTicks) ||
      d.relayCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) {
      continue;
    }
    const dx = d.x - tx;
    const dy = d.y - ty;
    const distSq = dx * dx + dy * dy;
    const reach = blastRadius + d.radius;
    if (
      Number.isFinite(reach) &&
      reach >= 0 &&
      Number.isFinite(distSq) &&
      distSq <= reach * reach &&
      distSq < bestDistSq &&
      hasEngageableAsherInRadius(state, d.x, d.y, relayRadiusPx)
    ) {
      bestDistSq = distSq;
    }
  }
  return bestDistSq;
}

export function checkMortarPylonRelayExpansion(
  state: SimState,
  tx: number,
  ty: number,
  blastRadius: number,
  detDamage: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  isCrit = false,
  critMultApplied?: number,
): void {
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(blastRadius) || blastRadius < 0) {
    return;
  }
  const em = state.expansionMods;
  const globalCd = em?.pylonGlobalRelayCooldownTicks ?? 0;
  if (!Number.isFinite(globalCd) || globalCd > 0) {
    return;
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return;
  }
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  let bestPylon: DeployableEntity | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'arc_pylon' ||
      (!d.permanent && (!Number.isFinite(d.remainingTicks) || d.remainingTicks <= 0)) ||
      !Number.isFinite(d.relayCooldownTicks) ||
      d.relayCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) {
      continue;
    }
    const dx = d.x - tx;
    const dy = d.y - ty;
    const distSq = dx * dx + dy * dy;
    const reach = blastRadius + d.radius;
    if (
      Number.isFinite(reach) &&
      reach >= 0 &&
      Number.isFinite(distSq) &&
      distSq <= reach * reach &&
      hasEngageableAsherInRadius(state, d.x, d.y, relayRadiusPx) &&
      (distSq < bestDistSq || (distSq === bestDistSq && bestPylon !== null && d.id < bestPylon.id))
    ) {
      bestDistSq = distSq;
      bestPylon = d;
    }
  }
  if (bestPylon !== null) {
    const rawPreCrit = isCrit ? detDamage / resolveAppliedCritMult(state, critMultApplied) : detDamage;
    const ownTaxMult = sanitizeFinite(em?.pylonDirectDamageMult, 0.92, 0.05, 10);
    const preCritDetDamage = ownTaxMult < 1 ? rawPreCrit / ownTaxMult : rawPreCrit;
    triggerArcPylonRelay(state, bestPylon, preCritDetDamage, events, callbacks);
  }
}

// Batch 2B Runtime Helpers (#24, #30, #38, #44, #57)
const RESONANCE_MATCHED_VOLLEY_CAP = 16;
const CAPACITOR_VOLLEY_TABLE_CAP = 8;
const CAPACITOR_DECAY_INITIAL_TICKS = 120;
const CAPACITOR_DECAY_STEP_TICKS = 60;

function resetBatch2BCombatState(em: ExpansionCardModifiers, resetCooldowns: boolean): void {
  if (em.hasFurnaceOverpressure === true) {
    em.furnaceStacks = 0; em.furnaceHeatAccum = 0; em.furnaceIdleTicks = 0; em.furnaceOverpressureArmed = false; em.furnaceLastBlastShotSeq = 0;
  }
  if (em.hasResonanceCrater === true) {
    em.resonanceAnchorStacks = 0; em.resonanceAnchorExpireTick = -1; em.resonanceMatchedVolleyId = 0;
    if (Array.isArray(em.resonanceMatchedVolleyIds)) em.resonanceMatchedVolleyIds.length = 0;
    else em.resonanceMatchedVolleyIds = [];
    em.resonancePendingVolleyId = 0; em.resonancePendingX = 0; em.resonancePendingY = 0;
    if (resetCooldowns) em.resonanceCooldownTicks = 0;
  }
  if (em.hasCapacitorStrike === true) {
    em.capacitorChargeCount = 0; em.capacitorLastVolleyId = 0; em.capacitorVolleyHitsUsed = 0; em.capacitorDecayTicks = 0; em.capacitorLastTargetId = 0;
    if (Array.isArray(em.capacitorVolleyIds)) em.capacitorVolleyIds.length = 0;
    else em.capacitorVolleyIds = [];
    if (Array.isArray(em.capacitorVolleyHits)) em.capacitorVolleyHits.length = 0;
    else em.capacitorVolleyHits = [];
    if (resetCooldowns) em.capacitorCooldownTicks = 0;
  }
  if (em.hasSlagMineStake === true) {
    em.slagMineLastFireTick = -1;
    if (resetCooldowns) em.slagMineSpawnCooldownTicks = Math.max(1, Math.trunc(em.slagMineSpawnIntervalTicks ?? Math.round(SLAG_MINE_CFG.spawnIntervalSec * TICK_RATE)));
  }
}

const ZERO_CIRCULAR_BLAST_RESULT = { hitCount: 0, anyKilled: false } as const;
const circularBlastResultScratch = { hitCount: 0, anyKilled: false };

export function applyCircularExpansionBlast(
  state: SimState, cx: number, cy: number, radiusPx: number, rawDamage: number, armorShred: number,
  knockbackPx: number, damageSource: ExpansionDamageSource, events: SimEvent[], callbacks: ExpansionDamageCallbacks,
  overlapIds?: number[], overlapCounts?: number[], killedOut?: Asher[],
): { readonly hitCount: number; readonly anyKilled: boolean } {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(radiusPx) ||
    radiusPx < 0 ||
    !Number.isFinite(rawDamage) ||
    rawDamage < 0
  ) {
    return ZERO_CIRCULAR_BLAST_RESULT;
  }
  clearScratchArray(batch2bBlastTargetsScratch); clearScratchArray(batch2bBlastSurvivedScratch);
  let hitCount = 0; let anyKilled = false;
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (!isAsherEngageable(a, state.tick)) continue;
      const dx = a.x - cx; const dy = a.y - cy; const reach = radiusPx + a.radius;
      if (reach >= 0 && dx * dx + dy * dy <= reach * reach) batch2bBlastTargetsScratch.push(a);
    }
    if (batch2bBlastTargetsScratch.length > 1) batch2bBlastTargetsScratch.sort(compareAshersById);
    for (let i = 0; i < batch2bBlastTargetsScratch.length; i += 1) {
      const target = batch2bBlastTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) continue;
      let effectiveDamage = rawDamage;
      if (overlapIds !== undefined && overlapCounts !== undefined) {
        let slot = -1;
        for (let oi = 0; oi < overlapIds.length; oi += 1) {
          if (overlapIds[oi] === target.id) { slot = oi; break; }
        }
        const prevHits = slot >= 0 ? overlapCounts[slot]! : 0;
        if (slot >= 0) overlapCounts[slot] = prevHits + 1;
        else { overlapIds.push(target.id); overlapCounts.push(1); }
        if (prevHits === 1) effectiveDamage = rawDamage * 0.5;
        else if (prevHits === 2) effectiveDamage = rawDamage * 0.25;
        else if (prevHits >= 3) continue;
      }
      const dx = target.x - cx; const dy = target.y - cy;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      invokeExpansionApplyDamage(callbacks, state, target, effectiveDamage, armorShred, target.x, target.y, angle, damageSource, events, 2);
      hitCount += 1;
      if (target.hp <= 0) {
        anyKilled = true;
        callbacks.markAsherKilled?.();
        if (killedOut !== undefined) killedOut.push(target);
      }
      else if (knockbackPx > 0) {
        if (callbacks.queueKnockback !== undefined) callbacks.queueKnockback(target, knockbackPx);
        else batch2bBlastSurvivedScratch.push(target);
      }
      callbacks.syncGridAdditions?.();
    }
    if (batch2bBlastSurvivedScratch.length > 0 && callbacks.applyImmediateKnockback !== undefined && knockbackPx > 0) {
      callbacks.applyImmediateKnockback(state, batch2bBlastSurvivedScratch, knockbackPx);
    }
  } finally { clearScratchArray(batch2bBlastTargetsScratch); clearScratchArray(batch2bBlastSurvivedScratch); }
  circularBlastResultScratch.hitCount = hitCount;
  circularBlastResultScratch.anyKilled = anyKilled;
  return circularBlastResultScratch;
}

function detonateFurnaceOverpressureBlast(
  state: SimState, x: number, y: number, stacks: number, events: SimEvent[], callbacks: ExpansionDamageCallbacks,
): void {
  const em = state.expansionMods;
  if (em === undefined || stacks <= 0) return;
  const radiusRoad = sanitizeFinite(em.furnaceBlastRadiusRoadUnits, FURNACE_CFG.blastRadiusRoadUnits, 1, 10_000);
  const dmgPerStack = sanitizeFinite(em.furnaceBlastDamagePerStack, FURNACE_CFG.blastDamagePerStack, 0, 1_000_000);
  const dmgCap = sanitizeFinite(em.furnaceBlastDamageCap, FURNACE_CFG.blastDamageCap, 1, 1_000_000);
  const shred = clamp(sanitizeFinite(em.furnaceBlastArmorShred, FURNACE_CFG.blastArmorShred, 0, 1), 0, 1);
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const radiusPx = radiusRoad * ROAD_TO_WORLD_SCALE;
  const blastDamage = round2(Math.min(dmgCap, dmgPerStack * stacks) * tuningMult);
  const kbPx =
    FURNACE_BLAST_KNOCKBACK_ROAD_UNITS *
    ROAD_TO_WORLD_SCALE *
    sanitizeFinite(state.cardMods.snareKnockbackMult, 1, 0, 100) *
    getGlobalKnockbackMultExpansion(state);
  const eventsStart = events.length;
  const res = applyCircularExpansionBlast(state, x, y, radiusPx, blastDamage, shred, kbPx, 'furnace_blast', events, callbacks);
  events.push({ type: 'furnace_blast', tick: state.tick, x, y, radiusPx, stacks, damage: blastDamage, hitCount: res.hitCount, eventSpan: events.length - eventsStart });
}

function handleVacuumSlipstreamHit(state: SimState, proj: Projectile, asherId: number, isBoss: boolean, hitX: number, hitY: number): void {
  const em = state.expansionMods;
  if (em?.hasVacuumSlipstream !== true || proj.vacuumLaneSpawned === true) return;
  const ids = proj.vacuumHitIds ?? (proj.vacuumHitIds = []);
  if (hasId(ids, asherId)) return;
  const w = state.world; const minY = TOP_ENGAGE_Y; const maxY = Math.max(minY + 12, w.defenseLineY - 12);
  const safeHitX = sanitizeFinite(hitX, state.turret.x, w.roadLeft, w.roadRight);
  const safeHitY = sanitizeFinite(hitY, minY, minY, maxY);
  if (ids.length === 0) { proj.vacuumFirstHitX = safeHitX; proj.vacuumFirstHitY = safeHitY; }
  ids.push(asherId);
  const minDistinct = sanitizeInt(em.vacuumMinDistinctHits, VACUUM_CFG.minDistinctHits, 1, 100);
  if (ids.length < minDistinct && !isBoss) return;
  proj.vacuumLaneSpawned = true;
  let x0 = sanitizeFinite(proj.vacuumFirstHitX, safeHitX, w.roadLeft, w.roadRight);
  let y0 = sanitizeFinite(proj.vacuumFirstHitY, safeHitY, minY, maxY);
  let x1 = safeHitX; let y1 = safeHitY;
  const segLen = Math.hypot(x1 - x0, y1 - y0);
  const minLaneLenPx = 180;
  if (segLen < minLaneLenPx) {
    const rawSpd = Number.isFinite(proj.vx) && Number.isFinite(proj.vy) ? Math.hypot(proj.vx, proj.vy) : 0;
    const spd = Number.isFinite(rawSpd) ? rawSpd : 0;
    const ux = segLen > 1e-4 ? (x1 - x0) / segLen : (spd > 1e-6 ? proj.vx / spd : 0);
    const uy = segLen > 1e-4 ? (y1 - y0) / segLen : (spd > 1e-6 ? proj.vy / spd : -1);
    const midX = (x0 + x1) * 0.5; const midY = (y0 + y1) * 0.5;
    const halfExt = minLaneLenPx * 0.5;
    x0 = clamp(midX - ux * halfExt, w.roadLeft, w.roadRight); y0 = clamp(midY - uy * halfExt, minY, maxY);
    x1 = clamp(midX + ux * halfExt, w.roadLeft, w.roadRight); y1 = clamp(midY + uy * halfExt, minY, maxY);
  }
  const lanes = getOrInitVacuumLanes(state);
  const maxLanes = sanitizeInt(em.vacuumMaxActiveLanes, VACUUM_CFG.maxActiveLanes, 1, 16);
  while (lanes.length >= maxLanes) lanes.shift();
  const defaultDurTicks = Math.max(1, Math.round(VACUUM_CFG.laneDurationSec * TICK_RATE));
  const durTicks = sanitizeInt(em.vacuumLaneDurationTicks, defaultDurTicks, 1, 36_000);
  const laneWidthRoad = sanitizeFinite(em.vacuumLaneWidthRoadUnits, VACUUM_CFG.laneWidthRoadUnits, 1, 10_000);
  const halfWidthPx = laneWidthRoad * 0.5 * ROAD_TO_WORLD_SCALE;
  const laneId = state.nextEntityId; state.nextEntityId += 1;
  lanes.push({ id: laneId, x0, y0, x1, y1, halfWidthPx, remainingTicks: durTicks, maxTicks: durTicks, createdAtTick: state.tick });
}

export function computeVacuumBossDamageMult(
  state: SimState,
  asher: Asher,
  isRicochetShot: boolean,
  piercedBeforeHit = 0,
): number {
  const lanes = state.vacuumLanes;
  const em = state.expansionMods;
  if (
    em?.hasVacuumSlipstream !== true ||
    isRicochetShot ||
    (!asher.isBoss && !(piercedBeforeHit >= 1)) ||
    !Array.isArray(lanes) ||
    lanes.length === 0
  ) {
    return 1;
  }
  const bossBonus = sanitizeFinite(em.vacuumBossInLaneDamageBonus, VACUUM_CFG.bossInLaneDamageBonus, 0, 10);
  for (let l = 0; l < lanes.length; l += 1) {
    const lane = lanes[l]!;
    if (
      !Number.isFinite(lane.remainingTicks) ||
      lane.remainingTicks <= 0 ||
      !Number.isFinite(lane.x0) ||
      !Number.isFinite(lane.y0) ||
      !Number.isFinite(lane.x1) ||
      !Number.isFinite(lane.y1) ||
      !Number.isFinite(lane.halfWidthPx) ||
      lane.halfWidthPx <= 0
    ) continue;
    const sx = lane.x1 - lane.x0; const sy = lane.y1 - lane.y0; const segLenSq = sx * sx + sy * sy;
    const t = segLenSq > 1e-9 ? clamp(((asher.x - lane.x0) * sx + (asher.y - lane.y0) * sy) / segLenSq, 0, 1) : 0;
    const dx = lane.x0 + t * sx - asher.x; const dy = lane.y0 + t * sy - asher.y;
    const reach = lane.halfWidthPx + asher.radius;
    if (dx * dx + dy * dy <= reach * reach) return 1 + bossBonus;
  }
  return 1;
}

export function stepVacuumSlipstreamPullExpansion(state: SimState): void {
  const lanes = state.vacuumLanes;
  if (state.phase !== 'combat' || !Array.isArray(lanes) || lanes.length === 0) return;
  const pullSpeed = sanitizeFinite(state.expansionMods?.vacuumPullSpeedRoadUnitsPerSec, VACUUM_CFG.pullSpeedRoadUnitsPerSec, 0, 10_000);
  const basePullPxPerTick = (pullSpeed * ROAD_TO_WORLD_SCALE) / TICK_RATE;
  if (!(basePullPxPerTick > 0)) return;
  const { ashers, world } = state;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.isBoss || a.hp <= 0 || isAsherInvulnerable(a) || !(a.y > TOP_ENGAGE_Y)) continue;
    // R42-B2B-1 / R53-D2: skip ALL halted/stunned/wall-stopped ashers (!(vy > 0) || stunTicksLeft > 0),
    // so #44-stunned and melee-stopped units cannot be funneled laterally into same-X overlap.
    if (!(a.vy > 0) || (a.stunTicksLeft ?? 0) > 0) continue;
    let bestDx = 0; let bestDistSq = Number.POSITIVE_INFINITY; let bestLaneId = Number.POSITIVE_INFINITY; let matched = false;
    for (let l = 0; l < lanes.length; l += 1) {
      const lane = lanes[l]!;
      if (
        !Number.isFinite(lane.remainingTicks) ||
        lane.remainingTicks <= 0 ||
        !Number.isFinite(lane.x0) ||
        !Number.isFinite(lane.y0) ||
        !Number.isFinite(lane.x1) ||
        !Number.isFinite(lane.y1) ||
        !Number.isFinite(lane.halfWidthPx) ||
        lane.halfWidthPx <= 0
      ) continue;
      const sx = lane.x1 - lane.x0; const sy = lane.y1 - lane.y0; const segLenSq = sx * sx + sy * sy;
      const t = segLenSq > 1e-9 ? clamp(((a.x - lane.x0) * sx + (a.y - lane.y0) * sy) / segLenSq, 0, 1) : 0;
      const dx = lane.x0 + t * sx - a.x; const dy = lane.y0 + t * sy - a.y;
      const distSq = dx * dx + dy * dy; const reach = lane.halfWidthPx + a.radius;
      if (distSq <= reach * reach && (distSq < bestDistSq || (distSq === bestDistSq && lane.id < bestLaneId))) {
        bestDistSq = distSq; bestLaneId = lane.id; bestDx = dx; matched = true;
      }
    }
    if (!matched || Math.abs(bestDx) <= 1e-6) continue;
    const maxPullPx = basePullPxPerTick * (1 - 0.5 * resolveEffectiveKnockbackResist(a));
    if (!(maxPullPx > 0)) continue;
    const stepX = Math.abs(bestDx) <= maxPullPx ? bestDx : bestDx > 0 ? maxPullPx : -maxPullPx;
    const minX = world.roadLeft + a.radius; const maxX = world.roadRight - a.radius;
    const nextX =
      minX > maxX ? (world.roadLeft + world.roadRight) * 0.5 : clamp(a.x + stepX, minX, maxX);
    if (nextX !== a.x) {
      a.x = nextX;
      invalidateRailCorridorDrCache();
    }
  }
}

function isResonanceVolleyReset(em: ExpansionCardModifiers, volleyId: number): boolean {
  if (volleyId <= 0) return false;
  const ring = em.resonanceMatchedVolleyIds;
  if (!Array.isArray(ring)) return false;
  for (let i = 0; i < ring.length; i += 1) if (ring[i] === -volleyId) return true;
  return false;
}

function isResonanceVolleyMatched(em: ExpansionCardModifiers, volleyId: number): boolean {
  if (volleyId <= 0) return false;
  const ring = em.resonanceMatchedVolleyIds;
  if (Array.isArray(ring)) {
    for (let i = 0; i < ring.length; i += 1) {
      const entry = ring[i]!;
      if (entry === volleyId) return true;
      if (entry === -volleyId) return false;
    }
  }
  return em.resonanceMatchedVolleyId === volleyId;
}

function isResonanceVolleyResolved(em: ExpansionCardModifiers, volleyId: number): boolean {
  if (volleyId <= 0) return false;
  if (em.resonanceMatchedVolleyId === volleyId) return true;
  const ring = em.resonanceMatchedVolleyIds;
  if (!Array.isArray(ring)) return false;
  for (let i = 0; i < ring.length; i += 1) {
    const entry = ring[i]!;
    if (entry === volleyId || entry === -volleyId) return true;
  }
  return false;
}

function recordResonanceMatchedVolley(em: ExpansionCardModifiers, volleyId: number, isReset = false): void {
  if (volleyId <= 0) return;
  if (volleyId > (em.resonanceMatchedVolleyId ?? 0)) em.resonanceMatchedVolleyId = volleyId;
  const ring = Array.isArray(em.resonanceMatchedVolleyIds)
    ? em.resonanceMatchedVolleyIds
    : (em.resonanceMatchedVolleyIds = []);
  const encoded = isReset ? -volleyId : volleyId;
  for (let i = 0; i < ring.length; i += 1) {
    if (ring[i] === volleyId || ring[i] === -volleyId) {
      ring[i] = encoded;
      return;
    }
  }
  if (ring.length < RESONANCE_MATCHED_VOLLEY_CAP) { ring.push(encoded); return; }
  let oldestIdx = 0; let oldestId = Number.MAX_SAFE_INTEGER;
  for (let i = 0; i < ring.length; i += 1) {
    const id = Math.abs(ring[i] ?? 0);
    if (id < oldestId) { oldestId = id; oldestIdx = i; }
  }
  ring[oldestIdx] = encoded;
}

function setResonanceAnchor(state: SimState, em: ExpansionCardModifiers, x: number, y: number, volleyId: number, isReset = false): void {
  const durTicks = Math.max(1, Math.trunc(em.resonanceAnchorDurationTicks ?? Math.round(RESONANCE_CFG.anchorDurationSec * TICK_RATE)));
  em.resonanceAnchorX = x; em.resonanceAnchorY = y;
  em.resonanceAnchorStacks = (em.resonanceCooldownTicks ?? 0) > 0 ? 0 : 1;
  em.resonanceAnchorExpireTick = state.tick + durTicks;
  recordResonanceMatchedVolley(em, volleyId, isReset);
  em.resonancePendingVolleyId = 0; em.resonancePendingX = 0; em.resonancePendingY = 0;
}

function commitPendingResonanceAnchor(state: SimState, em: ExpansionCardModifiers): void {
  const pendId = em.resonancePendingVolleyId ?? 0;
  if (pendId <= 0) return;
  if (pendId < (em.resonanceMatchedVolleyId ?? 0) || isResonanceVolleyResolved(em, pendId)) {
    em.resonancePendingVolleyId = 0; em.resonancePendingX = 0; em.resonancePendingY = 0;
    return;
  }
  setResonanceAnchor(state, em, em.resonancePendingX ?? 0, em.resonancePendingY ?? 0, pendId, true);
}

function distSqPointToSegment(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const sx = x1 - x0; const sy = y1 - y0; const lenSq = sx * sx + sy * sy;
  if (lenSq <= 1e-9) { const dx = px - x0; const dy = py - y0; return dx * dx + dy * dy; }
  const t = clamp(((px - x0) * sx + (py - y0) * sy) / lenSq, 0, 1);
  const dx = px - (x0 + sx * t); const dy = py - (y0 + sy * t);
  return dx * dx + dy * dy;
}

function getMaxLiveAsherRadius(state: SimState): number {
  let maxEnemyR = 28;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.hp > 0 && a.radius > maxEnemyR) {
      maxEnemyR = sanitizeFinite(a.radius, maxEnemyR, 0, 200);
    }
  }
  return maxEnemyR;
}

function canResonanceProjectileStillHit(
  p: Projectile,
  isCurrentHittingProj: boolean,
  currentProjWillContinuePierce = false,
): boolean {
  if (p.consumed === true) return false;
  if (p.delivery === 'delayed_mortar') return true;
  if (p.delivery === 'returning_blade') {
    if (p.bladePhase === 'return') {
      return isCurrentHittingProj ? p.pierceLeft > 0 || currentProjWillContinuePierce : p.pierceLeft >= 0;
    }
    return true;
  }
  return isCurrentHittingProj ? p.pierceLeft > 0 || currentProjWillContinuePierce : p.pierceLeft >= 0;
}

function canProjectileReachResonanceAnchor(
  state: SimState,
  p: Projectile,
  ax: number,
  ay: number,
  anchorR: number,
  maxEnemyR = 28,
  isCurrentHittingProj = false,
  currentProjWillContinuePierce = false,
  curHitX?: number,
  curHitY?: number,
): boolean {
  const pRadius = sanitizeFinite(p.radius, 5, 0, 100);
  const reach = anchorR + pRadius + maxEnemyR;
  const reachSq = reach * reach;
  const hasCurHit =
    isCurrentHittingProj &&
    curHitX !== undefined &&
    curHitY !== undefined &&
    Number.isFinite(curHitX) &&
    Number.isFinite(curHitY);
  if (p.delivery === 'returning_blade') {
    const apexX = p.targetX ?? p.x;
    const apexY = p.targetY ?? p.y;
    const phase = p.bladePhase ?? 'outbound';
    const blastR = sanitizeFinite(p.blastRadius, 0, 0, 10_000);
    const canHitPreReturn = isCurrentHittingProj
      ? p.pierceLeft > 0 || currentProjWillContinuePierce
      : p.pierceLeft >= 0;
    let bladeSweepStartX = p.x;
    let bladeSweepStartY = p.y;
    let hasBladeSameTickSweep = false;
    if (hasCurHit && Number.isFinite(p.prevX) && Number.isFinite(p.prevY)) {
      const stepX = p.x - p.prevX;
      const stepY = p.y - p.prevY;
      const stepLenSq = stepX * stepX + stepY * stepY;
      if (stepLenSq > 1e-9) {
        const uHit = clamp(
          ((curHitX! - p.prevX) * stepX + (curHitY! - p.prevY) * stepY) / stepLenSq,
          0,
          1,
        );
        bladeSweepStartX = p.prevX + stepX * uHit;
        bladeSweepStartY = p.prevY + stepY * uHit;
        hasBladeSameTickSweep = uHit < 1 - 1e-9;
      }
    }
    if (phase === 'outbound' && canHitPreReturn) {
      if (
        distSqPointToSegment(ax, ay, p.x, p.y, apexX, apexY) <= reachSq ||
        (hasBladeSameTickSweep &&
          distSqPointToSegment(ax, ay, bladeSweepStartX, bladeSweepStartY, p.x, p.y) <= reachSq)
      ) {
        return true;
      }
    }
    if ((phase === 'outbound' || phase === 'hover') && canHitPreReturn) {
      const hoverReach = anchorR + Math.max(pRadius, blastR) + maxEnemyR;
      const hdx = ax - apexX;
      const hdy = ay - apexY;
      if (hdx * hdx + hdy * hdy <= hoverReach * hoverReach) return true;
    }
    if (phase === 'return' && !canHitPreReturn) return false;
    const sx = phase === 'return' ? (p.returnStartX ?? apexX) : apexX;
    const sy = phase === 'return' ? (p.returnStartY ?? apexY) : apexY;
    const ex = state.turret.x;
    const ey = state.turret.y;
    const chordX = ex - sx;
    const chordY = ey - sy;
    const chordLen = Math.hypot(chordX, chordY);
    const perpX = chordLen > 1e-6 ? -chordY / chordLen : 1;
    const perpY = chordLen > 1e-6 ? chordX / chordLen : 0;
    const flankSign = p.returnFlankSign === -1 ? -1 : 1;
    const peakArc = flankSign * Math.min(blastR * 0.85, BLADE_MAX_FLANK_ARC);
    const startU = phase === 'return' ? clamp(sanitizeFinite(p.returnProgress, 0, 0, 1), 0, 1) : 0;
    const minClampedX = state.world.roadLeft + pRadius;
    const maxClampedX = state.world.roadRight - pRadius;
    const arcReach = reach + 0.5;
    const arcReachSq = arcReach * arcReach;
    if (phase === 'return' && hasBladeSameTickSweep) {
      if (
        distSqPointToSegment(ax, ay, bladeSweepStartX, bladeSweepStartY, p.x, p.y) <= arcReachSq
      ) {
        return true;
      }
    }
    let prevQx = phase === 'return' ? p.x : sx;
    let prevQy = phase === 'return' ? p.y : sy;
    const segs = 8;
    const spanU = 1 - startU;
    for (let s = 1; s <= segs; s += 1) {
      const u = startU + (spanU * s) / segs;
      const arcScale = 4 * u * (1 - u);
      const qx = clamp(sx + chordX * u + perpX * peakArc * arcScale, minClampedX, maxClampedX);
      const qy = sy + chordY * u + perpY * peakArc * arcScale;
      if (distSqPointToSegment(ax, ay, prevQx, prevQy, qx, qy) <= arcReachSq) return true;
      prevQx = qx;
      prevQy = qy;
    }
    return false;
  }
  const vx = p.vx; const vy = p.vy; const vSq = vx * vx + vy * vy;
  if (vSq <= 1e-9) { const dx = ax - p.x; const dy = ay - p.y; return dx * dx + dy * dy <= reachSq; }
  const speed = Math.sqrt(vSq);
  const hasMaxRange = p.maxRange !== undefined && Number.isFinite(p.maxRange) && p.maxRange > 0;
  const traveled = sanitizeFinite(p.traveledDist, 0, 0, 1e9);
  const tMax = hasMaxRange ? Math.max(0, p.maxRange! - traveled) / speed : Number.POSITIVE_INFINITY;
  const canWallBounce =
    (p.wallBouncesLeft ?? 0) > 0 &&
    p.isDeployableShot !== true &&
    p.isRicochetShot !== true &&
    p.bouncedCount === 0 &&
    (vx < -1e-6 || vx > 1e-6);
  const wallX = vx < 0 ? state.world.roadLeft : state.world.roadRight;
  const tWall = canWallBounce ? (wallX - p.x) / vx : -1;
  const t1Max = canWallBounce && tWall >= 0 && tWall < tMax ? tWall : tMax;
  let tMin = 0;
  if (hasCurHit && Number.isFinite(p.prevX) && Number.isFinite(p.prevY)) {
    const tPrev = ((p.prevX - p.x) * vx + (p.prevY - p.y) * vy) / vSq;
    if (tPrev < 0) {
      const tHit = ((curHitX! - p.x) * vx + (curHitY! - p.y) * vy) / vSq;
      tMin = clamp(tHit, tPrev, 0);
    }
  }
  const rawT = ((ax - p.x) * vx + (ay - p.y) * vy) / vSq;
  const t = clamp(rawT, tMin, Math.max(tMin, t1Max));
  const cx = p.x + vx * t; const cy = p.y + vy * t;
  const dx = ax - cx; const dy = ay - cy;
  if (dx * dx + dy * dy <= reachSq) return true;
  if (canWallBounce && tWall >= 0 && tWall <= tMax) {
    const wallY = p.y + vy * tWall;
    if (wallY >= -8 && wallY <= state.world.height) {
      const bx = vx < 0 ? state.world.roadLeft + 0.5 : state.world.roadRight - 0.5;
      const by = wallY;
      let rvx = -vx;
      let rvy = vy;
      const maxAllowedVy = -Math.abs(rvx) * GUARDRAIL_MIN_UPWARD_SLOPE;
      if (rvy > maxAllowedVy) rvy = maxAllowedVy;
      const rSpeed = Math.hypot(rvx, rvy);
      if (rSpeed > 1e-6) {
        const scale = speed / rSpeed;
        rvx *= scale;
        rvy *= scale;
      }
      const rangeMult = sanitizeFinite(state.expansionMods?.guardrailBankedRangeMult, 1.0, 0.5, 10);
      const tPostMax = hasMaxRange
        ? Math.max(0, p.maxRange! * rangeMult - (traveled + speed * tWall)) / speed
        : Number.POSITIVE_INFINITY;
      const rvSq = rvx * rvx + rvy * rvy;
      const rawTRef = rvSq > 1e-9 ? ((ax - bx) * rvx + (ay - by) * rvy) / rvSq : 0;
      const tRef = clamp(rawTRef, 0, tPostMax);
      const rdx = ax - (bx + rvx * tRef);
      const rdy = ay - (by + rvy * tRef);
      if (rdx * rdx + rdy * rdy <= reachSq) return true;
    }
  }
  return false;
}

function hasResonanceVolleyContinuePotential(
  state: SimState, proj: Projectile | undefined, volleyId: number, ax?: number, ay?: number, anchorR?: number,
  sourceProjWillContinuePierce = false, curHitX?: number, curHitY?: number,
): boolean {
  if (volleyId <= 0) return false;
  const hasGeo = ax !== undefined && ay !== undefined && anchorR !== undefined;
  if (hasGeo) {
    let hasAnchorTarget = false;
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (!isAsherEngageable(a, state.tick)) continue;
      const adx = a.x - ax;
      const ady = a.y - ay;
      if (adx * adx + ady * ady <= anchorR * anchorR + 1e-6) {
        hasAnchorTarget = true;
        break;
      }
    }
    if (!hasAnchorTarget) return false;
  }
  const maxEnemyR = hasGeo ? getMaxLiveAsherRadius(state) : 28;
  if (proj !== undefined && canResonanceProjectileStillHit(proj, true, sourceProjWillContinuePierce)) {
    if (proj.delivery === 'delayed_mortar') return true;
    if (
      !hasGeo ||
      canProjectileReachResonanceAnchor(
        state,
        proj,
        ax,
        ay,
        anchorR,
        maxEnemyR,
        true,
        sourceProjWillContinuePierce,
        curHitX,
        curHitY,
      )
    ) {
      return true;
    }
  }
  for (let i = 0; i < state.projectiles.length; i += 1) {
    const p = state.projectiles[i]!;
    if (
      p !== proj &&
      p.volleyId === volleyId &&
      p.isRicochetShot !== true &&
      p.bouncedCount === 0 &&
      canResonanceProjectileStillHit(p, false)
    ) {
      if (!hasGeo || p.delivery === 'delayed_mortar' || canProjectileReachResonanceAnchor(state, p, ax, ay, anchorR, maxEnemyR, false)) return true;
    }
  }
  return false;
}

export function computeResonanceDirectDamageMult(
  state: SimState,
  hitX: number,
  hitY: number,
  volleyId: number,
  isRicochetShot: boolean,
  isReturningBladeReturn = false,
): number {
  const em = state.expansionMods;
  if (em?.hasResonanceCrater !== true || isRicochetShot) return 1;
  const offAnchorMult = sanitizeFinite(em.resonanceOffAnchorDamageMult, RESONANCE_CFG.offAnchorDamageMultiplier, 0.05, 10);
  const isResetVolley = isResonanceVolleyReset(em, volleyId);
  if (isResetVolley && !isReturningBladeReturn) return offAnchorMult;
  if (isResonanceVolleyMatched(em, volleyId)) return 1;
  let ax = em.resonanceAnchorX ?? 0; let ay = em.resonanceAnchorY ?? 0;
  let active = state.tick <= (em.resonanceAnchorExpireTick ?? -1);
  const anchorR = sanitizeFinite(em.resonanceAnchorRadiusRoadUnits, RESONANCE_CFG.anchorRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const pendId = em.resonancePendingVolleyId ?? 0;
  if (
    pendId > 0 &&
    pendId >= (em.resonanceMatchedVolleyId ?? 0) &&
    !isResonanceVolleyResolved(em, pendId) &&
    volleyId > 0 &&
    volleyId > pendId &&
    !hasResonanceVolleyContinuePotential(state, undefined, pendId, ax, ay, anchorR)
  ) {
    ax = em.resonancePendingX ?? 0; ay = em.resonancePendingY ?? 0; active = true;
  }
  if (!active) return isResetVolley ? offAnchorMult : 1;
  const dx = hitX - ax; const dy = hitY - ay;
  return dx * dx + dy * dy <= anchorR * anchorR + 1e-6 ? 1 : offAnchorMult;
}

function handleResonanceCraterHit(
  state: SimState, asher: Asher, proj: Projectile | undefined, hitX: number, hitY: number, volleyId: number,
  events: SimEvent[], callbacks: ExpansionDamageCallbacks, sourceProjWillContinuePierce = false,
): void {
  const em = state.expansionMods;
  if (em?.hasResonanceCrater !== true || isResonanceVolleyResolved(em, volleyId)) return;
  const anchorR = sanitizeFinite(em.resonanceAnchorRadiusRoadUnits, RESONANCE_CFG.anchorRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const pendId = em.resonancePendingVolleyId ?? 0;
  if (
    pendId > 0 &&
    volleyId > 0 &&
    volleyId > pendId &&
    !hasResonanceVolleyContinuePotential(state, undefined, pendId, em.resonanceAnchorX ?? 0, em.resonanceAnchorY ?? 0, anchorR)
  ) {
    commitPendingResonanceAnchor(state, em);
  }
  const reqStacks = Math.max(1, Math.trunc(em.resonanceRequiredStacks ?? RESONANCE_CFG.requiredStacks));
  const maxStacksPerVolley = Math.max(1, Math.trunc(em.resonanceMaxStacksPerVolley ?? RESONANCE_CFG.maxStacksPerVolley));
  const newestMatched = em.resonanceMatchedVolleyId ?? 0;
  const onCooldown = (em.resonanceCooldownTicks ?? 0) > 0;
  if (state.tick > (em.resonanceAnchorExpireTick ?? -1)) {
    if (volleyId > 0 && volleyId < newestMatched) return;
    setResonanceAnchor(state, em, hitX, hitY, volleyId); return;
  }
  const ax = em.resonanceAnchorX ?? 0; const ay = em.resonanceAnchorY ?? 0;
  const dx = hitX - ax; const dy = hitY - ay;
  if (dx * dx + dy * dy > anchorR * anchorR + 1e-6) {
    if (volleyId > 0 && volleyId < newestMatched) return;
    if (hasResonanceVolleyContinuePotential(state, proj, volleyId, ax, ay, anchorR, sourceProjWillContinuePierce, hitX, hitY)) {
      if ((em.resonancePendingVolleyId ?? 0) !== volleyId && volleyId >= (em.resonancePendingVolleyId ?? 0)) {
        em.resonancePendingVolleyId = volleyId; em.resonancePendingX = hitX; em.resonancePendingY = hitY;
      }
    } else if (volleyId > 0 && (em.resonancePendingVolleyId ?? 0) === volleyId) {
      commitPendingResonanceAnchor(state, em);
    } else {
      setResonanceAnchor(state, em, hitX, hitY, volleyId, true);
    }
    return;
  }
  recordResonanceMatchedVolley(em, volleyId);
  if ((em.resonancePendingVolleyId ?? 0) <= volleyId) {
    em.resonancePendingVolleyId = 0; em.resonancePendingX = 0; em.resonancePendingY = 0;
  }
  em.resonanceAnchorExpireTick = state.tick + Math.max(1, Math.trunc(em.resonanceAnchorDurationTicks ?? Math.round(RESONANCE_CFG.anchorDurationSec * TICK_RATE)));
  if (onCooldown) {
    em.resonanceAnchorStacks = 0;
    return;
  }
  const nextStacks = Math.min(reqStacks, Math.trunc(em.resonanceAnchorStacks ?? 0) + maxStacksPerVolley);
  em.resonanceAnchorStacks = nextStacks;
  if (nextStacks >= reqStacks) {
    const anchorX = em.resonanceAnchorX; const anchorY = em.resonanceAnchorY;
    const radiusPx = sanitizeFinite(em.resonanceCraterRadiusRoadUnits, RESONANCE_CFG.craterRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
    // R53-D3: pre-check for at least 1 live engageable target inside crater radius (exact parity with applyCircularExpansionBlast)
    // so a 3rd-hit lethal finisher on a lone enemy holds (reqStacks - 1) stacks without burning 1.35s CD or emitting a phantom hitCount:0 crater.
    let hasLiveCraterTarget = false;
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (!isAsherEngageable(a, state.tick)) continue;
      const cdx = a.x - anchorX; const cdy = a.y - anchorY;
      const reach = radiusPx + a.radius;
      if (cdx * cdx + cdy * cdy <= reach * reach) { hasLiveCraterTarget = true; break; }
    }
    if (!hasLiveCraterTarget) {
      em.resonanceAnchorStacks = Math.max(0, reqStacks - 1);
      return;
    }
    em.resonanceAnchorStacks = 0; em.resonanceAnchorExpireTick = -1;
    em.resonanceCooldownTicks = Math.max(1, Math.trunc(em.resonanceCooldownResetTicks ?? Math.round(RESONANCE_CFG.cooldownSec * TICK_RATE)));
    const specDmg = getUninflatedVolleyBaseDamage(state);
    const falloffMult = proj !== undefined ? computeProjectileRangeFalloffMult(proj, proj.originX ?? state.turret.x, proj.originY ?? state.turret.y, asher.x, asher.y) : 1;
    const maxDmgCap = sanitizeFinite(em.resonanceMaxDamageCap, RESONANCE_CFG.maxDamageCap, 1, 1_000_000);
    const dmgScale = sanitizeFinite(em.resonanceDamageScalePerStack, RESONANCE_CFG.damageScalePerStack, 0, 100);
    const craterDmg = Math.min(maxDmgCap, reqStacks * specDmg * falloffMult * dmgScale);
    const kbRoad = sanitizeFinite(em.resonanceKnockbackRoadUnits, RESONANCE_CFG.knockbackRoadUnits, 0, 10_000);
    const kbPx = kbRoad * ROAD_TO_WORLD_SCALE * sanitizeFinite(state.cardMods.snareKnockbackMult, 1, 0, 100) * getGlobalKnockbackMultExpansion(state);
    const armorShred = clamp(sanitizeFinite(em.resonanceArmorShred, RESONANCE_CFG.armorShred, 0, 1), 0, 1);
    const eventsStart = events.length;
    const res = applyCircularExpansionBlast(state, anchorX, anchorY, radiusPx, craterDmg, armorShred, kbPx, 'resonance_crater', events, callbacks);
    events.push({ type: 'resonance_crater', tick: state.tick, x: anchorX, y: anchorY, radiusPx, damage: craterDmg, hitCount: res.hitCount, eventSpan: events.length - eventsStart });
  }
}

function tryConsumeCapacitorVolleyHit(em: ExpansionCardModifiers, volleyId: number, maxHits: number): number {
  if (volleyId <= 0) return 1;
  const ids = Array.isArray(em.capacitorVolleyIds) ? em.capacitorVolleyIds : (em.capacitorVolleyIds = []);
  const hits = Array.isArray(em.capacitorVolleyHits) ? em.capacitorVolleyHits : (em.capacitorVolleyHits = []);
  while (hits.length < ids.length) hits.push(0);
  if (hits.length > ids.length) hits.length = ids.length;
  for (let i = 0; i < ids.length; i += 1) {
    if (ids[i] === volleyId) {
      const used = Math.max(0, Math.trunc(hits[i] ?? 0));
      if (used >= maxHits) return 0;
      const nextUsed = used + 1;
      hits[i] = nextUsed; em.capacitorLastVolleyId = volleyId; em.capacitorVolleyHitsUsed = nextUsed;
      return nextUsed;
    }
  }
  if (ids.length < CAPACITOR_VOLLEY_TABLE_CAP) { ids.push(volleyId); hits.push(1); }
  else {
    let oldestIdx = 0; let oldestId = Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < ids.length; i += 1) { const id = ids[i] ?? -1; if (id < oldestId) { oldestId = id; oldestIdx = i; } }
    ids[oldestIdx] = volleyId; hits[oldestIdx] = 1;
  }
  em.capacitorLastVolleyId = volleyId; em.capacitorVolleyHitsUsed = 1;
  return 1;
}

function getCapacitorConvertedCritChance(state: SimState, targetDistRoad: number, proj?: Projectile): number {
  const em = state.expansionMods; const cm = state.cardMods;
  const maxStacks = Math.max(0, Math.trunc(sanitizeFinite(cm.offspringMaxStacksPerTide, 0, 0, 1_000)));
  const stacks = maxStacks > 0 ? Math.max(0, Math.trunc(sanitizeFinite(cm.offspringHarvestStacks, 0, 0, maxStacks))) : 0;
  const maxHeatCap = sanitizeFinite(
    state.turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const curHeatRatioCap =
    maxHeatCap > 0 ? clamp(sanitizeFinite(state.turret.heat, 0, 0, maxHeatCap) / maxHeatCap, 0, 1) : 0;
  const gearshift = proj !== undefined
    ? clamp(sanitizeFinite(proj.gearshiftBonusCrit, 0, 0, 1), 0, 1)
    : (em?.hasGearshiftSurge === true &&
      em.gearshiftSurgeActive === true &&
      em.gearshiftSurgeOriginTier !== 4 &&
      !isColdBoreActiveAtHeatRatio(state, curHeatRatioCap)
        ? clamp(sanitizeFinite(em.gearshiftBonusCritChance, 0, 0, 1), 0, 1)
        : 0);
  const farThreshold = sanitizeFinite(cm.longRangeFarThreshold, 0, 0, 10_000);
  const farCrit = farThreshold > 0 && targetDistRoad > farThreshold ? clamp(sanitizeFinite(cm.longRangeFarCritBonus, 0, 0, 1), 0, 1) : 0;
  return clamp(
    clamp(sanitizeFinite(em?.capacitorConvertedBaseCrit, 0, 0, 1), 0, 1) +
    clamp(sanitizeFinite(state.turret.spec.critChance, 0, 0, 1), 0, 1) +
    stacks * sanitizeFinite(cm.offspringCritChancePerKill, 0, 0, 1) + gearshift + farCrit, 0, 1,
  );
}

function handleCapacitorStrikeHit(
  state: SimState, asher: Asher, proj: Projectile | undefined, hitX: number, hitY: number, volleyId: number, pierceIndex: number, events: SimEvent[], callbacks: ExpansionDamageCallbacks,
): void {
  const em = state.expansionMods;
  if (em?.hasCapacitorStrike !== true || (em.capacitorCooldownTicks ?? 0) > 0) return;
  const maxHitsPerVolley = Math.max(1, Math.trunc(em.capacitorMaxHitsPerVolley ?? CAPACITOR_CFG.maxHitsPerVolley));
  const hitsRequired = Math.max(1, Math.trunc(em.capacitorHitsRequired ?? CAPACITOR_CFG.hitsRequired));
  const volleyHitOrdinal = tryConsumeCapacitorVolleyHit(em, volleyId, maxHitsPerVolley);
  if (volleyHitOrdinal <= 0) return;
  const isPrimaryHit = pierceIndex === 0 && volleyHitOrdinal === 1;
  const prevTargetId = Math.trunc(em.capacitorLastTargetId ?? 0);
  const chargeGain = isPrimaryHit && prevTargetId > 0 && prevTargetId !== asher.id ? 2 : 1;
  if (isPrimaryHit) {
    em.capacitorLastTargetId = asher.id;
  }
  const nextCharge = Math.min(hitsRequired, Math.max(0, Math.trunc(em.capacitorChargeCount ?? 0)) + chargeGain);
  em.capacitorChargeCount = nextCharge;
  em.capacitorDecayTicks = CAPACITOR_DECAY_INITIAL_TICKS;
  if (nextCharge < hitsRequired) return;
  const chainRadiusPx = sanitizeFinite(em.capacitorChainRadiusRoadUnits, CAPACITOR_CFG.chainRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  // Empty-strike guard (2477f4bf #2): if hit #5 killed a lone enemy with 0 live engageable neighbors,
  // hold 4/5 armed charges with 0 cooldown and 0 phantom VFX (parity with #42/#56 empty-target guards).
  let hasValidTarget = isAsherEngageable(asher, state.tick);
  if (!hasValidTarget) {
    for (let i = 0; i < state.ashers.length; i += 1) {
      const cand = state.ashers[i]!;
      if (cand.id === asher.id || !isAsherEngageable(cand, state.tick)) continue;
      const dx = cand.x - hitX; const dy = cand.y - hitY; const reach = chainRadiusPx + cand.radius;
      if (dx * dx + dy * dy <= reach * reach) { hasValidTarget = true; break; }
    }
  }
  if (!hasValidTarget) {
    em.capacitorChargeCount = Math.max(0, hitsRequired - 1);
    em.capacitorDecayTicks = CAPACITOR_DECAY_INITIAL_TICKS;
    return;
  }
  em.capacitorChargeCount = 0;
  em.capacitorDecayTicks = 0;
  em.capacitorLastTargetId = 0;
  em.capacitorCooldownTicks = Math.max(1, Math.trunc(em.capacitorCooldownResetTicks ?? Math.round(CAPACITOR_CFG.cooldownSec * TICK_RATE)));
  const specDmg = getUninflatedVolleyBaseDamage(state);
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const distRoad = Math.hypot(asher.x - state.turret.x, asher.y - state.turret.y) / ROAD_TO_WORLD_SCALE;
  const effCritMult = getEffectiveCritMultiplier(state);
  const convertedCrit = getCapacitorConvertedCritChance(state, distRoad, proj);
  const dmgCap = sanitizeFinite(em.capacitorDamageCap, CAPACITOR_CFG.damageCap, 1, 1_000_000);
  const baseDmg = sanitizeFinite(em.capacitorBaseDamage, CAPACITOR_CFG.baseDamage, 0, 1_000_000);
  const baseScale = sanitizeFinite(em.capacitorBaseDamageScale, CAPACITOR_CFG.baseDamageScale, 0, 100);
  const critConv = sanitizeFinite(em.capacitorCritConversionScale, CAPACITOR_CFG.critConversionScale, 0, 100);
  const armorShred = clamp(sanitizeFinite(em.capacitorArmorShred, CAPACITOR_CFG.armorShred, 0, 1), 0, 1);
  const maxHops = Math.max(1, Math.trunc(em.capacitorMaxHops ?? CAPACITOR_CFG.maxHops));
  const strikeDmg =
    Math.min(
      dmgCap,
      (baseDmg + baseScale * specDmg) *
        (1 + convertedCrit * Math.max(0, effCritMult - 1) * critConv),
    ) * tuningMult;
  const baseStunTicks = Math.max(1, Math.trunc(em.capacitorStunDurationTicks ?? Math.round(CAPACITOR_CFG.stunDurationSec * TICK_RATE)));
  const stunImmunityTicks = Math.max(1, Math.trunc(em.capacitorStunImmunityTicks ?? Math.round(CAPACITOR_CFG.stunImmunitySec * TICK_RATE)));
  clearScratchArray(capacitorVisitedIdsScratch);
  let hopCount = 0; let stunnedCount = 0; let curX = hitX; let curY = hitY;
  let strikeOriginX = hitX; let strikeOriginY = hitY;
  try {
    const strikeTarget = (target: Asher, isSkyStrike: boolean): void => {
      const hitTargetX = target.x; const hitTargetY = target.y;
      if (isSkyStrike) { strikeOriginX = hitTargetX; strikeOriginY = hitTargetY; }
      const fromX = isSkyStrike ? hitTargetX : curX; const fromY = isSkyStrike ? Math.max(TOP_ENGAGE_Y, hitTargetY - 110) : curY;
      const dx = hitTargetX - fromX; const dy = hitTargetY - fromY;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : Math.PI / 2;
      capacitorVisitedIdsScratch.push(target.id);
      invokeExpansionApplyDamage(callbacks, state, target, strikeDmg, armorShred, hitTargetX, hitTargetY, angle, 'capacitor_strike', events, 2);
      hopCount += 1;
      if (target.hp <= 0) callbacks.markAsherKilled?.();
      else if (!target.isBoss && ((target.lastStunAppliedTick ?? -1) < 0 || state.tick - target.lastStunAppliedTick! >= stunImmunityTicks)) {
        const effStun = Math.max(1, Math.round(baseStunTicks * (1 - 0.6 * resolveEffectiveKnockbackResist(target))));
        target.stunTicksLeft = Math.max(target.stunTicksLeft ?? 0, effStun); target.lastStunAppliedTick = state.tick; stunnedCount += 1;
      }
      events.push({ type: 'arc_chain', tick: state.tick, fromX, fromY, toX: hitTargetX, toY: hitTargetY, damage: strikeDmg, viaPylon: false, arcSource: 'capacitor' });
      callbacks.syncGridAdditions?.(); curX = hitTargetX; curY = hitTargetY;
    };
    if (isAsherEngageable(asher, state.tick)) strikeTarget(asher, true); else capacitorVisitedIdsScratch.push(asher.id);
    while (hopCount < maxHops) {
      let best: Asher | null = null; let bestDistSq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const cand = state.ashers[i]!;
        if (!isAsherEngageable(cand, state.tick) || hasId(capacitorVisitedIdsScratch, cand.id)) continue;
        const dx = cand.x - curX; const dy = cand.y - curY; const distSq = dx * dx + dy * dy; const reach = chainRadiusPx + cand.radius;
        if (distSq <= reach * reach && (distSq < bestDistSq || (distSq === bestDistSq && best !== null && cand.id < best.id))) { bestDistSq = distSq; best = cand; }
      }
      if (best === null) break;
      strikeTarget(best, hopCount === 0);
    }
  } finally { clearScratchArray(capacitorVisitedIdsScratch); }
  events.push({ type: 'capacitor_strike', tick: state.tick, x: strikeOriginX, y: strikeOriginY, radiusPx: chainRadiusPx, damage: strikeDmg, hopCount, stunnedCount });
}

function spawnSlagMineStake(state: SimState, events: SimEvent[]): boolean {
  const em = state.expansionMods;
  if (em?.hasSlagMineStake !== true) return false;
  const deployables = getOrInitDeployables(state);
  let activeStakes = 0;
  for (let i = 0; i < deployables.length; i += 1) if (deployables[i]!.kind === 'slag_mine_stake') activeStakes += 1;
  const maxStakes = Math.max(1, Math.trunc(em.slagMineMaxActiveStakes ?? SLAG_MINE_CFG.maxActiveStakes));
  while (activeStakes >= maxStakes) { if (!evictOldestNonPermanentDeployable(deployables, 'slag_mine_stake')) break; activeStakes -= 1; }
  while (countHighwayDeployables(deployables) >= MAX_DEPLOYABLES) {
    if (!evictOldestNonPermanentDeployable(deployables, 'slag_mine_stake')) return false;
  }
  const w = state.world; const minX = w.roadLeft + 34; const maxX = w.roadRight - 34;
  const minY = Math.max(TOP_ENGAGE_Y + 120, 260); const maxY = Math.min(w.defenseLineY - 120, 700);
  let anchorY = (minY + maxY) * 0.5; let refX = (minX + maxX) * 0.5; let frontY = -1;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (a.hp > 0 && !isAsherInvulnerable(a) && a.y > TOP_ENGAGE_Y && a.y < maxY && a.y > frontY) {
      frontY = a.y; refX = a.x; anchorY = clamp(a.y + 80 * ROAD_TO_WORLD_SCALE, minY, maxY);
    }
  }
  if (frontY < 0 && Math.abs(Math.sin(state.turret.aimAngle)) > 1e-4) {
    refX = clamp(state.turret.x + ((anchorY - state.turret.y) / Math.sin(state.turret.aimAngle)) * Math.cos(state.turret.aimAngle), minX, maxX);
  }
  const pickLateralX = (): number => {
    const dist = nextRange(state, 78, 108); let side = nextRange(state, -1, 1) < 0 ? -1 : 1;
    if (refX + side * dist < minX || refX + side * dist > maxX) { const alt = refX - side * dist; if (alt >= minX && alt <= maxX) side = -side; }
    return clamp(refX + side * dist, minX, maxX);
  };
  let sx = pickLateralX(); let sy = clamp(anchorY + nextRange(state, -24, 24), minY, maxY);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    let crowded = false;
    for (let i = 0; i < deployables.length; i += 1) {
      const d = deployables[i]!;
      if (d.kind === 'slag_mine_stake' && (d.x - sx) * (d.x - sx) + (d.y - sy) * (d.y - sy) < SLAG_MINE_MIN_SPACING_SQ) { crowded = true; break; }
    }
    if (!crowded) break;
    sx = pickLateralX(); sy = clamp(minY + nextRange(state, 0, Math.max(1, maxY - minY)), minY, maxY);
  }
  const defaultLifetime = Math.max(60, Math.round(SLAG_MINE_CFG.stakeLifetimeSec * TICK_RATE));
  const lifetimeTicks = sanitizeInt(em.slagMineStakeLifetimeTicks, defaultLifetime, 60, 36_000);
  const defaultArming = Math.max(1, Math.round(SLAG_MINE_CFG.armingDelaySec * TICK_RATE));
  const armingTicks = sanitizeInt(em.slagMineArmingDelayTicks, defaultArming, 1, 36_000);
  const id = state.nextEntityId; state.nextEntityId += 1;
  deployables.push({ id, kind: 'slag_mine_stake', x: sx, y: sy, radius: SLAG_MINE_STAKE_RADIUS_PX, permanent: false, remainingTicks: lifetimeTicks, maxTicks: lifetimeTicks, actionCooldownTicks: armingTicks, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: state.tick, side: 0 });
  events.push({ type: 'deployable_spawn', tick: state.tick, deployableId: id, kind: 'slag_mine_stake', x: sx, y: sy });
  return true;
}

function detonateSlagMineStake(
  state: SimState, stake: DeployableEntity, empowered: boolean, events: SimEvent[], callbacks: ExpansionDamageCallbacks, allowBurnZone = true,
): boolean {
  const em = state.expansionMods;
  if (em === undefined) return false;
  const empBlastRoad = sanitizeFinite(em.slagMineEmpoweredBlastRoadUnits, SLAG_MINE_CFG.empoweredBlastRoadUnits, 1, 10_000);
  const proxBlastRoad = sanitizeFinite(em.slagMineProximityBlastRoadUnits, SLAG_MINE_CFG.proximityBlastRoadUnits, 1, 10_000);
  const radiusPx = (empowered ? empBlastRoad : proxBlastRoad) * ROAD_TO_WORLD_SCALE;
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const empDmg = sanitizeFinite(em.slagMineEmpoweredDamage, SLAG_MINE_CFG.empoweredDamage, 0, 1_000_000);
  const proxDmg = sanitizeFinite(em.slagMineProximityDamage, SLAG_MINE_CFG.proximityDamage, 0, 1_000_000);
  const dmg = (empowered ? empDmg : proxDmg) * tuningMult;
  const empShred = clamp(sanitizeFinite(em.slagMineEmpoweredArmorShred, SLAG_MINE_CFG.empoweredArmorShred, 0, 1), 0, 1);
  const proxShred = clamp(sanitizeFinite(em.slagMineProximityArmorShred, SLAG_MINE_CFG.proximityArmorShred, 0, 1), 0, 1);
  const shred = empowered ? empShred : proxShred;
  const empKbRoad = sanitizeFinite(em.slagMineEmpoweredKnockbackRoadUnits, SLAG_MINE_CFG.empoweredKnockbackRoadUnits, 0, 10_000);
  const kbPx = empowered ? empKbRoad * ROAD_TO_WORLD_SCALE * sanitizeFinite(state.cardMods.snareKnockbackMult, 1, 0, 100) * getGlobalKnockbackMultExpansion(state) : 0;
  const trackContagionKills = allowBurnZone && em.hasSlagContagion === true && state.phase === 'combat';
  if (trackContagionKills) clearScratchArray(slagMineBlastKilledScratch);
  const eventsStart = events.length;
  let hitCount = 0;
  let anyKilled = false;
  try {
    const res = applyCircularExpansionBlast(
      state,
      stake.x,
      stake.y,
      radiusPx,
      dmg,
      shred,
      kbPx,
      'slag_mine_blast',
      events,
      callbacks,
      undefined,
      undefined,
      trackContagionKills ? slagMineBlastKilledScratch : undefined,
    );
    hitCount = res.hitCount;
    anyKilled = res.anyKilled;
    let createdBurnZone = false;
    if (allowBurnZone && state.phase === 'combat') {
      const defaultBurnDur = Math.max(0, Math.round(SLAG_MINE_CFG.burnDurationSec * TICK_RATE));
      const fullBurnDur = sanitizeInt(em.slagMineBurnDurationTicks, defaultBurnDur, 0, 36_000);
      const burnDur = empowered ? fullBurnDur : Math.max(0, Math.round(fullBurnDur * 0.5));
      const fullBurnRoad = sanitizeFinite(em.slagMineBurnRadiusRoadUnits, SLAG_MINE_CFG.burnRadiusRoadUnits, 0, 10_000);
      const burnRadiusPx = (empowered ? fullBurnRoad : Math.min(fullBurnRoad, 70)) * ROAD_TO_WORLD_SCALE;
      const baseBurnDps = sanitizeFinite(em.slagMineBurnDps, SLAG_MINE_CFG.burnDps, 0, 1_000_000);
      if (burnDur > 0 && baseBurnDps > 0 && state.burnZones.length < EXPANSION_MAX_BURN_ZONES) {
        const zoneId = state.nextEntityId; state.nextEntityId += 1;
        const scaledBurnDps = round2(baseBurnDps * tuningMult);
        state.burnZones.push({ id: zoneId, x: stake.x, y: stake.y, radius: burnRadiusPx, dps: scaledBurnDps, armorShred: shred, remainingTicks: burnDur, maxTicks: burnDur, createdAtTick: state.tick, dpsIncludesTuning: true });
        createdBurnZone = true;
      }
    }
    if (createdBurnZone && trackContagionKills && slagMineBlastKilledScratch.length > 0) {
      for (let i = 0; i < slagMineBlastKilledScratch.length; i += 1) {
        if (triggerPostBurnZoneSlagContagionExpansion(state, slagMineBlastKilledScratch[i]!, events, callbacks)) {
          anyKilled = true;
        }
      }
    }
  } finally {
    clearScratchArray(slagMineBlastKilledScratch);
  }
  events.push({ type: 'slag_mine_detonate', tick: state.tick, deployableId: stake.id, x: stake.x, y: stake.y, radiusPx, damage: dmg, empowered, hitCount, eventSpan: events.length - eventsStart });
  return anyKilled;
}

function triggerEmpoweredStakeDetonation(state: SimState, bestIdx: number, events: SimEvent[], callbacks: ExpansionDamageCallbacks, allowBurnZone = true): boolean {
  if (bestIdx < 0) return false;
  const stake = state.deployables[bestIdx]!; stake.remainingTicks = 0; state.deployables.splice(bestIdx, 1);
  detonateSlagMineStake(state, stake, true, events, callbacks, allowBurnZone);
  return true;
}

export type SlagMineDetonateOutcome = 'none' | 'detonated' | 'consumed';

export function peekEarliestProjectileSlagMineMetricExpansion(
  state: SimState,
  proj: Projectile,
  overrideCircleRadius?: number,
  maxSegmentT?: number,
): number {
  const deployables = state.deployables;
  if (
    proj.hasDetonatedSlagMine === true ||
    proj.isDeployableShot === true ||
    proj.isRicochetShot === true ||
    proj.bouncedCount > 0 ||
    (proj.delivery === 'returning_blade' && proj.pierceLeft < 0) ||
    state.expansionMods?.hasSlagMineStake !== true ||
    !Array.isArray(deployables) ||
    deployables.length === 0
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const projRadius = overrideCircleRadius ?? proj.radius;
  if (
    !Number.isFinite(projRadius) ||
    projRadius < 0 ||
    (overrideCircleRadius !== undefined && (!Number.isFinite(proj.x) || !Number.isFinite(proj.y)))
  ) {
    return Number.POSITIVE_INFINITY;
  }
  let bestMetric = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'slag_mine_stake' ||
      !Number.isFinite(d.remainingTicks) ||
      d.remainingTicks <= 0 ||
      !Number.isFinite(d.actionCooldownTicks) ||
      d.actionCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) {
      continue;
    }
    const combinedR = projRadius + d.radius;
    if (!Number.isFinite(combinedR) || combinedR < 0) {
      continue;
    }
    let hit: boolean;
    let metric: number;
    if (overrideCircleRadius !== undefined) {
      const dx = proj.x - d.x;
      const dy = proj.y - d.y;
      const distSq = dx * dx + dy * dy;
      hit = Number.isFinite(distSq) && distSq <= combinedR * combinedR;
      if (hit && maxSegmentT !== undefined && !(distSq <= maxSegmentT + 1e-9)) {
        hit = false;
      }
      metric = distSq;
    } else {
      hit = testSegmentCircle(proj.prevX, proj.prevY, proj.x, proj.y, d.x, d.y, combinedR);
      if (hit && maxSegmentT !== undefined && !(segmentCircleScratch.tHit <= maxSegmentT + 1e-9)) {
        hit = false;
      }
      metric = segmentCircleScratch.tHit;
    }
    if (hit && metric < bestMetric) {
      bestMetric = metric;
    }
  }
  return bestMetric;
}

export function checkProjectileSlagMineDetonationExpansion(
  state: SimState, proj: Projectile, events: SimEvent[], callbacks: ExpansionDamageCallbacks, overrideCircleRadius?: number, maxSegmentT?: number,
): SlagMineDetonateOutcome {
  const deployables = state.deployables;
  if (proj.hasDetonatedSlagMine === true || proj.isDeployableShot === true || proj.isRicochetShot === true || proj.bouncedCount > 0 || (proj.delivery === 'returning_blade' && proj.pierceLeft < 0) || state.expansionMods?.hasSlagMineStake !== true || !Array.isArray(deployables) || deployables.length === 0) return 'none';
  const projRadius = overrideCircleRadius ?? proj.radius;
  if (
    !Number.isFinite(projRadius) ||
    projRadius < 0 ||
    (overrideCircleRadius !== undefined && (!Number.isFinite(proj.x) || !Number.isFinite(proj.y)))
  ) {
    return 'none';
  }
  let bestIdx = -1; let bestMetric = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'slag_mine_stake' ||
      !Number.isFinite(d.remainingTicks) ||
      d.remainingTicks <= 0 ||
      !Number.isFinite(d.actionCooldownTicks) ||
      d.actionCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) {
      continue;
    }
    const combinedR = projRadius + d.radius;
    if (!Number.isFinite(combinedR) || combinedR < 0) continue;
    let hit: boolean; let metric: number;
    if (overrideCircleRadius !== undefined) {
      const dx = proj.x - d.x; const dy = proj.y - d.y; const distSq = dx * dx + dy * dy;
      hit = Number.isFinite(distSq) && distSq <= combinedR * combinedR;
      if (hit && maxSegmentT !== undefined && !(distSq <= maxSegmentT + 1e-9)) hit = false;
      metric = distSq;
    } else {
      hit = testSegmentCircle(proj.prevX, proj.prevY, proj.x, proj.y, d.x, d.y, combinedR);
      if (hit && maxSegmentT !== undefined && !(segmentCircleScratch.tHit <= maxSegmentT + 1e-9)) hit = false;
      metric = segmentCircleScratch.tHit;
    }
    if (hit && (metric < bestMetric || (metric === bestMetric && bestIdx >= 0 && d.id < deployables[bestIdx]!.id))) { bestMetric = metric; bestIdx = i; }
  }
  if (!triggerEmpoweredStakeDetonation(state, bestIdx, events, callbacks, true)) return 'none';
  proj.hasDetonatedSlagMine = true;
  if (proj.pierceLeft > 0) { proj.pierceLeft -= 1; return 'detonated'; }
  proj.pierceLeft = proj.delivery === 'returning_blade' ? -1 : 0;
  return 'consumed';
}

export function peekEarliestMortarSlagMineDistSqExpansion(
  state: SimState,
  tx: number,
  ty: number,
  blastRadius: number,
): number {
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(blastRadius) || blastRadius < 0) {
    return Number.POSITIVE_INFINITY;
  }
  const deployables = state.deployables;
  if (
    state.expansionMods?.hasSlagMineStake !== true ||
    !Array.isArray(deployables) ||
    deployables.length === 0
  ) {
    return Number.POSITIVE_INFINITY;
  }
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'slag_mine_stake' ||
      !Number.isFinite(d.remainingTicks) ||
      d.remainingTicks <= 0 ||
      !Number.isFinite(d.actionCooldownTicks) ||
      d.actionCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) {
      continue;
    }
    const dx = d.x - tx;
    const dy = d.y - ty;
    const distSq = dx * dx + dy * dy;
    const reach = blastRadius + d.radius;
    if (Number.isFinite(reach) && reach >= 0 && Number.isFinite(distSq) && distSq <= reach * reach && distSq < bestDistSq) {
      bestDistSq = distSq;
    }
  }
  return bestDistSq;
}

export function checkMortarSlagMineDetonationExpansion(
  state: SimState, tx: number, ty: number, blastRadius: number, events: SimEvent[], callbacks: ExpansionDamageCallbacks, allowBurnZone = true,
): void {
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(blastRadius) || blastRadius < 0) return;
  const deployables = state.deployables;
  if (state.expansionMods?.hasSlagMineStake !== true || !Array.isArray(deployables) || deployables.length === 0) return;
  let bestIdx = -1; let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'slag_mine_stake' ||
      !Number.isFinite(d.remainingTicks) ||
      d.remainingTicks <= 0 ||
      !Number.isFinite(d.actionCooldownTicks) ||
      d.actionCooldownTicks > 0 ||
      !Number.isFinite(d.radius) ||
      d.radius < 0 ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y)
    ) continue;
    const dx = d.x - tx; const dy = d.y - ty; const distSq = dx * dx + dy * dy; const reach = blastRadius + d.radius;
    if (Number.isFinite(reach) && reach >= 0 && Number.isFinite(distSq) && distSq <= reach * reach && (distSq < bestDistSq || (distSq === bestDistSq && bestIdx >= 0 && d.id < deployables[bestIdx]!.id))) { bestDistSq = distSq; bestIdx = i; }
  }
  triggerEmpoweredStakeDetonation(state, bestIdx, events, callbacks, allowBurnZone);
}

// Batch 3A Runtime Helpers (#26, #33, #39, #52, #59)
function normalizeHpLocal(hp: number, maxHp: number): number {
  const safeMax = sanitizeFinite(maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
  const clamped = clamp(sanitizeFinite(hp, 0, 0, safeMax), 0, safeMax);
  const rounded = Math.round(clamped * 100) / 100;
  const guarded = clamped > 1e-9 && rounded === 0 ? 0.01 : rounded;
  return guarded <= 0 ? 0 : guarded > safeMax ? Math.floor(safeMax * 100) / 100 : guarded;
}

function resetBatch3ACombatState(state: SimState, em: ExpansionCardModifiers, isBeginTide: boolean, events?: SimEvent[]): void {
  if (em.hasClusterCinderlets === true && isBeginTide) em.cinderletCooldownTicks = 0;
  if (em.hasTrenchBaffle === true && isBeginTide) em.trenchSpikeCooldownTicks = 0;
  if (em.hasWeldDroneBay === true) {
    em.weldTimerTicks = 0; em.weldLastFireTick = -1;
    if (isBeginTide) {
      em.weldBarrierGrantedInTide = 0; em.weldHullRepairedInTide = 0; em.weldPulseSeq = 0;
      const barrierCap = sanitizeFinite(em.weldBarrierCap, WELD_CFG.barrierCap, 1, 1_000_000);
      state.cardMods.ventBarrierMax = Math.max(sanitizeFinite(state.cardMods.ventBarrierMax, 0, 0, 1_000_000), barrierCap);
      const retentionCap = getCrossTideBarrierRetentionCap(state);
      const curBar = sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, state.cardMods.ventBarrierMax);
      state.cardMods.ventBarrierHp = Math.min(state.cardMods.ventBarrierMax, Math.min(curBar, retentionCap));
      ensureWeldDrones(state, events);
    }
  }
}

export function canRefundTerminalPierceExpansion(state: SimState, proj: Projectile): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasTerminalExecution !== true) return false;
  const maxRefunds = Math.max(
    0,
    Math.trunc(sanitizeFinite(em.terminalMaxRefundsPerProj, TERMINAL_CFG.maxRefundsPerProjectile, 0, 100)),
  );
  const used = Math.max(
    0,
    Math.trunc(sanitizeFinite(proj.terminalRefundsUsed, 0, 0, 100)),
  );
  return used < maxRefunds;
}

export function tryRefundTerminalPierceExpansion(state: SimState, proj: Projectile): boolean {
  if (!canRefundTerminalPierceExpansion(state, proj)) return false;
  const em = state.expansionMods!;
  const used = Math.max(
    0,
    Math.trunc(sanitizeFinite(proj.terminalRefundsUsed, 0, 0, 100)),
  );
  proj.pierceLeft += Math.max(
    1,
    Math.trunc(sanitizeFinite(em.terminalKillPierceRefund, TERMINAL_CFG.killPierceRefund, 1, 100)),
  );
  proj.terminalRefundsUsed = used + 1;
  return true;
}

function spawnClusterCinderlets(state: SimState, originX: number, originY: number, falloffMult = 1): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasClusterCinderlets !== true) return;
  const count = Math.max(1, Math.trunc(sanitizeFinite(em.cinderletCount, CINDERLET_CFG.cinderletCount, 1, 20)));
  const defaultCdTicks = Math.max(1, Math.round(CINDERLET_CFG.triggerCooldownSec * TICK_RATE));
  em.cinderletCooldownTicks = Math.max(1, Math.trunc(sanitizeFinite(em.cinderletCooldownResetTicks, defaultCdTicks, 1, 60 * TICK_RATE)));
  const scatterR = sanitizeFinite(em.cinderletScatterRadiusRoadUnits, CINDERLET_CFG.scatterRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const blastR = sanitizeFinite(em.cinderletBlastRadiusRoadUnits, CINDERLET_CFG.blastRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const defaultFuseTicks = Math.max(1, Math.round(CINDERLET_CFG.fuseSec * TICK_RATE));
  const fuseTicks = Math.max(1, Math.trunc(sanitizeFinite(em.cinderletFuseTicks, defaultFuseTicks, 1, 60 * TICK_RATE)));
  const flatDmg = sanitizeFinite(em.cinderletFlatDamage, CINDERLET_CFG.flatDamage, 0, 1_000_000);
  const scale = sanitizeFinite(em.cinderletBaseDamageScale, CINDERLET_CFG.baseDamageScale, 0, 100);
  const dmgCap = sanitizeFinite(em.cinderletDamageCap, CINDERLET_CFG.damageCap, 1, 1_000_000);
  const shred = clamp(sanitizeFinite(em.cinderletArmorShred, CINDERLET_CFG.armorShred, 0, 1), 0, 1);
  const maxGlobal = Math.max(1, Math.trunc(sanitizeFinite(em.cinderletMaxGlobal, CINDERLET_CFG.maxGlobalCinderlets, 1, 100)));
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const safeFalloff = clamp(sanitizeFinite(falloffMult, 1, 0.05, 1), 0.05, 1);
  const mineDmg = round2(Math.min(dmgCap, flatDmg + getUninflatedVolleyBaseDamage(state) * scale) * safeFalloff * tuningMult);
  const minX = state.world.roadLeft + 18; const maxX = state.world.roadRight - 18;
  const minY = TOP_ENGAGE_Y + 12; const maxY = state.world.defenseLineY - 12;
  if (!Array.isArray(state.cinderlets)) state.cinderlets = [];
  const cinderlets = state.cinderlets;
  const baseAngle = nextRange(state, 0, Math.PI * 2); const sectorStep = (Math.PI * 2) / count;
  for (let k = 0; k < count; k += 1) {
    while (cinderlets.length >= maxGlobal) cinderlets.shift();
    const ang = baseAngle + k * sectorStep + nextRange(state, -0.35, 0.35);
    const dist = nextRange(state, scatterR * 0.35, scatterR);
    const id = state.nextEntityId; state.nextEntityId += 1;
    cinderlets.push({
      id, x: round2(clamp(originX + Math.cos(ang) * dist, minX, maxX)), y: round2(clamp(originY + Math.sin(ang) * dist, minY, maxY)),
      fuseTicksLeft: fuseTicks, maxFuseTicks: fuseTicks, blastRadiusPx: blastR, damage: mineDmg, armorShred: shred, createdAtTick: state.tick,
    });
  }
}

function stepCinderletsExpansion(state: SimState, events: SimEvent[], callbacks: ExpansionDamageCallbacks): void {
  const cinderlets = state.cinderlets;
  if (!Array.isArray(cinderlets) || cinderlets.length === 0) return;
  const defaultArmingTicks = Math.max(0, Math.round((CINDERLET_CFG.armingSec ?? 0.25) * TICK_RATE));
  const armingTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(state.expansionMods?.cinderletArmingTicks, defaultArmingTicks, 0, 60 * TICK_RATE)),
  );
  const ashers = state.ashers;
  const sideKillsBeforeCinderlets = expansionSideKillSeq;
  let anyKilled = false; let write = 0;
  clearScratchArray(cinderletOverlapIdsScratch);
  clearScratchArray(cinderletOverlapCountsScratch);
  try {
    for (let i = 0; i < cinderlets.length; i += 1) {
      const mine = cinderlets[i]!;
      if (!Number.isFinite(mine.fuseTicksLeft)) {
        mine.fuseTicksLeft = 0;
        continue;
      }
      const hasValidMineGeo =
        Number.isFinite(mine.x) &&
        Number.isFinite(mine.y) &&
        Number.isFinite(mine.blastRadiusPx) &&
        mine.blastRadiusPx >= 0;
      const hasValidMineDmg = Number.isFinite(mine.damage) && mine.damage >= 0;
      const ticked = mine.createdAtTick !== state.tick;
      if (ticked) mine.fuseTicksLeft = decrementFiniteTicks(mine.fuseTicksLeft);
      let triggeredByProx = false;
      if (mine.fuseTicksLeft > 0 && ticked && hasValidMineGeo) {
        const maxFuse = Number.isFinite(mine.maxFuseTicks) && mine.maxFuseTicks > 0 ? Math.trunc(mine.maxFuseTicks) : mine.fuseTicksLeft;
        const elapsed = maxFuse - mine.fuseTicksLeft;
        if (elapsed >= armingTicks) {
          for (let j = 0; j < ashers.length; j += 1) {
            const a = ashers[j]!;
            if (!isAsherEngageable(a, state.tick)) continue;
            const dx = a.x - mine.x;
            const dy = a.y - mine.y;
            const reach = mine.blastRadiusPx + a.radius;
            if (reach >= 0 && dx * dx + dy * dy <= reach * reach + 1e-9) {
              triggeredByProx = true;
              break;
            }
          }
        }
      }
      if (mine.fuseTicksLeft <= 0 || triggeredByProx) {
        if (hasValidMineGeo && hasValidMineDmg) {
          const eventsStart = events.length;
          const res = applyCircularExpansionBlast(
            state, mine.x, mine.y, mine.blastRadiusPx, mine.damage, mine.armorShred, 0, 'cinderlet_blast', events, callbacks,
            cinderletOverlapIdsScratch, cinderletOverlapCountsScratch,
          );
          if (res.anyKilled) anyKilled = true;
          events.push({ type: 'cinderlet_detonate', tick: state.tick, mineId: mine.id, x: mine.x, y: mine.y, radiusPx: mine.blastRadiusPx, damage: mine.damage, hitCount: res.hitCount, eventSpan: events.length - eventsStart });
        }
        continue;
      }
      cinderlets[write] = mine; write += 1;
    }
  } finally {
    clearScratchArray(cinderletOverlapIdsScratch);
    clearScratchArray(cinderletOverlapCountsScratch);
  }
  cinderlets.length = write;
  if (anyKilled || expansionSideKillSeq !== sideKillsBeforeCinderlets) { compactDeadAshersInPlace(state); pruneDeadPainShackles(state); }
}

export function getTrenchBaffleIncomingMultExpansion(state: SimState, isMelee: boolean, isRanged: boolean): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasTrenchBaffle !== true) return 1;
  if (isMelee) return sanitizeFinite(em.trenchMeleeDamageMult, TRENCH_CFG.meleeDamageTakenMultiplier, 0.05, 10);
  if (isRanged) return sanitizeFinite(em.trenchRangedDamageMult, TRENCH_CFG.rangedDamageTakenMultiplier, 0.05, 10);
  return 1;
}

export function triggerTrenchBaffleSpikesExpansion(state: SimState, events: SimEvent[], callbacks: ExpansionDamageCallbacks, attackerX?: number): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasTrenchBaffle !== true || state.phase !== 'combat' || (em.trenchSpikeCooldownTicks ?? 0) > 0) return false;
  const radiusPx = sanitizeFinite(em.trenchSpikeRadiusRoadUnits, TRENCH_CFG.spikeRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const minCenterX = state.world.roadLeft + 30;
  const maxCenterX = state.world.roadRight - 30;
  const rawCenterX = attackerX !== undefined && Number.isFinite(attackerX) ? attackerX : state.turret.x;
  const centerX = minCenterX <= maxCenterX ? round2(clamp(rawCenterX, minCenterX, maxCenterX)) : state.turret.x;
  const originY = state.world.defenseLineY; const eventsStart = events.length;
  let spikeDmg = 0; let hitCount = 0; clearScratchArray(trenchSpikeTargetsScratch);
  try {
    let trenchTargetsSorted = true;
    let prevTrenchId = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (!isAsherEngageable(a, state.tick) || a.y > originY + 1e-9) continue;
      const dx = a.x - centerX; const dy = a.y - originY; const reach = radiusPx + a.radius;
      if (dx * dx + dy * dy <= reach * reach + 1e-9) {
        if (a.id < prevTrenchId) trenchTargetsSorted = false;
        prevTrenchId = a.id;
        trenchSpikeTargetsScratch.push(a);
      }
    }
    if (trenchSpikeTargetsScratch.length === 0) return false;
    const defaultSpikeCdTicks = Math.max(1, Math.round(TRENCH_CFG.spikeCooldownSec * TICK_RATE));
    em.trenchSpikeCooldownTicks = Math.max(
      1,
      Math.trunc(sanitizeFinite(em.trenchSpikeCooldownResetTicks, defaultSpikeCdTicks, 1, 60 * TICK_RATE)),
    );
    spikeDmg = round2(sanitizeFinite(em.trenchSpikeDamage, TRENCH_CFG.spikeDamage, 0, 1_000_000) * (1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100))));
    const shred = clamp(sanitizeFinite(em.trenchSpikeArmorShred, TRENCH_CFG.spikeArmorShred, 0, 1), 0, 1);
    if (trenchSpikeTargetsScratch.length > 1 && !trenchTargetsSorted) trenchSpikeTargetsScratch.sort(compareAshersById);
    for (let i = 0; i < trenchSpikeTargetsScratch.length; i += 1) {
      const target = trenchSpikeTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) continue;
      const dx = target.x - centerX; const dy = target.y - originY;
      invokeExpansionApplyDamage(callbacks, state, target, spikeDmg, shred, target.x, target.y, dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2, 'trench_spike', events, 2);
      hitCount += 1; if (target.hp <= 0) callbacks.markAsherKilled?.();
    }
  } finally { clearScratchArray(trenchSpikeTargetsScratch); }
  pruneDeadPainShackles(state);
  events.push({ type: 'trench_spike', tick: state.tick, x: centerX, y: originY, radiusPx, damage: spikeDmg, hitCount, eventSpan: events.length - eventsStart });
  return true;
}

export function ensureWeldDrones(state: SimState, events?: SimEvent[]): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasWeldDroneBay !== true) return;
  const deployables = getOrInitDeployables(state);
  const targetCount = sanitizeInt(em.weldDroneCount, WELD_CFG.droneCount, 1, MAX_WELD_DRONES);
  let hasLeft = false; let hasRight = false;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.kind === 'weld_drone') { if (d.side === -1) hasLeft = true; else if (d.side === 1) hasRight = true; }
  }
  const spawnDrone = (side: -1 | 1, x: number): void => {
    const id = state.nextEntityId; state.nextEntityId += 1;
    deployables.push({ id, kind: 'weld_drone', x, y: WELD_DRONE_Y, radius: WELD_DRONE_RADIUS_PX, permanent: true, remainingTicks: -1, maxTicks: -1, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: state.tick, side });
    if (events !== undefined) events.push({ type: 'deployable_spawn', tick: state.tick, deployableId: id, kind: 'weld_drone', x, y: WELD_DRONE_Y });
  };
  if (!hasLeft) spawnDrone(-1, WELD_DRONE_LEFT_X);
  if (targetCount >= 2 && !hasRight) spawnDrone(1, WELD_DRONE_RIGHT_X);
}

function emitWeldDronePulseEvent(state: SimState, em: ExpansionCardModifiers, events: SimEvent[]): void {
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) return;
  const seq = sanitizeInt(em.weldPulseSeq, 0, 0, 1_000_000_000);
  let first: DeployableEntity | null = null; let second: DeployableEntity | null = null;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.kind === 'weld_drone') { if (first === null) first = d; else if (second === null) second = d; }
  }
  const chosen = second !== null && seq % 2 === 1 ? second : first;
  em.weldPulseSeq = seq + 1;
  if (chosen !== null) events.push({ type: 'deployable_fire', tick: state.tick, deployableId: chosen.id, kind: 'weld_drone', x: chosen.x, y: chosen.y, targetX: state.turret.x, targetY: state.turret.y });
}

function stepWeldDroneBay(state: SimState, events: SimEvent[]): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasWeldDroneBay !== true || state.phase !== 'combat' || state.hp <= 0) return;
  const defaultIntervalTicks = Math.max(1, Math.round(WELD_CFG.intervalSec * TICK_RATE));
  const intervalTicks = sanitizeInt(em.weldIntervalTicks, defaultIntervalTicks, 1, 36_000);
  const defaultActiveSpan = Math.max(1, Math.round(WELD_CFG.activeFireSpanSec * TICK_RATE));
  const activeSpan = sanitizeInt(em.weldActiveFireSpanTicks, defaultActiveSpan, 1, 36_000);
  const rawLastFire = em.weldLastFireTick;
  const hasValidLastFire = typeof rawLastFire === 'number' && Number.isFinite(rawLastFire);
  const lastFire = hasValidLastFire ? Math.trunc(rawLastFire) : -1;
  const cm = state.cardMods;
  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
  const maxRepairPerTide = sanitizeFinite(cm.fieldRepairMaxPerTide, 0, 0, 1_000_000);
  const usedRepairInTide = sanitizeFinite(cm.fieldRepairUsedInTide, 0, 0, 1_000_000);
  const fieldRepairCanHeal =
    state.hp > 0 &&
    state.hp < safeMaxHp &&
    (maxRepairPerTide <= 0 || usedRepairInTide < maxRepairPerTide - 1e-6);
  const fieldRepairDelayTicks = Math.round(
    sanitizeFinite(cm.fieldRepairHoldDelaySec, 1, 0, 1_000) * TICK_RATE,
  );
  const fieldRepairActive =
    fieldRepairCanHeal &&
    sanitizeFinite(cm.fieldRepairPerSec, 0, 0, 1_000_000) > 0 &&
    Math.trunc(sanitizeFinite(cm.fieldRepairHoldTicks, 0, 0, 1_000_000_000)) > fieldRepairDelayTicks;
  if (hasValidLastFire && lastFire >= 0 && lastFire <= state.tick && state.tick - lastFire <= activeSpan && !state.turret.overheated && !fieldRepairActive) {
    const tierStep = state.turret.throttleTier === 0 ? sanitizeFinite(em.weldTier0SpeedMult, WELD_CFG.tier0SpeedMultiplier, 0.1, 10) : 1;
    const step = em.bulkheadCoolPenaltyActive === true ? tierStep * 0.5 : tierStep;
    let timer = round4(sanitizeFinite(em.weldTimerTicks, 0, 0, 1_000_000) + step);
    const barrierGrant = sanitizeFinite(em.weldBarrierGrant, WELD_CFG.barrierGrant, 0, 1_000_000);
    const barrierCap = sanitizeFinite(em.weldBarrierCap, WELD_CFG.barrierCap, 1, 1_000_000);
    const maxBarPerTide = sanitizeFinite(em.weldMaxBarrierPerTide, WELD_CFG.maxBarrierPerTide, 0, 1_000_000);
    const hullAmt = sanitizeFinite(em.weldHullRepairAmount, WELD_CFG.hullRepairAmount, 0, 1_000_000);
    const maxHullPerTide = sanitizeFinite(em.weldMaxHullRepairPerTide, WELD_CFG.maxHullRepairPerTide, 0, 1_000_000);
    while (timer >= intervalTicks - 1e-9) {
      timer = Math.max(0, round4(timer - intervalTicks));
      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), barrierCap);
      const effectiveCap = Math.min(cm.ventBarrierMax, barrierCap);
      const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
      const grantedInTide = sanitizeFinite(em.weldBarrierGrantedInTide, 0, 0, 1_000_000);
      const repairedInTide = sanitizeFinite(em.weldHullRepairedInTide, 0, 0, 1_000_000);
      if (curBar < effectiveCap - 1e-9) {
        if (grantedInTide < maxBarPerTide - 1e-9) {
          const allowed = Math.min(barrierGrant, round2(effectiveCap - curBar), round2(maxBarPerTide - grantedInTide));
          if (allowed > 0) { cm.ventBarrierHp = Math.min(cm.ventBarrierMax, round2(curBar + allowed)); em.weldBarrierGrantedInTide = round2(grantedInTide + allowed); emitWeldDronePulseEvent(state, em, events); }
        }
      } else if (state.hp > 0 && state.hp < safeMaxHp && repairedInTide < maxHullPerTide - 1e-9) {
        const allowedHeal = Math.min(hullAmt, round2(maxHullPerTide - repairedInTide));
        if (allowedHeal > 0) {
          const hpBefore = normalizeHpLocal(state.hp, safeMaxHp); const nextHp = normalizeHpLocal(hpBefore + allowedHeal, safeMaxHp);
          const realized = round2(Math.max(0, nextHp - hpBefore));
          if (realized > 0) { state.hp = nextHp; em.weldHullRepairedInTide = round2(repairedInTide + realized); emitWeldDronePulseEvent(state, em, events); }
        }
      }
    }
    em.weldTimerTicks = timer;
  }
  const remCd = Math.max(0, Math.ceil(intervalTicks - sanitizeFinite(em.weldTimerTicks, 0, 0, intervalTicks)));
  if (Array.isArray(state.deployables)) {
    for (let i = 0; i < state.deployables.length; i += 1) if (state.deployables[i]!.kind === 'weld_drone') state.deployables[i]!.actionCooldownTicks = remCd;
  }
}

// Batch 3B Runtime Helpers (#25, #32, #45, #46, #53)
let burnZoneQueryDpsScratch = 0;
let burnZoneQueryShredScratch = 0;
let burnZoneQueryTicksLeftScratch = 0;

function resetBatch3BCombatState(em: ExpansionCardModifiers, isBeginTide: boolean): void {
  if (em.hasSlagBleedCooler === true) { em.slagBleedCeaseTicks = 0; em.slagBleedActive = false; em.slagBleedHeatRatio = 0; em.slagBleedCurrentDps = 0; }
  if (em.hasSlagContagion === true) { em.slagContagionTriggersThisTick = 0; em.slagContagionCooldownTicksLeft = 0; }
  if (em.hasShredResonance === true && isBeginTide) em.shredResonanceCooldownTicks = 0;
  if (em.hasEmergencyBulkhead === true) {
    em.bulkheadInvulnTicksLeft = 0;
    if (isBeginTide) { em.bulkheadUsedThisTide = false; em.bulkheadCoolPenaltyActive = false; }
  }
}

export function updateSlagBleedCeaseStateExpansion(state: SimState, firedThisTick: boolean, wantsFire: boolean, overheatedBeforeThrottle: boolean): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasSlagBleedCooler !== true) return;
  if (state.turret.overheated || overheatedBeforeThrottle || firedThisTick || wantsFire || state.turret.fireCooldown > 1e-6) {
    em.slagBleedCeaseTicks = 0; em.slagBleedActive = false; em.slagBleedHeatRatio = 0; em.slagBleedCurrentDps = 0;
  } else {
    const prevCease = Math.max(0, Math.trunc(sanitizeFinite(em.slagBleedCeaseTicks, 0, 0, 60_000)));
    em.slagBleedCeaseTicks = Math.min(60_000, prevCease + 1);
  }
}

function stepSlagBleedHeatBand(
  state: SimState, em: ExpansionCardModifiers, firedThisTick: boolean, wantsFire: boolean,
  overheatedBeforeThrottle: boolean, effectivePassiveCoolRate: number, heatBeforePassiveCool: number,
  events: SimEvent[], callbacks: ExpansionDamageCallbacks,
): void {
  const turret = state.turret;
  const delayTicks = resolveSlagBleedDelayTicks(em);
  const canDeploy = state.phase === 'combat' && !turret.overheated && !overheatedBeforeThrottle && !firedThisTick && !wantsFire
    && sanitizeFinite(em.slagBleedCeaseTicks, 0, 0, 60_000) >= delayTicks && heatBeforePassiveCool > 0 && effectivePassiveCoolRate > 0;
  if (!canDeploy) { em.slagBleedActive = false; em.slagBleedHeatRatio = 0; em.slagBleedCurrentDps = 0; return; }
  const dpsPerCool = sanitizeFinite(em.slagBleedDpsPerCoolRate, SLAG_BLEED_CFG.dpsPerCoolRate, 0, 100);
  const maxDps = sanitizeFinite(em.slagBleedMaxBandDps, SLAG_BLEED_CFG.maxBandDps, 0, 10_000);
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const bandDps = Math.min(maxDps, effectivePassiveCoolRate * dpsPerCool) * tuningMult;
  const bandDepthPx = sanitizeFinite(em.slagBleedBandDepthRoadUnits, SLAG_BLEED_CFG.bandDepthRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const armorShred = clamp(sanitizeFinite(em.slagBleedArmorShred, SLAG_BLEED_CFG.armorShred, 0, 1), 0, 1);
  const slowMult = clamp(sanitizeFinite(em.slagBleedSlowSpeedMult, SLAG_BLEED_CFG.slowSpeedMultiplier, 0.1, 1), 0.1, 1);
  const defY = state.world.defenseLineY; const tickDmg = bandDps * FIXED_DT;
  const maxHeat = sanitizeFinite(turret.spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
  const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  if (curHeat > 0) {
    em.slagBleedActive = true; em.slagBleedHeatRatio = maxHeat > 0 ? round4(clamp(curHeat / maxHeat, 0, 1)) : 0; em.slagBleedCurrentDps = round2(bandDps);
  } else { em.slagBleedActive = false; em.slagBleedHeatRatio = 0; em.slagBleedCurrentDps = 0; }
  if (!(tickDmg > 0) || state.ashers.length === 0) return;
  clearScratchArray(slagBleedTargetsScratch); const sideKillsBeforeSlagBleed = expansionSideKillSeq; let anyKilled = false;
  try {
    let slagBleedSorted = true;
    let prevSlagBleedId = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (isAsherEngageable(a, state.tick) && defY - a.y <= bandDepthPx + a.radius + 1e-9 && a.y <= defY + a.radius + 1e-9) {
        if (a.id < prevSlagBleedId) slagBleedSorted = false;
        prevSlagBleedId = a.id;
        slagBleedTargetsScratch.push(a);
      }
    }
    if (slagBleedTargetsScratch.length > 1 && !slagBleedSorted) slagBleedTargetsScratch.sort(compareAshersById);
    for (let i = 0; i < slagBleedTargetsScratch.length; i += 1) {
      const target = slagBleedTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) continue;
      target.slagBleedSlowTicksLeft = Math.max(target.slagBleedSlowTicksLeft ?? 0, 12); target.slagBleedSlowSpeedMult = slowMult;
      invokeExpansionApplyDamage(callbacks, state, target, tickDmg, armorShred, target.x, target.y, -Math.PI / 2, 'slag_bleed', events, 2, undefined, true);
      if (target.hp <= 0) { anyKilled = true; callbacks.markAsherKilled?.(); }
    }
  } finally { clearScratchArray(slagBleedTargetsScratch); }
  if (anyKilled || expansionSideKillSeq !== sideKillsBeforeSlagBleed) { compactDeadAshersInPlace(state); pruneDeadPainShackles(state); }
}

const DOT_EFF_EPS = 1e-9;

/**
 * Exact zero-GC post-mitigation effective DoT DPS on a specific asher, matching
 * `applyDamageToAsher`'s `isDot: true` armor + shield DR (+ #46 shredResonance debuff) path.
 */
export function computeDotEffectiveDpsOnAsher(
  _state: SimState,
  asher: Asher,
  dps: number,
  armorShred: number,
): number {
  const safeDps = dps - dps === 0 ? (dps < 0 ? 0 : dps > 1_000_000 ? 1_000_000 : dps) : 0;
  if (!(safeDps > 0)) {
    return 0;
  }
  const safeShred =
    armorShred - armorShred === 0
      ? armorShred < 0
        ? 0
        : armorShred > 1
          ? 1
          : armorShred
      : 0;
  const rawArmor = asher.armor;
  const safeArmor = rawArmor - rawArmor === 0 && rawArmor > 0 ? rawArmor : 0;
  const effectiveArmor = safeArmor * (1 - safeShred);
  const afterArmorDps = safeDps * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effectiveArmor));
  if (asher.shield > 0) {
    const rawDr = asher.shieldDamageReduction;
    const rawShieldDr =
      typeof rawDr === 'number' && rawDr - rawDr === 0
        ? rawDr < 0
          ? 0
          : rawDr > 0.95
            ? 0.95
            : rawDr
        : 0;
    const rawResTicks = asher.shredResonanceTicksLeft;
    let shredResDebuff = 0;
    if (rawResTicks !== undefined && rawResTicks > 0) {
      const rawRes = asher.shredResonanceReduction;
      shredResDebuff =
        typeof rawRes === 'number' && rawRes - rawRes === 0
          ? rawRes < 0
            ? 0
            : rawRes > 1
              ? 1
              : rawRes
          : 0;
    }
    const debuffedRaw = shredResDebuff > 0 ? rawShieldDr * (1 - shredResDebuff) : rawShieldDr;
    const debuffedShieldDr =
      debuffedRaw < 0 ? 0 : debuffedRaw > 0.95 ? 0.95 : debuffedRaw;
    const effRaw = debuffedShieldDr > 0 ? debuffedShieldDr * (1 - safeShred) : 0;
    const effectiveShieldDr = effRaw < 0 ? 0 : effRaw > 0.95 ? 0.95 : effRaw;
    return afterArmorDps * (1 - effectiveShieldDr);
  }
  return afterArmorDps;
}

/**
 * Deterministic coupled-DoT ordering on `asher`: compares post-mitigation effective DPS
 * (with 1e-9 epsilon), then raw DPS, then armorShred, then remainingTicks.
 */
export function compareCoupledDotSourcesOnAsher(
  state: SimState,
  asher: Asher,
  dpsA: number,
  shredA: number,
  ticksA: number,
  dpsB: number,
  shredB: number,
  ticksB: number,
): number {
  const effA = computeDotEffectiveDpsOnAsher(state, asher, dpsA, shredA);
  const effB = computeDotEffectiveDpsOnAsher(state, asher, dpsB, shredB);
  if (effA > effB + DOT_EFF_EPS) return 1;
  if (effB > effA + DOT_EFF_EPS) return -1;
  if (dpsA > dpsB + DOT_EFF_EPS) return 1;
  if (dpsB > dpsA + DOT_EFF_EPS) return -1;
  if (shredA > shredB + DOT_EFF_EPS) return 1;
  if (shredB > shredA + DOT_EFF_EPS) return -1;
  if (ticksA > ticksB) return 1;
  if (ticksB > ticksA) return -1;
  return 0;
}

/**
 * Deterministic coupled-DoT total-damage ordering on `asher`: compares total remaining
 * post-mitigation effective damage (`effDps * ticks`, with 1e-9 epsilon), falling back
 * to `compareCoupledDotSourcesOnAsher` (effDps -> rawDps -> armorShred -> ticks) on ties.
 */
export function compareCoupledDotTotalDamageOnAsher(
  state: SimState,
  asher: Asher,
  dpsA: number,
  shredA: number,
  ticksA: number,
  dpsB: number,
  shredB: number,
  ticksB: number,
): number {
  const safeTicksA = Math.max(0, Math.trunc(sanitizeFinite(ticksA, 0, 0, 1_000_000)));
  const safeTicksB = Math.max(0, Math.trunc(sanitizeFinite(ticksB, 0, 0, 1_000_000)));
  const effA = computeDotEffectiveDpsOnAsher(state, asher, dpsA, shredA);
  const effB = computeDotEffectiveDpsOnAsher(state, asher, dpsB, shredB);
  const totalA = effA * safeTicksA;
  const totalB = effB * safeTicksB;
  if (totalA > totalB + DOT_EFF_EPS) return 1;
  if (totalB > totalA + DOT_EFF_EPS) return -1;
  return compareCoupledDotSourcesOnAsher(
    state,
    asher,
    dpsA,
    shredA,
    safeTicksA,
    dpsB,
    shredB,
    safeTicksB,
  );
}

const MAX_CONTAGION_BURN_ZONE_TICKS = 120;

function recordScorchBurnMergedInTick(asherId: number): void {
  if (!scorchBurnDecayTrackingActive) {
    return;
  }
  for (let i = 0; i < scorchBurnMergedIdsScratch.length; i += 1) {
    if (scorchBurnMergedIdsScratch[i] === asherId) {
      return;
    }
  }
  scorchBurnMergedIdsScratch.push(asherId);
}

function wasScorchBurnMergedInTick(asherId: number): boolean {
  for (let i = 0; i < scorchBurnMergedIdsScratch.length; i += 1) {
    if (scorchBurnMergedIdsScratch[i] === asherId) {
      return true;
    }
  }
  return false;
}

function mergeCoupledScorchBurnOnTarget(
  state: SimState,
  target: Asher,
  incomingDps: number,
  incomingShred: number,
  incomingTicks: number,
): void {
  const safeInDps = sanitizeFinite(incomingDps, 0, 0, 1_000_000);
  const safeInTicks = sanitizeContagionTicks(incomingTicks);
  if (!(safeInDps > 0) || !(safeInTicks > 0)) {
    return;
  }
  const safeInShred = clamp(sanitizeFinite(incomingShred, 0.35, 0, 1), 0, 1);
  const curTicks = sanitizeContagionTicks(target.scorchBurnTicksLeft);
  const curDps =
    curTicks > 0 && Number.isFinite(target.scorchBurnDps) && target.scorchBurnDps! > 0
      ? sanitizeFinite(target.scorchBurnDps, 0, 0, 1_000_000)
      : 0;
  const curShred =
    curTicks > 0 ? clamp(sanitizeFinite(target.scorchBurnArmorShred, 0.35, 0, 1), 0, 1) : 0;
  if (curTicks <= 0 || !(curDps > 0)) {
    target.scorchBurnDps = safeInDps;
    target.scorchBurnArmorShred = safeInShred;
    target.scorchBurnTicksLeft = safeInTicks;
    if (target.scorchBurnFromZone !== undefined) target.scorchBurnFromZone = undefined;
    recordScorchBurnMergedInTick(target.id);
    return;
  }
  if (
    Math.abs(safeInDps - curDps) <= DOT_EFF_EPS &&
    Math.abs(safeInShred - curShred) <= DOT_EFF_EPS
  ) {
    target.scorchBurnTicksLeft = Math.max(curTicks, safeInTicks);
    if (target.scorchBurnFromZone !== undefined) target.scorchBurnFromZone = undefined;
    if (safeInTicks >= curTicks) {
      recordScorchBurnMergedInTick(target.id);
    }
    return;
  }
  if (
    compareCoupledDotTotalDamageOnAsher(
      state,
      target,
      safeInDps,
      safeInShred,
      safeInTicks,
      curDps,
      curShred,
      curTicks,
    ) >= 0
  ) {
    target.scorchBurnDps = safeInDps;
    target.scorchBurnArmorShred = safeInShred;
    target.scorchBurnTicksLeft = safeInTicks;
    if (target.scorchBurnFromZone !== undefined) target.scorchBurnFromZone = undefined;
    recordScorchBurnMergedInTick(target.id);
  }
}

export function didScorchWinBurnDedupThisTickExpansion(asherId: number): boolean {
  let lo = 0;
  let hi = scorchWonIdsScratch.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const midId = scorchWonIdsScratch[mid]!;
    if (midId === asherId) {
      return true;
    }
    if (midId < asherId) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return false;
}

function queryBestActiveBurnZoneAtPosForAsher(
  state: SimState,
  posX: number,
  posY: number,
  posRadius: number,
  evalAsher: Asher,
  totalDamageCapTicks = 0,
): boolean {
  burnZoneQueryDpsScratch = 0; burnZoneQueryShredScratch = 0; burnZoneQueryTicksLeftScratch = 0;
  const zones = state.burnZones;
  if (!Array.isArray(zones) || zones.length === 0) return false;
  const fallbackZoneShred = clamp(
    sanitizeFinite(state.cardMods?.baseArmorShred, 0, 0, 1) +
      sanitizeFinite(state.cardMods?.activeTideArmorShredBonus, 0, 0, 1),
    0,
    1,
  );
  const useTotalDamage = totalDamageCapTicks > 0;
  let found = false;
  for (let i = 0; i < zones.length; i += 1) {
    const z = zones[i]!;
    if (
      !Number.isFinite(z.remainingTicks) ||
      !(z.remainingTicks > 0) ||
      !Number.isFinite(z.dps) ||
      !(z.dps > 0) ||
      !Number.isFinite(z.radius) ||
      !(z.radius > 0) ||
      !Number.isFinite(z.x) ||
      !Number.isFinite(z.y)
    ) {
      continue;
    }
    const dx = posX - z.x; const dy = posY - z.y; const reach = z.radius + posRadius;
    if (
      reach >= 0 &&
      dx >= -reach &&
      dx <= reach &&
      dy >= -reach &&
      dy <= reach &&
      dx * dx + dy * dy <= reach * reach
    ) {
      const zShred = clamp(
        sanitizeFinite(z.armorShred ?? fallbackZoneShred, fallbackZoneShred, 0, 1),
        0,
        1,
      );
      const rawZTicks = Math.max(0, Math.trunc(sanitizeFinite(z.remainingTicks, 0, 0, 1_000_000)));
      const zTicks = useTotalDamage
        ? Math.min(totalDamageCapTicks, rawZTicks > 0 ? rawZTicks : 1)
        : rawZTicks;
      if (
        !found ||
        (useTotalDamage
          ? compareCoupledDotTotalDamageOnAsher(
              state,
              evalAsher,
              z.dps,
              zShred,
              zTicks,
              burnZoneQueryDpsScratch,
              burnZoneQueryShredScratch,
              burnZoneQueryTicksLeftScratch,
            )
          : compareCoupledDotSourcesOnAsher(
              state,
              evalAsher,
              z.dps,
              zShred,
              zTicks,
              burnZoneQueryDpsScratch,
              burnZoneQueryShredScratch,
              burnZoneQueryTicksLeftScratch,
            )) > 0
      ) {
        burnZoneQueryDpsScratch = z.dps; burnZoneQueryShredScratch = zShred; burnZoneQueryTicksLeftScratch = zTicks;
      }
      found = true;
    }
  }
  return found;
}

function queryBestActiveBurnZoneAtAsher(state: SimState, asher: Asher): boolean {
  return queryBestActiveBurnZoneAtPosForAsher(state, asher.x, asher.y, asher.radius, asher);
}

function isAsherInActiveBurnZone(state: SimState, asher: Asher): boolean {
  const zones = state.burnZones;
  if (!Array.isArray(zones) || zones.length === 0) return false;
  for (let i = 0; i < zones.length; i += 1) {
    const z = zones[i]!;
    if (
      !Number.isFinite(z.remainingTicks) ||
      z.remainingTicks <= 0 ||
      !Number.isFinite(z.dps) ||
      z.dps <= 0 ||
      !Number.isFinite(z.radius) ||
      z.radius <= 0 ||
      !Number.isFinite(z.x) ||
      !Number.isFinite(z.y)
    ) {
      continue;
    }
    const dx = asher.x - z.x; const dy = asher.y - z.y; const reach = z.radius + asher.radius;
    if (dx * dx + dy * dy <= reach * reach + 1e-9) return true;
  }
  return false;
}

export function hasActiveNegativeStatusExpansion(state: SimState, asher: Asher): boolean {
  return (asher.snareTicksLeft ?? 0) > 0 || (asher.quenchSlowTicksLeft ?? 0) > 0 || (asher.slagBleedSlowTicksLeft ?? 0) > 0
    || (asher.barricadeSlowTicksLeft ?? 0) > 0 || (asher.filamentSlowTicksLeft ?? 0) > 0
    || (asher.ruptureMarkTicksLeft ?? 0) > 0 || (asher.scorchBurnTicksLeft ?? 0) > 0 || (asher.arcAnchorTicksLeft ?? 0) > 0
    || (asher.emberChargeCount ?? 0) > 0 || (asher.shredResonanceTicksLeft ?? 0) > 0 || isAsherInActiveBurnZone(state, asher);
}

export function stepAsherScorchBurnsExpansion(
  state: SimState,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  deferDecay = false,
): void {
  clearScratchArray(scorchWonIdsScratch);
  clearScratchArray(scorchBurnMergedIdsScratch);
  scorchBurnDecayTrackingActive = false;
  if (deferDecay) {
    clearScratchArray(deferredScorchDecayAshersScratch);
    clearScratchArray(deferredScorchDecayPriorTicksScratch);
  }
  if (
    state.phase !== 'combat' ||
    state.ashers.length === 0 ||
    (state.expansionMods?.hasSlagContagion !== true && state.expansionMods?.hasKilnDraftBellows !== true)
  ) return;
  clearScratchArray(scorchBurnTargetsScratch);
  const sideKillsBeforeScorch = expansionSideKillSeq; let anyKilled = false;
  const snareDirectDamageMult = sanitizeFinite(state.cardMods.snareDirectDamageMult, 1, 0, 100);
  try {
    let scorchTargetsSorted = true;
    let prevScorchTargetId = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (a.scorchBurnTicksLeft === undefined || a.scorchBurnTicksLeft === 0) continue;
      if (!(a.hp > 0)) continue;
      if (!Number.isFinite(a.scorchBurnTicksLeft) || a.scorchBurnTicksLeft <= 0) {
        a.scorchBurnTicksLeft = 0;
        a.scorchBurnDps = 0;
        a.scorchBurnArmorShred = 0;
        if (a.scorchBurnFromZone !== undefined) a.scorchBurnFromZone = undefined;
        continue;
      }
      if (isAsherEngageable(a, state.tick)) {
        if (a.id < prevScorchTargetId) scorchTargetsSorted = false;
        prevScorchTargetId = a.id;
        scorchBurnTargetsScratch.push(a);
      } else {
        // [R48-C2-1] Invulnerable Boss phase transition still expires scorch burn countdown without applying damage
        const nextTicks = Math.max(0, Math.trunc(a.scorchBurnTicksLeft) - 1);
        a.scorchBurnTicksLeft = nextTicks;
        if (nextTicks <= 0) { a.scorchBurnDps = 0; a.scorchBurnArmorShred = 0; if (a.scorchBurnFromZone !== undefined) a.scorchBurnFromZone = undefined; }
      }
    }
    const targetCount = scorchBurnTargetsScratch.length;
    if (targetCount > 1 && !scorchTargetsSorted) {
      scorchBurnTargetsScratch.sort(compareAshersById);
    }
    ensureScorchBurnSnapshotCapacity(targetCount);
    for (let i = 0; i < targetCount; i += 1) {
      const t = scorchBurnTargetsScratch[i]!;
      scorchBurnInitialTicksScratch[i] = t.scorchBurnTicksLeft ?? 0;
      const rawDps = t.scorchBurnDps;
      scorchBurnInitialDpsScratch[i] =
        typeof rawDps === 'number' && rawDps - rawDps === 0
          ? rawDps < 0
            ? 0
            : rawDps > 1_000_000
              ? 1_000_000
              : rawDps === 0
                ? 0
                : rawDps
          : 0;
      const rawShred = t.scorchBurnArmorShred;
      const safeShred =
        typeof rawShred === 'number' && rawShred - rawShred === 0
          ? rawShred < 0
            ? 0
            : rawShred > 1
              ? 1
              : rawShred === 0
                ? 0
                : rawShred
          : 0.35;
      scorchBurnInitialShredScratch[i] = safeShred;
    }
    if (targetCount > 0) {
      scorchBurnDecayTrackingActive = true;
    }
    for (let i = 0; i < targetCount; i += 1) {
      const a = scorchBurnTargetsScratch[i]!;
      const initialPriorTicks = scorchBurnInitialTicksScratch[i]!;
      const scorchDps = scorchBurnInitialDpsScratch[i]!;
      const scorchShred = scorchBurnInitialShredScratch[i]!;
      if (
        a.scorchBurnTicksLeft === undefined ||
        !Number.isFinite(a.scorchBurnTicksLeft) ||
        a.scorchBurnTicksLeft <= 0
      ) {
        a.scorchBurnTicksLeft = 0;
        a.scorchBurnDps = 0;
        a.scorchBurnArmorShred = 0;
        if (a.scorchBurnFromZone !== undefined) a.scorchBurnFromZone = undefined;
        continue;
      }
      if (!isAsherEngageable(a, state.tick)) continue;
      // [R84-2] Mutual-winner coupled (dps, armorShred) dedup against active BurnZones:
      // compare post-mitigation effective DPS on `a`; winner deals full coupled (dps, shred) atomically
      // and records `a.id` so same-tick stepBurnZones skips it (immune to mid-tick shield-break flip).
      const inZone =
        state.burnZones.length > 0 ? queryBestActiveBurnZoneAtAsher(state, a) : false;
      const scorchWins =
        scorchDps > 0 &&
        (!inZone ||
          compareCoupledDotSourcesOnAsher(
            state,
            a,
            scorchDps,
            scorchShred,
            0,
            burnZoneQueryDpsScratch,
            burnZoneQueryShredScratch,
            0,
          ) > 0);
      if (scorchWins) {
        if (
          deferDecay &&
          (scorchWonIdsScratch.length === 0 ||
            scorchWonIdsScratch[scorchWonIdsScratch.length - 1]! !== a.id)
        ) {
          scorchWonIdsScratch.push(a.id);
        }
        if (snareDirectDamageMult > 0) {
          invokeExpansionApplyDamage(
            callbacks,
            state,
            a,
            scorchDps * FIXED_DT * snareDirectDamageMult,
            scorchShred,
            a.x,
            a.y,
            -Math.PI / 2,
            'slag_contagion',
            events,
            inZone ? undefined : 2,
            undefined,
            true,
          );
        }
      }
      if (a.hp <= 0) { anyKilled = true; callbacks.markAsherKilled?.(); }
      else if (deferDecay) {
        deferredScorchDecayAshersScratch.push(a);
        deferredScorchDecayPriorTicksScratch.push(initialPriorTicks);
      } else if (!wasScorchBurnMergedInTick(a.id) && !(a.scorchBurnTicksLeft > initialPriorTicks)) {
        const nextTicks = decrementExpansionEffectTimer(a.scorchBurnTicksLeft);
        a.scorchBurnTicksLeft = nextTicks;
        if (nextTicks <= 0) { a.scorchBurnDps = 0; a.scorchBurnArmorShred = 0; if (a.scorchBurnFromZone !== undefined) a.scorchBurnFromZone = undefined; }
      }
    }
  } finally {
    clearScratchArray(scorchBurnTargetsScratch);
    if (!deferDecay || deferredScorchDecayAshersScratch.length === 0) {
      clearScratchArray(scorchBurnMergedIdsScratch);
      scorchBurnDecayTrackingActive = false;
    }
  }
  if (anyKilled || expansionSideKillSeq !== sideKillsBeforeScorch) { compactDeadAshersInPlace(state); pruneDeadPainShackles(state); }
}

export function flushDeferredAsherScorchBurnDecayExpansion(): void {
  try {
    for (let i = 0; i < deferredScorchDecayAshersScratch.length; i += 1) {
      const a = deferredScorchDecayAshersScratch[i]!;
      if (a.hp <= 0) continue;
      const priorTicks = deferredScorchDecayPriorTicksScratch[i]!;
      const curTicks = a.scorchBurnTicksLeft ?? 0;
      // [R168-1] Preserve same-tick contagion/Kiln merge applied during scorchBurn or stepBurnZones,
      // including higher-DPS / shorter-duration replacements (curTicks <= priorTicks) and exact-duration refreshes.
      if (wasScorchBurnMergedInTick(a.id) || (Number.isFinite(curTicks) && curTicks > priorTicks)) continue;
      const nextTicks = decrementExpansionEffectTimer(curTicks);
      a.scorchBurnTicksLeft = nextTicks;
      if (nextTicks <= 0) { a.scorchBurnDps = 0; a.scorchBurnArmorShred = 0; if (a.scorchBurnFromZone !== undefined) a.scorchBurnFromZone = undefined; }
    }
  } finally {
    clearScratchArray(deferredScorchDecayAshersScratch);
    clearScratchArray(deferredScorchDecayPriorTicksScratch);
    clearScratchArray(scorchWonIdsScratch);
    clearScratchArray(scorchBurnMergedIdsScratch);
    scorchBurnDecayTrackingActive = false;
  }
}

const MAX_CONTAGION_STATUS_TICKS = 60 * TICK_RATE;

function sanitizeContagionTicks(v: number | undefined): number {
  return Math.trunc(sanitizeFinite(v, 0, 0, MAX_CONTAGION_STATUS_TICKS));
}

function applyContagionArcAnchor(state: SimState, target: Asher, durationTicks: number): void {
  const em = state.expansionMods; const ashers = state.ashers;
  const safeDur = sanitizeContagionTicks(durationTicks);
  target.arcAnchorTicksLeft = Math.max(sanitizeContagionTicks(target.arcAnchorTicksLeft), safeDur);
  target.arcAnchorAttachedTick = state.tick;
  const maxAnchors = Math.max(
    1,
    Math.trunc(
      sanitizeFinite(
        em?.arcMaxGlobalAnchors && em.arcMaxGlobalAnchors > 0 ? em.arcMaxGlobalAnchors : 8,
        8,
        1,
        1_000,
      ),
    ),
  );
  let count = 0;
  for (let i = 0; i < ashers.length; i += 1) if (ashers[i]!.hp > 0 && (ashers[i]!.arcAnchorTicksLeft ?? 0) > 0) count += 1;
  while (count > maxAnchors) {
    let oldest: Asher | null = null; let oldestTick = Number.POSITIVE_INFINITY;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.id === target.id || a.hp <= 0 || (a.arcAnchorTicksLeft ?? 0) <= 0) continue;
      const t = a.arcAnchorAttachedTick ?? -999;
      if (t < oldestTick || (t === oldestTick && oldest !== null && a.id < oldest.id)) { oldestTick = t; oldest = a; }
    }
    if (oldest === null) break;
    oldest.arcAnchorTicksLeft = 0; count -= 1;
  }
}

// Returns 0 = not added (refresh-only or capped), 1 = added without eviction, 2 = added using 1 lazy eviction slot
function applyContagionEmberCharge(
  state: SimState,
  target: Asher,
  durationTicks: number,
  allowSingleEvict = false,
): 0 | 1 | 2 {
  const em = state.expansionMods;
  const safeDur = sanitizeContagionTicks(durationTicks);
  const maxPerTarget = Math.max(
    2,
    Math.trunc(
      sanitizeFinite(
        em?.emberMaxChargesPerTarget && em.emberMaxChargesPerTarget > 0 ? em.emberMaxChargesPerTarget : 4,
        4,
        2,
        100,
      ),
    ),
  );
  const cur = Math.max(0, Math.trunc(sanitizeFinite(target.emberChargeCount, 0, 0, 100)));
  const prevTicks = sanitizeContagionTicks(target.emberChargeTicksLeft);
  if (cur >= maxPerTarget - 1) {
    target.emberChargeCount = cur;
    target.emberChargeTicksLeft = Math.max(prevTicks, safeDur);
    return 0;
  }
  let usedEviction = false;
  if (em?.hasEmberDetonator === true) {
    const maxGlobal = Math.max(1, Math.trunc(sanitizeFinite(em.emberMaxGlobalCharges, 40, 1, 10_000)));
    let globalCount = Math.max(0, Math.trunc(sanitizeFinite(em.globalEmberChargeCount, 0, 0, 10_000)));
    if (globalCount >= maxGlobal) {
      if (!allowSingleEvict) {
        em.globalEmberChargeCount = globalCount;
        target.emberChargeCount = cur;
        if (cur > 0) target.emberChargeTicksLeft = Math.max(prevTicks, safeDur);
        return 0;
      }
      const oldest = findOldestLivingEmberCarrier(state, target.id);
      if (oldest === null) {
        em.globalEmberChargeCount = globalCount;
        target.emberChargeCount = cur;
        if (cur > 0) target.emberChargeTicksLeft = Math.max(prevTicks, safeDur);
        return 0;
      }
      const nextOldestCount = Math.max(0, sanitizeInt(oldest.emberChargeCount, 0, 0, 100) - 1);
      oldest.emberChargeCount = nextOldestCount;
      if (nextOldestCount <= 0) {
        oldest.emberChargeTicksLeft = 0;
      }
      globalCount = Math.max(0, globalCount - 1);
      usedEviction = true;
    }
    em.globalEmberChargeCount = globalCount + 1;
  }
  target.emberChargeCount = cur + 1;
  target.emberChargeTicksLeft = Math.max(prevTicks, safeDur);
  target.emberLastAttachTick = state.tick;
  return usedEviction ? 2 : 1;
}

function handleSlagContagionOnKill(
  state: SimState,
  deadAsher: Asher,
  deadEmberCount: number,
  deadEmberTicks: number,
  deadArcTicks: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  emberEvictBudget = 0,
  recordAddedEmber = false,
): boolean {
  if (recordAddedEmber && slagContagionChainDepth === 0) {
    lastSlagContagionAddedEmber = false;
  }
  const em = state.expansionMods;
  if (em === undefined || em.hasSlagContagion !== true) return false;
  const maxDepth = Math.max(1, Math.min(2, Math.trunc(sanitizeFinite(em.slagContagionMaxChainDepth, CONTAGION_CFG.maxChainDepth, 1, 2))));
  const maxPerTick = Math.max(1, Math.trunc(sanitizeFinite(em.slagContagionMaxTriggersPerTick, CONTAGION_CFG.maxTriggersPerTick, 1, 10)));
  const triggersSoFar = Math.max(0, Math.trunc(sanitizeFinite(em.slagContagionTriggersThisTick, 0, 0, 10_000)));
  if (slagContagionChainDepth >= maxDepth) return false;
  if (slagContagionChainDepth === 0) {
    if ((em.slagContagionCooldownTicksLeft ?? 0) > 0 || triggersSoFar >= maxPerTick) return false;
  } else if (slagContagionDepth2Count >= maxPerTick) {
    return false;
  }
  const hasSnare = (deadAsher.snareTicksLeft ?? 0) > 0; const hasQuench = (deadAsher.quenchSlowTicksLeft ?? 0) > 0;
  const hasSlagSlow = (deadAsher.slagBleedSlowTicksLeft ?? 0) > 0; const hasFilamentSlow = (deadAsher.filamentSlowTicksLeft ?? 0) > 0;
  const hasBarricadeSlow = (deadAsher.barricadeSlowTicksLeft ?? 0) > 0;
  const hasRupture = (deadAsher.ruptureMarkTicksLeft ?? 0) > 0;
  const inBurnZone = queryBestActiveBurnZoneAtAsher(state, deadAsher); const hasBurn = (deadAsher.scorchBurnTicksLeft ?? 0) > 0 || inBurnZone;
  const hasArc = deadArcTicks > 0; const hasEmber = deadEmberCount > 0; const hasShredDebuff = (deadAsher.shredResonanceTicksLeft ?? 0) > 0;
  if (!hasSnare && !hasQuench && !hasSlagSlow && !hasFilamentSlow && !hasBarricadeSlow && !hasRupture && !hasBurn && !hasArc && !hasEmber && !hasShredDebuff) return false;

  const depthIdx = slagContagionChainDepth;
  const targets = contagionTargetsScratch[depthIdx]!; const distSqBuf = contagionDistSqScratch[depthIdx]!;
  const txBuf = contagionTxScratch[depthIdx]!; const tyBuf = contagionTyScratch[depthIdx]!;
  const radiusPx = sanitizeFinite(em.slagContagionRadiusRoadUnits, CONTAGION_CFG.radiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const maxTargets = Math.max(1, Math.min(3, Math.trunc(sanitizeFinite(em.slagContagionMaxTargets, CONTAGION_CFG.maxTargets, 1, 3))));
  const cm = state.cardMods;
  const hasTetherSnare = Number.isFinite(cm.snareDurationSec) && cm.snareDurationSec > 0;
  const deadSnareTicks = sanitizeContagionTicks(deadAsher.snareTicksLeft);
  const snareDur = hasSnare
    ? (hasTetherSnare ? Math.min(Math.max(1, deadSnareTicks), 120) : Math.min(Math.max(1, deadSnareTicks), 78))
    : 0;
  const rawDeadSnareMult = Number.isFinite(deadAsher.snareSpeedMult) ? deadAsher.snareSpeedMult! : cm.snareSlowSpeedMult;
  const snareMult = hasSnare ? clamp(sanitizeFinite(rawDeadSnareMult, 0.7, 0.05, 1), 0.05, 1) : 1;
  const maxQuenchDur = Number.isFinite(em.quenchSlowDurationTicks) && em.quenchSlowDurationTicks > 0 ? Math.min(MAX_CONTAGION_STATUS_TICKS, Math.trunc(em.quenchSlowDurationTicks)) : Math.round(QUENCH_CFG.slowDurationSec * TICK_RATE);
  const quenchDur = hasQuench ? Math.min(maxQuenchDur, Math.max(1, sanitizeContagionTicks(deadAsher.quenchSlowTicksLeft))) : 0;
  const quenchMult = hasQuench ? clamp(sanitizeFinite(deadAsher.quenchSlowSpeedMult ?? em.quenchSlowSpeedMult, QUENCH_CFG.slowSpeedMultiplier, 0.05, 1), 0.05, 1) : 1;
  const slagSlowDur = hasSlagSlow ? Math.min(90, Math.max(1, sanitizeContagionTicks(deadAsher.slagBleedSlowTicksLeft))) : 0;
  const slagSlowMult = hasSlagSlow ? clamp(sanitizeFinite(deadAsher.slagBleedSlowSpeedMult ?? em.slagBleedSlowSpeedMult, SLAG_BLEED_CFG.slowSpeedMultiplier, 0.1, 1), 0.1, 1) : 1;
  const maxFilamentSlowDur = Math.max(1, Math.min(MAX_CONTAGION_STATUS_TICKS, Math.trunc(sanitizeFinite(em.filamentPulseIntervalTicks ?? Math.round(TWIN_BEAM_CFG.pulseIntervalSec * TICK_RATE), Math.round(TWIN_BEAM_CFG.pulseIntervalSec * TICK_RATE), 1, MAX_CONTAGION_STATUS_TICKS)) + 5));
  const filamentSlowDur = hasFilamentSlow ? Math.min(maxFilamentSlowDur, Math.max(1, sanitizeContagionTicks(deadAsher.filamentSlowTicksLeft))) : 0;
  const filamentSlowMult = hasFilamentSlow ? clamp(sanitizeFinite(deadAsher.filamentSlowSpeedMult ?? em.filamentSlowSpeedMult, TWIN_BEAM_CFG.slowSpeedMultiplier, 0.1, 1), 0.1, 1) : 1;
  const barricadeSlowDur = hasBarricadeSlow ? Math.min(30, Math.max(12, sanitizeContagionTicks(deadAsher.barricadeSlowTicksLeft))) : 0;
  const barricadeSlowMult = hasBarricadeSlow ? clamp(sanitizeFinite(deadAsher.barricadeSlowSpeedMult ?? em.gravityBarricadeSlowSpeedMult, GRAVITY_BARRICADE_CFG.slowSpeedMultiplier, 0.05, 1), 0.05, 1) : 1;
  const maxRuptureDur = Number.isFinite(em.skewerRuptureDurationTicks) && em.skewerRuptureDurationTicks > 0 ? Math.min(MAX_CONTAGION_STATUS_TICKS, Math.trunc(em.skewerRuptureDurationTicks)) : 240;
  const ruptureDur = hasRupture ? Math.min(maxRuptureDur, Math.max(1, sanitizeContagionTicks(deadAsher.ruptureMarkTicksLeft))) : 0;
  const ruptureBonus = hasRupture ? clamp(sanitizeFinite(deadAsher.ruptureBonusRatio ?? em.skewerRuptureIncomingBonus, 0.18, 0, 10), 0, 10) : 0;
  const deadScorchTicks = sanitizeContagionTicks(deadAsher.scorchBurnTicksLeft);
  const rawDeadScorchDps = deadScorchTicks > 0 ? sanitizeFinite(deadAsher.scorchBurnDps, 0, 0, 1_000_000) : 0;
  const deadScorchDps = rawDeadScorchDps > 0 ? rawDeadScorchDps : 0;
  const deadScorchShred =
    deadScorchDps > 0 ? clamp(sanitizeFinite(deadAsher.scorchBurnArmorShred, 0.35, 0, 1), 0, 1) : 0;
  const maxArcDur = Number.isFinite(em.arcAnchorDurationTicks) && em.arcAnchorDurationTicks > 0 ? Math.min(MAX_CONTAGION_STATUS_TICKS, Math.trunc(em.arcAnchorDurationTicks)) : 270;
  const arcDur = hasArc ? Math.min(maxArcDur, Math.max(1, sanitizeContagionTicks(deadArcTicks))) : 0;
  const emberDur = hasEmber ? Math.min(180, Math.max(1, deadEmberTicks > 0 ? sanitizeContagionTicks(deadEmberTicks) : 180)) : 0;
  const maxShredDebuffDur = Number.isFinite(em.shredResonanceDebuffTicks ?? 0) && (em.shredResonanceDebuffTicks ?? 0) > 0 ? Math.min(MAX_CONTAGION_STATUS_TICKS, Math.trunc(em.shredResonanceDebuffTicks!)) : 180;
  const shredDebuffDur = hasShredDebuff ? Math.min(maxShredDebuffDur, Math.max(1, sanitizeContagionTicks(deadAsher.shredResonanceTicksLeft))) : 0;
  const shredDebuffRed = hasShredDebuff ? clamp(sanitizeFinite(deadAsher.shredResonanceReduction ?? em.shredResonanceMitigationReduction, 0.25, 0, 1), 0, 1) : 0;

  try {
    collectNearestAshersInRadius(state, deadAsher.x, deadAsher.y, radiusPx, maxTargets, targets, distSqBuf, deadAsher.id);
    const targetCount = targets.length;
    if (targetCount === 0) return false;
    markSlagContagionFiredForAsher(state, deadAsher.id);
    if (depthIdx === 0) {
      em.slagContagionTriggersThisTick = triggersSoFar + 1;
      em.slagContagionCooldownTicksLeft = SLAG_CONTAGION_COOLDOWN_TICKS;
      slagContagionDepth2Count = 0;
    } else {
      slagContagionDepth2Count += 1;
    }
    const baseBlight = sanitizeFinite(em.slagContagionBlightDamage, CONTAGION_CFG.blightDamage, 0, 1_000_000);
    const capMult = sanitizeFinite(em.slagContagionMaxBaseCapMult, CONTAGION_CFG.maxBaseDamageCapMult, 0.1, 100);
    const tuningMult = 1 + Math.max(0, sanitizeFinite(cm.tuningDamageBonus, 0, 0, 100));
    const volleyBaseDmg = getUninflatedVolleyBaseDamage(state);
    const curChainDepth = slagContagionChainDepth + 1; const eventsStart = events.length;
    const depthScale = curChainDepth >= 2 ? 0.5 : 1;
    const blightDmg = round2((volleyBaseDmg > 0 ? Math.min(baseBlight, volleyBaseDmg * capMult) : baseBlight) * depthScale * tuningMult);
    const blightShred = clamp(sanitizeFinite(em.slagContagionArmorShred, CONTAGION_CFG.armorShred, 0, 1), 0, 1);
    let appliedCount = 0;
    let addedEmberThisCall = false;
    let remainingEmberEvictBudget =
      curChainDepth === 1 ? Math.max(0, Math.trunc(emberEvictBudget)) : 0;
    slagContagionChainDepth = curChainDepth;
    try {
      for (let i = 0; i < targetCount; i += 1) {
        const target = targets[i]!;
        if (!isAsherEngageable(target, state.tick)) continue;
        txBuf[appliedCount] = target.x; tyBuf[appliedCount] = target.y; appliedCount += 1;
        if (hasSnare && (hasTetherSnare || (!target.isBoss && target.tidebringerId === undefined))) {
          const isBossTarget = target.isBoss || target.tidebringerId !== undefined;
          const appliedSnareDur = isBossTarget ? Math.floor(snareDur * 0.5) : snareDur;
          if (appliedSnareDur > 0) {
            const curTicks = sanitizeContagionTicks(target.snareTicksLeft);
            target.snareTicksLeft = Math.max(curTicks, appliedSnareDur);
            target.snareSpeedMult = curTicks > 0 && Number.isFinite(target.snareSpeedMult) && target.snareSpeedMult! > 0 ? Math.min(target.snareSpeedMult!, snareMult) : snareMult;
          }
        }
        if (hasQuench) {
          const isBossTarget = target.isBoss || target.tidebringerId !== undefined;
          const appliedQuenchDur = isBossTarget ? Math.floor(quenchDur * 0.5) : quenchDur;
          if (appliedQuenchDur > 0) {
            const curTicks = sanitizeContagionTicks(target.quenchSlowTicksLeft);
            target.quenchSlowTicksLeft = Math.max(curTicks, appliedQuenchDur);
            target.quenchSlowSpeedMult = curTicks > 0 && Number.isFinite(target.quenchSlowSpeedMult) && target.quenchSlowSpeedMult! > 0 ? Math.min(target.quenchSlowSpeedMult!, quenchMult) : quenchMult;
          }
        }
        if (hasSlagSlow) {
          const isBossTarget = target.isBoss || target.tidebringerId !== undefined;
          const appliedSlagSlowDur = isBossTarget ? Math.floor(slagSlowDur * 0.5) : slagSlowDur;
          if (appliedSlagSlowDur > 0) {
            const curTicks = sanitizeContagionTicks(target.slagBleedSlowTicksLeft);
            target.slagBleedSlowTicksLeft = Math.max(curTicks, appliedSlagSlowDur);
            target.slagBleedSlowSpeedMult = curTicks > 0 && Number.isFinite(target.slagBleedSlowSpeedMult) && target.slagBleedSlowSpeedMult! > 0 ? Math.min(target.slagBleedSlowSpeedMult!, slagSlowMult) : slagSlowMult;
          }
        }
        if (hasFilamentSlow) {
          const isBossTarget = target.isBoss || target.tidebringerId !== undefined;
          const appliedFilamentSlowDur = isBossTarget ? Math.floor(filamentSlowDur * 0.5) : filamentSlowDur;
          if (appliedFilamentSlowDur > 0) {
            const curTicks = Number.isFinite(target.filamentSlowTicksLeft) && target.filamentSlowTicksLeft! > 0 ? target.filamentSlowTicksLeft! : 0;
            target.filamentSlowTicksLeft = Math.max(curTicks, appliedFilamentSlowDur);
            target.filamentSlowSpeedMult = curTicks > 0 && Number.isFinite(target.filamentSlowSpeedMult) && target.filamentSlowSpeedMult! > 0 ? Math.min(target.filamentSlowSpeedMult!, filamentSlowMult) : filamentSlowMult;
          }
        }
        if (hasBarricadeSlow) {
          const isBossTarget = target.isBoss || target.tidebringerId !== undefined;
          const appliedBarricadeSlowDur = isBossTarget ? Math.floor(barricadeSlowDur * 0.5) : barricadeSlowDur;
          if (appliedBarricadeSlowDur > 0) {
            const curTicks = Number.isFinite(target.barricadeSlowTicksLeft) && target.barricadeSlowTicksLeft! > 0 ? target.barricadeSlowTicksLeft! : 0;
            target.barricadeSlowTicksLeft = Math.max(curTicks, appliedBarricadeSlowDur);
            target.barricadeSlowSpeedMult = curTicks > 0 && Number.isFinite(target.barricadeSlowSpeedMult) && target.barricadeSlowSpeedMult! > 0 ? Math.min(target.barricadeSlowSpeedMult!, barricadeSlowMult) : barricadeSlowMult;
          }
        }
        if (hasRupture) {
          const curTicks = sanitizeContagionTicks(target.ruptureMarkTicksLeft);
          target.ruptureMarkTicksLeft = Math.max(curTicks, ruptureDur);
          target.ruptureBonusRatio = curTicks > 0 && Number.isFinite(target.ruptureBonusRatio) && target.ruptureBonusRatio! >= 0 ? Math.max(target.ruptureBonusRatio!, ruptureBonus) : ruptureBonus;
        }
        if (hasShredDebuff) {
          const curTicks = sanitizeContagionTicks(target.shredResonanceTicksLeft);
          target.shredResonanceTicksLeft = Math.max(curTicks, shredDebuffDur);
          target.shredResonanceReduction = curTicks > 0 && Number.isFinite(target.shredResonanceReduction) && target.shredResonanceReduction! >= 0 ? Math.max(target.shredResonanceReduction!, shredDebuffRed) : shredDebuffRed;
        }
        if (hasBurn) {
          const targetHasCarrierZone =
            inBurnZone &&
            queryBestActiveBurnZoneAtPosForAsher(
              state,
              deadAsher.x,
              deadAsher.y,
              deadAsher.radius,
              target,
              MAX_CONTAGION_BURN_ZONE_TICKS,
            );
          const cZoneDps = targetHasCarrierZone ? burnZoneQueryDpsScratch : 0;
          const cZoneShred = targetHasCarrierZone ? burnZoneQueryShredScratch : 0;
          const cZoneTicks = targetHasCarrierZone ? burnZoneQueryTicksLeftScratch : 0;
          let incomingDps = deadScorchDps;
          let incomingShred = deadScorchShred;
          let incomingTicks = deadScorchTicks;
          if (
            cZoneDps > 0 &&
            cZoneTicks > 0 &&
            (!(incomingDps > 0) ||
              !(incomingTicks > 0) ||
              compareCoupledDotTotalDamageOnAsher(
                state,
                target,
                cZoneDps,
                cZoneShred,
                cZoneTicks,
                incomingDps,
                incomingShred,
                incomingTicks,
              ) > 0)
          ) {
            incomingDps = cZoneDps;
            incomingShred = cZoneShred;
            incomingTicks = cZoneTicks;
          }
          if (incomingDps > 0 && incomingTicks > 0) {
            mergeCoupledScorchBurnOnTarget(
              state,
              target,
              incomingDps,
              incomingShred,
              incomingTicks,
            );
          }
        }
        if (hasArc) applyContagionArcAnchor(state, target, arcDur);
        if (hasEmber && curChainDepth === 1) {
          const emberRes = applyContagionEmberCharge(
            state,
            target,
            emberDur,
            remainingEmberEvictBudget > 0,
          );
          if (emberRes > 0) {
            addedEmberThisCall = true;
            if (emberRes === 2 && remainingEmberEvictBudget > 0) {
              remainingEmberEvictBudget -= 1;
            }
          }
        }
        if (blightDmg > 0) {
          const dx = target.x - deadAsher.x; const dy = target.y - deadAsher.y;
          invokeExpansionApplyDamage(callbacks, state, target, blightDmg, blightShred, target.x, target.y, dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2, 'slag_contagion', events, 2);
          if (target.hp <= 0) callbacks.markAsherKilled?.();
          callbacks.syncGridAdditions?.();
        }
      }
    } finally {
      slagContagionChainDepth = depthIdx;
      if (depthIdx === 0) {
        slagContagionDepth2Count = 0;
        if (recordAddedEmber) {
          lastSlagContagionAddedEmber = addedEmberThisCall;
        }
      }
    }
    if (appliedCount > 0) {
      events.push({
        type: 'slag_contagion', tick: state.tick, x: deadAsher.x, y: deadAsher.y, radiusPx, damage: blightDmg, targetCount: appliedCount, chainDepth: curChainDepth,
        ...(appliedCount >= 1 ? { t0x: txBuf[0], t0y: tyBuf[0] } : {}),
        ...(appliedCount >= 2 ? { t1x: txBuf[1], t1y: tyBuf[1] } : {}),
        ...(appliedCount >= 3 ? { t2x: txBuf[2], t2y: tyBuf[2] } : {}),
        eventSpan: events.length - eventsStart,
      });
    }
    return appliedCount > 0;
  } finally { clearScratchArray(targets); clearScratchArray(distSqBuf); }
}

export function triggerPostBurnZoneSlagContagionExpansion(
  state: SimState,
  deadAsher: Asher,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): boolean {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasSlagContagion !== true ||
    state.phase !== 'combat' ||
    deadAsher.hp > 0 ||
    hasSlagContagionFiredForAsherExpansion(state, deadAsher.id) ||
    !queryBestActiveBurnZoneAtAsher(state, deadAsher)
  ) {
    return false;
  }
  return handleSlagContagionOnKill(state, deadAsher, 0, 0, 0, events, callbacks);
}

function handleShredResonanceHit(
  state: SimState, struckAsher: Asher, rawHitDamage: number, isCrit: boolean, originX: number, originY: number,
  events: SimEvent[], callbacks: ExpansionDamageCallbacks, clampedAppliedDamage?: number, hitOutcome?: ExpansionDamageOutcome,
  sourceProjectile?: Projectile,
): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasShredResonance !== true || (em.shredResonanceCooldownTicks ?? 0) > 0) return;
  if (clampedAppliedDamage !== undefined && !(clampedAppliedDamage > 0)) return;
  const shieldBefore = hitOutcome?.shieldBeforeHit ?? struckAsher.shield;
  const hardnessBefore = hitOutcome?.hardnessAtHit ?? struckAsher.hardness;
  const minHardness = clamp(sanitizeFinite(em.shredResonanceMinHardness, SHRED_RES_CFG.minTargetHardness, 0, 1), 0, 1);
  if (!(shieldBefore > 0 || hardnessBefore >= minHardness - 1e-9)) return;
  const effShred = clamp(sanitizeFinite(hitOutcome?.effectiveArmorShred ?? (sanitizeFinite(state.cardMods.baseArmorShred, 0, 0, 1) + sanitizeFinite(state.cardMods.activeTideArmorShredBonus, 0, 0, 1)), 0, 0, 1), 0, 1);
  const shredPerArc = clamp(sanitizeFinite(em.shredResonanceShredPerArc, SHRED_RES_CFG.shredPerArc, 0.01, 1), 0.01, 1);
  const maxArcs = Math.max(1, Math.trunc(sanitizeFinite(em.shredResonanceMaxArcs, SHRED_RES_CFG.maxArcs, 1, 10)));
  const arcCount = Math.min(maxArcs, Math.floor((effShred + 1e-9) / shredPerArc));
  if (arcCount <= 0) return;
  const radiusPx = sanitizeFinite(em.shredResonanceRadiusRoadUnits, SHRED_RES_CFG.arcRadiusRoadUnits, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  try {
    collectNearestAshersInRadius(state, originX, originY, radiusPx, arcCount, shredArcTargetsScratch, shredArcDistSqScratch, struckAsher.id);
    if (shredArcTargetsScratch.length === 0) return;
    const defaultCdTicks = Math.max(1, Math.round(SHRED_RES_CFG.cooldownSec * TICK_RATE));
    const cdTicks = Math.max(1, Math.trunc(sanitizeFinite(em.shredResonanceCooldownResetTicks, defaultCdTicks, 1, 60 * TICK_RATE)));
    em.shredResonanceCooldownTicks = cdTicks;
    const rawPreCrit = isCrit ? rawHitDamage / resolveAppliedCritMult(state, hitOutcome?.critMultApplied) : rawHitDamage;
    const splitInv = getScatterSingleHitSplitInv(state, sourceProjectile, originX, originY);
    let normalizedHit = (splitInv > 1 ? rawPreCrit * splitInv : rawPreCrit) * getChargeReleaseCooldownProcNorm(state, cdTicks);
    if (clampedAppliedDamage !== undefined) normalizedHit = Math.min(normalizedHit, Math.max(0, clampedAppliedDamage));
    const arcRatio = sanitizeFinite(em.shredResonanceArcDamageRatio, SHRED_RES_CFG.arcDamageRatio, 0, 10);
    const capMult = sanitizeFinite(em.shredResonanceMaxBaseCapMult, SHRED_RES_CFG.maxBaseDamageCapMult, 0.1, 100);
    const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
    const scatterBaseDmg = getUninflatedScatterTriggerBaseDamage(state);
    const arcDmg = round2(Math.min(normalizedHit * arcRatio, scatterBaseDmg > 0 ? scatterBaseDmg * capMult * tuningMult : normalizedHit * arcRatio));
    const defaultDebuffTicks = Math.max(1, Math.round(SHRED_RES_CFG.debuffDurationSec * TICK_RATE));
    const debuffTicks = Math.max(1, Math.trunc(sanitizeFinite(em.shredResonanceDebuffTicks, defaultDebuffTicks, 1, 120 * TICK_RATE)));
    const debuffRed = clamp(sanitizeFinite(em.shredResonanceMitigationReduction, SHRED_RES_CFG.shieldMitigationReduction, 0, 1), 0, 1);
    for (let i = 0; i < shredArcTargetsScratch.length; i += 1) {
      const target = shredArcTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) continue;
      const tx = target.x; const ty = target.y; const dx = tx - originX; const dy = ty - originY;
      if (arcDmg > 0) invokeExpansionApplyDamage(callbacks, state, target, arcDmg, effShred, tx, ty, dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2, 'shred_resonance', events, 2);
      if (target.hp <= 0) {
        callbacks.markAsherKilled?.();
        if (
          em.hasSlagContagion === true &&
          state.phase === 'combat' &&
          !hasSlagContagionFiredForAsherExpansion(state, target.id)
        ) {
          target.shredResonanceTicksLeft = Math.max(target.shredResonanceTicksLeft ?? 0, debuffTicks);
          target.shredResonanceReduction = Math.max(target.shredResonanceReduction ?? 0, debuffRed);
          handleSlagContagionOnKill(state, target, 0, 0, 0, events, callbacks);
        }
      } else { target.shredResonanceTicksLeft = Math.max(target.shredResonanceTicksLeft ?? 0, debuffTicks); target.shredResonanceReduction = Math.max(target.shredResonanceReduction ?? 0, debuffRed); }
      events.push({ type: 'arc_chain', tick: state.tick, fromX: originX, fromY: originY, toX: tx, toY: ty, damage: arcDmg, viaPylon: false, arcSource: 'shred_resonance', shredRatio: effShred });
      callbacks.syncGridAdditions?.();
    }
  } finally { clearScratchArray(shredArcTargetsScratch); clearScratchArray(shredArcDistSqScratch); }
}

export function isBulkheadInvulnerableExpansion(state: SimState): boolean {
  const em = state.expansionMods;
  const left = em?.bulkheadInvulnTicksLeft;
  return (
    em !== undefined &&
    em.hasEmergencyBulkhead === true &&
    typeof left === 'number' &&
    Number.isFinite(left) &&
    left > 0
  );
}

export const SURVIVAL_FIRE_RATE_MULT_CAP = 2.5;

export function getEmergencyBulkheadFireRateMultExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined || !isBulkheadInvulnerableExpansion(state)) return 1;
  return sanitizeFinite(em.bulkheadFireRateBoostMult, BULKHEAD_CFG.fireRateBoostMultiplier, 0.1, 10);
}

export function computeEffectiveMissingTenPctForAdrenaline(
  state: SimState,
  rawMissingTenPct: number,
): number {
  const safeRawMissingTenPct = clamp(sanitizeFinite(rawMissingTenPct, 0, 0, 10), 0, 10);
  // When any barrier source (#16/#49/#50/#51/#54/#59) is active, count active barrier toward #03 effective
  // vitality symmetrically for BOTH fire-rate overdrive AND missing-HP heat surcharge (zero baseline drift).
  const cm = state.cardMods;
  const em = state.expansionMods;
  if (
    cm?.hasManualVentBarrier === true ||
    em?.hasWeldDroneBay === true ||
    em?.hasAegisDischarge === true ||
    em?.hasBulwarkSlam === true ||
    em?.hasThermalShieldCapacitor === true ||
    em?.hasSlagPlateConverter === true
  ) {
    const barHp = sanitizeFinite(cm?.ventBarrierHp, 0, 0, 1_000_000_000);
    if (barHp > 0) {
      const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
      const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
      if (safeMaxHp > 0) {
        const effectiveHp = Math.min(safeMaxHp, safeHp + barHp);
        return clamp(((safeMaxHp - effectiveHp) / safeMaxHp) * 10, 0, 10);
      }
    }
  }
  return safeRawMissingTenPct;
}

export function computeSurvivalFireRateMultExpansion(
  state: SimState,
  missingTenPct: number,
): number {
  const effectiveMissingTenPct = computeEffectiveMissingTenPctForAdrenaline(state, missingTenPct);
  const missingHpFireRateMult =
    1 + effectiveMissingTenPct * sanitizeFinite(state.cardMods?.missingHpFireRatePer10Pct, 0, 0, 100);
  const bulkheadFireRateMult = getEmergencyBulkheadFireRateMultExpansion(state);
  return Math.min(SURVIVAL_FIRE_RATE_MULT_CAP, missingHpFireRateMult * bulkheadFireRateMult);
}

export const computeSurvivalFireRateMult = computeSurvivalFireRateMultExpansion;

/**
 * Combines survival (#03/#53) and cryo-inversion (#26) non-tier fire-rate multipliers:
 * positive cryo overdrive (>= 1) shares SURVIVAL_FIRE_RATE_MULT_CAP (2.5x) with #03/#53,
 * while cryo hot-zone penalty (< 1) always applies outside the cap so overheating is never masked.
 */
export function computeCombinedCardFireRateMultExpansion(
  state: SimState,
  missingTenPct: number,
  heatRatioOverride?: number,
): number {
  const survivalMult = computeSurvivalFireRateMultExpansion(state, missingTenPct);
  const cryoMult = getCryoHotFireRateMultExpansion(state, heatRatioOverride);
  const cappedBoost = Math.min(
    SURVIVAL_FIRE_RATE_MULT_CAP,
    survivalMult * Math.max(1, cryoMult),
  );
  return cappedBoost * Math.min(1, cryoMult);
}

export function tryTriggerEmergencyBulkheadExpansion(state: SimState, events: SimEvent[], preserveCooldown = false, isSelfBurn = false): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasEmergencyBulkhead !== true || em.bulkheadUsedThisTide === true || (state.phase !== 'combat' && state.phase !== 'intermission')) return false;
  em.bulkheadUsedThisTide = true;
  em.bulkheadCoolPenaltyActive = true;
  state.hp = Math.min(sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000), 1);
  if (isSelfBurn) {
    em.bulkheadInvulnTicksLeft = 0;
    events.push({ type: 'emergency_bulkhead', tick: state.tick, invulnTicks: 0, remainingHp: state.hp });
    return true;
  }
  const defaultInvulnTicks = Math.max(1, Math.round(BULKHEAD_CFG.invulnDurationSec * TICK_RATE));
  const invulnTicks = Math.max(
    1,
    Math.trunc(sanitizeFinite(em.bulkheadInvulnDurationTicks, defaultInvulnTicks, 1, 60 * TICK_RATE)),
  );
  const appliedInvulnTicks = state.phase === 'combat' ? invulnTicks : 0;
  em.bulkheadInvulnTicksLeft = appliedInvulnTicks;
  const turret = state.turret; const wasOverheated = turret.overheated;
  turret.heat = 0; turret.overheated = false; turret.overheatExtraLockTicks = 0;
  turret.overheatCycleInitialLockSec = 0; turret.overheatCycleLockCutUsedSec = 0; turret.inRedlineZone = false;
  state.cardMods.ventBarrierArmed = false;
  if (wasOverheated) {
    if (!preserveCooldown) turret.fireCooldown = 0;
    turret.fireCooldownTier = clampThrottleTier(turret.throttleTier);
    events.push({ type: 'overheat', tick: state.tick, entered: false });
  }
  events.push({ type: 'emergency_bulkhead', tick: state.tick, invulnTicks: appliedInvulnTicks, remainingHp: state.hp });
  return true;
}

// ---------------------------------------------------------------------------
// Batch 4B-1 Staged Runtime Helpers (#41 硝灰爆燃潮, #48 雷暴压境潮, #54 吸热稳盾槽)
// ---------------------------------------------------------------------------

function resetBatch4B1CombatState(
  state: SimState,
  em: ExpansionCardModifiers,
  isBeginTide: boolean,
): void {
  if (em.hasVolatileAshfall === true && isBeginTide) {
    em.volatileAshfallSpawnCounter = 0;
  }
  if (em.hasStormPylonSurge === true) {
    em.stormPylonCooldownTicks = 0;
  }
  if (em.hasThermalShieldCapacitor === true) {
    em.thermalShieldTimerTicks = 0;
    em.thermalShieldLastFireTick = -1;
    if (isBeginTide) {
      em.thermalShieldRegenUsedInTide = 0;
      em.thermalShieldCancelsUsedInTide = 0;
      const cm = state.cardMods;
      const cap = sanitizeFinite(
        em.thermalShieldCap,
        THERMAL_SHIELD_CFG.shieldCap,
        1,
        1_000_000,
      );
      const tideStart = sanitizeFinite(
        em.thermalShieldTideStart,
        THERMAL_SHIELD_CFG.tideStartShield,
        0,
        1_000_000,
      );
      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), cap);
      const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
      const floorGrant = Math.min(cm.ventBarrierMax, cap, round2(tideStart));
      if (curBar < floorGrant) {
        cm.ventBarrierHp = floorGrant;
      }
    }
  }
}

export function applyVolatileAshfallOnSpawnExpansion(
  state: SimState,
  asher: Asher,
  isOffspringSpawn = false,
): void {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasVolatileAshfall !== true ||
    asher.isBoss ||
    asher.tidebringerId !== undefined ||
    asher.kind === 'ash-mite' ||
    isOffspringSpawn
  ) {
    return;
  }
  const everyNth = Math.max(
    1,
    Math.trunc(em.volatileAshfallEveryNth ?? VOLATILE_ASHFALL_CFG.everyNthSpawn),
  );
  const nextCount = Math.max(0, Math.trunc(em.volatileAshfallSpawnCounter ?? 0)) + 1;
  em.volatileAshfallSpawnCounter = nextCount;
  if (nextCount % everyNth !== 0) {
    return;
  }
  const hpMult = sanitizeFinite(
    em.volatileAshfallHpMult,
    VOLATILE_ASHFALL_CFG.hpMultiplier,
    0.1,
    10,
  );
  const speedMult = sanitizeFinite(
    em.volatileAshfallSpeedMult,
    VOLATILE_ASHFALL_CFG.speedMultiplier,
    0.1,
    10,
  );
  asher.isVolatileAshfall = true;
  const nextMaxHp = Math.max(1, Math.round(asher.maxHp * hpMult));
  asher.maxHp = nextMaxHp;
  asher.hp = nextMaxHp;
  if (asher.speed > 0) {
    const nextSpeed = Math.max(MIN_MOVING_ASHER_SPEED, round4(asher.speed * speedMult));
    asher.speed = nextSpeed;
    asher.vy = nextSpeed;
  }
}

export function getVolatileAshfallNearTurretDamageExpansion(
  state: SimState,
  asher: Asher,
): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasVolatileAshfall !== true || asher.isVolatileAshfall !== true) {
    return 0;
  }
  return sanitizeFinite(
    em.volatileAshfallNearTurretDamage,
    VOLATILE_ASHFALL_CFG.nearBlastTurretDamage,
    0,
    1_000_000,
  );
}

export function getVolatileAshfallBlastRadiusPxExpansion(state: SimState): number {
  const em = state.expansionMods;
  const radiusRoad = sanitizeFinite(
    em?.volatileAshfallBlastRadiusRoadUnits,
    VOLATILE_ASHFALL_CFG.blastRadiusRoadUnits,
    1,
    10_000,
  );
  return round2(radiusRoad * ROAD_TO_WORLD_SCALE);
}

function handleVolatileAshfallOnKill(
  state: SimState,
  deadAsher: Asher,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasVolatileAshfall !== true || deadAsher.isVolatileAshfall !== true) {
    return;
  }
  if (hasId(volatileProcessedIdsScratch, deadAsher.id)) {
    return;
  }
  if (volatileDetonationLoopActive) {
    if (volatileQueueScratch.length < MAX_VOLATILE_DETONATIONS_PER_TRIGGER) {
      volatileQueueScratch.push(deadAsher);
    }
    return;
  }

  volatileDetonationLoopActive = true;
  clearScratchArray(volatileQueueScratch);
  clearScratchArray(volatileProcessedIdsScratch);
  volatileQueueScratch.push(deadAsher);
  try {
    const safeDistPx =
      sanitizeFinite(
        em.volatileAshfallSafeDistRoadUnits,
        VOLATILE_ASHFALL_CFG.safeDistanceRoadUnits,
        0,
        10_000,
      ) * ROAD_TO_WORLD_SCALE;
    const blastRadiusPx = getVolatileAshfallBlastRadiusPxExpansion(state);
    const baseBlastDmg = sanitizeFinite(
      em.volatileAshfallBlastDamage,
      VOLATILE_ASHFALL_CFG.blastDamage,
      0,
      1_000_000,
    );
    const shred = clamp(
      sanitizeFinite(
        em.volatileAshfallBlastArmorShred,
        VOLATILE_ASHFALL_CFG.blastArmorShred,
        0,
        1,
      ),
      0,
      1,
    );
    const nearTurretDmg = sanitizeFinite(
      em.volatileAshfallNearTurretDamage,
      VOLATILE_ASHFALL_CFG.nearBlastTurretDamage,
      0,
      1_000_000,
    );
    const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
    const blastDmgBase = round2(baseBlastDmg * tuningMult);
    const bossDmgCap = round2(baseBlastDmg * VOLATILE_BOSS_DAMAGE_CAP_MULT * tuningMult);
    let bossDmgApplied = 0;

    let qIdx = 0;
    let processedCount = 0;
    while (qIdx < volatileQueueScratch.length && processedCount < MAX_VOLATILE_DETONATIONS_PER_TRIGGER) {
      const current = volatileQueueScratch[qIdx]!;
      qIdx += 1;
      if (hasId(volatileProcessedIdsScratch, current.id)) {
        continue;
      }
      volatileProcessedIdsScratch.push(current.id);
      const hopIndex = processedCount;
      processedCount += 1;
      const hopDecay = Math.max(VOLATILE_CASCADE_MIN_MULT, Math.pow(VOLATILE_CASCADE_HOP_DECAY, hopIndex));
      const blastDmg = round2(blastDmgBase * hopDecay);

      const distFromDefensePx = state.world.defenseLineY - current.y;
      if (distFromDefensePx > safeDistPx + 1e-9) {
        clearScratchArray(volatileTargetsScratch);
        const ashers = state.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const other = ashers[i]!;
          if (other.id === current.id || !isAsherEngageable(other, state.tick)) {
            continue;
          }
          const dx = other.x - current.x;
          const dy = other.y - current.y;
          const reach = blastRadiusPx + other.radius;
          if (dx * dx + dy * dy <= reach * reach + 1e-9) {
            volatileTargetsScratch.push(other);
          }
        }
        if (volatileTargetsScratch.length > 1) {
          volatileTargetsScratch.sort(compareAshersById);
        }
        const eventsStart = events.length;
        let hitCount = 0;
        for (let i = 0; i < volatileTargetsScratch.length; i += 1) {
          const target = volatileTargetsScratch[i]!;
          if (!isAsherEngageable(target, state.tick)) {
            continue;
          }
          let effDmg = blastDmg;
          if (target.isBoss) {
            const remBoss = Math.max(0, round2(bossDmgCap - bossDmgApplied));
            if (!(remBoss > 0)) continue;
            effDmg = Math.min(effDmg, remBoss);
            bossDmgApplied = round2(bossDmgApplied + effDmg);
          }
          const dx = target.x - current.x;
          const dy = target.y - current.y;
          const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
          invokeExpansionApplyDamage(
            callbacks,
            state,
            target,
            effDmg,
            shred,
            target.x,
            target.y,
            angle,
            'volatile_ashfall_blast',
            events,
            2,
          );
          hitCount += 1;
          if (target.hp <= 0) {
            callbacks.markAsherKilled?.();
          }
          callbacks.syncGridAdditions?.();
        }
        clearScratchArray(volatileTargetsScratch);
        events.push({
          type: 'volatile_ashfall_blast',
          tick: state.tick,
          targetId: current.id,
          x: current.x,
          y: current.y,
          radiusPx: blastRadiusPx,
          damage: blastDmg,
          hitCount,
          hitTurret: false,
          eventSpan: events.length - eventsStart,
        });
      } else if (hopIndex === 0 && nearTurretDmg > 0 && state.hp > 0 && state.phase !== 'defeat') {
        const eventsStart = events.length;
        const breachMult = sanitizeFinite(state.cardMods.breachDamageMultiplier, 1, 0, 100);
        const incomingMult = sanitizeFinite(state.cardMods.incomingDamageMultiplier, 1, 0, 100);
        const effectiveBreachMult = breachMult * incomingMult;
        const fallbackReportedDmg =
          effectiveBreachMult === 1
            ? nearTurretDmg
            : round2(nearTurretDmg * effectiveBreachMult);
        const extResult = callbacks.applyExternalTurretDamage?.(state, current, nearTurretDmg, events);
        const blocked =
          extResult !== undefined &&
          (extResult.blockedByAegis === true || extResult.blockedByInvuln === true);
        const reportedDmg =
          extResult !== undefined
            ? sanitizeFinite(extResult.appliedDamage, 0, 0, 1_000_000_000)
            : fallbackReportedDmg;
        if (!blocked && reportedDmg > 0) {
          events.push({
            type: 'volatile_ashfall_blast',
            tick: state.tick,
            targetId: current.id,
            x: current.x,
            y: current.y,
            radiusPx: blastRadiusPx,
            damage: reportedDmg,
            hitCount: 0,
            hitTurret: true,
            eventSpan: events.length - eventsStart,
          });
        }
      }
    }
  } finally {
    clearScratchArray(volatileTargetsScratch);
    clearScratchArray(volatileQueueScratch);
    clearScratchArray(volatileProcessedIdsScratch);
    volatileDetonationLoopActive = false;
  }
}

export function getExpansionExtraSpittersForTide(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasStormPylonSurge !== true) {
    return 0;
  }
  const minTide = Math.max(
    1,
    Math.trunc(em.stormPylonMinExtraTide ?? STORM_PYLON_CFG.minExtraTide),
  );
  if (state.tide < minTide) {
    return 0;
  }
  return Math.max(
    0,
    Math.trunc(em.stormPylonExtraSpittersPerTide ?? STORM_PYLON_CFG.extraSpittersPerTide),
  );
}

export function computeStormPylonSpitterStopRangeExpansion(
  state: SimState,
  baseStopRangePx: number,
  radiusPx = 14,
): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasStormPylonSurge !== true || !(baseStopRangePx > 0)) {
    return baseStopRangePx;
  }
  void radiusPx;
  const bonusPx =
    sanitizeFinite(
      em.stormPylonSpitterRangeBonusRoadUnits,
      STORM_PYLON_CFG.spitterRangeBonusRoadUnits,
      0,
      2_000,
    ) * ROAD_TO_WORLD_SCALE;
  if (!(bonusPx > 0)) {
    return baseStopRangePx;
  }
  const topEngageCap = Math.max(
    baseStopRangePx,
    state.world.defenseLineY - TOP_ENGAGE_Y - 12,
  );
  const turretRange = sanitizeFinite(state.turret.spec.range, 0, 0, 100_000);
  let maxAllowed = topEngageCap;
  if (turretRange > 0) {
    const turretBehindLine = Math.max(
      0,
      sanitizeFinite(state.turret.y - state.world.defenseLineY, 40, 0, 10_000),
    );
    const halfRoad = Math.max(0, (state.world.roadRight - state.world.roadLeft) * 0.5 - Math.max(0, radiusPx));
    const cornerVerticalReach =
      turretRange > halfRoad
        ? Math.sqrt(turretRange * turretRange - halfRoad * halfRoad)
        : 0;
    const turretReachCap = Math.max(0, cornerVerticalReach - turretBehindLine - 12);
    maxAllowed = Math.min(maxAllowed, turretReachCap);
  }
  return round4(Math.max(baseStopRangePx, Math.min(baseStopRangePx + bonusPx, maxAllowed)));
}

function handleStormPylonSurgeOnKill(
  state: SimState,
  deadAsher: Asher,
  damageSource: ExpansionDamageSource | undefined,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  preKillHeat?: number,
): void {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasStormPylonSurge !== true ||
    damageSource === 'storm_pylon_chain' ||
    stormChainLoopActive ||
    deadAsher.isBoss ||
    (em.stormPylonCooldownTicks ?? 0) > 0
  ) {
    return;
  }
  const isSpitter = deadAsher.archetype === 'spitter';
  const isNonMiteBossEscort =
    deadAsher.summonerBossId !== undefined &&
    Number.isFinite(deadAsher.summonerBossId) &&
    deadAsher.summonerBossId > 0 &&
    deadAsher.kind !== 'ash-mite';
  if (!isSpitter && !isNonMiteBossEscort) {
    return;
  }
  em.stormPylonCooldownTicks = STORM_PYLON_COOLDOWN_TICKS;

  const heatVent = sanitizeFinite(
    em.stormPylonHeatVentOnKill,
    STORM_PYLON_CFG.heatVentOnKill,
    0,
    1_000,
  );
  if (heatVent > 0 && !state.turret.overheated) {
    const killVentRefund = sanitizeFinite(state.killHeatRefund, 0, 0, 1_000_000);
    const sharesKillHeatBudget = killVentRefund > 0;
    const maxKillRefundPerSec = sharesKillHeatBudget
      ? sanitizeFinite(state.cardMods.killHeatRefundMaxPerSec, 0, 0, 1_000_000)
      : 0;
    const availKillBudget =
      sharesKillHeatBudget && maxKillRefundPerSec > 0
        ? sanitizeFinite(state.cardMods.killHeatRefundBudget, 0, 0, maxKillRefundPerSec)
        : 0;
    const effectiveHeatVent = sharesKillHeatBudget
      ? availKillBudget > 1e-9
        ? Math.min(heatVent, availKillBudget)
        : 0
      : heatVent;
    const curHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
    const maxHeat = sanitizeFinite(
      state.turret.spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    // [R94-1] Under #07 cold_bore_burst, #48 Storm Pylon kill heat vent cannot pull turret heat
    // into or vent inside the cold-bore band, and deducts only realized vented heat from #02 budget.
    const coldFloorHeat = resolveColdBoreHeatFloor(
      state.cardMods.coldBoreColdThreshold,
      maxHeat,
    );
    const cappedByColdFloor =
      coldFloorHeat > 0
        ? curHeat <= coldFloorHeat
          ? 0
          : Math.min(effectiveHeatVent, Math.max(0, curHeat - coldFloorHeat))
        : effectiveHeatVent;
    const allowedHeatVent =
      cappedByColdFloor > 1e-9 && curHeat > 0
        ? clampExpansionHeatRefund(state, cappedByColdFloor, curHeat, preKillHeat)
        : 0;
    if (allowedHeatVent > 1e-9) {
      const cryoFloor = resolveCryoInversionHeatFloor(state);
      const minFloor = Math.max(coldFloorHeat, cryoFloor);
      const nextHeat =
        minFloor > 0
          ? Math.min(curHeat, Math.max(minFloor, round4(curHeat - allowedHeatVent)))
          : Math.max(0, round4(curHeat - allowedHeatVent));
      const vented = Math.max(0, curHeat - nextHeat);
      if (vented > 0) {
        state.turret.heat = nextHeat;
        if (sharesKillHeatBudget && maxKillRefundPerSec > 0) {
          state.cardMods.killHeatRefundBudget = Math.max(0, availKillBudget - vented);
        }
        const rMin = clamp(sanitizeFinite(state.turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1), 0, 1);
        const rMax = clamp(sanitizeFinite(state.turret.redlineMaxRatio, 0.9, rMin, 1), rMin, 1);
        const suppressRedline =
          em.hasFurnaceOverpressure === true &&
          (state.turret.throttleTier === 3 ||
            (em.furnaceOverpressureArmed === true && (em.furnaceStacks ?? 0) > 0));
        state.turret.inRedlineZone =
          !suppressRedline &&
          isInRedlineZone(state.turret.heat, maxHeat, state.turret.overheated, rMin, rMax);
      }
    }
  }

  const maxHops = Math.max(
    1,
    Math.trunc(em.stormPylonChainMaxHops ?? STORM_PYLON_CFG.chainMaxHops),
  );
  const baseDmg = sanitizeFinite(
    em.stormPylonChainDamage,
    STORM_PYLON_CFG.chainDamage,
    0,
    1_000_000,
  );
  const shred = clamp(
    sanitizeFinite(
      em.stormPylonChainArmorShred,
      STORM_PYLON_CFG.chainArmorShred,
      0,
      1,
    ),
    0,
    1,
  );
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const chainDmg = round2(baseDmg * tuningMult);
  if (!(chainDmg > 0)) {
    return;
  }

  stormChainLoopActive = true;
  clearScratchArray(stormChainVisitedIdsScratch);
  stormChainVisitedIdsScratch.push(deadAsher.id);
  let curX = deadAsher.x;
  let curY = deadAsher.y;
  try {
    for (let hop = 0; hop < maxHops; hop += 1) {
      let best: Asher | null = null;
      let bestDistSq = Number.POSITIVE_INFINITY;
      const ashers = state.ashers;
      for (let i = 0; i < ashers.length; i += 1) {
        const cand = ashers[i]!;
        if (!isAsherEngageable(cand, state.tick) || hasId(stormChainVisitedIdsScratch, cand.id)) {
          continue;
        }
        const dx = cand.x - curX;
        const dy = cand.y - curY;
        const distSq = dx * dx + dy * dy;
        if (
          distSq < bestDistSq ||
          (distSq === bestDistSq && best !== null && cand.id < best.id)
        ) {
          bestDistSq = distSq;
          best = cand;
        }
      }
      if (best === null) {
        break;
      }
      stormChainVisitedIdsScratch.push(best.id);
      const tx = best.x;
      const ty = best.y;
      const dx = tx - curX;
      const dy = ty - curY;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      const hopDmg = round2(chainDmg * Math.pow(STORM_PYLON_HOP_DECAY, hop));
      invokeExpansionApplyDamage(
        callbacks,
        state,
        best,
        hopDmg,
        shred,
        tx,
        ty,
        angle,
        'storm_pylon_chain',
        events,
        2,
      );
      if (best.hp <= 0) {
        callbacks.markAsherKilled?.();
      }
      events.push({
        type: 'arc_chain',
        tick: state.tick,
        fromX: curX,
        fromY: curY,
        toX: tx,
        toY: ty,
        damage: hopDmg,
        viaPylon: false,
        arcSource: 'storm_pylon',
        shredRatio: shred,
      });
      callbacks.syncGridAdditions?.();
      curX = tx;
      curY = ty;
    }
  } finally {
    clearScratchArray(stormChainVisitedIdsScratch);
    stormChainLoopActive = false;
  }
}

function stepThermalShieldCapacitorRecharge(
  state: SimState,
  em: ExpansionCardModifiers,
): void {
  // Require active firing engagement (within last 3.0s = 180 ticks) AND >= 1 engageable asher
  // so players cannot leave 1 slowed crawler alive and idle-farm 30/tide barrier.
  const lastFire = Math.trunc(em.thermalShieldLastFireTick ?? -1);
  if (lastFire < 0 || state.tick - lastFire > 180) {
    return;
  }
  let hasEngageable = false;
  for (let i = 0; i < state.ashers.length; i += 1) {
    if (isAsherEngageable(state.ashers[i]!, state.tick)) {
      hasEngageable = true;
      break;
    }
  }
  if (!hasEngageable) {
    return;
  }
  const maxRegenPerTide = sanitizeFinite(
    em.thermalShieldMaxRegenPerTide ?? THERMAL_SHIELD_CFG.maxBarrierRegenPerTide,
    30,
    0,
    1_000_000,
  );
  const usedRegen = sanitizeFinite(em.thermalShieldRegenUsedInTide, 0, 0, 1_000_000);
  if (usedRegen >= maxRegenPerTide - 1e-9) {
    return;
  }
  const defaultIntervalTicks = Math.max(1, Math.round(THERMAL_SHIELD_CFG.periodicIntervalSec * TICK_RATE));
  const intervalTicks = Math.max(
    1,
    Math.trunc(
      sanitizeFinite(
        em.thermalShieldIntervalTicks,
        defaultIntervalTicks,
        1,
        600 * TICK_RATE,
      ),
    ),
  );
  const safeTimer = Math.trunc(sanitizeFinite(em.thermalShieldTimerTicks, 0, 0, 600 * TICK_RATE));
  const nextTimer = safeTimer + 1;
  if (nextTimer < intervalTicks) {
    em.thermalShieldTimerTicks = nextTimer;
    return;
  }
  em.thermalShieldTimerTicks = 0;
  const grant = sanitizeFinite(
    em.thermalShieldPeriodicGrant,
    THERMAL_SHIELD_CFG.periodicShieldGrant,
    0,
    1_000_000,
  );
  const cap = sanitizeFinite(
    em.thermalShieldCap,
    THERMAL_SHIELD_CFG.shieldCap,
    1,
    1_000_000,
  );
  if (!(grant > 0)) {
    return;
  }
  const cm = state.cardMods;
  cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), cap);
  const cardCap = Math.min(cm.ventBarrierMax, cap);
  const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
  const remainingBudget = Math.max(0, round2(maxRegenPerTide - usedRegen));
  const allowed = Math.min(grant, round2(cardCap - curBar), remainingBudget);
  if (allowed > 0) {
    cm.ventBarrierHp = Math.min(cardCap, round2(curBar + allowed));
    em.thermalShieldRegenUsedInTide = round2(usedRegen + allowed);
  }
}

export function resolveThermalShieldOverheatBuyoutExpansion(state: SimState): {
  readonly active: boolean;
  readonly consumed: number;
  readonly cancelled: boolean;
  readonly cutTicks: number;
  readonly cutSec: number;
  readonly resetHeat: number;
} {
  const out = thermalShieldBuyoutScratch;
  const em = state.expansionMods;
  if (em === undefined || em.hasThermalShieldCapacitor !== true) {
    out.active = false;
    out.consumed = 0;
    out.cancelled = false;
    out.cutTicks = 0;
    out.cutSec = 0;
    out.resetHeat = 0;
    return out;
  }
  const cm = state.cardMods;
  const available = round2(sanitizeFinite(cm.ventBarrierHp, 0, 0, 1_000_000));
  out.active = true;
  if (!(available > 0)) {
    cm.ventBarrierHp = 0;
    out.consumed = 0;
    out.cancelled = false;
    out.cutTicks = 0;
    out.cutSec = 0;
    out.resetHeat = 0;
    return out;
  }
  const threshold = sanitizeFinite(
    em.thermalShieldCancelThreshold,
    THERMAL_SHIELD_CFG.cancelOverheatThreshold,
    0,
    1_000_000,
  );
  const defaultMaxCancels = THERMAL_SHIELD_CFG.maxOverheatCancelsPerTide ?? 2;
  const maxCancels = Math.max(
    0,
    Math.trunc(
      sanitizeFinite(
        em.thermalShieldMaxCancelsPerTide,
        defaultMaxCancels,
        0,
        100,
      ),
    ),
  );
  const cancelsUsed = Math.max(
    0,
    Math.trunc(sanitizeFinite(em.thermalShieldCancelsUsedInTide, 0, 0, 1000)),
  );
  if (available >= threshold - 1e-9 && cancelsUsed < maxCancels) {
    const spent = round2(Math.min(available, threshold));
    cm.ventBarrierHp = round2(Math.max(0, available - spent));
    out.consumed = spent;
    em.thermalShieldCancelsUsedInTide = cancelsUsed + 1;
    const maxHeat = sanitizeFinite(
      state.turret.spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    const resetRatio = clamp(
      sanitizeFinite(
        em.thermalShieldCancelHeatRatio,
        THERMAL_SHIELD_CFG.cancelHeatResetRatio,
        0,
        1,
      ),
      0,
      1,
    );
    out.cancelled = true;
    out.cutTicks = 0;
    out.cutSec = 0;
    out.resetHeat = round4(maxHeat * resetRatio);
    return out;
  }
  const consumed = available;
  cm.ventBarrierHp = 0;
  out.consumed = consumed;
  const secPerShield = sanitizeFinite(
    em.thermalShieldLockCutPerShieldSec,
    THERMAL_SHIELD_CFG.lockReductionSecPerShield,
    0,
    10,
  );
  const cutTicks = Math.max(0, Math.round(consumed * secPerShield * TICK_RATE));
  out.cancelled = false;
  out.cutTicks = cutTicks;
  out.cutSec = round4(cutTicks / TICK_RATE);
  out.resetHeat = 0;
  return out;
}

// ---------------------------------------------------------------------------
// Batch 4B-2 Staged Runtime Helpers (#58 散热导炉桩, #60 磁阻路障桩)
// ---------------------------------------------------------------------------

function resetBatch4B2CombatState(
  state: SimState,
  em: ExpansionCardModifiers,
  isBeginTide: boolean,
  events?: SimEvent[],
): void {
  if (em.hasThermalSinkTower === true) {
    em.thermalSinkCooldownTicks = 0;
  }
  if (em.hasGravityBarricadeRig === true) {
    em.gravityBarricadeLeftRebuildTicks = 0;
    em.gravityBarricadeRightRebuildTicks = 0;
    if (isBeginTide) {
      ensureGravityBarricades(state, events);
    }
  }
}

function tryTriggerThermalSinkTower(
  state: SimState,
  em: ExpansionCardModifiers,
  currentHeat: number,
  maxHeat: number,
  events: SimEvent[],
): boolean {
  if ((em.thermalSinkCooldownTicks ?? 0) > 0 || !(maxHeat > 0)) {
    return false;
  }
  const threshold = clamp(
    sanitizeFinite(
      em.thermalSinkHeatThresholdRatio,
      THERMAL_SINK_CFG.heatThresholdRatio,
      0.1,
      1,
    ),
    0.1,
    1,
  );
  if (currentHeat / maxHeat < threshold - 1e-9) {
    return false;
  }
  const deployDistPx =
    sanitizeFinite(
      em.thermalSinkDeployDistanceRoadUnits,
      THERMAL_SINK_CFG.deployDistanceRoadUnits,
      10,
      5_000,
    ) * ROAD_TO_WORLD_SCALE;
  const turret = state.turret;
  const world = state.world;
  const rawX = turret.x + Math.cos(turret.aimAngle) * deployDistPx;
  const rawY = turret.y + Math.sin(turret.aimAngle) * deployDistPx;
  const minX = world.roadLeft + THERMAL_SINK_EDGE_INSET_PX;
  const maxX = world.roadRight - THERMAL_SINK_EDGE_INSET_PX;
  const tx = minX <= maxX ? clamp(rawX, minX, maxX) : (world.roadLeft + world.roadRight) * 0.5;
  const ty = clamp(rawY, THERMAL_SINK_MIN_Y, THERMAL_SINK_MAX_Y);
  const maxActive = Math.max(
    1,
    Math.min(
      MAX_DEPLOYABLES,
      Math.trunc(em.thermalSinkMaxActiveTowers ?? THERMAL_SINK_CFG.maxActiveTowers),
    ),
  );
  const lifetimeTicks = Math.max(
    1,
    Math.trunc(em.thermalSinkLifetimeTicks ?? Math.round(THERMAL_SINK_CFG.lifetimeSec * TICK_RATE)),
  );
  const deployables = getOrInitDeployables(state);
  let activeTowers = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    if (deployables[i]!.kind === 'thermal_sink_tower') {
      activeTowers += 1;
    }
  }
  while (activeTowers >= maxActive) {
    if (!evictOldestNonPermanentDeployable(deployables, 'thermal_sink_tower')) {
      break;
    }
    activeTowers -= 1;
  }
  while (countHighwayDeployables(deployables) >= MAX_DEPLOYABLES) {
    if (
      !evictOldestNonPermanentDeployable(deployables, 'thermal_sink_tower') &&
      !evictOldestNonPermanentDeployable(deployables, undefined, 'gravity_barricade')
    ) {
      return false;
    }
  }
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  deployables.push({
    id,
    kind: 'thermal_sink_tower',
    x: round2(tx),
    y: round2(ty),
    radius: THERMAL_SINK_RADIUS_PX,
    permanent: false,
    remainingTicks: lifetimeTicks,
    maxTicks: lifetimeTicks,
    actionCooldownTicks: THERMAL_SINK_PULSE_INTERVAL_TICKS,
    relayCooldownTicks: 0,
    hp: 0,
    maxHp: 0,
    createdAtTick: state.tick,
    side: 0,
  });
  em.thermalSinkCooldownTicks = Math.max(
    1,
    Math.trunc(em.thermalSinkCooldownResetTicks ?? Math.round(THERMAL_SINK_CFG.cooldownSec * TICK_RATE)),
  );
  events.push({
    type: 'deployable_spawn',
    tick: state.tick,
    deployableId: id,
    kind: 'thermal_sink_tower',
    x: round2(tx),
    y: round2(ty),
  });
  return true;
}

export function getThermalSinkBonusCoolRateExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasThermalSinkTower !== true ||
    state.phase !== 'combat' ||
    state.turret.overheated
  ) {
    return 0;
  }
  const maxHeat = sanitizeFinite(state.turret.spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
  if (maxHeat > 0) {
    const heatRatio = clamp(sanitizeFinite(state.turret.heat, 0, 0, maxHeat) / maxHeat, 0, 1);
    // [R94-1] Zero #58 Thermal Sink extra cooling inside #07 cold-bore band
    if (isColdBoreActiveAtHeatRatio(state, heatRatio)) {
      return 0;
    }
    // #22 chassis-redline-governor locks passive cooling strictly to base coolRate inside Redline
    if (em.hasRedlineGovernor === true) {
      const redlineMinRatio = clamp(sanitizeFinite(state.turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1), 0, 1);
      const forcedRatio = clamp(sanitizeFinite(em.redlineGovForcedOverheatRatio, 0.9, 0.1, 1), 0.1, 1);
      if (heatRatio >= redlineMinRatio - 1e-9 && heatRatio < forcedRatio - 1e-9) {
        return 0;
      }
    }
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return 0;
  }
  const perTower = sanitizeFinite(
    em.thermalSinkBonusCoolPerSecPerTower,
    THERMAL_SINK_CFG.bonusCoolPerSecPerTower,
    0,
    1_000,
  );
  if (!(perTower > 0)) {
    return 0;
  }
  const maxTowers = Math.max(
    1,
    Math.min(
      MAX_DEPLOYABLES,
      Math.trunc(em.thermalSinkMaxActiveTowers ?? THERMAL_SINK_CFG.maxActiveTowers),
    ),
  );
  let activeCount = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind === 'thermal_sink_tower' &&
      Number.isFinite(d.remainingTicks) &&
      d.remainingTicks > 0 &&
      Number.isFinite(d.x) &&
      Number.isFinite(d.y) &&
      Number.isFinite(d.radius) &&
      d.radius >= 0
    ) {
      activeCount += 1;
    }
  }
  const clampedCount = Math.min(activeCount, maxTowers);
  if (clampedCount <= 0) return 0;
  // Diminishing 2nd tower (+100% first, +50% second) so 2-tower overlap never triggers infinite Tier-1 fire
  return clampedCount === 1 ? perTower : round4(perTower * (1 + 0.5 * (clampedCount - 1)));
}

function pulseThermalSinkTowerAura(
  state: SimState,
  em: ExpansionCardModifiers | undefined,
  tower: DeployableEntity,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): boolean {
  if (
    !Number.isFinite(tower.x) ||
    !Number.isFinite(tower.y) ||
    !Number.isFinite(tower.radius) ||
    tower.radius < 0
  ) {
    return false;
  }
  const auraRadiusPx =
    sanitizeFinite(
      em?.thermalSinkAuraRadiusRoadUnits,
      THERMAL_SINK_CFG.auraRadiusRoadUnits,
      1,
      10_000,
    ) * ROAD_TO_WORLD_SCALE;
  const baseDps = sanitizeFinite(
    em?.thermalSinkAuraDps,
    THERMAL_SINK_CFG.auraDps,
    0,
    1_000_000,
  );
  const shred = clamp(
    sanitizeFinite(
      em?.thermalSinkAuraArmorShred,
      THERMAL_SINK_CFG.auraArmorShred,
      0,
      1,
    ),
    0,
    1,
  );
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const pulseDmg = round2(baseDps * (THERMAL_SINK_PULSE_INTERVAL_TICKS * FIXED_DT) * tuningMult);
  if (!(pulseDmg > 0) || state.ashers.length === 0) {
    return false;
  }
  clearScratchArray(thermalSinkTargetsScratch);
  let anyKilled = false;
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (!isAsherEngageable(a, state.tick)) {
        continue;
      }
      const dx = a.x - tower.x;
      const dy = a.y - tower.y;
      const reach = auraRadiusPx + a.radius;
      if (dx * dx + dy * dy <= reach * reach + 1e-9) {
        thermalSinkTargetsScratch.push(a);
      }
    }
    if (thermalSinkTargetsScratch.length > 1) {
      thermalSinkTargetsScratch.sort(compareAshersById);
    }
    for (let i = 0; i < thermalSinkTargetsScratch.length; i += 1) {
      const target = thermalSinkTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) {
        continue;
      }
      const dx = target.x - tower.x;
      const dy = target.y - tower.y;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      invokeExpansionApplyDamage(
        callbacks,
        state,
        target,
        pulseDmg,
        shred,
        target.x,
        target.y,
        angle,
        'thermal_sink_aura',
        events,
        2,
      );
      if (target.hp <= 0) {
        anyKilled = true;
        callbacks.markAsherKilled?.();
      }
      callbacks.syncGridAdditions?.();
    }
  } finally {
    clearScratchArray(thermalSinkTargetsScratch);
  }
  return anyKilled;
}

export function getExpansionEnemyVitalityMult(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasGravityBarricadeRig !== true) {
    return 1;
  }
  return clamp(
    sanitizeFinite(
      em.gravityBarricadeEnemyVitalityMult,
      GRAVITY_BARRICADE_CFG.enemyVitalityMultiplier,
      0.1,
      10,
    ),
    0.1,
    10,
  );
}

function spawnGravityBarricadeSlot(
  state: SimState,
  side: -1 | 1,
  events?: SimEvent[],
): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasGravityBarricadeRig !== true) {
    return false;
  }
  const deployables = getOrInitDeployables(state);
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.kind === 'gravity_barricade' && d.side === side && d.hp > 0) {
      return true;
    }
  }
  while (countHighwayDeployables(deployables) >= MAX_DEPLOYABLES) {
    if (!evictOldestNonPermanentDeployable(deployables, undefined, 'gravity_barricade')) {
      return false;
    }
  }
  const maxHp = round2(
    sanitizeFinite(
      em.gravityBarricadeMaxHp,
      GRAVITY_BARRICADE_CFG.barricadeHp,
      1,
      1_000_000,
    ),
  );
  const radius = round2(
    sanitizeFinite(
      em.gravityBarricadeRadiusPx,
      GRAVITY_BARRICADE_CFG.barricadeRadiusPx,
      4,
      200,
    ),
  );
  const x = side === -1 ? GRAVITY_BARRICADE_LEFT_X : GRAVITY_BARRICADE_RIGHT_X;
  const y = GRAVITY_BARRICADE_Y;
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  deployables.push({
    id,
    kind: 'gravity_barricade',
    x,
    y,
    radius,
    permanent: false,
    remainingTicks: GRAVITY_BARRICADE_PERSIST_TICKS,
    maxTicks: GRAVITY_BARRICADE_PERSIST_TICKS,
    actionCooldownTicks: 0,
    relayCooldownTicks: 0,
    hp: maxHp,
    maxHp,
    createdAtTick: state.tick,
    side,
  });
  if (events !== undefined) {
    events.push({
      type: 'deployable_spawn',
      tick: state.tick,
      deployableId: id,
      kind: 'gravity_barricade',
      x,
      y,
    });
  }
  return true;
}

export function ensureGravityBarricades(state: SimState, events?: SimEvent[]): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasGravityBarricadeRig !== true) {
    return;
  }
  spawnGravityBarricadeSlot(state, -1, events);
  spawnGravityBarricadeSlot(state, 1, events);
}

function stepGravityBarricadeRebuilds(
  state: SimState,
  em: ExpansionCardModifiers,
  events: SimEvent[],
): void {
  const rawLeft = em.gravityBarricadeLeftRebuildTicks;
  if (rawLeft !== undefined && rawLeft !== 0) {
    const nextLeft = decrementExpansionCooldownCounter(rawLeft, 60 * TICK_RATE);
    if (nextLeft <= 0) {
      em.gravityBarricadeLeftRebuildTicks = spawnGravityBarricadeSlot(state, -1, events) ? 0 : 1;
    } else {
      em.gravityBarricadeLeftRebuildTicks = nextLeft;
    }
  }
  const rawRight = em.gravityBarricadeRightRebuildTicks;
  if (rawRight !== undefined && rawRight !== 0) {
    const nextRight = decrementExpansionCooldownCounter(rawRight, 60 * TICK_RATE);
    if (nextRight <= 0) {
      em.gravityBarricadeRightRebuildTicks = spawnGravityBarricadeSlot(state, 1, events) ? 0 : 1;
    } else {
      em.gravityBarricadeRightRebuildTicks = nextRight;
    }
  }
}

function applyGravityBarricadeFieldSlow(
  state: SimState,
  em: ExpansionCardModifiers | undefined,
  barricade: DeployableEntity,
): void {
  if (
    !Number.isFinite(barricade.x) ||
    !Number.isFinite(barricade.y) ||
    !Number.isFinite(barricade.radius) ||
    barricade.radius < 0
  ) {
    return;
  }
  const slowRadiusPx =
    sanitizeFinite(
      em?.gravityBarricadeSlowRadiusRoadUnits,
      GRAVITY_BARRICADE_CFG.slowRadiusRoadUnits,
      1,
      10_000,
    ) * ROAD_TO_WORLD_SCALE;
  const slowMult = clamp(
    sanitizeFinite(
      em?.gravityBarricadeSlowSpeedMult,
      GRAVITY_BARRICADE_CFG.slowSpeedMultiplier,
      0.05,
      1,
    ),
    0.05,
    1,
  );
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a, state.tick)) {
      continue;
    }
    const dx = a.x - barricade.x;
    const dy = a.y - barricade.y;
    const reach = slowRadiusPx + a.radius;
    if (dx * dx + dy * dy <= reach * reach + 1e-9) {
      const rawPrevBar = a.barricadeSlowTicksLeft;
      const prevTicks =
        typeof rawPrevBar === 'number' && Number.isFinite(rawPrevBar) && rawPrevBar > 0
          ? Math.trunc(rawPrevBar)
          : 0;
      a.barricadeSlowTicksLeft = Math.max(prevTicks, 2);
      a.barricadeSlowSpeedMult =
        prevTicks > 0 && Number.isFinite(a.barricadeSlowSpeedMult)
          ? Math.min(a.barricadeSlowSpeedMult!, slowMult)
          : slowMult;
    }
  }
}

function computeGravityBarricadeChewDamage(
  state: SimState,
  barricade: DeployableEntity,
): number {
  if (
    !Number.isFinite(barricade.x) ||
    !Number.isFinite(barricade.y) ||
    !Number.isFinite(barricade.radius) ||
    barricade.radius < 0
  ) {
    return 0;
  }
  let totalChew = 0;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a, state.tick)) {
      continue;
    }
    if (!a.isBoss && (a.stunTicksLeft ?? 0) > 0) {
      continue;
    }
    if (a.archetype === 'spitter' && (a.rangedAttackIntervalTicks ?? 0) > 0) {
      continue;
    }
    const dx = a.x - barricade.x;
    const dy = a.y - barricade.y;
    const reach = barricade.radius + a.radius + GRAVITY_BARRICADE_CHEW_PAD_PX;
    if (dx * dx + dy * dy <= reach * reach + 1e-9) {
      const contact = sanitizeFinite(a.contactDamage, 0, 0, 1_000_000);
      totalChew += Math.max(8, contact * 0.5);
    }
  }
  return round2(totalChew);
}

function detonateGravityBarricade(
  state: SimState,
  em: ExpansionCardModifiers | undefined,
  barricade: DeployableEntity,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): boolean {
  const slotSide: -1 | 1 = barricade.side === -1 ? -1 : 1;
  let anyKilled = false;
  if (
    Number.isFinite(barricade.x) &&
    Number.isFinite(barricade.y) &&
    Number.isFinite(barricade.radius) &&
    barricade.radius >= 0
  ) {
    const blastRadiusPx =
      sanitizeFinite(
        em?.gravityBarricadeBlastRadiusRoadUnits,
        GRAVITY_BARRICADE_CFG.blastRadiusRoadUnits,
        1,
        10_000,
      ) * ROAD_TO_WORLD_SCALE;
    const baseDmg = sanitizeFinite(
      em?.gravityBarricadeBlastDamage,
      GRAVITY_BARRICADE_CFG.blastDamage,
      0,
      1_000_000,
    );
    const shred = clamp(
      sanitizeFinite(
        em?.gravityBarricadeBlastArmorShred,
        GRAVITY_BARRICADE_CFG.blastArmorShred,
        0,
        1,
      ),
      0,
      1,
    );
    const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
    const blastDmg = round2(baseDmg * tuningMult);
    const eventsStart = events.length;
    const res = applyCircularExpansionBlast(
      state,
      barricade.x,
      barricade.y,
      blastRadiusPx,
      blastDmg,
      shred,
      0,
      'gravity_barricade_blast',
      events,
      callbacks,
    );
    anyKilled = res.anyKilled;
    events.push({
      type: 'gravity_barricade_blast',
      tick: state.tick,
      deployableId: barricade.id,
      side: slotSide,
      x: barricade.x,
      y: barricade.y,
      radiusPx: blastRadiusPx,
      damage: blastDmg,
      hitCount: res.hitCount,
      eventSpan: events.length - eventsStart,
    });
  }
  if (em !== undefined && em.hasGravityBarricadeRig === true) {
    const defaultRebuildTicks = Math.max(1, Math.round(GRAVITY_BARRICADE_CFG.rebuildSec * TICK_RATE));
    const rebuildTicks = Math.max(
      1,
      Math.trunc(
        sanitizeFinite(
          em.gravityBarricadeRebuildTicks,
          defaultRebuildTicks,
          1,
          60 * TICK_RATE,
        ),
      ),
    );
    if (slotSide === -1) {
      em.gravityBarricadeLeftRebuildTicks = rebuildTicks;
    } else {
      em.gravityBarricadeRightRebuildTicks = rebuildTicks;
    }
  }
  return anyKilled;
}

export function stepGravityBarricadePullExpansion(state: SimState): void {
  const em = state.expansionMods;
  const deployables = state.deployables;
  if (
    state.phase !== 'combat' ||
    em === undefined ||
    em.hasGravityBarricadeRig !== true ||
    !Array.isArray(deployables) ||
    deployables.length === 0
  ) {
    return;
  }
  let hasActiveBarricade = false;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind === 'gravity_barricade' &&
      Number.isFinite(d.hp) &&
      d.hp > 0 &&
      Number.isFinite(d.x) &&
      Number.isFinite(d.y) &&
      Number.isFinite(d.radius) &&
      d.radius >= 0
    ) {
      hasActiveBarricade = true;
      break;
    }
  }
  if (!hasActiveBarricade) {
    return;
  }
  const slowRadiusPx =
    sanitizeFinite(
      em.gravityBarricadeSlowRadiusRoadUnits,
      GRAVITY_BARRICADE_CFG.slowRadiusRoadUnits,
      1,
      10_000,
    ) * ROAD_TO_WORLD_SCALE;
  const pullPxPerSec = sanitizeFinite(
    em.gravityBarricadePullSpeedPxPerSec,
    GRAVITY_BARRICADE_CFG.pullSpeedPxPerSec,
    0,
    2_000,
  );
  const maxStep = pullPxPerSec * FIXED_DT;
  if (!(maxStep > 0)) {
    return;
  }
  const { ashers, world } = state;
  const centerX = (world.roadLeft + world.roadRight) * 0.5;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (
      a.isBoss ||
      a.tidebringerId !== undefined ||
      !isAsherEngageable(a, state.tick) ||
      !(a.vy > 0) ||
      (a.stunTicksLeft ?? 0) > 0
    ) {
      continue;
    }
    let inField = false;
    let inChewContact = false;
    let targetPullX = centerX;
    for (let j = 0; j < deployables.length; j += 1) {
      const d = deployables[j]!;
      if (
        d.kind !== 'gravity_barricade' ||
        !Number.isFinite(d.hp) ||
        d.hp <= 0 ||
        !Number.isFinite(d.x) ||
        !Number.isFinite(d.y) ||
        !Number.isFinite(d.radius) ||
        d.radius < 0
      ) {
        continue;
      }
      const dx = a.x - d.x;
      const dy = a.y - d.y;
      const distSq = dx * dx + dy * dy;
      const chewReach = d.radius + a.radius + GRAVITY_BARRICADE_CHEW_PAD_PX;
      if (distSq <= chewReach * chewReach + 1e-9) {
        inChewContact = true;
        break;
      }
      const reach = slowRadiusPx + a.radius;
      if (distSq <= reach * reach + 1e-9) {
        inField = true;
        // Enemies approaching from above on the outer wing — including #34 rail corridors
        // (175±12 <= 160+28=188 and 365±12 >= 380-28=352) — funnel into the wing barricade
        // so they physically chew it down and preserve #34 dual-rail separation (>=60px);
        // enemies inside the center chute (188 < x < 352) or past y > d.y+r funnel straight to centerX.
        const wingChewEdge = d.radius + 10;
        if (
          a.y < d.y + d.radius &&
          ((d.side === -1 && a.x <= d.x + wingChewEdge + 1e-6) ||
            (d.side === 1 && a.x >= d.x - wingChewEdge - 1e-6))
        ) {
          targetPullX = d.x;
        }
      }
    }
    if (inChewContact || !inField) {
      continue;
    }
    const deltaToTarget = targetPullX - a.x;
    if (Math.abs(deltaToTarget) <= 1e-6) {
      continue;
    }
    const effMaxStep = maxStep * (1 - 0.5 * resolveEffectiveKnockbackResist(a));
    if (!(effMaxStep > 0)) {
      continue;
    }
    const stepX =
      Math.abs(deltaToTarget) <= effMaxStep
        ? deltaToTarget
        : deltaToTarget > 0
          ? effMaxStep
          : -effMaxStep;
    const minX = world.roadLeft + a.radius;
    const maxX = world.roadRight - a.radius;
    const nextX = minX > maxX ? centerX : clamp(a.x + stepX, minX, maxX);
    if (nextX !== a.x) {
      a.x = nextX;
      invalidateRailCorridorDrCache();
    }
  }
}

// ---------------------------------------------------------------------------
// Batch 4A Staged Runtime Helpers (#27 灰窑鼓风潮, #34 铁轨双渠令, #40 破盾定向装药,
// #47 跨发弧丝, #51 熔壳铸盾炉)
// ---------------------------------------------------------------------------

function getOrInitFilaments(state: SimState): ElectricFilament[] {
  if (!Array.isArray(state.filaments)) {
    state.filaments = [];
  }
  return state.filaments;
}

function getSafeKilnDraftIntervalTicks(em: ExpansionCardModifiers): number {
  const defaultIntervalTicks = Math.max(1, Math.round(KILN_DRAFT_CFG.intervalSec * TICK_RATE));
  return Math.max(
    1,
    Math.trunc(
      sanitizeFinite(
        em.kilnDraftIntervalTicks,
        defaultIntervalTicks,
        1,
        300 * TICK_RATE,
      ),
    ),
  );
}

function resetBatch4ACombatState(
  state: SimState,
  em: ExpansionCardModifiers,
  isBeginTide: boolean,
): void {
  if (em.hasKilnDraftBellows === true) {
    em.kilnDraftActiveTicks = 0;
    em.kilnDraftCooldownTicks = getSafeKilnDraftIntervalTicks(em);
  }
  if (em.hasTwinBeamFilament === true) {
    em.filamentLastHitX = 0;
    em.filamentLastHitY = 0;
    em.filamentLastHitTick = -999;
    em.filamentLastVolleyId = 0;
    em.filamentLastVolleyPenalized = false;
    clearTwinBeamPendingVolley(em);
    em.filamentPrevHitX = 0;
    em.filamentPrevHitY = 0;
    em.filamentPrevHitTick = -999;
  }
  if (em.hasSlagPlateConverter === true && isBeginTide) {
    em.slagPlateBarrierConvertedInTide = 0;
    syncSlagPlateBarrierCapExpansion(state);
    const retentionCap = getCrossTideBarrierRetentionCap(state);
    state.cardMods.ventBarrierHp = Math.min(
      state.cardMods.ventBarrierMax,
      Math.min(sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, state.cardMods.ventBarrierMax), retentionCap),
    );
  }
}

function isKilnDraftWindActive(em: ExpansionCardModifiers | undefined): boolean {
  if (em === undefined || em.hasKilnDraftBellows !== true) {
    return false;
  }
  const raw = em.kilnDraftActiveTicks;
  return typeof raw === 'number' && Number.isFinite(raw) && Math.trunc(raw) > 0;
}

export function stepKilnDraftBellowsExpansion(
  state: SimState,
  events: SimEvent[],
): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasKilnDraftBellows !== true || state.phase !== 'combat') {
    return;
  }
  const safeInterval = getSafeKilnDraftIntervalTicks(em);
  const rawActive = em.kilnDraftActiveTicks;
  if (rawActive !== undefined && !Number.isFinite(rawActive)) {
    em.kilnDraftActiveTicks = 0;
    if ((em.kilnDraftCooldownTicks ?? 0) <= 0 || !Number.isFinite(em.kilnDraftCooldownTicks ?? 0)) {
      em.kilnDraftCooldownTicks = safeInterval;
    }
    return;
  }
  const activeTicks = rawActive !== undefined && rawActive > 0 ? Math.trunc(rawActive) : 0;
  if (activeTicks > 0) {
    const nextActive = decrementExpansionEffectTimer(rawActive, 120 * TICK_RATE);
    em.kilnDraftActiveTicks = nextActive;
    if (nextActive <= 0) {
      em.kilnDraftCooldownTicks = safeInterval;
      events.push({
        type: 'kiln_draft_wind',
        tick: state.tick,
        active: false,
        durationTicks: 0,
      });
    }
    return;
  }
  if (rawActive !== undefined && rawActive !== 0) {
    em.kilnDraftActiveTicks = 0;
    if (rawActive > 0) {
      if ((em.kilnDraftCooldownTicks ?? 0) <= 0 || !Number.isFinite(em.kilnDraftCooldownTicks ?? 0)) {
        em.kilnDraftCooldownTicks = safeInterval;
      }
      return;
    }
  }
  const rawCd = em.kilnDraftCooldownTicks;
  const cdMaxTicks = Math.max(safeInterval, 60 * TICK_RATE);
  const nextCd =
    rawCd === undefined || Number.isNaN(rawCd)
      ? Math.max(0, safeInterval - 1)
      : decrementExpansionCooldownCounter(rawCd, cdMaxTicks);
  if (nextCd <= 0) {
    const defaultDurTicks = Math.max(1, Math.round(KILN_DRAFT_CFG.durationSec * TICK_RATE));
    const dur = Math.max(
      1,
      Math.trunc(
        sanitizeFinite(
          em.kilnDraftDurationTicks,
          defaultDurTicks,
          1,
          120 * TICK_RATE,
        ),
      ),
    );
    em.kilnDraftCooldownTicks = 0;
    em.kilnDraftActiveTicks = dur;
    events.push({
      type: 'kiln_draft_wind',
      tick: state.tick,
      active: true,
      durationTicks: dur,
    });
  } else {
    em.kilnDraftCooldownTicks = nextCd;
  }
}

export function getKilnDraftForcedHeatPerSecExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (
    !isKilnDraftWindActive(em) ||
    state.phase !== 'combat' ||
    state.turret.overheated
  ) {
    return 0;
  }
  return sanitizeFinite(
    em!.kilnDraftForcedHeatPerSec,
    KILN_DRAFT_CFG.forcedHeatPerSec,
    0,
    200,
  );
}

export function getKilnDraftNonBossSpeedMultExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (
    !isKilnDraftWindActive(em) ||
    state.phase !== 'combat'
  ) {
    return 1;
  }
  return clamp(
    sanitizeFinite(
      em!.kilnDraftEnemySpeedMult,
      KILN_DRAFT_CFG.enemySpeedMultiplier,
      0.5,
      3,
    ),
    0.5,
    3,
  );
}

export function getKilnDraftCritMultBonusExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (
    !isKilnDraftWindActive(em) ||
    state.phase !== 'combat'
  ) {
    return 0;
  }
  return sanitizeFinite(
    em!.kilnDraftCritMultBonus,
    KILN_DRAFT_CFG.critMultiplierBonus,
    0,
    5,
  );
}

function applyKilnDraftBurnOnHit(
  state: SimState,
  em: ExpansionCardModifiers,
  target: Asher,
): void {
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const burnDps = round2(
    sanitizeFinite(em.kilnDraftBurnDps, KILN_DRAFT_CFG.burnDps, 0, 10_000) *
      tuningMult,
  );
  const defaultBurnTicks = Math.max(1, Math.round(KILN_DRAFT_CFG.burnDurationSec * TICK_RATE));
  const burnTicks = Math.max(
    1,
    Math.trunc(
      sanitizeFinite(
        em.kilnDraftBurnDurationTicks,
        defaultBurnTicks,
        1,
        60 * TICK_RATE,
      ),
    ),
  );
  const burnShred = clamp(
    sanitizeFinite(em.kilnDraftBurnArmorShred, KILN_DRAFT_CFG.burnArmorShred, 0, 1),
    0,
    1,
  );
  if (!(burnDps > 0)) {
    return;
  }
  mergeCoupledScorchBurnOnTarget(state, target, burnDps, burnShred, burnTicks);
}

function evaluateEntryBandMinClearance(
  state: SimState,
  candX: number,
  spawnY: number,
  radius: number,
): number {
  let minClearance = Number.POSITIVE_INFINITY;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i]!;
    if (
      other.hp <= 0 ||
      !Number.isFinite(other.x) ||
      !Number.isFinite(other.y) ||
      other.y > spawnY + radius + other.radius + 48
    ) {
      continue;
    }
    const clearance = Math.hypot(candX - other.x, spawnY - other.y) - (radius + other.radius);
    if (clearance < minClearance) {
      minClearance = clearance;
    }
  }
  return minClearance;
}

export function resolveRailCorridorSpawnXExpansion(
  state: SimState,
  rawX: number,
  laneX: number | null,
  rawMinX: number,
  rawMaxX: number,
  centerX: number,
  spawnY: number,
  radius: number,
): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasRailCorridorProtocol !== true) {
    return rawX;
  }
  const leftCenter = clamp(
    sanitizeFinite(em.railCorridorLeftX, RAIL_CORRIDOR_CFG.leftRailX, rawMinX, rawMaxX),
    rawMinX,
    rawMaxX,
  );
  const rightCenter = clamp(
    sanitizeFinite(em.railCorridorRightX, RAIL_CORRIDOR_CFG.rightRailX, rawMinX, rawMaxX),
    rawMinX,
    rawMaxX,
  );
  const jitter = Math.max(
    0,
    sanitizeFinite(em.railCorridorHalfJitterPx, RAIL_CORRIDOR_CFG.halfJitterPx, 0, 200),
  );
  const leftMin = Math.max(rawMinX, leftCenter - jitter);
  const leftMax = Math.min(rawMaxX, leftCenter + jitter);
  const rightMin = Math.max(rawMinX, rightCenter - jitter);
  const rightMax = Math.min(rawMaxX, rightCenter + jitter);

  const hasExplicitLane = laneX !== null && Number.isFinite(laneX);
  const sideRef = hasExplicitLane ? laneX : rawX;
  let useLeft: boolean;
  if (sideRef < centerX - 1e-6) {
    useLeft = true;
  } else if (sideRef > centerX + 1e-6) {
    useLeft = false;
  } else {
    const parity = Math.trunc(em.railCorridorSpawnParity ?? 0) & 1;
    useLeft = parity === 0;
    em.railCorridorSpawnParity = parity ^ 1;
  }

  const leftHalfSpan = Math.max(1, centerX - rawMinX);
  const rightHalfSpan = Math.max(1, rawMaxX - centerX);
  const t = useLeft
    ? clamp((rawX - rawMinX) / leftHalfSpan, 0, 1)
    : clamp((rawX - centerX) / rightHalfSpan, 0, 1);

  const primaryMin = useLeft ? leftMin : rightMin;
  const primaryMax = useLeft ? leftMax : rightMax;
  const primaryX = primaryMin + t * Math.max(0, primaryMax - primaryMin);
  const primaryClear = evaluateEntryBandMinClearance(state, primaryX, spawnY, radius);
  if (hasExplicitLane) {
    if (primaryClear >= 2) {
      return clamp(primaryX, primaryMin, primaryMax);
    }
    let bestExplicitX = primaryX;
    let bestExplicitClear = primaryClear;
    const e0 = primaryMin;
    const e1 = (primaryMin + primaryMax) * 0.5;
    const e2 = primaryMax;
    for (let i = 0; i < 3; i += 1) {
      const cx = i === 0 ? e0 : i === 1 ? e1 : e2;
      const clear = evaluateEntryBandMinClearance(state, cx, spawnY, radius);
      if (clear > bestExplicitClear + 1e-6) {
        bestExplicitClear = clear;
        bestExplicitX = cx;
        if (bestExplicitClear >= 2) {
          break;
        }
      }
    }
    return clamp(bestExplicitX, primaryMin, primaryMax);
  }
  if (primaryClear >= 2) {
    return clamp(primaryX, primaryMin, primaryMax);
  }
  const altMin = useLeft ? rightMin : leftMin;
  const altMax = useLeft ? rightMax : leftMax;
  let bestX = primaryX;
  let bestClear = primaryClear;
  const candidates0 = altMin + t * Math.max(0, altMax - altMin);
  const candidates1 = primaryMin;
  const candidates2 = (primaryMin + primaryMax) * 0.5;
  const candidates3 = primaryMax;
  const candidates4 = altMin;
  const candidates5 = (altMin + altMax) * 0.5;
  const candidates6 = altMax;
  for (let i = 0; i < 7; i += 1) {
    const cx =
      i === 0
        ? candidates0
        : i === 1
          ? candidates1
          : i === 2
            ? candidates2
            : i === 3
              ? candidates3
              : i === 4
                ? candidates4
                : i === 5
                  ? candidates5
                  : candidates6;
    const clear = evaluateEntryBandMinClearance(state, cx, spawnY, radius);
    if (clear > bestClear + 1e-6) {
      bestClear = clear;
      bestX = cx;
      if (bestClear >= 2) {
        break;
      }
    }
  }
  return clamp(bestX, rawMinX, rawMaxX);
}

// Zero-GC O(N log N) monotonic-deque exact sweep for #34 rail-corridor mutual DR (sim + render shared)
let railLeftIdx = new Int32Array(64);
let railRightIdx = new Int32Array(64);
let railDeque = new Int32Array(64);
let railDrSetKeys = new Int32Array(256);
let railDrSetStamps = new Int32Array(256);
let railDrSetStamp = 1;
let railDrScopeState: SimState | null = null;
let railDrCacheValid = false;
let railDrCacheTick = -1;
let railDrCacheLen = -1;
let railDrCacheCenterX = Number.NaN;
let railDrCacheYBand = Number.NaN;

export function beginRailCorridorDrScope(state: SimState): void {
  railDrScopeState = state;
  railDrCacheValid = false;
}

export function endRailCorridorDrScope(): void {
  railDrScopeState = null;
  railDrCacheValid = false;
}

export function invalidateRailCorridorDrCache(): void {
  railDrCacheValid = false;
}

function ensureRailScratch(n: number): void {
  if (n > railLeftIdx.length) {
    let cap = railLeftIdx.length;
    while (cap < n) cap <<= 1;
    railLeftIdx = new Int32Array(cap);
    railRightIdx = new Int32Array(cap);
    railDeque = new Int32Array(cap);
  }
}

function resetRailDrSet(minEntries: number): void {
  const needed = Math.max(256, minEntries * 2 + 16);
  if (needed > railDrSetKeys.length) {
    let cap = railDrSetKeys.length;
    while (cap < needed) cap <<= 1;
    railDrSetKeys = new Int32Array(cap);
    railDrSetStamps = new Int32Array(cap);
    railDrSetStamp = 1;
  } else {
    railDrSetStamp = (railDrSetStamp + 1) | 0;
    if (railDrSetStamp <= 0) {
      railDrSetStamps.fill(0);
      railDrSetStamp = 1;
    }
  }
}

function addRailDrId(id: number): void {
  const mask = railDrSetKeys.length - 1;
  let slot = Math.imul(id, 2654435761) & mask;
  while (railDrSetStamps[slot] === railDrSetStamp) {
    if (railDrSetKeys[slot] === id) return;
    slot = (slot + 1) & mask;
  }
  railDrSetKeys[slot] = id;
  railDrSetStamps[slot] = railDrSetStamp;
}

function hasRailDrId(id: number): boolean {
  const mask = railDrSetKeys.length - 1;
  let slot = Math.imul(id, 2654435761) & mask;
  while (railDrSetStamps[slot] === railDrSetStamp) {
    if (railDrSetKeys[slot] === id) return true;
    slot = (slot + 1) & mask;
  }
  return false;
}

function sortRailIndicesByY(idx: Int32Array, count: number, ashers: readonly Asher[]): void {
  if (count <= 1) return;
  if (count <= 24) {
    for (let i = 1; i < count; i += 1) {
      const key = idx[i]!;
      const ky = ashers[key]!.y;
      let j = i - 1;
      while (j >= 0 && ashers[idx[j]!]!.y > ky) {
        idx[j + 1] = idx[j]!;
        j -= 1;
      }
      idx[j + 1] = key;
    }
    return;
  }
  // In-place zero-GC heapsort: guaranteed O(N log N) worst-case
  for (let start = (count >> 1) - 1; start >= 0; start -= 1) {
    let root = start;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= count) break;
      if (child + 1 < count && ashers[idx[child]!]!.y < ashers[idx[child + 1]!]!.y) child += 1;
      if (ashers[idx[root]!]!.y < ashers[idx[child]!]!.y) {
        const tmp = idx[root]!; idx[root] = idx[child]!; idx[child] = tmp;
        root = child;
      } else break;
    }
  }
  for (let end = count - 1; end > 0; end -= 1) {
    const tmp = idx[0]!; idx[0] = idx[end]!; idx[end] = tmp;
    let root = 0;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= end) break;
      if (child + 1 < end && ashers[idx[child]!]!.y < ashers[idx[child + 1]!]!.y) child += 1;
      if (ashers[idx[root]!]!.y < ashers[idx[child]!]!.y) {
        const t2 = idx[root]!; idx[root] = idx[child]!; idx[child] = t2;
        root = child;
      } else break;
    }
  }
}

function sweepRailCorridorPairs(
  ashers: readonly Asher[],
  tick: number,
  centerX: number,
  yBandPx: number,
  recordAllIds: boolean,
): boolean {
  const n = ashers.length;
  if (n < 2) {
    if (recordAllIds) resetRailDrSet(0);
    return false;
  }
  ensureRailScratch(n);
  let nL = 0;
  let nR = 0;
  for (let i = 0; i < n; i += 1) {
    const a = ashers[i]!;
    if (
      a.isBoss ||
      a.tidebringerId !== undefined ||
      !isAsherEngageable(a, tick) ||
      !Number.isFinite(a.x) ||
      !Number.isFinite(a.y)
    ) {
      continue;
    }
    if (a.x < centerX) {
      railLeftIdx[nL] = i;
      nL += 1;
    } else {
      railRightIdx[nR] = i;
      nR += 1;
    }
  }
  if (recordAllIds) resetRailDrSet(nL + nR);
  if (nL === 0 || nR === 0) return false;
  sortRailIndicesByY(railLeftIdx, nL, ashers);
  sortRailIndicesByY(railRightIdx, nR, ashers);
  const yTol = yBandPx + 1e-9;
  const xMinSep = 60 - 1e-9;

  // Pass 1 (Left ashers vs monotonic decreasing-X band of Right ashers)
  let anyMatch = false;
  let head = 0;
  let tail = 0;
  let rPtr = 0;
  for (let i = 0; i < nL; i += 1) {
    const la = ashers[railLeftIdx[i]!]!;
    const ly = la.y;
    const maxY = ly + yTol;
    const minY = ly - yTol;
    while (rPtr < nR && ashers[railRightIdx[rPtr]!]!.y <= maxY) {
      const rx = ashers[railRightIdx[rPtr]!]!.x;
      while (tail > head && ashers[railRightIdx[railDeque[tail - 1]!]!]!.x <= rx) {
        tail -= 1;
      }
      railDeque[tail] = rPtr;
      tail += 1;
      rPtr += 1;
    }
    while (head < tail && ashers[railRightIdx[railDeque[head]!]!]!.y < minY) {
      head += 1;
    }
    if (head < tail && ashers[railRightIdx[railDeque[head]!]!]!.x - la.x >= xMinSep) {
      if (!recordAllIds) return true;
      anyMatch = true;
      addRailDrId(la.id);
    }
  }
  if (!recordAllIds || !anyMatch) return anyMatch;

  // Pass 2 (Right ashers vs monotonic increasing-X band of Left ashers)
  head = 0;
  tail = 0;
  let lPtr = 0;
  for (let i = 0; i < nR; i += 1) {
    const ra = ashers[railRightIdx[i]!]!;
    const ry = ra.y;
    const maxY = ry + yTol;
    const minY = ry - yTol;
    while (lPtr < nL && ashers[railLeftIdx[lPtr]!]!.y <= maxY) {
      const lx = ashers[railLeftIdx[lPtr]!]!.x;
      while (tail > head && ashers[railLeftIdx[railDeque[tail - 1]!]!]!.x >= lx) {
        tail -= 1;
      }
      railDeque[tail] = lPtr;
      tail += 1;
      lPtr += 1;
    }
    while (head < tail && ashers[railLeftIdx[railDeque[head]!]!]!.y < minY) {
      head += 1;
    }
    if (head < tail && ra.x - ashers[railLeftIdx[railDeque[head]!]!]!.x >= xMinSep) {
      addRailDrId(ra.id);
    }
  }
  return true;
}

export function hasRailCorridorMutualDrActiveExpansion(state: SimState): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasRailCorridorProtocol !== true || state.ashers.length < 2) {
    return false;
  }
  const centerX = (state.world.roadLeft + state.world.roadRight) * 0.5;
  const yBandPx = sanitizeFinite(
    em.railCorridorYBandPx ?? RAIL_CORRIDOR_CFG.mutualYBandRoadUnits * ROAD_TO_WORLD_SCALE,
    RAIL_CORRIDOR_CFG.mutualYBandRoadUnits * ROAD_TO_WORLD_SCALE,
    1,
    10_000,
  );
  return sweepRailCorridorPairs(state.ashers, state.tick, centerX, yBandPx, false);
}

export function computeRailCorridorMutualDrExpansion(
  state: SimState,
  asher: Asher,
): number {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasRailCorridorProtocol !== true ||
    asher.isBoss ||
    asher.tidebringerId !== undefined ||
    state.ashers.length < 2
  ) {
    return 0;
  }
  const dr = clamp(
    sanitizeFinite(em.railCorridorMutualDr, RAIL_CORRIDOR_CFG.mutualDamageReduction, 0, 0.8),
    0,
    0.8,
  );
  if (!(dr > 0)) {
    return 0;
  }
  const yBandPx = sanitizeFinite(
    em.railCorridorYBandPx ?? RAIL_CORRIDOR_CFG.mutualYBandRoadUnits * ROAD_TO_WORLD_SCALE,
    RAIL_CORRIDOR_CFG.mutualYBandRoadUnits * ROAD_TO_WORLD_SCALE,
    1,
    10_000,
  );
  const centerX = (state.world.roadLeft + state.world.roadRight) * 0.5;
  if (railDrScopeState === state && isAsherEngageable(asher, state.tick)) {
    if (
      !railDrCacheValid ||
      railDrCacheTick !== state.tick ||
      railDrCacheLen !== state.ashers.length ||
      railDrCacheCenterX !== centerX ||
      railDrCacheYBand !== yBandPx
    ) {
      sweepRailCorridorPairs(state.ashers, state.tick, centerX, yBandPx, true);
      railDrCacheValid = true;
      railDrCacheTick = state.tick;
      railDrCacheLen = state.ashers.length;
      railDrCacheCenterX = centerX;
      railDrCacheYBand = yBandPx;
    }
    return hasRailDrId(asher.id) ? dr : 0;
  }
  const myLeft = asher.x < centerX;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i]!;
    if (
      other.id === asher.id ||
      other.isBoss ||
      other.tidebringerId !== undefined ||
      !isAsherEngageable(other, state.tick)
    ) {
      continue;
    }
    const otherLeft = other.x < centerX;
    if (
      otherLeft !== myLeft &&
      Math.abs(other.x - asher.x) >= 60 - 1e-9 &&
      Math.abs(other.y - asher.y) <= yBandPx + 1e-9
    ) {
      return dr;
    }
  }
  return 0;
}

export function getShatterBreachShieldEfficiencyMultExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasShatterBreachCharge !== true) {
    return 1;
  }
  return clamp(
    sanitizeFinite(
      em.shatterBreachShieldEfficiencyMult,
      SHATTER_BREACH_CFG.shieldDamageEfficiencyMultiplier,
      0.1,
      2,
    ),
    0.1,
    2,
  );
}

export function onAsherShieldBrokenExpansion(
  state: SimState,
  brokenAsher: Asher,
  _shrapnelDepth: number,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  damageSource?: ExpansionDamageSource,
): void {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasShatterBreachCharge !== true ||
    state.phase !== 'combat' ||
    shatterBreachLoopActive ||
    damageSource === 'shatter_breach_cone'
  ) {
    return;
  }
  const maxShield = sanitizeFinite(brokenAsher.maxShield, 0, 0, 1_000_000);
  if (!(maxShield > 0)) {
    return;
  }
  const ratio = sanitizeFinite(
    em.shatterBreachShieldDamageRatio,
    SHATTER_BREACH_CFG.shieldDamageRatio,
    0,
    5,
  );
  const cap = sanitizeFinite(
    em.shatterBreachMaxDamageCap,
    SHATTER_BREACH_CFG.maxDamageCap,
    1,
    1_000_000,
  );
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const coneDmg = round2(Math.min(cap, maxShield * ratio) * tuningMult);
  if (!(coneDmg > 0)) {
    return;
  }
  const lengthPx =
    sanitizeFinite(
      em.shatterBreachConeLengthRoadUnits,
      SHATTER_BREACH_CFG.coneLengthRoadUnits,
      10,
      10_000,
    ) * ROAD_TO_WORLD_SCALE;
  const halfAngleDeg = clamp(
    sanitizeFinite(
      em.shatterBreachConeHalfAngleDeg,
      SHATTER_BREACH_CFG.coneHalfAngleDeg,
      5,
      90,
    ),
    5,
    90,
  );
  const halfAngleRad = (halfAngleDeg * Math.PI) / 180;
  const cosHalf = Math.cos(halfAngleRad);
  const shred = clamp(
    sanitizeFinite(
      em.shatterBreachArmorShred,
      SHATTER_BREACH_CFG.armorShred,
      0,
      1,
    ),
    0,
    1,
  );
  const kbPx =
    sanitizeFinite(
      em.shatterBreachKnockbackRoadUnits,
      SHATTER_BREACH_CFG.knockbackRoadUnits,
      0,
      10_000,
    ) *
    ROAD_TO_WORLD_SCALE *
    sanitizeFinite(state.cardMods.snareKnockbackMult, 1, 0, 100) *
    getGlobalKnockbackMultExpansion(state);

  const originX = brokenAsher.x;
  const originY = brokenAsher.y;
  const awayDx = originX - state.turret.x;
  const awayDy = originY - state.turret.y;
  const awayLen = Math.hypot(awayDx, awayDy);
  const coneUx = awayLen > 1e-6 ? awayDx / awayLen : 0;
  const coneUy = awayLen > 1e-6 ? awayDy / awayLen : -1;
  const dirAngle = Math.atan2(coneUy, coneUx);

  shatterBreachLoopActive = true;
  clearScratchArray(shatterBreachTargetsScratch);
  clearScratchArray(shatterBreachSurvivedScratch);
  let anyKilled = false;
  let hitCount = 0;
  const eventsStart = events.length;
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.id === brokenAsher.id || !isAsherEngageable(a, state.tick)) {
        continue;
      }
      const dx = a.x - originX;
      const dy = a.y - originY;
      const dist = Math.hypot(dx, dy);
      if (dist > lengthPx + a.radius + 1e-9) {
        continue;
      }
      if (dist > a.radius + 1e-9 && dx * coneUx + dy * coneUy < dist * cosHalf - 1e-9) {
        continue;
      }
      shatterBreachTargetsScratch.push(a);
    }
    if (shatterBreachTargetsScratch.length > 1) {
      shatterBreachTargetsScratch.sort(compareAshersById);
    }
    for (let i = 0; i < shatterBreachTargetsScratch.length; i += 1) {
      const target = shatterBreachTargetsScratch[i]!;
      if (!isAsherEngageable(target, state.tick)) {
        continue;
      }
      invokeExpansionApplyDamage(
        callbacks,
        state,
        target,
        coneDmg,
        shred,
        target.x,
        target.y,
        dirAngle,
        'shatter_breach_cone',
        events,
        2,
      );
      hitCount += 1;
      if (target.hp <= 0) {
        anyKilled = true;
        callbacks.markAsherKilled?.();
      } else if (kbPx > 0) {
        shatterBreachSurvivedScratch.push(target);
      }
      callbacks.syncGridAdditions?.();
    }
    if (kbPx > 0 && shatterBreachSurvivedScratch.length > 0) {
      callbacks.applyImmediateKnockback?.(state, shatterBreachSurvivedScratch, kbPx);
      callbacks.syncGridAdditions?.();
    }
  } finally {
    clearScratchArray(shatterBreachTargetsScratch);
    clearScratchArray(shatterBreachSurvivedScratch);
    shatterBreachLoopActive = false;
  }

  events.push({
    type: 'shatter_breach_cone',
    tick: state.tick,
    targetId: brokenAsher.id,
    x: originX,
    y: originY,
    dirAngle,
    lengthPx,
    halfAngleRad,
    damage: coneDmg,
    hitCount,
    eventSpan: events.length - eventsStart,
  });

  if (anyKilled) {
    expansionSideKillSeq += 1;
    pruneDeadPainShackles(state);
  }
}

const TWIN_BEAM_PENDING_STRIDE = 5; // flat stride-5: [volleyId, x, y, tick, anchorRank]
const MAX_TWIN_BEAM_PENDING_VOLLEYS = 16;
const MAX_TWIN_BEAM_PENDING_LEN = MAX_TWIN_BEAM_PENDING_VOLLEYS * TWIN_BEAM_PENDING_STRIDE;
const TWIN_BEAM_TIER_STRIDE = 100_000;
const MAX_TWIN_BEAM_ANCHOR_RANK = 1_000_000;

function normalizeTwinBeamPendingVolleys(pending: number[]): void {
  const rawLen = pending.length;
  if (rawLen === 0) {
    return;
  }
  const alignedLen = rawLen - (rawLen % TWIN_BEAM_PENDING_STRIDE);
  let writeIdx = 0;
  let prevId = 0;
  let needsSortOrDedup = false;

  for (let i = 0; i < alignedLen; i += TWIN_BEAM_PENDING_STRIDE) {
    const rawId = pending[i]!;
    const x = pending[i + 1]!;
    const y = pending[i + 2]!;
    const rawTick = pending[i + 3]!;
    const rawRank = pending[i + 4]!;
    if (
      !Number.isFinite(rawId) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(rawTick)
    ) {
      continue;
    }
    const id = Math.trunc(rawId);
    const tick = Math.trunc(rawTick);
    if (id <= 0 || tick < 0) {
      continue;
    }
    const rank = sanitizeFinite(
      rawRank,
      MAX_TWIN_BEAM_ANCHOR_RANK,
      0,
      MAX_TWIN_BEAM_ANCHOR_RANK,
    );
    if (id <= prevId) {
      needsSortOrDedup = true;
    }
    prevId = id;
    if (
      writeIdx !== i ||
      id !== rawId ||
      tick !== rawTick ||
      rank !== rawRank
    ) {
      pending[writeIdx] = id;
      pending[writeIdx + 1] = x;
      pending[writeIdx + 2] = y;
      pending[writeIdx + 3] = tick;
      pending[writeIdx + 4] = rank;
    }
    writeIdx += TWIN_BEAM_PENDING_STRIDE;
  }

  if (writeIdx !== rawLen) {
    pending.length = writeIdx;
  }

  if (!needsSortOrDedup || writeIdx <= TWIN_BEAM_PENDING_STRIDE) {
    return;
  }

  // In-place stable insertion sort by volleyId ascending (zero-GC, bounded K <= 16)
  for (let i = TWIN_BEAM_PENDING_STRIDE; i < writeIdx; i += TWIN_BEAM_PENDING_STRIDE) {
    const tId = pending[i]!;
    const tX = pending[i + 1]!;
    const tY = pending[i + 2]!;
    const tTick = pending[i + 3]!;
    const tRank = pending[i + 4]!;
    let j = i - TWIN_BEAM_PENDING_STRIDE;
    while (j >= 0 && pending[j]! > tId) {
      pending[j + TWIN_BEAM_PENDING_STRIDE] = pending[j]!;
      pending[j + TWIN_BEAM_PENDING_STRIDE + 1] = pending[j + 1]!;
      pending[j + TWIN_BEAM_PENDING_STRIDE + 2] = pending[j + 2]!;
      pending[j + TWIN_BEAM_PENDING_STRIDE + 3] = pending[j + 3]!;
      pending[j + TWIN_BEAM_PENDING_STRIDE + 4] = pending[j + 4]!;
      j -= TWIN_BEAM_PENDING_STRIDE;
    }
    const dst = j + TWIN_BEAM_PENDING_STRIDE;
    if (dst !== i) {
      pending[dst] = tId;
      pending[dst + 1] = tX;
      pending[dst + 2] = tY;
      pending[dst + 3] = tTick;
      pending[dst + 4] = tRank;
    }
  }

  // In-place deduplication by volleyId, retaining the strictly lowest anchorRank
  let dedupEnd = TWIN_BEAM_PENDING_STRIDE;
  for (let i = TWIN_BEAM_PENDING_STRIDE; i < writeIdx; i += TWIN_BEAM_PENDING_STRIDE) {
    const id = pending[i]!;
    const lastKeptIdx = dedupEnd - TWIN_BEAM_PENDING_STRIDE;
    if (id === pending[lastKeptIdx]!) {
      if (pending[i + 4]! < pending[lastKeptIdx + 4]! - 1e-6) {
        pending[lastKeptIdx + 1] = pending[i + 1]!;
        pending[lastKeptIdx + 2] = pending[i + 2]!;
        pending[lastKeptIdx + 3] = pending[i + 3]!;
        pending[lastKeptIdx + 4] = pending[i + 4]!;
      }
      continue;
    }
    if (dedupEnd !== i) {
      pending[dedupEnd] = id;
      pending[dedupEnd + 1] = pending[i + 1]!;
      pending[dedupEnd + 2] = pending[i + 2]!;
      pending[dedupEnd + 3] = pending[i + 3]!;
      pending[dedupEnd + 4] = pending[i + 4]!;
    }
    dedupEnd += TWIN_BEAM_PENDING_STRIDE;
  }
  if (dedupEnd !== writeIdx) {
    pending.length = dedupEnd;
  }
}

export function computeTwinBeamSameSpotDamageMultExpansion(
  state: SimState,
  hitX: number,
  hitY: number,
  volleyId: number,
  isRicochetShot: boolean,
  _isReturningBladeReturn = false,
): number {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasTwinBeamFilament !== true ||
    isRicochetShot ||
    !Number.isFinite(hitX) ||
    !Number.isFinite(hitY)
  ) {
    return 1;
  }
  const sameSpotMult = clamp(
    sanitizeFinite(
      em.filamentSameSpotDamageMult,
      TWIN_BEAM_CFG.sameSpotDamageMultiplier,
      0.1,
      2,
    ),
    0.1,
    2,
  );
  const passKey = Number.isFinite(volleyId) && volleyId > 0 ? Math.trunc(volleyId) : 0;
  const rawLastVolleyId = em.filamentLastVolleyId;
  const lastVolleyId =
    rawLastVolleyId !== undefined && Number.isFinite(rawLastVolleyId) && rawLastVolleyId > 0
      ? Math.trunc(rawLastVolleyId)
      : 0;
  const rawLastTick = em.filamentLastHitTick;
  const lastTick =
    rawLastTick !== undefined && Number.isFinite(rawLastTick)
      ? Math.trunc(rawLastTick)
      : Number.NaN;
  // Out-of-order older volley (e.g. tidereel V1 return arriving after V2 outbound, or delayed far hit):
  // NEVER penalize an older volley against a newer committed volley's anchor!
  if (passKey > 0 && lastVolleyId > 0 && passKey < lastVolleyId) {
    return 1;
  }

  let refX = Number.NaN;
  let refY = Number.NaN;
  let refTick = Number.NaN;

  // Evaluate against the highest valid pending entry with volleyId < passKey
  // (strictly < passKey so V_k's center pellet skips V_k's own pending outer entry and compares to V_{k-1}).
  // If V_k itself already holds a finalized rank <= 2 anchor in pending (blocked behind an older volley),
  // reuse that locked anchor rather than recomputing against a pierced target's coordinates.
  const pending = em.filamentPendingVolleys;
  let pendingRefIdx = -1;
  let pendingSelfFinalIdx = -1;
  let bestEntryId = lastVolleyId;
  if (Array.isArray(pending) && pending.length > 0) {
    normalizeTwinBeamPendingVolleys(pending);
    for (let i = 0; i + TWIN_BEAM_PENDING_STRIDE <= pending.length; i += TWIN_BEAM_PENDING_STRIDE) {
      const entryId = pending[i]!;
      const entryX = pending[i + 1]!;
      const entryY = pending[i + 2]!;
      const entryTick = pending[i + 3]!;
      if (
        !Number.isFinite(entryId) ||
        entryId <= 0 ||
        !Number.isFinite(entryTick) ||
        entryTick < 0 ||
        !Number.isFinite(entryX) ||
        !Number.isFinite(entryY)
      ) {
        continue;
      }
      const intEntryId = Math.trunc(entryId);
      if (passKey > 0) {
        if (intEntryId < passKey && intEntryId > bestEntryId) {
          bestEntryId = intEntryId;
          pendingRefIdx = i;
        } else if (intEntryId === passKey) {
          const entryRank = pending[i + 4]!;
          if (Number.isFinite(entryRank) && entryRank >= 0 && entryRank <= 2) {
            pendingSelfFinalIdx = i;
          }
        }
      } else if (intEntryId > bestEntryId) {
        bestEntryId = intEntryId;
        pendingRefIdx = i;
      }
    }
  }

  let checkX = hitX;
  let checkY = hitY;
  let checkTick = state.tick;
  if (pendingRefIdx >= 0) {
    refX = pending![pendingRefIdx + 1]!;
    refY = pending![pendingRefIdx + 2]!;
    refTick = Math.trunc(pending![pendingRefIdx + 3]!);
    if (pendingSelfFinalIdx >= 0) {
      checkX = pending![pendingSelfFinalIdx + 1]!;
      checkY = pending![pendingSelfFinalIdx + 2]!;
      checkTick = Math.trunc(pending![pendingSelfFinalIdx + 3]!);
    }
  } else if (
    (passKey !== 0 && passKey === lastVolleyId) ||
    (passKey === 0 && Number.isFinite(lastTick) && lastTick === state.tick)
  ) {
    return em.filamentLastVolleyPenalized === true ? sameSpotMult : 1;
  } else {
    refX = em.filamentLastHitX ?? Number.NaN;
    refY = em.filamentLastHitY ?? Number.NaN;
    refTick = lastTick;
    if (pendingSelfFinalIdx >= 0) {
      checkX = pending![pendingSelfFinalIdx + 1]!;
      checkY = pending![pendingSelfFinalIdx + 2]!;
      checkTick = Math.trunc(pending![pendingSelfFinalIdx + 3]!);
    }
  }
  if (
    !Number.isFinite(refTick) ||
    refTick < 0 ||
    !Number.isFinite(refX) ||
    !Number.isFinite(refY) ||
    !Number.isFinite(checkTick) ||
    !Number.isFinite(checkX) ||
    !Number.isFinite(checkY)
  ) {
    return 1;
  }
  const defaultWinTicks = Math.max(1, Math.round(TWIN_BEAM_CFG.windowSec * TICK_RATE));
  const windowTicks = Math.max(
    1,
    Math.trunc(
      sanitizeFinite(
        em.filamentWindowTicks,
        defaultWinTicks,
        1,
        60 * TICK_RATE,
      ),
    ),
  );
  if (Math.abs(checkTick - refTick) > windowTicks) {
    return 1;
  }
  const minDistPx =
    sanitizeFinite(
      em.filamentMinDistRoadUnits,
      TWIN_BEAM_CFG.minDistanceRoadUnits,
      1,
      5_000,
    ) * ROAD_TO_WORLD_SCALE;
  const dx = checkX - refX;
  const dy = checkY - refY;
  return dx * dx + dy * dy < minDistPx * minDistPx - 1e-9 ? sameSpotMult : 1;
}

function clearTwinBeamPendingVolley(em: ExpansionCardModifiers): void {
  if (em.filamentPendingVolleys !== undefined) {
    em.filamentPendingVolleys.length = 0;
  }
}

function computeProjectileTier(
  proj: Projectile | undefined,
): number {
  let tier = 0;
  if (proj?.hasWallBounced === true || (proj?.bouncedCount ?? 0) > 0) {
    tier += 1;
  }
  if (
    proj?.delivery === 'returning_blade' &&
    (proj.bladePhase === 'hover' ||
      proj.bladePhase === 'return' ||
      proj.pierceLeft < 0)
  ) {
    tier += 2;
  }
  return tier;
}

function computeTargetAngleAnchorRank(
  state: SimState,
  proj: Projectile | undefined,
  hitX: number,
  hitY: number,
  volleyAimAngle: number,
): number {
  const originX = sanitizeFinite(state.turret.x, TURRET_X, -100_000, 100_000);
  const originY = sanitizeFinite(state.turret.y, TURRET_Y, -100_000, 100_000);
  const resolvedAimAngle = Number.isFinite(volleyAimAngle)
    ? volleyAimAngle
    : sanitizeFinite(state.turret.aimAngle, -Math.PI / 2, -Math.PI * 2, Math.PI * 2);
  const dx = hitX - originX;
  const dy = hitY - originY;
  const len = Math.hypot(dx, dy);
  let absTargetAngle = 0;
  let signedCross = 0;
  if (Number.isFinite(len) && len > 1e-6) {
    const aimCos = Math.cos(resolvedAimAngle);
    const aimSin = Math.sin(resolvedAimAngle);
    const invLen = 1 / len;
    const ux = dx * invLen;
    const uy = dy * invLen;
    const dot = clamp(ux * aimCos + uy * aimSin, -1, 1);
    signedCross = aimCos * uy - aimSin * ux;
    absTargetAngle = Math.atan2(Math.abs(signedCross), dot);
  }
  // Jitter-free quantized target-center angular deviation from volleyAimAngle
  // (0 = dead-center within 1e-4 rad, 2k = left of aim ray, 2k+1 = right of aim ray).
  const baseRank =
    absTargetAngle <= 1e-4
      ? 0
      : 2 * Math.round(absTargetAngle * 10_000) + (signedCross > 1e-6 ? 1 : 0);
  const tier = computeProjectileTier(proj);
  return tier * TWIN_BEAM_TIER_STRIDE + baseRank;
}

function hasBetterInFlightVolleyPellet(
  state: SimState,
  volleyId: number,
  currentRank: number,
  excludeProjectile: Projectile | undefined,
  excludeProjWillContinuePierce = false,
): boolean {
  if (volleyId <= 0 || !Number.isFinite(currentRank) || currentRank <= 2) {
    return false;
  }
  const safeRank = Math.max(0, Math.trunc(currentRank));
  const currentTier = Math.floor(safeRank / TWIN_BEAM_TIER_STRIDE);
  const currentBaseRank = safeRank % TWIN_BEAM_TIER_STRIDE;
  const excludeProjId = excludeProjectile?.id;
  const projectiles = state.projectiles;
  for (let i = 0; i < projectiles.length; i += 1) {
    const q = projectiles[i]!;
    if (
      q.consumed === true ||
      q.volleyId !== volleyId ||
      q.isRicochetShot === true ||
      q.bouncedCount > 0 ||
      q.isDeployableShot === true ||
      (q.delivery === 'returning_blade' &&
        q.bladePhase === 'return' &&
        q.pierceLeft < 0)
    ) {
      continue;
    }
    const isExcludedSelf =
      q === excludeProjectile ||
      (excludeProjId !== undefined && q.id === excludeProjId);
    if (
      isExcludedSelf &&
      !((q.pierceLeft > 0 || excludeProjWillContinuePierce) && currentBaseRank > 2)
    ) {
      continue;
    }
    const qTier = computeProjectileTier(q);
    if (qTier < currentTier || (qTier === currentTier && currentBaseRank > 2)) {
      return true;
    }
  }
  return false;
}

function commitTwinBeamFilamentHit(
  state: SimState,
  em: ExpansionCardModifiers,
  hitX: number,
  hitY: number,
  passKey: number,
  hitTick: number,
  events: SimEvent[],
): void {
  if (!Number.isFinite(hitX) || !Number.isFinite(hitY)) {
    return;
  }
  const rawLastVolleyId = em.filamentLastVolleyId;
  const lastVolleyId =
    rawLastVolleyId !== undefined && Number.isFinite(rawLastVolleyId) && rawLastVolleyId > 0
      ? Math.trunc(rawLastVolleyId)
      : 0;
  const rawLastTick = em.filamentLastHitTick;
  const lastTick =
    rawLastTick !== undefined && Number.isFinite(rawLastTick)
      ? Math.trunc(rawLastTick)
      : -999;
  // Monotonic volley deduplication: ignore same volley AND out-of-order older volleys so tidereel
  // return ping-pong or delayed hits never spawn duplicate filaments or rewind filamentLastVolleyId!
  if (passKey !== 0 && lastVolleyId > 0 && passKey <= lastVolleyId) {
    return;
  }
  if (passKey === 0 && lastTick === hitTick) {
    return;
  }
  const defaultWinTicks = Math.max(1, Math.round(TWIN_BEAM_CFG.windowSec * TICK_RATE));
  const windowTicks = Math.max(
    1,
    Math.trunc(
      sanitizeFinite(
        em.filamentWindowTicks,
        defaultWinTicks,
        1,
        60 * TICK_RATE,
      ),
    ),
  );
  const minDistPx =
    sanitizeFinite(
      em.filamentMinDistRoadUnits,
      TWIN_BEAM_CFG.minDistanceRoadUnits,
      1,
      5_000,
    ) * ROAD_TO_WORLD_SCALE;
  const maxDistPx =
    sanitizeFinite(
      em.filamentMaxDistRoadUnits,
      TWIN_BEAM_CFG.maxDistanceRoadUnits,
      1,
      10_000,
    ) * ROAD_TO_WORLD_SCALE;

  const rawRefX = em.filamentLastHitX;
  const rawRefY = em.filamentLastHitY;
  const hasFiniteRef =
    rawRefX !== undefined &&
    rawRefY !== undefined &&
    Number.isFinite(rawRefX) &&
    Number.isFinite(rawRefY);
  const refX = hasFiniteRef ? rawRefX : 0;
  const refY = hasFiniteRef ? rawRefY : 0;
  const refTick = lastTick;

  let penalized = false;
  if (
    hasFiniteRef &&
    refTick >= 0 &&
    Number.isFinite(hitX) &&
    Number.isFinite(hitY) &&
    Math.abs(hitTick - refTick) <= windowTicks
  ) {
    const dx = hitX - refX;
    const dy = hitY - refY;
    const distSq = dx * dx + dy * dy;
    if (distSq < minDistPx * minDistPx - 1e-9) {
      penalized = true;
    } else if (distSq <= maxDistPx * maxDistPx + 1e-9) {
      const filaments = getOrInitFilaments(state);
      const maxActive = Math.max(
        1,
        Math.trunc(
          sanitizeFinite(em.filamentMaxActive, TWIN_BEAM_CFG.maxActive, 1, 12),
        ),
      );
      while (filaments.length >= maxActive) {
        let oldestIdx = 0;
        let oldestId = filaments[0]!.id;
        for (let i = 1; i < filaments.length; i += 1) {
          if (filaments[i]!.id < oldestId) {
            oldestId = filaments[i]!.id;
            oldestIdx = i;
          }
        }
        filaments.splice(oldestIdx, 1);
      }
      const defaultDurTicks = Math.max(1, Math.round(TWIN_BEAM_CFG.durationSec * TICK_RATE));
      const durationTicks = Math.max(
        1,
        Math.trunc(
          sanitizeFinite(
            em.filamentDurationTicks,
            defaultDurTicks,
            1,
            120 * TICK_RATE,
          ),
        ),
      );
      const id = state.nextEntityId;
      state.nextEntityId += 1;
      const x1 = round2(refX);
      const y1 = round2(refY);
      const x2 = round2(hitX);
      const y2 = round2(hitY);
      filaments.push({
        id,
        x1,
        y1,
        x2,
        y2,
        remainingTicks: durationTicks,
        maxTicks: durationTicks,
        pulseCooldownTicks: 1,
        createdAtTick: state.tick,
      });
      events.push({
        type: 'filament_spawn',
        tick: state.tick,
        filamentId: id,
        x1,
        y1,
        x2,
        y2,
        durationTicks,
      });
    }
  }

  em.filamentPrevHitX = refX;
  em.filamentPrevHitY = refY;
  em.filamentPrevHitTick = refTick;
  em.filamentLastHitX = round2(sanitizeFinite(hitX, 0, -100_000, 100_000));
  em.filamentLastHitY = round2(sanitizeFinite(hitY, 0, -100_000, 100_000));
  em.filamentLastHitTick = Math.trunc(sanitizeFinite(hitTick, state.tick, -100_000, 1_000_000_000));
  if (passKey > 0) {
    em.filamentLastVolleyId = passKey;
  }
  em.filamentLastVolleyPenalized = penalized;
}

function upsertTwinBeamPendingVolley(
  em: ExpansionCardModifiers,
  volleyId: number,
  x: number,
  y: number,
  tick: number,
  anchorRank: number,
): void {
  if (!Number.isFinite(volleyId) || Math.trunc(volleyId) <= 0) {
    return;
  }
  const safeId = Math.trunc(volleyId);
  let pending = em.filamentPendingVolleys;
  if (!Array.isArray(pending)) {
    pending = [];
    em.filamentPendingVolleys = pending;
  } else if (pending.length > 0) {
    normalizeTwinBeamPendingVolleys(pending);
  }
  const rx = round2(sanitizeFinite(x, 0, -100_000, 100_000));
  const ry = round2(sanitizeFinite(y, 0, -100_000, 100_000));
  const rTick = Math.max(0, Math.trunc(sanitizeFinite(tick, 0, 0, 1_000_000_000)));
  const rRank = sanitizeFinite(
    anchorRank,
    MAX_TWIN_BEAM_ANCHOR_RANK,
    0,
    MAX_TWIN_BEAM_ANCHOR_RANK,
  );
  const alignedEnd = pending.length;
  let insertIdx = alignedEnd;
  for (let i = 0; i < alignedEnd; i += TWIN_BEAM_PENDING_STRIDE) {
    const entryId = pending[i]!;
    if (entryId === safeId) {
      const existingRank = sanitizeFinite(
        pending[i + 4],
        MAX_TWIN_BEAM_ANCHOR_RANK,
        0,
        MAX_TWIN_BEAM_ANCHOR_RANK,
      );
      if (rRank < existingRank - 1e-6) {
        pending[i + 1] = rx;
        pending[i + 2] = ry;
        pending[i + 3] = rTick;
        pending[i + 4] = rRank;
      }
      return;
    }
    if (entryId > safeId) {
      insertIdx = i;
      break;
    }
  }
  if (insertIdx === alignedEnd) {
    pending.push(safeId, rx, ry, rTick, rRank);
  } else {
    pending.length = alignedEnd + TWIN_BEAM_PENDING_STRIDE;
    for (let j = alignedEnd - 1; j >= insertIdx; j -= 1) {
      pending[j + TWIN_BEAM_PENDING_STRIDE] = pending[j]!;
    }
    pending[insertIdx] = safeId;
    pending[insertIdx + 1] = rx;
    pending[insertIdx + 2] = ry;
    pending[insertIdx + 3] = rTick;
    pending[insertIdx + 4] = rRank;
  }
}

function forceFlushOldestTwinBeamPendingVolley(
  state: SimState,
  em: ExpansionCardModifiers,
  events: SimEvent[],
): void {
  const pending = em.filamentPendingVolleys;
  if (!Array.isArray(pending) || pending.length === 0) {
    return;
  }
  normalizeTwinBeamPendingVolleys(pending);
  if (pending.length < TWIN_BEAM_PENDING_STRIDE) {
    pending.length = 0;
    return;
  }
  const headVolleyId = Math.trunc(sanitizeFinite(pending[0], 0, 0, 1_000_000_000));
  const headX = sanitizeFinite(pending[1], 0, -100_000, 100_000);
  const headY = sanitizeFinite(pending[2], 0, -100_000, 100_000);
  const headTick = Math.trunc(sanitizeFinite(pending[3], state.tick, 0, 1_000_000_000));
  const nextLen = pending.length - TWIN_BEAM_PENDING_STRIDE;
  for (let i = 0; i < nextLen; i += 1) {
    pending[i] = pending[i + TWIN_BEAM_PENDING_STRIDE]!;
  }
  pending.length = nextLen;
  if (state.phase !== 'combat') {
    pending.length = 0;
    return;
  }
  if (headVolleyId <= 0) {
    return;
  }
  commitTwinBeamFilamentHit(state, em, headX, headY, headVolleyId, headTick, events);
}

function drainReadyTwinBeamPendingVolleys(
  state: SimState,
  em: ExpansionCardModifiers,
  events: SimEvent[],
  excludeProjectile: Projectile | undefined,
  excludeProjWillContinuePierce = false,
): void {
  const pending = em.filamentPendingVolleys;
  if (!Array.isArray(pending) || pending.length === 0) {
    return;
  }
  if (state.phase !== 'combat') {
    pending.length = 0;
    return;
  }
  normalizeTwinBeamPendingVolleys(pending);
  const alignedEnd = pending.length;
  if (alignedEnd < TWIN_BEAM_PENDING_STRIDE) {
    pending.length = 0;
    return;
  }
  const rawLastId = em.filamentLastVolleyId;
  let committedLastId =
    rawLastId !== undefined && Number.isFinite(rawLastId) && rawLastId > 0
      ? Math.trunc(rawLastId)
      : 0;
  let drainedEnd = 0;
  while (drainedEnd < alignedEnd) {
    const headVolleyId = Math.trunc(sanitizeFinite(pending[drainedEnd], 0, 0, 1_000_000_000));
    if (headVolleyId <= 0 || headVolleyId <= committedLastId) {
      drainedEnd += TWIN_BEAM_PENDING_STRIDE;
      continue;
    }
    const headRank = sanitizeFinite(
      pending[drainedEnd + 4],
      0,
      0,
      MAX_TWIN_BEAM_ANCHOR_RANK,
    );
    if (
      hasBetterInFlightVolleyPellet(
        state,
        headVolleyId,
        headRank,
        excludeProjectile,
        excludeProjWillContinuePierce,
      )
    ) {
      break;
    }
    const headX = sanitizeFinite(pending[drainedEnd + 1], 0, -100_000, 100_000);
    const headY = sanitizeFinite(pending[drainedEnd + 2], 0, -100_000, 100_000);
    const headTick = Math.trunc(
      sanitizeFinite(pending[drainedEnd + 3], state.tick, 0, 1_000_000_000),
    );
    commitTwinBeamFilamentHit(state, em, headX, headY, headVolleyId, headTick, events);
    committedLastId = headVolleyId;
    drainedEnd += TWIN_BEAM_PENDING_STRIDE;
  }
  if (drainedEnd > 0) {
    const remaining = alignedEnd - drainedEnd;
    for (let i = 0; i < remaining; i += 1) {
      pending[i] = pending[drainedEnd + i]!;
    }
    pending.length = remaining;
  }
  while (pending.length > MAX_TWIN_BEAM_PENDING_LEN) {
    forceFlushOldestTwinBeamPendingVolley(state, em, events);
  }
}

export function flushTwinBeamPendingVolleyIfReadyExpansion(
  state: SimState,
  events: SimEvent[],
): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasTwinBeamFilament !== true) {
    return;
  }
  const pending = em.filamentPendingVolleys;
  if (!Array.isArray(pending) || pending.length === 0) {
    return;
  }
  if (state.phase !== 'combat') {
    clearTwinBeamPendingVolley(em);
    return;
  }
  drainReadyTwinBeamPendingVolleys(state, em, events, undefined);
}

export function recordTwinBeamFilamentHitExpansion(
  state: SimState,
  hitX: number,
  hitY: number,
  volleyId: number,
  events: SimEvent[],
  sourceProjectile?: Projectile,
): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasTwinBeamFilament !== true || state.phase !== 'combat') {
    return;
  }
  handleTwinBeamFilamentHit(state, em, hitX, hitY, volleyId, events, sourceProjectile);
}

function handleTwinBeamFilamentHit(
  state: SimState,
  em: ExpansionCardModifiers,
  hitX: number,
  hitY: number,
  volleyId: number,
  events: SimEvent[],
  sourceProjectile?: Projectile,
  sourceProjWillContinuePierce = false,
): void {
  if (!Number.isFinite(hitX) || !Number.isFinite(hitY)) {
    return;
  }
  const passKey = Number.isFinite(volleyId) && volleyId > 0 ? Math.trunc(volleyId) : 0;
  const rawLastVolleyId = em.filamentLastVolleyId;
  const lastVolleyId =
    rawLastVolleyId !== undefined && Number.isFinite(rawLastVolleyId) && rawLastVolleyId > 0
      ? Math.trunc(rawLastVolleyId)
      : 0;
  if (passKey > 0 && lastVolleyId > 0 && passKey <= lastVolleyId) {
    return;
  }

  const pending = em.filamentPendingVolleys;
  if (Array.isArray(pending) && pending.length > 0) {
    normalizeTwinBeamPendingVolleys(pending);
  }

  if (passKey === 0) {
    if (Array.isArray(pending) && pending.length > 0) {
      while (pending.length >= TWIN_BEAM_PENDING_STRIDE) {
        forceFlushOldestTwinBeamPendingVolley(state, em, events);
      }
      pending.length = 0;
    }
    commitTwinBeamFilamentHit(state, em, hitX, hitY, 0, state.tick, events);
    return;
  }

  const volleyAimAngle = sourceProjectile?.volleyAimAngle;
  const isMultiPellet = volleyAimAngle !== undefined && Number.isFinite(volleyAimAngle);

  const anchorRank = isMultiPellet
    ? computeTargetAngleAnchorRank(
        state,
        sourceProjectile,
        hitX,
        hitY,
        volleyAimAngle,
      )
    : 0;

  const hasPending = Array.isArray(pending) && pending.length >= TWIN_BEAM_PENDING_STRIDE;

  if (!hasPending) {
    if (
      isMultiPellet &&
      hasBetterInFlightVolleyPellet(
        state,
        passKey,
        anchorRank,
        sourceProjectile,
        sourceProjWillContinuePierce,
      )
    ) {
      upsertTwinBeamPendingVolley(em, passKey, hitX, hitY, state.tick, anchorRank);
      return;
    }
    commitTwinBeamFilamentHit(state, em, hitX, hitY, passKey, state.tick, events);
    return;
  }

  // Queue is non-empty: keep V_k pending without force-flushing when V_{k+1} arrives;
  // enforce MAX_TWIN_BEAM_PENDING_LEN unconditionally to bound even hostilely mutated queues.
  let alreadyQueued = false;
  for (let i = 0; i + TWIN_BEAM_PENDING_STRIDE <= pending.length; i += TWIN_BEAM_PENDING_STRIDE) {
    if (pending[i] === passKey) {
      alreadyQueued = true;
      break;
    }
  }
  const maxLenBeforeUpsert = alreadyQueued
    ? MAX_TWIN_BEAM_PENDING_LEN
    : MAX_TWIN_BEAM_PENDING_LEN - TWIN_BEAM_PENDING_STRIDE;
  if (pending.length > maxLenBeforeUpsert) {
    drainReadyTwinBeamPendingVolleys(
      state,
      em,
      events,
      sourceProjectile,
      sourceProjWillContinuePierce,
    );
    while (pending.length > maxLenBeforeUpsert) {
      forceFlushOldestTwinBeamPendingVolley(state, em, events);
    }
    const postRawLastId = em.filamentLastVolleyId;
    const postCapLastId =
      postRawLastId !== undefined && Number.isFinite(postRawLastId) && postRawLastId > 0
        ? Math.trunc(postRawLastId)
        : 0;
    if (postCapLastId > 0 && passKey <= postCapLastId) {
      return;
    }
  }

  upsertTwinBeamPendingVolley(em, passKey, hitX, hitY, state.tick, anchorRank);
  drainReadyTwinBeamPendingVolleys(
    state,
    em,
    events,
    sourceProjectile,
    sourceProjWillContinuePierce,
  );
  while (pending.length > MAX_TWIN_BEAM_PENDING_LEN) {
    forceFlushOldestTwinBeamPendingVolley(state, em, events);
  }
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (!(lenSq > 1e-12)) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / lenSq, 0, 1);
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function stepFilamentsExpansion(
  state: SimState,
  em: ExpansionCardModifiers,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): void {
  const filaments = state.filaments;
  if (!Array.isArray(filaments) || filaments.length === 0) {
    return;
  }
  const defaultPulseTicks = Math.max(1, Math.round(TWIN_BEAM_CFG.pulseIntervalSec * TICK_RATE));
  const pulseInterval = Math.max(
    1,
    Math.trunc(
      sanitizeFinite(
        em.filamentPulseIntervalTicks,
        defaultPulseTicks,
        1,
        10 * TICK_RATE,
      ),
    ),
  );
  const tuningMult = 1 + Math.max(0, sanitizeFinite(state.cardMods.tuningDamageBonus, 0, 0, 100));
  const pulseDmg = round2(
    sanitizeFinite(em.filamentPulseDamage, TWIN_BEAM_CFG.pulseDamage, 0, 1_000_000) *
      tuningMult,
  );
  const shred = clamp(
    sanitizeFinite(em.filamentArmorShred, TWIN_BEAM_CFG.armorShred, 0, 1),
    0,
    1,
  );
  const slowMult = clamp(
    sanitizeFinite(em.filamentSlowSpeedMult, TWIN_BEAM_CFG.slowSpeedMultiplier, 0.1, 1),
    0.1,
    1,
  );
  const slowDurTicks = pulseInterval + 5;
  const sideKillsBeforeFilaments = expansionSideKillSeq;
  let anyKilled = false;
  let write = 0;

  for (let i = 0; i < filaments.length; i += 1) {
    const f = filaments[i]!;
    if (f.createdAtTick === state.tick) {
      filaments[write] = f;
      write += 1;
      continue;
    }
    const nextRem = decrementExpansionEffectTimer(f.remainingTicks, 120 * TICK_RATE);
    f.remainingTicks = nextRem;
    if (nextRem <= 0) {
      continue;
    }
    const nextCd = decrementExpansionCooldownCounter(f.pulseCooldownTicks, 60 * TICK_RATE);
    if (nextCd <= 0) {
      f.pulseCooldownTicks = pulseInterval;
      clearScratchArray(filamentTargetsScratch);
      try {
        const ashers = state.ashers;
        let filamentSorted = true;
        let prevFilamentId = Number.NEGATIVE_INFINITY;
        for (let j = 0; j < ashers.length; j += 1) {
          const a = ashers[j]!;
          if (!isAsherEngageable(a, state.tick)) {
            continue;
          }
          const reach = a.radius + FILAMENT_HALF_WIDTH_PX;
          if (pointToSegmentDistSq(a.x, a.y, f.x1, f.y1, f.x2, f.y2) <= reach * reach + 1e-9) {
            if (a.id < prevFilamentId) filamentSorted = false;
            prevFilamentId = a.id;
            filamentTargetsScratch.push(a);
          }
        }
        if (filamentTargetsScratch.length > 1 && !filamentSorted) {
          filamentTargetsScratch.sort(compareAshersById);
        }
        const segAngle = Math.atan2(f.y2 - f.y1, f.x2 - f.x1);
        for (let j = 0; j < filamentTargetsScratch.length; j += 1) {
          const target = filamentTargetsScratch[j]!;
          if (!isAsherEngageable(target, state.tick)) {
            continue;
          }
          const rawPrevFil = target.filamentSlowTicksLeft;
          const prevFilamentTicks =
            typeof rawPrevFil === 'number' && Number.isFinite(rawPrevFil) && rawPrevFil > 0
              ? Math.trunc(rawPrevFil)
              : 0;
          target.filamentSlowTicksLeft = Math.max(prevFilamentTicks, slowDurTicks);
          target.filamentSlowSpeedMult =
            prevFilamentTicks > 0 && Number.isFinite(target.filamentSlowSpeedMult)
              ? Math.min(target.filamentSlowSpeedMult!, slowMult)
              : slowMult;
          const lastHit = target.filamentLastHitTick;
          if (lastHit !== undefined && lastHit >= 0 && state.tick - lastHit < pulseInterval) {
            continue;
          }
          target.filamentLastHitTick = state.tick;
          if (pulseDmg > 0) {
            invokeExpansionApplyDamage(
              callbacks,
              state,
              target,
              pulseDmg,
              shred,
              target.x,
              target.y,
              segAngle,
              'electric_filament',
              events,
              2,
            );
            if (target.hp <= 0) {
              anyKilled = true;
              callbacks.markAsherKilled?.();
            }
            callbacks.syncGridAdditions?.();
          }
        }
      } finally {
        clearScratchArray(filamentTargetsScratch);
      }
    } else {
      f.pulseCooldownTicks = nextCd;
    }
    filaments[write] = f;
    write += 1;
  }
  filaments.length = write;

  if (anyKilled || expansionSideKillSeq !== sideKillsBeforeFilaments) {
    compactDeadAshersInPlace(state);
    pruneDeadPainShackles(state);
  }
}

/**
 * #51 熔壳铸盾炉: synchronizes `cardMods.ventBarrierMax` (and clamps `ventBarrierHp`) with live
 * `state.maxHp` so pick-order between #51 and maxHp-modifying cards/tunings (#13, #50, hull_plating)
 * is strictly commutative and HUD barrier cap never drifts from live slagCap. Zero-GC.
 */
export function syncSlagPlateBarrierCapExpansion(state: SimState): void {
  const em = state.expansionMods;
  if (em === undefined || em.hasSlagPlateConverter !== true) {
    return;
  }
  const cm = state.cardMods;
  const capRatio = clamp(
    sanitizeFinite(
      em.slagPlateBarrierCapRatio,
      SLAG_PLATE_CFG.barrierCapMaxHpRatio,
      0.1,
      2,
    ),
    0.1,
    2,
  );
  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
  const slagCap = Math.max(1, Math.round(safeMaxHp * capRatio));

  let otherCap = 0;
  if (cm.hasManualVentBarrier) {
    const purgeEffect = CARD_BY_ID['survival-emergency-purge-shield']?.ruleHook.effects.find(
      (e) => e.kind === 'manual_vent_barrier',
    );
    const purgeMax =
      purgeEffect && purgeEffect.kind === 'manual_vent_barrier'
        ? sanitizeFinite(purgeEffect.maxBarrier, 36, 0, 1_000_000)
        : 36;
    otherCap = Math.max(otherCap, purgeMax);
  }
  if (em.hasAegisDischarge === true) {
    otherCap = Math.max(otherCap, sanitizeFinite(em.aegisMinMaxBarrier, 36, 1, 1_000_000));
  }
  if (em.hasBulwarkSlam === true) {
    otherCap = Math.max(otherCap, sanitizeFinite(em.bulwarkMinMaxBarrier, 36, 1, 1_000_000));
  }
  if (em.hasWeldDroneBay === true) {
    otherCap = Math.max(otherCap, sanitizeFinite(em.weldBarrierCap, WELD_CFG.barrierCap, 1, 1_000_000));
  }
  if (em.hasThermalShieldCapacitor === true) {
    otherCap = Math.max(
      otherCap,
      sanitizeFinite(em.thermalShieldCap, THERMAL_SHIELD_CFG.shieldCap, 1, 1_000_000),
    );
  }

  const nextMax = Math.max(slagCap, otherCap);
  cm.ventBarrierMax = nextMax;
  const rawBar = cm.ventBarrierHp;
  if (!Number.isFinite(rawBar) || rawBar < 0) {
    cm.ventBarrierHp = 0;
  } else if (rawBar > nextMax) {
    cm.ventBarrierHp = nextMax;
  }
}

/**
 * #51 熔壳铸盾炉: intercepts non-tuning hull heals and converts them at 1.8x into cross-tide
 * barrier (up to 75% maxHp cap and 48 barrier/tide budget).
 * Returns -1 when #51 is NOT owned (caller runs normal hull heal), or >= 0 (raw heal consumed)
 * when #51 IS owned (caller MUST NOT apply hull heal). Zero-GC.
 */
export function convertHullHealToBarrierExpansion(
  state: SimState,
  rawHealAmount: number,
): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasSlagPlateConverter !== true) {
    return -1;
  }
  syncSlagPlateBarrierCapExpansion(state);
  const safeRaw = sanitizeFinite(rawHealAmount, 0, 0, 1_000_000);
  if (!(safeRaw > 0) || state.hp <= 0) {
    return 0;
  }
  const convMult = sanitizeFinite(
    em.slagPlateConversionMult,
    SLAG_PLATE_CFG.conversionMultiplier,
    0.1,
    10,
  );
  const capRatio = clamp(
    sanitizeFinite(
      em.slagPlateBarrierCapRatio,
      SLAG_PLATE_CFG.barrierCapMaxHpRatio,
      0.1,
      2,
    ),
    0.1,
    2,
  );
  const maxPerTide = sanitizeFinite(
    em.slagPlateMaxBarrierPerTide,
    SLAG_PLATE_CFG.maxBarrierPerTide,
    0,
    1_000_000,
  );
  const usedInTide = sanitizeFinite(em.slagPlateBarrierConvertedInTide, 0, 0, 1_000_000);
  const remBudget = Math.max(0, round2(maxPerTide - usedInTide));
  if (!(remBudget > 0)) {
    return 0;
  }
  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
  const slagCap = Math.max(1, Math.round(safeMaxHp * capRatio));
  const cm = state.cardMods;
  const effectiveCap = Math.min(cm.ventBarrierMax, slagCap);
  const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
  const room = Math.max(0, round2(effectiveCap - curBar));
  if (!(room > 0)) {
    return 0;
  }
  const desiredBarrier = round2(safeRaw * convMult);
  const actualBarrier = Math.min(desiredBarrier, room, remBudget);
  if (!(actualBarrier > 0)) {
    return 0;
  }
  cm.ventBarrierHp = Math.min(cm.ventBarrierMax, round2(curBar + actualBarrier));
  em.slagPlateBarrierConvertedInTide = round2(usedInTide + actualBarrier);
  return Math.min(safeRaw, round2(actualBarrier / convMult));
}

export function getSlagPlateTuningHealMultExpansion(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined || em.hasSlagPlateConverter !== true) {
    return 1;
  }
  return clamp(
    sanitizeFinite(
      em.slagPlateTuningHealMult,
      SLAG_PLATE_CFG.tuningHealMultiplier,
      0,
      2,
    ),
    0,
    2,
  );
}
