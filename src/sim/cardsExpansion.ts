import type { ExpansionCardEffect } from '../data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../data/tidebringers.ts';
import {
  BOSS_ENGAGE_Y,
  DEFAULT_TURRET_SPEC,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
} from './constants.ts';
import {
  MAX_DEPLOYABLES,
  type Asher,
  type DeployableEntity,
  type DeployableKind,
  type ExpansionCardModifiers,
  type Projectile,
  type SimEvent,
  type SimInput,
  type SimState,
  type ThrottleTier,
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
    lastOfferedRuleCardIds: [],
    consecutiveNoExpansionDrafts: 0,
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
  return sanitizeFinite(em.aegisUnshieldedIncomingMult ?? 1.22, 1.22, 1, 10);
}

export const EXPANSION_MAX_BURN_ZONES = 16;
export const EXPANSION_COND_MULT_SOFT_START = 4.0;
export const EXPANSION_COND_MULT_HARD_CEILING = 5.5;
const ASHLANCE_NATIVE_RAMP_MAX_STACKS = 6;
const ARC_PRECRIT_TRIGGER_CAP_MULT = 2.0;
const PYLON_RELAY_SHARED_ARC_BUDGET = 5;
const EMBER_TRANSFER_RADIUS_PX = 80 * ROAD_TO_WORLD_SCALE;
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
] as const satisfies readonly ExpansionCardEffect['kind'][];

const EXPANSION_IMPLEMENTED_EFFECT_KINDS: ReadonlySet<string> = new Set(
  EXPANSION_IMPLEMENTED_EFFECT_KIND_LIST,
);

export function isImplementedExpansionEffect(
  effect: { readonly kind: string },
): effect is ExpansionCardEffect {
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
  | 'counter_salvo';

export interface ExpansionDamageParams {
  readonly rawDamage: number;
  readonly armorShred: number;
  readonly hitX: number;
  readonly hitY: number;
  readonly angle: number;
  readonly isCrit: boolean;
  readonly piercedCount: number;
  readonly shrapnelDepth?: number;
  readonly damageSource: ExpansionDamageSource;
}

export interface ExpansionDamageCallbacks {
  readonly applyDamage: (
    state: SimState,
    asher: Asher,
    params: ExpansionDamageParams,
    events: SimEvent[],
  ) => void;
  readonly queueKnockback?: (asher: Asher, rawKnockbackPx: number) => void;
  readonly applyImmediateKnockback?: (
    state: SimState,
    targets: readonly Asher[],
    rawKnockbackPx: number,
  ) => void;
  readonly markAsherKilled?: () => void;
  readonly syncGridAdditions?: () => void;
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
  isAegisForgeShot: boolean;
  wallBouncesLeft: number;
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
  isAegisForgeShot: false,
  wallBouncesLeft: 0,
};

const overkillTargetsScratch: Asher[] = [];
const overkillSurvivedScratch: Asher[] = [];
const emberBlastTargetsScratch: Asher[] = [];
const emberTargetBlastCountScratch = new Map<number, number>();
const emberMassQueueScratch: Asher[] = [];
const emberMassXScratch: number[] = [];
const emberMassYScratch: number[] = [];
const emberMassChargesScratch: number[] = [];
const arcVisitedAsherIdsScratch: number[] = [];
const arcVisitedPylonIdsScratch: number[] = [];
const pylonPulseCandidatesScratch: Asher[] = [];
const pylonPulseDistSqScratch: number[] = [];
const pylonRelayCandidatesScratch: Asher[] = [];
const pylonRelayDistSqScratch: number[] = [];
const pylonRelayHitIdsScratch: number[] = [];
const pylonRelayAnchoredTargetsScratch: Asher[] = [];
const segmentCircleScratch = { tHit: 0, hitX: 0, hitY: 0 };
const shoulderInterceptScratch = { vx: 0, vy: -SHOULDER_PROJECTILE_SPEED, aimX: 0, aimY: 0 };

function getOrInitDeployables(state: SimState): DeployableEntity[] {
  if (!Array.isArray(state.deployables)) {
    state.deployables = [];
  }
  return state.deployables;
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
  value: number,
  fallback: number,
  min: number,
  max?: number,
): number {
  const safe = Number.isFinite(value) ? value : fallback;
  const lowered = safe < min ? min : safe;
  const clamped = max !== undefined && lowered > max ? max : lowered;
  return clamped === 0 ? 0 : clamped;
}

function getExpansionDirectTaxMult(state: SimState): number {
  const em = state.expansionMods;
  if (em === undefined) {
    return 1;
  }
  let taxMult = 1;
  if (em.hasOverkillConcussion === true) {
    taxMult *= sanitizeFinite(em.overkillDirectDamageMult ?? 0.88, 0.88, 0.05, 10);
  }
  if (em.hasEmberDetonator === true) {
    taxMult *= sanitizeFinite(em.emberDirectDamageMult ?? 0.8, 0.8, 0.05, 10);
  }
  if (em.hasArcConductor === true) {
    taxMult *= sanitizeFinite(em.arcDirectDamageMult ?? 0.84, 0.84, 0.05, 10);
  }
  if (em.hasArcPylon === true) {
    taxMult *= sanitizeFinite(em.pylonDirectDamageMult ?? 0.92, 0.92, 0.05, 10);
  }
  return taxMult;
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
  return Math.max(
    1,
    sanitizeFinite(spec.critMultiplier, DEFAULT_TURRET_SPEC.critMultiplier, 1, 100) + bonusMult,
  );
}

export function getEffectiveEmberAttachCooldownTicks(state: SimState): number {
  const em = state.expansionMods;
  const floorTicks = Math.max(1, Math.trunc(em?.emberAttachCooldownTicks ?? 15));
  const floorSec = floorTicks / TICK_RATE;
  const fireRate = Math.max(
    0.1,
    sanitizeFinite(state.turret.spec.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.1, 1_000),
  );
  const effectiveAttachCdSec = Math.max(floorSec, 0.9 / fireRate);
  return Math.max(1, Math.round(effectiveAttachCdSec * TICK_RATE));
}

function isAsherInvulnerable(asher: Asher): boolean {
  let engageY = BOSS_ENGAGE_Y;
  if (asher.isBoss && asher.tidebringerId !== undefined) {
    const def = TIDEBRINGER_BY_ID[asher.tidebringerId];
    const phaseIdx = (asher.formIndex ?? 1) - 1;
    if (def?.phases[phaseIdx]?.ruleOverride !== undefined) {
      const safeRadius = Number.isFinite(asher.radius)
        ? Math.max(0, Math.min(200, asher.radius))
        : 0;
      engageY = Math.max(BOSS_ENGAGE_Y, 130 + safeRadius);
    }
  }
  const entering = asher.isBoss && asher.entranceComplete !== true && asher.y < engageY;
  return (asher.phaseTransitionTicks ?? 0) > 0 || entering;
}

function isAsherEngageable(asher: Asher): boolean {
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
  if (disc < 0) {
    return false;
  }
  const tEntry = (-b - Math.sqrt(disc)) / (2 * a);
  if (tEntry < 0 || tEntry > 1) {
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
    while (deployables.length >= MAX_DEPLOYABLES) {
      if (!evictOldestNonPermanentDeployable(deployables)) {
        return;
      }
    }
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
  effect: ExpansionCardEffect,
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
        sanitizeFinite(effect.surgeHeatMultiplier, 0.55, 0.05, 10),
      );
      em.gearshiftSurgeDamageMult = round4(
        sanitizeFinite(effect.surgeDamageMultiplier, 1.18, 0.1, 10),
      );
      em.gearshiftBonusCritChance = round4(
        clamp(sanitizeFinite(effect.bonusCritChance, 0.25, 0, 1), 0, 1),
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
        sanitizeFinite(effect.redlineHeatMultiplier, 0.76, 0, 10),
      );
      em.redlineGovPierceBonus = Math.max(
        0,
        Math.trunc(sanitizeFinite(effect.redlinePierceBonus, 1, 0, 50)),
      );
      em.redlineGovMortarBlastMult = round4(
        sanitizeFinite(effect.redlineMortarBlastMult, 1.15, 0.1, 10),
      );
      em.redlineGovArmorShredBonus = round4(
        clamp(sanitizeFinite(effect.redlineArmorShredBonus, 0.08, 0, 1), 0, 1),
      );
      em.redlineGovForcedOverheatRatio = round4(
        clamp(sanitizeFinite(effect.forcedOverheatRatio, 0.9, 0.1, 1), 0.1, 1),
      );
      em.redlineGovSubRedlineDamageMult = round4(
        sanitizeFinite(effect.subRedlineDamageMultiplier, 0.82, 0.05, 10),
      );
      break;
    }

    case 'skewer_rupture_ramp': {
      em.hasSkewerRupture = true;
      em.skewerFirstHitDamageMult = round4(
        sanitizeFinite(effect.firstHitDamageMultiplier, 0.85, 0.05, 10),
      );
      em.skewerPerPierceBonus = round4(
        sanitizeFinite(effect.perPierceDamageBonus, 0.22, 0, 10),
      );
      em.skewerMaxRampStacks = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxRampStacks, 4, 1, 50)),
      );
      em.skewerTotalPierceRampHardCap = round4(
        sanitizeFinite(effect.totalPierceRampHardCap, 2.25, 1, 100),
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
        sanitizeFinite(effect.unbankedDamageMultiplier, 0.84, 0.05, 10),
      );
      em.guardrailBankedDamageMult = round4(
        sanitizeFinite(effect.bankedDamageMultiplier, 1.28, 0.05, 10),
      );
      em.guardrailBankedPierceBonus = Math.max(
        0,
        Math.trunc(sanitizeFinite(effect.bankedPierceBonus, 1, 0, 50)),
      );
      em.guardrailBankedArmorShredBonus = round4(
        clamp(sanitizeFinite(effect.bankedArmorShredBonus, 0.2, 0, 1), 0, 1),
      );
      em.guardrailBankedRangeMult = round4(
        sanitizeFinite(effect.bankedRangeMultiplier, 1.25, 0.5, 10),
      );
      break;
    }

    case 'overkill_concussion_blast': {
      em.hasOverkillConcussion = true;
      em.overkillDirectDamageMult = round4(
        sanitizeFinite(effect.directDamageMultiplier, 0.88, 0.05, 10),
      );
      em.overkillTransferRatio = round4(
        sanitizeFinite(effect.overkillTransferRatio, 0.65, 0, 10),
      );
      em.overkillRadiusRoadUnits = round2(
        sanitizeFinite(effect.radiusRoadUnits, 65, 1, 10_000),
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
        sanitizeFinite(effect.maxBlastBaseDamageMult, 1.5, 0.1, 100),
      );
      em.overkillMaxTriggersPerTick = Math.max(
        1,
        Math.trunc(sanitizeFinite(effect.maxTriggersPerTick, 2, 1, 20)),
      );
      em.overkillTriggersThisTick = 0;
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
        sanitizeFinite(effect.flatBlastDamage, 4, 0, 1_000_000),
      );
      em.emberBaseDamageScale = round4(
        sanitizeFinite(effect.baseDamageScale, 0.22, 0, 100),
      );
      em.emberAutoOverloadDamageMult = round4(
        sanitizeFinite(effect.autoOverloadDamageMultiplier, 0.5, 0.05, 10),
      );
      em.emberBlastRadiusRoadUnits = round2(
        sanitizeFinite(effect.blastRadiusRoadUnits, 66, 1, 10_000),
      );
      em.emberArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, 0.35, 0, 1), 0, 1),
      );
      em.emberBurnDurationTicks = Math.max(
        0,
        Math.round(sanitizeFinite(effect.burnDurationSec, 1.5, 0, 120) * TICK_RATE),
      );
      em.emberBurnDps = round2(sanitizeFinite(effect.burnDps, 12, 0, 1_000_000));
      em.emberHoldFireTicks = 0;
      em.globalEmberChargeCount = 0;
      break;
    }

    case 'arc_conductor_web': {
      em.hasArcConductor = true;
      em.arcDirectDamageMult = round4(
        sanitizeFinite(effect.directDamageMultiplier, 0.84, 0.05, 10),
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
        sanitizeFinite(effect.arcDamageRatio, 0.4, 0, 10),
      );
      em.arcArmorShred = round4(
        clamp(sanitizeFinite(effect.armorShred, 0.45, 0, 1), 0, 1),
      );
      em.arcDischargeCooldownDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.dischargeCooldownSec, 0.2, 0.02, 60) * TICK_RATE),
      );
      em.arcDischargeCooldownTicks = 0;
      break;
    }

    case 'aegis_shield_discharge': {
      em.hasAegisDischarge = true;
      const minMax = round2(sanitizeFinite(effect.minMaxBarrier, 48, 1, 1_000_000));
      em.aegisMinMaxBarrier = minMax;
      cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
      const tideStart = round2(sanitizeFinite(effect.tideStartShield, 24, 0, 1_000_000));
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
        Math.round(sanitizeFinite(effect.forgeCooldownSec, 0.25, 0.02, 60) * TICK_RATE),
      );
      em.aegisShieldCostPerTrigger = round2(
        sanitizeFinite(effect.shieldCostPerTrigger, 6, 0.1, 1_000_000),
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
        sanitizeFinite(effect.unempoweredDirectDamageMultiplier, 0.98, 0.05, 10),
      );
      em.aegisEmpoweredArmorShredBonus = round4(
        clamp(sanitizeFinite(effect.empoweredArmorShredBonus, 0.18, 0, 1), 0, 1),
      );
      em.aegisEmpoweredKnockbackRoadUnits = round2(
        sanitizeFinite(effect.empoweredKnockbackBonusRoadUnits, 15, 0, 10_000),
      );
      em.aegisUnshieldedIncomingMult = round4(
        sanitizeFinite(effect.unshieldedIncomingDamageMultiplier, 1.22, 1, 10),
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
        sanitizeFinite(effect.turretRangeRoadUnits, 360, 1, 10_000) * ROAD_TO_WORLD_SCALE,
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
      const frMult = sanitizeFinite(effect.mainTurretFireRateMultiplier, 0.9, 0.05, 10);
      const heatMult = sanitizeFinite(effect.mainTurretHeatMultiplier, 1.15, 0.05, 10);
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
        sanitizeFinite(effect.relayDamageRatio, 0.5, 0, 10),
      );
      em.pylonRelayArmorShred = round4(
        clamp(sanitizeFinite(effect.relayArmorShred, 0.45, 0, 1), 0, 1),
      );
      em.pylonRelayCooldownDurationTicks = Math.max(
        1,
        Math.round(sanitizeFinite(effect.relayCooldownSec, 0.4, 0.02, 60) * TICK_RATE),
      );
      em.pylonGlobalRelayCooldownTicks = 0;
      em.pylonDirectDamageMult = round4(
        sanitizeFinite(effect.mainTurretDirectDamageMultiplier, 0.92, 0.05, 10),
      );
      em.pylonHeatAccumulator = em.pylonHeatAccumulator ?? 0;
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

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const cm = state.cardMods;
  if (em.hasGearshiftSurge === true) {
    em.gearshiftCooldownTicks = 0;
    em.gearshiftSurgeActive = false;
    em.gearshiftSurgeWindowTicks = 0;
    em.gearshiftSurgeExpireTicks = 0;
    em.gearshiftSurgeShotsUsed = 0;
    em.sameTierFiringTicks = 0;
    em.gearshiftHoldReleaseTicks = 0;
  }
  if (em.hasOverkillConcussion === true) {
    em.overkillTriggersThisTick = 0;
  }
  if (em.hasEmberDetonator === true) {
    em.emberHoldFireTicks = 0;
    em.globalEmberChargeCount = 0;
  }
  if (em.hasArcConductor === true) {
    em.arcDischargeCooldownTicks = 0;
  }
  if (em.hasAegisDischarge === true) {
    em.aegisDischargeCooldownTicks = 0;
    em.aegisForgeCooldownTicks = 0;
    em.aegisEmpoweredRemainingTicks = 0;
    em.aegisEmpoweredShotsLeft = 0;
    em.aegisHitCounter = 0;
    const minMax = sanitizeFinite(em.aegisMinMaxBarrier ?? 48, 48, 1, 1_000_000);
    cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
    const tideStart = sanitizeFinite(em.aegisTideStartShield ?? 24, 24, 0, 1_000_000);
    const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, cm.ventBarrierMax);
    cm.ventBarrierHp = Math.min(cm.ventBarrierMax, Math.max(curBar, round2(tideStart)));
  }
  if (em.hasShoulderAutocannon === true) {
    const maxCharges = Math.max(1, Math.trunc(em.shoulderMaxAmmoCharges ?? 12));
    const startCharges = Math.max(0, Math.trunc(em.shoulderTideStartAmmoCharges ?? 3));
    em.shoulderAmmoCharges = Math.min(maxCharges, startCharges);
    em.shoulderChargeHeatAccumulator = 0;
    em.lastMainHitTick = -1;
    em.lastMainHitAsherId = 0;
    ensureShoulderAutocannons(state, events);
  }
  if (em.hasArcPylon === true) {
    em.pylonGlobalRelayCooldownTicks = 0;
  }
}

