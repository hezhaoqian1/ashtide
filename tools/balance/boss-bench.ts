/**
 * Deterministic, zero-external-dependency headless Tidebringer encounter benchmark
 * driven by the real src/sim/ simulation engine.
 * Pure erasable TypeScript; executes directly under Node 26+.
 */

import {
  CARD_BY_ID,
  FIELD_TUNING_BY_ID,
  RULE_CARD_DRAFT_TIDES,
  TIDEBRINGERS,
  TIDEBRINGER_BY_ID,
  TURRETS,
  TURRET_BY_ID,
  TURRET_IDS,
} from '../../src/data/index.ts';
import type { TurretDef, TurretId } from '../../src/data/index.ts';
import {
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyFieldTuning,
  applyUpgradeCard,
  computeSurvivalFireRateMult,
  createSimState,
  getActiveTidebringerRuleOverride,
  getDefaultTideConfig,
  getThrottleTierSpec,
  isBossEntering,
  resolveTidebringerPhaseInterruptThresholdRatio,
  stepSim,
  turretDefToSimSpec,
} from '../../src/sim/index.ts';
import type {
  Asher,
  SimInput,
  SimState,
  ThrottleTier,
} from '../../src/sim/index.ts';
import { resolveTidebringerForTide } from '../../src/sim/tide.ts';
import { getCliArgs, isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import { hashString } from './rng.ts';

export const MILESTONE_BOSS_TIDES = [5, 10, 15, 20] as const;
export const BOSS_BENCH_MODES = ['raw', 'scaled'] as const;
export type BossBenchMode = (typeof BOSS_BENCH_MODES)[number];

const DEFAULT_RUNS_PER_PAIR = 12;
const DEFAULT_BASE_SEED = 20261129;
const DEFAULT_MAX_TICKS = 240 * TICK_RATE;
const URGENT_NEAR_WALL_Y = 680;
const IDLE_AIM_Y = 250;
const MORTAR_WALL_MARGIN = 12;
const TETHER_ESCORT_Y_BAND_PX = 40;

const EARLY_TUNING_ORDER: readonly string[] = [
  'tuning-barrel-rifling',
  'tuning-feed-servo',
  'tuning-cooling-fins',
  'tuning-bulkhead-brace',
];

const STANDARD_TUNING_ORDER: readonly string[] = [
  'tuning-barrel-rifling',
  'tuning-feed-servo',
  'tuning-cooling-fins',
  'tuning-slag-coating',
  'tuning-barrel-rifling',
  'tuning-bulkhead-brace',
  'tuning-feed-servo',
  'tuning-cooling-fins',
  'tuning-slag-coating',
  'tuning-barrel-rifling',
  'tuning-feed-servo',
  'tuning-cooling-fins',
  'tuning-slag-coating',
  'tuning-bulkhead-brace',
  'tuning-barrel-rifling',
  'tuning-feed-servo',
  'tuning-cooling-fins',
  'tuning-slag-coating',
  'tuning-barrel-rifling',
  'tuning-feed-servo',
  'tuning-cooling-fins',
];

export interface BossBenchmarkOptions {
  /** Milestone or custom tide numbers to benchmark. Defaults to [5, 10, 15, 20]. */
  readonly tides?: readonly number[];
  /** Number of seeded encounters per (tide, turret) pair. Defaults to 12. */
  readonly runs?: number;
  /** Deterministic base seed. Defaults to 20261129. */
  readonly seed?: number;
  /** Turret filter ('all' or a specific TurretId). Defaults to 'all'. */
  readonly turret?: TurretId | 'all';
  /** Progression scaling mode ('scaled' applies milestone field tunings plus canonical Tide 20 rule cards; 'raw' uses unscaled base turret). Defaults to 'scaled'. */
  readonly mode?: BossBenchMode;
  /** Safety tick cap per encounter (60 ticks/sec). Defaults to 14400 (240s). */
  readonly maxTicks?: number;
}

export interface BossEncounterRunMetrics {
  readonly tideNumber: number;
  readonly turretId: TurretId;
  readonly runIndex: number;
  readonly runSeed: number;
  readonly mode: BossBenchMode;
  readonly appliedTunings: readonly string[];
  readonly appliedRuleCards: readonly string[];
  readonly bossKilled: boolean;
  readonly tideCleared: boolean;
  readonly timedOut: boolean;
  readonly durationSec: number;
  readonly bossTtkSec: number | null;
  readonly hullDamageTaken: number;
  readonly startingMaxHp: number;
  readonly remainingHp: number;
  readonly reachedPhase2: boolean;
  readonly reachedPhase3: boolean;
  readonly peakConcurrentAshers: number;
  readonly tetherBreakSec: number | null;
  readonly barrageCount: number;
  readonly chargeInterruptCount: number;
  /** Optional counterplay tracker: `heat_flare` triggers deflected via cease-fire vent (`counterplayBreak === true`). */
  readonly heatFlareVents?: number;
}

export interface BossTurretAggregate {
  readonly tideNumber: number;
  readonly turretId: TurretId;
  readonly turretName: string;
  readonly runs: number;
  readonly bossKillRate: number;
  readonly tideClearRate: number;
  readonly avgBossTtkSec: number | null;
  readonly avgHullDamageTaken: number;
  readonly phase2ReachRate: number;
  readonly phase3ReachRate: number;
  readonly avgPeakConcurrentAshers: number;
  readonly maxPeakConcurrentAshers: number;
  readonly avgBarrageCount: number;
  readonly avgTetherBreakSec: number | null;
  readonly avgChargeInterruptCount: number;
  /** Optional counterplay tracker: total cease-fire `heat_flare` vent-deflects across aggregated runs. */
  readonly heatFlareVents?: number;
}

export interface BossTideAggregate {
  readonly tideNumber: number;
  readonly tideName: string;
  readonly bossId: string;
  readonly bossName: string;
  readonly isCanonicalTidebringer: boolean;
  readonly tuningLoadout: readonly string[];
  readonly runs: number;
  readonly bossKillRate: number;
  readonly tideClearRate: number;
  readonly avgBossTtkSec: number | null;
  readonly avgHullDamageTaken: number;
  readonly phase2ReachRate: number;
  readonly phase3ReachRate: number;
  readonly avgPeakConcurrentAshers: number;
  readonly maxPeakConcurrentAshers: number;
  readonly avgBarrageCount: number;
  readonly avgTetherBreakSec: number | null;
  readonly avgChargeInterruptCount: number;
  /** Optional counterplay tracker: total cease-fire `heat_flare` vent-deflects across aggregated runs. */
  readonly heatFlareVents?: number;
  readonly byTurret: readonly BossTurretAggregate[];
}

export interface BossBenchmarkReport {
  readonly tides: readonly number[];
  readonly turretFilter: TurretId | 'all';
  readonly runsPerPair: number;
  readonly totalEncounters: number;
  readonly baseSeed: number;
  readonly mode: BossBenchMode;
  readonly registeredTidebringers: readonly string[];
  readonly byTide: readonly BossTideAggregate[];
  readonly byTideAndTurret: readonly BossTurretAggregate[];
  readonly runs: readonly BossEncounterRunMetrics[];
  readonly fingerprintHash: string;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return value === Number.POSITIVE_INFINITY ? max : min;
  }
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function isTurretId(value: string): value is TurretId {
  return (TURRET_IDS as readonly string[]).includes(value);
}

function isBossBenchMode(value: string): value is BossBenchMode {
  return value === 'raw' || value === 'scaled';
}

function normalizeSeedInt(rawSeed: number): number {
  const truncated = Math.trunc(rawSeed);
  return truncated === 0 ? 0 : truncated;
}

function countTuningsBeforeTide(tideNumber: number): number {
  let count = 0;
  for (let cleared = 1; cleared < tideNumber; cleared += 1) {
    if (!RULE_CARD_DRAFT_TIDES.includes(cleared)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Returns the deterministic ordered list of field tuning IDs applied before the given tide
 * under the requested scaling mode (derived directly from RULE_CARD_DRAFT_TIDES:
 * T5=+2, T10=+4, T15=+6, T20=+9).
 */
export function getFieldTuningLoadoutForTide(
  tideNumber: number,
  mode: BossBenchMode,
): readonly string[] {
  if (mode === 'raw' || !Number.isFinite(tideNumber) || tideNumber <= 1) {
    return [];
  }
  const safeTide = Math.trunc(tideNumber);
  const targetCount = countTuningsBeforeTide(safeTide);
  if (targetCount <= 0) {
    return [];
  }

  const order = safeTide <= 5 ? EARLY_TUNING_ORDER : STANDARD_TUNING_ORDER;
  const counts = new Map<string, number>();
  const picks: string[] = [];

  for (let i = 0; i < order.length && picks.length < targetCount; i += 1) {
    const id = order[i]!;
    const def = FIELD_TUNING_BY_ID[id];
    if (def === undefined) {
      continue;
    }
    const minTide = def.minTide ?? 1;
    if (tideNumber < minTide) {
      continue;
    }
    const owned = counts.get(id) ?? 0;
    if (def.maxStacks !== undefined && owned >= def.maxStacks) {
      continue;
    }
    counts.set(id, owned + 1);
    picks.push(id);
  }

  while (picks.length < targetCount) {
    picks.push('tuning-bulkhead-brace');
  }

  return picks;
}

// Per-turret Tide 20 rule-card priority tables drawn from the core 20 cards (non-tide-start combat cards).
// Ensures every turret fills 8 synergistic, non-excluded cards without self-nerfing penalties
// (e.g. ashrain drops -36% direct ricochet-edge for charge-capacitor + gravity-tether; ashlance drops 0.42x trifurcate-prism).
const TIDE20_RULE_CARD_PRIORITY_BY_TURRET: Readonly<Record<TurretId, readonly string[]>> = {
  ridgebreaker: [
    'ballistics-trifurcate-prism',
    'chassis-kill-vent',
    'survival-redline-adrenaline',
    'ballistics-shrapnel-deathburst',
    'ballistics-gravity-tether',
    'survival-ablative-plates',
    'survival-recoil-bulwark',
    'survival-emergency-purge-shield',
    'ballistics-ricochet-edge',
    'survival-reactive-counterbarrage',
    'ballistics-sniper-horizon',
  ],
  ashrain: [
    'chassis-charge-capacitor',
    'chassis-kill-vent',
    'survival-redline-adrenaline',
    'ballistics-shrapnel-deathburst',
    'ballistics-gravity-tether',
    'tide-split-harvest',
    'survival-ablative-plates',
    'survival-emergency-purge-shield',
    'survival-recoil-bulwark',
    'ballistics-sniper-horizon',
    'ballistics-ricochet-edge',
  ],
  cinderlob: [
    'chassis-kill-vent',
    'survival-redline-adrenaline',
    'ballistics-gravity-tether',
    'tide-split-harvest',
    'survival-ablative-plates',
    'survival-recoil-bulwark',
    'survival-emergency-purge-shield',
    'survival-reactive-counterbarrage',
    'chassis-alternating-barrels',
  ],
  mawbore: [
    'chassis-kill-vent',
    'ballistics-ricochet-edge',
    'ballistics-shrapnel-deathburst',
    'chassis-alternating-barrels',
    'survival-ablative-plates',
    'survival-recoil-bulwark',
    'survival-emergency-purge-shield',
    'survival-reactive-counterbarrage',
    'ballistics-gravity-tether',
  ],
  ashlance: [
    'chassis-kill-vent',
    'survival-redline-adrenaline',
    'ballistics-gravity-tether',
    'ballistics-shrapnel-deathburst',
    'tide-split-harvest',
    'survival-ablative-plates',
    'survival-emergency-purge-shield',
    'survival-reactive-counterbarrage',
    'survival-recoil-bulwark',
    'ballistics-sniper-horizon',
  ],
  tidereel: [
    'chassis-kill-vent',
    'survival-redline-adrenaline',
    'ballistics-gravity-tether',
    'ballistics-shrapnel-deathburst',
    'tide-split-harvest',
    'survival-ablative-plates',
    'survival-recoil-bulwark',
    'survival-emergency-purge-shield',
    'chassis-alternating-barrels',
  ],
};

const TIDE20_RULE_CARD_COUNT = 8;

/**
 * Returns the deterministic rule-card loadout for endgame Tide 20 scaled benchmarks.
 * Earlier milestone tides (T5/T10/T15) and non-'scaled' modes return [] to preserve strict
 * baseline compatibility and field-tuning-only comparison semantics.
 */
export function getRuleCardLoadoutForTide(
  tideNumber: number,
  mode: BossBenchMode,
  turretId: TurretId,
): readonly string[] {
  if (mode !== 'scaled' || !Number.isFinite(tideNumber) || Math.trunc(tideNumber) < 20) {
    return [];
  }
  const safeTide = Math.trunc(tideNumber);
  const priority = TIDE20_RULE_CARD_PRIORITY_BY_TURRET[turretId];
  const picks: string[] = [];
  const usedGroups = new Set<string>();
  for (let i = 0; i < priority.length && picks.length < TIDE20_RULE_CARD_COUNT; i += 1) {
    const id = priority[i]!;
    const card = CARD_BY_ID[id];
    if (card === undefined) {
      continue;
    }
    const minTide = card.draftPolicy.minTide ?? 1;
    if (safeTide < minTide) {
      continue;
    }
    if (card.draftPolicy.excludedTurrets?.includes(turretId)) {
      continue;
    }
    const group = card.draftPolicy.exclusiveGroup;
    if (group !== undefined && usedGroups.has(group)) {
      continue;
    }
    if (group !== undefined) {
      usedGroups.add(group);
    }
    picks.push(id);
  }
  return picks;
}

export function deriveEncounterSeed(
  baseSeed: number,
  tideNumber: number,
  turretId: TurretId,
  runIndex: number,
): number {
  const hex = hashString(
    `boss-bench-v1|seed=${Math.trunc(baseSeed)}|tide=${tideNumber}|turret=${turretId}|run=${runIndex}`,
  );
  return parseInt(hex, 16) >>> 0;
}

function isAsherEngageable(state: SimState, asher: Asher): boolean {
  if (
    !Number.isFinite(asher.hp) ||
    asher.hp <= 0 ||
    !Number.isFinite(asher.radius) ||
    asher.radius < 0
  ) {
    return false;
  }
  if (!(asher.y + asher.radius > TOP_ENGAGE_Y)) {
    return false;
  }
  if (asher.isBoss) {
    if (isBossEntering(asher) || (asher.phaseTransitionTicks ?? 0) > 0) {
      return false;
    }
  }
  const specRange = state.turret.spec.range ?? 0;
  if (Number.isFinite(specRange) && specRange > 0) {
    const dist = Math.hypot(asher.x - state.turret.x, asher.y - state.turret.y);
    const delivery = state.turret.spec.delivery;
    const hitAllowance =
      delivery === 'delayed_mortar'
        ? (state.turret.spec.blastRadius ?? 0)
        : delivery === 'returning_blade'
          ? Math.max(state.turret.spec.projectileRadius, state.turret.spec.blastRadius ?? 0)
          : state.turret.spec.projectileRadius;
    const maxReach = specRange + hitAllowance + asher.radius;
    if (!Number.isFinite(dist) || !Number.isFinite(maxReach) || dist > maxReach) {
      return false;
    }
  }
  return true;
}

function compareByClosestToWall(a: Asher, b: Asher): number {
  if (a.y !== b.y) {
    return b.y - a.y;
  }
  return a.id - b.id;
}

function compareTetherEscorts(a: Asher, b: Asher): number {
  const bandA = Math.floor(a.y / TETHER_ESCORT_Y_BAND_PX);
  const bandB = Math.floor(b.y / TETHER_ESCORT_Y_BAND_PX);
  if (bandA !== bandB) {
    return bandB - bandA;
  }
  const durA = a.hp + a.shield;
  const durB = b.hp + b.shield;
  if (durA !== durB) {
    return durA - durB;
  }
  return a.id - b.id;
}

const URGENT_SKITTER_INTERCEPT_Y = 520;
const SKITTER_HEAT_RESERVE_Y = 560;
const SKITTER_URGENCY_LEAD_PX = 120;
const URGENT_ENRAGED_INTERCEPT_Y = 540;
const ENRAGED_URGENCY_LEAD_PX = 100;
const URGENT_BROOD_INTERCEPT_Y = 560;
const BROOD_URGENCY_LEAD_PX = 80;
const MID_BROOD_INTERCEPT_Y = 460;

function isBroodSplitter(a: Asher): boolean {
  return !a.isBoss && (a.kind === 'cinder-brood' || a.splitIntoId === 'cinder-dart');
}

function compareUrgentThreats(a: Asher, b: Asher): number {
  const leadA =
    (!a.isBoss && a.selfDestructOnAttack === true ? SKITTER_URGENCY_LEAD_PX : 0) +
    (!a.isBoss && a.enraged === true ? ENRAGED_URGENCY_LEAD_PX : 0) +
    (isBroodSplitter(a) ? BROOD_URGENCY_LEAD_PX : 0);
  const leadB =
    (!b.isBoss && b.selfDestructOnAttack === true ? SKITTER_URGENCY_LEAD_PX : 0) +
    (!b.isBoss && b.enraged === true ? ENRAGED_URGENCY_LEAD_PX : 0) +
    (isBroodSplitter(b) ? BROOD_URGENCY_LEAD_PX : 0);
  const urgA = a.y + leadA;
  const urgB = b.y + leadB;
  if (urgA !== urgB) {
    return urgB - urgA;
  }
  return a.id - b.id;
}

function compareMidBroods(a: Asher, b: Asher): number {
  if (a.y !== b.y) {
    return b.y - a.y;
  }
  const durA = a.hp + a.shield;
  const durB = b.hp + b.shield;
  if (durA !== durB) {
    return durA - durB;
  }
  return a.id - b.id;
}

function compareSpitters(a: Asher, b: Asher): number {
  const heatA = (a.turretHeatOnHit ?? 0) > 0 ? 1 : 0;
  const heatB = (b.turretHeatOnHit ?? 0) > 0 ? 1 : 0;
  if (heatA !== heatB) {
    return heatB - heatA;
  }
  const durA = a.hp + a.shield;
  const durB = b.hp + b.shield;
  if (durA !== durB) {
    return durA - durB;
  }
  if (a.y !== b.y) {
    return b.y - a.y;
  }
  return a.id - b.id;
}

function compareBulwarkWarders(a: Asher, b: Asher): number {
  const durA = a.hp + a.shield;
  const durB = b.hp + b.shield;
  if (durA !== durB) {
    return durA - durB;
  }
  if (a.y !== b.y) {
    return b.y - a.y;
  }
  return a.id - b.id;
}

const LANCE_COLLINEAR_MIN_Y = 440;
const LANCE_COLLINEAR_MIN_EXTRAS = 2;
const LANCE_COLLINEAR_URGENT_BONUS_PX = 35;

function hasInterruptibleBossTelegraph(boss: Asher): boolean {
  if (boss.telegraphKind !== 'lunge_surge' && boss.telegraphKind !== 'ranged_barrage') {
    return false;
  }
  if (
    boss.chargeInterruptThresholdRatio !== undefined &&
    Number.isFinite(boss.chargeInterruptThresholdRatio) &&
    boss.chargeInterruptThresholdRatio > 0
  ) {
    return true;
  }
  if (
    typeof boss.tidebringerId === 'string' &&
    Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, boss.tidebringerId)
  ) {
    const def = TIDEBRINGER_BY_ID[boss.tidebringerId];
    const phase = def?.phases[Math.max(0, (boss.formIndex ?? 1) - 1)];
    if (phase !== undefined && phase.pressure?.kind === boss.telegraphKind) {
      return (
        phase.chargeInterrupt !== undefined ||
        resolveTidebringerPhaseInterruptThresholdRatio(phase) > 0
      );
    }
  }
  return true;
}

function countCollinearPierceTargets(state: SimState, candidate: Asher): number {
  const maxExtra = Math.max(0, Math.trunc(state.turret.spec.pierce) - 1);
  if (maxExtra <= 0) {
    return 0;
  }
  const tx = state.turret.x;
  const ty = state.turret.y;
  const dx = candidate.x - tx;
  const dy = candidate.y - ty;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < 1e-6) {
    return 0;
  }
  const ux = dx / len;
  const uy = dy / len;
  const projR = state.turret.spec.projectileRadius;
  const maxReachBase = (state.turret.spec.range ?? 980) + projR;
  const ashers = state.ashers;
  let extras = 0;

  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i]!;
    if (other.id === candidate.id || !isAsherEngageable(state, other)) {
      continue;
    }
    const ox = other.x - tx;
    const oy = other.y - ty;
    const proj = ox * ux + oy * uy;
    if (proj <= 0 || proj > maxReachBase + other.radius) {
      continue;
    }
    const perp = ox * uy - oy * ux;
    const hitR = (other.radius + projR) * 0.9;
    if (perp * perp <= hitR * hitR) {
      extras += 1;
      if (extras >= maxExtra) {
        return maxExtra;
      }
    }
  }
  return extras;
}

