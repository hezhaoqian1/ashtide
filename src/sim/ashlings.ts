/**
 * Expansion Ashling deterministic simulation resolvers & combat rules — Ashlings Team (tide-ashlings).
 * Pure deterministic TypeScript; zero engine, browser, or non-deterministic APIs.
 */

import {
  ASHLING_DEBUT_BY_TIDE,
  ASHLING_ELITE_AFFIX_BY_ID,
  ASHLING_ELITE_DEBUT_TIDE,
  ASHLING_ELITE_HARDNESS_CAP,
  EXPANSION_ASHLING_BY_ID,
  EXPANSION_TIDE_REPLACEMENTS,
  resolveExpansionEliteVariant,
  type AshlingDebutMeta,
  type AshlingEliteAffixId,
} from '../data/ashlingsExpansion.ts';
import { ASHLING_BY_ID } from '../data/enemies.ts';
import { TIDES } from '../data/tides.ts';
import type { TideSpawnGroup as DataTideSpawnGroup } from '../data/types.ts';
import {
  ARMOR_HARDNESS_SCALE,
  DEFENSE_LINE_Y,
  SHIELD_HARDNESS_BONUS,
  TICK_RATE,
} from './constants.ts';
import type { SimAshlingDef } from './tide.ts';
import type { Asher, AsherSpec, BulwarkAuraSpec, EnrageSpec } from './types.ts';

export type { AshlingDebutMeta } from '../data/ashlingsExpansion.ts';

/**
 * Global live-entity ceiling enforced by fission elite death-spawns so chained splits
 * never exceed the 240-entity stress budget.
 */
export const MAX_TOTAL_ASHERS = 240;

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

const hasOwn = Object.prototype.hasOwnProperty;

/**
 * Resolves an Ashling definition by ID with Yield-to-SSOT precedence:
 * prefers tide-sys ASHLING_BY_ID first, then falls back to EXPANSION_ASHLING_BY_ID.
 */
export function resolveAshlingDefById(ashlingId: string): SimAshlingDef | undefined {
  if (hasOwn.call(ASHLING_BY_ID, ashlingId)) {
    return ASHLING_BY_ID[ashlingId] as SimAshlingDef | undefined;
  }
  if (hasOwn.call(EXPANSION_ASHLING_BY_ID, ashlingId)) {
    return EXPANSION_ASHLING_BY_ID[ashlingId];
  }
  return undefined;
}

/**
 * Resolves optional post-shield-break hardness for an Ashling definition, clamped to [0, 1].
 */
export function resolveUnshieldedHardness(
  def: Pick<SimAshlingDef, 'id' | 'unshieldedHardness'>,
): number | undefined {
  const expansionDef = hasOwn.call(EXPANSION_ASHLING_BY_ID, def.id)
    ? EXPANSION_ASHLING_BY_ID[def.id]
    : undefined;
  const raw =
    def.unshieldedHardness !== undefined && Number.isFinite(def.unshieldedHardness)
      ? def.unshieldedHardness
      : expansionDef?.unshieldedHardness;
  if (raw === undefined || !Number.isFinite(raw)) {
    return undefined;
  }
  return clampUnit(raw);
}

/**
 * Resolves optional tower-shield linear pierce intercept flag for an Ashling definition.
 */
export function resolveShieldBlocksPierce(
  def: Pick<SimAshlingDef, 'id' | 'shieldBlocksPierce'>,
): boolean | undefined {
  const expansionDef = hasOwn.call(EXPANSION_ASHLING_BY_ID, def.id)
    ? EXPANSION_ASHLING_BY_ID[def.id]
    : undefined;
  return (def.shieldBlocksPierce ?? expansionDef?.shieldBlocksPierce) === true ? true : undefined;
}

/**
 * Pure combat predicate: returns true when a tower-shielded Ashling intercepts linear piercing
 * shots (consuming remaining pierce on contact while shield holds before impact).
 */
export function shouldShieldBlockPierce(
  asher: Pick<Asher, 'shieldBlocksPierce'>,
  shieldBeforeHit: number,
): boolean {
  return (
    asher.shieldBlocksPierce === true && Number.isFinite(shieldBeforeHit) && shieldBeforeHit > 0
  );
}

export type HardnessTargetSnapshot = Pick<
  Asher,
  | 'kind'
  | 'tidebringerId'
  | 'hardness'
  | 'baseHardness'
  | 'unshieldedHardness'
  | 'armor'
  | 'shield'
  | 'maxShield'
>;

/**
 * Computes base combat hardness from raw armor & shield without cross-module closure overhead.
 */
function computeBaseHardnessInline(armor: number, shield: number): number {
  const safeArmor = armor > 1_000_000 ? 1_000_000 : armor;
  const safeShield = shield > 1_000_000_000 ? 1_000_000_000 : shield;
  const armorHardness =
    safeArmor > 0 ? safeArmor / (safeArmor + ARMOR_HARDNESS_SCALE) : 0;
  const shieldHardness = safeShield > 0 ? SHIELD_HARDNESS_BONUS : 0;
  return clampUnit(1 - (1 - armorHardness) * (1 - shieldHardness));
}

/**
 * Computes effective combat hardness for hit-flash feel feedback.
 * - Tidebringers keep exact phase hardness.
 * - Shielded-then-broken Ashlings with an explicit unshieldedHardness (e.g. slag-aegis: 0.95 -> 0.15)
 *   drop immediately to their fragile exposed core hardness once shield reaches 0.
 * - All existing Ashlings retain their exact historical hardness behavior.
 */
export const hardnessScratchF64 = new Float64Array(1);

/**
 * Zero-GC Float64Array-ABI variant of `computeAshlingEffectiveHardness` for hot damage paths:
 * writes the effective hardness into `hardnessScratchF64[0]` so callers avoid HeapNumber return boxing.
 */