export function onLeaveCombatExpansion(state: SimState): void {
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

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  if (em.hasGearshiftSurge === true) {
    em.gearshiftSurgeActive = false;
    em.gearshiftSurgeWindowTicks = 0;
    em.gearshiftSurgeExpireTicks = 0;
    em.gearshiftSurgeShotsUsed = 0;
    em.sameTierFiringTicks = 0;
    em.gearshiftHoldReleaseTicks = 0;
  }
  if (em.hasOverkillConcussion === true) {
    em.overkillTriggersThisTick = 0;
  }
  if (em.hasEmberDetonator === true) {
    em.emberHoldFireTicks = 0;
    em.globalEmberChargeCount = 0;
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
  }
}

export function onEnterOverheatExpansion(state: SimState): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  if (em.hasGearshiftSurge === true) {
    em.gearshiftSurgeActive = false;
    em.gearshiftSurgeWindowTicks = 0;
    em.gearshiftSurgeExpireTicks = 0;
    em.sameTierFiringTicks = 0;
    em.gearshiftHoldReleaseTicks = 0;
  }
}

/**
 * Unconditionally ticks expansion cooldowns and asher debuff timers at start of tick.
 * Ensures #21 gearshiftCooldownTicks always counts down even when surge is inactive,
 * #35 per-tick trigger counter resets cleanly, #56 global relay cooldown decays,
 * and #36 expiring ember charges cleanly deduct from expansionMods.globalEmberChargeCount.
 */
