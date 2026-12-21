import { UPGRADE_CARDS } from '../data/cards.ts';
import type { AnyUpgradeCardDef } from '../data/cardsExpansion.ts';
import type {
  FieldTuningDef,
  RecoilTier,
  TidebringerRuleOverride,
  TurretDelivery,
  UpgradeCardDef,
} from '../data/types.ts';
import {
  applyExpansionConditionalDamageSoftCap,
  beginRailCorridorDrScope,
  checkMortarFuelAirDetonationExpansion,
  checkMortarPylonRelayExpansion,
  checkMortarSlagMineDetonationExpansion,
  checkProjectilePylonRelayExpansion,
  checkProjectileSlagMineDetonationExpansion,
  clampExpansionHeatRefund,
  commitGuardrailBounce,
  computeCombinedCardFireRateMultExpansion,
  computeEffectiveMissingTenPctForAdrenaline,
  computeExpansionPassiveCoolMult,
  computeExpansionPassiveCoolPenaltyMult,
  computeExpansionShotMods,
  computeExpansionThrottleFireRateMult,
  computeExpansionUpshiftHeatMult,
  computePierceAndBankshotMult,
  computeProjectileRangeFalloffMult,
  computeRailCorridorMutualDrExpansion,
  computeResonanceDirectDamageMult,
  computeTwinBeamSameSpotDamageMultExpansion,
  computeVacuumBossDamageMult,
  convertHullHealToBarrierExpansion,
  didScorchWinBurnDedupThisTickExpansion,
  endRailCorridorDrScope,
  expansionShotModsScratch,
  getChargeReleaseDamageMult,
  getCrossTideBarrierRetentionCap,
  getCumulativePiercedCount,
  getExpansionSideKillSeq,
  getGlobalKnockbackMultExpansion,
  getKilnDraftCritMultBonusExpansion,
  getKilnDraftForcedHeatPerSecExpansion,
  getKilnDraftNonBossSpeedMultExpansion,
  getOverheatCoolRateMultExpansion,
  getShatterBreachShieldEfficiencyMultExpansion,
  getThermalSinkBonusCoolRateExpansion,
  getTrenchBaffleIncomingMultExpansion,
  getUnshieldedIncomingDamageMultExpansion,
  invalidateRailCorridorDrCache,
  getVolatileAshfallBlastRadiusPxExpansion,
  getVolatileAshfallNearTurretDamageExpansion,
  hasActiveNegativeStatusExpansion,
  hasSlagContagionFiredForAsherExpansion,
  isBulkheadInvulnerableExpansion,
  isRedlineGovernorCoolingLocked,
  isShieldBreakSuppressedExpansion,
  notifyExpansionSideKill,
  onAsherKilledExpansion,
  onAsherShieldBrokenExpansion,
  onBarrierAbsorbedExpansion,
  onEnterOverheatExpansion,
  onLeaveCombatExpansion,
  onMainHitAsherExpansion,
  onMainTurretPostFireExpansion,
  onThrottleChangeExpansion,
  peekEarliestMortarPylonDistSqExpansion,
  peekEarliestMortarSlagMineDistSqExpansion,
  peekEarliestProjectilePylonMetricExpansion,
  peekEarliestProjectileSlagMineMetricExpansion,
  prepareGuardrailWallContact,
  pruneDeadPainShackles,
  flushDeferredAsherScorchBurnDecayExpansion,
  flushTwinBeamPendingVolleyIfReadyExpansion,
  recordTwinBeamFilamentHitExpansion,
  releaseAsherEmberCharges,
  resolveCryoInversionHeatFloor,
  resolveThermalShieldOverheatBuyoutExpansion,
  shouldTriggerOverheatExpansion,
  stepAsherScorchBurnsExpansion,
  stepDeployablesExpansion,
  stepExpansionTickTimers,
  stepGravityBarricadePullExpansion,
  stepKilnDraftBellowsExpansion,
  stepTurretPostFireExpansion,
  triggerPostBurnZoneSlagContagionExpansion,
  stepVacuumSlipstreamPullExpansion,
  triggerTrenchBaffleSpikesExpansion,
  canRefundTerminalPierceExpansion,
  tryRefundTerminalPierceExpansion,
  tryTriggerEmergencyBulkheadExpansion,
  updateSlagBleedCeaseStateExpansion,
  type ColdBorePierceCapInfo,
  type ExpansionDamageCallbacks,
  type ExpansionDamageSource,
} from './cardsExpansion.ts';
import {
  AIM_Y_MIN_OFFSET,
  ARMOR_MITIGATION_SCALE,
  ASHER_SEPARATION_RATIO,
  BLADE_MAX_FLANK_ARC,
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENTRANCE_SPEED_MULT,
  BOSS_SURGE_SNARE_FLOOR_MULT,
  isBossLungeSurging,
  DEFAULT_AIM_ANGLE,
  DEFAULT_MAX_HP,
  DEFAULT_MAX_TIDES,
  DEFAULT_THROTTLE_TIER,
  DEFAULT_TURRET_SPEC,
  DEFAULT_WORLD_BOUNDS,
  FIXED_DT,
  FIXED_DT_MS,
  FLARE_SKITTER_POUNCE_BASE_SPEED_MULT,
  FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR,
  FLARE_SKITTER_POUNCE_MIN_Y,
  FLARE_SKITTER_POUNCE_SPEED_MULT,
  INTERMISSION_COOL_MULTIPLIER,
  MAX_AIM_ANGLE,
  MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
  MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
  MIN_AIM_ANGLE,
  MIN_BOSS_ENTRANCE_SPEED,
  MIN_MOVING_ASHER_SPEED,
  MIN_OVERHEAT_COOL_RATE,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX,
  PROJECTILE_DESPAWN_MARGIN,
  REDLINE_DAMAGE_BONUS,
  REDLINE_MAX_RATIO,
  REDLINE_MIN_RATIO,
  RICOCHET_SEARCH_SCALE,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  clampThrottleTier,
  clearPendingBossArrivalIds,
  clearScratchArray,
  computeFlareSkitterPounceSpeedMult,
  getThrottleTierSpec,
  hasPendingBossArrivalIds,
  isBossPendingPhase1ArrivalSync,
  isFlareSkitterPounceActive,
  isInRedlineZone,
  recordPendingBossArrivalId,
  resolveColdBoreHeatFloor,
  resolveEffectiveKnockbackResist,
} from './constants.ts';
import { ASHLING_ELITE_AFFIX_BY_ID } from '../data/ashlingsExpansion.ts';
import {
  MAX_TOTAL_ASHERS,
  SCORCH_HEXER_STOP_TOLERANCE_PX,
  clampRangedReentryCooldown,
  computeAshlingEffectiveHardness,
  computeAshlingEffectiveHardnessIntoScratch,
  hardnessScratchF64,
  isHeatRangedChargingBraced,
  shouldShieldBlockPierce,
} from './ashlings.ts';
import { initRngState, nextFloat, nextRange } from './rng.ts';
import {
  beginTide,
  computeHitFlashMs,
  fastForwardSimToTide,
  getBossEngageY,
  getDefaultTideConfig,
  getTideHpScale,
  isBossCorridorActive,
  isBossEntering,
  makeSummonedAsherSpec,
  registerTideProvider,
  resolveTideProvider,
  sanitizeFinite,
  spawnAsherFromSpec,
  stepTideSpawner,
  updateTideProgress,
} from './tide.ts';
import {
  computeShieldTetherReduction,
  getActiveTidebringerRuleOverride,
  getActiveTidebringerRuleOverrideFromAshers,
  hasTidebringerRuleOverride,
  isClimaxTidebringer,
  isTidebringerAtPhaseGateFloor,
  maybeTriggerTidebringerChargeInterrupt,
  notifySummonedEscortKilled,
  notifyTidebringerKilled,
  resolveTidebringerPhaseGate,
  stepTidebringerAbilities,
  syncTidebringerPhase1Entrance,
  transitionTidebringerPhase,
  type TidebringerAbilityCallbacks,
  type TidebringerPhaseTransitionPending,
  type TidebringerSummonHelpers,
} from './tidebringer.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  EXPANSION_IMPLEMENTED_CARDS,
  applyFieldTuning,
  applyUpgradeCard,
  createDefaultCardModifiers,
  forEachSafeArrayElement,
  forEachValidUpgradeCard,
  isCanonicalCardPool,
  normalizeHp,
  registerFieldTunings,
  registerUpgradeCards,
  resolveRegisteredCardPool,
  resolveRegisteredTuningPool,
} from './upgrades.ts';
import type {
  Asher,
  AsherSpec,
  CardModifiers,
  CreateSimOptions,
  Projectile,
  SimEvent,
  SimInput,
  SimState,
  TideDraftKind,
  TideProvider,
  TurretHitEvent,
  TurretSpec,
  TurretState,
} from './types.ts';

export const MAX_BURN_ZONES = 16;
export const MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS = 6;
export {
  computeFlareSkitterPounceSpeedMult,
  FLARE_SKITTER_POUNCE_BASE_SPEED_MULT,
  FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR,
  FLARE_SKITTER_POUNCE_MIN_Y,
  FLARE_SKITTER_POUNCE_SPEED_MULT,
  isFlareSkitterPounceActive,
  MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
  MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
  resolveColdBoreHeatFloor,
  resolveEffectiveKnockbackResist,
};

const FIRE_COOLDOWN_EPS = 1e-9;
const MAX_SHOTS_PER_TICK = 4;
const MAX_SEPARATION_X_STEP = 2.6;
const MAX_SEPARATION_Y_STEP = 1.2;
const MAX_TICK_LATERAL_STEP = 4.0;
const MAX_SEPARATION_FWD_MULT = 1.55;
const KNOCKBACK_OVERLAP_RATIO = 0.96;
const KNOCKBACK_EDGE_EPS = 0.01;
const CHARGE_INTERRUPT_CLEARANCE_TRIGGER_RATIO = 0.92;
const BOSS_PARTING_MAX_Y = 520;
const BOSS_PARTING_MAX_STEP_X = 2.2;
const MORTAR_DEFENSE_LINE_MARGIN = 12;
const BLADE_DEFENSE_LINE_MARGIN = 24;
const BLADE_MIN_APEX_DIST = TURRET_MUZZLE_LENGTH + 24;

function isValidTurretDelivery(value: unknown): value is TurretDelivery {
  return (
    value === 'pierce_slug' ||
    value === 'rapid_stream' ||
    value === 'delayed_mortar' ||
    value === 'breach_scatter' ||
    value === 'escalating_lance' ||
    value === 'returning_blade'
  );
}

function isValidRecoilTier(value: unknown): value is RecoilTier {
  return value === 'light' || value === 'medium' || value === 'heavy';
}

function sanitizeOverheatCoolRate(value: number): number {
  if (value === 0) {
    return 0;
  }
  return sanitizeFinite(
    value,
    DEFAULT_TURRET_SPEC.overheatCoolRate,
    MIN_OVERHEAT_COOL_RATE,
    1_000_000,
  );
}

function isAsherInvulnerable(asher: Asher): boolean {
  return (
    (asher.phaseTransitionTicks ?? 0) > 0 ||
    (asher.isBoss && (isBossEntering(asher) || isBossPendingPhase1ArrivalSync(asher)))
  );
}

function isOffspringInSpawnGrace(asher: Asher, currentTick: number): boolean {
  const spawnTick = asher.offspringSpawnTick;
  return (
    spawnTick !== undefined &&
    Number.isFinite(spawnTick) &&
    spawnTick > 0 &&
    currentTick <= spawnTick
  );
}

function isAsherProtectedFromDamage(asher: Asher, currentTick: number): boolean {
  return (
    isAsherInvulnerable(asher) ||
    isOffspringInSpawnGrace(asher, currentTick) ||
    isSameTickOffspringId(asher.id)
  );
}

function canGrantManualVentBarrierInTide(cm: CardModifiers): boolean {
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

function awardManualVentBarrierIfAllowed(cm: CardModifiers): void {
  cm.ventBarrierArmed = false;
  if (!canGrantManualVentBarrierInTide(cm)) {
    return;
  }
  const grant = sanitizeFinite(cm.ventBarrierGrant, 0, 0, 1_000_000);
  const maxBar = sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000);
  if (grant > 0 && maxBar > 0) {
    const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, maxBar);
    if (curBar >= maxBar - 1e-9) {
      return;
    }
    cm.ventBarrierHp = Math.min(maxBar, round2(curBar + grant));
    const prevGrants = Math.trunc(
      sanitizeFinite(cm.ventBarrierGrantsInTide ?? 0, 0, 0, 1_000),
    );
    cm.ventBarrierGrantsInTide = prevGrants + 1;
  }
}

const EMPTY_SIM_EVENTS: SimEvent[] = Object.freeze([]) as unknown as SimEvent[];
const stepEventsScratch: SimEvent[] = [];
let stepEventsScratchInUse = false;
const sepHelperF64Scratch = new Float64Array(8);

// Deterministic fixed-cell uniform spatial grid (zero per-tick allocation via flat typed arrays)
const GRID_CELL_SIZE = 64;
const GRID_INV_CELL_SIZE = 1 / GRID_CELL_SIZE;
const GRID_ORIGIN_X = -64;
const GRID_ORIGIN_Y = -128;
const GRID_COLS = 11;
const GRID_ROWS = 18;
const GRID_CELL_COUNT = GRID_COLS * GRID_ROWS;

// Zero-GC Y-band and 32px fine spatial indices for stationary/Boss-parting & sepPass clamping
const YBAND_SIZE = 48;
const YBAND_INV_SIZE = 1 / YBAND_SIZE;
const YBAND_ORIGIN_Y = -128;
const YBAND_COUNT = 26;
const FINE_GRID_CELL = 32;
const FINE_GRID_INV = 1 / FINE_GRID_CELL;
const FINE_GRID_ORIGIN_X = 0;
const FINE_GRID_ORIGIN_Y = -128;
const FINE_GRID_COLS = 18;
const FINE_GRID_ROWS = 36;
const FINE_GRID_COUNT = FINE_GRID_COLS * FINE_GRID_ROWS;

const gridHead = new Int32Array(GRID_CELL_COUNT);
let gridNext = new Int32Array(512);
const movingYBandHead = new Int32Array(YBAND_COUNT);
let movingYBandNext = new Int32Array(512);
const statYBandHead = new Int32Array(YBAND_COUNT);
let statYBandNext = new Int32Array(512);
const yBandCursorsScratch = new Int32Array(YBAND_COUNT);
const movingFineGridHead = new Int32Array(FINE_GRID_COUNT);
let movingFineGridNext = new Int32Array(512);
let movingBossIndicesScratch = new Int32Array(512);
let movingBossStepYScratch = new Float64Array(512);
let bossChainPinScratch = new Uint8Array(512);
let immovStatIndicesScratch = new Int32Array(512);
let movingBandOuterScratch = new Int32Array(512);
let movingBandInnerScratch = new Int32Array(512);
let cachedOuterStatBandScratch = new Int32Array(512);
let statBandScratch = new Int32Array(512);
let shiftStatBandScratch = new Int32Array(512);
let statXScratch = new Float64Array(512);
let statYScratch = new Float64Array(512);
let statRScratch = new Float64Array(512);
let statIdScratch = new Int32Array(512);
let statCanSepScratch = new Uint8Array(512);
let statSortedXScratch = new Float64Array(512);
let statSortedYScratch = new Float64Array(512);
let statSortedRScratch = new Float64Array(512);
const STAT_XBUCKET_COUNT = 128;
const statXBucketStart = new Int32Array(STAT_XBUCKET_COUNT + 1);
let statUniformYR = false;
let mXScratch = new Float64Array(512);
let mYScratch = new Float64Array(512);
let mRScratch = new Float64Array(512);
let mW72Scratch = new Float64Array(512);
let mVyScratch = new Float64Array(512);
let mBaseStepScratch = new Float64Array(512);
let mFwdCapYScratch = new Float64Array(512);
let mClampMinXScratch = new Float64Array(512);
let mClampMaxXScratch = new Float64Array(512);
let mStat68YScratch = new Float64Array(512);
let mStat68RSqScratch = new Float64Array(512);
let mStat68ReqDxScratch = new Float64Array(512);
let mIdScratch = new Int32Array(512);
let mIsBossScratch = new Uint8Array(512);
let nonBossMovingIdxScratch = new Int32Array(512);
let packedBoundSlotGen = new Int32Array(1024);
let packedBoundSlotSY = new Float64Array(1024);
let packedBoundSlotSR = new Float64Array(1024);
let packedBoundSlotEffMaxX = new Float64Array(1024);
let packedBoundSlotOuterBossIdx = new Int32Array(1024);
let packedMoverOnlySlotVal = new Float64Array(1024);
let outerStopMoverSlotEffX = new Float64Array(1024);
let outerStopMoverSlotWidth = new Float64Array(1024);
let movingBossCount = 0;
let immovStatCount = 0;
let movingNonBossCount = 0;
let movingNonBossMaxR = 0;
let movingYBandMin = YBAND_COUNT;
let movingYBandMax = -1;
let statIndexMaxR = 0;
let statIndexMinY = 0;
let statIndexMaxY = 0;
let packedBoundCacheGen = 0;
let packedMoverOnlyGen = 0;
let packedMoverAllReadyGen = 0;
let outerStopMoverAllReadyGen = 0;
let cachedOuterBandGen = 0;
let cachedOuterBandSY = Number.NaN;
let cachedOuterBandSR = Number.NaN;
let cachedOuterBandMCount = 0;
let cachedOuterBandSCount = 0;
let cachedMovingInnerGen = 0;
let cachedMovingInnerBMin = -1;
let cachedMovingInnerBMax = -1;
let cachedMovingInnerCount = 0;
let neighborScratch = new Int32Array(512);
let preMoveXScratch = new Float64Array(512);
let preMoveYScratch = new Float64Array(512);
let movingPreXScratch = new Float64Array(512);
let movingPreYScratch = new Float64Array(512);
let stationaryPreXScratch = new Float64Array(512);
let moverRadiusGroupScratch = new Int32Array(512);
let movingOrderScratch = new Int32Array(512);
let statBrakeExemptScratch = new Uint8Array(512);
const kbGridHead = new Int32Array(GRID_CELL_COUNT);
let kbGridNext = new Int32Array(512);
let kbRowXScratch = new Float64Array(512);
let kbRowYScratch = new Float64Array(512);
let kbRowMinDistSqScratch = new Float64Array(512);
let kbIntervalStartScratch = new Float64Array(512);
let kbIntervalEndScratch = new Float64Array(512);
const KB_BLOCKED_HALF_PX_LEN = 2048;
const kbBlockedRadiusHalfPx = new Float64Array(KB_BLOCKED_HALF_PX_LEN);
kbBlockedRadiusHalfPx.fill(Number.POSITIVE_INFINITY);
const kbBlockedDirtyIndices = new Int32Array(KB_BLOCKED_HALF_PX_LEN);
let kbBlockedDirtyCount = 0;

function resetKbBlockedRadiusCache(): void {
  for (let i = 0; i < kbBlockedDirtyCount; i += 1) {
    kbBlockedRadiusHalfPx[kbBlockedDirtyIndices[i]!] = Number.POSITIVE_INFINITY;
  }
  kbBlockedDirtyCount = 0;
}
let statVisitedScratch = new Uint8Array(512);
let statClusterScratch = new Int32Array(512);
let statSortedByXScratch = new Int32Array(512);
let statPushDirScratch = new Int8Array(512);
let statChainScratch = new Int32Array(512);
let statPartDirScratch = new Int8Array(512);
let bossPartDirScratch = new Int8Array(512);
let bossPartDirDirtyLen = 0;
let bossPartStepScratch = new Float64Array(512);
const bossHopSepScratch = new Float64Array(8);
const bossHopCapScratch = new Float64Array(8);
const bossHopRelayableScratch = new Float64Array(8);
let approachDirIntentScratch = new Int8Array(512);
let mIsSpitterScratch = new Uint8Array(512);
let uniqueRadiiScratch = new Float64Array(64);
let groupClusterStartScratch = new Int32Array(64);
let groupClusterEndScratch = new Int32Array(64);
let clusterMemberOffsetScratch = new Int32Array(256);
let clusterMemberLenScratch = new Int32Array(256);
let clusterLeftScratch = new Float64Array(256);
let clusterRightScratch = new Float64Array(256);
let clusterTopYScratch = new Float64Array(256);
let clusterMaxYScratch = new Float64Array(256);
let clusterMinIdScratch = new Int32Array(256);
let clusterFlagsScratch = new Uint8Array(256);
let clusterGapOffsetScratch = new Int32Array(256);
let clusterGapCountScratch = new Int32Array(256);
let clusterMembersScratch = new Int32Array(1024);
let clusterMemberXScratch = new Float64Array(1024);
let clusterGapXScratch = new Float64Array(1024);
let clusterGapClearanceScratch = new Float64Array(1024);
let pairAScratch = new Int32Array(2048);
let pairBScratch = new Int32Array(2048);
let pairMinDistScratch = new Float64Array(2048);
const bestGapScratch = { x: 0, clearance: 0 };
const movingScratch: Asher[] = [];
const stationaryScratch: Asher[] = [];
const sweptCandidatesScratch: MutableSweptHitCandidate[] = [];
let sweptCandidateCount = 0;
const sweptCandidatePool: MutableSweptHitCandidate[] = [];
let sweptCandidatePoolPeak = 0;
const blastTargetsScratch: Asher[] = [];
const mortarContagionKilledScratch: Asher[] = [];
const blastHitIdsScratch: number[] = [];
const childExcludeIdsScratch: number[] = [];
const shrapnelTargetsScratch: readonly [Asher[], Asher[]] = [[], []];
let activeShrapnelDepth = 0;
const FIELD_REPAIR_POST_HOLD_MIN_HEAL_HP = 1.5;
let hoverSortOriginX = 0;
let hoverSortOriginY = 0;
const salvageIdxScratch: readonly [number[], number[]] = [[], []];
const hoverTargetsScratch: Asher[] = [];
const burnZoneTargetsScratch: Asher[] = [];
const overheatBlastTargetsScratch: Asher[] = [];
const STATIONARY_CLUSTER_MAX_BAND_Y = 56;
let reservedRayIdScratch = new Int32Array(64);
let reservedRayAlongScratch = new Float64Array(64);
let reservedRayDistSqScratch = new Float64Array(64);
let reservedRayBlocksPierceScratch = new Uint8Array(64);
let sameTickOffspringIdsScratch = new Int32Array(64);
let sameTickOffspringCount = 0;
let sameTickOffspringMinId = 0;
let sameTickOffspringMaxId = 0;

function resetSameTickOffspringIds(): void {
  sameTickOffspringCount = 0;
}

function recordSameTickOffspringId(id: number): void {
  if (sameTickOffspringCount >= sameTickOffspringIdsScratch.length) {
    const next = new Int32Array(sameTickOffspringIdsScratch.length * 2);
    next.set(sameTickOffspringIdsScratch);
    sameTickOffspringIdsScratch = next;
  }
  sameTickOffspringIdsScratch[sameTickOffspringCount] = id;
  if (sameTickOffspringCount === 0) {
    sameTickOffspringMinId = id;
    sameTickOffspringMaxId = id;
  } else {
    if (id < sameTickOffspringMinId) {
      sameTickOffspringMinId = id;
    }
    if (id > sameTickOffspringMaxId) {
      sameTickOffspringMaxId = id;
    }
  }
  sameTickOffspringCount += 1;
}

function isSameTickOffspringId(id: number): boolean {
  if (
    sameTickOffspringCount === 0 ||
    id < sameTickOffspringMinId ||
    id > sameTickOffspringMaxId
  ) {
    return false;
  }
  for (let i = 0; i < sameTickOffspringCount; i += 1) {
    if (sameTickOffspringIdsScratch[i] === id) {
      return true;
    }
  }
  return false;
}
interface DamageAppliedOutcome {
  appliedDamage: number;
  clampedOrBlocked: boolean;
  effectiveArmorShred?: number;
  shieldBeforeHit?: number;
  hardnessAtHit?: number;
  critMultApplied?: number;
}
const sweptHitScratch = { tHit: 0, hitX: 0, hitY: 0 };
const projHitOutcomeScratch = {
  rawDamage: 0,
  isCrit: false,
  critMultApplied: 1,
  coldBoreEffectiveDirectMult: 0,
};
const coldBorePierceCapScratch: ColdBorePierceCapInfo = {
  skewerMult: 1,
  chokeMult: 1,
  appliedJointMult: 0,
};
const projHitAppliedScratch: DamageAppliedOutcome = {
  appliedDamage: 0,
  clampedOrBlocked: false,
  effectiveArmorShred: 0,
  shieldBeforeHit: 0,
  hardnessAtHit: 0,
};
const projTickModsScratch = {
  snareDirectDamageMult: 1,
  healthyThreshold: 1,
  healthyMult: 1,
  snareActive: false,
  snareDurationTicks: 0,
  snareSlowSpeedMult: 1,
  longRangeActive: false,
  longRangeFarThreshold: 0,
  longRangeFarDamageMult: 1,
  longRangeFarCritBonus: 0,
  longRangeFarPierceBonus: 0,
  longRangeNearThreshold: 0,
  longRangeNearDamageMult: 1,
};
const projGridStateScratch = {
  engageableCount: 0,
  maxAsherRadius: 0,
  gridIndexedLen: 0,
  gridEventCursor: 0,
  shieldedCount: 0,
  shieldedBossCount: 0,
  hasNonStandardRadius: false,
};
let projGridActive = false;
let projGridState: SimState | null = null;
let projGridDisplaced = false;
interface MutableSweptHitCandidate {
  asher: Asher;
  tHit: number;
  distSqFromStart: number;
  hitX: number;
  hitY: number;
}
interface ProjKnockbackEntry {
  asher: Asher;
  originalY: number;
  push: number;
  lateralShift: number;
  desiredX?: number;
}
interface MutableDamageApplication {
  rawDamage: number;
  armorShred: number;
  hitX: number;
  hitY: number;
  angle: number;
  isCrit: boolean;
  piercedCount: number;
  cumulativePiercedCount?: number;
  shrapnelDepth?: number;
  fromOverheatBlast?: boolean;
  isDot?: boolean;
  isCounterSalvo?: boolean;
  damageSource?: ExpansionDamageSource;
  isRicochetShot?: boolean;
  isHighThrottleShot?: boolean;
  armorShredMult?: number;
  volleyId?: number;
  critMultApplied?: number;
  coldBoreShieldDamageMult?: number;
  oddShieldDamageMult?: number;
  coldBoreArmorShredBaked?: number;
}
function makeMutableDamageAppScratch(): MutableDamageApplication {
  return {
    rawDamage: 0,
    armorShred: 0,
    hitX: 0,
    hitY: 0,
    angle: 0,
    isCrit: false,
    piercedCount: 0,
    cumulativePiercedCount: undefined,
    shrapnelDepth: undefined,
    fromOverheatBlast: undefined,
    isDot: undefined,
    isCounterSalvo: undefined,
    damageSource: undefined,
    isRicochetShot: undefined,
    isHighThrottleShot: undefined,
    armorShredMult: undefined,
    volleyId: undefined,
    coldBoreShieldDamageMult: undefined,
    oddShieldDamageMult: undefined,
    coldBoreArmorShredBaked: undefined,
  };
}
const damageAppScratch: readonly [
  MutableDamageApplication,
  MutableDamageApplication,
  MutableDamageApplication,
] = [
  makeMutableDamageAppScratch(),
  makeMutableDamageAppScratch(),
  makeMutableDamageAppScratch(),
];
const counterSalvoDamageAppScratch: MutableDamageApplication = makeMutableDamageAppScratch();
const PROJ_KB_LINEAR_THRESHOLD = 8;
const projKnockbackMapScratch = new Map<number, ProjKnockbackEntry>();
let projKnockbackUsingMap = false;
const projKnockbackEntryPool: ProjKnockbackEntry[] = [];
let projKnockbackCount = 0;
const splitOccupiedScratch: Asher[] = [];
const splitCandidateRowsScratch: number[] = [];
let placementGridMaxRadius = 0;
let placementGridActive = false;
let placementBandRadius = -1;
let splitSessionState: SimState | null = null;
let splitGridBuilt = false;
let splitGridIndexedLen = 0;
let splitGridLiveCount = 0;
let splitGridMaxRadius = 0;
let splitGridMaxRadiusCount = 0;
let splitGridNeedMaxRadiusRescan = false;
let splitChildSpecCache: AsherSpec | null = null;
let splitChildSpecCacheId = '';
let splitChildSpecCacheTide = -1;
const placementBandCacheScratch: KnockbackRowBandCache = {
  cMinY: -1,
  cMaxY: -1,
  count: 0,
};
const chargeClearOverlappedScratch: Asher[] = [];
const chargeClearSettledScratch: Asher[] = [];
const chargeClearRowsScratch: number[] = [];
const chargeClearBandCacheScratch: KnockbackRowBandCache = {
  cMinY: -1,
  cMaxY: -1,
  count: 0,
};
const critStatsScratch = { critChance: 0, critMultiplier: 1 };
const ricochetVelScratch: { vx: number; vy: number; target: Asher | null } = {
  vx: 0,
  vy: 0,
  target: null,
};
const ricochetDirScratch = { nx: 0, ny: -1 };
const pendingRicochetProjsScratch: Projectile[] = [];
const pendingRicochetTargetsScratch: Asher[] = [];
const pendingRicochetSpeedsScratch: number[] = [];
let pendingRicochetCount = 0;
const spawnedRicochetsScratch: Projectile[] = [];
let spawnedRicochetCount = 0;
const KB_HIT_LINEAR_THRESHOLD = 8;
const kbHitSetScratch = new Set<number>();
const kbSettledScratch: Asher[] = [];
const kbPlacedScratch = { x: 0, y: 0 };
const kbBandCacheScratch: KnockbackRowBandCache = { cMinY: -1, cMaxY: -1, count: 0 };
let kbPreXScratch = new Float64Array(512);
let kbPreYScratch = new Float64Array(512);
let kbSettledPreXScratch = new Float64Array(512);
let kbSettledPreYScratch = new Float64Array(512);
let kbSettledPreActive = false;
const KB_TICK_ANCHOR_MAX_DIRECT_ID = 65536;
let kbTickAnchorStamp = new Uint32Array(512);
let kbTickAnchorX = new Float64Array(512);
let kbTickAnchorGen = 0;
let kbTickAnchorActive = false;
let kbTickAnchorState: SimState | null = null;
let kbTickAnchorOverflowIds = new Float64Array(32);
let kbTickAnchorOverflowX = new Float64Array(32);
let kbTickAnchorOverflowCount = 0;
const displacedIndexByIdScratch = new Map<number, number>();
let kbSortDefenseLineY = 0;
let kbSortClampBehindWallEdge = false;
interface MutableKnockbackCandidate {
  asher: Asher;
  originalY: number;
  push: number;
}
const overheatBlastKbPool: MutableKnockbackCandidate[] = [];
interface SplitCardMult {
  readonly damageMult: number;
  readonly blastRadiusMult: number;
}

const UPGRADE_CARDS_BY_ID: ReadonlyMap<string, UpgradeCardDef> = (() => {
  const map = new Map<string, UpgradeCardDef>();
  for (let i = 0; i < UPGRADE_CARDS.length; i += 1) {
    const card = UPGRADE_CARDS[i]!;
    if (!map.has(card.id)) {
      map.set(card.id, card);
    }
  }
  return map;
})();

const canonicalSplitModsCache = new WeakMap<
  readonly AnyUpgradeCardDef[],
  ReadonlyMap<string, SplitCardMult>
>();
const splitNeededIdsScratch = new Set<string>();
const splitMatchedCardsScratch = new Map<string, AnyUpgradeCardDef>();
let splitLookupScratchInUse = false;
const splitProjModsScratch = { damageMult: 1, blastRadiusMult: 1 };
const counterSalvoVisitedScratch: number[] = [];
const counterSalvoKbScratch: MutableKnockbackCandidate[] = [];
let counterSalvoKbCount = 0;
let inHitCounterSalvo = false;
let deferKillVentInAsherStep = false;
let pendingKillVentRemainderScratch = 0;
let pendingHeatRefundRemainderScratch = 0;
let pendingUntriggeredHeatRefundScratch = 0;
let pendingUntriggeredSalvoCooldownTicksScratch = 0;
let pendingIncomingHeatInAsherStep = 0;
let pendingScorchWakeDeathHeat = 0;
let pendingScorchWakeKillIndices = new Int32Array(16);
let pendingScorchWakeKillHeats = new Float64Array(16);
let pendingScorchWakeKillCount = 0;
let flushingScorchWakeNearDeathHeat = false;
const counterSalvoCtxScratch = {
  activeArmorShred: 0,
  ricochetBounces: 0,
  ricochetDirectMult: 1,
  snareDirectDamageMult: 1,
  snareSlowSpeedMult: 1,
  snareDurationTicks: 0,
  snareActive: false,
  healthyThreshold: 1,
  healthyMult: 1,
  longRangeFarThreshold: 0,
  longRangeFarDamageMult: 1,
  longRangeFarCritBonus: 0,
  longRangeNearThreshold: 0,
  longRangeNearDamageMult: 1,
  longRangeActive: false,
  counterKb: 0,
};

function resetCounterSalvoKbScratch(): void {
  for (let i = 0; i < counterSalvoKbCount; i += 1) {
    counterSalvoKbScratch[i]!.asher = null as unknown as Asher;
  }
  counterSalvoKbCount = 0;
}

function flushCounterSalvoKnockback(state: SimState): void {
  if (counterSalvoKbCount <= 0) {
    return;
  }
  try {
    if (state.hp > 0 && state.phase === 'combat') {
      for (let ki = 0; ki < counterSalvoKbCount; ki += 1) {
        const entry = counterSalvoKbScratch[ki]!;
        entry.originalY = entry.asher.y;
      }
      applySafeKnockbackBatch(state, counterSalvoKbScratch, false, counterSalvoKbCount);
    }
  } finally {
    resetCounterSalvoKbScratch();
  }
}

function ensureReservedRayCapacity(needed: number): void {
  if (needed <= reservedRayIdScratch.length) {
    return;
  }
  let cap = reservedRayIdScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const nextId = new Int32Array(cap);
  const nextAlong = new Float64Array(cap);
  const nextDistSq = new Float64Array(cap);
  const nextBlocksPierce = new Uint8Array(cap);
  nextId.set(reservedRayIdScratch);
  nextAlong.set(reservedRayAlongScratch);
  nextDistSq.set(reservedRayDistSqScratch);
  nextBlocksPierce.set(reservedRayBlocksPierceScratch);
  reservedRayIdScratch = nextId;
  reservedRayAlongScratch = nextAlong;
  reservedRayDistSqScratch = nextDistSq;
  reservedRayBlocksPierceScratch = nextBlocksPierce;
}

function ensureKbPrePosCapacity(needed: number): void {
  if (needed <= kbPreXScratch.length) {
    return;
  }
  let cap = kbPreXScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  kbPreXScratch = new Float64Array(cap);
  kbPreYScratch = new Float64Array(cap);
}

function ensureKbSettledPreCapacity(needed: number): void {
  if (needed <= kbSettledPreXScratch.length) {
    return;
  }
  let cap = kbSettledPreXScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  kbSettledPreXScratch = new Float64Array(cap);
  kbSettledPreYScratch = new Float64Array(cap);
}

function beginKbTickAnchorScope(state: SimState): void {
  if (kbTickAnchorGen === 0xffffffff) {
    kbTickAnchorStamp.fill(0);
    kbTickAnchorGen = 1;
  } else {
    kbTickAnchorGen += 1;
  }
  kbTickAnchorOverflowCount = 0;
  kbTickAnchorState = state;
  kbTickAnchorActive = true;
}

function endKbTickAnchorScope(): void {
  kbTickAnchorActive = false;
  kbTickAnchorState = null;
  kbTickAnchorOverflowCount = 0;
}

function getOrRecordKbTickAnchorX(id: number, fallbackX: number): number {
  if (!Number.isFinite(id)) {
    return fallbackX;
  }
  if (id >= 0 && id < KB_TICK_ANCHOR_MAX_DIRECT_ID && Math.trunc(id) === id) {
    if (id >= kbTickAnchorStamp.length) {
      let cap = kbTickAnchorStamp.length;
      while (cap <= id && cap < KB_TICK_ANCHOR_MAX_DIRECT_ID) {
        cap *= 2;
      }
      if (cap > KB_TICK_ANCHOR_MAX_DIRECT_ID) {
        cap = KB_TICK_ANCHOR_MAX_DIRECT_ID;
      }
      const nextStamp = new Uint32Array(cap);
      nextStamp.set(kbTickAnchorStamp);
      const nextX = new Float64Array(cap);
      nextX.set(kbTickAnchorX);
      kbTickAnchorStamp = nextStamp;
      kbTickAnchorX = nextX;
    }
    if (kbTickAnchorStamp[id] === kbTickAnchorGen) {
      return kbTickAnchorX[id]!;
    }
    kbTickAnchorStamp[id] = kbTickAnchorGen;
    kbTickAnchorX[id] = fallbackX;
    return fallbackX;
  }
  for (let i = 0; i < kbTickAnchorOverflowCount; i += 1) {
    if (kbTickAnchorOverflowIds[i] === id) {
      return kbTickAnchorOverflowX[i]!;
    }
  }
  if (kbTickAnchorOverflowCount >= kbTickAnchorOverflowIds.length) {
    const nextCap = kbTickAnchorOverflowIds.length * 2;
    const nextIds = new Float64Array(nextCap);
    nextIds.set(kbTickAnchorOverflowIds);
    const nextX = new Float64Array(nextCap);
    nextX.set(kbTickAnchorOverflowX);
    kbTickAnchorOverflowIds = nextIds;
    kbTickAnchorOverflowX = nextX;
  }
  kbTickAnchorOverflowIds[kbTickAnchorOverflowCount] = id;
  kbTickAnchorOverflowX[kbTickAnchorOverflowCount] = fallbackX;
  kbTickAnchorOverflowCount += 1;
  return fallbackX;
}

function sanitizeAsherRadius(r: number): number {
  return sanitizeFinite(r, 0, 0, 200);
}

function compareKnockbackCandidates(a: KnockbackCandidate, b: KnockbackCandidate): number {
  const capA = a.asher.isBoss
    ? kbSortDefenseLineY
    : kbSortClampBehindWallEdge
      ? kbSortDefenseLineY - sanitizeAsherRadius(a.asher.radius)
      : kbSortDefenseLineY - 0.5;
  const capB = b.asher.isBoss
    ? kbSortDefenseLineY
    : kbSortClampBehindWallEdge
      ? kbSortDefenseLineY - sanitizeAsherRadius(b.asher.radius)
      : kbSortDefenseLineY - 0.5;
  // Use live asher.y so mid-tick displacements (Boss charge_interrupt & [P0-1] clearance)
  // are respected symmetrically.
  const baseYA = a.asher.y;
  const baseYB = b.asher.y;
  const maxYA = Math.min(baseYA, capA);
  const maxYB = Math.min(baseYB, capB);
  if (maxYA !== maxYB) {
    return maxYA - maxYB;
  }
  if (baseYA !== baseYB) {
    return baseYA - baseYB;
  }
  return a.asher.id - b.asher.id;
}

function sortKnockbackCandidates(arr: KnockbackCandidate[], count: number): void {
  if (count <= 32) {
    for (let i = 1; i < count; i += 1) {
      const key = arr[i]!;
      let j = i - 1;
      while (j >= 0 && compareKnockbackCandidates(arr[j]!, key) > 0) {
        arr[j + 1] = arr[j]!;
        j -= 1;
      }
      arr[j + 1] = key;
    }
    return;
  }
  // In-place O(n log n) zero-GC heapsort for large batches (e.g., dense overheat_blast).
  for (let start = (count >> 1) - 1; start >= 0; start -= 1) {
    let root = start;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= count) {
        break;
      }
      if (child + 1 < count && compareKnockbackCandidates(arr[child]!, arr[child + 1]!) < 0) {
        child += 1;
      }
      if (compareKnockbackCandidates(arr[root]!, arr[child]!) < 0) {
        const tmp = arr[root]!;
        arr[root] = arr[child]!;
        arr[child] = tmp;
        root = child;
      } else {
        break;
      }
    }
  }
  for (let end = count - 1; end > 0; end -= 1) {
    const tmp = arr[0]!;
    arr[0] = arr[end]!;
    arr[end] = tmp;
    let root = 0;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= end) {
        break;
      }
      if (child + 1 < end && compareKnockbackCandidates(arr[child]!, arr[child + 1]!) < 0) {
        child += 1;
      }
      if (compareKnockbackCandidates(arr[root]!, arr[child]!) < 0) {
        const swap = arr[root]!;
        arr[root] = arr[child]!;
        arr[child] = swap;
        root = child;
      } else {
        break;
      }
    }
  }
}

function compareAshersById(a: Asher, b: Asher): number {
  return a.id - b.id;
}

function compareHoverTargetsFrontToBack(a: Asher, b: Asher): number {
  if (a.y !== b.y) {
    return b.y - a.y;
  }
  return a.id - b.id;
}

function compareHoverTargetsByDistSq(a: Asher, b: Asher): number {
  const adx = a.x - hoverSortOriginX;
  const ady = a.y - hoverSortOriginY;
  const bdx = b.x - hoverSortOriginX;
  const bdy = b.y - hoverSortOriginY;
  const aDistSq = adx * adx + ady * ady;
  const bDistSq = bdx * bdx + bdy * bdy;
  if (Math.abs(aDistSq - bDistSq) > 1e-9) {
    return aDistSq - bDistSq;
  }
  return a.id - b.id;
}

function insertionSortHoverTargetsByDistSq(start: number): void {
  for (let i = start + 1; i < hoverTargetsScratch.length; i += 1) {
    const key = hoverTargetsScratch[i]!;
    let j = i - 1;
    while (j >= start && compareHoverTargetsByDistSq(hoverTargetsScratch[j]!, key) > 0) {
      hoverTargetsScratch[j + 1] = hoverTargetsScratch[j]!;
      j -= 1;
    }
    hoverTargetsScratch[j + 1] = key;
  }
}

function clearFieldRepairHoldEmpowerProgress(cm: SimState['cardMods']): void {
  if (cm.fieldRepairPostHoldReadyTicks !== undefined) {
    cm.fieldRepairPostHoldReadyTicks = undefined;
  }
  if (cm.fieldRepairCurrentHoldRepairedHp !== undefined) {
    cm.fieldRepairCurrentHoldRepairedHp = undefined;
  }
}

function clearFieldRepairHoldEmpowerArmed(cm: SimState['cardMods']): void {
  clearFieldRepairHoldEmpowerProgress(cm);
  if (cm.fieldRepairRepairedDuringCurrentHold !== undefined) {
    cm.fieldRepairRepairedDuringCurrentHold = undefined;
  }
  if (
    cm.fieldRepairPostHoldVolleysLeft !== undefined &&
    (cm.fieldRepairPostHoldEmpowerTicksLeft === undefined ||
      !Number.isFinite(cm.fieldRepairPostHoldEmpowerTicksLeft) ||
      cm.fieldRepairPostHoldEmpowerTicksLeft <= 0)
  ) {
    cm.fieldRepairPostHoldVolleysLeft = undefined;
  }
}

function clearFieldRepairEmpowerAll(cm: SimState['cardMods']): void {
  clearFieldRepairHoldEmpowerArmed(cm);
  if (cm.fieldRepairPostHoldEmpowerTicksLeft !== undefined) {
    cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
  }
  if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
    cm.fieldRepairPostHoldVolleysLeft = undefined;
  }
}

function clearOffspringCritPrimeState(cm: SimState['cardMods']): void {
  if (cm.offspringKillCritPrimed !== undefined) {
    cm.offspringKillCritPrimed = undefined;
  }
  if (cm.offspringKillCritPrimeCooldownTicks !== undefined) {
    cm.offspringKillCritPrimeCooldownTicks = undefined;
  }
}

function resolveFieldRepairPostHoldMaxVolleys(cm: SimState['cardMods']): number {
  const raw = cm.fieldRepairPostHoldMaxVolleys;
  if (raw === undefined || !Number.isFinite(raw) || raw < 1) {
    return MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS;
  }
  return clamp(Math.floor(raw), 1, MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS);
}

function isFieldRepairPostHoldEmpowerEnabled(cm: SimState['cardMods']): boolean {
  const empowerSec =
    cm.fieldRepairPostHoldEmpowerSec !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldEmpowerSec)
      ? clamp(cm.fieldRepairPostHoldEmpowerSec, 0, 2.0)
      : 0;
  if (!(empowerSec > 0)) {
    return false;
  }
  const empowerDmgMult =
    cm.fieldRepairPostHoldDamageMult !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldDamageMult)
      ? clamp(cm.fieldRepairPostHoldDamageMult, 1, 1.35)
      : 1;
  const empowerShred =
    cm.fieldRepairPostHoldArmorShredBonus !== undefined &&
    Number.isFinite(cm.fieldRepairPostHoldArmorShredBonus)
      ? clamp(cm.fieldRepairPostHoldArmorShredBonus, 0, 0.25)
      : 0;
  return empowerDmgMult > 1 || empowerShred > 0;
}

function compareSweptHitCandidates(a: SweptHitCandidate, b: SweptHitCandidate): number {
  return a.tHit !== b.tHit
    ? a.tHit - b.tHit
    : a.distSqFromStart !== b.distSqFromStart
      ? a.distSqFromStart - b.distSqFromStart
      : a.asher.id - b.asher.id;
}

function sortSweptCandidates(arr: MutableSweptHitCandidate[], start: number, end: number): void {
  const len = end - start;
  if (len <= 32) {
    for (let i = start + 1; i < end; i += 1) {
      const key = arr[i]!;
      let j = i - 1;
      while (j >= start && compareSweptHitCandidates(arr[j]!, key) > 0) {
        arr[j + 1] = arr[j]!;
        j -= 1;
      }
      arr[j + 1] = key;
    }
    return;
  }
  for (let s = (len >> 1) - 1; s >= 0; s -= 1) {
    let root = s;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= len) {
        break;
      }
      if (
        child + 1 < len &&
        compareSweptHitCandidates(arr[start + child]!, arr[start + child + 1]!) < 0
      ) {
        child += 1;
      }
      if (compareSweptHitCandidates(arr[start + root]!, arr[start + child]!) < 0) {
        const tmp = arr[start + root]!;
        arr[start + root] = arr[start + child]!;
        arr[start + child] = tmp;
        root = child;
      } else {
        break;
      }
    }
  }
  for (let e = len - 1; e > 0; e -= 1) {
    const tmp = arr[start]!;
    arr[start] = arr[start + e]!;
    arr[start + e] = tmp;
    let root = 0;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= e) {
        break;
      }
      if (
        child + 1 < e &&
        compareSweptHitCandidates(arr[start + child]!, arr[start + child + 1]!) < 0
      ) {
        child += 1;
      }
      if (compareSweptHitCandidates(arr[start + root]!, arr[start + child]!) < 0) {
        const swap = arr[start + root]!;
        arr[start + root] = arr[start + child]!;
        arr[start + child] = swap;
        root = child;
      } else {
        break;
      }
    }
  }
}

function resetSweptCandidatesScratch(): void {
  for (let i = 0; i < sweptCandidatePoolPeak; i += 1) {
    sweptCandidatesScratch[i] = null as unknown as MutableSweptHitCandidate;
    sweptCandidatePool[i]!.asher = null as unknown as Asher;
  }
  sweptCandidateCount = 0;
  sweptCandidatePoolPeak = 0;
}

function resetProjKnockbackScratch(): void {
  if (projKnockbackCount === 0 && !projKnockbackUsingMap) {
    return;
  }
  for (let i = 0; i < projKnockbackCount; i += 1) {
    const entry = projKnockbackEntryPool[i]!;
    entry.asher = null as unknown as Asher;
    entry.desiredX = undefined;
  }
  projKnockbackCount = 0;
  if (projKnockbackUsingMap) {
    if (projKnockbackMapScratch.size > 0) {
      projKnockbackMapScratch.clear();
    }
    projKnockbackUsingMap = false;
  }
}

function ensureUniqueRadiiCapacity(needed: number): void {
  if (needed <= uniqueRadiiScratch.length) {
    return;
  }
  let cap = uniqueRadiiScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const nextRadii = new Float64Array(cap);
  nextRadii.set(uniqueRadiiScratch);
  uniqueRadiiScratch = nextRadii;
  const nextStart = new Int32Array(cap);
  nextStart.set(groupClusterStartScratch);
  groupClusterStartScratch = nextStart;
  const nextEnd = new Int32Array(cap);
  nextEnd.set(groupClusterEndScratch);
  groupClusterEndScratch = nextEnd;
}

function growInt32Scratch(src: Int32Array<ArrayBuffer>, cap: number): Int32Array<ArrayBuffer> {
  const dst = new Int32Array(cap);
  dst.set(src);
  return dst;
}

function growFloat64Scratch(
  src: Float64Array<ArrayBuffer>,
  cap: number,
): Float64Array<ArrayBuffer> {
  const dst = new Float64Array(cap);
  dst.set(src);
  return dst;
}

function growUint8Scratch(src: Uint8Array<ArrayBuffer>, cap: number): Uint8Array<ArrayBuffer> {
  const dst = new Uint8Array(cap);
  dst.set(src);
  return dst;
}

function ensureClusterCapacity(needed: number): void {
  if (needed <= clusterLeftScratch.length) {
    return;
  }
  let cap = clusterLeftScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  clusterMemberOffsetScratch = growInt32Scratch(clusterMemberOffsetScratch, cap);
  clusterMemberLenScratch = growInt32Scratch(clusterMemberLenScratch, cap);
  clusterLeftScratch = growFloat64Scratch(clusterLeftScratch, cap);
  clusterRightScratch = growFloat64Scratch(clusterRightScratch, cap);
  clusterTopYScratch = growFloat64Scratch(clusterTopYScratch, cap);
  clusterMaxYScratch = growFloat64Scratch(clusterMaxYScratch, cap);
  clusterMinIdScratch = growInt32Scratch(clusterMinIdScratch, cap);
  clusterFlagsScratch = growUint8Scratch(clusterFlagsScratch, cap);
  clusterGapOffsetScratch = growInt32Scratch(clusterGapOffsetScratch, cap);
  clusterGapCountScratch = growInt32Scratch(clusterGapCountScratch, cap);
}

function ensureClusterMembersCapacity(needed: number): void {
  if (needed <= clusterMembersScratch.length) {
    return;
  }
  let cap = clusterMembersScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const dst = new Int32Array(cap);
  dst.set(clusterMembersScratch);
  clusterMembersScratch = dst;
  const dstX = new Float64Array(cap);
  dstX.set(clusterMemberXScratch);
  clusterMemberXScratch = dstX;
}

function ensureClusterGapsCapacity(needed: number): void {
  if (needed <= clusterGapXScratch.length) {
    return;
  }
  let cap = clusterGapXScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const dstX = new Float64Array(cap);
  dstX.set(clusterGapXScratch);
  clusterGapXScratch = dstX;
  const dstC = new Float64Array(cap);
  dstC.set(clusterGapClearanceScratch);
  clusterGapClearanceScratch = dstC;
}

function ensurePairScratchCapacity(needed: number): void {
  if (needed <= pairAScratch.length) {
    return;
  }
  let cap = pairAScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const nextA = new Int32Array(cap);
  nextA.set(pairAScratch);
  pairAScratch = nextA;
  const nextB = new Int32Array(cap);
  nextB.set(pairBScratch);
  pairBScratch = nextB;
  const nextMinDist = new Float64Array(cap);
  nextMinDist.set(pairMinDistScratch);
  pairMinDistScratch = nextMinDist;
}

function ensureGridCapacity(size: number): void {
  if (size <= gridNext.length) {
    return;
  }
  let cap = gridNext.length;
  while (cap < size) {
    cap *= 2;
  }
  const nextGrid = new Int32Array(cap);
  nextGrid.fill(-1);
  nextGrid.set(gridNext);
  gridNext = nextGrid;
  neighborScratch = new Int32Array(cap);
  const nextPreMoveX = new Float64Array(cap);
  nextPreMoveX.set(preMoveXScratch);
  preMoveXScratch = nextPreMoveX;
  const nextPreMoveY = new Float64Array(cap);
  nextPreMoveY.set(preMoveYScratch);
  preMoveYScratch = nextPreMoveY;
  movingPreXScratch = new Float64Array(cap);
  movingPreYScratch = new Float64Array(cap);
  stationaryPreXScratch = new Float64Array(cap);
  moverRadiusGroupScratch = new Int32Array(cap);
  movingOrderScratch = new Int32Array(cap);
  statBrakeExemptScratch = new Uint8Array(cap);
  const nextKbGrid = new Int32Array(cap);
  nextKbGrid.fill(-1);
  nextKbGrid.set(kbGridNext);
  kbGridNext = nextKbGrid;
  kbRowXScratch = new Float64Array(cap);
  kbRowYScratch = new Float64Array(cap);
  kbRowMinDistSqScratch = new Float64Array(cap);
  kbIntervalStartScratch = new Float64Array(cap);
  kbIntervalEndScratch = new Float64Array(cap);
  statVisitedScratch = new Uint8Array(cap);
  statClusterScratch = new Int32Array(cap);
  statSortedByXScratch = new Int32Array(cap);
  statPushDirScratch = new Int8Array(cap);
  statChainScratch = new Int32Array(cap);
  statPartDirScratch = new Int8Array(cap);
  bossPartDirScratch = new Int8Array(cap);
  bossPartDirDirtyLen = 0;
  bossPartStepScratch = new Float64Array(cap);
  approachDirIntentScratch = new Int8Array(cap);
  movingYBandNext = new Int32Array(cap);
  statYBandNext = new Int32Array(cap);
  movingFineGridNext = new Int32Array(cap);
  movingBossIndicesScratch = new Int32Array(cap);
  movingBossStepYScratch = new Float64Array(cap);
  bossChainPinScratch = new Uint8Array(cap);
  immovStatIndicesScratch = new Int32Array(cap);
  movingBandOuterScratch = new Int32Array(cap);
  movingBandInnerScratch = new Int32Array(cap);
  cachedOuterStatBandScratch = new Int32Array(cap);
  statBandScratch = new Int32Array(cap);
  shiftStatBandScratch = new Int32Array(cap);
  statXScratch = new Float64Array(cap);
  statYScratch = new Float64Array(cap);
  statRScratch = new Float64Array(cap);
  statIdScratch = new Int32Array(cap);
  statCanSepScratch = new Uint8Array(cap);
  statSortedXScratch = new Float64Array(cap);
  statSortedYScratch = new Float64Array(cap);
  statSortedRScratch = new Float64Array(cap);
  mXScratch = new Float64Array(cap);
  mYScratch = new Float64Array(cap);
  mRScratch = new Float64Array(cap);
  mW72Scratch = new Float64Array(cap);
  mVyScratch = new Float64Array(cap);
  mBaseStepScratch = new Float64Array(cap);
  mFwdCapYScratch = new Float64Array(cap);
  mClampMinXScratch = new Float64Array(cap);
  mClampMaxXScratch = new Float64Array(cap);
  mStat68YScratch = new Float64Array(cap);
  mStat68RSqScratch = new Float64Array(cap);
  mStat68ReqDxScratch = new Float64Array(cap);
  mIdScratch = new Int32Array(cap);
  mIsBossScratch = new Uint8Array(cap);
  mIsSpitterScratch = new Uint8Array(cap);
  nonBossMovingIdxScratch = new Int32Array(cap);
  const cap2 = cap * 2;
  packedBoundSlotGen = new Int32Array(cap2);
  packedBoundSlotSY = new Float64Array(cap2);
  packedBoundSlotSR = new Float64Array(cap2);
  packedBoundSlotEffMaxX = new Float64Array(cap2);
  packedBoundSlotOuterBossIdx = new Int32Array(cap2);
  packedMoverOnlySlotVal = new Float64Array(cap2);
  outerStopMoverSlotEffX = new Float64Array(cap2);
  outerStopMoverSlotWidth = new Float64Array(cap2);
  packedBoundCacheGen = 0;
  packedMoverOnlyGen = 0;
  packedMoverAllReadyGen = 0;
  outerStopMoverAllReadyGen = 0;
  cachedOuterBandGen = 0;
  cachedMovingInnerGen = 0;
}

function gridCellX(x: number): number {
  const c = Math.floor((x - GRID_ORIGIN_X) * GRID_INV_CELL_SIZE);
  if (!(c > 0)) {
    return 0;
  }
  return c >= GRID_COLS ? GRID_COLS - 1 : c;
}

function gridCellY(y: number): number {
  const c = Math.floor((y - GRID_ORIGIN_Y) * GRID_INV_CELL_SIZE);
  if (!(c > 0)) {
    return 0;
  }
  return c >= GRID_ROWS ? GRID_ROWS - 1 : c;
}

function yBandIdx(y: number): number {
  const b = Math.floor((y - YBAND_ORIGIN_Y) * YBAND_INV_SIZE);
  if (!(b > 0)) {
    return 0;
  }
  return b >= YBAND_COUNT ? YBAND_COUNT - 1 : b | 0;
}

function fineGridCellX(x: number): number {
  const c = Math.floor((x - FINE_GRID_ORIGIN_X) * FINE_GRID_INV);
  if (!(c > 0)) {
    return 0;
  }
  return c >= FINE_GRID_COLS ? FINE_GRID_COLS - 1 : c | 0;
}

function fineGridCellY(y: number): number {
  const c = Math.floor((y - FINE_GRID_ORIGIN_Y) * FINE_GRID_INV);
  if (!(c > 0)) {
    return 0;
  }
  return c >= FINE_GRID_ROWS ? FINE_GRID_ROWS - 1 : c | 0;
}

function bumpPackedBoundCacheGen(): void {
  packedBoundCacheGen += 1;
  if (packedBoundCacheGen >= 0x70000000) {
    packedBoundSlotGen.fill(0);
    cachedOuterBandGen = 0;
    packedBoundCacheGen = 1;
  }
}

function bumpPackedMoverOnlyGen(): void {
  packedMoverOnlyGen += 1;
  if (packedMoverOnlyGen >= 0x70000000) {
    packedMoverOnlyGen = 1;
  }
  packedMoverAllReadyGen = 0;
  outerStopMoverAllReadyGen = 0;
  cachedOuterBandGen = 0;
  cachedMovingInnerGen = 0;
}

function ensurePackedMoverOnlyCache(): void {
  if (packedMoverAllReadyGen === packedMoverOnlyGen) {
    return;
  }
  const n = movingNonBossCount;
  for (let a = 0; a < n; a += 1) {
    const mi = nonBossMovingIdxScratch[a]!;
    const slot0 = mi << 1;
    packedMoverOnlySlotVal[slot0] = 0;
    packedMoverOnlySlotVal[slot0 | 1] = 0;
  }
  let prevBMin = -1;
  let prevBMax = -1;
  let oCount = 0;
  let obiStart = 0;
  for (let a = 0; a < n; a += 1) {
    const mi = nonBossMovingIdxScratch[a]!;
    const xA = mXScratch[mi]!;
    const yA = mYScratch[mi]!;
    const rA = mRScratch[mi]!;
    const wA = mW72Scratch[mi]!;
    const slotA0 = mi << 1;
    const slotA1 = slotA0 | 1;
    let leftA = packedMoverOnlySlotVal[slotA0]!;
    let rightA = packedMoverOnlySlotVal[slotA1]!;
    // [R54-C4-1] Query existing movingYBandHead/Next in ascending oi order (100% bit-identical to O(N^2) scan, preserving +-1e-9 ULP margin).
    const maxSumR = rA + movingNonBossMaxR;
    if (maxSumR > 0 && movingYBandMin <= movingYBandMax) {
      let bMin = yBandIdx(yA - maxSumR - 1e-9);
      let bMax = yBandIdx(yA + maxSumR + 1e-9);
      if (bMin < movingYBandMin) bMin = movingYBandMin;
      if (bMax > movingYBandMax) bMax = movingYBandMax;
      if (bMin <= bMax) {
      if (bMin !== prevBMin || bMax !== prevBMax) {
        if (
          cachedMovingInnerGen === packedMoverOnlyGen &&
          cachedMovingInnerBMin === bMin &&
          cachedMovingInnerBMax === bMax
        ) {
          oCount = cachedMovingInnerCount;
        } else {
          oCount = collectSortedYBands(
            movingYBandHead,
            movingYBandNext,
            bMin,
            bMax,
            movingBandInnerScratch,
          );
          cachedMovingInnerGen = packedMoverOnlyGen;
          cachedMovingInnerBMin = bMin;
          cachedMovingInnerBMax = bMax;
          cachedMovingInnerCount = oCount;
        }
        prevBMin = bMin;
        prevBMax = bMax;
        let lo = 0;
        let hi = oCount;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (movingBandInnerScratch[mid]! <= mi) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        obiStart = lo;
      } else {
        while (obiStart < oCount && movingBandInnerScratch[obiStart]! <= mi) {
          obiStart += 1;
        }
      }
      for (let obi = obiStart; obi < oCount; obi += 1) {
        const oi = movingBandInnerScratch[obi]!;
        const rB = mRScratch[oi]!;
        const sumR = rA + rB;
        if (sumR <= 0) {
          continue;
        }
        const dy = mYScratch[oi]! - yA;
        if (dy >= sumR || dy <= -sumR) {
          continue;
        }
        const dx = mXScratch[oi]! - xA;
        if (dx > 1e-6) {
          rightA += mW72Scratch[oi]!;
          packedMoverOnlySlotVal[oi << 1] = packedMoverOnlySlotVal[oi << 1]! + wA;
        } else if (dx < -1e-6) {
          leftA += mW72Scratch[oi]!;
          packedMoverOnlySlotVal[(oi << 1) | 1] = packedMoverOnlySlotVal[(oi << 1) | 1]! + wA;
        }
      }
      }
    }
    packedMoverOnlySlotVal[slotA0] = leftA;
    packedMoverOnlySlotVal[slotA1] = rightA;
  }
  packedMoverAllReadyGen = packedMoverOnlyGen;
}

function ensureOuterStopMoverCache(roadLeft: number, roadRight: number): void {
  if (outerStopMoverAllReadyGen === packedMoverOnlyGen) {
    return;
  }
  const n = movingNonBossCount;
  for (let a = 0; a < n; a += 1) {
    const mi = nonBossMovingIdxScratch[a]!;
    const r = mRScratch[mi]!;
    const slot0 = mi << 1;
    outerStopMoverSlotEffX[slot0] = roadLeft + r;
    outerStopMoverSlotEffX[slot0 | 1] = roadRight - r;
    outerStopMoverSlotWidth[slot0] = 0;
    outerStopMoverSlotWidth[slot0 | 1] = 0;
  }
  let prevBMin = -1;
  let prevBMax = -1;
  let oCount = 0;
  let obiStart = 0;
  for (let a = 0; a < n; a += 1) {
    const mi = nonBossMovingIdxScratch[a]!;
    const xA = mXScratch[mi]!;
    const yA = mYScratch[mi]!;
    const rA = mRScratch[mi]!;
    const wA = mW72Scratch[mi]!;
    const slotA0 = mi << 1;
    const slotA1 = slotA0 | 1;
    let effLeftA = outerStopMoverSlotEffX[slotA0]!;
    let effRightA = outerStopMoverSlotEffX[slotA1]!;
    let widthLeftA = outerStopMoverSlotWidth[slotA0]!;
    let widthRightA = outerStopMoverSlotWidth[slotA1]!;
    // [R54-C4-1] Query existing movingYBandHead/Next in ascending oi order (100% bit-identical to O(N^2) scan, preserving +-1e-9 ULP margin).
    const maxOReq = (rA + movingNonBossMaxR) * 0.72;
    if (maxOReq > 0 && movingYBandMin <= movingYBandMax) {
      let bMin = yBandIdx(yA - maxOReq - 1e-9);
      let bMax = yBandIdx(yA + maxOReq + 1e-9);
      if (bMin < movingYBandMin) bMin = movingYBandMin;
      if (bMax > movingYBandMax) bMax = movingYBandMax;
      if (bMin <= bMax) {
      if (bMin !== prevBMin || bMax !== prevBMax) {
        if (
          cachedMovingInnerGen === packedMoverOnlyGen &&
          cachedMovingInnerBMin === bMin &&
          cachedMovingInnerBMax === bMax
        ) {
          oCount = cachedMovingInnerCount;
        } else {
          oCount = collectSortedYBands(
            movingYBandHead,
            movingYBandNext,
            bMin,
            bMax,
            movingBandInnerScratch,
          );
          cachedMovingInnerGen = packedMoverOnlyGen;
          cachedMovingInnerBMin = bMin;
          cachedMovingInnerBMax = bMax;
          cachedMovingInnerCount = oCount;
        }
        prevBMin = bMin;
        prevBMax = bMax;
        let lo = 0;
        let hi = oCount;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (movingBandInnerScratch[mid]! <= mi) {
            lo = mid + 1;
          } else {
            hi = mid;
          }
        }
        obiStart = lo;
      } else {
        while (obiStart < oCount && movingBandInnerScratch[obiStart]! <= mi) {
          obiStart += 1;
        }
      }
      for (let obi = obiStart; obi < oCount; obi += 1) {
        const oi = movingBandInnerScratch[obi]!;
        const rB = mRScratch[oi]!;
        const sumR = rA + rB;
        if (sumR <= 0) {
          continue;
        }
        const oReq = sumR * 0.72;
        const dy = mYScratch[oi]! - yA;
        if (dy >= oReq || dy <= -oReq) {
          continue;
        }
        const xB = mXScratch[oi]!;
        const dx = xB - xA;
        if (dx > 1e-6) {
          const oClearX = Math.sqrt(Math.max(0, oReq * oReq - dy * dy));
          const ratio = oClearX / oReq;
          const stopA = xB - oClearX;
          if (stopA < effRightA) {
            effRightA = stopA;
          }
          widthRightA += mW72Scratch[oi]! * ratio;
          const slotB0 = oi << 1;
          const stopB = xA + oClearX;
          if (stopB > outerStopMoverSlotEffX[slotB0]!) {
            outerStopMoverSlotEffX[slotB0] = stopB;
          }
          outerStopMoverSlotWidth[slotB0] = outerStopMoverSlotWidth[slotB0]! + wA * ratio;
        } else if (dx < -1e-6) {
          const oClearX = Math.sqrt(Math.max(0, oReq * oReq - dy * dy));
          const ratio = oClearX / oReq;
          const stopA = xB + oClearX;
          if (stopA > effLeftA) {
            effLeftA = stopA;
          }
          widthLeftA += mW72Scratch[oi]! * ratio;
          const slotB1 = (oi << 1) | 1;
          const stopB = xA - oClearX;
          if (stopB < outerStopMoverSlotEffX[slotB1]!) {
            outerStopMoverSlotEffX[slotB1] = stopB;
          }
          outerStopMoverSlotWidth[slotB1] = outerStopMoverSlotWidth[slotB1]! + wA * ratio;
        }
      }
      }
    }
    outerStopMoverSlotEffX[slotA0] = effLeftA;
    outerStopMoverSlotEffX[slotA1] = effRightA;
    outerStopMoverSlotWidth[slotA0] = widthLeftA;
    outerStopMoverSlotWidth[slotA1] = widthRightA;
  }
  outerStopMoverAllReadyGen = packedMoverOnlyGen;
}

function collectSortedYBands(
  headArr: Int32Array,
  nextArr: Int32Array,
  bMin: number,
  bMax: number,
  outBuf: Int32Array,
): number {
  let count = 0;
  while (bMin <= bMax && headArr[bMin] === -1) {
    bMin += 1;
  }
  while (bMax >= bMin && headArr[bMax] === -1) {
    bMax -= 1;
  }
  if (bMin > bMax) {
    return 0;
  }
  if (bMin === bMax) {
    let idx = headArr[bMin]!;
    while (idx !== -1) {
      outBuf[count] = idx;
      count += 1;
      idx = nextArr[idx]!;
    }
    return count;
  }
  if (bMax === bMin + 1) {
    let p0 = headArr[bMin]!;
    let p1 = headArr[bMax]!;
    while (p0 !== -1 && p1 !== -1) {
      if (p0 < p1) {
        outBuf[count] = p0;
        p0 = nextArr[p0]!;
      } else {
        outBuf[count] = p1;
        p1 = nextArr[p1]!;
      }
      count += 1;
    }
    while (p0 !== -1) {
      outBuf[count] = p0;
      count += 1;
      p0 = nextArr[p0]!;
    }
    while (p1 !== -1) {
      outBuf[count] = p1;
      count += 1;
      p1 = nextArr[p1]!;
    }
    return count;
  }
  if (bMax === bMin + 2) {
    let p0 = headArr[bMin]!;
    let p1 = headArr[bMin + 1]!;
    let p2 = headArr[bMax]!;
    while (true) {
      let best = 0x7fffffff;
      let which = -1;
      if (p0 !== -1 && p0 < best) {
        best = p0;
        which = 0;
      }
      if (p1 !== -1 && p1 < best) {
        best = p1;
        which = 1;
      }
      if (p2 !== -1 && p2 < best) {
        best = p2;
        which = 2;
      }
      if (which < 0) {
        break;
      }
      outBuf[count] = best;
      count += 1;
      if (which === 0) {
        p0 = nextArr[p0]!;
      } else if (which === 1) {
        p1 = nextArr[p1]!;
      } else {
        p2 = nextArr[p2]!;
      }
    }
    return count;
  }
  const span = bMax - bMin + 1;
  for (let b = 0; b < span; b += 1) {
    yBandCursorsScratch[b] = headArr[bMin + b]!;
  }
  while (true) {
    let best = 0x7fffffff;
    let bestB = -1;
    for (let b = 0; b < span; b += 1) {
      const cur = yBandCursorsScratch[b]!;
      if (cur !== -1 && cur < best) {
        best = cur;
        bestB = b;
      }
    }
    if (bestB < 0) {
      break;
    }
    outBuf[count] = best;
    count += 1;
    yBandCursorsScratch[bestB] = nextArr[best]!;
  }
  return count;
}

function lowerBoundClusterX(lo: number, hi: number): number {
  const arr = clusterMemberXScratch;
  const target = sepHelperF64Scratch[0]!;
  let l = lo;
  let r = hi;
  while (l < r) {
    const mid = (l + r) >>> 1;
    if (arr[mid]! < target) {
      l = mid + 1;
    } else {
      r = mid;
    }
  }
  return l;
}

function upperBoundClusterX(lo: number, hi: number): number {
  const arr = clusterMemberXScratch;
  const target = sepHelperF64Scratch[0]!;
  let l = lo;
  let r = hi;
  while (l < r) {
    const mid = (l + r) >>> 1;
    if (arr[mid]! <= target) {
      l = mid + 1;
    } else {
      r = mid;
    }
  }
  return l;
}

function hasHitId(hitIds: readonly number[], id: number): boolean {
  for (let i = 0; i < hitIds.length; i += 1) {
    if (hitIds[i] === id) {
      return true;
    }
  }
  return false;
}

function isFissionExempt(proj: Projectile, id: number): boolean {
  const exempt = proj.fissionExemptIds;
  return exempt !== undefined && hasHitId(exempt, id);
}

/**
 * In-place zero-GC pruning of expired returning_blade fission exemptions (4e913f8c #1).
 * - On hover->return (`dropOnEqual === true`): keeps only entries with `untilTick > currentTick`
 *   so older outbound/early-hover offspring become hittable on return while fresh final-hover
 *   kills preserve their `dt=1..5` grace.
 * - On return ticks (`dropOnEqual === false`): drops entries once `currentTick > untilTick`.
 */
function pruneFissionExemptByTick(
  proj: Projectile,
  currentTick: number,
  dropOnEqual: boolean,
): void {
  const exempt = proj.fissionExemptIds;
  if (exempt === undefined) {
    return;
  }
  const untilTicks = proj.fissionExemptUntilTicks;
  if (untilTicks !== undefined && untilTicks.length === exempt.length) {
    let write = 0;
    let maxUntil = -1;
    for (let i = 0; i < exempt.length; i += 1) {
      const until = untilTicks[i]!;
      const keep = dropOnEqual ? until > currentTick : until >= currentTick;
      if (keep) {
        if (write !== i) {
          exempt[write] = exempt[i]!;
          untilTicks[write] = until;
        }
        if (until > maxUntil) {
          maxUntil = until;
        }
        write += 1;
      }
    }
    if (write === 0) {
      proj.fissionExemptIds = undefined;
      proj.fissionExemptUntilTicks = undefined;
      proj.fissionExemptUntilTick = undefined;
    } else {
      exempt.length = write;
      untilTicks.length = write;
      proj.fissionExemptUntilTick = maxUntil;
    }
    return;
  }
  if (
    proj.fissionExemptUntilTick === undefined ||
    (dropOnEqual
      ? currentTick >= proj.fissionExemptUntilTick
      : currentTick > proj.fissionExemptUntilTick)
  ) {
    proj.fissionExemptIds = undefined;
    proj.fissionExemptUntilTicks = undefined;
    proj.fissionExemptUntilTick = undefined;
  }
}

function getCanonicalSplitModsMap(
  primaryPool: readonly AnyUpgradeCardDef[],
): ReadonlyMap<string, SplitCardMult> {
  const cached = canonicalSplitModsCache.get(primaryPool);
  if (cached !== undefined) {
    return cached;
  }
  const map = new Map<string, SplitCardMult>();
  const seen = new Set<string>();
  const addCard = (card: AnyUpgradeCardDef): void => {
    if (seen.has(card.id)) {
      return;
    }
    seen.add(card.id);
    const effects = card.ruleHook.effects;
    let damageMult = 1;
    let blastRadiusMult = 1;
    let hasSplit = false;
    for (let j = 0; j < effects.length; j += 1) {
      const eff = effects[j];
      if (
        eff !== null &&
        eff !== undefined &&
        typeof eff === 'object' &&
        eff.kind === 'split_projectile'
      ) {
        hasSplit = true;
        const splitEff = eff as Partial<{
          readonly damageMultiplier: unknown;
          readonly blastRadiusMultiplier: unknown;
        }>;
        const rawDamageMult = splitEff.damageMultiplier;
        const rawBlastMult = splitEff.blastRadiusMultiplier;
        damageMult *= sanitizeFinite(
          typeof rawDamageMult === 'number' ? rawDamageMult : 1,
          1,
          0,
          100,
        );
        blastRadiusMult *= sanitizeFinite(
          typeof rawBlastMult === 'number' ? rawBlastMult : 1,
          1,
          0.05,
          10,
        );
      }
    }
    if (hasSplit) {
      map.set(card.id, { damageMult, blastRadiusMult });
    }
  };
  for (let i = 0; i < primaryPool.length; i += 1) {
    const card = primaryPool[i];
    if (card !== undefined) {
      addCard(card);
    }
  }
  if (primaryPool !== UPGRADE_CARDS) {
    for (let i = 0; i < UPGRADE_CARDS.length; i += 1) {
      addCard(UPGRADE_CARDS[i]!);
    }
  }
  canonicalSplitModsCache.set(primaryPool, map);
  return map;
}

function accumulateSplitProjectileMods(
  state: SimState,
  cardPoolOverride: readonly AnyUpgradeCardDef[] | undefined,
  includeDamageMult: boolean,
): number {
  const appliedUpgrades = state.appliedUpgrades;
  const primaryPool = resolveRegisteredCardPool(state, cardPoolOverride);

  if (isCanonicalCardPool(primaryPool)) {
    const splitMap = getCanonicalSplitModsMap(primaryPool);
    if (splitMap.size === 0) {
      if (includeDamageMult) {
        splitProjModsScratch.damageMult = 1;
        splitProjModsScratch.blastRadiusMult = 1;
      }
      return 1;
    }
    let damageMult = 1;
    let blastRadiusMult = 1;
    for (let i = 0; i < appliedUpgrades.length; i += 1) {
      const mod = splitMap.get(appliedUpgrades[i]!);
      if (mod !== undefined) {
        if (includeDamageMult) {
          damageMult *= mod.damageMult;
        }
        blastRadiusMult *= mod.blastRadiusMult;
      }
    }
    if (includeDamageMult) {
      splitProjModsScratch.damageMult = damageMult;
      splitProjModsScratch.blastRadiusMult = blastRadiusMult;
    }
    return blastRadiusMult;
  }

  const useScratch = !splitLookupScratchInUse;
  const neededIds = useScratch ? splitNeededIdsScratch : new Set<string>();
  const matchedCards = useScratch
    ? splitMatchedCardsScratch
    : new Map<string, AnyUpgradeCardDef>();
  if (useScratch) {
    splitLookupScratchInUse = true;
  }
  let damageMult = 1;
  let blastRadiusMult = 1;
  try {
    neededIds.clear();
    matchedCards.clear();
    for (let i = 0; i < appliedUpgrades.length; i += 1) {
      const cardId: unknown = appliedUpgrades[i];
      if (typeof cardId === 'string') {
        neededIds.add(cardId);
      }
    }
    if (neededIds.size > 0) {
      forEachValidUpgradeCard(primaryPool, (candidate, id) => {
        if (neededIds.has(id) && !matchedCards.has(id)) {
          matchedCards.set(id, candidate);
          if (matchedCards.size === neededIds.size) {
            return false;
          }
        }
        return true;
      });
    }
    const fallbackToBase = primaryPool !== UPGRADE_CARDS;
    for (let i = 0; i < appliedUpgrades.length; i += 1) {
      const cardId: unknown = appliedUpgrades[i];
      if (typeof cardId !== 'string') {
        continue;
      }
      const card =
        matchedCards.get(cardId) ??
        (fallbackToBase ? UPGRADE_CARDS_BY_ID.get(cardId) : undefined);
      if (card === undefined) {
        continue;
      }
      try {
        const ruleHook = card.ruleHook;
        if (ruleHook === null || ruleHook === undefined || typeof ruleHook !== 'object') {
          continue;
        }
        forEachSafeArrayElement(ruleHook.effects, (eff) => {
          if (eff === null || eff === undefined || typeof eff !== 'object') {
            return;
          }
          try {
            const splitEff = eff as Partial<{
              readonly kind: unknown;
              readonly damageMultiplier: unknown;
              readonly blastRadiusMultiplier: unknown;
            }>;
            if (splitEff.kind === 'split_projectile') {
              let rawBlastMult: unknown = 1;
              try {
                rawBlastMult = splitEff.blastRadiusMultiplier;
              } catch {
                rawBlastMult = 1;
              }
              blastRadiusMult *= sanitizeFinite(
                typeof rawBlastMult === 'number' ? rawBlastMult : 1,
                1,
                0.05,
                10,
              );
              if (includeDamageMult) {
                let rawDamageMult: unknown = 1;
                try {
                  rawDamageMult = splitEff.damageMultiplier;
                } catch {
                  rawDamageMult = 1;
                }
                damageMult *= sanitizeFinite(
                  typeof rawDamageMult === 'number' ? rawDamageMult : 1,
                  1,
                  0,
                  100,
                );
              }
            }
          } catch {
            // Ignore malformed/throwing effect entry on TOCTOU read.
          }
        });
      } catch {
        // Ignore malformed/throwing ruleHook/effects on TOCTOU read.
      }
    }
  } finally {
    neededIds.clear();
    matchedCards.clear();
    if (useScratch) {
      splitLookupScratchInUse = false;
    }
  }
  if (includeDamageMult) {
    splitProjModsScratch.damageMult = damageMult;
    splitProjModsScratch.blastRadiusMult = blastRadiusMult;
  }
  return blastRadiusMult;
}

function computeSplitProjectileMods(
  state: SimState,
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
): { readonly damageMult: number; readonly blastRadiusMult: number } {
  splitProjModsScratch.damageMult = 1;
  splitProjModsScratch.blastRadiusMult = 1;
  if (state.appliedUpgrades.length === 0) {
    return splitProjModsScratch;
  }
  accumulateSplitProjectileMods(state, cardPoolOverride, true);
  return splitProjModsScratch;
}

export function getEffectiveTurretBlastRadius(
  state: SimState,
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
): number {
  const baseBlastRadius = sanitizeFinite(state.turret.spec.blastRadius ?? 0, 0, 0, 10_000);
  if (baseBlastRadius <= 0 || state.appliedUpgrades.length === 0) {
    return baseBlastRadius;
  }
  let blastRadiusMult = accumulateSplitProjectileMods(state, cardPoolOverride, false);
  const em = state.expansionMods;
  if (
    em !== undefined &&
    em.hasRedlineGovernor === true &&
    state.turret.spec.delivery === 'delayed_mortar' &&
    !state.turret.overheated
  ) {
    const maxHeat = sanitizeFinite(state.turret.spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
    const curHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
    const heatRatio = maxHeat > 0 ? clamp(curHeat / maxHeat, 0, 1) : 0;
    const redlineMinRatio = clamp(
      sanitizeFinite(state.turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
      0,
      1,
    );
    const forcedRatio = clamp(
      sanitizeFinite(em.redlineGovForcedOverheatRatio ?? 0.9, 0.9, 0.1, 1),
      0.1,
      1,
    );
    if (heatRatio >= redlineMinRatio - 1e-9 && heatRatio < forcedRatio - 1e-9) {
      blastRadiusMult *= sanitizeFinite(em.redlineGovMortarBlastMult ?? 1.15, 1.15, 0.1, 10);
    }
  }
  if (
    em !== undefined &&
    em.hasScorchFuelAir === true &&
    state.turret.spec.delivery === 'delayed_mortar'
  ) {
    blastRadiusMult *= sanitizeFinite(em.fuelAirMortarBlastMult ?? 0.95, 0.95, 0.1, 10);
  }
  return baseBlastRadius * blastRadiusMult;
}

function clampPointWithinRange(
  x: number,
  y: number,
  originX: number,
  originY: number,
  maxRange: number,
  roadLeft: number,
  roadRight: number,
  minY: number,
  maxY: number,
): { readonly x: number; readonly y: number } {
  let cx = clamp(x, roadLeft, roadRight);
  let cy = clamp(y, minY, maxY);
  if (maxRange > 0) {
    const dx = cx - originX;
    const dy = cy - originY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRange && dist > 1e-6) {
      const scale = maxRange / dist;
      cx = clamp(originX + dx * scale, roadLeft, roadRight);
      cy = clamp(originY + dy * scale, minY, maxY);
    }
  }
  return { x: cx, y: cy };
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

const AEGIS_RECHARGE_CUT_ON_KILL_MAX_SEC = 1.5;
const AEGIS_MIN_RECHARGE_FLOOR_SEC = 1.5;
const AEGIS_MIN_RECHARGE_DEFAULT_SEC = 2.0;
const AEGIS_HEAT_REFUND_ON_BLOCK_MAX = 40;

function getAegisRechargeTicks(state: SimState): number {
  const sec = sanitizeFinite(state.cardMods.aegisRechargeSec, 0, 0, 1_000);
  return sec > 0 ? Math.max(1, Math.round(sec * TICK_RATE)) : 0;
}

function resetAegisKillCutUsedTicks(cm: CardModifiers): void {
  if (cm.aegisKillCutUsedTicks !== undefined) {
    cm.aegisKillCutUsedTicks = undefined;
  }
}

function getAegisMinRechargeTicks(state: SimState, aegisTicks: number): number {
  const rechargeSec = sanitizeFinite(state.cardMods.aegisRechargeSec, 0, 0, 1_000);
  if (aegisTicks <= 0 || rechargeSec <= 0) {
    return aegisTicks;
  }
  const minLower = Math.min(rechargeSec, AEGIS_MIN_RECHARGE_FLOOR_SEC);
  const defaultMin = Math.min(rechargeSec, AEGIS_MIN_RECHARGE_DEFAULT_SEC);
  const rawMin = state.cardMods.aegisMinRechargeSec;
  const minSec =
    rawMin === undefined
      ? defaultMin
      : sanitizeFinite(rawMin, defaultMin, minLower, rechargeSec);
  const minTicks = Math.max(1, Math.round(minSec * TICK_RATE));
  return Math.min(aegisTicks, minTicks);
}

function consumeAegisPlateBlock(state: SimState, aegisTicks: number): void {
  const cm = state.cardMods;
  cm.aegisReady = false;
  cm.aegisCooldownTicks = aegisTicks;
  resetAegisKillCutUsedTicks(cm);

  const rawRefund = cm.aegisHeatRefundOnBlock;
  if (rawRefund === undefined) {
    return;
  }
  const refund = sanitizeFinite(rawRefund, 0, 0, AEGIS_HEAT_REFUND_ON_BLOCK_MAX);
  if (refund <= 0) {
    return;
  }
  const turret = state.turret;
  // Match #02 kill_heat_vent and #15 hit_triggered_counter_salvo overheat semantics:
  // only vent barrel heat while not overheated (never spuriously cancels/shaves overheat lock)
  // and remain a strict zero-side-effect no-op when turret.heat <= 0.
  if (turret.overheated) {
    return;
  }
  const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  if (curHeat <= 0) {
    return;
  }
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  // [R94-1] Under #07 cold_bore_burst, #13 optional aegisHeatRefundOnBlock cannot refund
  // inside or pull turret heat down into the cold-bore band.
  const coldFloorHeat = resolveColdBoreHeatFloor(cm.coldBoreColdThreshold, maxHeat);
  if (coldFloorHeat > 0 && curHeat <= coldFloorHeat) {
    return;
  }
  const cappedForCold =
    coldFloorHeat > 0 ? Math.min(refund, Math.max(0, curHeat - coldFloorHeat)) : refund;
  if (cappedForCold <= 0) {
    return;
  }
  const redlinePreHeat =
    deferKillVentInAsherStep && pendingIncomingHeatInAsherStep > 0
      ? curHeat + pendingIncomingHeatInAsherStep
      : undefined;
  const allowedRefund = clampExpansionHeatRefund(state, cappedForCold, curHeat, redlinePreHeat);
  if (allowedRefund <= 0) {
    return;
  }
  const cryoFloor = resolveCryoInversionHeatFloor(state);
  const minFloor = Math.max(coldFloorHeat, cryoFloor);
  turret.heat =
    minFloor > 0
      ? Math.min(curHeat, Math.max(minFloor, curHeat - allowedRefund))
      : Math.max(0, curHeat - allowedRefund);
  syncTurretThrottleDerived(turret, state);
}

function applyAegisKillRechargeCut(state: SimState): void {
  if (state.phase !== 'combat' || state.hp <= 0) {
    return;
  }
  const cm = state.cardMods;
  if (cm.aegisReady) {
    return;
  }
  const rawCutSec = cm.aegisRechargeCutOnKillSec;
  if (rawCutSec === undefined) {
    return;
  }
  const cutSec = sanitizeFinite(rawCutSec, 0, 0, AEGIS_RECHARGE_CUT_ON_KILL_MAX_SEC);
  if (cutSec <= 0) {
    return;
  }
  const aegisTicks = getAegisRechargeTicks(state);
  if (aegisTicks <= 0) {
    return;
  }
  const cutTicks = Math.round(cutSec * TICK_RATE);
  if (cutTicks <= 0) {
    return;
  }
  const curCd = Math.trunc(sanitizeFinite(cm.aegisCooldownTicks, aegisTicks, 0, 1_000_000));
  if (curCd <= 0) {
    return;
  }
  const minRechargeTicks = getAegisMinRechargeTicks(state, aegisTicks);
  const maxKillCutTicks = Math.max(0, aegisTicks - minRechargeTicks);
  if (maxKillCutTicks <= 0) {
    return;
  }
  const rawUsed = cm.aegisKillCutUsedTicks;
  const usedCutTicks =
    rawUsed === undefined
      ? 0
      : Number.isFinite(rawUsed) && rawUsed >= 0
        ? Math.min(maxKillCutTicks, Math.trunc(rawUsed))
        : maxKillCutTicks;
  const remainingCutBudget = Math.max(0, maxKillCutTicks - usedCutTicks);
  if (remainingCutBudget <= 0) {
    return;
  }
  const actualCut = Math.min(curCd, cutTicks, remainingCutBudget);
  if (actualCut <= 0) {
    return;
  }
  const nextCd = curCd - actualCut;
  if (nextCd <= 0) {
    cm.aegisReady = true;
    cm.aegisCooldownTicks = 0;
    resetAegisKillCutUsedTicks(cm);
  } else {
    cm.aegisCooldownTicks = nextCd;
    cm.aegisKillCutUsedTicks = usedCutTicks + actualCut;
  }
}

function fillEffectiveCritStats(state: SimState): void {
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
  const bonusChance = stacks * sanitizeFinite(cm.offspringCritChancePerKill, 0, 0, 1);
  const bonusMult = stacks * sanitizeFinite(cm.offspringCritMultPerKill, 0, 0, 100);
  const em = state.expansionMods;
  critStatsScratch.critChance = em?.hasWeldDroneBay === true && (em.weldCritChanceOverride ?? 0) <= 0
    ? 0 : clamp(sanitizeFinite(spec.critChance, DEFAULT_TURRET_SPEC.critChance, 0, 1) + bonusChance, 0, 1);
  let effCritMult = Math.max(
    1,
    sanitizeFinite(spec.critMultiplier, DEFAULT_TURRET_SPEC.critMultiplier, 1, 100) +
      bonusMult +
      getKilnDraftCritMultBonusExpansion(state),
  );
  if (em?.hasClusterCinderlets === true) {
    const cap = sanitizeFinite(em.cinderletMaxCritMultCap ?? 1.28, 1.28, 1, 10);
    if (effCritMult > cap) effCritMult = cap;
  }
  critStatsScratch.critMultiplier = effCritMult;
}

function isSimDefeated(state: SimState): boolean {
  return state.phase === 'defeat' || state.hp <= 0;
}

function triggerDefeat(state: SimState, events: SimEvent[]): void {
  state.hp = 0;
  if (state.phase === 'defeat') {
    return;
  }
  state.phase = 'defeat';
  state.summary = {
    outcome: 'defeat',
    finalTide: state.tide,
    kills: state.kills,
    score: state.score,
    scrap: state.scrap,
    elapsedMs: state.elapsedMs,
  };
  events.push({
    type: 'run_end',
    tick: state.tick,
    outcome: 'defeat',
    finalTide: state.tide,
    kills: state.kills,
    score: state.score,
  });
}

function clampRoadX(
  x: number,
  radius: number,
  roadLeft: number,
  roadRight: number,
): number {
  const minX = roadLeft + radius;
  const maxX = roadRight - radius;
  if (minX > maxX) {
    return (roadLeft + roadRight) * 0.5;
  }
  return clamp(x, minX, maxX);
}

function clampMoverX(
  x: number,
  radius: number,
  preX: number,
  roadLeft: number,
  roadRight: number,
): number {
  const roadMin = roadLeft + radius;
  const roadMax = roadRight - radius;
  if (roadMin > roadMax) {
    return (roadLeft + roadRight) * 0.5;
  }
  const minX = Math.max(roadMin, preX - MAX_TICK_LATERAL_STEP);
  const maxX = Math.min(roadMax, preX + MAX_TICK_LATERAL_STEP);
  if (minX > maxX) {
    return clamp(x, roadMin, roadMax);
  }
  return clamp(x, minX, maxX);
}

function updateTurretAim(state: SimState, input: SimInput): void {
  const aimX = input.aimX;
  const aimY = input.aimY;
  if (
    typeof aimX !== 'number' ||
    aimX - aimX !== 0 ||
    typeof aimY !== 'number' ||
    aimY - aimY !== 0
  ) {
    return;
  }
  const turret = state.turret;
  const maxAimY = turret.y - AIM_Y_MIN_OFFSET;
  const clampedAimY = aimY < maxAimY ? aimY : maxAimY;
  const dx = aimX - turret.x;
  const dy = clampedAimY - turret.y;
  const angle = dx === 0 && dy < 0 ? DEFAULT_AIM_ANGLE : Math.atan2(dy, dx);
  const nextAngle =
    angle < MIN_AIM_ANGLE ? MIN_AIM_ANGLE : angle > MAX_AIM_ANGLE ? MAX_AIM_ANGLE : angle;
  if (turret.aimAngle !== nextAngle) {
    turret.aimAngle = nextAngle;
  }
}

interface SweptHitCandidate {
  readonly asher: Asher;
  tHit: number;
  distSqFromStart: number;
  hitX: number;
  hitY: number;
}

function testSweptSegmentCircleInto(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  combinedRadius: number,
  out: { tHit: number; hitX: number; hitY: number },
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const rSq = combinedRadius * combinedRadius;

  const segLenSq = dx * dx + dy * dy;
  let tClosest = 0;
  if (segLenSq > 0) {
    tClosest = clamp(-((fx * dx + fy * dy) / segLenSq), 0, 1);
  }
  const closestX = ax + tClosest * dx;
  const closestY = ay + tClosest * dy;
  const distSq = (closestX - cx) * (closestX - cx) + (closestY - cy) * (closestY - cy);

  if (!(distSq <= rSq)) {
    return false;
  }

  const c = fx * fx + fy * fy - rSq;
  let tHit = 0;
  if (c > 0 && segLenSq > 0) {
    const b = 2 * (fx * dx + fy * dy);
    const disc = Math.max(0, b * b - 4 * segLenSq * c);
    tHit = clamp((-b - Math.sqrt(disc)) / (2 * segLenSq), 0, 1);
  }

  out.tHit = tHit;
  out.hitX = ax + tHit * dx;
  out.hitY = ay + tHit * dy;
  return true;
}

function enterTurretOverheat(state: SimState, events: SimEvent[]): void {
  const turret = state.turret;
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const unlockRatio = sanitizeFinite(
    turret.spec.overheatUnlockRatio,
    DEFAULT_TURRET_SPEC.overheatUnlockRatio,
    0,
    1,
  );
  const overheatCoolRate =
    sanitizeOverheatCoolRate(turret.spec.overheatCoolRate) * getOverheatCoolRateMultExpansion(state);
  const baseCoolSec =
    overheatCoolRate > 0 ? (maxHeat * Math.max(0, 1 - unlockRatio)) / overheatCoolRate : 0;
  const extraLockSec = sanitizeFinite(state.cardMods.overheatExtraLockSec, 0, 0, 1_000);
  const extraLockTicks = Math.round(extraLockSec * TICK_RATE);

  const cm = state.cardMods;
  const thermalCap = resolveThermalShieldOverheatBuyoutExpansion(state);
  if (thermalCap.cancelled) {
    turret.heat = thermalCap.resetHeat;
    turret.overheated = false;
    turret.overheatExtraLockTicks = 0;
    turret.overheatCycleInitialLockSec = 0;
    turret.overheatCycleLockCutUsedSec = 0;
    syncTurretThrottleDerived(turret, state);
    events.push({
      type: 'thermal_shield_capacitor',
      tick: state.tick,
      barrierConsumed: thermalCap.consumed,
      cancelledOverheat: true,
      lockCutSec: 0,
      resultingHeat: turret.heat,
    });
    return;
  }

  turret.heat = maxHeat;
  turret.overheated = true;
  turret.ceaseFireTicks = undefined;
  turret.overheatCycleInitialLockSec = baseCoolSec + extraLockTicks / TICK_RATE;
  turret.overheatCycleLockCutUsedSec = 0;
  cm.fieldRepairHoldTicks = 0;
  clearFieldRepairEmpowerAll(cm);
  clearOffspringCritPrimeState(cm);
  cm.ventBarrierArmed = false;
  if (
    cm.hasManualVentBarrier ||
    state.expansionMods?.hasAegisDischarge === true ||
    state.expansionMods?.hasBulwarkSlam === true
  ) {
    cm.ventBarrierHp = 0;
  }
  onEnterOverheatExpansion(state);
  events.push({
    type: 'overheat',
    tick: state.tick,
    entered: true,
  });

  if (cm.hasManualVentBarrier && state.hp > 0 && !isBulkheadInvulnerableExpansion(state)) {
    const rawSelfDmg = sanitizeFinite(cm.ventBarrierOverheatSelfDamage, 0, 0, 1_000_000);
    if (rawSelfDmg > 0) {
      const incomingMult = sanitizeFinite(cm.incomingDamageMultiplier, 1, 0, 100);
      let selfDmg = round2(rawSelfDmg * incomingMult);
      if (selfDmg > 0) {
        const hpBefore = sanitizeFinite(state.hp, 0, 0, 1_000_000_000);
        const preClampSelfDmg = selfDmg;
        const candidateHp = normalizeHp(hpBefore - selfDmg, state.maxHp);
        const savedByBulkhead = candidateHp <= 0 && tryTriggerEmergencyBulkheadExpansion(state, events, true, true);
        if (savedByBulkhead) {
          selfDmg = Math.max(0, round2(hpBefore - state.hp));
        } else {
          state.hp = candidateHp;
        }
        state.tideState.breachedInTide += 1;
        const prevHullLoss = sanitizeFinite(
          state.tideState.hullLossInTide ?? 0,
          0,
          0,
          1_000_000_000,
        );
        const safeMaxHpForLoss = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
        const bulkheadMinLossRatio = clamp(
          sanitizeFinite(state.expansionMods?.bulkheadMinHullLossRatio ?? 0.1, 0.1, 0, 1),
          0,
          1,
        );
        state.tideState.hullLossInTide = savedByBulkhead
          ? round2(Math.max(prevHullLoss + preClampSelfDmg, safeMaxHpForLoss * bulkheadMinLossRatio))
          : round2(prevHullLoss + selfDmg);
        // Self-burn bypasses Aegis plate, but resets recharge timer if the plate is currently recharging
        if (!cm.aegisReady) {
          const aegisTicks = getAegisRechargeTicks(state);
          if (aegisTicks > 0) {
            cm.aegisCooldownTicks = aegisTicks;
            resetAegisKillCutUsedTicks(cm);
          }
        }
        events.push({
          type: 'turret_hit',
          tick: state.tick,
          targetId: 0,
          damage: selfDmg,
          remainingHp: state.hp,
          sourceX: turret.x,
          sourceY: turret.y,
          isSelfBurn: true,
        });
        if (!savedByBulkhead && state.hp <= 0) {
          triggerDefeat(state, events);
          return;
        }
      }
    }
  }

  if (state.phase === 'defeat') {
    return;
  }

  triggerOverheatBlast(state, events);

  if (isSimDefeated(state)) {
    return;
  }

  if (thermalCap.active && thermalCap.consumed > 0 && thermalCap.cutTicks > 0 && turret.overheated) {
    // Cap partial (< cancelThreshold) lock reduction to <= 65% of total lock & keep heat strictly above unlockThreshold
    // so partial buyout NEVER instant-unlocks on the same tick or outperforms full >= 40 shield cancellation.
    const totalInitialLockSec = sanitizeFinite(
      turret.overheatCycleInitialLockSec ?? 0,
      0,
      0,
      1_000_000_000,
    );
    const maxPartialCutSec = Math.max(0, totalInitialLockSec * 0.65);
    const clampedCutSec = Math.min(thermalCap.cutSec, maxPartialCutSec);
    let remTicks = Math.max(0, Math.round(clampedCutSec * TICK_RATE));
    let curExtra = Math.max(
      0,
      Math.trunc(sanitizeFinite(turret.overheatExtraLockTicks, 0, 0, 1_000_000)),
    );
    if (curExtra > 0) {
      const shaved = Math.min(curExtra, remTicks);
      curExtra -= shaved;
      remTicks -= shaved;
      turret.overheatExtraLockTicks = curExtra;
    }
    const unlockThreshold = maxHeat * unlockRatio;
    const minPartialHeat = Math.min(maxHeat, unlockThreshold + Math.max(1, maxHeat * 0.08));
    if (remTicks > 0 && overheatCoolRate > 0) {
      const heatCut = overheatCoolRate * (remTicks * FIXED_DT);
      turret.heat = Math.max(minPartialHeat, turret.heat - heatCut);
    }
    const prevUsedCutSec = sanitizeFinite(
      turret.overheatCycleLockCutUsedSec ?? 0,
      0,
      0,
      1_000_000_000,
    );
    turret.overheatCycleInitialLockSec = totalInitialLockSec;
    turret.overheatCycleLockCutUsedSec = Math.min(totalInitialLockSec, prevUsedCutSec + clampedCutSec);
    syncTurretThrottleDerived(turret, state);
    events.push({
      type: 'thermal_shield_capacitor',
      tick: state.tick,
      barrierConsumed: thermalCap.consumed,
      cancelledOverheat: false,
      lockCutSec: Math.round(clampedCutSec * 10_000) / 10_000,
      resultingHeat: turret.heat,
    });
  }
}

function applyKillHeatVent(
  state: SimState,
  events: SimEvent[],
  fromOverheatBlast = false,
): void {
  const rawKillRefund = sanitizeFinite(state.killHeatRefund, 0, 0, 1_000_000);
  const cutSec = sanitizeFinite(state.cardMods.killOverheatCutSec, 0, 0, 1_000);
  if (rawKillRefund <= 0 && cutSec <= 0) {
    return;
  }

  const turret = state.turret;
  // Block overheat_blast (and its corpse-shrapnel cascades) from shaving overheat lock or venting on overheat entry
  if (turret.overheated && fromOverheatBlast) {
    return;
  }

  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const currentHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);

  if (!turret.overheated) {
    const maxPerSec = sanitizeFinite(state.cardMods.killHeatRefundMaxPerSec, 0, 0, 1_000_000);
    let budget =
      maxPerSec > 0 ? sanitizeFinite(state.cardMods.killHeatRefundBudget, 0, 0, maxPerSec) : 0;
    const cappedRefund = maxPerSec > 0 ? Math.min(rawKillRefund, budget) : rawKillRefund;
    const coldFloorHeat = resolveColdBoreHeatFloor(
      state.cardMods.coldBoreColdThreshold,
      maxHeat,
    );
    const redlinePreHeat =
      deferKillVentInAsherStep && pendingIncomingHeatInAsherStep > 0
        ? currentHeat + pendingIncomingHeatInAsherStep
        : undefined;
    if (coldFloorHeat > 0) {
      // [R91-1] Under #07 cold_bore_burst, #02 kill_heat_vent cannot refund inside/below the
      // cold-bore band (preserving killHeatRefundBudget and queuing no deferred remainder)
      // and clamps refunds from above strictly above the cold-bore threshold.
      if (currentHeat <= coldFloorHeat) {
        return;
      }
      const maxVentable = Math.max(0, currentHeat - coldFloorHeat);
      const vented = clampExpansionHeatRefund(
        state,
        Math.min(maxVentable, cappedRefund),
        currentHeat,
        redlinePreHeat,
      );
      if (vented <= 0) {
        return;
      }
      const cryoFloor = resolveCryoInversionHeatFloor(state);
      const minFloor = Math.max(coldFloorHeat, cryoFloor);
      const nextHeat = Math.max(minFloor, currentHeat - vented);
      const actualVented = Math.max(0, currentHeat - nextHeat);
      turret.heat = nextHeat;
      if (maxPerSec > 0 && actualVented > 0) {
        budget = Math.max(0, budget - actualVented);
        state.cardMods.killHeatRefundBudget = budget;
      }
      syncTurretThrottleDerived(turret, state);
      return;
    }
    if (cappedRefund > 0 && isRedlineGovernorCoolingLocked(state, redlinePreHeat)) {
      return;
    }
    const cryoFloor = resolveCryoInversionHeatFloor(state);
    const allowedRefund =
      cappedRefund > 0
        ? clampExpansionHeatRefund(state, cappedRefund, currentHeat, redlinePreHeat)
        : 0;
    const nextHeat =
      cryoFloor > 0
        ? currentHeat <= cryoFloor
          ? currentHeat
          : Math.max(cryoFloor, currentHeat - allowedRefund)
        : Math.max(0, currentHeat - Math.min(currentHeat, allowedRefund));
    const vented = Math.max(0, currentHeat - nextHeat);
    if (vented > 0) {
      turret.heat = nextHeat;
      if (maxPerSec > 0) {
        budget = Math.max(0, budget - vented);
        state.cardMods.killHeatRefundBudget = budget;
      }
    }
    if (deferKillVentInAsherStep && !fromOverheatBlast && cappedRefund > vented) {
      pendingKillVentRemainderScratch += cappedRefund - vented;
    }
    syncTurretThrottleDerived(turret, state);
    return;
  }

  const unlockRatio = sanitizeFinite(
    turret.spec.overheatUnlockRatio,
    DEFAULT_TURRET_SPEC.overheatUnlockRatio,
    0,
    1,
  );
  const unlockThreshold = maxHeat * unlockRatio;
  const overheatCoolRate =
    sanitizeOverheatCoolRate(turret.spec.overheatCoolRate) * getOverheatCoolRateMultExpansion(state);
  let extraLockTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(turret.overheatExtraLockTicks, 0, 0, 1_000_000)),
  );

  const maxLockCutRatio = sanitizeFinite(state.cardMods.killOverheatMaxLockCutRatio, 0, 0, 1);
  let usedCycleCutSec = 0;
  let remCycleCutSec = Number.POSITIVE_INFINITY;
  let hasCycleLockCap = false;
  if (maxLockCutRatio > 0) {
    const baseCoolSec =
      overheatCoolRate > 0 ? Math.max(0, maxHeat - unlockThreshold) / overheatCoolRate : 0;
    const rawInitial = turret.overheatCycleInitialLockSec;
    const computedInitial = Math.min(1_000_000_000, baseCoolSec + extraLockTicks / TICK_RATE);
    const initialLockSec =
      rawInitial !== undefined && Number.isFinite(rawInitial) && rawInitial > 0
        ? Math.min(1_000_000_000, rawInitial)
        : computedInitial;
    if (initialLockSec > 0) {
      hasCycleLockCap = true;
      // Latch computed initialLockSec once for externally/manually overheated turrets so it never shrinks on subsequent kills
      if (rawInitial === undefined || !Number.isFinite(rawInitial) || rawInitial <= 0) {
        turret.overheatCycleInitialLockSec = initialLockSec;
      }
      const cycleBudgetCapSec = initialLockSec * maxLockCutRatio;
      const rawUsed = turret.overheatCycleLockCutUsedSec;
      // Fail closed on corrupted non-finite/negative usedCycleCutSec (never reset Infinity back to 0)
      usedCycleCutSec =
        rawUsed === undefined
          ? 0
          : Number.isFinite(rawUsed) && rawUsed >= 0
            ? Math.min(1_000_000_000, rawUsed)
            : cycleBudgetCapSec;
      remCycleCutSec = Math.max(0, cycleBudgetCapSec - usedCycleCutSec);
      if (remCycleCutSec <= 1e-9) {
        return;
      }
    }
  }

  // [C4-2] While overheated, kill_heat_vent applies ONLY overheatLockCutSec (never double-deducts rawKillRefund),
  // bounded strictly by maxLockCutRatio (50% of original overheat lock duration) and decoupled from killHeatRefundBudget.
  if (cutSec > 0 && remCycleCutSec > 1e-9) {
    const effectiveCutSec = hasCycleLockCap ? Math.min(cutSec, remCycleCutSec) : cutSec;
    if (effectiveCutSec > 0) {
      const cutTicks = effectiveCutSec * TICK_RATE;
      if (extraLockTicks > 0) {
        const consumedTicks = Math.min(extraLockTicks, cutTicks);
        const wouldExceedCycleCap =
          hasCycleLockCap && Math.round(consumedTicks) / TICK_RATE > remCycleCutSec + 1e-9;
        const nextExtraLockTicks =
          (hasCycleLockCap && effectiveCutSec < cutSec) || wouldExceedCycleCap
            ? Math.max(0, extraLockTicks - Math.floor(consumedTicks + 1e-9))
            : Math.max(0, Math.round(extraLockTicks - consumedTicks));
        const shavedTicks = Math.max(0, extraLockTicks - nextExtraLockTicks);
        extraLockTicks = nextExtraLockTicks;
        if (shavedTicks > 0 && hasCycleLockCap) {
          const shavedSec = shavedTicks / TICK_RATE;
          usedCycleCutSec += shavedSec;
          remCycleCutSec = Math.max(0, remCycleCutSec - shavedSec);
        }
        const remSec = Math.min(
          remCycleCutSec,
          Math.max(0, (cutTicks - consumedTicks) / TICK_RATE),
        );
        if (remSec > 0 && overheatCoolRate > 0) {
          const rawHeatCut = overheatCoolRate * remSec;
          const remAboveUnlock = Math.max(0, currentHeat - unlockThreshold);
          const actualHeatCut = Math.min(remAboveUnlock, rawHeatCut);
          turret.heat =
            actualHeatCut >= remAboveUnlock && remAboveUnlock > 0
              ? Math.min(currentHeat, unlockThreshold)
              : Math.max(0, currentHeat - actualHeatCut);
          if (hasCycleLockCap && actualHeatCut > 0) {
            const cutHeatSec = actualHeatCut / overheatCoolRate;
            usedCycleCutSec += cutHeatSec;
            remCycleCutSec = Math.max(0, remCycleCutSec - cutHeatSec);
          }
        }
      } else if (overheatCoolRate > 0) {
        const rawHeatCut = overheatCoolRate * effectiveCutSec;
        const remAboveUnlock = Math.max(0, currentHeat - unlockThreshold);
        const actualHeatCut = Math.min(remAboveUnlock, rawHeatCut);
        turret.heat =
          actualHeatCut >= remAboveUnlock && remAboveUnlock > 0
            ? Math.min(currentHeat, unlockThreshold)
            : Math.max(0, currentHeat - actualHeatCut);
        if (hasCycleLockCap && actualHeatCut > 0) {
          const cutHeatSec = actualHeatCut / overheatCoolRate;
          usedCycleCutSec += cutHeatSec;
          remCycleCutSec = Math.max(0, remCycleCutSec - cutHeatSec);
        }
      }
    }
  }
  turret.overheatExtraLockTicks = extraLockTicks;
  if (hasCycleLockCap) {
    turret.overheatCycleLockCutUsedSec = usedCycleCutSec;
  }

  if (turret.overheatExtraLockTicks <= 0 && turret.heat <= unlockThreshold + 1e-9) {
    turret.overheatExtraLockTicks = 0;
    turret.overheated = false;
    turret.overheatCycleInitialLockSec = 0;
    turret.overheatCycleLockCutUsedSec = 0;
    turret.fireCooldown = 0;
    turret.fireCooldownTier = clampThrottleTier(turret.throttleTier);
    turret.ceaseFireTicks = undefined;
    events.push({
      type: 'overheat',
      tick: state.tick,
      entered: false,
    });
  }
  syncTurretThrottleDerived(turret, state);
}

function applyMutualFragilityKillHeatRefund(
  state: SimState,
  preKillHeat?: number,
  preKillOverheated?: boolean,
): void {
  const cm = state.cardMods;
  const rawRefund = cm.mutualFragilityKillHeatRefund;
  if (rawRefund === undefined || !Number.isFinite(rawRefund) || rawRefund <= 0) {
    return;
  }
  // [R85-4 / AX-R1-1] When #02 kill_heat_vent provides positive non-overheat kill refund, skip duplicate #20 refund
  // without touching #02's killHeatRefundBudget so #02 + #20 matches solo #02 heat cooling with zero regression.
  const killVentRefund = sanitizeFinite(state.killHeatRefund, 0, 0, 1_000_000);
  if (killVentRefund > 0) {
    return;
  }
  const turret = state.turret;
  if (turret.overheated || preKillOverheated === true) {
    return;
  }
  const curHeat = turret.heat;
  if (!Number.isFinite(curHeat) || curHeat <= 0) {
    return;
  }
  // #22 chassis-redline-governor locks cooling strictly to base coolRate inside Redline (>= redlineMinRatio)
  const em = state.expansionMods;
  if (em !== undefined && em.hasRedlineGovernor === true) {
    const maxHeat = sanitizeFinite(
      turret.spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    if (maxHeat > 0) {
      let checkHeat =
        preKillHeat !== undefined && Number.isFinite(preKillHeat)
          ? Math.max(curHeat, preKillHeat)
          : curHeat;
      if (deferKillVentInAsherStep && pendingIncomingHeatInAsherStep > 0) {
        checkHeat = Math.max(checkHeat, curHeat + pendingIncomingHeatInAsherStep);
      }
      const heatRatio = clamp(checkHeat / maxHeat, 0, 1);
      const redlineMinRatio = clamp(
        sanitizeFinite(turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
        0,
        1,
      );
      if (heatRatio >= redlineMinRatio - 1e-9) {
        return;
      }
    }
  }
  // [R85-4] #26 chassis-cryo-inversion-core inverts Redline into the low-heat band (<= redlineMaxRatio);
  // never refund inside/below Cryo Redline or pull heat from above back down into it.
  let cryoHeatFloor = 0;
  if (em !== undefined && em.hasCryoInversion === true) {
    const maxHeat = sanitizeFinite(
      turret.spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    if (maxHeat > 0) {
      const checkHeat =
        preKillHeat !== undefined && Number.isFinite(preKillHeat)
          ? Math.min(curHeat, preKillHeat)
          : curHeat;
      const heatRatio = clamp(checkHeat / maxHeat, 0, 1);
      const cryoMinRatio = clamp(sanitizeFinite(turret.redlineMinRatio, 0.1, 0, 1), 0, 1);
      const cryoMaxRatio = clamp(
        sanitizeFinite(turret.redlineMaxRatio, 0.35, cryoMinRatio, 1),
        cryoMinRatio,
        1,
      );
      if (heatRatio <= cryoMaxRatio + 1e-9) {
        return;
      }
      cryoHeatFloor = maxHeat * cryoMaxRatio;
    }
  }
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  // [R94-1] Under #07 cold_bore_burst, #20 mutual_fragility_pact killHeatRefund cannot vent
  // inside or pull heat down into the cold-bore band, deducting only realized vented budget.
  const coldFloorHeat = resolveColdBoreHeatFloor(cm.coldBoreColdThreshold, maxHeat);
  if (coldFloorHeat > 0 && curHeat <= coldFloorHeat) {
    return;
  }
  const clampedRefund = Math.min(MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX, rawRefund);
  const rawUsed = cm.mutualFragilityHeatRefundBudgetUsed;
  const used =
    rawUsed === undefined
      ? 0
      : !Number.isFinite(rawUsed)
        ? MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC
        : clamp(rawUsed, 0, MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC);
  const remainingCap = Math.max(0, MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC - used);
  if (remainingCap <= 1e-9) {
    return;
  }
  const maxVentable = coldFloorHeat > 0 ? Math.max(0, curHeat - coldFloorHeat) : curHeat;
  const requestedRefund = Math.min(curHeat, maxVentable, clampedRefund, remainingCap);
  if (cryoHeatFloor > 0 && curHeat - requestedRefund <= cryoHeatFloor + 1e-9) {
    return;
  }
  if (requestedRefund > 0) {
    const nextHeat =
      coldFloorHeat > 0
        ? Math.min(curHeat, Math.max(coldFloorHeat, curHeat - requestedRefund))
        : Math.max(0, curHeat - requestedRefund);
    const actualRefund = Math.max(0, curHeat - nextHeat);
    if (actualRefund > 0) {
      turret.heat = nextHeat;
      cm.mutualFragilityHeatRefundBudgetUsed = Math.min(
        MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
        used + actualRefund,
      );
      syncTurretThrottleDerived(turret, state);
    }
  }
}

interface DamageApplication {
  readonly rawDamage: number;
  readonly armorShred: number;
  readonly hitX: number;
  readonly hitY: number;
  readonly angle: number;
  readonly isCrit: boolean;
  readonly piercedCount: number;
  readonly cumulativePiercedCount?: number;
  readonly shrapnelDepth?: number;
  readonly fromOverheatBlast?: boolean;
  readonly isDot?: boolean;
  readonly isCounterSalvo?: boolean;
  readonly damageSource?: ExpansionDamageSource;
  readonly isRicochetShot?: boolean;
  readonly isHighThrottleShot?: boolean;
  readonly armorShredMult?: number;
  readonly volleyId?: number;
  readonly critMultApplied?: number;
  readonly coldBoreShieldDamageMult?: number;
  readonly oddShieldDamageMult?: number;
  readonly coldBoreArmorShredBaked?: number;
}

const expansionImmediateKbPool: MutableKnockbackCandidate[] = [];
let activeProjExpansionCallbacks: ExpansionDamageCallbacks | null = null;

function applyImmediateExpansionKnockback(
  state: SimState,
  targets: readonly Asher[],
  rawKnockbackPx: number,
): void {
  let kbCount = 0;
  for (let i = 0; i < targets.length; i += 1) {
    const asher = targets[i]!;
    if (asher.hp <= 0 || isAsherInvulnerable(asher)) {
      continue;
    }
    const kbResist = resolveEffectiveKnockbackResist(asher);
    const effectivePush = rawKnockbackPx * (1 - kbResist);
    if (effectivePush > 0) {
      let slot = expansionImmediateKbPool[kbCount];
      if (slot === undefined) {
        slot = { asher, originalY: asher.y, push: effectivePush };
        expansionImmediateKbPool.push(slot);
      } else {
        slot.asher = asher;
        slot.originalY = asher.y;
        slot.push = effectivePush;
      }
      kbCount += 1;
    }
  }
  if (kbCount > 0) {
    try {
      applySafeKnockbackBatch(state, expansionImmediateKbPool, false, kbCount);
      if (projGridActive) {
        projGridDisplaced = true;
      }
    } finally {
      for (let i = 0; i < kbCount; i += 1) {
        expansionImmediateKbPool[i]!.asher = null as unknown as Asher;
      }
    }
  }
}

function applyImmediateCustomExpansionKnockback(
  state: SimState,
  entries: ReadonlyArray<{ readonly asher: Asher; readonly pushPx: number }>,
  clampBehindWallEdge = false,
): void {
  let kbCount = 0;
  const resistBypass = clamp(
    sanitizeFinite(state.expansionMods?.bulwarkKbResistBypassRatio ?? 0.5, 0.5, 0, 1),
    0,
    1,
  );
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const asher = entry.asher;
    if (asher.hp <= 0 || isAsherInvulnerable(asher) || !(entry.pushPx > 0)) {
      continue;
    }
    let pushPx = entry.pushPx;
    if (isFlareSkitterPounceActive(asher)) {
      const baseKbResist = clamp(sanitizeFinite(asher.kbResist ?? 0, 0, 0, 1), 0, 1);
      const effKbResist = Math.max(baseKbResist, FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR);
      if (effKbResist > baseKbResist) {
        const baseFactor = 1 - (1 - resistBypass) * baseKbResist;
        if (baseFactor > 1e-9) {
          const effFactor = 1 - (1 - resistBypass) * effKbResist;
          pushPx = entry.pushPx * (effFactor / baseFactor);
        }
      }
    }
    if (!(pushPx > 0)) {
      continue;
    }
    let slot = expansionImmediateKbPool[kbCount];
    if (slot === undefined) {
      slot = { asher, originalY: asher.y, push: pushPx };
      expansionImmediateKbPool.push(slot);
    } else {
      slot.asher = asher;
      slot.originalY = asher.y;
      slot.push = pushPx;
    }
    kbCount += 1;
  }
  if (kbCount > 0) {
    try {
      applySafeKnockbackBatch(state, expansionImmediateKbPool, clampBehindWallEdge, kbCount);
      if (projGridActive) {
        projGridDisplaced = true;
      }
    } finally {
      for (let i = 0; i < kbCount; i += 1) {
        expansionImmediateKbPool[i]!.asher = null as unknown as Asher;
      }
    }
  }
}

const externalTurretDamageResultScratch: {
  blockedByAegis: boolean;
  blockedByInvuln: boolean;
  appliedDamage: number;
} = {
  blockedByAegis: false,
  blockedByInvuln: false,
  appliedDamage: 0,
};

function applyExpansionExternalTurretDamage(
  state: SimState,
  source: Asher,
  rawDamage: number,
  events: SimEvent[],
): {
  readonly blockedByAegis: boolean;
  readonly blockedByInvuln: boolean;
  readonly appliedDamage: number;
} {
  const out = externalTurretDamageResultScratch;
  out.blockedByAegis = false;
  out.blockedByInvuln = false;
  out.appliedDamage = 0;
  if (state.hp <= 0 || state.phase === 'defeat') {
    return out;
  }
  const safeBase = sanitizeFinite(rawDamage, 0, 0, 1_000_000);
  if (safeBase <= 0) {
    return out;
  }
  const breachMult = sanitizeFinite(state.cardMods.breachDamageMultiplier, 1, 0, 100);
  const incomingMult = sanitizeFinite(state.cardMods.incomingDamageMultiplier, 1, 0, 100);
  const effectiveBreachMult = breachMult * incomingMult;
  const effectiveDmg =
    effectiveBreachMult === 1 ? safeBase : round2(safeBase * effectiveBreachMult);
  if (effectiveDmg <= 0) {
    return out;
  }
  const extResult = resolveEnemyAttackOnTurret(state, source, effectiveDmg, false, events, undefined);
  if (deferKillVentInAsherStep && extResult.unspentHeatRefund > 0) {
    pendingHeatRefundRemainderScratch += extResult.unspentHeatRefund;
  }
  out.blockedByAegis = extResult.blockedByAegis;
  out.blockedByInvuln = extResult.blockedByInvuln;
  out.appliedDamage = extResult.appliedDamage;
  return out;
  // Defeat finalization (triggerDefeat -> run_end) is intentionally deferred to
  // stepAshersAndBreaches / end-of-tick so the caller finishes emitting
  // volatile_ashfall_blast / overheat_blast before run_end(defeat), while
  // isSimDefeated(state) (state.hp <= 0) immediately halts subsequent tick phases.
}

const DEFAULT_EXPANSION_CALLBACKS: ExpansionDamageCallbacks = {
  applyDamage(state, asher, params, events, outcomeOut): void {
    applyDamageToAsher(state, asher, params, events, outcomeOut);
  },
  applyImmediateKnockback: applyImmediateExpansionKnockback,
  applyImmediateCustomKnockback: applyImmediateCustomExpansionKnockback,
  applyExternalTurretDamage: applyExpansionExternalTurretDamage,
};

let projExpStateScratch: SimState | null = null;
let projExpEventsScratch: SimEvent[] | null = null;
let projExpAnyAsherKilled = false;
let projExpPendingCandidateRevalidate = false;
let projExpActiveProjectileScratch: Projectile | undefined = undefined;

const PROJ_EXPANSION_CALLBACKS: ExpansionDamageCallbacks = {
  applyDamage(state, asher, params, events, outcomeOut): void {
    applyDamageToAsher(state, asher, params, events, outcomeOut, projExpActiveProjectileScratch);
  },
  queueKnockback(asher, rawKnockbackPx): void {
    const state = projExpStateScratch;
    if (state !== null) {
      queueProjectileKnockback(asher, rawKnockbackPx, state.tick, state.world.defenseLineY);
    }
  },
  applyImmediateKnockback: applyImmediateExpansionKnockback,
  applyImmediateCustomKnockback: applyImmediateCustomExpansionKnockback,
  applyExternalTurretDamage: applyExpansionExternalTurretDamage,
  markAsherKilled(): void {
    projExpAnyAsherKilled = true;
  },
  syncGridAdditions(): void {
    const state = projExpStateScratch;
    const events = projExpEventsScratch;
    if (state !== null && events !== null) {
      if (syncProjectileGridAdditions(state.ashers, events, state.tick)) {
        projExpPendingCandidateRevalidate = true;
      }
    }
  },
};

const auraEmittersScratch: Asher[] = [];
const activeRuleBossesScratch: Asher[] = [];
let auraEmittersPrepared = false;
let auraEmittersState: SimState | null = null;
const stepRuleBossesScratch: Asher[] = [];
const stepBossesScratch: Asher[] = [];
const stepAuraCandidatesScratch: Asher[] = [];
let stepRuleBossesState: SimState | null = null;

function clearStepRuleBossesCache(): void {
  clearScratchArray(stepRuleBossesScratch);
  clearScratchArray(stepBossesScratch);
  clearScratchArray(stepAuraCandidatesScratch);
  stepRuleBossesState = null;
}

function isStepBossCorridorActive(state: SimState): boolean {
  if (
    state.tideState.bossWarningTicksLeft > 0 ||
    state.tideState.bossWarningName.length > 0
  ) {
    return true;
  }
  if (stepRuleBossesState === state) {
    for (let i = 0; i < stepBossesScratch.length; i += 1) {
      const boss = stepBossesScratch[i]!;
      if (boss.hp > 0 && isBossEntering(boss)) {
        return true;
      }
    }
    return false;
  }
  return isBossCorridorActive(state);
}

function hasLiveTidebringerInStep(state: SimState): boolean {
  if (stepRuleBossesState !== state) {
    return true;
  }
  for (let i = 0; i < stepRuleBossesScratch.length; i += 1) {
    if (stepRuleBossesScratch[i]!.hp > 0) {
      return true;
    }
  }
  return false;
}

function hasPendingPhase1TidebringerInStep(state: SimState): boolean {
  if (stepRuleBossesState !== state) {
    return true;
  }
  for (let i = 0; i < stepRuleBossesScratch.length; i += 1) {
    const asher = stepRuleBossesScratch[i]!;
    if (
      asher.hp > 0 &&
      asher.formIndex === 1 &&
      asher.phase1SummonTriggered !== true &&
      (asher.phaseTransitionTicks ?? 0) <= 0 &&
      !isBossEntering(asher)
    ) {
      return true;
    }
  }
  return false;
}

function pushUniqueScratchAsher(list: Asher[], asher: Asher): void {
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === asher) {
      return;
    }
  }
  list.push(asher);
}

function resolveActiveTidebringerRuleOverride(state: SimState): TidebringerRuleOverride | null {
  if (stepRuleBossesState === state) {
    return stepRuleBossesScratch.length === 0
      ? null
      : getActiveTidebringerRuleOverrideFromAshers(stepRuleBossesScratch);
  }
  if (auraEmittersPrepared && auraEmittersState === state) {
    return activeRuleBossesScratch.length === 0
      ? null
      : getActiveTidebringerRuleOverrideFromAshers(activeRuleBossesScratch);
  }
  return getActiveTidebringerRuleOverride(state);
}

function resolveLawNonBossSpeedMult(state: SimState): number {
  const moveLaw = resolveActiveTidebringerRuleOverride(state);
  return moveLaw?.kind === 'swarm_tempo_surge'
    ? clamp(sanitizeFinite(moveLaw.enemySpeedMultiplier, 1, 1, 2.5), 1, 2.5)
    : 1;
}

function resolveEffectiveNonBossSpeedMult(state: SimState): number {
  const lawMult = resolveLawNonBossSpeedMult(state);
  return state.expansionMods?.hasKilnDraftBellows === true
    ? lawMult * getKilnDraftNonBossSpeedMultExpansion(state)
    : lawMult;
}

function resetSplitGridFlags(): void {
  splitGridBuilt = false;
  splitGridIndexedLen = 0;
  splitGridLiveCount = 0;
  splitGridMaxRadius = 0;
  splitGridMaxRadiusCount = 0;
  splitGridNeedMaxRadiusRescan = false;
}

function invalidateSplitPlacementBatch(): void {
  if (!splitGridBuilt) {
    return;
  }
  resetSplitGridFlags();
  if (placementGridActive) {
    endPlacementGridBatch();
  }
}

function notifyAsherDiedForSplitGrid(
  asher: Asher,
  wasAliveBefore: boolean,
  currentAsherLen: number,
): void {
  if (!splitGridBuilt || !wasAliveBefore) {
    return;
  }
  if (currentAsherLen !== splitGridIndexedLen) {
    splitGridNeedMaxRadiusRescan = true;
  } else {
    if (splitGridLiveCount > 0) {
      splitGridLiveCount -= 1;
    }
    if (asher.radius === splitGridMaxRadius) {
      splitGridMaxRadiusCount -= 1;
      if (splitGridMaxRadiusCount <= 0) {
        splitGridNeedMaxRadiusRescan = true;
      }
    }
  }
  resetKbBlockedRadiusCache();
  placementBandCacheScratch.cMinY = -1;
  placementBandCacheScratch.cMaxY = -1;
  placementBandCacheScratch.count = 0;
}

function isPotentialAuraEmitter(asher: Asher): boolean {
  if (
    !(asher.hp > 0) ||
    (asher.isBoss && (isBossEntering(asher) || isBossPendingPhase1ArrivalSync(asher))) ||
    !(asher.y + asher.radius > TOP_ENGAGE_Y)
  ) {
    return false;
  }
  if (asher.bulwarkAura !== undefined) {
    return true;
  }
  if (asher.isBoss) {
    const auraRadius = sanitizeFinite(asher.escortAuraRadius ?? 0, 0, 0, 10_000);
    const escortDr = clamp(
      sanitizeFinite(asher.escortDamageReduction ?? 0, 0, 0, 0.75),
      0,
      0.75,
    );
    return auraRadius > 0 && escortDr > 0;
  }
  return false;
}

function collectActiveAuraEmitters(state: SimState): boolean {
  if (auraEmittersPrepared) {
    return false;
  }
  clearScratchArray(auraEmittersScratch);
  clearScratchArray(activeRuleBossesScratch);
  if (stepRuleBossesState === state) {
    const candidates = stepAuraCandidatesScratch;
    const candLen = candidates.length;
    for (let i = 0; i < candLen; i += 1) {
      const other = candidates[i]!;
      if (isPotentialAuraEmitter(other)) {
        auraEmittersScratch.push(other);
      }
    }
  } else {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const other = ashers[i]!;
      if (isPotentialAuraEmitter(other)) {
        auraEmittersScratch.push(other);
      }
      if (other.isBoss && other.hp > 0 && other.tidebringerId !== undefined) {
        activeRuleBossesScratch.push(other);
      }
    }
  }
  auraEmittersPrepared = true;
  auraEmittersState = state;
  if (splitSessionState === null) {
    splitSessionState = state;
    resetSplitGridFlags();
  }
  return true;
}

function releaseActiveAuraEmitters(acquired: boolean): void {
  if (acquired) {
    if (splitSessionState === auraEmittersState) {
      if (splitGridBuilt) {
        resetSplitGridFlags();
        if (placementGridActive) {
          endPlacementGridBatch();
        }
      } else {
        resetSplitGridFlags();
      }
      splitSessionState = null;
    }
    clearScratchArray(auraEmittersScratch);
    clearScratchArray(activeRuleBossesScratch);
    auraEmittersPrepared = false;
    auraEmittersState = null;
  }
}

function registerAuraEmitterIfActive(asher: Asher): void {
  if (stepRuleBossesState !== null && asher.hp > 0) {
    if (asher.tidebringerId !== undefined) {
      pushUniqueScratchAsher(stepRuleBossesScratch, asher);
    }
    if (asher.isBoss) {
      pushUniqueScratchAsher(stepBossesScratch, asher);
      pushUniqueScratchAsher(stepAuraCandidatesScratch, asher);
    } else if (asher.bulwarkAura !== undefined) {
      pushUniqueScratchAsher(stepAuraCandidatesScratch, asher);
    }
  }
  if (!auraEmittersPrepared) {
    return;
  }
  if (
    stepRuleBossesState !== auraEmittersState &&
    asher.isBoss &&
    asher.hp > 0 &&
    asher.tidebringerId !== undefined
  ) {
    pushUniqueScratchAsher(activeRuleBossesScratch, asher);
  }
  if (!isPotentialAuraEmitter(asher)) {
    return;
  }
  pushUniqueScratchAsher(auraEmittersScratch, asher);
}

function computeEscortBulwarkReduction(state: SimState, target: Asher): number {
  if (target.isBoss) {
    return 0;
  }
  if (
    stepRuleBossesState === state &&
    stepRuleBossesScratch.length === 0 &&
    stepAuraCandidatesScratch.length === 0
  ) {
    return 0;
  }
  let bestDr = 0;
  // Non-stacking global escort mitigation from Ashencrown Phase 2 ruleOverride (swarm_tempo_surge)
  // Uses O(1) step-scoped rule-boss cache whenever stepSim or aura batching is active.
  const activeLaw = resolveActiveTidebringerRuleOverride(state);
  if (activeLaw?.kind === 'swarm_tempo_surge' && target.bulwarkAura === undefined) {
    const lawDr = clamp(sanitizeFinite(activeLaw.escortDamageReduction, 0, 0, 0.5), 0, 0.5);
    if (lawDr > bestDr) {
      bestDr = lawDr;
    }
  }
  const pool =
    auraEmittersPrepared && auraEmittersState === state
      ? auraEmittersScratch
      : stepRuleBossesState === state
        ? stepAuraCandidatesScratch
        : state.ashers;
  const poolLen = pool.length;
  if (poolLen === 0) {
    return bestDr;
  }
  for (let i = 0; i < poolLen; i += 1) {
    const other = pool[i]!;
    if (
      other.id === target.id ||
      !(other.hp > 0) ||
      (other.isBoss && (isBossEntering(other) || isBossPendingPhase1ArrivalSync(other))) ||
      !(other.y + other.radius > TOP_ENGAGE_Y)
    ) {
      continue;
    }
    const dx = target.x - other.x;
    const dy = target.y - other.y;
    const distSq = dx * dx + dy * dy;

    if (other.isBoss && target.bulwarkAura === undefined) {
      const auraRadius = sanitizeFinite(other.escortAuraRadius ?? 0, 0, 0, 10_000);
      const escortDr = clamp(
        sanitizeFinite(other.escortDamageReduction ?? 0, 0, 0, 0.75),
        0,
        0.75,
      );
      if (auraRadius > 0 && escortDr > bestDr && distSq <= auraRadius * auraRadius) {
        bestDr = escortDr;
      }
    }

    if (other.bulwarkAura !== undefined) {
      const auraRadius = sanitizeFinite(other.bulwarkAura.radius, 0, 0, 10_000);
      const auraDr = clamp(
        sanitizeFinite(other.bulwarkAura.damageReduction, 0, 0, 0.75),
        0,
        0.75,
      );
      if (auraRadius > 0 && auraDr > bestDr && distSq <= auraRadius * auraRadius) {
        bestDr = auraDr;
      }
    }
  }
  return clamp(bestDr, 0, 0.75);
}

function maybeTriggerAsherEnrage(asher: Asher): void {
  if (asher.hp <= 0 || asher.enrage === undefined || asher.enraged === true) {
    return;
  }
  const thresholdRatio = clamp(
    sanitizeFinite(asher.enrage.hpThresholdRatio, 0, 0, 1),
    0,
    1,
  );
  if (
    asher.maxHp > 0 &&
    thresholdRatio > 0 &&
    asher.hp / asher.maxHp <= thresholdRatio + 1e-9
  ) {
    const mult = sanitizeFinite(asher.enrage.speedMultiplier, 1, 0.01, 20);
    asher.enraged = true;
    asher.speed = Math.max(MIN_MOVING_ASHER_SPEED, asher.speed * mult);
    if (asher.vy > 0) {
      asher.vy = Math.max(MIN_MOVING_ASHER_SPEED, asher.vy * mult);
    }
  }
}

function resolveSplitChildSpec(state: SimState, childId: string): AsherSpec {
  if (
    stepRuleBossesState === state &&
    splitChildSpecCache !== null &&
    splitChildSpecCacheId === childId &&
    splitChildSpecCacheTide === state.tide
  ) {
    return splitChildSpecCache;
  }
  const childSpec = makeSummonedAsherSpec(childId, getTideHpScale(state.tide));
  if (stepRuleBossesState === state) {
    splitChildSpecCache = childSpec;
    splitChildSpecCacheId = childId;
    splitChildSpecCacheTide = state.tide;
  }
  return childSpec;
}

function resolveKillingProjectileXAtY(proj: Projectile, targetY: number): number {
  const prevX = proj.prevX;
  const prevY = proj.prevY;
  const curX = proj.x;
  const curY = proj.y;
  if (
    Number.isFinite(prevX) &&
    Number.isFinite(prevY) &&
    Number.isFinite(curX) &&
    Number.isFinite(curY)
  ) {
    const segDx = curX - prevX;
    const segDy = curY - prevY;
    const absDy = Math.abs(segDy);
    if (absDy > 1e-3 && absDy >= Math.abs(segDx) * 0.1 && Number.isFinite(targetY)) {
      const rayX = prevX + (segDx / segDy) * (targetY - prevY);
      if (Number.isFinite(rayX)) {
        return rayX;
      }
    }
  }
  return Number.isFinite(curX) ? curX : Number.NaN;
}

function isLoneFissionSlotBlocked(
  ashers: readonly Asher[],
  parentId: number,
  x: number,
  y: number,
  childRadius: number,
): boolean {
  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i]!;
    if (other.hp <= 0 || other.id === parentId) {
      continue;
    }
    const minDist = (childRadius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
    const dy = other.y - y;
    if (dy < -minDist || dy > minDist) {
      continue;
    }
    const dx = other.x - x;
    if (dx * dx + dy * dy < minDist * minDist) {
      return true;
    }
  }
  return false;
}

function spawnOffspringUnits(
  state: SimState,
  parent: Asher,
  childId: string,
  count: number,
  events: SimEvent[],
  anchorParentX = parent.x,
): number {
  if (!childId || count <= 0) {
    return 0;
  }

  const childSpec = resolveSplitChildSpec(state, childId);

  const minY = TOP_ENGAGE_Y + childSpec.radius + 4;
  const maxY = state.world.defenseLineY - childSpec.radius - 18;
  const baseY = clamp(parent.y, minY, maxY);

  const ashers = state.ashers;
  const canReuseSplitSession = splitSessionState === state && parent.hp <= 0;
  clearScratchArray(splitCandidateRowsScratch);

  const spreadStep = childSpec.radius * 2.4;
  const localMaxOffset = Math.max(spreadStep * 2.5, 64);
  const pass1MaxOffset = 120;
  const minX = state.world.roadLeft + childSpec.radius;
  const maxX = state.world.roadRight - childSpec.radius;
  const roadMidX = (state.world.roadLeft + state.world.roadRight) * 0.5;
  const safeMinX = Math.min(minX, roadMidX);
  const safeMaxX = Math.max(maxX, roadMidX);
  const safeParentX = Number.isFinite(parent.x) ? parent.x : roadMidX;
  const safeAnchorX = Number.isFinite(anchorParentX) ? anchorParentX : roadMidX;
  const parentAnchorX = clamp(safeAnchorX, safeMinX, safeMaxX);
  const boundedMinX = Math.max(safeMinX, parentAnchorX - pass1MaxOffset);
  const boundedMaxX = Math.min(safeMaxX, parentAnchorX + pass1MaxOffset);

  if (canReuseSplitSession) {
    let completed = false;
    try {
      const preLen = ashers.length;
      ensureGridCapacity(preLen + count);

      if (!splitGridBuilt || preLen < splitGridIndexedLen) {
        kbGridHead.fill(-1);
        resetKbBlockedRadiusCache();
        let liveCount = 0;
        let maxRadius = 0;
        let maxRadiusCount = 0;
        for (let i = preLen - 1; i >= 0; i -= 1) {
          const existing = ashers[i]!;
          if (existing.hp <= 0) {
            continue;
          }
          liveCount += 1;
          const r = existing.radius;
          if (r > maxRadius) {
            maxRadius = r;
            maxRadiusCount = 1;
          } else if (r === maxRadius) {
            maxRadiusCount += 1;
          }
          const cell = gridCellY(existing.y) * GRID_COLS + gridCellX(existing.x);
          kbGridNext[i] = kbGridHead[cell]!;
          kbGridHead[cell] = i;
        }
        splitGridBuilt = true;
        splitGridIndexedLen = preLen;
        splitGridLiveCount = liveCount;
        splitGridMaxRadius = maxRadius;
        splitGridMaxRadiusCount = maxRadiusCount;
        splitGridNeedMaxRadiusRescan = false;
        placementGridMaxRadius = maxRadius;
        placementBandCacheScratch.cMinY = -1;
        placementBandCacheScratch.cMaxY = -1;
        placementBandCacheScratch.count = 0;
        placementBandRadius = childSpec.radius;
      } else {
        if (preLen > splitGridIndexedLen) {
          for (let i = splitGridIndexedLen; i < preLen; i += 1) {
            const added = ashers[i]!;
            if (added.hp <= 0) {
              continue;
            }
            splitGridLiveCount += 1;
            const r = added.radius;
            if (r > splitGridMaxRadius) {
              splitGridMaxRadius = r;
              splitGridMaxRadiusCount = 1;
            } else if (r === splitGridMaxRadius) {
              splitGridMaxRadiusCount += 1;
            }
            const cell = gridCellY(added.y) * GRID_COLS + gridCellX(added.x);
            kbGridNext[i] = kbGridHead[cell]!;
            kbGridHead[cell] = i;
          }
          splitGridIndexedLen = preLen;
          placementBandCacheScratch.cMinY = -1;
          placementBandCacheScratch.cMaxY = -1;
          placementBandCacheScratch.count = 0;
        }
        if (splitGridNeedMaxRadiusRescan) {
          let liveCount = 0;
          let maxRadius = 0;
          let maxRadiusCount = 0;
          for (let i = 0; i < preLen; i += 1) {
            const existing = ashers[i]!;
            if (existing.hp <= 0) {
              continue;
            }
            liveCount += 1;
            const r = existing.radius;
            if (r > maxRadius) {
              maxRadius = r;
              maxRadiusCount = 1;
            } else if (r === maxRadius) {
              maxRadiusCount += 1;
            }
          }
          splitGridLiveCount = liveCount;
          splitGridMaxRadius = maxRadius;
          splitGridMaxRadiusCount = maxRadiusCount;
          splitGridNeedMaxRadiusRescan = false;
        }
        placementGridMaxRadius = splitGridMaxRadius;
        if (placementBandRadius !== childSpec.radius) {
          placementBandCacheScratch.cMinY = -1;
          placementBandCacheScratch.cMaxY = -1;
          placementBandCacheScratch.count = 0;
          placementBandRadius = childSpec.radius;
        }
      }

      for (let i = 0; i < count; i += 1) {
        const offsetIndex = count > 1 ? i - (count - 1) * 0.5 : 0;
        const desiredX = clampRoadX(
          safeParentX + offsetIndex * spreadStep,
          childSpec.radius,
          state.world.roadLeft,
          state.world.roadRight,
        );
        clearScratchArray(splitCandidateRowsScratch);
        splitCandidateRowsScratch.push(
          clamp(baseY + (i % 2 === 0 ? -4 : 6), minY, maxY),
          clamp(baseY - childSpec.radius * 2.2, minY, maxY),
          clamp(baseY + childSpec.radius * 2.2, minY, maxY),
        );

        let spawnX = clamp(desiredX, boundedMinX, boundedMaxX);
        let spawnY = splitCandidateRowsScratch[0]!;
        let placed = false;
        const liveCountForQuery = splitGridLiveCount;
        // Two-pass row search: local clustering across 3 rows first, then bounded <=120px span with +-4.4r rows.
        for (let pass = 0; pass < 2 && !placed; pass += 1) {
          if (pass === 1) {
            const farRowUp = clamp(baseY - childSpec.radius * 4.4, minY, maxY);
            const farRowDown = clamp(baseY + childSpec.radius * 4.4, minY, maxY);
            if (Math.abs(farRowUp - splitCandidateRowsScratch[1]!) > 1e-6) {
              splitCandidateRowsScratch.push(farRowUp);
            }
            if (Math.abs(farRowDown - splitCandidateRowsScratch[2]!) > 1e-6) {
              splitCandidateRowsScratch.push(farRowDown);
            }
          }
          const maxLateralOffset = pass === 0 ? localMaxOffset : pass1MaxOffset;
          const useBounds =
            pass === 1 ||
            desiredX - localMaxOffset < boundedMinX ||
            desiredX + localMaxOffset > boundedMaxX;
          for (let rIdx = 0; rIdx < splitCandidateRowsScratch.length; rIdx += 1) {
            const rowY = splitCandidateRowsScratch[rIdx]!;
            const clearX = findBestLateralXGrid(
              desiredX,
              rowY,
              childSpec.radius,
              parent.id + i + 1,
              ashers,
              placementGridMaxRadius,
              state.world,
              placementBandCacheScratch,
              maxLateralOffset,
              useBounds ? boundedMinX : undefined,
              useBounds ? boundedMaxX : undefined,
              liveCountForQuery,
            );
            if (clearX !== null) {
              spawnX = clearX;
              spawnY = rowY;
              placed = true;
              break;
            }
          }
        }

        if (!placed) {
          let bestMargin = Number.NEGATIVE_INFINITY;
          for (let rIdx = 0; rIdx < splitCandidateRowsScratch.length; rIdx += 1) {
            const rowY = splitCandidateRowsScratch[rIdx]!;
            for (let step = 0; step <= 8; step += 1) {
              const cx = boundedMinX + ((boundedMaxX - boundedMinX) * step) / 8;
              const margin = minClearanceToGridBounded(
                cx,
                rowY,
                childSpec.radius,
                ashers,
                placementGridMaxRadius,
                bestMargin,
                liveCountForQuery,
              );
              if (margin > bestMargin) {
                bestMargin = margin;
                spawnX = cx;
                spawnY = rowY;
              }
            }
          }
        }

        const spawned = spawnAsherFromSpec(state, childSpec, spawnX, events, spawnY, false, false, undefined, true);
        spawned.isOffspring = true;
        spawned.offspringSpawnTick = state.tick;
        recordSameTickOffspringId(spawned.id);
        const spawnedIdx = ashers.length - 1;
        ensureGridCapacity(ashers.length);
        const cell = gridCellY(spawned.y) * GRID_COLS + gridCellX(spawned.x);
        kbGridNext[spawnedIdx] = kbGridHead[cell]!;
        kbGridHead[cell] = spawnedIdx;
        splitGridIndexedLen = ashers.length;
        splitGridLiveCount += 1;
        const sr = spawned.radius;
        if (sr > splitGridMaxRadius) {
          splitGridMaxRadius = sr;
          splitGridMaxRadiusCount = 1;
        } else if (sr === splitGridMaxRadius) {
          splitGridMaxRadiusCount += 1;
        }
        placementGridMaxRadius = splitGridMaxRadius;
        placementBandCacheScratch.cMinY = -1;
        placementBandCacheScratch.cMaxY = -1;
        placementBandCacheScratch.count = 0;
        registerAuraEmitterIfActive(spawned);
      }
      completed = true;
    } finally {
      clearScratchArray(splitCandidateRowsScratch);
      if (!completed) {
        invalidateSplitPlacementBatch();
      }
    }
  } else {
    clearScratchArray(splitOccupiedScratch);
    try {
      for (let i = 0; i < ashers.length; i += 1) {
        const existing = ashers[i]!;
        if (existing.hp > 0 && existing.id !== parent.id) {
          splitOccupiedScratch.push(existing);
        }
      }

      beginPlacementGridBatch(splitOccupiedScratch, count);
      placementBandRadius = childSpec.radius;

      for (let i = 0; i < count; i += 1) {
        const offsetIndex = count > 1 ? i - (count - 1) * 0.5 : 0;
        const desiredX = clampRoadX(
          safeParentX + offsetIndex * spreadStep,
          childSpec.radius,
          state.world.roadLeft,
          state.world.roadRight,
        );
        clearScratchArray(splitCandidateRowsScratch);
        splitCandidateRowsScratch.push(
          clamp(baseY + (i % 2 === 0 ? -4 : 6), minY, maxY),
          clamp(baseY - childSpec.radius * 2.2, minY, maxY),
          clamp(baseY + childSpec.radius * 2.2, minY, maxY),
        );

        let spawnX = clamp(desiredX, boundedMinX, boundedMaxX);
        let spawnY = splitCandidateRowsScratch[0]!;
        let placed = false;
        // Two-pass row search: local clustering across 3 rows first, then bounded <=120px span with +-4.4r rows.
        for (let pass = 0; pass < 2 && !placed; pass += 1) {
          if (pass === 1) {
            const farRowUp = clamp(baseY - childSpec.radius * 4.4, minY, maxY);
            const farRowDown = clamp(baseY + childSpec.radius * 4.4, minY, maxY);
            if (Math.abs(farRowUp - splitCandidateRowsScratch[1]!) > 1e-6) {
              splitCandidateRowsScratch.push(farRowUp);
            }
            if (Math.abs(farRowDown - splitCandidateRowsScratch[2]!) > 1e-6) {
              splitCandidateRowsScratch.push(farRowDown);
            }
          }
          const maxLateralOffset = pass === 0 ? localMaxOffset : pass1MaxOffset;
          const useBounds =
            pass === 1 ||
            desiredX - localMaxOffset < boundedMinX ||
            desiredX + localMaxOffset > boundedMaxX;
          for (let rIdx = 0; rIdx < splitCandidateRowsScratch.length; rIdx += 1) {
            const rowY = splitCandidateRowsScratch[rIdx]!;
            const clearX = findBestLateralXGrid(
              desiredX,
              rowY,
              childSpec.radius,
              parent.id + i + 1,
              splitOccupiedScratch,
              placementGridMaxRadius,
              state.world,
              placementBandCacheScratch,
              maxLateralOffset,
              useBounds ? boundedMinX : undefined,
              useBounds ? boundedMaxX : undefined,
              splitOccupiedScratch.length,
            );
            if (clearX !== null) {
              spawnX = clearX;
              spawnY = rowY;
              placed = true;
              break;
            }
          }
        }

        if (!placed) {
          let bestMargin = Number.NEGATIVE_INFINITY;
          for (let rIdx = 0; rIdx < splitCandidateRowsScratch.length; rIdx += 1) {
            const rowY = splitCandidateRowsScratch[rIdx]!;
            for (let step = 0; step <= 8; step += 1) {
              const cx = boundedMinX + ((boundedMaxX - boundedMinX) * step) / 8;
              const margin = minClearanceToGridBounded(
                cx,
                rowY,
                childSpec.radius,
                splitOccupiedScratch,
                placementGridMaxRadius,
                bestMargin,
              );
              if (margin > bestMargin) {
                bestMargin = margin;
                spawnX = cx;
                spawnY = rowY;
              }
            }
          }
        }

        const spawned = spawnAsherFromSpec(state, childSpec, spawnX, events, spawnY, false, false, undefined, true);
        spawned.isOffspring = true;
        spawned.offspringSpawnTick = state.tick;
        recordSameTickOffspringId(spawned.id);
        const occupiedIdx = splitOccupiedScratch.length;
        splitOccupiedScratch.push(spawned);
        recordPlacedAsherInGrid(occupiedIdx, spawned);
        registerAuraEmitterIfActive(spawned);
      }
    } finally {
      endPlacementGridBatch();
      clearScratchArray(splitOccupiedScratch);
      clearScratchArray(splitCandidateRowsScratch);
    }
  }

  state.tideState.totalToSpawn += count;
  state.tideState.spawnedCount += count;
  updateTideProgress(state);
  return count;
}

function spawnSplitOffspring(
  state: SimState,
  parent: Asher,
  events: SimEvent[],
): number {
  const childId = parent.splitIntoId;
  const baseCount = Math.max(0, Math.trunc(sanitizeFinite(parent.splitCount ?? 0, 0, 0, 12)));
  const extraOffspring = Math.max(
    0,
    Math.trunc(sanitizeFinite(state.cardMods.splitterExtraOffspring, 0, 0, 12)),
  );
  const requested = baseCount > 0 ? Math.min(24, baseCount + extraOffspring) : 0;
  if (!childId || requested <= 0) {
    return 0;
  }
  const ashers = state.ashers;
  let count = requested;
  if (ashers.length + requested > MAX_TOTAL_ASHERS) {
    let liveAshers = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      if (ashers[i]!.hp > 0) {
        liveAshers += 1;
      }
    }
    const room = Math.max(0, MAX_TOTAL_ASHERS - liveAshers);
    count = Math.min(requested, room);
    if (count <= 0) {
      return 0;
    }
  }
  return spawnOffspringUnits(state, parent, childId, count, events);
}

function spawnFissionAffixOffspring(
  state: SimState,
  parent: Asher,
  events: SimEvent[],
  alreadySplitCount: number,
  killingProjectile?: Projectile,
): number {
  if (parent.isBoss || parent.eliteAffix !== 'fission') {
    return 0;
  }
  const affix = ASHLING_ELITE_AFFIX_BY_ID.fission;
  const childId = affix.deathSpawnId;
  const requested = Math.max(
    0,
    Math.trunc(sanitizeFinite(affix.deathSpawnCount ?? 0, 0, 0, 12)),
  );
  if (!childId || requested <= 0) {
    return 0;
  }
  const splitCapRemaining = Math.max(0, 24 - Math.max(0, alreadySplitCount));
  if (splitCapRemaining <= 0) {
    return 0;
  }
  let liveAshers = 0;
  for (let i = 0; i < state.ashers.length; i += 1) {
    if (state.ashers[i]!.hp > 0) {
      liveAshers += 1;
    }
  }
  const room = Math.max(0, MAX_TOTAL_ASHERS - liveAshers);
  const count = Math.min(requested, splitCapRemaining, room);
  if (count <= 0) {
    return 0;
  }
  if (
    count === 1 &&
    alreadySplitCount <= 0 &&
    (parent.splitCount ?? 0) <= 0 &&
    Number.isFinite(parent.x)
  ) {
    // Eject lone non-native fission offspring laterally with strictly monotonic clearance
    // (Math.max(28, baseRadius + 8) so tidereel 14.3px outbound blade + 11px cinder-dart = 25.3px
    // clears across r=10..20 even under spreadRad & steep corner angles, and smoothly scales for r>20).
    // When killed by a projectile, prefer ejecting away from projX / horizontal velocity vx if curb
    // & obstacle room permit (falling back to wider road side otherwise) and register the spawned
    // child's id on killingProjectile.fissionExemptIds (isolated from hitIds so #08 ricochet &
    // #43 guardrail bankshot never ghost through unhit offspring, while tidereel hover->return
    // keeps dt=1..5 grace via fissionExemptUntilTick).
    const baseRadius = sanitizeFinite(parent.radius, 12, 4, 64);
    const lateralOffset = Math.max(28, baseRadius + 8);
    const roadMidX = (state.world.roadLeft + state.world.roadRight) * 0.5;
    const deltaFromMid = parent.x - roadMidX;
    const widerDir =
      Math.abs(deltaFromMid) < 1e-6
        ? (parent.id & 1) === 0
          ? 1
          : -1
        : deltaFromMid < 0
          ? 1
          : -1;
    let dir = widerDir;
    if (killingProjectile !== undefined) {
      const projX = resolveKillingProjectileXAtY(killingProjectile, parent.y);
      let awayDir = 0;
      if (Number.isFinite(projX) && Math.abs(projX - parent.x) > 0.25) {
        awayDir = projX > parent.x ? -1 : 1;
      } else if (
        Number.isFinite(killingProjectile.vx) &&
        Math.abs(killingProjectile.vx) > 1e-3
      ) {
        awayDir = killingProjectile.vx > 0 ? -1 : 1;
      }
      if (awayDir !== 0 && awayDir !== widerDir) {
        const childSpec = resolveSplitChildSpec(state, childId);
        const childRadius = sanitizeFinite(childSpec.radius, 11, 1, 64);
        const minChildX = state.world.roadLeft + childRadius;
        const maxChildX = state.world.roadRight - childRadius;
        const awayCandX = parent.x + awayDir * lateralOffset;
        const hasCurbRoom =
          awayDir < 0 ? awayCandX >= minChildX - 1e-6 : awayCandX <= maxChildX + 1e-6;
        if (hasCurbRoom) {
          const minY = TOP_ENGAGE_Y + childRadius + 4;
          const maxY = state.world.defenseLineY - childRadius - 18;
          const baseY = clamp(Number.isFinite(parent.y) ? parent.y : minY, minY, maxY);
          const primaryRowY = clamp(baseY - 4, minY, maxY);
          if (
            !isLoneFissionSlotBlocked(
              state.ashers,
              parent.id,
              awayCandX,
              primaryRowY,
              childRadius,
            )
          ) {
            dir = awayDir;
          }
        }
      }
    }
    const origX = parent.x;
    const preSpawnLen = state.ashers.length;
    let spawnedCount = 0;
    parent.x = origX + dir * lateralOffset;
    try {
      spawnedCount = spawnOffspringUnits(state, parent, childId, count, events, origX);
    } finally {
      parent.x = origX;
    }
    if (killingProjectile !== undefined && spawnedCount > 0) {
      let exempt = killingProjectile.fissionExemptIds;
      const isBlade = killingProjectile.delivery === 'returning_blade';
      const guardUntil = isBlade ? state.tick + 5 : 0;
      let untilTicks = isBlade ? killingProjectile.fissionExemptUntilTicks : undefined;
      if (isBlade && exempt !== undefined && untilTicks === undefined) {
        const legacyUntil = killingProjectile.fissionExemptUntilTick ?? guardUntil;
        untilTicks = new Array<number>(exempt.length);
        for (let k = 0; k < exempt.length; k += 1) {
          untilTicks[k] = legacyUntil;
        }
        killingProjectile.fissionExemptUntilTicks = untilTicks;
      }
      for (let i = preSpawnLen; i < state.ashers.length; i += 1) {
        const child = state.ashers[i]!;
        if (exempt === undefined) {
          exempt = [child.id];
          killingProjectile.fissionExemptIds = exempt;
          if (isBlade) {
            untilTicks = [guardUntil];
            killingProjectile.fissionExemptUntilTicks = untilTicks;
          }
        } else {
          let existingIdx = -1;
          for (let k = 0; k < exempt.length; k += 1) {
            if (exempt[k] === child.id) {
              existingIdx = k;
              break;
            }
          }
          if (existingIdx < 0) {
            exempt.push(child.id);
            if (isBlade && untilTicks !== undefined) {
              untilTicks.push(guardUntil);
            }
          } else if (isBlade && untilTicks !== undefined && untilTicks[existingIdx]! < guardUntil) {
            untilTicks[existingIdx] = guardUntil;
          }
        }
      }
      if (isBlade) {
        if (
          killingProjectile.fissionExemptUntilTick === undefined ||
          killingProjectile.fissionExemptUntilTick < guardUntil
        ) {
          killingProjectile.fissionExemptUntilTick = guardUntil;
        }
      }
    }
    return spawnedCount;
  }
  return spawnOffspringUnits(state, parent, childId, count, events);
}

function recordScorchWakeNearDeathHeat(asher: Asher, killEventIdx: number): void {
  if (flushingScorchWakeNearDeathHeat || asher.isBoss || asher.eliteAffix !== 'scorch-wake') {
    return;
  }
  const affix = ASHLING_ELITE_AFFIX_BY_ID['scorch-wake'];
  const nearHeat = sanitizeFinite(affix.nearDeathHeatBonus ?? 0, 0, 0, 1_000_000);
  const minY = sanitizeFinite(
    affix.nearDeathMinY ?? Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    0,
    1_000_000,
  );
  if (nearHeat > 0 && Number.isFinite(asher.y) && asher.y >= minY) {
    pendingScorchWakeDeathHeat += nearHeat;
    const count = pendingScorchWakeKillCount;
    if (count >= pendingScorchWakeKillIndices.length) {
      const nextIndices = new Int32Array(pendingScorchWakeKillIndices.length * 2);
      nextIndices.set(pendingScorchWakeKillIndices);
      pendingScorchWakeKillIndices = nextIndices;
      const nextHeats = new Float64Array(pendingScorchWakeKillHeats.length * 2);
      nextHeats.set(pendingScorchWakeKillHeats);
      pendingScorchWakeKillHeats = nextHeats;
    }
    pendingScorchWakeKillIndices[count] = killEventIdx;
    pendingScorchWakeKillHeats[count] = nearHeat;
    pendingScorchWakeKillCount = count + 1;
  }
}

function flushScorchWakeNearDeathHeat(state: SimState, events: SimEvent[]): void {
  const rawHeat = sanitizeFinite(pendingScorchWakeDeathHeat, 0, 0, 1_000_000);
  const killCount = pendingScorchWakeKillCount;
  pendingScorchWakeDeathHeat = 0;
  pendingScorchWakeKillCount = 0;
  if (
    rawHeat <= 0 ||
    isSimDefeated(state) ||
    state.phase !== 'combat' ||
    state.turret.overheated ||
    isBulkheadInvulnerableExpansion(state)
  ) {
    return;
  }
  let hasRemainingTideThreats = state.tideState.pendingSpawns.length > 0;
  const ashers = state.ashers;
  if (!hasRemainingTideThreats) {
    for (let i = 0; i < ashers.length; i += 1) {
      if (ashers[i]!.hp > 0) {
        hasRemainingTideThreats = true;
        break;
      }
    }
  }
  if (!hasRemainingTideThreats) {
    return;
  }
  const turret = state.turret;
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  if (maxHeat <= 0) {
    return;
  }
  const netHeat = deferKillVentInAsherStep
    ? consumeDeferredHeatRefundsInAsherStep(state, rawHeat)
    : rawHeat;
  if (netHeat <= 0) {
    return;
  }
  const prevHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  const rawDelta = Math.max(0, Math.min(maxHeat, prevHeat + netHeat) - prevHeat);
  const totalApplied = rawDelta > 0 ? Math.max(0.01, round2(rawDelta)) : 0;
  if (totalApplied > 0 && killCount > 0) {
    let remaining = totalApplied;
    for (let i = 0; i < killCount && remaining > 0; i += 1) {
      const kIdx = pendingScorchWakeKillIndices[i]!;
      const req = pendingScorchWakeKillHeats[i]!;
      const ev = kIdx >= 0 && kIdx < events.length ? events[kIdx] : undefined;
      if (ev === undefined || ev.type !== 'kill' || req <= 0) {
        continue;
      }
      const shareRaw = Math.min(req, remaining);
      const share = shareRaw > 0 ? Math.max(0.01, round2(shareRaw)) : 0;
      if (share > 0) {
        (ev as { nearDeathHeat?: number }).nearDeathHeat = share;
        remaining = round2(Math.max(0, remaining - share));
      }
    }
  }
  const savedDefer = deferKillVentInAsherStep;
  deferKillVentInAsherStep = false;
  flushingScorchWakeNearDeathHeat = true;
  try {
    applyTurretHeatFlare(state, netHeat, events);
  } finally {
    deferKillVentInAsherStep = savedDefer;
    flushingScorchWakeNearDeathHeat = false;
    pendingScorchWakeDeathHeat = 0;
    pendingScorchWakeKillCount = 0;
  }
  let hasDead = false;
  for (let i = 0; i < ashers.length; i += 1) {
    if (!(ashers[i]!.hp > 0)) {
      hasDead = true;
      break;
    }
  }
  if (hasDead) {
    let aliveWrite = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.hp > 0) {
        ashers[aliveWrite] = a;
        aliveWrite += 1;
      } else {
        releaseAsherEmberCharges(state, a);
      }
    }
    ashers.length = aliveWrite;
    pruneDeadPainShackles(state);
    updateTideProgress(state);
  }
}

export function computeEffectiveHardness(target: Asher): number {
  return computeAshlingEffectiveHardness(target);
}

function triggerArmorBreakSalvage(
  state: SimState,
  sourceAsher: Asher,
  events: SimEvent[],
  depth = 0,
): void {
  const cm = state.cardMods;
  const healOnBreak = sanitizeFinite(cm.salvageHullHealOnBreak, 0, 0, 1_000_000);
  if (healOnBreak > 0 && state.hp > 0) {
    const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
    const maxPerTide = sanitizeFinite(cm.salvageHullHealMaxPerTide ?? 0, 0, 0, 1_000_000);
    const usedInTide = sanitizeFinite(cm.salvageHullHealUsedInTide ?? 0, 0, 0, 1_000_000);
    const allowedHeal =
      maxPerTide > 0
        ? Math.min(healOnBreak, Math.max(0, Math.round((maxPerTide - usedInTide) * 100) / 100))
        : healOnBreak;
    if (allowedHeal > 0) {
      const converted = convertHullHealToBarrierExpansion(state, allowedHeal);
      if (converted >= 0) {
        if (maxPerTide > 0 && converted > 0) {
          cm.salvageHullHealUsedInTide = Math.round((usedInTide + converted) * 100) / 100;
        }
      } else {
        const prevHp = state.hp;
        const nextHp = normalizeHp(prevHp + allowedHeal, safeMaxHp);
        state.hp = nextHp;
        if (maxPerTide > 0) {
          const realizedHeal = Math.max(0, Math.round((nextHp - prevHp) * 100) / 100);
          if (realizedHeal > 0) {
            cm.salvageHullHealUsedInTide = Math.round((usedInTide + realizedHeal) * 100) / 100;
          }
        }
      }
    }
  }
  const pulseRadiusRoad = sanitizeFinite(cm.salvagePulseRadius, 0, 0, 10_000);
  const stripRatio = clamp(
    sanitizeFinite(cm.salvageNearbyShieldStripRatio, 0, 0, 1),
    0,
    1,
  );
  if (pulseRadiusRoad > 0 && stripRatio > 0) {
    const pulseWorldR = pulseRadiusRoad * ROAD_TO_WORLD_SCALE;
    const ashers = state.ashers;
    const asherLen = ashers.length;
    const sourceId = sourceAsher.id;
    const srcX = sourceAsher.x;
    const srcY = sourceAsher.y;
    const currentTick = state.tick;
    const keepShieldFactor = 1 - stripRatio;
    const canUseProjGrid =
      projGridActive &&
      projGridState === state &&
      !projGridDisplaced &&
      !projGridStateScratch.hasNonStandardRadius &&
      depth <= 1 &&
      asherLen >= projGridStateScratch.gridIndexedLen &&
      Number.isFinite(srcX) &&
      Number.isFinite(srcY);

    let linearStart = 0;
    if (canUseProjGrid) {
      const indexedLen = projGridStateScratch.gridIndexedLen;
      if (projGridStateScratch.shieldedCount === 0 && asherLen === indexedLen) {
        return;
      }
      if (projGridStateScratch.shieldedBossCount === 0 && asherLen === indexedLen) {
        // Fast path: no shielded Boss exists, so shield stripping has no cross-entity side effects
        // or event emissions and can execute directly in-place over matching spatial grid cells.
        const pad = pulseWorldR + projGridStateScratch.maxAsherRadius;
        const cMinX = gridCellX(srcX - pad);
        const cMaxX = gridCellX(srcX + pad);
        const cMinY = gridCellY(srcY - pad);
        const cMaxY = gridCellY(srcY + pad);
        for (let cy = cMinY; cy <= cMaxY; cy += 1) {
          const rowOffset = cy * GRID_COLS;
          for (let cx = cMinX; cx <= cMaxX; cx += 1) {
            let idx = gridHead[rowOffset + cx]!;
            while (idx !== -1) {
              const other = ashers[idx]!;
              if (other.shield > 0 && other.hp > 0 && other.id !== sourceId) {
                const otherRadius = other.radius;
                const hitReach = pulseWorldR + otherRadius;
                const dx = other.x - srcX;
                if (dx >= -hitReach && dx <= hitReach) {
                  const dy = other.y - srcY;
                  if (
                    dy >= -hitReach &&
                    dy <= hitReach &&
                    dx * dx + dy * dy <= hitReach * hitReach &&
                    other.y + otherRadius > TOP_ENGAGE_Y &&
                    !isAsherProtectedFromDamage(other, currentTick)
                  ) {
                    other.shield = Math.max(0, other.shield * keepShieldFactor);
                    if (other.tidebringerId === undefined) {
                      other.hardness = computeEffectiveHardness(other);
                    }
                  }
                }
              }
              idx = gridNext[idx]!;
            }
          }
        }
        return;
      }
      const hitIndices = salvageIdxScratch[depth]!;
      clearScratchArray(hitIndices);
      linearStart = -1;
      try {
        if (projGridStateScratch.shieldedCount > 0) {
          const pad = pulseWorldR + projGridStateScratch.maxAsherRadius;
          const cMinX = gridCellX(srcX - pad);
          const cMaxX = gridCellX(srcX + pad);
          const cMinY = gridCellY(srcY - pad);
          const cMaxY = gridCellY(srcY + pad);
          for (let cy = cMinY; cy <= cMaxY; cy += 1) {
            const rowOffset = cy * GRID_COLS;
            for (let cx = cMinX; cx <= cMaxX; cx += 1) {
              let idx = gridHead[rowOffset + cx]!;
              while (idx !== -1) {
                const other = ashers[idx]!;
                if (other.shield > 0 && other.hp > 0 && other.id !== sourceId) {
                  const otherRadius = other.radius;
                  const hitReach = pulseWorldR + otherRadius;
                  const dx = other.x - srcX;
                  if (dx >= -hitReach && dx <= hitReach) {
                    const dy = other.y - srcY;
                    if (
                      dy >= -hitReach &&
                      dy <= hitReach &&
                      dx * dx + dy * dy <= hitReach * hitReach &&
                      other.y + otherRadius > TOP_ENGAGE_Y &&
                      !isAsherProtectedFromDamage(other, currentTick)
                    ) {
                      hitIndices.push(idx);
                    }
                  }
                }
                idx = gridNext[idx]!;
              }
            }
          }
        }
        if (asherLen > indexedLen) {
          for (let m = indexedLen; m < asherLen; m += 1) {
            const other = ashers[m]!;
            if (other.shield <= 0 || other.hp <= 0 || other.id === sourceId) {
              continue;
            }
            const otherRadius = sanitizeFinite(other.radius, 0, 0, 10_000);
            const hitReach = pulseWorldR + otherRadius;
            const dx = other.x - srcX;
            if (!(dx >= -hitReach && dx <= hitReach)) {
              continue;
            }
            const dy = other.y - srcY;
            if (
              !(dy >= -hitReach && dy <= hitReach) ||
              !(dx * dx + dy * dy <= hitReach * hitReach) ||
              other.y + otherRadius <= TOP_ENGAGE_Y ||
              isAsherProtectedFromDamage(other, currentTick)
            ) {
              continue;
            }
            hitIndices.push(m);
          }
        }
        const hitCount = hitIndices.length;
        // Insertion-sort ascending by state.ashers index to preserve exact iteration & event order.
        for (let i = 1; i < hitCount; i += 1) {
          const key = hitIndices[i]!;
          let j = i - 1;
          while (j >= 0 && hitIndices[j]! > key) {
            hitIndices[j + 1] = hitIndices[j]!;
            j -= 1;
          }
          hitIndices[j + 1] = key;
        }
        for (let k = 0; k < hitCount; k += 1) {
          const m = hitIndices[k]!;
          const other = ashers[m]!;
          if (other.hp <= 0 || other.shield <= 0) {
            continue;
          }
          const prevOtherShield = other.shield;
          other.shield = Math.max(0, prevOtherShield * keepShieldFactor);
          if (other.tidebringerId === undefined) {
            other.hardness = computeEffectiveHardness(other);
          }
          if (other.isBoss && prevOtherShield > other.shield) {
            const otherShieldBeforeInterrupt = other.shield;
            const otherInterrupted = maybeTriggerTidebringerChargeInterrupt(
              state,
              other,
              prevOtherShield,
              prevOtherShield - other.shield,
              events,
              resolveChargeInterruptPushbackClearance,
            );
            if (otherInterrupted) {
              if (projGridActive) {
                projGridDisplaced = true;
              }
              invalidateSplitPlacementBatch();
              invalidateRailCorridorDrCache();
              if (
                depth < 1 &&
                otherShieldBeforeInterrupt > 0 &&
                other.shield <= 0 &&
                !isShieldBreakSuppressedExpansion(state)
              ) {
                triggerArmorBreakSalvage(state, other, events, depth + 1);
                onAsherShieldBrokenExpansion(
                  state,
                  other,
                  0,
                  events,
                  activeProjExpansionCallbacks ?? DEFAULT_EXPANSION_CALLBACKS,
                );
              }
              // Charge interrupt may displace subsequent ashers into/out of pulse range;
              // resume live linear scan from m + 1 for bit-identical parity.
              linearStart = m + 1;
              break;
            }
          }
        }
      } finally {
        clearScratchArray(hitIndices);
      }
      if (linearStart < 0) {
        return;
      }
    }

    for (let m = linearStart; m < ashers.length; m += 1) {
      const other = ashers[m]!;
      if (other.shield <= 0 || other.hp <= 0 || other.id === sourceId) {
        continue;
      }
      const otherRadius = sanitizeFinite(other.radius, 0, 0, 10_000);
      const hitReach = pulseWorldR + otherRadius;
      const dx = other.x - sourceAsher.x;
      if (!(dx >= -hitReach && dx <= hitReach)) {
        continue;
      }
      const dy = other.y - sourceAsher.y;
      if (
        !(dy >= -hitReach && dy <= hitReach) ||
        !(dx * dx + dy * dy <= hitReach * hitReach) ||
        other.y + otherRadius <= TOP_ENGAGE_Y ||
        isAsherProtectedFromDamage(other, currentTick)
      ) {
        continue;
      }
      const prevOtherShield = other.shield;
      other.shield = Math.max(0, prevOtherShield * keepShieldFactor);
      if (other.tidebringerId === undefined) {
        other.hardness = computeEffectiveHardness(other);
      }
      if (other.isBoss && prevOtherShield > other.shield) {
        const otherShieldBeforeInterrupt = other.shield;
        const otherInterrupted = maybeTriggerTidebringerChargeInterrupt(
          state,
          other,
          prevOtherShield,
          prevOtherShield - other.shield,
          events,
          resolveChargeInterruptPushbackClearance,
        );
        if (otherInterrupted) {
          if (projGridActive) {
            projGridDisplaced = true;
          }
          invalidateSplitPlacementBatch();
          invalidateRailCorridorDrCache();
          if (
            depth < 1 &&
            otherShieldBeforeInterrupt > 0 &&
            other.shield <= 0 &&
            !isShieldBreakSuppressedExpansion(state)
          ) {
            triggerArmorBreakSalvage(state, other, events, depth + 1);
            onAsherShieldBrokenExpansion(
              state,
              other,
              0,
              events,
              activeProjExpansionCallbacks ?? DEFAULT_EXPANSION_CALLBACKS,
            );
          }
        }
      }
    }
  }
}

function handleBossTetherShieldBroken(
  state: SimState,
  boss: Asher,
  events: SimEvent[],
): void {
  if (!isShieldBreakSuppressedExpansion(state)) {
    triggerArmorBreakSalvage(state, boss, events, 0);
    onAsherShieldBrokenExpansion(
      state,
      boss,
      0,
      events,
      activeProjExpansionCallbacks ?? DEFAULT_EXPANSION_CALLBACKS,
    );
  }
}

function hasOtherLivingOrPendingBoss(state: SimState, killedBossId: number): boolean {
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i];
    if (other !== undefined && other.id !== killedBossId && other.isBoss && other.hp > 0) {
      return true;
    }
  }
  const pending = state.tideState.pendingSpawns;
  for (let i = 0; i < pending.length; i += 1) {
    const spec = pending[i]?.spec;
    if (spec !== undefined && (spec.isBoss === true || spec.tidebringerId !== undefined)) {
      return true;
    }
  }
  return false;
}

function applyDamageToAsher(
  state: SimState,
  asher: Asher,
  params: DamageApplication,
  events: SimEvent[],
  outOutcome?: DamageAppliedOutcome,
  killingProjectile?: Projectile,
): void {
  if (isAsherProtectedFromDamage(asher, state.tick)) {
    if (outOutcome !== undefined) {
      outOutcome.appliedDamage = 0;
      outOutcome.clampedOrBlocked = true;
      outOutcome.effectiveArmorShred = 0;
      outOutcome.shieldBeforeHit = asher.shield;
      outOutcome.hardnessAtHit = 0;
    }
    return;
  }

  const isDotHit = params.isDot === true;
  let hardnessAtHit = 0;
  let flashMs = 0;
  if (!isDotHit || outOutcome !== undefined) {
    computeAshlingEffectiveHardnessIntoScratch(asher);
    hardnessAtHit = hardnessScratchF64[0]!;
    if (!isDotHit) {
      flashMs = computeHitFlashMs(hardnessAtHit);
    }
  }

  let rawDamage = sanitizeFinite(params.rawDamage, 0, 0);
  if ((asher.ruptureMarkTicksLeft ?? 0) > 0) {
    const ruptureBonus = clamp(sanitizeFinite(asher.ruptureBonusRatio ?? 0, 0, 0, 10), 0, 10);
    if (ruptureBonus > 0) {
      rawDamage *= 1 + ruptureBonus;
    }
  }
  const isMainTurretHit =
    params.damageSource === 'direct_projectile' ||
    params.damageSource === 'returning_blade' ||
    params.damageSource === 'mortar_direct';
  const isNonRicochetMainHit = isMainTurretHit && params.isRicochetShot !== true;
  const em = state.expansionMods;
  const casingConditionActive =
    em !== undefined &&
    em.hasCasingBypass === true &&
    isNonRicochetMainHit &&
    (params.isHighThrottleShot === true ||
      params.piercedCount >= 1 ||
      (params.cumulativePiercedCount ?? 0) >= 1);

  const armorShredMult = clamp(sanitizeFinite(params.armorShredMult ?? 1, 1, 0, 1), 0, 1);
  let armorShred = clamp(sanitizeFinite(params.armorShred, 0, 0, 1), 0, 1);
  if (casingConditionActive && armorShredMult > 0) {
    const heavyShredBonus = clamp(
      sanitizeFinite(em.casingHeavyArmorShredBonus ?? 0.25, 0.25, 0, 1),
      0,
      1,
    );
    if (heavyShredBonus > 0) {
      armorShred = clamp(armorShred + heavyShredBonus * armorShredMult, 0, 1);
    }
  }
  const maxStackCritShredRaw = state.cardMods.offspringMaxStacksCritArmorShredBonus;
  if (
    isNonRicochetMainHit &&
    params.isCrit === true &&
    params.isDot !== true &&
    maxStackCritShredRaw !== undefined &&
    Number.isFinite(maxStackCritShredRaw) &&
    maxStackCritShredRaw > 0 &&
    armorShredMult > 0
  ) {
    const cmShred = state.cardMods;
    const maxHarvestStacks = Math.max(
      0,
      Math.trunc(sanitizeFinite(cmShred.offspringMaxStacksPerTide, 0, 0, 1_000)),
    );
    if (maxHarvestStacks > 0) {
      const curHarvestStacks = Math.max(
        0,
        Math.trunc(sanitizeFinite(cmShred.offspringHarvestStacks, 0, 0, maxHarvestStacks)),
      );
      if (curHarvestStacks >= maxHarvestStacks) {
        let bonusCritShred = clamp(
          maxStackCritShredRaw,
          0,
          MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
        );
        // [R94-3] Clamp #19 max-stack crit armor shred alongside #07/#14/#49 baked empower shred
        // to MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS (0.40) while preserving warm-zone full shred.
        const bakedColdEmpowerShred =
          params.coldBoreArmorShredBaked !== undefined &&
          Number.isFinite(params.coldBoreArmorShredBaked) &&
          params.coldBoreArmorShredBaked > 0
            ? clamp(params.coldBoreArmorShredBaked, 0, 1)
            : 0;
        if (bakedColdEmpowerShred > 0) {
          const shredCap = Math.max(
            MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
            bakedColdEmpowerShred,
            bonusCritShred,
          );
          if (bakedColdEmpowerShred + bonusCritShred > shredCap) {
            bonusCritShred = Math.max(0, shredCap - bakedColdEmpowerShred);
          }
        }
        if (bonusCritShred > 0) {
          armorShred = clamp(armorShred + bonusCritShred * armorShredMult, 0, 1);
        }
      }
    }
  }
  const escortDr = asher.isBoss ? 0 : computeEscortBulwarkReduction(state, asher);
  const railDr = asher.isBoss ? 0 : computeRailCorridorMutualDrExpansion(state, asher);
  const tetherDr = asher.isBoss ? computeShieldTetherReduction(state, asher) : 0;
  let afterAuraDamage = escortDr > 0 ? rawDamage * (1 - escortDr) : rawDamage;
  if (railDr > 0) {
    afterAuraDamage *= 1 - railDr;
  }
  if (tetherDr > 0) {
    afterAuraDamage *= 1 - tetherDr;
  }

  const effectiveArmor = sanitizeFinite(asher.armor, 0, 0) * (1 - armorShred);
  const armorMultiplier =
    ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effectiveArmor);
  const afterArmorDamage =
    afterAuraDamage > 0
      ? params.isDot === true
        ? afterAuraDamage * armorMultiplier
        : Math.min(afterAuraDamage, Math.max(1, afterAuraDamage * armorMultiplier))
      : 0;

  const prevShield = asher.shield;
  let shieldDamage = 0;
  let hpDamage = 0;
  let shieldBroken = false;
  let bypassedShield = false;
  const applyCasingBypass = casingConditionActive && asher.shield > 0;

  if (asher.shield > 0) {
    const rawShieldDr = clamp(
      sanitizeFinite(asher.shieldDamageReduction ?? 0, 0, 0, 0.95),
      0,
      0.95,
    );
    const shredResDebuff =
      (asher.shredResonanceTicksLeft ?? 0) > 0
        ? clamp(sanitizeFinite(asher.shredResonanceReduction ?? 0, 0, 0, 1), 0, 1)
        : 0;
    const debuffedShieldDr = shredResDebuff > 0 ? clamp(rawShieldDr * (1 - shredResDebuff), 0, 0.95) : rawShieldDr;
    const effectiveShieldDr =
      debuffedShieldDr > 0 ? clamp(debuffedShieldDr * (1 - armorShred), 0, 0.95) : 0;
    const isRegularShieldAttack =
      params.isDot !== true &&
      params.fromOverheatBlast !== true &&
      (params.shrapnelDepth ?? 0) <= 0 &&
      (params.damageSource === undefined ||
        params.damageSource === 'direct_projectile' ||
        params.damageSource === 'returning_blade' ||
        params.damageSource === 'mortar_direct' ||
        params.damageSource === 'counter_salvo');
    const baseShieldEffMult = isRegularShieldAttack
      ? getShatterBreachShieldEfficiencyMultExpansion(state)
      : 1;
    const coldShieldMult =
      isRegularShieldAttack &&
      params.coldBoreShieldDamageMult !== undefined &&
      params.coldBoreShieldDamageMult > 1
        ? sanitizeFinite(params.coldBoreShieldDamageMult, 1, 1, 1.6)
        : 1;
    const oddShieldMult =
      isRegularShieldAttack &&
      params.oddShieldDamageMult !== undefined &&
      params.oddShieldDamageMult > 1
        ? sanitizeFinite(params.oddShieldDamageMult, 1, 1, 1.6)
        : 1;
    const cardShieldMult = Math.min(
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
      coldShieldMult * oddShieldMult,
    );
    const shieldEffMult =
      cardShieldMult > 1 ? baseShieldEffMult * cardShieldMult : baseShieldEffMult;
    if (applyCasingBypass) {
      const baseBypassRatio = clamp(sanitizeFinite(em.casingBypassRatio ?? 0.48, 0.48, 0, 1), 0, 1);
      const isTowerShield = asher.shieldBlocksPierce === true;
      const bypassRatio = isTowerShield ? baseBypassRatio * 0.5 : baseBypassRatio;
      const bypassHpPart = isTowerShield
        ? afterArmorDamage * bypassRatio * (1 - effectiveShieldDr)
        : afterArmorDamage * bypassRatio;
      if (bypassHpPart > 0) {
        bypassedShield = true;
      }
      const shieldPortion = afterArmorDamage * (1 - bypassRatio);
      const rawShieldIncoming =
        effectiveShieldDr > 0 ? shieldPortion * (1 - effectiveShieldDr) : shieldPortion;
      const shieldIncoming = shieldEffMult !== 1 ? rawShieldIncoming * shieldEffMult : rawShieldIncoming;
      if (shieldIncoming < asher.shield) {
        shieldDamage = shieldIncoming;
        asher.shield = Math.max(0, asher.shield - shieldDamage);
        hpDamage = bypassHpPart;
      } else {
        shieldDamage = asher.shield;
        const overflowFrac =
          shieldIncoming > 1e-9 ? Math.max(0, 1 - shieldDamage / shieldIncoming) : 0;
        asher.shield = 0;
        shieldBroken = true;
        const overflowHp =
          effectiveShieldDr > 0 || shieldEffMult !== 1
            ? shieldPortion * overflowFrac
            : shieldPortion - shieldDamage;
        hpDamage = isTowerShield
          ? bypassHpPart * (1 - overflowFrac) + afterArmorDamage * overflowFrac
          : bypassHpPart + overflowHp;
      }
    } else {
      const rawShieldIncoming =
        effectiveShieldDr > 0 ? afterArmorDamage * (1 - effectiveShieldDr) : afterArmorDamage;
      const shieldIncoming = shieldEffMult !== 1 ? rawShieldIncoming * shieldEffMult : rawShieldIncoming;
      if (shieldIncoming < asher.shield) {
        shieldDamage = shieldIncoming;
        asher.shield = Math.max(0, asher.shield - shieldDamage);
        hpDamage = 0;
      } else {
        shieldDamage = asher.shield;
        const overflowFrac =
          shieldIncoming > 1e-9 ? Math.max(0, 1 - shieldDamage / shieldIncoming) : 0;
        asher.shield = 0;
        shieldBroken = true;
        hpDamage =
          effectiveShieldDr > 0 || shieldEffMult !== 1
            ? afterArmorDamage * overflowFrac
            : afterArmorDamage - shieldDamage;
      }
    }
  } else {
    hpDamage = afterArmorDamage;
  }

  const hpBefore = asher.hp;
  let nextHp = Math.max(0, hpBefore - hpDamage);
  let pendingTransition: TidebringerPhaseTransitionPending | null = null;
  if (asher.tidebringerId !== undefined) {
    pendingTransition = resolveTidebringerPhaseGate(asher, hpBefore, nextHp);
    if (pendingTransition !== null) {
      nextHp = pendingTransition.clampedHp;
    }
  }

  const appliedHpDamage = pendingTransition !== null ? Math.max(0, hpBefore - nextHp) : hpDamage;
  const totalDamage = shieldDamage + appliedHpDamage;
  if (outOutcome !== undefined) {
    outOutcome.appliedDamage = totalDamage;
    outOutcome.clampedOrBlocked = pendingTransition !== null;
    outOutcome.effectiveArmorShred = armorShred;
    outOutcome.shieldBeforeHit = prevShield;
    outOutcome.hardnessAtHit = hardnessAtHit;
  }
  const armorMitigated = Math.max(0, rawDamage - (shieldDamage + hpDamage));

  asher.hp = nextHp;
  if (nextHp <= 0) {
    invalidateRailCorridorDrCache();
  }
  if (asher.tidebringerId === undefined) {
    computeAshlingEffectiveHardnessIntoScratch(asher);
    const nextHardness = hardnessScratchF64[0]!;
    if (asher.hardness !== nextHardness) {
      asher.hardness = nextHardness;
    }
    maybeTriggerAsherEnrage(asher);
  }
  if (params.isDot !== true) {
    asher.hitFlashMs = flashMs;

    events.push({
      type: 'hit',
      tick: state.tick,
      targetId: asher.id,
      x: params.hitX,
      y: params.hitY,
      damage: totalDamage,
      isCrit: params.isCrit,
      shieldDamage,
      hpDamage: appliedHpDamage,
      armorMitigated,
      hardness: hardnessAtHit,
      piercedCount: params.piercedCount,
      angle: params.angle,
      flashMs,
      ...(params.isCounterSalvo === true ? { isCounterSalvo: true } : {}),
      ...(bypassedShield ? { bypassedShield: true } : {}),
      ...(shieldBroken ? { shieldBroken: true } : {}),
    });
  }

  // Snapshot params fields read across potentially re-entrant hooks (shield-break, kill-vent,
  // escort tether break, expansion on-kill -> #41 volatile ashfall -> #15 counter-salvo)
  // so no caller-owned scratch object mutation can ever corrupt outer damage state.
  const origAngle = params.angle;
  const origIsCrit = params.isCrit;
  const origFromOverheatBlast = params.fromOverheatBlast;
  const origDamageSource = params.damageSource;
  const origIsRicochetShot = params.isRicochetShot;
  const origVolleyId = params.volleyId;
  const origCritMultApplied = params.critMultApplied;
  const origShrapnelDepth = params.shrapnelDepth;

  if (shieldBroken && !isShieldBreakSuppressedExpansion(state)) {
    triggerArmorBreakSalvage(state, asher, events, 0);
    onAsherShieldBrokenExpansion(
      state,
      asher,
      origShrapnelDepth ?? 0,
      events,
      activeProjExpansionCallbacks ?? DEFAULT_EXPANSION_CALLBACKS,
      origDamageSource,
    );
  }

  if (pendingTransition !== null) {
    transitionTidebringerPhase(
      state,
      asher,
      pendingTransition.def,
      pendingTransition.nextPhase,
      events,
      TIDEBRINGER_SUMMON_HELPERS,
    );
    if (projGridActive) {
      projGridDisplaced = true;
    }
    invalidateSplitPlacementBatch();
    invalidateRailCorridorDrCache();
    return;
  }

  if (asher.hp > 0 && asher.isBoss) {
    const shieldBeforeInterrupt = asher.shield;
    const interrupted = maybeTriggerTidebringerChargeInterrupt(
      state,
      asher,
      prevShield,
      totalDamage,
      events,
      resolveChargeInterruptPushbackClearance,
    );
    if (interrupted) {
      if (projGridActive) {
        projGridDisplaced = true;
      }
      invalidateSplitPlacementBatch();
      invalidateRailCorridorDrCache();
      if (
        !shieldBroken &&
        shieldBeforeInterrupt > 0 &&
        asher.shield <= 0 &&
        !isShieldBreakSuppressedExpansion(state)
      ) {
        triggerArmorBreakSalvage(state, asher, events, 0);
        onAsherShieldBrokenExpansion(
          state,
          asher,
          0,
          events,
          activeProjExpansionCallbacks ?? DEFAULT_EXPANSION_CALLBACKS,
        );
      }
    }
  }

  if (asher.hp <= 0) {
    invalidateRailCorridorDrCache();
    notifyAsherDiedForSplitGrid(asher, hpBefore > 0, state.ashers.length);
    const overkillDamage = Math.max(0, appliedHpDamage - hpBefore);
    const rewardMultiplier = sanitizeFinite(state.rewardMultiplier, 1, 0, 1_000);
    const earnedReward = Math.round(asher.reward * rewardMultiplier);
    state.kills += 1;
    state.tideState.killedInTide += 1;
    state.scrap += earnedReward;
    state.score += earnedReward * 10;

    const nativeIsSplit =
      asher.archetype === 'splitter' ||
      (asher.splitIntoId !== undefined && (asher.splitCount ?? 0) > 0);
    const killEventIdx = events.length;
    const killEvent: {
      -readonly [K in keyof Extract<SimEvent, { type: 'kill' }>]: Extract<
        SimEvent,
        { type: 'kill' }
      >[K];
    } = {
      type: 'kill',
      tick: state.tick,
      targetId: asher.id,
      kind: asher.kind,
      x: asher.x,
      y: asher.y,
      radius: asher.radius,
      angle: origAngle,
      overkillDamage,
      isCrit: origIsCrit,
      isBoss: asher.isBoss,
      isSplit: nativeIsSplit,
      reward: earnedReward,
    };
    events.push(killEvent);

    const turretOverheatedBeforeKill = state.turret.overheated;
    const turretHeatBeforeKill = state.turret.heat;
    applyKillHeatVent(state, events, origFromOverheatBlast === true);
    applyMutualFragilityKillHeatRefund(state, turretHeatBeforeKill, turretOverheatedBeforeKill);
    applyAegisKillRechargeCut(state);
    if (!asher.isBoss && asher.summonerBossId !== undefined) {
      notifySummonedEscortKilled(state, asher, events, handleBossTetherShieldBroken);
    }
    if (asher.isBoss) {
      notifyTidebringerKilled(state, asher);
    }

    // Grand Climax Boss (Tide 20 Ashencrown) collapse: instantly shatters/banishes all remaining
    // non-boss ashers and cancels remaining pending spawns ONLY when the run's final tide is ending
    // with no other living or pending Boss remaining (protects Endless T40+ dual-Boss & ongoing runs
    // while keeping Campaign Tide 20 100% bit-identical).
    if (
      asher.isBoss &&
      isClimaxTidebringer(asher) &&
      state.hp > 0 &&
      Number.isFinite(state.tide) &&
      Number.isFinite(state.totalTides) &&
      state.tide >= state.totalTides &&
      !hasOtherLivingOrPendingBoss(state, asher.id)
    ) {
      state.tideState.pendingSpawns.length = 0;
      for (let m = 0; m < state.ashers.length; m += 1) {
        const other = state.ashers[m]!;
        if (other.id !== asher.id && !other.isBoss) {
          const otherWasAlive = other.hp > 0;
          releaseAsherEmberCharges(state, other);
          other.hp = 0;
          other.shield = 0;
          other.splitCount = 0;
          other.splitIntoId = undefined;
          other.eliteAffix = undefined;
          notifyAsherDiedForSplitGrid(other, otherWasAlive, state.ashers.length);
        }
      }
    }

    if (asher.isOffspring === true) {
      const cm = state.cardMods;
      const maxStacks = Math.max(
        0,
        Math.trunc(sanitizeFinite(cm.offspringMaxStacksPerTide, 0, 0, 1_000)),
      );
      const hasMaxStackCritShred =
        cm.offspringMaxStacksCritArmorShredBonus !== undefined &&
        Number.isFinite(cm.offspringMaxStacksCritArmorShredBonus) &&
        cm.offspringMaxStacksCritArmorShredBonus > 0;
      if (
        maxStacks > 0 &&
        (cm.offspringCritChancePerKill > 0 ||
          cm.offspringCritMultPerKill > 0 ||
          hasMaxStackCritShred)
      ) {
        const curStacks = Math.max(
          0,
          Math.trunc(sanitizeFinite(cm.offspringHarvestStacks, 0, 0, maxStacks)),
        );
        if (curStacks < maxStacks) {
          cm.offspringHarvestStacks = curStacks + 1;
        }
      }
      // [Slice BJ & R94-3] Optional #19 offspring-kill guaranteed crit prime (max 1 charge,
      // cooldown starts ONLY when fireTurretVolley actually consumes the prime, strictly blocked
      // by overheat & #44/#59 no-crit gates; opt-in via offspringKillCritPrimeCooldownSec > 0).
      const primeCdSec =
        cm.offspringKillCritPrimeCooldownSec !== undefined &&
        Number.isFinite(cm.offspringKillCritPrimeCooldownSec)
          ? clamp(cm.offspringKillCritPrimeCooldownSec, 0, 60)
          : 0;
      const critBlockedByCard =
        state.expansionMods?.hasCapacitorStrike === true ||
        (state.expansionMods?.hasWeldDroneBay === true &&
          (state.expansionMods.weldCritChanceOverride ?? 0) <= 0);
      if (
        primeCdSec > 0 &&
        state.phase === 'combat' &&
        state.hp > 0 &&
        !state.turret.overheated &&
        !critBlockedByCard &&
        cm.offspringKillCritPrimed !== true
      ) {
        const rawPrimeCdTicks = cm.offspringKillCritPrimeCooldownTicks;
        const primeOnCooldown =
          rawPrimeCdTicks !== undefined &&
          (!Number.isFinite(rawPrimeCdTicks) || Math.trunc(rawPrimeCdTicks) > 0);
        if (!primeOnCooldown) {
          cm.offspringKillCritPrimed = true;
        }
      }
    }

    const expansionOverkillDamage =
      escortDr > 0 && escortDr < 1
        ? overkillDamage / (1 - escortDr)
        : overkillDamage;
    onAsherKilledExpansion(
      state,
      asher,
      expansionOverkillDamage,
      origDamageSource,
      origAngle,
      events,
      activeProjExpansionCallbacks ?? DEFAULT_EXPANSION_CALLBACKS,
      origIsCrit,
      origIsRicochetShot === true,
      origVolleyId ?? 0,
      origCritMultApplied,
      deferKillVentInAsherStep && pendingIncomingHeatInAsherStep > 0
        ? turretHeatBeforeKill + pendingIncomingHeatInAsherStep
        : turretHeatBeforeKill,
    );

    const shrapnelDepth = Math.max(
      activeShrapnelDepth,
      Math.max(0, Math.trunc(origShrapnelDepth ?? 0)),
    );
    const shrapnelRatio = sanitizeFinite(
      state.cardMods.corpseShrapnelMaxHpRatio,
      0,
      0,
      100,
    );
    const shrapnelRadius =
      sanitizeFinite(state.cardMods.corpseShrapnelRadius, 0, 0, 10_000) *
      ROAD_TO_WORLD_SCALE;
    if (shrapnelRatio > 0 && shrapnelRadius > 0 && shrapnelDepth < 2) {
      const shrapnelDamage = sanitizeFinite(asher.maxHp, 0, 0) * shrapnelRatio;
      if (shrapnelDamage > 0) {
        const shrapnelShred = clamp(
          sanitizeFinite(state.cardMods.corpseShrapnelArmorShred, 0, 0, 1),
          0,
          1,
        );
        const asherRadius = sanitizeFinite(asher.radius, 0, 0, 10_000);
        const fallbackAngle = origAngle;
        const fromOverheatBlast = origFromOverheatBlast;
        const blastTargets = shrapnelTargetsScratch[shrapnelDepth]!;
        const shrapnelApp = damageAppScratch[shrapnelDepth + 1]!;
        clearScratchArray(blastTargets);
        const prevActiveShrapnelDepth = activeShrapnelDepth;
        activeShrapnelDepth = shrapnelDepth + 1;
        try {
          const ashers = state.ashers;
          const asherLen = ashers.length;
          const ax = asher.x;
          const ay = asher.y;
          const sourceId = asher.id;
          const currentTick = state.tick;
          const baseReach = shrapnelRadius + asherRadius;
          const canUseProjGrid =
            projGridActive &&
            projGridState === state &&
            !projGridDisplaced &&
            !projGridStateScratch.hasNonStandardRadius &&
            asherLen >= projGridStateScratch.gridIndexedLen &&
            Number.isFinite(ax) &&
            Number.isFinite(ay);

          if (canUseProjGrid) {
            const indexedLen = projGridStateScratch.gridIndexedLen;
            if (projGridStateScratch.engageableCount > 0) {
              const pad = baseReach + projGridStateScratch.maxAsherRadius;
              const cMinX = gridCellX(ax - pad);
              const cMaxX = gridCellX(ax + pad);
              const cMinY = gridCellY(ay - pad);
              const cMaxY = gridCellY(ay + pad);
              for (let cy = cMinY; cy <= cMaxY; cy += 1) {
                const rowOffset = cy * GRID_COLS;
                for (let cx = cMinX; cx <= cMaxX; cx += 1) {
                  let idx = gridHead[rowOffset + cx]!;
                  while (idx !== -1) {
                    const other = ashers[idx]!;
                    if (other.hp > 0 && other.id !== sourceId) {
                      const otherRadius = other.radius;
                      const hitReach = baseReach + otherRadius;
                      const dx = other.x - ax;
                      if (dx >= -hitReach && dx <= hitReach) {
                        const dy = other.y - ay;
                        if (
                          dy >= -hitReach &&
                          dy <= hitReach &&
                          dx * dx + dy * dy <= hitReach * hitReach &&
                          other.y + otherRadius > TOP_ENGAGE_Y &&
                          !isAsherProtectedFromDamage(other, currentTick)
                        ) {
                          blastTargets.push(other);
                        }
                      }
                    }
                    idx = gridNext[idx]!;
                  }
                }
              }
            }
            if (asherLen > indexedLen) {
              for (let m = indexedLen; m < asherLen; m += 1) {
                const other = ashers[m]!;
                if (other.hp <= 0 || other.id === sourceId) {
                  continue;
                }
                const otherRadius = sanitizeFinite(other.radius, 0, 0, 10_000);
                const hitReach = baseReach + otherRadius;
                const dx = other.x - ax;
                if (!(dx >= -hitReach && dx <= hitReach)) {
                  continue;
                }
                const dy = other.y - ay;
                if (
                  !(dy >= -hitReach && dy <= hitReach) ||
                  !(dx * dx + dy * dy <= hitReach * hitReach) ||
                  other.y + otherRadius <= TOP_ENGAGE_Y ||
                  isAsherProtectedFromDamage(other, currentTick)
                ) {
                  continue;
                }
                blastTargets.push(other);
              }
            }
          } else {
            for (let m = 0; m < asherLen; m += 1) {
              const other = ashers[m]!;
              if (other.hp <= 0 || other.id === sourceId) {
                continue;
              }
              const otherRadius = sanitizeFinite(other.radius, 0, 0, 10_000);
              const hitReach = baseReach + otherRadius;
              const dx = other.x - ax;
              if (!(dx >= -hitReach && dx <= hitReach)) {
                continue;
              }
              const dy = other.y - ay;
              if (
                !(dy >= -hitReach && dy <= hitReach) ||
                !(dx * dx + dy * dy <= hitReach * hitReach) ||
                other.y + otherRadius <= TOP_ENGAGE_Y ||
                isAsherProtectedFromDamage(other, currentTick)
              ) {
                continue;
              }
              blastTargets.push(other);
            }
          }
          if (blastTargets.length > 1) {
            blastTargets.sort(compareAshersById);
          }
          for (let m = 0; m < blastTargets.length; m += 1) {
            const other = blastTargets[m]!;
            const otherRadius = sanitizeFinite(other.radius, 0, 0, 10_000);
            if (
              other.hp <= 0 ||
              isAsherProtectedFromDamage(other, state.tick) ||
              other.y + otherRadius <= TOP_ENGAGE_Y
            ) {
              continue;
            }
            const dx = other.x - asher.x;
            const dy = other.y - asher.y;
            const hitReach = shrapnelRadius + asherRadius + otherRadius;
            if (dx * dx + dy * dy > hitReach * hitReach + 1e-6) {
              continue;
            }
            const shrapnelAngle =
              dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : fallbackAngle;
            shrapnelApp.rawDamage = shrapnelDamage;
            shrapnelApp.armorShred = shrapnelShred;
            shrapnelApp.hitX = other.x;
            shrapnelApp.hitY = other.y;
            shrapnelApp.angle = shrapnelAngle;
            shrapnelApp.isCrit = false;
            shrapnelApp.piercedCount = 0;
            shrapnelApp.cumulativePiercedCount = undefined;
            shrapnelApp.shrapnelDepth = shrapnelDepth + 1;
            shrapnelApp.fromOverheatBlast = fromOverheatBlast;
            shrapnelApp.isDot = undefined;
            shrapnelApp.isCounterSalvo = undefined;
            shrapnelApp.damageSource = undefined;
            shrapnelApp.isRicochetShot = undefined;
            shrapnelApp.isHighThrottleShot = undefined;
            shrapnelApp.armorShredMult = undefined;
            shrapnelApp.volleyId = undefined;
            shrapnelApp.critMultApplied = undefined;
            shrapnelApp.coldBoreShieldDamageMult = undefined;
            shrapnelApp.oddShieldDamageMult = undefined;
            shrapnelApp.coldBoreArmorShredBaked = undefined;
            applyDamageToAsher(state, other, shrapnelApp, events, undefined, killingProjectile);
            if (other.hp <= 0) {
              notifyExpansionSideKill();
              activeProjExpansionCallbacks?.markAsherKilled?.();
            }
          }
        } finally {
          activeShrapnelDepth = prevActiveShrapnelDepth;
          clearScratchArray(blastTargets);
        }
      }
    }

    const attemptedNativeSplit = asher.splitIntoId !== undefined && (asher.splitCount ?? 0) > 0;
    let splitSpawned = 0;
    if (attemptedNativeSplit) {
      splitSpawned = spawnSplitOffspring(state, asher, events);
    }
    let fissionSpawned = 0;
    if (asher.eliteAffix === 'fission') {
      fissionSpawned = spawnFissionAffixOffspring(
        state,
        asher,
        events,
        splitSpawned,
        killingProjectile,
      );
    }
    const spawnedAny = splitSpawned + fissionSpawned > 0;
    if (spawnedAny && !nativeIsSplit) {
      killEvent.isSplit = true;
    } else if (!spawnedAny && nativeIsSplit && attemptedNativeSplit) {
      killEvent.isSplit = false;
    }
    if (!asher.isBoss && asher.eliteAffix === 'scorch-wake') {
      recordScorchWakeNearDeathHeat(asher, killEventIdx);
    }
  }
}

function minClearanceToAshers(
  x: number,
  y: number,
  radius: number,
  others: readonly Asher[],
): number {
  let minMargin = Number.POSITIVE_INFINITY;
  for (let i = 0; i < others.length; i += 1) {
    const other = others[i]!;
    const minDist = (radius + sanitizeAsherRadius(other.radius)) * KNOCKBACK_OVERLAP_RATIO;
    const margin = Math.hypot(x - other.x, y - other.y) - minDist;
    if (margin < minMargin) {
      minMargin = margin;
    }
  }
  return minMargin;
}

function beginPlacementGridBatch(occupied: readonly Asher[], extraCapacity: number): void {
  ensureGridCapacity(occupied.length + Math.max(0, extraCapacity));
  placementGridMaxRadius = buildKnockbackSpatialGrid(occupied);
  placementBandCacheScratch.cMinY = -1;
  placementBandCacheScratch.cMaxY = -1;
  placementBandCacheScratch.count = 0;
  placementBandRadius = -1;
  placementGridActive = true;
}

function recordPlacedAsherInGrid(occupiedIndex: number, asher: Asher): void {
  if (!placementGridActive) {
    return;
  }
  ensureGridCapacity(occupiedIndex + 1);
  placementGridMaxRadius = insertKnockbackSpatialGrid(
    occupiedIndex,
    asher,
    placementGridMaxRadius,
  );
  placementBandCacheScratch.cMinY = -1;
  placementBandCacheScratch.cMaxY = -1;
  placementBandCacheScratch.count = 0;
}

function endPlacementGridBatch(): void {
  placementGridActive = false;
  placementGridMaxRadius = 0;
  placementBandCacheScratch.cMinY = -1;
  placementBandCacheScratch.cMaxY = -1;
  placementBandCacheScratch.count = 0;
  placementBandRadius = -1;
}

function findBestLateralXForPlacement(
  baseX: number,
  candY: number,
  radius: number,
  asherId: number,
  settled: readonly Asher[],
  world: SimState['world'],
): number | null {
  if (!placementGridActive) {
    beginPlacementGridBatch(settled, 0);
    try {
      placementBandRadius = radius;
      return findBestLateralXGrid(
        baseX,
        candY,
        radius,
        asherId,
        settled,
        placementGridMaxRadius,
        world,
        placementBandCacheScratch,
      );
    } finally {
      endPlacementGridBatch();
    }
  }
  if (placementBandRadius !== radius) {
    placementBandCacheScratch.cMinY = -1;
    placementBandCacheScratch.cMaxY = -1;
    placementBandCacheScratch.count = 0;
    placementBandRadius = radius;
  }
  return findBestLateralXGrid(
    baseX,
    candY,
    radius,
    asherId,
    settled,
    placementGridMaxRadius,
    world,
    placementBandCacheScratch,
  );
}

function minClearanceForPlacement(
  x: number,
  y: number,
  radius: number,
  others: readonly Asher[],
  cutoff = Number.NEGATIVE_INFINITY,
): number {
  if (!placementGridActive) {
    return minClearanceToAshers(x, y, radius, others);
  }
  return minClearanceToGridBounded(
    x,
    y,
    radius,
    others,
    placementGridMaxRadius,
    cutoff,
  );
}

interface KnockbackRowBandCache {
  cMinY: number;
  cMaxY: number;
  count: number;
}

function buildKnockbackSpatialGrid(
  settled: readonly Asher[],
  settledCount = settled.length,
): number {
  resetSplitGridFlags();
  placementGridActive = false;
  kbGridHead.fill(-1);
  resetKbBlockedRadiusCache();
  let maxRadius = 0;
  for (let i = settledCount - 1; i >= 0; i -= 1) {
    const other = settled[i]!;
    const safeRadius = sanitizeAsherRadius(other.radius);
    if (safeRadius > maxRadius) {
      maxRadius = safeRadius;
    }
    const cell = gridCellY(other.y) * GRID_COLS + gridCellX(other.x);
    kbGridNext[i] = kbGridHead[cell]!;
    kbGridHead[cell] = i;
  }
  return maxRadius;
}

function insertKnockbackSpatialGrid(
  idx: number,
  asher: Asher,
  maxSettledRadius: number,
): number {
  const cell = gridCellY(asher.y) * GRID_COLS + gridCellX(asher.x);
  kbGridNext[idx] = kbGridHead[cell]!;
  kbGridHead[cell] = idx;
  const safeRadius = sanitizeAsherRadius(asher.radius);
  return safeRadius > maxSettledRadius ? safeRadius : maxSettledRadius;
}

function hasOverlapWithGrid(
  x: number,
  y: number,
  radius: number,
  settled: readonly Asher[],
  maxSettledRadius: number,
  settledCount = settled.length,
): boolean {
  if (settledCount === 0) {
    return false;
  }
  const searchR = (radius + maxSettledRadius) * KNOCKBACK_OVERLAP_RATIO;
  const cMinX = gridCellX(x - searchR);
  const cMaxX = gridCellX(x + searchR);
  const cMinY = gridCellY(y - searchR);
  const cMaxY = gridCellY(y + searchR);
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let idx = kbGridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = settled[idx]!;
        if (other.hp <= 0) {
          idx = kbGridNext[idx]!;
          continue;
        }
        const minDist = (radius + sanitizeAsherRadius(other.radius)) * KNOCKBACK_OVERLAP_RATIO;
        const dx = x - other.x;
        const dy = y - other.y;
        if (dx * dx + dy * dy < minDist * minDist - 1e-6) {
          return true;
        }
        idx = kbGridNext[idx]!;
      }
    }
  }
  return false;
}

function minClearanceToGridBounded(
  x: number,
  y: number,
  radius: number,
  settled: readonly Asher[],
  maxSettledRadius: number,
  cutoff: number,
  settledCount = settled.length,
): number {
  if (settledCount === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const searchR = (radius + maxSettledRadius) * KNOCKBACK_OVERLAP_RATIO;
  const cMinX = gridCellX(x - searchR);
  const cMaxX = gridCellX(x + searchR);
  const cMinY = gridCellY(y - searchR);
  const cMaxY = gridCellY(y + searchR);
  let minMargin = Number.POSITIVE_INFINITY;

  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let idx = kbGridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = settled[idx]!;
        if (other.hp <= 0) {
          idx = kbGridNext[idx]!;
          continue;
        }
        const minDist = (radius + sanitizeAsherRadius(other.radius)) * KNOCKBACK_OVERLAP_RATIO;
        const dx = x - other.x;
        const dy = y - other.y;
        const distSq = dx * dx + dy * dy;
        const thresh = minDist + cutoff;
        if (thresh > 0 && distSq < thresh * thresh) {
          return cutoff - 1;
        }
        const margin = Math.sqrt(distSq) - minDist;
        if (margin < minMargin) {
          minMargin = margin;
          if (minMargin < cutoff) {
            return minMargin;
          }
        }
        idx = kbGridNext[idx]!;
      }
    }
  }

  // Every overlapping unit (margin < 0) is strictly within searchR, so minMargin < 0 is exact global min.
  if (minMargin < 0) {
    return minMargin;
  }

  // Positive-clearance bounded outer ring: search [searchR, searchR + GRID_CELL_SIZE] in O(1)
  // without ever falling back to an O(N) full-array scan over settled.
  const expandedR = searchR + GRID_CELL_SIZE;
  const eMinX = gridCellX(x - expandedR);
  const eMaxX = gridCellX(x + expandedR);
  const eMinY = gridCellY(y - expandedR);
  const eMaxY = gridCellY(y + expandedR);

  for (let cy = eMinY; cy <= eMaxY; cy += 1) {
    const inInnerY = cy >= cMinY && cy <= cMaxY;
    const rowOffset = cy * GRID_COLS;
    for (let cx = eMinX; cx <= eMaxX; cx += 1) {
      if (inInnerY && cx >= cMinX && cx <= cMaxX) {
        continue;
      }
      let idx = kbGridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = settled[idx]!;
        if (other.hp <= 0) {
          idx = kbGridNext[idx]!;
          continue;
        }
        const minDist = (radius + sanitizeAsherRadius(other.radius)) * KNOCKBACK_OVERLAP_RATIO;
        const dx = x - other.x;
        const dy = y - other.y;
        const distSq = dx * dx + dy * dy;
        const thresh = minDist + cutoff;
        if (thresh > 0 && distSq < thresh * thresh) {
          return cutoff - 1;
        }
        const margin = Math.sqrt(distSq) - minDist;
        if (margin < minMargin) {
          minMargin = margin;
          if (minMargin < cutoff) {
            return minMargin;
          }
        }
        idx = kbGridNext[idx]!;
      }
    }
  }

  if (minMargin < Number.POSITIVE_INFINITY) {
    return minMargin;
  }
  return Number.isFinite(cutoff) ? Math.max(GRID_CELL_SIZE, cutoff) : GRID_CELL_SIZE;
}

const KNOCKBACK_TUNNEL_RATIO = 0.65;
const KNOCKBACK_CORE_STACK_RATIO = 0.3;
const KNOCKBACK_REAR_BLOCKER_SDY_RATIO = 0.25;

function hasKnockbackPathTunneling(
  originX: number,
  originY: number,
  candX: number,
  candY: number,
  radius: number,
  settled: readonly Asher[],
  maxSettledRadius: number,
  settledCount: number,
  allowEscapeOverlap = false,
  allowCoreStackEscape = false,
): boolean {
  const sx = candX - originX;
  const sy = candY - originY;
  const segLenSq = sx * sx + sy * sy;
  if (segLenSq <= 1e-6 || settledCount === 0) {
    return false;
  }
  const searchR = (radius + maxSettledRadius) * KNOCKBACK_TUNNEL_RATIO;
  const minSegX = originX < candX ? originX : candX;
  const maxSegX = originX > candX ? originX : candX;
  const minSegY = originY < candY ? originY : candY;
  const maxSegY = originY > candY ? originY : candY;
  const cMinX = gridCellX(minSegX - searchR);
  const cMaxX = gridCellX(maxSegX + searchR);
  const cMinY = gridCellY(minSegY - searchR);
  const cMaxY = gridCellY(maxSegY + searchR);
  const invSegLenSq = 1 / segLenSq;
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let idx = kbGridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = settled[idx]!;
        if (other.hp <= 0) {
          idx = kbGridNext[idx]!;
          continue;
        }
        const ox = other.x;
        const oy = other.y;
        const otherRadius = sanitizeAsherRadius(other.radius);
        const sumR = radius + otherRadius;
        const minDist = sumR * KNOCKBACK_TUNNEL_RATIO;
        if (other.isBoss && originY > oy + 1e-6 && candY < oy - 1e-6) {
          const crossT = (oy - originY) / sy;
          const crossX = originX + crossT * sx;
          if (Math.abs(crossX - ox) < minDist - 1e-6) {
            return true;
          }
        }
        const t = ((ox - originX) * sx + (oy - originY) * sy) * invSegLenSq;
        if (t > 1e-4 && t < 1 - 1e-4) {
          const px = originX + t * sx;
          const py = originY + t * sy;
          const ddx = px - ox;
          const ddy = py - oy;
          const minDistSq = minDist * minDist;
          const closestDistSq = ddx * ddx + ddy * ddy;
          if (closestDistSq < minDistSq - 1e-6) {
            const sdx = originX - ox;
            const sdy = originY - oy;
            const startDistSq = sdx * sdx + sdy * sdy;
            if (allowEscapeOverlap) {
              const overlapMinDist = sumR * KNOCKBACK_OVERLAP_RATIO;
              const overlapMinDistSq = overlapMinDist * overlapMinDist;
              if (startDistSq < overlapMinDistSq - 1e-6) {
                const edx = candX - ox;
                const edy = candY - oy;
                const endDistSq = edx * edx + edy * edy;
                const sameSideDot = edx * sdx + edy * sdy;
                const crossesAbove = sdy > 1e-6 && edy < -1e-6;
                const isBossSideFlip = other.isBoss && (sameSideDot < -1e-6 || crossesAbove);
                const rearBlockerThresh = sumR * KNOCKBACK_REAR_BLOCKER_SDY_RATIO;
                const isRearSideFlip =
                  sdy > rearBlockerThresh + 1e-6 && (sameSideDot < -1e-6 || edy < -1e-6);
                // (a) Same-side strict separation: allow moving strictly away from an overlapping
                //     neighbor without crossing onto its far side or crossing strictly above its
                //     horizontal centerline (never flipping past a Boss, rear blocker, or tight
                //     touching-row seam via lateral dot dominance).
                if (
                  !isBossSideFlip &&
                  !isRearSideFlip &&
                  !crossesAbove &&
                  sameSideDot >= -1e-6 &&
                  endDistSq > startDistSq + 1e-6
                ) {
                  idx = kbGridNext[idx]!;
                  continue;
                }
                // (b) Side-flanker corridor squeeze: ONLY for a side-by-side flanker at batch
                //     entry (preSdy <= 0.25*sumR, never a rear blocker) that pinched inward
                //     during this batch from a pre-batch corridor clearing max(minDist, other.radius);
                //     staying strictly on the same X-side (|sdx|, |edx| >= 0.50*sumR, sdx * edx > 0)
                //     with >= 0.50*sumR path clearance and overlap-free landing. Unmoved/non-pinching
                //     blockers never bypass KNOCKBACK_TUNNEL_RATIO (0.65*sumR).
                const squeezeMinDist = sumR * 0.5;
                const preOx = kbSettledPreActive ? kbSettledPreXScratch[idx]! : ox;
                const preOy = kbSettledPreActive ? kbSettledPreYScratch[idx]! : oy;
                const preSdx = originX - preOx;
                const preSdy = originY - preOy;
                const absSdx = Math.abs(sdx);
                const absPreSdx = Math.abs(preSdx);
                const flankerPinchedInward = absPreSdx > absSdx + 1e-6;
                const preCorridorMinDist = Math.max(minDist, otherRadius);
                if (
                  !isBossSideFlip &&
                  flankerPinchedInward &&
                  preSdy <= rearBlockerThresh + 1e-6 &&
                  absSdx >= squeezeMinDist - 1e-6 &&
                  Math.abs(edx) >= squeezeMinDist - 1e-6 &&
                  absPreSdx >= preCorridorMinDist - 1e-6 &&
                  sdx * edx > 1e-6 &&
                  closestDistSq >= squeezeMinDist * squeezeMinDist - 1e-6 &&
                  endDistSq >= overlapMinDistSq - 1e-6
                ) {
                  idx = kbGridNext[idx]!;
                  continue;
                }
                // (c) Core-stack escape ONLY inside the bounded unstack band [unstackFloorY, maxY],
                //     never against a Boss, and only when genuinely core-stacked (<= 0.30*sumR)
                //     without crossing a rear blocker (preSdy <= 0.25*sumR) measured at batch entry.
                if (
                  allowCoreStackEscape &&
                  !other.isBoss &&
                  startDistSq < minDistSq - 1e-6 &&
                  endDistSq >= minDistSq - 1e-6 &&
                  endDistSq > startDistSq + 1e-6
                ) {
                  const preStartDistSq = preSdx * preSdx + preSdy * preSdy;
                  const coreStackMaxDist = sumR * KNOCKBACK_CORE_STACK_RATIO;
                  if (
                    preStartDistSq <= coreStackMaxDist * coreStackMaxDist + 1e-6 &&
                    preSdy <= rearBlockerThresh + 1e-6
                  ) {
                    idx = kbGridNext[idx]!;
                    continue;
                  }
                }
              }
            }
            if (closestDistSq < startDistSq - 1e-6) {
              return true;
            }
          }
        }
        idx = kbGridNext[idx]!;
      }
    }
  }
  return false;
}

let kbBandCacheOwner: KnockbackRowBandCache | null = null;
let kbBandCacheCMinX = -1;
let kbBandCacheCMaxX = -1;

function findBestLateralXGrid(
  baseX: number,
  candY: number,
  radius: number,
  asherId: number,
  settled: readonly Asher[],
  maxSettledRadius: number,
  world: SimState['world'],
  bandCache: KnockbackRowBandCache,
  maxLateralOffset = Number.POSITIVE_INFINITY,
  explicitMinX?: number,
  explicitMaxX?: number,
  settledCount = settled.length,
  preventTunneling = false,
  sweepOriginX = baseX,
  sweepOriginY = candY,
  skipCenterCheck = false,
  allowEscapeOverlap = false,
  allowCoreStackEscape = false,
): number | null {
  const minX = world.roadLeft + radius;
  const maxX = world.roadRight - radius;
  if (minX > maxX) {
    const midX = (world.roadLeft + world.roadRight) * 0.5;
    return hasOverlapWithGrid(midX, candY, radius, settled, maxSettledRadius, settledCount)
      ? null
      : midX;
  }
  const halfY = candY * 2;
  const halfIdx =
    halfY >= 0 && halfY < KB_BLOCKED_HALF_PX_LEN && Math.trunc(halfY) === halfY ? halfY : -1;
  if (halfIdx >= 0 && radius >= kbBlockedRadiusHalfPx[halfIdx]!) {
    return null;
  }
  const clampedBaseX = clamp(baseX, minX, maxX);
  let searchMinX = Number.isFinite(maxLateralOffset)
    ? Math.max(minX, clampedBaseX - maxLateralOffset)
    : minX;
  let searchMaxX = Number.isFinite(maxLateralOffset)
    ? Math.min(maxX, clampedBaseX + maxLateralOffset)
    : maxX;
  if (explicitMinX !== undefined && Number.isFinite(explicitMinX)) {
    searchMinX = Math.max(searchMinX, explicitMinX);
  }
  if (explicitMaxX !== undefined && Number.isFinite(explicitMaxX)) {
    searchMaxX = Math.min(searchMaxX, explicitMaxX);
  }
  if (searchMinX > searchMaxX) {
    return null;
  }
  const safeBaseX = clamp(clampedBaseX, searchMinX, searchMaxX);
  const searchR = (radius + maxSettledRadius) * KNOCKBACK_OVERLAP_RATIO;
  const cMinY = gridCellY(candY - searchR);
  const cMaxY = gridCellY(candY + searchR);
  const cMinX = gridCellX(searchMinX - searchR);
  const cMaxX = gridCellX(searchMaxX + searchR);
  const isBoundedX =
    explicitMinX !== undefined &&
    explicitMaxX !== undefined &&
    (cMinX > 0 || cMaxX < GRID_COLS - 1);

  if (!isBoundedX) {
    if (
      !skipCenterCheck &&
      !hasOverlapWithGrid(safeBaseX, candY, radius, settled, maxSettledRadius, settledCount) &&
      (!preventTunneling ||
        !hasKnockbackPathTunneling(
          sweepOriginX,
          sweepOriginY,
          safeBaseX,
          candY,
          radius,
          settled,
          maxSettledRadius,
          settledCount,
          allowEscapeOverlap,
          allowCoreStackEscape,
        ))
    ) {
      return safeBaseX;
    }
  }

  const scanMinX = isBoundedX ? cMinX : 0;
  const scanMaxX = isBoundedX ? cMaxX : GRID_COLS - 1;
  if (
    bandCache.cMinY !== cMinY ||
    bandCache.cMaxY !== cMaxY ||
    kbBandCacheOwner !== bandCache ||
    kbBandCacheCMinX !== scanMinX ||
    kbBandCacheCMaxX !== scanMaxX
  ) {
    let count = 0;
    for (let cy = cMinY; cy <= cMaxY; cy += 1) {
      const rowOffset = cy * GRID_COLS;
      for (let cx = scanMinX; cx <= scanMaxX; cx += 1) {
        let idx = kbGridHead[rowOffset + cx]!;
        while (idx !== -1) {
          const other = settled[idx]!;
          if (other.hp <= 0) {
            idx = kbGridNext[idx]!;
            continue;
          }
          const minDist = (radius + sanitizeAsherRadius(other.radius)) * KNOCKBACK_OVERLAP_RATIO;
          kbRowXScratch[count] = other.x;
          kbRowYScratch[count] = other.y;
          kbRowMinDistSqScratch[count] = minDist * minDist;
          count += 1;
          idx = kbGridNext[idx]!;
        }
      }
    }
    bandCache.cMinY = cMinY;
    bandCache.cMaxY = cMaxY;
    bandCache.count = count;
    kbBandCacheOwner = bandCache;
    kbBandCacheCMinX = scanMinX;
    kbBandCacheCMaxX = scanMaxX;
  }

  const bandCount = bandCache.count;
  if (isBoundedX && !skipCenterCheck) {
    let centerOverlap = false;
    for (let i = 0; i < bandCount; i += 1) {
      const dx = safeBaseX - kbRowXScratch[i]!;
      const dy = candY - kbRowYScratch[i]!;
      if (dx * dx + dy * dy < kbRowMinDistSqScratch[i]! - 1e-6) {
        centerOverlap = true;
        break;
      }
    }
    if (
      !centerOverlap &&
      (!preventTunneling ||
        !hasKnockbackPathTunneling(
          sweepOriginX,
          sweepOriginY,
          safeBaseX,
          candY,
          radius,
          settled,
          maxSettledRadius,
          settledCount,
          allowEscapeOverlap,
          allowCoreStackEscape,
        ))
    ) {
      return safeBaseX;
    }
  }

  let intervalCount = 0;
  const filterMinX = isBoundedX ? searchMinX - KNOCKBACK_EDGE_EPS : minX;
  const filterMaxX = isBoundedX ? searchMaxX + KNOCKBACK_EDGE_EPS : maxX;
  for (let i = 0; i < bandCount; i += 1) {
    const dy = candY - kbRowYScratch[i]!;
    const remSq = kbRowMinDistSqScratch[i]! - dy * dy;
    if (remSq <= 1e-6) {
      continue;
    }
    const span = Math.sqrt(remSq);
    const ox = kbRowXScratch[i]!;
    const left = ox - span;
    const right = ox + span;
    if (right < filterMinX || left > filterMaxX) {
      continue;
    }
    kbIntervalStartScratch[intervalCount] = left;
    kbIntervalEndScratch[intervalCount] = right;
    intervalCount += 1;
  }

  const midX = (world.roadLeft + world.roadRight) / 2;
  const preferredDir =
    clampedBaseX < midX - 1e-3
      ? 1
      : clampedBaseX > midX + 1e-3
        ? -1
        : asherId % 2 === 0
          ? 1
          : -1;

  if (intervalCount === 0) {
    if (!preventTunneling) {
      return safeBaseX;
    }
    // [AUD-01 Bug A] When intervalCount === 0 and preventTunneling rejects safeBaseX,
    // search bounded stepped offsets outward from safeBaseX plus [searchMinX, searchMaxX]
    // endpoints so intervalCount === 0 is 100% continuous with intervalCount >= 1.
    const stepX = Math.max(2, radius * 0.25);
    const leftSpan = safeBaseX - searchMinX;
    const rightSpan = searchMaxX - safeBaseX;
    const maxSpan = leftSpan > rightSpan ? leftSpan : rightSpan;
    const centeredSafeBase = Math.abs(safeBaseX - clampedBaseX) <= 1e-6;
    let bestFreeX: number | null = null;
    let bestFreeOffset = Number.POSITIVE_INFINITY;
    let bestFreePref = -1;
    for (let d = stepX; d < maxSpan - 1e-6; d += stepX) {
      if (d > bestFreeOffset + 1e-6 || d > maxLateralOffset + 1e-6) {
        break;
      }
      for (let side = 0; side < 2; side += 1) {
        const dir = side === 0 ? preferredDir : -preferredDir;
        const candX = safeBaseX + dir * d;
        if (candX < searchMinX || candX > searchMaxX) {
          continue;
        }
        const offset = Math.abs(candX - clampedBaseX);
        if (offset > maxLateralOffset + 1e-6 || offset > bestFreeOffset + 1e-6) {
          continue;
        }
        if (
          hasKnockbackPathTunneling(
            sweepOriginX,
            sweepOriginY,
            candX,
            candY,
            radius,
            settled,
            maxSettledRadius,
            settledCount,
            allowEscapeOverlap,
            allowCoreStackEscape,
          )
        ) {
          continue;
        }
        const pref = (candX - clampedBaseX) * preferredDir > 0 ? 1 : 0;
        if (
          offset < bestFreeOffset - 1e-6 ||
          (Math.abs(offset - bestFreeOffset) <= 1e-6 &&
            (pref > bestFreePref ||
              (pref === bestFreePref && (bestFreeX === null || candX < bestFreeX))))
        ) {
          bestFreeOffset = offset;
          bestFreePref = pref;
          bestFreeX = candX;
          if (centeredSafeBase && side === 0) {
            break;
          }
        }
      }
      if (centeredSafeBase && bestFreeX !== null) {
        break;
      }
    }
    for (let which = 0; which < 2; which += 1) {
      const candX = which === 0 ? searchMinX : searchMaxX;
      if (Math.abs(candX - safeBaseX) <= 1e-6) {
        continue;
      }
      const offset = Math.abs(candX - clampedBaseX);
      if (offset > maxLateralOffset + 1e-6 || offset > bestFreeOffset + 1e-6) {
        continue;
      }
      if (
        hasKnockbackPathTunneling(
          sweepOriginX,
          sweepOriginY,
          candX,
          candY,
          radius,
          settled,
          maxSettledRadius,
          settledCount,
          allowEscapeOverlap,
          allowCoreStackEscape,
        )
      ) {
        continue;
      }
      const pref = (candX - clampedBaseX) * preferredDir > 0 ? 1 : 0;
      if (
        offset < bestFreeOffset - 1e-6 ||
        (Math.abs(offset - bestFreeOffset) <= 1e-6 &&
          (pref > bestFreePref ||
            (pref === bestFreePref && (bestFreeX === null || candX < bestFreeX))))
      ) {
        bestFreeOffset = offset;
        bestFreePref = pref;
        bestFreeX = candX;
      }
    }
    return bestFreeX;
  }

  // Insertion-sort forbidden X-intervals canonically by ascending (start, end)
  for (let i = 1; i < intervalCount; i += 1) {
    const ks = kbIntervalStartScratch[i]!;
    const ke = kbIntervalEndScratch[i]!;
    let k = i - 1;
    while (
      k >= 0 &&
      (kbIntervalStartScratch[k]! > ks ||
        (kbIntervalStartScratch[k]! === ks && kbIntervalEndScratch[k]! > ke))
    ) {
      kbIntervalStartScratch[k + 1] = kbIntervalStartScratch[k]!;
      kbIntervalEndScratch[k + 1] = kbIntervalEndScratch[k]!;
      k -= 1;
    }
    kbIntervalStartScratch[k + 1] = ks;
    kbIntervalEndScratch[k + 1] = ke;
  }

  // Merge overlapping forbidden intervals in-place
  let mergedCount = 0;
  let curL = kbIntervalStartScratch[0]!;
  let curR = kbIntervalEndScratch[0]!;
  for (let i = 1; i < intervalCount; i += 1) {
    const s = kbIntervalStartScratch[i]!;
    const e = kbIntervalEndScratch[i]!;
    if (s <= curR) {
      if (e > curR) {
        curR = e;
      }
    } else {
      kbIntervalStartScratch[mergedCount] = curL;
      kbIntervalEndScratch[mergedCount] = curR;
      mergedCount += 1;
      curL = s;
      curR = e;
    }
  }
  kbIntervalStartScratch[mergedCount] = curL;
  kbIntervalEndScratch[mergedCount] = curR;
  mergedCount += 1;

  // Saturated row/span fast-reject: single merged forbidden span strictly covers [searchMinX, searchMaxX].
  // Monotonicity: settled only grows during knockback, so when an unbounded scan covers [minX, maxX],
  // any future asher with r >= radius is also blocked at candY.
  if (
    mergedCount === 1 &&
    kbIntervalStartScratch[0]! < searchMinX - 1e-4 &&
    kbIntervalEndScratch[0]! > searchMaxX + 1e-4
  ) {
    if (
      !isBoundedX &&
      kbIntervalStartScratch[0]! < minX - 1e-4 &&
      kbIntervalEndScratch[0]! > maxX + 1e-4 &&
      halfIdx >= 0 &&
      radius < kbBlockedRadiusHalfPx[halfIdx]!
    ) {
      if (kbBlockedRadiusHalfPx[halfIdx] === Number.POSITIVE_INFINITY) {
        kbBlockedDirtyIndices[kbBlockedDirtyCount] = halfIdx;
        kbBlockedDirtyCount += 1;
      }
      kbBlockedRadiusHalfPx[halfIdx] = radius;
    }
    return null;
  }

  let bestX: number | null = null;
  let bestOffset = Number.POSITIVE_INFINITY;
  let bestPref = -1;

  let minSlot = 0;
  let maxSlot = mergedCount;
  let foundContaining = -1;
  if (preventTunneling) {
    for (let m = 0; m < mergedCount; m += 1) {
      if (
        safeBaseX >= kbIntervalStartScratch[m]! - KNOCKBACK_EDGE_EPS &&
        safeBaseX <= kbIntervalEndScratch[m]! + KNOCKBACK_EDGE_EPS
      ) {
        foundContaining = m;
        break;
      }
    }
    if (foundContaining >= 0) {
      minSlot = foundContaining;
      maxSlot = foundContaining + 1;
    } else {
      let gapSlot = mergedCount;
      for (let m = 0; m < mergedCount; m += 1) {
        if (safeBaseX < kbIntervalStartScratch[m]!) {
          gapSlot = m;
          break;
        }
      }
      minSlot = gapSlot;
      maxSlot = gapSlot;
    }
  }

  // Evaluate canonical gap endpoints (and bounded stepped interior points under anti-tunneling)
  const stepX = Math.max(2, radius * 0.25);
  const centeredSafeBase = Math.abs(safeBaseX - clampedBaseX) <= 1e-6;
  for (let slot = minSlot; slot <= maxSlot; slot += 1) {
    let candA: number;
    let candB: number;
    if (slot === 0) {
      if (!(kbIntervalStartScratch[0]! > minX)) {
        continue;
      }
      candA = minX;
      candB = kbIntervalStartScratch[0]! - KNOCKBACK_EDGE_EPS;
    } else if (slot === mergedCount) {
      if (!(kbIntervalEndScratch[mergedCount - 1]! < maxX)) {
        continue;
      }
      candA = kbIntervalEndScratch[mergedCount - 1]! + KNOCKBACK_EDGE_EPS;
      candB = maxX;
    } else {
      candA = kbIntervalEndScratch[slot - 1]! + KNOCKBACK_EDGE_EPS;
      candB = kbIntervalStartScratch[slot]! - KNOCKBACK_EDGE_EPS;
    }

    // Intersect free gap [candA, candB] with bounded lateral span [searchMinX, searchMaxX]
    const winA = Math.max(candA, searchMinX);
    const winB = Math.min(candB, searchMaxX);
    if (winA > winB + 1e-6) {
      continue;
    }

    if (preventTunneling && foundContaining < 0 && safeBaseX >= winA && safeBaseX <= winB) {
      // Same outward stepped evaluation as intervalCount === 0 for exact continuity
      const leftSpan = safeBaseX - winA;
      const rightSpan = winB - safeBaseX;
      const maxSpan = leftSpan > rightSpan ? leftSpan : rightSpan;
      for (let d = stepX; d < maxSpan - 1e-6; d += stepX) {
        if (d > bestOffset + 1e-6 || d > maxLateralOffset + 1e-6) {
          break;
        }
        for (let side = 0; side < 2; side += 1) {
          const dir = side === 0 ? preferredDir : -preferredDir;
          const candX = safeBaseX + dir * d;
          if (candX < winA || candX > winB) {
            continue;
          }
          const offset = Math.abs(candX - clampedBaseX);
          if (offset > maxLateralOffset + 1e-6 || offset > bestOffset + 1e-6) {
            continue;
          }
          if (
            hasKnockbackPathTunneling(
              sweepOriginX,
              sweepOriginY,
              candX,
              candY,
              radius,
              settled,
              maxSettledRadius,
              settledCount,
              allowEscapeOverlap,
              allowCoreStackEscape,
            )
          ) {
            continue;
          }
          const pref = (candX - clampedBaseX) * preferredDir > 0 ? 1 : 0;
          if (
            offset < bestOffset - 1e-6 ||
            (Math.abs(offset - bestOffset) <= 1e-6 &&
              (pref > bestPref || (pref === bestPref && (bestX === null || candX < bestX))))
          ) {
            bestOffset = offset;
            bestPref = pref;
            bestX = candX;
            if (centeredSafeBase && side === 0) {
              break;
            }
          }
        }
        if (centeredSafeBase && bestX !== null) {
          break;
        }
      }
    }

    let endpointTunneled = false;
    for (let which = 0; which < 2; which += 1) {
      const candX = which === 0 ? winA : winB;
      if (candX < searchMinX || candX > searchMaxX) {
        continue;
      }
      const offset = Math.abs(candX - clampedBaseX);
      if (offset > maxLateralOffset + 1e-6 || offset > bestOffset + 1e-6) {
        continue;
      }
      if (
        !preventTunneling &&
        hasOverlapWithGrid(candX, candY, radius, settled, maxSettledRadius, settledCount)
      ) {
        continue;
      }
      if (
        preventTunneling &&
        hasKnockbackPathTunneling(
          sweepOriginX,
          sweepOriginY,
          candX,
          candY,
          radius,
          settled,
          maxSettledRadius,
          settledCount,
          allowEscapeOverlap,
          allowCoreStackEscape,
        )
      ) {
        endpointTunneled = true;
        continue;
      }
      const pref = (candX - clampedBaseX) * preferredDir > 0 ? 1 : 0;
      if (
        offset < bestOffset - 1e-6 ||
        (Math.abs(offset - bestOffset) <= 1e-6 &&
          (pref > bestPref || (pref === bestPref && (bestX === null || candX < bestX))))
      ) {
        bestOffset = offset;
        bestPref = pref;
        bestX = candX;
      }
    }

    // When the closer edge of an adjacent gap was rejected by path tunneling, probe stepped
    // interior points from the closer edge outward so shoulder deflection takes minimum |dx|.
    if (preventTunneling && foundContaining >= 0 && endpointTunneled && winB - winA > stepX + 1e-6) {
      const fromRight = Math.abs(winB - clampedBaseX) < Math.abs(winA - clampedBaseX);
      const startEdge = fromRight ? winB : winA;
      const stepDir = fromRight ? -stepX : stepX;
      for (
        let candX = startEdge + stepDir;
        fromRight ? candX > winA + 1e-6 : candX < winB - 1e-6;
        candX += stepDir
      ) {
        const offset = Math.abs(candX - clampedBaseX);
        if (offset > maxLateralOffset + 1e-6 || offset > bestOffset + 1e-6) {
          break;
        }
        if (
          hasKnockbackPathTunneling(
            sweepOriginX,
            sweepOriginY,
            candX,
            candY,
            radius,
            settled,
            maxSettledRadius,
            settledCount,
            allowEscapeOverlap,
            allowCoreStackEscape,
          )
        ) {
          continue;
        }
        const pref = (candX - clampedBaseX) * preferredDir > 0 ? 1 : 0;
        if (
          offset < bestOffset - 1e-6 ||
          (Math.abs(offset - bestOffset) <= 1e-6 &&
            (pref > bestPref || (pref === bestPref && (bestX === null || candX < bestX))))
        ) {
          bestOffset = offset;
          bestPref = pref;
          bestX = candX;
        }
        break;
      }
    }
  }

  return bestX;
}

const MAX_KNOCKBACK_LATERAL_SHIFT_PX = 14;
const MAX_SAME_TICK_KNOCKBACK_LATERAL_SHIFT_PX = 24;
const KB_LARGE_BATCH_STRIDE_THRESHOLD = 100;

function probeKnockbackRowX(
  candY: number,
  alreadyChecked: boolean,
  hasExplicitLat: boolean,
  clampedBaseX: number,
  originX: number,
  originalY: number,
  asher: Asher,
  settled: readonly Asher[],
  maxSettledRadius: number,
  settledCount: number,
  world: SimState['world'],
  maxLatShift: number,
  boundedMinX: number,
  boundedMaxX: number,
): number | null {
  const safeRadius = sanitizeAsherRadius(asher.radius);
  const halfY = candY * 2;
  const halfIdx =
    halfY >= 0 && halfY < KB_BLOCKED_HALF_PX_LEN && Math.trunc(halfY) === halfY ? halfY : -1;
  if (halfIdx >= 0 && safeRadius >= kbBlockedRadiusHalfPx[halfIdx]!) {
    return null;
  }
  if (!alreadyChecked && hasExplicitLat) {
    if (
      !hasOverlapWithGrid(clampedBaseX, candY, safeRadius, settled, maxSettledRadius, settledCount) &&
      !hasKnockbackPathTunneling(
        originX,
        originalY,
        clampedBaseX,
        candY,
        safeRadius,
        settled,
        maxSettledRadius,
        settledCount,
      )
    ) {
      return clampedBaseX;
    }
    if (
      !hasOverlapWithGrid(originX, candY, safeRadius, settled, maxSettledRadius, settledCount) &&
      !hasKnockbackPathTunneling(
        originX,
        originalY,
        originX,
        candY,
        safeRadius,
        settled,
        maxSettledRadius,
        settledCount,
      )
    ) {
      return originX;
    }
  }
  return findBestLateralXGrid(
    clampedBaseX,
    candY,
    safeRadius,
    asher.id,
    settled,
    maxSettledRadius,
    world,
    kbBandCacheScratch,
    maxLatShift,
    boundedMinX,
    boundedMaxX,
    settledCount,
    true,
    originX,
    originalY,
    alreadyChecked || hasExplicitLat,
  );
}

function resolveKnockbackPlacement(
  asher: Asher,
  targetY: number,
  originalY: number,
  settled: readonly Asher[],
  settledCount: number,
  maxSettledRadius: number,
  world: SimState['world'],
  desiredX?: number,
  clampBehindWallEdge = false,
  push?: number,
  tickAnchorX?: number,
  batchSize = 1,
): { readonly x: number; readonly y: number } {
  const safeRadius = sanitizeAsherRadius(asher.radius);
  const minX = world.roadLeft + safeRadius;
  const maxX = world.roadRight - safeRadius;
  const originX = clampRoadX(asher.x, safeRadius, world.roadLeft, world.roadRight);
  const wallEdgeCapY = asher.isBoss
    ? world.defenseLineY
    : clampBehindWallEdge
      ? world.defenseLineY - safeRadius
      : world.defenseLineY - 0.5;
  const clampedTargetY = Math.min(targetY, wallEdgeCapY);
  const pushMag =
    push !== undefined && Number.isFinite(push) && push > 0
      ? push
      : Math.max(0, originalY - clampedTargetY);
  const maxLatShift = Math.min(
    MAX_KNOCKBACK_LATERAL_SHIFT_PX,
    Math.max(4, pushMag * 1.15),
    safeRadius * 0.85,
  );
  const kbTickMinX =
    tickAnchorX !== undefined && Number.isFinite(tickAnchorX)
      ? Math.min(originX, tickAnchorX - MAX_SAME_TICK_KNOCKBACK_LATERAL_SHIFT_PX)
      : Number.NEGATIVE_INFINITY;
  const kbTickMaxX =
    tickAnchorX !== undefined && Number.isFinite(tickAnchorX)
      ? Math.max(originX, tickAnchorX + MAX_SAME_TICK_KNOCKBACK_LATERAL_SHIFT_PX)
      : Number.POSITIVE_INFINITY;
  const boundedMinX = Math.max(minX, originX - maxLatShift, kbTickMinX);
  const boundedMaxX = Math.min(maxX, originX + maxLatShift, kbTickMaxX);
  const rawBaseX = desiredX !== undefined && Number.isFinite(desiredX) ? desiredX : originX;
  const clampedBaseX =
    boundedMinX <= boundedMaxX
      ? clamp(rawBaseX, boundedMinX, boundedMaxX)
      : clampRoadX(rawBaseX, safeRadius, world.roadLeft, world.roadRight);
  if (
    !hasOverlapWithGrid(
      clampedBaseX,
      clampedTargetY,
      safeRadius,
      settled,
      maxSettledRadius,
      settledCount,
    ) &&
    !hasKnockbackPathTunneling(
      originX,
      originalY,
      clampedBaseX,
      clampedTargetY,
      safeRadius,
      settled,
      maxSettledRadius,
      settledCount,
    )
  ) {
    kbPlacedScratch.x = clampedBaseX;
    kbPlacedScratch.y = clampedTargetY;
    return kbPlacedScratch;
  }

  const minY = Math.min(clampedTargetY, TOP_ENGAGE_Y + safeRadius);
  const maxY = Math.max(minY, Math.min(originalY, wallEdgeCapY));
  const startY = clamp(clampedTargetY, minY, maxY);
  const stepY = Math.max(4, Math.round(safeRadius * 0.3));
  // Snap row scan to a canonical integer grid after testing exact startY so ALL live moving
  // ashers (with arbitrary fractional y) share identical kbBlockedRadiusHalfPx saturation slots.
  const alignedStartY = Math.ceil((startY + 0.5) / stepY) * stepY;

  kbBandCacheScratch.cMinY = -1;
  kbBandCacheScratch.cMaxY = -1;
  kbBandCacheScratch.count = 0;

  // [AUD-01 Bug B / AUD-06a / 35J-KB R2] Fast vertical-first check on the immediate next canonical
  // row (<= stepY + 1px below startY) BEFORE triggering lateral deflection: when dx=0 is clear just
  // 1-5px below startY (e.g. dense marching wall rows in 3x12/4x12), return straight back with zero
  // lateral cascade and zero bandCache/interval cost! Otherwise run ONE single-pass interleaved row
  // scan using the L1-hot bounded bandCache (avoiding redundant spatial-grid walks and preventing
  // -4px micro-steps near originalY from pre-empting full-depth shoulder deflection).
  const hasExplicitLat = Math.abs(clampedBaseX - originX) > 1e-6;
  const startCheckedAtBase = Math.abs(startY - clampedTargetY) <= 1e-9;
  const hasMidRow = alignedStartY >= maxY - 1e-6 && maxY - startY > 1;
  const midY = hasMidRow ? (startY + maxY) * 0.5 : startY;

  if (
    !startCheckedAtBase &&
    !hasOverlapWithGrid(clampedBaseX, startY, safeRadius, settled, maxSettledRadius, settledCount) &&
    !hasKnockbackPathTunneling(
      originX,
      originalY,
      clampedBaseX,
      startY,
      safeRadius,
      settled,
      maxSettledRadius,
      settledCount,
    )
  ) {
    kbPlacedScratch.x = clampedBaseX;
    kbPlacedScratch.y = startY;
    return kbPlacedScratch;
  }
  if (
    hasExplicitLat &&
    !hasOverlapWithGrid(originX, startY, safeRadius, settled, maxSettledRadius, settledCount) &&
    !hasKnockbackPathTunneling(
      originX,
      originalY,
      originX,
      startY,
      safeRadius,
      settled,
      maxSettledRadius,
      settledCount,
    )
  ) {
    kbPlacedScratch.x = originX;
    kbPlacedScratch.y = startY;
    return kbPlacedScratch;
  }

  // Immediate 1-row straight-vertical fast check (<= stepY + 1px below startY)
  const firstVertY = hasMidRow ? midY : alignedStartY;
  const checkFirstVert = firstVertY < maxY - 1e-6 && firstVertY - startY <= stepY + 1 + 1e-6;
  if (checkFirstVert) {
    if (
      !hasOverlapWithGrid(clampedBaseX, firstVertY, safeRadius, settled, maxSettledRadius, settledCount) &&
      !hasKnockbackPathTunneling(
        originX,
        originalY,
        clampedBaseX,
        firstVertY,
        safeRadius,
        settled,
        maxSettledRadius,
        settledCount,
      )
    ) {
      kbPlacedScratch.x = clampedBaseX;
      kbPlacedScratch.y = firstVertY;
      return kbPlacedScratch;
    }
    if (
      hasExplicitLat &&
      !hasOverlapWithGrid(originX, firstVertY, safeRadius, settled, maxSettledRadius, settledCount) &&
      !hasKnockbackPathTunneling(
        originX,
        originalY,
        originX,
        firstVertY,
        safeRadius,
        settled,
        maxSettledRadius,
        settledCount,
      )
    ) {
      kbPlacedScratch.x = originX;
      kbPlacedScratch.y = firstVertY;
      return kbPlacedScratch;
    }
  }

  // Single-pass interleaved row scan using hot bounded bandCache
  const lateralAtTarget = findBestLateralXGrid(
    clampedBaseX,
    startY,
    safeRadius,
    asher.id,
    settled,
    maxSettledRadius,
    world,
    kbBandCacheScratch,
    maxLatShift,
    boundedMinX,
    boundedMaxX,
    settledCount,
    true,
    originX,
    originalY,
    true,
  );
  if (lateralAtTarget !== null) {
    kbPlacedScratch.x = lateralAtTarget;
    kbPlacedScratch.y = startY;
    return kbPlacedScratch;
  }

  if (hasMidRow) {
    const midAlreadyChecked = checkFirstVert && Math.abs(midY - firstVertY) <= 1e-9;
    if (!midAlreadyChecked && hasExplicitLat) {
      if (
        !hasOverlapWithGrid(clampedBaseX, midY, safeRadius, settled, maxSettledRadius, settledCount) &&
        !hasKnockbackPathTunneling(
          originX,
          originalY,
          clampedBaseX,
          midY,
          safeRadius,
          settled,
          maxSettledRadius,
          settledCount,
        )
      ) {
        kbPlacedScratch.x = clampedBaseX;
        kbPlacedScratch.y = midY;
        return kbPlacedScratch;
      }
      if (
        !hasOverlapWithGrid(originX, midY, safeRadius, settled, maxSettledRadius, settledCount) &&
        !hasKnockbackPathTunneling(
          originX,
          originalY,
          originX,
          midY,
          safeRadius,
          settled,
          maxSettledRadius,
          settledCount,
        )
      ) {
        kbPlacedScratch.x = originX;
        kbPlacedScratch.y = midY;
        return kbPlacedScratch;
      }
    }
    const lateralAtMid = findBestLateralXGrid(
      clampedBaseX,
      midY,
      safeRadius,
      asher.id,
      settled,
      maxSettledRadius,
      world,
      kbBandCacheScratch,
      maxLatShift,
      boundedMinX,
      boundedMaxX,
      settledCount,
      true,
      originX,
      originalY,
      midAlreadyChecked || hasExplicitLat,
    );
    if (lateralAtMid !== null) {
      kbPlacedScratch.x = lateralAtMid;
      kbPlacedScratch.y = midY;
      return kbPlacedScratch;
    }
  }

  const useCoarseStride = batchSize >= KB_LARGE_BATCH_STRIDE_THRESHOLD;
  const rowStrideY = useCoarseStride ? stepY * 2 : stepY;
  for (let candY = alignedStartY; candY < maxY - 1e-6; candY += rowStrideY) {
    const alreadyChecked = checkFirstVert && candY === alignedStartY && !hasMidRow;
    const candX = probeKnockbackRowX(
      candY,
      alreadyChecked,
      hasExplicitLat,
      clampedBaseX,
      originX,
      originalY,
      asher,
      settled,
      maxSettledRadius,
      settledCount,
      world,
      maxLatShift,
      boundedMinX,
      boundedMaxX,
    );
    if (candX !== null) {
      if (useCoarseStride && candY > alignedStartY) {
        // [R84-D3 / db4083cb #1] Before accepting a deeper coarse even row candY, sweep all
        // skipped earlier odd rows in ascending-Y (maximum-KB) order so narrow odd corridors
        // are never bypassed by a deeper open even row (zero extra cost on 1-step hits where
        // alignedStartY + stepY === candY - stepY).
        for (let oddY = alignedStartY + stepY; oddY < candY - 1e-6; oddY += rowStrideY) {
          const refineX = probeKnockbackRowX(
            oddY,
            false,
            hasExplicitLat,
            clampedBaseX,
            originX,
            originalY,
            asher,
            settled,
            maxSettledRadius,
            settledCount,
            world,
            maxLatShift,
            boundedMinX,
            boundedMaxX,
          );
          if (refineX !== null) {
            kbPlacedScratch.x = refineX;
            kbPlacedScratch.y = oddY;
            return kbPlacedScratch;
          }
        }
      }
      kbPlacedScratch.x = candX;
      kbPlacedScratch.y = candY;
      return kbPlacedScratch;
    }
  }
  if (useCoarseStride) {
    // [AUD6-02] Only when every coarse-stride even row fails, sweep skipped odd rows
    // (alignedStartY + stepY, +3*stepY, ... < maxY, including any trailing odd row)
    // in descending-knockback order so narrow odd-row corridors are never swallowed to 0px.
    for (let oddY = alignedStartY + stepY; oddY < maxY - 1e-6; oddY += rowStrideY) {
      const oddX = probeKnockbackRowX(
        oddY,
        false,
        hasExplicitLat,
        clampedBaseX,
        originX,
        originalY,
        asher,
        settled,
        maxSettledRadius,
        settledCount,
        world,
        maxLatShift,
        boundedMinX,
        boundedMaxX,
      );
      if (oddX !== null) {
        kbPlacedScratch.x = oddX;
        kbPlacedScratch.y = oddY;
        return kbPlacedScratch;
      }
    }
  }

  if (maxY > startY + 1e-6) {
    // Only after all upward rows (candY < maxY) find no clear slot, stop cleanly at maxY
    // with zero lateral jitter if (originX, maxY) is already overlap-free.
    const checkedBaseAtMax = hasExplicitLat && maxY < originalY - 1e-6;
    if (
      checkedBaseAtMax &&
      !hasOverlapWithGrid(clampedBaseX, maxY, safeRadius, settled, maxSettledRadius, settledCount) &&
      !hasKnockbackPathTunneling(
        originX,
        originalY,
        clampedBaseX,
        maxY,
        safeRadius,
        settled,
        maxSettledRadius,
        settledCount,
      )
    ) {
      kbPlacedScratch.x = clampedBaseX;
      kbPlacedScratch.y = maxY;
      return kbPlacedScratch;
    }
    if (
      !hasOverlapWithGrid(originX, maxY, safeRadius, settled, maxSettledRadius, settledCount) &&
      !hasKnockbackPathTunneling(
        originX,
        originalY,
        originX,
        maxY,
        safeRadius,
        settled,
        maxSettledRadius,
        settledCount,
      )
    ) {
      kbPlacedScratch.x = originX;
      kbPlacedScratch.y = maxY;
      return kbPlacedScratch;
    }
    const candXAtMax = findBestLateralXGrid(
      clampedBaseX,
      maxY,
      safeRadius,
      asher.id,
      settled,
      maxSettledRadius,
      world,
      kbBandCacheScratch,
      maxLatShift,
      boundedMinX,
      boundedMaxX,
      settledCount,
      true,
      originX,
      originalY,
      !hasExplicitLat || checkedBaseAtMax,
    );
    if (candXAtMax !== null) {
      kbPlacedScratch.x = candXAtMax;
      kbPlacedScratch.y = maxY;
      return kbPlacedScratch;
    }
  }

  const isWallClamped = clampBehindWallEdge && originalY > wallEdgeCapY + 1e-6;
  const unstackShift = Math.min(22, Math.max(maxLatShift, safeRadius * 1.15));
  const unstackMinX = Math.max(minX, originX - unstackShift, kbTickMinX);
  const unstackMaxX = Math.min(maxX, originX + unstackShift, kbTickMaxX);
  const unstackEngageFloorY = asher.isBoss
    ? getBossEngageY(asher)
    : TOP_ENGAGE_Y + safeRadius;
  // Exact Euclidean minimum vertical unstack height above wallEdgeCapY needed to separate two
  // core-stacked same-radius circles to KNOCKBACK_OVERLAP_RATIO without exceeding unstackShift (<=22px):
  // e.g. r=18 -> 28px (y=774), r=20 -> 32px (y=768, passes quality-sim pre-breach 0.96 separation!).
  const samePairMinDist = safeRadius * 2 * KNOCKBACK_OVERLAP_RATIO;
  const minCoreUp =
    samePairMinDist > unstackShift
      ? Math.ceil(Math.sqrt(samePairMinDist * samePairMinDist - unstackShift * unstackShift))
      : 0;
  const maxUnstackUp = Math.min(34, Math.max(22, minCoreUp, Math.ceil(pushMag + 12)));
  const unstackFloorY = Math.max(unstackEngageFloorY, maxY - maxUnstackUp);

  if (isWallClamped) {
    // [AUD-02 / 35J-KB R2] Wall-clamp unstacking fallback (runs for BOTH maxY === startY and
    // maxY > startY whenever regular placement could not find an overlap-free spot behind
    // wallEdgeCapY): bound lateral shift <= 22px (< 25px anti-teleport cap), sweep from originalY
    // with strict same-side / core-stack anti-tunneling, and always probe down to unstackFloorY.
    for (let unstackY = maxY; ; unstackY -= stepY) {
      const cy = unstackY < unstackFloorY ? unstackFloorY : unstackY;
      const unstackedX = findBestLateralXGrid(
        clampedBaseX,
        cy,
        safeRadius,
        asher.id,
        settled,
        maxSettledRadius,
        world,
        kbBandCacheScratch,
        unstackShift,
        unstackMinX,
        unstackMaxX,
        settledCount,
        true,
        originX,
        originalY,
        false,
        true,
        true,
      );
      if (unstackedX !== null) {
        kbPlacedScratch.x = unstackedX;
        kbPlacedScratch.y = cy;
        return kbPlacedScratch;
      }
      if (cy <= unstackFloorY + 1e-6) {
        break;
      }
    }
  }

  // Step 3: Zero-allocation bounded best-clearance fallback inside [boundedMinX, boundedMaxX] x [startY, maxY].
  // Pass allowEscapeOverlap=isWallClamped so wall-clamped units can separate on the same side of a
  // shifted neighbor without cascading across full-road rows; only if bounded Step 3 still leaves a
  // wall-clamped unit severely crushed (bestClearance < -0.55*radius) expand to [unstackMinX, unstackMaxX]
  // x [Math.min(startY, unstackFloorY), maxY] (fixes REJ-01 #11/#12 & REJ-02 without domino cascades!).
  const ySpan = Math.max(0, maxY - startY);
  const ySteps = ySpan > 1e-6 ? Math.min(6, Math.max(2, Math.ceil(ySpan / 28))) : 1;
  const xSpan = Math.max(0, boundedMaxX - boundedMinX);
  const xSteps = xSpan > 1e-6 ? 5 : 1;

  let bestX = originX;
  let bestY = maxY;
  let bestClearance = minClearanceToGridBounded(
    originX,
    maxY,
    safeRadius,
    settled,
    maxSettledRadius,
    Number.NEGATIVE_INFINITY,
    settledCount,
  );
  let bestOffset = Math.abs(originX - clampedBaseX);

  for (let yi = 0; yi < ySteps; yi += 1) {
    const cy =
      ySteps === 1
        ? startY
        : yi === 0
          ? maxY
          : yi === 1
            ? startY
            : startY + (ySpan * (yi - 1)) / (ySteps - 1);
    for (let xi = 0; xi < xSteps; xi += 1) {
      const cx =
        xSteps === 1
          ? clampedBaseX
          : xi === 0
            ? clampedBaseX
            : boundedMinX + (xSpan * (xi - 1)) / (xSteps - 2);
      if (
        hasKnockbackPathTunneling(
          originX,
          originalY,
          cx,
          cy,
          safeRadius,
          settled,
          maxSettledRadius,
          settledCount,
          isWallClamped,
          isWallClamped && cy >= unstackFloorY - 1e-6,
        )
      ) {
        continue;
      }
      const clearance = minClearanceToGridBounded(
        cx,
        cy,
        safeRadius,
        settled,
        maxSettledRadius,
        bestClearance - 1e-6,
        settledCount,
      );
      const offset = Math.abs(cx - clampedBaseX);
      if (
        clearance > bestClearance + 1e-6 ||
        (Math.abs(clearance - bestClearance) <= 1e-6 &&
          (cy < bestY - 1e-6 ||
            (Math.abs(cy - bestY) <= 1e-6 &&
              (offset < bestOffset - 1e-6 ||
                (Math.abs(offset - bestOffset) <= 1e-6 && cx < bestX)))))
      ) {
        bestClearance = clearance;
        bestOffset = offset;
        bestX = cx;
        bestY = cy;
      }
    }
  }

  // Emergency wall-clamp Step 3 expansion: ONLY when a wall-clamped unit STILL has severe overlap
  // after bounded [boundedMinX, boundedMaxX] search (e.g., core-stacked 3x kiln-ram or wall-pinned #12).
  if (isWallClamped && bestClearance < -safeRadius * 0.55) {
    const uStartY = Math.min(startY, unstackFloorY);
    const uYSpan = Math.max(0, maxY - uStartY);
    const uYSteps = uYSpan > 1e-6 ? Math.min(6, Math.max(2, Math.ceil(uYSpan / 28))) : 1;
    const uXSpan = Math.max(0, unstackMaxX - unstackMinX);
    const uXSteps = uXSpan > 1e-6 ? 7 : 1;
    for (let yi = 0; yi < uYSteps; yi += 1) {
      const cy =
        uYSteps === 1
          ? uStartY
          : yi === 0
            ? maxY
            : yi === 1
              ? uStartY
              : uStartY + (uYSpan * (yi - 1)) / (uYSteps - 1);
      for (let xi = 0; xi < uXSteps; xi += 1) {
        const cx =
          uXSteps === 1
            ? clampedBaseX
            : xi === 0
              ? clampedBaseX
              : unstackMinX + (uXSpan * (xi - 1)) / (uXSteps - 2);
        if (
          hasKnockbackPathTunneling(
            originX,
            originalY,
            cx,
            cy,
            safeRadius,
            settled,
            maxSettledRadius,
            settledCount,
            true,
            cy >= unstackFloorY - 1e-6,
          )
        ) {
          continue;
        }
        const clearance = minClearanceToGridBounded(
          cx,
          cy,
          safeRadius,
          settled,
          maxSettledRadius,
          bestClearance - 1e-6,
          settledCount,
        );
        const offset = Math.abs(cx - clampedBaseX);
        if (
          clearance > bestClearance + 1e-6 ||
          (Math.abs(clearance - bestClearance) <= 1e-6 &&
            (cy < bestY - 1e-6 ||
              (Math.abs(cy - bestY) <= 1e-6 &&
                (offset < bestOffset - 1e-6 ||
                  (Math.abs(offset - bestOffset) <= 1e-6 && cx < bestX)))))
        ) {
          bestClearance = clearance;
          bestOffset = offset;
          bestX = cx;
          bestY = cy;
        }
      }
    }
  }

  kbPlacedScratch.x = bestX;
  kbPlacedScratch.y = bestY;
  return kbPlacedScratch;
}

interface KnockbackCandidate {
  readonly asher: Asher;
  readonly originalY: number;
  readonly push: number;
  readonly desiredX?: number;
}

function applySafeKnockbackBatch(
  state: SimState,
  knockbackCandidates: KnockbackCandidate[],
  clampBehindWallEdge = false,
  candidateCount = knockbackCandidates.length,
): void {
  if (candidateCount === 0) {
    return;
  }
  invalidateRailCorridorDrCache();

  let settledCount = 0;
  let usedHitSet = false;
  try {
    let validCount = 0;
    const defenseLineY = state.world.defenseLineY;
    for (let i = 0; i < candidateCount; i += 1) {
      const entry = knockbackCandidates[i]!;
      if (
        entry.asher.hp > 0 &&
        !isAsherProtectedFromDamage(entry.asher, state.tick) &&
        !isHeatRangedChargingBraced(entry.asher, defenseLineY) &&
        entry.push > 0
      ) {
        if (i !== validCount) {
          const tmp = knockbackCandidates[validCount]!;
          knockbackCandidates[validCount] = entry;
          knockbackCandidates[i] = tmp;
        }
        validCount += 1;
      }
    }
    if (validCount === 0) {
      return;
    }
    if (projGridActive) {
      projGridDisplaced = true;
    }

    const ashers = state.ashers;
    const asherLen = ashers.length;
    ensureGridCapacity(asherLen);
    ensureKbPrePosCapacity(validCount);
    ensureKbSettledPreCapacity(asherLen);

    if (validCount === 1) {
      const soleHitId = knockbackCandidates[0]!.asher.id;
      for (let i = 0; i < asherLen; i += 1) {
        const a = ashers[i]!;
        if (a.hp > 0 && a.id !== soleHitId) {
          kbSettledScratch[settledCount] = a;
          kbSettledPreXScratch[settledCount] = a.x;
          kbSettledPreYScratch[settledCount] = a.y;
          settledCount += 1;
        }
      }
    } else if (validCount <= KB_HIT_LINEAR_THRESHOLD) {
      for (let i = 0; i < asherLen; i += 1) {
        const a = ashers[i]!;
        if (a.hp <= 0) {
          continue;
        }
        let isHit = false;
        const aId = a.id;
        for (let k = 0; k < validCount; k += 1) {
          if (knockbackCandidates[k]!.asher.id === aId) {
            isHit = true;
            break;
          }
        }
        if (!isHit) {
          kbSettledScratch[settledCount] = a;
          kbSettledPreXScratch[settledCount] = a.x;
          kbSettledPreYScratch[settledCount] = a.y;
          settledCount += 1;
        }
      }
    } else {
      usedHitSet = true;
      for (let k = 0; k < validCount; k += 1) {
        kbHitSetScratch.add(knockbackCandidates[k]!.asher.id);
      }
      for (let i = 0; i < asherLen; i += 1) {
        const a = ashers[i]!;
        if (a.hp > 0 && !kbHitSetScratch.has(a.id)) {
          kbSettledScratch[settledCount] = a;
          kbSettledPreXScratch[settledCount] = a.x;
          kbSettledPreYScratch[settledCount] = a.y;
          settledCount += 1;
        }
      }
    }
    kbSettledPreActive = true;
    let maxSettledRadius = buildKnockbackSpatialGrid(kbSettledScratch, settledCount);

    if (validCount > 1) {
      kbSortDefenseLineY = state.world.defenseLineY;
      kbSortClampBehindWallEdge = clampBehindWallEdge;
      sortKnockbackCandidates(knockbackCandidates, validCount);
    }

    let anyDisplaced = false;
    const trackTickAnchor = kbTickAnchorActive && kbTickAnchorState === state;
    for (let i = 0; i < validCount; i += 1) {
      const entry = knockbackCandidates[i]!;
      const asher = entry.asher;
      const baseY = asher.y;
      const preX = asher.x;
      kbPreXScratch[i] = preX;
      kbPreYScratch[i] = baseY;
      const safeRadius = sanitizeAsherRadius(asher.radius);
      const tickAnchorX = trackTickAnchor
        ? getOrRecordKbTickAnchorX(
            asher.id,
            clampRoadX(preX, safeRadius, state.world.roadLeft, state.world.roadRight),
          )
        : undefined;
      const minKnockbackY = asher.isBoss
        ? getBossEngageY(asher)
        : TOP_ENGAGE_Y + safeRadius;
      const targetY = Math.min(baseY, Math.max(minKnockbackY, baseY - entry.push));
      const placed = resolveKnockbackPlacement(
        asher,
        targetY,
        baseY,
        kbSettledScratch,
        settledCount,
        maxSettledRadius,
        state.world,
        entry.desiredX,
        clampBehindWallEdge,
        entry.push,
        tickAnchorX,
        validCount,
      );
      if (placed.x !== preX || placed.y !== baseY) {
        anyDisplaced = true;
      }
      asher.x = placed.x;
      asher.y = placed.y;
      kbSettledScratch[settledCount] = asher;
      kbSettledPreXScratch[settledCount] = preX;
      kbSettledPreYScratch[settledCount] = baseY;
      maxSettledRadius = insertKnockbackSpatialGrid(settledCount, asher, maxSettledRadius);
      settledCount += 1;
    }

    if (anyDisplaced && state.projectiles.length > 0) {
      reaimRicochetsAfterKnockback(
        state,
        knockbackCandidates,
        kbPreXScratch,
        kbPreYScratch,
        validCount,
      );
    }
  } finally {
    kbSettledPreActive = false;
    if (usedHitSet && kbHitSetScratch.size > 0) {
      kbHitSetScratch.clear();
    }
    for (let i = 0; i < settledCount; i += 1) {
      kbSettledScratch[i] = null as unknown as Asher;
    }
    if (displacedIndexByIdScratch.size > 0) {
      displacedIndexByIdScratch.clear();
    }
  }
}

function reaimRicochetsAfterKnockback(
  state: SimState,
  knockbackCandidates: readonly KnockbackCandidate[],
  preXs: Float64Array,
  preYs: Float64Array,
  candidateCount = knockbackCandidates.length,
): void {
  const projectiles = state.projectiles;
  const projLen = projectiles.length;
  let hasTrackingRicochet = false;
  for (let i = 0; i < projLen; i += 1) {
    const p = projectiles[i]!;
    if (p.bouncedCount > 0 && p.ricochetTargetId !== undefined) {
      hasTrackingRicochet = true;
      break;
    }
  }
  if (!hasTrackingRicochet || candidateCount === 0) {
    return;
  }

  const useMap = candidateCount > KB_HIT_LINEAR_THRESHOLD;
  try {
    if (useMap) {
      for (let i = 0; i < candidateCount; i += 1) {
        const asher = knockbackCandidates[i]!.asher;
        if (asher.hp > 0 && !isAsherProtectedFromDamage(asher, state.tick)) {
          displacedIndexByIdScratch.set(asher.id, i);
        }
      }
      if (displacedIndexByIdScratch.size === 0) {
        return;
      }
    }

    const defenseLineY = state.world.defenseLineY;
    const effectiveNonBossSpeedMult = resolveEffectiveNonBossSpeedMult(state);
    for (let i = 0; i < projLen; i += 1) {
      const p = projectiles[i]!;
      if (p.bouncedCount <= 0 || p.ricochetTargetId === undefined) {
        continue;
      }
      const targetId = p.ricochetTargetId;
      let candIdx = -1;
      if (useMap) {
        const found = displacedIndexByIdScratch.get(targetId);
        if (found !== undefined) {
          candIdx = found;
        }
      } else {
        for (let k = 0; k < candidateCount; k += 1) {
          const asher = knockbackCandidates[k]!.asher;
          if (
            asher.id === targetId &&
            asher.hp > 0 &&
            !isAsherProtectedFromDamage(asher, state.tick)
          ) {
            candIdx = k;
            break;
          }
        }
      }
      if (candIdx < 0) {
        continue;
      }
      const target = knockbackCandidates[candIdx]!.asher;
      if (hasHitId(p.hitIds, target.id)) {
        continue;
      }
      const speed = Math.hypot(p.vx, p.vy);
      if (!(speed > 1e-6)) {
        continue;
      }
      // R27-2: Check passed-target dot product against the target's PRE-knockback position so
      // upward knockback moving the target behind the velocity ray never aborts re-aim.
      const preX = preXs[candIdx]!;
      const preY = preYs[candIdx]!;
      if (p.lifeTicks > 0 && (preX - p.x) * p.vx + (preY - p.y) * p.vy <= 0) {
        continue;
      }
      const dir = computeRicochetDirection(
        p.x,
        p.y,
        target,
        p.vx,
        p.vy,
        speed,
        defenseLineY,
        state.world.roadLeft,
        state.world.roadRight,
        effectiveNonBossSpeedMult,
      );
      p.vx = dir.nx * speed;
      p.vy = dir.ny * speed;
    }
  } finally {
    if (useMap && displacedIndexByIdScratch.size > 0) {
      displacedIndexByIdScratch.clear();
    }
  }
}

function pushUniqueClearRow(rows: number[], rowY: number): void {
  for (let i = 0; i < rows.length; i += 1) {
    if (Math.abs(rows[i]! - rowY) <= 1e-6) {
      return;
    }
  }
  rows.push(rowY);
}

function resolveChargeInterruptPushbackClearance(state: SimState, boss: Asher): void {
  const ashers = state.ashers;
  const asherLen = ashers.length;
  if (asherLen < 2 || boss.hp <= 0) {
    return;
  }

  const bossR = sanitizeAsherRadius(boss.radius);
  clearScratchArray(chargeClearOverlappedScratch);
  clearScratchArray(chargeClearSettledScratch);

  try {
    for (let i = 0; i < asherLen; i += 1) {
      const a = ashers[i]!;
      if (a.hp <= 0) {
        continue;
      }
      if (!a.isBoss && a.id !== boss.id) {
        const minClear =
          (bossR + sanitizeAsherRadius(a.radius)) * CHARGE_INTERRUPT_CLEARANCE_TRIGGER_RATIO;
        const dx = a.x - boss.x;
        const dy = a.y - boss.y;
        if (dx * dx + dy * dy < minClear * minClear - 1e-6) {
          chargeClearOverlappedScratch.push(a);
          continue;
        }
      }
      chargeClearSettledScratch.push(a);
    }

    if (chargeClearOverlappedScratch.length === 0) {
      return;
    }

    if (chargeClearOverlappedScratch.length > 1) {
      chargeClearOverlappedScratch.sort(compareAshersById);
    }

    const world = state.world;
    const roadLeft = world.roadLeft;
    const roadRight = world.roadRight;
    const defenseLineY = world.defenseLineY;

    ensureGridCapacity(asherLen);
    if (projGridActive) {
      projGridDisplaced = true;
    }
    let maxSettledRadius = buildKnockbackSpatialGrid(chargeClearSettledScratch);
    const hudBottom = hasTidebringerRuleOverride(boss) ? 132 : 108;

    for (let i = 0; i < chargeClearOverlappedScratch.length; i += 1) {
      const other = chargeClearOverlappedScratch[i]!;
      const r = sanitizeAsherRadius(other.radius);
      const minX = roadLeft + r;
      const maxX = roadRight - r;
      const minY = Math.max(TOP_ENGAGE_Y, hudBottom) + r + 2;
      const hasStopRange = (other.stopRange ?? 0) > 0;
      const isHeatRanged =
        hasStopRange &&
        !other.isBoss &&
        other.tidebringerId === undefined &&
        (other.turretHeatOnHit ?? 0) > 0 &&
        (other.rangedAttackIntervalTicks ?? 0) > 0;
      const stopY = hasStopRange ? defenseLineY - other.stopRange! : defenseLineY - r;
      const wallMaxY = Math.max(minY, defenseLineY - r);
      const maxY = isHeatRanged ? Math.max(minY, Math.min(wallMaxY, stopY)) : wallMaxY;
      let belowMaxY = Math.max(minY, Math.min(maxY, defenseLineY - Math.max(r + 24, 56)));
      if (hasStopRange) {
        belowMaxY = Math.min(belowMaxY, Math.max(other.y, stopY));
      }
      const origX = other.x;
      const origY = other.y;
      const baseY = clamp(other.y, minY, maxY);
      const bossClearDist = (bossR + r) * CHARGE_INTERRUPT_CLEARANCE_TRIGGER_RATIO;
      const bossClearY = bossR + r + 4;
      const rawAboveY = boss.y - bossClearY;
      const rawAboveY32 = boss.y - bossClearY - 32;
      const rawAboveY64 = boss.y - bossClearY - 64;
      const rawBelowY = boss.y + bossClearY;
      const rawBelowY32 = boss.y + bossClearY + 32;
      const rawBelowY64 = boss.y + bossClearY + 64;
      const preferBelow = other.y >= boss.y && rawBelowY <= belowMaxY;

      clearScratchArray(chargeClearRowsScratch);
      pushUniqueClearRow(chargeClearRowsScratch, baseY);
      if (preferBelow) {
        if (rawBelowY >= minY && rawBelowY <= belowMaxY) {
          pushUniqueClearRow(chargeClearRowsScratch, rawBelowY);
        }
        if (rawAboveY >= minY) {
          pushUniqueClearRow(chargeClearRowsScratch, clamp(rawAboveY, minY, maxY));
        }
        if (rawBelowY32 >= minY && rawBelowY32 <= belowMaxY) {
          pushUniqueClearRow(chargeClearRowsScratch, rawBelowY32);
        }
        if (rawAboveY32 >= minY) {
          pushUniqueClearRow(chargeClearRowsScratch, clamp(rawAboveY32, minY, maxY));
        }
        if (rawBelowY64 >= minY && rawBelowY64 <= belowMaxY) {
          pushUniqueClearRow(chargeClearRowsScratch, rawBelowY64);
        }
        if (rawAboveY64 >= minY) {
          pushUniqueClearRow(chargeClearRowsScratch, clamp(rawAboveY64, minY, maxY));
        }
      } else {
        if (rawAboveY >= minY) {
          pushUniqueClearRow(chargeClearRowsScratch, clamp(rawAboveY, minY, maxY));
        }
        if (rawBelowY >= minY && rawBelowY <= belowMaxY) {
          pushUniqueClearRow(chargeClearRowsScratch, rawBelowY);
        }
        if (rawAboveY32 >= minY) {
          pushUniqueClearRow(chargeClearRowsScratch, clamp(rawAboveY32, minY, maxY));
        }
        if (rawBelowY32 >= minY && rawBelowY32 <= belowMaxY) {
          pushUniqueClearRow(chargeClearRowsScratch, rawBelowY32);
        }
        if (rawAboveY64 >= minY) {
          pushUniqueClearRow(chargeClearRowsScratch, clamp(rawAboveY64, minY, maxY));
        }
        if (rawBelowY64 >= minY && rawBelowY64 <= belowMaxY) {
          pushUniqueClearRow(chargeClearRowsScratch, rawBelowY64);
        }
      }

      let placedX = clampRoadX(other.x, r, roadLeft, roadRight);
      let placedY = baseY;
      let placed = false;

      for (let rIdx = 0; rIdx < chargeClearRowsScratch.length; rIdx += 1) {
        const rowY = chargeClearRowsScratch[rIdx]!;
        chargeClearBandCacheScratch.cMinY = -1;
        chargeClearBandCacheScratch.cMaxY = -1;
        chargeClearBandCacheScratch.count = 0;
        const clearX = findBestLateralXGrid(
          other.x,
          rowY,
          r,
          other.id,
          chargeClearSettledScratch,
          maxSettledRadius,
          world,
          chargeClearBandCacheScratch,
        );
        if (clearX !== null) {
          placedX = clearX;
          placedY = rowY;
          placed = true;
          break;
        }
      }

      if (!placed) {
        let bestClearMargin = Number.NEGATIVE_INFINITY;
        let bestClearX = placedX;
        let bestClearY = placedY;
        let hasClearCandidate = false;
        let bestBossDist = Number.NEGATIVE_INFINITY;
        let bestAnyX = placedX;
        let bestAnyY = placedY;
        for (let rIdx = 0; rIdx < chargeClearRowsScratch.length; rIdx += 1) {
          const rowY = chargeClearRowsScratch[rIdx]!;
          for (let step = 0; step <= 12; step += 1) {
            const cx =
              minX <= maxX ? minX + ((maxX - minX) * step) / 12 : (roadLeft + roadRight) * 0.5;
            const bossDist = Math.hypot(cx - boss.x, rowY - boss.y);
            const isBossClear = bossDist >= bossClearDist;
            if (!isBossClear && hasClearCandidate) {
              continue;
            }
            if (isBossClear) {
              const margin = minClearanceToGridBounded(
                cx,
                rowY,
                r,
                chargeClearSettledScratch,
                maxSettledRadius,
                bestClearMargin,
              );
              if (margin > bestClearMargin) {
                bestClearMargin = margin;
                bestClearX = cx;
                bestClearY = rowY;
                hasClearCandidate = true;
              }
            } else if (bossDist > bestBossDist) {
              bestBossDist = bossDist;
              bestAnyX = cx;
              bestAnyY = rowY;
            }
          }
        }
        if (hasClearCandidate) {
          placedX = bestClearX;
          placedY = bestClearY;
        } else {
          placedX = bestAnyX;
          placedY = bestAnyY;
        }
      }

      other.x = placedX;
      other.y = placedY;
      if (placedX !== origX || placedY !== origY) {
        invalidateRailCorridorDrCache();
      }
      if (
        isHeatRanged &&
        (placedY < stopY - 1e-6 ||
          Math.abs(placedX - origX) > 1e-3 ||
          Math.abs(placedY - origY) > 1e-3)
      ) {
        other.rangedCooldownTicks = clampRangedReentryCooldown(
          other.rangedCooldownTicks ?? other.rangedAttackIntervalTicks!,
          other.rangedAttackIntervalTicks!,
        );
      }
      const settledIdx = chargeClearSettledScratch.length;
      chargeClearSettledScratch.push(other);
      maxSettledRadius = insertKnockbackSpatialGrid(settledIdx, other, maxSettledRadius);
    }
  } finally {
    clearScratchArray(chargeClearOverlappedScratch);
    clearScratchArray(chargeClearSettledScratch);
    clearScratchArray(chargeClearRowsScratch);
    chargeClearBandCacheScratch.cMinY = -1;
    chargeClearBandCacheScratch.cMaxY = -1;
    chargeClearBandCacheScratch.count = 0;
  }
}

function triggerOverheatBlast(state: SimState, events: SimEvent[]): void {
  const cm = state.cardMods;
  const extraLockSec = sanitizeFinite(cm.overheatExtraLockSec, 0, 0, 1_000);
  state.turret.overheatExtraLockTicks = Math.round(extraLockSec * TICK_RATE);

  const baseBlastDamage = sanitizeFinite(cm.overheatBlastDamage, 0, 0, 1_000_000);
  if (baseBlastDamage <= 0) {
    return;
  }

  const worldRadius =
    sanitizeFinite(cm.overheatBlastRadius, 0, 0, 10_000) * ROAD_TO_WORLD_SCALE;
  const snareKnockbackMult =
    sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100) * getGlobalKnockbackMultExpansion(state);
  const worldKnockback =
    sanitizeFinite(cm.overheatBlastKnockback, 0, 0, 10_000) *
    ROAD_TO_WORLD_SCALE *
    snareKnockbackMult;
  const armorShred = clamp(
    sanitizeFinite(cm.overheatBlastArmorShred, 0, 0, 1) +
      sanitizeFinite(cm.activeTideArmorShredBonus, 0, 0, 1),
    0,
    1,
  );
  const activeDamageMult = 1 + sanitizeFinite(cm.activeTideDamageBonus, 0, 0, 100);
  // 7e5e8190 F7: #22 redline governor trips safety lock early at 90% heat, damping #04 overheat_blast to 0.72x
  // so tidereel #22+#04 cycle AoE DPS stays strictly <= 72 (58.3 vs 80.93) while keeping standalone #04 untouched.
  const governorOverheatBlastMult = state.expansionMods?.hasRedlineGovernor === true ? 0.72 : 1;
  const rawBlastDamage = baseBlastDamage * activeDamageMult * governorOverheatBlastMult;
  const blastOriginX = state.turret.x;
  const blastOriginY = state.world.defenseLineY;

  clearScratchArray(overheatBlastTargetsScratch);
  let kbCount = 0;
  let hitCount = 0;
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (
        a.hp > 0 &&
        !isAsherProtectedFromDamage(a, state.tick) &&
        a.y + a.radius > TOP_ENGAGE_Y &&
        blastOriginY - a.y <= worldRadius + a.radius
      ) {
        overheatBlastTargetsScratch.push(a);
      }
    }
    if (overheatBlastTargetsScratch.length > 1) {
      overheatBlastTargetsScratch.sort(compareAshersById);
    }

    const acquiredAuras =
      overheatBlastTargetsScratch.length > 0 ? collectActiveAuraEmitters(state) : false;
    try {
      for (let i = 0; i < overheatBlastTargetsScratch.length; i += 1) {
        const asher = overheatBlastTargetsScratch[i]!;
        if (
          asher.hp <= 0 ||
          isAsherProtectedFromDamage(asher, state.tick) ||
          asher.y + asher.radius <= TOP_ENGAGE_Y ||
          blastOriginY - asher.y > worldRadius + asher.radius + 1e-6
        ) {
          continue;
        }
        const dx = asher.x - blastOriginX;
        const dy = asher.y - blastOriginY;
        const blastAngle =
          dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;

        const app = damageAppScratch[0]!;
        app.rawDamage = rawBlastDamage;
        app.armorShred = armorShred;
        app.hitX = asher.x;
        app.hitY = asher.y;
        app.angle = blastAngle;
        app.isCrit = false;
        app.piercedCount = 0;
        app.cumulativePiercedCount = undefined;
        app.shrapnelDepth = undefined;
        app.fromOverheatBlast = true;
        app.isDot = undefined;
        app.isCounterSalvo = undefined;
        app.damageSource = undefined;
        app.isRicochetShot = undefined;
        app.isHighThrottleShot = undefined;
        app.armorShredMult = undefined;
        app.volleyId = undefined;
        app.critMultApplied = undefined;
        app.coldBoreShieldDamageMult = undefined;
        app.oddShieldDamageMult = undefined;
        app.coldBoreArmorShredBaked = undefined;
        applyDamageToAsher(state, asher, app, events);
        hitCount += 1;

        if (
          asher.hp > 0 &&
          worldKnockback > 0 &&
          !isAsherProtectedFromDamage(asher, state.tick) &&
          !isHeatRangedChargingBraced(asher, blastOriginY)
        ) {
          const kbResist = resolveEffectiveKnockbackResist(asher);
          const effectivePush = worldKnockback * (1 - kbResist);
          if (effectivePush > 0) {
            let entry = overheatBlastKbPool[kbCount];
            if (entry === undefined) {
              entry = { asher, originalY: asher.y, push: effectivePush };
              overheatBlastKbPool.push(entry);
            } else {
              entry.asher = asher;
              entry.originalY = asher.y;
              entry.push = effectivePush;
            }
            kbCount += 1;
          }
        }
      }
    } finally {
      releaseActiveAuraEmitters(acquiredAuras);
    }

    let aliveWrite = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.hp > 0) {
        ashers[aliveWrite] = a;
        aliveWrite += 1;
      } else {
        releaseAsherEmberCharges(state, a);
      }
    }
    ashers.length = aliveWrite;
    pruneDeadPainShackles(state);

    if (worldKnockback > 0 && kbCount > 0) {
      applySafeKnockbackBatch(state, overheatBlastKbPool, true, kbCount);
    }
  } finally {
    clearScratchArray(overheatBlastTargetsScratch);
    for (let i = 0; i < kbCount; i += 1) {
      overheatBlastKbPool[i]!.asher = null as unknown as Asher;
    }
  }

  events.push({
    type: 'overheat_blast',
    tick: state.tick,
    x: blastOriginX,
    y: blastOriginY,
    radius: worldRadius,
    hitCount,
  });
}

function syncTurretThrottleDerived(turret: TurretState, state?: SimState): void {
  const tier = clampThrottleTier(turret.throttleTier);
  const tierSpec = getThrottleTierSpec(tier);
  const rawMaxHeat = turret.spec.maxHeat;
  let maxHeat: number;
  if (typeof rawMaxHeat === 'number' && rawMaxHeat > 0 && rawMaxHeat <= 1_000_000) {
    maxHeat = rawMaxHeat;
  } else {
    const safeMaxHeat =
      typeof rawMaxHeat === 'number' && rawMaxHeat - rawMaxHeat === 0
        ? rawMaxHeat
        : DEFAULT_TURRET_SPEC.maxHeat;
    maxHeat = safeMaxHeat <= 0 ? 0 : safeMaxHeat > 1_000_000 ? 1_000_000 : safeMaxHeat;
  }
  const rawMinRatio = turret.redlineMinRatio;
  let minRatio: number;
  if (typeof rawMinRatio === 'number' && rawMinRatio > 0 && rawMinRatio <= 1) {
    minRatio = rawMinRatio;
  } else {
    const safeMinRatio =
      typeof rawMinRatio === 'number' && rawMinRatio - rawMinRatio === 0
        ? rawMinRatio
        : REDLINE_MIN_RATIO;
    minRatio = safeMinRatio <= 0 ? 0 : safeMinRatio > 1 ? 1 : safeMinRatio;
    if (rawMinRatio !== minRatio || (minRatio === 0 && 1 / rawMinRatio < 0)) {
      turret.redlineMinRatio = minRatio;
    }
  }
  const rawMaxRatio = turret.redlineMaxRatio;
  let maxRatio: number;
  if (typeof rawMaxRatio === 'number' && rawMaxRatio > 0 && rawMaxRatio >= minRatio && rawMaxRatio <= 1) {
    maxRatio = rawMaxRatio;
  } else {
    const safeMaxRatio =
      typeof rawMaxRatio === 'number' && rawMaxRatio - rawMaxRatio === 0
        ? rawMaxRatio
        : REDLINE_MAX_RATIO;
    const boundedMaxRatio = safeMaxRatio <= 0 ? 0 : safeMaxRatio > 1 ? 1 : safeMaxRatio;
    maxRatio = boundedMaxRatio < minRatio ? minRatio : boundedMaxRatio;
    if (rawMaxRatio !== maxRatio || (maxRatio === 0 && 1 / rawMaxRatio < 0)) {
      turret.redlineMaxRatio = maxRatio;
    }
  }
  const rawBonus = turret.redlineDamageBonus;
  if (!(typeof rawBonus === 'number' && rawBonus > 0 && rawBonus <= 10)) {
    const safeBonus =
      typeof rawBonus === 'number' && rawBonus - rawBonus === 0
        ? rawBonus
        : REDLINE_DAMAGE_BONUS;
    const bonus = safeBonus <= 0 ? 0 : safeBonus > 10 ? 10 : safeBonus;
    if (rawBonus !== bonus || (bonus === 0 && 1 / rawBonus < 0)) {
      turret.redlineDamageBonus = bonus;
    }
  }
  const suppressRedline =
    state?.expansionMods?.hasFurnaceOverpressure === true &&
    (tier === 3 ||
      (state.expansionMods.furnaceOverpressureArmed === true &&
        (state.expansionMods.furnaceStacks ?? 0) > 0));
  if (turret.throttleTier !== tier) {
    turret.throttleTier = tier;
  }
  if (turret.throttleLabel !== tierSpec.label) {
    turret.throttleLabel = tierSpec.label;
  }
  const heat = turret.heat;
  let nextInRedline = false;
  if (
    !suppressRedline &&
    !turret.overheated &&
    maxHeat > 0 &&
    typeof heat === 'number' &&
    heat - heat === 0
  ) {
    const ratio = heat / maxHeat;
    nextInRedline = ratio >= minRatio - 1e-9 && ratio <= maxRatio + 1e-9;
  }
  if (turret.inRedlineZone !== nextInRedline) {
    turret.inRedlineZone = nextInRedline;
  }
}

function updateTurretThrottle(state: SimState, input: SimInput, events: SimEvent[]): void {
  const turret = state.turret;
  const prevTier = clampThrottleTier(turret.throttleTier);
  let nextTier = prevTier;

  if (input.throttleTier !== undefined && input.throttleTier !== null) {
    nextTier = clampThrottleTier(input.throttleTier);
  } else if (
    input.throttleDelta !== undefined &&
    Number.isFinite(input.throttleDelta) &&
    input.throttleDelta !== 0
  ) {
    const delta = Math.trunc(input.throttleDelta);
    if (delta !== 0) {
      nextTier = clampThrottleTier(prevTier + delta);
    }
  }

  turret.throttleTier = nextTier;
  if (nextTier !== prevTier) {
    events.push({
      type: 'throttle_change',
      tick: state.tick,
      tier: nextTier,
      prevTier,
    });
    const quenchRecoveryBeforeShift = (state.expansionMods?.quenchRecoveryTicks ?? 0) > 0;
    const acquiredThrottleAuras = state.ashers.length > 0 ? collectActiveAuraEmitters(state) : false;
    let gearshiftSurgeTriggered = false;
    try {
      gearshiftSurgeTriggered = onThrottleChangeExpansion(
        state,
        prevTier,
        nextTier,
        events,
        DEFAULT_EXPANSION_CALLBACKS,
      );
    } finally {
      releaseActiveAuraEmitters(acquiredThrottleAuras);
    }

    if (!turret.overheated && turret.fireCooldown > 0) {
      const cdBeforeRescale = turret.fireCooldown;
      const prevSpec = getThrottleTierSpec(prevTier);
      const nextSpec = getThrottleTierSpec(nextTier);
      const prevTierFireRateMult = computeExpansionThrottleFireRateMult(
        state,
        prevTier,
        prevSpec.fireRateMult,
        quenchRecoveryBeforeShift,
      );
      const nextTierFireRateMult = computeExpansionThrottleFireRateMult(
        state,
        nextTier,
        nextSpec.fireRateMult,
      );
      if (prevTierFireRateMult > 0 && nextTierFireRateMult > 0) {
        turret.fireCooldown = cdBeforeRescale * (prevTierFireRateMult / nextTierFireRateMult);
      }

      const paidTier = clampThrottleTier(turret.fireCooldownTier ?? prevTier);
      if (nextTier > paidTier) {
        // Scale mid-cooldown upshift heat delta by combined #21 x #22 heat multiplier
        // (clamped >= EXPANSION_HEAT_MULT_FLOOR) so upshifts respect both #21 surge and #22 redline.
        const upgradeHeatMult = computeExpansionUpshiftHeatMult(state, gearshiftSurgeTriggered);
        const paidSpec = getThrottleTierSpec(paidTier);
        const heatDeltaMult = nextSpec.heatPerShotMult - paidSpec.heatPerShotMult;
        const spec = turret.spec;
        const cm = state.cardMods;
        const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
        if (heatDeltaMult > 0 && maxHeat > 0) {
          const baseHeatPerShot = sanitizeFinite(
            spec.heatPerShot,
            DEFAULT_TURRET_SPEC.heatPerShot,
            0,
            1_000_000,
          );
          const baseFireRate = sanitizeFinite(
            spec.fireRate,
            DEFAULT_TURRET_SPEC.fireRate,
            0.01,
            1_000,
          );
          const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
          const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
          const missingTenPct =
            safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
          const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
          const prevFireRateMult =
            prevTierFireRateMult *
            tuningFireRateMult *
            computeCombinedCardFireRateMultExpansion(state, missingTenPct);
          const prevEffectiveFireRate = sanitizeFinite(
            baseFireRate * prevFireRateMult,
            baseFireRate,
            0.01,
            1_000,
          );
          const effectiveMissingTenPct = computeEffectiveMissingTenPctForAdrenaline(
            state,
            missingTenPct,
          );
          const missingHpHeatMult =
            1 + effectiveMissingTenPct * sanitizeFinite(cm.missingHpHeatPer10Pct, 0, 0, 100);
          const upshiftLaw = resolveActiveTidebringerRuleOverride(state);
          const upshiftLawHeatMult =
            upshiftLaw?.kind === 'redline_brinkmanship'
              ? clamp(sanitizeFinite(upshiftLaw.heatPerShotMultiplier, 1, 1, 2.5), 1, 2.5)
              : 1;
          const remFrac = clamp(cdBeforeRescale * prevEffectiveFireRate, 0, 1);
          const heatUpgradeDelta = sanitizeFinite(
            heatDeltaMult *
              baseHeatPerShot *
              missingHpHeatMult *
              upshiftLawHeatMult *
              remFrac *
              upgradeHeatMult,
            0,
            0,
            1_000_000,
          );
          if (heatUpgradeDelta > 0) {
            const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
            turret.heat = Math.min(maxHeat, curHeat + heatUpgradeDelta);
            if (shouldTriggerOverheatExpansion(state, maxHeat)) {
              enterTurretOverheat(state, events);
            }
          }
        }
        turret.fireCooldownTier = nextTier;
      }
    } else {
      turret.fireCooldownTier = nextTier;
    }
  }
  syncTurretThrottleDerived(turret, state);
}

function fireTurretVolley(
  state: SimState,
  input: SimInput,
  events: SimEvent[],
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
): void {
  const turret = state.turret;
  const spec = turret.spec;
  const cm = state.cardMods;
  const tierSpec = getThrottleTierSpec(turret.throttleTier);
  const dirX = Math.cos(turret.aimAngle);
  const dirY = Math.sin(turret.aimAngle);
  const muzzleX = turret.x + dirX * TURRET_MUZZLE_LENGTH;
  const muzzleY = turret.y + dirY * TURRET_MUZZLE_LENGTH;

  const activeDamageMult = 1 + sanitizeFinite(cm.activeTideDamageBonus, 0, 0, 100);
  const tuningDamageMult = 1 + sanitizeFinite(cm.tuningDamageBonus, 0, 0, 100);
  const ricochetBounces = Math.max(
    0,
    Math.trunc(sanitizeFinite(cm.ricochetBounces, 0, 0, 100)),
  );
  const ricochetDirectMult = sanitizeFinite(cm.ricochetDirectDamageMult, 1, 0, 100);

  const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
  const baseHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  const heatRatioBeforeShot = maxHeat > 0 ? clamp(baseHeat / maxHeat, 0, 1) : 0;
  const shotHeatPct = heatRatioBeforeShot * 100;
  const redlineMinRatio = clamp(
    sanitizeFinite(turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
    0,
    1,
  );
  const redlineMaxRatio = clamp(
    sanitizeFinite(turret.redlineMaxRatio, REDLINE_MAX_RATIO, 0, 1),
    redlineMinRatio,
    1,
  );
  const redlineBonus = sanitizeFinite(turret.redlineDamageBonus, REDLINE_DAMAGE_BONUS, 0, 10);
  const inRedline = isInRedlineZone(
    baseHeat,
    maxHeat,
    turret.overheated,
    redlineMinRatio,
    redlineMaxRatio,
  );
  const count = Math.max(1, Math.trunc(sanitizeFinite(spec.projectileCount, 1, 1, 64)));
  const specDamage = sanitizeFinite(spec.damage, DEFAULT_TURRET_SPEC.damage, 0, 1_000_000_000);
  const specSpeed = sanitizeFinite(spec.projectileSpeed, DEFAULT_TURRET_SPEC.projectileSpeed, 1, 100_000);
  const specPierce = Math.max(0, Math.trunc(sanitizeFinite(spec.pierce, 0, 0, 100)));
  const specRadius = sanitizeFinite(spec.projectileRadius, DEFAULT_TURRET_SPEC.projectileRadius, 0.5, 500);
  const baseSnareKnockbackMult = sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100);
  const globalKbMult = getGlobalKnockbackMultExpansion(state);
  const snareKnockbackMult = baseSnareKnockbackMult * globalKbMult;
  computeExpansionShotMods(
    state,
    heatRatioBeforeShot,
    redlineMinRatio,
    count,
    snareKnockbackMult,
    expansionShotModsScratch,
    events,
  );
  const effectiveInRedline = inRedline && !expansionShotModsScratch.suppressRedlineDamageBonus;
  const redlineDamageMult = effectiveInRedline ? 1 + redlineBonus : 1;
  const coldThreshold = sanitizeFinite(cm.coldBoreColdThreshold, 0, 0, 100);
  const hotThreshold = sanitizeFinite(cm.coldBoreHotThreshold, 100, 0, 100);
  const inColdBoreWindow = coldThreshold > 0 && shotHeatPct <= coldThreshold + 1e-6;
  const activeLaw = resolveActiveTidebringerRuleOverride(state);
  const lawHotQualifies =
    state.expansionMods?.hasCryoInversion === true
      ? heatRatioBeforeShot <= redlineMaxRatio + 1e-9
      : inColdBoreWindow ||
        heatRatioBeforeShot >=
          clamp(
            sanitizeFinite(
              activeLaw?.kind === 'redline_brinkmanship' ? activeLaw.heatThresholdRatio : 0.5,
              0.5,
              0,
              1,
            ),
            0,
            1,
          ) -
            1e-9;
  const lawHotDamageMult =
    activeLaw?.kind === 'redline_brinkmanship' &&
    !turret.overheated &&
    maxHeat > 0 &&
    lawHotQualifies
      ? 1 + clamp(sanitizeFinite(activeLaw.hotDamageBonusRatio, 0, 0, 1.5), 0, 1.5)
      : 1;
  const effectiveInLaw3Hot = lawHotDamageMult > 1;
  const lawHeatPerShotMult =
    activeLaw?.kind === 'redline_brinkmanship'
      ? clamp(sanitizeFinite(activeLaw.heatPerShotMultiplier, 1, 1, 2.5), 1, 2.5)
      : 1;

  let coldBoreDamageMult = 1;
  let coldBoreArmorShredBonus = 0;
  let coldBoreShieldDamageMult = 1;
  let coldBorePierceBonus = 0;
  if (inColdBoreWindow) {
    coldBoreDamageMult = sanitizeFinite(cm.coldBoreColdDamageMult, 1, 0, 100);
    coldBoreArmorShredBonus = clamp(
      sanitizeFinite(cm.coldBoreColdArmorShredBonus, 0, 0, 1),
      0,
      1,
    );
    if (cm.coldBoreColdShieldDamageMult !== undefined) {
      coldBoreShieldDamageMult = sanitizeFinite(cm.coldBoreColdShieldDamageMult, 1, 1, 1.6);
    }
    if (
      cm.coldBorePierceBonus !== undefined &&
      Number.isFinite(cm.coldBorePierceBonus) &&
      cm.coldBorePierceBonus > 0
    ) {
      coldBorePierceBonus = clamp(Math.floor(cm.coldBorePierceBonus), 0, 1);
    }
  } else if (hotThreshold < 100 && shotHeatPct > hotThreshold + 1e-6) {
    coldBoreDamageMult = sanitizeFinite(cm.coldBoreHotDamageMult, 1, 0, 100);
  }

  const rawColdBoreShieldDamageMult = coldBoreShieldDamageMult;

  let fieldRepairPostHoldDamageMult = 1;
  let fieldRepairPostHoldArmorShred = 0;
  if (cm.fieldRepairRepairedDuringCurrentHold === true) {
    clearFieldRepairHoldEmpowerArmed(cm);
    const rawEmpowerSec =
      cm.fieldRepairPostHoldEmpowerSec !== undefined &&
      Number.isFinite(cm.fieldRepairPostHoldEmpowerSec)
        ? clamp(cm.fieldRepairPostHoldEmpowerSec, 0, 2.0)
        : 0;
    const rawEmpowerDmgMult =
      cm.fieldRepairPostHoldDamageMult !== undefined &&
      Number.isFinite(cm.fieldRepairPostHoldDamageMult)
        ? clamp(cm.fieldRepairPostHoldDamageMult, 1, 1.35)
        : 1;
    const rawEmpowerShred =
      cm.fieldRepairPostHoldArmorShredBonus !== undefined &&
      Number.isFinite(cm.fieldRepairPostHoldArmorShredBonus)
        ? clamp(cm.fieldRepairPostHoldArmorShredBonus, 0, 0.25)
        : 0;
    if (rawEmpowerSec > 0 && (rawEmpowerDmgMult > 1 || rawEmpowerShred > 0)) {
      const grantTicks = clamp(Math.round(rawEmpowerSec * TICK_RATE), 1, 120);
      const curEmpowerTicks =
        cm.fieldRepairPostHoldEmpowerTicksLeft !== undefined &&
        Number.isFinite(cm.fieldRepairPostHoldEmpowerTicksLeft)
          ? Math.max(0, Math.trunc(cm.fieldRepairPostHoldEmpowerTicksLeft))
          : 0;
      cm.fieldRepairPostHoldEmpowerTicksLeft = Math.min(
        120,
        Math.max(curEmpowerTicks, grantTicks),
      );
      cm.fieldRepairPostHoldVolleysLeft = resolveFieldRepairPostHoldMaxVolleys(cm);
    }
  }
  if (cm.fieldRepairPostHoldEmpowerTicksLeft !== undefined) {
    const rawEmpowerTicks = cm.fieldRepairPostHoldEmpowerTicksLeft;
    if (!Number.isFinite(rawEmpowerTicks) || rawEmpowerTicks <= 0) {
      cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
      if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
        cm.fieldRepairPostHoldVolleysLeft = undefined;
      }
    } else {
      const clampedEmpowerTicks = Math.min(120, Math.trunc(rawEmpowerTicks));
      if (clampedEmpowerTicks <= 0) {
        cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
        if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
          cm.fieldRepairPostHoldVolleysLeft = undefined;
        }
      } else {
        if (clampedEmpowerTicks !== rawEmpowerTicks) {
          cm.fieldRepairPostHoldEmpowerTicksLeft = clampedEmpowerTicks;
        }
        const maxVolleys = resolveFieldRepairPostHoldMaxVolleys(cm);
        const rawVolleysLeft = cm.fieldRepairPostHoldVolleysLeft;
        const volleysLeft =
          rawVolleysLeft === undefined
            ? maxVolleys
            : !Number.isFinite(rawVolleysLeft)
              ? 0
              : clamp(Math.trunc(rawVolleysLeft), 0, maxVolleys);
        if (volleysLeft <= 0) {
          cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
          cm.fieldRepairPostHoldVolleysLeft = undefined;
        } else {
          const safeEmpowerDmgMult =
            cm.fieldRepairPostHoldDamageMult !== undefined &&
            Number.isFinite(cm.fieldRepairPostHoldDamageMult)
              ? clamp(cm.fieldRepairPostHoldDamageMult, 1, 1.35)
              : 1;
          const safeEmpowerShred =
            cm.fieldRepairPostHoldArmorShredBonus !== undefined &&
            Number.isFinite(cm.fieldRepairPostHoldArmorShredBonus)
              ? clamp(cm.fieldRepairPostHoldArmorShredBonus, 0, 0.25)
              : 0;
          if (safeEmpowerDmgMult > 1) {
            fieldRepairPostHoldDamageMult = safeEmpowerDmgMult;
          }
          if (safeEmpowerShred > 0) {
            fieldRepairPostHoldArmorShred = safeEmpowerShred;
          }
          const nextVolleysLeft = volleysLeft - 1;
          if (nextVolleysLeft <= 0) {
            cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
            cm.fieldRepairPostHoldVolleysLeft = undefined;
          } else {
            cm.fieldRepairPostHoldVolleysLeft = nextVolleysLeft;
          }
        }
      }
    }
  } else if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
    cm.fieldRepairPostHoldVolleysLeft = undefined;
  }

  // [R83-3, R88-1, R90-1 & R91-2] Joint #07 cold_bore_burst x (#14 hold_fire_field_repair | #49 aegis_shield_discharge | #21 throttle_gearshift_surge | #08 charge_release_cadence) empower cap
  const coldBoreActiveOnShot =
    inColdBoreWindow &&
    (coldBoreDamageMult > 1 || coldBoreShieldDamageMult > 1 || coldBoreArmorShredBonus > 0);
  const postHoldActiveOnShot =
    fieldRepairPostHoldDamageMult > 1 || fieldRepairPostHoldArmorShred > 0;
  const rawShieldEmpowerDmgMult =
    expansionShotModsScratch.isShieldEmpowered === true
      ? sanitizeFinite(expansionShotModsScratch.shieldEmpowerDamageMult ?? 1, 1, 0.1, 10)
      : 1;
  const rawShieldEmpowerShred =
    expansionShotModsScratch.isShieldEmpowered === true
      ? clamp(
          sanitizeFinite(expansionShotModsScratch.shieldEmpowerArmorShredBonus ?? 0, 0, 0, 1),
          0,
          1,
        )
      : 0;
  const shieldEmpowerActiveOnShot =
    expansionShotModsScratch.isShieldEmpowered === true &&
    (rawShieldEmpowerDmgMult > 1 || rawShieldEmpowerShred > 0);
  const rawGearshiftSurgeDmgMult = sanitizeFinite(
    expansionShotModsScratch.gearshiftSurgeDamageMult ?? 1,
    1,
    0.1,
    10,
  );
  const gearshiftSurgeActiveOnShot = rawGearshiftSurgeDmgMult > 1 + 1e-6;
  const rawChargeReleaseDamageMult = getChargeReleaseDamageMult(state);
  const chargeReleaseDamageMult =
    Number.isFinite(rawChargeReleaseDamageMult) && rawChargeReleaseDamageMult > 1
      ? sanitizeFinite(rawChargeReleaseDamageMult, 1, 1, 100)
      : 1;
  const chargeEmpowerActiveOnShot = chargeReleaseDamageMult > 1;
  const empowerActiveOnShot =
    postHoldActiveOnShot ||
    shieldEmpowerActiveOnShot ||
    gearshiftSurgeActiveOnShot ||
    chargeEmpowerActiveOnShot;

  let combinedColdPostHoldDamageMult = coldBoreDamageMult * fieldRepairPostHoldDamageMult;
  let combinedColdPostHoldArmorShred = coldBoreArmorShredBonus + fieldRepairPostHoldArmorShred;
  if (coldBoreActiveOnShot && postHoldActiveOnShot) {
    if (
      coldBoreDamageMult > 1 &&
      fieldRepairPostHoldDamageMult > 1 &&
      combinedColdPostHoldDamageMult > MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT
    ) {
      combinedColdPostHoldDamageMult = Math.max(
        MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
        coldBoreDamageMult,
        fieldRepairPostHoldDamageMult,
      );
    }
    if (
      coldBoreArmorShredBonus > 0 &&
      fieldRepairPostHoldArmorShred > 0 &&
      combinedColdPostHoldArmorShred > MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS
    ) {
      combinedColdPostHoldArmorShred = Math.max(
        MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
        coldBoreArmorShredBonus,
        fieldRepairPostHoldArmorShred,
      );
    }
  }

  let combinedColdEmpowerDirectDamageMult = combinedColdPostHoldDamageMult;
  let effectiveTotalColdEmpowerDirectMult = combinedColdPostHoldDamageMult;
  let effectiveExpansionDirectMult = expansionShotModsScratch.directDamageMult;
  let bakedColdEmpowerArmorShred = coldBoreActiveOnShot
    ? combinedColdPostHoldArmorShred
    : 0;
  let projArmorShredBonus: number;
  if (
    coldBoreActiveOnShot &&
    (shieldEmpowerActiveOnShot || gearshiftSurgeActiveOnShot || chargeEmpowerActiveOnShot)
  ) {
    const extractedShieldDmgMult =
      shieldEmpowerActiveOnShot && rawShieldEmpowerDmgMult > 0 ? rawShieldEmpowerDmgMult : 1;
    const extractedGearshiftDmgMult =
      gearshiftSurgeActiveOnShot && rawGearshiftSurgeDmgMult > 0 ? rawGearshiftSurgeDmgMult : 1;
    effectiveExpansionDirectMult =
      expansionShotModsScratch.directDamageMult /
      (extractedShieldDmgMult * extractedGearshiftDmgMult);
    const uncappedJointDirectMult =
      coldBoreDamageMult *
      fieldRepairPostHoldDamageMult *
      extractedShieldDmgMult *
      extractedGearshiftDmgMult *
      chargeReleaseDamageMult;
    effectiveTotalColdEmpowerDirectMult = uncappedJointDirectMult;
    if (
      coldBoreDamageMult > 1 &&
      (fieldRepairPostHoldDamageMult > 1 ||
        extractedShieldDmgMult > 1 ||
        extractedGearshiftDmgMult > 1 ||
        chargeReleaseDamageMult > 1) &&
      uncappedJointDirectMult > MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT
    ) {
      effectiveTotalColdEmpowerDirectMult = Math.max(
        MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
        coldBoreDamageMult,
        fieldRepairPostHoldDamageMult,
        extractedShieldDmgMult,
        extractedGearshiftDmgMult,
        chargeReleaseDamageMult,
      );
    }
    // #08 chargeReleaseDamageMult is already baked into turret.spec.damage, so divide it out
    // from the shot-level multiplier while keeping effectiveTotalColdEmpowerDirectMult for shield/pierce caps.
    combinedColdEmpowerDirectDamageMult =
      effectiveTotalColdEmpowerDirectMult / chargeReleaseDamageMult;
    if (shieldEmpowerActiveOnShot) {
      const otherExpansionExtraShred = Math.max(
        0,
        expansionShotModsScratch.extraArmorShred - rawShieldEmpowerShred,
      );
      let combinedColdEmpowerArmorShred =
        coldBoreArmorShredBonus + fieldRepairPostHoldArmorShred + rawShieldEmpowerShred;
      if (
        coldBoreArmorShredBonus > 0 &&
        (fieldRepairPostHoldArmorShred > 0 || rawShieldEmpowerShred > 0) &&
        combinedColdEmpowerArmorShred > MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS
      ) {
        combinedColdEmpowerArmorShred = Math.max(
          MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
          coldBoreArmorShredBonus,
          fieldRepairPostHoldArmorShred,
          rawShieldEmpowerShred,
        );
      }
      bakedColdEmpowerArmorShred = combinedColdEmpowerArmorShred;
      projArmorShredBonus = clamp(combinedColdEmpowerArmorShred + otherExpansionExtraShred, 0, 1);
    } else {
      projArmorShredBonus = clamp(
        combinedColdPostHoldArmorShred +
          (expansionShotModsScratch.extraArmorShred > 0
            ? expansionShotModsScratch.extraArmorShred
            : 0),
        0,
        1,
      );
    }
  } else {
    projArmorShredBonus = clamp(
      combinedColdPostHoldArmorShred +
        (expansionShotModsScratch.extraArmorShred > 0
          ? expansionShotModsScratch.extraArmorShred
          : 0),
      0,
      1,
    );
  }

  if (coldBoreActiveOnShot && empowerActiveOnShot && coldBoreShieldDamageMult > 1) {
    const soloColdTotalShieldMult = coldBoreDamageMult * coldBoreShieldDamageMult;
    const jointTotalShieldCap = Math.max(
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
      soloColdTotalShieldMult,
    );
    if (
      effectiveTotalColdEmpowerDirectMult > 0 &&
      effectiveTotalColdEmpowerDirectMult * coldBoreShieldDamageMult > jointTotalShieldCap
    ) {
      coldBoreShieldDamageMult = clamp(
        jointTotalShieldCap / effectiveTotalColdEmpowerDirectMult,
        1,
        1.6,
      );
    }
  }

  const hasColdBoreHitCapCard =
    state.expansionMods?.hasChokeBoreSabot === true ||
    state.expansionMods?.hasSkewerRupture === true ||
    state.expansionMods?.hasVacuumSlipstream === true ||
    sanitizeFinite(cm.longRangeFarDamageMult, 1, 0, 100) > 1;
  const stampColdBoreJointDirectMult =
    coldBoreActiveOnShot && hasColdBoreHitCapCard
      ? effectiveTotalColdEmpowerDirectMult
      : 0;
  const stampColdBoreArmorShredBaked =
    bakedColdEmpowerArmorShred > 0 &&
    cm.offspringMaxStacksCritArmorShredBonus !== undefined &&
    Number.isFinite(cm.offspringMaxStacksCritArmorShredBonus) &&
    cm.offspringMaxStacksCritArmorShredBonus > 0
      ? bakedColdEmpowerArmorShred
      : 0;
  const sanitizedFarPierceBonus = sanitizeFarPierceBonus(cm.longRangeFarPierceBonus);

  const baseSpreadRad = sanitizeFinite(
    spec.spreadRad,
    DEFAULT_TURRET_SPEC.spreadRad,
    0,
    Math.PI / 2,
  );
  const heatSpreadRad = sanitizeFinite(spec.heatSpreadRad ?? 0, 0, 0, Math.PI / 2);
  const effectiveSpreadRad = Math.min(
    Math.PI / 2,
    baseSpreadRad + heatSpreadRad * heatRatioBeforeShot + expansionShotModsScratch.extraSpreadRad,
  );

  const splitMods = computeSplitProjectileMods(state, cardPoolOverride);
  let polarityDamageMult = 1;
  let polarityKnockbackMult = 1;
  let projArmorShredMult = 1;
  let oddShieldDamageMult = 1;
  if (cm.hasAlternatingPolarity) {
    const isOddShot = turret.shotsFired % 2 === 0;
    if (isOddShot) {
      polarityDamageMult = sanitizeFinite(cm.oddDamageMult, 1, 0, 100);
      polarityKnockbackMult = sanitizeFinite(cm.oddKnockbackMult, 1, 0, 100);
      projArmorShredBonus = clamp(
        projArmorShredBonus + sanitizeFinite(cm.oddArmorShredBonus, 0, 0, 1),
        0,
        1,
      );
      if (cm.oddShieldDamageMult !== undefined) {
        oddShieldDamageMult = sanitizeFinite(cm.oddShieldDamageMult, 1, 1, 1.6);
      }
    } else {
      polarityDamageMult = sanitizeFinite(cm.evenDamageMult, 1, 0, 100);
      polarityKnockbackMult = sanitizeFinite(cm.evenKnockbackMult, 1, 0, 100);
      projArmorShredMult = clamp(sanitizeFinite(cm.evenArmorShredMult, 1, 0, 1), 0, 1);
    }
  }
  // [R85-5, R88-1 & R90-1] Triple #07 cold_bore_burst x (#14 postHoldEmpower | #49 aegis_shield_discharge | #21 throttle_gearshift_surge) x #09 oddShieldDamageMult cap:
  // bound effective total shield multiplier to <= Math.max(2.25, soloColdTotalShieldMult)
  // without affecting solo #07, solo #09, solo #14, solo #21, solo #49, or pair #07+#09.
  if (
    coldBoreActiveOnShot &&
    empowerActiveOnShot &&
    rawColdBoreShieldDamageMult > 1 &&
    oddShieldDamageMult > 1
  ) {
    const soloColdTotalShieldMult = coldBoreDamageMult * rawColdBoreShieldDamageMult;
    const tripleTotalShieldCap = Math.max(
      MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
      soloColdTotalShieldMult,
    );
    const effTripleDmgMult = effectiveTotalColdEmpowerDirectMult * polarityDamageMult;
    const currentCardShieldMult = Math.min(
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
      coldBoreShieldDamageMult * oddShieldDamageMult,
    );
    if (
      effTripleDmgMult > 0 &&
      effTripleDmgMult * currentCardShieldMult > tripleTotalShieldCap
    ) {
      const targetCardShieldMult = tripleTotalShieldCap / effTripleDmgMult;
      if (targetCardShieldMult >= oddShieldDamageMult) {
        coldBoreShieldDamageMult = clamp(targetCardShieldMult / oddShieldDamageMult, 1, 1.6);
      } else {
        coldBoreShieldDamageMult = 1;
        oddShieldDamageMult = clamp(targetCardShieldMult, 1, 1.6);
      }
    }
  }
  const polarityAllowExtraKb = polarityKnockbackMult > 0 ? 1 : 0;
  // Note: expansionShotModsScratch.extraKnockbackPerProj already includes globalKbMult (per Batch 2B #30/#49 contract),
  // so apply globalKbMult only to base spec knockback and apply baseSnareKnockbackMult once to the combined sum.
  const effectiveKnockback =
    (sanitizeFinite(spec.knockback ?? 0, 0, 0, 10_000) *
      splitMods.damageMult *
      polarityKnockbackMult *
      globalKbMult +
      expansionShotModsScratch.extraKnockbackPerProj * polarityAllowExtraKb) *
    baseSnareKnockbackMult;
  const specRange = sanitizeFinite(spec.range ?? 0, 0, 0, 100_000);
  const specOptimalRange = sanitizeFinite(spec.optimalRangeMax ?? 0, 0, 0, 100_000);
  const specFarMult = sanitizeFinite(spec.farRangeDamageMult ?? 1, 1, 0, 10);
  const pierceDamageRamp = sanitizeFinite(spec.pierceDamageRamp ?? 0, 0, 0, 100);
  const pierceArmorShredRamp = clamp(
    sanitizeFinite(spec.pierceArmorShredRamp ?? 0, 0, 0, 1),
    0,
    1,
  );
  const delivery = spec.delivery;
  const effectiveBlastRadius =
    sanitizeFinite(spec.blastRadius ?? 0, 0, 0, 10_000) *
    splitMods.blastRadiusMult *
    (delivery === 'delayed_mortar' ? expansionShotModsScratch.mortarBlastMult : 1);

  fillEffectiveCritStats(state);
  const critZeroedByCard =
    state.expansionMods?.hasCapacitorStrike === true ||
    (state.expansionMods?.hasWeldDroneBay === true &&
      (state.expansionMods.weldCritChanceOverride ?? 0) <= 0);
  const rawCritChance = clamp(
    critStatsScratch.critChance + expansionShotModsScratch.bonusCritChance,
    0,
    1,
  );
  const effectiveCritChance = critZeroedByCard
    ? 0
    : state.expansionMods?.hasTerminalExecution === true
      ? rawCritChance * 0.5
      : rawCritChance;
  const effectiveCritMult = critStatsScratch.critMultiplier;
  // [R94-3] Clear primed charge immediately under #44/#59 no-crit gates; otherwise evaluate
  // on the center pellet AFTER rolling naturalIsCrit so natural crits preserve the prime and
  // consumption cooldown starts strictly when the prime is consumed.
  if (critZeroedByCard && cm.offspringKillCritPrimed === true) {
    cm.offspringKillCritPrimed = undefined;
  }

  const emberVolleyId =
    state.expansionMods?.hasEmberDetonator === true && count > 1
      ? Math.max(1, Math.trunc(turret.shotsFired) + 1)
      : 0;
  const shotVolleyId =
    state.expansionMods?.hasOverkillConcussion === true ||
    state.expansionMods?.hasPainShackle === true ||
    state.expansionMods?.hasResonanceCrater === true ||
    state.expansionMods?.hasCapacitorStrike === true ||
    state.expansionMods?.hasTwinBeamFilament === true
      ? Math.max(1, Math.trunc(turret.shotsFired) + 1)
      : 0;
  const isTwinBeamMultiPellet =
    state.expansionMods?.hasTwinBeamFilament === true && count > 1;
  const shotVolleyAimAngle =
    isTwinBeamMultiPellet && Number.isFinite(turret.aimAngle)
      ? Math.round(turret.aimAngle * 10_000) / 10_000
      : undefined;
  const stampedGearshiftCrit =
    (state.expansionMods?.hasCapacitorStrike === true || state.cardMods.longRangeFarCritBonus > 0) &&
    expansionShotModsScratch.bonusCritChance > 0
      ? expansionShotModsScratch.bonusCritChance
      : 0;

  const volleyStartProjIdx = state.projectiles.length;
  // [R168-4] Unified center-pellet index shared by #07 coldPierceBonus and #43 Pain Shackle isSplitSideBeam.
  const volleyCenterIdx = Math.floor((count - 1) / 2);
  for (let i = 0; i < count; i += 1) {
    const pelletColdBorePierceBonus = i === volleyCenterIdx ? coldBorePierceBonus : 0;
    let spreadOffset = 0;
    if (count === 1) {
      if (effectiveSpreadRad > 0) {
        spreadOffset = nextRange(state, -effectiveSpreadRad, effectiveSpreadRad);
      }
    } else {
      const fanOffset = -effectiveSpreadRad + (2 * effectiveSpreadRad * i) / (count - 1);
      const jitter =
        effectiveSpreadRad > 0
          ? nextRange(state, -effectiveSpreadRad * 0.12, effectiveSpreadRad * 0.12)
          : 0;
      spreadOffset = fanOffset + jitter;
    }

    const naturalIsCrit = nextFloat(state) < effectiveCritChance;
    let offspringPrimedCritMult = 0;
    if (
      i === volleyCenterIdx &&
      !naturalIsCrit &&
      !critZeroedByCard &&
      cm.offspringKillCritPrimed === true
    ) {
      cm.offspringKillCritPrimed = undefined;
      const primeCdSec =
        cm.offspringKillCritPrimeCooldownSec !== undefined &&
        Number.isFinite(cm.offspringKillCritPrimeCooldownSec)
          ? clamp(cm.offspringKillCritPrimeCooldownSec, 0, 60)
          : 0;
      if (primeCdSec > 0) {
        cm.offspringKillCritPrimeCooldownTicks = Math.max(
          1,
          Math.min(3600, Math.round(primeCdSec * TICK_RATE)),
        );
      }
      offspringPrimedCritMult = Math.max(1, effectiveCritMult);
    }
    const isCrit = naturalIsCrit;
    const stampedCritMult =
      isCrit &&
      (state.expansionMods?.hasKilnDraftBellows === true ||
        state.cardMods.offspringCritMultPerKill > 0)
        ? effectiveCritMult
        : 0;
    const rawBaseDamage =
      (isCrit ? specDamage * effectiveCritMult : specDamage) * tuningDamageMult;
    const baseDamage =
      rawBaseDamage *
      activeDamageMult *
      combinedColdEmpowerDirectDamageMult *
      redlineDamageMult *
      lawHotDamageMult *
      polarityDamageMult *
      effectiveExpansionDirectMult;
    const damage = ricochetBounces > 0 ? baseDamage * ricochetDirectMult : baseDamage;

    const projId = state.nextEntityId;
    state.nextEntityId += 1;

    if (delivery === 'delayed_mortar') {
      const maxMortarY = Math.max(
        TOP_ENGAGE_Y,
        state.world.defenseLineY - MORTAR_DEFENSE_LINE_MARGIN,
      );
      const fallbackDist = specRange > 0 ? Math.min(420, specRange * 0.55) : 420;
      const rawAimX = Number.isFinite(input.aimX)
        ? input.aimX
        : turret.x + dirX * fallbackDist;
      const rawAimY = Number.isFinite(input.aimY)
        ? input.aimY
        : turret.y + dirY * fallbackDist;
      const baseTarget = clampPointWithinRange(
        rawAimX,
        rawAimY,
        turret.x,
        turret.y,
        specRange,
        state.world.roadLeft,
        state.world.roadRight,
        TOP_ENGAGE_Y,
        maxMortarY,
      );
      let tx = baseTarget.x;
      let ty = baseTarget.y;
      if (spreadOffset !== 0) {
        const baseDx = baseTarget.x - turret.x;
        const baseDy = baseTarget.y - turret.y;
        const baseDist = Math.hypot(baseDx, baseDy);
        const targetDist = specRange > 0 ? clamp(baseDist, 10, specRange) : Math.max(10, baseDist);
        const centerAngle =
          baseDist > 1e-6 ? Math.atan2(baseDy, baseDx) : turret.aimAngle;
        const fanned = clampPointWithinRange(
          turret.x + Math.cos(centerAngle + spreadOffset) * targetDist,
          turret.y + Math.sin(centerAngle + spreadOffset) * targetDist,
          turret.x,
          turret.y,
          specRange,
          state.world.roadLeft,
          state.world.roadRight,
          TOP_ENGAGE_Y,
          maxMortarY,
        );
        tx = fanned.x;
        ty = fanned.y;
      }

      const fuseSec = sanitizeFinite(spec.fuseSec ?? 0.5, 0.5, 0.05, 30);
      const fuseTicks = Math.max(1, Math.round(fuseSec * TICK_RATE));
      const burnDurationSec = sanitizeFinite(spec.burnDurationSec ?? 0, 0, 0, 120);
      const burnDurationTicks =
        burnDurationSec > 0 ? Math.max(1, Math.round(burnDurationSec * TICK_RATE)) : 0;
      const baseBurnDps = sanitizeFinite(spec.burnDps ?? 0, 0, 0, 1_000_000);
      const effectiveBurnDps =
        baseBurnDps > 0
          ? baseBurnDps *
            splitMods.damageMult *
            tuningDamageMult *
            activeDamageMult *
            combinedColdPostHoldDamageMult *
            redlineDamageMult *
            lawHotDamageMult *
            expansionShotModsScratch.burnDpsMult
          : 0;
      const flightSec = fuseTicks * FIXED_DT;

      state.projectiles.push({
        id: projId,
        weaponId: spec.id,
        x: muzzleX,
        y: muzzleY,
        prevX: muzzleX,
        prevY: muzzleY,
        vx: (tx - muzzleX) / flightSec,
        vy: (ty - muzzleY) / flightSec,
        radius: specRadius,
        damage,
        baseDamage,
        isCrit,
        ...(stampedCritMult > 0 ? { critMultApplied: stampedCritMult } : {}),
        ...(offspringPrimedCritMult > 0 ? { offspringPrimedCritMult } : {}),
        inRedline: effectiveInRedline,
        inLaw3Hot: effectiveInLaw3Hot,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: ricochetBounces,
        bouncedCount: 0,
        armorShredBonus: projArmorShredBonus,
        ...(projArmorShredMult !== 1 ? { armorShredMult: projArmorShredMult } : {}),
        ...(coldBoreShieldDamageMult > 1 ? { coldBoreShieldDamageMult } : {}),
        ...(stampColdBoreJointDirectMult > 0
          ? { coldBoreJointDirectMult: stampColdBoreJointDirectMult }
          : {}),
        ...(stampColdBoreArmorShredBaked > 0
          ? { coldBoreArmorShredBaked: stampColdBoreArmorShredBaked }
          : {}),
        ...(oddShieldDamageMult > 1 ? { oddShieldDamageMult } : {}),
        ...(expansionShotModsScratch.isShieldEmpowered ? { isShieldEmpowered: true } : {}),
        ...(expansionShotModsScratch.isAegisForgeShot ? { isAegisForgeShot: true } : {}),
        ...(state.expansionMods?.hasCasingBypass === true && turret.throttleTier >= 2
          ? { isHighThrottleShot: true }
          : {}),
        ...(emberVolleyId > 0 ? { emberVolleyId } : {}),
        ...(shotVolleyId > 0 ? { volleyId: shotVolleyId } : {}),
        ...(shotVolleyAimAngle !== undefined ? { volleyAimAngle: shotVolleyAimAngle } : {}),
        ...(state.expansionMods?.hasPainShackle === true &&
        count > 1 &&
        i !== volleyCenterIdx
          ? { isSplitSideBeam: true }
          : {}),
        ...(stampedGearshiftCrit > 0 ? { gearshiftBonusCrit: stampedGearshiftCrit } : {}),
        ...(expansionShotModsScratch.furnaceBlastStacks > 0
          ? { furnaceBlastStacks: expansionShotModsScratch.furnaceBlastStacks, furnaceBlastShotSeq: expansionShotModsScratch.furnaceBlastShotSeq }
          : {}),
        hitIds: [],
        lifeTicks: 0,
        delivery: 'delayed_mortar',
        originX: muzzleX,
        originY: muzzleY,
        targetX: tx,
        targetY: ty,
        fuseTicks,
        fuseRemainingTicks: fuseTicks,
        mortarProgress: 0,
        blastRadius: effectiveBlastRadius,
        knockback: effectiveKnockback,
        burnDps: effectiveBurnDps,
        burnDurationTicks,
      });
      continue;
    }

    if (delivery === 'returning_blade') {
      const maxBladeY = Math.max(
        TOP_ENGAGE_Y,
        state.world.defenseLineY - BLADE_DEFENSE_LINE_MARGIN,
      );
      const fallbackDist = specRange > 0 ? Math.min(500, specRange * 0.65) : 500;
      const rawAimX = Number.isFinite(input.aimX)
        ? input.aimX
        : turret.x + dirX * fallbackDist;
      const rawAimY = Number.isFinite(input.aimY)
        ? input.aimY
        : turret.y + dirY * fallbackDist;
      const baseApex = clampPointWithinRange(
        rawAimX,
        rawAimY,
        turret.x,
        turret.y,
        specRange,
        state.world.roadLeft,
        state.world.roadRight,
        TOP_ENGAGE_Y,
        maxBladeY,
      );
      let tx = baseApex.x;
      let ty = baseApex.y;
      if (spreadOffset !== 0) {
        const baseDx = baseApex.x - turret.x;
        const baseDy = baseApex.y - turret.y;
        const baseDist = Math.hypot(baseDx, baseDy);
        const apexDist =
          specRange > 0
            ? clamp(baseDist, BLADE_MIN_APEX_DIST, specRange)
            : Math.max(BLADE_MIN_APEX_DIST, baseDist);
        const centerAngle =
          baseDist > 1e-6 ? Math.atan2(baseDy, baseDx) : turret.aimAngle;
        const fanned = clampPointWithinRange(
          turret.x + Math.cos(centerAngle + spreadOffset) * apexDist,
          turret.y + Math.sin(centerAngle + spreadOffset) * apexDist,
          turret.x,
          turret.y,
          specRange,
          state.world.roadLeft,
          state.world.roadRight,
          TOP_ENGAGE_Y,
          maxBladeY,
        );
        tx = fanned.x;
        ty = fanned.y;
      }

      const bladeRadius =
        effectiveBlastRadius > 0
          ? Math.max(7.5, Math.min(18, effectiveBlastRadius * 0.55))
          : specRadius;
      const hoverSec = sanitizeFinite(spec.fuseSec ?? 0.45, 0.45, 0.05, 10);
      const hoverTicks = Math.max(1, Math.round(hoverSec * TICK_RATE));
      const returnMult = sanitizeFinite(spec.returnDamageMult ?? 1.34, 1.34, 0.1, 10);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const flankSign =
        Math.abs(tx - midX) > 10
          ? tx > midX
            ? -1
            : 1
          : (turret.shotsFired + i) % 2 === 0
            ? 1
            : -1;
      const launchDx = tx - muzzleX;
      const launchDy = ty - muzzleY;
      const launchDist = Math.hypot(launchDx, launchDy);
      const fallbackAngle = clamp(turret.aimAngle + spreadOffset, MIN_AIM_ANGLE, MAX_AIM_ANGLE);
      const vx =
        launchDist > 1e-6
          ? (launchDx / launchDist) * specSpeed
          : Math.cos(fallbackAngle) * specSpeed;
      const vy =
        launchDist > 1e-6
          ? (launchDy / launchDist) * specSpeed
          : Math.sin(fallbackAngle) * specSpeed;
      const termDeltaBlade =
        state.expansionMods?.hasTerminalExecution === true
          ? Math.trunc(state.expansionMods.terminalInitialPierceDelta ?? -1)
          : 0;
      const terminalMaxStartBlade =
        state.expansionMods?.hasTerminalExecution === true &&
        typeof state.expansionMods.terminalMaxStartingPierceLeft === 'number' &&
        Number.isFinite(state.expansionMods.terminalMaxStartingPierceLeft)
          ? Math.max(0, Math.trunc(state.expansionMods.terminalMaxStartingPierceLeft))
          : undefined;
      // [R85-2] bladeMaxPierce stores base (non-cold-bore) pierce reloaded on the return leg;
      // [R85-1] outbound pierceLeft applies center-pellet coldBorePierceBonus BEFORE #33 terminalMaxStartBlade cap.
      const bladeMaxPierce =
        terminalMaxStartBlade !== undefined
          ? Math.max(
              0,
              Math.min(Math.max(0, specPierce + termDeltaBlade), terminalMaxStartBlade) +
                (expansionShotModsScratch.extraPierce - termDeltaBlade),
            )
          : Math.max(0, specPierce + expansionShotModsScratch.extraPierce);
      const bladeOutboundPierce =
        terminalMaxStartBlade !== undefined
          ? Math.max(
              0,
              Math.min(
                Math.max(0, specPierce + termDeltaBlade + pelletColdBorePierceBonus),
                terminalMaxStartBlade,
              ) +
                (expansionShotModsScratch.extraPierce - termDeltaBlade),
            )
          : Math.max(0, specPierce + expansionShotModsScratch.extraPierce + pelletColdBorePierceBonus);

      state.projectiles.push({
        id: projId,
        weaponId: spec.id,
        x: muzzleX,
        y: muzzleY,
        prevX: turret.x,
        prevY: turret.y,
        vx,
        vy,
        radius: bladeRadius,
        damage,
        baseDamage,
        isCrit,
        ...(stampedCritMult > 0 ? { critMultApplied: stampedCritMult } : {}),
        ...(offspringPrimedCritMult > 0 ? { offspringPrimedCritMult } : {}),
        inRedline: effectiveInRedline,
        inLaw3Hot: effectiveInLaw3Hot,
        pierceLeft: bladeOutboundPierce,
        piercedCount: 0,
        bouncesLeft: ricochetBounces,
        bouncedCount: 0,
        armorShredBonus: projArmorShredBonus,
        ...(projArmorShredMult !== 1 ? { armorShredMult: projArmorShredMult } : {}),
        ...(coldBoreShieldDamageMult > 1 ? { coldBoreShieldDamageMult } : {}),
        ...(stampColdBoreJointDirectMult > 0
          ? { coldBoreJointDirectMult: stampColdBoreJointDirectMult }
          : {}),
        ...(stampColdBoreArmorShredBaked > 0
          ? { coldBoreArmorShredBaked: stampColdBoreArmorShredBaked }
          : {}),
        ...(oddShieldDamageMult > 1 ? { oddShieldDamageMult } : {}),
        ...(expansionShotModsScratch.isShieldEmpowered ? { isShieldEmpowered: true } : {}),
        ...(expansionShotModsScratch.isAegisForgeShot ? { isAegisForgeShot: true } : {}),
        ...(state.expansionMods?.hasCasingBypass === true && turret.throttleTier >= 2
          ? { isHighThrottleShot: true }
          : {}),
        ...(emberVolleyId > 0 ? { emberVolleyId } : {}),
        ...(shotVolleyId > 0 ? { volleyId: shotVolleyId } : {}),
        ...(shotVolleyAimAngle !== undefined ? { volleyAimAngle: shotVolleyAimAngle } : {}),
        ...(state.expansionMods?.hasPainShackle === true &&
        count > 1 &&
        i !== volleyCenterIdx
          ? { isSplitSideBeam: true }
          : {}),
        ...(stampedGearshiftCrit > 0 ? { gearshiftBonusCrit: stampedGearshiftCrit } : {}),
        ...(expansionShotModsScratch.furnaceBlastStacks > 0
          ? { furnaceBlastStacks: expansionShotModsScratch.furnaceBlastStacks, furnaceBlastShotSeq: expansionShotModsScratch.furnaceBlastShotSeq }
          : {}),
        ...(expansionShotModsScratch.furnaceOutboundMult > 1 ? { furnaceOutboundMult: expansionShotModsScratch.furnaceOutboundMult } : {}),
        hitIds: [],
        lifeTicks: 0,
        delivery: 'returning_blade',
        originX: turret.x,
        originY: turret.y,
        targetX: tx,
        targetY: ty,
        blastRadius: effectiveBlastRadius,
        knockback: effectiveKnockback,
        bladePhase: 'outbound',
        hoverTicksLeft: hoverTicks,
        returnDamageMult: returnMult,
        returnFlankSign: flankSign,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce,
      });
      continue;
    }

    const shotAngle = clamp(turret.aimAngle + spreadOffset, MIN_AIM_ANGLE, MAX_AIM_ANGLE);
    // [R85-1 & Slice BC & BM R2] Apply center-pellet coldBorePierceBonus BEFORE #33
    // terminalMaxStartingPierceLeft cap and track realized extra pierce for #07 + #12 parity.
    const emTerm = state.expansionMods;
    let linearPierceLeft: number;
    let linearPierceWithoutCold: number;
    if (
      emTerm?.hasTerminalExecution === true &&
      typeof emTerm.terminalMaxStartingPierceLeft === 'number' &&
      Number.isFinite(emTerm.terminalMaxStartingPierceLeft)
    ) {
      const termDelta = Math.trunc(emTerm.terminalInitialPierceDelta ?? -1);
      const maxStart = Math.max(0, Math.trunc(emTerm.terminalMaxStartingPierceLeft));
      const extraNonTerm = expansionShotModsScratch.extraPierce - termDelta;
      const cappedBase = Math.min(
        Math.max(0, specPierce + termDelta + pelletColdBorePierceBonus),
        maxStart,
      );
      const cappedBaseWithoutCold = Math.min(Math.max(0, specPierce + termDelta), maxStart);
      linearPierceLeft = Math.max(0, cappedBase + extraNonTerm);
      linearPierceWithoutCold = Math.max(0, cappedBaseWithoutCold + extraNonTerm);
    } else {
      linearPierceLeft = Math.max(
        0,
        specPierce + expansionShotModsScratch.extraPierce + pelletColdBorePierceBonus,
      );
      linearPierceWithoutCold = Math.max(
        0,
        specPierce + expansionShotModsScratch.extraPierce,
      );
    }
    const realizedColdPierce = Math.max(0, linearPierceLeft - linearPierceWithoutCold);
    const projectile: Projectile = {
      id: projId,
      weaponId: spec.id,
      x: muzzleX,
      y: muzzleY,
      prevX: turret.x,
      prevY: turret.y,
      vx: Math.cos(shotAngle) * specSpeed,
      vy: Math.sin(shotAngle) * specSpeed,
      radius: specRadius,
      damage,
      baseDamage,
      isCrit,
      ...(stampedCritMult > 0 ? { critMultApplied: stampedCritMult } : {}),
      ...(offspringPrimedCritMult > 0 ? { offspringPrimedCritMult } : {}),
      inRedline: effectiveInRedline,
      inLaw3Hot: effectiveInLaw3Hot,
      pierceLeft: linearPierceLeft,
      piercedCount: 0,
      bouncesLeft: ricochetBounces,
      bouncedCount: 0,
      armorShredBonus: projArmorShredBonus,
      ...(projArmorShredMult !== 1 ? { armorShredMult: projArmorShredMult } : {}),
      ...(coldBoreShieldDamageMult > 1 ? { coldBoreShieldDamageMult } : {}),
      ...(stampColdBoreJointDirectMult > 0
        ? { coldBoreJointDirectMult: stampColdBoreJointDirectMult }
        : {}),
      ...(stampColdBoreArmorShredBaked > 0
        ? { coldBoreArmorShredBaked: stampColdBoreArmorShredBaked }
        : {}),
      ...(oddShieldDamageMult > 1 ? { oddShieldDamageMult } : {}),
      ...(realizedColdPierce > 0 && sanitizedFarPierceBonus > 0
        ? realizedColdPierce >= sanitizedFarPierceBonus
          ? { farPierceGranted: true }
          : { coldBoreRealizedPierceBonus: realizedColdPierce }
        : {}),
      ...(expansionShotModsScratch.isShieldEmpowered ? { isShieldEmpowered: true } : {}),
      ...(expansionShotModsScratch.isAegisForgeShot ? { isAegisForgeShot: true } : {}),
      ...(state.expansionMods?.hasCasingBypass === true && turret.throttleTier >= 2
        ? { isHighThrottleShot: true }
        : {}),
      ...(expansionShotModsScratch.wallBouncesLeft > 0
        ? { wallBouncesLeft: expansionShotModsScratch.wallBouncesLeft, hasWallBounced: false }
        : {}),
      ...(emberVolleyId > 0 ? { emberVolleyId } : {}),
      ...(shotVolleyId > 0 ? { volleyId: shotVolleyId } : {}),
      ...(shotVolleyAimAngle !== undefined ? { volleyAimAngle: shotVolleyAimAngle } : {}),
      ...(state.expansionMods?.hasPainShackle === true &&
      count > 1 &&
      i !== volleyCenterIdx
        ? { isSplitSideBeam: true }
        : {}),
      ...(stampedGearshiftCrit > 0 ? { gearshiftBonusCrit: stampedGearshiftCrit } : {}),
      ...(expansionShotModsScratch.furnaceBlastStacks > 0
        ? { furnaceBlastStacks: expansionShotModsScratch.furnaceBlastStacks, furnaceBlastShotSeq: expansionShotModsScratch.furnaceBlastShotSeq }
        : {}),
      hitIds: [],
      lifeTicks: 0,
      ...(delivery !== undefined ? { delivery } : {}),
      ...(specRange > 0
        ? {
            originX: turret.x,
            originY: turret.y,
            traveledDist: TURRET_MUZZLE_LENGTH,
            maxRange: specRange,
          }
        : {}),
      ...(specRange > 0 && specFarMult < 1 && specOptimalRange < specRange
        ? {
            optimalRangeMax: specOptimalRange,
            farRangeDamageMult: specFarMult,
          }
        : {}),
      ...(effectiveKnockback > 0 ? { knockback: effectiveKnockback } : {}),
      ...(pierceDamageRamp > 0 ? { pierceDamageRamp } : {}),
      ...(pierceArmorShredRamp > 0 ? { pierceArmorShredRamp } : {}),
    };

    state.projectiles.push(projectile);
  }

  const baseHeatPerShot = sanitizeFinite(
    spec.heatPerShot,
    DEFAULT_TURRET_SPEC.heatPerShot,
    0,
    1_000_000,
  );
  const baseFireRate = sanitizeFinite(spec.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.01, 1_000);

  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
  const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
  const missingTenPct =
    safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
  const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
  const tierFireRateMult = computeExpansionThrottleFireRateMult(
    state,
    turret.throttleTier,
    tierSpec.fireRateMult,
  );
  const fireRateMult =
    tierFireRateMult *
    tuningFireRateMult *
    computeCombinedCardFireRateMultExpansion(state, missingTenPct, heatRatioBeforeShot);
  const effectiveMissingTenPct = computeEffectiveMissingTenPctForAdrenaline(state, missingTenPct);
  const heatPerShotMult =
    tierSpec.heatPerShotMult *
    lawHeatPerShotMult *
    (1 + effectiveMissingTenPct * sanitizeFinite(cm.missingHpHeatPer10Pct, 0, 0, 100));
  const effectiveFireRate = sanitizeFinite(
    baseFireRate * fireRateMult,
    baseFireRate,
    0.01,
    1_000,
  );
  const effectiveHeatPerShot = sanitizeFinite(
    baseHeatPerShot * heatPerShotMult * expansionShotModsScratch.heatMult,
    baseHeatPerShot,
    0,
    1_000_000,
  );

  turret.heat = maxHeat > 0 ? Math.min(maxHeat, baseHeat + effectiveHeatPerShot) : 0;
  const actualHeatAdded = Math.max(0, turret.heat - baseHeat);
  if (state.expansionMods?.hasChokeBoreSabot === true && actualHeatAdded > 0) {
    const heatShare = Math.round((actualHeatAdded / count) * 10_000) / 10_000;
    if (heatShare > 0) {
      for (let pi = volleyStartProjIdx; pi < state.projectiles.length; pi += 1) {
        state.projectiles[pi]!.shotHeatPerProjectile = heatShare;
      }
    }
  }
  turret.shotsFired += 1;
  state.tideState.hasFiredInTide = true;
  turret.recoil = 1;
  turret.fireCooldown += 1 / effectiveFireRate;
  turret.fireCooldownTier = clampThrottleTier(turret.throttleTier);
  turret.ceaseFireTicks = undefined;
  onMainTurretPostFireExpansion(state, input, actualHeatAdded, baseHeatPerShot, events);

  const heatRatio = maxHeat > 0 ? clamp(turret.heat / maxHeat, 0, 1) : 0;
  events.push({
    type: 'fire',
    tick: state.tick,
    weaponId: spec.id,
    muzzleX,
    muzzleY,
    angle: turret.aimAngle,
    heatRatio,
    inRedline: effectiveInRedline,
    inLaw3Hot: effectiveInLaw3Hot,
    ...(delivery !== undefined ? { delivery } : {}),
  });

  if (shouldTriggerOverheatExpansion(state, maxHeat)) {
    enterTurretOverheat(state, events);
  } else if (
    cm.hasManualVentBarrier &&
    maxHeat > 0 &&
    !turret.overheated &&
    canGrantManualVentBarrierInTide(cm)
  ) {
    const postShotHeatPct = (turret.heat / maxHeat) * 100;
    const minPeak = sanitizeFinite(cm.ventBarrierMinPeakHeat, 100, 0, 100);
    if (postShotHeatPct >= minPeak - 1e-9) {
      cm.ventBarrierArmed = true;
    }
  }
  syncTurretThrottleDerived(turret, state);
}

function isStepTurretHalted(state: SimState, hadEntitiesBeforeThrottle: boolean): boolean {
  return (
    isSimDefeated(state) ||
    (state.phase !== 'combat' && state.phase !== 'intermission') ||
    (hadEntitiesBeforeThrottle && isFinalTideClearedForVictory(state))
  );
}

function stepTurret(
  state: SimState,
  input: SimInput,
  events: SimEvent[],
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
  hadEntitiesAtTickStart = false,
): void {
  const turret = state.turret;
  const spec = turret.spec;
  const overheatedBeforeThrottle = turret.overheated;
  if (!Number.isFinite(turret.fireCooldown)) {
    turret.fireCooldown = 0;
  }
  const hadEntitiesBeforeThrottle =
    state.ashers.length > 0 || state.tideState.pendingSpawns.length > 0;
  const hadEntitiesBeforeTurret = hadEntitiesAtTickStart || hadEntitiesBeforeThrottle;
  const tideClearedBeforeThrottle =
    hadEntitiesAtTickStart &&
    !hadEntitiesBeforeThrottle &&
    state.phase === 'combat' &&
    state.hp > 0;
  if (!tideClearedBeforeThrottle) {
    updateTurretThrottle(state, input, events);
  }
  if (isStepTurretHalted(state, hadEntitiesBeforeTurret)) {
    return;
  }
  const tideClearedBeforeFire =
    hadEntitiesBeforeTurret &&
    state.phase === 'combat' &&
    state.hp > 0 &&
    state.ashers.length === 0 &&
    state.tideState.pendingSpawns.length === 0;
  const wantsFire = state.phase === 'combat' && input.holdFire !== false && !tideClearedBeforeFire;

  if (turret.fireCooldown > 0) {
    turret.fireCooldown -= FIXED_DT;
  }
  if (!wantsFire || turret.overheated) {
    if (turret.fireCooldown < 0) {
      turret.fireCooldown = 0;
    }
  }

  let firedThisTick = false;
  if (wantsFire && !turret.overheated) {
    let shots = 0;
    while (
      !isStepTurretHalted(state, hadEntitiesBeforeTurret) &&
      state.phase === 'combat' &&
      turret.fireCooldown <= FIRE_COOLDOWN_EPS &&
      !turret.overheated &&
      shots < MAX_SHOTS_PER_TICK
    ) {
      fireTurretVolley(state, input, events, cardPoolOverride);
      firedThisTick = true;
      shots += 1;
    }
  }
  if (isStepTurretHalted(state, hadEntitiesBeforeTurret)) {
    return;
  }

  const coolMult =
    state.phase === 'intermission' ? INTERMISSION_COOL_MULTIPLIER : 1;
  const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
  const currentHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  let effectivePassiveCoolRate = 0;
  updateSlagBleedCeaseStateExpansion(state, firedThisTick, wantsFire, overheatedBeforeThrottle);

  if (turret.overheated) {
    if (!firedThisTick && overheatedBeforeThrottle) {
      const extraLockTicks = Math.max(
        0,
        Math.trunc(sanitizeFinite(turret.overheatExtraLockTicks, 0, 0, 1_000_000)),
      );
      if (extraLockTicks > 0) {
        turret.overheatExtraLockTicks = extraLockTicks - 1;
      } else {
        turret.overheatExtraLockTicks = 0;
        const overheatCoolRate =
          sanitizeOverheatCoolRate(spec.overheatCoolRate) * getOverheatCoolRateMultExpansion(state);
        turret.heat = Math.max(0, currentHeat - overheatCoolRate * coolMult * FIXED_DT);
        const unlockThreshold =
          maxHeat *
          sanitizeFinite(
            spec.overheatUnlockRatio,
            DEFAULT_TURRET_SPEC.overheatUnlockRatio,
            0,
            1,
          );
        if (turret.heat <= unlockThreshold) {
          turret.overheated = false;
          turret.overheatCycleInitialLockSec = 0;
          turret.overheatCycleLockCutUsedSec = 0;
          turret.fireCooldown = 0;
          turret.fireCooldownTier = clampThrottleTier(turret.throttleTier);
          events.push({
            type: 'overheat',
            tick: state.tick,
            entered: false,
          });
        }
      }
    }
  } else {
    const kilnForcedHeatPerSec = getKilnDraftForcedHeatPerSecExpansion(state);
    if (currentHeat > 0 || kilnForcedHeatPerSec > 0) {
      // Net-Heat rule: passive cooling runs continuously every non-overheated tick, including while firing.
      // Ashencrown Phase 1 thermal_suppression slows passive cooling ONLY (never extends overheat lock recovery).
      const coolRate = sanitizeFinite(spec.coolRate, DEFAULT_TURRET_SPEC.coolRate, 0, 1_000_000);
      const tuningCoolMult = 1 + sanitizeFinite(state.cardMods.tuningCoolRateBonus, 0, 0, 100);
      const coolLaw = resolveActiveTidebringerRuleOverride(state);
      const lawCoolMult =
        coolLaw?.kind === 'thermal_suppression'
          ? clamp(sanitizeFinite(coolLaw.coolRateMultiplier, 1, 0.05, 1), 0.05, 1)
          : 1;
      const expCoolMult = computeExpansionPassiveCoolMult(state);
      const expCoolPenaltyMult = computeExpansionPassiveCoolPenaltyMult(state);
      const permCoolPenaltyMult = clamp(
        sanitizeFinite(state.cardMods.permanentPassiveCoolPenaltyMult ?? 1, 1, 0, 1),
        0,
        1,
      );
      const thermalSinkFlatCool = getThermalSinkBonusCoolRateExpansion(state);
      // #58 flat cooling scales with lawCoolMult, permanent coolRate penalties (#02/#07/#26/#54),
      // and penalty-only expansion cooling (<= 1), never amplified by >1x boosts like #51.
      // [BM R2 / R94-1] Also clamp #58's per-tick cooling at #07 coldFloorHeat so a crossing
      // tick never pulls heat across coldThreshold into cold-bore via #58.
      const basePassiveCoolRate =
        coolRate * tuningCoolMult * coolMult * lawCoolMult * expCoolMult;
      let effThermalSinkCoolRate =
        thermalSinkFlatCool * lawCoolMult * permCoolPenaltyMult * expCoolPenaltyMult;
      if (effThermalSinkCoolRate > 0) {
        const coldFloorHeat = resolveColdBoreHeatFloor(
          state.cardMods.coldBoreColdThreshold,
          maxHeat,
        );
        if (coldFloorHeat > 0) {
          const heatAfterBase = Math.max(
            0,
            currentHeat + (kilnForcedHeatPerSec - basePassiveCoolRate) * FIXED_DT,
          );
          if (heatAfterBase <= coldFloorHeat) {
            effThermalSinkCoolRate = 0;
          } else {
            const maxSinkDelta = heatAfterBase - coldFloorHeat;
            if (effThermalSinkCoolRate * FIXED_DT > maxSinkDelta) {
              effThermalSinkCoolRate = maxSinkDelta / FIXED_DT;
            }
          }
        }
      }
      const rawPassiveCoolRate = basePassiveCoolRate + effThermalSinkCoolRate;
      if (kilnForcedHeatPerSec > 0) {
        if (currentHeat > 0) {
          // Preserve true passive cool rate for #25 slag-bleed-cooler without silent kiln-wind DPS reduction
          effectivePassiveCoolRate = rawPassiveCoolRate;
        }
        // #27 灰窑鼓风潮: ambient draft continuously injects +kilnForcedHeatPerSec alongside passive cooling
        // (never hard-pauses cooling into unavoidable lock and never leaves a phantom 0.1 heat floor at idle 0)
        turret.heat = clamp(
          currentHeat + (kilnForcedHeatPerSec - rawPassiveCoolRate) * FIXED_DT,
          0,
          maxHeat,
        );
        if (shouldTriggerOverheatExpansion(state, maxHeat)) {
          enterTurretOverheat(state, events);
          if (isSimDefeated(state)) {
            return;
          }
        }
      } else {
        effectivePassiveCoolRate = rawPassiveCoolRate;
        turret.heat = Math.max(0, currentHeat - effectivePassiveCoolRate * FIXED_DT);
      }
    }
  }

  syncTurretThrottleDerived(turret, state);

  const cm = state.cardMods;
  if (
    (state.phase === 'combat' || state.phase === 'intermission') &&
    cm.hasManualVentBarrier &&
    cm.ventBarrierArmed &&
    !turret.overheated &&
    !overheatedBeforeThrottle &&
    !firedThisTick &&
    !wantsFire &&
    maxHeat > 0
  ) {
    const coolTarget = sanitizeFinite(cm.ventBarrierCoolTargetHeat, 0, 0, 100);
    const curHeatPct = (sanitizeFinite(turret.heat, 0, 0, 1_000_000) / maxHeat) * 100;
    if (curHeatPct <= coolTarget + 1e-9) {
      awardManualVentBarrierIfAllowed(cm);
    }
  }

  const maxKillRefundPerSec = sanitizeFinite(
    state.cardMods.killHeatRefundMaxPerSec,
    0,
    0,
    1_000_000,
  );
  if (maxKillRefundPerSec > 0) {
    const curBudget = sanitizeFinite(
      state.cardMods.killHeatRefundBudget,
      0,
      0,
      maxKillRefundPerSec,
    );
    state.cardMods.killHeatRefundBudget = Math.min(
      maxKillRefundPerSec,
      curBudget + maxKillRefundPerSec * FIXED_DT,
    );
  }

  if (cm.mutualFragilityHeatRefundBudgetUsed !== undefined) {
    const rawUsed = cm.mutualFragilityHeatRefundBudgetUsed;
    if (!Number.isFinite(rawUsed)) {
      cm.mutualFragilityHeatRefundBudgetUsed = MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC;
    } else if (rawUsed <= 0) {
      cm.mutualFragilityHeatRefundBudgetUsed = undefined;
    } else {
      const nextUsed =
        Math.min(MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC, rawUsed) -
        MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC * FIXED_DT;
      cm.mutualFragilityHeatRefundBudgetUsed = nextUsed > 1e-9 ? nextUsed : undefined;
    }
  }

  const repairPerSec = sanitizeFinite(state.cardMods.fieldRepairPerSec, 0, 0, 1_000_000);
  if (repairPerSec > 0) {
    const repairEngaged =
      state.tideState.hasFiredInTide === true || state.tideState.breachedInTide > 0;
    let hasEngageableAsher = false;
    if (repairEngaged) {
      const specRange = sanitizeFinite(spec.range ?? 0, 0, 0, 100_000);
      for (let i = 0; i < state.ashers.length; i += 1) {
        const asher = state.ashers[i]!;
        if (
          asher.hp > 0 &&
          !isAsherInvulnerable(asher) &&
          asher.y + asher.radius > TOP_ENGAGE_Y
        ) {
          if (specRange > 0) {
            const dist = Math.hypot(asher.x - turret.x, asher.y - turret.y);
            if (dist > specRange + asher.radius + 1e-9) {
              continue;
            }
          }
          hasEngageableAsher = true;
          break;
        }
      }
    }
    const postHoldEmpowerEnabled = isFieldRepairPostHoldEmpowerEnabled(cm);
    const holdBrokenByEnvironment =
      state.phase !== 'combat' ||
      overheatedBeforeThrottle ||
      turret.overheated ||
      !repairEngaged ||
      !hasEngageableAsher;
    // [R85-3] Enforce weaponReadyToFire strictly when postHoldEmpower is active;
    // base CORE20 #14 preserves exact canonical holdDelaySec = 0.50s weld timing & #59 pause gate.
    const blockedByCooldown =
      postHoldEmpowerEnabled &&
      !(Number.isFinite(turret.fireCooldown) && turret.fireCooldown <= FIRE_COOLDOWN_EPS);
    if (holdBrokenByEnvironment || firedThisTick || wantsFire || blockedByCooldown) {
      state.cardMods.fieldRepairHoldTicks = 0;
      if (holdBrokenByEnvironment) {
        clearFieldRepairHoldEmpowerArmed(cm);
      } else {
        clearFieldRepairHoldEmpowerProgress(cm);
      }
    } else {
      const holdDelaySec = sanitizeFinite(
        state.cardMods.fieldRepairHoldDelaySec,
        1,
        0,
        1_000,
      );
      const prevTicks = Math.max(
        0,
        Math.trunc(sanitizeFinite(state.cardMods.fieldRepairHoldTicks, 0, 0, 1_000_000_000)),
      );
      const nextTicks = prevTicks + 1;
      state.cardMods.fieldRepairHoldTicks = nextTicks;
      const prevActiveSec = Math.max(0, prevTicks / TICK_RATE - holdDelaySec);
      const nextActiveSec = Math.max(0, nextTicks / TICK_RATE - holdDelaySec);
      const deltaCents =
        Math.round(nextActiveSec * repairPerSec * 100) -
        Math.round(prevActiveSec * repairPerSec * 100);
      const deltaHp = deltaCents > 0 ? deltaCents / 100 : 0;
      const slagPlateActive = state.expansionMods?.hasSlagPlateConverter === true;
      let actualHpHealed = 0;
      if (deltaHp > 0 && state.hp > 0 && state.hp < state.maxHp) {
        const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
        const maxPerTide = sanitizeFinite(cm.fieldRepairMaxPerTide ?? 0, 0, 0, 1_000_000);
        const usedInTide = sanitizeFinite(cm.fieldRepairUsedInTide ?? 0, 0, 0, 1_000_000);
        const allowedHeal =
          maxPerTide > 0
            ? Math.min(deltaHp, Math.max(0, Math.round((maxPerTide - usedInTide) * 100) / 100))
            : deltaHp;
        if (allowedHeal > 0) {
          if (slagPlateActive) {
            const consumedRaw = convertHullHealToBarrierExpansion(state, allowedHeal);
            if (consumedRaw > 0) {
              // [R90-3] #51 barrier conversion leaves state.hp unchanged (actualHpHealed stays 0)
              // so barrier forging stays intact without triggering #14 post-hold empower.
              if (maxPerTide > 0) {
                cm.fieldRepairUsedInTide = Math.round((usedInTide + consumedRaw) * 100) / 100;
              }
            }
          } else {
            const hpBefore = normalizeHp(state.hp, safeMaxHp);
            const nextHp = normalizeHp(hpBefore + allowedHeal, safeMaxHp);
            const realizedHeal = Math.max(0, Math.round((nextHp - hpBefore) * 100) / 100);
            state.hp = nextHp;
            if (realizedHeal > 0) {
              actualHpHealed = realizedHeal;
              if (maxPerTide > 0) {
                cm.fieldRepairUsedInTide = Math.round((usedInTide + realizedHeal) * 100) / 100;
              }
            }
          }
        }
      }
      if (isFieldRepairPostHoldEmpowerEnabled(cm)) {
        cm.fieldRepairPostHoldReadyTicks = nextTicks;
        if (actualHpHealed > 0 && nextTicks / TICK_RATE > holdDelaySec + 1e-9) {
          const prevRepairedHp =
            cm.fieldRepairCurrentHoldRepairedHp !== undefined &&
            Number.isFinite(cm.fieldRepairCurrentHoldRepairedHp)
              ? Math.max(0, cm.fieldRepairCurrentHoldRepairedHp)
              : 0;
          const nextRepairedHp = Math.round((prevRepairedHp + actualHpHealed) * 100) / 100;
          cm.fieldRepairCurrentHoldRepairedHp = nextRepairedHp;
          if (nextRepairedHp >= FIELD_REPAIR_POST_HOLD_MIN_HEAL_HP - 1e-9) {
            cm.fieldRepairRepairedDuringCurrentHold = true;
          }
        }
      }
    }
  }

  if (!tideClearedBeforeFire && state.expansionMods !== undefined) {
    const acquiredPostFireAuras =
      state.ashers.length > 0 ? collectActiveAuraEmitters(state) : false;
    try {
      stepTurretPostFireExpansion(
        state,
        input,
        firedThisTick,
        wantsFire,
        overheatedBeforeThrottle,
        events,
        DEFAULT_EXPANSION_CALLBACKS,
        effectivePassiveCoolRate,
        currentHeat,
      );
    } finally {
      releaseActiveAuraEmitters(acquiredPostFireAuras);
    }
  }

  if (
    Number.isFinite(turret.fireCooldown) &&
    turret.fireCooldown > FIRE_COOLDOWN_EPS &&
    !wantsFire &&
    !firedThisTick &&
    turret.shotsFired > 0 &&
    Number.isFinite(turret.heat) &&
    turret.heat >= 0 &&
    !turret.overheated
  ) {
    const prevCease =
      turret.ceaseFireTicks !== undefined && Number.isFinite(turret.ceaseFireTicks)
        ? Math.max(0, Math.trunc(turret.ceaseFireTicks))
        : 0;
    turret.ceaseFireTicks = prevCease + 1;
  } else {
    turret.ceaseFireTicks = undefined;
  }
}

function computeEffectiveSnareMult(
  asher: Pick<
    Asher,
    | 'snareTicksLeft'
    | 'snareSpeedMult'
    | 'quenchSlowTicksLeft'
    | 'quenchSlowSpeedMult'
    | 'slagBleedSlowTicksLeft'
    | 'slagBleedSlowSpeedMult'
    | 'barricadeSlowTicksLeft'
    | 'barricadeSlowSpeedMult'
    | 'filamentSlowTicksLeft'
    | 'filamentSlowSpeedMult'
    | 'isBoss'
    | 'selfDestructOnAttack'
    | 'y'
    | 'surgeTicksLeft'
    | 'kbResist'
    | 'hardness'
  >,
): number {
  if (
    (asher.snareTicksLeft ?? 0) <= 0 &&
    (asher.quenchSlowTicksLeft ?? 0) <= 0 &&
    (asher.slagBleedSlowTicksLeft ?? 0) <= 0 &&
    (asher.barricadeSlowTicksLeft ?? 0) <= 0 &&
    (asher.filamentSlowTicksLeft ?? 0) <= 0
  ) {
    return 1;
  }
  const snareTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  const quenchTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.quenchSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  const slagTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.slagBleedSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  const barricadeTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.barricadeSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  const filamentTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.filamentSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (
    snareTicks <= 0 &&
    quenchTicks <= 0 &&
    slagTicks <= 0 &&
    barricadeTicks <= 0 &&
    filamentTicks <= 0
  ) {
    return 1;
  }
  const kbResist = resolveEffectiveKnockbackResist(asher);
  let mult = 1;
  if (snareTicks > 0) {
    const rawSnareMult = clamp(
      sanitizeFinite(asher.snareSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    mult = Math.min(mult, 1 - (1 - rawSnareMult) * (1 - 0.5 * kbResist));
  }
  if (quenchTicks > 0) {
    const rawQuenchMult = clamp(
      sanitizeFinite(asher.quenchSlowSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    mult = Math.min(mult, 1 - (1 - rawQuenchMult) * (1 - 0.5 * kbResist));
  }
  if (slagTicks > 0) {
    const rawSlagMult = clamp(sanitizeFinite(asher.slagBleedSlowSpeedMult ?? 1, 1, 0.01, 1), 0.01, 1);
    const heavyResist = Math.max(kbResist, clamp(sanitizeFinite(asher.hardness ?? 0, 0, 0, 1), 0, 1) * 0.5);
    mult = Math.min(mult, 1 - (1 - rawSlagMult) * (1 - 0.5 * heavyResist));
  }
  if (barricadeTicks > 0) {
    const rawBarMult = clamp(
      sanitizeFinite(asher.barricadeSlowSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    const bossAdjusted = asher.isBoss === true ? 1 - (1 - rawBarMult) * 0.5 : rawBarMult;
    const effBarMult = 1 - (1 - bossAdjusted) * (1 - 0.5 * kbResist);
    mult = Math.min(mult, effBarMult);
  }
  if (filamentTicks > 0) {
    const rawFilMult = clamp(
      sanitizeFinite(asher.filamentSlowSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    const filKbResist = resolveEffectiveKnockbackResist(asher);
    const bossAdjusted = asher.isBoss === true ? 1 - (1 - rawFilMult) * 0.5 : rawFilMult;
    const effFilMult = 1 - (1 - bossAdjusted) * (1 - 0.5 * filKbResist);
    mult = Math.min(mult, effFilMult);
  }
  if (isBossLungeSurging(asher)) {
    return Math.max(BOSS_SURGE_SNARE_FLOOR_MULT, mult);
  }
  return mult;
}

function computeRicochetDirection(
  originX: number,
  originY: number,
  target: Asher,
  projVx: number,
  projVy: number,
  speed: number,
  defenseLineY: number,
  roadLeft?: number,
  roadRight?: number,
  lawNonBossSpeedMult = 1,
): { readonly nx: number; readonly ny: number } {
  const rx = target.x - originX;
  const ry = target.y - originY;
  const isBossTarget = target.isBoss;
  const isImmobilized =
    (target.phaseTransitionTicks ?? 0) > 0 ||
    (target.chargeInterruptStaggerTicks ?? 0) > 0 ||
    (!isBossTarget && (target.stunTicksLeft ?? 0) > 0);
  const tvx = isImmobilized ? 0 : target.vx;
  let tvy = 0;
  if (!isImmobilized) {
    const snareMult = computeEffectiveSnareMult(target);
    const effectiveMoveMult = isBossTarget
      ? snareMult
      : snareMult *
        clamp(sanitizeFinite(lawNonBossSpeedMult, 1, 0.5, 7.5), 0.5, 7.5) *
        computeFlareSkitterPounceSpeedMult(target, defenseLineY);
    tvy = target.vy * effectiveMoveMult;
  }

  let aimDx = rx;
  let aimDy = ry;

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
      const rawStopRange = sanitizeFinite(target.stopRange ?? 0, 0, 0, 10_000);
      const stopY =
        rawStopRange > 0 ? Math.min(defenseLineY, defenseLineY - rawStopRange) : defenseLineY;
      // Never clamp backwards above target.y if a ranged/standoff unit was displaced past stopY.
      const clampY = Math.min(defenseLineY, Math.max(target.y, stopY));
      if (tvy > 0 && target.y + tvy * tEffective > clampY) {
        tEffective = Math.max(0, (clampY - target.y) / tvy);
      }
      const rawPredX = target.x + tvx * tEffective;
      let predX = rawPredX;
      if (roadLeft !== undefined && roadRight !== undefined) {
        const safeR = sanitizeFinite(target.radius, 0, 0, 1_000);
        const boundMinX = roadLeft + safeR;
        const boundMaxX = roadRight - safeR;
        if (boundMinX <= boundMaxX) {
          const minX = Math.min(target.x, boundMinX);
          const maxX = Math.max(target.x, boundMaxX);
          predX = clamp(rawPredX, minX, maxX);
        }
      }
      const predY = Math.min(clampY, target.y + tvy * tEffective);
      aimDx = predX - originX;
      aimDy = predY - originY;
    }
  }

  const aimDist = Math.hypot(aimDx, aimDy);
  if (aimDist > 1e-6) {
    ricochetDirScratch.nx = aimDx / aimDist;
    ricochetDirScratch.ny = aimDy / aimDist;
    return ricochetDirScratch;
  }
  const directDist = Math.hypot(rx, ry);
  if (directDist > 1e-6) {
    ricochetDirScratch.nx = rx / directDist;
    ricochetDirScratch.ny = ry / directDist;
    return ricochetDirScratch;
  }
  if (speed > 1e-6) {
    ricochetDirScratch.nx = projVx / speed;
    ricochetDirScratch.ny = projVy / speed;
    return ricochetDirScratch;
  }
  ricochetDirScratch.nx = 0;
  ricochetDirScratch.ny = -1;
  return ricochetDirScratch;
}

function findRicochetTarget(
  ashers: readonly Asher[],
  sourceAsher: Asher,
  excludeIds: readonly number[],
  ricochetWorldRadius: number,
  ricochetMaxDistSq: number,
  currentTick: number,
  originX = sourceAsher.x,
  originY = sourceAsher.y,
): Asher | null {
  if (ricochetWorldRadius < 0) {
    return null;
  }
  let nextTarget: Asher | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  const rMinX = gridCellX(originX - ricochetWorldRadius);
  const rMaxX = gridCellX(originX + ricochetWorldRadius);
  const rMinY = gridCellY(originY - ricochetWorldRadius);
  const rMaxY = gridCellY(originY + ricochetWorldRadius);
  for (let cy = rMinY; cy <= rMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = rMinX; cx <= rMaxX; cx += 1) {
      let idx = gridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = ashers[idx]!;
        if (
          other.hp > 0 &&
          !isAsherProtectedFromDamage(other, currentTick) &&
          !hasHitId(excludeIds, other.id)
        ) {
          const dx = other.x - originX;
          const dy = other.y - originY;
          const distSq = dx * dx + dy * dy;
          if (distSq <= ricochetMaxDistSq) {
            if (
              distSq < bestDistSq ||
              (distSq === bestDistSq && nextTarget !== null && other.id < nextTarget.id)
            ) {
              bestDistSq = distSq;
              nextTarget = other;
            }
          }
        }
        idx = gridNext[idx]!;
      }
    }
  }
  return nextTarget;
}

function collectReservedPierceIds(
  state: SimState,
  proj: Projectile,
  candidate: SweptHitCandidate,
): number {
  const limit = proj.pierceLeft;
  if (limit <= 0) {
    return 0;
  }
  const speedSq = proj.vx * proj.vx + proj.vy * proj.vy;
  if (!(speedSq > 1e-9)) {
    return 0;
  }
  const speed = Math.sqrt(speedSq);
  let maxForwardDist = Number.POSITIVE_INFINITY;
  if (proj.bouncedCount === 0 && proj.maxRange !== undefined && proj.maxRange > 0) {
    const ox = proj.originX ?? state.turret.x;
    const oy = proj.originY ?? state.turret.y;
    let distAtHit = Math.hypot(candidate.hitX - ox, candidate.hitY - oy);
    if (
      proj.hasWallBounced === true &&
      proj.traveledDist !== undefined &&
      Number.isFinite(proj.traveledDist)
    ) {
      const segStepDist = Math.hypot(proj.x - proj.prevX, proj.y - proj.prevY);
      const distAtSegStart = Math.max(0, proj.traveledDist - segStepDist);
      const pathDistAtHit =
        distAtSegStart + Math.hypot(candidate.hitX - proj.prevX, candidate.hitY - proj.prevY);
      if (pathDistAtHit > distAtHit) {
        distAtHit = pathDistAtHit;
      }
    }
    maxForwardDist = Math.max(0, proj.maxRange - distAtHit);
    if (maxForwardDist <= 1e-6) {
      return 0;
    }
  }
  if (projGridStateScratch.engageableCount <= 0) {
    return 0;
  }
  const respectShieldBlockPierce = !(
    proj.delivery === 'returning_blade' && proj.bladePhase === 'return'
  );
  ensureReservedRayCapacity(limit + 1);
  let kept = 0;
  const ashers = state.ashers;
  const pad = proj.radius + projGridStateScratch.maxAsherRadius + 1;
  const invSpeed = 1 / speed;
  const dirX = proj.vx * invSpeed;
  const dirY = proj.vy * invSpeed;
  const gridMaxX = GRID_ORIGIN_X + GRID_COLS * GRID_CELL_SIZE;
  const gridMaxY = GRID_ORIGIN_Y + GRID_ROWS * GRID_CELL_SIZE;
  let exitDist = Number.POSITIVE_INFINITY;
  if (dirX > 1e-9) {
    const tx = (gridMaxX + pad - candidate.hitX) / dirX;
    if (tx > 0 && tx < exitDist) {
      exitDist = tx;
    }
  } else if (dirX < -1e-9) {
    const tx = (GRID_ORIGIN_X - pad - candidate.hitX) / dirX;
    if (tx > 0 && tx < exitDist) {
      exitDist = tx;
    }
  }
  if (dirY > 1e-9) {
    const ty = (gridMaxY + pad - candidate.hitY) / dirY;
    if (ty > 0 && ty < exitDist) {
      exitDist = ty;
    }
  } else if (dirY < -1e-9) {
    const ty = (GRID_ORIGIN_Y - pad - candidate.hitY) / dirY;
    if (ty > 0 && ty < exitDist) {
      exitDist = ty;
    }
  }
  const finiteExitDist = Number.isFinite(exitDist)
    ? exitDist
    : Number.isFinite(maxForwardDist)
      ? maxForwardDist
      : 0;
  const rayLen = Math.max(0, Math.min(maxForwardDist, finiteExitDist));
  const endX = candidate.hitX + dirX * rayLen;
  const endY = candidate.hitY + dirY * rayLen;
  const segMinX = candidate.hitX < endX ? candidate.hitX : endX;
  const segMaxX = candidate.hitX > endX ? candidate.hitX : endX;
  const segMinY = candidate.hitY < endY ? candidate.hitY : endY;
  const segMaxY = candidate.hitY > endY ? candidate.hitY : endY;
  const cMinX = gridCellX(segMinX - pad);
  const cMaxX = gridCellX(segMaxX + pad);
  const cMinY = gridCellY(segMinY - pad);
  const cMaxY = gridCellY(segMaxY + pad);

  const absDirY = dirY < 0 ? -dirY : dirY;
  const invDirY = absDirY > 1e-6 ? 1 / dirY : 0;
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    let rowCMinX = cMinX;
    let rowCMaxX = cMaxX;
    if (absDirY > 1e-6) {
      const rowY0 = GRID_ORIGIN_Y + cy * GRID_CELL_SIZE;
      const rowY1 = rowY0 + GRID_CELL_SIZE;
      let sLow: number;
      let sHigh: number;
      if (dirY > 0) {
        sLow = cy === 0 ? 0 : (rowY0 - pad - candidate.hitY) * invDirY;
        sHigh = cy === GRID_ROWS - 1 ? rayLen : (rowY1 + pad - candidate.hitY) * invDirY;
      } else {
        sLow = cy === GRID_ROWS - 1 ? 0 : (rowY1 + pad - candidate.hitY) * invDirY;
        sHigh = cy === 0 ? rayLen : (rowY0 - pad - candidate.hitY) * invDirY;
      }
      const s0 = sLow > 0 ? sLow : 0;
      const s1 = sHigh < rayLen ? sHigh : rayLen;
      if (s0 > s1) {
        continue;
      }
      const x0 = candidate.hitX + dirX * s0;
      const x1 = candidate.hitX + dirX * s1;
      const slabMinX = x0 < x1 ? x0 : x1;
      const slabMaxX = x0 > x1 ? x0 : x1;
      const tightenedMinX = gridCellX(slabMinX - pad);
      const tightenedMaxX = gridCellX(slabMaxX + pad);
      if (tightenedMinX > rowCMinX) {
        rowCMinX = tightenedMinX;
      }
      if (tightenedMaxX < rowCMaxX) {
        rowCMaxX = tightenedMaxX;
      }
      if (rowCMinX > rowCMaxX) {
        continue;
      }
    }
    const rowOffset = cy * GRID_COLS;
    for (let cx = rowCMinX; cx <= rowCMaxX; cx += 1) {
      let idx = gridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = ashers[idx]!;
        idx = gridNext[idx]!;
        if (
          other.hp <= 0 ||
          isAsherProtectedFromDamage(other, state.tick) ||
          other.y + other.radius <= TOP_ENGAGE_Y ||
          hasHitId(proj.hitIds, other.id) ||
          isFissionExempt(proj, other.id)
        ) {
          continue;
        }
        const dx = other.x - candidate.hitX;
        const dy = other.y - candidate.hitY;
        const distSq = dx * dx + dy * dy;
        const combinedR = proj.radius + other.radius;
        const c = distSq - combinedR * combinedR;
        let tEntry: number;
        if (c <= 0) {
          tEntry = 0;
        } else {
          const projDot = dx * proj.vx + dy * proj.vy;
          if (projDot <= 0) {
            continue;
          }
          const quarterDisc = projDot * projDot - speedSq * c;
          if (quarterDisc < 0) {
            continue;
          }
          tEntry = Math.max(0, (projDot - Math.sqrt(quarterDisc)) / speedSq);
        }
        if (tEntry * speed > maxForwardDist + 1e-6) {
          continue;
        }
        const otherId = other.id;
        if (kept === limit) {
          const last = limit - 1;
          const lastAlong = reservedRayAlongScratch[last]!;
          if (
            tEntry > lastAlong ||
            (tEntry === lastAlong &&
              (distSq > reservedRayDistSqScratch[last]! ||
                (distSq === reservedRayDistSqScratch[last]! &&
                  otherId >= reservedRayIdScratch[last]!)))
          ) {
            continue;
          }
        }
        const blocksPierce =
          respectShieldBlockPierce && shouldShieldBlockPierce(other, other.shield) ? 1 : 0;
        let pos = kept < limit ? kept : limit - 1;
        while (pos > 0) {
          const prev = pos - 1;
          const prevAlong = reservedRayAlongScratch[prev]!;
          const better =
            tEntry !== prevAlong
              ? tEntry < prevAlong
              : distSq !== reservedRayDistSqScratch[prev]!
                ? distSq < reservedRayDistSqScratch[prev]!
                : otherId < reservedRayIdScratch[prev]!;
          if (!better) {
            break;
          }
          reservedRayIdScratch[pos] = reservedRayIdScratch[prev]!;
          reservedRayAlongScratch[pos] = prevAlong;
          reservedRayDistSqScratch[pos] = reservedRayDistSqScratch[prev]!;
          reservedRayBlocksPierceScratch[pos] = reservedRayBlocksPierceScratch[prev]!;
          pos = prev;
        }
        reservedRayIdScratch[pos] = otherId;
        reservedRayAlongScratch[pos] = tEntry;
        reservedRayDistSqScratch[pos] = distSq;
        reservedRayBlocksPierceScratch[pos] = blocksPierce;
        if (kept < limit) {
          kept += 1;
        }
      }
    }
  }
  if (respectShieldBlockPierce) {
    for (let i = 0; i < kept; i += 1) {
      if (reservedRayBlocksPierceScratch[i] === 1) {
        kept = i + 1;
        break;
      }
    }
  }
  return kept;
}

function buildChildExcludeIds(hitIds: readonly number[], reservedCount: number): number[] {
  const hitLen = hitIds.length;
  childExcludeIdsScratch.length = hitLen + reservedCount;
  for (let i = 0; i < hitLen; i += 1) {
    childExcludeIdsScratch[i] = hitIds[i]!;
  }
  for (let i = 0; i < reservedCount; i += 1) {
    childExcludeIdsScratch[hitLen + i] = reservedRayIdScratch[i]!;
  }
  return childExcludeIdsScratch;
}

function resolveRicochetVelocity(
  state: SimState,
  proj: Projectile,
  candidate: SweptHitCandidate,
  excludeIds: readonly number[],
  ricochetWorldRadius: number,
  ricochetMaxDistSq: number,
  originX = candidate.hitX,
  originY = candidate.hitY,
): { readonly vx: number; readonly vy: number; readonly target: Asher } | null {
  const nextTarget = findRicochetTarget(
    state.ashers,
    candidate.asher,
    excludeIds,
    ricochetWorldRadius,
    ricochetMaxDistSq,
    state.tick,
    originX,
    originY,
  );
  if (nextTarget === null) {
    return null;
  }
  const speed = Math.hypot(proj.vx, proj.vy);
  const { nx, ny } = computeRicochetDirection(
    candidate.hitX,
    candidate.hitY,
    nextTarget,
    proj.vx,
    proj.vy,
    speed,
    state.world.defenseLineY,
    state.world.roadLeft,
    state.world.roadRight,
    resolveEffectiveNonBossSpeedMult(state),
  );
  ricochetVelScratch.vx = nx * speed;
  ricochetVelScratch.vy = ny * speed;
  ricochetVelScratch.target = nextTarget;
  return ricochetVelScratch as { readonly vx: number; readonly vy: number; readonly target: Asher };
}

function stepBurnZones(state: SimState, events: SimEvent[]): void {
  const burnZones = state.burnZones;
  if (state.phase !== 'combat' || isSimDefeated(state) || burnZones.length === 0) {
    return;
  }

  const activeArmorShred = clamp(
    sanitizeFinite(state.cardMods.baseArmorShred, 0, 0, 1) +
      sanitizeFinite(state.cardMods.activeTideArmorShredBonus, 0, 0, 1),
    0,
    1,
  );
  const snareDirectDamageMult = sanitizeFinite(
    state.cardMods.snareDirectDamageMult,
    1,
    0,
    100,
  );
  const hasScorchBurnMod =
    state.expansionMods?.hasSlagContagion === true ||
    state.expansionMods?.hasKilnDraftBellows === true;

  // Precompute union bounding box of active burn zones so distant ashers skip O(Z) checks cleanly
  let zMinX = Number.POSITIVE_INFINITY;
  let zMaxX = Number.NEGATIVE_INFINITY;
  let zMinY = Number.POSITIVE_INFINITY;
  let zMaxY = Number.NEGATIVE_INFINITY;
  let hasActiveZone = false;
  for (let z = 0; z < burnZones.length; z += 1) {
    const zone = burnZones[z]!;
    if (
      !Number.isFinite(zone.remainingTicks) ||
      !(zone.remainingTicks > 0) ||
      !Number.isFinite(zone.dps) ||
      !(zone.dps > 0) ||
      !Number.isFinite(zone.radius) ||
      !(zone.radius > 0) ||
      !Number.isFinite(zone.x) ||
      !Number.isFinite(zone.y)
    ) {
      continue;
    }
    hasActiveZone = true;
    if (zone.x - zone.radius < zMinX) zMinX = zone.x - zone.radius;
    if (zone.x + zone.radius > zMaxX) zMaxX = zone.x + zone.radius;
    if (zone.y - zone.radius < zMinY) zMinY = zone.y - zone.radius;
    if (zone.y + zone.radius > zMaxY) zMaxY = zone.y + zone.radius;
  }

  const AABB_ULP_PAD = 1e-6;
  const ashers = state.ashers;
  clearScratchArray(burnZoneTargetsScratch);
  if (hasActiveZone) {
    let targetsSortedById = true;
    let prevTargetId = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (
        a.hp > 0 &&
        !isAsherProtectedFromDamage(a, state.tick) &&
        a.y + a.radius > TOP_ENGAGE_Y &&
        a.x + a.radius + AABB_ULP_PAD >= zMinX &&
        a.x - a.radius - AABB_ULP_PAD <= zMaxX &&
        a.y + a.radius + AABB_ULP_PAD >= zMinY &&
        a.y - a.radius - AABB_ULP_PAD <= zMaxY
      ) {
        if (a.id < prevTargetId) {
          targetsSortedById = false;
        }
        prevTargetId = a.id;
        burnZoneTargetsScratch.push(a);
      }
    }
    if (burnZoneTargetsScratch.length > 1 && !targetsSortedById) {
      burnZoneTargetsScratch.sort(compareAshersById);
    }
  }

  let zoneWrite = 0;
  let maxDps = 0;
  let bestShred = activeArmorShred;
  let bestTicks = 0;
  let zoneDps = 0;
  let zoneShred = 0;
  let zoneTicks = 0;
  const sideKillsBeforeBurnZones = getExpansionSideKillSeq();
  let anyAsherKilled = false;
  const acquiredAuras =
    burnZoneTargetsScratch.length > 0 ? collectActiveAuraEmitters(state) : false;
  try {
    const zoneCount = burnZones.length;
    for (let i = 0; i < burnZoneTargetsScratch.length; i += 1) {
      const asher = burnZoneTargetsScratch[i]!;
      if (
        asher.hp <= 0 ||
        isAsherProtectedFromDamage(asher, state.tick) ||
        asher.y + asher.radius <= TOP_ENGAGE_Y
      ) {
        continue;
      }
      if (hasScorchBurnMod && didScorchWinBurnDedupThisTickExpansion(asher.id)) {
        continue;
      }

      maxDps = 0;
      bestShred = activeArmorShred;
      bestTicks = 0;
      let bestEffDps = 0;
      const rawArmor = asher.armor;
      const safeArmor = rawArmor - rawArmor === 0 && rawArmor > 0 ? rawArmor : 0;
      const hasShield = asher.shield > 0;
      let debuffedShieldDr = 0;
      if (hasShield) {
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
        const debRaw = shredResDebuff > 0 ? rawShieldDr * (1 - shredResDebuff) : rawShieldDr;
        debuffedShieldDr = debRaw < 0 ? 0 : debRaw > 0.95 ? 0.95 : debRaw;
      }
      const ax = asher.x;
      const ay = asher.y;
      const ar = asher.radius;
      for (let z = 0; z < zoneCount; z += 1) {
        const zone = burnZones[z]!;
        const zRem = zone.remainingTicks;
        const zDps = zone.dps;
        const zRad = zone.radius;
        const zX = zone.x;
        const zY = zone.y;
        if (
          !(zRem > 0) ||
          zRem - zRem !== 0 ||
          !(zDps > 0) ||
          zDps - zDps !== 0 ||
          !(zRad > 0) ||
          zRad - zRad !== 0 ||
          zX - zX !== 0 ||
          zY - zY !== 0
        ) {
          continue;
        }
        const dx = ax - zX;
        const dy = ay - zY;
        const reach = zRad + ar;
        if (
          reach >= 0 &&
          dx >= -reach &&
          dx <= reach &&
          dy >= -reach &&
          dy <= reach &&
          dx * dx + dy * dy <= reach * reach
        ) {
          const rawZoneShred = zone.armorShred;
          const sVal =
            typeof rawZoneShred === 'number' && rawZoneShred - rawZoneShred === 0
              ? rawZoneShred
              : activeArmorShred;
          zoneShred = sVal < 0 ? 0 : sVal > 1 ? 1 : sVal;
          const clampedRem = zRem > 1_000_000 ? 1_000_000 : zRem;
          zoneTicks = clampedRem >= 1 ? Math.trunc(clampedRem) : 0;
          zoneDps = zDps > 1_000_000 ? 1_000_000 : zDps;
          const effArmor = safeArmor * (1 - zoneShred);
          const afterArmor =
            zoneDps * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effArmor));
          let candEffDps = afterArmor;
          if (hasShield && debuffedShieldDr > 0) {
            const effSdrRaw = debuffedShieldDr * (1 - zoneShred);
            const effSdr = effSdrRaw < 0 ? 0 : effSdrRaw > 0.95 ? 0.95 : effSdrRaw;
            candEffDps = afterArmor * (1 - effSdr);
          }
          if (!(maxDps > 0)) {
            maxDps = zDps;
            bestShred = zoneShred;
            bestTicks = zoneTicks;
            bestEffDps = candEffDps;
          } else {
            let better = false;
            if (candEffDps > bestEffDps + 1e-9) {
              better = true;
            } else if (!(bestEffDps > candEffDps + 1e-9)) {
              if (zDps > maxDps + 1e-9) {
                better = true;
              } else if (!(maxDps > zDps + 1e-9)) {
                if (zoneShred > bestShred + 1e-9) {
                  better = true;
                } else if (!(bestShred > zoneShred + 1e-9)) {
                  if (zoneTicks > bestTicks) {
                    better = true;
                  }
                }
              }
            }
            if (better) {
              maxDps = zDps;
              bestShred = zoneShred;
              bestTicks = zoneTicks;
              bestEffDps = candEffDps;
            }
          }
        }
      }

      if (maxDps > 0) {
        const burnDamage = maxDps * FIXED_DT * snareDirectDamageMult;
        const app = damageAppScratch[0]!;
        app.rawDamage = burnDamage;
        app.armorShred = bestShred;
        app.hitX = asher.x;
        app.hitY = asher.y;
        app.angle = -Math.PI / 2;
        app.isCrit = false;
        app.piercedCount = 0;
        app.cumulativePiercedCount = undefined;
        app.shrapnelDepth = undefined;
        app.fromOverheatBlast = undefined;
        app.isDot = true;
        app.isCounterSalvo = undefined;
        app.damageSource = undefined;
        app.isRicochetShot = undefined;
        app.isHighThrottleShot = undefined;
        app.armorShredMult = undefined;
        app.volleyId = undefined;
        app.critMultApplied = undefined;
        app.coldBoreShieldDamageMult = undefined;
        app.oddShieldDamageMult = undefined;
        app.coldBoreArmorShredBaked = undefined;
        applyDamageToAsher(state, asher, app, events);
        if (asher.hp <= 0) {
          anyAsherKilled = true;
        }
      }
    }
  } finally {
    clearScratchArray(burnZoneTargetsScratch);
    releaseActiveAuraEmitters(acquiredAuras);
  }

  if (anyAsherKilled || getExpansionSideKillSeq() !== sideKillsBeforeBurnZones) {
    let asherWrite = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.hp > 0) {
        ashers[asherWrite] = a;
        asherWrite += 1;
      } else {
        releaseAsherEmberCharges(state, a);
      }
    }
    ashers.length = asherWrite;
    pruneDeadPainShackles(state);
  }

  zoneWrite = 0;
  for (let z = 0; z < burnZones.length; z += 1) {
    const zone = burnZones[z]!;
    const zoneValid =
      Number.isFinite(zone.remainingTicks) &&
      zone.remainingTicks > 0 &&
      Number.isFinite(zone.dps) &&
      zone.dps > 0 &&
      Number.isFinite(zone.radius) &&
      zone.radius > 0 &&
      Number.isFinite(zone.x) &&
      Number.isFinite(zone.y);
    zone.remainingTicks = zoneValid ? Math.max(0, Math.trunc(zone.remainingTicks) - 1) : 0;
    if (zone.remainingTicks > 0) {
      burnZones[zoneWrite] = zone;
      zoneWrite += 1;
    }
  }
  burnZones.length = zoneWrite;
}

function applyNonWeakeningSnare(
  asher: Asher,
  durationTicks: number,
  slowSpeedMult: number,
): void {
  const prevSnareTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  const nextDurationTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(durationTicks, 0, 0, 1_000_000)),
  );
  const nextMult = clamp(sanitizeFinite(slowSpeedMult, 1, 0.01, 1), 0.01, 1);
  const rawCurMult = asher.snareSpeedMult;
  const curMult =
    prevSnareTicks > 0 && rawCurMult !== undefined && Number.isFinite(rawCurMult) && rawCurMult > 0
      ? clamp(sanitizeFinite(rawCurMult, 1, 0.01, 1), 0.01, 1)
      : 1;
  asher.snareTicksLeft = Math.max(prevSnareTicks, nextDurationTicks);
  asher.snareSpeedMult = prevSnareTicks > 0 ? Math.min(curMult, nextMult) : nextMult;
}

function resolveProjectileImpact(
  state: SimState,
  asher: Asher,
  baseRawDamage: number,
  baseIsCrit: boolean,
  isDirectHit: boolean,
  bladeReturnMult = 1,
  _piercedCount = 0,
  isRicochetShot = false,
  _isHighThrottleShot = false,
  hitX?: number,
  hitY?: number,
  volleyId = 0,
  isReturningBladeReturn = false,
  isTerminalHit = false,
  gearshiftBonusCrit = 0,
  projCritMultApplied?: number,
  twinBeamHitX?: number,
  twinBeamHitY?: number,
  offspringPrimedCritMult = 0,
  coldBoreBakedDirect = 0,
  coldBorePierceInfo?: ColdBorePierceCapInfo,
): void {
  let dmg = baseRawDamage;
  let crit = baseIsCrit;
  let appliedCritMult =
    crit &&
    projCritMultApplied !== undefined &&
    Number.isFinite(projCritMultApplied) &&
    projCritMultApplied > 1
      ? projCritMultApplied
      : 0;

  if (isDirectHit) {
    dmg *= projTickModsScratch.snareDirectDamageMult;
    if (
      projTickModsScratch.healthyMult !== 1 &&
      asher.maxHp > 0 &&
      asher.hp / asher.maxHp > projTickModsScratch.healthyThreshold
    ) {
      dmg *= projTickModsScratch.healthyMult;
    }
  }

  // #31 破壳穿芯弹: Tier 0/1 unpierced shots deal full 1.00x to unshielded mobs (no bypass/shred);
  // only when casing bypass stance is active (Tier 2/3 or pierced >= 1) do non-ricochet main hits
  // targeting unshielded, non-armored, low-hardness, non-Boss ashers take 0.90x direct damage
  // (#05 ricochet excluded; heavy-hardness brutes like #12 kiln-ram and broken-shield elites like #11 cinder-brood are exempt)
  const em = state.expansionMods;
  const casingConditionActive = _isHighThrottleShot === true || _piercedCount >= 1;
  if (em !== undefined && em.hasCasingBypass === true && !isRicochetShot && casingConditionActive) {
    const targetProtected =
      asher.shield > 0 ||
      asher.maxShield > 0 ||
      asher.armor > 0 ||
      asher.isBoss ||
      asher.archetype === 'armored' ||
      (asher.baseHardness ?? asher.hardness) >= 0.7;
    if (!targetProtected) {
      dmg *= sanitizeFinite(em.casingUnshieldedDamageMult ?? 0.84, 0.84, 0.05, 10);
    }
  }
  if (hitX !== undefined && hitY !== undefined) {
    dmg *= computeResonanceDirectDamageMult(
      state,
      hitX,
      hitY,
      volleyId,
      isRicochetShot,
      isReturningBladeReturn,
    );
  }
  const filamentCheckX = twinBeamHitX ?? hitX;
  const filamentCheckY = twinBeamHitY ?? hitY;
  if (filamentCheckX !== undefined && filamentCheckY !== undefined) {
    dmg *= computeTwinBeamSameSpotDamageMultExpansion(
      state,
      filamentCheckX,
      filamentCheckY,
      volleyId,
      isRicochetShot,
      isReturningBladeReturn,
    );
  }

  // [R92-1] Unified #07 cold-bore joint direct cap across hit-time cards (#12/#28/#30/#32)
  // while keeping solo cards, warm shots, Target 1, near-range penalty, and native ramp bit-exact.
  const rawVacMult = computeVacuumBossDamageMult(state, asher, isRicochetShot, _piercedCount);
  let rawFarMult = 1;
  let nearRangeMult = 1;
  let inLongRangeFarZone = false;
  if (projTickModsScratch.longRangeActive) {
    const lrDx = asher.x - state.turret.x;
    const lrDy = asher.y - state.turret.y;
    const distRoad = Math.sqrt(lrDx * lrDx + lrDy * lrDy) / ROAD_TO_WORLD_SCALE;
    if (distRoad > projTickModsScratch.longRangeFarThreshold) {
      inLongRangeFarZone = true;
      rawFarMult = projTickModsScratch.longRangeFarDamageMult;
    } else if (distRoad < projTickModsScratch.longRangeNearThreshold) {
      nearRangeMult = projTickModsScratch.longRangeNearDamageMult;
    }
  }
  const safeBakedColdDirect =
    !isRicochetShot && Number.isFinite(coldBoreBakedDirect) && coldBoreBakedDirect > 0
      ? sanitizeFinite(coldBoreBakedDirect, 0, 0, 100)
      : 0;
  const skewerBoost =
    coldBorePierceInfo !== undefined && coldBorePierceInfo.skewerMult > 1
      ? coldBorePierceInfo.skewerMult
      : 1;
  const chokeBoost =
    coldBorePierceInfo !== undefined && coldBorePierceInfo.chokeMult > 1
      ? coldBorePierceInfo.chokeMult
      : 1;
  const vacBoost = rawVacMult > 1 ? rawVacMult : 1;
  const farBoost = rawFarMult > 1 ? rawFarMult : 1;
  const hasAnyColdBoreHitBoost =
    skewerBoost > 1 || chokeBoost > 1 || vacBoost > 1 || farBoost > 1;
  let effectiveColdBoreDirectOnHit = 0;

  if (safeBakedColdDirect > 0 && hasAnyColdBoreHitBoost) {
    const appliedBeforeImpact =
      coldBorePierceInfo !== undefined && coldBorePierceInfo.appliedJointMult > 0
        ? coldBorePierceInfo.appliedJointMult
        : safeBakedColdDirect;
    const uncappedTotalJoint =
      safeBakedColdDirect * skewerBoost * chokeBoost * vacBoost * farBoost;
    let effectiveTotalJoint = uncappedTotalJoint;
    if (safeBakedColdDirect > 1) {
      const soloColdDirect = sanitizeFinite(state.cardMods.coldBoreColdDamageMult, 1, 0, 100);
      const jointDirectCap = Math.max(
        MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
        safeBakedColdDirect,
        soloColdDirect,
        skewerBoost,
        chokeBoost,
        vacBoost,
        farBoost,
      );
      if (effectiveTotalJoint > jointDirectCap) {
        effectiveTotalJoint = jointDirectCap;
      }
    }
    if (appliedBeforeImpact > 0) {
      dmg *= effectiveTotalJoint / appliedBeforeImpact;
    }
    if (rawVacMult < 1) {
      dmg *= rawVacMult;
    }
    if (rawFarMult < 1) {
      dmg *= rawFarMult;
    }
    if (nearRangeMult !== 1) {
      dmg *= nearRangeMult;
    }
    effectiveColdBoreDirectOnHit = effectiveTotalJoint;
  } else {
    dmg *= rawVacMult;
    if (inLongRangeFarZone) {
      dmg *= rawFarMult;
    } else if (nearRangeMult !== 1) {
      dmg *= nearRangeMult;
    }
  }

  if (em !== undefined && !isRicochetShot) {
    if (em.hasSlagContagion === true && !hasActiveNegativeStatusExpansion(state, asher)) {
      dmg *= sanitizeFinite(em.slagContagionCleanTargetMult ?? 0.85, 0.85, 0.05, 10);
    }
    if (
      em.hasShredResonance === true &&
      !asher.isBoss &&
      asher.shield <= 0 &&
      computeEffectiveHardness(asher) < clamp(sanitizeFinite(em.shredResonanceMinHardness ?? 0.4, 0.4, 0, 1), 0, 1) - 1e-9
    ) {
      dmg *= sanitizeFinite(em.shredResonanceSoftTargetMult ?? 0.88, 0.88, 0.05, 10);
    }
  }

  if (projTickModsScratch.snareActive) {
    applyNonWeakeningSnare(
      asher,
      projTickModsScratch.snareDurationTicks,
      projTickModsScratch.snareSlowSpeedMult,
    );
  }

  // [R94-3] Single-hit #19 offspring-kill primed crit (center-pellet & first-hit only),
  // subject to #33 Terminal Execution's 50% non-terminal crit halving tax.
  const critZeroedOnImpact =
    em?.hasCapacitorStrike === true ||
    (em?.hasWeldDroneBay === true && (em.weldCritChanceOverride ?? 0) <= 0);
  if (
    !crit &&
    !isRicochetShot &&
    !critZeroedOnImpact &&
    Number.isFinite(offspringPrimedCritMult) &&
    offspringPrimedCritMult > 0
  ) {
    const primedAllowed =
      em?.hasTerminalExecution === true && !isTerminalHit
        ? nextFloat(state) < 0.5
        : true;
    if (primedAllowed) {
      crit = true;
      appliedCritMult = Math.max(1, offspringPrimedCritMult);
      dmg *= appliedCritMult;
    }
  }

  if (
    inLongRangeFarZone &&
    !crit &&
    projTickModsScratch.longRangeFarCritBonus > 0 &&
    !critZeroedOnImpact
  ) {
    fillEffectiveCritStats(state);
    const projGearshiftCrit = clamp(sanitizeFinite(gearshiftBonusCrit, 0, 0, 1), 0, 1);
    const baseCrit = clamp(critStatsScratch.critChance + projGearshiftCrit, 0, 1);
    let farCritCondChance: number;
    if (em?.hasTerminalExecution === true) {
      const effBaseCrit = baseCrit * 0.5;
      const remainingBonus = Math.max(0, 0.5 - effBaseCrit);
      const effFarBonus = Math.min(remainingBonus, projTickModsScratch.longRangeFarCritBonus * 0.5);
      farCritCondChance =
        effBaseCrit >= 1 ? 0 : clamp(effFarBonus / (1 - effBaseCrit), 0, 1);
    } else {
      farCritCondChance =
        baseCrit >= 1
          ? 0
          : clamp(projTickModsScratch.longRangeFarCritBonus / (1 - baseCrit), 0, 1);
    }
    if (farCritCondChance > 0 && nextFloat(state) < farCritCondChance) {
      crit = true;
      appliedCritMult = critStatsScratch.critMultiplier;
      dmg *= appliedCritMult;
    }
  }

  if (em?.hasTerminalExecution === true && !isRicochetShot && isTerminalHit) {
    dmg *= sanitizeFinite(em.terminalDamageMult ?? 1.35, 1.35, 0.1, 10);
    if (em.terminalGuaranteedCrit !== false && !crit && !critZeroedOnImpact) {
      fillEffectiveCritStats(state);
      crit = true;
      appliedCritMult = critStatsScratch.critMultiplier;
      dmg *= appliedCritMult;
    }
  }

  let softCapCritMult = 1;
  if (crit) {
    if (appliedCritMult > 1) {
      softCapCritMult = appliedCritMult;
    } else {
      fillEffectiveCritStats(state);
      softCapCritMult = critStatsScratch.critMultiplier;
      appliedCritMult = softCapCritMult;
    }
  }
  dmg = applyExpansionConditionalDamageSoftCap(
    state,
    asher,
    dmg,
    crit,
    softCapCritMult,
    bladeReturnMult,
  );

  projHitOutcomeScratch.rawDamage = dmg;
  projHitOutcomeScratch.isCrit = crit;
  projHitOutcomeScratch.critMultApplied = crit ? softCapCritMult : 1;
  projHitOutcomeScratch.coldBoreEffectiveDirectMult = effectiveColdBoreDirectOnHit;
}

function applyProjectileHitDamage(
  state: SimState,
  asher: Asher,
  armorShred: number,
  hitX: number,
  hitY: number,
  angle: number,
  piercedCount: number,
  events: SimEvent[],
  damageSource?: ExpansionDamageSource,
  isRicochetShot?: boolean,
  isHighThrottleShot?: boolean,
  armorShredMult?: number,
  volleyId?: number,
  killingProjectile?: Projectile,
  coldBoreShieldDamageMult?: number,
  oddShieldDamageMult?: number,
  cumulativePiercedCount?: number,
  coldBoreArmorShredBaked?: number,
): void {
  const app = damageAppScratch[0]!;
  app.rawDamage = projHitOutcomeScratch.rawDamage;
  app.armorShred = armorShred;
  app.hitX = hitX;
  app.hitY = hitY;
  app.angle = angle;
  app.isCrit = projHitOutcomeScratch.isCrit;
  app.piercedCount = piercedCount;
  app.cumulativePiercedCount = cumulativePiercedCount;
  app.shrapnelDepth = damageSource === 'deployable_shot' ? 1 : undefined;
  app.fromOverheatBlast = undefined;
  app.isDot = undefined;
  app.isCounterSalvo = undefined;
  app.damageSource = damageSource;
  app.isRicochetShot = isRicochetShot;
  app.isHighThrottleShot = isHighThrottleShot;
  app.armorShredMult = armorShredMult;
  app.volleyId = volleyId;
  app.critMultApplied =
    projHitOutcomeScratch.isCrit && projHitOutcomeScratch.critMultApplied > 1
      ? projHitOutcomeScratch.critMultApplied
      : undefined;
  app.coldBoreArmorShredBaked =
    coldBoreArmorShredBaked !== undefined &&
    Number.isFinite(coldBoreArmorShredBaked) &&
    coldBoreArmorShredBaked > 0
      ? coldBoreArmorShredBaked
      : undefined;
  let effColdShieldMult =
    coldBoreShieldDamageMult !== undefined &&
    Number.isFinite(coldBoreShieldDamageMult) &&
    coldBoreShieldDamageMult > 1
      ? sanitizeFinite(coldBoreShieldDamageMult, 1, 1, 1.6)
      : 1;
  let effOddShieldMult =
    oddShieldDamageMult !== undefined &&
    Number.isFinite(oddShieldDamageMult) &&
    oddShieldDamageMult > 1
      ? sanitizeFinite(oddShieldDamageMult, 1, 1, 1.6)
      : 1;
  const effectiveDirectOnHit = projHitOutcomeScratch.coldBoreEffectiveDirectMult;
  if (
    (effColdShieldMult > 1 || effOddShieldMult > 1) &&
    effectiveDirectOnHit > 0 &&
    isRicochetShot !== true
  ) {
    const rawSoloColdShield = sanitizeFinite(
      state.cardMods.coldBoreColdShieldDamageMult ?? 1,
      1,
      1,
      1.6,
    );
    if (effColdShieldMult > 1 || (effOddShieldMult > 1 && rawSoloColdShield > 1)) {
      const soloColdDirect = sanitizeFinite(state.cardMods.coldBoreColdDamageMult, 1, 0, 100);
      const soloColdTotalShieldMult = soloColdDirect * rawSoloColdShield;
      const jointTotalShieldCap = Math.max(
        MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
        soloColdTotalShieldMult,
      );
      if (
        effColdShieldMult > 1 &&
        effectiveDirectOnHit * effColdShieldMult > jointTotalShieldCap
      ) {
        effColdShieldMult = clamp(jointTotalShieldCap / effectiveDirectOnHit, 1, 1.6);
      }
      if (effOddShieldMult > 1 && (rawSoloColdShield > 1 || effColdShieldMult > 1)) {
        const polarityOddDmgMult = sanitizeFinite(state.cardMods.oddDamageMult, 1, 0, 100);
        const tripleTotalShieldCap = Math.max(
          MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
          soloColdTotalShieldMult,
        );
        const effTripleDmgMult = effectiveDirectOnHit * polarityOddDmgMult;
        const currentCardShieldMult = Math.min(
          MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
          effColdShieldMult * effOddShieldMult,
        );
        if (
          effTripleDmgMult > 0 &&
          effTripleDmgMult * currentCardShieldMult > tripleTotalShieldCap
        ) {
          const targetCardShieldMult = tripleTotalShieldCap / effTripleDmgMult;
          if (targetCardShieldMult >= effOddShieldMult) {
            effColdShieldMult = clamp(targetCardShieldMult / effOddShieldMult, 1, 1.6);
          } else {
            effColdShieldMult = 1;
            effOddShieldMult = clamp(targetCardShieldMult, 1, 1.6);
          }
        }
      }
    }
  }
  app.coldBoreShieldDamageMult = effColdShieldMult > 1 ? effColdShieldMult : undefined;
  app.oddShieldDamageMult = effOddShieldMult > 1 ? effOddShieldMult : undefined;
  projHitAppliedScratch.appliedDamage = 0;
  projHitAppliedScratch.clampedOrBlocked = false;
  projHitAppliedScratch.effectiveArmorShred = 0;
  projHitAppliedScratch.shieldBeforeHit = 0;
  projHitAppliedScratch.hardnessAtHit = 0;
  projHitAppliedScratch.critMultApplied = app.critMultApplied;
  applyDamageToAsher(state, asher, app, events, projHitAppliedScratch, killingProjectile);
}

const LONG_RANGE_FAR_PIERCE_BONUS_MAX = 2;

function canProjectileTriggerTerminalExecution(proj: Projectile): boolean {
  const execsUsed = Math.max(
    0,
    Math.trunc(sanitizeFinite(proj.terminalExecutionsUsed ?? 0, 0, 0, 100)),
  );
  const refundsUsed = Math.max(
    0,
    Math.trunc(sanitizeFinite(proj.terminalRefundsUsed ?? 0, 0, 0, 100)),
  );
  return execsUsed < 1 + refundsUsed;
}

function recordProjectileTerminalExecution(proj: Projectile): void {
  const execsUsed = Math.max(
    0,
    Math.trunc(sanitizeFinite(proj.terminalExecutionsUsed ?? 0, 0, 0, 100)),
  );
  proj.terminalExecutionsUsed = execsUsed + 1;
}

function sanitizeFarPierceBonus(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return 0;
  }
  const floored = Math.floor(raw);
  if (floored <= 0) {
    return 0;
  }
  return floored > LONG_RANGE_FAR_PIERCE_BONUS_MAX ? LONG_RANGE_FAR_PIERCE_BONUS_MAX : floored;
}

function populateProjectileTickMods(state: SimState): void {
  const cm = state.cardMods;
  const snareSlowSpeedMult = clamp(sanitizeFinite(cm.snareSlowSpeedMult, 1, 0.01, 1), 0.01, 1);
  const snareDurationTicks = Math.max(
    0,
    Math.round(sanitizeFinite(cm.snareDurationSec, 0, 0, 1_000) * TICK_RATE),
  );
  const longRangeFarDamageMult = sanitizeFinite(cm.longRangeFarDamageMult, 1, 0, 100);
  const longRangeFarCritBonus = clamp(sanitizeFinite(cm.longRangeFarCritBonus, 0, 0, 1), 0, 1);
  const longRangeFarPierceBonus = sanitizeFarPierceBonus(cm.longRangeFarPierceBonus);
  const longRangeNearDamageMult = sanitizeFinite(cm.longRangeNearDamageMult, 1, 0, 100);

  projTickModsScratch.snareDirectDamageMult = sanitizeFinite(cm.snareDirectDamageMult, 1, 0, 100);
  projTickModsScratch.healthyThreshold = clamp(
    sanitizeFinite(cm.corpseHealthyThreshold, 1, 0, 1),
    0,
    1,
  );
  projTickModsScratch.healthyMult = sanitizeFinite(cm.corpseHealthyDamageMult, 1, 0, 100);
  projTickModsScratch.snareActive = snareDurationTicks > 0 && snareSlowSpeedMult < 1;
  projTickModsScratch.snareDurationTicks = snareDurationTicks;
  projTickModsScratch.snareSlowSpeedMult = snareSlowSpeedMult;
  projTickModsScratch.longRangeActive =
    longRangeFarDamageMult !== 1 || longRangeFarCritBonus > 0 || longRangeNearDamageMult !== 1;
  projTickModsScratch.longRangeFarThreshold = sanitizeFinite(
    cm.longRangeFarThreshold,
    0,
    0,
    10_000,
  );
  projTickModsScratch.longRangeFarDamageMult = longRangeFarDamageMult;
  projTickModsScratch.longRangeFarCritBonus = longRangeFarCritBonus;
  projTickModsScratch.longRangeFarPierceBonus = longRangeFarPierceBonus;
  projTickModsScratch.longRangeNearThreshold = sanitizeFinite(
    cm.longRangeNearThreshold,
    0,
    0,
    10_000,
  );
  projTickModsScratch.longRangeNearDamageMult = longRangeNearDamageMult;
}

// Dedicated small helper so V8 Maglev always inlines gridCellX/gridCellY without HeapNumber boxing.
function buildProjectileSpatialGrid(
  ashers: readonly Asher[],
  currentTick: number,
  checkBossEntering = true,
): void {
  const len = ashers.length;
  let engageable = 0;
  let maxRadius = 0;
  let shielded = 0;
  let shieldedBosses = 0;
  let hasNonStandardRadius = false;
  if (len > 0) {
    ensureGridCapacity(len);
    gridHead.fill(-1);
    for (let j = len - 1; j >= 0; j -= 1) {
      const asher = ashers[j]!;
      const r = asher.radius;
      if (!(r >= 0 && r <= 10_000)) {
        hasNonStandardRadius = true;
      }
      if (
        asher.hp <= 0 ||
        (checkBossEntering
          ? isAsherProtectedFromDamage(asher, currentTick)
          : (asher.phaseTransitionTicks ?? 0) > 0 ||
            isOffspringInSpawnGrace(asher, currentTick) ||
            isSameTickOffspringId(asher.id)) ||
        asher.y + r <= TOP_ENGAGE_Y
      ) {
        continue;
      }
      if (r > maxRadius) {
        maxRadius = r;
      }
      if (asher.shield > 0) {
        shielded += 1;
        if (checkBossEntering && asher.isBoss) {
          shieldedBosses += 1;
        }
      }
      const cell = gridCellY(asher.y) * GRID_COLS + gridCellX(asher.x);
      gridNext[j] = gridHead[cell]!;
      gridHead[cell] = j;
      engageable += 1;
    }
  }
  projGridStateScratch.engageableCount = engageable;
  projGridStateScratch.maxAsherRadius = maxRadius;
  projGridStateScratch.gridIndexedLen = len;
  projGridStateScratch.shieldedCount = shielded;
  projGridStateScratch.shieldedBossCount = shieldedBosses;
  projGridStateScratch.hasNonStandardRadius = hasNonStandardRadius;
  projGridDisplaced = false;
}

function syncProjectileGridAdditions(
  ashers: readonly Asher[],
  events: readonly SimEvent[],
  currentTick: number,
): boolean {
  // Re-bin in-place if a mid-tick displacement (charge_interrupt, boss_phase_change recoil,
  // or immediate expansion knockback) moved existing ashers across 64px spatial grid cells.
  let displacedExisting = projGridDisplaced;
  let cursor = projGridStateScratch.gridEventCursor;
  const evLen = events.length;
  if (
    stepRuleBossesState !== null &&
    stepRuleBossesState === projGridState &&
    stepBossesScratch.length === 0
  ) {
    cursor = evLen;
  } else {
    while (cursor < evLen) {
      const ev = events[cursor]!;
      cursor += 1;
      if (
        (ev.type === 'boss_ability' &&
          ev.abilityKind === 'charge_interrupt' &&
          ev.phase === 'trigger') ||
        ev.type === 'boss_phase_change'
      ) {
        displacedExisting = true;
      }
    }
  }
  projGridStateScratch.gridEventCursor = cursor;
  if (displacedExisting) {
    buildProjectileSpatialGrid(ashers, currentTick, true);
    return true;
  }
  const indexedLen = projGridStateScratch.gridIndexedLen;
  const len = ashers.length;
  if (len <= indexedLen) {
    return false;
  }
  ensureGridCapacity(len);
  let maxRadius = projGridStateScratch.maxAsherRadius;
  let engageable = projGridStateScratch.engageableCount;
  let shielded = projGridStateScratch.shieldedCount;
  let shieldedBosses = projGridStateScratch.shieldedBossCount;
  let hasNonStandardRadius = projGridStateScratch.hasNonStandardRadius;
  for (let j = indexedLen; j < len; j += 1) {
    const asher = ashers[j]!;
    const r = asher.radius;
    if (!(r >= 0 && r <= 10_000)) {
      hasNonStandardRadius = true;
    }
    if (
      asher.hp <= 0 ||
      isAsherProtectedFromDamage(asher, currentTick) ||
      asher.y + r <= TOP_ENGAGE_Y
    ) {
      continue;
    }
    if (r > maxRadius) {
      maxRadius = r;
    }
    if (asher.shield > 0) {
      shielded += 1;
      if (asher.isBoss) {
        shieldedBosses += 1;
      }
    }
    const cell = gridCellY(asher.y) * GRID_COLS + gridCellX(asher.x);
    gridNext[j] = gridHead[cell]!;
    gridHead[cell] = j;
    engageable += 1;
  }
  projGridStateScratch.maxAsherRadius = maxRadius;
  projGridStateScratch.engageableCount = engageable;
  projGridStateScratch.gridIndexedLen = len;
  projGridStateScratch.shieldedCount = shielded;
  projGridStateScratch.shieldedBossCount = shieldedBosses;
  projGridStateScratch.hasNonStandardRadius = hasNonStandardRadius;
  return false;
}

function queueProjectileKnockback(
  asher: Asher,
  rawKnockback: number,
  currentTick: number,
  defenseLineY: number,
  lateralShift = 0,
): void {
  if (
    !(rawKnockback > 0) ||
    asher.hp <= 0 ||
    isAsherProtectedFromDamage(asher, currentTick) ||
    isHeatRangedChargingBraced(asher, defenseLineY) ||
    isBossLungeSurging(asher)
  ) {
    return;
  }
  const kbResist = resolveEffectiveKnockbackResist(asher);
  const effectivePush = rawKnockback * (1 - kbResist);
  if (!(effectivePush > 0)) {
    return;
  }
  const effectiveLateral = lateralShift * (1 - kbResist);
  const asherId = asher.id;
  let existing: ProjKnockbackEntry | undefined;
  if (projKnockbackUsingMap) {
    existing = projKnockbackMapScratch.get(asherId);
  } else {
    for (let k = 0; k < projKnockbackCount; k += 1) {
      const cand = projKnockbackEntryPool[k]!;
      if (cand.asher.id === asherId) {
        existing = cand;
        break;
      }
    }
  }
  if (existing !== undefined) {
    existing.push += effectivePush;
    existing.lateralShift += effectiveLateral;
  } else {
    let entry = projKnockbackEntryPool[projKnockbackCount];
    if (entry === undefined) {
      entry = {
        asher,
        originalY: asher.y,
        push: effectivePush,
        lateralShift: effectiveLateral,
        desiredX: undefined,
      };
      projKnockbackEntryPool[projKnockbackCount] = entry;
    } else {
      entry.asher = asher;
      entry.originalY = asher.y;
      entry.push = effectivePush;
      entry.lateralShift = effectiveLateral;
      entry.desiredX = undefined;
    }
    projKnockbackCount += 1;
    if (projKnockbackUsingMap) {
      projKnockbackMapScratch.set(asherId, entry);
    } else if (projKnockbackCount > PROJ_KB_LINEAR_THRESHOLD) {
      projKnockbackUsingMap = true;
      for (let k = 0; k < projKnockbackCount; k += 1) {
        const pooled = projKnockbackEntryPool[k]!;
        projKnockbackMapScratch.set(pooled.asher.id, pooled);
      }
    }
  }
}

function hasQueuedProjKnockback(asherId: number): boolean {
  if (projKnockbackUsingMap) {
    return projKnockbackMapScratch.has(asherId);
  }
  for (let k = 0; k < projKnockbackCount; k += 1) {
    if (projKnockbackEntryPool[k]!.asher.id === asherId) {
      return true;
    }
  }
  return false;
}

function collectSweptProjectileCandidates(
  ashers: readonly Asher[],
  proj: Projectile,
  currentTick: number,
): number {
  sweptCandidateCount = 0;
  if (projGridStateScratch.engageableCount <= 0) {
    return 0;
  }
  const candidates = sweptCandidatesScratch;
  let count = 0;
  const pad = proj.radius + projGridStateScratch.maxAsherRadius;
  const segMinX = proj.prevX < proj.x ? proj.prevX : proj.x;
  const segMaxX = proj.prevX > proj.x ? proj.prevX : proj.x;
  const segMinY = proj.prevY < proj.y ? proj.prevY : proj.y;
  const segMaxY = proj.prevY > proj.y ? proj.prevY : proj.y;
  const cMinX = gridCellX(segMinX - pad);
  const cMaxX = gridCellX(segMaxX + pad);
  const cMinY = gridCellY(segMinY - pad);
  const cMaxY = gridCellY(segMaxY + pad);

  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let idx = gridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const asher = ashers[idx]!;
        if (
          asher.hp > 0 &&
          !isAsherProtectedFromDamage(asher, currentTick) &&
          !hasHitId(proj.hitIds, asher.id) &&
          !isFissionExempt(proj, asher.id)
        ) {
          const combinedR = proj.radius + asher.radius;
          if (
            asher.x + combinedR >= segMinX &&
            asher.x - combinedR <= segMaxX &&
            asher.y + combinedR >= segMinY &&
            asher.y - combinedR <= segMaxY &&
            testSweptSegmentCircleInto(
              proj.prevX,
              proj.prevY,
              proj.x,
              proj.y,
              asher.x,
              asher.y,
              combinedR,
              sweptHitScratch,
            )
          ) {
            const startDx = asher.x - proj.prevX;
            const startDy = asher.y - proj.prevY;
            let slot = sweptCandidatePool[count];
            if (slot === undefined) {
              slot = {
                asher,
                tHit: sweptHitScratch.tHit,
                distSqFromStart: startDx * startDx + startDy * startDy,
                hitX: sweptHitScratch.hitX,
                hitY: sweptHitScratch.hitY,
              };
              sweptCandidatePool[count] = slot;
            } else {
              slot.asher = asher;
              slot.tHit = sweptHitScratch.tHit;
              slot.distSqFromStart = startDx * startDx + startDy * startDy;
              slot.hitX = sweptHitScratch.hitX;
              slot.hitY = sweptHitScratch.hitY;
            }
            candidates[count] = slot;
            count += 1;
            if (count > sweptCandidatePoolPeak) {
              sweptCandidatePoolPeak = count;
            }
          }
        }
        idx = gridNext[idx]!;
      }
    }
  }

  sweptCandidateCount = count;
  if (count > 1) {
    sortSweptCandidates(candidates, 0, count);
  }
  return count;
}

// Bounded re-check cap for pre-hit deployable triggers (#56 arc_pylon + #57 slag_mine_stake)
// after mid-sweep candidate revalidation promotes a farther candidate along the same segment.
const MAX_PRE_HIT_REVALIDATE_PASSES = 8;

// Zero-allocation mid-sweep re-validation & deterministic re-sort when a prior hit triggers
// charge_interrupt pushback + [P0-1] clearance: compacts out targets now off the sweep segment
// and re-orders [startIndex .. end] by live (tHit, distSqFromStart, asher.id) so piercing never
// tunnels past a closer unit to hit a displaced target behind it.
function revalidateRemainingSweptCandidates(
  proj: Projectile,
  startIndex: number,
  currentTick: number,
): number {
  const candidates = sweptCandidatesScratch;
  const end = sweptCandidateCount;
  let write = startIndex;
  for (let idx = startIndex; idx < end; idx += 1) {
    const cand = candidates[idx]!;
    const target = cand.asher;
    if (
      target.hp <= 0 ||
      isAsherProtectedFromDamage(target, currentTick) ||
      target.y + target.radius <= TOP_ENGAGE_Y ||
      !testSweptSegmentCircleInto(
        proj.prevX,
        proj.prevY,
        proj.x,
        proj.y,
        target.x,
        target.y,
        proj.radius + target.radius,
        sweptHitScratch,
      )
    ) {
      continue;
    }
    const startDx = target.x - proj.prevX;
    const startDy = target.y - proj.prevY;
    cand.tHit = sweptHitScratch.tHit;
    cand.distSqFromStart = startDx * startDx + startDy * startDy;
    cand.hitX = sweptHitScratch.hitX;
    cand.hitY = sweptHitScratch.hitY;
    candidates[write] = cand;
    write += 1;
  }
  sweptCandidateCount = write;
  if (write - startIndex > 1) {
    sortSweptCandidates(candidates, startIndex, write);
  }
  return write;
}

const preHitDeployableScratch = {
  candCount: 0,
  stopSweep: false,
  consumed: false,
  pylonRelayed: false,
};

// [R152-1] Zero-GC spatial arbitration between #56 arc_pylon and #57 slag_mine_stake:
// returns true iff an armed #57 slag_mine_stake sits strictly earlier along the swept segment
// (or strictly closer inside a stationary hover circle) than any eligible non-empty #56 arc_pylon.
// Fast-paths to false whenever #57 cannot fire or on exact tie (tMine === tPylon), preserving
// 100% backward-compatible pylon-first order and zero overhead when #57 is absent.
function shouldCheckSlagMineBeforePylon(
  state: SimState,
  proj: Projectile,
  overrideCircleRadius: number | undefined,
  maxSegmentT: number | undefined,
  allowPylon: boolean,
): boolean {
  if (
    !allowPylon ||
    proj.hasDetonatedSlagMine === true ||
    state.expansionMods?.hasSlagMineStake !== true
  ) {
    return false;
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return false;
  }
  const tMine = peekEarliestProjectileSlagMineMetricExpansion(
    state,
    proj,
    overrideCircleRadius,
    maxSegmentT,
  );
  if (tMine === Number.POSITIVE_INFINITY) {
    return false;
  }
  const tPylon = peekEarliestProjectilePylonMetricExpansion(
    state,
    proj,
    overrideCircleRadius,
    maxSegmentT,
  );
  return tMine < tPylon - 1e-9;
}

// [R153-4] Zero-GC radial distSq spatial arbitration for delayed_mortar detonations between
// #56 arc_pylon and #57 slag_mine_stake. Returns true iff an armed #57 slag_mine_stake sits
// strictly closer to (tx, ty) than the closest eligible non-empty #56 arc_pylon.
// Fast-paths to false whenever #57 or #56 is inactive/unavailable/empty or on exact tie (pylon-first),
// preserving 100% backward-compatible #56 -> #36 -> #57 order and zero overhead without #57.
function shouldCheckMortarSlagMineBeforePylon(
  state: SimState,
  tx: number,
  ty: number,
  blastR: number,
): boolean {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasSlagMineStake !== true ||
    !((em.pylonGlobalRelayCooldownTicks ?? 0) <= 0)
  ) {
    return false;
  }
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return false;
  }
  const distSqMine = peekEarliestMortarSlagMineDistSqExpansion(state, tx, ty, blastR);
  if (distSqMine === Number.POSITIVE_INFINITY) {
    return false;
  }
  const distSqPylon = peekEarliestMortarPylonDistSqExpansion(state, tx, ty, blastR);
  return distSqPylon < Number.POSITIVE_INFINITY && distSqMine < distSqPylon - 1e-9;
}

// [R152-1] Zero-GC bounded pre-hit deployable recheck loop preserving both spatial tHit ordering
// (#56 vs #57) and immediate Core Slice AE R2 [AE-R1-1] candidate revalidation after any displacement.
function runPreHitDeployableRecheckLoop(
  state: SimState,
  proj: Projectile,
  events: SimEvent[],
  k: number,
  candCount: number,
  allowPylon: boolean,
): void {
  const candidates = sweptCandidatesScratch;
  preHitDeployableScratch.candCount = candCount;
  preHitDeployableScratch.stopSweep = false;
  preHitDeployableScratch.consumed = false;
  preHitDeployableScratch.pylonRelayed = false;
  let curCandCount = candCount;
  let candidate = candidates[k]!;
  let curAllowPylon = allowPylon;

  for (let recheck = 0; recheck < MAX_PRE_HIT_REVALIDATE_PASSES; recheck += 1) {
    if (shouldCheckSlagMineBeforePylon(state, proj, undefined, candidate.tHit, curAllowPylon)) {
      if (
        checkProjectileSlagMineDetonationExpansion(
          state,
          proj,
          events,
          PROJ_EXPANSION_CALLBACKS,
          undefined,
          candidate.tHit,
        ) === 'consumed'
      ) {
        projExpPendingCandidateRevalidate = false;
        preHitDeployableScratch.candCount = curCandCount;
        preHitDeployableScratch.stopSweep = true;
        preHitDeployableScratch.consumed = true;
        return;
      }
      if (projExpPendingCandidateRevalidate) {
        projExpPendingCandidateRevalidate = false;
        curCandCount = revalidateRemainingSweptCandidates(proj, k, state.tick);
        if (k >= curCandCount) {
          preHitDeployableScratch.candCount = curCandCount;
          preHitDeployableScratch.stopSweep = true;
          return;
        }
        candidate = candidates[k]!;
        continue;
      }
      if (curAllowPylon) {
        const pylonRes = checkProjectilePylonRelayExpansion(
          state,
          proj,
          events,
          PROJ_EXPANSION_CALLBACKS,
          undefined,
          candidate.tHit,
        );
        if (pylonRes === 'consumed') {
          projExpPendingCandidateRevalidate = false;
          preHitDeployableScratch.candCount = curCandCount;
          preHitDeployableScratch.stopSweep = true;
          preHitDeployableScratch.consumed = true;
          preHitDeployableScratch.pylonRelayed = true;
          return;
        }
        if (pylonRes === 'relayed') {
          preHitDeployableScratch.pylonRelayed = true;
          curAllowPylon = false;
        }
      }
      if (!projExpPendingCandidateRevalidate) {
        break;
      }
      projExpPendingCandidateRevalidate = false;
      curCandCount = revalidateRemainingSweptCandidates(proj, k, state.tick);
      if (k >= curCandCount) {
        preHitDeployableScratch.candCount = curCandCount;
        preHitDeployableScratch.stopSweep = true;
        return;
      }
      candidate = candidates[k]!;
    } else {
      if (curAllowPylon) {
        const pylonRes = checkProjectilePylonRelayExpansion(
          state,
          proj,
          events,
          PROJ_EXPANSION_CALLBACKS,
          undefined,
          candidate.tHit,
        );
        if (pylonRes === 'consumed') {
          projExpPendingCandidateRevalidate = false;
          preHitDeployableScratch.candCount = curCandCount;
          preHitDeployableScratch.stopSweep = true;
          preHitDeployableScratch.consumed = true;
          preHitDeployableScratch.pylonRelayed = true;
          return;
        }
        if (pylonRes === 'relayed') {
          preHitDeployableScratch.pylonRelayed = true;
          curAllowPylon = false;
        }
        if (projExpPendingCandidateRevalidate) {
          projExpPendingCandidateRevalidate = false;
          curCandCount = revalidateRemainingSweptCandidates(proj, k, state.tick);
          if (k >= curCandCount) {
            preHitDeployableScratch.candCount = curCandCount;
            preHitDeployableScratch.stopSweep = true;
            return;
          }
          candidate = candidates[k]!;
          continue;
        }
      }
      if (
        checkProjectileSlagMineDetonationExpansion(
          state,
          proj,
          events,
          PROJ_EXPANSION_CALLBACKS,
          undefined,
          candidate.tHit,
        ) === 'consumed'
      ) {
        projExpPendingCandidateRevalidate = false;
        preHitDeployableScratch.candCount = curCandCount;
        preHitDeployableScratch.stopSweep = true;
        preHitDeployableScratch.consumed = true;
        return;
      }
      if (!projExpPendingCandidateRevalidate) {
        break;
      }
      projExpPendingCandidateRevalidate = false;
      curCandCount = revalidateRemainingSweptCandidates(proj, k, state.tick);
      if (k >= curCandCount) {
        preHitDeployableScratch.candCount = curCandCount;
        preHitDeployableScratch.stopSweep = true;
        return;
      }
      candidate = candidates[k]!;
    }
  }
  preHitDeployableScratch.candCount = curCandCount;
}

// [R152-1] Zero-GC post-loop / hover spatial dispatch between #56 arc_pylon and #57 slag_mine_stake.
// Returns true iff the projectile was consumed by either deployable.
function runSpatiallyOrderedDeployablePass(
  state: SimState,
  proj: Projectile,
  events: SimEvent[],
  overrideCircleRadius: number | undefined,
  allowPylon: boolean,
): boolean {
  if (
    allowPylon &&
    shouldCheckSlagMineBeforePylon(state, proj, overrideCircleRadius, undefined, true)
  ) {
    if (
      checkProjectileSlagMineDetonationExpansion(
        state,
        proj,
        events,
        PROJ_EXPANSION_CALLBACKS,
        overrideCircleRadius,
      ) === 'consumed'
    ) {
      return true;
    }
    return (
      checkProjectilePylonRelayExpansion(
        state,
        proj,
        events,
        PROJ_EXPANSION_CALLBACKS,
        overrideCircleRadius,
      ) === 'consumed'
    );
  }
  if (allowPylon) {
    if (
      checkProjectilePylonRelayExpansion(
        state,
        proj,
        events,
        PROJ_EXPANSION_CALLBACKS,
        overrideCircleRadius,
      ) === 'consumed'
    ) {
      return true;
    }
  }
  return (
    checkProjectileSlagMineDetonationExpansion(
      state,
      proj,
      events,
      PROJ_EXPANSION_CALLBACKS,
      overrideCircleRadius,
    ) === 'consumed'
  );
}

function stepProjectilesAndDamage(state: SimState, events: SimEvent[]): void {
  const projectiles = state.projectiles;
  const projLen = projectiles.length;
  if (projLen === 0) {
    if (state.expansionMods?.hasTwinBeamFilament === true) {
      flushTwinBeamPendingVolleyIfReadyExpansion(state, events);
    }
    return;
  }

  const ashers = state.ashers;
  const asherLen = ashers.length;
  const acquiredAuras = asherLen > 0 ? collectActiveAuraEmitters(state) : false;
  const prevProjExpState = projExpStateScratch;
  const prevProjExpEvents = projExpEventsScratch;
  const prevProjExpAnyAsherKilled = projExpAnyAsherKilled;
  const prevProjExpPendingCandidateRevalidate = projExpPendingCandidateRevalidate;
  const prevProjExpActiveProjectile = projExpActiveProjectileScratch;
  const prevActiveProjExpansionCallbacks = activeProjExpansionCallbacks;
  projExpStateScratch = state;
  projExpEventsScratch = events;
  projExpAnyAsherKilled = false;
  projExpPendingCandidateRevalidate = false;
  projExpActiveProjectileScratch = undefined;
  activeProjExpansionCallbacks = PROJ_EXPANSION_CALLBACKS;
  try {
    return stepProjectilesAndDamageBody(state, events);
  } finally {
    projExpStateScratch = prevProjExpState;
    projExpEventsScratch = prevProjExpEvents;
    projExpAnyAsherKilled = prevProjExpAnyAsherKilled;
    projExpPendingCandidateRevalidate = prevProjExpPendingCandidateRevalidate;
    projExpActiveProjectileScratch = prevProjExpActiveProjectile;
    activeProjExpansionCallbacks = prevActiveProjExpansionCallbacks;
    ricochetVelScratch.target = null;
    for (let i = 0; i < pendingRicochetCount; i += 1) {
      pendingRicochetProjsScratch[i] = null as unknown as Projectile;
      pendingRicochetTargetsScratch[i] = null as unknown as Asher;
    }
    pendingRicochetCount = 0;
    for (let i = 0; i < spawnedRicochetCount; i += 1) {
      spawnedRicochetsScratch[i] = null as unknown as Projectile;
    }
    spawnedRicochetCount = 0;
    if (blastTargetsScratch.length > 0) {
      clearScratchArray(blastTargetsScratch);
    }
    if (mortarContagionKilledScratch.length > 0) {
      clearScratchArray(mortarContagionKilledScratch);
    }
    if (blastHitIdsScratch.length > 0) {
      clearScratchArray(blastHitIdsScratch);
    }
    if (childExcludeIdsScratch.length > 0) {
      clearScratchArray(childExcludeIdsScratch);
    }
    if (hoverTargetsScratch.length > 0) {
      clearScratchArray(hoverTargetsScratch);
    }
    resetSweptCandidatesScratch();
    resetProjKnockbackScratch();
    projGridActive = false;
    projGridState = null;
    projGridDisplaced = false;
    projGridStateScratch.engageableCount = 0;
    projGridStateScratch.maxAsherRadius = 0;
    projGridStateScratch.gridIndexedLen = 0;
    projGridStateScratch.gridEventCursor = 0;
    projGridStateScratch.shieldedCount = 0;
    projGridStateScratch.shieldedBossCount = 0;
    projGridStateScratch.hasNonStandardRadius = false;
    projHitOutcomeScratch.rawDamage = 0;
    projHitOutcomeScratch.isCrit = false;
    projHitOutcomeScratch.critMultApplied = 1;
    projHitOutcomeScratch.coldBoreEffectiveDirectMult = 0;
    projHitAppliedScratch.appliedDamage = 0;
    projHitAppliedScratch.clampedOrBlocked = false;
    projHitAppliedScratch.effectiveArmorShred = 0;
    projHitAppliedScratch.shieldBeforeHit = 0;
    projHitAppliedScratch.hardnessAtHit = 0;
    releaseActiveAuraEmitters(acquiredAuras);
  }
}

function stepProjectilesAndDamageBody(state: SimState, events: SimEvent[]): void {
  const projectiles = state.projectiles;
  const projLen = projectiles.length;
  const ashers = state.ashers;
  const minX = -PROJECTILE_DESPAWN_MARGIN;
  const maxX = state.world.width + PROJECTILE_DESPAWN_MARGIN;
  const minY = -8;
  const maxY = state.world.height + PROJECTILE_DESPAWN_MARGIN;
  const activeArmorShred = clamp(
    sanitizeFinite(state.cardMods.baseArmorShred, 0, 0, 1) +
      sanitizeFinite(state.cardMods.activeTideArmorShredBonus, 0, 0, 1),
    0,
    1,
  );
  const ricochetWorldRadius =
    sanitizeFinite(state.cardMods.ricochetSearchRadius, 0, 0, 10_000) *
    RICOCHET_SEARCH_SCALE;
  const ricochetMaxDistSq = ricochetWorldRadius * ricochetWorldRadius;
  const ricochetBouncedMult = sanitizeFinite(
    state.cardMods.ricochetBouncedDamageMult,
    1,
    0,
    100,
  );
  populateProjectileTickMods(state);

  // Build deterministic spatial grid over engageable, non-transitioning ashers once per tick
  projGridStateScratch.gridEventCursor = events.length;
  const checkBossEnteringForProjGrid =
    stepRuleBossesState !== state || stepBossesScratch.length > 0;
  buildProjectileSpatialGrid(ashers, state.tick, checkBossEnteringForProjGrid);
  projGridState = state;
  projGridActive = true;
  projGridDisplaced = false;

  const candidates = sweptCandidatesScratch;
  spawnedRicochetCount = 0;
  pendingRicochetCount = 0;
  let survivingWrite = 0;

  for (let i = 0; i < projLen; i += 1) {
    const proj = projectiles[i]!;
    projExpPendingCandidateRevalidate = false;
    projExpActiveProjectileScratch = proj.delivery === 'delayed_mortar' ? undefined : proj;

    // 1. Delayed mortar shell: flies over ashers without mid-flight collision, detonates on fuse expiry
    if (proj.delivery === 'delayed_mortar') {
      proj.prevX = proj.x;
      proj.prevY = proj.y;
      proj.lifeTicks += 1;

      const totalFuse = Math.max(1, Math.trunc(sanitizeFinite(proj.fuseTicks ?? 1, 1, 1, 3600)));
      const nextRem = Math.max(
        0,
        Math.trunc(sanitizeFinite(proj.fuseRemainingTicks ?? 1, 1, 0, 3600)) - 1,
      );
      proj.fuseRemainingTicks = nextRem;
      const progress = clamp((totalFuse - nextRem) / totalFuse, 0, 1);
      proj.mortarProgress = progress;

      const ox = proj.originX ?? state.turret.x;
      const oy = proj.originY ?? state.turret.y;
      const tx = proj.targetX ?? proj.x;
      const ty = proj.targetY ?? proj.y;
      proj.x = ox + (tx - ox) * progress;
      proj.y = oy + (ty - oy) * progress;

      if (nextRem > 0) {
        projectiles[survivingWrite] = proj;
        survivingWrite += 1;
        continue;
      }

      // Detonate mortar at (tx, ty)
      const blastR = sanitizeFinite(proj.blastRadius ?? 0, 0, 0, 10_000);
      const detDamage = sanitizeFinite(proj.damage, 0, 0, 1_000_000_000);
      const burnDurTicks = Math.max(
        0,
        Math.trunc(sanitizeFinite(proj.burnDurationTicks ?? 0, 0, 0, 100_000)),
      );
      const burnDps = sanitizeFinite(proj.burnDps ?? 0, 0, 0, 1_000_000);
      const projArmorShredMult = clamp(sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1), 0, 1);
      const detArmorShred = clamp(
        (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
          projArmorShredMult,
        0,
        1,
      );
      const detKnockback = sanitizeFinite(proj.knockback ?? 0, 0, 0, 10_000);

      clearScratchArray(blastTargetsScratch);
      if (projGridStateScratch.engageableCount > 0) {
        const blastPad = blastR + projGridStateScratch.maxAsherRadius;
        const cMinX = gridCellX(tx - blastPad);
        const cMaxX = gridCellX(tx + blastPad);
        const cMinY = gridCellY(ty - blastPad);
        const cMaxY = gridCellY(ty + blastPad);
        for (let cy = cMinY; cy <= cMaxY; cy += 1) {
          const rowOffset = cy * GRID_COLS;
          for (let cx = cMinX; cx <= cMaxX; cx += 1) {
            let idx = gridHead[rowOffset + cx]!;
            while (idx !== -1) {
              const a = ashers[idx]!;
              if (
                a.hp > 0 &&
                !isAsherProtectedFromDamage(a, state.tick) &&
                a.y + a.radius > TOP_ENGAGE_Y
              ) {
                const dx = a.x - tx;
                const dy = a.y - ty;
                const reach = blastR + a.radius;
                if (dx * dx + dy * dy <= reach * reach) {
                  blastTargetsScratch.push(a);
                }
              }
              idx = gridNext[idx]!;
            }
          }
        }
      }
      if (blastTargetsScratch.length > 1) {
        blastTargetsScratch.sort(compareAshersById);
      }

      let hitCount = 0;
      clearScratchArray(blastHitIdsScratch);
      const trackMortarContagion =
        state.expansionMods?.hasSlagContagion === true && state.phase === 'combat';
      if (trackMortarContagion) {
        clearScratchArray(mortarContagionKilledScratch);
      }
      let epicenterTarget: Asher | null = null;
      let epicenterDistSq = Number.POSITIVE_INFINITY;
      let epicenterPreHitX = 0;
      let epicenterPreHitY = 0;

      // [R76-3 / AJ-R1-1] Pre-compute single-source-of-truth primary hit target center (closest to blast center,
      // tie-broken by lowest id, excluding 0-damage Boss phase-gate floor targets) so #47 twin_beam_filament uses
      // the exact same pre-blast anchor for both same-spot damage penalty checks and post-blast filament recording.
      const isMortarRicochetShot = proj.isRicochetShot === true || proj.bouncedCount > 0;
      const trackMortarFilament =
        state.expansionMods?.hasTwinBeamFilament === true &&
        state.phase === 'combat' &&
        !isMortarRicochetShot;
      let preBestTarget: Asher | null = null;
      let mortarTwinBeamCheckX = tx;
      let mortarTwinBeamCheckY = ty;
      if (trackMortarFilament && blastTargetsScratch.length > 0) {
        let preBestDistSq = Number.POSITIVE_INFINITY;
        for (let m = 0; m < blastTargetsScratch.length; m += 1) {
          const cand = blastTargetsScratch[m]!;
          if (
            cand.hp <= 0 ||
            isAsherProtectedFromDamage(cand, state.tick) ||
            isTidebringerAtPhaseGateFloor(cand)
          ) {
            continue;
          }
          const cdx = cand.x - tx;
          const cdy = cand.y - ty;
          const cDistSq = cdx * cdx + cdy * cdy;
          const cReach = blastR + cand.radius;
          if (cDistSq > cReach * cReach + 1e-6) {
            continue;
          }
          if (
            cDistSq < preBestDistSq ||
            (cDistSq === preBestDistSq && preBestTarget !== null && cand.id < preBestTarget.id)
          ) {
            preBestDistSq = cDistSq;
            preBestTarget = cand;
            mortarTwinBeamCheckX = cand.x;
            mortarTwinBeamCheckY = cand.y;
          }
        }
      }
      let anyPositiveMortarFilamentHit = false;
      // [R94-3] Single-hit #19 primed crit on delayed_mortar applies ONLY to the closest
      // primary target in the blast radius (tie-broken by lowest asher.id).
      const pendingMortarPrimedMult =
        !isMortarRicochetShot &&
        proj.offspringPrimedCritMult !== undefined &&
        Number.isFinite(proj.offspringPrimedCritMult) &&
        proj.offspringPrimedCritMult > 0
          ? Math.max(1, proj.offspringPrimedCritMult)
          : 0;
      let mortarPrimedTargetId = -1;
      let mortarPrimeRemainingMult = pendingMortarPrimedMult;
      if (pendingMortarPrimedMult > 0 && blastTargetsScratch.length > 0) {
        let bestPrimedDistSq = Number.POSITIVE_INFINITY;
        for (let m = 0; m < blastTargetsScratch.length; m += 1) {
          const cand = blastTargetsScratch[m]!;
          if (
            cand.hp <= 0 ||
            isAsherProtectedFromDamage(cand, state.tick) ||
            isTidebringerAtPhaseGateFloor(cand)
          ) {
            continue;
          }
          const cdx = cand.x - tx;
          const cdy = cand.y - ty;
          const cDistSq = cdx * cdx + cdy * cdy;
          const cReach = blastR + cand.radius;
          if (cDistSq > cReach * cReach + 1e-6) {
            continue;
          }
          if (
            cDistSq < bestPrimedDistSq ||
            (cDistSq === bestPrimedDistSq &&
              (mortarPrimedTargetId < 0 || cand.id < mortarPrimedTargetId))
          ) {
            bestPrimedDistSq = cDistSq;
            mortarPrimedTargetId = cand.id;
          }
        }
        proj.offspringPrimedCritMult = undefined;
      }
      const mortarBakedColdDirect =
        !isMortarRicochetShot &&
        proj.coldBoreJointDirectMult !== undefined &&
        Number.isFinite(proj.coldBoreJointDirectMult) &&
        proj.coldBoreJointDirectMult > 0
          ? proj.coldBoreJointDirectMult
          : 0;

      for (let m = 0; m < blastTargetsScratch.length; m += 1) {
        const asher = blastTargetsScratch[m]!;
        if (asher.hp <= 0 || isAsherProtectedFromDamage(asher, state.tick)) {
          if (mortarPrimeRemainingMult > 0 && asher.id === mortarPrimedTargetId) {
            mortarPrimedTargetId = -1;
            let fallbackDistSq = Number.POSITIVE_INFINITY;
            for (let k = m + 1; k < blastTargetsScratch.length; k += 1) {
              const fb = blastTargetsScratch[k]!;
              if (
                fb.hp <= 0 ||
                isAsherProtectedFromDamage(fb, state.tick) ||
                isTidebringerAtPhaseGateFloor(fb)
              ) {
                continue;
              }
              const fdx = fb.x - tx;
              const fdy = fb.y - ty;
              const fdSq = fdx * fdx + fdy * fdy;
              const fReach = blastR + fb.radius;
              if (fdSq > fReach * fReach + 1e-6) {
                continue;
              }
              if (
                fdSq < fallbackDistSq ||
                (fdSq === fallbackDistSq &&
                  (mortarPrimedTargetId < 0 || fb.id < mortarPrimedTargetId))
              ) {
                fallbackDistSq = fdSq;
                mortarPrimedTargetId = fb.id;
              }
            }
          }
          continue;
        }
        const dx = asher.x - tx;
        const dy = asher.y - ty;
        const distSq = dx * dx + dy * dy;
        const reach = blastR + asher.radius;
        if (distSq > reach * reach + 1e-6) {
          continue;
        }
        const dist = Math.sqrt(distSq);
        if (
          distSq < epicenterDistSq ||
          (distSq === epicenterDistSq && epicenterTarget !== null && asher.id < epicenterTarget.id)
        ) {
          epicenterDistSq = distSq;
          epicenterTarget = asher;
          epicenterPreHitX = asher.x;
          epicenterPreHitY = asher.y;
        }

        const isMortarRicochet = isMortarRicochetShot;
        const isMortarHighThrottle = proj.isHighThrottleShot === true;
        const mortarHitPrimedMult =
          mortarPrimeRemainingMult > 0 && asher.id === mortarPrimedTargetId
            ? mortarPrimeRemainingMult
            : 0;
        if (mortarHitPrimedMult > 0) {
          mortarPrimeRemainingMult = 0;
        }
        resolveProjectileImpact(
          state,
          asher,
          detDamage,
          proj.isCrit,
          true,
          1,
          0,
          isMortarRicochet,
          isMortarHighThrottle,
          tx,
          ty,
          proj.volleyId ?? 0,
          false,
          false,
          proj.gearshiftBonusCrit ?? 0,
          proj.critMultApplied,
          trackMortarFilament ? mortarTwinBeamCheckX : undefined,
          trackMortarFilament ? mortarTwinBeamCheckY : undefined,
          mortarHitPrimedMult,
          mortarBakedColdDirect,
          undefined,
        );
        const blastAngle = distSq > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
        const wasAnchoredBeforeHit = (asher.arcAnchorTicksLeft ?? 0) > 0;
        const emberChargesBeforeHit = Math.max(0, Math.trunc(asher.emberChargeCount ?? 0));
        const preHitX = asher.x;
        const preHitY = asher.y;

        applyProjectileHitDamage(
          state,
          asher,
          detArmorShred,
          preHitX,
          preHitY,
          blastAngle,
          0,
          events,
          'mortar_direct',
          isMortarRicochet,
          isMortarHighThrottle,
          projArmorShredMult,
          proj.volleyId,
          undefined,
          proj.coldBoreShieldDamageMult,
          proj.oddShieldDamageMult,
          undefined,
          proj.coldBoreArmorShredBaked,
        );
        if (
          trackMortarFilament &&
          (!projHitAppliedScratch.clampedOrBlocked || projHitAppliedScratch.appliedDamage > 0)
        ) {
          anyPositiveMortarFilamentHit = true;
        }
        onMainHitAsherExpansion(
          state,
          asher,
          wasAnchoredBeforeHit,
          projHitOutcomeScratch.rawDamage,
          0,
          false,
          events,
          PROJ_EXPANSION_CALLBACKS,
          emberChargesBeforeHit,
          proj.isAegisForgeShot === true,
          projHitOutcomeScratch.isCrit,
          isMortarRicochet,
          false,
          proj,
          preHitX,
          preHitY,
          projHitAppliedScratch.clampedOrBlocked ? projHitAppliedScratch.appliedDamage : undefined,
          projHitAppliedScratch,
          true,
        );
        hitCount += 1;
        blastHitIdsScratch.push(asher.id);
        if (asher.hp <= 0) {
          projExpAnyAsherKilled = true;
          if (trackMortarContagion && !hasSlagContagionFiredForAsherExpansion(state, asher.id)) {
            mortarContagionKilledScratch.push(asher);
          }
        } else if (detKnockback > 0) {
          const lateralScatter = dist > 1e-6 ? (dx / dist) * (detKnockback * 0.45) : 0;
          queueProjectileKnockback(
            asher,
            detKnockback,
            state.tick,
            state.world.defenseLineY,
            lateralScatter,
          );
        }
        syncProjectileGridAdditions(ashers, events, state.tick);
        projExpPendingCandidateRevalidate = false;
      }
      clearScratchArray(blastTargetsScratch);

      if (trackMortarFilament && anyPositiveMortarFilamentHit && preBestTarget !== null) {
        recordTwinBeamFilamentHitExpansion(
          state,
          mortarTwinBeamCheckX,
          mortarTwinBeamCheckY,
          proj.volleyId ?? 0,
          events,
          proj,
        );
      }

      let triggeredFuelAir: boolean;
      if (shouldCheckMortarSlagMineBeforePylon(state, tx, ty, blastR)) {
        triggeredFuelAir = checkMortarFuelAirDetonationExpansion(
          state,
          tx,
          ty,
          blastR,
          events,
          PROJ_EXPANSION_CALLBACKS,
        );
        checkMortarSlagMineDetonationExpansion(
          state,
          tx,
          ty,
          blastR,
          events,
          PROJ_EXPANSION_CALLBACKS,
          !triggeredFuelAir,
        );
        checkMortarPylonRelayExpansion(
          state,
          tx,
          ty,
          blastR,
          detDamage,
          events,
          PROJ_EXPANSION_CALLBACKS,
          proj.isCrit,
          proj.critMultApplied,
        );
      } else {
        checkMortarPylonRelayExpansion(
          state,
          tx,
          ty,
          blastR,
          detDamage,
          events,
          PROJ_EXPANSION_CALLBACKS,
          proj.isCrit,
          proj.critMultApplied,
        );

        triggeredFuelAir = checkMortarFuelAirDetonationExpansion(
          state,
          tx,
          ty,
          blastR,
          events,
          PROJ_EXPANSION_CALLBACKS,
        );
        checkMortarSlagMineDetonationExpansion(
          state,
          tx,
          ty,
          blastR,
          events,
          PROJ_EXPANSION_CALLBACKS,
          !triggeredFuelAir,
        );
      }

      if (proj.bouncesLeft > 0 && epicenterTarget !== null) {
        const nextTarget = findRicochetTarget(
          ashers,
          epicenterTarget,
          blastHitIdsScratch,
          ricochetWorldRadius,
          ricochetMaxDistSq,
          state.tick,
          epicenterPreHitX,
          epicenterPreHitY,
        );
        if (nextTarget !== null) {
          const bounceSpeed = Math.max(
            100,
            sanitizeFinite(state.turret.spec.projectileSpeed, 640, 1, 100_000),
          );
          const { nx, ny } = computeRicochetDirection(
            epicenterPreHitX,
            epicenterPreHitY,
            nextTarget,
            proj.vx,
            proj.vy,
            bounceSpeed,
            state.world.defenseLineY,
            state.world.roadLeft,
            state.world.roadRight,
            resolveEffectiveNonBossSpeedMult(state),
          );
          const childId = state.nextEntityId;
          state.nextEntityId += 1;
          const mortarChildBase = sanitizeFinite(proj.baseDamage, proj.damage, 0);
          const childDamage = mortarChildBase * ricochetBouncedMult;
          const mortarChildIsCrit = proj.isCrit;
          const childProj: Projectile = {
            id: childId,
            weaponId: proj.weaponId,
            x: epicenterPreHitX,
            y: epicenterPreHitY,
            prevX: epicenterPreHitX,
            prevY: epicenterPreHitY,
            vx: nx * bounceSpeed,
            vy: ny * bounceSpeed,
            radius: proj.radius,
            damage: childDamage,
            baseDamage: mortarChildBase,
            isCrit: mortarChildIsCrit,
            ...(mortarChildIsCrit && proj.critMultApplied !== undefined && proj.critMultApplied > 1
              ? { critMultApplied: proj.critMultApplied }
              : {}),
            ...(proj.gearshiftBonusCrit !== undefined && proj.gearshiftBonusCrit > 0
              ? { gearshiftBonusCrit: proj.gearshiftBonusCrit }
              : {}),
            ...(proj.inRedline ? { inRedline: true } : {}),
            ...(proj.inLaw3Hot ? { inLaw3Hot: true } : {}),
            pierceLeft: 0,
            piercedCount: 0,
            bouncesLeft: proj.bouncesLeft - 1,
            bouncedCount: proj.bouncedCount + 1,
            isRicochetShot: true,
            ricochetTargetId: nextTarget.id,
            armorShredBonus: proj.armorShredBonus ?? 0,
            ...(proj.armorShredMult !== undefined ? { armorShredMult: proj.armorShredMult } : {}),
            ...(proj.coldBoreShieldDamageMult !== undefined &&
            Number.isFinite(proj.coldBoreShieldDamageMult) &&
            proj.coldBoreShieldDamageMult > 1
              ? { coldBoreShieldDamageMult: sanitizeFinite(proj.coldBoreShieldDamageMult, 1, 1, 1.6) }
              : {}),
            ...(proj.oddShieldDamageMult !== undefined &&
            Number.isFinite(proj.oddShieldDamageMult) &&
            proj.oddShieldDamageMult > 1
              ? { oddShieldDamageMult: sanitizeFinite(proj.oddShieldDamageMult, 1, 1, 1.6) }
              : {}),
            hitIds: [...blastHitIdsScratch],
            lifeTicks: 0,
            ...(detKnockback > 0 ? { knockback: detKnockback } : {}),
          };
          spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
          spawnedRicochetCount += 1;
          pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
          pendingRicochetTargetsScratch[pendingRicochetCount] = nextTarget;
          pendingRicochetSpeedsScratch[pendingRicochetCount] = bounceSpeed;
          pendingRicochetCount += 1;
        }
      }
      clearScratchArray(blastHitIdsScratch);

      events.push({
        type: 'mortar_detonate',
        tick: state.tick,
        x: tx,
        y: ty,
        radius: blastR,
        damage: detDamage,
        burnDurationTicks: triggeredFuelAir ? 0 : burnDurTicks,
        hitCount,
      });

      if (
        !triggeredFuelAir &&
        state.phase === 'combat' &&
        burnDps > 0 &&
        burnDurTicks > 0 &&
        blastR > 0
      ) {
        const zoneId = state.nextEntityId;
        state.nextEntityId += 1;
        while (state.burnZones.length >= MAX_BURN_ZONES) {
          state.burnZones.shift();
        }
        state.burnZones.push({
          id: zoneId,
          x: tx,
          y: ty,
          radius: blastR,
          dps: burnDps,
          armorShred: activeArmorShred,
          remainingTicks: burnDurTicks,
          maxTicks: burnDurTicks,
          createdAtTick: state.tick,
          ...(state.expansionMods !== undefined ? { dpsIncludesTuning: true } : {}),
        });
        if (trackMortarContagion && mortarContagionKilledScratch.length > 0) {
          for (let k = 0; k < mortarContagionKilledScratch.length; k += 1) {
            triggerPostBurnZoneSlagContagionExpansion(
              state,
              mortarContagionKilledScratch[k]!,
              events,
              PROJ_EXPANSION_CALLBACKS,
            );
          }
        }
      }
      if (mortarContagionKilledScratch.length > 0) {
        clearScratchArray(mortarContagionKilledScratch);
      }

      proj.consumed = true;
      continue;
    }

    // 2. Returning blade: outbound -> apex hover -> 1.34x flank-arc return back to turret
    if (proj.delivery === 'returning_blade') {
      const phase = proj.bladePhase ?? 'outbound';
      let consumed = false;

      if (phase === 'outbound') {
        if (proj.lifeTicks > 0) {
          proj.prevX = proj.x;
          proj.prevY = proj.y;
        }
        const tx = proj.targetX ?? proj.x;
        const ty = proj.targetY ?? proj.y;
        const toApexX = tx - proj.x;
        const toApexY = ty - proj.y;
        const distToApex = Math.hypot(toApexX, toApexY);
        const speed =
          Math.hypot(proj.vx, proj.vy) ||
          sanitizeFinite(state.turret.spec.projectileSpeed, 880, 1, 100_000);
        const stepDist = speed * FIXED_DT;
        let reachedApex = false;
        if (distToApex <= stepDist + 1e-6) {
          proj.x = tx;
          proj.y = ty;
          reachedApex = true;
        } else {
          proj.x += (toApexX / distToApex) * stepDist;
          proj.y += (toApexY / distToApex) * stepDist;
        }
        proj.lifeTicks += 1;

        if (proj.pierceLeft >= 0) {
          let candCount = collectSweptProjectileCandidates(ashers, proj, state.tick);
          if (candCount > 0) {
            const shotAngle =
              proj.vx !== 0 || proj.vy !== 0 ? Math.atan2(proj.vy, proj.vx) : -Math.PI / 2;
            const projArmorShredMult = clamp(
              sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
              0,
              1,
            );
            const hitArmorShred = clamp(
              (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
                projArmorShredMult,
              0,
              1,
            );
            for (let k = 0; k < candCount; k += 1) {
              runPreHitDeployableRecheckLoop(state, proj, events, k, candCount, true);
              candCount = preHitDeployableScratch.candCount;
              if (preHitDeployableScratch.stopSweep) {
                break;
              }
              const candidate = candidates[k]!;
              const asher = candidate.asher;
              if (asher.hp <= 0 || isAsherProtectedFromDamage(asher, state.tick)) {
                continue;
              }
              const priorHitCount = proj.hitIds.length;
              const piercedSoFar = proj.piercedCount;
              const hitRawDamage =
                proj.damage *
                computePierceAndBankshotMult(
                  state,
                  proj,
                  piercedSoFar,
                  false,
                  coldBorePierceCapScratch,
                );
              proj.hitIds.push(asher.id);
              const wasAnchoredBeforeHit = (asher.arcAnchorTicksLeft ?? 0) > 0;
              const emberChargesBeforeHit = Math.max(0, Math.trunc(asher.emberChargeCount ?? 0));
              const bladeRetMult =
                proj.bladePhase === 'return'
                  ? sanitizeFinite(proj.returnDamageMult ?? 1.34, 1.34, 0.1, 10)
                  : 1;
              const isBladeRicochet = proj.isRicochetShot === true || proj.bouncedCount > 0;
              const isBladeHighThrottle = proj.isHighThrottleShot === true;
              const isBladeOutTerminal =
                state.expansionMods?.hasTerminalExecution === true &&
                !isBladeRicochet &&
                proj.pierceLeft === 0 &&
                canProjectileTriggerTerminalExecution(proj);
              if (isBladeOutTerminal) {
                recordProjectileTerminalExecution(proj);
              }
              const bladeOutPrimedMult =
                !isBladeRicochet &&
                proj.offspringPrimedCritMult !== undefined &&
                Number.isFinite(proj.offspringPrimedCritMult) &&
                proj.offspringPrimedCritMult > 0
                  ? Math.max(1, proj.offspringPrimedCritMult)
                  : 0;
              if (bladeOutPrimedMult > 0) {
                proj.offspringPrimedCritMult = undefined;
              }
              resolveProjectileImpact(
                state,
                asher,
                hitRawDamage,
                proj.isCrit,
                true,
                bladeRetMult,
                piercedSoFar,
                isBladeRicochet,
                isBladeHighThrottle,
                asher.x,
                asher.y,
                proj.volleyId ?? 0,
                proj.bladePhase === 'return',
                isBladeOutTerminal,
                proj.gearshiftBonusCrit ?? 0,
                proj.critMultApplied,
                undefined,
                undefined,
                bladeOutPrimedMult,
                isBladeRicochet ? 0 : (proj.coldBoreJointDirectMult ?? 0),
                coldBorePierceCapScratch,
              );
              const shieldBeforeHit = asher.shield;
              const shieldBlockedPierce = shouldShieldBlockPierce(asher, shieldBeforeHit);
              const preHitX = asher.x;
              const preHitY = asher.y;
              const preHitHeat = state.turret.heat;
              applyProjectileHitDamage(
                state,
                asher,
                hitArmorShred,
                candidate.hitX,
                candidate.hitY,
                shotAngle,
                piercedSoFar,
                events,
                'returning_blade',
                isBladeRicochet,
                isBladeHighThrottle,
                projArmorShredMult,
                proj.volleyId,
                proj,
                proj.coldBoreShieldDamageMult,
                proj.oddShieldDamageMult,
                undefined,
                proj.coldBoreArmorShredBaked,
              );
              const canRefundBladeOutKillPierce =
                !shieldBlockedPierce &&
                isBladeOutTerminal &&
                canRefundTerminalPierceExpansion(state, proj);
              if (shieldBlockedPierce) {
                proj.pierceLeft = 0;
              }
              onMainHitAsherExpansion(
                state,
                asher,
                wasAnchoredBeforeHit,
                projHitOutcomeScratch.rawDamage,
                piercedSoFar,
                true,
                events,
                PROJ_EXPANSION_CALLBACKS,
                emberChargesBeforeHit,
                proj.isAegisForgeShot === true,
                projHitOutcomeScratch.isCrit,
                isBladeRicochet,
                !isBladeRicochet && priorHitCount > 0,
                proj,
                preHitX,
                preHitY,
                projHitAppliedScratch.clampedOrBlocked ? projHitAppliedScratch.appliedDamage : undefined,
                projHitAppliedScratch,
                false,
                false,
                canRefundBladeOutKillPierce,
                preHitHeat,
              );
              if (asher.hp <= 0) {
                projExpAnyAsherKilled = true;
              } else if (proj.knockback !== undefined && proj.knockback > 0) {
                queueProjectileKnockback(
                  asher,
                  proj.knockback,
                  state.tick,
                  state.world.defenseLineY,
                );
              }
              const displaced =
                syncProjectileGridAdditions(ashers, events, state.tick) ||
                projExpPendingCandidateRevalidate;
              projExpPendingCandidateRevalidate = false;
              if (displaced) {
                candCount = revalidateRemainingSweptCandidates(proj, k + 1, state.tick);
              }

              if (!shieldBlockedPierce && isBladeOutTerminal && asher.hp <= 0) {
                tryRefundTerminalPierceExpansion(state, proj);
              }

              if (proj.bouncesLeft > 0) {
                const reservedCount = collectReservedPierceIds(state, proj, candidate);
                const childExcludeIds = buildChildExcludeIds(proj.hitIds, reservedCount);
                const ricochetVel = resolveRicochetVelocity(
                  state,
                  proj,
                  candidate,
                  childExcludeIds,
                  ricochetWorldRadius,
                  ricochetMaxDistSq,
                  preHitX,
                  preHitY,
                );
                if (ricochetVel !== null) {
                  const childId = state.nextEntityId;
                  state.nextEntityId += 1;
                  const bladeOutChildBase = sanitizeFinite(proj.baseDamage, proj.damage, 0);
                  const childDamage = bladeOutChildBase * ricochetBouncedMult;
                  const bladeOutChildIsCrit = proj.isCrit;
                  const childTarget = ricochetVel.target;
                  const childSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
                  const childProj: Projectile = {
                    id: childId,
                    weaponId: proj.weaponId,
                    x: candidate.hitX,
                    y: candidate.hitY,
                    prevX: candidate.hitX,
                    prevY: candidate.hitY,
                    vx: ricochetVel.vx,
                    vy: ricochetVel.vy,
                    radius: proj.radius,
                    damage: childDamage,
                    baseDamage: bladeOutChildBase,
                    isCrit: bladeOutChildIsCrit,
                    ...(bladeOutChildIsCrit &&
                    proj.critMultApplied !== undefined &&
                    proj.critMultApplied > 1
                      ? { critMultApplied: proj.critMultApplied }
                      : {}),
                    ...(proj.gearshiftBonusCrit !== undefined && proj.gearshiftBonusCrit > 0
                      ? { gearshiftBonusCrit: proj.gearshiftBonusCrit }
                      : {}),
                    ...(proj.inRedline ? { inRedline: true } : {}),
                    ...(proj.inLaw3Hot ? { inLaw3Hot: true } : {}),
                    pierceLeft: 0,
                    piercedCount: 0,
                    bouncesLeft: proj.bouncesLeft - 1,
                    bouncedCount: proj.bouncedCount + 1,
                    isRicochetShot: true,
                    ricochetTargetId: childTarget.id,
                    armorShredBonus: proj.armorShredBonus ?? 0,
                    ...(proj.armorShredMult !== undefined
                      ? { armorShredMult: proj.armorShredMult }
                      : {}),
                    ...(proj.coldBoreShieldDamageMult !== undefined &&
                    Number.isFinite(proj.coldBoreShieldDamageMult) &&
                    proj.coldBoreShieldDamageMult > 1
                      ? {
                          coldBoreShieldDamageMult: sanitizeFinite(
                            proj.coldBoreShieldDamageMult,
                            1,
                            1,
                            1.6,
                          ),
                        }
                      : {}),
                    ...(proj.oddShieldDamageMult !== undefined &&
                    Number.isFinite(proj.oddShieldDamageMult) &&
                    proj.oddShieldDamageMult > 1
                      ? {
                          oddShieldDamageMult: sanitizeFinite(
                            proj.oddShieldDamageMult,
                            1,
                            1,
                            1.6,
                          ),
                        }
                      : {}),
                    hitIds: childExcludeIds.slice(),
                    lifeTicks: 0,
                    ...(proj.knockback !== undefined && proj.knockback > 0
                      ? { knockback: proj.knockback }
                      : {}),
                  };
                  spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
                  spawnedRicochetCount += 1;
                  pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
                  pendingRicochetTargetsScratch[pendingRicochetCount] = childTarget;
                  pendingRicochetSpeedsScratch[pendingRicochetCount] = childSpeed;
                  pendingRicochetCount += 1;
                  proj.bouncesLeft = 0;
                }
              }

              if (proj.pierceLeft > 0) {
                proj.pierceLeft -= 1;
                proj.piercedCount += 1;
              } else {
                proj.pierceLeft = -1;
                break;
              }
            }
          }
        }

        runSpatiallyOrderedDeployablePass(state, proj, events, undefined, true);

        if (reachedApex) {
          proj.bladePhase = 'hover';
          proj.vx = 0;
          proj.vy = 0;
        }
      } else if (phase === 'hover') {
        proj.prevX = proj.x;
        proj.prevY = proj.y;
        proj.lifeTicks += 1;

        const hoverRadius = Math.max(
          proj.radius,
          sanitizeFinite(proj.blastRadius ?? 0, 0, 0, 10_000),
        );
        let hoverAllowPylon = true;
        const hoverMayHitDeployable =
          proj.isDeployableShot !== true &&
          proj.isRicochetShot !== true &&
          proj.bouncedCount === 0 &&
          Array.isArray(state.deployables) &&
          state.deployables.length > 0 &&
          (state.expansionMods?.hasSlagMineStake === true ||
            (state.expansionMods?.pylonGlobalRelayCooldownTicks ?? 0) <= 0);
        if (proj.pierceLeft >= 0) {
          clearScratchArray(hoverTargetsScratch);
          let hasShieldPierceBlocker = false;
          if (projGridStateScratch.engageableCount > 0) {
            const hoverPad = hoverRadius + projGridStateScratch.maxAsherRadius;
            const cMinX = gridCellX(proj.x - hoverPad);
            const cMaxX = gridCellX(proj.x + hoverPad);
            const cMinY = gridCellY(proj.y - hoverPad);
            const cMaxY = gridCellY(proj.y + hoverPad);
            for (let cy = cMinY; cy <= cMaxY; cy += 1) {
              const rowOffset = cy * GRID_COLS;
              for (let cx = cMinX; cx <= cMaxX; cx += 1) {
                let idx = gridHead[rowOffset + cx]!;
                while (idx !== -1) {
                  const a = ashers[idx]!;
                  if (
                    a.hp > 0 &&
                    !isAsherProtectedFromDamage(a, state.tick) &&
                    a.y + a.radius > TOP_ENGAGE_Y &&
                    !hasHitId(proj.hitIds, a.id) &&
                    !isFissionExempt(proj, a.id)
                  ) {
                    const dx = a.x - proj.x;
                    const dy = a.y - proj.y;
                    const reach = hoverRadius + a.radius;
                    if (dx * dx + dy * dy <= reach * reach) {
                      hoverTargetsScratch.push(a);
                      if (!hasShieldPierceBlocker && shouldShieldBlockPierce(a, a.shield)) {
                        hasShieldPierceBlocker = true;
                      }
                    }
                  }
                  idx = gridNext[idx]!;
                }
              }
            }
          }
          const hoverHasInRangeDeployable =
            hoverMayHitDeployable &&
            (peekEarliestProjectileSlagMineMetricExpansion(state, proj, hoverRadius) <
              Number.POSITIVE_INFINITY ||
              peekEarliestProjectilePylonMetricExpansion(state, proj, hoverRadius) <
                Number.POSITIVE_INFINITY);
          if (hoverTargetsScratch.length > 1) {
            if (hoverHasInRangeDeployable) {
              hoverSortOriginX = proj.x;
              hoverSortOriginY = proj.y;
              hoverTargetsScratch.sort(compareHoverTargetsByDistSq);
            } else if (hasShieldPierceBlocker) {
              hoverTargetsScratch.sort(compareHoverTargetsFrontToBack);
            } else {
              hoverTargetsScratch.sort(compareAshersById);
            }
          }

          const projArmorShredMult = clamp(
            sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
            0,
            1,
          );
          const hitArmorShred = clamp(
            (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
              projArmorShredMult,
            0,
            1,
          );
          for (let m = 0; m < hoverTargetsScratch.length; m += 1) {
            if (proj.pierceLeft < 0) {
              break;
            }
            let asher = hoverTargetsScratch[m]!;
            if (asher.hp <= 0 || isAsherProtectedFromDamage(asher, state.tick)) {
              continue;
            }
            let dx = asher.x - proj.x;
            let dy = asher.y - proj.y;
            let hoverReach = hoverRadius + asher.radius;
            let enemyDistSq = dx * dx + dy * dy;
            if (enemyDistSq > hoverReach * hoverReach + 1e-6) {
              continue;
            }
            if (hoverHasInRangeDeployable) {
              let skipHoverEnemy = false;
              for (let recheck = 0; recheck < MAX_PRE_HIT_REVALIDATE_PASSES; recheck += 1) {
                if (
                  proj.pierceLeft < 0 ||
                  asher.hp <= 0 ||
                  isAsherProtectedFromDamage(asher, state.tick)
                ) {
                  skipHoverEnemy = true;
                  break;
                }
                dx = asher.x - proj.x;
                dy = asher.y - proj.y;
                hoverReach = hoverRadius + asher.radius;
                enemyDistSq = dx * dx + dy * dy;
                if (enemyDistSq > hoverReach * hoverReach + 1e-6) {
                  skipHoverEnemy = true;
                  break;
                }
                const mineDistSq = peekEarliestProjectileSlagMineMetricExpansion(
                  state,
                  proj,
                  hoverRadius,
                  enemyDistSq,
                );
                const pylonDistSq = hoverAllowPylon
                  ? peekEarliestProjectilePylonMetricExpansion(
                      state,
                      proj,
                      hoverRadius,
                      enemyDistSq,
                    )
                  : Number.POSITIVE_INFINITY;
                if (
                  mineDistSq === Number.POSITIVE_INFINITY &&
                  pylonDistSq === Number.POSITIVE_INFINITY
                ) {
                  break;
                }
                if (mineDistSq < pylonDistSq - 1e-9) {
                  const mineRes = checkProjectileSlagMineDetonationExpansion(
                    state,
                    proj,
                    events,
                    PROJ_EXPANSION_CALLBACKS,
                    hoverRadius,
                    enemyDistSq,
                  );
                  if (mineRes === 'consumed') {
                    projExpPendingCandidateRevalidate = false;
                    skipHoverEnemy = true;
                    break;
                  }
                  if (mineRes === 'none') {
                    break;
                  }
                } else {
                  const pylonRes = checkProjectilePylonRelayExpansion(
                    state,
                    proj,
                    events,
                    PROJ_EXPANSION_CALLBACKS,
                    hoverRadius,
                    enemyDistSq,
                  );
                  if (pylonRes === 'consumed') {
                    projExpPendingCandidateRevalidate = false;
                    hoverAllowPylon = false;
                    skipHoverEnemy = true;
                    break;
                  }
                  if (pylonRes === 'relayed') {
                    hoverAllowPylon = false;
                  } else {
                    break;
                  }
                }
                if (projExpPendingCandidateRevalidate) {
                  projExpPendingCandidateRevalidate = false;
                  if (hoverTargetsScratch.length - m > 1) {
                    hoverSortOriginX = proj.x;
                    hoverSortOriginY = proj.y;
                    insertionSortHoverTargetsByDistSq(m);
                    asher = hoverTargetsScratch[m]!;
                  }
                }
              }
              if (proj.pierceLeft < 0) {
                break;
              }
              if (skipHoverEnemy) {
                continue;
              }
              if (asher.hp <= 0 || isAsherProtectedFromDamage(asher, state.tick)) {
                continue;
              }
              dx = asher.x - proj.x;
              dy = asher.y - proj.y;
              hoverReach = hoverRadius + asher.radius;
              if (dx * dx + dy * dy > hoverReach * hoverReach + 1e-6) {
                continue;
              }
            }
            const priorHitCount = proj.hitIds.length;
            const piercedSoFar = proj.piercedCount;
            const hitRawDamage =
              proj.damage *
              computePierceAndBankshotMult(
                state,
                proj,
                piercedSoFar,
                false,
                coldBorePierceCapScratch,
              );
            proj.hitIds.push(asher.id);
            const wasAnchoredBeforeHit = (asher.arcAnchorTicksLeft ?? 0) > 0;
            const emberChargesBeforeHit = Math.max(0, Math.trunc(asher.emberChargeCount ?? 0));
            const isHoverRicochet = proj.isRicochetShot === true || proj.bouncedCount > 0;
            const isHoverHighThrottle = proj.isHighThrottleShot === true;
            const isHoverTerminal =
              state.expansionMods?.hasTerminalExecution === true &&
              !isHoverRicochet &&
              proj.pierceLeft === 0 &&
              canProjectileTriggerTerminalExecution(proj);
            if (isHoverTerminal) {
              recordProjectileTerminalExecution(proj);
            }
            const hoverPrimedMult =
              !isHoverRicochet &&
              proj.offspringPrimedCritMult !== undefined &&
              Number.isFinite(proj.offspringPrimedCritMult) &&
              proj.offspringPrimedCritMult > 0
                ? Math.max(1, proj.offspringPrimedCritMult)
                : 0;
            if (hoverPrimedMult > 0) {
              proj.offspringPrimedCritMult = undefined;
            }
            resolveProjectileImpact(
              state,
              asher,
              hitRawDamage,
              proj.isCrit,
              true,
              1,
              piercedSoFar,
              isHoverRicochet,
              isHoverHighThrottle,
              asher.x,
              asher.y,
              proj.volleyId ?? 0,
              proj.bladePhase === 'return',
              isHoverTerminal,
              proj.gearshiftBonusCrit ?? 0,
              proj.critMultApplied,
              undefined,
              undefined,
              hoverPrimedMult,
              isHoverRicochet ? 0 : (proj.coldBoreJointDirectMult ?? 0),
              coldBorePierceCapScratch,
            );
            const sliceAngle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
            const shieldBeforeHit = asher.shield;
            const shieldBlockedPierce = shouldShieldBlockPierce(asher, shieldBeforeHit);
            const preHitX = asher.x;
            const preHitY = asher.y;
            const preHitHeat = state.turret.heat;
            applyProjectileHitDamage(
              state,
              asher,
              hitArmorShred,
              preHitX,
              preHitY,
              sliceAngle,
              piercedSoFar,
              events,
              'returning_blade',
              isHoverRicochet,
              isHoverHighThrottle,
              projArmorShredMult,
              proj.volleyId,
              proj,
              proj.coldBoreShieldDamageMult,
              proj.oddShieldDamageMult,
              undefined,
              proj.coldBoreArmorShredBaked,
            );
            const canRefundHoverKillPierce =
              !shieldBlockedPierce &&
              isHoverTerminal &&
              canRefundTerminalPierceExpansion(state, proj);
            if (shieldBlockedPierce) {
              proj.pierceLeft = 0;
            }
            onMainHitAsherExpansion(
              state,
              asher,
              wasAnchoredBeforeHit,
              projHitOutcomeScratch.rawDamage,
              piercedSoFar,
              true,
              events,
              PROJ_EXPANSION_CALLBACKS,
              emberChargesBeforeHit,
              proj.isAegisForgeShot === true,
              projHitOutcomeScratch.isCrit,
              isHoverRicochet,
              !isHoverRicochet && priorHitCount > 0,
              proj,
              preHitX,
              preHitY,
              projHitAppliedScratch.clampedOrBlocked ? projHitAppliedScratch.appliedDamage : undefined,
              projHitAppliedScratch,
              false,
              false,
              canRefundHoverKillPierce,
              preHitHeat,
            );
            proj.piercedCount += 1;
            if (asher.hp <= 0) {
              projExpAnyAsherKilled = true;
            } else if (proj.knockback !== undefined && proj.knockback > 0) {
              queueProjectileKnockback(asher, proj.knockback, state.tick, state.world.defenseLineY);
            }
            const displaced =
              syncProjectileGridAdditions(ashers, events, state.tick) ||
              projExpPendingCandidateRevalidate;
            projExpPendingCandidateRevalidate = false;
            if (
              displaced &&
              hoverHasInRangeDeployable &&
              hoverTargetsScratch.length - (m + 1) > 1
            ) {
              hoverSortOriginX = proj.x;
              hoverSortOriginY = proj.y;
              insertionSortHoverTargetsByDistSq(m + 1);
            }
            if (!shieldBlockedPierce && isHoverTerminal && asher.hp <= 0) {
              tryRefundTerminalPierceExpansion(state, proj);
            }
            if (proj.pierceLeft > 0) {
              proj.pierceLeft -= 1;
            } else {
              proj.pierceLeft = -1;
              break;
            }
          }
          clearScratchArray(hoverTargetsScratch);
        }

        runSpatiallyOrderedDeployablePass(state, proj, events, hoverRadius, hoverAllowPylon);

        const nextHover = Math.max(
          0,
          Math.trunc(sanitizeFinite(proj.hoverTicksLeft ?? 1, 1, 0, 3600)) - 1,
        );
        proj.hoverTicksLeft = nextHover;
        if (nextHover <= 0) {
          const retMult = sanitizeFinite(proj.returnDamageMult ?? 1.34, 1.34, 0.1, 10);
          proj.bladePhase = 'return';
          proj.hitIds = [];
          pruneFissionExemptByTick(proj, state.tick, true);
          if (proj.furnaceOutboundMult !== undefined && proj.furnaceOutboundMult > 1) {
            proj.damage /= proj.furnaceOutboundMult;
            proj.baseDamage /= proj.furnaceOutboundMult;
            proj.furnaceOutboundMult = undefined;
          }
          proj.damage *= retMult;
          proj.baseDamage *= retMult;
          proj.piercedCount = 0;
          const fallbackPierce = Math.max(
            0,
            Math.trunc(sanitizeFinite(state.turret.spec.pierce, 0, 0, 100)),
          );
          proj.pierceLeft = Math.max(
            0,
            Math.trunc(sanitizeFinite(proj.bladeMaxPierce ?? fallbackPierce, fallbackPierce, 0, 100)),
          );
          proj.returnStartX = proj.x;
          proj.returnStartY = proj.y;
          proj.returnProgress = 0;
          const retDist = Math.hypot(state.turret.x - proj.x, state.turret.y - proj.y);
          const bladeSpeed = Math.max(
            100,
            sanitizeFinite(state.turret.spec.projectileSpeed, 880, 1, 100_000),
          );
          proj.returnTotalTicks = Math.max(1, Math.round((retDist / bladeSpeed) * TICK_RATE));
        }
      } else {
        // phase === 'return'
        proj.prevX = proj.x;
        proj.prevY = proj.y;
        proj.lifeTicks += 1;

        const totalTicks = Math.max(
          1,
          Math.trunc(sanitizeFinite(proj.returnTotalTicks ?? 1, 1, 1, 3600)),
        );
        const prevProgress = clamp(sanitizeFinite(proj.returnProgress ?? 0, 0, 0, 1), 0, 1);
        const nextProgress = clamp(prevProgress + 1 / totalTicks, 0, 1);
        proj.returnProgress = nextProgress;

        const sx = proj.returnStartX ?? proj.targetX ?? proj.x;
        const sy = proj.returnStartY ?? proj.targetY ?? proj.y;
        const ex = state.turret.x;
        const ey = state.turret.y;
        const chordX = ex - sx;
        const chordY = ey - sy;
        const chordLen = Math.hypot(chordX, chordY);
        const perpX = chordLen > 1e-6 ? -chordY / chordLen : 1;
        const perpY = chordLen > 1e-6 ? chordX / chordLen : 0;
        const flankSign = proj.returnFlankSign === -1 ? -1 : 1;
        const blastR = sanitizeFinite(proj.blastRadius ?? 0, 0, 0, 10_000);
        const peakArc = flankSign * Math.min(blastR * 0.85, BLADE_MAX_FLANK_ARC);
        const arcScale = 4 * nextProgress * (1 - nextProgress);
        const nextX = clamp(
          sx + chordX * nextProgress + perpX * peakArc * arcScale,
          state.world.roadLeft + proj.radius,
          state.world.roadRight - proj.radius,
        );
        const nextY = sy + chordY * nextProgress + perpY * peakArc * arcScale;
        proj.vx = (nextX - proj.prevX) / FIXED_DT;
        proj.vy = (nextY - proj.prevY) / FIXED_DT;
        proj.x = nextX;
        proj.y = nextY;

        pruneFissionExemptByTick(proj, state.tick, false);
        if (proj.pierceLeft >= 0) {
          let candCount = collectSweptProjectileCandidates(ashers, proj, state.tick);
          if (candCount > 0) {
            const shotAngle =
              proj.vx !== 0 || proj.vy !== 0 ? Math.atan2(proj.vy, proj.vx) : Math.PI / 2;
            const projArmorShredMult = clamp(
              sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
              0,
              1,
            );
            const hitArmorShred = clamp(
              (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
                projArmorShredMult,
              0,
              1,
            );
            for (let k = 0; k < candCount; k += 1) {
              runPreHitDeployableRecheckLoop(state, proj, events, k, candCount, true);
              candCount = preHitDeployableScratch.candCount;
              if (preHitDeployableScratch.stopSweep) {
                break;
              }
              const candidate = candidates[k]!;
              const asher = candidate.asher;
              if (asher.hp <= 0 || isAsherProtectedFromDamage(asher, state.tick)) {
                continue;
              }
              const priorHitCount = proj.hitIds.length;
              const piercedSoFar = proj.piercedCount;
              const hitRawDamage =
                proj.damage *
                computePierceAndBankshotMult(
                  state,
                  proj,
                  piercedSoFar,
                  false,
                  coldBorePierceCapScratch,
                );
              proj.hitIds.push(asher.id);
              const wasAnchoredBeforeHit = (asher.arcAnchorTicksLeft ?? 0) > 0;
              const emberChargesBeforeHit = Math.max(0, Math.trunc(asher.emberChargeCount ?? 0));
              const bladeRetMult =
                proj.bladePhase === 'return'
                  ? sanitizeFinite(proj.returnDamageMult ?? 1.34, 1.34, 0.1, 10)
                  : 1;
              const isBladeRicochet = proj.isRicochetShot === true || proj.bouncedCount > 0;
              const isBladeHighThrottle = proj.isHighThrottleShot === true;
              const isBladeRetTerminal =
                state.expansionMods?.hasTerminalExecution === true &&
                !isBladeRicochet &&
                proj.pierceLeft === 0 &&
                canProjectileTriggerTerminalExecution(proj);
              if (isBladeRetTerminal) {
                recordProjectileTerminalExecution(proj);
              }
              const bladeRetPrimedMult =
                !isBladeRicochet &&
                proj.offspringPrimedCritMult !== undefined &&
                Number.isFinite(proj.offspringPrimedCritMult) &&
                proj.offspringPrimedCritMult > 0
                  ? Math.max(1, proj.offspringPrimedCritMult)
                  : 0;
              if (bladeRetPrimedMult > 0) {
                proj.offspringPrimedCritMult = undefined;
              }
              resolveProjectileImpact(
                state,
                asher,
                hitRawDamage,
                proj.isCrit,
                true,
                bladeRetMult,
                piercedSoFar,
                isBladeRicochet,
                isBladeHighThrottle,
                asher.x,
                asher.y,
                proj.volleyId ?? 0,
                proj.bladePhase === 'return',
                isBladeRetTerminal,
                proj.gearshiftBonusCrit ?? 0,
                proj.critMultApplied,
                undefined,
                undefined,
                bladeRetPrimedMult,
                isBladeRicochet ? 0 : (proj.coldBoreJointDirectMult ?? 0),
                coldBorePierceCapScratch,
              );
              const preHitX = asher.x;
              const preHitY = asher.y;
              const preHitHeat = state.turret.heat;
              const shieldBeforeHit = asher.shield;
              applyProjectileHitDamage(
                state,
                asher,
                hitArmorShred,
                candidate.hitX,
                candidate.hitY,
                shotAngle,
                piercedSoFar,
                events,
                'returning_blade',
                isBladeRicochet,
                isBladeHighThrottle,
                projArmorShredMult,
                proj.volleyId,
                proj,
                proj.coldBoreShieldDamageMult,
                proj.oddShieldDamageMult,
                undefined,
                proj.coldBoreArmorShredBaked,
              );
              // Preserve canonical tidereel behind-shield return-leg flanking pierce (do NOT zero proj.pierceLeft),
              // blocking #33+#31 extra pierce refund ONLY when the tower shield remains unbroken (asher.shield > 0).
              const unbrokenTowerShield =
                shouldShieldBlockPierce(asher, shieldBeforeHit) && asher.shield > 0;
              const canRefundBladeRetKillPierce =
                !unbrokenTowerShield &&
                isBladeRetTerminal &&
                canRefundTerminalPierceExpansion(state, proj);
              onMainHitAsherExpansion(
                state,
                asher,
                wasAnchoredBeforeHit,
                projHitOutcomeScratch.rawDamage,
                piercedSoFar,
                true,
                events,
                PROJ_EXPANSION_CALLBACKS,
                emberChargesBeforeHit,
                proj.isAegisForgeShot === true,
                projHitOutcomeScratch.isCrit,
                isBladeRicochet,
                !isBladeRicochet && priorHitCount > 0,
                proj,
                preHitX,
                preHitY,
                projHitAppliedScratch.clampedOrBlocked ? projHitAppliedScratch.appliedDamage : undefined,
                projHitAppliedScratch,
                false,
                false,
                canRefundBladeRetKillPierce,
                preHitHeat,
              );
              if (asher.hp <= 0) {
                projExpAnyAsherKilled = true;
              } else if (proj.knockback !== undefined && proj.knockback > 0) {
                queueProjectileKnockback(
                  asher,
                  proj.knockback,
                  state.tick,
                  state.world.defenseLineY,
                );
              }
              const displaced =
                syncProjectileGridAdditions(ashers, events, state.tick) ||
                projExpPendingCandidateRevalidate;
              projExpPendingCandidateRevalidate = false;
              if (displaced) {
                candCount = revalidateRemainingSweptCandidates(proj, k + 1, state.tick);
              }
              if (!unbrokenTowerShield && isBladeRetTerminal && asher.hp <= 0) {
                tryRefundTerminalPierceExpansion(state, proj);
              }

              if (proj.bouncesLeft > 0) {
                const reservedCount = collectReservedPierceIds(state, proj, candidate);
                const childExcludeIds = buildChildExcludeIds(proj.hitIds, reservedCount);
                const ricochetVel = resolveRicochetVelocity(
                  state,
                  proj,
                  candidate,
                  childExcludeIds,
                  ricochetWorldRadius,
                  ricochetMaxDistSq,
                  preHitX,
                  preHitY,
                );
                if (ricochetVel !== null) {
                  const childId = state.nextEntityId;
                  state.nextEntityId += 1;
                  const bladeOutChildBase = sanitizeFinite(proj.baseDamage, proj.damage, 0);
                  const childDamage = bladeOutChildBase * ricochetBouncedMult;
                  const bladeOutChildIsCrit = proj.isCrit;
                  const childTarget = ricochetVel.target;
                  const childSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
                  const childProj: Projectile = {
                    id: childId,
                    weaponId: proj.weaponId,
                    x: candidate.hitX,
                    y: candidate.hitY,
                    prevX: candidate.hitX,
                    prevY: candidate.hitY,
                    vx: ricochetVel.vx,
                    vy: ricochetVel.vy,
                    radius: proj.radius,
                    damage: childDamage,
                    baseDamage: bladeOutChildBase,
                    isCrit: bladeOutChildIsCrit,
                    ...(bladeOutChildIsCrit &&
                    proj.critMultApplied !== undefined &&
                    proj.critMultApplied > 1
                      ? { critMultApplied: proj.critMultApplied }
                      : {}),
                    ...(proj.gearshiftBonusCrit !== undefined && proj.gearshiftBonusCrit > 0
                      ? { gearshiftBonusCrit: proj.gearshiftBonusCrit }
                      : {}),
                    ...(proj.inRedline ? { inRedline: true } : {}),
                    ...(proj.inLaw3Hot ? { inLaw3Hot: true } : {}),
                    pierceLeft: 0,
                    piercedCount: 0,
                    bouncesLeft: proj.bouncesLeft - 1,
                    bouncedCount: proj.bouncedCount + 1,
                    isRicochetShot: true,
                    ricochetTargetId: childTarget.id,
                    armorShredBonus: proj.armorShredBonus ?? 0,
                    ...(proj.armorShredMult !== undefined
                      ? { armorShredMult: proj.armorShredMult }
                      : {}),
                    ...(proj.coldBoreShieldDamageMult !== undefined &&
                    Number.isFinite(proj.coldBoreShieldDamageMult) &&
                    proj.coldBoreShieldDamageMult > 1
                      ? {
                          coldBoreShieldDamageMult: sanitizeFinite(
                            proj.coldBoreShieldDamageMult,
                            1,
                            1,
                            1.6,
                          ),
                        }
                      : {}),
                    ...(proj.oddShieldDamageMult !== undefined &&
                    Number.isFinite(proj.oddShieldDamageMult) &&
                    proj.oddShieldDamageMult > 1
                      ? {
                          oddShieldDamageMult: sanitizeFinite(
                            proj.oddShieldDamageMult,
                            1,
                            1,
                            1.6,
                          ),
                        }
                      : {}),
                    hitIds: childExcludeIds.slice(),
                    lifeTicks: 0,
                    ...(proj.knockback !== undefined && proj.knockback > 0
                      ? { knockback: proj.knockback }
                      : {}),
                  };
                  spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
                  spawnedRicochetCount += 1;
                  pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
                  pendingRicochetTargetsScratch[pendingRicochetCount] = childTarget;
                  pendingRicochetSpeedsScratch[pendingRicochetCount] = childSpeed;
                  pendingRicochetCount += 1;
                  proj.bouncesLeft = 0;
                }
              }

              if (proj.pierceLeft > 0) {
                proj.pierceLeft -= 1;
                proj.piercedCount += 1;
              } else {
                proj.pierceLeft = -1;
                break;
              }
            }
          }
        }

        runSpatiallyOrderedDeployablePass(state, proj, events, undefined, true);

        if (nextProgress >= 1 - 1e-9) {
          consumed = true;
        }
      }

      if (!consumed) {
        projectiles[survivingWrite] = proj;
        survivingWrite += 1;
      } else {
        proj.consumed = true;
      }
      continue;
    }

    // 3. Standard ballistic projectile (pierce_slug, rapid_stream, breach_scatter, escalating_lance, or legacy undefined)
    const stepX = proj.vx * FIXED_DT;
    const stepY = proj.vy * FIXED_DT;
    const maxRange =
      proj.bouncedCount === 0 && proj.maxRange !== undefined && proj.maxRange > 0
        ? sanitizeFinite(proj.maxRange, 0, 0, 100_000)
        : 0;
    let expiredByRange = false;
    let skipSweep = false;
    let prevDistBeforeStep = 0;

    if (maxRange > 0) {
      const ox = proj.originX ?? state.turret.x;
      const oy = proj.originY ?? state.turret.y;
      if (proj.lifeTicks === 0) {
        const nextX = proj.x + stepX;
        const nextY = proj.y + stepY;
        const nextDist = Math.hypot(nextX - ox, nextY - oy);
        if (nextDist >= maxRange) {
          const segDx = nextX - proj.prevX;
          const segDy = nextY - proj.prevY;
          const segLen = Math.hypot(segDx, segDy);
          const frac = segLen > 1e-9 ? clamp(maxRange / segLen, 0, 1) : 0;
          proj.x = proj.prevX + segDx * frac;
          proj.y = proj.prevY + segDy * frac;
          proj.traveledDist = maxRange;
          expiredByRange = true;
        } else {
          proj.x = nextX;
          proj.y = nextY;
          proj.traveledDist = nextDist;
        }
      } else {
        proj.prevX = proj.x;
        proj.prevY = proj.y;
        const prevDist = sanitizeFinite(
          proj.traveledDist ?? Math.hypot(proj.prevX - ox, proj.prevY - oy),
          0,
          0,
          100_000,
        );
        prevDistBeforeStep = prevDist;
        const stepDist = Math.hypot(stepX, stepY);
        const nextDist = prevDist + stepDist;
        if (prevDist >= maxRange) {
          expiredByRange = true;
          skipSweep = true;
        } else if (nextDist >= maxRange) {
          const frac = stepDist > 1e-9 ? clamp((maxRange - prevDist) / stepDist, 0, 1) : 0;
          proj.x = proj.prevX + stepX * frac;
          proj.y = proj.prevY + stepY * frac;
          proj.traveledDist = maxRange;
          expiredByRange = true;
        } else {
          proj.x = proj.prevX + stepX;
          proj.y = proj.prevY + stepY;
          proj.traveledDist = nextDist;
        }
      }
      proj.lifeTicks += 1;
    } else {
      if (proj.lifeTicks > 0) {
        proj.prevX = proj.x;
        proj.prevY = proj.y;
      }
      proj.x += stepX;
      proj.y += stepY;
      proj.lifeTicks += 1;
    }

    if (skipSweep) {
      proj.consumed = true;
      continue;
    }

    const wallContactSide = prepareGuardrailWallContact(state, proj, prevDistBeforeStep);

    let candCount = collectSweptProjectileCandidates(ashers, proj, state.tick);

    let consumed = false;
    let pylonChecked = false;
    if (candCount > 0) {
      const shotAngle = Math.atan2(proj.vy, proj.vx);

      for (let k = 0; k < candCount; k += 1) {
        if (proj.isDeployableShot !== true) {
          runPreHitDeployableRecheckLoop(state, proj, events, k, candCount, !pylonChecked);
          candCount = preHitDeployableScratch.candCount;
          if (preHitDeployableScratch.pylonRelayed) {
            pylonChecked = true;
          }
          if (preHitDeployableScratch.consumed) {
            consumed = true;
          }
          if (preHitDeployableScratch.stopSweep) {
            break;
          }
        }
        const candidate = candidates[k]!;
        const asher = candidate.asher;
        if (asher.hp <= 0 || isAsherProtectedFromDamage(asher, state.tick)) {
          continue;
        }

        const priorHitCount = proj.hitIds.length;

        const isDeployableShot = proj.isDeployableShot === true;
        let hitRawDamage = proj.damage;
        let distMult = 1;
        if (!isDeployableShot) {
          const ox = proj.originX ?? state.turret.x;
          const oy = proj.originY ?? state.turret.y;
          distMult = computeProjectileRangeFalloffMult(proj, ox, oy, asher.x, asher.y);
          hitRawDamage *= distMult;
        }

        const piercedSoFar = proj.piercedCount;
        const cumulativePiercedSoFar = getCumulativePiercedCount(proj);
        hitRawDamage *= computePierceAndBankshotMult(
          state,
          proj,
          piercedSoFar,
          true,
          coldBorePierceCapScratch,
        );
        proj.hitIds.push(asher.id);

        const isLinearRicochet = proj.isRicochetShot === true || proj.bouncedCount > 0;
        const isLinearHighThrottle = proj.isHighThrottleShot === true;
        const shieldBeforeHit = asher.shield;
        const shieldBlockedPierce = shouldShieldBlockPierce(asher, shieldBeforeHit);
        const hasTerminalExec = state.expansionMods?.hasTerminalExecution === true;
        const isLinearTerminal =
          hasTerminalExec &&
          !isDeployableShot &&
          !isLinearRicochet &&
          proj.pierceLeft === 0 &&
          canProjectileTriggerTerminalExecution(proj);
        if (isLinearTerminal) {
          recordProjectileTerminalExecution(proj);
        }
        const projColdPierceBaked =
          proj.coldBoreRealizedPierceBonus !== undefined &&
          Number.isFinite(proj.coldBoreRealizedPierceBonus) &&
          proj.coldBoreRealizedPierceBonus > 0
            ? Math.trunc(proj.coldBoreRealizedPierceBonus)
            : 0;
        const effectiveFarPierceDelta = Math.max(
          0,
          projTickModsScratch.longRangeFarPierceBonus - projColdPierceBaked,
        );
        if (
          !isDeployableShot &&
          !isLinearRicochet &&
          proj.bouncedCount === 0 &&
          !shieldBlockedPierce &&
          effectiveFarPierceDelta > 0 &&
          proj.farPierceGranted !== true
        ) {
          const fpDx = asher.x - state.turret.x;
          const fpDy = asher.y - state.turret.y;
          const distRoad = Math.sqrt(fpDx * fpDx + fpDy * fpDy) / ROAD_TO_WORLD_SCALE;
          if (distRoad > projTickModsScratch.longRangeFarThreshold) {
            if (!hasTerminalExec) {
              proj.pierceLeft += effectiveFarPierceDelta;
              proj.farPierceGranted = true;
            } else {
              proj.farZoneHitQualified = true;
            }
          }
        }
        let hitArmorShred: number;
        let linearArmorShredMult = 1;
        if (isDeployableShot) {
          projHitOutcomeScratch.rawDamage = hitRawDamage;
          projHitOutcomeScratch.isCrit = false;
          projHitOutcomeScratch.critMultApplied = 1;
          projHitOutcomeScratch.coldBoreEffectiveDirectMult = 0;
          hitArmorShred = clamp(sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1), 0, 1);
        } else {
          const linearHitPrimedMult =
            !isLinearRicochet &&
            proj.offspringPrimedCritMult !== undefined &&
            Number.isFinite(proj.offspringPrimedCritMult) &&
            proj.offspringPrimedCritMult > 0
              ? Math.max(1, proj.offspringPrimedCritMult)
              : 0;
          if (linearHitPrimedMult > 0) {
            proj.offspringPrimedCritMult = undefined;
          }
          resolveProjectileImpact(
            state,
            asher,
            hitRawDamage,
            proj.isCrit,
            proj.bouncedCount === 0,
            1,
            cumulativePiercedSoFar,
            isLinearRicochet,
            isLinearHighThrottle,
            asher.x,
            asher.y,
            proj.volleyId ?? 0,
            false,
            isLinearTerminal,
            proj.gearshiftBonusCrit ?? 0,
            proj.critMultApplied,
            undefined,
            undefined,
            linearHitPrimedMult,
            isLinearRicochet ? 0 : (proj.coldBoreJointDirectMult ?? 0),
            coldBorePierceCapScratch,
          );
          const rampShred =
            piercedSoFar > 0 &&
            proj.pierceArmorShredRamp !== undefined &&
            proj.pierceArmorShredRamp > 0
              ? piercedSoFar * proj.pierceArmorShredRamp
              : 0;
          linearArmorShredMult = clamp(
            sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
            0,
            1,
          );
          hitArmorShred = clamp(
            (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1) + rampShred) *
              linearArmorShredMult,
            0,
            1,
          );
        }

        const wasAnchoredBeforeHit = !isDeployableShot && (asher.arcAnchorTicksLeft ?? 0) > 0;
        const emberChargesBeforeHit = !isDeployableShot
          ? Math.max(0, Math.trunc(asher.emberChargeCount ?? 0))
          : 0;

        const preHitX = asher.x;
        const preHitY = asher.y;
        const preHitHeat = state.turret.heat;
        applyProjectileHitDamage(
          state,
          asher,
          hitArmorShred,
          candidate.hitX,
          candidate.hitY,
          shotAngle,
          piercedSoFar,
          events,
          isDeployableShot ? 'deployable_shot' : 'direct_projectile',
          isLinearRicochet,
          isLinearHighThrottle,
          linearArmorShredMult,
          isDeployableShot ? undefined : proj.volleyId,
          proj,
          isDeployableShot ? undefined : proj.coldBoreShieldDamageMult,
          isDeployableShot ? undefined : proj.oddShieldDamageMult,
          cumulativePiercedSoFar,
          isDeployableShot ? undefined : proj.coldBoreArmorShredBaked,
        );
        const willGrantTerminalFarPierce =
          hasTerminalExec &&
          !isDeployableShot &&
          !isLinearRicochet &&
          !shieldBlockedPierce &&
          proj.bouncedCount === 0 &&
          proj.pierceLeft === 0 &&
          effectiveFarPierceDelta > 0 &&
          proj.farPierceGranted !== true &&
          (proj.farZoneHitQualified === true ||
            Math.hypot(preHitX - state.turret.x, preHitY - state.turret.y) / ROAD_TO_WORLD_SCALE >
              projTickModsScratch.longRangeFarThreshold);
        const canRefundTerminalKillPierce =
          !shieldBlockedPierce &&
          isLinearTerminal &&
          canRefundTerminalPierceExpansion(state, proj);
        if (shieldBlockedPierce) {
          proj.pierceLeft = 0;
        }
        if (!isDeployableShot) {
          onMainHitAsherExpansion(
            state,
            asher,
            wasAnchoredBeforeHit,
            projHitOutcomeScratch.rawDamage,
            piercedSoFar,
            true,
            events,
            PROJ_EXPANSION_CALLBACKS,
            emberChargesBeforeHit,
            proj.isAegisForgeShot === true,
            projHitOutcomeScratch.isCrit,
            isLinearRicochet,
            !isLinearRicochet && priorHitCount > 0,
            proj,
            preHitX,
            preHitY,
            projHitAppliedScratch.clampedOrBlocked ? projHitAppliedScratch.appliedDamage : undefined,
            projHitAppliedScratch,
            false,
            willGrantTerminalFarPierce,
            canRefundTerminalKillPierce,
            preHitHeat,
          );
        }
        if (asher.hp <= 0) {
          projExpAnyAsherKilled = true;
        } else if (proj.knockback !== undefined && proj.knockback > 0) {
          queueProjectileKnockback(asher, proj.knockback, state.tick, state.world.defenseLineY);
        }
        const displaced =
          syncProjectileGridAdditions(ashers, events, state.tick) ||
          projExpPendingCandidateRevalidate;
        projExpPendingCandidateRevalidate = false;
        if (displaced) {
          candCount = revalidateRemainingSweptCandidates(proj, k + 1, state.tick);
        }

        if (!shieldBlockedPierce && isLinearTerminal && asher.hp <= 0) {
          tryRefundTerminalPierceExpansion(state, proj);
        }
        if (willGrantTerminalFarPierce && proj.pierceLeft === 0) {
          proj.pierceLeft += effectiveFarPierceDelta;
          proj.farPierceGranted = true;
        }

        if (proj.pierceLeft > 0) {
          if (proj.bouncesLeft > 0) {
            const reservedCount = collectReservedPierceIds(state, proj, candidate);
            const childExcludeIds = buildChildExcludeIds(proj.hitIds, reservedCount);
            const ricochetVel = resolveRicochetVelocity(
              state,
              proj,
              candidate,
              childExcludeIds,
              ricochetWorldRadius,
              ricochetMaxDistSq,
              preHitX,
              preHitY,
            );
            if (ricochetVel !== null) {
              const childId = state.nextEntityId;
              state.nextEntityId += 1;
              const childBase = sanitizeFinite(proj.baseDamage, proj.damage, 0) * distMult;
              const childDamage = childBase * ricochetBouncedMult;
              const linearChildIsCrit = proj.isCrit;
              const childTarget = ricochetVel.target;
              const childSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
              const bankedShredToStrip =
                proj.hasWallBounced === true
                  ? clamp(
                      sanitizeFinite(
                        state.expansionMods?.guardrailBankedArmorShredBonus ?? 0,
                        0,
                        0,
                        1,
                      ),
                      0,
                      1,
                    )
                  : 0;
              const childArmorShredBonus = clamp(
                sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1) - bankedShredToStrip,
                0,
                1,
              );
              const childProj: Projectile = {
                id: childId,
                weaponId: proj.weaponId,
                ...(proj.delivery !== undefined ? { delivery: proj.delivery } : {}),
                x: candidate.hitX,
                y: candidate.hitY,
                prevX: candidate.hitX,
                prevY: candidate.hitY,
                vx: ricochetVel.vx,
                vy: ricochetVel.vy,
                radius: proj.radius,
                damage: childDamage,
                baseDamage: childBase,
                isCrit: linearChildIsCrit,
                ...(linearChildIsCrit &&
                proj.critMultApplied !== undefined &&
                proj.critMultApplied > 1
                  ? { critMultApplied: proj.critMultApplied }
                  : {}),
                ...(proj.gearshiftBonusCrit !== undefined && proj.gearshiftBonusCrit > 0
                  ? { gearshiftBonusCrit: proj.gearshiftBonusCrit }
                  : {}),
                ...(proj.inRedline ? { inRedline: true } : {}),
                ...(proj.inLaw3Hot ? { inLaw3Hot: true } : {}),
                pierceLeft: 0,
                piercedCount: 0,
                bouncesLeft: proj.bouncesLeft - 1,
                bouncedCount: proj.bouncedCount + 1,
                isRicochetShot: true,
                ricochetTargetId: childTarget.id,
                armorShredBonus: childArmorShredBonus,
                ...(proj.armorShredMult !== undefined
                  ? { armorShredMult: proj.armorShredMult }
                  : {}),
                ...(proj.coldBoreShieldDamageMult !== undefined &&
                Number.isFinite(proj.coldBoreShieldDamageMult) &&
                proj.coldBoreShieldDamageMult > 1
                  ? {
                      coldBoreShieldDamageMult: sanitizeFinite(
                        proj.coldBoreShieldDamageMult,
                        1,
                        1,
                        1.6,
                      ),
                    }
                  : {}),
                ...(proj.oddShieldDamageMult !== undefined &&
                Number.isFinite(proj.oddShieldDamageMult) &&
                proj.oddShieldDamageMult > 1
                  ? {
                      oddShieldDamageMult: sanitizeFinite(
                        proj.oddShieldDamageMult,
                        1,
                        1,
                        1.6,
                      ),
                    }
                  : {}),
                hitIds: childExcludeIds.slice(),
                lifeTicks: 0,
                ...(proj.knockback !== undefined && proj.knockback > 0
                  ? { knockback: proj.knockback }
                  : {}),
              };
              spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
              spawnedRicochetCount += 1;
              pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
              pendingRicochetTargetsScratch[pendingRicochetCount] = childTarget;
              pendingRicochetSpeedsScratch[pendingRicochetCount] = childSpeed;
              pendingRicochetCount += 1;
              proj.bouncesLeft = 0;
            }
          }
          proj.pierceLeft -= 1;
          proj.piercedCount += 1;
          if (proj.totalPiercedCount !== undefined) {
            proj.totalPiercedCount = Math.min(
              1_000,
              Math.max(
                proj.piercedCount,
                Math.trunc(sanitizeFinite(proj.totalPiercedCount, 0, 0, 1_000)) + 1,
              ),
            );
          }
        } else if (proj.bouncesLeft > 0) {
          const ricochetVel = resolveRicochetVelocity(
            state,
            proj,
            candidate,
            proj.hitIds,
            ricochetWorldRadius,
            ricochetMaxDistSq,
            preHitX,
            preHitY,
          );

          if (ricochetVel !== null) {
            const bounceTarget = ricochetVel.target;
            const bounceSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
            proj.x = candidate.hitX;
            proj.y = candidate.hitY;
            // Segment up to candidate.tHit was already checked for pylon relay before impact
            pylonChecked = true;
            proj.prevX = candidate.hitX;
            proj.prevY = candidate.hitY;
            proj.vx = ricochetVel.vx;
            proj.vy = ricochetVel.vy;
            proj.bouncesLeft -= 1;
            proj.bouncedCount += 1;
            proj.piercedCount = 0;
            proj.totalPiercedCount = undefined;
            proj.isRicochetShot = true;
            if (proj.hasWallBounced === true) {
              const bankedShredToStrip = clamp(
                sanitizeFinite(
                  state.expansionMods?.guardrailBankedArmorShredBonus ?? 0,
                  0,
                  0,
                  1,
                ),
                0,
                1,
              );
              proj.armorShredBonus = clamp(
                sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1) - bankedShredToStrip,
                0,
                1,
              );
            }
            proj.hasWallBounced = false;
            proj.farZoneHitQualified = undefined;
            proj.fissionExemptIds = undefined;
            proj.fissionExemptUntilTicks = undefined;
            proj.fissionExemptUntilTick = undefined;
            proj.ricochetTargetId = bounceTarget.id;
            proj.coldBoreJointDirectMult = undefined;
            proj.coldBoreArmorShredBaked = undefined;
            proj.offspringPrimedCritMult = undefined;
            proj.baseDamage = sanitizeFinite(proj.baseDamage, proj.damage, 0) * distMult;
            proj.damage = proj.baseDamage * ricochetBouncedMult;
            proj.maxRange = undefined;
            proj.optimalRangeMax = undefined;
            proj.farRangeDamageMult = undefined;
            proj.isAegisForgeShot = undefined;
            proj.isHighThrottleShot = undefined;
            pendingRicochetProjsScratch[pendingRicochetCount] = proj;
            pendingRicochetTargetsScratch[pendingRicochetCount] = bounceTarget;
            pendingRicochetSpeedsScratch[pendingRicochetCount] = bounceSpeed;
            pendingRicochetCount += 1;
            consumed = false;
            break;
          }

          proj.x = candidate.hitX;
          proj.y = candidate.hitY;
          consumed = true;
          break;
        } else {
          proj.x = candidate.hitX;
          proj.y = candidate.hitY;
          consumed = true;
          break;
        }
      }
    }

    if (
      !consumed &&
      runSpatiallyOrderedDeployablePass(state, proj, events, undefined, !pylonChecked)
    ) {
      consumed = true;
    }

    if (!consumed && proj.bouncedCount === 0 && wallContactSide !== null) {
      commitGuardrailBounce(state, proj, wallContactSide, events);
      proj.fissionExemptIds = undefined;
      proj.fissionExemptUntilTicks = undefined;
      proj.fissionExemptUntilTick = undefined;
      if (
        proj.maxRange !== undefined &&
        proj.maxRange > 0 &&
        (proj.traveledDist ?? 0) < proj.maxRange
      ) {
        expiredByRange = false;
      }
    }

    if (expiredByRange && !consumed && proj.bouncedCount === 0) {
      consumed = true;
    }

    if (
      !consumed &&
      proj.x >= minX &&
      proj.x <= maxX &&
      proj.y >= minY &&
      proj.y <= maxY
    ) {
      projectiles[survivingWrite] = proj;
      survivingWrite += 1;
    } else {
      proj.consumed = true;
    }
  }

  projectiles.length = survivingWrite;
  for (let s = 0; s < spawnedRicochetCount; s += 1) {
    const child = spawnedRicochetsScratch[s]!;
    if (
      child.x >= minX &&
      child.x <= maxX &&
      child.y >= minY &&
      child.y <= maxY
    ) {
      projectiles.push(child);
    }
  }

  if (state.expansionMods?.hasTwinBeamFilament === true) {
    flushTwinBeamPendingVolleyIfReadyExpansion(state, events);
  }

  projGridActive = false;
  projGridState = null;
  projGridDisplaced = false;
  invalidateSplitPlacementBatch();

  if (projExpAnyAsherKilled) {
    let asherWrite = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.hp > 0) {
        ashers[asherWrite] = a;
        asherWrite += 1;
      } else {
        releaseAsherEmberCharges(state, a);
      }
    }
    ashers.length = asherWrite;
    pruneDeadPainShackles(state);
  }

  if (projKnockbackCount > 0) {
    for (let k = 0; k < projKnockbackCount; k += 1) {
      const entry = projKnockbackEntryPool[k]!;
      entry.originalY = entry.asher.y;
      entry.desiredX =
        entry.lateralShift !== 0 ? entry.asher.x + entry.lateralShift : undefined;
    }
    applySafeKnockbackBatch(state, projKnockbackEntryPool, false, projKnockbackCount);

    if (pendingRicochetCount > 0) {
      const defenseLineY = state.world.defenseLineY;
      const effectiveNonBossSpeedMult = resolveEffectiveNonBossSpeedMult(state);
      for (let r = 0; r < pendingRicochetCount; r += 1) {
        const rProj = pendingRicochetProjsScratch[r]!;
        const rTarget = pendingRicochetTargetsScratch[r]!;
        const rSpeed = pendingRicochetSpeedsScratch[r]!;
        if (
          rTarget.hp > 0 &&
          !isAsherProtectedFromDamage(rTarget, state.tick) &&
          rSpeed > 1e-6 &&
          rProj.x >= minX &&
          rProj.x <= maxX &&
          rProj.y >= minY &&
          rProj.y <= maxY &&
          hasQueuedProjKnockback(rTarget.id)
        ) {
          const dir = computeRicochetDirection(
            rProj.x,
            rProj.y,
            rTarget,
            rProj.vx,
            rProj.vy,
            rSpeed,
            defenseLineY,
            state.world.roadLeft,
            state.world.roadRight,
            effectiveNonBossSpeedMult,
          );
          rProj.vx = dir.nx * rSpeed;
          rProj.vy = dir.ny * rSpeed;
        }
      }
    }
  }
}

function canStationaryLateralSeparate(asher: Asher): boolean {
  return (
    !asher.isBoss &&
    asher.speed > 0 &&
    (asher.stopRange ?? 0) > 0 &&
    (asher.stunTicksLeft ?? 0) <= 0
  );
}

function computeBossEffectiveStepY(m: Asher): number {
  if ((m.phaseTransitionTicks ?? 0) > 0 || (m.chargeInterruptStaggerTicks ?? 0) > 0) {
    return 0;
  }
  return Math.max(m.vy, m.speed) * computeEffectiveSnareMult(m) * FIXED_DT;
}

function shouldDepartingBossYield(
  boss: Asher,
  s: Asher,
  moving: readonly Asher[],
): boolean {
  const sumR = boss.radius + s.radius;
  if (s.y - boss.y > -sumR * 0.62 || movingBossCount <= 1) {
    return false;
  }
  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const m2 = moving[movingBossIndicesScratch[bi]!]!;
    if (m2.id === boss.id || isBossEntering(m2)) {
      continue;
    }
    const m2SumR = s.radius + m2.radius;
    const m2StepY = movingBossStepYScratch[bi]!;
    const m2Band = m2SumR * ASHER_SEPARATION_RATIO + Math.max(24, m2StepY * 45) + 40;
    if (m2.y <= s.y + m2SumR * 0.62 && m2.y >= s.y - m2Band) {
      return true;
    }
  }
  return false;
}

function clampStationarySepStep(
  selfIdx: number,
  partnerIdx: number,
  s: Asher,
  dir: number,
  stationary: readonly Asher[],
  stationaryLen: number,
  moving: readonly Asher[],
  movingLen: number,
): void {
  const step = sepHelperF64Scratch[0]!;
  if (step <= 1e-6 || dir === 0) {
    sepHelperF64Scratch[0] = 0;
    return;
  }
  let clamped = step;
  const sx = s.x;
  const sy = s.y;
  const sr = s.radius;
  // Never shove a stationary unit into a moving Boss (< 0.62 * sumR or approaching Boss corridor)
  if (movingBossCount > 0) {
    for (let bi = 0; bi < movingBossCount; bi += 1) {
      const m = moving[movingBossIndicesScratch[bi]!]!;
      const sumR = sr + m.radius;
      if (sumR <= 0) {
        continue;
      }
      const reqDist = sumR * 0.62;
      const dy = m.y - sy;
      const inBossCorridor =
        !isBossEntering(m) &&
        dy < 0 &&
        -dy <=
          sumR * ASHER_SEPARATION_RATIO +
            Math.max(24, movingBossStepYScratch[bi]! * 45) +
            40;
      if ((dy < reqDist && dy > -reqDist) || inBossCorridor) {
        const dxDir = (m.x - sx) * dir;
        if (dxDir > 1e-6) {
          const reqDx = inBossCorridor
            ? reqDist
            : Math.sqrt(Math.max(0, reqDist * reqDist - dy * dy));
          const avail = dxDir - reqDx;
          if (avail < clamped) {
            clamped = avail > 0 ? avail : 0;
            if (clamped <= 1e-6) {
              sepHelperF64Scratch[0] = 0;
              return;
            }
          }
        }
      }
    }
  }
  // Never shove a stationary unit into a living non-boss mover (< 0.68 * sumR) — fine-grid pruned
  if (movingLen > 0 && movingNonBossCount > 0) {
    const maxReqM = (sr + movingNonBossMaxR) * 0.68;
    if (maxReqM > 0) {
      const cMinY = fineGridCellY(sy - maxReqM);
      const cMaxY = fineGridCellY(sy + maxReqM);
      const cMinX = fineGridCellX(dir > 0 ? sx : sx - (clamped + maxReqM));
      const cMaxX = fineGridCellX(dir > 0 ? sx + (clamped + maxReqM) : sx);
      for (let cy = cMinY; cy <= cMaxY; cy += 1) {
        const rowOff = cy * FINE_GRID_COLS;
        for (let cx = cMinX; cx <= cMaxX; cx += 1) {
          let mi = movingFineGridHead[rowOff + cx]!;
          while (mi !== -1) {
            const sumR = sr + mRScratch[mi]!;
            if (sumR > 0) {
              const reqDist = sumR * 0.68;
              const dy = mYScratch[mi]! - sy;
              if (dy < reqDist && dy > -reqDist) {
                const dxDir = (mXScratch[mi]! - sx) * dir;
                if (dxDir > 1e-6) {
                  const delta = dxDir - clamped;
                  const r2 = reqDist * reqDist - dy * dy;
                  if (delta <= 0 || delta * delta <= r2 + 1e-9) {
                    const reqDx = Math.sqrt(r2 > 0 ? r2 : 0);
                    const avail = dxDir - reqDx;
                    if (avail < clamped) {
                      clamped = avail > 0 ? avail : 0;
                      if (clamped <= 1e-6) {
                        sepHelperF64Scratch[0] = 0;
                        return;
                      }
                    }
                  }
                }
              }
            }
            mi = movingFineGridNext[mi]!;
          }
        }
      }
    }
  }
  // Never shove a stationary unit through or crushingly into another stationary neighbor on the push side
  if (stationaryLen > 1) {
    const maxReqS = (sr + statIndexMaxR) * 0.85;
    if (maxReqS > 0) {
      const bMin = yBandIdx(sy - maxReqS - 1e-9);
      const bMax = yBandIdx(sy + maxReqS + 1e-9);
      for (let b = bMin; b <= bMax; b += 1) {
        let k = statYBandHead[b]!;
        while (k !== -1) {
          if (k !== selfIdx && k !== partnerIdx) {
            const w = stationary[k]!;
            const sumR = sr + w.radius;
            if (sumR > 0) {
              const reqDist = statCanSepScratch[k] !== 0 ? sumR * 0.68 : sumR * 0.85;
              const dy = w.y - sy;
              if (dy < reqDist && dy > -reqDist) {
                const dxDir = (w.x - sx) * dir;
                if (dxDir > 1e-6) {
                  const delta = dxDir - clamped;
                  const r2 = reqDist * reqDist - dy * dy;
                  if (delta <= 0 || delta * delta <= r2 + 1e-9) {
                    const reqDx = Math.sqrt(r2 > 0 ? r2 : 0);
                    const avail = dxDir - reqDx;
                    if (avail < clamped) {
                      clamped = avail > 0 ? avail : 0;
                      if (clamped <= 1e-6) {
                        sepHelperF64Scratch[0] = 0;
                        return;
                      }
                    }
                  }
                }
              }
            }
          }
          k = statYBandNext[k]!;
        }
      }
    }
  }
  sepHelperF64Scratch[0] = clamped;
}

function separateStationaryRangedAshers(
  stationary: readonly Asher[],
  stationaryPreXs: Float64Array,
  moving: readonly Asher[],
  roadLeft: number,
  roadRight: number,
  midX: number,
): void {
  const stationaryLen = stationary.length;
  if (stationaryLen < 2) {
    return;
  }

  let hasSeparable = false;
  for (let i = 0; i < stationaryLen; i += 1) {
    if (statCanSepScratch[i] !== 0) {
      hasSeparable = true;
      break;
    }
  }
  if (!hasSeparable) {
    return;
  }

  const movingLen = moving.length;
  for (let pass = 0; pass < 3; pass += 1) {
    let hadOverlap = false;
    for (let i = 0; i < stationaryLen; i += 1) {
      const a = stationary[i]!;
      const canA = statCanSepScratch[i] !== 0;
      const preXA = stationaryPreXs[i]!;
      for (let j = i + 1; j < stationaryLen; j += 1) {
        const b = stationary[j]!;
        const canB = statCanSepScratch[j] !== 0;
        if (!canA && !canB) {
          continue;
        }
        const sumR = a.radius + b.radius;
        if (sumR <= 0) {
          continue;
        }
        const dy = a.y - b.y;
        if (Math.abs(dy) >= sumR) {
          continue;
        }
        const dx = a.x - b.x;
        const absDx = Math.abs(dx);
        const maxCushionSpan =
          movingNonBossCount > 0 ? 0.62 * (sumR + 2 * movingNonBossMaxR) + 1e-6 : 0;
        const checkCushion =
          pass < 2 &&
          canA &&
          canB &&
          movingLen > 0 &&
          absDx < sumR + 36 &&
          (absDx < sumR || absDx < maxCushionSpan - 1e-4);
        if (!checkCushion && absDx >= sumR) {
          continue;
        }
        let targetAbsDx = Math.sqrt(Math.max(0, sumR * sumR - dy * dy));

        // On passes 0..1, avoid collapsing a lateral gap below safe clearance around a non-boss mover
        // already deep in the equator throat between two separable halted spitters; pass 2 strictly
        // preserves stationary-vs-stationary separation (dist >= sumR) as final authority.
        if (checkCushion && movingNonBossCount > 0 && maxCushionSpan > targetAbsDx) {
          const minX = a.x < b.x ? a.x : b.x;
          const maxX = a.x < b.x ? b.x : a.x;
          const maxDyA = (a.radius + movingNonBossMaxR) * 0.45;
          const cMinX = fineGridCellX(minX);
          const cMaxX = fineGridCellX(maxX);
          const cMinY = fineGridCellY(a.y - maxDyA);
          const cMaxY = fineGridCellY(a.y + maxDyA);
          for (let cy = cMinY; cy <= cMaxY; cy += 1) {
            const rowOff = cy * FINE_GRID_COLS;
            for (let cx = cMinX; cx <= cMaxX; cx += 1) {
              let mi = movingFineGridHead[rowOff + cx]!;
              while (mi !== -1) {
                const mx = mXScratch[mi]!;
                if (mx > minX && mx < maxX) {
                  const mr = mRScratch[mi]!;
                  const my = mYScratch[mi]!;
                  const sA = mr + a.radius;
                  const sB = mr + b.radius;
                  const dyA = my - a.y;
                  const dyB = my - b.y;
                  if (Math.abs(dyA) < sA * 0.45 && Math.abs(dyB) < sB * 0.45) {
                    const cA = 0.62 * sA;
                    const cB = 0.62 * sB;
                    if (cA + cB > targetAbsDx) {
                      const reqSpan =
                        cA === cB && dyA === dyB
                          ? Math.sqrt(Math.max(0, cA * cA - dyA * dyA)) * 2
                          : Math.sqrt(Math.max(0, cA * cA - dyA * dyA)) +
                            Math.sqrt(Math.max(0, cB * cB - dyB * dyB));
                      if (reqSpan > targetAbsDx) {
                        targetAbsDx = reqSpan;
                      }
                    }
                  }
                }
                mi = movingFineGridNext[mi]!;
              }
            }
          }
        }

        if (absDx >= targetAbsDx - 1e-4) {
          continue;
        }
        let weightA = canA && !canB ? 1 : !canA && canB ? 0 : b.radius / sumR;
        let weightB = canA && !canB ? 0 : !canA && canB ? 1 : a.radius / sumR;

        let dirX = 0;
        let neededDx = 0;
        if (weightA === 1 && weightB === 0) {
          const canPassLeft = b.x - targetAbsDx >= roadLeft + a.radius - 1e-3;
          const canPassRight = b.x + targetAbsDx <= roadRight - a.radius + 1e-3;
          if (!canPassLeft && canPassRight) {
            dirX = 1;
            neededDx = Math.max(0, targetAbsDx - dx);
          } else if (canPassLeft && !canPassRight) {
            dirX = -1;
            neededDx = Math.max(0, targetAbsDx + dx);
          } else {
            dirX =
              Math.abs(dx) > 1e-3
                ? dx > 0
                  ? 1
                  : -1
                : b.x < midX - 1e-3
                  ? 1
                  : b.x > midX + 1e-3
                    ? -1
                    : (a.id + b.id) % 2 === 0
                      ? 1
                      : -1;
            neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
          }
          const minImmovDist = sumR * 0.85 - 1e-3;
          const bIsStunned = !b.isBoss && (b.stunTicksLeft ?? 0) > 0;
          const minStunDist = sumR * 0.72 - 1e-3;
          if (
            (movingLen > 0 &&
              (bossPartDirScratch[i] === -dirX || bossPartDirScratch[i] === 2) &&
              dx * dx + dy * dy >= minImmovDist * minImmovDist) ||
            (bIsStunned &&
              dx * dirX < -1e-3 &&
              dx * dx + dy * dy >= minStunDist * minStunDist)
          ) {
            continue;
          }
        } else if (weightA === 0 && weightB === 1) {
          const dxBA = -dx;
          const canPassLeft = a.x - targetAbsDx >= roadLeft + b.radius - 1e-3;
          const canPassRight = a.x + targetAbsDx <= roadRight - b.radius + 1e-3;
          let bDirX = 0;
          if (!canPassLeft && canPassRight) {
            bDirX = 1;
            neededDx = Math.max(0, targetAbsDx - dxBA);
          } else if (canPassLeft && !canPassRight) {
            bDirX = -1;
            neededDx = Math.max(0, targetAbsDx + dxBA);
          } else {
            bDirX =
              Math.abs(dxBA) > 1e-3
                ? dxBA > 0
                  ? 1
                  : -1
                : a.x < midX - 1e-3
                  ? 1
                  : a.x > midX + 1e-3
                    ? -1
                    : (a.id + b.id) % 2 === 0
                      ? 1
                      : -1;
            neededDx = Math.max(0, targetAbsDx - Math.abs(dxBA));
          }
          const minImmovDist = sumR * 0.85 - 1e-3;
          const aIsStunned = !a.isBoss && (a.stunTicksLeft ?? 0) > 0;
          const minStunDist = sumR * 0.72 - 1e-3;
          if (
            (movingLen > 0 &&
              (bossPartDirScratch[j] === -bDirX || bossPartDirScratch[j] === 2) &&
              dx * dx + dy * dy >= minImmovDist * minImmovDist) ||
            (aIsStunned &&
              dxBA * bDirX < -1e-3 &&
              dx * dx + dy * dy >= minStunDist * minStunDist)
          ) {
            continue;
          }
          dirX = -bDirX;
        } else {
          if (Math.abs(dx) > 1e-3) {
            dirX = dx > 0 ? 1 : -1;
          } else {
            const avgX = (a.x + b.x) * 0.5;
            dirX =
              avgX < midX - 1e-3
                ? 1
                : avgX > midX + 1e-3
                  ? -1
                  : (a.id + b.id) % 2 === 0
                    ? 1
                    : -1;
          }
          neededDx = Math.max(0, targetAbsDx - Math.abs(dx));

          // R29-D1 + Boss clearance: Never close a sub-passable vise onto a moving Boss or an
          // already-present living mover vertically inside the spitter line when separating two
          // overlapping partable spitters — shift weight onto the clear side ONLY when that side
          // is clear of both road bounds and other stationary units. Boss protection takes priority
          // over regular movers because moving Bosses never yield laterally.
          const aFightsBossPart =
            movingLen > 0 && (bossPartDirScratch[i] === -dirX || bossPartDirScratch[i] === 2);
          const bFightsBossPart =
            movingLen > 0 && (bossPartDirScratch[j] === dirX || bossPartDirScratch[j] === 2);
          const minPartPackDist = sumR * 0.68 - 1e-3;
          const meetsPartPack = dx * dx + dy * dy >= minPartPackDist * minPartPackDist;
          if (aFightsBossPart && bFightsBossPart && meetsPartPack) {
            continue;
          }
          if (aFightsBossPart && !bFightsBossPart && canB && meetsPartPack) {
            weightA = 0;
            weightB = 1;
          } else if (bFightsBossPart && !aFightsBossPart && canA && meetsPartPack) {
            weightA = 1;
            weightB = 0;
          } else if (movingLen > 0 && neededDx > 1e-6) {
            let aClosesOnBoss = false;
            let bClosesOnBoss = false;
            let aClosesOnMover = false;
            let bClosesOnMover = false;
            for (let bi = 0; bi < movingBossCount; bi += 1) {
              const m = moving[movingBossIndicesScratch[bi]!]!;
              const aSumR = a.radius + m.radius;
              const aMinDist = aSumR * ASHER_SEPARATION_RATIO;
              if (!aClosesOnBoss && Math.abs(m.y - a.y) < aMinDist + 24) {
                const mdxA = (m.x - a.x) * dirX;
                if (mdxA > 0 && mdxA < aMinDist + 4) {
                  aClosesOnBoss = true;
                }
              }
              const bSumR = b.radius + m.radius;
              const bMinDist = bSumR * ASHER_SEPARATION_RATIO;
              if (!bClosesOnBoss && Math.abs(m.y - b.y) < bMinDist + 24) {
                const mdxB = (m.x - b.x) * -dirX;
                if (mdxB > 0 && mdxB < bMinDist + 4) {
                  bClosesOnBoss = true;
                }
              }
              if (aClosesOnBoss && bClosesOnBoss) {
                break;
              }
            }
            if (!aClosesOnBoss && !bClosesOnBoss && movingNonBossCount > 0) {
              const aMaxDy = (a.radius + movingNonBossMaxR) * 0.65;
              const aMaxDx = (a.radius + movingNonBossMaxR) * 1.15;
              const aCMinY = fineGridCellY(a.y - aMaxDy);
              const aCMaxY = fineGridCellY(a.y + aMaxDy);
              const aCMinX = fineGridCellX(dirX > 0 ? a.x : a.x - aMaxDx);
              const aCMaxX = fineGridCellX(dirX > 0 ? a.x + aMaxDx : a.x);
              for (let cy = aCMinY; cy <= aCMaxY && !aClosesOnMover; cy += 1) {
                const rowOff = cy * FINE_GRID_COLS;
                for (let cx = aCMinX; cx <= aCMaxX && !aClosesOnMover; cx += 1) {
                  let mi = movingFineGridHead[rowOff + cx]!;
                  while (mi !== -1) {
                    const m = moving[mi]!;
                    const aSumR = a.radius + m.radius;
                    if (Math.abs(m.y - a.y) < aSumR * 0.65) {
                      const mdxA = (m.x - a.x) * dirX;
                      if (mdxA > 0 && mdxA < aSumR * 1.15) {
                        aClosesOnMover = true;
                        break;
                      }
                    }
                    mi = movingFineGridNext[mi]!;
                  }
                }
              }
              const bDirX = -dirX;
              const bMaxDy = (b.radius + movingNonBossMaxR) * 0.65;
              const bMaxDx = (b.radius + movingNonBossMaxR) * 1.15;
              const bCMinY = fineGridCellY(b.y - bMaxDy);
              const bCMaxY = fineGridCellY(b.y + bMaxDy);
              const bCMinX = fineGridCellX(bDirX > 0 ? b.x : b.x - bMaxDx);
              const bCMaxX = fineGridCellX(bDirX > 0 ? b.x + bMaxDx : b.x);
              for (let cy = bCMinY; cy <= bCMaxY && !bClosesOnMover; cy += 1) {
                const rowOff = cy * FINE_GRID_COLS;
                for (let cx = bCMinX; cx <= bCMaxX && !bClosesOnMover; cx += 1) {
                  let mi = movingFineGridHead[rowOff + cx]!;
                  while (mi !== -1) {
                    const m = moving[mi]!;
                    const bSumR = b.radius + m.radius;
                    if (Math.abs(m.y - b.y) < bSumR * 0.65) {
                      const mdxB = (m.x - b.x) * bDirX;
                      if (mdxB > 0 && mdxB < bSumR * 1.15) {
                        bClosesOnMover = true;
                        break;
                      }
                    }
                    mi = movingFineGridNext[mi]!;
                  }
                }
              }
            }
            const shiftToB =
              (aClosesOnBoss && !bClosesOnBoss) ||
              (!aClosesOnBoss && !bClosesOnBoss && aClosesOnMover && !bClosesOnMover);
            const shiftToA =
              (bClosesOnBoss && !aClosesOnBoss) ||
              (!aClosesOnBoss && !bClosesOnBoss && bClosesOnMover && !aClosesOnMover);
            if (shiftToB) {
              const bDir = -dirX;
              const bRoom =
                bDir > 0 ? roadRight - b.radius - b.x : b.x - (roadLeft + b.radius);
              let bClearOfStat = bRoom >= neededDx - 1e-3;
              if (bClearOfStat) {
                const bMaxStatR = b.radius + statIndexMaxR;
                const sBMin = yBandIdx(b.y - bMaxStatR - 1e-9);
                const sBMax = yBandIdx(b.y + bMaxStatR + 1e-9);
                for (let sb = sBMin; sb <= sBMax && bClearOfStat; sb += 1) {
                  let k = statYBandHead[sb]!;
                  while (k !== -1) {
                    if (k !== i && k !== j) {
                      const w = stationary[k]!;
                      const wSumR = b.radius + w.radius;
                      const wdy = w.y - b.y;
                      if (Math.abs(wdy) < wSumR) {
                        const wdx = (w.x - b.x) * bDir;
                        if (
                          wdx > 0 &&
                          wdx - Math.sqrt(Math.max(0, wSumR * wSumR - wdy * wdy)) <
                            neededDx - 1e-3
                        ) {
                          bClearOfStat = false;
                          break;
                        }
                      }
                    }
                    k = statYBandNext[k]!;
                  }
                }
              }
              if (bClearOfStat) {
                weightA = 0;
                weightB = 1;
              }
            } else if (shiftToA) {
              const aRoom =
                dirX > 0 ? roadRight - a.radius - a.x : a.x - (roadLeft + a.radius);
              let aClearOfStat = aRoom >= neededDx - 1e-3;
              if (aClearOfStat) {
                const aMaxStatR = a.radius + statIndexMaxR;
                const sBMin = yBandIdx(a.y - aMaxStatR - 1e-9);
                const sBMax = yBandIdx(a.y + aMaxStatR + 1e-9);
                for (let sb = sBMin; sb <= sBMax && aClearOfStat; sb += 1) {
                  let k = statYBandHead[sb]!;
                  while (k !== -1) {
                    if (k !== i && k !== j) {
                      const w = stationary[k]!;
                      const wSumR = a.radius + w.radius;
                      const wdy = w.y - a.y;
                      if (Math.abs(wdy) < wSumR) {
                        const wdx = (w.x - a.x) * dirX;
                        if (
                          wdx > 0 &&
                          wdx - Math.sqrt(Math.max(0, wSumR * wSumR - wdy * wdy)) <
                            neededDx - 1e-3
                        ) {
                          aClearOfStat = false;
                          break;
                        }
                      }
                    }
                    k = statYBandNext[k]!;
                  }
                }
              }
              if (aClearOfStat) {
                weightA = 1;
                weightB = 0;
              }
            }
          }
        }

        hadOverlap = true;
        const pushX = Math.min(MAX_SEPARATION_X_STEP * 1.5, neededDx);
        if (pushX > 0) {
          const preXB = stationaryPreXs[j]!;
          const rawStepA = weightA > 0 ? pushX * weightA : 0;
          const rawStepB = weightB > 0 ? pushX * weightB : 0;
          let safeStepA = 0;
          if (rawStepA > 0) {
            sepHelperF64Scratch[0] = rawStepA;
            clampStationarySepStep(
              i,
              j,
              a,
              dirX,
              stationary,
              stationaryLen,
              moving,
              movingLen,
            );
            safeStepA = sepHelperF64Scratch[0]!;
          }
          let safeStepB = 0;
          if (rawStepB > 0) {
            sepHelperF64Scratch[0] = rawStepB;
            clampStationarySepStep(
              j,
              i,
              b,
              -dirX,
              stationary,
              stationaryLen,
              moving,
              movingLen,
            );
            safeStepB = sepHelperF64Scratch[0]!;
          }
          const nextAX = a.x + dirX * rawStepA;
          const nextBX = b.x - dirX * rawStepB;
          const clampedAX =
            weightA > 0
              ? clampMoverX(a.x + dirX * safeStepA, a.radius, preXA, roadLeft, roadRight)
              : a.x;
          const clampedBX =
            weightB > 0
              ? clampMoverX(b.x - dirX * safeStepB, b.radius, preXB, roadLeft, roadRight)
              : b.x;
          const blockedA = weightA > 0 ? nextAX - clampedAX : 0;
          const blockedB = weightB > 0 ? nextBX - clampedBX : 0;
          a.x = clampedAX;
          b.x = clampedBX;
          if (weightA > 0 && Math.abs(blockedB) > 1e-6) {
            const rebDirA = -blockedB > 0 ? 1 : -1;
            sepHelperF64Scratch[0] = Math.abs(blockedB);
            clampStationarySepStep(
              i,
              j,
              a,
              rebDirA,
              stationary,
              stationaryLen,
              moving,
              movingLen,
            );
            const rebStepA = sepHelperF64Scratch[0]!;
            if (rebStepA > 1e-6) {
              a.x = clampMoverX(a.x + rebDirA * rebStepA, a.radius, preXA, roadLeft, roadRight);
            }
          }
          if (weightB > 0 && Math.abs(blockedA) > 1e-6) {
            const rebDirB = -blockedA > 0 ? 1 : -1;
            sepHelperF64Scratch[0] = Math.abs(blockedA);
            clampStationarySepStep(
              j,
              i,
              b,
              rebDirB,
              stationary,
              stationaryLen,
              moving,
              movingLen,
            );
            const rebStepB = sepHelperF64Scratch[0]!;
            if (rebStepB > 1e-6) {
              b.x = clampMoverX(b.x + rebDirB * rebStepB, b.radius, preXB, roadLeft, roadRight);
            }
          }
        }
      }
    }
    if (!hadOverlap) {
      break;
    }
  }
}

function computeStationaryPackedBound(
  selfIdx: number,
  s: Asher,
  dir: number,
  stationary: readonly Asher[],
  _stationaryLen: number,
  moving: readonly Asher[],
  _movingLen: number,
  bossId: number,
  hasOtherActiveBoss: boolean,
): void {
  const bossX = sepHelperF64Scratch[0]!;
  const roadLeft = sepHelperF64Scratch[1]!;
  const roadRight = sepHelperF64Scratch[2]!;
  const sy = s.y;
  const sx = s.x;
  const sr = s.radius;
  const dirBit = dir > 0 ? 1 : 0;
  let anchorEdgeX = dir < 0 ? roadLeft + sr : roadRight - sr;
  let nearestImmovX = dir < 0 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  let hasImmov = false;
  const hasAnyImmovStat = immovStatCount > 0;
  let nearestBoss: Asher | null = null;
  let innerMoverSepWidth = 0;
  let hasMoverAnchor = false;
  let anchorMoverIdx = 0x7fffffff;

  // Immovable stationary units only (0 iterations in common spitter-only ticks)
  for (let ii = 0; ii < immovStatCount; ii += 1) {
    const k = immovStatIndicesScratch[ii]!;
    if (k === selfIdx) {
      continue;
    }
    const w = stationary[k]!;
    const sumR = sr + w.radius;
    if (sumR <= 0 || Math.abs(w.y - sy) >= sumR) {
      continue;
    }
    const dxDir = (w.x - sx) * dir;
    if (dxDir > 1e-6) {
      const wFloor = w.x - dir * (sumR * 0.85);
      if (dir < 0 ? wFloor > anchorEdgeX : wFloor < anchorEdgeX) {
        anchorEdgeX = wFloor;
        nearestImmovX = w.x;
        hasImmov = true;
        nearestBoss = null;
        hasMoverAnchor = false;
      }
    }
  }

  // Collect all separable stationary units vertically overlapping s & non-boss movers in s's band
  // ONCE per unique (sy, sr) per Boss in strictly ascending index order.
  if (
    cachedOuterBandGen !== packedMoverOnlyGen ||
    cachedOuterBandSY !== sy ||
    cachedOuterBandSR !== sr
  ) {
    const maxStatBandR = (sr > 0 ? sr : 0) + statIndexMaxR;
    const rawStatCount = collectSortedYBands(
      statYBandHead,
      statYBandNext,
      yBandIdx(sy - maxStatBandR - 1e-9),
      yBandIdx(sy + maxStatBandR + 1e-9),
      cachedOuterStatBandScratch,
    );
    let partStatLen = 0;
    for (let si = 0; si < rawStatCount; si += 1) {
      const k = cachedOuterStatBandScratch[si]!;
      if (statCanSepScratch[k] === 0) {
        continue;
      }
      const w = stationary[k]!;
      const swSumR = sr + w.radius;
      if (swSumR <= 0 || Math.abs(w.y - sy) >= swSumR) {
        continue;
      }
      cachedOuterStatBandScratch[partStatLen] = k;
      partStatLen += 1;
    }
    cachedOuterBandSCount = partStatLen;
    if (movingNonBossCount > 0) {
      const maxMR = (sr > 0 ? sr : 0) + movingNonBossMaxR;
      cachedOuterBandMCount = collectSortedYBands(
        movingYBandHead,
        movingYBandNext,
        yBandIdx(sy - (maxMR * 1.8 + 24) - 1e-9),
        yBandIdx(sy + maxMR * 0.62 + 1e-9),
        movingBandOuterScratch,
      );
    } else {
      cachedOuterBandMCount = 0;
    }
    cachedOuterBandGen = packedMoverOnlyGen;
    cachedOuterBandSY = sy;
    cachedOuterBandSR = sr;
  }
  const partStatSYLen = cachedOuterBandSCount;

  // Coexisting non-boss movers in s's vertical band (strictly ascending mi order)
  if (cachedOuterBandMCount > 0) {
    const mBandCount = cachedOuterBandMCount;
    for (let bi = 0; bi < mBandCount; bi += 1) {
      const mi = movingBandOuterScratch[bi]!;
      const mId = mIdScratch[mi]!;
      if (mId === bossId) {
        continue;
      }
      const mR = mRScratch[mi]!;
      const sumR = sr + mR;
      if (sumR <= 0) {
        continue;
      }
      const mY = mYScratch[mi]!;
      const clearDist = sumR * 0.62;
      if (mY >= sy + clearDist || mY < sy - (sumR * 1.8 + 24)) {
        continue;
      }
      const mX = mXScratch[mi]!;
      if ((mX - sx) * dir <= 1e-6) {
        if (
          (sx - bossX) * dir > 1e-6 &&
          (mX - bossX) * dir > -1e-6 &&
          (sx - mX) * dir >= -1e-6 &&
          Math.abs(mY - sy) >= clearDist
        ) {
          innerMoverSepWidth += mW72Scratch[mi]!;
        }
        continue;
      }

      // Tick+Boss-scoped zero-GC cache for (mEffMaxX, mOuterBoss) — bit-identical across all spitters
      // sharing (sy, sr) because (m.x - sx) * dir > 1e-6 guarantees w = s is never included in mPackedOuter.
      const slot = (mi << 1) | dirBit;
      let mEffMaxX = 0;
      let mOuterBoss: Asher | null;
      if (
        packedBoundSlotGen[slot] === packedBoundCacheGen &&
        packedBoundSlotSY[slot] === sy &&
        packedBoundSlotSR[slot] === sr
      ) {
        mEffMaxX = packedBoundSlotEffMaxX[slot]!;
        const obIdx = packedBoundSlotOuterBossIdx[slot]!;
        mOuterBoss = obIdx >= 0 ? moving[obIdx]! : null;
      } else {
        let mOuterEdgeX = dir > 0 ? roadRight - mR : roadLeft + mR;
        let mOuterAnchorX = dir > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
        let hasMOuterAnchor = false;
        let mOuterBossIdx = -1;

        if (hasAnyImmovStat) {
          for (let ii = 0; ii < immovStatCount; ii += 1) {
            const k = immovStatIndicesScratch[ii]!;
            if (k === selfIdx) {
              continue;
            }
            const w = stationary[k]!;
            const wmSumR = mR + w.radius;
            if (
              wmSumR <= 0 ||
              (Math.abs(w.y - mY) >= wmSumR && Math.abs(w.y - sy) >= sr + w.radius)
            ) {
              continue;
            }
            if ((w.x - mX) * dir > 1e-6) {
              const wFloor = w.x - dir * (wmSumR * 0.68);
              if (dir < 0 ? wFloor > mOuterEdgeX : wFloor < mOuterEdgeX) {
                mOuterEdgeX = wFloor;
                mOuterAnchorX = w.x;
                hasMOuterAnchor = true;
                mOuterBossIdx = -1;
              }
            }
          }
        }

        if (hasOtherActiveBoss) {
          for (let ob = 0; ob < movingBossCount; ob += 1) {
            const oi = movingBossIndicesScratch[ob]!;
            if (oi === mi) {
              continue;
            }
            const o = moving[oi]!;
            if (o.id === bossId || isBossEntering(o)) {
              continue;
            }
            const omSumR = mR + o.radius;
            if (omSumR <= 0 || (o.x - mX) * dir <= 1e-6) {
              continue;
            }
            const oStepY = movingBossStepYScratch[ob]!;
            const oBand = omSumR * ASHER_SEPARATION_RATIO + Math.max(24, oStepY * 45) + 40;
            if (o.y < Math.min(mY, sy) - oBand || o.y > Math.max(mY, sy) + omSumR) {
              continue;
            }
            const oFloor = o.x - dir * (omSumR * 0.62);
            if (dir < 0 ? oFloor > mOuterEdgeX : oFloor < mOuterEdgeX) {
              mOuterEdgeX = oFloor;
              mOuterAnchorX = o.x;
              hasMOuterAnchor = true;
              mOuterBossIdx = o.y <= sy ? oi : -1;
            }
          }
        }

        let mPackedOuter = 0;
        if (!hasMOuterAnchor) {
          ensurePackedMoverOnlyCache();
          mPackedOuter = packedMoverOnlySlotVal[slot]!;
        } else if (movingYBandMin <= movingYBandMax) {
          const omMaxR = (mR > 0 ? mR : 0) + movingNonBossMaxR;
          let omBMin = yBandIdx(mY - omMaxR - 1e-9);
          let omBMax = yBandIdx(mY + omMaxR + 1e-9);
          if (omBMin < movingYBandMin) omBMin = movingYBandMin;
          if (omBMax > movingYBandMax) omBMax = movingYBandMax;
          let oCount = 0;
          if (omBMin <= omBMax) {
            if (
              cachedMovingInnerGen === packedMoverOnlyGen &&
              cachedMovingInnerBMin === omBMin &&
              cachedMovingInnerBMax === omBMax
            ) {
              oCount = cachedMovingInnerCount;
            } else {
              oCount = collectSortedYBands(
                movingYBandHead,
                movingYBandNext,
                omBMin,
                omBMax,
                movingBandInnerScratch,
              );
              cachedMovingInnerGen = packedMoverOnlyGen;
              cachedMovingInnerBMin = omBMin;
              cachedMovingInnerBMax = omBMax;
              cachedMovingInnerCount = oCount;
            }
          }
          for (let obi = 0; obi < oCount; obi += 1) {
            const oi = movingBandInnerScratch[obi]!;
            if (oi === mi || mIdScratch[oi] === bossId) {
              continue;
            }
            const omSumR = mR + mRScratch[oi]!;
            if (omSumR <= 0 || Math.abs(mYScratch[oi]! - mY) >= omSumR) {
              continue;
            }
            const oX = mXScratch[oi]!;
            if ((oX - mX) * dir <= 1e-6) {
              continue;
            }
            if (dir < 0 ? oX <= mOuterAnchorX : oX >= mOuterAnchorX) {
              continue;
            }
            mPackedOuter += mW72Scratch[oi]!;
          }
        }

        for (let si = 0; si < partStatSYLen; si += 1) {
          const k = cachedOuterStatBandScratch[si]!;
          const w = stationary[k]!;
          if ((w.x - mX) * dir < -1e-6) {
            continue;
          }
          if (hasMOuterAnchor && (dir < 0 ? w.x <= mOuterAnchorX : w.x >= mOuterAnchorX)) {
            continue;
          }
          mPackedOuter += 2 * w.radius * 0.72;
        }

        mEffMaxX = mOuterEdgeX - dir * mPackedOuter;
        mOuterBoss = mOuterBossIdx >= 0 ? moving[mOuterBossIdx]! : null;
        packedBoundSlotGen[slot] = packedBoundCacheGen;
        packedBoundSlotSY[slot] = sy;
        packedBoundSlotSR[slot] = sr;
        packedBoundSlotEffMaxX[slot] = mEffMaxX;
        packedBoundSlotOuterBossIdx[slot] = mOuterBossIdx;
      }

      const clearX =
        mY > sy
          ? Math.sqrt(Math.max(0, clearDist * clearDist - (mY - sy) * (mY - sy)))
          : clearDist;
      const mFloor = mEffMaxX - dir * clearX;
      if (dir < 0 ? mFloor > anchorEdgeX : mFloor < anchorEdgeX) {
        anchorEdgeX = mFloor;
        nearestImmovX = mX;
        hasImmov = true;
        nearestBoss = mOuterBoss;
        hasMoverAnchor = true;
        anchorMoverIdx = mi;
      }
    }
  }

  // Coexisting other moving Bosses (O(B) instead of O(M))
  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const mi = movingBossIndicesScratch[bi]!;
    const m = moving[mi]!;
    if (m.id === bossId || isBossEntering(m)) {
      continue;
    }
    const sumR = sr + m.radius;
    if (sumR <= 0) {
      continue;
    }
    const dxDir = (m.x - sx) * dir;
    if (dxDir <= 1e-6) {
      continue;
    }
    const mStepY = movingBossStepYScratch[bi]!;
    const mBand = sumR * ASHER_SEPARATION_RATIO + Math.max(24, mStepY * 45) + 40;
    if (m.y < sy - mBand) {
      continue;
    }
    let betweenWidth = 0;
    for (let si = 0; si < partStatSYLen; si += 1) {
      const k = cachedOuterStatBandScratch[si]!;
      if (k === selfIdx) {
        continue;
      }
      const w = stationary[k]!;
      if ((w.x - sx) * dir <= 1e-6 || (m.x - w.x) * dir <= 1e-6) {
        continue;
      }
      betweenWidth += 2 * w.radius * 0.68;
    }
    const clearDist = sumR * 0.62;
    let clearX = clearDist;
    let futureDy = m.y - sy;
    if (m.y > sy || betweenWidth <= 1e-6) {
      const estTicks = Math.max(0, (dxDir - clearDist - betweenWidth) / MAX_TICK_LATERAL_STEP);
      futureDy = m.y + mStepY * estTicks - sy;
      if (futureDy >= clearDist) {
        continue;
      }
      if (futureDy > 0) {
        clearX = Math.sqrt(Math.max(0, clearDist * clearDist - futureDy * futureDy));
      }
    }
    const mFloor = m.x - dir * clearX;
    if (
      (dir < 0 ? mFloor > anchorEdgeX : mFloor < anchorEdgeX) ||
      (mFloor === anchorEdgeX && hasMoverAnchor && mi < anchorMoverIdx)
    ) {
      anchorEdgeX = mFloor;
      nearestImmovX = m.x;
      hasImmov = true;
      nearestBoss = m.y <= sy && futureDy <= 0 ? m : null;
      hasMoverAnchor = true;
      anchorMoverIdx = mi;
    }
  }

  let sepWidth = 0;
  for (let si = 0; si < partStatSYLen; si += 1) {
    const k = cachedOuterStatBandScratch[si]!;
    if (k === selfIdx) {
      continue;
    }
    const w = stationary[k]!;
    const dxDir = (w.x - sx) * dir;
    if (dxDir <= 1e-6) {
      continue;
    }
    if (hasImmov && (dir < 0 ? w.x <= nearestImmovX : w.x >= nearestImmovX)) {
      continue;
    }
    sepWidth += 2 * w.radius * 0.68;
  }

  // When the tightest anchor in `dir` is another moving Boss (e.g., wall-side dual-Boss or
  // 3-Boss chain), walk outward across chained Boss pockets (up to 8 hops, zero allocations)
  // to propagate any far-side overflow into `sepWidth`, or credit actively relayable spitters
  // when `nearestBoss` has free far-side capacity and enough vertical time to relay them safely.
  if (nearestBoss !== null && sr > 0) {
    const unitStride = 2 * sr * 0.68;
    let hopBoss: Asher | null = nearestBoss;
    let prevHopX = sx;
    let hopCount = 0;
    while (hopBoss !== null && hopCount < 8) {
      const hbSumR = sr + hopBoss.radius;
      const farInnerEdge = hopBoss.x + dir * (hbSumR * 0.62);
      let farOuterEdge = dir < 0 ? roadLeft + sr : roadRight - sr;
      let farAnchorX = dir < 0 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
      let hasFarAnchor = false;
      let nextHopBoss: Asher | null = null;

      for (let ii = 0; ii < immovStatCount; ii += 1) {
        const k = immovStatIndicesScratch[ii]!;
        if (k === selfIdx) {
          continue;
        }
        const w = stationary[k]!;
        const wSumR = sr + w.radius;
        if (wSumR <= 0 || Math.abs(w.y - sy) >= wSumR) {
          continue;
        }
        if ((w.x - hopBoss.x) * dir > 1e-6) {
          const wFloor = w.x - dir * (wSumR * 0.85);
          if (dir < 0 ? wFloor > farOuterEdge : wFloor < farOuterEdge) {
            farOuterEdge = wFloor;
            farAnchorX = w.x;
            hasFarAnchor = true;
            nextHopBoss = null;
          }
        }
      }
      for (let bi = 0; bi < movingBossCount; bi += 1) {
        const m2 = moving[movingBossIndicesScratch[bi]!]!;
        if (m2.id === bossId || m2.id === hopBoss.id || isBossEntering(m2)) {
          continue;
        }
        const m2SumR = sr + m2.radius;
        if (m2SumR <= 0) {
          continue;
        }
        const m2StepY = movingBossStepYScratch[bi]!;
        const m2Band = m2SumR * ASHER_SEPARATION_RATIO + Math.max(24, m2StepY * 45) + 40;
        if (m2.y > sy + m2SumR * ASHER_SEPARATION_RATIO || m2.y < sy - m2Band) {
          continue;
        }
        if ((m2.x - hopBoss.x) * dir > 1e-6) {
          const m2Floor = m2.x - dir * (m2SumR * 0.62);
          if (dir < 0 ? m2Floor > farOuterEdge : m2Floor < farOuterEdge) {
            farOuterEdge = m2Floor;
            farAnchorX = m2.x;
            hasFarAnchor = true;
            nextHopBoss = m2.y <= sy ? m2 : null;
          }
        }
      }

      let farSepWidth = 0;
      for (let si = 0; si < partStatSYLen; si += 1) {
        const k = cachedOuterStatBandScratch[si]!;
        if (k === selfIdx) {
          continue;
        }
        const w = stationary[k]!;
        if (dir < 0 ? w.x > hopBoss.x : w.x < hopBoss.x) {
          continue;
        }
        if (hasFarAnchor && (dir < 0 ? w.x <= farAnchorX : w.x >= farAnchorX)) {
          continue;
        }
        farSepWidth += 2 * w.radius * 0.68;
      }

      let relayableWidth = 0;
      const hbDy = sy - hopBoss.y;
      if (hbDy > 0) {
        let hbStepY = 0;
        for (let hbi = 0; hbi < movingBossCount; hbi += 1) {
          if (moving[movingBossIndicesScratch[hbi]!] === hopBoss) {
            hbStepY = movingBossStepYScratch[hbi]!;
            break;
          }
        }
        const hbMinDist = hbSumR * ASHER_SEPARATION_RATIO;
        const hbFastStepX = Math.max(MAX_SEPARATION_X_STEP, Math.min(3.9, hbStepY * 2.2));
        const hbInvCrossHypot = 1 / Math.sqrt(hbFastStepX * hbFastStepX + hbStepY * hbStepY);
        const hbSafeClear = hbSumR * 0.62;
        for (let si = 0; si < partStatSYLen; si += 1) {
          const k = cachedOuterStatBandScratch[si]!;
          if (k === selfIdx) {
            continue;
          }
          const w = stationary[k]!;
          if (
            hopCount === 0
              ? (w.x - prevHopX) * dir <= 1e-6
              : dir < 0
                ? w.x > prevHopX
                : w.x < prevHopX
          ) {
            continue;
          }
          const dw = (hopBoss.x - w.x) * dir;
          if (dw <= 1e-6 || dw >= hbMinDist) {
            continue;
          }
          const minCrossDist = (hbFastStepX * hbDy - hbStepY * dw) * hbInvCrossHypot;
          if (minCrossDist >= hbSafeClear - 1e-3) {
            relayableWidth += 2 * w.radius * 0.68;
          }
        }
      }

      const farSpan = (farInnerEdge - farOuterEdge) * -dir;
      const farCapWidth =
        farSpan >= -1e-3 ? (1 + Math.floor((farSpan + 1e-3) / unitStride)) * unitStride : 0;
      bossHopSepScratch[hopCount] = farSepWidth;
      bossHopCapScratch[hopCount] = farCapWidth;
      bossHopRelayableScratch[hopCount] = relayableWidth;
      prevHopX = hopBoss.x;
      hopCount += 1;
      hopBoss = nextHopBoss;
    }

    // Propagate demand inward from the outermost hop to hop 0, crediting each hop Boss's
    // actively relayable spitters (bounded by outer free capacity) before carrying overflow inward.
    let outerOverflow = 0;
    for (let h = hopCount - 1; h >= 0; h -= 1) {
      const hopDemand = bossHopSepScratch[h]! + outerOverflow;
      const hopCap = bossHopCapScratch[h]!;
      if (hopDemand > hopCap) {
        if (h > 0) {
          outerOverflow = hopDemand - hopCap;
        } else {
          sepWidth += hopDemand - hopCap;
        }
      } else {
        outerOverflow = 0;
        const farFreeWidth = hopCap - hopDemand;
        const relayableWidth = bossHopRelayableScratch[h]!;
        if (farFreeWidth >= unitStride - 1e-3 && relayableWidth > 1e-4) {
          if (h > 0) {
            const innerDemand = bossHopSepScratch[h - 1]!;
            const relayCredit = Math.min(innerDemand, Math.min(farFreeWidth, relayableWidth));
            bossHopSepScratch[h - 1] = innerDemand - relayCredit;
          } else if (sepWidth > 1e-4) {
            const relayCredit = Math.min(sepWidth, Math.min(farFreeWidth, relayableWidth));
            sepWidth -= relayCredit;
          }
        }
      }
    }
  }

  sepHelperF64Scratch[0] = anchorEdgeX - dir * (sepWidth + innerMoverSepWidth);
}

function computeMoverEffectiveOuterStopX(
  m: Asher,
  mi: number,
  excludeStatIdx: number,
  excludeBossId: number,
  dir: number,
  stationary: readonly Asher[],
  stationaryLen: number,
  moving: readonly Asher[],
  _movingLen: number,
): void {
  const roadLeft = sepHelperF64Scratch[6]!;
  const roadRight = sepHelperF64Scratch[7]!;
  const mMaxX = dir > 0 ? roadRight - m.radius : roadLeft + m.radius;
  let mEffMaxX = mMaxX;
  let outerAnchorEdgeX = mMaxX;
  let outerAnchorX = dir > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  let hasOuterAnchor = false;

  // Pass 1: anchor only on truly immovable outer bounds (road rail, immovable stationary units,
  // and other moving Bosses) so partable outer spitters never masquerade as rigid walls.
  for (let ii = 0; ii < immovStatCount; ii += 1) {
    const wIdx = immovStatIndicesScratch[ii]!;
    if (wIdx === excludeStatIdx) {
      continue;
    }
    const w = stationary[wIdx]!;
    const wmSumR = m.radius + w.radius;
    if (wmSumR <= 0) {
      continue;
    }
    const wReq = wmSumR * 0.68;
    const wdy = w.y - m.y;
    if (wdy >= wReq || wdy <= -wReq) {
      continue;
    }
    const wdx = (w.x - m.x) * dir;
    if (wdx <= 1e-6) {
      continue;
    }
    const wClearX = Math.sqrt(Math.max(0, wReq * wReq - wdy * wdy));
    const wStopX = w.x - dir * wClearX;
    if (dir > 0 ? wStopX < mEffMaxX : wStopX > mEffMaxX) {
      mEffMaxX = wStopX;
    }
    if (dir > 0 ? wStopX < outerAnchorEdgeX : wStopX > outerAnchorEdgeX) {
      outerAnchorEdgeX = wStopX;
      outerAnchorX = w.x;
      hasOuterAnchor = true;
    }
  }

  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const o = moving[movingBossIndicesScratch[bi]!]!;
    if (o.id === m.id || o.id === excludeBossId) {
      continue;
    }
    const omSumR = m.radius + o.radius;
    if (omSumR <= 0) {
      continue;
    }
    const oReq = omSumR * 0.62;
    const ody = o.y - m.y;
    const inOtherBossCorridor =
      !isBossEntering(o) &&
      ody < 0 &&
      -ody <=
        omSumR * ASHER_SEPARATION_RATIO +
          Math.max(24, movingBossStepYScratch[bi]! * 45) +
          40;
    if ((ody >= oReq || ody <= -oReq) && !inOtherBossCorridor) {
      continue;
    }
    const odx = (o.x - m.x) * dir;
    if (odx <= 1e-6) {
      continue;
    }
    const oClearX = inOtherBossCorridor
      ? oReq
      : Math.sqrt(Math.max(0, oReq * oReq - ody * ody));
    const oStopX = o.x - dir * oClearX;
    if (dir > 0 ? oStopX < mEffMaxX : oStopX > mEffMaxX) {
      mEffMaxX = oStopX;
    }
    if (dir > 0 ? oStopX < outerAnchorEdgeX : oStopX > outerAnchorEdgeX) {
      outerAnchorEdgeX = oStopX;
      outerAnchorX = o.x;
      hasOuterAnchor = true;
    }
  }

  // Pass 2: accumulate packed outer width of movable units (non-boss movers and partable
  // stationary units) lying between m and the true outer anchor.
  let packedOuterWidth = 0;
  if (movingNonBossCount > 0) {
    const slot = (mi << 1) | (dir > 0 ? 1 : 0);
    if (!hasOuterAnchor) {
      ensureOuterStopMoverCache(roadLeft, roadRight);
      mEffMaxX = outerStopMoverSlotEffX[slot]!;
      packedOuterWidth = outerStopMoverSlotWidth[slot]!;
    } else if (movingYBandMin <= movingYBandMax) {
      const mR = m.radius;
      const mX = m.x;
      const mY = m.y;
      const maxOReq = ((mR > 0 ? mR : 0) + movingNonBossMaxR) * 0.72;
      let oBMin = yBandIdx(mY - maxOReq - 1e-9);
      let oBMax = yBandIdx(mY + maxOReq + 1e-9);
      if (oBMin < movingYBandMin) oBMin = movingYBandMin;
      if (oBMax > movingYBandMax) oBMax = movingYBandMax;
      let oCount = 0;
      if (oBMin <= oBMax) {
        if (
          cachedMovingInnerGen === packedMoverOnlyGen &&
          cachedMovingInnerBMin === oBMin &&
          cachedMovingInnerBMax === oBMax
        ) {
          oCount = cachedMovingInnerCount;
        } else {
          oCount = collectSortedYBands(
            movingYBandHead,
            movingYBandNext,
            oBMin,
            oBMax,
            movingBandInnerScratch,
          );
          cachedMovingInnerGen = packedMoverOnlyGen;
          cachedMovingInnerBMin = oBMin;
          cachedMovingInnerBMax = oBMax;
          cachedMovingInnerCount = oCount;
        }
      }
      for (let obi = 0; obi < oCount; obi += 1) {
        const oi = movingBandInnerScratch[obi]!;
        const oId = mIdScratch[oi]!;
        if (oId === m.id || oId === excludeBossId) {
          continue;
        }
        const oR = mRScratch[oi]!;
        const omSumR = mR + oR;
        if (omSumR <= 0) {
          continue;
        }
        const oReq = omSumR * 0.72;
        const ody = mYScratch[oi]! - mY;
        if (ody >= oReq || ody <= -oReq) {
          continue;
        }
        const oX = mXScratch[oi]!;
        const odx = (oX - mX) * dir;
        if (odx <= 1e-6) {
          continue;
        }
        const oClearX = Math.sqrt(Math.max(0, oReq * oReq - ody * ody));
        const oStopX = oX - dir * oClearX;
        if (dir > 0 ? oStopX < mEffMaxX : oStopX > mEffMaxX) {
          mEffMaxX = oStopX;
        }
        if (dir > 0 ? oX < outerAnchorX : oX > outerAnchorX) {
          packedOuterWidth += mW72Scratch[oi]! * (oClearX / oReq);
        }
      }
    }
  }
  if (stationaryLen > 0) {
    const maxWReq = ((m.radius > 0 ? m.radius : 0) + statIndexMaxR) * 0.68;
    const sCount = collectSortedYBands(
      statYBandHead,
      statYBandNext,
      yBandIdx(m.y - maxWReq - 1e-9),
      yBandIdx(m.y + maxWReq + 1e-9),
      statBandScratch,
    );
    for (let si = 0; si < sCount; si += 1) {
      const wIdx = statBandScratch[si]!;
      if (wIdx === excludeStatIdx) {
        continue;
      }
      const w = stationary[wIdx]!;
      if (!canStationaryLateralSeparate(w)) {
        continue;
      }
      const wmSumR = m.radius + w.radius;
      if (wmSumR <= 0) {
        continue;
      }
      const wReq = wmSumR * 0.68;
      const wdy = w.y - m.y;
      if (wdy >= wReq || wdy <= -wReq) {
        continue;
      }
      const wdx = (w.x - m.x) * dir;
      if (wdx <= 1e-6) {
        continue;
      }
      if (hasOuterAnchor && (dir > 0 ? w.x >= outerAnchorX : w.x <= outerAnchorX)) {
        continue;
      }
      const wClearX = Math.sqrt(Math.max(0, wReq * wReq - wdy * wdy));
      packedOuterWidth += 2 * w.radius * 0.68 * (wClearX / wReq);
    }
  }
  if (packedOuterWidth > 1e-6) {
    const packedStopX = outerAnchorEdgeX - dir * packedOuterWidth;
    if (dir > 0 ? packedStopX < mEffMaxX : packedStopX > mEffMaxX) {
      mEffMaxX = packedStopX;
    }
  }

  sepHelperF64Scratch[5] = mEffMaxX;
}

function computeRailPinnedMoverDirectOverlapRoom(
  uIdx: number,
  u: Asher,
  m: Asher,
  mi: number,
  boss: Asher,
  bossSource: Asher,
  dir: number,
  stationary: readonly Asher[],
  stationaryLen: number,
  moving: readonly Asher[],
  movingLen: number,
): void {
  const mSumR = u.radius + m.radius;
  const mFloorDist = mSumR * 0.60;
  const mdy = m.y - u.y;
  if (mdy >= mFloorDist || mdy <= -mFloorDist) {
    sepHelperF64Scratch[4] = Number.POSITIVE_INFINITY;
    return;
  }
  const mdx = (m.x - u.x) * dir;
  if (mdx <= -1e-3) {
    sepHelperF64Scratch[4] = Number.POSITIVE_INFINITY;
    return;
  }
  computeMoverEffectiveOuterStopX(
    m,
    mi,
    uIdx,
    boss.id,
    dir,
    stationary,
    stationaryLen,
    moving,
    movingLen,
  );
  const mEffMaxX = sepHelperF64Scratch[5]!;
  let reqDxM = Math.sqrt(Math.max(0, mFloorDist * mFloorDist - mdy * mdy));
  if (mdy < 0 && -mdy < mSumR * 0.55) {
    const upperFloor = mSumR * 0.58;
    if (upperFloor > reqDxM) {
      reqDxM = upperFloor;
    }
  }
  const effTargetMX =
    dir > 0
      ? Math.min(mEffMaxX, m.x + MAX_SEPARATION_X_STEP * 0.75)
      : Math.max(mEffMaxX, m.x - MAX_SEPARATION_X_STEP * 0.75);
  const effDx = (effTargetMX - u.x) * dir;
  if (effDx - reqDxM >= MAX_TICK_LATERAL_STEP) {
    sepHelperF64Scratch[4] = effDx - reqDxM;
    return;
  }
  const corridor = (mEffMaxX - boss.x) * dir;
  if (corridor > 1e-3) {
    let innerChainWidth = 0;
    const maxWR = (u.radius > 0 ? u.radius : 0) + statIndexMaxR;
    const sCount = collectSortedYBands(
      statYBandHead,
      statYBandNext,
      yBandIdx(u.y - maxWR - 1e-9),
      yBandIdx(u.y + maxWR + 1e-9),
      statBandScratch,
    );
    for (let si = 0; si < sCount; si += 1) {
      const k = statBandScratch[si]!;
      if (k === uIdx) {
        continue;
      }
      const w = stationary[k]!;
      if (!canStationaryLateralSeparate(w) || statPartDirScratch[k] === -dir) {
        continue;
      }
      const wSumR = u.radius + w.radius;
      if (wSumR <= 0 || Math.abs(w.y - u.y) >= wSumR) {
        continue;
      }
      if ((w.x - boss.x) * dir > -1e-3 && (u.x - w.x) * dir > 1e-6) {
        innerChainWidth += 2 * w.radius * 0.68;
      }
    }
    const bossSumR = boss.radius + bossSource.radius;
    const bossDy = bossSource.y - boss.y;
    const bossFloorDist = bossSumR * 0.60;
    const bossFloorDx =
      Math.sqrt(Math.max(0, bossFloorDist * bossFloorDist - bossDy * bossDy)) + innerChainWidth;
    const totalFloor = bossFloorDx + reqDxM;
    if (totalFloor > corridor && totalFloor > 1e-6) {
      if (mdy <= -mSumR * 0.56) {
        reqDxM = 0;
      } else {
        // Equalize clearance ratio between Boss and rail-pinned mover when corridor cannot hold
        // 0.60 for both, preventing disproportionate Boss starvation when the mover is exiting.
        const effMdy =
          mdy > 0 ? mdy + Math.max(m.vy, m.speed) * FIXED_DT * 0.5 : mdy;
        let lo = 0;
        let hi = 0.60;
        for (let iter = 0; iter < 8; iter += 1) {
          const mid = (lo + hi) * 0.5;
          const bDist = bossSumR * mid;
          const mDist = mSumR * mid;
          const bNeed =
            Math.sqrt(Math.max(0, bDist * bDist - bossDy * bossDy)) + innerChainWidth;
          const mNeed = Math.sqrt(Math.max(0, mDist * mDist - effMdy * effMdy));
          if (bNeed + mNeed <= corridor) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        const eqMDist = mSumR * lo;
        const eqReqDxM = Math.sqrt(Math.max(0, eqMDist * eqMDist - effMdy * effMdy));
        if (eqReqDxM < reqDxM) {
          reqDxM = eqReqDxM;
        }
      }
    }
  }
  sepHelperF64Scratch[4] = effDx - reqDxM;
}

function tryCompressStationaryChainForBoss(
  sourceIdx: number,
  dir: number,
  boss: Asher,
  sourceDirectOverlap: boolean,
  stationary: readonly Asher[],
  stationaryLen: number,
  stationaryPreXs: Float64Array,
  moving: readonly Asher[],
  movingLen: number,
): void {
  const chainNeed = sepHelperF64Scratch[3]!;
  const roadLeft = sepHelperF64Scratch[6]!;
  const roadRight = sepHelperF64Scratch[7]!;
  if (chainNeed <= 1e-4 || stationaryLen < 2) {
    sepHelperF64Scratch[3] = 0;
    return;
  }

  for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
    statVisitedScratch[sIdx] = 0;
  }
  statVisitedScratch[sourceIdx] = 1;

  // Seed BFS with every direct downstream partable blocker of sourceIdx within 0.68*sumR + chainNeed.
  const source = stationary[sourceIdx]!;
  let chainLen = 0;
  const srcMaxReq68 = ((source.radius > 0 ? source.radius : 0) + statIndexMaxR) * 0.68;
  const srcBMin = yBandIdx(source.y - srcMaxReq68 - 1e-9);
  const srcBMax = yBandIdx(source.y + srcMaxReq68 + 1e-9);
  for (let b = srcBMin; b <= srcBMax; b += 1) {
    let wIdx = statYBandHead[b]!;
    while (wIdx !== -1) {
      if (statVisitedScratch[wIdx] === 0) {
        const w = stationary[wIdx]!;
        if (canStationaryLateralSeparate(w) && statPartDirScratch[wIdx] !== -dir) {
          const sumR = source.radius + w.radius;
          if (sumR > 0) {
            const reqDist = sumR * 0.68;
            const dy = w.y - source.y;
            if (dy < reqDist && dy > -reqDist) {
              const dxDir = (w.x - source.x) * dir;
              if (dxDir > 1e-6) {
                const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - dy * dy));
                if (dxDir - reqDx < chainNeed - 1e-4) {
                  statVisitedScratch[wIdx] = 1;
                  statChainScratch[chainLen] = wIdx;
                  chainLen += 1;
                }
              }
            }
          }
        }
      }
      wIdx = statYBandNext[wIdx]!;
    }
  }
  if (chainLen === 0) {
    sepHelperF64Scratch[3] = 0;
    return;
  }

  // BFS-collect downstream partable neighbors within 0.68*sumR + chainNeed, bridging across
  // intervening non-boss movers only while source still lacks 0.62*sumR (+4px margin) Boss clearance
  // so outer partable spitters harvest slack up to an outer Boss 0.62 floor without dual-Boss tug-of-war.
  const sourceNeedsBridge =
    (source.x - boss.x) * dir < (boss.radius + source.radius) * 0.62 + 4;
  let head = 0;
  while (head < chainLen) {
    const uIdx = statChainScratch[head]!;
    head += 1;
    const u = stationary[uIdx]!;
    const uMaxReq68 = ((u.radius > 0 ? u.radius : 0) + statIndexMaxR) * 0.68;
    const uBMin = yBandIdx(u.y - uMaxReq68 - 1e-9);
    const uBMax = yBandIdx(u.y + uMaxReq68 + 1e-9);
    for (let b = uBMin; b <= uBMax; b += 1) {
      let wIdx = statYBandHead[b]!;
      while (wIdx !== -1) {
        if (statVisitedScratch[wIdx] === 0) {
          const w = stationary[wIdx]!;
          if (canStationaryLateralSeparate(w) && statPartDirScratch[wIdx] !== -dir) {
            const sumR = u.radius + w.radius;
            if (sumR > 0) {
              const reqDist = sumR * 0.68;
              const dy = w.y - u.y;
              if (dy < reqDist && dy > -reqDist) {
                const dxDir = (w.x - u.x) * dir;
                if (dxDir > 1e-6) {
                  const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - dy * dy));
                  if (dxDir - reqDx < chainNeed - 1e-4) {
                    statVisitedScratch[wIdx] = 1;
                    statChainScratch[chainLen] = wIdx;
                    chainLen += 1;
                  }
                }
              }
            }
          }
        }
        wIdx = statYBandNext[wIdx]!;
      }
    }
    if (!sourceNeedsBridge || movingNonBossCount === 0) {
      continue;
    }
    const maxUmReq = ((u.radius > 0 ? u.radius : 0) + movingNonBossMaxR) * 0.72;
    const mCMinY = fineGridCellY(u.y - maxUmReq);
    const mCMaxY = fineGridCellY(u.y + maxUmReq);
    const mSpanX = chainNeed + maxUmReq;
    const mCMinX = fineGridCellX(dir > 0 ? u.x : u.x - mSpanX);
    const mCMaxX = fineGridCellX(dir > 0 ? u.x + mSpanX : u.x);
    for (let cy = mCMinY; cy <= mCMaxY; cy += 1) {
      const rowOff = cy * FINE_GRID_COLS;
      for (let cx = mCMinX; cx <= mCMaxX; cx += 1) {
        let mi = movingFineGridHead[rowOff + cx]!;
        while (mi !== -1) {
          const m = moving[mi]!;
          if (m.id !== boss.id) {
            const umSumR = u.radius + m.radius;
            if (umSumR > 0) {
              const umReq = umSumR * 0.72;
              const umdy = m.y - u.y;
              if (umdy < umReq && umdy > -umReq) {
                const umdx = (m.x - u.x) * dir;
                if (umdx > 1e-6) {
                  const umReqDx = Math.sqrt(Math.max(0, umReq * umReq - umdy * umdy));
                  if (umdx - umReqDx < chainNeed - 1e-4) {
                    const mPushNeed = chainNeed - Math.max(0, umdx - umReqDx);
                    const maxMwReq = ((m.radius > 0 ? m.radius : 0) + statIndexMaxR) * 0.72;
                    const sBMin = yBandIdx(m.y - maxMwReq - 1e-9);
                    const sBMax = yBandIdx(m.y + maxMwReq + 1e-9);
                    for (let sb = sBMin; sb <= sBMax; sb += 1) {
                      let wIdx = statYBandHead[sb]!;
                      while (wIdx !== -1) {
                        if (statVisitedScratch[wIdx] === 0) {
                          const w = stationary[wIdx]!;
                          if (
                            canStationaryLateralSeparate(w) &&
                            statPartDirScratch[wIdx] !== -dir
                          ) {
                            const mwSumR = m.radius + w.radius;
                            if (mwSumR > 0) {
                              const mwReq = mwSumR * 0.72;
                              const mwdy = w.y - m.y;
                              if (mwdy < mwReq && mwdy > -mwReq) {
                                const mwdx = (w.x - m.x) * dir;
                                if (mwdx > 1e-6) {
                                  const mwReqDx = Math.sqrt(
                                    Math.max(0, mwReq * mwReq - mwdy * mwdy),
                                  );
                                  if (mwdx - mwReqDx < mPushNeed - 1e-4) {
                                    statVisitedScratch[wIdx] = 1;
                                    statChainScratch[chainLen] = wIdx;
                                    chainLen += 1;
                                  }
                                }
                              }
                            }
                          }
                        }
                        wIdx = statYBandNext[wIdx]!;
                      }
                    }
                  }
                }
              }
            }
          }
          mi = movingFineGridNext[mi]!;
        }
      }
    }
  }

  // Insertion-sort statChainScratch outermost-first in `dir` (descending x for +1, ascending x for -1, tie-break sIdx).
  for (let i = 1; i < chainLen; i += 1) {
    const keyIdx = statChainScratch[i]!;
    const keyX = stationary[keyIdx]!.x;
    let k = i - 1;
    while (k >= 0) {
      const prevIdx = statChainScratch[k]!;
      const prevX = stationary[prevIdx]!.x;
      const shouldSwap =
        dir > 0
          ? prevX < keyX || (prevX === keyX && prevIdx > keyIdx)
          : prevX > keyX || (prevX === keyX && prevIdx > keyIdx);
      if (!shouldSwap) {
        break;
      }
      statChainScratch[k + 1] = prevIdx;
      k -= 1;
    }
    statChainScratch[k + 1] = keyIdx;
  }

  // Shift each unit outermost-first up to chainNeed, harvesting all elastic 0.68/0.85 packing slack,
  // and propagate bossPartDirScratch so separateStationaryRangedAshers never pushes compressed units back into the Boss.
  let partPackRatio = 0.68;
  let shiftedAny = false;
  for (let ci = 0; ci < chainLen; ci += 1) {
    const uIdx = statChainScratch[ci]!;
    const u = stationary[uIdx]!;
    const prevBossDirU = bossPartDirScratch[uIdx]!;
    if (prevBossDirU === 0) {
      bossPartDirScratch[uIdx] = dir;
    } else if (prevBossDirU !== dir) {
      bossPartDirScratch[uIdx] = 2;
    }
    if (statPartDirScratch[uIdx] === 0) {
      statPartDirScratch[uIdx] = dir;
    }

    const preXU = stationaryPreXs[uIdx]!;
    let step = chainNeed;
    const roadRoom = dir > 0 ? roadRight - u.radius - u.x : u.x - (roadLeft + u.radius);
    const tickRoom =
      dir > 0 ? preXU + MAX_TICK_LATERAL_STEP - u.x : u.x - (preXU - MAX_TICK_LATERAL_STEP);
    if (roadRoom < step) step = roadRoom;
    if (tickRoom < step) step = tickRoom;
    if (step <= 1e-6) {
      continue;
    }

    // Respect other moving Bosses (O(B) instead of O(M))
    for (let bi = 0; bi < movingBossCount; bi += 1) {
      const m = moving[movingBossIndicesScratch[bi]!]!;
      if (m.id === boss.id) {
        continue;
      }
      const mSumR = u.radius + m.radius;
      const minClear = mSumR * 0.62;
      const mdy = m.y - u.y;
      const inBossCorridor =
        !isBossEntering(m) &&
        mdy < 0 &&
        -mdy <=
          mSumR * ASHER_SEPARATION_RATIO +
            Math.max(24, movingBossStepYScratch[bi]! * 45) +
            40;
      if ((mdy < minClear && mdy > -minClear) || inBossCorridor) {
        const mdx = (m.x - u.x) * dir;
        if (mdx > -1e-3) {
          let reqDx = inBossCorridor
            ? minClear
            : Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
          if (sourceDirectOverlap && mdy > 0 && !inBossCorridor) {
            const corridor = (m.x - boss.x) * dir;
            if (corridor > 1e-3) {
              let rawInnerDiam = 0;
              const maxWR = (u.radius > 0 ? u.radius : 0) + statIndexMaxR;
              const sCount = collectSortedYBands(
                statYBandHead,
                statYBandNext,
                yBandIdx(u.y - maxWR - 1e-9),
                yBandIdx(u.y + maxWR + 1e-9),
                statBandScratch,
              );
              for (let si = 0; si < sCount; si += 1) {
                const k = statBandScratch[si]!;
                if (k === uIdx) {
                  continue;
                }
                const w = stationary[k]!;
                if (!canStationaryLateralSeparate(w) || statPartDirScratch[k] === -dir) {
                  continue;
                }
                const wSumR = u.radius + w.radius;
                if (wSumR <= 0 || Math.abs(w.y - u.y) >= wSumR) {
                  continue;
                }
                if ((w.x - boss.x) * dir > -1e-3 && (u.x - w.x) * dir > 1e-6) {
                  rawInnerDiam += 2 * w.radius;
                }
              }
              const bossSumR = boss.radius + source.radius;
              const bossDy = source.y - boss.y;
              const bossClear62 = bossSumR * 0.62;
              const bossNeed62 =
                Math.sqrt(Math.max(0, bossClear62 * bossClear62 - bossDy * bossDy)) +
                rawInnerDiam * 0.68;
              if (bossNeed62 + reqDx > corridor) {
                let packFactor = 0.68;
                let lo = 0;
                let hi = 0.62;
                for (let iter = 0; iter < 8; iter += 1) {
                  const mid = (lo + hi) * 0.5;
                  const bDist = bossSumR * mid;
                  const mDist = mSumR * mid;
                  const bNeed =
                    Math.sqrt(Math.max(0, bDist * bDist - bossDy * bossDy)) +
                    rawInnerDiam * packFactor;
                  const mNeed = Math.sqrt(Math.max(0, mDist * mDist - mdy * mdy));
                  if (bNeed + mNeed <= corridor) {
                    lo = mid;
                  } else {
                    hi = mid;
                  }
                }
                if (lo < 0.56 && rawInnerDiam > 1e-3) {
                  packFactor = 0.62;
                  lo = 0;
                  hi = 0.62;
                  for (let iter = 0; iter < 8; iter += 1) {
                    const mid = (lo + hi) * 0.5;
                    const bDist = bossSumR * mid;
                    const mDist = mSumR * mid;
                    const bNeed =
                      Math.sqrt(Math.max(0, bDist * bDist - bossDy * bossDy)) +
                      rawInnerDiam * packFactor;
                    const mNeed = Math.sqrt(Math.max(0, mDist * mDist - mdy * mdy));
                    if (bNeed + mNeed <= corridor) {
                      lo = mid;
                    } else {
                      hi = mid;
                    }
                  }
                  if (packFactor < partPackRatio) {
                    partPackRatio = packFactor;
                  }
                }
                const eqMDist = mSumR * lo;
                const eqReqDx = Math.sqrt(Math.max(0, eqMDist * eqMDist - mdy * mdy));
                if (eqReqDx < reqDx) {
                  reqDx = eqReqDx;
                }
              }
            }
          }
          const moverRoom = mdx - reqDx;
          if (moverRoom < step) {
            step = moverRoom > 0 ? moverRoom : 0;
            if (step <= 1e-6) {
              break;
            }
          }
        }
      }
    }

    // Respect non-boss movers in u's Y-band
    if (step > 1e-6 && movingNonBossCount > 0) {
      const maxMReq =
        ((u.radius > 0 ? u.radius : 0) + movingNonBossMaxR) *
        (sourceDirectOverlap ? 0.60 : 0.72);
      const mBMin = yBandIdx(u.y - maxMReq - 1e-9);
      const mBMax = yBandIdx(u.y + maxMReq + 1e-9);
      for (let mb = mBMin; mb <= mBMax && step > 1e-6; mb += 1) {
        let mi = movingYBandHead[mb]!;
        while (mi !== -1) {
          const m = moving[mi]!;
          if (m.id !== boss.id) {
            if (sourceDirectOverlap) {
              computeRailPinnedMoverDirectOverlapRoom(
                uIdx,
                u,
                m,
                mi,
                boss,
                source,
                dir,
                stationary,
                stationaryLen,
                moving,
                movingLen,
              );
              const moverRoom = sepHelperF64Scratch[4]!;
              if (moverRoom < step) {
                step = moverRoom > 0 ? moverRoom : 0;
                if (step <= 1e-6) {
                  break;
                }
              }
            } else {
              const mSumR = u.radius + m.radius;
              const minClear = mSumR * 0.72;
              const mdy = m.y - u.y;
              if (mdy < minClear && mdy > -minClear) {
                const mdx = (m.x - u.x) * dir;
                if (mdx > -1e-3) {
                  let reqDx = Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
                  if (mdy < 0 && -mdy < mSumR * 0.55) {
                    computeMoverEffectiveOuterStopX(
                      m,
                      mi,
                      uIdx,
                      boss.id,
                      dir,
                      stationary,
                      stationaryLen,
                      moving,
                      movingLen,
                    );
                    const mEffMaxX = sepHelperF64Scratch[5]!;
                    const mRailRoom = Math.max(0, (mEffMaxX - m.x) * dir);
                    if (mRailRoom < mSumR * 0.35) {
                      const upperFloor = Math.min(minClear, mSumR * 0.64);
                      if (upperFloor > reqDx) {
                        reqDx = upperFloor;
                      }
                    }
                  }
                  const moverRoom = mdx - reqDx;
                  if (moverRoom < step) {
                    step = moverRoom > 0 ? moverRoom : 0;
                    if (step <= 1e-6) {
                      break;
                    }
                  }
                }
              }
            }
          }
          mi = movingYBandNext[mi]!;
        }
      }
    }
    if (step <= 1e-6) {
      continue;
    }

    // Clamp against every downstream stationary neighbor at partPackRatio (0.68 normal / 0.62 emergency) or 0.85 (immovable).
    const maxSReq = ((u.radius > 0 ? u.radius : 0) + statIndexMaxR) * 0.85;
    const sBMin = yBandIdx(u.y - maxSReq - 1e-9);
    const sBMax = yBandIdx(u.y + maxSReq + 1e-9);
    for (let sb = sBMin; sb <= sBMax && step > 1e-6; sb += 1) {
      let wIdx = statYBandHead[sb]!;
      while (wIdx !== -1) {
        if (wIdx !== uIdx) {
          const w = stationary[wIdx]!;
          const wSumR = u.radius + w.radius;
          if (wSumR > 0) {
            const reqDist = canStationaryLateralSeparate(w) ? wSumR * partPackRatio : wSumR * 0.85;
            const wdy = w.y - u.y;
            if (wdy < reqDist && wdy > -reqDist) {
              const wdx = (w.x - u.x) * dir;
              if (wdx > 1e-6) {
                const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - wdy * wdy));
                const room = wdx - reqDx;
                if (room < step) {
                  step = room > 0 ? room : 0;
                  if (step <= 1e-6) {
                    break;
                  }
                }
              }
            }
          }
        }
        wIdx = statYBandNext[wIdx]!;
      }
    }

    if (step > 1e-6) {
      const roadMinU = roadLeft + u.radius;
      const roadMaxU = roadRight - u.radius;
      const rawNextU = u.x + dir * step;
      if (roadMinU > roadMaxU) {
        u.x = (roadLeft + roadRight) * 0.5;
      } else {
        const minXU = Math.max(roadMinU, preXU - MAX_TICK_LATERAL_STEP);
        const maxXU = Math.min(roadMaxU, preXU + MAX_TICK_LATERAL_STEP);
        if (minXU > maxXU) {
          u.x = rawNextU < roadMinU ? roadMinU : rawNextU > roadMaxU ? roadMaxU : rawNextU;
        } else {
          u.x = rawNextU < minXU ? minXU : rawNextU > maxXU ? maxXU : rawNextU;
        }
      }
      shiftedAny = true;
    }
  }
  sepHelperF64Scratch[3] = shiftedAny ? partPackRatio : partPackRatio < 0.68 ? -partPackRatio : 0;
}

function partStationarySpittersForMovingBosses(
  moving: readonly Asher[],
  stationary: readonly Asher[],
  stationaryPreXs: Float64Array,
  roadLeft: number,
  roadRight: number,
  midX: number,
): boolean {
  let shiftedAny = false;
  const stationaryLen = stationary.length;
  for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
    bossPartDirScratch[sIdx] = 0;
  }
  if (movingBossCount === 0) {
    return false;
  }
  let activeBossCount = 0;
  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const m = moving[movingBossIndicesScratch[bi]!]!;
    if (!isBossEntering(m)) {
      activeBossCount += 1;
    }
  }
  if (activeBossCount === 0) {
    return false;
  }
  bumpPackedMoverOnlyGen();
  const hasOtherActiveBoss = activeBossCount > 1;
  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const boss = moving[movingBossIndicesScratch[bi]!]!;
    if (isBossEntering(boss)) {
      continue;
    }
    bumpPackedBoundCacheGen();
    const bossStepY = movingBossStepYScratch[bi]!;
    const rawBossStepY =
      (boss.phaseTransitionTicks ?? 0) > 0 || (boss.chargeInterruptStaggerTicks ?? 0) > 0
        ? 0
        : Math.max(boss.vy, boss.speed) * FIXED_DT;
    const approachPad = Math.max(24, bossStepY * 45) + (hasOtherActiveBoss ? 40 : 0);
    const fastStepX = Math.max(MAX_SEPARATION_X_STEP, Math.min(3.9, rawBossStepY * 2.2));
    const approachStepX = Math.min(fastStepX, Math.max(1.6, bossStepY * 1.9));
    let invCrossHypot = 0;

    let affectedCount = 0;
    for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
      const s = stationary[sIdx]!;
      if (!canStationaryLateralSeparate(s)) {
        continue;
      }
      const sumR = boss.radius + s.radius;
      if (sumR <= 0) {
        continue;
      }
      const minDist = sumR * ASHER_SEPARATION_RATIO;
      const dx = s.x - boss.x;
      const dy = s.y - boss.y;
      const directOverlap = dx * dx + dy * dy < minDist * minDist;
      const inApproachBand =
        boss.y >= s.y - minDist - approachPad && boss.y <= s.y && Math.abs(dx) < minDist;
      if (!directOverlap && !inApproachBand) {
        // Hold boundary spitters already resting at the Boss approach edge (|dx| <= minDist + 1)
        // or post-equator circle edge (dy < 0 && -dy < minDist && |dx| <= chordX + 4, when not
        // yielding) so separateStationaryRangedAshers cannot ping-pong them back into the Boss lane.
        let shouldHold =
          boss.y >= s.y - minDist - approachPad &&
          boss.y <= s.y &&
          Math.abs(dx) <= minDist + 1 &&
          Math.abs(dx) > 1e-3;
        if (!shouldHold && dy < 0 && -dy < minDist && Math.abs(dx) > 1e-3) {
          const chordX = Math.sqrt(Math.max(0, minDist * minDist - dy * dy));
          if (Math.abs(dx) <= chordX + 4 && !shouldDepartingBossYield(boss, s, moving)) {
            shouldHold = true;
          }
        }
        if (shouldHold) {
          const holdDir = dx > 0 ? 1 : -1;
          const prevHold = bossPartDirScratch[sIdx]!;
          if (prevHold === 0) {
            bossPartDirScratch[sIdx] = holdDir;
          } else if (prevHold !== holdDir) {
            bossPartDirScratch[sIdx] = 2;
          }
        }
        continue;
      }
      // If this Boss has already cleared more than 0.62 * sumR below the spitter and is moving
      // strictly away, yield whenever another moving Boss is actively approaching/overlapping
      // this spitter band so the departing Boss never traps spitters in the oncoming Boss's lane.
      if (shouldDepartingBossYield(boss, s, moving)) {
        continue;
      }
      const minRoadX = roadLeft + s.radius;
      const maxRoadX = roadRight - s.radius;
      const targetAbsDx = directOverlap
        ? Math.sqrt(Math.max(0, minDist * minDist - dy * dy))
        : minDist;

      let dirX = 0;
      let isCrossing = false;
      let multiBossRelay = false;
      if (dy >= 0) {
        // While Boss is above or at the spitter equator, judge side feasibility by full packed
        // equator clearance (>= 0.62*sumR) rather than the shrunken chord targetAbsDx, and keep
        // packed-bound early-crossing active even after directOverlap becomes true so wall-side
        // spitters never oscillate back into the guardrail and cross through the Boss's center.
        const safeBossClear = sumR * 0.62;
        const needPackedBound = stationaryLen > 1 || moving.length > 1;
        let effMinX = minRoadX;
        let effMaxX = maxRoadX;
        if (needPackedBound) {
          sepHelperF64Scratch[0] = boss.x;
          sepHelperF64Scratch[1] = roadLeft;
          sepHelperF64Scratch[2] = roadRight;
          computeStationaryPackedBound(
            sIdx,
            s,
            -1,
            stationary,
            stationaryLen,
            moving,
            moving.length,
            boss.id,
            hasOtherActiveBoss,
          );
          effMinX = sepHelperF64Scratch[0]!;
          sepHelperF64Scratch[0] = boss.x;
          sepHelperF64Scratch[1] = roadLeft;
          sepHelperF64Scratch[2] = roadRight;
          computeStationaryPackedBound(
            sIdx,
            s,
            1,
            stationary,
            stationaryLen,
            moving,
            moving.length,
            boss.id,
            hasOtherActiveBoss,
          );
          effMaxX = sepHelperF64Scratch[0]!;
        }
        const leftAvailDx = Math.max(0, boss.x - effMinX);
        const rightAvailDx = Math.max(0, effMaxX - boss.x);
        const fitLeft = leftAvailDx >= safeBossClear - 1e-3;
        const fitRight = rightAvailDx >= safeBossClear - 1e-3;
        multiBossRelay = hasOtherActiveBoss && (!fitLeft || !fitRight);
        const crossStepX = multiBossRelay ? Math.max(fastStepX, 3.85) : fastStepX;
        let crossInvHypot = 0;
        if (multiBossRelay) {
          crossInvHypot = 1 / Math.sqrt(crossStepX * crossStepX + bossStepY * bossStepY);
        } else {
          if (invCrossHypot === 0) {
            invCrossHypot = 1 / Math.sqrt(fastStepX * fastStepX + bossStepY * bossStepY);
          }
          crossInvHypot = invCrossHypot;
        }

        const wallTightClear = Math.min(minDist, safeBossClear + s.radius * 2);
        const wallTightLeft = boss.x - minRoadX < wallTightClear - 1e-3;
        const wallTightRight = maxRoadX - boss.x < wallTightClear - 1e-3;

        if (dx < -1e-3) {
          const wallBoundedLeft = effMinX <= minRoadX + 1e-3 || !hasOtherActiveBoss;
          const unmaskLeft = !wallBoundedLeft && fitRight && !wallTightRight;
          const stayLeftClear = unmaskLeft ? leftAvailDx : Math.max(leftAvailDx, -dx);
          const switchMargin = stayLeftClear < sumR * 0.50 ? sumR * 0.04 : sumR * 0.08;
          if (fitLeft) {
            if (
              dy > 0 &&
              wallTightLeft &&
              fitRight &&
              rightAvailDx > stayLeftClear + switchMargin
            ) {
              const minCrossDist = (crossStepX * dy + bossStepY * dx) * crossInvHypot;
              if (minCrossDist >= safeBossClear - 1e-3 && minCrossDist > stayLeftClear + 1e-3) {
                dirX = 1;
                isCrossing = true;
              } else {
                dirX = -1;
              }
            } else {
              dirX = -1;
            }
          } else if (
            !(wallTightRight && stayLeftClear >= safeBossClear - 1e-3) &&
            (fitRight || rightAvailDx > stayLeftClear + switchMargin)
          ) {
            const minCrossDist = (crossStepX * dy + bossStepY * dx) * crossInvHypot;
            const minStayLeft = Math.max(leftAvailDx, -dx);
            const allowFallbackCross =
              stayLeftClear < sumR * 0.57 &&
              minCrossDist > stayLeftClear + 1e-3 &&
              (!unmaskLeft ||
                minCrossDist >= sumR * 0.56 ||
                (minStayLeft < sumR * 0.57 && minCrossDist > minStayLeft + 1e-3));
            if (minCrossDist >= safeBossClear - 1e-3 || allowFallbackCross) {
              dirX = 1;
              isCrossing = true;
            } else {
              dirX = -1;
            }
          } else {
            dirX = -1;
          }
        } else if (dx > 1e-3) {
          const wallBoundedRight = effMaxX >= maxRoadX - 1e-3 || !hasOtherActiveBoss;
          const unmaskRight = !wallBoundedRight && fitLeft && !wallTightLeft;
          const stayRightClear = unmaskRight ? rightAvailDx : Math.max(rightAvailDx, dx);
          const switchMargin = stayRightClear < sumR * 0.50 ? sumR * 0.04 : sumR * 0.08;
          if (fitRight) {
            if (
              dy > 0 &&
              wallTightRight &&
              fitLeft &&
              leftAvailDx > stayRightClear + switchMargin
            ) {
              const minCrossDist = (crossStepX * dy - bossStepY * dx) * crossInvHypot;
              if (minCrossDist >= safeBossClear - 1e-3 && minCrossDist > stayRightClear + 1e-3) {
                dirX = -1;
                isCrossing = true;
              } else {
                dirX = 1;
              }
            } else {
              dirX = 1;
            }
          } else if (
            !(wallTightLeft && stayRightClear >= safeBossClear - 1e-3) &&
            (fitLeft || leftAvailDx > stayRightClear + switchMargin)
          ) {
            const minCrossDist = (crossStepX * dy - bossStepY * dx) * crossInvHypot;
            const minStayRight = Math.max(rightAvailDx, dx);
            const allowFallbackCross =
              stayRightClear < sumR * 0.57 &&
              minCrossDist > stayRightClear + 1e-3 &&
              (!unmaskRight ||
                minCrossDist >= sumR * 0.56 ||
                (minStayRight < sumR * 0.57 && minCrossDist > minStayRight + 1e-3));
            if (minCrossDist >= safeBossClear - 1e-3 || allowFallbackCross) {
              dirX = -1;
              isCrossing = true;
            } else {
              dirX = 1;
            }
          } else {
            dirX = 1;
          }
        } else {
          if (!fitLeft && fitRight) {
            dirX = 1;
          } else if (fitLeft && !fitRight) {
            dirX = -1;
          } else if (rightAvailDx > leftAvailDx + 1e-3) {
            dirX = 1;
          } else if (leftAvailDx > rightAvailDx + 1e-3) {
            dirX = -1;
          } else {
            dirX =
              boss.x < midX - 1e-3
                ? 1
                : boss.x > midX + 1e-3
                  ? -1
                  : (boss.id + s.id) % 2 === 0
                    ? 1
                    : -1;
          }
          isCrossing = true;
        }
      } else {
        // Boss has already passed below the spitter equator (dy < 0): always push away on the
        // current side and never reverse a spitter across the Boss's rear center.
        if (dx > 1e-3) {
          dirX = 1;
        } else if (dx < -1e-3) {
          dirX = -1;
        } else {
          dirX =
            boss.x < midX - 1e-3
              ? 1
              : boss.x > midX + 1e-3
                ? -1
                : (boss.id + s.id) % 2 === 0
                  ? 1
                  : -1;
        }
      }

      const desiredAbsDx = isCrossing ? minDist : targetAbsDx;
      const neededDx = Math.max(0, desiredAbsDx - dx * dirX);
      const stepCap =
        isCrossing && multiBossRelay
          ? Math.max(fastStepX, 3.85)
          : isCrossing || directOverlap || multiBossRelay
            ? fastStepX
            : approachStepX;
      const rawPushX = Math.min(stepCap, neededDx);
      if (rawPushX <= 1e-6) {
        const prevHold = bossPartDirScratch[sIdx]!;
        if (prevHold === 0) {
          bossPartDirScratch[sIdx] = dirX;
        } else if (prevHold !== dirX) {
          bossPartDirScratch[sIdx] = 2;
        }
        continue;
      }

      statSortedByXScratch[affectedCount] = sIdx;
      statPushDirScratch[sIdx] = dirX;
      bossPartStepScratch[sIdx] = rawPushX;
      affectedCount += 1;
    }

    if (affectedCount === 0) {
      continue;
    }

    for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
      statPartDirScratch[sIdx] = 0;
    }
    for (let ai = 0; ai < affectedCount; ai += 1) {
      const sIdx = statSortedByXScratch[ai]!;
      const pDir = statPushDirScratch[sIdx]!;
      statPartDirScratch[sIdx] = pDir;
      const prevBossDir = bossPartDirScratch[sIdx]!;
      if (prevBossDir === 0) {
        bossPartDirScratch[sIdx] = pDir;
      } else if (prevBossDir !== pDir) {
        bossPartDirScratch[sIdx] = 2;
      }
    }

    for (let i = 1; i < affectedCount; i += 1) {
      const keyIdx = statSortedByXScratch[i]!;
      const keyX = stationary[keyIdx]!.x;
      let k = i - 1;
      while (
        k >= 0 &&
        (stationary[statSortedByXScratch[k]!]!.x > keyX ||
          (stationary[statSortedByXScratch[k]!]!.x === keyX &&
            statSortedByXScratch[k]! > keyIdx))
      ) {
        statSortedByXScratch[k + 1] = statSortedByXScratch[k]!;
        k -= 1;
      }
      statSortedByXScratch[k + 1] = keyIdx;
    }

    // Apply right-moving spitters rightmost-first, then left-moving spitters leftmost-first so
    // packed rows shift in lockstep without inter-spitter lag or tunneling.
    sepHelperF64Scratch[6] = roadLeft;
    sepHelperF64Scratch[7] = roadRight;
    for (let pass = 0; pass < 2; pass += 1) {
      const targetDir = pass === 0 ? 1 : -1;
      const start = pass === 0 ? affectedCount - 1 : 0;
      const end = pass === 0 ? -1 : affectedCount;
      const step = pass === 0 ? -1 : 1;
      for (let oi = start; oi !== end; oi += step) {
        const sIdx = statSortedByXScratch[oi]!;
        const dirX = statPushDirScratch[sIdx]!;
        if (dirX !== targetDir) {
          continue;
        }
        const s = stationary[sIdx]!;
        const sSumR = boss.radius + s.radius;
        const sMinDist = sSumR * ASHER_SEPARATION_RATIO;
        const sdx = s.x - boss.x;
        const sdy = s.y - boss.y;
        const directOverlap = sdx * sdx + sdy * sdy < sMinDist * sMinDist;
        let pushX = bossPartStepScratch[sIdx]!;
        if (pushX > 1e-6) {
          // Check other moving Bosses (O(B))
          for (let ob = 0; ob < movingBossCount; ob += 1) {
            const m = moving[movingBossIndicesScratch[ob]!]!;
            if (m.id === boss.id) {
              continue;
            }
            const mSumR = s.radius + m.radius;
            const mdy = m.y - s.y;
            const minClear = mSumR * 0.62;
            const inOtherBossCorridor =
              !isBossEntering(m) &&
              mdy < 0 &&
              -mdy <=
                mSumR * ASHER_SEPARATION_RATIO +
                  Math.max(24, movingBossStepYScratch[ob]! * 45) +
                  40;
            if ((mdy < minClear && mdy > -minClear) || inOtherBossCorridor) {
              const mdx = (m.x - s.x) * dirX;
              if (mdx > -1e-3) {
                const reqDx = inOtherBossCorridor
                  ? minClear
                  : Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
                const room = mdx - reqDx;
                if (room < pushX) {
                  pushX = room > 0 ? room : 0;
                  if (pushX <= 1e-6) {
                    break;
                  }
                }
              }
            }
          }
          // Check non-boss movers in s's Y-band
          if (pushX > 1e-6 && movingNonBossCount > 0) {
            const maxMReq =
              ((s.radius > 0 ? s.radius : 0) + movingNonBossMaxR) *
              (directOverlap ? 0.60 : 0.78);
            const mBMin = yBandIdx(s.y - maxMReq - 1e-9);
            const mBMax = yBandIdx(s.y + maxMReq + 1e-9);
            for (let mb = mBMin; mb <= mBMax && pushX > 1e-6; mb += 1) {
              let mi = movingYBandHead[mb]!;
              while (mi !== -1) {
                const m = moving[mi]!;
                if (m.id !== boss.id) {
                  if (directOverlap) {
                    // Never crush a rail-pinned non-boss mover against the road guardrail during Boss
                    // directOverlap; maintain a >= 0.60 * mSumR floor (equalizing corridor ratios or
                    // yielding under a vertically-clear stalled mover when the corridor is tight).
                    computeRailPinnedMoverDirectOverlapRoom(
                      sIdx,
                      s,
                      m,
                      mi,
                      boss,
                      s,
                      dirX,
                      stationary,
                      stationaryLen,
                      moving,
                      moving.length,
                    );
                    const room = sepHelperF64Scratch[4]!;
                    if (room < pushX) {
                      pushX = room > 0 ? room : 0;
                      if (pushX <= 1e-6) {
                        break;
                      }
                    }
                  } else {
                    const mSumR = s.radius + m.radius;
                    const minClear = mSumR * 0.78;
                    const mdy = m.y - s.y;
                    if (mdy < minClear && mdy > -minClear) {
                      const mdx = (m.x - s.x) * dirX;
                      if (mdx > -1e-3) {
                        let reqDx = Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
                        if (mdy < 0 && -mdy < mSumR * 0.55) {
                          computeMoverEffectiveOuterStopX(
                            m,
                            mi,
                            sIdx,
                            boss.id,
                            dirX,
                            stationary,
                            stationaryLen,
                            moving,
                            moving.length,
                          );
                          const mEffMaxX = sepHelperF64Scratch[5]!;
                          const mRailRoom = Math.max(0, (mEffMaxX - m.x) * dirX);
                          if (mRailRoom < mSumR * 0.35) {
                            const upperFloor = Math.min(minClear, mSumR * 0.64);
                            if (upperFloor > reqDx) {
                              reqDx = upperFloor;
                            }
                          }
                        }
                        const room = mdx - reqDx;
                        if (room < pushX) {
                          pushX = room > 0 ? room : 0;
                          if (pushX <= 1e-6) {
                            break;
                          }
                        }
                      }
                    }
                  }
                }
                mi = movingYBandNext[mi]!;
              }
            }
          }
        }
        // If a packed partable stationary neighbor outside Boss minDist blocks our Boss-parting step,
        // elastically compress that downstream stationary chain outermost-first at 0.68/0.85 packing
        // (and propagate bossPartDirScratch), then enforce the hard non-tunneling clamp below.
        let partClampRatio = 0.68;
        if (pushX > 1e-6 && stationaryLen > 1) {
          let maxPushFromImmov = pushX;
          let minPartableRoom = pushX;
          let hasPartableBlocker = false;
          const maxSReq = ((s.radius > 0 ? s.radius : 0) + statIndexMaxR) * 0.85;
          const sBMin = yBandIdx(s.y - maxSReq - 1e-9);
          const sBMax = yBandIdx(s.y + maxSReq + 1e-9);
          for (let sb = sBMin; sb <= sBMax; sb += 1) {
            let k = statYBandHead[sb]!;
            while (k !== -1) {
              if (k !== sIdx) {
                const w = stationary[k]!;
                const wSumR = s.radius + w.radius;
                if (wSumR > 0) {
                  const isPartableW = canStationaryLateralSeparate(w);
                  const reqDist = isPartableW ? wSumR * 0.68 : wSumR * 0.85;
                  const wdy = w.y - s.y;
                  if (wdy < reqDist && wdy > -reqDist) {
                    const wdx = (w.x - s.x) * dirX;
                    if (wdx > 1e-6) {
                      const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - wdy * wdy));
                      const room = wdx - reqDx;
                      const wCanShift = isPartableW && statPartDirScratch[k] !== -dirX;
                      if (wCanShift) {
                        if (room < minPartableRoom) {
                          minPartableRoom = room;
                          hasPartableBlocker = true;
                        }
                      } else if (room < maxPushFromImmov) {
                        maxPushFromImmov = room > 0 ? room : 0;
                      }
                    }
                  }
                }
              }
              k = statYBandNext[k]!;
            }
          }
          if (hasPartableBlocker && maxPushFromImmov > 1e-4) {
            const chainNeed = maxPushFromImmov - (minPartableRoom > 0 ? minPartableRoom : 0);
            if (chainNeed > 1e-4) {
              sepHelperF64Scratch[3] = chainNeed;
              tryCompressStationaryChainForBoss(
                sIdx,
                dirX,
                boss,
                directOverlap,
                stationary,
                stationaryLen,
                stationaryPreXs,
                moving,
                moving.length,
              );
              const compressedRatio = sepHelperF64Scratch[3]!;
              if (compressedRatio > 0) {
                shiftedAny = true;
                partClampRatio = compressedRatio;
              } else if (compressedRatio < 0) {
                partClampRatio = -compressedRatio;
              }
            }
          }
        }
        // Never let Boss-parting shove a stationary unit through or crushingly into a stationary neighbor
        if (pushX > 1e-6 && stationaryLen > 1) {
          const maxSReq = ((s.radius > 0 ? s.radius : 0) + statIndexMaxR) * 0.85;
          const sBMin = yBandIdx(s.y - maxSReq - 1e-9);
          const sBMax = yBandIdx(s.y + maxSReq + 1e-9);
          for (let sb = sBMin; sb <= sBMax && pushX > 1e-6; sb += 1) {
            let k = statYBandHead[sb]!;
            while (k !== -1) {
              if (k !== sIdx) {
                const w = stationary[k]!;
                const wSumR = s.radius + w.radius;
                if (wSumR > 0) {
                  const reqDist = canStationaryLateralSeparate(w)
                    ? wSumR * partClampRatio
                    : wSumR * 0.85;
                  const wdy = w.y - s.y;
                  if (wdy < reqDist && wdy > -reqDist) {
                    const wdx = (w.x - s.x) * dirX;
                    if (wdx > 1e-6) {
                      const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - wdy * wdy));
                      const room = wdx - reqDx;
                      if (room < pushX) {
                        pushX = room > 0 ? room : 0;
                        if (pushX <= 1e-6) {
                          break;
                        }
                      }
                    }
                  }
                }
              }
              k = statYBandNext[k]!;
            }
          }
        }
        if (pushX > 1e-6) {
          const roadMinS = roadLeft + s.radius;
          const roadMaxS = roadRight - s.radius;
          const preXS = stationaryPreXs[sIdx]!;
          const rawNextS = s.x + dirX * pushX;
          if (roadMinS > roadMaxS) {
            s.x = (roadLeft + roadRight) * 0.5;
          } else {
            const minXS = Math.max(roadMinS, preXS - MAX_TICK_LATERAL_STEP);
            const maxXS = Math.min(roadMaxS, preXS + MAX_TICK_LATERAL_STEP);
            if (minXS > maxXS) {
              s.x = rawNextS < roadMinS ? roadMinS : rawNextS > roadMaxS ? roadMaxS : rawNextS;
            } else {
              s.x = rawNextS < minXS ? minXS : rawNextS > maxXS ? maxXS : rawNextS;
            }
          }
          shiftedAny = true;
        }
      }
    }
  }
  return shiftedAny;
}

function computeStunnedUnitObstacleRoom(
  uIdx: number,
  u: Asher,
  dir: number,
  maxStep: number,
  tb: Asher,
  directOverlap: boolean,
  stationaryPreXs: Float64Array,
  moving: readonly Asher[],
  roadLeft: number,
  roadRight: number,
): number {
  let room = maxStep;
  const preXU = stationaryPreXs[uIdx]!;
  const roadRoom = dir > 0 ? roadRight - u.radius - u.x : u.x - (roadLeft + u.radius);
  const tickRoom =
    dir > 0 ? preXU + MAX_TICK_LATERAL_STEP - u.x : u.x - (preXU - MAX_TICK_LATERAL_STEP);
  if (roadRoom < room) room = roadRoom;
  if (tickRoom < room) room = tickRoom;
  if (room <= 1e-6) {
    return 0;
  }

  // Respect all other moving Tidebringers (direct body + approaching corridor)
  for (let ob = 0; ob < movingBossCount && room > 1e-6; ob += 1) {
    const m = moving[movingBossIndicesScratch[ob]!]!;
    if (m.id === tb.id) {
      continue;
    }
    const mSumR = u.radius + m.radius;
    if (mSumR <= 0) {
      continue;
    }
    const minClear = mSumR * 0.72;
    const mdy = m.y - u.y;
    const inOtherCorridor =
      !isBossEntering(m) &&
      mdy < 0 &&
      -mdy <=
        mSumR * ASHER_SEPARATION_RATIO +
          Math.max(24, movingBossStepYScratch[ob]! * 45) +
          40;
    if ((mdy < minClear && mdy > -minClear) || inOtherCorridor) {
      const mdx = (m.x - u.x) * dir;
      if (mdx > -1e-3) {
        const reqDx = inOtherCorridor
          ? minClear
          : Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
        const mRoom = mdx - reqDx;
        if (mRoom < room) {
          room = mRoom > 0 ? mRoom : 0;
        }
      }
    }
  }

  // Respect non-Boss movers in u's Y-band so Boss-shunted stunned units never crush adjacent movers
  if (room > 1e-6 && movingNonBossCount > 0) {
    const clearRatio = directOverlap ? 0.72 : 0.78;
    const maxMReq = (u.radius + movingNonBossMaxR) * clearRatio;
    const maxWallPinApproachY = (u.radius + movingNonBossMaxR) * 1.15;
    const mBMin = yBandIdx(u.y - maxWallPinApproachY - 1e-9);
    const mBMax = yBandIdx(u.y + maxMReq + 1e-9);
    for (let mb = mBMin; mb <= mBMax && room > 1e-6; mb += 1) {
      let mi = movingYBandHead[mb]!;
      while (mi !== -1) {
        const m = moving[mi]!;
        if (m.id !== tb.id) {
          const mSumR = u.radius + m.radius;
          if (mSumR > 0) {
            const minClear = mSumR * clearRatio;
            const mdy = m.y - u.y;
            const inNormalBand = mdy < minClear && mdy > -minClear;
            const mWallRoom =
              dir > 0 ? roadRight - m.radius - m.x : m.x - (roadLeft + m.radius);
            const wallPinnedAbove =
              mdy < 0 && -mdy < mSumR * 1.15 && mWallRoom < mSumR * 0.4;
            if (inNormalBand || wallPinnedAbove) {
              const mdx = (m.x - u.x) * dir;
              if (mdx > -1e-3) {
                let reqDx = inNormalBand
                  ? Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy))
                  : 0;
                if (wallPinnedAbove) {
                  const pinnedFloor = mSumR * 0.72;
                  if (pinnedFloor > reqDx) {
                    reqDx = pinnedFloor;
                  }
                }
                const mRoom = mdx - reqDx;
                if (mRoom < room) {
                  room = mRoom > 0 ? mRoom : 0;
                  if (room <= 1e-6) {
                    break;
                  }
                }
              }
            }
          }
        }
        mi = movingYBandNext[mi]!;
      }
    }
  }

  return room > 1e-6 ? room : 0;
}

function clampStepAgainstStationaryNeighbors(
  uIdx: number,
  u: Asher,
  dir: number,
  maxStep: number,
  stationary: readonly Asher[],
  stationaryLen: number,
): number {
  let step = maxStep;
  if (step <= 1e-6 || stationaryLen <= 1) {
    return step > 1e-6 ? step : 0;
  }
  const maxSReq = (u.radius + statIndexMaxR) * 0.85;
  const sBMin = yBandIdx(u.y - maxSReq - 1e-9);
  const sBMax = yBandIdx(u.y + maxSReq + 1e-9);
  for (let sb = sBMin; sb <= sBMax && step > 1e-6; sb += 1) {
    let k = statYBandHead[sb]!;
    while (k !== -1) {
      if (k !== uIdx) {
        const w = stationary[k]!;
        const wSumR = u.radius + w.radius;
        if (wSumR > 0) {
          const isPeer =
            !w.isBoss && ((w.stunTicksLeft ?? 0) > 0 || canStationaryLateralSeparate(w));
          const reqDist = isPeer ? wSumR * 0.72 : wSumR * 0.85;
          const wdy = w.y - u.y;
          if (wdy < reqDist && wdy > -reqDist) {
            const wdx = (w.x - u.x) * dir;
            const isDownstream =
              wdx > 1e-6 ||
              (wdx >= -1e-6 && ((dir > 0 && k > uIdx) || (dir < 0 && k < uIdx)));
            if (isDownstream) {
              const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - wdy * wdy));
              const room = wdx - reqDx;
              if (room < step) {
                step = room > 0 ? room : 0;
                if (step <= 1e-6) {
                  break;
                }
              }
            }
          }
        }
      }
      k = statYBandNext[k]!;
    }
  }
  return step > 1e-6 ? step : 0;
}

function tryCompressStunnedChainForBoss(
  sourceIdx: number,
  dir: number,
  chainNeed: number,
  tb: Asher,
  sourceDirectOverlap: boolean,
  stationary: readonly Asher[],
  stationaryLen: number,
  stationaryPreXs: Float64Array,
  moving: readonly Asher[],
  roadLeft: number,
  roadRight: number,
): boolean {
  if (chainNeed <= 1e-4 || stationaryLen < 2) {
    return false;
  }

  for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
    statVisitedScratch[sIdx] = 0;
  }
  statVisitedScratch[sourceIdx] = 1;

  // BFS-collect downstream shiftable stationary peers (stunned non-Boss peers & partable spitters)
  const source = stationary[sourceIdx]!;
  let chainLen = 0;
  const seedMaxReq = (source.radius + statIndexMaxR) * 0.72;
  const seedBMin = yBandIdx(source.y - seedMaxReq - 1e-9);
  const seedBMax = yBandIdx(source.y + seedMaxReq + 1e-9);
  for (let b = seedBMin; b <= seedBMax; b += 1) {
    let wIdx = statYBandHead[b]!;
    while (wIdx !== -1) {
      if (statVisitedScratch[wIdx] === 0) {
        const w = stationary[wIdx]!;
        const shiftable =
          !w.isBoss &&
          ((w.stunTicksLeft ?? 0) > 0 ||
            (canStationaryLateralSeparate(w) && statPartDirScratch[wIdx] !== -dir));
        if (shiftable) {
          const sumR = source.radius + w.radius;
          if (sumR > 0) {
            const reqDist = sumR * 0.72;
            const dy = w.y - source.y;
            if (dy < reqDist && dy > -reqDist) {
              const dxDir = (w.x - source.x) * dir;
              if (dxDir > -1e-6) {
                const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - dy * dy));
                if (dxDir - reqDx < chainNeed - 1e-4) {
                  statVisitedScratch[wIdx] = 1;
                  statChainScratch[chainLen] = wIdx;
                  chainLen += 1;
                }
              }
            }
          }
        }
      }
      wIdx = statYBandNext[wIdx]!;
    }
  }
  if (chainLen === 0) {
    return false;
  }

  let head = 0;
  while (head < chainLen) {
    const uIdx = statChainScratch[head]!;
    head += 1;
    const u = stationary[uIdx]!;
    const uMaxReq = (u.radius + statIndexMaxR) * 0.72;
    const uBMin = yBandIdx(u.y - uMaxReq - 1e-9);
    const uBMax = yBandIdx(u.y + uMaxReq + 1e-9);
    for (let b = uBMin; b <= uBMax; b += 1) {
      let wIdx = statYBandHead[b]!;
      while (wIdx !== -1) {
        if (statVisitedScratch[wIdx] === 0) {
          const w = stationary[wIdx]!;
          const shiftable =
            !w.isBoss &&
            ((w.stunTicksLeft ?? 0) > 0 ||
              (canStationaryLateralSeparate(w) && statPartDirScratch[wIdx] !== -dir));
          if (shiftable) {
            const sumR = u.radius + w.radius;
            if (sumR > 0) {
              const reqDist = sumR * 0.72;
              const dy = w.y - u.y;
              if (dy < reqDist && dy > -reqDist) {
                const dxDir = (w.x - u.x) * dir;
                if (dxDir > -1e-6) {
                  const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - dy * dy));
                  if (dxDir - reqDx < chainNeed - 1e-4) {
                    statVisitedScratch[wIdx] = 1;
                    statChainScratch[chainLen] = wIdx;
                    chainLen += 1;
                  }
                }
              }
            }
          }
        }
        wIdx = statYBandNext[wIdx]!;
      }
    }
  }

  // Sort statChainScratch outermost-first in `dir` (descending x for +1, ascending x for -1)
  for (let i = 1; i < chainLen; i += 1) {
    const keyIdx = statChainScratch[i]!;
    const keyX = stationary[keyIdx]!.x;
    let k = i - 1;
    while (k >= 0) {
      const prevIdx = statChainScratch[k]!;
      const prevX = stationary[prevIdx]!.x;
      const shouldSwap =
        dir > 0
          ? prevX < keyX || (prevX === keyX && prevIdx > keyIdx)
          : prevX > keyX || (prevX === keyX && prevIdx > keyIdx);
      if (!shouldSwap) {
        break;
      }
      statChainScratch[k + 1] = prevIdx;
      k -= 1;
    }
    statChainScratch[k + 1] = keyIdx;
  }

  let shiftedAny = false;
  for (let ci = 0; ci < chainLen; ci += 1) {
    const uIdx = statChainScratch[ci]!;
    const u = stationary[uIdx]!;
    const prevBossDirU = bossPartDirScratch[uIdx]!;
    if (prevBossDirU === 0) {
      bossPartDirScratch[uIdx] = dir;
    } else if (prevBossDirU !== dir) {
      bossPartDirScratch[uIdx] = 2;
    }
    if (statPartDirScratch[uIdx] === 0) {
      statPartDirScratch[uIdx] = dir;
    }

    let step = computeStunnedUnitObstacleRoom(
      uIdx,
      u,
      dir,
      chainNeed,
      tb,
      sourceDirectOverlap,
      stationaryPreXs,
      moving,
      roadLeft,
      roadRight,
    );
    if (step > 1e-6) {
      step = clampStepAgainstStationaryNeighbors(uIdx, u, dir, step, stationary, stationaryLen);
    }
    if (step > 1e-6) {
      const nextUX = clampMoverX(
        u.x + dir * step,
        u.radius,
        stationaryPreXs[uIdx]!,
        roadLeft,
        roadRight,
      );
      if (Math.abs(nextUX - u.x) > 1e-6) {
        u.x = nextUX;
        shiftedAny = true;
      }
    }
  }

  return shiftedAny;
}

function shuntStunnedStationaryForMovingBosses(
  moving: readonly Asher[],
  stationary: readonly Asher[],
  stationaryPreXs: Float64Array,
  roadLeft: number,
  roadRight: number,
  midX: number,
): boolean {
  if (movingBossCount === 0 || immovStatCount === 0) {
    return false;
  }
  const stationaryLen = stationary.length;
  let shiftedAny = false;
  const hasMultipleMovingTidebringers = movingBossCount > 1;

  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const bIdx = movingBossIndicesScratch[bi]!;
    const tb = moving[bIdx]!;
    const entering = isBossEntering(tb);
    const tbStepY = computeBossEffectiveStepY(tb);
    const rawTbStepY =
      (tb.phaseTransitionTicks ?? 0) > 0 || (tb.chargeInterruptStaggerTicks ?? 0) > 0
        ? 0
        : Math.max(tb.vy, tb.speed) * FIXED_DT;
    const approachPad = entering
      ? Math.max(18, tbStepY * 20)
      : Math.max(24, tbStepY * 45) + (hasMultipleMovingTidebringers ? 40 : 0);
    const fastStepX = Math.max(
      MAX_SEPARATION_X_STEP,
      Math.min(MAX_TICK_LATERAL_STEP, rawTbStepY * 2.4),
    );
    const approachStepX = Math.min(fastStepX, Math.max(2.0, tbStepY * 2.0));

    // Per-Boss scratch reset so crossingNose and outward-blocked flags never alias across Bosses
    for (let ii = 0; ii < immovStatCount; ii += 1) {
      const sIdx = immovStatIndicesScratch[ii]!;
      statPushDirScratch[sIdx] = 0;
      bossPartStepScratch[sIdx] = 0;
    }

    let affectedCount = 0;
    for (let ii = 0; ii < immovStatCount; ii += 1) {
      const sIdx = immovStatIndicesScratch[ii]!;
      const s = stationary[sIdx]!;
      if (s.isBoss || (s.stunTicksLeft ?? 0) <= 0) {
        continue;
      }
      const sumR = tb.radius + s.radius;
      if (sumR <= 0) {
        continue;
      }
      const minDist = sumR * ASHER_SEPARATION_RATIO;
      const dx = s.x - tb.x;
      const dy = s.y - tb.y;
      const directOverlap = dx * dx + dy * dy < minDist * minDist;
      const inApproachBand =
        tb.y >= s.y - minDist - approachPad && tb.y <= s.y && Math.abs(dx) < minDist;
      if (!directOverlap && !inApproachBand) {
        continue;
      }
      if (!entering && shouldDepartingBossYield(tb, s, moving)) {
        continue;
      }

      const minRoadX = roadLeft + s.radius;
      const maxRoadX = roadRight - s.radius;
      const leftAvailDx = Math.max(0, tb.x - minRoadX);
      const rightAvailDx = Math.max(0, maxRoadX - tb.x);
      const safeClear = sumR * 0.72;
      const fitLeft = leftAvailDx >= safeClear - 1e-3;
      const fitRight = rightAvailDx >= safeClear - 1e-3;
      const targetAbsDx = directOverlap
        ? Math.sqrt(Math.max(0, minDist * minDist - dy * dy))
        : minDist;

      let dirX: number;
      let isCrossing = false;
      if (dy >= 0) {
        if (dx < -1e-3) {
          if (fitLeft) {
            dirX = -1;
          } else if (
            fitRight &&
            (dy >= safeClear - 1e-3 || (dy >= sumR * 0.58 && dy > leftAvailDx + 1e-3))
          ) {
            dirX = 1;
            isCrossing = true;
          } else {
            dirX = -1;
          }
        } else if (dx > 1e-3) {
          if (fitRight) {
            dirX = 1;
          } else if (
            fitLeft &&
            (dy >= safeClear - 1e-3 || (dy >= sumR * 0.58 && dy > rightAvailDx + 1e-3))
          ) {
            dirX = -1;
            isCrossing = true;
          } else {
            dirX = 1;
          }
        } else {
          if (fitRight && !fitLeft) {
            dirX = 1;
          } else if (fitLeft && !fitRight) {
            dirX = -1;
          } else if (rightAvailDx > leftAvailDx + 1e-3) {
            dirX = 1;
          } else if (leftAvailDx > rightAvailDx + 1e-3) {
            dirX = -1;
          } else {
            dirX =
              tb.x < midX - 1e-3
                ? 1
                : tb.x > midX + 1e-3
                  ? -1
                  : (tb.id + s.id) % 2 === 0
                    ? 1
                    : -1;
          }
          isCrossing = true;
        }
      } else {
        if (dx > 1e-3) {
          dirX = 1;
        } else if (dx < -1e-3) {
          dirX = -1;
        } else if (rightAvailDx > leftAvailDx + 1e-3) {
          dirX = 1;
        } else if (leftAvailDx > rightAvailDx + 1e-3) {
          dirX = -1;
        } else {
          dirX =
            tb.x < midX - 1e-3
              ? 1
              : tb.x > midX + 1e-3
                ? -1
                : (tb.id + s.id) % 2 === 0
                  ? 1
                  : -1;
        }
      }

      // Always record per-Boss direction in statPushDirScratch[sIdx] for crossingNose isolation
      statPushDirScratch[sIdx] = dirX;
      const desiredAbsDx = dy >= 0 ? minDist : targetAbsDx;
      const neededDx = Math.max(0, desiredAbsDx - dx * dirX);
      const stepCap = directOverlap || isCrossing ? MAX_TICK_LATERAL_STEP : approachStepX;
      const rawPushX = Math.min(stepCap, neededDx);
      if (rawPushX <= 1e-6) {
        const prevHold = bossPartDirScratch[sIdx]!;
        if (prevHold === 0) {
          bossPartDirScratch[sIdx] = dirX;
        } else if (prevHold !== dirX) {
          bossPartDirScratch[sIdx] = 2;
        }
        if ((dirX < 0 && s.x <= minRoadX + 1e-3) || (dirX > 0 && s.x >= maxRoadX - 1e-3)) {
          bossPartStepScratch[sIdx] = -1;
        }
        continue;
      }

      statSortedByXScratch[affectedCount] = sIdx;
      bossPartStepScratch[sIdx] = rawPushX;
      affectedCount += 1;
    }

    if (affectedCount > 0) {
      for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
        statPartDirScratch[sIdx] = 0;
      }
      for (let ai = 0; ai < affectedCount; ai += 1) {
        const sIdx = statSortedByXScratch[ai]!;
        const pDir = statPushDirScratch[sIdx]!;
        statPartDirScratch[sIdx] = pDir;
        const prevDir = bossPartDirScratch[sIdx]!;
        if (prevDir === 0) {
          bossPartDirScratch[sIdx] = pDir;
        } else if (prevDir !== pDir) {
          bossPartDirScratch[sIdx] = 2;
        }
      }

      for (let i = 1; i < affectedCount; i += 1) {
        const keyIdx = statSortedByXScratch[i]!;
        const keyX = stationary[keyIdx]!.x;
        let k = i - 1;
        while (
          k >= 0 &&
          (stationary[statSortedByXScratch[k]!]!.x > keyX ||
            (stationary[statSortedByXScratch[k]!]!.x === keyX &&
              statSortedByXScratch[k]! > keyIdx))
        ) {
          statSortedByXScratch[k + 1] = statSortedByXScratch[k]!;
          k -= 1;
        }
        statSortedByXScratch[k + 1] = keyIdx;
      }

      for (let pass = 0; pass < 2; pass += 1) {
        const targetDir = pass === 0 ? 1 : -1;
        const start = pass === 0 ? affectedCount - 1 : 0;
        const end = pass === 0 ? -1 : affectedCount;
        const step = pass === 0 ? -1 : 1;
        for (let oi = start; oi !== end; oi += step) {
          const sIdx = statSortedByXScratch[oi]!;
          const dirX = statPushDirScratch[sIdx]!;
          if (dirX !== targetDir) {
            continue;
          }
          const s = stationary[sIdx]!;
          const sSumR = tb.radius + s.radius;
          const sMinDist = sSumR * ASHER_SEPARATION_RATIO;
          const sdx = s.x - tb.x;
          const sdy = s.y - tb.y;
          const directOverlap = sdx * sdx + sdy * sdy < sMinDist * sMinDist;
          const requestedPush = bossPartStepScratch[sIdx]!;

          let pushX = computeStunnedUnitObstacleRoom(
            sIdx,
            s,
            dirX,
            requestedPush,
            tb,
            directOverlap,
            stationaryPreXs,
            moving,
            roadLeft,
            roadRight,
          );

          if (pushX > 1e-6 && stationaryLen > 1) {
            const roomBeforeChain = clampStepAgainstStationaryNeighbors(
              sIdx,
              s,
              dirX,
              pushX,
              stationary,
              stationaryLen,
            );
            const chainNeed = pushX - roomBeforeChain;
            if (chainNeed > 1e-4) {
              if (
                tryCompressStunnedChainForBoss(
                  sIdx,
                  dirX,
                  chainNeed,
                  tb,
                  directOverlap,
                  stationary,
                  stationaryLen,
                  stationaryPreXs,
                  moving,
                  roadLeft,
                  roadRight,
                )
              ) {
                shiftedAny = true;
              }
            }
            pushX = clampStepAgainstStationaryNeighbors(
              sIdx,
              s,
              dirX,
              pushX,
              stationary,
              stationaryLen,
            );
          }

          let actualMoved = 0;
          if (pushX > 1e-6) {
            const nextSX = clampMoverX(
              s.x + dirX * pushX,
              s.radius,
              stationaryPreXs[sIdx]!,
              roadLeft,
              roadRight,
            );
            actualMoved = (nextSX - s.x) * dirX;
            if (actualMoved > 1e-6) {
              s.x = nextSX;
              shiftedAny = true;
            }
          }
          if (requestedPush > 1e-3 && actualMoved < requestedPush - 0.25) {
            bossPartStepScratch[sIdx] = -1;
          }
        }
      }
    }

    // [R46-C1-1] Entering Bosses part stunned units laterally above, but must NEVER be vertically braked
    // or laterally nudged off their entrance corridor before reaching bossEngageY.
    if (entering) {
      continue;
    }

    const preTbY = movingPreYScratch[bIdx]!;
    let clampedTbY = tb.y;
    let nudgeDir = 0;
    let nudgeNeed = 0;
    for (let ii = 0; ii < immovStatCount; ii += 1) {
      const sIdx = immovStatIndicesScratch[ii]!;
      const s = stationary[sIdx]!;
      if (s.isBoss || (s.stunTicksLeft ?? 0) <= 0) {
        continue;
      }
      if (preTbY >= s.y) {
        continue;
      }
      const sumR = tb.radius + s.radius;
      if (sumR <= 0) {
        continue;
      }
      const reqDist = sumR * 0.72;
      const dx = s.x - tb.x;
      if (dx >= reqDist - 1e-4 || dx <= -reqDist + 1e-4) {
        continue;
      }
      const pDir = statPushDirScratch[sIdx]!;
      const crossingNose = (dx < -1e-3 && pDir === 1) || (dx > 1e-3 && pDir === -1);
      const safeY = crossingNose
        ? s.y - reqDist
        : s.y - Math.sqrt(Math.max(0, reqDist * reqDist - dx * dx));
      if (tb.y > safeY + 1e-6) {
        const nextY = safeY > preTbY ? safeY : preTbY;
        if (nextY < clampedTbY) {
          clampedTbY = nextY;
        }
        if (!crossingNose) {
          const leftAvail = Math.max(0, tb.x - (roadLeft + s.radius));
          const rightAvail = Math.max(0, roadRight - s.radius - tb.x);
          const fitL = leftAvail >= reqDist - 1e-3;
          const fitR = rightAvail >= reqDist - 1e-3;
          const blockedOutward = bossPartStepScratch[sIdx] === -1;
          let reqNudge = 0;
          if (dx < -1e-3 && ((!fitL && fitR) || (blockedOutward && fitR))) {
            reqNudge = 1;
          } else if (dx > 1e-3 && ((!fitR && fitL) || (blockedOutward && fitL))) {
            reqNudge = -1;
          } else if (Math.abs(dx) <= 1e-3 && blockedOutward) {
            if (pDir > 0 && fitL) {
              reqNudge = -1;
            } else if (pDir < 0 && fitR) {
              reqNudge = 1;
            } else {
              reqNudge =
                rightAvail > leftAvail + 1e-3
                  ? 1
                  : leftAvail > rightAvail + 1e-3
                    ? -1
                    : fitR || fitL
                      ? (tb.id + s.id) % 2 === 0
                        ? 1
                        : -1
                      : 0;
            }
          }
          if (reqNudge !== 0) {
            if (nudgeDir === 0) {
              nudgeDir = reqNudge;
            } else if (nudgeDir !== reqNudge) {
              nudgeDir = 2;
            }
            const need = reqDist + 1e-3 - Math.abs(dx);
            if (need > nudgeNeed) {
              nudgeNeed = need;
            }
          }
        }
      }
    }

    // [R46-C1-1 / R96-3] Clamp clampedTbY to bossFloorY BEFORE evaluating lateral-nudge neighbor clearance
    // so nudgeStep never tests neighbor overlap at an unreachable Y < bossFloorY.
    const bossFloorY = getBossEngageY(tb);
    if (tb.y >= bossFloorY && clampedTbY < bossFloorY) {
      clampedTbY = bossFloorY;
    }

    // Smooth open-road lateral nudge when tb is vertically braked by a wall-pinned / blocked stunned unit
    if (clampedTbY < tb.y && (nudgeDir === 1 || nudgeDir === -1) && nudgeNeed > 1e-6) {
      let nudgeStep = nudgeNeed < 2.0 ? nudgeNeed : 2.0;
      const preTbX = movingPreXScratch[bIdx]!;
      const roadRoom =
        nudgeDir > 0 ? roadRight - tb.radius - tb.x : tb.x - (roadLeft + tb.radius);
      const tickRoom =
        nudgeDir > 0
          ? preTbX + MAX_TICK_LATERAL_STEP - tb.x
          : tb.x - (preTbX - MAX_TICK_LATERAL_STEP);
      if (roadRoom < nudgeStep) nudgeStep = roadRoom;
      if (tickRoom < nudgeStep) nudgeStep = tickRoom;

      for (let ob = 0; ob < movingBossCount && nudgeStep > 1e-6; ob += 1) {
        const m = moving[movingBossIndicesScratch[ob]!]!;
        if (m.id === tb.id) {
          continue;
        }
        const mSumR = tb.radius + m.radius;
        const minClear = mSumR * 0.72;
        const mdy = m.y - clampedTbY;
        if (mdy < minClear && mdy > -minClear) {
          const mdx = (m.x - tb.x) * nudgeDir;
          if (mdx > -1e-3) {
            const reqDx = Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
            const room = mdx - reqDx;
            if (room < nudgeStep) {
              nudgeStep = room > 0 ? room : 0;
            }
          }
        }
      }

      if (nudgeStep > 1e-6 && stationaryLen > 0) {
        const maxSReq = (tb.radius + statIndexMaxR) * 0.85;
        const sBMin = yBandIdx(clampedTbY - maxSReq - 1e-9);
        const sBMax = yBandIdx(clampedTbY + maxSReq + 1e-9);
        for (let sb = sBMin; sb <= sBMax && nudgeStep > 1e-6; sb += 1) {
          let k = statYBandHead[sb]!;
          while (k !== -1) {
            const w = stationary[k]!;
            const wSumR = tb.radius + w.radius;
            if (wSumR > 0) {
              const reqDist = w.isBoss ? wSumR * 0.85 : wSumR * 0.72;
              const wdy = w.y - clampedTbY;
              if (wdy < reqDist && wdy > -reqDist) {
                const wdx = (w.x - tb.x) * nudgeDir;
                if (wdx > 1e-6) {
                  const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - wdy * wdy));
                  const room = wdx - reqDx;
                  if (room < nudgeStep) {
                    nudgeStep = room > 0 ? room : 0;
                    if (nudgeStep <= 1e-6) {
                      break;
                    }
                  }
                }
              }
            }
            k = statYBandNext[k]!;
          }
        }
      }

      if (nudgeStep > 1e-6 && movingNonBossCount > 0) {
        const maxMReq = (tb.radius + movingNonBossMaxR) * 0.72;
        const mBMin = yBandIdx(clampedTbY - maxMReq - 1e-9);
        const mBMax = yBandIdx(clampedTbY + maxMReq + 1e-9);
        for (let mb = mBMin; mb <= mBMax && nudgeStep > 1e-6; mb += 1) {
          let mi = movingYBandHead[mb]!;
          while (mi !== -1) {
            const m = moving[mi]!;
            const mSumR = tb.radius + m.radius;
            if (mSumR > 0) {
              const minClear = mSumR * 0.72;
              const mdy = m.y - clampedTbY;
              if (mdy < minClear && mdy > -minClear) {
                const mdx = (m.x - tb.x) * nudgeDir;
                if (mdx > -1e-3) {
                  const reqDx = Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
                  const room = mdx - reqDx;
                  if (room < nudgeStep) {
                    nudgeStep = room > 0 ? room : 0;
                    if (nudgeStep <= 1e-6) {
                      break;
                    }
                  }
                }
              }
            }
            mi = movingYBandNext[mi]!;
          }
        }
      }

      if (nudgeStep > 1e-6) {
        const nextTbX = clampMoverX(
          tb.x + nudgeDir * nudgeStep,
          tb.radius,
          preTbX,
          roadLeft,
          roadRight,
        );
        if (Math.abs(nextTbX - tb.x) > 1e-6) {
          tb.x = nextTbX;
          mXScratch[bIdx] = nextTbX;
          shiftedAny = true;
          clampedTbY = tb.y;
          for (let ii = 0; ii < immovStatCount; ii += 1) {
            const sIdx = immovStatIndicesScratch[ii]!;
            const s = stationary[sIdx]!;
            if (s.isBoss || (s.stunTicksLeft ?? 0) <= 0 || preTbY >= s.y) {
              continue;
            }
            const sumR = tb.radius + s.radius;
            if (sumR <= 0) {
              continue;
            }
            const reqDist = sumR * 0.72;
            const dx = s.x - tb.x;
            if (dx >= reqDist - 1e-4 || dx <= -reqDist + 1e-4) {
              continue;
            }
            const pDir = statPushDirScratch[sIdx]!;
            const crossingNose = (dx < -1e-3 && pDir === 1) || (dx > 1e-3 && pDir === -1);
            const safeY = crossingNose
              ? s.y - reqDist
              : s.y - Math.sqrt(Math.max(0, reqDist * reqDist - dx * dx));
            if (clampedTbY > safeY) {
              const nextY = safeY > preTbY ? safeY : preTbY;
              if (nextY < clampedTbY) {
                clampedTbY = nextY;
              }
            }
          }
        }
      }
    }

    // [R46-C1-1 / R96-3] Re-enforce engage floor after post-nudge Y recomputation.
    if (tb.y >= bossFloorY && clampedTbY < bossFloorY) {
      clampedTbY = bossFloorY;
    }

    if (clampedTbY < tb.y) {
      tb.y = clampedTbY;
      mYScratch[bIdx] = clampedTbY;
      if (mFwdCapYScratch[bIdx]! > clampedTbY) {
        mFwdCapYScratch[bIdx] = clampedTbY;
      }
    }
  }

  return shiftedAny;
}

function tryShiftStationaryChain(
  startIdx: number,
  dir: number,
  stationary: readonly Asher[],
  stationaryLen: number,
  stationaryPreXs: Float64Array,
  moving: readonly Asher[],
  _movingLen: number,
  pocketMoverIdx: number,
): void {
  const desiredStep = sepHelperF64Scratch[0]!;
  const roadLeft = sepHelperF64Scratch[1]!;
  const roadRight = sepHelperF64Scratch[2]!;
  if (desiredStep <= 1e-4) {
    sepHelperF64Scratch[0] = 0;
    return;
  }
  const first = stationary[startIdx]!;
  if (
    !canStationaryLateralSeparate(first) ||
    statPartDirScratch[startIdx] === -dir ||
    statPartDirScratch[startIdx] === 2
  ) {
    sepHelperF64Scratch[0] = 0;
    return;
  }

  for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
    statVisitedScratch[sIdx] = 0;
  }
  statVisitedScratch[startIdx] = 1;
  statChainScratch[0] = startIdx;
  let chainLen = 1;
  let head = 0;
  let avail = desiredStep;

  while (head < chainLen) {
    const uIdx = statChainScratch[head]!;
    head += 1;
    const u = stationary[uIdx]!;
    if (
      !canStationaryLateralSeparate(u) ||
      statPartDirScratch[uIdx] === -dir ||
      statPartDirScratch[uIdx] === 2
    ) {
      sepHelperF64Scratch[0] = 0;
      return;
    }

    const preXU = stationaryPreXs[uIdx]!;
    const roadRoom = dir > 0 ? roadRight - u.radius - u.x : u.x - (roadLeft + u.radius);
    const tickRoom =
      dir > 0 ? preXU + MAX_TICK_LATERAL_STEP - u.x : u.x - (preXU - MAX_TICK_LATERAL_STEP);
    if (roadRoom < avail) avail = roadRoom;
    if (tickRoom < avail) avail = tickRoom;
    if (avail <= 1e-4) {
      sepHelperF64Scratch[0] = 0;
      return;
    }

    // Verify all-mover clearance (>= 0.72 * sumR for regular movers, full separation ratio for moving Bosses)
    // including movers below clusterMaxY and approaching Bosses.
    for (let bi = 0; bi < movingBossCount; bi += 1) {
      const mi = movingBossIndicesScratch[bi]!;
      if (mi === pocketMoverIdx) {
        continue;
      }
      const m = moving[mi]!;
      const mSumR = u.radius + m.radius;
      const minClear = mSumR * ASHER_SEPARATION_RATIO;
      const mdy = m.y - u.y;
      const inBossCorridor =
        !isBossEntering(m) &&
        mdy < 0 &&
        -mdy <=
          mSumR * ASHER_SEPARATION_RATIO +
            Math.max(24, movingBossStepYScratch[bi]! * 45) +
            40;
      if ((mdy < minClear && mdy > -minClear) || inBossCorridor) {
        const mdx = (m.x - u.x) * dir;
        if (mdx > -1e-3) {
          const reqDx = inBossCorridor
            ? minClear
            : Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
          const moverRoom = mdx - reqDx;
          if (moverRoom < avail) {
            avail = moverRoom;
            if (avail <= 1e-4) {
              sepHelperF64Scratch[0] = 0;
              return;
            }
          }
        }
      }
    }
    if (movingNonBossCount > 0) {
      const maxMReq = ((u.radius > 0 ? u.radius : 0) + movingNonBossMaxR) * 0.72;
      const cMinY = fineGridCellY(u.y - maxMReq);
      const cMaxY = fineGridCellY(u.y + maxMReq);
      const spanX = avail + maxMReq;
      const cMinX = fineGridCellX(dir > 0 ? u.x - 1e-3 : u.x - spanX);
      const cMaxX = fineGridCellX(dir > 0 ? u.x + spanX : u.x + 1e-3);
      for (let cy = cMinY; cy <= cMaxY; cy += 1) {
        const rowOff = cy * FINE_GRID_COLS;
        for (let cx = cMinX; cx <= cMaxX; cx += 1) {
          let mi = movingFineGridHead[rowOff + cx]!;
          while (mi !== -1) {
            if (mi !== pocketMoverIdx) {
              const m = moving[mi]!;
              const mSumR = u.radius + m.radius;
              const minClear = mSumR * 0.72;
              const mdy = m.y - u.y;
              if (mdy < minClear && mdy > -minClear) {
                const mdx = (m.x - u.x) * dir;
                if (mdx > -1e-3) {
                  const reqDx = Math.sqrt(Math.max(0, minClear * minClear - mdy * mdy));
                  const moverRoom = mdx - reqDx;
                  if (moverRoom < avail) {
                    avail = moverRoom;
                    if (avail <= 1e-4) {
                      sepHelperF64Scratch[0] = 0;
                      return;
                    }
                  }
                }
              }
            }
            mi = movingFineGridNext[mi]!;
          }
        }
      }
    }

    // Collect colliding partable stationary neighbors into chain in strictly ascending wIdx order;
    // clamp strictly before immovable ones so avail shrinkage & BFS order match baseline bit-identically.
    const maxStatR = (u.radius > 0 ? u.radius : 0) + statIndexMaxR;
    const sBMin = yBandIdx(u.y - maxStatR - 1e-9);
    const sBMax = yBandIdx(u.y + maxStatR + 1e-9);
    const sCount = collectSortedYBands(
      statYBandHead,
      statYBandNext,
      sBMin,
      sBMax,
      shiftStatBandScratch,
    );
    for (let si = 0; si < sCount; si += 1) {
      const wIdx = shiftStatBandScratch[si]!;
      if (statVisitedScratch[wIdx] !== 0) {
        continue;
      }
      const w = stationary[wIdx]!;
      const sumR = u.radius + w.radius;
      if (sumR <= 0) {
        continue;
      }
      const dy = w.y - u.y;
      if (dy >= sumR || dy <= -sumR) {
        continue;
      }
      const dxDir = (w.x - u.x) * dir;
      if (dxDir <= -1e-6) {
        continue;
      }
      const reqSepX = Math.sqrt(Math.max(0, sumR * sumR - dy * dy));
      const gap = dxDir - reqSepX;
      if (gap < avail - 1e-4) {
        if (canStationaryLateralSeparate(w)) {
          if (statPartDirScratch[wIdx] === -dir || statPartDirScratch[wIdx] === 2) {
            sepHelperF64Scratch[0] = 0;
            return;
          }
          statVisitedScratch[wIdx] = 1;
          statChainScratch[chainLen] = wIdx;
          chainLen += 1;
        } else {
          if (gap < avail) {
            avail = gap;
            if (avail <= 1e-4) {
              sepHelperF64Scratch[0] = 0;
              return;
            }
          }
        }
      }
    }
  }

  if (avail <= 1e-4) {
    sepHelperF64Scratch[0] = 0;
    return;
  }
  for (let ci = 0; ci < chainLen; ci += 1) {
    const uIdx = statChainScratch[ci]!;
    const u = stationary[uIdx]!;
    const roadMinU = roadLeft + u.radius;
    const roadMaxU = roadRight - u.radius;
    const preXU = stationaryPreXs[uIdx]!;
    const rawNextU = u.x + dir * avail;
    if (roadMinU > roadMaxU) {
      u.x = (roadLeft + roadRight) * 0.5;
    } else {
      const minXU = Math.max(roadMinU, preXU - MAX_TICK_LATERAL_STEP);
      const maxXU = Math.min(roadMaxU, preXU + MAX_TICK_LATERAL_STEP);
      if (minXU > maxXU) {
        u.x = rawNextU < roadMinU ? roadMinU : rawNextU > roadMaxU ? roadMaxU : rawNextU;
      } else {
        u.x = rawNextU < minXU ? minXU : rawNextU > maxXU ? maxXU : rawNextU;
      }
    }
    statPartDirScratch[uIdx] = dir;
  }
  sepHelperF64Scratch[0] = avail;
}

function partStationarySpittersForPocketedMovers(
  moving: readonly Asher[],
  stationary: readonly Asher[],
  stationaryPreXs: Float64Array,
  roadLeft: number,
  roadRight: number,
): boolean {
  const movingLen = moving.length;
  const stationaryLen = stationary.length;
  if (movingLen === 0 || stationaryLen === 0) {
    return false;
  }

  let hasPartable = false;
  for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
    statPartDirScratch[sIdx] = bossPartDirScratch[sIdx]!;
    if (canStationaryLateralSeparate(stationary[sIdx]!)) {
      hasPartable = true;
    }
  }
  if (!hasPartable) {
    return false;
  }

  let shiftedAny = false;
  for (let mi = 0; mi < movingLen; mi += 1) {
    const a = moving[mi]!;
    if (a.isBoss || a.y <= 0) {
      continue;
    }
    const maxUMinDist = (a.radius + statIndexMaxR) * ASHER_SEPARATION_RATIO;
    if (
      a.y > statIndexMaxY + maxUMinDist * 0.25 ||
      a.y < statIndexMinY - maxUMinDist * 0.88
    ) {
      continue;
    }
    const minRoadX = roadLeft + a.radius;
    const maxRoadX = roadRight - a.radius;

    let leftIdx = -1;
    let leftX = Number.NEGATIVE_INFINITY;
    let rightIdx = -1;
    let rightX = Number.POSITIVE_INFINITY;

    const sCount = collectSortedYBands(
      statYBandHead,
      statYBandNext,
      yBandIdx(a.y - maxUMinDist * 0.25 - 1e-9),
      yBandIdx(a.y + maxUMinDist * 0.88 + 1e-9),
      statBandScratch,
    );
    for (let si = 0; si < sCount; si += 1) {
      const sIdx = statBandScratch[si]!;
      const u = stationary[sIdx]!;
      const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
      if (uMinDist <= 0) {
        continue;
      }
      if (a.y > u.y + uMinDist * 0.25 || a.y < u.y - uMinDist * 0.88) {
        continue;
      }
      const dx = a.x - u.x;
      if (dx >= 0) {
        if (dx < uMinDist * 2.0 && u.x > leftX) {
          leftX = u.x;
          leftIdx = sIdx;
        }
      } else {
        if (-dx < uMinDist * 2.0 && u.x < rightX) {
          rightX = u.x;
          rightIdx = sIdx;
        }
      }
    }

    if (leftIdx >= 0 && rightIdx >= 0) {
      const leftU = stationary[leftIdx]!;
      const rightU = stationary[rightIdx]!;
      const minL = (a.radius + leftU.radius) * ASHER_SEPARATION_RATIO;
      const minR = (a.radius + rightU.radius) * ASHER_SEPARATION_RATIO;
      const span = rightU.x - leftU.x;
      const reqSpan = minL + minR;
      const dlx = a.x - leftU.x;
      const dly = a.y - leftU.y;
      const drx = a.x - rightU.x;
      const dry = a.y - rightU.y;
      const overlapsFlank =
        dlx * dlx + dly * dly < minL * minL || drx * drx + dry * dry < minR * minR;
      const inDeepPocketY =
        leftU.y - a.y < minL * 0.72 ||
        rightU.y - a.y < minR * 0.72 ||
        (overlapsFlank && (leftU.y - a.y < minL * 0.85 || rightU.y - a.y < minR * 0.85));
      if (span < reqSpan + 1.5 && inDeepPocketY) {
        const needed = reqSpan + 1.5 - span;
        const halfStep = Math.min(1.4, needed * 0.55);
        sepHelperF64Scratch[0] = halfStep;
        sepHelperF64Scratch[1] = roadLeft;
        sepHelperF64Scratch[2] = roadRight;
        tryShiftStationaryChain(
          leftIdx,
          -1,
          stationary,
          stationaryLen,
          stationaryPreXs,
          moving,
          movingLen,
          mi,
        );
        const movedL = sepHelperF64Scratch[0]!;
        sepHelperF64Scratch[0] = halfStep;
        sepHelperF64Scratch[1] = roadLeft;
        sepHelperF64Scratch[2] = roadRight;
        tryShiftStationaryChain(
          rightIdx,
          1,
          stationary,
          stationaryLen,
          stationaryPreXs,
          moving,
          movingLen,
          mi,
        );
        const movedR = sepHelperF64Scratch[0]!;
        if (movedL > 0 || movedR > 0) {
          shiftedAny = true;
        }
        const rem = needed - movedL - movedR;
        if (rem > 0.1) {
          if (movedL <= 1e-4 && movedR > 1e-4) {
            sepHelperF64Scratch[0] = Math.min(1.8 - movedR, rem);
            sepHelperF64Scratch[1] = roadLeft;
            sepHelperF64Scratch[2] = roadRight;
            tryShiftStationaryChain(
              rightIdx,
              1,
              stationary,
              stationaryLen,
              stationaryPreXs,
              moving,
              movingLen,
              mi,
            );
          } else if (movedR <= 1e-4 && movedL > 1e-4) {
            sepHelperF64Scratch[0] = Math.min(1.8 - movedL, rem);
            sepHelperF64Scratch[1] = roadLeft;
            sepHelperF64Scratch[2] = roadRight;
            tryShiftStationaryChain(
              leftIdx,
              -1,
              stationary,
              stationaryLen,
              stationaryPreXs,
              moving,
              movingLen,
              mi,
            );
          }
        }
      }
    } else if (leftIdx < 0 && rightIdx >= 0) {
      const rightU = stationary[rightIdx]!;
      const minR = (a.radius + rightU.radius) * ASHER_SEPARATION_RATIO;
      const wallGap = rightU.x - minRoadX;
      const nearLeftRail = a.x <= minRoadX + (a.radius + rightU.radius) * 0.45;
      const inRailPocketY =
        rightU.y - a.y < minR * 0.64 ||
        (a.x <= minRoadX + 2.5 && rightU.y - a.y < minR * 0.76);
      if (wallGap < minR - 0.5 && nearLeftRail && inRailPocketY) {
        const needed = minR - wallGap;
        sepHelperF64Scratch[0] = Math.min(1.6, needed);
        sepHelperF64Scratch[1] = roadLeft;
        sepHelperF64Scratch[2] = roadRight;
        tryShiftStationaryChain(
          rightIdx,
          1,
          stationary,
          stationaryLen,
          stationaryPreXs,
          moving,
          movingLen,
          mi,
        );
        if (sepHelperF64Scratch[0]! > 0) {
          shiftedAny = true;
        }
      }
    } else if (rightIdx < 0 && leftIdx >= 0) {
      const leftU = stationary[leftIdx]!;
      const minL = (a.radius + leftU.radius) * ASHER_SEPARATION_RATIO;
      const wallGap = maxRoadX - leftU.x;
      const nearRightRail = a.x >= maxRoadX - (a.radius + leftU.radius) * 0.45;
      const inRailPocketY =
        leftU.y - a.y < minL * 0.64 ||
        (a.x >= maxRoadX - 2.5 && leftU.y - a.y < minL * 0.76);
      if (wallGap < minL - 0.5 && nearRightRail && inRailPocketY) {
        const needed = minL - wallGap;
        sepHelperF64Scratch[0] = Math.min(1.6, needed);
        sepHelperF64Scratch[1] = roadLeft;
        sepHelperF64Scratch[2] = roadRight;
        tryShiftStationaryChain(
          leftIdx,
          -1,
          stationary,
          stationaryLen,
          stationaryPreXs,
          moving,
          movingLen,
          mi,
        );
        if (sepHelperF64Scratch[0]! > 0) {
          shiftedAny = true;
        }
      }
    }
  }
  return shiftedAny;
}

function resolveBypassDirX(
  aId: number,
  offset: number,
  midRef: number,
  minId: number,
  canL: boolean,
  canR: boolean,
  midX: number,
  eps: number,
): number {
  if (!canL && canR) return 1;
  if (canL && !canR) return -1;
  return offset > eps
    ? 1
    : offset < -eps
      ? -1
      : midRef < midX - 1e-3
        ? 1
        : midRef > midX + 1e-3
          ? -1
          : (aId + minId) % 2 === 0
            ? 1
            : -1;
}

function partPocketPinchedSpitters(
  moving: readonly Asher[],
  stationary: readonly Asher[],
  preXs: Float64Array,
  roadLeft: number,
  roadRight: number,
  priorShifted: boolean,
): void {
  const sLen = stationary.length;
  if (moving.length === 0 || sLen === 0) return;
  const maxStep = MAX_SEPARATION_X_STEP * 0.75;
  const statMinY = statIndexMinY;
  const statMaxY = statIndexMaxY;
  const statMaxR = statIndexMaxR;

  // Snapshot stationary coords into flat SoA scratch arrays once (zero polymorphic object loads in hot loops).
  for (let sIdx = 0; sIdx < sLen; sIdx += 1) {
    const s = stationary[sIdx]!;
    statXScratch[sIdx] = s.x;
    statYScratch[sIdx] = s.y;
    statRScratch[sIdx] = s.radius;
  }

  // Phase 1: Upper-pocket parting (two-spitter sub-0.705 & wall-vs-spitter), capped per-tick before clampMoverX.
  // Reuses R44-D1 SoA arrays and direct stationary Y-band linked lists (zero allocations, zero per-mover sorting).
  let shiftedAny = priorShifted;
  for (let k = 0; k < movingNonBossCount; k += 1) {
    const mIdx = nonBossMovingIdxScratch[k]!;
    const ay = mYScratch[mIdx]!;
    const ar = mRScratch[mIdx]!;
    const ax = mXScratch[mIdx]!;
    const maxDy = (ar + statMaxR) * ASHER_SEPARATION_RATIO * 0.72;
    const nearWallReach = (ar + statMaxR) * 2.05;
    const nearLeftWall = ax - (roadLeft + ar) < nearWallReach;
    const nearRightWall = roadRight - ar - ax < nearWallReach;
    const nearWallCheck = nearLeftWall || nearRightWall;
    const maxStatUMin = (ar + statMaxR) * ASHER_SEPARATION_RATIO;
    const maxClusterCoupleDy =
      maxStatUMin + Math.min(STATIONARY_CLUSTER_MAX_BAND_Y, maxStatUMin);
    const effectiveMaxDy = nearWallCheck ? maxClusterCoupleDy : maxDy;
    if (ay + effectiveMaxDy <= statMinY || ay >= statMaxY) {
      continue;
    }
    let hitL = -1;
    let hitR = -1;
    let hitLX = -Infinity;
    let hitRX = Infinity;
    let nearL = -1;
    let nearR = -1;
    let nearLX = -Infinity;
    let nearRX = Infinity;
    let wallHitL = -1;
    let wallHitR = -1;
    let wallHitLX = -Infinity;
    let wallHitRX = Infinity;
    let extWallHitL = -1;
    let extWallHitR = -1;
    let extWallHitLDy = Infinity;
    let extWallHitRDy = Infinity;
    let extWallHitLX = -Infinity;
    let extWallHitRX = Infinity;
    const bMin = yBandIdx(ay - 1e-9);
    const bMax = yBandIdx(ay + effectiveMaxDy + 1e-9);
    for (let b = bMin; b <= bMax; b += 1) {
      let sIdx = statYBandHead[b]!;
      while (sIdx !== -1) {
        const dy = ay - statYScratch[sIdx]!;
        if (dy < 0) {
          const statR = statRScratch[sIdx]!;
          const uMin = (ar + statR) * ASHER_SEPARATION_RATIO;
          if (-dy < uMin * 0.72) {
            const ux = statXScratch[sIdx]!;
            const dx = ax - ux;
            const hit = -dy < uMin * 0.665 && dx * dx + dy * dy < uMin * uMin;
            if (ux <= ax) {
              if (ux > nearLX || (ux === nearLX && sIdx < nearL)) {
                nearLX = ux;
                nearL = sIdx;
              }
              if (hit && (ux > hitLX || (ux === hitLX && sIdx < hitL))) {
                hitLX = ux;
                hitL = sIdx;
              }
            } else {
              if (ux < nearRX || (ux === nearRX && sIdx < nearR)) {
                nearRX = ux;
                nearR = sIdx;
              }
              if (hit && (ux < hitRX || (ux === hitRX && sIdx < hitR))) {
                hitRX = ux;
                hitR = sIdx;
              }
            }
          }
          if (nearWallCheck) {
            const negDy = -dy;
            const wallGapThreshold = uMin - 1e-3;
            if (negDy < uMin) {
              const ux = statXScratch[sIdx]!;
              const dx = ax - ux;
              if (nearLeftWall && dx < uMin && ux - (roadLeft + ar) < wallGapThreshold) {
                if (ux > wallHitLX || (ux === wallHitLX && sIdx < wallHitL)) {
                  wallHitLX = ux;
                  wallHitL = sIdx;
                }
              }
              if (nearRightWall && dx > -uMin && roadRight - ar - ux < wallGapThreshold) {
                if (ux < wallHitRX || (ux === wallHitRX && sIdx < wallHitR)) {
                  wallHitRX = ux;
                  wallHitR = sIdx;
                }
              }
            } else if (negDy < maxClusterCoupleDy) {
              const ux = statXScratch[sIdx]!;
              const dx = ax - ux;
              if (nearLeftWall && dx < uMin && ux - (roadLeft + ar) < wallGapThreshold) {
                if (
                  negDy < extWallHitLDy ||
                  (negDy === extWallHitLDy &&
                    (ux > extWallHitLX || (ux === extWallHitLX && sIdx < extWallHitL)))
                ) {
                  extWallHitLDy = negDy;
                  extWallHitLX = ux;
                  extWallHitL = sIdx;
                }
              }
              if (nearRightWall && dx > -uMin && roadRight - ar - ux < wallGapThreshold) {
                if (
                  negDy < extWallHitRDy ||
                  (negDy === extWallHitRDy &&
                    (ux < extWallHitRX || (ux === extWallHitRX && sIdx < extWallHitR)))
                ) {
                  extWallHitRDy = negDy;
                  extWallHitRX = ux;
                  extWallHitR = sIdx;
                }
              }
            }
          }
        }
        sIdx = statYBandNext[sIdx]!;
      }
    }
    if (
      hitL < 0 &&
      hitR < 0 &&
      wallHitL < 0 &&
      wallHitR < 0 &&
      extWallHitL < 0 &&
      extWallHitR < 0
    ) {
      continue;
    }
    let handledLowerPocket = false;
    if (hitL >= 0 || hitR >= 0) {
      const leftIdx = hitL >= 0 ? hitL : nearL;
      const rightIdx = hitR >= 0 ? hitR : nearR;
      if (leftIdx < 0 || rightIdx < 0) {
        const wIdx = leftIdx < 0 ? hitR : hitL;
        if (wIdx >= 0) {
          const pushDir = leftIdx < 0 ? 1 : -1;
          const prevWX = statXScratch[wIdx]!;
          const wR = statRScratch[wIdx]!;
          const gap = leftIdx < 0 ? prevWX - (roadLeft + ar) : roadRight - ar - prevWX;
          const deficit = 0.725 * (ar + wR) - gap;
          if (deficit > 1e-3 && statCanSepScratch[wIdx] !== 0) {
            const bDir = bossPartDirScratch[wIdx]!;
            if (bDir !== -pushDir && bDir !== 2) {
              const baseWX = kbRowXScratch[wIdx]!;
              const nextWX = clampMoverX(
                clamp(
                  prevWX + pushDir * Math.min(maxStep, deficit),
                  baseWX - maxStep,
                  baseWX + maxStep,
                ),
                wR,
                preXs[wIdx]!,
                roadLeft,
                roadRight,
              );
              if (Math.abs(nextWX - prevWX) > 1e-6) {
                statXScratch[wIdx] = nextWX;
                handledLowerPocket = true;
                shiftedAny = true;
              }
            }
          }
        }
      } else {
        const prevLX = statXScratch[leftIdx]!;
        const prevRX = statXScratch[rightIdx]!;
        const leftR = statRScratch[leftIdx]!;
        const rightR = statRScratch[rightIdx]!;
        const deficit = 0.705 * (ar * 2 + leftR + rightR) - (prevRX - prevLX);
        const bDirL = bossPartDirScratch[leftIdx]!;
        const bDirR = bossPartDirScratch[rightIdx]!;
        const canL = statCanSepScratch[leftIdx] !== 0 && bDirL !== 1 && bDirL !== 2;
        const canR = statCanSepScratch[rightIdx] !== 0 && bDirR !== -1 && bDirR !== 2;
        if (deficit > 1e-3 && (canL || canR)) {
          const baseLX = kbRowXScratch[leftIdx]!;
          const baseRX = kbRowXScratch[rightIdx]!;
          let nextLX = prevLX;
          if (canL) {
            nextLX = clampMoverX(
              clamp(
                prevLX -
                  Math.min(
                    maxStep,
                    canR && roadRight - rightR - prevRX > 0.5 ? deficit * 0.5 : deficit,
                  ),
                baseLX - maxStep,
                baseLX + maxStep,
              ),
              leftR,
              preXs[leftIdx]!,
              roadLeft,
              roadRight,
            );
            statXScratch[leftIdx] = nextLX;
          }
          const remR = deficit - (prevLX - nextLX);
          let nextRX = prevRX;
          if (canR && remR > 1e-3) {
            nextRX = clampMoverX(
              clamp(prevRX + Math.min(maxStep, remR), baseRX - maxStep, baseRX + maxStep),
              rightR,
              preXs[rightIdx]!,
              roadLeft,
              roadRight,
            );
            statXScratch[rightIdx] = nextRX;
          }
          if (Math.abs(nextLX - prevLX) > 1e-6 || Math.abs(nextRX - prevRX) > 1e-6) {
            handledLowerPocket = true;
            shiftedAny = true;
          }
        }
      }
    }
    if (handledLowerPocket || (hitL >= 0 && hitR >= 0)) {
      continue;
    }
    // R167-7, R169-2, R171-1 & R171-2: Near-wall staggered pocket — mover is blocked below by a
    // single wall-side stationary unit wIdx (cannot pass between wIdx and that road boundary,
    // synchronized with precomputeStationaryClusters < uMin - 1e-3 across the (0, 1.0)*uMin direct
    // band plus the cluster-coupled vertical horizon for 2-member staggered pockets) AND pinched on
    // its inward flank by an upper-staggered or lower-staggered separable spitter
    // (-0.665 * uMin < dy < uMin, matching P's full circular repulsion envelope).
    // Shift the inward spitter away from the wall (-wallDir), respecting road bounds, Boss parting,
    // and other stationary spitters, so the pocketed mover cleanly escapes inward and clears wIdx.
    let wallWIdx = -1;
    let wallDir = 0;
    let usedExtWallHit = false;
    if (
      hitR >= 0 &&
      nearRightWall &&
      roadRight - ar - statXScratch[hitR]! <
        (ar + statRScratch[hitR]!) * ASHER_SEPARATION_RATIO - 1e-3
    ) {
      wallWIdx = hitR;
      wallDir = 1;
    } else if (
      hitL >= 0 &&
      nearLeftWall &&
      statXScratch[hitL]! - (roadLeft + ar) <
        (ar + statRScratch[hitL]!) * ASHER_SEPARATION_RATIO - 1e-3
    ) {
      wallWIdx = hitL;
      wallDir = -1;
    } else if (
      hitL >= 0 &&
      nearRightWall &&
      roadRight - ar - statXScratch[hitL]! <
        (ar + statRScratch[hitL]!) * ASHER_SEPARATION_RATIO - 1e-3
    ) {
      wallWIdx = hitL;
      wallDir = 1;
    } else if (
      hitR >= 0 &&
      nearLeftWall &&
      statXScratch[hitR]! - (roadLeft + ar) <
        (ar + statRScratch[hitR]!) * ASHER_SEPARATION_RATIO - 1e-3
    ) {
      wallWIdx = hitR;
      wallDir = -1;
    } else if (wallHitR >= 0 && wallHitL < 0) {
      wallWIdx = wallHitR;
      wallDir = 1;
    } else if (wallHitL >= 0 && wallHitR < 0) {
      wallWIdx = wallHitL;
      wallDir = -1;
    } else if (extWallHitR >= 0 && extWallHitL < 0) {
      wallWIdx = extWallHitR;
      wallDir = 1;
      usedExtWallHit = true;
    } else if (extWallHitL >= 0 && extWallHitR < 0) {
      wallWIdx = extWallHitL;
      wallDir = -1;
      usedExtWallHit = true;
    } else {
      continue;
    }
    const wallWX = statXScratch[wallWIdx]!;
    const wallWR = statRScratch[wallWIdx]!;
    const sameWallGap = wallDir > 0 ? roadRight - ar - wallWX : wallWX - (roadLeft + ar);
    if (sameWallGap >= (ar + wallWR) * ASHER_SEPARATION_RATIO - 1e-3) {
      continue;
    }
    const inwardDir = -wallDir;
    const preAY = movingPreYScratch[mIdx]!;
    const minPinchRefY = preAY < ay ? preAY : ay;
    const upperMaxDy = (ar + statMaxR) * ASHER_SEPARATION_RATIO;
    const lowerMaxDy = (ar + statMaxR) * ASHER_SEPARATION_RATIO * 0.665;
    const uBMin = yBandIdx(minPinchRefY - upperMaxDy - 1e-9);
    const uBMax = yBandIdx(ay + lowerMaxDy + 1e-9);
    let pinchIdx = -1;
    let pinchDistX = Infinity;
    for (let b = uBMin; b <= uBMax; b += 1) {
      let sIdx = statYBandHead[b]!;
      while (sIdx !== -1) {
        if (sIdx !== wallWIdx) {
          const statY = statYScratch[sIdx]!;
          const rawDy = ay - statY;
          const dy = rawDy > 0 && preAY < ay ? Math.max(0, preAY - statY) : rawDy;
          const uMin = (ar + statRScratch[sIdx]!) * ASHER_SEPARATION_RATIO;
          if (dy > -uMin * 0.665 && dy < uMin) {
            const inwardDx = (ax - statXScratch[sIdx]!) * wallDir;
            if (inwardDx >= 0) {
              const padU = uMin + 1;
              if (inwardDx * inwardDx + dy * dy <= padU * padU) {
                if (inwardDx < pinchDistX || (inwardDx === pinchDistX && sIdx < pinchIdx)) {
                  pinchDistX = inwardDx;
                  pinchIdx = sIdx;
                }
              }
            }
          }
        }
        sIdx = statYBandNext[sIdx]!;
      }
    }
    if (pinchIdx < 0 || statCanSepScratch[pinchIdx] === 0) {
      continue;
    }
    if (usedExtWallHit) {
      const pR = statRScratch[pinchIdx]!;
      const pUMin = (ar + pR) * ASHER_SEPARATION_RATIO;
      const wUMin = (ar + wallWR) * ASHER_SEPARATION_RATIO;
      const maxPairDy = Math.min(
        STATIONARY_CLUSTER_MAX_BAND_Y,
        pUMin > wUMin ? pUMin : wUMin,
      );
      const wpDy = statYScratch[wallWIdx]! - statYScratch[pinchIdx]!;
      if (wpDy < -maxPairDy || wpDy > maxPairDy) {
        continue;
      }
      const maxLinkDy =
        (pUMin < wUMin ? pUMin : wUMin) + (pR < wallWR ? pR : wallWR);
      if (wpDy < -maxLinkDy || wpDy > maxLinkDy) {
        continue;
      }
      const linkDist = pUMin + wUMin + 0.5;
      const wpDx = wallWX - statXScratch[pinchIdx]!;
      if (wpDx * wpDx + wpDy * wpDy >= linkDist * linkDist) {
        continue;
      }
    }
    const bDirP = bossPartDirScratch[pinchIdx]!;
    if (bDirP === wallDir || bDirP === 2) {
      continue;
    }
    const prevPX = statXScratch[pinchIdx]!;
    const pR = statRScratch[pinchIdx]!;
    const pinchSpan = (wallWX - prevPX) * wallDir;
    const pinchDeficit = 0.78 * (ar * 2 + pR + wallWR) - pinchSpan;
    if (pinchDeficit <= 1e-3) {
      continue;
    }
    const basePX = kbRowXScratch[pinchIdx]!;
    const maxBaseRoom =
      inwardDir > 0 ? basePX + maxStep - prevPX : prevPX - (basePX - maxStep);
    let stepP = maxStep < pinchDeficit ? maxStep : pinchDeficit;
    if (maxBaseRoom < stepP) {
      stepP = maxBaseRoom;
    }
    if (stepP > 1e-6) {
      const py = statYScratch[pinchIdx]!;
      const maxSReq = (pR + statMaxR) * 0.85;
      const sBMin = yBandIdx(py - maxSReq - 1e-9);
      const sBMax = yBandIdx(py + maxSReq + 1e-9);
      for (let sb = sBMin; sb <= sBMax && stepP > 1e-6; sb += 1) {
        let oIdx = statYBandHead[sb]!;
        while (oIdx !== -1) {
          if (oIdx !== pinchIdx) {
            const oSumR = pR + statRScratch[oIdx]!;
            if (oSumR > 0) {
              const oCanSep =
                statCanSepScratch[oIdx] !== 0 &&
                bossPartDirScratch[oIdx] !== wallDir &&
                bossPartDirScratch[oIdx] !== 2;
              const reqDist = oSumR * (oCanSep ? 0.68 : 0.85);
              const ody = statYScratch[oIdx]! - py;
              if (ody < reqDist && ody > -reqDist) {
                const odx = (statXScratch[oIdx]! - prevPX) * inwardDir;
                if (odx > 1e-6) {
                  const reqDx = Math.sqrt(Math.max(0, reqDist * reqDist - ody * ody));
                  const room = odx - reqDx;
                  if (room < stepP) {
                    stepP = room > 0 ? room : 0;
                    if (stepP <= 1e-6) {
                      break;
                    }
                  }
                }
              }
            }
          }
          oIdx = statYBandNext[oIdx]!;
        }
      }
    }
    if (stepP > 1e-6) {
      const nextPX = clampMoverX(
        prevPX + inwardDir * stepP,
        pR,
        preXs[pinchIdx]!,
        roadLeft,
        roadRight,
      );
      if (Math.abs(nextPX - prevPX) > 1e-6) {
        statXScratch[pinchIdx] = nextPX;
        shiftedAny = true;
      }
    }
  }
  if (!shiftedAny) return;

  // Verify at least one spitter actually differs from kbRowXScratch before entering Phase 2.
  let anyStillShifted = false;
  for (let sIdx = 0; sIdx < sLen; sIdx += 1) {
    if (Math.abs(statXScratch[sIdx]! - kbRowXScratch[sIdx]!) > 1e-6) {
      anyStillShifted = true;
      break;
    }
  }
  if (!anyStillShifted) return;
  rollbackStationaryShiftsForEquatorMoversSoA(stationary, roadLeft, roadRight, maxStep);
}

// Strictly monotone rollback-only equator & shoulder-cascade guard in SoA
// (never pushes any spitter outside [min(preX, postX), max(preX, postX)]).
// Expects statXScratch/statYScratch/statRScratch, kbRowXScratch (baseline preX),
// and statYBandHead/movingYBandHead/movingBossIndicesScratch populated.
function rollbackStationaryShiftsForEquatorMoversSoA(
  stationary: readonly Asher[],
  roadLeft: number,
  roadRight: number,
  maxStep: number,
): void {
  const sLen = stationary.length;
  if (sLen === 0) return;
  const statMinY = statIndexMinY;
  const statMaxY = statIndexMaxY;
  const statMaxR = statIndexMaxR;

  // Phase 2: Strictly monotone rollback-only equator & shoulder-cascade guard
  // (never pushes any spitter outside [min(preX, postP1), max(preX, postP1)]).
  // Moving positions are immutable during Phase 2, so collect in-band non-boss movers ONCE.
  const maxNonBossBandY = 0.705 * (movingNonBossMaxR + statMaxR);
  const nbCount =
    movingNonBossCount > 0
      ? collectSortedYBands(
          movingYBandHead,
          movingYBandNext,
          yBandIdx(statMinY - maxNonBossBandY - 1e-9),
          yBandIdx(statMaxY + maxNonBossBandY + 1e-9),
          movingBandOuterScratch,
        )
      : 0;
  const maxPasses = Math.min(sLen + 1, 16);
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let rolledAny = false;
    statVisitedScratch.fill(0, 0, sLen);

    // 2a. Moving Bosses: direct safeR rollback + equator block bit
    for (let bi = 0; bi < movingBossCount; bi += 1) {
      const mIdx = movingBossIndicesScratch[bi]!;
      const ay = mYScratch[mIdx]!;
      const ar = mRScratch[mIdx]!;
      const bandY = 0.705 * (ar + statMaxR);
      if (ay + bandY < statMinY || ay - bandY > statMaxY) continue;
      const ax = mXScratch[mIdx]!;
      const bMin = yBandIdx(ay - bandY - 1e-9);
      const bMax = yBandIdx(ay + bandY + 1e-9);
      for (let b = bMin; b <= bMax; b += 1) {
        let sIdx = statYBandHead[b]!;
        while (sIdx !== -1) {
          const dy = ay - statYScratch[sIdx]!;
          const absDy = dy < 0 ? -dy : dy;
          const sumR = ar + statRScratch[sIdx]!;
          const safeR = 0.705 * sumR;
          if (absDy < safeR) {
            const preX = kbRowXScratch[sIdx]!;
            let ux = statXScratch[sIdx]!;
            const shift = ux - preX;
            let needDx = -1;
            if ((shift > 1e-6 || shift < -1e-6) && (ax - preX) * shift > 0) {
              const dx = ax - ux;
              const preDx = ax - preX;
              const curDistSq = dx * dx + dy * dy;
              const preDistSq = preDx * preDx + dy * dy;
              if (curDistSq < safeR * safeR && (curDistSq < preDistSq || preDx * dx <= 0)) {
                needDx = Math.sqrt(Math.max(0, safeR * safeR - dy * dy));
                const nextX =
                  shift > 0
                    ? Math.min(ux, Math.max(preX, ax - needDx))
                    : Math.max(ux, Math.min(preX, ax + needDx));
                if (Math.abs(nextX - ux) > 1e-6) {
                  ux = nextX;
                  statXScratch[sIdx] = nextX;
                  rolledAny = true;
                }
              }
            }
            const postDx = ax - ux;
            const absPostDx = postDx < 0 ? -postDx : postDx;
            if (absPostDx < safeR + maxStep) {
              if (needDx < 0) {
                needDx = Math.sqrt(Math.max(0, safeR * safeR - dy * dy));
              }
              if (absPostDx < needDx + maxStep) {
                if (postDx > 0) {
                  statVisitedScratch[sIdx] = statVisitedScratch[sIdx]! | 1;
                } else if (postDx < 0) {
                  statVisitedScratch[sIdx] = statVisitedScratch[sIdx]! | 2;
                }
              }
            }
          }
          sIdx = statYBandNext[sIdx]!;
        }
      }
    }

    // 2b. Non-boss movers in stationary Y-band: direct safeR rollback + bilateral/wall equator rollback & bits
    for (let mi = 0; mi < nbCount; mi += 1) {
      const mIdx = movingBandOuterScratch[mi]!;
      const ay = mYScratch[mIdx]!;
      const ar = mRScratch[mIdx]!;
      const bandY = 0.705 * (ar + statMaxR);
      if (ay + bandY < statMinY || ay - bandY > statMaxY) continue;
      const ax = mXScratch[mIdx]!;
      let eqL = -1;
      let eqR = -1;
      let eqLX = -Infinity;
      let eqRX = Infinity;
      const bMin = yBandIdx(ay - bandY - 1e-9);
      const bMax = yBandIdx(ay + bandY + 1e-9);
      for (let b = bMin; b <= bMax; b += 1) {
        let sIdx = statYBandHead[b]!;
        while (sIdx !== -1) {
          const dy = ay - statYScratch[sIdx]!;
          const absDy = dy < 0 ? -dy : dy;
          const sumR = ar + statRScratch[sIdx]!;
          const safeR = 0.705 * sumR;
          if (absDy < safeR) {
            const preX = kbRowXScratch[sIdx]!;
            let ux = statXScratch[sIdx]!;
            const shift = ux - preX;
            let needDx = -1;
            if ((shift > 1e-6 || shift < -1e-6) && (ax - preX) * shift > 0) {
              const dx = ax - ux;
              const preDx = ax - preX;
              const curDistSq = dx * dx + dy * dy;
              const preDistSq = preDx * preDx + dy * dy;
              if (curDistSq < safeR * safeR && (curDistSq < preDistSq || preDx * dx <= 0)) {
                needDx = Math.sqrt(Math.max(0, safeR * safeR - dy * dy));
                const nextX =
                  shift > 0
                    ? Math.min(ux, Math.max(preX, ax - needDx))
                    : Math.max(ux, Math.min(preX, ax + needDx));
                if (Math.abs(nextX - ux) > 1e-6) {
                  ux = nextX;
                  statXScratch[sIdx] = nextX;
                  rolledAny = true;
                }
              }
            }
            const postDx = ax - ux;
            const absPostDx = postDx < 0 ? -postDx : postDx;
            if (absPostDx < safeR + maxStep) {
              if (needDx < 0) {
                needDx = Math.sqrt(Math.max(0, safeR * safeR - dy * dy));
              }
              if (absPostDx < needDx + maxStep) {
                if (postDx > 0) {
                  statVisitedScratch[sIdx] = statVisitedScratch[sIdx]! | 1;
                } else if (postDx < 0) {
                  statVisitedScratch[sIdx] = statVisitedScratch[sIdx]! | 2;
                }
              }
            }
            if (absDy < 0.65 * sumR) {
              if (ux <= ax) {
                if (ux > eqLX || (ux === eqLX && sIdx < eqL)) {
                  eqLX = ux;
                  eqL = sIdx;
                }
              } else if (ux < eqRX || (ux === eqRX && sIdx < eqR)) {
                eqRX = ux;
                eqR = sIdx;
              }
            }
          }
          sIdx = statYBandNext[sIdx]!;
        }
      }
      if (eqL >= 0 && eqR >= 0) {
        let uLX = statXScratch[eqL]!;
        let uRX = statXScratch[eqR]!;
        const preL = kbRowXScratch[eqL]!;
        const preR = kbRowXScratch[eqR]!;
        const safeGap = 0.705 * (ar * 2 + statRScratch[eqL]! + statRScratch[eqR]!);
        const targetGap = Math.min(preR - preL, safeGap);
        const comp = targetGap - (uRX - uLX);
        if (comp > 1e-3) {
          const inL = Math.max(0, uLX - preL);
          const inR = Math.max(0, preR - uRX);
          const half = comp * 0.5;
          let rollL = Math.min(inL, half);
          const rollR = Math.min(inR, comp - rollL);
          if (rollL + rollR < comp) {
            rollL = Math.min(inL, comp - rollR);
          }
          if (rollL > 1e-6) {
            uLX = Math.max(preL, uLX - rollL);
            statXScratch[eqL] = uLX;
            rolledAny = true;
          }
          if (rollR > 1e-6) {
            uRX = Math.min(preR, uRX + rollR);
            statXScratch[eqR] = uRX;
            rolledAny = true;
          }
        }
        if (uRX - uLX < safeGap + maxStep) {
          statVisitedScratch[eqL] = statVisitedScratch[eqL]! | 1;
          statVisitedScratch[eqR] = statVisitedScratch[eqR]! | 2;
        }
      } else if (eqL < 0 && eqR >= 0) {
        let uRX = statXScratch[eqR]!;
        const preR = kbRowXScratch[eqR]!;
        const minX = roadLeft + ar;
        const safeGap = 0.725 * (ar + statRScratch[eqR]!);
        const targetGap = Math.min(preR - minX, safeGap);
        const comp = targetGap - (uRX - minX);
        if (comp > 1e-3) {
          const inR = Math.max(0, preR - uRX);
          const rollR = Math.min(inR, comp);
          if (rollR > 1e-6) {
            uRX = Math.min(preR, uRX + rollR);
            statXScratch[eqR] = uRX;
            rolledAny = true;
          }
        }
        if (uRX - minX < safeGap + maxStep) {
          statVisitedScratch[eqR] = statVisitedScratch[eqR]! | 2;
        }
      } else if (eqR < 0 && eqL >= 0) {
        let uLX = statXScratch[eqL]!;
        const preL = kbRowXScratch[eqL]!;
        const maxX = roadRight - ar;
        const safeGap = 0.725 * (ar + statRScratch[eqL]!);
        const targetGap = Math.min(maxX - preL, safeGap);
        const comp = targetGap - (maxX - uLX);
        if (comp > 1e-3) {
          const inL = Math.max(0, uLX - preL);
          const rollL = Math.min(inL, comp);
          if (rollL > 1e-6) {
            uLX = Math.max(preL, uLX - rollL);
            statXScratch[eqL] = uLX;
            rolledAny = true;
          }
        }
        if (maxX - uLX < safeGap + maxStep) {
          statVisitedScratch[eqL] = statVisitedScratch[eqL]! | 1;
        }
      }
    }

    // 2c. Propagate directional equator-block bits across touching/near-touching stationary chains (Y-band pruned).
    for (let propPass = 0; propPass < sLen; propPass += 1) {
      let propChanged = false;
      for (let vIdx = 0; vIdx < sLen; vIdx += 1) {
        const vMask = statVisitedScratch[vIdx]!;
        if (vMask === 0) continue;
        const vx = statXScratch[vIdx]!;
        const vy = statYScratch[vIdx]!;
        const vr = statRScratch[vIdx]!;
        const maxSpanR = vr + statMaxR;
        const bMin = yBandIdx(vy - maxSpanR - 1e-9);
        const bMax = yBandIdx(vy + maxSpanR + 1e-9);
        for (let b = bMin; b <= bMax; b += 1) {
          let wIdx = statYBandHead[b]!;
          while (wIdx !== -1) {
            if (wIdx !== vIdx) {
              const sumR = vr + statRScratch[wIdx]!;
              if (sumR > 0) {
                const dy = vy - statYScratch[wIdx]!;
                if (dy < sumR && dy > -sumR) {
                  const wMask = statVisitedScratch[wIdx]!;
                  const wx = statXScratch[wIdx]!;
                  const blockPlus = (vMask & 1) !== 0 && (wMask & 1) === 0 && wx < vx;
                  const blockMinus = (vMask & 2) !== 0 && (wMask & 2) === 0 && wx > vx;
                  if (blockPlus || blockMinus) {
                    const absDx = vx > wx ? vx - wx : wx - vx;
                    if (absDx < sumR + maxStep) {
                      const needDx = Math.sqrt(Math.max(0, sumR * sumR - dy * dy));
                      if (absDx < needDx + maxStep) {
                        statVisitedScratch[wIdx] =
                          wMask | (blockPlus ? 1 : 0) | (blockMinus ? 2 : 0);
                        propChanged = true;
                      }
                    }
                  }
                }
              }
            }
            wIdx = statYBandNext[wIdx]!;
          }
        }
      }
      if (!propChanged) break;
    }

    // 2d. Monotonically roll back any shifted spitter encroaching on a neighbor blocked in the resulting
    // post-shift separation direction (including crossover across v.x) so separateStationaryRangedAshers
    // cannot shove the blocked chain into an equator mover.
    let remainShifted = false;
    for (let uIdx = 0; uIdx < sLen; uIdx += 1) {
      let ux = statXScratch[uIdx]!;
      const preX = kbRowXScratch[uIdx]!;
      const shift = ux - preX;
      if (shift <= 1e-6 && shift >= -1e-6) continue;
      const uy = statYScratch[uIdx]!;
      const ur = statRScratch[uIdx]!;
      const maxSpanR = ur + statMaxR;
      const bMin = yBandIdx(uy - maxSpanR - 1e-9);
      const bMax = yBandIdx(uy + maxSpanR + 1e-9);
      let fullyReverted = false;
      for (let b = bMin; b <= bMax && !fullyReverted; b += 1) {
        let vIdx = statYBandHead[b]!;
        while (vIdx !== -1) {
          if (vIdx !== uIdx) {
            const vMask = statVisitedScratch[vIdx]!;
            if (vMask !== 0) {
              const vx = statXScratch[vIdx]!;
              const preDx = vx - preX;
              if (preDx * shift >= -1e-9) {
                const sumR = ur + statRScratch[vIdx]!;
                if (sumR > 0) {
                  const dy = uy - statYScratch[vIdx]!;
                  if (dy < sumR && dy > -sumR) {
                    const dx = vx - ux;
                    const pushVBit = dx > 1e-6 ? 1 : dx < -1e-6 ? 2 : 3;
                    if ((vMask & pushVBit) !== 0) {
                      const curDistSq = dx * dx + dy * dy;
                      const preDistSq = preDx * preDx + dy * dy;
                      if (
                        curDistSq < sumR * sumR - 1e-6 &&
                        (curDistSq < preDistSq || preDx * dx <= 0)
                      ) {
                        const needDx = Math.sqrt(Math.max(0, sumR * sumR - dy * dy));
                        const nextX =
                          shift > 0
                            ? Math.min(ux, Math.max(preX, vx - needDx))
                            : Math.max(ux, Math.min(preX, vx + needDx));
                        if (Math.abs(nextX - ux) > 1e-6) {
                          ux = nextX;
                          statXScratch[uIdx] = nextX;
                          rolledAny = true;
                          if (Math.abs(ux - preX) <= 1e-6) {
                            fullyReverted = true;
                            break;
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
          vIdx = statYBandNext[vIdx]!;
        }
      }
      if (!fullyReverted) {
        remainShifted = true;
      }
    }
    if (!rolledAny || !remainShifted) break;
  }

  // Write back modified stationary X coordinates once.
  for (let sIdx = 0; sIdx < sLen; sIdx += 1) {
    const nextX = statXScratch[sIdx]!;
    const u = stationary[sIdx]!;
    if (u.x !== nextX) {
      u.x = nextX;
    }
  }
}

function clampLateralStepAgainstMovers(
  selfIdx: number,
  dirX: number,
  movingLen: number,
): void {
  const ax = sepHelperF64Scratch[0]!;
  const ay = sepHelperF64Scratch[1]!;
  const ar = sepHelperF64Scratch[2]!;
  const pushX = sepHelperF64Scratch[3]!;
  const maxRadius = sepHelperF64Scratch[4]!;
  const targetRatio = sepHelperF64Scratch[5]!;
  if (movingLen < 2 || pushX <= 1e-6 || dirX === 0) {
    sepHelperF64Scratch[0] = pushX;
    return;
  }
  const searchMarginX = MAX_TICK_LATERAL_STEP + BOSS_PARTING_MAX_STEP_X + 6;
  const searchMarginY = 6;
  let clamped = pushX;
  const mX = mXScratch;
  const mY = mYScratch;
  const mR = mRScratch;
  const mId = mIdScratch;
  const appIntent = approachDirIntentScratch;
  const mBoss = mIsBossScratch;
  const selfId = mId[selfIdx]!;
  // Check moving Bosses directly in O(B) so the spatial grid scan uses tight movingNonBossMaxR
  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const j = movingBossIndicesScratch[bi]!;
    if (j === selfIdx) {
      continue;
    }
    const mSumR = ar + mR[j]!;
    const oy = mY[j]!;
    const effRatio = ay - oy >= mSumR * 0.35 ? (targetRatio < 0.68 ? targetRatio : 0.68) : targetRatio;
    const reqDist = mSumR * ASHER_SEPARATION_RATIO * effRatio;
    const mdy = oy - ay;
    if (mdy < reqDist && mdy > -reqDist) {
      const mdx = (mX[j]! - ax) * dirX;
      if (mdx > -1e-3) {
        const opposeTieBreak =
          mdx > 0 &&
          appIntent[j] === -dirX &&
          (mdy < -0.5 || (Math.abs(mdy) <= 0.5 && selfId < mId[j]!)) &&
          mdx * mdx + mdy * mdy >= (reqDist * 0.92) * (reqDist * 0.92);
        if (opposeTieBreak) {
          continue;
        }
        const delta = mdx - clamped;
        const reqSqMinusDySq = reqDist * reqDist - mdy * mdy;
        if (delta <= 0 || delta * delta <= reqSqMinusDySq + 1e-9) {
          const reqDx = Math.sqrt(reqSqMinusDySq > 0 ? reqSqMinusDySq : 0);
          const avail = mdx - reqDx;
          if (avail < clamped) {
            clamped = avail > 0 ? avail : 0;
            if (clamped <= 1e-6) {
              sepHelperF64Scratch[0] = 0;
              return;
            }
          }
        }
      }
    }
  }
  if (movingNonBossCount === 0) {
    sepHelperF64Scratch[0] = clamped;
    return;
  }
  const nbMaxR = movingNonBossMaxR < maxRadius ? movingNonBossMaxR : maxRadius;
  const searchDistX = (ar + nbMaxR) * ASHER_SEPARATION_RATIO + searchMarginX;
  const searchDistY = (ar + nbMaxR) * ASHER_SEPARATION_RATIO + searchMarginY;
  // Keep symmetric [ax - searchDistX, ax + searchDistX] so combined vacuum/gravity pre-sep pulls never miss cross-ax neighbors (P1-B3)
  const cMinX = gridCellX(ax - searchDistX);
  const cMaxX = gridCellX(ax + searchDistX);
  const cMinY = gridCellY(ay - searchDistY);
  const cMaxY = gridCellY(ay + searchDistY);
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let j = gridHead[rowOffset + cx]!;
      while (j !== -1) {
        if (j !== selfIdx && mBoss[j] === 0) {
          const mSumR = ar + mR[j]!;
          const oy = mY[j]!;
          // Trailing followers (>= 0.35 * sumR behind a) only enforce a 0.68 * minDist floor
          // so front leaders steering around spitters are never frozen by trailers behind them,
          // closing the dead-zone gap below openDoorwayBypass (0.45 * reqDist).
          const effRatio = ay - oy >= mSumR * 0.35 ? (targetRatio < 0.68 ? targetRatio : 0.68) : targetRatio;
          const reqDist = mSumR * ASHER_SEPARATION_RATIO * effRatio;
          const mdy = oy - ay;
          if (mdy < reqDist && mdy > -reqDist) {
            const mdx = (mX[j]! - ax) * dirX;
            if (mdx > -1e-3) {
              const opposeTieBreak =
                mdx > 0 &&
                appIntent[j] === -dirX &&
                (mdy < -0.5 || (Math.abs(mdy) <= 0.5 && selfId < mId[j]!)) &&
                mdx * mdx + mdy * mdy >= (reqDist * 0.92) * (reqDist * 0.92);
              if (opposeTieBreak) {
                j = gridNext[j]!;
                continue;
              }
              const delta = mdx - clamped;
              const reqSqMinusDySq = reqDist * reqDist - mdy * mdy;
              if (delta <= 0 || delta * delta <= reqSqMinusDySq + 1e-9) {
                const reqDx = Math.sqrt(reqSqMinusDySq > 0 ? reqSqMinusDySq : 0);
                const avail = mdx - reqDx;
                if (avail < clamped) {
                  clamped = avail > 0 ? avail : 0;
                  if (clamped <= 1e-6) {
                    sepHelperF64Scratch[0] = 0;
                    return;
                  }
                }
              }
            }
          }
        }
        j = gridNext[j]!;
      }
    }
  }
  sepHelperF64Scratch[0] = clamped;
}

function clampLateralStepAgainstStationary(
  dirX: number,
  stationaryLen: number,
  skipStatIdx = -1,
): void {
  const ax = sepHelperF64Scratch[0]!;
  const ay = sepHelperF64Scratch[1]!;
  const ar = sepHelperF64Scratch[2]!;
  const stepX = sepHelperF64Scratch[3]!;
  const targetRatio = sepHelperF64Scratch[4]!;
  if (stationaryLen === 0 || stepX <= 1e-6 || dirX === 0) {
    sepHelperF64Scratch[0] = stepX;
    return;
  }
  const maxReq = (ar + statIndexMaxR) * targetRatio;
  if (ay + maxReq <= statIndexMinY || ay - maxReq >= statIndexMaxY) {
    sepHelperF64Scratch[0] = stepX;
    return;
  }
  const sX = statSortedXScratch;
  const posDir = dirX > 0;
  const minX = posDir ? ax - 1e-3 : ax - stepX - maxReq - 1e-6;
  let maxX = posDir ? ax + stepX + maxReq + 1e-6 : ax + 1e-3;
  const b0 = minX > 0 ? (minX < 1016 ? (minX * 0.125) | 0 : 127) : 0;
  if (statUniformYR && skipStatIdx < 0) {
    const udy = statIndexMinY - ay;
    if (udy >= maxReq || udy <= -maxReq) {
      sepHelperF64Scratch[0] = stepX;
      return;
    }
    let k: number;
    if (posDir) {
      k = statXBucketStart[b0]!;
      while (k < stationaryLen) {
        const ux = sX[k]!;
        if (ux > maxX) {
          sepHelperF64Scratch[0] = stepX;
          return;
        }
        if (ux - ax > -1e-3) {
          break;
        }
        k += 1;
      }
      if (k >= stationaryLen) {
        sepHelperF64Scratch[0] = stepX;
        return;
      }
    } else {
      const b1 = maxX < 0 ? 1 : maxX < 1016 ? ((maxX * 0.125) | 0) + 1 : STAT_XBUCKET_COUNT;
      const kStart = statXBucketStart[b0]!;
      k = statXBucketStart[b1]! - 1;
      while (k >= kStart) {
        const ux = sX[k]!;
        if (ux <= maxX && ax - ux > -1e-3) {
          break;
        }
        k -= 1;
      }
      if (k < kStart) {
        sepHelperF64Scratch[0] = stepX;
        return;
      }
    }
    const ux = sX[k]!;
    const udx = posDir ? ux - ax : ax - ux;
    const delta = udx - stepX;
    const reqSqMinusDySq = maxReq * maxReq - udy * udy;
    if (delta <= 0 || delta * delta <= reqSqMinusDySq + 1e-9) {
      const reqDx = Math.sqrt(reqSqMinusDySq > 0 ? reqSqMinusDySq : 0);
      const avail = udx - reqDx;
      if (avail < stepX) {
        const nextClamped = avail > 0 ? avail : 0;
        sepHelperF64Scratch[0] = nextClamped <= 1e-6 ? 0 : nextClamped;
        return;
      }
    }
    sepHelperF64Scratch[0] = stepX;
    return;
  }
  const sY = statSortedYScratch;
  const sR = statSortedRScratch;
  let clamped = stepX;
  if (posDir) {
    for (let k = statXBucketStart[b0]!; k < stationaryLen; k += 1) {
      const ux = sX[k]!;
      if (ux > maxX) {
        break;
      }
      if (skipStatIdx >= 0 && statSortedByXScratch[k] === skipStatIdx) {
        continue;
      }
      const udx = ux - ax;
      if (udx <= -1e-3) {
        continue;
      }
      const udy = sY[k]! - ay;
      if (udy >= maxReq || udy <= -maxReq) {
        continue;
      }
      const reqDist = (ar + sR[k]!) * targetRatio;
      if (udy < reqDist && udy > -reqDist) {
        const delta = udx - clamped;
        const reqSqMinusDySq = reqDist * reqDist - udy * udy;
        if (delta <= 0 || delta * delta <= reqSqMinusDySq + 1e-9) {
          const reqDx = Math.sqrt(reqSqMinusDySq > 0 ? reqSqMinusDySq : 0);
          const avail = udx - reqDx;
          if (avail < clamped) {
            clamped = avail > 0 ? avail : 0;
            if (clamped <= 1e-6) {
              sepHelperF64Scratch[0] = 0;
              return;
            }
            maxX = ax + clamped + maxReq + 1e-6;
          }
        }
      }
    }
  } else {
    const b1 = maxX < 0 ? 1 : maxX < 1016 ? ((maxX * 0.125) | 0) + 1 : STAT_XBUCKET_COUNT;
    const kStart = statXBucketStart[b0]!;
    let dynMinX = minX;
    for (let k = statXBucketStart[b1]! - 1; k >= kStart; k -= 1) {
      const ux = sX[k]!;
      if (ux < dynMinX) {
        break;
      }
      if (ux > maxX) {
        continue;
      }
      if (skipStatIdx >= 0 && statSortedByXScratch[k] === skipStatIdx) {
        continue;
      }
      const udx = ax - ux;
      if (udx <= -1e-3) {
        continue;
      }
      const udy = sY[k]! - ay;
      if (udy >= maxReq || udy <= -maxReq) {
        continue;
      }
      const reqDist = (ar + sR[k]!) * targetRatio;
      if (udy < reqDist && udy > -reqDist) {
        const delta = udx - clamped;
        const reqSqMinusDySq = reqDist * reqDist - udy * udy;
        if (delta <= 0 || delta * delta <= reqSqMinusDySq + 1e-9) {
          const reqDx = Math.sqrt(reqSqMinusDySq > 0 ? reqSqMinusDySq : 0);
          const avail = udx - reqDx;
          if (avail < clamped) {
            clamped = avail > 0 ? avail : 0;
            if (clamped <= 1e-6) {
              sepHelperF64Scratch[0] = 0;
              return;
            }
            dynMinX = ax - clamped - maxReq - 1e-6;
          }
        }
      }
    }
  }
  sepHelperF64Scratch[0] = clamped;
}

function clampMoverStepAgainstStationary68(
  mIdx: number,
  dirX: number,
  stationaryLen: number,
): void {
  const ax = sepHelperF64Scratch[0]!;
  const ay = sepHelperF64Scratch[1]!;
  const ar = sepHelperF64Scratch[2]!;
  const stepX = sepHelperF64Scratch[3]!;
  if (stationaryLen === 0 || stepX <= 1e-6 || dirX === 0) {
    sepHelperF64Scratch[0] = stepX;
    return;
  }
  if (!statUniformYR) {
    sepHelperF64Scratch[4] = 0.68;
    clampLateralStepAgainstStationary(dirX, stationaryLen);
    return;
  }
  let reqSqMinusDySq = 0;
  let reqDx = 0;
  if (mStat68YScratch[mIdx] === ay) {
    reqDx = mStat68ReqDxScratch[mIdx]!;
    if (reqDx < 0) {
      sepHelperF64Scratch[0] = stepX;
      return;
    }
    reqSqMinusDySq = mStat68RSqScratch[mIdx]!;
  } else {
    const reqDist = (ar + statIndexMaxR) * 0.68;
    const udy = statIndexMinY - ay;
    mStat68YScratch[mIdx] = ay;
    if (udy >= reqDist || udy <= -reqDist) {
      mStat68ReqDxScratch[mIdx] = -1;
      sepHelperF64Scratch[0] = stepX;
      return;
    }
    reqSqMinusDySq = reqDist * reqDist - udy * udy;
    reqDx = Math.sqrt(reqSqMinusDySq > 0 ? reqSqMinusDySq : 0);
    mStat68RSqScratch[mIdx] = reqSqMinusDySq;
    mStat68ReqDxScratch[mIdx] = reqDx;
  }
  const sX = statSortedXScratch;
  const maxReq = (ar + statIndexMaxR) * 0.68;
  let udx = 0;
  if (dirX > 0) {
    const minX = ax - 1e-3;
    const maxX = ax + stepX + maxReq + 1e-6;
    const b0 = minX > 0 ? (minX < 1016 ? (minX * 0.125) | 0 : 127) : 0;
    let k = statXBucketStart[b0]!;
    while (k < stationaryLen) {
      const ux = sX[k]!;
      if (ux > maxX) {
        sepHelperF64Scratch[0] = stepX;
        return;
      }
      const d = ux - ax;
      if (d > -1e-3) {
        udx = d;
        break;
      }
      k += 1;
    }
    if (k >= stationaryLen) {
      sepHelperF64Scratch[0] = stepX;
      return;
    }
  } else {
    const minX = ax - stepX - maxReq - 1e-6;
    const maxX = ax + 1e-3;
    const b0 = minX > 0 ? (minX < 1016 ? (minX * 0.125) | 0 : 127) : 0;
    const b1 = maxX < 0 ? 1 : maxX < 1016 ? ((maxX * 0.125) | 0) + 1 : STAT_XBUCKET_COUNT;
    const kStart = statXBucketStart[b0]!;
    let k = statXBucketStart[b1]! - 1;
    while (k >= kStart) {
      const ux = sX[k]!;
      if (ux <= maxX) {
        const d = ax - ux;
        if (d > -1e-3) {
          udx = d;
          break;
        }
      }
      k -= 1;
    }
    if (k < kStart) {
      sepHelperF64Scratch[0] = stepX;
      return;
    }
  }
  const delta = udx - stepX;
  if (delta <= 0 || delta * delta <= reqSqMinusDySq + 1e-9) {
    const avail = udx - reqDx;
    if (avail < stepX) {
      const nextClamped = avail > 0 ? avail : 0;
      sepHelperF64Scratch[0] = nextClamped <= 1e-6 ? 0 : nextClamped;
      return;
    }
  }
  sepHelperF64Scratch[0] = stepX;
}

function selectBestClusterGapInto(
  aX: number,
  gapOffset: number,
  gapCount: number,
  out: { x: number; clearance: number },
): void {
  let bestGapX = clusterGapXScratch[gapOffset]!;
  let bestClearance = clusterGapClearanceScratch[gapOffset]!;
  let bestGapDist = Math.abs(bestGapX - aX);
  for (let g = 1; g < gapCount; g += 1) {
    const candX = clusterGapXScratch[gapOffset + g]!;
    const candClearance = clusterGapClearanceScratch[gapOffset + g]!;
    const candDist = Math.abs(candX - aX);
    const candPassable = candClearance >= -2;
    const bestPassable = bestClearance >= -2;
    if (!candPassable && bestPassable) {
      continue;
    }
    const similarClearance =
      !candPassable && !bestPassable && Math.abs(candClearance - bestClearance) <= 4;
    const prefer =
      (candPassable && !bestPassable) ||
      ((candPassable && bestPassable) || similarClearance
        ? candDist < bestGapDist - 1e-6 ||
          (Math.abs(candDist - bestGapDist) <= 1e-6 &&
            (candClearance > bestClearance + 1e-6 ||
              (Math.abs(candClearance - bestClearance) <= 1e-6 && candX < bestGapX)))
        : candClearance > bestClearance + 1e-6);
    if (prefer) {
      bestClearance = candClearance;
      bestGapX = candX;
      bestGapDist = candDist;
    }
  }
  out.x = bestGapX;
  out.clearance = bestClearance;
}

function precomputeStationaryClusters(
  movingLen: number,
  stationaryLen: number,
  roadLeft: number,
  roadRight: number,
  statMinY: number,
  statMaxY: number,
  statMaxR: number,
): void {
  let uniqueRadiiCount = 0;
  for (let i = 0; i < movingLen; i += 1) {
    const a = movingScratch[i]!;
    if (a.isBoss) {
      moverRadiusGroupScratch[i] = -1;
      continue;
    }
    const maxReach = (a.radius + statMaxR) * ASHER_SEPARATION_RATIO + 36;
    if (a.y + maxReach < statMinY || a.y - maxReach > statMaxY) {
      moverRadiusGroupScratch[i] = -1;
      continue;
    }
    const r = a.radius;
    let groupIdx = -1;
    for (let g = 0; g < uniqueRadiiCount; g += 1) {
      if (uniqueRadiiScratch[g] === r) {
        groupIdx = g;
        break;
      }
    }
    if (groupIdx < 0) {
      groupIdx = uniqueRadiiCount;
      uniqueRadiiCount += 1;
      ensureUniqueRadiiCapacity(uniqueRadiiCount);
      uniqueRadiiScratch[groupIdx] = r;
    }
    moverRadiusGroupScratch[i] = groupIdx;
  }

  if (uniqueRadiiCount === 0) {
    return;
  }

  // [R54-C4-2] statSortedByXScratch is already sorted by ascending (x, id) immediately before this call.
  let clusterCount = 0;
  let memberCursor = 0;
  let gapCursor = 0;

  for (let g = 0; g < uniqueRadiiCount; g += 1) {
    const r = uniqueRadiiScratch[g]!;
    const minRoadX = roadLeft + r;
    const maxRoadX = roadRight - r;
    groupClusterStartScratch[g] = clusterCount;

    for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
      statVisitedScratch[sIdx] = 0;
    }

    for (let orderIdx = 0; orderIdx < stationaryLen; orderIdx += 1) {
      const seedIdx = statSortedByXScratch[orderIdx]!;
      if (statVisitedScratch[seedIdx] !== 0) {
        continue;
      }
      const seed = stationaryScratch[seedIdx]!;
      if (r + seed.radius <= 0) {
        statVisitedScratch[seedIdx] = 1;
        continue;
      }

      statVisitedScratch[seedIdx] = 1;
      statClusterScratch[0] = seedIdx;
      let cLen = 1;
      let head = 0;
      let cMinY = seed.y;
      let cMaxY = seed.y;
      while (head < cLen) {
        const u = stationaryScratch[statClusterScratch[head]!]!;
        head += 1;
        const uMinDist = (r + u.radius) * ASHER_SEPARATION_RATIO;
        // [R54-C4-2] Query stationary Y-band index in strictly ascending vIdx order (100% bit-identical BFS).
        const maxCandidateDy = Math.max(
          0,
          Math.min(
            STATIONARY_CLUSTER_MAX_BAND_Y,
            Math.max(uMinDist, (r + statMaxR) * ASHER_SEPARATION_RATIO),
          ),
        );
        const candCount = collectSortedYBands(
          statYBandHead,
          statYBandNext,
          yBandIdx(u.y - maxCandidateDy - 1e-9),
          yBandIdx(u.y + maxCandidateDy + 1e-9),
          statBandScratch,
        );
        for (let ci = 0; ci < candCount; ci += 1) {
          const vIdx = statBandScratch[ci]!;
          if (statVisitedScratch[vIdx] !== 0) {
            continue;
          }
          const v = stationaryScratch[vIdx]!;
          const vSumR = r + v.radius;
          if (vSumR <= 0) {
            statVisitedScratch[vIdx] = 1;
            continue;
          }
          const vMinDist = vSumR * ASHER_SEPARATION_RATIO;
          const ldy = u.y - v.y;
          const maxPairDy = Math.min(STATIONARY_CLUSTER_MAX_BAND_Y, Math.max(uMinDist, vMinDist));
          if (Math.abs(ldy) > maxPairDy) {
            continue;
          }
          const nextMinY = v.y < cMinY ? v.y : cMinY;
          const nextMaxY = v.y > cMaxY ? v.y : cMaxY;
          if (nextMaxY - nextMinY > STATIONARY_CLUSTER_MAX_BAND_Y) {
            continue;
          }
          const linkDist = uMinDist + vMinDist + 0.5;
          const maxLinkDy = Math.min(uMinDist, vMinDist) + Math.min(u.radius, v.radius);
          const ldx = u.x - v.x;
          if (Math.abs(ldy) <= maxLinkDy && ldx * ldx + ldy * ldy < linkDist * linkDist) {
            statVisitedScratch[vIdx] = 1;
            statClusterScratch[cLen] = vIdx;
            cLen += 1;
            cMinY = nextMinY;
            cMaxY = nextMaxY;
          }
        }
      }

      // Sort cluster members once by ascending x (tie-break ascending id)
      for (let ci = 1; ci < cLen; ci += 1) {
        const keyIdx = statClusterScratch[ci]!;
        const keyU = stationaryScratch[keyIdx]!;
        let k = ci - 1;
        while (k >= 0) {
          const prevIdx = statClusterScratch[k]!;
          const prevU = stationaryScratch[prevIdx]!;
          if (prevU.x > keyU.x || (prevU.x === keyU.x && prevU.id > keyU.id)) {
            statClusterScratch[k + 1] = prevIdx;
            k -= 1;
          } else {
            break;
          }
        }
        statClusterScratch[k + 1] = keyIdx;
      }

      let clusterLeft = Number.POSITIVE_INFINITY;
      let clusterRight = Number.NEGATIVE_INFINITY;
      let clusterTopY = Number.POSITIVE_INFINITY;
      let clusterMaxY = Number.NEGATIVE_INFINITY;
      let minClusterId = 0x7fffffff;

      ensureClusterMembersCapacity(memberCursor + cLen);
      for (let ci = 0; ci < cLen; ci += 1) {
        const sIdx = statClusterScratch[ci]!;
        clusterMembersScratch[memberCursor + ci] = sIdx;
        const u = stationaryScratch[sIdx]!;
        clusterMemberXScratch[memberCursor + ci] = u.x;
        const uMinDist = (r + u.radius) * ASHER_SEPARATION_RATIO;
        const uLeft = u.x - uMinDist;
        const uRight = u.x + uMinDist;
        const uTop = u.y - uMinDist;
        if (uLeft < clusterLeft) clusterLeft = uLeft;
        if (uRight > clusterRight) clusterRight = uRight;
        if (uTop < clusterTopY) clusterTopY = uTop;
        if (u.y > clusterMaxY) clusterMaxY = u.y;
        if (u.id < minClusterId) minClusterId = u.id;
      }

      const canPassLeft = clusterLeft >= minRoadX - 1e-3;
      const canPassRight = clusterRight <= maxRoadX + 1e-3;

      ensureClusterCapacity(clusterCount + 1);
      clusterMemberOffsetScratch[clusterCount] = memberCursor;
      clusterMemberLenScratch[clusterCount] = cLen;
      clusterLeftScratch[clusterCount] = clusterLeft;
      clusterRightScratch[clusterCount] = clusterRight;
      clusterTopYScratch[clusterCount] = clusterTopY;
      clusterMaxYScratch[clusterCount] = clusterMaxY;
      clusterMinIdScratch[clusterCount] = minClusterId;
      clusterFlagsScratch[clusterCount] = (canPassLeft ? 1 : 0) | (canPassRight ? 2 : 0);

      if (cLen >= 2 && !canPassLeft && !canPassRight) {
        const gapCount = cLen + 1;
        ensureClusterGapsCapacity(gapCursor + gapCount);
        clusterGapOffsetScratch[clusterCount] = gapCursor;
        clusterGapCountScratch[clusterCount] = gapCount;

        const firstU = stationaryScratch[clusterMembersScratch[memberCursor]!]!;
        const firstMinDist = (r + firstU.radius) * ASHER_SEPARATION_RATIO;
        clusterGapXScratch[gapCursor] = minRoadX;
        clusterGapClearanceScratch[gapCursor] = firstU.x - firstMinDist - minRoadX;

        for (let ci = 0; ci < cLen - 1; ci += 1) {
          const leftU = stationaryScratch[clusterMembersScratch[memberCursor + ci]!]!;
          const rightU = stationaryScratch[clusterMembersScratch[memberCursor + ci + 1]!]!;
          const leftEdge = leftU.x + (r + leftU.radius) * ASHER_SEPARATION_RATIO;
          const rightEdge = rightU.x - (r + rightU.radius) * ASHER_SEPARATION_RATIO;
          const rawGapX = (leftEdge + rightEdge) * 0.5;
          clusterGapXScratch[gapCursor + 1 + ci] =
            rawGapX < minRoadX ? minRoadX : rawGapX > maxRoadX ? maxRoadX : rawGapX;
          clusterGapClearanceScratch[gapCursor + 1 + ci] = (rightEdge - leftEdge) * 0.5;
        }

        const lastU = stationaryScratch[clusterMembersScratch[memberCursor + cLen - 1]!]!;
        const lastMinDist = (r + lastU.radius) * ASHER_SEPARATION_RATIO;
        clusterGapXScratch[gapCursor + cLen] = maxRoadX;
        clusterGapClearanceScratch[gapCursor + cLen] = maxRoadX - (lastU.x + lastMinDist);

        gapCursor += gapCount;
      } else {
        clusterGapOffsetScratch[clusterCount] = 0;
        clusterGapCountScratch[clusterCount] = 0;
      }

      memberCursor += cLen;
      clusterCount += 1;
    }

    groupClusterEndScratch[g] = clusterCount;
  }
}

// 2D-aware equal-penetration-ratio lateral step cap against an opposing stationary cluster member.
// Reduces bit-identically to (absUDx - absPDx) * 0.5 when u and p share Y and radius, while preventing
// vertically staggered spitters from freezing an overlapping mover against a closer unit.
function computeOpposingMemberMidGap(): void {
  const absUDx = sepHelperF64Scratch[0]!;
  const udy = sepHelperF64Scratch[1]!;
  const uMinDist = sepHelperF64Scratch[2]!;
  const absPDx = sepHelperF64Scratch[3]!;
  const pDy = sepHelperF64Scratch[4]!;
  const pMinDist = sepHelperF64Scratch[5]!;
  const currentStep = sepHelperF64Scratch[6]!;
  if (Math.abs(uMinDist - pMinDist) < 1e-6 && Math.abs(Math.abs(udy) - Math.abs(pDy)) < 1e-6) {
    sepHelperF64Scratch[0] = Math.max(0, (absUDx - absPDx) * 0.5);
    return;
  }
  // When escaping a vertically staggered unit into an opposing member strictly below us
  // whose upper arc already clears >= 0.665 * uMinDist (>= 0.6517 sumR, synchronized with
  // sepPass === 0 / sepPass > 0 upper-arc guards), allow gliding over its upper arc cleanly.
  if (udy < 0 && -udy >= uMinDist * 0.665 && pDy > udy + 4) {
    sepHelperF64Scratch[0] = currentStep;
    return;
  }
  const uMinSq = uMinDist * uMinDist;
  const pMinSq = pMinDist * pMinDist;
  const uDistSq = absUDx * absUDx + udy * udy;
  const pDistSq = absPDx * absPDx + pDy * pDy;
  const cVal = pMinSq * uDistSq - uMinSq * pDistSq;
  if (cVal <= 0) {
    sepHelperF64Scratch[0] = 0;
    return;
  }
  const crossPDx = absPDx + absUDx;
  const atOtherVal = pMinSq * udy * udy - uMinSq * (crossPDx * crossPDx + pDy * pDy);
  if (atOtherVal >= 0) {
    sepHelperF64Scratch[0] = Math.abs(udy) < uMinDist * 0.665 ? absUDx : currentStep;
    return;
  }
  const aVal = pMinSq - uMinSq;
  const negB = 2 * (pMinSq * absUDx + uMinSq * absPDx);
  const disc = Math.max(0, negB * negB - 4 * aVal * cVal);
  const sEq = (2 * cVal) / (negB + Math.sqrt(disc));
  // Only when ALREADY geometrically trapped strictly below the 0.65 sumR floor (0.663*0.98 = 0.64974 < 0.65)
  // even at the exact equal-ratio saddle sEq (so a legal >= 0.65 mover can mathematically NEVER be pushed below 0.65),
  // allow gliding over a lower staggered unit's >= 0.62*uMinDist upper arc to escape the staggered pocket.
  if (udy < 0 && -udy >= uMinDist * 0.62 && pDy > udy + 4) {
    const saddlePDx = absPDx + sEq;
    if (saddlePDx * saddlePDx + pDy * pDy < pMinSq * (0.663 * 0.663)) {
      sepHelperF64Scratch[0] = currentStep;
      return;
    }
  }
  sepHelperF64Scratch[0] = sEq;
}

function runSepPassStationaryClusters(
  sepPass: number,
  movingLen: number,
  stationaryLen: number,
  roadLeft: number,
  roadRight: number,
  midX: number,
  statMaxR: number,
  statStepX: number,
  deepStatStepX: number,
  maxRadius: number,
  hasStunnedImmovStat: boolean,
): number {
  let hadDeepOverlap = false;
  let hadSevereCrush = false;
  const moverGridMarginX = (MAX_TICK_LATERAL_STEP + BOSS_PARTING_MAX_STEP_X) * 2 + 1;
  const moverGridMarginY = 6;

  if (sepPass === 0 && movingLen >= 2) {
    for (let i = 0; i < movingLen; i += 1) {
      approachDirIntentScratch[i] = 0;
      const gIdx = moverRadiusGroupScratch[i]!;
      if (gIdx < 0) continue;
      const ax0 = mXScratch[i]!;
      const ay0 = mYScratch[i]!;
      const ar0 = mRScratch[i]!;
      const aId0 = mIdScratch[i]!;
      const minRX = roadLeft + ar0;
      const maxRX = roadRight - ar0;
      for (
        let cIdx = groupClusterStartScratch[gIdx]!;
        cIdx < groupClusterEndScratch[gIdx]!;
        cIdx += 1
      ) {
        const flags = clusterFlagsScratch[cIdx]!;
        const canL = (flags & 1) !== 0;
        const canR = (flags & 2) !== 0;
        let intent = 0;
        if (clusterMemberLenScratch[cIdx] === 1) {
          const sIdx = clusterMembersScratch[clusterMemberOffsetScratch[cIdx]!]!;
          const sx = statXScratch[sIdx]!;
          const sy = statYScratch[sIdx]!;
          const sr = statRScratch[sIdx]!;
          const sR = ar0 + sr;
          const sMin = sR * ASHER_SEPARATION_RATIO;
          if (ay0 < sy - sMin - 24 || ay0 > sy + sMin) continue;
          const sDx = ax0 - sx;
          const sDy = ay0 - sy;
          const effL =
            canL ||
            (sDx < -1e-3 && (sDy > 0 || (sDy > -sMin * 0.65 && sx - minRX >= sR * 0.72)));
          const effR =
            canR ||
            (sDx > 1e-3 && (sDy > 0 || (sDy > -sMin * 0.65 && maxRX - sx >= sR * 0.72)));
          if (
            sDx * sDx + sDy * sDy < sMin * sMin ||
            (ay0 >= sy - sMin - 24 &&
              ay0 <= sy &&
              ((!effR && effL && ax0 > sx - sMin) || (!effL && effR && ax0 < sx + sMin)))
          ) {
            intent = resolveBypassDirX(aId0, sDx, sx, statIdScratch[sIdx]!, effL, effR, midX, 1e-3);
          }
        } else if (canL || canR) {
          if (ay0 < clusterTopYScratch[cIdx]! - 24 || ay0 > clusterMaxYScratch[cIdx]!) continue;
          const cL = clusterLeftScratch[cIdx]!;
          const cR = clusterRightScratch[cIdx]!;
          if (ax0 > cL && ax0 < cR) {
            const cMid = (cL + cR) * 0.5;
            intent = resolveBypassDirX(
              aId0,
              ax0 - cMid,
              cMid,
              clusterMinIdScratch[cIdx]!,
              canL,
              canR,
              midX,
              5e-4,
            );
          }
        }
        if (intent !== 0) {
          const prevIntent = approachDirIntentScratch[i]!;
          approachDirIntentScratch[i] = prevIntent === 0 || prevIntent === intent ? intent : 0;
        }
      }
    }
  }

  for (let oi = 0; oi < movingLen; oi += 1) {
    const i = movingOrderScratch[oi]!;
    const groupIdx = moverRadiusGroupScratch[i]!;
    if (groupIdx < 0) {
      continue;
    }
    let ax = mXScratch[i]!;
    let ay = mYScratch[i]!;
    const ar = mRScratch[i]!;
    const aId = mIdScratch[i]!;
    const aIsBoss = mIsBossScratch[i]! !== 0;
    const aFwdCapY = mFwdCapYScratch[i]!;
    const preXA = movingPreXScratch[i]!;
    const preYA = movingPreYScratch[i]!;
    const minXA = mClampMinXScratch[i]!;
    const maxXA = mClampMaxXScratch[i]!;
    const minRoadX = roadLeft + ar;
    const maxRoadX = roadRight - ar;
    const cStart = groupClusterStartScratch[groupIdx]!;
    const cEnd = groupClusterEndScratch[groupIdx]!;

    for (let cIdx = cStart; cIdx < cEnd; cIdx += 1) {
      const cOffset = clusterMemberOffsetScratch[cIdx]!;
      const cLen = clusterMemberLenScratch[cIdx]!;
      const clusterTopY = clusterTopYScratch[cIdx]!;
      const clusterMaxY = clusterMaxYScratch[cIdx]!;

      if (cLen === 1) {
        const sIdx = clusterMembersScratch[cOffset]!;
        const seedX = statXScratch[sIdx]!;
        const seedY = statYScratch[sIdx]!;
        const seedR = statRScratch[sIdx]!;
        const seedId = statIdScratch[sIdx]!;
        const seedSumR = ar + seedR;
        const seedMinDist = seedSumR * ASHER_SEPARATION_RATIO;
        if (ay < seedY - seedMinDist - 24 || ay > seedY + seedMinDist) {
          continue;
        }
        const seedDx = ax - seedX;
        const seedDy = ay - seedY;
        if (
          sepPass > 0 &&
          (seedDx >= seedMinDist || seedDx <= -seedMinDist || seedDy >= seedMinDist || seedDy <= -seedMinDist)
        ) {
          continue;
        }
        const seedDistSq = seedDx * seedDx + seedDy * seedDy;
        const seedDirectOverlap = seedDistSq < seedMinDist * seedMinDist;
        const seedMildPassSkip =
          sepPass > 0 && seedDistSq >= (seedMinDist * 0.72) * (seedMinDist * 0.72);
        if (seedMildPassSkip && !seedDirectOverlap) {
          continue;
        }

        const flags = clusterFlagsScratch[cIdx]!;
        const canPassLeft = (flags & 1) !== 0;
        const canPassRight = (flags & 2) !== 0;
        const leftWallGap = seedX - minRoadX;
        const rightWallGap = maxRoadX - seedX;
        const absSeedDy = Math.abs(seedDy);
        const squeezePassLeft =
          !canPassLeft &&
          seedDx < -1e-3 &&
          seedDy > -seedMinDist * 0.65 &&
          (leftWallGap >= seedSumR * 0.72 ||
            (leftWallGap >= seedSumR * 0.55 &&
              leftWallGap > absSeedDy + seedSumR * 0.02) ||
            (absSeedDy < seedSumR * 0.55 && leftWallGap > absSeedDy));
        const squeezePassRight =
          !canPassRight &&
          seedDx > 1e-3 &&
          seedDy > -seedMinDist * 0.65 &&
          (rightWallGap >= seedSumR * 0.72 ||
            (rightWallGap >= seedSumR * 0.55 &&
              rightWallGap > absSeedDy + seedSumR * 0.02) ||
            (absSeedDy < seedSumR * 0.55 && rightWallGap > absSeedDy));
        if (squeezePassLeft || squeezePassRight) {
          statBrakeExemptScratch[i] = 1;
        }
        const effectiveCanPassLeft = canPassLeft || squeezePassLeft;
        const effectiveCanPassRight = canPassRight || squeezePassRight;
        const wallBlockedApproach =
          sepPass === 0 &&
          ay >= seedY - seedMinDist - 24 &&
          ay <= seedY &&
          ((!effectiveCanPassRight && effectiveCanPassLeft && ax > seedX - seedMinDist) ||
            (!effectiveCanPassLeft && effectiveCanPassRight && ax < seedX + seedMinDist));
        if (!seedDirectOverlap && !wallBlockedApproach) {
          continue;
        }
        const targetAbsDx = seedDirectOverlap
          ? Math.sqrt(Math.max(0, seedMinDist * seedMinDist - seedDy * seedDy))
          : seedMinDist;
        let dirX: number;
        let neededDx: number;
        if (ay <= seedY && !effectiveCanPassLeft && effectiveCanPassRight) {
          dirX = 1;
          neededDx =
            hasStunnedImmovStat &&
            !aIsBoss &&
            seedDx < -1e-3 &&
            absSeedDy < seedSumR * 0.66 &&
            (stationaryScratch[sIdx]!.stunTicksLeft ?? 0) > 0
              ? 0
              : Math.max(0, seedMinDist - seedDx);
        } else if (ay <= seedY && effectiveCanPassLeft && !effectiveCanPassRight) {
          dirX = -1;
          neededDx =
            hasStunnedImmovStat &&
            !aIsBoss &&
            seedDx > 1e-3 &&
            absSeedDy < seedSumR * 0.66 &&
            (stationaryScratch[sIdx]!.stunTicksLeft ?? 0) > 0
              ? 0
              : Math.max(0, seedMinDist + seedDx);
        } else {
          dirX =
            Math.abs(seedDx) > 1e-3
              ? seedDx > 0
                ? 1
                : -1
              : seedX < midX - 1e-3
                ? 1
                : seedX > midX + 1e-3
                  ? -1
                  : (aId + seedId) % 2 === 0
                    ? 1
                    : -1;
          neededDx = Math.max(0, targetAbsDx - Math.abs(seedDx));
        }
        const seedCrossingTop =
          seedDy < 0 &&
          ((!effectiveCanPassLeft && effectiveCanPassRight && seedDx < seedMinDist * 0.5) ||
            (!effectiveCanPassRight && effectiveCanPassLeft && seedDx > -seedMinDist * 0.5));
        const seedFlankClear = !seedCrossingTop && Math.abs(seedDx) >= seedSumR * 0.66;
        if (sepPass === 0 && seedDirectOverlap && !seedFlankClear) {
          const prevDir = statPushDirScratch[i]!;
          statPushDirScratch[i] = prevDir === 0 || prevDir === dirX ? dirX : 2;
        }
        if (seedMildPassSkip) {
          continue;
        }
        const seedDeepOverlap =
          seedDirectOverlap &&
          seedDistSq < (seedMinDist * 0.72) * (seedMinDist * 0.72);
        const maxStep = seedDeepOverlap ? deepStatStepX : statStepX;
        const effectiveNeededDx =
          sepPass === 0
            ? neededDx
            : Math.min(
                Math.max(0, targetAbsDx - Math.abs(seedDx)),
                Math.max(0, seedMinDist * 0.75 - Math.sqrt(seedDistSq)),
              );
        sepHelperF64Scratch[0] = ax;
        sepHelperF64Scratch[1] = ay;
        sepHelperF64Scratch[2] = ar;
        sepHelperF64Scratch[3] = Math.min(maxStep, effectiveNeededDx);
        sepHelperF64Scratch[4] = maxRadius;
        sepHelperF64Scratch[5] = !seedDirectOverlap ? 0.80 : seedDeepOverlap ? 0.73 : 0.76;
        clampLateralStepAgainstMovers(i, dirX, movingLen);
        let pushX = sepHelperF64Scratch[0]!;
        // R169-1: Yield speculative wallBlockedApproach pre-push (!seedDirectOverlap) against
        // other stationary spitters so a lower wall-side spitter never shoves a mover into an
        // upper staggered spitter's flank and creates a 0-motion force-balance deadlock.
        if (!seedDirectOverlap && pushX > 1e-6 && stationaryLen >= 2) {
          sepHelperF64Scratch[0] = ax;
          sepHelperF64Scratch[1] = ay;
          sepHelperF64Scratch[2] = ar;
          sepHelperF64Scratch[3] = pushX;
          sepHelperF64Scratch[4] = ASHER_SEPARATION_RATIO;
          clampLateralStepAgainstStationary(dirX, stationaryLen, sIdx);
          pushX = sepHelperF64Scratch[0]!;
        }
        if (pushX > 0) {
          const candX = ax + dirX * pushX;
          ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
          mXScratch[i] = ax;
        }

        if (ay > 0) {
          const dxAfter = ax - seedX;
          const dyAfter = ay - seedY;
          const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
          if (distAfterSq < seedMinDist * seedMinDist) {
            const distAfter = Math.sqrt(distAfterSq);
            const overlapAfter = seedMinDist - distAfter;
            const dirY = dyAfter >= 0 ? 1 : -1;
            const crossingTopCap =
              dirY < 0 &&
              ((!effectiveCanPassLeft && effectiveCanPassRight && dxAfter < seedMinDist * 0.5) ||
                (!effectiveCanPassRight && effectiveCanPassLeft && dxAfter > -seedMinDist * 0.5));
            const squeezingSide = dirY < 0 && (squeezePassLeft || squeezePassRight);
            const flankCleared = !crossingTopCap && Math.abs(dxAfter) >= seedSumR * 0.66;
            const origAY = ay;
            const aWasEngageable = origAY + ar > TOP_ENGAGE_Y;
            const engageMinAY = aWasEngageable
              ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - ar + 0.5))
              : Math.min(origAY, 0.01);
            const minAY = Math.max(preYA, engageMinAY);
            const maxAY = aIsBoss ? origAY : origAY > aFwdCapY ? origAY : aFwdCapY;
            if (!squeezingSide && !flankCleared) {
              if (dirY < 0 && (crossingTopCap || distAfter < seedMinDist * 0.90)) {
                const brakeY = Math.min(
                  overlapAfter,
                  Math.max(MAX_SEPARATION_Y_STEP * 1.5, origAY - minAY),
                );
                const rawBrakeY = origAY - brakeY;
                ay = rawBrakeY < minAY ? minAY : rawBrakeY > maxAY ? maxAY : rawBrakeY;
                mYScratch[i] = ay;
              } else if (sepPass === 0) {
                const normalY = distAfter > 1e-6 ? Math.abs(dyAfter) / distAfter : 1;
                const pushY = Math.min(MAX_SEPARATION_Y_STEP, overlapAfter * 0.5 * normalY);
                const rawPushY = origAY + dirY * pushY;
                ay = rawPushY < minAY ? minAY : rawPushY > maxAY ? maxAY : rawPushY;
                mYScratch[i] = ay;
              }
            }
            if (!hadDeepOverlap && !squeezingSide) {
              const finalDx = ax - seedX;
              const finalDy = ay - seedY;
              if (
                finalDx * finalDx + finalDy * finalDy <
                (seedMinDist * 0.75) * (seedMinDist * 0.75)
              ) {
                hadDeepOverlap = true;
              }
            }
          }
        }
        continue;
      }

      // Multi-obstacle cluster (cLen >= 2): fast Y-band reject using precomputed envelope
      const clusterLeft = clusterLeftScratch[cIdx]!;
      const clusterRight = clusterRightScratch[cIdx]!;
      const maxClusterPad = (ar + statMaxR) * ASHER_SEPARATION_RATIO;
      const maxClusterPadEps = maxClusterPad + 1e-9;
      if (ay < clusterTopY - 24 || ay > clusterMaxY + maxClusterPadEps) {
        continue;
      }

      const flags = clusterFlagsScratch[cIdx]!;
      const canPassLeft = (flags & 1) !== 0;
      const canPassRight = (flags & 2) !== 0;
      const minClusterId = clusterMinIdScratch[cIdx]!;
      const cEndOffset = cOffset + cLen;

      let hasDirectOverlap = false;
      let hasDeepDirectOverlap = false;
      let hasPreStepUnflankedOverlap = false;
      const ovMaxX = ax + maxClusterPadEps;
      if (
        ovMaxX > clusterMemberXScratch[cOffset]! &&
        ax - maxClusterPadEps < clusterMemberXScratch[cEndOffset - 1]!
      ) {
      sepHelperF64Scratch[0] = ax - maxClusterPadEps;
      const ovStart = lowerBoundClusterX(cOffset, cEndOffset);
      for (let pos = ovStart; pos < cEndOffset; pos += 1) {
        const ux = clusterMemberXScratch[pos]!;
        if (ux >= ovMaxX) {
          break;
        }
        const uIdx = clusterMembersScratch[pos]!;
        const uSumR = ar + statRScratch[uIdx]!;
        const uMinDist = uSumR * ASHER_SEPARATION_RATIO;
        const udx = ax - ux;
        const udy = ay - statYScratch[uIdx]!;
        const udSq = udx * udx + udy * udy;
        if (udSq < uMinDist * uMinDist) {
          hasDirectOverlap = true;
          if (udy < 0) {
            const blockedRailSide =
              (!canPassLeft && canPassRight && udx < 0) ||
              (!canPassRight && canPassLeft && udx > 0);
            if (blockedRailSide || Math.abs(udx) < uSumR * 0.66) {
              hasPreStepUnflankedOverlap = true;
            }
          } else if (Math.abs(udx) < uSumR * 0.66) {
            hasPreStepUnflankedOverlap = true;
          }
          if (udSq < (uMinDist * 0.75) * (uMinDist * 0.75)) {
            hasDeepDirectOverlap = true;
          }
        }
      }
      }

      const inApproachEnvelope =
        sepPass === 0 &&
        ax > clusterLeft &&
        ax < clusterRight &&
        ay >= clusterTopY - 24 &&
        ay <= clusterMaxY;
      if (!hasDirectOverlap && !inApproachEnvelope) {
        continue;
      }

      if (ay > clusterMaxY) {
        let exitStart: number;
        let exitMaxX: number;
        if (
          !(
            minRoadX <= maxRoadX &&
            preXA - MAX_TICK_LATERAL_STEP <= maxRoadX &&
            preXA + MAX_TICK_LATERAL_STEP >= minRoadX
          )
        ) {
          exitStart = cOffset;
          exitMaxX = Number.POSITIVE_INFINITY;
        } else {
          const minPossibleAX = Math.min(ax, Math.max(minRoadX, preXA - MAX_TICK_LATERAL_STEP));
          const maxPossibleAX = Math.max(ax, Math.min(maxRoadX, preXA + MAX_TICK_LATERAL_STEP));
          sepHelperF64Scratch[0] = minPossibleAX - maxClusterPadEps;
          exitStart = lowerBoundClusterX(cOffset, cEndOffset);
          exitMaxX = maxPossibleAX + maxClusterPadEps;
        }
        for (let pos = exitStart; pos < cEndOffset; pos += 1) {
          const ux = clusterMemberXScratch[pos]!;
          if (ux >= exitMaxX) {
            break;
          }
          const uIdx = clusterMembersScratch[pos]!;
          const ur = statRScratch[uIdx]!;
          const uy = statYScratch[uIdx]!;
          const uMinDist = (ar + ur) * ASHER_SEPARATION_RATIO;
          const udx = ax - ux;
          const udy = ay - uy;
          const dSq = udx * udx + udy * udy;
          if (dSq < uMinDist * uMinDist) {
            const dist = Math.sqrt(dSq);
            const overlap = uMinDist - dist;
            const outDirX =
              Math.abs(udx) > 1e-3
                ? udx > 0
                  ? 1
                  : -1
                : (aId + statIdScratch[uIdx]!) % 2 === 0
                  ? 1
                  : -1;
            if (sepPass === 0) {
              const prevDir = statPushDirScratch[i]!;
              statPushDirScratch[i] =
                prevDir === 0 || prevDir === outDirX ? outDirX : 2;
            }
            const targetAbsDx = Math.sqrt(Math.max(0, uMinDist * uMinDist - udy * udy));
            const neededDx = Math.max(0, targetAbsDx - Math.abs(udx));
            const uDeep = dSq < (uMinDist * 0.75) * (uMinDist * 0.75);
            let pushX = Math.min(uDeep ? deepStatStepX : statStepX, neededDx);
            // Do not shove an exiting mover laterally into an opposite-side cluster member at a.y
            const uSumR = ar + ur;
            const ojSpan = pushX + maxClusterPad + 0.05;
            let ojStart: number;
            if (outDirX > 0) {
              sepHelperF64Scratch[0] = ax;
              ojStart = upperBoundClusterX(cOffset, cEndOffset);
            } else {
              sepHelperF64Scratch[0] = ax - ojSpan;
              ojStart = lowerBoundClusterX(cOffset, cEndOffset);
            }
            const ojMaxX = outDirX > 0 ? ax + ojSpan : ax;
            for (let ojPos = ojStart; ojPos < cEndOffset; ojPos += 1) {
              const otherUX = clusterMemberXScratch[ojPos]!;
              if (otherUX >= ojMaxX) {
                break;
              }
              if (ojPos === pos) {
                continue;
              }
              const oIdx = clusterMembersScratch[ojPos]!;
              const oSumR = ar + statRScratch[oIdx]!;
              const oMinDist = oSumR * ASHER_SEPARATION_RATIO;
              const ody = ay - statYScratch[oIdx]!;
              if (Math.abs(ody) < oMinDist && (otherUX - ax) * outDirX > 0) {
                const uEdge = ux + outDirX * targetAbsDx;
                const oClearDx = Math.sqrt(Math.max(0, oMinDist * oMinDist - ody * ody));
                const oEdge = otherUX - outDirX * oClearDx;
                const targetX =
                  (oEdge - uEdge) * outDirX >= 0
                    ? oEdge
                    : oEdge + ((uEdge - oEdge) * oSumR) / (uSumR + oSumR);
                const safePush = Math.max(0, (targetX - ax) * outDirX);
                if (safePush < pushX) {
                  pushX = safePush;
                }
              }
            }
            if (pushX > 0) {
              sepHelperF64Scratch[0] = ax;
              sepHelperF64Scratch[1] = ay;
              sepHelperF64Scratch[2] = ar;
              sepHelperF64Scratch[3] = pushX;
              sepHelperF64Scratch[4] = maxRadius;
              sepHelperF64Scratch[5] = uDeep ? 0.73 : 0.76;
              clampLateralStepAgainstMovers(i, outDirX, movingLen);
              pushX = sepHelperF64Scratch[0]!;
            }
            if (pushX > 0) {
              const candX = ax + outDirX * pushX;
              ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
              mXScratch[i] = ax;
            }
            const origAY = ay;
            const maxAY = aIsBoss ? origAY : origAY > aFwdCapY ? origAY : aFwdCapY;
            const pushY = Math.min(MAX_SEPARATION_Y_STEP, overlap * 0.5);
            ay = clamp(origAY + pushY, origAY, maxAY);
            mYScratch[i] = ay;
            if (!hadDeepOverlap) {
              const fdx = ax - ux;
              const fdy = ay - uy;
              if (fdx * fdx + fdy * fdy < (uMinDist * 0.75) * (uMinDist * 0.75)) {
                hadDeepOverlap = true;
              }
            }
          }
        }
      } else if (canPassLeft || canPassRight) {
        let dirX: number;
        if (!canPassLeft && canPassRight) {
          dirX = 1;
        } else if (canPassLeft && !canPassRight) {
          dirX = -1;
        } else {
          const distLeft = ax - clusterLeft;
          const distRight = clusterRight - ax;
          const clusterMidX = (clusterLeft + clusterRight) * 0.5;
          if (distRight < distLeft - 1e-3) {
            dirX = 1;
          } else if (distLeft < distRight - 1e-3) {
            dirX = -1;
          } else {
            dirX =
              clusterMidX < midX - 1e-3
                ? 1
                : clusterMidX > midX + 1e-3
                  ? -1
                  : (aId + minClusterId) % 2 === 0
                    ? 1
                    : -1;
          }
        }

        let tookLocalGap = false;
        let queuedAtLocalGap = false;
        if (ay > clusterTopY + 4 && (sepPass === 0 || statBrakeExemptScratch[i] === 0)) {
          sepHelperF64Scratch[0] = ax;
          const rightPos = upperBoundClusterX(cOffset, cEndOffset);
          const leftUIdx = rightPos > cOffset ? clusterMembersScratch[rightPos - 1]! : -1;
          const rightUIdx = rightPos < cEndOffset ? clusterMembersScratch[rightPos]! : -1;

          let localGapX = ax;
          let localMinRatio = 0;
          if (leftUIdx >= 0 && rightUIdx >= 0) {
            const leftUX = statXScratch[leftUIdx]!;
            const rightUX = statXScratch[rightUIdx]!;
            const sL = ar + statRScratch[leftUIdx]!;
            const sR = ar + statRScratch[rightUIdx]!;
            const span = rightUX - leftUX;
            localGapX = clamp(leftUX + (span * sL) / (sL + sR), minRoadX, maxRoadX);
            localMinRatio = Math.min(
              (localGapX - leftUX) / sL,
              (rightUX - localGapX) / sR,
            );
          } else if (leftUIdx >= 0 && !canPassRight) {
            localGapX = maxRoadX;
            localMinRatio = (maxRoadX - statXScratch[leftUIdx]!) / (ar + statRScratch[leftUIdx]!);
          } else if (rightUIdx >= 0 && !canPassLeft) {
            localGapX = minRoadX;
            localMinRatio = (statXScratch[rightUIdx]! - minRoadX) / (ar + statRScratch[rightUIdx]!);
          }

          const obstacleIdx = dirX < 0 ? leftUIdx : rightUIdx;
          const immovWallSqueeze =
            (leftUIdx >= 0 &&
              rightUIdx < 0 &&
              !canPassRight &&
              statCanSepScratch[leftUIdx] === 0 &&
              localMinRatio >= 0.655) ||
            (rightUIdx >= 0 &&
              leftUIdx < 0 &&
              !canPassLeft &&
              statCanSepScratch[rightUIdx] === 0 &&
              localMinRatio >= 0.655);
          const inCollapsingVise =
            sepPass === 0 &&
            leftUIdx >= 0 &&
            rightUIdx >= 0 &&
            localMinRatio < 0.65 &&
            Math.abs(ay - statYScratch[leftUIdx]!) < (ar + statRScratch[leftUIdx]!) * 0.25 &&
            Math.abs(ay - statYScratch[rightUIdx]!) < (ar + statRScratch[rightUIdx]!) * 0.25 &&
            statXScratch[rightUIdx]! - statXScratch[leftUIdx]! <
              (ar * 2 + statRScratch[leftUIdx]! + statRScratch[rightUIdx]!) * 0.96;
          if (
            sepPass === 0 &&
            obstacleIdx >= 0 &&
            (localMinRatio >= 0.70 || immovWallSqueeze || inCollapsingVise)
          ) {
            const crossRatio =
              Math.abs(ay - statYScratch[obstacleIdx]!) / (ar + statRScratch[obstacleIdx]!);
            if (
              inCollapsingVise ||
              localMinRatio > crossRatio + 0.02 ||
              (immovWallSqueeze && crossRatio < 0.665 * ASHER_SEPARATION_RATIO)
            ) {
              // R24-1: Do not yank a trailing mover into a local gap throat already occupied
              // by a leading mover (nor exempt it from Y-braking), preventing <0.55 sumR crushes.
              let gapOccupiedByLeader = false;
              if (movingLen >= 2) {
                const gapSearchX = (ar + maxRadius) * 0.85 + moverGridMarginX;
                const gapSearchY =
                  (ar + maxRadius) * ASHER_SEPARATION_RATIO + moverGridMarginY;
                const gCMinX = gridCellX(localGapX - gapSearchX);
                const gCMaxX = gridCellX(localGapX + gapSearchX);
                const gCMinY = gridCellY(ay - gapSearchY);
                const gCMaxY = gridCellY(ay + gapSearchY);
                for (let cy = gCMinY; cy <= gCMaxY && !gapOccupiedByLeader; cy += 1) {
                  const rowOffset = cy * GRID_COLS;
                  for (let cx = gCMinX; cx <= gCMaxX && !gapOccupiedByLeader; cx += 1) {
                    let mi = gridHead[rowOffset + cx]!;
                    while (mi !== -1) {
                      if (mi !== i) {
                        const mSumR = ar + mRScratch[mi]!;
                        const mSep = mSumR * ASHER_SEPARATION_RATIO;
                        const mDy = mYScratch[mi]! - ay;
                        if (Math.abs(mDy) < mSep && Math.abs(mXScratch[mi]! - localGapX) < mSumR * 0.85) {
                          const otherLeads =
                            mDy > 0.5 || (Math.abs(mDy) <= 0.5 && mIdScratch[mi]! < aId);
                          if (otherLeads) {
                            gapOccupiedByLeader = true;
                            break;
                          }
                        }
                      }
                      mi = gridNext[mi]!;
                    }
                  }
                }
              }
              if (!gapOccupiedByLeader) {
                const dxGap = localGapX - ax;
                const gapDir = dxGap > 0 ? 1 : dxGap < 0 ? -1 : 0;
                sepHelperF64Scratch[0] = ax;
                sepHelperF64Scratch[1] = ay;
                sepHelperF64Scratch[2] = ar;
                sepHelperF64Scratch[3] = Math.min(
                  hasDeepDirectOverlap ? deepStatStepX : statStepX,
                  Math.abs(dxGap),
                );
                sepHelperF64Scratch[4] = maxRadius;
                sepHelperF64Scratch[5] = 0.82;
                clampLateralStepAgainstMovers(i, gapDir, movingLen);
                const pushX = sepHelperF64Scratch[0]!;
                if (pushX > 1e-6) {
                  const candX = ax + gapDir * pushX;
                  ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
                  mXScratch[i] = ax;
                }
                if (inCollapsingVise) {
                  const origAY = ay;
                  const maxAY = aIsBoss ? origAY : origAY > aFwdCapY ? origAY : aFwdCapY;
                  ay = clamp(
                    origAY + Math.min(MAX_SEPARATION_Y_STEP * 0.5, maxAY - origAY),
                    origAY,
                    maxAY,
                  );
                  mYScratch[i] = ay;
                  tookLocalGap = true;
                  statBrakeExemptScratch[i] = 2;
                  statPushDirScratch[i] = 2;
                } else {
                  // Only exempt from Y-braking when horizontally clear of flanking spitters
                  // (or aligned in the throat); enforce 0.665 floor via statBrakeExempt=3 so off-center
                  // gap transit never penetrates < 0.65 sumR.
                  const clearOfLeftU =
                    leftUIdx < 0 || ax - statXScratch[leftUIdx]! >= (ar + statRScratch[leftUIdx]!) * 0.65;
                  const clearOfRightU =
                    rightUIdx < 0 || statXScratch[rightUIdx]! - ax >= (ar + statRScratch[rightUIdx]!) * 0.65;
                  const alignedInLocalGap =
                    Math.abs(ax - localGapX) <= 5 || (clearOfLeftU && clearOfRightU);
                  if (alignedInLocalGap) {
                    tookLocalGap = true;
                    statBrakeExemptScratch[i] = 3;
                  } else {
                    queuedAtLocalGap = true;
                  }
                  if (hasDirectOverlap && Math.abs(dxGap) > 1e-3) {
                    const gapDirX = dxGap > 0 ? 1 : -1;
                    const prevDir = statPushDirScratch[i]!;
                    statPushDirScratch[i] = prevDir === 0 || prevDir === gapDirX ? gapDirX : 2;
                  }
                }
              } else {
                // Only suppress cluster-bypass when already right at the occupied throat and
                // dirX would shove directly into the leader; if dirX routes AWAY from the
                // clogged gap (or a is still far from the throat), allow normal guarded bypass
                // so heavy/flanking units never freeze in circular waits behind occupied gaps.
                if ((localGapX - ax) * dirX > 0 && Math.abs(localGapX - ax) <= ar * 1.2) {
                  queuedAtLocalGap = true;
                }
              }
            }
          }
          const pocketL = leftUIdx >= 0 && ay < statYScratch[leftUIdx]! ? leftUIdx : -1;
          const pocketR = rightUIdx >= 0 && ay < statYScratch[rightUIdx]! ? rightUIdx : -1;
          if (
            !tookLocalGap &&
            localMinRatio < 0.70 &&
            ((pocketL >= 0 && pocketR >= 0) ||
              (leftUIdx < 0 && !canPassLeft && pocketR >= 0) ||
              (rightUIdx < 0 && !canPassRight && pocketL >= 0))
          ) {
            const pocketMinDist =
              Math.max(
                pocketL >= 0 ? ar + statRScratch[pocketL]! : 0,
                pocketR >= 0 ? ar + statRScratch[pocketR]! : 0,
              ) * ASHER_SEPARATION_RATIO;
            const pocketTopFloorY =
              (pocketL >= 0 && pocketR >= 0
                ? Math.min(statYScratch[pocketL]!, statYScratch[pocketR]!)
                : pocketL >= 0
                  ? statYScratch[pocketL]!
                  : statYScratch[pocketR]!) -
              0.666 * pocketMinDist;
            if (ay > pocketTopFloorY) {
              const engageMinAY =
                ay + ar > TOP_ENGAGE_Y
                  ? Math.min(ay, Math.max(0.01, TOP_ENGAGE_Y - ar + 0.5))
                  : Math.min(ay, 0.01);
              const minAY = Math.max(preYA, engageMinAY);
              if (minAY < ay) {
                ay = Math.max(minAY, pocketTopFloorY);
                mYScratch[i] = ay;
              }
            }
          }
        }

        if (!tookLocalGap) {
          let effectivePinDir = hasDirectOverlap && !queuedAtLocalGap ? dirX : 0;
          if (sepPass === 0 && !queuedAtLocalGap) {
            const neededDx =
              dirX > 0 ? Math.max(0, clusterRight - ax) : Math.max(0, ax - clusterLeft);
            const maxClusterStep = hasDeepDirectOverlap ? deepStatStepX : statStepX;
            let pushX = Math.min(maxClusterStep, neededDx);
            let blockedByMember = false;
            let deepestPenIdx = -1;
            let deepestPenDepth = 0;
            let deepestPenMinDist = 0;
            const scanSpan = maxClusterStep + maxClusterPadEps;
            sepHelperF64Scratch[0] = ax - scanSpan;
            const scanStart = lowerBoundClusterX(cOffset, cEndOffset);
            const scanMaxX = ax + scanSpan;
            for (let pos = scanStart; pos < cEndOffset; pos += 1) {
              const ux = clusterMemberXScratch[pos]!;
              if (ux >= scanMaxX) {
                break;
              }
              const uIdx = clusterMembersScratch[pos]!;
              const uMinDist = (ar + statRScratch[uIdx]!) * ASHER_SEPARATION_RATIO;
              const udy = ay - statYScratch[uIdx]!;
              if (Math.abs(udy) < uMinDist) {
                const udx = ax - ux;
                const udSq = udx * udx + udy * udy;
                if (udSq < uMinDist * uMinDist) {
                  const ud = Math.sqrt(udSq);
                  const depth = uMinDist - ud;
                  if (depth > deepestPenDepth) {
                    deepestPenDepth = depth;
                    deepestPenMinDist = uMinDist;
                    deepestPenIdx = uIdx;
                  }
                }
                // Synchronized 0.665 * uMinDist upper-arc threshold with sepPass > 0 penU guard:
                // eliminates the sepPass=0 vs sepPass=1 cancellation dead zone while
                // guaranteeing >= 0.6517 sumR (> 0.65) clearance even directly over a stationary member.
                // Only when ALREADY geometrically violating < 0.65 * uSumR on the blocked-wall side
                // of an immovable wall blocker (stunned spitter / stationary Boss) with a dead-end
                // wall gap (< 0.65 * uSumR) above its upper half (-udy >= 0.48 * uMinDist), permit
                // inward escape over its upper arc; legal (>= 0.65 * uSumR) movers are NEVER dragged
                // below 0.65 (and [0.655, 0.70) immovable wall gaps pass via immovWallSqueeze above).
                if (Math.abs(udy) < uMinDist * 0.665 && (ux - ax) * dirX > 0) {
                  const uSumR = ar + statRScratch[uIdx]!;
                  const trappedOnImmovWallSide =
                    statCanSepScratch[uIdx] === 0 &&
                    udy < 0 &&
                    -udy >= uMinDist * 0.48 &&
                    udSq < (uSumR * 0.65) * (uSumR * 0.65) &&
                    ((!canPassRight &&
                      canPassLeft &&
                      dirX < 0 &&
                      ax >= ux - 1e-3 &&
                      maxRoadX - ux < uSumR * 0.65) ||
                      (!canPassLeft &&
                        canPassRight &&
                        dirX > 0 &&
                        ax <= ux + 1e-3 &&
                        ux - minRoadX < uSumR * 0.65));
                  if (!trappedOnImmovWallSide) {
                    const clearDx = Math.sqrt(Math.max(0, uMinDist * uMinDist - udy * udy));
                    const safeGap = Math.abs(ux - ax) - clearDx;
                    if (safeGap < pushX) {
                      pushX = Math.max(0, safeGap);
                      blockedByMember = true;
                    }
                  }
                }
              }
            }
            if (pushX > 0) {
              sepHelperF64Scratch[0] = ax;
              sepHelperF64Scratch[1] = ay;
              sepHelperF64Scratch[2] = ar;
              sepHelperF64Scratch[3] = pushX;
              sepHelperF64Scratch[4] = maxRadius;
              sepHelperF64Scratch[5] = !hasDirectOverlap ? 0.80 : hasDeepDirectOverlap ? 0.73 : 0.76;
              clampLateralStepAgainstMovers(i, dirX, movingLen);
              pushX = sepHelperF64Scratch[0]!;
            }
            if (pushX > 0) {
              const candX = ax + dirX * pushX;
              ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
              mXScratch[i] = ax;
            } else if (blockedByMember && deepestPenIdx >= 0) {
              const pDx = ax - statXScratch[deepestPenIdx]!;
              const pDy = ay - statYScratch[deepestPenIdx]!;
              const escapeDirX = Math.abs(pDx) > 1e-3 ? (pDx > 0 ? 1 : -1) : -dirX;
              effectivePinDir = escapeDirX;
              const targetAbsDx = Math.sqrt(
                Math.max(0, deepestPenMinDist * deepestPenMinDist - pDy * pDy),
              );
              let escapeStep = Math.min(
                maxClusterStep,
                Math.max(0, targetAbsDx - Math.abs(pDx)),
              );
              // Keep escape away from road wall and any opposite-side cluster member at the same Y
              const wallGap =
                escapeDirX > 0 ? Math.max(0, maxRoadX - ax) : Math.max(0, ax - minRoadX);
              if (wallGap < escapeStep) {
                escapeStep = wallGap;
              }
              const absPDx = Math.abs(pDx);
              const escSpan = Math.max(absPDx + escapeStep * 2, maxClusterPad + escapeStep) + 0.05;
              let escStart: number;
              if (escapeDirX > 0) {
                sepHelperF64Scratch[0] = ax;
                escStart = upperBoundClusterX(cOffset, cEndOffset);
              } else {
                sepHelperF64Scratch[0] = ax - escSpan;
                escStart = lowerBoundClusterX(cOffset, cEndOffset);
              }
              const escMaxX = escapeDirX > 0 ? ax + escSpan : ax;
              for (let pos = escStart; pos < cEndOffset; pos += 1) {
                const ux = clusterMemberXScratch[pos]!;
                if (ux >= escMaxX) {
                  break;
                }
                const uIdx = clusterMembersScratch[pos]!;
                if (uIdx === deepestPenIdx) continue;
                const uMinDist = (ar + statRScratch[uIdx]!) * ASHER_SEPARATION_RATIO;
                const udy = ay - statYScratch[uIdx]!;
                if (Math.abs(udy) < uMinDist && (ux - ax) * escapeDirX > 0) {
                  sepHelperF64Scratch[0] = Math.abs(ux - ax);
                  sepHelperF64Scratch[1] = udy;
                  sepHelperF64Scratch[2] = uMinDist;
                  sepHelperF64Scratch[3] = absPDx;
                  sepHelperF64Scratch[4] = pDy;
                  sepHelperF64Scratch[5] = deepestPenMinDist;
                  sepHelperF64Scratch[6] = escapeStep;
                  computeOpposingMemberMidGap();
                  const midGap = sepHelperF64Scratch[0]!;
                  if (midGap < escapeStep) {
                    escapeStep = midGap;
                  }
                }
              }
              if (escapeStep > 0) {
                sepHelperF64Scratch[0] = ax;
                sepHelperF64Scratch[1] = ay;
                sepHelperF64Scratch[2] = ar;
                sepHelperF64Scratch[3] = escapeStep;
                sepHelperF64Scratch[4] = maxRadius;
                sepHelperF64Scratch[5] = 0.75;
                clampLateralStepAgainstMovers(i, escapeDirX, movingLen);
                escapeStep = sepHelperF64Scratch[0]!;
              }
              if (escapeStep > 0) {
                const candX = ax + escapeDirX * escapeStep;
                ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
                mXScratch[i] = ax;
              }
            }
          } else if (hasDirectOverlap) {
            // On corrective passes (sepPass > 0), only push out of deep penetration (< 0.72 * minDist)
            // so a barely-touching obstacle never overpowers symmetric mover-vs-mover separation.
            let penIdx = -1;
            let penMinDist = 0;
            let penDepth = 0;
            let penDist = 0;
            const penPad = maxClusterPad * 0.72 + 1e-9;
            sepHelperF64Scratch[0] = ax - penPad;
            const penStart = lowerBoundClusterX(cOffset, cEndOffset);
            const penMaxX = ax + penPad;
            for (let pos = penStart; pos < cEndOffset; pos += 1) {
              const ux = clusterMemberXScratch[pos]!;
              if (ux >= penMaxX) {
                break;
              }
              const uIdx = clusterMembersScratch[pos]!;
              const uMinDist = (ar + statRScratch[uIdx]!) * ASHER_SEPARATION_RATIO;
              const udx = ax - ux;
              const udy = ay - statYScratch[uIdx]!;
              const udSq = udx * udx + udy * udy;
              // Synchronized with sepPass === 0 (0.665 * uMinDist -> clearance >= 0.6517 sumR at dx=0),
              // eliminating sepPass=0 vs sepPass=1 oscillation deadlocks above halted spitters.
              const uSumR = ar + statRScratch[uIdx]!;
              const trappedOnImmovWallSide =
                statCanSepScratch[uIdx] === 0 &&
                udy < 0 &&
                -udy >= uMinDist * 0.48 &&
                udSq < (uSumR * 0.65) * (uSumR * 0.65) &&
                ((!canPassRight &&
                  canPassLeft &&
                  dirX < 0 &&
                  ax >= ux - 1e-3 &&
                  maxRoadX - ux < uSumR * 0.65) ||
                  (!canPassLeft &&
                    canPassRight &&
                    dirX > 0 &&
                    ax <= ux + 1e-3 &&
                    ux - minRoadX < uSumR * 0.65));
              if (
                udSq < (uMinDist * 0.72) * (uMinDist * 0.72) &&
                !(udy < 0 && -udy >= uMinDist * 0.665) &&
                !trappedOnImmovWallSide
              ) {
                const ud = Math.sqrt(udSq);
                const depth = uMinDist - ud;
                if (depth > penDepth) {
                  penDepth = depth;
                  penMinDist = uMinDist;
                  penDist = ud;
                  penIdx = uIdx;
                }
              }
            }
            if (penIdx >= 0) {
              const pDy = ay - statYScratch[penIdx]!;
              const targetAbsDx = Math.sqrt(Math.max(0, penMinDist * penMinDist - pDy * pDy));
              const pDx = ax - statXScratch[penIdx]!;
              const escapeDirX = Math.abs(pDx) > 1e-3 ? (pDx > 0 ? 1 : -1) : dirX;
              effectivePinDir = escapeDirX;
              const neededDx = Math.min(
                Math.max(0, targetAbsDx - Math.abs(pDx)),
                Math.max(0, penMinDist * 0.75 - penDist),
              );
              let pushX = Math.min(deepStatStepX, neededDx);
              // Do not overshoot escape into an opposite-side stationary cluster member
              const absPDx = Math.abs(pDx);
              const midSpan = Math.max(absPDx + pushX * 2, maxClusterPad + pushX) + 0.05;
              let midStart: number;
              if (escapeDirX > 0) {
                sepHelperF64Scratch[0] = ax;
                midStart = upperBoundClusterX(cOffset, cEndOffset);
              } else {
                sepHelperF64Scratch[0] = ax - midSpan;
                midStart = lowerBoundClusterX(cOffset, cEndOffset);
              }
              const midMaxX = escapeDirX > 0 ? ax + midSpan : ax;
              for (let pos = midStart; pos < cEndOffset; pos += 1) {
                const ux = clusterMemberXScratch[pos]!;
                if (ux >= midMaxX) {
                  break;
                }
                const uIdx = clusterMembersScratch[pos]!;
                if (uIdx === penIdx) continue;
                const uMinDist = (ar + statRScratch[uIdx]!) * ASHER_SEPARATION_RATIO;
                const udy = ay - statYScratch[uIdx]!;
                if (Math.abs(udy) < uMinDist && (ux - ax) * escapeDirX > 0) {
                  sepHelperF64Scratch[0] = Math.abs(ux - ax);
                  sepHelperF64Scratch[1] = udy;
                  sepHelperF64Scratch[2] = uMinDist;
                  sepHelperF64Scratch[3] = absPDx;
                  sepHelperF64Scratch[4] = pDy;
                  sepHelperF64Scratch[5] = penMinDist;
                  sepHelperF64Scratch[6] = pushX;
                  computeOpposingMemberMidGap();
                  const midGap = sepHelperF64Scratch[0]!;
                  if (midGap < pushX) {
                    pushX = midGap;
                  }
                }
              }
              if (pushX > 0) {
                const candX = ax + escapeDirX * pushX;
                ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
                mXScratch[i] = ax;
              }
            }
          }
          if (sepPass === 0) {
            if (statBrakeExemptScratch[i] === 2) {
              statPushDirScratch[i] = 2;
            } else if (effectivePinDir !== 0 && hasPreStepUnflankedOverlap) {
              const prevDir = statPushDirScratch[i]!;
              statPushDirScratch[i] =
                prevDir === 0 || prevDir === effectivePinDir ? effectivePinDir : 2;
            }
          }

          if (ay > 0) {
            let worstOverlap = 0;
            let worstMinDist = 0;
            let worstDirY = 0;
            let worstNormalY = 1;
            let allTopFlanksCleared = true;
            sepHelperF64Scratch[0] = ax - maxClusterPadEps;
            const yChkStart = lowerBoundClusterX(cOffset, cEndOffset);
            const yChkMaxX = ax + maxClusterPadEps;
            for (let pos = yChkStart; pos < cEndOffset; pos += 1) {
              const ux = clusterMemberXScratch[pos]!;
              if (ux >= yChkMaxX) {
                break;
              }
              const uIdx = clusterMembersScratch[pos]!;
              const uSumR = ar + statRScratch[uIdx]!;
              const uMinDist = uSumR * ASHER_SEPARATION_RATIO;
              const dxAfter = ax - ux;
              const dyAfter = ay - statYScratch[uIdx]!;
              const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
              if (distAfterSq < uMinDist * uMinDist) {
                const distAfter = Math.sqrt(distAfterSq);
                const overlapAfter = uMinDist - distAfter;
                if (dyAfter < 0) {
                  const blockedRailSide =
                    (!canPassLeft && canPassRight && dxAfter < 0) ||
                    (!canPassRight && canPassLeft && dxAfter > 0);
                  if (blockedRailSide || Math.abs(dxAfter) < uSumR * 0.66) {
                    allTopFlanksCleared = false;
                  }
                }
                if (overlapAfter > worstOverlap) {
                  worstOverlap = overlapAfter;
                  worstMinDist = uMinDist;
                  worstDirY = dyAfter >= 0 ? 1 : -1;
                  worstNormalY = distAfter > 1e-6 ? Math.abs(dyAfter) / distAfter : 1;
                }
              }
            }
            if (worstOverlap > 0) {
              const origAY = ay;
              const aWasEngageable = origAY + ar > TOP_ENGAGE_Y;
              const engageMinAY = aWasEngageable
                ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - ar + 0.5))
                : Math.min(origAY, 0.01);
              const minAY = Math.max(preYA, engageMinAY);
              const maxAY = aIsBoss ? origAY : origAY > aFwdCapY ? origAY : aFwdCapY;
              if (
                statBrakeExemptScratch[i] === 0 &&
                worstDirY < 0 &&
                !allTopFlanksCleared &&
                (sepPass === 0 || worstOverlap > worstMinDist * 0.10)
              ) {
                const headOnTop = worstNormalY > 0.65 || worstOverlap > worstMinDist * 0.12;
                const pushY = headOnTop
                  ? Math.min(worstOverlap, Math.max(MAX_SEPARATION_Y_STEP * 1.5, origAY - minAY))
                  : Math.min(MAX_SEPARATION_Y_STEP, worstOverlap * 0.5 * worstNormalY);
                ay = clamp(origAY - pushY, minAY, maxAY);
                mYScratch[i] = ay;
              } else if (worstDirY > 0 && sepPass === 0) {
                const pushY = Math.min(MAX_SEPARATION_Y_STEP, worstOverlap * 0.5 * worstNormalY);
                ay = clamp(origAY + pushY, minAY, maxAY);
                mYScratch[i] = ay;
              }
              if (!hadDeepOverlap) {
                const deepPad = maxClusterPad * 0.75 + 1e-9;
                sepHelperF64Scratch[0] = ax - deepPad;
                const dStart = lowerBoundClusterX(cOffset, cEndOffset);
                const dMaxX = ax + deepPad;
                for (let pos = dStart; pos < cEndOffset; pos += 1) {
                  const ux = clusterMemberXScratch[pos]!;
                  if (ux >= dMaxX) {
                    break;
                  }
                  const uIdx = clusterMembersScratch[pos]!;
                  const uMinDist = (ar + statRScratch[uIdx]!) * ASHER_SEPARATION_RATIO;
                  const fdx = ax - ux;
                  const fdy = ay - statYScratch[uIdx]!;
                  if (fdx * fdx + fdy * fdy < (uMinDist * 0.75) * (uMinDist * 0.75)) {
                    hadDeepOverlap = true;
                    break;
                  }
                }
              }
            }
          }
        }
      } else {
        // Road-spanning stationary blockade (!canPassLeft && !canPassRight):
        // select nearest passable precomputed gap (zero closures) AND brake/separate direct overlaps
        // so movers queue cleanly above spitters instead of walking straight through their centers.
        const gapOffset = clusterGapOffsetScratch[cIdx]!;
        const gapCount = clusterGapCountScratch[cIdx]!;
        selectBestClusterGapInto(ax, gapOffset, gapCount, bestGapScratch);
        const bestGapX = bestGapScratch.x;
        const bestClearance = bestGapScratch.clearance;

        if (sepPass === 0) {
          const dxGap = bestGapX - ax;
          const gapDir = dxGap > 0 ? 1 : dxGap < 0 ? -1 : 0;
          const baseStep = mBaseStepScratch[i]!;
          const softGapStep =
            movingLen >= 2 ? Math.min(statStepX, Math.max(0.9, baseStep * 1.6)) : statStepX;
          const gapStep = hasDeepDirectOverlap
            ? deepStatStepX
            : hasDirectOverlap
              ? statStepX
              : softGapStep;
          sepHelperF64Scratch[0] = ax;
          sepHelperF64Scratch[1] = ay;
          sepHelperF64Scratch[2] = ar;
          sepHelperF64Scratch[3] = Math.min(gapStep, Math.abs(dxGap));
          sepHelperF64Scratch[4] = maxRadius;
          sepHelperF64Scratch[5] = !hasDirectOverlap ? 0.80 : hasDeepDirectOverlap ? 0.73 : 0.76;
          clampLateralStepAgainstMovers(i, gapDir, movingLen);
          let pushX = sepHelperF64Scratch[0]!;
          if (pushX > 1e-6) {
            sepHelperF64Scratch[0] = ax;
            sepHelperF64Scratch[1] = ay;
            sepHelperF64Scratch[2] = ar;
            sepHelperF64Scratch[3] = pushX;
            sepHelperF64Scratch[4] = 0.78;
            clampLateralStepAgainstStationary(gapDir, stationaryLen);
            pushX = sepHelperF64Scratch[0]!;
          }
          if (pushX > 1e-6) {
            const candX = ax + gapDir * pushX;
            ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
            mXScratch[i] = ax;
          }
        }

        const alignedInGap = Math.abs(ax - bestGapX) <= 4;
        if (alignedInGap) {
          statBrakeExemptScratch[i] = 1;
        }

        if (hasDirectOverlap) {
          let worstUIdx = -1;
          let worstOverlap = 0;
          let worstMinDist = 0;
          sepHelperF64Scratch[0] = ax - maxClusterPadEps;
          const wStart = lowerBoundClusterX(cOffset, cEndOffset);
          const wMaxX = ax + maxClusterPadEps;
          for (let pos = wStart; pos < cEndOffset; pos += 1) {
            const ux = clusterMemberXScratch[pos]!;
            if (ux >= wMaxX) {
              break;
            }
            const uIdx = clusterMembersScratch[pos]!;
            const uMinDist = (ar + statRScratch[uIdx]!) * ASHER_SEPARATION_RATIO;
            const dxAfter = ax - ux;
            const dyAfter = ay - statYScratch[uIdx]!;
            const dSq = dxAfter * dxAfter + dyAfter * dyAfter;
            if (dSq < uMinDist * uMinDist) {
              const overlap = uMinDist - Math.sqrt(dSq);
              if (overlap > worstOverlap) {
                worstOverlap = overlap;
                worstMinDist = uMinDist;
                worstUIdx = uIdx;
              }
            }
          }

          if (worstUIdx >= 0) {
            const wux = statXScratch[worstUIdx]!;
            const wuy = statYScratch[worstUIdx]!;
            const toGap = bestGapX - wux;
            const outDirX =
              Math.abs(toGap) > 1e-3
                ? toGap > 0
                  ? 1
                  : -1
                : ax >= wux
                  ? 1
                  : -1;
            if (sepPass === 0) {
              const prevDir = statPushDirScratch[i]!;
              statPushDirScratch[i] =
                prevDir === 0 || prevDir === outDirX ? outDirX : 2;
            }

            const dxAfter = ax - wux;
            const dyAfter = ay - wuy;
            const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
            const distAfter = Math.sqrt(distAfterSq);
            if (ay > 0 && distAfterSq < worstMinDist * worstMinDist) {
              const origAY = ay;
              const aWasEngageable = origAY + ar > TOP_ENGAGE_Y;
              const engageMinAY = aWasEngageable
                ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - ar + 0.5))
                : Math.min(origAY, 0.01);
              const minAY = Math.max(preYA, engageMinAY);
              const maxAY = aIsBoss ? origAY : origAY > aFwdCapY ? origAY : aFwdCapY;
              const allowSqueeze = alignedInGap && bestClearance >= -worstMinDist * 0.35;
              if (dyAfter < 0 && !allowSqueeze && distAfter < worstMinDist * 0.90) {
                const brakeY = Math.min(
                  worstMinDist - distAfter,
                  Math.max(MAX_SEPARATION_Y_STEP * 1.5, origAY - minAY),
                );
                ay = clamp(origAY - brakeY, minAY, maxAY);
                mYScratch[i] = ay;
              } else if (dyAfter >= 0 && sepPass === 0) {
                const pushY = Math.min(MAX_SEPARATION_Y_STEP, (worstMinDist - distAfter) * 0.5);
                ay = clamp(origAY + pushY, origAY, maxAY);
                mYScratch[i] = ay;
              }
              if (!allowSqueeze) {
                const fdx = ax - wux;
                const fdy = ay - wuy;
                const fDistSq = fdx * fdx + fdy * fdy;
                if (fDistSq < (worstMinDist * 0.75) * (worstMinDist * 0.75)) {
                  hadDeepOverlap = true;
                }
                if (fDistSq < (worstMinDist * 0.64) * (worstMinDist * 0.64)) {
                  hadSevereCrush = true;
                }
              }
            }
          }
        }
      }
    }
  }

  return (hadDeepOverlap ? 1 : 0) | (hadSevereCrush ? 2 : 0);
}

function isWallMergeEscapeClear(
  selfIdxA: number,
  selfIdxB: number,
  escapeDir: number,
  stationaryLen: number,
): boolean {
  const ux = sepHelperF64Scratch[0]!;
  const uy = sepHelperF64Scratch[1]!;
  const ur = sepHelperF64Scratch[2]!;
  const maxRadius = sepHelperF64Scratch[3]!;
  if (stationaryLen > 0) {
    const maxStatU = (ur + statIndexMaxR) * ASHER_SEPARATION_RATIO;
    const sMaxDy = maxStatU * 0.67;
    if (uy + sMaxDy > statIndexMinY && uy - sMaxDy < statIndexMaxY) {
      const sMaxDx = maxStatU + 4;
      const minX = escapeDir > 0 ? ux - 2 : ux - sMaxDx;
      const maxX = escapeDir > 0 ? ux + sMaxDx : ux + 2;
      const b0 = minX > 0 ? (minX < 1016 ? (minX * 0.125) | 0 : 127) : 0;
      for (let k = statXBucketStart[b0]!; k < stationaryLen; k += 1) {
        const sx = statSortedXScratch[k]!;
        if (sx > maxX) {
          break;
        }
        const uMinDist = (ur + statSortedRScratch[k]!) * ASHER_SEPARATION_RATIO;
        if (
          Math.abs(uy - statSortedYScratch[k]!) < uMinDist * 0.67 &&
          (sx - ux) * escapeDir > -2 &&
          Math.abs(sx - ux) < uMinDist + 4
        ) {
          return false;
        }
      }
    }
  }
  const marginX = (MAX_TICK_LATERAL_STEP + BOSS_PARTING_MAX_STEP_X) * 2 + 1;
  const marginY = 6;
  const mSearchX = (ur + maxRadius) * ASHER_SEPARATION_RATIO + 4 + marginX;
  const mSearchY = (ur + maxRadius) * ASHER_SEPARATION_RATIO * 0.72 + marginY;
  const cMinX = gridCellX(ux - mSearchX);
  const cMaxX = gridCellX(ux + mSearchX);
  const cMinY = gridCellY(uy - mSearchY);
  const cMaxY = gridCellY(uy + mSearchY);
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOff = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let mi = gridHead[rowOff + cx]!;
      while (mi !== -1) {
        if (mi !== selfIdxA && mi !== selfIdxB) {
          const mMinDist = (ur + mRScratch[mi]!) * ASHER_SEPARATION_RATIO;
          const ox = mXScratch[mi]!;
          if (
            Math.abs(mYScratch[mi]! - uy) < mMinDist * 0.72 &&
            (ox - ux) * escapeDir > 0 &&
            Math.abs(ox - ux) < mMinDist + 4
          ) {
            return false;
          }
        }
        mi = gridNext[mi]!;
      }
    }
  }
  return true;
}

function runSepPassMovingPairs(
  sepPass: number,
  pairCount: number,
  stationaryLen: number,
  roadLeft: number,
  roadRight: number,
  midX: number,
  maxRadius: number,
  initFlags: number,
  enableOffscreenBrake: boolean,
): number {
  let hadDeepOverlap = (initFlags & 1) !== 0;
  let hadSevereCrush = (initFlags & 2) !== 0;
  let hadCriticalCrush = (initFlags & 8) !== 0;
  let anyMovingOverlap = false;
  let hadPolishMove = false;

  const reverseSweep = (stationaryLen > 0 || enableOffscreenBrake) && (sepPass & 1) === 1;
  // On late corrective passes (sepPass >= 3) near stationary obstacles,
  // restrict separation to compressed pairs (< 0.78 on pass 3, < 0.70 on passes 4-5,
  // < 0.72 on chain-propagation polish passes 6-9, < 0.61 on crush-isolation polish passes 10-12,
  // and < 0.575 on final severe-crush equalization passes 13-15) so shallow flanking neighbors
  // (0.62..0.70) or pinned larger outer pairs (0.578..0.598) cannot starve a squeezed smaller inner
  // pair below 0.55 sumR while sandwiched chains converge smoothly.
  const isDampedCrushPolish = sepPass >= 6;
  const lateActiveRatio =
    sepPass >= 13
      ? 0.575
      : sepPass >= 10
        ? 0.61
        : isDampedCrushPolish
          ? 0.72
          : sepPass >= 4
            ? 0.70
            : sepPass === 3
              ? 0.78
              : 1.0;
  const hasStat = stationaryLen > 0;
  const statYLow = statIndexMinY;
  const statYHigh = statIndexMaxY;
  const statMaxR = statIndexMaxR;
  const statXLow = hasStat ? statSortedXScratch[0]! : 0;
  const statXHigh = hasStat ? statSortedXScratch[stationaryLen - 1]! : 0;
  const pA = pairAScratch;
  const pB = pairBScratch;
  const pMinDist = pairMinDistScratch;
  const mX = mXScratch;
  const mY = mYScratch;
  const mR = mRScratch;
  const mClampMinX = mClampMinXScratch;
  const mClampMaxX = mClampMaxXScratch;
  const mPreY = movingPreYScratch;
  const mId = mIdScratch;
  const mBoss = mIsBossScratch;
  const mVy = mVyScratch;
  const mFwd = mFwdCapYScratch;
  const statPin = statPushDirScratch;
  const appIntent = approachDirIntentScratch;
  const mSpit = mIsSpitterScratch;
  for (let pStep = 0; pStep < pairCount; pStep += 1) {
    const p = reverseSweep ? pairCount - 1 - pStep : pStep;
    const i = pA[p]!;
    const j = pB[p]!;
    const minDist = pMinDist[p]!;
    let ax = mX[i]!;
    let bx = mX[j]!;
    const origAX = ax;
    const origBX = bx;
    const dx = ax - bx;
    if (dx >= minDist || dx <= -minDist) {
      continue;
    }
    let ay = mY[i]!;
    let by = mY[j]!;
    if (isDampedCrushPolish && (ay <= 0 || by <= 0)) {
      continue;
    }
    const dy = ay - by;
    if (dy >= minDist || dy <= -minDist) {
      continue;
    }
    const activeDist =
      isDampedCrushPolish || (lateActiveRatio < 1 && hasStat && ay > 20 && by > 20)
        ? minDist * lateActiveRatio
        : minDist;
    if (
      lateActiveRatio < 1 &&
      (dx >= activeDist || dx <= -activeDist || dy >= activeDist || dy <= -activeDist)
    ) {
      continue;
    }
    const distSq = dx * dx + dy * dy;
    if (distSq >= activeDist * activeDist) {
      continue;
    }
    anyMovingOverlap = true;
    const ar = mR[i]!;
    const br = mR[j]!;
    const sumR = ar + br;
    const preYA = mPreY[i]!;
    const aId = mId[i]!;
    const bId = mId[j]!;

    const aHeavy = mBoss[i]! !== 0;
    const bHeavy = mBoss[j]! !== 0;
    const weightA =
      aHeavy && !bHeavy ? 0 : bHeavy && !aHeavy ? 1 : br / sumR;
    const weightB =
      aHeavy && !bHeavy ? 1 : bHeavy && !aHeavy ? 0 : ar / sumR;

    const targetAbsDx = isDampedCrushPolish
      ? 0
      : Math.sqrt(Math.max(0, minDist * minDist - dy * dy));
    let dirX: number;
    let neededDx: number;
    if (weightA === 0 && weightB === 1) {
      const dxBA = -dx;
      const dyBA = -dy;
      const leftGap = ax - (roadLeft + br);
      const rightGap = roadRight - br - ax;
      const canPassLeft =
        leftGap >= minDist - 1e-3 ||
        (dxBA < -1e-3 && dyBA > -sumR * 0.56 && leftGap >= sumR * 0.56);
      const canPassRight =
        rightGap >= minDist - 1e-3 ||
        (dxBA > 1e-3 && dyBA > -sumR * 0.56 && rightGap >= sumR * 0.56);
      let bDirX: number;
      if (!canPassLeft && canPassRight) {
        bDirX = 1;
        neededDx = Math.max(0, targetAbsDx - dxBA);
      } else if (canPassLeft && !canPassRight) {
        bDirX = -1;
        neededDx = Math.max(0, targetAbsDx + dxBA);
      } else {
        bDirX =
          Math.abs(dxBA) > 1e-3
            ? dxBA > 0
              ? 1
              : -1
            : ax < midX - 1e-3
              ? 1
              : ax > midX + 1e-3
                ? -1
                : (aId + bId) % 2 === 0
                  ? 1
                  : -1;
        neededDx = Math.max(0, targetAbsDx - Math.abs(dxBA));
      }
      dirX = -bDirX;
    } else if (weightA === 1 && weightB === 0) {
      const leftGap = bx - (roadLeft + ar);
      const rightGap = roadRight - ar - bx;
      const canPassLeft =
        leftGap >= minDist - 1e-3 ||
        (dx < -1e-3 && dy > -sumR * 0.56 && leftGap >= sumR * 0.56);
      const canPassRight =
        rightGap >= minDist - 1e-3 ||
        (dx > 1e-3 && dy > -sumR * 0.56 && rightGap >= sumR * 0.56);
      if (!canPassLeft && canPassRight) {
        dirX = 1;
        neededDx = Math.max(0, targetAbsDx - dx);
      } else if (canPassLeft && !canPassRight) {
        dirX = -1;
        neededDx = Math.max(0, targetAbsDx + dx);
      } else {
        dirX =
          Math.abs(dx) > 1e-3
            ? dx > 0
              ? 1
              : -1
            : bx < midX - 1e-3
              ? 1
              : bx > midX + 1e-3
                ? -1
                : (aId + bId) % 2 === 0
                  ? 1
                  : -1;
        neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
      }
    } else {
      if (Math.abs(dx) > 1e-3) {
        dirX = dx > 0 ? 1 : -1;
      } else {
        const avgX = (ax + bx) * 0.5;
        const wideSideDir =
          avgX < midX - 1e-3
            ? 1
            : avgX > midX + 1e-3
              ? -1
              : (aId + bId) % 2 === 0
                ? 1
                : -1;
        const aVy = mVy[i]!;
        const bVy = mVy[j]!;
        const aIsLighterOrFaster =
          ar !== br
            ? ar < br
            : aVy !== bVy
              ? aVy > bVy
              : ay !== by
                ? ay < by
                : true;
        dirX = aIsLighterOrFaster ? wideSideDir : -wideSideDir;
      }
      neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
    }

    const pinA = statPin[i]!;
    const pinB = statPin[j]!;
    const aBlockedX = pinA === 2 || (pinA !== 0 && (dirX > 0 ? pinA < 0 : pinA > 0));
    const bBlockedX = pinB === 2 || (pinB !== 0 && (dirX > 0 ? pinB > 0 : pinB < 0));
    // R24-2: Recognize road guardrails as immovable lateral boundaries so a spitter-steered
    // mover never deadlocks against a wall-pinned mover that already has an open lane down the rail.
    const aWallBlocked =
      (dirX < 0 && ax <= roadLeft + ar + 0.5) ||
      (dirX > 0 && ax >= roadRight - ar - 0.5);
    const bWallBlocked =
      (dirX > 0 && bx <= roadLeft + br + 0.5) ||
      (dirX < 0 && bx >= roadRight - br - 0.5);
    const a2ndRow =
      hasStat &&
      bWallBlocked &&
      !aWallBlocked &&
      pinA === 0 &&
      appIntent[i] === dirX &&
      appIntent[j] === 0;
    const b2ndRow =
      hasStat &&
      aWallBlocked &&
      !bWallBlocked &&
      pinB === 0 &&
      appIntent[j] === -dirX &&
      appIntent[i] === 0;
    // Cover the full guardrail-corner dead zone (up to ~0.581 * minDist) where a wall-pinned
    // mover blocks a spitter-steered mover's 0.68-clamped lateral step from reaching 0.66 flank clear.
    const abreastForWallMerge = Math.abs(dy) <= minDist * 0.60;
    let aWallMergeRightOfWay =
      abreastForWallMerge &&
      aWallBlocked &&
      !bWallBlocked &&
      pinA === 0 &&
      (bBlockedX || b2ndRow) &&
      pinB !== 2;
    let bWallMergeRightOfWay =
      abreastForWallMerge &&
      bWallBlocked &&
      !aWallBlocked &&
      pinB === 0 &&
      (aBlockedX || a2ndRow) &&
      pinA !== 2;
    // Never shove a spitter-blocked neighbor sideways into a stationary spitter's mid-body
    // or into another mover occupying the escape side; wall-merge right-of-way only applies
    // when neck-and-neck and the escape side is clear.
    if (!isDampedCrushPolish && aWallMergeRightOfWay) {
      sepHelperF64Scratch[0] = bx;
      sepHelperF64Scratch[1] = by;
      sepHelperF64Scratch[2] = br;
      sepHelperF64Scratch[3] = maxRadius;
      aWallMergeRightOfWay = isWallMergeEscapeClear(i, j, -dirX, stationaryLen);
    }
    if (!isDampedCrushPolish && bWallMergeRightOfWay) {
      sepHelperF64Scratch[0] = ax;
      sepHelperF64Scratch[1] = ay;
      sepHelperF64Scratch[2] = ar;
      sepHelperF64Scratch[3] = maxRadius;
      bWallMergeRightOfWay = isWallMergeEscapeClear(i, j, dirX, stationaryLen);
    }
    const deepOverlap = distSq < (minDist * 0.75) * (minDist * 0.75);
    const dist = Math.sqrt(distSq);
    const distRatio = minDist > 1e-6 ? dist / minDist : 1;
    let weightAX = weightA;
    let weightBX = weightB;
    if (weightAX > 0 && weightBX > 0) {
      const aOffX = enableOffscreenBrake && (preYA <= 0 || ay <= 0);
      const bOffX = enableOffscreenBrake && (mPreY[j]! <= 0 || by <= 0);
      if (aOffX !== bOffX) {
        if (!aOffX) {
          weightAX = 0;
          weightBX = weightB * 0.5;
        } else {
          weightAX = weightA * 0.5;
          weightBX = 0;
        }
      } else if (isDampedCrushPolish) {
        // Keep strictly symmetric damped lateral weights during Step 4 polishPass.
      } else if (aWallMergeRightOfWay) {
        weightAX = 0;
        weightBX = 1;
      } else if (bWallMergeRightOfWay) {
        weightAX = 1;
        weightBX = 0;
      } else if (pinA === 2 && pinB === 2 && distRatio >= 0.68) {
        // Both movers are bilaterally flanked by opposing spitters; suppress sideways shove
        // only while well clear of 0.55 sumR and let vertical separation resolve ordering.
        weightAX = 0;
        weightBX = 0;
      } else if (
        hasStat &&
        distRatio >= 0.64 &&
        appIntent[i] === -dirX &&
        appIntent[j] === dirX
      ) {
        // Preserve Step 1 opposeTieBreak right-of-way so Step 2 never undoes front/lower-ID bypass progress.
        const aLeads = ay > by + 0.5 || (Math.abs(ay - by) <= 0.5 && aId < bId);
        if (aLeads) {
          weightAX = 0;
        } else {
          weightBX = 0;
        }
      } else if (aBlockedX || bBlockedX) {
        // R28-A1b: Replace discontinuous 0.55 * minDist & deepOverlap weight cliffs with smooth
        // continuous ramps over [0.62, 0.78] / [0.78, 0.90] so 2-tick limit cycles vanish and
        // full symmetric restoring force engages smoothly before any pair approaches 0.55 sumR.
        // When the pinned unit leads an unpinned trailing follower by >= 0.45 * sumR vertically
        // (matching clampLateralStepAgainstMovers's 0.68 follower floor), keep the leader
        // shielded down to 0.68 * minDist so trailers never shove front leaders back onto spitters.
        const aWins =
          aBlockedX !== bBlockedX
            ? aBlockedX
            : ay > by + 0.5 || (Math.abs(ay - by) <= 0.5 && aId < bId);
        const winnerLeadsUnpinnedTrailer =
          aBlockedX !== bBlockedX &&
          (aWins ? ay - by >= sumR * 0.35 : by - ay >= sumR * 0.35);
        const asymLow = winnerLeadsUnpinnedTrailer ? 0.58 : 0.62;
        const asymHigh = winnerLeadsUnpinnedTrailer ? 0.68 : 0.78;
        const rawAsym = (distRatio - asymLow) / (asymHigh - asymLow);
        const asymBlend = rawAsym < 0 ? 0 : rawAsym > 1 ? 1 : rawAsym;
        const rawBoost = (distRatio - asymHigh) / (0.90 - asymHigh);
        const boostBlend = rawBoost < 0 ? 0 : rawBoost > 1 ? 1 : rawBoost;
        if (aWins) {
          weightAX = weightA * (1 - asymBlend);
          weightBX = weightB + (Math.min(0.65, weightB * 1.3) - weightB) * boostBlend;
        } else {
          weightAX = weightA + (Math.min(0.65, weightA * 1.3) - weightA) * boostBlend;
          weightBX = weightB * (1 - asymBlend);
        }
      }
    }

    let pushX: number;
    if (isDampedCrushPolish) {
      const targetPolishDx = Math.sqrt(Math.max(0, activeDist * activeDist - dy * dy));
      const neededPolishDx = Math.max(0, targetPolishDx - Math.abs(dx));
      pushX = Math.min(MAX_SEPARATION_X_STEP * 0.85, neededPolishDx * 0.45);
    } else {
      const radialOverlap = minDist - dist;
      const penRatio = minDist > 1e-6 ? radialOverlap / minDist : 1;
      // Strictly monotonic Hertzian force ceiling: deeper overlaps (< 0.65) ALWAYS overpower
      // shallower adjacent overlaps (0.73..0.85), preventing multi-body compression collapses.
      const mildBase = !hasStat ? 0.58 : 0.44;
      const mildFloor = !hasStat ? 0.60 : 0.46;
      const rawMaxPushX = MAX_SEPARATION_X_STEP * (mildBase + penRatio * 2.05);
      const minMaxPushX = MAX_SEPARATION_X_STEP * mildFloor;
      const hiMaxPushX = MAX_SEPARATION_X_STEP * 1.55;
      const maxPushX =
        rawMaxPushX < minMaxPushX ? minMaxPushX : rawMaxPushX > hiMaxPushX ? hiMaxPushX : rawMaxPushX;
      const rawStiff = 0.28 + Math.max(0, penRatio - 0.12) * 2.5;
      const stiffness = rawStiff < 0.28 ? 0.28 : rawStiff > 0.95 ? 0.95 : rawStiff;
      const overlapScaledDx =
        deepOverlap || Math.abs(dy) <= Math.abs(dx) * 1.15
          ? Math.min(neededDx, radialOverlap * (1 + stiffness))
          : Math.min(neededDx, radialOverlap * stiffness * 2.0);
      pushX =
        aWallMergeRightOfWay || bWallMergeRightOfWay
          ? Math.min(MAX_SEPARATION_X_STEP * 1.35, neededDx)
          : Math.min(
              maxPushX,
              overlapScaledDx * stiffness + (deepOverlap ? radialOverlap * 0.35 : 0),
            );
    }

    if (pushX > 0) {
      const minXA = mClampMinX[i]!;
      const maxXA = mClampMaxX[i]!;
      const minXB = mClampMinX[j]!;
      const maxXB = mClampMaxX[j]!;
      const rawStepA = weightAX > 0 ? pushX * weightAX : 0;
      const rawStepB = weightBX > 0 ? pushX * weightBX : 0;
      const aStatSpan = (ar + statMaxR) * 0.68;
      const bStatSpan = (br + statMaxR) * 0.68;
      const aInStatY =
        hasStat &&
        weightAX > 0 &&
        ay + aStatSpan > statYLow &&
        ay - aStatSpan < statYHigh;
      const bInStatY =
        hasStat &&
        weightBX > 0 &&
        by + bStatSpan > statYLow &&
        by - bStatSpan < statYHigh;
      const aSatPrimary = dirX > 0 ? ax >= maxXA : ax <= minXA;
      const bSatPrimary = dirX > 0 ? bx <= minXB : bx >= maxXB;
      let safeStepA = rawStepA;
      if (
        aInStatY &&
        rawStepA > 0 &&
        !aSatPrimary &&
        (dirX > 0
          ? ax - 1e-3 <= statXHigh && ax + rawStepA + aStatSpan + 1e-6 >= statXLow
          : ax + 1e-3 >= statXLow && ax - rawStepA - aStatSpan - 1e-6 <= statXHigh)
      ) {
        sepHelperF64Scratch[0] = ax;
        sepHelperF64Scratch[1] = ay;
        sepHelperF64Scratch[2] = ar;
        sepHelperF64Scratch[3] = rawStepA;
        clampMoverStepAgainstStationary68(i, dirX, stationaryLen);
        safeStepA = sepHelperF64Scratch[0]!;
      }
      let safeStepB = rawStepB;
      if (
        bInStatY &&
        rawStepB > 0 &&
        !bSatPrimary &&
        (dirX > 0
          ? bx + 1e-3 >= statXLow && bx - rawStepB - bStatSpan - 1e-6 <= statXHigh
          : bx - 1e-3 <= statXHigh && bx + rawStepB + bStatSpan + 1e-6 >= statXLow)
      ) {
        sepHelperF64Scratch[0] = bx;
        sepHelperF64Scratch[1] = by;
        sepHelperF64Scratch[2] = br;
        sepHelperF64Scratch[3] = rawStepB;
        clampMoverStepAgainstStationary68(j, -dirX, stationaryLen);
        safeStepB = sepHelperF64Scratch[0]!;
      }
      const nextAX = ax + dirX * rawStepA;
      const nextBX = bx - dirX * rawStepB;
      let clampedAX = ax;
      if (weightAX > 0) {
        const candAX = ax + dirX * safeStepA;
        clampedAX = candAX < minXA ? minXA : candAX > maxXA ? maxXA : candAX;
      }
      let clampedBX = bx;
      if (weightBX > 0) {
        const candBX = bx - dirX * safeStepB;
        clampedBX = candBX < minXB ? minXB : candBX > maxXB ? maxXB : candBX;
      }
      const absDxPair = Math.abs(dx);
      const aBehindB = by - ay > 4 && by - ay > absDxPair * 0.5;
      const bBehindA = ay - by > 4 && ay - by > absDxPair * 0.5;
      const severeWallCrush = distSq < (minDist * 0.62) * (minDist * 0.62);
      const blockedA = weightAX > 0 && (!aBehindB || severeWallCrush) ? nextAX - clampedAX : 0;
      const blockedB = weightBX > 0 && (!bBehindA || severeWallCrush) ? nextBX - clampedBX : 0;
      const axBeforeMove = ax;
      const bxBeforeMove = bx;
      ax = clampedAX;
      bx = clampedBX;
      if (weightAX > 0 && Math.abs(blockedB) > 1e-6) {
        const reboundA = -blockedB;
        const rebDirA = reboundA > 0 ? 1 : -1;
        if (!(rebDirA > 0 ? ax >= maxXA : ax <= minXA)) {
          const rebAbsA = Math.abs(reboundA);
          let rebStepA = rebAbsA;
          if (
            aInStatY &&
            (rebDirA > 0
              ? ax - 1e-3 <= statXHigh && ax + rebAbsA + aStatSpan + 1e-6 >= statXLow
              : ax + 1e-3 >= statXLow && ax - rebAbsA - aStatSpan - 1e-6 <= statXHigh)
          ) {
            if (safeStepA === 0 && ax === axBeforeMove && rebDirA === dirX) {
              rebStepA = 0;
            } else {
              sepHelperF64Scratch[0] = ax;
              sepHelperF64Scratch[1] = ay;
              sepHelperF64Scratch[2] = ar;
              sepHelperF64Scratch[3] = rebAbsA;
              clampMoverStepAgainstStationary68(i, rebDirA, stationaryLen);
              rebStepA = sepHelperF64Scratch[0]!;
            }
          }
          if (rebStepA > 1e-6) {
            const candRebA = ax + rebDirA * rebStepA;
            ax = candRebA < minXA ? minXA : candRebA > maxXA ? maxXA : candRebA;
          }
        }
      }
      if (weightBX > 0 && Math.abs(blockedA) > 1e-6) {
        const reboundB = -blockedA;
        const rebDirB = reboundB > 0 ? 1 : -1;
        if (!(rebDirB > 0 ? bx >= maxXB : bx <= minXB)) {
          const rebAbsB = Math.abs(reboundB);
          let rebStepB = rebAbsB;
          if (
            bInStatY &&
            (rebDirB > 0
              ? bx - 1e-3 <= statXHigh && bx + rebAbsB + bStatSpan + 1e-6 >= statXLow
              : bx + 1e-3 >= statXLow && bx - rebAbsB - bStatSpan - 1e-6 <= statXHigh)
          ) {
            if (safeStepB === 0 && bx === bxBeforeMove && rebDirB === -dirX) {
              rebStepB = 0;
            } else {
              sepHelperF64Scratch[0] = bx;
              sepHelperF64Scratch[1] = by;
              sepHelperF64Scratch[2] = br;
              sepHelperF64Scratch[3] = rebAbsB;
              clampMoverStepAgainstStationary68(j, rebDirB, stationaryLen);
              rebStepB = sepHelperF64Scratch[0]!;
            }
          }
          if (rebStepB > 1e-6) {
            const candRebB = bx + rebDirB * rebStepB;
            bx = candRebB < minXB ? minXB : candRebB > maxXB ? maxXB : candRebB;
          }
        }
      }
      if (
        isDampedCrushPolish &&
        !hadPolishMove &&
        (Math.abs(ax - origAX) > 1e-6 || Math.abs(bx - origBX) > 1e-6)
      ) {
        hadPolishMove = true;
      }
      mX[i] = ax;
      mX[j] = bx;
    }

    // Apply Y separation & braking uniformly once both units reach y >= 0,
    // clamping newly-entering units (preY < 0 -> y >= 0) to minY = 0 and enforcing
    // strict FIFO (smaller id = front) in the entry staging band so waiting units at y === 0
    // are never skipped or leapfrogged by younger/faster newcomers.
    // During post-brake X-only damped crush polish (sepPass >= 6), skip Y separation completely
    // so polish operates strictly against final post-brake Y without creating phantom forward-Y.
    if (ay >= 0 && by >= 0 && !isDampedCrushPolish) {
      const preYB = mPreY[j]!;
      const dxAfter = ax - bx;
      const dyAfter = ay - by;
      const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
      if (distAfterSq < minDist * minDist) {
        const distAfter = Math.sqrt(distAfterSq);
        const overlapAfter = minDist - distAfter;
        const deepAfter = distAfterSq < (minDist * 0.78) * (minDist * 0.78);
        const pushY = Math.min(
          deepAfter ? MAX_SEPARATION_Y_STEP * 1.25 : MAX_SEPARATION_Y_STEP * 0.85,
          overlapAfter * (deepAfter ? 0.6 : 0.35),
        );
        const offscreenPair = enableOffscreenBrake && (preYA <= 0 || preYB <= 0);
        const bothAtEntry =
          !offscreenPair &&
          preYA <= 2 &&
          preYB <= 2 &&
          Math.abs(dyAfter) < 3.0 &&
          aId !== bId;
        const aVy = mVy[i]!;
        const bVy = mVy[j]!;
        let dirY: number;
        if (offscreenPair) {
          const aOff = preYA <= 0 || ay <= 0;
          const bOff = preYB <= 0 || by <= 0;
          const aPrecedesB =
            aOff !== bOff
              ? !aOff
              : preYA > preYB || (preYA === preYB && aId < bId);
          dirY = aPrecedesB ? 1 : -1;
        } else {
          dirY = bothAtEntry
            ? aId < bId
              ? 1
              : -1
            : Math.abs(dyAfter) > 1e-3
              ? dyAfter > 0
                ? 1
                : -1
              : aVy !== bVy
                ? aVy > bVy
                  ? 1
                  : -1
                : aId < bId
                  ? 1
                  : -1;
        }

        const origAY = ay;
        const origBY = by;
        const aWasEngageable = origAY + ar > TOP_ENGAGE_Y;
        const bWasEngageable = origBY + br > TOP_ENGAGE_Y;

        const baseMinAY = preYA < 0 ? 0 : preYA;
        const baseMinBY = preYB < 0 ? 0 : preYB;
        const engageMinAY = aWasEngageable
          ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - ar + 0.5))
          : Math.min(origAY, baseMinAY);
        const engageMinBY = bWasEngageable
          ? Math.min(origBY, Math.max(0.01, TOP_ENGAGE_Y - br + 0.5))
          : Math.min(origBY, baseMinBY);
        const minAY = aHeavy ? origAY : Math.max(baseMinAY, engageMinAY);
        const minBY = bHeavy ? origBY : Math.max(baseMinBY, engageMinBY);
        const aFwd = mFwd[i]!;
        const bFwd = mFwd[j]!;
        const maxAY = aHeavy ? origAY : origAY > aFwd ? origAY : aFwd;
        const maxBY = bHeavy ? origBY : origBY > bFwd ? origBY : bFwd;

        // Traffic-braking queue yield without forward blockedY catapult:
        // trailing unit brakes cleanly toward preY (0 backward movement) ONLY when closing on the front unit
        // (front displaced less than rear), deeply overlapping, or yielding FIFO at the entry line.
        const dispA = origAY - preYA;
        const dispB = origBY - preYB;
        const severeAfter = distAfterSq < (minDist * 0.72) * (minDist * 0.72);
        const aClosingOrSevere =
          dispA > dispB + 0.02 || severeAfter || (bothAtEntry && dirY < 0);
        const bClosingOrSevere =
          dispB > dispA + 0.02 || severeAfter || (bothAtEntry && dirY > 0);
        const shouldBrake =
          (distAfterSq < (minDist * 0.96) * (minDist * 0.96) &&
            (deepAfter || Math.abs(dyAfter) >= Math.abs(dxAfter) * 0.25)) ||
          bothAtEntry;
        const aOpenDoorwayRow =
          !severeAfter &&
          dirY < 0 &&
          pinA === 0 &&
          dispA > 0.05 &&
          dispB <= 0.05 &&
          Math.abs(dyAfter) <= minDist * 0.45 &&
          (pinB !== 0 || (aWallBlocked && !bWallBlocked));
        const bOpenDoorwayRow =
          !severeAfter &&
          dirY > 0 &&
          pinB === 0 &&
          dispB > 0.05 &&
          dispA <= 0.05 &&
          Math.abs(dyAfter) <= minDist * 0.45 &&
          (pinA !== 0 || (bWallBlocked && !aWallBlocked));
        const aBypassY =
          !severeAfter &&
          pinA === 0 &&
          (bBlockedX || b2ndRow) &&
          mSpit[j] === 0 &&
          dispB <= 0.05 &&
          Math.abs(dxAfter) >= sumR * 0.58;
        const bBypassY =
          !severeAfter &&
          pinB === 0 &&
          (aBlockedX || a2ndRow) &&
          mSpit[i] === 0 &&
          dispA <= 0.05 &&
          Math.abs(dxAfter) >= sumR * 0.58;
        const aRowExempt = (aWallMergeRightOfWay && !severeAfter) || aOpenDoorwayRow || aBypassY;
        const bRowExempt = (bWallMergeRightOfWay && !severeAfter) || bOpenDoorwayRow || bBypassY;
        const stepA =
          shouldBrake &&
          dirY < 0 &&
          !aHeavy &&
          aClosingOrSevere &&
          !aRowExempt
            ? Math.min(overlapAfter, Math.max(pushY * weightA, origAY - minAY))
            : dirY < 0 && (!aClosingOrSevere || aRowExempt)
              ? 0
              : pushY * weightA;
        const stepB =
          shouldBrake &&
          dirY > 0 &&
          !bHeavy &&
          bClosingOrSevere &&
          !bRowExempt
            ? Math.min(overlapAfter, Math.max(pushY * weightB, origBY - minBY))
            : dirY > 0 && (!bClosingOrSevere || bRowExempt)
              ? 0
              : pushY * weightB;

        const nextAY = origAY + (dirY < 0 ? -stepA : stepA);
        const nextBY = origBY + (dirY > 0 ? -stepB : stepB);
        let resolvedAY =
          weightA > 0 && !aHeavy
            ? nextAY < minAY
              ? minAY
              : nextAY > maxAY
                ? maxAY
                : nextAY
            : origAY;
        let resolvedBY =
          weightB > 0 && !bHeavy
            ? nextBY < minBY
              ? minBY
              : nextBY > maxBY
                ? maxBY
                : nextBY
            : origBY;
        if (stationaryLen > 0) {
          if (resolvedAY < origAY && origAY > statYLow && resolvedAY - (ar + statMaxR) * 0.651 <= statYHigh) {
            sepHelperF64Scratch[0] = ax;
            sepHelperF64Scratch[1] = origAY;
            sepHelperF64Scratch[2] = resolvedAY;
            sepHelperF64Scratch[3] = ar;
            clampBrakeMinYAgainstStationaryUnderside(stationaryLen);
            resolvedAY = sepHelperF64Scratch[0]!;
          }
          if (resolvedBY < origBY && origBY > statYLow && resolvedBY - (br + statMaxR) * 0.651 <= statYHigh) {
            sepHelperF64Scratch[0] = bx;
            sepHelperF64Scratch[1] = origBY;
            sepHelperF64Scratch[2] = resolvedBY;
            sepHelperF64Scratch[3] = br;
            clampBrakeMinYAgainstStationaryUnderside(stationaryLen);
            resolvedBY = sepHelperF64Scratch[0]!;
          }
        }
        ay = resolvedAY;
        by = resolvedBY;
        mY[i] = ay;
        mY[j] = by;
        if (!hadDeepOverlap || !hadSevereCrush || !hadCriticalCrush) {
          const finalDx = ax - bx;
          const finalDy = ay - by;
          const finalDistSq = finalDx * finalDx + finalDy * finalDy;
          if (finalDistSq < (minDist * 0.72) * (minDist * 0.72)) {
            hadDeepOverlap = true;
          }
          if (finalDistSq < (minDist * 0.64) * (minDist * 0.64)) {
            hadSevereCrush = true;
          }
          if (finalDistSq < (minDist * 0.585) * (minDist * 0.585)) {
            hadCriticalCrush = true;
          }
        }
      }
    }
  }
  // Post-pass verification over candidate pairs so mid-pass re-compression by later pairs
  // can never mask a severe (< 0.64 * minDist) or critical (< 0.585 * minDist, checked on polish passes)
  // crush and trigger premature early exit.
  if (isDampedCrushPolish) {
    if (hadPolishMove) {
      for (let p = 0; p < pairCount; p += 1) {
        const i = pA[p]!;
        const j = pB[p]!;
        const ayPost = mY[i]!;
        const byPost = mY[j]!;
        if (ayPost <= 0 || byPost <= 0) {
          continue;
        }
        const critDist = pMinDist[p]! * 0.585;
        const fdx = mX[i]! - mX[j]!;
        if (fdx >= critDist || fdx <= -critDist) {
          continue;
        }
        const fdy = ayPost - byPost;
        if (fdy >= critDist || fdy <= -critDist) {
          continue;
        }
        if (fdx * fdx + fdy * fdy < critDist * critDist) {
          hadCriticalCrush = true;
          break;
        }
      }
    }
  } else if (!hadDeepOverlap || !hadSevereCrush) {
    for (let p = 0; p < pairCount; p += 1) {
      const i = pA[p]!;
      const j = pB[p]!;
      const minDist = pMinDist[p]!;
      const deepDist = minDist * 0.72;
      const fdx = mX[i]! - mX[j]!;
      if (fdx >= deepDist || fdx <= -deepDist) {
        continue;
      }
      const fdy = mY[i]! - mY[j]!;
      if (fdy >= deepDist || fdy <= -deepDist) {
        continue;
      }
      const fDistSq = fdx * fdx + fdy * fdy;
      if (fDistSq < deepDist * deepDist) {
        hadDeepOverlap = true;
        if (fDistSq < (minDist * 0.64) * (minDist * 0.64)) {
          hadSevereCrush = true;
          break;
        }
      }
    }
  }

  return (
    (hadDeepOverlap ? 1 : 0) |
    (hadSevereCrush ? 2 : 0) |
    (anyMovingOverlap ? 4 : 0) |
    (hadCriticalCrush ? 8 : 0) |
    (hadPolishMove ? 16 : 0)
  );
}

function clampBrakeMinYAgainstStationaryUnderside(
  stationaryLen: number,
): void {
  const ax = sepHelperF64Scratch[0]!;
  const origAY = sepHelperF64Scratch[1]!;
  const candY = sepHelperF64Scratch[2]!;
  const ar = sepHelperF64Scratch[3]!;
  const minClearRatio = 0.651;
  if (stationaryLen <= 0 || candY >= origAY) {
    sepHelperF64Scratch[0] = candY;
    return;
  }
  const maxSpan = (ar + statIndexMaxR) * minClearRatio;
  if (candY - maxSpan > statIndexMaxY || origAY <= statIndexMinY) {
    sepHelperF64Scratch[0] = candY;
    return;
  }
  const minX = ax - maxSpan;
  const maxX = ax + maxSpan;
  const bIdx = minX > 0 ? (minX < 1016 ? (minX * 0.125) | 0 : 127) : 0;
  let floorY = candY;
  for (let k = statXBucketStart[bIdx]!; k < stationaryLen; k += 1) {
    const ux = statSortedXScratch[k]!;
    if (ux >= maxX) {
      break;
    }
    if (ux <= minX) {
      continue;
    }
    const uy = statSortedYScratch[k]!;
    if (uy >= origAY) {
      continue;
    }
    const sumR = ar + statSortedRScratch[k]!;
    const safeR = sumR * minClearRatio;
    const dx = ax - ux;
    if (dx >= safeR || dx <= -safeR) {
      continue;
    }
    const origDy = origAY - uy;
    const safeRSq = safeR * safeR;
    const origDistSq = dx * dx + origDy * origDy;
    if (origDistSq < safeRSq) {
      const minLegalR = sumR * 0.65;
      if (origDistSq >= minLegalR * minLegalR && origAY > floorY) {
        floorY = origAY;
      }
      continue;
    }
    const dy = floorY - uy;
    if (dy < safeR && dx * dx + dy * dy < safeRSq) {
      const safeY = Math.min(origAY, uy + Math.sqrt(Math.max(0, safeRSq - dx * dx)));
      if (safeY > floorY) {
        floorY = safeY;
      }
    }
  }
  sepHelperF64Scratch[0] = floorY;
}

const BRAKE_SWEEP_SHELL_GAPS = [132, 57, 23, 10, 4, 1] as const;

function runPostPassTrafficBrakeSweep(
  movingLen: number,
  stationaryLen: number,
  roadLeft: number,
  roadRight: number,
  maxRadius: number,
  statMaxR: number,
  enableOffscreenBrake: boolean,
): void {
  for (let i = 0; i < movingLen; i += 1) {
    movingOrderScratch[i] = i;
  }

  // [R47-C4-3] Zero-GC Ciura Shell sort for dense crowds (>32 movers), falling straight to gap=1
  // insertion sort for small crowds; preserves the exact strict total order (bit-identical permutation).
  const startGapIdx = movingLen <= 32 ? 5 : 0;
  for (let gi = startGapIdx; gi < BRAKE_SWEEP_SHELL_GAPS.length; gi += 1) {
    const gap = BRAKE_SWEEP_SHELL_GAPS[gi]!;
    if (gap >= movingLen) {
      continue;
    }
    for (let oi = gap; oi < movingLen; oi += 1) {
      const keyIdx = movingOrderScratch[oi]!;
      const keyY = mYScratch[keyIdx]!;
      const keyId = mIdScratch[keyIdx]!;
      const keyPreY = movingPreYScratch[keyIdx]!;
      const keyOffscreen = enableOffscreenBrake && (keyPreY <= 0 || keyY <= 0);
      const keyAtEntry = enableOffscreenBrake ? !keyOffscreen && keyY <= 3.0 : keyY <= 3.0;
      let k = oi - gap;
      while (k >= 0) {
        const prevIdx = movingOrderScratch[k]!;
        const prevY = mYScratch[prevIdx]!;
        const prevId = mIdScratch[prevIdx]!;
        const prevPreY = movingPreYScratch[prevIdx]!;
        const prevOffscreen = enableOffscreenBrake && (prevPreY <= 0 || prevY <= 0);
        const prevAtEntry = enableOffscreenBrake ? !prevOffscreen && prevY <= 3.0 : prevY <= 3.0;
        let keyBeforePrev: boolean;
        if (keyOffscreen || prevOffscreen) {
          keyBeforePrev =
            keyOffscreen !== prevOffscreen
              ? !keyOffscreen
              : prevPreY < keyPreY || (prevPreY === keyPreY && prevId > keyId);
        } else {
          keyBeforePrev =
            prevAtEntry && keyAtEntry
              ? keyId < prevId
              : prevY < keyY || (prevY === keyY && prevId > keyId);
        }
        if (keyBeforePrev) {
          movingOrderScratch[k + gap] = prevIdx;
          k -= gap;
        } else {
          break;
        }
      }
      movingOrderScratch[k + gap] = keyIdx;
    }
  }

  // Reuse gridHead/gridNext already built before sepPass (with +marginX/Y coverage) — zero extra grid rebuild!
  const brakeSearchMarginX = (MAX_TICK_LATERAL_STEP + BOSS_PARTING_MAX_STEP_X) * 2 + 1;
  const brakeSearchMarginY = 6;
  for (let oi = 0; oi < movingLen; oi += 1) {
    const i = movingOrderScratch[oi]!;
    let ay = mYScratch[i]!;
    const preYA = movingPreYScratch[i]!;
    if (mIsBossScratch[i]! !== 0 || (!enableOffscreenBrake && ay <= 0)) {
      continue;
    }
    const isOffscreen = enableOffscreenBrake && (preYA <= 0 || ay <= 0);
    const ax = mXScratch[i]!;
    const ar = mRScratch[i]!;
    const aId = mIdScratch[i]!;
    const origAY = ay;
    const baseMinAY = isOffscreen ? preYA : preYA < 0 ? 0 : preYA;
    const aWasEngageable = origAY + ar > TOP_ENGAGE_Y;
    const engageMinAY = aWasEngageable
      ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - ar + 0.5))
      : Math.min(origAY, baseMinAY);
    const minAY = Math.max(baseMinAY, engageMinAY);
    if (ay <= minAY + 1e-6) {
      continue;
    }

    const statExempt = statBrakeExemptScratch[i]!;
    if (!isOffscreen && stationaryLen > 0 && (statExempt === 0 || statExempt === 3)) {
      const statReqRatio = statExempt === 3 ? 0.665 : 0.90;
      const groupIdx = moverRadiusGroupScratch[i]!;
      if (groupIdx >= 0) {
        const cStart = groupClusterStartScratch[groupIdx]!;
        const cEnd = groupClusterEndScratch[groupIdx]!;
        const maxStatBrakeX = (ar + statMaxR) * ASHER_SEPARATION_RATIO * statReqRatio;
        for (let cIdx = cStart; cIdx < cEnd; cIdx += 1) {
          if (ay >= clusterMaxYScratch[cIdx]!) {
            continue;
          }
          const cOffset = clusterMemberOffsetScratch[cIdx]!;
          const cLen = clusterMemberLenScratch[cIdx]!;
          const cEndOffset = cOffset + cLen;
          sepHelperF64Scratch[0] = ax - maxStatBrakeX;
          const bStart = lowerBoundClusterX(cOffset, cEndOffset);
          const bMaxX = ax + maxStatBrakeX;
          for (let pos = bStart; pos < cEndOffset; pos += 1) {
            const ux = clusterMemberXScratch[pos]!;
            if (ux >= bMaxX) {
              break;
            }
            const uIdx = clusterMembersScratch[pos]!;
            const uy = statYScratch[uIdx]!;
            if (uy <= ay) {
              continue;
            }
            const uSumR = ar + statRScratch[uIdx]!;
            const reqDist = uSumR * ASHER_SEPARATION_RATIO * statReqRatio;
            const dx = ax - ux;
            if (dx >= reqDist || dx <= -reqDist) {
              continue;
            }
            // Flank already cleared (>= 0.66 sumR horizontal clearance): downward motion cannot reduce distance below 0.66 sumR
            if (Math.abs(dx) >= uSumR * 0.66) {
              continue;
            }
            const dy = ay - uy;
            if (dx * dx + dy * dy < reqDist * reqDist) {
              const safeY = uy - Math.sqrt(Math.max(0, reqDist * reqDist - dx * dx));
              if (safeY < ay) {
                let nextAY = Math.max(minAY, safeY);
                if (stationaryLen > 0 && nextAY < ay) {
                  sepHelperF64Scratch[0] = ax;
                  sepHelperF64Scratch[1] = origAY;
                  sepHelperF64Scratch[2] = nextAY;
                  sepHelperF64Scratch[3] = ar;
                  clampBrakeMinYAgainstStationaryUnderside(stationaryLen);
                  nextAY = sepHelperF64Scratch[0]!;
                }
                if (nextAY < ay) {
                  ay = nextAY;
                  if (ay <= minAY + 1e-6) {
                    break;
                  }
                }
              }
            }
          }
          if (ay <= minAY + 1e-6) {
            break;
          }
        }
        mYScratch[i] = ay;
      }
    }

    if (ay <= minAY + 1e-6) {
      continue;
    }

    const searchDistX = (ar + maxRadius) * ASHER_SEPARATION_RATIO + brakeSearchMarginX;
    const searchDistY = (ar + maxRadius) * ASHER_SEPARATION_RATIO + brakeSearchMarginY;
    const cMinX = gridCellX(ax - searchDistX);
    const cMaxX = gridCellX(ax + searchDistX);
    const cMinY = gridCellY(ay - brakeSearchMarginY);
    const cMaxY = gridCellY(ay + searchDistY);
    for (let cy = cMinY; cy <= cMaxY; cy += 1) {
      const rowOffset = cy * GRID_COLS;
      for (let cx = cMinX; cx <= cMaxX; cx += 1) {
        let j = gridHead[rowOffset + cx]!;
        while (j !== -1) {
          if (j !== i) {
            const by = mYScratch[j]!;
            const preYB = movingPreYScratch[j]!;
            const leadY = by - ay;
            const bId = mIdScratch[j]!;
            const bOffscreen = enableOffscreenBrake && (preYB <= 0 || by <= 0);
            const youngerMustYieldAtEntry =
              !isOffscreen &&
              (!enableOffscreenBrake || !bOffscreen) &&
              preYA <= 2 &&
              preYB <= 2 &&
              aId > bId &&
              leadY > -3.0;
            const offscreenBPrecedesA =
              isOffscreen && (!bOffscreen || preYB > preYA || (preYB === preYA && bId < aId));
            if (
              isOffscreen
                ? offscreenBPrecedesA
                : (!enableOffscreenBrake || !bOffscreen) && (leadY > 0.25 || youngerMustYieldAtEntry)
            ) {
              const br = mRScratch[j]!;
              const reqDist = (ar + br) * ASHER_SEPARATION_RATIO * 0.94;
              const bx = mXScratch[j]!;
              const dx = ax - bx;
              if (dx < reqDist && dx > -reqDist) {
                const absDx = dx < 0 ? -dx : dx;
                const distSq = dx * dx + leadY * leadY;
                if (youngerMustYieldAtEntry) {
                  if (distSq < reqDist * reqDist) {
                    ay = minAY;
                    break;
                  }
                } else {
                  const deepScale = isOffscreen ? 0.80 : 0.74;
                  const isDeeplyOverlapping =
                    distSq < reqDist * deepScale * (reqDist * deepScale);
                  const dispA = ay - preYA;
                  const dispB = by - preYB;
                  const isClosingOrDeep = dispA > dispB + 0.02 || isDeeplyOverlapping;
                  const isActuallyAhead = isOffscreen
                    ? leadY >= absDx * 0.12 || leadY <= 0 || isDeeplyOverlapping
                    : leadY >= absDx * 0.28 || isDeeplyOverlapping;
                  const newerLeapfrogAtEntry =
                    !isOffscreen &&
                    preYA <= 2 &&
                    preYB <= 2 &&
                    leadY < 3.0 &&
                    bId > aId;
                  const aWallPinLeft = ax <= roadLeft + ar + 0.5;
                  const aWallPinRight = ax >= roadRight - ar - 0.5;
                  const bPin = statPushDirScratch[j]!;
                  const bAway = aWallPinLeft ? 1 : -1;
                  const b2ndRow =
                    stationaryLen > 0 &&
                    (aWallPinLeft || aWallPinRight) &&
                    dx * bAway < 0 &&
                    bPin === 0 &&
                    approachDirIntentScratch[j] === bAway &&
                    approachDirIntentScratch[i] === 0;
                  let wallMergeBypass =
                    !isOffscreen &&
                    !isDeeplyOverlapping &&
                    statPushDirScratch[i] === 0 &&
                    ((leadY <= reqDist * 0.45 &&
                      ((aWallPinLeft && (bPin === -1 || b2ndRow)) ||
                        (aWallPinRight && (bPin === 1 || b2ndRow)))) ||
                      (mIsSpitterScratch[j] === 0 &&
                        dispB <= 0.05 &&
                        ((bPin !== 0 && dx * bPin > 0) || b2ndRow) &&
                        absDx >= (ar + br) * 0.58));
                  if (wallMergeBypass && stationaryLen > 0) {
                    const bEscapeDir = bPin !== 0 ? -bPin : bAway;
                    const maxStatU = (br + statIndexMaxR) * ASHER_SEPARATION_RATIO;
                    const sMaxDy = maxStatU * 0.67;
                    if (by + sMaxDy > statIndexMinY && by - sMaxDy < statIndexMaxY) {
                      const sMaxDx = maxStatU + 4;
                      const minX = bEscapeDir > 0 ? bx - 2 : bx - sMaxDx;
                      const maxX = bEscapeDir > 0 ? bx + sMaxDx : bx + 2;
                      const b0 = minX > 0 ? (minX < 1016 ? (minX * 0.125) | 0 : 127) : 0;
                      for (let k = statXBucketStart[b0]!; k < stationaryLen; k += 1) {
                        const sx = statSortedXScratch[k]!;
                        if (sx > maxX) {
                          break;
                        }
                        const uMinDist = (br + statSortedRScratch[k]!) * ASHER_SEPARATION_RATIO;
                        if (
                          Math.abs(by - statSortedYScratch[k]!) < uMinDist * 0.67 &&
                          (sx - bx) * bEscapeDir > -2 &&
                          Math.abs(sx - bx) < uMinDist + 4
                        ) {
                          wallMergeBypass = false;
                          break;
                        }
                      }
                    }
                  }
                  const openDoorwayBypass =
                    !isOffscreen &&
                    !isDeeplyOverlapping &&
                    statPushDirScratch[i] === 0 &&
                    dispA > 0.05 &&
                    dispB <= 0.05 &&
                    ((leadY <= reqDist * 0.45 &&
                      (statPushDirScratch[j] !== 0 ||
                        (aWallPinLeft && bx > ax + ar) ||
                        (aWallPinRight && bx < ax - ar))) ||
                      (absDx >= (ar + br) * 0.56 && statPushDirScratch[j] !== 0));
                  if (
                    distSq < reqDist * reqDist &&
                    isClosingOrDeep &&
                    isActuallyAhead &&
                    !newerLeapfrogAtEntry &&
                    !wallMergeBypass &&
                    !openDoorwayBypass
                  ) {
                    const safeY = by - Math.sqrt(Math.max(0, reqDist * reqDist - dx * dx));
                    if (safeY < ay) {
                      let nextAY = Math.max(minAY, safeY);
                      if (stationaryLen > 0 && nextAY < ay) {
                        sepHelperF64Scratch[0] = ax;
                        sepHelperF64Scratch[1] = origAY;
                        sepHelperF64Scratch[2] = nextAY;
                        sepHelperF64Scratch[3] = ar;
                        clampBrakeMinYAgainstStationaryUnderside(stationaryLen);
                        nextAY = sepHelperF64Scratch[0]!;
                      }
                      if (nextAY < ay) {
                        ay = nextAY;
                        if (ay <= minAY + 1e-6) {
                          break;
                        }
                      }
                    }
                  }
                }
              }
            }
          }
          j = gridNext[j]!;
        }
        if (ay <= minAY + 1e-6) {
          break;
        }
      }
      if (ay <= minAY + 1e-6) {
        break;
      }
    }
    mYScratch[i] = ay;
  }
}

function clampLookaheadTargetXForMovingBosses(
  selfIdx: number,
  ax: number,
  ay: number,
  ar: number,
  dirX: number,
  candX: number,
): number {
  if (movingBossCount < 2) {
    return candX;
  }
  let clamped = candX;
  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const j = movingBossIndicesScratch[bi]!;
    if (j === selfIdx) {
      continue;
    }
    const oSumR = ar + mRScratch[j]!;
    if (oSumR <= 0) {
      continue;
    }
    const oMinDist = oSumR * ASHER_SEPARATION_RATIO;
    const dy = ay - mYScratch[j]!;
    if (dy >= oMinDist || dy <= -oMinDist) {
      continue;
    }
    const ox = mXScratch[j]!;
    const reqDx =
      dy >= -1e-6 ? oMinDist + 1e-4 : Math.sqrt(Math.max(0, oMinDist * oMinDist - dy * dy));
    if (dirX > 0 && ox > ax) {
      const limitX = ox - reqDx;
      const safeX = limitX > ax ? limitX : ax;
      if (clamped > safeX) {
        clamped = safeX;
      }
    } else if (dirX < 0 && ox < ax) {
      const limitX = ox + reqDx;
      const safeX = limitX < ax ? limitX : ax;
      if (clamped < safeX) {
        clamped = safeX;
      }
    }
  }
  return clamped;
}

function sortMovingBossIndicesFrontToBack(): void {
  // Insertion-sort movingBossIndicesScratch[0..movingBossCount-1] front-to-back
  // (descending mYScratch, tie-break ascending mIdScratch) — zero-GC, tiny N (typically 2-6).
  for (let oi = 1; oi < movingBossCount; oi += 1) {
    const keyIdx = movingBossIndicesScratch[oi]!;
    const keyY = mYScratch[keyIdx]!;
    const keyId = mIdScratch[keyIdx]!;
    let k = oi - 1;
    while (k >= 0) {
      const prevIdx = movingBossIndicesScratch[k]!;
      const prevY = mYScratch[prevIdx]!;
      if (prevY < keyY || (prevY === keyY && mIdScratch[prevIdx]! > keyId)) {
        movingBossIndicesScratch[k + 1] = prevIdx;
        k -= 1;
      } else {
        break;
      }
    }
    movingBossIndicesScratch[k + 1] = keyIdx;
  }
}

function clampDirectXForHigherPriorityMovingBosses(
  selfOrderIdx: number,
  sbLen: number,
  ax: number,
  ay: number,
  ar: number,
  dirX: number,
  candX: number,
  roadLeft: number,
  roadRight: number,
  isCrownBraked: boolean,
  allowPinnedYield: boolean,
): number {
  if (movingBossCount < 2) {
    return candX;
  }
  const selfIdx = movingBossIndicesScratch[selfOrderIdx]!;
  const selfPreX = movingPreXScratch[selfIdx]!;
  let clamped = candX;
  let chainPinComputed = false;
  for (let ob = 0; ob < movingBossCount; ob += 1) {
    if (ob === selfOrderIdx) {
      continue;
    }
    const j = movingBossIndicesScratch[ob]!;
    const jr = mRScratch[j]!;
    const oSumR = ar + jr;
    if (oSumR <= 0) {
      continue;
    }
    const oMinDist = oSumR * ASHER_SEPARATION_RATIO;
    const jy = mYScratch[j]!;
    const dy = ay - jy;
    if (dy >= oMinDist || dy <= -oMinDist) {
      continue;
    }
    const ox = mXScratch[j]!;
    // Always respect strictly higher-priority moving Bosses (ob < selfOrderIdx in front-to-back order)
    // at full separation ratio. For lower-priority moving Bosses (ob > selfOrderIdx):
    // - If transitively chain-pinned along dirX (against the road wall, a stationary Boss, a strictly
    //   higher-priority moving Boss, or another chain-pinned moving Boss): enforce full lateral lane
    //   clearance (oMinDist + 1e-4) whenever crown-braked (zero vertical escape slope) or within the
    //   tangent-lock zone (dy < 0.85 * oMinDist, below the sqrt(3)/2 equal-circle escape slope), and
    //   yield no lateral clamp when directly ahead in the same lane on an unbraked flank
    //   (dy >= 0.85 * oMinDist, where dist >= dy >= 0.833 * oSumR is guaranteed crush-free).
    // - Otherwise cap compression at 0.88 * oSumR (and pace advance to <= 0.75px/tick once within
    //   oMinDist) so a faster-stepping front Boss paces itself with sepPass's lateral yield rate
    //   without bouncing backward into sawtooth oscillation.
    let effMinDist = oMinDist;
    let useFullLaneClearance = false;
    let paceUnpinnedContact = false;
    if (ob > selfOrderIdx) {
      if (!(dirX > 0 ? ox > ax : ox < ax)) {
        continue;
      }
      if (!chainPinComputed) {
        chainPinComputed = true;
        for (let ou = 0; ou < movingBossCount; ou += 1) {
          if (ou === selfOrderIdx) {
            bossChainPinScratch[ou] = 0;
            continue;
          }
          const uIdx = movingBossIndicesScratch[ou]!;
          const ux = mXScratch[uIdx]!;
          const ur = mRScratch[uIdx]!;
          let pinned =
            ou < selfOrderIdx ||
            (dirX > 0 ? ux >= roadRight - ur - 1.0 : ux <= roadLeft + ur + 1.0);
          if (!pinned && sbLen > 0) {
            const uy = mYScratch[uIdx]!;
            for (let k = 0; k < sbLen; k += 1) {
              const sIdx = statChainScratch[k]!;
              const sSumR = ur + statRScratch[sIdx]!;
              if (sSumR <= 0) {
                continue;
              }
              const sMinDist = sSumR * ASHER_SEPARATION_RATIO;
              const sDy = uy - statYScratch[sIdx]!;
              if (sDy >= sMinDist || sDy <= -sSumR * 0.66) {
                continue;
              }
              const sx = statXScratch[sIdx]!;
              const sDxAlong = dirX > 0 ? sx - ux : ux - sx;
              if (
                sDxAlong > 0 &&
                sDxAlong <= sMinDist + sSumR * 0.12 &&
                (sDy >= 0 || sDxAlong >= sMinDist - 1e-3)
              ) {
                pinned = true;
                break;
              }
            }
          }
          bossChainPinScratch[ou] = pinned ? 1 : 0;
        }
        for (let pass = 0; pass < movingBossCount; pass += 1) {
          let changed = false;
          for (let ou = 0; ou < movingBossCount; ou += 1) {
            if (ou === selfOrderIdx || bossChainPinScratch[ou] !== 0) {
              continue;
            }
            const uIdx = movingBossIndicesScratch[ou]!;
            const ux = mXScratch[uIdx]!;
            const uy = mYScratch[uIdx]!;
            const ur = mRScratch[uIdx]!;
            for (let ov = 0; ov < movingBossCount; ov += 1) {
              if (ov === ou || ov === selfOrderIdx || bossChainPinScratch[ov] === 0) {
                continue;
              }
              const vIdx = movingBossIndicesScratch[ov]!;
              const uvSumR = ur + mRScratch[vIdx]!;
              if (uvSumR <= 0) {
                continue;
              }
              const uvMinDist = uvSumR * ASHER_SEPARATION_RATIO;
              const uvPinDist = uvMinDist + uvSumR * 0.12;
              const uvDy = uy - mYScratch[vIdx]!;
              if (uvDy >= uvPinDist || uvDy <= -uvPinDist) {
                continue;
              }
              const vx = mXScratch[vIdx]!;
              const uvDxAlong = dirX > 0 ? vx - ux : ux - vx;
              if (uvDxAlong > 0 && uvDxAlong * uvDxAlong + uvDy * uvDy <= uvPinDist * uvPinDist) {
                bossChainPinScratch[ou] = 1;
                changed = true;
                break;
              }
            }
          }
          if (!changed) {
            break;
          }
        }
      }
      if (bossChainPinScratch[ob] !== 0) {
        if (!isCrownBraked && dy >= oMinDist * 0.85) {
          continue;
        }
        useFullLaneClearance = true;
      } else {
        const curDx = dirX > 0 ? ox - ax : ax - ox;
        if (curDx * curDx + dy * dy < oMinDist * oMinDist) {
          paceUnpinnedContact = true;
        }
        effMinDist = oSumR * 0.88;
        if (!paceUnpinnedContact && (dy >= effMinDist || dy <= -effMinDist)) {
          continue;
        }
      }
    }
    const reqDx = useFullLaneClearance
      ? effMinDist + 1e-4
      : dy < effMinDist && dy > -effMinDist
        ? Math.sqrt(Math.max(0, effMinDist * effMinDist - dy * dy))
        : 0;
    if (dirX > 0 && ox > ax) {
      let limitX = ox - reqDx;
      const paceX = (ax > selfPreX ? ax : selfPreX) + 0.75;
      if (paceUnpinnedContact && limitX > paceX) {
        limitX = paceX;
      }
      const safeX = limitX > ax ? limitX : ax;
      if (clamped > safeX) {
        clamped = safeX;
      }
    } else if (dirX < 0 && ox < ax) {
      let limitX = ox + reqDx;
      const paceX = (ax < selfPreX ? ax : selfPreX) - 0.75;
      if (paceUnpinnedContact && limitX < paceX) {
        limitX = paceX;
      }
      const safeX = limitX < ax ? limitX : ax;
      if (clamped < safeX) {
        clamped = safeX;
      }
    }
  }

  // If completely blocked along dirX while already occupying a chain-pinned trailing Boss's
  // vertical braking corridor (absDx < 0.95 * oMinDist) in contact, smoothly yield away in -dirX
  // with a continuous proportional ramp so open-lane neighbors clear cleanly without bang-bang jitter.
  if (allowPinnedYield && chainPinComputed && clamped === ax) {
    const yieldDirX = -dirX;
    let yieldStep = 0;
    for (let ob = selfOrderIdx + 1; ob < movingBossCount; ob += 1) {
      if (bossChainPinScratch[ob] === 0) {
        continue;
      }
      const j = movingBossIndicesScratch[ob]!;
      const ox = mXScratch[j]!;
      if (!(dirX > 0 ? ox > ax : ox < ax)) {
        continue;
      }
      const oSumR = ar + mRScratch[j]!;
      if (oSumR <= 0) {
        continue;
      }
      const oMinDist = oSumR * ASHER_SEPARATION_RATIO;
      const dy = ay - mYScratch[j]!;
      if (dy >= oMinDist || dy < -1e-6 || (!isCrownBraked && dy >= oMinDist * 0.85)) {
        continue;
      }
      const absDx = dirX > 0 ? ox - ax : ax - ox;
      const clearDx = oMinDist * 0.95 + 0.5;
      if (absDx >= clearDx) {
        continue;
      }
      const yieldZone = oMinDist + 3.0;
      const distSq = absDx * absDx + dy * dy;
      if (distSq >= yieldZone * yieldZone) {
        continue;
      }
      const dist = Math.sqrt(distSq);
      const rawRamp = (yieldZone - dist) / 3.0;
      const ramp = rawRamp > 1 ? 1 : rawRamp;
      const remainDx = clearDx - absDx;
      const candStep = remainDx < ramp * 0.65 ? remainDx : ramp * 0.65;
      if (candStep > yieldStep) {
        yieldStep = candStep;
      }
    }
    if (yieldStep > 1e-6) {
      const rawYieldX = ax + yieldDirX * yieldStep;
      const movYieldX = clampDirectXForHigherPriorityMovingBosses(
        selfOrderIdx,
        sbLen,
        ax,
        ay,
        ar,
        yieldDirX,
        rawYieldX,
        roadLeft,
        roadRight,
        isCrownBraked,
        false,
      );
      return clampTargetXForStationaryBosses(sbLen, ax, ay, ar, yieldDirX, movYieldX, -1);
    }
  }

  return clamped;
}

function clampTargetXForStationaryBosses(
  sbLen: number,
  ax: number,
  ay: number,
  ar: number,
  dirX: number,
  candX: number,
  selfAvoidSIdx: number,
): number {
  let clamped = candX;
  for (let k = 0; k < sbLen; k += 1) {
    const sIdx = statChainScratch[k]!;
    const sy = statYScratch[sIdx]!;
    const sSumR = ar + statRScratch[sIdx]!;
    if (sSumR <= 0) {
      continue;
    }
    const sMinDist = sSumR * ASHER_SEPARATION_RATIO;
    const dy = ay - sy;
    // Never step laterally into any stationary Boss whose equator is at/above us (ay >= sy)
    // or whose deep upper belly (sy - ay < 0.66 * sSumR) cannot be cleared over the crown.
    // Exempt the active single stationary Boss being flanked (selfAvoidSIdx) or dead-center
    // crowns (|sx - ax| <= 1.0) while strictly above its equator (dy < 0) so wall-trapped or
    // centered Bosses cannot self-clamp into a narrow-band freeze.
    if (dy >= sMinDist || dy <= -sSumR * 0.66) {
      continue;
    }
    const sx = statXScratch[sIdx]!;
    if (dy < 0 && (sIdx === selfAvoidSIdx || Math.abs(sx - ax) <= 1.0)) {
      continue;
    }
    const reqDx = Math.sqrt(Math.max(0, sMinDist * sMinDist - dy * dy));
    if (dirX > 0 && sx > ax) {
      const limitX = sx - reqDx;
      const safeX = limitX > ax ? limitX : ax;
      if (clamped > safeX) {
        clamped = safeX;
      }
    } else if (dirX < 0 && sx < ax) {
      const limitX = sx + reqDx;
      const safeX = limitX < ax ? limitX : ax;
      if (clamped < safeX) {
        clamped = safeX;
      }
    }
  }
  return clamped;
}

function brakeMovingBossesBehindMovingBosses(): void {
  sortMovingBossIndicesFrontToBack();

  for (let oj = 1; oj < movingBossCount; oj += 1) {
    const j = movingBossIndicesScratch[oj]!;
    let by = mYScratch[j]!;
    const origBY = by;
    const bx = mXScratch[j]!;
    const br = mRScratch[j]!;
    const preYB = movingPreYScratch[j]!;
    const bWasEngageable = origBY + br > TOP_ENGAGE_Y;
    const engageFloorY = bWasEngageable
      ? Math.min(origBY, Math.max(0.01, TOP_ENGAGE_Y - br + 0.5))
      : Number.NEGATIVE_INFINITY;
    const baseFloorY = preYB < 0 && origBY >= 0 ? 0 : preYB < origBY ? preYB : origBY;
    let brakeFloorY = baseFloorY;
    if (engageFloorY > brakeFloorY && engageFloorY <= origBY) {
      brakeFloorY = engageFloorY;
    }

    for (let oi = 0; oi < oj; oi += 1) {
      const i = movingBossIndicesScratch[oi]!;
      const ay = mYScratch[i]!;
      const isEqualY = by >= ay - 1e-6 && by <= ay + 1e-6;
      if (by > ay + 1e-6 || (isEqualY && mIdScratch[j]! <= mIdScratch[i]!)) {
        continue;
      }
      const sumR = mRScratch[i]! + br;
      if (sumR <= 0) {
        continue;
      }
      const minDist = sumR * ASHER_SEPARATION_RATIO;
      const dx = bx - mXScratch[i]!;
      const absDx = dx < 0 ? -dx : dx;
      // Require genuine lateral lane overlap (< 0.95 * minDist, i.e. < 0.931 * sumR) before
      // vertical braking so side-by-side grazing lanes (e.g. dx = 85.5 vs 86.24) resolve laterally
      // via sepPass instead of locking an open-lane Boss onto a near-vertical circle tangent.
      if (absDx >= minDist * 0.95) {
        continue;
      }
      const dy = by - ay;
      const minDistSq = minDist * minDist;
      if (dx * dx + dy * dy < minDistSq) {
        const maxY = ay - Math.sqrt(Math.max(0, minDistSq - dx * dx));
        if (maxY < by) {
          by = maxY > brakeFloorY ? maxY : brakeFloorY;
        }
      }
    }

    mYScratch[j] = by;
  }
}

function separateMovingBossesFromStationaryBosses(
  roadLeft: number,
  roadRight: number,
  midX: number,
  isPostSepPass: boolean,
): void {
  const lookaheadPad = 40;
  // [minXA, maxXA] already enforces preX +/- MAX_TICK_LATERAL_STEP and road bounds;
  // in post-sepPass Call 2, allow up to 2 * MAX_TICK_LATERAL_STEP from sepPass-mutated ax
  // so a boss pushed to minXA can still advance cleanly within [minXA, maxXA] (bounded in OOB fallback too).
  const maxStep = isPostSepPass ? MAX_TICK_LATERAL_STEP * 2 : MAX_TICK_LATERAL_STEP;

  let sbLen = 0;
  for (let ii = 0; ii < immovStatCount; ii += 1) {
    const sIdx = immovStatIndicesScratch[ii]!;
    if (stationaryScratch[sIdx]!.isBoss) {
      statChainScratch[sbLen] = sIdx;
      sbLen += 1;
    }
  }
  if (sbLen === 0) {
    return;
  }

  if (movingBossCount > 1) {
    sortMovingBossIndicesFrontToBack();
  }

  for (let bi = 0; bi < movingBossCount; bi += 1) {
    const i = movingBossIndicesScratch[bi]!;
    let ax = mXScratch[i]!;
    let ay = mYScratch[i]!;
    const origAY = ay;
    const ar = mRScratch[i]!;
    const aId = mIdScratch[i]!;
    const preYA = movingPreYScratch[i]!;
    const minXA = mClampMinXScratch[i]!;
    const maxXA = mClampMaxXScratch[i]!;
    const minRoadX = roadLeft + ar;
    const maxRoadX = roadRight - ar;
    const aWasEngageable = origAY + ar > TOP_ENGAGE_Y;
    const engageFloorY = aWasEngageable
      ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - ar + 0.5))
      : Number.NEGATIVE_INFINITY;
    const baseFloorY = preYA < 0 && origAY >= 0 ? 0 : preYA < origAY ? preYA : origAY;
    let brakeFloorY = baseFloorY;
    if (engageFloorY > brakeFloorY && engageFloorY <= origAY) {
      brakeFloorY = engageFloorY;
    }

    if (sbLen === 1) {
      const sIdx = statChainScratch[0]!;
      const sx = statXScratch[sIdx]!;
      const sy = statYScratch[sIdx]!;
      const sr = statRScratch[sIdx]!;
      const sumR = ar + sr;
      if (sumR > 0) {
        const minDist = sumR * ASHER_SEPARATION_RATIO;
        const minDistSq = minDist * minDist;
        let dx = ax - sx;
        const dy = ay - sy;
        const distSq = dx * dx + dy * dy;

        const leftGap = sx - minRoadX;
        const rightGap = maxRoadX - sx;
        const canPassLeftFull = leftGap >= minDist - 1e-3;
        const canPassRightFull = rightGap >= minDist - 1e-3;
        const narrowSafeFloor = sumR * 0.72;
        const blockedLeftNeedsEarlyAvoid = !canPassLeftFull && canPassRightFull && dx < minDist;
        const blockedRightNeedsEarlyAvoid = !canPassRightFull && canPassLeftFull && dx > -minDist;
        const blockedSideCannotCommitNarrow =
          (blockedLeftNeedsEarlyAvoid && leftGap < narrowSafeFloor) ||
          (blockedRightNeedsEarlyAvoid && rightGap < narrowSafeFloor);
        const lookaheadMaxY = blockedSideCannotCommitNarrow ? sy - 1e-3 : sy - minDist;

        const inWallAvoidLookahead =
          !isPostSepPass &&
          distSq >= minDistSq &&
          ay <= lookaheadMaxY &&
          ay >= sy - minDist - lookaheadPad &&
          (blockedLeftNeedsEarlyAvoid || blockedRightNeedsEarlyAvoid);

        if (inWallAvoidLookahead) {
          const dirX = !canPassLeftFull && canPassRightFull ? 1 : -1;
          const neededDx = dirX > 0 ? minDist - dx : minDist + dx;
          if (neededDx > 1e-6) {
            const stepX = neededDx < maxStep ? neededDx : maxStep;
            const rawCandX = ax + dirX * stepX;
            const movClampedX = clampLookaheadTargetXForMovingBosses(
              i,
              ax,
              ay,
              ar,
              dirX,
              rawCandX,
            );
            const candX = clampTargetXForStationaryBosses(
              sbLen,
              ax,
              ay,
              ar,
              dirX,
              movClampedX,
              sIdx,
            );
            ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
          }
        } else if (distSq < minDistSq) {
          const committedNarrowLeft =
            !canPassLeftFull &&
            dx < -1e-3 &&
            leftGap >= narrowSafeFloor &&
            (dy >= 0 || -dy < leftGap);
          const committedNarrowRight =
            !canPassRightFull &&
            dx > 1e-3 &&
            rightGap >= narrowSafeFloor &&
            (dy >= 0 || -dy < rightGap);
          const canPassLeft = canPassLeftFull || committedNarrowLeft;
          const canPassRight = canPassRightFull || committedNarrowRight;

          const targetAbsDx = Math.sqrt(Math.max(0, minDistSq - dy * dy));
          let dirX: number;
          let neededDx: number;
          if (!canPassLeft && canPassRight) {
            dirX = 1;
            neededDx = Math.max(0, targetAbsDx - dx);
          } else if (canPassLeft && !canPassRight) {
            dirX = -1;
            neededDx = Math.max(0, targetAbsDx + dx);
          } else {
            if (Math.abs(dx) > 1e-3) {
              dirX = dx > 0 ? 1 : -1;
            } else if (Math.abs(rightGap - leftGap) > 1e-3) {
              dirX = rightGap > leftGap ? 1 : -1;
            } else if (Math.abs(sx - midX) > 1e-3) {
              dirX = sx < midX ? 1 : -1;
            } else {
              dirX = aId % 2 === 0 ? 1 : -1;
            }
            neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
          }

          if (neededDx > 1e-6) {
            const stepX = neededDx < maxStep ? neededDx : maxStep;
            const rawCandX = ax + dirX * stepX;
            const isCrownBraked = ay < sy && (dirX > 0 ? ax < sx - 1e-3 : ax > sx + 1e-3);
            const movClampedX = clampDirectXForHigherPriorityMovingBosses(
              bi,
              sbLen,
              ax,
              ay,
              ar,
              dirX,
              rawCandX,
              roadLeft,
              roadRight,
              isCrownBraked,
              !isPostSepPass,
            );
            const candX = clampTargetXForStationaryBosses(
              sbLen,
              ax,
              ay,
              ar,
              dirX,
              movClampedX,
              sIdx,
            );
            ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
          }

          dx = ax - sx;
          const absDx = dx < 0 ? -dx : dx;
          const skipNarrowCommittedBrake =
            (committedNarrowLeft && dx < 0 && absDx >= narrowSafeFloor - 1e-3) ||
            (committedNarrowRight && dx > 0 && absDx >= narrowSafeFloor - 1e-3);
          if (
            !skipNarrowCommittedBrake &&
            ay < sy &&
            absDx < minDist &&
            dx * dx + dy * dy < minDistSq
          ) {
            const maxY = sy - Math.sqrt(Math.max(0, minDistSq - dx * dx));
            if (maxY < ay) {
              ay = maxY > brakeFloorY ? maxY : brakeFloorY;
            }
          }
        }
      }
    } else {
      // sbLen >= 2: Decompose active stationary Bosses into connected blocking components (zero-GC BFS)
      // so approaching Bosses steer consistently around multi-Boss V-pockets instead of ping-ponging.
      let hasAnyActiveStatOverlap = false;
      for (let k = 0; k < sbLen; k += 1) {
        statVisitedScratch[k] = 0;
        if (!hasAnyActiveStatOverlap) {
          const sIdx = statChainScratch[k]!;
          const sSumR = ar + statRScratch[sIdx]!;
          if (sSumR > 0) {
            const sMinDist = sSumR * ASHER_SEPARATION_RATIO;
            const sdx = ax - statXScratch[sIdx]!;
            const sdy = ay - statYScratch[sIdx]!;
            if (sdx * sdx + sdy * sdy < sMinDist * sMinDist) {
              hasAnyActiveStatOverlap = true;
            }
          }
        }
      }

      for (let seed = 0; seed < sbLen; seed += 1) {
        if (statVisitedScratch[seed] !== 0) {
          continue;
        }
        const seedSIdx = statChainScratch[seed]!;
        const seedSr = statRScratch[seedSIdx]!;
        const seedSumR = ar + seedSr;
        if (seedSumR <= 0) {
          statVisitedScratch[seed] = 1;
          continue;
        }
        const seedSy = statYScratch[seedSIdx]!;
        const seedMinDist = seedSumR * ASHER_SEPARATION_RATIO;
        if (ay >= seedSy + seedMinDist) {
          statVisitedScratch[seed] = 1;
          continue;
        }

        statVisitedScratch[seed] = 1;
        statClusterScratch[0] = seed;
        let cLen = 1;
        let head = 0;
        while (head < cLen) {
          const u = statClusterScratch[head]!;
          head += 1;
          const uSIdx = statChainScratch[u]!;
          const ux = statXScratch[uSIdx]!;
          const uy = statYScratch[uSIdx]!;
          const uMinDist = (ar + statRScratch[uSIdx]!) * ASHER_SEPARATION_RATIO;
          for (let v = 0; v < sbLen; v += 1) {
            if (statVisitedScratch[v] !== 0) {
              continue;
            }
            const vSIdx = statChainScratch[v]!;
            const vSumR = ar + statRScratch[vSIdx]!;
            if (vSumR <= 0) {
              statVisitedScratch[v] = 1;
              continue;
            }
            const vy = statYScratch[vSIdx]!;
            const vMinDist = vSumR * ASHER_SEPARATION_RATIO;
            if (ay >= vy + vMinDist) {
              statVisitedScratch[v] = 1;
              continue;
            }
            const vx = statXScratch[vSIdx]!;
            const linkDist = uMinDist + vMinDist - 1e-3;
            const ldx = ux - vx;
            const ldy = uy - vy;
            if (ldx * ldx + ldy * ldy < linkDist * linkDist) {
              statVisitedScratch[v] = 1;
              statClusterScratch[cLen] = v;
              cLen += 1;
            }
          }
        }

        if (cLen === 1) {
          const sIdx = seedSIdx;
          const sx = statXScratch[sIdx]!;
          const sy = seedSy;
          const sumR = seedSumR;
          const minDist = seedMinDist;
          const minDistSq = minDist * minDist;
          const dx = ax - sx;
          const dy = ay - sy;
          const distSq = dx * dx + dy * dy;

          const leftGap = sx - minRoadX;
          const rightGap = maxRoadX - sx;
          const canPassLeftFull = leftGap >= minDist - 1e-3;
          const canPassRightFull = rightGap >= minDist - 1e-3;
          const narrowSafeFloor = sumR * 0.72;
          const blockedLeftNeedsEarlyAvoid = !canPassLeftFull && canPassRightFull && dx < minDist;
          const blockedRightNeedsEarlyAvoid = !canPassRightFull && canPassLeftFull && dx > -minDist;
          const blockedSideCannotCommitNarrow =
            (blockedLeftNeedsEarlyAvoid && leftGap < narrowSafeFloor) ||
            (blockedRightNeedsEarlyAvoid && rightGap < narrowSafeFloor);
          const lookaheadMaxY = blockedSideCannotCommitNarrow ? sy - 1e-3 : sy - minDist;

          const inWallAvoidLookahead =
            !isPostSepPass &&
            !hasAnyActiveStatOverlap &&
            distSq >= minDistSq &&
            ay <= lookaheadMaxY &&
            ay >= sy - minDist - lookaheadPad &&
            (blockedLeftNeedsEarlyAvoid || blockedRightNeedsEarlyAvoid);

          if (inWallAvoidLookahead) {
            const dirX = !canPassLeftFull && canPassRightFull ? 1 : -1;
            const neededDx = dirX > 0 ? minDist - dx : minDist + dx;
            if (neededDx > 1e-6) {
              const stepX = neededDx < maxStep ? neededDx : maxStep;
              const rawCandX = ax + dirX * stepX;
              const movClampedX = clampLookaheadTargetXForMovingBosses(
                i,
                ax,
                ay,
                ar,
                dirX,
                rawCandX,
              );
              const candX = clampTargetXForStationaryBosses(
                sbLen,
                ax,
                ay,
                ar,
                dirX,
                movClampedX,
                sIdx,
              );
              ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
            }
          } else if (distSq < minDistSq) {
            const committedNarrowLeft =
              !canPassLeftFull &&
              dx < -1e-3 &&
              leftGap >= narrowSafeFloor &&
              (dy >= 0 || -dy < leftGap);
            const committedNarrowRight =
              !canPassRightFull &&
              dx > 1e-3 &&
              rightGap >= narrowSafeFloor &&
              (dy >= 0 || -dy < rightGap);
            const canPassLeft = canPassLeftFull || committedNarrowLeft;
            const canPassRight = canPassRightFull || committedNarrowRight;

            const targetAbsDx = Math.sqrt(Math.max(0, minDistSq - dy * dy));
            let dirX: number;
            let neededDx: number;
            if (!canPassLeft && canPassRight) {
              dirX = 1;
              neededDx = Math.max(0, targetAbsDx - dx);
            } else if (canPassLeft && !canPassRight) {
              dirX = -1;
              neededDx = Math.max(0, targetAbsDx + dx);
            } else {
              if (Math.abs(dx) > 1e-3) {
                dirX = dx > 0 ? 1 : -1;
              } else if (Math.abs(rightGap - leftGap) > 1e-3) {
                dirX = rightGap > leftGap ? 1 : -1;
              } else if (Math.abs(sx - midX) > 1e-3) {
                dirX = sx < midX ? 1 : -1;
              } else {
                dirX = aId % 2 === 0 ? 1 : -1;
              }
              neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
            }

            if (neededDx > 1e-6) {
              const stepX = neededDx < maxStep ? neededDx : maxStep;
              const rawCandX = ax + dirX * stepX;
              const isCrownBraked = ay < sy && (dirX > 0 ? ax < sx - 1e-3 : ax > sx + 1e-3);
              const movClampedX = clampDirectXForHigherPriorityMovingBosses(
                bi,
                sbLen,
                ax,
                ay,
                ar,
                dirX,
                rawCandX,
                roadLeft,
                roadRight,
                isCrownBraked,
                !isPostSepPass,
              );
              const candX = clampTargetXForStationaryBosses(
                sbLen,
                ax,
                ay,
                ar,
                dirX,
                movClampedX,
                sIdx,
              );
              ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
            }
          }
        } else {
          let clusterLeft = Number.POSITIVE_INFINITY;
          let clusterRight = Number.NEGATIVE_INFINITY;
          let clusterMinCrownY = Number.POSITIVE_INFINITY;
          let leftBossSIdx = -1;
          let rightBossSIdx = -1;
          let anyOverlap = false;
          let anyMemberHorizontallyAhead = false;
          for (let ci = 0; ci < cLen; ci += 1) {
            const sIdx = statChainScratch[statClusterScratch[ci]!]!;
            const sx = statXScratch[sIdx]!;
            const sy = statYScratch[sIdx]!;
            const minDist = (ar + statRScratch[sIdx]!) * ASHER_SEPARATION_RATIO;
            const dx = ax - sx;
            const dy = ay - sy;
            const effHalfW =
              ay >= sy ? Math.sqrt(Math.max(0, minDist * minDist - dy * dy)) : minDist;
            const leftEdge = sx - effHalfW;
            const rightEdge = sx + effHalfW;
            if (leftEdge < clusterLeft) {
              clusterLeft = leftEdge;
              leftBossSIdx = sIdx;
            }
            if (rightEdge > clusterRight) {
              clusterRight = rightEdge;
              rightBossSIdx = sIdx;
            }
            if (sy > ay) {
              const crownY = sy - minDist;
              if (crownY < clusterMinCrownY) {
                clusterMinCrownY = crownY;
              }
              if (ax > leftEdge && ax < rightEdge) {
                anyMemberHorizontallyAhead = true;
              }
            }
            if (dx * dx + dy * dy < minDist * minDist) {
              anyOverlap = true;
            }
          }

          const inClusterSpanX = ax > clusterLeft + 1e-3 && ax < clusterRight - 1e-3;
          const inClusterLookahead =
            !isPostSepPass &&
            !hasAnyActiveStatOverlap &&
            !anyOverlap &&
            inClusterSpanX &&
            anyMemberHorizontallyAhead &&
            ay >= clusterMinCrownY - lookaheadPad;
          if (!anyOverlap && !inClusterLookahead) {
            continue;
          }

          const canPassLeftFull = clusterLeft >= minRoadX - 1e-3;
          const canPassRightFull = clusterRight <= maxRoadX + 1e-3;

          const lSx = statXScratch[leftBossSIdx]!;
          const lSy = statYScratch[leftBossSIdx]!;
          const lLeftGap = lSx - minRoadX;
          const lNarrowFloor = (ar + statRScratch[leftBossSIdx]!) * 0.72;
          const committedNarrowLeft =
            !canPassLeftFull &&
            ax < lSx - 1e-3 &&
            lLeftGap >= lNarrowFloor &&
            (ay >= lSy || lSy - ay < lLeftGap);

          const rSx = statXScratch[rightBossSIdx]!;
          const rSy = statYScratch[rightBossSIdx]!;
          const rRightGap = maxRoadX - rSx;
          const rNarrowFloor = (ar + statRScratch[rightBossSIdx]!) * 0.72;
          const committedNarrowRight =
            !canPassRightFull &&
            ax > rSx + 1e-3 &&
            rRightGap >= rNarrowFloor &&
            (ay >= rSy || rSy - ay < rRightGap);

          const canPassLeft = canPassLeftFull || committedNarrowLeft;
          const canPassRight = canPassRightFull || committedNarrowRight;
          if (!canPassLeft && !canPassRight) {
            continue;
          }

          let dirX: number;
          if (!canPassLeft && canPassRight) {
            dirX = 1;
          } else if (canPassLeft && !canPassRight) {
            dirX = -1;
          } else {
            const distLeft = ax - clusterLeft;
            const distRight = clusterRight - ax;
            if (Math.abs(distLeft - distRight) > 1e-3) {
              dirX = distLeft < distRight ? -1 : 1;
            } else {
              const leftMargin = clusterLeft - minRoadX;
              const rightMargin = maxRoadX - clusterRight;
              if (Math.abs(leftMargin - rightMargin) > 1e-3) {
                dirX = rightMargin > leftMargin ? 1 : -1;
              } else {
                const clusterMidX = (clusterLeft + clusterRight) * 0.5;
                if (Math.abs(clusterMidX - midX) > 1e-3) {
                  dirX = clusterMidX < midX ? 1 : -1;
                } else {
                  dirX = aId % 2 === 0 ? 1 : -1;
                }
              }
            }
          }

          let anyCrownBrakeAhead = false;
          for (let ci = 0; ci < cLen; ci += 1) {
            const sIdx = statChainScratch[statClusterScratch[ci]!]!;
            const sx = statXScratch[sIdx]!;
            const sy = statYScratch[sIdx]!;
            if (ay >= sy) {
              continue;
            }
            if (dirX > 0 ? ax >= sx - 1e-3 : ax <= sx + 1e-3) {
              continue;
            }
            const minDist = (ar + statRScratch[sIdx]!) * ASHER_SEPARATION_RATIO;
            if (sy - minDist < ay + 1e-3) {
              anyCrownBrakeAhead = true;
              break;
            }
          }

          let targetX =
            dirX > 0
              ? committedNarrowRight && !canPassRightFull
                ? maxRoadX
                : clusterRight
              : committedNarrowLeft && !canPassLeftFull
                ? minRoadX
                : clusterLeft;
          // [AN-R2-3] Along any unbraked outer flank past the center(s) of every overlapped cluster
          // member, target the exact circular arc of the overlapped member(s) instead of
          // clusterRight/clusterLeft so flanking Bosses glide smoothly without sawtooth X-jitter
          // oscillation while never freezing when crown-braked above another member ahead.
          if (anyOverlap && !anyCrownBrakeAhead) {
            let allOverlappedPastCenter = true;
            let arcTargetX = ax;
            for (let ci = 0; ci < cLen; ci += 1) {
              const sIdx = statChainScratch[statClusterScratch[ci]!]!;
              const sx = statXScratch[sIdx]!;
              const sy = statYScratch[sIdx]!;
              const minDist = (ar + statRScratch[sIdx]!) * ASHER_SEPARATION_RATIO;
              const minDistSq = minDist * minDist;
              const mdx = ax - sx;
              const mdy = ay - sy;
              if (mdx * mdx + mdy * mdy < minDistSq) {
                if (dirX > 0) {
                  if (ax < sx) {
                    allOverlappedPastCenter = false;
                    break;
                  }
                  const edgeX = sx + Math.sqrt(Math.max(0, minDistSq - mdy * mdy));
                  if (edgeX > arcTargetX) {
                    arcTargetX = edgeX;
                  }
                } else {
                  if (ax > sx) {
                    allOverlappedPastCenter = false;
                    break;
                  }
                  const edgeX = sx - Math.sqrt(Math.max(0, minDistSq - mdy * mdy));
                  if (edgeX < arcTargetX) {
                    arcTargetX = edgeX;
                  }
                }
              }
            }
            if (allOverlappedPastCenter) {
              if (dirX > 0 ? arcTargetX < targetX : arcTargetX > targetX) {
                targetX = arcTargetX;
              }
            }
          }

          const neededDx = dirX > 0 ? Math.max(0, targetX - ax) : Math.max(0, ax - targetX);
          if (neededDx > 1e-6) {
            const stepX = neededDx < maxStep ? neededDx : maxStep;
            const rawCandX = ax + dirX * stepX;
            const movClampedX =
              inClusterLookahead && !anyCrownBrakeAhead
                ? clampLookaheadTargetXForMovingBosses(i, ax, ay, ar, dirX, rawCandX)
                : clampDirectXForHigherPriorityMovingBosses(
                    bi,
                    sbLen,
                    ax,
                    ay,
                    ar,
                    dirX,
                    rawCandX,
                    roadLeft,
                    roadRight,
                    anyCrownBrakeAhead,
                    !isPostSepPass,
                  );
            const candX = clampTargetXForStationaryBosses(
              sbLen,
              ax,
              ay,
              ar,
              dirX,
              movClampedX,
              -1,
            );
            ax = candX < minXA ? minXA : candX > maxXA ? maxXA : candX;
          }

          // Crown-brake above any cluster member still horizontally ahead along dirX
          // so the approaching Boss never dips into the V-pocket while crossing the cluster.
          for (let ci = 0; ci < cLen; ci += 1) {
            const sIdx = statChainScratch[statClusterScratch[ci]!]!;
            const sx = statXScratch[sIdx]!;
            const sy = statYScratch[sIdx]!;
            if (ay >= sy) {
              continue;
            }
            if (dirX > 0 ? ax >= sx - 1e-3 : ax <= sx + 1e-3) {
              continue;
            }
            const minDist = (ar + statRScratch[sIdx]!) * ASHER_SEPARATION_RATIO;
            const crownY = sy - minDist;
            if (crownY < ay) {
              ay = crownY > brakeFloorY ? crownY : brakeFloorY;
            }
          }
        }
      }

      // Final circular brake-verify pass against all stationary Bosses so flanking never overlaps.
      for (let k = 0; k < sbLen; k += 1) {
        const sIdx = statChainScratch[k]!;
        const sx = statXScratch[sIdx]!;
        const sy = statYScratch[sIdx]!;
        if (ay >= sy) {
          continue;
        }
        const sr = statRScratch[sIdx]!;
        const sumR = ar + sr;
        if (sumR <= 0) {
          continue;
        }
        const minDist = sumR * ASHER_SEPARATION_RATIO;
        const minDistSq = minDist * minDist;
        const dx = ax - sx;
        const absDx = dx < 0 ? -dx : dx;
        if (absDx >= minDist) {
          continue;
        }
        const dy = ay - sy;
        if (dx * dx + dy * dy >= minDistSq) {
          continue;
        }
        const leftGap = sx - minRoadX;
        const rightGap = maxRoadX - sx;
        const narrowSafeFloor = sumR * 0.72;
        const skipNarrowCommittedBrake =
          (leftGap < minDist - 1e-3 &&
            dx < -1e-3 &&
            leftGap >= narrowSafeFloor &&
            -dy < leftGap &&
            absDx >= narrowSafeFloor - 1e-3) ||
          (rightGap < minDist - 1e-3 &&
            dx > 1e-3 &&
            rightGap >= narrowSafeFloor &&
            -dy < rightGap &&
            absDx >= narrowSafeFloor - 1e-3);
        if (skipNarrowCommittedBrake) {
          continue;
        }
        const maxY = sy - Math.sqrt(Math.max(0, minDistSq - dx * dx));
        if (maxY < ay) {
          ay = maxY > brakeFloorY ? maxY : brakeFloorY;
        }
      }
    }

    mXScratch[i] = ax;
    mYScratch[i] = ay;
  }
}

function separateMovingAshers(
  state: SimState,
  preMoveXs: Float64Array,
  preMoveYs: Float64Array,
): void {
  const roadLeft = state.world.roadLeft;
  const roadRight = state.world.roadRight;
  const ashers = state.ashers;
  const asherLen = ashers.length;
  if (asherLen < 2) {
    if (asherLen === 1) {
      const sole = ashers[0]!;
      if (sole.hp > 0 && sole.vy > 0) {
        sole.x = clampRoadX(sole.x, sole.radius, roadLeft, roadRight);
      }
      if (sole.offscreenStaged === true && sole.y > 0) {
        sole.offscreenStaged = undefined;
      }
    }
    return;
  }

  ensureGridCapacity(asherLen);
  clearScratchArray(movingScratch);
  clearScratchArray(stationaryScratch);
  try {
  let isMovingSortedById = true;
  let prevMovingId = 0;
  let isStatSortedById = true;
  let prevStatId = 0;
  let statMinY = Number.POSITIVE_INFINITY;
  let statMaxY = Number.NEGATIVE_INFINITY;
  let statMaxR = 0;

  for (let i = 0; i < asherLen; i += 1) {
    const asher = ashers[i]!;
    if (asher.hp <= 0) {
      continue;
    }
    if (asher.vy > 0) {
      const r = asher.radius;
      const minRX = roadLeft + r;
      const maxRX = roadRight - r;
      const ax = asher.x;
      const clampedX =
        minRX > maxRX
          ? (roadLeft + roadRight) * 0.5
          : ax < minRX
            ? minRX
            : ax > maxRX
              ? maxRX
              : ax;
      if (clampedX !== ax) {
        asher.x = clampedX;
      }
      const mIdx = movingScratch.length;
      movingScratch.push(asher);
      movingPreXScratch[mIdx] = preMoveXs[i]!;
      movingPreYScratch[mIdx] = preMoveYs[i]!;
      if (mIdx > 0 && asher.id < prevMovingId) {
        isMovingSortedById = false;
      }
      prevMovingId = asher.id;
    } else {
      if (asher.offscreenStaged === true && asher.y > 0) {
        asher.offscreenStaged = undefined;
      }
      if (asher.y + asher.radius > TOP_ENGAGE_Y) {
        const sIdx = stationaryScratch.length;
        stationaryScratch.push(asher);
        stationaryPreXScratch[sIdx] = preMoveXs[i]!;
        if (asher.y < statMinY) statMinY = asher.y;
        if (asher.y > statMaxY) statMaxY = asher.y;
        if (asher.radius > statMaxR) statMaxR = asher.radius;
        if (sIdx > 0 && asher.id < prevStatId) {
          isStatSortedById = false;
        }
        prevStatId = asher.id;
      }
    }
  }

  const movingLen = movingScratch.length;
  const stationaryLen = stationaryScratch.length;
  if (movingLen + stationaryLen < 2) {
    if (movingLen === 1) {
      const soleMoving = movingScratch[0]!;
      if (soleMoving.offscreenStaged === true && soleMoving.y > 0) {
        soleMoving.offscreenStaged = undefined;
      }
    }
    return;
  }

  const midX = (roadLeft + roadRight) / 2;
  const defenseLineY = state.world.defenseLineY;

  // Keep movingScratch, movingPreXScratch, and movingPreYScratch aligned in ascending asher.id order
  if (movingLen > 1 && !isMovingSortedById) {
    for (let i = 1; i < movingLen; i += 1) {
      const keyAsher = movingScratch[i]!;
      const keyPreX = movingPreXScratch[i]!;
      const keyPreY = movingPreYScratch[i]!;
      let k = i - 1;
      while (k >= 0 && movingScratch[k]!.id > keyAsher.id) {
        movingScratch[k + 1] = movingScratch[k]!;
        movingPreXScratch[k + 1] = movingPreXScratch[k]!;
        movingPreYScratch[k + 1] = movingPreYScratch[k]!;
        k -= 1;
      }
      movingScratch[k + 1] = keyAsher;
      movingPreXScratch[k + 1] = keyPreX;
      movingPreYScratch[k + 1] = keyPreY;
    }
  }

  // Populate flat SoA typed arrays for moving units ONCE per tick (eliminates polymorphic Asher loads in hot loops)
  const hasStepBoss = stepRuleBossesState !== state || stepBossesScratch.length > 0;
  movingBossCount = 0;
  movingNonBossCount = 0;
  movingNonBossMaxR = 0;
  let anyOffscreenStaged = false;
  let hasRecentlyWokenStunnedMover = false;
  const hasCapacitorStrike = state.expansionMods?.hasCapacitorStrike === true;
  const capStunGraceWindow = (state.expansionMods?.capacitorStunDurationTicks ?? 30) + 15;
  const STUN_WAKE_GRACE_TICKS = 15;
  const emSep = state.expansionMods;
  const hasBatch4Slow =
    emSep !== undefined &&
    (emSep.hasGravityBarricadeRig === true || emSep.hasTwinBeamFilament === true);
  for (let i = 0; i < movingLen; i += 1) {
    const m = movingScratch[i]!;
    const mr = m.radius;
    const mvy = m.vy;
    const snareMult =
      (m.snareTicksLeft ?? 0) > 0 ||
      (m.quenchSlowTicksLeft ?? 0) > 0 ||
      (m.slagBleedSlowTicksLeft ?? 0) > 0 ||
      (hasBatch4Slow &&
        ((m.barricadeSlowTicksLeft ?? 0) > 0 || (m.filamentSlowTicksLeft ?? 0) > 0))
        ? computeEffectiveSnareMult(m)
        : 1;
    const baseStep = (mvy > m.speed ? mvy : m.speed) * snareMult * FIXED_DT;
    mXScratch[i] = m.x;
    mYScratch[i] = m.y;
    mRScratch[i] = mr;
    mW72Scratch[i] = 2 * mr * 0.72;
    mVyScratch[i] = mvy;
    mBaseStepScratch[i] = baseStep;
    mIdScratch[i] = m.id;
    mIsSpitterScratch[i] = m.archetype === 'spitter' ? 1 : 0;
    const roadMinX = roadLeft + mr;
    const roadMaxX = roadRight - mr;
    if (roadMinX > roadMaxX) {
      const roadMidX = (roadLeft + roadRight) * 0.5;
      mClampMinXScratch[i] = roadMidX;
      mClampMaxXScratch[i] = roadMidX;
    } else {
      const preXI = movingPreXScratch[i]!;
      const cMinX = Math.max(roadMinX, preXI - MAX_TICK_LATERAL_STEP);
      const cMaxX = Math.min(roadMaxX, preXI + MAX_TICK_LATERAL_STEP);
      if (cMinX > cMaxX) {
        mClampMinXScratch[i] = roadMinX;
        mClampMaxXScratch[i] = roadMaxX;
      } else {
        mClampMinXScratch[i] = cMinX;
        mClampMaxXScratch[i] = cMaxX;
      }
    }
    if (hasStepBoss && m.isBoss) {
      mIsBossScratch[i] = 1;
      mFwdCapYScratch[i] = m.y;
      movingBossIndicesScratch[movingBossCount] = i;
      movingBossStepYScratch[movingBossCount] = computeBossEffectiveStepY(m);
      movingBossCount += 1;
    } else {
      mIsBossScratch[i] = 0;
      if (
        !hasRecentlyWokenStunnedMover &&
        m.stunTicksLeft === 0 &&
        ((m.lastStunWakeTick !== undefined &&
          state.tick - m.lastStunWakeTick <= STUN_WAKE_GRACE_TICKS) ||
          (hasCapacitorStrike &&
            m.lastStunWakeTick === undefined &&
            (m.lastStunAppliedTick === undefined ||
              m.lastStunAppliedTick < 0 ||
              state.tick - m.lastStunAppliedTick <= capStunGraceWindow)))
      ) {
        hasRecentlyWokenStunnedMover = true;
      }
      if (movingPreYScratch[i]! < -mr - 1e-6 && m.offscreenStaged !== true) {
        m.offscreenStaged = true;
      }
      if (m.offscreenStaged === true && (movingPreYScratch[i]! <= 0 || m.y <= 0)) {
        anyOffscreenStaged = true;
      }
      const stopCapY =
        (m.stopRange ?? 0) > 0 ? defenseLineY - m.stopRange! : defenseLineY - 0.5;
      const hardCeilY = defenseLineY - 0.5 < stopCapY ? defenseLineY - 0.5 : stopCapY;
      const stepCap = movingPreYScratch[i]! + baseStep * MAX_SEPARATION_FWD_MULT;
      mFwdCapYScratch[i] = hardCeilY < stepCap ? hardCeilY : stepCap;
      nonBossMovingIdxScratch[movingNonBossCount] = i;
      movingNonBossCount += 1;
      if (mr > movingNonBossMaxR) {
        movingNonBossMaxR = mr;
      }
    }
  }

  // Sort stationary obstacles in ascending id order once, build zero-GC Y-band & fine-grid indices,
  // part halted spitters out of approaching moving Bosses & pocketed movers, then resolve lateral
  // overlaps among halted stopRange > 0 non-boss units while leaving Bosses & speed=0 dummies untouched.
  let hasStunnedImmovStat = false;
  let hasStunWakeupCrushPolish = false;
  let statBossCount = 0;
  statUniformYR = false;
  if (stationaryLen > 0) {
    if (stationaryLen > 1 && !isStatSortedById) {
      for (let i = 1; i < stationaryLen; i += 1) {
        const keyAsher = stationaryScratch[i]!;
        const keyPreX = stationaryPreXScratch[i]!;
        let k = i - 1;
        while (k >= 0 && stationaryScratch[k]!.id > keyAsher.id) {
          stationaryScratch[k + 1] = stationaryScratch[k]!;
          stationaryPreXScratch[k + 1] = stationaryPreXScratch[k]!;
          k -= 1;
        }
        stationaryScratch[k + 1] = keyAsher;
        stationaryPreXScratch[k + 1] = keyPreX;
      }
    }

    // Build stationary Y-band index (strictly ascending sIdx within each band) & immovable list
    statYBandHead.fill(-1);
    immovStatCount = 0;
    let sMinY = Number.POSITIVE_INFINITY;
    let sMaxY = Number.NEGATIVE_INFINITY;
    let sMaxR = 0;
    for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
      const s = stationaryScratch[sIdx]!;
      const sIsBoss = hasStepBoss && s.isBoss;
      const canSep =
        !sIsBoss && s.speed > 0 && (s.stopRange ?? 0) > 0 && (s.stunTicksLeft ?? 0) <= 0;
      statCanSepScratch[sIdx] = canSep ? 1 : 0;
      if (!canSep) {
        immovStatIndicesScratch[immovStatCount] = sIdx;
        immovStatCount += 1;
        if (sIsBoss) {
          statBossCount += 1;
        } else if ((s.stunTicksLeft ?? 0) > 0) {
          hasStunnedImmovStat = true;
        }
      }
      if (
        !hasStunWakeupCrushPolish &&
        !sIsBoss &&
        s.stunTicksLeft === 0 &&
        ((s.lastStunWakeTick !== undefined &&
          state.tick - s.lastStunWakeTick <= STUN_WAKE_GRACE_TICKS) ||
          (hasCapacitorStrike &&
            s.lastStunWakeTick === undefined &&
            (s.lastStunAppliedTick === undefined ||
              s.lastStunAppliedTick < 0 ||
              state.tick - s.lastStunAppliedTick <= capStunGraceWindow)))
      ) {
        hasStunWakeupCrushPolish = true;
      }
      if (s.y < sMinY) sMinY = s.y;
      if (s.y > sMaxY) sMaxY = s.y;
      if (s.radius > sMaxR) sMaxR = s.radius;
    }
    for (let sIdx = stationaryLen - 1; sIdx >= 0; sIdx -= 1) {
      const b = yBandIdx(stationaryScratch[sIdx]!.y);
      statYBandNext[sIdx] = statYBandHead[b]!;
      statYBandHead[b] = sIdx;
    }
    statIndexMinY = sMinY;
    statIndexMaxY = sMaxY;
    statIndexMaxR = sMaxR;

    // Build frozen non-boss Y-band index and 32px non-boss fine grid ONCE
    // (moving positions are completely immutable across all three stationary pre-passes)
    if (movingLen > 0) {
      movingYBandMin = YBAND_COUNT;
      movingYBandMax = -1;
      if (movingNonBossCount > 0) {
        movingYBandHead.fill(-1);
        movingFineGridHead.fill(-1);
        for (let k = movingNonBossCount - 1; k >= 0; k -= 1) {
          const i = nonBossMovingIdxScratch[k]!;
          const my = mYScratch[i]!;
          const b = yBandIdx(my);
          if (b < movingYBandMin) movingYBandMin = b;
          if (b > movingYBandMax) movingYBandMax = b;
          movingYBandNext[i] = movingYBandHead[b]!;
          movingYBandHead[b] = i;
          const cell = fineGridCellY(my) * FINE_GRID_COLS + fineGridCellX(mXScratch[i]!);
          movingFineGridNext[i] = movingFineGridHead[cell]!;
          movingFineGridHead[cell] = i;
        }
      }

      if (movingBossCount > 0) {
        partStationarySpittersForMovingBosses(
          movingScratch,
          stationaryScratch,
          stationaryPreXScratch,
          roadLeft,
          roadRight,
          midX,
        );
        if (stationaryLen > bossPartDirDirtyLen) {
          bossPartDirDirtyLen = stationaryLen;
        }
        if (hasStunnedImmovStat) {
          shuntStunnedStationaryForMovingBosses(
            movingScratch,
            stationaryScratch,
            stationaryPreXScratch,
            roadLeft,
            roadRight,
            midX,
          );
        }
      } else if (bossPartDirDirtyLen > 0) {
        const clearEnd =
          bossPartDirDirtyLen < bossPartDirScratch.length
            ? bossPartDirDirtyLen
            : bossPartDirScratch.length;
        bossPartDirScratch.fill(0, 0, clearEnd);
        bossPartDirDirtyLen = 0;
      }
      for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
        kbRowXScratch[sIdx] = stationaryScratch[sIdx]!.x;
      }
      const pocketedShifted = partStationarySpittersForPocketedMovers(
        movingScratch,
        stationaryScratch,
        stationaryPreXScratch,
        roadLeft,
        roadRight,
      );
      partPocketPinchedSpitters(
        movingScratch,
        stationaryScratch,
        stationaryPreXScratch,
        roadLeft,
        roadRight,
        pocketedShifted,
      );
    }
    if (stationaryLen > 1) {
      if (movingLen > 0) {
        for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
          kbRowXScratch[sIdx] = stationaryScratch[sIdx]!.x;
        }
      }
      separateStationaryRangedAshers(
        stationaryScratch,
        stationaryPreXScratch,
        movingScratch,
        roadLeft,
        roadRight,
        midX,
      );
      if (movingLen > 0) {
        let shiftedAny = false;
        for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
          const s = stationaryScratch[sIdx]!;
          statXScratch[sIdx] = s.x;
          statYScratch[sIdx] = s.y;
          statRScratch[sIdx] = s.radius;
          if (Math.abs(s.x - kbRowXScratch[sIdx]!) > 1e-6) {
            shiftedAny = true;
          }
        }
        if (shiftedAny) {
          rollbackStationaryShiftsForEquatorMoversSoA(
            stationaryScratch,
            roadLeft,
            roadRight,
            MAX_TICK_LATERAL_STEP,
          );
        }
      }
    }
  }

  if (movingLen === 0) {
    return;
  }

  if (stationaryLen > 0) {
    for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
      const s = stationaryScratch[sIdx]!;
      const sx = s.x;
      const sy = s.y;
      const sr = s.radius;
      statXScratch[sIdx] = sx;
      statYScratch[sIdx] = sy;
      statRScratch[sIdx] = sr;
      statIdScratch[sIdx] = s.id;
      statSortedByXScratch[sIdx] = sIdx;
      if (sy < statMinY) statMinY = sy;
      if (sy > statMaxY) statMaxY = sy;
      if (sr > statMaxR) statMaxR = sr;
    }
    // [R54-C4-2] Sort stationary units ONCE by ascending x (strict total order on (x, id)) via zero-GC Ciura Shell sort
    const statStartGapIdx = stationaryLen <= 32 ? 5 : 0;
    for (let gi = statStartGapIdx; gi < BRAKE_SWEEP_SHELL_GAPS.length; gi += 1) {
      const gap = BRAKE_SWEEP_SHELL_GAPS[gi]!;
      if (gap >= stationaryLen) {
        continue;
      }
      for (let i = gap; i < stationaryLen; i += 1) {
        const keyIdx = statSortedByXScratch[i]!;
        const keyX = statXScratch[keyIdx]!;
        const keyId = statIdScratch[keyIdx]!;
        let k = i - gap;
        while (k >= 0) {
          const prevIdx = statSortedByXScratch[k]!;
          const prevX = statXScratch[prevIdx]!;
          if (prevX > keyX || (prevX === keyX && statIdScratch[prevIdx]! > keyId)) {
            statSortedByXScratch[k + gap] = prevIdx;
            k -= gap;
          } else {
            break;
          }
        }
        statSortedByXScratch[k + gap] = keyIdx;
      }
    }
    const firstStatIdx = statSortedByXScratch[0]!;
    const firstStatY = statYScratch[firstStatIdx]!;
    const firstStatR = statRScratch[firstStatIdx]!;
    let uniformYR = firstStatR >= 0;
    for (let k = 0; k < stationaryLen; k += 1) {
      const sIdx = statSortedByXScratch[k]!;
      statSortedXScratch[k] = statXScratch[sIdx]!;
      const sy = statYScratch[sIdx]!;
      const sr = statRScratch[sIdx]!;
      statSortedYScratch[k] = sy;
      statSortedRScratch[k] = sr;
      if (sy !== firstStatY || sr !== firstStatR) {
        uniformYR = false;
      }
    }
    statUniformYR = uniformYR;
    if (uniformYR) {
      mStat68YScratch.fill(Number.NaN, 0, movingLen);
    }
    statXBucketStart[0] = 0;
    let bucketCursor = 0;
    for (let b = 1; b < STAT_XBUCKET_COUNT; b += 1) {
      const minBucketX = b * 8;
      while (bucketCursor < stationaryLen && statSortedXScratch[bucketCursor]! < minBucketX) {
        bucketCursor += 1;
      }
      statXBucketStart[b] = bucketCursor;
    }
    statXBucketStart[STAT_XBUCKET_COUNT] = stationaryLen;
    statIndexMinY = statMinY;
    statIndexMaxY = statMaxY;
    statIndexMaxR = statMaxR;
    precomputeStationaryClusters(
      movingLen,
      stationaryLen,
      roadLeft,
      roadRight,
      statMinY,
      statMaxY,
      statMaxR,
    );
    if (movingBossCount > 0 && statBossCount > 0) {
      separateMovingBossesFromStationaryBosses(roadLeft, roadRight, midX, false);
    }
  }

  const statStepX = movingLen >= 2 ? MAX_SEPARATION_X_STEP * 0.75 : MAX_SEPARATION_X_STEP * 1.5;
  const deepStatStepX = movingLen >= 2 ? MAX_SEPARATION_X_STEP * 1.15 : MAX_SEPARATION_X_STEP * 1.5;

  // Build deterministic spatial grid and candidate moving-pair list ONCE per tick before sepPass.
  // Because per-tick lateral movement is strictly bounded by MAX_TICK_LATERAL_STEP (<= 4.0px/unit)
  // and vertical separation shift is bounded by ~2.5px/unit, marginX = 9px & marginY = 6px guarantees
  // 100% exact coverage of every pair that can ever overlap across all separation passes.
  let pairCount = 0;
  let maxRadius = 0;
  const sepGridMarginX = (MAX_TICK_LATERAL_STEP + BOSS_PARTING_MAX_STEP_X) * 2 + 1;
  const sepGridMarginY = 6;
  if (movingLen >= 2) {
    gridHead.fill(-1);
    for (let i = movingLen - 1; i >= 0; i -= 1) {
      const mr = mRScratch[i]!;
      if (mr > maxRadius) {
        maxRadius = mr;
      }
      const cell = gridCellY(mYScratch[i]!) * GRID_COLS + gridCellX(mXScratch[i]!);
      gridNext[i] = gridHead[cell]!;
      gridHead[cell] = i;
    }

    const marginX = sepGridMarginX;
    const marginY = sepGridMarginY;
    const nbMaxR = movingNonBossMaxR;
    for (let i = 0; i < movingLen; i += 1) {
      const ax0 = mXScratch[i]!;
      const ay0 = mYScratch[i]!;
      const aRadius = mRScratch[i]!;
      let nCount = 0;
      if (movingNonBossCount > 0) {
        const searchDistX = (aRadius + nbMaxR) * ASHER_SEPARATION_RATIO + marginX;
        const searchDistY = (aRadius + nbMaxR) * ASHER_SEPARATION_RATIO + marginY;
        const cMinX = gridCellX(ax0 - searchDistX);
        const cMaxX = gridCellX(ax0 + searchDistX);
        const cMinY = gridCellY(ay0 - searchDistY);
        const cMaxY = gridCellY(ay0 + searchDistY);
        for (let cy = cMinY; cy <= cMaxY; cy += 1) {
          const rowOffset = cy * GRID_COLS;
          for (let cx = cMinX; cx <= cMaxX; cx += 1) {
            let idx = gridHead[rowOffset + cx]!;
            while (idx !== -1) {
              if (idx > i && mIsBossScratch[idx] === 0) {
                const sumR0 = aRadius + mRScratch[idx]!;
                if (sumR0 > 0) {
                  const pairDist = sumR0 * ASHER_SEPARATION_RATIO;
                  const dx0 = ax0 - mXScratch[idx]!;
                  const limX = pairDist + marginX;
                  if (dx0 < limX && dx0 > -limX) {
                    const dy0 = ay0 - mYScratch[idx]!;
                    const limY = pairDist + marginY;
                    if (dy0 < limY && dy0 > -limY) {
                      neighborScratch[nCount] = idx;
                      nCount += 1;
                    }
                  }
                }
              }
              idx = gridNext[idx]!;
            }
          }
        }
      }
      for (let bi = 0; bi < movingBossCount; bi += 1) {
        const idx = movingBossIndicesScratch[bi]!;
        if (idx > i) {
          const sumR0 = aRadius + mRScratch[idx]!;
          if (sumR0 > 0) {
            const pairDist = sumR0 * ASHER_SEPARATION_RATIO;
            const dx0 = ax0 - mXScratch[idx]!;
            const limX = pairDist + marginX;
            if (dx0 < limX && dx0 > -limX) {
              const dy0 = ay0 - mYScratch[idx]!;
              const limY = pairDist + marginY;
              if (dy0 < limY && dy0 > -limY) {
                neighborScratch[nCount] = idx;
                nCount += 1;
              }
            }
          }
        }
      }

      for (let ni = 1; ni < nCount; ni += 1) {
        const key = neighborScratch[ni]!;
        let k = ni - 1;
        while (k >= 0 && neighborScratch[k]! > key) {
          neighborScratch[k + 1] = neighborScratch[k]!;
          k -= 1;
        }
        neighborScratch[k + 1] = key;
      }

      if (nCount > 0) {
        ensurePairScratchCapacity(pairCount + nCount);
        for (let ni = 0; ni < nCount; ni += 1) {
          const nj = neighborScratch[ni]!;
          pairAScratch[pairCount] = i;
          pairBScratch[pairCount] = nj;
          pairMinDistScratch[pairCount] = (aRadius + mRScratch[nj]!) * ASHER_SEPARATION_RATIO;
          pairCount += 1;
        }
      }
    }
  }

  for (let i = 0; i < movingLen; i += 1) {
    statBrakeExemptScratch[i] = 0;
    statPushDirScratch[i] = 0;
  }


  // Sort moving indices front-to-back (descending y, tie-break ascending id) ONCE before Step 1
  // so Step 1 gap allocation agrees with Step 2 aWins priority (preventing trailer-steals-gap
  // ordering inversions in 52.5px doorways like T5 s=1750).
  // [R54-C4-2] Zero-GC Ciura Shell sort for dense crowds (>32 movers), falling straight to gap=1
  // insertion sort for small crowds; preserves exact strict total order (bit-identical permutation).
  if (stationaryLen > 0 && movingLen > 0) {
    for (let i = 0; i < movingLen; i += 1) {
      movingOrderScratch[i] = i;
    }
    const movStartGapIdx = movingLen <= 32 ? 5 : 0;
    for (let gi = movStartGapIdx; gi < BRAKE_SWEEP_SHELL_GAPS.length; gi += 1) {
      const gap = BRAKE_SWEEP_SHELL_GAPS[gi]!;
      if (gap >= movingLen) {
        continue;
      }
      for (let oi = gap; oi < movingLen; oi += 1) {
        const keyIdx = movingOrderScratch[oi]!;
        const keyY = mYScratch[keyIdx]!;
        const keyId = mIdScratch[keyIdx]!;
        let k = oi - gap;
        while (k >= 0) {
          const prevIdx = movingOrderScratch[k]!;
          const prevY = mYScratch[prevIdx]!;
          if (prevY < keyY || (prevY === keyY && mIdScratch[prevIdx]! > keyId)) {
            movingOrderScratch[k + gap] = prevIdx;
            k -= gap;
          } else {
            break;
          }
        }
        movingOrderScratch[k + gap] = keyIdx;
      }
    }
  }

  let anyMovingOverlap = false;
  for (let sepPass = 0; sepPass < 6; sepPass += 1) {
    let passFlags = 0;

    // Step 1: Resolve moving ashers steering around precomputed stationary obstacle clusters
    // in front-to-back order (zero per-pass BFS and zero closures; all steps bounded by clampMoverX)
    if (stationaryLen > 0) {
      passFlags = runSepPassStationaryClusters(
        sepPass,
        movingLen,
        stationaryLen,
        roadLeft,
        roadRight,
        midX,
        statMaxR,
        statStepX,
        deepStatStepX,
        maxRadius,
        hasStunnedImmovStat,
      );
    }

    // Step 2: Moving-vs-moving separation over the pre-collected deterministic candidate pairs.
    // Symmetric Gauss-Seidel (alternating sweep direction on odd sepPass) eliminates ascending-ID
    // compression bias where higher-ID neighbors systematically re-crush lower-ID pairs.
    if (pairCount > 0) {
      passFlags = runSepPassMovingPairs(
        sepPass,
        pairCount,
        stationaryLen,
        roadLeft,
        roadRight,
        midX,
        maxRadius,
        passFlags,
        anyOffscreenStaged,
      );
      if ((passFlags & 4) !== 0) {
        anyMovingOverlap = true;
      }
    }

    if ((passFlags & 1) === 0 || (sepPass >= 3 && (passFlags & 2) === 0)) {
      break;
    }
  }

  if (movingBossCount >= 2) {
    if (statBossCount > 0) {
      separateMovingBossesFromStationaryBosses(roadLeft, roadRight, midX, true);
    }
    brakeMovingBossesBehindMovingBosses();
  }

  // Step 3: Single post-pass front-to-back (descending y, tie-break ascending id) traffic brake sweep.
  // Only runs when moving overlaps or stationary obstacles exist, propagating queue braking cleanly
  // back through arbitrarily deep columns without ever moving any unit backward below preY.
  if (movingLen >= 2 && (anyMovingOverlap || stationaryLen > 0)) {
    runPostPassTrafficBrakeSweep(
      movingLen,
      stationaryLen,
      roadLeft,
      roadRight,
      maxRadius,
      statMaxR,
      anyOffscreenStaged,
    );
  }

  // Step 4: Emergency post-brake X-only damped contraction-mapping polish when a #44-stunned
  // non-boss immovable roadblock (or wake-up tick while Capacitor Strike is active) leaves any
  // critical mover-mover crush (< 0.585 * minDist) after Step 3 traffic braking.
  // Passes 6-9 propagate chain slack at 0.72; passes 10-15 isolate remaining <0.61 crushes from
  // already-legal 0.62..0.70 flanks against the final post-brake mY coordinates (zero phantom Y).
  const allowStunCrushPolish =
    hasStunnedImmovStat || hasRecentlyWokenStunnedMover || hasStunWakeupCrushPolish;
  if (allowStunCrushPolish && pairCount > 0) {
    let hasPostBrakeCriticalCrush = false;
    for (let p = 0; p < pairCount; p += 1) {
      const pi = pairAScratch[p]!;
      const pj = pairBScratch[p]!;
      const pyi = mYScratch[pi]!;
      const pyj = mYScratch[pj]!;
      if (pyi <= 0 || pyj <= 0) {
        continue;
      }
      const pCritDist = pairMinDistScratch[p]! * 0.585;
      const pdx = mXScratch[pi]! - mXScratch[pj]!;
      if (pdx >= pCritDist || pdx <= -pCritDist) {
        continue;
      }
      const pdy = pyi - pyj;
      if (pdy >= pCritDist || pdy <= -pCritDist) {
        continue;
      }
      if (pdx * pdx + pdy * pdy < pCritDist * pCritDist) {
        hasPostBrakeCriticalCrush = true;
        break;
      }
    }
    if (hasPostBrakeCriticalCrush) {
      for (let polishPass = 6; polishPass < 16; polishPass += 1) {
        const polishFlags = runSepPassMovingPairs(
          polishPass,
          pairCount,
          stationaryLen,
          roadLeft,
          roadRight,
          midX,
          maxRadius,
          0,
          anyOffscreenStaged,
        );
        if ((polishFlags & 8) === 0 || (polishFlags & 16) === 0) {
          break;
        }
      }
    }
  }

  // Write final SoA coordinates back to moving Asher instances
  for (let i = 0; i < movingLen; i += 1) {
    const m = movingScratch[i]!;
    const nx = mXScratch[i]!;
    const ny = mYScratch[i]!;
    if (m.x !== nx) {
      m.x = nx;
    }
    if (m.y !== ny) {
      m.y = ny;
    }
    if (m.offscreenStaged === true && m.y > 0) {
      m.offscreenStaged = undefined;
    }
  }
  } finally {
    clearScratchArray(movingScratch);
    clearScratchArray(stationaryScratch);
  }
}

function consumeDeferredHeatRefundsInAsherStep(state: SimState, rawHeatAdd: number): number {
  let netHeat = rawHeatAdd;
  if (netHeat <= 0) {
    return 0;
  }
  const curHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
  const maxHeat = sanitizeFinite(
    state.turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  // [R94-1] Gate deferred #15 and #02 heat refunds against #07 cold-bore floor so same-tick
  // flares cannot drop resulting heat into or vent inside the cold-bore band.
  const coldFloorHeat = resolveColdBoreHeatFloor(
    state.cardMods.coldBoreColdThreshold,
    maxHeat,
  );
  if (pendingHeatRefundRemainderScratch > 0) {
    const maxDeferredForColdFloor =
      coldFloorHeat > 0
        ? Math.max(0, curHeat + netHeat - coldFloorHeat)
        : Number.POSITIVE_INFINITY;
    const requested = Math.min(
      netHeat,
      pendingHeatRefundRemainderScratch,
      maxDeferredForColdFloor,
    );
    const used =
      requested > 0
        ? clampExpansionHeatRefund(state, requested, curHeat + netHeat)
        : 0;
    if (used > 0) {
      netHeat = Math.max(0, netHeat - used);
      pendingHeatRefundRemainderScratch = Math.max(0, pendingHeatRefundRemainderScratch - used);
    }
  }
  if (netHeat > 0 && !state.turret.overheated && pendingUntriggeredHeatRefundScratch > 0) {
    const cm = state.cardMods;
    const curSalvoCdTicks = Math.trunc(
      sanitizeFinite(cm.counterSalvoCooldownTicks, 0, 0, 1_000_000),
    );
    const cdTicksToArm = pendingUntriggeredSalvoCooldownTicksScratch;
    const available = pendingUntriggeredHeatRefundScratch;
    if (cdTicksToArm > 0 && curSalvoCdTicks > 0) {
      pendingUntriggeredHeatRefundScratch = 0;
      pendingUntriggeredSalvoCooldownTicksScratch = 0;
    } else {
      const maxDeferredForColdFloor =
        coldFloorHeat > 0
          ? Math.max(0, curHeat + netHeat - coldFloorHeat)
          : Number.POSITIVE_INFINITY;
      const requested = Math.min(netHeat, available, maxDeferredForColdFloor);
      const used =
        requested > 0
          ? clampExpansionHeatRefund(state, requested, curHeat + netHeat)
          : 0;
      if (used > 0) {
        pendingUntriggeredHeatRefundScratch = 0;
        pendingUntriggeredSalvoCooldownTicksScratch = 0;
        netHeat = Math.max(0, netHeat - used);
        const leftover = Math.max(0, available - used);
        if (leftover > 0) {
          pendingHeatRefundRemainderScratch += leftover;
        }
        if (cdTicksToArm > 0) {
          cm.counterSalvoCooldownTicks = cdTicksToArm;
        }
      }
    }
  }
  if (netHeat > 0 && !state.turret.overheated && pendingKillVentRemainderScratch > 0) {
    if (maxHeat > 0) {
      const maxPerSec = sanitizeFinite(
        state.cardMods.killHeatRefundMaxPerSec,
        0,
        0,
        1_000_000,
      );
      const availableBudget =
        maxPerSec > 0
          ? sanitizeFinite(state.cardMods.killHeatRefundBudget, 0, 0, maxPerSec)
          : Number.POSITIVE_INFINITY;
      const maxDeferredForColdFloor =
        coldFloorHeat > 0
          ? Math.max(0, curHeat + netHeat - coldFloorHeat)
          : Number.POSITIVE_INFINITY;
      const requestedKillVent = Math.min(
        netHeat,
        pendingKillVentRemainderScratch,
        availableBudget,
        maxDeferredForColdFloor,
      );
      const deferredKillVent =
        requestedKillVent > 0
          ? clampExpansionHeatRefund(state, requestedKillVent, curHeat + netHeat)
          : 0;
      if (deferredKillVent > 0) {
        netHeat = Math.max(0, netHeat - deferredKillVent);
        pendingKillVentRemainderScratch = Math.max(
          0,
          pendingKillVentRemainderScratch - deferredKillVent,
        );
        if (maxPerSec > 0) {
          state.cardMods.killHeatRefundBudget = Math.max(
            0,
            availableBudget - deferredKillVent,
          );
        }
      }
    }
  }
  return netHeat;
}

function beginDeferredKillVentPhase(): void {
  deferKillVentInAsherStep = true;
  pendingKillVentRemainderScratch = 0;
  pendingHeatRefundRemainderScratch = 0;
  pendingUntriggeredHeatRefundScratch = 0;
  pendingUntriggeredSalvoCooldownTicksScratch = 0;
  pendingIncomingHeatInAsherStep = 0;
}

function finishDeferredKillVentPhase(state: SimState, events: SimEvent[]): void {
  if (pendingScorchWakeDeathHeat > 0) {
    flushScorchWakeNearDeathHeat(state, events);
  }
  flushCounterSalvoKnockback(state);
  deferKillVentInAsherStep = false;
  pendingKillVentRemainderScratch = 0;
  pendingHeatRefundRemainderScratch = 0;
  pendingUntriggeredHeatRefundScratch = 0;
  pendingUntriggeredSalvoCooldownTicksScratch = 0;
  pendingIncomingHeatInAsherStep = 0;
}

function applyTurretHeatFlare(
  state: SimState,
  heatAdd: number,
  events: SimEvent[],
): void {
  if (state.hp <= 0 || state.phase === 'defeat' || isBulkheadInvulnerableExpansion(state)) {
    return;
  }
  let safeHeatAdd = sanitizeFinite(heatAdd, 0, 0, 1_000_000);
  if (safeHeatAdd <= 0) {
    return;
  }
  const turret = state.turret;
  if (turret.overheated) {
    return;
  }
  if (deferKillVentInAsherStep) {
    safeHeatAdd = consumeDeferredHeatRefundsInAsherStep(state, safeHeatAdd);
    if (safeHeatAdd <= 0) {
      return;
    }
  }
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  if (maxHeat <= 0) {
    return;
  }
  const prevHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  turret.heat = Math.min(maxHeat, prevHeat + safeHeatAdd);
  if (shouldTriggerOverheatExpansion(state, maxHeat)) {
    enterTurretOverheat(state, events);
  }
  syncTurretThrottleDerived(turret, state);
}

function applyRangedBarrageDamage(
  state: SimState,
  source: Asher,
  rawDamage: number,
  events: SimEvent[],
  projectileCount = 1,
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
): void {
  if (state.hp <= 0 || state.phase === 'defeat' || isBulkheadInvulnerableExpansion(state)) {
    return;
  }
  const safeBase = sanitizeFinite(rawDamage, 0, 0, 1_000_000);
  if (safeBase <= 0) {
    return;
  }
  const breachMult = sanitizeFinite(state.cardMods.breachDamageMultiplier, 1, 0, 100);
  const incomingMult = sanitizeFinite(state.cardMods.incomingDamageMultiplier, 1, 0, 100);
  const effectiveBreachMult = breachMult * incomingMult;
  let damage =
    effectiveBreachMult === 1 ? safeBase : round2(safeBase * effectiveBreachMult);
  if (damage <= 0) {
    return;
  }
  // Multi-bolt Boss ranged_barrage: single-hit Aegis blocks 1 bolt instead of erasing the entire salvo.
  const safeBolts = Math.max(1, Math.trunc(sanitizeFinite(projectileCount, 1, 1, 32)));
  const aegisTicks = getAegisRechargeTicks(state);
  if (safeBolts > 1 && aegisTicks > 0 && state.cardMods.aegisReady) {
    consumeAegisPlateBlock(state, aegisTicks);
    const singleBoltRaw = safeBase / safeBolts;
    const singleBoltDmg =
      effectiveBreachMult === 1 ? singleBoltRaw : round2(singleBoltRaw * effectiveBreachMult);
    damage = Math.max(0, round2(damage - singleBoltDmg));
    if (damage <= 0) {
      return;
    }
  }
  const attackResult = resolveEnemyAttackOnTurret(
    state,
    source,
    damage,
    false,
    events,
    'barrage',
    cardPoolOverride,
  );
  if (deferKillVentInAsherStep && attackResult.unspentHeatRefund > 0) {
    pendingHeatRefundRemainderScratch += attackResult.unspentHeatRefund;
  }
}

const TIDEBRINGER_SUMMON_HELPERS: TidebringerSummonHelpers = {
  beginPlacementBatch: beginPlacementGridBatch,
  recordPlacedAsher: recordPlacedAsherInGrid,
  endPlacementBatch: endPlacementGridBatch,
  findBestLateralX: findBestLateralXForPlacement,
  minClearanceToAshers: minClearanceForPlacement,
  registerAuraEmitter: registerAuraEmitterIfActive,
  onAsherRelocated: invalidateRailCorridorDrCache,
};

const TIDEBRINGER_ABILITY_CALLBACKS: TidebringerAbilityCallbacks = {
  applyTurretHeatFlare,
  applyRangedBarrageDamage,
  summonHelpers: TIDEBRINGER_SUMMON_HELPERS,
  onBossShieldBroken: handleBossTetherShieldBroken,
};

function steerAshersOutOfBossCorridor(state: SimState): void {
  if (!isStepBossCorridorActive(state)) {
    return;
  }

  const roadLeft = state.world.roadLeft;
  const roadRight = state.world.roadRight;
  const centerX = (roadLeft + roadRight) * 0.5;
  const ashers = state.ashers;

  for (let i = 0; i < ashers.length; i += 1) {
    const asher = ashers[i]!;
    if (
      asher.isBoss ||
      asher.hp <= 0 ||
      (asher.stunTicksLeft ?? 0) > 0 ||
      !(asher.vy > 0 || (asher.vy === 0 && asher.speed > 0 && (asher.stopRange ?? 0) > 0)) ||
      !(asher.y < BOSS_PARTING_MAX_Y)
    ) {
      continue;
    }
    const clearance = BOSS_CORRIDOR_HALF_WIDTH + asher.radius;
    const dx = asher.x - centerX;
    const absDx = Math.abs(dx);
    if (absDx >= clearance) {
      continue;
    }
    const dir =
      dx < 0 ? -1 : dx > 0 ? 1 : asher.id % 2 === 0 ? -1 : 1;
    const needed = clearance - absDx;
    const step = needed < BOSS_PARTING_MAX_STEP_X ? needed : BOSS_PARTING_MAX_STEP_X;
    asher.x = clampRoadX(asher.x + dir * step, asher.radius, roadLeft, roadRight);
  }
}

function isCounterSalvoTargetInRange(
  state: SimState,
  target: Asher,
  specRange: number,
): boolean {
  const pastDefenseLine = target.isBoss
    ? target.y > state.world.defenseLineY + 1e-6
    : target.y >= state.world.defenseLineY;
  if (
    target.hp <= 0 ||
    isAsherProtectedFromDamage(target, state.tick) ||
    target.y + target.radius <= TOP_ENGAGE_Y ||
    pastDefenseLine
  ) {
    return false;
  }
  if (specRange <= 0) {
    return true;
  }
  const turret = state.turret;
  return Math.hypot(target.x - turret.x, target.y - turret.y) <= specRange + 1e-6;
}

function applyCounterSalvoImpact(
  state: SimState,
  hitTarget: Asher,
  prePenaltyBaseDmg: number,
  isDirect: boolean,
  shotAngle: number,
  events: SimEvent[],
): void {
  const ctx = counterSalvoCtxScratch;
  let dmg = prePenaltyBaseDmg;
  let extraCrit = 0;

  if (isDirect) {
    if (ctx.ricochetBounces > 0) {
      dmg *= ctx.ricochetDirectMult;
    }
    dmg *= ctx.snareDirectDamageMult;
    if (
      ctx.healthyMult !== 1 &&
      hitTarget.maxHp > 0 &&
      hitTarget.hp / hitTarget.maxHp > ctx.healthyThreshold
    ) {
      dmg *= ctx.healthyMult;
    }
  }

  if (ctx.snareActive) {
    applyNonWeakeningSnare(hitTarget, ctx.snareDurationTicks, ctx.snareSlowSpeedMult);
  }

  if (ctx.longRangeActive) {
    const turret = state.turret;
    const distRoad =
      Math.hypot(hitTarget.x - turret.x, hitTarget.y - turret.y) / ROAD_TO_WORLD_SCALE;
    if (distRoad > ctx.longRangeFarThreshold) {
      dmg *= ctx.longRangeFarDamageMult;
      extraCrit += ctx.longRangeFarCritBonus;
    } else if (distRoad < ctx.longRangeNearThreshold) {
      dmg *= ctx.longRangeNearDamageMult;
    }
  }

  fillEffectiveCritStats(state);
  const critZeroedByCard =
    state.expansionMods?.hasCapacitorStrike === true ||
    (state.expansionMods?.hasWeldDroneBay === true &&
      (state.expansionMods.weldCritChanceOverride ?? 0) <= 0);
  const rawCritChance = clamp(critStatsScratch.critChance + extraCrit, 0, 1);
  const totalCritChance = critZeroedByCard
    ? 0
    : state.expansionMods?.hasTerminalExecution === true
      ? rawCritChance * 0.5
      : rawCritChance;
  const isCrit = nextFloat(state) < totalCritChance;
  if (isCrit) {
    dmg *= critStatsScratch.critMultiplier;
  }

  const app = counterSalvoDamageAppScratch;
  app.rawDamage = dmg;
  app.armorShred = ctx.activeArmorShred;
  app.hitX = hitTarget.x;
  app.hitY = hitTarget.y;
  app.angle = shotAngle;
  app.isCrit = isCrit;
  app.piercedCount = 0;
  app.cumulativePiercedCount = undefined;
  app.shrapnelDepth = undefined;
  app.fromOverheatBlast = undefined;
  app.isDot = undefined;
  app.isCounterSalvo = true;
  app.damageSource = undefined;
  app.isRicochetShot = undefined;
  app.isHighThrottleShot = undefined;
  app.armorShredMult = undefined;
  app.volleyId = undefined;
  app.critMultApplied = undefined;
  app.coldBoreShieldDamageMult = undefined;
  app.oddShieldDamageMult = undefined;
  app.coldBoreArmorShredBaked = undefined;
  applyDamageToAsher(state, hitTarget, app, events);

  if (
    hitTarget.hp > 0 &&
    ctx.counterKb > 0 &&
    !isAsherProtectedFromDamage(hitTarget, state.tick) &&
    !isHeatRangedChargingBraced(hitTarget, state.world.defenseLineY)
  ) {
    const kbResist = resolveEffectiveKnockbackResist(hitTarget);
    const effectivePush = ctx.counterKb * (1 - kbResist);
    if (effectivePush > 0) {
      let merged = false;
      for (let ki = 0; ki < counterSalvoKbCount; ki += 1) {
        const existing = counterSalvoKbScratch[ki]!;
        if (existing.asher.id === hitTarget.id) {
          existing.push += effectivePush;
          merged = true;
          break;
        }
      }
      if (!merged) {
        let entry = counterSalvoKbScratch[counterSalvoKbCount];
        if (entry === undefined) {
          entry = {
            asher: hitTarget,
            originalY: hitTarget.y,
            push: effectivePush,
          };
          counterSalvoKbScratch.push(entry);
        } else {
          entry.asher = hitTarget;
          entry.originalY = hitTarget.y;
          entry.push = effectivePush;
        }
        counterSalvoKbCount += 1;
      }
    }
  }
}

function triggerHitCounterSalvo(
  state: SimState,
  attacker: Asher,
  isMeleeBreach: boolean,
  events: SimEvent[],
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
  suppressFireStagger = false,
): number {
  if (inHitCounterSalvo || state.hp <= 0 || state.phase === 'defeat') {
    return 0;
  }
  inHitCounterSalvo = true;
  try {
    return triggerHitCounterSalvoBody(
      state,
      attacker,
      isMeleeBreach,
      events,
      cardPoolOverride,
      suppressFireStagger,
    );
  } finally {
    inHitCounterSalvo = false;
  }
}

function triggerHitCounterSalvoBody(
  state: SimState,
  attacker: Asher,
  isMeleeBreach: boolean,
  events: SimEvent[],
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
  suppressFireStagger = false,
): number {
  const cm = state.cardMods;
  const counterShots = Math.trunc(sanitizeFinite(cm.counterSalvoShots, 0, 0, 20));
  const heatRefund = sanitizeFinite(cm.counterSalvoHeatRefund, 0, 0, 1_000_000);
  const fireStaggerSec = suppressFireStagger
    ? 0
    : sanitizeFinite(cm.counterSalvoFireStaggerSec, 0, 0, 60);
  if (counterShots <= 0 && heatRefund <= 0 && fireStaggerSec <= 0) {
    return 0;
  }

  const counterCooldownSec = sanitizeFinite(cm.counterSalvoCooldownSec, 0, 0, 600);
  const curSalvoCdTicks = Math.trunc(
    sanitizeFinite(cm.counterSalvoCooldownTicks, 0, 0, 1_000_000),
  );
  if (counterCooldownSec > 0 && curSalvoCdTicks > 0) {
    return 0;
  }
  const counterDamageMult = sanitizeFinite(cm.counterSalvoDamageMult, 1, 0, 100);

  const turret = state.turret;
  const spec = turret.spec;
  const wasNotOverheated = !turret.overheated;
  let unspentHeatRefund = 0;
  let didRefundHeat = false;

  if (wasNotOverheated && heatRefund > 0) {
    const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
    const maxHeat = sanitizeFinite(
      spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    const redlinePreHeat =
      deferKillVentInAsherStep && pendingIncomingHeatInAsherStep > 0
        ? curHeat + pendingIncomingHeatInAsherStep
        : undefined;
    if (!isRedlineGovernorCoolingLocked(state, redlinePreHeat)) {
      // [R94-1] Gate immediate #15 heat refund against #07 cold-bore floor (preserving
      // unspentHeatRefund only for same-tick flares that push above cold-bore).
      const coldFloorHeat = resolveColdBoreHeatFloor(cm.coldBoreColdThreshold, maxHeat);
      const cryoFloor = resolveCryoInversionHeatFloor(state);
      const minFloor = Math.max(coldFloorHeat, cryoFloor);
      const cappedForCold =
        coldFloorHeat > 0
          ? curHeat <= coldFloorHeat
            ? 0
            : Math.min(heatRefund, Math.max(0, curHeat - coldFloorHeat))
          : heatRefund;
      const allowedRefund =
        cappedForCold > 0
          ? clampExpansionHeatRefund(state, cappedForCold, curHeat, redlinePreHeat)
          : 0;
      const nextHeat =
        minFloor > 0
          ? curHeat <= minFloor
            ? curHeat
            : Math.min(curHeat, Math.max(minFloor, curHeat - allowedRefund))
          : Math.max(0, curHeat - allowedRefund);
      const appliedRefund = Math.max(0, curHeat - nextHeat);
      unspentHeatRefund = Math.max(0, heatRefund - appliedRefund);
      if (appliedRefund > 0) {
        turret.heat = nextHeat;
        syncTurretThrottleDerived(turret, state);
        didRefundHeat = true;
      }
    }
  }

  let firedCounterShot = false;
  if (counterShots > 0) {
    const specRange = sanitizeFinite(spec.range ?? 0, 0, 0, 100_000);

    let target: Asher | null = null;
    const attackerStillOnField =
      (!isMeleeBreach || attacker.isBoss) &&
      attacker.selfDestructOnAttack !== true &&
      attacker.hp > 0;
    if (attackerStillOnField) {
      if (isCounterSalvoTargetInRange(state, attacker, specRange)) {
        target = attacker;
      }
    } else {
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const cand = state.ashers[i]!;
        if (cand.id === attacker.id || !isCounterSalvoTargetInRange(state, cand, specRange)) {
          continue;
        }
        const dx = cand.x - turret.x;
        const dy = cand.y - turret.y;
        const distSq = dx * dx + dy * dy;
        if (
          distSq < bestDistSq ||
          (distSq === bestDistSq && target !== null && cand.id < target.id)
        ) {
          bestDistSq = distSq;
          target = cand;
        }
      }
    }

    if (target !== null) {
      const activeDamageMult = 1 + sanitizeFinite(cm.activeTideDamageBonus, 0, 0, 100);
      const tuningDamageMult = 1 + sanitizeFinite(cm.tuningDamageBonus, 0, 0, 100);
      const activeArmorShred = clamp(
        sanitizeFinite(cm.baseArmorShred, 0, 0, 1) +
          sanitizeFinite(cm.activeTideArmorShredBonus, 0, 0, 1),
        0,
        1,
      );
      const ricochetBounces = Math.max(
        0,
        Math.trunc(sanitizeFinite(cm.ricochetBounces, 0, 0, 100)),
      );
      const ricochetDirectMult = sanitizeFinite(cm.ricochetDirectDamageMult, 1, 0, 100);
      const ricochetBouncedMult = sanitizeFinite(cm.ricochetBouncedDamageMult, 1, 0, 100);
      const ricochetWorldRadius =
        sanitizeFinite(cm.ricochetSearchRadius, 0, 0, 10_000) * RICOCHET_SEARCH_SCALE;
      const ricochetMaxDistSq = ricochetWorldRadius * ricochetWorldRadius;

      const snareDirectDamageMult = sanitizeFinite(cm.snareDirectDamageMult, 1, 0, 100);
      const snareSlowSpeedMult = clamp(
        sanitizeFinite(cm.snareSlowSpeedMult, 1, 0.01, 1),
        0.01,
        1,
      );
      const snareDurationTicks = Math.max(
        0,
        Math.round(sanitizeFinite(cm.snareDurationSec, 0, 0, 1_000) * TICK_RATE),
      );
      const snareActive = snareDurationTicks > 0 && snareSlowSpeedMult < 1;
      const snareKnockbackMult =
    sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100) * getGlobalKnockbackMultExpansion(state);

      const healthyThreshold = clamp(
        sanitizeFinite(cm.corpseHealthyThreshold, 1, 0, 1),
        0,
        1,
      );
      const healthyMult = sanitizeFinite(cm.corpseHealthyDamageMult, 1, 0, 100);

      const longRangeFarThreshold = sanitizeFinite(cm.longRangeFarThreshold, 0, 0, 10_000);
      const longRangeFarDamageMult = sanitizeFinite(cm.longRangeFarDamageMult, 1, 0, 100);
      const longRangeFarCritBonus = clamp(
        sanitizeFinite(cm.longRangeFarCritBonus, 0, 0, 1),
        0,
        1,
      );
      const longRangeNearThreshold = sanitizeFinite(cm.longRangeNearThreshold, 0, 0, 10_000);
      const longRangeNearDamageMult = sanitizeFinite(cm.longRangeNearDamageMult, 1, 0, 100);
      const longRangeActive =
        longRangeFarDamageMult !== 1 ||
        longRangeFarCritBonus > 0 ||
        longRangeNearDamageMult !== 1;

      const specOptimalRange = sanitizeFinite(spec.optimalRangeMax ?? 0, 0, 0, 100_000);
      const specFarMult = sanitizeFinite(spec.farRangeDamageMult ?? 1, 1, 0, 10);
      const splitMods = computeSplitProjectileMods(state, cardPoolOverride);
      const counterKb =
        sanitizeFinite(spec.knockback ?? 0, 0, 0, 10_000) *
        splitMods.damageMult *
        snareKnockbackMult;

      const ctx = counterSalvoCtxScratch;
      ctx.activeArmorShred = activeArmorShred;
      ctx.ricochetBounces = ricochetBounces;
      ctx.ricochetDirectMult = ricochetDirectMult;
      ctx.snareDirectDamageMult = snareDirectDamageMult;
      ctx.snareSlowSpeedMult = snareSlowSpeedMult;
      ctx.snareDurationTicks = snareDurationTicks;
      ctx.snareActive = snareActive;
      ctx.healthyThreshold = healthyThreshold;
      ctx.healthyMult = healthyMult;
      ctx.longRangeFarThreshold = longRangeFarThreshold;
      ctx.longRangeFarDamageMult = longRangeFarDamageMult;
      ctx.longRangeFarCritBonus = longRangeFarCritBonus;
      ctx.longRangeNearThreshold = longRangeNearThreshold;
      ctx.longRangeNearDamageMult = longRangeNearDamageMult;
      ctx.longRangeActive = longRangeActive;
      ctx.counterKb = counterKb;

      const acquiredAuras = collectActiveAuraEmitters(state);
      try {
        for (let cs = 0; cs < counterShots; cs += 1) {
          if (target.hp <= 0 || isAsherProtectedFromDamage(target, state.tick)) {
            break;
          }
          firedCounterShot = true;
          // Counter shot counts as firing and resets hold-fire field repair timer & empower hold state
          state.tideState.hasFiredInTide = true;
          cm.fieldRepairHoldTicks = 0;
          clearFieldRepairHoldEmpowerArmed(cm);

          const dx = target.x - turret.x;
          const dy = target.y - turret.y;
          const dist = Math.hypot(dx, dy);
          let distMult = 1;
          if (
            specRange > 0 &&
            specFarMult < 1 &&
            specOptimalRange < specRange &&
            dist > specOptimalRange
          ) {
            const span = specRange - specOptimalRange;
            const t = span > 0 ? clamp((dist - specOptimalRange) / span, 0, 1) : 1;
            distMult = 1 - t * (1 - specFarMult);
          }
          const counterBaseDmg =
            sanitizeFinite(spec.damage, DEFAULT_TURRET_SPEC.damage, 0, 1_000_000_000) *
            tuningDamageMult *
            distMult *
            activeDamageMult *
            counterDamageMult;
          const shotAngle = dist > 1e-6 ? Math.atan2(dy, dx) : -Math.PI / 2;

          applyCounterSalvoImpact(state, target, counterBaseDmg, true, shotAngle, events);

          if (ricochetBounces > 0 && ricochetWorldRadius > 0) {
            clearScratchArray(counterSalvoVisitedScratch);
            counterSalvoVisitedScratch.push(target.id);
            let curSource = target;
            for (let hop = 0; hop < ricochetBounces; hop += 1) {
              let nextTarget: Asher | null = null;
              let bestDistSq = Number.POSITIVE_INFINITY;
              for (let ai = 0; ai < state.ashers.length; ai += 1) {
                const other = state.ashers[ai]!;
                const otherPastDefenseLine = other.isBoss
                  ? other.y > state.world.defenseLineY + 1e-6
                  : other.y >= state.world.defenseLineY;
                if (
                  other.hp <= 0 ||
                  isAsherProtectedFromDamage(other, state.tick) ||
                  other.y + other.radius <= TOP_ENGAGE_Y ||
                  otherPastDefenseLine ||
                  hasHitId(counterSalvoVisitedScratch, other.id)
                ) {
                  continue;
                }
                const rdx = other.x - curSource.x;
                const rdy = other.y - curSource.y;
                const rDistSq = rdx * rdx + rdy * rdy;
                if (rDistSq <= ricochetMaxDistSq) {
                  if (
                    rDistSq < bestDistSq ||
                    (rDistSq === bestDistSq && nextTarget !== null && other.id < nextTarget.id)
                  ) {
                    bestDistSq = rDistSq;
                    nextTarget = other;
                  }
                }
              }
              if (nextTarget === null) {
                break;
              }
              counterSalvoVisitedScratch.push(nextTarget.id);
              const bdx = nextTarget.x - curSource.x;
              const bdy = nextTarget.y - curSource.y;
              const bounceAngle =
                bdx * bdx + bdy * bdy > 1e-9 ? Math.atan2(bdy, bdx) : shotAngle;
              applyCounterSalvoImpact(
                state,
                nextTarget,
                counterBaseDmg * ricochetBouncedMult,
                false,
                bounceAngle,
                events,
              );
              curSource = nextTarget;
            }
          }
        }
      } finally {
        clearScratchArray(counterSalvoVisitedScratch);
        releaseActiveAuraEmitters(acquiredAuras);
      }
    }
  }

  let didApplyFireStagger = false;
  if (wasNotOverheated && fireStaggerSec > 0 && (firedCounterShot || counterShots <= 0)) {
    const tierSpec = getThrottleTierSpec(turret.throttleTier);
    const baseFireRate = sanitizeFinite(
      spec.fireRate,
      DEFAULT_TURRET_SPEC.fireRate,
      0.01,
      1_000,
    );
    const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
    const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
    const missingTenPct = clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10);
    const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
    const tierFireRateMultNow = computeExpansionThrottleFireRateMult(
      state,
      turret.throttleTier,
      tierSpec.fireRateMult,
    );
    const effectiveFireRateNow = sanitizeFinite(
      baseFireRate *
        tierFireRateMultNow *
        tuningFireRateMult *
        computeCombinedCardFireRateMultExpansion(state, missingTenPct),
      baseFireRate,
      0.01,
      1_000,
    );
    const currentShotInterval = 1 / Math.max(0.05, effectiveFireRateNow);
    const staggerCap = currentShotInterval + fireStaggerSec;
    const curCd = sanitizeFinite(turret.fireCooldown, 0, 0, 1_000);
    const nextCd = Math.min(Math.max(curCd, staggerCap), curCd + fireStaggerSec);
    if (nextCd > curCd) {
      turret.fireCooldown = nextCd;
      didApplyFireStagger = true;
    }
  }
  const triggered = firedCounterShot || didRefundHeat || didApplyFireStagger;
  if (!triggered) {
    if (deferKillVentInAsherStep && wasNotOverheated && unspentHeatRefund > 0) {
      if (counterCooldownSec > 0) {
        pendingUntriggeredHeatRefundScratch = Math.max(
          pendingUntriggeredHeatRefundScratch,
          unspentHeatRefund,
        );
        pendingUntriggeredSalvoCooldownTicksScratch = Math.max(
          1,
          Math.round(counterCooldownSec * TICK_RATE),
        );
      } else {
        pendingUntriggeredHeatRefundScratch += unspentHeatRefund;
        pendingUntriggeredSalvoCooldownTicksScratch = 0;
      }
    }
    return 0;
  }
  pendingUntriggeredHeatRefundScratch = 0;
  pendingUntriggeredSalvoCooldownTicksScratch = 0;
  if (counterCooldownSec > 0) {
    cm.counterSalvoCooldownTicks = Math.max(1, Math.round(counterCooldownSec * TICK_RATE));
  }
  return unspentHeatRefund;
}

interface MutableTurretHitEvent {
  readonly type: 'turret_hit';
  readonly tick: number;
  readonly targetId: number;
  readonly damage: number;
  readonly remainingHp: number;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly attackKind?: 'breach' | 'melee' | 'spit' | 'barrage';
  readonly isSelfBurn?: boolean;
  readonly blockedByAegis?: boolean;
  appliedHeat?: number;
}

const pendingHeatHitEventsScratch: MutableTurretHitEvent[] = [];
const pendingHeatHitRawScratch: number[] = [];
let pendingHeatHitCount = 0;

const enemyAttackResultScratch: {
  blockedByAegis: boolean;
  blockedByInvuln: boolean;
  appliedDamage: number;
  hullDamaged: boolean;
  countedBreach: boolean;
  unspentHeatRefund: number;
  emittedHitEvent: MutableTurretHitEvent | null;
} = {
  blockedByAegis: false,
  blockedByInvuln: false,
  appliedDamage: 0,
  hullDamaged: false,
  countedBreach: false,
  unspentHeatRefund: 0,
  emittedHitEvent: null,
};

function resolveEnemyAttackOnTurret(
  state: SimState,
  attacker: Asher,
  rawDamage: number,
  isMeleeBreach: boolean,
  events: SimEvent[],
  attackKind?: 'breach' | 'melee' | 'spit' | 'barrage',
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
  suppressBreachCount = false,
  suppressUnshieldedMult = false,
  incomingHeatOnHit = 0,
): {
  readonly blockedByAegis: boolean;
  readonly blockedByInvuln: boolean;
  readonly appliedDamage: number;
  readonly hullDamaged: boolean;
  readonly countedBreach: boolean;
  readonly unspentHeatRefund: number;
  readonly emittedHitEvent: MutableTurretHitEvent | null;
} {
  const out = enemyAttackResultScratch;
  out.emittedHitEvent = null;
  if (state.hp <= 0 || state.phase === 'defeat') {
    out.blockedByAegis = false;
    out.blockedByInvuln = false;
    out.appliedDamage = 0;
    out.hullDamaged = false;
    out.countedBreach = false;
    out.unspentHeatRefund = 0;
    return out;
  }
  if (isBulkheadInvulnerableExpansion(state)) {
    // Emit blockedByAegis deflect cue for #10 self-destruct breaches, #8 scorch-hexer spits,
    // and scorch-wake elite breaches (matching #14 Aegis feedback while preserving zero-event baseline).
    if (
      attacker.selfDestructOnAttack === true ||
      attacker.isVolatileAshfall === true ||
      (attackKind === 'spit' && attacker.kind === 'scorch-hexer') ||
      (isMeleeBreach && !attacker.isBoss && attacker.eliteAffix === 'scorch-wake')
    ) {
      const bulkheadEv: MutableTurretHitEvent = {
        type: 'turret_hit',
        tick: state.tick,
        targetId: attacker.id,
        damage: 0,
        remainingHp: state.hp,
        sourceX: attacker.x,
        sourceY: attacker.y,
        ...(attackKind !== undefined ? { attackKind } : {}),
        blockedByAegis: true,
        appliedHeat: 0,
      };
      events.push(bulkheadEv as TurretHitEvent);
      out.emittedHitEvent = bulkheadEv;
    }
    out.blockedByAegis = true;
    out.blockedByInvuln = true;
    out.appliedDamage = 0;
    out.hullDamaged = false;
    out.countedBreach = false;
    out.unspentHeatRefund = 0;
    return out;
  }

  const cm = state.cardMods;
  const aegisTicks = getAegisRechargeTicks(state);
  const isMeleeAttack = attackKind === 'melee' || attackKind === 'breach' || (attackKind === undefined && isMeleeBreach);
  const isRangedAttack = attackKind === 'spit' || attackKind === 'barrage';
  let safeRawDamage = sanitizeFinite(rawDamage, 0, 0, 1_000_000_000);
  if (safeRawDamage > 0 && isRangedAttack) {
    const trenchRangedMult = getTrenchBaffleIncomingMultExpansion(state, false, true);
    if (trenchRangedMult !== 1) safeRawDamage = round2(safeRawDamage * trenchRangedMult);
  }

  if (safeRawDamage > 0 && aegisTicks > 0 && cm.aegisReady) {
    consumeAegisPlateBlock(state, aegisTicks);
    // Emit blockedByAegis event for self-destruct breaches (#10) and #8 scorch-hexer ranged spits
    // (preserving the ember-spitter zero-event invariant in rule-cards-batch2.test.ts).
    if (
      attacker.selfDestructOnAttack === true ||
      attacker.isVolatileAshfall === true ||
      (attackKind === 'spit' && attacker.kind === 'scorch-hexer') ||
      (isMeleeBreach && !attacker.isBoss && attacker.eliteAffix === 'scorch-wake')
    ) {
      const aegisEv: MutableTurretHitEvent = {
        type: 'turret_hit',
        tick: state.tick,
        targetId: attacker.id,
        damage: 0,
        remainingHp: state.hp,
        sourceX: attacker.x,
        sourceY: attacker.y,
        ...(attackKind !== undefined ? { attackKind } : {}),
        blockedByAegis: true,
        appliedHeat: 0,
      };
      events.push(aegisEv as TurretHitEvent);
      out.emittedHitEvent = aegisEv;
    }
    out.blockedByAegis = true;
    out.blockedByInvuln = false;
    out.appliedDamage = 0;
    out.hullDamaged = false;
    out.countedBreach = false;
    out.unspentHeatRefund = 0;
    return out;
  }

  if (safeRawDamage > 0 && aegisTicks > 0) {
    cm.aegisCooldownTicks = aegisTicks;
    resetAegisKillCutUsedTicks(cm);
  }

  // [R170-6 & BL R2 #1] Only after clearing bulkhead-invuln & #13 Aegis Plate blocks
  // (where Aegis nullifies this attack's heatOnHit), fold incomingHeatOnHit into
  // pendingIncomingHeatInAsherStep so barrier-absorb / trench-baffle / #15 / #02 / #48 / #20
  // cannot vent pre-flare to dodge #22 Redline.
  const prevPendingIncomingHeat = pendingIncomingHeatInAsherStep;
  const safeIncomingHeat =
    deferKillVentInAsherStep && Number.isFinite(incomingHeatOnHit) && incomingHeatOnHit > 0
      ? incomingHeatOnHit
      : 0;
  if (safeIncomingHeat > 0) {
    pendingIncomingHeatInAsherStep = prevPendingIncomingHeat + safeIncomingHeat;
  }
  try {
  let remainingDmg = safeRawDamage;
  let prevBarrier = 0;
  let barrierAbsorbed = 0;
  if (remainingDmg > 0 && cm.ventBarrierHp > 0) {
    prevBarrier = sanitizeFinite(cm.ventBarrierHp, 0, 0, 1_000_000_000);
    barrierAbsorbed = Math.min(prevBarrier, remainingDmg);
    cm.ventBarrierHp = Math.max(0, round2(prevBarrier - barrierAbsorbed));
    remainingDmg = Math.max(0, round2(remainingDmg - barrierAbsorbed));
  }
  if (remainingDmg > 0 && prevBarrier <= 0 && !suppressUnshieldedMult) {
    const unshieldedMult = getUnshieldedIncomingDamageMultExpansion(state);
    if (unshieldedMult !== 1) {
      remainingDmg = round2(remainingDmg * unshieldedMult);
    }
  }
  if (remainingDmg > 0 && isMeleeAttack) {
    const trenchMeleeMult = getTrenchBaffleIncomingMultExpansion(state, true, false);
    if (trenchMeleeMult !== 1) {
      remainingDmg = round2(remainingDmg * trenchMeleeMult);
    }
  }

  const totalAppliedDmg = round2(barrierAbsorbed + remainingDmg);
  let hullDamaged = false;
  let countedBreach = false;
  let bulkheadSavedHit = false;
  if (remainingDmg > 0) {
    const hpBefore = sanitizeFinite(state.hp, 0, 0, 1_000_000_000);
    const preClampIncomingDmg = remainingDmg;
    const candidateHp = normalizeHp(hpBefore - remainingDmg, state.maxHp);
    if (candidateHp <= 0 && tryTriggerEmergencyBulkheadExpansion(state, events)) {
      bulkheadSavedHit = true;
      const realizedLoss = Math.max(0, round2(hpBefore - state.hp));
      remainingDmg = realizedLoss;
      if (!suppressBreachCount) {
        state.tideState.breachedInTide += 1;
        countedBreach = true;
      }
      const prevHullLoss = sanitizeFinite(state.tideState.hullLossInTide ?? 0, 0, 0, 1_000_000_000);
      const safeMaxHpForLoss = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
      const bulkheadMinLossRatio = clamp(
        sanitizeFinite(state.expansionMods?.bulkheadMinHullLossRatio ?? 0.1, 0.1, 0, 1),
        0,
        1,
      );
      state.tideState.hullLossInTide = round2(
        Math.max(prevHullLoss + preClampIncomingDmg, safeMaxHpForLoss * bulkheadMinLossRatio),
      );
      hullDamaged = true;
    } else {
      state.hp = candidateHp;
      if (!suppressBreachCount) {
        state.tideState.breachedInTide += 1;
        countedBreach = true;
      }
      const prevHullLoss = sanitizeFinite(
        state.tideState.hullLossInTide ?? 0,
        0,
        0,
        1_000_000_000,
      );
      state.tideState.hullLossInTide = round2(prevHullLoss + remainingDmg);
      hullDamaged = true;
    }
  } else if (safeRawDamage === 0 && isMeleeBreach) {
    if (!suppressBreachCount) {
      state.tideState.breachedInTide += 1;
      countedBreach = true;
    }
  }

  let emittedHitEvent: MutableTurretHitEvent | null = null;
  if (
    remainingDmg > 0 ||
    barrierAbsorbed > 0 ||
    bulkheadSavedHit ||
    (safeRawDamage === 0 && isMeleeBreach) ||
    attacker.selfDestructOnAttack === true ||
    (attacker.turretHeatOnHit ?? 0) > 0 ||
    (isMeleeBreach && !attacker.isBoss && attacker.eliteAffix === 'scorch-wake') ||
    attackKind === 'spit'
  ) {
    const hitEv: MutableTurretHitEvent = {
      type: 'turret_hit',
      tick: state.tick,
      targetId: attacker.id,
      damage: remainingDmg,
      remainingHp: state.hp,
      sourceX: attacker.x,
      sourceY: attacker.y,
      ...(attackKind !== undefined ? { attackKind } : {}),
    };
    events.push(hitEv as TurretHitEvent);
    emittedHitEvent = hitEv;
    out.emittedHitEvent = hitEv;
  }

  if (barrierAbsorbed > 0 && state.hp > 0) {
    const acquiredBarrierAuras = state.ashers.length > 0 ? collectActiveAuraEmitters(state) : false;
    try {
      onBarrierAbsorbedExpansion(
        state,
        barrierAbsorbed,
        prevBarrier,
        cm.ventBarrierHp,
        events,
        DEFAULT_EXPANSION_CALLBACKS,
      );
    } finally {
      releaseActiveAuraEmitters(acquiredBarrierAuras);
    }
  }

  if ((remainingDmg > 0 || barrierAbsorbed > 0 || bulkheadSavedHit) && state.hp > 0 && isMeleeAttack && state.expansionMods?.hasTrenchBaffle === true) {
    const acquiredTrenchAuras = state.ashers.length > 0 ? collectActiveAuraEmitters(state) : false;
    try { triggerTrenchBaffleSpikesExpansion(state, events, DEFAULT_EXPANSION_CALLBACKS, attacker.x); } finally { releaseActiveAuraEmitters(acquiredTrenchAuras); }
  }

  let unspentHeatRefund = 0;
  if (hullDamaged && state.hp > 0) {
    unspentHeatRefund = triggerHitCounterSalvo(
      state,
      attacker,
      isMeleeBreach,
      events,
      cardPoolOverride,
      bulkheadSavedHit,
    );
  }

  out.blockedByAegis = false;
  out.blockedByInvuln = false;
  out.appliedDamage = totalAppliedDmg;
  out.hullDamaged = hullDamaged;
  out.countedBreach = countedBreach;
  out.unspentHeatRefund = unspentHeatRefund;
  out.emittedHitEvent = emittedHitEvent;
  return out;
  } finally {
    pendingIncomingHeatInAsherStep = prevPendingIncomingHeat;
  }
}

// Zero-GC Y-band spatial bucket scratch buffers for dampClosingVacuumPullOverlap (AUD3-C3-01)
const VAC_YBAND_SIZE = 32;
const VAC_YBAND_INV_SIZE = 1 / VAC_YBAND_SIZE;
const VAC_YBAND_ORIGIN_Y = -128;
const VAC_YBAND_COUNT = 40;
const vacYBandHead = new Int32Array(VAC_YBAND_COUNT);
let vacYBandNext = new Int32Array(512);
let vacNonBossIdxScratch = new Int32Array(512);
let vacPulledIdxScratch = new Int32Array(512);
let vacBossIdxScratch = new Int32Array(32);
let vacRawXScratch = new Float64Array(512);
let vacYScratch = new Float64Array(512);
let vacRScratch = new Float64Array(512);

function ensureVacScratchCapacity(size: number): void {
  if (size <= vacYBandNext.length) {
    return;
  }
  let cap = vacYBandNext.length;
  while (cap < size) {
    cap *= 2;
  }
  vacYBandNext = new Int32Array(cap);
  vacNonBossIdxScratch = new Int32Array(cap);
  vacPulledIdxScratch = new Int32Array(cap);
  vacRawXScratch = new Float64Array(cap);
  vacYScratch = new Float64Array(cap);
  vacRScratch = new Float64Array(cap);
}

function ensureVacBossCapacity(count: number): void {
  if (count <= vacBossIdxScratch.length) {
    return;
  }
  let cap = vacBossIdxScratch.length;
  while (cap < count) {
    cap *= 2;
  }
  const next = new Int32Array(cap);
  next.set(vacBossIdxScratch);
  vacBossIdxScratch = next;
}

function vacYBandIdx(y: number): number {
  const b = Math.floor((y - VAC_YBAND_ORIGIN_Y) * VAC_YBAND_INV_SIZE);
  if (!(b > 0)) {
    return 0;
  }
  return b >= VAC_YBAND_COUNT ? VAC_YBAND_COUNT - 1 : b;
}

/**
 * Guard against #30 Vacuum Slipstream lanes compressing already-packed units deeper into
 * horizontal overlap (< ASHER_SEPARATION_RATIO * sumR = 0.98 * sumR) on consecutive ticks,
 * which otherwise traps dense columns or Boss flanks in a horizontal pinch deadlock
 * (pull in -> separate out -> brake to dy=0).
 * Uses a zero-GC Y-band spatial bucket index for alive non-boss units and a compact list for
 * live Bosses (treated as immovable obstacles with bClosing=false; Boss movement itself is
 * never damped). Pull in open space, pull away from crowded neighbors, and opposite-direction
 * separation from identical X (|signedPreDx| <= 1e-6) stay 100% full strength.
 */
function hasActiveGravityBarricade(state: SimState): boolean {
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return false;
  }
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (d.kind === 'gravity_barricade' && Number.isFinite(d.hp) && d.hp > 0) {
      return true;
    }
  }
  return false;
}

function dampClosingVacuumPullOverlap(
  state: SimState,
  preMoveX: Float64Array,
): void {
  const lanes = state.vacuumLanes;
  const hasVacuum = Array.isArray(lanes) && lanes.length > 0;
  const hasBarricade =
    state.expansionMods?.hasGravityBarricadeRig === true &&
    hasActiveGravityBarricade(state);
  if (!hasVacuum && !hasBarricade) {
    return;
  }
  const ashers = state.ashers;
  const n = ashers.length;
  if (n < 2) {
    return;
  }
  ensureVacScratchCapacity(n);

  let nonBossCount = 0;
  let pulledCount = 0;
  let bossCount = 0;
  let maxNonBossR = 0;
  for (let i = 0; i < n; i += 1) {
    const a = ashers[i]!;
    if (a.hp <= 0) {
      continue;
    }
    const rawX = a.x;
    const ar = a.radius;
    vacRawXScratch[i] = rawX;
    vacYScratch[i] = a.y;
    vacRScratch[i] = ar;
    if (a.isBoss) {
      if (bossCount >= vacBossIdxScratch.length) {
        ensureVacBossCapacity(bossCount + 1);
      }
      vacBossIdxScratch[bossCount] = i;
      bossCount += 1;
    } else {
      vacNonBossIdxScratch[nonBossCount] = i;
      nonBossCount += 1;
      if (ar > maxNonBossR) {
        maxNonBossR = ar;
      }
      if (Math.abs(rawX - preMoveX[i]!) > 1e-6) {
        vacPulledIdxScratch[pulledCount] = i;
        pulledCount += 1;
      }
    }
  }
  if (pulledCount === 0 || (nonBossCount < 2 && bossCount === 0)) {
    return;
  }

  if (nonBossCount > 1) {
    vacYBandHead.fill(-1);
    for (let k = nonBossCount - 1; k >= 0; k -= 1) {
      const idx = vacNonBossIdxScratch[k]!;
      const band = vacYBandIdx(vacYScratch[idx]!);
      vacYBandNext[idx] = vacYBandHead[band]!;
      vacYBandHead[band] = idx;
    }
  }

  const { roadLeft, roadRight } = state.world;
  for (let pi = 0; pi < pulledCount; pi += 1) {
    const i = vacPulledIdxScratch[pi]!;
    const preAx = preMoveX[i]!;
    const vacDx = vacRawXScratch[i]! - preAx;
    const absVac = Math.abs(vacDx);
    const dir = vacDx > 0 ? 1 : -1;
    const ay = vacYScratch[i]!;
    const ar = vacRScratch[i]!;
    let allowedStep = absVac;

    // 1. Live Bosses act as immovable obstacles (bClosing = false; never damp Boss itself)
    for (let bk = 0; bk < bossCount; bk += 1) {
      const j = vacBossIdxScratch[bk]!;
      const targetDist = (ar + vacRScratch[j]!) * ASHER_SEPARATION_RATIO;
      const dy = vacYScratch[j]! - ay;
      if (!(dy > -targetDist && dy < targetDist)) {
        continue;
      }
      const signedPreDx = (vacRawXScratch[j]! - preAx) * dir;
      if (signedPreDx < -1e-6 || signedPreDx >= targetDist + allowedStep + 1e-9) {
        continue;
      }
      const remSq = targetDist * targetDist - dy * dy;
      if (signedPreDx <= 0 || signedPreDx * signedPreDx <= remSq) {
        allowedStep = 0;
        break;
      }
      const avail = signedPreDx - Math.sqrt(remSq > 0 ? remSq : 0);
      if (avail <= 0) {
        allowedStep = 0;
        break;
      }
      if (avail < allowedStep) {
        allowedStep = avail;
      }
    }

    // 2. Non-boss neighbors restricted strictly to Y bands overlapping [ay - queryRange, ay + queryRange]
    if (allowedStep > 0 && nonBossCount > 1) {
      const queryRange = (ar + maxNonBossR) * ASHER_SEPARATION_RATIO;
      const bMin = vacYBandIdx(ay - queryRange);
      const bMax = vacYBandIdx(ay + queryRange);
      for (let band = bMin; band <= bMax && allowedStep > 0; band += 1) {
        for (let j = vacYBandHead[band]!; j !== -1; j = vacYBandNext[j]!) {
          if (j === i) {
            continue;
          }
          const targetDist = (ar + vacRScratch[j]!) * ASHER_SEPARATION_RATIO;
          const dy = vacYScratch[j]! - ay;
          if (!(dy > -targetDist && dy < targetDist)) {
            continue;
          }
          const preBx = preMoveX[j]!;
          const signedPreDx = (preBx - preAx) * dir;
          if (signedPreDx < -1e-6 || signedPreDx >= targetDist + allowedStep * 2 + 1e-9) {
            continue;
          }
          const bVacDx = vacRawXScratch[j]! - preBx;
          const bOpposite = bVacDx * dir < -1e-6;
          // Two non-boss units at the same X pulled in opposite directions separate cleanly instead of pinning
          if (signedPreDx <= 1e-6 && bOpposite) {
            continue;
          }
          if (!bOpposite && signedPreDx >= targetDist + allowedStep + 1e-9) {
            continue;
          }
          const remSq = targetDist * targetDist - dy * dy;
          if (signedPreDx <= 0 || signedPreDx * signedPreDx <= remSq) {
            allowedStep = 0;
            break;
          }
          const avail = signedPreDx - Math.sqrt(remSq > 0 ? remSq : 0);
          if (avail <= 0) {
            allowedStep = 0;
            break;
          }
          const cap = bOpposite ? avail * 0.5 : avail;
          if (cap < allowedStep) {
            allowedStep = cap;
          }
        }
      }
    }

    if (allowedStep < absVac) {
      const minX = roadLeft + ar;
      const maxX = roadRight - ar;
      const nextX =
        minX > maxX
          ? (roadLeft + roadRight) * 0.5
          : clamp(preAx + dir * allowedStep, minX, maxX);
      if (nextX !== ashers[i]!.x) {
        ashers[i]!.x = nextX;
        invalidateRailCorridorDrCache();
      }
    }
  }
}

function stepAshersAndBreaches(
  state: SimState,
  events: SimEvent[],
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
): void {
  if (state.phase !== 'combat') {
    return;
  }

  resetCounterSalvoKbScratch();
  deferKillVentInAsherStep = true;
  pendingKillVentRemainderScratch = 0;
  pendingHeatRefundRemainderScratch = 0;
  pendingUntriggeredHeatRefundScratch = 0;
  pendingUntriggeredSalvoCooldownTicksScratch = 0;
  pendingIncomingHeatInAsherStep = 0;
  pendingHeatHitCount = 0;
  try {
    if (hasLiveTidebringerInStep(state)) {
      stepTidebringerAbilities(
        state,
        events,
        TIDEBRINGER_ABILITY_CALLBACKS,
        stepRuleBossesState === state ? stepRuleBossesScratch : undefined,
        cardPoolOverride,
      );
    }

    if (state.phase === 'combat' && state.hp > 0) {
      const breachMult = sanitizeFinite(state.cardMods.breachDamageMultiplier, 1, 0, 100);
      const incomingMult = sanitizeFinite(state.cardMods.incomingDamageMultiplier, 1, 0, 100);
      const effectiveBreachMult = breachMult * incomingMult;
      const ashers = state.ashers;
      const asherLen = ashers.length;
      ensureGridCapacity(asherLen);
      let pendingHeatOnHit = 0;
      const lawNonBossSpeedMult = resolveLawNonBossSpeedMult(state);
      const kilnNonBossSpeedMult =
        state.expansionMods?.hasKilnDraftBellows === true
          ? getKilnDraftNonBossSpeedMultExpansion(state)
          : 1;

      const hasStepBoss = stepRuleBossesState !== state || stepBossesScratch.length > 0;
      let anyDeadInAsherStep = false;

      for (let i = 0; i < asherLen; i += 1) {
        const asher = ashers[i]!;
        if (asher.hp <= 0) {
          anyDeadInAsherStep = true;
          continue;
        }
        const isBoss = hasStepBoss && asher.isBoss;
        maybeTriggerAsherEnrage(asher);
        const snareMult = computeEffectiveSnareMult(asher);
        const pounceSpeedMult = computeFlareSkitterPounceSpeedMult(asher, state.world.defenseLineY);
        const effectiveMoveMult = isBoss
          ? snareMult
          : snareMult * lawNonBossSpeedMult * kilnNonBossSpeedMult * pounceSpeedMult;
        const snareTicks = Math.max(
          0,
          Math.trunc(sanitizeFinite(asher.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
        );
        if (snareTicks > 0) {
          const nextSnareTicks = snareTicks - 1;
          asher.snareTicksLeft = nextSnareTicks;
          if (nextSnareTicks <= 0) {
            asher.snareTicksLeft = 0;
            asher.snareSpeedMult = 1;
          }
        }
        let preY = asher.y;

        if (
          (asher.phaseTransitionTicks ?? 0) > 0 ||
          (asher.chargeInterruptStaggerTicks ?? 0) > 0 ||
          (!isBoss && (asher.stunTicksLeft ?? 0) > 0)
        ) {
          asher.vx = 0;
          asher.vy = 0;
          if (
            !isBoss &&
            asher.tidebringerId === undefined &&
            (asher.stunTicksLeft ?? 0) > 0 &&
            (asher.turretHeatOnHit ?? 0) > 0 &&
            (asher.rangedAttackIntervalTicks ?? 0) > 0
          ) {
            asher.rangedCooldownTicks = clampRangedReentryCooldown(
              asher.rangedCooldownTicks ?? asher.rangedAttackIntervalTicks!,
              asher.rangedAttackIntervalTicks!,
            );
          }
        } else if (isBoss && isBossEntering(asher)) {
          const bossEngageY = getBossEngageY(asher);
          const safeBossSpeed = sanitizeFinite(asher.speed, 0, 0, 5_000);
          const entranceVy =
            safeBossSpeed > 0 || asher.tidebringerId !== undefined
              ? Math.max(MIN_BOSS_ENTRANCE_SPEED, safeBossSpeed * BOSS_ENTRANCE_SPEED_MULT)
              : 0;
          asher.vx = 0;
          if (entranceVy <= 0) {
            asher.vy = 0;
          } else {
            const entranceStep = entranceVy * FIXED_DT;
            const combatStep = Math.min(
              entranceStep,
              Math.max(MIN_MOVING_ASHER_SPEED, safeBossSpeed) * FIXED_DT,
            );
            const nextCombatY = asher.y + combatStep;
            const nextEntranceY = asher.y + entranceStep;
            if (nextCombatY >= bossEngageY) {
              asher.y = bossEngageY;
              asher.vy = safeBossSpeed;
              preY = bossEngageY;
              recordPendingBossArrivalId(asher.id);
            } else if (nextEntranceY >= bossEngageY) {
              // Smooth deceleration into bossEngageY so the final arrival step never exceeds 1.0x combat speed
              asher.vy = entranceVy;
              asher.y = nextCombatY;
            } else {
              asher.vy = entranceVy;
              asher.y = nextEntranceY;
            }
          }
        } else if ((asher.stopRange ?? 0) > 0) {
          const stopY = state.world.defenseLineY - asher.stopRange!;
          if (asher.y >= stopY - SCORCH_HEXER_STOP_TOLERANCE_PX) {
            asher.vy = 0;
            if (!isBoss && (asher.rangedAttackIntervalTicks ?? 0) > 0) {
              const nextCd = (asher.rangedCooldownTicks ?? asher.rangedAttackIntervalTicks!) - 1;
              if (nextCd <= 0) {
                asher.rangedCooldownTicks = asher.rangedAttackIntervalTicks!;
                const spitDamage =
                  effectiveBreachMult === 1
                    ? asher.contactDamage
                    : round2(asher.contactDamage * effectiveBreachMult);
                const heatOnHit = sanitizeFinite(asher.turretHeatOnHit ?? 0, 0, 0, 1_000_000);
                if (asher.selfDestructOnAttack === true) {
                  releaseAsherEmberCharges(state, asher);
                  asher.hp = 0;
                  anyDeadInAsherStep = true;
                  if (!isBoss && asher.summonerBossId !== undefined) {
                    notifySummonedEscortKilled(state, asher, events);
                  }
                }
                const evLenBeforeAttack = events.length;
                anyDeadInAsherStep = true;
                pendingIncomingHeatInAsherStep = pendingHeatOnHit;
                const attackResult = resolveEnemyAttackOnTurret(
                  state,
                  asher,
                  spitDamage,
                  false,
                  events,
                  'spit',
                  cardPoolOverride,
                  false,
                  false,
                  heatOnHit,
                );
                pendingIncomingHeatInAsherStep =
                  pendingHeatOnHit + (!attackResult.blockedByAegis && state.hp > 0 ? heatOnHit : 0);
                let refreshedEarlier = false;
                for (let eIdx = evLenBeforeAttack; eIdx < events.length; eIdx += 1) {
                  const ev = events[eIdx]!;
                  if (
                    !refreshedEarlier &&
                    ((ev.type === 'boss_ability' &&
                      ev.abilityKind === 'charge_interrupt' &&
                      ev.phase === 'trigger') ||
                      ev.type === 'bulwark_slam' ||
                      ev.type === 'shatter_breach_cone' ||
                      ev.type === 'overkill_blast' ||
                      ev.type === 'boss_phase_change')
                  ) {
                    for (let k = 0; k < i; k += 1) {
                      preMoveXScratch[k] = ashers[k]!.x;
                      preMoveYScratch[k] = ashers[k]!.y;
                    }
                    refreshedEarlier = true;
                  }
                  if (
                    (ev.type === 'boss_phase_change' && ev.targetId === asher.id) ||
                    ev.type === 'bulwark_slam' ||
                    ev.type === 'shatter_breach_cone' ||
                    ev.type === 'overkill_blast' ||
                    (ev.type === 'boss_ability' &&
                      ev.abilityKind === 'charge_interrupt' &&
                      ev.phase === 'trigger')
                  ) {
                    preY = asher.y;
                  }
                }
                if (!attackResult.blockedByAegis && heatOnHit > 0 && state.hp > 0) {
                  pendingHeatOnHit += heatOnHit;
                  if (attackResult.emittedHitEvent !== null) {
                    pendingHeatHitEventsScratch[pendingHeatHitCount] = attackResult.emittedHitEvent;
                    pendingHeatHitRawScratch[pendingHeatHitCount] = heatOnHit;
                    pendingHeatHitCount += 1;
                  }
                } else if (heatOnHit > 0 && attackResult.emittedHitEvent !== null) {
                  attackResult.emittedHitEvent.appliedHeat = 0;
                }
                if (attackResult.unspentHeatRefund > 0) {
                  pendingHeatRefundRemainderScratch += attackResult.unspentHeatRefund;
                }
                if (state.hp <= 0) {
                  break;
                }
                if (asher.hp <= 0) {
                  continue;
                }
              } else {
                asher.rangedCooldownTicks = nextCd;
              }
            }
          } else {
            if (
              !isBoss &&
              asher.tidebringerId === undefined &&
              (asher.turretHeatOnHit ?? 0) > 0 &&
              (asher.rangedAttackIntervalTicks ?? 0) > 0
            ) {
              asher.rangedCooldownTicks = clampRangedReentryCooldown(
                asher.rangedCooldownTicks ?? asher.rangedAttackIntervalTicks!,
                asher.rangedAttackIntervalTicks!,
              );
            }
            if (
              asher.tidebringerId === undefined &&
              asher.speed > 0 &&
              (asher.vy === 0 || (isBoss && asher.vy > asher.speed))
            ) {
              asher.vy = asher.speed;
            }
            if (asher.vx !== 0) {
              asher.x += asher.vx * FIXED_DT;
            }
            asher.y = Math.min(stopY, asher.y + asher.vy * effectiveMoveMult * FIXED_DT);
            if (asher.y >= stopY) {
              asher.vy = 0;
            }
          }
        } else {
          if (
            asher.tidebringerId === undefined &&
            asher.speed > 0 &&
            asher.y < state.world.defenseLineY &&
            (asher.vy === 0 || (isBoss && asher.vy > asher.speed))
          ) {
            asher.vy = asher.speed;
          }
          if (asher.vx !== 0) {
            asher.x += asher.vx * FIXED_DT;
          }
          const nextY = asher.y + asher.vy * effectiveMoveMult * FIXED_DT;
          asher.y =
            pounceSpeedMult > 1 && nextY > state.world.defenseLineY
              ? state.world.defenseLineY
              : nextY;
        }

        if (asher.y >= state.world.defenseLineY) {
          let applyContactHit = true;
          if (isBoss) {
            asher.y = state.world.defenseLineY;
            asher.vy = 0;
            if (
              (asher.phaseTransitionTicks ?? 0) > 0 ||
              (asher.chargeInterruptStaggerTicks ?? 0) > 0 ||
              (asher.stopRange ?? 0) > 0
            ) {
              applyContactHit = false;
            } else {
              const nextCd = Math.max(
                0,
                Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 0, 0, 0, 1_000_000)) - 1,
              );
              if (nextCd <= 0) {
                asher.meleeAttackCooldownTicks = Math.max(
                  1,
                  Math.trunc(
                    sanitizeFinite(asher.meleeAttackIntervalTicks ?? 120, 120, 1, 1_000_000),
                  ),
                );
              } else {
                asher.meleeAttackCooldownTicks = nextCd;
                applyContactHit = false;
              }
            }
          } else {
            releaseAsherEmberCharges(state, asher);
            asher.hp = 0;
            anyDeadInAsherStep = true;
            if (asher.summonerBossId !== undefined) {
              notifySummonedEscortKilled(state, asher, events);
            }
          }

          if (applyContactHit) {
            const breachDamage =
              effectiveBreachMult === 1
                ? asher.contactDamage
                : round2(asher.contactDamage * effectiveBreachMult);
            const rawVolatileDmg = !isBoss
              ? getVolatileAshfallNearTurretDamageExpansion(state, asher)
              : 0;
            const scaledVolatileDmg =
              rawVolatileDmg > 0
                ? effectiveBreachMult === 1
                  ? rawVolatileDmg
                  : round2(rawVolatileDmg * effectiveBreachMult)
                : 0;
            const affixBreachHeatBonus =
              !isBoss && asher.eliteAffix === 'scorch-wake'
                ? sanitizeFinite(
                    ASHLING_ELITE_AFFIX_BY_ID['scorch-wake'].breachHeatBonus ?? 0,
                    0,
                    0,
                    1_000_000,
                  )
                : 0;
            const heatOnHit =
              sanitizeFinite(asher.turretHeatOnHit ?? 0, 0, 0, 1_000_000) +
              affixBreachHeatBonus;
            const evLenBeforeAttack = events.length;
            const hadBarrierBeforeBreach =
              sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, 1_000_000_000) > 0;
            anyDeadInAsherStep = true;
            pendingIncomingHeatInAsherStep = pendingHeatOnHit;
            const attackResult = resolveEnemyAttackOnTurret(
              state,
              asher,
              breachDamage,
              true,
              events,
              isBoss ? 'melee' : 'breach',
              cardPoolOverride,
              false,
              false,
              heatOnHit,
            );
            const attackBlockedByAegis = attackResult.blockedByAegis;
            const attackBlockedByInvuln = attackResult.blockedByInvuln;
            const attackCountedBreach = attackResult.countedBreach;
            const attackEmittedHitEvent = attackResult.emittedHitEvent;
            const attackUnspentHeatRefund = attackResult.unspentHeatRefund;
            pendingIncomingHeatInAsherStep =
              pendingHeatOnHit + (!attackBlockedByAegis && state.hp > 0 ? heatOnHit : 0);
            if (
              !attackBlockedByInvuln &&
              !isBulkheadInvulnerableExpansion(state) &&
              scaledVolatileDmg > 0 &&
              state.hp > 0
            ) {
              const volEvStart = events.length;
              const volResult = resolveEnemyAttackOnTurret(
                state,
                asher,
                scaledVolatileDmg,
                false,
                events,
                undefined,
                cardPoolOverride,
                attackCountedBreach,
                hadBarrierBeforeBreach,
              );
              if (volResult.unspentHeatRefund > 0) {
                pendingHeatRefundRemainderScratch += volResult.unspentHeatRefund;
              }
              if (!volResult.blockedByAegis && !volResult.blockedByInvuln && volResult.appliedDamage > 0) {
                events.push({
                  type: 'volatile_ashfall_blast',
                  tick: state.tick,
                  targetId: asher.id,
                  x: asher.x,
                  y: asher.y,
                  radiusPx: getVolatileAshfallBlastRadiusPxExpansion(state),
                  damage: volResult.appliedDamage,
                  hitCount: 0,
                  hitTurret: true,
                  eventSpan: events.length - volEvStart,
                });
              }
            }
            let refreshedEarlier = false;
            for (let eIdx = evLenBeforeAttack; eIdx < events.length; eIdx += 1) {
              const ev = events[eIdx]!;
              if (
                !refreshedEarlier &&
                ((ev.type === 'boss_ability' &&
                  ev.abilityKind === 'charge_interrupt' &&
                  ev.phase === 'trigger') ||
                  ev.type === 'bulwark_slam' ||
                  ev.type === 'shatter_breach_cone' ||
                  ev.type === 'overkill_blast' ||
                  ev.type === 'boss_phase_change')
              ) {
                for (let k = 0; k < i; k += 1) {
                  preMoveXScratch[k] = ashers[k]!.x;
                  preMoveYScratch[k] = ashers[k]!.y;
                }
                refreshedEarlier = true;
              }
              if (
                (ev.type === 'boss_phase_change' && ev.targetId === asher.id) ||
                ev.type === 'bulwark_slam' ||
                ev.type === 'shatter_breach_cone' ||
                ev.type === 'overkill_blast' ||
                (ev.type === 'boss_ability' &&
                  ev.abilityKind === 'charge_interrupt' &&
                  ev.phase === 'trigger')
              ) {
                preY = asher.y;
              }
            }
            if (!attackBlockedByAegis && heatOnHit > 0 && state.hp > 0) {
              pendingHeatOnHit += heatOnHit;
              if (attackEmittedHitEvent !== null) {
                pendingHeatHitEventsScratch[pendingHeatHitCount] = attackEmittedHitEvent;
                pendingHeatHitRawScratch[pendingHeatHitCount] = heatOnHit;
                pendingHeatHitCount += 1;
              }
            } else if (heatOnHit > 0 && attackEmittedHitEvent !== null) {
              attackEmittedHitEvent.appliedHeat = 0;
            }
            if (attackUnspentHeatRefund > 0) {
              pendingHeatRefundRemainderScratch += attackUnspentHeatRefund;
            }
            if (state.hp <= 0) {
              break;
            }
          }

          if (isBoss && asher.hp > 0) {
            preMoveXScratch[i] = asher.x;
            preMoveYScratch[i] = preY;
          }
        } else {
          if (isBoss && (asher.meleeAttackCooldownTicks ?? 0) > 0) {
            asher.meleeAttackCooldownTicks = Math.max(
              0,
              Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 0, 0, 0, 1_000_000)) - 1,
            );
          }
          preMoveXScratch[i] = asher.x;
          preMoveYScratch[i] = preY;
        }
      }

      if (ashers.length > asherLen) {
        anyDeadInAsherStep = true;
        ensureGridCapacity(ashers.length);
        for (let k = asherLen; k < ashers.length; k += 1) {
          const child = ashers[k]!;
          preMoveXScratch[k] = child.x;
          preMoveYScratch[k] = child.y;
        }
      }

      if (anyDeadInAsherStep) {
        let writeIdx = 0;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (a.hp > 0) {
            ashers[writeIdx] = a;
            preMoveXScratch[writeIdx] = preMoveXScratch[i]!;
            preMoveYScratch[writeIdx] = preMoveYScratch[i]!;
            writeIdx += 1;
          } else {
            releaseAsherEmberCharges(state, a);
          }
        }
        ashers.length = writeIdx;
      }
      pruneDeadPainShackles(state);

      if (state.hp > 0) {
        const hasVacuumPull = state.vacuumLanes !== undefined && state.vacuumLanes.length > 0;
        const hasGravityBarricadePull =
          state.expansionMods?.hasGravityBarricadeRig === true &&
          hasActiveGravityBarricade(state);
        if (hasVacuumPull) {
          stepVacuumSlipstreamPullExpansion(state);
        }
        if (hasGravityBarricadePull) {
          stepGravityBarricadePullExpansion(state);
        }
        if (hasVacuumPull || hasGravityBarricadePull) {
          dampClosingVacuumPullOverlap(state, preMoveXScratch);
        }
        steerAshersOutOfBossCorridor(state);
        separateMovingAshers(state, preMoveXScratch, preMoveYScratch);
        flushCounterSalvoKnockback(state);
        const hasRemainingTideThreats =
          ashers.length > 0 || state.tideState.pendingSpawns.length > 0;
        const maxHeatForFlare = sanitizeFinite(
          state.turret.spec.maxHeat,
          DEFAULT_TURRET_SPEC.maxHeat,
          0,
          1_000_000,
        );
        const canReceiveHeatFlare =
          state.hp > 0 &&
          hasRemainingTideThreats &&
          !state.turret.overheated &&
          !isBulkheadInvulnerableExpansion(state) &&
          maxHeatForFlare > 0;
        const netHeatOnHit = canReceiveHeatFlare
          ? consumeDeferredHeatRefundsInAsherStep(state, pendingHeatOnHit)
          : 0;
        deferKillVentInAsherStep = false;
        const canApplyHeatFlare = netHeatOnHit > 0 && canReceiveHeatFlare;
        if (canApplyHeatFlare) {
          if (pendingHeatHitCount > 0) {
            const prevHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
            const headroomRaw = Math.max(
              0,
              Math.min(maxHeatForFlare, prevHeat + netHeatOnHit) - prevHeat,
            );
            let remainingHeadroom = headroomRaw > 0 ? Math.max(0.01, round2(headroomRaw)) : 0;
            let refundLeft = Math.max(0, pendingHeatOnHit - netHeatOnHit);
            for (let hi = 0; hi < pendingHeatHitCount; hi += 1) {
              const rawH = pendingHeatHitRawScratch[hi]!;
              const absorbed = Math.min(rawH, refundLeft);
              refundLeft -= absorbed;
              const afterRefund = Math.max(0, rawH - absorbed);
              const shareRaw = Math.min(afterRefund, remainingHeadroom);
              const share = shareRaw > 0 ? Math.max(0.01, round2(shareRaw)) : 0;
              pendingHeatHitEventsScratch[hi]!.appliedHeat = share;
              if (share > 0) {
                remainingHeadroom = round2(Math.max(0, remainingHeadroom - share));
              }
            }
          }
          applyTurretHeatFlare(state, netHeatOnHit, events);
          let aliveWrite = 0;
          for (let i = 0; i < ashers.length; i += 1) {
            const a = ashers[i]!;
            if (a.hp > 0) {
              ashers[aliveWrite] = a;
              aliveWrite += 1;
            } else {
              releaseAsherEmberCharges(state, a);
            }
          }
          ashers.length = aliveWrite;
          pruneDeadPainShackles(state);
        } else if (pendingHeatHitCount > 0) {
          for (let hi = 0; hi < pendingHeatHitCount; hi += 1) {
            pendingHeatHitEventsScratch[hi]!.appliedHeat = 0;
          }
        }
        if (pendingScorchWakeDeathHeat > 0) {
          deferKillVentInAsherStep = true;
          flushScorchWakeNearDeathHeat(state, events);
        }
        flushCounterSalvoKnockback(state);
        deferKillVentInAsherStep = false;
        pendingKillVentRemainderScratch = 0;
        pendingHeatRefundRemainderScratch = 0;
        pendingUntriggeredHeatRefundScratch = 0;
        pendingUntriggeredSalvoCooldownTicksScratch = 0;
        pendingIncomingHeatInAsherStep = 0;
        if (hasPendingBossArrivalIds()) {
          if (state.hp > 0 && state.phase === 'combat') {
            for (let i = 0; i < ashers.length; i += 1) {
              const a = ashers[i]!;
              if (a.hp > 0 && isBossPendingPhase1ArrivalSync(a)) {
                a.entranceComplete = true;
              }
            }
          }
          clearPendingBossArrivalIds();
        }
        if (
          state.hp > 0 &&
          state.phase === 'combat' &&
          hasPendingPhase1TidebringerInStep(state)
        ) {
          syncTidebringerPhase1Entrance(
            state,
            events,
            TIDEBRINGER_SUMMON_HELPERS,
            stepRuleBossesState === state ? stepRuleBossesScratch : undefined,
          );
        }
      } else if (pendingHeatHitCount > 0) {
        for (let hi = 0; hi < pendingHeatHitCount; hi += 1) {
          pendingHeatHitEventsScratch[hi]!.appliedHeat = 0;
        }
      }
    }
  } finally {
    clearPendingBossArrivalIds();
    inHitCounterSalvo = false;
    deferKillVentInAsherStep = false;
    pendingKillVentRemainderScratch = 0;
    pendingHeatRefundRemainderScratch = 0;
    pendingUntriggeredHeatRefundScratch = 0;
    pendingUntriggeredSalvoCooldownTicksScratch = 0;
    pendingIncomingHeatInAsherStep = 0;
    clearScratchArray(pendingHeatHitEventsScratch);
    pendingHeatHitCount = 0;
    enemyAttackResultScratch.emittedHitEvent = null;
    resetCounterSalvoKbScratch();
  }

  updateTideProgress(state);

  if (state.hp <= 0) {
    triggerDefeat(state, events);
  }
}

function sanitizeTurretSpec(raw: TurretSpec): TurretSpec {
  const rawId: unknown = raw.id;
  const safeId =
    typeof rawId === 'string' && rawId.trim().length > 0 ? rawId : DEFAULT_TURRET_SPEC.id;
  const rawName: unknown = raw.name;
  const safeName =
    typeof rawName === 'string' && rawName.trim().length > 0
      ? rawName
      : DEFAULT_TURRET_SPEC.name;
  const rawFeel = raw.feel;
  return {
    id: safeId,
    name: safeName,
    fireRate: sanitizeFinite(raw.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.01, 1_000),
    damage: sanitizeFinite(raw.damage, DEFAULT_TURRET_SPEC.damage, 0, 1_000_000_000),
    critChance: sanitizeFinite(raw.critChance, DEFAULT_TURRET_SPEC.critChance, 0, 1),
    critMultiplier: sanitizeFinite(
      raw.critMultiplier,
      DEFAULT_TURRET_SPEC.critMultiplier,
      1,
      100,
    ),
    projectileSpeed: sanitizeFinite(
      raw.projectileSpeed,
      DEFAULT_TURRET_SPEC.projectileSpeed,
      1,
      100_000,
    ),
    projectileRadius: sanitizeFinite(
      raw.projectileRadius,
      DEFAULT_TURRET_SPEC.projectileRadius,
      0.5,
      200,
    ),
    spreadRad: sanitizeFinite(raw.spreadRad, DEFAULT_TURRET_SPEC.spreadRad, 0, Math.PI / 2),
    projectileCount: Math.trunc(
      sanitizeFinite(raw.projectileCount, DEFAULT_TURRET_SPEC.projectileCount, 1, 64),
    ),
    pierce: Math.trunc(sanitizeFinite(raw.pierce, DEFAULT_TURRET_SPEC.pierce, 0, 1_000)),
    maxHeat: sanitizeFinite(raw.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000),
    heatPerShot: sanitizeFinite(raw.heatPerShot, DEFAULT_TURRET_SPEC.heatPerShot, 0, 1_000_000),
    coolRate: sanitizeFinite(raw.coolRate, DEFAULT_TURRET_SPEC.coolRate, 0, 1_000_000),
    overheatCoolRate: sanitizeOverheatCoolRate(raw.overheatCoolRate),
    overheatUnlockRatio: sanitizeFinite(
      raw.overheatUnlockRatio,
      DEFAULT_TURRET_SPEC.overheatUnlockRatio,
      0,
      1,
    ),
    ...(raw.delivery !== undefined && isValidTurretDelivery(raw.delivery)
      ? { delivery: raw.delivery }
      : {}),
    ...(raw.knockback !== undefined
      ? { knockback: sanitizeFinite(raw.knockback, 0, 0, 10_000) }
      : {}),
    ...(raw.heatSpreadRad !== undefined
      ? { heatSpreadRad: sanitizeFinite(raw.heatSpreadRad, 0, 0, Math.PI / 2) }
      : {}),
    ...(raw.range !== undefined ? { range: sanitizeFinite(raw.range, 0, 0, 100_000) } : {}),
    ...(raw.optimalRangeMax !== undefined
      ? { optimalRangeMax: sanitizeFinite(raw.optimalRangeMax, 0, 0, 100_000) }
      : {}),
    ...(raw.farRangeDamageMult !== undefined
      ? { farRangeDamageMult: sanitizeFinite(raw.farRangeDamageMult, 1, 0, 10) }
      : {}),
    ...(raw.pierceDamageRamp !== undefined
      ? { pierceDamageRamp: sanitizeFinite(raw.pierceDamageRamp, 0, 0, 100) }
      : {}),
    ...(raw.pierceArmorShredRamp !== undefined
      ? { pierceArmorShredRamp: sanitizeFinite(raw.pierceArmorShredRamp, 0, 0, 1) }
      : {}),
    ...(raw.fuseSec !== undefined ? { fuseSec: sanitizeFinite(raw.fuseSec, 0, 0, 60) } : {}),
    ...(raw.blastRadius !== undefined
      ? { blastRadius: sanitizeFinite(raw.blastRadius, 0, 0, 10_000) }
      : {}),
    ...(raw.returnDamageMult !== undefined
      ? { returnDamageMult: sanitizeFinite(raw.returnDamageMult, 0, 0, 100) }
      : {}),
    ...(raw.burnDps !== undefined
      ? { burnDps: sanitizeFinite(raw.burnDps, 0, 0, 1_000_000) }
      : {}),
    ...(raw.burnDurationSec !== undefined
      ? { burnDurationSec: sanitizeFinite(raw.burnDurationSec, 0, 0, 120) }
      : {}),
    ...(rawFeel !== undefined &&
    rawFeel !== null &&
    typeof rawFeel === 'object' &&
    !Array.isArray(rawFeel)
      ? {
          feel: {
            hitstopMs: sanitizeFinite(rawFeel.hitstopMs, 40, 0, 1_000),
            recoilTier: isValidRecoilTier(rawFeel.recoilTier) ? rawFeel.recoilTier : 'medium',
          },
        }
      : {}),
  };
}

export function createSimState(
  seed: number,
  options: CreateSimOptions = {},
): SimState {
  const normalizedSeed = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const maxHp = sanitizeFinite(options.maxHp ?? DEFAULT_MAX_HP, DEFAULT_MAX_HP, 1, 1_000_000_000);
  const totalTides = Math.trunc(
    sanitizeFinite(options.totalTides ?? DEFAULT_MAX_TIDES, DEFAULT_MAX_TIDES, 1, 1_000),
  );
  const turretSpec =
    options.turretSpec !== undefined &&
    options.turretSpec !== null &&
    typeof options.turretSpec === 'object' &&
    !Array.isArray(options.turretSpec)
      ? sanitizeTurretSpec(options.turretSpec)
      : { ...DEFAULT_TURRET_SPEC };
  const clearHealAmount = sanitizeFinite(options.clearHealAmount ?? 0, 0, 0, 1_000_000_000);
  const cardMods = createDefaultCardModifiers();
  if (options.baseArmorShred !== undefined) {
    cardMods.baseArmorShred = sanitizeFinite(options.baseArmorShred, 0, 0, 1);
  }
  const tideProvider = options.tideProvider ?? getDefaultTideConfig;

  const state: SimState = {
    seed: normalizedSeed,
    rngState: initRngState(normalizedSeed),
    tick: 0,
    elapsedMs: 0,
    phase: 'combat',
    world: { ...DEFAULT_WORLD_BOUNDS },
    hp: normalizeHp(maxHp, maxHp),
    maxHp,
    tide: 1,
    totalTides,
    tideProgress: 0,
    tideState: {
      tide: 1,
      name: '第 1 潮',
      isBossTide: false,
      totalToSpawn: 0,
      spawnedCount: 0,
      killedInTide: 0,
      breachedInTide: 0,
      hullLossInTide: 0,
      intermissionTicksLeft: 0,
      intermissionDurationTicks: 0,
      pendingUpgradeAfterClear: false,
      tideTick: 0,
      pendingSpawns: [],
      bossWarningTicksLeft: 0,
      bossWarningName: '',
      bossWarningEmitted: false,
      hasFiredInTide: false,
    },
    scrap: 0,
    score: 0,
    kills: 0,
    turret: {
      x: TURRET_X,
      y: TURRET_Y,
      aimAngle: DEFAULT_AIM_ANGLE,
      spec: turretSpec,
      fireCooldown: 0,
      fireCooldownTier: DEFAULT_THROTTLE_TIER,
      heat: 0,
      overheated: false,
      overheatExtraLockTicks: 0,
      recoil: 0,
      shotsFired: 0,
      throttleTier: DEFAULT_THROTTLE_TIER,
      throttleLabel: getThrottleTierSpec(DEFAULT_THROTTLE_TIER).label,
      inRedlineZone: false,
      redlineMinRatio: REDLINE_MIN_RATIO,
      redlineMaxRatio: REDLINE_MAX_RATIO,
      redlineDamageBonus: REDLINE_DAMAGE_BONUS,
    },
    ashers: [],
    projectiles: [],
    burnZones: [],
    deployables: [],
    enableUpgrades: options.enableUpgrades ?? true,
    ...(options.enableOnboardingT1Draft === true ? { enableOnboardingT1Draft: true } : {}),
    ...(options.enableOnboardingT3Draft === true
      ? { enableOnboardingT3Draft: true }
      : options.enableOnboardingT3Draft === false && options.enableOnboardingT1Draft === true
        ? { enableOnboardingT3Draft: false }
        : {}),
    appliedUpgrades: [],
    ownedTuningCounts: {},
    killHeatRefund: 0,
    clearHealAmount,
    rewardMultiplier: 1,
    cardMods,
    upgradeChoices: [],
    activeDraftKind: null,
    summary: null,
    nextEntityId: 1,
    lastEvents: [],
  };

  registerTideProvider(state, tideProvider);
  let effectiveUpgradeCards: readonly AnyUpgradeCardDef[] | undefined;
  if (options.upgradeCards !== undefined && options.includeExpansionCards === true) {
    const seenIds = new Set<string>();
    const merged: AnyUpgradeCardDef[] = [];
    forEachValidUpgradeCard(options.upgradeCards, (card, id) => {
      if (!seenIds.has(id)) {
        seenIds.add(id);
        merged.push(card);
      }
    });
    for (let i = 0; i < EXPANSION_IMPLEMENTED_CARDS.length; i += 1) {
      const card = EXPANSION_IMPLEMENTED_CARDS[i]!;
      if (!seenIds.has(card.id)) {
        seenIds.add(card.id);
        merged.push(card);
      }
    }
    effectiveUpgradeCards = merged;
  } else if (options.upgradeCards !== undefined) {
    effectiveUpgradeCards = options.upgradeCards;
  } else if (options.includeExpansionCards === true) {
    effectiveUpgradeCards = ALL_IMPLEMENTED_UPGRADE_CARDS;
  }
  if (effectiveUpgradeCards !== undefined) {
    registerUpgradeCards(state, effectiveUpgradeCards);
  }
  if (options.fieldTunings !== undefined) {
    registerFieldTunings(state, options.fieldTunings);
  }

  const rawStartTide = options.startTide;
  if (
    rawStartTide !== undefined &&
    Number.isFinite(rawStartTide) &&
    Math.trunc(rawStartTide) >= 2 &&
    totalTides >= 2
  ) {
    fastForwardSimToTide(state, rawStartTide, {
      tideProvider,
      upgradeCards:
        effectiveUpgradeCards !== undefined ? resolveRegisteredCardPool(state) : undefined,
      fieldTunings:
        options.fieldTunings !== undefined ? resolveRegisteredTuningPool(state) : undefined,
    });
  } else {
    const initEvents: SimEvent[] = [];
    beginTide(state, 1, initEvents, tideProvider);
    state.tideState.hasFiredInTide = false;
    state.lastEvents = initEvents;
  }
  state.tideState.hasFiredInTide = false;

  return state;
}

function advanceSimTickClock(state: SimState): void {
  const prevTick = state.tick;
  const nextTick = prevTick + 1;
  state.tick = nextTick;
  const tickDeltaMs =
    Math.round((nextTick * 1000) / TICK_RATE) -
    Math.round((prevTick * 1000) / TICK_RATE);
  state.elapsedMs = Number.isFinite(state.elapsedMs)
    ? state.elapsedMs + tickDeltaMs
    : Math.round((nextTick * 1000) / TICK_RATE);
}

function isFinalTideClearedForVictory(state: SimState): boolean {
  return (
    state.phase === 'combat' &&
    state.hp > 0 &&
    state.tide >= state.totalTides &&
    state.tideState.pendingSpawns.length === 0 &&
    state.ashers.length === 0
  );
}

export function stepSim(
  state: SimState,
  input: SimInput,
  tideProviderOverride?: TideProvider,
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
  tuningPoolOverride?: readonly FieldTuningDef[],
): readonly SimEvent[] {
  if (state.phase === 'upgrade') {
    const rawIndex = input.selectedCardIndex;
    if (
      typeof rawIndex !== 'number' ||
      !Number.isInteger(rawIndex) ||
      rawIndex < 0 ||
      rawIndex >= state.upgradeChoices.length
    ) {
      state.lastEvents = [];
      return state.lastEvents;
    }

    const choiceIndex = rawIndex === 0 ? 0 : rawIndex;
    const chosen = state.upgradeChoices[choiceIndex]!;
    const chosenKind: TideDraftKind = chosen.kind ?? state.activeDraftKind ?? 'rule_card';
    const wasOverheated = state.turret.overheated;
    const upgradeMaxHeat = sanitizeFinite(
      state.turret.spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    const hadPendingVentBarrier =
      !wasOverheated &&
      upgradeMaxHeat > 0 &&
      state.cardMods.hasManualVentBarrier &&
      state.cardMods.ventBarrierArmed &&
      canGrantManualVentBarrierInTide(state.cardMods);
    const prevVentBarrierHp = state.cardMods.ventBarrierHp;
    const prevVentBarrierArmed = state.cardMods.ventBarrierArmed;
    const prevVentBarrierGrantsInTide = state.cardMods.ventBarrierGrantsInTide;
    // Resolve cleared tide's post-clear cool-down under cleared tide's ventBarrierMax BEFORE applying
    // the next tide's upgrade so cap-raising/barrier upgrades (#49/#50) cannot leak past cleared-tide cap.
    if (hadPendingVentBarrier) {
      awardManualVentBarrierIfAllowed(state.cardMods);
    }
    const prePickBarrierHp = sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, 1_000_000);
    const hadAegisBeforePick = state.expansionMods?.hasAegisDischarge === true;
    const hadBulwarkBeforePick = state.expansionMods?.hasBulwarkSlam === true;
    const applied =
      chosenKind === 'field_tuning'
        ? applyFieldTuning(state, chosen.id, tuningPoolOverride)
        : applyUpgradeCard(state, chosen.id, cardPoolOverride);
    if (!applied) {
      if (hadPendingVentBarrier) {
        state.cardMods.ventBarrierHp = prevVentBarrierHp;
        state.cardMods.ventBarrierArmed = prevVentBarrierArmed;
        if (prevVentBarrierGrantsInTide === undefined) {
          delete (state.cardMods as { ventBarrierGrantsInTide?: number }).ventBarrierGrantsInTide;
        } else {
          state.cardMods.ventBarrierGrantsInTide = prevVentBarrierGrantsInTide;
        }
      }
      state.lastEvents = [];
      return state.lastEvents;
    }
    const newlyDraftedAegisBonus =
      !hadAegisBeforePick && state.expansionMods?.hasAegisDischarge === true
        ? sanitizeFinite(state.expansionMods.aegisTideStartShield ?? 14, 14, 0, 1_000_000)
        : 0;
    const newlyDraftedBulwarkBonus =
      !hadBulwarkBeforePick && state.expansionMods?.hasBulwarkSlam === true
        ? sanitizeFinite(state.expansionMods.bulwarkTideStartShield ?? 10, 10, 0, 1_000_000)
        : 0;
    const newlyDraftedBarrierBonus = newlyDraftedAegisBonus + newlyDraftedBulwarkBonus;
    if (newlyDraftedBarrierBonus > 0) {
      state.cardMods.ventBarrierHp = prePickBarrierHp;
    }

    advanceSimTickClock(state);

    const events: SimEvent[] = [];
    const clearedTide = state.tide;

    const carriedBarrierBeforeBeginTide =
      newlyDraftedBarrierBonus > 0
        ? Math.min(
            sanitizeFinite(state.cardMods.ventBarrierHp, 0, 0, state.cardMods.ventBarrierMax),
            getCrossTideBarrierRetentionCap(state),
          )
        : 0;
    state.upgradeChoices = [];
    state.activeDraftKind = null;
    state.projectiles = [];
    state.burnZones = [];
    onLeaveCombatExpansion(state);
    state.turret.heat = 0;
    state.turret.overheated = false;
    state.turret.overheatExtraLockTicks = 0;
    state.turret.overheatCycleInitialLockSec = 0;
    state.turret.overheatCycleLockCutUsedSec = 0;
    state.turret.fireCooldown = 0;
    state.turret.fireCooldownTier = state.turret.throttleTier;
    state.turret.ceaseFireTicks = undefined;
    state.turret.recoil = 0;
    syncTurretThrottleDerived(state.turret, state);
    state.cardMods.fieldRepairHoldTicks = 0;
    clearFieldRepairEmpowerAll(state.cardMods);
    clearOffspringCritPrimeState(state.cardMods);
    if (state.cardMods.mutualFragilityHeatRefundBudgetUsed !== undefined) {
      state.cardMods.mutualFragilityHeatRefundBudgetUsed = undefined;
    }
    const sanitizedKillRefundCap = sanitizeFinite(
      state.cardMods.killHeatRefundMaxPerSec,
      0,
      0,
      1_000_000,
    );
    if (sanitizedKillRefundCap > 0) {
      state.cardMods.killHeatRefundBudget = sanitizedKillRefundCap;
    }

    if (wasOverheated) {
      events.push({
        type: 'overheat',
        tick: state.tick,
        entered: false,
      });
    }

    events.push({
      type: 'upgrade_picked',
      tick: state.tick,
      tide: clearedTide,
      draftKind: chosenKind,
      cardId: chosen.id,
      cardName: chosen.name,
      choiceIndex,
    });

    const provider = resolveTideProvider(state, tideProviderOverride);
    beginTide(state, clearedTide + 1, events, provider);
    if (newlyDraftedBarrierBonus > 0) {
      const maxBar = sanitizeFinite(state.cardMods.ventBarrierMax, 0, 0, 1_000_000);
      const draftTotal = Math.min(maxBar, round2(carriedBarrierBeforeBeginTide + newlyDraftedBarrierBonus));
      if (draftTotal > state.cardMods.ventBarrierHp) {
        state.cardMods.ventBarrierHp = draftTotal;
      }
    }
    state.tideState.hasFiredInTide = false;

    state.lastEvents = events;
    return events;
  }

  if (
    state.phase === 'victory' ||
    state.phase === 'defeat' ||
    state.phase === 'boss_intro'
  ) {
    state.lastEvents = EMPTY_SIM_EVENTS;
    return EMPTY_SIM_EVENTS;
  }

  advanceSimTickClock(state);

  const usingScratchEvents = !stepEventsScratchInUse;
  if (usingScratchEvents) {
    stepEventsScratchInUse = true;
    clearScratchArray(stepEventsScratch);
  }
  const events: SimEvent[] = usingScratchEvents ? stepEventsScratch : [];
  resetSameTickOffspringIds();

  try {
    beginKbTickAnchorScope(state);
    beginRailCorridorDrScope(state);
    if (state.turret.recoil !== 0) {
      state.turret.recoil = Math.max(0, state.turret.recoil - FIXED_DT * 9);
    }
    clearScratchArray(stepRuleBossesScratch);
    clearScratchArray(stepBossesScratch);
    clearScratchArray(stepAuraCandidatesScratch);
    stepRuleBossesState = state;
    const ashersAtStart = state.ashers;
    const startAsherLen = ashersAtStart.length;
    for (let i = 0; i < startAsherLen; i += 1) {
      const asher = ashersAtStart[i]!;
      if (asher.hitFlashMs > 0) {
        asher.hitFlashMs = Math.max(0, asher.hitFlashMs - FIXED_DT_MS);
      }
      if ((asher.phaseTransitionTicks ?? 0) > 0) {
        asher.phaseTransitionTicks = Math.max(0, asher.phaseTransitionTicks! - 1);
      }
      if ((asher.chargeInterruptStaggerTicks ?? 0) > 0) {
        asher.chargeInterruptStaggerTicks = Math.max(
          0,
          Math.trunc(sanitizeFinite(asher.chargeInterruptStaggerTicks!, 0, 0, 1_000_000)) - 1,
        );
      }
      if (asher.isBoss) {
        if (asher.entranceComplete !== true && asher.y >= getBossEngageY(asher)) {
          asher.entranceComplete = true;
          if (
            (asher.phaseTransitionTicks ?? 0) <= 0 &&
            (asher.chargeInterruptStaggerTicks ?? 0) <= 0 &&
            (asher.surgeTicksLeft ?? 0) <= 0
          ) {
            asher.vy = asher.speed;
          }
        }
        if (asher.hp > 0) {
          stepBossesScratch.push(asher);
          stepAuraCandidatesScratch.push(asher);
          if (asher.tidebringerId !== undefined) {
            stepRuleBossesScratch.push(asher);
          }
        }
      } else {
        if (asher.stunTicksLeft === 1) {
          asher.lastStunWakeTick = state.tick;
        }
        if (asher.hp > 0) {
          if (asher.bulwarkAura !== undefined) {
            stepAuraCandidatesScratch.push(asher);
          }
          if (asher.tidebringerId !== undefined) {
            stepRuleBossesScratch.push(asher);
          }
        }
      }
    }

    if (state.phase === 'combat' && state.hp > 0) {
      const cm = state.cardMods;
      const aegisTicks = getAegisRechargeTicks(state);
      if (aegisTicks > 0 && !cm.aegisReady) {
        const curCd = Math.trunc(sanitizeFinite(cm.aegisCooldownTicks, aegisTicks, 0, 1_000_000));
        const nextCd = curCd - 1;
        if (nextCd <= 0) {
          cm.aegisReady = true;
          cm.aegisCooldownTicks = 0;
          resetAegisKillCutUsedTicks(cm);
        } else {
          cm.aegisCooldownTicks = nextCd;
        }
      }
      const curSalvoCd = Math.trunc(sanitizeFinite(cm.counterSalvoCooldownTicks, 0, 0, 1_000_000));
      if (curSalvoCd > 0) {
        cm.counterSalvoCooldownTicks = curSalvoCd - 1;
      }
      if (cm.offspringKillCritPrimeCooldownTicks !== undefined) {
        const rawPrimeCd = cm.offspringKillCritPrimeCooldownTicks;
        if (!Number.isFinite(rawPrimeCd) || rawPrimeCd <= 1) {
          cm.offspringKillCritPrimeCooldownTicks = undefined;
        } else {
          const curPrimeCd = Math.min(3600, Math.trunc(rawPrimeCd));
          if (curPrimeCd > 1) {
            cm.offspringKillCritPrimeCooldownTicks = curPrimeCd - 1;
          } else {
            cm.offspringKillCritPrimeCooldownTicks = undefined;
          }
        }
      }
      if (cm.fieldRepairPostHoldEmpowerTicksLeft !== undefined) {
        const rawEmpowerTicks = cm.fieldRepairPostHoldEmpowerTicksLeft;
        if (!Number.isFinite(rawEmpowerTicks) || rawEmpowerTicks <= 1) {
          cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
          if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
            cm.fieldRepairPostHoldVolleysLeft = undefined;
          }
        } else {
          const curEmpowerTicks = Math.min(120, Math.trunc(rawEmpowerTicks));
          if (curEmpowerTicks > 1) {
            cm.fieldRepairPostHoldEmpowerTicksLeft = curEmpowerTicks - 1;
          } else {
            cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
            if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
              cm.fieldRepairPostHoldVolleysLeft = undefined;
            }
          }
        }
      } else if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
        cm.fieldRepairPostHoldVolleysLeft = undefined;
      }
    }

    stepExpansionTickTimers(state);
    if (hasPendingPhase1TidebringerInStep(state)) {
      syncTidebringerPhase1Entrance(
        state,
        events,
        TIDEBRINGER_SUMMON_HELPERS,
        stepRuleBossesState === state ? stepRuleBossesScratch : undefined,
      );
    }

    const prevTide = state.tide;
    const hadEntitiesAtTickStart =
      state.ashers.length > 0 || state.tideState.pendingSpawns.length > 0;
    const provider = resolveTideProvider(state, tideProviderOverride);
    let finalizedEarlyVictory = false;
    beginDeferredKillVentPhase();
    let hasDeferredScorchDecay = false;
    try {
      if (
        (state.expansionMods?.hasSlagContagion === true ||
          state.expansionMods?.hasKilnDraftBellows === true) &&
        state.phase === 'combat' &&
        state.ashers.length > 0
      ) {
        const acquiredScorchAuras = collectActiveAuraEmitters(state);
        hasDeferredScorchDecay = true;
        try { stepAsherScorchBurnsExpansion(state, events, DEFAULT_EXPANSION_CALLBACKS, true); } finally { releaseActiveAuraEmitters(acquiredScorchAuras); }
      }
      stepBurnZones(state, events);
    } finally {
      if (hasDeferredScorchDecay) {
        flushDeferredAsherScorchBurnDecayExpansion();
      }
    }
    finishDeferredKillVentPhase(state, events);
    if (hadEntitiesAtTickStart && isFinalTideClearedForVictory(state)) {
      clearStepRuleBossesCache();
      stepTideSpawner(state, events, provider, cardPoolOverride, tuningPoolOverride);
      finalizedEarlyVictory = true;
    }
    if (!finalizedEarlyVictory && !isSimDefeated(state)) {
      updateTurretAim(state, input);
      beginDeferredKillVentPhase();
      stepTurret(state, input, events, cardPoolOverride, hadEntitiesAtTickStart);
      finishDeferredKillVentPhase(state, events);
      if (hadEntitiesAtTickStart && isFinalTideClearedForVictory(state)) {
        clearStepRuleBossesCache();
        stepTideSpawner(state, events, provider, cardPoolOverride, tuningPoolOverride);
        finalizedEarlyVictory = true;
      }
    }
    if (!finalizedEarlyVictory && !isSimDefeated(state)) {
      const hasDeployableWork =
        state.phase === 'combat' &&
        (state.expansionMods?.hasSlagMineStake === true ||
          state.expansionMods?.hasWeldDroneBay === true ||
          state.expansionMods?.hasGravityBarricadeRig === true ||
          (state.cinderlets !== undefined && state.cinderlets.length > 0) ||
          (state.deployables !== undefined && state.deployables.length > 0));
      if (hasDeployableWork) {
        const acquiredDeployableAuras =
          state.ashers.length > 0 ? collectActiveAuraEmitters(state) : false;
        beginDeferredKillVentPhase();
        try {
          stepDeployablesExpansion(
            state,
            input,
            events,
            DEFAULT_EXPANSION_CALLBACKS,
            resolveEffectiveNonBossSpeedMult(state),
          );
        } finally {
          releaseActiveAuraEmitters(acquiredDeployableAuras);
        }
        finishDeferredKillVentPhase(state, events);
        if (hadEntitiesAtTickStart && isFinalTideClearedForVictory(state)) {
          clearStepRuleBossesCache();
          stepTideSpawner(state, events, provider, cardPoolOverride, tuningPoolOverride);
          finalizedEarlyVictory = true;
        }
      }
    }
    if (
      !finalizedEarlyVictory &&
      !isSimDefeated(state) &&
      (state.phase === 'combat' || state.phase === 'intermission')
    ) {
      beginDeferredKillVentPhase();
      stepProjectilesAndDamage(state, events);
      finishDeferredKillVentPhase(state, events);
      if (hadEntitiesAtTickStart && isFinalTideClearedForVictory(state)) {
        clearStepRuleBossesCache();
        stepTideSpawner(state, events, provider, cardPoolOverride, tuningPoolOverride);
        finalizedEarlyVictory = true;
      }
    }
    endRailCorridorDrScope();
    if (!finalizedEarlyVictory && state.phase === 'combat') {
      stepAshersAndBreaches(state, events, cardPoolOverride);
      if (pendingScorchWakeDeathHeat > 0) {
        flushScorchWakeNearDeathHeat(state, events);
      }
      flushCounterSalvoKnockback(state);
      if (state.expansionMods?.hasKilnDraftBellows === true) {
        stepKilnDraftBellowsExpansion(state, events);
      }
    }
    if (state.hp <= 0) {
      triggerDefeat(state, events);
    }

    const spawnerCorridorActive = isStepBossCorridorActive(state);
    clearStepRuleBossesCache();
    if (
      !finalizedEarlyVictory &&
      !isSimDefeated(state) &&
      (state.phase === 'combat' || state.phase === 'intermission')
    ) {
      stepTideSpawner(
        state,
        events,
        provider,
        cardPoolOverride,
        tuningPoolOverride,
        spawnerCorridorActive,
      );
    }

    if (state.tide !== prevTide) {
      state.tideState.hasFiredInTide = false;
    }

    if (state.phase !== 'combat' || state.tide !== prevTide) {
      state.burnZones.length = 0;
      onLeaveCombatExpansion(state);
      clearFieldRepairEmpowerAll(state.cardMods);
      clearOffspringCritPrimeState(state.cardMods);
      if (state.cardMods.mutualFragilityHeatRefundBudgetUsed !== undefined) {
        state.cardMods.mutualFragilityHeatRefundBudgetUsed = undefined;
      }
    }

    const outEvents =
      events.length === 0
        ? EMPTY_SIM_EVENTS
        : usingScratchEvents
          ? events.slice()
          : events;
    state.lastEvents = outEvents;
    return outEvents;
  } finally {
    if (usingScratchEvents) {
      clearScratchArray(stepEventsScratch);
      stepEventsScratchInUse = false;
    }
    clearPendingBossArrivalIds();
    inHitCounterSalvo = false;
    deferKillVentInAsherStep = false;
    pendingKillVentRemainderScratch = 0;
    pendingHeatRefundRemainderScratch = 0;
    pendingUntriggeredHeatRefundScratch = 0;
    pendingUntriggeredSalvoCooldownTicksScratch = 0;
    pendingIncomingHeatInAsherStep = 0;
    pendingScorchWakeDeathHeat = 0;
    pendingScorchWakeKillCount = 0;
    flushingScorchWakeNearDeathHeat = false;
    clearStepRuleBossesCache();
    splitChildSpecCache = null;
    splitChildSpecCacheId = '';
    splitChildSpecCacheTide = -1;
    resetSameTickOffspringIds();
    resetCounterSalvoKbScratch();
    endRailCorridorDrScope();
    endKbTickAnchorScope();
  }
}
