/**
 * Deterministic 3-Choice Draft Quality Engine (v2) for Ashtide (灰潮).
 * Pure erasable TypeScript with zero runtime dependencies.
 * Guarantees seeded determinism, power-budget parity, burn-source & conflict gating,
 * anti-repeat / dry-streak slot pity, and balanced category diversity across 20- and 40-card pools.
 */

import { TURRET_BY_ID } from './turrets.ts';
import { RULE_CARD_DRAFT_TIDES } from './types.ts';
import type {
  CardCategory,
  CardEligibilityContext,
  DraftableCardDef,
  DraftCategoryBalanceMode,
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
const CATEGORY_IMBALANCE_RATIO_THRESHOLD = 1.5;
const CONFLICT_COMPENSATION_MIN_BIDIR_DEGREE = 3;
const CONFLICT_COMPENSATION_SLOT_EXPONENT_SCALE = 1.25;
const CONFLICT_COMPENSATION_MAX_WEIGHT = 1.8;
const CONFLICT_COMPENSATION_MAX_BLOCK_FRACTION = 0.45;

export const BURN_SOURCE_EFFECT_KINDS: ReadonlySet<string> = new Set([
  'ember_detonator_charges',
  'slag_mine_stake_deploy',
]);

/**
 * Canonical negative status-source card IDs (#11/#23/#25/#47/#60 slow, #28 rupture,
 * #27/#36/#57 burn/ember charges, #42 arc anchor, #46 shred resonance).
 */
export const STATUS_SOURCE_CARD_IDS: readonly string[] = [
  'ballistics-gravity-tether',
  'chassis-quench-discharge',
  'chassis-slag-bleed-cooler',
  'ballistics-skewer-rupture',
  'ballistics-ember-detonator',
  'ballistics-arc-conductor',
  'ballistics-shred-resonance',
  'ballistics-slag-mine-stake',
  'tide-kiln-draft-bellows',
  'chassis-twin-beam-filament',
  'tide-gravity-barricade-rig',
];

export const STATUS_SOURCE_EFFECT_KINDS: ReadonlySet<string> = new Set([
  'impact_snare_anchor',
  'quench_discharge_cone',
  'slag_bleed_heat_band',
  'skewer_rupture_ramp',
  'ember_detonator_charges',
  'arc_conductor_web',
  'shred_resonance_arc',
  'slag_mine_stake_deploy',
  'kiln_draft_bellows_tide',
  'twin_beam_filament',
  'gravity_barricade_rig',
]);

const BURN_SOURCE_CARD_IDS: readonly string[] = [
  'ballistics-ember-detonator',
  'ballistics-slag-mine-stake',
];

const NON_BURN_STATUS_SOURCE_CARD_IDS: readonly string[] = [
  'ballistics-gravity-tether',
  'chassis-quench-discharge',
  'chassis-slag-bleed-cooler',
  'ballistics-skewer-rupture',
  'ballistics-ember-detonator',
  'ballistics-arc-conductor',
  'ballistics-shred-resonance',
  'tide-kiln-draft-bellows',
  'chassis-twin-beam-filament',
  'tide-gravity-barricade-rig',
];

interface IndexedBudget {
  readonly id: string;
  readonly budget: number;
}

interface PreparedEligibilityState {
  readonly hasBurnSource: boolean;
  readonly hasStatusSource: boolean;
  readonly ownedIds: ReadonlySet<string>;
  readonly ownedGroupOwners: ReadonlyMap<string, ReadonlySet<string>>;
  readonly ownedConflictBlockedIds: ReadonlySet<string>;
  readonly customGate?: (card: DraftableCardDef) => boolean;
}

function pickRandomIndex(rng: DraftRng, length: number): number {
  const raw = rng.next();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
  return Math.min(length - 1, Math.floor(clamped * length));
}

function pickWeightedCard<TCard extends DraftableCardDef>(
  rng: DraftRng,
  candidates: readonly TCard[],
  weights: ReadonlyMap<string, number> | undefined,
): TCard | undefined {
  if (candidates.length === 0) {
    return undefined;
  }
  if (weights === undefined) {
    return candidates[pickRandomIndex(rng, candidates.length)];
  }
  let totalWeight = 0;
  for (const card of candidates) {
    const rawW = weights.get(card.id);
    totalWeight += rawW !== undefined && Number.isFinite(rawW) && rawW > 0 ? rawW : 1;
  }
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
    return candidates[pickRandomIndex(rng, candidates.length)];
  }
  const raw = rng.next();
  const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
  const target = clamped * totalWeight;
  let cumulative = 0;
  for (const card of candidates) {
    const rawW = weights.get(card.id);
    const w = rawW !== undefined && Number.isFinite(rawW) && rawW > 0 ? rawW : 1;
    cumulative += w;
    if (cumulative > target) {
      return card;
    }
  }
  return candidates[candidates.length - 1];
}