function computeUrgentScore(a: Asher): number {
  const lead =
    (!a.isBoss && a.selfDestructOnAttack === true ? SKITTER_URGENCY_LEAD_PX : 0) +
    (!a.isBoss && a.enraged === true ? ENRAGED_URGENCY_LEAD_PX : 0) +
    (isBroodSplitter(a) ? BROOD_URGENCY_LEAD_PX : 0);
  return a.y + lead;
}

/**
 * Selects the deterministic tactical target for the current tick:
 *  (1) Boss telegraphing an interruptible `lunge_surge` or `ranged_barrage` (configured threshold > 0)
 *  (2) Alive tethered escorts (`summonerBossId === boss.id`) while `boss.activeTetherCount > 0`
 *  (3) Urgent near-wall enemies (`y > 680`), imminent `#10 flare-skitter` (`y >= 520`),
 *      enraged `#12 kiln-ram` (`y >= 540`), and close `#11 cinder-brood` (`y >= 560`),
 *      then (for `escalating_lance` / `pierce_slug`) dense 3+ collinear pierce columns (`y >= 440`),
 *      then ranged spitters (`#8 scorch-hexer` first), then `#9 ash-warder` Bulwark aura emitters,
 *      then mid-road `#11 cinder-brood` (`y >= 460`) before its `2x` darts split near the wall
 *  (4) Engageable boss, or closest engageable threat if boss is entering/staggered/absent
 */