export function stepExpansionTickTimers(state: SimState): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }

  if (em.hasOverkillConcussion === true && (em.overkillTriggersThisTick ?? 0) !== 0) {
    em.overkillTriggersThisTick = 0;
  }
  if (em.hasGearshiftSurge === true && (em.gearshiftCooldownTicks ?? 0) > 0) {
    em.gearshiftCooldownTicks = Math.max(0, Math.trunc(em.gearshiftCooldownTicks) - 1);
  }
  if (em.hasArcConductor === true && (em.arcDischargeCooldownTicks ?? 0) > 0) {
    em.arcDischargeCooldownTicks = Math.max(0, Math.trunc(em.arcDischargeCooldownTicks) - 1);
  }
  if (em.hasAegisDischarge === true && (em.aegisDischargeCooldownTicks ?? 0) > 0) {
    em.aegisDischargeCooldownTicks = Math.max(
      0,
      Math.trunc(em.aegisDischargeCooldownTicks) - 1,
    );
  }
  if (em.hasAegisDischarge === true && (em.aegisForgeCooldownTicks ?? 0) > 0) {
    em.aegisForgeCooldownTicks = Math.max(
      0,
      Math.trunc(em.aegisForgeCooldownTicks) - 1,
    );
  }
  if (em.hasAegisDischarge === true && (em.aegisEmpoweredRemainingTicks ?? 0) > 0) {
    const nextEmpRem = Math.max(0, Math.trunc(em.aegisEmpoweredRemainingTicks) - 1);
    em.aegisEmpoweredRemainingTicks = nextEmpRem;
    if (nextEmpRem <= 0) {
      em.aegisEmpoweredShotsLeft = 0;
    }
  }
  if (em.hasArcPylon === true && (em.pylonGlobalRelayCooldownTicks ?? 0) > 0) {
    em.pylonGlobalRelayCooldownTicks = Math.max(
      0,
      Math.trunc(em.pylonGlobalRelayCooldownTicks) - 1,
    );
  }

  if (state.phase !== 'combat') {
    return;
  }

  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.hp <= 0) {
      continue;
    }
    if ((a.ruptureMarkTicksLeft ?? 0) > 0) {
      const nextRupture = Math.max(0, Math.trunc(a.ruptureMarkTicksLeft!) - 1);
      a.ruptureMarkTicksLeft = nextRupture;
      if (nextRupture <= 0) {
        a.ruptureBonusRatio = 0;
      }
    }
    if ((a.arcAnchorTicksLeft ?? 0) > 0) {
      a.arcAnchorTicksLeft = Math.max(0, Math.trunc(a.arcAnchorTicksLeft!) - 1);
    }
    if ((a.emberChargeCount ?? 0) > 0) {
      const curTicks = Math.max(0, Math.trunc(a.emberChargeTicksLeft ?? 0));
      const nextTicks = Math.max(0, curTicks - 1);
      a.emberChargeTicksLeft = nextTicks;
      if (nextTicks <= 0) {
        const expiredCharges = Math.max(0, Math.trunc(a.emberChargeCount!));
        a.emberChargeCount = 0;
        if (expiredCharges > 0 && em.hasEmberDetonator === true) {
          em.globalEmberChargeCount = Math.max(
            0,
            Math.trunc(em.globalEmberChargeCount ?? 0) - expiredCharges,
          );
        }
      }
    }
  }
}

