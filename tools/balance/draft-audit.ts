/**
 * Deterministic 3-choice draft quality & fairness auditor for Ashtide (灰潮).
 * Evaluates powerBudget parity, category/ruleTarget diversity, and card offer fairness
 * across all turrets, RULE_CARD_DRAFT_TIDES milestone next-tides, and randomized owned-card prefixes.
 * Pure erasable TypeScript; executes directly under Node 26+.
 */

import { getCliArgs, isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import {
  filterEligibleCards,
  generateDraftOffer,
  hasBuildBurnSource,
  hasBuildStatusSource,
} from '../../src/data/draft.ts';
import { RULE_CARD_DRAFT_TIDES } from '../../src/data/types.ts';
import type { CardCategory, DraftableCardDef, TurretId } from '../../src/data/types.ts';
import { createRng, hashString } from './rng.ts';
import type { GameDataBundle } from './validate.ts';

export interface DraftAuditOptions {
  readonly data: GameDataBundle;
  /** Optional card catalog override (e.g. full 50-card ALL_UPGRADE_CARDS or staged 60-card pool). Defaults to data.cards. */
  readonly cards?: readonly DraftableCardDef[];
  /** Number of draft offers simulated per turret. Default 500. */
  readonly offersPerTurret?: number;
  /** Deterministic PRNG seed. Default 20261129. */
  readonly baseSeed?: number;
}

export interface CategoryOfferDistribution {
  readonly category: CardCategory;
  readonly cardCount: number;
  readonly totalOffers: number;
  readonly meanOffersPerCard: number;
}

export interface CardOfferDistribution {
  readonly cardId: string;
  readonly name: string;
  readonly category: CardCategory;
  readonly powerBudget: number;
  readonly minTide: number;
  readonly eligibleOffers: number;
  readonly expectedOffers: number;
  readonly offerCount: number;
  readonly offerShare: number;
}

export interface TurretDraftAuditStats {
  readonly turretId: TurretId;
  readonly offers: number;
  readonly threeChoiceOffers: number;
  readonly meanBudgetSpread: number;
  readonly maxBudgetSpread: number;
  readonly budgetSpreadLe2Rate: number;
  readonly distinctCategoriesGe2Rate: number;
  readonly distinctRuleTargetsGe2Rate: number;
}

export interface PeerStarvedCard {
  readonly cardId: string;
  readonly name: string;
  readonly offerCount: number;
  readonly eligibleOffers: number;
  readonly offerRate: number;
  readonly peerMeanOffers: number;
  readonly ratio: number;
  readonly conflictCount: number;
}

export interface DraftAuditReport {
  readonly offersPerTurret: number;
  readonly totalOffers: number;
  readonly threeChoiceOffers: number;
  readonly baseSeed: number;
  readonly meanBudgetSpread: number;
  readonly maxBudgetSpread: number;
  readonly budgetSpreadLe2Rate: number;
  readonly distinctCategoriesGe2Rate: number;
  readonly distinctRuleTargetsGe2Rate: number;
  readonly minCardOffers: number;
  readonly maxCardOffers: number;
  readonly maxToMinOfferRatio: number;
  readonly categorySkewRatio: number;
  readonly maxSlotCategorySkewRatio: number;
  readonly deadBurnSourceOffers: number;
  readonly deadStatusSourceOffers: number;
  readonly conflictOffers: number;
  readonly zeroOfferCardIds: readonly string[];
  readonly peerStarvedCards: readonly PeerStarvedCard[];
  readonly byTurret: readonly TurretDraftAuditStats[];
  readonly byCategory: readonly CategoryOfferDistribution[];
  readonly byCard: readonly CardOfferDistribution[];
  readonly fingerprintHash: string;
}

const RULE_DRAFT_NEXT_TIDES: readonly number[] = RULE_CARD_DRAFT_TIDES.map((t) => t + 1);
const MAX_SIMULATED_OWNED_PREFIX = RULE_CARD_DRAFT_TIDES.length - 1;
const DEFAULT_OFFER_COUNT = 3;

export function runDraftAudit(options: DraftAuditOptions): DraftAuditReport {
  const { data } = options;
  const rawCards: readonly DraftableCardDef[] = options.cards ?? data.cards;
  const seenCardIds = new Set<string>();
  const auditCards: DraftableCardDef[] = [];
  for (const card of rawCards) {
    if (seenCardIds.has(card.id)) {
      continue;
    }
    seenCardIds.add(card.id);
    auditCards.push(card);
  }
  const offersPerTurret = options.offersPerTurret ?? 500;
  const baseSeed = options.baseSeed ?? 20261129;

  if (!Number.isInteger(offersPerTurret) || offersPerTurret < 1) {
    throw new RangeError(
      `runDraftAudit: offersPerTurret must be an integer >= 1, got ${offersPerTurret}`,
    );
  }
  if (!Number.isFinite(baseSeed)) {
    throw new RangeError(`runDraftAudit: baseSeed must be finite, got ${baseSeed}`);
  }

  const rng = createRng(Math.trunc(baseSeed));

  const cardOfferCounts = new Map<string, number>();
  const cardEligibleOffers = new Map<string, number>();
  const cardExpectedOffers = new Map<string, number>();
  const cardById = new Map<string, DraftableCardDef>();
  for (const card of auditCards) {
    cardOfferCounts.set(card.id, 0);
    cardEligibleOffers.set(card.id, 0);
    cardExpectedOffers.set(card.id, 0);
    cardById.set(card.id, card);
  }

  const byTurret: TurretDraftAuditStats[] = [];
  const peerStarvedCards: PeerStarvedCard[] = [];
  let totalOffers = 0;
  let totalThreeChoice = 0;
  let totalBudgetSpreadSum = 0;
  let globalMaxBudgetSpread = 0;
  let totalBudgetSpreadLe2 = 0;
  let totalDistinctCategoriesGe2 = 0;
  let totalDistinctRuleTargetsGe2 = 0;
  let totalCardSlotsOffered = 0;
  let deadBurnSourceOffers = 0;
  let deadStatusSourceOffers = 0;
  let conflictOffers = 0;
  const slotCategoryCounts = new Map<CardCategory, [number, number, number]>();

  const fingerprintParts: string[] = [
    `draft-audit-v1|offers=${offersPerTurret}|seed=${Math.trunc(baseSeed)}|turrets=${data.turrets.length}|cards=${auditCards.length}`,
  ];

  for (const turret of data.turrets) {
    let turretThreeChoice = 0;
    let turretBudgetSpreadSum = 0;
    let turretMaxBudgetSpread = 0;
    let turretBudgetSpreadLe2 = 0;
    let turretDistinctCatGe2 = 0;
    let turretDistinctTargetGe2 = 0;

    for (let i = 0; i < offersPerTurret; i++) {
      const slotIdx = i % RULE_DRAFT_NEXT_TIDES.length;
      const tideNumber = RULE_DRAFT_NEXT_TIDES[slotIdx] ?? 2;
      const ownedStacks = new Map<string, number>();
      const ownedExclusiveGroups = new Set<string>();

      const maxPrefix = Math.min(slotIdx, MAX_SIMULATED_OWNED_PREFIX);
      const targetOwnedCount = maxPrefix > 0 ? rng.int(0, maxPrefix) : 0;

      const prefixTide = Math.max(1, tideNumber - 1);
      for (let ownedIdx = 0; ownedIdx < targetOwnedCount; ownedIdx++) {
        const eligibleForPrefix = filterEligibleCards(
          auditCards,
          turret.id,
          prefixTide,
          ownedStacks,
          ownedExclusiveGroups,
        );
        if (eligibleForPrefix.length <= DEFAULT_OFFER_COUNT) {
          break;
        }
        const picked: DraftableCardDef = rng.pick(eligibleForPrefix);
        ownedStacks.set(picked.id, (ownedStacks.get(picked.id) ?? 0) + 1);
        if (picked.draftPolicy.exclusiveGroup !== undefined) {
          ownedExclusiveGroups.add(picked.draftPolicy.exclusiveGroup);
        }
      }

      const eligibleNow = filterEligibleCards(
        auditCards,
        turret.id,
        tideNumber,
        ownedStacks,
        ownedExclusiveGroups,
      );
      const offer = generateDraftOffer({
        cards: auditCards,
        turretId: turret.id,
        tideNumber,
        ownedStacks,
        ownedExclusiveGroups,
        offerCount: DEFAULT_OFFER_COUNT,
        rng,
      });

      totalOffers += 1;
      // [Commit 6V / R70-5] Count true eligible-conditioned opportunities & draw-level uniform null expectation (eliminates both blocked-conflict denom inflation and pool-size Simpson's paradox)
      const drawSlotShare =
        eligibleNow.length > 0 ? Math.min(DEFAULT_OFFER_COUNT, eligibleNow.length) / eligibleNow.length : 0;
      for (const card of eligibleNow) {
        cardEligibleOffers.set(card.id, (cardEligibleOffers.get(card.id) ?? 0) + 1);
        cardExpectedOffers.set(card.id, (cardExpectedOffers.get(card.id) ?? 0) + drawSlotShare);
      }
      const buildHasBurn = hasBuildBurnSource(turret.id, ownedStacks, auditCards);
      const buildHasStatus = hasBuildStatusSource(turret.id, ownedStacks, auditCards);
      let offerHasDeadBurn = false;
      let offerHasDeadStatus = false;
      let offerHasConflict = false;
      for (let ci = 0; ci < offer.choices.length; ci++) {
        const choice = offer.choices[ci]!;
        cardOfferCounts.set(choice.id, (cardOfferCounts.get(choice.id) ?? 0) + 1);
        totalCardSlotsOffered += 1;
        if (choice.draftPolicy.requiresBurnSource === true && !buildHasBurn) {
          offerHasDeadBurn = true;
        }
        if (choice.draftPolicy.requiresStatusSource === true && !buildHasStatus) {
          offerHasDeadStatus = true;
        }
        for (const [ownedId, count] of ownedStacks.entries()) {
          if (count <= 0 || ownedId === choice.id) continue;
          const ownedCard = cardById.get(ownedId);
          if (
            choice.draftPolicy.conflictsWithCardIds?.includes(ownedId) === true ||
            ownedCard?.draftPolicy.conflictsWithCardIds?.includes(choice.id) === true ||
            (choice.draftPolicy.exclusiveGroup !== undefined &&
              ownedCard?.draftPolicy.exclusiveGroup === choice.draftPolicy.exclusiveGroup)
          ) {
            offerHasConflict = true;
          }
        }
        for (let cj = ci + 1; cj < offer.choices.length; cj++) {
          const other = offer.choices[cj]!;
          if (
            choice.draftPolicy.conflictsWithCardIds?.includes(other.id) === true ||
            other.draftPolicy.conflictsWithCardIds?.includes(choice.id) === true
          ) {
            offerHasConflict = true;
          }
        }
      }
      if (offerHasDeadBurn) {
        deadBurnSourceOffers += 1;
      }
      if (offerHasDeadStatus) {
        deadStatusSourceOffers += 1;
      }
      if (offerHasConflict) {
        conflictOffers += 1;
      }

      if (offer.choices.length === DEFAULT_OFFER_COUNT) {
        totalThreeChoice += 1;
        turretThreeChoice += 1;

        for (let s = 0; s < DEFAULT_OFFER_COUNT; s++) {
          const cat = offer.choices[s]!.category;
          let slotCounts = slotCategoryCounts.get(cat);
          if (slotCounts === undefined) {
            slotCounts = [0, 0, 0];
            slotCategoryCounts.set(cat, slotCounts);
          }
          slotCounts[s as 0 | 1 | 2] += 1;
        }

        totalBudgetSpreadSum += offer.budgetSpread;
        turretBudgetSpreadSum += offer.budgetSpread;

        if (offer.budgetSpread > globalMaxBudgetSpread) {
          globalMaxBudgetSpread = offer.budgetSpread;
        }
        if (offer.budgetSpread > turretMaxBudgetSpread) {
          turretMaxBudgetSpread = offer.budgetSpread;
        }

        if (offer.budgetSpread <= 2) {
          totalBudgetSpreadLe2 += 1;
          turretBudgetSpreadLe2 += 1;
        }
        if (offer.distinctCategories >= 2) {
          totalDistinctCategoriesGe2 += 1;
          turretDistinctCatGe2 += 1;
        }
        if (offer.distinctRuleTargets >= 2) {
          totalDistinctRuleTargetsGe2 += 1;
          turretDistinctTargetGe2 += 1;
        }
      }

      fingerprintParts.push(
        `${turret.id}:${i}:T${tideNumber}:${offer.choices.map((c) => c.id).join(',')}:${offer.budgetSpread}:${offer.distinctCategories}:${offer.distinctRuleTargets}`,
      );
    }

    byTurret.push({
      turretId: turret.id,
      offers: offersPerTurret,
      threeChoiceOffers: turretThreeChoice,
      meanBudgetSpread: turretThreeChoice > 0 ? turretBudgetSpreadSum / turretThreeChoice : 0,
      maxBudgetSpread: turretMaxBudgetSpread,
      budgetSpreadLe2Rate: turretThreeChoice > 0 ? turretBudgetSpreadLe2 / turretThreeChoice : 0,
      distinctCategoriesGe2Rate: turretThreeChoice > 0 ? turretDistinctCatGe2 / turretThreeChoice : 0,
      distinctRuleTargetsGe2Rate:
        turretThreeChoice > 0 ? turretDistinctTargetGe2 / turretThreeChoice : 0,
    });
  }

  // [Commit 5U / R37-SYS-2 -> Commit 6V / R70-5] Draw-level uniform-null peer starvation diagnostic across all non-prerequisite cards (zero RNG perturbation)
  if (totalOffers >= 60) {
    const eligiblePeers = auditCards.filter(
      (c) =>
        c.draftPolicy.requiresBurnSource !== true &&
        c.draftPolicy.requiresStatusSource !== true &&
        (cardEligibleOffers.get(c.id) ?? 0) > 0,
    );
    if (eligiblePeers.length >= 2) {
      for (const p of eligiblePeers) {
        const cnt = cardOfferCounts.get(p.id) ?? 0;
        const elig = cardEligibleOffers.get(p.id) ?? 0;
        const expectedOffers = cardExpectedOffers.get(p.id) ?? 0;
        if (expectedOffers < 15) continue;
        const offerRate = elig > 0 ? cnt / elig : 0;
        const ratio = cnt / expectedOffers;
        if (ratio < 0.75 - 1e-9) {
          const conflictPartners = new Set<string>();
          for (const cid of p.draftPolicy.conflictsWithCardIds ?? []) {
            if (cid !== p.id) conflictPartners.add(cid);
          }
          for (const other of auditCards) {
            if (other.id === p.id) continue;
            if (
              other.draftPolicy.conflictsWithCardIds?.includes(p.id) === true ||
              (p.draftPolicy.exclusiveGroup !== undefined &&
                other.draftPolicy.exclusiveGroup === p.draftPolicy.exclusiveGroup)
            ) {
              conflictPartners.add(other.id);
            }
          }
          peerStarvedCards.push({
            cardId: p.id,
            name: p.name,
            offerCount: cnt,
            eligibleOffers: elig,
            offerRate,
            peerMeanOffers: expectedOffers,
            ratio,
            conflictCount: conflictPartners.size,
          });
        }
      }
    }
  }
  peerStarvedCards.sort((a, b) => a.ratio - b.ratio || a.cardId.localeCompare(b.cardId));

  const byCard: CardOfferDistribution[] = [];
  const zeroOfferCardIds: string[] = [];
  const catStats = new Map<CardCategory, { cardCount: number; totalOffers: number }>();
  let minCardOffers = auditCards.length > 0 ? Number.POSITIVE_INFINITY : 0;
  let maxCardOffers = 0;

  for (const card of auditCards) {
    const count = cardOfferCounts.get(card.id) ?? 0;
    if (count < minCardOffers) {
      minCardOffers = count;
    }
    if (count > maxCardOffers) {
      maxCardOffers = count;
    }
    if (count === 0) {
      zeroOfferCardIds.push(card.id);
    }
    const existingCat = catStats.get(card.category);
    if (existingCat === undefined) {
      catStats.set(card.category, { cardCount: 1, totalOffers: count });
    } else {
      existingCat.cardCount += 1;
      existingCat.totalOffers += count;
    }
    byCard.push({
      cardId: card.id,
      name: card.name,
      category: card.category,
      powerBudget: card.draftPolicy.powerBudget,
      minTide: card.draftPolicy.minTide,
      eligibleOffers: cardEligibleOffers.get(card.id) ?? 0,
      expectedOffers: cardExpectedOffers.get(card.id) ?? 0,
      offerCount: count,
      offerShare: totalCardSlotsOffered > 0 ? count / totalCardSlotsOffered : 0,
    });
  }

  byCard.sort((a, b) => b.offerCount - a.offerCount || a.cardId.localeCompare(b.cardId));

  const byCategory: CategoryOfferDistribution[] = [];
  let minCatMean = Number.POSITIVE_INFINITY;
  let maxCatMean = 0;
  for (const [category, stats] of catStats.entries()) {
    const mean = stats.cardCount > 0 ? stats.totalOffers / stats.cardCount : 0;
    if (mean < minCatMean) minCatMean = mean;
    if (mean > maxCatMean) maxCatMean = mean;
    byCategory.push({
      category,
      cardCount: stats.cardCount,
      totalOffers: stats.totalOffers,
      meanOffersPerCard: mean,
    });
  }
  byCategory.sort((a, b) => b.meanOffersPerCard - a.meanOffersPerCard || a.category.localeCompare(b.category));

  const maxToMinOfferRatio =
    auditCards.length === 0
      ? 0
      : minCardOffers > 0
        ? maxCardOffers / minCardOffers
        : maxCardOffers > 0
          ? Number.POSITIVE_INFINITY
          : 0;
  const categorySkewRatio =
    byCategory.length === 0 || !Number.isFinite(minCatMean)
      ? 0
      : minCatMean > 0
        ? maxCatMean / minCatMean
        : maxCatMean > 0
          ? Number.POSITIVE_INFINITY
          : 0;

  let maxSlotCategorySkewRatio = 0;
  for (const counts of slotCategoryCounts.values()) {
    const minSlot = Math.min(counts[0], counts[1], counts[2]);
    const maxSlot = Math.max(counts[0], counts[1], counts[2]);
    if (maxSlot === 0) continue;
    const ratio = minSlot > 0 ? maxSlot / minSlot : Number.POSITIVE_INFINITY;
    if (ratio > maxSlotCategorySkewRatio) {
      maxSlotCategorySkewRatio = ratio;
    }
  }

  return {
    offersPerTurret,
    totalOffers,
    threeChoiceOffers: totalThreeChoice,
    baseSeed: Math.trunc(baseSeed),
    meanBudgetSpread: totalThreeChoice > 0 ? totalBudgetSpreadSum / totalThreeChoice : 0,
    maxBudgetSpread: globalMaxBudgetSpread,
    budgetSpreadLe2Rate: totalThreeChoice > 0 ? totalBudgetSpreadLe2 / totalThreeChoice : 0,
    distinctCategoriesGe2Rate:
      totalThreeChoice > 0 ? totalDistinctCategoriesGe2 / totalThreeChoice : 0,
    distinctRuleTargetsGe2Rate:
      totalThreeChoice > 0 ? totalDistinctRuleTargetsGe2 / totalThreeChoice : 0,
    minCardOffers,
    maxCardOffers,
    maxToMinOfferRatio,
    categorySkewRatio,
    maxSlotCategorySkewRatio,
    deadBurnSourceOffers,
    deadStatusSourceOffers,
    conflictOffers,
    zeroOfferCardIds,
    peerStarvedCards,
    byTurret,
    byCategory,
    byCard,
    fingerprintHash: hashString(fingerprintParts.join('\n')),
  };
}

function fmtPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function formatDraftAuditMarkdown(report: DraftAuditReport, elapsedMs?: number): string {
  const lines: string[] = [];
  lines.push('## Ashtide 3-Choice Draft Quality & Fairness Audit');
  lines.push('');
  lines.push(
    `- **Offers / Turret**: ${report.offersPerTurret} | **Total Offers**: ${report.totalOffers} (3-choice: ${report.threeChoiceOffers}) | **Seed**: ${report.baseSeed} | **Fingerprint**: \`${report.fingerprintHash}\`${elapsedMs !== undefined ? ` | **Elapsed**: ${elapsedMs.toFixed(0)}ms` : ''}`,
  );
  lines.push(
    `- **Budget Parity**: mean spread **${report.meanBudgetSpread.toFixed(2)}**, max **${report.maxBudgetSpread}**, spread <= 2: **${fmtPct(report.budgetSpreadLe2Rate)}** (target >= 95.0%)`,
  );
  lines.push(
    `- **Offer Diversity**: distinctCategories >= 2: **${fmtPct(report.distinctCategoriesGe2Rate)}** | distinctRuleTargets >= 2: **${fmtPct(report.distinctRuleTargetsGe2Rate)}** (target >= 95.0%)`,
  );
  lines.push(
    `- **Card Fairness**: min offers = **${report.minCardOffers}**, max offers = **${report.maxCardOffers}** (ratio **${report.maxToMinOfferRatio.toFixed(2)}x**), category skew = **${report.categorySkewRatio.toFixed(2)}x**, slot skew = **${report.maxSlotCategorySkewRatio.toFixed(2)}x**, dead burn leaks = **${report.deadBurnSourceOffers}**, dead status leaks = **${report.deadStatusSourceOffers}**, conflict leaks = **${report.conflictOffers}**, zero-offer cards = **${report.zeroOfferCardIds.length}**, peer-starved cards = **${report.peerStarvedCards.length}**`,
  );
  if (report.peerStarvedCards.length > 0) {
    lines.push('');
    lines.push('### Conflict-Starved Cards (< 0.75x Eligible-Slot Peer Mean)');
    lines.push('');
    lines.push('| Card ID | Name | Offers / Eligible | Offer Rate | Peer Ratio | Conflicts |');
    lines.push('| --- | --- | ---: | ---: | ---: | ---: |');
    for (const s of report.peerStarvedCards) {
      lines.push(
        `| \`${s.cardId}\` | ${s.name} | ${s.offerCount}/${s.eligibleOffers} | ${fmtPct(s.offerRate)} | ${s.ratio.toFixed(3)}x | ${s.conflictCount} |`,
      );
    }
  }
  lines.push('');
  lines.push('### Per-Turret Draft Quality');
  lines.push('');
  lines.push(
    '| Turret | Offers | Mean Spread | Max Spread | Spread <= 2 | Cat >= 2 | Target >= 2 |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const t of report.byTurret) {
    lines.push(
      `| \`${t.turretId}\` | ${t.threeChoiceOffers}/${t.offers} | ${t.meanBudgetSpread.toFixed(2)} | ${t.maxBudgetSpread} | ${fmtPct(t.budgetSpreadLe2Rate)} | ${fmtPct(t.distinctCategoriesGe2Rate)} | ${fmtPct(t.distinctRuleTargetsGe2Rate)} |`,
    );
  }
  lines.push('');
  lines.push('### Card Offer Distribution');
  lines.push('');
  lines.push('| Card ID | Name | Category | Budget | Min Tide | Offer Count | Share |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: |');
  for (const c of report.byCard) {
    lines.push(
      `| \`${c.cardId}\` | ${c.name} | \`${c.category}\` | ${c.powerBudget} | T${c.minTide} | ${c.offerCount} | ${fmtPct(c.offerShare)} |`,
    );
  }
  return lines.join('\n');
}

export type DraftAuditCliPool = 'base' | 'all' | 'staged50' | 'staged60';

export interface AuditCardsExpansionModuleLike {
  readonly ALL_UPGRADE_CARDS: readonly DraftableCardDef[];
  readonly BATCH3A_EXPANSION_CARDS?: readonly DraftableCardDef[];
  readonly BATCH3B_EXPANSION_CARDS?: readonly DraftableCardDef[];
  readonly BATCH4A_EXPANSION_CARDS?: readonly DraftableCardDef[];
  readonly BATCH4B_EXPANSION_CARDS?: readonly DraftableCardDef[];
  readonly BATCH4A1_EXPANSION_CARDS?: readonly DraftableCardDef[];
  readonly BATCH4B1_EXPANSION_CARDS?: readonly DraftableCardDef[];
  readonly BATCH4B2_EXPANSION_CARDS?: readonly DraftableCardDef[];
}

export function resolveAuditCliPoolCards(
  pool: DraftAuditCliPool,
  cardsModule: AuditCardsExpansionModuleLike | undefined,
): readonly DraftableCardDef[] | undefined {
  if (pool === 'base' || cardsModule === undefined) return undefined;
  if (pool === 'all') return cardsModule.ALL_UPGRADE_CARDS;
  const merged = new Map<string, DraftableCardDef>();
  const batches: readonly DraftableCardDef[] =
    pool === 'staged60'
      ? [
          ...cardsModule.ALL_UPGRADE_CARDS,
          ...(cardsModule.BATCH3A_EXPANSION_CARDS ?? []),
          ...(cardsModule.BATCH3B_EXPANSION_CARDS ?? []),
          ...(cardsModule.BATCH4A_EXPANSION_CARDS ?? []),
          ...(cardsModule.BATCH4B_EXPANSION_CARDS ?? []),
          ...(cardsModule.BATCH4A1_EXPANSION_CARDS ?? []),
          ...(cardsModule.BATCH4B1_EXPANSION_CARDS ?? []),
          ...(cardsModule.BATCH4B2_EXPANSION_CARDS ?? []),
        ]
      : [
          ...cardsModule.ALL_UPGRADE_CARDS,
          ...(cardsModule.BATCH3A_EXPANSION_CARDS ?? []),
          ...(cardsModule.BATCH3B_EXPANSION_CARDS ?? []),
        ];
  for (const c of batches) {
    if (!merged.has(c.id)) {
      merged.set(c.id, c);
    }
  }
  return [...merged.values()];
}

function parseCliArgs(argv: readonly string[]): { offers: number; seed: number; pool: DraftAuditCliPool } {
  let offers = 500;
  let seed = 20261129;
  let pool: DraftAuditCliPool = 'base';

  for (const arg of argv) {
    if (arg.startsWith('--offers=')) {
      const raw = arg.slice('--offers='.length);
      const val = Number(raw);
      if (raw.length === 0 || !Number.isInteger(val) || val < 1) {
        throw new Error(`Invalid --offers value: ${arg}`);
      }
      offers = val;
    } else if (arg.startsWith('--seed=')) {
      const raw = arg.slice('--seed='.length);
      const val = Number(raw);
      if (raw.length === 0 || !Number.isFinite(val)) {
        throw new Error(`Invalid --seed value: ${arg}`);
      }
      seed = Math.trunc(val);
    } else if (arg.startsWith('--pool=')) {
      const raw = arg.slice('--pool='.length);
      if (raw !== 'all' && raw !== 'base' && raw !== 'staged50' && raw !== 'staged60') {
        throw new Error(
          `Invalid --pool value: ${arg} (expected --pool=base, --pool=all, --pool=staged50, or --pool=staged60)`,
        );
      }
      pool = raw;
    }
  }

  return { offers, seed, pool };
}

async function runCli(): Promise<void> {
  const args = parseCliArgs(getCliArgs());
  const dataModule = await import('../../src/data/index.ts');
  const cardsModule = args.pool !== 'base' ? await import('../../src/data/cardsExpansion.ts') : undefined;
  const cliCards = resolveAuditCliPoolCards(args.pool, cardsModule);
  const data: GameDataBundle = {
    turrets: dataModule.TURRETS,
    cards: dataModule.UPGRADE_CARDS,
    ashlings: dataModule.ASHLINGS,
    tides: dataModule.TIDES,
  };

  const t0 = performance.now();
  const report = runDraftAudit({
    data,
    cards: cliCards,
    offersPerTurret: args.offers,
    baseSeed: args.seed,
  });
  const elapsedMs = performance.now() - t0;

  console.log(formatDraftAuditMarkdown(report, elapsedMs));
}

if (isExecutedDirectly(import.meta.url)) {
  void runCli().catch((err: unknown) => {
    console.error(err);
    setCliExitCode(1);
  });
}