export function computeAshlingEffectiveHardnessIntoScratch(
  target: HardnessTargetSnapshot,
): void {
  if (target.tidebringerId !== undefined) {
    const h = target.hardness;
    hardnessScratchF64[0] =
      typeof h === 'number' && h - h === 0 ? (h < 0 ? 0 : h > 1 ? 1 : h === 0 ? 0 : h) : 0;
    return;
  }
  const rawArmor = target.armor;
  const safeArmor = typeof rawArmor === 'number' && rawArmor - rawArmor === 0 && rawArmor > 0 ? rawArmor : 0;
  const rawShield = target.shield;
  const safeShield =
    typeof rawShield === 'number' && rawShield - rawShield === 0 && rawShield > 0 ? rawShield : 0;
  const rawMaxShield = target.maxShield;
  const safeMaxShield =
    typeof rawMaxShield === 'number' && rawMaxShield - rawMaxShield === 0 && rawMaxShield > 0
      ? rawMaxShield
      : 0;
  if (safeShield <= 0 && safeMaxShield > 0) {
    const expansionDef = hasOwn.call(EXPANSION_ASHLING_BY_ID, target.kind)
      ? EXPANSION_ASHLING_BY_ID[target.kind]
      : undefined;
    const rawUnshielded =
      target.unshieldedHardness !== undefined &&
      target.unshieldedHardness - target.unshieldedHardness === 0
        ? target.unshieldedHardness
        : expansionDef?.unshieldedHardness;
    if (rawUnshielded !== undefined && rawUnshielded - rawUnshielded === 0) {
      const clampedUnshielded =
        rawUnshielded < 0 ? 0 : rawUnshielded > 1 ? 1 : rawUnshielded === 0 ? 0 : rawUnshielded;
      const clampedArmor = safeArmor > 1_000_000 ? 1_000_000 : safeArmor;
      const rawZero = clampedArmor > 0 ? clampedArmor / (clampedArmor + ARMOR_HARDNESS_SCALE) : 0;
      const baseZeroShield = rawZero < 0 ? 0 : rawZero > 1 ? 1 : rawZero === 0 ? 0 : rawZero;
      hardnessScratchF64[0] =
        clampedUnshielded > baseZeroShield ? clampedUnshielded : baseZeroShield;
      return;
    }
  }
  const clampedArmor = safeArmor > 1_000_000 ? 1_000_000 : safeArmor;
  const clampedShield = safeShield > 1_000_000_000 ? 1_000_000_000 : safeShield;
  const armorHardness =
    clampedArmor > 0 ? clampedArmor / (clampedArmor + ARMOR_HARDNESS_SCALE) : 0;
  const shieldHardness = clampedShield > 0 ? SHIELD_HARDNESS_BONUS : 0;
  const rawComputed = 1 - (1 - armorHardness) * (1 - shieldHardness);
  const computed = rawComputed < 0 ? 0 : rawComputed > 1 ? 1 : rawComputed === 0 ? 0 : rawComputed;
  const rawBase = target.baseHardness;
  if (rawBase !== undefined && rawBase - rawBase === 0) {
    const base = rawBase < 0 ? 0 : rawBase > 1 ? 1 : rawBase === 0 ? 0 : rawBase;
    const floor = safeShield > 0 ? base : base * 0.75;
    hardnessScratchF64[0] = floor > computed ? floor : computed;
    return;
  }
  hardnessScratchF64[0] = computed;
}

export function computeAshlingEffectiveHardness(
  target: HardnessTargetSnapshot,
  computeBaseHardness?: (armor: number, shield: number) => number,
): number {
  if (target.tidebringerId !== undefined) {
    return clampUnit(target.hardness);
  }
  const safeArmor = Number.isFinite(target.armor) && target.armor > 0 ? target.armor : 0;
  const safeShield = Number.isFinite(target.shield) && target.shield > 0 ? target.shield : 0;
  const safeMaxShield =
    Number.isFinite(target.maxShield) && target.maxShield > 0 ? target.maxShield : 0;
  if (safeShield <= 0 && safeMaxShield > 0) {
    const expansionDef = hasOwn.call(EXPANSION_ASHLING_BY_ID, target.kind)
      ? EXPANSION_ASHLING_BY_ID[target.kind]
      : undefined;
    const rawUnshielded =
      target.unshieldedHardness !== undefined && Number.isFinite(target.unshieldedHardness)
        ? target.unshieldedHardness
        : expansionDef?.unshieldedHardness;
    if (rawUnshielded !== undefined && Number.isFinite(rawUnshielded)) {
      const baseZeroShield =
        computeBaseHardness !== undefined
          ? clampUnit(computeBaseHardness(safeArmor, 0))
          : computeBaseHardnessInline(safeArmor, 0);
      return Math.max(clampUnit(rawUnshielded), baseZeroShield);
    }
  }
  const computed =
    computeBaseHardness !== undefined
      ? clampUnit(computeBaseHardness(safeArmor, safeShield))
      : computeBaseHardnessInline(safeArmor, safeShield);
  if (target.baseHardness !== undefined && Number.isFinite(target.baseHardness)) {
    const base = clampUnit(target.baseHardness);
    const floor = safeShield > 0 ? base : base * 0.75;
    return Math.max(floor, computed);
  }
  return computed;
}

/**
 * Resolves the `EXPANSION_TIDE_REPLACEMENTS` lookup key for a tide number.
 * - Non-finite tides: `undefined`.
 * - Explicit own keys in `EXPANSION_TIDE_REPLACEMENTS` (authored T6..T20 and synthetic overrides):
 *   exact truncated tide key (100% bit-identical for all `tide <= 20`).
 * - Endless Mode (`tide > 20`): falls back to key `20` so all 6 expansion species (`#7..#12`)
 *   continue pairing cleanly with `TIDES[19]` (`Tide 20`) on every Endless tide (`21..1000`).
 */
export function resolveExpansionTideReplacementKey(tideNumber: number): number | undefined {
  if (!Number.isFinite(tideNumber)) {
    return undefined;
  }
  const tide = Math.trunc(tideNumber);
  if (hasOwn.call(EXPANSION_TIDE_REPLACEMENTS, tide)) {
    return tide;
  }
  if (tide > 20 && hasOwn.call(EXPANSION_TIDE_REPLACEMENTS, 20)) {
    return 20;
  }
  return undefined;
}

/**
 * Resolves the non-Boss Endless pacing reference key in `EXPANSION_TIDE_REPLACEMENTS` (`16..19`)
 * whose `startDelaySec` / `intervalSec` cadence matches `EXPANSION_ELITE_SCHEDULE[16..19]`.
 * - Non-finite tides, authored tides (`tide <= 20`), explicit own replacement overrides, and
 *   Endless Boss tides (`tide % 5 === 0`, which keep T20 Boss-entrance `2.0..4.6s` clearance):
 *   returns `undefined` (100% bit-identical for all `tide <= 20` and Boss Endless tides).
 * - Endless non-Boss tides (`tide > 20 && tide % 5 !== 0`) falling back to key `20`:
 *   returns `16 + ((tide - 21) % 5)` when that own key exists in `EXPANSION_TIDE_REPLACEMENTS`.
 */