export function onThrottleChangeExpansion(
  state: SimState,
  prevTier: ThrottleTier,
  nextTier: ThrottleTier,
): boolean {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasGearshiftSurge !== true ||
    nextTier === prevTier ||
    state.phase !== 'combat' ||
    state.turret.overheated
  ) {
    return false;
  }

  // Only a successful surge trigger resets stale-tier tax; shifting during cooldown cannot cheese it
  if ((em.gearshiftCooldownTicks ?? 0) <= 0) {
    em.sameTierFiringTicks = 0;
    em.gearshiftHoldReleaseTicks = 0;
    em.gearshiftCooldownTicks = em.gearshiftTriggerCooldownTicks ?? 156;
    em.gearshiftSurgeActive = true;
    em.gearshiftSurgeWindowTicks = em.gearshiftWindowDurationTicks ?? 48;
    em.gearshiftSurgeExpireTicks = GEARSHIFT_EXPIRE_TICKS;
    em.gearshiftSurgeShotsUsed = 0;
    return true;
  }
  return false;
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
      sanitizeFinite(em.redlineGovForcedOverheatRatio ?? 0.9, 0.9, 0.1, 1),
      0.1,
      1,
    );
    return state.turret.heat >= maxHeat * forcedRatio - 1e-9;
  }
  return state.turret.heat >= maxHeat;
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
  out.isAegisForgeShot = false;
  out.wallBouncesLeft = 0;

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const cm = state.cardMods;

  // #21 换档脉涌: positive 0.55x heat & +18% surge direct/return/mortar-main damage (never forces redline)
  if (em.hasGearshiftSurge === true) {
    const minShots = em.gearshiftMinShots ?? 1;
    const maxShots = em.gearshiftMaxShots ?? 4;
    const shotsUsed = em.gearshiftSurgeShotsUsed ?? 0;
    const spanTicks = em.gearshiftSurgeWindowTicks ?? 0;
    const expireTicks = em.gearshiftSurgeExpireTicks ?? 0;
    const surgeApplies =
      em.gearshiftSurgeActive === true &&
      expireTicks > 0 &&
      shotsUsed < maxShots &&
      (spanTicks > 0 || shotsUsed < minShots);

    if (surgeApplies) {
      out.heatMult *= sanitizeFinite(em.gearshiftSurgeHeatMult ?? 0.55, 0.55, 0.05, 10);
      out.directDamageMult *= sanitizeFinite(em.gearshiftSurgeDamageMult ?? 1.18, 1.18, 0.1, 10);
      out.bonusCritChance += clamp(em.gearshiftBonusCritChance ?? 0.25, 0, 1);
      const nextUsed = shotsUsed + 1;
      em.gearshiftSurgeShotsUsed = nextUsed;
      em.gearshiftSurgeExpireTicks = GEARSHIFT_EXPIRE_TICKS;
      if (nextUsed >= maxShots || (spanTicks <= 0 && nextUsed >= minShots)) {
        em.gearshiftSurgeActive = false;
      }
    } else if (
      (em.sameTierFiringTicks ?? 0) >= (em.gearshiftStaleThresholdTicks ?? 132)
    ) {
      out.heatMult *= sanitizeFinite(em.gearshiftStaleHeatMult ?? 1.3, 1.3, 1, 10);
    }
  }

  // #22 红线稳压阀 (strictly evaluates REAL heatRatioBeforeShot)
  if (em.hasRedlineGovernor === true) {
    const forcedRatio = clamp(
      sanitizeFinite(em.redlineGovForcedOverheatRatio ?? 0.9, 0.9, 0.1, 1),
      0.1,
      1,
    );
    if (heatRatioBeforeShot < redlineMinRatio - 1e-9) {
      const subMult = sanitizeFinite(em.redlineGovSubRedlineDamageMult ?? 0.82, 0.82, 0.05, 10);
      out.directDamageMult *= subMult;
      out.burnDpsMult *= subMult;
    } else if (
      !state.turret.overheated &&
      heatRatioBeforeShot >= redlineMinRatio - 1e-9 &&
      heatRatioBeforeShot < forcedRatio - 1e-9
    ) {
      out.heatMult *= sanitizeFinite(em.redlineGovHeatMult ?? 0.76, 0.76, 0, 10);
      out.extraArmorShred += clamp(
        sanitizeFinite(em.redlineGovArmorShredBonus ?? 0.08, 0.08, 0, 1),
        0,
        1,
      );
      out.extraPierce += Math.max(0, Math.trunc(em.redlineGovPierceBonus ?? 1));
      out.mortarBlastMult *= sanitizeFinite(
        em.redlineGovMortarBlastMult ?? 1.15,
        1.15,
        0.1,
        10,
      );
    }
  }

  // #29 护栏折轨
  if ((em.guardrailMaxWallBounces ?? 0) > 0) {
    out.wallBouncesLeft = Math.max(0, Math.trunc(em.guardrailMaxWallBounces));
  }

  // Direct-damage-only tradeoffs (#35, #36, #42, #56 — burn zones unaffected)
  if (em.hasOverkillConcussion === true) {
    out.directDamageMult *= sanitizeFinite(em.overkillDirectDamageMult ?? 0.88, 0.88, 0.05, 10);
  }
  if (em.hasEmberDetonator === true) {
    out.directDamageMult *= sanitizeFinite(em.emberDirectDamageMult ?? 0.8, 0.8, 0.05, 10);
  }
  if (em.hasArcConductor === true) {
    out.directDamageMult *= sanitizeFinite(em.arcDirectDamageMult ?? 0.84, 0.84, 0.05, 10);
  }
  if (em.hasArcPylon === true) {
    out.directDamageMult *= sanitizeFinite(em.pylonDirectDamageMult ?? 0.92, 0.92, 0.05, 10);
  }

  // #49 蓄盾重轰: Tier 0 forges shield on hits; Tier 2/3 spends 6 shield to open 0.40s (1-4 shots) empower span (1.32x);
  // unempowered main shots (Tier 0, Tier 1, or Tier 2/3 without active span/discharge) deal 0.98x direct damage (burn unaffected).
  if (em.hasAegisDischarge === true) {
    const unempMult = sanitizeFinite(em.aegisUnempoweredDirectMult ?? 0.98, 0.98, 0.05, 10);
    const applyAegisEmpower = (): void => {
      out.isShieldEmpowered = true;
      out.directDamageMult *= sanitizeFinite(em.aegisEmpoweredDamageMult ?? 1.32, 1.32, 0.1, 10);
      out.extraArmorShred += clamp(
        sanitizeFinite(em.aegisEmpoweredArmorShredBonus ?? 0.18, 0.18, 0, 1),
        0,
        1,
      );
      const totalKbPx =
        sanitizeFinite(em.aegisEmpoweredKnockbackRoadUnits ?? 15, 15, 0, 10_000) *
        ROAD_TO_WORLD_SCALE;
      const safeCount = Math.max(1, projectileCount);
      out.extraKnockbackPerProj = (totalKbPx / safeCount) * snareKnockbackMult;
    };

    if (state.turret.throttleTier === 0) {
      out.isAegisForgeShot = true;
      out.directDamageMult *= unempMult;
    } else if (state.turret.throttleTier >= 2) {
      const activeSpanTicks = Math.max(0, Math.trunc(em.aegisEmpoweredRemainingTicks ?? 0));
      const activeShotsLeft = Math.max(0, Math.trunc(em.aegisEmpoweredShotsLeft ?? 0));
      if (activeSpanTicks > 0 && activeShotsLeft > 0) {
        const nextShotsLeft = activeShotsLeft - 1;
        em.aegisEmpoweredShotsLeft = nextShotsLeft;
        if (nextShotsLeft <= 0) {
          em.aegisEmpoweredRemainingTicks = 0;
        }
        applyAegisEmpower();
      } else {
        const cost = sanitizeFinite(em.aegisShieldCostPerTrigger ?? 6, 6, 0.1, 1_000_000);
        if (
          cm.ventBarrierHp >= cost - 1e-9 &&
          (em.aegisDischargeCooldownTicks ?? 0) <= 0
        ) {
          cm.ventBarrierHp = Math.max(0, round2(cm.ventBarrierHp - cost));
          em.aegisDischargeCooldownTicks = em.aegisDischargeIntervalTicks ?? 18;
          const maxSpanShots = Math.max(
            1,
            Math.trunc(em.aegisEmpoweredMaxShots > 0 ? em.aegisEmpoweredMaxShots : 4),
          );
          const followUpShots = maxSpanShots - 1;
          if (followUpShots > 0) {
            const spanTicks = Math.max(
              1,
              Math.trunc(em.aegisEmpoweredWindowTicks > 0 ? em.aegisEmpoweredWindowTicks : 24),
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

  // #55 路肩自律哨炮: strictly Tier 1/2/3 main shots accumulate heat-equivalent ammo charges (cap 12)
  if (em.hasShoulderAutocannon === true && state.turret.throttleTier >= 1) {
    const maxCharges = Math.max(1, Math.trunc(em.shoulderMaxAmmoCharges ?? 12));
    let curCharges = Math.max(0, Math.trunc(em.shoulderAmmoCharges ?? 0));
    if (curCharges >= maxCharges) {
      em.shoulderChargeHeatAccumulator = 0;
    } else {
      const heatPerCharge = sanitizeFinite(em.shoulderHeatPerCharge ?? 10, 10, 0.1, 1_000_000);
      const floorRatio = sanitizeFinite(em.shoulderMinBaseHeatFloorRatio ?? 0.85, 0.85, 0, 10);
      const heatCredit = Math.max(
        Math.max(0, actualHeatAdded),
        Math.max(0, baseHeatPerShot) * floorRatio,
      );
      let acc =
        sanitizeFinite(em.shoulderChargeHeatAccumulator ?? 0, 0, 0, 1_000_000) + heatCredit;
      while (acc >= heatPerCharge - 1e-9 && curCharges < maxCharges) {
        acc = Math.max(0, round4(acc - heatPerCharge));
        curCharges += 1;
      }
      em.shoulderAmmoCharges = curCharges;
      em.shoulderChargeHeatAccumulator = curCharges >= maxCharges ? 0 : round4(acc);
    }
  }

  // #56 公路导电塔: accumulate equivalent heat & spawn arc_pylon at clamped aim
  if (em.hasArcPylon === true) {
    const floorRatio = sanitizeFinite(em.pylonMinBaseHeatFloorRatio ?? 0.85, 0.85, 0, 10);
    const threshold = sanitizeFinite(em.pylonHeatThreshold ?? 125, 125, 1, 1_000_000);
    const heatCredit = Math.max(
      Math.max(0, actualHeatAdded),
      Math.max(0, baseHeatPerShot) * floorRatio,
    );
    let acc = sanitizeFinite(em.pylonHeatAccumulator ?? 0, 0, 0, 1_000_000) + heatCredit;

    if (acc >= threshold - 1e-9) {
      const turret = state.turret;
      const fallbackX = turret.x + Math.cos(turret.aimAngle) * 320;
      const fallbackY = turret.y + Math.sin(turret.aimAngle) * 320;
      const rawX = Number.isFinite(input.aimX) ? input.aimX : fallbackX;
      const rawY = Number.isFinite(input.aimY) ? input.aimY : fallbackY;
      const px = clamp(rawX, PYLON_MIN_X, PYLON_MAX_X);
      const py = clamp(rawY, PYLON_MIN_Y, PYLON_MAX_Y);
      const maxActive = Math.max(1, Math.trunc(em.pylonMaxActive ?? 2));
      const lifetimeTicks = Math.max(1, Math.trunc(em.pylonLifetimeTicks ?? 600));
      const pulseIntervalTicks = Math.max(1, Math.trunc(em.pylonPulseIntervalTicks ?? 90));

      while (acc >= threshold - 1e-9) {
        acc = Math.max(0, round4(acc - threshold));
        spawnArcPylon(state, px, py, maxActive, lifetimeTicks, pulseIntervalTicks, events);
      }
    }
    em.pylonHeatAccumulator = round4(acc);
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
  while (deployables.length >= MAX_DEPLOYABLES) {
    if (!evictOldestNonPermanentDeployable(deployables)) {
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
): boolean {
  const em = state.expansionMods;
  if (charges <= 0 || em === undefined) {
    return false;
  }

  const flatDmg = sanitizeFinite(em.emberFlatBlastDamage ?? 4, 4, 0, 1_000_000);
  const scale = sanitizeFinite(em.emberBaseDamageScale ?? 0.22, 0.22, 0, 100);
  const overloadMult = isAutoOverload
    ? sanitizeFinite(em.emberAutoOverloadDamageMult ?? 0.5, 0.5, 0.05, 10)
    : 1;
  const specDmg = sanitizeFinite(state.turret.spec.damage, DEFAULT_TURRET_SPEC.damage, 0, 1_000_000);
  const projCount = Math.max(
    1,
    Math.trunc(sanitizeFinite(state.turret.spec.projectileCount, 1, 1, 64)),
  );
  const blastDamage = charges * (flatDmg + specDmg * Math.sqrt(projCount) * scale) * overloadMult;
  const radiusPx =
    sanitizeFinite(em.emberBlastRadiusRoadUnits ?? 66, 66, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const armorShred = clamp(sanitizeFinite(em.emberArmorShred ?? 0.35, 0.35, 0, 1), 0, 1);

  emberBlastTargetsScratch.length = 0;
  let anyKilled = false;
  let hitCount = 0;
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const other = ashers[i]!;
      if (!isAsherEngageable(other)) {
        continue;
      }
      const dx = other.x - detX;
      const dy = other.y - detY;
      const reach = radiusPx + other.radius;
      if (dx * dx + dy * dy <= reach * reach) {
        emberBlastTargetsScratch.push(other);
      }
    }
    if (emberBlastTargetsScratch.length > 1) {
      emberBlastTargetsScratch.sort(compareAshersById);
    }

    for (let i = 0; i < emberBlastTargetsScratch.length; i += 1) {
      const target = emberBlastTargetsScratch[i]!;
      if (!isAsherEngageable(target)) {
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
      callbacks.applyDamage(
        state,
        target,
        {
          rawDamage: effectiveBlastDamage,
          armorShred,
          hitX: target.x,
          hitY: target.y,
          angle,
          isCrit: false,
          piercedCount: 0,
          damageSource: 'ember_detonate',
        },
        events,
      );
      hitCount += 1;
      if (target.hp <= 0) {
        anyKilled = true;
        callbacks.markAsherKilled?.();
      }
      callbacks.syncGridAdditions?.();
    }
  } finally {
    emberBlastTargetsScratch.length = 0;
  }

  // Only intentional 0.50s hold-fire detonation leaves a burn zone; 4-stack auto-overload pops early without burn zone
  const burnDurationTicks = Math.max(0, Math.trunc(em.emberBurnDurationTicks ?? 90));
  const burnDps = sanitizeFinite(em.emberBurnDps ?? 12, 12, 0, 1_000_000);
  if (
    !isAutoOverload &&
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
    });
  }

  events.push({
    type: 'ember_detonate',
    tick: state.tick,
    x: detX,
    y: detY,
    radiusPx,
    charges,
    damage: blastDamage,
    hitCount,
  });

  return anyKilled;
}

function detonateEmberTarget(
  state: SimState,
  carrier: Asher,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): boolean {
  const em = state.expansionMods;
  const charges = Math.max(0, Math.trunc(carrier.emberChargeCount ?? 0));
  if (charges <= 0 || em === undefined) {
    return false;
  }

  carrier.emberChargeCount = 0;
  carrier.emberChargeTicksLeft = 0;
  em.globalEmberChargeCount = Math.max(
    0,
    Math.trunc(em.globalEmberChargeCount ?? 0) - charges,
  );

  return detonateEmberAtPosition(state, carrier.x, carrier.y, charges, events, callbacks, true);
}

export function stepTurretPostFireExpansion(
  state: SimState,
  input: SimInput,
  firedThisTick: boolean,
  wantsFire: boolean,
  overheatedBeforeThrottle: boolean,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const turret = state.turret;

  // #21 换档脉涌: surge span decay & stale-tier counter
  if (em.hasGearshiftSurge === true && state.phase === 'combat') {
    if (em.gearshiftSurgeActive === true) {
      const nextSpan = Math.max(0, Math.trunc(em.gearshiftSurgeWindowTicks ?? 0) - 1);
      em.gearshiftSurgeWindowTicks = nextSpan;
      if (firedThisTick) {
        em.gearshiftSurgeExpireTicks = GEARSHIFT_EXPIRE_TICKS;
      } else {
        em.gearshiftSurgeExpireTicks = Math.max(
          0,
          Math.trunc(em.gearshiftSurgeExpireTicks ?? 0) - 1,
        );
      }
      const minShots = em.gearshiftMinShots ?? 1;
      const maxShots = em.gearshiftMaxShots ?? 4;
      const shotsUsed = em.gearshiftSurgeShotsUsed ?? 0;
      if (
        em.gearshiftSurgeExpireTicks <= 0 ||
        shotsUsed >= maxShots ||
        (nextSpan <= 0 && shotsUsed >= minShots)
      ) {
        em.gearshiftSurgeActive = false;
      }
    }

    if (wantsFire && !turret.overheated) {
      em.gearshiftHoldReleaseTicks = 0;
      em.sameTierFiringTicks = Math.trunc(em.sameTierFiringTicks ?? 0) + 1;
    } else {
      const releaseTicks = Math.trunc(em.gearshiftHoldReleaseTicks ?? 0) + 1;
      em.gearshiftHoldReleaseTicks = releaseTicks;
      if (releaseTicks > GEARSHIFT_RELEASE_DECAY_DELAY_TICKS) {
        em.sameTierFiringTicks = Math.max(0, Math.trunc(em.sameTierFiringTicks ?? 0) - 2);
      }
    }
  }

  // #36 埋信引燃栓: continuous hold-fire release OR overheated ceasefire for 30 ticks -> synchronous mass detonation in ascending id order
  if (em.hasEmberDetonator === true) {
    void overheatedBeforeThrottle;
    if (
      state.phase === 'combat' &&
      !firedThisTick &&
      (input.holdFire === false || state.turret.overheated)
    ) {
      const nextHold = Math.trunc(em.emberHoldFireTicks ?? 0) + 1;
      em.emberHoldFireTicks = nextHold;
      const requiredTicks = Math.max(1, Math.trunc(em.emberHoldFireDetonateTicks ?? 30));
      if (nextHold >= requiredTicks && (em.globalEmberChargeCount ?? 0) > 0) {
        emberMassQueueScratch.length = 0;
        emberMassXScratch.length = 0;
        emberMassYScratch.length = 0;
        emberMassChargesScratch.length = 0;
        emberTargetBlastCountScratch.clear();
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
            const charges = Math.max(0, Math.trunc(carrier.emberChargeCount ?? 0));
            if (charges <= 0) {
              continue;
            }
            carrier.emberChargeCount = 0;
            carrier.emberChargeTicksLeft = 0;
            totalDetonatedCharges += charges;
            emberMassXScratch.push(carrier.x);
            emberMassYScratch.push(carrier.y);
            emberMassChargesScratch.push(charges);
          }
          if (totalDetonatedCharges > 0) {
            em.globalEmberChargeCount = Math.max(
              0,
              Math.trunc(em.globalEmberChargeCount ?? 0) - totalDetonatedCharges,
            );
          }
          for (let i = 0; i < emberMassChargesScratch.length; i += 1) {
            if (
              detonateEmberAtPosition(
                state,
                emberMassXScratch[i]!,
                emberMassYScratch[i]!,
                emberMassChargesScratch[i]!,
                events,
                callbacks,
                false,
                emberTargetBlastCountScratch,
              )
            ) {
              anyKilled = true;
            }
          }
        } finally {
          emberMassQueueScratch.length = 0;
          emberMassXScratch.length = 0;
          emberMassYScratch.length = 0;
          emberMassChargesScratch.length = 0;
          emberTargetBlastCountScratch.clear();
        }
        em.emberHoldFireTicks = 0;
        if (anyKilled) {
          compactDeadAshersInPlace(state);
        }
      }
    } else {
      em.emberHoldFireTicks = 0;
    }
  }
}

/**
 * Computes combined damage multiplier for #28 Skewer Rupture (merged additively with
 * projectile native pierceDamageRamp and hard-capped at totalPierceRampHardCap = 2.25x)
 * and #29 Guardrail Bankshot (unbanked 0.84x / banked 1.28x).
 */
export function computePierceAndBankshotMult(
  state: SimState,
  proj: Projectile,
  piercedSoFar: number,
  isLinearBallistic: boolean,
): number {
  if (proj.isDeployableShot === true) {
    return 1;
  }

  const em = state.expansionMods;
  const nativeRamp =
    piercedSoFar > 0 && proj.pierceDamageRamp !== undefined && proj.pierceDamageRamp > 0
      ? proj.pierceDamageRamp
      : 0;
  const nativeCappedN = Math.min(piercedSoFar, ASHLANCE_NATIVE_RAMP_MAX_STACKS);
  let mult = 1;

  if (
    em !== undefined &&
    em.hasSkewerRupture === true &&
    proj.bouncedCount === 0 &&
    proj.isRicochetShot !== true
  ) {
    if (piercedSoFar === 0) {
      mult *= sanitizeFinite(em.skewerFirstHitDamageMult ?? 0.85, 0.85, 0.05, 10);
    } else {
      const maxStacks = Math.max(1, Math.trunc(em.skewerMaxRampStacks ?? 4));
      const perPierce = sanitizeFinite(em.skewerPerPierceBonus ?? 0.22, 0.22, 0, 10);
      const cappedN = Math.min(piercedSoFar, maxStacks);
      const rawHardCap = sanitizeFinite(em.skewerTotalPierceRampHardCap ?? 2.25, 2.25, 0, 100);
      const hardCap = rawHardCap > 0 ? rawHardCap : 2.25;
      // Merge additively with ashlance native pierceDamageRamp and clamp <= totalPierceRampHardCap (2.25x)
      mult *= Math.min(1 + nativeCappedN * nativeRamp + cappedN * perPierce, hardCap);
    }
  } else if (nativeRamp > 0) {
    mult *= 1 + nativeCappedN * nativeRamp;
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
        ? sanitizeFinite(em.guardrailBankedDamageMult ?? 1.28, 1.28, 0.05, 10)
        : sanitizeFinite(em.guardrailUnbankedDamageMult ?? 0.84, 0.84, 0.05, 10);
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
      em.hasRedlineGovernor === true);
  const ruptureBonus =
    (asher.ruptureMarkTicksLeft ?? 0) > 0
      ? clamp(sanitizeFinite(asher.ruptureBonusRatio ?? 0, 0, 0, 10), 0, 10)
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
  if (condMult <= EXPANSION_COND_MULT_SOFT_START) {
    return rawDamage;
  }

  const headroom = EXPANSION_COND_MULT_HARD_CEILING - EXPANSION_COND_MULT_SOFT_START;
  const excess = condMult - EXPANSION_COND_MULT_SOFT_START;
  const cappedCondMult =
    EXPANSION_COND_MULT_SOFT_START + headroom * (excess / (excess + headroom));
  return (cappedCondMult * refUnit) / ruptureMult;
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
    proj.bouncedCount > 0 ||
    (proj.wallBouncesLeft ?? 0) <= 0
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
  proj.wallBouncesLeft = Math.max(0, Math.trunc(proj.wallBouncesLeft ?? 1) - 1);
  proj.hasWallBounced = true;
  // Preserve proj.hitIds so enemies hit pre-bounce can never suffer a 0.84 + 1.28 double-hit;
  // reset post-bounce pierce ramp counter so pre-bounce pierces do not carry across wall reflection.
  proj.piercedCount = 0;
  proj.pierceLeft += Math.max(0, Math.trunc(em?.guardrailBankedPierceBonus ?? 1));
  proj.armorShredBonus = clamp(
    sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1) +
      clamp(sanitizeFinite(em?.guardrailBankedArmorShredBonus ?? 0.2, 0.2, 0, 1), 0, 1),
    0,
    1,
  );
  if (proj.maxRange !== undefined && proj.maxRange > 0) {
    if (proj.falloffMaxRange === undefined) {
      proj.falloffMaxRange = proj.maxRange;
    }
    const rangeMult = sanitizeFinite(em?.guardrailBankedRangeMult ?? 1.25, 1.25, 0.5, 10);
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
    if (!isAsherEngageable(a)) {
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
): number {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasArcConductor !== true ||
    (em.arcDischargeCooldownTicks ?? 0) > 0 ||
    !(triggerDamage > 0) ||
    (maxTotalArcEvents !== undefined && maxTotalArcEvents <= 0)
  ) {
    return 0;
  }

  const searchRadiusPx =
    sanitizeFinite(em.arcChainRadiusRoadUnits ?? 165, 165, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const baseMaxHops = Math.max(1, Math.trunc(em.arcMaxHops ?? 4));
  const specDmg = sanitizeFinite(
    state.turret.spec.damage,
    DEFAULT_TURRET_SPEC.damage,
    0,
    1_000_000,
  );
  const cappedTriggerDmg =
    specDmg > 0 ? Math.min(triggerDamage, specDmg * ARC_PRECRIT_TRIGGER_CAP_MULT) : triggerDamage;
  const arcDamage = cappedTriggerDmg * sanitizeFinite(em.arcDamageRatio ?? 0.4, 0.4, 0, 10);
  const arcShred = clamp(sanitizeFinite(em.arcArmorShred ?? 0.45, 0.45, 0, 1), 0, 1);

  arcVisitedAsherIdsScratch.length = 0;
  arcVisitedPylonIdsScratch.length = 0;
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
        const dx = reboundTarget.x - curX;
        const dy = reboundTarget.y - curY;
        const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
        callbacks.applyDamage(
          state,
          reboundTarget,
          {
            rawDamage: arcDamage,
            armorShred: arcShred,
            hitX: reboundTarget.x,
            hitY: reboundTarget.y,
            angle,
            isCrit: false,
            piercedCount: 0,
            damageSource: 'arc_chain',
          },
          events,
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
          toX: reboundTarget.x,
          toY: reboundTarget.y,
          damage: arcDamage,
          viaPylon: true,
        });
        curX = reboundTarget.x;
        curY = reboundTarget.y;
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
          !isAsherEngageable(a) ||
          (a.arcAnchorTicksLeft ?? 0) <= 0 ||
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
            d.remainingTicks <= 0 ||
            hasId(arcVisitedPylonIdsScratch, d.id)
          ) {
            continue;
          }
          const dx = d.x - curX;
          const dy = d.y - curY;
          const distSq = dx * dx + dy * dy;
          const reach = searchRadiusPx + d.radius;
          if (distSq <= reach * reach) {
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
        const dx = bestAsher.x - curX;
        const dy = bestAsher.y - curY;
        const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
        callbacks.applyDamage(
          state,
          bestAsher,
          {
            rawDamage: arcDamage,
            armorShred: arcShred,
            hitX: bestAsher.x,
            hitY: bestAsher.y,
            angle,
            isCrit: false,
            piercedCount: 0,
            damageSource: 'arc_chain',
          },
          events,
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
          toX: bestAsher.x,
          toY: bestAsher.y,
          damage: arcDamage,
          viaPylon: false,
        });
        curX = bestAsher.x;
        curY = bestAsher.y;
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
        });
        curX = bestPylon.x;
        curY = bestPylon.y;
        curIsFromPylon = true;
        hopsDone += 1;
      }
    }
  } finally {
    arcVisitedAsherIdsScratch.length = 0;
    arcVisitedPylonIdsScratch.length = 0;
  }

  // Empty-hop protection: only consume cooldown and start anchor if >= 1 valid hop occurred
  if (hopsDone >= 1) {
    em.arcDischargeCooldownTicks = em.arcDischargeCooldownDurationTicks ?? 12;
    if (startAsher !== null) {
      startAsher.arcAnchorTicksLeft = 0;
    }
  }

  return hopsDone;
}

