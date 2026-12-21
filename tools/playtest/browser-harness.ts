import { ASHLING_ELITE_AFFIX_BY_ID } from '../../src/data/ashlingsExpansion.ts';
import { UPGRADE_CARDS } from '../../src/data/cards.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_CARD_BY_ID,
  BATCH3A_EXPANSION_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH3B_EXPANSION_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  EXPANSION_CARD_BY_ID,
  getAnyKnownCardDef,
} from '../../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../../src/data/tidebringers.ts';
import { FIELD_TUNINGS } from '../../src/data/tunings.ts';
import { TURRET_BY_ID } from '../../src/data/turrets.ts';
import type { TurretId } from '../../src/data/types.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
} from '../../src/sim/constants.ts';
import { MAX_JOINT_CARD_SHIELD_DAMAGE_MULT } from '../../src/sim/engine.ts';
import {
  buildCardConflictMap,
  buildCardExcludedTurretsMap,
  createBotPolicyRuntime,
  type BotCardConstants,
} from './bot-policy.ts';
import type { SeededMetaStoragePayload } from './meta-seed.ts';
import type { BotPolicyName, PlaytestMode } from './types.ts';

declare module './types.ts' {
  interface HarnessResultPayload {
    readonly observedReducedMotion?: boolean | null;
  }
}

/**
 * [R34-1A] Reads live SSOT card & field-tuning constants from `src/data/`
 * so browser-harness injection and regression tests never drift across balance updates.
 */
export function readLiveBotCardConstants(): Required<BotCardConstants> {
  const adr = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')?.ruleHook.effects.find(
    (e) => e.kind === 'missing_hp_overdrive',
  );
  const cap = ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-charge-capacitor')?.ruleHook.effects.find(
    (e) => e.kind === 'charge_release_cadence',
  );
  const glass = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')?.ruleHook.effects.find(
    (e) => e.kind === 'mutual_fragility_pact',
  );
  const sniper = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')?.ruleHook.effects.find(
    (e) => e.kind === 'long_range_acceleration',
  );
  const gravityTether = UPGRADE_CARDS.find((c) => c.id === 'ballistics-gravity-tether')?.ruleHook.effects.find(
    (e) => e.kind === 'impact_snare_anchor',
  );
  const armorSalvage = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')?.ruleHook.effects.find(
    (e) => e.kind === 'armor_break_salvage_surge',
  );
  const narrowChoke = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')?.ruleHook.effects.find(
    (e) => e.kind === 'corridor_chokepoint_compression',
  );
  const quench = EXPANSION_CARD_BY_ID['chassis-quench-discharge']?.ruleHook.effects.find(
    (e) => e.kind === 'quench_discharge_cone',
  );
  const fuelAir = EXPANSION_CARD_BY_ID['ballistics-scorch-fuel-air']?.ruleHook.effects.find(
    (e) => e.kind === 'scorch_fuel_air_blast',
  );
  const feedServo = FIELD_TUNINGS.find((t) => t.id === 'tuning-feed-servo')?.effect;
  const killVent = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')?.ruleHook.effects.find(
    (e) => e.kind === 'kill_heat_vent',
  );
  const coolingFins = FIELD_TUNINGS.find((t) => t.id === 'tuning-cooling-fins')?.effect;
  const trifurcate = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')?.ruleHook.effects.find(
    (e) => e.kind === 'split_projectile',
  );
  const slagMine = EXPANSION_CARD_BY_ID['ballistics-slag-mine-stake']?.ruleHook.effects.find(
    (e) => e.kind === 'slag_mine_stake_deploy',
  );
  const vacuumSlip = EXPANSION_CARD_BY_ID['ballistics-vacuum-slipstream']?.ruleHook.effects.find(
    (e) => e.kind === 'vacuum_slipstream_lane',
  );
  const coldBore = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')?.ruleHook.effects.find(
    (e) => e.kind === 'cold_bore_burst',
  );
  const aegis = EXPANSION_CARD_BY_ID['survival-aegis-discharge']?.ruleHook.effects.find(
    (e) => e.kind === 'aegis_shield_discharge',
  );
  const bulwarkSlam = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']?.ruleHook.effects.find(
    (e) => e.kind === 'kinetic_bulwark_slam',
  );
  const cryo = BATCH3A_CARD_BY_ID['chassis-cryo-inversion-core']?.ruleHook.effects.find(
    (e) => e.kind === 'cryo_inversion_redline',
  );
  const weldDrone = BATCH3A_CARD_BY_ID['survival-weld-drone-bay']?.ruleHook.effects.find(
    (e) => e.kind === 'weld_drone_bay',
  );
  const slagBleed = BATCH3B_CARD_BY_ID['chassis-slag-bleed-cooler']?.ruleHook.effects.find(
    (e) => e.kind === 'slag_bleed_heat_band',
  );
  const chokeBore = BATCH3B_CARD_BY_ID['chassis-choke-bore-sabot']?.ruleHook.effects.find(
    (e) => e.kind === 'choke_bore_sabot',
  );
  const terminalExec = BATCH3A_CARD_BY_ID['ballistics-terminal-execution']?.ruleHook.effects.find(
    (e) => e.kind === 'terminal_pierce_execution',
  );
  const bulkhead = BATCH3B_CARD_BY_ID['survival-emergency-bulkhead']?.ruleHook.effects.find(
    (e) => e.kind === 'emergency_bulkhead_last_stand',
  );
  const kilnDraft = getAnyKnownCardDef('tide-kiln-draft-bellows')?.ruleHook.effects.find(
    (e) => e.kind === 'kiln_draft_bellows_tide',
  );
  const thermalShield = getAnyKnownCardDef(
    'survival-thermal-shield-capacitor',
  )?.ruleHook.effects.find((e) => e.kind === 'thermal_shield_capacitor');
  const slagPlate = getAnyKnownCardDef('survival-slag-plate-converter')?.ruleHook.effects.find(
    (e) => e.kind === 'slag_plate_converter',
  );
  const thermalSink = getAnyKnownCardDef('chassis-thermal-sink-tower')?.ruleHook.effects.find(
    (e) => e.kind === 'thermal_sink_tower_deploy',
  );
  const shoulderAutocannon = EXPANSION_CARD_BY_ID[
    'chassis-shoulder-autocannon'
  ]?.ruleHook.effects.find((e) => e.kind === 'shoulder_autocannon_pair');
  const twinBeamFilament = getAnyKnownCardDef(
    'chassis-twin-beam-filament',
  )?.ruleHook.effects.find((e) => e.kind === 'twin_beam_filament');
  const railCorridor = getAnyKnownCardDef(
    'tide-rail-corridor-protocol',
  )?.ruleHook.effects.find((e) => e.kind === 'rail_corridor_protocol_tide');
  const shatterBreach = getAnyKnownCardDef(
    'ballistics-shatter-breach-charge',
  )?.ruleHook.effects.find((e) => e.kind === 'shatter_breach_charge');
  const volatileAshfall = getAnyKnownCardDef('tide-volatile-ashfall')?.ruleHook.effects.find(
    (e) => e.kind === 'volatile_ashfall_tide',
  );
  const stormPylon = getAnyKnownCardDef('tide-storm-pylon-surge')?.ruleHook.effects.find(
    (e) => e.kind === 'storm_pylon_surge_tide',
  );
  const casingBypass = EXPANSION_CARD_BY_ID['ballistics-casing-bypass']?.ruleHook.effects.find(
    (e) => e.kind === 'casing_bypass_core',
  );
  const casingBypassRaw:
    | { readonly kind: 'casing_bypass_core'; readonly heatPerShotMultiplier?: number }
    | undefined = casingBypass?.kind === 'casing_bypass_core' ? casingBypass : undefined;
  const slagCoating = FIELD_TUNINGS.find((t) => t.id === 'tuning-slag-coating')?.effect;
  const alternatingBarrels = UPGRADE_CARDS.find(
    (c) => c.id === 'chassis-alternating-barrels',
  )?.ruleHook.effects.find((e) => e.kind === 'alternating_salvo_polarity');
  const shrapnelDeathburst = UPGRADE_CARDS.find(
    (c) => c.id === 'ballistics-shrapnel-deathburst',
  )?.ruleHook.effects.find((e) => e.kind === 'corpse_shrapnel_burst');
  const turretIdsSorted = Object.keys(TURRET_BY_ID).sort();
  const turretBaseHeatPerShot: Record<string, number> = {};
  const turretBaseFireRate: Record<string, number> = {};
  const turretBaseCoolRate: Record<string, number> = {};
  const turretBaseArmorShred: Record<string, number> = {};
  const turretBasePierceArmorShredRamp: Record<string, number> = {};
  const turretBaseRange: Record<string, number> = {};
  for (let i = 0; i < turretIdsSorted.length; i += 1) {
    const tid = turretIdsSorted[i] as TurretId | undefined;
    if (!tid) {
      continue;
    }
    const turret = TURRET_BY_ID[tid];
    if (!turret) {
      continue;
    }
    turretBaseHeatPerShot[tid] = turret.stats.heatPerShot;
    turretBaseFireRate[tid] = turret.stats.fireRate;
    turretBaseCoolRate[tid] = turret.stats.coolPerSec;
    turretBaseArmorShred[tid] = turret.stats.armorShred;
    turretBasePierceArmorShredRamp[tid] = turret.stats.pierceArmorShredRamp;
    turretBaseRange[tid] = turret.stats.range;
  }
  const tidebringerIdsSorted = Object.keys(TIDEBRINGER_BY_ID).sort();
  const tidebringerPhaseHpThresholdRatios: Record<string, readonly number[]> = {};
  for (let i = 0; i < tidebringerIdsSorted.length; i += 1) {
    const tbId = tidebringerIdsSorted[i] as keyof typeof TIDEBRINGER_BY_ID | undefined;
    if (!tbId) {
      continue;
    }
    const def = TIDEBRINGER_BY_ID[tbId];
    if (!def || !Array.isArray(def.phases)) {
      continue;
    }
    tidebringerPhaseHpThresholdRatios[tbId] = def.phases.map((p) => p.hpThresholdRatio);
  }
  const scorchWakeAffix = ASHLING_ELITE_AFFIX_BY_ID['scorch-wake'];
  const surgeAffix = ASHLING_ELITE_AFFIX_BY_ID.surge;
  const fullCardCatalog = Array.from(
    new Map(
      [
        ...ALL_UPGRADE_CARDS,
        ...BATCH3A_EXPANSION_CARDS,
        ...BATCH3B_EXPANSION_CARDS,
        ...BATCH4B1_EXPANSION_CARDS,
        ...BATCH4B2_EXPANSION_CARDS,
        ...BATCH4A1_EXPANSION_CARDS,
      ].map((card) => [card.id, card] as const),
    ).values(),
  );
  const bulwarkActiveVentBarrierCost =
    bulwarkSlam?.kind === 'kinetic_bulwark_slam' &&
    typeof bulwarkSlam.activeVentBarrierCost === 'number' &&
    Number.isFinite(bulwarkSlam.activeVentBarrierCost) &&
    bulwarkSlam.activeVentBarrierCost > 0
      ? bulwarkSlam.activeVentBarrierCost
      : 10;
  const bulwarkActiveVentMinBarrierRaw =
    bulwarkSlam?.kind === 'kinetic_bulwark_slam' &&
    typeof bulwarkSlam.activeVentMinBarrier === 'number' &&
    Number.isFinite(bulwarkSlam.activeVentMinBarrier) &&
    bulwarkSlam.activeVentMinBarrier > 0
      ? bulwarkSlam.activeVentMinBarrier
      : 10;
  const bulwarkActiveVentMinBarrier = Math.max(
    bulwarkActiveVentBarrierCost,
    bulwarkActiveVentMinBarrierRaw,
  );
  const filamentMinDistRoadUnits =
    twinBeamFilament?.kind === 'twin_beam_filament' &&
    Number.isFinite(twinBeamFilament.minDistanceRoadUnits) &&
    twinBeamFilament.minDistanceRoadUnits > 0
      ? twinBeamFilament.minDistanceRoadUnits
      : 40;
  const filamentMaxDistRoadUnits = Math.max(
    filamentMinDistRoadUnits,
    twinBeamFilament?.kind === 'twin_beam_filament' &&
      Number.isFinite(twinBeamFilament.maxDistanceRoadUnits) &&
      twinBeamFilament.maxDistanceRoadUnits > 0
      ? twinBeamFilament.maxDistanceRoadUnits
      : 220,
  );
  const tidereelBlastRadius =
    typeof TURRET_BY_ID.tidereel?.stats.blastRadius === 'number' &&
    Number.isFinite(TURRET_BY_ID.tidereel.stats.blastRadius) &&
    TURRET_BY_ID.tidereel.stats.blastRadius > 0
      ? TURRET_BY_ID.tidereel.stats.blastRadius
      : 26;
  const filamentCorridorBasePx =
    Math.round(Math.max(7.5, Math.min(18, tidereelBlastRadius * 0.55)) * 1000) / 1000;
  return {
    adrenalineFireRatePer10PctMissing:
      adr?.kind === 'missing_hp_overdrive' ? adr.fireRatePer10PctMissing : 0.13,
    adrenalineHeatPer10PctMissing:
      adr?.kind === 'missing_hp_overdrive' ? adr.heatPerShotPer10PctMissing : 0.08,
    chargeCapacitorFireRateMult:
      cap?.kind === 'charge_release_cadence' ? cap.fireRateMultiplier : 0.72,
    chargeCapacitorHeatMult:
      cap?.kind === 'charge_release_cadence' ? cap.heatPerShotMultiplier : 1.42,
    chargeCapacitorPierceBonus:
      cap?.kind === 'charge_release_cadence' && Number.isFinite(cap.pierceBonus)
        ? Math.max(0, Math.trunc(cap.pierceBonus)) || 0
        : 1,
    glassBountySpeedMult:
      glass?.kind === 'mutual_fragility_pact' ? glass.enemySpeedMultiplier : 1.1,
    sniperFarWorldPx:
      sniper?.kind === 'long_range_acceleration'
        ? sniper.farThreshold * ROAD_TO_WORLD_SCALE
        : 650 * ROAD_TO_WORLD_SCALE,
    sniperFarPierceBonus:
      sniper?.kind === 'long_range_acceleration'
        ? typeof sniper.farPierceBonus === 'number' && Number.isFinite(sniper.farPierceBonus)
          ? Math.min(2, Math.max(0, Math.floor(sniper.farPierceBonus)))
          : 0
        : 1,
    quenchCoolFireRateMult:
      quench?.kind === 'quench_discharge_cone' ? quench.coolTierFireRateMultiplier : 0.55,
    quenchCooldownTicks:
      quench?.kind === 'quench_discharge_cone' ? Math.round(quench.cooldownSec * 60) : 288,
    quenchRecoveryTicks:
      quench?.kind === 'quench_discharge_cone' ? Math.round(quench.recoveryDurationSec * 60) : 42,
    quenchRangePx:
      quench?.kind === 'quench_discharge_cone'
        ? quench.rangeRoadUnits * ROAD_TO_WORLD_SCALE
        : 340 * ROAD_TO_WORLD_SCALE,
    quenchConeHalfAngleDeg:
      quench?.kind === 'quench_discharge_cone' ? quench.coneHalfAngleDeg : 12,
    fuelAirHeatMult:
      fuelAir?.kind === 'scorch_fuel_air_blast' ? fuelAir.heatPerShotMultiplier : 1.05,
    fuelAirBlastRadiusMult:
      fuelAir?.kind === 'scorch_fuel_air_blast' ? fuelAir.mortarBlastRadiusMultiplier : 0.95,
    feedServoFireRateBonus:
      feedServo?.kind === 'fire_cadence' ? feedServo.fireRateBonusRatio : 0.013,
    feedServoHeatMult:
      feedServo?.kind === 'fire_cadence' && typeof feedServo.heatPerShotMultiplier === 'number'
        ? feedServo.heatPerShotMultiplier
        : 0.992,
    killVentPassiveCoolMult:
      killVent?.kind === 'kill_heat_vent' &&
      Number.isFinite(killVent.passiveCoolMultiplier) &&
      killVent.passiveCoolMultiplier > 0
        ? killVent.passiveCoolMultiplier
        : 0.71,
    coolingFinsCoolRateBonus:
      coolingFins?.kind === 'cooling_capacity' ? coolingFins.coolRateBonusRatio : 0.007,
    trifurcateDamageMult:
      trifurcate?.kind === 'split_projectile' ? trifurcate.damageMultiplier : 0.42,
    trifurcatePierceDelta:
      trifurcate?.kind === 'split_projectile' &&
      typeof trifurcate.pierceDelta === 'number' &&
      Number.isFinite(trifurcate.pierceDelta) &&
      trifurcate.pierceDelta <= 0
        ? Math.max(-6, Math.trunc(trifurcate.pierceDelta)) || 0
        : -2,
    trifurcateSpreadAddDeg:
      trifurcate?.kind === 'split_projectile' &&
      typeof trifurcate.spreadAddDeg === 'number' &&
      Number.isFinite(trifurcate.spreadAddDeg) &&
      trifurcate.spreadAddDeg > 0
        ? Math.min(90, Math.max(5, trifurcate.spreadAddDeg))
        : 23,
    slagMineMortarFuseAddSec:
      slagMine?.kind === 'slag_mine_stake_deploy' ? slagMine.mortarFuseAddSec : 0,
    vacuumSlipstreamHeatMult:
      vacuumSlip?.kind === 'vacuum_slipstream_lane' ? vacuumSlip.heatPerShotMultiplier : 1.08,
    coldBoreColdThreshold:
      coldBore?.kind === 'cold_bore_burst' ? coldBore.coldThreshold : 28,
    coldBoreHotThreshold:
      coldBore?.kind === 'cold_bore_burst' ? coldBore.hotThreshold : 48,
    coldBorePassiveCoolMult:
      coldBore?.kind === 'cold_bore_burst' ? coldBore.passiveCoolMultiplier : 0.88,
    coldBoreColdShieldDamageMult:
      coldBore?.kind === 'cold_bore_burst' &&
      typeof coldBore.coldShieldDamageMultiplier === 'number' &&
      Number.isFinite(coldBore.coldShieldDamageMultiplier) &&
      coldBore.coldShieldDamageMultiplier > 0
        ? Math.min(2, Math.max(1, coldBore.coldShieldDamageMultiplier))
        : 1.45,
    coldBoreColdPierceBonus:
      coldBore?.kind === 'cold_bore_burst'
        ? typeof coldBore.coldPierceBonus === 'number' &&
          Number.isFinite(coldBore.coldPierceBonus)
          ? Math.min(1, Math.max(0, Math.floor(coldBore.coldPierceBonus))) || 0
          : 0
        : 1,
    aegisShieldCost:
      aegis?.kind === 'aegis_shield_discharge' ? aegis.shieldCostPerTrigger : 4,
    aegisMinMaxBarrier:
      aegis?.kind === 'aegis_shield_discharge' ? aegis.minMaxBarrier : 36,
    bulwarkActiveVentHoldSec:
      bulwarkSlam?.kind === 'kinetic_bulwark_slam' &&
      typeof bulwarkSlam.activeVentHoldSec === 'number' &&
      Number.isFinite(bulwarkSlam.activeVentHoldSec) &&
      bulwarkSlam.activeVentHoldSec > 0
        ? bulwarkSlam.activeVentHoldSec
        : 0.35,
    bulwarkActiveVentBarrierCost,
    bulwarkActiveVentMinBarrier,
    bulwarkCooldownSec:
      bulwarkSlam?.kind === 'kinetic_bulwark_slam' &&
      typeof bulwarkSlam.cooldownSec === 'number' &&
      Number.isFinite(bulwarkSlam.cooldownSec) &&
      bulwarkSlam.cooldownSec > 0
        ? bulwarkSlam.cooldownSec
        : 2.8,
    bulwarkSlamRadiusRoadUnits:
      bulwarkSlam?.kind === 'kinetic_bulwark_slam' &&
      typeof bulwarkSlam.slamRadiusRoadUnits === 'number' &&
      Number.isFinite(bulwarkSlam.slamRadiusRoadUnits) &&
      bulwarkSlam.slamRadiusRoadUnits > 0
        ? bulwarkSlam.slamRadiusRoadUnits
        : 225,
    bulwarkMinMaxBarrier:
      bulwarkSlam?.kind === 'kinetic_bulwark_slam' &&
      typeof bulwarkSlam.minMaxBarrier === 'number' &&
      Number.isFinite(bulwarkSlam.minMaxBarrier) &&
      bulwarkSlam.minMaxBarrier > 0
        ? bulwarkSlam.minMaxBarrier
        : 36,
    // Matches BULWARK_MAX_REBUILD_PER_TIDE = 8 in src/sim/cardsExpansion.ts
    bulwarkMaxRebuildPerTide: 8,
    cryoLowRedlineMinRatio:
      cryo?.kind === 'cryo_inversion_redline' ? cryo.lowRedlineMinRatio : 0.1,
    cryoLowRedlineMaxRatio:
      cryo?.kind === 'cryo_inversion_redline' ? cryo.lowRedlineMaxRatio : 0.35,
    cryoColdFireRateMult:
      cryo?.kind === 'cryo_inversion_redline' ? cryo.coldFireRateMultiplier : 1.1,
    cryoHotPenaltyStartRatio:
      cryo?.kind === 'cryo_inversion_redline' ? cryo.hotFireRatePenaltyStartRatio : 0.45,
    cryoHotPenaltyPer10Pct:
      cryo?.kind === 'cryo_inversion_redline' ? cryo.hotFireRatePenaltyPer10Pct : 0.06,
    cryoHotFireRateFloor: 0.55,
    cryoPassiveCoolMult:
      cryo?.kind === 'cryo_inversion_redline' ? cryo.passiveCoolMultiplier : 0.9,
    weldDroneBarrierCap:
      weldDrone?.kind === 'weld_drone_bay' ? weldDrone.barrierCap : 24,
    weldDroneMaxBarrierPerTide:
      weldDrone?.kind === 'weld_drone_bay' &&
      Number.isFinite(weldDrone.maxBarrierPerTide) &&
      weldDrone.maxBarrierPerTide > 0
        ? weldDrone.maxBarrierPerTide
        : 24,
    weldDroneMaxHullRepairPerTide:
      weldDrone?.kind === 'weld_drone_bay' &&
      Number.isFinite(weldDrone.maxHullRepairPerTide) &&
      weldDrone.maxHullRepairPerTide > 0
        ? weldDrone.maxHullRepairPerTide
        : 6,
    slagBleedCeaseFireDelaySec:
      slagBleed?.kind === 'slag_bleed_heat_band' ? slagBleed.ceaseFireDelaySec : 0.25,
    slagBleedBandDepthRoadUnits:
      slagBleed?.kind === 'slag_bleed_heat_band' ? slagBleed.bandDepthRoadUnits : 280,
    slagBleedFiringCoolMult:
      slagBleed?.kind === 'slag_bleed_heat_band' ? slagBleed.firingCoolMultiplier : 0.85,
    slagBleedVentingCoolMult:
      slagBleed?.kind === 'slag_bleed_heat_band' ? slagBleed.ventingCoolMultiplier : 1.45,
    chokeBoreFireRateMult:
      chokeBore?.kind === 'choke_bore_sabot' ? chokeBore.fireRateMultiplier : 0.86,
    chokeBoreHeatPerShotMult:
      chokeBore?.kind === 'choke_bore_sabot' ? chokeBore.heatPerShotMultiplier : 1.28,
    chokeBoreOptimalRangeMinRoadUnits:
      chokeBore?.kind === 'choke_bore_sabot' ? chokeBore.optimalRangeMinRoadUnits : 460,
    chokeBorePierceBonus:
      chokeBore?.kind === 'choke_bore_sabot' && Number.isFinite(chokeBore.pierceBonus)
        ? Math.max(0, Math.trunc(chokeBore.pierceBonus)) || 0
        : 2,
    terminalInitialPierceDelta:
      terminalExec?.kind === 'terminal_pierce_execution' &&
      Number.isFinite(terminalExec.initialPierceDelta) &&
      terminalExec.initialPierceDelta <= 0
        ? Math.max(-5, Math.trunc(terminalExec.initialPierceDelta)) || 0
        : -1,
    terminalMaxStartingPierceLeft:
      terminalExec?.kind === 'terminal_pierce_execution'
        ? typeof terminalExec.maxStartingPierceLeft === 'number' &&
          Number.isFinite(terminalExec.maxStartingPierceLeft) &&
          terminalExec.maxStartingPierceLeft >= 0
          ? Math.min(10, Math.trunc(terminalExec.maxStartingPierceLeft)) || 0
          : 10
        : 2,
    terminalKillPierceRefund:
      terminalExec?.kind === 'terminal_pierce_execution' &&
      typeof terminalExec.killPierceRefund === 'number' &&
      Number.isFinite(terminalExec.killPierceRefund) &&
      terminalExec.killPierceRefund >= 1
        ? Math.min(100, Math.trunc(terminalExec.killPierceRefund))
        : 2,
    terminalMaxRefundsPerProjectile:
      terminalExec?.kind === 'terminal_pierce_execution' &&
      typeof terminalExec.maxRefundsPerProjectile === 'number' &&
      Number.isFinite(terminalExec.maxRefundsPerProjectile) &&
      terminalExec.maxRefundsPerProjectile >= 0
        ? Math.min(100, Math.trunc(terminalExec.maxRefundsPerProjectile)) || 0
        : 2,
    emergencyBulkheadPostTriggerCoolMult:
      bulkhead?.kind === 'emergency_bulkhead_last_stand'
        ? bulkhead.postTriggerCoolMultiplier
        : 0.65,
    emergencyBulkheadFireRateBoostMult:
      bulkhead?.kind === 'emergency_bulkhead_last_stand'
        ? bulkhead.fireRateBoostMultiplier
        : 1.25,
    casingBypassShieldRatio:
      casingBypass?.kind === 'casing_bypass_core' ? casingBypass.shieldBypassRatio : 0.48,
    casingBypassHeatMult:
      casingBypassRaw !== undefined
        ? typeof casingBypassRaw.heatPerShotMultiplier === 'number' &&
          Number.isFinite(casingBypassRaw.heatPerShotMultiplier) &&
          casingBypassRaw.heatPerShotMultiplier > 0
          ? casingBypassRaw.heatPerShotMultiplier
          : 1
        : 1.06,
    scorchWakeSpeedMult:
      typeof scorchWakeAffix.speedMultiplier === 'number' ? scorchWakeAffix.speedMultiplier : 1.12,
    scorchWakeBreachHeat:
      typeof scorchWakeAffix.breachHeatBonus === 'number' ? scorchWakeAffix.breachHeatBonus : 12,
    scorchWakeNearDeathHeat:
      typeof scorchWakeAffix.nearDeathHeatBonus === 'number'
        ? scorchWakeAffix.nearDeathHeatBonus
        : 8,
    scorchWakeNearDeathMinY:
      typeof scorchWakeAffix.nearDeathMinY === 'number' ? scorchWakeAffix.nearDeathMinY : 560,
    surgeSpeedMult:
      typeof surgeAffix.speedMultiplier === 'number' ? surgeAffix.speedMultiplier : 1.22,
    gravityTetherSlowMult:
      gravityTether?.kind === 'impact_snare_anchor' &&
      Number.isFinite(gravityTether.slowSpeedMultiplier) &&
      gravityTether.slowSpeedMultiplier > 0 &&
      gravityTether.slowSpeedMultiplier <= 1
        ? gravityTether.slowSpeedMultiplier
        : 0.35,
    armorSalvageMaxHealPerTide:
      armorSalvage?.kind === 'armor_break_salvage_surge' &&
      typeof armorSalvage.maxHealPerTide === 'number' &&
      Number.isFinite(armorSalvage.maxHealPerTide) &&
      armorSalvage.maxHealPerTide > 0
        ? armorSalvage.maxHealPerTide
        : 12,
    kilnDraftForcedHeatPerSec:
      kilnDraft?.kind === 'kiln_draft_bellows_tide' &&
      Number.isFinite(kilnDraft.forcedHeatPerSec) &&
      kilnDraft.forcedHeatPerSec >= 0
        ? kilnDraft.forcedHeatPerSec
        : 3.5,
    kilnDraftEnemySpeedMult:
      kilnDraft?.kind === 'kiln_draft_bellows_tide' &&
      Number.isFinite(kilnDraft.enemySpeedMultiplier) &&
      kilnDraft.enemySpeedMultiplier > 0
        ? Math.min(3, Math.max(0.5, kilnDraft.enemySpeedMultiplier))
        : 1.05,
    kilnDraftIntervalSec:
      kilnDraft?.kind === 'kiln_draft_bellows_tide' &&
      Number.isFinite(kilnDraft.intervalSec) &&
      kilnDraft.intervalSec > 0
        ? Math.min(300, Math.max(0.25, kilnDraft.intervalSec))
        : 9.0,
    kilnDraftDurationSec:
      kilnDraft?.kind === 'kiln_draft_bellows_tide' &&
      Number.isFinite(kilnDraft.durationSec) &&
      kilnDraft.durationSec > 0
        ? Math.min(120, Math.max(0.25, kilnDraft.durationSec))
        : 5.5,
    thermalShieldPassiveCoolMult:
      thermalShield?.kind === 'thermal_shield_capacitor' &&
      Number.isFinite(thermalShield.passiveCoolMultiplier) &&
      thermalShield.passiveCoolMultiplier > 0
        ? thermalShield.passiveCoolMultiplier
        : 0.82,
    slagPlateShieldedCoolMult:
      slagPlate?.kind === 'slag_plate_converter' &&
      Number.isFinite(slagPlate.shieldedCoolMultiplier) &&
      slagPlate.shieldedCoolMultiplier > 0
        ? slagPlate.shieldedCoolMultiplier
        : 1.06,
    thermalSinkDeployThresholdRatio:
      thermalSink?.kind === 'thermal_sink_tower_deploy' &&
      Number.isFinite(thermalSink.heatThresholdRatio) &&
      thermalSink.heatThresholdRatio > 0 &&
      thermalSink.heatThresholdRatio <= 1
        ? thermalSink.heatThresholdRatio
        : 0.72,
    volatileAshfallSafeDistRoadUnits:
      volatileAshfall?.kind === 'volatile_ashfall_tide' &&
      Number.isFinite(volatileAshfall.safeDistanceRoadUnits) &&
      volatileAshfall.safeDistanceRoadUnits > 0
        ? volatileAshfall.safeDistanceRoadUnits
        : 150,
    volatileAshfallSpeedMult:
      volatileAshfall?.kind === 'volatile_ashfall_tide' &&
      Number.isFinite(volatileAshfall.speedMultiplier) &&
      volatileAshfall.speedMultiplier > 0
        ? volatileAshfall.speedMultiplier
        : 1.15,
    stormPylonSpitterRangeBonusRoadUnits:
      stormPylon?.kind === 'storm_pylon_surge_tide' &&
      Number.isFinite(stormPylon.spitterRangeBonusRoadUnits) &&
      stormPylon.spitterRangeBonusRoadUnits >= 0
        ? stormPylon.spitterRangeBonusRoadUnits
        : 40,
    cinderlobBlastRadius:
      typeof TURRET_BY_ID.cinderlob?.stats.blastRadius === 'number' &&
      Number.isFinite(TURRET_BY_ID.cinderlob.stats.blastRadius) &&
      TURRET_BY_ID.cinderlob.stats.blastRadius > 0
        ? TURRET_BY_ID.cinderlob.stats.blastRadius
        : 67,
    mawboreOptimalRangeMax:
      typeof TURRET_BY_ID.mawbore?.stats.optimalRangeMax === 'number' &&
      Number.isFinite(TURRET_BY_ID.mawbore.stats.optimalRangeMax) &&
      TURRET_BY_ID.mawbore.stats.optimalRangeMax > 0
        ? Math.min(2000, Math.max(1, TURRET_BY_ID.mawbore.stats.optimalRangeMax))
        : 220,
    shoulderAutocannonFireRateMult:
      shoulderAutocannon?.kind === 'shoulder_autocannon_pair' &&
      Number.isFinite(shoulderAutocannon.mainTurretFireRateMultiplier) &&
      shoulderAutocannon.mainTurretFireRateMultiplier > 0
        ? shoulderAutocannon.mainTurretFireRateMultiplier
        : 0.94,
    shoulderAutocannonHeatMult:
      shoulderAutocannon?.kind === 'shoulder_autocannon_pair' &&
      Number.isFinite(shoulderAutocannon.mainTurretHeatMultiplier) &&
      shoulderAutocannon.mainTurretHeatMultiplier > 0
        ? shoulderAutocannon.mainTurretHeatMultiplier
        : 1.08,
    thermalSinkMaxHeatMultiplier:
      thermalSink?.kind === 'thermal_sink_tower_deploy' &&
      Number.isFinite(thermalSink.maxHeatMultiplier) &&
      thermalSink.maxHeatMultiplier > 0
        ? thermalSink.maxHeatMultiplier
        : 0.85,
    filamentMinDistRoadUnits,
    filamentMaxDistRoadUnits,
    filamentWindowSec:
      twinBeamFilament?.kind === 'twin_beam_filament' &&
      Number.isFinite(twinBeamFilament.windowSec) &&
      twinBeamFilament.windowSec > 0
        ? twinBeamFilament.windowSec
        : 1.2,
    filamentCorridorBasePx,
    railCorridorLeftX:
      railCorridor?.kind === 'rail_corridor_protocol_tide' &&
      Number.isFinite(railCorridor.leftRailX) &&
      railCorridor.leftRailX > 0
        ? railCorridor.leftRailX
        : 175,
    railCorridorRightX:
      railCorridor?.kind === 'rail_corridor_protocol_tide' &&
      Number.isFinite(railCorridor.rightRailX) &&
      railCorridor.rightRailX > 0
        ? railCorridor.rightRailX
        : 365,
    railCorridorMutualYBandPx:
      railCorridor?.kind === 'rail_corridor_protocol_tide' &&
      Number.isFinite(railCorridor.mutualYBandRoadUnits) &&
      railCorridor.mutualYBandRoadUnits > 0
        ? railCorridor.mutualYBandRoadUnits * ROAD_TO_WORLD_SCALE
        : 48 * ROAD_TO_WORLD_SCALE,
    shatterBreachConeLengthPx:
      shatterBreach?.kind === 'shatter_breach_charge' &&
      Number.isFinite(shatterBreach.coneLengthRoadUnits) &&
      shatterBreach.coneLengthRoadUnits > 0
        ? shatterBreach.coneLengthRoadUnits * ROAD_TO_WORLD_SCALE
        : 210 * ROAD_TO_WORLD_SCALE,
    shatterBreachConeHalfAngleDeg:
      shatterBreach?.kind === 'shatter_breach_charge' &&
      Number.isFinite(shatterBreach.coneHalfAngleDeg) &&
      shatterBreach.coneHalfAngleDeg > 0
        ? shatterBreach.coneHalfAngleDeg
        : 35,
    narrowChokeSpawnWidthMult:
      narrowChoke?.kind === 'corridor_chokepoint_compression' &&
      Number.isFinite(narrowChoke.spawnWidthMultiplier) &&
      narrowChoke.spawnWidthMultiplier > 0
        ? Math.min(1, Math.max(0.25, narrowChoke.spawnWidthMultiplier))
        : 0.56,
    narrowChokeEnemyHpMult:
      narrowChoke?.kind === 'corridor_chokepoint_compression' &&
      Number.isFinite(narrowChoke.enemyHpMultiplier) &&
      narrowChoke.enemyHpMultiplier > 0
        ? Math.min(2, Math.max(1, narrowChoke.enemyHpMultiplier))
        : 1.13,
    slagCoatingArmorShredBonus:
      slagCoating?.kind === 'armor_penetration' &&
      Number.isFinite(slagCoating.armorShredBonus) &&
      slagCoating.armorShredBonus >= 0
        ? Math.min(1, Math.max(0, slagCoating.armorShredBonus))
        : 0.08,
    coldBoreArmorShredBonus:
      coldBore?.kind === 'cold_bore_burst' &&
      Number.isFinite(coldBore.coldArmorShredBonus) &&
      coldBore.coldArmorShredBonus >= 0
        ? Math.min(1, Math.max(0, coldBore.coldArmorShredBonus))
        : 0.35,
    casingBypassHeavyShredBonus:
      casingBypass?.kind === 'casing_bypass_core' &&
      Number.isFinite(casingBypass.heavyArmorShredBonus) &&
      casingBypass.heavyArmorShredBonus >= 0
        ? Math.min(1, Math.max(0, casingBypass.heavyArmorShredBonus))
        : 0.25,
    alternatingOddArmorShredBonus:
      alternatingBarrels?.kind === 'alternating_salvo_polarity' &&
      Number.isFinite(alternatingBarrels.oddArmorShredBonus) &&
      alternatingBarrels.oddArmorShredBonus >= 0
        ? Math.min(1, Math.max(0, alternatingBarrels.oddArmorShredBonus))
        : 0.75,
    alternatingEvenArmorShredMult:
      alternatingBarrels?.kind === 'alternating_salvo_polarity' &&
      Number.isFinite(alternatingBarrels.evenArmorShredMultiplier) &&
      alternatingBarrels.evenArmorShredMultiplier >= 0
        ? Math.min(1, Math.max(0, alternatingBarrels.evenArmorShredMultiplier))
        : 0,
    alternatingOddShieldDamageMult:
      alternatingBarrels?.kind === 'alternating_salvo_polarity'
        ? typeof alternatingBarrels.oddShieldDamageMultiplier === 'number' &&
          Number.isFinite(alternatingBarrels.oddShieldDamageMultiplier) &&
          alternatingBarrels.oddShieldDamageMultiplier > 0
          ? Math.min(1.6, Math.max(1, alternatingBarrels.oddShieldDamageMultiplier))
          : 1
        : 1.35,
    maxJointCardShieldDamageMult:
      typeof MAX_JOINT_CARD_SHIELD_DAMAGE_MULT === 'number' &&
      Number.isFinite(MAX_JOINT_CARD_SHIELD_DAMAGE_MULT) &&
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT >= 1
        ? Math.min(4, Math.max(1, MAX_JOINT_CARD_SHIELD_DAMAGE_MULT))
        : 1.7,
    corpseShrapnelRadius:
      shrapnelDeathburst?.kind === 'corpse_shrapnel_burst' &&
      Number.isFinite(shrapnelDeathburst.radius) &&
      shrapnelDeathburst.radius >= 0
        ? Math.min(500, Math.max(0, shrapnelDeathburst.radius))
        : 30,
    corpseShrapnelMaxHpRatio:
      shrapnelDeathburst?.kind === 'corpse_shrapnel_burst' &&
      Number.isFinite(shrapnelDeathburst.maxHpDamageRatio) &&
      shrapnelDeathburst.maxHpDamageRatio >= 0
        ? Math.min(2, Math.max(0, shrapnelDeathburst.maxHpDamageRatio))
        : 0.08,
    corpseShrapnelHealthyThreshold:
      shrapnelDeathburst?.kind === 'corpse_shrapnel_burst' &&
      Number.isFinite(shrapnelDeathburst.healthyTargetThreshold) &&
      shrapnelDeathburst.healthyTargetThreshold >= 0
        ? Math.min(1, Math.max(0, shrapnelDeathburst.healthyTargetThreshold))
        : 0.6,
    corpseShrapnelHealthyDamageMult:
      shrapnelDeathburst?.kind === 'corpse_shrapnel_burst' &&
      Number.isFinite(shrapnelDeathburst.healthyTargetDamageMultiplier) &&
      shrapnelDeathburst.healthyTargetDamageMultiplier > 0
        ? Math.min(2, Math.max(0.05, shrapnelDeathburst.healthyTargetDamageMultiplier))
        : 0.75,
    turretBaseHeatPerShot,
    turretBaseFireRate,
    turretBaseCoolRate,
    turretBaseArmorShred,
    turretBasePierceArmorShredRamp,
    turretBaseRange,
    tidebringerPhaseHpThresholdRatios,
    cardConflicts: buildCardConflictMap(fullCardCatalog),
    cardExcludedTurrets: buildCardExcludedTurretsMap(fullCardCatalog),
  };
}