export function resolveEndlessNonBossPacingKey(tideNumber: number): number | undefined {
  if (!Number.isFinite(tideNumber)) {
    return undefined;
  }
  const tide = Math.trunc(tideNumber);
  if (
    tide <= 20 ||
    tide % 5 === 0 ||
    hasOwn.call(EXPANSION_TIDE_REPLACEMENTS, tide) ||
    !hasOwn.call(EXPANSION_TIDE_REPLACEMENTS, 20)
  ) {
    return undefined;
  }
  const cycleKey = 16 + ((tide - 21) % 5);
  return hasOwn.call(EXPANSION_TIDE_REPLACEMENTS, cycleKey) ? cycleKey : undefined;
}

/**
 * Applies expansion tide spawn-group replacements deterministically (pure function).
 * Per-species Yield-to-SSOT guard:
 * - Only positive finite `count` entries in `baseGroups` mark a species as already present (zero-count
 *   or non-finite stubs never block injection and are omitted from resolved output).
 * - If every valid expansion species in `rule.addGroups` (entries belonging to
 *   `EXPANSION_ASHLING_BY_ID` or `rule.introducedIds`) is already present in `baseGroups`,
 *   returns `baseGroups` untouched by exact reference identity — even when `rule.addGroups`
 *   carries an extra non-expansion helper host slot (e.g. Commit E12 `ash-mite: 1` on
 *   T11/14/16/17).
 * - If only SOME expansion species in `rule.addGroups` are already present (incremental
 *   multi-species SSOT merge on T8–T20, including carryover species not in `introducedIds`),
 *   adds ONLY unmerged groups (zero duplication), shields already-present expansion species
 *   from deduction, and scales `reduceCounts` proportionally to the remaining unmerged spawn
 *   volume with strict positive-integer count guarantees.
 */