function attachEmberChargeToTarget(
  state: SimState,
  target: Asher,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasEmberDetonator !== true || !isAsherEngageable(target)) {
    return false;
  }
  const attachCd = getEffectiveEmberAttachCooldownTicks(state);
  const maxGlobal = Math.max(1, Math.trunc(em.emberMaxGlobalCharges ?? 40));
  const maxPerTarget = Math.max(1, Math.trunc(em.emberMaxChargesPerTarget ?? 4));
  const lastAttach = target.emberLastAttachTick ?? -999;
  if (state.tick - lastAttach < attachCd) {
    return false;
  }
  let globalCount = Math.max(0, Math.trunc(em.globalEmberChargeCount ?? 0));
  if (globalCount >= maxGlobal) {
    // At global cap (40): evict 1 charge from oldest carrier (lowest remaining ticks, tie-break lowest attach tick, then lowest id)
    let oldest: Asher | null = null;
    let oldestRemTicks = Number.POSITIVE_INFINITY;
    let oldestAttachTick = Number.POSITIVE_INFINITY;
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.id === target.id || a.hp <= 0 || (a.emberChargeCount ?? 0) <= 0) {
        continue;
      }
      const rem = a.emberChargeTicksLeft ?? Number.POSITIVE_INFINITY;
      const att = a.emberLastAttachTick ?? -999;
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
    if (oldest === null) {
      return false;
    }
    const nextOldestCount = Math.max(0, Math.trunc(oldest.emberChargeCount ?? 0) - 1);
    oldest.emberChargeCount = nextOldestCount;
    if (nextOldestCount <= 0) {
      oldest.emberChargeTicksLeft = 0;
    }
    globalCount = Math.max(0, globalCount - 1);
    em.globalEmberChargeCount = globalCount;
  }

  const nextCharges = Math.max(0, Math.trunc(target.emberChargeCount ?? 0)) + 1;
  target.emberChargeCount = nextCharges;
  target.emberChargeTicksLeft = Math.max(1, Math.trunc(em.emberChargeDurationTicks ?? 360));
  target.emberLastAttachTick = state.tick;
  em.globalEmberChargeCount = globalCount + 1;
  if (nextCharges >= maxPerTarget) {
    detonateEmberTarget(state, target, events, callbacks);
  }
  return true;
}

