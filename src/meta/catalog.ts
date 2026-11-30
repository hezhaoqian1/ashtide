import { CARD_BY_ID } from '../data/cards.ts';
import { TURRET_BY_ID } from '../data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../data/types.ts';
import type { RunSummary } from '../sim/types.ts';
import { IMPLEMENTED_UPGRADE_CARDS } from '../sim/upgrades.ts';
import {
  MAX_BEST_TIDE,
  MAX_SAFE_META_INT,
  type MetaBonusDef,
  type MetaBonusId,
  type MetaCardUnlockDef,
  type MetaTurretUnlockDef,
  type RunAshSettlement,
} from './types.ts';

export const STARTER_TURRET_ID: TurretId = 'ashrain';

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
    costs: [40, 75, 120, 180, 260],
  },
  {
    id: 'barrel_calibration',
    name: '膛线定标',
    description: '每级永久 +2.5% 基础弹道伤害',
    perLevelValue: 0.025,
    unitLabel: '% 伤害',
    maxLevel: 5,
    costs: [45, 85, 135, 200, 290],
  },
  {
    id: 'cooling_manifold',
    name: '散热歧管',
    description: '每级永久 +3% 被动散热速率',
    perLevelValue: 0.03,
    unitLabel: '% 散热',
    maxLevel: 5,
    costs: [40, 75, 120, 180, 260],
  },
  {
    id: 'ash_salvage',
    name: '灰烬收集器',
    description: '每级结算灰烬收益 +10%',
    perLevelValue: 0.1,
    unitLabel: '% 灰烬',
    maxLevel: 4,
    costs: [50, 100, 175, 275],
  },
] as const;

export const META_BONUS_BY_ID: Readonly<Record<MetaBonusId, MetaBonusDef>> = {
  hull_reinforce: META_BONUSES[0]!,
  barrel_calibration: META_BONUSES[1]!,
  cooling_manifold: META_BONUSES[2]!,
  ash_salvage: META_BONUSES[3]!,
};

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  const truncated = Math.trunc(value);
  if (truncated < min) {
    return min;
  }
  if (truncated > max) {
    return max;
  }
  return truncated;
}

export function isValidTurretId(id: unknown): id is TurretId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(TURRET_BY_ID, id);
}

export function isValidMetaCardId(id: unknown): id is string {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(CARD_BY_ID, id);
}

export function getMetaBonusNextCost(id: MetaBonusId, level: number): number | null {
  const def = META_BONUS_BY_ID[id];
  const clamped = clampInt(level, 0, def.maxLevel);
  if (clamped >= def.maxLevel) {
    return null;
  }
  return def.costs[clamped] ?? null;
}

/**
 * Forward-compatible card pool filter:
 * Returns every card in `allCards` that is either NOT gated by an unlockable meta entry
 * OR is present in `unlockedCardIds`.
 * Any future cards added by `tide-sys` that are not explicitly gated remain automatically eligible.
 */
export function resolveUnlockedUpgradeCards(
  unlockedCardIds: readonly string[],
  allCards: readonly UpgradeCardDef[] = IMPLEMENTED_UPGRADE_CARDS,
): readonly UpgradeCardDef[] {
  const unlockedSet = new Set(unlockedCardIds);
  const resolved: UpgradeCardDef[] = [];
  for (let i = 0; i < allCards.length; i += 1) {
    const card = allCards[i]!;
    if (!META_GATED_CARD_IDS.has(card.id) || unlockedSet.has(card.id)) {
      resolved.push(card);
    }
  }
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

  // Calibrated by tide-sys 180-run headless economy simulation (T1..T20 horde density):
  // T6-T10 average player earns 34..67 Ash/run -> 1st unlock Run 1-2, 2nd turret Run 2-3, full unlock ~Run 14-17.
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
  const totalAshEarned = clampInt(
    Math.round((tideAsh + killAsh + victoryBonusAsh) * salvageMultiplier),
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