export function selectBotTarget(state: SimState): Asher | null {
  const ashers = state.ashers;
  const delivery = state.turret.spec.delivery;
  const usesCollinearPierceAim =
    delivery === 'escalating_lance' || delivery === 'pierce_slug';
  let aliveBoss: Asher | null = null;
  let engageableBoss: Asher | null = null;

  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.isBoss && Number.isFinite(a.hp) && a.hp > 0 && Number.isFinite(a.x) && Number.isFinite(a.y)) {
      if (aliveBoss === null || a.y > aliveBoss.y) {
        aliveBoss = a;
      }
      if (isAsherEngageable(state, a)) {
        if (engageableBoss === null || a.y > engageableBoss.y) {
          engageableBoss = a;
        }
      }
    }
  }

  // Priority (1): boss telegraphing an interruptible lunge_surge or ranged_barrage
  if (engageableBoss !== null && hasInterruptibleBossTelegraph(engageableBoss)) {
    return engageableBoss;
  }

  // Priority (2): snap active shield tether escorts
  if (aliveBoss !== null && (aliveBoss.activeTetherCount ?? 0) > 0) {
    let bestEscort: Asher | null = null;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (
        !a.isBoss &&
        a.summonerBossId === aliveBoss.id &&
        Number.isFinite(a.x) &&
        Number.isFinite(a.y) &&
        isAsherEngageable(state, a)
      ) {
        if (bestEscort === null || compareTetherEscorts(a, bestEscort) < 0) {
          bestEscort = a;
        }
      }
    }
    if (bestEscort !== null) {
      return bestEscort;
    }
  }

  // Priority (3): urgent near-wall / imminent #10 / enraged #12 / close #11, then dense pierce columns (ashlance/ridgebreaker),
  // then ranged spitters (#8 first), then #9 Bulwark emitters, then mid-road #11 broods
  let bestUrgent: Asher | null = null;
  let bestUrgentScore = Number.NEGATIVE_INFINITY;
  let bestCollinearStack: Asher | null = null;
  let bestCollinearScore = Number.NEGATIVE_INFINITY;
  let bestBulwarkWarder: Asher | null = null;
  let bestSpitter: Asher | null = null;
  let bestMidBrood: Asher | null = null;
  let closestThreat: Asher | null = null;
  let nonFiniteFallback: Asher | null = null;

  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
      if (nonFiniteFallback === null) {
        nonFiniteFallback = a;
      }
      continue;
    }
    if (closestThreat === null || compareByClosestToWall(a, closestThreat) < 0) {
      closestThreat = a;
    }
    const collinearExtras = usesCollinearPierceAim ? countCollinearPierceTargets(state, a) : 0;
    const isImminentSkitter =
      !a.isBoss && a.selfDestructOnAttack === true && a.y >= URGENT_SKITTER_INTERCEPT_Y;
    const isImminentEnragedRam =
      !a.isBoss && a.enraged === true && a.y >= URGENT_ENRAGED_INTERCEPT_Y;
    const isBrood = isBroodSplitter(a);
    const isCloseBrood = isBrood && a.y >= URGENT_BROOD_INTERCEPT_Y;
    if (a.y > URGENT_NEAR_WALL_Y || isImminentSkitter || isImminentEnragedRam || isCloseBrood) {
      if (usesCollinearPierceAim) {
        const score = computeUrgentScore(a) + collinearExtras * LANCE_COLLINEAR_URGENT_BONUS_PX;
        if (
          bestUrgent === null ||
          score > bestUrgentScore ||
          (score === bestUrgentScore && a.id < bestUrgent.id)
        ) {
          bestUrgent = a;
          bestUrgentScore = score;
        }
      } else if (bestUrgent === null || compareUrgentThreats(a, bestUrgent) < 0) {
        bestUrgent = a;
      }
    }
    if (
      usesCollinearPierceAim &&
      !a.isBoss &&
      collinearExtras >= LANCE_COLLINEAR_MIN_EXTRAS &&
      a.y >= LANCE_COLLINEAR_MIN_Y
    ) {
      const colScore = collinearExtras * 140 + a.y;
      if (
        bestCollinearStack === null ||
        colScore > bestCollinearScore ||
        (colScore === bestCollinearScore && a.id < bestCollinearStack.id)
      ) {
        bestCollinearStack = a;
        bestCollinearScore = colScore;
      }
    }
    if (
      !a.isBoss &&
      a.bulwarkAura !== undefined &&
      a.bulwarkAura.damageReduction > 0
    ) {
      if (bestBulwarkWarder === null || compareBulwarkWarders(a, bestBulwarkWarder) < 0) {
        bestBulwarkWarder = a;
      }
    }
    if (!a.isBoss && a.archetype === 'spitter') {
      if (bestSpitter === null || compareSpitters(a, bestSpitter) < 0) {
        bestSpitter = a;
      }
    }
    if (isBrood && a.y >= MID_BROOD_INTERCEPT_Y) {
      if (bestMidBrood === null || compareMidBroods(a, bestMidBrood) < 0) {
        bestMidBrood = a;
      }
    }
  }

  if (bestUrgent !== null) {
    return bestUrgent;
  }
  if (bestCollinearStack !== null) {
    return bestCollinearStack;
  }
  if (bestSpitter !== null) {
    return bestSpitter;
  }
  if (bestBulwarkWarder !== null) {
    return bestBulwarkWarder;
  }
  if (bestMidBrood !== null) {
    return bestMidBrood;
  }

  // Priority (4): focus engageable boss, or closest threat if boss is entering/staggered/absent
  if (engageableBoss !== null) {
    return engageableBoss;
  }
  return closestThreat ?? nonFiniteFallback;
}