export function resolveExpansionTideSpawnGroups(
  tideNumber: number,
  baseGroups: readonly DataTideSpawnGroup[],
): readonly DataTideSpawnGroup[] {
  const ruleKey = resolveExpansionTideReplacementKey(tideNumber);
  if (ruleKey === undefined) {
    return baseGroups;
  }
  const rule = EXPANSION_TIDE_REPLACEMENTS[ruleKey];
  if (rule === undefined) {
    return baseGroups;
  }

  const presentIds: Record<string, true> = {};
  for (let i = 0; i < baseGroups.length; i += 1) {
    const grp = baseGroups[i]!;
    const safeCount = Number.isFinite(grp.count) && grp.count > 0 ? Math.trunc(grp.count) : 0;
    if (safeCount > 0) {
      presentIds[grp.ashlingId] = true;
    }
  }

  let alreadyPresentIntroduced = 0;
  const seenIntroduced: Record<string, true> = {};
  for (let j = 0; j < rule.introducedIds.length; j += 1) {
    const id = rule.introducedIds[j]!;
    if (!hasOwn.call(seenIntroduced, id)) {
      seenIntroduced[id] = true;
      if (hasOwn.call(presentIds, id)) {
        alreadyPresentIntroduced += 1;
      }
    }
  }

  const pacingKey = resolveEndlessNonBossPacingKey(tideNumber);
  const pacingRule = pacingKey !== undefined ? EXPANSION_TIDE_REPLACEMENTS[pacingKey] : undefined;
  let pacingById: Record<string, DataTideSpawnGroup> | undefined;
  if (pacingRule !== undefined) {
    pacingById = Object.create(null) as Record<string, DataTideSpawnGroup>;
    for (let i = 0; i < pacingRule.addGroups.length; i += 1) {
      const pg = pacingRule.addGroups[i]!;
      if (
        !hasOwn.call(pacingById, pg.ashlingId) &&
        Number.isFinite(pg.startDelaySec) &&
        pg.startDelaySec >= 0 &&
        Number.isFinite(pg.intervalSec) &&
        pg.intervalSec > 0
      ) {
        pacingById[pg.ashlingId] = pg;
      }
    }
  }

  // Per-species filtering of rule.addGroups. Also track expansion species separately from
  // non-expansion helper host slots (e.g. Commit E12 ash-mite:1 on T11/14/16/17) so full
  // expansion SSOT merges yield by exact reference without double-deducting base species
  // [AUD8-05], pre-existing non-expansion helper species never trigger false partial-merge
  // under-deduction [f98a6b61 DEF-3], and partial multi-species merges with carryover
  // expansion addGroups still inject the remaining unmerged expansion species.
  const filteredAddGroups: DataTideSpawnGroup[] = [];
  const seenAddIds: Record<string, true> = {};
  let totalRuleAddCount = 0;
  let filteredAddCount = 0;
  let totalExpansionAddGroups = 0;
  let unmergedExpansionAddGroups = 0;
  let totalExpansionAddCount = 0;
  let filteredExpansionAddCount = 0;
  for (let i = 0; i < rule.addGroups.length; i += 1) {
    const added = rule.addGroups[i]!;
    if (!Number.isFinite(added.count) || added.count <= 0) {
      continue;
    }
    const addCount = Math.trunc(added.count);
    if (addCount <= 0) {
      continue;
    }
    seenAddIds[added.ashlingId] = true;
    totalRuleAddCount += addCount;
    const isExpansionAddSpecies =
      hasOwn.call(EXPANSION_ASHLING_BY_ID, added.ashlingId) ||
      hasOwn.call(seenIntroduced, added.ashlingId);
    if (isExpansionAddSpecies) {
      totalExpansionAddGroups += 1;
      totalExpansionAddCount += addCount;
    }
    if (!hasOwn.call(presentIds, added.ashlingId)) {
      const pacingGroup =
        pacingById !== undefined && hasOwn.call(pacingById, added.ashlingId)
          ? pacingById[added.ashlingId]
          : undefined;
      const nextStartDelaySec =
        pacingGroup !== undefined ? pacingGroup.startDelaySec : added.startDelaySec;
      const nextIntervalSec =
        pacingGroup !== undefined ? pacingGroup.intervalSec : added.intervalSec;
      const unchanged =
        addCount === added.count &&
        nextStartDelaySec === added.startDelaySec &&
        nextIntervalSec === added.intervalSec;
      filteredAddGroups.push(
        unchanged
          ? added
          : {
              ...added,
              count: addCount,
              startDelaySec: nextStartDelaySec,
              intervalSec: nextIntervalSec,
            },
      );
      filteredAddCount += addCount;
      if (isExpansionAddSpecies) {
        unmergedExpansionAddGroups += 1;
        filteredExpansionAddCount += addCount;
      }
    }
  }

  if (
    filteredAddGroups.length === 0 ||
    (totalExpansionAddGroups > 0 && unmergedExpansionAddGroups === 0)
  ) {
    return baseGroups;
  }

  const ratioTotalAddCount =
    totalExpansionAddGroups > 0 ? totalExpansionAddCount : totalRuleAddCount;
  const ratioFilteredAddCount =
    totalExpansionAddGroups > 0 ? filteredExpansionAddCount : filteredAddCount;
  const isPartialMerge =
    alreadyPresentIntroduced > 0 || ratioFilteredAddCount < ratioTotalAddCount;
  const reduceRatio =
    isPartialMerge && ratioTotalAddCount > 0
      ? clampUnit(ratioFilteredAddCount / ratioTotalAddCount)
      : 1;

  const remainingReduce: Record<string, number> = {};
  const matchingGroupCounts: Record<string, number> = {};
  if (rule.reduceCounts !== undefined) {
    const reduceKeys = Object.keys(rule.reduceCounts);
    if (!isPartialMerge) {
      for (let i = 0; i < reduceKeys.length; i += 1) {
        const key = reduceKeys[i]!;
        // Never deduct an already-merged expansion species during SSOT merge
        if (
          (hasOwn.call(seenIntroduced, key) || hasOwn.call(seenAddIds, key)) &&
          hasOwn.call(presentIds, key)
        ) {
          continue;
        }
        const rawAmount = rule.reduceCounts[key];
        if (rawAmount !== undefined && Number.isFinite(rawAmount) && rawAmount > 0) {
          const baseInt = Math.trunc(rawAmount);
          if (baseInt > 0) {
            remainingReduce[key] = baseInt;
            matchingGroupCounts[key] = 0;
          }
        }
      }
    } else {
      // Largest-Remainder (Hamilton's Method) apportionment prevents independent Math.round()
      // from over-deducting multiple unit keys on partial SSOT merges (e.g. {1,1,1} @ 0.5 -> 2, not 3).
      const eligibleKeys: string[] = [];
      const eligibleBase: number[] = [];
      const allocated: number[] = [];
      const remainders: number[] = [];
      let totalBaseReduce = 0;
      let sumFloor = 0;

      for (let i = 0; i < reduceKeys.length; i += 1) {
        const key = reduceKeys[i]!;
        if (
          (hasOwn.call(seenIntroduced, key) || hasOwn.call(seenAddIds, key)) &&
          hasOwn.call(presentIds, key)
        ) {
          continue;
        }
        const rawAmount = rule.reduceCounts[key];
        if (rawAmount !== undefined && Number.isFinite(rawAmount) && rawAmount > 0) {
          const baseInt = Math.trunc(rawAmount);
          if (baseInt > 0) {
            const exact = baseInt * reduceRatio;
            const floorVal = Math.min(baseInt, Math.max(0, Math.floor(exact)));
            eligibleKeys.push(key);
            eligibleBase.push(baseInt);
            allocated.push(floorVal);
            remainders.push(exact - floorVal);
            totalBaseReduce += baseInt;
            sumFloor += floorVal;
          }
        }
      }

      const targetTotal = Math.min(
        totalBaseReduce,
        Math.max(0, Math.round(totalBaseReduce * reduceRatio)),
      );
      let extras = Math.max(0, targetTotal - sumFloor);
      while (extras > 0) {
        let bestIdx = -1;
        let bestRem = -1;
        for (let i = 0; i < eligibleKeys.length; i += 1) {
          if (allocated[i]! >= eligibleBase[i]!) {
            continue;
          }
          const rem = remainders[i]!;
          if (bestIdx === -1 || rem > bestRem + 1e-12) {
            bestIdx = i;
            bestRem = rem;
          }
        }
        if (bestIdx === -1) {
          break;
        }
        allocated[bestIdx] = allocated[bestIdx]! + 1;
        remainders[bestIdx] = -1;
        extras -= 1;
      }

      for (let i = 0; i < eligibleKeys.length; i += 1) {
        const effectiveAmount = allocated[i]!;
        if (effectiveAmount > 0) {
          const key = eligibleKeys[i]!;
          remainingReduce[key] = effectiveAmount;
          matchingGroupCounts[key] = 0;
        }
      }
    }
    for (let i = 0; i < baseGroups.length; i += 1) {
      const grp = baseGroups[i]!;
      const safeCount = Number.isFinite(grp.count) && grp.count > 0 ? Math.trunc(grp.count) : 0;
      if (safeCount > 0 && hasOwn.call(matchingGroupCounts, grp.ashlingId)) {
        matchingGroupCounts[grp.ashlingId] = (matchingGroupCounts[grp.ashlingId] ?? 0) + 1;
      }
    }
  }

  const nextCounts = new Int32Array(baseGroups.length);
  let hasOverflow = false;
  for (let i = 0; i < baseGroups.length; i += 1) {
    const group = baseGroups[i]!;
    const safeCount =
      Number.isFinite(group.count) && group.count > 0 ? Math.trunc(group.count) : 0;
    if (safeCount <= 0) {
      continue;
    }
    const id = group.ashlingId;
    const toReduce = hasOwn.call(remainingReduce, id) ? remainingReduce[id]! : 0;
    if (toReduce > 0) {
      const remainingMatches = Math.max(1, matchingGroupCounts[id] ?? 1);
      // Pass 1: distribute deductions evenly across twin symmetric spawn groups (e.g. T15-T20 twin ash-dragger)
      const fairShare = Math.ceil(toReduce / remainingMatches);
      const deducted = Math.min(safeCount, fairShare);
      const nextRemaining = toReduce - deducted;
      remainingReduce[id] = nextRemaining;
      matchingGroupCounts[id] = remainingMatches - 1;
      nextCounts[i] = safeCount - deducted;
      if (remainingMatches - 1 === 0 && nextRemaining > 0) {
        hasOverflow = true;
      }
    } else {
      nextCounts[i] = safeCount;
    }
  }

  // Pass 2+: deterministic overflow sweep runs ONLY when a smaller trailing group exhausted
  // before absorbing its fairShare, eliminating deduction underflow on asymmetric group sizes.
  while (hasOverflow) {
    hasOverflow = false;
    const overflowKeys = Object.keys(remainingReduce);
    for (let k = 0; k < overflowKeys.length; k += 1) {
      matchingGroupCounts[overflowKeys[k]!] = 0;
    }
    for (let i = 0; i < baseGroups.length; i += 1) {
      const remCount = nextCounts[i]!;
      if (remCount <= 0) {
        continue;
      }
      const id = baseGroups[i]!.ashlingId;
      if (hasOwn.call(remainingReduce, id) && remainingReduce[id]! > 0) {
        matchingGroupCounts[id] = (matchingGroupCounts[id] ?? 0) + 1;
      }
    }
    let madeProgress = false;
    for (let i = 0; i < baseGroups.length; i += 1) {
      const remCount = nextCounts[i]!;
      if (remCount <= 0) {
        continue;
      }
      const id = baseGroups[i]!.ashlingId;
      const toReduce = hasOwn.call(remainingReduce, id) ? remainingReduce[id]! : 0;
      if (toReduce <= 0) {
        continue;
      }
      const remainingMatches = Math.max(1, matchingGroupCounts[id] ?? 1);
      const fairShare = Math.ceil(toReduce / remainingMatches);
      const extra = Math.min(remCount, fairShare);
      if (extra > 0) {
        nextCounts[i] = remCount - extra;
        const nextRemaining = toReduce - extra;
        remainingReduce[id] = nextRemaining;
        matchingGroupCounts[id] = remainingMatches - 1;
        madeProgress = true;
        if (remainingMatches - 1 === 0 && nextRemaining > 0) {
          hasOverflow = true;
        }
      }
    }
    if (!madeProgress) {
      break;
    }
  }

  const resolved: DataTideSpawnGroup[] = [];
  for (let i = 0; i < baseGroups.length; i += 1) {
    const nextCount = nextCounts[i]!;
    if (nextCount <= 0) {
      continue;
    }
    const group = baseGroups[i]!;
    resolved.push(
      nextCount === group.count
        ? group
        : {
            ...group,
            count: nextCount,
          },
    );
  }

  for (let i = 0; i < filteredAddGroups.length; i += 1) {
    resolved.push(filteredAddGroups[i]!);
  }

  return resolved;
}

