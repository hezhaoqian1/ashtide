import { UPGRADE_CARDS } from '../data/cards.ts';
import {
  ALL_CARD_BY_ID,
  EXPANSION_CARD_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  getCardVisualMeta,
  type AnyUpgradeCardDef,
  type ExpansionUpgradeCardDef,
} from '../data/cardsExpansion.ts';
import { generateFieldTuningOffer, getTideDraftKind } from '../data/draft.ts';
import { FIELD_TUNINGS } from '../data/tunings.ts';
import type {
  CardCategory,
  CardEffect,
  FieldTuningDef,
  FieldTuningEffect,
  TideDraftKind,
  UpgradeCardDef,
} from '../data/types.ts';
import {
  applyExpansionCardEffect,
  getOrCreateExpansionMods,
  isImplementedExpansionEffect,
} from './cardsExpansion.ts';
import { DEFAULT_MAX_HP, DEFAULT_TURRET_SPEC } from './constants.ts';
import { nextFloat } from './rng.ts';
import type {
  CardModifiers,
  SimState,
  UpgradeCategory,
  UpgradeChoiceView,
} from './types.ts';

export { UPGRADE_CARDS } from '../data/cards.ts';
export {
  ALL_CARD_BY_ID,
  ALL_UPGRADE_CARDS,
  BASE_CARD_VISUAL_META_BY_ID,
  CARD_ARCHETYPES,
  CARD_VISUAL_META_BY_ID,
  EXPANSION_CARD_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  getActiveSynergyPartners,
  getCardVisualMeta,
} from '../data/cardsExpansion.ts';
export { FIELD_TUNINGS, FIELD_TUNING_BY_ID } from '../data/tunings.ts';
export { RULE_CARD_DRAFT_TIDES } from '../data/types.ts';
export { getTideDraftKind } from '../data/draft.ts';

export const UPGRADE_POOL: readonly UpgradeCardDef[] = UPGRADE_CARDS;
export const FIELD_TUNING_CATEGORY = '野战整备' as const;

const IMPLEMENTED_CARD_EFFECT_KIND_LIST = [
  'split_projectile',
  'kill_heat_vent',
  'missing_hp_overdrive',
  'overheat_blast',
  'ricochet_on_hit',
  'tide_rush_wager',
  'cold_bore_burst',
  'charge_release_cadence',
  'alternating_salvo_polarity',
  'corpse_shrapnel_burst',
  'impact_snare_anchor',
  'long_range_acceleration',
  'regenerating_aegis_plate',
  'hold_fire_field_repair',
  'hit_triggered_counter_salvo',
  'manual_vent_barrier',
  'armor_break_salvage_surge',
  'corridor_chokepoint_compression',
  'splitter_frenzy_harvest',
  'mutual_fragility_pact',
] as const satisfies readonly CardEffect['kind'][];

type ImplementedCardEffectKind = (typeof IMPLEMENTED_CARD_EFFECT_KIND_LIST)[number];
type ImplementedCardEffect = Extract<
  CardEffect,
  { readonly kind: ImplementedCardEffectKind }
>;

const IMPLEMENTED_CARD_EFFECT_KINDS: ReadonlySet<string> = new Set(
  IMPLEMENTED_CARD_EFFECT_KIND_LIST,
);

function isImplementedCardEffect(
  effect: { readonly kind: string } | null | undefined,
): effect is ImplementedCardEffect {
  if (!effect || typeof effect !== 'object') {
    return false;
  }
  return typeof effect.kind === 'string' && IMPLEMENTED_CARD_EFFECT_KINDS.has(effect.kind);
}

export function isCardImplemented(card: AnyUpgradeCardDef): boolean {
  if (!isValidUpgradeCardEntry(card)) {
    return false;
  }
  const effects = card.ruleHook.effects;
  if (effects.length === 0) {
    return false;
  }
  for (let i = 0; i < effects.length; i += 1) {
    const eff = effects[i];
    if (!eff || typeof eff !== 'object') {
      return false;
    }
    if (!isImplementedCardEffect(eff) && !isImplementedExpansionEffect(eff)) {
      return false;
    }
  }
  return true;
}

export const IMPLEMENTED_UPGRADE_CARDS: readonly UpgradeCardDef[] =
  UPGRADE_CARDS.filter(isCardImplemented);

export const IMPLEMENTED_UPGRADE_CARD_IDS: readonly string[] =
  IMPLEMENTED_UPGRADE_CARDS.map((card) => card.id);

export const EXPANSION_IMPLEMENTED_CARDS: readonly ExpansionUpgradeCardDef[] =
  EXPANSION_UPGRADE_CARDS.filter(isCardImplemented);

export const EXPANSION_IMPLEMENTED_CARD_IDS: readonly string[] =
  EXPANSION_IMPLEMENTED_CARDS.map((card) => card.id);

export const ALL_IMPLEMENTED_UPGRADE_CARDS: readonly AnyUpgradeCardDef[] = [
  ...IMPLEMENTED_UPGRADE_CARDS,
  ...EXPANSION_IMPLEMENTED_CARDS,
];

export const ALL_IMPLEMENTED_UPGRADE_CARD_IDS: readonly string[] =
  ALL_IMPLEMENTED_UPGRADE_CARDS.map((card) => card.id);

const upgradeCardsRegistry = new WeakMap<SimState, readonly AnyUpgradeCardDef[]>();
const fieldTuningsRegistry = new WeakMap<SimState, readonly FieldTuningDef[]>();

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function sanitizeFinite(
  value: number,
  fallback: number,
  min: number,
  max?: number,
): number {
  const safe = Number.isFinite(value) ? value : fallback;
  const lowered = safe < min ? min : safe;
  const clamped = max !== undefined && lowered > max ? max : lowered;
  return clamped === 0 ? 0 : clamped;
}

function round2(value: number): number {
  const rounded = Number(value.toFixed(2));
  return rounded === 0 ? 0 : rounded;
}