interface BotThermalEval {
  maxHeat: number;
  heat: number;
  heatRatio: number;
  bossTelegraphingHeatFlare: boolean;
  bossFlareHeatAdd: number;
  bossTelegraphingChargeInterrupt: boolean;
  imminentHeatReserve: number;
  hasUrgentWallThreat: boolean;
  coolDownThreshold: number;
  effectiveBaseHeatPerShot: number;
  safeHeatCeiling: number;
  effectiveCoolRate: number;
  tier0GrossHeatPerSec: number;
}

const botThermalEvalScratch: BotThermalEval = {
  maxHeat: 0,
  heat: 0,
  heatRatio: 0,
  bossTelegraphingHeatFlare: false,
  bossFlareHeatAdd: 0,
  bossTelegraphingChargeInterrupt: false,
  imminentHeatReserve: 0,
  hasUrgentWallThreat: false,
  coolDownThreshold: 0.85,
  effectiveBaseHeatPerShot: 0,
  safeHeatCeiling: 0,
  effectiveCoolRate: 0,
  tier0GrossHeatPerSec: 0,
};

const MANUAL_VENT_LOW_BARRIER_HP = 10;

function evaluateBotThermalState(state: SimState): BotThermalEval {
  const out = botThermalEvalScratch;
  const maxHeat = Number.isFinite(state.turret.spec.maxHeat) ? Math.max(0, state.turret.spec.maxHeat) : 0;
  const heat = Number.isFinite(state.turret.heat) ? Math.max(0, state.turret.heat) : 0;
  const heatRatio = maxHeat > 0 ? heat / maxHeat : 0;

  let bossTelegraphingHeatFlare = false;
  let bossFlareHeatAdd = 0;
  let bossTelegraphingChargeInterrupt = false;
  let imminentHeatReserve = 0;
  let hasUrgentWallThreat = false;

  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (!Number.isFinite(a.hp) || a.hp <= 0) {
      continue;
    }
    if (a.isBoss) {
      if (a.telegraphKind === 'heat_flare') {
        bossTelegraphingHeatFlare = true;
        let flareAdd = 16;
        if (
          typeof a.tidebringerId === 'string' &&
          Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, a.tidebringerId)
        ) {
          const def = TIDEBRINGER_BY_ID[a.tidebringerId];
          const phase = def?.phases[Math.max(0, (a.formIndex ?? 1) - 1)];
          if (phase?.pressure?.kind === 'heat_flare' && Number.isFinite(phase.pressure.turretHeatAdd)) {
            flareAdd = Math.max(0, phase.pressure.turretHeatAdd);
          }
        }
        if (flareAdd > bossFlareHeatAdd) {
          bossFlareHeatAdd = flareAdd;
        }
      } else if (Number.isFinite(a.x) && Number.isFinite(a.y) && hasInterruptibleBossTelegraph(a)) {
        bossTelegraphingChargeInterrupt = true;
      }
    } else if (
      a.selfDestructOnAttack === true &&
      Number.isFinite(a.turretHeatOnHit) &&
      a.turretHeatOnHit! > 0 &&
      Number.isFinite(a.y) &&
      a.y >= SKITTER_HEAT_RESERVE_Y
    ) {
      const spike = maxHeat > 0 ? Math.min(maxHeat, a.turretHeatOnHit!) : a.turretHeatOnHit!;
      if (spike > imminentHeatReserve) {
        imminentHeatReserve = spike;
      }
    }

    if (
      !hasUrgentWallThreat &&
      Number.isFinite(a.x) &&
      Number.isFinite(a.y) &&
      isAsherEngageable(state, a) &&
      (a.y > URGENT_NEAR_WALL_Y ||
        (!a.isBoss && a.selfDestructOnAttack === true && a.y >= URGENT_SKITTER_INTERCEPT_Y) ||
        (!a.isBoss && a.enraged === true && a.y >= URGENT_ENRAGED_INTERCEPT_Y))
    ) {
      hasUrgentWallThreat = true;
    }
  }

  // [R23-1] Mirror engine.ts heatPerShot & coolRate multipliers (Law 1 thermal_suppression,
  // Law 3 redline_brinkmanship, field tunings, and missing-HP adrenaline) and reserve active Boss
  // heat_flare turretHeatAdd so single shots never slam into overheat lockout.
  const activeLaw = getActiveTidebringerRuleOverride(state);
  const lawHeatPerShotMult =
    activeLaw?.kind === 'redline_brinkmanship' && Number.isFinite(activeLaw.heatPerShotMultiplier)
      ? clamp(activeLaw.heatPerShotMultiplier, 1, 2.5)
      : 1;
  const lawCoolMult =
    activeLaw?.kind === 'thermal_suppression' && Number.isFinite(activeLaw.coolRateMultiplier)
      ? clamp(activeLaw.coolRateMultiplier, 0.05, 1)
      : 1;
  const safeMaxHp = Number.isFinite(state.maxHp) && state.maxHp > 0 ? state.maxHp : 0;
  const safeHp = Number.isFinite(state.hp) ? clamp(state.hp, 0, safeMaxHp) : safeMaxHp;
  const missingTenPct = safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
  const missingHpHeatRate = Number.isFinite(state.cardMods.missingHpHeatPer10Pct)
    ? clamp(state.cardMods.missingHpHeatPer10Pct, 0, 100)
    : 0;
  const tuningFireRateMult =
    1 +
    (Number.isFinite(state.cardMods.tuningFireRateBonus)
      ? clamp(state.cardMods.tuningFireRateBonus, 0, 100)
      : 0);
  const tuningCoolMult =
    1 +
    (Number.isFinite(state.cardMods.tuningCoolRateBonus)
      ? clamp(state.cardMods.tuningCoolRateBonus, 0, 100)
      : 0);

  const baseHeatPerShot = Number.isFinite(state.turret.spec.heatPerShot)
    ? Math.max(0, state.turret.spec.heatPerShot)
    : 0;
  const effectiveBaseHeatPerShot =
    baseHeatPerShot * lawHeatPerShotMult * (1 + missingTenPct * missingHpHeatRate);
  const externalHeatReserve =
    bossFlareHeatAdd + (bossTelegraphingChargeInterrupt ? 0 : imminentHeatReserve);
  const safeHeatCeiling =
    maxHeat > 0
      ? bossFlareHeatAdd > 0
        ? Math.max(0, maxHeat * 0.97 - externalHeatReserve)
        : Math.max(maxHeat * 0.65, maxHeat * 0.97 - externalHeatReserve)
      : 0;

  const tier0Spec = getThrottleTierSpec(0);
  const baseFireRate = Number.isFinite(state.turret.spec.fireRate)
    ? Math.max(0, state.turret.spec.fireRate)
    : 0;
  const baseCoolRate = Number.isFinite(state.turret.spec.coolRate)
    ? Math.max(0, state.turret.spec.coolRate)
    : 0;
  const tier0FireRate =
    baseFireRate *
    tier0Spec.fireRateMult *
    tuningFireRateMult *
    computeSurvivalFireRateMult(state, missingTenPct);
  const tier0GrossHeatPerSec = tier0FireRate * effectiveBaseHeatPerShot * tier0Spec.heatPerShotMult;
  const effectiveCoolRate = baseCoolRate * tuningCoolMult * lawCoolMult;

  out.maxHeat = maxHeat;
  out.heat = heat;
  out.heatRatio = heatRatio;
  out.bossTelegraphingHeatFlare = bossTelegraphingHeatFlare;
  out.bossFlareHeatAdd = bossFlareHeatAdd;
  out.bossTelegraphingChargeInterrupt = bossTelegraphingChargeInterrupt;
  out.imminentHeatReserve = imminentHeatReserve;
  out.hasUrgentWallThreat = hasUrgentWallThreat;
  out.coolDownThreshold = bossTelegraphingChargeInterrupt ? 0.9 : 0.85;
  out.effectiveBaseHeatPerShot = effectiveBaseHeatPerShot;
  out.safeHeatCeiling = safeHeatCeiling;
  out.effectiveCoolRate = effectiveCoolRate;
  out.tier0GrossHeatPerSec = tier0GrossHeatPerSec;
  return out;
}

