/**
 * Deterministic fixed-timestep (DT = 0.05s) headless 2D-highway combat simulator
 * for Ashtide (灰潮) balance verification.
 * Pure erasable TypeScript; executes directly under Node 26+.
 */

import { getCliArgs, isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import {
  generateDraftOffer,
  generateFieldTuningOffer,
  getTideDraftKind,
} from '../../src/data/draft.ts';
import { FIELD_TUNINGS } from '../../src/data/tunings.ts';
import { TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES } from '../../src/data/tidebringers.ts';
import { HEAT_MAX, LANE_HALF_WIDTH, ROAD_LENGTH, TURRET_IDS } from '../../src/data/types.ts';
import type {
  AshlingDef,
  FieldTuningDef,
  TidebringerDef,
  TidebringerPhaseDef,
  TideDef,
  TurretDef,
  TurretId,
  TurretStats,
  UpgradeCardDef,
} from '../../src/data/types.ts';
import { createRng, hashString } from './rng.ts';
import type { Rng } from './rng.ts';
import type { GameDataBundle } from './validate.ts';
import {
  BOSS_COLOSSAL_RADIUS_SCALE,
  BOSS_ENGAGE_Y,
  BOSS_MIN_COLOSSAL_RADIUS,
  BOSS_SURGE_SNARE_FLOOR_MULT,
  DEFENSE_LINE_Y,
  DEFAULT_THROTTLE_TIER,
  DEFAULT_TURRET_SPEC,
  REDLINE_DAMAGE_BONUS,
  REDLINE_MAX_RATIO,
  MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
  MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX,
  MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
  REDLINE_MIN_RATIO,
  resolveColdBoreHeatFloor,
  RICOCHET_SEARCH_SCALE,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_Y,
  getThrottleTierSpec,
  isInRedlineZone,
} from '../../src/sim/constants.ts';
import {
  BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  resolveTidebringerPhaseInterruptThresholdRatio,
} from '../../src/sim/tide.ts';
import {
  ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO,
  ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS,
  ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD,
  ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO,
  ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO,
  ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO,
  BARRAGE_CORE_EXPOSED_SHIELD_DR,
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  DEFAULT_INTERRUPT_STAGGER_TICKS,
  HEAT_FLARE_CEASE_FIRE_TICKS,
  HEAT_FLARE_VENT_BACKWASH_SNARE_MULT,
  HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS,
  IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS,
  IRONSPINE_P1_SHIELD_SHATTER_STAGGER_TICKS,
  TETHER_BREAK_SHIELD_BACKFIRE_RATIO,
  TETHER_BREAK_STAGGER_TICKS,
  TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO,
  computeHeatFlareVentCoolAmount,
  computeTidebringerChargeInterruptThreshold,
} from '../../src/sim/tidebringer.ts';
import {
  MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
  MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS,
  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
  MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
} from '../../src/sim/engine.ts';
import type { ThrottleTier } from '../../src/sim/types.ts';

export const DT = 0.05;
const FIELD_REPAIR_POST_HOLD_MIN_HEAL_HP = 1.5;
export const CORRIDOR_HALF_WIDTH = 110;
export const SPAWN_Y_LIMIT = LANE_HALF_WIDTH;
/** [R26-D2 / R27-P0-2] Mirrors live src/sim/constants.ts world-pixel geometry (40px setback, 220px half-width vs 110u sim corridor). */
const TURRET_SETBACK_PX = TURRET_Y - DEFENSE_LINE_Y;
const WORLD_LATERAL_SCALE = ((ROAD_RIGHT - ROAD_LEFT) * 0.5) / CORRIDOR_HALF_WIDTH;
export const RAY_HIT_RADIUS = 22;
/** Tighter lateral swath for pierce_slug (accounts for zero unit separation in 1D sim vs 440px highway); in exact 2D world-px #01 fan mode, mirrors live src/sim/turretAdapter.ts:34-37 6.0px projectileRadius + 11.4px fodder mean radius = 17.4px. */
const PIERCE_SLUG_HIT_RADIUS = 11.7;
const PIERCE_SLUG_WORLD_PX_HIT_RADIUS = 17.4;
/** Tighter lateral swath for escalating_lance (mirrors src/sim 4.5px lance + 11.4px fodder mean radius / 2.0 WORLD_LATERAL_SCALE = 7.95u on 440px highway). */
const LANCE_HIT_RADIUS = 7.95;
/** Mirrors src/sim/cardsExpansion.ts ASHLANCE_NATIVE_RAMP_MAX_STACKS = 6. */
const ASHLANCE_NATIVE_RAMP_MAX_STACKS = 6;
/** Lateral aspect ratio for delayed_mortar blast & burn zones (mirrors 67px+14px radius across ~400px live spawn span + 0.75x longitudinal packing vs ±95u 1D corridor). */
const MORTAR_LATERAL_ASPECT = 1.64;
/** Lateral aspect ratio for returning_blade sweep swath (mirrors 14.3px+14px on 440px highway vs 20.3u on ±95u 1D corridor). */
const BLADE_LATERAL_ASPECT = 1.22;
/** Lateral aspect ratio for armor_break_salvage_surge shield pulse (mirrors 215*0.75 + body radius on 440px highway vs ±95u 1D corridor). */
const SALVAGE_LATERAL_ASPECT = 1.92;
const BLADE_MIN_APEX_DIST = 58;
const BLADE_MAX_FLANK_ARC = 24;
const MAX_TIDE_DURATION_SEC = 240;
const DEG_TO_RAD = Math.PI / 180;
const TIER_FR_MULTS: readonly [number, number, number, number] = [
  getThrottleTierSpec(0).fireRateMult,
  getThrottleTierSpec(1).fireRateMult,
  getThrottleTierSpec(2).fireRateMult,
  getThrottleTierSpec(3).fireRateMult,
];
const TIER_HEAT_MULTS: readonly [number, number, number, number] = [
  getThrottleTierSpec(0).heatPerShotMult,
  getThrottleTierSpec(1).heatPerShotMult,
  getThrottleTierSpec(2).heatPerShotMult,
  getThrottleTierSpec(3).heatPerShotMult,
];
const TIERS_3210: readonly ThrottleTier[] = [3, 2, 1, 0];
const TIERS_210: readonly ThrottleTier[] = [2, 1, 0];
const TIERS_10: readonly ThrottleTier[] = [1, 0];

export const SKILL_PROFILES = ['novice', 'tactical', 'ace'] as const;
export type SkillProfile = (typeof SKILL_PROFILES)[number];

export interface RunTelemetry {
  readonly shotsFired: number;
  readonly overheats: number;
  readonly shockwaveHits: number;
  readonly ricochetHits: number;
  readonly burnDamage: number;
  readonly pierceBonusHits: number;
  readonly closeRangePelletHits: number;
  readonly falloffPelletHits: number;
  readonly escalatingPierceBonusDamage: number;
  readonly returnBladeHits: number;
  readonly cleanTideClears: number;
  readonly totalKills: number;
  readonly hullDamageTaken: number;
  readonly hullRepaired: number;
  readonly heatVentedOnKill: number;
  readonly lockSecShavedOnKill: number;
  readonly splitProjectilesFired: number;
  readonly overdriveActiveTicks: number;
  readonly wagerOverclockTides: number;
  readonly extraDraftOffersEarned: number;
  readonly coldBoreShots: number;
  readonly chargedShotsFired: number;
  readonly polarityShotsFired: number;
  readonly corpseShrapnelHits: number;
  readonly snaredHits: number;
  readonly longRangeBonusHits: number;
  readonly aegisBlocks: number;
  readonly fieldRepairHp: number;
  readonly fieldRepairEmpowerShots: number;
  readonly counterSalvoHits: number;
  readonly ventBarriersEarned: number;
  readonly armorSalvagePulses: number;
  readonly chokepointTides: number;
  readonly offspringHarvestStacks: number;
  readonly fragilityPactTides: number;
  readonly fragilityHeatRefunded: number;
  readonly peakConcurrent: number;
  readonly maxEnemyAbsY: number;
  readonly heatFlareVentDeflects: number;
  readonly ironspineP1ShieldShatters: number;
  readonly bareCoreBackfires: number;
}

export interface TideRunStats {
  readonly tideNumber: number;
  readonly cleared: boolean;
  readonly avgConcurrent: number;
  readonly peakConcurrent: number;
  readonly hullDamageTaken: number;
  readonly durationSec: number;
}

export interface RunResult {
  readonly turretId: TurretId;
  readonly profile: SkillProfile;
  readonly seed: number;
  readonly won: boolean;
  readonly tideReached: number;
  readonly tidesCleared: number;
  readonly remainingHp: number;
  readonly cardsPicked: readonly string[];
  readonly cardsOffered: readonly string[];
  readonly telemetry: RunTelemetry;
  readonly tideStats: readonly TideRunStats[];
}

export interface SimulateRunOptions {
  readonly data: GameDataBundle;
  readonly turretId: TurretId;
  readonly seed: number;
  readonly profile?: SkillProfile;
  /** Pre-equipped cards granted before Tide 1. */
  readonly startingCardIds?: readonly string[];
  /** Enable between-tide 3-choice drafting (default true). */
  readonly enableDraft?: boolean;
  /** Maximum number of drafted picks (rule cards + field tunings) in a run (default Infinity). */
  readonly maxDrafts?: number;
  /** Maximum number of drafted rule cards (excludes startingCardIds & field tunings; default Infinity). */
  readonly maxRuleCardDrafts?: number;
  /** When true, skip the first rule-card draft (Tide 1) so a 1-card startingCardIds test maintains exact 1:1 card count parity on every Tide 2..20. */
  readonly skipFirstRuleCardDraft?: boolean;
}

export interface TurretBatchStats {
  readonly turretId: TurretId;
  readonly runs: number;
  readonly wins: number;
  readonly winRate: number;
  readonly avgTideReached: number;
  readonly avgRemainingHpOnWin: number;
  readonly avgShotsFired: number;
  readonly avgOverheats: number;
  readonly avgPierceBonusHits: number;
  readonly avgCloseRangePelletHits: number;
  readonly avgFalloffPelletHits: number;
  readonly avgEscalatingPierceBonusDamage: number;
  readonly avgReturnBladeHits: number;
  readonly avgBurnDamage: number;
  readonly avgShockwaveHits: number;
  readonly avgRicochetHits: number;
  readonly avgCleanTideClears: number;
  readonly avgTotalKills: number;
}

export interface CardBatchStats {
  readonly cardId: string;
  readonly name: string;
  readonly runsOffered: number;
  readonly runsPicked: number;
  readonly offerRate: number;
  readonly pickRateWhenOffered: number;
  readonly winRateWhenPicked: number;
}

export interface TideBatchStats {
  readonly tideNumber: number;
  readonly runsReached: number;
  readonly clearRate: number;
  readonly avgConcurrent: number;
  readonly avgPeakConcurrent: number;
  readonly maxPeakConcurrent: number;
  readonly avgHullDmg: number;
  readonly hullDmgRate: number;
}

export interface BatchSummary {
  readonly runs: number;
  readonly baseSeed: number;
  readonly profile: SkillProfile;
  readonly turretFilter: TurretId | 'all';
  readonly overallWinRate: number;
  readonly avgTideReached: number;
  /** Length 20: fraction of runs that cleared Tide 1..20 (index 0 = Tide 1 cleared). */
  readonly tideSurvivalCurve: readonly number[];
  readonly byTide: readonly TideBatchStats[];
  readonly globalPeakConcurrent: number;
  readonly byTurret: readonly TurretBatchStats[];
  readonly byCard: readonly CardBatchStats[];
  readonly fingerprintHash: string;
}

export interface RunBatchOptions {
  readonly data: GameDataBundle;
  readonly runs: number;
  readonly baseSeed: number;
  readonly profile?: SkillProfile;
  readonly turretFilter?: TurretId | 'all';
  readonly startingCardIds?: readonly string[];
  readonly enableDraft?: boolean;
  readonly maxDrafts?: number;
  readonly maxRuleCardDrafts?: number;
  readonly skipFirstRuleCardDraft?: boolean;
}

interface CompiledCardMods {
  hasSplitProjectile: boolean;
  projectileCountMult: number;
  spreadAddDeg: number;
  splitDamageMult: number;
  pierceDelta: number;
  blastRadiusMult: number;

  hasKillHeatVent: boolean;
  killHeatRefund: number;
  killHeatRefundMaxPerSec: number;
  killOverheatLockCutSec: number;
  killOverheatLockCutMaxRatio: number;
  passiveCoolMult: number;

  hasMissingHpOverdrive: boolean;
  fireRatePer10PctMissing: number;
  heatPerShotPer10PctMissing: number;
  tideRepairMult: number;

  hasOverheatShockwave: boolean;
  shockwaveDamage: number;
  shockwaveRadius: number;
  shockwaveKnockback: number;
  shockwaveArmorShred: number;
  shockwaveExtraLockSec: number;
  overheatHeatPerShotMult: number;

  hasRicochet: boolean;
  ricochetBounces: number;
  ricochetSearchRadius: number;
  ricochetBouncedDamageMult: number;
  ricochetDirectDamageMult: number;

  hasTideRushWager: boolean;
  wagerSpawnRateMult: number;
  enemySpeedMult: number;
  breachIncomingDamageMult: number;
  allIncomingDamageMult: number;
  wagerCleanClearMaxHullLossRatio: number;
  wagerCleanArmorShredBonus: number;
  wagerCleanDamageBonus: number;
  wagerCleanExtraDraftChoices: number;

  hasColdBore: boolean;
  coldBoreColdThreshold: number;
  coldBoreColdDamageMult: number;
  coldBoreColdShieldDamageMult: number;
  coldBoreColdArmorShredBonus: number;
  coldBorePierceBonus: number;
  coldBoreHotThreshold: number;
  coldBoreHotDamageMult: number;

  hasChargeRelease: boolean;
  chargeFireRateMult: number;
  chargeDamageMult: number;
  chargePierceBonus: number;
  chargeKnockbackMult: number;
  chargeHeatPerShotMult: number;

  hasPolarity: boolean;
  polarityOddDamageMult: number;
  polarityOddShieldDamageMult: number;
  polarityOddArmorShredBonus: number;
  polarityOddKnockbackMult: number;
  polarityEvenDamageMult: number;
  polarityEvenKnockbackMult: number;
  polarityEvenArmorShredMult: number;

  hasCorpseShrapnel: boolean;
  corpseShrapnelRadius: number;
  corpseShrapnelMaxHpRatio: number;
  corpseShrapnelArmorShred: number;
  corpseHealthyThreshold: number;
  corpseHealthyDamageMult: number;

  hasImpactSnare: boolean;
  snareSpeedMult: number;
  snareDurationSec: number;
  snareKnockbackMult: number;
  snareDirectDamageMult: number;

  hasLongRangeAccel: boolean;
  longRangeFarThreshold: number;
  longRangeFarDamageMult: number;
  longRangeFarCritChanceBonus: number;
  longRangeFarPierceBonus: number;
  longRangeNearThreshold: number;
  longRangeNearDamageMult: number;

  hasAegisPlate: boolean;
  aegisRechargeSec: number;
  aegisRechargeCutOnKillSec: number;
  aegisMinRechargeSec: number;
  aegisHeatRefundOnBlock: number;
  maxHpMult: number;

  hasFieldRepair: boolean;
  fieldRepairHoldDelaySec: number;
  fieldRepairPerSec: number;
  fieldRepairMaxPerTide: number;
  fieldRepairPostHoldEmpowerSec: number;
  fieldRepairPostHoldDamageMult: number;
  fieldRepairPostHoldArmorShredBonus: number;
  fieldRepairPostHoldMaxVolleys: number;

  hasCounterSalvo: boolean;
  counterSalvoShots: number;
  counterSalvoHeatRefund: number;
  counterSalvoFireStaggerSec: number;
  counterSalvoCooldownSec: number;
  counterSalvoDamageMult: number;

  hasManualVentBarrier: boolean;
  ventBarrierMinPeakHeat: number;
  ventBarrierCoolTargetHeat: number;
  ventBarrierGrant: number;
  ventBarrierMax: number;
  ventBarrierOverheatSelfDamage: number;
  ventBarrierMaxGrantsPerTide: number;

  hasArmorBreakSalvage: boolean;
  salvageExtraArmoredPerTide: number;
  salvageMinExtraTide: number;
  salvagePulseRadius: number;
  salvageNearbyShieldStripRatio: number;
  salvageHullHealOnBreak: number;
  salvageHullHealMaxPerTide: number;

  hasChokepointCompression: boolean;
  spawnWidthMult: number;
  enemyHpMult: number;

  hasSplitterFrenzy: boolean;
  splitterExtraOffspring: number;
  splitterExtraPerTide: number;
  splitterMinExtraTide: number;
  offspringCritChancePerKill: number;
  offspringCritMultPerKill: number;
  offspringMaxStacksPerTide: number;
  offspringKillCritPrimeCooldownSec: number;
  offspringMaxStacksCritArmorShredBonus: number;

  hasMutualFragility: boolean;
  fragilityKillHeatRefund: number;
}

interface ActiveEnemy {
  readonly id: number;
  readonly def: AshlingDef;
  x: number;
  y: number;
  hp: number;
  readonly maxHp: number;
  shield: number;
  attackTimer: number;
  snareTimer: number;
  snareSpeedMult: number;
  readonly isOffspring: boolean;
  summonerBossId?: number;
  alive: boolean;
  readonly tidebringer?: TidebringerDef;
  tbPhaseIdx: number;
  tbStaggerTimer: number;
  tbInterruptStaggerTimer: number;
  tbSummonTimer: number;
  tbSummonsUsed: number;
  tbEscortBacklashCount: number;
  tbPressureTimer: number;
  tbTelegraphTimer: number;
  tbTelegraphDamage: number;
  tbTelegraphShieldDamage: number;
  tbSurgeTimer: number;
  shieldDamageReduction: number;
  knockbackResist: number;
  moveSpeedBase: number;
  stopRange: number;
}

interface ActiveMortarShell {
  tx: number;
  ty: number;
  timer: number;
  blastRadius: number;
  damage: number;
  armorShred: number;
  knockback: number;
  shieldDamageMult: number;
  burnDps: number;
  burnDurationSec: number;
  critPrimed?: boolean;
}

interface ActiveBurnZone {
  x: number;
  y: number;
  radius: number;
  dps: number;
  armorShred: number;
  remainingSec: number;
}

interface ActiveReturningBlade {
  readonly apexDist: number;
  readonly cosA: number;
  readonly sinA: number;
  readonly flankOffset: number;
  readonly sweepRadius: number;
  readonly hoverRadius: number;
  readonly pierce: number;
  readonly outboundBaseDamage: number;
  readonly returnBaseDamage: number;
  readonly armorShred: number;
  readonly knockback: number;
  readonly shieldDamageMult: number;
  readonly outboundHitIds: number[];
  outboundPierceLeft: number;
  hasBounced: boolean;
  timer: number;
  critPrimed?: boolean;
}

function getSimEnemyWorldRadiusPx(e: ActiveEnemy): number {
  if (e.tidebringer !== undefined) {
    const rawRadius = Number((e.tidebringer.bodyRadius * ROAD_TO_WORLD_SCALE).toFixed(4));
    return Math.max(
      BOSS_MIN_COLOSSAL_RADIUS,
      Math.round(rawRadius * BOSS_COLOSSAL_RADIUS_SCALE),
    );
  }
  switch (e.def.id) {
    case 'ash-mite':
      return 10;
    case 'cinder-dart':
      return 11;
    case 'ash-dragger':
      return 12;
    case 'ember-spitter':
    case 'scorch-hexer':
      return 14;
    case 'fissure-husk':
      return 15;
    case 'cinder-brood':
      return 16;
    case 'kiln-ram':
      return 18;
    default:
      break;
  }
  switch (e.def.archetype) {
    case 'armored':
      return 20;
    case 'spitter':
      return 14;
    case 'splitter':
      return 15;
    case 'sprinter':
      return 11;
    default:
      return 12;
  }
}

function getBladeEnemyRadius(e: ActiveEnemy): number {
  // Scale world px radii into sim.ts road-Y corridor units (440px highway / 220 road-Y = 2.0x)
  if (e.tidebringer !== undefined) {
    return Math.max(22, Math.round(e.tidebringer.bodyRadius * 0.55));
  }
  switch (e.def.id) {
    case 'ash-mite':
      return 5;
    case 'cinder-dart':
      return 5.5;
    case 'ash-dragger':
      return 6;
    case 'ember-spitter':
    case 'scorch-hexer':
      return 7;
    case 'fissure-husk':
      return 7.5;
    case 'cinder-brood':
      return 8;
    case 'kiln-ram':
      return 9;
    case 'slag-aegis':
      return 10;
    default:
      break;
  }
  switch (e.def.archetype) {
    case 'armored':
      return 10;
    case 'splitter':
      return 7.5;
    case 'spitter':
      return 7;
    case 'sprinter':
      return 5.5;
    default:
      return 6;
  }
}

interface SpawnEvent {
  readonly spawnTime: number;
  readonly order: number;
  readonly ashlingDef: AshlingDef;
}

interface MutableTelemetry {
  shotsFired: number;
  overheats: number;
  shockwaveHits: number;
  ricochetHits: number;
  burnDamage: number;
  pierceBonusHits: number;
  closeRangePelletHits: number;
  falloffPelletHits: number;
  escalatingPierceBonusDamage: number;
  returnBladeHits: number;
  cleanTideClears: number;
  totalKills: number;
  hullDamageTaken: number;
  hullRepaired: number;
  heatVentedOnKill: number;
  lockSecShavedOnKill: number;
  splitProjectilesFired: number;
  overdriveActiveTicks: number;
  wagerOverclockTides: number;
  extraDraftOffersEarned: number;
  coldBoreShots: number;
  chargedShotsFired: number;
  polarityShotsFired: number;
  corpseShrapnelHits: number;
  snaredHits: number;
  longRangeBonusHits: number;
  aegisBlocks: number;
  fieldRepairHp: number;
  fieldRepairEmpowerShots: number;
  counterSalvoHits: number;
  ventBarriersEarned: number;
  armorSalvagePulses: number;
  chokepointTides: number;
  offspringHarvestStacks: number;
  fragilityPactTides: number;
  fragilityHeatRefunded: number;
  peakConcurrent: number;
  maxEnemyAbsY: number;
  heatFlareVentDeflects: number;
  ironspineP1ShieldShatters: number;
  bareCoreBackfires: number;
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

function roadToWorldDistPx(x: number, y: number): number {
  const dy = TURRET_SETBACK_PX + x * ROAD_TO_WORLD_SCALE;
  const dx = y * WORLD_LATERAL_SCALE;
  return Math.sqrt(dx * dx + dy * dy);
}

function worldRangePxToCenterlineRoad(rangePx: number): number {
  return Math.max(0, (rangePx - TURRET_SETBACK_PX) / ROAD_TO_WORLD_SCALE);
}

function computeDistanceDamageMult(distPx: number, stats: TurretStats): number {
  if (stats.farRangeDamageMult >= 1 || distPx <= stats.optimalRangeMax) {
    return 1;
  }
  const span = stats.range - stats.optimalRangeMax;
  if (span <= 0) {
    return stats.farRangeDamageMult;
  }
  const t = clamp((distPx - stats.optimalRangeMax) / span, 0, 1);
  return 1 - t * (1 - stats.farRangeDamageMult);
}

function compileCardMods(cards: readonly UpgradeCardDef[]): CompiledCardMods {
  const mods: CompiledCardMods = {
    hasSplitProjectile: false,
    projectileCountMult: 1,
    spreadAddDeg: 0,
    splitDamageMult: 1,
    pierceDelta: 0,
    blastRadiusMult: 1,

    hasKillHeatVent: false,
    killHeatRefund: 0,
    killHeatRefundMaxPerSec: Number.POSITIVE_INFINITY,
    killOverheatLockCutSec: 0,
    killOverheatLockCutMaxRatio: 1,
    passiveCoolMult: 1,

    hasMissingHpOverdrive: false,
    fireRatePer10PctMissing: 0,
    heatPerShotPer10PctMissing: 0,
    tideRepairMult: 1,

    hasOverheatShockwave: false,
    shockwaveDamage: 0,
    shockwaveRadius: 0,
    shockwaveKnockback: 0,
    shockwaveArmorShred: 0,
    shockwaveExtraLockSec: 0,
    overheatHeatPerShotMult: 1,

    hasRicochet: false,
    ricochetBounces: 0,
    ricochetSearchRadius: 0,
    ricochetBouncedDamageMult: 1,
    ricochetDirectDamageMult: 1,

    hasTideRushWager: false,
    wagerSpawnRateMult: 1,
    enemySpeedMult: 1,
    breachIncomingDamageMult: 1,
    allIncomingDamageMult: 1,
    wagerCleanClearMaxHullLossRatio: 0,
    wagerCleanArmorShredBonus: 0,
    wagerCleanDamageBonus: 0,
    wagerCleanExtraDraftChoices: 0,

    hasColdBore: false,
    coldBoreColdThreshold: 0,
    coldBoreColdDamageMult: 1,
    coldBoreColdShieldDamageMult: 1,
    coldBoreColdArmorShredBonus: 0,
    coldBorePierceBonus: 0,
    coldBoreHotThreshold: HEAT_MAX,
    coldBoreHotDamageMult: 1,

    hasChargeRelease: false,
    chargeFireRateMult: 1,
    chargeDamageMult: 1,
    chargePierceBonus: 0,
    chargeKnockbackMult: 1,
    chargeHeatPerShotMult: 1,

    hasPolarity: false,
    polarityOddDamageMult: 1,
    polarityOddShieldDamageMult: 1,
    polarityOddArmorShredBonus: 0,
    polarityOddKnockbackMult: 1,
    polarityEvenDamageMult: 1,
    polarityEvenKnockbackMult: 1,
    polarityEvenArmorShredMult: 1,

    hasCorpseShrapnel: false,
    corpseShrapnelRadius: 0,
    corpseShrapnelMaxHpRatio: 0,
    corpseShrapnelArmorShred: 0,
    corpseHealthyThreshold: 1,
    corpseHealthyDamageMult: 1,

    hasImpactSnare: false,
    snareSpeedMult: 1,
    snareDurationSec: 0,
    snareKnockbackMult: 1,
    snareDirectDamageMult: 1,

    hasLongRangeAccel: false,
    longRangeFarThreshold: ROAD_LENGTH,
    longRangeFarDamageMult: 1,
    longRangeFarCritChanceBonus: 0,
    longRangeFarPierceBonus: 0,
    longRangeNearThreshold: 0,
    longRangeNearDamageMult: 1,

    hasAegisPlate: false,
    aegisRechargeSec: Number.POSITIVE_INFINITY,
    aegisRechargeCutOnKillSec: 0,
    aegisMinRechargeSec: Number.POSITIVE_INFINITY,
    aegisHeatRefundOnBlock: 0,
    maxHpMult: 1,

    hasFieldRepair: false,
    fieldRepairHoldDelaySec: Number.POSITIVE_INFINITY,
    fieldRepairPerSec: 0,
    fieldRepairMaxPerTide: Number.POSITIVE_INFINITY,
    fieldRepairPostHoldEmpowerSec: 0,
    fieldRepairPostHoldDamageMult: 1,
    fieldRepairPostHoldArmorShredBonus: 0,
    fieldRepairPostHoldMaxVolleys: 0,

    hasCounterSalvo: false,
    counterSalvoShots: 0,
    counterSalvoHeatRefund: 0,
    counterSalvoFireStaggerSec: 0,
    counterSalvoCooldownSec: 0,
    counterSalvoDamageMult: 1,

    hasManualVentBarrier: false,
    ventBarrierMinPeakHeat: HEAT_MAX,
    ventBarrierCoolTargetHeat: 0,
    ventBarrierGrant: 0,
    ventBarrierMax: 0,
    ventBarrierOverheatSelfDamage: 0,
    ventBarrierMaxGrantsPerTide: Number.POSITIVE_INFINITY,

    hasArmorBreakSalvage: false,
    salvageExtraArmoredPerTide: 0,
    salvageMinExtraTide: Number.POSITIVE_INFINITY,
    salvagePulseRadius: 0,
    salvageNearbyShieldStripRatio: 0,
    salvageHullHealOnBreak: 0,
    salvageHullHealMaxPerTide: 0,

    hasChokepointCompression: false,
    spawnWidthMult: 1,
    enemyHpMult: 1,

    hasSplitterFrenzy: false,
    splitterExtraOffspring: 0,
    splitterExtraPerTide: 0,
    splitterMinExtraTide: Number.POSITIVE_INFINITY,
    offspringCritChancePerKill: 0,
    offspringCritMultPerKill: 0,
    offspringMaxStacksPerTide: 0,
    offspringKillCritPrimeCooldownSec: 0,
    offspringMaxStacksCritArmorShredBonus: 0,

    hasMutualFragility: false,
    fragilityKillHeatRefund: 0,
  };

  for (const card of cards) {
    for (const effect of card.ruleHook.effects) {
      switch (effect.kind) {
        case 'split_projectile':
          mods.hasSplitProjectile = true;
          mods.projectileCountMult *= effect.countMultiplier;
          mods.spreadAddDeg += effect.spreadAddDeg;
          mods.splitDamageMult *= effect.damageMultiplier;
          mods.pierceDelta += effect.pierceDelta;
          mods.blastRadiusMult *= effect.blastRadiusMultiplier;
          break;
        case 'kill_heat_vent':
          mods.hasKillHeatVent = true;
          mods.killHeatRefund += effect.heatRefund;
          if (effect.maxHeatRefundPerSec !== undefined) {
            mods.killHeatRefundMaxPerSec = Number.isFinite(mods.killHeatRefundMaxPerSec)
              ? mods.killHeatRefundMaxPerSec + effect.maxHeatRefundPerSec
              : effect.maxHeatRefundPerSec;
          }
          mods.killOverheatLockCutSec += effect.overheatLockCutSec;
          const lockCutRatio = effect.maxLockCutRatio ?? 0.5;
          mods.killOverheatLockCutMaxRatio = Math.min(
            mods.killOverheatLockCutMaxRatio,
            lockCutRatio,
          );
          mods.passiveCoolMult *= effect.passiveCoolMultiplier;
          break;
        case 'missing_hp_overdrive':
          mods.hasMissingHpOverdrive = true;
          mods.fireRatePer10PctMissing += effect.fireRatePer10PctMissing;
          mods.heatPerShotPer10PctMissing += effect.heatPerShotPer10PctMissing;
          mods.tideRepairMult *= effect.tideRepairMultiplier;
          break;
        case 'overheat_blast':
          mods.hasOverheatShockwave = true;
          mods.shockwaveDamage += effect.damage;
          mods.shockwaveRadius = Math.max(mods.shockwaveRadius, effect.radius);
          mods.shockwaveKnockback += effect.knockback;
          mods.shockwaveArmorShred = Math.min(1, Math.max(mods.shockwaveArmorShred, effect.armorShred));
          mods.shockwaveExtraLockSec += effect.extraLockSec;
          if (effect.heatPerShotMultiplier !== undefined) {
            mods.overheatHeatPerShotMult *= effect.heatPerShotMultiplier;
          }
          break;
        case 'ricochet_on_hit':
          mods.hasRicochet = true;
          mods.ricochetBounces += effect.bounces;
          mods.ricochetSearchRadius = Math.max(mods.ricochetSearchRadius, effect.searchRadius);
          mods.ricochetBouncedDamageMult *= effect.bouncedDamageMultiplier;
          mods.ricochetDirectDamageMult *= effect.directDamageMultiplier;
          break;
        case 'tide_rush_wager':
          mods.hasTideRushWager = true;
          mods.wagerSpawnRateMult *= effect.spawnRateMultiplier;
          mods.enemySpeedMult *= effect.enemySpeedMultiplier;
          mods.breachIncomingDamageMult *= effect.breachDamageTakenMultiplier;
          if (effect.cleanClearMaxHullLossRatio !== undefined) {
            mods.wagerCleanClearMaxHullLossRatio = Math.max(
              mods.wagerCleanClearMaxHullLossRatio,
              effect.cleanClearMaxHullLossRatio,
            );
          }
          mods.wagerCleanArmorShredBonus = Math.min(
            1,
            mods.wagerCleanArmorShredBonus + effect.cleanClearNextTideArmorShredBonus,
          );
          mods.wagerCleanDamageBonus += effect.cleanClearNextTideDamageBonus;
          mods.wagerCleanExtraDraftChoices += effect.cleanClearExtraDraftChoices;
          break;
        case 'cold_bore_burst':
          mods.coldBoreColdThreshold = mods.hasColdBore
            ? Math.min(mods.coldBoreColdThreshold, effect.coldThreshold)
            : effect.coldThreshold;
          mods.coldBoreHotThreshold = mods.hasColdBore
            ? Math.max(mods.coldBoreHotThreshold, effect.hotThreshold)
            : effect.hotThreshold;
          mods.hasColdBore = true;
          mods.coldBoreColdDamageMult *= effect.coldDamageMultiplier;
          if (
            effect.coldShieldDamageMultiplier !== undefined &&
            Number.isFinite(effect.coldShieldDamageMultiplier) &&
            effect.coldShieldDamageMultiplier > 1
          ) {
            // [Commit 6J / R58-SYS-3] Mirror live src/sim/upgrades.ts:2071,2080 [1.0, 1.60] clamp on both input and cumulative product
            mods.coldBoreColdShieldDamageMult = clamp(
              mods.coldBoreColdShieldDamageMult * clamp(effect.coldShieldDamageMultiplier, 1, 1.6),
              1,
              1.6,
            );
          }
          mods.coldBoreColdArmorShredBonus = Math.min(
            1,
            mods.coldBoreColdArmorShredBonus + effect.coldArmorShredBonus,
          );
          if (
            effect.coldPierceBonus !== undefined &&
            Number.isFinite(effect.coldPierceBonus) &&
            effect.coldPierceBonus > 0
          ) {
            const nextColdPierce = clamp(Math.floor(effect.coldPierceBonus), 0, 1);
            if (nextColdPierce > 0) {
              mods.coldBorePierceBonus = Math.min(1, mods.coldBorePierceBonus + nextColdPierce);
            }
          }
          mods.coldBoreHotDamageMult *= effect.hotDamageMultiplier;
          mods.passiveCoolMult *= effect.passiveCoolMultiplier;
          break;
        case 'charge_release_cadence':
          mods.hasChargeRelease = true;
          mods.chargeFireRateMult *= effect.fireRateMultiplier;
          mods.chargeDamageMult *= effect.damageMultiplier;
          mods.chargePierceBonus += effect.pierceBonus;
          mods.chargeKnockbackMult *= effect.knockbackMultiplier;
          mods.chargeHeatPerShotMult *= effect.heatPerShotMultiplier;
          break;
        case 'alternating_salvo_polarity':
          mods.hasPolarity = true;
          mods.polarityOddDamageMult *= effect.oddDamageMultiplier;
          if (
            effect.oddShieldDamageMultiplier !== undefined &&
            Number.isFinite(effect.oddShieldDamageMultiplier) &&
            effect.oddShieldDamageMultiplier > 1
          ) {
            // [Commit 6V / R71-1] Mirror cold_bore_burst [1.0, 1.60] clamp on optional odd-shot anti-shield multiplier
            mods.polarityOddShieldDamageMult = clamp(
              mods.polarityOddShieldDamageMult * clamp(effect.oddShieldDamageMultiplier, 1, 1.6),
              1,
              1.6,
            );
          }
          mods.polarityOddArmorShredBonus = Math.min(
            1,
            mods.polarityOddArmorShredBonus + effect.oddArmorShredBonus,
          );
          mods.polarityOddKnockbackMult *= effect.oddKnockbackMultiplier;
          mods.polarityEvenDamageMult *= effect.evenDamageMultiplier;
          mods.polarityEvenKnockbackMult *= effect.evenKnockbackMultiplier;
          mods.polarityEvenArmorShredMult *= effect.evenArmorShredMultiplier;
          break;
        case 'corpse_shrapnel_burst':
          mods.corpseHealthyThreshold = mods.hasCorpseShrapnel
            ? Math.min(mods.corpseHealthyThreshold, effect.healthyTargetThreshold)
            : effect.healthyTargetThreshold;
          mods.hasCorpseShrapnel = true;
          mods.corpseShrapnelRadius = Math.max(mods.corpseShrapnelRadius, effect.radius);
          mods.corpseShrapnelMaxHpRatio += effect.maxHpDamageRatio;
          mods.corpseShrapnelArmorShred = Math.min(
            1,
            Math.max(mods.corpseShrapnelArmorShred, effect.armorShred),
          );
          mods.corpseHealthyDamageMult *= effect.healthyTargetDamageMultiplier;
          break;
        case 'impact_snare_anchor':
          mods.snareSpeedMult = mods.hasImpactSnare
            ? Math.min(mods.snareSpeedMult, effect.slowSpeedMultiplier)
            : effect.slowSpeedMultiplier;
          mods.hasImpactSnare = true;
          mods.snareDurationSec = Math.max(mods.snareDurationSec, effect.durationSec);
          mods.snareKnockbackMult *= effect.knockbackMultiplier;
          mods.snareDirectDamageMult *= effect.directDamageMultiplier;
          break;
        case 'long_range_acceleration':
          mods.longRangeFarThreshold = mods.hasLongRangeAccel
            ? Math.min(mods.longRangeFarThreshold, effect.farThreshold)
            : effect.farThreshold;
          mods.longRangeNearThreshold = mods.hasLongRangeAccel
            ? Math.max(mods.longRangeNearThreshold, effect.nearThreshold)
            : effect.nearThreshold;
          mods.hasLongRangeAccel = true;
          mods.longRangeFarDamageMult *= effect.farDamageMultiplier;
          mods.longRangeFarCritChanceBonus = Math.min(
            1,
            mods.longRangeFarCritChanceBonus + effect.farCritChanceBonus,
          );
          if (effect.farPierceBonus !== undefined && Number.isFinite(effect.farPierceBonus)) {
            const nextFarPierce = clamp(Math.floor(effect.farPierceBonus), 0, 2);
            if (nextFarPierce > 0) {
              mods.longRangeFarPierceBonus = Math.min(2, mods.longRangeFarPierceBonus + nextFarPierce);
            }
          }
          mods.longRangeNearDamageMult *= effect.nearDamageMultiplier;
          break;
        case 'regenerating_aegis_plate':
          mods.aegisRechargeSec = mods.hasAegisPlate
            ? Math.min(mods.aegisRechargeSec, effect.rechargeSec)
            : effect.rechargeSec;
          if (
            effect.rechargeCutOnKillSec !== undefined &&
            Number.isFinite(effect.rechargeCutOnKillSec) &&
            effect.rechargeCutOnKillSec > 0
          ) {
            mods.aegisRechargeCutOnKillSec = clamp(
              mods.aegisRechargeCutOnKillSec + effect.rechargeCutOnKillSec,
              0,
              1.5,
            );
            const minLower = Math.min(mods.aegisRechargeSec, 1.5);
            const floorCandidate =
              effect.minRechargeSec !== undefined && Number.isFinite(effect.minRechargeSec)
                ? clamp(effect.minRechargeSec, minLower, mods.aegisRechargeSec)
                : Math.min(mods.aegisRechargeSec, 2.0);
            mods.aegisMinRechargeSec = Math.min(mods.aegisMinRechargeSec, floorCandidate);
          }
          if (
            effect.heatRefundOnBlock !== undefined &&
            Number.isFinite(effect.heatRefundOnBlock) &&
            effect.heatRefundOnBlock > 0
          ) {
            mods.aegisHeatRefundOnBlock = clamp(
              mods.aegisHeatRefundOnBlock + effect.heatRefundOnBlock,
              0,
              40,
            );
          }
          mods.hasAegisPlate = true;
          mods.maxHpMult *= effect.maxHpMultiplier;
          break;
        case 'hold_fire_field_repair':
          mods.fieldRepairHoldDelaySec = mods.hasFieldRepair
            ? Math.min(mods.fieldRepairHoldDelaySec, effect.holdDelaySec)
            : effect.holdDelaySec;
          mods.hasFieldRepair = true;
          mods.fieldRepairPerSec += effect.repairPerSec;
          mods.tideRepairMult *= effect.tideRepairMultiplier;
          if (effect.maxRepairPerTide !== undefined) {
            mods.fieldRepairMaxPerTide = Number.isFinite(mods.fieldRepairMaxPerTide)
              ? mods.fieldRepairMaxPerTide + effect.maxRepairPerTide
              : effect.maxRepairPerTide;
          }
          if (
            effect.postHoldEmpowerSec !== undefined &&
            Number.isFinite(effect.postHoldEmpowerSec) &&
            effect.postHoldEmpowerSec > 0
          ) {
            mods.fieldRepairPostHoldEmpowerSec = clamp(
              mods.fieldRepairPostHoldEmpowerSec + clamp(effect.postHoldEmpowerSec, 0, 2.0),
              0,
              2.0,
            );
            const nextMaxVolleys =
              effect.postHoldMaxVolleys !== undefined && Number.isFinite(effect.postHoldMaxVolleys)
                ? clamp(Math.floor(effect.postHoldMaxVolleys), 1, MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS)
                : MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS;
            mods.fieldRepairPostHoldMaxVolleys = clamp(
              mods.fieldRepairPostHoldMaxVolleys + nextMaxVolleys,
              1,
              MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS,
            );
          }
          if (
            effect.postHoldDamageMultiplier !== undefined &&
            Number.isFinite(effect.postHoldDamageMultiplier) &&
            effect.postHoldDamageMultiplier > 1
          ) {
            mods.fieldRepairPostHoldDamageMult = clamp(
              mods.fieldRepairPostHoldDamageMult * clamp(effect.postHoldDamageMultiplier, 1, 1.35),
              1,
              1.35,
            );
          }
          if (
            effect.postHoldArmorShredBonus !== undefined &&
            Number.isFinite(effect.postHoldArmorShredBonus) &&
            effect.postHoldArmorShredBonus > 0
          ) {
            mods.fieldRepairPostHoldArmorShredBonus = clamp(
              mods.fieldRepairPostHoldArmorShredBonus + clamp(effect.postHoldArmorShredBonus, 0, 0.25),
              0,
              0.25,
            );
          }
          break;
        case 'hit_triggered_counter_salvo':
          mods.hasCounterSalvo = true;
          mods.counterSalvoShots += effect.counterShots;
          mods.counterSalvoHeatRefund += effect.heatRefundOnHit;
          mods.counterSalvoFireStaggerSec += effect.fireStaggerSec;
          if (effect.counterCooldownSec !== undefined) {
            mods.counterSalvoCooldownSec = Math.max(
              mods.counterSalvoCooldownSec,
              effect.counterCooldownSec,
            );
          }
          if (effect.counterDamageMultiplier !== undefined) {
            mods.counterSalvoDamageMult *= effect.counterDamageMultiplier;
          }
          break;
        case 'manual_vent_barrier':
          mods.ventBarrierMinPeakHeat = mods.hasManualVentBarrier
            ? Math.min(mods.ventBarrierMinPeakHeat, effect.minPeakHeat)
            : effect.minPeakHeat;
          mods.ventBarrierCoolTargetHeat = mods.hasManualVentBarrier
            ? Math.max(mods.ventBarrierCoolTargetHeat, effect.coolTargetHeat)
            : effect.coolTargetHeat;
          mods.hasManualVentBarrier = true;
          mods.ventBarrierGrant += effect.barrierGrant;
          mods.ventBarrierMax += effect.maxBarrier;
          mods.ventBarrierOverheatSelfDamage += effect.overheatSelfDamage;
          if (effect.maxGrantsPerTide !== undefined) {
            mods.ventBarrierMaxGrantsPerTide = Number.isFinite(mods.ventBarrierMaxGrantsPerTide)
              ? mods.ventBarrierMaxGrantsPerTide + effect.maxGrantsPerTide
              : effect.maxGrantsPerTide;
          }
          break;
        case 'armor_break_salvage_surge':
          mods.hasArmorBreakSalvage = true;
          mods.salvageExtraArmoredPerTide += effect.extraArmoredPerTide;
          mods.salvageMinExtraTide = Math.min(mods.salvageMinExtraTide, effect.minExtraTide);
          mods.salvagePulseRadius = Math.max(mods.salvagePulseRadius, effect.pulseRadius);
          mods.salvageNearbyShieldStripRatio = Math.min(
            1,
            Math.max(mods.salvageNearbyShieldStripRatio, effect.nearbyShieldStripRatio),
          );
          mods.salvageHullHealOnBreak += effect.hullHealOnBreak;
          if (
            effect.maxHealPerTide !== undefined &&
            Number.isFinite(effect.maxHealPerTide) &&
            effect.maxHealPerTide > 0
          ) {
            const cap = clamp(effect.maxHealPerTide, 0, 1_000_000);
            mods.salvageHullHealMaxPerTide =
              Math.round((mods.salvageHullHealMaxPerTide + cap) * 100) / 100;
          }
          break;
        case 'corridor_chokepoint_compression':
          mods.hasChokepointCompression = true;
          mods.spawnWidthMult *= effect.spawnWidthMultiplier;
          mods.enemyHpMult *= effect.enemyHpMultiplier;
          break;
        case 'splitter_frenzy_harvest':
          mods.hasSplitterFrenzy = true;
          mods.splitterExtraOffspring += effect.extraOffspringPerSplit;
          mods.splitterExtraPerTide += effect.extraSplittersPerTide;
          mods.splitterMinExtraTide = Math.min(mods.splitterMinExtraTide, effect.minExtraTide);
          mods.offspringCritChancePerKill += effect.critChancePerOffspringKill;
          mods.offspringCritMultPerKill += effect.critMultPerOffspringKill;
          mods.offspringMaxStacksPerTide = Math.max(
            mods.offspringMaxStacksPerTide,
            effect.maxStacksPerTide,
          );
          if (
            effect.offspringKillCritPrimeCooldownSec !== undefined &&
            Number.isFinite(effect.offspringKillCritPrimeCooldownSec) &&
            effect.offspringKillCritPrimeCooldownSec > 0
          ) {
            const nextPrimeCd = clamp(effect.offspringKillCritPrimeCooldownSec, 0, 60);
            mods.offspringKillCritPrimeCooldownSec =
              mods.offspringKillCritPrimeCooldownSec > 0
                ? Math.min(mods.offspringKillCritPrimeCooldownSec, nextPrimeCd)
                : nextPrimeCd;
          }
          if (
            effect.critArmorShredBonusAtMaxStacks !== undefined &&
            Number.isFinite(effect.critArmorShredBonusAtMaxStacks) &&
            effect.critArmorShredBonusAtMaxStacks > 0
          ) {
            mods.offspringMaxStacksCritArmorShredBonus = clamp(
              mods.offspringMaxStacksCritArmorShredBonus +
                clamp(
                  effect.critArmorShredBonusAtMaxStacks,
                  0,
                  MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
                ),
              0,
              MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
            );
          }
          break;
        case 'mutual_fragility_pact':
          mods.hasMutualFragility = true;
          mods.enemyHpMult *= effect.enemyHpMultiplier;
          mods.allIncomingDamageMult *= effect.incomingDamageMultiplier;
          mods.enemySpeedMult *= effect.enemySpeedMultiplier;
          if (
            effect.killHeatRefund !== undefined &&
            Number.isFinite(effect.killHeatRefund) &&
            effect.killHeatRefund > 0
          ) {
            mods.fragilityKillHeatRefund =
              Math.round(
                clamp(
                  mods.fragilityKillHeatRefund +
                    clamp(effect.killHeatRefund, 0, MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX),
                  0,
                  MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX,
                ) * 10_000,
              ) / 10_000;
          }
          break;
        default: {
          const _exhaustive: never = effect;
          void _exhaustive;
        }
      }
    }
  }

  return mods;
}

function scoreCardForAi(
  card: UpgradeCardDef,
  turret: TurretDef,
  ownedCards: readonly UpgradeCardDef[],
  profile: SkillProfile,
  rng: Rng,
): number {
  if (profile === 'novice') {
    // First-time human loosely notices high-impact cards and avoids glaringly contradictory heat stances, with wide random variance
    let base = 1.0 + card.draftPolicy.powerBudget * 0.025;
    const ownedNovKinds = new Set<string>();
    for (const owned of ownedCards) {
      for (const eff of owned.ruleHook.effects) {
        ownedNovKinds.add(eff.kind);
      }
    }
    for (const eff of card.ruleHook.effects) {
      if (
        (eff.kind === 'cold_bore_burst' &&
          (ownedNovKinds.has('overheat_blast') || ownedNovKinds.has('missing_hp_overdrive'))) ||
        (eff.kind === 'overheat_blast' && ownedNovKinds.has('cold_bore_burst'))
      ) {
        base -= 0.14;
      }
      if (eff.kind === 'cold_bore_burst' || eff.kind === 'mutual_fragility_pact') {
        base -= 0.15;
      }
    }
    return base + rng.range(-0.95, 0.95);
  }

  let score = 1.0 + card.draftPolicy.powerBudget * 0.025;
  let clashPenalty = 0;
  const ownedKinds = new Set<string>();
  let ownedDirectTaxCount = 0;
  for (const owned of ownedCards) {
    for (const eff of owned.ruleHook.effects) {
      ownedKinds.add(eff.kind);
      if (
        eff.kind === 'ricochet_on_hit' ||
        eff.kind === 'corpse_shrapnel_burst' ||
        eff.kind === 'long_range_acceleration' ||
        eff.kind === 'impact_snare_anchor'
      ) {
        ownedDirectTaxCount += 1;
      }
    }
  }

  for (const eff of card.ruleHook.effects) {
    switch (eff.kind) {
      case 'split_projectile':
        switch (turret.delivery) {
          case 'delayed_mortar':
            score += 0.26;
            break;
          case 'breach_scatter':
            score += 0.25;
            break;
          case 'returning_blade':
            score += 0.25;
            break;
          case 'rapid_stream':
            score += 0.2;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? 0.08 : 0.2;
            break;
          case 'pierce_slug':
            score += profile === 'ace' ? 0.12 : 0.25;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('ricochet_on_hit')) {
          score += 0.06;
        }
        break;
      case 'kill_heat_vent':
        switch (turret.delivery) {
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.44 : -0.06;
            break;
          case 'rapid_stream':
            score += 0.05;
            break;
          case 'breach_scatter':
            score += 0.02;
            break;
          case 'returning_blade':
            // [Commit 6M] #02 is tidereel's top-WR sustain card (95.1% WR); relax legacy -0.18 penalty to -0.06 to prevent crowding #10/#06 > 82%
            score += profile === 'ace' ? -0.06 : -0.1;
            break;
          case 'pierce_slug':
            score -= 0.02;
            break;
          case 'escalating_lance':
            score += 0.04;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('cold_bore_burst')) {
          // [R31B-1A] Symmetric anti-synergy with #07 cold_bore_burst (0.66 * 0.92 = 0.607x passive cool)
          clashPenalty -= profile === 'ace' ? 0.16 : 0.12;
        }
        break;
      case 'missing_hp_overdrive':
        switch (turret.delivery) {
          case 'breach_scatter':
            score += 0.07;
            break;
          case 'rapid_stream':
            score += 0.08;
            break;
          case 'pierce_slug':
            score += 0.07;
            break;
          case 'escalating_lance':
            score += 0.04;
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.06 : 0.01;
            break;
          case 'returning_blade':
            // [Commit 6M] Relax legacy -0.20 penalty on #03 (81.6% WR on tidereel) to -0.10 for healthier 14-card pick spread
            score += profile === 'ace' ? -0.1 : 0.03;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('cold_bore_burst')) {
          clashPenalty -= 0.1;
        }
        if (ownedKinds.has('hold_fire_field_repair')) {
          // [Commit 6J] Clash penalty with #14 (mirrors #14 penalizing #03, unscaled clashPenalty vs score)
          clashPenalty -= 0.16;
        }
        if (ownedKinds.has('manual_vent_barrier')) {
          // [Commit 6L / R60-1] Live engine (cardsExpansion.ts:9642) counts #16 barrier toward #03 effective HP, offsetting overdrive
          clashPenalty -= 0.06;
        }
        break;
      case 'overheat_blast':
        if (turret.delivery === 'rapid_stream' && profile === 'ace') {
          score += 0.14;
        } else if (turret.stats.overheatLockSec >= 4.0) {
          score += 0.2;
        } else {
          score += 0.25;
        }
        if (ownedKinds.has('cold_bore_burst')) {
          clashPenalty -= 0.28;
        }
        break;
      case 'ricochet_on_hit':
        switch (turret.delivery) {
          case 'breach_scatter':
            // [Commit 7L] Slight tactical pullback (0.12 -> 0.08) keeps tactical #05 pickRateWhenOffered <= 74% ([R26-D4])
            score += profile === 'ace' ? -0.02 : profile === 'tactical' ? 0.08 : 0.12;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.01 : -0.02;
            break;
          case 'pierce_slug':
            score -= 0.01;
            break;
          case 'escalating_lance':
            score += 0.13;
            break;
          case 'returning_blade':
            score += 0.13;
            break;
          case 'delayed_mortar':
            score += 0.12;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('split_projectile')) {
          score += 0.05;
        }
        break;
      case 'tide_rush_wager':
        if (turret.delivery === 'returning_blade') {
          // [Commit 6M / R60-5] Wager-aware AI lifts #06 on tidereel (+18.8pp -> +6.3pp ablation); relax ace penalty from -0.14 to -0.12
          score += profile === 'ace' ? -0.12 : -0.02;
        } else if (turret.delivery === 'rapid_stream') {
          score += profile === 'ace' ? -0.07 : -0.02;
        } else if (turret.delivery === 'delayed_mortar') {
          // [Commit 6N] #06 is neutral (0.0pp) on cinderlob while rescued #18 is +12.5pp; trim ace weight (0.03 -> -0.06) to hold [R5-C3] <= 82%
          score += profile === 'ace' ? -0.06 : 0.14;
        } else if (turret.delivery === 'pierce_slug') {
          score += profile === 'ace' ? -0.04 : 0;
        } else if (turret.delivery === 'breach_scatter') {
          if (profile === 'ace') {
            score -= 0.05;
          } else {
            clashPenalty -= 0.18;
          }
        } else {
          score += profile === 'ace' ? -0.05 : 0.05;
        }
        if (
          profile === 'ace' &&
          ownedKinds.has('splitter_frenzy_harvest') &&
          !ownedKinds.has('corpse_shrapnel_burst') &&
          !ownedKinds.has('ricochet_on_hit') &&
          !ownedKinds.has('overheat_blast') &&
          !ownedKinds.has('split_projectile')
        ) {
          clashPenalty -= 0.24;
        }
        break;
      case 'cold_bore_burst':
        switch (turret.delivery) {
          case 'pierce_slug':
            score += profile === 'ace' ? 0.05 : 0.06;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? 0.05 : 0.06;
            break;
          case 'returning_blade':
            score += profile === 'ace' ? -0.02 : 0.04;
            break;
          case 'breach_scatter':
            score += profile === 'ace' ? -0.05 : 0.02;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.01 : 0.03;
            break;
          case 'delayed_mortar':
            score += -0.02;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('manual_vent_barrier')) {
          score += 0.02;
        }
        if (
          eff.coldShieldDamageMultiplier !== undefined &&
          eff.coldShieldDamageMultiplier > 1 + 1e-9
        ) {
          // [Commit 6L] Active cold-bore anti-shield multiplier raises #07 draft appeal (and accelerates #17 shield-break triggers)
          score += 0.1 * clamp((eff.coldShieldDamageMultiplier - 1) / 0.45, 0, 1.5);
          if (ownedKinds.has('armor_break_salvage_surge')) {
            score += 0.03;
          }
        }
        if (ownedKinds.has('kill_heat_vent')) {
          // [R31B-1A] Passive cool stacks multiplicatively (0.92 * 0.66 = 0.607x), colliding with cold-bore cycling
          clashPenalty -= profile === 'ace' ? 0.16 : 0.12;
        }
        if (ownedKinds.has('overheat_blast')) {
          clashPenalty -= profile === 'ace' ? 0.34 : 0.24;
        } else if (ownedKinds.has('missing_hp_overdrive')) {
          clashPenalty -= profile === 'ace' ? 0.1 : 0.08;
        }
        break;
      case 'charge_release_cadence':
        switch (turret.delivery) {
          case 'rapid_stream':
            score += profile === 'ace' ? -0.03 : -0.07;
            break;
          case 'breach_scatter':
            score += profile === 'ace' ? -0.03 : -0.07;
            break;
          case 'pierce_slug':
            score += 0.14;
            break;
          case 'returning_blade':
            score += 0.12;
            break;
          case 'escalating_lance':
          case 'delayed_mortar':
            score += 0.1;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (
          (turret.delivery === 'rapid_stream' || turret.delivery === 'breach_scatter') &&
          (ownedKinds.has('cold_bore_burst') || ownedKinds.has('long_range_acceleration'))
        ) {
          score += 0.02;
        }
        break;
      case 'alternating_salvo_polarity':
        switch (turret.delivery) {
          case 'rapid_stream':
            score += 0.14;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? -0.05 : 0.01;
            break;
          case 'breach_scatter':
            score += profile === 'ace' ? -0.05 : -0.1;
            break;
          case 'returning_blade':
            score += profile === 'ace' ? -0.18 : 0.0;
            break;
          case 'pierce_slug':
            score += 0.14;
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.22 : -0.11;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('armor_break_salvage_surge')) {
          score += profile === 'ace' ? 0.01 : 0.04;
        }
        break;
      case 'corpse_shrapnel_burst':
        switch (turret.delivery) {
          case 'delayed_mortar':
            score += 0.07;
            break;
          case 'breach_scatter':
            score += profile === 'ace' ? 0.0 : 0.08;
            break;
          case 'returning_blade':
            // [Commit 6M] Trim tidereel ace weight (-0.14 -> -0.24) to keep per-turret pick ceiling safely <= 82% ([R5-C3])
            score += profile === 'ace' ? -0.24 : -0.06;
            break;
          case 'pierce_slug':
            score += profile === 'ace' ? -0.1 : 0.02;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? 0.05 : 0.11;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.02 : 0.06;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('corridor_chokepoint_compression') || ownedKinds.has('splitter_frenzy_harvest')) {
          score += 0.04;
        }
        break;
      case 'impact_snare_anchor':
        switch (turret.delivery) {
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.2 : -0.08;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? -0.02 : 0.03;
            break;
          case 'returning_blade':
            // [Commit 6W -> Commit 6X] Slight ace pullback (-0.24 -> -0.28) keeps tidereel #11 pick rate <= 82% ([R5-C3])
            score += profile === 'ace' ? -0.28 : -0.06;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? -0.12 : 0.0;
            break;
          case 'breach_scatter':
            score += profile === 'ace' ? -0.04 : -0.05;
            break;
          case 'pierce_slug':
            // [Commit 6L] Slight ace pullback (-0.06) on ridgebreaker (0.0pp ablation) to hold [F2] <= 74%
            score += profile === 'ace' ? -0.06 : 0.0;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('long_range_acceleration')) {
          score += 0.03;
        }
        break;
      case 'long_range_acceleration':
        switch (turret.delivery) {
          case 'pierce_slug':
            score += 0.1;
            break;
          case 'escalating_lance':
            score += 0.12;
            break;
          case 'delayed_mortar':
            score += 0.11;
            break;
          case 'returning_blade':
            score -= 0.04;
            break;
          case 'rapid_stream':
            score += 0.07;
            break;
          case 'breach_scatter':
            score += 0.1;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('impact_snare_anchor')) {
          score += 0.05;
        }
        if (ownedKinds.has('split_projectile')) {
          score -= 0.14;
        }
        break;
      case 'regenerating_aegis_plate':
        score += profile === 'ace' ? -0.07 : 0.02;
        if (turret.delivery === 'escalating_lance') {
          score += 0.02;
        } else if (turret.delivery === 'returning_blade') {
          score += profile === 'ace' ? -0.22 : -0.16;
        } else if (turret.delivery === 'delayed_mortar' && profile === 'ace') {
          score -= 0.28;
        }
        if (ownedKinds.has('tide_rush_wager') || ownedKinds.has('mutual_fragility_pact')) {
          score += 0.05;
        }
        break;
      case 'hold_fire_field_repair': {
        const hasActivePostHoldEmpower =
          eff.postHoldEmpowerSec !== undefined &&
          eff.postHoldEmpowerSec > 0 &&
          ((eff.postHoldDamageMultiplier !== undefined && eff.postHoldDamageMultiplier > 1) ||
            (eff.postHoldArmorShredBonus !== undefined && eff.postHoldArmorShredBonus > 0));
        switch (turret.delivery) {
          case 'breach_scatter':
            score += 0.04;
            break;
          case 'pierce_slug':
            score += profile === 'ace' ? 0.06 : 0.1;
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? (hasActivePostHoldEmpower ? -0.11 : -0.14) : 0.09;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? 0.06 : 0.1;
            break;
          case 'returning_blade':
            score += profile === 'ace' ? -0.19 : -0.02;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.06 : 0.1;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('manual_vent_barrier') || ownedKinds.has('cold_bore_burst')) {
          score += 0.05;
        }
        if (ownedKinds.has('missing_hp_overdrive')) {
          score -= 0.16;
        }
        break;
      }
      case 'hit_triggered_counter_salvo':
        switch (turret.delivery) {
          case 'pierce_slug':
            score += profile === 'ace' ? -0.14 : 0.04;
            break;
          case 'breach_scatter':
            score += profile === 'ace' ? 0.06 : 0.03;
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.24 : -0.05;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? 0.06 : 0.07;
            break;
          case 'returning_blade':
            score += profile === 'ace' ? 0.06 : 0.1;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.06 : 0.1;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('missing_hp_overdrive')) {
          score += 0.05;
        }
        break;
      case 'manual_vent_barrier':
        switch (turret.delivery) {
          case 'breach_scatter':
            score += 0.03;
            break;
          case 'pierce_slug':
            score += profile === 'ace' ? 0.1 : 0.17;
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.18 : -0.1;
            break;
          case 'returning_blade':
            score += profile === 'ace' ? 0.04 : 0.15;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? 0.1 : 0.17;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.1 : 0.16;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('cold_bore_burst') || ownedKinds.has('tide_rush_wager')) {
          score += 0.04;
        }
        if (ownedKinds.has('overheat_blast')) {
          score -= 0.2;
        }
        if (ownedKinds.has('missing_hp_overdrive')) {
          // [Commit 6L / R60-1] Live engine counts #16 barrier toward #03 effective HP
          clashPenalty -= 0.06;
        }
        break;
      case 'armor_break_salvage_surge':
        switch (turret.delivery) {
          case 'pierce_slug':
            score += profile === 'ace' ? 0.02 : 0.08;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? 0.02 : 0.13;
            break;
          case 'breach_scatter':
            score += profile === 'ace' ? 0.02 : 0.14;
            break;
          case 'returning_blade':
            // [Commit 6L] Ablation shows #17 is -12.5pp on tidereel; align ace weight with other tidereel-negative cards (-0.14)
            score += profile === 'ace' ? -0.14 : -0.02;
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.18 : 0.05;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.01 : 0.07;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('alternating_salvo_polarity')) {
          score += 0.05;
        }
        break;
      case 'corridor_chokepoint_compression':
        switch (turret.delivery) {
          case 'escalating_lance':
            score += profile === 'ace' ? 0.12 : 0.19;
            break;
          case 'pierce_slug':
            score += profile === 'ace' ? 0.1 : 0.15;
            break;
          case 'delayed_mortar':
            // [Commit 6N -> 7N] Rescued #18 + live #13 kill-reforge; -0.13 on ace keeps all 13 cinderlob cards <= 82% ([R5-C3])
            score += profile === 'ace' ? -0.13 : 0.01;
            break;
          case 'returning_blade':
            score += 0.17;
            break;
          case 'breach_scatter':
            score += 0.16;
            break;
          case 'rapid_stream':
            score += 0.12;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('corpse_shrapnel_burst') || ownedKinds.has('ricochet_on_hit')) {
          score += 0.06;
        }
        break;
      case 'splitter_frenzy_harvest':
        switch (turret.delivery) {
          case 'rapid_stream':
            score += profile === 'ace' ? -0.04 : 0.08;
            if (
              profile === 'ace' &&
              !ownedKinds.has('corpse_shrapnel_burst') &&
              !ownedKinds.has('ricochet_on_hit') &&
              !ownedKinds.has('split_projectile') &&
              !ownedKinds.has('overheat_blast')
            ) {
              clashPenalty -= 0.14;
            }
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.18 : 0.02;
            break;
          case 'breach_scatter':
            score += 0.1;
            break;
          case 'returning_blade':
            score += profile === 'ace' ? -0.14 : -0.09;
            break;
          case 'escalating_lance':
            score += profile === 'ace' ? -0.04 : 0.1;
            break;
          case 'pierce_slug':
            score += 0.1;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('kill_heat_vent') || ownedKinds.has('corpse_shrapnel_burst')) {
          score += 0.04;
        }
        break;
      case 'mutual_fragility_pact':
        switch (turret.delivery) {
          case 'escalating_lance':
          case 'pierce_slug':
            score += profile === 'ace' ? -0.04 : 0.03;
            break;
          case 'returning_blade':
            // [Commit 6X] Slight ace pullback (-0.26 -> -0.29) keeps tidereel #20 pick rate <= 82% ([R5-C3])
            score += profile === 'ace' ? -0.29 : -0.24;
            break;
          case 'breach_scatter':
            score -= 0.05;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? -0.04 : 0.03;
            break;
          case 'delayed_mortar':
            score += profile === 'ace' ? -0.16 : -0.06;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (profile !== 'ace') {
          score -= 0.04;
          if (turret.delivery === 'breach_scatter') {
            clashPenalty -= 0.16;
          }
        }
        if (ownedKinds.has('regenerating_aegis_plate') || ownedKinds.has('manual_vent_barrier')) {
          score += 0.04;
        }
        break;
      default: {
        const _exhaustive: never = eff;
        void _exhaustive;
      }
    }
    if (
      ownedDirectTaxCount >= 3 &&
      (eff.kind === 'ricochet_on_hit' ||
        eff.kind === 'corpse_shrapnel_burst' ||
        eff.kind === 'long_range_acceleration' ||
        eff.kind === 'impact_snare_anchor')
    ) {
      score -= 0.1;
    }
  }

  // Monotonic draft noise: novice (±0.95) > tactical (±0.56) > ace (±0.48).
  // Intrinsic preferences scale to match the tighter ace noise while anti-synergy clashPenalty remains strongly decisive.
  const scaledScore = 1.0 + (score - 1.0) * 0.42 + clashPenalty;
  const noise = profile === 'ace' ? 0.48 : 0.56;
  return scaledScore + rng.range(-noise, noise);
}

function scoreFieldTuningForAi(
  tuning: FieldTuningDef,
  turret: TurretDef,
  hp: number,
  effectiveMaxHp: number,
  currentArmorShred: number,
  nextTideNumber: number,
  profile: SkillProfile,
  rng: Rng,
): number {
  if (profile === 'novice') {
    const hpRatio = hp / Math.max(1, effectiveMaxHp);
    let score = 1.0;
    if (hpRatio < 0.45 && (tuning.effect.kind === 'hull_repair' || tuning.effect.kind === 'hull_plating')) {
      score += 0.35;
    }
    return score + rng.range(-0.45, 0.45);
  }
  const hpRatio = hp / Math.max(1, effectiveMaxHp);
  let score = 1.0;
  switch (tuning.effect.kind) {
    case 'hull_repair':
      score += hpRatio >= 0.999 ? -1.0 : hpRatio < 0.55 ? 0.78 : hpRatio < 0.78 ? 0.48 : 0.16;
      break;
    case 'hull_plating':
      score += hpRatio < 0.75 ? 0.56 : 0.44;
      break;
    case 'barrel_damage':
      score += 0.55;
      break;
    case 'fire_cadence':
      score += 0.54;
      break;
    case 'cooling_capacity':
      // [Commit 6H / R56-4] Calibrate cooling_capacity below barrel_damage (0.55) / fire_cadence (0.54) so sim AI does not mask tuning dominance
      score += turret.stats.heatPerShot >= 18 || turret.delivery === 'rapid_stream' ? 0.5 : 0.46;
      break;
    case 'armor_penetration': {
      const effectiveShred = Math.min(1, currentArmorShred + turret.stats.pierceArmorShredRamp * 1.5);
      if (nextTideNumber < 5 || effectiveShred >= 0.92) {
        score -= 0.2;
      } else {
        score += effectiveShred <= 0.45 ? 0.58 : 0.32;
      }
      break;
    }
    default: {
      const _exhaustive: never = tuning.effect;
      void _exhaustive;
    }
  }
  const noise = profile === 'ace' ? 0.12 : 0.25;
  return score + rng.range(-noise, noise);
}

function getEffectiveSnareMult(e: ActiveEnemy): number {
  if (e.snareTimer <= 0) {
    return 1;
  }
  // Heavy armor (high knockbackResist) partially resists snare slow by 50% of its knockbackResist;
  // surging Tidebringers enforce live BOSS_SURGE_SNARE_FLOOR_MULT (0.90) floor (src/sim/tidebringer.ts:366).
  const snareResist = clamp(e.knockbackResist, 0, 1) * 0.5;
  const mult = 1 - (1 - e.snareSpeedMult) * (1 - snareResist);
  return e.tidebringer !== undefined && e.tbSurgeTimer > 0
    ? Math.max(BOSS_SURGE_SNARE_FLOOR_MULT, mult)
    : mult;
}

// [Commit 5T / Boss #89A] Mirror live defenseLineY - 2px hold-line while stopRange=0 Boss telegraphs ranged_barrage (+1e-4 ensures x > 2/ROAD_TO_WORLD_SCALE on expiry)
const BARRAGE_TELEGRAPH_HOLD_X = 2 / ROAD_TO_WORLD_SCALE + 1e-4;

function getEffectiveEnemyStopRange(e: ActiveEnemy): number {
  if (
    e.tidebringer !== undefined &&
    e.stopRange <= 0 &&
    e.tbTelegraphTimer > 0 &&
    e.tidebringer.phases[e.tbPhaseIdx]?.pressure?.kind === 'ranged_barrage'
  ) {
    return BARRAGE_TELEGRAPH_HOLD_X;
  }
  return e.stopRange;
}

/**
 * Predict enemy road position after dtSec while respecting halted state when already inside stopRange
 * (e.g. a Tidebringer that walked to x < 440 in Phase 1 before entering Phase 2 stopRange = 440).
 */
function predictEnemyX(e: ActiveEnemy, enemySpeedMult: number, dtSec: number): number {
  const effectiveStop = getEffectiveEnemyStopRange(e);
  if (e.x <= effectiveStop) {
    return e.x;
  }
  const speed = getLiveEnemySpeed(e) * enemySpeedMult * getEffectiveSnareMult(e);
  return Math.max(effectiveStop, e.x - speed * dtSec);
}

function getLiveEnemySpeed(e: ActiveEnemy): number {
  if (e.tidebringer !== undefined) {
    if (e.tbStaggerTimer > 0 || e.tbInterruptStaggerTimer > 0) {
      return 0;
    }
    const pr = e.tidebringer.phases[e.tbPhaseIdx]?.pressure;
    if (pr?.kind === 'lunge_surge') {
      if (e.tbTelegraphTimer > 0) {
        return 0;
      }
      if (e.tbSurgeTimer > 0) {
        return e.moveSpeedBase * pr.speedMultiplier;
      }
    } else if (
      pr?.kind === 'ranged_barrage' &&
      e.stopRange <= 0 &&
      e.tbTelegraphTimer > 0 &&
      e.x <= BARRAGE_TELEGRAPH_HOLD_X
    ) {
      return 0;
    }
  }
  return e.moveSpeedBase;
}

function isEnemyAttackingHull(enemy: ActiveEnemy, margin = 20): boolean {
  const canAttackAtStop = enemy.tidebringer === undefined || enemy.stopRange === 0;
  if (enemy.x <= 1e-6 && canAttackAtStop) {
    return true;
  }
  return canAttackAtStop && enemy.x <= enemy.stopRange + margin;
}

function isEnemyImminentMelee(enemy: ActiveEnemy, closeThreshold: number): boolean {
  const canMelee = enemy.tidebringer === undefined || enemy.stopRange === 0;
  return (enemy.x <= 1e-6 && canMelee) || (enemy.stopRange <= 40 && enemy.x <= closeThreshold);
}

function isInterruptibleBossTelegraph(phase: TidebringerPhaseDef | undefined): boolean {
  const kind = phase?.pressure?.kind;
  return kind === 'lunge_surge' || kind === 'ranged_barrage';
}

function enemyThreatScore(
  enemy: ActiveEnemy,
  profile: SkillProfile,
  mods?: CompiledCardMods,
  nextShotIsOdd: boolean | null = null,
  activeTetherBossId = -1,
  isAoECluster = false,
): number {
  const proximity = (ROAD_LENGTH - enemy.x) / ROAD_LENGTH;
  let score = proximity * 2.5 + enemy.def.threatWeight * 0.25;
  const attackingHull = isEnemyAttackingHull(enemy, 20);

  if (attackingHull) {
    // Already attacking or about to attack hull
    score += 4.5 + enemy.def.contactDamage * 0.1;
  }
  if (enemy.def.archetype === 'spitter' && enemy.x <= enemy.stopRange + 120) {
    score += profile === 'ace' ? 3.5 : 2.5;
  }
  if (enemy.def.archetype === 'sprinter' && enemy.x < 520) {
    score += (520 - enemy.x) / 140;
  }
  if (enemy.def.archetype === 'splitter' && enemy.x < 320) {
    score += 0.8;
  }
  if (activeTetherBossId >= 0 && profile !== 'novice') {
    if (enemy.summonerBossId === activeTetherBossId) {
      score += profile === 'ace' ? 2.6 : 1.9;
    } else if (enemy.id === activeTetherBossId) {
      score -= profile === 'ace' ? 1.1 : 0.7;
    }
  }
  if (
    profile !== 'novice' &&
    enemy.tidebringer !== undefined &&
    enemy.tbTelegraphTimer > 0 &&
    isInterruptibleBossTelegraph(enemy.tidebringer.phases[enemy.tbPhaseIdx])
  ) {
    if (enemy.x <= 560) {
      score += profile === 'ace' ? 6.8 : 4.8;
    } else {
      score += profile === 'ace' ? 1.8 : 1.0;
    }
  }
  if (mods !== undefined && profile !== 'novice') {
    const liveSpeed = getLiveEnemySpeed(enemy);
    const closeHorizon = mods.hasLongRangeAccel
      ? Math.max(liveSpeed >= 100 ? 480 : 380, mods.longRangeNearThreshold + 70)
      : liveSpeed >= 100
        ? 480
        : 340;
    const urgentCloseThreat = attackingHull || isEnemyImminentMelee(enemy, closeHorizon);
    if (urgentCloseThreat && !attackingHull) {
      // Imminent breachers inside closeHorizon must never be deprioritized by sniper/polarity bonuses
      // (skip flat boost inside AoE cluster sums where frontUrgency & hasImminentMelee already weight proximity)
      score += (mods.hasLongRangeAccel && !isAoECluster ? 1.2 : 0) + (closeHorizon - enemy.x) / 100;
    }
    if (mods.hasTideRushWager && !isAoECluster) {
      // [Commit 6M / R60-5] Under #06 blood-surge (1.46x breach dmg + <=8% clean-clear wager), prioritize imminent breachers & spitters
      if (attackingHull) {
        score += profile === 'ace' ? 2.2 : 1.4;
      } else if (enemy.def.archetype === 'spitter' && enemy.x <= enemy.stopRange + 180) {
        score += profile === 'ace' ? 1.8 : 1.0;
      } else if (urgentCloseThreat) {
        score += profile === 'ace' ? 1.2 : 0.7;
      }
    }
    if (nextShotIsOdd === true) {
      // Odd polarity shot: armor-piercing, 0 knockback -> prefer shielded targets
      if (enemy.shield > 0) {
        score += profile === 'ace' ? 2.4 : 1.5;
      } else if (!urgentCloseThreat) {
        score -= 0.4;
      }
    } else if (nextShotIsOdd === false) {
      // Even polarity shot: heavy damage + knockback, 0 shred -> prefer unshielded or close threats
      if (enemy.shield <= 0) {
        score += profile === 'ace' ? 1.6 : 1.0;
      } else if (!urgentCloseThreat) {
        score -= profile === 'ace' ? 1.4 : 0.8;
      }
    }
    if (mods.hasLongRangeAccel && !urgentCloseThreat) {
      const dist = roadToWorldDistPx(enemy.x, enemy.y) / ROAD_TO_WORLD_SCALE;
      if (dist > mods.longRangeFarThreshold) {
        score += profile === 'ace' ? 1.05 : 0.65;
      } else if (dist < mods.longRangeNearThreshold) {
        score -= 0.25;
      }
    }
  }
  return score;
}

function isWithinTurretRange(enemy: ActiveEnemy, rangePx: number): boolean {
  const dy = TURRET_SETBACK_PX + enemy.x * ROAD_TO_WORLD_SCALE;
  const dx = enemy.y * WORLD_LATERAL_SCALE;
  const lim = rangePx + 1e-9;
  return dx * dx + dy * dy <= lim * lim;
}

// Reusable module-level scratch buffers & static comparators for selectTargetForTurret & firing hot paths.
// All object/index arrays are cleared (length = 0) before returning so no cross-call state leaks or stale GC retention.
const compareEnemiesAscX = (a: ActiveEnemy, b: ActiveEnemy): number => a.x - b.x || a.id - b.id;
const compareEnemiesDescX = (a: ActiveEnemy, b: ActiveEnemy): number => b.x - a.x || a.id - b.id;
const compareEnemiesAscId = (a: ActiveEnemy, b: ActiveEnemy): number => a.id - b.id;
const compareSpawnEvents = (a: SpawnEvent, b: SpawnEvent): number =>
  a.spawnTime - b.spawnTime || a.order - b.order;

let lineScratchCap = 256;
const lineValidEnemiesScratch: ActiveEnemy[] = [];
let lineValidXScratch = new Float64Array(lineScratchCap);
let lineValidYScratch = new Float64Array(lineScratchCap);
let lineValidIdScratch = new Int32Array(lineScratchCap);
let lineValidHitRScratch = new Float64Array(lineScratchCap);
let lineValidThreatScratch = new Float64Array(lineScratchCap);
let lineValidIsImminentScratch = new Uint8Array(lineScratchCap);
const lineHitIdxScratch: number[] = [];

function ensureLineScratchCapacity(required: number): void {
  if (required <= lineScratchCap) {
    return;
  }
  while (lineScratchCap < required) {
    lineScratchCap *= 2;
  }
  lineValidXScratch = new Float64Array(lineScratchCap);
  lineValidYScratch = new Float64Array(lineScratchCap);
  lineValidIdScratch = new Int32Array(lineScratchCap);
  lineValidHitRScratch = new Float64Array(lineScratchCap);
  lineValidThreatScratch = new Float64Array(lineScratchCap);
  lineValidIsImminentScratch = new Uint8Array(lineScratchCap);
}

const compareLineIdxAscX = (a: number, b: number): number =>
  lineValidXScratch[a]! - lineValidXScratch[b]! ||
  lineValidIdScratch[a]! - lineValidIdScratch[b]!;

let mortarScratchCap = 256;
const mortarActiveEnemiesScratch: ActiveEnemy[] = [];
let mortarActivePredXScratch = new Float64Array(mortarScratchCap);
let mortarActiveYScratch = new Float64Array(mortarScratchCap);
let mortarActiveBurnReachScratch = new Float64Array(mortarScratchCap);
let mortarActiveThreatScratch = new Float64Array(mortarScratchCap);
let mortarActiveCandFlagsScratch = new Uint8Array(mortarScratchCap);

function ensureMortarScratchCapacity(required: number): void {
  if (required <= mortarScratchCap) {
    return;
  }
  while (mortarScratchCap < required) {
    mortarScratchCap *= 2;
  }
  mortarActivePredXScratch = new Float64Array(mortarScratchCap);
  mortarActiveYScratch = new Float64Array(mortarScratchCap);
  mortarActiveBurnReachScratch = new Float64Array(mortarScratchCap);
  mortarActiveThreatScratch = new Float64Array(mortarScratchCap);
  mortarActiveCandFlagsScratch = new Uint8Array(mortarScratchCap);
}

let scatterScratchCap = 256;
const scatterValidEnemiesScratch: ActiveEnemy[] = [];
let scatterAnglesScratch = new Float64Array(scatterScratchCap);
let scatterMaxAngDiffScratch = new Float64Array(scatterScratchCap);
let scatterIsImminentScratch = new Uint8Array(scatterScratchCap);
let scatterBaseWeightedThreatScratch = new Float64Array(scatterScratchCap);
let tacticalCloseOrigIdxScratch = new Int32Array(scatterScratchCap);
let tacticalCloseAnglesScratch = new Float64Array(scatterScratchCap);
let tacticalValidOrigIdxScratch = new Int32Array(scatterScratchCap);

function ensureScatterScratchCapacity(required: number): void {
  if (required <= scatterScratchCap) {
    return;
  }
  while (scatterScratchCap < required) {
    scatterScratchCap *= 2;
  }
  scatterAnglesScratch = new Float64Array(scatterScratchCap);
  scatterMaxAngDiffScratch = new Float64Array(scatterScratchCap);
  scatterIsImminentScratch = new Uint8Array(scatterScratchCap);
  scatterBaseWeightedThreatScratch = new Float64Array(scatterScratchCap);
  tacticalCloseOrigIdxScratch = new Int32Array(scatterScratchCap);
  tacticalCloseAnglesScratch = new Float64Array(scatterScratchCap);
  tacticalValidOrigIdxScratch = new Int32Array(scatterScratchCap);
}

let bladeScratchCap = 256;
const bladeActiveEnemiesScratch: ActiveEnemy[] = [];
let bladeActiveXScratch = new Float64Array(bladeScratchCap);
let bladeActiveYScratch = new Float64Array(bladeScratchCap);
let bladeActiveIdScratch = new Int32Array(bladeScratchCap);
let bladeActivePredXScratch = new Float64Array(bladeScratchCap);
let bladeActiveHitRScratch = new Float64Array(bladeScratchCap);
let bladeActiveAspectScratch = new Float64Array(bladeScratchCap);
let bladeActiveThreatScratch = new Float64Array(bladeScratchCap);
let bladeActiveCandFlagsScratch = new Uint8Array(bladeScratchCap);
const bladeOutIdxScratch: number[] = [];
const returnCandidatesScratch: number[] = [];

function ensureBladeScratchCapacity(required: number): void {
  if (required <= bladeScratchCap) {
    return;
  }
  while (bladeScratchCap < required) {
    bladeScratchCap *= 2;
  }
  bladeActiveXScratch = new Float64Array(bladeScratchCap);
  bladeActiveYScratch = new Float64Array(bladeScratchCap);
  bladeActiveIdScratch = new Int32Array(bladeScratchCap);
  bladeActivePredXScratch = new Float64Array(bladeScratchCap);
  bladeActiveHitRScratch = new Float64Array(bladeScratchCap);
  bladeActiveAspectScratch = new Float64Array(bladeScratchCap);
  bladeActiveThreatScratch = new Float64Array(bladeScratchCap);
  bladeActiveCandFlagsScratch = new Uint8Array(bladeScratchCap);
}

const compareBladeIdxAscX = (a: number, b: number): number =>
  bladeActiveXScratch[a]! - bladeActiveXScratch[b]! ||
  bladeActiveIdScratch[a]! - bladeActiveIdScratch[b]!;

const compareBladeIdxDescX = (a: number, b: number): number =>
  bladeActiveXScratch[b]! - bladeActiveXScratch[a]! ||
  bladeActiveIdScratch[a]! - bladeActiveIdScratch[b]!;

function selectTargetForTurret(
  enemies: readonly ActiveEnemy[],
  turret: TurretDef,
  mods: CompiledCardMods,
  profile: SkillProfile,
  effectivePierce: number,
  effectiveBlastRadius: number,
  nextShotIsOdd: boolean | null = null,
  burnZones: readonly ActiveBurnZone[] = [],
): { readonly target: ActiveEnemy; readonly aimX: number; readonly aimY: number } | undefined {
  const range = turret.stats.range;
  let bestEnemy: ActiveEnemy | undefined;

  if (profile === 'novice') {
    let minX = Infinity;
    let activeSpitter: ActiveEnemy | undefined;
    let activeSpitterX = Infinity;
    let telegraphBoss: ActiveEnemy | undefined;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
        continue;
      }
      if (e.x < minX) {
        minX = e.x;
        bestEnemy = e;
      }
      if (
        e.tidebringer !== undefined &&
        e.tbTelegraphTimer > 0 &&
        isInterruptibleBossTelegraph(e.tidebringer.phases[e.tbPhaseIdx])
      ) {
        telegraphBoss = e;
      }
      if (e.stopRange > 0 && e.x <= e.stopRange && e.x < activeSpitterX) {
        activeSpitterX = e.x;
        activeSpitter = e;
      }
    }
    if (bestEnemy === undefined) {
      return undefined;
    }
    // Casual first-time human shoots an obvious flashing charging Tidebringer or actively firing spitter when no melee is immediately pressing its danger zone
    const spitterSafeMinX =
      turret.delivery === 'breach_scatter'
        ? Math.max(90, worldRangePxToCenterlineRoad(turret.stats.optimalRangeMax))
        : 90;
    const chosen =
      minX > spitterSafeMinX && telegraphBoss !== undefined
        ? telegraphBoss
        : minX > spitterSafeMinX && activeSpitter !== undefined
          ? activeSpitter
          : bestEnemy;
    const mortarLeadX =
      turret.delivery === 'delayed_mortar' && chosen.x > chosen.stopRange + 30
        ? Math.max(getEffectiveEnemyStopRange(chosen), chosen.x - getLiveEnemySpeed(chosen) * turret.stats.fuseSec * 0.85)
        : chosen.x;
    return { target: chosen, aimX: mortarLeadX, aimY: chosen.y };
  }

  let activeTetherBossId = -1;
  for (let i = 0; i < enemies.length; i++) {
    const b = enemies[i];
    if (b === undefined || !b.alive || b.tidebringer === undefined) {
      continue;
    }
    const tether = b.tidebringer.phases[b.tbPhaseIdx]?.shieldTether;
    if (tether !== undefined && tether.bossDamageReduction > 0 && tether.maxLinks > 0) {
      for (let j = 0; j < enemies.length; j++) {
        const esc = enemies[j];
        if (esc !== undefined && esc.alive && esc.summonerBossId === b.id) {
          activeTetherBossId = b.id;
          break;
        }
      }
      if (activeTetherBossId >= 0) {
        break;
      }
    }
  }

  if (profile === 'tactical') {
    if (turret.delivery === 'breach_scatter') {
      ensureScatterScratchCapacity(enemies.length);
      scatterValidEnemiesScratch.length = 0;
      let validCount = 0;
      let closeCount = 0;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
          continue;
        }
        let closeAngle = 0;
        if (e.x <= 360) {
          closeAngle = Math.atan2(e.y, Math.max(1, e.x));
          tacticalCloseOrigIdxScratch[closeCount] = i;
          tacticalCloseAnglesScratch[closeCount] = closeAngle;
          closeCount += 1;
        }
        if (isWithinTurretRange(e, range)) {
          scatterValidEnemiesScratch[validCount] = e;
          tacticalValidOrigIdxScratch[validCount] = i;
          scatterAnglesScratch[validCount] = closeAngle;
          validCount += 1;
        }
      }
      let bestScore = -Infinity;
      for (let k = 0; k < validCount; k++) {
        const e = scatterValidEnemiesScratch[k]!;
        let score = enemyThreatScore(e, profile, mods, nextShotIsOdd, activeTetherBossId);
        const distPx = roadToWorldDistPx(e.x, e.y);
        const distMult = computeDistanceDamageMult(distPx, turret.stats);
        if (e.def.archetype === 'spitter' && e.x > 400) {
          score *= 0.42 + 0.58 * distMult;
        } else {
          score *= 0.45 + 0.55 * distMult;
        }
        if (e.x <= 360) {
          const baseAngle = scatterAnglesScratch[k]!;
          const selfOrigIdx = tacticalValidOrigIdxScratch[k]!;
          let inCone = 0;
          for (let m = 0; m < closeCount; m++) {
            if (tacticalCloseOrigIdxScratch[m]! === selfOrigIdx) {
              continue;
            }
            const diff = Math.abs(tacticalCloseAnglesScratch[m]! - baseAngle);
            if (diff <= 0.16) {
              inCone += 1;
              if (inCone >= 4) {
                break;
              }
            }
          }
          score *= 1 + inCone * 0.18;
        }
        if (score > bestScore) {
          bestScore = score;
          bestEnemy = e;
        }
      }
      scatterValidEnemiesScratch.length = 0;
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
    }
    if (turret.delivery === 'delayed_mortar') {
      // Tactical mortar player leads targets and prefers blast-radius clusters (mirroring breach_scatter cone & pierce_slug line scoring),
      // while leaving full burn-path lookahead, non-stacking burn avoidance, and hard imminent-melee lockout to ace.
      const leadSec = turret.stats.fuseSec * 0.88;
      const speedMult = mods.enemySpeedMult;
      const blastCheckR = effectiveBlastRadius;
      ensureMortarScratchCapacity(enemies.length);
      mortarActiveEnemiesScratch.length = 0;
      let activeCount = 0;
      let hasInRange = false;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
          continue;
        }
        const inRange = isWithinTurretRange(e, range);
        if (inRange) {
          hasInRange = true;
        }
        mortarActiveEnemiesScratch[activeCount] = e;
        mortarActivePredXScratch[activeCount] = predictEnemyX(e, speedMult, leadSec);
        mortarActiveYScratch[activeCount] = e.y;
        mortarActiveCandFlagsScratch[activeCount] = inRange ? 1 : 0;
        activeCount += 1;
      }
      if (!hasInRange) {
        mortarActiveEnemiesScratch.length = 0;
        return undefined;
      }
      let bestScore = -Infinity;
      let bestAimX = 0;
      let bestAimY = 0;
      for (let i = 0; i < activeCount; i++) {
        if (mortarActiveCandFlagsScratch[i]! === 0) {
          continue;
        }
        const cand = mortarActiveEnemiesScratch[i]!;
        const predX = mortarActivePredXScratch[i]!;
        const predY = mortarActiveYScratch[i]!;
        let extraInBlast = 0;
        for (let j = 0; j < activeCount; j++) {
          if (j === i) {
            continue;
          }
          const dy = (mortarActiveYScratch[j]! - predY) * MORTAR_LATERAL_ASPECT;
          if (!(Math.abs(dy) <= blastCheckR)) {
            continue;
          }
          const dx = mortarActivePredXScratch[j]! - predX;
          if (Math.abs(dx) <= blastCheckR && Math.hypot(dx, dy) <= blastCheckR) {
            extraInBlast += 1;
            if (extraInBlast >= 3) {
              break;
            }
          }
        }
        const score =
          enemyThreatScore(cand, profile, mods, nextShotIsOdd, activeTetherBossId) *
          (1 + extraInBlast * 0.12);
        if (score > bestScore) {
          bestScore = score;
          bestEnemy = cand;
          bestAimX = predX;
          bestAimY = predY;
        }
      }
      mortarActiveEnemiesScratch.length = 0;
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestAimX, aimY: bestAimY };
    }
    if (
      turret.delivery === 'escalating_lance' ||
      turret.delivery === 'pierce_slug'
    ) {
      const isLance = turret.delivery === 'escalating_lance';
      if (isLance && mods.hasSplitProjectile) {
        // [R26-D4 / Commit 5P] Mirror 3-beam fan scoring in 2D world-px (matching live src/sim/engine.ts) while preserving imminent-melee defense (O(N) precomputed scratch buffers)
        ensureLineScratchCapacity(enemies.length);
        lineValidEnemiesScratch.length = 0;
        lineHitIdxScratch.length = 0;
        const lanceHitRPx = LANCE_HIT_RADIUS * WORLD_LATERAL_SCALE;
        let validCount = 0;
        let tacticalHasImminentMelee = false;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
            continue;
          }
          const closeThreshold = getLiveEnemySpeed(e) >= 100 ? 180 : 110;
          const isImminent = isEnemyImminentMelee(e, closeThreshold);
          if (isImminent) {
            tacticalHasImminentMelee = true;
          }
          lineValidEnemiesScratch[validCount] = e;
          lineValidXScratch[validCount] = TURRET_SETBACK_PX + e.x * ROAD_TO_WORLD_SCALE;
          lineValidYScratch[validCount] = e.y * WORLD_LATERAL_SCALE;
          lineValidIdScratch[validCount] = e.id;
          lineValidHitRScratch[validCount] =
            e.tidebringer !== undefined
              ? Math.max(lanceHitRPx, e.tidebringer.bodyRadius * 1.26)
              : lanceHitRPx;
          lineValidThreatScratch[validCount] = enemyThreatScore(
            e,
            profile,
            mods,
            nextShotIsOdd,
            activeTetherBossId,
          );
          lineValidIsImminentScratch[validCount] = isImminent ? 1 : 0;
          validCount += 1;
        }
        if (validCount === 0) {
          lineValidEnemiesScratch.length = 0;
          return undefined;
        }
        const beamCount = Math.max(1, Math.round(turret.stats.projectileCount * mods.projectileCountMult));
        const fanSpanRad =
          (mods.spreadAddDeg > 0 ? mods.spreadAddDeg : turret.stats.spreadDeg) * DEG_TO_RAD;
        const ramp = turret.stats.pierceDamageRamp;
        let bestScore = -Infinity;
        for (let i = 0; i < validCount; i++) {
          if (tacticalHasImminentMelee && lineValidIsImminentScratch[i]! === 0) {
            continue;
          }
          let score = lineValidThreatScratch[i]!;
          if (!tacticalHasImminentMelee) {
            const cx = lineValidXScratch[i]!;
            const cy = lineValidYScratch[i]!;
            const len = Math.hypot(cx, cy);
            const baseAngle = len <= 1e-6 ? 0 : Math.atan2(cy, cx);
            let fanScore = 0;
            for (let b = 0; b < beamCount; b++) {
              const offsetRad = beamCount > 1 ? (b / (beamCount - 1) - 0.5) * fanSpanRad : 0;
              const beamAngle = baseAngle + offsetRad;
              const cosA = Math.cos(beamAngle);
              const sinA = Math.sin(beamAngle);
              lineHitIdxScratch.length = 0;
              for (let j = 0; j < validCount; j++) {
                const ox = lineValidXScratch[j]!;
                const oy = lineValidYScratch[j]!;
                const proj = ox * cosA + oy * sinA;
                if (proj < 0) {
                  continue;
                }
                const perp = Math.abs(-ox * sinA + oy * cosA);
                if (perp <= lineValidHitRScratch[j]!) {
                  lineHitIdxScratch.push(j);
                }
              }
              if (lineHitIdxScratch.length > 1) {
                lineHitIdxScratch.sort(compareLineIdxAscX);
              }
              const maxHits = Math.min(effectivePierce, lineHitIdxScratch.length);
              for (let h = 0; h < maxHits; h++) {
                fanScore +=
                  lineValidThreatScratch[lineHitIdxScratch[h]!]! *
                  (1 + Math.min(h, ASHLANCE_NATIVE_RAMP_MAX_STACKS) * ramp);
              }
            }
            score = Math.max(score, fanScore);
          }
          if (score > bestScore) {
            bestScore = score;
            bestEnemy = lineValidEnemiesScratch[i];
          }
        }
        lineValidEnemiesScratch.length = 0;
        lineHitIdxScratch.length = 0;
        if (bestEnemy === undefined) {
          return undefined;
        }
        return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
      }
      if (effectivePierce > 1) {
        ensureLineScratchCapacity(enemies.length);
        lineValidEnemiesScratch.length = 0;
        let validCount = 0;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
            continue;
          }
          lineValidEnemiesScratch[validCount] = e;
          lineValidXScratch[validCount] = e.x;
          lineValidYScratch[validCount] = e.y;
          lineValidThreatScratch[validCount] = enemyThreatScore(
            e,
            profile,
            mods,
            nextShotIsOdd,
            activeTetherBossId,
          );
          validCount += 1;
        }
        if (validCount === 0) {
          lineValidEnemiesScratch.length = 0;
          return undefined;
        }
        const minLineX = isLance ? 220 : 250;
        const maxExtra = Math.min(isLance ? 4 : 3, effectivePierce - 1);
        const hitRadius = isLance ? LANCE_HIT_RADIUS : PIERCE_SLUG_HIT_RADIUS;
        const extraBonus = isLance ? 0.5 : 0.35;
        let bestScore = -Infinity;
        for (let i = 0; i < validCount; i++) {
          let score = lineValidThreatScratch[i]!;
          const cx = lineValidXScratch[i]!;
          if (cx > minLineX) {
            const cy = lineValidYScratch[i]!;
            const len = Math.hypot(cx, cy);
            if (len > 1e-6) {
              const ux = cx / len;
              const uy = cy / len;
              let extraInLine = 0;
              for (let j = 0; j < validCount; j++) {
                if (j === i) {
                  continue;
                }
                const ox = lineValidXScratch[j]!;
                const oy = lineValidYScratch[j]!;
                const proj = ox * ux + oy * uy;
                if (proj <= 0) {
                  continue;
                }
                const perp = Math.abs(ox * uy - oy * ux);
                if (perp <= hitRadius) {
                  extraInLine += 1;
                  if (extraInLine >= maxExtra) {
                    break;
                  }
                }
              }
              score *= 1 + extraInLine * extraBonus;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            bestEnemy = lineValidEnemiesScratch[i];
          }
        }
        lineValidEnemiesScratch.length = 0;
        if (bestEnemy === undefined) {
          return undefined;
        }
        return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
      }
    }
    let bestScore = -Infinity;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
        continue;
      }
      const score = enemyThreatScore(e, profile, mods, nextShotIsOdd, activeTetherBossId);
      if (score > bestScore) {
        bestScore = score;
        bestEnemy = e;
      }
    }
    if (bestEnemy === undefined) {
      return undefined;
    }
    return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
  }

  // Ace profile: exhaustive weapon-aware aiming
  switch (turret.delivery) {
    case 'pierce_slug': {
      if (effectivePierce > 1 || mods.hasSplitProjectile) {
        ensureLineScratchCapacity(enemies.length);
        lineValidEnemiesScratch.length = 0;
        lineHitIdxScratch.length = 0;
        const beamCount = mods.hasSplitProjectile
          ? Math.max(1, Math.round(turret.stats.projectileCount * mods.projectileCountMult))
          : 1;
        const useWorldPxFan = beamCount > 1 && mods.hasSplitProjectile;
        const slugHitR = useWorldPxFan ? PIERCE_SLUG_WORLD_PX_HIT_RADIUS : PIERCE_SLUG_HIT_RADIUS;
        let validCount = 0;
        let hasImminentMelee = false;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
            continue;
          }
          const closeThreshold = getLiveEnemySpeed(e) >= 100 ? 180 : 110;
          const isImminent = isEnemyImminentMelee(e, closeThreshold);
          if (isImminent) {
            hasImminentMelee = true;
          }
          lineValidEnemiesScratch[validCount] = e;
          lineValidXScratch[validCount] = useWorldPxFan
            ? TURRET_SETBACK_PX + e.x * ROAD_TO_WORLD_SCALE
            : e.x;
          lineValidYScratch[validCount] = useWorldPxFan ? e.y * WORLD_LATERAL_SCALE : e.y;
          lineValidIdScratch[validCount] = e.id;
          lineValidHitRScratch[validCount] =
            e.tidebringer !== undefined
              ? Math.max(
                  slugHitR,
                  useWorldPxFan ? e.tidebringer.bodyRadius * 1.295 : e.tidebringer.bodyRadius,
                )
              : slugHitR;
          lineValidThreatScratch[validCount] = enemyThreatScore(
            e,
            'ace',
            mods,
            nextShotIsOdd,
            activeTetherBossId,
          );
          lineValidIsImminentScratch[validCount] = isImminent ? 1 : 0;
          validCount += 1;
        }
        if (validCount === 0) {
          lineValidEnemiesScratch.length = 0;
          return undefined;
        }
        const fanSpanRad = (mods.spreadAddDeg > 0 ? mods.spreadAddDeg : turret.stats.spreadDeg) * DEG_TO_RAD;
        let bestLineScore = -Infinity;
        for (let i = 0; i < validCount; i++) {
          if (hasImminentMelee && lineValidIsImminentScratch[i]! === 0) {
            continue;
          }
          const cx = lineValidXScratch[i]!;
          const cy = lineValidYScratch[i]!;
          const len = Math.hypot(cx, cy);
          const baseAngle = len <= 1e-6 ? 0 : Math.atan2(cy, cx);
          let lineScore = 0;
          for (let b = 0; b < beamCount; b++) {
            const offsetRad = beamCount > 1 ? (b / (beamCount - 1) - 0.5) * fanSpanRad : 0;
            const beamAngle = baseAngle + offsetRad;
            const cosA = Math.cos(beamAngle);
            const sinA = Math.sin(beamAngle);
            lineHitIdxScratch.length = 0;
            for (let j = 0; j < validCount; j++) {
              const ox = lineValidXScratch[j]!;
              const oy = lineValidYScratch[j]!;
              const proj = ox * cosA + oy * sinA;
              if (proj < 0) {
                continue;
              }
              const perp = Math.abs(-ox * sinA + oy * cosA);
              if (perp <= lineValidHitRScratch[j]!) {
                lineHitIdxScratch.push(j);
              }
            }
            if (lineHitIdxScratch.length > 1) {
              lineHitIdxScratch.sort(compareLineIdxAscX);
            }
            const maxHits = Math.min(effectivePierce, lineHitIdxScratch.length);
            for (let h = 0; h < maxHits; h++) {
              lineScore += lineValidThreatScratch[lineHitIdxScratch[h]!]!;
            }
          }
          if (lineScore > bestLineScore) {
            bestLineScore = lineScore;
            bestEnemy = lineValidEnemiesScratch[i];
          }
        }
        lineValidEnemiesScratch.length = 0;
        lineHitIdxScratch.length = 0;
        if (bestEnemy === undefined) {
          return undefined;
        }
        return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
      }
      break;
    }

    case 'rapid_stream': {
      if (effectivePierce > 1) {
        // Anchor on primary candidate's threat score so spitters/imminent threats are never discarded,
        // adding a modest tiebreaker for bonus pierced targets along the same ray
        ensureLineScratchCapacity(enemies.length);
        lineValidEnemiesScratch.length = 0;
        let validCount = 0;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
            continue;
          }
          lineValidEnemiesScratch[validCount] = e;
          lineValidXScratch[validCount] = e.x;
          lineValidYScratch[validCount] = e.y;
          lineValidIdScratch[validCount] = e.id;
          lineValidThreatScratch[validCount] = enemyThreatScore(
            e,
            'ace',
            mods,
            nextShotIsOdd,
            activeTetherBossId,
          );
          validCount += 1;
        }
        if (validCount === 0) {
          lineValidEnemiesScratch.length = 0;
          return undefined;
        }
        let bestLineScore = -Infinity;
        const maxExtra = effectivePierce - 1;
        for (let i = 0; i < validCount; i++) {
          const cx = lineValidXScratch[i]!;
          const cy = lineValidYScratch[i]!;
          const candId = lineValidIdScratch[i]!;
          const len = Math.hypot(cx, cy);
          const cosA = len <= 1e-6 ? 1 : cx / len;
          const sinA = len <= 1e-6 ? 0 : cy / len;
          let bonusScore = 0;
          let extraHits = 0;
          for (let j = 0; j < validCount; j++) {
            if (lineValidIdScratch[j]! === candId) {
              continue;
            }
            const ox = lineValidXScratch[j]!;
            const oy = lineValidYScratch[j]!;
            const proj = ox * cosA + oy * sinA;
            if (proj < 0) {
              continue;
            }
            const perp = Math.abs(-ox * sinA + oy * cosA);
            if (perp <= RAY_HIT_RADIUS) {
              bonusScore += lineValidThreatScratch[j]! * 0.12;
              extraHits += 1;
              if (extraHits >= maxExtra) {
                break;
              }
            }
          }
          const lineScore = lineValidThreatScratch[i]! + bonusScore;
          if (lineScore > bestLineScore) {
            bestLineScore = lineScore;
            bestEnemy = lineValidEnemiesScratch[i];
          }
        }
        lineValidEnemiesScratch.length = 0;
        if (bestEnemy === undefined) {
          return undefined;
        }
        return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
      }
      break;
    }

    case 'escalating_lance': {
      ensureLineScratchCapacity(enemies.length);
      lineValidEnemiesScratch.length = 0;
      lineHitIdxScratch.length = 0;
      const beamCount = mods.hasSplitProjectile
        ? Math.max(1, Math.round(turret.stats.projectileCount * mods.projectileCountMult))
        : 1;
      const useWorldPxFan = beamCount > 1 && mods.hasSplitProjectile;
      const lanceHitR = useWorldPxFan ? LANCE_HIT_RADIUS * WORLD_LATERAL_SCALE : LANCE_HIT_RADIUS;
      // Guard against distant 5-6 body lines outscoring an imminent melee breacher at the wall
      let validCount = 0;
      let hasImminentMelee = false;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
          continue;
        }
        const closeThreshold = getLiveEnemySpeed(e) >= 100 ? 180 : 110;
        const isImminent = isEnemyImminentMelee(e, closeThreshold);
        if (isImminent) {
          hasImminentMelee = true;
        }
        lineValidEnemiesScratch[validCount] = e;
        lineValidXScratch[validCount] = useWorldPxFan
          ? TURRET_SETBACK_PX + e.x * ROAD_TO_WORLD_SCALE
          : e.x;
        lineValidYScratch[validCount] = useWorldPxFan ? e.y * WORLD_LATERAL_SCALE : e.y;
        lineValidIdScratch[validCount] = e.id;
        lineValidHitRScratch[validCount] =
          e.tidebringer !== undefined
            ? Math.max(
                lanceHitR,
                useWorldPxFan ? e.tidebringer.bodyRadius * 1.26 : e.tidebringer.bodyRadius * 0.72,
              )
            : lanceHitR;
        lineValidThreatScratch[validCount] = enemyThreatScore(
          e,
          'ace',
          mods,
          nextShotIsOdd,
          activeTetherBossId,
        );
        lineValidIsImminentScratch[validCount] = isImminent ? 1 : 0;
        validCount += 1;
      }
      if (validCount === 0) {
        lineValidEnemiesScratch.length = 0;
        return undefined;
      }
      let bestLineScore = -Infinity;
      const ramp = turret.stats.pierceDamageRamp;
      const fanSpanRad = (mods.spreadAddDeg > 0 ? mods.spreadAddDeg : turret.stats.spreadDeg) * DEG_TO_RAD;
      for (let i = 0; i < validCount; i++) {
        if (hasImminentMelee && lineValidIsImminentScratch[i]! === 0) {
          continue;
        }
        const cx = lineValidXScratch[i]!;
        const cy = lineValidYScratch[i]!;
        const len = Math.hypot(cx, cy);
        const baseAngle = len <= 1e-6 ? 0 : Math.atan2(cy, cx);
        let lineScore = 0;
        for (let b = 0; b < beamCount; b++) {
          const offsetRad = beamCount > 1 ? (b / (beamCount - 1) - 0.5) * fanSpanRad : 0;
          const beamAngle = baseAngle + offsetRad;
          const cosA = Math.cos(beamAngle);
          const sinA = Math.sin(beamAngle);
          lineHitIdxScratch.length = 0;
          for (let j = 0; j < validCount; j++) {
            const ox = lineValidXScratch[j]!;
            const oy = lineValidYScratch[j]!;
            const proj = ox * cosA + oy * sinA;
            if (proj < 0) {
              continue;
            }
            const perp = Math.abs(-ox * sinA + oy * cosA);
            if (perp <= lineValidHitRScratch[j]!) {
              lineHitIdxScratch.push(j);
            }
          }
          if (lineHitIdxScratch.length > 1) {
            lineHitIdxScratch.sort(compareLineIdxAscX);
          }
          const maxHits = Math.min(effectivePierce, lineHitIdxScratch.length);
          for (let h = 0; h < maxHits; h++) {
            lineScore +=
              lineValidThreatScratch[lineHitIdxScratch[h]!]! *
              (1 + Math.min(h, ASHLANCE_NATIVE_RAMP_MAX_STACKS) * ramp);
          }
        }
        if (lineScore > bestLineScore) {
          bestLineScore = lineScore;
          bestEnemy = lineValidEnemiesScratch[i];
        }
      }
      lineValidEnemiesScratch.length = 0;
      lineHitIdxScratch.length = 0;
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
    }

    case 'delayed_mortar': {
      // Exact discrete detonation delay: shells move enemies first, then decrement timer by DT each tick
      const discreteFuseSec = Math.max(DT, Math.ceil(turret.stats.fuseSec / DT) * DT);
      const speedMult = mods.enemySpeedMult;
      const blastCheckR = effectiveBlastRadius;
      const freshBurnRadius = blastCheckR * 0.72;
      let bestClusterScore = -Infinity;
      let bestAimX = 0;
      let bestAimY = 0;

      ensureMortarScratchCapacity(enemies.length);
      mortarActiveEnemiesScratch.length = 0;

      // Guard against distant rear packs outscoring imminent wall breaches,
      // while precomputing per-enemy predicted x, speed reach, threat, and range/imminent flags once in O(N).
      let activeCount = 0;
      let hasInRange = false;
      let hasImminentMelee = false;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
          continue;
        }
        const liveSpeed = getLiveEnemySpeed(e);
        let candFlag = 0;
        if (isWithinTurretRange(e, range)) {
          hasInRange = true;
          candFlag = 1;
          const closeThreshold = liveSpeed >= 100 ? 110 : 75;
          if (isEnemyImminentMelee(e, closeThreshold)) {
            hasImminentMelee = true;
            candFlag = 3;
          } else if (
            e.tidebringer !== undefined &&
            e.tbTelegraphTimer > 0 &&
            e.x <= 560 &&
            isInterruptibleBossTelegraph(e.tidebringer.phases[e.tbPhaseIdx])
          ) {
            // Never let a single fast escort at x<=closeThreshold (110/75) lock ace out of interrupting a Boss lunge/barrage telegraph
            candFlag = 3;
          }
        }
        const otherSnare = getEffectiveSnareMult(e);
        const otherSpeed = liveSpeed * speedMult * otherSnare;
        const effectiveStop = getEffectiveEnemyStopRange(e);
        const predX =
          e.x <= effectiveStop ? e.x : Math.max(effectiveStop, e.x - otherSpeed * discreteFuseSec);
        const rawThreat = enemyThreatScore(e, 'ace', mods, nextShotIsOdd, activeTetherBossId, true);
        const threat =
          e.def.archetype === 'spitter' && isEnemyAttackingHull(e, 24)
            ? rawThreat * 3.5
            : rawThreat;
        mortarActiveEnemiesScratch[activeCount] = e;
        mortarActivePredXScratch[activeCount] = predX;
        mortarActiveYScratch[activeCount] = e.y;
        mortarActiveBurnReachScratch[activeCount] = otherSpeed * 1.6;
        mortarActiveThreatScratch[activeCount] = threat;
        mortarActiveCandFlagsScratch[activeCount] = candFlag;
        activeCount += 1;
      }
      if (!hasInRange) {
        mortarActiveEnemiesScratch.length = 0;
        return undefined;
      }

      const reqFlag = hasImminentMelee ? 3 : 1;
      for (let i = 0; i < activeCount; i++) {
        const candFlag = mortarActiveCandFlagsScratch[i]!;
        if ((candFlag & reqFlag) !== reqFlag) {
          continue;
        }
        const cand = mortarActiveEnemiesScratch[i]!;
        const candIsImminent = (candFlag & 2) !== 0;
        const predX = mortarActivePredXScratch[i]!;
        const predY = mortarActiveYScratch[i]!;

        // Non-stacking burn awareness: avoid double-burning fodder ground already covered by a fresh scorched zone (never divert off a Tidebringer or imminent breacher)
        let overlapsFreshBurn = false;
        if (cand.tidebringer === undefined && !candIsImminent) {
          for (let z = 0; z < burnZones.length; z++) {
            const zone = burnZones[z];
            if (
              zone !== undefined &&
              zone.remainingSec > 1.0 &&
              Math.hypot(predX - zone.x, (predY - zone.y) * MORTAR_LATERAL_ASPECT) <=
                freshBurnRadius
            ) {
              overlapsFreshBurn = true;
              break;
            }
          }
        }

        const rawFrontUrgency = 1 / (0.45 + predX / ROAD_LENGTH);
        const frontUrgency =
          cand.def.archetype === 'spitter' && isEnemyAttackingHull(cand, 20)
            ? Math.max(rawFrontUrgency, 1.55)
            : rawFrontUrgency;
        const predXPlusBlastR = predX + blastCheckR;
        let directScore = 0;
        let burnPathScore = 0;
        for (let j = 0; j < activeCount; j++) {
          const dy = (mortarActiveYScratch[j]! - predY) * MORTAR_LATERAL_ASPECT;
          if (!(Math.abs(dy) <= blastCheckR)) {
            continue;
          }
          const ox = mortarActivePredXScratch[j]!;
          const dx = ox - predX;
          if (Math.abs(dx) <= blastCheckR && Math.hypot(dx, dy) <= blastCheckR) {
            directScore += mortarActiveThreatScratch[j]!;
          } else if (
            !overlapsFreshBurn &&
            ox > predX &&
            ox <= predXPlusBlastR + mortarActiveBurnReachScratch[j]!
          ) {
            burnPathScore += mortarActiveThreatScratch[j]! * 0.45;
          }
        }
        const burnOverlapMult = overlapsFreshBurn && cand.tidebringer === undefined ? 0.72 : 1.0;
        const clusterScore = (directScore * burnOverlapMult + burnPathScore) * frontUrgency;
        if (clusterScore > bestClusterScore) {
          bestClusterScore = clusterScore;
          bestEnemy = cand;
          bestAimX = predX;
          bestAimY = predY;
        }
      }
      mortarActiveEnemiesScratch.length = 0;
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestAimX, aimY: bestAimY };
    }

    case 'breach_scatter': {
      const halfConeRad = ((turret.stats.spreadDeg + mods.spreadAddDeg) * 0.5) * DEG_TO_RAD;
      ensureScatterScratchCapacity(enemies.length);
      scatterValidEnemiesScratch.length = 0;
      let validCount = 0;
      let hasImminentMelee = false;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
          continue;
        }
        const distRoad = Math.hypot(e.x, e.y);
        const angle = Math.atan2(e.y, e.x);
        const targetAngularRadius = Math.atan2(RAY_HIT_RADIUS, Math.max(1, distRoad));
        const distMult = computeDistanceDamageMult(roadToWorldDistPx(e.x, e.y), turret.stats);
        const isAttacking = isEnemyAttackingHull(e, 20);
        const closeThreshold = getLiveEnemySpeed(e) >= 100 ? 250 : 190;
        const isImminent = isEnemyImminentMelee(e, closeThreshold);
        if (isImminent) {
          hasImminentMelee = true;
        }
        const isSpitter = e.def.archetype === 'spitter';
        const isAttackingMelee = isAttacking && e.stopRange <= 40;
        // Center pellets overlap densely on close targets; prioritize melee breachers first, then clear active spitters
        const weight = isAttackingMelee
          ? 2.8
          : isImminent
            ? 2.2
            : isSpitter
              ? Math.max(1.0, distMult)
              : distMult * distMult;
        scatterValidEnemiesScratch[validCount] = e;
        scatterAnglesScratch[validCount] = angle;
        scatterMaxAngDiffScratch[validCount] = halfConeRad + targetAngularRadius;
        scatterIsImminentScratch[validCount] = isImminent ? 1 : 0;
        scatterBaseWeightedThreatScratch[validCount] =
          enemyThreatScore(e, 'ace', mods, nextShotIsOdd, activeTetherBossId) * weight;
        validCount += 1;
      }
      if (validCount === 0) {
        return undefined;
      }
      let bestConeScore = -Infinity;
      for (let i = 0; i < validCount; i++) {
        const candAngle = scatterAnglesScratch[i]!;
        let coneScore = 0;
        let coversImminent = false;
        for (let j = 0; j < validCount; j++) {
          const angDiff = Math.abs(scatterAnglesScratch[j]! - candAngle);
          if (angDiff <= scatterMaxAngDiffScratch[j]!) {
            if (scatterIsImminentScratch[j]! !== 0) {
              coversImminent = true;
            }
            const centerBonus = j === i ? 1.25 : 1.0;
            coneScore += scatterBaseWeightedThreatScratch[j]! * centerBonus;
          }
        }
        if (hasImminentMelee && !coversImminent) {
          coneScore *= 0.25;
        }
        if (coneScore > bestConeScore) {
          bestConeScore = coneScore;
          bestEnemy = scatterValidEnemiesScratch[i];
        }
      }
      scatterValidEnemiesScratch.length = 0;
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
    }

    case 'returning_blade': {
      const sweepRadius =
        effectiveBlastRadius > 0 ? Math.max(7.5, Math.min(18, effectiveBlastRadius * 0.55)) : 7.5;
      const fuse = turret.stats.fuseSec;
      const speedMult = mods.enemySpeedMult;
      const retMult = turret.stats.returnDamageMult;
      const maxBladeRoad = Math.max(BLADE_MIN_APEX_DIST, worldRangePxToCenterlineRoad(range));
      const maxFlankArc = Math.min(effectiveBlastRadius * 0.85, BLADE_MAX_FLANK_ARC);

      ensureBladeScratchCapacity(enemies.length);
      bladeActiveEnemiesScratch.length = 0;
      bladeOutIdxScratch.length = 0;
      returnCandidatesScratch.length = 0;

      // Guard against distant mid-road/ranged clusters outscoring imminent melee wall breachers,
      // while precomputing per-enemy geometry, predicted return x, and threat score once in O(N).
      let activeCount = 0;
      let hasInRange = false;
      let hasImminentMelee = false;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
          continue;
        }
        let candFlag = 0;
        if (isWithinTurretRange(e, range)) {
          hasInRange = true;
          candFlag = 1;
          const closeThreshold = getLiveEnemySpeed(e) >= 100 ? 220 : 140;
          if (isEnemyImminentMelee(e, closeThreshold)) {
            hasImminentMelee = true;
            candFlag = 3;
          }
        }
        bladeActiveEnemiesScratch[activeCount] = e;
        bladeActiveXScratch[activeCount] = e.x;
        bladeActiveYScratch[activeCount] = e.y;
        bladeActiveIdScratch[activeCount] = e.id;
        bladeActivePredXScratch[activeCount] = predictEnemyX(e, speedMult, fuse);
        bladeActiveHitRScratch[activeCount] = sweepRadius + getBladeEnemyRadius(e);
        bladeActiveAspectScratch[activeCount] = e.tidebringer !== undefined ? 1.0 : BLADE_LATERAL_ASPECT;
        bladeActiveThreatScratch[activeCount] = enemyThreatScore(
          e,
          'ace',
          mods,
          nextShotIsOdd,
          activeTetherBossId,
        );
        bladeActiveCandFlagsScratch[activeCount] = candFlag;
        activeCount += 1;
      }
      if (!hasInRange) {
        bladeActiveEnemiesScratch.length = 0;
        return undefined;
      }

      let bestBladeScore = -Infinity;
      const reqFlag = hasImminentMelee ? 3 : 1;
      for (let i = 0; i < activeCount; i++) {
        if ((bladeActiveCandFlagsScratch[i]! & reqFlag) !== reqFlag) {
          continue;
        }
        const cx = bladeActiveXScratch[i]!;
        const cy = bladeActiveYScratch[i]!;
        const len = Math.hypot(cx, cy);
        const cosA = len <= 1e-6 ? 1 : cx / len;
        const sinA = len <= 1e-6 ? 0 : cy / len;
        const apexDist = clamp(len, BLADE_MIN_APEX_DIST, maxBladeRoad);
        const apexDenom = Math.max(1, apexDist);
        const apexY = sinA * apexDist;
        const flankSign = Math.abs(apexY) > 10 ? (apexY > 0 ? -1 : 1) : 1;
        const flankOffset = flankSign * maxFlankArc;
        const flankDivDefault = flankOffset / BLADE_LATERAL_ASPECT;

        bladeOutIdxScratch.length = 0;
        returnCandidatesScratch.length = 0;
        for (let j = 0; j < activeCount; j++) {
          const ox = bladeActiveXScratch[j]!;
          const oy = bladeActiveYScratch[j]!;
          const hitR = bladeActiveHitRScratch[j]!;
          const bladeAspect = bladeActiveAspectScratch[j]!;
          const maxProj = apexDist + hitR;
          const oySinA = oy * sinA;
          const proj = ox * cosA + oySinA;
          if (proj >= 0 && proj <= maxProj) {
            const perp = Math.abs(-ox * sinA + oy * cosA);
            if (perp * bladeAspect <= hitR) {
              bladeOutIdxScratch.push(j);
            }
          }
          const predX = bladeActivePredXScratch[j]!;
          const rProj = predX * cosA + oySinA;
          if (rProj >= 0 && rProj <= maxProj) {
            const t = clamp(rProj / apexDenom, 0, 1);
            const arcY = (bladeAspect === 1.0 ? flankOffset : flankDivDefault) * 4 * t * (1 - t);
            const signedPerp = -predX * sinA + oy * cosA;
            if (Math.abs(signedPerp - arcY) * bladeAspect <= hitR) {
              returnCandidatesScratch.push(j);
            }
          }
        }
        if (bladeOutIdxScratch.length > 1) {
          bladeOutIdxScratch.sort(compareBladeIdxAscX);
        }
        if (returnCandidatesScratch.length > 1) {
          returnCandidatesScratch.sort(compareBladeIdxDescX);
        }
        let bladeScore = 0;
        const maxOut = Math.min(effectivePierce, bladeOutIdxScratch.length);
        for (let h = 0; h < maxOut; h++) {
          bladeScore += bladeActiveThreatScratch[bladeOutIdxScratch[h]!]!;
        }
        const maxRet = Math.min(effectivePierce, returnCandidatesScratch.length);
        for (let h = 0; h < maxRet; h++) {
          bladeScore += bladeActiveThreatScratch[returnCandidatesScratch[h]!]! * retMult;
        }
        if (bladeScore > bestBladeScore) {
          bestBladeScore = bladeScore;
          bestEnemy = bladeActiveEnemiesScratch[i];
        }
      }
      bladeActiveEnemiesScratch.length = 0;
      bladeOutIdxScratch.length = 0;
      returnCandidatesScratch.length = 0;
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
    }

    default: {
      const _exhaustive: never = turret.delivery;
      void _exhaustive;
    }
  }

  // Fallback for rapid_stream (or single-pierce pierce_slug)
  let bestScore = -Infinity;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, range)) {
      continue;
    }
    const score = enemyThreatScore(e, 'ace', mods, nextShotIsOdd, activeTetherBossId);
    if (score > bestScore) {
      bestScore = score;
      bestEnemy = e;
    }
  }
  if (bestEnemy === undefined) {
    return undefined;
  }
  return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
}

export function simulateRun(options: SimulateRunOptions): RunResult {
  const { data, turretId, seed } = options;
  const profile: SkillProfile = options.profile ?? 'tactical';
  const enableDraft = options.enableDraft ?? true;
  const maxDrafts = options.maxDrafts ?? Number.POSITIVE_INFINITY;
  const maxRuleCardDrafts = options.maxRuleCardDrafts ?? Number.POSITIVE_INFINITY;
  if (Number.isNaN(maxDrafts) || maxDrafts < 0) {
    throw new RangeError(`simulateRun: maxDrafts must be >= 0 or Infinity, got ${maxDrafts}`);
  }
  if (Number.isNaN(maxRuleCardDrafts) || maxRuleCardDrafts < 0) {
    throw new RangeError(
      `simulateRun: maxRuleCardDrafts must be >= 0 or Infinity, got ${maxRuleCardDrafts}`,
    );
  }
  const skipFirstRuleCardDraft = options.skipFirstRuleCardDraft ?? false;

  const turret = data.turrets.find((t) => t.id === turretId);
  if (turret === undefined) {
    throw new Error(`simulateRun: unknown turretId "${turretId}"`);
  }

  const cardById = new Map<string, UpgradeCardDef>();
  for (const card of data.cards) {
    cardById.set(card.id, card);
  }
  const ashlingById = new Map<string, AshlingDef>();
  let armoredDef: AshlingDef | undefined;
  let splitterDef: AshlingDef | undefined;
  for (const ash of data.ashlings) {
    ashlingById.set(ash.id, ash);
    if (armoredDef === undefined && ash.archetype === 'armored') {
      armoredDef = ash;
    }
    if (splitterDef === undefined && ash.archetype === 'splitter') {
      splitterDef = ash;
    }
  }
  const tidebringerByTide = new Map<number, TidebringerDef>();
  if (data.tidebringers !== undefined) {
    for (const tb of data.tidebringers) {
      tidebringerByTide.set(tb.tideNumber, tb);
    }
  }

  const rng = createRng(seed);
  // Dedicated deterministic draft RNG decoupled from combat RNG (CRN stability across combat/card tweaks)
  const draftRng = createRng((seed ^ 0x5bf03635) >>> 0);

  const ownedCards: UpgradeCardDef[] = [];
  const ownedStacks = new Map<string, number>();
  const ownedExclusiveGroups = new Set<string>();
  const cardsPicked: string[] = [];
  const cardsOfferedSet = new Set<string>();

  const addOwnedCard = (card: UpgradeCardDef): void => {
    ownedCards.push(card);
    ownedStacks.set(card.id, (ownedStacks.get(card.id) ?? 0) + 1);
    if (card.draftPolicy.exclusiveGroup !== undefined) {
      ownedExclusiveGroups.add(card.draftPolicy.exclusiveGroup);
    }
    cardsPicked.push(card.id);
  };

  if (options.startingCardIds !== undefined) {
    for (const cid of options.startingCardIds) {
      const card = cardById.get(cid);
      if (card === undefined) {
        throw new Error(`simulateRun: unknown starting card "${cid}"`);
      }
      addOwnedCard(card);
    }
  }

  let mods = compileCardMods(ownedCards);
  const tuningMods = {
    damageMult: 1,
    fireRateMult: 1,
    heatPerShotMult: 1,
    coolRateMult: 1,
    heatCapacityBonus: 0,
    maxHpBonus: 0,
    armorShredBonus: 0,
  };
  const availableTunings = data.tunings ?? FIELD_TUNINGS;
  const ownedTuningCounts = new Map<string, number>();
  const computeMaxHp = (): number =>
    Math.max(1, Math.round((turret.hull.maxHp + tuningMods.maxHpBonus) * mods.maxHpMult));
  let effectiveMaxHp = computeMaxHp();
  let hp = effectiveMaxHp;
  let draftsTaken = 0;
  let ruleCardsDrafted = 0;
  let skippedFirstRuleDraft = false;

  let overclockDamageBonus = 0;
  let overclockArmorShredBonus = 0;
  let extraDraftChoicesNext = 0;

  const telemetry: MutableTelemetry = {
    shotsFired: 0,
    overheats: 0,
    shockwaveHits: 0,
    ricochetHits: 0,
    burnDamage: 0,
    pierceBonusHits: 0,
    closeRangePelletHits: 0,
    falloffPelletHits: 0,
    escalatingPierceBonusDamage: 0,
    returnBladeHits: 0,
    cleanTideClears: 0,
    totalKills: 0,
    hullDamageTaken: 0,
    hullRepaired: 0,
    heatVentedOnKill: 0,
    lockSecShavedOnKill: 0,
    splitProjectilesFired: 0,
    overdriveActiveTicks: 0,
    wagerOverclockTides: 0,
    extraDraftOffersEarned: 0,
    coldBoreShots: 0,
    chargedShotsFired: 0,
    polarityShotsFired: 0,
    corpseShrapnelHits: 0,
    snaredHits: 0,
    longRangeBonusHits: 0,
    aegisBlocks: 0,
    fieldRepairHp: 0,
    fieldRepairEmpowerShots: 0,
    counterSalvoHits: 0,
    ventBarriersEarned: 0,
    armorSalvagePulses: 0,
    chokepointTides: 0,
    offspringHarvestStacks: 0,
    fragilityPactTides: 0,
    fragilityHeatRefunded: 0,
    peakConcurrent: 0,
    maxEnemyAbsY: 0,
    heatFlareVentDeflects: 0,
    ironspineP1ShieldShatters: 0,
    bareCoreBackfires: 0,
  };

  const tideStats: TideRunStats[] = [];
  const rayHitsScratch: ActiveEnemy[] = [];
  const ricochetVisitedScratch: number[] = [];
  const ricochetAttemptExcludedScratch: number[] = [];
  const ricochetExcludedScratch: number[] = [];
  const projHitIdsScratch: number[] = [];
  let nextEnemyId = 1;
  let tidesCleared = 0;
  let tideReached = 1;
  let barrier = 0;

  for (let tideIdx = 0; tideIdx < data.tides.length; tideIdx++) {
    const tide: TideDef | undefined = data.tides[tideIdx];
    if (tide === undefined) {
      continue;
    }
    tideReached = tide.tideNumber;
    const tideHullDmgStart = telemetry.hullDamageTaken;
    let tideTicks = 0;
    let tideConcSum = 0;
    let tidePeakConc = 0;

    if (overclockDamageBonus > 0 || overclockArmorShredBonus > 0) {
      telemetry.wagerOverclockTides += 1;
    }
    if (mods.hasChokepointCompression) {
      telemetry.chokepointTides += 1;
    }
    if (mods.hasMutualFragility) {
      telemetry.fragilityPactTides += 1;
    }

    const activeOverclockDamageBonus = overclockDamageBonus;
    const activeOverclockArmorShredBonus = overclockArmorShredBonus;
    // Consumed on entering this tide; re-earned only if this tide is cleared cleanly with wager
    overclockDamageBonus = 0;
    overclockArmorShredBonus = 0;

    // Build deterministic spawn queue
    const spawnQueue: SpawnEvent[] = [];
    let spawnOrder = 0;
    for (let g = 0; g < tide.groups.length; g++) {
      const group = tide.groups[g];
      if (group === undefined) {
        continue;
      }
      const ashDef = ashlingById.get(group.ashlingId);
      if (ashDef === undefined) {
        throw new Error(`simulateRun: tide ${tide.tideNumber} references unknown ashling "${group.ashlingId}"`);
      }
      for (let m = 0; m < group.count; m++) {
        const spawnTime =
          (group.startDelaySec + m * group.intervalSec) / mods.wagerSpawnRateMult;
        spawnQueue.push({
          spawnTime,
          order: spawnOrder++,
          ashlingDef: ashDef,
        });
      }
    }
    if (
      mods.hasArmorBreakSalvage &&
      tide.tideNumber >= mods.salvageMinExtraTide &&
      mods.salvageExtraArmoredPerTide > 0 &&
      armoredDef !== undefined
    ) {
      for (let m = 0; m < mods.salvageExtraArmoredPerTide; m++) {
        spawnQueue.push({
          spawnTime: (3.0 + m * 6.5) / mods.wagerSpawnRateMult,
          order: spawnOrder++,
          ashlingDef: armoredDef,
        });
      }
    }
    if (
      mods.hasSplitterFrenzy &&
      tide.tideNumber >= mods.splitterMinExtraTide &&
      mods.splitterExtraPerTide > 0 &&
      splitterDef !== undefined
    ) {
      for (let m = 0; m < mods.splitterExtraPerTide; m++) {
        spawnQueue.push({
          spawnTime: (2.0 + m * 5.5) / mods.wagerSpawnRateMult,
          order: spawnOrder++,
          ashlingDef: splitterDef,
        });
      }
    }
    spawnQueue.sort(compareSpawnEvents);

    const enemies: ActiveEnemy[] = [];
    const shells: ActiveMortarShell[] = [];
    const burnZones: ActiveBurnZone[] = [];
    const returningBlades: ActiveReturningBlade[] = [];

    let nextSpawnIdx = 0;
    let tideElapsed = 0;
    let heat = 0;
    let throttleTier: ThrottleTier = DEFAULT_THROTTLE_TIER;
    let fireCooldownTier: ThrottleTier = DEFAULT_THROTTLE_TIER;
    let overheatLockTimer = 0;
    let exitedOverheatLastTick = false;
    let turretRecoil = 0;
    let heatFlareCeaseFireSec = 0;
    let lockCutRemainingThisOverheat = 0;
    let inOverheatBlastResolution = false;
    let shotOverheatedMuzzle = false;
    let pendingOverheatShotKills = 0;
    let fireCooldown = 0;
    let hasFiredThisTide = false;
    let isHeatVenting = false;
    let isManualVenting = false;
    let isColdBoreCooling = false;
    let breachedThisTide = false;
    let anyEnemyDiedThisTick = false;
    let aegisReady = mods.hasAegisPlate;
    let timeSinceHullDamaged = 0;
    let aegisKillCutUsedThisCycle = 0;
    barrier = mods.hasManualVentBarrier ? Math.min(barrier, mods.ventBarrierMax) : 0;
    let ventArmed = false;
    let ventBarriersThisTide = 0;
    let fieldRepairThisTide = 0;
    let fieldRepairPostHoldReadySec = 0;
    let fieldRepairCurrentHoldRepairedHp = 0;
    let fieldRepairRepairedDuringCurrentHold = false;
    let fieldRepairPostHoldEmpowerSecLeft = 0;
    let fieldRepairPostHoldVolleysLeft = 0;
    let salvageHullHealUsedInTide = 0;
    let nonFiringNonOverheatSec = 0;
    let salvoShotIndex = 0;
    let tideOffspringStacks = 0;
    let offspringKillCritPrimed = false;
    let offspringKillCritPrimeCooldownLeftSec = 0;
    let killVentBudget = mods.killHeatRefundMaxPerSec;
    let fragilityHeatRefundBudgetUsed = 0;
    const makeFallbackWardenDef = (tideNumber: number, hpScale: number): TidebringerDef => {
      // Exact parity with src/sim/tide.ts makeWardenSpec() for T15 / T20 elite tides
      const formIndex = Math.max(1, Math.min(4, Math.floor(tideNumber / 5)));
      const extraTides = Math.max(0, tideNumber - 5);
      // TTK-equivalent to src/sim/tide.ts makeWardenSpec() in Redline-free sim.ts
      const rawHp = Math.round((420 + (formIndex - 1) * 280 + extraTides * 24) * 0.8);
      const rawShield = Math.round((140 + (formIndex - 1) * 110) * 0.8);
      const armor = Math.round(28 + (formIndex - 1) * 12);
      const shieldDr = clamp(armor / (armor + 50), 0.35, 0.62);
      const safeScale = hpScale > 0 ? hpScale : 1;
      const baseHp = rawHp / safeScale;
      const speed = Number((32 + (formIndex - 1) * 3.5).toFixed(2));
      const basePhase = {
        phaseIndex: 1 as const,
        name: `执潮守卫·形态${formIndex}`,
        hpThresholdRatio: 1,
        transitionStaggerSec: 0,
        speed,
        stopRange: 0,
        shieldGrantRatio: rawShield / rawHp,
        shieldDamageReduction: shieldDr,
        armorHardness: 0.85,
        knockbackResist: 0.85,
      };
      return {
        id: 'tidebringer-ironspine',
        name: `执潮者·形态${formIndex}`,
        subtitle: '重压执潮',
        tideNumber,
        spawnDelaySec: 1.5,
        baseHp,
        bodyRadius: 44,
        contactDamage: 35,
        attackCooldownSec: 2.0,
        reward: 65 + (formIndex - 1) * 35,
        threatWeight: 10,
        phases: [
          basePhase,
          { ...basePhase, phaseIndex: 2 as const, hpThresholdRatio: 0.6, shieldGrantRatio: 0 },
          { ...basePhase, phaseIndex: 3 as const, hpThresholdRatio: 0.25, shieldGrantRatio: 0 },
        ],
      };
    };

    const tidebringerDef =
      tidebringerByTide.get(tide.tideNumber) ??
      (tide.isEliteTide && tidebringerByTide.size > 0
        ? makeFallbackWardenDef(tide.tideNumber, tide.hpScale)
        : undefined);
    let tidebringerSpawned = false;
    let activeTidebringer: ActiveEnemy | undefined;
    let climaxBanished = false;

    const effectiveSpawnYLimit = SPAWN_Y_LIMIT * mods.spawnWidthMult;

    const spawnEnemy = (
      def: AshlingDef,
      x: number,
      y: number,
      isOffspring = false,
      summonerBossId?: number,
    ): void => {
      const scaledHp = def.hp * tide.hpScale * mods.enemyHpMult;
      const scaledShield = def.shield * tide.hpScale * mods.enemyHpMult;
      enemies.push({
        id: nextEnemyId++,
        def,
        x,
        y,
        hp: scaledHp,
        maxHp: scaledHp,
        shield: scaledShield,
        attackTimer: def.attackCooldownSec * 0.5,
        snareTimer: 0,
        snareSpeedMult: 1,
        isOffspring,
        ...(summonerBossId !== undefined ? { summonerBossId } : {}),
        alive: true,
        tbPhaseIdx: 0,
        tbStaggerTimer: 0,
        tbInterruptStaggerTimer: 0,
        tbSummonTimer: 0,
        tbSummonsUsed: 0,
        tbEscortBacklashCount: 0,
        tbPressureTimer: 0,
        tbTelegraphTimer: 0,
        tbTelegraphDamage: 0,
        tbTelegraphShieldDamage: 0,
        tbSurgeTimer: 0,
        shieldDamageReduction: def.shieldDamageReduction,
        knockbackResist: def.knockbackResist,
        moveSpeedBase: def.speed,
        stopRange: def.attackRange,
      });
      if (Math.abs(y) > telemetry.maxEnemyAbsY) {
        telemetry.maxEnemyAbsY = Math.abs(y);
      }
    };

    const spawnTidebringer = (tb: TidebringerDef): void => {
      const p0 = tb.phases[0];
      const scaledHp = tb.baseHp * tide.hpScale * mods.enemyHpMult;
      const scaledShield = scaledHp * p0.shieldGrantRatio;
      const synthDef: AshlingDef = {
        id: tb.id,
        name: tb.name,
        archetype: 'armored',
        hp: tb.baseHp,
        shield: tb.baseHp * p0.shieldGrantRatio,
        shieldDamageReduction: p0.shieldDamageReduction,
        speed: p0.speed,
        contactDamage: tb.contactDamage,
        attackRange: p0.stopRange,
        attackCooldownSec: tb.attackCooldownSec,
        armorHardness: p0.armorHardness,
        knockbackResist: p0.knockbackResist,
        threatWeight: tb.threatWeight,
      };
      const pressureInterval =
        p0.pressure !== undefined && 'intervalSec' in p0.pressure
          ? p0.pressure.intervalSec *
            (tb.id === 'tidebringer-breachfang' || tb.id === 'tidebringer-ashencrown' ? 0.35 : 1)
          : 0;
      const bossEnemy: ActiveEnemy = {
        id: nextEnemyId++,
        def: synthDef,
        x: ROAD_LENGTH,
        y: 0,
        hp: scaledHp,
        maxHp: scaledHp,
        shield: scaledShield,
        attackTimer: tb.attackCooldownSec * 0.5,
        snareTimer: 0,
        snareSpeedMult: 1,
        isOffspring: false,
        alive: true,
        tidebringer: tb,
        tbPhaseIdx: 0,
        tbStaggerTimer: p0.transitionStaggerSec,
        tbInterruptStaggerTimer: 0,
        tbSummonTimer: p0.summon !== undefined ? p0.summon.intervalSec : 0,
        tbSummonsUsed: 0,
        tbEscortBacklashCount: 0,
        tbPressureTimer: pressureInterval,
        tbTelegraphTimer: 0,
        tbTelegraphDamage: 0,
        tbTelegraphShieldDamage: 0,
        tbSurgeTimer: 0,
        shieldDamageReduction: p0.shieldDamageReduction,
        knockbackResist: p0.knockbackResist,
        // [R25-D5] Mirror live src/sim/tide.ts:546 & tidebringer.ts:1152-1160: Tidebringer phase.speed is in world px/s -> divide by ROAD_TO_WORLD_SCALE (0.75) for road units/s
        moveSpeedBase: p0.speed / ROAD_TO_WORLD_SCALE,
        stopRange: p0.stopRange,
      };
      enemies.push(bossEnemy);
      activeTidebringer = bossEnemy;
      if (p0.summon !== undefined && p0.summon.onEnterCount > 0) {
        const escortDef = ashlingById.get(p0.summon.ashlingId);
        if (escortDef !== undefined) {
          const toSpawn = Math.min(p0.summon.onEnterCount, p0.summon.maxTotalSummons);
          const maxLinks = p0.shieldTether?.maxLinks ?? 0;
          let liveLinks = 0;
          for (let s = 0; s < toSpawn; s++) {
            const side = s % 2 === 0 ? -1 : 1;
            // [R24-D4] Mirror src/sim & cards.ts #18 ("不含执潮者及召潮/裂生增援"): summons use full SPAWN_Y_LIMIT
            const sy = clamp(
              side * p0.summon.flankOffset,
              -SPAWN_Y_LIMIT,
              SPAWN_Y_LIMIT,
            );
            const bindId = maxLinks > 0 ? (liveLinks < maxLinks ? bossEnemy.id : undefined) : bossEnemy.id;
            if (bindId !== undefined && maxLinks > 0) {
              liveLinks += 1;
            }
            spawnEnemy(escortDef, ROAD_LENGTH, sy, false, bindId);
          }
          bossEnemy.tbSummonsUsed += toSpawn;
        }
      }
    };

    const applyBarrageCoreExposureSim = (target: ActiveEnemy, phase: TidebringerPhaseDef): void => {
      if (target.tidebringer?.id !== 'tidebringer-ashencrown') {
        return;
      }
      // [Commit #79B] Core exposure amplifies damage strictly while shield > 0 (src/sim/tidebringer.ts:173-210)
      if (target.shield > 0) {
        target.shieldDamageReduction = Math.min(
          phase.shieldDamageReduction,
          BARRAGE_CORE_EXPOSED_SHIELD_DR,
        );
      } else {
        target.shieldDamageReduction = phase.shieldDamageReduction;
      }
    };

    const restoreTidebringerPhaseDefenseSim = (
      target: ActiveEnemy,
      phase: TidebringerPhaseDef,
    ): void => {
      if (target.tidebringer?.id !== 'tidebringer-ashencrown') {
        return;
      }
      target.shieldDamageReduction = phase.shieldDamageReduction;
    };

    const tryAdvanceTidebringerPhase = (target: ActiveEnemy): void => {
      const tb = target.tidebringer;
      if (tb === undefined || target.tbPhaseIdx + 1 >= tb.phases.length) {
        return;
      }
      const nextPhase = tb.phases[target.tbPhaseIdx + 1];
      if (nextPhase === undefined) {
        return;
      }
      const thresholdHp = target.maxHp * nextPhase.hpThresholdRatio;
      if (target.hp > thresholdHp) {
        return;
      }
      // Strict phase-threshold HP clamp so single massive crit cannot skip Phase 2
      target.hp = Math.max(1e-6, thresholdHp);
      target.tbPhaseIdx += 1;
      target.shield = target.maxHp * nextPhase.shieldGrantRatio;
      target.shieldDamageReduction = nextPhase.shieldDamageReduction;
      target.knockbackResist = nextPhase.knockbackResist;
      // [R25-D5] Mirror live src/sim/tidebringer.ts:1152-1160: Tidebringer phase.speed is in world px/s -> road units/s
      target.moveSpeedBase = nextPhase.speed / ROAD_TO_WORLD_SCALE;
      target.stopRange = nextPhase.stopRange;
      // [R57-D3] Mirror src/sim/tidebringer.ts:937-947 — wall-parked Boss entering a standoff phase recoils cleanly off the defense line
      if (nextPhase.stopRange > 0) {
        const rawRadiusWorld = Number((tb.bodyRadius * ROAD_TO_WORLD_SCALE).toFixed(4));
        const bossRadiusWorld = Math.max(
          BOSS_MIN_COLOSSAL_RADIUS,
          Math.round(rawRadiusWorld * BOSS_COLOSSAL_RADIUS_SCALE),
        );
        const wallClearRoad = (bossRadiusWorld + 28) / ROAD_TO_WORLD_SCALE;
        const maxSafeRoad = Math.min(
          ROAD_LENGTH,
          (DEFENSE_LINE_Y - BOSS_ENGAGE_Y) / ROAD_TO_WORLD_SCALE,
        );
        const safeStandoffRoad = Math.min(
          maxSafeRoad,
          Math.max(wallClearRoad, nextPhase.stopRange * 0.5),
        );
        if (target.x < wallClearRoad && target.x < safeStandoffRoad) {
          target.x = safeStandoffRoad;
        }
      }
      target.attackTimer = tb.attackCooldownSec * 0.5;
      target.tbStaggerTimer = nextPhase.transitionStaggerSec;
      target.tbInterruptStaggerTimer = 0;
      target.tbSummonsUsed = 0;
      target.tbEscortBacklashCount = 0;
      target.tbSummonTimer = nextPhase.summon !== undefined ? nextPhase.summon.intervalSec : 0;
      // [Boss #63] Mirror src/sim/tidebringer.ts:1021-1025 — include Ironspine P3 lunge_surge 0.35x opening lead
      const useOpeningLead =
        nextPhase.pressure?.kind === 'ranged_barrage' ||
        tb.id === 'tidebringer-breachfang' ||
        tb.id === 'tidebringer-ashencrown' ||
        (tb.id === 'tidebringer-ironspine' && nextPhase.pressure?.kind === 'lunge_surge');
      target.tbPressureTimer =
        nextPhase.pressure !== undefined && 'intervalSec' in nextPhase.pressure
          ? nextPhase.pressure.intervalSec * (useOpeningLead ? 0.35 : 1)
          : 0;
      target.tbTelegraphTimer = 0;
      target.tbTelegraphDamage = 0;
      target.tbTelegraphShieldDamage = 0;
      target.tbSurgeTimer = 0;
      // Mirror src/sim/tidebringer.ts:583-588 — unbind previous-phase escorts on phase switch
      for (let b = 0; b < enemies.length; b++) {
        const esc = enemies[b];
        if (esc !== undefined && esc.summonerBossId === target.id) {
          esc.summonerBossId = undefined;
        }
      }

      if (nextPhase.summon !== undefined && nextPhase.summon.onEnterCount > 0) {
        const escortDef = ashlingById.get(nextPhase.summon.ashlingId);
        if (escortDef !== undefined) {
          const toSpawn = Math.min(nextPhase.summon.onEnterCount, nextPhase.summon.maxTotalSummons);
          const maxLinks = nextPhase.shieldTether?.maxLinks ?? 0;
          let liveLinks = 0;
          if (maxLinks > 0) {
            for (let b = 0; b < enemies.length; b++) {
              const esc = enemies[b];
              if (esc !== undefined && esc.alive && esc.summonerBossId === target.id) {
                liveLinks += 1;
              }
            }
          }
          for (let s = 0; s < toSpawn; s++) {
            const side = s % 2 === 0 ? -1 : 1;
            // [R24-D4] Mirror src/sim & cards.ts #18: phase-enter summons use full SPAWN_Y_LIMIT
            const sy = clamp(
              target.y + side * nextPhase.summon.flankOffset,
              -SPAWN_Y_LIMIT,
              SPAWN_Y_LIMIT,
            );
            const bindId = maxLinks > 0 ? (liveLinks < maxLinks ? target.id : undefined) : target.id;
            if (bindId !== undefined && maxLinks > 0) {
              liveLinks += 1;
            }
            spawnEnemy(escortDef, target.x, sy, false, bindId);
          }
          target.tbSummonsUsed += toSpawn;
        }
      }
    };

    // [R19-3 / Commit 5K #79B] Hoisted out of applyDamage to avoid per-hit / per-shield-break closure allocations
    const applyBossTelegraphInterruptProgress = (
      boss: ActiveEnemy,
      prevBossShield: number,
      dealtDamage: number,
    ): boolean => {
      if (boss.tidebringer === undefined || boss.hp <= 0 || dealtDamage <= 0) {
        return false;
      }
      const tbPhase = boss.tidebringer.phases[boss.tbPhaseIdx];
      if (boss.tbTelegraphTimer <= 0) {
        // [Commit #79B / R28-D6] Mirror src/sim/tidebringer.ts:1460-1508: T5 Ironspine P1 carapace shield shatter -> 24t stagger + 20u pushback
        if (
          boss.tidebringer.id === 'tidebringer-ironspine' &&
          boss.tbPhaseIdx === 0 &&
          boss.tbStaggerTimer <= 0 &&
          tbPhase !== undefined &&
          tbPhase.shieldGrantRatio > 0 &&
          prevBossShield > 0
        ) {
          const shieldDealt = Math.max(0, prevBossShield - Math.max(0, boss.shield));
          if (shieldDealt > 0) {
            const accumulated = boss.tbTelegraphShieldDamage + shieldDealt;
            if (boss.shield > 0) {
              boss.tbTelegraphShieldDamage = accumulated;
              return false;
            }
            const phaseMaxShield = Math.round(boss.maxHp * tbPhase.shieldGrantRatio);
            const minMeaningfulCarapace = Math.max(10, phaseMaxShield * 0.2);
            boss.tbTelegraphShieldDamage = 0;
            if (accumulated >= minMeaningfulCarapace) {
              boss.tbInterruptStaggerTimer = Math.max(
                boss.tbInterruptStaggerTimer,
                IRONSPINE_P1_SHIELD_SHATTER_STAGGER_TICKS / TICK_RATE,
              );
              const rawRadiusWorld = Number(
                (boss.tidebringer.bodyRadius * ROAD_TO_WORLD_SCALE).toFixed(4),
              );
              const bossRadiusWorld = Math.max(
                BOSS_MIN_COLOSSAL_RADIUS,
                Math.round(rawRadiusWorld * BOSS_COLOSSAL_RADIUS_SCALE),
              );
              const minBossY = Math.max(BOSS_ENGAGE_Y, 108 + bossRadiusWorld);
              const maxSafeRoad = Math.min(
                ROAD_LENGTH,
                (DEFENSE_LINE_Y - minBossY) / ROAD_TO_WORLD_SCALE,
              );
              const ceilRoad = Math.max(boss.x, maxSafeRoad);
              boss.x = Math.min(
                ceilRoad,
                boss.x + IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS,
              );
              telemetry.ironspineP1ShieldShatters += 1;
            }
          }
        }
        return false;
      }
      const pr = tbPhase?.pressure;
      const ci = tbPhase?.chargeInterrupt;
      if (
        tbPhase === undefined ||
        pr === undefined ||
        (pr.kind !== 'lunge_surge' && pr.kind !== 'ranged_barrage')
      ) {
        return false;
      }
      boss.tbTelegraphDamage += dealtDamage;
      const shieldDealt =
        prevBossShield > 0 ? Math.max(0, prevBossShield - Math.max(0, boss.shield)) : 0;
      boss.tbTelegraphShieldDamage += shieldDealt;
      // [R57-D3 / Commit 6F #359 #89M1] Mirror src/sim/tidebringer.ts computeTidebringerChargeInterruptThreshold (Endless 7200/400 cap, zero drift <= T20)
      const resolvedRatio = resolveTidebringerPhaseInterruptThresholdRatio(tbPhase);
      const thresholdRatio = resolvedRatio > 0 ? resolvedRatio : 0.1;
      const damageThreshold = computeTidebringerChargeInterruptThreshold(
        boss.maxHp,
        thresholdRatio,
        ci !== undefined,
        tide.tideNumber,
      );
      const shieldShattered = prevBossShield > 0 && boss.shield <= 0;
      const minMeaningfulShield = Math.max(10, damageThreshold * 0.2);
      const meaningfulShieldBreak =
        shieldShattered && boss.tbTelegraphShieldDamage >= minMeaningfulShield;
      if (meaningfulShieldBreak || boss.tbTelegraphDamage >= damageThreshold) {
        const accumulatedDmg = boss.tbTelegraphDamage;
        const accumulatedShieldDmg = boss.tbTelegraphShieldDamage;
        boss.tbTelegraphTimer = 0;
        boss.tbTelegraphDamage = 0;
        boss.tbTelegraphShieldDamage = 0;
        boss.tbSurgeTimer = 0;
        if (pr.kind === 'ranged_barrage') {
          restoreTidebringerPhaseDefenseSim(boss, tbPhase);
        }
        let backfireBrokeShield = false;
        const nextPhase = boss.tidebringer.phases[boss.tbPhaseIdx + 1];
        const minHpFloor =
          nextPhase !== undefined
            ? Math.max(1, Math.ceil(boss.maxHp * clamp(nextPhase.hpThresholdRatio, 0, 1)) + 1)
            : 1;
        if (pr.kind === 'ranged_barrage') {
          // [Commit #79B / #89A / Commit 6F #347 #90B-R62] Mirror src/sim/tidebringer.ts:1957-2013:
          // 30% maxShield shatter + continuous proportional spillover into 3.5% maxHp overload for Ashencrown & Veilcaster P2/P3.
          const phaseMaxShield =
            tbPhase.shieldGrantRatio > 0 ? Math.round(boss.maxHp * tbPhase.shieldGrantRatio) : 0;
          const targetShieldBackfire = Math.round(
            phaseMaxShield * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
          );
          let actualBackfireShieldDamage = 0;
          if (boss.shield > 0 && targetShieldBackfire > 0) {
            const shieldBeforeBackfire = boss.shield;
            const drain = Math.min(shieldBeforeBackfire, targetShieldBackfire);
            boss.shield = Math.max(0, shieldBeforeBackfire - drain);
            actualBackfireShieldDamage = Math.max(0, shieldBeforeBackfire - boss.shield);
            if (shieldBeforeBackfire > 0 && boss.shield <= 0) {
              backfireBrokeShield = true;
            }
          }
          const isBareCoreBarrageBoss =
            boss.tidebringer.id === 'tidebringer-ashencrown' ||
            (boss.tidebringer.id === 'tidebringer-veilcaster' &&
              (boss.tbPhaseIdx === 1 || boss.tbPhaseIdx === 2));
          if (isBareCoreBarrageBoss && boss.shield <= 0) {
            const shieldUsed = Math.min(
              targetShieldBackfire,
              accumulatedShieldDmg + actualBackfireShieldDamage,
            );
            // [Commit 6Y / Gap 4 Parity] Mirror live src/sim/tidebringer.ts:1987-1990: decouple rampStart from accumulatedShieldDmg
            const rampStart = damageThreshold * 0.5;
            const effortScale = meaningfulShieldBreak
              ? clamp((accumulatedDmg - rampStart) / Math.max(1, damageThreshold - rampStart), 0, 1)
              : 1;
            const leftoverFrac =
              (targetShieldBackfire > 0 ? clamp(1 - shieldUsed / targetShieldBackfire, 0, 1) : 1) *
              effortScale;
            if (leftoverFrac > 0) {
              const rawBackfireHp = Math.round(
                boss.maxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * leftoverFrac,
              );
              if (rawBackfireHp > 0 && boss.hp > minHpFloor) {
                const nextHp = Math.max(minHpFloor, boss.hp - rawBackfireHp);
                const actualBackfireHp = boss.hp - nextHp;
                if (actualBackfireHp > 0) {
                  boss.hp = nextHp;
                  // [Commit #81C / R30-A1] Mirror src/sim/tidebringer.ts: suppress < 0.5 float dust
                  if (Math.round(actualBackfireHp) > 0) {
                    telemetry.bareCoreBackfires += 1;
                  }
                }
              }
            }
          }
        } else if (
          pr.kind === 'lunge_surge' &&
          ci?.backfireShieldRatio !== undefined &&
          Number.isFinite(ci.backfireShieldRatio) &&
          ci.backfireShieldRatio > 0 &&
          boss.shield > 0 &&
          tbPhase.shieldGrantRatio > 0
        ) {
          // [Commit 6B / #289 Boss #90A] Mirror src/sim/tidebringer.ts:2015-2033: Breachfang P3 chargeInterrupt shield backfire
          const backfireRatio = clamp(ci.backfireShieldRatio, 0, 0.5);
          const phaseMaxShield = Math.round(boss.maxHp * tbPhase.shieldGrantRatio);
          const backfireShield = Math.round(phaseMaxShield * backfireRatio);
          if (backfireShield > 0) {
            const shieldBeforeBackfire = boss.shield;
            boss.shield = Math.max(0, shieldBeforeBackfire - backfireShield);
            if (shieldBeforeBackfire > 0 && boss.shield <= 0) {
              backfireBrokeShield = true;
            }
          }
        } else if (
          pr.kind === 'lunge_surge' &&
          boss.tidebringer.id === 'tidebringer-ashencrown'
        ) {
          // [Commit 6F / #347 #90B-R62] Mirror src/sim/tidebringer.ts:2034-2089:
          // Ashencrown P3 lunge_surge interrupt applies 60% maxShield shatter with continuous proportional spillover into 14% maxHp overload.
          const phaseMaxShield =
            tbPhase.shieldGrantRatio > 0 ? Math.round(boss.maxHp * tbPhase.shieldGrantRatio) : 0;
          const targetShieldBackfire = Math.round(
            phaseMaxShield * ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
          );
          let actualBackfireShieldDamage = 0;
          if (boss.shield > 0 && targetShieldBackfire > 0) {
            const shieldBeforeBackfire = boss.shield;
            const drain = Math.min(shieldBeforeBackfire, targetShieldBackfire);
            boss.shield = Math.max(0, shieldBeforeBackfire - drain);
            actualBackfireShieldDamage = Math.max(0, shieldBeforeBackfire - boss.shield);
            if (shieldBeforeBackfire > 0 && boss.shield <= 0) {
              backfireBrokeShield = true;
            }
          }
          if (boss.shield <= 0) {
            const shieldUsed = Math.min(
              targetShieldBackfire,
              accumulatedShieldDmg + actualBackfireShieldDamage,
            );
            // [Commit 6Y / Gap 4 Parity] Mirror live src/sim/tidebringer.ts:2070-2073: decouple rampStart from accumulatedShieldDmg
            const rampStart = damageThreshold * 0.5;
            const effortScale = meaningfulShieldBreak
              ? clamp((accumulatedDmg - rampStart) / Math.max(1, damageThreshold - rampStart), 0, 1)
              : 1;
            const leftoverFrac =
              (targetShieldBackfire > 0 ? clamp(1 - shieldUsed / targetShieldBackfire, 0, 1) : 1) *
              effortScale;
            if (leftoverFrac > 0) {
              const rawBackfireHp = Math.round(
                boss.maxHp * ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * leftoverFrac,
              );
              if (rawBackfireHp > 0 && boss.hp > minHpFloor) {
                const nextHp = Math.max(minHpFloor, boss.hp - rawBackfireHp);
                const actualBackfireHp = boss.hp - nextHp;
                if (actualBackfireHp > 0) {
                  boss.hp = nextHp;
                  if (Math.round(actualBackfireHp) > 0) {
                    telemetry.bareCoreBackfires += 1;
                  }
                }
              }
            }
          }
        }
        if (
          pr.kind === 'lunge_surge' &&
          ci?.counterplayTurretHeatCool !== undefined &&
          Number.isFinite(ci.counterplayTurretHeatCool) &&
          ci.counterplayTurretHeatCool > 0 &&
          overheatLockTimer <= 0
        ) {
          // [Commit 6B / #289 Boss #90A] Mirror src/sim/tidebringer.ts:1864-1882: Breachfang P3 chargeInterrupt turret heat cool
          const rawCool = clamp(ci.counterplayTurretHeatCool, 0, 40);
          if (rawCool > 0) {
            heat = Math.max(0, heat - Math.min(heat, rawCool));
          }
        }
        if (ci !== undefined) {
          boss.tbInterruptStaggerTimer = ci.staggerSec;
          boss.x = Math.min(ROAD_LENGTH, boss.x + ci.pushbackRoadUnits);
        } else {
          // [R57-D3] Mirror src/sim/tidebringer.ts:1288-1291 DEFAULT_INTERRUPT_STAGGER_TICKS (27t = 0.45s) non-invulnerable stagger
          boss.tbInterruptStaggerTimer = Math.max(
            boss.tbInterruptStaggerTimer,
            DEFAULT_INTERRUPT_STAGGER_TICKS / TICK_RATE,
          );
        }
        boss.tbPressureTimer = pr.intervalSec;
        boss.knockbackResist = tbPhase.knockbackResist;
        return backfireBrokeShield;
      }
      if (pr.kind === 'ranged_barrage' && boss.shield <= 0) {
        restoreTidebringerPhaseDefenseSim(boss, tbPhase);
      }
      return false;
    };

    const triggerArmorBreakSalvageSim = (source: ActiveEnemy, depth: number): void => {
      telemetry.armorSalvagePulses += 1;
      if (mods.salvageHullHealOnBreak > 0 && hp > 0) {
        // [Commit 6B / #288 Core Slice H] Mirror src/sim/engine.ts:3465-3484 realized per-tide heal budget (0 consumed at full HP)
        const maxPerTide = mods.salvageHullHealMaxPerTide;
        const allowedHeal =
          maxPerTide > 0
            ? Math.min(
                mods.salvageHullHealOnBreak,
                Math.max(0, Math.round((maxPerTide - salvageHullHealUsedInTide) * 100) / 100),
              )
            : mods.salvageHullHealOnBreak;
        if (allowedHeal > 0) {
          const beforeHp = hp;
          hp = Math.min(effectiveMaxHp, hp + allowedHeal);
          const realizedHeal = Math.max(0, Math.round((hp - beforeHp) * 100) / 100);
          telemetry.hullRepaired += hp - beforeHp;
          if (maxPerTide > 0 && realizedHeal > 0) {
            salvageHullHealUsedInTide =
              Math.round((salvageHullHealUsedInTide + realizedHeal) * 100) / 100;
          }
        }
      }
      if (mods.salvagePulseRadius > 0 && mods.salvageNearbyShieldStripRatio > 0) {
        const pulseR = mods.salvagePulseRadius;
        const stripRatio = mods.salvageNearbyShieldStripRatio;
        for (let k = 0; k < enemies.length; k++) {
          const other = enemies[k];
          if (
            other === undefined ||
            !other.alive ||
            other.id === source.id ||
            other.shield <= 0 ||
            other.tbStaggerTimer > 0
          ) {
            continue;
          }
          const lateralAspect = other.tidebringer !== undefined ? 1.0 : SALVAGE_LATERAL_ASPECT;
          const effectivePulseR =
            other.tidebringer !== undefined ? pulseR + other.tidebringer.bodyRadius : pulseR;
          if (Math.hypot(other.x - source.x, (other.y - source.y) * lateralAspect) <= effectivePulseR) {
            const prevOtherShield = other.shield;
            other.shield = Math.max(0, prevOtherShield * (1 - stripRatio));
            const stripped = prevOtherShield - other.shield;
            if (other.tidebringer !== undefined && stripped > 0) {
              const backfireBrokeOtherShield = applyBossTelegraphInterruptProgress(
                other,
                prevOtherShield,
                stripped,
              );
              if (backfireBrokeOtherShield && depth < 1) {
                triggerArmorBreakSalvageSim(other, depth + 1);
              }
            }
          }
        }
      }
    };

    const applyDamage = (
      target: ActiveEnemy,
      rawDamage: number,
      armorShred: number,
      knockback: number,
      canCrit: boolean,
      isBurn: boolean,
      extraCritChance = 0,
      shrapnelDepth = 0,
      shieldDamageMult = 1,
      isNonRicochetDirect = false,
      critPrimed = false,
    ): number => {
      if (!target.alive || rawDamage <= 0 || target.tbStaggerTimer > 0) {
        return 0;
      }
      let dmg = rawDamage;
      // Tidebringer shield_tether reduces incoming damage while any summoned escort remains alive (unshreddable)
      if (target.tidebringer !== undefined) {
        const tbPhase = target.tidebringer.phases[target.tbPhaseIdx];
        const tether = tbPhase?.shieldTether;
        if (tether !== undefined && tether.bossDamageReduction > 0 && tether.maxLinks > 0) {
          let hasLiveTether = false;
          for (let b = 0; b < enemies.length; b++) {
            const escort = enemies[b];
            if (escort !== undefined && escort.alive && escort.summonerBossId === target.id) {
              hasLiveTether = true;
              break;
            }
          }
          if (hasLiveTether) {
            dmg *= 1 - tether.bossDamageReduction;
          }
        }
      }
      // Tidebringer escort_bulwark aura & swarm_tempo_surge global ruleOverride (non-stacking max DR for non-bosses)
      if (target.tidebringer === undefined && activeTidebringer !== undefined && activeTidebringer.alive) {
        const boss = activeTidebringer;
        const phase = boss.tidebringer?.phases[boss.tbPhaseIdx];
        let bestBulwarkDr = 0;
        if (phase?.pressure?.kind === 'escort_bulwark') {
          if (
            Math.hypot(
              (target.x - boss.x) * ROAD_TO_WORLD_SCALE,
              (target.y - boss.y) * WORLD_LATERAL_SCALE,
            ) <=
            phase.pressure.auraRadius * ROAD_TO_WORLD_SCALE + 1e-9
          ) {
            bestBulwarkDr = phase.pressure.escortDamageReduction;
          }
        }
        if (phase?.ruleOverride?.kind === 'swarm_tempo_surge') {
          const rawLawDr = phase.ruleOverride.escortDamageReduction;
          const safeLawDr = Number.isFinite(rawLawDr) ? clamp(rawLawDr, 0, 0.5) : 0;
          if (safeLawDr > bestBulwarkDr) {
            bestBulwarkDr = safeLawDr;
          }
        }
        if (bestBulwarkDr > 0) {
          dmg *= 1 - bestBulwarkDr;
        }
      }
      let effectiveArmorShred = armorShred;
      if (canCrit) {
        const critChance = clamp(
          turret.stats.critChance +
            extraCritChance +
            tideOffspringStacks * mods.offspringCritChancePerKill,
          0,
          1,
        );
        const naturalCrit = critChance > 0 && rng.chance(critChance);
        const didCrit = naturalCrit || (critPrimed && isNonRicochetDirect);
        if (didCrit) {
          const critMult =
            turret.stats.critMultiplier +
            tideOffspringStacks * mods.offspringCritMultPerKill;
          dmg *= critMult;
          if (
            isNonRicochetDirect &&
            mods.offspringMaxStacksCritArmorShredBonus > 0 &&
            mods.offspringMaxStacksPerTide > 0 &&
            tideOffspringStacks >= mods.offspringMaxStacksPerTide &&
            !(mods.hasPolarity && salvoShotIndex % 2 === 0 && mods.polarityEvenArmorShredMult <= 0)
          ) {
            effectiveArmorShred = clamp(
              effectiveArmorShred + mods.offspringMaxStacksCritArmorShredBonus,
              0,
              1,
            );
          }
        }
      }

      const prevShield = target.shield;
      const prevPhaseIdx = target.tbPhaseIdx;
      let dealt = 0;
      let shieldBroken = false;
      if (target.shield > 0) {
        const effectiveReduction = target.shieldDamageReduction * (1 - clamp(effectiveArmorShred, 0, 1));
        const safeShieldMult = Number.isFinite(shieldDamageMult) && shieldDamageMult > 0 ? shieldDamageMult : 1;
        const mitigated = dmg * safeShieldMult * (1 - effectiveReduction);
        if (mitigated < target.shield) {
          target.shield -= mitigated;
          dealt = mitigated;
        } else {
          const shieldConsumed = target.shield;
          const overflowFrac = Math.max(0, 1 - shieldConsumed / Math.max(1e-9, mitigated));
          target.shield = 0;
          shieldBroken = true;
          const hpDmg = dmg * overflowFrac;
          target.hp -= hpDmg;
          dealt = shieldConsumed + hpDmg;
        }
      } else {
        target.hp -= dmg;
        dealt = dmg;
      }

      if (target.tidebringer !== undefined) {
        tryAdvanceTidebringerPhase(target);
      }

      const phaseChanged = target.tbPhaseIdx !== prevPhaseIdx;
      if (!phaseChanged) {
        if (applyBossTelegraphInterruptProgress(target, prevShield, dealt)) {
          shieldBroken = true;
        }
      }

      if (isBurn) {
        telemetry.burnDamage += dealt;
      }

      if (shieldBroken && mods.hasArmorBreakSalvage) {
        triggerArmorBreakSalvageSim(target, 0);
      }

      if (target.hp > 0) {
        if (knockback > 0) {
          const push = knockback * (1 - clamp(target.knockbackResist, 0, 1));
          if (push > 0) {
            target.x = Math.min(ROAD_LENGTH, target.x + push);
          }
        }
      } else {
        target.alive = false;
        anyEnemyDiedThisTick = true;
        telemetry.totalKills += 1;

        // Mirror src/sim/engine.ts climax kill banishment: when Tide 20 Climax Tidebringer falls,
        // remaining non-boss ashers recede and pending spawns clear cleanly.
        if (target.tidebringer?.deathTier === 'climax' && hp > 0) {
          climaxBanished = true;
          nextSpawnIdx = spawnQueue.length;
          for (let k = 0; k < enemies.length; k++) {
            const other = enemies[k];
            if (other !== undefined && other.alive && other.id !== target.id && other.tidebringer === undefined) {
              other.alive = false;
              other.hp = 0;
              other.shield = 0;
            }
          }
        }

        // [R24-D5] Mirror src/sim/tidebringer.ts notifySummonedEscortKilled (Tide 10 Veilcaster shield tether backfire + stagger + #17 salvage hook)
        if (!climaxBanished && target.tidebringer === undefined && target.summonerBossId !== undefined) {
          const summonerId = target.summonerBossId;
          for (let k = 0; k < enemies.length; k++) {
            const boss = enemies[k];
            if (
              boss === undefined ||
              boss.id !== summonerId ||
              !boss.alive ||
              boss.hp <= 0 ||
              boss.tidebringer === undefined ||
              boss.tbStaggerTimer > 0
            ) {
              continue;
            }
            const tbPhase = boss.tidebringer.phases[boss.tbPhaseIdx];
            const tether = tbPhase?.shieldTether;
            if (tbPhase === undefined) {
              break;
            }
            if (tether !== undefined && tether.bossDamageReduction > 0 && tether.maxLinks > 0) {
              let remainingLinks = 0;
              for (let b = 0; b < enemies.length; b++) {
                const esc = enemies[b];
                if (esc !== undefined && esc.alive && esc.summonerBossId === boss.id) {
                  remainingLinks += 1;
                  if (remainingLinks >= tether.maxLinks) break;
                }
              }
              const backfireRatio =
                remainingLinks > 0
                  ? TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO
                  : TETHER_BREAK_SHIELD_BACKFIRE_RATIO;
              const phaseMaxShield = Math.round(boss.maxHp * tbPhase.shieldGrantRatio);
              let shieldBrokenByBackfire = false;
              if (boss.shield > 0 && phaseMaxShield > 0) {
                const backfire = Math.round(phaseMaxShield * backfireRatio);
                if (backfire > 0) {
                  const shieldBeforeBackfire = boss.shield;
                  boss.shield = Math.max(0, shieldBeforeBackfire - backfire);
                  shieldBrokenByBackfire = shieldBeforeBackfire > 0 && boss.shield <= 0;
                }
              }
              if (remainingLinks === 0) {
                const wasActiveTelegraphOrSurge =
                  boss.tbTelegraphTimer > 0 || boss.tbSurgeTimer > 0;
                boss.tbInterruptStaggerTimer = Math.max(
                  boss.tbInterruptStaggerTimer,
                  TETHER_BREAK_STAGGER_TICKS / TICK_RATE,
                );
                if (boss.tbTelegraphTimer > 0 && tbPhase.pressure?.kind === 'ranged_barrage') {
                  restoreTidebringerPhaseDefenseSim(boss, tbPhase);
                }
                boss.tbTelegraphTimer = 0;
                boss.tbTelegraphDamage = 0;
                boss.tbTelegraphShieldDamage = 0;
                boss.tbSurgeTimer = 0;
                if (wasActiveTelegraphOrSurge) {
                  boss.knockbackResist = tbPhase.knockbackResist;
                  if (tbPhase.pressure !== undefined && 'intervalSec' in tbPhase.pressure) {
                    boss.tbPressureTimer = tbPhase.pressure.intervalSec;
                  }
                }
              }
              if (shieldBrokenByBackfire && mods.hasArmorBreakSalvage) {
                triggerArmorBreakSalvageSim(boss, 0);
              }
            } else if (
              boss.tidebringer.id === 'tidebringer-ashencrown' &&
              (boss.tbPhaseIdx === 1 || boss.tbPhaseIdx === 2)
            ) {
              // [Commit 6F / #347 #90B-R62 + Commit 6G / R54-1] Mirror src/sim/tidebringer.ts:845-903:
              // Killing Ashencrown P2/P3 escorts rebounds 12% maxHp (P2 non-fissure) / 5% (P2 fissure-husk) / 7% (P3) shield-first into phase-clamped HP.
              // Cap P3 fallback cinder-dart backlash triggers to live TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES P3 maxTotalSummons (5x flare-skitter = 35% maxHp)
              // instead of letting 10 fallback cinder-darts inflate P3 backlash 2.0x to 70% maxHp.
              const p3LiveMaxBacklashes =
                TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES['tidebringer-ashencrown']?.[3]?.maxTotalSummons ?? 5;
              if (boss.tbPhaseIdx === 2 && boss.tbEscortBacklashCount >= p3LiveMaxBacklashes) {
                break;
              }
              boss.tbEscortBacklashCount += 1;
              const escortBacklashRatio =
                boss.tbPhaseIdx === 1
                  ? target.def.id === 'fissure-husk'
                    ? ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO
                    : ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO
                  : ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO;
              let backlashBudget = Math.round(boss.maxHp * escortBacklashRatio);
              let shieldBrokenByBacklash = false;
              if (backlashBudget > 0 && boss.shield > 0) {
                const shieldBefore = boss.shield;
                const shieldDrain = Math.min(shieldBefore, backlashBudget);
                boss.shield = Math.max(0, shieldBefore - shieldDrain);
                backlashBudget -= shieldBefore - boss.shield;
                shieldBrokenByBacklash = shieldBefore > 0 && boss.shield <= 0;
              }
              if (backlashBudget > 0 && boss.hp > 0) {
                const nextPhase = boss.tbPhaseIdx === 1 ? boss.tidebringer.phases[2] : undefined;
                const minHpFloor =
                  nextPhase !== undefined
                    ? Math.max(
                        1,
                        Math.ceil(boss.maxHp * clamp(nextPhase.hpThresholdRatio, 0, 1)) + 1,
                      )
                    : 1;
                if (boss.hp > minHpFloor) {
                  boss.hp = Math.max(minHpFloor, boss.hp - backlashBudget);
                }
              }
              if (shieldBrokenByBacklash) {
                if (boss.tbTelegraphTimer > 0 && tbPhase.pressure?.kind === 'ranged_barrage') {
                  restoreTidebringerPhaseDefenseSim(boss, tbPhase);
                }
                if (mods.hasArmorBreakSalvage) {
                  triggerArmorBreakSalvageSim(boss, 0);
                }
              }
            }
            break;
          }
        }

        const wasOverheatedBeforeKill = overheatLockTimer > 0;
        if (mods.hasKillHeatVent) {
          if (overheatLockTimer > 0) {
            if (!inOverheatBlastResolution && lockCutRemainingThisOverheat > 1e-9) {
              const cut = Math.min(
                overheatLockTimer,
                mods.killOverheatLockCutSec,
                lockCutRemainingThisOverheat,
              );
              overheatLockTimer -= cut;
              lockCutRemainingThisOverheat = Math.max(0, lockCutRemainingThisOverheat - cut);
              telemetry.lockSecShavedOnKill += cut;
              if (overheatLockTimer <= 1e-9) {
                overheatLockTimer = 0;
                exitedOverheatLastTick = true;
                heat = effectiveHeatMax * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
                fireCooldown = 0;
                fireCooldownTier = throttleTier;
              }
            }
          } else if (shotOverheatedMuzzle) {
            // [Commit 6W / R73B-3a] Mirror live src/sim/engine.ts:8047-8080: muzzle shot pushing heat>=max immediately enters overheat; kills on that shot shave lock instead of cancelling overheat
            pendingOverheatShotKills += 1;
          } else {
            // [Commit 7N / #831 Core Slice BJ R2 Parity] Mirror src/sim/engine.ts:2770-2795 resolveColdBoreHeatFloor:
            // under #07 cold_bore_burst, #02 kill_heat_vent cannot refund inside/below the cold-bore band.
            const coldFloorHeat = mods.hasColdBore
              ? resolveColdBoreHeatFloor(mods.coldBoreColdThreshold, effectiveHeatMax)
              : 0;
            const maxVentable =
              coldFloorHeat > 0 ? Math.max(0, heat - coldFloorHeat) : heat;
            const vented = Math.min(maxVentable, mods.killHeatRefund, killVentBudget);
            heat -= vented;
            if (Number.isFinite(killVentBudget)) {
              killVentBudget = Math.max(0, killVentBudget - vented);
            }
            telemetry.heatVentedOnKill += vented;
          }
        }

        // [Commit 7J / #766 Core Slice AX R2 Parity] Mirror src/sim/engine.ts:506-507,2840-2936 (closes R85-4 & AX-R1-1):
        // optional #20 mutual_fragility_pact.killHeatRefund vents non-overheated heat (<=0.75/s leaky bucket via MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC);
        // skipped when #02 kill_heat_vent is active (mods.killHeatRefund > 0) without debiting #02's killVentBudget,
        // and never fires on preKillOverheated unlock kills.
        if (
          mods.fragilityKillHeatRefund > 0 &&
          !(mods.killHeatRefund > 0) &&
          overheatLockTimer <= 0 &&
          !wasOverheatedBeforeKill &&
          !shotOverheatedMuzzle &&
          heat > 0
        ) {
          const remainingCap = Math.max(
            0,
            MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC - fragilityHeatRefundBudgetUsed,
          );
          if (remainingCap > 1e-9) {
            const refunded = Math.min(
              heat,
              mods.fragilityKillHeatRefund,
              remainingCap,
            );
            if (refunded > 0) {
              heat = Math.max(0, heat - refunded);
              fragilityHeatRefundBudgetUsed = Math.min(
                MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC,
                fragilityHeatRefundBudgetUsed + refunded,
              );
              telemetry.fragilityHeatRefunded += refunded;
            }
          }
        }

        if (mods.hasSplitterFrenzy && target.isOffspring) {
          if (tideOffspringStacks < mods.offspringMaxStacksPerTide) {
            tideOffspringStacks += 1;
            telemetry.offspringHarvestStacks += 1;
          }
          if (
            mods.offspringKillCritPrimeCooldownSec > 0 &&
            overheatLockTimer <= 0 &&
            !shotOverheatedMuzzle &&
            !offspringKillCritPrimed &&
            offspringKillCritPrimeCooldownLeftSec <= 1e-9
          ) {
            offspringKillCritPrimed = true;
            offspringKillCritPrimeCooldownLeftSec = mods.offspringKillCritPrimeCooldownSec;
          }
        }

        // [Commit 6X / #13 Core Slice AF Contract] Optional kill-reforge shaves active Aegis recharge timer while respecting minRechargeSec hit-free floor
        if (mods.hasAegisPlate && !aegisReady && mods.aegisRechargeCutOnKillSec > 0) {
          const minLower = Math.min(mods.aegisRechargeSec, 1.5);
          const minFloor = Number.isFinite(mods.aegisMinRechargeSec)
            ? Math.min(mods.aegisRechargeSec, Math.max(minLower, mods.aegisMinRechargeSec))
            : mods.aegisRechargeSec;
          const maxCycleCut = Math.max(0, mods.aegisRechargeSec - minFloor);
          const remainingCut = Math.max(0, maxCycleCut - aegisKillCutUsedThisCycle);
          if (remainingCut > 1e-9) {
            const cut = Math.min(mods.aegisRechargeCutOnKillSec, remainingCut);
            aegisKillCutUsedThisCycle += cut;
            timeSinceHullDamaged += cut;
            if (timeSinceHullDamaged + 1e-9 >= mods.aegisRechargeSec) {
              aegisReady = true;
              timeSinceHullDamaged = 0;
              aegisKillCutUsedThisCycle = 0;
            }
          }
        }

        if (mods.hasCorpseShrapnel && shrapnelDepth < 2) {
          // [Commit 6W / R73B-3b] Exact 2D world-px shrapnel reach with dual body radii (mirrors live src/sim/engine.ts:4645-4695)
          const shrapnelDmg = target.maxHp * mods.corpseShrapnelMaxHpRatio;
          const shrapnelShred = mods.corpseShrapnelArmorShred;
          const shrapnelWorldR = mods.corpseShrapnelRadius * ROAD_TO_WORLD_SCALE;
          const targetRadPx = getSimEnemyWorldRadiusPx(target);
          const snapshotLen = enemies.length;
          for (let k = 0; k < snapshotLen; k++) {
            const other = enemies[k];
            if (other === undefined || !other.alive || other.tbStaggerTimer > 0 || other.id === target.id) {
              continue;
            }
            const dxPx = (other.x - target.x) * ROAD_TO_WORLD_SCALE;
            const dyPx = (other.y - target.y) * WORLD_LATERAL_SCALE;
            const hitReachPx = shrapnelWorldR + targetRadPx + getSimEnemyWorldRadiusPx(other);
            if (Math.hypot(dxPx, dyPx) <= hitReachPx) {
              telemetry.corpseShrapnelHits += 1;
              applyDamage(other, shrapnelDmg, shrapnelShred, 0, false, false, 0, shrapnelDepth + 1);
            }
          }
        }

        // Splitter offspring (suppressed if Climax Kill Banishment resolved earlier in this call stack)
        if (
          !climaxBanished &&
          target.def.splitIntoId !== undefined &&
          target.def.splitCount !== undefined &&
          target.def.splitCount > 0
        ) {
          const childDef = ashlingById.get(target.def.splitIntoId);
          if (childDef !== undefined) {
            const count = target.def.splitCount + mods.splitterExtraOffspring;
            for (let c = 0; c < count; c++) {
              const offsetFrac = count > 1 ? c / (count - 1) - 0.5 : 0;
              // [R24-D4] Mirror src/sim & cards.ts #18: splitter offspring are NOT clamped to corridor choke width
              const childY = clamp(
                target.y + offsetFrac * 36 + rng.range(-6, 6),
                -SPAWN_Y_LIMIT,
                SPAWN_Y_LIMIT,
              );
              const childX = clamp(
                target.x + rng.range(4, 16),
                childDef.attackRange,
                ROAD_LENGTH,
              );
              spawnEnemy(childDef, childX, childY, true);
            }
          }
        }
      }

      return dealt;
    };

    const applyWeaponImpact = (
      target: ActiveEnemy,
      prePenaltyBaseDamage: number,
      armorShred: number,
      knockback: number,
      isDirectHit: boolean,
      shieldDamageMult = 1,
      critPrimed = false,
    ): number => {
      if (!target.alive || target.tbStaggerTimer > 0 || prePenaltyBaseDamage <= 0) {
        return 0;
      }
      let dmg = prePenaltyBaseDamage;
      let extraCritChance = 0;

      if (isDirectHit && mods.hasRicochet) {
        dmg *= mods.ricochetDirectDamageMult;
      }
      if (mods.hasImpactSnare) {
        if (isDirectHit) {
          dmg *= mods.snareDirectDamageMult;
        }
        const hadSnare = target.snareTimer > 0;
        target.snareTimer = Math.max(target.snareTimer, mods.snareDurationSec);
        target.snareSpeedMult = hadSnare
          ? Math.min(target.snareSpeedMult, mods.snareSpeedMult)
          : mods.snareSpeedMult;
        telemetry.snaredHits += 1;
      }
      if (isDirectHit && mods.hasCorpseShrapnel && target.hp / target.maxHp > mods.corpseHealthyThreshold) {
        dmg *= mods.corpseHealthyDamageMult;
      }
      if (mods.hasLongRangeAccel) {
        // [R34-SYS-1] Mirror live src/sim/engine.ts:8397-8398: 2D world-px distance (WORLD_LATERAL_SCALE=2.0) / ROAD_TO_WORLD_SCALE (0.75)
        const targetDist = roadToWorldDistPx(target.x, target.y) / ROAD_TO_WORLD_SCALE;
        if (targetDist > mods.longRangeFarThreshold) {
          dmg *= mods.longRangeFarDamageMult;
          extraCritChance += mods.longRangeFarCritChanceBonus;
          telemetry.longRangeBonusHits += 1;
        } else if (targetDist < mods.longRangeNearThreshold) {
          dmg *= mods.longRangeNearDamageMult;
        }
      }

      return applyDamage(
        target,
        dmg,
        armorShred,
        knockback,
        true,
        false,
        extraCritChance,
        0,
        shieldDamageMult,
        isDirectHit,
        isDirectHit && critPrimed,
      );
    };

    const applyDirectWeaponHit = (
      target: ActiveEnemy,
      prePenaltyBaseDamage: number,
      armorShred: number,
      knockback: number,
      shieldDamageMult = 1,
      critPrimed = false,
    ): number =>
      applyWeaponImpact(
        target,
        prePenaltyBaseDamage,
        armorShred,
        knockback,
        true,
        shieldDamageMult,
        critPrimed,
      );

    // [R21-A1] Zero-GC helper mirroring src/sim/engine.ts:7413 collectReservedPierceIds:
    // excludes already-hit IDs PLUS upcoming on-ray pierce targets so ricochet never steals main-ray pierces.
    const buildRicochetExcludedIds = (
      alreadyHitIds: readonly number[],
      rayHits: readonly ActiveEnemy[],
      nextIdx: number,
      remainingPierce: number,
    ): readonly number[] => {
      ricochetExcludedScratch.length = 0;
      for (let i = 0; i < alreadyHitIds.length; i++) {
        const id = alreadyHitIds[i];
        if (id !== undefined) {
          ricochetExcludedScratch.push(id);
        }
      }
      let reserved = 0;
      for (let k = nextIdx; k < rayHits.length && reserved < remainingPierce; k++) {
        const upcoming = rayHits[k];
        if (
          upcoming !== undefined &&
          upcoming.alive &&
          upcoming.tbStaggerTimer <= 0 &&
          !ricochetVisitedScratch.includes(upcoming.id)
        ) {
          ricochetExcludedScratch.push(upcoming.id);
          reserved += 1;
        }
      }
      return ricochetExcludedScratch;
    };

    const triggerRicochet = (
      originEnemy: ActiveEnemy,
      originX: number,
      originY: number,
      baseDamage: number,
      armorShred: number,
      knockback: number,
      extraExcludedIds?: readonly number[],
      shieldDamageMult = 1,
    ): boolean => {
      ricochetVisitedScratch.length = 0;
      ricochetAttemptExcludedScratch.length = 0;
      if (!mods.hasRicochet || mods.ricochetBounces <= 0) {
        return false;
      }
      ricochetAttemptExcludedScratch.push(originEnemy.id);
      if (extraExcludedIds !== undefined) {
        for (let idx = 0; idx < extraExcludedIds.length; idx++) {
          const id = extraExcludedIds[idx];
          if (id !== undefined && !ricochetAttemptExcludedScratch.includes(id)) {
            ricochetAttemptExcludedScratch.push(id);
          }
        }
      }

      let curX = originX;
      let curY = originY;
      // [Commit 5M] Exact 2D world-pixel ricochet distance (mirrors src/sim/engine.ts 68 * 1.15 = 78.2px across BOTH road-Y and 440px highway-X)
      const searchRPx = mods.ricochetSearchRadius * RICOCHET_SEARCH_SCALE;
      let bounced = false;

      for (let hop = 0; hop < mods.ricochetBounces; hop++) {
        let nearest: ActiveEnemy | undefined;
        let nearestDistPx = searchRPx;

        for (let i = 0; i < enemies.length; i++) {
          const cand = enemies[i];
          if (cand === undefined || !cand.alive || cand.tbStaggerTimer > 0) {
            continue;
          }
          if (ricochetAttemptExcludedScratch.includes(cand.id)) {
            continue;
          }
          const distPx = Math.hypot(
            (cand.x - curX) * ROAD_TO_WORLD_SCALE,
            (cand.y - curY) * WORLD_LATERAL_SCALE,
          );
          if (distPx <= nearestDistPx + 1e-9) {
            nearestDistPx = distPx;
            nearest = cand;
          }
        }

        if (nearest !== undefined) {
          bounced = true;
          ricochetAttemptExcludedScratch.push(nearest.id);
          ricochetVisitedScratch.push(nearest.id);
          curX = nearest.x;
          curY = nearest.y;
          telemetry.ricochetHits += 1;
          applyWeaponImpact(
            nearest,
            baseDamage * mods.ricochetBouncedDamageMult,
            armorShred,
            knockback,
            false,
            shieldDamageMult,
          );
        } else {
          break;
        }
      }
      return bounced;
    };

    const effectiveHeatMax = HEAT_MAX + tuningMods.heatCapacityBonus;
    const toHeatPct = (rawHeat: number): number => (rawHeat / effectiveHeatMax) * HEAT_MAX;

    const tryGrantVentBarrier = (): void => {
      if (
        mods.hasManualVentBarrier &&
        ventArmed &&
        overheatLockTimer <= 0 &&
        toHeatPct(heat) <= mods.ventBarrierCoolTargetHeat
      ) {
        ventArmed = false;
        if (
          ventBarriersThisTide < mods.ventBarrierMaxGrantsPerTide &&
          barrier < mods.ventBarrierMax - 1e-9
        ) {
          ventBarriersThisTide += 1;
          barrier = Math.min(mods.ventBarrierMax, barrier + mods.ventBarrierGrant);
          telemetry.ventBarriersEarned += 1;
        }
      }
    };

    const triggerOverheat = (): void => {
      heat = effectiveHeatMax;
      const totalLockSec = turret.stats.overheatLockSec + mods.shockwaveExtraLockSec;
      overheatLockTimer = totalLockSec;
      lockCutRemainingThisOverheat = totalLockSec * mods.killOverheatLockCutMaxRatio;
      isHeatVenting = false;
      isManualVenting = false;
      isColdBoreCooling = false;
      ventArmed = false;
      nonFiringNonOverheatSec = 0;
      // [Commit 7G / #735 Core Slice AR Parity] Mirror src/sim/engine.ts:2508 clearFieldRepairEmpowerAll(cm):
      // overheat clears ready-hold progress, armed flag, AND active post-hold empower timer (closes R80-2)
      fieldRepairPostHoldReadySec = 0;
      fieldRepairCurrentHoldRepairedHp = 0;
      fieldRepairRepairedDuringCurrentHold = false;
      fieldRepairPostHoldEmpowerSecLeft = 0;
      fieldRepairPostHoldVolleysLeft = 0;
      telemetry.overheats += 1;

      if (mods.hasManualVentBarrier) {
        barrier = 0;
        if (mods.ventBarrierOverheatSelfDamage > 0) {
          const selfDmg = mods.ventBarrierOverheatSelfDamage * mods.allIncomingDamageMult;
          hp = Math.max(0, hp - selfDmg);
          breachedThisTide = true;
          timeSinceHullDamaged = 0;
          aegisKillCutUsedThisCycle = 0;
          telemetry.hullDamageTaken += selfDmg;
          if (hp <= 0) {
            return;
          }
        }
      }

      if (mods.hasOverheatShockwave) {
        const snapshotLen = enemies.length;
        const dmg = mods.shockwaveDamage * (1 + activeOverclockDamageBonus);
        const shred = Math.min(1, mods.shockwaveArmorShred + activeOverclockArmorShredBonus);
        const shockKb = mods.shockwaveKnockback * mods.snareKnockbackMult;
        inOverheatBlastResolution = true;
        try {
          for (let i = 0; i < snapshotLen; i++) {
            const e = enemies[i];
            if (
              e === undefined ||
              !e.alive ||
              e.tbStaggerTimer > 0 ||
              e.x > mods.shockwaveRadius + getSimEnemyWorldRadiusPx(e) / ROAD_TO_WORLD_SCALE
            ) {
              continue;
            }
            telemetry.shockwaveHits += 1;
            applyDamage(e, dmg, shred, shockKb, false, false);
          }
        } finally {
          inOverheatBlastResolution = false;
        }
      }
    };

    const aimJitterDeg =
      profile === 'novice'
        ? turret.delivery === 'breach_scatter'
          ? 7.0
          : turret.delivery === 'rapid_stream'
            ? 2.1
            : turret.delivery === 'delayed_mortar'
              ? 0.85
              : turret.delivery === 'returning_blade'
                ? 1.3
                : turret.delivery === 'escalating_lance'
                  ? 1.1
                  : 0.85
        : profile === 'tactical'
          ? turret.delivery === 'delayed_mortar'
            ? 2.4
            : turret.delivery === 'returning_blade'
              ? 1.05
              : turret.delivery === 'pierce_slug'
                ? 0.5
                : turret.delivery === 'escalating_lance'
                  ? 0.55
                  : turret.delivery === 'rapid_stream'
                    ? 0.85
                    : 3.4
          : turret.delivery === 'returning_blade'
            ? 1.0
            : turret.delivery === 'rapid_stream'
              ? 0.15
              : turret.delivery === 'escalating_lance'
                ? 0.25
                : turret.delivery === 'pierce_slug'
                  ? 0.3
                  : 0.45;
    const effectivePierce = Math.max(
      1,
      Math.round(turret.stats.pierce + mods.pierceDelta + mods.chargePierceBonus),
    );
    const effectiveBlastRadius = turret.stats.blastRadius * mods.blastRadiusMult;
    const baseArmorShred = Math.min(
      1,
      turret.stats.armorShred + tuningMods.armorShredBonus + activeOverclockArmorShredBonus,
    );
    let counterSalvoCooldown = 0;
    const tierPeakBuf = new Float64Array(4);
    const tierNextBuf = new Float64Array(4);

    while (tideElapsed < MAX_TIDE_DURATION_SEC && hp > 0) {
      anyEnemyDiedThisTick = false;
      let firedCounterSalvoThisTick = false;
      if (counterSalvoCooldown > 0) {
        counterSalvoCooldown = Math.max(0, counterSalvoCooldown - DT);
      }

      const applyEnemyIncomingAttack = (attacker: ActiveEnemy, baseRawDamage: number): void => {
        if (hp <= 0) {
          return;
        }
        if (aegisReady) {
          aegisReady = false;
          timeSinceHullDamaged = 0;
          aegisKillCutUsedThisCycle = 0;
          if (mods.aegisHeatRefundOnBlock > 0 && overheatLockTimer <= 0) {
            heat = Math.max(0, heat - mods.aegisHeatRefundOnBlock);
          }
          telemetry.aegisBlocks += 1;
          return;
        }
        const dmgTaken =
          baseRawDamage * mods.breachIncomingDamageMult * mods.allIncomingDamageMult;
        // Any unblocked enemy hit (even if absorbed by barrier) resets Aegis recharge timer
        timeSinceHullDamaged = 0;
        aegisKillCutUsedThisCycle = 0;
        let remainingDmg = dmgTaken;
        if (barrier > 0) {
          const absorbed = Math.min(barrier, remainingDmg);
          barrier -= absorbed;
          remainingDmg -= absorbed;
        }
        if (remainingDmg > 0) {
          hp -= remainingDmg;
          breachedThisTide = true;
          telemetry.hullDamageTaken += remainingDmg;
          if (hp <= 0) {
            hp = 0;
            return;
          }
          if (mods.hasCounterSalvo && counterSalvoCooldown <= 1e-9) {
            counterSalvoCooldown = mods.counterSalvoCooldownSec;
            const wasNotOverheated = overheatLockTimer <= 0;
            if (wasNotOverheated) {
              heat = Math.max(0, heat - mods.counterSalvoHeatRefund);
            }
            let firedCounterShotThisSalvo = false;
            // Match src/sim/engine.ts:7135-7162: resolve counter target ONCE before the salvo loop
            // (fallback to nearest living enemy in range only when attacker is already dead; never retarget mid-salvo).
            let counterTarget: ActiveEnemy | undefined;
            if (attacker.alive && attacker.tbStaggerTimer <= 0) {
              if (isWithinTurretRange(attacker, turret.stats.range)) {
                counterTarget = attacker;
              }
            } else if (!attacker.alive) {
              let bestDist = Number.POSITIVE_INFINITY;
              for (const candidate of enemies) {
                if (
                  !candidate.alive ||
                  candidate.tbStaggerTimer > 0 ||
                  candidate.id === attacker.id ||
                  !isWithinTurretRange(candidate, turret.stats.range)
                ) {
                  continue;
                }
                // [R34-SYS-1] Mirror live src/sim/engine.ts:18681-18683: 2D world-px distance from turret origin
                const dist = roadToWorldDistPx(candidate.x, candidate.y);
                if (
                  dist < bestDist ||
                  (dist === bestDist &&
                    counterTarget !== undefined &&
                    candidate.id < counterTarget.id)
                ) {
                  bestDist = dist;
                  counterTarget = candidate;
                }
              }
            }
            if (counterTarget !== undefined) {
              const counterDistMult =
                turret.delivery === 'breach_scatter'
                  ? computeDistanceDamageMult(
                      roadToWorldDistPx(counterTarget.x, counterTarget.y),
                      turret.stats,
                    )
                  : 1;
              const counterBaseDmg =
                turret.stats.damage *
                tuningMods.damageMult *
                counterDistMult *
                mods.counterSalvoDamageMult *
                mods.splitDamageMult *
                mods.chargeDamageMult *
                (1 + activeOverclockDamageBonus);
              const counterKb =
                turret.stats.knockback *
                mods.splitDamageMult *
                mods.chargeKnockbackMult *
                mods.snareKnockbackMult;
              for (let cs = 0; cs < mods.counterSalvoShots; cs++) {
                if (!counterTarget.alive || counterTarget.tbStaggerTimer > 0) {
                  break;
                }
                firedCounterSalvoThisTick = true;
                firedCounterShotThisSalvo = true;
                // [Commit 7G / #735 Core Slice AR Parity] Mirror src/sim/engine.ts:21364 clearFieldRepairHoldEmpowerArmed(cm)
                fieldRepairPostHoldReadySec = 0;
                fieldRepairCurrentHoldRepairedHp = 0;
                fieldRepairRepairedDuringCurrentHold = false;
                telemetry.counterSalvoHits += 1;
                const impactX = counterTarget.x;
                const impactY = counterTarget.y;
                applyDirectWeaponHit(counterTarget, counterBaseDmg, baseArmorShred, counterKb);
                if (mods.hasRicochet) {
                  triggerRicochet(
                    counterTarget,
                    impactX,
                    impactY,
                    counterBaseDmg,
                    baseArmorShred,
                    counterKb,
                  );
                }
              }
            }
            if (wasNotOverheated && (firedCounterShotThisSalvo || mods.counterSalvoShots <= 0)) {
              // [Commit 6L / R60-1] Mirror live src/sim/cardsExpansion.ts:9632-9660: active #16 barrier counts toward #03 effective HP
              const effectiveHpNow =
                mods.hasManualVentBarrier && barrier > 0
                  ? Math.min(effectiveMaxHp, hp + barrier)
                  : hp;
              const missingHpRatioNow = clamp((effectiveMaxHp - effectiveHpNow) / effectiveMaxHp, 0, 1);
              const fireRateScaleNow = 1 + missingHpRatioNow * 10 * mods.fireRatePer10PctMissing;
              const effectiveFireRateNow =
                turret.stats.fireRate *
                getThrottleTierSpec(throttleTier).fireRateMult *
                tuningMods.fireRateMult *
                fireRateScaleNow *
                mods.chargeFireRateMult;
              const currentShotInterval = 1 / Math.max(0.05, effectiveFireRateNow);
              const staggerCap = currentShotInterval + mods.counterSalvoFireStaggerSec;
              fireCooldown = Math.min(
                Math.max(fireCooldown, staggerCap),
                fireCooldown + mods.counterSalvoFireStaggerSec,
              );
            }
          }
        }
      };

      // 1. Spawn enemies scheduled up to tideElapsed
      while (nextSpawnIdx < spawnQueue.length) {
        const ev = spawnQueue[nextSpawnIdx];
        if (ev === undefined || ev.spawnTime > tideElapsed) {
          break;
        }
        spawnEnemy(
          ev.ashlingDef,
          ROAD_LENGTH,
          rng.range(-effectiveSpawnYLimit, effectiveSpawnYLimit),
          false,
        );
        nextSpawnIdx += 1;
      }
      if (
        tidebringerDef !== undefined &&
        !tidebringerSpawned &&
        tideElapsed + 1e-9 >= tidebringerDef.spawnDelaySec
      ) {
        tidebringerSpawned = true;
        spawnTidebringer(tidebringerDef);
      }

      // 1b. Aegis recharge tick before enemy attacks (symmetric for Step 2 hits & Step 6 overheat self-damage)
      if (mods.hasAegisPlate && !aegisReady) {
        timeSinceHullDamaged += DT;
        if (timeSinceHullDamaged + 1e-9 >= mods.aegisRechargeSec) {
          aegisReady = true;
          timeSinceHullDamaged = 0;
          aegisKillCutUsedThisCycle = 0;
        }
      }

      // 2. Enemy movement, Tidebringer phase mechanics & hull attacks
      const movePhaseRo =
        activeTidebringer !== undefined && activeTidebringer.alive
          ? activeTidebringer.tidebringer?.phases[activeTidebringer.tbPhaseIdx]?.ruleOverride
          : undefined;
      const tickLawNonBossSpeedMult =
        movePhaseRo?.kind === 'swarm_tempo_surge' &&
        Number.isFinite(movePhaseRo.enemySpeedMultiplier)
          ? clamp(movePhaseRo.enemySpeedMultiplier, 1, 2.5)
          : 1;
      const enemyCountMove = enemies.length;
      for (let i = 0; i < enemyCountMove; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive) {
          continue;
        }
        let holdMeleeThisTick = false;
        if (e.tidebringer !== undefined) {
          const tbPhase = e.tidebringer.phases[e.tbPhaseIdx];
          if (e.tbStaggerTimer > 0) {
            e.tbStaggerTimer = Math.max(0, e.tbStaggerTimer - DT);
            continue;
          }
          if (e.tbInterruptStaggerTimer > 0) {
            e.tbInterruptStaggerTimer = Math.max(0, e.tbInterruptStaggerTimer - DT);
            if (e.tbInterruptStaggerTimer <= 1e-9) {
              e.tbInterruptStaggerTimer = 0;
            }
            continue;
          }
          if (tbPhase !== undefined) {
            // Periodic summons
            if (
              tbPhase.summon !== undefined &&
              tbPhase.summon.periodicCount > 0 &&
              e.tbSummonsUsed < tbPhase.summon.maxTotalSummons
            ) {
              e.tbSummonTimer -= DT;
              if (e.tbSummonTimer <= 1e-9) {
                e.tbSummonTimer += tbPhase.summon.intervalSec;
                const escortDef = ashlingById.get(tbPhase.summon.ashlingId);
                if (escortDef !== undefined) {
                  const batch = Math.min(
                    tbPhase.summon.periodicCount,
                    tbPhase.summon.maxTotalSummons - e.tbSummonsUsed,
                  );
                  const maxLinks = tbPhase.shieldTether?.maxLinks ?? 0;
                  let liveLinks = 0;
                  if (maxLinks > 0) {
                    for (let b = 0; b < enemies.length; b++) {
                      const esc = enemies[b];
                      if (esc !== undefined && esc.alive && esc.summonerBossId === e.id) {
                        liveLinks += 1;
                      }
                    }
                  }
                  for (let s = 0; s < batch; s++) {
                    const side = (e.tbSummonsUsed + s) % 2 === 0 ? -1 : 1;
                    // [R24-D4] Mirror src/sim & cards.ts #18: periodic boss summons use full SPAWN_Y_LIMIT
                    const sy = clamp(
                      e.y + side * tbPhase.summon.flankOffset,
                      -SPAWN_Y_LIMIT,
                      SPAWN_Y_LIMIT,
                    );
                    const bindId = maxLinks > 0 ? (liveLinks < maxLinks ? e.id : undefined) : e.id;
                    if (bindId !== undefined && maxLinks > 0) {
                      liveLinks += 1;
                    }
                    spawnEnemy(escortDef, e.x, sy, false, bindId);
                  }
                  e.tbSummonsUsed += batch;
                }
              }
            }

            // [Commit 6F / #347 #90B-R62] Mirror src/sim/tidebringer.ts:2506-2528:
            // Clear standoff once all finite escorts in any non-barrage standoff phase are eliminated,
            // capping Ashencrown P1 exhausted siege speed to 16 u/s (12 px/s).
            if (
              e.stopRange > 0 &&
              tbPhase.pressure?.kind !== 'ranged_barrage' &&
              tbPhase.summon !== undefined &&
              e.tbSummonsUsed >= tbPhase.summon.maxTotalSummons
            ) {
              let hasLivingEscort = false;
              for (let b = 0; b < enemies.length; b++) {
                const esc = enemies[b];
                if (esc !== undefined && esc.alive && esc.summonerBossId === e.id) {
                  hasLivingEscort = true;
                  break;
                }
              }
              if (!hasLivingEscort) {
                e.stopRange = 0;
                if (
                  e.tidebringer.id === 'tidebringer-ashencrown' &&
                  e.moveSpeedBase > ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD
                ) {
                  e.moveSpeedBase = ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD;
                }
              }
            }

            // Phase oppression mechanic (heat_flare / lunge_surge / ranged_barrage)
            const pr = tbPhase.pressure;
            if (pr !== undefined) {
              const isWallBoss = e.stopRange <= 0 && e.x <= 1e-6;
              if (pr.kind === 'lunge_surge' && e.tbSurgeTimer > 0) {
                // [Commit 6B / Boss #89H R3] Mirror src/sim/tidebringer.ts:2311-2360:
                // Detect mid-surge wall arrival on tick T itself to clear surge, restore phase kbResist & pressure timer,
                // and deliver a single wall-ram contact hit without a 33ms knockback double-tap.
                const nextSurge = Math.max(0, e.tbSurgeTimer - DT);
                const stepKbResist =
                  nextSurge <= 1e-9 ? tbPhase.knockbackResist : pr.surgeKnockbackResist;
                const surgeStepSnare =
                  e.snareTimer > 0
                    ? Math.max(
                        nextSurge > 1e-9 ? BOSS_SURGE_SNARE_FLOOR_MULT : 0,
                        1 - (1 - e.snareSpeedMult) * (1 - clamp(stepKbResist, 0, 1) * 0.5),
                      )
                    : 1;
                const safeSurgeSpeedMult = Number.isFinite(pr.speedMultiplier)
                  ? clamp(pr.speedMultiplier, 0, 20)
                  : 1;
                const surgeStepDist =
                  e.moveSpeedBase * safeSurgeSpeedMult * mods.enemySpeedMult * surgeStepSnare * DT;
                const willReachWallThisTick =
                  e.stopRange <= 0 &&
                  Number.isFinite(surgeStepDist) &&
                  e.x - surgeStepDist <= 1e-6;
                if (isWallBoss || willReachWallThisTick) {
                  e.tbSurgeTimer = 0;
                  e.x = 0;
                  e.knockbackResist = tbPhase.knockbackResist;
                  e.tbPressureTimer = pr.intervalSec;
                  if (!isWallBoss || Math.abs(e.attackTimer - e.def.attackCooldownSec) > 1e-6) {
                    e.attackTimer = DT;
                  }
                } else {
                  e.tbSurgeTimer = nextSurge;
                  if (e.tbSurgeTimer <= 1e-9) {
                    e.tbSurgeTimer = 0;
                    e.knockbackResist = tbPhase.knockbackResist;
                    e.tbPressureTimer = pr.intervalSec;
                  }
                }
              } else if (e.tbTelegraphTimer > 0) {
                e.tbTelegraphTimer -= DT;
                if (e.tbTelegraphTimer <= 1e-9) {
                  e.tbTelegraphTimer = 0;
                  e.tbTelegraphDamage = 0;
                  e.tbTelegraphShieldDamage = 0;
                  if (pr.kind === 'heat_flare') {
                    e.tbPressureTimer = pr.intervalSec;
                    // [Commit #78C/#79B/R73-D1 / R28-D6] Mirror src/sim/tidebringer.ts:105-138, 1965-1990: deliberate cease-fire with settled recoil (recoil <= 0) & (fireCooldown <= 0 || ceaseFireTicks >= 7) cools heat directly (bypasses T20 P1 thermal_suppression).
                    // Note: heatFlareCeaseFireSec > 1e-9 bridges Step-2-before-Step-6 order so continuous-firing bots cannot deflect on the tick they are about to fire in Step 6.
                    const rawVentCool = computeHeatFlareVentCoolAmount(pr.turretHeatAdd);
                    const ceaseFireThresholdSec = HEAT_FLARE_CEASE_FIRE_TICKS / TICK_RATE;
                    const heatFlareVentDeflected =
                      rawVentCool > 0 &&
                      overheatLockTimer <= 0 &&
                      !exitedOverheatLastTick &&
                      hasFiredThisTide &&
                      turretRecoil <= 1e-9 &&
                      heatFlareCeaseFireSec > 1e-9 &&
                      (fireCooldown - DT <= 1e-9 ||
                        heatFlareCeaseFireSec + 1e-9 >= ceaseFireThresholdSec);
                    if (heatFlareVentDeflected) {
                      const ventCool = Math.min(heat, rawVentCool);
                      heat = Math.max(0, heat - ventCool);
                      telemetry.heatFlareVentDeflects += 1;
                      // [Commit #82A/#83 / R30-A1] Mirror src/sim/tidebringer.ts:151-183, 2021: Coolant-Backwash Chill Pulse (78t / 1.30s @ 0.58x non-weakening snare on living non-Boss ashers)
                      const backwashDurSec = HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS / TICK_RATE;
                      for (let bi = 0; bi < enemies.length; bi += 1) {
                        const other = enemies[bi];
                        if (other === undefined || !other.alive || other.tidebringer !== undefined) {
                          continue;
                        }
                        const hadSnare = other.snareTimer > 0;
                        other.snareTimer = Math.max(other.snareTimer, backwashDurSec);
                        other.snareSpeedMult = hadSnare
                          ? Math.min(other.snareSpeedMult, HEAT_FLARE_VENT_BACKWASH_SNARE_MULT)
                          : HEAT_FLARE_VENT_BACKWASH_SNARE_MULT;
                      }
                      // [Commit 6F / #347 #90B-R62] Mirror src/sim/tidebringer.ts:2568-2632:
                      // Ashencrown heat_flare vent-deflect rebounds 8% maxHp (shield-first, phase-clamped HP) + 48u siege pushback when stopRange <= 0.
                      if (e.tidebringer.id === 'tidebringer-ashencrown' && e.maxHp > 0) {
                        let backfireBudget = Math.round(
                          e.maxHp * ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO,
                        );
                        let shieldBrokenByVent = false;
                        if (backfireBudget > 0 && e.shield > 0) {
                          const shieldBefore = e.shield;
                          const shieldDrain = Math.min(shieldBefore, backfireBudget);
                          e.shield = Math.max(0, shieldBefore - shieldDrain);
                          backfireBudget -= shieldBefore - e.shield;
                          shieldBrokenByVent = shieldBefore > 0 && e.shield <= 0;
                        }
                        if (backfireBudget > 0 && e.hp > 0) {
                          const nextPhase = e.tidebringer.phases[e.tbPhaseIdx + 1];
                          const minHpFloor =
                            nextPhase !== undefined
                              ? Math.max(
                                  1,
                                  Math.ceil(e.maxHp * clamp(nextPhase.hpThresholdRatio, 0, 1)) + 1,
                                )
                              : 1;
                          if (e.hp > minHpFloor) {
                            e.hp = Math.max(minHpFloor, e.hp - backfireBudget);
                          }
                        }
                        if (e.stopRange <= 0) {
                          e.x = Math.min(
                            ROAD_LENGTH,
                            e.x + ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS,
                          );
                        }
                        if (shieldBrokenByVent && mods.hasArmorBreakSalvage) {
                          triggerArmorBreakSalvageSim(e, 0);
                        }
                      }
                    } else if (overheatLockTimer <= 0) {
                      heat += pr.turretHeatAdd;
                      if (heat >= effectiveHeatMax) {
                        triggerOverheat();
                        if (hp <= 0) {
                          break;
                        }
                      }
                    }
                  } else if (pr.kind === 'lunge_surge') {
                    // [Commit 6B / Boss #89F + R61-C2-1] Mirror src/sim/tidebringer.ts:2381-2414:
                    // Wall-pinned or near-wall (x <= single-tick surgeStepDist) lunge_surge completes immediately
                    // into a wall-ram contact slam instead of a dead surge or swallowed knockback slam.
                    const safeLaunchSpeedMult = Number.isFinite(pr.speedMultiplier)
                      ? clamp(pr.speedMultiplier, 0, 20)
                      : 1;
                    const launchKbResist =
                      pr.durationSec <= 1e-9 ? tbPhase.knockbackResist : pr.surgeKnockbackResist;
                    const launchSnare =
                      e.snareTimer > 0
                        ? Math.max(
                            pr.durationSec > 1e-9 ? BOSS_SURGE_SNARE_FLOOR_MULT : 0,
                            1 - (1 - e.snareSpeedMult) * (1 - clamp(launchKbResist, 0, 1) * 0.5),
                          )
                        : 1;
                    const launchStepDist =
                      e.moveSpeedBase * safeLaunchSpeedMult * mods.enemySpeedMult * launchSnare * DT;
                    const launchWillReachWall =
                      e.stopRange <= 0 &&
                      Number.isFinite(launchStepDist) &&
                      e.x - launchStepDist <= 1e-6;
                    if (isWallBoss || launchWillReachWall) {
                      e.tbSurgeTimer = 0;
                      e.x = 0;
                      e.knockbackResist = tbPhase.knockbackResist;
                      e.tbPressureTimer = pr.intervalSec;
                      e.attackTimer = DT;
                    } else {
                      e.tbSurgeTimer = pr.durationSec;
                      e.knockbackResist = pr.surgeKnockbackResist;
                      if (e.tbSurgeTimer <= 1e-9) {
                        e.tbSurgeTimer = 0;
                        e.knockbackResist = tbPhase.knockbackResist;
                        e.tbPressureTimer = pr.intervalSec;
                      }
                    }
                    // [Commit 6B / #289 Boss #90A] Mirror src/sim/tidebringer.ts:2415-2426: Breachfang P3 launchTurretHeatAdd
                    if (
                      pr.launchTurretHeatAdd !== undefined &&
                      Number.isFinite(pr.launchTurretHeatAdd) &&
                      pr.launchTurretHeatAdd > 0
                    ) {
                      const clampedLaunchHeat = clamp(pr.launchTurretHeatAdd, 0, 40);
                      if (clampedLaunchHeat > 0 && overheatLockTimer <= 0) {
                        heat += clampedLaunchHeat;
                        if (heat >= effectiveHeatMax) {
                          triggerOverheat();
                          if (hp <= 0) {
                            break;
                          }
                          // [Commit 6B / Boss #89K R61-C2-1] Mirror src/sim/tidebringer.ts:2430-2446:
                          // If launch heat tripped #04 overheat_blast and knocked a wall/near-wall lunge Boss off x=0, reset armed DT slam cd.
                          if (
                            (isWallBoss || launchWillReachWall) &&
                            e.alive &&
                            e.tbStaggerTimer <= 0 &&
                            e.tbInterruptStaggerTimer <= 0 &&
                            e.x > 1e-6
                          ) {
                            e.attackTimer = e.def.attackCooldownSec * 0.5;
                          }
                        }
                      }
                    }
                  } else if (pr.kind === 'ranged_barrage') {
                    restoreTidebringerPhaseDefenseSim(e, tbPhase);
                    // [Commit 6F / #347 #90B-R62 / R57-C5-2] Mirror src/sim/tidebringer.ts:2894-2942:
                    // Allow ranged_barrage completion even when wall-pinned (stopRange<=0, x<=0) while holding melee on trigger tick.
                    if (e.x <= pr.range + 1e-6) {
                      if (
                        isWallBoss ||
                        (e.stopRange <= 0 && e.x - e.moveSpeedBase * mods.enemySpeedMult * DT <= 1e-6)
                      ) {
                        holdMeleeThisTick = true;
                      }
                      e.tbPressureTimer = pr.intervalSec;
                      const safeBolts = Math.max(1, Math.trunc(pr.projectileCount));
                      if (pr.damagePerHit > 0 && hp > 0 && e.alive) {
                        if (safeBolts > 1 && aegisReady) {
                          aegisReady = false;
                          timeSinceHullDamaged = 0;
                          aegisKillCutUsedThisCycle = 0;
                          if (mods.aegisHeatRefundOnBlock > 0 && overheatLockTimer <= 0) {
                            heat = Math.max(0, heat - mods.aegisHeatRefundOnBlock);
                          }
                          telemetry.aegisBlocks += 1;
                          applyEnemyIncomingAttack(e, (safeBolts - 1) * pr.damagePerHit);
                        } else {
                          applyEnemyIncomingAttack(e, safeBolts * pr.damagePerHit);
                        }
                      }
                      if (hp <= 0) {
                        break;
                      }
                    } else {
                      e.tbPressureTimer = pr.telegraphSec;
                    }
                  }
                } else if (pr.kind === 'lunge_surge') {
                  if (isWallBoss) {
                    holdMeleeThisTick = true;
                  }
                } else if (pr.kind === 'ranged_barrage') {
                  if (isWallBoss) {
                    holdMeleeThisTick = true;
                  }
                  applyBarrageCoreExposureSim(e, tbPhase);
                }
              } else if (
                pr.kind === 'heat_flare' ||
                pr.kind === 'lunge_surge' ||
                pr.kind === 'ranged_barrage'
              ) {
                e.tbPressureTimer -= DT;
                if (e.tbPressureTimer <= 1e-9) {
                  if (pr.kind === 'ranged_barrage') {
                    if (e.x > pr.range + 1e-6) {
                      e.tbPressureTimer = 0;
                    } else {
                      e.tbPressureTimer = 0;
                      e.tbTelegraphTimer = pr.telegraphSec;
                      e.tbTelegraphDamage = 0;
                      e.tbTelegraphShieldDamage = 0;
                      if (isWallBoss) {
                        holdMeleeThisTick = true;
                      }
                      applyBarrageCoreExposureSim(e, tbPhase);
                    }
                  } else if (pr.kind === 'lunge_surge') {
                    // [Commit 6B / Boss #89F] Mirror src/sim/tidebringer.ts:2468-2483:
                    // Allow lunge_surge telegraphs at the wall while holding melee during brace.
                    e.tbPressureTimer = 0;
                    e.tbTelegraphTimer = pr.telegraphSec;
                    e.tbTelegraphDamage = 0;
                    e.tbTelegraphShieldDamage = 0;
                    if (isWallBoss) {
                      holdMeleeThisTick = true;
                    }
                  } else {
                    e.tbPressureTimer = 0;
                    e.tbTelegraphTimer = pr.telegraphSec;
                    e.tbTelegraphDamage = 0;
                    e.tbTelegraphShieldDamage = 0;
                  }
                }
              }
            }
          }
          if (!e.alive || e.tbStaggerTimer > 0 || e.tbInterruptStaggerTimer > 0) {
            continue;
          }
        }

        if (!e.alive) {
          continue;
        }
        const lawNonBossSpeedMult = e.tidebringer === undefined ? tickLawNonBossSpeedMult : 1;
        let moveSpeed = getLiveEnemySpeed(e) * mods.enemySpeedMult * lawNonBossSpeedMult;
        if (e.snareTimer > 0) {
          moveSpeed *= getEffectiveSnareMult(e);
          e.snareTimer = Math.max(0, e.snareTimer - DT);
          if (e.snareTimer === 0) {
            e.snareSpeedMult = 1;
          }
        }
        const effectiveStopRange = getEffectiveEnemyStopRange(e);
        if (e.x > effectiveStopRange) {
          e.x = Math.max(effectiveStopRange, e.x - moveSpeed * DT);
        } else if (
          (e.tidebringer === undefined || effectiveStopRange === 0) &&
          !holdMeleeThisTick
        ) {
          e.attackTimer -= DT;
          if (e.attackTimer <= 1e-9) {
            e.attackTimer += e.def.attackCooldownSec;
            applyEnemyIncomingAttack(e, e.def.contactDamage);
            if (hp <= 0) {
              break;
            }
          }
        }
      }
      if (hp <= 0) {
        let livingNow = 0;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (e !== undefined && e.alive) {
            livingNow += 1;
          }
        }
        tideTicks += 1;
        tideConcSum += livingNow;
        if (livingNow > tidePeakConc) {
          tidePeakConc = livingNow;
        }
        if (livingNow > telemetry.peakConcurrent) {
          telemetry.peakConcurrent = livingNow;
        }
        break;
      }

      // 3. Update active mortar shells
      let shellWrite = 0;
      for (let i = 0; i < shells.length; i++) {
        const shell = shells[i];
        if (shell === undefined) {
          continue;
        }
        shell.timer -= DT;
        if (shell.timer <= 1e-9) {
          const blastCheckR = shell.blastRadius;
          const snapshotLen = enemies.length;
          let epicenterTarget: ActiveEnemy | undefined;
          let epicenterX = shell.tx;
          let epicenterY = shell.ty;
          let epicenterDist = Infinity;
          const blastHitIds: number[] = [];

          for (let j = 0; j < snapshotLen; j++) {
            const e = enemies[j];
            if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
              continue;
            }
            const dist = Math.hypot(e.x - shell.tx, (e.y - shell.ty) * MORTAR_LATERAL_ASPECT);
            if (dist <= blastCheckR) {
              if (dist < epicenterDist) {
                epicenterDist = dist;
                epicenterTarget = e;
                epicenterX = e.x;
                epicenterY = e.y;
              }
              blastHitIds.push(e.id);
              applyDirectWeaponHit(e, shell.damage, shell.armorShred, shell.knockback, shell.shieldDamageMult, shell.critPrimed === true);
            }
          }

          if (mods.hasRicochet && epicenterTarget !== undefined) {
            triggerRicochet(
              epicenterTarget,
              epicenterX,
              epicenterY,
              shell.damage,
              shell.armorShred,
              shell.knockback,
              blastHitIds,
              shell.shieldDamageMult,
            );
          }

          if (shell.burnDps > 0 && shell.burnDurationSec > 0) {
            burnZones.push({
              x: shell.tx,
              y: shell.ty,
              radius: shell.blastRadius,
              dps: shell.burnDps,
              armorShred: baseArmorShred,
              remainingSec: shell.burnDurationSec,
            });
          }
        } else {
          shells[shellWrite++] = shell;
        }
      }
      shells.length = shellWrite;

      // 3b. Update active returning blades (hover shares outbound hitIds/pierceLeft; return resets pierce and applies full knockback, continuing even during overheat lock)
      let bladeWrite = 0;
      for (let i = 0; i < returningBlades.length; i++) {
        const blade = returningBlades[i];
        if (blade === undefined) {
          continue;
        }
        blade.timer -= DT;
        if (blade.timer <= 1e-9) {
          rayHitsScratch.length = 0;
          const invApexDist = 1 / Math.max(1, blade.apexDist);
          for (let j = 0; j < enemies.length; j++) {
            const e = enemies[j];
            if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
              continue;
            }
            const hitR = blade.sweepRadius + getBladeEnemyRadius(e);
            const proj = e.x * blade.cosA + e.y * blade.sinA;
            if (proj < 0 || proj > blade.apexDist + hitR) {
              continue;
            }
            const t = clamp(proj * invApexDist, 0, 1);
            const bladeAspect = e.tidebringer !== undefined ? 1.0 : BLADE_LATERAL_ASPECT;
            const arcY = (blade.flankOffset / bladeAspect) * 4 * t * (1 - t);
            const signedPerp = -e.x * blade.sinA + e.y * blade.cosA;
            if (Math.abs(signedPerp - arcY) * bladeAspect <= hitR) {
              rayHitsScratch.push(e);
            }
          }

          if (rayHitsScratch.length > 1) {
            // Return pass cuts from apex back toward the turret wall
            rayHitsScratch.sort(compareEnemiesDescX);
          }

          ricochetVisitedScratch.length = 0;
          projHitIdsScratch.length = 0;
          let hitsLanded = 0;

          for (let idx = 0; idx < rayHitsScratch.length && hitsLanded < blade.pierce; idx++) {
            const hitEnemy = rayHitsScratch[idx];
            if (
              hitEnemy === undefined ||
              !hitEnemy.alive ||
              hitEnemy.tbStaggerTimer > 0 ||
              (hitsLanded >= 1 && ricochetVisitedScratch.includes(hitEnemy.id))
            ) {
              continue;
            }
            const h = hitsLanded;
            hitsLanded += 1;
            projHitIdsScratch.push(hitEnemy.id);
            telemetry.returnBladeHits += 1;
            if (h >= 1) {
              telemetry.pierceBonusHits += 1;
            }
            const impactX = hitEnemy.x;
            const impactY = hitEnemy.y;
            applyDirectWeaponHit(hitEnemy, blade.returnBaseDamage, blade.armorShred, blade.knockback, blade.shieldDamageMult, blade.critPrimed === true);
            if (mods.hasRicochet && !blade.hasBounced) {
              if (
                triggerRicochet(
                  hitEnemy,
                  impactX,
                  impactY,
                  blade.returnBaseDamage,
                  blade.armorShred,
                  blade.knockback,
                  buildRicochetExcludedIds(
                    projHitIdsScratch,
                    rayHitsScratch,
                    idx + 1,
                    blade.pierce - hitsLanded,
                  ),
                  blade.shieldDamageMult,
                )
              ) {
                blade.hasBounced = true;
              }
            }
          }
          rayHitsScratch.length = 0;
        } else {
          // Hover tick at cursor-aimed apex: shares outbound hitIds & outboundPierceLeft (matches src/sim/engine.ts:6176-6356)
          if (blade.outboundPierceLeft > 0) {
            const apexX = blade.cosA * blade.apexDist;
            const apexY = blade.sinA * blade.apexDist;
            rayHitsScratch.length = 0;
            for (let j = 0; j < enemies.length; j++) {
              const e = enemies[j];
              if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || blade.outboundHitIds.includes(e.id)) {
                continue;
              }
              const hitR = blade.hoverRadius + getBladeEnemyRadius(e);
              const bladeAspect = e.tidebringer !== undefined ? 1.0 : BLADE_LATERAL_ASPECT;
              if (Math.hypot(e.x - apexX, (e.y - apexY) * bladeAspect) <= hitR) {
                rayHitsScratch.push(e);
              }
            }
            if (rayHitsScratch.length > 1) {
              rayHitsScratch.sort(compareEnemiesAscId);
            }
            for (let idx = 0; idx < rayHitsScratch.length && blade.outboundPierceLeft > 0; idx++) {
              const hitEnemy = rayHitsScratch[idx];
              if (hitEnemy === undefined || !hitEnemy.alive || hitEnemy.tbStaggerTimer > 0) {
                continue;
              }
              blade.outboundHitIds.push(hitEnemy.id);
              blade.outboundPierceLeft -= 1;
              if (blade.outboundHitIds.length > 1) {
                telemetry.pierceBonusHits += 1;
              }
              applyDirectWeaponHit(hitEnemy, blade.outboundBaseDamage, blade.armorShred, blade.knockback, blade.shieldDamageMult, blade.critPrimed === true);
            }
            rayHitsScratch.length = 0;
          }
          returningBlades[bladeWrite++] = blade;
        }
      }
      returningBlades.length = bladeWrite;

      // 4. Update active burn zones (non-stacking: each Ashling takes the strongest covering burn zone per tick)
      if (burnZones.length > 0) {
        const snapshotLen = enemies.length;
        for (let j = 0; j < snapshotLen; j++) {
          const e = enemies[j];
          if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
            continue;
          }
          let bestTickDmg = 0;
          let bestShred = 0;
          for (let i = 0; i < burnZones.length; i++) {
            const zone = burnZones[i];
            if (zone === undefined) {
              continue;
            }
            if (Math.hypot(e.x - zone.x, (e.y - zone.y) * MORTAR_LATERAL_ASPECT) <= zone.radius) {
              const tickDmg = zone.dps * Math.min(DT, zone.remainingSec);
              if (
                tickDmg > bestTickDmg ||
                (tickDmg === bestTickDmg && zone.armorShred > bestShred)
              ) {
                bestTickDmg = tickDmg;
                bestShred = zone.armorShred;
              }
            }
          }
          if (bestTickDmg > 0) {
            const burnTickDmg = bestTickDmg * mods.snareDirectDamageMult;
            applyDamage(e, burnTickDmg, bestShred, 0, false, true);
          }
        }
        let zoneWrite = 0;
        for (let i = 0; i < burnZones.length; i++) {
          const zone = burnZones[i];
          if (zone === undefined) {
            continue;
          }
          zone.remainingSec -= DT;
          if (zone.remainingSec > 1e-9) {
            burnZones[zoneWrite++] = zone;
          }
        }
        burnZones.length = zoneWrite;
      }

      // 5. Overdrive tracking ([Commit 6L / R60-1] Mirror live src/sim/cardsExpansion.ts:9632-9660: active #16 barrier counts toward #03 effective HP)
      const effectiveHpForOverdrive =
        mods.hasManualVentBarrier && barrier > 0
          ? Math.min(effectiveMaxHp, hp + barrier)
          : hp;
      const missingRatio = Math.max(0, (effectiveMaxHp - effectiveHpForOverdrive) / effectiveMaxHp);
      if (mods.hasMissingHpOverdrive && missingRatio > 0) {
        telemetry.overdriveActiveTicks += 1;
      }

      // Resolve active Tidebringer global rule override for turret thermal & AI pre-fire lookahead (O(1))
      let lawCoolMult = 1;
      let lawHeatPerShotMult = 1;
      if (activeTidebringer !== undefined && activeTidebringer.alive) {
        const ro = activeTidebringer.tidebringer?.phases[activeTidebringer.tbPhaseIdx]?.ruleOverride;
        if (ro?.kind === 'thermal_suppression') {
          lawCoolMult = Number.isFinite(ro.coolRateMultiplier)
            ? clamp(ro.coolRateMultiplier, 0.05, 1)
            : 1;
        } else if (ro?.kind === 'redline_brinkmanship') {
          lawHeatPerShotMult = Number.isFinite(ro.heatPerShotMultiplier)
            ? clamp(ro.heatPerShotMultiplier, 1, 2.5)
            : 1;
        }
      }

      // 6. Turret heat, 4-tier throttle shifting & firing (matches src/sim/engine.ts:3435-4186)
      // [Commit 7I / #751 Core Slice AU R2 Parity] Mirror src/sim/engine.ts:503,8784-8796 leaky-bucket decay (2.5 heat/sec every tick)
      if (fragilityHeatRefundBudgetUsed > 0) {
        const nextUsed =
          fragilityHeatRefundBudgetUsed - MUTUAL_FRAGILITY_HEAT_REFUND_CAP_PER_SEC * DT;
        fragilityHeatRefundBudgetUsed = nextUsed > 1e-9 ? nextUsed : 0;
      }
      if (offspringKillCritPrimeCooldownLeftSec > 0) {
        const nextPrimeCd = offspringKillCritPrimeCooldownLeftSec - DT;
        offspringKillCritPrimeCooldownLeftSec = nextPrimeCd > 1e-9 ? nextPrimeCd : 0;
      }
      exitedOverheatLastTick = false;
      if (overheatLockTimer > 0) {
        offspringKillCritPrimed = false;
        offspringKillCritPrimeCooldownLeftSec = 0;
        nonFiringNonOverheatSec = 0;
        turretRecoil = 0;
        heatFlareCeaseFireSec = 0;
        overheatLockTimer -= DT;
        if (overheatLockTimer <= 1e-9) {
          overheatLockTimer = 0;
          exitedOverheatLastTick = true;
          heat = effectiveHeatMax * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
          fireCooldown = 0;
          fireCooldownTier = throttleTier;
        }
      } else {
        heat = Math.max(
          0,
          heat -
            turret.stats.coolPerSec *
              tuningMods.coolRateMult *
              mods.passiveCoolMult *
              lawCoolMult *
              DT,
        );
        if (Number.isFinite(mods.killHeatRefundMaxPerSec)) {
          killVentBudget = Math.min(
            mods.killHeatRefundMaxPerSec,
            killVentBudget + mods.killHeatRefundMaxPerSec * DT,
          );
        }

        let nearestX = Infinity;
        let attackingNow = false;
        let spitterInRange = false;
        let bossChargeInterruptInRange = false;
        let incomingHeatFlareAdd = 0;
        let minHeatFlareTelegraphSec = Infinity;
        let hasRangedBossThreat = false;
        let enemiesInShockwave = 0;
        let livingCount = 0;
        let maxLivingSpeed = 0;
        let hasTargetInRange = false;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (e === undefined || !e.alive) {
            continue;
          }
          livingCount += 1;
          const liveSpeed = getLiveEnemySpeed(e);
          if (liveSpeed > maxLivingSpeed) {
            maxLivingSpeed = liveSpeed;
          }
          const inRange = isWithinTurretRange(e, turret.stats.range);
          if (inRange) {
            hasTargetInRange = true;
          }
          if (e.x < nearestX) {
            nearestX = e.x;
          }
          if (
            (e.x <= 1e-6 && (e.tidebringer === undefined || e.stopRange === 0)) ||
            ((e.stopRange <= 40 ||
              (e.def.archetype !== 'spitter' &&
                e.x <= worldRangePxToCenterlineRoad(turret.stats.optimalRangeMax))) &&
              isEnemyAttackingHull(e, 8))
          ) {
            attackingNow = true;
          }
          const tbPhaseCur = e.tidebringer?.phases[e.tbPhaseIdx];
          const tbPressure = tbPhaseCur?.pressure;
          if (
            isInterruptibleBossTelegraph(tbPhaseCur) &&
            e.tbTelegraphTimer > 0 &&
            isWithinTurretRange(e, turret.stats.range)
          ) {
            bossChargeInterruptInRange = true;
          }
          if (tbPressure?.kind === 'heat_flare' && e.tbTelegraphTimer > 0) {
            incomingHeatFlareAdd = Math.max(incomingHeatFlareAdd, tbPressure.turretHeatAdd);
            if (e.tbTelegraphTimer < minHeatFlareTelegraphSec) {
              minHeatFlareTelegraphSec = e.tbTelegraphTimer;
            }
          }
          const isStandoffThreat =
            e.def.archetype === 'spitter' ||
            (e.tidebringer !== undefined &&
              (e.stopRange > 0 || tbPressure?.kind === 'ranged_barrage'));
          if (isStandoffThreat && inRange) {
            spitterInRange = true;
          }
          if (inRange && e.tidebringer !== undefined) {
            const tbPhase = e.tidebringer.phases[e.tbPhaseIdx];
            const tbPr = tbPhase?.pressure;
            if (
              (e.stopRange > 0 && e.x <= e.stopRange + 8) ||
              (tbPr !== undefined && tbPr.kind === 'ranged_barrage' && e.x <= tbPr.range + 8)
            ) {
              hasRangedBossThreat = true;
            }
          }
          if (mods.hasOverheatShockwave && e.x <= mods.shockwaveRadius) {
            enemiesInShockwave += 1;
          }
        }

        // Advance weapon cooldown first so ready-to-fire throttle shifts (fireCooldown <= 0) do not incur spurious mid-cooldown rescale/surcharge
        fireCooldown -= DT;

        // Evaluate AI throttle tier, venting & hold-fire policy (independent latches so card holds never corrupt thermal hysteresis)
        const missingTens = missingRatio * 10;
        const fireRateScale = 1 + missingTens * mods.fireRatePer10PctMissing;
        const heatPerShotScale = 1 + missingTens * mods.heatPerShotPer10PctMissing;
        const passiveCoolPerSec =
          turret.stats.coolPerSec * tuningMods.coolRateMult * mods.passiveCoolMult * lawCoolMult;
        const baseEffFireRate =
          turret.stats.fireRate *
          tuningMods.fireRateMult *
          fireRateScale *
          mods.chargeFireRateMult;
        const baseShotHeat =
          turret.stats.heatPerShot *
          tuningMods.heatPerShotMult *
          heatPerShotScale *
          lawHeatPerShotMult *
          mods.chargeHeatPerShotMult *
          mods.overheatHeatPerShotMult;
        const baseShotHeatPct = (baseShotHeat / effectiveHeatMax) * HEAT_MAX;

        let desiredTier: ThrottleTier = DEFAULT_THROTTLE_TIER;
        let isHoldingFire = false;
        if (baseShotHeat <= 1e-9) {
          // Zero-heat synthetic test weapons cannot climb to Redline; hold default Tier 1 cadence.
          desiredTier = DEFAULT_THROTTLE_TIER;
        } else if (profile === 'novice') {
          const curHeatPct = toHeatPct(heat);
          const novReady = fireCooldown <= 1e-9;
          const novFlareMargin = incomingHeatFlareAdd * 0.7;
          // Casual human stays at default Tier 1 until near overheat warning, eases to Tier 0 (avoiding lethal 9-11s locks on heavy cannons, while occasionally overheating shorter-lock cannons)
          const novLongLock = turret.stats.overheatLockSec >= 5.5;
          const novSafeT1 = novLongLock
            ? Math.min(86, Math.max(66, HEAT_MAX - baseShotHeatPct - 2.0 - novFlareMargin))
            : Math.max(72, Math.min(85, HEAT_MAX - baseShotHeatPct * 0.85) - novFlareMargin);
          const novHigh = mods.hasKillHeatVent
            ? Math.min(93 - novFlareMargin, novSafeT1 + 4)
            : novSafeT1;
          const novResume = Math.max(68, novHigh - 6);
          if (
            mods.hasOverheatShockwave ||
            (nearestX <= 65 && turret.stats.overheatLockSec < 3.5)
          ) {
            isHeatVenting = false;
          } else if (curHeatPct >= novHigh) {
            isHeatVenting = true;
          } else if (isHeatVenting && curHeatPct <= novResume) {
            isHeatVenting = false;
          }
          const novTier: ThrottleTier = isHeatVenting ? 0 : DEFAULT_THROTTLE_TIER;
          desiredTier = novReady ? novTier : throttleTier;
          isHoldingFire =
            novLongLock &&
            passiveCoolPerSec > 0 &&
            !mods.hasOverheatShockwave &&
            (isHeatVenting || novFlareMargin > 0) &&
            curHeatPct + baseShotHeatPct * TIER_HEAT_MULTS[0] >= HEAT_MAX - novFlareMargin - 1.5;
        } else {
          const curHeatPct = toHeatPct(heat);
          const readyToFireThisTick = fireCooldown <= 1e-9;
          const paidHeatMult = TIER_HEAT_MULTS[fireCooldownTier];
          const upshiftRemFrac =
            fireCooldown > 0
              ? clamp(fireCooldown * baseEffFireRate * TIER_FR_MULTS[throttleTier], 0, 1)
              : 0;
          const invHeatMaxPct = HEAT_MAX / effectiveHeatMax;
          for (let ti = 0; ti < 4; ti++) {
            const shotPct = baseShotHeatPct * TIER_HEAT_MULTS[ti]!;
            let upPct = 0;
            if (upshiftRemFrac > 0 && ti > fireCooldownTier) {
              const deltaMult = TIER_HEAT_MULTS[ti]! - paidHeatMult;
              if (deltaMult > 0) {
                upPct = deltaMult * baseShotHeat * upshiftRemFrac * invHeatMaxPct;
              }
            }
            const tierFr = Math.max(0.05, baseEffFireRate * TIER_FR_MULTS[ti]!);
            const shotsThisTick =
              fireCooldown <= 0
                ? Math.max(1, Math.floor(-fireCooldown * tierFr) + 1)
                : Math.max(1, Math.ceil(DT * tierFr));
            tierPeakBuf[ti] = curHeatPct + shotPct * shotsThisTick + upPct;
            const coolDuringCdPct = (passiveCoolPerSec / tierFr) * invHeatMaxPct;
            const nxt = curHeatPct + shotPct + upPct - coolDuringCdPct;
            tierNextBuf[ti] = nxt > 0 ? nxt : 0;
          }

          const minTierHeatPct = baseShotHeatPct * TIER_HEAT_MULTS[0];
          const longLockTurret = turret.stats.overheatLockSec >= 4.0;
          const wantsShockwaveDetonation =
            mods.hasOverheatShockwave &&
            !mods.hasManualVentBarrier &&
            (longLockTurret
              ? !spitterInRange && enemiesInShockwave >= 10 && nearestX <= 65 && curHeatPct >= 82
              : enemiesInShockwave >= 2 ||
                (enemiesInShockwave >= 1 &&
                  (nearestX <= mods.shockwaveRadius * 0.78 || curHeatPct >= 74)));

          const emergencyThreat =
            nearestX < (profile === 'ace' ? 130 : 125) ||
            attackingNow ||
            bossChargeInterruptInRange;

          const hasActiveBossInRange =
            activeTidebringer !== undefined &&
            activeTidebringer.alive &&
            isWithinTurretRange(activeTidebringer, turret.stats.range);
          // [Commit 6C / #304 Core Slice J] Under Ashencrown P3 Law 3 (+50% bonus), #07 cold-bore window (<= coldThreshold)
          // now qualifies directly for Law 3 (1.49 * 1.50 = 2.235x + 35% shred, strictly beating Redline 1.45*1.50*0.73 = 1.588x),
          // so stay in cold-bore cycling instead of abandoning to Redline.
          const coldOnlyMode =
            mods.hasColdBore &&
            !(profile === 'ace' && mods.hasMissingHpOverdrive && missingRatio > 0.25);
          // Tier 3 (1.9x heat / 1.55x FR = 0.816 DPS/heat) is reserved by ace for shockwaves and cold-start urgency (<45-50% heat)
          // Never fire Tier 3 inside 70%-90% Redline (bleeds heat >90% and loses +45% Redline damage!)
          const allowTier3 =
            profile === 'ace' &&
            (wantsShockwaveDetonation ||
              (!coldOnlyMode && curHeatPct < 50 && bossChargeInterruptInRange) ||
              (!coldOnlyMode && curHeatPct < 45 && emergencyThreat));
          const sustainTiers: readonly ThrottleTier[] =
            profile === 'ace' && baseShotHeatPct >= 6 ? TIERS_210 : TIERS_10;
          const burstTiers: readonly ThrottleTier[] =
            profile === 'ace' ? (allowTier3 ? TIERS_3210 : TIERS_210) : TIERS_210;

          // Mirror live R73-D1 cease-fire window (recoil settles in 1/9s, ceaseFireTicks >= 7/60s = 0.117s -> hold ~4 sim ticks before detonation)
          const flareHoldLeadSec =
            Math.max(HEAT_FLARE_CEASE_FIRE_TICKS / TICK_RATE, 1 / 9) + DT * 1.5;
          const wantsFlareBenefit =
            profile === 'ace'
              ? curHeatPct >= 68 || curHeatPct + incomingHeatFlareAdd >= HEAT_MAX - 8
              : curHeatPct + incomingHeatFlareAdd >= HEAT_MAX - 8;
          const willDeflectHeatFlare =
            incomingHeatFlareAdd > 0 &&
            minHeatFlareTelegraphSec < Infinity &&
            hasFiredThisTide &&
            !wantsShockwaveDetonation &&
            !bossChargeInterruptInRange &&
            wantsFlareBenefit &&
            (!emergencyThreat || curHeatPct + incomingHeatFlareAdd >= HEAT_MAX - 5) &&
            !(attackingNow && hp <= effectiveMaxHp * 0.35);
          const wantsHeatFlareVentHold =
            willDeflectHeatFlare && minHeatFlareTelegraphSec <= flareHoldLeadSec;
          const flareBuffer = willDeflectHeatFlare
            ? 0
            : profile === 'ace'
              ? incomingHeatFlareAdd
              : incomingHeatFlareAdd * 0.75;
          const overheatSafeLimit = HEAT_MAX - flareBuffer - 1.5;
          const wouldOverheatMinTier = tierPeakBuf[0]! >= overheatSafeLimit;
          const coldCap = coldOnlyMode ? Math.max(36, mods.coldBoreHotThreshold - 2) : HEAT_MAX;
          const redlineMinPct = REDLINE_MIN_RATIO * HEAT_MAX;
          const redlineMaxPct = REDLINE_MAX_RATIO * HEAT_MAX;
          const redlineKeepTop =
            profile === 'ace'
              ? baseShotHeatPct < 6
                ? Math.min(redlineMinPct + 7.5, overheatSafeLimit)
                : Math.max(
                    redlineMinPct + 2,
                    Math.min(redlineMaxPct - 2.5, overheatSafeLimit - baseShotHeatPct - 0.5),
                  )
              : Math.min(
                  baseShotHeatPct < 6 ? redlineMinPct + 1.0 : redlineMaxPct - 4.5,
                  overheatSafeLimit,
                );

          if (wantsHeatFlareVentHold) {
            // Preserve current throttleTier while fireCooldown > 0 to avoid mid-cooldown downshift stretch
            desiredTier =
              fireCooldown > 0 ? throttleTier : throttleTier > 1 ? 1 : throttleTier;
            isHoldingFire = true;
          } else if (wantsShockwaveDetonation || emergencyThreat) {
            isHeatVenting = false;
            isManualVenting = false;
            isColdBoreCooling = false;
            if (wantsShockwaveDetonation) {
              desiredTier = readyToFireThisTick ? (profile === 'ace' ? 3 : 2) : throttleTier;
            } else if (!readyToFireThisTick) {
              // Never shift mid-cooldown in emergencies (avoids 1.54x cooldown stretch & anti-cheese upshift surcharges)
              desiredTier = throttleTier;
            } else {
              // Pick highest throttle tier that stays safe from overheat (inside Redline, stay heat-efficient so we never blow past 90% and lose +45% Redline damage)
              const coldEmergencyHoldBand =
                coldOnlyMode &&
                !bossChargeInterruptInRange &&
                !(attackingNow && hp <= effectiveMaxHp * 0.35);
              let picked: ThrottleTier | undefined;
              if (coldEmergencyHoldBand) {
                // [Commit 5N] With #07 cold_bore_burst, avoid blasting Tier 2 into >hotThreshold (0.73x penalty = half DPS of <=coldThreshold 1.49x + 35% shred)
                if (curHeatPct <= mods.coldBoreColdThreshold + 1e-6) {
                  for (let ti = 0; ti < TIERS_210.length; ti++) {
                    const cand = TIERS_210[ti]!;
                    if (
                      tierPeakBuf[cand]! < overheatSafeLimit &&
                      tierNextBuf[cand]! <= mods.coldBoreColdThreshold + 1e-6
                    ) {
                      picked = cand;
                      break;
                    }
                  }
                  if (picked === undefined) {
                    if (
                      tierPeakBuf[1]! < overheatSafeLimit &&
                      tierNextBuf[1]! < mods.coldBoreHotThreshold - 1
                    ) {
                      picked = 1;
                    } else if (tierPeakBuf[0]! < overheatSafeLimit) {
                      picked = 0;
                    }
                  }
                } else if (curHeatPct < mods.coldBoreHotThreshold) {
                  if (
                    tierPeakBuf[0]! < overheatSafeLimit &&
                    tierNextBuf[0]! <= mods.coldBoreColdThreshold + 1e-6
                  ) {
                    picked = 0;
                  } else if (
                    tierPeakBuf[1]! < overheatSafeLimit &&
                    tierNextBuf[1]! < mods.coldBoreHotThreshold - 1
                  ) {
                    picked = 1;
                  } else if (tierPeakBuf[0]! < overheatSafeLimit) {
                    picked = 0;
                  }
                } else if (tierPeakBuf[0]! < overheatSafeLimit) {
                  picked = 0;
                }
              } else {
                const emergencyCandidates =
                  curHeatPct >= redlineMinPct
                    ? bossChargeInterruptInRange
                      ? TIERS_210
                      : sustainTiers
                    : burstTiers;
                for (let ti = 0; ti < emergencyCandidates.length; ti++) {
                  const cand = emergencyCandidates[ti]!;
                  if (tierPeakBuf[cand]! < overheatSafeLimit) {
                    picked = cand;
                    break;
                  }
                }
              }
              const tier0ShotCoolSec =
                passiveCoolPerSec > 1e-6
                  ? (baseShotHeat * TIER_HEAT_MULTS[0]) / passiveCoolPerSec
                  : Number.POSITIVE_INFINITY;
              if (picked !== undefined) {
                desiredTier = picked;
              } else if (
                turret.stats.overheatLockSec >= 3.5 ||
                mods.hasManualVentBarrier ||
                (!mods.hasOverheatShockwave &&
                  tier0ShotCoolSec < turret.stats.overheatLockSec * 0.4)
              ) {
                // [R24-D6 / Commit 6J] Brief 1-tick feather when holding #16 manual_vent_barrier (avoid self-burn + barrier wipe) or cooling 1 Tier-0 shot is strictly faster than eating an overheat lock
                desiredTier = throttleTier > 1 ? 1 : throttleTier;
                isHoldingFire = true;
              } else {
                desiredTier = profile === 'ace' ? 3 : 2;
              }
            }
          } else {
            const heatPct = curHeatPct;
            const canEarnBarrierThisTide = ventBarriersThisTide < mods.ventBarrierMaxGrantsPerTide;
            const protectBarrierOrEarn =
              barrier > 0 || mods.hasMissingHpOverdrive || !spitterInRange;

            // [Commit 6M / R60-5] While #06 blood-surge clean-clear wager is still alive, suppress greedy close-range hold
            // and require wider clearance for optional vent/cold pauses so fast breachers cannot chip away the <=8% streak
            const tideHullDmgNow = telemetry.hullDamageTaken - tideHullDmgStart;
            const wagerStillQualified =
              mods.hasTideRushWager &&
              (!breachedThisTide ||
                tideHullDmgNow <= effectiveMaxHp * mods.wagerCleanClearMaxHullLossRatio + 1e-9);
            const wagerSafetyPad = wagerStillQualified ? 110 : 0;

            const safeToFarmBarrier =
              canEarnBarrierThisTide &&
              !spitterInRange &&
              !hasRangedBossThreat &&
              nearestX > 480 + wagerSafetyPad &&
              livingCount <= 6;
            const rideVentForBarrier =
              canEarnBarrierThisTide &&
              (isHeatVenting || isManualVenting) &&
              !spitterInRange &&
              !hasRangedBossThreat &&
              ventArmed &&
              nearestX > 280 &&
              barrier < mods.ventBarrierMax * 0.85;
            const safeSparseBarrierRescue =
              canEarnBarrierThisTide &&
              !hasRangedBossThreat &&
              livingCount <= 4 &&
              barrier <= 0 &&
              ventArmed &&
              (wouldOverheatMinTier || isManualVenting);
            if (
              mods.hasManualVentBarrier &&
              ventArmed &&
              canEarnBarrierThisTide &&
              nearestX > 210 &&
              ((safeToFarmBarrier && barrier < mods.ventBarrierMax * 0.85) ||
                rideVentForBarrier ||
                safeSparseBarrierRescue)
            ) {
              const ventStopHeat = Math.max(
                mods.ventBarrierMinPeakHeat,
                Math.min(mods.ventBarrierMinPeakHeat + 4, HEAT_MAX - minTierHeatPct - 4),
              );
              if (heatPct >= ventStopHeat || rideVentForBarrier || safeSparseBarrierRescue) {
                isManualVenting = true;
              }
            } else {
              isManualVenting = false;
            }

            const coldSafeDist =
              (turret.delivery === 'delayed_mortar'
                ? profile === 'ace'
                  ? 540
                  : 380
                : profile === 'ace'
                  ? 250
                  : 200) + wagerSafetyPad;
            const coldHordeOk =
              turret.delivery === 'delayed_mortar' ? livingCount <= 6 : livingCount <= 3;
            if (
              mods.hasColdBore &&
              !spitterInRange &&
              !hasRangedBossThreat &&
              !hasActiveBossInRange &&
              nearestX > coldSafeDist &&
              coldHordeOk
            ) {
              const coldResumeFloor = Math.min(
                mods.coldBoreColdThreshold * 0.72,
                Math.max(4, mods.coldBoreColdThreshold - minTierHeatPct * 0.45),
              );
              if (heatPct > mods.coldBoreColdThreshold + 1e-6 && passiveCoolPerSec > 0) {
                isColdBoreCooling = true;
              } else if (isColdBoreCooling && heatPct <= coldResumeFloor) {
                isColdBoreCooling = false;
              }
            } else {
              isColdBoreCooling = false;
            }

            // [Commit 6J -> Commit 6Y] Split #14 hold_fire_field_repair AI into end-of-tide straggler weld (accounting for fuse + reload)
            // and safe mid-wave rescue weld; never pause delayed_mortar mid-wave (prevents -10pp cinderlob stall deaths)
            const fieldRepairBaseOk =
              mods.hasFieldRepair &&
              fieldRepairThisTide < mods.fieldRepairMaxPerTide - 1e-6 &&
              (hasFiredThisTide || breachedThisTide) &&
              hasTargetInRange &&
              !hasActiveBossInRange &&
              !spitterInRange &&
              !hasRangedBossThreat &&
              !(mods.hasMissingHpOverdrive && hp > effectiveMaxHp * 0.55);
            const allSpawnsFinished =
              nextSpawnIdx >= spawnQueue.length &&
              (tidebringerDef === undefined || tidebringerSpawned);
            const stragglerTimeBufferSec =
              2.2 +
              turret.stats.fuseSec +
              (turret.delivery === 'delayed_mortar'
                ? 1 / Math.max(0.5, turret.stats.fireRate * tuningMods.fireRateMult)
                : 0);
            const safeStragglerWeld =
              allSpawnsFinished &&
              livingCount >= 1 &&
              livingCount <= 3 &&
              hp < effectiveMaxHp - 2 &&
              nearestX > 220 &&
              nearestX / Math.max(1, maxLivingSpeed) >= stragglerTimeBufferSec;
            const safeMidWaveWeld =
              turret.delivery !== 'delayed_mortar' &&
              hp < effectiveMaxHp * 0.72 &&
              livingCount >= 1 &&
              livingCount <= 4 &&
              nearestX > 500 &&
              maxLivingSpeed <= 85;
            const wantsFieldRepairHold = fieldRepairBaseOk && (safeStragglerWeld || safeMidWaveWeld);

            const closeHoldFactor = profile === 'ace' ? 1.1 : 1.15;
            const wantsCloseRangeHold =
              !wagerStillQualified &&
              livingCount <= 6 &&
              !spitterInRange &&
              !hasRangedBossThreat &&
              turret.stats.farRangeDamageMult < 1 &&
              nearestX > worldRangePxToCenterlineRoad(turret.stats.optimalRangeMax) * closeHoldFactor;

            if (
              isManualVenting ||
              isColdBoreCooling ||
              wantsFieldRepairHold ||
              wantsCloseRangeHold ||
              !hasTargetInRange
            ) {
              // Never upshift (paying heat surcharge) while intentionally holding fire or idle;
              // skilled profiles (tactical/ace) also release fire (!wantsFire) when no target is in range
              // (novice keeps holding fire; field_repair below still explicitly requires hasTargetInRange).
              desiredTier = throttleTier > 1 ? 1 : throttleTier;
              isHoldingFire = true;
            } else if (coldOnlyMode) {
              // Cold-bore policy: maximize shots inside <= coldThreshold using Tier 0-2 cooling efficiency
              const coldHotResume = mods.coldBoreColdThreshold;
              const needsBarrierClimb =
                mods.hasManualVentBarrier &&
                canEarnBarrierThisTide &&
                !ventArmed &&
                barrier < mods.ventBarrierMax * 0.5 &&
                !spitterInRange &&
                !hasRangedBossThreat &&
                nearestX > 420;
              const effectiveColdCap = needsBarrierClimb
                ? Math.max(coldCap, Math.min(overheatSafeLimit - 4, mods.ventBarrierMinPeakHeat + 4))
                : coldCap;
              if (
                readyToFireThisTick &&
                (wouldOverheatMinTier ||
                  (!spitterInRange &&
                    !hasRangedBossThreat &&
                    nearestX > 360 &&
                    livingCount <= 6 &&
                    ((heatPct >= effectiveColdCap && tierNextBuf[0]! >= heatPct) ||
                      (tierNextBuf[0]! > effectiveColdCap && tierPeakBuf[0]! > effectiveColdCap))))
              ) {
                isHeatVenting = true;
              } else if (
                isHeatVenting &&
                (heatPct <= coldHotResume + 1e-6 ||
                  spitterInRange ||
                  hasRangedBossThreat ||
                  nearestX <= 320 ||
                  livingCount > 6)
              ) {
                isHeatVenting = false;
              }
              if (isHeatVenting) {
                desiredTier = throttleTier > 1 ? 1 : throttleTier;
                isHoldingFire = true;
              } else if (!readyToFireThisTick) {
                // Avoid paying mid-cooldown upshift surcharge while casually waiting for next shot
                desiredTier = throttleTier;
              } else if (needsBarrierClimb) {
                // Briefly climb above minPeakHeat to arm manual_vent_barrier, then drop back into cold-bore
                let picked: ThrottleTier = 0;
                for (let ti = 0; ti < sustainTiers.length; ti++) {
                  const cand = sustainTiers[ti]!;
                  if (
                    tierPeakBuf[cand]! < overheatSafeLimit &&
                    tierNextBuf[cand]! <= effectiveColdCap
                  ) {
                    picked = cand;
                    break;
                  }
                }
                desiredTier = picked;
              } else if (heatPct <= mods.coldBoreColdThreshold + 1e-6) {
                // Inside cold-bore window (<=28%, including exact 25% overheat unlock): prefer Tier 2/1/0 that stays cold;
                // otherwise fall back to Tier 1 burst unless active cooling keeps Tier 0 right at the cold boundary while Tier 1 would blow into hotThreshold
                let picked: ThrottleTier =
                  passiveCoolPerSec > 0 &&
                  tierNextBuf[0]! <= mods.coldBoreColdThreshold + 2 &&
                  tierNextBuf[1]! >= mods.coldBoreHotThreshold - 1
                    ? 0
                    : 1;
                for (let ti = 0; ti < TIERS_210.length; ti++) {
                  const cand = TIERS_210[ti]!;
                  if (
                    tierPeakBuf[cand]! < overheatSafeLimit &&
                    tierNextBuf[cand]! <= mods.coldBoreColdThreshold + 1e-6
                  ) {
                    picked = cand;
                    break;
                  }
                }
                desiredTier = picked;
              } else if (
                !spitterInRange &&
                !hasRangedBossThreat &&
                passiveCoolPerSec > 0 &&
                nearestX > 280 &&
                heatPct < mods.coldBoreColdThreshold + 10 &&
                heatPct - mods.coldBoreColdThreshold <=
                  (passiveCoolPerSec * 0.35 / effectiveHeatMax) * HEAT_MAX
              ) {
                // Just above coldThreshold with safe distance (>280u): briefly hold fire (<=0.35s) to snap < coldThreshold for 1.49x + shred instead of 1.00x neutral fire
                desiredTier = throttleTier > 1 ? 1 : throttleTier;
                isHoldingFire = true;
              } else if (
                tierNextBuf[0]! < heatPct - 1e-6 &&
                !(nearestX <= 120 && tierPeakBuf[1]! < effectiveColdCap)
              ) {
                // [Commit 5P] Drop to Tier 0 (net-cooling) until back <= coldThreshold instead of oscillating forever in 28-44% neutral dead-zone (1.00x dmg / 0 shred)
                desiredTier = 0;
              } else if (
                (spitterInRange || hasRangedBossThreat || nearestX <= 280 || livingCount >= 5) &&
                heatPct < mods.coldBoreHotThreshold - 4 &&
                tierPeakBuf[1]! < effectiveColdCap
              ) {
                // [R31B-1A] Under active pressure when Tier 0 cannot cool or enemy is at wall (<=120u): sustain Tier 1 instead of starving
                desiredTier = 1;
              } else {
                // Near hotThreshold or low-pressure cool-back: drop to Tier 0 (0.45x heat) to keep firing while net-cooling back < coldThreshold
                desiredTier = 0;
              }
            } else {
              // Standard & Redline (70%-90%) net-heat-per-shot surfing policy
              // Only trigger venting when ready to fire (never trip falsely on intermediate post-shot cooldown ticks!)
              const redlineResume = Math.min(
                redlineKeepTop - 1.5,
                overheatSafeLimit - minTierHeatPct - 1.5,
              );
              const barrierOverheatGuard =
                readyToFireThisTick &&
                mods.hasManualVentBarrier &&
                protectBarrierOrEarn &&
                wouldOverheatMinTier;
              const overRedlineOrUnsafe =
                readyToFireThisTick &&
                ((profile !== 'ace' && heatPct > redlineMaxPct) ||
                  wouldOverheatMinTier ||
                  (flareBuffer > 0 && heatPct > overheatSafeLimit));
              if (overRedlineOrUnsafe || barrierOverheatGuard) {
                isHeatVenting = true;
              } else if (isHeatVenting && heatPct <= redlineResume) {
                isHeatVenting = false;
              }
              if (isHeatVenting) {
                desiredTier = throttleTier > 1 ? 1 : throttleTier;
                isHoldingFire = true;
              } else if (!readyToFireThisTick) {
                // Keep current tier during normal cooldown to avoid wasteful mid-cooldown upshift surcharges
                desiredTier = throttleTier;
              } else if (heatPct > redlineMaxPct) {
                // Ace above 90% but safe on Tier 0: keep firing Tier 0 (0.45x heat net-cools back into 70-90% Redline without 0-DPS hold-fire!)
                desiredTier = 0;
              } else if (heatPct < redlineMinPct) {
                // Below Redline: climb briskly into 70%-90% using net-heat lookahead without overshooting overheat or >90%
                let picked: ThrottleTier | undefined;
                for (let ti = 0; ti < burstTiers.length; ti++) {
                  const cand = burstTiers[ti]!;
                  if (cand === 3 && heatPct >= 55) {
                    continue;
                  }
                  if (
                    tierPeakBuf[cand]! < overheatSafeLimit &&
                    tierNextBuf[cand]! <= redlineKeepTop
                  ) {
                    picked = cand;
                    break;
                  }
                }
                if (picked === undefined) {
                  // Guard: never downshift to Tier 0 at 0 heat
                  desiredTier = heat <= 1e-9 ? 1 : 0;
                } else if (picked === 0 && heat <= 1e-9) {
                  desiredTier = 1;
                } else {
                  desiredTier = picked;
                }
              } else {
                // Inside 70%-90% Redline: use heat-efficient Tiers 2/1/0 (never Tier 3 0.816 DPS/heat trap!) so next shot stays in Redline.
                let picked: ThrottleTier | undefined;
                for (let ti = 0; ti < sustainTiers.length; ti++) {
                  const cand = sustainTiers[ti]!;
                  if (
                    tierPeakBuf[cand]! < overheatSafeLimit &&
                    tierNextBuf[cand]! <= redlineKeepTop
                  ) {
                    picked = cand;
                    break;
                  }
                }
                if (picked !== undefined) {
                  desiredTier = picked;
                } else if (tierPeakBuf[0]! < overheatSafeLimit) {
                  desiredTier = 0;
                } else {
                  desiredTier = throttleTier > 1 ? 1 : throttleTier;
                  isHoldingFire = true;
                }
              }
            }
          }
        }

        // Apply throttle shift with exact src/sim/engine.ts:3638-3727 mid-cooldown rescale & upshift heat surcharge
        if (desiredTier !== throttleTier) {
          const prevTier = throttleTier;
          const prevSpec = getThrottleTierSpec(prevTier);
          const nextSpec = getThrottleTierSpec(desiredTier);
          throttleTier = desiredTier;
          if (fireCooldown > 0) {
            const cdBeforeRescale = fireCooldown;
            fireCooldown = cdBeforeRescale * (prevSpec.fireRateMult / nextSpec.fireRateMult);
            if (desiredTier > fireCooldownTier) {
              const paidSpec = getThrottleTierSpec(fireCooldownTier);
              const heatDeltaMult = nextSpec.heatPerShotMult - paidSpec.heatPerShotMult;
              if (heatDeltaMult > 0) {
                const prevEffFr =
                  turret.stats.fireRate *
                  prevSpec.fireRateMult *
                  tuningMods.fireRateMult *
                  fireRateScale *
                  mods.chargeFireRateMult;
                const remFrac = clamp(cdBeforeRescale * prevEffFr, 0, 1);
                const heatUpgradeDelta = heatDeltaMult * baseShotHeat * remFrac;
                heat = Math.min(effectiveHeatMax, heat + heatUpgradeDelta);
                fireCooldownTier = desiredTier;
                if (heat >= effectiveHeatMax - 1e-9) {
                  triggerOverheat();
                }
              } else {
                fireCooldownTier = desiredTier;
              }
            }
          } else {
            fireCooldownTier = desiredTier;
          }
        }

        let firedThisTick = false;

        if (overheatLockTimer > 0 || hp <= 0) {
          // Upshift surcharge triggered overheat (or lethal vent self-damage)
        } else if (isHoldingFire || !hasTargetInRange) {
          if (fireCooldown < 0) {
            fireCooldown = 0;
          }
        } else if (fireCooldown <= 0) {
          const tierSpec = getThrottleTierSpec(throttleTier);
          const effectiveFireRate =
            turret.stats.fireRate *
            tierSpec.fireRateMult *
            tuningMods.fireRateMult *
            fireRateScale *
            mods.chargeFireRateMult;
          const shotInterval = 1 / effectiveFireRate;

          while (fireCooldown <= 0 && overheatLockTimer === 0 && hp > 0) {
            const nextShotIsOdd = mods.hasPolarity ? salvoShotIndex % 2 === 0 : null;
            const previewColdPierce =
              turret.delivery !== 'delayed_mortar' &&
              mods.hasColdBore &&
              mods.coldBorePierceBonus > 0 &&
              mods.coldBoreColdThreshold > 0 &&
              toHeatPct(heat) <= mods.coldBoreColdThreshold + 1e-6
                ? mods.coldBorePierceBonus
                : 0;
            const targetInfo = selectTargetForTurret(
              enemies,
              turret,
              mods,
              profile,
              effectivePierce + previewColdPierce,
              effectiveBlastRadius,
              nextShotIsOdd,
              burnZones,
            );
            if (targetInfo === undefined) {
              if (fireCooldown < 0) {
                fireCooldown = 0;
              }
              break;
            }

            fireCooldown += shotInterval;
            fireCooldownTier = throttleTier;
            firedThisTick = true;
            hasFiredThisTide = true;
            telemetry.shotsFired += 1;
            if (mods.hasChargeRelease) {
              telemetry.chargedShotsFired += 1;
            }

            const currentSpreadDeg =
              turret.stats.spreadDeg + (heat / effectiveHeatMax) * turret.stats.heatSpreadDeg;
            const projCount = Math.max(
              1,
              Math.round(turret.stats.projectileCount * mods.projectileCountMult),
            );
            if (mods.hasSplitProjectile && projCount > turret.stats.projectileCount) {
              telemetry.splitProjectilesFired += projCount - turret.stats.projectileCount;
            }

            // Re-resolve live Law 3 per shot inside multi-shot ticks so mid-tick Boss death or P2->P3 swap takes effect immediately (O(1))
            let shotLawHeatPerShotMult = 1;
            let shotLawRedlineThresholdRatio = 1;
            let shotLawHotDamageBonus = 0;
            if (activeTidebringer !== undefined && activeTidebringer.alive) {
              const shotRo =
                activeTidebringer.tidebringer?.phases[activeTidebringer.tbPhaseIdx]?.ruleOverride;
              if (shotRo?.kind === 'redline_brinkmanship') {
                shotLawHeatPerShotMult = Number.isFinite(shotRo.heatPerShotMultiplier)
                  ? clamp(shotRo.heatPerShotMultiplier, 1, 2.5)
                  : 1;
                shotLawRedlineThresholdRatio = Number.isFinite(shotRo.heatThresholdRatio)
                  ? clamp(shotRo.heatThresholdRatio, 0, 1)
                  : 1;
                shotLawHotDamageBonus = Number.isFinite(shotRo.hotDamageBonusRatio)
                  ? clamp(shotRo.hotDamageBonusRatio, 0, 1.5)
                  : 0;
              }
            }

            const inRedline = isInRedlineZone(
              heat,
              effectiveHeatMax,
              overheatLockTimer > 0,
              REDLINE_MIN_RATIO,
              REDLINE_MAX_RATIO,
            );
            const redlineDamageMult = inRedline ? 1 + REDLINE_DAMAGE_BONUS : 1;
            const shotHeatPctForColdBore = mods.hasColdBore ? toHeatPct(heat) : 0;
            // [Commit 6C / #304 Core Slice J] Mirror src/sim/engine.ts:6889-6914:
            // #07 cold-bore window (<= coldThreshold + 1e-6) also qualifies for T20 P3 redline_brinkmanship (+50%).
            const inColdBoreWindow =
              mods.hasColdBore &&
              mods.coldBoreColdThreshold > 0 &&
              shotHeatPctForColdBore <= mods.coldBoreColdThreshold + 1e-6;
            const lawHotDamageMult =
              shotLawHotDamageBonus > 0 &&
              overheatLockTimer <= 0 &&
              effectiveHeatMax > 0 &&
              (inColdBoreWindow || heat / effectiveHeatMax >= shotLawRedlineThresholdRatio - 1e-9)
                ? 1 + shotLawHotDamageBonus
                : 1;
            const baseShotDamageMult =
              tuningMods.damageMult *
              mods.splitDamageMult *
              mods.chargeDamageMult *
              redlineDamageMult *
              lawHotDamageMult *
              (1 + activeOverclockDamageBonus);
            let shotDamageMult = baseShotDamageMult;
            let shotArmorShred = baseArmorShred;
            let shotKnockback = turret.stats.knockback * mods.splitDamageMult * mods.chargeKnockbackMult;
            let shotShredRampMult = 1;

            let coldBoreShotMult = 1;
            let coldBoreShotShred = 0;
            let shotShieldDamageMult = 1;
            let shotColdBorePierceBonus = 0;
            if (mods.hasColdBore) {
              if (inColdBoreWindow) {
                coldBoreShotMult = mods.coldBoreColdDamageMult;
                shotShieldDamageMult = mods.coldBoreColdShieldDamageMult;
                coldBoreShotShred = mods.coldBoreColdArmorShredBonus;
                if (mods.coldBorePierceBonus > 0 && turret.delivery !== 'delayed_mortar') {
                  shotColdBorePierceBonus = mods.coldBorePierceBonus;
                }
                telemetry.coldBoreShots += 1;
              } else if (shotHeatPctForColdBore > mods.coldBoreHotThreshold + 1e-6) {
                coldBoreShotMult = mods.coldBoreHotDamageMult;
              }
            }

            // [Commit 7J / #766 Core Slice AX R2 Parity] Mirror src/sim/engine.ts:7926-7998 (closes R85-3b):
            // grant post-hold empower strictly after realized >=1.5 HP repair, bounded by both postHoldEmpowerSec AND <=6 postHoldMaxVolleys.
            let postHoldEmpowerShotMult = 1;
            let postHoldEmpowerShotShred = 0;
            const postHoldEmpowerCapVolleys =
              mods.fieldRepairPostHoldMaxVolleys > 0
                ? clamp(mods.fieldRepairPostHoldMaxVolleys, 1, MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS)
                : MAX_FIELD_REPAIR_POST_HOLD_VOLLEYS;
            if (fieldRepairRepairedDuringCurrentHold) {
              fieldRepairRepairedDuringCurrentHold = false;
              if (
                mods.fieldRepairPostHoldEmpowerSec > 0 &&
                (mods.fieldRepairPostHoldDamageMult > 1 || mods.fieldRepairPostHoldArmorShredBonus > 0)
              ) {
                fieldRepairPostHoldEmpowerSecLeft = Math.min(
                  2.0,
                  Math.max(fieldRepairPostHoldEmpowerSecLeft, mods.fieldRepairPostHoldEmpowerSec),
                );
                fieldRepairPostHoldVolleysLeft = postHoldEmpowerCapVolleys;
              }
            }
            if (fieldRepairPostHoldEmpowerSecLeft > 1e-9 && fieldRepairPostHoldVolleysLeft > 0) {
              postHoldEmpowerShotMult = mods.fieldRepairPostHoldDamageMult;
              postHoldEmpowerShotShred = mods.fieldRepairPostHoldArmorShredBonus;
              telemetry.fieldRepairEmpowerShots += 1;
              fieldRepairPostHoldVolleysLeft -= 1;
              if (fieldRepairPostHoldVolleysLeft <= 0) {
                fieldRepairPostHoldEmpowerSecLeft = 0;
                fieldRepairPostHoldVolleysLeft = 0;
              }
            } else if (fieldRepairPostHoldEmpowerSecLeft <= 1e-9 && fieldRepairPostHoldVolleysLeft > 0) {
              fieldRepairPostHoldVolleysLeft = 0;
            }

            // [Commit 7I / #751 Core Slice AU R2 + Commit 7N / #831 Core Slice BJ R2 Parity]
            // Joint #07 x (#14 | #08) direct & shield empower cap (R83-3 & R91-2)
            const rawColdBoreShieldDamageMult = shotShieldDamageMult;
            const coldBoreActiveOnShot =
              inColdBoreWindow &&
              (coldBoreShotMult > 1 || rawColdBoreShieldDamageMult > 1 || coldBoreShotShred > 0);
            const postHoldActiveOnShot =
              postHoldEmpowerShotMult > 1 || postHoldEmpowerShotShred > 0;
            const chargeEmpowerActiveOnShot = mods.chargeDamageMult > 1;
            const empowerActiveOnShot = postHoldActiveOnShot || chargeEmpowerActiveOnShot;
            const chargeDirectForJoint = chargeEmpowerActiveOnShot ? mods.chargeDamageMult : 1;
            const empowerDirectMult = postHoldEmpowerShotMult * chargeDirectForJoint;
            let combinedColdPostHoldMult = coldBoreShotMult * postHoldEmpowerShotMult;
            let combinedColdPostHoldShred = coldBoreShotShred + postHoldEmpowerShotShred;
            let effectiveJointDirect = coldBoreShotMult * empowerDirectMult;
            if (coldBoreActiveOnShot && empowerActiveOnShot) {
              const rawJointDirect = coldBoreShotMult * empowerDirectMult;
              if (
                coldBoreShotMult > 1 &&
                empowerDirectMult > 1 &&
                rawJointDirect > MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT
              ) {
                effectiveJointDirect = Math.max(
                  MAX_COLD_BORE_POST_HOLD_DAMAGE_MULT,
                  coldBoreShotMult,
                  postHoldEmpowerShotMult,
                  chargeDirectForJoint,
                );
                // shotDamageMult already contains chargeDirectForJoint; adjust combinedColdPostHoldMult so total equals effectiveJointDirect
                combinedColdPostHoldMult = effectiveJointDirect / chargeDirectForJoint;
              }
              if (shotShieldDamageMult > 1) {
                const soloColdTotalShieldMult = coldBoreShotMult * shotShieldDamageMult;
                const jointTotalShieldCap = Math.max(
                  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
                  soloColdTotalShieldMult,
                );
                if (
                  effectiveJointDirect > 0 &&
                  effectiveJointDirect * shotShieldDamageMult > jointTotalShieldCap
                ) {
                  shotShieldDamageMult = clamp(
                    jointTotalShieldCap / effectiveJointDirect,
                    1,
                    1.6,
                  );
                }
              }
              if (
                coldBoreShotShred > 0 &&
                postHoldEmpowerShotShred > 0 &&
                combinedColdPostHoldShred > MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS
              ) {
                combinedColdPostHoldShred = Math.max(
                  MAX_COLD_BORE_POST_HOLD_ARMOR_SHRED_BONUS,
                  coldBoreShotShred,
                  postHoldEmpowerShotShred,
                );
              }
            }
            shotDamageMult *= combinedColdPostHoldMult;
            shotArmorShred = Math.min(1, shotArmorShred + combinedColdPostHoldShred);
            // [Commit 7N / #831 Core Slice BJ R2] Consume optional #19 offspring-kill guaranteed crit prime once per main-turret volley
            const volleyCritPrimed = offspringKillCritPrimed;
            offspringKillCritPrimed = false;
            // [Commit 7L / #800 Core Slice BC R2 Parity] Mirror src/sim/engine.ts:8374-8376:
            // multi-pellet/multi-beam shots grant #07 coldPierceBonus strictly to the center pellet/beam.
            const coldPierceCenterIdx = Math.floor((projCount - 1) / 2);

            if (mods.hasPolarity) {
              salvoShotIndex += 1;
              telemetry.polarityShotsFired += 1;
              if (salvoShotIndex % 2 === 1) {
                shotDamageMult *= mods.polarityOddDamageMult;
                // [Commit 6X / #665 Core Slice AG Parity] Mirror live src/sim/engine.ts:219,4717-4720 joint #07x#09 1.70x shield cap
                const coldShieldPostJoint = shotShieldDamageMult;
                shotShieldDamageMult = Math.min(
                  MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
                  coldShieldPostJoint * mods.polarityOddShieldDamageMult,
                );
                // [Commit 7J / #766 Core Slice AX R2 + Commit 7N / #831 Core Slice BJ R2 Parity]
                // Mirror src/sim/engine.ts:8459-8487 triple #07 x (#14 | #08) x #09 odd-shot <=2.25x shield cap (R85-5 & R91-2)
                if (
                  coldBoreActiveOnShot &&
                  empowerActiveOnShot &&
                  rawColdBoreShieldDamageMult > 1 &&
                  mods.polarityOddShieldDamageMult > 1
                ) {
                  const soloColdTotalShieldMult = coldBoreShotMult * rawColdBoreShieldDamageMult;
                  const tripleTotalShieldCap = Math.max(
                    MAX_TRIPLE_COLD_POST_HOLD_ODD_SHIELD_MULT,
                    soloColdTotalShieldMult,
                  );
                  const effTripleDmgMult = effectiveJointDirect * mods.polarityOddDamageMult;
                  if (
                    effTripleDmgMult > 0 &&
                    effTripleDmgMult * shotShieldDamageMult > tripleTotalShieldCap
                  ) {
                    const targetCardShieldMult = tripleTotalShieldCap / effTripleDmgMult;
                    let cappedColdSh = coldShieldPostJoint;
                    let cappedOddSh = mods.polarityOddShieldDamageMult;
                    if (targetCardShieldMult >= cappedOddSh) {
                      cappedColdSh = clamp(targetCardShieldMult / cappedOddSh, 1, 1.6);
                    } else {
                      cappedColdSh = 1;
                      cappedOddSh = clamp(targetCardShieldMult, 1, 1.6);
                    }
                    shotShieldDamageMult = Math.min(
                      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
                      cappedColdSh * cappedOddSh,
                    );
                  }
                }
                shotArmorShred = Math.min(1, shotArmorShred + mods.polarityOddArmorShredBonus);
                shotKnockback *= mods.polarityOddKnockbackMult;
              } else {
                shotDamageMult *= mods.polarityEvenDamageMult;
                shotKnockback *= mods.polarityEvenKnockbackMult;
                shotArmorShred = clamp(shotArmorShred * mods.polarityEvenArmorShredMult, 0, 1);
                shotShredRampMult = mods.polarityEvenArmorShredMult;
              }
            }

            shotKnockback *= mods.snareKnockbackMult;
            const baseProjDamage = turret.stats.damage * shotDamageMult;

            // [Commit 6W / R73B-3a] Mirror live src/sim/engine.ts:8047-8080: clamp heat and latch muzzle overheat before hit resolution so kill_heat_vent can only shave lock, never cancel overheat
            heat +=
              turret.stats.heatPerShot *
              tierSpec.heatPerShotMult *
              tuningMods.heatPerShotMult *
              heatPerShotScale *
              shotLawHeatPerShotMult *
              mods.chargeHeatPerShotMult *
              mods.overheatHeatPerShotMult;
            const postShotPeakHeat = heat;
            shotOverheatedMuzzle = heat >= effectiveHeatMax;
            pendingOverheatShotKills = 0;
            if (shotOverheatedMuzzle) {
              heat = effectiveHeatMax;
            }

            switch (turret.delivery) {
              case 'delayed_mortar': {
                const baseDist = Math.hypot(targetInfo.aimX, targetInfo.aimY);
                const jitterRad = rng.range(-aimJitterDeg, aimJitterDeg) * DEG_TO_RAD;
                const spreadRad = rng.range(-currentSpreadDeg * 0.5, currentSpreadDeg * 0.5) * DEG_TO_RAD;
                const centerAngle = Math.atan2(targetInfo.aimY, targetInfo.aimX) + jitterRad + spreadRad;
                const fanSpanDeg = mods.spreadAddDeg > 0 ? mods.spreadAddDeg : currentSpreadDeg;
                // Ground burn pool reflects Redline, Law 3 & cold-bore thermal state while staying decoupled from barrel polarity and chargeDamageMult (matches src/sim/upgrades.ts:1168 & engine.ts:4441)
                const burnBaseDamageMult =
                  tuningMods.damageMult *
                  mods.splitDamageMult *
                  redlineDamageMult *
                  lawHotDamageMult *
                  (1 + activeOverclockDamageBonus);
                const burnDpsScaled =
                  turret.stats.burnDps * burnBaseDamageMult * combinedColdPostHoldMult;

                const maxMortarRoad = Math.max(10, worldRangePxToCenterlineRoad(turret.stats.range));
                for (let p = 0; p < projCount; p++) {
                  const fanOffsetDeg =
                    projCount > 1 ? (p / (projCount - 1) - 0.5) * fanSpanDeg : 0;
                  const angle = centerAngle + fanOffsetDeg * DEG_TO_RAD;
                  const landingDist = clamp(baseDist, 10, maxMortarRoad);
                  const tx = clamp(Math.cos(angle) * landingDist, 0, ROAD_LENGTH);
                  const ty = clamp(Math.sin(angle) * landingDist, -CORRIDOR_HALF_WIDTH, CORRIDOR_HALF_WIDTH);

                  shells.push({
                    tx,
                    ty,
                    timer: turret.stats.fuseSec,
                    blastRadius: effectiveBlastRadius,
                    damage: baseProjDamage,
                    armorShred: shotArmorShred,
                    knockback: shotKnockback,
                    shieldDamageMult: shotShieldDamageMult,
                    burnDps: burnDpsScaled,
                    burnDurationSec: turret.stats.burnDurationSec,
                    ...(volleyCritPrimed ? { critPrimed: true } : {}),
                  });
                }
                break;
              }

              case 'returning_blade': {
                const baseAimAngle =
                  Math.atan2(targetInfo.aimY, targetInfo.aimX) +
                  rng.range(-aimJitterDeg, aimJitterDeg) * DEG_TO_RAD;
                const fanSpanDeg =
                  projCount > 1
                    ? mods.spreadAddDeg > 0
                      ? mods.spreadAddDeg
                      : Math.max(currentSpreadDeg, 4)
                    : 0;
                const sweepRadius =
                  effectiveBlastRadius > 0
                    ? Math.max(7.5, Math.min(18, effectiveBlastRadius * 0.55))
                    : 7.5;
                const hoverRadius = Math.max(sweepRadius, effectiveBlastRadius);
                const maxBladeRoad = Math.max(
                  BLADE_MIN_APEX_DIST,
                  worldRangePxToCenterlineRoad(turret.stats.range),
                );
                const apexDist = clamp(
                  Math.hypot(targetInfo.aimX, targetInfo.aimY),
                  BLADE_MIN_APEX_DIST,
                  maxBladeRoad,
                );

                for (let p = 0; p < projCount; p++) {
                  const fanOffsetDeg =
                    projCount > 1 ? (p / (projCount - 1) - 0.5) * fanSpanDeg : 0;
                  const jitterSpreadDeg = rng.range(-currentSpreadDeg * 0.5, currentSpreadDeg * 0.5);
                  const rayAngle = baseAimAngle + (fanOffsetDeg + jitterSpreadDeg) * DEG_TO_RAD;
                  const cosA = Math.cos(rayAngle);
                  const sinA = Math.sin(rayAngle);

                  rayHitsScratch.length = 0;
                  for (let j = 0; j < enemies.length; j++) {
                    const e = enemies[j];
                    if (e === undefined || !e.alive || e.tbStaggerTimer > 0) {
                      continue;
                    }
                    const hitR = sweepRadius + getBladeEnemyRadius(e);
                    const proj = e.x * cosA + e.y * sinA;
                    if (proj < 0 || proj > apexDist + hitR) {
                      continue;
                    }
                    const perp = Math.abs(-e.x * sinA + e.y * cosA);
                    const bladeAspect = e.tidebringer !== undefined ? 1.0 : BLADE_LATERAL_ASPECT;
                    if (perp * bladeAspect <= hitR) {
                      rayHitsScratch.push(e);
                    }
                  }

                  if (rayHitsScratch.length > 1) {
                    rayHitsScratch.sort(compareEnemiesAscX);
                  }

                  ricochetVisitedScratch.length = 0;
                  const outboundHitIds: number[] = [];
                  let bladeHasBounced = false;
                  const bladeOutboundPierce =
                    effectivePierce + (p === coldPierceCenterIdx ? shotColdBorePierceBonus : 0);
                  let hitsLanded = 0;

                  for (
                    let idx = 0;
                    idx < rayHitsScratch.length && hitsLanded < bladeOutboundPierce;
                    idx++
                  ) {
                    const hitEnemy = rayHitsScratch[idx];
                    if (
                      hitEnemy === undefined ||
                      !hitEnemy.alive ||
                      hitEnemy.tbStaggerTimer > 0 ||
                      (hitsLanded >= 1 && ricochetVisitedScratch.includes(hitEnemy.id))
                    ) {
                      continue;
                    }
                    const h = hitsLanded;
                    hitsLanded += 1;
                    outboundHitIds.push(hitEnemy.id);
                    if (h >= 1) {
                      telemetry.pierceBonusHits += 1;
                    }
                    const impactX = hitEnemy.x;
                    const impactY = hitEnemy.y;
                    applyDirectWeaponHit(hitEnemy, baseProjDamage, shotArmorShred, shotKnockback, shotShieldDamageMult, volleyCritPrimed);
                    if (mods.hasRicochet && !bladeHasBounced) {
                      bladeHasBounced = triggerRicochet(
                        hitEnemy,
                        impactX,
                        impactY,
                        baseProjDamage,
                        shotArmorShred,
                        shotKnockback,
                        buildRicochetExcludedIds(
                          outboundHitIds,
                          rayHitsScratch,
                          idx + 1,
                          bladeOutboundPierce - hitsLanded,
                        ),
                        shotShieldDamageMult,
                      );
                    }
                  }
                  rayHitsScratch.length = 0;

                  const apexY = sinA * apexDist;
                  const flankSign =
                    Math.abs(apexY) > 10
                      ? apexY > 0
                        ? -1
                        : 1
                      : (telemetry.shotsFired + p) % 2 === 0
                        ? 1
                        : -1;
                  returningBlades.push({
                    apexDist,
                    cosA,
                    sinA,
                    flankOffset: flankSign * Math.min(effectiveBlastRadius * 0.85, BLADE_MAX_FLANK_ARC),
                    sweepRadius,
                    hoverRadius,
                    // [Commit 7J / #766 Core Slice AX R2 Parity] Mirror src/sim/engine.ts:8441-8461 (R85-2):
                    // #07 coldBorePierceBonus applies OUTBOUND-ONLY; return leg reloads base effectivePierce!
                    pierce: effectivePierce,
                    outboundBaseDamage: baseProjDamage,
                    returnBaseDamage: baseProjDamage * turret.stats.returnDamageMult,
                    armorShred: shotArmorShred,
                    knockback: shotKnockback,
                    shieldDamageMult: shotShieldDamageMult,
                    outboundHitIds,
                    outboundPierceLeft: Math.max(0, bladeOutboundPierce - hitsLanded),
                    hasBounced: bladeHasBounced,
                    timer: turret.stats.fuseSec,
                    ...(volleyCritPrimed ? { critPrimed: true } : {}),
                  });
                }
                break;
              }

              case 'breach_scatter': {
                const baseAimAngle =
                  Math.atan2(targetInfo.aimY, targetInfo.aimX) +
                  rng.range(-aimJitterDeg, aimJitterDeg) * DEG_TO_RAD;
                const fanSpanDeg = currentSpreadDeg + mods.spreadAddDeg;

                for (let p = 0; p < projCount; p++) {
                  const fanOffsetDeg =
                    projCount > 1 ? (p / (projCount - 1) - 0.5) * fanSpanDeg : 0;
                  // Match src/sim/engine.ts deterministic evenly-spaced shotgun fan (no extra random pellet wobble on top of fan spread)
                  const rayAngle = baseAimAngle + fanOffsetDeg * DEG_TO_RAD;
                  const cosA = Math.cos(rayAngle);
                  const sinA = Math.sin(rayAngle);

                  rayHitsScratch.length = 0;
                  for (let j = 0; j < enemies.length; j++) {
                    const e = enemies[j];
                    if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, turret.stats.range)) {
                      continue;
                    }
                    const proj = e.x * cosA + e.y * sinA;
                    if (proj < 0) {
                      continue;
                    }
                    const perp = Math.abs(-e.x * sinA + e.y * cosA);
                    // [R26-D2] Highway-proportional pellet collision radii on ±95u corridor (scaled alongside world-px falloff parity)
                    const targetHitR =
                      e.tidebringer !== undefined
                        ? Math.max(15, Math.round(e.tidebringer.bodyRadius * 0.48))
                        : e.def.archetype === 'armored'
                          ? 16
                          : e.def.archetype === 'splitter'
                            ? 13.5
                            : 11.5;
                    if (perp <= targetHitR) {
                      rayHitsScratch.push(e);
                    }
                  }

                  if (rayHitsScratch.length > 1) {
                    rayHitsScratch.sort(compareEnemiesAscX);
                  }

                  ricochetVisitedScratch.length = 0;
                  projHitIdsScratch.length = 0;
                  let pelletHasBounced = false;
                  let hitsLanded = 0;
                  let pelletMaxHits =
                    effectivePierce + (p === coldPierceCenterIdx ? shotColdBorePierceBonus : 0);
                  let pelletFarPierceGranted = false;
                  for (
                    let idx = 0;
                    idx < rayHitsScratch.length && hitsLanded < pelletMaxHits;
                    idx++
                  ) {
                    const hitEnemy = rayHitsScratch[idx];
                    if (
                      hitEnemy === undefined ||
                      !hitEnemy.alive ||
                      hitEnemy.tbStaggerTimer > 0 ||
                      (hitsLanded >= 1 && ricochetVisitedScratch.includes(hitEnemy.id))
                    ) {
                      continue;
                    }
                    const impactX = hitEnemy.x;
                    const impactY = hitEnemy.y;
                    const distPx = roadToWorldDistPx(impactX, impactY);
                    if (
                      mods.hasLongRangeAccel &&
                      mods.longRangeFarPierceBonus > 0 &&
                      !pelletFarPierceGranted &&
                      distPx / ROAD_TO_WORLD_SCALE > mods.longRangeFarThreshold
                    ) {
                      pelletMaxHits += mods.longRangeFarPierceBonus;
                      pelletFarPierceGranted = true;
                    }
                    const h = hitsLanded;
                    hitsLanded += 1;
                    projHitIdsScratch.push(hitEnemy.id);
                    if (h >= 1) {
                      telemetry.pierceBonusHits += 1;
                    }
                    const distMult = computeDistanceDamageMult(distPx, turret.stats);
                    if (turret.stats.farRangeDamageMult < 1) {
                      if (distPx <= turret.stats.optimalRangeMax) {
                        telemetry.closeRangePelletHits += 1;
                      } else {
                        telemetry.falloffPelletHits += 1;
                      }
                    }
                    const pelletBaseDmg = baseProjDamage * distMult;
                    applyDirectWeaponHit(hitEnemy, pelletBaseDmg, shotArmorShred, shotKnockback, shotShieldDamageMult, volleyCritPrimed);
                    if (mods.hasRicochet && !pelletHasBounced) {
                      pelletHasBounced = triggerRicochet(
                        hitEnemy,
                        impactX,
                        impactY,
                        pelletBaseDmg,
                        shotArmorShred,
                        shotKnockback,
                        buildRicochetExcludedIds(
                          projHitIdsScratch,
                          rayHitsScratch,
                          idx + 1,
                          pelletMaxHits - hitsLanded,
                        ),
                        shotShieldDamageMult,
                      );
                    }
                  }
                  rayHitsScratch.length = 0;
                }
                break;
              }

              case 'pierce_slug':
              case 'rapid_stream':
              case 'escalating_lance': {
                // [Commit 5P] When split_projectile (#01) fires a multi-beam fan, evaluate beam angles & hits in exact 2D world pixels
                // (40px setback + 0.75x road-Y + 2.0x lateral-X), matching live src/sim/engine.ts:6972-6986 instead of 2.67x-distorted road coords
                const useWorldPxFan = projCount > 1 && mods.hasSplitProjectile;
                const aimOriginX = useWorldPxFan
                  ? TURRET_SETBACK_PX + targetInfo.aimX * ROAD_TO_WORLD_SCALE
                  : targetInfo.aimX;
                const aimOriginY = useWorldPxFan
                  ? targetInfo.aimY * WORLD_LATERAL_SCALE
                  : targetInfo.aimY;
                const baseAimAngle =
                  Math.atan2(aimOriginY, aimOriginX) +
                  rng.range(-aimJitterDeg, aimJitterDeg) * DEG_TO_RAD;
                const fanSpanDeg =
                  projCount > 1
                    ? mods.spreadAddDeg > 0
                      ? mods.spreadAddDeg
                      : Math.max(currentSpreadDeg, 4)
                    : 0;
                const damageRamp = turret.stats.pierceDamageRamp;
                const shredRamp = turret.stats.pierceArmorShredRamp * shotShredRampMult;

                for (let p = 0; p < projCount; p++) {
                  const fanOffsetDeg =
                    projCount > 1 ? (p / (projCount - 1) - 0.5) * fanSpanDeg : 0;
                  const jitterSpreadDeg = rng.range(-currentSpreadDeg * 0.5, currentSpreadDeg * 0.5);
                  const rayAngle = baseAimAngle + (fanOffsetDeg + jitterSpreadDeg) * DEG_TO_RAD;
                  const cosA = Math.cos(rayAngle);
                  const sinA = Math.sin(rayAngle);

                  const baseRayR =
                    turret.delivery === 'escalating_lance'
                      ? LANCE_HIT_RADIUS
                      : turret.delivery === 'pierce_slug'
                        ? PIERCE_SLUG_HIT_RADIUS
                        : RAY_HIT_RADIUS;
                  const effBaseRayR = useWorldPxFan
                    ? turret.delivery === 'pierce_slug'
                      ? PIERCE_SLUG_WORLD_PX_HIT_RADIUS
                      : baseRayR * WORLD_LATERAL_SCALE
                    : baseRayR;
                  rayHitsScratch.length = 0;
                  for (let j = 0; j < enemies.length; j++) {
                    const e = enemies[j];
                    if (e === undefined || !e.alive || e.tbStaggerTimer > 0 || !isWithinTurretRange(e, turret.stats.range)) {
                      continue;
                    }
                    const ex = useWorldPxFan ? TURRET_SETBACK_PX + e.x * ROAD_TO_WORLD_SCALE : e.x;
                    const ey = useWorldPxFan ? e.y * WORLD_LATERAL_SCALE : e.y;
                    const proj = ex * cosA + ey * sinA;
                    if (proj < 0) {
                      continue;
                    }
                    const perp = Math.abs(-ex * sinA + ey * cosA);
                    const targetHitR =
                      e.tidebringer !== undefined
                        ? Math.max(
                            effBaseRayR,
                            useWorldPxFan
                              ? turret.delivery === 'escalating_lance'
                                ? e.tidebringer.bodyRadius * 1.26
                                : e.tidebringer.bodyRadius * 1.295
                              : turret.delivery === 'escalating_lance'
                                ? e.tidebringer.bodyRadius * 0.72
                                : e.tidebringer.bodyRadius,
                          )
                        : effBaseRayR;
                    if (perp <= targetHitR) {
                      rayHitsScratch.push(e);
                    }
                  }

                  if (rayHitsScratch.length > 1) {
                    rayHitsScratch.sort(compareEnemiesAscX);
                  }

                  const unRampedDirectDmg = mods.hasRicochet
                    ? baseProjDamage * mods.ricochetDirectDamageMult
                    : baseProjDamage;
                  ricochetVisitedScratch.length = 0;
                  projHitIdsScratch.length = 0;
                  let rayHasBounced = false;
                  let hitsLanded = 0;
                  let rayMaxHits =
                    effectivePierce + (p === coldPierceCenterIdx ? shotColdBorePierceBonus : 0);
                  let rayFarPierceGranted = false;

                  for (
                    let idx = 0;
                    idx < rayHitsScratch.length && hitsLanded < rayMaxHits;
                    idx++
                  ) {
                    const hitEnemy = rayHitsScratch[idx];
                    if (
                      hitEnemy === undefined ||
                      !hitEnemy.alive ||
                      hitEnemy.tbStaggerTimer > 0 ||
                      (hitsLanded >= 1 && ricochetVisitedScratch.includes(hitEnemy.id))
                    ) {
                      continue;
                    }
                    const impactX = hitEnemy.x;
                    const impactY = hitEnemy.y;
                    if (
                      mods.hasLongRangeAccel &&
                      mods.longRangeFarPierceBonus > 0 &&
                      !rayFarPierceGranted &&
                      roadToWorldDistPx(impactX, impactY) / ROAD_TO_WORLD_SCALE > mods.longRangeFarThreshold
                    ) {
                      rayMaxHits += mods.longRangeFarPierceBonus;
                      rayFarPierceGranted = true;
                    }
                    const h = hitsLanded;
                    hitsLanded += 1;
                    projHitIdsScratch.push(hitEnemy.id);
                    const rampMult = 1 + Math.min(h, ASHLANCE_NATIVE_RAMP_MAX_STACKS) * damageRamp;
                    const hitBaseDmg = baseProjDamage * rampMult;
                    const hitDirectDmg = unRampedDirectDmg * rampMult;
                    const hitArmorShred = Math.min(1, shotArmorShred + h * shredRamp);
                    if (h >= 1) {
                      telemetry.pierceBonusHits += 1;
                      if (damageRamp > 0) {
                        telemetry.escalatingPierceBonusDamage += hitDirectDmg - unRampedDirectDmg;
                      }
                    }
                    applyDirectWeaponHit(hitEnemy, hitBaseDmg, hitArmorShred, shotKnockback, shotShieldDamageMult, volleyCritPrimed);
                    if (mods.hasRicochet && !rayHasBounced) {
                      rayHasBounced = triggerRicochet(
                        hitEnemy,
                        impactX,
                        impactY,
                        baseProjDamage,
                        shotArmorShred,
                        shotKnockback,
                        buildRicochetExcludedIds(
                          projHitIdsScratch,
                          rayHitsScratch,
                          idx + 1,
                          rayMaxHits - hitsLanded,
                        ),
                        shotShieldDamageMult,
                      );
                    }
                  }
                  rayHitsScratch.length = 0;
                }
                break;
              }

              default: {
                const _exhaustive: never = turret.delivery;
                void _exhaustive;
              }
            }

            const triggeredOverheatNow = shotOverheatedMuzzle || heat >= effectiveHeatMax;
            const deferredOverheatKills = pendingOverheatShotKills;
            shotOverheatedMuzzle = false;
            pendingOverheatShotKills = 0;
            if (triggeredOverheatNow) {
              triggerOverheat();
              if (
                hp > 0 &&
                mods.hasKillHeatVent &&
                deferredOverheatKills > 0 &&
                overheatLockTimer > 0 &&
                lockCutRemainingThisOverheat > 1e-9
              ) {
                const cut = Math.min(
                  overheatLockTimer,
                  deferredOverheatKills * mods.killOverheatLockCutSec,
                  lockCutRemainingThisOverheat,
                );
                overheatLockTimer -= cut;
                lockCutRemainingThisOverheat = Math.max(0, lockCutRemainingThisOverheat - cut);
                telemetry.lockSecShavedOnKill += cut;
                if (overheatLockTimer <= 1e-9) {
                  overheatLockTimer = 0;
                  exitedOverheatLastTick = true;
                  heat = effectiveHeatMax * DEFAULT_TURRET_SPEC.overheatUnlockRatio;
                  fireCooldown = 0;
                  fireCooldownTier = throttleTier;
                }
              }
              break;
            }
            if (
              mods.hasManualVentBarrier &&
              toHeatPct(postShotPeakHeat) >= mods.ventBarrierMinPeakHeat
            ) {
              ventArmed = true;
            }
          }
        }

        // [R34-SYS-4] Mirror live src/sim/engine.ts:7549 (!wantsFire): mid-combat vent barrier strictly requires active hold-fire (post-tide pause handled at tide-clear below)
        if (
          overheatLockTimer <= 0 &&
          !firedThisTick &&
          !firedCounterSalvoThisTick &&
          isHoldingFire
        ) {
          tryGrantVentBarrier();
        }

        // Field repair strictly requires active hold-fire after genuine engagement (fired or took hull damage this tide; blocks opener AFK healing on all 6 turrets)
        // [Commit 7J / #766 Core Slice AX R2 Parity] Mirror src/sim/engine.ts:8948-8960 (closes R85-3a):
        // enforce weaponReadyToFire (fireCooldown <= 1e-9) strictly when postHoldEmpower is enabled;
        // base CORE20 #14 preserves exact canonical holdDelaySec = 0.50s weld timing with zero reload delay.
        const repairEngaged = hasFiredThisTide || breachedThisTide;
        const holdBrokenByEnvironment =
          overheatLockTimer > 0 || !hasTargetInRange || !repairEngaged;
        const postHoldEmpowerEnabled =
          mods.fieldRepairPostHoldEmpowerSec > 0 &&
          (mods.fieldRepairPostHoldDamageMult > 1 || mods.fieldRepairPostHoldArmorShredBonus > 0);
        const blockedByCooldown = postHoldEmpowerEnabled && !(fireCooldown <= 1e-9);
        if (
          holdBrokenByEnvironment ||
          firedThisTick ||
          firedCounterSalvoThisTick ||
          !isHoldingFire ||
          blockedByCooldown
        ) {
          nonFiringNonOverheatSec = 0;
          fieldRepairPostHoldReadySec = 0;
          fieldRepairCurrentHoldRepairedHp = 0;
          if (holdBrokenByEnvironment || firedCounterSalvoThisTick) {
            fieldRepairRepairedDuringCurrentHold = false;
          }
        } else {
          const prevHoldSec = nonFiringNonOverheatSec;
          nonFiringNonOverheatSec += DT;
          const repairDt = Math.min(
            DT,
            nonFiringNonOverheatSec - Math.max(prevHoldSec, mods.fieldRepairHoldDelaySec),
          );
          let healedThisTick = 0;
          if (mods.hasFieldRepair && repairDt > 1e-9 && hp > 0 && hp < effectiveMaxHp) {
            const remainingRepairCap = Math.max(0, mods.fieldRepairMaxPerTide - fieldRepairThisTide);
            const rawHeal = Math.min(mods.fieldRepairPerSec * repairDt, remainingRepairCap);
            if (rawHeal > 0) {
              const beforeHp = hp;
              hp = Math.min(effectiveMaxHp, hp + rawHeal);
              const healed = hp - beforeHp;
              if (healed > 0) {
                healedThisTick = healed;
                fieldRepairThisTide += healed;
                telemetry.fieldRepairHp += healed;
                telemetry.hullRepaired += healed;
              }
            }
          }
          if (postHoldEmpowerEnabled) {
            fieldRepairPostHoldReadySec += DT;
            if (
              healedThisTick > 0 &&
              fieldRepairPostHoldReadySec > mods.fieldRepairHoldDelaySec + 1e-9
            ) {
              fieldRepairCurrentHoldRepairedHp =
                Math.round((fieldRepairCurrentHoldRepairedHp + healedThisTick) * 100) / 100;
              if (
                fieldRepairCurrentHoldRepairedHp >=
                FIELD_REPAIR_POST_HOLD_MIN_HEAL_HP - 1e-9
              ) {
                fieldRepairRepairedDuringCurrentHold = true;
              }
            }
          }
        }
        if (fieldRepairPostHoldEmpowerSecLeft > 0) {
          fieldRepairPostHoldEmpowerSecLeft = Math.max(0, fieldRepairPostHoldEmpowerSecLeft - DT);
          if (fieldRepairPostHoldEmpowerSecLeft <= 1e-9) {
            fieldRepairPostHoldEmpowerSecLeft = 0;
            fieldRepairPostHoldVolleysLeft = 0;
          }
        }
        // Mirror src/sim/engine.ts:19467 recoil decay (9/s -> settles in ~111ms) & R73-D1 deliberate cease-fire timer (counter-salvo #15 does NOT reset cease-fire)
        if (overheatLockTimer > 0) {
          turretRecoil = 0;
          heatFlareCeaseFireSec = 0;
        } else if (firedThisTick) {
          turretRecoil = 1;
          heatFlareCeaseFireSec = 0;
        } else {
          turretRecoil = Math.max(0, turretRecoil - DT * 9);
          // [R34-SYS-4] Mirror live src/sim/engine.ts:7676 (!wantsFire): heat_flare cease-fire strictly requires releasing fire
          if (isHoldingFire) {
            heatFlareCeaseFireSec += DT;
          } else {
            heatFlareCeaseFireSec = 0;
          }
        }
      }

      // 7. Compact dead enemies in-place
      if (anyEnemyDiedThisTick) {
        let writeIdx = 0;
        for (let i = 0; i < enemies.length; i++) {
          const e = enemies[i];
          if (e !== undefined && e.alive) {
            enemies[writeIdx++] = e;
          }
        }
        enemies.length = writeIdx;
      }

      // 7b. Sample living concurrent enemy count for horde-density telemetry
      tideTicks += 1;
      tideConcSum += enemies.length;
      if (enemies.length > tidePeakConc) {
        tidePeakConc = enemies.length;
      }

      // 8. Check tide clear
      const allBossesSpawned = tidebringerDef === undefined || tidebringerSpawned;
      if (nextSpawnIdx >= spawnQueue.length && allBossesSpawned && enemies.length === 0) {
        break;
      }

      tideElapsed += DT;
    }

    const tideCleared =
      hp > 0 &&
      nextSpawnIdx >= spawnQueue.length &&
      (tidebringerDef === undefined || tidebringerSpawned) &&
      enemies.length === 0;
    const tideHullDmg = telemetry.hullDamageTaken - tideHullDmgStart;
    if (tidePeakConc > telemetry.peakConcurrent) {
      telemetry.peakConcurrent = tidePeakConc;
    }
    tideStats.push({
      tideNumber: tide.tideNumber,
      cleared: tideCleared,
      avgConcurrent: tideTicks > 0 ? tideConcSum / tideTicks : 0,
      peakConcurrent: tidePeakConc,
      hullDamageTaken: tideHullDmg,
      durationSec: tideTicks * DT,
    });

    // Timeout or hull destroyed => defeat
    if (!tideCleared) {
      hp = Math.max(0, hp);
      break;
    }

    // Tide cleared!
    tidesCleared += 1;
    if (!breachedThisTide) {
      telemetry.cleanTideClears += 1;
    }
    const wagerQualified =
      mods.hasTideRushWager &&
      (!breachedThisTide ||
        tideHullDmg <= effectiveMaxHp * mods.wagerCleanClearMaxHullLossRatio + 1e-9);
    if (wagerQualified) {
      overclockDamageBonus = mods.wagerCleanDamageBonus;
      overclockArmorShredBonus = mods.wagerCleanArmorShredBonus;
      extraDraftChoicesNext = mods.wagerCleanExtraDraftChoices;
    } else {
      extraDraftChoicesNext = 0;
    }

    // Between-tide cooling, repair & draft (except after final tide)
    if (tideIdx < data.tides.length - 1) {
      // Barrel passively cools to 0 during post-clear pause: always disarm ventArmed, and award barrier if below cap
      if (
        mods.hasManualVentBarrier &&
        ventArmed &&
        overheatLockTimer <= 0
      ) {
        ventArmed = false;
        if (
          ventBarriersThisTide < mods.ventBarrierMaxGrantsPerTide &&
          barrier < mods.ventBarrierMax - 1e-9
        ) {
          ventBarriersThisTide += 1;
          barrier = Math.min(mods.ventBarrierMax, barrier + mods.ventBarrierGrant);
          telemetry.ventBarriersEarned += 1;
        }
      }

      const repairAmount = turret.hull.tideClearRepair * mods.tideRepairMult;
      const beforeHp = hp;
      hp = Math.min(effectiveMaxHp, hp + repairAmount);
      telemetry.hullRepaired += hp - beforeHp;

      if (enableDraft && draftsTaken < maxDrafts) {
        const nextTideNum = tide.tideNumber + 1;
        const draftKind = getTideDraftKind(tide.tideNumber);

        if (draftKind === 'rule_card') {
          if (skipFirstRuleCardDraft && !skippedFirstRuleDraft) {
            skippedFirstRuleDraft = true;
          } else if (ruleCardsDrafted < maxRuleCardDrafts) {
            const bonusSlots = extraDraftChoicesNext;
            const offerCount = 3 + bonusSlots;
            extraDraftChoicesNext = 0;
            const offer = generateDraftOffer({
              cards: data.cards,
              turretId: turret.id,
              tideNumber: nextTideNum,
              ownedStacks,
              ownedExclusiveGroups,
              offerCount,
              rng: draftRng,
            });

            if (offer.choices.length > 0 && bonusSlots > 0) {
              telemetry.extraDraftOffersEarned += bonusSlots;
            }

            let chosen: UpgradeCardDef | undefined;
            let bestScore = -Infinity;
            for (const candidate of offer.choices) {
              cardsOfferedSet.add(candidate.id);
              const score = scoreCardForAi(candidate, turret, ownedCards, profile, draftRng);
              if (score > bestScore) {
                bestScore = score;
                chosen = candidate;
              }
            }

            if (chosen !== undefined) {
              addOwnedCard(chosen);
              draftsTaken += 1;
              ruleCardsDrafted += 1;
              mods = compileCardMods(ownedCards);
              effectiveMaxHp = computeMaxHp();
              hp = Math.min(hp, effectiveMaxHp);
            }
          }
        } else {
          const bonusSlots = extraDraftChoicesNext;
          const offerCount = 3 + bonusSlots;
          extraDraftChoicesNext = 0;
          const currentEffectiveShred = Math.min(
            1,
            turret.stats.armorShred + tuningMods.armorShredBonus,
          );
          const tuningChoices = generateFieldTuningOffer({
            tunings: availableTunings,
            offerCount,
            rng: draftRng,
            tideNumber: nextTideNum,
            currentHp: hp,
            maxHp: effectiveMaxHp,
            currentArmorShred: currentEffectiveShred,
            ownedTuningCounts,
          });

          if (tuningChoices.length > 0 && bonusSlots > 0) {
            telemetry.extraDraftOffersEarned += bonusSlots;
          }

          let chosenTuning: FieldTuningDef | undefined;
          let bestScore = -Infinity;
          for (const candidate of tuningChoices) {
            const score = scoreFieldTuningForAi(
              candidate,
              turret,
              hp,
              effectiveMaxHp,
              currentEffectiveShred,
              nextTideNum,
              profile,
              draftRng,
            );
            if (score > bestScore) {
              bestScore = score;
              chosenTuning = candidate;
            }
          }

          if (chosenTuning !== undefined) {
            draftsTaken += 1;
            ownedTuningCounts.set(
              chosenTuning.id,
              (ownedTuningCounts.get(chosenTuning.id) ?? 0) + 1,
            );
            const eff = chosenTuning.effect;
            switch (eff.kind) {
              case 'barrel_damage':
                tuningMods.damageMult += eff.damageBonusRatio;
                break;
              case 'fire_cadence':
                tuningMods.fireRateMult += eff.fireRateBonusRatio;
                if (eff.heatPerShotMultiplier !== undefined) {
                  tuningMods.heatPerShotMult *= eff.heatPerShotMultiplier;
                }
                break;
              case 'cooling_capacity':
                tuningMods.coolRateMult += eff.coolRateBonusRatio;
                tuningMods.heatCapacityBonus += eff.heatCapacityBonus;
                break;
              case 'hull_repair': {
                const beforeRepair = hp;
                hp = Math.min(effectiveMaxHp, hp + eff.instantRepair);
                telemetry.hullRepaired += hp - beforeRepair;
                break;
              }
              case 'hull_plating': {
                const prevMaxHp = effectiveMaxHp;
                tuningMods.maxHpBonus += eff.maxHpBonus;
                effectiveMaxHp = computeMaxHp();
                const realizedGain = Math.max(0, effectiveMaxHp - prevMaxHp);
                const healAmount = Math.min(eff.instantRepair, realizedGain);
                const beforeHeal = hp;
                hp = Math.min(effectiveMaxHp, hp + healAmount);
                telemetry.hullRepaired += hp - beforeHeal;
                break;
              }
              case 'armor_penetration':
                tuningMods.armorShredBonus += eff.armorShredBonus;
                break;
              default: {
                const _exhaustive: never = eff;
                void _exhaustive;
              }
            }
          }
        }
      }
    }
  }

  return {
    turretId,
    profile,
    seed,
    won: tidesCleared === data.tides.length && hp > 0,
    tideReached,
    tidesCleared,
    remainingHp: hp,
    cardsPicked,
    cardsOffered: Array.from(cardsOfferedSet).sort(),
    telemetry,
    tideStats,
  };
}

export function runBatch(options: RunBatchOptions): BatchSummary {
  const { data, runs, baseSeed } = options;
  if (!Number.isInteger(runs) || runs < 1) {
    throw new RangeError(`runBatch: runs must be an integer >= 1, got ${runs}`);
  }
  if (!Number.isFinite(baseSeed)) {
    throw new RangeError(`runBatch: baseSeed must be finite, got ${baseSeed}`);
  }
  const profile: SkillProfile = options.profile ?? 'tactical';
  const turretFilter: TurretId | 'all' = options.turretFilter ?? 'all';

  const selectedTurrets: readonly TurretDef[] =
    turretFilter === 'all'
      ? data.turrets
      : data.turrets.filter((t) => t.id === turretFilter);
  if (selectedTurrets.length === 0) {
    throw new Error(`runBatch: no turrets matched filter "${turretFilter}"`);
  }

  const tideCount = data.tides.length;
  const tideClearCounts = new Array<number>(tideCount).fill(0);
  interface TideAccum {
    readonly tideNumber: number;
    runsReached: number;
    runsCleared: number;
    avgConcSum: number;
    peakConcSum: number;
    maxPeakConc: number;
    hullDmgSum: number;
    hullDmgRuns: number;
  }
  const tideAccums: TideAccum[] = data.tides.map((td) => ({
    tideNumber: td.tideNumber,
    runsReached: 0,
    runsCleared: 0,
    avgConcSum: 0,
    peakConcSum: 0,
    maxPeakConc: 0,
    hullDmgSum: 0,
    hullDmgRuns: 0,
  }));
  let globalPeakConcurrent = 0;

  interface TurretAccum {
    runs: number;
    wins: number;
    tideReachedSum: number;
    winHpSum: number;
    shotsSum: number;
    overheatsSum: number;
    pierceSum: number;
    closeRangePelletSum: number;
    falloffPelletSum: number;
    escalatingDmgSum: number;
    returnBladeSum: number;
    burnSum: number;
    shockwaveSum: number;
    ricochetSum: number;
    cleanClearsSum: number;
    killsSum: number;
  }

  const turretAccums = new Map<TurretId, TurretAccum>();
  for (const t of selectedTurrets) {
    turretAccums.set(t.id, {
      runs: 0,
      wins: 0,
      tideReachedSum: 0,
      winHpSum: 0,
      shotsSum: 0,
      overheatsSum: 0,
      pierceSum: 0,
      closeRangePelletSum: 0,
      falloffPelletSum: 0,
      escalatingDmgSum: 0,
      returnBladeSum: 0,
      burnSum: 0,
      shockwaveSum: 0,
      ricochetSum: 0,
      cleanClearsSum: 0,
      killsSum: 0,
    });
  }

  interface CardAccum {
    readonly card: UpgradeCardDef;
    runsOffered: number;
    runsPicked: number;
    runsWonWithCard: number;
  }
  const cardAccums = new Map<string, CardAccum>();
  for (const card of data.cards) {
    cardAccums.set(card.id, {
      card,
      runsOffered: 0,
      runsPicked: 0,
      runsWonWithCard: 0,
    });
  }

  let totalWins = 0;
  let totalTideReached = 0;
  const fingerprintParts: string[] = [
    `v1|runs=${runs}|seed=${baseSeed}|profile=${profile}|filter=${turretFilter}`,
  ];

  for (let i = 0; i < runs; i++) {
    const turret = selectedTurrets[i % selectedTurrets.length];
    if (turret === undefined) {
      continue;
    }
    const seed = baseSeed + i;
    const res = simulateRun({
      data,
      turretId: turret.id,
      seed,
      profile,
      startingCardIds: options.startingCardIds,
      enableDraft: options.enableDraft,
      maxDrafts: options.maxDrafts,
      maxRuleCardDrafts: options.maxRuleCardDrafts,
      skipFirstRuleCardDraft: options.skipFirstRuleCardDraft,
    });

    if (res.won) {
      totalWins += 1;
    }
    totalTideReached += res.tideReached;
    for (let t = 0; t < res.tidesCleared && t < tideCount; t++) {
      tideClearCounts[t] = (tideClearCounts[t] ?? 0) + 1;
    }
    if (res.telemetry.peakConcurrent > globalPeakConcurrent) {
      globalPeakConcurrent = res.telemetry.peakConcurrent;
    }
    for (let t = 0; t < res.tideStats.length && t < tideAccums.length; t++) {
      const ts = res.tideStats[t];
      const acc = tideAccums[t];
      if (ts !== undefined && acc !== undefined) {
        acc.runsReached += 1;
        if (ts.cleared) {
          acc.runsCleared += 1;
        }
        acc.avgConcSum += ts.avgConcurrent;
        acc.peakConcSum += ts.peakConcurrent;
        if (ts.peakConcurrent > acc.maxPeakConc) {
          acc.maxPeakConc = ts.peakConcurrent;
        }
        acc.hullDmgSum += ts.hullDamageTaken;
        if (ts.hullDamageTaken > 0) {
          acc.hullDmgRuns += 1;
        }
      }
    }

    const ta = turretAccums.get(turret.id);
    if (ta !== undefined) {
      ta.runs += 1;
      if (res.won) {
        ta.wins += 1;
        ta.winHpSum += res.remainingHp;
      }
      ta.tideReachedSum += res.tideReached;
      ta.shotsSum += res.telemetry.shotsFired;
      ta.overheatsSum += res.telemetry.overheats;
      ta.pierceSum += res.telemetry.pierceBonusHits;
      ta.closeRangePelletSum += res.telemetry.closeRangePelletHits;
      ta.falloffPelletSum += res.telemetry.falloffPelletHits;
      ta.escalatingDmgSum += res.telemetry.escalatingPierceBonusDamage;
      ta.returnBladeSum += res.telemetry.returnBladeHits;
      ta.burnSum += res.telemetry.burnDamage;
      ta.shockwaveSum += res.telemetry.shockwaveHits;
      ta.ricochetSum += res.telemetry.ricochetHits;
      ta.cleanClearsSum += res.telemetry.cleanTideClears;
      ta.killsSum += res.telemetry.totalKills;
    }

    for (const cid of res.cardsOffered) {
      const ca = cardAccums.get(cid);
      if (ca !== undefined) {
        ca.runsOffered += 1;
      }
    }
    const pickedUnique = new Set(res.cardsPicked);
    for (const cid of pickedUnique) {
      const ca = cardAccums.get(cid);
      if (ca !== undefined) {
        ca.runsPicked += 1;
        if (res.won) {
          ca.runsWonWithCard += 1;
        }
      }
    }

    fingerprintParts.push(
      `${res.seed}:${res.turretId}:${res.won ? 1 : 0}:${res.tideReached}:${res.tidesCleared}:${res.remainingHp.toFixed(1)}:${res.cardsPicked.join(',')}:${res.telemetry.shotsFired}:${res.telemetry.overheats}:${res.telemetry.totalKills}:${res.telemetry.burnDamage.toFixed(1)}:${res.telemetry.shockwaveHits}:${res.telemetry.ricochetHits}:${res.telemetry.pierceBonusHits}:${res.telemetry.closeRangePelletHits}:${res.telemetry.falloffPelletHits}:${res.telemetry.escalatingPierceBonusDamage.toFixed(1)}:${res.telemetry.returnBladeHits}:${res.telemetry.coldBoreShots}:${res.telemetry.chargedShotsFired}:${res.telemetry.polarityShotsFired}:${res.telemetry.corpseShrapnelHits}:${res.telemetry.snaredHits}:${res.telemetry.longRangeBonusHits}:${res.telemetry.aegisBlocks}:${res.telemetry.fieldRepairHp.toFixed(1)}:${res.telemetry.counterSalvoHits}:${res.telemetry.ventBarriersEarned}:${res.telemetry.armorSalvagePulses}:${res.telemetry.chokepointTides}:${res.telemetry.offspringHarvestStacks}:${res.telemetry.fragilityPactTides}:${res.telemetry.heatFlareVentDeflects}:${res.telemetry.ironspineP1ShieldShatters}:${res.telemetry.bareCoreBackfires}`,
    );
  }

  const byTurret: TurretBatchStats[] = [];
  for (const t of selectedTurrets) {
    const ta = turretAccums.get(t.id);
    if (ta === undefined || ta.runs === 0) {
      continue;
    }
    byTurret.push({
      turretId: t.id,
      runs: ta.runs,
      wins: ta.wins,
      winRate: ta.wins / ta.runs,
      avgTideReached: ta.tideReachedSum / ta.runs,
      avgRemainingHpOnWin: ta.wins > 0 ? ta.winHpSum / ta.wins : 0,
      avgShotsFired: ta.shotsSum / ta.runs,
      avgOverheats: ta.overheatsSum / ta.runs,
      avgPierceBonusHits: ta.pierceSum / ta.runs,
      avgCloseRangePelletHits: ta.closeRangePelletSum / ta.runs,
      avgFalloffPelletHits: ta.falloffPelletSum / ta.runs,
      avgEscalatingPierceBonusDamage: ta.escalatingDmgSum / ta.runs,
      avgReturnBladeHits: ta.returnBladeSum / ta.runs,
      avgBurnDamage: ta.burnSum / ta.runs,
      avgShockwaveHits: ta.shockwaveSum / ta.runs,
      avgRicochetHits: ta.ricochetSum / ta.runs,
      avgCleanTideClears: ta.cleanClearsSum / ta.runs,
      avgTotalKills: ta.killsSum / ta.runs,
    });
  }

  const byCard: CardBatchStats[] = [];
  for (const card of data.cards) {
    const ca = cardAccums.get(card.id);
    if (ca === undefined) {
      continue;
    }
    byCard.push({
      cardId: card.id,
      name: card.name,
      runsOffered: ca.runsOffered,
      runsPicked: ca.runsPicked,
      offerRate: ca.runsOffered / runs,
      pickRateWhenOffered: ca.runsOffered > 0 ? ca.runsPicked / ca.runsOffered : 0,
      winRateWhenPicked: ca.runsPicked > 0 ? ca.runsWonWithCard / ca.runsPicked : 0,
    });
  }

  const tideSurvivalCurve = tideClearCounts.map((c) => c / runs);
  const byTide: TideBatchStats[] = tideAccums.map((acc) => ({
    tideNumber: acc.tideNumber,
    runsReached: acc.runsReached,
    clearRate: acc.runsCleared / runs,
    avgConcurrent: acc.runsReached > 0 ? acc.avgConcSum / acc.runsReached : 0,
    avgPeakConcurrent: acc.runsReached > 0 ? acc.peakConcSum / acc.runsReached : 0,
    maxPeakConcurrent: acc.maxPeakConc,
    avgHullDmg: acc.runsReached > 0 ? acc.hullDmgSum / acc.runsReached : 0,
    hullDmgRate: acc.runsReached > 0 ? acc.hullDmgRuns / acc.runsReached : 0,
  }));

  return {
    runs,
    baseSeed,
    profile,
    turretFilter,
    overallWinRate: totalWins / runs,
    avgTideReached: totalTideReached / runs,
    tideSurvivalCurve,
    byTide,
    globalPeakConcurrent,
    byTurret,
    byCard,
    fingerprintHash: hashString(fingerprintParts.join('\n')),
  };
}

function formatPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function formatBatchSummaryMarkdown(summary: BatchSummary, elapsedMs?: number): string {
  const lines: string[] = [];
  lines.push(`## Ashtide Headless Balance Simulation`);
  lines.push('');
  lines.push(
    `- **Runs**: ${summary.runs} | **Seed**: ${summary.baseSeed} | **Profile**: \`${summary.profile}\` | **Turret**: \`${summary.turretFilter}\``,
  );
  lines.push(
    `- **Overall Win Rate**: ${formatPct(summary.overallWinRate)} | **Avg Tide Reached**: ${summary.avgTideReached.toFixed(2)} | **Global Peak Concurrent**: ${summary.globalPeakConcurrent} | **Fingerprint**: \`${summary.fingerprintHash}\`${elapsedMs !== undefined ? ` | **Elapsed**: ${elapsedMs.toFixed(0)}ms` : ''}`,
  );
  lines.push('');
  lines.push('### Per-Turret Breakdown');
  lines.push('');
  lines.push(
    '| Turret | Runs | Win Rate | Avg Tide | Avg Shots | Overheats | Pierce Hits | Close/Falloff | Esc Dmg | Return Hits | Burn Dmg | Ricochet Hits |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const t of summary.byTurret) {
    lines.push(
      `| \`${t.turretId}\` | ${t.runs} | ${formatPct(t.winRate)} | ${t.avgTideReached.toFixed(2)} | ${t.avgShotsFired.toFixed(1)} | ${t.avgOverheats.toFixed(2)} | ${t.avgPierceBonusHits.toFixed(1)} | ${t.avgCloseRangePelletHits.toFixed(0)}/${t.avgFalloffPelletHits.toFixed(0)} | ${t.avgEscalatingPierceBonusDamage.toFixed(0)} | ${t.avgReturnBladeHits.toFixed(1)} | ${t.avgBurnDamage.toFixed(0)} | ${t.avgRicochetHits.toFixed(1)} |`,
    );
  }
  lines.push('');
  lines.push('### Tide 1..20 Clear Curve & Horde Concurrency');
  lines.push('');
  lines.push('| Tide | Clear% | Avg Conc | Avg Peak | Max Peak | Avg Hull Dmg | Dmg% |');
  lines.push('| ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const td of summary.byTide) {
    lines.push(
      `| ${td.tideNumber} | ${formatPct(td.clearRate)} | ${td.avgConcurrent.toFixed(1)} | ${td.avgPeakConcurrent.toFixed(1)} | ${td.maxPeakConcurrent} | ${td.avgHullDmg.toFixed(1)} | ${formatPct(td.hullDmgRate)} |`,
    );
  }
  lines.push('');
  lines.push('### Card Draft & Win Telemetry');
  lines.push('');
  lines.push('| Card ID | Name | Offer Rate | Pick Rate (when offered) | Win Rate (when picked) |');
  lines.push('| --- | --- | ---: | ---: | ---: |');
  for (const c of summary.byCard) {
    lines.push(
      `| \`${c.cardId}\` | ${c.name} | ${formatPct(c.offerRate)} | ${formatPct(c.pickRateWhenOffered)} | ${formatPct(c.winRateWhenPicked)} |`,
    );
  }
  return lines.join('\n');
}

function parseCliArgs(argv: readonly string[]): {
  runs: number;
  seed: number;
  profile: SkillProfile;
  turret: TurretId | 'all';
} {
  let runs = 1000;
  let seed = 20261129;
  let profile: SkillProfile = 'tactical';
  let turret: TurretId | 'all' = 'all';

  for (const arg of argv) {
    if (arg.startsWith('--runs=')) {
      const raw = arg.slice('--runs='.length);
      const val = Number(raw);
      if (raw.length === 0 || !Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --runs value: ${arg}`);
      }
      runs = val;
    } else if (arg.startsWith('--seed=')) {
      const raw = arg.slice('--seed='.length);
      const val = Number(raw);
      if (raw.length === 0 || !Number.isFinite(val)) {
        throw new Error(`Invalid --seed value: ${arg}`);
      }
      seed = Math.trunc(val);
    } else if (arg.startsWith('--profile=')) {
      const val = arg.slice('--profile='.length);
      if (!(SKILL_PROFILES as readonly string[]).includes(val)) {
        throw new Error(`Invalid --profile value: ${val} (expected novice|tactical|ace)`);
      }
      profile = val as SkillProfile;
    } else if (arg.startsWith('--turret=')) {
      const val = arg.slice('--turret='.length);
      if (val !== 'all' && !(TURRET_IDS as readonly string[]).includes(val)) {
        throw new Error(`Invalid --turret value: ${val} (expected all|${TURRET_IDS.join('|')})`);
      }
      turret = val as TurretId | 'all';
    }
  }

  return { runs, seed, profile, turret };
}

async function runCli(): Promise<void> {
  const args = parseCliArgs(getCliArgs());
  const dataModule = await import('../../src/data/index.ts');
  const data: GameDataBundle = {
    turrets: dataModule.TURRETS,
    cards: dataModule.UPGRADE_CARDS,
    ashlings: dataModule.ASHLINGS,
    tides: dataModule.TIDES,
    tunings: dataModule.FIELD_TUNINGS,
    tidebringers: dataModule.TIDEBRINGERS,
  };

  const t0 = performance.now();
  const summary = runBatch({
    data,
    runs: args.runs,
    baseSeed: args.seed,
    profile: args.profile,
    turretFilter: args.turret,
  });
  const elapsedMs = performance.now() - t0;

  console.log(formatBatchSummaryMarkdown(summary, elapsedMs));
}

if (isExecutedDirectly(import.meta.url)) {
  void runCli().catch((err: unknown) => {
    console.error(err);
    setCliExitCode(1);
  });
}