export function normalizeHp(hp: number, maxHp: number): number {
  const safeMax = sanitizeFinite(maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
  const clamped = clamp(sanitizeFinite(hp, 0, 0, safeMax), 0, safeMax);
  const rounded = Math.round(clamped * 100) / 100;
  const guarded = clamped > 1e-9 && rounded === 0 ? 0.01 : rounded;
  if (guarded <= 0) {
    return 0;
  }
  return guarded > safeMax ? Math.floor(safeMax * 100) / 100 : guarded;
}

function round4(value: number): number {
  const rounded = Number(value.toFixed(4));
  return rounded === 0 ? 0 : rounded;
}

export function createDefaultCardModifiers(): CardModifiers {
  return {
    killOverheatCutSec: 0,
    killOverheatMaxLockCutRatio: 0,
    killHeatRefundMaxPerSec: 0,
    killHeatRefundBudget: 0,
    missingHpFireRatePer10Pct: 0,
    missingHpHeatPer10Pct: 0,
    tideRepairMultiplier: 1,
    overheatBlastDamage: 0,
    overheatBlastRadius: 0,
    overheatBlastKnockback: 0,
    overheatBlastArmorShred: 0,
    overheatExtraLockSec: 0,
    ricochetBounces: 0,
    ricochetSearchRadius: 0,
    ricochetBouncedDamageMult: 1,
    ricochetDirectDamageMult: 1,
    spawnRateMultiplier: 1,
    enemySpeedMultiplier: 1,
    breachDamageMultiplier: 1,
    cleanClearMaxHullLossRatio: 0,
    cleanClearArmorShredBonus: 0,
    cleanClearDamageBonus: 0,
    cleanClearExtraDraftChoices: 0,
    activeTideArmorShredBonus: 0,
    activeTideDamageBonus: 0,
    pendingDraftChoicesCount: 3,
    tuningDamageBonus: 0,
    tuningFireRateBonus: 0,
    tuningCoolRateBonus: 0,
    baseArmorShred: 0,
    coldBoreColdThreshold: 0,
    coldBoreColdDamageMult: 1,
    coldBoreColdArmorShredBonus: 0,
    coldBoreHotThreshold: 100,
    coldBoreHotDamageMult: 1,
    corpseShrapnelRadius: 0,
    corpseShrapnelMaxHpRatio: 0,
    corpseShrapnelArmorShred: 0,
    corpseHealthyThreshold: 1,
    corpseHealthyDamageMult: 1,
    fieldRepairHoldDelaySec: 0,
    fieldRepairPerSec: 0,
    fieldRepairHoldTicks: 0,
    fieldRepairMaxPerTide: 0,
    fieldRepairUsedInTide: 0,
    enemyHpMultiplier: 1,
    incomingDamageMultiplier: 1,
    hasAlternatingPolarity: false,
    oddDamageMult: 1,
    oddArmorShredBonus: 0,
    oddKnockbackMult: 1,
    evenDamageMult: 1,
    evenKnockbackMult: 1,
    evenArmorShredMult: 1,
    snareSlowSpeedMult: 1,
    snareDurationSec: 0,
    snareKnockbackMult: 1,
    snareDirectDamageMult: 1,
    longRangeFarThreshold: 0,
    longRangeFarDamageMult: 1,
    longRangeFarCritBonus: 0,
    longRangeNearThreshold: 0,
    longRangeNearDamageMult: 1,
    spawnWidthMultiplier: 1,
    aegisRechargeSec: 0,
    aegisReady: false,
    aegisCooldownTicks: 0,
    maxHpMultiplier: 1,
    counterSalvoShots: 0,
    counterSalvoHeatRefund: 0,
    counterSalvoFireStaggerSec: 0,
    counterSalvoDamageMult: 1,
    counterSalvoCooldownSec: 0,
    counterSalvoCooldownTicks: 0,
    hasManualVentBarrier: false,
    ventBarrierMinPeakHeat: 100,
    ventBarrierCoolTargetHeat: 0,
    ventBarrierGrant: 0,
    ventBarrierMax: 0,
    ventBarrierOverheatSelfDamage: 0,
    ventBarrierHp: 0,
    ventBarrierArmed: false,
    ventBarrierMaxGrantsPerTide: 0,
    ventBarrierGrantsInTide: 0,
    salvageExtraArmoredPerTide: 0,
    salvageMinExtraTide: 0,
    salvagePulseRadius: 0,
    salvageNearbyShieldStripRatio: 0,
    salvageHullHealOnBreak: 0,
    splitterExtraOffspring: 0,
    splitterExtraPerTide: 0,
    splitterMinExtraTide: 0,
    offspringCritChancePerKill: 0,
    offspringCritMultPerKill: 0,
    offspringMaxStacksPerTide: 0,
    offspringHarvestStacks: 0,
  };
}

function isDefaultBaseCardIds(ids: readonly string[]): boolean {
  if (ids.length !== UPGRADE_CARDS.length) {
    return false;
  }
  for (let i = 0; i < ids.length; i += 1) {
    if (ids[i] !== UPGRADE_CARDS[i]!.id) {
      return false;
    }
  }
  return true;
}

function clearStoredCardPool(state: SimState): void {
  const em = state.expansionMods;
  if (em !== undefined) {
    if (!Array.isArray(em.poolCardIds) || em.poolCardIds.length > 0) {
      em.poolCardIds = [];
    }
    em.emptyCardPool = false;
  }
}

function readArrayElementSafe<T>(arr: readonly T[], index: number): unknown {
  try {
    return arr[index];
  } catch {
    return undefined;
  }
}

function isSafeRecordKey(key: string): boolean {
  if (key.length === 0 || key === '__proto__' || key === 'prototype' || key === 'constructor') {
    return false;
  }
  return !(key in Object.prototype);
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function readCardExclusiveGroupSafe(card: AnyUpgradeCardDef): string | undefined {
  try {
    const group = card.draftPolicy.exclusiveGroup;
    return typeof group === 'string' ? group : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeFieldTuningEntry(entry: unknown): FieldTuningDef | null {
  try {
    if (entry === null || entry === undefined || typeof entry !== 'object') {
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(entry, 'id')) {
      return null;
    }
    const candidate = entry as Record<string, unknown>;
    const id = candidate.id;
    if (typeof id !== 'string' || !isSafeRecordKey(id)) {
      return null;
    }
    const name = candidate.name;
    if (typeof name !== 'string') {
      return null;
    }
    const summary = candidate.summary;
    if (typeof summary !== 'string') {
      return null;
    }
    const rawMinTide = candidate.minTide;
    let minTide: number | undefined;
    if (rawMinTide !== undefined) {
      if (typeof rawMinTide !== 'number' || !Number.isFinite(rawMinTide) || rawMinTide < 1) {
        return null;
      }
      minTide = Math.trunc(rawMinTide);
    }
    const rawMaxStacks = candidate.maxStacks;
    let maxStacks: number | undefined;
    if (rawMaxStacks !== undefined) {
      if (
        typeof rawMaxStacks !== 'number' ||
        !Number.isFinite(rawMaxStacks) ||
        rawMaxStacks < 1
      ) {
        return null;
      }
      maxStacks = Math.trunc(rawMaxStacks);
    }
    const rawEffect = candidate.effect;
    if (rawEffect === null || rawEffect === undefined || typeof rawEffect !== 'object') {
      return null;
    }
    const effObj = rawEffect as Record<string, unknown>;
    const kind = effObj.kind;
    let effect: FieldTuningEffect;
    switch (kind) {
      case 'barrel_damage': {
        const damageBonusRatio = effObj.damageBonusRatio;
        if (!isFiniteNonNegativeNumber(damageBonusRatio)) {
          return null;
        }
        effect = { kind: 'barrel_damage', damageBonusRatio };
        break;
      }
      case 'fire_cadence': {
        const fireRateBonusRatio = effObj.fireRateBonusRatio;
        const heatPerShotMultiplier = effObj.heatPerShotMultiplier;
        if (
          !isFiniteNonNegativeNumber(fireRateBonusRatio) ||
          (heatPerShotMultiplier !== undefined &&
            !isFiniteNonNegativeNumber(heatPerShotMultiplier))
        ) {
          return null;
        }
        effect =
          heatPerShotMultiplier !== undefined
            ? { kind: 'fire_cadence', fireRateBonusRatio, heatPerShotMultiplier }
            : { kind: 'fire_cadence', fireRateBonusRatio };
        break;
      }
      case 'cooling_capacity': {
        const coolRateBonusRatio = effObj.coolRateBonusRatio;
        const heatCapacityBonus = effObj.heatCapacityBonus;
        if (
          !isFiniteNonNegativeNumber(coolRateBonusRatio) ||
          !isFiniteNonNegativeNumber(heatCapacityBonus)
        ) {
          return null;
        }
        effect = { kind: 'cooling_capacity', coolRateBonusRatio, heatCapacityBonus };
        break;
      }
      case 'hull_repair': {
        const instantRepair = effObj.instantRepair;
        if (!isFiniteNonNegativeNumber(instantRepair)) {
          return null;
        }
        effect = { kind: 'hull_repair', instantRepair };
        break;
      }
      case 'hull_plating': {
        const maxHpBonus = effObj.maxHpBonus;
        const instantRepair = effObj.instantRepair;
        if (!isFiniteNonNegativeNumber(maxHpBonus) || !isFiniteNonNegativeNumber(instantRepair)) {
          return null;
        }
        effect = { kind: 'hull_plating', maxHpBonus, instantRepair };
        break;
      }
      case 'armor_penetration': {
        const armorShredBonus = effObj.armorShredBonus;
        if (!isFiniteNonNegativeNumber(armorShredBonus)) {
          return null;
        }
        effect = { kind: 'armor_penetration', armorShredBonus };
        break;
      }
      default:
        return null;
    }

    return {
      id,
      name,
      summary,
      ...(minTide !== undefined ? { minTide } : {}),
      ...(maxStacks !== undefined ? { maxStacks } : {}),
      effect,
    };
  } catch {
    return null;
  }
}

export function isValidFieldTuningEntry(entry: unknown): entry is FieldTuningDef {
  return sanitizeFieldTuningEntry(entry) !== null;
}

export function isValidUpgradeCardEntry(card: unknown): card is AnyUpgradeCardDef {
  try {
    if (card === null || card === undefined || typeof card !== 'object') {
      return false;
    }
    if (!Object.prototype.hasOwnProperty.call(card, 'id')) {
      return false;
    }
    const candidate = card as Partial<AnyUpgradeCardDef>;
    if (typeof candidate.id !== 'string') {
      return false;
    }
    if (typeof candidate.name !== 'string') {
      return false;
    }
    const category = candidate.category;
    if (
      category !== 'chassis' &&
      category !== 'ballistics' &&
      category !== 'survival' &&
      category !== 'tide'
    ) {
      return false;
    }
    const rarity = (candidate as { rarity?: unknown }).rarity;
    if (rarity !== undefined && typeof rarity !== 'string') {
      return false;
    }
    const archetype = (candidate as { archetype?: unknown }).archetype;
    if (archetype !== undefined && typeof archetype !== 'string') {
      return false;
    }
    const oneLiner = (candidate as { oneLiner?: unknown }).oneLiner;
    if (oneLiner !== undefined && typeof oneLiner !== 'string') {
      return false;
    }
    const ruleHook = candidate.ruleHook;
    if (
      ruleHook === null ||
      ruleHook === undefined ||
      typeof ruleHook !== 'object' ||
      typeof (ruleHook as { ruleChangeSummary?: unknown }).ruleChangeSummary !== 'string' ||
      !Array.isArray(ruleHook.effects)
    ) {
      return false;
    }
    const effects = ruleHook.effects as readonly unknown[];
    for (let i = 0; i < effects.length; i += 1) {
      const eff = effects[i];
      if (
        eff === null ||
        eff === undefined ||
        typeof eff !== 'object' ||
        typeof (eff as { kind?: unknown }).kind !== 'string'
      ) {
        return false;
      }
    }
    const draftPolicy = candidate.draftPolicy;
    if (draftPolicy === null || draftPolicy === undefined || typeof draftPolicy !== 'object') {
      return false;
    }
    const exclusiveGroup = (draftPolicy as { exclusiveGroup?: unknown }).exclusiveGroup;
    if (exclusiveGroup !== undefined && typeof exclusiveGroup !== 'string') {
      return false;
    }
    const excludedTurrets = (draftPolicy as { excludedTurrets?: unknown }).excludedTurrets;
    if (excludedTurrets !== undefined && !Array.isArray(excludedTurrets)) {
      return false;
    }
    const conflictsWithCardIds = (draftPolicy as { conflictsWithCardIds?: unknown })
      .conflictsWithCardIds;
    if (conflictsWithCardIds !== undefined && !Array.isArray(conflictsWithCardIds)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function registerUpgradeCards(
  state: SimState,
  cards: readonly AnyUpgradeCardDef[],
): void {
  if (cards === UPGRADE_CARDS) {
    upgradeCardsRegistry.set(state, cards);
    clearStoredCardPool(state);
    return;
  }

  if (cards.length === 0) {
    const empty: readonly AnyUpgradeCardDef[] = [];
    upgradeCardsRegistry.set(state, empty);
    const em = getOrCreateExpansionMods(state);
    em.poolCardIds = [];
    em.emptyCardPool = true;
    return;
  }

  const seen = new Set<string>();
  const uniqueIds: string[] = [];
  const uniqueCards: AnyUpgradeCardDef[] = [];
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (!isValidUpgradeCardEntry(card)) {
      continue;
    }
    const id = card.id;
    if (!seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
      uniqueCards.push(card);
    }
  }

  if (uniqueIds.length === 0) {
    const empty: readonly AnyUpgradeCardDef[] = [];
    upgradeCardsRegistry.set(state, empty);
    const em = getOrCreateExpansionMods(state);
    em.poolCardIds = [];
    em.emptyCardPool = true;
    return;
  }

  upgradeCardsRegistry.set(state, uniqueCards);
  if (isDefaultBaseCardIds(uniqueIds)) {
    clearStoredCardPool(state);
    return;
  }

  const em = getOrCreateExpansionMods(state);
  em.poolCardIds = uniqueIds;
  em.emptyCardPool = false;
}

export function registerFieldTunings(
  state: SimState,
  tunings: readonly FieldTuningDef[],
): void {
  if (tunings === FIELD_TUNINGS) {
    fieldTuningsRegistry.set(state, tunings);
    return;
  }
  if (!Array.isArray(tunings)) {
    fieldTuningsRegistry.set(state, []);
    return;
  }
  const sanitized: FieldTuningDef[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tunings.length; i += 1) {
    const entry = sanitizeFieldTuningEntry(readArrayElementSafe(tunings, i));
    if (entry === null || seen.has(entry.id)) {
      continue;
    }
    seen.add(entry.id);
    sanitized.push(entry);
  }
  fieldTuningsRegistry.set(state, sanitized);
}

export function resolveRegisteredCardPool(
  state: SimState,
  cardPool?: readonly AnyUpgradeCardDef[],
): readonly AnyUpgradeCardDef[] {
  if (cardPool !== undefined) {
    return cardPool;
  }
  const cached = upgradeCardsRegistry.get(state);
  if (cached !== undefined) {
    return cached;
  }
  if (state.expansionMods?.emptyCardPool === true) {
    const empty: readonly AnyUpgradeCardDef[] = [];
    upgradeCardsRegistry.set(state, empty);
    return empty;
  }
  const storedIds = state.expansionMods?.poolCardIds;
  if (Array.isArray(storedIds) && storedIds.length > 0) {
    const reconstructed: AnyUpgradeCardDef[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < storedIds.length; i += 1) {
      const id = storedIds[i];
      if (typeof id !== 'string' || seen.has(id)) {
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, id)) {
        const def = ALL_CARD_BY_ID[id];
        if (def !== undefined) {
          seen.add(id);
          reconstructed.push(def);
        }
      }
    }
    upgradeCardsRegistry.set(state, reconstructed);
    return reconstructed;
  }
  return UPGRADE_CARDS;
}

function resolveCardPool(
  state: SimState,
  cardPool?: readonly AnyUpgradeCardDef[],
): readonly AnyUpgradeCardDef[] {
  return resolveRegisteredCardPool(state, cardPool);
}

function resolveTuningPool(
  state: SimState,
  tuningPool?: readonly FieldTuningDef[],
): readonly FieldTuningDef[] {
  if (tuningPool !== undefined) {
    return Array.isArray(tuningPool) ? tuningPool : [];
  }
  return fieldTuningsRegistry.get(state) ?? FIELD_TUNINGS;
}

export function mapCardCategory(category: CardCategory): UpgradeCategory {
  switch (category) {
    case 'chassis':
      return '炮体改造';
    case 'ballistics':
      return '弹道附加';
    case 'survival':
      return '生存';
    case 'tide':
      return '潮汐';
  }
}

export function getUpgradeStackCount(state: SimState, cardId: string): number {
  let count = 0;
  for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
    if (state.appliedUpgrades[i] === cardId) {
      count += 1;
    }
  }
  return count;
}

export function getOwnedTuningCount(state: SimState, tuningId: string): number {
  if (typeof tuningId !== 'string' || !isSafeRecordKey(tuningId)) {
    return 0;
  }
  try {
    const counts: unknown = state.ownedTuningCounts;
    if (
      counts === null ||
      counts === undefined ||
      typeof counts !== 'object' ||
      Array.isArray(counts)
    ) {
      return 0;
    }
    if (!Object.prototype.hasOwnProperty.call(counts, tuningId)) {
      return 0;
    }
    const raw = (counts as Record<string, unknown>)[tuningId];
    return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
  } catch {
    return 0;
  }
}

function isCardEligible(
  state: SimState,
  card: AnyUpgradeCardDef,
  pool: readonly AnyUpgradeCardDef[],
): boolean {
  if (!isCardImplemented(card)) {
    return false;
  }

  const policy = card.draftPolicy;
  const upcomingTide = state.tide + 1;
  const minTide = Math.trunc(sanitizeFinite(policy.minTide, 1, 1, 1_000));
  if (!Number.isFinite(upcomingTide) || upcomingTide < minTide) {
    return false;
  }

  const maxStacks = Math.trunc(sanitizeFinite(policy.maxStacks, 1, 0, 1_000));
  if (getUpgradeStackCount(state, card.id) >= maxStacks) {
    return false;
  }

  if (
    Array.isArray(policy.excludedTurrets) &&
    policy.excludedTurrets.some((tid) => tid === state.turret.spec.id)
  ) {
    return false;
  }

  if (
    'requiresBurnSource' in policy &&
    policy.requiresBurnSource === true &&
    !(
      (state.turret.spec.burnDurationSec ?? 0) > 0 ||
      state.expansionMods?.hasEmberDetonator === true
    )
  ) {
    return false;
  }

  const exclusiveGroup = readCardExclusiveGroupSafe(card);
  if (
    exclusiveGroup !== undefined &&
    Array.isArray(state.appliedUpgrades) &&
    state.appliedUpgrades.length > 0
  ) {
    const checkedPoolIds = new Set<string>();
    for (let i = 0; i < pool.length; i += 1) {
      const other = readArrayElementSafe(pool, i);
      if (!isValidUpgradeCardEntry(other)) {
        continue;
      }
      const otherId = other.id;
      if (checkedPoolIds.has(otherId)) {
        continue;
      }
      checkedPoolIds.add(otherId);
      if (
        otherId !== card.id &&
        readCardExclusiveGroupSafe(other) === exclusiveGroup &&
        getUpgradeStackCount(state, otherId) > 0
      ) {
        return false;
      }
    }
    for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
      const appliedId = state.appliedUpgrades[i];
      if (
        typeof appliedId !== 'string' ||
        appliedId === card.id ||
        checkedPoolIds.has(appliedId)
      ) {
        continue;
      }
      const def = Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, appliedId)
        ? ALL_CARD_BY_ID[appliedId]
        : undefined;
      if (def !== undefined && def.draftPolicy.exclusiveGroup === exclusiveGroup) {
        return false;
      }
    }
  }

  if (
    'conflictsWithCardIds' in policy &&
    Array.isArray(policy.conflictsWithCardIds) &&
    policy.conflictsWithCardIds.length > 0
  ) {
    for (let i = 0; i < policy.conflictsWithCardIds.length; i += 1) {
      const conflictId = policy.conflictsWithCardIds[i]!;
      if (conflictId !== card.id && getUpgradeStackCount(state, conflictId) > 0) {
        return false;
      }
    }
  }

  if (state.appliedUpgrades.length > 0) {
    for (let i = 0; i < pool.length; i += 1) {
      const other = pool[i];
      if (!isValidUpgradeCardEntry(other)) {
        continue;
      }
      if (other.id === card.id || getUpgradeStackCount(state, other.id) <= 0) {
        continue;
      }
      const otherPolicy = other.draftPolicy;
      if (
        'conflictsWithCardIds' in otherPolicy &&
        Array.isArray(otherPolicy.conflictsWithCardIds) &&
        otherPolicy.conflictsWithCardIds.includes(card.id)
      ) {
        return false;
      }
    }
    for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
      const appliedId = state.appliedUpgrades[i]!;
      if (appliedId === card.id) {
        continue;
      }
      let inPool = false;
      for (let j = 0; j < pool.length; j += 1) {
        const poolCard = pool[j];
        if (isValidUpgradeCardEntry(poolCard) && poolCard.id === appliedId) {
          inPool = true;
          break;
        }
      }
      if (inPool) {
        continue;
      }
      const def =
        typeof appliedId === 'string' &&
        Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, appliedId)
          ? ALL_CARD_BY_ID[appliedId]
          : undefined;
      if (
        def !== undefined &&
        'conflictsWithCardIds' in def.draftPolicy &&
        Array.isArray(def.draftPolicy.conflictsWithCardIds) &&
        def.draftPolicy.conflictsWithCardIds.includes(card.id)
      ) {
        return false;
      }
    }
  }

  return true;
}

