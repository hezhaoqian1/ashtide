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
 * Yield-to-SSOT guard: if baseGroups already contains any introducedIds, returns baseGroups unchanged
 * so future tide-sys roster merges never double-spawn.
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

  for (let i = 0; i < baseGroups.length; i += 1) {
    const group = baseGroups[i]!;
    for (let j = 0; j < rule.introducedIds.length; j += 1) {
      if (group.ashlingId === rule.introducedIds[j]) {
        return baseGroups;
      }
    }
  }

  const remainingReduce: Record<string, number> = {};
  const matchingGroupCounts: Record<string, number> = {};
  if (rule.reduceCounts !== undefined) {
    const reduceKeys = Object.keys(rule.reduceCounts);
    for (let i = 0; i < reduceKeys.length; i += 1) {
      const key = reduceKeys[i]!;
      const amount = rule.reduceCounts[key];
      if (amount !== undefined && Number.isFinite(amount) && amount > 0) {
        remainingReduce[key] = Math.trunc(amount);
        matchingGroupCounts[key] = 0;
      }
    }
    for (let i = 0; i < baseGroups.length; i += 1) {
      const id = baseGroups[i]!.ashlingId;
      if (hasOwn.call(matchingGroupCounts, id)) {
        matchingGroupCounts[id] = (matchingGroupCounts[id] ?? 0) + 1;
      }
    }
  }

  const resolved: DataTideSpawnGroup[] = [];
  for (let i = 0; i < baseGroups.length; i += 1) {
    const group = baseGroups[i]!;
    const id = group.ashlingId;
    const toReduce = hasOwn.call(remainingReduce, id) ? remainingReduce[id]! : 0;
    if (toReduce > 0) {
      const remainingMatches = Math.max(1, matchingGroupCounts[id] ?? 1);
      // Distribute deductions evenly across twin symmetric spawn groups (e.g. T15-T20 twin ash-dragger)
      const fairShare = Math.ceil(toReduce / remainingMatches);
      const deducted = Math.min(group.count, fairShare);
      remainingReduce[id] = toReduce - deducted;
      matchingGroupCounts[id] = remainingMatches - 1;
      const nextCount = group.count - deducted;
      if (nextCount > 0) {
        resolved.push({
          ...group,
          count: nextCount,
        });
      }
    } else {
      resolved.push(group);
    }
  }

  for (let i = 0; i < rule.addGroups.length; i += 1) {
    const added = rule.addGroups[i]!;
    if (added.count > 0) {
      resolved.push(added);
    }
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
export const SCORCH_HEXER_STOP_TOLERANCE_PX = 2;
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
