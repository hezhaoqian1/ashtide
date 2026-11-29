/**
 * Deterministic fixed-timestep (DT = 0.05s) headless 2D-highway combat simulator
 * for Ashtide (灰潮) balance verification.
 * Pure erasable TypeScript; executes directly under Node 26+.
 */

import { getCliArgs, isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import { HEAT_MAX, ROAD_LENGTH, TURRET_IDS } from '../../src/data/types.ts';
import type {
  AshlingDef,
  TideDef,
  TurretDef,
  TurretId,
  TurretStats,
  UpgradeCardDef,
} from '../../src/data/types.ts';
import { createRng, hashString } from './rng.ts';
import type { Rng } from './rng.ts';
import type { GameDataBundle } from './validate.ts';

export const DT = 0.05;
export const CORRIDOR_HALF_WIDTH = 110;
export const SPAWN_Y_LIMIT = 95;
export const RAY_HIT_RADIUS = 22;
const MAX_TIDE_DURATION_SEC = 240;
const DEG_TO_RAD = Math.PI / 180;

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
  /** Maximum number of drafted cards in a run (default Infinity). */
  readonly maxDrafts?: number;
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

export interface BatchSummary {
  readonly runs: number;
  readonly baseSeed: number;
  readonly profile: SkillProfile;
  readonly turretFilter: TurretId | 'all';
  readonly overallWinRate: number;
  readonly avgTideReached: number;
  /** Length 20: fraction of runs that cleared Tide 1..20 (index 0 = Tide 1 cleared). */
  readonly tideSurvivalCurve: readonly number[];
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
  killOverheatLockCutSec: number;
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

  hasRicochet: boolean;
  ricochetBounces: number;
  ricochetSearchRadius: number;
  ricochetBouncedDamageMult: number;
  ricochetDirectDamageMult: number;

  hasTideRushWager: boolean;
  wagerSpawnRateMult: number;
  wagerEnemySpeedMult: number;
  wagerBreachDamageMult: number;
  wagerCleanArmorShredBonus: number;
  wagerCleanDamageBonus: number;
  wagerCleanExtraDraftChoices: number;
}

interface ActiveEnemy {
  readonly id: number;
  readonly def: AshlingDef;
  x: number;
  y: number;
  hp: number;
  shield: number;
  attackTimer: number;
  alive: boolean;
}

interface ActiveMortarShell {
  tx: number;
  ty: number;
  timer: number;
  blastRadius: number;
  damage: number;
  armorShred: number;
  knockback: number;
  burnDps: number;
  burnDurationSec: number;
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
  readonly hitRadius: number;
  readonly pierce: number;
  readonly returnBaseDamage: number;
  readonly armorShred: number;
  timer: number;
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

function computeDistanceDamageMult(dist: number, stats: TurretStats): number {
  if (stats.farRangeDamageMult >= 1 || dist <= stats.optimalRangeMax) {
    return 1;
  }
  const span = stats.range - stats.optimalRangeMax;
  if (span <= 0) {
    return stats.farRangeDamageMult;
  }
  const t = clamp((dist - stats.optimalRangeMax) / span, 0, 1);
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
    killOverheatLockCutSec: 0,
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

    hasRicochet: false,
    ricochetBounces: 0,
    ricochetSearchRadius: 0,
    ricochetBouncedDamageMult: 1,
    ricochetDirectDamageMult: 1,

    hasTideRushWager: false,
    wagerSpawnRateMult: 1,
    wagerEnemySpeedMult: 1,
    wagerBreachDamageMult: 1,
    wagerCleanArmorShredBonus: 0,
    wagerCleanDamageBonus: 0,
    wagerCleanExtraDraftChoices: 0,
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
          mods.killOverheatLockCutSec += effect.overheatLockCutSec;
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
          mods.wagerEnemySpeedMult *= effect.enemySpeedMultiplier;
          mods.wagerBreachDamageMult *= effect.breachDamageTakenMultiplier;
          mods.wagerCleanArmorShredBonus = Math.min(
            1,
            mods.wagerCleanArmorShredBonus + effect.cleanClearNextTideArmorShredBonus,
          );
          mods.wagerCleanDamageBonus += effect.cleanClearNextTideDamageBonus;
          mods.wagerCleanExtraDraftChoices += effect.cleanClearExtraDraftChoices;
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
    return rng.next();
  }

  let score = 1.0 + card.draftPolicy.powerBudget * 0.04;
  const ownedKinds = new Set<string>();
  for (const owned of ownedCards) {
    for (const eff of owned.ruleHook.effects) {
      ownedKinds.add(eff.kind);
    }
  }

  for (const eff of card.ruleHook.effects) {
    switch (eff.kind) {
      case 'split_projectile':
        switch (turret.delivery) {
          case 'delayed_mortar':
            score += 0.65;
            break;
          case 'breach_scatter':
            score += 0.6;
            break;
          case 'returning_blade':
            score += 0.55;
            break;
          case 'rapid_stream':
            score += 0.5;
            break;
          case 'escalating_lance':
            score += 0.4;
            break;
          case 'pierce_slug':
            score += 0.35;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('ricochet_on_hit')) {
          score += 0.3;
        }
        break;
      case 'kill_heat_vent':
        switch (turret.delivery) {
          case 'rapid_stream':
            score += 0.7;
            break;
          case 'breach_scatter':
            score += 0.65;
            break;
          case 'returning_blade':
            score += 0.6;
            break;
          case 'pierce_slug':
          case 'escalating_lance':
            score += 0.55;
            break;
          case 'delayed_mortar':
            score += 0.45;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('overheat_blast')) {
          score += 0.25;
        }
        break;
      case 'missing_hp_overdrive':
        switch (turret.delivery) {
          case 'breach_scatter':
            score += 0.45;
            break;
          case 'rapid_stream':
            score += profile === 'ace' ? 0.35 : 0.3;
            break;
          case 'pierce_slug':
          case 'delayed_mortar':
          case 'escalating_lance':
          case 'returning_blade':
            score += profile === 'ace' ? 0.25 : 0.3;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        break;
      case 'overheat_blast':
        switch (turret.delivery) {
          case 'rapid_stream':
            score += 0.6;
            break;
          case 'delayed_mortar':
          case 'returning_blade':
            score += 0.55;
            break;
          case 'breach_scatter':
            score += 0.5;
            break;
          case 'pierce_slug':
          case 'escalating_lance':
            score += 0.45;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('kill_heat_vent')) {
          score += 0.3;
        }
        break;
      case 'ricochet_on_hit':
        switch (turret.delivery) {
          case 'pierce_slug':
            score += 0.65;
            break;
          case 'escalating_lance':
            score += 0.6;
            break;
          case 'rapid_stream':
            score += 0.55;
            break;
          case 'returning_blade':
            score += 0.5;
            break;
          case 'breach_scatter':
            score += 0.45;
            break;
          case 'delayed_mortar':
            score += 0.35;
            break;
          default: {
            const _exhaustive: never = turret.delivery;
            void _exhaustive;
          }
        }
        if (ownedKinds.has('split_projectile')) {
          score += 0.3;
        }
        break;
      case 'tide_rush_wager':
        if (profile === 'ace') {
          score += 0.65;
        } else {
          score += 0.25;
        }
        break;
      default: {
        const _exhaustive: never = eff;
        void _exhaustive;
      }
    }
  }

  const noise = profile === 'ace' ? 0.08 : 0.4;
  return score + rng.range(-noise, noise);
}

function chooseDraftCard(
  eligible: readonly UpgradeCardDef[],
  offerCount: number,
  turret: TurretDef,
  ownedCards: readonly UpgradeCardDef[],
  profile: SkillProfile,
  rng: Rng,
  cardsOfferedSet: Set<string>,
): UpgradeCardDef | undefined {
  if (eligible.length === 0) {
    return undefined;
  }
  const shuffled = rng.shuffle(eligible);
  const count = Math.min(offerCount, shuffled.length);
  let bestCard: UpgradeCardDef | undefined;
  let bestScore = -Infinity;

  for (let i = 0; i < count; i++) {
    const candidate = shuffled[i];
    if (candidate === undefined) {
      continue;
    }
    cardsOfferedSet.add(candidate.id);
    const score = scoreCardForAi(candidate, turret, ownedCards, profile, rng);
    if (score > bestScore) {
      bestScore = score;
      bestCard = candidate;
    }
  }
  return bestCard;
}

function enemyThreatScore(enemy: ActiveEnemy, profile: SkillProfile): number {
  const proximity = (ROAD_LENGTH - enemy.x) / ROAD_LENGTH;
  let score = proximity * 2.5 + enemy.def.threatWeight * 0.25;

  if (enemy.x <= enemy.def.attackRange + 20) {
    // Already attacking or about to attack hull
    score += 4.5 + enemy.def.contactDamage * 0.1;
  }
  if (enemy.def.archetype === 'spitter' && enemy.x <= enemy.def.attackRange + 120) {
    score += profile === 'ace' ? 3.2 : 2.2;
  }
  if (enemy.def.archetype === 'sprinter' && enemy.x < 520) {
    score += (520 - enemy.x) / 140;
  }
  if (enemy.def.archetype === 'splitter' && enemy.x < 320) {
    score += 0.8;
  }
  return score;
}

function selectTargetForTurret(
  enemies: readonly ActiveEnemy[],
  turret: TurretDef,
  mods: CompiledCardMods,
  profile: SkillProfile,
  effectivePierce: number,
  effectiveBlastRadius: number,
  lineScratch: ActiveEnemy[],
): { readonly target: ActiveEnemy; readonly aimX: number; readonly aimY: number } | undefined {
  const range = turret.stats.range;
  let bestEnemy: ActiveEnemy | undefined;

  if (profile === 'novice') {
    let minX = Infinity;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e === undefined || !e.alive || e.x > range) {
        continue;
      }
      if (e.x < minX) {
        minX = e.x;
        bestEnemy = e;
      }
    }
    if (bestEnemy === undefined) {
      return undefined;
    }
    return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
  }

  if (profile === 'tactical') {
    let bestScore = -Infinity;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e === undefined || !e.alive || e.x > range) {
        continue;
      }
      let score = enemyThreatScore(e, profile);
      switch (turret.delivery) {
        case 'breach_scatter': {
          if (e.x > e.def.attackRange + 20) {
            const dist = Math.hypot(e.x, e.y);
            const distMult = computeDistanceDamageMult(dist, turret.stats);
            score *= 0.65 + 0.35 * distMult;
          }
          break;
        }
        case 'pierce_slug':
        case 'rapid_stream':
        case 'delayed_mortar':
        case 'escalating_lance':
        case 'returning_blade':
          break;
        default: {
          const _exhaustive: never = turret.delivery;
          void _exhaustive;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestEnemy = e;
      }
    }
    if (bestEnemy === undefined) {
      return undefined;
    }
    if (turret.delivery === 'delayed_mortar') {
      const speed = bestEnemy.def.speed * mods.wagerEnemySpeedMult;
      const leadX = Math.max(
        bestEnemy.def.attackRange,
        bestEnemy.x - speed * turret.stats.fuseSec * 0.65,
      );
      return { target: bestEnemy, aimX: leadX, aimY: bestEnemy.y };
    }
    return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
  }

  // Ace profile: exhaustive weapon-aware aiming
  switch (turret.delivery) {
    case 'pierce_slug': {
      if (effectivePierce > 1) {
        let bestLineScore = -Infinity;
        for (let i = 0; i < enemies.length; i++) {
          const cand = enemies[i];
          if (cand === undefined || !cand.alive || cand.x > range) {
            continue;
          }
          const len = Math.hypot(cand.x, cand.y);
          if (len <= 1e-6) {
            continue;
          }
          const cosA = cand.x / len;
          const sinA = cand.y / len;
          let lineScore = 0;
          let hitsCount = 0;
          for (let j = 0; j < enemies.length; j++) {
            const other = enemies[j];
            if (other === undefined || !other.alive) {
              continue;
            }
            const proj = other.x * cosA + other.y * sinA;
            if (proj < 0 || proj > range) {
              continue;
            }
            const perp = Math.abs(-other.x * sinA + other.y * cosA);
            if (perp <= RAY_HIT_RADIUS) {
              lineScore += enemyThreatScore(other, 'ace');
              hitsCount += 1;
              if (hitsCount >= effectivePierce) {
                break;
              }
            }
          }
          if (lineScore > bestLineScore) {
            bestLineScore = lineScore;
            bestEnemy = cand;
          }
        }
        if (bestEnemy === undefined) {
          return undefined;
        }
        return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
      }
      break;
    }

    case 'escalating_lance': {
      let bestLineScore = -Infinity;
      const ramp = turret.stats.pierceDamageRamp;
      for (let i = 0; i < enemies.length; i++) {
        const cand = enemies[i];
        if (cand === undefined || !cand.alive || cand.x > range) {
          continue;
        }
        const len = Math.hypot(cand.x, cand.y);
        if (len <= 1e-6) {
          continue;
        }
        const cosA = cand.x / len;
        const sinA = cand.y / len;
        lineScratch.length = 0;
        for (let j = 0; j < enemies.length; j++) {
          const other = enemies[j];
          if (other === undefined || !other.alive) {
            continue;
          }
          const proj = other.x * cosA + other.y * sinA;
          if (proj < 0 || proj > range) {
            continue;
          }
          const perp = Math.abs(-other.x * sinA + other.y * cosA);
          if (perp <= RAY_HIT_RADIUS) {
            lineScratch.push(other);
          }
        }
        if (lineScratch.length > 1) {
          lineScratch.sort((a, b) => a.x - b.x || a.id - b.id);
        }
        const maxHits = Math.min(effectivePierce, lineScratch.length);
        let lineScore = 0;
        for (let h = 0; h < maxHits; h++) {
          const hit = lineScratch[h];
          if (hit === undefined) {
            continue;
          }
          lineScore += enemyThreatScore(hit, 'ace') * (1 + h * ramp);
        }
        if (lineScore > bestLineScore) {
          bestLineScore = lineScore;
          bestEnemy = cand;
        }
      }
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
    }

    case 'delayed_mortar': {
      const fuse = turret.stats.fuseSec;
      const speedMult = mods.wagerEnemySpeedMult;
      const blastCheckR = effectiveBlastRadius;
      let bestClusterScore = -Infinity;
      let bestAimX = 0;
      let bestAimY = 0;

      for (let i = 0; i < enemies.length; i++) {
        const cand = enemies[i];
        if (cand === undefined || !cand.alive || cand.x > range) {
          continue;
        }
        const predX = Math.max(
          cand.def.attackRange,
          cand.x - cand.def.speed * speedMult * fuse * 0.95,
        );
        const predY = cand.y;
        let clusterScore = 0;
        for (let j = 0; j < enemies.length; j++) {
          const other = enemies[j];
          if (other === undefined || !other.alive) {
            continue;
          }
          const ox = Math.max(
            other.def.attackRange,
            other.x - other.def.speed * speedMult * fuse * 0.95,
          );
          const dist = Math.hypot(ox - predX, other.y - predY);
          if (dist <= blastCheckR) {
            clusterScore += enemyThreatScore(other, 'ace');
          }
        }
        if (clusterScore > bestClusterScore) {
          bestClusterScore = clusterScore;
          bestEnemy = cand;
          bestAimX = predX;
          bestAimY = predY;
        }
      }
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestAimX, aimY: bestAimY };
    }

    case 'breach_scatter': {
      const halfConeRad = ((turret.stats.spreadDeg + mods.spreadAddDeg) * 0.5) * DEG_TO_RAD;
      let bestConeScore = -Infinity;
      for (let i = 0; i < enemies.length; i++) {
        const cand = enemies[i];
        if (cand === undefined || !cand.alive || cand.x > range) {
          continue;
        }
        const candAngle = Math.atan2(cand.y, cand.x);
        let coneScore = 0;
        for (let j = 0; j < enemies.length; j++) {
          const other = enemies[j];
          if (other === undefined || !other.alive || other.x > range) {
            continue;
          }
          const dist = Math.hypot(other.x, other.y);
          if (dist > range) {
            continue;
          }
          const angDiff = Math.abs(Math.atan2(other.y, other.x) - candAngle);
          const targetAngularRadius = Math.atan2(RAY_HIT_RADIUS, Math.max(1, dist));
          if (angDiff <= halfConeRad + targetAngularRadius) {
            const distMult = computeDistanceDamageMult(dist, turret.stats);
            const isAttacking = other.x <= other.def.attackRange + 20;
            const isSpitter = other.def.archetype === 'spitter';
            const weight = isAttacking ? 1.4 : isSpitter ? Math.max(1.0, distMult) : distMult;
            coneScore += enemyThreatScore(other, 'ace') * weight;
          }
        }
        if (coneScore > bestConeScore) {
          bestConeScore = coneScore;
          bestEnemy = cand;
        }
      }
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
    }

    case 'returning_blade': {
      const bladeRadius = effectiveBlastRadius > 0 ? effectiveBlastRadius : RAY_HIT_RADIUS;
      const fuse = turret.stats.fuseSec;
      const speedMult = mods.wagerEnemySpeedMult;
      const retMult = turret.stats.returnDamageMult;
      let bestBladeScore = -Infinity;

      for (let i = 0; i < enemies.length; i++) {
        const cand = enemies[i];
        if (cand === undefined || !cand.alive || cand.x > range) {
          continue;
        }
        const len = Math.hypot(cand.x, cand.y);
        if (len <= 1e-6) {
          continue;
        }
        const cosA = cand.x / len;
        const sinA = cand.y / len;
        const apexDist = range;
        const apexY = sinA * apexDist;
        const flankSign = Math.abs(apexY) > 10 ? (apexY > 0 ? -1 : 1) : 1;
        const flankOffset = flankSign * bladeRadius;

        let outboundHits = 0;
        let returnHits = 0;
        let bladeScore = 0;
        for (let j = 0; j < enemies.length; j++) {
          const other = enemies[j];
          if (other === undefined || !other.alive) {
            continue;
          }
          const proj = other.x * cosA + other.y * sinA;
          if (outboundHits < effectivePierce && proj >= 0 && proj <= apexDist + bladeRadius) {
            const perp = Math.abs(-other.x * sinA + other.y * cosA);
            if (perp <= bladeRadius) {
              bladeScore += enemyThreatScore(other, 'ace');
              outboundHits += 1;
            }
          }
          if (returnHits < effectivePierce) {
            const predX = Math.max(
              other.def.attackRange,
              other.x - other.def.speed * speedMult * fuse,
            );
            const rProj = predX * cosA + other.y * sinA;
            if (rProj >= 0 && rProj <= apexDist + bladeRadius) {
              const t = clamp(rProj / Math.max(1, apexDist), 0, 1);
              const arcY = flankOffset * 4 * t * (1 - t);
              const signedPerp = -predX * sinA + other.y * cosA;
              if (Math.abs(signedPerp - arcY) <= bladeRadius) {
                bladeScore += enemyThreatScore(other, 'ace') * retMult;
                returnHits += 1;
              }
            }
          }
        }
        if (bladeScore > bestBladeScore) {
          bestBladeScore = bladeScore;
          bestEnemy = cand;
        }
      }
      if (bestEnemy === undefined) {
        return undefined;
      }
      return { target: bestEnemy, aimX: bestEnemy.x, aimY: bestEnemy.y };
    }

    case 'rapid_stream':
      break;

    default: {
      const _exhaustive: never = turret.delivery;
      void _exhaustive;
    }
  }

  // Fallback for rapid_stream (or single-pierce pierce_slug)
  let bestScore = -Infinity;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e === undefined || !e.alive || e.x > range) {
      continue;
    }
    const score = enemyThreatScore(e, 'ace');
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

  const turret = data.turrets.find((t) => t.id === turretId);
  if (turret === undefined) {
    throw new Error(`simulateRun: unknown turretId "${turretId}"`);
  }

  const cardById = new Map<string, UpgradeCardDef>();
  for (const card of data.cards) {
    cardById.set(card.id, card);
  }
  const ashlingById = new Map<string, AshlingDef>();
  for (const ash of data.ashlings) {
    ashlingById.set(ash.id, ash);
  }

  const rng = createRng(seed);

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
  let hp = turret.hull.maxHp;
  let draftsTaken = 0;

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
  };

  const rayHitsScratch: ActiveEnemy[] = [];
  const ricochetVisitedScratch: number[] = [];
  let nextEnemyId = 1;
  let tidesCleared = 0;
  let tideReached = 1;

  for (let tideIdx = 0; tideIdx < data.tides.length; tideIdx++) {
    const tide: TideDef | undefined = data.tides[tideIdx];
    if (tide === undefined) {
      continue;
    }
    tideReached = tide.tideNumber;

    if (overclockDamageBonus > 0 || overclockArmorShredBonus > 0) {
      telemetry.wagerOverclockTides += 1;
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
    spawnQueue.sort((a, b) => a.spawnTime - b.spawnTime || a.order - b.order);

    const enemies: ActiveEnemy[] = [];
    const shells: ActiveMortarShell[] = [];
    const burnZones: ActiveBurnZone[] = [];
    const returningBlades: ActiveReturningBlade[] = [];

    let nextSpawnIdx = 0;
    let tideElapsed = 0;
    let heat = 0;
    let overheatLockTimer = 0;
    let fireCooldown = 0;
    let isVenting = false;
    let breachedThisTide = false;
    let anyEnemyDiedThisTick = false;

    const spawnEnemy = (def: AshlingDef, x: number, y: number): void => {
      enemies.push({
        id: nextEnemyId++,
        def,
        x,
        y,
        hp: def.hp * tide.hpScale,
        shield: def.shield * tide.hpScale,
        attackTimer: def.attackCooldownSec * 0.5,
        alive: true,
      });
    };

    const applyDamage = (
      target: ActiveEnemy,
      rawDamage: number,
      armorShred: number,
      knockback: number,
      canCrit: boolean,
      isBurn: boolean,
    ): number => {
      if (!target.alive || rawDamage <= 0) {
        return 0;
      }
      let dmg = rawDamage;
      if (canCrit && turret.stats.critChance > 0 && rng.chance(turret.stats.critChance)) {
        dmg *= turret.stats.critMultiplier;
      }

      let dealt = 0;
      if (target.shield > 0) {
        const effectiveReduction = target.def.shieldDamageReduction * (1 - clamp(armorShred, 0, 1));
        const mitigated = dmg * (1 - effectiveReduction);
        if (mitigated <= target.shield) {
          target.shield -= mitigated;
          dealt = mitigated;
        } else {
          const shieldConsumed = target.shield;
          const overflowFrac = 1 - shieldConsumed / Math.max(1e-9, mitigated);
          target.shield = 0;
          const hpDmg = dmg * overflowFrac;
          target.hp -= hpDmg;
          dealt = shieldConsumed + hpDmg;
        }
      } else {
        target.hp -= dmg;
        dealt = dmg;
      }

      if (isBurn) {
        telemetry.burnDamage += dealt;
      }

      if (target.hp > 0) {
        if (knockback > 0) {
          const push = knockback * (1 - clamp(target.def.knockbackResist, 0, 1));
          if (push > 0) {
            target.x = Math.min(ROAD_LENGTH, target.x + push);
          }
        }
      } else {
        target.alive = false;
        anyEnemyDiedThisTick = true;
        telemetry.totalKills += 1;

        if (mods.hasKillHeatVent) {
          if (overheatLockTimer > 0) {
            const cut = Math.min(overheatLockTimer, mods.killOverheatLockCutSec);
            overheatLockTimer -= cut;
            telemetry.lockSecShavedOnKill += cut;
            if (overheatLockTimer <= 0) {
              overheatLockTimer = 0;
              heat = 0;
            }
          } else {
            const vented = Math.min(heat, mods.killHeatRefund);
            heat -= vented;
            telemetry.heatVentedOnKill += vented;
          }
        }

        // Splitter offspring
        if (
          target.def.splitIntoId !== undefined &&
          target.def.splitCount !== undefined &&
          target.def.splitCount > 0
        ) {
          const childDef = ashlingById.get(target.def.splitIntoId);
          if (childDef !== undefined) {
            const count = target.def.splitCount;
            for (let c = 0; c < count; c++) {
              const offsetFrac = count > 1 ? c / (count - 1) - 0.5 : 0;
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
              spawnEnemy(childDef, childX, childY);
            }
          }
        }
      }

      return dealt;
    };

    const triggerRicochet = (
      originEnemy: ActiveEnemy,
      baseDamage: number,
      armorShred: number,
      knockback: number,
    ): void => {
      if (!mods.hasRicochet || mods.ricochetBounces <= 0) {
        return;
      }
      ricochetVisitedScratch.length = 0;
      ricochetVisitedScratch.push(originEnemy.id);

      let curX = originEnemy.x;
      let curY = originEnemy.y;
      const searchR = mods.ricochetSearchRadius;

      for (let hop = 0; hop < mods.ricochetBounces; hop++) {
        let nearest: ActiveEnemy | undefined;
        let nearestDist = searchR;

        for (let i = 0; i < enemies.length; i++) {
          const cand = enemies[i];
          if (cand === undefined || !cand.alive) {
            continue;
          }
          if (ricochetVisitedScratch.includes(cand.id)) {
            continue;
          }
          const dist = Math.hypot(cand.x - curX, cand.y - curY);
          if (dist <= nearestDist) {
            nearestDist = dist;
            nearest = cand;
          }
        }

        if (nearest !== undefined) {
          ricochetVisitedScratch.push(nearest.id);
          curX = nearest.x;
          curY = nearest.y;
          telemetry.ricochetHits += 1;
          applyDamage(
            nearest,
            baseDamage * mods.ricochetBouncedDamageMult,
            armorShred,
            knockback * 0.5,
            true,
            false,
          );
        } else {
          break;
        }
      }
    };

    const triggerOverheat = (): void => {
      heat = HEAT_MAX;
      overheatLockTimer = turret.stats.overheatLockSec + mods.shockwaveExtraLockSec;
      isVenting = false;
      telemetry.overheats += 1;

      if (mods.hasOverheatShockwave) {
        const snapshotLen = enemies.length;
        const dmg = mods.shockwaveDamage * (1 + activeOverclockDamageBonus);
        const shred = Math.min(1, mods.shockwaveArmorShred + activeOverclockArmorShredBonus);
        for (let i = 0; i < snapshotLen; i++) {
          const e = enemies[i];
          if (e === undefined || !e.alive || e.x > mods.shockwaveRadius) {
            continue;
          }
          telemetry.shockwaveHits += 1;
          applyDamage(e, dmg, shred, mods.shockwaveKnockback, false, false);
        }
      }
    };

    const aimJitterDeg = profile === 'novice' ? 7 : profile === 'tactical' ? 3 : 1;
    const effectivePierce = Math.max(1, turret.stats.pierce + mods.pierceDelta);
    const effectiveBlastRadius = turret.stats.blastRadius * mods.blastRadiusMult;
    const baseArmorShred = Math.min(1, turret.stats.armorShred + activeOverclockArmorShredBonus);

    while (tideElapsed < MAX_TIDE_DURATION_SEC && hp > 0) {
      anyEnemyDiedThisTick = false;

      // 1. Spawn enemies scheduled up to tideElapsed
      while (nextSpawnIdx < spawnQueue.length) {
        const ev = spawnQueue[nextSpawnIdx];
        if (ev === undefined || ev.spawnTime > tideElapsed) {
          break;
        }
        spawnEnemy(ev.ashlingDef, ROAD_LENGTH, rng.range(-SPAWN_Y_LIMIT, SPAWN_Y_LIMIT));
        nextSpawnIdx += 1;
      }

      // 2. Enemy movement & hull attacks
      const enemyCountMove = enemies.length;
      for (let i = 0; i < enemyCountMove; i++) {
        const e = enemies[i];
        if (e === undefined || !e.alive) {
          continue;
        }
        const moveSpeed = e.def.speed * mods.wagerEnemySpeedMult;
        if (e.x > e.def.attackRange) {
          e.x = Math.max(e.def.attackRange, e.x - moveSpeed * DT);
        } else {
          e.attackTimer -= DT;
          if (e.attackTimer <= 0) {
            e.attackTimer += e.def.attackCooldownSec;
            const dmgTaken = e.def.contactDamage * mods.wagerBreachDamageMult;
            hp -= dmgTaken;
            breachedThisTide = true;
            telemetry.hullDamageTaken += dmgTaken;
            if (hp <= 0) {
              hp = 0;
              break;
            }
          }
        }
      }
      if (hp <= 0) {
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
        if (shell.timer <= 0) {
          const blastCheckR = shell.blastRadius;
          const snapshotLen = enemies.length;
          let epicenterTarget: ActiveEnemy | undefined;
          let epicenterDist = Infinity;

          for (let j = 0; j < snapshotLen; j++) {
            const e = enemies[j];
            if (e === undefined || !e.alive) {
              continue;
            }
            const dist = Math.hypot(e.x - shell.tx, e.y - shell.ty);
            if (dist <= blastCheckR) {
              if (dist < epicenterDist) {
                epicenterDist = dist;
                epicenterTarget = e;
              }
              const impactDmg = mods.hasRicochet
                ? shell.damage * mods.ricochetDirectDamageMult
                : shell.damage;
              applyDamage(e, impactDmg, shell.armorShred, shell.knockback, true, false);
            }
          }

          if (mods.hasRicochet && epicenterTarget !== undefined) {
            triggerRicochet(epicenterTarget, shell.damage, shell.armorShred, shell.knockback);
          }

          if (shell.burnDps > 0 && shell.burnDurationSec > 0) {
            burnZones.push({
              x: shell.tx,
              y: shell.ty,
              radius: shell.blastRadius,
              dps: shell.burnDps,
              armorShred: shell.armorShred,
              remainingSec: shell.burnDurationSec,
            });
          }
        } else {
          shells[shellWrite++] = shell;
        }
      }
      shells.length = shellWrite;

      // 3b. Update active returning blades (still return and cut even during overheat lock)
      let bladeWrite = 0;
      for (let i = 0; i < returningBlades.length; i++) {
        const blade = returningBlades[i];
        if (blade === undefined) {
          continue;
        }
        blade.timer -= DT;
        if (blade.timer <= 0) {
          rayHitsScratch.length = 0;
          const maxProj = blade.apexDist + blade.hitRadius;
          const invApexDist = 1 / Math.max(1, blade.apexDist);
          for (let j = 0; j < enemies.length; j++) {
            const e = enemies[j];
            if (e === undefined || !e.alive) {
              continue;
            }
            const proj = e.x * blade.cosA + e.y * blade.sinA;
            if (proj < 0 || proj > maxProj) {
              continue;
            }
            const t = clamp(proj * invApexDist, 0, 1);
            const arcY = blade.flankOffset * 4 * t * (1 - t);
            const signedPerp = -e.x * blade.sinA + e.y * blade.cosA;
            if (Math.abs(signedPerp - arcY) <= blade.hitRadius) {
              rayHitsScratch.push(e);
            }
          }

          if (rayHitsScratch.length > 1) {
            // Return pass cuts from apex back toward the turret wall
            rayHitsScratch.sort((a, b) => b.x - a.x || a.id - b.id);
          }

          const maxHits = Math.min(blade.pierce, rayHitsScratch.length);
          const returnDirectDmg = mods.hasRicochet
            ? blade.returnBaseDamage * mods.ricochetDirectDamageMult
            : blade.returnBaseDamage;

          for (let h = 0; h < maxHits; h++) {
            const hitEnemy = rayHitsScratch[h];
            if (hitEnemy === undefined || !hitEnemy.alive) {
              continue;
            }
            telemetry.returnBladeHits += 1;
            if (h >= 1) {
              telemetry.pierceBonusHits += 1;
            }
            applyDamage(hitEnemy, returnDirectDmg, blade.armorShred, 0, true, false);
            if (h === 0 && mods.hasRicochet) {
              triggerRicochet(hitEnemy, blade.returnBaseDamage, blade.armorShred, 0);
            }
          }
        } else {
          returningBlades[bladeWrite++] = blade;
        }
      }
      returningBlades.length = bladeWrite;

      // 4. Update active burn zones
      let zoneWrite = 0;
      for (let i = 0; i < burnZones.length; i++) {
        const zone = burnZones[i];
        if (zone === undefined) {
          continue;
        }
        const tickDur = Math.min(DT, zone.remainingSec);
        const zoneCheckR = zone.radius;
        const snapshotLen = enemies.length;
        for (let j = 0; j < snapshotLen; j++) {
          const e = enemies[j];
          if (e === undefined || !e.alive) {
            continue;
          }
          if (Math.hypot(e.x - zone.x, e.y - zone.y) <= zoneCheckR) {
            applyDamage(e, zone.dps * tickDur, zone.armorShred, 0, false, true);
          }
        }
        zone.remainingSec -= DT;
        if (zone.remainingSec > 0) {
          burnZones[zoneWrite++] = zone;
        }
      }
      burnZones.length = zoneWrite;

      // 5. Overdrive tracking
      const missingRatio = Math.max(0, (turret.hull.maxHp - hp) / turret.hull.maxHp);
      if (mods.hasMissingHpOverdrive && missingRatio > 0) {
        telemetry.overdriveActiveTicks += 1;
      }

      // 6. Turret heat & firing
      if (overheatLockTimer > 0) {
        overheatLockTimer = Math.max(0, overheatLockTimer - DT);
        if (overheatLockTimer === 0) {
          heat = 0;
          fireCooldown = 0;
        }
      } else {
        heat = Math.max(0, heat - turret.stats.coolPerSec * mods.passiveCoolMult * DT);
        fireCooldown -= DT;

        // Evaluate AI venting policy
        if (profile !== 'novice') {
          let nearestX = Infinity;
          let attackingNow = false;
          let spitterInRange = false;
          let enemiesInShockwave = 0;
          for (let i = 0; i < enemies.length; i++) {
            const e = enemies[i];
            if (e === undefined || !e.alive) {
              continue;
            }
            if (e.x < nearestX) {
              nearestX = e.x;
            }
            if (e.x <= e.def.attackRange + 8) {
              attackingNow = true;
            }
            if (e.def.archetype === 'spitter' && e.x <= turret.stats.range) {
              spitterInRange = true;
            }
            if (mods.hasOverheatShockwave && e.x <= mods.shockwaveRadius) {
              enemiesInShockwave += 1;
            }
          }

          const wantsShockwaveDetonation =
            mods.hasOverheatShockwave &&
            (enemiesInShockwave >= 2 ||
              (enemiesInShockwave >= 1 && nearestX <= mods.shockwaveRadius * 0.78));

          const emergencyThreat =
            nearestX < (profile === 'ace' ? 105 : 130) || attackingNow;

          if (wantsShockwaveDetonation || emergencyThreat) {
            isVenting = false;
          } else if (
            !spitterInRange &&
            turret.stats.farRangeDamageMult < 1 &&
            nearestX > turret.stats.optimalRangeMax * (profile === 'ace' ? 1.0 : 1.45)
          ) {
            // Tactical/Ace hold fire on close-range falloff weapons until melee threats approach the kill zone
            isVenting = true;
          } else {
            const conserveSpreadHeat =
              profile === 'ace' && turret.stats.heatSpreadDeg >= 7 && nearestX > 460;
            const highHeatThreshold = conserveSpreadHeat ? 74 : 88;
            const resumeHeatThreshold = conserveSpreadHeat ? 46 : 60;
            if (heat >= highHeatThreshold) {
              isVenting = true;
            } else if (isVenting && heat <= resumeHeatThreshold) {
              isVenting = false;
            }
          }
        }

        if (isVenting || enemies.length === 0) {
          if (fireCooldown < 0) {
            fireCooldown = 0;
          }
        } else if (fireCooldown <= 0) {
          const missingTens = missingRatio * 10;
          const fireRateScale = 1 + missingTens * mods.fireRatePer10PctMissing;
          const heatPerShotScale = 1 + missingTens * mods.heatPerShotPer10PctMissing;
          const effectiveFireRate = turret.stats.fireRate * fireRateScale;
          const shotInterval = 1 / effectiveFireRate;

          while (fireCooldown <= 0 && overheatLockTimer === 0) {
            const targetInfo = selectTargetForTurret(
              enemies,
              turret,
              mods,
              profile,
              effectivePierce,
              effectiveBlastRadius,
              rayHitsScratch,
            );
            if (targetInfo === undefined) {
              if (fireCooldown < 0) {
                fireCooldown = 0;
              }
              break;
            }

            fireCooldown += shotInterval;
            telemetry.shotsFired += 1;

            const currentSpreadDeg =
              turret.stats.spreadDeg + (heat / HEAT_MAX) * turret.stats.heatSpreadDeg;
            const projCount = Math.max(
              1,
              Math.round(turret.stats.projectileCount * mods.projectileCountMult),
            );
            if (mods.hasSplitProjectile && projCount > turret.stats.projectileCount) {
              telemetry.splitProjectilesFired += projCount - turret.stats.projectileCount;
            }

            const baseProjDamage =
              turret.stats.damage * mods.splitDamageMult * (1 + activeOverclockDamageBonus);

            // Add heat before hit resolution so kill_heat_vent can save an aggressive finishing shot
            heat += turret.stats.heatPerShot * heatPerShotScale;

            switch (turret.delivery) {
              case 'delayed_mortar': {
                const baseDist = Math.hypot(targetInfo.aimX, targetInfo.aimY);
                const jitterRad = rng.range(-aimJitterDeg, aimJitterDeg) * DEG_TO_RAD;
                const spreadRad = rng.range(-currentSpreadDeg * 0.5, currentSpreadDeg * 0.5) * DEG_TO_RAD;
                const centerAngle = Math.atan2(targetInfo.aimY, targetInfo.aimX) + jitterRad + spreadRad;
                const fanSpanDeg = mods.spreadAddDeg > 0 ? mods.spreadAddDeg : currentSpreadDeg;
                const burnDpsScaled =
                  turret.stats.burnDps * mods.splitDamageMult * (1 + activeOverclockDamageBonus);

                for (let p = 0; p < projCount; p++) {
                  const fanOffsetDeg =
                    projCount > 1 ? (p / (projCount - 1) - 0.5) * fanSpanDeg : 0;
                  const angle = centerAngle + fanOffsetDeg * DEG_TO_RAD;
                  const distJitter = projCount > 1 ? rng.range(-18, 18) : 0;
                  const landingDist = clamp(baseDist + distJitter, 10, turret.stats.range);
                  const tx = clamp(Math.cos(angle) * landingDist, 0, ROAD_LENGTH);
                  const ty = clamp(Math.sin(angle) * landingDist, -CORRIDOR_HALF_WIDTH, CORRIDOR_HALF_WIDTH);

                  shells.push({
                    tx,
                    ty,
                    timer: turret.stats.fuseSec,
                    blastRadius: effectiveBlastRadius,
                    damage: baseProjDamage,
                    armorShred: baseArmorShred,
                    knockback: turret.stats.knockback,
                    burnDps: burnDpsScaled,
                    burnDurationSec: turret.stats.burnDurationSec,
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
                const bladeRadius = effectiveBlastRadius > 0 ? effectiveBlastRadius : RAY_HIT_RADIUS;
                const apexDist = turret.stats.range;
                const maxProj = apexDist + bladeRadius;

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
                    if (e === undefined || !e.alive) {
                      continue;
                    }
                    const proj = e.x * cosA + e.y * sinA;
                    if (proj < 0 || proj > maxProj) {
                      continue;
                    }
                    const perp = Math.abs(-e.x * sinA + e.y * cosA);
                    if (perp <= bladeRadius) {
                      rayHitsScratch.push(e);
                    }
                  }

                  if (rayHitsScratch.length > 1) {
                    rayHitsScratch.sort((a, b) => a.x - b.x || a.id - b.id);
                  }

                  const maxHits = Math.min(effectivePierce, rayHitsScratch.length);
                  const outboundDirectDmg = mods.hasRicochet
                    ? baseProjDamage * mods.ricochetDirectDamageMult
                    : baseProjDamage;

                  for (let h = 0; h < maxHits; h++) {
                    const hitEnemy = rayHitsScratch[h];
                    if (hitEnemy === undefined || !hitEnemy.alive) {
                      continue;
                    }
                    if (h >= 1) {
                      telemetry.pierceBonusHits += 1;
                    }
                    applyDamage(
                      hitEnemy,
                      outboundDirectDmg,
                      baseArmorShred,
                      turret.stats.knockback,
                      true,
                      false,
                    );
                    if (h === 0 && mods.hasRicochet) {
                      triggerRicochet(
                        hitEnemy,
                        baseProjDamage,
                        baseArmorShred,
                        turret.stats.knockback,
                      );
                    }
                  }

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
                    flankOffset: flankSign * bladeRadius,
                    hitRadius: bladeRadius,
                    pierce: effectivePierce,
                    returnBaseDamage: baseProjDamage * turret.stats.returnDamageMult,
                    armorShred: baseArmorShred,
                    timer: turret.stats.fuseSec,
                  });
                }
                break;
              }

              case 'breach_scatter': {
                const baseAimAngle =
                  Math.atan2(targetInfo.aimY, targetInfo.aimX) +
                  rng.range(-aimJitterDeg, aimJitterDeg) * DEG_TO_RAD;
                const fanSpanDeg = currentSpreadDeg + mods.spreadAddDeg;
                const stepDeg = projCount > 1 ? fanSpanDeg / (projCount - 1) : 0;

                for (let p = 0; p < projCount; p++) {
                  const fanOffsetDeg =
                    projCount > 1 ? (p / (projCount - 1) - 0.5) * fanSpanDeg : 0;
                  const pelletJitterDeg =
                    stepDeg > 0 ? rng.range(-stepDeg * 0.25, stepDeg * 0.25) : 0;
                  const rayAngle = baseAimAngle + (fanOffsetDeg + pelletJitterDeg) * DEG_TO_RAD;
                  const cosA = Math.cos(rayAngle);
                  const sinA = Math.sin(rayAngle);

                  rayHitsScratch.length = 0;
                  for (let j = 0; j < enemies.length; j++) {
                    const e = enemies[j];
                    if (e === undefined || !e.alive) {
                      continue;
                    }
                    const proj = e.x * cosA + e.y * sinA;
                    if (proj < 0 || proj > turret.stats.range) {
                      continue;
                    }
                    const perp = Math.abs(-e.x * sinA + e.y * cosA);
                    if (perp <= RAY_HIT_RADIUS) {
                      rayHitsScratch.push(e);
                    }
                  }

                  if (rayHitsScratch.length > 1) {
                    rayHitsScratch.sort((a, b) => a.x - b.x || a.id - b.id);
                  }

                  const maxHits = Math.min(effectivePierce, rayHitsScratch.length);
                  for (let h = 0; h < maxHits; h++) {
                    const hitEnemy = rayHitsScratch[h];
                    if (hitEnemy === undefined || !hitEnemy.alive) {
                      continue;
                    }
                    if (h >= 1) {
                      telemetry.pierceBonusHits += 1;
                    }
                    const dist = Math.hypot(hitEnemy.x, hitEnemy.y);
                    const distMult = computeDistanceDamageMult(dist, turret.stats);
                    if (turret.stats.farRangeDamageMult < 1) {
                      if (dist <= turret.stats.optimalRangeMax) {
                        telemetry.closeRangePelletHits += 1;
                      } else {
                        telemetry.falloffPelletHits += 1;
                      }
                    }
                    const pelletBaseDmg = baseProjDamage * distMult;
                    const directDmg = mods.hasRicochet
                      ? pelletBaseDmg * mods.ricochetDirectDamageMult
                      : pelletBaseDmg;
                    applyDamage(
                      hitEnemy,
                      directDmg,
                      baseArmorShred,
                      turret.stats.knockback,
                      true,
                      false,
                    );
                    if (h === 0 && mods.hasRicochet) {
                      triggerRicochet(
                        hitEnemy,
                        pelletBaseDmg,
                        baseArmorShred,
                        turret.stats.knockback,
                      );
                    }
                  }
                }
                break;
              }

              case 'pierce_slug':
              case 'rapid_stream':
              case 'escalating_lance': {
                const baseAimAngle =
                  Math.atan2(targetInfo.aimY, targetInfo.aimX) +
                  rng.range(-aimJitterDeg, aimJitterDeg) * DEG_TO_RAD;
                const fanSpanDeg =
                  projCount > 1
                    ? mods.spreadAddDeg > 0
                      ? mods.spreadAddDeg
                      : Math.max(currentSpreadDeg, 4)
                    : 0;
                const damageRamp = turret.stats.pierceDamageRamp;
                const shredRamp = turret.stats.pierceArmorShredRamp;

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
                    if (e === undefined || !e.alive) {
                      continue;
                    }
                    const proj = e.x * cosA + e.y * sinA;
                    if (proj < 0 || proj > turret.stats.range) {
                      continue;
                    }
                    const perp = Math.abs(-e.x * sinA + e.y * cosA);
                    if (perp <= RAY_HIT_RADIUS) {
                      rayHitsScratch.push(e);
                    }
                  }

                  if (rayHitsScratch.length > 1) {
                    rayHitsScratch.sort((a, b) => a.x - b.x || a.id - b.id);
                  }

                  const maxHits = Math.min(effectivePierce, rayHitsScratch.length);
                  const unRampedDirectDmg = mods.hasRicochet
                    ? baseProjDamage * mods.ricochetDirectDamageMult
                    : baseProjDamage;

                  for (let h = 0; h < maxHits; h++) {
                    const hitEnemy = rayHitsScratch[h];
                    if (hitEnemy === undefined || !hitEnemy.alive) {
                      continue;
                    }
                    const rampMult = 1 + h * damageRamp;
                    const hitBaseDmg = baseProjDamage * rampMult;
                    const hitDirectDmg = unRampedDirectDmg * rampMult;
                    const hitArmorShred = Math.min(1, baseArmorShred + h * shredRamp);
                    if (h >= 1) {
                      telemetry.pierceBonusHits += 1;
                      if (damageRamp > 0) {
                        telemetry.escalatingPierceBonusDamage += hitDirectDmg - unRampedDirectDmg;
                      }
                    }
                    applyDamage(
                      hitEnemy,
                      hitDirectDmg,
                      hitArmorShred,
                      turret.stats.knockback,
                      true,
                      false,
                    );
                    if (h === 0 && mods.hasRicochet) {
                      triggerRicochet(
                        hitEnemy,
                        hitBaseDmg,
                        hitArmorShred,
                        turret.stats.knockback,
                      );
                    }
                  }
                }
                break;
              }

              default: {
                const _exhaustive: never = turret.delivery;
                void _exhaustive;
              }
            }

            if (heat >= HEAT_MAX) {
              triggerOverheat();
              break;
            }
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

      // 8. Check tide clear
      if (nextSpawnIdx >= spawnQueue.length && enemies.length === 0) {
        break;
      }

      tideElapsed += DT;
    }

    // Timeout or hull destroyed => defeat
    if (hp <= 0 || nextSpawnIdx < spawnQueue.length || enemies.length > 0) {
      hp = Math.max(0, hp);
      break;
    }

    // Tide cleared!
    tidesCleared += 1;
    if (!breachedThisTide) {
      telemetry.cleanTideClears += 1;
      if (mods.hasTideRushWager) {
        overclockDamageBonus = mods.wagerCleanDamageBonus;
        overclockArmorShredBonus = mods.wagerCleanArmorShredBonus;
        extraDraftChoicesNext = mods.wagerCleanExtraDraftChoices;
      } else {
        extraDraftChoicesNext = 0;
      }
    } else {
      extraDraftChoicesNext = 0;
    }

    // Between-tide repair & draft (except after final tide)
    if (tideIdx < data.tides.length - 1) {
      const repairAmount = turret.hull.tideClearRepair * mods.tideRepairMult;
      const beforeHp = hp;
      hp = Math.min(turret.hull.maxHp, hp + repairAmount);
      telemetry.hullRepaired += hp - beforeHp;

      if (enableDraft && draftsTaken < maxDrafts) {
        const nextTideNum = tide.tideNumber + 1;
        const eligible: UpgradeCardDef[] = [];
        for (const card of data.cards) {
          if (card.draftPolicy.minTide > nextTideNum) {
            continue;
          }
          if (
            card.draftPolicy.excludedTurrets !== undefined &&
            card.draftPolicy.excludedTurrets.includes(turret.id)
          ) {
            continue;
          }
          if ((ownedStacks.get(card.id) ?? 0) >= card.draftPolicy.maxStacks) {
            continue;
          }
          if (
            card.draftPolicy.exclusiveGroup !== undefined &&
            ownedExclusiveGroups.has(card.draftPolicy.exclusiveGroup)
          ) {
            continue;
          }
          eligible.push(card);
        }

        const bonusSlots = extraDraftChoicesNext;
        const offerCount = 3 + bonusSlots;
        extraDraftChoicesNext = 0;
        if (eligible.length > 0 && bonusSlots > 0) {
          telemetry.extraDraftOffersEarned += bonusSlots;
        }

        const chosen = chooseDraftCard(
          eligible,
          offerCount,
          turret,
          ownedCards,
          profile,
          rng,
          cardsOfferedSet,
        );
        if (chosen !== undefined) {
          addOwnedCard(chosen);
          draftsTaken += 1;
          mods = compileCardMods(ownedCards);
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
  };
}

export function runBatch(options: RunBatchOptions): BatchSummary {
  const { data, runs, baseSeed } = options;
  if (!Number.isInteger(runs) || runs < 1) {
    throw new RangeError(`runBatch: runs must be an integer >= 1, got ${runs}`);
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
    });

    if (res.won) {
      totalWins += 1;
    }
    totalTideReached += res.tideReached;
    for (let t = 0; t < res.tidesCleared && t < tideCount; t++) {
      tideClearCounts[t] = (tideClearCounts[t] ?? 0) + 1;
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
      `${res.seed}:${res.turretId}:${res.won ? 1 : 0}:${res.tideReached}:${res.tidesCleared}:${res.remainingHp.toFixed(1)}:${res.cardsPicked.join(',')}:${res.telemetry.shotsFired}:${res.telemetry.overheats}:${res.telemetry.totalKills}:${res.telemetry.burnDamage.toFixed(1)}:${res.telemetry.shockwaveHits}:${res.telemetry.ricochetHits}:${res.telemetry.pierceBonusHits}:${res.telemetry.closeRangePelletHits}:${res.telemetry.falloffPelletHits}:${res.telemetry.escalatingPierceBonusDamage.toFixed(1)}:${res.telemetry.returnBladeHits}`,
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

  return {
    runs,
    baseSeed,
    profile,
    turretFilter,
    overallWinRate: totalWins / runs,
    avgTideReached: totalTideReached / runs,
    tideSurvivalCurve,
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
    `- **Overall Win Rate**: ${formatPct(summary.overallWinRate)} | **Avg Tide Reached**: ${summary.avgTideReached.toFixed(2)} | **Fingerprint**: \`${summary.fingerprintHash}\`${elapsedMs !== undefined ? ` | **Elapsed**: ${elapsedMs.toFixed(0)}ms` : ''}`,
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
  lines.push('### Tide 1..20 Clear Curve');
  lines.push('');
  lines.push('| Tide | Clear Rate | Tide | Clear Rate |');
  lines.push('| ---: | ---: | ---: | ---: |');
  const half = Math.ceil(summary.tideSurvivalCurve.length / 2);
  for (let i = 0; i < half; i++) {
    const leftRate = summary.tideSurvivalCurve[i] ?? 0;
    const rightIdx = i + half;
    const rightCell =
      rightIdx < summary.tideSurvivalCurve.length
        ? `${rightIdx + 1} | ${formatPct(summary.tideSurvivalCurve[rightIdx] ?? 0)}`
        : '— | —';
    lines.push(`| ${i + 1} | ${formatPct(leftRate)} | ${rightCell} |`);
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
      const val = Number(arg.slice('--runs='.length));
      if (!Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --runs value: ${arg}`);
      }
      runs = val;
    } else if (arg.startsWith('--seed=')) {
      const val = Number(arg.slice('--seed='.length));
      if (!Number.isFinite(val)) {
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