export function countEligibleUpgrades(
  state: SimState,
  cardPool?: readonly AnyUpgradeCardDef[],
): number {
  const pool = resolveCardPool(state, cardPool);
  const seen = new Set<string>();
  let count = 0;
  for (let i = 0; i < pool.length; i += 1) {
    const card = pool[i];
    if (!isValidUpgradeCardEntry(card)) {
      continue;
    }
    if (seen.has(card.id)) {
      continue;
    }
    seen.add(card.id);
    if (isCardEligible(state, card, pool)) {
      count += 1;
    }
  }
  return count;
}

function isExpansionCardId(cardId: string): boolean {
  return Object.prototype.hasOwnProperty.call(EXPANSION_CARD_BY_ID, cardId);
}

function poolHasExpansionCards(pool: readonly AnyUpgradeCardDef[]): boolean {
  for (let i = 0; i < pool.length; i += 1) {
    const card = pool[i];
    if (isValidUpgradeCardEntry(card) && isExpansionCardId(card.id)) {
      return true;
    }
  }
  return false;
}

function shuffleDeterministic(state: SimState, items: AnyUpgradeCardDef[]): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextFloat(state) * (i + 1));
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
}

export function recordOfferedRuleCards(
  state: SimState,
  choices: readonly UpgradeChoiceView[],
  cardPool?: readonly AnyUpgradeCardDef[],
): void {
  if (choices.length === 0) {
    return;
  }
  const pool = resolveCardPool(state, cardPool);
  if (!poolHasExpansionCards(pool)) {
    return;
  }
  const em = getOrCreateExpansionMods(state);
  const offeredIds: string[] = [];
  let offeredExpansion = false;
  for (let i = 0; i < choices.length; i += 1) {
    const id = choices[i]!.id;
    offeredIds.push(id);
    if (isExpansionCardId(id)) {
      offeredExpansion = true;
    }
  }
  em.lastOfferedRuleCardIds = offeredIds;
  const prevDry = Number.isFinite(em.consecutiveNoExpansionDrafts)
    ? Math.max(0, Math.trunc(em.consecutiveNoExpansionDrafts))
    : 0;
  em.consecutiveNoExpansionDrafts = offeredExpansion ? 0 : Math.min(1_000, prevDry + 1);
}