function findEmberTransferTarget(
  state: SimState,
  deadAsher: Asher,
): Asher | null {
  const em = state.expansionMods;
  if (em === undefined) {
    return null;
  }
  const attachCd = getEffectiveEmberAttachCooldownTicks(state);
  const maxPerTarget = Math.max(1, Math.trunc(em.emberMaxChargesPerTarget ?? 4));
  let best: Asher | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (
      a.id === deadAsher.id ||
      !isAsherEngageable(a) ||
      (a.emberChargeCount ?? 0) >= maxPerTarget ||
      state.tick - (a.emberLastAttachTick ?? -999) < attachCd
    ) {
      continue;
    }
    const dx = a.x - deadAsher.x;
    const dy = a.y - deadAsher.y;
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
  if (em === undefined || em.hasArcConductor !== true || target.hp <= 0) {
    return;
  }
  target.arcAnchorTicksLeft = Math.max(1, Math.trunc(em.arcAnchorDurationTicks ?? 270));
  target.arcAnchorAttachedTick = state.tick;
  const maxAnchors = Math.max(1, Math.trunc(em.arcMaxGlobalAnchors ?? 8));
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
      if (a.id === target.id || a.hp <= 0 || (a.arcAnchorTicksLeft ?? 0) <= 0) {
        continue;
      }
      const t = a.arcAnchorAttachedTick ?? -999;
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

function findArcTransferTarget(state: SimState, deadAsher: Asher): Asher | null {
  let bestUnanchored: Asher | null = null;
  let bestUnanchoredDistSq = Number.POSITIVE_INFINITY;
  let bestAny: Asher | null = null;
  let bestAnyDistSq = Number.POSITIVE_INFINITY;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.id === deadAsher.id || !isAsherEngageable(a)) {
      continue;
    }
    const dx = a.x - deadAsher.x;
    const dy = a.y - deadAsher.y;
    const distSq = dx * dx + dy * dy;
    const reach = ARC_TRANSFER_RADIUS_PX + a.radius;
    if (distSq <= reach * reach) {
      if ((a.arcAnchorTicksLeft ?? 0) <= 0) {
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
): void {
  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }

  // #55 路肩自律哨炮: track priority target hit by main turret
  if (em.hasShoulderAutocannon === true) {
    em.lastMainHitAsherId = asher.id;
    em.lastMainHitTick = state.tick;
  }

  // #49 蓄盾重轰: Tier 0 main hits forge +4 shield per 2 hits, gated by 0.25s (15-tick) forge cooldown
  if (em.hasAegisDischarge === true && isAegisForgeShot) {
    const forgeCd = Math.max(0, Math.trunc(em.aegisForgeCooldownTicks ?? 0));
    if (forgeCd <= 0) {
      const cm = state.cardMods;
      const hitsPerRefill = Math.max(1, Math.trunc(em.aegisHitsPerRefill ?? 2));
      const refillAmount = sanitizeFinite(em.aegisShieldRefillAmount ?? 4, 4, 0, 1_000_000);
      const minMax = sanitizeFinite(em.aegisMinMaxBarrier ?? 48, 48, 1, 1_000_000);
      const forgeResetTicks = Math.max(1, Math.trunc(em.aegisForgeCooldownResetTicks ?? 15));
      const counter = Math.max(0, Math.trunc(em.aegisHitCounter ?? 0)) + 1;
      if (counter >= hitsPerRefill) {
        em.aegisHitCounter = 0;
        em.aegisForgeCooldownTicks = forgeResetTicks;
        cm.ventBarrierMax = Math.max(sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000), minMax);
        cm.ventBarrierHp = Math.min(cm.ventBarrierMax, round2(cm.ventBarrierHp + refillAmount));
      } else {
        em.aegisHitCounter = counter;
      }
    }
  }

  // #28 贯脊裂隙: mark 2nd+ pierced targets with rupture (+18% incoming all-source damage for 4.0s)
  if (
    em.hasSkewerRupture === true &&
    isLinearOrBlade &&
    piercedBeforeHit >= 1 &&
    asher.hp > 0
  ) {
    asher.ruptureMarkTicksLeft = Math.max(1, Math.trunc(em.skewerRuptureDurationTicks ?? 240));
    asher.ruptureBonusRatio = Math.max(
      asher.ruptureBonusRatio ?? 0,
      sanitizeFinite(em.skewerRuptureIncomingBonus ?? 0.18, 0.18, 0, 10),
    );
  }

  // #36 埋信引燃栓: attach delayed ember charge on living target, or transfer 1 charge on 0-charge one-shot kill
  if (em.hasEmberDetonator === true) {
    if (asher.hp > 0) {
      attachEmberChargeToTarget(state, asher, events, callbacks);
    } else if (emberChargesBeforeHit <= 0) {
      const transferTarget = findEmberTransferTarget(state, asher);
      if (transferTarget !== null) {
        attachEmberChargeToTarget(state, transferTarget, events, callbacks);
      }
    }
  }

  // #42 导弧磁锚: #05 ricochet shots CANNOT plant, transfer, or trigger anchors;
  // trigger uses pre-crit base with expansion direct-tax undone (preventing #42+#56 double-dipping), clamped <= 2.0x spec.damage
  if (em.hasArcConductor === true && !isRicochetShot) {
    if (wasAnchoredBeforeHit) {
      if ((em.arcDischargeCooldownTicks ?? 0) <= 0) {
        const rawPreCrit = isCrit
          ? rawHitDamage / getEffectiveCritMultiplier(state)
          : rawHitDamage;
        const directTaxMult = getExpansionDirectTaxMult(state);
        const preCritTriggerDmg =
          directTaxMult < 1 ? rawPreCrit / directTaxMult : rawPreCrit;
        triggerArcConductorChain(
          state,
          asher.x,
          asher.y,
          asher,
          preCritTriggerDmg,
          events,
          callbacks,
        );
      }
    } else if (asher.hp > 0) {
      plantArcAnchorOnAsher(state, asher);
    } else {
      const transferTarget = findArcTransferTarget(state, asher);
      if (transferTarget !== null) {
        plantArcAnchorOnAsher(state, transferTarget);
      }
    }
  }
}