export interface MobileTouchUpgradeLayout {
  readonly startY: number;
  readonly cardH: number;
  readonly gap: number;
}

export interface MobileTouchLayoutConstants {
  readonly aimPointerId: 1;
  readonly coolPointerId: 2;
  readonly uiPointerId: 3;
  readonly aimOffsetY: number;
  readonly aimRawMinX: number;
  readonly aimRawMaxX: number;
  readonly aimRawMinY: number;
  readonly aimRawMaxY: number;
  readonly coolPadX: number;
  readonly coolPadY: number;
  readonly throttleDownX: number;
  readonly throttleDownY: number;
  readonly throttleUpX: number;
  readonly throttleUpY: number;
  readonly upgradeCardCenterX: number;
  readonly upgradeCardStandard: MobileTouchUpgradeLayout;
  readonly upgradeCardCompact: MobileTouchUpgradeLayout;
}

/**
 * [R58-5] Logical 540x960 mobile touch coordinates aligned with `src/game/touchControls.ts`,
 * `src/render/throttleRedline.ts`, and `src/game/AshtideScene.ts` (kept Node-ESM safe with
 * no extensionless `src/render/` transitive imports).
 */
export const MOBILE_TOUCH_LAYOUT: MobileTouchLayoutConstants = Object.freeze({
  aimPointerId: 1,
  coolPointerId: 2,
  uiPointerId: 3,
  aimOffsetY: -42,
  aimRawMinX: ROAD_LEFT - 12,
  aimRawMaxX: ROAD_RIGHT + 12,
  aimRawMinY: 66,
  aimRawMaxY: DEFENSE_LINE_Y - 12 + 42,
  coolPadX: 473,
  coolPadY: 875,
  throttleDownX: 269,
  throttleDownY: 933,
  throttleUpX: 353,
  throttleUpY: 933,
  upgradeCardCenterX: 270,
  upgradeCardStandard: Object.freeze({ startY: 216, cardH: 164, gap: 18 }),
  upgradeCardCompact: Object.freeze({ startY: 201, cardH: 144, gap: 10 }),
});

export interface BrowserHarnessConfig {
  readonly mode: PlaytestMode;
  readonly turretId: TurretId;
  readonly policy: BotPolicyName;
  readonly maxFrames: number;
  readonly warmupFrames: number;
  readonly ticksPerFrame: number;
  readonly screenshotsEnabled: boolean;
  readonly mobile?: boolean;
  readonly steadyBaselineEnabled?: boolean;
  readonly startTide?: number | null;
  readonly metaSeed: SeededMetaStoragePayload;
}

/**
 * Drift-free virtual timestamp for deterministic step `stepIndex` (`0, 1, 2, ...`).
 * Adding a tiny 1e-6 ms nudge per step prevents IEEE-754 accumulation underflow across
 * 60,000+ frames (zero 0-tick frames and zero 2-tick frames).
 */
export function computeVirtualNowMs(stepIndex: number, ticksPerFrame: number): number {
  const safeTicks = Math.max(1, Math.min(3, Math.trunc(ticksPerFrame || 1)));
  const stepMs = (1000 / 60) * safeTicks;
  return 1000 + stepIndex * (stepMs + 1e-6);
}