export function rollUpgradeChoices(
  state: SimState,
  count = 3,
  cardPool?: readonly AnyUpgradeCardDef[],
): UpgradeChoiceView[] {
  const targetCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 3;
  if (targetCount === 0) {
    return [];
  }

  const pool = resolveCardPool(state, cardPool);
  const eligible: AnyUpgradeCardDef[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < pool.length; i += 1) {
    const card = pool[i];
    if (!isValidUpgradeCardEntry(card)) {
      continue;
    }
    if (seenIds.has(card.id)) {
      continue;
    }
    seenIds.add(card.id);
    if (isCardEligible(state, card, pool)) {
      eligible.push(card);
    }
  }

  if (eligible.length === 0) {
    return [];
  }

  const take = Math.min(targetCount, eligible.length);
  let ordered: AnyUpgradeCardDef[];

  if (take < eligible.length && poolHasExpansionCards(pool)) {
    const em = state.expansionMods;
    const recentIds = em !== undefined && Array.isArray(em.lastOfferedRuleCardIds)
      ? em.lastOfferedRuleCardIds
      : [];
    const fresh: AnyUpgradeCardDef[] = [];
    const recent: AnyUpgradeCardDef[] = [];
    for (let i = 0; i < eligible.length; i += 1) {
      const card = eligible[i]!;
      if (recentIds.includes(card.id)) {
        recent.push(card);
      } else {
        fresh.push(card);
      }
    }
    shuffleDeterministic(state, fresh);
    shuffleDeterministic(state, recent);
    ordered = fresh.concat(recent);

    const dryStreak =
      em !== undefined && Number.isFinite(em.consecutiveNoExpansionDrafts)
        ? Math.max(0, Math.trunc(em.consecutiveNoExpansionDrafts))
        : 0;
    if (dryStreak >= 1) {
      let hasExpInTake = false;
      for (let i = 0; i < take; i += 1) {
        if (isExpansionCardId(ordered[i]!.id)) {
          hasExpInTake = true;
          break;
        }
      }
      if (!hasExpInTake) {
        for (let k = take; k < ordered.length; k += 1) {
          if (isExpansionCardId(ordered[k]!.id)) {
            const swapIdx = Math.floor(nextFloat(state) * take);
            const tmp = ordered[swapIdx]!;
            ordered[swapIdx] = ordered[k]!;
            ordered[k] = tmp;
            break;
          }
        }
      }
    }
  } else {
    shuffleDeterministic(state, eligible);
    ordered = eligible;
  }

  const choices: UpgradeChoiceView[] = [];
  for (let i = 0; i < take; i += 1) {
    const card = ordered[i]!;
    const visualMeta = getCardVisualMeta(card.id);
    choices.push({
      id: card.id,
      name: card.name,
      category: mapCardCategory(card.category),
      summary: card.ruleHook.ruleChangeSummary,
      kind: 'rule_card',
      ...(visualMeta !== undefined
        ? {
            archetype: visualMeta.archetype,
            rarity: visualMeta.rarity,
            oneLiner: visualMeta.oneLiner,
          }
        : {
            rarity: card.rarity,
            ...('archetype' in card ? { archetype: card.archetype } : {}),
            ...('oneLiner' in card ? { oneLiner: card.oneLiner } : {}),
          }),
    });
  }
  return choices;
}

export function countEligibleFieldTunings(
  state: SimState,
  tuningPool?: readonly FieldTuningDef[],
): number {
  const pool = resolveTuningPool(state, tuningPool);
  const upcomingTide = state.tide + 1;
  if (!Number.isFinite(state.tide) || !Number.isFinite(upcomingTide) || upcomingTide < 1) {
    return 0;
  }
  const isFullHp =
    Number.isFinite(state.hp) &&
    Number.isFinite(state.maxHp) &&
    state.hp >= state.maxHp - 1e-6;
  const isShredCapped =
    Number.isFinite(state.cardMods.baseArmorShred) &&
    state.cardMods.baseArmorShred >= 1 - 1e-6;

  const seen = new Set<string>();
  let count = 0;
  for (let i = 0; i < pool.length; i += 1) {
    const tuning = sanitizeFieldTuningEntry(readArrayElementSafe(pool, i));
    if (tuning === null) {
      continue;
    }
    if (seen.has(tuning.id)) {
      continue;
    }
    seen.add(tuning.id);

    const minTide = tuning.minTide ?? 1;
    if (upcomingTide < minTide) {
      continue;
    }
    if (
      tuning.maxStacks !== undefined &&
      (!Number.isFinite(tuning.maxStacks) ||
        getOwnedTuningCount(state, tuning.id) >= tuning.maxStacks)
    ) {
      continue;
    }
    if (isFullHp && tuning.effect.kind === 'hull_repair') {
      continue;
    }
    if (isShredCapped && tuning.effect.kind === 'armor_penetration') {
      continue;
    }
    count += 1;
  }
  return count;
}

export function rollFieldTuningChoices(
  state: SimState,
  count = 3,
  tuningPool?: readonly FieldTuningDef[],
): UpgradeChoiceView[] {
  const targetCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 3;
  const upcomingTide = state.tide + 1;
  if (
    targetCount === 0 ||
    !Number.isFinite(state.tide) ||
    !Number.isFinite(upcomingTide) ||
    upcomingTide < 1
  ) {
    return [];
  }

  const rawPool = resolveTuningPool(state, tuningPool);
  const validPool: FieldTuningDef[] = [];
  const seen = new Set<string>();
  const safeOwnedCounts = new Map<string, number>();
  for (let i = 0; i < rawPool.length; i += 1) {
    const tuning = sanitizeFieldTuningEntry(readArrayElementSafe(rawPool, i));
    if (tuning === null || seen.has(tuning.id)) {
      continue;
    }
    seen.add(tuning.id);
    validPool.push(tuning);
    safeOwnedCounts.set(tuning.id, getOwnedTuningCount(state, tuning.id));
  }
  if (validPool.length === 0) {
    return [];
  }

  const offered = generateFieldTuningOffer({
    tunings: validPool,
    offerCount: targetCount,
    rng: { next: () => nextFloat(state) },
    tideNumber: upcomingTide,
    currentHp: state.hp,
    maxHp: state.maxHp,
    currentArmorShred: state.cardMods.baseArmorShred,
    ownedTuningCounts: safeOwnedCounts,
  });

  const choices: UpgradeChoiceView[] = [];
  for (let i = 0; i < offered.length; i += 1) {
    const tuning = offered[i]!;
    choices.push({
      id: tuning.id,
      name: tuning.name,
      category: FIELD_TUNING_CATEGORY,
      summary: tuning.summary,
      kind: 'field_tuning',
    });
  }
  return choices;
}

export function resolveDraftOfferKind(
  state: SimState,
  cardPool?: readonly AnyUpgradeCardDef[],
  tuningPool?: readonly FieldTuningDef[],
): TideDraftKind | null {
  const scheduled = getTideDraftKind(state.tide);
  if (scheduled === 'rule_card') {
    if (countEligibleUpgrades(state, cardPool) > 0) {
      return 'rule_card';
    }
    if (countEligibleFieldTunings(state, tuningPool) > 0) {
      return 'field_tuning';
    }
    return null;
  }

  if (countEligibleFieldTunings(state, tuningPool) > 0) {
    return 'field_tuning';
  }
  if (countEligibleUpgrades(state, cardPool) > 0) {
    return 'rule_card';
  }
  return null;
}

