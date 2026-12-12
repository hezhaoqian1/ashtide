import {
  ALL_CARD_BY_ID,
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
  BATCH4B1_CARD_BY_ID,
  BATCH4B2_CARD_BY_ID,
} from '../data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../data/turrets.ts';
import type { TurretId } from '../data/types.ts';
import type { AnyUpgradeCardDef, RunSummary } from '../sim/types.ts';
import { ALL_IMPLEMENTED_UPGRADE_CARDS, isValidUpgradeCardEntry } from '../sim/upgrades.ts';
import {
  MAX_BEST_TIDE,
  MAX_SAFE_META_INT,
  type MetaBonusDef,
  type MetaBonusId,
  type MetaCardUnlockDef,
  type MetaMilestoneTarget,
  type MetaSaveData,
  type MetaTurretUnlockDef,
  type MetaUnlockMilestones,
  type RunAshSettlement,
} from './types.ts';

export const STARTER_TURRET_ID: TurretId = 'ashrain';

/**
 * Guaranteed Ash floor for a brand-new player's very first defeat (Run 1),
 * matching the cheapest Lv.1 Armory permanent bonus (20 Ash: 壁垒补强 / 散热歧管)
 * so first death always leads to an immediately actionable Armory upgrade.
 */
export const FIRST_DEFEAT_ASH_FLOOR = 20;

export interface CalculateRunAshSettlementOptions {
  /**
   * When true on a valid early-tide defeat (finalTide >= 1 && finalTide <= 3 && kills > 0), tops up
   * total Ash earned to at least `FIRST_DEFEAT_ASH_FLOOR` (20) and records the top-up in
   * `firstDefeatSupplyAsh`. Defaults to false to preserve base settlement formula & legacy tests.
   */
  readonly enableFirstDefeatSupply?: boolean;
}

export const META_TURRET_UNLOCKS: readonly MetaTurretUnlockDef[] = [
  { id: 'ashrain', cost: 0, starter: true, order: 0 },
  { id: 'ridgebreaker', cost: 80, starter: false, order: 1 },
  { id: 'mawbore', cost: 120, starter: false, order: 2 },
  { id: 'ashlance', cost: 160, starter: false, order: 3 },
  { id: 'cinderlob', cost: 210, starter: false, order: 4 },
  { id: 'tidereel', cost: 260, starter: false, order: 5 },
] as const;

export const META_TURRET_UNLOCK_BY_ID: Readonly<Record<TurretId, MetaTurretUnlockDef>> = {
  ashrain: META_TURRET_UNLOCKS[0]!,
  ridgebreaker: META_TURRET_UNLOCKS[1]!,
  mawbore: META_TURRET_UNLOCKS[2]!,
  ashlance: META_TURRET_UNLOCKS[3]!,
  cinderlob: META_TURRET_UNLOCKS[4]!,
  tidereel: META_TURRET_UNLOCKS[5]!,
};

export const STARTER_TURRET_IDS: readonly TurretId[] = META_TURRET_UNLOCKS.filter(
  (entry) => entry.starter,
).map((entry) => entry.id);

export const META_CARD_UNLOCKS: readonly MetaCardUnlockDef[] = [
  { id: 'ballistics-trifurcate-prism', cost: 0, starter: true, order: 0 },
  { id: 'chassis-kill-vent', cost: 0, starter: true, order: 1 },
  { id: 'survival-redline-adrenaline', cost: 0, starter: true, order: 2 },
  { id: 'chassis-overheat-blast', cost: 0, starter: true, order: 3 },
  { id: 'ballistics-ricochet-edge', cost: 0, starter: true, order: 4 },
  { id: 'tide-blood-surge', cost: 0, starter: true, order: 5 },
  { id: 'chassis-cold-bore-chamber', cost: 65, starter: false, order: 6 },
  { id: 'survival-recoil-bulwark', cost: 75, starter: false, order: 7 },
  { id: 'ballistics-shrapnel-deathburst', cost: 85, starter: false, order: 8 },
  { id: 'tide-glass-bounty', cost: 95, starter: false, order: 9 },
] as const;

