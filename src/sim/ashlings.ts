/**
 * Expansion Ashling deterministic simulation resolvers & combat rules — Ashlings Team (tide-ashlings).
 * Pure deterministic TypeScript; zero engine, browser, or non-deterministic APIs.
 */

import {
  ASHLING_DEBUT_BY_TIDE,
  EXPANSION_ASHLING_BY_ID,
  EXPANSION_TIDE_REPLACEMENTS,
  type AshlingDebutMeta,
} from '../data/ashlingsExpansion.ts';
import { ASHLING_BY_ID } from '../data/enemies.ts';
import type { TideSpawnGroup as DataTideSpawnGroup } from '../data/types.ts';
import { DEFENSE_LINE_Y, TICK_RATE } from './constants.ts';
import type { SimAshlingDef } from './tide.ts';
import type { Asher } from './types.ts';

export type { AshlingDebutMeta } from '../data/ashlingsExpansion.ts';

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
 * Computes effective combat hardness for hit-flash feel feedback.
 * - Tidebringers keep exact phase hardness.
 * - Shielded-then-broken Ashlings with an explicit unshieldedHardness (e.g. slag-aegis: 0.95 -> 0.15)
 *   drop immediately to their fragile exposed core hardness once shield reaches 0.
 * - All existing Ashlings retain their exact historical hardness behavior.
 */
export function computeAshlingEffectiveHardness(
  target: HardnessTargetSnapshot,
  computeBaseHardness: (armor: number, shield: number) => number,
): number {
  if (target.tidebringerId !== undefined) {
    return clampUnit(target.hardness);
  }
  if (target.shield <= 0 && target.maxShield > 0) {
    const expansionDef = hasOwn.call(EXPANSION_ASHLING_BY_ID, target.kind)
      ? EXPANSION_ASHLING_BY_ID[target.kind]
      : undefined;
    const rawUnshielded =
      target.unshieldedHardness !== undefined && Number.isFinite(target.unshieldedHardness)
        ? target.unshieldedHardness
        : expansionDef?.unshieldedHardness;
    if (rawUnshielded !== undefined && Number.isFinite(rawUnshielded)) {
      return Math.max(clampUnit(rawUnshielded), computeBaseHardness(target.armor, 0));
    }
  }
  const computed = computeBaseHardness(target.armor, target.shield);
  if (target.baseHardness !== undefined && Number.isFinite(target.baseHardness)) {
    const base = clampUnit(target.baseHardness);
    const floor = target.shield > 0 ? base : base * 0.75;
    return Math.max(floor, computed);
  }
  return computed;
}

/**
 * Applies expansion tide spawn-group replacements deterministically (pure function).
 * Per-species Yield-to-SSOT guard:
 * - Only positive finite `count` entries in `baseGroups` mark a species as already present (zero-count
 *   or non-finite stubs never block injection and are omitted from resolved output).
 * - If every valid group in `rule.addGroups` is already present in `baseGroups`, returns `baseGroups`
 *   untouched by exact reference identity.
 * - If only SOME expansion species in `rule.addGroups` / `rule.introducedIds` are already present
 *   (incremental multi-species SSOT merge on T8–T20), adds ONLY unmerged groups (zero duplication),
 *   shields already-present expansion species from deduction, and scales `reduceCounts` proportionally
 *   to the remaining unmerged spawn volume with strict positive-integer count guarantees.
 */
export function resolveExpansionTideSpawnGroups(
  tideNumber: number,
  baseGroups: readonly DataTideSpawnGroup[],
): readonly DataTideSpawnGroup[] {
  if (!Number.isFinite(tideNumber)) {
    return baseGroups;
  }
  const rule = EXPANSION_TIDE_REPLACEMENTS[Math.trunc(tideNumber)];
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

  const filteredAddGroups: DataTideSpawnGroup[] = [];
  const seenAddIds: Record<string, true> = {};
  let totalRuleAddCount = 0;
  let filteredAddCount = 0;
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
    if (!hasOwn.call(presentIds, added.ashlingId)) {
      filteredAddGroups.push(
        addCount === added.count
          ? added
          : {
              ...added,
              count: addCount,
            },
      );
      filteredAddCount += addCount;
    }
  }

  if (filteredAddGroups.length === 0) {
    return baseGroups;
  }

  const isPartialMerge = alreadyPresentIntroduced > 0 || filteredAddCount < totalRuleAddCount;
  const reduceRatio =
    isPartialMerge && totalRuleAddCount > 0 ? clampUnit(filteredAddCount / totalRuleAddCount) : 1;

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

  const resolved: DataTideSpawnGroup[] = [];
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
      // Distribute deductions evenly across twin symmetric spawn groups (e.g. T15-T20 twin ash-dragger)
      const fairShare = Math.ceil(toReduce / remainingMatches);
      const deducted = Math.min(safeCount, fairShare);
      remainingReduce[id] = toReduce - deducted;
      matchingGroupCounts[id] = remainingMatches - 1;
      const nextCount = safeCount - deducted;
      if (nextCount > 0) {
        resolved.push({
          ...group,
          count: nextCount,
        });
      }
    } else {
      resolved.push(
        safeCount === group.count
          ? group
          : {
              ...group,
              count: safeCount,
            },
      );
    }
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
    (asher.archetype === 'spitter' && (asher.turretHeatOnHit ?? 0) > 0);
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