function applyCardEffect(state: SimState, effect: ImplementedCardEffect): void {
  const cm = state.cardMods;

  switch (effect.kind) {
    case 'split_projectile': {
      const spec = state.turret.spec;
      const baseCount = Math.trunc(
        sanitizeFinite(spec.projectileCount, DEFAULT_TURRET_SPEC.projectileCount, 1, 64),
      );
      const countMult = sanitizeFinite(effect.countMultiplier, 1, 1, 24);
      const nextCount = Math.min(24, Math.max(1, Math.round(baseCount * countMult)));

      const baseSpread = sanitizeFinite(
        spec.spreadRad,
        DEFAULT_TURRET_SPEC.spreadRad,
        0,
        Math.PI / 2,
      );
      const spreadAddHalfRad =
        (sanitizeFinite(effect.spreadAddDeg, 0, 0, 120) * Math.PI) / 180 / 2;
      const nextSpread = Math.max(
        baseSpread,
        Math.min(Math.PI / 3, round4(baseSpread + spreadAddHalfRad)),
      );

      const baseDamage = sanitizeFinite(
        spec.damage,
        DEFAULT_TURRET_SPEC.damage,
        0,
        1_000_000_000,
      );
      const dmgMult = sanitizeFinite(effect.damageMultiplier, 1, 0, 100);
      const nextDamage = baseDamage > 0 ? Math.max(1, round2(baseDamage * dmgMult)) : 0;

      const basePierce = Math.trunc(
        sanitizeFinite(spec.pierce, DEFAULT_TURRET_SPEC.pierce, 0, 1_000),
      );
      const pierceDelta = Math.trunc(sanitizeFinite(effect.pierceDelta, 0, -100, 100));
      const nextPierce = Math.max(0, basePierce + pierceDelta);

      state.turret.spec = {
        ...spec,
        projectileCount: nextCount,
        spreadRad: nextSpread,
        damage: nextDamage,
        pierce: nextPierce,
      };
      break;
    }

    case 'kill_heat_vent': {
      const spec = state.turret.spec;
      const baseCoolRate = sanitizeFinite(
        spec.coolRate,
        DEFAULT_TURRET_SPEC.coolRate,
        0,
        1_000_000,
      );
      const passiveMult = sanitizeFinite(effect.passiveCoolMultiplier, 1, 0, 100);
      state.turret.spec = {
        ...spec,
        coolRate: Math.max(0, round2(baseCoolRate * passiveMult)),
      };

      const baseRefund = sanitizeFinite(state.killHeatRefund, 0, 0, 1_000_000);
      state.killHeatRefund = round2(
        baseRefund + sanitizeFinite(effect.heatRefund, 0, 0, 1_000_000),
      );

      const baseCut = sanitizeFinite(cm.killOverheatCutSec, 0, 0, 1_000);
      cm.killOverheatCutSec = round2(
        baseCut + sanitizeFinite(effect.overheatLockCutSec, 0, 0, 1_000),
      );

      const rawRatio = effect.maxLockCutRatio ?? 0.5;
      const sanitizedRatio = sanitizeFinite(rawRatio, 0.5, 0, 1);
      const ratio = round4(sanitizedRatio > 0 ? sanitizedRatio : 0.5);
      const prevRatio = sanitizeFinite(cm.killOverheatMaxLockCutRatio, 0, 0, 1);
      cm.killOverheatMaxLockCutRatio = prevRatio > 0 ? Math.min(prevRatio, ratio) : ratio;

      const refundCap = sanitizeFinite(effect.maxHeatRefundPerSec ?? 0, 0, 0, 1_000_000);
      if (refundCap > 0) {
        const nextCap = round2(
          sanitizeFinite(cm.killHeatRefundMaxPerSec, 0, 0, 1_000_000) + refundCap,
        );
        cm.killHeatRefundMaxPerSec = nextCap;
        cm.killHeatRefundBudget = nextCap;
      }
      break;
    }

    case 'missing_hp_overdrive': {
      const baseFr = sanitizeFinite(cm.missingHpFireRatePer10Pct, 0, 0, 100);
      cm.missingHpFireRatePer10Pct = round4(
        baseFr + sanitizeFinite(effect.fireRatePer10PctMissing, 0, 0, 100),
      );

      const baseHeat = sanitizeFinite(cm.missingHpHeatPer10Pct, 0, 0, 100);
      cm.missingHpHeatPer10Pct = round4(
        baseHeat + sanitizeFinite(effect.heatPerShotPer10PctMissing, 0, 0, 100),
      );

      const baseRepairMult = sanitizeFinite(cm.tideRepairMultiplier, 1, 0, 100);
      cm.tideRepairMultiplier = round4(
        baseRepairMult * sanitizeFinite(effect.tideRepairMultiplier, 1, 0, 100),
      );
      break;
    }

    case 'overheat_blast': {
      const baseDmg = sanitizeFinite(cm.overheatBlastDamage, 0, 0, 1_000_000);
      cm.overheatBlastDamage = round2(
        baseDmg + sanitizeFinite(effect.damage, 0, 0, 1_000_000),
      );

      const baseRadius = sanitizeFinite(cm.overheatBlastRadius, 0, 0, 10_000);
      cm.overheatBlastRadius = round2(
        Math.max(baseRadius, sanitizeFinite(effect.radius, 0, 0, 10_000)),
      );

      const baseKnockback = sanitizeFinite(cm.overheatBlastKnockback, 0, 0, 10_000);
      cm.overheatBlastKnockback = round2(
        baseKnockback + sanitizeFinite(effect.knockback, 0, 0, 10_000),
      );

      const baseShred = sanitizeFinite(cm.overheatBlastArmorShred, 0, 0, 1);
      cm.overheatBlastArmorShred = round4(
        clamp(baseShred + sanitizeFinite(effect.armorShred, 0, 0, 1), 0, 1),
      );

      const baseExtraLock = sanitizeFinite(cm.overheatExtraLockSec, 0, 0, 1_000);
      cm.overheatExtraLockSec = round2(
        baseExtraLock + sanitizeFinite(effect.extraLockSec, 0, 0, 1_000),
      );

      if (effect.heatPerShotMultiplier !== undefined) {
        const spec = state.turret.spec;
        const baseHeatPerShot = sanitizeFinite(
          spec.heatPerShot,
          DEFAULT_TURRET_SPEC.heatPerShot,
          0,
          1_000_000,
        );
        const heatMult = sanitizeFinite(effect.heatPerShotMultiplier, 1, 0, 100);
        state.turret.spec = {
          ...spec,
          heatPerShot: round4(baseHeatPerShot * heatMult),
        };
      }
      break;
    }

    case 'ricochet_on_hit': {
      const baseBounces = Math.trunc(sanitizeFinite(cm.ricochetBounces, 0, 0, 100));
      cm.ricochetBounces =
        baseBounces + Math.trunc(sanitizeFinite(effect.bounces, 0, 0, 100));

      const baseSearch = sanitizeFinite(cm.ricochetSearchRadius, 0, 0, 10_000);
      cm.ricochetSearchRadius = round2(
        Math.max(baseSearch, sanitizeFinite(effect.searchRadius, 0, 0, 10_000)),
      );

      const baseBouncedMult = sanitizeFinite(cm.ricochetBouncedDamageMult, 1, 0, 100);
      cm.ricochetBouncedDamageMult = round4(
        baseBouncedMult * sanitizeFinite(effect.bouncedDamageMultiplier, 1, 0, 100),
      );

      const baseDirectMult = sanitizeFinite(cm.ricochetDirectDamageMult, 1, 0, 100);
      cm.ricochetDirectDamageMult = round4(
        baseDirectMult * sanitizeFinite(effect.directDamageMultiplier, 1, 0, 100),
      );
      break;
    }

    case 'tide_rush_wager': {
      const baseSpawnMult = sanitizeFinite(cm.spawnRateMultiplier, 1, 0.01, 100);
      cm.spawnRateMultiplier = round4(
        baseSpawnMult * sanitizeFinite(effect.spawnRateMultiplier, 1, 0.01, 100),
      );

      const baseSpeedMult = sanitizeFinite(cm.enemySpeedMultiplier, 1, 0.01, 100);
      cm.enemySpeedMultiplier = round4(
        baseSpeedMult * sanitizeFinite(effect.enemySpeedMultiplier, 1, 0.01, 100),
      );

      const baseBreachMult = sanitizeFinite(cm.breachDamageMultiplier, 1, 0, 100);
      cm.breachDamageMultiplier = round4(
        baseBreachMult * sanitizeFinite(effect.breachDamageTakenMultiplier, 1, 0, 100),
      );

      if (effect.cleanClearMaxHullLossRatio !== undefined) {
        const prevMaxLoss = sanitizeFinite(cm.cleanClearMaxHullLossRatio, 0, 0, 0.25);
        cm.cleanClearMaxHullLossRatio = round4(
          Math.max(prevMaxLoss, sanitizeFinite(effect.cleanClearMaxHullLossRatio, 0, 0, 0.25)),
        );
      }

      const baseShredBonus = sanitizeFinite(cm.cleanClearArmorShredBonus, 0, 0, 1);
      cm.cleanClearArmorShredBonus = round4(
        clamp(
          baseShredBonus + sanitizeFinite(effect.cleanClearNextTideArmorShredBonus, 0, 0, 1),
          0,
          1,
        ),
      );

      const baseDamageBonus = sanitizeFinite(cm.cleanClearDamageBonus, 0, 0, 100);
      cm.cleanClearDamageBonus = round4(
        baseDamageBonus + sanitizeFinite(effect.cleanClearNextTideDamageBonus, 0, 0, 100),
      );

      const baseExtraChoices = Math.trunc(
        sanitizeFinite(cm.cleanClearExtraDraftChoices, 0, 0, 10),
      );
      cm.cleanClearExtraDraftChoices =
        baseExtraChoices +
        Math.trunc(sanitizeFinite(effect.cleanClearExtraDraftChoices, 0, 0, 10));
      break;
    }

    case 'cold_bore_burst': {
      const prevCold = sanitizeFinite(cm.coldBoreColdThreshold, 0, 0, 100);
      const prevHot = sanitizeFinite(cm.coldBoreHotThreshold, 100, 0, 100);
      const alreadyActive = prevCold > 0 || prevHot < 100;
      const coldThreshold = sanitizeFinite(effect.coldThreshold, 0, 0, 100);
      const hotThreshold = sanitizeFinite(effect.hotThreshold, 100, 0, 100);

      cm.coldBoreColdThreshold = round2(
        alreadyActive ? Math.min(prevCold, coldThreshold) : coldThreshold,
      );
      cm.coldBoreHotThreshold = round2(
        alreadyActive ? Math.max(prevHot, hotThreshold) : hotThreshold,
      );

      const baseColdDmg = sanitizeFinite(cm.coldBoreColdDamageMult, 1, 0, 100);
      cm.coldBoreColdDamageMult = round4(
        baseColdDmg * sanitizeFinite(effect.coldDamageMultiplier, 1, 0, 100),
      );

      const baseColdShred = sanitizeFinite(cm.coldBoreColdArmorShredBonus, 0, 0, 1);
      cm.coldBoreColdArmorShredBonus = round4(
        clamp(
          baseColdShred + sanitizeFinite(effect.coldArmorShredBonus, 0, 0, 1),
          0,
          1,
        ),
      );

      const baseHotDmg = sanitizeFinite(cm.coldBoreHotDamageMult, 1, 0, 100);
      cm.coldBoreHotDamageMult = round4(
        baseHotDmg * sanitizeFinite(effect.hotDamageMultiplier, 1, 0, 100),
      );

      const spec = state.turret.spec;
      const baseCoolRate = sanitizeFinite(
        spec.coolRate,
        DEFAULT_TURRET_SPEC.coolRate,
        0,
        1_000_000,
      );
      const passiveMult = sanitizeFinite(effect.passiveCoolMultiplier, 1, 0, 100);
      state.turret.spec = {
        ...spec,
        coolRate: Math.max(0, round2(baseCoolRate * passiveMult)),
      };
      break;
    }

    case 'corpse_shrapnel_burst': {
      const prevRatio = sanitizeFinite(cm.corpseShrapnelMaxHpRatio, 0, 0, 100);
      const prevThreshold = clamp(sanitizeFinite(cm.corpseHealthyThreshold, 1, 0, 1), 0, 1);
      const alreadyActive = prevRatio > 0 || prevThreshold < 1;
      const nextThreshold = clamp(
        sanitizeFinite(effect.healthyTargetThreshold, 1, 0, 1),
        0,
        1,
      );

      cm.corpseHealthyThreshold = round4(
        alreadyActive ? Math.min(prevThreshold, nextThreshold) : nextThreshold,
      );
      cm.corpseShrapnelRadius = round2(
        Math.max(
          sanitizeFinite(cm.corpseShrapnelRadius, 0, 0, 10_000),
          sanitizeFinite(effect.radius, 0, 0, 10_000),
        ),
      );
      cm.corpseShrapnelMaxHpRatio = round4(
        prevRatio + sanitizeFinite(effect.maxHpDamageRatio, 0, 0, 100),
      );
      cm.corpseShrapnelArmorShred = round4(
        clamp(
          Math.max(
            sanitizeFinite(cm.corpseShrapnelArmorShred, 0, 0, 1),
            sanitizeFinite(effect.armorShred, 0, 0, 1),
          ),
          0,
          1,
        ),
      );
      const baseHealthyMult = sanitizeFinite(cm.corpseHealthyDamageMult, 1, 0, 100);
      cm.corpseHealthyDamageMult = round4(
        baseHealthyMult * sanitizeFinite(effect.healthyTargetDamageMultiplier, 1, 0, 100),
      );
      break;
    }

    case 'hold_fire_field_repair': {
      const prevRepair = sanitizeFinite(cm.fieldRepairPerSec, 0, 0, 1_000_000);
      const alreadyActive = prevRepair > 0;
      const delaySec = sanitizeFinite(effect.holdDelaySec, 1, 0, 1_000);
      cm.fieldRepairHoldDelaySec = round4(
        alreadyActive
          ? Math.min(sanitizeFinite(cm.fieldRepairHoldDelaySec, delaySec, 0, 1_000), delaySec)
          : delaySec,
      );
      cm.fieldRepairPerSec = round4(
        prevRepair + sanitizeFinite(effect.repairPerSec, 0, 0, 1_000_000),
      );
      const baseRepairMult = sanitizeFinite(cm.tideRepairMultiplier, 1, 0, 100);
      cm.tideRepairMultiplier = round4(
        baseRepairMult * sanitizeFinite(effect.tideRepairMultiplier, 1, 0, 100),
      );
      if (effect.maxRepairPerTide !== undefined) {
        const cap = sanitizeFinite(effect.maxRepairPerTide, 0, 0, 1_000_000);
        if (cap > 0) {
          const prevCap = sanitizeFinite(cm.fieldRepairMaxPerTide ?? 0, 0, 0, 1_000_000);
          cm.fieldRepairMaxPerTide = round2(prevCap + cap);
        }
      }
      break;
    }

    case 'mutual_fragility_pact': {
      const baseHpMult = sanitizeFinite(cm.enemyHpMultiplier, 1, 0.01, 100);
      cm.enemyHpMultiplier = round4(
        baseHpMult * sanitizeFinite(effect.enemyHpMultiplier, 1, 0.01, 100),
      );

      const baseIncomingMult = sanitizeFinite(cm.incomingDamageMultiplier, 1, 0, 100);
      cm.incomingDamageMultiplier = round4(
        baseIncomingMult * sanitizeFinite(effect.incomingDamageMultiplier, 1, 0, 100),
      );

      const baseSpeedMult = sanitizeFinite(cm.enemySpeedMultiplier, 1, 0.01, 100);
      cm.enemySpeedMultiplier = round4(
        baseSpeedMult * sanitizeFinite(effect.enemySpeedMultiplier, 1, 0.01, 100),
      );
      break;
    }

    case 'charge_release_cadence': {
      const spec = state.turret.spec;
      const baseFireRate = sanitizeFinite(
        spec.fireRate,
        DEFAULT_TURRET_SPEC.fireRate,
        0.01,
        1_000,
      );
      const fireRateMult = sanitizeFinite(effect.fireRateMultiplier, 1, 0.01, 100);
      const nextFireRate = sanitizeFinite(
        round4(baseFireRate * fireRateMult),
        baseFireRate,
        0.01,
        1_000,
      );

      const baseDamage = sanitizeFinite(
        spec.damage,
        DEFAULT_TURRET_SPEC.damage,
        0,
        1_000_000_000,
      );
      const dmgMult = sanitizeFinite(effect.damageMultiplier, 1, 0, 100);
      const nextDamage = baseDamage > 0 ? Math.max(1, round2(baseDamage * dmgMult)) : 0;

      const basePierce = Math.trunc(
        sanitizeFinite(spec.pierce, DEFAULT_TURRET_SPEC.pierce, 0, 1_000),
      );
      const pierceBonus = Math.trunc(sanitizeFinite(effect.pierceBonus, 0, -100, 100));
      const nextPierce = Math.max(0, basePierce + pierceBonus);

      const baseKnockback = sanitizeFinite(spec.knockback ?? 0, 0, 0, 10_000);
      const kbMult = sanitizeFinite(effect.knockbackMultiplier, 1, 0, 100);
      const nextKnockback = round4(baseKnockback * kbMult);

      const baseHeatPerShot = sanitizeFinite(
        spec.heatPerShot,
        DEFAULT_TURRET_SPEC.heatPerShot,
        0,
        1_000_000,
      );
      const heatMult = sanitizeFinite(effect.heatPerShotMultiplier, 1, 0, 100);
      const nextHeatPerShot = round4(baseHeatPerShot * heatMult);

      state.turret.spec = {
        ...spec,
        fireRate: nextFireRate,
        damage: nextDamage,
        pierce: nextPierce,
        ...(spec.knockback !== undefined || nextKnockback > 0
          ? { knockback: nextKnockback }
          : {}),
        heatPerShot: nextHeatPerShot,
      };
      break;
    }

    case 'alternating_salvo_polarity': {
      cm.hasAlternatingPolarity = true;
      cm.oddDamageMult = round4(
        sanitizeFinite(cm.oddDamageMult, 1, 0, 100) *
          sanitizeFinite(effect.oddDamageMultiplier, 1, 0, 100),
      );
      cm.oddArmorShredBonus = round4(
        clamp(
          sanitizeFinite(cm.oddArmorShredBonus, 0, 0, 1) +
            sanitizeFinite(effect.oddArmorShredBonus, 0, 0, 1),
          0,
          1,
        ),
      );
      cm.oddKnockbackMult = round4(
        sanitizeFinite(cm.oddKnockbackMult, 1, 0, 100) *
          sanitizeFinite(effect.oddKnockbackMultiplier, 1, 0, 100),
      );
      cm.evenDamageMult = round4(
        sanitizeFinite(cm.evenDamageMult, 1, 0, 100) *
          sanitizeFinite(effect.evenDamageMultiplier, 1, 0, 100),
      );
      cm.evenKnockbackMult = round4(
        sanitizeFinite(cm.evenKnockbackMult, 1, 0, 100) *
          sanitizeFinite(effect.evenKnockbackMultiplier, 1, 0, 100),
      );
      cm.evenArmorShredMult = round4(
        clamp(
          sanitizeFinite(cm.evenArmorShredMult, 1, 0, 1) *
            sanitizeFinite(effect.evenArmorShredMultiplier, 1, 0, 1),
          0,
          1,
        ),
      );
      break;
    }

    case 'impact_snare_anchor': {
      const prevSlow = clamp(sanitizeFinite(cm.snareSlowSpeedMult, 1, 0.01, 1), 0.01, 1);
      const prevDur = sanitizeFinite(cm.snareDurationSec, 0, 0, 1_000);
      const alreadyActive = prevDur > 0 || prevSlow < 1;
      const nextSlow = clamp(sanitizeFinite(effect.slowSpeedMultiplier, 1, 0.01, 1), 0.01, 1);
      cm.snareSlowSpeedMult = round4(alreadyActive ? Math.min(prevSlow, nextSlow) : nextSlow);
      cm.snareDurationSec = round4(
        Math.max(prevDur, sanitizeFinite(effect.durationSec, 0, 0, 1_000)),
      );
      cm.snareKnockbackMult = round4(
        sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100) *
          sanitizeFinite(effect.knockbackMultiplier, 1, 0, 100),
      );
      cm.snareDirectDamageMult = round4(
        sanitizeFinite(cm.snareDirectDamageMult, 1, 0, 100) *
          sanitizeFinite(effect.directDamageMultiplier, 1, 0, 100),
      );
      break;
    }

    case 'long_range_acceleration': {
      const prevFar = sanitizeFinite(cm.longRangeFarThreshold, 0, 0, 10_000);
      const prevNear = sanitizeFinite(cm.longRangeNearThreshold, 0, 0, 10_000);
      const alreadyActive =
        prevFar > 0 ||
        prevNear > 0 ||
        cm.longRangeFarDamageMult !== 1 ||
        cm.longRangeNearDamageMult !== 1 ||
        cm.longRangeFarCritBonus > 0;
      const nextFar = sanitizeFinite(effect.farThreshold, 0, 0, 10_000);
      const nextNear = sanitizeFinite(effect.nearThreshold, 0, 0, 10_000);
      cm.longRangeFarThreshold = round2(alreadyActive ? Math.min(prevFar, nextFar) : nextFar);
      cm.longRangeNearThreshold = round2(alreadyActive ? Math.max(prevNear, nextNear) : nextNear);
      cm.longRangeFarDamageMult = round4(
        sanitizeFinite(cm.longRangeFarDamageMult, 1, 0, 100) *
          sanitizeFinite(effect.farDamageMultiplier, 1, 0, 100),
      );
      cm.longRangeFarCritBonus = round4(
        clamp(
          sanitizeFinite(cm.longRangeFarCritBonus, 0, 0, 1) +
            sanitizeFinite(effect.farCritChanceBonus, 0, 0, 1),
          0,
          1,
        ),
      );
      cm.longRangeNearDamageMult = round4(
        sanitizeFinite(cm.longRangeNearDamageMult, 1, 0, 100) *
          sanitizeFinite(effect.nearDamageMultiplier, 1, 0, 100),
      );
      break;
    }

    case 'corridor_chokepoint_compression': {
      const baseWidthMult = clamp(sanitizeFinite(cm.spawnWidthMultiplier, 1, 0.05, 1), 0.05, 1);
      cm.spawnWidthMultiplier = round4(
        clamp(
          baseWidthMult * sanitizeFinite(effect.spawnWidthMultiplier, 1, 0.05, 1),
          0.05,
          1,
        ),
      );
      const baseHpMult = sanitizeFinite(cm.enemyHpMultiplier, 1, 0.01, 100);
      cm.enemyHpMultiplier = round4(
        baseHpMult * sanitizeFinite(effect.enemyHpMultiplier, 1, 0.01, 100),
      );
      break;
    }

    case 'regenerating_aegis_plate': {
      const prevRecharge = sanitizeFinite(cm.aegisRechargeSec, 0, 0, 1_000);
      const nextRecharge = sanitizeFinite(effect.rechargeSec, 1.8, 0.05, 1_000);
      cm.aegisRechargeSec = round4(
        prevRecharge > 0 ? Math.min(prevRecharge, nextRecharge) : nextRecharge,
      );
      cm.aegisReady = true;
      cm.aegisCooldownTicks = 0;

      const hpMult = sanitizeFinite(effect.maxHpMultiplier, 1, 0.05, 100);
      cm.maxHpMultiplier = round4(sanitizeFinite(cm.maxHpMultiplier, 1, 0.05, 100) * hpMult);
      const prevMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
      const nextMaxHp = Math.max(1, Math.round(prevMaxHp * hpMult));
      state.maxHp = nextMaxHp;
      if (state.hp > nextMaxHp) {
        state.hp = normalizeHp(nextMaxHp, nextMaxHp);
      }
      break;
    }

    case 'hit_triggered_counter_salvo': {
      const prevShots = Math.trunc(sanitizeFinite(cm.counterSalvoShots, 0, 0, 20));
      cm.counterSalvoShots = Math.min(
        20,
        prevShots + Math.trunc(sanitizeFinite(effect.counterShots, 0, 0, 20)),
      );
      cm.counterSalvoHeatRefund = round2(
        sanitizeFinite(cm.counterSalvoHeatRefund, 0, 0, 1_000_000) +
          sanitizeFinite(effect.heatRefundOnHit, 0, 0, 1_000_000),
      );
      cm.counterSalvoFireStaggerSec = round4(
        sanitizeFinite(cm.counterSalvoFireStaggerSec, 0, 0, 60) +
          sanitizeFinite(effect.fireStaggerSec, 0, 0, 60),
      );
      if (effect.counterDamageMultiplier !== undefined) {
        const nextMult = sanitizeFinite(effect.counterDamageMultiplier, 1, 0, 100);
        cm.counterSalvoDamageMult = round4(
          sanitizeFinite(cm.counterSalvoDamageMult, 1, 0, 100) * nextMult,
        );
      }
      if (effect.counterCooldownSec !== undefined) {
        const prevCdSec = sanitizeFinite(cm.counterSalvoCooldownSec, 0, 0, 600);
        const nextCdSec = sanitizeFinite(effect.counterCooldownSec, 0, 0, 600);
        cm.counterSalvoCooldownSec = round4(
          prevCdSec > 0 && nextCdSec > 0
            ? Math.min(prevCdSec, nextCdSec)
            : Math.max(prevCdSec, nextCdSec),
        );
      }
      break;
    }

    case 'manual_vent_barrier': {
      const alreadyActive = cm.hasManualVentBarrier;
      const minPeak = sanitizeFinite(effect.minPeakHeat, 45, 0, 100);
      const coolTarget = sanitizeFinite(effect.coolTargetHeat, 35, 0, 100);
      cm.ventBarrierMinPeakHeat = round2(
        alreadyActive
          ? Math.min(sanitizeFinite(cm.ventBarrierMinPeakHeat, minPeak, 0, 100), minPeak)
          : minPeak,
      );
      cm.ventBarrierCoolTargetHeat = round2(
        alreadyActive
          ? Math.max(sanitizeFinite(cm.ventBarrierCoolTargetHeat, coolTarget, 0, 100), coolTarget)
          : coolTarget,
      );
      cm.hasManualVentBarrier = true;
      cm.ventBarrierGrant = round2(
        sanitizeFinite(cm.ventBarrierGrant, 0, 0, 1_000_000) +
          sanitizeFinite(effect.barrierGrant, 0, 0, 1_000_000),
      );
      cm.ventBarrierMax = round2(
        Math.max(
          sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000),
          sanitizeFinite(effect.maxBarrier, 0, 0, 1_000_000),
        ),
      );
      cm.ventBarrierOverheatSelfDamage = round2(
        sanitizeFinite(cm.ventBarrierOverheatSelfDamage, 0, 0, 1_000_000) +
          sanitizeFinite(effect.overheatSelfDamage, 0, 0, 1_000_000),
      );
      if (effect.maxGrantsPerTide !== undefined) {
        const cap = Math.trunc(sanitizeFinite(effect.maxGrantsPerTide, 0, 0, 1_000));
        if (cap > 0) {
          const prevCap = Math.trunc(
            sanitizeFinite(cm.ventBarrierMaxGrantsPerTide ?? 0, 0, 0, 1_000),
          );
          cm.ventBarrierMaxGrantsPerTide = Math.min(1_000, prevCap + cap);
        }
      }
      break;
    }

    case 'armor_break_salvage_surge': {
      const prevExtra = Math.trunc(sanitizeFinite(cm.salvageExtraArmoredPerTide, 0, 0, 100));
      cm.salvageExtraArmoredPerTide = Math.min(
        100,
        prevExtra + Math.trunc(sanitizeFinite(effect.extraArmoredPerTide, 0, 0, 100)),
      );
      const prevMinTide = Math.trunc(sanitizeFinite(cm.salvageMinExtraTide, 0, 0, 1_000));
      const nextMinTide = Math.trunc(sanitizeFinite(effect.minExtraTide, 1, 1, 1_000));
      cm.salvageMinExtraTide = prevMinTide > 0 ? Math.min(prevMinTide, nextMinTide) : nextMinTide;
      cm.salvagePulseRadius = round2(
        Math.max(
          sanitizeFinite(cm.salvagePulseRadius, 0, 0, 10_000),
          sanitizeFinite(effect.pulseRadius, 0, 0, 10_000),
        ),
      );
      cm.salvageNearbyShieldStripRatio = round4(
        clamp(
          Math.max(
            sanitizeFinite(cm.salvageNearbyShieldStripRatio, 0, 0, 1),
            sanitizeFinite(effect.nearbyShieldStripRatio, 0, 0, 1),
          ),
          0,
          1,
        ),
      );
      cm.salvageHullHealOnBreak = round2(
        sanitizeFinite(cm.salvageHullHealOnBreak, 0, 0, 1_000_000) +
          sanitizeFinite(effect.hullHealOnBreak, 0, 0, 1_000_000),
      );
      break;
    }

    case 'splitter_frenzy_harvest': {
      const prevExtraOff = Math.trunc(sanitizeFinite(cm.splitterExtraOffspring, 0, 0, 12));
      cm.splitterExtraOffspring = Math.min(
        12,
        prevExtraOff + Math.trunc(sanitizeFinite(effect.extraOffspringPerSplit, 0, 0, 12)),
      );
      const prevExtraSplit = Math.trunc(sanitizeFinite(cm.splitterExtraPerTide, 0, 0, 100));
      cm.splitterExtraPerTide = Math.min(
        100,
        prevExtraSplit + Math.trunc(sanitizeFinite(effect.extraSplittersPerTide, 0, 0, 100)),
      );
      const prevMinTide = Math.trunc(sanitizeFinite(cm.splitterMinExtraTide, 0, 0, 1_000));
      const nextMinTide = Math.trunc(sanitizeFinite(effect.minExtraTide, 1, 1, 1_000));
      cm.splitterMinExtraTide = prevMinTide > 0 ? Math.min(prevMinTide, nextMinTide) : nextMinTide;
      cm.offspringCritChancePerKill = round4(
        clamp(
          sanitizeFinite(cm.offspringCritChancePerKill, 0, 0, 1) +
            sanitizeFinite(effect.critChancePerOffspringKill, 0, 0, 1),
          0,
          1,
        ),
      );
      cm.offspringCritMultPerKill = round4(
        sanitizeFinite(cm.offspringCritMultPerKill, 0, 0, 100) +
          sanitizeFinite(effect.critMultPerOffspringKill, 0, 0, 100),
      );
      cm.offspringMaxStacksPerTide = Math.max(
        Math.trunc(sanitizeFinite(cm.offspringMaxStacksPerTide, 0, 0, 1_000)),
        Math.trunc(sanitizeFinite(effect.maxStacksPerTide, 0, 0, 1_000)),
      );
      break;
    }

    default: {
      const _exhaustive: never = effect;
      void _exhaustive;
    }
  }
}

