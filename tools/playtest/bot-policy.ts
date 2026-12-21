import type { TurretId } from '../../src/data/types.ts';
import type {
  BotPolicyName,
  TelemetryAsherSnapshot,
  TelemetryUpgradeChoice,
} from './types.ts';

export type BotThrottleHoldReason = 'none' | 'vent' | 'slag' | 'cold_bore' | 'cryo' | 'bulwark' | 'other';

export interface BotControllerState {
  lastThrottleTick: number;
  pendingTargetTier: number | null;
  lastHeatRatio: number;
  lastShotTick: number;
  lastShotTier: number;
  cooldownHighTier: number;
  lastObservedTier: number;
  hadHeatFlarePrevTick: boolean;
  hadBreachfangP3LungePrevTick: boolean;
  ventBarrierCycleActive: boolean;
  lastVentBarrierTick: number;
  ventBarrierGrantedTide: number;
  lastVentTide: number;
  lastHoldFire: boolean;
  ventBarrierArmed: boolean;
  lastSeenTick: number;
  lastObservedHp: number;
  gearshiftTide: number;
  gearshiftCooldownUntilTick: number;
  gearshiftSurgeEndTick: number;
  gearshiftSurgeOriginTier: number;
  gearshiftSurgeStartedDownshift: boolean;
  gearshiftSurgeStartTick: number;
  gearshiftSurgeShotsUsed: number;
  gearshiftStaleStartTick: number;
  gearshiftSameTierFireTicks: number;
  gearshiftHoldReleaseTicks: number;
  quenchTide: number;
  quenchCooldownUntilTick: number;
  quenchRecoveryEndTick: number;
  aegisTide: number;
  aegisForgedShots: number;
  aegisForgeCooldownUntilTick: number;
  aegisForgedInTide: number;
  aegisBarrierBudget: number;
  aegisDischargeCooldownUntilTick: number;
  aegisEmpoweredEndTick: number;
  aegisEmpoweredShotsLeft: number;
  aegisLastT0ShotTick: number;
  aegisNoGainT0Ticks: number;
  aegisForgeCycleT0Ticks: number;
  aegisT0BarrierDamageSeen: boolean;
  aegisForgeExhaustedForTide: boolean;
  aegisForgeBackoffUntilTick: number;
  aegisRecentShiftTicks: number[];
  lastShiftAction: 'up' | 'down' | 'none';
  lastThrottleHoldFire: boolean;
  lastThrottleHoldReason: BotThrottleHoldReason;
  holdFireStartTick: number;
  holdFireStartHeatRatio: number;
  holdFireStartMaxAsherSimY: number;
  holdFireStartMaxNonBossSimY: number;
  lastObservedTide: number | null;
  heatFlareStartTick: number;
  lastShotsFired: number;
  detectedShotCount: number;
  prevNearScorchWakeIds: number[];
  prevNearScorchWakeYs: number[];
  slagBleedCoolCycleActive: boolean;
  slagBleedCoolStartTick: number;
  bulwarkSlamCycleActive: boolean;
  bulwarkSlamHoldStartTick: number;
  bulwarkSlamCooldownUntilTick: number;
  bulwarkReactiveAbsorbedAccum: number;
  prevBulwarkHadSemicircleTarget: boolean;
  bulwarkCeaseFireTicks: number;
  emberHoldFireTicks: number;
  bulwarkPreReloadEmberTicks: number;
  bulwarkCycleEmberYieldTicks: number;
  lastEmberShotTick: number;
  lastObservedKills: number;
  prevCloseDefenseAsherIds: number[];
  prevCloseDefenseAsherYs: number[];
  prevCloseDefenseAsherSpeeds: number[];
  prevCloseDefenseAsherIsBoss: boolean[];
  bulwarkRebuiltInTide: number;
  kilnDraftPhaseKnown: boolean;
  kilnDraftCombatTicks: number;
  kilnDraftForcedActiveUntilTick: number;
  weldDroneBarrierGrantedInTide: number;
  weldDroneHullRepairedInTide: number;
  lastLiveTurretHp: number;
  bulkheadTriggeredTide: number;
  bulkheadBoostEndTick: number;
  maxObservedTickDelta: number;
  lastLiveVentBarrierHp: number;
  pendingAimHitX: number;
  pendingAimHitY: number;
  lastAimHitX: number;
  lastAimHitY: number;
  filamentAnchorX: number;
  filamentAnchorY: number;
  filamentAnchorTick: number;
  railCorridorCommittedSide: number;
}

export interface CardConflictCatalogEntry {
  readonly id: string;
  readonly draftPolicy?: {
    readonly exclusiveGroup?: string;
    readonly conflictsWithCardIds?: readonly string[];
  };
}

export interface CardExcludedTurretsCatalogEntry {
  readonly id: string;
  readonly draftPolicy?: {
    readonly excludedTurrets?: readonly string[];
  };
}

export interface BotCardConstants {
  readonly adrenalineFireRatePer10PctMissing?: number;
  readonly adrenalineHeatPer10PctMissing?: number;
  readonly chargeCapacitorFireRateMult?: number;
  readonly chargeCapacitorHeatMult?: number;
  readonly chargeCapacitorPierceBonus?: number;
  readonly glassBountySpeedMult?: number;
  readonly sniperFarWorldPx?: number;
  readonly sniperFarPierceBonus?: number;
  readonly quenchCoolFireRateMult?: number;
  readonly quenchCooldownTicks?: number;
  readonly quenchRecoveryTicks?: number;
  readonly quenchRangePx?: number;
  readonly quenchConeHalfAngleDeg?: number;
  readonly fuelAirHeatMult?: number;
  readonly fuelAirBlastRadiusMult?: number;
  readonly feedServoFireRateBonus?: number;
  readonly feedServoHeatMult?: number;
  readonly killVentPassiveCoolMult?: number;
  readonly coolingFinsCoolRateBonus?: number;
  readonly trifurcateDamageMult?: number;
  readonly trifurcatePierceDelta?: number;
  readonly trifurcateSpreadAddDeg?: number;
  readonly slagMineMortarFuseAddSec?: number;
  readonly vacuumSlipstreamHeatMult?: number;
  readonly coldBoreColdThreshold?: number;
  readonly coldBoreHotThreshold?: number;
  readonly coldBorePassiveCoolMult?: number;
  readonly coldBoreColdShieldDamageMult?: number;
  readonly coldBoreColdPierceBonus?: number;
  readonly aegisShieldCost?: number;
  readonly aegisMinMaxBarrier?: number;
  readonly bulwarkActiveVentHoldSec?: number;
  readonly bulwarkActiveVentBarrierCost?: number;
  readonly bulwarkActiveVentMinBarrier?: number;
  readonly bulwarkCooldownSec?: number;
  readonly bulwarkSlamRadiusRoadUnits?: number;
  readonly bulwarkMinMaxBarrier?: number;
  readonly bulwarkMaxRebuildPerTide?: number;
  readonly cryoLowRedlineMinRatio?: number;
  readonly cryoLowRedlineMaxRatio?: number;
  readonly cryoColdFireRateMult?: number;
  readonly cryoHotPenaltyStartRatio?: number;
  readonly cryoHotPenaltyPer10Pct?: number;
  readonly cryoHotFireRateFloor?: number;
  readonly cryoPassiveCoolMult?: number;
  readonly weldDroneBarrierCap?: number;
  readonly weldDroneMaxBarrierPerTide?: number;
  readonly weldDroneMaxHullRepairPerTide?: number;
  readonly slagBleedCeaseFireDelaySec?: number;
  readonly slagBleedBandDepthRoadUnits?: number;
  readonly slagBleedFiringCoolMult?: number;
  readonly slagBleedVentingCoolMult?: number;
  readonly chokeBoreFireRateMult?: number;
  readonly chokeBoreHeatPerShotMult?: number;
  readonly chokeBoreOptimalRangeMinRoadUnits?: number;
  readonly chokeBorePierceBonus?: number;
  readonly terminalInitialPierceDelta?: number;
  readonly terminalMaxStartingPierceLeft?: number;
  readonly terminalKillPierceRefund?: number;
  readonly terminalMaxRefundsPerProjectile?: number;
  readonly emergencyBulkheadPostTriggerCoolMult?: number;
  readonly emergencyBulkheadFireRateBoostMult?: number;
  readonly casingBypassShieldRatio?: number;
  readonly casingBypassHeatMult?: number;
  readonly scorchWakeSpeedMult?: number;
  readonly scorchWakeBreachHeat?: number;
  readonly scorchWakeNearDeathHeat?: number;
  readonly scorchWakeNearDeathMinY?: number;
  readonly surgeSpeedMult?: number;
  readonly gravityTetherSlowMult?: number;
  readonly armorSalvageMaxHealPerTide?: number;
  readonly kilnDraftForcedHeatPerSec?: number;
  readonly kilnDraftEnemySpeedMult?: number;
  readonly kilnDraftIntervalSec?: number;
  readonly kilnDraftDurationSec?: number;
  readonly thermalShieldPassiveCoolMult?: number;
  readonly slagPlateShieldedCoolMult?: number;
  readonly thermalSinkDeployThresholdRatio?: number;
  readonly volatileAshfallSafeDistRoadUnits?: number;
  readonly volatileAshfallSpeedMult?: number;
  readonly stormPylonSpitterRangeBonusRoadUnits?: number;
  readonly cinderlobBlastRadius?: number;
  readonly mawboreOptimalRangeMax?: number;
  readonly shoulderAutocannonFireRateMult?: number;
  readonly shoulderAutocannonHeatMult?: number;
  readonly thermalSinkMaxHeatMultiplier?: number;
  readonly filamentMinDistRoadUnits?: number;
  readonly filamentMaxDistRoadUnits?: number;
  readonly filamentWindowSec?: number;
  readonly filamentCorridorBasePx?: number;
  readonly railCorridorLeftX?: number;
  readonly railCorridorRightX?: number;
  readonly railCorridorMutualYBandPx?: number;
  readonly shatterBreachConeLengthPx?: number;
  readonly shatterBreachConeHalfAngleDeg?: number;
  readonly narrowChokeSpawnWidthMult?: number;
  readonly narrowChokeEnemyHpMult?: number;
  readonly slagCoatingArmorShredBonus?: number;
  readonly coldBoreArmorShredBonus?: number;
  readonly casingBypassHeavyShredBonus?: number;
  readonly alternatingOddArmorShredBonus?: number;
  readonly alternatingEvenArmorShredMult?: number;
  readonly alternatingOddShieldDamageMult?: number;
  readonly maxJointCardShieldDamageMult?: number;
  readonly corpseShrapnelRadius?: number;
  readonly corpseShrapnelMaxHpRatio?: number;
  readonly corpseShrapnelHealthyThreshold?: number;
  readonly corpseShrapnelHealthyDamageMult?: number;
  readonly turretBaseHeatPerShot?: Readonly<Record<string, number>>;
  readonly turretBaseFireRate?: Readonly<Record<string, number>>;
  readonly turretBaseCoolRate?: Readonly<Record<string, number>>;
  readonly turretBaseArmorShred?: Readonly<Record<string, number>>;
  readonly turretBasePierceArmorShredRamp?: Readonly<Record<string, number>>;
  readonly turretBaseRange?: Readonly<Record<string, number>>;
  readonly tidebringerPhaseHpThresholdRatios?: Readonly<Record<string, readonly number[]>>;
  readonly cardConflicts?: Readonly<Record<string, readonly string[]>>;
  readonly cardExcludedTurrets?: Readonly<Record<string, readonly TurretId[]>>;
}

export interface BotColdBoreCardConstants {
  readonly coldBoreColdThreshold?: number;
  readonly coldBoreHotThreshold?: number;
  readonly coldBorePassiveCoolMult?: number;
  readonly coldBoreColdPierceBonus?: number;
}

export interface BotCardConstantsInput extends BotCardConstants, BotColdBoreCardConstants {}

export interface BotAimDecision {
  readonly aimX: number;
  readonly aimY: number;
  readonly hasEngageable: boolean;
  /** True when the bot intentionally wants to pause auto-fire (via RMB). */
  readonly holdFire: boolean;
}

export interface BotThrottleInput {
  readonly tick: number;
  readonly tide?: number;
  readonly ticksPerFrame?: number;
  /**
   * Input delivery lag in frames for `holdFire` transitions:
   * - `0`: synchronous same-frame delivery before the frame's sim ticks execute (live Chrome + Phaser 3
   *   via `browser-harness.ts`, where `mousedown`/`touchstart` emits `'pointerdown'` synchronously
   *   before `AshtideScene.update()`).
   * - `1`: deferred 1-frame delivery (synthetic 1-frame-lag `stepSim` harnesses).
   * Defaults to `1` when omitted for backward compatibility with synthetic 1-frame-lag callers;
   * `browser-harness.ts` explicitly passes `0`.
   */
  readonly holdFireInputLagFrames?: 0 | 1;
  readonly hitstopMs: number;
  readonly kills?: number;
  readonly hp: number | null | undefined;
  readonly maxHp: number | null | undefined;
  readonly hasEngageable: boolean;
  readonly aimHoldFire?: boolean;
  readonly aimX?: number;
  readonly aimY?: number;
  readonly ashers: readonly TelemetryAsherSnapshot[];
  readonly turret: {
    readonly heat: number;
    readonly maxHeat: number;
    readonly overheated: boolean;
    readonly throttleTier: number;
    readonly inRedlineZone: boolean;
    readonly shotsFired?: number;
    readonly ventBarrierHp?: number;
  } | null;
}

export interface BotThrottleDecision {
  readonly action: 'up' | 'down' | 'none';
  /** True when the bot intentionally wants to pause auto-fire (via RMB) to prevent overheat. */
  readonly holdFire: boolean;
  readonly safeCeiling: number;
}

export interface BotUpgradeContext {
  readonly hp: number | null | undefined;
  readonly maxHp: number | null | undefined;
  readonly tide: number;
  readonly appliedCardIds: readonly string[];
}

export interface BotPolicyRuntime {
  readonly CONSTANTS: {
    readonly TURRET_X: number;
    readonly TURRET_Y: number;
    readonly WORLD_WIDTH: number;
    readonly WORLD_HEIGHT: number;
    readonly ROAD_LEFT: number;
    readonly ROAD_RIGHT: number;
    readonly TOP_ENGAGE_Y: number;
    readonly BOSS_ENGAGE_Y: number;
    readonly MAX_AIM_Y: number;
  };
  readonly CARD_CONSTANTS: Required<BotCardConstants>;
  readonly COLD_BORE_CONSTANTS: Required<BotColdBoreCardConstants>;
  readonly KNOWN_RULE_CARD_IDS: readonly string[];
  readonly KNOWN_TUNING_IDS: readonly string[];
  readonly KNOWN_ASHLING_IDS: readonly string[];
  readonly BASE_HEAT_PER_SHOT: Readonly<Record<string, number>>;
  readonly BASE_FIRE_RATE: Readonly<Record<string, number>>;
  readonly BASE_COOL_RATE: Readonly<Record<string, number>>;
  readonly TIER_HEAT_MULT: readonly [number, number, number, number];
  readonly TIER_RATE_MULT: readonly [number, number, number, number];
  getPolicyVersion(policy: BotPolicyName): string;
  createControllerState(): BotControllerState;
  isEngageableAsher(a: TelemetryAsherSnapshot | null | undefined): boolean;
  estimateAsherWorldSpeed(
    a: TelemetryAsherSnapshot,
    appliedCardIds?: readonly string[],
    ashencrownForm?: number,
    kilnDraftWindActive?: boolean,
    turretId?: string,
  ): number;
  resolveAsherStopY(
    a: TelemetryAsherSnapshot,
    appliedCardIds?: readonly string[],
    turretId?: string,
  ): number;
  computeEffectiveFireRate(
    turretId: string,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    currentHeatRatio?: number,
    bulkheadBoostActive?: boolean,
    ventBarrierHp?: number | null,
  ): number;
  computeEffectiveHeatPerShot(
    turretId: string,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    ashencrownForm?: number,
    currentHeatRatio?: number,
    gearshiftHeatMult?: number,
    includePainShackleTax?: boolean,
    ventBarrierHp?: number | null,
  ): number;
  computeSafeCeiling(
    turretId: string,
    currentTier: number,
    maxHeat: number,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    hasHeatFlareTelegraph: boolean,
    ashencrownForm?: number,
    flareMarginOverride?: number,
    currentHeatRatio?: number,
    gearshiftHeatMult?: number,
    ventBarrierHp?: number | null,
    kilnDraftWindActive?: boolean,
  ): number;
  computePiercingRayCap(
    turretId: string,
    appliedCardIds: readonly string[],
    inRedline?: boolean,
    shotsFired?: number,
    inColdBoreWindow?: boolean,
  ): number;
  decideAim(
    policy: BotPolicyName,
    turretId: string,
    ashers: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    inRedline?: boolean,
    idleTicksSinceShot?: number,
    controller?: BotControllerState,
    liveShotsFired?: number | null,
    liveHeatRatio?: number | null,
  ): BotAimDecision;
  decideThrottleAction(
    policy: BotPolicyName,
    turretId: string,
    snapshot: BotThrottleInput,
    controller: BotControllerState,
    appliedCardIds: readonly string[],
  ): BotThrottleDecision;
  selectUpgradeChoiceIndex(
    policy: BotPolicyName,
    turretId: string,
    choices: readonly TelemetryUpgradeChoice[],
    context: BotUpgradeContext,
  ): number;
}

/**
 * Pure SSOT helper deriving a canonical, symmetric, lexicographically sorted
 * card-conflict map from BOTH `draftPolicy.exclusiveGroup` and
 * `draftPolicy.conflictsWithCardIds` across a card catalog without mutating inputs.
 */
export function buildCardConflictMap(
  cards: readonly CardConflictCatalogEntry[],
): Readonly<Record<string, readonly string[]>> {
  const isSafeKey = (k: string): boolean =>
    k.trim().length > 0 &&
    k !== '__proto__' &&
    k !== 'constructor' &&
    k !== 'prototype' &&
    !(k in Object.prototype);
  const adjacency = new Map<string, Set<string>>();
  const byExclusiveGroup = new Map<string, string[]>();
  const addSymmetricEdge = (a: string, b: string): void => {
    if (!isSafeKey(a) || !isSafeKey(b) || a === b) {
      return;
    }
    let setA = adjacency.get(a);
    if (!setA) {
      setA = new Set<string>();
      adjacency.set(a, setA);
    }
    setA.add(b);
    let setB = adjacency.get(b);
    if (!setB) {
      setB = new Set<string>();
      adjacency.set(b, setB);
    }
    setB.add(a);
  };

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (!card || typeof card.id !== 'string' || !isSafeKey(card.id)) {
      continue;
    }
    const policy = card.draftPolicy;
    if (!policy) {
      continue;
    }
    if (typeof policy.exclusiveGroup === 'string' && policy.exclusiveGroup.trim().length > 0) {
      let members = byExclusiveGroup.get(policy.exclusiveGroup);
      if (!members) {
        members = [];
        byExclusiveGroup.set(policy.exclusiveGroup, members);
      }
      members.push(card.id);
    }
    if (Array.isArray(policy.conflictsWithCardIds)) {
      for (let j = 0; j < policy.conflictsWithCardIds.length; j += 1) {
        const otherId = policy.conflictsWithCardIds[j];
        if (typeof otherId === 'string') {
          addSymmetricEdge(card.id, otherId);
        }
      }
    }
  }

  for (const members of byExclusiveGroup.values()) {
    for (let i = 0; i < members.length; i += 1) {
      const a = members[i];
      if (!a) {
        continue;
      }
      for (let j = i + 1; j < members.length; j += 1) {
        const b = members[j];
        if (b) {
          addSymmetricEdge(a, b);
        }
      }
    }
  }

  const out: Record<string, readonly string[]> = {};
  const sortedIds = Array.from(adjacency.keys()).sort();
  for (let i = 0; i < sortedIds.length; i += 1) {
    const id = sortedIds[i];
    if (!id) {
      continue;
    }
    const peers = adjacency.get(id);
    if (peers && peers.size > 0) {
      out[id] = Array.from(peers).sort();
    }
  }
  return out;
}

/**
 * Pure SSOT helper deriving a canonical, lexicographically sorted card -> excludedTurrets
 * map from a card catalog without mutating inputs.
 */
export function buildCardExcludedTurretsMap(
  cards: readonly CardExcludedTurretsCatalogEntry[],
): Readonly<Record<string, readonly TurretId[]>> {
  const isSafeKey = (k: string): boolean =>
    k.trim().length > 0 &&
    k !== '__proto__' &&
    k !== 'constructor' &&
    k !== 'prototype' &&
    !(k in Object.prototype);
  const toCanonicalTurretId = (value: unknown): TurretId | null => {
    switch (value) {
      case 'ashlance':
      case 'ashrain':
      case 'cinderlob':
      case 'mawbore':
      case 'ridgebreaker':
      case 'tidereel':
        return value;
      default:
        return null;
    }
  };
  const byCard = new Map<string, Set<TurretId>>();
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (!card || typeof card.id !== 'string' || !isSafeKey(card.id)) {
      continue;
    }
    const excluded = card.draftPolicy?.excludedTurrets;
    if (!Array.isArray(excluded) || excluded.length === 0) {
      continue;
    }
    let set = byCard.get(card.id);
    for (let j = 0; j < excluded.length; j += 1) {
      const tid = toCanonicalTurretId(excluded[j]);
      if (tid === null) {
        continue;
      }
      if (!set) {
        set = new Set<TurretId>();
        byCard.set(card.id, set);
      }
      set.add(tid);
    }
  }
  const out: Record<string, readonly TurretId[]> = {};
  const sortedIds = Array.from(byCard.keys()).sort();
  for (let i = 0; i < sortedIds.length; i += 1) {
    const id = sortedIds[i];
    if (!id) {
      continue;
    }
    const turrets = byCard.get(id);
    if (turrets && turrets.size > 0) {
      out[id] = Array.from(turrets).sort();
    }
  }
  return out;
}

/**
 * Pure, self-contained bot policy runtime factory with ZERO external runtime imports
 * or outer-scope variable captures. Because its function body has no free variables,
 * `(${createBotPolicyRuntime.toString()})()` can be injected directly into
 * `browser-harness.ts` so headless Chrome and unit tests execute identical logic.
 */
export function createBotPolicyRuntime(cardConstants?: BotCardConstants): BotPolicyRuntime {
  const TURRET_X = 270;
  const TURRET_Y = 860;
  const WORLD_WIDTH = 540;
  const WORLD_HEIGHT = 960;
  const ROAD_LEFT = 50;
  const ROAD_RIGHT = 490;
  const TOP_ENGAGE_Y = 74;
  const BOSS_ENGAGE_Y = 148;
  const BOSS_HUD_BOTTOM_Y = 108;
  const LAW_BOSS_HUD_BOTTOM_Y = 130;
  const ASHENCROWN_DEFAULT_RADIUS = 51;
  // [R94-2] SSOT src/data/tidebringers.ts:424 (Ashencrown P3 hpThresholdRatio=0.33) &
  // src/sim/tidebringer.ts:879-891 (P2 minHpFloor = ceil(maxHp*0.33)+1; P3 minHpFloor = 1).
  const ASHENCROWN_P3_HP_THRESHOLD_RATIO = 0.33;
  const ASHENCROWN_MIN_EFFECTIVE_BACKLASH_RATIO = 0.025;
  const BOSS_RADIUS_MAX = 200;
  const MAX_AIM_Y = 844;

  // [R34-1A / R35-4] Live SSOT card & tuning constants injected from src/data (with main@c9199c9 defaults)
  const ADRENALINE_FR_SCALE =
    typeof cardConstants?.adrenalineFireRatePer10PctMissing === 'number' &&
    Number.isFinite(cardConstants.adrenalineFireRatePer10PctMissing)
      ? cardConstants.adrenalineFireRatePer10PctMissing * 10
      : 1.3;
  const ADRENALINE_HEAT_SCALE =
    typeof cardConstants?.adrenalineHeatPer10PctMissing === 'number' &&
    Number.isFinite(cardConstants.adrenalineHeatPer10PctMissing)
      ? cardConstants.adrenalineHeatPer10PctMissing * 10
      : 0.8;
  const CHARGE_CAP_FR_MULT =
    typeof cardConstants?.chargeCapacitorFireRateMult === 'number' &&
    Number.isFinite(cardConstants.chargeCapacitorFireRateMult)
      ? cardConstants.chargeCapacitorFireRateMult
      : 0.72;
  const CHARGE_CAP_HEAT_MULT =
    typeof cardConstants?.chargeCapacitorHeatMult === 'number' &&
    Number.isFinite(cardConstants.chargeCapacitorHeatMult)
      ? cardConstants.chargeCapacitorHeatMult
      : 1.42;
  const CHARGE_CAP_PIERCE_BONUS =
    typeof cardConstants?.chargeCapacitorPierceBonus === 'number' &&
    Number.isFinite(cardConstants.chargeCapacitorPierceBonus) &&
    cardConstants.chargeCapacitorPierceBonus >= 0
      ? Math.min(10, Math.trunc(cardConstants.chargeCapacitorPierceBonus)) || 0
      : 1;
  const GLASS_BOUNTY_SPEED_MULT =
    typeof cardConstants?.glassBountySpeedMult === 'number' &&
    Number.isFinite(cardConstants.glassBountySpeedMult)
      ? cardConstants.glassBountySpeedMult
      : 1.1;
  const SNIPER_FAR_WORLD_PX =
    typeof cardConstants?.sniperFarWorldPx === 'number' &&
    Number.isFinite(cardConstants.sniperFarWorldPx)
      ? cardConstants.sniperFarWorldPx
      : 487.5;
  const SNIPER_FAR_PIERCE_BONUS =
    cardConstants?.sniperFarPierceBonus === undefined
      ? 1
      : typeof cardConstants.sniperFarPierceBonus === 'number' &&
          Number.isFinite(cardConstants.sniperFarPierceBonus)
        ? Math.min(2, Math.max(0, Math.floor(cardConstants.sniperFarPierceBonus)))
        : 0;
  const QUENCH_COOL_FR_MULT =
    typeof cardConstants?.quenchCoolFireRateMult === 'number' &&
    Number.isFinite(cardConstants.quenchCoolFireRateMult)
      ? cardConstants.quenchCoolFireRateMult
      : 0.55;
  const QUENCH_COOLDOWN_TICKS =
    typeof cardConstants?.quenchCooldownTicks === 'number' &&
    Number.isFinite(cardConstants.quenchCooldownTicks)
      ? Math.max(1, Math.round(cardConstants.quenchCooldownTicks))
      : 288;
  const QUENCH_RECOVERY_TICKS =
    typeof cardConstants?.quenchRecoveryTicks === 'number' &&
    Number.isFinite(cardConstants.quenchRecoveryTicks)
      ? Math.max(1, Math.round(cardConstants.quenchRecoveryTicks))
      : 42;
  const QUENCH_RANGE_PX =
    typeof cardConstants?.quenchRangePx === 'number' &&
    Number.isFinite(cardConstants.quenchRangePx) &&
    cardConstants.quenchRangePx > 0
      ? cardConstants.quenchRangePx
      : 255;
  const QUENCH_CONE_HALF_ANGLE_DEG =
    typeof cardConstants?.quenchConeHalfAngleDeg === 'number' &&
    Number.isFinite(cardConstants.quenchConeHalfAngleDeg) &&
    cardConstants.quenchConeHalfAngleDeg > 0
      ? clamp(cardConstants.quenchConeHalfAngleDeg, 1, 180)
      : 12;
  const FUEL_AIR_HEAT_MULT =
    typeof cardConstants?.fuelAirHeatMult === 'number' &&
    Number.isFinite(cardConstants.fuelAirHeatMult)
      ? cardConstants.fuelAirHeatMult
      : 1.05;
  const FUEL_AIR_BLAST_MULT =
    typeof cardConstants?.fuelAirBlastRadiusMult === 'number' &&
    Number.isFinite(cardConstants.fuelAirBlastRadiusMult) &&
    cardConstants.fuelAirBlastRadiusMult > 0
      ? Math.min(10, Math.max(0.1, cardConstants.fuelAirBlastRadiusMult))
      : 0.95;
  const FEED_SERVO_FR_BONUS =
    typeof cardConstants?.feedServoFireRateBonus === 'number' &&
    Number.isFinite(cardConstants.feedServoFireRateBonus)
      ? cardConstants.feedServoFireRateBonus
      : 0.013;
  const FEED_SERVO_HEAT_MULT =
    typeof cardConstants?.feedServoHeatMult === 'number' &&
    Number.isFinite(cardConstants.feedServoHeatMult)
      ? cardConstants.feedServoHeatMult
      : 0.992;
  const KILL_VENT_COOL_MULT =
    typeof cardConstants?.killVentPassiveCoolMult === 'number' &&
    Number.isFinite(cardConstants.killVentPassiveCoolMult) &&
    cardConstants.killVentPassiveCoolMult > 0
      ? Math.min(2, Math.max(0.05, cardConstants.killVentPassiveCoolMult))
      : 0.71;
  const COOLING_FINS_COOL_BONUS =
    typeof cardConstants?.coolingFinsCoolRateBonus === 'number' &&
    Number.isFinite(cardConstants.coolingFinsCoolRateBonus)
      ? cardConstants.coolingFinsCoolRateBonus
      : 0.007;
  const TRIFURCATE_DMG_MULT =
    typeof cardConstants?.trifurcateDamageMult === 'number' &&
    Number.isFinite(cardConstants.trifurcateDamageMult)
      ? cardConstants.trifurcateDamageMult
      : 0.42;
  // [R95-1 / #612 Commit 6T] #01 ballistics-trifurcate-prism dynamic SSOT (pierceDelta=-2, spreadAddDeg=23)
  const TRIFURCATE_PIERCE_DELTA =
    typeof cardConstants?.trifurcatePierceDelta === 'number' &&
    Number.isFinite(cardConstants.trifurcatePierceDelta) &&
    cardConstants.trifurcatePierceDelta <= 0
      ? Math.max(-6, Math.trunc(cardConstants.trifurcatePierceDelta)) || 0
      : -2;
  const TRIFURCATE_SPREAD_ADD_DEG =
    typeof cardConstants?.trifurcateSpreadAddDeg === 'number' &&
    Number.isFinite(cardConstants.trifurcateSpreadAddDeg) &&
    cardConstants.trifurcateSpreadAddDeg > 0
      ? Math.min(90, Math.max(5, cardConstants.trifurcateSpreadAddDeg))
      : 23;
  const SLAG_MINE_MORTAR_FUSE_ADD_SEC =
    typeof cardConstants?.slagMineMortarFuseAddSec === 'number' &&
    Number.isFinite(cardConstants.slagMineMortarFuseAddSec)
      ? Math.max(0, cardConstants.slagMineMortarFuseAddSec)
      : 0;
  const VACUUM_SLIPSTREAM_HEAT_MULT =
    typeof cardConstants?.vacuumSlipstreamHeatMult === 'number' &&
    Number.isFinite(cardConstants.vacuumSlipstreamHeatMult)
      ? cardConstants.vacuumSlipstreamHeatMult
      : 1.08;
  // [R46-5 / R47-A / R76-D6 / Commit 5M / R89-2 / Commit 6L / #826 Commit 7L] #07 chassis-cold-bore-chamber SSOT defaults
  // (28% cold, 48% hot, 0.88x passive cool, 1.45x cold shield damage -> 2.16x cold shield break)
  const COLD_BORE_COLD_THRESHOLD =
    typeof cardConstants?.coldBoreColdThreshold === 'number' &&
    Number.isFinite(cardConstants.coldBoreColdThreshold)
      ? Math.min(95, Math.max(1, cardConstants.coldBoreColdThreshold))
      : 28;
  const COLD_BORE_HOT_THRESHOLD =
    typeof cardConstants?.coldBoreHotThreshold === 'number' &&
    Number.isFinite(cardConstants.coldBoreHotThreshold)
      ? Math.min(99, Math.max(COLD_BORE_COLD_THRESHOLD + 5, cardConstants.coldBoreHotThreshold))
      : 48;
  const COLD_BORE_PASSIVE_COOL_MULT =
    typeof cardConstants?.coldBorePassiveCoolMult === 'number' &&
    Number.isFinite(cardConstants.coldBorePassiveCoolMult)
      ? Math.min(2, Math.max(0.1, cardConstants.coldBorePassiveCoolMult))
      : 0.88;
  const COLD_BORE_COLD_SHIELD_DMG_MULT =
    typeof cardConstants?.coldBoreColdShieldDamageMult === 'number' &&
    Number.isFinite(cardConstants.coldBoreColdShieldDamageMult) &&
    cardConstants.coldBoreColdShieldDamageMult > 0
      ? Math.min(2, Math.max(1, cardConstants.coldBoreColdShieldDamageMult))
      : 1.45;
  // [R118-1 / #826 Commit 7L] #07 chassis-cold-bore-chamber center-pellet coldPierceBonus SSOT default (1, clamped [0, 1])
  const COLD_BORE_COLD_PIERCE_BONUS =
    typeof cardConstants?.coldBoreColdPierceBonus === 'number' &&
    Number.isFinite(cardConstants.coldBoreColdPierceBonus)
      ? Math.min(1, Math.max(0, Math.floor(cardConstants.coldBoreColdPierceBonus))) || 0
      : 1;
  // [R47-A] #49 survival-aegis-discharge shieldCostPerTrigger SSOT default (4 on main@af78093)
  const AEGIS_SHIELD_COST =
    typeof cardConstants?.aegisShieldCost === 'number' &&
    Number.isFinite(cardConstants.aegisShieldCost)
      ? Math.min(36, Math.max(1, cardConstants.aegisShieldCost))
      : 4;
  // [Commit Q8] #49 survival-aegis-discharge minMaxBarrier SSOT default (36 on Q8, down from 48)
  const AEGIS_MIN_MAX_BARRIER =
    typeof cardConstants?.aegisMinMaxBarrier === 'number' &&
    Number.isFinite(cardConstants.aegisMinMaxBarrier)
      ? Math.min(1000, Math.max(1, cardConstants.aegisMinMaxBarrier))
      : 36;
  // [R79-3] #50 survival-kinetic-bulwark-slam proactive active-vent slam SSOT defaults (0.35s/21t, 10 barrier, 2.8s/168t CD, 225 road units = 168.75px)
  const BULWARK_ACTIVE_VENT_HOLD_SEC =
    typeof cardConstants?.bulwarkActiveVentHoldSec === 'number' &&
    Number.isFinite(cardConstants.bulwarkActiveVentHoldSec) &&
    cardConstants.bulwarkActiveVentHoldSec > 0
      ? Math.min(60, Math.max(0.05, cardConstants.bulwarkActiveVentHoldSec))
      : 0.35;
  const BULWARK_ACTIVE_VENT_DELAY_TICKS = Math.max(
    1,
    Math.round(BULWARK_ACTIVE_VENT_HOLD_SEC * 60),
  );
  const BULWARK_ACTIVE_VENT_BARRIER_COST =
    typeof cardConstants?.bulwarkActiveVentBarrierCost === 'number' &&
    Number.isFinite(cardConstants.bulwarkActiveVentBarrierCost) &&
    cardConstants.bulwarkActiveVentBarrierCost > 0
      ? Math.min(1_000_000, Math.max(1, cardConstants.bulwarkActiveVentBarrierCost))
      : 10;
  const BULWARK_ACTIVE_VENT_MIN_BARRIER = Math.max(
    BULWARK_ACTIVE_VENT_BARRIER_COST,
    typeof cardConstants?.bulwarkActiveVentMinBarrier === 'number' &&
      Number.isFinite(cardConstants.bulwarkActiveVentMinBarrier) &&
      cardConstants.bulwarkActiveVentMinBarrier > 0
      ? Math.min(1_000_000, cardConstants.bulwarkActiveVentMinBarrier)
      : 10,
  );
  const BULWARK_COOLDOWN_SEC =
    typeof cardConstants?.bulwarkCooldownSec === 'number' &&
    Number.isFinite(cardConstants.bulwarkCooldownSec) &&
    cardConstants.bulwarkCooldownSec > 0
      ? Math.min(120, Math.max(0.05, cardConstants.bulwarkCooldownSec))
      : 2.8;
  const BULWARK_COOLDOWN_TICKS = Math.max(1, Math.round(BULWARK_COOLDOWN_SEC * 60));
  const BULWARK_TIMEOUT_BACKOFF_TICKS = Math.min(
    BULWARK_COOLDOWN_TICKS,
    Math.max(72, Math.round(BULWARK_COOLDOWN_TICKS * 0.6)),
  );
  const BULWARK_SLAM_RADIUS_ROAD_UNITS =
    typeof cardConstants?.bulwarkSlamRadiusRoadUnits === 'number' &&
    Number.isFinite(cardConstants.bulwarkSlamRadiusRoadUnits) &&
    cardConstants.bulwarkSlamRadiusRoadUnits > 0
      ? Math.min(10_000, Math.max(1, cardConstants.bulwarkSlamRadiusRoadUnits))
      : 225;
  const BULWARK_SLAM_RADIUS_PX = BULWARK_SLAM_RADIUS_ROAD_UNITS * 0.75;
  const BULWARK_MIN_MAX_BARRIER =
    typeof cardConstants?.bulwarkMinMaxBarrier === 'number' &&
    Number.isFinite(cardConstants.bulwarkMinMaxBarrier) &&
    cardConstants.bulwarkMinMaxBarrier > 0
      ? Math.min(1_000_000, Math.max(1, cardConstants.bulwarkMinMaxBarrier))
      : 36;
  const BULWARK_MAX_REBUILD_PER_TIDE =
    typeof cardConstants?.bulwarkMaxRebuildPerTide === 'number' &&
    Number.isFinite(cardConstants.bulwarkMaxRebuildPerTide) &&
    cardConstants.bulwarkMaxRebuildPerTide > 0
      ? Math.min(1_000_000, Math.max(1, cardConstants.bulwarkMaxRebuildPerTide))
      : 8;
  const BULWARK_REBUILD_AMOUNT = 2;
  // [R99-3 R3] #50 close-defense +2 rebuild zone SSOT (src/sim/cardsExpansion.ts:341,7172):
  // 160 road units = 120px from defenseLineY (820 - 120 = 700).
  const BULWARK_REBUILD_RANGE_PX = 160 * 0.75;
  const BULWARK_REBUILD_MIN_Y = 820 - BULWARK_REBUILD_RANGE_PX;
  // [R99-3] #36 ballistics-ember-detonator SSOT timing (src/sim/cardsExpansion.ts:1668,1676,4406,5234):
  // 0.50s (30t) intentional hold-fire detonation (yields ticks 1..29), 6.0s (360t) ember charge duration.
  const EMBER_DETONATOR_HOLD_TICKS = 30;
  const EMBER_DETONATOR_YIELD_MAX_TICKS = EMBER_DETONATOR_HOLD_TICKS - 1;
  const EMBER_DETONATOR_DURATION_TICKS = 360;
  // [R49-1 / Commit Q10D] Batch 3A #26 chassis-cryo-inversion-core SSOT defaults (10%-35% redline +1.10x cold FR, >45% -6%/10% FR, 0.55 floor, 0.90x cool)
  const CRYO_LOW_REDLINE_MIN_RATIO =
    typeof cardConstants?.cryoLowRedlineMinRatio === 'number' &&
    Number.isFinite(cardConstants.cryoLowRedlineMinRatio)
      ? Math.min(0.9, Math.max(0, cardConstants.cryoLowRedlineMinRatio))
      : 0.1;
  const CRYO_LOW_REDLINE_MAX_RATIO =
    typeof cardConstants?.cryoLowRedlineMaxRatio === 'number' &&
    Number.isFinite(cardConstants.cryoLowRedlineMaxRatio)
      ? Math.min(0.95, Math.max(CRYO_LOW_REDLINE_MIN_RATIO + 0.05, cardConstants.cryoLowRedlineMaxRatio))
      : 0.35;
  const CRYO_COLD_FIRE_RATE_MULT =
    typeof cardConstants?.cryoColdFireRateMult === 'number' &&
    Number.isFinite(cardConstants.cryoColdFireRateMult)
      ? Math.min(10, Math.max(0.1, cardConstants.cryoColdFireRateMult))
      : 1.1;
  const CRYO_HOT_PENALTY_START_RATIO =
    typeof cardConstants?.cryoHotPenaltyStartRatio === 'number' &&
    Number.isFinite(cardConstants.cryoHotPenaltyStartRatio)
      ? Math.min(0.99, Math.max(CRYO_LOW_REDLINE_MAX_RATIO, cardConstants.cryoHotPenaltyStartRatio))
      : 0.45;
  const CRYO_HOT_PENALTY_PER_10_PCT =
    typeof cardConstants?.cryoHotPenaltyPer10Pct === 'number' &&
    Number.isFinite(cardConstants.cryoHotPenaltyPer10Pct)
      ? Math.min(1, Math.max(0, cardConstants.cryoHotPenaltyPer10Pct))
      : 0.06;
  const CRYO_HOT_FIRE_RATE_FLOOR =
    typeof cardConstants?.cryoHotFireRateFloor === 'number' &&
    Number.isFinite(cardConstants.cryoHotFireRateFloor)
      ? Math.min(1, Math.max(0.1, cardConstants.cryoHotFireRateFloor))
      : 0.55;
  const CRYO_PASSIVE_COOL_MULT =
    typeof cardConstants?.cryoPassiveCoolMult === 'number' &&
    Number.isFinite(cardConstants.cryoPassiveCoolMult)
      ? Math.min(2, Math.max(0.1, cardConstants.cryoPassiveCoolMult))
      : 0.9;
  // [Commit Q9 / R87-2a] Batch 3A #59 survival-weld-drone-bay SSOT defaults (barrierCap=24, maxBarrierPerTide=24, maxHullRepairPerTide=6)
  const WELD_DRONE_BARRIER_CAP =
    typeof cardConstants?.weldDroneBarrierCap === 'number' &&
    Number.isFinite(cardConstants.weldDroneBarrierCap)
      ? Math.min(1000, Math.max(1, cardConstants.weldDroneBarrierCap))
      : 24;
  const WELD_DRONE_MAX_BARRIER_PER_TIDE =
    typeof cardConstants?.weldDroneMaxBarrierPerTide === 'number' &&
    Number.isFinite(cardConstants.weldDroneMaxBarrierPerTide) &&
    cardConstants.weldDroneMaxBarrierPerTide > 0
      ? Math.min(1000, cardConstants.weldDroneMaxBarrierPerTide)
      : 24;
  const WELD_DRONE_MAX_HULL_REPAIR_PER_TIDE =
    typeof cardConstants?.weldDroneMaxHullRepairPerTide === 'number' &&
    Number.isFinite(cardConstants.weldDroneMaxHullRepairPerTide) &&
    cardConstants.weldDroneMaxHullRepairPerTide > 0
      ? Math.min(1000, cardConstants.weldDroneMaxHullRepairPerTide)
      : 6;
  // [R51-1 / Commit Q10Q / R80-1] Batch 3B (#25/#32/#53), Batch 3A (#33) & Q5 #31 dynamic SSOT constants (synced to main@#501)
  const SLAG_BLEED_CEASE_FIRE_DELAY_SEC =
    typeof cardConstants?.slagBleedCeaseFireDelaySec === 'number' &&
    Number.isFinite(cardConstants.slagBleedCeaseFireDelaySec)
      ? Math.min(30, Math.max(0.02, cardConstants.slagBleedCeaseFireDelaySec))
      : 0.25;
  const SLAG_BLEED_DELAY_TICKS = Math.max(1, Math.round(SLAG_BLEED_CEASE_FIRE_DELAY_SEC * 60));
  const SLAG_BLEED_BAND_DEPTH_ROAD_UNITS =
    typeof cardConstants?.slagBleedBandDepthRoadUnits === 'number' &&
    Number.isFinite(cardConstants.slagBleedBandDepthRoadUnits)
      ? Math.min(10_000, Math.max(1, cardConstants.slagBleedBandDepthRoadUnits))
      : 280;
  const SLAG_BLEED_BAND_DEPTH_PX = SLAG_BLEED_BAND_DEPTH_ROAD_UNITS * 0.75;
  const SLAG_BLEED_FIRING_COOL_MULT =
    typeof cardConstants?.slagBleedFiringCoolMult === 'number' &&
    Number.isFinite(cardConstants.slagBleedFiringCoolMult)
      ? Math.min(10, Math.max(0.05, cardConstants.slagBleedFiringCoolMult))
      : 0.85;
  const SLAG_BLEED_VENTING_COOL_MULT =
    typeof cardConstants?.slagBleedVentingCoolMult === 'number' &&
    Number.isFinite(cardConstants.slagBleedVentingCoolMult)
      ? Math.min(10, Math.max(0.05, cardConstants.slagBleedVentingCoolMult))
      : 1.45;
  const CHOKE_BORE_FR_MULT =
    typeof cardConstants?.chokeBoreFireRateMult === 'number' &&
    Number.isFinite(cardConstants.chokeBoreFireRateMult)
      ? Math.min(10, Math.max(0.05, cardConstants.chokeBoreFireRateMult))
      : 0.86;
  const CHOKE_BORE_HEAT_MULT =
    typeof cardConstants?.chokeBoreHeatPerShotMult === 'number' &&
    Number.isFinite(cardConstants.chokeBoreHeatPerShotMult)
      ? Math.min(10, Math.max(0.05, cardConstants.chokeBoreHeatPerShotMult))
      : 1.28;
  const CHOKE_BORE_OPT_RANGE_ROAD_UNITS =
    typeof cardConstants?.chokeBoreOptimalRangeMinRoadUnits === 'number' &&
    Number.isFinite(cardConstants.chokeBoreOptimalRangeMinRoadUnits)
      ? Math.min(10_000, Math.max(0, cardConstants.chokeBoreOptimalRangeMinRoadUnits))
      : 460;
  const CHOKE_BORE_OPT_RANGE_PX = CHOKE_BORE_OPT_RANGE_ROAD_UNITS * 0.75;
  const CHOKE_BORE_PIERCE_BONUS =
    typeof cardConstants?.chokeBorePierceBonus === 'number' &&
    Number.isFinite(cardConstants.chokeBorePierceBonus) &&
    cardConstants.chokeBorePierceBonus >= 0
      ? Math.min(10, Math.trunc(cardConstants.chokeBorePierceBonus)) || 0
      : 2;
  const TERMINAL_INITIAL_PIERCE_DELTA =
    typeof cardConstants?.terminalInitialPierceDelta === 'number' &&
    Number.isFinite(cardConstants.terminalInitialPierceDelta) &&
    cardConstants.terminalInitialPierceDelta <= 0
      ? Math.max(-5, Math.trunc(cardConstants.terminalInitialPierceDelta)) || 0
      : -1;
  const TERMINAL_MAX_STARTING_PIERCE_LEFT =
    typeof cardConstants?.terminalMaxStartingPierceLeft === 'number' &&
    Number.isFinite(cardConstants.terminalMaxStartingPierceLeft) &&
    cardConstants.terminalMaxStartingPierceLeft >= 0
      ? Math.min(10, Math.trunc(cardConstants.terminalMaxStartingPierceLeft)) || 0
      : 2;
  const TERMINAL_KILL_PIERCE_REFUND =
    typeof cardConstants?.terminalKillPierceRefund === 'number' &&
    Number.isFinite(cardConstants.terminalKillPierceRefund) &&
    cardConstants.terminalKillPierceRefund >= 1
      ? Math.min(100, Math.trunc(cardConstants.terminalKillPierceRefund))
      : 2;
  const TERMINAL_MAX_REFUNDS_PER_PROJECTILE =
    typeof cardConstants?.terminalMaxRefundsPerProjectile === 'number' &&
    Number.isFinite(cardConstants.terminalMaxRefundsPerProjectile) &&
    cardConstants.terminalMaxRefundsPerProjectile >= 0
      ? Math.min(100, Math.trunc(cardConstants.terminalMaxRefundsPerProjectile)) || 0
      : 2;
  const EMERGENCY_BULKHEAD_POST_COOL_MULT =
    typeof cardConstants?.emergencyBulkheadPostTriggerCoolMult === 'number' &&
    Number.isFinite(cardConstants.emergencyBulkheadPostTriggerCoolMult)
      ? Math.min(10, Math.max(0.05, cardConstants.emergencyBulkheadPostTriggerCoolMult))
      : 0.65;
  const EMERGENCY_BULKHEAD_FR_BOOST_MULT =
    typeof cardConstants?.emergencyBulkheadFireRateBoostMult === 'number' &&
    Number.isFinite(cardConstants.emergencyBulkheadFireRateBoostMult)
      ? Math.min(10, Math.max(0.1, cardConstants.emergencyBulkheadFireRateBoostMult))
      : 1.25;
  const CASING_BYPASS_SHIELD_RATIO =
    typeof cardConstants?.casingBypassShieldRatio === 'number' &&
    Number.isFinite(cardConstants.casingBypassShieldRatio)
      ? Math.min(1, Math.max(0, cardConstants.casingBypassShieldRatio))
      : 0.48;
  const CASING_BYPASS_HEAT_MULT =
    typeof cardConstants?.casingBypassHeatMult === 'number' &&
    Number.isFinite(cardConstants.casingBypassHeatMult)
      ? Math.min(10, Math.max(0.05, cardConstants.casingBypassHeatMult))
      : 1.06;
  // [R50-1] Commit 35L / E9 dynamic SSOT elite affix constants (ASHLING_ELITE_AFFIX_BY_ID)
  const SCORCH_WAKE_SPEED_MULT =
    typeof cardConstants?.scorchWakeSpeedMult === 'number' &&
    Number.isFinite(cardConstants.scorchWakeSpeedMult)
      ? Math.min(3, Math.max(0.5, cardConstants.scorchWakeSpeedMult))
      : 1.12;
  const SCORCH_WAKE_BREACH_HEAT =
    typeof cardConstants?.scorchWakeBreachHeat === 'number' &&
    Number.isFinite(cardConstants.scorchWakeBreachHeat)
      ? Math.min(100, Math.max(0, cardConstants.scorchWakeBreachHeat))
      : 12;
  const SCORCH_WAKE_NEAR_DEATH_HEAT =
    typeof cardConstants?.scorchWakeNearDeathHeat === 'number' &&
    Number.isFinite(cardConstants.scorchWakeNearDeathHeat)
      ? Math.min(100, Math.max(0, cardConstants.scorchWakeNearDeathHeat))
      : 8;
  const SCORCH_WAKE_NEAR_DEATH_MIN_Y =
    typeof cardConstants?.scorchWakeNearDeathMinY === 'number' &&
    Number.isFinite(cardConstants.scorchWakeNearDeathMinY)
      ? Math.min(820, Math.max(TOP_ENGAGE_Y, cardConstants.scorchWakeNearDeathMinY))
      : 560;
  const SURGE_SPEED_MULT =
    typeof cardConstants?.surgeSpeedMult === 'number' &&
    Number.isFinite(cardConstants.surgeSpeedMult)
      ? Math.min(3, Math.max(0.5, cardConstants.surgeSpeedMult))
      : 1.22;
  // [R65-3] #11 ballistics-gravity-tether slowSpeedMultiplier SSOT default (0.35 on src/data/cards.ts)
  const GRAVITY_TETHER_SLOW_MULT =
    typeof cardConstants?.gravityTetherSlowMult === 'number' &&
    Number.isFinite(cardConstants.gravityTetherSlowMult)
      ? Math.min(1, Math.max(0.01, cardConstants.gravityTetherSlowMult))
      : 0.35;
  // [R68-5] #17 tide-armor-salvage-bounty maxHealPerTide SSOT default (12 on src/data/cards.ts Commit 6B)
  const ARMOR_SALVAGE_MAX_HEAL_PER_TIDE =
    typeof cardConstants?.armorSalvageMaxHealPerTide === 'number' &&
    Number.isFinite(cardConstants.armorSalvageMaxHealPerTide) &&
    cardConstants.armorSalvageMaxHealPerTide > 0
      ? Math.min(1000, cardConstants.armorSalvageMaxHealPerTide)
      : 12;
  // Batch 4 (50 -> 60) dynamic SSOT thermal & aim constants (zero-closure blank-VM defaults)
  const KILN_DRAFT_FORCED_HEAT_PER_SEC =
    typeof cardConstants?.kilnDraftForcedHeatPerSec === 'number' &&
    Number.isFinite(cardConstants.kilnDraftForcedHeatPerSec) &&
    cardConstants.kilnDraftForcedHeatPerSec >= 0
      ? Math.min(100, cardConstants.kilnDraftForcedHeatPerSec)
      : 3.5;
  const KILN_DRAFT_ENEMY_SPEED_MULT =
    typeof cardConstants?.kilnDraftEnemySpeedMult === 'number' &&
    Number.isFinite(cardConstants.kilnDraftEnemySpeedMult) &&
    cardConstants.kilnDraftEnemySpeedMult > 0
      ? Math.min(3, Math.max(0.5, cardConstants.kilnDraftEnemySpeedMult))
      : 1.05;
  const KILN_DRAFT_INTERVAL_SEC =
    typeof cardConstants?.kilnDraftIntervalSec === 'number' &&
    Number.isFinite(cardConstants.kilnDraftIntervalSec) &&
    cardConstants.kilnDraftIntervalSec > 0
      ? Math.min(300, Math.max(0.25, cardConstants.kilnDraftIntervalSec))
      : 9.0;
  const KILN_DRAFT_DURATION_SEC =
    typeof cardConstants?.kilnDraftDurationSec === 'number' &&
    Number.isFinite(cardConstants.kilnDraftDurationSec) &&
    cardConstants.kilnDraftDurationSec > 0
      ? Math.min(120, Math.max(0.25, cardConstants.kilnDraftDurationSec))
      : 5.5;
  const KILN_DRAFT_INTERVAL_TICKS = Math.max(1, Math.round(KILN_DRAFT_INTERVAL_SEC * 60));
  const KILN_DRAFT_DURATION_TICKS = Math.max(1, Math.round(KILN_DRAFT_DURATION_SEC * 60));
  const KILN_DRAFT_CYCLE_TICKS = KILN_DRAFT_INTERVAL_TICKS + KILN_DRAFT_DURATION_TICKS;
  const THERMAL_SHIELD_PASSIVE_COOL_MULT =
    typeof cardConstants?.thermalShieldPassiveCoolMult === 'number' &&
    Number.isFinite(cardConstants.thermalShieldPassiveCoolMult) &&
    cardConstants.thermalShieldPassiveCoolMult > 0
      ? Math.min(2, Math.max(0.05, cardConstants.thermalShieldPassiveCoolMult))
      : 0.82;
  const SLAG_PLATE_SHIELDED_COOL_MULT =
    typeof cardConstants?.slagPlateShieldedCoolMult === 'number' &&
    Number.isFinite(cardConstants.slagPlateShieldedCoolMult) &&
    cardConstants.slagPlateShieldedCoolMult > 0
      ? Math.min(5, Math.max(0.1, cardConstants.slagPlateShieldedCoolMult))
      : 1.06;
  const THERMAL_SINK_DEPLOY_THRESHOLD_RATIO =
    typeof cardConstants?.thermalSinkDeployThresholdRatio === 'number' &&
    Number.isFinite(cardConstants.thermalSinkDeployThresholdRatio) &&
    cardConstants.thermalSinkDeployThresholdRatio > 0 &&
    cardConstants.thermalSinkDeployThresholdRatio <= 1
      ? Math.min(0.95, Math.max(0.1, cardConstants.thermalSinkDeployThresholdRatio))
      : 0.72;
  const VOLATILE_ASHFALL_SAFE_DIST_ROAD_UNITS =
    typeof cardConstants?.volatileAshfallSafeDistRoadUnits === 'number' &&
    Number.isFinite(cardConstants.volatileAshfallSafeDistRoadUnits) &&
    cardConstants.volatileAshfallSafeDistRoadUnits > 0
      ? Math.min(2000, cardConstants.volatileAshfallSafeDistRoadUnits)
      : 150;
  const VOLATILE_ASHFALL_SPEED_MULT =
    typeof cardConstants?.volatileAshfallSpeedMult === 'number' &&
    Number.isFinite(cardConstants.volatileAshfallSpeedMult) &&
    cardConstants.volatileAshfallSpeedMult > 0
      ? Math.min(5, Math.max(0.2, cardConstants.volatileAshfallSpeedMult))
      : 1.15;
  const STORM_PYLON_SPITTER_RANGE_BONUS_ROAD_UNITS =
    typeof cardConstants?.stormPylonSpitterRangeBonusRoadUnits === 'number' &&
    Number.isFinite(cardConstants.stormPylonSpitterRangeBonusRoadUnits) &&
    cardConstants.stormPylonSpitterRangeBonusRoadUnits >= 0
      ? Math.min(300, cardConstants.stormPylonSpitterRangeBonusRoadUnits)
      : 40;
  const CINDERLOB_BLAST_RADIUS =
    typeof cardConstants?.cinderlobBlastRadius === 'number' &&
    Number.isFinite(cardConstants.cinderlobBlastRadius) &&
    cardConstants.cinderlobBlastRadius > 0
      ? Math.min(400, Math.max(10, cardConstants.cinderlobBlastRadius))
      : 67;
  // [R102-2 / #658] mawbore native scatter optimalRangeMax (220px -> 213.4px inverse-cubic taper knee)
  const MAWBORE_OPT_RANGE_MAX_PX =
    typeof cardConstants?.mawboreOptimalRangeMax === 'number' &&
    Number.isFinite(cardConstants.mawboreOptimalRangeMax) &&
    cardConstants.mawboreOptimalRangeMax > 0
      ? Math.min(2000, Math.max(1, cardConstants.mawboreOptimalRangeMax))
      : 220;
  // [R86-1] #55 shoulder-autocannon & #58 thermal-sink-tower dynamic SSOT constants (0.94x FR, 1.08x heat, 0.85x maxHeat)
  const SHOULDER_AUTOCANNON_FR_MULT =
    typeof cardConstants?.shoulderAutocannonFireRateMult === 'number' &&
    Number.isFinite(cardConstants.shoulderAutocannonFireRateMult) &&
    cardConstants.shoulderAutocannonFireRateMult > 0
      ? Math.min(5, Math.max(0.1, cardConstants.shoulderAutocannonFireRateMult))
      : 0.94;
  const SHOULDER_AUTOCANNON_HEAT_MULT =
    typeof cardConstants?.shoulderAutocannonHeatMult === 'number' &&
    Number.isFinite(cardConstants.shoulderAutocannonHeatMult) &&
    cardConstants.shoulderAutocannonHeatMult > 0
      ? Math.min(5, Math.max(0.1, cardConstants.shoulderAutocannonHeatMult))
      : 1.08;
  const THERMAL_SINK_MAX_HEAT_MULT =
    typeof cardConstants?.thermalSinkMaxHeatMultiplier === 'number' &&
    Number.isFinite(cardConstants.thermalSinkMaxHeatMultiplier) &&
    cardConstants.thermalSinkMaxHeatMultiplier > 0
      ? Math.min(5, Math.max(0.1, cardConstants.thermalSinkMaxHeatMultiplier))
      : 0.85;
  // [R81-5 / R84-4] #47 chassis-twin-beam-filament dynamic SSOT geometry & window constants
  // (40u..220u * 0.75 = 30px..165px, 1.2s window, tidereel outbound blade base radius = 14.3px)
  const FILAMENT_MIN_DIST_ROAD_UNITS =
    typeof cardConstants?.filamentMinDistRoadUnits === 'number' &&
    Number.isFinite(cardConstants.filamentMinDistRoadUnits) &&
    cardConstants.filamentMinDistRoadUnits > 0
      ? Math.min(5000, Math.max(1, cardConstants.filamentMinDistRoadUnits))
      : 40;
  const FILAMENT_MAX_DIST_ROAD_UNITS = Math.max(
    FILAMENT_MIN_DIST_ROAD_UNITS,
    typeof cardConstants?.filamentMaxDistRoadUnits === 'number' &&
      Number.isFinite(cardConstants.filamentMaxDistRoadUnits) &&
      cardConstants.filamentMaxDistRoadUnits > 0
      ? Math.min(10000, Math.max(1, cardConstants.filamentMaxDistRoadUnits))
      : 220,
  );
  const FILAMENT_WINDOW_SEC =
    typeof cardConstants?.filamentWindowSec === 'number' &&
    Number.isFinite(cardConstants.filamentWindowSec) &&
    cardConstants.filamentWindowSec > 0
      ? Math.min(60, Math.max(0.1, cardConstants.filamentWindowSec))
      : 1.2;
  const FILAMENT_CORRIDOR_BASE_PX =
    typeof cardConstants?.filamentCorridorBasePx === 'number' &&
    Number.isFinite(cardConstants.filamentCorridorBasePx) &&
    cardConstants.filamentCorridorBasePx > 0
      ? Math.min(100, Math.max(1, cardConstants.filamentCorridorBasePx))
      : 14.3;
  const FILAMENT_SAFE_MIN_DIST_PX = FILAMENT_MIN_DIST_ROAD_UNITS * 0.75 + 4;
  const FILAMENT_SAFE_MAX_DIST_PX = Math.max(
    FILAMENT_SAFE_MIN_DIST_PX,
    FILAMENT_MAX_DIST_ROAD_UNITS * 0.75 - 5,
  );
  // [R88-3] #34 tide-rail-corridor-protocol dynamic SSOT geometry constants (175px / 365px rails, 48u * 0.75 = 36px mutual band)
  const RAIL_CORRIDOR_LEFT_X =
    typeof cardConstants?.railCorridorLeftX === 'number' &&
    Number.isFinite(cardConstants.railCorridorLeftX) &&
    cardConstants.railCorridorLeftX > 0
      ? Math.min(500, Math.max(40, cardConstants.railCorridorLeftX))
      : 175;
  const RAIL_CORRIDOR_RIGHT_X =
    typeof cardConstants?.railCorridorRightX === 'number' &&
    Number.isFinite(cardConstants.railCorridorRightX) &&
    cardConstants.railCorridorRightX > 0
      ? Math.min(500, Math.max(40, cardConstants.railCorridorRightX))
      : 365;
  const RAIL_CORRIDOR_MUTUAL_Y_BAND_PX =
    typeof cardConstants?.railCorridorMutualYBandPx === 'number' &&
    Number.isFinite(cardConstants.railCorridorMutualYBandPx) &&
    cardConstants.railCorridorMutualYBandPx > 0
      ? Math.min(1000, Math.max(1, cardConstants.railCorridorMutualYBandPx))
      : 36;
  const RAIL_CORRIDOR_MID_X = (RAIL_CORRIDOR_LEFT_X + RAIL_CORRIDOR_RIGHT_X) * 0.5;
  // [R88-5] #40 ballistics-shatter-breach-charge dynamic SSOT 70deg cone geometry (210u * 0.75 = 157.5px, halfAngle = 35deg)
  const SHATTER_BREACH_CONE_LENGTH_PX =
    typeof cardConstants?.shatterBreachConeLengthPx === 'number' &&
    Number.isFinite(cardConstants.shatterBreachConeLengthPx) &&
    cardConstants.shatterBreachConeLengthPx > 0
      ? Math.min(1000, Math.max(10, cardConstants.shatterBreachConeLengthPx))
      : 157.5;
  const SHATTER_BREACH_CONE_HALF_ANGLE_DEG =
    typeof cardConstants?.shatterBreachConeHalfAngleDeg === 'number' &&
    Number.isFinite(cardConstants.shatterBreachConeHalfAngleDeg) &&
    cardConstants.shatterBreachConeHalfAngleDeg > 0
      ? Math.min(90, Math.max(5, cardConstants.shatterBreachConeHalfAngleDeg))
      : 35;
  const SHATTER_BREACH_CONE_COS_HALF = Math.cos(
    (SHATTER_BREACH_CONE_HALF_ANGLE_DEG * Math.PI) / 180,
  );
  // [R91-2] #18 tide-narrow-choke dynamic SSOT geometry & HP multipliers (0.56x spawn width, 1.13x enemy HP)
  const NARROW_CHOKE_SPAWN_WIDTH_MULT =
    typeof cardConstants?.narrowChokeSpawnWidthMult === 'number' &&
    Number.isFinite(cardConstants.narrowChokeSpawnWidthMult) &&
    cardConstants.narrowChokeSpawnWidthMult > 0
      ? Math.min(1, Math.max(0.25, cardConstants.narrowChokeSpawnWidthMult))
      : 0.56;
  const NARROW_CHOKE_ENEMY_HP_MULT =
    typeof cardConstants?.narrowChokeEnemyHpMult === 'number' &&
    Number.isFinite(cardConstants.narrowChokeEnemyHpMult) &&
    cardConstants.narrowChokeEnemyHpMult > 0
      ? Math.min(2, Math.max(1, cardConstants.narrowChokeEnemyHpMult))
      : 1.13;
  // [R100-1 / #709 Commit 7A] Dynamic SSOT armor-shred constants (tuning-slag-coating +6%/4x, #07 +35%, #31 +25% heavy, #09 odd +75% / even 0x)
  const SLAG_COATING_ARMOR_SHRED_BONUS =
    typeof cardConstants?.slagCoatingArmorShredBonus === 'number' &&
    Number.isFinite(cardConstants.slagCoatingArmorShredBonus) &&
    cardConstants.slagCoatingArmorShredBonus >= 0
      ? Math.min(1, Math.max(0, cardConstants.slagCoatingArmorShredBonus))
      : 0.06;
  const COLD_BORE_ARMOR_SHRED_BONUS =
    typeof cardConstants?.coldBoreArmorShredBonus === 'number' &&
    Number.isFinite(cardConstants.coldBoreArmorShredBonus) &&
    cardConstants.coldBoreArmorShredBonus >= 0
      ? Math.min(1, Math.max(0, cardConstants.coldBoreArmorShredBonus))
      : 0.35;
  const CASING_BYPASS_HEAVY_SHRED_BONUS =
    typeof cardConstants?.casingBypassHeavyShredBonus === 'number' &&
    Number.isFinite(cardConstants.casingBypassHeavyShredBonus) &&
    cardConstants.casingBypassHeavyShredBonus >= 0
      ? Math.min(1, Math.max(0, cardConstants.casingBypassHeavyShredBonus))
      : 0.25;
  const ALTERNATING_ODD_ARMOR_SHRED_BONUS =
    typeof cardConstants?.alternatingOddArmorShredBonus === 'number' &&
    Number.isFinite(cardConstants.alternatingOddArmorShredBonus) &&
    cardConstants.alternatingOddArmorShredBonus >= 0
      ? Math.min(1, Math.max(0, cardConstants.alternatingOddArmorShredBonus))
      : 0.75;
  const ALTERNATING_EVEN_ARMOR_SHRED_MULT =
    typeof cardConstants?.alternatingEvenArmorShredMult === 'number' &&
    Number.isFinite(cardConstants.alternatingEvenArmorShredMult) &&
    cardConstants.alternatingEvenArmorShredMult >= 0
      ? Math.min(1, Math.max(0, cardConstants.alternatingEvenArmorShredMult))
      : 0;
  const ALTERNATING_ODD_SHIELD_DMG_MULT =
    typeof cardConstants?.alternatingOddShieldDamageMult === 'number' &&
    Number.isFinite(cardConstants.alternatingOddShieldDamageMult) &&
    cardConstants.alternatingOddShieldDamageMult > 0
      ? Math.min(1.6, Math.max(1, cardConstants.alternatingOddShieldDamageMult))
      : 1.35;
  const MAX_JOINT_CARD_SHIELD_DMG_MULT =
    typeof cardConstants?.maxJointCardShieldDamageMult === 'number' &&
    Number.isFinite(cardConstants.maxJointCardShieldDamageMult) &&
    cardConstants.maxJointCardShieldDamageMult >= 1
      ? Math.min(4, Math.max(1, cardConstants.maxJointCardShieldDamageMult))
      : 1.7;
  // [R102-1] #10 ballistics-shrapnel-deathburst dynamic SSOT constants (30u / 8% maxHp / >60% 0.75x)
  const CORPSE_SHRAPNEL_RADIUS =
    typeof cardConstants?.corpseShrapnelRadius === 'number' &&
    Number.isFinite(cardConstants.corpseShrapnelRadius) &&
    cardConstants.corpseShrapnelRadius >= 0
      ? Math.min(500, Math.max(0, cardConstants.corpseShrapnelRadius))
      : 30;
  const CORPSE_SHRAPNEL_WORLD_RADIUS_PX = CORPSE_SHRAPNEL_RADIUS * 0.75;
  const CORPSE_SHRAPNEL_MAX_HP_RATIO =
    typeof cardConstants?.corpseShrapnelMaxHpRatio === 'number' &&
    Number.isFinite(cardConstants.corpseShrapnelMaxHpRatio) &&
    cardConstants.corpseShrapnelMaxHpRatio >= 0
      ? Math.min(2, Math.max(0, cardConstants.corpseShrapnelMaxHpRatio))
      : 0.08;
  const CORPSE_SHRAPNEL_HEALTHY_THRESHOLD =
    typeof cardConstants?.corpseShrapnelHealthyThreshold === 'number' &&
    Number.isFinite(cardConstants.corpseShrapnelHealthyThreshold) &&
    cardConstants.corpseShrapnelHealthyThreshold >= 0
      ? Math.min(1, Math.max(0, cardConstants.corpseShrapnelHealthyThreshold))
      : 0.6;
  const CORPSE_SHRAPNEL_HEALTHY_DAMAGE_MULT =
    typeof cardConstants?.corpseShrapnelHealthyDamageMult === 'number' &&
    Number.isFinite(cardConstants.corpseShrapnelHealthyDamageMult) &&
    cardConstants.corpseShrapnelHealthyDamageMult > 0
      ? Math.min(2, Math.max(0.05, cardConstants.corpseShrapnelHealthyDamageMult))
      : 0.75;
  const TURRET_POS = { x: TURRET_X, y: TURRET_Y };
  const EMPTY_NUMBER_SET: ReadonlySet<number> = new Set<number>();
  const EMPTY_NUMBER_MAP: ReadonlyMap<number, number> = new Map<number, number>();
  // [R47-A / R49-2 / R51-1 / R54-2 / Q9 / Batch4] Dynamic SSOT symmetric card conflicts (exclusiveGroup + conflictsWithCardIds),
  // synced 1:1 with ALL_UPGRADE_CARDS + BATCH3A/3B + BATCH4B1/4B2/4A1 (60 cards).
  const DEFAULT_CARD_CONFLICTS: Readonly<Record<string, readonly string[]>> = {
    'ballistics-capacitor-strike': [
      'ballistics-cluster-cinderlets',
      'ballistics-terminal-execution',
      'survival-weld-drone-bay',
    ],
    'ballistics-casing-bypass': [
      'ballistics-shatter-breach-charge',
      'tide-armor-salvage-bounty',
    ],
    'ballistics-cluster-cinderlets': [
      'ballistics-capacitor-strike',
      'survival-weld-drone-bay',
    ],
    'ballistics-shatter-breach-charge': ['ballistics-casing-bypass'],
    'ballistics-sniper-horizon': ['survival-weld-drone-bay'],
    'ballistics-terminal-execution': [
      'ballistics-capacitor-strike',
      'survival-weld-drone-bay',
    ],
    'ballistics-trifurcate-prism': ['tide-narrow-choke'],
    'chassis-charge-capacitor': ['chassis-choke-bore-sabot'],
    'chassis-choke-bore-sabot': ['chassis-charge-capacitor'],
    'chassis-cold-bore-chamber': [
      'chassis-cryo-inversion-core',
      'chassis-redline-governor',
      'chassis-slag-bleed-cooler',
    ],
    'chassis-cryo-inversion-core': [
      'chassis-cold-bore-chamber',
      'chassis-furnace-overpressure',
      'chassis-overheat-blast',
      'chassis-quench-discharge',
      'chassis-redline-governor',
      'chassis-slag-bleed-cooler',
      'chassis-thermal-sink-tower',
      'survival-emergency-purge-shield',
      'survival-slag-plate-converter',
      'survival-thermal-shield-capacitor',
    ],
    'chassis-furnace-overpressure': [
      'chassis-cryo-inversion-core',
      'chassis-overheat-blast',
      'chassis-redline-governor',
      'chassis-slag-bleed-cooler',
      'survival-emergency-purge-shield',
      'survival-thermal-shield-capacitor',
    ],
    'chassis-gearshift-surge': ['survival-weld-drone-bay'],
    'chassis-overheat-blast': [
      'chassis-cryo-inversion-core',
      'chassis-furnace-overpressure',
      'chassis-slag-bleed-cooler',
      'chassis-thermal-sink-tower',
      'survival-emergency-purge-shield',
      'survival-thermal-shield-capacitor',
    ],
    'chassis-quench-discharge': ['chassis-cryo-inversion-core'],
    'chassis-redline-governor': [
      'chassis-cold-bore-chamber',
      'chassis-cryo-inversion-core',
      'chassis-furnace-overpressure',
      'chassis-slag-bleed-cooler',
    ],
    'chassis-slag-bleed-cooler': [
      'chassis-cold-bore-chamber',
      'chassis-cryo-inversion-core',
      'chassis-furnace-overpressure',
      'chassis-overheat-blast',
      'chassis-redline-governor',
    ],
    'chassis-thermal-sink-tower': [
      'chassis-cryo-inversion-core',
      'chassis-overheat-blast',
    ],
    'survival-aegis-discharge': [
      'survival-kinetic-bulwark-slam',
      'survival-slag-plate-converter',
      'survival-thermal-shield-capacitor',
      'survival-weld-drone-bay',
    ],
    'survival-emergency-purge-shield': [
      'chassis-cryo-inversion-core',
      'chassis-furnace-overpressure',
      'chassis-overheat-blast',
      'survival-slag-plate-converter',
      'survival-thermal-shield-capacitor',
      'survival-weld-drone-bay',
    ],
    'survival-kinetic-bulwark-slam': [
      'survival-aegis-discharge',
      'survival-slag-plate-converter',
      'survival-thermal-shield-capacitor',
      'survival-weld-drone-bay',
    ],
    'survival-redline-adrenaline': ['survival-slag-plate-converter'],
    'survival-slag-plate-converter': [
      'chassis-cryo-inversion-core',
      'survival-aegis-discharge',
      'survival-emergency-purge-shield',
      'survival-kinetic-bulwark-slam',
      'survival-redline-adrenaline',
      'survival-thermal-shield-capacitor',
      'survival-weld-drone-bay',
    ],
    'survival-thermal-shield-capacitor': [
      'chassis-cryo-inversion-core',
      'chassis-furnace-overpressure',
      'chassis-overheat-blast',
      'survival-aegis-discharge',
      'survival-emergency-purge-shield',
      'survival-kinetic-bulwark-slam',
      'survival-slag-plate-converter',
      'survival-weld-drone-bay',
    ],
    'survival-weld-drone-bay': [
      'ballistics-capacitor-strike',
      'ballistics-cluster-cinderlets',
      'ballistics-sniper-horizon',
      'ballistics-terminal-execution',
      'chassis-gearshift-surge',
      'survival-aegis-discharge',
      'survival-emergency-purge-shield',
      'survival-kinetic-bulwark-slam',
      'survival-slag-plate-converter',
      'survival-thermal-shield-capacitor',
      'tide-kiln-draft-bellows',
      'tide-split-harvest',
    ],
    'tide-armor-salvage-bounty': ['ballistics-casing-bypass'],
    'tide-kiln-draft-bellows': ['survival-weld-drone-bay'],
    'tide-narrow-choke': [
      'ballistics-trifurcate-prism',
      'tide-rail-corridor-protocol',
    ],
    'tide-rail-corridor-protocol': ['tide-narrow-choke'],
    'tide-split-harvest': ['survival-weld-drone-bay'],
  };
  const normalizeCardConflicts = (
    raw: Readonly<Record<string, readonly string[]>>,
  ): Readonly<Record<string, readonly string[]>> => {
    const isSafeKey = (k: string): boolean =>
      k.trim().length > 0 &&
      k !== '__proto__' &&
      k !== 'constructor' &&
      k !== 'prototype' &&
      !(k in Object.prototype);
    const adj = new Map<string, Set<string>>();
    const addEdge = (a: string, b: string): void => {
      if (!isSafeKey(a) || !isSafeKey(b) || a === b) {
        return;
      }
      let setA = adj.get(a);
      if (!setA) {
        setA = new Set<string>();
        adj.set(a, setA);
      }
      setA.add(b);
      let setB = adj.get(b);
      if (!setB) {
        setB = new Set<string>();
        adj.set(b, setB);
      }
      setB.add(a);
    };
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (!k || !Object.prototype.hasOwnProperty.call(raw, k)) {
        continue;
      }
      const list = raw[k];
      if (!Array.isArray(list)) {
        continue;
      }
      for (let j = 0; j < list.length; j += 1) {
        const other = list[j];
        if (typeof other === 'string') {
          addEdge(k, other);
        }
      }
    }
    const normalized: Record<string, readonly string[]> = {};
    const sortedKeys = Array.from(adj.keys()).sort();
    for (let i = 0; i < sortedKeys.length; i += 1) {
      const k = sortedKeys[i];
      if (!k) {
        continue;
      }
      const peers = adj.get(k);
      if (peers && peers.size > 0) {
        normalized[k] = Array.from(peers).sort();
      }
    }
    return normalized;
  };
  const CARD_CONFLICTS: Readonly<Record<string, readonly string[]>> =
    cardConstants?.cardConflicts !== undefined &&
    typeof cardConstants.cardConflicts === 'object' &&
    cardConstants.cardConflicts !== null &&
    !Array.isArray(cardConstants.cardConflicts)
      ? normalizeCardConflicts(cardConstants.cardConflicts)
      : normalizeCardConflicts(DEFAULT_CARD_CONFLICTS);
  // [R47-D / R49-2 / R51-1 / Batch4] Dynamic SSOT card -> excludedTurrets map, synced 1:1 with 60-card catalog.
  const DEFAULT_CARD_EXCLUDED_TURRETS: Readonly<Record<string, readonly TurretId[]>> = {
    'ballistics-capacitor-strike': ['cinderlob', 'mawbore'],
    'ballistics-casing-bypass': ['cinderlob'],
    'ballistics-guardrail-bankshot': ['ashrain', 'cinderlob', 'mawbore', 'tidereel'],
    'ballistics-overkill-concussion': ['ashrain', 'cinderlob'],
    'ballistics-pain-shackle': ['cinderlob', 'mawbore', 'ridgebreaker'],
    'ballistics-resonance-crater': ['ashrain', 'cinderlob', 'mawbore'],
    'ballistics-ricochet-edge': ['ashlance', 'cinderlob', 'tidereel'],
    'ballistics-shrapnel-deathburst': ['cinderlob'],
    'ballistics-skewer-rupture': ['ashrain', 'cinderlob', 'mawbore'],
    'ballistics-slag-mine-stake': ['cinderlob'],
    'ballistics-sniper-horizon': ['cinderlob', 'mawbore', 'tidereel'],
    'ballistics-terminal-execution': ['ashrain', 'cinderlob', 'mawbore'],
    'ballistics-trifurcate-prism': ['ashrain', 'cinderlob', 'mawbore', 'tidereel'],
    'ballistics-vacuum-slipstream': ['ashrain', 'cinderlob', 'mawbore', 'ridgebreaker'],
    'chassis-alternating-barrels': ['ashrain', 'ridgebreaker'],
    'chassis-charge-capacitor': ['ashlance', 'cinderlob', 'ridgebreaker', 'tidereel'],
    'chassis-choke-bore-sabot': ['ashlance', 'cinderlob', 'ridgebreaker', 'tidereel'],
    'chassis-cold-bore-chamber': ['cinderlob'],
    'chassis-cryo-inversion-core': ['cinderlob'],
    'chassis-furnace-overpressure': ['ashrain', 'cinderlob', 'mawbore', 'tidereel'],
    'chassis-overheat-blast': ['cinderlob', 'mawbore'],
    'chassis-redline-governor': ['cinderlob', 'mawbore', 'ridgebreaker'],
    'chassis-twin-beam-filament': ['ashrain'],
    'survival-reactive-counterbarrage': ['ashrain', 'tidereel'],
    'survival-redline-adrenaline': ['mawbore'],
    'tide-glass-bounty': ['ridgebreaker'],
    'tide-gravity-barricade-rig': ['mawbore'],
    'tide-narrow-choke': ['ashrain', 'mawbore', 'tidereel'],
    'tide-split-harvest': ['mawbore', 'ridgebreaker'],
    'tide-storm-pylon-surge': ['mawbore'],
    'tide-volatile-ashfall': ['mawbore'],
  };
  const normalizeCardExcludedTurrets = (
    raw: Readonly<Record<string, readonly string[]>>,
  ): Readonly<Record<string, readonly TurretId[]>> => {
    const isSafeKey = (k: string): boolean =>
      k.trim().length > 0 &&
      k !== '__proto__' &&
      k !== 'constructor' &&
      k !== 'prototype' &&
      !(k in Object.prototype);
    const toCanonicalTurretId = (value: unknown): TurretId | null => {
      switch (value) {
        case 'ashlance':
        case 'ashrain':
        case 'cinderlob':
        case 'mawbore':
        case 'ridgebreaker':
        case 'tidereel':
          return value;
        default:
          return null;
      }
    };
    const byCard = new Map<string, Set<TurretId>>();
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (!k || !Object.prototype.hasOwnProperty.call(raw, k) || !isSafeKey(k)) {
        continue;
      }
      const list = raw[k];
      if (!Array.isArray(list)) {
        continue;
      }
      let set = byCard.get(k);
      for (let j = 0; j < list.length; j += 1) {
        const tid = toCanonicalTurretId(list[j]);
        if (tid === null) {
          continue;
        }
        if (!set) {
          set = new Set<TurretId>();
          byCard.set(k, set);
        }
        set.add(tid);
      }
    }
    const normalized: Record<string, readonly TurretId[]> = {};
    const sortedKeys = Array.from(byCard.keys()).sort();
    for (let i = 0; i < sortedKeys.length; i += 1) {
      const k = sortedKeys[i];
      if (!k) {
        continue;
      }
      const turrets = byCard.get(k);
      if (turrets && turrets.size > 0) {
        normalized[k] = Array.from(turrets).sort();
      }
    }
    return normalized;
  };
  const CARD_EXCLUDED_TURRETS: Readonly<Record<string, readonly TurretId[]>> =
    cardConstants?.cardExcludedTurrets !== undefined &&
    typeof cardConstants.cardExcludedTurrets === 'object' &&
    cardConstants.cardExcludedTurrets !== null &&
    !Array.isArray(cardConstants.cardExcludedTurrets)
      ? normalizeCardExcludedTurrets(cardConstants.cardExcludedTurrets)
      : normalizeCardExcludedTurrets(DEFAULT_CARD_EXCLUDED_TURRETS);

  // [R73-1] Blank-VM zero-closure fallback turret base stats; live values injected from TURRET_BY_ID via BotCardConstants.
  const DEFAULT_BASE_HEAT_PER_SHOT: Readonly<Record<string, number>> = {
    ashlance: 12.0,
    ashrain: 3.36,
    cinderlob: 22.5,
    mawbore: 16.2,
    ridgebreaker: 18.0,
    tidereel: 14.2,
  };

  const DEFAULT_BASE_FIRE_RATE: Readonly<Record<string, number>> = {
    ashlance: 2.55,
    ashrain: 8.9,
    cinderlob: 1.16,
    mawbore: 1.6,
    ridgebreaker: 1.62,
    tidereel: 1.68,
  };

  const DEFAULT_BASE_COOL_RATE: Readonly<Record<string, number>> = {
    ashlance: 23.0,
    ashrain: 22.4,
    cinderlob: 20.9,
    mawbore: 21.2,
    ridgebreaker: 20.5,
    tidereel: 20.2,
  };

  const DEFAULT_BASE_ARMOR_SHRED: Readonly<Record<string, number>> = {
    ashlance: 0.44,
    ashrain: 0.38,
    cinderlob: 0.56,
    mawbore: 0.5,
    ridgebreaker: 0.68,
    tidereel: 0.48,
  };

  const DEFAULT_BASE_PIERCE_ARMOR_SHRED_RAMP: Readonly<Record<string, number>> = {
    ashlance: 0.16,
    ashrain: 0,
    cinderlob: 0,
    mawbore: 0,
    ridgebreaker: 0,
    tidereel: 0,
  };

  const DEFAULT_BASE_RANGE: Readonly<Record<string, number>> = {
    ashlance: 980,
    ashrain: 860,
    cinderlob: 920,
    mawbore: 760,
    ridgebreaker: 980,
    tidereel: 900,
  };

  const DEFAULT_TIDEBRINGER_PHASE_HP_THRESHOLD_RATIOS: Readonly<Record<string, readonly number[]>> = {
    'tidebringer-ashencrown': [1, 0.66, 0.33],
    'tidebringer-breachfang': [1, 0.65, 0.3],
    'tidebringer-ironspine': [1, 0.65, 0.3],
    'tidebringer-veilcaster': [1, 0.65, 0.32],
  };

  const normalizeTidebringerPhaseRatios = (
    raw: Readonly<Record<string, readonly number[]>>,
  ): Readonly<Record<string, readonly number[]>> => {
    const isSafeKey = (k: string): boolean =>
      k.trim().length > 0 &&
      k !== '__proto__' &&
      k !== 'constructor' &&
      k !== 'prototype' &&
      !(k in Object.prototype);
    const byId = new Map<string, readonly number[]>();
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (!k || !Object.prototype.hasOwnProperty.call(raw, k) || !isSafeKey(k)) {
        continue;
      }
      const list = raw[k];
      if (!Array.isArray(list) || list.length === 0) {
        continue;
      }
      const clean: number[] = [];
      for (let j = 0; j < list.length; j += 1) {
        const val = list[j];
        if (typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 1) {
          clean.push(val);
        }
      }
      if (clean.length > 0) {
        byId.set(k, clean);
      }
    }
    const normalized: Record<string, readonly number[]> = {};
    const sortedKeys = Array.from(byId.keys()).sort();
    for (let i = 0; i < sortedKeys.length; i += 1) {
      const k = sortedKeys[i];
      if (!k) {
        continue;
      }
      const ratios = byId.get(k);
      if (ratios !== undefined) {
        normalized[k] = ratios;
      }
    }
    return normalized;
  };

  const TIDEBRINGER_PHASE_HP_THRESHOLD_RATIOS: Readonly<Record<string, readonly number[]>> =
    cardConstants?.tidebringerPhaseHpThresholdRatios !== undefined &&
    typeof cardConstants.tidebringerPhaseHpThresholdRatios === 'object' &&
    cardConstants.tidebringerPhaseHpThresholdRatios !== null &&
    !Array.isArray(cardConstants.tidebringerPhaseHpThresholdRatios)
      ? normalizeTidebringerPhaseRatios(cardConstants.tidebringerPhaseHpThresholdRatios)
      : normalizeTidebringerPhaseRatios(DEFAULT_TIDEBRINGER_PHASE_HP_THRESHOLD_RATIOS);

  const normalizeTurretStatMap = (
    raw: Readonly<Record<string, number>> | undefined,
    defaults: Readonly<Record<string, number>>,
  ): Readonly<Record<string, number>> => {
    const isSafeKey = (k: string): boolean =>
      k.trim().length > 0 &&
      k !== '__proto__' &&
      k !== 'constructor' &&
      k !== 'prototype' &&
      !(k in Object.prototype);
    const merged = new Map<string, number>();
    const defKeys = Object.keys(defaults);
    for (let i = 0; i < defKeys.length; i += 1) {
      const k = defKeys[i];
      if (!k || !Object.prototype.hasOwnProperty.call(defaults, k) || !isSafeKey(k)) {
        continue;
      }
      const val = defaults[k];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        merged.set(k, val);
      }
    }
    if (raw !== undefined && typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      const rawKeys = Object.keys(raw);
      for (let i = 0; i < rawKeys.length; i += 1) {
        const k = rawKeys[i];
        if (!k || !Object.prototype.hasOwnProperty.call(raw, k) || !isSafeKey(k)) {
          continue;
        }
        const val = raw[k];
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          merged.set(k, val);
        }
      }
    }
    const normalized: Record<string, number> = {};
    const sortedKeys = Array.from(merged.keys()).sort();
    for (let i = 0; i < sortedKeys.length; i += 1) {
      const k = sortedKeys[i];
      if (!k) {
        continue;
      }
      const val = merged.get(k);
      if (val !== undefined) {
        normalized[k] = val;
      }
    }
    return normalized;
  };

  const BASE_HEAT_PER_SHOT: Readonly<Record<string, number>> = normalizeTurretStatMap(
    cardConstants?.turretBaseHeatPerShot,
    DEFAULT_BASE_HEAT_PER_SHOT,
  );

  const BASE_FIRE_RATE: Readonly<Record<string, number>> = normalizeTurretStatMap(
    cardConstants?.turretBaseFireRate,
    DEFAULT_BASE_FIRE_RATE,
  );

  const normalizeTurretUnitRatioMap = (
    raw: Readonly<Record<string, number>> | undefined,
    defaults: Readonly<Record<string, number>>,
  ): Readonly<Record<string, number>> => {
    const isSafeKey = (k: string): boolean =>
      k.trim().length > 0 &&
      k !== '__proto__' &&
      k !== 'constructor' &&
      k !== 'prototype' &&
      !(k in Object.prototype);
    const merged = new Map<string, number>();
    const defKeys = Object.keys(defaults);
    for (let i = 0; i < defKeys.length; i += 1) {
      const k = defKeys[i];
      if (!k || !Object.prototype.hasOwnProperty.call(defaults, k) || !isSafeKey(k)) {
        continue;
      }
      const val = defaults[k];
      if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
        merged.set(k, clamp(val, 0, 1));
      }
    }
    if (raw !== undefined && typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      const rawKeys = Object.keys(raw);
      for (let i = 0; i < rawKeys.length; i += 1) {
        const k = rawKeys[i];
        if (!k || !Object.prototype.hasOwnProperty.call(raw, k) || !isSafeKey(k)) {
          continue;
        }
        const val = raw[k];
        if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
          merged.set(k, clamp(val, 0, 1));
        }
      }
    }
    const normalized: Record<string, number> = {};
    const sortedKeys = Array.from(merged.keys()).sort();
    for (let i = 0; i < sortedKeys.length; i += 1) {
      const k = sortedKeys[i];
      if (!k) {
        continue;
      }
      const val = merged.get(k);
      if (val !== undefined) {
        normalized[k] = val;
      }
    }
    return normalized;
  };

  const BASE_COOL_RATE: Readonly<Record<string, number>> = normalizeTurretStatMap(
    cardConstants?.turretBaseCoolRate,
    DEFAULT_BASE_COOL_RATE,
  );

  const BASE_ARMOR_SHRED: Readonly<Record<string, number>> = normalizeTurretUnitRatioMap(
    cardConstants?.turretBaseArmorShred,
    DEFAULT_BASE_ARMOR_SHRED,
  );

  const BASE_PIERCE_ARMOR_SHRED_RAMP: Readonly<Record<string, number>> =
    normalizeTurretUnitRatioMap(
      cardConstants?.turretBasePierceArmorShredRamp,
      DEFAULT_BASE_PIERCE_ARMOR_SHRED_RAMP,
    );

  const BASE_RANGE: Readonly<Record<string, number>> = normalizeTurretStatMap(
    cardConstants?.turretBaseRange,
    DEFAULT_BASE_RANGE,
  );

  const TIER_HEAT_MULT: readonly [number, number, number, number] = [0.45, 1.0, 1.2, 1.9];
  const TIER_RATE_MULT: readonly [number, number, number, number] = [0.65, 1.0, 1.28, 1.55];

  const KNOWN_RULE_CARD_IDS: readonly string[] = [
    'ballistics-trifurcate-prism',
    'chassis-kill-vent',
    'survival-redline-adrenaline',
    'chassis-overheat-blast',
    'ballistics-ricochet-edge',
    'tide-blood-surge',
    'chassis-cold-bore-chamber',
    'chassis-charge-capacitor',
    'chassis-alternating-barrels',
    'ballistics-shrapnel-deathburst',
    'ballistics-gravity-tether',
    'ballistics-sniper-horizon',
    'survival-ablative-plates',
    'survival-recoil-bulwark',
    'survival-reactive-counterbarrage',
    'survival-emergency-purge-shield',
    'tide-armor-salvage-bounty',
    'tide-narrow-choke',
    'tide-split-harvest',
    'tide-glass-bounty',
    // Batch 1 expansion cards (3d91855)
    'chassis-gearshift-surge',
    'chassis-redline-governor',
    'ballistics-skewer-rupture',
    'ballistics-guardrail-bankshot',
    'ballistics-overkill-concussion',
    'ballistics-ember-detonator',
    'ballistics-arc-conductor',
    'survival-aegis-discharge',
    'chassis-shoulder-autocannon',
    'ballistics-arc-pylon-beacon',
    // Batch 2A expansion cards (546bbb8)
    'chassis-quench-discharge',
    'ballistics-casing-bypass',
    'ballistics-scorch-fuel-air',
    'ballistics-pain-shackle',
    'survival-kinetic-bulwark-slam',
    // Batch 2B expansion cards (pre-registered per @tide-cards)
    'chassis-furnace-overpressure',
    'ballistics-vacuum-slipstream',
    'ballistics-resonance-crater',
    'ballistics-capacitor-strike',
    'ballistics-slag-mine-stake',
    // Batch 3A expansion cards (43ba2f0)
    'chassis-cryo-inversion-core',
    'ballistics-terminal-execution',
    'ballistics-cluster-cinderlets',
    'survival-trench-baffle',
    'survival-weld-drone-bay',
    // Batch 3B expansion cards (Commit Q6 / 09abe29)
    'chassis-slag-bleed-cooler',
    'chassis-choke-bore-sabot',
    'ballistics-slag-contagion',
    'ballistics-shred-resonance',
    'survival-emergency-bulkhead',
    // Batch 4B-1 / 4B-2 / 4A-1 expansion cards (50 -> 60 readiness)
    'tide-volatile-ashfall',
    'tide-storm-pylon-surge',
    'survival-thermal-shield-capacitor',
    'chassis-thermal-sink-tower',
    'tide-gravity-barricade-rig',
    'tide-kiln-draft-bellows',
    'tide-rail-corridor-protocol',
    'ballistics-shatter-breach-charge',
    'chassis-twin-beam-filament',
    'survival-slag-plate-converter',
  ];

  const KNOWN_TUNING_IDS: readonly string[] = [
    'tuning-barrel-rifling',
    'tuning-feed-servo',
    'tuning-cooling-fins',
    'tuning-hull-patch',
    'tuning-bulkhead-brace',
    'tuning-slag-coating',
  ];

  const KNOWN_ASHLING_IDS: readonly string[] = [
    'ash-dragger',
    'cinder-dart',
    'slag-carapace',
    'fissure-husk',
    'ember-spitter',
    'ash-mite',
    'slag-aegis',
    'scorch-hexer',
    'ash-warder',
    'flare-skitter',
    'cinder-brood',
    'kiln-ram',
  ];

  function clamp(value: number, min: number, max: number): number {
    if (Number.isNaN(value)) {
      return min;
    }
    if (value < min) {
      return min;
    }
    if (value > max) {
      return max;
    }
    return value;
  }

  function clampTier(tier: number): number {
    if (!Number.isFinite(tier)) {
      return 1;
    }
    const t = Math.trunc(tier);
    if (t <= 0) return 0;
    if (t >= 3) return 3;
    return t;
  }

  function getPolicyVersion(policy: BotPolicyName): string {
    return policy === 'dumb' ? 'dumb-v1' : 'tactical-v2';
  }

  function createControllerState(): BotControllerState {
    return {
      lastThrottleTick: -1000,
      pendingTargetTier: null,
      lastHeatRatio: -1,
      lastShotTick: -1000,
      lastShotTier: -1,
      cooldownHighTier: -1,
      lastObservedTier: 1,
      hadHeatFlarePrevTick: false,
      hadBreachfangP3LungePrevTick: false,
      ventBarrierCycleActive: false,
      lastVentBarrierTick: -1000,
      ventBarrierGrantedTide: -1,
      lastVentTide: -1,
      lastHoldFire: false,
      ventBarrierArmed: false,
      lastSeenTick: -1,
      lastObservedHp: -1,
      gearshiftTide: -1,
      gearshiftCooldownUntilTick: -1000,
      gearshiftSurgeEndTick: -1000,
      gearshiftSurgeOriginTier: -1,
      gearshiftSurgeStartedDownshift: false,
      gearshiftSurgeStartTick: -1000,
      gearshiftSurgeShotsUsed: 0,
      gearshiftStaleStartTick: -1,
      gearshiftSameTierFireTicks: 0,
      gearshiftHoldReleaseTicks: 0,
      quenchTide: -1,
      quenchCooldownUntilTick: -1000,
      quenchRecoveryEndTick: -1000,
      aegisTide: -1,
      aegisForgedShots: 0,
      aegisForgeCooldownUntilTick: -1000,
      aegisForgedInTide: 0,
      aegisBarrierBudget: 14,
      aegisDischargeCooldownUntilTick: -1000,
      aegisEmpoweredEndTick: -1000,
      aegisEmpoweredShotsLeft: 0,
      aegisLastT0ShotTick: -1000,
      aegisNoGainT0Ticks: 0,
      aegisForgeCycleT0Ticks: 0,
      aegisT0BarrierDamageSeen: false,
      aegisForgeExhaustedForTide: false,
      aegisForgeBackoffUntilTick: -1000,
      aegisRecentShiftTicks: [],
      lastShiftAction: 'none',
      lastThrottleHoldFire: false,
      lastThrottleHoldReason: 'none',
      holdFireStartTick: -1000,
      holdFireStartHeatRatio: -1,
      holdFireStartMaxAsherSimY: -1,
      holdFireStartMaxNonBossSimY: -1,
      lastObservedTide: null,
      heatFlareStartTick: -1000,
      lastShotsFired: -1,
      detectedShotCount: 0,
      prevNearScorchWakeIds: [],
      prevNearScorchWakeYs: [],
      slagBleedCoolCycleActive: false,
      slagBleedCoolStartTick: -1000,
      bulwarkSlamCycleActive: false,
      bulwarkSlamHoldStartTick: -1000,
      bulwarkSlamCooldownUntilTick: -1000,
      bulwarkReactiveAbsorbedAccum: 0,
      prevBulwarkHadSemicircleTarget: false,
      bulwarkCeaseFireTicks: 0,
      emberHoldFireTicks: 0,
      bulwarkPreReloadEmberTicks: 0,
      bulwarkCycleEmberYieldTicks: -1,
      lastEmberShotTick: -1,
      lastObservedKills: -1,
      prevCloseDefenseAsherIds: [],
      prevCloseDefenseAsherYs: [],
      prevCloseDefenseAsherSpeeds: [],
      prevCloseDefenseAsherIsBoss: [],
      bulwarkRebuiltInTide: 0,
      kilnDraftPhaseKnown: false,
      kilnDraftCombatTicks: 0,
      kilnDraftForcedActiveUntilTick: -1000,
      weldDroneBarrierGrantedInTide: 0,
      weldDroneHullRepairedInTide: 0,
      lastLiveTurretHp: -1,
      bulkheadTriggeredTide: -1,
      bulkheadBoostEndTick: -1000,
      maxObservedTickDelta: 1,
      lastLiveVentBarrierHp: -1,
      pendingAimHitX: -1,
      pendingAimHitY: -1,
      lastAimHitX: -1,
      lastAimHitY: -1,
      filamentAnchorX: -1,
      filamentAnchorY: -1,
      filamentAnchorTick: -1000,
      railCorridorCommittedSide: 0,
    };
  }

  function isAshencrownSnapshot(a: TelemetryAsherSnapshot): boolean {
    return (
      a.kind === 'tidebringer-ashencrown' ||
      (typeof a.name === 'string' && a.name.indexOf('终烬') >= 0)
    );
  }

  function resolveBossEngageY(a: TelemetryAsherSnapshot): number {
    if (isAshencrownSnapshot(a)) {
      const radius =
        typeof a.radius === 'number' && Number.isFinite(a.radius) && a.radius > 0
          ? Math.min(BOSS_RADIUS_MAX, a.radius)
          : ASHENCROWN_DEFAULT_RADIUS;
      return Math.max(BOSS_ENGAGE_Y, LAW_BOSS_HUD_BOTTOM_Y + radius);
    }
    const radius =
      typeof a.radius === 'number' && Number.isFinite(a.radius) && a.radius > 0
        ? Math.min(BOSS_RADIUS_MAX, a.radius)
        : 0;
    return Math.max(BOSS_ENGAGE_Y, BOSS_HUD_BOTTOM_Y + radius);
  }

  function isEngageableAsher(a: TelemetryAsherSnapshot | null | undefined): boolean {
    if (
      a == null ||
      !Number.isFinite(a.hp) ||
      !(a.hp > 0) ||
      !Number.isFinite(a.simX) ||
      !Number.isFinite(a.simY)
    ) {
      return false;
    }
    if (a.invulnerable === true) {
      return false;
    }
    if (a.isBoss && a.simY < resolveBossEngageY(a)) {
      return false;
    }
    const radius =
      typeof a.radius === 'number' && Number.isFinite(a.radius) && a.radius > 0 ? a.radius : 0;
    return a.simY + radius > TOP_ENGAGE_Y;
  }

  function isKilnRamEnraged(a: TelemetryAsherSnapshot): boolean {
    return a.kind === 'kiln-ram' && a.maxHp > 0 && a.hp / a.maxHp <= 0.5 + 1e-9;
  }

  // [R47-B5 / R50-1] Commit E3/E4/E7/E8 surge elite affix recognition (dynamic SSOT SURGE_SPEED_MULT)
  function isSurgeEliteAsher(a: TelemetryAsherSnapshot): boolean {
    if (a.isBoss) {
      return false;
    }
    const maybeAffix = (a as TelemetryAsherSnapshot & { readonly eliteAffix?: unknown }).eliteAffix;
    return (
      maybeAffix === 'surge' ||
      (typeof a.name === 'string' && a.name.indexOf('疾袭') >= 0)
    );
  }

  // [R48-A1 / R50-1] Commit E5/E9 scorch-wake elite affix recognition (dynamic SSOT speed/breach/near-death constants)
  function isScorchWakeEliteAsher(a: TelemetryAsherSnapshot): boolean {
    if (a.isBoss) {
      return false;
    }
    const maybeAffix = (a as TelemetryAsherSnapshot & { readonly eliteAffix?: unknown }).eliteAffix;
    return (
      maybeAffix === 'scorch-wake' ||
      (typeof a.name === 'string' && a.name.indexOf('灼尾') >= 0)
    );
  }

  // [R50-5] Commit E1 fission elite affix recognition (1.25x HP, 1.2x shield, 3x cinder-dart on death)
  function isFissionEliteAsher(a: TelemetryAsherSnapshot): boolean {
    if (a.isBoss) {
      return false;
    }
    const maybeAffix = (a as TelemetryAsherSnapshot & { readonly eliteAffix?: unknown }).eliteAffix;
    return (
      maybeAffix === 'fission' ||
      (typeof a.name === 'string' && a.name.indexOf('裂核') >= 0)
    );
  }

  // [R51-6] Commit 35P-SurgeDepth 1.2x shield tie-break for non-Boss shielded surge elites
  function isSurgeShieldedEliteAsher(a: TelemetryAsherSnapshot): boolean {
    return !a.isBoss && isSurgeEliteAsher(a) && a.shield > 0;
  }

  // [R51-1 / R58-3] #45 ballistics-slag-contagion negative-status detection on telemetry snapshots:
  // authoritative boolean a.hasNegativeStatus (live 9-source hasActiveNegativeStatusExpansion) wins
  // directly (including false); legacy field probes run only when undefined on legacy snapshots.
  function hasObservedNegativeStatus(a: TelemetryAsherSnapshot): boolean {
    if (typeof a.hasNegativeStatus === 'boolean') {
      return a.hasNegativeStatus;
    }
    const ext = a as TelemetryAsherSnapshot & {
      readonly quenchSlowTicksLeft?: unknown;
      readonly slagBleedSlowTicksLeft?: unknown;
      readonly ruptureMarkTicksLeft?: unknown;
      readonly scorchBurnTicksLeft?: unknown;
      readonly arcAnchorTicksLeft?: unknown;
      readonly emberChargeCount?: unknown;
      readonly shredResonanceTicksLeft?: unknown;
    };
    return (
      (typeof a.snareTicksLeft === 'number' && a.snareTicksLeft > 0) ||
      (typeof ext.quenchSlowTicksLeft === 'number' && ext.quenchSlowTicksLeft > 0) ||
      (typeof ext.slagBleedSlowTicksLeft === 'number' && ext.slagBleedSlowTicksLeft > 0) ||
      (typeof ext.ruptureMarkTicksLeft === 'number' && ext.ruptureMarkTicksLeft > 0) ||
      (typeof ext.scorchBurnTicksLeft === 'number' && ext.scorchBurnTicksLeft > 0) ||
      (typeof ext.arcAnchorTicksLeft === 'number' && ext.arcAnchorTicksLeft > 0) ||
      (typeof ext.emberChargeCount === 'number' && ext.emberChargeCount > 0) ||
      (typeof ext.shredResonanceTicksLeft === 'number' && ext.shredResonanceTicksLeft > 0)
    );
  }

  // [R51-1 / R52-2e / Commit Q10A / R58-3] #46 ballistics-shred-resonance shielded or armored (live effective hardness >= 0.40) classifier
  function isShredResonanceTarget(a: TelemetryAsherSnapshot): boolean {
    if (a.shield > 0) {
      return true;
    }
    if (typeof a.effectiveHardness === 'number' && Number.isFinite(a.effectiveHardness)) {
      return a.effectiveHardness >= 0.4 - 1e-9;
    }
    const ext = a as TelemetryAsherSnapshot & {
      readonly hardness?: unknown;
    };
    if (typeof ext.hardness === 'number' && Number.isFinite(ext.hardness)) {
      return ext.hardness >= 0.4 - 1e-9;
    }
    if (a.isBoss) {
      return true;
    }
    if (
      a.kind === 'slag-carapace' ||
      a.kind === 'ash-warder' ||
      a.kind === 'cinder-brood' ||
      a.kind === 'kiln-ram'
    ) {
      return true;
    }
    return a.eliteAffix === 'bastion' || (typeof a.name === 'string' && a.name.indexOf('磐甲') >= 0);
  }

  function isExposedSlagAegis(a: TelemetryAsherSnapshot): boolean {
    return a.kind === 'slag-aegis' && !(a.shield > 0);
  }

  function isStormPylonTriggerTarget(a: TelemetryAsherSnapshot): boolean {
    if (a.isBoss) {
      return false;
    }
    if (a.kind === 'ember-spitter' || a.kind === 'scorch-hexer') {
      return true;
    }
    return (
      a.kind !== 'ash-mite' &&
      typeof a.summonerBossId === 'number' &&
      Number.isFinite(a.summonerBossId) &&
      a.summonerBossId > 0
    );
  }

  const VOLATILE_ASHFALL_SAFE_MAX_Y = 820 - VOLATILE_ASHFALL_SAFE_DIST_ROAD_UNITS * 0.75;

  function resolveTurretBaseRange(turretId?: string): number {
    if (
      typeof turretId === 'string' &&
      Object.prototype.hasOwnProperty.call(BASE_RANGE, turretId)
    ) {
      const r = BASE_RANGE[turretId];
      if (typeof r === 'number' && Number.isFinite(r) && r > 0) {
        return r;
      }
    }
    return 0;
  }

  // [R111-2 / @tide-core R162-2.3] Mirror src/sim/cardsExpansion.ts computeStormPylonSpitterStopRangeExpansion:
  // clamp #41 storm-pylon-surge standoff range expansion against both topEngageCap and turretReachCap.
  function resolveEffectiveStandoffStopRangePx(
    baseStopRangePx: number,
    appliedCardIds?: readonly string[],
    turretId?: string,
    radiusPx = 14,
  ): number {
    if (!(baseStopRangePx > 0)) {
      return 0;
    }
    const bonusPx =
      Array.isArray(appliedCardIds) && hasCard(appliedCardIds, 'tide-storm-pylon-surge')
        ? STORM_PYLON_SPITTER_RANGE_BONUS_ROAD_UNITS * 0.75
        : 0;
    if (!(bonusPx > 0)) {
      return baseStopRangePx;
    }
    const topEngageCap = Math.max(baseStopRangePx, 820 - TOP_ENGAGE_Y - 12);
    const turretRange = resolveTurretBaseRange(turretId);
    let maxAllowed = topEngageCap;
    if (turretRange > 0) {
      const safeRadius =
        typeof radiusPx === 'number' && Number.isFinite(radiusPx) && radiusPx > 0
          ? Math.min(200, radiusPx)
          : 0;
      const halfRoad = Math.max(0, (ROAD_RIGHT - ROAD_LEFT) * 0.5 - safeRadius);
      const cornerVerticalReach =
        turretRange > halfRoad ? Math.sqrt(turretRange * turretRange - halfRoad * halfRoad) : 0;
      const turretReachCap = Math.max(0, cornerVerticalReach - (TURRET_Y - 820) - 12);
      maxAllowed = Math.min(maxAllowed, turretReachCap);
    }
    const stopRange = Math.max(baseStopRangePx, Math.min(baseStopRangePx + bonusPx, maxAllowed));
    return Math.round(stopRange * 10000) / 10000;
  }

  function resolveSpitterStopBonusPx(
    appliedCardIds?: readonly string[],
    turretId?: string,
    baseStopRangePx = 495,
    radiusPx = 14,
  ): number {
    return Math.max(
      0,
      resolveEffectiveStandoffStopRangePx(baseStopRangePx, appliedCardIds, turretId, radiusPx) -
        baseStopRangePx,
    );
  }

  // [R111-2] Mirror src/sim/tidebringer.ts:1280-1294 isTidebringerAtPhaseGateFloor so cinderlob #47
  // mortar anchor projection & candidate selection skip 0-damage Boss phase-gate floor targets.
  function isTidebringerAtPhaseGateFloorSnapshot(b: TelemetryAsherSnapshot): boolean {
    if (!b.isBoss) {
      return false;
    }
    if (typeof b.shield === 'number' && Number.isFinite(b.shield) && b.shield > 0) {
      return false;
    }
    const ext = b as TelemetryAsherSnapshot & { readonly tidebringerId?: unknown };
    const rawTbId =
      typeof ext.tidebringerId === 'string' && ext.tidebringerId.length > 0
        ? ext.tidebringerId
        : typeof b.kind === 'string' && b.kind.length > 0
          ? b.kind
          : null;
    if (
      rawTbId === null ||
      !Object.prototype.hasOwnProperty.call(TIDEBRINGER_PHASE_HP_THRESHOLD_RATIOS, rawTbId)
    ) {
      return false;
    }
    const phases = TIDEBRINGER_PHASE_HP_THRESHOLD_RATIOS[rawTbId];
    if (!Array.isArray(phases) || phases.length === 0) {
      return false;
    }
    const formIndex = Number.isFinite(b.formIndex) ? Math.trunc(b.formIndex) : 0;
    if (formIndex < 1 || formIndex >= phases.length) {
      return false;
    }
    const nextRatio = phases[formIndex];
    if (typeof nextRatio !== 'number' || !Number.isFinite(nextRatio)) {
      return false;
    }
    if (!Number.isFinite(b.hp) || !Number.isFinite(b.maxHp) || !(b.maxHp > 0)) {
      return false;
    }
    const thresholdHp = Math.ceil(b.maxHp * nextRatio);
    return b.hp <= thresholdHp;
  }

  function isSafeVolatileAshfallTarget(a: TelemetryAsherSnapshot): boolean {
    return !a.isBoss && a.isVolatileAshfall === true && a.simY < VOLATILE_ASHFALL_SAFE_MAX_Y - 8;
  }

  function blocksLinePierce(a: TelemetryAsherSnapshot): boolean {
    return a.kind === 'slag-aegis' && a.shield > 0;
  }

  function detectActiveAshencrownForm(ashers: readonly TelemetryAsherSnapshot[]): number {
    if (!Array.isArray(ashers)) {
      return 0;
    }
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (
        a &&
        a.isBoss &&
        Number.isFinite(a.hp) &&
        a.hp > 0 &&
        isAshencrownSnapshot(a) &&
        ((Number.isFinite(a.simY) && a.simY >= resolveBossEngageY(a)) ||
          (Number.isFinite(a.formIndex) && a.formIndex >= 2))
      ) {
        return Number.isFinite(a.formIndex) && a.formIndex >= 1 ? Math.trunc(a.formIndex) : 1;
      }
    }
    return 0;
  }

  function isFlareSkitterRedZonePounce(a: TelemetryAsherSnapshot): boolean {
    if (a.isBoss || !Number.isFinite(a.simY) || a.simY < 600) {
      return false;
    }
    const ext = a as TelemetryAsherSnapshot & { readonly selfDestructOnAttack?: unknown };
    return a.kind === 'flare-skitter' || ext.selfDestructOnAttack === true;
  }

  function resolveEstimatedKbResist(a: TelemetryAsherSnapshot): number {
    const ext = a as TelemetryAsherSnapshot & {
      readonly kbResist?: unknown;
      readonly knockbackResist?: unknown;
    };
    let baseResist: number;
    if (typeof ext.kbResist === 'number' && Number.isFinite(ext.kbResist)) {
      baseResist = clamp(ext.kbResist, 0, 1);
    } else if (typeof ext.knockbackResist === 'number' && Number.isFinite(ext.knockbackResist)) {
      baseResist = clamp(ext.knockbackResist, 0, 1);
    } else if (a.isBoss) {
      const form = Number.isFinite(a.formIndex) ? Math.trunc(a.formIndex) : 1;
      if (a.kind === 'tidebringer-ironspine') {
        baseResist = form === 2 ? 0.65 : form === 3 ? 0.75 : 0.85;
      } else if (a.kind === 'tidebringer-veilcaster') {
        baseResist = form === 2 ? 0.7 : form === 3 ? 0.75 : 0.8;
      } else if (a.kind === 'tidebringer-breachfang') {
        baseResist = form === 2 ? 0.7 : form === 3 ? 0.86 : 0.85;
      } else if (isAshencrownSnapshot(a)) {
        baseResist = form === 2 ? 0.86 : form === 3 ? 0.92 : 0.88;
      } else {
        baseResist = 0.8;
      }
    } else {
      switch (a.kind) {
        case 'ash-dragger':
          baseResist = 0.2;
          break;
        case 'cinder-dart':
        case 'ash-mite':
          baseResist = 0;
          break;
        case 'slag-carapace':
          baseResist = 0.8;
          break;
        case 'fissure-husk':
          baseResist = 0.25;
          break;
        case 'ember-spitter':
        case 'scorch-hexer':
          baseResist = 0.15;
          break;
        case 'slag-aegis':
          baseResist = 0.45;
          break;
        case 'ash-warder':
          baseResist = 0.4;
          break;
        case 'flare-skitter':
          baseResist = 0.1;
          break;
        case 'cinder-brood':
          baseResist = 0.5;
          break;
        case 'kiln-ram':
          baseResist = 0.92;
          break;
        default:
          baseResist = 0.2;
          break;
      }
      if (a.eliteAffix === 'bastion' || (typeof a.name === 'string' && a.name.indexOf('磐甲') >= 0)) {
        baseResist = Math.max(baseResist, 0.75);
      } else if (isSurgeEliteAsher(a) || isFissionEliteAsher(a)) {
        baseResist = Math.max(baseResist, 0.35);
      } else if (isScorchWakeEliteAsher(a)) {
        baseResist = Math.max(baseResist, 0.25);
      }
    }
    // [R65-3 / #282 R109-1] Mirror src/sim/constants.ts resolveEffectiveKnockbackResist:
    // #10 flare-skitter red-zone pounce (y >= 600) enforces kbResist >= 0.60 floor.
    return isFlareSkitterRedZonePounce(a) ? Math.max(baseResist, 0.6) : baseResist;
  }

  function resolveBossStopY(a: TelemetryAsherSnapshot): number {
    const form = Number.isFinite(a.formIndex) ? Math.trunc(a.formIndex) : 1;
    if (a.kind === 'tidebringer-ironspine') {
      return form === 2 ? 490 : 820;
    }
    if (a.kind === 'tidebringer-veilcaster') {
      return form === 1 ? 490 : form === 2 ? 535 : 820;
    }
    if (a.kind === 'tidebringer-breachfang') {
      return form === 2 ? 580 : 820;
    }
    if (isAshencrownSnapshot(a)) {
      return form === 1 ? 520 : form === 2 ? 565 : 820;
    }
    return 820;
  }

  function estimateAsherWorldSpeed(
    a: TelemetryAsherSnapshot,
    appliedCardIds?: readonly string[],
    ashencrownForm = 0,
    kilnDraftWindActive = true,
    turretId?: string,
  ): number {
    const ext = a as TelemetryAsherSnapshot & {
      readonly snareTicksLeft?: unknown;
      readonly snareSpeedMult?: unknown;
      readonly maxShield?: unknown;
      readonly phaseTransitionTicks?: unknown;
      readonly chargeInterruptStaggerTicks?: unknown;
      readonly stunTicksLeft?: unknown;
    };
    // [R65-3] Mirror src/sim/engine.ts:7815-7818 & 19568-19574: immobilized/staggered/phase-transition
    // units (and non-Boss stunned units) have vy = 0.
    if (
      (typeof ext.phaseTransitionTicks === 'number' && ext.phaseTransitionTicks > 0) ||
      (typeof ext.chargeInterruptStaggerTicks === 'number' && ext.chargeInterruptStaggerTicks > 0) ||
      (!a.isBoss && typeof ext.stunTicksLeft === 'number' && ext.stunTicksLeft > 0)
    ) {
      return 0;
    }
    // [R65-3] Mirror src/sim/tidebringer.ts:2449, 2475, 2564-2573: Boss bracing during lunge_surge
    // telegraph, wall-pinned at defenseLineY (>= 818), or parked at standoff stopY has vy = 0.
    if (
      a.isBoss &&
      (a.telegraphKind === 'lunge_surge' ||
        (Number.isFinite(a.simY) && a.simY >= resolveBossStopY(a) - 2))
    ) {
      return 0;
    }
    let speed: number;
    if (a.isBoss) {
      speed = 28;
    } else {
      switch (a.kind) {
        case 'cinder-dart':
          speed = 93; // 124 * 0.75
          break;
        case 'ash-mite':
          speed = 69; // 92 * 0.75
          break;
        case 'ash-dragger':
          speed = 34.5; // 46 * 0.75
          break;
        case 'fissure-husk':
          speed = 37.5; // 50 * 0.75
          break;
        case 'slag-carapace':
          speed = 24; // 32 * 0.75
          break;
        case 'ember-spitter':
          speed = a.simY >= resolveAsherStopY(a, appliedCardIds, turretId) ? 0 : 127.5; // 170 * 0.75
          break;
        case 'slag-aegis':
          speed = 37.5; // 50 * 0.75
          break;
        case 'scorch-hexer':
          speed = a.simY >= resolveAsherStopY(a, appliedCardIds, turretId) ? 0 : 86.25; // 115 * 0.75
          break;
        case 'ash-warder':
          speed = 28.5; // 38 * 0.75
          break;
        case 'flare-skitter': {
          // [R54-2 / R65-3] Commit 35U R2 / #282: at simY >= 600, #10 flare-skitter enters red-zone pounce
          // with progressive 1.05x -> 1.35x fuse sprint across y = 600..820 (defenseLineY = 820).
          const pounceMult = isFlareSkitterRedZonePounce(a)
            ? 1.05 + 0.3 * clamp((a.simY - 600) / (820 - 600), 0, 1)
            : 1;
          speed = 88.5 * pounceMult; // 118 * 0.75 * pounceMult
          break;
        }
        case 'cinder-brood':
          speed = 40.5; // 54 * 0.75 (Commit 33 SSOT)
          break;
        case 'kiln-ram':
          speed = isKilnRamEnraged(a) ? 52.8 : 24; // 32 * 0.75 (2.2x enraged = 70.4 * 0.75 = 52.8, Commit 33 SSOT)
          break;
        default:
          speed = 34.5;
          break;
      }
      if (isSurgeEliteAsher(a)) {
        speed *= SURGE_SPEED_MULT;
      }
      if (isScorchWakeEliteAsher(a)) {
        speed *= SCORCH_WAKE_SPEED_MULT;
      }
      if (a.isVolatileAshfall === true) {
        speed *= VOLATILE_ASHFALL_SPEED_MULT;
      }
      if (Array.isArray(appliedCardIds)) {
        if (hasCard(appliedCardIds, 'tide-blood-surge')) {
          speed *= 1.04;
        }
        if (hasCard(appliedCardIds, 'tide-glass-bounty')) {
          speed *= GLASS_BOUNTY_SPEED_MULT;
        }
        if (kilnDraftWindActive && hasCard(appliedCardIds, 'tide-kiln-draft-bellows')) {
          speed *= KILN_DRAFT_ENEMY_SPEED_MULT;
        }
      }
      if (ashencrownForm === 2) {
        speed *= 1.15;
      }
    }
    // [R54-4 / R65-3] #11 ballistics-gravity-tether only snares targets that have actually been hit
    // (explicit snareTicksLeft > 0, damaged HP, or damaged shield); apply exact engine.ts:7774-7783 formula
    // 1 - (1 - rawSnareMult) * (1 - 0.5 * effectiveKbResist) with SSOT GRAVITY_TETHER_SLOW_MULT (0.35)
    // and #282 R109-1 red-zone flare-skitter kbResist >= 0.60 floor.
    if (
      Array.isArray(appliedCardIds) &&
      hasCard(appliedCardIds, 'ballistics-gravity-tether')
    ) {
      const hasExplicitSnare =
        typeof ext.snareTicksLeft === 'number' && ext.snareTicksLeft > 0;
      const isHpDamaged =
        Number.isFinite(a.hp) &&
        Number.isFinite(a.maxHp) &&
        a.maxHp > 0 &&
        a.hp < a.maxHp - 1e-9;
      const isShieldDamaged =
        typeof ext.maxShield === 'number' &&
        Number.isFinite(ext.maxShield) &&
        ext.maxShield > 0 &&
        Number.isFinite(a.shield) &&
        a.shield < ext.maxShield - 1e-9;
      if (hasExplicitSnare || isHpDamaged || isShieldDamaged) {
        const rawSnareMult =
          hasExplicitSnare &&
          typeof ext.snareSpeedMult === 'number' &&
          Number.isFinite(ext.snareSpeedMult)
            ? clamp(ext.snareSpeedMult, 0.01, 1)
            : GRAVITY_TETHER_SLOW_MULT;
        const effectiveKbResist = resolveEstimatedKbResist(a);
        speed *= 1 - (1 - rawSnareMult) * (1 - 0.5 * effectiveKbResist);
      }
    }
    return speed;
  }

  function resolveAsherStopY(
    a: TelemetryAsherSnapshot,
    appliedCardIds?: readonly string[],
    turretId?: string,
  ): number {
    if (a.isBoss) {
      return resolveBossStopY(a);
    }
    const safeRadius =
      typeof a.radius === 'number' && Number.isFinite(a.radius) && a.radius >= 0
        ? Math.min(200, a.radius)
        : 14;
    if (a.kind === 'ember-spitter') {
      return 820 - resolveEffectiveStandoffStopRangePx(495, appliedCardIds, turretId, safeRadius);
    }
    if (a.kind === 'scorch-hexer') {
      return 820 - resolveEffectiveStandoffStopRangePx(405, appliedCardIds, turretId, safeRadius);
    }
    return 820;
  }

  function predictAsherWorldY(
    a: TelemetryAsherSnapshot,
    fuseSec: number,
    appliedCardIds?: readonly string[],
    ashencrownForm = 0,
    turretId?: string,
  ): number {
    const simY = Number.isFinite(a.simY) ? a.simY : TOP_ENGAGE_Y;
    const speed = estimateAsherWorldSpeed(a, appliedCardIds, ashencrownForm, true, turretId);
    const stopY = resolveAsherStopY(a, appliedCardIds, turretId);
    // [R108-1 R2 / R111-2] Align mortar lead/anchor prediction with src/sim/engine.ts:22170-22277
    // (standoff stopY clamping + #24 turretReachCap) and engine.ts:9024 (never clamp backwards above simY).
    const stopCapY = Math.min(820, Math.max(simY, stopY));
    return Number.isFinite(speed) && speed > 0 && Number.isFinite(fuseSec) && fuseSec > 0
      ? Math.min(stopCapY, simY + speed * fuseSec)
      : simY;
  }

  function countCard(appliedCardIds: readonly string[], cardId: string): number {
    let count = 0;
    for (let i = 0; i < appliedCardIds.length; i += 1) {
      if (appliedCardIds[i] === cardId) {
        count += 1;
      }
    }
    return count;
  }

  function hasCard(appliedCardIds: readonly string[], cardId: string): boolean {
    return countCard(appliedCardIds, cardId) > 0;
  }

  function isCardExcludedForTurret(cardId: string, turretId: string): boolean {
    const excluded = Object.prototype.hasOwnProperty.call(CARD_EXCLUDED_TURRETS, cardId)
      ? CARD_EXCLUDED_TURRETS[cardId]
      : undefined;
    if (excluded === undefined) {
      return false;
    }
    for (let i = 0; i < excluded.length; i += 1) {
      if (excluded[i] === turretId) {
        return true;
      }
    }
    return false;
  }

  // [R64-1 / R89-3 / #547 Commit 6L] Mirror src/sim/cardsExpansion.ts computeEffectiveMissingTenPctForAdrenaline:
  // when #03 survival-redline-adrenaline pairs with any barrier engine (#16/#49/#50/#51/#54/#59) and
  // ventBarrierHp > 0, count active barrier toward effective vitality (effectiveHp = min(maxHp, hp + ventBarrierHp)).
  function computeAdrenalineMissingHpRatio(
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    ventBarrierHp?: number | null,
  ): number {
    if (
      typeof hp !== 'number' ||
      typeof maxHp !== 'number' ||
      !Number.isFinite(hp) ||
      !Number.isFinite(maxHp) ||
      !(maxHp > 0)
    ) {
      return 0;
    }
    const safeHp = clamp(hp, 0, maxHp);
    const hasAdrenalineBarrierEngine =
      hasCard(appliedCardIds, 'survival-emergency-purge-shield') ||
      hasCard(appliedCardIds, 'survival-aegis-discharge') ||
      hasCard(appliedCardIds, 'survival-kinetic-bulwark-slam') ||
      hasCard(appliedCardIds, 'survival-weld-drone-bay') ||
      hasCard(appliedCardIds, 'survival-thermal-shield-capacitor') ||
      hasCard(appliedCardIds, 'survival-slag-plate-converter');
    const activeBarrier =
      hasAdrenalineBarrierEngine &&
      typeof ventBarrierHp === 'number' &&
      Number.isFinite(ventBarrierHp) &&
      ventBarrierHp > 0
        ? ventBarrierHp
        : 0;
    const effectiveHp = Math.min(maxHp, safeHp + activeBarrier);
    return clamp(1 - effectiveHp / maxHp, 0, 1);
  }

  function computeEffectiveFireRate(
    turretId: string,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    currentHeatRatio = -1,
    bulkheadBoostActive?: boolean,
    ventBarrierHp?: number | null,
  ): number {
    let fireRate = Object.prototype.hasOwnProperty.call(BASE_FIRE_RATE, turretId)
      ? BASE_FIRE_RATE[turretId]!
      : 2.0;
    if (hasCard(appliedCardIds, 'chassis-charge-capacitor')) {
      fireRate *= CHARGE_CAP_FR_MULT;
    }
    // [R51-1 / Q10B] Batch 3B #32 chassis-choke-bore-sabot applies live SSOT fireRateMultiplier (0.86x)
    if (hasCard(appliedCardIds, 'chassis-choke-bore-sabot')) {
      fireRate *= CHOKE_BORE_FR_MULT;
    }
    // [R30-2 / R86-1] #55 shoulder-autocannon applies dynamic SSOT main turret fire rate (live 0.94x)
    if (hasCard(appliedCardIds, 'chassis-shoulder-autocannon')) {
      fireRate *= SHOULDER_AUTOCANNON_FR_MULT;
    }
    const feedServoStacks = countCard(appliedCardIds, 'tuning-feed-servo');
    if (feedServoStacks > 0) {
      fireRate *= 1 + FEED_SERVO_FR_BONUS * feedServoStacks;
    }
    let adrenalineMult = 1;
    if (hasCard(appliedCardIds, 'survival-redline-adrenaline')) {
      const missingHpRatio = computeAdrenalineMissingHpRatio(appliedCardIds, hp, maxHp, ventBarrierHp);
      adrenalineMult = 1 + ADRENALINE_FR_SCALE * missingHpRatio;
    }
    // [R51-1 / R52-2d] Batch 3B #53 survival-emergency-bulkhead post-trigger FR boost (1.25x in Q6, combined cap 2.5x with #03)
    const isBulkheadBoosted =
      hasCard(appliedCardIds, 'survival-emergency-bulkhead') &&
      (bulkheadBoostActive === true ||
        (bulkheadBoostActive === undefined &&
          typeof hp === 'number' &&
          Number.isFinite(hp) &&
          hp > 0 &&
          hp <= 1.01));
    const bulkheadMult = isBulkheadBoosted ? EMERGENCY_BULKHEAD_FR_BOOST_MULT : 1;
    // [R49-1 / Commit Q10D] Batch 3A #26 chassis-cryo-inversion-core: coldFireRateMultiplier (1.10x in Q10D) inside
    // [10%, 35%] shares the combined 2.5x survival FR cap with #03/#53, while hot FR penalty (>45%: -6%/10%, floor 0.55x)
    // multiplies post-cap (exact 1:1 parity with computeCombinedCardFireRateMultExpansion).
    let cryoMult = 1;
    if (
      hasCard(appliedCardIds, 'chassis-cryo-inversion-core') &&
      Number.isFinite(currentHeatRatio) &&
      currentHeatRatio >= 0
    ) {
      const clampedRatio = clamp(currentHeatRatio, 0, 1);
      if (
        clampedRatio >= CRYO_LOW_REDLINE_MIN_RATIO - 1e-9 &&
        clampedRatio <= CRYO_LOW_REDLINE_MAX_RATIO + 1e-9
      ) {
        cryoMult = CRYO_COLD_FIRE_RATE_MULT;
      } else if (clampedRatio > CRYO_HOT_PENALTY_START_RATIO + 1e-9) {
        cryoMult = Math.max(
          CRYO_HOT_FIRE_RATE_FLOOR,
          1 - (clampedRatio - CRYO_HOT_PENALTY_START_RATIO) * 10 * CRYO_HOT_PENALTY_PER_10_PCT,
        );
      }
    }
    const cappedBoost = Math.min(2.5, adrenalineMult * bulkheadMult * Math.max(1, cryoMult));
    fireRate *= cappedBoost * Math.min(1, cryoMult);
    return fireRate;
  }

  function computeEffectiveHeatPerShot(
    turretId: string,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    ashencrownForm = 0,
    currentHeatRatio = -1,
    gearshiftHeatMult?: number,
    includePainShackleTax = true,
    ventBarrierHp?: number | null,
  ): number {
    let heatPerShot = Object.prototype.hasOwnProperty.call(BASE_HEAT_PER_SHOT, turretId)
      ? BASE_HEAT_PER_SHOT[turretId]!
      : 12.0;
    if (hasCard(appliedCardIds, 'chassis-charge-capacitor')) {
      heatPerShot *= CHARGE_CAP_HEAT_MULT;
    }
    // [R51-1 / Commit Q10D] Batch 3B #32 chassis-choke-bore-sabot applies live SSOT heatPerShotMultiplier (1.28x in Q10D)
    if (hasCard(appliedCardIds, 'chassis-choke-bore-sabot')) {
      heatPerShot *= CHOKE_BORE_HEAT_MULT;
    }
    if (hasCard(appliedCardIds, 'chassis-overheat-blast')) {
      heatPerShot *= 1.04;
    }
    // [R30-2 / R86-1] #55 shoulder-autocannon applies dynamic SSOT main turret heat per shot (live 1.08x)
    if (hasCard(appliedCardIds, 'chassis-shoulder-autocannon')) {
      heatPerShot *= SHOULDER_AUTOCANNON_HEAT_MULT;
    }
    // [B2A-1] #37 scorch-fuel-air applies permanent shot heat multiplier (live SSOT: 1.08x on main@c9199c9)
    if (hasCard(appliedCardIds, 'ballistics-scorch-fuel-air')) {
      heatPerShot *= FUEL_AIR_HEAT_MULT;
    }
    // [R40-4 / R43-2] Batch 2B #30 ballistics-vacuum-slipstream applies live SSOT shot heat multiplier
    if (hasCard(appliedCardIds, 'ballistics-vacuum-slipstream')) {
      heatPerShot *= VACUUM_SLIPSTREAM_HEAT_MULT;
    }
    // #31 ballistics-casing-bypass applies live SSOT shot heat multiplier (1.0 when absent, e.g. 1.06x in R49)
    if (hasCard(appliedCardIds, 'ballistics-casing-bypass')) {
      heatPerShot *= CASING_BYPASS_HEAT_MULT;
    }
    const feedServoStacks = countCard(appliedCardIds, 'tuning-feed-servo');
    if (feedServoStacks > 0) {
      heatPerShot *= Math.pow(FEED_SERVO_HEAT_MULT, feedServoStacks);
    }
    if (hasCard(appliedCardIds, 'survival-redline-adrenaline')) {
      const missingHpRatio = computeAdrenalineMissingHpRatio(appliedCardIds, hp, maxHp, ventBarrierHp);
      heatPerShot *= 1 + ADRENALINE_HEAT_SCALE * missingHpRatio;
    }
    // [R28-D1.2 / R29-D1-2] Ashencrown Phase 3 (redline_brinkmanship) multiplies shot & surcharge heat by 1.18x
    if (ashencrownForm === 3) {
      heatPerShot *= 1.18;
    }
    // [R30-2 / R31-2 / R33-1] Mirror src/sim/cardsExpansion.ts:242,2103-2142:
    // combine #21 gearshift-surge (0.65x surge / 1.0x fresh / 1.30x stale) and #22 redline-governor
    // (0.88x inside [0.70, 0.90)) with EXPANSION_HEAT_MULT_FLOOR = 0.65 before applying #43 surcharge.
    let expHeatMult = 1.0;
    let expHeatReduced = false;
    if (hasCard(appliedCardIds, 'chassis-gearshift-surge')) {
      const mult =
        typeof gearshiftHeatMult === 'number' && Number.isFinite(gearshiftHeatMult)
          ? gearshiftHeatMult
          : 1.3;
      expHeatMult *= mult;
      if (mult < 1.0) {
        expHeatReduced = true;
      }
    }
    if (
      hasCard(appliedCardIds, 'chassis-redline-governor') &&
      currentHeatRatio >= 0.7 &&
      currentHeatRatio < 0.9
    ) {
      expHeatMult *= 0.88;
      expHeatReduced = true;
    }
    if (expHeatReduced && expHeatMult < 0.65) {
      expHeatMult = 0.65;
    }
    heatPerShot *= expHeatMult;
    // [B2A-1 / R33-1 / R34-1A] #43 pain-shackle applies 1.12x shot heat AFTER the 0.65 reduction floor when links are active
    if (includePainShackleTax && hasCard(appliedCardIds, 'ballistics-pain-shackle')) {
      heatPerShot *= 1.12;
    }
    return heatPerShot;
  }

  function computeNextShotHeatRatio(
    turretId: string,
    tier: number,
    maxHeat: number,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    ashencrownForm = 0,
    currentHeatRatio = -1,
    gearshiftHeatMult?: number,
    includePainShackleTax = true,
    ventBarrierHp?: number | null,
  ): number {
    const safeMaxHeat = Number.isFinite(maxHeat) && maxHeat > 0 ? maxHeat : 100;
    const effHeat = computeEffectiveHeatPerShot(
      turretId,
      appliedCardIds,
      hp,
      maxHp,
      ashencrownForm,
      currentHeatRatio,
      gearshiftHeatMult,
      includePainShackleTax,
      ventBarrierHp,
    );
    const mult = TIER_HEAT_MULT[clampTier(tier)] ?? 1.0;
    return (effHeat * mult) / safeMaxHeat;
  }

  function computeSafeCeiling(
    turretId: string,
    currentTier: number,
    maxHeat: number,
    appliedCardIds: readonly string[],
    hp: number | null | undefined,
    maxHp: number | null | undefined,
    hasHeatFlareTelegraph: boolean,
    ashencrownForm = 0,
    flareMarginOverride?: number,
    currentHeatRatio = -1,
    gearshiftHeatMult?: number,
    ventBarrierHp?: number | null,
    kilnDraftWindActive = true,
  ): number {
    const safeMaxHeat = Number.isFinite(maxHeat) && maxHeat > 0 ? maxHeat : 100;
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const kilnHeatMargin =
      kilnDraftWindActive && hasCard(appliedCardIds, 'tide-kiln-draft-bellows')
        ? Math.min(0.08, (KILN_DRAFT_FORCED_HEAT_PER_SEC * 0.25) / safeMaxHeat)
        : 0;
    const overheatLimit = (hasRedlineGov ? 0.9 : 1.0) - kilnHeatMargin;
    const maxCeiling = hasRedlineGov ? 0.88 : 0.89;
    const nextShot = computeNextShotHeatRatio(
      turretId,
      currentTier,
      maxHeat,
      appliedCardIds,
      hp,
      maxHp,
      ashencrownForm,
      currentHeatRatio,
      gearshiftHeatMult,
      true,
      ventBarrierHp,
    );
    const flareMargin =
      typeof flareMarginOverride === 'number' && Number.isFinite(flareMarginOverride)
        ? flareMarginOverride
        : hasHeatFlareTelegraph
          ? ashencrownForm === 1
            ? 0.1
            : 0.18
          : 0;
    const govSafetyMargin = hasRedlineGov ? (currentHeatRatio >= 0.7 ? 0.008 : 0.012) : 0.015;
    const baseCeiling = Math.min(maxCeiling, overheatLimit - govSafetyMargin - nextShot);
    return clamp(baseCeiling - flareMargin, 0.25, maxCeiling);
  }

  function findVeilcasterTetherAnchors(
    engageable: readonly TelemetryAsherSnapshot[],
  ): readonly TelemetryAsherSnapshot[] {
    let veilcaster: TelemetryAsherSnapshot | null = null;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (
        a.isBoss &&
        (a.shieldTetherActive === true ||
          a.kind === 'tidebringer-veilcaster' ||
          (typeof a.name === 'string' && a.name.indexOf('灰幕') >= 0))
      ) {
        veilcaster = a;
        break;
      }
    }
    if (veilcaster === null || veilcaster.shieldTetherActive === false) {
      return [];
    }
    // Asher.formIndex is 1-based (1 | 2 | 3); only Phase 1 (formIndex === 1) or an explicit
    // shieldTetherActive === true signal has an active shield tether (Phase 2/3 summons also
    // carry summonerBossId === boss.id in tidebringer.ts without a shield tether).
    const tetherActive =
      veilcaster.shieldTetherActive === true || veilcaster.formIndex === 1;
    if (!tetherActive) {
      return [];
    }
    const explicitAnchors: TelemetryAsherSnapshot[] = [];
    const flankHusks: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (a.isBoss) continue;
      if (
        a.summonerBossId !== undefined &&
        a.summonerBossId !== null &&
        a.summonerBossId === veilcaster.id
      ) {
        explicitAnchors.push(a);
      } else if (
        a.kind === 'fissure-husk' &&
        Math.abs(a.simY - veilcaster.simY) <= 110 &&
        Math.abs(a.simX - veilcaster.simX) <= 170
      ) {
        // [R25-1.1] Spatial guard: only treat fissure-husks flanking Veilcaster as fallback tether
        // anchors when upstream telemetry omits summonerBossId, preventing distant top-of-road
        // regular husks from stealing fire off Veilcaster.
        flankHusks.push(a);
      }
    }
    if (explicitAnchors.length > 0) {
      return explicitAnchors;
    }
    return flankHusks;
  }

  // [R92-1 / R94-2] T20 Ashencrown P2/P3 escort-kill true-damage backlash (src/sim/tidebringer.ts:845-903):
  // P2 ash-warder rebounds 12% maxHp, P2 fissure-husk rebounds 5% maxHp, P3 summoned escorts rebound 7% maxHp.
  // Backlash drains shield first, then HP strictly down to minHpFloor ONLY (P2: Math.ceil(maxHp * 0.33) + 1;
  // P3: 1 HP) — it can NEVER push P2 across the P3 phase gate or finish P3 at 1 HP.
  // Only active when an engageable (non-entering, non-transitioning) P2/P3 Ashencrown has meaningful
  // realizable shield + HP drain above its floor and no urgent non-Boss defense-line threat demands interception.
  function findAshencrownBacklashEscortMap(
    engageable: readonly TelemetryAsherSnapshot[],
  ): ReadonlyMap<number, number> {
    let ashencrown: TelemetryAsherSnapshot | null = null;
    const scorchUrgentY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (!a.isBoss) {
        if (
          a.simY >= 640 ||
          (a.kind === 'flare-skitter' && a.simY >= 480) ||
          (isKilnRamEnraged(a) && a.simY >= 540) ||
          (isScorchWakeEliteAsher(a) && a.simY >= scorchUrgentY)
        ) {
          return EMPTY_NUMBER_MAP;
        }
      } else if (
        ashencrown === null &&
        isAshencrownSnapshot(a) &&
        a.shieldTetherActive !== true &&
        (a.formIndex === 2 || a.formIndex === 3)
      ) {
        ashencrown = a;
      }
    }
    if (ashencrown === null) {
      return EMPTY_NUMBER_MAP;
    }
    const safeMaxHp =
      Number.isFinite(ashencrown.maxHp) && ashencrown.maxHp > 0
        ? ashencrown.maxHp
        : Math.max(1, ashencrown.hp);
    const minHpFloor =
      ashencrown.formIndex === 2
        ? Math.max(1, Math.ceil(safeMaxHp * ASHENCROWN_P3_HP_THRESHOLD_RATIO) + 1)
        : 1;
    const availShield =
      Number.isFinite(ashencrown.shield) && ashencrown.shield > 0 ? ashencrown.shield : 0;
    const availHpAboveFloor = Math.max(0, ashencrown.hp - minHpFloor);
    const availBacklashDrain = availShield + availHpAboveFloor;
    if (availBacklashDrain <= 1e-6) {
      return EMPTY_NUMBER_MAP;
    }
    const map = new Map<number, number>();
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (
        !a.isBoss &&
        typeof a.summonerBossId === 'number' &&
        Number.isFinite(a.summonerBossId) &&
        a.summonerBossId === ashencrown.id
      ) {
        const rawRatio =
          ashencrown.formIndex === 2
            ? a.kind === 'fissure-husk'
              ? 0.05
              : 0.12
            : 0.07;
        const rawBudget = Math.round(safeMaxHp * rawRatio);
        const effectiveDrain = Math.min(rawBudget, availBacklashDrain);
        const effectiveRatio = effectiveDrain / safeMaxHp;
        if (effectiveRatio < ASHENCROWN_MIN_EFFECTIVE_BACKLASH_RATIO) {
          continue;
        }
        map.set(a.id, effectiveRatio);
      }
    }
    return map.size > 0 ? map : EMPTY_NUMBER_MAP;
  }

  function clampPointAlongRay(
    dx: number,
    dy: number,
    desiredDist: number,
    minY: number,
    maxY: number,
  ): { readonly x: number; readonly y: number } {
    let maxT = desiredDist;
    if (dx < -1e-6) {
      maxT = Math.min(maxT, (ROAD_LEFT - TURRET_X) / dx);
    } else if (dx > 1e-6) {
      maxT = Math.min(maxT, (ROAD_RIGHT - TURRET_X) / dx);
    }
    if (dy < -1e-6) {
      maxT = Math.min(maxT, (minY - TURRET_Y) / dy);
    } else if (dy > 1e-6) {
      maxT = Math.min(maxT, (maxY - TURRET_Y) / dy);
    }
    const t = Math.max(24, maxT);
    return {
      x: clamp(TURRET_X + dx * t, ROAD_LEFT, ROAD_RIGHT),
      y: clamp(TURRET_Y + dy * t, minY, maxY),
    };
  }

  function pickNearestTarget(pool: readonly TelemetryAsherSnapshot[]): TelemetryAsherSnapshot {
    let best = pool[0]!;
    let bestDistSq = (best.simX - TURRET_X) ** 2 + (best.simY - TURRET_Y) ** 2;
    for (let i = 1; i < pool.length; i += 1) {
      const cand = pool[i]!;
      const distSq = (cand.simX - TURRET_X) ** 2 + (cand.simY - TURRET_Y) ** 2;
      if (
        distSq < bestDistSq - 1e-9 ||
        (Math.abs(distSq - bestDistSq) <= 1e-9 &&
          (cand.simY > best.simY || (cand.simY === best.simY && cand.id < best.id)))
      ) {
        best = cand;
        bestDistSq = distSq;
      }
    }
    return best;
  }

  function clampAimResult(
    x: number,
    y: number,
    hasEngageable: boolean,
    holdFire: boolean,
  ): BotAimDecision {
    return {
      aimX: clamp(Number.isFinite(x) ? x : TURRET_X, ROAD_LEFT, ROAD_RIGHT),
      aimY: clamp(Number.isFinite(y) ? y : 360, TOP_ENGAGE_Y, MAX_AIM_Y),
      hasEngageable,
      holdFire,
    };
  }

  function countShatterBreachConeVictims(
    target: TelemetryAsherSnapshot,
    engageable: readonly TelemetryAsherSnapshot[],
    turretPos: { readonly x: number; readonly y: number },
  ): number {
    if (!Number.isFinite(target.simX) || !Number.isFinite(target.simY)) {
      return 0;
    }
    const awayDx = target.simX - turretPos.x;
    const awayDy = target.simY - turretPos.y;
    const awayLen = Math.hypot(awayDx, awayDy);
    const coneUx = awayLen > 1e-6 ? awayDx / awayLen : 0;
    const coneUy = awayLen > 1e-6 ? awayDy / awayLen : -1;
    let count = 0;
    for (let i = 0; i < engageable.length; i += 1) {
      const other = engageable[i]!;
      if (other === target || other.id === target.id) {
        continue;
      }
      if (!Number.isFinite(other.hp) || other.hp <= 0) {
        continue;
      }
      if (!Number.isFinite(other.simX) || !Number.isFinite(other.simY)) {
        continue;
      }
      const dx = other.simX - target.simX;
      const dy = other.simY - target.simY;
      const dist = Math.hypot(dx, dy);
      const otherRadius = Number.isFinite(other.radius) ? clamp(other.radius, 0, 200) : 0;
      if (dist > SHATTER_BREACH_CONE_LENGTH_PX + otherRadius + 1e-9) {
        continue;
      }
      if (
        dist > otherRadius + 1e-9 &&
        dx * coneUx + dy * coneUy < dist * SHATTER_BREACH_CONE_COS_HALF - 1e-9
      ) {
        continue;
      }
      count += 1;
    }
    return count;
  }

  function computeShatterBreachWeightScale(
    target: TelemetryAsherSnapshot,
    engageable: readonly TelemetryAsherSnapshot[],
  ): number {
    if (!Number.isFinite(target.shield) || !(target.shield > 0)) {
      return 0;
    }
    const victims = countShatterBreachConeVictims(target, engageable, TURRET_POS);
    if (victims <= 0) {
      return 0;
    }
    const victimFactor = Math.min(2.0, victims <= 3 ? victims * 0.45 : 1.35 + (victims - 3) * 0.25);
    const rawMaxShield = (target as TelemetryAsherSnapshot & { readonly maxShield?: unknown }).maxShield;
    let breakProgress = 0;
    if (typeof rawMaxShield === 'number' && Number.isFinite(rawMaxShield) && rawMaxShield > 0) {
      breakProgress = clamp(1 - target.shield / rawMaxShield, 0, 1);
    } else {
      const refScale =
        Number.isFinite(target.maxHp) && target.maxHp > 0
          ? Math.max(40, Math.min(240, target.maxHp * 0.85))
          : 80;
      breakProgress = clamp(1 - target.shield / refScale, 0, 1);
    }
    const nearBreakMult = 1 + breakProgress * 0.5;
    return victimFactor * nearBreakMult;
  }

  // [R102-1 / R102-1 R2] Bounded #10 ballistics-shrapnel-deathburst targeting helper across the 5 eligible turrets:
  // prefers wounded unshielded enemies (shield <= 0 && hp/maxHp <= healthyThreshold) avoiding the direct-hit
  // healthy penalty and carrying nearby neighbors within exact 2D dual-body-radius shrapnel reach
  // (corpseShrapnelRadius * 0.75 + target.radius + other.radius), weighted by target maxHp x neighbor count.
  // Memoized per decideAim frame via optional Map<number, number> cache with AABB reject & saturation>=4 early break.
  function computeCorpseShrapnelWeight(
    target: TelemetryAsherSnapshot,
    engageable: readonly TelemetryAsherSnapshot[],
    cache?: Map<number, number>,
  ): number {
    const canUseCache = cache !== undefined && Number.isFinite(target.id);
    if (canUseCache) {
      const cached = cache.get(target.id);
      if (cached !== undefined) {
        return cached;
      }
    }
    if (CORPSE_SHRAPNEL_WORLD_RADIUS_PX <= 0 || CORPSE_SHRAPNEL_MAX_HP_RATIO <= 0) {
      if (canUseCache) cache.set(target.id, 0);
      return 0;
    }
    if (
      !Number.isFinite(target.simX) ||
      !Number.isFinite(target.simY) ||
      !Number.isFinite(target.hp) ||
      !Number.isFinite(target.maxHp) ||
      target.hp <= 0 ||
      target.maxHp <= 0
    ) {
      if (canUseCache) cache.set(target.id, 0);
      return 0;
    }
    const shieldSafe = Number.isFinite(target.shield) ? target.shield : 0;
    if (shieldSafe > 1e-6) {
      if (canUseCache) cache.set(target.id, 0);
      return 0;
    }
    if (target.hp / target.maxHp > CORPSE_SHRAPNEL_HEALTHY_THRESHOLD + 1e-6) {
      if (canUseCache) cache.set(target.id, 0);
      return 0;
    }
    const targetRadius = Number.isFinite(target.radius) ? clamp(target.radius, 0, 200) : 16;
    const baseReach = CORPSE_SHRAPNEL_WORLD_RADIUS_PX + targetRadius;
    const targetX = target.simX;
    const targetY = target.simY;
    let neighborCount = 0;
    for (let i = 0; i < engageable.length; i += 1) {
      const other = engageable[i]!;
      if (
        other.id === target.id ||
        !Number.isFinite(other.hp) ||
        other.hp <= 0
      ) {
        continue;
      }
      const otherX = other.simX;
      if (!Number.isFinite(otherX)) {
        continue;
      }
      const otherRadius = Number.isFinite(other.radius) ? clamp(other.radius, 0, 200) : 16;
      const hitReach = baseReach + otherRadius;
      // sqrt(hitReach^2 + 1e-6) <= hitReach + 1e-3 for all hitReach >= 0 -> 100% bit-identical AABB reject
      const aabbReach = hitReach + 1e-3;
      const dx = otherX - targetX;
      if (dx < -aabbReach || dx > aabbReach) {
        continue;
      }
      const otherY = other.simY;
      if (!Number.isFinite(otherY)) {
        continue;
      }
      const dy = otherY - targetY;
      if (dy < -aabbReach || dy > aabbReach) {
        continue;
      }
      if (dx * dx + dy * dy <= hitReach * hitReach + 1e-6) {
        neighborCount += 1;
        // neighborFactor = Math.min(3.5, neighborCount) saturates at integer neighborCount === 4
        if (neighborCount >= 4) {
          break;
        }
      }
    }
    const taxRelief = clamp(1 - CORPSE_SHRAPNEL_HEALTHY_DAMAGE_MULT, 0, 0.5);
    const woundedDirectBonus = taxRelief * 0.6;
    if (neighborCount <= 0) {
      if (canUseCache) cache.set(target.id, woundedDirectBonus);
      return woundedDirectBonus;
    }
    const shrapnelBurstDmg = target.maxHp * CORPSE_SHRAPNEL_MAX_HP_RATIO;
    const maxHpScale = clamp(shrapnelBurstDmg / 16, 0.35, 2.0);
    const neighborFactor = Math.min(3.5, neighborCount);
    const weight = Math.min(2.0, woundedDirectBonus + 0.45 * maxHpScale * neighborFactor);
    if (canUseCache) cache.set(target.id, weight);
    return weight;
  }

  function resolveRailCorridorPlan(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    controller: BotControllerState | undefined,
  ): {
    readonly active: boolean;
    readonly committedSide: -1 | 0 | 1;
    readonly midX: number;
    readonly mutualIds: ReadonlySet<number>;
  } {
    if (!hasCard(appliedCardIds, 'tide-rail-corridor-protocol') || engageable.length < 2) {
      return {
        active: false,
        committedSide: 0,
        midX: RAIL_CORRIDOR_MID_X,
        mutualIds: EMPTY_NUMBER_SET,
      };
    }
    const midX = RAIL_CORRIDOR_MID_X;
    const yBand = RAIL_CORRIDOR_MUTUAL_Y_BAND_PX;
    const minXSep = Math.min(60, Math.max(10, Math.abs(RAIL_CORRIDOR_RIGHT_X - RAIL_CORRIDOR_LEFT_X) * 0.5));
    const leftAll: TelemetryAsherSnapshot[] = [];
    const rightAll: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (a.isBoss || !Number.isFinite(a.simX) || !Number.isFinite(a.simY)) {
        continue;
      }
      if (a.simX < midX) {
        leftAll.push(a);
      } else {
        rightAll.push(a);
      }
    }
    if (leftAll.length === 0 || rightAll.length === 0) {
      return {
        active: false,
        committedSide: 0,
        midX,
        mutualIds: EMPTY_NUMBER_SET,
      };
    }
    const leftMutual: TelemetryAsherSnapshot[] = [];
    const rightMutual: TelemetryAsherSnapshot[] = [];
    const mutualIds = new Set<number>();
    for (let i = 0; i < leftAll.length; i += 1) {
      const l = leftAll[i]!;
      for (let j = 0; j < rightAll.length; j += 1) {
        const r = rightAll[j]!;
        if (Math.abs(r.simX - l.simX) >= minXSep - 1e-9 && Math.abs(r.simY - l.simY) <= yBand + 1e-9) {
          leftMutual.push(l);
          mutualIds.add(l.id);
          break;
        }
      }
    }
    if (leftMutual.length === 0) {
      return {
        active: false,
        committedSide: 0,
        midX,
        mutualIds: EMPTY_NUMBER_SET,
      };
    }
    for (let j = 0; j < rightAll.length; j += 1) {
      const r = rightAll[j]!;
      for (let i = 0; i < leftAll.length; i += 1) {
        const l = leftAll[i]!;
        if (Math.abs(r.simX - l.simX) >= minXSep - 1e-9 && Math.abs(r.simY - l.simY) <= yBand + 1e-9) {
          rightMutual.push(r);
          mutualIds.add(r.id);
          break;
        }
      }
    }
    if (rightMutual.length === 0) {
      return {
        active: false,
        committedSide: 0,
        midX,
        mutualIds: EMPTY_NUMBER_SET,
      };
    }
    let frontMutualY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < leftMutual.length; i += 1) {
      if (leftMutual[i]!.simY > frontMutualY) {
        frontMutualY = leftMutual[i]!.simY;
      }
    }
    for (let i = 0; i < rightMutual.length; i += 1) {
      if (rightMutual[i]!.simY > frontMutualY) {
        frontMutualY = rightMutual[i]!.simY;
      }
    }
    const bandCutoffY = frontMutualY - yBand * 2;
    const frontLeft: TelemetryAsherSnapshot[] = [];
    const frontRight: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < leftMutual.length; i += 1) {
      if (leftMutual[i]!.simY >= bandCutoffY - 1e-9) {
        frontLeft.push(leftMutual[i]!);
      }
    }
    for (let i = 0; i < rightMutual.length; i += 1) {
      if (rightMutual[i]!.simY >= bandCutoffY - 1e-9) {
        frontRight.push(rightMutual[i]!);
      }
    }
    const prevSide =
      controller !== undefined &&
      (controller.railCorridorCommittedSide === -1 || controller.railCorridorCommittedSide === 1)
        ? controller.railCorridorCommittedSide
        : 0;
    const computeSideStats = (
      pool: readonly TelemetryAsherSnapshot[],
      isPrevSide: boolean,
    ): { readonly cost: number; readonly maxY: number; readonly minId: number } => {
      let totalEhp = 0;
      let minHpRatio = 1;
      let maxY = Number.NEGATIVE_INFINITY;
      let minId = Number.POSITIVE_INFINITY;
      for (let i = 0; i < pool.length; i += 1) {
        const a = pool[i]!;
        const safeHp = Number.isFinite(a.hp) && a.hp > 0 ? a.hp : 0;
        const safeMaxHp = Number.isFinite(a.maxHp) && a.maxHp > 0 ? a.maxHp : Math.max(1, safeHp);
        const safeShield = Number.isFinite(a.shield) && a.shield > 0 ? a.shield : 0;
        totalEhp += safeHp + safeShield;
        const hpRatio = clamp(safeHp / safeMaxHp, 0, 1);
        if (hpRatio < minHpRatio) {
          minHpRatio = hpRatio;
        }
        if (a.simY > maxY) {
          maxY = a.simY;
        }
        if (a.id < minId) {
          minId = a.id;
        }
      }
      const baseEhp = totalEhp > 0 ? totalEhp : pool.length;
      const countMult = 1 + 0.15 * Math.max(0, pool.length - 1);
      const woundMult = 0.75 + 0.25 * minHpRatio;
      const continuityMult = isPrevSide ? 0.78 : 1.0;
      return {
        cost: baseEhp * countMult * woundMult * continuityMult,
        maxY,
        minId,
      };
    };
    const leftStats = computeSideStats(frontLeft.length > 0 ? frontLeft : leftMutual, prevSide === -1);
    const rightStats = computeSideStats(frontRight.length > 0 ? frontRight : rightMutual, prevSide === 1);
    let committedSide: -1 | 1;
    if (leftStats.cost < rightStats.cost - 1e-9) {
      committedSide = -1;
    } else if (rightStats.cost < leftStats.cost - 1e-9) {
      committedSide = 1;
    } else if (leftStats.maxY > rightStats.maxY + 1e-9) {
      committedSide = -1;
    } else if (rightStats.maxY > leftStats.maxY + 1e-9) {
      committedSide = 1;
    } else {
      committedSide = leftStats.minId <= rightStats.minId ? -1 : 1;
    }
    return {
      active: true,
      committedSide,
      midX,
      mutualIds,
    };
  }

  function isCommittedMutualTarget(
    target: TelemetryAsherSnapshot,
    railPlan: {
      readonly active: boolean;
      readonly committedSide: -1 | 0 | 1;
      readonly midX: number;
      readonly mutualIds: ReadonlySet<number>;
    },
  ): boolean {
    if (!railPlan.active || railPlan.committedSide === 0 || target.isBoss) {
      return false;
    }
    if (!railPlan.mutualIds.has(target.id) || !Number.isFinite(target.simX)) {
      return false;
    }
    return (target.simX < railPlan.midX ? -1 : 1) === railPlan.committedSide;
  }

  function decideMawboreAim(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    idleTicksSinceShot?: number,
    inRedline = false,
    railPlan: {
      readonly active: boolean;
      readonly committedSide: -1 | 0 | 1;
      readonly midX: number;
      readonly mutualIds: ReadonlySet<number>;
    } = { active: false, committedSide: 0, midX: RAIL_CORRIDOR_MID_X, mutualIds: EMPTY_NUMBER_SET },
    coldBoreShieldBonusRatio = 0,
    ashencrownBacklashMap: ReadonlyMap<number, number> = EMPTY_NUMBER_MAP,
    shrapnelWeightCache?: Map<number, number>,
    alternatingEvenUnshieldedBonus = 0,
    inColdBoreWindow = false,
  ): BotAimDecision {
    const hasTrenchBaffle = hasCard(appliedCardIds, 'survival-trench-baffle');
    const hasChokeBore = hasCard(appliedCardIds, 'chassis-choke-bore-sabot');
    const hasSlagContagion = hasCard(appliedCardIds, 'ballistics-slag-contagion');
    const hasShredResonance = hasCard(appliedCardIds, 'ballistics-shred-resonance');
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasStormPylonSurge = hasCard(appliedCardIds, 'tide-storm-pylon-surge');
    const hasVolatileAshfall = hasCard(appliedCardIds, 'tide-volatile-ashfall');
    const hasShatterBreachCharge = hasCard(appliedCardIds, 'ballistics-shatter-breach-charge');
    const hasShrapnelDeathburst = hasCard(appliedCardIds, 'ballistics-shrapnel-deathburst');
    const needWeldKeepAlive =
      hasCard(appliedCardIds, 'survival-weld-drone-bay') &&
      typeof idleTicksSinceShot === 'number' &&
      Number.isFinite(idleTicksSinceShot) &&
      idleTicksSinceShot >= 150;
    const meleeUrgentYThreshold = hasTrenchBaffle ? 680 : 640;
    const inRange: TelemetryAsherSnapshot[] = [];
    let closest = engageable[0]!;
    let closestDist = Math.hypot(closest.simX - TURRET_X, closest.simY - TURRET_Y);
    let maxSimY = closest.simY;

    let hasPriorityRangedOrBoss = false;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const d = Math.hypot(a.simX - TURRET_X, a.simY - TURRET_Y);
      if (d <= 740) {
        inRange.push(a);
        if (
          a.kind === 'ember-spitter' ||
          a.kind === 'scorch-hexer' ||
          a.kind === 'ash-warder' ||
          a.kind === 'flare-skitter' ||
          ashencrownBacklashMap.has(a.id) ||
          a.isBoss
        ) {
          hasPriorityRangedOrBoss = true;
        }
      }
      if (d < closestDist - 1e-9 || (Math.abs(d - closestDist) <= 1e-9 && a.id < closest.id)) {
        closest = a;
        closestDist = d;
      }
      if (a.simY > maxSimY) {
        maxSimY = a.simY;
      }
    }

    if (inRange.length === 0) {
      return clampAimResult(closest.simX, closest.simY, true, !needWeldKeepAlive);
    }

    // [R51-1 / R51-5] #32 choke-bore extends full-damage optimal range to CHOKE_BORE_OPT_RANGE_PX (345px) with ~3 deg spread
    // (no premature mid-range holdFire); #59 weld-drone-bay fires keep-alive shot once idle >= 150t.
    if (
      !hasChokeBore &&
      !needWeldKeepAlive &&
      closestDist > 460 &&
      !hasPriorityRangedOrBoss &&
      closest.kind !== 'ember-spitter' &&
      !closest.isBoss &&
      maxSimY < 420
    ) {
      return clampAimResult(closest.simX, closest.simY, true, true);
    }

    let best = inRange[0]!;
    let bestScore = Number.NEGATIVE_INFINITY;
    // [R102-2 / #658 Core Slice AC R3] Mirror live mawbore optimalRangeMax (220px base; 345px w/ #32),
    // kneeDist = optimalMax * 0.97 (213.4px base; 334.65px w/ #32), 2.875x close scatter compensation
    // with inverse-cubic taper clamp(2.875 * (kneeDist / dist)^3, 1, 2.875) down to 1.0x by ~304px,
    // and conservative #56 relay distance max(distToPylon, distToTarget).
    const hasArcConductor = hasCard(appliedCardIds, 'ballistics-arc-conductor');
    const hasArcPylonBeacon = hasCard(appliedCardIds, 'ballistics-arc-pylon-beacon');
    const mawboreOptMaxPx = hasChokeBore
      ? Math.max(MAWBORE_OPT_RANGE_MAX_PX, CHOKE_BORE_OPT_RANGE_PX)
      : MAWBORE_OPT_RANGE_MAX_PX;
    const mawboreScatterKneePx = mawboreOptMaxPx * 0.97;
    const computeMawboreScatterTaperMult = (d: number): number => {
      if (!Number.isFinite(d) || d <= mawboreScatterKneePx) {
        return 2.875;
      }
      const inv = mawboreScatterKneePx / d;
      return clamp(2.875 * inv * inv * inv, 1, 2.875);
    };
    const computeMawboreRangeFalloffMult = (d: number): number => {
      if (!Number.isFinite(d) || d <= mawboreOptMaxPx) {
        return 1;
      }
      const span = 760 - mawboreOptMaxPx;
      const t = span > 0 ? clamp((d - mawboreOptMaxPx) / span, 0, 1) : 1;
      return clamp(1 - t * (1 - 0.36), 0.36, 1);
    };
    const scoreMawboreTarget = (a: TelemetryAsherSnapshot, dist: number): number => {
      let score = (860 - dist) * 0.4;
      // [R41-A2 / R48-A1 / R50-3 / R50-5 / R54-2] Intercept #10 flare-skitter (+10 heat suicide, 35U R2
      // red-zone 0.60 KB floor & fuse sprint at y>=600) early at simY >= 480 (+160px lead),
      // pre-zone scorch-wake elites at simY >= minY - 120 (440, before +8 near-death zone) escalating at
      // simY >= minY - 20 (540), and E1 fission elites early across effective range.
      const isPreZoneScorchWake =
        isScorchWakeEliteAsher(a) && a.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 120;
      const isNearScorchWake =
        isScorchWakeEliteAsher(a) && a.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
      const urgentY =
        a.kind === 'flare-skitter'
          ? a.simY + 160
          : isNearScorchWake
            ? a.simY + 100
            : a.simY;
      const isSpecialUrgent =
        a.kind === 'flare-skitter' || isNearScorchWake || isKilnRamEnraged(a);
      const urgentThreshold = isSpecialUrgent ? 640 : meleeUrgentYThreshold;
      if (urgentY >= urgentThreshold) {
        score += 1000 + (urgentY - urgentThreshold) * 3;
      }
      const scatterTaperMult = computeMawboreScatterTaperMult(dist);
      const scatterTaperNorm = (scatterTaperMult - 1) / 1.875;
      const rangeFalloffMult = computeMawboreRangeFalloffMult(dist);
      if (dist <= mawboreOptMaxPx) {
        score += 360 + (mawboreOptMaxPx - dist) * 0.6;
      } else if (scatterTaperNorm > 0) {
        score += 260 * scatterTaperNorm * rangeFalloffMult;
      }
      if (a.kind === 'ember-spitter') {
        score += hasTrenchBaffle ? 340 : 120;
      } else if (a.isBoss) {
        score += 120;
      } else if (a.kind === 'scorch-hexer') {
        score += hasTrenchBaffle ? 380 : hasRedlineGov ? 280 : 160;
      } else if (a.kind === 'flare-skitter') {
        score += 180;
      } else if (a.kind === 'ash-warder') {
        score += 150;
      } else if (a.kind === 'cinder-brood') {
        score += 90;
      } else if (isExposedSlagAegis(a)) {
        score += 140;
      } else if (isKilnRamEnraged(a)) {
        score += 160;
      }
      if (isNearScorchWake) {
        score += 170;
      } else if (isPreZoneScorchWake) {
        score += 130;
      }
      if (isFissionEliteAsher(a)) {
        score += 110;
      } else if (isSurgeShieldedEliteAsher(a)) {
        score += 35;
      }
      if (hasSlagContagion && hasObservedNegativeStatus(a)) {
        score += 120;
      }
      if (hasShredResonance && isShredResonanceTarget(a)) {
        score += 80 + 110 * scatterTaperNorm * rangeFalloffMult;
      }
      if (hasArcConductor || hasArcPylonBeacon) {
        score += 140 * scatterTaperNorm * rangeFalloffMult;
      }
      if (hasStormPylonSurge && isStormPylonTriggerTarget(a)) {
        score += 140;
      }
      if (hasVolatileAshfall && isSafeVolatileAshfallTarget(a)) {
        score += a.simY >= 520 ? 420 : 200;
      }
      if (hasShatterBreachCharge && a.shield > 0) {
        score += 110 * computeShatterBreachWeightScale(a, engageable);
      }
      if (hasShrapnelDeathburst) {
        score += 55 * computeCorpseShrapnelWeight(a, engageable, shrapnelWeightCache);
      }
      if (coldBoreShieldBonusRatio > 0 && a.shield > 0) {
        score += 260 * coldBoreShieldBonusRatio;
      } else if (alternatingEvenUnshieldedBonus > 0 && a.shield <= 0) {
        score += 180 * alternatingEvenUnshieldedBonus;
      }
      if (isCommittedMutualTarget(a, railPlan)) {
        score += Math.max(115, RAIL_CORRIDOR_MUTUAL_Y_BAND_PX * 1.6);
      }
      const ashenBacklashRatio = ashencrownBacklashMap.get(a.id) ?? 0;
      if (ashenBacklashRatio > 0) {
        score += 650 + ashenBacklashRatio * 2000;
      }
      if (
        hasTrenchBaffle &&
        !a.isBoss &&
        ashenBacklashRatio <= 0 &&
        a.kind !== 'ember-spitter' &&
        a.kind !== 'scorch-hexer' &&
        !isSpecialUrgent &&
        a.simY < 680
      ) {
        score *= 0.78;
      }
      return score;
    };

    // [R64-3 / R118-1] With #32 chassis-choke-bore-sabot (15% narrow beam + +2 pierce), score a pierce-capped
    // linear ray corridor within 740px with blocksLinePierce (shielded slag-aegis) truncation so targets
    // behind a tower shield never inflate score, while preserving CHOKE_BORE_OPT_RANGE_PX priority weights.
    // Under #07 cold-bore (#826 Commit 7L), only the center pellet (1/5 of volley) gains +coldPierceBonus.
    const baseMaxHitsPerRay = computePiercingRayCap('mawbore', appliedCardIds, inRedline, undefined, false);
    const centerMaxHitsPerRay = computePiercingRayCap(
      'mawbore',
      appliedCardIds,
      inRedline,
      undefined,
      inColdBoreWindow,
    );
    if (hasChokeBore) {
      for (let i = 0; i < inRange.length; i += 1) {
        const a = inRange[i]!;
        const rx = a.simX - TURRET_X;
        const ry = a.simY - TURRET_Y;
        const len = Math.hypot(rx, ry);
        if (len <= 1e-6) {
          continue;
        }
        const dx = rx / len;
        const dy = ry / len;
        const aligned: Array<{ readonly asher: TelemetryAsherSnapshot; readonly along: number }> = [];
        for (let j = 0; j < inRange.length; j += 1) {
          const b = inRange[j]!;
          const vx = b.simX - TURRET_X;
          const vy = b.simY - TURRET_Y;
          const along = vx * dx + vy * dy;
          if (along <= 0 || along > 740) {
            continue;
          }
          const perp = Math.abs(vx * dy - vy * dx);
          const hitCorridor = (Number.isFinite(b.radius) ? b.radius : 16) + 12;
          if (perp <= hitCorridor) {
            aligned.push({ asher: b, along });
          }
        }
        aligned.sort((x, y) => x.along - y.along);
        let score = 0;
        const maxHits = Math.min(centerMaxHitsPerRay, aligned.length);
        for (let k = 0; k < maxHits; k += 1) {
          const b = aligned[k]!.asher;
          const bDist = Math.hypot(b.simX - TURRET_X, b.simY - TURRET_Y);
          const rampMult = 1 + 0.15 * Math.min(2, k);
          const pelletShare = k < baseMaxHitsPerRay ? 1 : 0.2;
          score += scoreMawboreTarget(b, bDist) * rampMult * pelletShare;
          if (blocksLinePierce(b)) {
            break;
          }
        }
        if (
          score > bestScore + 1e-9 ||
          (Math.abs(score - bestScore) <= 1e-9 &&
            (a.simY > best.simY || (a.simY === best.simY && a.id < best.id)))
        ) {
          best = a;
          bestScore = score;
        }
      }
      return clampAimResult(best.simX, best.simY, true, false);
    }

    const spreadConeRad = (14 * Math.PI) / 180;
    const secondaryConeMaxDist = 420;
    const hasColdCenterExtraPierce = centerMaxHitsPerRay > baseMaxHitsPerRay;
    for (let i = 0; i < inRange.length; i += 1) {
      const a = inRange[i]!;
      const dist = Math.hypot(a.simX - TURRET_X, a.simY - TURRET_Y);
      const baseAngle = Math.atan2(a.simY - TURRET_Y, a.simX - TURRET_X);
      let score = scoreMawboreTarget(a, dist);
      for (let j = 0; j < inRange.length; j += 1) {
        if (i === j) continue;
        const other = inRange[j]!;
        const otherDist = Math.hypot(other.simX - TURRET_X, other.simY - TURRET_Y);
        if (otherDist > secondaryConeMaxDist) continue;
        const rawAngleDiff = Math.abs(
          Math.atan2(other.simY - TURRET_Y, other.simX - TURRET_X) - baseAngle,
        );
        const angleDiff = rawAngleDiff > Math.PI ? Math.PI * 2 - rawAngleDiff : rawAngleDiff;
        if (angleDiff <= spreadConeRad) {
          const otherTaperNorm = (computeMawboreScatterTaperMult(otherDist) - 1) / 1.875;
          score += 35 + 40 * otherTaperNorm * computeMawboreRangeFalloffMult(otherDist);
        }
      }
      if (hasColdCenterExtraPierce && dist > 1e-6) {
        const dx = (a.simX - TURRET_X) / dist;
        const dy = (a.simY - TURRET_Y) / dist;
        const centerAligned: Array<{ readonly asher: TelemetryAsherSnapshot; readonly along: number }> = [];
        for (let j = 0; j < inRange.length; j += 1) {
          const b = inRange[j]!;
          const vx = b.simX - TURRET_X;
          const vy = b.simY - TURRET_Y;
          const along = vx * dx + vy * dy;
          if (along <= 0 || along > 740) {
            continue;
          }
          const perp = Math.abs(vx * dy - vy * dx);
          const hitCorridor = (Number.isFinite(b.radius) ? b.radius : 16) + 12;
          if (perp <= hitCorridor) {
            centerAligned.push({ asher: b, along });
          }
        }
        centerAligned.sort((x, y) => x.along - y.along);
        const maxCenterHits = Math.min(centerMaxHitsPerRay, centerAligned.length);
        for (let k = 0; k < maxCenterHits; k += 1) {
          const b = centerAligned[k]!.asher;
          if (k >= baseMaxHitsPerRay) {
            const bDist = Math.hypot(b.simX - TURRET_X, b.simY - TURRET_Y);
            score += 0.2 * scoreMawboreTarget(b, bDist);
          }
          if (blocksLinePierce(b)) {
            break;
          }
        }
      }
      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 &&
          (a.simY > best.simY || (a.simY === best.simY && a.id < best.id)))
      ) {
        best = a;
        bestScore = score;
      }
    }

    return clampAimResult(best.simX, best.simY, true, false);
  }

  function resolveCinderlobFuseSec(appliedCardIds: readonly string[]): number {
    return hasCard(appliedCardIds, 'ballistics-slag-mine-stake')
      ? 0.5 + SLAG_MINE_MORTAR_FUSE_ADD_SEC
      : 0.5;
  }

  // [R33-3 / R39-4 / R82-1 / R108-1] Effective delayed_mortar blast radius with positive finite SSOT guards
  // (live SSOT cinderlob blastRadius=67, #37 scorch-fuel-air 0.95x shrink, optional #22 redline 1.15x).
  function resolveCinderlobBlastRadius(
    appliedCardIds: readonly string[],
    inRedline = false,
  ): number {
    const baseRadius =
      Number.isFinite(CINDERLOB_BLAST_RADIUS) && CINDERLOB_BLAST_RADIUS > 0
        ? CINDERLOB_BLAST_RADIUS
        : 67;
    let mult = 1;
    if (hasCard(appliedCardIds, 'ballistics-scorch-fuel-air')) {
      const fuelAirMult =
        Number.isFinite(FUEL_AIR_BLAST_MULT) && FUEL_AIR_BLAST_MULT > 0
          ? FUEL_AIR_BLAST_MULT
          : 0.95;
      mult *= fuelAirMult;
    }
    if (inRedline && hasCard(appliedCardIds, 'chassis-redline-governor')) {
      mult *= 1.15;
    }
    const radius = baseRadius * mult;
    return Number.isFinite(radius) && radius > 0 ? radius : 67;
  }

  // [R99-3 R2] Safe upper bound on single-shot projectile flight ticks (accounting for #39's 0.92x speed
  // multiplier across src/data/turrets.ts range/speed/hover SSOT) before a fired shot can no longer hit
  // and plant a fresh #36 ember charge.
  function resolveEmberMaxFlightTicks(
    turretId: string,
    appliedCardIds: readonly string[],
  ): number {
    switch (turretId) {
      case 'tidereel':
        // Outbound (900px) + 0.45s (27t) hover + return (900px) at #39 0.92x speed = 51+27+51 = 129t (+3t margin)
        return 132;
      case 'ashrain':
        // 860px / (1050 * 0.92) * 60 = 53.4t (+margin)
        return 56;
      case 'mawbore':
        // 760px / (980 * 0.92) * 60 = 50.6t (+margin)
        return 52;
      case 'ridgebreaker':
        // 980px / (1350 * 0.92) * 60 = 47.3t (+margin)
        return 50;
      case 'ashlance':
        // 980px / (1600 * 0.92) * 60 = 40.0t (+margin)
        return 42;
      case 'cinderlob':
        return Math.ceil(resolveCinderlobFuseSec(appliedCardIds) * 60);
      default:
        return 56;
    }
  }

  function decideCinderlobAim(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    ashencrownForm = 0,
    railPlan: {
      readonly active: boolean;
      readonly committedSide: -1 | 0 | 1;
      readonly midX: number;
      readonly mutualIds: ReadonlySet<number>;
    } = { active: false, committedSide: 0, midX: RAIL_CORRIDOR_MID_X, mutualIds: EMPTY_NUMBER_SET },
    coldBoreShieldBonusRatio = 0,
    ashencrownBacklashMap: ReadonlyMap<number, number> = EMPTY_NUMBER_MAP,
    alternatingEvenUnshieldedBonus = 0,
    inRedline = false,
  ): BotAimDecision {
    // [R33-3 / R39-4 / R82-1 / R108-1 R2] Align mortar blast radius with live SSOT (#37 0.95x shrink & #22 redline 1.15x expansion)
    const BLAST_RADIUS = resolveCinderlobBlastRadius(appliedCardIds, inRedline);
    const FUSE_SEC = resolveCinderlobFuseSec(appliedCardIds);
    const activeAshencrownForm =
      ashencrownForm > 0 ? ashencrownForm : detectActiveAshencrownForm(engageable);
    const predX: number[] = [];
    const predY: number[] = [];
    const weights: number[] = [];
    const isUrgentSkitterFlags: boolean[] = [];

    const hasTrenchBaffle = hasCard(appliedCardIds, 'survival-trench-baffle');
    const hasSlagContagion = hasCard(appliedCardIds, 'ballistics-slag-contagion');
    const hasShredResonance = hasCard(appliedCardIds, 'ballistics-shred-resonance');
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasStormPylonSurge = hasCard(appliedCardIds, 'tide-storm-pylon-surge');
    const hasVolatileAshfall = hasCard(appliedCardIds, 'tide-volatile-ashfall');
    const hasShatterBreachCharge = hasCard(appliedCardIds, 'ballistics-shatter-breach-charge');
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const px = clamp(a.simX, ROAD_LEFT, ROAD_RIGHT);
      const py = clamp(
        predictAsherWorldY(a, FUSE_SEC, appliedCardIds, activeAshencrownForm, 'cinderlob'),
        TOP_ENGAGE_Y,
        815,
      );
      predX.push(px);
      predY.push(py);

      // [R41-A2 / R48-A1 / R49-3 / R50-3 / R50-5 / R54-2] Intercept #10 flare-skitter early at simY >= 480
      // (before 35U R2 y=600 0.60 KB floor & fuse sprint lock-in), scorch-wake elites (pre-zone >= 440,
      // escalated >= 540), and E1 fission elites while yielding to Boss interrupt / wall breach / closer skitter.
      const isUrgentSkitter = a.kind === 'flare-skitter' && a.simY >= 480;
      const isPreZoneScorchWake =
        isScorchWakeEliteAsher(a) && a.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 120;
      const isNearScorchWake =
        isScorchWakeEliteAsher(a) && a.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
      const isUrgentBreach =
        !a.isBoss && (hasTrenchBaffle ? a.simY >= 680 || py >= 690 : a.simY >= 640);
      isUrgentSkitterFlags.push(isUrgentSkitter);
      let w = 1.0;
      if (isUrgentSkitter) {
        w += (a.simY >= 640 ? 9.5 : 8.5) + Math.max(0, py + 160 - 620) / 100;
      } else if (isNearScorchWake) {
        w +=
          (isUrgentBreach ? 8.5 : a.simY >= 620 || py >= 660 ? 2.5 : 1.8) +
          Math.max(0, py + 80 - 620) / 100;
      } else if (isUrgentBreach) {
        w += 8.5 + Math.max(0, py - 620) / 100;
      } else if (hasTrenchBaffle ? a.simY >= 680 || py >= 690 : a.simY >= 620 || py >= 660) {
        w += 2.5 + Math.max(0, py - 620) / 100;
      }
      if (a.kind === 'ember-spitter') {
        w += hasTrenchBaffle ? 2.8 : 1.2;
      } else if (a.kind === 'scorch-hexer') {
        w += hasTrenchBaffle ? 3.3 : hasRedlineGov ? 2.8 : 1.5;
      } else if (a.kind === 'ash-warder') {
        w += 1.4;
      } else if (a.kind === 'flare-skitter') {
        w += 1.3;
      } else if (a.kind === 'cinder-brood') {
        w += 1.1;
      } else if (a.kind === 'fissure-husk') {
        w += 1.0;
      } else if (a.kind === 'kiln-ram') {
        w += isKilnRamEnraged(a) ? 1.5 : 0.7;
      } else if (a.kind === 'slag-aegis') {
        w += isExposedSlagAegis(a) ? 1.1 : 0.6;
      } else if (a.kind === 'cinder-dart') {
        w += 0.35;
      }
      if (isNearScorchWake) {
        w += 1.1;
      } else if (isPreZoneScorchWake) {
        w += 1.0;
      }
      if (isFissionEliteAsher(a)) {
        w += 1.0;
      } else if (isSurgeShieldedEliteAsher(a)) {
        w += 0.35;
      }
      if (hasSlagContagion && hasObservedNegativeStatus(a)) {
        w += 1.2;
      }
      if (hasShredResonance && isShredResonanceTarget(a)) {
        w += 1.2;
      }
      if (hasStormPylonSurge && isStormPylonTriggerTarget(a)) {
        w += 1.4;
      }
      if (
        hasVolatileAshfall &&
        isSafeVolatileAshfallTarget(a) &&
        py < VOLATILE_ASHFALL_SAFE_MAX_Y - 4
      ) {
        w += a.simY >= 500 ? 3.5 : 1.8;
      }
      if (hasShatterBreachCharge && a.shield > 0) {
        w += 1.0 * computeShatterBreachWeightScale(a, engageable);
      }
      if (coldBoreShieldBonusRatio > 0 && a.shield > 0) {
        w += 2.4 * coldBoreShieldBonusRatio;
      } else if (alternatingEvenUnshieldedBonus > 0 && a.shield <= 0) {
        w += 1.6 * alternatingEvenUnshieldedBonus;
      }
      if (isCommittedMutualTarget(a, railPlan)) {
        w += 1.15;
      }
      const ashenBacklashRatio = ashencrownBacklashMap.get(a.id) ?? 0;
      if (ashenBacklashRatio > 0) {
        w += 1.2 + ashenBacklashRatio * 3.5;
      }
      if (a.isBoss) {
        w += 1.5;
      }
      if (
        hasTrenchBaffle &&
        !a.isBoss &&
        ashenBacklashRatio <= 0 &&
        a.kind !== 'ember-spitter' &&
        a.kind !== 'scorch-hexer' &&
        !isUrgentSkitter &&
        !isNearScorchWake &&
        !isKilnRamEnraged(a) &&
        a.simY < 680 &&
        py < 690
      ) {
        w *= 0.75;
      }
      weights.push(w);
    }

    const candX: number[] = [];
    const candY: number[] = [];
    for (let i = 0; i < engageable.length; i += 1) {
      candX.push(predX[i]!);
      candY.push(predY[i]!);
    }
    // [C1-6] Keep pairwise midpoint cluster search active even in T4-T20 crowds (>24 ashers)
    // by selecting the top-16 highest-priority/closest candidates for O(16^2) midpoint checks.
    const pairIndices: number[] = [];
    if (engageable.length <= 20) {
      for (let i = 0; i < engageable.length; i += 1) {
        pairIndices.push(i);
      }
    } else {
      const ranked = engageable.map((_, idx) => idx);
      ranked.sort((ia, ib) => {
        const scoreDiff = weights[ib]! + predY[ib]! * 0.002 - (weights[ia]! + predY[ia]! * 0.002);
        if (Math.abs(scoreDiff) > 1e-9) return scoreDiff;
        return predY[ib]! - predY[ia]!;
      });
      const limit = Math.min(16, ranked.length);
      for (let k = 0; k < limit; k += 1) {
        pairIndices.push(ranked[k]!);
      }
    }
    for (let a = 0; a < pairIndices.length; a += 1) {
      const i = pairIndices[a]!;
      for (let b = a + 1; b < pairIndices.length; b += 1) {
        const j = pairIndices[b]!;
        const dx = predX[i]! - predX[j]!;
        const dy = predY[i]! - predY[j]!;
        if (dx * dx + dy * dy <= (BLAST_RADIUS * 2) ** 2) {
          candX.push((predX[i]! + predX[j]!) * 0.5);
          candY.push((predY[i]! + predY[j]!) * 0.5);
        }
      }
    }

    let bestX = candX[0]!;
    let bestY = candY[0]!;
    let bestScore = Number.NEGATIVE_INFINITY;
    const blastSq = BLAST_RADIUS * BLAST_RADIUS;
    const urgentDirectSq = (BLAST_RADIUS * 0.45) ** 2;

    for (let c = 0; c < candX.length; c += 1) {
      const cx = candX[c]!;
      const cy = candY[c]!;
      let score = 0;
      for (let i = 0; i < engageable.length; i += 1) {
        const dx = predX[i]! - cx;
        const dy = predY[i]! - cy;
        const distSq = dx * dx + dy * dy;
        if (distSq <= blastSq + 1e-9) {
          if (isUrgentSkitterFlags[i] && distSq > urgentDirectSq + 1e-9) {
            score += 2.3;
          } else {
            score += weights[i]!;
          }
        }
      }
      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 && cy > bestY + 1e-9)
      ) {
        bestScore = score;
        bestX = cx;
        bestY = cy;
      }
    }

    return clampAimResult(bestX, bestY, true, false);
  }

  function decideTidereelAim(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    inRedline = false,
    railPlan: {
      readonly active: boolean;
      readonly committedSide: -1 | 0 | 1;
      readonly midX: number;
      readonly mutualIds: ReadonlySet<number>;
    } = { active: false, committedSide: 0, midX: RAIL_CORRIDOR_MID_X, mutualIds: EMPTY_NUMBER_SET },
    coldBoreShieldBonusRatio = 0,
    ashencrownBacklashMap: ReadonlyMap<number, number> = EMPTY_NUMBER_MAP,
    shrapnelWeightCache?: Map<number, number>,
    alternatingEvenUnshieldedBonus = 0,
    inColdBoreWindow = false,
  ): BotAimDecision {
    const CORRIDOR_HALF_WIDTH = 28;
    const MAX_APEX_DIST = 880;
    // [R49-3 / R79-1 / R80-1 / R118-1] Dynamic effective outbound pierce cap delegated to
    // computePiercingRayCap('tidereel', appliedCardIds, inRedline, undefined, inColdBoreWindow)
    // (#07 coldPierceBonus applies to outbound blade only, strictly before #33 cap).
    const hasTerminalExecution = hasCard(appliedCardIds, 'ballistics-terminal-execution');
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasTrenchBaffle = hasCard(appliedCardIds, 'survival-trench-baffle');
    const hasSlagContagion = hasCard(appliedCardIds, 'ballistics-slag-contagion');
    const hasShredResonance = hasCard(appliedCardIds, 'ballistics-shred-resonance');
    const hasStormPylonSurge = hasCard(appliedCardIds, 'tide-storm-pylon-surge');
    const hasVolatileAshfall = hasCard(appliedCardIds, 'tide-volatile-ashfall');
    const hasShatterBreachCharge = hasCard(appliedCardIds, 'ballistics-shatter-breach-charge');
    const hasShrapnelDeathburst = hasCard(appliedCardIds, 'ballistics-shrapnel-deathburst');
    const maxHitsPerRay = computePiercingRayCap(
      'tidereel',
      appliedCardIds,
      inRedline,
      undefined,
      inColdBoreWindow,
    );
    let bestScore = Number.NEGATIVE_INFINITY;
    let bestDx = 0;
    let bestDy = -1;
    let bestMaxAlong = 300;
    let bestAnchor = engageable[0]!;

    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const rx = a.simX - TURRET_X;
      const ry = a.simY - TURRET_Y;
      const len = Math.hypot(rx, ry);
      if (!(len > 1e-6)) {
        continue;
      }
      const dx = rx / len;
      const dy = ry / len;

      const aligned: Array<{ readonly asher: TelemetryAsherSnapshot; readonly along: number }> = [];
      for (let j = 0; j < engageable.length; j += 1) {
        const b = engageable[j]!;
        const vx = b.simX - TURRET_X;
        const vy = b.simY - TURRET_Y;
        const along = vx * dx + vy * dy;
        if (along <= 0 || along > MAX_APEX_DIST) {
          continue;
        }
        const perp = Math.abs(vx * dy - vy * dx);
        if (perp <= CORRIDOR_HALF_WIDTH) {
          aligned.push({ asher: b, along });
        }
      }
      aligned.sort((x, y) => x.along - y.along);

      let score = 0;
      let maxAlong = 0;
      const maxHits = Math.min(maxHitsPerRay, aligned.length);
      for (let k = 0; k < maxHits; k += 1) {
        const item = aligned[k]!;
        const b = item.asher;
        let w = 1.0;
        // [R41-A2 / R42-2 / R48-A1 / R49-3 / R50-3 / R50-5 / R54-2] Give flank #10 flare-skitter at simY >= 480 (+160px lead
        // before 35U R2 y=600 0.60 KB floor & fuse sprint), enraged #12 kiln-ram at simY >= 560 (+80px lead),
        // scorch-wake elites pre-zone >= 440 / urgent >= 540 (+100px/+105px lead), and E1 fission elites early intercept weights.
        const isPreZoneScorchWake =
          isScorchWakeEliteAsher(b) && b.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 120;
        const isNearScorchWake =
          isScorchWakeEliteAsher(b) && b.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
        const isSpecialUrgent =
          b.kind === 'flare-skitter' || isKilnRamEnraged(b) || isNearScorchWake;
        const baseUrgentY =
          b.kind === 'flare-skitter'
            ? b.simY + 160
            : isKilnRamEnraged(b)
              ? b.simY + 80
              : b.simY;
        const urgentY = isNearScorchWake
          ? Math.max(baseUrgentY, b.simY + (isKilnRamEnraged(b) ? 105 : 100))
          : baseUrgentY;
        const urgentThreshold = hasTrenchBaffle && !isSpecialUrgent ? 680 : 640;
        if (urgentY >= urgentThreshold) {
          w += 4.0 + (urgentY - urgentThreshold) / 50;
        }
        if (b.kind === 'ember-spitter') {
          w += hasTrenchBaffle ? 3.4 : 1.4;
        } else if (b.kind === 'scorch-hexer') {
          w += hasTrenchBaffle ? 3.8 : hasRedlineGov ? 9.5 : 1.8;
        } else if (b.kind === 'flare-skitter') {
          w += 1.6;
        } else if (b.kind === 'ash-warder') {
          w += 1.5;
        } else if (b.kind === 'cinder-brood') {
          w += 1.0;
        } else if (b.kind === 'slag-aegis') {
          w += isExposedSlagAegis(b) ? 1.2 : 0.9;
        } else if (b.kind === 'kiln-ram') {
          w += isKilnRamEnraged(b) ? 1.6 : 0.8;
        }
        if (isNearScorchWake) {
          w += 1.1;
        } else if (isPreZoneScorchWake) {
          w += 0.9;
        }
        if (isFissionEliteAsher(b)) {
          w += 0.85;
        } else if (isSurgeShieldedEliteAsher(b)) {
          w += 0.35;
        }
        if (hasSlagContagion && hasObservedNegativeStatus(b)) {
          w += 1.1;
        }
        if (hasShredResonance && isShredResonanceTarget(b)) {
          w += 1.1;
        }
        if (hasStormPylonSurge && isStormPylonTriggerTarget(b)) {
          w += 1.4;
        }
        if (hasVolatileAshfall && isSafeVolatileAshfallTarget(b)) {
          w += b.simY >= 520 ? 4.2 : 2.0;
        }
        if (hasShatterBreachCharge && b.shield > 0) {
          w += 1.0 * computeShatterBreachWeightScale(b, engageable);
        }
        if (hasShrapnelDeathburst) {
          w += 0.6 * computeCorpseShrapnelWeight(b, engageable, shrapnelWeightCache);
        }
        if (coldBoreShieldBonusRatio > 0 && b.shield > 0) {
          w += 2.4 * coldBoreShieldBonusRatio;
        } else if (alternatingEvenUnshieldedBonus > 0 && b.shield <= 0) {
          w += 1.6 * alternatingEvenUnshieldedBonus;
        }
        if (isCommittedMutualTarget(b, railPlan)) {
          w += 1.15;
        }
        const ashenBacklashRatio = ashencrownBacklashMap.get(b.id) ?? 0;
        if (ashenBacklashRatio > 0) {
          w += 1.6 + ashenBacklashRatio * 4.5;
        }
        if (b.isBoss) {
          w += 1.8;
        }
        if (b.kind === 'slag-carapace' || b.kind === 'fissure-husk') {
          w += 0.6;
        }
        if (
          hasTrenchBaffle &&
          !b.isBoss &&
          ashenBacklashRatio <= 0 &&
          b.kind !== 'ember-spitter' &&
          b.kind !== 'scorch-hexer' &&
          !isSpecialUrgent &&
          b.simY < 680
        ) {
          w *= 0.78;
        }
        // [R49-3 / R51-5] #33 terminal-execution: guaranteed 135% crit + kill-refund bonus at terminal hit index (maxHitsPerRay - 1),
        // aligned to tidereel outbound terminal damage (38.6 * 1.35 * 1.6 = 83.4 cold; * 1.45 = 120.9 in Redline)
        if (hasTerminalExecution && k === maxHitsPerRay - 1) {
          w *= 1.55;
          const killThresh = inRedline ? 120 : 83;
          if (!b.isBoss && b.hp + b.shield <= killThresh) {
            w += aligned.length > maxHitsPerRay ? 1.2 : 0.4;
          }
        }
        score += w;
        if (item.along > maxAlong) {
          maxAlong = item.along;
        }
        // [R29-D1-3] Shielded slag-aegis (shieldBlocksPierce) intercepts returning_blade outbound pierce
        if (blocksLinePierce(b)) {
          break;
        }
      }
      if (maxAlong <= 0) {
        maxAlong = len;
      }

      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 &&
          (a.simY > bestAnchor.simY || (a.simY === bestAnchor.simY && a.id < bestAnchor.id)))
      ) {
        bestScore = score;
        bestDx = dx;
        bestDy = dy;
        bestMaxAlong = maxAlong;
        bestAnchor = a;
      }
    }

    const apexDist = Math.min(MAX_APEX_DIST, bestMaxAlong + 32);
    const clamped = clampPointAlongRay(bestDx, bestDy, apexDist, TOP_ENGAGE_Y + 16, MAX_AIM_Y);
    return clampAimResult(clamped.x, clamped.y, true, false);
  }

  function computePiercingRayCap(
    turretId: string,
    appliedCardIds: readonly string[],
    inRedline = false,
    shotsFired?: number,
    inColdBoreWindow = false,
  ): number {
    // [R80-1 / R79-1] Delayed mortar (cinderlob) hardcodes pierceLeft = 0 (1 total hit) in src/sim/engine.ts:7582,7664,
    // ignoring #08/#32/#01 specPierce and #22/#33/#07 extraPierce.
    if (turretId === 'cinderlob') {
      return 1;
    }
    const hasChokeBore = hasCard(appliedCardIds, 'chassis-choke-bore-sabot');
    const hasChargeCapacitor = hasCard(appliedCardIds, 'chassis-charge-capacitor');
    const hasTrifurcate = hasCard(appliedCardIds, 'ballistics-trifurcate-prism');
    const hasTerminalExecution = hasCard(appliedCardIds, 'ballistics-terminal-execution');
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasColdBore =
      hasCard(appliedCardIds, 'chassis-cold-bore-chamber') &&
      !isCardExcludedForTurret('chassis-cold-bore-chamber', turretId);
    // [R30-4 / R49-3 / R59-1 / R64-3 / R79-1 / R80-1 / R83-5 / R118-1] Exact parity with src/sim/turretAdapter.ts:255
    // (specPierce = stats.pierce - 1), src/sim/cardsExpansion.ts:3765-3770 (ashrain rapid_stream grants #22
    // +1 pierce ONLY on even shotsFired: `(Math.trunc(shotsFired) & 1) === 0`), and src/sim/engine.ts:8836,8920:
    // permanent specPierce modifiers (#08/#32/#01), plus center-pellet #07 coldBorePierceBonus applied STRICTLY
    // BEFORE #33 terminalMaxStartingPierceLeft cap, plus non-#33 per-shot extraPierce, converted to total hits (pierceLeft + 1).
    const baseSpecPierce =
      turretId === 'ashrain' || turretId === 'mawbore'
        ? 1
        : turretId === 'tidereel'
          ? 3
          : 5;
    const specPierce = Math.max(
      0,
      baseSpecPierce +
        (hasChargeCapacitor ? CHARGE_CAP_PIERCE_BONUS : 0) +
        (hasChokeBore ? CHOKE_BORE_PIERCE_BONUS : 0) +
        (hasTrifurcate ? TRIFURCATE_PIERCE_DELTA : 0),
    );
    const hasValidShotsFired =
      typeof shotsFired === 'number' && Number.isFinite(shotsFired) && shotsFired >= 0;
    const redlinePierceBonus =
      hasRedlineGov &&
      inRedline &&
      (turretId !== 'ashrain' || (hasValidShotsFired && (Math.trunc(shotsFired) & 1) === 0))
        ? 1
        : 0;
    const coldBorePierceBonus =
      hasColdBore && inColdBoreWindow && COLD_BORE_COLD_PIERCE_BONUS > 0
        ? COLD_BORE_COLD_PIERCE_BONUS
        : 0;
    const termDelta = hasTerminalExecution ? TERMINAL_INITIAL_PIERCE_DELTA : 0;
    const extraPierce = termDelta + redlinePierceBonus;
    const pierceLeft = hasTerminalExecution
      ? Math.max(
          0,
          Math.min(
            Math.max(0, specPierce + termDelta + coldBorePierceBonus),
            TERMINAL_MAX_STARTING_PIERCE_LEFT,
          ) +
            (extraPierce - termDelta),
        )
      : Math.max(0, specPierce + extraPierce + coldBorePierceBonus);
    return pierceLeft + 1;
  }

  function decidePiercingRayAim(
    turretId: string,
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    inRedline = false,
    shotsFired?: number,
    railPlan: {
      readonly active: boolean;
      readonly committedSide: -1 | 0 | 1;
      readonly midX: number;
      readonly mutualIds: ReadonlySet<number>;
    } = { active: false, committedSide: 0, midX: RAIL_CORRIDOR_MID_X, mutualIds: EMPTY_NUMBER_SET },
    coldBoreShieldBonusRatio = 0,
    ashencrownBacklashMap: ReadonlyMap<number, number> = EMPTY_NUMBER_MAP,
    shrapnelWeightCache?: Map<number, number>,
    alternatingEvenUnshieldedBonus = 0,
    inColdBoreWindow = false,
  ): BotAimDecision {
    const isLance = turretId === 'ashlance';
    const hasChokeBore = hasCard(appliedCardIds, 'chassis-choke-bore-sabot');
    const hasTrifurcate = hasCard(appliedCardIds, 'ballistics-trifurcate-prism');
    const hasTerminalExecution = hasCard(appliedCardIds, 'ballistics-terminal-execution');
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasTrenchBaffle = hasCard(appliedCardIds, 'survival-trench-baffle');
    const hasSlagContagion = hasCard(appliedCardIds, 'ballistics-slag-contagion');
    const hasShredResonance = hasCard(appliedCardIds, 'ballistics-shred-resonance');
    const hasSniperHorizon = hasCard(appliedCardIds, 'ballistics-sniper-horizon');
    const hasSniperFarPierce =
      hasSniperHorizon &&
      !isCardExcludedForTurret('ballistics-sniper-horizon', turretId) &&
      SNIPER_FAR_PIERCE_BONUS > 0;
    const hasStormPylonSurge = hasCard(appliedCardIds, 'tide-storm-pylon-surge');
    const hasVolatileAshfall = hasCard(appliedCardIds, 'tide-volatile-ashfall');
    const hasShatterBreachCharge = hasCard(appliedCardIds, 'ballistics-shatter-breach-charge');
    const hasShrapnelDeathburst = hasCard(appliedCardIds, 'ballistics-shrapnel-deathburst');
    let hasApproachingThreat = false;
    if (hasSniperHorizon) {
      for (let i = 0; i < engageable.length; i += 1) {
        if (engageable[i]!.simY >= 560) {
          hasApproachingThreat = true;
          break;
        }
      }
    }
    const hasValidShotsFired =
      typeof shotsFired === 'number' && Number.isFinite(shotsFired) && shotsFired >= 0;
    // [R118-1 / #826 Commit 7L] Center ray receives #07 coldPierceBonus; #01 trifurcate side rays do NOT.
    const centerMaxHitsPerRay = computePiercingRayCap(
      turretId,
      appliedCardIds,
      inRedline,
      shotsFired,
      inColdBoreWindow,
    );
    const sideMaxHitsPerRay = computePiercingRayCap(
      turretId,
      appliedCardIds,
      inRedline,
      shotsFired,
      false,
    );
    // [R83-5] When ashrain+#22 shot parity is unknown (e.g. live Chrome without shotsFired),
    // discount the even-only bonus hit to its 50% expected value instead of assuming 100% pierce.
    const hasHalfChanceRedlineExtraHit =
      turretId === 'ashrain' && hasRedlineGov && inRedline && !hasValidShotsFired;
    const fanHalfAngleRad = (TRIFURCATE_SPREAD_ADD_DEG * 0.5 * Math.PI) / 180;
    const fanCos = Math.cos(fanHalfAngleRad);
    const fanSin = Math.sin(fanHalfAngleRad);

    const scoreRay = (dx: number, dy: number, rayBaseCap: number): number => {
      const aligned: Array<{ readonly asher: TelemetryAsherSnapshot; readonly along: number }> = [];
      for (let j = 0; j < engageable.length; j += 1) {
        const b = engageable[j]!;
        const vx = b.simX - TURRET_X;
        const vy = b.simY - TURRET_Y;
        const along = vx * dx + vy * dy;
        if (along <= 0) {
          continue;
        }
        const perp = Math.abs(vx * dy - vy * dx);
        const safeRadius = Number.isFinite(b.radius) ? clamp(b.radius, 0, 200) : 16;
        const hitCorridor = safeRadius + 12;
        if (perp <= hitCorridor) {
          aligned.push({ asher: b, along });
        }
      }
      aligned.sort((x, y) => x.along - y.along);

      const scoreAlignedWithBaseCap = (baseCap: number): number => {
        let rayScore = 0;
        let remainingPierce = Math.max(0, Math.trunc(baseCap) - 1);
        let refundsUsed = 0;
        let execsUsed = 0;
        let farPierceGranted = false;
        let farZoneHitQualified = false;
        for (let k = 0; k < aligned.length; k += 1) {
          const b = aligned[k]!.asher;
          const hitBlocksPierce = blocksLinePierce(b);
          const distToTarget = hasSniperHorizon
            ? Math.hypot(b.simX - TURRET_X, b.simY - TURRET_Y)
            : 0;
          const isFarHit = hasSniperFarPierce && distToTarget > SNIPER_FAR_WORLD_PX;
          const isTerminalExec =
            hasTerminalExecution && remainingPierce === 0 && execsUsed < 1 + refundsUsed;
          if (isTerminalExec) {
            execsUsed += 1;
          }
          // [R105-3A / R109-2 / #730 Core Slice AQ R2 / R79-1 / #741 Core Slice AS R159-1 / R111-1]
          // #12 ballistics-sniper-horizon farPierceBonus:
          // - Without #33: granted ONCE per linear ray on the first non-shieldBlocksPierce far hit.
          // - With #33: tracks farZoneHitQualified across unblocked far hits; granted only once
          //   when remainingPierce === 0 after any #33 terminal kill-refund (engine.ts:12445-12497).
          if (hasSniperFarPierce && !farPierceGranted && !hitBlocksPierce && isFarHit) {
            if (!hasTerminalExecution) {
              farPierceGranted = true;
              remainingPierce += SNIPER_FAR_PIERCE_BONUS;
            } else {
              farZoneHitQualified = true;
            }
          }
          const rampMult = isLance
            ? 1 + 0.21 * k
            : hasChokeBore
              ? 1 + 0.15 * Math.min(2, k)
              : 1;
          let w = 1.0 * rampMult;
          // [R41-A2 / R42-2 / R48-A1 / R49-3 / R50-3 / R50-5 / R54-2] Give flank #10 flare-skitter at simY >= 480 (+160px lead
          // before 35U R2 y=600 0.60 KB floor & fuse sprint), enraged #12 kiln-ram at simY >= 560 (+80px lead),
          // scorch-wake elites pre-zone >= 440 / urgent >= 540 (+100px/+105px lead), and E1 fission elites early intercept weights.
          const isPreZoneScorchWake =
            isScorchWakeEliteAsher(b) && b.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 120;
          const isNearScorchWake =
            isScorchWakeEliteAsher(b) && b.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
          const isSpecialUrgent =
            b.kind === 'flare-skitter' || isKilnRamEnraged(b) || isNearScorchWake;
          const baseUrgentY =
            b.kind === 'flare-skitter'
              ? b.simY + 160
              : isKilnRamEnraged(b)
                ? b.simY + 80
                : b.simY;
          const urgentY = isNearScorchWake
            ? Math.max(baseUrgentY, b.simY + (isKilnRamEnraged(b) ? 105 : 100))
            : baseUrgentY;
          const urgentThreshold = hasTrenchBaffle && !isSpecialUrgent ? 680 : 640;
          if (urgentY >= urgentThreshold) {
            w += 8.0 + (urgentY - urgentThreshold) / 40;
          }
          if (b.kind === 'ember-spitter') {
            w += hasTrenchBaffle ? 4.6 : 2.4;
          } else if (b.kind === 'scorch-hexer') {
            w += hasTrenchBaffle ? 5.0 : hasRedlineGov ? 15.5 : 2.8;
          } else if (b.kind === 'ash-warder') {
            w += 2.4;
          } else if (b.kind === 'flare-skitter') {
            w += 2.2;
          } else if (b.kind === 'cinder-brood') {
            w += 1.4;
          } else if (b.kind === 'slag-aegis') {
            w += isExposedSlagAegis(b) ? 1.5 : 1.2;
          } else if (b.kind === 'kiln-ram') {
            w += isKilnRamEnraged(b) ? 2.2 : 1.0;
          }
          if (isNearScorchWake) {
            w += 1.6;
          } else if (isPreZoneScorchWake) {
            w += 1.2;
          }
          if (isFissionEliteAsher(b)) {
            w += 1.1;
          } else if (isSurgeShieldedEliteAsher(b)) {
            w += 0.35;
          }
          if (hasSlagContagion && hasObservedNegativeStatus(b)) {
            w += 1.4;
          }
          if (hasShredResonance && isShredResonanceTarget(b)) {
            w += 1.4;
          }
          if (hasStormPylonSurge && isStormPylonTriggerTarget(b)) {
            w += 1.6;
          }
          if (hasVolatileAshfall && isSafeVolatileAshfallTarget(b)) {
            w += b.simY >= 520 ? 7.0 : 3.2;
          }
          if (hasShatterBreachCharge && b.shield > 0) {
            w += 1.1 * computeShatterBreachWeightScale(b, engageable);
          }
          if (hasShrapnelDeathburst) {
            w += 0.9 * computeCorpseShrapnelWeight(b, engageable, shrapnelWeightCache);
          }
          if (coldBoreShieldBonusRatio > 0 && b.shield > 0) {
            w += 3.0 * coldBoreShieldBonusRatio;
          } else if (alternatingEvenUnshieldedBonus > 0 && b.shield <= 0) {
            w += 1.8 * alternatingEvenUnshieldedBonus;
          }
          if (isCommittedMutualTarget(b, railPlan)) {
            w += 1.35;
          }
          const ashenBacklashRatio = ashencrownBacklashMap.get(b.id) ?? 0;
          if (ashenBacklashRatio > 0) {
            w += 3.2 + ashenBacklashRatio * 10.0;
          }
          if (b.isBoss) {
            w += isLance ? (k >= 1 ? 4.2 : 2.4) : 2.6;
          }
          if (b.kind === 'slag-carapace') {
            w += 0.8;
          }
          if (
            hasTrenchBaffle &&
            !b.isBoss &&
            ashenBacklashRatio <= 0 &&
            b.kind !== 'ember-spitter' &&
            b.kind !== 'scorch-hexer' &&
            !isSpecialUrgent &&
            b.simY < 680
          ) {
            w *= 0.78;
          }
          // [R61-3 / R65-4] #12 ballistics-sniper-horizon: boost far targets (> SNIPER_FAR_WORLD_PX);
          // never discount approaching defense-line targets (simY >= 560, which covers all < 255px near targets),
          // and omit the fixed +1.2 bonus whenever any approaching target exists so a solo top-of-road spawn
          // never outscores a near-wall multi-target piercing column.
          if (hasSniperHorizon && distToTarget > SNIPER_FAR_WORLD_PX) {
            w = hasApproachingThreat ? w * 1.2 : w * 1.35 + 0.6;
          }
          // [R49-3 / R105-3A / R109-2 / #730 Core Slice AQ R2 / R79-1 / R159-1 / R111-1] #33 terminal-execution:
          // exact state machine mirroring src/sim/engine.ts:9967-9976, 12334-12363, 12445-12497, 12611.
          // Guaranteed 135% crit (1.55x weight) whenever remainingPierce === 0 && execsUsed < 1 + refundsUsed;
          // unblocked non-Boss kill refunds +TERMINAL_KILL_PIERCE_REFUND (up to TERMINAL_MAX_REFUNDS_PER_PROJECTILE),
          // cascading into subsequent terminal crits and deferring #12 farPierceBonus until remainingPierce === 0.
          if (isTerminalExec) {
            w *= 1.55;
            const killThresh = isLance ? 180 : 260;
            if (
              !hitBlocksPierce &&
              !b.isBoss &&
              b.hp + b.shield <= killThresh &&
              refundsUsed < TERMINAL_MAX_REFUNDS_PER_PROJECTILE
            ) {
              remainingPierce += TERMINAL_KILL_PIERCE_REFUND;
              refundsUsed += 1;
            }
          }
          if (
            hasTerminalExecution &&
            hasSniperFarPierce &&
            !farPierceGranted &&
            !hitBlocksPierce &&
            remainingPierce === 0 &&
            farZoneHitQualified
          ) {
            farPierceGranted = true;
            remainingPierce += SNIPER_FAR_PIERCE_BONUS;
          }
          rayScore += w;
          // [R29-D1-3] Shielded slag-aegis (shieldBlocksPierce) intercepts linear piercing rays
          if (hitBlocksPierce) {
            break;
          }
          if (remainingPierce > 0) {
            remainingPierce -= 1;
          } else {
            break;
          }
        }
        return rayScore;
      };

      // [R107-4 / R109-2] When ashrain+#22 shot parity is unknown, evaluate odd (rayBaseCap) and even
      // (rayBaseCap + 1) branches separately so #12 farPierceBonus mutations never distort 50% EV
      // weights or primary #33 terminal-hit placement on either branch.
      return hasHalfChanceRedlineExtraHit
        ? 0.5 * scoreAlignedWithBaseCap(rayBaseCap) +
            0.5 * scoreAlignedWithBaseCap(rayBaseCap + 1)
        : scoreAlignedWithBaseCap(rayBaseCap);
    };

    let bestAnchor = engageable[0]!;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const rx = a.simX - TURRET_X;
      const ry = a.simY - TURRET_Y;
      const len = Math.hypot(rx, ry);
      if (!(len > 1e-6)) {
        continue;
      }
      const dx = rx / len;
      const dy = ry / len;

      let score = scoreRay(dx, dy, centerMaxHitsPerRay);
      if (hasTrifurcate) {
        const leftDx = dx * fanCos - dy * fanSin;
        const leftDy = dx * fanSin + dy * fanCos;
        const rightDx = dx * fanCos + dy * fanSin;
        const rightDy = -dx * fanSin + dy * fanCos;
        score =
          (score +
            scoreRay(leftDx, leftDy, sideMaxHitsPerRay) +
            scoreRay(rightDx, rightDy, sideMaxHitsPerRay)) *
          TRIFURCATE_DMG_MULT;
      }

      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 &&
          (a.simY > bestAnchor.simY || (a.simY === bestAnchor.simY && a.id < bestAnchor.id)))
      ) {
        bestScore = score;
        bestAnchor = a;
      }
    }

    return clampAimResult(bestAnchor.simX, bestAnchor.simY, true, false);
  }

  function decideAshrainAim(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    railPlan: {
      readonly active: boolean;
      readonly committedSide: -1 | 0 | 1;
      readonly midX: number;
      readonly mutualIds: ReadonlySet<number>;
    } = { active: false, committedSide: 0, midX: RAIL_CORRIDOR_MID_X, mutualIds: EMPTY_NUMBER_SET },
    coldBoreShieldBonusRatio = 0,
    ashencrownBacklashMap: ReadonlyMap<number, number> = EMPTY_NUMBER_MAP,
    shrapnelWeightCache?: Map<number, number>,
    alternatingEvenUnshieldedBonus = 0,
  ): BotAimDecision {
    const hasTrenchBaffle = hasCard(appliedCardIds, 'survival-trench-baffle');
    const hasSlagContagion = hasCard(appliedCardIds, 'ballistics-slag-contagion');
    const hasShredResonance = hasCard(appliedCardIds, 'ballistics-shred-resonance');
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasStormPylonSurge = hasCard(appliedCardIds, 'tide-storm-pylon-surge');
    const hasVolatileAshfall = hasCard(appliedCardIds, 'tide-volatile-ashfall');
    const hasShatterBreachCharge = hasCard(appliedCardIds, 'ballistics-shatter-breach-charge');
    const hasShrapnelDeathburst = hasCard(appliedCardIds, 'ballistics-shrapnel-deathburst');
    const meleeEmergencyY = hasTrenchBaffle ? 680 : 640;
    const scorchPreZoneY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - 120;
    const scorchUrgentY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
    const hexerRedlineUrgentY = Math.max(
      TOP_ENGAGE_Y,
      360 - resolveSpitterStopBonusPx(appliedCardIds, 'ashrain', 405, 16),
    );
    const computeAshrainUrgency = (u: TelemetryAsherSnapshot): number => {
      if (hasRedlineGov && u.kind === 'scorch-hexer' && u.simY >= hexerRedlineUrgentY) {
        return Math.max(u.simY, 690);
      }
      if (hasVolatileAshfall && isSafeVolatileAshfallTarget(u) && u.simY >= 520) {
        return u.simY + 140;
      }
      const base =
        u.kind === 'flare-skitter'
          ? u.simY + 160
          : isKilnRamEnraged(u)
            ? u.simY + 100
            : u.simY;
      if (isScorchWakeEliteAsher(u) && u.simY >= scorchUrgentY) {
        return Math.max(base, u.simY + (isKilnRamEnraged(u) ? 110 : 100));
      }
      return base;
    };
    // 1. Imminent defense-line threats always take top priority (incl. urgent #10 flare-skitter, enraged #12 kiln-ram & scorch-wake >= 540)
    let emergency: TelemetryAsherSnapshot | null = null;
    let maxSimY = Number.NEGATIVE_INFINITY;
    let hasMidRangePrioritySpecial = false;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (a.simY > maxSimY) {
        maxSimY = a.simY;
      }
      const isPreZoneScorchWake = isScorchWakeEliteAsher(a) && a.simY >= scorchPreZoneY;
      const isNearScorchWake = isScorchWakeEliteAsher(a) && a.simY >= scorchUrgentY;
      const isSafeRangeVolatile = hasVolatileAshfall && isSafeVolatileAshfallTarget(a);
      if (
        a.kind === 'scorch-hexer' ||
        a.kind === 'ash-warder' ||
        ashencrownBacklashMap.has(a.id) ||
        (hasTrenchBaffle && a.kind === 'ember-spitter') ||
        (hasStormPylonSurge && isStormPylonTriggerTarget(a)) ||
        isSafeRangeVolatile ||
        (a.kind === 'flare-skitter' && a.simY >= 460) ||
        (isKilnRamEnraged(a) && a.simY >= 460) ||
        (isExposedSlagAegis(a) && a.simY >= 520) ||
        isPreZoneScorchWake ||
        (isFissionEliteAsher(a) && a.simY >= 460)
      ) {
        hasMidRangePrioritySpecial = true;
      }
      const isUrgentSkitter = a.kind === 'flare-skitter' && a.simY >= 480;
      const isUrgentRam = isKilnRamEnraged(a) && a.simY >= 540;
      const isUrgentRedlineHexer =
        hasRedlineGov && a.kind === 'scorch-hexer' && a.simY >= hexerRedlineUrgentY;
      const isUrgentSafeVolatile = isSafeRangeVolatile && a.simY >= 520;
      if (
        a.simY >= meleeEmergencyY ||
        isUrgentSkitter ||
        isUrgentRam ||
        isNearScorchWake ||
        isUrgentRedlineHexer ||
        isUrgentSafeVolatile
      ) {
        const candUrgency = computeAshrainUrgency(a);
        const emUrgency =
          emergency === null ? Number.NEGATIVE_INFINITY : computeAshrainUrgency(emergency);
        if (
          emergency === null ||
          candUrgency > emUrgency ||
          (candUrgency === emUrgency && a.id < emergency.id)
        ) {
          emergency = a;
        }
      }
    }
    if (emergency !== null) {
      return clampAimResult(emergency.simX, emergency.simY, true, false);
    }

    // 2. With ballistics-sniper-horizon and no emergency or mid-range high-threat special, prefer long-range targets
    // [R42-2] Never ignore parked #8 scorch-hexer (simY=415), #9 ash-warder, or enraged #12 kiln-ram for a far dragger.
    if (
      hasCard(appliedCardIds, 'ballistics-sniper-horizon') &&
      maxSimY < 620 &&
      !hasMidRangePrioritySpecial
    ) {
      const farPool: TelemetryAsherSnapshot[] = [];
      for (let i = 0; i < engageable.length; i += 1) {
        const a = engageable[i]!;
        const dist = Math.hypot(a.simX - TURRET_X, a.simY - TURRET_Y);
        if (dist > SNIPER_FAR_WORLD_PX) {
          farPool.push(a);
        }
      }
      if (farPool.length > 0) {
        let bestFar = farPool[0]!;
        let bestFarScore = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < farPool.length; i += 1) {
          const a = farPool[i]!;
          let s = a.simY * 0.5;
          if (a.kind === 'scorch-hexer') s += 460;
          else if (a.kind === 'ember-spitter') s += 400;
          else if (a.kind === 'flare-skitter') s += 380;
          else if (a.kind === 'ash-warder') s += 340;
          else if (isKilnRamEnraged(a)) s += 300;
          else if (isExposedSlagAegis(a)) s += 260;
          else if (a.kind === 'cinder-brood') s += 220;
          if (isScorchWakeEliteAsher(a)) s += 160;
          if (isFissionEliteAsher(a)) s += 120;
          else if (isSurgeShieldedEliteAsher(a)) s += 35;
          if (hasSlagContagion && hasObservedNegativeStatus(a)) s += 130;
          if (hasShredResonance && isShredResonanceTarget(a)) s += 130;
          if (hasStormPylonSurge && isStormPylonTriggerTarget(a)) s += 220;
          if (hasVolatileAshfall && isSafeVolatileAshfallTarget(a)) {
            s += 260;
          }
          if (hasShatterBreachCharge && a.shield > 0) {
            s += 110 * computeShatterBreachWeightScale(a, engageable);
          }
          if (hasShrapnelDeathburst) {
            s += 55 * computeCorpseShrapnelWeight(a, engageable, shrapnelWeightCache);
          }
          if (coldBoreShieldBonusRatio > 0 && a.shield > 0) {
            s += 260 * coldBoreShieldBonusRatio;
          } else if (alternatingEvenUnshieldedBonus > 0 && a.shield <= 0) {
            s += 180 * alternatingEvenUnshieldedBonus;
          }
          if (isCommittedMutualTarget(a, railPlan)) {
            s += 140;
          }
          const ashenBacklashRatio = ashencrownBacklashMap.get(a.id) ?? 0;
          if (ashenBacklashRatio > 0) {
            s += 420 + ashenBacklashRatio * 1000;
          }
          if (a.isBoss) s += 250;
          if (
            s > bestFarScore + 1e-9 ||
            (Math.abs(s - bestFarScore) <= 1e-9 && a.id < bestFar.id)
          ) {
            bestFar = a;
            bestFarScore = s;
          }
        }
        return clampAimResult(bestFar.simX, bestFar.simY, true, false);
      }
    }

    // 3. Otherwise prioritize ranged casters (under #52 trench-baffle or #22 scorch-hexer), high-threat specials (incl. pre-zone scorch-wake >= 440),
    // E1 fission elites, #45 status-bearing / #46 armored-shielded targets, plain #11 cinder-brood, then nearest engageable
    const rangedCasters: TelemetryAsherSnapshot[] = [];
    const highPrioritySpecials: TelemetryAsherSnapshot[] = [];
    const fissionSpecials: TelemetryAsherSnapshot[] = [];
    const cardSynergyTargets: TelemetryAsherSnapshot[] = [];
    const broodSpecials: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (
        (hasTrenchBaffle && (a.kind === 'scorch-hexer' || a.kind === 'ember-spitter')) ||
        (hasRedlineGov && a.kind === 'scorch-hexer')
      ) {
        rangedCasters.push(a);
      } else if (
        ashencrownBacklashMap.has(a.id) ||
        a.kind === 'scorch-hexer' ||
        a.kind === 'ember-spitter' ||
        a.kind === 'ash-warder' ||
        a.kind === 'flare-skitter' ||
        (hasStormPylonSurge && isStormPylonTriggerTarget(a)) ||
        (hasVolatileAshfall && isSafeVolatileAshfallTarget(a)) ||
        isExposedSlagAegis(a) ||
        isKilnRamEnraged(a) ||
        (isScorchWakeEliteAsher(a) && a.simY >= scorchPreZoneY)
      ) {
        highPrioritySpecials.push(a);
      } else if (isFissionEliteAsher(a)) {
        fissionSpecials.push(a);
      } else if (
        (hasSlagContagion && hasObservedNegativeStatus(a)) ||
        (hasShredResonance && isShredResonanceTarget(a)) ||
        (hasShatterBreachCharge && a.shield > 0 && computeShatterBreachWeightScale(a, engageable) > 0) ||
        (hasShrapnelDeathburst &&
          computeCorpseShrapnelWeight(a, engageable, shrapnelWeightCache) > 0.25) ||
        (coldBoreShieldBonusRatio > 0 && a.shield > 0)
      ) {
        cardSynergyTargets.push(a);
      } else if (a.kind === 'cinder-brood') {
        broodSpecials.push(a);
      }
    }
    const eliteTieRank = (u: TelemetryAsherSnapshot): number => {
      let rank = isScorchWakeEliteAsher(u)
        ? 4
        : isFissionEliteAsher(u)
          ? 3
          : isSurgeShieldedEliteAsher(u)
            ? 2
            : 0;
      if (hasSlagContagion && hasObservedNegativeStatus(u)) rank += 1;
      if (hasShredResonance && isShredResonanceTarget(u)) rank += 1;
      if (hasStormPylonSurge && isStormPylonTriggerTarget(u)) rank += 2;
      if (hasVolatileAshfall && isSafeVolatileAshfallTarget(u)) {
        rank += 3;
      }
      if (hasShatterBreachCharge && u.shield > 0 && computeShatterBreachWeightScale(u, engageable) > 0) {
        rank += 1;
      }
      if (
        hasShrapnelDeathburst &&
        computeCorpseShrapnelWeight(u, engageable, shrapnelWeightCache) > 0
      ) {
        rank += 1;
      }
      if (coldBoreShieldBonusRatio > 0 && u.shield > 0) {
        rank += 1;
      }
      const ashenBacklashRatio = ashencrownBacklashMap.get(u.id) ?? 0;
      if (ashenBacklashRatio > 0) {
        rank += 4 + Math.round(ashenBacklashRatio * 20);
      }
      return rank;
    };
    const railCreditPx = Math.max(90, RAIL_CORRIDOR_MUTUAL_Y_BAND_PX * 2.2);
    const effectiveAshrainDist = (u: TelemetryAsherSnapshot): number => {
      let d = Math.hypot(u.simX - TURRET_X, u.simY - TURRET_Y);
      if (hasShatterBreachCharge && u.shield > 0) {
        d -= computeShatterBreachWeightScale(u, engageable) * 120;
      }
      if (hasShrapnelDeathburst) {
        d -= computeCorpseShrapnelWeight(u, engageable, shrapnelWeightCache) * 65;
      }
      if (coldBoreShieldBonusRatio > 0 && u.shield > 0) {
        d -= Math.min(180, coldBoreShieldBonusRatio * 240);
      } else if (alternatingEvenUnshieldedBonus > 0 && u.shield <= 0) {
        d -= Math.min(100, alternatingEvenUnshieldedBonus * 200);
      }
      if (isCommittedMutualTarget(u, railPlan)) {
        d -= railCreditPx;
      }
      const ashenBacklashRatio = ashencrownBacklashMap.get(u.id) ?? 0;
      if (ashenBacklashRatio > 0) {
        d -= 260 + ashenBacklashRatio * 1200;
      }
      return d;
    };
    const pickHighPriority = (pool: readonly TelemetryAsherSnapshot[]): TelemetryAsherSnapshot => {
      let best = pool[0]!;
      let bestEffDist = effectiveAshrainDist(best);
      for (let i = 1; i < pool.length; i += 1) {
        const cand = pool[i]!;
        const candEffDist = effectiveAshrainDist(cand);
        const equalDist = Math.abs(candEffDist - bestEffDist) <= 1e-9;
        const rankDiff = equalDist ? eliteTieRank(cand) - eliteTieRank(best) : 0;
        if (
          candEffDist < bestEffDist - 1e-9 ||
          rankDiff > 0 ||
          (equalDist &&
            rankDiff === 0 &&
            (cand.simY > best.simY || (cand.simY === best.simY && cand.id < best.id)))
        ) {
          best = cand;
          bestEffDist = candEffDist;
        }
      }
      return best;
    };
    const target =
      rangedCasters.length > 0
        ? pickHighPriority(rangedCasters)
        : highPrioritySpecials.length > 0
          ? pickHighPriority(highPrioritySpecials)
          : fissionSpecials.length > 0
            ? pickHighPriority(fissionSpecials)
            : cardSynergyTargets.length > 0
              ? pickHighPriority(cardSynergyTargets)
              : broodSpecials.length > 0
                ? pickHighPriority(broodSpecials)
                : pickHighPriority(engageable);
    return clampAimResult(target.simX, target.simY, true, false);
  }

  function shouldUseAshrainPiercingRayAim(
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    inRedline: boolean,
    shotsFired?: number,
    inColdBoreWindow = false,
  ): boolean {
    const hasChokeBore = hasCard(appliedCardIds, 'chassis-choke-bore-sabot');
    const hasChargeCapacitor = hasCard(appliedCardIds, 'chassis-charge-capacitor');
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasColdBorePierceActive =
      inColdBoreWindow &&
      hasCard(appliedCardIds, 'chassis-cold-bore-chamber') &&
      !isCardExcludedForTurret('chassis-cold-bore-chamber', 'ashrain') &&
      COLD_BORE_COLD_PIERCE_BONUS > 0;
    const hasValidShotsFired =
      typeof shotsFired === 'number' && Number.isFinite(shotsFired) && shotsFired >= 0;
    const hasHalfChanceRedlineExtraHit =
      hasRedlineGov && inRedline && !hasValidShotsFired;
    const hasRedlinePierceActive =
      hasRedlineGov &&
      inRedline &&
      (!hasValidShotsFired || (Math.trunc(shotsFired) & 1) === 0);
    const hasSniperHorizon = hasCard(appliedCardIds, 'ballistics-sniper-horizon');
    const hasTerminalExecution = hasCard(appliedCardIds, 'ballistics-terminal-execution');
    const hasSniperFarPierceActive =
      hasSniperHorizon &&
      !isCardExcludedForTurret('ballistics-sniper-horizon', 'ashrain') &&
      SNIPER_FAR_PIERCE_BONUS > 0;
    const hasBasePierceRayEnabler =
      hasChokeBore || hasChargeCapacitor || hasRedlinePierceActive || hasColdBorePierceActive;
    if ((!hasBasePierceRayEnabler && !hasSniperFarPierceActive) || engageable.length < 2) {
      return false;
    }
    const scorchUrgentY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
    const spitterStopBonusPx = resolveSpitterStopBonusPx(appliedCardIds, 'ashrain', 405, 16);
    const hexerParkedUrgentY = Math.max(TOP_ENGAGE_Y, 412 - spitterStopBonusPx);
    const hexerPreUrgentY = Math.max(TOP_ENGAGE_Y, 360 - spitterStopBonusPx);
    let hasFarSniperTarget = false;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const hexerTeleTicks = (
        a as TelemetryAsherSnapshot & { readonly telegraphTicksLeft?: unknown }
      ).telegraphTicksLeft;
      // [R61-3 / R81-1] #8 scorch-hexer parks at stopY=415 (385 under #41 storm-pylon-surge);
      // treat parked casting hexers (>= 412 - spitterStopBonusPx) and pre-stop hexers under #22 or active telegraph as priority intercepts.
      const isUrgentScorchHexer =
        a.kind === 'scorch-hexer' &&
        (a.simY >= hexerParkedUrgentY ||
          (a.simY >= hexerPreUrgentY &&
            (hasRedlineGov ||
              (typeof a.telegraphKind === 'string' && a.telegraphKind.length > 0) ||
              (typeof hexerTeleTicks === 'number' && hexerTeleTicks > 0))));
      if (
        a.simY >= 640 ||
        (a.kind === 'flare-skitter' && a.simY >= 480) ||
        (isKilnRamEnraged(a) && a.simY >= 540) ||
        (isScorchWakeEliteAsher(a) && a.simY >= scorchUrgentY) ||
        isUrgentScorchHexer
      ) {
        return false;
      }
      if (
        hasSniperHorizon &&
        !hasFarSniperTarget &&
        Math.hypot(a.simX - TURRET_X, a.simY - TURRET_Y) > SNIPER_FAR_WORLD_PX
      ) {
        hasFarSniperTarget = true;
      }
    }
    const maxHitsPerRay = computePiercingRayCap(
      'ashrain',
      appliedCardIds,
      inRedline,
      shotsFired,
      inColdBoreWindow,
    );
    const effectiveMaxHitsPerRay = maxHitsPerRay + (hasHalfChanceRedlineExtraHit ? 1 : 0);
    if (effectiveMaxHitsPerRay + (hasSniperFarPierceActive ? SNIPER_FAR_PIERCE_BONUS : 0) < 2) {
      return false;
    }
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      const rx = a.simX - TURRET_X;
      const ry = a.simY - TURRET_Y;
      const len = Math.hypot(rx, ry);
      if (len <= 1e-6) {
        continue;
      }
      const dx = rx / len;
      const dy = ry / len;
      const aligned: Array<{ readonly asher: TelemetryAsherSnapshot; readonly along: number }> = [];
      for (let j = 0; j < engageable.length; j += 1) {
        const b = engageable[j]!;
        const vx = b.simX - TURRET_X;
        const vy = b.simY - TURRET_Y;
        const along = vx * dx + vy * dy;
        if (along <= 0) {
          continue;
        }
        const perp = Math.abs(vx * dy - vy * dx);
        const hitCorridor = (Number.isFinite(b.radius) ? b.radius : 16) + 12;
        if (perp <= hitCorridor) {
          aligned.push({ asher: b, along });
        }
      }
      if (aligned.length < 2) {
        continue;
      }
      aligned.sort((x, y) => x.along - y.along);
      const traceRayBranch = (
        baseCap: number,
      ): {
        readonly hits: number;
        readonly farHits: number;
        readonly farPierceGranted: boolean;
      } => {
        let hits = 0;
        let farHits = 0;
        let rayCap = baseCap;
        let farPierceGrantedOnBranch = false;
        let farZoneHitQualified = false;
        for (let k = 0; k < Math.min(rayCap, aligned.length); k += 1) {
          const hitAsher = aligned[k]!.asher;
          const hitBlocksPierce = blocksLinePierce(hitAsher);
          const isFarHit =
            hasSniperHorizon &&
            Math.hypot(hitAsher.simX - TURRET_X, hitAsher.simY - TURRET_Y) > SNIPER_FAR_WORLD_PX;
          if (
            hasSniperFarPierceActive &&
            hasTerminalExecution &&
            !farPierceGrantedOnBranch &&
            !hitBlocksPierce &&
            isFarHit
          ) {
            farZoneHitQualified = true;
          }
          if (
            hasSniperFarPierceActive &&
            !farPierceGrantedOnBranch &&
            !hitBlocksPierce &&
            (hasTerminalExecution
              ? k === baseCap - 1 && (farZoneHitQualified || isFarHit)
              : isFarHit)
          ) {
            farPierceGrantedOnBranch = true;
            rayCap += SNIPER_FAR_PIERCE_BONUS;
          }
          hits += 1;
          if (isFarHit) {
            farHits += 1;
          }
          if (hitBlocksPierce) {
            break;
          }
        }
        return { hits, farHits, farPierceGranted: farPierceGrantedOnBranch };
      };
      // [R107-4] Evaluate odd (maxHitsPerRay) and even (maxHitsPerRay + 1) parity branches cleanly
      // so #12 farPierceBonus cap extension never distorts 50% expected hit counts or #33 terminal checks.
      let pierceHits: number;
      let farPierceHits: number;
      let farPierceGrantedOnRay: boolean;
      if (hasHalfChanceRedlineExtraHit) {
        const oddBranch = traceRayBranch(maxHitsPerRay);
        const evenBranch = traceRayBranch(maxHitsPerRay + 1);
        pierceHits = 0.5 * oddBranch.hits + 0.5 * evenBranch.hits;
        farPierceHits = 0.5 * oddBranch.farHits + 0.5 * evenBranch.farHits;
        farPierceGrantedOnRay = oddBranch.farPierceGranted || evenBranch.farPierceGranted;
      } else {
        const singleBranch = traceRayBranch(maxHitsPerRay);
        pierceHits = singleBranch.hits;
        farPierceHits = singleBranch.farHits;
        farPierceGrantedOnRay = singleBranch.farPierceGranted;
      }
      if (!hasBasePierceRayEnabler) {
        if (farPierceGrantedOnRay && pierceHits >= 2) {
          return true;
        }
        continue;
      }
      if (
        (pierceHits >= 2 || (hasHalfChanceRedlineExtraHit && pierceHits >= 1.5)) &&
        (!hasSniperHorizon || !hasFarSniperTarget || farPierceHits >= 0.5 || pierceHits >= 2.5)
      ) {
        return true;
      }
    }
    return false;
  }

  function resolveProjectedFirstHitPoint(
    turretId: string,
    aimX: number,
    aimY: number,
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[] = [],
    inRedline = false,
    ashencrownForm = 0,
    inColdBoreWindow = false,
  ): { readonly x: number; readonly y: number; readonly asher: TelemetryAsherSnapshot | null } {
    if (engageable.length === 0 || !Number.isFinite(aimX) || !Number.isFinite(aimY)) {
      return { x: aimX, y: aimY, asher: null };
    }
    if (turretId === 'cinderlob') {
      // [R108-1 / #705 Core Slice AJ] Delayed mortar #47 twin-beam-filament anchors on the pre-hit center
      // of the closest engageable enemy inside the effective blast circle (blastR + enemy radius, tie-broken
      // by lowest id, matching src/sim/engine.ts:10790-10822), falling back to (aimX, aimY) when no enemy
      // falls inside the blast.
      const blastR = resolveCinderlobBlastRadius(appliedCardIds, inRedline);
      const fuseSec = resolveCinderlobFuseSec(appliedCardIds);
      const activeAshencrownForm =
        ashencrownForm > 0 ? ashencrownForm : detectActiveAshencrownForm(engageable);
      const tx = clamp(aimX, ROAD_LEFT, ROAD_RIGHT);
      const ty = clamp(aimY, TOP_ENGAGE_Y, 808);
      let bestTarget: TelemetryAsherSnapshot | null = null;
      let bestDistSq = Number.POSITIVE_INFINITY;
      let bestId = Number.POSITIVE_INFINITY;
      let bestX = aimX;
      let bestY = aimY;
      for (let i = 0; i < engageable.length; i += 1) {
        const b = engageable[i]!;
        if (
          !Number.isFinite(b.simX) ||
          !Number.isFinite(b.simY) ||
          !Number.isFinite(b.hp) ||
          !(b.hp > 0) ||
          b.invulnerable === true ||
          isTidebringerAtPhaseGateFloorSnapshot(b)
        ) {
          continue;
        }
        const bx = b.simX;
        const by = predictAsherWorldY(b, fuseSec, appliedCardIds, activeAshencrownForm, 'cinderlob');
        const safeRadius =
          typeof b.radius === 'number' && Number.isFinite(b.radius)
            ? clamp(b.radius, 0, 200)
            : 16;
        if (by + safeRadius <= TOP_ENGAGE_Y) {
          continue;
        }
        const cdx = bx - tx;
        const cdy = by - ty;
        const cDistSq = cdx * cdx + cdy * cdy;
        const cReach = blastR + safeRadius;
        if (cDistSq > cReach * cReach + 1e-6) {
          continue;
        }
        const cId = Number.isFinite(b.id) ? b.id : Number.POSITIVE_INFINITY;
        if (
          cDistSq < bestDistSq - 1e-9 ||
          (Math.abs(cDistSq - bestDistSq) <= 1e-9 && cId < bestId)
        ) {
          bestDistSq = cDistSq;
          bestId = cId;
          bestTarget = b;
          bestX = bx;
          bestY = by;
        }
      }
      return bestTarget !== null
        ? { x: bestX, y: bestY, asher: bestTarget }
        : { x: aimX, y: aimY, asher: null };
    }
    const rx = aimX - TURRET_X;
    const ry = aimY - TURRET_Y;
    const len = Math.hypot(rx, ry);
    if (!(len > 1e-6)) {
      return { x: aimX, y: aimY, asher: null };
    }
    const dx = rx / len;
    const dy = ry / len;
    const maxAlong = turretId === 'tidereel' ? 880 : turretId === 'mawbore' ? 740 : 1200;
    const isMultiPelletVolley =
      turretId === 'mawbore' ||
      (hasCard(appliedCardIds, 'ballistics-trifurcate-prism') &&
        !isCardExcludedForTurret('ballistics-trifurcate-prism', turretId));
    if (isMultiPelletVolley) {
      // [R102-2 / #654 Core Slice AA R5] Multi-pellet volleys (mawbore 5-pellet & #01 3-beam) anchor #47
      // on the lowest quantized angular deviation from volleyAimAngle across center-ray pierce hits
      // (stopping at blocksLinePierce), falling back to the lowest-angle outer-fan hit only if center misses.
      const centerProjRadius =
        turretId === 'ridgebreaker'
          ? 6
          : turretId === 'tidereel'
            ? FILAMENT_CORRIDOR_BASE_PX
            : 4.5;
      const computeAnchorRank = (vx: number, vy: number): number => {
        const dLen = Math.hypot(vx, vy);
        if (!(dLen > 1e-6)) {
          return 0;
        }
        const ux = vx / dLen;
        const uy = vy / dLen;
        const dot = clamp(ux * dx + uy * dy, -1, 1);
        const signedCross = dx * uy - dy * ux;
        const absAngle = Math.atan2(Math.abs(signedCross), dot);
        return absAngle <= 1e-4
          ? 0
          : 2 * Math.round(absAngle * 10000) + (signedCross > 1e-6 ? 1 : 0);
      };
      const centerRayHits: Array<{
        readonly asher: TelemetryAsherSnapshot;
        readonly along: number;
        readonly rank: number;
      }> = [];
      for (let i = 0; i < engageable.length; i += 1) {
        const b = engageable[i]!;
        if (!Number.isFinite(b.simX) || !Number.isFinite(b.simY)) {
          continue;
        }
        const vx = b.simX - TURRET_X;
        const vy = b.simY - TURRET_Y;
        const along = vx * dx + vy * dy;
        if (along <= 0 || along > maxAlong) {
          continue;
        }
        const perp = Math.abs(vx * dy - vy * dx);
        const safeRadius = Number.isFinite(b.radius) ? clamp(b.radius, 0, 200) : 16;
        if (perp <= safeRadius + centerProjRadius) {
          centerRayHits.push({ asher: b, along, rank: computeAnchorRank(vx, vy) });
        }
      }
      if (centerRayHits.length > 0) {
        centerRayHits.sort((a, b) => a.along - b.along);
        const maxHitsPerRay = computePiercingRayCap(
          turretId,
          appliedCardIds,
          inRedline,
          undefined,
          inColdBoreWindow,
        );
        const limit = Math.min(maxHitsPerRay, centerRayHits.length);
        let bestCenter = centerRayHits[0]!;
        for (let k = 0; k < limit; k += 1) {
          const entry = centerRayHits[k]!;
          if (
            entry.rank < bestCenter.rank ||
            (entry.rank === bestCenter.rank && entry.along < bestCenter.along)
          ) {
            bestCenter = entry;
          }
          if (blocksLinePierce(entry.asher) || entry.rank <= 2) {
            break;
          }
        }
        return { x: bestCenter.asher.simX, y: bestCenter.asher.simY, asher: bestCenter.asher };
      }
      const fanHalfDeg =
        turretId === 'mawbore'
          ? hasCard(appliedCardIds, 'chassis-choke-bore-sabot')
            ? 3
            : 9.5
          : TRIFURCATE_SPREAD_ADD_DEG * 0.5;
      const fanHalfRad = (fanHalfDeg * Math.PI) / 180;
      let bestFan: TelemetryAsherSnapshot | null = null;
      let bestFanRank = Number.POSITIVE_INFINITY;
      let bestFanAlong = Number.POSITIVE_INFINITY;
      for (let i = 0; i < engageable.length; i += 1) {
        const b = engageable[i]!;
        if (!Number.isFinite(b.simX) || !Number.isFinite(b.simY)) {
          continue;
        }
        const vx = b.simX - TURRET_X;
        const vy = b.simY - TURRET_Y;
        const along = vx * dx + vy * dy;
        const dist = Math.hypot(vx, vy);
        if (along <= 0 || dist > maxAlong || !(dist > 1e-6)) {
          continue;
        }
        const safeRadius = Number.isFinite(b.radius) ? clamp(b.radius, 0, 200) : 16;
        const dot = clamp((vx / dist) * dx + (vy / dist) * dy, -1, 1);
        const absAngle = Math.acos(dot);
        const angAllow = fanHalfRad + Math.asin(clamp((safeRadius + centerProjRadius) / dist, 0, 1));
        if (absAngle <= angAllow) {
          const rank = computeAnchorRank(vx, vy);
          if (rank < bestFanRank || (rank === bestFanRank && along < bestFanAlong)) {
            bestFanRank = rank;
            bestFanAlong = along;
            bestFan = b;
          }
        }
      }
      return bestFan !== null
        ? { x: bestFan.simX, y: bestFan.simY, asher: bestFan }
        : { x: aimX, y: aimY, asher: null };
    }
    let bestHit: TelemetryAsherSnapshot | null = null;
    let bestAlong = Number.POSITIVE_INFINITY;
    for (let i = 0; i < engageable.length; i += 1) {
      const b = engageable[i]!;
      if (!Number.isFinite(b.simX) || !Number.isFinite(b.simY)) {
        continue;
      }
      const vx = b.simX - TURRET_X;
      const vy = b.simY - TURRET_Y;
      const along = vx * dx + vy * dy;
      if (along <= 0 || along > maxAlong) {
        continue;
      }
      const perp = Math.abs(vx * dy - vy * dx);
      const safeRadius = Number.isFinite(b.radius) ? clamp(b.radius, 0, 200) : 16;
      // [R84-4] Align tidereel outbound blade corridor with live engine.ts:7789-7792 (bladeRadius + target.radius)
      const hitCorridor =
        turretId === 'tidereel' ? FILAMENT_CORRIDOR_BASE_PX + safeRadius : safeRadius + 12;
      if (perp <= hitCorridor && along < bestAlong) {
        bestAlong = along;
        bestHit = b;
      }
    }
    return bestHit !== null
      ? { x: bestHit.simX, y: bestHit.simY, asher: bestHit }
      : { x: aimX, y: aimY, asher: null };
  }

  function buildAimForFilamentCandidate(
    turretId: string,
    target: TelemetryAsherSnapshot,
    appliedCardIds: readonly string[],
    ashencrownForm: number,
    hasVolatileAshfall: boolean,
  ): BotAimDecision | null {
    if (turretId === 'cinderlob') {
      const leadY = clamp(
        predictAsherWorldY(
          target,
          resolveCinderlobFuseSec(appliedCardIds),
          appliedCardIds,
          ashencrownForm,
          'cinderlob',
        ),
        TOP_ENGAGE_Y,
        815,
      );
      if (
        hasVolatileAshfall &&
        !target.isBoss &&
        target.isVolatileAshfall === true &&
        leadY >= VOLATILE_ASHFALL_SAFE_MAX_Y - 4
      ) {
        return null;
      }
      return clampAimResult(target.simX, leadY, true, false);
    }
    if (turretId === 'tidereel') {
      const rx = target.simX - TURRET_X;
      const ry = target.simY - TURRET_Y;
      const len = Math.hypot(rx, ry);
      if (len > 1e-6) {
        const apexDist = Math.min(880, len + 32);
        const clamped = clampPointAlongRay(
          rx / len,
          ry / len,
          apexDist,
          TOP_ENGAGE_Y + 16,
          MAX_AIM_Y,
        );
        return clampAimResult(clamped.x, clamped.y, true, false);
      }
    }
    return clampAimResult(target.simX, target.simY, true, false);
  }

  function maybeApplyTwinBeamFilamentAim(
    turretId: string,
    baseDecision: BotAimDecision,
    engageable: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    hasImminentNonBossBreach: boolean,
    rawAshencrownForm: number,
    idleTicksSinceShot: number | undefined,
    controller: BotControllerState | undefined,
    railPlan: {
      readonly active: boolean;
      readonly committedSide: -1 | 0 | 1;
      readonly midX: number;
      readonly mutualIds: ReadonlySet<number>;
    },
    ashencrownBacklashMap: ReadonlyMap<number, number> = EMPTY_NUMBER_MAP,
    inRedline = false,
    inColdBoreWindow = false,
  ): BotAimDecision {
    if (
      controller === undefined ||
      turretId === 'ashrain' ||
      !hasCard(appliedCardIds, 'chassis-twin-beam-filament') ||
      !baseDecision.hasEngageable ||
      baseDecision.holdFire
    ) {
      if (controller !== undefined) {
        controller.pendingAimHitX = -1;
        controller.pendingAimHitY = -1;
      }
      return baseDecision;
    }

    const baseHit = resolveProjectedFirstHitPoint(
      turretId,
      baseDecision.aimX,
      baseDecision.aimY,
      engageable,
      appliedCardIds,
      inRedline,
      rawAshencrownForm,
      inColdBoreWindow,
    );
    const recordAndReturn = (
      dec: BotAimDecision,
      hitX: number,
      hitY: number,
    ): BotAimDecision => {
      controller.pendingAimHitX = Number.isFinite(hitX) ? hitX : -1;
      controller.pendingAimHitY = Number.isFinite(hitY) ? hitY : -1;
      return dec;
    };

    // Never divert away from imminent wall-breach or urgent frontline threats
    if (hasImminentNonBossBreach || engageable.length < 2) {
      return recordAndReturn(baseDecision, baseHit.x, baseHit.y);
    }
    const hasVolatileAshfall = hasCard(appliedCardIds, 'tide-volatile-ashfall');
    const urgentSafeVolatileMinY = turretId === 'cinderlob' ? 500 : 520;
    const scorchUrgentY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
    let hasWallPinningBoss = false;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (a.isBoss && a.simY >= 740) {
        hasWallPinningBoss = true;
      }
      if (
        (!a.isBoss && a.simY >= 640) ||
        (a.kind === 'flare-skitter' && a.simY >= 480) ||
        (isKilnRamEnraged(a) && a.simY >= 540) ||
        (isScorchWakeEliteAsher(a) && a.simY >= scorchUrgentY) ||
        (hasVolatileAshfall && isSafeVolatileAshfallTarget(a) && a.simY >= urgentSafeVolatileMinY)
      ) {
        return recordAndReturn(baseDecision, baseHit.x, baseHit.y);
      }
    }

    const filamentWindowTicks = Math.max(1, Math.round(FILAMENT_WINDOW_SEC * 60));
    const expiryTicks =
      filamentWindowTicks +
      (turretId === 'cinderlob'
        ? Math.round(resolveCinderlobFuseSec(appliedCardIds) * 60) + 3
        : 14);
    const idleWithinWindow =
      typeof idleTicksSinceShot !== 'number' ||
      !Number.isFinite(idleTicksSinceShot) ||
      idleTicksSinceShot <= expiryTicks;
    const hasFreshAnchor =
      idleWithinWindow &&
      controller.filamentAnchorTick >= 0 &&
      Number.isFinite(controller.filamentAnchorX) &&
      Number.isFinite(controller.filamentAnchorY) &&
      controller.filamentAnchorX >= 0 &&
      controller.filamentAnchorY >= 0 &&
      (controller.lastSeenTick < 0 ||
        (controller.lastSeenTick >= controller.filamentAnchorTick &&
          controller.lastSeenTick - controller.filamentAnchorTick <= expiryTicks));
    if (!hasFreshAnchor) {
      return recordAndReturn(baseDecision, baseHit.x, baseHit.y);
    }

    const anchorX = controller.filamentAnchorX;
    const anchorY = controller.filamentAnchorY;
    const baseCanAnchorMortar = turretId !== 'cinderlob' || baseHit.asher !== null;
    if (
      baseCanAnchorMortar &&
      Math.hypot(baseHit.x - anchorX, baseHit.y - anchorY) >= FILAMENT_SAFE_MIN_DIST_PX
    ) {
      return recordAndReturn(baseDecision, baseHit.x, baseHit.y);
    }

    const hasStormPylonSurge = hasCard(appliedCardIds, 'tide-storm-pylon-surge');
    const isBreakingMutualRail =
      railPlan.active &&
      hasCard(appliedCardIds, 'tide-rail-corridor-protocol') &&
      ((baseHit.x < railPlan.midX ? -1 : 1) === railPlan.committedSide ||
        (baseHit.asher !== null && railPlan.mutualIds.has(baseHit.asher.id)));
    const baseHitIsLeft = baseHit.x < railPlan.midX;
    let bestAlt: BotAimDecision | null = null;
    let bestAltHitX = baseHit.x;
    let bestAltHitY = baseHit.y;
    let bestAltTier = 0;
    let bestAltScore = Number.NEGATIVE_INFINITY;
    let bestAltId = Number.POSITIVE_INFINITY;

    for (let i = 0; i < engageable.length; i += 1) {
      const cand = engageable[i]!;
      if (turretId === 'cinderlob' && isTidebringerAtPhaseGateFloorSnapshot(cand)) {
        continue;
      }
      if (turretId === 'mawbore') {
        const d = Math.hypot(cand.simX - TURRET_X, cand.simY - TURRET_Y);
        if (d > 740) {
          continue;
        }
      }
      // [R81-5 R2] Strictly reject danger-zone volatile targets (never merely subtract score)
      if (
        hasVolatileAshfall &&
        !cand.isBoss &&
        cand.isVolatileAshfall === true &&
        !isSafeVolatileAshfallTarget(cand)
      ) {
        continue;
      }
      const candAim = buildAimForFilamentCandidate(
        turretId,
        cand,
        appliedCardIds,
        rawAshencrownForm,
        hasVolatileAshfall,
      );
      if (candAim === null) {
        continue;
      }
      const candHit = resolveProjectedFirstHitPoint(
        turretId,
        candAim.aimX,
        candAim.aimY,
        engageable,
        appliedCardIds,
        inRedline,
        rawAshencrownForm,
        inColdBoreWindow,
      );
      if (turretId === 'cinderlob' && candHit.asher === null) {
        continue;
      }
      if (
        hasVolatileAshfall &&
        candHit.asher !== null &&
        !candHit.asher.isBoss &&
        candHit.asher.isVolatileAshfall === true &&
        !isSafeVolatileAshfallTarget(candHit.asher)
      ) {
        continue;
      }
      const distFromAnchor = Math.hypot(candHit.x - anchorX, candHit.y - anchorY);
      if (distFromAnchor < FILAMENT_SAFE_MIN_DIST_PX) {
        continue;
      }
      const tier = distFromAnchor <= FILAMENT_SAFE_MAX_DIST_PX ? 2 : 1;
      // [R88-3 / R91-4] Under #34 rail-corridor-protocol + #47 twin-beam-filament, forbid BOTH tier=1 (>160px)
      // AND inward tier=2 (60..160px) splits that cross midX away from the rail currently breaking -12% mutual DR,
      // eliminating cross-rail ping-pong while preserving same-rail longitudinal filaments.
      if (isBreakingMutualRail && (candHit.x < railPlan.midX) !== baseHitIsLeft) {
        continue;
      }
      // Protect wall-pinning Bosses (simY >= 740) from diverting onto non-filament tier=1 (>160px) fodder
      if (hasWallPinningBoss && tier < 2) {
        continue;
      }
      let score = cand.simY;
      if (cand.kind === 'scorch-hexer') score += 220;
      else if (cand.kind === 'ember-spitter') score += 180;
      else if (cand.kind === 'ash-warder' || cand.kind === 'flare-skitter') score += 140;
      else if (cand.isBoss) score += 120;
      const candBacklashRatio = ashencrownBacklashMap.get(cand.id) ?? 0;
      if (candBacklashRatio > 0) score += 260 + candBacklashRatio * 1000;
      if (hasStormPylonSurge && isStormPylonTriggerTarget(cand)) score += 120;
      if (hasVolatileAshfall && isSafeVolatileAshfallTarget(cand)) score += 160;
      if (
        tier > bestAltTier ||
        (tier === bestAltTier &&
          (score > bestAltScore + 1e-9 ||
            (Math.abs(score - bestAltScore) <= 1e-9 && cand.id < bestAltId)))
      ) {
        bestAltTier = tier;
        bestAltScore = score;
        bestAltId = cand.id;
        bestAlt = candAim;
        bestAltHitX = candHit.x;
        bestAltHitY = candHit.y;
      }
    }

    if (bestAlt !== null) {
      return recordAndReturn(bestAlt, bestAltHitX, bestAltHitY);
    }
    return recordAndReturn(baseDecision, baseHit.x, baseHit.y);
  }

  function decideAim(
    policy: BotPolicyName,
    turretId: string,
    ashers: readonly TelemetryAsherSnapshot[],
    appliedCardIds: readonly string[],
    inRedline = false,
    idleTicksSinceShot?: number,
    controller?: BotControllerState,
    liveShotsFired?: number | null,
    liveHeatRatio?: number | null,
  ): BotAimDecision {
    const clearPendingAimHit = (): void => {
      if (controller !== undefined) {
        controller.pendingAimHitX = -1;
        controller.pendingAimHitY = -1;
        controller.railCorridorCommittedSide = 0;
      }
    };
    if (!Array.isArray(ashers) || ashers.length === 0) {
      clearPendingAimHit();
      return clampAimResult(TURRET_X, 360, false, false);
    }
    const engageable: TelemetryAsherSnapshot[] = [];
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i];
      if (isEngageableAsher(a)) {
        engageable.push(a!);
      }
    }
    if (engageable.length === 0) {
      clearPendingAimHit();
      return clampAimResult(TURRET_X, 360, false, false);
    }

    if (policy === 'dumb') {
      clearPendingAimHit();
      const nearest = pickNearestTarget(engageable);
      return clampAimResult(nearest.simX, nearest.simY, true, false);
    }

    const hasTwinBeamFilament = hasCard(appliedCardIds, 'chassis-twin-beam-filament');
    const recordEarlyAim = (dec: BotAimDecision): BotAimDecision => {
      if (controller !== undefined) {
        if (hasTwinBeamFilament && turretId !== 'ashrain' && dec.hasEngageable && !dec.holdFire) {
          const hit = resolveProjectedFirstHitPoint(
            turretId,
            dec.aimX,
            dec.aimY,
            engageable,
            appliedCardIds,
            Boolean(inRedline),
          );
          controller.pendingAimHitX = Number.isFinite(hit.x) ? hit.x : -1;
          controller.pendingAimHitY = Number.isFinite(hit.y) ? hit.y : -1;
        } else {
          controller.pendingAimHitX = -1;
          controller.pendingAimHitY = -1;
        }
      }
      return dec;
    };

    // [C1-2 / R32-2] Break Tide 10 Veilcaster's -45% unshreddable shieldTether by snapping to flank anchors
    // unless a non-Boss enemy is imminently breaching the defense line (simY >= 700). Never let a Boss
    // crossing simY >= 700 suppress its own charge_interrupt or tether-break priority.
    let hasImminentNonBossBreach = false;
    let hasCriticalNonBossBreach = false;
    let hasUrgentNonBossDefenseThreat = false;
    let interruptBoss: TelemetryAsherSnapshot | null = null;
    let ashencrownFloorTarget: TelemetryAsherSnapshot | null = null;
    const scorchUrgentYForFloor = SCORCH_WAKE_NEAR_DEATH_MIN_Y - 20;
    for (let i = 0; i < engageable.length; i += 1) {
      const a = engageable[i]!;
      if (!a.isBoss) {
        if (
          a.simY >= 640 ||
          (a.kind === 'flare-skitter' && a.simY >= 480) ||
          (isKilnRamEnraged(a) && a.simY >= 540) ||
          (isScorchWakeEliteAsher(a) && a.simY >= scorchUrgentYForFloor)
        ) {
          hasUrgentNonBossDefenseThreat = true;
        }
        if (a.simY >= 700) {
          hasImminentNonBossBreach = true;
          if (a.simY >= 770) {
            hasCriticalNonBossBreach = true;
          }
        }
      } else {
        if (
          a.shieldTetherActive !== true &&
          (a.telegraphKind === 'ranged_barrage' || a.telegraphKind === 'lunge_surge')
        ) {
          if (interruptBoss === null || a.simY > interruptBoss.simY) {
            interruptBoss = a;
          }
        }
        if (
          isAshencrownSnapshot(a) &&
          a.shieldTetherActive !== true &&
          !(Number.isFinite(a.shield) && a.shield > 0) &&
          (a.formIndex === 2 || a.formIndex === 3)
        ) {
          const safeMaxHp =
            Number.isFinite(a.maxHp) && a.maxHp > 0 ? a.maxHp : Math.max(1, a.hp);
          const minHpFloor =
            a.formIndex === 2
              ? Math.max(1, Math.ceil(safeMaxHp * ASHENCROWN_P3_HP_THRESHOLD_RATIO) + 1)
              : 1;
          if (a.hp <= minHpFloor + 1e-6) {
            if (
              ashencrownFloorTarget === null ||
              a.formIndex > ashencrownFloorTarget.formIndex ||
              (a.formIndex === ashencrownFloorTarget.formIndex && a.simY > ashencrownFloorTarget.simY)
            ) {
              ashencrownFloorTarget = a;
            }
          }
        }
      }
    }

    if (!hasImminentNonBossBreach) {
      const tetherAnchors = findVeilcasterTetherAnchors(engageable);
      if (tetherAnchors.length > 0) {
        const anchor = pickNearestTarget(tetherAnchors);
        const anchorDist = Math.hypot(anchor.simX - TURRET_X, anchor.simY - TURRET_Y);
        if (turretId === 'cinderlob') {
          const leadY = clamp(
            predictAsherWorldY(anchor, resolveCinderlobFuseSec(appliedCardIds), appliedCardIds, 0, 'cinderlob'),
            TOP_ENGAGE_Y,
            815,
          );
          return recordEarlyAim(clampAimResult(anchor.simX, leadY, true, false));
        }
        if (turretId !== 'mawbore' || anchorDist <= 740) {
          return recordEarlyAim(clampAimResult(anchor.simX, anchor.simY, true, false));
        }
      }
    }

    // [R26-1.2 / R32-2 / R38-3] Focus-fire an engageable Boss telegraphing ranged_barrage or lunge_surge
    // to trigger charge_interrupt (canceling barrage/lunge, knocking back Boss, and stripping 30% Ashencrown P2
    // shield). Wall-range Boss telegraphs (simY >= 640) AND mid-road ranged_barrage telegraphs (Veilcaster P2
    // simY=535 / Ashencrown P2 simY=565) override non-Boss breaches unless a non-Boss is touching the wall (>= 770).
    if (
      interruptBoss !== null &&
      (!hasImminentNonBossBreach ||
        ((interruptBoss.simY >= 640 || interruptBoss.telegraphKind === 'ranged_barrage') &&
          !hasCriticalNonBossBreach))
    ) {
      const bossDist = Math.hypot(interruptBoss.simX - TURRET_X, interruptBoss.simY - TURRET_Y);
      if (turretId === 'cinderlob') {
        const leadY = clamp(
          predictAsherWorldY(interruptBoss, resolveCinderlobFuseSec(appliedCardIds), appliedCardIds, 0, 'cinderlob'),
          TOP_ENGAGE_Y,
          815,
        );
        return recordEarlyAim(clampAimResult(interruptBoss.simX, leadY, true, false));
      }
      if (turretId === 'tidereel') {
        const rx = interruptBoss.simX - TURRET_X;
        const ry = interruptBoss.simY - TURRET_Y;
        const len = Math.hypot(rx, ry);
        if (len > 1e-3) {
          const apexDist = Math.min(820, len + 32);
          const clamped = clampPointAlongRay(
            rx / len,
            ry / len,
            apexDist,
            TOP_ENGAGE_Y + 16,
            MAX_AIM_Y,
          );
          return recordEarlyAim({
            aimX: clamped.x,
            aimY: clamped.y,
            hasEngageable: true,
            holdFire: false,
          });
        }
      }
      if (turretId !== 'mawbore' || bossDist <= 740) {
        return recordEarlyAim(clampAimResult(interruptBoss.simX, interruptBoss.simY, true, false));
      }
    }

    // [R94-2] When T20 Ashencrown has 0 shield and is pinned at its P3 1-HP clamp (1 shot kills climax Boss
    // and instantly banishes all non-boss adds unless a wall-touching breach >= 770 must be stopped) or P2
    // minHpFloor (1 shot crosses P2->P3 gate and ends swarm_tempo_surge when no urgent non-Boss threat exists),
    // focus Ashencrown directly across all 6 turrets instead of chasing zero-backlash escorts/specials.
    if (
      ashencrownFloorTarget !== null &&
      (ashencrownFloorTarget.formIndex === 3
        ? !hasCriticalNonBossBreach
        : !hasUrgentNonBossDefenseThreat)
    ) {
      const bossDist = Math.hypot(
        ashencrownFloorTarget.simX - TURRET_X,
        ashencrownFloorTarget.simY - TURRET_Y,
      );
      if (turretId === 'cinderlob') {
        const leadY = clamp(
          predictAsherWorldY(
            ashencrownFloorTarget,
            resolveCinderlobFuseSec(appliedCardIds),
            appliedCardIds,
            0,
            'cinderlob',
          ),
          TOP_ENGAGE_Y,
          815,
        );
        return recordEarlyAim(clampAimResult(ashencrownFloorTarget.simX, leadY, true, false));
      }
      if (turretId === 'tidereel') {
        const rx = ashencrownFloorTarget.simX - TURRET_X;
        const ry = ashencrownFloorTarget.simY - TURRET_Y;
        const len = Math.hypot(rx, ry);
        if (len > 1e-3) {
          const apexDist = Math.min(820, len + 32);
          const clamped = clampPointAlongRay(
            rx / len,
            ry / len,
            apexDist,
            TOP_ENGAGE_Y + 16,
            MAX_AIM_Y,
          );
          return recordEarlyAim({
            aimX: clamped.x,
            aimY: clamped.y,
            hasEngageable: true,
            holdFire: false,
          });
        }
      }
      if (turretId !== 'mawbore' || bossDist <= 740) {
        return recordEarlyAim(
          clampAimResult(ashencrownFloorTarget.simX, ashencrownFloorTarget.simY, true, false),
        );
      }
    }

    const rawAshencrownForm = detectActiveAshencrownForm(ashers);
    const ashencrownBacklashMap = findAshencrownBacklashEscortMap(engageable);
    const railPlan = resolveRailCorridorPlan(engageable, appliedCardIds, controller);
    if (controller !== undefined) {
      controller.railCorridorCommittedSide = railPlan.active ? railPlan.committedSide : 0;
    }
    const resolvedAimHeatRatio =
      liveHeatRatio !== undefined
        ? typeof liveHeatRatio === 'number' && Number.isFinite(liveHeatRatio) && liveHeatRatio >= 0
          ? liveHeatRatio
          : null
        : controller !== undefined &&
            typeof controller.lastHeatRatio === 'number' &&
            Number.isFinite(controller.lastHeatRatio) &&
            controller.lastHeatRatio >= 0
          ? controller.lastHeatRatio
          : null;
    const knownShotsFired =
      liveShotsFired !== undefined
        ? typeof liveShotsFired === 'number' &&
          Number.isFinite(liveShotsFired) &&
          liveShotsFired >= 0
          ? Math.trunc(liveShotsFired)
          : undefined
        : controller !== undefined &&
            typeof controller.lastShotsFired === 'number' &&
            Number.isFinite(controller.lastShotsFired) &&
            controller.lastShotsFired >= 0
          ? Math.trunc(controller.lastShotsFired)
          : undefined;
    const inColdBoreWindow =
      hasCard(appliedCardIds, 'chassis-cold-bore-chamber') &&
      !isCardExcludedForTurret('chassis-cold-bore-chamber', turretId) &&
      resolvedAimHeatRatio !== null &&
      resolvedAimHeatRatio <= COLD_BORE_COLD_THRESHOLD / 100 + 1e-6;
    const coldBoreActiveForShield =
      inColdBoreWindow && COLD_BORE_COLD_SHIELD_DMG_MULT > 1 + 1e-6;
    const alternatingActiveForAim =
      hasCard(appliedCardIds, 'chassis-alternating-barrels') &&
      !isCardExcludedForTurret('chassis-alternating-barrels', turretId) &&
      knownShotsFired !== undefined;
    const isAlternatingOddShot = alternatingActiveForAim && (knownShotsFired & 1) === 0;
    const isAlternatingEvenShot = alternatingActiveForAim && (knownShotsFired & 1) === 1;
    const oddShieldActive =
      isAlternatingOddShot && ALTERNATING_ODD_SHIELD_DMG_MULT > 1 + 1e-6;
    const combinedShieldMult =
      coldBoreActiveForShield && oddShieldActive
        ? Math.min(
            MAX_JOINT_CARD_SHIELD_DMG_MULT,
            COLD_BORE_COLD_SHIELD_DMG_MULT * ALTERNATING_ODD_SHIELD_DMG_MULT,
          )
        : coldBoreActiveForShield
          ? Math.min(MAX_JOINT_CARD_SHIELD_DMG_MULT, COLD_BORE_COLD_SHIELD_DMG_MULT)
          : oddShieldActive
            ? Math.min(MAX_JOINT_CARD_SHIELD_DMG_MULT, ALTERNATING_ODD_SHIELD_DMG_MULT)
            : 1;
    const coldBoreShieldBonusRatio = Math.max(0, combinedShieldMult - 1);
    const alternatingEvenUnshieldedBonus =
      isAlternatingEvenShot && coldBoreShieldBonusRatio <= 0 ? 0.25 : 0;

    const shrapnelWeightCache =
      turretId !== 'cinderlob' && hasCard(appliedCardIds, 'ballistics-shrapnel-deathburst')
        ? new Map<number, number>()
        : undefined;

    let baseDecision: BotAimDecision;
    switch (turretId) {
      case 'mawbore':
        baseDecision = decideMawboreAim(
          engageable,
          appliedCardIds,
          idleTicksSinceShot,
          Boolean(inRedline),
          railPlan,
          coldBoreShieldBonusRatio,
          ashencrownBacklashMap,
          shrapnelWeightCache,
          alternatingEvenUnshieldedBonus,
          inColdBoreWindow,
        );
        break;
      case 'cinderlob':
        baseDecision = decideCinderlobAim(
          engageable,
          appliedCardIds,
          rawAshencrownForm,
          railPlan,
          coldBoreShieldBonusRatio,
          ashencrownBacklashMap,
          alternatingEvenUnshieldedBonus,
          Boolean(inRedline),
        );
        break;
      case 'tidereel':
        baseDecision = decideTidereelAim(
          engageable,
          appliedCardIds,
          Boolean(inRedline),
          railPlan,
          coldBoreShieldBonusRatio,
          ashencrownBacklashMap,
          shrapnelWeightCache,
          alternatingEvenUnshieldedBonus,
          inColdBoreWindow,
        );
        break;
      case 'ridgebreaker':
      case 'ashlance':
        baseDecision = decidePiercingRayAim(
          turretId,
          engageable,
          appliedCardIds,
          Boolean(inRedline),
          knownShotsFired,
          railPlan,
          coldBoreShieldBonusRatio,
          ashencrownBacklashMap,
          shrapnelWeightCache,
          alternatingEvenUnshieldedBonus,
          inColdBoreWindow,
        );
        break;
      case 'ashrain': {
        baseDecision = shouldUseAshrainPiercingRayAim(
          engageable,
          appliedCardIds,
          Boolean(inRedline),
          knownShotsFired,
          inColdBoreWindow,
        )
          ? decidePiercingRayAim(
              turretId,
              engageable,
              appliedCardIds,
              Boolean(inRedline),
              knownShotsFired,
              railPlan,
              coldBoreShieldBonusRatio,
              ashencrownBacklashMap,
              shrapnelWeightCache,
              alternatingEvenUnshieldedBonus,
              inColdBoreWindow,
            )
          : decideAshrainAim(
              engageable,
              appliedCardIds,
              railPlan,
              coldBoreShieldBonusRatio,
              ashencrownBacklashMap,
              shrapnelWeightCache,
              alternatingEvenUnshieldedBonus,
            );
        break;
      }
      default:
        baseDecision = decideAshrainAim(
          engageable,
          appliedCardIds,
          railPlan,
          coldBoreShieldBonusRatio,
          ashencrownBacklashMap,
          shrapnelWeightCache,
          alternatingEvenUnshieldedBonus,
        );
        break;
    }

    return maybeApplyTwinBeamFilamentAim(
      turretId,
      baseDecision,
      engageable,
      appliedCardIds,
      hasImminentNonBossBreach,
      rawAshencrownForm,
      idleTicksSinceShot,
      controller,
      railPlan,
      ashencrownBacklashMap,
      Boolean(inRedline),
      inColdBoreWindow,
    );
  }

  function decideThrottleAction(
    policy: BotPolicyName,
    turretId: string,
    snapshot: BotThrottleInput,
    controller: BotControllerState,
    appliedCardIds: readonly string[],
  ): BotThrottleDecision {
    const turret = snapshot.turret;
    if (!turret || !Number.isFinite(turret.maxHeat) || !(turret.maxHeat > 0)) {
      controller.lastHeatRatio = -1;
      controller.lastLiveVentBarrierHp = -1;
      controller.hadBreachfangP3LungePrevTick = false;
      controller.prevBulwarkHadSemicircleTarget = false;
      controller.bulwarkCeaseFireTicks = 0;
      controller.emberHoldFireTicks = 0;
      controller.bulwarkPreReloadEmberTicks = 0;
      controller.bulwarkCycleEmberYieldTicks = -1;
      controller.lastEmberShotTick = -1;
      controller.lastObservedKills = -1;
      controller.prevCloseDefenseAsherIds = [];
      controller.prevCloseDefenseAsherYs = [];
      controller.prevCloseDefenseAsherSpeeds = [];
      controller.prevCloseDefenseAsherIsBoss = [];
      controller.bulwarkRebuiltInTide = 0;
      controller.kilnDraftPhaseKnown = false;
      controller.kilnDraftCombatTicks = 0;
      controller.kilnDraftForcedActiveUntilTick = -1000;
      controller.weldDroneBarrierGrantedInTide = 0;
      controller.weldDroneHullRepairedInTide = 0;
      controller.lastLiveTurretHp = -1;
      controller.pendingAimHitX = -1;
      controller.pendingAimHitY = -1;
      controller.railCorridorCommittedSide = 0;
      if (!hasCard(appliedCardIds, 'chassis-twin-beam-filament')) {
        controller.lastAimHitX = -1;
        controller.lastAimHitY = -1;
        controller.filamentAnchorX = -1;
        controller.filamentAnchorY = -1;
        controller.filamentAnchorTick = -1000;
      }
      return { action: 'none', holdFire: false, safeCeiling: 0.89 };
    }

    const currentTier = clampTier(turret.throttleTier);
    const maxHeatSafe = turret.maxHeat;
    const heatIsFinite = Number.isFinite(turret.heat);
    const safeHeat = heatIsFinite ? turret.heat : maxHeatSafe;
    const heatRatio = clamp(safeHeat / maxHeatSafe, 0, 1.5);
    const tick = Number.isFinite(snapshot.tick) ? snapshot.tick : 0;
    const currentTide =
      typeof snapshot.tide === 'number' && Number.isFinite(snapshot.tide)
        ? Math.trunc(snapshot.tide)
        : null;

    const ashencrownForm = detectActiveAshencrownForm(snapshot.ashers);
    const hasRedlineGov = hasCard(appliedCardIds, 'chassis-redline-governor');
    const hasCryoInversion = hasCard(appliedCardIds, 'chassis-cryo-inversion-core');
    const hasSlagBleedCooler = hasCard(appliedCardIds, 'chassis-slag-bleed-cooler');
    const hasEmergencyBulkhead = hasCard(appliedCardIds, 'survival-emergency-bulkhead');
    const hasCasingBypass = hasCard(appliedCardIds, 'ballistics-casing-bypass');
    const hasKilnDraftBellows = hasCard(appliedCardIds, 'tide-kiln-draft-bellows');
    const hasThermalShieldCapacitor = hasCard(appliedCardIds, 'survival-thermal-shield-capacitor');
    const hasThermalSinkTower = hasCard(appliedCardIds, 'chassis-thermal-sink-tower');
    const hasSlagPlateConverter = hasCard(appliedCardIds, 'survival-slag-plate-converter');
    const hasTwinBeamFilament = hasCard(appliedCardIds, 'chassis-twin-beam-filament');
    const hasKineticBulwarkSlam = hasCard(appliedCardIds, 'survival-kinetic-bulwark-slam');
    const hasGlobalZeroKnockback =
      hasCard(appliedCardIds, 'ballistics-gravity-tether') ||
      hasCard(appliedCardIds, 'ballistics-vacuum-slipstream');
    const hasWeldDroneBay = hasCard(appliedCardIds, 'survival-weld-drone-bay');
    const hasKillVent = hasCard(appliedCardIds, 'chassis-kill-vent');
    const hasPurgeShield = hasCard(appliedCardIds, 'survival-emergency-purge-shield');
    const hasEmberDetonator = hasCard(appliedCardIds, 'ballistics-ember-detonator');
    let hasHeatFlareTelegraph = false;
    let hasHeavyHeatFlareTelegraph = false;
    let heatFlareTelegraphTicksLeft: number | null = null;
    let hasActiveHeavyHeatFlareBoss = false;
    let hasBossInterruptTelegraph = false;
    let hasBreachfangP3LungeHeat = false;
    let hasUrgentCloseSpecial = false;
    let hasCasingBypassTarget = false;
    let hasLiveBoss = false;
    let livingAsherCount = 0;
    let engageableNonBossCount = 0;
    let hasQuietRangedThreat = false;
    let hasEnemyInSlagBand = false;
    let bulwarkInSemicircleCount = 0;
    let bulwarkHasSubstantialTarget = false;
    let bulwarkMinTicksToWallInside = Number.POSITIVE_INFINITY;
    let bulwarkMinTicksToWallOutside = Number.POSITIVE_INFINITY;
    let imminentHexerCount = 0;
    let approachingHexerCount = 0;
    let imminentAsherThreat = 0;
    let approachingAsherThreat = 0;
    const nextNearScorchWakeIds: number[] = [];
    const nextNearScorchWakeYs: number[] = [];
    const nextCloseDefenseAsherIds: number[] = [];
    const nextCloseDefenseAsherYs: number[] = [];
    const nextCloseDefenseAsherSpeeds: number[] = [];
    const nextCloseDefenseAsherIsBoss: boolean[] = [];
    let maxAsherSimY = 0;
    let maxNonBossSimY = 0;
    let hasCryoBreachingBossFinish = false;
    let hasCryoImminentBossKill = false;
    let hasCryoWallContactLowPlayerBoss = false;
    const playerLowHpForCryoFinish =
      typeof snapshot.hp === 'number' &&
      Number.isFinite(snapshot.hp) &&
      snapshot.hp > 0 &&
      (snapshot.hp <= 30 ||
        (typeof snapshot.maxHp === 'number' &&
          Number.isFinite(snapshot.maxHp) &&
          snapshot.maxHp > 0 &&
          snapshot.hp / snapshot.maxHp <= 0.35 + 1e-9));
    let hasEnemyInQuenchCone = false;
    const hasExplicitAim =
      typeof snapshot.aimX === 'number' &&
      typeof snapshot.aimY === 'number' &&
      Number.isFinite(snapshot.aimX) &&
      Number.isFinite(snapshot.aimY);
    const quenchAimAngle = hasExplicitAim
      ? Math.atan2(snapshot.aimY! - TURRET_Y, snapshot.aimX! - TURRET_X)
      : 0;
    const QUENCH_HALF_ANGLE_RAD = (QUENCH_CONE_HALF_ANGLE_DEG * Math.PI) / 180;
    const spitterStopBonusPx = resolveSpitterStopBonusPx(appliedCardIds, turretId, 495, 14);
    const hexerStopBonusPx = resolveSpitterStopBonusPx(appliedCardIds, turretId, 405, 16);
    const hexerApproachY = Math.max(TOP_ENGAGE_Y, 400 - hexerStopBonusPx);
    const hexerImminentY = Math.max(TOP_ENGAGE_Y, 412 - hexerStopBonusPx);
    const quietRangedThreatY = Math.max(TOP_ENGAGE_Y, 320 - spitterStopBonusPx);
    if (Array.isArray(snapshot.ashers)) {
      for (let i = 0; i < snapshot.ashers.length; i += 1) {
        const a = snapshot.ashers[i];
        if (!a || !Number.isFinite(a.hp) || !(a.hp > 0)) {
          continue;
        }
        livingAsherCount += 1;
        if (a.isBoss) {
          hasLiveBoss = true;
        }
        if (Number.isFinite(a.simY)) {
          if (a.simY > maxAsherSimY) {
            maxAsherSimY = a.simY;
          }
          if (!a.isBoss && a.simY > maxNonBossSimY) {
            maxNonBossSimY = a.simY;
          }
          if (hasKineticBulwarkSlam && a.simY >= BULWARK_REBUILD_MIN_Y - 48) {
            const rawCloseSpeed = estimateAsherWorldSpeed(
              a,
              appliedCardIds,
              ashencrownForm,
              true,
              turretId,
            );
            const upperCloseSpeed =
              !a.isBoss && a.kind === 'kiln-ram' && !isKilnRamEnraged(a) && rawCloseSpeed > 0
                ? rawCloseSpeed * 2.2
                : rawCloseSpeed;
            nextCloseDefenseAsherIds.push(a.id);
            nextCloseDefenseAsherYs.push(a.simY);
            nextCloseDefenseAsherSpeeds.push(upperCloseSpeed);
            nextCloseDefenseAsherIsBoss.push(Boolean(a.isBoss));
          }
        }
        if (isEngageableAsher(a)) {
          if (
            a.isBoss &&
            a.shieldTetherActive !== true &&
            Number.isFinite(a.simY) &&
            a.simY >= 700
          ) {
            const bossEffHp =
              a.hp + (typeof a.shield === 'number' && Number.isFinite(a.shield) ? a.shield : 0);
            const bossMaxHpSafe =
              typeof a.maxHp === 'number' && Number.isFinite(a.maxHp) && a.maxHp > 0 ? a.maxHp : 0;
            const bossHpRatio = bossMaxHpSafe > 0 ? bossEffHp / bossMaxHpSafe : 1;
            const isImminentBossKill = bossEffHp <= 250 || bossHpRatio <= 0.04 + 1e-9;
            const isWallContactLowPlayer = a.simY >= 800 && playerLowHpForCryoFinish;
            if (isImminentBossKill) {
              hasCryoImminentBossKill = true;
            }
            if (isWallContactLowPlayer) {
              hasCryoWallContactLowPlayerBoss = true;
            }
            if (
              isImminentBossKill ||
              bossHpRatio <= 0.15 + 1e-9 ||
              bossEffHp <= 600 ||
              (a.simY >= 800 && (bossHpRatio <= 0.25 + 1e-9 || playerLowHpForCryoFinish))
            ) {
              hasCryoBreachingBossFinish = true;
            }
          }
          if (!a.isBoss) {
            engageableNonBossCount += 1;
            if (
              ((a.kind === 'ember-spitter' || a.kind === 'scorch-hexer') &&
                a.simY >= quietRangedThreatY) ||
              (a.kind === 'ash-warder' && a.simY >= 320)
            ) {
              hasQuietRangedThreat = true;
            }
          }
          if (hasSlagBleedCooler && Number.isFinite(a.simY)) {
            const slagRadius =
              typeof a.radius === 'number' && Number.isFinite(a.radius) && a.radius > 0
                ? a.radius
                : a.isBoss
                  ? 44
                  : 17;
            if (
              820 - a.simY <= SLAG_BLEED_BAND_DEPTH_PX + slagRadius + 1e-9 &&
              a.simY <= 820 + slagRadius + 1e-9
            ) {
              hasEnemyInSlagBand = true;
            }
          }
          if (hasKineticBulwarkSlam && Number.isFinite(a.simX) && Number.isFinite(a.simY)) {
            const bRadius =
              typeof a.radius === 'number' && Number.isFinite(a.radius) && a.radius > 0
                ? a.radius
                : a.isBoss
                  ? 44
                  : 17;
            const bDx = a.simX - TURRET_X;
            const bDy = a.simY - 820;
            const bReach = BULWARK_SLAM_RADIUS_PX + bRadius;
            const inBulwarkSemicircle =
              a.simY <= 820 + bRadius + 1e-9 && bDx * bDx + bDy * bDy <= bReach * bReach + 1e-9;
            // ash-warder has attackRange=0, speed=38, contactDamage=6 (melee wall breacher — NOT standoff)
            const isRangedStandoff =
              a.kind === 'ember-spitter' || a.kind === 'scorch-hexer';
            if (!isRangedStandoff) {
              const estSpeedPxPerSec = estimateAsherWorldSpeed(
                a,
                appliedCardIds,
                ashencrownForm,
                true,
                turretId,
              );
              const distToWall = Math.max(0, 820 - bRadius - a.simY);
              const ticksToWall =
                estSpeedPxPerSec > 1e-3
                  ? (distToWall / estSpeedPxPerSec) * 60
                  : Number.POSITIVE_INFINITY;
              if (inBulwarkSemicircle) {
                if (ticksToWall < bulwarkMinTicksToWallInside) {
                  bulwarkMinTicksToWallInside = ticksToWall;
                }
              } else if (ticksToWall < bulwarkMinTicksToWallOutside) {
                bulwarkMinTicksToWallOutside = ticksToWall;
              }
            }
            if (inBulwarkSemicircle) {
              bulwarkInSemicircleCount += 1;
              const effHp =
                (Number.isFinite(a.hp) ? a.hp : 0) +
                (typeof a.shield === 'number' && Number.isFinite(a.shield) ? a.shield : 0);
              if (
                a.isBoss ||
                a.kind === 'slag-carapace' ||
                a.kind === 'slag-aegis' ||
                a.kind === 'kiln-ram' ||
                a.kind === 'fissure-husk' ||
                a.kind === 'ash-warder' ||
                effHp >= 90 ||
                (a.simY >= 680 && effHp >= 35)
              ) {
                bulwarkHasSubstantialTarget = true;
              }
            }
          }
        }
        // [R51-2 / R76-3] Track engageable shielded, Boss, bastion elite, or heavy-hardness targets for Q5 #31 ballistics-casing-bypass T1->T2 pulsing
        if (
          !hasCasingBypassTarget &&
          isEngageableAsher(a) &&
          (a.shield > 0 ||
            a.isBoss ||
            a.eliteAffix === 'bastion' ||
            (typeof a.name === 'string' && a.name.indexOf('磐甲') >= 0) ||
            (typeof a.effectiveHardness === 'number' &&
              Number.isFinite(a.effectiveHardness) &&
              a.effectiveHardness >= 0.4 - 1e-9) ||
            a.kind === 'slag-aegis' ||
            a.kind === 'slag-carapace' ||
            a.kind === 'ash-warder' ||
            a.kind === 'cinder-brood' ||
            a.kind === 'kiln-ram')
        ) {
          hasCasingBypassTarget = true;
        }
        // [R34-1B / R35-3] True directional cryo-cone check for #23 quench-discharge
        // (cardsExpansion.ts: engageable only, live a.radius, dist <= QUENCH_RANGE_PX + r, within aim cone)
        if (!hasEnemyInQuenchCone && isEngageableAsher(a)) {
          const fallbackRadius = a.isBoss
            ? 44
            : a.kind === 'slag-carapace' || a.kind === 'slag-aegis'
              ? 20
              : a.kind === 'ash-dragger' ||
                  a.kind === 'fissure-husk' ||
                  a.kind === 'ember-spitter' ||
                  a.kind === 'scorch-hexer'
                ? 12
                : 10;
          const quenchTargetRadius =
            typeof a.radius === 'number' && Number.isFinite(a.radius) && a.radius > 0
              ? a.radius
              : fallbackRadius;
          const dx = a.simX - TURRET_X;
          const dy = a.simY - TURRET_Y;
          const dist = Math.hypot(dx, dy);
          if (dist <= QUENCH_RANGE_PX + quenchTargetRadius) {
            if (!hasExplicitAim || dist <= quenchTargetRadius) {
              hasEnemyInQuenchCone = true;
            } else {
              let deltaAngle = Math.abs(Math.atan2(dy, dx) - quenchAimAngle);
              if (deltaAngle > Math.PI) {
                deltaAngle = 2 * Math.PI - deltaAngle;
              }
              const angularAllowance =
                QUENCH_HALF_ANGLE_RAD + Math.asin(clamp(quenchTargetRadius / dist, 0, 1));
              if (deltaAngle <= angularAllowance) {
                hasEnemyInQuenchCone = true;
              }
            }
          }
        }
        if (
          a.isBoss &&
          a.hp > 0 &&
          a.formIndex === 2 &&
          (a.kind === 'tidebringer-ironspine' ||
            a.kind === 'tidebringer-breachfang' ||
            (typeof a.name === 'string' &&
              (a.name.indexOf('铁脊') >= 0 || a.name.indexOf('蚀壁') >= 0)))
        ) {
          hasActiveHeavyHeatFlareBoss = true;
        }
        if (a.telegraphKind === 'heat_flare') {
          hasHeatFlareTelegraph = true;
          const maybeTeleTicks = (
            a as TelemetryAsherSnapshot & { readonly telegraphTicksLeft?: unknown }
          ).telegraphTicksLeft;
          if (
            typeof maybeTeleTicks === 'number' &&
            Number.isFinite(maybeTeleTicks) &&
            maybeTeleTicks >= 0
          ) {
            const truncTele = Math.trunc(maybeTeleTicks);
            if (heatFlareTelegraphTicksLeft === null || truncTele < heatFlareTelegraphTicksLeft) {
              heatFlareTelegraphTicksLeft = truncTele;
            }
          }
          const isAshencrown =
            a.kind === 'tidebringer-ashencrown' ||
            (typeof a.name === 'string' && a.name.indexOf('终烬') >= 0);
          if (!isAshencrown) {
            hasHeavyHeatFlareTelegraph = true;
          }
        }
        // [R38-3] Detect engageable Boss ranged_barrage / lunge_surge interrupt windows so throttle
        // neither enters/holds #16 manual vent nor starves light turrets in Tier 0 at 0.79..0.84 heat.
        if (
          a.isBoss &&
          isEngageableAsher(a) &&
          a.shieldTetherActive !== true &&
          (a.telegraphKind === 'ranged_barrage' || a.telegraphKind === 'lunge_surge')
        ) {
          hasBossInterruptTelegraph = true;
        }
        // [R66-1] Tide 15 Breachfang P3 lunge_surge (src/data/tidebringers.ts:313-321,
        // src/sim/tidebringer.ts:2415-2426) unconditionally fires applyTurretHeatFlare(state, 5, events)
        // on launch if the 7% HP chargeInterrupt fails (zero cease-fire counterplay).
        if (
          a.isBoss &&
          a.hp > 0 &&
          !a.invulnerable &&
          a.formIndex === 3 &&
          (a.kind === 'tidebringer-breachfang' ||
            (typeof a.name === 'string' && a.name.indexOf('蚀壁') >= 0)) &&
          a.telegraphKind === 'lunge_surge'
        ) {
          hasBreachfangP3LungeHeat = true;
        }
        // [R31-1 / R41-A2 / R46-4 / R47-B3 / R81-1] Account for non-telegraphed heat-on-hit ashers:
        // #8 scorch-hexer (+9 at stopY=415, or 385 under #41 storm-pylon-surge) only when near stop/cast range
        // (simY >= 400 - spitterStopBonusPx, capped to 2 simultaneous casts with parked casting hexers at
        // simY >= 412 - spitterStopBonusPx prioritized regardless of snapshot array order), and #10 flare-skitter
        // (+10 on breach) only at near-wall collision risk (simY>=600 normal / >=560 surge elite; imminent >=640 / >=600).
        if (Number.isFinite(a.simY)) {
          if (a.kind === 'scorch-hexer' && a.simY >= hexerApproachY) {
            if (a.simY >= hexerImminentY) {
              imminentHexerCount += 1;
            } else {
              approachingHexerCount += 1;
            }
          } else if (a.kind === 'flare-skitter') {
            // [R54-2] Commit 35U R2: pull reserve (575 normal / 545 surge) & imminent (620 normal / 580 surge)
            // earlier before y = 600 0.60 KB floor & progressive 1.05x->1.35x fuse sprint lock-in.
            const isSurgeSkitter = isSurgeEliteAsher(a);
            const skitterReserveY = isSurgeSkitter ? 545 : 575;
            const skitterImminentY = isSurgeSkitter ? 580 : 620;
            if (a.simY >= skitterImminentY) {
              imminentAsherThreat += 10 / maxHeatSafe;
            } else if (a.simY >= skitterReserveY) {
              approachingAsherThreat += 10 / maxHeatSafe;
            }
          }
          // [R48-A1 / R50-1 / R50-2 / R50-6] Commit E5 (#12 kiln-ram) & Commit E9 (#5 cinder-dart) scorch-wake elites:
          // dynamic SSOT near-death heat (+8 at y >= 560) and breach heat (+12 on contact) without double-counting
          // (+8 imminent + delta +4 approaching = +12 total inside [640, scorchWakeImminentY)).
          if (isScorchWakeEliteAsher(a)) {
            if (a.simY >= SCORCH_WAKE_NEAR_DEATH_MIN_Y - 10) {
              nextNearScorchWakeIds.push(a.id);
              nextNearScorchWakeYs.push(a.simY);
            }
            const isFastScorchDart = a.kind === 'cinder-dart';
            const isFastOrNearEnrage =
              isFastScorchDart ||
              isKilnRamEnraged(a) ||
              (a.kind === 'kiln-ram' && a.maxHp > 0 && a.hp / a.maxHp <= 0.6 + 1e-9);
            const scorchWakeImminentY = isFastOrNearEnrage ? 660 : 700;
            const nearDeathTriggerY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - (isFastScorchDart ? 12 : 5);
            const nearDeathRampY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - (isFastScorchDart ? 75 : 45);
            if (a.simY >= scorchWakeImminentY) {
              imminentAsherThreat +=
                Math.max(SCORCH_WAKE_BREACH_HEAT, SCORCH_WAKE_NEAR_DEATH_HEAT) / maxHeatSafe;
            } else if (SCORCH_WAKE_NEAR_DEATH_HEAT > 0 && a.simY >= nearDeathTriggerY) {
              const nonDyingHeavyUnderGov = hasRedlineGov && a.simY < 640 && a.hp + a.shield > 360;
              if (nonDyingHeavyUnderGov) {
                approachingAsherThreat += SCORCH_WAKE_NEAR_DEATH_HEAT / maxHeatSafe;
              } else {
                imminentAsherThreat += SCORCH_WAKE_NEAR_DEATH_HEAT / maxHeatSafe;
              }
              if (a.simY >= 640 && SCORCH_WAKE_BREACH_HEAT > SCORCH_WAKE_NEAR_DEATH_HEAT) {
                approachingAsherThreat +=
                  (SCORCH_WAKE_BREACH_HEAT - SCORCH_WAKE_NEAR_DEATH_HEAT) / maxHeatSafe;
              }
            } else if (SCORCH_WAKE_NEAR_DEATH_HEAT > 0 && a.simY >= nearDeathRampY) {
              approachingAsherThreat += SCORCH_WAKE_NEAR_DEATH_HEAT / maxHeatSafe;
              if (a.simY >= 640 && SCORCH_WAKE_BREACH_HEAT > SCORCH_WAKE_NEAR_DEATH_HEAT) {
                approachingAsherThreat +=
                  (SCORCH_WAKE_BREACH_HEAT - SCORCH_WAKE_NEAR_DEATH_HEAT) / maxHeatSafe;
              }
            } else if (a.simY >= 640) {
              approachingAsherThreat += SCORCH_WAKE_BREACH_HEAT / maxHeatSafe;
            }
          }
          if (
            (a.kind === 'flare-skitter' && a.simY >= 480) ||
            (isKilnRamEnraged(a) && a.simY >= 520)
          ) {
            hasUrgentCloseSpecial = true;
          }
        }
      }
    }
    const imminentNonHexerThreat = imminentAsherThreat;
    const cappedImminentHexers = Math.min(2, imminentHexerCount);
    const cappedApproachingHexers = Math.min(2 - cappedImminentHexers, approachingHexerCount);
    imminentAsherThreat += (cappedImminentHexers * 9) / maxHeatSafe;
    approachingAsherThreat += (cappedApproachingHexers * 9) / maxHeatSafe;

    // [R47-B4] Unconditionally reset transient shift/RMB dwell & pending-ack state across tide transitions
    // and backward tick resets (for ALL loadouts, including cardless) so prior-tide state never bleeds into Tide N+1.
    const isTideTransition =
      currentTide !== null &&
      controller.lastObservedTide !== null &&
      currentTide !== controller.lastObservedTide;
    const isBackwardTickReset =
      controller.lastSeenTick >= 0 && tick < controller.lastSeenTick;
    if (isTideTransition || isBackwardTickReset) {
      controller.lastShiftAction = 'none';
      controller.lastThrottleHoldFire = false;
      controller.lastThrottleHoldReason = 'none';
      controller.holdFireStartTick = -1000;
      controller.holdFireStartHeatRatio = -1;
      controller.holdFireStartMaxAsherSimY = -1;
      controller.holdFireStartMaxNonBossSimY = -1;
      controller.pendingTargetTier = null;
      controller.lastThrottleTick = -1000;
      controller.lastHoldFire = false;
      controller.heatFlareStartTick = -1000;
      controller.hadBreachfangP3LungePrevTick = false;
      controller.prevNearScorchWakeIds = [];
      controller.prevNearScorchWakeYs = [];
      controller.prevCloseDefenseAsherIds = [];
      controller.prevCloseDefenseAsherYs = [];
      controller.prevCloseDefenseAsherSpeeds = [];
      controller.prevCloseDefenseAsherIsBoss = [];
      controller.bulwarkRebuiltInTide = 0;
      controller.kilnDraftForcedActiveUntilTick = -1000;
      if (isTideTransition) {
        controller.kilnDraftPhaseKnown = hasKilnDraftBellows;
        controller.kilnDraftCombatTicks = 0;
      } else {
        controller.kilnDraftPhaseKnown = hasKilnDraftBellows && tick >= 0 && tick <= 3;
        controller.kilnDraftCombatTicks = controller.kilnDraftPhaseKnown ? Math.trunc(tick) : 0;
      }
      controller.slagBleedCoolCycleActive = false;
      controller.slagBleedCoolStartTick = -1000;
      controller.bulwarkSlamCycleActive = false;
      controller.bulwarkSlamHoldStartTick = -1000;
      controller.bulwarkSlamCooldownUntilTick = -1000;
      controller.bulwarkReactiveAbsorbedAccum = 0;
      controller.prevBulwarkHadSemicircleTarget = false;
      controller.bulwarkCeaseFireTicks = 0;
      controller.emberHoldFireTicks = 0;
      controller.bulwarkPreReloadEmberTicks = 0;
      controller.bulwarkCycleEmberYieldTicks = -1;
      controller.lastEmberShotTick = -1000;
      controller.lastObservedKills =
        typeof snapshot.kills === 'number' &&
        Number.isFinite(snapshot.kills) &&
        snapshot.kills >= 0
          ? Math.trunc(snapshot.kills)
          : -1;
      controller.weldDroneBarrierGrantedInTide = 0;
      controller.weldDroneHullRepairedInTide = 0;
      controller.lastLiveTurretHp = -1;
      controller.bulkheadTriggeredTide = -1;
      controller.bulkheadBoostEndTick = -1000;
      controller.ventBarrierCycleActive = false;
      controller.ventBarrierArmed = false;
      controller.lastLiveVentBarrierHp = -1;
      controller.aegisLastT0ShotTick = -1000;
      controller.aegisNoGainT0Ticks = 0;
      controller.aegisForgeCycleT0Ticks = 0;
      controller.aegisT0BarrierDamageSeen = false;
      controller.aegisForgeExhaustedForTide = false;
      controller.aegisForgeBackoffUntilTick = -1000;
      controller.aegisRecentShiftTicks = [];
      if (isBackwardTickReset) {
        controller.aegisForgedInTide = 0;
      }
      controller.lastAimHitX = -1;
      controller.lastAimHitY = -1;
      controller.filamentAnchorX = -1;
      controller.filamentAnchorY = -1;
      controller.filamentAnchorTick = -1000;
      controller.railCorridorCommittedSide = 0;
      controller.lastShotsFired =
        isTideTransition &&
        typeof turret.shotsFired === 'number' &&
        Number.isFinite(turret.shotsFired) &&
        turret.shotsFired >= 0
          ? Math.trunc(turret.shotsFired)
          : -1;
      if (isBackwardTickReset) {
        controller.detectedShotCount = 0;
        controller.maxObservedTickDelta = 1;
      }
    }
    if (currentTide !== null) {
      controller.lastObservedTide = currentTide;
    }
    if (turret.overheated || !hasHeatFlareTelegraph) {
      controller.heatFlareStartTick = -1000;
    } else if (controller.heatFlareStartTick < 0) {
      controller.heatFlareStartTick = tick;
    }

    const prevHeatRatio = controller.lastHeatRatio;
    const prevHoldFire = controller.lastHoldFire;
    const prevObservedTier = controller.lastObservedTier;
    const prevHadHeatFlare = controller.hadHeatFlarePrevTick;
    const prevHadBreachfangP3Lunge = controller.hadBreachfangP3LungePrevTick;
    const prevSeenTick = controller.lastSeenTick;
    const isHitstopNow = Number.isFinite(snapshot.hitstopMs) && snapshot.hitstopMs > 0;
    const tickDelta =
      controller.lastSeenTick < 0
        ? isHitstopNow
          ? 0
          : 1
        : tick > controller.lastSeenTick
          ? Math.min(tick - controller.lastSeenTick, 12)
          : 0;
    controller.lastSeenTick = tick;
    // [R102-3] Track #27 tide-kiln-draft-bellows deterministic tide-combat wind cycle (540t calm / 330t wind);
    // anchor on clean tide start or tick <= 3, fail closed (phaseKnown=false) on mid-tide cold starts.
    if (!hasKilnDraftBellows) {
      controller.kilnDraftPhaseKnown = false;
      controller.kilnDraftCombatTicks = 0;
      controller.kilnDraftForcedActiveUntilTick = -1000;
    } else if (!isTideTransition && !isBackwardTickReset) {
      if (prevSeenTick < 0) {
        if (tick >= 0 && tick <= 3) {
          controller.kilnDraftPhaseKnown = true;
          controller.kilnDraftCombatTicks = Math.trunc(tick);
        } else {
          controller.kilnDraftPhaseKnown = false;
          controller.kilnDraftCombatTicks = 0;
        }
      } else if (controller.kilnDraftPhaseKnown && tickDelta > 0) {
        controller.kilnDraftCombatTicks += tickDelta;
      }
    }
    // [R54-1] Track effective ticks-per-frame across hitstop freeze frames (tickDelta === 0)
    // so ventCeaseFireWindow never shrinks from 12t/14t back to 10t at tpf=2/3 during hitstop.
    if (tickDelta > 0 && tickDelta <= 4) {
      const prevMaxDelta =
        typeof controller.maxObservedTickDelta === 'number' &&
        Number.isFinite(controller.maxObservedTickDelta)
          ? controller.maxObservedTickDelta
          : 1;
      controller.maxObservedTickDelta = Math.max(prevMaxDelta, Math.min(3, tickDelta));
    }
    const explicitTpf =
      typeof snapshot.ticksPerFrame === 'number' && Number.isFinite(snapshot.ticksPerFrame)
        ? clamp(Math.trunc(snapshot.ticksPerFrame), 1, 3)
        : 0;
    const observedTpf =
      typeof controller.maxObservedTickDelta === 'number' &&
      Number.isFinite(controller.maxObservedTickDelta)
        ? clamp(Math.trunc(controller.maxObservedTickDelta), 1, 3)
        : 1;
    const effectiveTpf = explicitTpf > 0 ? explicitTpf : observedTpf;
    const holdFireInputLagFrames =
      typeof snapshot.holdFireInputLagFrames === 'number' &&
      Number.isFinite(snapshot.holdFireInputLagFrames)
        ? Math.trunc(snapshot.holdFireInputLagFrames) <= 0
          ? 0
          : 1
        : 1;
    const hasGearshiftSurge = hasCard(appliedCardIds, 'chassis-gearshift-surge');
    const hasQuenchDischarge = hasCard(appliedCardIds, 'chassis-quench-discharge');
    const hasAegisDischarge = hasCard(appliedCardIds, 'survival-aegis-discharge');
    const rawVentBarrierHp = turret.ventBarrierHp;
    const hasLiveVentBarrier =
      typeof rawVentBarrierHp === 'number' && Number.isFinite(rawVentBarrierHp);
    const liveVentBarrierHp = hasLiveVentBarrier ? Math.max(0, rawVentBarrierHp) : null;
    const prevLiveVentBarrierHp =
      typeof controller.lastLiveVentBarrierHp === 'number' &&
      Number.isFinite(controller.lastLiveVentBarrierHp)
        ? controller.lastLiveVentBarrierHp
        : -1;
    const prevBulwarkHadSemicircleTarget = controller.prevBulwarkHadSemicircleTarget === true;
    const liveTurretHp =
      typeof snapshot.hp === 'number' && Number.isFinite(snapshot.hp) && snapshot.hp >= 0
        ? snapshot.hp
        : null;
    const liveTurretMaxHp =
      typeof snapshot.maxHp === 'number' && Number.isFinite(snapshot.maxHp) && snapshot.maxHp > 0
        ? snapshot.maxHp
        : null;
    const prevLiveTurretHp =
      typeof controller.lastLiveTurretHp === 'number' &&
      Number.isFinite(controller.lastLiveTurretHp)
        ? controller.lastLiveTurretHp
        : -1;
    const ventBarrierMaxCap = hasAegisDischarge
      ? Math.max(36, AEGIS_MIN_MAX_BARRIER)
      : hasKineticBulwarkSlam
        ? Math.max(36, BULWARK_MIN_MAX_BARRIER)
        : 36;
    const ventBarrierAlreadyFull =
      liveVentBarrierHp !== null && liveVentBarrierHp >= ventBarrierMaxCap - 1e-9;
    const ventBarrierWasAlreadyFullBeforeTick =
      liveVentBarrierHp !== null && prevLiveVentBarrierHp >= ventBarrierMaxCap - 1e-9;
    const isNewAegisTide = currentTide !== null && controller.aegisTide !== currentTide;
    const preSyncAegisBarrierBudget = isNewAegisTide
      ? (liveVentBarrierHp ?? controller.aegisBarrierBudget)
      : controller.aegisBarrierBudget;

    // [R39-2 / R40-2 / R47-A / R56-4 / Commit Q8] Mirror live #49 survival-aegis-discharge:
    // when live turret.ventBarrierHp is present, sync controller.aegisBarrierBudget directly each tick
    // (authoritative breach absorption, shared #16/#49/#50/#59 pool & landed hits); fall back to heuristic
    // carryover/HP-drop estimation only when turret.ventBarrierHp is omitted (legacy snapshots).
    if (hasAegisDischarge) {
      if (isNewAegisTide) {
        const prevAegisTide = controller.aegisTide;
        const hasPurge = hasCard(appliedCardIds, 'survival-emergency-purge-shield');
        controller.aegisTide = currentTide;
        controller.aegisForgedShots = 0;
        controller.aegisForgeCooldownUntilTick = -1000;
        controller.aegisForgedInTide = 0;
        controller.aegisLastT0ShotTick = -1000;
        controller.aegisNoGainT0Ticks = 0;
        controller.aegisForgeCycleT0Ticks = 0;
        controller.aegisT0BarrierDamageSeen = false;
        controller.aegisForgeExhaustedForTide = false;
        controller.aegisForgeBackoffUntilTick = -1000;
        controller.aegisRecentShiftTicks = [];
        controller.aegisBarrierBudget =
          liveVentBarrierHp !== null
            ? liveVentBarrierHp
            : prevAegisTide >= 0
              ? Math.min(
                  Math.max(controller.aegisBarrierBudget, 14),
                  Math.min(AEGIS_MIN_MAX_BARRIER, hasPurge ? 36 : 24),
                )
              : Math.min(14, AEGIS_MIN_MAX_BARRIER);
        controller.aegisDischargeCooldownUntilTick = -1000;
        controller.aegisEmpoweredEndTick = -1000;
        controller.aegisEmpoweredShotsLeft = 0;
        controller.lastObservedHp =
          typeof snapshot.hp === 'number' && Number.isFinite(snapshot.hp) ? snapshot.hp : -1;
      } else {
        if (liveVentBarrierHp !== null) {
          controller.aegisBarrierBudget = liveVentBarrierHp;
        }
        if (typeof snapshot.hp === 'number' && Number.isFinite(snapshot.hp)) {
          if (
            liveVentBarrierHp === null &&
            controller.lastObservedHp >= 0 &&
            snapshot.hp < controller.lastObservedHp - 0.01
          ) {
            controller.aegisBarrierBudget = 0;
          }
          controller.lastObservedHp = snapshot.hp;
        }
      }
      if (turret.overheated) {
        controller.aegisForgedShots = 0;
        controller.aegisBarrierBudget = 0;
        controller.aegisEmpoweredEndTick = -1000;
        controller.aegisEmpoweredShotsLeft = 0;
        controller.aegisNoGainT0Ticks = 0;
        controller.aegisForgeCycleT0Ticks = 0;
        controller.aegisT0BarrierDamageSeen = false;
        controller.aegisRecentShiftTicks = [];
      } else if (
        controller.aegisEmpoweredShotsLeft > 0 &&
        tick > controller.aegisEmpoweredEndTick
      ) {
        controller.aegisEmpoweredShotsLeft = 0;
        controller.aegisForgedShots %= 2;
      }
    } else {
      controller.aegisForgedShots = 0;
      controller.aegisForgeCooldownUntilTick = -1000;
      controller.aegisForgedInTide = 0;
      controller.aegisBarrierBudget = liveVentBarrierHp !== null ? liveVentBarrierHp : 14;
      controller.aegisDischargeCooldownUntilTick = -1000;
      controller.aegisEmpoweredEndTick = -1000;
      controller.aegisEmpoweredShotsLeft = 0;
      controller.aegisLastT0ShotTick = -1000;
      controller.aegisNoGainT0Ticks = 0;
      controller.aegisForgeCycleT0Ticks = 0;
      controller.aegisT0BarrierDamageSeen = false;
      controller.aegisForgeExhaustedForTide = false;
      controller.aegisForgeBackoffUntilTick = -1000;
      controller.aegisRecentShiftTicks = [];
    }

    // [R64-1] Pre-shot active barrier for #03 survival-redline-adrenaline effective HP (live ventBarrierHp,
    // or #49 legacy controller.aegisBarrierBudget when omitted).
    const preShotVentBarrierForAdrenaline: number | null =
      liveVentBarrierHp !== null
        ? liveVentBarrierHp
        : hasAegisDischarge
          ? Math.max(0, controller.aegisBarrierBudget)
          : null;

    // [R118-3 / #845 Core Slice BL R2 / src/sim/cardsExpansion.ts:3608-3614,3817-3968]
    // #23 quench invokes clampExpansionHeatRefund(state, rawVentedHeat) and returns early (skipping
    // quench_cone, 288t CD, 42t 0.55x recovery, and #16 ventBarrierArmed disarm) whenever ventedHeat <= 0:
    //   - #22 Redline Governor cooling lock: heatRatio >= 0.70 - 1e-9
    //   - #26 Cryo Inversion heat floor: curHeat <= maxHeat * CRYO_LOW_REDLINE_MAX_RATIO + max(1e-4, maxHeat * 2e-6)
    const cryoQuenchBlockUpper =
      CRYO_LOW_REDLINE_MAX_RATIO + Math.max(1e-4 / maxHeatSafe, 2e-6) + 1e-6;
    const isQuenchCoolingBlockedAt = (ratio: number): boolean =>
      (hasRedlineGov && ratio >= 0.7 - 1e-6) ||
      (hasCryoInversion && ratio <= cryoQuenchBlockUpper);

    // [R33-2 / R34-1B / R36-5 / R41-1 / R41-A1 / R118-3] Track #23 chassis-quench-discharge cooldown
    // (live SSOT QUENCH_COOLDOWN_TICKS = 288t / 4.8s) & 0.70s (42t) 0.55x fire-rate recovery; cardsExpansion.ts
    // skips quench when overheated, when cooling is blocked to 0 by #22/#26 (#845 BL R2), clears ventBarrierArmed
    // only on actual trigger, and ignores cross-tide resets.
    let quenchTriggeredThisTick = false;
    if (hasQuenchDischarge) {
      const isCrossTideQuench =
        currentTide !== null && controller.quenchTide >= 0 && controller.quenchTide !== currentTide;
      if (currentTide !== null && controller.quenchTide !== currentTide) {
        controller.quenchTide = currentTide;
        controller.quenchCooldownUntilTick = -1000;
        controller.quenchRecoveryEndTick = -1000;
      }
      if (
        !isCrossTideQuench &&
        !turret.overheated &&
        prevHeatRatio >= 0.6 &&
        !isQuenchCoolingBlockedAt(prevHeatRatio) &&
        prevObservedTier >= 1 &&
        currentTier === 0 &&
        tick >= controller.quenchCooldownUntilTick
      ) {
        quenchTriggeredThisTick = true;
        controller.quenchCooldownUntilTick = tick + QUENCH_COOLDOWN_TICKS;
        controller.quenchRecoveryEndTick = tick + QUENCH_RECOVERY_TICKS;
        controller.ventBarrierArmed = false;
        controller.ventBarrierCycleActive = false;
      }
    } else {
      if (currentTide !== null) {
        controller.quenchTide = currentTide;
      }
      controller.quenchCooldownUntilTick = -1000;
      controller.quenchRecoveryEndTick = -1000;
    }

    const effectiveTierRateMult = (tier: number): number =>
      hasQuenchDischarge && (tier === 0 || tick < controller.quenchRecoveryEndTick)
        ? QUENCH_COOL_FR_MULT
        : Number.isInteger(tier) && tier >= 0 && tier < TIER_RATE_MULT.length
          ? TIER_RATE_MULT[tier]!
          : 1.0;

    // [R31-2 / R33-6 / R39-1 / R41-1 / R47-B5] Mirror src/sim/cardsExpansion.ts:2598-2607 & 3227-3236 #21 chassis-gearshift-surge timers
    // (156t cooldown, 48t surge window, 132t sameTierFiringTicks stale-tier tax with 30t hold-release decay)
    // gated on snapshot.hasEngageable && !holdFire && !overheated (matching AshtideScene.computeHoldFire() & engine.ts),
    // and ignoring cross-tide automatic tier resets (!isCrossTideGearshift) so Tide N->N+1 never starts a phantom cooldown.
    if (hasGearshiftSurge) {
      const isCrossTideGearshift =
        currentTide !== null &&
        controller.gearshiftTide >= 0 &&
        controller.gearshiftTide !== currentTide;
      const isNewGearshiftTide = currentTide !== null && controller.gearshiftTide !== currentTide;
      if (isNewGearshiftTide) {
        controller.gearshiftTide = currentTide;
        controller.gearshiftCooldownUntilTick = -1000;
        controller.gearshiftSurgeEndTick = -1000;
        controller.gearshiftSurgeOriginTier = -1;
        controller.gearshiftSurgeStartedDownshift = false;
        controller.gearshiftSurgeStartTick = -1000;
        controller.gearshiftSurgeShotsUsed = 0;
        controller.gearshiftStaleStartTick = -1;
        controller.gearshiftSameTierFireTicks = 0;
        controller.gearshiftHoldReleaseTicks = 0;
      }
      if (turret.overheated) {
        controller.gearshiftSurgeEndTick = -1000;
        controller.gearshiftSurgeOriginTier = -1;
        controller.gearshiftSurgeStartedDownshift = false;
        controller.gearshiftSurgeStartTick = -1000;
        controller.gearshiftSurgeShotsUsed = 0;
        controller.gearshiftStaleStartTick = -1;
        controller.gearshiftSameTierFireTicks = 0;
        controller.gearshiftHoldReleaseTicks = 0;
      } else if (
        !isCrossTideGearshift &&
        prevHeatRatio >= 0 &&
        currentTier !== prevObservedTier &&
        tick >= controller.gearshiftCooldownUntilTick
      ) {
        controller.gearshiftCooldownUntilTick = tick + 156;
        controller.gearshiftSurgeEndTick = tick + 48;
        controller.gearshiftSurgeOriginTier = prevObservedTier;
        controller.gearshiftSurgeStartedDownshift = currentTier < prevObservedTier;
        controller.gearshiftSurgeStartTick = tick;
        controller.gearshiftSurgeShotsUsed = 0;
        controller.gearshiftStaleStartTick = tick;
        controller.gearshiftSameTierFireTicks = 0;
        controller.gearshiftHoldReleaseTicks = 0;
      } else if (tickDelta > 0) {
        // [R45-1 / R46-C] Mirror cardsExpansion.ts:2374-2380 (346aeae R63-D3):
        // retain originTier until cooldown expires OR >=2 shots fired OR (>=1 shot fired AND
        // either surge was upshift-initiated or >=18 ticks have elapsed since downshift start).
        if (
          tick >= controller.gearshiftCooldownUntilTick ||
          controller.gearshiftSurgeShotsUsed >= 2 ||
          (controller.gearshiftSurgeShotsUsed >= 1 &&
            (!controller.gearshiftSurgeStartedDownshift ||
              tick - controller.gearshiftSurgeStartTick >= 18))
        ) {
          controller.gearshiftSurgeOriginTier = -1;
          controller.gearshiftSurgeStartedDownshift = false;
        }
        // [R47-B5] Mirror src/game/AshtideScene.ts computeHoldFire() & src/sim/cardsExpansion.ts:3227-3236:
        // empty-road / Boss-entry ticks (hasEngageable=false) set wantsFire=false so sameTierFiringTicks decays
        // after 30t instead of accumulating phantom 1.30x stale-tier tax; frozen hitstop frames have tickDelta===0.
        const gsTickDelta = isNewGearshiftTide ? Math.min(tickDelta, 1) : tickDelta;
        const gsHoldFire = !isNewGearshiftTide && prevHoldFire;
        const gsActivelyFiring = snapshot.hasEngageable && !gsHoldFire && !turret.overheated;
        if (gsActivelyFiring) {
          controller.gearshiftHoldReleaseTicks = 0;
          controller.gearshiftSameTierFireTicks += gsTickDelta;
        } else {
          controller.gearshiftHoldReleaseTicks += gsTickDelta;
          if (controller.gearshiftStaleStartTick >= 0) {
            controller.gearshiftStaleStartTick += gsTickDelta;
          }
          if (controller.gearshiftHoldReleaseTicks > 30) {
            controller.gearshiftSameTierFireTicks = Math.max(
              0,
              controller.gearshiftSameTierFireTicks - 2 * gsTickDelta,
            );
            if (controller.gearshiftSameTierFireTicks < 110) {
              controller.gearshiftStaleStartTick = -1;
            }
          }
        }
      }
    } else {
      if (currentTide !== null) {
        controller.gearshiftTide = currentTide;
      }
      controller.gearshiftCooldownUntilTick = -1000;
      controller.gearshiftSurgeEndTick = -1000;
      controller.gearshiftSurgeOriginTier = -1;
      controller.gearshiftSurgeStartedDownshift = false;
      controller.gearshiftSurgeStartTick = -1000;
      controller.gearshiftSurgeShotsUsed = 0;
      controller.gearshiftStaleStartTick = -1;
      controller.gearshiftSameTierFireTicks = 0;
      controller.gearshiftHoldReleaseTicks = 0;
    }

    const isGearshiftStale =
      controller.gearshiftSameTierFireTicks >= 124 ||
      (controller.gearshiftStaleStartTick >= 0 && tick - controller.gearshiftStaleStartTick >= 124);
    const activeGearshiftMult = !hasGearshiftSurge
      ? 1.0
      : tick <= controller.gearshiftSurgeEndTick - 6 && controller.gearshiftSurgeShotsUsed < 4
        ? 0.65
        : isGearshiftStale
          ? 1.3
          : 1.0;

    // [R51-1 / R52-2d / Commit Q10A] Track #53 survival-emergency-bulkhead post-trigger state (0.65x cool for tide + 132t FR boost;
    // Commit Q10A: overheat self-burn triggering #53 locks 1 HP and activates 0.65x cool penalty WITHOUT clearing overheat or granting invuln/1.25x FR).
    let bulkheadCoolPenaltyActive = false;
    let bulkheadBoostActive = false;
    if (hasEmergencyBulkhead) {
      const bulkheadTideKey = currentTide !== null ? currentTide : 0;
      const atBulkheadLastStandHp =
        typeof snapshot.hp === 'number' &&
        Number.isFinite(snapshot.hp) &&
        snapshot.hp > 0 &&
        snapshot.hp <= 1.01;
      if (atBulkheadLastStandHp && controller.bulkheadTriggeredTide !== bulkheadTideKey) {
        controller.bulkheadTriggeredTide = bulkheadTideKey;
        controller.bulkheadBoostEndTick = turret.overheated ? -1000 : tick + 132;
      }
      bulkheadCoolPenaltyActive =
        controller.bulkheadTriggeredTide === bulkheadTideKey || atBulkheadLastStandHp;
      bulkheadBoostActive =
        bulkheadCoolPenaltyActive &&
        !turret.overheated &&
        controller.bulkheadBoostEndTick >= 0 &&
        tick <= controller.bulkheadBoostEndTick;
    } else {
      controller.bulkheadTriggeredTide = -1;
      controller.bulkheadBoostEndTick = -1000;
    }

    const nextShotCurrentForDetect = computeNextShotHeatRatio(
      turretId,
      currentTier,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      prevHeatRatio >= 0 ? prevHeatRatio : heatRatio,
      activeGearshiftMult,
      true,
      preShotVentBarrierForAdrenaline,
    );
    const effRateForDetect = computeEffectiveFireRate(
      turretId,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      prevHeatRatio >= 0 ? prevHeatRatio : heatRatio,
      bulkheadBoostActive,
      preShotVentBarrierForAdrenaline,
    );
    // [R37-2] Mid-reload upshifts (e.g. T0->T1->T2) shorten remaining fireCooldown to the highest
    // tier visited during that cooldown; using max(lastShotTier, cooldownHighTier, currentTier)
    // prevents detectedBarrelShot from dropping real post-upshift Tier-2 shots.
    const prevShotTierForDetect = Math.max(
      controller.lastShotTier >= 0 ? controller.lastShotTier : prevObservedTier,
      controller.cooldownHighTier >= 0 ? controller.cooldownHighTier : 0,
      currentTier,
    );
    const prevReloadForDetect = Math.max(
      1,
      Math.floor(60 / (effRateForDetect * effectiveTierRateMult(prevShotTierForDetect))),
    );
    const ticksSincePrevShot =
      controller.lastShotTick >= 0 && tick >= controller.lastShotTick
        ? tick - controller.lastShotTick
        : prevReloadForDetect;
    const heatDelta = prevHeatRatio >= 0 ? heatRatio - prevHeatRatio : 0;
    // [R29-D1-2 / R31-1 / R37-1 / R49-1 / R49-5 / R51-1 / R52-1] Combine Boss heat_flare (+8 Ashencrown P1 -> 0.10, +16 Ironspine/Breachfang -> 0.18),
    // pre-telegraph cooling-deficit reserve when Ironspine/Breachfang P2 is alive under reduced cooling (e.g. kill-vent 0.66x,
    // #25 slag-bleed 0.85x reload+9t delay, #53 bulkhead 0.65x post-trigger cool), #22 Redline passive-cool lock,
    // #26 cryo passive cool mult (0.90x), and active #8 scorch-hexer (+9) / flare-skitter (+10) / scorch-wake (+8/+12) reserve.
    const inRedlineGovCoolLock =
      hasRedlineGov &&
      !turret.overheated &&
      (turret.inRedlineZone || (heatRatio >= 0.7 - 1e-9 && heatRatio < 0.9 - 1e-9));
    const tuningCoolMult = inRedlineGovCoolLock
      ? 1
      : 1 + COOLING_FINS_COOL_BONUS * countCard(appliedCardIds, 'tuning-cooling-fins');
    const slagPlateCoolMult =
      hasSlagPlateConverter &&
      !inRedlineGovCoolLock &&
      !hasCryoInversion &&
      liveVentBarrierHp !== null &&
      liveVentBarrierHp > 0
        ? SLAG_PLATE_SHIELDED_COOL_MULT
        : 1;
    // [R92-1] Fold T20 Ashencrown P1 thermal_suppression (0.82x passive cooling) directly into effCoolPerSec
    // so inSafeMidReload / #44 kiln-draft / sub-cliff lookahead / shot detection all share exact live cooling.
    const ashencrownP1CoolMult = ashencrownForm === 1 ? 0.82 : 1;
    const effCoolPerSec =
      (Object.prototype.hasOwnProperty.call(BASE_COOL_RATE, turretId)
        ? BASE_COOL_RATE[turretId]!
        : 20.2) *
      tuningCoolMult *
      (hasCard(appliedCardIds, 'chassis-kill-vent') ? KILL_VENT_COOL_MULT : 1) *
      (hasCard(appliedCardIds, 'chassis-cold-bore-chamber') ? COLD_BORE_PASSIVE_COOL_MULT : 1) *
      (hasCryoInversion ? CRYO_PASSIVE_COOL_MULT : 1) *
      (hasThermalShieldCapacitor ? THERMAL_SHIELD_PASSIVE_COOL_MULT : 1) *
      (bulkheadCoolPenaltyActive ? EMERGENCY_BULKHEAD_POST_COOL_MULT : 1) *
      slagPlateCoolMult *
      ashencrownP1CoolMult;
    const preFlareReloadTicks = Math.max(
      1,
      Math.ceil(60 / (effRateForDetect * effectiveTierRateMult(currentTier))),
    );
    // [R102-3] Physics cooling-rate mismatch observer + deterministic tide-combat wind-phase gate for #27:
    // recover full calm-phase Redline ceiling during ~62.1% calm time while arming active-wind protection
    // during active wind, imminent-wind lookahead, unknown mid-tide cold start, or unexpected forced wind.
    const rawShotsFiredPreDetect =
      typeof turret.shotsFired === 'number' &&
      Number.isFinite(turret.shotsFired) &&
      turret.shotsFired >= 0
        ? Math.trunc(turret.shotsFired)
        : -1;
    const bossHeatEndedThisTickPreDetect =
      (prevHadHeatFlare && !hasHeatFlareTelegraph) ||
      (prevHadBreachfangP3Lunge && !hasBreachfangP3LungeHeat);
    if (
      hasKilnDraftBellows &&
      !turret.overheated &&
      heatIsFinite &&
      prevHeatRatio > 0.04 &&
      heatRatio > 0.04 &&
      tickDelta > 0 &&
      tickDelta <= 4 &&
      currentTier <= prevObservedTier &&
      !inRedlineGovCoolLock &&
      !(hasRedlineGov && prevHeatRatio >= 0.7 - 1e-9) &&
      !bossHeatEndedThisTickPreDetect &&
      imminentAsherThreat <= 1e-9 &&
      KILN_DRAFT_FORCED_HEAT_PER_SEC > 0.5
    ) {
      const minCalmCoolPerSec =
        effCoolPerSec * (hasSlagBleedCooler ? SLAG_BLEED_FIRING_COOL_MULT : 1);
      const expectedCalmDrop = (minCalmCoolPerSec * tickDelta) / (60 * maxHeatSafe);
      const actualDrop = prevHeatRatio - heatRatio;
      const windDeficit = (KILN_DRAFT_FORCED_HEAT_PER_SEC * tickDelta) / (60 * maxHeatSafe);
      const noShotForKilnCheck =
        rawShotsFiredPreDetect >= 0 && controller.lastShotsFired >= 0
          ? rawShotsFiredPreDetect === controller.lastShotsFired
          : prevHoldFire || actualDrop >= expectedCalmDrop - 1.35 * windDeficit - 0.0005;
      if (
        noShotForKilnCheck &&
        actualDrop < expectedCalmDrop - 0.55 * windDeficit &&
        actualDrop >= expectedCalmDrop - 1.35 * windDeficit - 0.0005
      ) {
        controller.kilnDraftForcedActiveUntilTick = Math.max(
          controller.kilnDraftForcedActiveUntilTick,
          tick + KILN_DRAFT_DURATION_TICKS,
        );
      }
    }
    const kilnWindCycleActiveOrImminent = ((): boolean => {
      if (!hasKilnDraftBellows) {
        return false;
      }
      if (
        !controller.kilnDraftPhaseKnown ||
        tick <= controller.kilnDraftForcedActiveUntilTick
      ) {
        return true;
      }
      const combatTicks = Math.max(0, controller.kilnDraftCombatTicks);
      const phaseTick = combatTicks % KILN_DRAFT_CYCLE_TICKS;
      const inTailMargin =
        combatTicks >= KILN_DRAFT_CYCLE_TICKS && phaseTick <= effectiveTpf * 2 + 4;
      if (inTailMargin || phaseTick >= KILN_DRAFT_INTERVAL_TICKS) {
        return true;
      }
      const ticksToWind = KILN_DRAFT_INTERVAL_TICKS - phaseTick;
      const windLookaheadTicks = Math.max(
        30,
        Math.min(90, preFlareReloadTicks + effectiveTpf * 3 + 12),
      );
      return ticksToWind <= windLookaheadTicks;
    })();
    const kilnWindForPreFlare =
      kilnWindCycleActiveOrImminent ||
      (hasKilnDraftBellows &&
        controller.kilnDraftPhaseKnown &&
        KILN_DRAFT_INTERVAL_TICKS -
          (Math.max(0, controller.kilnDraftCombatTicks) % KILN_DRAFT_CYCLE_TICKS) <=
          60 + preFlareReloadTicks);
    const preFlareNetCoolPerSec = Math.max(
      0,
      effCoolPerSec - (kilnWindForPreFlare ? KILN_DRAFT_FORCED_HEAT_PER_SEC : 0),
    );
    // [R51-A R2 BLK-1/BLK-3] Live Chrome __ashtideTelemetry() omits turret.shotsFired; fall back to heuristic shot
    // tracker (detectedShotCount > 0 || lastShotTick >= 0) while preserving false on fresh single-tick unit states.
    const hasConfirmedBarrelShot =
      (typeof turret.shotsFired === 'number' &&
        Number.isFinite(turret.shotsFired) &&
        turret.shotsFired > 0) ||
      (turret.shotsFired === undefined &&
        (controller.detectedShotCount > 0 || controller.lastShotTick >= 0));
    const canPreFlareVentDeflect =
      hasConfirmedBarrelShot &&
      !turret.overheated &&
      Number.isFinite(turret.heat) &&
      turret.heat >= 0 &&
      maxNonBossSimY < 640 &&
      !hasBossInterruptTelegraph;
    // [Commit Q10C / R58-4] #25 slag-bleed cools at SLAG_BLEED_FIRING_COOL_MULT (0.85x) during fire/reload + 9t cease-fire delay,
    // then SLAG_BLEED_VENTING_COOL_MULT (1.85x) while heat band is active.
    const slagDelayedPreFlareTicks = Math.min(52, preFlareReloadTicks + SLAG_BLEED_DELAY_TICKS);
    const slagActivePreFlareTicks = Math.max(0, 52 - slagDelayedPreFlareTicks);
    const preFlareCoolTicks =
      hasSlagBleedCooler && !canPreFlareVentDeflect
        ? slagDelayedPreFlareTicks * SLAG_BLEED_FIRING_COOL_MULT +
          slagActivePreFlareTicks * SLAG_BLEED_VENTING_COOL_MULT
        : 52;
    const preFlareDeficit =
      hasActiveHeavyHeatFlareBoss &&
      !hasHeatFlareTelegraph &&
      !(hasSlagBleedCooler && canPreFlareVentDeflect)
        ? Math.max(0, 16 - preFlareNetCoolPerSec * (preFlareCoolTicks / 60)) / maxHeatSafe
        : 0;
    const preFlareReserve = preFlareDeficit > 0 ? preFlareDeficit + 0.01 : 0;
    const kilnHeatMargin =
      hasKilnDraftBellows && kilnWindCycleActiveOrImminent
        ? Math.min(0.08, (KILN_DRAFT_FORCED_HEAT_PER_SEC * 0.25) / maxHeatSafe)
        : 0;
    const overheatLimit = (hasRedlineGov ? 0.9 : 1.0) - kilnHeatMargin;
    // [R51-3 / R52-5 / R51-A R2 BLK-2 / R54-1] R73-D1/R76-D1 HEAT_FLARE_CEASE_FIRE_TICKS = 7;
    // base 10t at tpf=1 (+3t recoil/lag margin), scaling +2t per extra effectiveTpf step (12t at tpf=2,
    // 14t at tpf=3) using effectiveTpf (explicit ticksPerFrame or maxObservedTickDelta) so hitstop
    // freeze frames (tickDelta === 0) never collapse the window below the run's true tpf budget.
    const ventCeaseFireWindow = 10 + (effectiveTpf - 1) * 2;
    const heatFlareRemTicks = hasHeatFlareTelegraph
      ? heatFlareTelegraphTicksLeft !== null
        ? heatFlareTelegraphTicksLeft
        : Math.max(0, 54 - Math.max(0, tick - controller.heatFlareStartTick))
      : -1;
    // [R49-4 / R51-3 / R52-5] R73-D1 + R76-D1 (09abe29) allow every turret (including slow cinderlob/mawbore+#08
    // and heat >= 0 barrels cooled during telegraph) to trigger heat_flare counterplayBreak after 7 cease-fire ticks.
    const canHeatFlareVentDeflect =
      hasHeatFlareTelegraph &&
      !turret.overheated &&
      !(
        typeof turret.shotsFired === 'number' &&
        (!Number.isFinite(turret.shotsFired) || turret.shotsFired <= 0)
      ) &&
      Number.isFinite(turret.heat) &&
      turret.heat >= 0 &&
      maxNonBossSimY < 700 &&
      !hasBossInterruptTelegraph;
    const guaranteedEarlyFlareVent =
      canHeatFlareVentDeflect &&
      hasConfirmedBarrelShot &&
      maxNonBossSimY < 640 &&
      heatFlareRemTicks > ventCeaseFireWindow;
    const breachfangLungeHeatMargin = hasBreachfangP3LungeHeat ? 5 / maxHeatSafe + 0.015 : 0;
    const bossFlareMargin =
      (hasHeatFlareTelegraph
        ? guaranteedEarlyFlareVent
          ? 0
          : hasHeavyHeatFlareTelegraph
            ? 0.18
            : 0.1
        : preFlareReserve) + breachfangLungeHeatMargin;
    const asherHeatThreat = imminentAsherThreat + approachingAsherThreat;
    const imminentAsherMargin =
      imminentAsherThreat > 0 ? Math.min(0.3, imminentAsherThreat + 0.025) : 0;
    const asherHeatMargin =
      asherHeatThreat > 0 ? Math.min(0.3, asherHeatThreat + 0.025) : 0;
    const imminentFlareMargin = Math.min(0.42, bossFlareMargin + imminentAsherMargin);
    const rawFlareMargin = Math.min(0.42, bossFlareMargin + asherHeatMargin);
    // [R47-B3 / R52-1 / R51-A R4] Under #22 redline-governor, cap non-imminent approaching #8/#10/heavy-scorch-wake margins
    // (keeping Tier-1 safeCeiling >= 0.755) AND trim only the extra +0.025 buffer on single-parked-hexer-only cadence
    // (cappedImminentHexers === 1 with no other imminent/boss threat), NEVER clamping below the real +9 / maxHeat spit reserve,
    // while keeping full burst reserves for >=2 simultaneous hexers ([R47-B3]), flare-skitter, near-death scorch-wake ([R50-2]), and Boss flares.
    const baseCeilingNoFlareT1 = hasRedlineGov
      ? computeSafeCeiling(
          turretId,
          1,
          turret.maxHeat,
          appliedCardIds,
          snapshot.hp,
          snapshot.maxHp,
          false,
          ashencrownForm,
          0,
          heatRatio,
          activeGearshiftMult,
          preShotVentBarrierForAdrenaline,
          kilnWindCycleActiveOrImminent,
        )
      : 0.89;
    const nonImminentRedlineCap = hasRedlineGov
      ? Math.max(0, baseCeilingNoFlareT1 - 0.755)
      : rawFlareMargin;
    const singleHexerMinReserve = 9 / maxHeatSafe;
    const singleHexerRedlineCap = hasRedlineGov
      ? Math.max(singleHexerMinReserve, baseCeilingNoFlareT1 - 0.725)
      : rawFlareMargin;
    const singleHexerOnlyUnderGov =
      hasRedlineGov &&
      cappedImminentHexers === 1 &&
      imminentNonHexerThreat <= 1e-9 &&
      bossFlareMargin <= 1e-9;
    const effectiveImminentFloor = singleHexerOnlyUnderGov
      ? Math.min(imminentFlareMargin, singleHexerRedlineCap)
      : imminentFlareMargin;
    const flareMargin = Math.min(
      rawFlareMargin,
      Math.max(effectiveImminentFloor, nonImminentRedlineCap),
    );

    // Record a real barrel shot without false triggers from heat_flare, scorch-hexer/flare-skitter
    // external heat, holdFire pauses, or mid-cooldown upshift surcharges.
    // [R34-1A / R46-2] Compute lower bound without conditional #43 pain-shackle 1.12x and with full 180t
    // minShots=1 #21 gearshift 0.65x coverage so delayed Shot #1 and ashrain T0->T1 upshifts always register.
    const detectMinGearshiftMult =
      hasGearshiftSurge &&
      controller.gearshiftSurgeShotsUsed < 4 &&
      (tick <= controller.gearshiftSurgeEndTick + 2 ||
        (controller.gearshiftSurgeShotsUsed === 0 &&
          tick <= controller.gearshiftSurgeEndTick + 132))
        ? 0.65
        : activeGearshiftMult;
    const nextShotMinForDetect = computeNextShotHeatRatio(
      turretId,
      currentTier,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      prevHeatRatio >= 0 ? prevHeatRatio : heatRatio,
      detectMinGearshiftMult,
      false,
      preShotVentBarrierForAdrenaline,
    );
    // [R40-3 / R49-11 / R66-1] heat_flare (+8/+16) and Breachfang P3 lunge_surge (+5) only add external
    // turret heat on the exact trigger tick when the telegraph ends (src/sim/tidebringer.ts:2264-2280, 2415-2426);
    // keep barrel-shot detection active during windup. Prefer exact turret.shotsFired delta when exposed, else
    // use tickDelta-compensated heat-gain heuristic.
    const heatFlareTriggeredThisTick = prevHadHeatFlare && !hasHeatFlareTelegraph;
    const breachfangLungeHeatTriggeredThisTick =
      prevHadBreachfangP3Lunge && !hasBreachfangP3LungeHeat;
    const externalBossHeatTriggeredThisTick =
      heatFlareTriggeredThisTick || breachfangLungeHeatTriggeredThisTick;
    const rawShotsFired =
      typeof turret.shotsFired === 'number' &&
      Number.isFinite(turret.shotsFired) &&
      turret.shotsFired >= 0
        ? Math.trunc(turret.shotsFired)
        : -1;
    let detectedShotsCount = 0;
    if (rawShotsFired >= 0) {
      if (controller.lastShotsFired >= 0 && rawShotsFired >= controller.lastShotsFired) {
        detectedShotsCount = rawShotsFired - controller.lastShotsFired;
      }
      controller.lastShotsFired = rawShotsFired;
    } else {
      controller.lastShotsFired = -1;
      // [R92-1] Ashencrown P1 0.82x passive cooling is already folded into effCoolPerSec (avoid 0.82^2 double-multiply).
      const slagBleedCoolMultForDetect = hasSlagBleedCooler
        ? controller.slagBleedCoolCycleActive &&
          controller.slagBleedCoolStartTick >= 0 &&
          tick - controller.slagBleedCoolStartTick >= SLAG_BLEED_DELAY_TICKS
          ? SLAG_BLEED_VENTING_COOL_MULT
          : SLAG_BLEED_FIRING_COOL_MULT
        : 1;
      const coolPerTickForDetect =
        (effCoolPerSec * slagBleedCoolMultForDetect) / (60 * maxHeatSafe);
      const canCompensateMultiTickCool =
        tickDelta > 1 && tickDelta <= 3 && heatRatio > 1e-6 && Math.abs(heatDelta) > 1e-6;
      const extraCoolRatio = canCompensateMultiTickCool
        ? coolPerTickForDetect * (tickDelta - 1)
        : 0;
      let vanishedScorchHeatRatio = 0;
      const prevScorchIds = Array.isArray(controller.prevNearScorchWakeIds)
        ? controller.prevNearScorchWakeIds
        : [];
      const prevScorchYs = Array.isArray(controller.prevNearScorchWakeYs)
        ? controller.prevNearScorchWakeYs
        : [];
      if (prevScorchIds.length > 0 && tickDelta > 0) {
        const minReachY = SCORCH_WAKE_NEAR_DEATH_MIN_Y - Math.min(10, 3 * tickDelta);
        const breachReachY =
          820 - Math.min(24, Math.max(4, Math.ceil(3 * SCORCH_WAKE_SPEED_MULT)) * tickDelta);
        for (let si = 0; si < prevScorchIds.length; si += 1) {
          const pid = prevScorchIds[si]!;
          const py = prevScorchYs[si] ?? 0;
          if (py < minReachY) {
            continue;
          }
          let stillAlive = false;
          if (Array.isArray(snapshot.ashers)) {
            for (let aj = 0; aj < snapshot.ashers.length; aj += 1) {
              const cur = snapshot.ashers[aj];
              if (cur && cur.hp > 0 && cur.id === pid) {
                stillAlive = true;
                break;
              }
            }
          }
          if (!stillAlive) {
            const expectedHeat =
              py >= breachReachY ? SCORCH_WAKE_BREACH_HEAT : SCORCH_WAKE_NEAR_DEATH_HEAT;
            vanishedScorchHeatRatio += expectedHeat / maxHeatSafe;
          }
        }
      }
      const adjustedHeatDelta = heatDelta + extraCoolRatio - vanishedScorchHeatRatio;
      const maxPossibleShots =
        tickDelta > 1
          ? Math.max(1, 1 + Math.floor((tickDelta - 1) / Math.max(1, prevReloadForDetect)))
          : 1;
      const nextShotPrevTierForDetect =
        currentTier < prevObservedTier
          ? computeNextShotHeatRatio(
              turretId,
              prevObservedTier,
              turret.maxHeat,
              appliedCardIds,
              snapshot.hp,
              snapshot.maxHp,
              ashencrownForm,
              prevHeatRatio >= 0 ? prevHeatRatio : heatRatio,
              activeGearshiftMult,
              true,
              preShotVentBarrierForAdrenaline,
            )
          : nextShotCurrentForDetect;
      const upperShotForDetect = Math.max(nextShotCurrentForDetect, nextShotPrevTierForDetect);
      const minBarrelDelta = Math.max(0.001, nextShotMinForDetect * 0.68 - 0.006);
      const maxBarrelDelta = upperShotForDetect * 1.25 * maxPossibleShots + 0.008;
      const reloadGateNormal = Math.max(
        1,
        Math.floor(prevReloadForDetect * 0.75) - (tickDelta > 1 ? tickDelta - 1 : 0),
      );
      const reloadGateUpshift = Math.max(
        1,
        Math.floor(prevReloadForDetect * 0.85) - (tickDelta > 1 ? tickDelta - 1 : 0),
      );
      const canDetectRisingHoldShot =
        holdFireInputLagFrames > 0 &&
        prevHoldFire &&
        prevSeenTick >= 0 &&
        controller.holdFireStartTick === prevSeenTick &&
        currentTier <= prevObservedTier &&
        imminentAsherThreat <= 1e-9 &&
        vanishedScorchHeatRatio <= 1e-9;
      const heuristicDetected =
        heatIsFinite &&
        prevHeatRatio >= 0 &&
        (!prevHoldFire || canDetectRisingHoldShot) &&
        !externalBossHeatTriggeredThisTick &&
        ((currentTier <= prevObservedTier &&
          adjustedHeatDelta >= minBarrelDelta &&
          adjustedHeatDelta <= maxBarrelDelta &&
          ticksSincePrevShot >= reloadGateNormal) ||
          (currentTier > prevObservedTier &&
            ticksSincePrevShot >= reloadGateUpshift &&
            nextShotMinForDetect > 0.014 &&
            adjustedHeatDelta >= Math.max(0.001, nextShotMinForDetect * 0.72 - 0.004) &&
            adjustedHeatDelta <= upperShotForDetect * 1.6 * maxPossibleShots + 0.05));
      if (heuristicDetected) {
        if (tickDelta > 1 && upperShotForDetect > 1e-6) {
          const grossGain = heatDelta + coolPerTickForDetect * tickDelta - vanishedScorchHeatRatio;
          const expectedPerShot = Math.max(nextShotMinForDetect, nextShotCurrentForDetect);
          detectedShotsCount = Math.min(
            maxPossibleShots,
            Math.max(1, Math.round(grossGain / expectedPerShot)),
          );
        } else {
          detectedShotsCount = 1;
        }
      }
    }
    const prevObservedKills =
      typeof controller.lastObservedKills === 'number' &&
      Number.isFinite(controller.lastObservedKills) &&
      controller.lastObservedKills >= 0
        ? Math.trunc(controller.lastObservedKills)
        : -1;
    const liveKills =
      typeof snapshot.kills === 'number' &&
      Number.isFinite(snapshot.kills) &&
      snapshot.kills >= 0
        ? Math.trunc(snapshot.kills)
        : -1;
    const observedKillDelta =
      liveKills >= 0 && prevObservedKills >= 0 ? Math.max(0, liveKills - prevObservedKills) : 0;
    if (liveKills >= 0) {
      controller.lastObservedKills = liveKills;
    }
    let vanishedCloseDefenseCount = 0;
    const prevCloseIds = Array.isArray(controller.prevCloseDefenseAsherIds)
      ? controller.prevCloseDefenseAsherIds
      : [];
    const prevCloseYs = Array.isArray(controller.prevCloseDefenseAsherYs)
      ? controller.prevCloseDefenseAsherYs
      : [];
    const prevCloseSpeeds = Array.isArray(controller.prevCloseDefenseAsherSpeeds)
      ? controller.prevCloseDefenseAsherSpeeds
      : [];
    const prevCloseIsBoss = Array.isArray(controller.prevCloseDefenseAsherIsBoss)
      ? controller.prevCloseDefenseAsherIsBoss
      : [];
    const hasPerEnemyCloseSpeeds = prevCloseSpeeds.length === prevCloseIds.length;
    if (hasKineticBulwarkSlam && prevCloseIds.length > 0 && tickDelta > 0) {
      for (let ci = 0; ci < prevCloseIds.length; ci += 1) {
        const pid = prevCloseIds[ci]!;
        const py = prevCloseYs[ci] ?? Number.NaN;
        if (!Number.isFinite(pid) || !Number.isFinite(py)) {
          continue;
        }
        const rawSpeed = hasPerEnemyCloseSpeeds ? (prevCloseSpeeds[ci] ?? 0) : 0;
        const speedPxPerSec =
          typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 0;
        const isBossPrev = prevCloseIsBoss[ci] === true;
        // [R103-2] Exact per-enemy speed advance reach into y >= 700 + breach exclusion at defenseLineY = 820:
        // slow/stationary enemies below 700 cannot reach close-defense in tickDelta ticks, and non-Boss enemies
        // already at or able to cross 820 during tickDelta may have vanished by breaching (0 rebuild).
        const maxAdvancePx = speedPxPerSec > 0 ? (speedPxPerSec / 60) * tickDelta + 0.5 : 0;
        if (py + maxAdvancePx < BULWARK_REBUILD_MIN_Y - 1e-6) {
          continue;
        }
        if (!isBossPrev && (py >= 820 - 1e-6 || py + maxAdvancePx >= 820 - 1e-6)) {
          continue;
        }
        let stillAlive = false;
        if (Array.isArray(snapshot.ashers)) {
          for (let aj = 0; aj < snapshot.ashers.length; aj += 1) {
            const cur = snapshot.ashers[aj];
            if (cur && cur.hp > 0 && cur.id === pid) {
              stillAlive = true;
              break;
            }
          }
        }
        if (!stillAlive) {
          vanishedCloseDefenseCount += 1;
        }
      }
    }
    const detectedBarrelShot = detectedShotsCount > 0;
    const emberMaxFlightTicks = resolveEmberMaxFlightTicks(turretId, appliedCardIds);
    if (!hasEmberDetonator) {
      controller.lastEmberShotTick = -1000;
    } else if (detectedBarrelShot) {
      controller.lastEmberShotTick = tick;
    } else if (
      livingAsherCount === 0 &&
      !(
        typeof controller.lastEmberShotTick === 'number' &&
        Number.isFinite(controller.lastEmberShotTick) &&
        controller.lastEmberShotTick >= 0 &&
        tick >= controller.lastEmberShotTick &&
        tick - controller.lastEmberShotTick <= emberMaxFlightTicks
      )
    ) {
      controller.lastEmberShotTick = -1000;
    }
    let aegisDischargedThisTick = false;
    if (detectedBarrelShot) {
      controller.detectedShotCount += detectedShotsCount;
      controller.lastShotTick = tick;
      controller.lastShotTier = currentTier;
      controller.cooldownHighTier = currentTier;
      if (controller.slagBleedCoolCycleActive) {
        controller.slagBleedCoolStartTick = -1000;
      }
      if (controller.bulwarkSlamCycleActive) {
        controller.bulwarkSlamHoldStartTick = -1000;
      }
      controller.bulwarkCeaseFireTicks = 0;
      controller.bulwarkPreReloadEmberTicks = 0;
      controller.bulwarkCycleEmberYieldTicks = -1;
      if (hasTwinBeamFilament) {
        const hasLastAimHit =
          Number.isFinite(controller.lastAimHitX) &&
          controller.lastAimHitX >= 0 &&
          Number.isFinite(controller.lastAimHitY) &&
          controller.lastAimHitY >= 0;
        const hasPendingAimHit =
          Number.isFinite(controller.pendingAimHitX) &&
          controller.pendingAimHitX >= 0 &&
          Number.isFinite(controller.pendingAimHitY) &&
          controller.pendingAimHitY >= 0;
        let shotAnchorX = -1;
        let shotAnchorY = -1;
        if (hasLastAimHit) {
          shotAnchorX = controller.lastAimHitX;
          shotAnchorY = controller.lastAimHitY;
        } else if (hasPendingAimHit) {
          shotAnchorX = controller.pendingAimHitX;
          shotAnchorY = controller.pendingAimHitY;
        } else if (hasExplicitAim && snapshot.aimX! >= 0 && snapshot.aimY! >= 0) {
          shotAnchorX = snapshot.aimX!;
          shotAnchorY = snapshot.aimY!;
        }
        if (shotAnchorX >= 0 && shotAnchorY >= 0) {
          controller.filamentAnchorX = shotAnchorX;
          controller.filamentAnchorY = shotAnchorY;
          controller.filamentAnchorTick = tick;
        }
      }
      for (let shotIdx = 0; shotIdx < detectedShotsCount; shotIdx += 1) {
        if (
          hasGearshiftSurge &&
          controller.gearshiftSurgeShotsUsed < 4 &&
          (tick <= controller.gearshiftSurgeEndTick ||
            (controller.gearshiftSurgeShotsUsed === 0 &&
              tick <= controller.gearshiftSurgeEndTick + 132))
        ) {
          controller.gearshiftSurgeShotsUsed += 1;
          if (
            controller.gearshiftSurgeShotsUsed >= 2 ||
            !controller.gearshiftSurgeStartedDownshift ||
            tick - controller.gearshiftSurgeStartTick >= 18
          ) {
            controller.gearshiftSurgeOriginTier = -1;
            controller.gearshiftSurgeStartedDownshift = false;
          }
        }
        if (hasAegisDischarge) {
          if (currentTier === 0) {
            controller.aegisLastT0ShotTick = tick;
            if (controller.aegisForgedInTide < 36 && tick >= controller.aegisForgeCooldownUntilTick) {
              controller.aegisForgedShots += 1;
              if (controller.aegisForgedShots >= 2 && controller.aegisForgedShots % 2 === 0) {
                if (liveVentBarrierHp === null) {
                  const refill = Math.min(4, 36 - controller.aegisForgedInTide);
                  const nextBudget = Math.min(
                    AEGIS_MIN_MAX_BARRIER,
                    controller.aegisBarrierBudget + refill,
                  );
                  const realized = Math.max(0, nextBudget - controller.aegisBarrierBudget);
                  controller.aegisBarrierBudget = nextBudget;
                  controller.aegisForgedInTide += realized;
                }
                controller.aegisForgeCooldownUntilTick = tick + 27;
              }
            }
          } else if (currentTier >= 2) {
            const aegisDischargeReadyForShot =
              liveVentBarrierHp !== null
                ? (preSyncAegisBarrierBudget >= AEGIS_SHIELD_COST - 1e-9 &&
                    liveVentBarrierHp <= preSyncAegisBarrierBudget - AEGIS_SHIELD_COST + 1e-9) ||
                  liveVentBarrierHp >= AEGIS_SHIELD_COST - 1e-9
                : controller.aegisBarrierBudget >= AEGIS_SHIELD_COST - 1e-9;
            if (tick <= controller.aegisEmpoweredEndTick && controller.aegisEmpoweredShotsLeft > 0) {
              controller.aegisEmpoweredShotsLeft -= 1;
              if (controller.aegisEmpoweredShotsLeft === 0) {
                controller.aegisForgedShots %= 2;
              }
            } else if (
              aegisDischargeReadyForShot &&
              tick >= controller.aegisDischargeCooldownUntilTick
            ) {
              aegisDischargedThisTick = true;
              if (liveVentBarrierHp === null) {
                controller.aegisBarrierBudget = Math.max(
                  0,
                  controller.aegisBarrierBudget - AEGIS_SHIELD_COST,
                );
              }
              controller.aegisDischargeCooldownUntilTick = tick + 18;
              // [R41-A4] stepExpansionTickTimers decrements aegisEmpoweredRemainingTicks BEFORE stepTurret fires,
              // so Shot 1 at tick T empowers T+1..T+23 and expires on tick T+24.
              controller.aegisEmpoweredEndTick = tick + 23;
              controller.aegisEmpoweredShotsLeft = 3;
            } else {
              controller.aegisForgedShots %= 2;
            }
          }
        }
      }
    } else if (controller.cooldownHighTier >= 0 && currentTier > controller.cooldownHighTier) {
      controller.cooldownHighTier = currentTier;
    }
    controller.lastHeatRatio = heatIsFinite ? heatRatio : -1;
    controller.lastObservedTier = currentTier;
    controller.hadHeatFlarePrevTick = hasHeatFlareTelegraph;
    controller.hadBreachfangP3LungePrevTick = hasBreachfangP3LungeHeat;
    controller.prevNearScorchWakeIds = nextNearScorchWakeIds;
    controller.prevNearScorchWakeYs = nextNearScorchWakeYs;
    controller.prevCloseDefenseAsherIds = nextCloseDefenseAsherIds;
    controller.prevCloseDefenseAsherYs = nextCloseDefenseAsherYs;
    controller.prevCloseDefenseAsherSpeeds = nextCloseDefenseAsherSpeeds;
    controller.prevCloseDefenseAsherIsBoss = nextCloseDefenseAsherIsBoss;
    controller.lastLiveVentBarrierHp = liveVentBarrierHp !== null ? liveVentBarrierHp : -1;
    controller.prevBulwarkHadSemicircleTarget = hasKineticBulwarkSlam && bulwarkInSemicircleCount > 0;
    // [R87-2b] #59 survival-weld-drone-bay per-tide barrier (24/tide) & hull repair (6/tide) observation ledger:
    // track exact #59 step jumps (+4 barrier or cap/budget-clamped refill <=4; +2 hull or maxHp/budget-clamped
    // heal <=2 strictly while barrier >= WELD_DRONE_BARRIER_CAP), ignoring non-#59 +2 rebuilds, +3 salvage,
    // fractional field-repair drips, and cross-tide intermission repairs.
    if (hasWeldDroneBay) {
      const prevBarGranted =
        typeof controller.weldDroneBarrierGrantedInTide === 'number' &&
        Number.isFinite(controller.weldDroneBarrierGrantedInTide) &&
        controller.weldDroneBarrierGrantedInTide > 0
          ? controller.weldDroneBarrierGrantedInTide
          : 0;
      const prevHullRepaired =
        typeof controller.weldDroneHullRepairedInTide === 'number' &&
        Number.isFinite(controller.weldDroneHullRepairedInTide) &&
        controller.weldDroneHullRepairedInTide > 0
          ? controller.weldDroneHullRepairedInTide
          : 0;
      controller.weldDroneBarrierGrantedInTide = prevBarGranted;
      controller.weldDroneHullRepairedInTide = prevHullRepaired;
      if (!turret.overheated && !isTideTransition && !isBackwardTickReset) {
        if (
          liveVentBarrierHp !== null &&
          prevLiveVentBarrierHp >= 0 &&
          prevLiveVentBarrierHp < WELD_DRONE_BARRIER_CAP - 1e-9 &&
          liveVentBarrierHp <= WELD_DRONE_BARRIER_CAP + 1e-6
        ) {
          const weldBarGain = liveVentBarrierHp - prevLiveVentBarrierHp;
          const matchesWeldBarStep =
            weldBarGain > 1e-6 &&
            weldBarGain <= 4 + 1e-6 &&
            (Math.abs(weldBarGain - 4) <= 1e-6 ||
              liveVentBarrierHp >= WELD_DRONE_BARRIER_CAP - 1e-6 ||
              prevBarGranted + weldBarGain >= WELD_DRONE_MAX_BARRIER_PER_TIDE - 1e-6);
          if (matchesWeldBarStep) {
            controller.weldDroneBarrierGrantedInTide = Math.min(
              WELD_DRONE_MAX_BARRIER_PER_TIDE,
              Math.round((prevBarGranted + weldBarGain) * 100) / 100,
            );
          }
        }
        if (
          prevLiveVentBarrierHp >= WELD_DRONE_BARRIER_CAP - 1e-6 &&
          liveTurretHp !== null &&
          prevLiveTurretHp > 0
        ) {
          const weldHpGain = liveTurretHp - prevLiveTurretHp;
          const matchesWeldHpStep =
            weldHpGain > 1e-6 &&
            weldHpGain <= 2 + 1e-6 &&
            (Math.abs(weldHpGain - 2) <= 1e-6 ||
              (liveTurretMaxHp !== null && liveTurretHp >= liveTurretMaxHp - 1e-6) ||
              prevHullRepaired + weldHpGain >= WELD_DRONE_MAX_HULL_REPAIR_PER_TIDE - 1e-6);
          if (matchesWeldHpStep) {
            controller.weldDroneHullRepairedInTide = Math.min(
              WELD_DRONE_MAX_HULL_REPAIR_PER_TIDE,
              Math.round((prevHullRepaired + weldHpGain) * 100) / 100,
            );
          }
        }
      }
      controller.lastLiveTurretHp = liveTurretHp !== null ? liveTurretHp : -1;
    } else {
      controller.weldDroneBarrierGrantedInTide = 0;
      controller.weldDroneHullRepairedInTide = 0;
      controller.lastLiveTurretHp = -1;
    }
    if (hasTwinBeamFilament) {
      if (
        Number.isFinite(controller.pendingAimHitX) &&
        controller.pendingAimHitX >= 0 &&
        Number.isFinite(controller.pendingAimHitY) &&
        controller.pendingAimHitY >= 0
      ) {
        controller.lastAimHitX = controller.pendingAimHitX;
        controller.lastAimHitY = controller.pendingAimHitY;
      } else if (
        hasExplicitAim &&
        snapshot.hasEngageable &&
        !snapshot.aimHoldFire &&
        snapshot.aimX! >= 0 &&
        snapshot.aimY! >= 0
      ) {
        controller.lastAimHitX = snapshot.aimX!;
        controller.lastAimHitY = snapshot.aimY!;
      } else {
        controller.lastAimHitX = -1;
        controller.lastAimHitY = -1;
      }
      controller.pendingAimHitX = -1;
      controller.pendingAimHitY = -1;
    } else {
      controller.filamentAnchorX = -1;
      controller.filamentAnchorY = -1;
      controller.filamentAnchorTick = -1000;
      controller.lastAimHitX = -1;
      controller.lastAimHitY = -1;
      controller.pendingAimHitX = -1;
      controller.pendingAimHitY = -1;
    }

    // [R64-1] Post-detection active barrier for #03 survival-redline-adrenaline effective HP
    // (prefer live ventBarrierHp; fall back to synced controller.aegisBarrierBudget under #49).
    const effectiveVentBarrierForAdrenaline: number | null =
      liveVentBarrierHp !== null
        ? liveVentBarrierHp
        : hasAegisDischarge
          ? Math.max(0, controller.aegisBarrierBudget)
          : null;

    const safeCeiling = computeSafeCeiling(
      turretId,
      currentTier,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      hasHeatFlareTelegraph,
      ashencrownForm,
      flareMargin,
      heatRatio,
      activeGearshiftMult,
      effectiveVentBarrierForAdrenaline,
      kilnWindCycleActiveOrImminent,
    );

    const nextShot0 = computeNextShotHeatRatio(
      turretId,
      0,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
      activeGearshiftMult,
      true,
      effectiveVentBarrierForAdrenaline,
    );
    const nextShot1 = computeNextShotHeatRatio(
      turretId,
      1,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
      activeGearshiftMult,
      true,
      effectiveVentBarrierForAdrenaline,
    );
    const nextShotCurrent = computeNextShotHeatRatio(
      turretId,
      currentTier,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
      activeGearshiftMult,
      true,
      effectiveVentBarrierForAdrenaline,
    );
    // [#304 Core Slice J] #07 chassis-cold-bore-chamber cold shots (shotHeatPct <= coldThreshold)
    // also qualify for Ashencrown P3 Law 3 (+50%, src/sim/engine.ts:6889-6914 -> 1.49 * 1.50 = 2.235x + 35% shred
    // vs Redline 1.45 * 1.50 * 0.73 = 1.58775x), so preserve cold-bore discipline in P3 too.
    const hasColdBoreActive = hasCard(appliedCardIds, 'chassis-cold-bore-chamber');
    const coldBoreColdRatio = COLD_BORE_COLD_THRESHOLD / 100;
    const coldBoreHotRatio = COLD_BORE_HOT_THRESHOLD / 100;
    const coldBoreTarget = coldBoreColdRatio - 0.006;
    const coldBoreHoldStart = coldBoreColdRatio - 0.005;
    const coldBoreUpshiftCap = coldBoreColdRatio - 0.002;
    const coldBoreEmergencyCeiling = coldBoreHotRatio - 0.015;
    // [R47-B4 / R48-A2] Human-plausible RMB holdFire dwell (>= 4 ticks / 67ms) to eliminate 17ms-33ms micro-flickers;
    // bypassed ONLY on Boss interrupt telegraph, rising-edge imminent wall breach (simY >= 740 when hold started < 740),
    // empty road, overheat, or cooling well below safeResumeHeat (never oscillating on sustained frontline simY >= 640).
    const HOLD_FIRE_MIN_DWELL_TICKS = 4;
    const WALL_BREACH_BYPASS_Y = 740;
    const hasUrgentT0FireNeed =
      hasBossInterruptTelegraph || maxAsherSimY >= 640 || hasUrgentCloseSpecial;
    const safeResumeHeat = hasColdBoreActive
      ? coldBoreTarget - 0.025
      : hasCryoInversion
        ? Math.max(
            CRYO_LOW_REDLINE_MIN_RATIO + 0.02,
            CRYO_LOW_REDLINE_MAX_RATIO - nextShotCurrent - 0.02,
          )
        : Math.min(
            safeCeiling - 0.035,
            (hasRedlineGov ? 0.84 : 0.855) - nextShotCurrent,
          );

    let ventBarrierCycleExitedThisTick = false;
    let bulwarkSlamExitedThisTick = false;

    const finish = (
      action: 'up' | 'down' | 'none',
      rawHoldFire: boolean,
      preserveDwellState = false,
      bypassDwell = false,
      holdReason?: BotThrottleHoldReason,
    ): BotThrottleDecision => {
      let holdFire = rawHoldFire;
      let heldByDwell = false;
      const cooledSignificantlySinceHold =
        heatRatio <= safeResumeHeat &&
        controller.holdFireStartHeatRatio >= 0 &&
        heatRatio <= controller.holdFireStartHeatRatio - 0.05;
      const risingEdgeWallBreach =
        (maxAsherSimY >= WALL_BREACH_BYPASS_Y &&
          controller.holdFireStartMaxAsherSimY >= 0 &&
          controller.holdFireStartMaxAsherSimY < WALL_BREACH_BYPASS_Y) ||
        (maxNonBossSimY >= WALL_BREACH_BYPASS_Y &&
          controller.holdFireStartMaxNonBossSimY >= 0 &&
          controller.holdFireStartMaxNonBossSimY < WALL_BREACH_BYPASS_Y);
      const allowHoldFireDwellBypass =
        bypassDwell ||
        hasBossInterruptTelegraph ||
        risingEdgeWallBreach ||
        cooledSignificantlySinceHold ||
        ventBarrierCycleExitedThisTick ||
        bulwarkSlamExitedThisTick;
      if (
        policy === 'tactical' &&
        !preserveDwellState &&
        !turret.overheated &&
        !holdFire &&
        controller.lastThrottleHoldFire &&
        controller.holdFireStartTick >= 0 &&
        snapshot.hasEngageable &&
        !allowHoldFireDwellBypass
      ) {
        const heldTicks = tick - controller.holdFireStartTick;
        if (heldTicks >= 0 && heldTicks < HOLD_FIRE_MIN_DWELL_TICKS) {
          holdFire = true;
          heldByDwell = true;
        }
      }
      if (!preserveDwellState) {
        if (holdFire) {
          if (
            !controller.lastThrottleHoldFire ||
            controller.holdFireStartTick < 0 ||
            tick < controller.holdFireStartTick
          ) {
            controller.holdFireStartTick = tick;
            controller.holdFireStartHeatRatio = heatRatio;
            controller.holdFireStartMaxAsherSimY = maxAsherSimY;
            controller.holdFireStartMaxNonBossSimY = maxNonBossSimY;
          }
          controller.lastThrottleHoldFire = true;
          if (!heldByDwell) {
            controller.lastThrottleHoldReason =
              holdReason !== undefined && holdReason !== 'none' ? holdReason : 'other';
          } else if (controller.lastThrottleHoldReason === 'none') {
            controller.lastThrottleHoldReason = 'other';
          }
        } else {
          controller.lastThrottleHoldFire = false;
          controller.lastThrottleHoldReason = 'none';
          controller.holdFireStartTick = -1000;
          controller.holdFireStartHeatRatio = -1;
          controller.holdFireStartMaxAsherSimY = -1;
          controller.holdFireStartMaxNonBossSimY = -1;
        }
      } else if (holdFire && holdReason !== undefined && holdReason !== 'none') {
        controller.lastThrottleHoldReason = holdReason;
      } else if (!holdFire && holdReason === 'none') {
        controller.lastThrottleHoldReason = 'none';
      }
      if (action === 'up' || action === 'down') {
        controller.lastShiftAction = action;
        if (hasAegisDischarge && hasColdBoreActive) {
          if (!Array.isArray(controller.aegisRecentShiftTicks)) {
            controller.aegisRecentShiftTicks = [];
          }
          controller.aegisRecentShiftTicks.push(tick);
          if (controller.aegisRecentShiftTicks.length > 3) {
            controller.aegisRecentShiftTicks.shift();
          }
        }
      }
      controller.lastHoldFire = Boolean(holdFire || snapshot.aimHoldFire);
      return { action, holdFire, safeCeiling };
    };

    // [R31-2 / R93-2] Mirror live engine.ts:4037-4048 ventBarrierArmed: ONLY verified barrel shots
    // pushing >=55% (with no active heat-on-hit threat) arm emergency-purge-shield;
    // external heat flares and post-intermission residual heat NEVER arm it.
    let prevVentBarrierArmed = false;
    if (hasPurgeShield) {
      if (currentTide !== null && controller.lastVentTide !== currentTide) {
        controller.lastVentTide = currentTide;
        controller.ventBarrierCycleActive = false;
        controller.ventBarrierArmed = false;
      }
      if (turret.overheated || quenchTriggeredThisTick) {
        controller.ventBarrierArmed = false;
      } else {
        prevVentBarrierArmed = controller.ventBarrierArmed;
        if (detectedBarrelShot && heatRatio >= 0.55 && asherHeatMargin === 0) {
          controller.ventBarrierArmed = true;
        }
      }
    } else {
      controller.ventBarrierArmed = false;
    }

    // Clear ack once sim reflects the requested tier
    if (controller.pendingTargetTier !== null && currentTier === controller.pendingTargetTier) {
      controller.pendingTargetTier = null;
    }

    const effFireRate = computeEffectiveFireRate(
      turretId,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      heatRatio,
      bulkheadBoostActive,
      effectiveVentBarrierForAdrenaline,
    );
    const curRateMult = effectiveTierRateMult(currentTier);
    const reloadTicks = Math.max(1, Math.floor(60 / (effFireRate * curRateMult)));
    const ticksSinceShot =
      tick >= controller.lastShotTick ? tick - controller.lastShotTick : reloadTicks;
    const lastTierForReload = controller.lastShotTier >= 0 ? controller.lastShotTier : currentTier;
    const lastRateMult = effectiveTierRateMult(lastTierForReload);
    const lastReloadTicks = Math.max(1, Math.floor(60 / (effFireRate * lastRateMult)));
    // [R51-3 / R52-5 / R52-1 / R51-A R2 BLK-1] Lower bound on remaining fireCooldown ticks using exact shotsFired
    // when exposed OR heuristic detectedShotCount/lastShotTick in live Chrome (where turret.shotsFired is omitted):
    // when barrel is mathematically locked in fireCooldown for >= minBarrelLockMargin ticks (and no dynamic mid-reload
    // FR boost card is active), skip pointless phantom RMB holds in imminentOverheatAtT0, shouldHoldFireOnDownshift & #25 reload.
    const fastestTierForCd = Math.max(
      lastTierForReload,
      controller.cooldownHighTier >= 0 ? controller.cooldownHighTier : 0,
      currentTier,
    );
    const minTotalCdTicks = Math.max(
      1,
      Math.floor(60 / (effFireRate * effectiveTierRateMult(fastestTierForCd))),
    );
    const estRemCdTicks =
      controller.lastShotTick >= 0 && tick >= controller.lastShotTick
        ? Math.max(0, minTotalCdTicks - ticksSinceShot)
        : 0;
    const hasReliableShotClock =
      controller.lastShotsFired >= 0 ||
      (controller.detectedShotCount > 0 && controller.lastShotTick >= 0);
    // [R51-A R5] If the current in-flight shot fired during #53's 1.25x FR boost window, its
    // locked fireCooldown remains boosted even after tick > bulkheadBoostEndTick; never let
    // barrelLockedInReload or inSafeMidReload compute an unboosted (+25% longer) cooldown for it.
    const shotFiredUnderBulkheadBoost =
      hasEmergencyBulkhead &&
      controller.bulkheadBoostEndTick >= 0 &&
      controller.lastShotTick >= 0 &&
      controller.lastShotTick <= controller.bulkheadBoostEndTick + Math.max(0, effectiveTpf - 1);
    // [R51-A R5] Scale multi-tick margin by 3 * (effectiveTpf - 1) so tpf=1/2/3 margins (6/9/12
    // with shotsFired, 8/11/14 without) strictly exceed (tpf-1) sub-tick stamp + 1t carry + 2*tpf RMB lag.
    const minBarrelLockMargin =
      (controller.lastShotsFired >= 0 ? 6 : 8) + 3 * Math.max(0, effectiveTpf - 1);
    const barrelLockedInReload =
      hasReliableShotClock &&
      (controller.lastShotsFired >= 0 || imminentAsherThreat <= 1e-9) &&
      controller.lastShotTier >= 0 &&
      !bulkheadBoostActive &&
      !shotFiredUnderBulkheadBoost &&
      !hasCryoInversion &&
      !hasCard(appliedCardIds, 'survival-redline-adrenaline') &&
      !hasCard(appliedCardIds, 'chassis-quench-discharge') &&
      estRemCdTicks >= minBarrelLockMargin;
    // [R79-2 / R79-3] Exact post-reload chamber readiness clock mirroring engine.ts (turret.fireCooldown <= 1e-6):
    // #25 slagBleedCeaseTicks and #50 bulwarkActiveVentTicks stay pinned at 0 until fireCooldown finishes.
    const reloadTierForChamber = Math.min(lastTierForReload, currentTier);
    const expectedChamberCdTicks = Math.max(
      1,
      Math.ceil(60 / (effFireRate * effectiveTierRateMult(reloadTierForChamber)) - 1e-4),
    );
    const estChamberRemTicks =
      controller.lastShotTick >= 0 && tick >= controller.lastShotTick
        ? Math.max(0, expectedChamberCdTicks - ticksSinceShot)
        : 0;
    const chamberReadyForCeaseFire = !detectedBarrelShot && estChamberRemTicks === 0;

    // [R51-A R6 / R58-4 / R61-2] Under #22 redline-governor, if passive cooling over
    // Math.max(effectiveTpf + 1, estRemCdTicks + 1) lag/reload ticks can dip heatRatio below 0.70 before
    // the next shot fires, the shot loses #22's 0.88x Redline heat discount (jumping to 1.00x); guard
    // imminentOverheatAtT0, holdFireDuringHitstop, shouldHoldFireOnDownshift, canSafelyUpshiftTo,
    // shouldHoldFireOnUpshift, imminentOverheatWithMargin, holdTier1UnderSingleHexerGov, and #25 slag-bleed.
    const redlineGovCliffLookaheadTicks = Math.max(effectiveTpf + 1, estRemCdTicks + 1);
    const computeCliffGuardedNextShot = (
      tier: number,
      baseHeatRatio: number,
      multOverride = activeGearshiftMult,
      lookaheadTicks = redlineGovCliffLookaheadTicks,
      precomputedRawNextShot?: number,
    ): number => {
      const rawNextShot =
        precomputedRawNextShot !== undefined
          ? precomputedRawNextShot
          : computeNextShotHeatRatio(
              turretId,
              tier,
              turret.maxHeat,
              appliedCardIds,
              snapshot.hp,
              snapshot.maxHp,
              ashencrownForm,
              baseHeatRatio,
              multOverride,
              true,
              effectiveVentBarrierForAdrenaline,
            );
      if (
        hasRedlineGov &&
        baseHeatRatio >= 0.7 &&
        baseHeatRatio - (effCoolPerSec * lookaheadTicks) / (60 * maxHeatSafe) < 0.7
      ) {
        const nextShotAt069 = computeNextShotHeatRatio(
          turretId,
          tier,
          turret.maxHeat,
          appliedCardIds,
          snapshot.hp,
          snapshot.maxHp,
          ashencrownForm,
          0.69,
          multOverride,
          true,
          effectiveVentBarrierForAdrenaline,
        );
        // Physical worst post-shot heat upper bound is max(H + rawNextShot, 0.70 + nextShotAt069):
        // heat must first cool by (H - 0.70) before losing #22's 0.88x discount.
        return Math.max(rawNextShot, nextShotAt069 - (baseHeatRatio - 0.7));
      }
      return rawNextShot;
    };
    const nextShot0CliffGuard = computeCliffGuardedNextShot(
      0,
      heatRatio,
      activeGearshiftMult,
      redlineGovCliffLookaheadTicks,
      nextShot0,
    );
    const nextShotCurrentCliffGuard = computeCliffGuardedNextShot(
      currentTier,
      heatRatio,
      activeGearshiftMult,
      redlineGovCliffLookaheadTicks,
      nextShotCurrent,
    );

    const t0OverheatBuf = singleHexerOnlyUnderGov ? 0.01 : 0.025;
    const imminentOverheatAtT0 =
      !turret.overheated &&
      !barrelLockedInReload &&
      currentTier === 0 &&
      heatRatio + nextShot0CliffGuard + flareMargin >= overheatLimit - t0OverheatBuf;
    // [R26-1.1 / R30-2 / R31-1 / R42-1 / R51-3] Decouple overheat protection (flareMargin guarded strictly against
    // overheatLimit in imminentOverheatAtT0) from optional Tier-0 Redline-ceiling feathering (t0UpperBound).
    // Never tap-hold for Redline-ceiling alone during Boss interrupt telegraphs, urgent defense-line threats, or guaranteed early flare vent.
    const t0UpperBound = Math.min(hasRedlineGov ? 0.875 : 0.9, overheatLimit - 0.01);
    const tier0RedlineCap = Math.max(0.71, t0UpperBound - nextShot0);
    const holdFireAtT0 =
      imminentOverheatAtT0 ||
      (!turret.overheated &&
        !barrelLockedInReload &&
        currentTier === 0 &&
        !hasUrgentT0FireNeed &&
        !guaranteedEarlyFlareVent &&
        heatRatio >= tier0RedlineCap &&
        heatRatio + nextShot0 > t0UpperBound);

    // [R32-1 / R46-5 / R49-1 / R49-4 / R49-A R2 Note #3 / R51-1 / R51-3 / R57-1 / R60-1 / R60-2 / R61-1 / R63-2]
    // Preserve RMB holdFire across hitstop on ALL tiers (0..3) when unfreezing would trigger a 1-tick overheat
    // (skipping phantom RMB while barrelLockedInReload), abort an active #16 vent / #25 slag-bleed cool cycle,
    // break #07/#26 thermal discipline, break R73-D1/R76-D1 heat_flare cease-fire vent-deflect, or prematurely
    // release an active prior throttle RMB hold — honoring !hasBossInterruptTelegraph, maxAsherSimY < WALL_BREACH_BYPASS_Y,
    // and each branch's active-path abort/completion conditions without letting tail lastThrottleHoldFire mask releases.
    const ventBarrierLiveGrantJump =
      liveVentBarrierHp !== null &&
      prevLiveVentBarrierHp >= 0 &&
      prevLiveVentBarrierHp < ventBarrierMaxCap - 1e-9 &&
      (liveVentBarrierHp >= prevLiveVentBarrierHp + 10 - 1e-6 || ventBarrierAlreadyFull);
    const ventBarrierCompletedThisTick =
      controller.ventBarrierCycleActive &&
      !turret.overheated &&
      (liveVentBarrierHp !== null
        ? !ventBarrierWasAlreadyFullBeforeTick &&
          ((heatRatio <= 0.48 + 1e-9 && ventBarrierLiveGrantJump) ||
            (heatRatio <= 0.47 && !ventBarrierAlreadyFull))
        : heatRatio <= 0.47);
    const ventBarrierFullExitNoGrant =
      controller.ventBarrierCycleActive && ventBarrierAlreadyFull && !ventBarrierCompletedThisTick;
    ventBarrierCycleExitedThisTick = ventBarrierCompletedThisTick || ventBarrierFullExitNoGrant;
    const ventBarrierAbortedThisTick =
      controller.ventBarrierCycleActive &&
      !turret.overheated &&
      !ventBarrierCycleExitedThisTick &&
      (maxAsherSimY >= 600 ||
        hasHeatFlareTelegraph ||
        hasBossInterruptTelegraph ||
        asherHeatMargin > 0);
    const ventBarrierHoldInvalidated =
      controller.ventBarrierCycleActive &&
      (ventBarrierCycleExitedThisTick || ventBarrierAbortedThisTick);
    const slagFrontlineAbort =
      hasBossInterruptTelegraph ||
      maxNonBossSimY >= 740 ||
      hasUrgentCloseSpecial ||
      (maxNonBossSimY >= 640 && (engageableNonBossCount >= 3 || hasKillVent));
    const slagBleedHoldInvalidated =
      controller.slagBleedCoolCycleActive && (barrelLockedInReload || slagFrontlineAbort);
    // [R79-3 / R87-1 / R93-2 / R94-1C / #619 Core Slice Z] #50 survival-kinetic-bulwark-slam completion,
    // incidental/reactive cooldown detection, #16 incidental +20 payout ledger sync,
    // #619 Core Slice Z smart yield parity (curBar < maxBar - 1e-9 & 21-tick post-yield grace window
    // resetting bulwarkActiveVentTicks=0 while yielding to #16 or #36), and abort/timeout state.
    const manualVentGrantAvailableBeforeIncidental = !(
      currentTide !== null && controller.ventBarrierGrantedTide === currentTide
    );
    const ventBarrierIncidentalCeaseFireOrBigJump =
      prevHoldFire ||
      !snapshot.hasEngageable ||
      (liveVentBarrierHp !== null &&
        prevLiveVentBarrierHp >= 0 &&
        liveVentBarrierHp >= prevLiveVentBarrierHp + 10 - 1e-6);
    const ventBarrierIncidentalGrantThisTick =
      hasPurgeShield &&
      !turret.overheated &&
      controller.ventBarrierArmed &&
      manualVentGrantAvailableBeforeIncidental &&
      !controller.ventBarrierCycleActive &&
      !detectedBarrelShot &&
      ventBarrierIncidentalCeaseFireOrBigJump &&
      heatRatio <= 0.48 + 1e-9 &&
      ventBarrierLiveGrantJump;
    if (ventBarrierIncidentalGrantThisTick) {
      controller.ventBarrierArmed = false;
      if (currentTide !== null) {
        controller.ventBarrierGrantedTide = currentTide;
      }
    }
    // [R116-2 / R116-2 R2] Track live #49 Tier-0 forge barrier gains (+4 or cap-clamped <=4) into aegisForgedInTide,
    // including simultaneous -4 T2 discharge + +4 T0-projectile forge landings on the same tpf>=2 frame
    // while a recently fired T0 shot could still be in flight (<=45t).
    let observedAegisBarrierGainThisTick = false;
    if (
      hasAegisDischarge &&
      !turret.overheated &&
      !isNewAegisTide &&
      !isTideTransition &&
      !isBackwardTickReset &&
      liveVentBarrierHp !== null &&
      prevLiveVentBarrierHp >= 0 &&
      !ventBarrierCompletedThisTick &&
      !ventBarrierIncidentalGrantThisTick
    ) {
      const rawBarrierDelta = liveVentBarrierHp - prevLiveVentBarrierHp;
      if (rawBarrierDelta > 1e-6) {
        observedAegisBarrierGainThisTick = true;
      }
      const recentT0ForgeFlight =
        controller.aegisLastT0ShotTick >= 0 &&
        tick - controller.aegisLastT0ShotTick <= 45;
      const expectedPreForgeBarrier =
        aegisDischargedThisTick &&
        recentT0ForgeFlight &&
        prevLiveVentBarrierHp >= AEGIS_SHIELD_COST - 1e-9
          ? Math.max(0, prevLiveVentBarrierHp - AEGIS_SHIELD_COST)
          : prevLiveVentBarrierHp;
      const aegisForgeGain = liveVentBarrierHp - expectedPreForgeBarrier;
      if (aegisForgeGain > 1e-6 && aegisForgeGain <= 4 + 1e-6) {
        controller.aegisForgedInTide = Math.min(
          36,
          Math.round((controller.aegisForgedInTide + aegisForgeGain) * 100) / 100,
        );
      }
    }
    if (
      !ventBarrierIncidentalGrantThisTick &&
      hasPurgeShield &&
      !turret.overheated &&
      controller.ventBarrierArmed &&
      !controller.ventBarrierCycleActive &&
      !detectedBarrelShot &&
      (prevHoldFire || !snapshot.hasEngageable) &&
      heatRatio <= 0.48 + 1e-9 &&
      ventBarrierWasAlreadyFullBeforeTick
    ) {
      // Mirror engine.ts:298,306-308: cooling to <=48% while already at maxBar disarms #16 without spending per-tide grant.
      controller.ventBarrierArmed = false;
    }
    const manualVentGrantAvailableThisTide = !(
      currentTide !== null && controller.ventBarrierGrantedTide === currentTide
    );
    const bulwarkYieldingToManualVentNow =
      hasKineticBulwarkSlam &&
      hasPurgeShield &&
      controller.ventBarrierArmed &&
      manualVentGrantAvailableThisTide &&
      liveVentBarrierHp !== null &&
      liveVentBarrierHp < ventBarrierMaxCap - 1e-9 &&
      heatRatio > 0.48 + 1e-9 &&
      effCoolPerSec > 1e-9 &&
      !(prevHoldFire && tickDelta > 0 && prevHeatRatio >= 0 && heatRatio >= prevHeatRatio - 1e-9);
    const bulwarkWasYieldingToManualVent =
      hasKineticBulwarkSlam &&
      hasPurgeShield &&
      prevVentBarrierArmed &&
      manualVentGrantAvailableBeforeIncidental &&
      prevLiveVentBarrierHp >= 0 &&
      prevLiveVentBarrierHp < ventBarrierMaxCap - 1e-9 &&
      prevHeatRatio > 0.48 + 1e-9 &&
      heatRatio > 0.48 + 1e-9 &&
      effCoolPerSec > 1e-9 &&
      heatRatio < prevHeatRatio - 1e-9;
    const bulwarkHeldPostReloadTicks =
      controller.bulwarkSlamHoldStartTick >= 0 && tick >= controller.bulwarkSlamHoldStartTick
        ? tick - controller.bulwarkSlamHoldStartTick
        : 0;
    const prevBulwarkCeaseFireTicks =
      typeof controller.bulwarkCeaseFireTicks === 'number' &&
      Number.isFinite(controller.bulwarkCeaseFireTicks) &&
      controller.bulwarkCeaseFireTicks > 0
        ? controller.bulwarkCeaseFireTicks
        : 0;
    // [R96-1 R2 / #80 P2 / R101-1] Mirror src/sim/cardsExpansion.ts:4619-4624 em.emberHoldFireTicks pre-reload
    // accumulation (increments on holdFire && !firedThisTick && !overheated regardless of fireCooldown).
    // Skip the rising-hold lag frame ONLY when holdFireInputLagFrames > 0 (1-frame-lag synthetic harnesses);
    // under live Chrome + Phaser 3 synchronous 0-frame mousedown/touchstart delivery (holdFireInputLagFrames === 0),
    // holdFire takes effect on tick 0 so the rising frame already accumulates +tickDelta without -tpf undercount.
    const prevEmberHoldFireTicks =
      typeof controller.emberHoldFireTicks === 'number' &&
      Number.isFinite(controller.emberHoldFireTicks) &&
      controller.emberHoldFireTicks > 0
        ? controller.emberHoldFireTicks
        : 0;
    const isRisingHoldLagFrame =
      holdFireInputLagFrames > 0 &&
      prevEmberHoldFireTicks === 0 &&
      prevSeenTick >= 0 &&
      controller.holdFireStartTick === prevSeenTick;
    if (hasEmberDetonator && !turret.overheated && prevHoldFire && !detectedBarrelShot) {
      controller.emberHoldFireTicks =
        tickDelta > 0 && !isRisingHoldLagFrame
          ? Math.min(1_000_000, prevEmberHoldFireTicks + tickDelta)
          : prevEmberHoldFireTicks;
    } else {
      controller.emberHoldFireTicks = 0;
    }
    // [R99-3 / R99-3 R2 / R99-3 R3] Derive observable #36 living-ember possibility strictly from player-observable history:
    // -1000 = proven 0 living embers (tide change / empty road / #36 detonation cleared past flight + 30t / expired > 360t + flight),
    // >= 0 = last observed shot tick with #36, -1 = unproven initial mid-combat state (conservative).
    // Because a prior #36 detonation resets em.emberHoldFireTicks = 0 (src/sim/cardsExpansion.ts:4711), an in-flight shot
    // landing as late as lastEmberShotTick + emberMaxFlightTicks needs up to EMBER_DETONATOR_HOLD_TICKS (30t) MORE
    // continuous hold to detonate -> gate #36 clear on postFlightDetonateTicks = emberMaxFlightTicks + 30 across all 6 turrets.
    const emberMaxDurationTicks = EMBER_DETONATOR_DURATION_TICKS + emberMaxFlightTicks;
    const postFlightDetonateTicks = emberMaxFlightTicks + EMBER_DETONATOR_HOLD_TICKS;
    const preDetLastEmberShotTick =
      typeof controller.lastEmberShotTick === 'number' &&
      Number.isFinite(controller.lastEmberShotTick)
        ? controller.lastEmberShotTick
        : -1;
    const postFlightDetonateCleared =
      preDetLastEmberShotTick >= 0
        ? tick - preDetLastEmberShotTick > postFlightDetonateTicks
        : preDetLastEmberShotTick === -1000 ||
          controller.emberHoldFireTicks >= postFlightDetonateTicks;
    if (
      hasEmberDetonator &&
      !turret.overheated &&
      !detectedBarrelShot &&
      controller.emberHoldFireTicks >= EMBER_DETONATOR_HOLD_TICKS &&
      postFlightDetonateCleared
    ) {
      controller.lastEmberShotTick = -1000;
    } else if (
      hasEmberDetonator &&
      preDetLastEmberShotTick >= 0 &&
      tick - preDetLastEmberShotTick > emberMaxDurationTicks
    ) {
      controller.lastEmberShotTick = -1000;
    }
    const curLastEmberShotTick =
      typeof controller.lastEmberShotTick === 'number' &&
      Number.isFinite(controller.lastEmberShotTick)
        ? controller.lastEmberShotTick
        : -1;
    const hasPossibleLivingEmbers =
      hasEmberDetonator &&
      livingAsherCount > 0 &&
      (curLastEmberShotTick === -1 ||
        (curLastEmberShotTick >= 0 &&
          tick >= curLastEmberShotTick &&
          tick - curLastEmberShotTick <= emberMaxDurationTicks));
    const computePostFlightRemEmberYield = (
      heldTicks: number,
      anchorTick = tick,
      shotTickOverride?: number,
    ): number => {
      if (!hasEmberDetonator) {
        return 0;
      }
      const hasExplicitShot =
        shotTickOverride !== undefined &&
        Number.isFinite(shotTickOverride) &&
        shotTickOverride >= 0;
      if (!hasExplicitShot && !hasPossibleLivingEmbers) {
        return 0;
      }
      const effectiveShotTick = hasExplicitShot ? shotTickOverride : curLastEmberShotTick;
      const safeHeld = Math.max(0, heldTicks);
      const directRem = Math.max(0, EMBER_DETONATOR_YIELD_MAX_TICKS - safeHeld);
      if (effectiveShotTick >= 0) {
        const flightEndTick = effectiveShotTick + emberMaxFlightTicks;
        const postFlightDetEndTick = effectiveShotTick + postFlightDetonateTicks;
        // [R103-1 / R103-1 R2] First #36 detonation during an unbroken cease-fire of safeHeld
        // ticks ending at anchorTick occurs at firstDetTick = anchorTick - safeHeld + 29
        // (= anchorTick + directRem when safeHeld < 29). Because engine.ts runs stepTurret
        // (#36 detonation resetting em.emberHoldFireTicks=0) strictly BEFORE
        // stepProjectilesAndDamage, an in-flight shot landing at flightEndTick >= firstDetTick
        // (including same-tick ===) plants a fresh ember AFTER det1 and chains a second 30t
        // yield cycle up to postFlightDetEndTick (while anchorTick <= postFlightDetEndTick).
        // Conversely, if flightEndTick < firstDetTick and safeHeld >= 29 (e.g. cinderlob whose
        // 30t mortar already landed before mid-reload det1), NO shot can re-plant after det1 -> 0t.
        const firstDetTick = anchorTick - safeHeld + EMBER_DETONATOR_YIELD_MAX_TICKS;
        const canChainPostDetonation =
          flightEndTick >= firstDetTick && anchorTick <= postFlightDetEndTick;
        if (!canChainPostDetonation) {
          return directRem;
        }
        const rawPostFlightRem = Math.max(0, postFlightDetEndTick + 1 - anchorTick);
        // While a shot is still in flight (anchorTick <= flightEndTick), a post-detonation re-plant can
        // chain a full additional 30t yield cycle (> 29t total post-reload yield -> cycleStrictDelayTicks > 50!).
        // Once flight has ended (anchorTick > flightEndTick), no new ember can land so at most 29t remain.
        const postFlightRem =
          anchorTick <= flightEndTick
            ? rawPostFlightRem
            : Math.min(EMBER_DETONATOR_YIELD_MAX_TICKS, rawPostFlightRem);
        return Math.max(directRem, postFlightRem);
      }
      const unprovenPostFlightRem = Math.min(
        EMBER_DETONATOR_YIELD_MAX_TICKS,
        Math.max(0, postFlightDetonateTicks - safeHeld),
      );
      return Math.max(directRem, unprovenPostFlightRem);
    };
    // [R103-1 R2] Project pre-reload emberHoldFireTicks forward to anchorTick = tick + preReloadSpanTicks
    // so non-monotonic chained re-plant triggers (larger heldAtAnchor pulls firstDetTick <= flightEndTick)
    // and mid-reload completion (cinderlob det1 > flightEnd -> 0t) are both modeled accurately without
    // unprojected under-estimation or reload double-counting.
    const computePreReloadEmberYield = (
      baseHeldTicks: number,
      preReloadSpanTicks: number,
      anchorTick: number,
      canHoldImmediatelyThroughReload: boolean,
      shotTickOverride?: number,
    ): number => {
      if (!hasEmberDetonator) {
        return 0;
      }
      const hasExplicitShot =
        shotTickOverride !== undefined &&
        Number.isFinite(shotTickOverride) &&
        shotTickOverride >= 0;
      if (!hasExplicitShot && !hasPossibleLivingEmbers) {
        return 0;
      }
      const safeSpan = Math.max(0, preReloadSpanTicks);
      if (safeSpan <= 0) {
        return computePostFlightRemEmberYield(baseHeldTicks, anchorTick, shotTickOverride);
      }
      const safeBaseHeld = Math.max(0, baseHeldTicks);
      if (canHoldImmediatelyThroughReload) {
        return computePostFlightRemEmberYield(
          safeBaseHeld + safeSpan,
          anchorTick,
          shotTickOverride,
        );
      }
      // When barrelLockedInReload suppresses mid-reload holdFire until estRemCdTicks < minBarrelLockMargin,
      // hold resets while locked and only accumulates during the final tail before reload completion
      // (spanning [minTailHeld..maxTailHeld] across tpf phase boundaries).
      const holdLagTicks = holdFireInputLagFrames > 0 ? effectiveTpf : 0;
      const maxTailSpan = Math.min(safeSpan, Math.max(0, minBarrelLockMargin - 1));
      const minTailSpan = Math.max(0, maxTailSpan - Math.max(0, effectiveTpf - 1));
      const maxTailHeld = Math.max(0, maxTailSpan - holdLagTicks);
      const minTailHeld = Math.max(0, minTailSpan - holdLagTicks);
      return Math.max(
        computePostFlightRemEmberYield(minTailHeld, anchorTick, shotTickOverride),
        computePostFlightRemEmberYield(maxTailHeld, anchorTick, shotTickOverride),
      );
    };
    const bulwarkChargeBarrierReady =
      prevLiveVentBarrierHp >= BULWARK_ACTIVE_VENT_MIN_BARRIER - 1e-9 ||
      (prevLiveVentBarrierHp < 0 &&
        liveVentBarrierHp !== null &&
        liveVentBarrierHp >= BULWARK_ACTIVE_VENT_MIN_BARRIER - 1e-9) ||
      ((ventBarrierCompletedThisTick || ventBarrierIncidentalGrantThisTick) &&
        liveVentBarrierHp !== null &&
        liveVentBarrierHp >= BULWARK_ACTIVE_VENT_MIN_BARRIER - 1e-9);
    const bulwarkCanChargeCeaseFire =
      hasKineticBulwarkSlam &&
      !turret.overheated &&
      prevHoldFire &&
      chamberReadyForCeaseFire &&
      tick >= controller.bulwarkSlamCooldownUntilTick &&
      bulwarkChargeBarrierReady;
    const bulwarkChargedCeaseFireThisTick =
      bulwarkCanChargeCeaseFire && !bulwarkWasYieldingToManualVent;
    const prevBulwarkPreReloadEmberTicks =
      typeof controller.bulwarkPreReloadEmberTicks === 'number' &&
      Number.isFinite(controller.bulwarkPreReloadEmberTicks) &&
      controller.bulwarkPreReloadEmberTicks > 0
        ? controller.bulwarkPreReloadEmberTicks
        : 0;
    const prevBulwarkCycleEmberYieldTicks =
      typeof controller.bulwarkCycleEmberYieldTicks === 'number' &&
      Number.isFinite(controller.bulwarkCycleEmberYieldTicks) &&
      controller.bulwarkCycleEmberYieldTicks >= 0
        ? controller.bulwarkCycleEmberYieldTicks
        : -1;
    let preReloadEmberTicks = prevBulwarkPreReloadEmberTicks;
    let cycleEmberYieldTicks = prevBulwarkCycleEmberYieldTicks;
    if (bulwarkChargedCeaseFireThisTick) {
      if (prevBulwarkCeaseFireTicks === 0) {
        // [R103-1 R2] Align post-flight reload-entry anchor with prevEmberHoldFireTicks and
        // bulwarkCeaseFireTicks (both measured from reloadAnchorTick = tick - max(0, tickDelta))
        // so tpf=2/3 never under-computes rawPostFlightRem or shifts firstDetTick late by +tickDelta!
        const reloadAnchorTick = tick - Math.max(0, tickDelta);
        const postFlightRemAtReload = computePostFlightRemEmberYield(
          prevEmberHoldFireTicks,
          reloadAnchorTick,
        );
        preReloadEmberTicks = !hasEmberDetonator
          ? 0
          : !hasPossibleLivingEmbers
            ? EMBER_DETONATOR_YIELD_MAX_TICKS
            : prevEmberHoldFireTicks < EMBER_DETONATOR_YIELD_MAX_TICKS
              ? prevEmberHoldFireTicks
              : Math.max(0, EMBER_DETONATOR_YIELD_MAX_TICKS - postFlightRemAtReload);
        // [R103-1] Never bypass computePostFlightRemEmberYield when prevEmberHoldFireTicks < 29,
        // and never hard-cap cycleStrictDelayTicks at 50t while an in-flight shot can re-plant
        // after det1 and chain a second 30t #36 yield cycle!
        cycleEmberYieldTicks = !hasEmberDetonator
          ? 0
          : !hasPossibleLivingEmbers
            ? 0
            : postFlightRemAtReload;
        controller.bulwarkPreReloadEmberTicks = preReloadEmberTicks;
        controller.bulwarkCycleEmberYieldTicks = cycleEmberYieldTicks;
      }
    } else {
      preReloadEmberTicks = 0;
      cycleEmberYieldTicks = -1;
      controller.bulwarkPreReloadEmberTicks = 0;
      controller.bulwarkCycleEmberYieldTicks = -1;
    }
    const remEmberYieldTicks = hasEmberDetonator
      ? cycleEmberYieldTicks >= 0
        ? cycleEmberYieldTicks
        : Math.max(0, EMBER_DETONATOR_YIELD_MAX_TICKS - preReloadEmberTicks)
      : 0;
    const cycleStrictDelayTicks = BULWARK_ACTIVE_VENT_DELAY_TICKS + remEmberYieldTicks;
    if (bulwarkChargedCeaseFireThisTick) {
      controller.bulwarkCeaseFireTicks =
        tickDelta > 0
          ? Math.min(cycleStrictDelayTicks + 4, prevBulwarkCeaseFireTicks + tickDelta)
          : prevBulwarkCeaseFireTicks;
    } else {
      controller.bulwarkCeaseFireTicks = 0;
    }
    const bulwarkBarrierDrop =
      liveVentBarrierHp !== null && prevLiveVentBarrierHp >= 0
        ? Math.max(0, prevLiveVentBarrierHp - liveVentBarrierHp)
        : 0;
    const bulwarkCeaseFireAtDelay =
      controller.bulwarkCeaseFireTicks >= BULWARK_ACTIVE_VENT_DELAY_TICKS;
    const bulwarkCeaseFireAtStrictDelay =
      controller.bulwarkCeaseFireTicks >= cycleStrictDelayTicks;
    const bulwarkHeldAtStrictDelay =
      controller.bulwarkSlamHoldStartTick >= 0 &&
      bulwarkHeldPostReloadTicks >= cycleStrictDelayTicks - 1;
    // [R96-1 / R96-1 R2 / R99-3 / #619 Core Slice Z] Under #50+#36, live ember charges hold bulwarkActiveVentTicks=0 until
    // em.emberHoldFireTicks reaches 30 (including pre-reload cease-fire ticks R), leaving remEmberYieldTicks = max(0, 29 - R)
    // post-reload yield ticks before a fresh 21t grace window -> cycleStrictDelayTicks = 21 + remEmberYieldTicks in [21..50],
    // collapsing cleanly to 0 yield (21t) whenever observable history proves 0 living embers (!hasPossibleLivingEmbers).
    // Keep fuzzy rebuild/mixed/stacked matching & incidental CD lock gated on strict delay (!bulwarkInEmberYieldOrGrace /
    // bulwarkCeaseFireAtStrictDelay) when remEmberYieldTicks > 0 so a 2-dmg hit during yield never triggers a phantom slam,
    // while allowing exact -10 (or kill-proven +2k rebuild when kills > prevKills) across [21..cycleStrictDelayTicks].
    const bulwarkInEmberYieldOrGrace =
      hasEmberDetonator &&
      remEmberYieldTicks > 0 &&
      !bulwarkCeaseFireAtStrictDelay &&
      !bulwarkHeldAtStrictDelay;
    const bulwarkCeaseFireKnownPreDelay =
      prevBulwarkCeaseFireTicks > 0 && !bulwarkCeaseFireAtDelay;
    const bulwarkProactiveExactWindow =
      controller.bulwarkSlamCycleActive &&
      bulwarkChargedCeaseFireThisTick &&
      !bulwarkCeaseFireKnownPreDelay &&
      (bulwarkInSemicircleCount > 0 || prevBulwarkHadSemicircleTarget) &&
      (bulwarkCeaseFireAtDelay ||
        (controller.bulwarkSlamHoldStartTick >= 0 &&
          bulwarkHeldPostReloadTicks >= BULWARK_ACTIVE_VENT_DELAY_TICKS - 1));
    const bulwarkInProactiveDueWindow =
      controller.bulwarkSlamCycleActive &&
      bulwarkChargedCeaseFireThisTick &&
      !bulwarkInEmberYieldOrGrace &&
      (bulwarkInSemicircleCount > 0 || prevBulwarkHadSemicircleTarget) &&
      (bulwarkHeldAtStrictDelay || bulwarkCeaseFireAtStrictDelay);
    // [R87-1a / R90-1 / R93-2] Active vent deducts exact BULWARK_ACTIVE_VENT_BARRIER_COST (10). Inside the strict proactive
    // due window (guaranteed active-vent firing tick with semicircle target), recognize:
    // - same-tick k in {0..4} non-bulwark close-defense +2 kill rebuilds (cost - 2*k > 0: 10/8/6/4/2, capped at 8/tide in sim),
    // - same-tick mixed active-vent + close-defense +2*k rebuild (1 <= k < bulwarkMaxRebuildK so cost - 2*k >= 2) + enemy hit
    //   strictly at bulwarkCeaseFireTicks >= BULWARK_ACTIVE_VENT_DELAY_TICKS (never degenerating to drop > 1e-6 at held=20t!),
    // - same-tick stacked enemy barrier hits (drop > cost: e.g. spitter 2 -> 12, hexer 3 -> 13, dragger 5 -> 15),
    // routing real enemyAbsorbed into bulwarkReactiveAbsorbedAccum without polluting or dropping the ledger.
    const prevBulwarkRebuiltInTide = hasKineticBulwarkSlam
      ? clamp(
          typeof controller.bulwarkRebuiltInTide === 'number' &&
            Number.isFinite(controller.bulwarkRebuiltInTide)
            ? controller.bulwarkRebuiltInTide
            : 0,
          0,
          BULWARK_MAX_REBUILD_PER_TIDE,
        )
      : 0;
    if (!hasKineticBulwarkSlam) {
      controller.bulwarkRebuiltInTide = 0;
    }
    const bulwarkRebuildRemainingBudget = Math.max(
      0,
      Math.round((BULWARK_MAX_REBUILD_PER_TIDE - prevBulwarkRebuiltInTide) * 100) / 100,
    );
    const bulwarkPostSlamCapHeadroom = Math.max(
      0,
      Math.round(
        (ventBarrierMaxCap - Math.max(0, prevLiveVentBarrierHp - BULWARK_ACTIVE_VENT_BARRIER_COST)) *
          100,
      ) / 100,
    );
    const bulwarkExactActiveVentDrop =
      Math.abs(bulwarkBarrierDrop - BULWARK_ACTIVE_VENT_BARRIER_COST) <= 1e-6;
    const bulwarkMaxRebuildK = Math.min(
      64,
      Math.max(1, Math.ceil(BULWARK_ACTIVE_VENT_BARRIER_COST / BULWARK_REBUILD_AMOUNT)),
    );
    let bulwarkProactiveRebuildMatch = false;
    let bulwarkMatchedRebuildGain = 0;
    if (bulwarkInProactiveDueWindow && !bulwarkCeaseFireKnownPreDelay) {
      for (let k = 0; k < bulwarkMaxRebuildK; k += 1) {
        const realizedRebuild =
          k === 0
            ? 0
            : Math.min(
                bulwarkRebuildRemainingBudget,
                BULWARK_REBUILD_AMOUNT * k,
                bulwarkPostSlamCapHeadroom,
              );
        if (k > 0 && realizedRebuild <= 1e-6) {
          break;
        }
        const expectedNetDrop =
          Math.round((BULWARK_ACTIVE_VENT_BARRIER_COST - realizedRebuild) * 100) / 100;
        if (expectedNetDrop > 1e-6 && Math.abs(bulwarkBarrierDrop - expectedNetDrop) <= 1e-6) {
          bulwarkProactiveRebuildMatch = true;
          bulwarkMatchedRebuildGain = realizedRebuild;
          break;
        }
      }
    }
    const provenCloseDefenseKills = Math.min(observedKillDelta, vanishedCloseDefenseCount);
    let bulwarkProactiveMidYieldRebuildMatch = false;
    if (
      !bulwarkProactiveRebuildMatch &&
      bulwarkProactiveExactWindow &&
      provenCloseDefenseKills > 0 &&
      bulwarkRebuildRemainingBudget >= BULWARK_REBUILD_AMOUNT - 1e-6 &&
      prevLiveVentBarrierHp < ventBarrierMaxCap - 1e-9
    ) {
      // [R99-3 R3 / R103-2] Close-defense +2 rebuilds ONLY trigger on non-bulwark kills within y >= 700
      // (src/sim/cardsExpansion.ts:7167-7189), bounded by per-enemy speed advance & breach exclusion,
      // remaining per-tide 8/tide rebuild budget, pre-tick cap-36 guard, and drop >= 6 during mid-yield.
      const maxBudgetMidYieldK = Math.floor(
        (bulwarkRebuildRemainingBudget + 1e-6) / BULWARK_REBUILD_AMOUNT,
      );
      const maxMidYieldProvenK = Math.min(
        provenCloseDefenseKills,
        maxBudgetMidYieldK,
        2,
        bulwarkMaxRebuildK - 1,
      );
      for (let k = 1; k <= maxMidYieldProvenK; k += 1) {
        const realizedRebuild = Math.min(
          bulwarkRebuildRemainingBudget,
          BULWARK_REBUILD_AMOUNT * k,
          bulwarkPostSlamCapHeadroom,
        );
        if (realizedRebuild < BULWARK_REBUILD_AMOUNT * k - 1e-6) {
          break;
        }
        const expectedNetDrop =
          Math.round((BULWARK_ACTIVE_VENT_BARRIER_COST - realizedRebuild) * 100) / 100;
        if (expectedNetDrop >= 6 - 1e-6 && Math.abs(bulwarkBarrierDrop - expectedNetDrop) <= 1e-6) {
          bulwarkProactiveMidYieldRebuildMatch = true;
          bulwarkMatchedRebuildGain = realizedRebuild;
          break;
        }
      }
    }
    let bulwarkProactiveMixedDrop = false;
    let bulwarkProactiveMixedEnemyAbsorbed = 0;
    if (
      bulwarkInProactiveDueWindow &&
      bulwarkCeaseFireAtDelay &&
      !bulwarkProactiveRebuildMatch &&
      bulwarkRebuildRemainingBudget >= BULWARK_REBUILD_AMOUNT - 1e-6 &&
      bulwarkBarrierDrop > 1e-6 &&
      bulwarkBarrierDrop < BULWARK_ACTIVE_VENT_BARRIER_COST - 1e-6
    ) {
      for (let k = 1; k < bulwarkMaxRebuildK; k += 1) {
        const realizedRebuild = Math.min(
          bulwarkRebuildRemainingBudget,
          BULWARK_REBUILD_AMOUNT * k,
          bulwarkPostSlamCapHeadroom,
        );
        if (realizedRebuild <= 1e-6) {
          break;
        }
        const netAfterRebuild =
          Math.round((BULWARK_ACTIVE_VENT_BARRIER_COST - realizedRebuild) * 100) / 100;
        if (netAfterRebuild > 1e-6 && bulwarkBarrierDrop > netAfterRebuild + 1e-6) {
          bulwarkProactiveMixedDrop = true;
          bulwarkMatchedRebuildGain = realizedRebuild;
          bulwarkProactiveMixedEnemyAbsorbed = Math.max(
            0,
            Math.round((bulwarkBarrierDrop - netAfterRebuild) * 100) / 100,
          );
          break;
        }
      }
    }
    const bulwarkProactiveStackedDrop =
      bulwarkInProactiveDueWindow &&
      !bulwarkCeaseFireKnownPreDelay &&
      bulwarkBarrierDrop > BULWARK_ACTIVE_VENT_BARRIER_COST + 1e-6;
    const bulwarkProactiveDropMatched =
      bulwarkProactiveRebuildMatch ||
      bulwarkProactiveMidYieldRebuildMatch ||
      bulwarkProactiveMixedDrop ||
      bulwarkProactiveStackedDrop ||
      (bulwarkExactActiveVentDrop &&
        ((bulwarkInProactiveDueWindow && !bulwarkCeaseFireKnownPreDelay) ||
          bulwarkProactiveExactWindow));
    const bulwarkLiveBarrierDropped =
      hasKineticBulwarkSlam &&
      liveVentBarrierHp !== null &&
      prevLiveVentBarrierHp >= BULWARK_ACTIVE_VENT_MIN_BARRIER - 1e-9 &&
      tick >= controller.bulwarkSlamCooldownUntilTick &&
      bulwarkProactiveDropMatched;
    const bulwarkSlamCompletedThisTick =
      controller.bulwarkSlamCycleActive && !turret.overheated && bulwarkLiveBarrierDropped;
    // [R87-1b / R90-1 / R93-2 / R96-1] Detect incidental exact -10 active-vent slams while holding fire for another reason
    // (#07/#25/heat_flare/#16), strictly gated on semicircle target (now or prior tick), chamber readiness (fireCooldown <= 0),
    // >= strict delay (21t normally; 50t under #36 ember yield + 21t grace), and !bulwarkWasYieldingToManualVent.
    const bulwarkIncidentalActiveVentSlam =
      hasKineticBulwarkSlam &&
      !controller.bulwarkSlamCycleActive &&
      !bulwarkWasYieldingToManualVent &&
      !turret.overheated &&
      prevHoldFire &&
      chamberReadyForCeaseFire &&
      bulwarkCeaseFireAtStrictDelay &&
      (bulwarkInSemicircleCount > 0 || prevBulwarkHadSemicircleTarget) &&
      liveVentBarrierHp !== null &&
      prevLiveVentBarrierHp >= BULWARK_ACTIVE_VENT_MIN_BARRIER - 1e-9 &&
      tick >= controller.bulwarkSlamCooldownUntilTick &&
      bulwarkExactActiveVentDrop;
    const bulwarkBarrierShattered =
      hasKineticBulwarkSlam &&
      !turret.overheated &&
      liveVentBarrierHp !== null &&
      prevLiveVentBarrierHp > 1e-9 &&
      liveVentBarrierHp <= 1e-6;
    const bulwarkEnemyAbsorbedThisTick =
      bulwarkSlamCompletedThisTick && bulwarkProactiveStackedDrop
        ? Math.max(
            0,
            Math.round((bulwarkBarrierDrop - BULWARK_ACTIVE_VENT_BARRIER_COST) * 100) / 100,
          )
        : bulwarkSlamCompletedThisTick && bulwarkProactiveMixedDrop
          ? bulwarkProactiveMixedEnemyAbsorbed
          : !bulwarkSlamCompletedThisTick && !bulwarkIncidentalActiveVentSlam
            ? bulwarkBarrierDrop
            : 0;
    if (
      hasKineticBulwarkSlam &&
      !turret.overheated &&
      bulwarkEnemyAbsorbedThisTick > 1e-6
    ) {
      const prevAccum =
        typeof controller.bulwarkReactiveAbsorbedAccum === 'number' &&
        Number.isFinite(controller.bulwarkReactiveAbsorbedAccum) &&
        controller.bulwarkReactiveAbsorbedAccum > 0
          ? controller.bulwarkReactiveAbsorbedAccum
          : 0;
      controller.bulwarkReactiveAbsorbedAccum = Math.min(
        36,
        Math.round((prevAccum + bulwarkEnemyAbsorbedThisTick) * 100) / 100,
      );
    }
    const bulwarkReactiveSlamDetected =
      bulwarkIncidentalActiveVentSlam ||
      (hasKineticBulwarkSlam &&
        !turret.overheated &&
        !bulwarkSlamCompletedThisTick &&
        liveVentBarrierHp !== null &&
        prevLiveVentBarrierHp > 1e-9 &&
        bulwarkBarrierDrop > 1e-6 &&
        tick >= controller.bulwarkSlamCooldownUntilTick &&
        (bulwarkInSemicircleCount > 0 || prevBulwarkHadSemicircleTarget) &&
        (bulwarkBarrierDrop >= 14 - 1e-6 ||
          controller.bulwarkReactiveAbsorbedAccum >= 14 - 1e-6 ||
          (bulwarkBarrierShattered &&
            (prevLiveVentBarrierHp >= 10 - 1e-6 ||
              controller.bulwarkReactiveAbsorbedAccum >= 10 - 1e-6))));
    if (bulwarkSlamCompletedThisTick || bulwarkReactiveSlamDetected) {
      controller.bulwarkSlamCooldownUntilTick = tick + BULWARK_COOLDOWN_TICKS;
      controller.bulwarkCeaseFireTicks = 0;
      controller.bulwarkPreReloadEmberTicks = 0;
      controller.bulwarkCycleEmberYieldTicks = -1;
      if (!bulwarkSlamCompletedThisTick && !bulwarkIncidentalActiveVentSlam) {
        controller.bulwarkReactiveAbsorbedAccum = 0;
      }
    }
    // [R103-2] Track realized #50 close-defense rebuilds against per-tide 8/tide budget (same-tick rebuild
    // slam OR non-slam close-defense kill positive barrier step; cap-36 clamped +0 kills never consume budget).
    if (hasKineticBulwarkSlam && !turret.overheated && !isTideTransition && !isBackwardTickReset) {
      if (bulwarkSlamCompletedThisTick && bulwarkMatchedRebuildGain > 1e-6) {
        controller.bulwarkRebuiltInTide = Math.min(
          BULWARK_MAX_REBUILD_PER_TIDE,
          Math.round((prevBulwarkRebuiltInTide + bulwarkMatchedRebuildGain) * 100) / 100,
        );
      } else if (
        !bulwarkSlamCompletedThisTick &&
        !bulwarkIncidentalActiveVentSlam &&
        !ventBarrierCompletedThisTick &&
        !ventBarrierIncidentalGrantThisTick &&
        liveVentBarrierHp !== null &&
        prevLiveVentBarrierHp >= 0 &&
        provenCloseDefenseKills > 0 &&
        bulwarkRebuildRemainingBudget > 1e-6
      ) {
        const barGain = Math.round((liveVentBarrierHp - prevLiveVentBarrierHp) * 100) / 100;
        const maxPossibleGain = Math.min(
          BULWARK_REBUILD_AMOUNT * provenCloseDefenseKills,
          bulwarkRebuildRemainingBudget,
        );
        if (barGain > 1e-6 && barGain <= maxPossibleGain + 1e-6) {
          controller.bulwarkRebuiltInTide = Math.min(
            BULWARK_MAX_REBUILD_PER_TIDE,
            Math.round((prevBulwarkRebuiltInTide + barGain) * 100) / 100,
          );
        }
      }
    }
    const bulwarkHasBarrier =
      liveVentBarrierHp !== null && liveVentBarrierHp >= BULWARK_ACTIVE_VENT_MIN_BARRIER - 1e-9;
    const bulwarkOffCooldown = tick >= controller.bulwarkSlamCooldownUntilTick;
    const bulwarkHasTargetValue =
      bulwarkInSemicircleCount >= 2 ||
      (bulwarkInSemicircleCount >= 1 && bulwarkHasSubstantialTarget);
    const bulwarkTimedOut =
      controller.bulwarkSlamCycleActive &&
      controller.bulwarkSlamHoldStartTick >= 0 &&
      bulwarkHeldPostReloadTicks >= cycleStrictDelayTicks + effectiveTpf + 4;
    const bulwarkHoldLagTicks = holdFireInputLagFrames > 0 ? effectiveTpf : 0;
    const bulwarkActiveRemDelayTicks =
      controller.bulwarkSlamHoldStartTick >= 0
        ? cycleStrictDelayTicks
        : BULWARK_ACTIVE_VENT_DELAY_TICKS +
          (prevHoldFire && !detectedBarrelShot
            ? computePreReloadEmberYield(
                controller.emberHoldFireTicks,
                estChamberRemTicks,
                tick + estChamberRemTicks,
                !barrelLockedInReload,
              )
            : computePreReloadEmberYield(
                0,
                !barrelLockedInReload
                  ? Math.max(0, estChamberRemTicks - bulwarkHoldLagTicks)
                  : estChamberRemTicks,
                tick + estChamberRemTicks,
                !barrelLockedInReload,
              ));
    const bulwarkRemSlamTicks =
      controller.bulwarkSlamHoldStartTick >= 0
        ? Math.max(1, cycleStrictDelayTicks - bulwarkHeldPostReloadTicks + effectiveTpf)
        : estChamberRemTicks + bulwarkActiveRemDelayTicks + effectiveTpf + 2;
    const bulwarkBreachUnsafeActive =
      bulwarkMinTicksToWallOutside < bulwarkRemSlamTicks + 2 ||
      bulwarkMinTicksToWallInside < Math.max(2, bulwarkRemSlamTicks - 1);
    const bulwarkSlamAbortedThisTick =
      controller.bulwarkSlamCycleActive &&
      !turret.overheated &&
      !bulwarkSlamCompletedThisTick &&
      (!hasKineticBulwarkSlam ||
        hasGlobalZeroKnockback ||
        !bulwarkHasBarrier ||
        !bulwarkOffCooldown ||
        bulwarkYieldingToManualVentNow ||
        bulwarkInSemicircleCount === 0 ||
        hasBossInterruptTelegraph ||
        hasHeatFlareTelegraph ||
        bulwarkTimedOut ||
        bulwarkBreachUnsafeActive);
    bulwarkSlamExitedThisTick = bulwarkSlamCompletedThisTick || bulwarkSlamAbortedThisTick;
    const bulwarkHoldInvalidated =
      controller.bulwarkSlamCycleActive && (barrelLockedInReload || bulwarkSlamExitedThisTick);
    // [R69-3 / R72-3 / R75-1] Under Ashencrown P3 Law 3, firing in (28%, 48%] loses BOTH #07 cold bonus and Law 3 +50%
    // (-63.7% effective damage vs <=28% 2.7565x w/ 35% shred), and firing >=50% eats the 0.73x hot-bore penalty (0% shred).
    // Because Ashencrown P3 has stopRange=0 and parks at the wall (simY >= WALL_BREACH_BYPASS_Y), P3 crisis is ALWAYS
    // lunge_surge interrupt or a non-boss wall breacher (maxNonBossSimY >= WALL_BREACH_BYPASS_Y) across ALL heat ratios
    // (including >=50% post-lunge heat, preventing permanent 0.73x hot-bore lock). Keep inAshencrownP3ColdLaw3 (<50%)
    // solely on p3ColdLaw3CrisisLock so real P3 crises above p3ColdLaw3CrisisHeatCap (or >=50%) and non-boss wall breaches
    // fire immediately without being locked.
    const isAshencrownP3 = ashencrownForm === 3;
    const inAshencrownP3ColdLaw3 = isAshencrownP3 && heatRatio < 0.5;
    const hasColdBoreCrisis = isAshencrownP3
      ? hasBossInterruptTelegraph || maxNonBossSimY >= WALL_BREACH_BYPASS_Y
      : hasBossInterruptTelegraph || maxAsherSimY >= WALL_BREACH_BYPASS_Y;
    const reloadTicksT1ForColdBore = Math.max(
      1,
      Math.floor(60 / (effFireRate * effectiveTierRateMult(1))),
    );
    const p3PostColdShotResidual =
      coldBoreTarget +
      nextShot1 -
      (effCoolPerSec * reloadTicksT1ForColdBore) / (60 * maxHeatSafe);
    const p3ColdLaw3CrisisHeatCap = Math.min(
      coldBoreColdRatio + 0.12,
      Math.max(coldBoreColdRatio + 0.08, p3PostColdShotResidual + 0.006),
    );
    const p3ColdLaw3CrisisLock =
      inAshencrownP3ColdLaw3 &&
      heatRatio <= p3ColdLaw3CrisisHeatCap + 1e-9 &&
      maxNonBossSimY < WALL_BREACH_BYPASS_Y;
    const coldBoreCrisisBypass = hasColdBoreCrisis && !p3ColdLaw3CrisisLock;
    const shouldHoldForColdBore = isAshencrownP3
      ? !coldBoreCrisisBypass && heatRatio >= coldBoreHoldStart
      : !hasColdBoreCrisis &&
        heatRatio >= coldBoreHoldStart &&
        (heatRatio >= coldBoreEmergencyCeiling || maxAsherSimY < 680);
    const coldBoreHoldInvalidated = !hasColdBoreActive || !shouldHoldForColdBore;
    const hasCryoUrgentWallBreach =
      hasCryoBreachingBossFinish || maxNonBossSimY >= WALL_BREACH_BYPASS_Y;
    const cryoAbovePenalty = heatRatio >= CRYO_HOT_PENALTY_START_RATIO - 0.01;
    const cryoWouldBreachPenalty =
      heatRatio >= CRYO_LOW_REDLINE_MAX_RATIO - 0.02 &&
      heatRatio + nextShotCurrent > CRYO_HOT_PENALTY_START_RATIO - 0.01;
    const cryoAbovePenaltyHold =
      cryoAbovePenalty &&
      !hasBossInterruptTelegraph &&
      !hasCryoUrgentWallBreach &&
      maxNonBossSimY < 700;
    const cryoWouldBreachHold =
      cryoWouldBreachPenalty &&
      !hasBossInterruptTelegraph &&
      !hasCryoUrgentWallBreach &&
      maxNonBossSimY < 680;
    const cryoHoldInvalidated =
      !hasCryoInversion || (!cryoAbovePenaltyHold && !cryoWouldBreachHold);
    const priorHoldReason = controller.lastThrottleHoldReason;
    const priorThrottleHoldSuppressed =
      (priorHoldReason === 'vent' &&
        (!controller.ventBarrierCycleActive || ventBarrierHoldInvalidated)) ||
      (priorHoldReason === 'slag' &&
        (!controller.slagBleedCoolCycleActive || slagBleedHoldInvalidated)) ||
      (priorHoldReason === 'bulwark' &&
        (!controller.bulwarkSlamCycleActive || bulwarkHoldInvalidated)) ||
      (priorHoldReason === 'cold_bore' && coldBoreHoldInvalidated) ||
      (priorHoldReason === 'cryo' && cryoHoldInvalidated);
    const hitstopOverheatOrFlareHold =
      holdFireAtT0 ||
      (!barrelLockedInReload &&
        currentTier > 0 &&
        heatRatio + nextShotCurrentCliffGuard + flareMargin >= overheatLimit - 0.025) ||
      (canHeatFlareVentDeflect && heatFlareRemTicks <= ventCeaseFireWindow);
    const hitstopVentHold =
      controller.ventBarrierCycleActive &&
      !ventBarrierCycleExitedThisTick &&
      !ventBarrierAbortedThisTick;
    const hitstopSlagHold =
      !barrelLockedInReload && controller.slagBleedCoolCycleActive && !slagFrontlineAbort;
    const hitstopBulwarkHold =
      !barrelLockedInReload &&
      controller.bulwarkSlamCycleActive &&
      !bulwarkSlamExitedThisTick;
    const hitstopColdBoreHold = hasColdBoreActive && shouldHoldForColdBore;
    const hitstopCryoHold =
      hasCryoInversion &&
      !hasBossInterruptTelegraph &&
      (cryoAbovePenaltyHold || cryoWouldBreachHold);
    const holdFireDuringHitstop =
      !turret.overheated &&
      (hitstopOverheatOrFlareHold ||
        hitstopVentHold ||
        hitstopSlagHold ||
        hitstopBulwarkHold ||
        hitstopColdBoreHold ||
        hitstopCryoHold ||
        (controller.lastThrottleHoldFire &&
          !hasBossInterruptTelegraph &&
          maxAsherSimY < WALL_BREACH_BYPASS_Y &&
          !priorThrottleHoldSuppressed));

    // Hitstop guard: never emit Q/E while frozen (prevents duplicate stacked shifts),
    // while synchronizing dwell state on hitstop RMB engagement/release transitions.
    if (Number.isFinite(snapshot.hitstopMs) && snapshot.hitstopMs > 0) {
      if (policy === 'tactical' && turret.overheated) {
        controller.ventBarrierCycleActive = false;
        controller.ventBarrierArmed = false;
        controller.bulwarkSlamCycleActive = false;
        controller.bulwarkSlamHoldStartTick = -1000;
        controller.bulwarkReactiveAbsorbedAccum = 0;
        controller.prevBulwarkHadSemicircleTarget = false;
        controller.bulwarkCeaseFireTicks = 0;
        controller.emberHoldFireTicks = 0;
        controller.bulwarkPreReloadEmberTicks = 0;
        controller.bulwarkCycleEmberYieldTicks = -1;
        controller.prevCloseDefenseAsherIds = [];
        controller.prevCloseDefenseAsherYs = [];
        controller.prevCloseDefenseAsherSpeeds = [];
        controller.prevCloseDefenseAsherIsBoss = [];
      } else if (policy === 'tactical' && ventBarrierCycleExitedThisTick) {
        controller.ventBarrierCycleActive = false;
        if (ventBarrierCompletedThisTick) {
          controller.ventBarrierArmed = false;
          controller.lastVentBarrierTick = tick;
          if (currentTide !== null) {
            controller.ventBarrierGrantedTide = currentTide;
          }
        } else if (heatRatio <= 0.48 + 1e-9) {
          controller.ventBarrierArmed = false;
        }
      } else if (policy === 'tactical' && ventBarrierAbortedThisTick) {
        // [R65-4] Synchronize hitstop #16 abort cleanup with active path so unfreeze never resumes a stale vent cycle.
        controller.ventBarrierCycleActive = false;
        controller.lastVentBarrierTick = Math.max(controller.lastVentBarrierTick, tick - 360);
      }
      if (
        policy === 'tactical' &&
        controller.slagBleedCoolCycleActive &&
        slagFrontlineAbort &&
        !hitstopOverheatOrFlareHold
      ) {
        controller.slagBleedCoolCycleActive = false;
        controller.slagBleedCoolStartTick = -1000;
      }
      if (policy === 'tactical' && bulwarkSlamExitedThisTick) {
        controller.bulwarkSlamCycleActive = false;
        controller.bulwarkSlamHoldStartTick = -1000;
        if (bulwarkTimedOut && !bulwarkSlamCompletedThisTick) {
          controller.bulwarkSlamCooldownUntilTick = Math.max(
            controller.bulwarkSlamCooldownUntilTick,
            tick + BULWARK_TIMEOUT_BACKOFF_TICKS,
          );
        }
      }
      const hitstopHoldFire = policy === 'tactical' && holdFireDuringHitstop;
      const shouldInitHitstopDwell = hitstopHoldFire && !controller.lastThrottleHoldFire;
      const shouldClearHitstopDwell = !hitstopHoldFire && controller.lastThrottleHoldFire;
      const preserveDwellState = !(shouldInitHitstopDwell || shouldClearHitstopDwell);
      let hitstopHoldReason: BotThrottleHoldReason = 'none';
      if (hitstopHoldFire) {
        if (hitstopOverheatOrFlareHold) {
          hitstopHoldReason = 'other';
        } else if (hitstopVentHold) {
          hitstopHoldReason = 'vent';
        } else if (hitstopSlagHold) {
          hitstopHoldReason = 'slag';
        } else if (hitstopBulwarkHold) {
          hitstopHoldReason = 'bulwark';
        } else if (hitstopColdBoreHold) {
          hitstopHoldReason = 'cold_bore';
        } else if (hitstopCryoHold) {
          hitstopHoldReason = 'cryo';
        } else if (priorHoldReason !== 'none') {
          hitstopHoldReason = priorHoldReason;
        } else {
          hitstopHoldReason = 'other';
        }
      }
      return finish(
        'none',
        hitstopHoldFire,
        preserveDwellState,
        shouldClearHitstopDwell,
        hitstopHoldReason,
      );
    }

    if (turret.overheated) {
      controller.pendingTargetTier = null;
      controller.ventBarrierCycleActive = false;
      controller.ventBarrierArmed = false;
      controller.quenchRecoveryEndTick = -1000;
      controller.aegisForgedShots = 0;
      controller.aegisBarrierBudget = 0;
      controller.aegisEmpoweredEndTick = -1000;
      controller.aegisEmpoweredShotsLeft = 0;
      controller.aegisNoGainT0Ticks = 0;
      controller.aegisForgeCycleT0Ticks = 0;
      controller.aegisT0BarrierDamageSeen = false;
      controller.aegisRecentShiftTicks = [];
      controller.lastShiftAction = 'none';
      controller.lastThrottleHoldFire = false;
      controller.lastThrottleHoldReason = 'none';
      controller.holdFireStartTick = -1000;
      controller.holdFireStartHeatRatio = -1;
      controller.holdFireStartMaxAsherSimY = -1;
      controller.holdFireStartMaxNonBossSimY = -1;
      controller.heatFlareStartTick = -1000;
      controller.prevNearScorchWakeIds = [];
      controller.prevNearScorchWakeYs = [];
      controller.prevCloseDefenseAsherIds = [];
      controller.prevCloseDefenseAsherYs = [];
      controller.prevCloseDefenseAsherSpeeds = [];
      controller.prevCloseDefenseAsherIsBoss = [];
      controller.slagBleedCoolCycleActive = false;
      controller.slagBleedCoolStartTick = -1000;
      controller.bulwarkSlamCycleActive = false;
      controller.bulwarkSlamHoldStartTick = -1000;
      controller.bulwarkReactiveAbsorbedAccum = 0;
      controller.prevBulwarkHadSemicircleTarget = false;
      controller.bulwarkCeaseFireTicks = 0;
      controller.emberHoldFireTicks = 0;
      controller.bulwarkPreReloadEmberTicks = 0;
      controller.bulwarkCycleEmberYieldTicks = -1;
      return finish('none', false, true, false, 'none');
    }

    // Check if an unacknowledged throttle shift is still in flight
    let canEmitShift = true;
    const ticksSinceLast = tick - controller.lastThrottleTick;
    if (ticksSinceLast <= 0) {
      canEmitShift = false;
    } else if (controller.pendingTargetTier !== null) {
      if (ticksSinceLast < 12) {
        canEmitShift = false;
      } else {
        // Ack timed out after 12 ticks; allow retry
        controller.pendingTargetTier = null;
      }
    }

    // Dumb tier: aim nearest, NEVER shift throttle, never hold fire, pick first card
    if (policy === 'dumb') {
      return finish('none', false);
    }

    // Tactical policy: Redline [0.70, 0.90] cruise + single-shot overshoot guard (C1-1 fixed)
    const nextShot2 = computeNextShotHeatRatio(
      turretId,
      2,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
      activeGearshiftMult,
      true,
      effectiveVentBarrierForAdrenaline,
    );
    const nextShot3 = computeNextShotHeatRatio(
      turretId,
      3,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
      activeGearshiftMult,
      true,
      effectiveVentBarrierForAdrenaline,
    );
    const safeCeilingTier1 = computeSafeCeiling(
      turretId,
      1,
      turret.maxHeat,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      hasHeatFlareTelegraph,
      ashencrownForm,
      flareMargin,
      heatRatio,
      activeGearshiftMult,
      effectiveVentBarrierForAdrenaline,
      kilnWindCycleActiveOrImminent,
    );

    const shouldHoldFireOnDownshift = (): boolean => {
      if (currentTier <= 0) {
        return imminentOverheatAtT0;
      }
      if (barrelLockedInReload) {
        return false;
      }
      const nextShotAfterDownCliffGuard = computeCliffGuardedNextShot(
        currentTier - 1,
        heatRatio,
      );
      // [R35-1 / R47-B3 / R58-4] Hold fire when EITHER the post-downshift shot OR a 1-tick-delayed current-tier shot
      // (both guarded against #22's 0.88x->1.00x sub-0.70 cliff) plus imminent external heat (effectiveImminentFloor)
      // would cross overheatLimit — do NOT pause fire for non-imminent approaching #8/#10 units that cannot hit on this tick.
      return (
        heatRatio + nextShotAfterDownCliffGuard + effectiveImminentFloor >= overheatLimit - 0.025 ||
        heatRatio + nextShotCurrentCliffGuard + effectiveImminentFloor >= overheatLimit - 0.015
      );
    };

    const imminentExternalHeat =
      (hasHeatFlareTelegraph && !guaranteedEarlyFlareVent
        ? (hasHeavyHeatFlareTelegraph ? 16 : 8) / maxHeatSafe
        : 0) +
      (hasBreachfangP3LungeHeat ? 5 / maxHeatSafe : 0) +
      imminentAsherThreat;

    // [R47-B4 / R48-A2 / R52-7 / R51-A R2 BLK-4] Human-plausible throttle dwell (hoisted above #16 purge vent
    // so every throttle shift path enforces the >=4t opposite-direction motor floor): >= 12 ticks (200ms) for
    // opposite-direction shifts, >= 6 ticks (100ms) for hot same-direction shifts (>=0.55 heat), and >= 4 ticks (67ms)
    // cold same-direction floor; bypassed ONLY for genuine imminent thermal death (emergencyOverride) or Boss interrupt.
    const OPPOSITE_SHIFT_DWELL_TICKS = 12;
    const SAME_SHIFT_MIN_GAP_TICKS = 6;
    const COLD_SAME_SHIFT_MIN_GAP_TICKS = 4;
    const isBlockedByShiftDwell = (
      dir: 'up' | 'down',
      emergencyOverride = false,
    ): boolean => {
      if (controller.lastShiftAction === 'none') {
        return false;
      }
      const elapsed = tick - controller.lastThrottleTick;
      if (elapsed < 0) {
        return false;
      }
      const isSameDir = controller.lastShiftAction === dir;
      if (emergencyOverride || hasBossInterruptTelegraph) {
        // [R48-A2 / R52-7 / R54-3] Even under emergency override or Boss interrupt, enforce a hard 4-tick (67ms)
        // physical motor floor unconditionally on ALL 4 shift transitions (up->down, down->up, down->down, up->up)
        // unless #23 quench instant vent is required to survive external heat;
        // callers engage RMB holdFire immediately whenever blocked so 0-overheat safety is preserved.
        const needInstantQuenchVent =
          dir === 'down' &&
          hasQuenchDischarge &&
          currentTier === 1 &&
          heatRatio >= 0.6 &&
          !isQuenchCoolingBlockedAt(heatRatio) &&
          tick >= controller.quenchCooldownUntilTick &&
          heatRatio + imminentExternalHeat >= overheatLimit - 0.025;
        if (!needInstantQuenchVent && elapsed < COLD_SAME_SHIFT_MIN_GAP_TICKS) {
          return true;
        }
        return false;
      }
      const hotSameShiftThreshold = hasCryoInversion ? CRYO_LOW_REDLINE_MIN_RATIO : 0.55;
      const requiredGap = isSameDir
        ? heatRatio >= hotSameShiftThreshold
          ? SAME_SHIFT_MIN_GAP_TICKS
          : COLD_SAME_SHIFT_MIN_GAP_TICKS
        : OPPOSITE_SHIFT_DWELL_TICKS;
      return elapsed < requiredGap;
    };

    // [R25-1.3 / R26-1.1 / R29-D1-1 / R31-2 / R51-A R2 BLK-4] Active manual_vent_barrier (survival-emergency-purge-shield):
    // ONLY vent when genuinely armed by barrel shots (heat>=55%), cooling to <=47% (+20 barrier, max 1/tide).
    if (hasCard(appliedCardIds, 'survival-emergency-purge-shield')) {
      const grantAlreadyUsedThisTide =
        currentTide !== null && controller.ventBarrierGrantedTide === currentTide;

      const hpRatioNow =
        typeof snapshot.hp === 'number' &&
        typeof snapshot.maxHp === 'number' &&
        Number.isFinite(snapshot.hp) &&
        Number.isFinite(snapshot.maxHp) &&
        snapshot.maxHp > 0
          ? clamp(snapshot.hp / snapshot.maxHp, 0, 1)
          : 1;
      const hurtVentWindow =
        hpRatioNow < 0.8 && maxAsherSimY < 560 && tick - controller.lastVentBarrierTick >= 540;
      const quietVentWindow = maxAsherSimY < 380 && tick - controller.lastVentBarrierTick >= 600;
      if (
        controller.ventBarrierArmed &&
        !grantAlreadyUsedThisTide &&
        !ventBarrierAlreadyFull &&
        !controller.ventBarrierCycleActive &&
        (hurtVentWindow || quietVentWindow) &&
        heatRatio >= 0.56 &&
        heatRatio < 0.84 &&
        !hasHeatFlareTelegraph &&
        !hasBossInterruptTelegraph &&
        asherHeatMargin === 0
      ) {
        controller.ventBarrierCycleActive = true;
      }
      if (controller.ventBarrierCycleActive) {
        if (ventBarrierCompletedThisTick) {
          controller.ventBarrierCycleActive = false;
          controller.ventBarrierArmed = false;
          controller.lastVentBarrierTick = tick;
          if (currentTide !== null) {
            controller.ventBarrierGrantedTide = currentTide;
          }
        } else if (ventBarrierFullExitNoGrant) {
          controller.ventBarrierCycleActive = false;
          if (heatRatio <= 0.48 + 1e-9) {
            controller.ventBarrierArmed = false;
          }
        } else if (ventBarrierAbortedThisTick) {
          controller.ventBarrierCycleActive = false;
          controller.lastVentBarrierTick = Math.max(controller.lastVentBarrierTick, tick - 360);
        } else {
          if (currentTier > 1 && canEmitShift && !isBlockedByShiftDwell('down')) {
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = currentTier - 1;
            return finish('down', true, false, false, 'vent');
          }
          return finish('none', true, false, false, 'vent');
        }
      }
    } else {
      controller.ventBarrierCycleActive = false;
    }

    // [R25-1.2 / R34-1E] Mirror src/sim/cardsExpansion.ts:1958-2012 computeExpansionUpshiftHeatMult:
    // upshift surcharge uses live heatRatio (#22 0.88x) and #21 surge (0.65x), excluding #21 stale 1.3x & #43 1.12x.
    const effHeatPerShot = computeEffectiveHeatPerShot(
      turretId,
      appliedCardIds,
      snapshot.hp,
      snapshot.maxHp,
      ashencrownForm,
      heatRatio,
      activeGearshiftMult < 1.0 ? activeGearshiftMult : 1.0,
      false,
      effectiveVentBarrierForAdrenaline,
    );
    const remFrac =
      controller.lastShotTier >= 0 && tick >= controller.lastShotTick
        ? clamp(1 - (tick - controller.lastShotTick) / lastReloadTicks, 0, 1)
        : 0;

    // [R49-4 / R51-3 / R52-5] Boss R73-D1 + R76-D1 (09abe29) heat_flare disciplined cease-fire vent-deflect:
    // hold fire cleanly for the final ventCeaseFireWindow (10t >= 7t HEAT_FLARE_CEASE_FIRE_TICKS + 3t lag/recoil margin)
    // regardless of turret reload duration (cinderlob/mawbore+#08 no longer waste 54/54 telegraph ticks).
    if (canHeatFlareVentDeflect && heatFlareRemTicks <= ventCeaseFireWindow) {
      if (bulwarkSlamAbortedThisTick) {
        controller.bulwarkSlamCycleActive = false;
        controller.bulwarkSlamHoldStartTick = -1000;
      }
      return finish('none', true, false, false, 'other');
    }
    const estimateUpshiftSurcharge = (targetTier: number): number => {
      if (remFrac <= 0 || controller.lastShotTier < 0) {
        return 0;
      }
      const paidTier =
        controller.cooldownHighTier >= 0 ? controller.cooldownHighTier : controller.lastShotTier;
      const paidMult = TIER_HEAT_MULT[paidTier] ?? 1.0;
      const nextMult = TIER_HEAT_MULT[targetTier] ?? 1.0;
      if (nextMult <= paidMult) {
        return 0;
      }
      return ((nextMult - paidMult) * effHeatPerShot * remFrac) / maxHeatSafe;
    };
    const computeTargetCliffLookaheadTicks = (targetTier: number): number => {
      const targetRemCdTicks =
        estRemCdTicks > 0 && targetTier > fastestTierForCd
          ? Math.ceil(
              estRemCdTicks *
                (effectiveTierRateMult(fastestTierForCd) / effectiveTierRateMult(targetTier)),
            )
          : estRemCdTicks;
      return Math.max(effectiveTpf + 1, targetRemCdTicks + 1);
    };
    const canSafelyUpshiftTo = (targetTier: number, multOverride = activeGearshiftMult): boolean => {
      const surcharge = estimateUpshiftSurcharge(targetTier);
      const postSurchargeHeat = heatRatio + surcharge;
      const targetCliffLookaheadTicks = computeTargetCliffLookaheadTicks(targetTier);
      const postSurchargeNearSubCliff =
        hasRedlineGov &&
        postSurchargeHeat >= 0.7 &&
        postSurchargeHeat - (effCoolPerSec * targetCliffLookaheadTicks) / (60 * maxHeatSafe) < 0.7;
      const rawNextCeiling = computeSafeCeiling(
        turretId,
        targetTier,
        turret.maxHeat,
        appliedCardIds,
        snapshot.hp,
        snapshot.maxHp,
        hasHeatFlareTelegraph,
        ashencrownForm,
        flareMargin,
        postSurchargeHeat,
        multOverride,
        effectiveVentBarrierForAdrenaline,
        kilnWindCycleActiveOrImminent,
      );
      const nextCeiling = postSurchargeNearSubCliff
        ? Math.min(
            rawNextCeiling,
            computeSafeCeiling(
              turretId,
              targetTier,
              turret.maxHeat,
              appliedCardIds,
              snapshot.hp,
              snapshot.maxHp,
              hasHeatFlareTelegraph,
              ashencrownForm,
              flareMargin,
              0.69,
              multOverride,
              effectiveVentBarrierForAdrenaline,
              kilnWindCycleActiveOrImminent,
            ) +
              (postSurchargeHeat - 0.7),
          )
        : rawNextCeiling;
      const nextShotForTarget = computeCliffGuardedNextShot(
        targetTier,
        postSurchargeHeat,
        multOverride,
        targetCliffLookaheadTicks,
      );
      const ceilingEps = hasRedlineGov ? 0.004 : 0.015;
      const upshiftOhBuf =
        hasRedlineGov && postSurchargeHeat >= 0.7 ? 0.01 : hasRedlineGov ? 0.018 : 0.04;
      return (
        postSurchargeHeat < nextCeiling - ceilingEps &&
        postSurchargeHeat + nextShotForTarget + flareMargin < overheatLimit - upshiftOhBuf
      );
    };

    // [R45-1 / R46-C] Align #21 origin-strip guard with 346aeae R63-D3 (0 shots fired in any direction,
    // OR downshift-initiated surge returning to origin with <=1 shot within <18 ticks / 0.30s).
    const stripGuardOhBuf = hasRedlineGov ? 0.01 : 0.04;
    const wouldStripGearshiftOrigin = (targetTier: number): boolean =>
      hasGearshiftSurge &&
      tick < controller.gearshiftCooldownUntilTick &&
      controller.gearshiftSurgeOriginTier >= 0 &&
      targetTier === controller.gearshiftSurgeOriginTier &&
      (controller.gearshiftSurgeShotsUsed === 0 ||
        (controller.gearshiftSurgeShotsUsed <= 1 &&
          controller.gearshiftSurgeStartedDownshift &&
          tick - controller.gearshiftSurgeStartTick < 18));

    // [R36-1 / R36-2 / R37-2 / R45-1] Under 1-tick key latency, releasing RMB on the same tick KeyE is queued can
    // fire an unsurged currentTier shot on tick T followed by a full-cooldown surcharge on tick T+1,
    // causing either an overheat (#21 + adrenaline/#37) or an immediate T2->T1 ceiling/cruise bounce
    // (#49 + #22, or light turrets #21 crossing the 0.80/0.82 T2 cruise downshift cap / stripGuardOhBuf).
    const shouldHoldFireOnUpshift = (
      targetTier: number,
      multOverride = activeGearshiftMult,
      allowAegisCruiseOverride = false,
      cryoHoldCapOverride?: number,
    ): boolean => {
      const curMult = TIER_HEAT_MULT[currentTier] ?? 1.0;
      const nextMult = TIER_HEAT_MULT[targetTier] ?? 1.0;
      const preShiftSurcharge =
        nextMult > curMult ? ((nextMult - curMult) * effHeatPerShot) / maxHeatSafe : 0;
      const worstPostHeat = heatRatio + nextShotCurrentCliffGuard + preShiftSurcharge;
      const upshiftHoldMargin = hasRedlineGov ? 0.012 : 0.025;
      if (worstPostHeat + flareMargin >= overheatLimit - upshiftHoldMargin) {
        return true;
      }
      if (targetTier >= 1) {
        const targetCliffLookaheadTicks = computeTargetCliffLookaheadTicks(targetTier);
        const worstPostNearSubCliff =
          hasRedlineGov &&
          worstPostHeat >= 0.7 &&
          worstPostHeat - (effCoolPerSec * targetCliffLookaheadTicks) / (60 * maxHeatSafe) < 0.7;
        const rawTargetCeiling = computeSafeCeiling(
          turretId,
          targetTier,
          turret.maxHeat,
          appliedCardIds,
          snapshot.hp,
          snapshot.maxHp,
          hasHeatFlareTelegraph,
          ashencrownForm,
          flareMargin,
          worstPostHeat,
          multOverride,
          effectiveVentBarrierForAdrenaline,
          kilnWindCycleActiveOrImminent,
        );
        const targetCeiling = worstPostNearSubCliff
          ? Math.min(
              rawTargetCeiling,
              computeSafeCeiling(
                turretId,
                targetTier,
                turret.maxHeat,
                appliedCardIds,
                snapshot.hp,
                snapshot.maxHp,
                hasHeatFlareTelegraph,
                ashencrownForm,
                flareMargin,
                0.69,
                multOverride,
                effectiveVentBarrierForAdrenaline,
                kilnWindCycleActiveOrImminent,
              ) +
                (worstPostHeat - 0.7),
            )
          : rawTargetCeiling;
        let tierHoldCap =
          targetTier === 1 || allowAegisCruiseOverride
            ? targetCeiling - 0.005
            : Math.min(hasRedlineGov ? 0.8 : 0.82, targetCeiling - 0.04) - 0.005;
        if (hasCryoInversion && !hasCryoImminentBossKill) {
          tierHoldCap = Math.min(tierHoldCap, CRYO_LOW_REDLINE_MAX_RATIO - 0.01);
          if (
            targetTier === 1 &&
            typeof cryoHoldCapOverride === 'number' &&
            Number.isFinite(cryoHoldCapOverride)
          ) {
            tierHoldCap = Math.min(tierHoldCap, cryoHoldCapOverride);
          }
        }
        if (worstPostHeat >= tierHoldCap) {
          return true;
        }
        const nextShotForTarget = computeCliffGuardedNextShot(
          targetTier,
          worstPostHeat,
          multOverride,
          targetCliffLookaheadTicks,
        );
        if (worstPostHeat + nextShotForTarget + flareMargin >= overheatLimit - upshiftHoldMargin) {
          return true;
        }
        if (allowAegisCruiseOverride && targetTier >= 2) {
          if (worstPostHeat + nextShotForTarget + flareMargin >= overheatLimit - stripGuardOhBuf) {
            return true;
          }
        }
      }
      return false;
    };

    // [C1-1 / R28-D1.2 / R29-D1-2 / R31-2 / R33-6 / R48-A2 / R51-1 / R52-2] While a heavy cannon (reloadTicks >= 16)
    // is mid-reload after a verified shot, cool passively in that tier instead of panic-dropping on tick +1..+4.
    // Disabled under #25 slag-bleed (0.85x reload cooling + deliberate vent-band cycle) and #53 bulkhead 1.25x FR burst;
    // tightened under Ashencrown P1 or #53 post-trigger 0.65x cool penalty.
    const reducedCoolMidReload =
      ashencrownForm === 1 ||
      bulkheadCoolPenaltyActive ||
      hasThermalShieldCapacitor ||
      kilnWindCycleActiveOrImminent;
    const midReloadFrac = reducedCoolMidReload ? 0.65 : 0.82;
    const midReloadMarginTicks =
      (reducedCoolMidReload ? 9 : 6) + 3 * Math.max(0, effectiveTpf - 1);
    const midReloadBaseTicks =
      controller.cooldownHighTier > Math.max(controller.lastShotTier, currentTier)
        ? minTotalCdTicks
        : controller.lastShotTier === currentTier
          ? reloadTicks
          : controller.lastShotTier > currentTier
            ? lastReloadTicks
            : 0;
    const safeMidReloadWindow = Math.min(
      Math.floor(midReloadBaseTicks * midReloadFrac),
      midReloadBaseTicks - midReloadMarginTicks,
    );
    const inSafeMidReload =
      !hasSlagBleedCooler &&
      !bulkheadBoostActive &&
      !shotFiredUnderBulkheadBoost &&
      !(kilnWindCycleActiveOrImminent && effCoolPerSec <= KILN_DRAFT_FORCED_HEAT_PER_SEC + 2) &&
      (currentTier === 1 || (currentTier === 2 && flareMargin === 0)) &&
      controller.lastShotTier >= currentTier &&
      midReloadBaseTicks >= 16 &&
      safeMidReloadWindow > 0 &&
      ticksSinceShot >= 0 &&
      ticksSinceShot < safeMidReloadWindow &&
      (!hasHeatFlareTelegraph || guaranteedEarlyFlareVent) &&
      !prevHadHeatFlare &&
      !prevHadBreachfangP3Lunge &&
      // [#807 / R89-2 Q807] Only live imminent heat spikes (active lunge_surge or imminent heat ashers;
      // non-ventable heat_flare is already gated above) block mid-reload cooling — non-telegraph preFlareReserve
      // (>=54t away) must not permanently kill inSafeMidReload on ridgebreaker/tidereel+#26 (18.45/18.18 vs 18.46/s).
      // Under #26, exit mid-reload once >=45% hot penalty so the next T0 shot lands back inside [10%, 35%] Cryo Redline.
      breachfangLungeHeatMargin === 0 &&
      imminentAsherMargin === 0 &&
      !(hasCryoInversion && heatRatio >= CRYO_HOT_PENALTY_START_RATIO) &&
      heatRatio + flareMargin < overheatLimit - 0.02;

    // [R79-3] #50 survival-kinetic-bulwark-slam proactive 0.35s (21t) active-vent slam:
    // when shield >= BULWARK_ACTIVE_VENT_MIN_BARRIER (10), off 2.8s cooldown, valuable frontline enemies
    // sit inside the 225 road-unit (168.75px) slam semicircle, and no enemy can breach during the windup,
    // hold fire cleanly post-reload to trigger the 45%-shred knockback slam; abort immediately on barrier drop,
    // clear semicircle, Boss interrupt, imminent breach, or timeout.
    if (hasKineticBulwarkSlam) {
      if (bulwarkSlamCompletedThisTick) {
        controller.bulwarkSlamCycleActive = false;
        controller.bulwarkSlamHoldStartTick = -1000;
      } else if (bulwarkSlamAbortedThisTick) {
        controller.bulwarkSlamCycleActive = false;
        controller.bulwarkSlamHoldStartTick = -1000;
        if (bulwarkTimedOut) {
          controller.bulwarkSlamCooldownUntilTick = Math.max(
            controller.bulwarkSlamCooldownUntilTick,
            tick + BULWARK_TIMEOUT_BACKOFF_TICKS,
          );
        }
      } else if (!controller.bulwarkSlamCycleActive) {
        const lagShotPenaltyTicks =
          holdFireInputLagFrames > 0 && !prevHoldFire && estChamberRemTicks <= effectiveTpf
            ? expectedChamberCdTicks
            : 0;
        let startEmberYieldTicks = 0;
        if (hasEmberDetonator) {
          if (lagShotPenaltyTicks > 0) {
            // [R103-1 R2] Imminent 1-frame-lag shot fires at lagShotTick = tick + effectiveTpf,
            // resetting em.emberHoldFireTicks = 0 and launching a fresh projectile (up to 132t on
            // tidereel) with a fresh expectedChamberCdTicks reload ending at lagReloadAnchor.
            const lagShotTick = tick + effectiveTpf;
            const lagReloadAnchor = lagShotTick + expectedChamberCdTicks;
            const lagWillBarrelLock =
              (controller.lastShotsFired >= 0 || imminentAsherThreat <= 1e-9) &&
              !bulkheadBoostActive &&
              !hasCryoInversion &&
              !hasCard(appliedCardIds, 'survival-redline-adrenaline') &&
              !hasCard(appliedCardIds, 'chassis-quench-discharge') &&
              expectedChamberCdTicks >= minBarrelLockMargin;
            startEmberYieldTicks = computePreReloadEmberYield(
              0,
              expectedChamberCdTicks,
              lagReloadAnchor,
              !lagWillBarrelLock,
              lagShotTick,
            );
          } else if (hasPossibleLivingEmbers) {
            const startAnchorTick = tick + estChamberRemTicks;
            if (prevHoldFire && !detectedBarrelShot) {
              startEmberYieldTicks = computePreReloadEmberYield(
                controller.emberHoldFireTicks,
                estChamberRemTicks,
                startAnchorTick,
                !barrelLockedInReload,
              );
            } else {
              startEmberYieldTicks = computePreReloadEmberYield(
                0,
                !barrelLockedInReload
                  ? Math.max(0, estChamberRemTicks - bulwarkHoldLagTicks)
                  : estChamberRemTicks,
                startAnchorTick,
                !barrelLockedInReload,
              );
            }
          }
        }
        const startRemSlamTicks =
          estChamberRemTicks +
          lagShotPenaltyTicks +
          BULWARK_ACTIVE_VENT_DELAY_TICKS +
          startEmberYieldTicks +
          effectiveTpf +
          2;
        const safeToStartBulwarkSlam =
          bulwarkMinTicksToWallOutside >= startRemSlamTicks + 3 &&
          bulwarkMinTicksToWallInside >= startRemSlamTicks + 1;
        if (
          !hasGlobalZeroKnockback &&
          bulwarkHasBarrier &&
          bulwarkOffCooldown &&
          !bulwarkYieldingToManualVentNow &&
          bulwarkHasTargetValue &&
          !hasBossInterruptTelegraph &&
          !hasHeatFlareTelegraph &&
          safeToStartBulwarkSlam
        ) {
          controller.bulwarkSlamCycleActive = true;
          controller.bulwarkSlamHoldStartTick =
            chamberReadyForCeaseFire &&
            !barrelLockedInReload &&
            prevHoldFire &&
            bulwarkChargeBarrierReady
              ? tick
              : -1000;
        }
      }
      if (controller.bulwarkSlamCycleActive) {
        if (controller.bulwarkSlamHoldStartTick >= 0 && !bulwarkChargedCeaseFireThisTick) {
          controller.bulwarkSlamHoldStartTick = -1000;
        }
        if (
          controller.bulwarkSlamHoldStartTick < 0 &&
          chamberReadyForCeaseFire &&
          !barrelLockedInReload &&
          prevHoldFire &&
          bulwarkChargeBarrierReady &&
          !bulwarkWasYieldingToManualVent
        ) {
          controller.bulwarkSlamHoldStartTick = tick;
        }
        return finish(
          'none',
          !barrelLockedInReload,
          false,
          false,
          !barrelLockedInReload ? 'bulwark' : 'none',
        );
      }
    } else {
      controller.bulwarkSlamCycleActive = false;
      controller.bulwarkSlamHoldStartTick = -1000;
      controller.bulwarkReactiveAbsorbedAccum = 0;
      controller.prevBulwarkHadSemicircleTarget = false;
      controller.bulwarkCeaseFireTicks = 0;
      controller.bulwarkPreReloadEmberTicks = 0;
      controller.bulwarkCycleEmberYieldTicks = -1;
      controller.prevCloseDefenseAsherIds = [];
      controller.prevCloseDefenseAsherYs = [];
      controller.prevCloseDefenseAsherSpeeds = [];
      controller.prevCloseDefenseAsherIsBoss = [];
      controller.bulwarkRebuiltInTide = 0;
    }

    // [R28-D1.1 / R31-2 / R35-6 / R36-5 / R37-4 / R39-3 / R46-5 / R51-2 / R52-11 / Commit 5M / #304 / R69-3 / #826 Commit 7L / R116-2]
    // Cold-bore-chamber (<=28% heat = 1.49x dmg + 35% shred + 1 center-pellet cold pierce, >48% heat = 0.73x, 0.88x passiveCool).
    // Keep active during Ashencrown P3 Law 3 (#304 Core Slice J: cold shots <=coldThreshold qualify
    // for Law 3 +50% -> 1.49 * 1.50 = 2.235x + 35% shred, strictly beating Redline 1.58775x and (28%, 48%] 1.00x).
    // [R116-2 / #800 Core Slice BC R2] Never let the #07 early return short-circuit #49 Tier-0 barrier forging or
    // spend unempowered T2 heat with 0 barrier: drop/stay in Tier 0 to forge barrier while forge budget remains,
    // and only upshift T1->T2 when #49 barrier/empower is ready.
    if (hasColdBoreActive) {
      const coldTarget = coldBoreTarget;
      const reloadTicksT0ForAegis = Math.max(
        1,
        Math.floor(60 / (effFireRate * effectiveTierRateMult(0))),
      );
      const aegisForgeStallTicks = Math.max(90, reloadTicksT0ForAegis * 3 + 24);
      const aegisCurrentBarrier =
        liveVentBarrierHp !== null ? liveVentBarrierHp : Math.max(0, controller.aegisBarrierBudget);
      const aegisForgeBudgetLeft = Math.max(0, 36 - controller.aegisForgedInTide);
      const aegisForgeTargetBarrier = Math.min(
        AEGIS_MIN_MAX_BARRIER,
        Math.min(AEGIS_SHIELD_COST * 3, aegisCurrentBarrier + aegisForgeBudgetLeft),
      );
      // [R116-2 R2] Live T0 forge-stall / cap-exhaustion detector: if active T0 firing produces 0 net barrier
      // gain over >= max(90, 3*T0_reload + 24) ticks, either the authoritative 36/tide forge cap was reached
      // despite frame-delta undercounts (e.g., simultaneous +4/-4 or enemy damage) or incoming DPS strips
      // barrier faster than forging -> mark forge exhausted for the tide so T0 never deadlocks. Also back off
      // if enemy damage repeatedly strips barrier during a T0 forge cycle so bot exits T0 to kill spitters.
      if (
        hasAegisDischarge &&
        liveVentBarrierHp !== null &&
        !isNewAegisTide &&
        !isTideTransition &&
        !isBackwardTickReset
      ) {
        const activelyForgingInT0 =
          currentTier === 0 &&
          snapshot.hasEngageable &&
          !prevHoldFire &&
          !snapshot.aimHoldFire &&
          liveVentBarrierHp < AEGIS_MIN_MAX_BARRIER - 1e-9;
        if (activelyForgingInT0) {
          const stepTicks = tickDelta > 0 ? tickDelta : 1;
          if (observedAegisBarrierGainThisTick) {
            controller.aegisNoGainT0Ticks = 0;
          } else {
            controller.aegisNoGainT0Ticks += stepTicks;
          }
          const tookDamageInT0 =
            (prevLiveVentBarrierHp >= 0 && liveVentBarrierHp < prevLiveVentBarrierHp - 1e-6) ||
            (prevLiveTurretHp >= 0 && liveTurretHp !== null && liveTurretHp < prevLiveTurretHp - 1e-6);
          if (tookDamageInT0) {
            controller.aegisT0BarrierDamageSeen = true;
          }
          if (liveVentBarrierHp < aegisForgeTargetBarrier - 1e-9) {
            controller.aegisForgeCycleT0Ticks += stepTicks;
          } else {
            controller.aegisForgeCycleT0Ticks = 0;
            controller.aegisT0BarrierDamageSeen = false;
          }
          if (controller.aegisNoGainT0Ticks >= aegisForgeStallTicks) {
            controller.aegisForgeExhaustedForTide = true;
          } else if (
            controller.aegisT0BarrierDamageSeen &&
            controller.aegisForgeCycleT0Ticks >= aegisForgeStallTicks
          ) {
            controller.aegisForgeBackoffUntilTick = tick + Math.max(180, reloadTicksT0ForAegis * 4);
            controller.aegisForgeCycleT0Ticks = 0;
            controller.aegisT0BarrierDamageSeen = false;
          }
        } else {
          controller.aegisNoGainT0Ticks = 0;
          controller.aegisForgeCycleT0Ticks = 0;
          controller.aegisT0BarrierDamageSeen = false;
        }
      }
      const hasColdBoreAegisEmpoweredWindow =
        hasAegisDischarge &&
        controller.aegisEmpoweredShotsLeft > 0 &&
        tick <= controller.aegisEmpoweredEndTick;
      const hasColdBoreAegisReadyBarrier =
        hasAegisDischarge &&
        (liveVentBarrierHp !== null
          ? liveVentBarrierHp >= AEGIS_SHIELD_COST - 1e-9
          : controller.aegisForgedShots >= 2 &&
            controller.aegisBarrierBudget >= AEGIS_SHIELD_COST - 1e-9);
      const aegisForgeActiveAllowed =
        hasAegisDischarge &&
        snapshot.hasEngageable &&
        !hasColdBoreAegisEmpoweredWindow &&
        !coldBoreCrisisBypass &&
        !controller.aegisForgeExhaustedForTide &&
        tick >= controller.aegisForgeBackoffUntilTick &&
        aegisForgeBudgetLeft > 1e-9 &&
        aegisCurrentBarrier + aegisForgeBudgetLeft >= AEGIS_SHIELD_COST - 1e-9 &&
        aegisCurrentBarrier < AEGIS_MIN_MAX_BARRIER - 1e-9;
      // [R116-2 R2] Forge/spend hysteresis: enter T0 forge ONLY when barrier < AEGIS_SHIELD_COST (<4, cannot
      // empower T2), and stay in T0 until barrier >= aegisForgeTargetBarrier (12, or cap-clamped remaining cap,
      // or >= 4 under urgent frontline pressure maxAsherSimY >= 640 / urgent close special).
      const coldBoreAegisNeedsEnterForge =
        aegisForgeActiveAllowed && aegisCurrentBarrier < AEGIS_SHIELD_COST - 1e-9;
      const coldBoreAegisStayInT0Forge =
        aegisForgeActiveAllowed &&
        currentTier === 0 &&
        (aegisCurrentBarrier < AEGIS_SHIELD_COST - 1e-9 ||
          (aegisCurrentBarrier < aegisForgeTargetBarrier - 1e-9 &&
            maxAsherSimY < 640 &&
            !hasUrgentCloseSpecial));
      // [R116-2 R2] Non-emergency 1-second shift-rate budget (<= 3 shifts per 60t sliding window, padded by
      // effectiveTpf + 2 for lag=1/tpf=1..3 alignment) so T0->T1->T2->T1->T0 or rapid T1<->T0 thermal bounces
      // under #07+#49 never emit 4-5 shifts/sec; emergency overheat downshifts and crisis bypass never wait.
      const recentAegisShifts = Array.isArray(controller.aegisRecentShiftTicks)
        ? controller.aegisRecentShiftTicks
        : [];
      const coldBoreAegisShiftWindowFull =
        hasAegisDischarge &&
        recentAegisShifts.length >= 3 &&
        tick - recentAegisShifts[0]! < 60 + effectiveTpf + 2;
      const coldBoreAegisT2EmpowerReady =
        !hasAegisDischarge ||
        hasColdBoreAegisEmpoweredWindow ||
        (hasColdBoreAegisReadyBarrier && tick >= controller.aegisDischargeCooldownUntilTick);
      const coldBoreAegisUnempoweredT2 =
        hasAegisDischarge &&
        !hasColdBoreAegisEmpoweredWindow &&
        !hasColdBoreAegisReadyBarrier;
      const coldBoreT1DownThreshold = Math.min(
        0.38,
        Math.max(coldBoreColdRatio + 0.005, coldBoreHotRatio - 0.14),
      );
      // [Q826 / #826 Commit 7L] For light rapid-fire #07 turrets (nextShot1 < 0.08, e.g. ashrain)
      // where T0 continuous fire is net-cooling while T1 continuous fire exceeds passive cooling
      // (e.g. 0.88x cool & Ashencrown P3 1.18x heat), proactively step T1->T0 before crossing
      // coldBoreColdRatio and cruise T0/T1 inside the cold window instead of T1 RMB tap-holding
      // (0.45x T0 heat/shot sustains continuous cold-bore fire while cooling with zero post-recovery holdFire).
      const coldBoreT0HeatPerSec =
        effFireRate * effectiveTierRateMult(0) * nextShot0 * maxHeatSafe;
      const coldBoreT1HeatPerSec =
        effFireRate * effectiveTierRateMult(1) * nextShot1 * maxHeatSafe;
      const coldBoreRapidT0Cycle =
        nextShot1 < 0.08 &&
        coldBoreT0HeatPerSec < effCoolPerSec * 0.85 &&
        coldBoreT1HeatPerSec > effCoolPerSec * 1.05;
      const coldBoreRapidLagShots = Math.max(
        1,
        Math.ceil((effectiveTpf + 1) / reloadTicksT1ForColdBore),
      );
      const coldBoreEffectiveT1Down = coldBoreRapidT0Cycle
        ? Math.min(
            coldBoreT1DownThreshold,
            Math.max(0.08, coldBoreColdRatio - nextShot1 * coldBoreRapidLagShots - 0.01),
          )
        : coldBoreT1DownThreshold;
      const coldBoreRapidT0UpTarget = coldBoreRapidT0Cycle
        ? Math.min(
            coldTarget,
            Math.max(0.06, coldBoreEffectiveT1Down - Math.max(0.055, nextShot1 * 1.8)),
          )
        : coldTarget;
      const coldBoreDownImminent =
        heatRatio + nextShotCurrent + flareMargin >= overheatLimit - 0.03;
      const coldBoreHighTierEmergency = coldBoreDownImminent || heatRatio >= safeCeiling;
      const bypassColdBoreHoldDwell =
        coldBoreCrisisBypass && controller.lastThrottleHoldReason === 'cold_bore';
      if (
        currentTier > 1 &&
        (coldBoreHighTierEmergency ||
          (!coldBoreCrisisBypass &&
            !coldBoreAegisShiftWindowFull &&
            (heatRatio >= coldBoreHoldStart || coldBoreAegisUnempoweredT2) &&
            !wouldStripGearshiftOrigin(currentTier - 1))) &&
        canEmitShift &&
        !isBlockedByShiftDwell('down', coldBoreHighTierEmergency)
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = currentTier - 1;
        const downHold = shouldHoldFireOnDownshift();
        return finish(
          'down',
          downHold || shouldHoldForColdBore,
          false,
          bypassColdBoreHoldDwell,
          downHold ? 'other' : shouldHoldForColdBore ? 'cold_bore' : 'none',
        );
      }
      const coldBoreRapidProactiveDown =
        coldBoreRapidT0Cycle &&
        heatRatio >= coldBoreEffectiveT1Down &&
        heatRatio < coldBoreHoldStart;
      const coldBoreT1Emergency = heatRatio >= safeCeiling || coldBoreDownImminent;
      if (
        currentTier === 1 &&
        (coldBoreT1Emergency ||
          (!coldBoreCrisisBypass &&
            !coldBoreAegisShiftWindowFull &&
            !inSafeMidReload &&
            (heatRatio >= coldBoreT1DownThreshold ||
              coldBoreRapidProactiveDown ||
              coldBoreAegisNeedsEnterForge) &&
            !wouldStripGearshiftOrigin(0))) &&
        canEmitShift &&
        !isBlockedByShiftDwell('down', coldBoreT1Emergency)
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 0;
        const downHold = shouldHoldFireOnDownshift();
        return finish(
          'down',
          downHold || shouldHoldForColdBore,
          false,
          bypassColdBoreHoldDwell,
          downHold ? 'other' : shouldHoldForColdBore ? 'cold_bore' : 'none',
        );
      }
      // [R72-3 / R116-2 / R116-2 R2] Allow T0 -> T1 upshift during crisis bypass when safe so #07 cruising
      // in T0 at heat >= 34% does not remain trapped at 0.65x fire rate through lunge_surge or wall breach;
      // hold T0 while #49 is building its forge buffer to aegisForgeTargetBarrier.
      const canColdBoreUpshiftT1 =
        (!coldBoreAegisStayInT0Forge &&
          !coldBoreAegisShiftWindowFull &&
          heatRatio <= coldBoreRapidT0UpTarget &&
          heatRatio + estimateUpshiftSurcharge(1) < coldBoreUpshiftCap) ||
        (coldBoreCrisisBypass && canSafelyUpshiftTo(1));
      if (
        currentTier === 0 &&
        snapshot.hasEngageable &&
        !wouldStripGearshiftOrigin(1) &&
        canColdBoreUpshiftT1 &&
        canEmitShift &&
        !isBlockedByShiftDwell('up')
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 1;
        return finish('up', shouldHoldFireOnUpshift(1), false, bypassColdBoreHoldDwell);
      }
      const coldBoreT2UpshiftCap =
        coldBoreRapidT0Cycle && !coldBoreCrisisBypass
          ? hasAegisDischarge && coldBoreAegisT2EmpowerReady
            ? Math.max(0.08, coldTarget - nextShot2 * 2)
            : Math.max(0.06, coldBoreEffectiveT1Down - nextShot2)
          : coldTarget;
      if (
        currentTier === 1 &&
        snapshot.hasEngageable &&
        !coldBoreAegisNeedsEnterForge &&
        !coldBoreAegisShiftWindowFull &&
        coldBoreAegisT2EmpowerReady &&
        !wouldStripGearshiftOrigin(2) &&
        heatRatio + nextShot2 + estimateUpshiftSurcharge(2) < coldBoreT2UpshiftCap &&
        canSafelyUpshiftTo(2) &&
        canEmitShift &&
        !isBlockedByShiftDwell('up')
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 2;
        return finish('up', shouldHoldFireOnUpshift(2), false, bypassColdBoreHoldDwell);
      }
      const holdForColdBore = shouldHoldForColdBore;
      const coldBoreOverheatHold =
        imminentOverheatAtT0 ||
        (currentTier > 0 && heatRatio + nextShotCurrent + flareMargin >= overheatLimit - 0.02);
      return finish(
        'none',
        coldBoreOverheatHold || holdForColdBore,
        false,
        bypassColdBoreHoldDwell,
        coldBoreOverheatHold ? 'other' : holdForColdBore ? 'cold_bore' : 'none',
      );
    }

    // [R79-4b / R87-2b / R87-2c / R87-2d] #59 survival-weld-drone-bay quiet-window demand:
    // Stage 1: barrier below WELD_DRONE_BARRIER_CAP with per-tide barrier budget remaining (< WELD_DRONE_MAX_BARRIER_PER_TIDE).
    // Stage 2: barrier at cap with missing hull HP and per-tide hull repair budget remaining (< WELD_DRONE_MAX_HULL_REPAIR_PER_TIDE).
    // Disabled under #22 chassis-redline-governor so quiet T0 dipping never cools below [70%, 90%] Redline (-68.6% DPS collapse).
    const weldDroneBarrierBudgetLeft =
      WELD_DRONE_MAX_BARRIER_PER_TIDE - controller.weldDroneBarrierGrantedInTide;
    const weldDroneHullBudgetLeft =
      WELD_DRONE_MAX_HULL_REPAIR_PER_TIDE - controller.weldDroneHullRepairedInTide;
    const weldDroneNeedsBarrier =
      hasWeldDroneBay &&
      liveVentBarrierHp !== null &&
      liveVentBarrierHp < WELD_DRONE_BARRIER_CAP - 1e-9 &&
      weldDroneBarrierBudgetLeft > 1e-9;
    const weldDroneHasMissingHp =
      liveTurretHp !== null &&
      liveTurretMaxHp !== null &&
      liveTurretHp > 0 &&
      liveTurretHp < liveTurretMaxHp - 1e-9;
    const weldDroneNeedsHullRepair =
      hasWeldDroneBay &&
      liveVentBarrierHp !== null &&
      liveVentBarrierHp >= WELD_DRONE_BARRIER_CAP - 1e-9 &&
      weldDroneHasMissingHp &&
      weldDroneHullBudgetLeft > 1e-9;
    const weldDroneNeedsWork = weldDroneNeedsBarrier || weldDroneNeedsHullRepair;
    const weldDroneQuietBase =
      weldDroneNeedsWork &&
      !hasRedlineGov &&
      !hasLiveBoss &&
      !hasHeatFlareTelegraph &&
      !hasBossInterruptTelegraph &&
      !hasUrgentCloseSpecial &&
      !hasQuietRangedThreat &&
      asherHeatMargin === 0 &&
      (snapshot.hasEngageable ||
        (Boolean(snapshot.aimHoldFire) &&
          engageableNonBossCount > 0 &&
          controller.lastShotTick >= 0 &&
          tick - controller.lastShotTick <= 165));
    const wantWeldDroneDropToT0 =
      weldDroneQuietBase && engageableNonBossCount <= 4 && maxNonBossSimY < 460;
    const holdT0ForWeldDrone =
      weldDroneQuietBase && engageableNonBossCount <= 5 && maxNonBossSimY < 500;

    // [R49-1 / R49-A R2 / Commit Q10B] Batch 3A #26 chassis-cryo-inversion-core: inverted Redline [10%, 35%], hot fire-rate penalty >45%,
    // 0.90x passive cooling. Rapidly warm from <10% into [10%, 35%], then cruise via T0/T1 hysteresis (>=4% band) with
    // mid-reload surcharge guards (preventing zero-shot T0->T1->T0 bounces) and controlled RMB pauses before 45%.
    if (hasCryoInversion) {
      const cryoMin = CRYO_LOW_REDLINE_MIN_RATIO;
      const cryoMax = CRYO_LOW_REDLINE_MAX_RATIO;
      const cryoPenaltyStart = CRYO_HOT_PENALTY_START_RATIO;
      const cryoOverheatImminent =
        heatRatio + nextShotCurrent + flareMargin >= overheatLimit - 0.025 || imminentOverheatAtT0;
      const cryoT1DownThreshold = Math.min(
        cryoMax - 0.03,
        Math.max(
          cryoMin + 0.045,
          Math.min(cryoPenaltyStart - 0.015, cryoMax + 0.035) - nextShot1,
        ),
      );
      const cryoT0UpThreshold = Math.max(
        cryoMin + 0.002,
        Math.min(cryoT1DownThreshold - 0.04, cryoMin + 0.055),
      );
      // [R90-2] Hoist weld-drone cryo thresholds before canCryoUpshiftTo so T0->T1 reload surcharge checks
      // against effectiveCryoT1DownThreshold - 0.01 (eliminating zero-shot bounces) and keeps a wide [11.5%, 19.5%] band.
      const effectiveCryoT0UpThreshold = holdT0ForWeldDrone
        ? Math.min(cryoT0UpThreshold, cryoMin + 0.015)
        : cryoT0UpThreshold;
      const effectiveCryoT1DownThreshold = wantWeldDroneDropToT0
        ? Math.min(cryoT1DownThreshold, Math.max(cryoT0UpThreshold + 0.051, cryoMin + 0.106))
        : cryoT1DownThreshold;
      const cryoT0ShotCdTicks = Math.max(
        1,
        Math.ceil(
          60 /
            (effFireRate *
              (heatRatio < cryoMin ? CRYO_COLD_FIRE_RATE_MULT : 1) *
              effectiveTierRateMult(0)) -
            1e-4,
        ),
      );
      const cryoT0RemCdTicks =
        controller.lastShotTick >= 0 && tick >= controller.lastShotTick
          ? Math.max(0, cryoT0ShotCdTicks - ticksSinceShot)
          : 0;
      const fullSurcharge01 =
        ((TIER_HEAT_MULT[1]! - TIER_HEAT_MULT[0]!) * effHeatPerShot) / maxHeatSafe;
      const cryoReadyBarrelKnown =
        controller.lastShotTick >= 0
          ? prevSeenTick >= 0
            ? Math.min(estRemCdTicks, cryoT0RemCdTicks) <= effectiveTpf * 2
            : cryoT0RemCdTicks > 0 && cryoT0RemCdTicks <= effectiveTpf * 2
          : prevSeenTick >= 0 || !(typeof turret.shotsFired === 'number' && turret.shotsFired > 0);
      const needsCryoReadyPreHold =
        currentTier === 0 &&
        !prevHoldFire &&
        snapshot.hasEngageable &&
        cryoReadyBarrelKnown &&
        heatRatio + nextShot0 + fullSurcharge01 >= effectiveCryoT1DownThreshold - 0.01;
      const cryoReadyUpshiftHoldCap =
        currentTier === 0 &&
        (controller.lastShotTick < 0 ||
          Math.min(estRemCdTicks, cryoT0RemCdTicks) <= effectiveTpf * 2)
          ? effectiveCryoT1DownThreshold - 0.01
          : undefined;
      const canCryoUpshiftTo = (targetTier: number): boolean => {
        const postSurcharge = heatRatio + estimateUpshiftSurcharge(targetTier);
        if (postSurcharge > cryoMax - 0.02) {
          return false;
        }
        if (targetTier === 1) {
          if (postSurcharge >= effectiveCryoT1DownThreshold - 0.01) {
            return false;
          }
          if (nextShot1 >= 0.2 && remFrac > 0.28) {
            return false;
          }
        }
        if (targetTier >= 2) {
          if (controller.lastShotTick >= 0 && remFrac > 0.25) {
            return false;
          }
          if (postSurcharge + nextShot2 > cryoMax - 0.01) {
            return false;
          }
        }
        return canSafelyUpshiftTo(targetTier);
      };

      // [#695 / R109-2] Breaching-Boss finish & critical wall-breach override:
      // #26 earns 1.45x redline + 1.10x fire rate + 12% armor shred (plus Ashencrown P3 Law-3 cold bonus)
      // inside [10%, 35%] and loses ALL cold bonuses plus -6%/10% fire rate above 45%. Never blast T2 into
      // 83%-92% hot penalty during sustained breaches — instead lift cryo cease-fire pauses while preserving
      // [10%, 35%] T1/T0 (or cold-start T2 only below cryoMin without crossing cryoMax). Retain a narrow T1
      // finish exception for genuine 1-2 shot Boss kills (effHp <= 250 || hpRatio <= 0.04) and wall-contact
      // low-player edge (heatRatio <= cryoMax + 0.015), and gate upHold on currentTier > 0 so T0 never locks.
      if (hasCryoUrgentWallBreach && snapshot.hasEngageable) {
        const bypassCryoDwell = controller.lastThrottleHoldReason === 'cryo';
        if (heatRatio >= safeCeiling || cryoOverheatImminent) {
          if (
            currentTier > 0 &&
            canEmitShift &&
            !isBlockedByShiftDwell('down', cryoOverheatImminent) &&
            !(wouldStripGearshiftOrigin(currentTier - 1) && !cryoOverheatImminent)
          ) {
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = currentTier - 1;
            const downshiftHold = shouldHoldFireOnDownshift();
            return finish(
              'down',
              downshiftHold,
              false,
              bypassCryoDwell,
              downshiftHold ? 'other' : 'none',
            );
          }
          return finish(
            'none',
            cryoOverheatImminent,
            false,
            bypassCryoDwell,
            cryoOverheatImminent ? 'other' : 'none',
          );
        }
        const allowFinishEdgeT1 =
          hasCryoImminentBossKill ||
          (hasCryoWallContactLowPlayerBoss && currentTier === 1 && heatRatio <= cryoMax + 0.015);
        const wantHoldColdBreachT2 =
          currentTier === 2 &&
          heatRatio < cryoMin + 0.06 &&
          heatRatio + nextShot2 <= cryoMax &&
          heatRatio + nextShot2 + flareMargin < overheatLimit - 0.08;
        const canColdStartBreachT2 =
          wantHoldColdBreachT2 ||
          (heatRatio < Math.max(0.02, cryoMin - 0.045) &&
            heatRatio + nextShot2 + estimateUpshiftSurcharge(2) <= cryoMax - 0.01 &&
            heatRatio + nextShot2 + flareMargin < overheatLimit - 0.08);
        const canHoldSafeT1 =
          heatRatio + nextShot1 + flareMargin < overheatLimit - 0.035 &&
          heatRatio < safeCeilingTier1 - 0.015;
        let cryoBreachTargetTier: number;
        if (allowFinishEdgeT1) {
          cryoBreachTargetTier = canColdStartBreachT2 ? 2 : canHoldSafeT1 ? 1 : 0;
        } else if (heatRatio < cryoMin) {
          cryoBreachTargetTier = canColdStartBreachT2
            ? 2
            : canHoldSafeT1 && heatRatio + nextShot1 + flareMargin < overheatLimit - 0.04
              ? 1
              : 0;
        } else if (wantHoldColdBreachT2) {
          cryoBreachTargetTier = 2;
        } else if (
          heatRatio < effectiveCryoT1DownThreshold &&
          canHoldSafeT1 &&
          heatRatio + nextShot1 + flareMargin < overheatLimit - 0.04 &&
          (currentTier >= 1 || heatRatio <= effectiveCryoT0UpThreshold)
        ) {
          cryoBreachTargetTier = 1;
        } else {
          cryoBreachTargetTier = 0;
        }
        if (currentTier < cryoBreachTargetTier) {
          const nextTier = currentTier + 1;
          const canBreachUpshift =
            allowFinishEdgeT1 && nextTier === 1
              ? canSafelyUpshiftTo(1)
              : canCryoUpshiftTo(nextTier);
          if (
            canEmitShift &&
            !isBlockedByShiftDwell('up') &&
            !wouldStripGearshiftOrigin(nextTier) &&
            canBreachUpshift
          ) {
            if (nextTier === 1 && !allowFinishEdgeT1 && needsCryoReadyPreHold) {
              return finish('none', true, false, bypassCryoDwell, 'other');
            }
            const upHold = shouldHoldFireOnUpshift(
              nextTier,
              activeGearshiftMult,
              false,
              !allowFinishEdgeT1 && nextTier === 1 ? cryoReadyUpshiftHoldCap : undefined,
            );
            // Never pause fire just to upshift above T1 during a critical breach; when stuck in T0,
            // pre-hold 1 tick if the barrel is ready and unheld (preventing 1-tick-lagged T0 shot +
            // full reload surcharge -> #21 0-shot origin strip / T0->T1->T0 bounce), then upshift cleanly.
            if (upHold && currentTier > 0) {
              return finish('none', false, false, bypassCryoDwell, 'none');
            }
            if (upHold && currentTier === 0 && !prevHoldFire && cryoReadyBarrelKnown) {
              return finish('none', true, false, bypassCryoDwell, 'other');
            }
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = nextTier;
            return finish('up', upHold, false, bypassCryoDwell, upHold ? 'other' : 'none');
          }
          return finish('none', false, false, bypassCryoDwell, 'none');
        }
        if (
          currentTier > cryoBreachTargetTier &&
          !inSafeMidReload &&
          canEmitShift &&
          !isBlockedByShiftDwell('down', cryoOverheatImminent) &&
          !wouldStripGearshiftOrigin(currentTier - 1)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = currentTier - 1;
          const downshiftHold = shouldHoldFireOnDownshift();
          return finish(
            'down',
            downshiftHold,
            false,
            bypassCryoDwell,
            downshiftHold ? 'other' : 'none',
          );
        }
        return finish('none', false, false, bypassCryoDwell, 'none');
      }

      // Regime 1: Too hot (>= cryoPenaltyStart - 1%) -> downshift & cool cleanly back inside [10%, 30%]
      if (heatRatio >= cryoPenaltyStart - 0.01 || heatRatio >= safeCeiling || cryoOverheatImminent) {
        const holdAbovePenalty =
          heatRatio >= cryoPenaltyStart - 0.01 &&
          !hasBossInterruptTelegraph &&
          !hasCryoUrgentWallBreach &&
          maxNonBossSimY < 700;
        if (
          currentTier > 0 &&
          canEmitShift &&
          !isBlockedByShiftDwell('down', cryoOverheatImminent) &&
          !(wouldStripGearshiftOrigin(currentTier - 1) && !cryoOverheatImminent)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = currentTier - 1;
          const downshiftHold = shouldHoldFireOnDownshift();
          return finish(
            'down',
            downshiftHold || holdAbovePenalty,
            false,
            false,
            downshiftHold ? 'other' : holdAbovePenalty ? 'cryo' : 'none',
          );
        }
        return finish(
          'none',
          cryoOverheatImminent || holdAbovePenalty,
          false,
          false,
          cryoOverheatImminent ? 'other' : holdAbovePenalty ? 'cryo' : 'none',
        );
      }

      // Regime 2: Cold (< cryoMin) -> warm rapidly via T1/T2 without mid-reload zero-shot surcharge bounces
      if (heatRatio < cryoMin && snapshot.hasEngageable) {
        const wantHoldWarmT2 =
          currentTier === 2 &&
          heatRatio + nextShot2 <= cryoMax &&
          heatRatio + nextShot2 + flareMargin < overheatLimit - 0.08;
        let cryoWarmTier = 1;
        if (
          wantHoldWarmT2 ||
          (heatRatio < Math.max(0.02, cryoMin - 0.045) &&
            heatRatio + nextShot2 + estimateUpshiftSurcharge(2) <= cryoMax - 0.01 &&
            heatRatio + nextShot2 + flareMargin < overheatLimit - 0.08)
        ) {
          cryoWarmTier = 2;
        } else if (heatRatio + nextShot1 + flareMargin < overheatLimit - 0.04) {
          cryoWarmTier = 1;
        } else {
          cryoWarmTier = 0;
        }

        if (currentTier < cryoWarmTier) {
          const nextTier = currentTier + 1;
          if (
            canEmitShift &&
            !isBlockedByShiftDwell('up') &&
            !wouldStripGearshiftOrigin(nextTier) &&
            canCryoUpshiftTo(nextTier)
          ) {
            if (nextTier === 1 && needsCryoReadyPreHold) {
              return finish('none', true, false, false, 'other');
            }
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = nextTier;
            return finish(
              'up',
              shouldHoldFireOnUpshift(
                nextTier,
                activeGearshiftMult,
                false,
                nextTier === 1 ? cryoReadyUpshiftHoldCap : undefined,
              ),
            );
          }
          return finish('none', false);
        }
        if (
          currentTier > cryoWarmTier &&
          !inSafeMidReload &&
          canEmitShift &&
          !isBlockedByShiftDwell('down', cryoOverheatImminent) &&
          !wouldStripGearshiftOrigin(currentTier - 1)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = currentTier - 1;
          return finish('down', shouldHoldFireOnDownshift());
        }
        return finish('none', false);
      }

      // Regime 3: Inside [10%, 35%) -> step down T2/T3 -> T1 (with warmup exit hysteresis), oscillate T1 <-> T0 inside [10%, 30%]
      const wouldBreachCryoPenalty =
        heatRatio >= cryoMax - 0.02 &&
        heatRatio + nextShotCurrent > cryoPenaltyStart - 0.01 &&
        !hasBossInterruptTelegraph &&
        !hasCryoUrgentWallBreach &&
        maxNonBossSimY < 680;
      if (
        currentTier >= 2 &&
        (currentTier >= 3 ||
          heatRatio >= cryoMin + 0.06 ||
          heatRatio + nextShotCurrent > cryoMax) &&
        !inSafeMidReload &&
        canEmitShift &&
        !isBlockedByShiftDwell('down', cryoOverheatImminent) &&
        !wouldStripGearshiftOrigin(currentTier - 1)
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = currentTier - 1;
        const downshiftHold = shouldHoldFireOnDownshift();
        return finish(
          'down',
          downshiftHold || wouldBreachCryoPenalty,
          false,
          false,
          downshiftHold ? 'other' : wouldBreachCryoPenalty ? 'cryo' : 'none',
        );
      }
      if (
        currentTier === 1 &&
        heatRatio >= effectiveCryoT1DownThreshold &&
        !inSafeMidReload &&
        canEmitShift &&
        !isBlockedByShiftDwell('down', cryoOverheatImminent) &&
        !wouldStripGearshiftOrigin(0)
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 0;
        const downshiftHold = shouldHoldFireOnDownshift();
        return finish(
          'down',
          downshiftHold || wouldBreachCryoPenalty,
          false,
          false,
          downshiftHold ? 'other' : wouldBreachCryoPenalty ? 'cryo' : 'none',
        );
      }
      if (
        currentTier === 0 &&
        snapshot.hasEngageable &&
        heatRatio <= effectiveCryoT0UpThreshold &&
        canEmitShift &&
        !isBlockedByShiftDwell('up') &&
        !wouldStripGearshiftOrigin(1) &&
        canCryoUpshiftTo(1)
      ) {
        if (needsCryoReadyPreHold) {
          return finish('none', true, false, false, 'other');
        }
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 1;
        return finish(
          'up',
          shouldHoldFireOnUpshift(1, activeGearshiftMult, false, cryoReadyUpshiftHoldCap),
        );
      }

      return finish(
        'none',
        cryoOverheatImminent || wouldBreachCryoPenalty,
        false,
        false,
        cryoOverheatImminent ? 'other' : wouldBreachCryoPenalty ? 'cryo' : 'none',
      );
    }

    // [R33-2 / R34-1B / R35-3 / R36-5 / R118-3 / #845 Core Slice BL R2] Under #23 chassis-quench-discharge,
    // shifting 1->0 at >=60% heat off cooldown normally dumps dynamic 10-22 heat out of Redline and locks all
    // tiers to 0.55x fire rate for 0.70s (42t). Unless an engageable enemy lies inside the directional +-12 deg
    // 255px cryo cone or a flare/heat threat requires emergency vent, stay in Tier 1 & feather RMB.
    // Under #845 Core Slice BL R2 (#22+#23), inside Redline (heatRatio >= 0.70), #23 returns early completely:
    // it vents 0 heat AND skips firing quench_cone even when an enemy is in the cone (no emergency quench vent,
    // no cone payload, only dropping into T0's 0.55x fire rate) -> keep avoidBlindQuenchDump=true whenever
    // redlineZeroVentQuenchBlocked is true (regardless of cone target or heat threats).
    const redlineZeroVentQuenchBlocked = hasRedlineGov && heatRatio >= 0.7 - 1e-6;
    const avoidBlindQuenchDump =
      hasQuenchDischarge &&
      currentTier === 1 &&
      heatRatio >= 0.6 &&
      tick >= controller.quenchCooldownUntilTick &&
      (redlineZeroVentQuenchBlocked ||
        ((hasRedlineGov || !hasEnemyInQuenchCone) &&
          !hasHeatFlareTelegraph &&
          !(hasBreachfangP3LungeHeat && heatRatio + imminentExternalHeat >= overheatLimit - 0.025) &&
          asherHeatMargin === 0));

    const rescaledT2RemReloadTicks = Math.ceil(
      remFrac * lastReloadTicks * (curRateMult / effectiveTierRateMult(2)),
    );

    const overheatBuffer = hasRedlineGov && heatRatio >= 0.7 ? 0.008 : hasRedlineGov ? 0.015 : 0.035;
    const gearshiftStripSafetyBuf = hasRedlineGov ? 0.012 : 0.03;
    const imminentOverheatAtCurrent =
      heatRatio + nextShotCurrentCliffGuard + imminentExternalHeat >=
      overheatLimit - gearshiftStripSafetyBuf;
    const imminentOverheatWithMargin =
      currentTier > 0 &&
      heatRatio + nextShotCurrentCliffGuard + flareMargin >= overheatLimit - overheatBuffer;

    // [R51-1 / R52-2c / Commit Q10C / R58-4 / R93-1] Batch 3B #25 chassis-slag-bleed-cooler: SLAG_BLEED_FIRING_COOL_MULT (0.85x) passive cooling during fire/reload
    // AND first SLAG_BLEED_DELAY_TICKS (15t) of cease-fire, then SLAG_BLEED_VENTING_COOL_MULT (1.45x) + 210px heat band. Gate cycle entry on real
    // hasEnemyInSlagBand (falling through cleanly to T0 cruise when band is empty), exit immediately on <=slagBleedResumeHeat under #02/horde/empty band,
    // and abort frontline pressure >=640 or urgent close threats before enemies reach 740.
    if (hasSlagBleedCooler) {
      const slagBleedVentTrigger = Math.min(
        safeCeiling,
        overheatLimit - nextShotCurrentCliffGuard - flareMargin - (hasRedlineGov ? 0.015 : 0.03),
      );
      const slagHordePressure =
        engageableNonBossCount >= 5 || (engageableNonBossCount >= 3 && maxNonBossSimY >= 640);
      const slagBleedTargetCap = hasRedlineGov
        ? 0.72
        : hasKillVent
          ? 0.7
          : slagHordePressure
            ? 0.69
            : 0.68;
      const slagBleedMinFloor = hasRedlineGov
        ? 0.64
        : hasKillVent
          ? 0.66
          : slagHordePressure
            ? 0.65
            : 0.34;
      const slagBleedDropSpan = hasKillVent
        ? 0.08
        : slagHordePressure
          ? 0.1
          : Math.min(0.18, Math.max(0.14, nextShot1 * 0.72));
      const slagBleedResumeHeat = clamp(
        Math.min(slagBleedTargetCap, slagBleedVentTrigger - slagBleedDropSpan),
        slagBleedMinFloor,
        Math.max(slagBleedMinFloor, slagBleedVentTrigger - 0.06),
      );
      const slagEmergencyAbort =
        (slagFrontlineAbort || guaranteedEarlyFlareVent) &&
        !imminentOverheatAtT0 &&
        !imminentOverheatWithMargin &&
        heatRatio + nextShotCurrentCliffGuard + flareMargin < overheatLimit - 0.03;
      if (
        !controller.slagBleedCoolCycleActive &&
        !slagEmergencyAbort &&
        hasEnemyInSlagBand &&
        (heatRatio >= slagBleedVentTrigger || imminentOverheatAtT0 || imminentOverheatWithMargin)
      ) {
        controller.slagBleedCoolCycleActive = true;
        // [R79-2] Mirror engine.ts updateSlagBleedCeaseStateExpansion: never stamp cease-fire start
        // while fireCooldown > 0 or before holdFire has reached sim; wait for post-reload cease-fire.
        controller.slagBleedCoolStartTick =
          chamberReadyForCeaseFire && !barrelLockedInReload && prevHoldFire ? tick : -1000;
      }
      if (controller.slagBleedCoolCycleActive) {
        if (
          controller.slagBleedCoolStartTick < 0 &&
          chamberReadyForCeaseFire &&
          !barrelLockedInReload &&
          prevHoldFire
        ) {
          controller.slagBleedCoolStartTick = tick;
        }
        const slagVentMinActiveTicks = 12;
        const slagEarlyHeatExit =
          heatRatio <= slagBleedResumeHeat &&
          (hasKillVent || slagHordePressure || !hasEnemyInSlagBand);
        const cooledEnoughForSlag =
          heatRatio <= 0.03 ||
          slagEarlyHeatExit ||
          (controller.slagBleedCoolStartTick >= 0 &&
            tick - controller.slagBleedCoolStartTick >=
              SLAG_BLEED_DELAY_TICKS + slagVentMinActiveTicks &&
            heatRatio <= slagBleedResumeHeat);
        if (
          slagEmergencyAbort ||
          (cooledEnoughForSlag && !imminentOverheatWithMargin && !imminentOverheatAtT0)
        ) {
          controller.slagBleedCoolCycleActive = false;
          controller.slagBleedCoolStartTick = -1000;
          if (
            !slagEmergencyAbort &&
            currentTier >= 2 &&
            nextShot1 >= 0.12 &&
            canEmitShift &&
            !isBlockedByShiftDwell('down')
          ) {
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = currentTier - 1;
            return finish('down', false);
          }
        } else {
          if (
            currentTier > 0 &&
            !barrelLockedInReload &&
            heatRatio + imminentExternalHeat >= overheatLimit - 0.02 &&
            canEmitShift &&
            !isBlockedByShiftDwell('down', true)
          ) {
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = currentTier - 1;
            return finish(
              'down',
              !barrelLockedInReload,
              false,
              false,
              !barrelLockedInReload ? 'slag' : 'none',
            );
          }
          // [R51-A R2 BLK-3 / R79-2] Step heavy cannons down from T>=2 to T1 once reload has finished
          // (chamberReadyForCeaseFire, never down to T0 or mid-reload which stretches cooldown) so a high-tier
          // burst never locks #25 into cooling all the way down to 34%.
          if (
            currentTier >= 2 &&
            nextShot1 >= 0.12 &&
            chamberReadyForCeaseFire &&
            canEmitShift &&
            !isBlockedByShiftDwell('down')
          ) {
            controller.lastThrottleTick = tick;
            controller.pendingTargetTier = currentTier - 1;
            return finish('down', true, false, false, 'slag');
          }
          // [R51-A R2 BLK-3] While fireCooldown is still locked (>= minBarrelLockMargin), slagBleedCeaseTicks
          // cannot advance in cardsExpansion.ts anyway; release phantom RMB until reload is near ready.
          return finish(
            'none',
            !barrelLockedInReload,
            false,
            false,
            !barrelLockedInReload ? 'slag' : 'none',
          );
        }
      }
    } else {
      controller.slagBleedCoolCycleActive = false;
      controller.slagBleedCoolStartTick = -1000;
    }

    if (
      !inSafeMidReload &&
      (heatRatio >= safeCeiling || imminentOverheatAtT0 || imminentOverheatWithMargin)
    ) {
      if (currentTier > 0) {
        // [R45-1] When Tier 1 hits its stale/1.0x safeCeiling while #21 gearshift-surge is off cooldown,
        // upshifting 1->2 clears stale 1.30x tax into 0.65x surge heat and stays inside Redline instead of
        // dumping heavy cannons (cinderlob) down to Tier 0 below 0.70.
        if (
          currentTier === 1 &&
          hasGearshiftSurge &&
          snapshot.hasEngageable &&
          canEmitShift &&
          !isBlockedByShiftDwell('up') &&
          tick >= controller.gearshiftCooldownUntilTick &&
          !wouldStripGearshiftOrigin(2) &&
          rescaledT2RemReloadTicks < 40 &&
          canSafelyUpshiftTo(2, 0.65)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = 2;
          return finish('up', shouldHoldFireOnUpshift(2, 0.65, true));
        }
        if (avoidBlindQuenchDump) {
          return finish('none', true);
        }
        // [R51-A R4 / R118-3 / #845 Core Slice BL R2] Under #22 redline-governor facing a single parked
        // scorch-hexer (+9 spit), heavy cannons (nextShot1 >= 0.08, e.g. tidereel/ashlance) must NOT panic-drop
        // T1->T0 mid-reload or stretch cooldown into a sub-Redline (<70%) spiral; stay in T1 (skipping phantom
        // RMB while barrel is locked in reload, and briefly pausing RMB before next shot when heat >= safeCeiling)
        // unless urgent T0 fire is needed. Under #845 BL R2, #23 quench is completely skipped at >=70% Redline
        // (0 heat vented, no cone), so allow holding T1 under #22+#23 whenever heatRatio >= 0.70.
        const holdTier1UnderSingleHexerGov =
          singleHexerOnlyUnderGov &&
          currentTier === 1 &&
          nextShot1 >= 0.08 &&
          !hasUrgentT0FireNeed &&
          !hasGearshiftSurge &&
          !hasAegisDischarge &&
          (!hasQuenchDischarge || heatRatio >= 0.7 - 1e-6) &&
          !hasSlagBleedCooler;
        if (holdTier1UnderSingleHexerGov) {
          const singleHexerHoldCeiling =
            overheatLimit - 0.008 - nextShotCurrentCliffGuard - flareMargin;
          return finish(
            'none',
            !barrelLockedInReload &&
              (heatRatio >= singleHexerHoldCeiling ||
                heatRatio + nextShotCurrentCliffGuard + imminentExternalHeat >=
                  overheatLimit - 0.008),
          );
        }
        // [R47-B1] Guard safeCeiling downshift against stripping #21 gearshift-surge origin tier:
        // (1) If firing a surging shot + imminent external heat stays safely below overheatLimit, hold tier & fire.
        // (2) If only the combination of shot + external flare would cross cliff while holding fire stays safe,
        //     hold tier & pause RMB (preserves #21 origin across temporary flares with 0 overheat).
        // (3) Only downshift (stripping origin) on genuine imminent overheat from barrel heat or unavoidable external spike.
        if (wouldStripGearshiftOrigin(currentTier - 1)) {
          if (!imminentOverheatAtCurrent) {
            return finish('none', false);
          }
          const bareShotImminent =
            heatRatio + nextShotCurrentCliffGuard >= overheatLimit - gearshiftStripSafetyBuf;
          const passiveExternalImminent =
            heatRatio + imminentExternalHeat >= overheatLimit - gearshiftStripSafetyBuf;
          if (!bareShotImminent && !passiveExternalImminent) {
            return finish('none', true);
          }
        }
        if (
          canEmitShift &&
          !isBlockedByShiftDwell('down', imminentOverheatWithMargin || imminentOverheatAtCurrent)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = currentTier - 1;
          return finish('down', shouldHoldFireOnDownshift());
        }
        return finish(
          'none',
          !barrelLockedInReload &&
            (imminentOverheatWithMargin ||
              imminentOverheatAtCurrent ||
              heatRatio + nextShotCurrentCliffGuard + flareMargin >=
                overheatLimit - (hasRedlineGov ? 0.01 : 0.02)),
        );
      }
      return finish('none', holdFireAtT0);
    }

    if (!canEmitShift) {
      return finish('none', holdFireAtT0);
    }

    // [R35-2] Align Tier 1->2 upshift gates with the Tier 2->1 cruise downshift threshold so
    // #21 gearshift-surge and #49 aegis-discharge never bounce T1->T2->T1 with 0 shots fired.
    const tier2CruiseDownshiftAt = (multOverride = activeGearshiftMult): number =>
      Math.min(
        hasRedlineGov ? 0.8 : 0.82,
        computeSafeCeiling(
          turretId,
          2,
          turret.maxHeat,
          appliedCardIds,
          snapshot.hp,
          snapshot.maxHp,
          hasHeatFlareTelegraph,
          ashencrownForm,
          flareMargin,
          heatRatio + estimateUpshiftSurcharge(2),
          multOverride,
          effectiveVentBarrierForAdrenaline,
          kilnWindCycleActiveOrImminent,
        ) - 0.04,
      );

    // [R34-1C / R36-2 / R37-2 / R39-2 / R40-2 / R47-A] Hoist #49 aegis-discharge T2 retention above fast-climb and
    // retain Tier 2 across the full 24t / 4-shot empowered window after spending AEGIS_SHIELD_COST (4) shield on Shot 1.
    const aegisHoldBuf = hasRedlineGov ? 0.012 : 0.025;
    const aegisUpshiftBuf = hasRedlineGov ? 0.018 : 0.032;
    const hasActiveAegisEmpoweredWindow =
      controller.aegisEmpoweredShotsLeft > 0 && tick <= controller.aegisEmpoweredEndTick;
    // [R63-1] Mirror src/sim/cardsExpansion.ts:3231-3274: when live ventBarrierHp is exposed,
    // any barrier >= AEGIS_SHIELD_COST (tide-start 14 or shared #16/#50/#59 pool) can discharge
    // immediately without requiring 2 prior T0 forge shots; preserve legacy heuristic gate when null.
    const hasAegisReadyBarrier =
      liveVentBarrierHp !== null
        ? liveVentBarrierHp >= AEGIS_SHIELD_COST - 1e-9
        : controller.aegisForgedShots >= 2 &&
          controller.aegisBarrierBudget >= AEGIS_SHIELD_COST - 1e-9;
    const holdTier2ForAegisDischarge =
      hasAegisDischarge &&
      (hasAegisReadyBarrier || hasActiveAegisEmpoweredWindow) &&
      currentTier === 2 &&
      heatRatio + nextShotCurrent + flareMargin < overheatLimit - aegisHoldBuf;
    // [R51-2 / R52-6] Q5 #31 ballistics-casing-bypass: hold Tier 2 while safely below overheatLimit against
    // shielded or heavy-hardness targets so high-throttle shots trigger 48% shield bypass + 25% heavy shred.
    const casingBypassActive =
      hasCasingBypass && hasCasingBypassTarget && CASING_BYPASS_SHIELD_RATIO > 0;
    const casingBypassHoldBuf = hasRedlineGov ? 0.014 : 0.03;
    const holdTier2ForCasingBypass =
      casingBypassActive &&
      currentTier === 2 &&
      heatRatio + nextShot2 + flareMargin < overheatLimit - casingBypassHoldBuf;

    // [R31-2 / R35-2 / R36-1 / R37-2 / R39-1 / R45-1] Proactive #21 chassis-gearshift-surge beat: trigger fresh 0.80s surge
    // (0.65x heat, 1.12x dmg, +14% crit) as cooldown finishes and before 2.20s (132t) stale tax kicks in.
    // Guard T1->T2 by rescaled Tier-2 remaining reload (< 40t) so long-reload combos (#21+charge-capacitor) never
    // upshift only for surge to expire before a Tier-2 shot can fire.
    const wantProactiveGearshiftBeat =
      (controller.gearshiftStaleStartTick < 0 && controller.gearshiftSameTierFireTicks === 0) ||
      controller.gearshiftSameTierFireTicks >= 110 ||
      (controller.gearshiftStaleStartTick >= 0 && tick - controller.gearshiftStaleStartTick >= 110);
    if (
      hasGearshiftSurge &&
      !inSafeMidReload &&
      snapshot.hasEngageable &&
      tick >= controller.gearshiftCooldownUntilTick &&
      wantProactiveGearshiftBeat
    ) {
      if (currentTier === 1) {
        if (
          !isBlockedByShiftDwell('up') &&
          heatRatio < (hasRedlineGov ? 0.785 : 0.805) &&
          rescaledT2RemReloadTicks < 40 &&
          canSafelyUpshiftTo(2, 0.65)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = 2;
          return finish('up', shouldHoldFireOnUpshift(2, 0.65, true));
        }
        if (
          !avoidBlindQuenchDump &&
          !isBlockedByShiftDwell('down') &&
          heatRatio >= Math.max(0.74, safeCeiling - 0.04) &&
          (!hasRedlineGov || heatRatio >= 0.8)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = 0;
          return finish('down', shouldHoldFireOnDownshift());
        }
      } else if (
        currentTier === 0 &&
        !isBlockedByShiftDwell('up') &&
        heatRatio <= Math.min(0.82, safeCeilingTier1 - (hasRedlineGov ? 0.035 : 0.025)) &&
        canSafelyUpshiftTo(1, 0.65)
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = 1;
        return finish('up', shouldHoldFireOnUpshift(1, 0.65));
      } else if (
        currentTier >= 2 &&
        !holdTier2ForAegisDischarge &&
        !isBlockedByShiftDwell('down')
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = currentTier - 1;
        return finish('down', shouldHoldFireOnDownshift());
      }
    }

    // [R79-4b / R87-2] #59 survival-weld-drone-bay: during quiet non-boss moments (enemies far up the road,
    // no live Boss or in-range ranged threats, Stage-1 barrier or Stage-2 hull repair budget left, and not #22 Redline),
    // dip to and hold T0 to harvest #59's 1.5x weld-drone speed while keeping active fire alive; upshift immediately
    // once threats approach or per-tide quota finishes.
    if (wantWeldDroneDropToT0 && currentTier > 0) {
      if (
        !inSafeMidReload &&
        !(currentTier === 1 && avoidBlindQuenchDump) &&
        !wouldStripGearshiftOrigin(currentTier - 1) &&
        !isBlockedByShiftDwell('down')
      ) {
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = currentTier - 1;
        return finish('down', shouldHoldFireOnDownshift());
      }
      return finish('none', holdFireAtT0);
    }
    if (holdT0ForWeldDrone && currentTier === 0) {
      return finish('none', holdFireAtT0);
    }

    // Fast climb into Redline [0.70, 0.90] when below 0.68 (or < 0.70 under #22 redline-governor)
    // and targets are engageable. On heavy cannons (nextShot1 >= 0.08), avoid climbing to Tier 2/3
    // when the next lower-tier shot + upshift surcharge already enters Redline (>= 0.70).
    const baseClimbThreshold = hasRedlineGov ? 0.7 : 0.68;
    const fastClimbT1Cap =
      overheatLimit - (hasRedlineGov ? 0.014 : 0.042) - nextShot1 - flareMargin;
    const climbThreshold = hasThermalSinkTower
      ? Math.max(
          baseClimbThreshold,
          Math.min(
            Math.max(0.7, THERMAL_SINK_DEPLOY_THRESHOLD_RATIO + 0.005),
            safeCeilingTier1 - 0.015,
            fastClimbT1Cap,
          ),
        )
      : baseClimbThreshold;
    if (heatRatio < climbThreshold && snapshot.hasEngageable) {
      const heavyCannon = nextShot1 >= 0.08;
      // [R52-1 / Commit 5L / R98-1] With buffed #02 chassis-kill-vent (0.71x passive cool, 5.8 heat/kill, 10.5/s cap),
      // heavy cannons running #22 redline-governor can stall below 67% in Tier 1 while slaying fodder, and light
      // rapid-fire cannons (ashrain) can stall in [65%, 70%) under parked hexer/flare margin; allow a safe
      // Tier-2 climb pulse (only once already firing in Tier 1 so T0->T1->T2 never chains on reload dips)
      // to jump cleanly back inside [70%, 90%] Redline without risking overheat.
      const killVentRedlineClimb =
        hasRedlineGov &&
        hasCard(appliedCardIds, 'chassis-kill-vent') &&
        currentTier === 1 &&
        controller.lastShotTier === 1 &&
        heatRatio < (heavyCannon ? 0.67 : 0.695);
      let desiredTier = 1;
      if (
        heatRatio < 0.52 &&
        (!heavyCannon || heatRatio + nextShot2 + estimateUpshiftSurcharge(3) < 0.7) &&
        (!hasSlagBleedCooler ||
          !heavyCannon ||
          heatRatio + nextShot3 + estimateUpshiftSurcharge(3) < safeCeilingTier1 - 0.04) &&
        heatRatio + nextShot3 + flareMargin < overheatLimit - 0.11
      ) {
        desiredTier = 3;
      } else if (
        ((!heavyCannon || heatRatio + nextShot1 + estimateUpshiftSurcharge(2) < 0.7) &&
          heatRatio + nextShot2 + flareMargin < overheatLimit - 0.09) ||
        (killVentRedlineClimb &&
          heatRatio + nextShot2 + estimateUpshiftSurcharge(2) + flareMargin < overheatLimit - 0.04)
      ) {
        desiredTier = 2;
      } else if (
        heatRatio + nextShot1 + flareMargin < overheatLimit - (hasRedlineGov ? 0.012 : 0.04)
      ) {
        desiredTier = 1;
      } else {
        desiredTier = 0;
      }

      if (currentTier < desiredTier) {
        const nextTier = currentTier + 1;
        if (
          !isBlockedByShiftDwell('up') &&
          !wouldStripGearshiftOrigin(nextTier) &&
          canSafelyUpshiftTo(nextTier)
        ) {
          controller.lastThrottleTick = tick;
          controller.pendingTargetTier = nextTier;
          return finish('up', shouldHoldFireOnUpshift(nextTier));
        }
        return finish('none', holdFireAtT0);
      }
      if (currentTier > desiredTier && !inSafeMidReload) {
        if (currentTier === 1 && desiredTier === 0 && avoidBlindQuenchDump) {
          return finish('none', true);
        }
        // [R35-2 / R37-2 / R38-2] Do not abort Tier 2 back to Tier 1 inside Fast-Climb (< climbThreshold)
        // when holding a forged #49 discharge or when Tier 2 is still safely below ceiling & overheatLimit
        // (eliminates zero-shot T1->T2->T1 bounces after upshift surcharge or 1L pre-shift shots cross 0.70).
        if (
          currentTier === 2 &&
          desiredTier === 1 &&
          (holdTier2ForAegisDischarge ||
            holdTier2ForCasingBypass ||
            (heatRatio < safeCeiling - 0.03 &&
              heatRatio + nextShotCurrent + flareMargin < overheatLimit - 0.04))
        ) {
          return finish('none', false);
        }
        if (
          wouldStripGearshiftOrigin(currentTier - 1) &&
          !imminentOverheatAtCurrent &&
          heatRatio + nextShotCurrent < overheatLimit - stripGuardOhBuf
        ) {
          return finish('none', false);
        }
        if (isBlockedByShiftDwell('down', imminentOverheatWithMargin)) {
          return finish('none', imminentOverheatWithMargin);
        }
        controller.lastThrottleTick = tick;
        controller.pendingTargetTier = currentTier - 1;
        return finish('down', shouldHoldFireOnDownshift());
      }
      return finish('none', holdFireAtT0);
    }

    // Cruise inside Redline sweet spot [0.68, safeCeiling) without Tier-0 lock-in (C1-1)
    // and without mid-cooldown upshift surcharge bounce thrashing (R25-1.2 / R35-2 / R36-2).
    // [R34-1C / R35-2 / R36-2 / R38-1] Under #49 aegis-discharge, pulse Tier 1->2 after Tier-0 forging and hold Tier 2
    // until an empowered discharge fires, using post-expiry 1.0x heat if a #21 surge will expire mid-reload.
    const postSurchargeHeatT2 = heatRatio + estimateUpshiftSurcharge(2);
    const surgeSafeTicksLeft = controller.gearshiftSurgeEndTick - 6 - tick;
    const t2ReloadTicks = Math.max(1, Math.floor(60 / (effFireRate * effectiveTierRateMult(2))));
    const highCooldownTier = Math.max(
      lastTierForReload,
      controller.cooldownHighTier >= 0 ? controller.cooldownHighTier : 0,
      currentTier,
    );
    const minCompressedReloadTicks = Math.max(
      1,
      Math.floor(60 / (effFireRate * effectiveTierRateMult(highCooldownTier))),
    );
    // [R38-1] Under 1-tick key latency (including after T0->T1 cooldown compression), if a Tier-1 shot
    // can fire before KeyE lands, it resets cooldown to a full t2ReloadTicks that can outlive a dying #21 surge.
    const t1ShotImminentOnUpshift =
      controller.lastShotTier < 0 ||
      tick - controller.lastShotTick >= minCompressedReloadTicks - 2 ||
      rescaledT2RemReloadTicks <= 2;
    const worstT2WaitTicks = t1ShotImminentOnUpshift ? t2ReloadTicks : rescaledT2RemReloadTicks;
    const surgeCoversT2Shot = surgeSafeTicksLeft > worstT2WaitTicks;
    const wantSurgeT2Upshift =
      hasGearshiftSurge &&
      activeGearshiftMult < 0.8 &&
      surgeCoversT2Shot &&
      heatRatio < (hasRedlineGov ? 0.74 : 0.78) &&
      postSurchargeHeatT2 < tier2CruiseDownshiftAt(activeGearshiftMult) - 0.005;
    const aegisT2Mult =
      hasGearshiftSurge && activeGearshiftMult < 0.8 && !surgeCoversT2Shot
        ? 1.0
        : activeGearshiftMult;
    const nextShot2ForAegis =
      aegisT2Mult === activeGearshiftMult
        ? nextShot2
        : computeNextShotHeatRatio(
            turretId,
            2,
            turret.maxHeat,
            appliedCardIds,
            snapshot.hp,
            snapshot.maxHp,
            ashencrownForm,
            postSurchargeHeatT2,
            aegisT2Mult,
            true,
            effectiveVentBarrierForAdrenaline,
          );
    const aegisEmpoweredTicksLeft = hasActiveAegisEmpoweredWindow
      ? controller.aegisEmpoweredEndTick - tick
      : 0;
    const wantAegisT2Upshift =
      hasAegisDischarge &&
      (hasActiveAegisEmpoweredWindow
        ? aegisEmpoweredTicksLeft > worstT2WaitTicks + 2
        : hasAegisReadyBarrier &&
          tick + worstT2WaitTicks >= controller.aegisDischargeCooldownUntilTick) &&
      heatRatio < 0.81 &&
      postSurchargeHeatT2 + nextShot2ForAegis + flareMargin < overheatLimit - aegisUpshiftBuf;
    const casingBypassUpshiftBuf = hasRedlineGov ? 0.022 : 0.04;
    const wantCasingBypassT2Upshift =
      casingBypassActive &&
      heatRatio < (hasRedlineGov ? 0.77 : 0.8) &&
      postSurchargeHeatT2 + nextShot2 + flareMargin < overheatLimit - casingBypassUpshiftBuf;
    const targetT2Mult = wantSurgeT2Upshift
      ? activeGearshiftMult
      : wantAegisT2Upshift
        ? aegisT2Mult
        : activeGearshiftMult;
    const allowT2CruiseOverride = wantAegisT2Upshift || wantCasingBypassT2Upshift;
    if (
      (wantSurgeT2Upshift || wantAegisT2Upshift || wantCasingBypassT2Upshift) &&
      currentTier === 1 &&
      !isBlockedByShiftDwell('up', wantAegisT2Upshift) &&
      !wouldStripGearshiftOrigin(2) &&
      snapshot.hasEngageable &&
      canSafelyUpshiftTo(2, targetT2Mult)
    ) {
      controller.lastThrottleTick = tick;
      controller.pendingTargetTier = 2;
      return finish('up', shouldHoldFireOnUpshift(2, targetT2Mult, allowT2CruiseOverride));
    }
    if (
      !inSafeMidReload &&
      !holdTier2ForAegisDischarge &&
      !holdTier2ForCasingBypass &&
      currentTier >= 2 &&
      !isBlockedByShiftDwell('down', imminentOverheatWithMargin) &&
      !(
        wouldStripGearshiftOrigin(currentTier - 1) &&
        !imminentOverheatAtCurrent &&
        heatRatio + nextShotCurrent < overheatLimit - stripGuardOhBuf
      ) &&
      heatRatio >= Math.min(hasRedlineGov ? 0.8 : 0.82, safeCeiling - 0.04)
    ) {
      controller.lastThrottleTick = tick;
      controller.pendingTargetTier = currentTier - 1;
      return finish('down', shouldHoldFireOnDownshift());
    }
    // [R47-B4 / R48-A2 / R52-1] Add cooling hysteresis below safeCeilingTier1 so T0->T1 upshifts enter with genuine
    // shot headroom instead of bouncing back T1->T0 2 ticks later; tighten under #22+#02 kill-vent on heavy cannons only
    // (preserving 0.032 on light rapid-fire ashrain to prevent 4-shifts/sec bursts on frontline).
    const tier1BaseMargin = hasRedlineGov ? 0.006 : 0.016;
    const tier1Hysteresis = hasBossInterruptTelegraph
      ? tier1BaseMargin
      : hasRedlineGov
        ? hasCard(appliedCardIds, 'chassis-kill-vent') && nextShot1 >= 0.08
          ? 0.015
          : 0.032
        : tier1BaseMargin;
    const tier1CeilingResume = Math.max(
      Math.min(safeCeilingTier1 - tier1BaseMargin, 0.715),
      safeCeilingTier1 - tier1Hysteresis,
    );
    // [R73-1 / #31 R49] When #31 casing-bypass targets are engageable, hold T0 briefly inside Redline
    // (>= 0.705 / >= 0.715 under #22) until heat clears T2 upshift headroom so heavy cannons (e.g.
    // ridgebreaker at 1.06x shot heat) do not re-enter T1 above T2 headroom and loop T0<->T1.
    const casingBypassT2EntryCap =
      casingBypassActive && !hasBossInterruptTelegraph && !hasUrgentT0FireNeed
        ? Math.max(
            hasRedlineGov ? 0.715 : 0.705,
            overheatLimit - casingBypassUpshiftBuf - nextShot2 - flareMargin - 0.006,
          )
        : 1;
    const tier1ResumeThreshold = Math.min(
      hasBossInterruptTelegraph ? 0.84 : hasRedlineGov ? 0.77 : 0.79,
      tier1CeilingResume,
      casingBypassT2EntryCap,
    );
    // [R40-2 / R47-A / R54-3 / R56-4] #49 forges +4 shield on projectile HIT (~30-41t after T0 fire at upper road);
    // when live turret.ventBarrierHp is already >= AEGIS_SHIELD_COST, shield is banked so never blind-wait in T0;
    // otherwise (legacy heuristic mode) hold T0 briefly while inside Redline (>0.73) until the T0 bullet lands.
    const waitAegisForgeLandingInT0 =
      hasAegisDischarge &&
      !(liveVentBarrierHp !== null && liveVentBarrierHp >= AEGIS_SHIELD_COST - 1e-9) &&
      controller.aegisForgedShots >= 2 &&
      controller.aegisBarrierBudget >= AEGIS_SHIELD_COST - 1e-9 &&
      controller.aegisBarrierBudget < AEGIS_SHIELD_COST + 4 &&
      tick < controller.aegisForgeCooldownUntilTick + 14 &&
      heatRatio > 0.73 &&
      !hasBossInterruptTelegraph &&
      maxAsherSimY < 640;
    // [R48-A2] Under #21 gearshift-surge, when already cruising inside Redline (>=0.72) in Tier 0 and surge
    // cooldown finishes within <=18t, hold Tier 0 briefly so T0->T1 lands a fresh 0.65x surge instead of
    // upshifting into 1.30x stale tax and immediately bouncing T1->T0 (preventing 4-shifts/sec frontline bursts).
    const waitGearshiftCooldownInT0 =
      hasGearshiftSurge &&
      tick < controller.gearshiftCooldownUntilTick &&
      controller.gearshiftCooldownUntilTick - tick <= 18 &&
      heatRatio >= 0.72 &&
      !hasBossInterruptTelegraph &&
      maxAsherSimY < 700;
    const aegisReadyInT0 =
      hasAegisDischarge &&
      (hasActiveAegisEmpoweredWindow || (hasAegisReadyBarrier && !waitAegisForgeLandingInT0));
    if (
      currentTier === 0 &&
      !waitAegisForgeLandingInT0 &&
      !waitGearshiftCooldownInT0 &&
      !isBlockedByShiftDwell('up', aegisReadyInT0) &&
      !wouldStripGearshiftOrigin(1) &&
      snapshot.hasEngageable &&
      heatRatio <= tier1ResumeThreshold &&
      canSafelyUpshiftTo(1)
    ) {
      controller.lastThrottleTick = tick;
      controller.pendingTargetTier = 1;
      return finish('up', shouldHoldFireOnUpshift(1));
    }

    return finish('none', holdFireAtT0);
  }

  function scoreUpgradeChoice(
    turretId: string,
    choice: TelemetryUpgradeChoice,
    context: BotUpgradeContext,
  ): number {
    const id = choice.id;
    const hpRatio =
      typeof context.hp === 'number' &&
      typeof context.maxHp === 'number' &&
      Number.isFinite(context.hp) &&
      Number.isFinite(context.maxHp) &&
      context.maxHp > 0
        ? clamp(context.hp / context.maxHp, 0, 1)
        : 1;
    const tide = Number.isFinite(context.tide) ? context.tide : 1;
    const isTuning = choice.kind === 'field_tuning' || id.startsWith('tuning-');

    if (isTuning) {
      switch (id) {
        case 'tuning-hull-patch':
          return hpRatio < 0.65 ? 100 : hpRatio < 0.85 ? 55 : 15;
        case 'tuning-bulkhead-brace':
          return hpRatio < 0.65 ? 74 : 46;
        case 'tuning-slag-coating': {
          // [R100-1 / #709 Commit 7A] SSOT-driven armor-shred headroom & ROI scoring (Commit 7A +6%/4x):
          // compute remaining useful shred headroom from live turretBaseArmorShred (+ pierceArmorShredRamp),
          // existing slag-coating stacks, #07 cold-bore (+35%), #31 casing-bypass (+25% heavy + 48% shield bypass),
          // #22 redline (+4%), and #09 alternating-barrels (odd +75% capped at 1.0, even *0 -> literal +0.00% DPS trap!).
          const ownedForSlag = Array.isArray(context.appliedCardIds)
            ? context.appliedCardIds
            : [];
          const baseShred = Object.prototype.hasOwnProperty.call(BASE_ARMOR_SHRED, turretId)
            ? BASE_ARMOR_SHRED[turretId]!
            : 0.5;
          const pierceShredRamp = Object.prototype.hasOwnProperty.call(
            BASE_PIERCE_ARMOR_SHRED_RAMP,
            turretId,
          )
            ? BASE_PIERCE_ARMOR_SHRED_RAMP[turretId]!
            : 0;
          const slagStacks = countCard(ownedForSlag, 'tuning-slag-coating');
          const ownsColdBore = hasCard(ownedForSlag, 'chassis-cold-bore-chamber');
          const ownsCasingBypass = hasCard(ownedForSlag, 'ballistics-casing-bypass');
          const ownsAlternating = hasCard(ownedForSlag, 'chassis-alternating-barrels');
          const ownsRedlineGov = hasCard(ownedForSlag, 'chassis-redline-governor');
          const prePolarityShred =
            baseShred +
            pierceShredRamp +
            slagStacks * SLAG_COATING_ARMOR_SHRED_BONUS +
            (ownsColdBore ? COLD_BORE_ARMOR_SHRED_BONUS : 0) +
            (ownsCasingBypass ? CASING_BYPASS_HEAVY_SHRED_BONUS : 0) +
            (ownsRedlineGov ? 0.04 : 0);
          let remainingHeadroom: number;
          let effectiveShredGain: number;
          if (ownsAlternating) {
            const oddHeadroom = Math.max(
              0,
              1 - (prePolarityShred + ALTERNATING_ODD_ARMOR_SHRED_BONUS),
            );
            const oddGain = Math.min(SLAG_COATING_ARMOR_SHRED_BONUS, oddHeadroom);
            const evenHeadroom =
              ALTERNATING_EVEN_ARMOR_SHRED_MULT > 0
                ? Math.max(0, 1 - prePolarityShred * ALTERNATING_EVEN_ARMOR_SHRED_MULT)
                : 0;
            const evenGain =
              ALTERNATING_EVEN_ARMOR_SHRED_MULT > 0
                ? Math.min(
                    SLAG_COATING_ARMOR_SHRED_BONUS * ALTERNATING_EVEN_ARMOR_SHRED_MULT,
                    evenHeadroom,
                  )
                : 0;
            remainingHeadroom = 0.5 * oddHeadroom + 0.5 * evenHeadroom;
            effectiveShredGain = 0.5 * oddGain + 0.5 * evenGain;
          } else {
            remainingHeadroom = Math.max(0, 1 - prePolarityShred);
            effectiveShredGain = Math.min(SLAG_COATING_ARMOR_SHRED_BONUS, remainingHeadroom);
          }
          if (remainingHeadroom <= 0.01 + 1e-9 || effectiveShredGain <= 0.005 + 1e-9) {
            return 12;
          }
          const bypassDiscount = ownsCasingBypass
            ? clamp(1 - CASING_BYPASS_SHIELD_RATIO * 0.5, 0.4, 1)
            : 1;
          const headroomFactor = clamp(remainingHeadroom, 0, 1);
          const gainScale = clamp(effectiveShredGain / 0.08, 0, 2);
          const tideFactor = tide >= 6 ? 1 : 0.78;
          const rawScore =
            (44 + (12 + 38 * headroomFactor) * gainScale * bypassDiscount) * tideFactor;
          return clamp(Math.round(rawScore), 12, 95);
        }
        case 'tuning-cooling-fins': {
          // [R30-4 / R36-5 / R39-4 / R49-5 / R54-2] Commit 5L tuned cooling-fins to +0.7% coolRate / +2 maxHeat;
          // heavy-heat cannons rank it above barrel-rifling (74) while still below feed-servo (76),
          // EXCEPT under #22 chassis-redline-governor where coolRate bonus is locked off inside Redline (only +maxHeat applies).
          const ownedForTuning = Array.isArray(context.appliedCardIds)
            ? context.appliedCardIds
            : [];
          if (hasCard(ownedForTuning, 'chassis-redline-governor')) {
            return 66;
          }
          const heavyHeatBonus =
            turretId === 'cinderlob' ||
            turretId === 'ridgebreaker' ||
            turretId === 'tidereel' ||
            turretId === 'mawbore'
              ? 5
              : 0;
          return 70 + heavyHeatBonus;
        }
        case 'tuning-feed-servo':
          return 76;
        case 'tuning-barrel-rifling':
          return 74;
        default:
          return 50;
      }
    }

    const owned = Array.isArray(context.appliedCardIds) ? context.appliedCardIds : [];
    // [R47-D] Dynamic SSOT draftPolicy.excludedTurrets guard -> score 5 (< 10 sentinel)
    const choiceExcludedTurrets = Object.prototype.hasOwnProperty.call(CARD_EXCLUDED_TURRETS, id)
      ? CARD_EXCLUDED_TURRETS[id]
      : undefined;
    if (choiceExcludedTurrets !== undefined) {
      for (let i = 0; i < choiceExcludedTurrets.length; i += 1) {
        if (choiceExcludedTurrets[i] === turretId) {
          return 5;
        }
      }
    }
    // [R46-6 / R47-A] Dynamic SSOT exclusiveGroup & conflictsWithCardIds mutual-exclusion guard -> score 5
    const choiceConflicts = Object.prototype.hasOwnProperty.call(CARD_CONFLICTS, id)
      ? CARD_CONFLICTS[id]
      : undefined;
    if (choiceConflicts !== undefined) {
      for (let i = 0; i < owned.length; i += 1) {
        const ownedId = owned[i];
        if (!ownedId || ownedId === id) {
          continue;
        }
        if (choiceConflicts.indexOf(ownedId) >= 0) {
          return 5;
        }
      }
    }
    const ownsColdBore = hasCard(owned, 'chassis-cold-bore-chamber');
    const ownsKillVent = hasCard(owned, 'chassis-kill-vent');
    const ownsTrifurcate = hasCard(owned, 'ballistics-trifurcate-prism');
    const ownsSniperHorizon = hasCard(owned, 'ballistics-sniper-horizon');
    const ownsRedlineGov = hasCard(owned, 'chassis-redline-governor');
    const ownsQuench = hasCard(owned, 'chassis-quench-discharge');
    const ownsPurgeShield = hasCard(owned, 'survival-emergency-purge-shield');
    const ownsAegisDischarge = hasCard(owned, 'survival-aegis-discharge');
    const ownsKineticBulwarkSlam = hasCard(owned, 'survival-kinetic-bulwark-slam');
    const ownsRedlineAdrenaline = hasCard(owned, 'survival-redline-adrenaline');
    const ownsGravityTether = hasCard(owned, 'ballistics-gravity-tether');
    const ownsVacuumSlipstream = hasCard(owned, 'ballistics-vacuum-slipstream');
    const ownsGearshiftSurge = hasCard(owned, 'chassis-gearshift-surge');
    const ownsSkewerRupture = hasCard(owned, 'ballistics-skewer-rupture');
    const ownsSplitHarvest = hasCard(owned, 'tide-split-harvest');
    const ownsGlassBounty = hasCard(owned, 'tide-glass-bounty');
    const ownsCapacitorStrike = hasCard(owned, 'ballistics-capacitor-strike');
    const ownsCryoInversion = hasCard(owned, 'chassis-cryo-inversion-core');
    const ownsTerminalExecution = hasCard(owned, 'ballistics-terminal-execution');
    const ownsClusterCinderlets = hasCard(owned, 'ballistics-cluster-cinderlets');
    const ownsTrenchBaffle = hasCard(owned, 'survival-trench-baffle');
    const ownsWeldDroneBay = hasCard(owned, 'survival-weld-drone-bay');
    const ownsChargeCapacitor = hasCard(owned, 'chassis-charge-capacitor');
    const ownsSlagBleedCooler = hasCard(owned, 'chassis-slag-bleed-cooler');
    const ownsSlagContagion = hasCard(owned, 'ballistics-slag-contagion');
    const ownsShredResonance = hasCard(owned, 'ballistics-shred-resonance');
    const ownsKilnDraftBellows = hasCard(owned, 'tide-kiln-draft-bellows');
    const ownsTwinBeamFilament = hasCard(owned, 'chassis-twin-beam-filament');
    const ownsGravityBarricadeRig = hasCard(owned, 'tide-gravity-barricade-rig');
    const ownsThermalShieldCapacitor = hasCard(owned, 'survival-thermal-shield-capacitor');
    const ownsSlagPlateConverter = hasCard(owned, 'survival-slag-plate-converter');
    const ownsBarrierEngine =
      ownsAegisDischarge ||
      ownsPurgeShield ||
      ownsKineticBulwarkSlam ||
      ownsThermalShieldCapacitor ||
      ownsWeldDroneBay ||
      ownsSlagPlateConverter;
    const ownsStormPylonSurge = hasCard(owned, 'tide-storm-pylon-surge');
    const ownsBloodSurge = hasCard(owned, 'tide-blood-surge');
    const ownsVolatileAshfall = hasCard(owned, 'tide-volatile-ashfall');
    const hasStatusEnabler =
      turretId === 'cinderlob' ||
      ownsQuench ||
      ownsSlagBleedCooler ||
      ownsSkewerRupture ||
      ownsShredResonance ||
      ownsKilnDraftBellows ||
      ownsTwinBeamFilament ||
      ownsGravityBarricadeRig ||
      hasCard(owned, 'ballistics-gravity-tether') ||
      hasCard(owned, 'ballistics-ember-detonator') ||
      hasCard(owned, 'ballistics-arc-conductor') ||
      hasCard(owned, 'ballistics-slag-mine-stake');
    // [R44-2] Count heat-pressure cards (including #43 pain-shackle 1.12x active heat and Batch 4 #27/#54) for bidirectional #30 guard
    let ashlanceHeatPressureCount = 0;
    if (hasCard(owned, 'survival-redline-adrenaline')) ashlanceHeatPressureCount += 1;
    if (ownsRedlineGov) ashlanceHeatPressureCount += 1;
    if (ownsKillVent) ashlanceHeatPressureCount += 1;
    if (hasCard(owned, 'chassis-shoulder-autocannon')) ashlanceHeatPressureCount += 1;
    if (hasCard(owned, 'ballistics-pain-shackle')) ashlanceHeatPressureCount += 1;
    if (ownsKilnDraftBellows) ashlanceHeatPressureCount += 1;
    if (ownsThermalShieldCapacitor) ashlanceHeatPressureCount += 1;
    // [R32-3 / B2A-1 / R33-3 / R42-3 / R44-3 / R51-1] Prevent multiplicative direct-damage-tax stacking (0.34x solo-Boss DPS collapse):
    // include sniper-horizon, shrapnel-deathburst, casing-bypass, Batch 3B #45/#46, and Batch 4 #47 (0.80x same-spot tax),
    // applying strong progressive penalties (-22 at 2 owned, -48 at 3+ owned).
    const isDirectDamageTaxCard = (cardId: string): boolean =>
      cardId === 'ballistics-sniper-horizon' ||
      cardId === 'ballistics-shrapnel-deathburst' ||
      cardId === 'ballistics-ricochet-edge' ||
      cardId === 'ballistics-arc-conductor' ||
      cardId === 'ballistics-overkill-concussion' ||
      cardId === 'ballistics-skewer-rupture' ||
      cardId === 'ballistics-guardrail-bankshot' ||
      cardId === 'ballistics-ember-detonator' ||
      cardId === 'ballistics-arc-pylon-beacon' ||
      cardId === 'ballistics-gravity-tether' ||
      cardId === 'ballistics-casing-bypass' ||
      cardId === 'ballistics-pain-shackle' ||
      cardId === 'survival-aegis-discharge' ||
      cardId === 'survival-kinetic-bulwark-slam' ||
      cardId === 'ballistics-resonance-crater' ||
      cardId === 'ballistics-slag-mine-stake' ||
      cardId === 'ballistics-slag-contagion' ||
      cardId === 'ballistics-shred-resonance' ||
      cardId === 'chassis-twin-beam-filament';
    let directTaxCount = 0;
    for (let i = 0; i < owned.length; i += 1) {
      if (isDirectDamageTaxCard(owned[i]!)) {
        directTaxCount += 1;
      }
    }
    const directTaxPenalty =
      isDirectDamageTaxCard(id) && directTaxCount >= 3
        ? 48
        : isDirectDamageTaxCard(id) && directTaxCount === 2
          ? 22
          : 0;

    // [R86-1] Bidirectional #58 / discrete-heat-block Redline singularity guard:
    // evaluate real T1 Redline resume ceiling (`computeSafeCeiling(T1) - tier1BaseMargin`) with live SSOT
    // maxHeat (100 + 2*coolingFins, scaled by THERMAL_SINK_MAX_HEAT_MULT when #58 is present). Any rule card
    // that shrinks maxHeat or raises shot heat/cap pressure enough to drive T1 Redline ceiling < 0.70
    // (e.g. cinderlob #58 <-> #55/#37) is capped strictly below 40 so tunings & non-singularity cards win.
    const estimateCandidateMaxHeat = (cards: readonly string[]): number => {
      const baseMaxHeat = 100 + countCard(cards, 'tuning-cooling-fins') * 2;
      return hasCard(cards, 'chassis-thermal-sink-tower')
        ? baseMaxHeat * THERMAL_SINK_MAX_HEAT_MULT
        : baseMaxHeat;
    };
    const computeCandidateT1RedlineCeiling = (cards: readonly string[]): number => {
      const candMaxHeat = estimateCandidateMaxHeat(cards);
      const candSafeCeiling = computeSafeCeiling(
        turretId,
        1,
        candMaxHeat,
        cards,
        100,
        100,
        false,
        0,
        0,
        0.72,
        1.0,
      );
      const tier1BaseMargin = hasCard(cards, 'chassis-redline-governor') ? 0.006 : 0.016;
      return candSafeCeiling - tier1BaseMargin;
    };
    const ownedT1RedlineCeiling = computeCandidateT1RedlineCeiling(owned);
    const candT1RedlineCeiling = computeCandidateT1RedlineCeiling(owned.concat(id));
    const triggersRedlineSingularity =
      !ownsCryoInversion &&
      id !== 'chassis-cryo-inversion-core' &&
      candT1RedlineCeiling < 0.7 - 1e-9 &&
      candT1RedlineCeiling < ownedT1RedlineCeiling - 1e-6;

    const rawRuleScore = ((): number => {
      switch (id) {
        case 'chassis-kill-vent': {
          // [R118-2 / #819 R90-2] isExpansionCoolingRefundBlocked blocks #02 kill-vent inside #26 Cryo Redline (<=35%)
          // and #22 Redline Governor (>=70%), leaving #02 with 0.0 heat vented and permanent 0.71x passive cooling.
          if (ownsCryoInversion || ownsRedlineGov) {
            return 12;
          }
          // [R83-5] Commit 6H calibration: slow-cadence cinderlob (1.16/s, 8.4s overheat lock) pays a steep
          // permanent 0.66x passive-cool tax during low-kill / solo-Boss phases; keep in 42..52 (48) so core
          // damage/cooling/cadence tunings outrank it while fast-cadence turrets retain 94 / 86.
          const base =
            turretId === 'ashrain' || turretId === 'mawbore' || turretId === 'tidereel'
              ? 94
              : turretId === 'cinderlob'
                ? 48
                : 86;
          // [R28-D1.4 / R35-6 / R44-2 / R46-6 / R93-1 / R116-3] Monotonic worst-conflict penalty across cold-bore (-45),
          // slag-bleed-cooler (0.66x passive cool slashes #25 firing/venting cooling & band DPS by -34%),
          // #48 storm-pylon-surge shared killHeatRefundBudget (-6), and symmetric ashlance #30 guard (34)
          const coldScore = ownsColdBore ? Math.max(8, base - 45) : base;
          const slagScore = ownsSlagBleedCooler ? Math.min(24, Math.max(12, base - 64)) : base;
          let resolved = Math.min(coldScore, slagScore);
          if (ownsStormPylonSurge) {
            resolved = Math.max(12, resolved - 6);
          }
          if (turretId === 'ashlance' && ownsVacuumSlipstream) {
            resolved = Math.min(34, resolved);
          }
          return resolved;
        }
      case 'ballistics-trifurcate-prism': {
        // [R95-1 / #612 Commit 6T] Scale dynamically with TRIFURCATE_PIERCE_DELTA (live -2 trims 5th/6th-layer pierce,
        // hitting ashlance's +21%/layer ramp harder than ridgebreaker while staying pickable vs weak alternatives).
        const base = turretId === 'ridgebreaker' || turretId === 'ashlance' ? 86 : 38;
        const extraPierceLoss = Math.max(0, -TRIFURCATE_PIERCE_DELTA - 1);
        const piercePenalty =
          turretId === 'ashlance'
            ? extraPierceLoss * 12
            : turretId === 'ridgebreaker'
              ? extraPierceLoss * 7
              : extraPierceLoss * 4;
        const zeroLossBonus =
          TRIFURCATE_PIERCE_DELTA === 0 && (turretId === 'ridgebreaker' || turretId === 'ashlance')
            ? 4
            : 0;
        const score = base - piercePenalty + zeroLossBonus - (ownsSniperHorizon ? 25 : 0);
        return Math.max(12, Math.min(92, score));
      }
      case 'ballistics-ricochet-edge':
        return (
          (turretId === 'ashrain' || turretId === 'mawbore' || turretId === 'ridgebreaker'
            ? 76
            : 32) - directTaxPenalty
        );
      case 'ballistics-gravity-tether': {
        // [R102-2 / #653 R73B-5 / R109-5] #11 sets global snareKnockbackMult=0, wiping knockback payoff on
        // #40 shatter-breach-charge (36u rear cone KB), #57 slag-mine-stake, & #50 kinetic-bulwark-slam (92u KB -> 0px).
        let score =
          turretId === 'cinderlob' || turretId === 'tidereel' || turretId === 'ashlance'
            ? 88
            : 80;
        if (hasCard(owned, 'ballistics-shatter-breach-charge')) {
          score -= 18;
        }
        if (hasCard(owned, 'ballistics-slag-mine-stake')) {
          score -= 16;
        }
        if (ownsKineticBulwarkSlam) {
          score -= 26;
        }
        return Math.max(12, score - directTaxPenalty);
      }
      case 'chassis-overheat-blast':
        // [C1-3] Zero-overheat tactical bot never triggers overheat-only blasts; avoid +4% heat tax
        return 10;
      case 'ballistics-sniper-horizon': {
        // [R51-2 / R105-3A / R109-2 / #730 Core Slice AQ R2] tidereel excluded via CARD_EXCLUDED_TURRETS above;
        // scale dynamically with SNIPER_FAR_PIERCE_BONUS (0 extra when farPierceBonus===0, scaled up when > 0;
        // under #33, R79-1 keeps primary #33 terminal crit unshifted and adds normal far follow-through pierce,
        // retaining modest positive synergy without double-terminal crit inflation).
        const base = turretId === 'ridgebreaker' || turretId === 'ashlance' ? 90 : 36;
        const farPierceScoreBonus =
          SNIPER_FAR_PIERCE_BONUS > 0
            ? turretId === 'ridgebreaker' || turretId === 'ashlance'
              ? SNIPER_FAR_PIERCE_BONUS * 4
              : SNIPER_FAR_PIERCE_BONUS * 14
            : 0;
        // [R28-D1.4 / R30-4 / R42-3] Wide 23-deg trifurcate fan dilutes long-range single-beam sniper value;
        // also apply directTaxPenalty so close-range 0.66x Boss tax never stacks into 4-tax collapse.
        return (ownsTrifurcate ? base - 40 : base) + farPierceScoreBonus - directTaxPenalty;
      }
      case 'chassis-charge-capacitor':
        if (turretId === 'mawbore') {
          return 10;
        }
        return 68;
      case 'ballistics-shrapnel-deathburst': {
        // [R102-1] Dynamic SSOT-sensitive scoring calibrated to Commit 6W (30/8%/25%/>60% 0.75x):
        // tighter reach/ratio + >60% 0.75x direct tax scores strictly below tuning-barrel-rifling (74)
        // on live SSOT while scaling responsively when SSOT values are buffed or nerfed.
        const radiusFactor =
          CORPSE_SHRAPNEL_RADIUS <= 0
            ? 0
            : 0.35 + 0.65 * clamp(CORPSE_SHRAPNEL_RADIUS / 30, 0, 3);
        const burstIndex = clamp((CORPSE_SHRAPNEL_MAX_HP_RATIO / 0.08) * radiusFactor, 0, 3.5);
        const healthyTaxShare =
          (1 - CORPSE_SHRAPNEL_HEALTHY_THRESHOLD) *
          Math.max(0, 1 - CORPSE_SHRAPNEL_HEALTHY_DAMAGE_MULT);
        if (burstIndex <= 1e-6 && healthyTaxShare > 1e-6) {
          return Math.max(8, 15 - directTaxPenalty);
        }
        const rawBase = 71 + (burstIndex - 1) * 18 + (0.1 - healthyTaxShare) * 90;
        return clamp(Math.round(rawBase), 12, 92) - directTaxPenalty;
      }
      case 'survival-ablative-plates':
        return hpRatio < 0.7 ? 84 : 70;
      case 'survival-emergency-purge-shield': {
        // [R25-1.3 / R29-D1-1 / R49-2 / R89-3 / R106-1] Manual vent barrier (56% -> <=47% grants +20 barrier, max 1/tide, cap 36 retained);
        // incompatible with #26 cryo-inversion low-heat cruising ([10%, 30%]) and bidirectional anti-synergy with #03 adrenaline
        // and #52 trench-baffle (1.45x ranged shreds shared ventBarrierHp before absorption while 0.72x melee DR only applies after barrier breaks).
        if (ownsCryoInversion) return 12;
        let score = hpRatio < 0.7 ? 62 : 30;
        if (ownsRedlineAdrenaline) score -= 20;
        if (ownsTrenchBaffle) score -= 28;
        return Math.max(12, score);
      }
      case 'tide-narrow-choke': {
        // [R25-1.3 / R32-3 / R42-3 / R44-3 / R47-D / R91-2] Turret exclusions (ashrain/mawbore/tidereel) &
        // corridor_geometry conflicts (#01 trifurcate-prism, #34 rail-corridor-protocol) return 5 above.
        // Scale dynamically by live geometry density ratio 1 / (spawnWidthMult * enemyHpMult):
        // live 0.56 / 1.13 -> density ~1.5803 (strong-core 65..72); rollback 0.65 / 1.15 -> density ~1.3378 (-30).
        const density = 1 / (NARROW_CHOKE_SPAWN_WIDTH_MULT * NARROW_CHOKE_ENEMY_HP_MULT);
        const densityDelta = Math.round(clamp((density - 1.58) * 125, -48, 16));
        const base =
          turretId === 'ashlance'
            ? 69
            : turretId === 'ridgebreaker'
              ? 67
              : turretId === 'cinderlob'
                ? 65
                : 60;
        let synergyBonus = 0;
        if (hasCard(owned, 'ballistics-gravity-tether')) {
          synergyBonus += 3;
        }
        if (hasCard(owned, 'ballistics-scorch-fuel-air')) {
          synergyBonus += 3;
        }
        return clamp(base + densityDelta + synergyBonus, 12, 82);
      }
      case 'tide-armor-salvage-bounty': {
        // [R34-1D / R46-6 / R68-5] Conflict with #31 casing-bypass returns 5 via CARD_CONFLICTS above.
        // Commit 6B caps hull salvage at maxHealPerTide (12 live) while keeping T5+ +2 slag-carapace/tide:
        // score dynamically by turret shred tier, hpRatio, and live ARMOR_SALVAGE_MAX_HEAL_PER_TIDE.
        const baseScore =
          turretId === 'ridgebreaker' || turretId === 'ashlance'
            ? hpRatio < 0.75
              ? 76
              : 66
            : turretId === 'ashrain'
              ? hpRatio < 0.6
                ? 48
                : 38
              : hpRatio < 0.7
                ? 56
                : 44;
        const highCapBonus =
          ARMOR_SALVAGE_MAX_HEAL_PER_TIDE > 15
            ? Math.min(10, Math.round((ARMOR_SALVAGE_MAX_HEAL_PER_TIDE - 15) * 0.5))
            : 0;
        return baseScore + highCapBonus;
      }
      case 'tide-split-harvest': {
        const base = turretId === 'ashrain' || turretId === 'cinderlob' ? 72 : 42;
        return ownsClusterCinderlets ? Math.max(12, base - 30) : base;
      }
      case 'chassis-alternating-barrels': {
        // [R104-1 / #675 Commit 6X] Dynamic SSOT scoring with oddShieldDamageMultiplier (live 1.35x) +
        // odd/even parity target switching, respecting #07x#09 MAX_JOINT_CARD_SHIELD_DMG_MULT (1.70x) cap.
        const base = turretId === 'cinderlob' || turretId === 'ashlance' ? 36 : 40;
        const effectiveOddShieldMult = Math.min(
          MAX_JOINT_CARD_SHIELD_DMG_MULT,
          ALTERNATING_ODD_SHIELD_DMG_MULT,
        );
        const marginalShieldGain = ownsColdBore
          ? Math.max(
              0,
              Math.min(
                MAX_JOINT_CARD_SHIELD_DMG_MULT,
                COLD_BORE_COLD_SHIELD_DMG_MULT * ALTERNATING_ODD_SHIELD_DMG_MULT,
              ) /
                Math.max(
                  1,
                  Math.min(MAX_JOINT_CARD_SHIELD_DMG_MULT, COLD_BORE_COLD_SHIELD_DMG_MULT),
                ) -
                1,
            )
          : Math.max(0, effectiveOddShieldMult - 1);
        const shieldBreakBonus = Math.round(marginalShieldGain * 32);
        return Math.max(12, Math.min(72, base + shieldBreakBonus));
      }
      case 'survival-reactive-counterbarrage':
        if (turretId === 'ashlance') return 18;
        return turretId === 'cinderlob' || turretId === 'ridgebreaker' ? 36 : 46;
      case 'survival-recoil-bulwark':
        // [R25-1.3 / R35-6 / R36-5 / R39-4] Commit 4G (5052883) tuned to 0.50s hold / -40% tide-clear heal (0.6x), still a trap without hold-fire repair camping
        return 10;
      case 'tide-blood-surge':
        // [R116-4 / #800 Core Slice BC R2 R88-4] #06 amplifies #41 near-line volatile blasts by 1.46x (26 -> 37.96 HP)
        // while breaking #06's 8% clean-clear wager and stacking enemy speed -> strong bidirectional anti-synergy.
        return ownsVolatileAshfall ? 14 : 40;
      case 'survival-redline-adrenaline': {
        // [R89-3 / R95-5 / #547 Commit 6L] Persistent/high-cap barrier engines (#54/#49/#59/#16/#50) count toward #03
        // effective vitality (hp + barrier) and suppress missing-HP overdrive -> bidirectional anti-synergy.
        let score = turretId === 'ashlance' && ownsVacuumSlipstream ? 26 : 38;
        if (ownsThermalShieldCapacitor) {
          score -= 24;
        }
        if (ownsAegisDischarge) {
          score -= 18;
        }
        if (ownsWeldDroneBay) {
          score -= 18;
        }
        if (ownsPurgeShield) {
          score -= 18;
        }
        if (ownsKineticBulwarkSlam) {
          score -= 12;
        }
        return Math.max(12, score);
      }
      case 'tide-glass-bounty':
        return ownsTrenchBaffle ? 12 : 32;
      case 'chassis-cold-bore-chamber': {
        // [R46-C / R47-D / R89-2 / #547 Commit 6L] Turret exclusions & #22/#25/#26 conflicts return 5 via CARD_EXCLUDED_TURRETS / CARD_CONFLICTS above.
        // Preserve explicit anti-synergy suppression for #02/#04/#22/#24/#26 while scaling cleanly with COLD_BORE_COLD_SHIELD_DMG_MULT and #17/#40 synergies.
        if (ownsKillVent) return 2;
        if (
          ownsRedlineGov ||
          ownsCryoInversion ||
          hasCard(owned, 'chassis-overheat-blast') ||
          hasCard(owned, 'chassis-furnace-overpressure')
        ) {
          return 8;
        }
        if (ownsQuench) {
          return 12;
        }
        const ownsAlternatingBarrels = hasCard(owned, 'chassis-alternating-barrels');
        const coldOwnMult = Math.min(
          MAX_JOINT_CARD_SHIELD_DMG_MULT,
          COLD_BORE_COLD_SHIELD_DMG_MULT,
        );
        const coldMarginalShieldGain =
          ownsAlternatingBarrels && ALTERNATING_ODD_SHIELD_DMG_MULT > 1 + 1e-6
            ? 0.5 * Math.max(0, coldOwnMult - 1) +
              0.5 *
                Math.max(
                  0,
                  Math.min(
                    MAX_JOINT_CARD_SHIELD_DMG_MULT,
                    COLD_BORE_COLD_SHIELD_DMG_MULT * ALTERNATING_ODD_SHIELD_DMG_MULT,
                  ) /
                    Math.max(
                      1,
                      Math.min(MAX_JOINT_CARD_SHIELD_DMG_MULT, ALTERNATING_ODD_SHIELD_DMG_MULT),
                    ) -
                    1,
                )
            : Math.max(0, coldOwnMult - 1);
        const shieldBreakBonus = Math.round(coldMarginalShieldGain * 40);
        // [R118-1 / #826 Commit 7L] Factor in center-pellet coldBoreColdPierceBonus when not capped out by #33
        const basePierceCapNoCold = computePiercingRayCap(turretId, owned, false);
        const coldPierceCapWithCard = computePiercingRayCap(
          turretId,
          owned.concat('chassis-cold-bore-chamber'),
          false,
          undefined,
          true,
        );
        const marginalColdPierceGain = Math.max(0, coldPierceCapWithCard - basePierceCapNoCold);
        const coldPierceBonusPerHit =
          turretId === 'ashrain'
            ? 14
            : turretId === 'ashlance' || turretId === 'ridgebreaker'
              ? 12
              : turretId === 'tidereel' || turretId === 'mawbore'
                ? 10
                : 0;
        const coldPierceScoreBonus = marginalColdPierceGain * coldPierceBonusPerHit;
        let score = 24 + shieldBreakBonus + coldPierceScoreBonus;
        if (hasCard(owned, 'ballistics-shatter-breach-charge')) {
          score += 14;
        }
        if (hasCard(owned, 'tide-armor-salvage-bounty')) {
          score += 10;
        }
        if (ownsPurgeShield || ownsKilnDraftBellows) {
          score -= 14;
        }
        // [R116-2 / #800 Core Slice BC R2 R88-1] Joint #07x#49 cap (1.65x direct, +0.40 shred, solo-#07 shield cap)
        if (ownsAegisDischarge) {
          score -= 16;
        }
        return Math.max(8, Math.min(72, score));
      }
      // Batch 1 expansion cards (3d91855 / 1e36192 / 546bbb8 / 919d0f7 / R44-2 / R44-3 / R47-D)
      case 'chassis-redline-governor': {
        // [R51-2 / R86-1 / R118-2] Q5 Redline cruise (+1 pierce/+15% blast, +4% shred, 0.88x redline heat, 0.70x sub-Redline, ashrain halved);
        // #07 cold-bore conflict & turret exclusions return 5 above; #02 kill-vent is blocked inside Redline (0.0 heat vented + 0.71x cool -> 14);
        // keep quench anti-synergy (18) strictly before ashlance #30 guard (34).
        // #532 R58-SYS-2 synergy: full #54 shield cancels #22 90% forced lock and resets heat to 55% on fast turrets.
        if (ownsKillVent) {
          return 14;
        }
        if (ownsQuench) {
          return 18;
        }
        if (ownsKilnDraftBellows) {
          return 24;
        }
        if (turretId === 'ashlance' && ownsVacuumSlipstream) {
          return 34;
        }
        const baseGov = turretId === 'ashrain' ? 78 : 86;
        const shieldSynergy =
          ownsThermalShieldCapacitor &&
          (turretId === 'ashrain' || turretId === 'ashlance' || turretId === 'tidereel')
            ? 6
            : 0;
        return baseGov + shieldSynergy;
      }
      case 'chassis-gearshift-surge':
        return 78;
      case 'ballistics-skewer-rupture':
        // [R51-2] Q5 tuned to 0.72x direct tax, 0% shred, 1.00x range; still high value on piercing beams
        return (turretId === 'ashlance' || turretId === 'ridgebreaker' ? 86 : 70) - directTaxPenalty;
      case 'ballistics-guardrail-bankshot':
        // [R32-3] Direct-aiming bot does not intentionally bank off guardrails; avoid 0.84x unbanked direct tax
        return Math.max(5, 14 - directTaxPenalty);
      case 'ballistics-overkill-concussion':
        return (
          (turretId === 'ridgebreaker' || turretId === 'mawbore' ? 74 : 68) - directTaxPenalty
        );
      case 'ballistics-ember-detonator':
        // [R32-3] Zero-overheat bot does not pause 30 ticks (0.50s) to trigger full detonation; avoid 0.80x direct tax
        return Math.max(8, 28 - directTaxPenalty);
      case 'ballistics-arc-conductor': {
        const chokeSynergy =
          turretId === 'mawbore' && hasCard(owned, 'chassis-choke-bore-sabot') ? 4 : 0;
        return 84 + chokeSynergy - directTaxPenalty;
      }
      case 'survival-aegis-discharge': {
        // [R95-5 / R106-1 / R116-2] Reciprocal anti-synergy with #03 redline-adrenaline (14..36 persistent shield suppresses
        // missing-HP overdrive), #52 trench-baffle (1.45x ranged shreds barrier before absorption, and empty-shield
        // 1.16x stacks to 1.682x ranged vulnerability while 0.72x melee DR only applies after barrier breaks),
        // and #07 cold-bore-chamber (#800 Core Slice BC R2 R88-1 joint cap: 1.65x direct, +0.40 shred, solo-#07 shield cap).
        const base =
          (hpRatio < 0.75 ? 80 : 64) -
          (ownsRedlineAdrenaline ? 22 : 0) -
          (ownsTrenchBaffle ? 28 : 0) -
          (ownsColdBore ? 18 : 0);
        return Math.max(12, base - directTaxPenalty);
      }
      case 'chassis-shoulder-autocannon':
        if (turretId === 'ashlance' && ownsVacuumSlipstream) {
          return 34;
        }
        // Tactical bot cruises Tier 0 for 25-50% of combat, maximizing cover-fire uptime
        return 84;
      case 'ballistics-arc-pylon-beacon': {
        // [R102-2 / #658] Conservative max(distToPylon, distToTarget) + 213.4px inverse-cubic taper moderates
        // bare mawbore #56 (58), while #32 choke-bore shifts knee to 334.65px and lifts mawbore #56 to 72.
        const base =
          turretId === 'mawbore'
            ? hasCard(owned, 'chassis-choke-bore-sabot')
              ? 72
              : 58
            : 68;
        return base - directTaxPenalty;
      }
      // Batch 2A expansion cards (546bbb8 / B2A-1 / R33-2 / R33-3 / R34-1D / R34-1E / R36-5 / R42-3 / R44-2 / R44-3 / R47-D)
      case 'chassis-quench-discharge': {
        // Quench instant vent dumps dynamic 10-22 heat out of Redline (anti-synergy with #22) and disarms #16;
        // also useless under #26 cryo-inversion ([10%, 30%] never reaches >=60% trigger) and #07 cold-bore (<=28% never reaches >=60%).
        if (ownsRedlineGov || ownsCryoInversion || ownsColdBore) return 12;
        if (turretId === 'ashlance' || turretId === 'ashrain' || turretId === 'tidereel') {
          return ownsPurgeShield ? 24 : 34;
        }
        return ownsPurgeShield ? 44 : 68;
      }
      case 'ballistics-casing-bypass': {
        // [R33-3 / R34-1D / R36-5 / R41-A3 / R44-3 / R47-D / R51-2 / R54-2] Turret exclusions & #17 conflict enforced above;
        // Commit Q7 R2 live SSOT: 48% regular shield bypass (halved to 24%*(1-DR) vs tower shields) + 25% heavy armor shred
        // on high-throttle (T2+) / pierced shots, 0.90x unshielded tax.
        const base =
          turretId === 'ashlance' || turretId === 'ridgebreaker'
            ? 78
            : turretId === 'tidereel'
              ? 70
              : 48;
        return base - directTaxPenalty;
      }
      case 'ballistics-scorch-fuel-air':
        // [R34-1E / R44-3 / R86-1] Non-cinderlob turrets only unlock #37 via #36 (30t pause) or #57 (passive stakes without aim telemetry)
        return turretId === 'cinderlob' ? 88 : 12;
      case 'ballistics-pain-shackle':
        // [b8aa912 / R42-3 / R44-2 / R47-D] Turret exclusions enforced via CARD_EXCLUDED_TURRETS above; avoid stacking 1.12x heat onto #30 on ashlance
        if (turretId === 'ashlance' && ownsVacuumSlipstream) {
          return Math.max(8, 34 - directTaxPenalty);
        }
        return (turretId === 'ashrain' || turretId === 'tidereel' ? 80 : 70) - directTaxPenalty;
      case 'survival-kinetic-bulwark-slam': {
        // [R51-2 / R95-5 / R106-1 / R109-5] Q5 tuned barrier 26->18 EHP; retains strong frontline slam survival value,
        // with reciprocal anti-synergy when #03 redline-adrenaline, #52 trench-baffle (1.45x ranged before
        // barrier, 0.72x melee DR only after barrier breaks), or global-zero-KB #11/#30 (wipes slam KB to 0px) is owned.
        const base =
          (hpRatio < 0.75 ? 84 : 76) -
          (ownsRedlineAdrenaline ? 18 : 0) -
          (ownsTrenchBaffle ? 28 : 0) -
          (ownsGravityTether || ownsVacuumSlipstream ? 28 : 0);
        return Math.max(12, base - directTaxPenalty);
      }
      // Batch 2B expansion cards ([R43-3 / R44-2 / R44-3 / R47-D / R109-5] dynamic SSOT excludedTurrets, bidirectional #30 guard, #38/#57 calibration)
      case 'chassis-furnace-overpressure':
        // Zero-overheat tactical bot never triggers overheat stacks; align with #04 chassis-overheat-blast (10)
        return 10;
      case 'ballistics-vacuum-slipstream': {
        // [R109-5] #30 sets global vacuumKnockbackMult=0, wiping #50 kinetic-bulwark-slam knockback to 0px.
        let score = 72;
        if (turretId === 'ashlance' && ashlanceHeatPressureCount >= 1) {
          score = 34;
        } else if (turretId === 'tidereel' && ashlanceHeatPressureCount >= 2) {
          score = 36;
        }
        if (ownsKineticBulwarkSlam) {
          score -= 26;
        }
        return Math.max(12, score);
      }
      case 'ballistics-resonance-crater':
        // [R44-3 / R47-D] Without local shot-anchor discipline, bot sweeps globally and eats 79%-88% off-anchor 0.82x tax; align with #36
        if (ownsTwinBeamFilament) {
          return 10;
        }
        return Math.max(8, 28 - directTaxPenalty);
      case 'ballistics-capacitor-strike':
        return turretId === 'ashrain' || turretId === 'tidereel' ? 82 : 74;
      case 'ballistics-slag-mine-stake': {
        // [R44-3 / R47-A / R47-D / R102-2 #653] Without deployable-stake telemetry to manually empower mines (98 dmg + burn),
        // passive proximity value is moderate; #11 gravity-tether wipes empowered stake knockback to 0.
        let score = turretId === 'mawbore' ? 56 : 42;
        if (hasCard(owned, 'ballistics-gravity-tether')) {
          score -= 16;
        }
        return Math.max(8, score - directTaxPenalty);
      }
      // Batch 3A expansion cards ([R49-2] explicit scoring, synergy & anti-synergy calibration)
      case 'chassis-cryo-inversion-core': {
        // #22/#07/#04/#24/#25/#16/#23 conflicts return 5 via CARD_CONFLICTS above (Commit Q9); retain fallback guard for synthetic overrides
        // [R118-2 / #819 R90-2] #26 blocks #02 kill-vent inside/into Cryo Redline (<=35%), leaving #02 with 0.0 heat vented
        // and a permanent 0.71x passive cooling tax (-29% cool rate) -> strong anti-synergy (12).
        if (ownsKillVent) {
          return 12;
        }
        if (ownsQuench || ownsPurgeShield) {
          return 28;
        }
        if (ownsKilnDraftBellows) {
          return 24;
        }
        const base =
          turretId === 'ashrain' || turretId === 'ashlance' || turretId === 'tidereel' ? 84 : 80;
        return ownsGearshiftSurge ? base + 4 : base;
      }
      case 'ballistics-terminal-execution': {
        // [R54-2 / R109-2 / #730 Core Slice AQ R2] Exclusions (ashrain/cinderlob/mawbore) & conflicts (#44/#59)
        // enforced via CARD_EXCLUDED_TURRETS / CARD_CONFLICTS above; Commit Q7 R2 preserves 50% non-terminal crit
        // chance (no longer 0%), so #39 crit-mult cap clash is moderated (-8 vs old -16). Under #730 R79-1,
        // #12 farPierceBonus preserves the primary #33 terminal crit and adds normal far follow-through pierce
        // (single non-kill terminal crit), keeping a modest positive synergy (+4, not double-terminal inflated).
        if (ownsCapacitorStrike || ownsWeldDroneBay) {
          return 10;
        }
        let score = turretId === 'ridgebreaker' || turretId === 'ashlance' ? 84 : 78;
        if (ownsRedlineGov) score += 6;
        if (ownsSniperHorizon || ownsSkewerRupture || ownsSplitHarvest) score += 4;
        if (ownsClusterCinderlets) score -= 8;
        return Math.min(94, score);
      }
      case 'ballistics-cluster-cinderlets': {
        // [R51-4 / R52-6 / R54-2] Conflicts (#44/#59) enforced via CARD_CONFLICTS above; Q5 real stepSim proves
        // ashlance gains +24.9%..+38.2% DPS (72) while cinderlob stack decay yields -0.5%..-1.6% net DPS (26);
        // Commit Q7 R2 preserves 50% non-terminal crit on #33, moderating the #33+#39 penalty (-10 vs old -18).
        if (ownsCapacitorStrike || ownsWeldDroneBay) {
          return 10;
        }
        let score: number;
        if (turretId === 'ashrain') score = 84;
        else if (turretId === 'mawbore') score = 80;
        else if (turretId === 'tidereel') score = 78;
        else if (turretId === 'ashlance') score = 72;
        else if (turretId === 'ridgebreaker') score = 32;
        else score = 26; // cinderlob slow mortar cadence suffers stack decay
        if (ownsSplitHarvest) score -= 42;
        if (ownsKilnDraftBellows) score -= 46;
        if (ownsTerminalExecution) score -= 10;
        return Math.max(12, score);
      }
      case 'survival-trench-baffle': {
        // [R106-1] Strong anti-melee/thorns survival card; heavily penalized with #20 tide-glass-bounty
        // (1.45*1.25=1.8125x ranged taken), #41 tide-storm-pylon-surge (+3 extra spitters/tide into 1.45x
        // ranged vulnerability), and barrier engines (#16/#49/#50/#54/#59/#60: 1.45x ranged shreds
        // ventBarrierHp BEFORE absorption, #49 empty-shield 1.16x stacks to 1.682x ranged vulnerability,
        // and 0.72x melee DR only applies AFTER barrier breaks).
        if (ownsGlassBounty) {
          return 18;
        }
        let base =
          turretId === 'mawbore'
            ? 78
            : turretId === 'ashrain' || turretId === 'tidereel'
              ? 72
              : turretId === 'cinderlob'
                ? 66
                : 60;
        if (ownsStormPylonSurge) {
          base -= 26;
        }
        if (ownsBarrierEngine) {
          base -= 28;
        }
        return Math.max(18, hpRatio < 0.75 ? base + 12 : base);
      }
      case 'survival-weld-drone-bay': {
        // [R51-2 / Commit Q9 / R106-1] Hard SSOT conflicts (#16/#49/#50/#44/#39/#33/#19/#12/#21) return 5 via CARD_CONFLICTS above;
        // retain fallback guards if synthetic test overrides cardConflicts.
        // Commit Q9 lowered barrierCap 32 -> 24; scale base sustain slightly with live WELD_DRONE_BARRIER_CAP.
        if (ownsCapacitorStrike || ownsSplitHarvest || ownsTerminalExecution || ownsClusterCinderlets) {
          return 10;
        }
        const capDelta = Math.round(clamp((WELD_DRONE_BARRIER_CAP - 24) * 0.25, -8, 8));
        const t0FriendlyBase =
          (turretId === 'cinderlob' ||
          turretId === 'ridgebreaker' ||
          turretId === 'mawbore' ||
          turretId === 'tidereel'
            ? 70
            : 64) + capDelta;
        let score = t0FriendlyBase + (hpRatio < 0.75 ? 16 : 0) + (ownsCryoInversion ? 6 : 0);
        if (ownsSniperHorizon || ownsGearshiftSurge) {
          score -= 44;
        }
        if (ownsRedlineAdrenaline) {
          score -= 24;
        }
        if (ownsTrenchBaffle) {
          score -= 28;
        }
        return Math.max(14, score);
      }
      // Batch 3B expansion cards ([R51-1 / R54-2] Commit Q7 R2 explicit scoring, synergy & anti-synergy calibration)
      case 'chassis-slag-bleed-cooler': {
        // Hard conflicts (#04/#24/#26/#22/#07 in Q7 R2) enforced via CARD_CONFLICTS above; keep fallback guards for synthetic overrides
        if (ownsCryoInversion || ownsColdBore) {
          return 22;
        }
        let score =
          turretId === 'ashrain' ||
          turretId === 'ashlance' ||
          turretId === 'tidereel' ||
          turretId === 'mawbore'
            ? 66
            : 58;
        if (ownsSlagContagion) score += 6;
        if (ownsRedlineGov) score -= 10;
        if (ownsKillVent) {
          score = Math.min(24, score - 34);
        }
        return Math.max(18, score);
      }
      case 'chassis-choke-bore-sabot': {
        // Turret exclusions (ridgebreaker/ashlance/cinderlob/tidereel) & #08 conflict (Q7 R2) enforced above;
        // huge optimal-range & spread upgrade on mawbore (86), strong precision upgrade on ashrain (76).
        const base = turretId === 'mawbore' ? 86 : 76;
        return ownsChargeCapacitor ? Math.max(24, base - 14) : base;
      }
      case 'ballistics-slag-contagion': {
        // Requires build status enablers (native cinderlob burn or #11/#23/#25/#28/#36/#40/#46/#57, matching src/sim/upgrades.ts SSOT) to offset 0.85x clean tax
        if (!hasStatusEnabler) {
          return Math.max(12, 24 - directTaxPenalty);
        }
        const base = turretId === 'cinderlob' ? 84 : 76;
        return Math.max(12, base - directTaxPenalty);
      }
      case 'ballistics-shred-resonance': {
        // High-hardness (>=0.40) / shielded armor-shred arc resonance; scales with shred turrets & tide >= 5
        let base =
          turretId === 'ashlance' || turretId === 'ridgebreaker' || turretId === 'tidereel'
            ? 78
            : turretId === 'mawbore' || turretId === 'cinderlob'
              ? 72
              : 68;
        if (tide >= 8) base += 6;
        else if (tide < 5) base -= 14;
        if (ownsSlagContagion) base += 4;
        if (turretId === 'mawbore' && hasCard(owned, 'chassis-choke-bore-sabot')) base += 4;
        return Math.max(12, base - directTaxPenalty);
      }
      case 'survival-emergency-bulkhead': {
        // Last-stand cheat-death (1 HP + 2.2s invuln + 1.25x FR boost, -15% maxHP, 0.65x post-trigger cool)
        let score = hpRatio < 0.65 ? 82 : hpRatio < 0.85 ? 70 : 58;
        if (tide >= 10) score += 6;
        if (hasCard(owned, 'survival-redline-adrenaline')) score += 8;
        if (ownsKillVent) score -= 10;
        return Math.max(20, score);
      }
      // Batch 4B-1 / 4B-2 / 4A-1 expansion cards (50 -> 60 readiness)
      case 'tide-volatile-ashfall': {
        // Excluded on mawbore via CARD_EXCLUDED_TURRETS above; strong on long-range turrets that detonate volatiles >150u safely
        // [R116-4 / #800 Core Slice BC R2 R88-4] #06 blood-surge amplifies near-line volatile blast by 1.46x (26 -> 37.96 HP)
        // and shatters #06's 8% clean-clear wager -> strong bidirectional anti-synergy (-36).
        let score =
          turretId === 'ashlance' || turretId === 'ridgebreaker'
            ? 74
            : turretId === 'ashrain' || turretId === 'tidereel'
              ? 68
              : 64;
        if (
          ownsSniperHorizon ||
          ownsGravityBarricadeRig ||
          hasCard(owned, 'survival-ablative-plates') ||
          hasCard(owned, 'ballistics-gravity-tether')
        ) {
          score += 6;
        }
        if (ownsBloodSurge) score -= 36;
        if (ownsGlassBounty) score -= 28;
        if (hpRatio < 0.6) score -= 14;
        return Math.max(16, score);
      }
      case 'tide-storm-pylon-surge': {
        // Excluded on mawbore via CARD_EXCLUDED_TURRETS above; +3 spitters/tide -> 3-hop storm chain + 6 heat vent on spitter/escort kill
        // [R116-3 / #799 Core Slice BB R2 R87-1] #48 shares #02's killHeatRefundBudget (9.2/s cap), so owning #02 yields
        // diminishing heat-vent returns (-6) instead of additive synergy (+6).
        let score =
          turretId === 'ashrain' || turretId === 'ashlance' || turretId === 'ridgebreaker'
            ? 78
            : turretId === 'tidereel'
              ? 74
              : 60;
        if (ownsSniperHorizon || hasCard(owned, 'ballistics-arc-conductor')) {
          score += 6;
        }
        if (ownsKillVent) score -= 6;
        if (ownsTrenchBaffle) score -= 34;
        if (ownsGlassBounty) score -= 18;
        return Math.max(16, score);
      }
      case 'survival-thermal-shield-capacitor': {
        // Hard conflicts (#04/#16/#24/#26/#49/#50/#51/#59) enforced via CARD_CONFLICTS above; 30 tide-start shield + periodic recharge, 0.82x cooling
        // [R86-1 / #532 R58-SYS-2 / R106-1] Moderate synergy bonus on fast turrets eligible for #22 redline-governor (full shield cancels 90% lock -> 55% heat);
        // reciprocal anti-synergy with #52 trench-baffle (1.45x ranged shreds barrier before absorption; 0.72x melee DR only applies after barrier breaks).
        let score = hpRatio < 0.75 ? 78 : 66;
        if (turretId === 'ashrain' || turretId === 'ashlance') score += 4;
        if (
          ownsRedlineGov &&
          (turretId === 'ashrain' || turretId === 'ashlance' || turretId === 'tidereel')
        ) {
          score += 10;
        }
        if (ownsGearshiftSurge || hasCard(owned, 'survival-ablative-plates')) {
          score += 4;
        }
        if (ownsTrenchBaffle) score -= 28;
        if (ownsKillVent) score -= 14;
        if (ownsKilnDraftBellows) score -= 16;
        if (ownsColdBore) score -= 12;
        if (ownsRedlineAdrenaline) score -= 32;
        return Math.max(20, Math.min(92, score));
      }
      case 'chassis-thermal-sink-tower': {
        // Hard conflicts (#26/#04) enforced via CARD_CONFLICTS above; -15% maxHeat, deploys sink tower at >=72% heat (+1.2/+0.6 cool/s + burn aura)
        // [R93-4 / #582 R66-4] #02 kill-vent 0.66x passive cool cuts #58 flat cooling by -34% -> penalty (-10), not bonus.
        let score =
          turretId === 'ashrain' || turretId === 'ashlance' || turretId === 'tidereel'
            ? 74
            : turretId === 'mawbore' || turretId === 'ridgebreaker'
              ? 64
              : 44;
        if (
          ownsGearshiftSurge ||
          ownsGravityBarricadeRig ||
          hasCard(owned, 'ballistics-gravity-tether')
        ) {
          score += 6;
        }
        if (ownsKillVent) score -= 10;
        if (ownsColdBore) score -= 42;
        if (ownsRedlineGov) score -= 18;
        if (ownsChargeCapacitor) score -= turretId === 'mawbore' ? 46 : 16;
        return Math.max(14, score);
      }
      case 'tide-gravity-barricade-rig': {
        // Excluded on mawbore via CARD_EXCLUDED_TURRETS above; 2 mid-road funnel/slow barricades, huge value for pierce/blast/status builds
        let score =
          turretId === 'ashlance' ||
          turretId === 'ridgebreaker' ||
          turretId === 'cinderlob' ||
          turretId === 'tidereel'
            ? 82
            : 72;
        if (
          ownsSkewerRupture ||
          ownsSlagContagion ||
          hasCard(owned, 'ballistics-overkill-concussion') ||
          hasCard(owned, 'ballistics-slag-mine-stake')
        ) {
          score += 6;
        }
        return Math.min(92, score);
      }
      case 'tide-kiln-draft-bellows': {
        // High-risk thermal card (+forcedHeatPerSec ambient wind +5% speed, +burn +0.90 crit mult); strong anti-synergy with #22/#26/#07
        if (ownsRedlineGov || ownsCryoInversion || ownsColdBore) {
          return 18;
        }
        let score =
          turretId === 'ashrain' || turretId === 'ashlance' || turretId === 'ridgebreaker'
            ? 68
            : turretId === 'tidereel'
              ? 62
              : 54;
        if (ownsSlagContagion || ownsSniperHorizon || ownsSplitHarvest) score += 8;
        if (ownsKillVent || ownsThermalShieldCapacitor) score -= 16;
        if (ownsClusterCinderlets) score -= 36;
        if (ownsCapacitorStrike || ownsWeldDroneBay) score -= 14;
        return Math.max(16, score);
      }
      case 'tide-rail-corridor-protocol': {
        // Conflict with #18 tide-narrow-choke enforced via CARD_CONFLICTS above; dual-rail compression favors piercing/blast beams
        let score =
          turretId === 'ashlance' || turretId === 'ridgebreaker'
            ? 80
            : turretId === 'cinderlob' || turretId === 'tidereel'
              ? 74
              : turretId === 'mawbore'
                ? 66
                : 56;
        if (
          ownsSkewerRupture ||
          ownsVacuumSlipstream ||
          ownsTerminalExecution ||
          hasCard(owned, 'chassis-choke-bore-sabot')
        ) {
          score += turretId === 'ashrain' ? 12 : 6;
        }
        return Math.min(90, score);
      }
      case 'ballistics-shatter-breach-charge': {
        // Conflict with #31 ballistics-casing-bypass enforced via CARD_CONFLICTS above; rear 210u/70deg cone blast on shield break
        let score =
          turretId === 'ridgebreaker' || turretId === 'ashlance' || turretId === 'tidereel'
            ? 76
            : turretId === 'cinderlob' || turretId === 'mawbore'
              ? 70
              : 66;
        if (tide >= 8) score += 6;
        else if (tide < 5) score -= 14;
        if (
          ownsShredResonance ||
          ownsColdBore ||
          hasCard(owned, 'tide-armor-salvage-bounty') ||
          hasCard(owned, 'ballistics-overkill-concussion')
        ) {
          score += 8;
        }
        if (hasCard(owned, 'ballistics-gravity-tether')) {
          score -= 18;
        }
        return Math.max(20, Math.min(92, score));
      }
      case 'chassis-twin-beam-filament': {
        // Excluded on ashrain via CARD_EXCLUDED_TURRETS above; alternating hits 40-220u spin filament, <40u same-spot 80% tax.
        // Anti-synergy with slow cinderlob per @tide-sys [R53-3] and direct opposite of #38 resonance-crater.
        // [R102-2 / #654] Multi-pellet aim-ray anchoring makes mawbore & #01 trifurcate cleanly anchor #47.
        if (turretId === 'cinderlob') {
          return 18;
        }
        let score = turretId === 'ashlance' ? 72 : turretId === 'mawbore' ? 62 : 58;
        if (ownsTrifurcate) {
          score += 4;
        }
        if (
          ownsSlagContagion ||
          ownsCapacitorStrike ||
          hasCard(owned, 'ballistics-gravity-tether')
        ) {
          score += 8;
        }
        if (hasCard(owned, 'ballistics-resonance-crater')) {
          score -= 28;
        }
        return Math.max(10, score - directTaxPenalty);
      }
      case 'survival-slag-plate-converter': {
        // [R106-1] Hard conflicts (#16/#49/#50/#54/#59/#03/#26) enforced via CARD_CONFLICTS above; converts tide/card heals 1.8x to cross-tide barrier + 6% shielded cooling;
        // reciprocal anti-synergy with #52 trench-baffle (1.45x ranged shreds barrier before absorption; 0.72x melee DR only applies after barrier breaks).
        let score = hpRatio >= 0.7 ? 78 : hpRatio >= 0.45 ? 62 : 34;
        if (
          hasCard(owned, 'tide-armor-salvage-bounty') ||
          hasCard(owned, 'survival-ablative-plates')
        ) {
          score += 8;
        }
        if (ownsRedlineGov) score -= 10;
        if (ownsTrenchBaffle) score -= 28;
        return Math.max(16, score);
      }
      default:
        return 50;
      }
    })();
    return triggersRedlineSingularity ? Math.min(rawRuleScore, 26) : rawRuleScore;
  }

  function selectUpgradeChoiceIndex(
    policy: BotPolicyName,
    turretId: string,
    choices: readonly TelemetryUpgradeChoice[],
    context: BotUpgradeContext,
  ): number {
    if (!Array.isArray(choices) || choices.length === 0) {
      return 0;
    }
    if (policy === 'dumb') {
      return 0;
    }
    let bestIdx = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < choices.length; i += 1) {
      const choice = choices[i];
      if (!choice) {
        continue;
      }
      const score = scoreUpgradeChoice(turretId, choice, context);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  return {
    CONSTANTS: {
      TURRET_X,
      TURRET_Y,
      WORLD_WIDTH,
      WORLD_HEIGHT,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      BOSS_ENGAGE_Y,
      MAX_AIM_Y,
    },
    CARD_CONSTANTS: {
      adrenalineFireRatePer10PctMissing: ADRENALINE_FR_SCALE / 10,
      adrenalineHeatPer10PctMissing: ADRENALINE_HEAT_SCALE / 10,
      chargeCapacitorFireRateMult: CHARGE_CAP_FR_MULT,
      chargeCapacitorHeatMult: CHARGE_CAP_HEAT_MULT,
      chargeCapacitorPierceBonus: CHARGE_CAP_PIERCE_BONUS,
      glassBountySpeedMult: GLASS_BOUNTY_SPEED_MULT,
      sniperFarWorldPx: SNIPER_FAR_WORLD_PX,
      sniperFarPierceBonus: SNIPER_FAR_PIERCE_BONUS,
      quenchCoolFireRateMult: QUENCH_COOL_FR_MULT,
      quenchCooldownTicks: QUENCH_COOLDOWN_TICKS,
      quenchRecoveryTicks: QUENCH_RECOVERY_TICKS,
      quenchRangePx: QUENCH_RANGE_PX,
      quenchConeHalfAngleDeg: QUENCH_CONE_HALF_ANGLE_DEG,
      fuelAirHeatMult: FUEL_AIR_HEAT_MULT,
      fuelAirBlastRadiusMult: FUEL_AIR_BLAST_MULT,
      feedServoFireRateBonus: FEED_SERVO_FR_BONUS,
      feedServoHeatMult: FEED_SERVO_HEAT_MULT,
      killVentPassiveCoolMult: KILL_VENT_COOL_MULT,
      coolingFinsCoolRateBonus: COOLING_FINS_COOL_BONUS,
      trifurcateDamageMult: TRIFURCATE_DMG_MULT,
      trifurcatePierceDelta: TRIFURCATE_PIERCE_DELTA,
      trifurcateSpreadAddDeg: TRIFURCATE_SPREAD_ADD_DEG,
      slagMineMortarFuseAddSec: SLAG_MINE_MORTAR_FUSE_ADD_SEC,
      vacuumSlipstreamHeatMult: VACUUM_SLIPSTREAM_HEAT_MULT,
      coldBoreColdThreshold: COLD_BORE_COLD_THRESHOLD,
      coldBoreHotThreshold: COLD_BORE_HOT_THRESHOLD,
      coldBorePassiveCoolMult: COLD_BORE_PASSIVE_COOL_MULT,
      coldBoreColdShieldDamageMult: COLD_BORE_COLD_SHIELD_DMG_MULT,
      coldBoreColdPierceBonus: COLD_BORE_COLD_PIERCE_BONUS,
      aegisShieldCost: AEGIS_SHIELD_COST,
      aegisMinMaxBarrier: AEGIS_MIN_MAX_BARRIER,
      bulwarkActiveVentHoldSec: BULWARK_ACTIVE_VENT_HOLD_SEC,
      bulwarkActiveVentBarrierCost: BULWARK_ACTIVE_VENT_BARRIER_COST,
      bulwarkActiveVentMinBarrier: BULWARK_ACTIVE_VENT_MIN_BARRIER,
      bulwarkCooldownSec: BULWARK_COOLDOWN_SEC,
      bulwarkSlamRadiusRoadUnits: BULWARK_SLAM_RADIUS_ROAD_UNITS,
      bulwarkMinMaxBarrier: BULWARK_MIN_MAX_BARRIER,
      bulwarkMaxRebuildPerTide: BULWARK_MAX_REBUILD_PER_TIDE,
      cryoLowRedlineMinRatio: CRYO_LOW_REDLINE_MIN_RATIO,
      cryoLowRedlineMaxRatio: CRYO_LOW_REDLINE_MAX_RATIO,
      cryoColdFireRateMult: CRYO_COLD_FIRE_RATE_MULT,
      cryoHotPenaltyStartRatio: CRYO_HOT_PENALTY_START_RATIO,
      cryoHotPenaltyPer10Pct: CRYO_HOT_PENALTY_PER_10_PCT,
      cryoHotFireRateFloor: CRYO_HOT_FIRE_RATE_FLOOR,
      cryoPassiveCoolMult: CRYO_PASSIVE_COOL_MULT,
      weldDroneBarrierCap: WELD_DRONE_BARRIER_CAP,
      weldDroneMaxBarrierPerTide: WELD_DRONE_MAX_BARRIER_PER_TIDE,
      weldDroneMaxHullRepairPerTide: WELD_DRONE_MAX_HULL_REPAIR_PER_TIDE,
      slagBleedCeaseFireDelaySec: SLAG_BLEED_CEASE_FIRE_DELAY_SEC,
      slagBleedBandDepthRoadUnits: SLAG_BLEED_BAND_DEPTH_ROAD_UNITS,
      slagBleedFiringCoolMult: SLAG_BLEED_FIRING_COOL_MULT,
      slagBleedVentingCoolMult: SLAG_BLEED_VENTING_COOL_MULT,
      chokeBoreFireRateMult: CHOKE_BORE_FR_MULT,
      chokeBoreHeatPerShotMult: CHOKE_BORE_HEAT_MULT,
      chokeBoreOptimalRangeMinRoadUnits: CHOKE_BORE_OPT_RANGE_ROAD_UNITS,
      chokeBorePierceBonus: CHOKE_BORE_PIERCE_BONUS,
      terminalInitialPierceDelta: TERMINAL_INITIAL_PIERCE_DELTA,
      terminalMaxStartingPierceLeft: TERMINAL_MAX_STARTING_PIERCE_LEFT,
      terminalKillPierceRefund: TERMINAL_KILL_PIERCE_REFUND,
      terminalMaxRefundsPerProjectile: TERMINAL_MAX_REFUNDS_PER_PROJECTILE,
      emergencyBulkheadPostTriggerCoolMult: EMERGENCY_BULKHEAD_POST_COOL_MULT,
      emergencyBulkheadFireRateBoostMult: EMERGENCY_BULKHEAD_FR_BOOST_MULT,
      casingBypassShieldRatio: CASING_BYPASS_SHIELD_RATIO,
      casingBypassHeatMult: CASING_BYPASS_HEAT_MULT,
      scorchWakeSpeedMult: SCORCH_WAKE_SPEED_MULT,
      scorchWakeBreachHeat: SCORCH_WAKE_BREACH_HEAT,
      scorchWakeNearDeathHeat: SCORCH_WAKE_NEAR_DEATH_HEAT,
      scorchWakeNearDeathMinY: SCORCH_WAKE_NEAR_DEATH_MIN_Y,
      surgeSpeedMult: SURGE_SPEED_MULT,
      gravityTetherSlowMult: GRAVITY_TETHER_SLOW_MULT,
      armorSalvageMaxHealPerTide: ARMOR_SALVAGE_MAX_HEAL_PER_TIDE,
      kilnDraftForcedHeatPerSec: KILN_DRAFT_FORCED_HEAT_PER_SEC,
      kilnDraftEnemySpeedMult: KILN_DRAFT_ENEMY_SPEED_MULT,
      kilnDraftIntervalSec: KILN_DRAFT_INTERVAL_SEC,
      kilnDraftDurationSec: KILN_DRAFT_DURATION_SEC,
      thermalShieldPassiveCoolMult: THERMAL_SHIELD_PASSIVE_COOL_MULT,
      slagPlateShieldedCoolMult: SLAG_PLATE_SHIELDED_COOL_MULT,
      thermalSinkDeployThresholdRatio: THERMAL_SINK_DEPLOY_THRESHOLD_RATIO,
      volatileAshfallSafeDistRoadUnits: VOLATILE_ASHFALL_SAFE_DIST_ROAD_UNITS,
      volatileAshfallSpeedMult: VOLATILE_ASHFALL_SPEED_MULT,
      stormPylonSpitterRangeBonusRoadUnits: STORM_PYLON_SPITTER_RANGE_BONUS_ROAD_UNITS,
      cinderlobBlastRadius: CINDERLOB_BLAST_RADIUS,
      mawboreOptimalRangeMax: MAWBORE_OPT_RANGE_MAX_PX,
      shoulderAutocannonFireRateMult: SHOULDER_AUTOCANNON_FR_MULT,
      shoulderAutocannonHeatMult: SHOULDER_AUTOCANNON_HEAT_MULT,
      thermalSinkMaxHeatMultiplier: THERMAL_SINK_MAX_HEAT_MULT,
      filamentMinDistRoadUnits: FILAMENT_MIN_DIST_ROAD_UNITS,
      filamentMaxDistRoadUnits: FILAMENT_MAX_DIST_ROAD_UNITS,
      filamentWindowSec: FILAMENT_WINDOW_SEC,
      filamentCorridorBasePx: FILAMENT_CORRIDOR_BASE_PX,
      railCorridorLeftX: RAIL_CORRIDOR_LEFT_X,
      railCorridorRightX: RAIL_CORRIDOR_RIGHT_X,
      railCorridorMutualYBandPx: RAIL_CORRIDOR_MUTUAL_Y_BAND_PX,
      shatterBreachConeLengthPx: SHATTER_BREACH_CONE_LENGTH_PX,
      shatterBreachConeHalfAngleDeg: SHATTER_BREACH_CONE_HALF_ANGLE_DEG,
      narrowChokeSpawnWidthMult: NARROW_CHOKE_SPAWN_WIDTH_MULT,
      narrowChokeEnemyHpMult: NARROW_CHOKE_ENEMY_HP_MULT,
      slagCoatingArmorShredBonus: SLAG_COATING_ARMOR_SHRED_BONUS,
      coldBoreArmorShredBonus: COLD_BORE_ARMOR_SHRED_BONUS,
      casingBypassHeavyShredBonus: CASING_BYPASS_HEAVY_SHRED_BONUS,
      alternatingOddArmorShredBonus: ALTERNATING_ODD_ARMOR_SHRED_BONUS,
      alternatingEvenArmorShredMult: ALTERNATING_EVEN_ARMOR_SHRED_MULT,
      alternatingOddShieldDamageMult: ALTERNATING_ODD_SHIELD_DMG_MULT,
      maxJointCardShieldDamageMult: MAX_JOINT_CARD_SHIELD_DMG_MULT,
      corpseShrapnelRadius: CORPSE_SHRAPNEL_RADIUS,
      corpseShrapnelMaxHpRatio: CORPSE_SHRAPNEL_MAX_HP_RATIO,
      corpseShrapnelHealthyThreshold: CORPSE_SHRAPNEL_HEALTHY_THRESHOLD,
      corpseShrapnelHealthyDamageMult: CORPSE_SHRAPNEL_HEALTHY_DAMAGE_MULT,
      turretBaseHeatPerShot: BASE_HEAT_PER_SHOT,
      turretBaseFireRate: BASE_FIRE_RATE,
      turretBaseCoolRate: BASE_COOL_RATE,
      turretBaseArmorShred: BASE_ARMOR_SHRED,
      turretBasePierceArmorShredRamp: BASE_PIERCE_ARMOR_SHRED_RAMP,
      turretBaseRange: BASE_RANGE,
      tidebringerPhaseHpThresholdRatios: TIDEBRINGER_PHASE_HP_THRESHOLD_RATIOS,
      cardConflicts: CARD_CONFLICTS,
      cardExcludedTurrets: CARD_EXCLUDED_TURRETS,
    },
    COLD_BORE_CONSTANTS: {
      coldBoreColdThreshold: COLD_BORE_COLD_THRESHOLD,
      coldBoreHotThreshold: COLD_BORE_HOT_THRESHOLD,
      coldBorePassiveCoolMult: COLD_BORE_PASSIVE_COOL_MULT,
      coldBoreColdPierceBonus: COLD_BORE_COLD_PIERCE_BONUS,
    },
    KNOWN_RULE_CARD_IDS,
    KNOWN_TUNING_IDS,
    KNOWN_ASHLING_IDS,
    BASE_HEAT_PER_SHOT,
    BASE_FIRE_RATE,
    BASE_COOL_RATE,
    TIER_HEAT_MULT,
    TIER_RATE_MULT,
    getPolicyVersion,
    createControllerState,
    isEngageableAsher,
    estimateAsherWorldSpeed,
    resolveAsherStopY,
    computeEffectiveFireRate,
    computeEffectiveHeatPerShot,
    computeSafeCeiling,
    computePiercingRayCap,
    decideAim,
    decideThrottleAction,
    selectUpgradeChoiceIndex,
  };
}
