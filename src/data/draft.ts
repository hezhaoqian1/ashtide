/**
 * Deterministic 3-Choice Draft Quality Engine for Ashtide (灰潮).
 * Pure erasable TypeScript with zero runtime dependencies.
 * Guarantees seeded determinism, power-budget parity, and playstyle diversity.
 */

import { RULE_CARD_DRAFT_TIDES } from './types.ts';
import type {
  CardCategory,
  DraftOfferOptions,
  DraftOfferResult,
  DraftRng,
  FieldTuningDef,
  FieldTuningOfferOptions,
  RuleTarget,
  TideDraftKind,
  TurretId,
  UpgradeCardDef,
} from './types.ts';

const DEFAULT_MAX_BUDGET_SPREAD = 2;
const BUDGET_EPSILON = 1e-12;

interface IndexedBudget {
  readonly id: string;
  readonly budget: number;
}

function pickRandomIndex(rng: DraftRng, length: number): number {
  const raw = rng.next();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
  return Math.min(length - 1, Math.floor(clamped * length));
}

function deduplicateById(cards: readonly UpgradeCardDef[]): UpgradeCardDef[] {
  const seen = new Set<string>();
  const unique: UpgradeCardDef[] = [];
  for (const card of cards) {
    if (!seen.has(card.id)) {
      seen.add(card.id);
      unique.push(card);
    }
  }
  return unique;
}

function sortCardBudgets(cards: readonly UpgradeCardDef[]): IndexedBudget[] {
  return cards
    .map((card) => ({ id: card.id, budget: card.draftPolicy.powerBudget }))
    .sort((a, b) => {
      const aFinite = Number.isFinite(a.budget);
      const bFinite = Number.isFinite(b.budget);
      if (aFinite && bFinite) {
        return a.budget - b.budget;
      }
      if (aFinite) {
        return -1;
      }
      if (bFinite) {
        return 1;
      }
      return 0;
    });
}

function computeMinAchievableSpread(
  pool: readonly UpgradeCardDef[],
  targetCount: number,
): number {
  if (targetCount <= 1 || pool.length < targetCount) {
    return 0;
  }
  const sortedBudgets = pool
    .map((card) => card.draftPolicy.powerBudget)
    .filter((budget) => Number.isFinite(budget))
    .sort((a, b) => a - b);

  if (sortedBudgets.length < targetCount) {
    return 0;
  }

  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= sortedBudgets.length - targetCount; i++) {
    const lo = sortedBudgets[i];
    const hi = sortedBudgets[i + targetCount - 1];
    if (lo !== undefined && hi !== undefined) {
      const spread = hi - lo;
      if (spread < best) {
        best = spread;
      }
    }
  }
  return Number.isFinite(best) ? best : 0;
}

/**
 * Checks in O(N) via a sliding window over sorted budgets whether `remainingNeeded`
 * additional cards (excluding `skipId`) can complete an offer whose total budget spread
 * stays within `maxSpread`.
 */
function canCompleteWithinSpreadSkipping(
  minPicked: number,
  maxPicked: number,
  sortedBudgets: readonly IndexedBudget[],
  skipId: string,
  remainingNeeded: number,
  maxSpread: number,
): boolean {
  if (!Number.isFinite(minPicked) || !Number.isFinite(maxPicked)) {
    return false;
  }
  const availableCount = sortedBudgets.length - 1;
  if (remainingNeeded <= 0) {
    return maxPicked - minPicked <= maxSpread + BUDGET_EPSILON;
  }
  if (availableCount < remainingNeeded) {
    return false;
  }
  if (maxSpread === Number.POSITIVE_INFINITY) {
    return true;
  }
  if (maxPicked - minPicked > maxSpread + BUDGET_EPSILON) {
    return false;
  }

  let skipIdx = -1;
  for (let i = 0; i < sortedBudgets.length; i++) {
    if (sortedBudgets[i]?.id === skipId) {
      skipIdx = i;
      break;
    }
  }
  if (skipIdx === -1) {
    return false;
  }

  const maxStart = availableCount - remainingNeeded;
  for (let start = 0; start <= maxStart; start++) {
    const loEntry = sortedBudgets[start < skipIdx ? start : start + 1];
    const hiPos = start + remainingNeeded - 1;
    const hiEntry = sortedBudgets[hiPos < skipIdx ? hiPos : hiPos + 1];
    if (loEntry === undefined || hiEntry === undefined) {
      continue;
    }
    if (!Number.isFinite(loEntry.budget) || !Number.isFinite(hiEntry.budget)) {
      continue;
    }
    const span = Math.max(maxPicked, hiEntry.budget) - Math.min(minPicked, loEntry.budget);
    if (span <= maxSpread + BUDGET_EPSILON) {
      return true;
    }
  }

  return false;
}