/**
 * Returns first-appearance debut metadata for the given tide number, or null if none debuts on this tide.
 */
export function resolveAshlingDebutForTide(tideNumber: number): AshlingDebutMeta | null {
  if (!Number.isFinite(tideNumber)) {
    return null;
  }
  return ASHLING_DEBUT_BY_TIDE[Math.trunc(tideNumber)] ?? null;
}

/**
 * Guaranteed pre-fire charge telegraph duration for heat-inflicting ranged Ashlings (0.65s at 60Hz).
 */
export const SCORCH_HEXER_CHARGE_SEC = 0.65;
export const SCORCH_HEXER_CHARGE_TICKS = Math.round(SCORCH_HEXER_CHARGE_SEC * TICK_RATE);
export const SCORCH_HEXER_STOP_TOLERANCE_PX = 1e-6;
export const SCORCH_HEXER_TELEGRAPH_TICKS = SCORCH_HEXER_CHARGE_TICKS;

export type ScorchHexerChargeSnapshot = Pick<
  Asher,
  | 'kind'
  | 'y'
  | 'stopRange'
  | 'rangedCooldownTicks'
  | 'rangedAttackIntervalTicks'
  | 'turretHeatOnHit'
  | 'isBoss'
> & {
  readonly archetype?: Asher['archetype'];
  readonly hp?: number;
  readonly stunTicksLeft?: number;
};

/**
 * Pure read-only 0.65s (39 ticks) pre-fire charge ratio query derived from existing hashed
 * `rangedCooldownTicks` (zero new mutable state).
 */
export function computeScorchHexerChargeRatio(
  asher: ScorchHexerChargeSnapshot,
  defenseLineY = DEFENSE_LINE_Y,
): number {
  if (asher.isBoss) {
    return 0;
  }
  if (asher.hp !== undefined && (!Number.isFinite(asher.hp) || asher.hp <= 0)) {
    return 0;
  }
  if (
    asher.stunTicksLeft !== undefined &&
    Number.isFinite(asher.stunTicksLeft) &&
    asher.stunTicksLeft > 0
  ) {
    return 0;
  }
  const isHeatSpitter =
    asher.kind === 'scorch-hexer' ||
    (asher.archetype === 'spitter' &&
      asher.turretHeatOnHit !== undefined &&
      Number.isFinite(asher.turretHeatOnHit) &&
      asher.turretHeatOnHit > 0);
  if (!isHeatSpitter) {
    return 0;
  }
  const stopRange = asher.stopRange;
  const cd = asher.rangedCooldownTicks;
  if (
    stopRange === undefined ||
    !Number.isFinite(stopRange) ||
    stopRange <= 0 ||
    cd === undefined ||
    !Number.isFinite(cd) ||
    !Number.isFinite(asher.y) ||
    !Number.isFinite(defenseLineY)
  ) {
    return 0;
  }
  const stopY = defenseLineY - stopRange;
  if (asher.y < stopY - SCORCH_HEXER_STOP_TOLERANCE_PX) {
    return 0;
  }
  const interval = asher.rangedAttackIntervalTicks;
  const windowTicks =
    interval !== undefined && Number.isFinite(interval) && interval > 0
      ? Math.min(SCORCH_HEXER_CHARGE_TICKS, Math.max(1, Math.trunc(interval)))
      : SCORCH_HEXER_CHARGE_TICKS;
  if (cd <= 0 || cd > windowTicks) {
    return 0;
  }
  return clampUnit((windowTicks - cd + 1) / windowTicks);
}

/**
 * Pure deterministic predicate returning true when a non-Boss heat-inflicting ranged Ashling
 * is stationed at its firing line (`y >= defenseLineY - stopRange - 1e-6`) and actively inside
 * its `0.65s` pre-fire charge phase (`0 < rangedCooldownTicks <= phaseTicks`).
 * While braced in this phase, ordinary combat knockback is ignored so micro-knockback cannot
 * charge-lock it indefinitely; only killing it or a Boss `charge_interrupt` pushback cancels the shot.
 */