export const META_CARD_UNLOCK_BY_ID: Readonly<Record<string, MetaCardUnlockDef>> =
  Object.fromEntries(META_CARD_UNLOCKS.map((entry) => [entry.id, entry]));

export const STARTER_CARD_IDS: readonly string[] = META_CARD_UNLOCKS.filter(
  (entry) => entry.starter,
).map((entry) => entry.id);

export const META_GATED_CARD_IDS: ReadonlySet<string> = new Set(
  META_CARD_UNLOCKS.filter((entry) => !entry.starter && entry.cost > 0).map((entry) => entry.id),
);

export const META_BONUSES: readonly MetaBonusDef[] = [
  {
    id: 'hull_reinforce',
    name: '壁垒补强',
    description: '每级永久 +6 炮体最大耐久',
    perLevelValue: 6,
    unitLabel: '耐久',
    maxLevel: 5,
    costs: [20, 85, 125, 185, 260],
  },
  {
    id: 'barrel_calibration',
    name: '膛线定标',
    description: '每级永久 +2.5% 基础弹道伤害',
    perLevelValue: 0.025,
    unitLabel: '% 伤害',
    maxLevel: 5,
    costs: [22, 98, 145, 200, 290],
  },
  {
    id: 'cooling_manifold',
    name: '散热歧管',
    description: '每级永久 +3% 被动散热速率',
    perLevelValue: 0.03,
    unitLabel: '% 散热',
    maxLevel: 5,
    costs: [20, 85, 125, 185, 260],
  },
  {
    id: 'ash_salvage',
    name: '灰烬收集器',
    description: '每级结算灰烬收益 +10%',
    perLevelValue: 0.1,
    unitLabel: '% 灰烬',
    maxLevel: 4,
    costs: [25, 115, 185, 275],
  },
] as const;

export const META_BONUS_BY_ID: Readonly<Record<MetaBonusId, MetaBonusDef>> = {
  hull_reinforce: META_BONUSES[0]!,
  barrel_calibration: META_BONUSES[1]!,
  cooling_manifold: META_BONUSES[2]!,
  ash_salvage: META_BONUSES[3]!,
};

function clampInt(value: number, min: number, max: number): number {
  const safeMin = min === 0 ? 0 : min;
  const safeMax = max === 0 ? 0 : max;
  if (!Number.isFinite(value)) {
    return safeMin;
  }
  const truncated = Math.trunc(value);
  if (truncated < safeMin) {
    return safeMin;
  }
  if (truncated > safeMax) {
    return safeMax;
  }
  return truncated === 0 ? 0 : truncated;
}

export function isValidTurretId(id: unknown): id is TurretId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(TURRET_BY_ID, id);
}

export function isValidMetaCardId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    (Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, id) ||
      Object.prototype.hasOwnProperty.call(BATCH3A_CARD_BY_ID, id) ||
      Object.prototype.hasOwnProperty.call(BATCH3B_CARD_BY_ID, id) ||
      Object.prototype.hasOwnProperty.call(BATCH4A1_CARD_BY_ID, id) ||
      Object.prototype.hasOwnProperty.call(BATCH4B1_CARD_BY_ID, id) ||
      Object.prototype.hasOwnProperty.call(BATCH4B2_CARD_BY_ID, id))
  );
}

export function getMetaBonusNextCost(id: MetaBonusId, level: number): number | null {
  if (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(META_BONUS_BY_ID, id)) {
    return null;
  }
  const def = META_BONUS_BY_ID[id];
  const clamped = clampInt(level, 0, def.maxLevel);
  if (clamped >= def.maxLevel) {
    return null;
  }
  return def.costs[clamped] ?? null;
}

const DENSE_ARRAY_SCAN_LIMIT = 4096;
const MAX_SPARSE_SCAN_KEYS = 8192;
const MAX_ARRAY_INDEX = 0xfffffffe;
const MAX_ARRAY_LENGTH = 0xffffffff;
const CANONICAL_ARRAY_INDEX_PATTERN = /^(?:0|[1-9]\d*)$/;