/**
 * [R47-C1 / R48-B1] Measures real timer granularity (`performance.now`) without letting a single
 * OS scheduler preemption spike (even >= 25ms) poison the minimum step: resets the primary wall
 * budget once on a large first positive step (`positiveSteps === 1 && diff >= 5`), requires >= 5
 * positive steps before the 5ms wall-time early exit (hard wall cap 80ms, iteration cap 200,000).
 */
export function measureTimerResolutionMs(now: () => number): number {
  let minDelta = Infinity;
  let positiveSteps = 0;
  let budgetStart = now();
  let prev = budgetStart;
  let resetBudgetOnce = false;
  for (let i = 0; i < 200000; i += 1) {
    const cur = now();
    const diff = cur - prev;
    if (diff > 0) {
      positiveSteps += 1;
      if (diff < minDelta) {
        minDelta = diff;
      }
      if (!resetBudgetOnce && positiveSteps === 1 && diff >= 5) {
        resetBudgetOnce = true;
        budgetStart = cur;
      }
      prev = cur;
    }
    const elapsed = cur - budgetStart;
    if (positiveSteps >= 10 || (elapsed >= 5 && positiveSteps >= 5) || elapsed >= 80) {
      break;
    }
  }
  if (!Number.isFinite(minDelta)) {
    return 0;
  }
  return Math.round(minDelta * 10000) / 10000;
}

/**
 * Generates the self-contained browser bootstrap script injected via
 * `Page.addScriptToEvaluateOnNewDocument` so:
 * 1. `localStorage` is seeded with a valid checksummed meta v2 envelope BEFORE Phaser reads it.
 * 2. Real `performance.now` and `requestAnimationFrame` are captured BEFORE deterministic virtual
 *    clock shims are installed, ensuring real WebGL rendering, unpolluted `frameWorkMs` timing,
 *    and 100% deterministic tick-exact gameplay across isolated runs.
 * 3. Bot policy runtime (`bot-policy.ts`) is embedded verbatim with zero drift from unit tests
 *    and executes strictly OUTSIDE the measured `tWorkStart..tAfter` frame-work window.
 */