export function isHeatRangedChargingBraced(
  asher: {
    readonly isBoss?: boolean;
    readonly hp?: number;
    readonly turretHeatOnHit?: number;
    readonly stopRange?: number;
    readonly rangedAttackIntervalTicks?: number;
    readonly rangedCooldownTicks?: number;
    readonly stunTicksLeft?: number;
    readonly y: number;
  },
  defenseLineY: number,
): boolean {
  if (asher.isBoss) {
    return false;
  }
  if (asher.hp !== undefined && (!Number.isFinite(asher.hp) || asher.hp <= 0)) {
    return false;
  }
  if (
    asher.stunTicksLeft !== undefined &&
    Number.isFinite(asher.stunTicksLeft) &&
    asher.stunTicksLeft > 0
  ) {
    return false;
  }
  const heatOnHit = asher.turretHeatOnHit;
  const stopRange = asher.stopRange;
  const interval = asher.rangedAttackIntervalTicks;
  const cd = asher.rangedCooldownTicks;
  if (
    heatOnHit === undefined ||
    !Number.isFinite(heatOnHit) ||
    heatOnHit <= 0 ||
    stopRange === undefined ||
    !Number.isFinite(stopRange) ||
    stopRange <= 0 ||
    interval === undefined ||
    !Number.isFinite(interval) ||
    interval <= 0 ||
    cd === undefined ||
    !Number.isFinite(cd) ||
    !Number.isFinite(defenseLineY) ||
    !Number.isFinite(asher.y)
  ) {
    return false;
  }
  const windowTicks = Math.min(SCORCH_HEXER_TELEGRAPH_TICKS, Math.max(1, Math.trunc(interval)));
  return (
    asher.y >= defenseLineY - stopRange - SCORCH_HEXER_STOP_TOLERANCE_PX &&
    cd > 0 &&
    cd <= windowTicks
  );
}

/**
 * Pure reentry cooldown clamp preserving a full telegraph duration after a ranged heat Ashling
 * is knocked back behind `stopY` and marches back into firing range.
 */
export function clampRangedReentryCooldown(
  currentCooldownTicks: number,
  intervalTicks: number,
  minTelegraphTicks = SCORCH_HEXER_TELEGRAPH_TICKS,
): number {
  const safeCurrent =
    Number.isFinite(currentCooldownTicks) && currentCooldownTicks > 0
      ? Math.trunc(currentCooldownTicks)
      : 0;
  const safeInterval =
    Number.isFinite(intervalTicks) && intervalTicks >= 1 ? Math.trunc(intervalTicks) : 1;
  const safeMin =
    Number.isFinite(minTelegraphTicks) && minTelegraphTicks > 0
      ? Math.trunc(minTelegraphTicks)
      : 0;
  return Math.max(safeCurrent, Math.min(safeInterval, safeMin));
}

/**
 * Runtime type guard for canonical T10+ Ashling elite affix IDs.
 */
export function isValidEliteAffixId(affixId: unknown): affixId is AshlingEliteAffixId {
  return typeof affixId === 'string' && hasOwn.call(ASHLING_ELITE_AFFIX_BY_ID, affixId);
}

function resolveTideHpScaleForAffix(tideNumber: number | undefined): number {
  if (tideNumber === undefined || !Number.isFinite(tideNumber)) {
    return 1;
  }
  const tide = Math.max(1, Math.min(1_000, Math.trunc(tideNumber)));
  for (let i = 0; i < TIDES.length; i += 1) {
    const entry = TIDES[i]!;
    if (entry.tideNumber === tide) {
      return Number.isFinite(entry.hpScale) && entry.hpScale > 0
        ? Math.min(100, Math.max(0.1, entry.hpScale))
        : 1;
    }
  }
  if (tide > 20) {
    return 1.6 + (tide - 20) * 0.08;
  }
  return 1;
}

/**
 * Single source of truth for T10+ elite affix tide gating:
 * - T1–T9 (and any non-finite tide): false for all affixes.
 * - T10: allows `'scorch-wake'` only, and STRICTLY rejects shield-scaling affixes
 *   (`'surge'`, `'bastion'`, `'fission'`) to preserve the T10 zero-armored redline.
 * - T11+: allows all 4 affixes.
 */
export function isEliteAffixAllowedOnTide(
  affixId: AshlingEliteAffixId,
  tideNumber: number,
): boolean {
  if (!Number.isFinite(tideNumber) || !isValidEliteAffixId(affixId)) {
    return false;
  }
  const tide = Math.trunc(tideNumber);
  if (tide < ASHLING_ELITE_DEBUT_TIDE) {
    return false;
  }
  const affix = ASHLING_ELITE_AFFIX_BY_ID[affixId];
  return tide >= affix.minTide;
}

/**
 * Pure deterministic transformer that applies a T10+ elite affix onto a non-Boss `AsherSpec`.
 * - Rejects Boss / Tidebringer specs, invalid affix IDs, already-affixed specs (no double-stack),
 *   `'scorch-wake'` on ranged `stopRange > 0` species (`#4 ember-spitter`, `#8 scorch-hexer`),
 *   and disallowed tides (e.g. T1–T9 or shield-scaling affixes on T10) by returning `spec` unchanged by reference.
 * - Sanitizes all core and optional numeric fields so corrupted `NaN`/`Infinity`/negative inputs
 *   cannot leak through even on fields untouched by the active affix.
 * - Enforces `'bastion'` real `armorShred`-interactive shield DR (1.3x shield on shielded species,
 *   preserving `#7 slag-aegis` `isGlassCoreHeavyShield`; ablative plating shield `max(52, 80% HP)`
 *   with `50%` DR on unshielded species) and strictly non-downgrading hardness (`base >= 0.85` kept).
 * - Scales existing shields cleanly whenever an affix sets `shieldMultiplier` (`'bastion'` 1.3x,
 *   `'surge'` 1.2x, `'fission'` 1.2x on shielded species while leaving unshielded units at 0 shield).
 * - Applies non-downgrading `kbResistFloor` (`'scorch-wake'` 0.25, `'surge'` 0.35, `'bastion'` 0.75),
 *   optional tide-scaled `hpFloorAtBaseScale` (`'scorch-wake'` 32, leaving heavy units untouched),
 *   and optional `rewardFloor` (`'fission'` 7, lifting `#2 ash-mite` `3 -> 7` for exact 1:1 scrap parity
 *   while leaving higher-reward hosts like `#11 cinder-brood` and `#4 ember-spitter` untouched).
 * - Leaves `turretHeatOnHit` untouched on the spec so `'scorch-wake'` applies SSOT `breachHeatBonus`
 *   (`+12`) strictly on contact breach and `nearDeathHeatBonus` (`+8`) on near-zone combat kills
 *   (`y >= nearDeathMinY`) without ever double-dipping ranged spit heat on synthetic fixtures.
 */