/**
 * Computes the deterministic throttle tier to surf the 70%–90% Redline zone:
 * - Preemptively drop to tier 0 if any alive boss is telegraphing `heat_flare` and `heatRatio > 0.65`.
 * - Reserves thermal headroom against approaching `#10 flare-skitter` (`+10` heat self-destruct).
 * - `heatRatio >= 0.85` -> tier 0
 * - `heatRatio >= 0.72` -> tier 2 (< 0.78) or tier 1 (>= 0.78)
 * - `heatRatio < 0.72`  -> tier 3
 * Applies a single-shot overheat guard so high heat-per-shot weapons land inside Redline
 * instead of jumping over 100% on a single trigger pull.
 */
function chooseBotThrottleTierFromThermal(thermal: BotThermalEval): ThrottleTier {
  const {
    maxHeat,
    heat,
    heatRatio,
    bossTelegraphingHeatFlare,
    bossFlareHeatAdd,
    bossTelegraphingChargeInterrupt,
    imminentHeatReserve,
    coolDownThreshold,
    effectiveBaseHeatPerShot,
    safeHeatCeiling,
  } = thermal;

  if (
    bossTelegraphingHeatFlare &&
    (heatRatio > 0.65 || (maxHeat > 0 && heat + bossFlareHeatAdd >= maxHeat * 0.92))
  ) {
    return 0;
  }
  if (
    !bossTelegraphingChargeInterrupt &&
    imminentHeatReserve > 0 &&
    maxHeat > 0 &&
    heat + imminentHeatReserve >= maxHeat * 0.92
  ) {
    return 0;
  }
  if (heatRatio >= coolDownThreshold) {
    return 0;
  }

  let tier: ThrottleTier;
  if (bossTelegraphingChargeInterrupt) {
    tier = heatRatio < 0.78 ? 3 : 2;
  } else if (heatRatio < 0.72) {
    tier = 3;
  } else if (heatRatio < 0.78) {
    tier = 2;
  } else {
    tier = 1;
  }

  if (maxHeat > 0 && effectiveBaseHeatPerShot > 0) {
    while (tier > 0) {
      const nextHeat = heat + effectiveBaseHeatPerShot * getThrottleTierSpec(tier).heatPerShotMult;
      if (nextHeat < safeHeatCeiling) {
        break;
      }
      tier = (tier - 1) as ThrottleTier;
    }
  }

  return tier;
}

export function chooseBotThrottleTier(state: SimState): ThrottleTier {
  return chooseBotThrottleTierFromThermal(evaluateBotThermalState(state));
}

function shouldBotHoldFireFromThermal(
  state: SimState,
  tier: ThrottleTier,
  thermal: BotThermalEval,
): boolean {
  if (state.turret.overheated) {
    return false;
  }

  const {
    maxHeat,
    heat,
    heatRatio,
    bossTelegraphingHeatFlare,
    bossFlareHeatAdd,
    bossTelegraphingChargeInterrupt,
    hasUrgentWallThreat,
    coolDownThreshold,
    effectiveBaseHeatPerShot,
    safeHeatCeiling,
    effectiveCoolRate,
    tier0GrossHeatPerSec,
  } = thermal;

  // [R26-S2] Hard single-shot overheat guard: release fire when even the selected tier
  // (including Tier 0) would push heat onto/past safeHeatCeiling or maxHeat.
  if (maxHeat > 0 && effectiveBaseHeatPerShot > 0) {
    const nextHeat = heat + effectiveBaseHeatPerShot * getThrottleTierSpec(tier).heatPerShotMult;
    if (nextHeat >= safeHeatCeiling || nextHeat >= maxHeat) {
      return false;
    }
  }

  // [R26-S2] Preemptive Boss heat_flare cooling: stop firing to cool at full passive rate.
  if (
    bossTelegraphingHeatFlare &&
    (heatRatio > 0.65 || (maxHeat > 0 && heat + bossFlareHeatAdd >= maxHeat * 0.92))
  ) {
    return false;
  }

  // [R26-S2] High-heat cooldown guard: when cooling down from >= 85% (90% on interrupt)
  // and Tier 0 firing would match or exceed passive cooling (e.g. T20 Law 1 0.82x cooling,
  // Law 3 1.18x heat, or missing-HP adrenaline), release fire so heat actually drops.
  if (
    tier === 0 &&
    heatRatio >= coolDownThreshold &&
    tier0GrossHeatPerSec > 0 &&
    tier0GrossHeatPerSec >= effectiveCoolRate - 1e-6
  ) {
    return false;
  }

  // [R26-S3] Manual Vent Barrier (`survival-emergency-purge-shield`) cash-in:
  // when armed with low barrier HP (< 10) and no Boss interrupt or urgent wall threat,
  // hold fire off until heat reaches ventBarrierCoolTargetHeat and grants +20 barrier.
  const cm = state.cardMods;
  const canGrantVentBarrier =
    cm.hasManualVentBarrier &&
    cm.ventBarrierArmed &&
    maxHeat > 0 &&
    effectiveCoolRate > 0 &&
    cm.ventBarrierGrant > 0 &&
    cm.ventBarrierMax > 0 &&
    cm.ventBarrierHp < Math.min(MANUAL_VENT_LOW_BARRIER_HP, cm.ventBarrierMax) &&
    (cm.ventBarrierMaxGrantsPerTide <= 0 ||
      cm.ventBarrierGrantsInTide < cm.ventBarrierMaxGrantsPerTide);
  if (canGrantVentBarrier && !bossTelegraphingChargeInterrupt && !hasUrgentWallThreat) {
    return false;
  }

  return true;
}

/**
 * Decides whether the bot should hold fire (`true`) or release the trigger (`false`)
 * to prevent self-overheat lockouts (R26-S2) and to cash in armed Manual Vent Barrier
 * shields from `survival-emergency-purge-shield` (R26-S3).
 */
export function shouldBotHoldFire(state: SimState, tier: ThrottleTier): boolean {
  if (state.turret.overheated) {
    return false;
  }
  return shouldBotHoldFireFromThermal(state, tier, evaluateBotThermalState(state));
}

export function chooseBotInput(state: SimState): SimInput {
  const target = selectBotTarget(state);

  if (target === null) {
    return {
      aimX: TURRET_X,
      aimY: IDLE_AIM_Y,
      holdFire: false,
      throttleTier: 0,
    };
  }

  const thermal = evaluateBotThermalState(state);
  const throttleTier = chooseBotThrottleTierFromThermal(thermal);
  const holdFire = shouldBotHoldFireFromThermal(state, throttleTier, thermal);

  let aimX = Number.isFinite(target.x) ? target.x : TURRET_X;
  let aimY = Number.isFinite(target.y) ? target.y : IDLE_AIM_Y;
  if (state.turret.spec.delivery === 'delayed_mortar') {
    const rawFuse = state.turret.spec.fuseSec;
    const fuseSec = rawFuse !== undefined && Number.isFinite(rawFuse) && rawFuse >= 0 ? rawFuse : 0.5;
    const maxMortarY = Math.max(TOP_ENGAGE_Y, state.world.defenseLineY - MORTAR_WALL_MARGIN);
    const vx = Number.isFinite(target.vx) ? target.vx : 0;
    const vy = Number.isFinite(target.vy) ? target.vy : 0;
    const leadX = aimX + vx * fuseSec;
    const leadY = aimY + vy * fuseSec;
    aimX = clamp(Number.isFinite(leadX) ? leadX : aimX, state.world.roadLeft, state.world.roadRight);
    aimY = clamp(Number.isFinite(leadY) ? leadY : aimY, TOP_ENGAGE_Y, maxMortarY);
  }

  return {
    aimX,
    aimY,
    holdFire,
    throttleTier,
  };
}