export function buildBrowserHarnessScript(config: BrowserHarnessConfig): string {
  const tidebringerIdByName: Record<string, string> = {};
  const tidebringerIdByTide: Record<string, string> = {};
  const tidebringerIdsSorted = Object.keys(TIDEBRINGER_BY_ID).sort();
  for (let i = 0; i < tidebringerIdsSorted.length; i += 1) {
    const tbId = tidebringerIdsSorted[i] as keyof typeof TIDEBRINGER_BY_ID | undefined;
    if (!tbId) {
      continue;
    }
    const def = TIDEBRINGER_BY_ID[tbId];
    if (!def) {
      continue;
    }
    if (typeof def.name === 'string' && def.name.length > 0) {
      tidebringerIdByName[def.name] = def.id;
    }
    if (typeof def.tideNumber === 'number' && Number.isSafeInteger(def.tideNumber)) {
      tidebringerIdByTide[String(def.tideNumber)] = def.id;
    }
  }
  const serializedConfig = JSON.stringify({
    mode: config.mode,
    turretId: config.turretId,
    policy: config.policy,
    maxFrames: config.maxFrames,
    warmupFrames: Math.max(0, Math.trunc(config.warmupFrames)),
    ticksPerFrame: config.ticksPerFrame,
    screenshotsEnabled: config.screenshotsEnabled,
    mobile: config.mobile === true,
    steadyBaselineEnabled: config.steadyBaselineEnabled === true,
    startTide:
      config.mode === 'normal' &&
      typeof config.startTide === 'number' &&
      Number.isSafeInteger(config.startTide) &&
      config.startTide >= 2 &&
      config.startTide <= 20
        ? config.startTide
        : null,
    touchLayout: MOBILE_TOUCH_LAYOUT,
    metaPrimaryKey: config.metaSeed.primaryKey,
    metaBackupKey: config.metaSeed.backupKey,
    metaSerializedEnvelope: config.metaSeed.serializedEnvelope,
    botCardConstants: readLiveBotCardConstants(),
    tidebringerIdByName,
    tidebringerIdByTide,
  });

  const embeddedBotPolicyFactory = createBotPolicyRuntime.toString();
  const embeddedMeasureTimerResolution = measureTimerResolutionMs.toString();

  return `(function initAshtidePlaytestHarness(cfg) {
  if (window.__ashtidePlaytestInstalled) {
    return;
  }
  window.__ashtidePlaytestInstalled = true;

  // Compatibility shim for esbuild keepNames: true (\`npx tsx\`) injecting __name(...) into Function.prototype.toString()
  const __name = function __name(target, value) {
    try { Object.defineProperty(target, 'name', { value: value, configurable: true }); } catch {}
    return target;
  };

  // 1. Seed checksummed meta save v2 envelope into localStorage before app boot
  try {
    if (
      window.location &&
      (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
      window.localStorage
    ) {
      window.localStorage.setItem(cfg.metaPrimaryKey, cfg.metaSerializedEnvelope);
      window.localStorage.setItem(cfg.metaBackupKey, cfg.metaSerializedEnvelope);
    }
  } catch {
    // Ignore on about:blank or restricted origins
  }

  // 2. Capture native timing primitives BEFORE overriding for determinism
  const realPerfNow = window.performance.now.bind(window.performance);
  const realRaf = window.requestAnimationFrame.bind(window);
  const realCaf = window.cancelAnimationFrame.bind(window);

  // Measure real timer granularity & COOP/COEP isolation before boot
  const crossOriginIsolated = Boolean(window.crossOriginIsolated);
  const timerResolutionMs = (${embeddedMeasureTimerResolution})(realPerfNow);

  // Passive WebGL / Canvas2D renderer detection (per-canvas WeakMap; never creates a conflicting context)
  let rendererType = 'unknown';
  let webglVendor = null;
  let webglRenderer = null;
  let mountedCanvasRef = null;
  const canvasContextMap = new WeakMap();
  let fallbackRendererInfo = null;
  function getRendererTypeRank(rendererKind) {
    if (rendererKind === 'webgl2') return 3;
    if (rendererKind === 'webgl') return 2;
    if (rendererKind === 'canvas2d') return 1;
    return 0;
  }
  function normalizeWebglString(value) {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  // [R107-2] Rank-aware renderer merge: upgrades strictly higher rank (webgl2 > webgl > canvas2d > unknown)
  // and backfills null vendor/renderer strings on same-rank updates while preserving existing non-null fields.
  function mergeRendererInfo(prev, next) {
    if (!prev) {
      return next;
    }
    const prevRank = getRendererTypeRank(prev.type);
    const nextRank = getRendererTypeRank(next.type);
    if (nextRank > prevRank) {
      return next;
    }
    if (nextRank === prevRank && nextRank > 0) {
      const mergedVendor = prev.vendor !== null ? prev.vendor : next.vendor;
      const mergedRenderer = prev.renderer !== null ? prev.renderer : next.renderer;
      if (mergedVendor !== prev.vendor || mergedRenderer !== prev.renderer) {
        return {
          type: prev.type,
          vendor: mergedVendor,
          renderer: mergedRenderer,
        };
      }
    }
    return prev;
  }
  try {
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    if (typeof origGetContext === 'function') {
      HTMLCanvasElement.prototype.getContext = function patchedGetContext(type) {
        const ctx = origGetContext.apply(this, arguments);
        if (ctx) {
          let detectedType = null;
          if (type === 'webgl2') {
            detectedType = 'webgl2';
          } else if (type === 'webgl' || type === 'experimental-webgl') {
            detectedType = 'webgl';
          } else if (type === '2d') {
            detectedType = 'canvas2d';
          }
          if (detectedType !== null) {
            let vendor = null;
            let renderer = null;
            if (detectedType === 'webgl2' || detectedType === 'webgl') {
              // [R107-2a] Skip recording lost (or broken/throwing) WebGL contexts fail-closed so a
              // lost WebGL probe falling back to WebGL1/Canvas2D never poisons canvasContextMap or
              // fallbackRendererInfo. Minimal mocks omitting isContextLost stay unaffected.
              let contextLost = false;
              try {
                contextLost = typeof ctx.isContextLost === 'function' && Boolean(ctx.isContextLost());
              } catch {
                contextLost = true;
              }
              if (contextLost) {
                return ctx;
              }
              try {
                let dbg = null;
                try {
                  dbg =
                    typeof ctx.getExtension === 'function'
                      ? ctx.getExtension('WEBGL_debug_renderer_info')
                      : null;
                } catch {
                  dbg = null;
                }
                if (dbg) {
                  try {
                    vendor = normalizeWebglString(ctx.getParameter(dbg.UNMASKED_VENDOR_WEBGL));
                  } catch {
                    vendor = null;
                  }
                  try {
                    renderer = normalizeWebglString(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
                  } catch {
                    renderer = null;
                  }
                }
                if (vendor === null) {
                  try {
                    vendor = normalizeWebglString(ctx.getParameter(ctx.VENDOR));
                  } catch {
                    vendor = null;
                  }
                }
                if (renderer === null) {
                  try {
                    renderer = normalizeWebglString(ctx.getParameter(ctx.RENDERER));
                  } catch {
                    renderer = null;
                  }
                }
              } catch {
                // Ignore WebGL parameter query errors
              }
            }
            const info = { type: detectedType, vendor, renderer };
            const prevCanvasInfo = canvasContextMap.get(this) || null;
            const nextCanvasInfo = mergeRendererInfo(prevCanvasInfo, info);
            if (nextCanvasInfo !== prevCanvasInfo) {
              canvasContextMap.set(this, nextCanvasInfo);
            }
            fallbackRendererInfo = mergeRendererInfo(fallbackRendererInfo, info);
          }
        }
        return ctx;
      };
    }
  } catch {
    // Ignore prototype wrap errors
  }

  function resolveMountedRendererInfo() {
    // [R110-3] Bind cached mounted display provenance strictly to the live '#app canvas' element
    // reference so an early non-#app probe canvas or a destroyed/recreated '#app canvas' fallback
    // (e.g. WebGL -> Canvas2D) never hijacks the currently mounted '#app canvas'.
    const appCanvas = document.querySelector('#app canvas');
    if (appCanvas) {
      const appInfo = canvasContextMap.get(appCanvas);
      if (appInfo) {
        if (mountedCanvasRef === appCanvas) {
          const merged = mergeRendererInfo(
            { type: rendererType, vendor: webglVendor, renderer: webglRenderer },
            appInfo,
          );
          rendererType = merged.type;
          webglVendor = merged.vendor;
          webglRenderer = merged.renderer;
        } else {
          mountedCanvasRef = appCanvas;
          rendererType = appInfo.type;
          webglVendor = appInfo.vendor;
          webglRenderer = appInfo.renderer;
        }
        return;
      }
      if (mountedCanvasRef !== appCanvas) {
        mountedCanvasRef = null;
      }
    } else if (mountedCanvasRef !== null) {
      return;
    }

    // No '#app canvas' with a tracked context yet: inspect a generic DOM '<canvas>' or
    // fallbackRendererInfo WITHOUT locking mountedCanvasRef, so a later '#app canvas' wins.
    const genericCanvas = document.querySelector('canvas');
    if (genericCanvas) {
      const genericInfo = canvasContextMap.get(genericCanvas);
      if (genericInfo) {
        rendererType = genericInfo.type;
        webglVendor = genericInfo.vendor;
        webglRenderer = genericInfo.renderer;
        return;
      }
    }

    // [R107-2c] While not resolved from a mounted display canvas, allow rank-aware upgrade or
    // same-rank vendor/renderer backfill so an early frame-0 'canvas2d' latch never blocks WebGL.
    if (fallbackRendererInfo !== null) {
      const merged = mergeRendererInfo(
        { type: rendererType, vendor: webglVendor, renderer: webglRenderer },
        fallbackRendererInfo,
      );
      rendererType = merged.type;
      webglVendor = merged.vendor;
      webglRenderer = merged.renderer;
    }
  }

  // 3. Shared pure bot policy runtime (zero drift from tools/playtest/bot-policy.ts + live SSOT constants)
  const botPolicy = (${embeddedBotPolicyFactory})(cfg.botCardConstants);
  const botController = botPolicy.createControllerState();

  // 4. Deterministic drift-free virtual clock (advances strictly via integer stepIndex)
  const FIXED_DT_MS = 1000 / 60;
  const SAFE_TICKS_PER_FRAME = Math.max(1, Math.min(3, Math.trunc(cfg.ticksPerFrame || 1)));
  const VIRTUAL_STEP_MS = FIXED_DT_MS * SAFE_TICKS_PER_FRAME;
  let stepIndex = 0;
  let virtualNowMs = 1000;

  try {
    Object.defineProperty(window.performance, 'now', {
      configurable: true,
      writable: true,
      value: function deterministicPerfNow() {
        return virtualNowMs;
      },
    });
  } catch {
    window.performance.now = function deterministicPerfNow() {
      return virtualNowMs;
    };
  }

  // 5. Metrics & bot state
  const WORLD_WIDTH = botPolicy.CONSTANTS.WORLD_WIDTH;
  const WORLD_HEIGHT = botPolicy.CONSTANTS.WORLD_HEIGHT;

  let renderedFrames = 0;
  let measuredFrames = 0;
  let hitstopFrozenFrames = 0;
  let firstTelemetryWallMs = null;
  let measuredStartWallMs = null;
  let lastActiveEndWallMs = null;
  let screenshotPauseMsAtLastActive = 0;
  let hostGcPauseMsAtLastActive = 0;
  let frozeFromLastActive = false;
  let endPhaseEnteredWallMs = null;
  let inEndPhase = false;
  let combatWallDurationMs = 0;
  let prevCombatEndWallMs = null;
  let finishedWallMs = null;
  let prevRealRafMs = null;
  let screenshotPauseStartMs = null;
  let totalScreenshotPauseMs = 0;
  let steadyBaselinePauseStartMs = null;
  let totalHostGcPauseMs = 0;
  let finished = false;
  let doneNotified = false;
  let outcome = cfg.mode === 'stress' ? 'stress_complete' : 'timeout';
  let endPhaseSettleFrames = 0;
  let pausedForScreenshot = null;
  let warmupPausedDone = false;
  let seenUpgradePhase = false;
  let steadyBaselinePausedDone = false;
  let endPhaseHeapPausedDone = false;
  let endPhaseFrozenFrame = 0;

  const fallbackStartTide =
    cfg.mode === 'normal' &&
    typeof cfg.startTide === 'number' &&
    Number.isSafeInteger(cfg.startTide) &&
    cfg.startTide >= 2 &&
    cfg.startTide <= 20
      ? cfg.startTide
      : 1;
  let lastPhase = 'combat';
  let lastTide = fallbackStartTide;
  let lastTelemetry = null;
  let lastPreDefeatTelemetry = null;
  let deathContext = null;

  let rightMouseHeld = false;
  let emptyRoadHoldLatched = false;
  let lastClientX = 0;
  let lastClientY = 0;
  const IS_MOBILE = cfg.mobile === true;
  const TOUCH_LAYOUT = cfg.touchLayout;
  const TOUCH_AIM_ID = TOUCH_LAYOUT.aimPointerId;
  const TOUCH_COOL_ID = TOUCH_LAYOUT.coolPointerId;
  const TOUCH_UI_ID = TOUCH_LAYOUT.uiPointerId;
  const AIM_RAW_Y_EDGE_INSET = 0.5;
  // [R67-2] 120ms fireInputBufferMs ≈ 7.2 active 60Hz sim ticks; AshtideScene freezes decay
  // during hitstop and decrements strictly on active sim ticks (AshtideScene.ts:9657-9663,9744-9746).
  const AIM_FIRE_BUFFER_FLUSH_MAX_TICKS = 8;
  const activeTouches = new Map();
  const activeTouchSimCoords = new Map();
  let aimTouchStartSimTick = -1;
  let aimTouchStartRenderedFrame = -1;
  let cachedCanvasEl = null;
  let cachedCanvasRect = null;
  let cachedCanvasResizeObserver = null;
  let lastHeapSampleFrame = -1;

  let upgradePhaseElapsedMs = 0;
  let pendingUpgradePick = null;
  const appliedCardIds = [];
  const preAppliedUpgrades = [];

  let measuredOverheatEpisodeCounted = false;
  let prevThrottleTier = null;
  let prevKills = 0;
  let overheatCount = 0;
  let throttleDownCount = 0;
  let throttleUpCount = 0;
  let pendingThrottleAction = null;
  let observedThrottleChanges = 0;
  let combatFrames = 0;
  let redlineFrames = 0;
  let overheatedFrames = 0;
  const throttleTierFrames = [0, 0, 0, 0];
  let damageOverlapsPeak = 0;
  let bossEncountered = false;
  let bossDisplayName = null;
  let bossBarVisibleFrames = 0;
  let viewportBackingWidth = null;
  let viewportBackingHeight = null;
  let textResolution = null;
  let reportedSimTurretId = null;
  let reportedStressTargetCount = null;
  let observedReducedMotionTrue = false;
  let observedReducedMotionKnown = false;

  const upgradesPicked = [];
  const seenAsherIds = new Set();
  const seenAshlingKinds = Object.create(null);
  const seenNonBossAshlingKinds = new Set();
  const offeredCardIds = Object.create(null);
  let lastRecordedDraftKey = null;
  const knownAshlingIdSet = new Set(
    Array.isArray(botPolicy.KNOWN_ASHLING_IDS) ? botPolicy.KNOWN_ASHLING_IDS : [],
  );
  const stressSyntheticAshlingIds = new Set(['ash_crawler', 'ash_sprinter', 'ash_armored']);
  const knownCardOrTuningIdSet = new Set([
    ...(Array.isArray(botPolicy.KNOWN_RULE_CARD_IDS) ? botPolicy.KNOWN_RULE_CARD_IDS : []),
    ...(Array.isArray(botPolicy.KNOWN_TUNING_IDS) ? botPolicy.KNOWN_TUNING_IDS : []),
  ]);
  const peakConcurrentByTide = Object.create(null);
  const tideTimelineMap = new Map();
  const bossEncounterMap = new Map();
  const bossKindByTide = new Map();

  const rafDtMs = [];
  const frameWorkMs = [];
  const combatRafDtMs = [];
  const combatFrameWorkMs = [];
  const simActiveCombatFrameWorkMs = [];
  const combatFrameWorkByTide = Object.create(null);
  const simActiveCombatFrameWorkByTide = Object.create(null);
  const heapSamplesMb = [];
  const heapTimeline = [];
  const screenshotPauseWindows = [];
  // [R32-4] Zero-GC parallel TypedArrays storing per-frame combat wall-clock spans for exact
  // frame/tide attribution without per-frame object allocations (2048 initial cap covers full stress runs).
  let combatWinCap = 2048;
  let combatWinCount = 0;
  let combatWinStart = new Float64Array(combatWinCap);
  let combatWinEnd = new Float64Array(combatWinCap);
  let combatWinMinStart = new Float64Array(combatWinCap);
  let combatWinFrame = new Int32Array(combatWinCap);
  let combatWinTide = new Int32Array(combatWinCap);
  let combatWinContiguous = new Uint8Array(combatWinCap);
  let lastWindowWasCombat = false;
  let lastNonCombatEndWallMs = 0;
  let lastClosedPauseEndWallMs = 0;
  let warmupResumeWallMs = null;
  let longTaskObserver = null;
  // [R33-4] Zero-GC growable Float64Array buffer for raw PerformanceObserver longtasks so classification
  // runs at __playtestGetResult() once all combatWin[0..N] & closed screenshotPauseWindows are finalized.
  let rawLtCap = 128;
  let rawLtCount = 0;
  let rawLtStart = new Float64Array(rawLtCap);
  let rawLtDur = new Float64Array(rawLtCap);

  function bufferLongTaskEntries(entries) {
    if (!entries || entries.length === 0) {
      return;
    }
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!entry || !Number.isFinite(entry.duration)) {
        continue;
      }
      if (rawLtCount >= rawLtCap) {
        const nextCap = rawLtCap * 2;
        const nextStart = new Float64Array(nextCap);
        nextStart.set(rawLtStart);
        const nextDur = new Float64Array(nextCap);
        nextDur.set(rawLtDur);
        rawLtStart = nextStart;
        rawLtDur = nextDur;
        rawLtCap = nextCap;
      }
      rawLtStart[rawLtCount] = Number.isFinite(entry.startTime) ? entry.startTime : 0;
      rawLtDur[rawLtCount] = Math.max(0, entry.duration);
      rawLtCount += 1;
    }
  }

  function recordCombatWallFrame(startMs, endMs, minEnclosingStartMs, frameNum, tideNum, contiguous) {
    if (combatWinCount >= combatWinCap) {
      const nextCap = combatWinCap * 2;
      const nextStart = new Float64Array(nextCap);
      nextStart.set(combatWinStart);
      const nextEnd = new Float64Array(nextCap);
      nextEnd.set(combatWinEnd);
      const nextMinStart = new Float64Array(nextCap);
      nextMinStart.set(combatWinMinStart);
      const nextFrame = new Int32Array(nextCap);
      nextFrame.set(combatWinFrame);
      const nextTide = new Int32Array(nextCap);
      nextTide.set(combatWinTide);
      const nextContig = new Uint8Array(nextCap);
      nextContig.set(combatWinContiguous);
      combatWinStart = nextStart;
      combatWinEnd = nextEnd;
      combatWinMinStart = nextMinStart;
      combatWinFrame = nextFrame;
      combatWinTide = nextTide;
      combatWinContiguous = nextContig;
      combatWinCap = nextCap;
    }
    const idx = combatWinCount;
    combatWinStart[idx] = startMs;
    combatWinEnd[idx] = endMs;
    combatWinMinStart[idx] = minEnclosingStartMs;
    combatWinFrame[idx] = frameNum;
    combatWinTide[idx] = tideNum;
    combatWinContiguous[idx] = contiguous ? 1 : 0;
    combatWinCount = idx + 1;
  }

  let bootLongTaskCount = 0;
  let bootMaxLongTaskMs = 0;
  let combatLongTaskCount = 0;
  let combatMaxLongTaskMs = 0;
  const combatLongTasks = [];

  const capturedScreenshots = {
    earlyCombat: false,
    redlineOrOverheat: false,
    overheat: false,
    peakHorde: false,
    peakHordeLate: false,
    lowHp: false,
    upgrade: false,
    boss: false,
    final: false,
  };
  let peakHordeCapturedRoadCount = 0;

  function round2(v) {
    if (!Number.isFinite(v)) return 0;
    return Math.round(v * 100) / 100;
  }

  function round1(v) {
    if (!Number.isFinite(v)) return 0;
    return Math.round(v * 10) / 10;
  }

  function round4(v) {
    if (!Number.isFinite(v)) return 0;
    return Math.round(v * 10000) / 10000;
  }

  // [R112-2 Case E] Preserve strictly positive HP ratio in (0, 1] when rawRatio > 0 underflows round4 -> 0
  function roundPositiveHpRatio(rawRatio) {
    if (!Number.isFinite(rawRatio)) return 0;
    const clamped = Math.max(0, Math.min(1, rawRatio));
    if (clamped <= 0) return 0;
    return Math.max(0.0001, round4(clamped));
  }

  function overlapsScreenshotPause(startTime, durationMs) {
    const dur = Math.max(0, durationMs);
    const endTime = startTime + dur;
    const majorityThreshold = Math.max(15, dur * 0.5);
    for (let i = 0; i < screenshotPauseWindows.length; i += 1) {
      const win = screenshotPauseWindows[i];
      if (!win) continue;
      if (startTime >= win.start && (win.end === null || startTime <= win.end)) {
        return true;
      }
      // Pause/GC stalls triggered at the pause boundary can have PerformanceLongTaskTiming startTime
      // coarsened slightly before win.start (<= 5ms); tasks starting earlier belong to prior combat frames.
      if (win.start - startTime <= 5) {
        const winEnd = win.end === null ? endTime : win.end;
        const overlap = Math.max(0, Math.min(endTime, winEnd) - Math.max(startTime, win.start));
        if (overlap > majorityThreshold) {
          return true;
        }
      }
    }
    return false;
  }

  function findCombatWindowForLongTask(startTime, durationMs) {
    const dur = Math.max(0, durationMs);
    const endTime = startTime + dur;
    let bestIdx = -1;
    let bestOverlap = -1;
    for (let i = combatWinCount - 1; i >= 0; i -= 1) {
      const s = combatWinStart[i];
      const e = combatWinEnd[i];
      if (e < startTime - 2) {
        break;
      }
      const overlap = Math.max(0, Math.min(endTime, e) - Math.max(startTime, s));
      // [R35-5B / R36-3] Allow enclosing pre-rAF Blink LongTasks of arbitrary >16ms pre-rAF duration,
      // clamped strictly at combatWinMinStart[i] (latest boot / warmup resume / prior screenshot pause /
      // prior non-combat upgrade-or-intermission end / upgrade->combat entry tBefore) in O(1) with 0 GC.
      const minEnclosingStart = combatWinMinStart[i];
      if (
        overlap >= 10 ||
        (startTime >= minEnclosingStart && startTime <= s && endTime >= e && e > s) ||
        (startTime >= s - 2 && startTime <= e && endTime >= s)
      ) {
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestIdx = i;
        }
      }
    }
    if (bestIdx >= 0) {
      return {
        frame: combatWinFrame[bestIdx],
        tide: combatWinTide[bestIdx],
      };
    }
    // Check contiguous inter-combat-frame gap [end[i-1], start[i]] (same continuous combat segment)
    for (let i = combatWinCount - 1; i >= 1; i -= 1) {
      if (combatWinContiguous[i] !== 1) continue;
      const gapStart = combatWinEnd[i - 1];
      const gapEnd = combatWinStart[i];
      if (gapEnd < startTime - 2) {
        break;
      }
      if (startTime >= gapStart && startTime <= gapEnd && endTime >= gapStart) {
        return {
          frame: combatWinFrame[i],
          tide: combatWinTide[i],
        };
      }
    }
    return null;
  }

  function classifyBufferedLongTasks() {
    bootLongTaskCount = 0;
    bootMaxLongTaskMs = 0;
    combatLongTaskCount = 0;
    combatMaxLongTaskMs = 0;
    combatLongTasks.length = 0;
    for (let i = 0; i < rawLtCount; i += 1) {
      const startTime = rawLtStart[i];
      const dur = rawLtDur[i];
      const endTime = startTime + dur;
      if (finishedWallMs !== null) {
        if (startTime > finishedWallMs) {
          continue;
        }
        if (finishedWallMs - startTime <= 5) {
          const postFinishOverlap = Math.max(0, endTime - finishedWallMs);
          if (postFinishOverlap > Math.max(15, dur * 0.5)) {
            continue;
          }
        }
      }
      if (overlapsScreenshotPause(startTime, dur)) {
        continue;
      }
      if (firstTelemetryWallMs === null || startTime < firstTelemetryWallMs) {
        bootLongTaskCount += 1;
        if (dur > bootMaxLongTaskMs) {
          bootMaxLongTaskMs = dur;
        }
      } else if (measuredStartWallMs !== null) {
        const afterMeasureStart =
          startTime >= measuredStartWallMs - 2 ||
          (endTime > measuredStartWallMs &&
            endTime - measuredStartWallMs >= Math.max(10, dur * 0.5));
        const afterWarmupResume =
          warmupResumeWallMs === null ||
          startTime >= warmupResumeWallMs ||
          (endTime > warmupResumeWallMs &&
            endTime - warmupResumeWallMs >= Math.max(10, dur * 0.5));
        if (afterMeasureStart && afterWarmupResume) {
          const combatWin = findCombatWindowForLongTask(startTime, dur);
          if (combatWin !== null) {
            combatLongTaskCount += 1;
            if (dur > combatMaxLongTaskMs) {
              combatMaxLongTaskMs = dur;
            }
            if (combatLongTasks.length < 50) {
              combatLongTasks.push({
                startMs: round2(startTime),
                durationMs: round2(dur),
                frame: combatWin.frame,
                tide: combatWin.tide,
                phase: 'combat',
              });
            }
          }
        }
      }
    }
  }

  // Long-task observer gated against post-finish / screenshot pauses / warmup, split into Boot vs Combat.
  // [R25-3.3 / R31-4 / R33-4] Buffer raw entries in zero-GC TypedArrays and classify at __playtestGetResult()
  // so live inter-combat-frame stalls delivered before Frame N+1 completes are never silently discarded.
  try {
    if (typeof PerformanceObserver === 'function') {
      longTaskObserver = new PerformanceObserver((list) => {
        bufferLongTaskEntries(list.getEntries());
      });
      longTaskObserver.observe({ type: 'longtask', buffered: true });
    }
  } catch {
    // Ignore if longtask observer is unavailable
  }

  // Invalidate cached canvas rect on viewport resize or canvas CSS reflow
  window.addEventListener('resize', () => {
    cachedCanvasRect = null;
  });

  function isValidCanvasRect(rect) {
    return (
      rect != null &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.top) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0
    );
  }

  function getCachedCanvasAndRect() {
    if (!cachedCanvasEl || !cachedCanvasEl.isConnected) {
      if (cachedCanvasResizeObserver) {
        try {
          cachedCanvasResizeObserver.disconnect();
        } catch {
          // Ignore disconnect errors
        }
        cachedCanvasResizeObserver = null;
      }
      cachedCanvasEl =
        document.querySelector('#app canvas') || document.querySelector('canvas');
      cachedCanvasRect = null;
      if (cachedCanvasEl && typeof ResizeObserver === 'function') {
        try {
          cachedCanvasResizeObserver = new ResizeObserver(() => {
            cachedCanvasRect = null;
          });
          cachedCanvasResizeObserver.observe(cachedCanvasEl);
        } catch {
          cachedCanvasResizeObserver = null;
        }
      }
    }
    if (!cachedCanvasEl) {
      return { canvas: null, rect: null };
    }
    if (!isValidCanvasRect(cachedCanvasRect)) {
      cachedCanvasRect = cachedCanvasEl.getBoundingClientRect();
    }
    return { canvas: cachedCanvasEl, rect: cachedCanvasRect };
  }

  function normalizeBridgeTide(rawTide) {
    if (typeof rawTide === 'number' && Number.isSafeInteger(rawTide) && rawTide >= 1) {
      return rawTide;
    }
    if (typeof lastTide === 'number' && Number.isSafeInteger(lastTide) && lastTide >= 1) {
      return lastTide;
    }
    return fallbackStartTide;
  }

  function normalizeThrottleTierOrNull(raw) {
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 3
      ? raw === 0
        ? 0
        : raw
      : null;
  }

  function notifyHost(payload) {
    if (typeof window.__playtestNotify === 'function') {
      try {
        window.__playtestNotify(JSON.stringify(payload));
      } catch {
        // Ignore bridge errors
      }
    }
  }

  function emitDoneOnce(t) {
    if (doneNotified) {
      return;
    }
    doneNotified = true;
    notifyHost({
      type: 'done',
      outcome,
      frame: renderedFrames,
      tick: t ? t.tick : 0,
      tide: normalizeBridgeTide(t ? t.tide : null),
      phase: t ? t.phase : 'defeat',
    });
  }

  function dispatchKeyTap(key, code, keyCode) {
    const makeEv = (type) => {
      const ev = new KeyboardEvent(type, {
        key,
        code,
        keyCode,
        which: keyCode,
        bubbles: true,
        cancelable: true,
        repeat: false,
      });
      if (ev.keyCode !== keyCode) {
        Object.defineProperty(ev, 'keyCode', { value: keyCode });
      }
      if (ev.which !== keyCode) {
        Object.defineProperty(ev, 'which', { value: keyCode });
      }
      return ev;
    };
    window.dispatchEvent(makeEv('keydown'));
    window.dispatchEvent(makeEv('keyup'));
  }

  function dispatchMouse(canvas, type, clientX, clientY, button, buttons) {
    canvas.dispatchEvent(
      new MouseEvent(type, {
        clientX,
        clientY,
        button,
        buttons,
        bubbles: true,
        cancelable: true,
        view: window,
      }),
    );
  }

  function releaseRightMouse(canvas) {
    if (rightMouseHeld && canvas) {
      dispatchMouse(canvas, 'mouseup', lastClientX, lastClientY, 2, 0);
      rightMouseHeld = false;
    }
  }

  function clampNumber(val, min, max) {
    if (!Number.isFinite(val)) return min;
    if (val < min) return min;
    if (val > max) return max;
    return val;
  }

  function simToClientPoint(rect, simX, simY) {
    const clientX = rect.left + (simX / WORLD_WIDTH) * rect.width;
    const clientY = rect.top + (simY / WORLD_HEIGHT) * rect.height;
    const scrollX =
      typeof window.scrollX === 'number' && Number.isFinite(window.scrollX) ? window.scrollX : 0;
    const scrollY =
      typeof window.scrollY === 'number' && Number.isFinite(window.scrollY) ? window.scrollY : 0;
    return {
      clientX,
      clientY,
      pageX: clientX + scrollX,
      pageY: clientY + scrollY,
      screenX: clientX,
      screenY: clientY,
    };
  }

  function createTouchObject(identifier, target, pt) {
    const init = {
      identifier,
      target,
      clientX: pt.clientX,
      clientY: pt.clientY,
      pageX: pt.pageX,
      pageY: pt.pageY,
      screenX: pt.screenX,
      screenY: pt.screenY,
      radiusX: 1,
      radiusY: 1,
      rotationAngle: 0,
      force: 1,
    };
    const TouchCtor =
      typeof window.Touch === 'function'
        ? window.Touch
        : typeof Touch === 'function'
          ? Touch
          : null;
    if (TouchCtor !== null) {
      try {
        return new TouchCtor(init);
      } catch {
        // Fall back to plain W3C Touch-compatible object in restricted mock environments
      }
    }
    return init;
  }

  function createTouchEventObject(type, target, touches, targetTouches, changedTouches) {
    const TouchEventCtor =
      typeof window.TouchEvent === 'function'
        ? window.TouchEvent
        : typeof TouchEvent === 'function'
          ? TouchEvent
          : null;
    if (TouchEventCtor !== null) {
      try {
        return new TouchEventCtor(type, {
          touches,
          targetTouches,
          changedTouches,
          bubbles: true,
          cancelable: true,
          view: window,
        });
      } catch {
        // Fall back to Event with touch lists in restricted mock environments
      }
    }
    const EventCtor =
      typeof window.Event === 'function'
        ? window.Event
        : typeof Event === 'function'
          ? Event
          : null;
    if (EventCtor !== null) {
      const ev = new EventCtor(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'touches', { value: touches, configurable: true });
      Object.defineProperty(ev, 'targetTouches', { value: targetTouches, configurable: true });
      Object.defineProperty(ev, 'changedTouches', { value: changedTouches, configurable: true });
      return ev;
    }
    return {
      type,
      target,
      bubbles: true,
      cancelable: true,
      touches,
      targetTouches,
      changedTouches,
      preventDefault: function noopPreventDefault() {},
    };
  }

  function dispatchTouchEvent(canvas, type, changedList) {
    if (!canvas) {
      return;
    }
    const allTouches = Array.from(activeTouches.values());
    const targetTouches = [];
    for (let i = 0; i < allTouches.length; i += 1) {
      if (allTouches[i].target === canvas) {
        targetTouches.push(allTouches[i]);
      }
    }
    const ev = createTouchEventObject(type, canvas, allTouches, targetTouches, changedList);
    canvas.dispatchEvent(ev);
  }

  function hasFiniteTouchCoords(pt) {
    return (
      pt != null &&
      Number.isFinite(pt.clientX) &&
      Number.isFinite(pt.clientY) &&
      Number.isFinite(pt.pageX) &&
      Number.isFinite(pt.pageY) &&
      Number.isFinite(pt.screenX) &&
      Number.isFinite(pt.screenY)
    );
  }

  function touchStart(canvas, rect, identifier, simX, simY, simTick, turretOverheated) {
    if (
      !canvas ||
      !isValidCanvasRect(rect) ||
      !Number.isFinite(simX) ||
      !Number.isFinite(simY)
    ) {
      return false;
    }
    const pt = simToClientPoint(rect, simX, simY);
    if (!hasFiniteTouchCoords(pt)) {
      return false;
    }
    const touch = createTouchObject(identifier, canvas, pt);
    activeTouches.set(identifier, touch);
    activeTouchSimCoords.set(identifier, { simX, simY });
    if (identifier === TOUCH_COOL_ID) {
      aimTouchStartSimTick = -1;
      aimTouchStartRenderedFrame = -1;
    } else if (identifier === TOUCH_AIM_ID) {
      if (!activeTouches.has(TOUCH_COOL_ID) && !turretOverheated) {
        aimTouchStartSimTick =
          typeof simTick === 'number' && Number.isFinite(simTick) ? simTick : -1;
        aimTouchStartRenderedFrame = renderedFrames;
      } else {
        aimTouchStartSimTick = -1;
        aimTouchStartRenderedFrame = -1;
      }
    }
    dispatchTouchEvent(canvas, 'touchstart', [touch]);
    return true;
  }

  function touchMove(canvas, rect, identifier, simX, simY, simTick, turretOverheated) {
    if (
      !canvas ||
      !isValidCanvasRect(rect) ||
      !Number.isFinite(simX) ||
      !Number.isFinite(simY)
    ) {
      return false;
    }
    if (!activeTouches.has(identifier)) {
      return touchStart(canvas, rect, identifier, simX, simY, simTick, turretOverheated);
    }
    const pt = simToClientPoint(rect, simX, simY);
    if (!hasFiniteTouchCoords(pt)) {
      return false;
    }
    const touch = createTouchObject(identifier, canvas, pt);
    activeTouches.set(identifier, touch);
    activeTouchSimCoords.set(identifier, { simX, simY });
    dispatchTouchEvent(canvas, 'touchmove', [touch]);
    return true;
  }

  function touchEnd(canvas, rect, identifier, simX, simY) {
    if (identifier === TOUCH_AIM_ID) {
      aimTouchStartSimTick = -1;
      aimTouchStartRenderedFrame = -1;
    }
    const prev = activeTouches.get(identifier);
    const prevSim = activeTouchSimCoords.get(identifier);
    if (!prev) {
      activeTouchSimCoords.delete(identifier);
      return false;
    }
    activeTouches.delete(identifier);
    activeTouchSimCoords.delete(identifier);
    const target = canvas || prev.target;
    if (!target) {
      return false;
    }
    let endSimX = simX;
    let endSimY = simY;
    if (!Number.isFinite(endSimX) || !Number.isFinite(endSimY)) {
      if (prevSim && Number.isFinite(prevSim.simX) && Number.isFinite(prevSim.simY)) {
        endSimX = prevSim.simX;
        endSimY = prevSim.simY;
      } else {
        endSimX = Number.NaN;
        endSimY = Number.NaN;
      }
    }
    let endedTouch = null;
    if (isValidCanvasRect(rect) && Number.isFinite(endSimX) && Number.isFinite(endSimY)) {
      const pt = simToClientPoint(rect, endSimX, endSimY);
      if (hasFiniteTouchCoords(pt)) {
        endedTouch = createTouchObject(identifier, target, pt);
      }
    }
    if (endedTouch === null && hasFiniteTouchCoords(prev)) {
      endedTouch = prev;
    }
    if (endedTouch === null) {
      return false;
    }
    dispatchTouchEvent(target, 'touchend', [endedTouch]);
    return true;
  }

  function touchTap(canvas, rect, identifier, simX, simY) {
    if (!touchStart(canvas, rect, identifier, simX, simY)) {
      return false;
    }
    return touchEnd(canvas, rect, identifier, simX, simY);
  }

  function releaseAllTouches(canvas) {
    aimTouchStartSimTick = -1;
    aimTouchStartRenderedFrame = -1;
    if (activeTouches.size === 0) {
      return;
    }
    const releaseOrder = [TOUCH_UI_ID, TOUCH_COOL_ID, TOUCH_AIM_ID];
    for (let i = 0; i < releaseOrder.length; i += 1) {
      const id = releaseOrder[i];
      if (activeTouches.has(id)) {
        touchEnd(canvas, null, id, Number.NaN, Number.NaN);
      }
    }
    if (activeTouches.size > 0) {
      const remaining = Array.from(activeTouches.keys());
      for (let i = 0; i < remaining.length; i += 1) {
        touchEnd(canvas, null, remaining[i], Number.NaN, Number.NaN);
      }
    }
  }

  function releaseCombatControls(canvas) {
    emptyRoadHoldLatched = false;
    botController.lastHoldFire = false;
    botController.filamentAnchorX = -1;
    botController.filamentAnchorY = -1;
    botController.filamentAnchorTick = -1000;
    botController.pendingAimHitX = -1;
    botController.pendingAimHitY = -1;
    botController.lastAimHitX = -1;
    botController.lastAimHitY = -1;
    botController.railCorridorCommittedSide = 0;
    botController.bulwarkSlamCycleActive = false;
    botController.bulwarkSlamHoldStartTick = -1000;
    botController.bulwarkSlamCooldownUntilTick = -1000;
    botController.bulwarkReactiveAbsorbedAccum = 0;
    botController.prevBulwarkHadSemicircleTarget = false;
    botController.bulwarkCeaseFireTicks = 0;
    botController.emberHoldFireTicks = 0;
    botController.bulwarkPreReloadEmberTicks = 0;
    botController.bulwarkCycleEmberYieldTicks = -1;
    botController.lastEmberShotTick = -1000;
    botController.lastObservedKills = -1;
    botController.prevCloseDefenseAsherIds = [];
    botController.prevCloseDefenseAsherYs = [];
    botController.weldDroneBarrierGrantedInTide = 0;
    botController.weldDroneHullRepairedInTide = 0;
    botController.lastLiveTurretHp = -1;
    aimTouchStartSimTick = -1;
    aimTouchStartRenderedFrame = -1;
    if (IS_MOBILE) {
      releaseAllTouches(canvas);
    } else {
      releaseRightMouse(canvas);
    }
  }

  function buildUpgradeDraftKey(t) {
    let key = String(t.tide) + ':' + String(t.tick) + ':' + String(t.activeDraftKind ?? '');
    if (Array.isArray(t.upgradeChoices)) {
      for (let i = 0; i < t.upgradeChoices.length; i += 1) {
        const c = t.upgradeChoices[i];
        if (c && typeof c.id === 'string' && c.id.length > 0) {
          key += ':' + c.id;
        }
      }
    }
    return key;
  }

  function applyBotPolicy(t) {
    pendingThrottleAction = null;
    if (cfg.mode !== 'normal' || !t) {
      return;
    }
    const { canvas, rect } = getCachedCanvasAndRect();
    const isWarmupFrame = renderedFrames < cfg.warmupFrames;

    if (t.phase === 'upgrade') {
      releaseCombatControls(canvas);
      // [R101-2] Never initiate or record upgrade picks during unmeasured warmup or post-end
      // settlement linger frames; reset upgradePhaseElapsedMs so active measured frames always
      // observe and record offeredCardIds/unrecognizedOfferedCardIds before a pick executes.
      if (isWarmupFrame || inEndPhase) {
        upgradePhaseElapsedMs = 0;
        pendingUpgradePick = null;
        return;
      }
      upgradePhaseElapsedMs += VIRTUAL_STEP_MS;

      if (upgradePhaseElapsedMs >= 300 && pendingUpgradePick === null) {
        if (IS_MOBILE && (!canvas || !isValidCanvasRect(rect))) {
          return;
        }
        const choices = Array.isArray(t.upgradeChoices) ? t.upgradeChoices : [];
        const slotIndex = botPolicy.selectUpgradeChoiceIndex(cfg.policy, cfg.turretId, choices, {
          hp: typeof t.hp === 'number' ? t.hp : null,
          maxHp: typeof t.maxHp === 'number' ? t.maxHp : null,
          tide: t.tide,
          appliedCardIds,
        });
        const safeSlot = Math.max(0, Math.min(3, Math.trunc(slotIndex)));
        const chosen = choices[safeSlot];
        pendingUpgradePick = {
          frame: renderedFrames,
          tick: t.tick,
          tide: t.tide,
          slotIndex: safeSlot,
          draftKind: t.activeDraftKind ?? (chosen && chosen.kind ? chosen.kind : null),
          cardId: chosen && typeof chosen.id === 'string' ? chosen.id : null,
          cardName: chosen && typeof chosen.name === 'string' ? chosen.name : null,
          draftKey: buildUpgradeDraftKey(t),
          appliedCount: Array.isArray(t.appliedUpgrades)
            ? t.appliedUpgrades.length
            : appliedCardIds.length,
        };
        if (IS_MOBILE) {
          const cardLayout =
            choices.length >= 4
              ? TOUCH_LAYOUT.upgradeCardCompact
              : TOUCH_LAYOUT.upgradeCardStandard;
          const cardCenterX = TOUCH_LAYOUT.upgradeCardCenterX;
          const cardCenterY =
            cardLayout.startY +
            safeSlot * (cardLayout.cardH + cardLayout.gap) +
            cardLayout.cardH * 0.5;
          touchTap(canvas, rect, TOUCH_UI_ID, cardCenterX, cardCenterY);
        } else {
          const digit = String(safeSlot + 1);
          dispatchKeyTap(digit, 'Digit' + digit, 49 + safeSlot);
        }
      }
      return;
    }

    upgradePhaseElapsedMs = 0;
    pendingUpgradePick = null;

    if (t.phase !== 'combat') {
      releaseCombatControls(canvas);
      return;
    }

    const idleTicksSinceShot =
      botController.lastShotTick >= 0 && t.tick >= botController.lastShotTick
        ? t.tick - botController.lastShotTick
        : typeof t.tick === 'number' && Number.isFinite(t.tick) && t.tick >= 0
          ? t.tick
          : 0;
    const liveAimHeatRatio =
      t.turret &&
      typeof t.turret.heat === 'number' &&
      Number.isFinite(t.turret.heat) &&
      typeof t.turret.maxHeat === 'number' &&
      Number.isFinite(t.turret.maxHeat) &&
      t.turret.maxHeat > 0
        ? t.turret.heat / t.turret.maxHeat
        : null;
    const aimDecision = botPolicy.decideAim(
      cfg.policy,
      cfg.turretId,
      Array.isArray(t.ashers) ? t.ashers : [],
      appliedCardIds,
      Boolean(t.turret && t.turret.inRedlineZone && !t.turret.overheated),
      idleTicksSinceShot,
      botController,
      t.turret && typeof t.turret.shotsFired === 'number' ? t.turret.shotsFired : null,
      liveAimHeatRatio,
    );

    const throttleDecision = botPolicy.decideThrottleAction(
      cfg.policy,
      cfg.turretId,
      {
        tick: t.tick,
        tide: t.tide,
        ticksPerFrame: SAFE_TICKS_PER_FRAME,
        // [R101-1] browser-harness dispatches mousedown/touchstart synchronously BEFORE
        // Phaser runs AshtideScene.update() in the same rAF frame (0-frame holdFire lag).
        holdFireInputLagFrames: 0,
        hitstopMs: typeof t.hitstopMs === 'number' ? t.hitstopMs : 0,
        kills: typeof t.kills === 'number' ? t.kills : undefined,
        hp: typeof t.hp === 'number' ? t.hp : null,
        maxHp: typeof t.maxHp === 'number' ? t.maxHp : null,
        // [R38-2] Do not report engageable while aim holds fire (e.g. mawbore out of shotgun range)
        hasEngageable: aimDecision.hasEngageable && !aimDecision.holdFire,
        aimHoldFire: Boolean(aimDecision.holdFire),
        aimX: aimDecision.aimX,
        aimY: aimDecision.aimY,
        ashers: Array.isArray(t.ashers) ? t.ashers : [],
        turret: t.turret ?? null,
      },
      botController,
      appliedCardIds,
    );

    const wantHoldFire = Boolean(aimDecision.holdFire || throttleDecision.holdFire);

    // [R74-7 / R77-1 / R83-1 / R85-4] Shared Desktop + Mobile empty-road cooling posture:
    // AshtideScene.computeHoldFire() auto-halts firing on an empty road via hasEngageableAsher()
    // once fireInputBufferMs is inactive, while emptyRoadHold explicitly holds Desktop (RMB) /
    // Mobile (TOUCH_COOL_ID=2) during spawn gaps / tide start / invulnerable Boss walk-in to flush
    // residual fireInputBufferMs shots and keep a consistent manual-cool posture for warm/near-overheat
    // barrels and active cooling/stance cards (#07/#21/#22/#25/#26/#49). Strictly gated by hasValidHeat
    // (malformed maxHeat <= 0 / NaN / Infinity never latches even with special cards), with next-shot
    // overheat headroom, cooling hysteresis (latch >= 0.68 / unlatch <= 0.56), and lastHoldFire sync.
    let emptyRoadHold = false;
    if (
      cfg.policy === 'tactical' &&
      !aimDecision.hasEngageable &&
      !inEndPhase &&
      !(t.turret && t.turret.overheated)
    ) {
      const hasValidHeat = Boolean(
        t.turret &&
          typeof t.turret.heat === 'number' &&
          Number.isFinite(t.turret.heat) &&
          typeof t.turret.maxHeat === 'number' &&
          Number.isFinite(t.turret.maxHeat) &&
          t.turret.maxHeat > 0,
      );
      const heatRatio = hasValidHeat ? t.turret.heat / t.turret.maxHeat : 0;
      let hasSpecialCard = false;
      for (let i = 0; i < appliedCardIds.length; i += 1) {
        const cid = appliedCardIds[i];
        if (
          cid === 'chassis-redline-governor' ||
          cid === 'chassis-cold-bore-chamber' ||
          cid === 'chassis-cryo-inversion-core' ||
          cid === 'chassis-gearshift-surge' ||
          cid === 'survival-aegis-discharge' ||
          cid === 'chassis-slag-bleed-cooler' ||
          cid === 'survival-kinetic-bulwark-slam'
        ) {
          hasSpecialCard = true;
          break;
        }
      }
      let nextShotThreat = false;
      if (
        hasValidHeat &&
        !hasSpecialCard &&
        heatRatio < 0.68 &&
        typeof botPolicy.computeEffectiveHeatPerShot === 'function'
      ) {
        let ashencrownForm = 0;
        if (Array.isArray(t.ashers)) {
          for (let i = 0; i < t.ashers.length; i += 1) {
            const a = t.ashers[i];
            if (
              a &&
              a.isBoss &&
              a.hp > 0 &&
              a.kind === 'tidebringer-ashencrown' &&
              typeof a.formIndex === 'number' &&
              Number.isFinite(a.formIndex)
            ) {
              ashencrownForm = a.formIndex;
              break;
            }
          }
        }
        const rawTier =
          typeof t.turret.throttleTier === 'number' && Number.isFinite(t.turret.throttleTier)
            ? Math.max(0, Math.min(3, Math.trunc(t.turret.throttleTier)))
            : 1;
        const tierHeatMult =
          Array.isArray(botPolicy.TIER_HEAT_MULT) &&
          typeof botPolicy.TIER_HEAT_MULT[rawTier] === 'number' &&
          Number.isFinite(botPolicy.TIER_HEAT_MULT[rawTier])
            ? botPolicy.TIER_HEAT_MULT[rawTier]
            : 1.0;
        const ventBarrierHp =
          typeof t.turret.ventBarrierHp === 'number' && Number.isFinite(t.turret.ventBarrierHp)
            ? t.turret.ventBarrierHp
            : null;
        const effHeat = botPolicy.computeEffectiveHeatPerShot(
          cfg.turretId,
          appliedCardIds,
          typeof t.hp === 'number' ? t.hp : null,
          typeof t.maxHp === 'number' ? t.maxHp : null,
          ashencrownForm,
          heatRatio,
          undefined,
          true,
          ventBarrierHp,
        );
        if (typeof effHeat === 'number' && Number.isFinite(effHeat) && effHeat > 0) {
          const nextShotRatio = (effHeat * tierHeatMult) / t.turret.maxHeat;
          // Without #22 chassis-redline-governor (handled via hasSpecialCard above), overheat cap is 1.0.
          nextShotThreat = heatRatio + nextShotRatio >= 1.0 - 0.04;
        }
      }
      if (hasValidHeat && (hasSpecialCard || heatRatio >= 0.68 || nextShotThreat)) {
        emptyRoadHoldLatched = true;
      } else if (emptyRoadHoldLatched && hasValidHeat && heatRatio > 0.56) {
        emptyRoadHoldLatched = true;
      } else {
        emptyRoadHoldLatched = false;
      }
      emptyRoadHold = emptyRoadHoldLatched;
    } else {
      emptyRoadHoldLatched = false;
    }
    const effectiveWantHoldFire = wantHoldFire || emptyRoadHold;

    if (IS_MOBILE) {
      const hasValidRect = Boolean(canvas && isValidCanvasRect(rect));
      const currentSimTick =
        typeof t.tick === 'number' && Number.isFinite(t.tick) ? t.tick : Number.NaN;
      const isTurretOverheated = Boolean(t.turret && t.turret.overheated);
      if (isTurretOverheated) {
        aimTouchStartSimTick = -1;
        aimTouchStartRenderedFrame = -1;
      }

      // Press COOL_ID=2 before AIM_ID=1 when cooling is already required on initial finger press
      // so AshtideScene immediately sees manualCoolPause=true (no fireInputBufferMs or misfire click).
      // Release a prior frame's COOL_ID=2 hold before starting/updating AIM_ID=1 when cooling is no
      // longer needed (including releasing a >=1-frame empty-road fire-buffer flush started on frame N-1).
      if (effectiveWantHoldFire && !activeTouches.has(TOUCH_COOL_ID) && hasValidRect) {
        touchStart(canvas, rect, TOUCH_COOL_ID, TOUCH_LAYOUT.coolPadX, TOUCH_LAYOUT.coolPadY);
      } else if (!effectiveWantHoldFire && activeTouches.has(TOUCH_COOL_ID)) {
        touchEnd(
          canvas,
          hasValidRect ? rect : null,
          TOUCH_COOL_ID,
          TOUCH_LAYOUT.coolPadX,
          TOUCH_LAYOUT.coolPadY,
        );
      }

      if (aimDecision.hasEngageable) {
        if (hasValidRect) {
          const aimRawX = clampNumber(
            aimDecision.aimX,
            TOUCH_LAYOUT.aimRawMinX,
            TOUCH_LAYOUT.aimRawMaxX,
          );
          const aimRawY = clampNumber(
            aimDecision.aimY - TOUCH_LAYOUT.aimOffsetY,
            TOUCH_LAYOUT.aimRawMinY + AIM_RAW_Y_EDGE_INSET,
            TOUCH_LAYOUT.aimRawMaxY - AIM_RAW_Y_EDGE_INSET,
          );
          if (activeTouches.has(TOUCH_AIM_ID)) {
            touchMove(
              canvas,
              rect,
              TOUCH_AIM_ID,
              aimRawX,
              aimRawY,
              currentSimTick,
              isTurretOverheated,
            );
          } else {
            touchStart(
              canvas,
              rect,
              TOUCH_AIM_ID,
              aimRawX,
              aimRawY,
              currentSimTick,
              isTurretOverheated,
            );
          }
        }
      } else if (activeTouches.has(TOUCH_AIM_ID)) {
        // [R67-2 / R78-5] AshtideScene writes 120ms (~7.2 active 60Hz sim ticks, frozen during hitstop)
        // fireInputBufferMs on touchstart when Cool Pad is not held and turret is not overheated, and
        // does not clear it on normal touchend. Hold Cool Pad across >=1 full frame (touchstart on
        // frame N, touchend on frame N+1 once no longer needed) instead of a 0 ms same-frame
        // touchstart+touchend macro so slow-firing turrets flush the buffer via a human-feasible press.
        const hasSimTickWindow =
          aimTouchStartSimTick >= 0 &&
          Number.isFinite(currentSimTick) &&
          currentSimTick >= aimTouchStartSimTick;
        const withinFireBufferWindow = hasSimTickWindow
          ? currentSimTick - aimTouchStartSimTick <= AIM_FIRE_BUFFER_FLUSH_MAX_TICKS
          : aimTouchStartRenderedFrame >= 0 &&
            renderedFrames - aimTouchStartRenderedFrame <= AIM_FIRE_BUFFER_FLUSH_MAX_TICKS;
        const shouldFlushFireBuffer =
          !isTurretOverheated &&
          !activeTouches.has(TOUCH_COOL_ID) &&
          hasValidRect &&
          withinFireBufferWindow;
        touchEnd(canvas, hasValidRect ? rect : null, TOUCH_AIM_ID, Number.NaN, Number.NaN);
        if (shouldFlushFireBuffer) {
          touchStart(canvas, rect, TOUCH_COOL_ID, TOUCH_LAYOUT.coolPadX, TOUCH_LAYOUT.coolPadY);
        }
      }

      if (hasValidRect) {
        if (throttleDecision.action === 'down') {
          if (
            touchTap(
              canvas,
              rect,
              TOUCH_UI_ID,
              TOUCH_LAYOUT.throttleDownX,
              TOUCH_LAYOUT.throttleDownY,
            ) &&
            !isWarmupFrame
          ) {
            pendingThrottleAction = 'down';
          }
        } else if (throttleDecision.action === 'up') {
          if (
            touchTap(
              canvas,
              rect,
              TOUCH_UI_ID,
              TOUCH_LAYOUT.throttleUpX,
              TOUCH_LAYOUT.throttleUpY,
            ) &&
            !isWarmupFrame
          ) {
            pendingThrottleAction = 'up';
          }
        }
      }
      // [R79-4a / R85-4] Sync Mobile explicit manual-cool state strictly with Cool Pad:
      // AshtideScene.computeHoldFire() auto-halts on an empty road via hasEngageableAsher() once
      // fireInputBufferMs expires, while holding COOL_ID=2 guarantees active manual-cool posture
      // across residual fireInputBufferMs and sensitive-card cooling/stance windows.
      botController.lastHoldFire = activeTouches.has(TOUCH_COOL_ID);
      return;
    }

    if (canvas && isValidCanvasRect(rect)) {
      const clientX = rect.left + (aimDecision.aimX / WORLD_WIDTH) * rect.width;
      const clientY = rect.top + (aimDecision.aimY / WORLD_HEIGHT) * rect.height;
      lastClientX = clientX;
      lastClientY = clientY;

      dispatchMouse(canvas, 'mousemove', clientX, clientY, 0, rightMouseHeld ? 2 : 0);

      if (effectiveWantHoldFire && !rightMouseHeld) {
        dispatchMouse(canvas, 'mousedown', clientX, clientY, 2, 2);
        rightMouseHeld = true;
      } else if (!effectiveWantHoldFire && rightMouseHeld) {
        dispatchMouse(canvas, 'mouseup', clientX, clientY, 2, 0);
        rightMouseHeld = false;
      }
    }
    botController.lastHoldFire = rightMouseHeld;

    if (throttleDecision.action === 'down') {
      dispatchKeyTap('q', 'KeyQ', 81);
      if (!isWarmupFrame) {
        pendingThrottleAction = 'down';
      }
    } else if (throttleDecision.action === 'up') {
      dispatchKeyTap('e', 'KeyE', 69);
      if (!isWarmupFrame) {
        pendingThrottleAction = 'up';
      }
    }
  }

  function readHeapUsedMb() {
    const mem = window.performance && window.performance.memory;
    if (mem && Number.isFinite(mem.usedJSHeapSize)) {
      return Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 100) / 100;
    }
    return null;
  }

  function recordHeapSampleAt(frameStamp, mb) {
    if (mb === null || lastHeapSampleFrame === frameStamp) {
      return;
    }
    heapSamplesMb.push(mb);
    heapTimeline.push({ frame: frameStamp, usedMb: mb });
    lastHeapSampleFrame = frameStamp;
  }

  function sampleHeapIfDue(force) {
    if (!force && (measuredFrames <= 0 || measuredFrames % 60 !== 0)) {
      return;
    }
    if (lastHeapSampleFrame === renderedFrames) {
      return;
    }
    const mb = readHeapUsedMb();
    if (mb !== null) {
      recordHeapSampleAt(renderedFrames, mb);
    }
  }

  function requestScreenshotPause(key, t) {
    const pauseNow = realPerfNow();
    screenshotPauseWindows.push({ start: pauseNow, end: null });
    if (!finished && !inEndPhase && measuredStartWallMs !== null) {
      screenshotPauseStartMs = pauseNow;
    }
    const pauseInfo = {
      key,
      frame: renderedFrames,
      tick: t.tick,
      tide: normalizeBridgeTide(t ? t.tide : null),
      phase: t.phase,
    };
    pausedForScreenshot = pauseInfo;
    // [R76-2] Cancel the stale onRealRaf scheduled by Phaser during batch execution
    // before queueing the post-paint screenshot notification rAF, and track its handle
    // so terminal teardown or premature resume cancels it cleanly.
    cancelScheduledNativeRaf();
    cancelPendingScreenshotNotifyRaf();
    screenshotNotifyRafHandle = realRaf(() => {
      if (pausedForScreenshot !== pauseInfo) {
        return;
      }
      screenshotNotifyRafHandle = null;
      notifyHost({
        type: 'screenshot',
        key: pauseInfo.key,
        frame: pauseInfo.frame,
        tick: pauseInfo.tick,
        tide: pauseInfo.tide,
        phase: pauseInfo.phase,
      });
    });
  }

  function getOrCreateTideTimeline(tide, tick, hp) {
    let entry = tideTimelineMap.get(tide);
    if (!entry) {
      entry = {
        tide,
        startTick: tick,
        endTick: tick,
        hpStart: hp,
        hpEnd: hp,
        hpLost: 0,
        prevHp: hp,
        killsInTide: 0,
        overheatsInTide: 0,
        peakConcurrent: 0,
        combatFrames: 0,
        redlineFrames: 0,
        overheatedFrames: 0,
        throttleTierFrames: [0, 0, 0, 0],
      };
      tideTimelineMap.set(tide, entry);
    }
    return entry;
  }

  const GENERIC_BOSS_TITLE = '执潮者';
  function isSpecificBossName(name) {
    return typeof name === 'string' && name.length > 0 && name !== GENERIC_BOSS_TITLE;
  }

  function isEligibleMeasuredDefeatAsher(a, allowBossForDefeat, filterToSeenAshers) {
    if (!a || !(a.hp > 0)) {
      return false;
    }
    if (a.isBoss) {
      // [R114-2B] Unify buildDeathContext, hasMeasuredDefeatAshers, and defeat-frame Boss closure:
      // once this tide already has a measured undefeated bossEncounterMap entry (including one
      // created via boss.barVisible before boss.id entered seenAsherIds), any live Boss entity on
      // the defeat frame belongs to that encounter even if its id has not yet entered seenAsherIds.
      return allowBossForDefeat;
    }
    if (filterToSeenAshers) {
      return typeof a.id === 'number' && Number.isFinite(a.id) && seenAsherIds.has(a.id);
    }
    return true;
  }

  function resolveEncounterBossKind(tide, bossName) {
    const recorded = bossKindByTide.get(tide);
    if (typeof recorded === 'string' && recorded.length > 0) {
      return recorded;
    }
    if (
      typeof bossName === 'string' &&
      bossName.length > 0 &&
      cfg.tidebringerIdByName &&
      Object.prototype.hasOwnProperty.call(cfg.tidebringerIdByName, bossName)
    ) {
      return cfg.tidebringerIdByName[bossName];
    }
    const tideKey = String(tide);
    if (
      cfg.tidebringerIdByTide &&
      Object.prototype.hasOwnProperty.call(cfg.tidebringerIdByTide, tideKey)
    ) {
      return cfg.tidebringerIdByTide[tideKey];
    }
    return 'tidebringer-boss';
  }

  function buildDeathContext(
    sourceT,
    defeatTick,
    defeatTide,
    allowMeasuredEntities,
    filterToSeenAshers,
    preserveUndefeatedEmptyBoss = false,
    outSyncedBossKinds = null,
  ) {
    const defeatEnc = bossEncounterMap.get(defeatTide);
    const allowBossForDefeat =
      allowMeasuredEntities && bossEncountered && Boolean(defeatEnc && !defeatEnc.defeated);
    const ashers = allowMeasuredEntities && Array.isArray(sourceT.ashers) ? sourceT.ashers : [];
    const alive = [];
    const activeByKind = Object.create(null);
    let bossAsher = null;
    let rawAliveCount = 0;

    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (!a || !(a.hp > 0)) continue;
      rawAliveCount += 1;
      if (!isEligibleMeasuredDefeatAsher(a, allowBossForDefeat, filterToSeenAshers)) {
        continue;
      }
      alive.push(a);
      const kindKey = typeof a.kind === 'string' && a.kind.length > 0 ? a.kind : 'unknown';
      activeByKind[kindKey] = (activeByKind[kindKey] ?? 0) + 1;
      if (a.isBoss && bossAsher === null) {
        bossAsher = a;
      }
    }

    alive.sort((a, b) => {
      if (b.simY !== a.simY) return b.simY - a.simY;
      const aId = typeof a.id === 'number' && Number.isFinite(a.id) ? a.id : 0;
      const bId = typeof b.id === 'number' && Number.isFinite(b.id) ? b.id : 0;
      return aId - bId;
    });

    const nearDefenseLineTop5 = [];
    const limit = Math.min(5, alive.length);
    for (let i = 0; i < limit; i += 1) {
      const a = alive[i];
      nearDefenseLineTop5.push({
        kind: typeof a.kind === 'string' && a.kind.length > 0 ? a.kind : 'unknown',
        simX: round1(a.simX),
        simY: round1(a.simY),
        hp: round1(a.hp),
        shield: round1(a.shield),
      });
    }

    const turret = sourceT.turret;
    const heatRatio =
      turret &&
      typeof turret.maxHeat === 'number' &&
      Number.isFinite(turret.maxHeat) &&
      turret.maxHeat > 0 &&
      typeof turret.heat === 'number' &&
      Number.isFinite(turret.heat)
        ? round4(Math.max(0, turret.heat / turret.maxHeat))
        : 0;
    const bossAlive =
      allowBossForDefeat &&
      (bossAsher !== null ||
        Boolean(sourceT.boss && sourceT.boss.barVisible) ||
        Boolean(preserveUndefeatedEmptyBoss));
    const bossHpRatio = !bossAlive
      ? null
      : bossAsher &&
          typeof bossAsher.maxHp === 'number' &&
          Number.isFinite(bossAsher.maxHp) &&
          bossAsher.maxHp > 0 &&
          typeof bossAsher.hp === 'number' &&
          Number.isFinite(bossAsher.hp)
        ? roundPositiveHpRatio(bossAsher.hp / bossAsher.maxHp)
        : sourceT.boss &&
            sourceT.boss.barVisible &&
            Number.isFinite(sourceT.boss.hpRatio) &&
            sourceT.boss.hpRatio > 0
          ? roundPositiveHpRatio(sourceT.boss.hpRatio)
          : defeatEnc && Number.isFinite(defeatEnc.minHpRatio) && defeatEnc.minHpRatio > 0
            ? roundPositiveHpRatio(defeatEnc.minHpRatio)
            : 0.0001;

    const resolvedDeathBossName = !bossAlive
      ? null
      : isSpecificBossName(defeatEnc && defeatEnc.displayName)
        ? defeatEnc.displayName
        : isSpecificBossName(sourceT.boss && sourceT.boss.displayName)
          ? sourceT.boss.displayName
          : isSpecificBossName(bossAsher && bossAsher.name)
            ? bossAsher.name
            : isSpecificBossName(bossDisplayName)
              ? bossDisplayName
              : GENERIC_BOSS_TITLE;

    let syntheticBossCount = 0;
    if (bossAlive && bossAsher === null && alive.length === 0) {
      const fallbackBossKind = resolveEncounterBossKind(defeatTide, resolvedDeathBossName);
      activeByKind[fallbackBossKind] = (activeByKind[fallbackBossKind] ?? 0) + 1;
      syntheticBossCount = 1;
      if (outSyncedBossKinds) {
        outSyncedBossKinds.add(fallbackBossKind);
      }
    }

    const hordeActiveCount =
      allowMeasuredEntities &&
      (!filterToSeenAshers || (alive.length > 0 && alive.length === rawAliveCount)) &&
      sourceT.horde &&
      Number.isFinite(sourceT.horde.activeCount)
        ? Math.max(0, Math.trunc(sourceT.horde.activeCount))
        : 0;
    const reserveCount =
      allowMeasuredEntities &&
      (!filterToSeenAshers || alive.length > 0 || rawAliveCount === 0) &&
      sourceT.horde &&
      Number.isFinite(sourceT.horde.reserveCount)
        ? Math.max(0, Math.trunc(sourceT.horde.reserveCount))
        : 0;

    return {
      tick: defeatTick,
      tide: defeatTide,
      turretOverheated: Boolean(turret && turret.overheated),
      turretHeatRatio: heatRatio,
      throttleTier:
        turret && typeof turret.throttleTier === 'number' && Number.isFinite(turret.throttleTier)
          ? Math.max(0, Math.min(3, Math.trunc(turret.throttleTier)))
          : 1,
      activeAsherCount: Math.max(alive.length + syntheticBossCount, hordeActiveCount),
      reserveCount,
      activeByKind: { ...activeByKind },
      nearDefenseLineTop5,
      bossAlive,
      bossDisplayName: resolvedDeathBossName,
      bossFormIndex: !bossAlive
        ? 0
        : bossAsher && Number.isFinite(bossAsher.formIndex) && Math.trunc(bossAsher.formIndex) >= 1
          ? Math.trunc(bossAsher.formIndex)
          : sourceT.boss && Number.isFinite(sourceT.boss.formIndex) && Math.trunc(sourceT.boss.formIndex) >= 1
            ? Math.trunc(sourceT.boss.formIndex)
            : defeatEnc && Number.isFinite(defeatEnc.maxFormSeen) && Math.trunc(defeatEnc.maxFormSeen) >= 1
              ? Math.trunc(defeatEnc.maxFormSeen)
              : 1,
      bossHpRatio,
    };
  }

  function syncAppliedUpgrades(t) {
    if (!t || !Array.isArray(t.appliedUpgrades)) {
      return;
    }
    appliedCardIds.length = 0;
    for (let i = 0; i < t.appliedUpgrades.length; i += 1) {
      const id = t.appliedUpgrades[i];
      if (typeof id === 'string' && id.length > 0) {
        appliedCardIds.push(id);
      }
    }
  }

  // [R120-4] Pure reader for AshtideScene live 'accessibility.reducedMotion' with own-property,
  // array, and throwing-getter guards (zero closure mutation so frame-0/warmup snapshots stay pure).
  function readReducedMotionFromTelemetry(t) {
    if (t === null || typeof t !== 'object' || Array.isArray(t)) {
      return null;
    }
    try {
      if (!Object.prototype.hasOwnProperty.call(t, 'accessibility')) {
        return null;
      }
      const a11y = t.accessibility;
      if (
        a11y !== null &&
        typeof a11y === 'object' &&
        !Array.isArray(a11y) &&
        Object.prototype.hasOwnProperty.call(a11y, 'reducedMotion')
      ) {
        const rm = a11y.reducedMotion;
        return typeof rm === 'boolean' ? rm : null;
      }
    } catch {
      // Ignore malformed or throwing telemetry accessibility getters
    }
    return null;
  }

  // [R120-4] Sticky latch for AshtideScene live 'accessibility.reducedMotion' across measured frames
  // so in-game reducedMotion or mid-run flips never slip past post-run matchMedia comparability checks.
  function observeReducedMotionFromTelemetry(t) {
    const rm = readReducedMotionFromTelemetry(t);
    if (rm !== null) {
      observedReducedMotionKnown = true;
      if (rm === true) {
        observedReducedMotionTrue = true;
      }
    }
  }

  function recordPostFrameMetrics(t, isWarmupFrame, wasInEndPhase) {
    const prevOverheated = Boolean(
      lastTelemetry && lastTelemetry.turret && lastTelemetry.turret.overheated,
    );
    lastTelemetry = t;
    lastPhase = t.phase;
    if (typeof t.tide === 'number' && Number.isSafeInteger(t.tide) && t.tide >= 1) {
      lastTide = t.tide;
    }

    if (t.turret && typeof t.turret.id === 'string' && t.turret.id.length > 0) {
      reportedSimTurretId = t.turret.id;
    }
    if (typeof t.stressTargetCount === 'number' && Number.isFinite(t.stressTargetCount)) {
      reportedStressTargetCount = t.stressTargetCount;
    }

    if (t.viewport) {
      if (Number.isFinite(t.viewport.backingWidth)) {
        viewportBackingWidth = t.viewport.backingWidth;
      }
      if (Number.isFinite(t.viewport.backingHeight)) {
        viewportBackingHeight = t.viewport.backingHeight;
      }
      if (Number.isFinite(t.viewport.textResolution)) {
        textResolution = t.viewport.textResolution;
      }
    }

    if (pendingUpgradePick !== null) {
      if (isWarmupFrame || wasInEndPhase) {
        pendingUpgradePick = null;
      } else {
        const currentDraftKey = t.phase === 'upgrade' ? buildUpgradeDraftKey(t) : null;
        const consumed =
          t.phase !== 'upgrade' ||
          t.tick !== pendingUpgradePick.tick ||
          currentDraftKey !== pendingUpgradePick.draftKey ||
          (Array.isArray(t.appliedUpgrades) &&
            t.appliedUpgrades.length > pendingUpgradePick.appliedCount);
        if (consumed) {
          upgradesPicked.push({
            frame: pendingUpgradePick.frame,
            tick: pendingUpgradePick.tick,
            tide: pendingUpgradePick.tide,
            slotIndex: pendingUpgradePick.slotIndex,
            draftKind: pendingUpgradePick.draftKind,
            cardId: pendingUpgradePick.cardId,
            cardName: pendingUpgradePick.cardName,
          });
          if (typeof pendingUpgradePick.cardId === 'string' && pendingUpgradePick.cardId.length > 0) {
            appliedCardIds.push(pendingUpgradePick.cardId);
          }
          if (t.phase === 'upgrade') {
            upgradePhaseElapsedMs = 0;
            lastRecordedDraftKey = null;
          }
        } else {
          // Input lock still active; retry after ~60ms virtual time
          upgradePhaseElapsedMs = 240;
        }
        pendingUpgradePick = null;
      }
    }

    syncAppliedUpgrades(t);

    // [R57-5 / R60-3 / R62-5 / R64-7 / R97-5] Freeze all post-entry settlement linger frames
    // (wasInEndPhase === true) and exclude warmup (renderedFrames <= cfg.warmupFrames) / end-phase
    // frames from active coverage & boss telemetry (seenAshlingKinds, offeredCardIds, bossEncounters,
    // peakConcurrentByTide, observedThrottleChanges, damageOverlapsPeak), while still allowing a
    // post-warmup end-phase entry frame with measured history to close out tideTimeline, lethal
    // overheat, and victory Boss encounter defeat confirmation.
    const isEndPhaseFrame = t.phase === 'victory' || t.phase === 'defeat';
    const isActiveMeasuredFrame = !isWarmupFrame && !isEndPhaseFrame && !wasInEndPhase;
    const hasMeasuredHistory = measuredFrames > 0;

    // [R120-4] Latch live 'accessibility.reducedMotion' during active measured frames and on
    // end-phase entry (including frame-1 / warmup early-defeat with measuredFrames === 0),
    // while freezing post-entry settlement linger frames (wasInEndPhase === true) and
    // excluding non-terminal warmup frames from poisoning full-FX measured runs.
    if (
      (!isWarmupFrame && !wasInEndPhase) ||
      (!wasInEndPhase && isEndPhaseFrame && !hasMeasuredHistory)
    ) {
      observeReducedMotionFromTelemetry(t);
    }

    if (pendingThrottleAction !== null) {
      if (isActiveMeasuredFrame && t.phase === 'combat') {
        if (pendingThrottleAction === 'down') {
          throttleDownCount += 1;
        } else if (pendingThrottleAction === 'up') {
          throttleUpCount += 1;
        }
      }
      pendingThrottleAction = null;
    }

    if (isActiveMeasuredFrame && Array.isArray(t.ashers)) {
      for (let i = 0; i < t.ashers.length; i += 1) {
        const a = t.ashers[i];
        if (!a || typeof a.id !== 'number' || !Number.isFinite(a.id)) {
          continue;
        }
        if (seenAsherIds.has(a.id)) {
          continue;
        }
        seenAsherIds.add(a.id);
        const kindKey = typeof a.kind === 'string' && a.kind.length > 0 ? a.kind : 'unknown';
        seenAshlingKinds[kindKey] = (seenAshlingKinds[kindKey] ?? 0) + 1;
        if (!a.isBoss) {
          seenNonBossAshlingKinds.add(kindKey);
        }
      }
    }

    if (
      isActiveMeasuredFrame &&
      t.phase === 'upgrade' &&
      Array.isArray(t.upgradeChoices) &&
      t.upgradeChoices.length > 0
    ) {
      const draftKey = buildUpgradeDraftKey(t);
      if (draftKey !== lastRecordedDraftKey) {
        lastRecordedDraftKey = draftKey;
        for (let i = 0; i < t.upgradeChoices.length; i += 1) {
          const c = t.upgradeChoices[i];
          if (c && typeof c.id === 'string' && c.id.length > 0) {
            offeredCardIds[c.id] = (offeredCardIds[c.id] ?? 0) + 1;
          }
        }
      }
    } else if (t.phase !== 'upgrade' || !isActiveMeasuredFrame) {
      lastRecordedDraftKey = null;
    }

    const finiteHp = typeof t.hp === 'number' && Number.isFinite(t.hp) ? t.hp : null;
    if (isActiveMeasuredFrame && t.phase === 'combat' && finiteHp !== null && finiteHp > 0) {
      lastPreDefeatTelemetry = t;
    }
    if (!wasInEndPhase && t.phase === 'defeat' && deathContext === null) {
      if (isWarmupFrame || !hasMeasuredHistory) {
        // [R101-2] Warmup or zero-measured-frame defeat: keep deathContext non-null for
        // outcome==='defeat' while excluding unmeasured warmup enemies/Bosses so bossAlive,
        // bossEncountered, bossEncounters, and seenAshlingKinds stay 100% consistent.
        deathContext = buildDeathContext(t, t.tick, t.tide, false, false);
      } else {
        const defeatEncForSource = bossEncounterMap.get(t.tide);
        const allowBossForDefeat =
          bossEncountered && Boolean(defeatEncForSource && !defeatEncForSource.defeated);
        const defeatAshers = Array.isArray(t.ashers) ? t.ashers : [];
        const hasMeasuredDefeatAshers = defeatAshers.some((a) =>
          isEligibleMeasuredDefeatAsher(a, allowBossForDefeat, true),
        );
        const defeatKillDelta =
          Number.isFinite(t.kills) && Number.isFinite(prevKills)
            ? Math.max(0, t.kills - prevKills)
            : 0;
        const sameTidePreDefeat =
          lastPreDefeatTelemetry !== null && lastPreDefeatTelemetry.tide === t.tide
            ? lastPreDefeatTelemetry
            : null;
        let emptyDefeatBossKilled = false;
        if (
          !hasMeasuredDefeatAshers &&
          allowBossForDefeat &&
          !(t.boss && t.boss.barVisible)
        ) {
          // [R114-2A / H3A-R1-1 / H3A-R1-2 / H3A-R1-3] In the real 60Hz engine, 2+ escorts can
          // breach in the same tick (e.g. hp=12 taking 8+8 or aegisReady blocking the first breach
          // before the second kills the turret) or across ticks at tpf=2 and leave sim.ashers
          // without incrementing kills, whereas a Boss never leaves sim.ashers without incrementing
          // kills (run_end resets bossPresentation barVisible/deathFxActive without clearing
          // sim.ashers). Require deterministic boss.deathFxActive OR defeatKillDelta >=
          // Math.max(1, prevBossCount) from sameTidePreDefeat so zero-kill snapshot resets
          // (killDelta === 0) and dual-Boss partial kills (killDelta < prevBossCount) remain
          // blocked while multi-escort breaches never resurrect a killed Boss.
          const bossDeathFxActive = Boolean(t.boss && t.boss.deathFxActive);
          let prevBossCount = 0;
          if (sameTidePreDefeat !== null && Array.isArray(sameTidePreDefeat.ashers)) {
            for (let i = 0; i < sameTidePreDefeat.ashers.length; i += 1) {
              const pa = sameTidePreDefeat.ashers[i];
              if (!pa || !(pa.hp > 0)) continue;
              if (pa.isBoss) {
                prevBossCount += 1;
              }
            }
          }
          const neededKillsForEmptyBossDefeat = Math.max(1, prevBossCount);
          emptyDefeatBossKilled =
            bossDeathFxActive || defeatKillDelta >= neededKillsForEmptyBossDefeat;
        }
        // [H3A-R2-1] When the tide already has an undefeated Boss encounter (e.g. established in
        // same-tide boss_intro after an earlier bossless combat frame), never fall back to a
        // bossless sameTidePreDefeat snapshot; use the defeat frame with preserveUndefeatedEmptyBoss
        // so deathContext.bossAlive stays consistent with bossEncounters[tide].defeated === false.
        const sameTidePreDefeatHasBoss =
          sameTidePreDefeat !== null &&
          (Boolean(sameTidePreDefeat.boss && sameTidePreDefeat.boss.barVisible) ||
            (Array.isArray(sameTidePreDefeat.ashers) &&
              sameTidePreDefeat.ashers.some((a) => Boolean(a && a.isBoss && a.hp > 0))));
        const usableSameTidePreDefeat =
          sameTidePreDefeat !== null && (!allowBossForDefeat || sameTidePreDefeatHasBoss)
            ? sameTidePreDefeat
            : null;
        const useDefeatFrame =
          hasMeasuredDefeatAshers || emptyDefeatBossKilled || usableSameTidePreDefeat === null;
        const ctxSource = useDefeatFrame ? t : usableSameTidePreDefeat;
        const preserveUndefeatedEmptyBoss =
          useDefeatFrame &&
          allowBossForDefeat &&
          !hasMeasuredDefeatAshers &&
          !emptyDefeatBossKilled;
        // [R114-2B] Sync any live Boss entity of an already-measured undefeated encounter into
        // seenAsherIds & seenAshlingKinds (never seenNonBossAshlingKinds) when it first appears
        // on the defeat frame so deathContext.activeByKind stays backed by seenAshlingKinds.
        const defeatBossKinds = new Set();
        if (useDefeatFrame && allowBossForDefeat) {
          for (let i = 0; i < defeatAshers.length; i += 1) {
            const a = defeatAshers[i];
            if (!a || !a.isBoss || !(a.hp > 0)) continue;
            const kindKey = typeof a.kind === 'string' && a.kind.length > 0 ? a.kind : 'unknown';
            defeatBossKinds.add(kindKey);
            if (typeof a.id === 'number' && Number.isFinite(a.id)) {
              if (!seenAsherIds.has(a.id)) {
                seenAsherIds.add(a.id);
                seenAshlingKinds[kindKey] = (seenAshlingKinds[kindKey] ?? 0) + 1;
              }
            } else {
              seenAshlingKinds[kindKey] = (seenAshlingKinds[kindKey] ?? 0) + 1;
            }
          }
        }
        deathContext = buildDeathContext(
          ctxSource,
          t.tick,
          t.tide,
          true,
          useDefeatFrame,
          preserveUndefeatedEmptyBoss,
          defeatBossKinds,
        );
        if (deathContext !== null && defeatBossKinds.size > 0) {
          for (const kindKey of defeatBossKinds) {
            const activeCountForKind = deathContext.activeByKind[kindKey] ?? 0;
            if (activeCountForKind > (seenAshlingKinds[kindKey] ?? 0)) {
              seenAshlingKinds[kindKey] = activeCountForKind;
            }
          }
        }
        // [R109-1 / R112-2 / R114-2] Defeat-entry frames are excluded from isActiveMeasuredFrame, so a same-tick
        // Boss hit, form transition, or simultaneous Boss kill + escort breach captured in deathContext
        // would otherwise violate validateBossAndDeathContextIntegrity against a frozen bossEncounterMap entry.
        if (deathContext !== null && deathContext.bossAlive === true) {
          bossEncountered = true;
          const dcBossName =
            typeof deathContext.bossDisplayName === 'string' &&
            deathContext.bossDisplayName.trim().length > 0
              ? deathContext.bossDisplayName.trim()
              : GENERIC_BOSS_TITLE;
          let enc = bossEncounterMap.get(t.tide);
          if (!enc) {
            enc = {
              tide: t.tide,
              displayName: dcBossName,
              firstSeenTick: t.tick,
              defeatedTick: null,
              defeated: false,
              minHpRatio: 1,
              maxFormSeen: 1,
            };
            bossEncounterMap.set(t.tide, enc);
          } else if (
            (!isSpecificBossName(enc.displayName) && isSpecificBossName(dcBossName)) ||
            typeof enc.displayName !== 'string' ||
            enc.displayName.trim().length === 0
          ) {
            enc.displayName = dcBossName;
          }
          if (
            typeof deathContext.bossHpRatio === 'number' &&
            Number.isFinite(deathContext.bossHpRatio)
          ) {
            const clampedHp = roundPositiveHpRatio(deathContext.bossHpRatio);
            if (clampedHp < enc.minHpRatio) {
              enc.minHpRatio = clampedHp;
            }
          }
          if (
            typeof deathContext.bossFormIndex === 'number' &&
            Number.isFinite(deathContext.bossFormIndex) &&
            Math.trunc(deathContext.bossFormIndex) > enc.maxFormSeen
          ) {
            enc.maxFormSeen = Math.trunc(deathContext.bossFormIndex);
          }
          if (isSpecificBossName(enc.displayName) && !isSpecificBossName(bossDisplayName)) {
            bossDisplayName = enc.displayName;
          } else if (bossDisplayName === null) {
            bossDisplayName = enc.displayName;
          }
        } else if (
          deathContext !== null &&
          deathContext.bossAlive === false &&
          useDefeatFrame &&
          (hasMeasuredDefeatAshers || emptyDefeatBossKilled)
        ) {
          // [R112-2 Case D / R114-2] On defeat, AshtideScene runs bossPresentation.reset() &
          // resetBossDeathFxState(true), clearing barVisible/deathFxActive even when the Boss died
          // on the same tick an escort breached or overheat self-burn fired. Only when useDefeatFrame
          // is true and t.ashers has no eligible live Boss, close out the tide encounter.
          const hasLiveBossInDefeatFrame = defeatAshers.some(
            (a) => Boolean(a && a.isBoss) && isEligibleMeasuredDefeatAsher(a, allowBossForDefeat, true),
          );
          if (!hasLiveBossInDefeatFrame) {
            const enc = bossEncounterMap.get(t.tide);
            if (enc && !enc.defeated) {
              enc.defeated = true;
              enc.defeatedTick = t.tick;
              enc.minHpRatio = 0;
            }
          }
        }
      }
    }

    const activeNow = Math.max(
      t.horde && Number.isFinite(t.horde.activeCount) ? t.horde.activeCount : 0,
      Array.isArray(t.ashers) ? t.ashers.length : 0,
    );

    let countedMeasuredOverheatThisFrame = false;
    if (!wasInEndPhase) {
      if (t.turret) {
        if (!t.turret.overheated) {
          measuredOverheatEpisodeCounted = false;
        } else if (
          !isWarmupFrame &&
          !measuredOverheatEpisodeCounted &&
          (!isEndPhaseFrame || (!prevOverheated && hasMeasuredHistory))
        ) {
          overheatCount += 1;
          measuredOverheatEpisodeCounted = true;
          countedMeasuredOverheatThisFrame = true;
        }
      }

      // [R107-1] Gate observedThrottleChanges strictly on active measured combat frames
      // (matching throttleUpCount/throttleDownCount) and normalize throttleTier to 0|1|2|3|null
      // across all !wasInEndPhase frames (including null/undefined turret or NaN/missing tier)
      // so prevThrottleTier never retains stale pre-upgrade tiers or undefined/NaN poison.
      const currentThrottleTier = t.turret ? normalizeThrottleTierOrNull(t.turret.throttleTier) : null;
      if (
        currentThrottleTier !== null &&
        prevThrottleTier !== null &&
        currentThrottleTier !== prevThrottleTier &&
        isActiveMeasuredFrame &&
        t.phase === 'combat'
      ) {
        observedThrottleChanges += 1;
      }
      prevThrottleTier = currentThrottleTier;
    }

    const killDelta = Math.max(0, (Number.isFinite(t.kills) ? t.kills : 0) - prevKills);
    prevKills = Number.isFinite(t.kills) ? t.kills : prevKills;

    if (!isWarmupFrame && !wasInEndPhase && (!isEndPhaseFrame || hasMeasuredHistory)) {
      const isMeasuredCombatFrame = isActiveMeasuredFrame && t.phase === 'combat';
      const tideKey = String(t.tide);
      if (isMeasuredCombatFrame) {
        const prevPeak = peakConcurrentByTide[tideKey] ?? 0;
        if (activeNow > prevPeak) {
          peakConcurrentByTide[tideKey] = activeNow;
        }
      }

      const tl = getOrCreateTideTimeline(t.tide, t.tick, finiteHp);
      tl.endTick = t.tick;
      tl.hpEnd = finiteHp;
      if (tl.prevHp !== null && finiteHp !== null && finiteHp < tl.prevHp) {
        tl.hpLost = round2(tl.hpLost + (tl.prevHp - finiteHp));
      }
      tl.prevHp = finiteHp;
      tl.killsInTide += killDelta;
      if (countedMeasuredOverheatThisFrame) {
        tl.overheatsInTide += 1;
      }
      if (isMeasuredCombatFrame && activeNow > tl.peakConcurrent) {
        tl.peakConcurrent = activeNow;
      }

      if (isMeasuredCombatFrame) {
        combatFrames += 1;
        tl.combatFrames += 1;
        if (t.turret) {
          if (t.turret.inRedlineZone && !t.turret.overheated) {
            redlineFrames += 1;
            tl.redlineFrames += 1;
          }
          if (t.turret.overheated) {
            overheatedFrames += 1;
            tl.overheatedFrames += 1;
          }
          const tierIdx = normalizeThrottleTierOrNull(t.turret.throttleTier);
          if (tierIdx !== null) {
            throttleTierFrames[tierIdx] += 1;
            tl.throttleTierFrames[tierIdx] += 1;
          }
        }
      }

      if (
        isActiveMeasuredFrame &&
        Number.isFinite(t.damageOverlaps) &&
        t.damageOverlaps > damageOverlapsPeak
      ) {
        damageOverlapsPeak = t.damageOverlaps;
      }
    }

    // [R97-5] Track multi-Boss encounter history strictly on active measured frames (excluding warmup
    // and end-phase settlement contamination), while closing out already-recorded measured encounters
    // on active frames or a post-warmup victory entry frame with measured history.
    if (isActiveMeasuredFrame) {
      let liveBossAsher = null;
      if (Array.isArray(t.ashers)) {
        for (let i = 0; i < t.ashers.length; i += 1) {
          const a = t.ashers[i];
          if (a && a.isBoss && a.hp > 0) {
            liveBossAsher = a;
            break;
          }
        }
      }
      const hasBossAsher = liveBossAsher !== null;
      // [R109-1] Align Boss encounter creation 1:1 with buildDeathContext.bossAlive
      // (barVisible || liveBossAsher !== null); do not record an undefeated encounter during
      // warningActive-only lead banners before the Boss entity or bar actually spawns.
      const bossUiActive = Boolean(t.boss && t.boss.barVisible);
      if (bossUiActive || hasBossAsher) {
        bossEncountered = true;
        // [R30-3] Never let bossPresentation.reset() generic '执潮者' on defeat overwrite a specific title
        const specificUiName =
          bossUiActive && t.boss && isSpecificBossName(t.boss.displayName) ? t.boss.displayName : '';
        const specificAsherName =
          liveBossAsher && isSpecificBossName(liveBossAsher.name) ? liveBossAsher.name : '';
        const fallbackSpecificUiName =
          t.boss && isSpecificBossName(t.boss.displayName) ? t.boss.displayName : '';
        const explicitName =
          specificUiName || specificAsherName || fallbackSpecificUiName;
        if (explicitName.length > 0) {
          if (specificUiName.length > 0 || !isSpecificBossName(bossDisplayName)) {
            bossDisplayName = explicitName;
          }
        } else if (bossDisplayName === null) {
          bossDisplayName = GENERIC_BOSS_TITLE;
        }
        if (t.boss && t.boss.barVisible) {
          bossBarVisibleFrames += 1;
        }
        let enc = bossEncounterMap.get(t.tide);
        if (!enc) {
          enc = {
            tide: t.tide,
            displayName: explicitName.length > 0 ? explicitName : GENERIC_BOSS_TITLE,
            firstSeenTick: t.tick,
            defeatedTick: null,
            defeated: false,
            minHpRatio: 1,
            maxFormSeen: 1,
          };
          bossEncounterMap.set(t.tide, enc);
        } else if (explicitName.length > 0 && (specificUiName.length > 0 || !isSpecificBossName(enc.displayName))) {
          enc.displayName = explicitName;
        }
        if (hasBossAsher) {
          if (typeof liveBossAsher.kind === 'string' && liveBossAsher.kind.length > 0) {
            bossKindByTide.set(t.tide, liveBossAsher.kind);
          }
          if (liveBossAsher.maxHp > 0) {
            const ratio = roundPositiveHpRatio(liveBossAsher.hp / liveBossAsher.maxHp);
            if (ratio < enc.minHpRatio) {
              enc.minHpRatio = ratio;
            }
          }
          if (liveBossAsher.formIndex > enc.maxFormSeen) {
            enc.maxFormSeen = liveBossAsher.formIndex;
          }
        } else if (t.boss && t.boss.barVisible) {
          if (Number.isFinite(t.boss.hpRatio)) {
            const ratio = roundPositiveHpRatio(t.boss.hpRatio);
            if (ratio < enc.minHpRatio) {
              enc.minHpRatio = ratio;
            }
          }
          if (Number.isFinite(t.boss.formIndex) && t.boss.formIndex > enc.maxFormSeen) {
            enc.maxFormSeen = t.boss.formIndex;
          }
        }
      }
    }

    if (
      !isWarmupFrame &&
      !wasInEndPhase &&
      (!isEndPhaseFrame || hasMeasuredHistory) &&
      t.phase !== 'defeat' &&
      cfg.mode === 'normal'
    ) {
      for (const [encTide, enc] of bossEncounterMap) {
        if (enc.defeated) continue;
        // [C1-5] Never falsely stamp a vanished/breached Boss as defeated=true during combat.
        // Confirm defeat strictly via deathFxActive, advancing past encTide, or entering upgrade/victory.
        const bossDiedNow =
          (t.tide === encTide && Boolean(t.boss && t.boss.deathFxActive)) ||
          t.tide > encTide ||
          (t.tide === encTide && (t.phase === 'upgrade' || t.phase === 'victory'));
        if (bossDiedNow) {
          enc.defeated = true;
          enc.defeatedTick = t.tick;
          enc.minHpRatio = 0;
        }
      }
    }

    if (!isWarmupFrame && !inEndPhase) {
      sampleHeapIfDue(false);
    }

    // Determine end condition
    let reachedEnd = false;
    if (cfg.mode === 'normal') {
      if (t.phase === 'victory' || t.phase === 'defeat') {
        endPhaseSettleFrames += 1;
        const settlementReady = Boolean(t.meta && t.meta.settlementRollComplete);
        const isDevJump = typeof t.devStartTide === 'number' && Number.isFinite(t.devStartTide);
        // [R30-1] 793ec6b Tide 20 3-act Grand Climax Victory Outro holds settlement for 3500ms (210f)
        // followed by a 900ms (54-56f) ash roll (~266-268f total), including on ?tide=20 dev-jump.
        const isClimaxOutroHolding = Boolean(t.climaxOutroHoldingSettlement);
        const isClimaxOutro =
          isClimaxOutroHolding ||
          t.climaxOutroAct === 'detonation' ||
          t.climaxOutroAct === 'tide_recede' ||
          t.climaxOutroAct === 'settlement';
        const maxSettleFrames =
          t.phase === 'victory' && (isClimaxOutro || !isDevJump || t.tide >= 20) ? 320 : 60;
        if (
          endPhaseSettleFrames >= 2 &&
          ((settlementReady && !isClimaxOutroHolding) || endPhaseSettleFrames >= maxSettleFrames)
        ) {
          finished = true;
          outcome = t.phase;
          reachedEnd = true;
        }
      } else {
        endPhaseSettleFrames = 0;
        if (measuredFrames >= cfg.maxFrames) {
          finished = true;
          outcome = 'timeout';
          reachedEnd = true;
        }
      }
    } else if (measuredFrames >= cfg.maxFrames) {
      finished = true;
      outcome = 'stress_complete';
      reachedEnd = true;
    }

    if (reachedEnd) {
      finishedWallMs = realPerfNow();
      if (!inEndPhase) {
        sampleHeapIfDue(true);
      }
      const { canvas } = getCachedCanvasAndRect();
      releaseCombatControls(canvas);
      if (cachedCanvasResizeObserver) {
        try {
          cachedCanvasResizeObserver.disconnect();
        } catch {
          // Ignore disconnect errors
        }
        cachedCanvasResizeObserver = null;
      }
      if (cfg.screenshotsEnabled && !capturedScreenshots.final) {
        capturedScreenshots.final = true;
        requestScreenshotPause('final', t);
      } else {
        // [R40-6] Freeze rAF immediately before notifying 'done' so Phaser executes 0 callbacks
        // while runner captures pre-GC & post-GC end heap in screenshot-free runs.
        pausedForScreenshot = 'done';
        cancelScheduledNativeRaf();
        cancelPendingScreenshotNotifyRaf();
        emitDoneOnce(t);
      }
      return;
    }

    // [R25-3.1] Deterministic warmup->measured boundary pause so host can collect post-warmup
    // post-GC retained heap cleanly while rAF is paused (zero GC bleed into measured frames).
    if (
      !inEndPhase &&
      cfg.warmupFrames > 0 &&
      !warmupPausedDone &&
      renderedFrames === cfg.warmupFrames
    ) {
      warmupPausedDone = true;
      pausedForScreenshot = 'warmup-complete';
      cancelScheduledNativeRaf();
      cancelPendingScreenshotNotifyRaf();
      const pauseNow = realPerfNow();
      screenshotPauseStartMs = pauseNow;
      screenshotPauseWindows.push({ start: pauseNow, end: null });
      notifyHost({
        type: 'warmup-complete',
        frame: renderedFrames,
        tick: t.tick,
        tide: normalizeBridgeTide(t ? t.tide : null),
        phase: t.phase,
      });
      return;
    }

    // Mid-run screenshot moments (skip during warmup and post-end-phase settlement)
    if (!isWarmupFrame && !inEndPhase && cfg.screenshotsEnabled && pausedForScreenshot === null) {
      const hasMidRoadCombat =
        Array.isArray(t.ashers) &&
        t.ashers.some((asher) => Boolean(asher && asher.hp > 0 && asher.simY >= 240));

      if (
        !capturedScreenshots.earlyCombat &&
        ((cfg.mode === 'normal' &&
          t.phase === 'combat' &&
          ((renderedFrames >= 180 && (hasMidRoadCombat || t.kills >= 2)) ||
            (renderedFrames >= 360 && Array.isArray(t.ashers) && t.ashers.length > 0))) ||
          (cfg.mode === 'stress' && measuredFrames >= 60))
      ) {
        capturedScreenshots.earlyCombat = true;
        requestScreenshotPause('early-combat', t);
        return;
      }

      if (cfg.mode === 'normal') {
        if (
          !capturedScreenshots.redlineOrOverheat &&
          t.phase === 'combat' &&
          renderedFrames > 60 &&
          t.turret &&
          (t.turret.inRedlineZone || t.turret.overheated)
        ) {
          capturedScreenshots.redlineOrOverheat = true;
          requestScreenshotPause('redline-or-overheat', t);
          return;
        }
        // [R80-2] Dedicated overheat lockout capture so Redline-first runs never mask overheat visuals
        if (
          !capturedScreenshots.overheat &&
          t.phase === 'combat' &&
          renderedFrames > 60 &&
          t.turret &&
          t.turret.overheated === true
        ) {
          capturedScreenshots.overheat = true;
          requestScreenshotPause('overheat', t);
          return;
        }
        // [C1-4] Require >= 18 ashers visibly on the road (simY >= 180) and active mid-road combat
        // so peak-horde never fires on an empty highway while enemies are hidden in horizon mist.
        let visibleRoadAshers = 0;
        if (Array.isArray(t.ashers)) {
          for (let i = 0; i < t.ashers.length; i += 1) {
            const a = t.ashers[i];
            if (a && a.hp > 0 && a.simY >= 180 && a.simY <= 820) {
              visibleRoadAshers += 1;
            }
          }
        }
        if (
          !capturedScreenshots.peakHorde &&
          t.phase === 'combat' &&
          t.tide >= 8 &&
          visibleRoadAshers >= 18 &&
          hasMidRoadCombat
        ) {
          capturedScreenshots.peakHorde = true;
          peakHordeCapturedRoadCount = visibleRoadAshers;
          requestScreenshotPause('peak-horde', t);
          return;
        }
        // [R56-6] Keep T8+ peak-horde for early deaths while also capturing late-game peak-horde-late
        // once T14+ road density reaches >= max(36, ceil(1.5x initial peak)) with active mid-road combat.
        if (
          !capturedScreenshots.peakHordeLate &&
          t.phase === 'combat' &&
          t.tide >= 14 &&
          visibleRoadAshers >= Math.max(36, Math.ceil(peakHordeCapturedRoadCount * 1.5)) &&
          hasMidRoadCombat
        ) {
          capturedScreenshots.peakHordeLate = true;
          requestScreenshotPause('peak-horde-late', t);
          return;
        }
        if (
          !capturedScreenshots.lowHp &&
          t.phase === 'combat' &&
          finiteHp !== null &&
          typeof t.maxHp === 'number' &&
          t.maxHp > 0 &&
          finiteHp > 0 &&
          finiteHp / t.maxHp <= 0.35
        ) {
          capturedScreenshots.lowHp = true;
          requestScreenshotPause('low-hp', t);
          return;
        }
        if (
          !capturedScreenshots.upgrade &&
          t.phase === 'upgrade' &&
          upgradePhaseElapsedMs >= 160
        ) {
          capturedScreenshots.upgrade = true;
          requestScreenshotPause('upgrade', t);
          return;
        }
        if (
          !capturedScreenshots.boss &&
          t.phase === 'combat' &&
          t.boss &&
          t.boss.barVisible &&
          ((!t.boss.warningActive && t.boss.fullyInFrame && bossBarVisibleFrames >= 90) ||
            bossBarVisibleFrames >= 180)
        ) {
          capturedScreenshots.boss = true;
          requestScreenshotPause('boss', t);
          return;
        }
      }
    }

    if (!isWarmupFrame && !inEndPhase && measuredFrames > 0 && measuredFrames % 600 === 0) {
      notifyHost({
        type: 'progress',
        frame: renderedFrames,
        tick: t.tick,
        tide: normalizeBridgeTide(t ? t.tide : null),
        kills: t.kills,
        phase: t.phase,
      });
    }
  }

  // 6. Real-rAF driven deterministic frame pump
  const pendingCallbacks = new Map();
  let nextHandle = 1;
  let rafScheduled = false;
  let nativeRafHandle = 0;
  let screenshotNotifyRafHandle = null;

  function cancelPendingScreenshotNotifyRaf() {
    if (screenshotNotifyRafHandle !== null) {
      realCaf(screenshotNotifyRafHandle);
      screenshotNotifyRafHandle = null;
    }
  }

  function cancelScheduledNativeRaf() {
    if (rafScheduled && nativeRafHandle !== 0) {
      realCaf(nativeRafHandle);
      nativeRafHandle = 0;
      rafScheduled = false;
    }
  }

  function scheduleNativeRafIfNeeded() {
    if (!finished && !rafScheduled && pausedForScreenshot === null && pendingCallbacks.size > 0) {
      rafScheduled = true;
      nativeRafHandle = realRaf(onRealRaf);
    }
  }

  function onRealRaf() {
    rafScheduled = false;
    nativeRafHandle = 0;
    if (pausedForScreenshot !== null || finished) {
      return;
    }

    const readTelemetry = window.__ashtideTelemetry;
    const hasTelemetry = typeof readTelemetry === 'function';

    if (!hasTelemetry) {
      const batch = Array.from(pendingCallbacks.values());
      pendingCallbacks.clear();
      if (batch.length === 0) {
        return;
      }
      for (let i = 0; i < batch.length; i += 1) {
        batch[i](virtualNowMs);
      }
      return;
    }

    if (finished) {
      return;
    }

    if (pendingCallbacks.size === 0) {
      return;
    }

    const tBefore = realPerfNow();
    if (firstTelemetryWallMs === null) {
      firstTelemetryWallMs = tBefore;
      resolveMountedRendererInfo();
      const bootTelemetry = readTelemetry();
      lastTelemetry = bootTelemetry;
      syncAppliedUpgrades(bootTelemetry);
      preAppliedUpgrades.length = 0;
      for (let i = 0; i < appliedCardIds.length; i += 1) {
        preAppliedUpgrades.push(appliedCardIds[i]);
      }
      if (bootTelemetry && Number.isFinite(bootTelemetry.kills)) {
        prevKills = bootTelemetry.kills;
      }
      if (bootTelemetry && bootTelemetry.turret) {
        if (typeof bootTelemetry.turret.id === 'string' && bootTelemetry.turret.id.length > 0) {
          reportedSimTurretId = bootTelemetry.turret.id;
        }
        prevThrottleTier = normalizeThrottleTierOrNull(bootTelemetry.turret.throttleTier);
      } else {
        prevThrottleTier = null;
      }
      if (
        bootTelemetry &&
        typeof bootTelemetry.stressTargetCount === 'number' &&
        Number.isFinite(bootTelemetry.stressTargetCount)
      ) {
        reportedStressTargetCount = bootTelemetry.stressTargetCount;
      }
      lastPhase = bootTelemetry ? bootTelemetry.phase : 'combat';
      if (
        bootTelemetry &&
        typeof bootTelemetry.tide === 'number' &&
        Number.isSafeInteger(bootTelemetry.tide) &&
        bootTelemetry.tide >= 1
      ) {
        lastTide = bootTelemetry.tide;
      }
      const bootBridgeTide = normalizeBridgeTide(bootTelemetry ? bootTelemetry.tide : null);
      notifyHost({
        type: 'booted',
        frame: 0,
        tick: bootTelemetry ? bootTelemetry.tick : 0,
        tide: bootBridgeTide,
      });
      // [R26-3.1] Even when warmupFrames === 0 (default normal mode), pause once BEFORE measured
      // frame 1 (keeping pendingCallbacks intact) so host collects pause-isolated cdpPostGcStartMb.
      if (cfg.warmupFrames === 0 && !warmupPausedDone) {
        warmupPausedDone = true;
        pausedForScreenshot = 'warmup-complete';
        const pauseNow = realPerfNow();
        screenshotPauseStartMs = pauseNow;
        screenshotPauseWindows.push({ start: pauseNow, end: null });
        notifyHost({
          type: 'warmup-complete',
          frame: 0,
          tick: bootTelemetry ? bootTelemetry.tick : 0,
          tide: bootBridgeTide,
          phase: bootTelemetry ? bootTelemetry.phase : 'combat',
        });
        return;
      }
    }

    const batch = Array.from(pendingCallbacks.values());
    pendingCallbacks.clear();

    const isWarmupFrame = renderedFrames < cfg.warmupFrames;
    // [C3-5] Strictly exclude the warmup->measured boundary from rafDtMs by resetting
    // prevRealRafMs on the last warmup frame so measured frame 1 establishes the baseline.
    const rafDt = !isWarmupFrame && prevRealRafMs !== null ? tBefore - prevRealRafMs : null;
    prevRealRafMs = isWarmupFrame ? null : tBefore;

    // B1: Bot input runs strictly BEFORE tWorkStart and is skipped completely in stress mode
    pendingThrottleAction = null;
    if (cfg.mode === 'normal' && lastTelemetry !== null) {
      applyBotPolicy(lastTelemetry);
    }

    const preFrameHeapMb = !inEndPhase ? readHeapUsedMb() : null;
    const tWorkStart = realPerfNow();
    stepIndex += 1;
    virtualNowMs = 1000 + stepIndex * (VIRTUAL_STEP_MS + 1e-6);
    for (let i = 0; i < batch.length; i += 1) {
      batch[i](virtualNowMs);
    }
    const tAfter = realPerfNow();
    const workMs = tAfter - tWorkStart;
    renderedFrames += 1;

    // B1: Single telemetry read per frame, strictly AFTER tAfter
    const telemetryAfter = readTelemetry();

    const wasInEndPhase = inEndPhase;
    const isEndPhase = telemetryAfter.phase === 'victory' || telemetryAfter.phase === 'defeat';
    if (isEndPhase && !inEndPhase) {
      inEndPhase = true;
      if (endPhaseEnteredWallMs === null) {
        if (lastActiveEndWallMs !== null) {
          endPhaseEnteredWallMs = lastActiveEndWallMs;
          frozeFromLastActive = true;
        } else {
          endPhaseEnteredWallMs = tBefore;
        }
      }
      // [R29-D3-1/R29-R2-P1-2/R64-7/R73-4] Snapshot pre-settlement combat heap once at the frozen pre-end frame
      // (clamped to <= renderedFrames even if defeat occurs before warmupFrames completes).
      // When warmup-complete already fired and measuredFrames===0 (e.g. warmupFrames===0 frame-1 defeat
      // or first post-warmup frame defeat), advance to renderedFrames (> cfg.warmupFrames) so
      // end-phase-enter carries a distinct monotonic frame > warmup-complete's start baseline.
      // Gate performance.memory recording on !isWarmupFrame && measuredFrames > 0 so warmup and
      // zero-measured-frame defeats never leak pre-measured heap into heapTimeline/heapSamplesMb/heapPeakMb.
      endPhaseFrozenFrame =
        warmupPausedDone && measuredFrames === 0 && renderedFrames > cfg.warmupFrames
          ? renderedFrames
          : Math.min(Math.max(0, renderedFrames - 1), cfg.warmupFrames) + measuredFrames;
      if (!isWarmupFrame && measuredFrames > 0 && preFrameHeapMb !== null) {
        recordHeapSampleAt(endPhaseFrozenFrame, preFrameHeapMb);
      }
    }

    // [R31-4 / R35-5A / C3-5 / R64-7] Intentional dual contract:
    // - LongTask attribution windows (combatWinStart..End) retain combat->upgrade/intermission and
    //   post-measured combat->victory/defeat transition frames so >=50ms Tide-Clear/Boss-Kill stalls
    //   are never hidden from combatLongTasks, while zero-measured-frame lethal entries
    //   (isEndPhase && measuredFrames === 0) are excluded so unmeasured runs never pollute
    //   measuredStartWallMs or combatWin.
    // - combatFrames/combatFrameWorkMs/perfByTide/combatWallDurationMs strictly measure pure
    //   phase==='combat' frames (excluding upgrade/intermission setup frames per [C3-5] & [R35-5A]).
    const wasCombatFrame =
      !isWarmupFrame &&
      !wasInEndPhase &&
      !(isEndPhase && measuredFrames === 0) &&
      (lastPhase === 'combat' || telemetryAfter.phase === 'combat');
    const combatFrameTide =
      lastPhase === 'combat' && lastTelemetry !== null ? lastTelemetry.tide : telemetryAfter.tide;
    if (wasCombatFrame) {
      if (measuredStartWallMs === null) {
        measuredStartWallMs = tBefore;
      }
      let minEnclosingStart = firstTelemetryWallMs !== null ? firstTelemetryWallMs : 0;
      if (warmupResumeWallMs !== null && warmupResumeWallMs > minEnclosingStart) {
        minEnclosingStart = warmupResumeWallMs;
      }
      if (lastClosedPauseEndWallMs > minEnclosingStart) {
        minEnclosingStart = lastClosedPauseEndWallMs;
      }
      if (lastNonCombatEndWallMs > minEnclosingStart) {
        minEnclosingStart = lastNonCombatEndWallMs;
      }
      // [R36-3 / R37-3] When transitioning from a non-combat phase (e.g. upgrade/intermission) into combat,
      // wall-clock work before tBefore occurred in that non-combat phase and must not enclose this or subsequent frames.
      if (lastPhase !== 'combat' && tBefore > minEnclosingStart) {
        minEnclosingStart = tBefore;
        if (tBefore > lastNonCombatEndWallMs) {
          lastNonCombatEndWallMs = tBefore;
        }
      }
      // [R43-D3] Only bridge inter-frame combat gaps when BOTH the prior frame ended in combat
      // (lastWindowWasCombat) AND this frame started in combat (lastPhase === 'combat'), and carry
      // forward true only when telemetryAfter.phase === 'combat' so 1-frame non-combat gaps never bleed.
      recordCombatWallFrame(
        tBefore,
        tAfter,
        minEnclosingStart,
        renderedFrames,
        combatFrameTide,
        lastWindowWasCombat && lastPhase === 'combat',
      );
      lastWindowWasCombat = telemetryAfter.phase === 'combat';
      if (telemetryAfter.phase !== 'combat' && tAfter > lastNonCombatEndWallMs) {
        lastNonCombatEndWallMs = tAfter;
      }
    } else {
      lastWindowWasCombat = false;
      if (tAfter > lastNonCombatEndWallMs) {
        lastNonCombatEndWallMs = tAfter;
      }
    }

    // [R26-3.2] Classify a combat frame as truly sim-frozen strictly when sim.tick did NOT
    // advance while hitstop was active (excluding full-sim hitstop trigger frames, and including
    // unfreeze drain frames where hitstopMs reaches 0 with effDt < FIXED_DT_MS).
    const prevHitstopMs =
      lastTelemetry &&
      typeof lastTelemetry.hitstopMs === 'number' &&
      Number.isFinite(lastTelemetry.hitstopMs)
        ? lastTelemetry.hitstopMs
        : 0;
    const afterHitstopMs =
      typeof telemetryAfter.hitstopMs === 'number' && Number.isFinite(telemetryAfter.hitstopMs)
        ? telemetryAfter.hitstopMs
        : 0;
    const isCombatSimFrozen =
      lastPhase === 'combat' &&
      telemetryAfter.phase === 'combat' &&
      lastTelemetry !== null &&
      telemetryAfter.tick === lastTelemetry.tick &&
      (prevHitstopMs > 0 || afterHitstopMs > 0);

    if (!isWarmupFrame && !isEndPhase && !inEndPhase) {
      if (measuredStartWallMs === null) {
        measuredStartWallMs = tBefore;
      }
      lastActiveEndWallMs = tAfter;
      screenshotPauseMsAtLastActive = totalScreenshotPauseMs;
      hostGcPauseMsAtLastActive = totalHostGcPauseMs;
      measuredFrames += 1;
      if (isCombatSimFrozen) {
        hitstopFrozenFrames += 1;
      }
      if (rafDt !== null) {
        rafDtMs.push(rafDt);
      }
      frameWorkMs.push(workMs);

      if (telemetryAfter.phase === 'combat') {
        if (lastPhase === 'combat' && rafDt !== null) {
          combatRafDtMs.push(rafDt);
        }
        // [R39-7] Telescope combatWallDurationMs cleanly via prevCombatEndWallMs so segment-start
        // frame 1 workMs is never double-counted into rafDt_2 (guarantees combatWallDurationMs <= wallDurationMs).
        if (lastPhase === 'combat' && prevCombatEndWallMs !== null) {
          combatWallDurationMs += Math.max(0, tAfter - prevCombatEndWallMs);
        } else {
          combatWallDurationMs += Math.max(0, tAfter - tBefore);
        }
        prevCombatEndWallMs = tAfter;
        combatFrameWorkMs.push(workMs);
        const tideKey = String(telemetryAfter.tide);
        let arr = combatFrameWorkByTide[tideKey];
        if (!arr) {
          arr = [];
          combatFrameWorkByTide[tideKey] = arr;
        }
        arr.push(workMs);
        if (!isCombatSimFrozen) {
          simActiveCombatFrameWorkMs.push(workMs);
          let activeArr = simActiveCombatFrameWorkByTide[tideKey];
          if (!activeArr) {
            activeArr = [];
            simActiveCombatFrameWorkByTide[tideKey] = activeArr;
          }
          activeArr.push(workMs);
        }
      } else {
        prevCombatEndWallMs = null;
      }
    } else {
      prevCombatEndWallMs = null;
    }

    recordPostFrameMetrics(telemetryAfter, isWarmupFrame, wasInEndPhase);

    // [R68-1] After first upgrade draft renders and returns to combat, pause once so host
    // collects post-hydration steady-state post-GC heap (separating lazy UI/text pool hydration
    // from T2->end steady retention) without mutating screenshotPauseStartMs.
    if (cfg.mode === 'normal') {
      if (telemetryAfter.phase === 'upgrade') {
        seenUpgradePhase = true;
      } else if (
        cfg.steadyBaselineEnabled === true &&
        seenUpgradePhase &&
        telemetryAfter.phase === 'combat' &&
        !steadyBaselinePausedDone &&
        !isWarmupFrame &&
        !inEndPhase &&
        !finished &&
        pausedForScreenshot === null
      ) {
        steadyBaselinePausedDone = true;
        pausedForScreenshot = 'steady-baseline';
        cancelScheduledNativeRaf();
        cancelPendingScreenshotNotifyRaf();
        const pauseNow = realPerfNow();
        steadyBaselinePauseStartMs = pauseNow;
        screenshotPauseWindows.push({ start: pauseNow, end: null });
        notifyHost({
          type: 'steady-baseline',
          frame: renderedFrames,
          tick: telemetryAfter.tick,
          tide: normalizeBridgeTide(telemetryAfter ? telemetryAfter.tide : null),
          phase: telemetryAfter.phase,
        });
      }
    }

    // [R29-D3-1/R29-R2-P1-1] Pause once right on end-phase entry (before settlement roll & final PNG)
    // so host collects pre-settlement post-GC retained heap cleanly without polluting wallDurationMs.
    // Latch endPhaseHeapPausedDone only when actually emitted so no concurrent pause can drop it.
    if (inEndPhase && !endPhaseHeapPausedDone && !finished && pausedForScreenshot === null) {
      endPhaseHeapPausedDone = true;
      pausedForScreenshot = 'end-phase-enter';
      cancelScheduledNativeRaf();
      cancelPendingScreenshotNotifyRaf();
      const pauseNow = realPerfNow();
      screenshotPauseWindows.push({ start: pauseNow, end: null });
      notifyHost({
        type: 'end-phase-enter',
        frame: endPhaseFrozenFrame,
        tick: telemetryAfter.tick,
        tide: normalizeBridgeTide(telemetryAfter ? telemetryAfter.tide : null),
        phase: telemetryAfter.phase,
      });
    }
  }

  window.requestAnimationFrame = function patchedRequestAnimationFrame(callback) {
    const id = nextHandle;
    nextHandle += 1;
    pendingCallbacks.set(id, callback);
    scheduleNativeRafIfNeeded();
    return id;
  };

  window.cancelAnimationFrame = function patchedCancelAnimationFrame(id) {
    pendingCallbacks.delete(id);
    if (pendingCallbacks.size === 0 && rafScheduled && nativeRafHandle !== 0) {
      realCaf(nativeRafHandle);
      nativeRafHandle = 0;
      rafScheduled = false;
    }
  };

  window.__playtestResume = function playtestResume() {
    cancelPendingScreenshotNotifyRaf();
    // [R78-6] Idempotency guard: ignore spurious calls while actively running (pausedForScreenshot === null)
    // or already finalized (pausedForScreenshot === 'done') so rafDtMs / combatWallDurationMs /
    // lastWindowWasCombat continuity is preserved and { type: 'done' } is never emitted twice.
    if (pausedForScreenshot === null || pausedForScreenshot === 'done') {
      return;
    }
    const wasFinished = finished;
    const last = lastTelemetry;
    const resumeNow = realPerfNow();
    if (pausedForScreenshot === 'warmup-complete') {
      warmupResumeWallMs = resumeNow;
    }
    lastWindowWasCombat = false;
    if (screenshotPauseWindows.length > 0) {
      const openWin = screenshotPauseWindows[screenshotPauseWindows.length - 1];
      if (openWin && openWin.end === null) {
        openWin.end = resumeNow;
        if (resumeNow > lastClosedPauseEndWallMs) {
          lastClosedPauseEndWallMs = resumeNow;
        }
      }
    }
    if (!wasFinished && screenshotPauseStartMs !== null) {
      // Only subtract pauses that occurred AFTER measurement started (exclude warmup-complete pause)
      if (measuredStartWallMs !== null) {
        totalScreenshotPauseMs += Math.max(0, resumeNow - screenshotPauseStartMs);
      }
      screenshotPauseStartMs = null;
    }
    if (!wasFinished && steadyBaselinePauseStartMs !== null) {
      if (measuredStartWallMs !== null) {
        totalHostGcPauseMs += Math.max(0, resumeNow - steadyBaselinePauseStartMs);
      }
      steadyBaselinePauseStartMs = null;
    }
    // [R71-3] Always reset prevRealRafMs & prevCombatEndWallMs across every pause boundary
    // (including steady-baseline host GC) so post-resume timer/vsync jitter never distorts
    // rafDtMs/combatRafDtMs min/max or leaks resume latency into combatWallDurationMs.
    prevRealRafMs = null;
    prevCombatEndWallMs = null;
    if (wasFinished) {
      pausedForScreenshot = 'done';
      cancelScheduledNativeRaf();
      emitDoneOnce(last);
      return;
    }
    pausedForScreenshot = null;
    scheduleNativeRafIfNeeded();
  };

  window.__playtestGetResult = function playtestGetResult() {
    // [R31-4 / R33-4] Drain any pending final-frame longtask records then classify all buffered entries
    // against finalized combatWin[0..N] & closed screenshotPauseWindows.
    if (longTaskObserver && typeof longTaskObserver.takeRecords === 'function') {
      try {
        bufferLongTaskEntries(longTaskObserver.takeRecords());
      } catch {
        // Ignore takeRecords errors
      }
    }
    classifyBufferedLongTasks();
    resolveMountedRendererInfo();
    let t = lastTelemetry;
    if (t === null || t === undefined) {
      try {
        t = typeof window.__ashtideTelemetry === 'function' ? window.__ashtideTelemetry() : null;
      } catch {
        t = null;
      }
    }
    const finalObservedReducedMotion = observedReducedMotionKnown
      ? observedReducedMotionTrue
      : measuredFrames === 0 && !inEndPhase
        ? readReducedMotionFromTelemetry(t)
        : null;
    const endWall = endPhaseEnteredWallMs ?? finishedWallMs ?? realPerfNow();
    // [R65-2] When measuredFrames === 0 (e.g., defeat/victory before warmup completes or on the
    // first post-warmup frame), wallDurationMs MUST be strictly 0 instead of falling back to
    // firstTelemetryWallMs (which would attribute warmup wall time to a zero-measured-frame run).
    const startWall =
      measuredFrames > 0
        ? (measuredStartWallMs ?? warmupResumeWallMs ?? firstTelemetryWallMs)
        : null;
    const rawWallMs = startWall !== null ? Math.max(0, endWall - startWall) : 0;
    const effectivePauseMs = frozeFromLastActive
      ? screenshotPauseMsAtLastActive
      : totalScreenshotPauseMs;
    const effectiveHostGcPauseMs = frozeFromLastActive
      ? hostGcPauseMsAtLastActive
      : totalHostGcPauseMs;
    const wallDurationMs =
      measuredFrames > 0
        ? Math.max(0, rawWallMs - effectivePauseMs - effectiveHostGcPauseMs)
        : 0;

    const tideTimeline = Array.from(tideTimelineMap.values())
      .sort((a, b) => a.tide - b.tide)
      .map((entry) => ({
        tide: entry.tide,
        startTick: entry.startTick,
        endTick: entry.endTick,
        hpStart: entry.hpStart,
        hpEnd: entry.hpEnd,
        hpLost: entry.hpLost,
        killsInTide: entry.killsInTide,
        overheatsInTide: entry.overheatsInTide,
        peakConcurrent: entry.peakConcurrent,
        combatFrames: entry.combatFrames,
        redlineFrames: entry.redlineFrames,
        overheatedFrames: entry.overheatedFrames,
        throttleTierFrames: [
          entry.throttleTierFrames[0],
          entry.throttleTierFrames[1],
          entry.throttleTierFrames[2],
          entry.throttleTierFrames[3],
        ],
      }));

    const bossEncounters = Array.from(bossEncounterMap.values()).sort((a, b) => a.tide - b.tide);

    const sortedSeenAshlingKinds = {};
    const seenKindKeys = Object.keys(seenAshlingKinds).sort();
    for (let i = 0; i < seenKindKeys.length; i += 1) {
      const k = seenKindKeys[i];
      Object.defineProperty(sortedSeenAshlingKinds, k, {
        value: seenAshlingKinds[k],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    const sortedOfferedCardIds = {};
    const offeredKeys = Object.keys(offeredCardIds).sort();
    for (let i = 0; i < offeredKeys.length; i += 1) {
      const k = offeredKeys[i];
      Object.defineProperty(sortedOfferedCardIds, k, {
        value: offeredCardIds[k],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    const unrecognizedAshlingKinds = Array.from(seenNonBossAshlingKinds)
      .filter((k) => !knownAshlingIdSet.has(k) && !(cfg.mode === 'stress' && stressSyntheticAshlingIds.has(k)))
      .sort();
    const unrecognizedOfferedCardIds = offeredKeys
      .filter((k) => !knownCardOrTuningIdSet.has(k))
      .sort();

    return {
      finished,
      outcome,
      renderedFrames,
      warmupFrames: Math.min(renderedFrames, cfg.warmupFrames),
      measuredFrames,
      simTurretId:
        reportedSimTurretId ??
        (t && t.turret && typeof t.turret.id === 'string' && t.turret.id.length > 0 ? t.turret.id : null),
      stressTargetCount:
        reportedStressTargetCount ??
        (t && typeof t.stressTargetCount === 'number' && Number.isFinite(t.stressTargetCount)
          ? t.stressTargetCount
          : null),
      reportedSeed: t && typeof t.seed === 'number' && Number.isFinite(t.seed) ? t.seed : null,
      reportedStartTide:
        t && typeof t.devStartTide === 'number' && Number.isFinite(t.devStartTide)
          ? t.devStartTide
          : null,
      finalTide: t ? t.tide : 0,
      finalTick: t ? t.tick : 0,
      kills: t ? t.kills : 0,
      finalHp: t && typeof t.hp === 'number' && Number.isFinite(t.hp) ? t.hp : null,
      maxHp: t && typeof t.maxHp === 'number' && Number.isFinite(t.maxHp) ? t.maxHp : null,
      lastRunAshEarned:
        t && t.meta && typeof t.meta.lastRunAshEarned === 'number' && Number.isFinite(t.meta.lastRunAshEarned)
          ? t.meta.lastRunAshEarned
          : null,
      overheatCount,
      throttleDownCount,
      throttleUpCount,
      observedThrottleChanges,
      combatFrames,
      redlineFrames,
      overheatedFrames,
      throttleTierFrames: [
        throttleTierFrames[0],
        throttleTierFrames[1],
        throttleTierFrames[2],
        throttleTierFrames[3],
      ],
      upgradesPicked,
      appliedUpgrades: appliedCardIds.slice(),
      preAppliedUpgrades: preAppliedUpgrades.slice(),
      seenAshlingKinds: sortedSeenAshlingKinds,
      offeredCardIds: sortedOfferedCardIds,
      unrecognizedAshlingKinds,
      unrecognizedOfferedCardIds,
      peakConcurrentByTide: { ...peakConcurrentByTide },
      tideTimeline,
      bossEncountered,
      bossDisplayName,
      bossEncounters,
      deathContext,
      damageOverlapsPeak,
      metaLoadStatus: t && t.meta ? t.meta.loadStatus : null,
      selectedTurretConfirmed: t && t.meta ? t.meta.selectedTurretId : null,
      unlockedCardCount:
        t && t.meta && typeof t.meta.unlockedCardCount === 'number' && Number.isFinite(t.meta.unlockedCardCount)
          ? t.meta.unlockedCardCount
          : null,
      rafDtMs,
      frameWorkMs,
      combatRafDtMs,
      combatFrameWorkMs,
      simActiveCombatFrameWorkMs,
      combatFrameWorkByTide,
      simActiveCombatFrameWorkByTide,
      longTaskCount: bootLongTaskCount + combatLongTaskCount,
      maxLongTaskMs: Math.max(bootMaxLongTaskMs, combatMaxLongTaskMs),
      bootLongTaskCount,
      bootMaxLongTaskMs,
      combatLongTaskCount,
      combatMaxLongTaskMs,
      combatLongTasks,
      heapSamplesMb,
      heapTimeline,
      hitstopFrozenFrames,
      wallDurationMs,
      combatWallDurationMs,
      screenshotPauseMs: effectivePauseMs,
      crossOriginIsolated,
      timerResolutionMs,
      rendererType,
      webglVendor,
      webglRenderer,
      viewportBackingWidth,
      viewportBackingHeight,
      textResolution,
      observedReducedMotion: finalObservedReducedMotion,
    };
  };
})(${serializedConfig});`;
}