export function applyEliteAffixToSpec(
  spec: AsherSpec,
  affixId: AshlingEliteAffixId,
  tideNumber?: number,
): AsherSpec {
  if (spec.isBoss || spec.tidebringerId !== undefined || spec.eliteAffix !== undefined) {
    return spec;
  }
  if (!isValidEliteAffixId(affixId)) {
    return spec;
  }
  if (tideNumber !== undefined && !isEliteAffixAllowedOnTide(affixId, tideNumber)) {
    return spec;
  }
  if (
    affixId === 'scorch-wake' &&
    spec.stopRange !== undefined &&
    (!Number.isFinite(spec.stopRange) || spec.stopRange > 0)
  ) {
    return spec;
  }

  const affix = ASHLING_ELITE_AFFIX_BY_ID[affixId];
  const {
    kbResist: rawKbResist,
    hardness: rawHardness,
    shieldDamageReduction: rawShieldDr,
    unshieldedHardness: rawUnshieldedHardness,
    formIndex: rawFormIndex,
    stopRange: rawStopRange,
    escortAuraRadius: rawEscortAuraRadius,
    escortDamageReduction: rawEscortDamageReduction,
    shieldTetherReduction: rawShieldTetherReduction,
    shieldTetherMaxLinks: rawShieldTetherMaxLinks,
    chargeInterruptThresholdRatio: rawChargeInterruptThresholdRatio,
    splitCount: rawSplitCount,
    attackCooldownSec: rawAttackCooldownSec,
    turretHeatOnHit: rawTurretHeatOnHit,
    bulwarkAura: rawBulwarkAura,
    enrage: rawEnrage,
    ...restSpec
  } = spec;

  const baseMaxHp = Number.isFinite(spec.maxHp) && spec.maxHp > 0 ? spec.maxHp : 1;
  const hpMult = Number.isFinite(affix.hpMultiplier) && affix.hpMultiplier > 0 ? affix.hpMultiplier : 1;
  const scaledHp = baseMaxHp * hpMult;
  let maxHp = Number.isFinite(scaledHp) ? Math.max(1, Math.round(scaledHp)) : 1_000_000_000;
  if (
    affix.hpFloorAtBaseScale !== undefined &&
    Number.isFinite(affix.hpFloorAtBaseScale) &&
    affix.hpFloorAtBaseScale > 0
  ) {
    const scaledFloor = Math.max(
      1,
      Math.round(affix.hpFloorAtBaseScale * resolveTideHpScaleForAffix(tideNumber)),
    );
    if (scaledFloor > maxHp) {
      maxHp = scaledFloor;
    }
  }

  const baseMaxShield = Number.isFinite(spec.maxShield) && spec.maxShield > 0 ? spec.maxShield : 0;
  let maxShield = baseMaxShield;
  if (baseMaxShield > 0) {
    if (
      affix.shieldMultiplier !== undefined &&
      Number.isFinite(affix.shieldMultiplier) &&
      affix.shieldMultiplier > 0
    ) {
      const scaledShield = baseMaxShield * affix.shieldMultiplier;
      maxShield = Number.isFinite(scaledShield)
        ? Math.max(1, Math.round(scaledShield))
        : 1_000_000_000;
    }
  } else if (
    affix.grantShieldHpRatio !== undefined &&
    Number.isFinite(affix.grantShieldHpRatio) &&
    affix.grantShieldHpRatio > 0
  ) {
    const minGrant =
      affix.grantShieldMin !== undefined &&
      Number.isFinite(affix.grantShieldMin) &&
      affix.grantShieldMin > 0
        ? Math.round(affix.grantShieldMin)
        : 1;
    maxShield = Math.max(minGrant, Math.round(maxHp * affix.grantShieldHpRatio));
  }

  const armor = Number.isFinite(spec.armor) && spec.armor > 0 ? spec.armor : 0;
  const radius =
    Number.isFinite(spec.radius) && spec.radius > 0 ? Math.min(200, Math.max(1, spec.radius)) : 12;
  const contactDamage =
    Number.isFinite(spec.contactDamage) && spec.contactDamage >= 0 ? spec.contactDamage : 0;
  const baseReward = Number.isFinite(spec.reward) && spec.reward >= 0 ? Math.trunc(spec.reward) : 0;
  const reward =
    affix.rewardFloor !== undefined &&
    Number.isFinite(affix.rewardFloor) &&
    affix.rewardFloor > 0
      ? Math.max(baseReward, Math.min(1_000_000, Math.round(affix.rewardFloor)))
      : baseReward;

  let speed = Number.isFinite(spec.speed) && spec.speed >= 0 ? spec.speed : 0;
  if (
    affix.speedMultiplier !== undefined &&
    Number.isFinite(affix.speedMultiplier) &&
    affix.speedMultiplier > 0 &&
    speed > 0
  ) {
    const scaledSpeed = speed * affix.speedMultiplier;
    speed = Number.isFinite(scaledSpeed) ? Number(scaledSpeed.toFixed(2)) : 10_000;
  }

  let kbResist: number | undefined =
    rawKbResist !== undefined && Number.isFinite(rawKbResist) ? clampUnit(rawKbResist) : undefined;
  if (affix.kbResistFloor !== undefined && Number.isFinite(affix.kbResistFloor)) {
    kbResist = Math.max(kbResist ?? 0, clampUnit(affix.kbResistFloor));
  }

  let shieldDamageReduction: number | undefined =
    rawShieldDr !== undefined && Number.isFinite(rawShieldDr)
      ? Math.min(0.95, Math.max(0, rawShieldDr))
      : undefined;
  if (
    affix.shieldDamageReductionFloor !== undefined &&
    Number.isFinite(affix.shieldDamageReductionFloor)
  ) {
    const drFloor = Math.min(0.95, Math.max(0, affix.shieldDamageReductionFloor));
    shieldDamageReduction = Math.max(shieldDamageReduction ?? 0, drFloor);
  }

  let hardness: number | undefined =
    rawHardness !== undefined && Number.isFinite(rawHardness) ? clampUnit(rawHardness) : undefined;
  if (affix.hardnessBonus !== undefined && Number.isFinite(affix.hardnessBonus)) {
    let baseHardness: number;
    if (hardness !== undefined) {
      baseHardness = hardness;
    } else {
      const armorH = armor > 0 ? armor / (armor + ARMOR_HARDNESS_SCALE) : 0;
      const shieldH = baseMaxShield > 0 ? SHIELD_HARDNESS_BONUS : 0;
      baseHardness = clampUnit(1 - (1 - armorH) * (1 - shieldH));
    }
    hardness =
      baseHardness >= ASHLING_ELITE_HARDNESS_CAP
        ? baseHardness
        : Number(
            Math.min(ASHLING_ELITE_HARDNESS_CAP, Math.max(0, baseHardness + affix.hardnessBonus)).toFixed(
              4,
            ),
          );
  }

  const unshieldedHardness: number | undefined =
    rawUnshieldedHardness !== undefined && Number.isFinite(rawUnshieldedHardness)
      ? clampUnit(rawUnshieldedHardness)
      : undefined;
  const formIndex: number | undefined =
    rawFormIndex !== undefined && Number.isFinite(rawFormIndex) && rawFormIndex >= 0
      ? Math.min(100, Math.trunc(rawFormIndex))
      : undefined;
  const stopRange: number | undefined =
    rawStopRange !== undefined && Number.isFinite(rawStopRange) && rawStopRange >= 0
      ? Math.min(10_000, rawStopRange)
      : undefined;
  const escortAuraRadius: number | undefined =
    rawEscortAuraRadius !== undefined &&
    Number.isFinite(rawEscortAuraRadius) &&
    rawEscortAuraRadius >= 0
      ? Math.min(10_000, rawEscortAuraRadius)
      : undefined;
  const escortDamageReduction: number | undefined =
    rawEscortDamageReduction !== undefined &&
    Number.isFinite(rawEscortDamageReduction) &&
    rawEscortDamageReduction >= 0
      ? Math.min(0.75, rawEscortDamageReduction)
      : undefined;
  const shieldTetherReduction: number | undefined =
    rawShieldTetherReduction !== undefined &&
    Number.isFinite(rawShieldTetherReduction) &&
    rawShieldTetherReduction >= 0
      ? Math.min(0.75, rawShieldTetherReduction)
      : undefined;
  const shieldTetherMaxLinks: number | undefined =
    rawShieldTetherMaxLinks !== undefined &&
    Number.isFinite(rawShieldTetherMaxLinks) &&
    rawShieldTetherMaxLinks >= 0
      ? Math.min(16, Math.trunc(rawShieldTetherMaxLinks))
      : undefined;
  const chargeInterruptThresholdRatio: number | undefined =
    rawChargeInterruptThresholdRatio !== undefined &&
    Number.isFinite(rawChargeInterruptThresholdRatio) &&
    rawChargeInterruptThresholdRatio >= 0
      ? clampUnit(rawChargeInterruptThresholdRatio)
      : undefined;
  const splitCount: number | undefined =
    rawSplitCount !== undefined && Number.isFinite(rawSplitCount) && rawSplitCount > 0
      ? Math.min(16, Math.trunc(rawSplitCount))
      : undefined;
  const attackCooldownSec: number | undefined =
    rawAttackCooldownSec !== undefined &&
    Number.isFinite(rawAttackCooldownSec) &&
    rawAttackCooldownSec > 0
      ? Math.min(60, rawAttackCooldownSec)
      : undefined;
  const turretHeatOnHit: number | undefined =
    rawTurretHeatOnHit !== undefined &&
    Number.isFinite(rawTurretHeatOnHit) &&
    rawTurretHeatOnHit >= 0
      ? Math.min(1_000_000, rawTurretHeatOnHit)
      : undefined;
  const bulwarkAura: BulwarkAuraSpec | undefined =
    rawBulwarkAura !== undefined &&
    Number.isFinite(rawBulwarkAura.radius) &&
    rawBulwarkAura.radius > 0 &&
    Number.isFinite(rawBulwarkAura.damageReduction) &&
    rawBulwarkAura.damageReduction > 0
      ? {
          radius: Math.min(10_000, rawBulwarkAura.radius),
          damageReduction: Math.min(0.75, rawBulwarkAura.damageReduction),
        }
      : undefined;
  const enrage: EnrageSpec | undefined =
    rawEnrage !== undefined &&
    Number.isFinite(rawEnrage.hpThresholdRatio) &&
    rawEnrage.hpThresholdRatio > 0 &&
    Number.isFinite(rawEnrage.speedMultiplier) &&
    rawEnrage.speedMultiplier > 0
      ? {
          hpThresholdRatio: clampUnit(rawEnrage.hpThresholdRatio),
          speedMultiplier: Math.min(20, Math.max(0.01, rawEnrage.speedMultiplier)),
        }
      : undefined;

  const registeredVariant = resolveExpansionEliteVariant(spec.id, affixId);
  const eliteName =
    registeredVariant !== undefined ? registeredVariant.name : `${affix.name}·${spec.name}`;

  return {
    ...restSpec,
    name: eliteName,
    maxHp,
    maxShield,
    armor,
    speed,
    radius,
    contactDamage,
    reward,
    ...(kbResist !== undefined ? { kbResist } : {}),
    ...(hardness !== undefined ? { hardness } : {}),
    ...(shieldDamageReduction !== undefined ? { shieldDamageReduction } : {}),
    ...(unshieldedHardness !== undefined ? { unshieldedHardness } : {}),
    ...(formIndex !== undefined ? { formIndex } : {}),
    ...(stopRange !== undefined ? { stopRange } : {}),
    ...(escortAuraRadius !== undefined ? { escortAuraRadius } : {}),
    ...(escortDamageReduction !== undefined ? { escortDamageReduction } : {}),
    ...(shieldTetherReduction !== undefined ? { shieldTetherReduction } : {}),
    ...(shieldTetherMaxLinks !== undefined ? { shieldTetherMaxLinks } : {}),
    ...(chargeInterruptThresholdRatio !== undefined ? { chargeInterruptThresholdRatio } : {}),
    ...(splitCount !== undefined ? { splitCount } : {}),
    ...(attackCooldownSec !== undefined ? { attackCooldownSec } : {}),
    ...(turretHeatOnHit !== undefined ? { turretHeatOnHit } : {}),
    ...(bulwarkAura !== undefined ? { bulwarkAura } : {}),
    ...(enrage !== undefined ? { enrage } : {}),
    eliteAffix: affixId,
  };
}