function isSafeArray(value: unknown): value is readonly unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

function readSafeArrayLength(raw: readonly unknown[]): number | null {
  let len: unknown;
  try {
    len = raw.length;
  } catch {
    return null;
  }
  if (typeof len !== 'number' || !Number.isSafeInteger(len) || len <= 0) {
    return null;
  }
  return len > MAX_ARRAY_LENGTH ? MAX_ARRAY_LENGTH : len;
}

function forEachSafeArrayElementWithLength(
  raw: readonly unknown[],
  len: number,
  visitor: (element: unknown, index: number) => boolean | void,
): void {
  if (len <= DENSE_ARRAY_SCAN_LIMIT) {
    for (let i = 0; i < len; i += 1) {
      let element: unknown;
      try {
        if (!Object.prototype.hasOwnProperty.call(raw, i)) {
          continue;
        }
        element = raw[i];
      } catch {
        continue;
      }
      if (visitor(element, i) === false) {
        return;
      }
    }
    return;
  }

  let rawKeys: string[];
  try {
    rawKeys = Object.getOwnPropertyNames(raw);
  } catch {
    return;
  }
  const rawKeyLimit = Math.min(rawKeys.length, MAX_SPARSE_SCAN_KEYS);
  const indices: number[] = [];
  for (let i = 0; i < rawKeyLimit; i += 1) {
    const key = rawKeys[i]!;
    if (!CANONICAL_ARRAY_INDEX_PATTERN.test(key)) {
      continue;
    }
    const idx = Number(key);
    if (idx <= MAX_ARRAY_INDEX && idx < len) {
      indices.push(idx);
    }
  }
  indices.sort((a, b) => a - b);
  for (let i = 0; i < indices.length; i += 1) {
    const idx = indices[i]!;
    let element: unknown;
    try {
      if (!Object.prototype.hasOwnProperty.call(raw, idx)) {
        continue;
      }
      element = raw[idx];
    } catch {
      continue;
    }
    if (visitor(element, idx) === false) {
      return;
    }
  }
}

/**
 * Bounded, DoS-safe own-element array iterator in ascending numeric index order.
 * Uses a zero-allocation dense loop for `length <= 4096` and falls back to bounded
 * `Object.getOwnPropertyNames` enumeration (`MAX_SPARSE_SCAN_KEYS = 8192`) with
 * ECMA-262 array length/index upper bounds (`0xffffffff` / `0xfffffffe`) for huge
 * sparse arrays or hostile Proxies reporting oversized `.length`.
 * Returning `false` from `visitor` stops iteration early.
 */
export function forEachSafeArrayElement(
  raw: unknown,
  visitor: (element: unknown, index: number) => boolean | void,
): void {
  if (!isSafeArray(raw)) {
    return;
  }
  const len = readSafeArrayLength(raw);
  if (len === null) {
    return;
  }
  forEachSafeArrayElementWithLength(raw, len, visitor);
}

/**
 * Forward-compatible card pool filter:
 * Returns every valid, deduplicated (first-come-first-served) card in `allCards`
 * (defaulting to `ALL_IMPLEMENTED_UPGRADE_CARDS`) that is either NOT gated by an unlockable
 * meta entry OR is present in `unlockedCardIds`.
 * Invalid/malformed/sparse entries are skipped via `isValidUpgradeCardEntry` to match
 * `sim/upgrades.ts` `registerUpgradeCards`, and any future cards added by `tide-sys` / `tide-cards`
 * that are not explicitly gated remain automatically eligible.
 */