/**
 * Counts bidirectional conflicts within the currently eligible pool for high-conflict
 * archetype anchors (`bidir >= 3`, matching intra-offer filtering which never filters
 * `exclusiveGroup` intra-offer). Returns `undefined` when no eligible card reaches
 * the threshold (preserving bit-exact uniform picking on the 20-card core pool).
 */
function computeBidirectionalConflictDegrees<TCard extends DraftableCardDef>(
  eligible: readonly TCard[],
): ReadonlyMap<string, number> | undefined {
  const n = eligible.length;
  if (n <= 1) {
    return undefined;
  }
  let degrees: Map<string, number> | undefined;

  for (let i = 0; i < n; i++) {
    const a = eligible[i]!;
    let bidir = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) {
        continue;
      }
      if (cardsConflictBidirectionally(a, eligible[j]!)) {
        bidir += 1;
      }
    }
    if (bidir >= CONFLICT_COMPENSATION_MIN_BIDIR_DEGREE) {
      if (degrees === undefined) {
        degrees = new Map<string, number>();
      }
      degrees.set(a.id, bidir);
    }
  }

  return degrees;
}

/**
 * Computes slot-indexed inverse-survival weights for slots `slotIndex >= 1`, where
 * sequential intra-offer conflict filtering has removed conflicting cards with
 * approximate survival `(1 - bidir / (n - 1)) ^ slotIndex`. Slot 0 stays strictly
 * uniform so high-conflict anchors are de-starved without over-offering.
 */
function computeSlotConflictWeights(
  bidirDegrees: ReadonlyMap<string, number> | undefined,
  eligibleCount: number,
  slotIndex: number,
): ReadonlyMap<string, number> | undefined {
  if (bidirDegrees === undefined || eligibleCount <= 1 || slotIndex < 1) {
    return undefined;
  }
  const denom = eligibleCount - 1;
  const minSurvival = 1 / CONFLICT_COMPENSATION_MAX_WEIGHT;
  const exponent = slotIndex * CONFLICT_COMPENSATION_SLOT_EXPONENT_SCALE;
  const weights = new Map<string, number>();
  for (const [id, bidir] of bidirDegrees.entries()) {
    const blockFrac = Math.min(CONFLICT_COMPENSATION_MAX_BLOCK_FRACTION, bidir / denom);
    const survival = Math.max(minSurvival, Math.pow(1 - blockFrac, exponent));
    weights.set(id, Math.min(CONFLICT_COMPENSATION_MAX_WEIGHT, 1 / survival));
  }
  return weights;
}

function toReadonlySet(input?: ReadonlySet<string> | readonly string[]): ReadonlySet<string> | undefined {
  if (input === undefined) {
    return undefined;
  }
  if (Array.isArray(input)) {
    return input.length > 0 ? new Set(input) : undefined;
  }
  const setInput = input as ReadonlySet<string>;
  return setInput.size > 0 ? setInput : undefined;
}

function deduplicateById<TCard extends DraftableCardDef>(cards: readonly TCard[]): TCard[] {
  const seen = new Set<string>();
  const unique: TCard[] = [];
  for (const card of cards) {
    if (!seen.has(card.id)) {
      seen.add(card.id);
      unique.push(card);
    }
  }
  return unique;
}