export function applyUpgradeCard(
  state: SimState,
  cardId: string,
  cardPool?: readonly AnyUpgradeCardDef[],
): boolean {
  const pool = resolveCardPool(state, cardPool);
  let card: AnyUpgradeCardDef | undefined;
  for (let i = 0; i < pool.length; i += 1) {
    const candidate = pool[i];
    if (isValidUpgradeCardEntry(candidate) && candidate.id === cardId) {
      card = candidate;
      break;
    }
  }
  if (!card || !isCardEligible(state, card, pool)) {
    return false;
  }

  for (let i = 0; i < card.ruleHook.effects.length; i += 1) {
    const effect = card.ruleHook.effects[i]!;
    if (isImplementedCardEffect(effect)) {
      applyCardEffect(state, effect);
    } else if (isImplementedExpansionEffect(effect)) {
      applyExpansionCardEffect(state, effect);
    }
  }
  state.appliedUpgrades.push(card.id);
  return true;
}

export function applyFieldTuning(
  state: SimState,
  tuningId: string,
  tuningPool?: readonly FieldTuningDef[],
): boolean {
  if (
    typeof tuningId !== 'string' ||
    !isSafeRecordKey(tuningId) ||
    !Number.isFinite(state.tide)
  ) {
    return false;
  }

  const pool = resolveTuningPool(state, tuningPool);
  let tuning: FieldTuningDef | undefined;
  for (let i = 0; i < pool.length; i += 1) {
    const candidate = sanitizeFieldTuningEntry(readArrayElementSafe(pool, i));
    if (candidate !== null && candidate.id === tuningId) {
      tuning = candidate;
      break;
    }
  }
  if (!tuning) {
    return false;
  }

  const currentCount = getOwnedTuningCount(state, tuning.id);
  if (
    tuning.maxStacks !== undefined &&
    (!Number.isFinite(tuning.maxStacks) || currentCount >= tuning.maxStacks)
  ) {
    return false;
  }

  const cm = state.cardMods;
  const effect = tuning.effect;
  switch (effect.kind) {
    case 'barrel_damage': {
      cm.tuningDamageBonus = round4(
        sanitizeFinite(cm.tuningDamageBonus, 0, 0, 100) +
          sanitizeFinite(effect.damageBonusRatio, 0, 0, 100),
      );
      break;
    }

    case 'fire_cadence': {
      cm.tuningFireRateBonus = round4(
        sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100) +
          sanitizeFinite(effect.fireRateBonusRatio, 0, 0, 100),
      );
      if (effect.heatPerShotMultiplier !== undefined) {
        const spec = state.turret.spec;
        const baseHeatPerShot = sanitizeFinite(
          spec.heatPerShot,
          DEFAULT_TURRET_SPEC.heatPerShot,
          0,
          1_000_000,
        );
        const heatMult = sanitizeFinite(effect.heatPerShotMultiplier, 1, 0, 100);
        state.turret.spec = {
          ...spec,
          heatPerShot: round4(baseHeatPerShot * heatMult),
        };
      }
      break;
    }

    case 'cooling_capacity': {
      cm.tuningCoolRateBonus = round4(
        sanitizeFinite(cm.tuningCoolRateBonus, 0, 0, 100) +
          sanitizeFinite(effect.coolRateBonusRatio, 0, 0, 100),
      );
      const spec = state.turret.spec;
      const baseMaxHeat = sanitizeFinite(
        spec.maxHeat,
        DEFAULT_TURRET_SPEC.maxHeat,
        0,
        1_000_000,
      );
      const capBonus = sanitizeFinite(effect.heatCapacityBonus, 0, 0, 100_000);
      const nextMaxHeat = round2(baseMaxHeat + capBonus);
      const baseOverheatCoolRate = sanitizeFinite(
        spec.overheatCoolRate,
        DEFAULT_TURRET_SPEC.overheatCoolRate,
        0,
        1_000_000,
      );
      const nextOverheatCoolRate =
        baseMaxHeat > 0 && capBonus > 0
          ? round4(Math.min(1_000_000, baseOverheatCoolRate * (nextMaxHeat / baseMaxHeat)))
          : baseOverheatCoolRate;
      state.turret.spec = {
        ...spec,
        maxHeat: nextMaxHeat,
        overheatCoolRate: nextOverheatCoolRate,
      };
      break;
    }

    case 'hull_repair': {
      const repair = sanitizeFinite(effect.instantRepair, 0, 0, 1_000_000_000);
      if (state.hp > 0 && repair > 0) {
        const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
        state.hp = normalizeHp(state.hp + repair, safeMaxHp);
      }
      break;
    }

    case 'hull_plating': {
      const bonus = sanitizeFinite(effect.maxHpBonus, 0, 0, 1_000_000_000);
      const repair = sanitizeFinite(effect.instantRepair, bonus, 0, 1_000_000_000);
      const maxHpMult = sanitizeFinite(cm.maxHpMultiplier, 1, 0.05, 100);
      const prevMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
      const scaledBonus =
        maxHpMult === 1 ? bonus : Math.max(0, Math.round(bonus * maxHpMult));
      state.maxHp = round2(prevMaxHp + scaledBonus);
      const realizedGain = Math.max(0, state.maxHp - prevMaxHp);
      const healAmount = maxHpMult === 1 ? repair : Math.min(repair, realizedGain);
      if (state.hp > 0 && healAmount > 0) {
        state.hp = normalizeHp(state.hp + healAmount, state.maxHp);
      }
      break;
    }

    case 'armor_penetration': {
      cm.baseArmorShred = round4(
        clamp(
          sanitizeFinite(cm.baseArmorShred, 0, 0, 1) +
            sanitizeFinite(effect.armorShredBonus, 0, 0, 1),
          0,
          1,
        ),
      );
      break;
    }

    default: {
      const _exhaustive: never = effect;
      void _exhaustive;
    }
  }

  const rawCounts: unknown = state.ownedTuningCounts;
  if (
    rawCounts === null ||
    rawCounts === undefined ||
    typeof rawCounts !== 'object' ||
    Array.isArray(rawCounts)
  ) {
    state.ownedTuningCounts = {};
  }
  try {
    state.ownedTuningCounts[tuning.id] = currentCount + 1;
  } catch {
    const cleanCounts: Record<string, number> = {};
    const prevCounts = state.ownedTuningCounts;
    try {
      const keys = Object.keys(prevCounts);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i]!;
        if (key !== tuning.id && isSafeRecordKey(key)) {
          const val = getOwnedTuningCount(state, key);
          if (val > 0) {
            cleanCounts[key] = val;
          }
        }
      }
    } catch {
      // Ignore if enumerating corrupted ownedTuningCounts keys throws.
    }
    cleanCounts[tuning.id] = currentCount + 1;
    state.ownedTuningCounts = cleanCounts;
  }
  state.appliedUpgrades.push(tuning.id);
  return true;
}