function summarizeOffer(choices: readonly UpgradeCardDef[]): DraftOfferResult {
  if (choices.length === 0) {
    return {
      choices,
      budgetSpread: 0,
      distinctCategories: 0,
      distinctRuleTargets: 0,
    };
  }

  let minBudget = Number.POSITIVE_INFINITY;
  let maxBudget = Number.NEGATIVE_INFINITY;
  const categories = new Set<CardCategory>();
  const ruleTargets = new Set<RuleTarget>();

  for (const card of choices) {
    const budget = card.draftPolicy.powerBudget;
    if (Number.isFinite(budget)) {
      if (budget < minBudget) {
        minBudget = budget;
      }
      if (budget > maxBudget) {
        maxBudget = budget;
      }
    }
    categories.add(card.category);
    ruleTargets.add(card.ruleHook.targetRule);
  }

  return {
    choices,
    budgetSpread:
      Number.isFinite(minBudget) && Number.isFinite(maxBudget) ? maxBudget - minBudget : 0,
    distinctCategories: categories.size,
    distinctRuleTargets: ruleTargets.size,
  };
}

/**
 * Filters cards eligible to appear in a draft offer for the given turret, tide,
 * currently owned stack counts, and owned exclusive groups.
 * Also infers occupied exclusive groups from owned cards present in `cards`.
 */
export function filterEligibleCards(
  cards: readonly UpgradeCardDef[],
  turretId: TurretId,
  tideNumber: number,
  ownedStacks: ReadonlyMap<string, number>,
  ownedExclusiveGroups?: ReadonlySet<string>,
): UpgradeCardDef[] {
  const ownedGroupOwners = new Map<string, Set<string>>();
  for (const card of cards) {
    const group = card.draftPolicy.exclusiveGroup;
    if (group === undefined) {
      continue;
    }
    const stacks = ownedStacks.get(card.id) ?? 0;
    if (stacks > 0) {
      let owners = ownedGroupOwners.get(group);
      if (owners === undefined) {
        owners = new Set<string>();
        ownedGroupOwners.set(group, owners);
      }
      owners.add(card.id);
    }
  }

  return cards.filter((card) => {
    const policy = card.draftPolicy;
    if (!(policy.minTide <= tideNumber)) {
      return false;
    }
    if (policy.excludedTurrets !== undefined && policy.excludedTurrets.includes(turretId)) {
      return false;
    }
    const currentStacks = ownedStacks.get(card.id) ?? 0;
    if (!(currentStacks < policy.maxStacks)) {
      return false;
    }
    const group = policy.exclusiveGroup;
    if (group !== undefined) {
      const owners = ownedGroupOwners.get(group);
      const cardAlreadyOwnsGroup = currentStacks > 0;
      if (ownedExclusiveGroups !== undefined && ownedExclusiveGroups.has(group) && !cardAlreadyOwnsGroup) {
        return false;
      }
      if (owners !== undefined) {
        for (const ownerId of owners) {
          if (ownerId !== card.id) {
            return false;
          }
        }
      }
    }
    return true;
  });
}

/**
 * Generates a deterministic draft offer that balances power-budget parity
 * (budgetSpread <= maxBudgetSpread whenever the eligible pool permits) and
 * playstyle diversity (preferring distinct categories and distinct rule targets).
 */