function sortCardBudgets<TCard extends DraftableCardDef>(cards: readonly TCard[]): IndexedBudget[] {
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

function computeMinAchievableSpread<TCard extends DraftableCardDef>(
  pool: readonly TCard[],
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

function summarizeOffer<TCard extends DraftableCardDef>(
  choices: readonly TCard[],
): DraftOfferResult<TCard> {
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

function cardProvidesBurnSource(card: DraftableCardDef): boolean {
  const effects = card.ruleHook?.effects;
  if (!Array.isArray(effects)) {
    return false;
  }
  for (const eff of effects) {
    if (eff === null || eff === undefined || typeof eff !== 'object') {
      continue;
    }
    if (!BURN_SOURCE_EFFECT_KINDS.has(eff.kind)) {
      continue;
    }
    const rec = eff as Readonly<Record<string, unknown>>;
    const dur = rec['burnDurationSec'];
    const dps = rec['burnDps'];
    if (
      typeof dur === 'number' &&
      Number.isFinite(dur) &&
      dur > 0 &&
      typeof dps === 'number' &&
      Number.isFinite(dps) &&
      dps > 0
    ) {
      return true;
    }
  }
  return false;
}

function cardProvidesNonBurnStatusSource(card: DraftableCardDef): boolean {
  const effects = card.ruleHook?.effects;
  if (!Array.isArray(effects)) {
    return false;
  }
  for (const eff of effects) {
    if (eff === null || eff === undefined || typeof eff !== 'object') {
      continue;
    }
    const rec = eff as Readonly<Record<string, unknown>>;
    switch (eff.kind) {
      case 'impact_snare_anchor': {
        const dur = rec['durationSec'];
        const slow = rec['slowSpeedMultiplier'];
        if (
          typeof dur === 'number' &&
          Number.isFinite(dur) &&
          dur > 0 &&
          typeof slow === 'number' &&
          Number.isFinite(slow) &&
          slow > 0 &&
          slow < 1
        ) {
          return true;
        }
        break;
      }
      case 'quench_discharge_cone': {
        const dur = rec['slowDurationSec'];
        const slow = rec['slowSpeedMultiplier'];
        if (
          typeof dur === 'number' &&
          Number.isFinite(dur) &&
          dur > 0 &&
          typeof slow === 'number' &&
          Number.isFinite(slow) &&
          slow > 0 &&
          slow < 1
        ) {
          return true;
        }
        break;
      }
      case 'slag_bleed_heat_band': {
        const slow = rec['slowSpeedMultiplier'];
        if (typeof slow === 'number' && Number.isFinite(slow) && slow > 0 && slow < 1) {
          return true;
        }
        break;
      }
      case 'skewer_rupture_ramp': {
        const dur = rec['ruptureDurationSec'];
        const bonus = rec['ruptureIncomingBonus'];
        if (
          typeof dur === 'number' &&
          Number.isFinite(dur) &&
          dur > 0 &&
          typeof bonus === 'number' &&
          Number.isFinite(bonus) &&
          bonus > 0
        ) {
          return true;
        }
        break;
      }
      case 'ember_detonator_charges': {
        const dur = rec['chargeDurationSec'];
        const maxCharges = rec['maxChargesPerTarget'];
        if (
          typeof dur === 'number' &&
          Number.isFinite(dur) &&
          dur > 0 &&
          typeof maxCharges === 'number' &&
          Number.isFinite(maxCharges) &&
          maxCharges > 0
        ) {
          return true;
        }
        break;
      }
      case 'arc_conductor_web': {
        const dur = rec['anchorDurationSec'];
        const maxAnchors = rec['maxGlobalAnchors'];
        if (
          typeof dur === 'number' &&
          Number.isFinite(dur) &&
          dur > 0 &&
          typeof maxAnchors === 'number' &&
          Number.isFinite(maxAnchors) &&
          maxAnchors > 0
        ) {
          return true;
        }
        break;
      }
      case 'shred_resonance_arc': {
        const dur = rec['debuffDurationSec'];
        const red = rec['shieldMitigationReduction'];
        if (
          typeof dur === 'number' &&
          Number.isFinite(dur) &&
          dur > 0 &&
          typeof red === 'number' &&
          Number.isFinite(red) &&
          red > 0
        ) {
          return true;
        }
        break;
      }
      case 'kiln_draft_bellows_tide': {
        const dur = rec['burnDurationSec'];
        const dps = rec['burnDps'];
        if (
          typeof dur === 'number' &&
          Number.isFinite(dur) &&
          dur > 0 &&
          typeof dps === 'number' &&
          Number.isFinite(dps) &&
          dps > 0
        ) {
          return true;
        }
        break;
      }
      case 'twin_beam_filament':
      case 'gravity_barricade_rig': {
        const slow = rec['slowSpeedMultiplier'];
        if (typeof slow === 'number' && Number.isFinite(slow) && slow > 0 && slow < 1) {
          return true;
        }
        break;
      }
      default:
        break;
    }
  }
  return false;
}

/**
 * Returns whether a single card definition provides any of the 6 negative status families
 * recognized by `draftPolicy.requiresStatusSource === true` (burn/ember charges, slow/snare,
 * rupture vulnerability, arc anchor, or shred resonance debuff).
 */
export function cardProvidesStatusSource(card: DraftableCardDef): boolean {
  return cardProvidesBurnSource(card) || cardProvidesNonBurnStatusSource(card);
}

/**
 * Returns whether the turret + currently owned cards provide an active burn source
 * satisfying `draftPolicy.requiresBurnSource === true` (native burn turret or owned
 * burn-zone-creating card such as ember_detonator_charges / slag_mine_stake_deploy).
 */
export function hasBuildBurnSource(
  turretId: TurretId,
  ownedStacks: ReadonlyMap<string, number>,
  catalog?: readonly DraftableCardDef[],
  ownedCardIds?: ReadonlySet<string>,
): boolean {
  const turret =
    typeof turretId === 'string' && Object.prototype.hasOwnProperty.call(TURRET_BY_ID, turretId)
      ? TURRET_BY_ID[turretId]
      : undefined;
  if (
    turret !== undefined &&
    Number.isFinite(turret.stats.burnDurationSec) &&
    turret.stats.burnDurationSec > 0 &&
    Number.isFinite(turret.stats.burnDps) &&
    turret.stats.burnDps > 0
  ) {
    return true;
  }

  let catalogIds: Set<string> | undefined;
  if (catalog !== undefined) {
    catalogIds = new Set<string>();
    for (const card of catalog) {
      catalogIds.add(card.id);
      const stacks = ownedStacks.get(card.id) ?? 0;
      const isOwned = (Number.isFinite(stacks) && stacks > 0) || (ownedCardIds?.has(card.id) ?? false);
      if (isOwned && cardProvidesBurnSource(card)) {
        return true;
      }
    }
  }

  for (const id of BURN_SOURCE_CARD_IDS) {
    if (catalogIds !== undefined && catalogIds.has(id)) {
      continue;
    }
    const stacks = ownedStacks.get(id) ?? 0;
    if ((Number.isFinite(stacks) && stacks > 0) || (ownedCardIds?.has(id) ?? false)) {
      return true;
    }
  }

  return false;
}

function hasBuildNonBurnStatusSource(
  ownedStacks: ReadonlyMap<string, number>,
  catalog?: readonly DraftableCardDef[],
  ownedCardIds?: ReadonlySet<string>,
): boolean {
  let catalogIds: Set<string> | undefined;
  if (catalog !== undefined) {
    catalogIds = new Set<string>();
    for (const card of catalog) {
      catalogIds.add(card.id);
      const stacks = ownedStacks.get(card.id) ?? 0;
      const isOwned = (Number.isFinite(stacks) && stacks > 0) || (ownedCardIds?.has(card.id) ?? false);
      if (isOwned && cardProvidesNonBurnStatusSource(card)) {
        return true;
      }
    }
  }

  for (const id of NON_BURN_STATUS_SOURCE_CARD_IDS) {
    if (catalogIds !== undefined && catalogIds.has(id)) {
      continue;
    }
    const stacks = ownedStacks.get(id) ?? 0;
    if ((Number.isFinite(stacks) && stacks > 0) || (ownedCardIds?.has(id) ?? false)) {
      return true;
    }
  }

  return false;
}

/**
 * Returns whether the turret + currently owned cards provide an active negative-status source
 * satisfying `draftPolicy.requiresStatusSource === true` (native burn turret such as cinderlob
 * or owned 11-card status-source set: #11/#23/#25/#27/#28/#36/#42/#46/#47/#57/#60 or matching effect).
 */
export function hasBuildStatusSource(
  turretId: TurretId,
  ownedStacks: ReadonlyMap<string, number>,
  catalog?: readonly DraftableCardDef[],
  ownedCardIds?: ReadonlySet<string>,
): boolean {
  return (
    hasBuildBurnSource(turretId, ownedStacks, catalog, ownedCardIds) ||
    hasBuildNonBurnStatusSource(ownedStacks, catalog, ownedCardIds)
  );
}

function cardsConflictBidirectionally(a: DraftableCardDef, b: DraftableCardDef): boolean {
  if (a.id === b.id) {
    return false;
  }
  if (a.draftPolicy.conflictsWithCardIds?.includes(b.id) === true) {
    return true;
  }
  if (b.draftPolicy.conflictsWithCardIds?.includes(a.id) === true) {
    return true;
  }
  return false;
}

function prepareEligibilityState(
  cards: readonly DraftableCardDef[],
  turretId: TurretId,
  ownedStacks: ReadonlyMap<string, number>,
  context?: CardEligibilityContext,
): PreparedEligibilityState {
  const catalog = context?.allCards ?? cards;
  const ownedIds = new Set<string>();
  for (const [id, count] of ownedStacks.entries()) {
    if (Number.isFinite(count) && count > 0) {
      ownedIds.add(id);
    }
  }
  if (context?.ownedCardIds !== undefined) {
    for (const id of context.ownedCardIds) {
      ownedIds.add(id);
    }
  }

  const ownedGroupOwners = new Map<string, Set<string>>();
  const ownedConflictBlockedIds = new Set<string>();

  for (const card of catalog) {
    const isOwned = ownedIds.has(card.id);
    if (!isOwned) {
      continue;
    }
    const group = card.draftPolicy.exclusiveGroup;
    if (group !== undefined) {
      let owners = ownedGroupOwners.get(group);
      if (owners === undefined) {
        owners = new Set<string>();
        ownedGroupOwners.set(group, owners);
      }
      owners.add(card.id);
    }
    const conflicts = card.draftPolicy.conflictsWithCardIds;
    if (conflicts !== undefined) {
      for (const blockedId of conflicts) {
        if (blockedId !== card.id) {
          ownedConflictBlockedIds.add(blockedId);
        }
      }
    }
  }

  const hasBurnSource =
    context?.hasBurnSource !== undefined
      ? context.hasBurnSource
      : hasBuildBurnSource(turretId, ownedStacks, catalog, ownedIds);
  const hasStatusSource =
    context?.hasStatusSource !== undefined
      ? context.hasStatusSource
      : hasBurnSource || hasBuildNonBurnStatusSource(ownedStacks, catalog, ownedIds);

  return {
    hasBurnSource,
    hasStatusSource,
    ownedIds,
    ownedGroupOwners,
    ownedConflictBlockedIds,
    customGate: context?.canDraftCard,
  };
}

function evaluateCardEligibility(
  card: DraftableCardDef,
  turretId: TurretId,
  tideNumber: number,
  ownedStacks: ReadonlyMap<string, number>,
  ownedExclusiveGroups: ReadonlySet<string> | undefined,
  state: PreparedEligibilityState,
): boolean {
  const policy = card.draftPolicy;
  if (!(policy.minTide <= tideNumber)) {
    return false;
  }
  if (policy.excludedTurrets !== undefined && policy.excludedTurrets.includes(turretId)) {
    return false;
  }
  const currentStacks = Math.max(ownedStacks.get(card.id) ?? 0, state.ownedIds.has(card.id) ? 1 : 0);
  if (!(currentStacks < policy.maxStacks)) {
    return false;
  }
  if (policy.requiresBurnSource === true && !state.hasBurnSource) {
    return false;
  }
  if (policy.requiresStatusSource === true && !state.hasStatusSource) {
    return false;
  }
  if (state.ownedConflictBlockedIds.has(card.id)) {
    return false;
  }
  const ownConflicts = policy.conflictsWithCardIds;
  if (ownConflicts !== undefined) {
    for (const conflictId of ownConflicts) {
      if (conflictId !== card.id && state.ownedIds.has(conflictId)) {
        return false;
      }
    }
  }
  const group = policy.exclusiveGroup;
  if (group !== undefined) {
    const owners = state.ownedGroupOwners.get(group);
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
  if (state.customGate !== undefined && !state.customGate(card)) {
    return false;
  }
  return true;
}

/**
 * Single-card eligibility predicate sharing 1:1 logic with `filterEligibleCards`.
 * Requires the full card catalog (`allCards`) so reverse `conflictsWithCardIds`,
 * `exclusiveGroup` inference, and owned burn-source cards are never silently dropped.
 */
export function canDraftCard(
  card: DraftableCardDef,
  allCards: readonly DraftableCardDef[],
  turretId: TurretId,
  tideNumber: number,
  ownedStacks: ReadonlyMap<string, number>,
  ownedExclusiveGroups?: ReadonlySet<string>,
  context?: CardEligibilityContext,
): boolean {
  const effectiveContext: CardEligibilityContext =
    context === undefined
      ? { allCards }
      : { ...context, allCards: context.allCards ?? allCards };
  const state = prepareEligibilityState(allCards, turretId, ownedStacks, effectiveContext);
  return evaluateCardEligibility(card, turretId, tideNumber, ownedStacks, ownedExclusiveGroups, state);
}

/**
 * Filters cards eligible to appear in a draft offer for the given turret, tide,
 * currently owned stack counts, owned exclusive groups, burn-source requirements,
 * and bidirectional card-ID conflicts.
 */
export function filterEligibleCards<TCard extends DraftableCardDef = UpgradeCardDef>(
  cards: readonly TCard[],
  turretId: TurretId,
  tideNumber: number,
  ownedStacks: ReadonlyMap<string, number>,
  ownedExclusiveGroups?: ReadonlySet<string>,
  context?: CardEligibilityContext,
): TCard[] {
  const state = prepareEligibilityState(cards, turretId, ownedStacks, context);
  return cards.filter((card) =>
    evaluateCardEligibility(card, turretId, tideNumber, ownedStacks, ownedExclusiveGroups, state),
  );
}

function isPoolCategoryImbalanced<TCard extends DraftableCardDef>(cards: readonly TCard[]): boolean {
  const counts = new Map<CardCategory, number>();
  for (const card of cards) {
    counts.set(card.category, (counts.get(card.category) ?? 0) + 1);
  }
  if (counts.size <= 1) {
    return false;
  }
  let minCount = Number.POSITIVE_INFINITY;
  let maxCount = 0;
  for (const count of counts.values()) {
    if (count < minCount) {
      minCount = count;
    }
    if (count > maxCount) {
      maxCount = count;
    }
  }
  return minCount > 0 && maxCount > minCount * CATEGORY_IMBALANCE_RATIO_THRESHOLD + 1e-9;
}

function resolveUseProportionalMode<TCard extends DraftableCardDef>(
  mode: DraftCategoryBalanceMode | undefined,
  inputCards: readonly TCard[],
): boolean {
  if (mode === 'proportional') {
    return true;
  }
  if (mode === 'strict') {
    return false;
  }
  return isPoolCategoryImbalanced(inputCards);
}

/**
 * Generates a deterministic draft offer that balances power-budget parity
 * (budgetSpread <= maxBudgetSpread whenever the eligible pool permits),
 * burn-source & conflict hygiene, anti-repeat / dry-streak slot pity, and
 * playstyle diversity without starving majority categories on skewed pools.
 */
export function generateDraftOffer<TCard extends DraftableCardDef = UpgradeCardDef>(
  options: DraftOfferOptions<TCard>,
): DraftOfferResult<TCard> {
  const requestedCount = Number.isFinite(options.offerCount)
    ? Math.max(0, Math.floor(options.offerCount))
    : 0;

  if (requestedCount === 0) {
    return summarizeOffer<TCard>([]);
  }

  const eligibilityContext: CardEligibilityContext | undefined =
    options.hasBurnSource !== undefined ||
    options.hasStatusSource !== undefined ||
    options.ownedCardIds !== undefined ||
    options.allCards !== undefined ||
    options.canDraftCard !== undefined
      ? {
          hasBurnSource: options.hasBurnSource,
          hasStatusSource: options.hasStatusSource,
          ownedCardIds: options.ownedCardIds,
          allCards: options.allCards,
          canDraftCard:
            options.canDraftCard !== undefined
              ? (card) => options.canDraftCard!(card as TCard)
              : undefined,
        }
      : undefined;

  const eligible = deduplicateById(
    filterEligibleCards(
      options.cards,
      options.turretId,
      options.tideNumber,
      options.ownedStacks,
      options.ownedExclusiveGroups,
      eligibilityContext,
    ),
  );

  if (eligible.length === 0) {
    return summarizeOffer<TCard>([]);
  }

  const targetCount = Math.min(requestedCount, eligible.length);
  const requestedSpread =
    options.maxBudgetSpread === undefined || Number.isNaN(options.maxBudgetSpread)
      ? DEFAULT_MAX_BUDGET_SPREAD
      : Math.max(0, options.maxBudgetSpread);

  const minAchievableSpread = computeMinAchievableSpread(eligible, targetCount);
  const effectiveMaxSpread = Math.max(requestedSpread, minAchievableSpread);
  const useProportionalCategories = resolveUseProportionalMode(
    options.categoryBalanceMode,
    eligible,
  );
  const recentSet = toReadonlySet(options.recentOfferedCardIds);
  const preferredSet = toReadonlySet(options.preferredCardIds);

  // Select anchor randomly from cards that can participate in a valid conflict-free budget band
  const sortedEligible = sortCardBudgets(eligible);
  const conflictPartnerIds = new Set<string>();
  for (const card of eligible) {
    const conflicts = card.draftPolicy.conflictsWithCardIds;
    if (conflicts !== undefined && conflicts.length > 0) {
      conflictPartnerIds.add(card.id);
      for (const cid of conflicts) {
        if (cid !== card.id) {
          conflictPartnerIds.add(cid);
        }
      }
    }
  }
  const viableAnchors = eligible.filter((candidate) => {
    const budget = candidate.draftPolicy.powerBudget;
    const candidateBudgets = conflictPartnerIds.has(candidate.id)
      ? sortCardBudgets(
          eligible.filter((other) => other.id === candidate.id || !cardsConflictBidirectionally(candidate, other)),
        )
      : sortedEligible;
    return canCompleteWithinSpreadSkipping(
      budget,
      budget,
      candidateBudgets,
      candidate.id,
      targetCount - 1,
      effectiveMaxSpread,
    );
  });

  let anchorPool = viableAnchors.length > 0 ? viableAnchors : eligible;
  if (preferredSet !== undefined) {
    const preferredAnchors = anchorPool.filter((card) => preferredSet.has(card.id));
    if (preferredAnchors.length > 0) {
      anchorPool = preferredAnchors;
    }
  }
  if (recentSet !== undefined) {
    const freshAnchors = anchorPool.filter((card) => !recentSet.has(card.id));
    if (freshAnchors.length > 0) {
      anchorPool = freshAnchors;
    }
  }

  const bidirConflictDegrees = computeBidirectionalConflictDegrees(eligible);
  // [Commit 6V / R70-5] Keep Slot 0 (anchor) strictly uniform: no intra-offer conflict filtering has occurred yet.
  const anchor = anchorPool[pickRandomIndex(options.rng, anchorPool.length)];
  if (anchor === undefined) {
    return summarizeOffer<TCard>([]);
  }

  const choices: TCard[] = [anchor];
  let remaining = eligible.filter((card) => card.id !== anchor.id);
  let minPicked = anchor.draftPolicy.powerBudget;
  let maxPicked = anchor.draftPolicy.powerBudget;

  const categoryCounts = new Map<CardCategory, number>([[anchor.category, 1]]);
  const ruleTargetCounts = new Map<RuleTarget, number>([[anchor.ruleHook.targetRule, 1]]);

  while (choices.length < targetCount && remaining.length > 0) {
    const remainingNeededAfterThis = targetCount - choices.length - 1;

    // Avoid intra-offer bidirectional conflicts whenever non-conflicting cards remain
    const nonConflicting = remaining.filter((candidate) =>
      choices.every((picked) => !cardsConflictBidirectionally(candidate, picked)),
    );
    const conflictSafe = nonConflicting.length > 0 ? nonConflicting : remaining;
    const sortedConflictSafe = sortCardBudgets(conflictSafe);

    const budgetViable = conflictSafe.filter((candidate) => {
      const budget = candidate.draftPolicy.powerBudget;
      const nextMin = Math.min(minPicked, budget);
      const nextMax = Math.max(maxPicked, budget);
      const candidateBudgets = conflictPartnerIds.has(candidate.id)
        ? sortCardBudgets(
            conflictSafe.filter(
              (other) => other.id === candidate.id || !cardsConflictBidirectionally(candidate, other),
            ),
          )
        : sortedConflictSafe;
      return canCompleteWithinSpreadSkipping(
        nextMin,
        nextMax,
        candidateBudgets,
        candidate.id,
        remainingNeededAfterThis,
        effectiveMaxSpread,
      );
    });

    const baseStepPool = budgetViable.length > 0 ? budgetViable : conflictSafe;
    const isLastSlot = choices.length === targetCount - 1;
    const needsSecondCategory = targetCount >= 2 && categoryCounts.size < 2 && isLastSlot;
    const needsSecondRuleTarget = targetCount >= 2 && ruleTargetCounts.size < 2 && isLastSlot;

    let stepPool = baseStepPool;
    if (recentSet !== undefined) {
      const freshPool = baseStepPool.filter((candidate) => !recentSet.has(candidate.id));
      const baseHasCat = baseStepPool.some(
        (candidate) => (categoryCounts.get(candidate.category) ?? 0) === 0,
      );
      const baseHasRule = baseStepPool.some(
        (candidate) => (ruleTargetCounts.get(candidate.ruleHook.targetRule) ?? 0) === 0,
      );
      const freshSatisfiesCat =
        !needsSecondCategory ||
        !baseHasCat ||
        freshPool.some((candidate) => (categoryCounts.get(candidate.category) ?? 0) === 0);
      const freshSatisfiesRule =
        !needsSecondRuleTarget ||
        !baseHasRule ||
        freshPool.some((candidate) => (ruleTargetCounts.get(candidate.ruleHook.targetRule) ?? 0) === 0);
      if (freshPool.length > 0 && freshSatisfiesCat && freshSatisfiesRule) {
        stepPool = freshPool;
      }
    }

    let bestCandidates: TCard[] = [];

    if (useProportionalCategories) {
      // Slot-deferred proportional diversity: enforces >=2 distinct categories & >=2 distinct rule targets
      // on the final slot without starving majority categories or shared targetRules on skewed pools.
      if (needsSecondCategory || needsSecondRuleTarget) {
        let bestTier = -1;
        for (const candidate of stepPool) {
          const catCount = categoryCounts.get(candidate.category) ?? 0;
          const ruleCount = ruleTargetCounts.get(candidate.ruleHook.targetRule) ?? 0;
          const tier =
            (needsSecondCategory && catCount === 0 ? 2 : 0) +
            (needsSecondRuleTarget && ruleCount === 0 ? 2 : 0);

          if (tier > bestTier) {
            bestTier = tier;
            bestCandidates = [candidate];
          } else if (tier === bestTier) {
            bestCandidates.push(candidate);
          }
        }
      } else {
        bestCandidates = stepPool;
      }
    } else {
      let bestTier = -1;
      let bestCatCount = Number.POSITIVE_INFINITY;
      let bestRuleCount = Number.POSITIVE_INFINITY;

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
    }

    const slotWeights = computeSlotConflictWeights(bidirConflictDegrees, eligible.length, choices.length);
    const picked = pickWeightedCard(options.rng, bestCandidates, slotWeights);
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

  // [R22-A1] Fisher-Yates shuffle final offer slots with options.rng so preferredCardIds
  // and greedy step-0 picks never pin to slot 0 (eliminates dumb-bot slot-0 bias).
  for (let i = choices.length - 1; i > 0; i--) {
    const j = pickRandomIndex(options.rng, i + 1);
    const tmp = choices[i]!;
    choices[i] = choices[j]!;
    choices[j] = tmp;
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
    const raw =
      counts instanceof Map
        ? counts.get(id)
        : Object.prototype.hasOwnProperty.call(counts, id)
          ? (counts as Readonly<Record<string, number>>)[id]
          : undefined;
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
    if (!Number.isFinite(minTide) || (tideNum !== undefined && !(minTide <= tideNum))) {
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