export function runSingleBossEncounter(
  tideNumber: number,
  turretDef: TurretDef,
  runIndex: number,
  baseSeed: number,
  mode: BossBenchMode,
  maxTicks = DEFAULT_MAX_TICKS,
): BossEncounterRunMetrics {
  if (!Number.isInteger(tideNumber) || tideNumber < 1 || tideNumber > 1000) {
    throw new RangeError(
      `runSingleBossEncounter: tideNumber must be an integer in [1, 1000], got ${tideNumber}`,
    );
  }
  if (!Number.isInteger(runIndex) || runIndex < 0) {
    throw new RangeError(
      `runSingleBossEncounter: runIndex must be an integer >= 0, got ${runIndex}`,
    );
  }
  if (!Number.isFinite(baseSeed)) {
    throw new RangeError(
      `runSingleBossEncounter: baseSeed must be finite, got ${baseSeed}`,
    );
  }
  if (!isBossBenchMode(mode)) {
    throw new RangeError(
      `runSingleBossEncounter: invalid mode "${String(mode)}"`,
    );
  }
  if (!Number.isInteger(maxTicks) || maxTicks < 1) {
    throw new RangeError(
      `runSingleBossEncounter: maxTicks must be an integer >= 1, got ${maxTicks}`,
    );
  }

  const safeSeed = normalizeSeedInt(baseSeed);
  const runSeed = deriveEncounterSeed(safeSeed, tideNumber, turretDef.id, runIndex);
  const turretSpec = turretDefToSimSpec(turretDef);

  const state = createSimState(runSeed, {
    turretSpec,
    maxHp: turretDef.hull.maxHp,
    baseArmorShred: turretDef.stats.armorShred,
    totalTides: 1,
    enableUpgrades: false,
    tideProvider: () => getDefaultTideConfig(tideNumber),
  });

  const tuningLoadout = getFieldTuningLoadoutForTide(tideNumber, mode);
  const appliedTunings: string[] = [];
  for (let i = 0; i < tuningLoadout.length; i += 1) {
    const tuningId = tuningLoadout[i]!;
    if (applyFieldTuning(state, tuningId)) {
      appliedTunings.push(tuningId);
    }
  }

  const cardLoadout = getRuleCardLoadoutForTide(tideNumber, mode, turretDef.id);
  const appliedRuleCards: string[] = [];
  for (let i = 0; i < cardLoadout.length; i += 1) {
    const cardId = cardLoadout[i]!;
    if (applyUpgradeCard(state, cardId)) {
      appliedRuleCards.push(cardId);
    }
  }

  const startingMaxHp = state.maxHp;

  let bossSpawnTick: number | null = null;
  let bossKilled = false;
  let bossTtkSec: number | null = null;
  let reachedPhase2 = false;
  let reachedPhase3 = false;
  let peakConcurrentAshers = 0;
  let firstTetherActiveTick: number | null = null;
  let tetherBreakSec: number | null = null;
  let barrageCount = 0;
  let chargeInterruptCount = 0;
  let heatFlareVents = 0;

  for (let t = 0; t < maxTicks && state.phase === 'combat'; t += 1) {
    const input = chooseBotInput(state);
    const events = stepSim(state, input);

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      if (ev.type === 'boss_spawn') {
        if (bossSpawnTick === null) {
          bossSpawnTick = ev.tick;
        }
      } else if (ev.type === 'kill') {
        if (ev.isBoss && !bossKilled) {
          bossKilled = true;
          bossTtkSec =
            bossSpawnTick !== null ? (ev.tick - bossSpawnTick) / TICK_RATE : null;
        }
      } else if (ev.type === 'boss_phase_change') {
        if (ev.toForm >= 2) {
          reachedPhase2 = true;
        }
        if (ev.toForm >= 3) {
          reachedPhase3 = true;
        }
      } else if (ev.type === 'boss_ability') {
        if (ev.phase === 'trigger') {
          if (ev.abilityKind === 'ranged_barrage') {
            barrageCount += 1;
          } else if (ev.abilityKind === 'charge_interrupt') {
            chargeInterruptCount += 1;
          } else if (ev.abilityKind === 'heat_flare' && ev.counterplayBreak === true) {
            heatFlareVents += 1;
          } else if (ev.abilityKind === 'summon' && ev.value > 0) {
            if (firstTetherActiveTick === null) {
              for (let aIdx = 0; aIdx < state.ashers.length; aIdx += 1) {
                const asher = state.ashers[aIdx]!;
                if (
                  asher.id === ev.targetId &&
                  asher.isBoss &&
                  (asher.shieldTetherReduction ?? 0) > 0
                ) {
                  firstTetherActiveTick = ev.tick;
                  break;
                }
              }
            }
          } else if (ev.abilityKind === 'shield_tether') {
            if (ev.value === 0 && tetherBreakSec === null) {
              let phaseUnlinkedThisTick = false;
              for (let j = 0; j < events.length; j += 1) {
                const other = events[j]!;
                if (
                  other.type === 'boss_phase_change' &&
                  other.targetId === ev.targetId &&
                  other.tick === ev.tick
                ) {
                  phaseUnlinkedThisTick = true;
                  break;
                }
              }
              if (!phaseUnlinkedThisTick) {
                const startTick = firstTetherActiveTick ?? ev.tick;
                tetherBreakSec = (ev.tick - startTick) / TICK_RATE;
              }
            } else if (ev.value > 0 && firstTetherActiveTick === null) {
              firstTetherActiveTick = ev.tick;
            }
          }
        }
      }
    }

    let aliveCount = 0;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const asher = state.ashers[i]!;
      if (asher.hp > 0) {
        aliveCount += 1;
        if (
          firstTetherActiveTick === null &&
          asher.isBoss &&
          (asher.activeTetherCount ?? 0) > 0
        ) {
          firstTetherActiveTick = state.tick;
        }
      }
    }
    if (aliveCount > peakConcurrentAshers) {
      peakConcurrentAshers = aliveCount;
    }
  }

  const tideCleared = state.phase === 'victory';
  const timedOut = state.phase === 'combat';
  const remainingHp = Math.max(0, state.hp);
  const hullDamageTaken = Math.max(0, startingMaxHp - remainingHp);

  return {
    tideNumber,
    turretId: turretDef.id,
    runIndex,
    runSeed,
    mode,
    appliedTunings,
    appliedRuleCards,
    bossKilled,
    tideCleared,
    timedOut,
    durationSec: state.tick / TICK_RATE,
    bossTtkSec,
    hullDamageTaken,
    startingMaxHp,
    remainingHp,
    reachedPhase2,
    reachedPhase3,
    peakConcurrentAshers,
    tetherBreakSec,
    barrageCount,
    chargeInterruptCount,
    heatFlareVents,
  };
}