export function resolveUnlockedUpgradeCards(
  unlockedCardIds: readonly string[],
  allCards: readonly AnyUpgradeCardDef[] = ALL_IMPLEMENTED_UPGRADE_CARDS,
): readonly AnyUpgradeCardDef[] {
  if (!isSafeArray(allCards)) {
    return [];
  }

  const cardCount = readSafeArrayLength(allCards);
  if (cardCount === null) {
    return [];
  }

  const unlockedSet = new Set<string>();
  forEachSafeArrayElement(unlockedCardIds, (id) => {
    if (typeof id === 'string' && META_GATED_CARD_IDS.has(id)) {
      unlockedSet.add(id);
      if (unlockedSet.size >= META_GATED_CARD_IDS.size) {
        return false;
      }
    }
    return undefined;
  });

  const seenIds = new Set<string>();
  const resolved: AnyUpgradeCardDef[] = [];
  forEachSafeArrayElementWithLength(allCards, cardCount, (card) => {
    if (!isValidUpgradeCardEntry(card)) {
      return;
    }
    let id: unknown;
    try {
      id = card.id;
    } catch {
      return;
    }
    if (typeof id !== 'string' || seenIds.has(id)) {
      return;
    }
    seenIds.add(id);
    if (!META_GATED_CARD_IDS.has(id) || unlockedSet.has(id)) {
      resolved.push(card);
    }
  });
  return resolved;
}

/**
 * Computes end-of-run Ash settlement deterministically from a `RunSummary`,
 * current `ash_salvage` level (clamped 0..4), prior `bestTide`, and optional `previousAsh`.
 */