export function generateDraftOffer(options: DraftOfferOptions): DraftOfferResult {
  const requestedCount = Number.isFinite(options.offerCount)
    ? Math.max(0, Math.floor(options.offerCount))
    : 0;

  if (requestedCount === 0) {
    return summarizeOffer([]);
  }

  const eligible = deduplicateById(
    filterEligibleCards(
      options.cards,
      options.turretId,
      options.tideNumber,
      options.ownedStacks,
      options.ownedExclusiveGroups,
    ),
  );

  if (eligible.length === 0) {
    return summarizeOffer([]);
  }

  const targetCount = Math.min(requestedCount, eligible.length);
  const requestedSpread =
    options.maxBudgetSpread === undefined || Number.isNaN(options.maxBudgetSpread)
      ? DEFAULT_MAX_BUDGET_SPREAD
      : Math.max(0, options.maxBudgetSpread);

  const minAchievableSpread = computeMinAchievableSpread(eligible, targetCount);
  const effectiveMaxSpread = Math.max(requestedSpread, minAchievableSpread);

  // Select anchor randomly from cards that can participate in a valid budget band
  const sortedEligible = sortCardBudgets(eligible);
  const viableAnchors = eligible.filter((candidate) => {
    const budget = candidate.draftPolicy.powerBudget;
    return canCompleteWithinSpreadSkipping(
      budget,
      budget,
      sortedEligible,
      candidate.id,
      targetCount - 1,
      effectiveMaxSpread,
    );
  });

  const anchorPool = viableAnchors.length > 0 ? viableAnchors : eligible;
  const anchor = anchorPool[pickRandomIndex(options.rng, anchorPool.length)];
  if (anchor === undefined) {
    return summarizeOffer([]);
  }

  const choices: UpgradeCardDef[] = [anchor];
  let remaining = eligible.filter((card) => card.id !== anchor.id);
  let minPicked = anchor.draftPolicy.powerBudget;
  let maxPicked = anchor.draftPolicy.powerBudget;

  const categoryCounts = new Map<CardCategory, number>([[anchor.category, 1]]);
  const ruleTargetCounts = new Map<RuleTarget, number>([[anchor.ruleHook.targetRule, 1]]);

  while (choices.length < targetCount && remaining.length > 0) {
    const remainingNeededAfterThis = targetCount - choices.length - 1;
    const sortedRemaining = sortCardBudgets(remaining);

    const budgetViable = remaining.filter((candidate) => {
      const budget = candidate.draftPolicy.powerBudget;
      const nextMin = Math.min(minPicked, budget);
      const nextMax = Math.max(maxPicked, budget);
      return canCompleteWithinSpreadSkipping(
        nextMin,
        nextMax,
        sortedRemaining,
        candidate.id,
        remainingNeededAfterThis,
        effectiveMaxSpread,
      );
    });

    const stepPool = budgetViable.length > 0 ? budgetViable : remaining;

    let bestTier = -1;
    let bestCatCount = Number.POSITIVE_INFINITY;
    let bestRuleCount = Number.POSITIVE_INFINITY;
    let bestCandidates: UpgradeCardDef[] = [];

    for (const candidate of stepPool) {
      const catCount = categoryCounts.get(candidate.category) ?? 0;
      const ruleCount = ruleTargetCounts.get(candidate.ruleHook.targetRule) ?? 0;
      const tier = (catCount === 0 ? 1 : 0) + (ruleCount === 0 ? 1 : 0);

      if (
        tier > bestTier ||
        (tier === bestTier && catCount < bestCatCount) ||
        (tier === bestTier && catCount === bestCatCount && ruleCount < bestRuleCount)
      ) {
        bestTier = tier;
        bestCatCount = catCount;
        bestRuleCount = ruleCount;
        bestCandidates = [candidate];
      } else if (
        tier === bestTier &&
        catCount === bestCatCount &&
        ruleCount === bestRuleCount
      ) {
        bestCandidates.push(candidate);
      }
    }

    const picked = bestCandidates[pickRandomIndex(options.rng, bestCandidates.length)];
    if (picked === undefined) {
      break;
    }

    choices.push(picked);
    remaining = remaining.filter((card) => card.id !== picked.id);

    const pickedBudget = picked.draftPolicy.powerBudget;
    if (Number.isFinite(pickedBudget)) {
      minPicked = Number.isFinite(minPicked) ? Math.min(minPicked, pickedBudget) : pickedBudget;
      maxPicked = Number.isFinite(maxPicked) ? Math.max(maxPicked, pickedBudget) : pickedBudget;
    }

    categoryCounts.set(picked.category, (categoryCounts.get(picked.category) ?? 0) + 1);
    ruleTargetCounts.set(
      picked.ruleHook.targetRule,
      (ruleTargetCounts.get(picked.ruleHook.targetRule) ?? 0) + 1,
    );
  }

  return summarizeOffer(choices);
}