function aggregateMetrics(
  entries: readonly BossEncounterRunMetrics[],
): {
  readonly runs: number;
  readonly bossKillRate: number;
  readonly tideClearRate: number;
  readonly avgBossTtkSec: number | null;
  readonly avgHullDamageTaken: number;
  readonly phase2ReachRate: number;
  readonly phase3ReachRate: number;
  readonly avgPeakConcurrentAshers: number;
  readonly maxPeakConcurrentAshers: number;
  readonly avgBarrageCount: number;
  readonly avgTetherBreakSec: number | null;
  readonly avgChargeInterruptCount: number;
  readonly heatFlareVents: number;
} {
  const count = entries.length;
  if (count === 0) {
    return {
      runs: 0,
      bossKillRate: 0,
      tideClearRate: 0,
      avgBossTtkSec: null,
      avgHullDamageTaken: 0,
      phase2ReachRate: 0,
      phase3ReachRate: 0,
      avgPeakConcurrentAshers: 0,
      maxPeakConcurrentAshers: 0,
      avgBarrageCount: 0,
      avgTetherBreakSec: null,
      avgChargeInterruptCount: 0,
      heatFlareVents: 0,
    };
  }

  let bossKills = 0;
  let tideClears = 0;
  let ttkSum = 0;
  let ttkCount = 0;
  let hullDmgSum = 0;
  let p2Count = 0;
  let p3Count = 0;
  let peakSum = 0;
  let peakMax = 0;
  let barrageSum = 0;
  let tetherSum = 0;
  let tetherCount = 0;
  let interruptSum = 0;
  let heatFlareVentSum = 0;

  for (let i = 0; i < count; i += 1) {
    const r = entries[i]!;
    if (r.bossKilled) {
      bossKills += 1;
    }
    if (r.tideCleared) {
      tideClears += 1;
    }
    if (r.bossTtkSec !== null) {
      ttkSum += r.bossTtkSec;
      ttkCount += 1;
    }
    hullDmgSum += r.hullDamageTaken;
    if (r.reachedPhase2) {
      p2Count += 1;
    }
    if (r.reachedPhase3) {
      p3Count += 1;
    }
    peakSum += r.peakConcurrentAshers;
    if (r.peakConcurrentAshers > peakMax) {
      peakMax = r.peakConcurrentAshers;
    }
    barrageSum += r.barrageCount;
    if (r.tetherBreakSec !== null) {
      tetherSum += r.tetherBreakSec;
      tetherCount += 1;
    }
    interruptSum += r.chargeInterruptCount;
    heatFlareVentSum += r.heatFlareVents ?? 0;
  }

  return {
    runs: count,
    bossKillRate: bossKills / count,
    tideClearRate: tideClears / count,
    avgBossTtkSec: ttkCount > 0 ? ttkSum / ttkCount : null,
    avgHullDamageTaken: hullDmgSum / count,
    phase2ReachRate: p2Count / count,
    phase3ReachRate: p3Count / count,
    avgPeakConcurrentAshers: peakSum / count,
    maxPeakConcurrentAshers: peakMax,
    avgBarrageCount: barrageSum / count,
    avgTetherBreakSec: tetherCount > 0 ? tetherSum / tetherCount : null,
    avgChargeInterruptCount: interruptSum / count,
    heatFlareVents: heatFlareVentSum,
  };
}

export function runBossBenchmark(
  options: BossBenchmarkOptions = {},
): BossBenchmarkReport {
  const rawTides = options.tides ?? MILESTONE_BOSS_TIDES;
  if (rawTides.length === 0) {
    throw new RangeError('runBossBenchmark: tides must contain at least one tide number');
  }
  const tides: number[] = [];
  const seenTides = new Set<number>();
  for (let i = 0; i < rawTides.length; i += 1) {
    const t = rawTides[i]!;
    if (!Number.isInteger(t) || t < 1 || t > 1000) {
      throw new RangeError(
        `runBossBenchmark: tide number must be an integer in [1, 1000], got ${t}`,
      );
    }
    if (!seenTides.has(t)) {
      seenTides.add(t);
      tides.push(t);
    }
  }

  const runsPerPair = options.runs ?? DEFAULT_RUNS_PER_PAIR;
  if (!Number.isInteger(runsPerPair) || runsPerPair < 1) {
    throw new RangeError(
      `runBossBenchmark: runs must be an integer >= 1, got ${runsPerPair}`,
    );
  }

  const rawSeed = options.seed ?? DEFAULT_BASE_SEED;
  if (!Number.isFinite(rawSeed)) {
    throw new RangeError(`runBossBenchmark: seed must be finite, got ${rawSeed}`);
  }
  const baseSeed = normalizeSeedInt(rawSeed);

  const turretFilter: TurretId | 'all' = options.turret ?? 'all';
  if (turretFilter !== 'all' && !isTurretId(turretFilter)) {
    throw new RangeError(`runBossBenchmark: unknown turret "${String(turretFilter)}"`);
  }

  const mode: BossBenchMode = options.mode ?? 'scaled';
  if (!isBossBenchMode(mode)) {
    throw new RangeError(`runBossBenchmark: invalid mode "${String(mode)}"`);
  }

  const maxTicks = options.maxTicks ?? DEFAULT_MAX_TICKS;
  if (!Number.isInteger(maxTicks) || maxTicks < 1) {
    throw new RangeError(
      `runBossBenchmark: maxTicks must be an integer >= 1, got ${maxTicks}`,
    );
  }

  const turrets: readonly TurretDef[] =
    turretFilter === 'all' ? TURRETS : [TURRET_BY_ID[turretFilter]];

  const allRuns: BossEncounterRunMetrics[] = [];
  const byTide: BossTideAggregate[] = [];
  const byTideAndTurret: BossTurretAggregate[] = [];
  const fingerprintParts: string[] = [
    `boss-bench-v1|tides=${tides.join(',')}|runs=${runsPerPair}|seed=${baseSeed}|turret=${turretFilter}|mode=${mode}|maxTicks=${maxTicks}`,
  ];

  for (let ti = 0; ti < tides.length; ti += 1) {
    const tideNumber = tides[ti]!;
    const tideConfig = getDefaultTideConfig(tideNumber);
    // [Commit 6D / R47-5] Mirror src/sim/tide.ts:849 so Endless T25+ Boss tides resolve canonical Tidebringers instead of fallback wardens
    const tidebringerDef = resolveTidebringerForTide(tideNumber);
    const bossGroup = tideConfig.groups.find((g) => g.spec.isBoss);
    const bossId = tidebringerDef?.id ?? bossGroup?.spec.id ?? 'none';
    const bossName = tidebringerDef?.name ?? bossGroup?.spec.name ?? '无执潮者';
    const tuningLoadout = getFieldTuningLoadoutForTide(tideNumber, mode);

    const tideRuns: BossEncounterRunMetrics[] = [];
    const tideTurretAggs: BossTurretAggregate[] = [];

    for (let wi = 0; wi < turrets.length; wi += 1) {
      const turretDef = turrets[wi]!;
      const pairRuns: BossEncounterRunMetrics[] = [];

      for (let runIndex = 0; runIndex < runsPerPair; runIndex += 1) {
        const metrics = runSingleBossEncounter(
          tideNumber,
          turretDef,
          runIndex,
          baseSeed,
          mode,
          maxTicks,
        );
        pairRuns.push(metrics);
        tideRuns.push(metrics);
        allRuns.push(metrics);
        fingerprintParts.push(
          `${tideNumber}:${turretDef.id}:${runIndex}:${metrics.bossKilled ? 1 : 0}:${metrics.tideCleared ? 1 : 0}:${metrics.timedOut ? 1 : 0}:${metrics.durationSec.toFixed(3)}:${metrics.remainingHp.toFixed(2)}:${metrics.bossTtkSec?.toFixed(3) ?? 'n'}:${metrics.hullDamageTaken.toFixed(2)}:${metrics.reachedPhase2 ? 1 : 0}${metrics.reachedPhase3 ? 1 : 0}:${metrics.peakConcurrentAshers}:${metrics.barrageCount}:${metrics.tetherBreakSec?.toFixed(3) ?? 'n'}:${metrics.chargeInterruptCount}`,
        );
      }

      const agg = aggregateMetrics(pairRuns);
      const turretAgg: BossTurretAggregate = {
        tideNumber,
        turretId: turretDef.id,
        turretName: turretDef.name,
        ...agg,
      };
      tideTurretAggs.push(turretAgg);
      byTideAndTurret.push(turretAgg);
    }

    const tideAgg = aggregateMetrics(tideRuns);
    byTide.push({
      tideNumber,
      tideName: tideConfig.name,
      bossId,
      bossName,
      isCanonicalTidebringer: tidebringerDef !== undefined,
      tuningLoadout,
      ...tideAgg,
      byTurret: tideTurretAggs,
    });
  }

  return {
    tides,
    turretFilter,
    runsPerPair,
    totalEncounters: allRuns.length,
    baseSeed,
    mode,
    registeredTidebringers: TIDEBRINGERS.map((b) => `T${b.tideNumber}:${b.id}`),
    byTide,
    byTideAndTurret,
    runs: allRuns,
    fingerprintHash: hashString(fingerprintParts.join('|')),
  };
}

function fmtPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function fmtOptSec(value: number | null): string {
  return value !== null ? `${value.toFixed(2)}s` : '—';
}

function fmtTuningSummary(loadout: readonly string[]): string {
  if (loadout.length === 0) {
    return 'none (raw)';
  }
  const counts = new Map<string, number>();
  for (let i = 0; i < loadout.length; i += 1) {
    const id = loadout[i]!;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const [id, count] of counts.entries()) {
    const shortName = id.startsWith('tuning-') ? id.slice('tuning-'.length) : id;
    parts.push(count > 1 ? `${shortName}×${count}` : shortName);
  }
  return `+${loadout.length} (${parts.join(', ')})`;
}