export function calculateRunAshSettlement(
  summary: Pick<RunSummary, 'outcome' | 'finalTide' | 'kills'>,
  salvageLevel: number,
  prevBestTide: number,
  previousAsh = 0,
  options?: CalculateRunAshSettlementOptions,
): RunAshSettlement {
  const outcome: 'victory' | 'defeat' = summary.outcome === 'victory' ? 'victory' : 'defeat';
  const finalTide = clampInt(summary.finalTide, 0, MAX_BEST_TIDE);
  const kills = clampInt(summary.kills, 0, MAX_SAFE_META_INT);
  const clampedSalvageLevel = clampInt(
    salvageLevel,
    0,
    META_BONUS_BY_ID.ash_salvage.maxLevel,
  );
  const safePrevBestTide = clampInt(prevBestTide, 0, MAX_BEST_TIDE);
  const safePreviousAsh = clampInt(previousAsh, 0, MAX_SAFE_META_INT);

  // Calibrated by tide-sys headless economy simulation (T1..T20 horde density):
  // Run-1 T3 defeat (~15 Ash) reaches 2 Lv.1 bonuses (15/15) and T4 defeat (~22 Ash) reaches all 4 (15/17/15/20); 2nd turret Run 2-3; full unlock ~Run 14-17 (3,855 Ash total).
  const rawTideAsh =
    outcome === 'victory'
      ? finalTide * 5
      : Math.max(0, finalTide - 1) * 4 + (kills > 0 ? 4 : 0);
  const tideAsh = clampInt(rawTideAsh, 0, MAX_SAFE_META_INT);
  const killAsh = clampInt(Math.floor(kills * 0.04), 0, MAX_SAFE_META_INT);
  const victoryBonusAsh = outcome === 'victory' ? 75 : 0;
  const salvageMultiplier = Number(
    (1 + clampedSalvageLevel * META_BONUS_BY_ID.ash_salvage.perLevelValue).toFixed(4),
  );
  const baseTotalAshEarned = clampInt(
    Math.round((tideAsh + killAsh + victoryBonusAsh) * salvageMultiplier),
    0,
    MAX_SAFE_META_INT,
  );
  const firstDefeatSupplyAsh =
    options?.enableFirstDefeatSupply === true &&
    outcome === 'defeat' &&
    finalTide >= 1 &&
    finalTide <= 3 &&
    kills > 0 &&
    baseTotalAshEarned < FIRST_DEFEAT_ASH_FLOOR
      ? FIRST_DEFEAT_ASH_FLOOR - baseTotalAshEarned
      : 0;
  const totalAshEarned = clampInt(
    baseTotalAshEarned + firstDefeatSupplyAsh,
    0,
    MAX_SAFE_META_INT,
  );
  const newBestTide = clampInt(Math.max(safePrevBestTide, finalTide), 0, MAX_BEST_TIDE);
  const isNewBestTide = finalTide > safePrevBestTide;
  const newAshBalance = clampInt(safePreviousAsh + totalAshEarned, 0, MAX_SAFE_META_INT);

  return {
    outcome,
    finalTide,
    kills,
    tideAsh,
    killAsh,
    victoryBonusAsh,
    ...(firstDefeatSupplyAsh > 0 ? { firstDefeatSupplyAsh } : {}),
    salvageLevel: clampedSalvageLevel,
    salvageMultiplier,
    totalAshEarned,
    previousAsh: safePreviousAsh,
    newAshBalance,
    isNewBestTide,
    prevBestTide: safePrevBestTide,
    newBestTide,
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

interface MilestoneCandidate {
  readonly target: MetaMilestoneTarget;
  readonly kindPriority: 0 | 1 | 2;
  readonly order: number;
}

function isBetterMilestoneCandidate(
  candidate: MilestoneCandidate,
  currentBest: MilestoneCandidate | null,
): boolean {
  if (currentBest === null) {
    return true;
  }
  if (candidate.target.cost !== currentBest.target.cost) {
    return candidate.target.cost < currentBest.target.cost;
  }
  if (candidate.kindPriority !== currentBest.kindPriority) {
    return candidate.kindPriority < currentBest.kindPriority;
  }
  return candidate.order < currentBest.order;
}

/**
 * Computes pure, deterministic unlock milestone & progress view models for Settlement and Armory UIs.
 */
export function computeMetaMilestones(
  state: MetaSaveData,
  previousAsh?: number,
): MetaUnlockMilestones {
  const ash = clampInt(state.ash, 0, MAX_SAFE_META_INT);
  const safePreviousAsh =
    previousAsh !== undefined && Number.isFinite(previousAsh)
      ? Math.min(ash, clampInt(previousAsh, 0, MAX_SAFE_META_INT))
      : null;

  const unlockedTurrets = new Set<TurretId>();
  forEachSafeArrayElement(state.unlockedTurretIds, (id) => {
    if (isValidTurretId(id)) {
      unlockedTurrets.add(id);
      if (unlockedTurrets.size >= META_TURRET_UNLOCKS.length) {
        return false;
      }
    }
    return undefined;
  });

  const unlockedCards = new Set<string>();
  forEachSafeArrayElement(state.unlockedCardIds, (id) => {
    if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, id)) {
      unlockedCards.add(id);
      if (unlockedCards.size >= META_CARD_UNLOCKS.length) {
        return false;
      }
    }
    return undefined;
  });

  let affordableCount = 0;
  let newlyAffordableCount = 0;
  const affordableTurretNames: string[] = [];

  let bestLockedTurret: MilestoneCandidate | null = null;
  let bestCheapest: MilestoneCandidate | null = null;

  let unlockedTurretCount = 0;
  for (let i = 0; i < META_TURRET_UNLOCKS.length; i += 1) {
    const entry = META_TURRET_UNLOCKS[i]!;
    if (unlockedTurrets.has(entry.id)) {
      unlockedTurretCount += 1;
      continue;
    }
    const def = TURRET_BY_ID[entry.id];
    const cost = entry.cost;
    const missingAsh = Math.max(0, cost - ash);
    const progressRatio = cost > 0 ? clamp01(ash / cost) : 1;

    if (cost <= ash) {
      affordableCount += 1;
      affordableTurretNames.push(def.name);
      if (safePreviousAsh !== null && cost > safePreviousAsh) {
        newlyAffordableCount += 1;
      }
    }

    const candidate: MilestoneCandidate = {
      target: {
        kind: 'turret',
        id: entry.id,
        name: def.name,
        subtitle: def.subtitle,
        cost,
        missingAsh,
        progressRatio,
      },
      kindPriority: 0,
      order: entry.order,
    };
    if (isBetterMilestoneCandidate(candidate, bestLockedTurret)) {
      bestLockedTurret = candidate;
    }
    if (isBetterMilestoneCandidate(candidate, bestCheapest)) {
      bestCheapest = candidate;
    }
  }

  let unlockedCardCount = 0;
  let totalUnlockableCardCount = 0;
  for (let i = 0; i < META_CARD_UNLOCKS.length; i += 1) {
    const entry = META_CARD_UNLOCKS[i]!;
    if (entry.starter) {
      continue;
    }
    const def = ALL_CARD_BY_ID[entry.id];
    if (!def) {
      continue;
    }
    totalUnlockableCardCount += 1;
    if (unlockedCards.has(entry.id)) {
      unlockedCardCount += 1;
      continue;
    }

    const cost = entry.cost;
    const missingAsh = Math.max(0, cost - ash);
    const progressRatio = cost > 0 ? clamp01(ash / cost) : 1;

    if (cost <= ash) {
      affordableCount += 1;
      if (safePreviousAsh !== null && cost > safePreviousAsh) {
        newlyAffordableCount += 1;
      }
    }

    const candidate: MilestoneCandidate = {
      target: {
        kind: 'card',
        id: entry.id,
        name: def.name,
        subtitle: '规则卡',
        cost,
        missingAsh,
        progressRatio,
      },
      kindPriority: 1,
      order: entry.order,
    };
    if (isBetterMilestoneCandidate(candidate, bestCheapest)) {
      bestCheapest = candidate;
    }
  }

  let bonuses: MetaSaveData['bonusLevels'] | null = null;
  try {
    const rawBonusLevels = state.bonusLevels;
    if (
      rawBonusLevels !== null &&
      typeof rawBonusLevels === 'object' &&
      !Array.isArray(rawBonusLevels)
    ) {
      bonuses = rawBonusLevels;
    }
  } catch {
    bonuses = null;
  }
  let bonusLevelsEarned = 0;
  let bonusLevelsTotal = 0;
  for (let i = 0; i < META_BONUSES.length; i += 1) {
    const def = META_BONUSES[i]!;
    bonusLevelsTotal += def.maxLevel;
    let rawLevel = 0;
    if (bonuses !== null) {
      try {
        if (Object.prototype.hasOwnProperty.call(bonuses, def.id)) {
          rawLevel = bonuses[def.id];
        }
      } catch {
        rawLevel = 0;
      }
    }
    const level = clampInt(rawLevel, 0, def.maxLevel);
    bonusLevelsEarned += level;

    const nextCost = getMetaBonusNextCost(def.id, level);
    if (nextCost === null) {
      continue;
    }
    const missingAsh = Math.max(0, nextCost - ash);
    const progressRatio = nextCost > 0 ? clamp01(ash / nextCost) : 1;

    if (nextCost <= ash) {
      affordableCount += 1;
      if (safePreviousAsh !== null && nextCost > safePreviousAsh) {
        newlyAffordableCount += 1;
      }
    }

    const candidate: MilestoneCandidate = {
      target: {
        kind: 'bonus',
        id: def.id,
        name: def.name,
        subtitle: `Lv.${level + 1}`,
        cost: nextCost,
        missingAsh,
        progressRatio,
      },
      kindPriority: 2,
      order: i,
    };
    if (isBetterMilestoneCandidate(candidate, bestCheapest)) {
      bestCheapest = candidate;
    }
  }

  return {
    affordableCount,
    newlyAffordableCount,
    affordableTurretNames,
    nextLockedTurret: bestLockedTurret ? bestLockedTurret.target : null,
    nextCheapestUnlock: bestCheapest ? bestCheapest.target : null,
    unlockedTurretCount,
    totalTurretCount: META_TURRET_UNLOCKS.length,
    unlockedCardCount,
    totalUnlockableCardCount,
    bonusLevelsEarned,
    bonusLevelsTotal,
  };
}