/**
 * Returns whether clearing `clearedTideNumber` (1..19) offers a full rule-rewriting card draft
 * or a lightweight field-tuning (maintenance/stat) 3-choice draft.
 */
export function getTideDraftKind(clearedTideNumber: number): TideDraftKind {
  return RULE_CARD_DRAFT_TIDES.includes(clearedTideNumber) ? 'rule_card' : 'field_tuning';
}

/**
 * Generates a deterministic offer of distinct minor field-tuning upgrades
 * (offered on non-rule-card tides so every tide clear still delivers a 3-choice reward).
 */
export function generateFieldTuningOffer(
  options: FieldTuningOfferOptions,
): readonly FieldTuningDef[] {
  const requestedCount = Number.isFinite(options.offerCount)
    ? Math.max(0, Math.floor(options.offerCount))
    : 0;
  if (requestedCount === 0 || options.tunings.length === 0) {
    return [];
  }

  if (
    options.tideNumber !== undefined &&
    (!Number.isFinite(options.tideNumber) || options.tideNumber < 1)
  ) {
    return [];
  }
  const tideNum = options.tideNumber;
  const isFullHp =
    options.currentHp !== undefined &&
    options.maxHp !== undefined &&
    Number.isFinite(options.currentHp) &&
    Number.isFinite(options.maxHp) &&
    options.currentHp >= options.maxHp - 1e-6;
  const isShredCapped =
    options.currentArmorShred !== undefined &&
    Number.isFinite(options.currentArmorShred) &&
    options.currentArmorShred >= 1 - 1e-6;

  const getOwnedTuningCount = (id: string): number | null => {
    const counts = options.ownedTuningCounts;
    if (counts === undefined) {
      return 0;
    }
    const raw = counts instanceof Map ? counts.get(id) : (counts as Readonly<Record<string, number>>)[id];
    if (raw === undefined) {
      return 0;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return null;
    }
    return raw;
  };

  const seen = new Set<string>();
  const pool: FieldTuningDef[] = [];
  for (const tuning of options.tunings) {
    if (seen.has(tuning.id)) {
      continue;
    }
    seen.add(tuning.id);

    const minTide = tuning.minTide ?? 1;
    if (tideNum !== undefined && tideNum < minTide) {
      continue;
    }
    const ownedCount = getOwnedTuningCount(tuning.id);
    if (ownedCount === null) {
      continue;
    }
    if (
      tuning.maxStacks !== undefined &&
      (!Number.isFinite(tuning.maxStacks) || ownedCount >= tuning.maxStacks)
    ) {
      continue;
    }
    if (isFullHp && tuning.effect.kind === 'hull_repair') {
      continue;
    }
    if (isShredCapped && tuning.effect.kind === 'armor_penetration') {
      continue;
    }
    pool.push(tuning);
  }

  const targetCount = Math.min(requestedCount, pool.length);
  const picks: FieldTuningDef[] = [];
  for (let i = 0; i < targetCount; i++) {
    const idx = pickRandomIndex(options.rng, pool.length);
    const chosen = pool[idx];
    if (chosen !== undefined) {
      picks.push(chosen);
      pool.splice(idx, 1);
    }
  }
  return picks;
}