export function formatBossBenchmarkMarkdown(
  report: BossBenchmarkReport,
  elapsedMs?: number,
): string {
  const lines: string[] = [];
  lines.push('## Ashtide Headless Tidebringer Benchmark');
  lines.push('');
  lines.push(
    `- **Mode**: \`${report.mode}\` | **Tides**: ${report.tides.map((t) => `T${t}`).join(', ')} | **Turret**: \`${report.turretFilter}\` | **Runs/Pair**: ${report.runsPerPair} (Total: ${report.totalEncounters})`,
  );
  lines.push(
    `- **Seed**: ${report.baseSeed} | **Fingerprint**: \`${report.fingerprintHash}\`${elapsedMs !== undefined ? ` | **Elapsed**: ${elapsedMs.toFixed(0)}ms` : ''}`,
  );
  lines.push(
    `- **Registered Tidebringers**: ${report.registeredTidebringers.length > 0 ? report.registeredTidebringers.map((s) => `\`${s}\``).join(', ') : 'none'}`,
  );
  lines.push(
    `- **Scaling Loadouts** (\`applyFieldTuning\`): ${report.byTide.map((t) => `T${t.tideNumber}=${fmtTuningSummary(t.tuningLoadout)}`).join(' | ')}`,
  );
  const ruleCardSummaries: string[] = [];
  for (let i = 0; i < report.byTide.length; i += 1) {
    const tideNum = report.byTide[i]!.tideNumber;
    const perTurret = new Map<string, number>();
    for (let r = 0; r < report.runs.length; r += 1) {
      const run = report.runs[r]!;
      if (run.tideNumber === tideNum && run.appliedRuleCards.length > 0 && !perTurret.has(run.turretId)) {
        perTurret.set(run.turretId, run.appliedRuleCards.length);
      }
    }
    if (perTurret.size > 0) {
      const counts = [...perTurret.values()];
      const allSame = counts.every((c) => c === counts[0]);
      const countSummary = allSame ? `+${counts[0]} rule cards/turret` : `${counts.join('/')} rule cards`;
      ruleCardSummaries.push(`T${tideNum}=${countSummary}`);
    }
  }
  if (ruleCardSummaries.length > 0) {
    lines.push(
      `- **Rule Card Loadouts** (\`applyUpgradeCard\`): ${ruleCardSummaries.join(' | ')}`,
    );
  }
  const totalHeatFlareVents = report.byTide.reduce(
    (sum, t) => sum + (t.heatFlareVents ?? 0),
    0,
  );
  if (totalHeatFlareVents > 0) {
    lines.push(
      `- **Heat-Flare Vents** (\`counterplayBreak\`): ${totalHeatFlareVents} (${report.byTide.map((t) => `T${t.tideNumber}=${t.heatFlareVents ?? 0}`).join(' | ')})`,
    );
  }
  lines.push('');

  lines.push('### Per-Tide Aggregate');
  lines.push('');
  lines.push(
    '| Tide | Boss | Kill Rate | Tide Clear | Avg Boss TTK | Avg Hull Dmg | P2 / P3 Reach | Peak Conc (Avg/Max) | Avg Barrages | Tether Break | Avg Interrupts |',
  );
  lines.push(
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (let i = 0; i < report.byTide.length; i += 1) {
    const t = report.byTide[i]!;
    const bossLabel =
      t.isCanonicalTidebringer || t.bossId === 'none'
        ? `${t.bossName} (\`${t.bossId}\`)`
        : `${t.bossName} (\`${t.bossId}\`*)`;
    lines.push(
      `| T${t.tideNumber} | ${bossLabel} | ${fmtPct(t.bossKillRate)} | ${fmtPct(t.tideClearRate)} | ${fmtOptSec(t.avgBossTtkSec)} | ${t.avgHullDamageTaken.toFixed(1)} | ${fmtPct(t.phase2ReachRate)} / ${fmtPct(t.phase3ReachRate)} | ${t.avgPeakConcurrentAshers.toFixed(1)} / ${t.maxPeakConcurrentAshers} | ${t.avgBarrageCount.toFixed(2)} | ${fmtOptSec(t.avgTetherBreakSec)} | ${t.avgChargeInterruptCount.toFixed(2)} |`,
    );
  }

  lines.push('');
  lines.push('### Tide × Turret Breakdown');
  lines.push('');
  lines.push(
    '| Tide | Turret | Kill Rate | Tide Clear | Avg Boss TTK | Avg Hull Dmg | P2 / P3 Reach | Peak Conc (Avg/Max) | Avg Barrages | Tether Break | Avg Interrupts |',
  );
  lines.push(
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (let i = 0; i < report.byTideAndTurret.length; i += 1) {
    const row = report.byTideAndTurret[i]!;
    lines.push(
      `| T${row.tideNumber} | \`${row.turretId}\` (${row.turretName}) | ${fmtPct(row.bossKillRate)} | ${fmtPct(row.tideClearRate)} | ${fmtOptSec(row.avgBossTtkSec)} | ${row.avgHullDamageTaken.toFixed(1)} | ${fmtPct(row.phase2ReachRate)} / ${fmtPct(row.phase3ReachRate)} | ${row.avgPeakConcurrentAshers.toFixed(1)} / ${row.maxPeakConcurrentAshers} | ${row.avgBarrageCount.toFixed(2)} | ${fmtOptSec(row.avgTetherBreakSec)} | ${row.avgChargeInterruptCount.toFixed(2)} |`,
    );
  }

  if (report.byTide.some((t) => !t.isCanonicalTidebringer && t.bossId !== 'none')) {
    lines.push('');
    lines.push(
      '_Note: `*` indicates a fallback warden (not yet registered in `resolveTidebringerForTide`)._',
    );
  }

  return lines.join('\n');
}

export function parseBossBenchCliArgs(argv: readonly string[]): BossBenchmarkOptions {
  let tides: readonly number[] | undefined;
  let runs: number | undefined;
  let seed: number | undefined;
  let turret: TurretId | 'all' | undefined;
  let mode: BossBenchMode | undefined;
  let maxTicks: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith('--tide=')) {
      const raw = arg.slice('--tide='.length).trim();
      if (raw === 'all') {
        tides = MILESTONE_BOSS_TIDES;
      } else {
        if (raw.length === 0) {
          throw new Error(`Invalid --tide value: ${arg}`);
        }
        const parts = raw.split(',');
        const parsed: number[] = [];
        for (let p = 0; p < parts.length; p += 1) {
          const piece = parts[p]!.trim();
          const val = Number(piece);
          if (piece.length === 0 || !Number.isInteger(val) || val < 1 || val > 1000) {
            throw new Error(`Invalid --tide value: ${arg}`);
          }
          parsed.push(val);
        }
        tides = parsed;
      }
    } else if (arg.startsWith('--runs=')) {
      const raw = arg.slice('--runs='.length).trim();
      const val = Number(raw);
      if (raw.length === 0 || !Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --runs value: ${arg}`);
      }
      runs = val;
    } else if (arg.startsWith('--seed=')) {
      const raw = arg.slice('--seed='.length).trim();
      const val = Number(raw);
      if (raw.length === 0 || !Number.isFinite(val)) {
        throw new Error(`Invalid --seed value: ${arg}`);
      }
      seed = normalizeSeedInt(val);
    } else if (arg.startsWith('--turret=')) {
      const raw = arg.slice('--turret='.length).trim();
      if (raw === 'all') {
        turret = 'all';
      } else if (isTurretId(raw)) {
        turret = raw;
      } else {
        throw new Error(
          `Invalid --turret value: ${arg} (expected "all" or one of ${TURRET_IDS.join(', ')})`,
        );
      }
    } else if (arg.startsWith('--mode=')) {
      const raw = arg.slice('--mode='.length).trim();
      if (!isBossBenchMode(raw)) {
        throw new Error(`Invalid --mode value: ${arg} (expected "raw" or "scaled")`);
      }
      mode = raw;
    } else if (arg.startsWith('--max-ticks=')) {
      const raw = arg.slice('--max-ticks='.length).trim();
      const val = Number(raw);
      if (raw.length === 0 || !Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --max-ticks value: ${arg}`);
      }
      maxTicks = val;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    ...(tides !== undefined ? { tides } : {}),
    ...(runs !== undefined ? { runs } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(turret !== undefined ? { turret } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(maxTicks !== undefined ? { maxTicks } : {}),
  };
}

function runCli(): void {
  const options = parseBossBenchCliArgs(getCliArgs());
  const t0 = performance.now();
  const report = runBossBenchmark(options);
  const elapsedMs = performance.now() - t0;
  console.log(formatBossBenchmarkMarkdown(report, elapsedMs));
}

if (isExecutedDirectly(import.meta.url)) {
  try {
    runCli();
  } catch (err: unknown) {
    console.error(err);
    setCliExitCode(1);
  }
}