export function releaseAsherEmberCharges(state: SimState, asher: Asher): void {
  const charges = Math.max(0, Math.trunc(asher.emberChargeCount ?? 0));
  if (charges > 0) {
    asher.emberChargeCount = 0;
    asher.emberChargeTicksLeft = 0;
    const em = state.expansionMods;
    if (em !== undefined && em.hasEmberDetonator === true) {
      em.globalEmberChargeCount = Math.max(
        0,
        Math.trunc(em.globalEmberChargeCount ?? 0) - charges,
      );
    }
  }
  if ((asher.arcAnchorTicksLeft ?? 0) > 0) {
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
): void {
  // Always deduct non-detonated ember charges on death without exploding
  releaseAsherEmberCharges(state, deadAsher);

  const em = state.expansionMods;
  if (em === undefined) {
    return;
  }
  const cm = state.cardMods;

  // #35 溢伤震爆: directional 90° piercing concussion cone along travel angle
  // (non-ricochet direct/returning_blade kills only; pre-crit overkill * 0.65, capped <= 1.50x spec.damage, radius 65 road units, max 2 triggers/tick, max 1 blast hit per target per tick, shrapnelDepth=1)
  const preCritOverkill =
    isCrit === true ? overkillDamage / getEffectiveCritMultiplier(state) : overkillDamage;
  if (
    em.hasOverkillConcussion === true &&
    !isRicochetShot &&
    preCritOverkill >= 1 &&
    (damageSource === 'direct_projectile' || damageSource === 'returning_blade')
  ) {
    const maxPerTick = Math.max(1, Math.trunc(em.overkillMaxTriggersPerTick ?? 2));
    const triggersSoFar = Math.max(0, Math.trunc(em.overkillTriggersThisTick ?? 0));
    if (triggersSoFar >= maxPerTick) {
      return;
    }

    const transferRatio = sanitizeFinite(em.overkillTransferRatio ?? 0.65, 0.65, 0, 10);
    const maxCapMult = sanitizeFinite(em.overkillMaxBaseDamageMult ?? 1.5, 1.5, 0.1, 100);
    const specDmg = sanitizeFinite(
      state.turret.spec.damage,
      DEFAULT_TURRET_SPEC.damage,
      0,
      1_000_000,
    );
    const blastDmg = Math.min(preCritOverkill * transferRatio, specDmg * maxCapMult);
    if (blastDmg > 0) {
      em.overkillTriggersThisTick = triggersSoFar + 1;
      const coneAngle = hitAngle;
      const halfAngleRad =
        (clamp(sanitizeFinite(em.overkillConeHalfAngleDeg ?? 45, 45, 5, 180), 5, 180) * Math.PI) /
        180;
      const cosHalf = Math.cos(halfAngleRad);
      const coneUx = Math.cos(coneAngle);
      const coneUy = Math.sin(coneAngle);

      const radiusPx =
        sanitizeFinite(em.overkillRadiusRoadUnits ?? 65, 65, 1, 10_000) * ROAD_TO_WORLD_SCALE;
      const armorShred = clamp(sanitizeFinite(em.overkillArmorShred ?? 0.4, 0.4, 0, 1), 0, 1);
      const snareKbMult = sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100);
      const kbPx =
        sanitizeFinite(em.overkillKnockbackRoadUnits ?? 24, 24, 0, 10_000) *
        ROAD_TO_WORLD_SCALE *
        snareKbMult;

      overkillTargetsScratch.length = 0;
      overkillSurvivedScratch.length = 0;
      let hitCount = 0;
      try {
        const ashers = state.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const other = ashers[i]!;
          if (
            other.id === deadAsher.id ||
            !isAsherEngageable(other) ||
            other.lastOverkillHitTick === state.tick
          ) {
            continue;
          }
          const dx = other.x - deadAsher.x;
          const dy = other.y - deadAsher.y;
          const distSq = dx * dx + dy * dy;
          const reach = radiusPx + other.radius;
          if (distSq > reach * reach) {
            continue;
          }
          const dist = Math.sqrt(distSq);
          if (dist > 1e-9 && dx * coneUx + dy * coneUy < dist * cosHalf - 1e-9) {
            continue;
          }
          overkillTargetsScratch.push(other);
        }
        if (overkillTargetsScratch.length > 1) {
          overkillTargetsScratch.sort(compareAshersById);
        }

        for (let i = 0; i < overkillTargetsScratch.length; i += 1) {
          const target = overkillTargetsScratch[i]!;
          if (!isAsherEngageable(target) || target.lastOverkillHitTick === state.tick) {
            continue;
          }
          target.lastOverkillHitTick = state.tick;
          const dx = target.x - deadAsher.x;
          const dy = target.y - deadAsher.y;
          const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : coneAngle;
          callbacks.applyDamage(
            state,
            target,
            {
              rawDamage: blastDmg,
              armorShred,
              hitX: target.x,
              hitY: target.y,
              angle,
              isCrit: false,
              piercedCount: 0,
              shrapnelDepth: 1,
              damageSource: 'overkill_blast',
            },
            events,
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
        overkillTargetsScratch.length = 0;
        overkillSurvivedScratch.length = 0;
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
): void {
  outAshers.length = 0;
  outDistSq.length = 0;
  if (maxTargets <= 0 || !(radiusPx > 0)) {
    return;
  }
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a)) {
      continue;
    }
    const dx = a.x - cx;
    const dy = a.y - cy;
    const distSq = dx * dx + dy * dy;
    const reach = radiusPx + a.radius;
    if (distSq > reach * reach) {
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
    if (insertPos >= maxTargets) {
      continue;
    }
    const limit = Math.min(outAshers.length, maxTargets - 1);
    for (let j = limit; j > insertPos; j -= 1) {
      outAshers[j] = outAshers[j - 1]!;
      outDistSq[j] = outDistSq[j - 1]!;
    }
    outAshers[insertPos] = a;
    outDistSq[insertPos] = distSq;
    if (outAshers.length > maxTargets) {
      outAshers.length = maxTargets;
      outDistSq.length = maxTargets;
    }
  }
}

function computeAsherSnareSpeedMult(asher: Asher): number {
  const snareTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (snareTicks <= 0) {
    return 1;
  }
  const rawSnareMult = clamp(sanitizeFinite(asher.snareSpeedMult ?? 1, 1, 0.01, 1), 0.01, 1);
  const kbResist = clamp(sanitizeFinite(asher.kbResist ?? 0, 0, 0, 1), 0, 1);
  return 1 - (1 - rawSnareMult) * (1 - 0.5 * kbResist);
}

function computeShoulderLeadIntercept(
  originX: number,
  originY: number,
  target: Asher,
  speed: number,
  world: SimState['world'],
): void {
  const rx = target.x - originX;
  const ry = target.y - originY;
  const isStopped =
    (target.phaseTransitionTicks ?? 0) > 0 || (target.chargeInterruptStaggerTicks ?? 0) > 0;
  const tvx = isStopped ? 0 : sanitizeFinite(target.vx, 0, -5_000, 5_000);
  const tvy = isStopped
    ? 0
    : sanitizeFinite(target.vy, 0, -5_000, 5_000) * computeAsherSnareSpeedMult(target);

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
      const stopY =
        (target.stopRange ?? 0) > 0
          ? Math.min(world.defenseLineY, world.defenseLineY - target.stopRange!)
          : world.defenseLineY;
      if (tvy > 0 && target.y + tvy * tEffective > stopY) {
        tEffective = Math.max(0, (stopY - target.y) / tvy);
      }
      predX = clamp(
        target.x + tvx * tEffective,
        world.roadLeft + target.radius,
        world.roadRight - target.radius,
      );
      predY = Math.min(stopY, target.y + tvy * tEffective);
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
      if (a.id === priorityId && isAsherEngageable(a)) {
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
    if (!isAsherEngageable(a)) {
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
): void {
  const deployables = state.deployables;
  if (state.phase !== 'combat' || !Array.isArray(deployables) || deployables.length === 0) {
    return;
  }

  const em = state.expansionMods;
  // #55 路肩自律哨炮: silent charging while main holds fire in Tier 1/2/3; fires close-defense cover salvo strictly when !overheated && (holdFire:false || Tier 0)
  const shoulderActive =
    em?.hasShoulderAutocannon === true &&
    !state.turret.overheated &&
    (input.holdFire === false || state.turret.throttleTier === 0);
  const shoulderIntervalTicks = Math.max(1, Math.trunc(em?.shoulderFireIntervalTicks ?? 19));
  const shoulderDmg = sanitizeFinite(em?.shoulderTurretDamage ?? 10, 10, 0, 1_000_000);
  const shoulderShred = clamp(sanitizeFinite(em?.shoulderTurretArmorShred ?? 0.3, 0.3, 0, 1), 0, 1);
  const shoulderRangePx = sanitizeFinite(
    em?.shoulderTurretRangePx ?? 360 * ROAD_TO_WORLD_SCALE,
    360 * ROAD_TO_WORLD_SCALE,
    1,
    10_000,
  );

  const pylonPulseInterval = Math.max(1, Math.trunc(em?.pylonPulseIntervalTicks ?? 90));
  const pylonPulseRadiusPx =
    sanitizeFinite(em?.pylonPulseRadiusRoadUnits ?? 115, 115, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const pylonPulseMaxTargets = Math.max(1, Math.trunc(em?.pylonPulseMaxTargets ?? 1));
  const pylonPulseDmg = sanitizeFinite(em?.pylonPulseDamage ?? 14, 14, 0, 1_000_000);
  const pylonPulseShred = clamp(
    sanitizeFinite(em?.pylonPulseArmorShred ?? 0.35, 0.35, 0, 1),
    0,
    1,
  );

  let anyAsherKilled = false;
  let write = 0;

  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;

    if (d.kind === 'shoulder_autocannon') {
      if (shoulderActive && em !== undefined && (em.shoulderAmmoCharges ?? 0) > 0) {
        if (d.actionCooldownTicks > 0) {
          d.actionCooldownTicks -= 1;
        }
        if (d.actionCooldownTicks <= 0 && (em.shoulderAmmoCharges ?? 0) > 0) {
          const target = findShoulderTarget(state, d.x, d.y, shoulderRangePx);
          if (target !== null) {
            d.actionCooldownTicks = shoulderIntervalTicks;
            em.shoulderAmmoCharges = Math.max(0, Math.trunc(em.shoulderAmmoCharges ?? 0) - 1);
            computeShoulderLeadIntercept(d.x, d.y, target, SHOULDER_PROJECTILE_SPEED, state.world);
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
        deployables[write] = d;
        write += 1;
        continue;
      }
      if (d.relayCooldownTicks > 0) {
        d.relayCooldownTicks -= 1;
      }
      if (!d.permanent && d.remainingTicks >= 0) {
        d.remainingTicks = Math.max(0, Math.trunc(d.remainingTicks) - 1);
        if (d.remainingTicks <= 0) {
          continue;
        }
      }
      if (d.actionCooldownTicks > 0) {
        d.actionCooldownTicks -= 1;
      }
      if (d.actionCooldownTicks <= 0) {
        d.actionCooldownTicks = pylonPulseInterval;
        pylonPulseCandidatesScratch.length = 0;
        pylonPulseDistSqScratch.length = 0;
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
            if (!isAsherEngageable(target)) {
              continue;
            }
            const dx = target.x - d.x;
            const dy = target.y - d.y;
            const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
            callbacks.applyDamage(
              state,
              target,
              {
                rawDamage: pylonPulseDmg,
                armorShred: pylonPulseShred,
                hitX: target.x,
                hitY: target.y,
                angle,
                isCrit: false,
                piercedCount: 0,
                damageSource: 'arc_chain',
              },
              events,
            );
            if (target.hp <= 0) {
              anyAsherKilled = true;
            }
            events.push({
              type: 'arc_chain',
              tick: state.tick,
              fromX: d.x,
              fromY: d.y,
              toX: target.x,
              toY: target.y,
              damage: pylonPulseDmg,
              viaPylon: true,
            });
          }
        } finally {
          pylonPulseCandidatesScratch.length = 0;
          pylonPulseDistSqScratch.length = 0;
        }
      }
      deployables[write] = d;
      write += 1;
      continue;
    }

    // Generic deployable lifetime fallback
    if (!d.permanent && d.remainingTicks >= 0) {
      d.remainingTicks = Math.max(0, Math.trunc(d.remainingTicks) - 1);
      if (d.remainingTicks <= 0) {
        continue;
      }
    }
    deployables[write] = d;
    write += 1;
  }

  deployables.length = write;

  if (anyAsherKilled) {
    compactDeadAshersInPlace(state);
  }
}

function hasEngageableAsherInRadius(
  state: SimState,
  cx: number,
  cy: number,
  radiusPx: number,
): boolean {
  if (!(radiusPx > 0)) {
    return false;
  }
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(a)) {
      continue;
    }
    const dx = a.x - cx;
    const dy = a.y - cy;
    const reach = radiusPx + a.radius;
    if (dx * dx + dy * dy <= reach * reach) {
      return true;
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
): boolean {
  const em = state.expansionMods;
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits ?? 160, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const relayMaxTargets = Math.max(1, Math.trunc(em?.pylonRelayMaxTargets ?? 3));
  const specDmg = sanitizeFinite(
    state.turret.spec.damage,
    DEFAULT_TURRET_SPEC.damage,
    0,
    1_000_000,
  );
  const rawPreRelayDmg = Math.max(0, preRelayTriggerDamage);
  const safePreRelayDmg =
    specDmg > 0 ? Math.min(rawPreRelayDmg, specDmg * ARC_PRECRIT_TRIGGER_CAP_MULT) : rawPreRelayDmg;
  const relayDmg =
    safePreRelayDmg * sanitizeFinite(em?.pylonRelayDamageRatio ?? 0.5, 0.5, 0, 10);
  const relayShred = clamp(sanitizeFinite(em?.pylonRelayArmorShred ?? 0.45, 0.45, 0, 1), 0, 1);
  if (!(relayDmg > 0)) {
    return false;
  }

  pylonRelayCandidatesScratch.length = 0;
  pylonRelayDistSqScratch.length = 0;
  pylonRelayHitIdsScratch.length = 0;
  pylonRelayAnchoredTargetsScratch.length = 0;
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
    const relayCooldown = Math.max(1, Math.trunc(em?.pylonRelayCooldownDurationTicks ?? 24));
    pylon.relayCooldownTicks = relayCooldown;
    if (em !== undefined) {
      em.pylonGlobalRelayCooldownTicks = relayCooldown;
    }
    let relayArcsEmitted = 0;
    for (let k = 0; k < pylonRelayCandidatesScratch.length; k += 1) {
      const target = pylonRelayCandidatesScratch[k]!;
      if (!isAsherEngageable(target)) {
        continue;
      }
      const wasAnchored = (target.arcAnchorTicksLeft ?? 0) > 0;
      const dx = target.x - pylon.x;
      const dy = target.y - pylon.y;
      const angle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
      callbacks.applyDamage(
        state,
        target,
        {
          rawDamage: relayDmg,
          armorShred: relayShred,
          hitX: target.x,
          hitY: target.y,
          angle,
          isCrit: false,
          piercedCount: 0,
          damageSource: 'arc_chain',
        },
        events,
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
        toX: target.x,
        toY: target.y,
        damage: relayDmg,
        viaPylon: true,
      });
      relayArcsEmitted += 1;
      if (wasAnchored) {
        pylonRelayAnchoredTargetsScratch.push(target);
      }
    }

    // Linkage with #42 导弧磁锚: pass pre-crit capped safePreRelayDmg (no 0.35*0.40 double discount!),
    // enforce PYLON_RELAY_SHARED_ARC_BUDGET (5) across #56 relay + #42 chain,
    // and pass triggering pylon.id + relay-electrocuted IDs as pre-visited to prevent double hits!
    let remainingArcBudget = Math.max(0, PYLON_RELAY_SHARED_ARC_BUDGET - relayArcsEmitted);
    if (
      em !== undefined &&
      em.hasArcConductor === true &&
      (em.arcDischargeCooldownTicks ?? 0) <= 0 &&
      pylonRelayAnchoredTargetsScratch.length > 0 &&
      remainingArcBudget > 0
    ) {
      for (let k = 0; k < pylonRelayAnchoredTargetsScratch.length; k += 1) {
        if ((em.arcDischargeCooldownTicks ?? 0) > 0 || remainingArcBudget <= 0) {
          break;
        }
        const anchoredTarget = pylonRelayAnchoredTargetsScratch[k]!;
        const used = triggerArcConductorChain(
          state,
          anchoredTarget.x,
          anchoredTarget.y,
          anchoredTarget,
          safePreRelayDmg,
          events,
          callbacks,
          pylon.id,
          pylonRelayHitIdsScratch,
          remainingArcBudget,
        );
        remainingArcBudget = Math.max(0, remainingArcBudget - used);
      }
    }
    return true;
  } finally {
    pylonRelayCandidatesScratch.length = 0;
    pylonRelayDistSqScratch.length = 0;
    pylonRelayHitIdsScratch.length = 0;
    pylonRelayAnchoredTargetsScratch.length = 0;
  }
}

/**
 * Canonical weapon distance falloff multiplier shared by direct enemy hits (engine.ts)
 * and #56 pylon relays (cardsExpansion.ts), preserving pre-bankshot falloffMaxRange
 * and evaluating direct origin-to-target Euclidean distance consistently.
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
  if (
    proj.bouncedCount !== 0 ||
    proj.farRangeDamageMult === undefined ||
    !(proj.farRangeDamageMult < 1) ||
    falloffRange === undefined ||
    proj.optimalRangeMax === undefined ||
    !(proj.optimalRangeMax < falloffRange)
  ) {
    return 1;
  }
  const directDist = Math.hypot(targetX - originX, targetY - originY);
  if (directDist <= proj.optimalRangeMax) {
    return 1;
  }
  const span = falloffRange - proj.optimalRangeMax;
  const t = span > 0 ? clamp((directDist - proj.optimalRangeMax) / span, 0, 1) : 1;
  return 1 - t * (1 - proj.farRangeDamageMult);
}

function computePylonRelayTriggerDamage(
  state: SimState,
  proj: Projectile,
  pylonX: number,
  pylonY: number,
): number {
  const em = state.expansionMods;
  let dmg = sanitizeFinite(proj.damage, 0, 0);
  if (proj.isCrit === true) {
    dmg /= getEffectiveCritMultiplier(state);
  }
  // Undo unconditional expansion direct-tax shrinkage (#35/#36/#42/#56) so combining
  // #42 + #56 does not double-penalize relay/chain damage (still clamped <= 2.0x spec.damage).
  const directTaxMult = getExpansionDirectTaxMult(state);
  if (directTaxMult < 1) {
    dmg /= directTaxMult;
  }

  const ox = proj.originX ?? state.turret.x;
  const oy = proj.originY ?? state.turret.y;
  dmg *= computeProjectileRangeFalloffMult(proj, ox, oy, pylonX, pylonY);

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
        ? sanitizeFinite(em.guardrailBankedDamageMult ?? 1.28, 1.28, 0.05, 10)
        : sanitizeFinite(em.guardrailUnbankedDamageMult ?? 0.84, 0.84, 0.05, 10);
  }
  return dmg;
}

export type PylonRelayOutcome = 'none' | 'relayed' | 'consumed';

export function checkProjectilePylonRelayExpansion(
  state: SimState,
  proj: Projectile,
  events: SimEvent[],
  callbacks: ExpansionDamageCallbacks,
  overrideCircleRadius?: number,
  maxSegmentT?: number,
): PylonRelayOutcome {
  if (proj.isDeployableShot === true) {
    return 'none';
  }
  if (proj.delivery === 'returning_blade' && proj.pierceLeft < 0) {
    return 'none';
  }
  const em = state.expansionMods;
  if ((em?.pylonGlobalRelayCooldownTicks ?? 0) > 0) {
    return 'none';
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return 'none';
  }
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits ?? 160, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  const projRadius = overrideCircleRadius ?? proj.radius;
  let bestPylon: DeployableEntity | null = null;
  let bestMetric = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.kind !== 'arc_pylon' || d.remainingTicks <= 0 || d.relayCooldownTicks > 0) {
      continue;
    }
    const combinedR = projRadius + d.radius;
    let hit: boolean;
    let metric: number;
    if (overrideCircleRadius !== undefined) {
      const distSq = (proj.x - d.x) * (proj.x - d.x) + (proj.y - d.y) * (proj.y - d.y);
      hit = distSq <= combinedR * combinedR;
      metric = distSq;
    } else {
      hit = testSegmentCircle(proj.prevX, proj.prevY, proj.x, proj.y, d.x, d.y, combinedR);
      if (hit && maxSegmentT !== undefined && segmentCircleScratch.tHit > maxSegmentT + 1e-9) {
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
    const triggerDamage = computePylonRelayTriggerDamage(state, proj, bestPylon.x, bestPylon.y);
    if (triggerArcPylonRelay(state, bestPylon, triggerDamage, events, callbacks)) {
      // Pass-through relay does NOT consume projectile pierce (0.40s global cooldown & shared arc budget <= 5 still enforced)
      return 'relayed';
    }
  }
  return 'none';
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
): void {
  const em = state.expansionMods;
  if ((em?.pylonGlobalRelayCooldownTicks ?? 0) > 0) {
    return;
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return;
  }
  const relayRadiusPx =
    sanitizeFinite(em?.pylonRelayRadiusRoadUnits ?? 160, 160, 1, 10_000) * ROAD_TO_WORLD_SCALE;
  let bestPylon: DeployableEntity | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.kind !== 'arc_pylon' || d.remainingTicks <= 0 || d.relayCooldownTicks > 0) {
      continue;
    }
    const dx = d.x - tx;
    const dy = d.y - ty;
    const distSq = dx * dx + dy * dy;
    const reach = blastRadius + d.radius;
    if (
      distSq <= reach * reach &&
      hasEngageableAsherInRadius(state, d.x, d.y, relayRadiusPx) &&
      (distSq < bestDistSq || (distSq === bestDistSq && bestPylon !== null && d.id < bestPylon.id))
    ) {
      bestDistSq = distSq;
      bestPylon = d;
    }
  }
  if (bestPylon !== null) {
    const rawPreCrit = isCrit ? detDamage / getEffectiveCritMultiplier(state) : detDamage;
    const directTaxMult = getExpansionDirectTaxMult(state);
    const preCritDetDamage = directTaxMult < 1 ? rawPreCrit / directTaxMult : rawPreCrit;
    triggerArcPylonRelay(state, bestPylon, preCritDetDamage, events, callbacks);
  }
}
