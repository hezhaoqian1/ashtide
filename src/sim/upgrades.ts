import { UPGRADE_CARDS } from '../data/cards.ts';
import {
  ALL_CARD_BY_ID,
  ALL_UPGRADE_CARDS,
  BATCH3A_EXPANSION_CARDS,
  BATCH3B_EXPANSION_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  EXPANSION_UPGRADE_CARDS,
  getAnyKnownCardDef,
  getCardVisualMeta,
  type AnyUpgradeCardDef,
  type ExpansionCardEffect,
  type ExpansionUpgradeCardDef,
} from '../data/cardsExpansion.ts';
import {
  canDraftCard,
  filterEligibleCards,
  generateDraftOffer,
  generateFieldTuningOffer,
  getTideDraftKind,
  hasBuildBurnSource,
  hasBuildStatusSource,
} from '../data/draft.ts';
import { FIELD_TUNINGS, FIELD_TUNING_BY_ID } from '../data/tunings.ts';
import type {
  CardCategory,
  CardEffect,
  FieldTuningDef,
  FieldTuningEffect,
  TideDraftKind,
  TurretId,
  UpgradeCardDef,
} from '../data/types.ts';
import {
  applyExpansionCardEffect,
  getOrCreateExpansionMods,
  getSlagPlateTuningHealMultExpansion,
  isImplementedExpansionEffect,
  syncSlagPlateBarrierCapExpansion,
} from './cardsExpansion.ts';
import {
  DEFAULT_MAX_HP,
  DEFAULT_TURRET_SPEC,
  MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
  MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX,
} from './constants.ts';
import { nextFloat } from './rng.ts';
import type {
  CardModifiers,
  SimState,
  SplitterHarvestOptionalEffectFields,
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
  getAnyKnownCardDef,
  getCardVisualMeta,
} from '../data/cardsExpansion.ts';
export { FIELD_TUNINGS, FIELD_TUNING_BY_ID } from '../data/tunings.ts';
export { RULE_CARD_DRAFT_TIDES } from '../data/types.ts';
export {
  canDraftCard,
  getTideDraftKind,
  hasBuildBurnSource,
  hasBuildStatusSource,
} from '../data/draft.ts';

export const UPGRADE_POOL: readonly UpgradeCardDef[] = UPGRADE_CARDS;
export const FIELD_TUNING_CATEGORY = '野战整备' as const;

const MAX_POLICY_ARRAY_LENGTH = 4_096;
const MAX_DENSE_ARRAY_SCAN = 4_096;
const MAX_SPARSE_KEY_SCAN = 4_096;
const MAX_ARRAY_INDEX = 0xfffffffe;
const MAX_ARRAY_LENGTH = 0xffffffff;

export const ONBOARDING_T1_TEACHING_BUCKETS: readonly (readonly string[])[] = Object.freeze([
  Object.freeze(['chassis-kill-vent', 'chassis-quench-discharge']),
  Object.freeze(['ballistics-ricochet-edge', 'ballistics-arc-conductor']),
  Object.freeze(['survival-ablative-plates', 'chassis-shoulder-autocannon']),
]);

export const ONBOARDING_T1_TRAP_CARD_IDS: readonly string[] = Object.freeze([
  'tide-blood-surge',
  'survival-redline-adrenaline',
  'chassis-overheat-blast',
  'survival-emergency-purge-shield',
  'survival-aegis-discharge',
  'ballistics-sniper-horizon',
  'chassis-gearshift-surge',
  'tide-glass-bounty',
  'survival-trench-baffle',
  'chassis-choke-bore-sabot',
]);

const ONBOARDING_T1_TRAP_CARD_ID_SET: ReadonlySet<string> = new Set([
  ...ONBOARDING_T1_TRAP_CARD_IDS,
  'survival-thermal-shield-capacitor',
  'survival-slag-plate-converter',
]);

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
  const kind: unknown = effect.kind;
  return typeof kind === 'string' && IMPLEMENTED_CARD_EFFECT_KINDS.has(kind);
}

function hasImplementedCardEffects(card: AnyUpgradeCardDef): boolean {
  try {
    const effects = card.ruleHook.effects;
    if (!isSafeArray(effects)) {
      return false;
    }
    const len = readArrayLengthSafe(effects);
    if (len === null || len === 0 || len > MAX_POLICY_ARRAY_LENGTH) {
      return false;
    }
    for (let i = 0; i < len; i += 1) {
      const eff = effects[i];
      if (!eff || typeof eff !== 'object') {
        return false;
      }
      const kind: unknown = (eff as { readonly kind?: unknown }).kind;
      if (
        typeof kind !== 'string' ||
        (!isImplementedCardEffect({ kind }) && !isImplementedExpansionEffect({ kind }))
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function isCardImplemented(card: AnyUpgradeCardDef): boolean {
  if (!isValidUpgradeCardEntry(card)) {
    return false;
  }
  return hasImplementedCardEffects(card);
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
const EMPTY_CANONICAL_CARD_POOL: readonly AnyUpgradeCardDef[] = Object.freeze([]);
const canonicalCardPools = new WeakSet<readonly AnyUpgradeCardDef[]>([
  EMPTY_CANONICAL_CARD_POOL,
  Object.freeze(UPGRADE_CARDS),
  Object.freeze(ALL_UPGRADE_CARDS),
  Object.freeze(EXPANSION_UPGRADE_CARDS),
  Object.freeze(IMPLEMENTED_UPGRADE_CARDS),
  Object.freeze(EXPANSION_IMPLEMENTED_CARDS),
  Object.freeze(ALL_IMPLEMENTED_UPGRADE_CARDS),
]);

export function isCanonicalCardPool(pool: readonly AnyUpgradeCardDef[]): boolean {
  return canonicalCardPools.has(pool);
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
    salvageHullHealMaxPerTide: 0,
    salvageHullHealUsedInTide: 0,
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

function isSafeArray(value: unknown): value is readonly unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

function readArrayLengthSafe(arr: readonly unknown[]): number | null {
  try {
    const len = arr.length;
    if (
      typeof len !== 'number' ||
      !Number.isSafeInteger(len) ||
      len < 0 ||
      len > MAX_ARRAY_LENGTH
    ) {
      return null;
    }
    return len;
  } catch {
    return null;
  }
}

function readArrayElementSafe<T>(arr: readonly T[], index: number): unknown {
  try {
    return arr[index];
  } catch {
    return undefined;
  }
}

export function forEachSafeArrayElement(
  arr: unknown,
  visitor: (value: unknown) => boolean | void,
): void {
  if (!isSafeArray(arr)) {
    return;
  }
  const len = readArrayLengthSafe(arr);
  if (len === null || len === 0) {
    return;
  }
  if (len <= MAX_DENSE_ARRAY_SCAN) {
    for (let i = 0; i < len; i += 1) {
      if (visitor(readArrayElementSafe(arr, i)) === false) {
        return;
      }
    }
    return;
  }
  let rawKeys: string[];
  try {
    rawKeys = Object.getOwnPropertyNames(arr);
  } catch {
    return;
  }
  const indices: number[] = [];
  const rawKeyLimit = Math.min(rawKeys.length, MAX_SPARSE_KEY_SCAN);
  for (let i = 0; i < rawKeyLimit; i += 1) {
    const key = rawKeys[i]!;
    const idx = Number(key);
    if (
      Number.isSafeInteger(idx) &&
      idx >= 0 &&
      idx <= MAX_ARRAY_INDEX &&
      idx < len &&
      String(idx) === key
    ) {
      indices.push(idx);
    }
  }
  indices.sort((a, b) => a - b);
  for (let i = 0; i < indices.length; i += 1) {
    if (visitor(readArrayElementSafe(arr, indices[i]!)) === false) {
      return;
    }
  }
}

function isValidPolicyStringArray(value: unknown): boolean {
  if (!Array.isArray(value)) {
    return false;
  }
  const len = value.length;
  if (!Number.isSafeInteger(len) || len < 0 || len > MAX_POLICY_ARRAY_LENGTH) {
    return false;
  }
  for (let i = 0; i < len; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== 'string' || !Object.prototype.hasOwnProperty.call(value, i)) {
      return false;
    }
  }
  return true;
}

interface ValidUpgradeCardEntry {
  readonly card: AnyUpgradeCardDef;
  readonly id: string;
}

function readValidUpgradeCardEntry(entry: unknown): ValidUpgradeCardEntry | null {
  if (!isValidUpgradeCardEntry(entry)) {
    return null;
  }
  try {
    const id: unknown = entry.id;
    if (typeof id !== 'string') {
      return null;
    }
    return { card: entry, id };
  } catch {
    return null;
  }
}

export function forEachValidUpgradeCard(
  pool: unknown,
  visitor: (card: AnyUpgradeCardDef, id: string) => boolean | void,
): void {
  forEachSafeArrayElement(pool, (raw) => {
    const valid = readValidUpgradeCardEntry(raw);
    if (valid === null) {
      return true;
    }
    return visitor(valid.card, valid.id);
  });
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
      typeof (ruleHook as { ruleChangeSummary?: unknown }).ruleChangeSummary !== 'string'
    ) {
      return false;
    }
    const rawEffects: unknown = (ruleHook as { effects?: unknown }).effects;
    if (!Array.isArray(rawEffects)) {
      return false;
    }
    const effects = rawEffects as readonly unknown[];
    const effectsLen = effects.length;
    if (
      !Number.isSafeInteger(effectsLen) ||
      effectsLen < 0 ||
      effectsLen > MAX_POLICY_ARRAY_LENGTH
    ) {
      return false;
    }
    for (let i = 0; i < effectsLen; i += 1) {
      const eff = effects[i];
      if (
        eff === null ||
        eff === undefined ||
        typeof eff !== 'object' ||
        !Object.prototype.hasOwnProperty.call(effects, i) ||
        typeof (eff as { kind?: unknown }).kind !== 'string'
      ) {
        return false;
      }
    }
    const draftPolicy = candidate.draftPolicy;
    if (draftPolicy === null || draftPolicy === undefined || typeof draftPolicy !== 'object') {
      return false;
    }
    const policyRecord = draftPolicy as {
      minTide?: unknown;
      maxStacks?: unknown;
      requiresBurnSource?: unknown;
      exclusiveGroup?: unknown;
      excludedTurrets?: unknown;
      conflictsWithCardIds?: unknown;
    };
    const minTide = policyRecord.minTide;
    if (minTide !== undefined && typeof minTide !== 'number') {
      return false;
    }
    const maxStacks = policyRecord.maxStacks;
    if (maxStacks !== undefined && typeof maxStacks !== 'number') {
      return false;
    }
    const requiresBurnSource = policyRecord.requiresBurnSource;
    if (requiresBurnSource !== undefined && typeof requiresBurnSource !== 'boolean') {
      return false;
    }
    const exclusiveGroup = policyRecord.exclusiveGroup;
    if (exclusiveGroup !== undefined && typeof exclusiveGroup !== 'string') {
      return false;
    }
    const excludedTurrets = policyRecord.excludedTurrets;
    if (excludedTurrets !== undefined && !isValidPolicyStringArray(excludedTurrets)) {
      return false;
    }
    const conflictsWithCardIds = policyRecord.conflictsWithCardIds;
    if (conflictsWithCardIds !== undefined && !isValidPolicyStringArray(conflictsWithCardIds)) {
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

  if (!isSafeArray(cards)) {
    upgradeCardsRegistry.set(state, EMPTY_CANONICAL_CARD_POOL);
    const em = getOrCreateExpansionMods(state);
    em.poolCardIds = [];
    em.emptyCardPool = true;
    return;
  }

  const len = readArrayLengthSafe(cards);
  if (len === null || len === 0) {
    upgradeCardsRegistry.set(state, EMPTY_CANONICAL_CARD_POOL);
    const em = getOrCreateExpansionMods(state);
    em.poolCardIds = [];
    em.emptyCardPool = true;
    return;
  }

  const seen = new Set<string>();
  const uniqueIds: string[] = [];
  const uniqueCards: AnyUpgradeCardDef[] = [];
  let allCanonical = true;
  forEachValidUpgradeCard(cards, (card, id) => {
    if (!seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
      uniqueCards.push(card);
      if (
        allCanonical &&
        (!Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, id) ||
          ALL_CARD_BY_ID[id] !== card)
      ) {
        allCanonical = false;
      }
    }
  });

  if (uniqueIds.length === 0) {
    upgradeCardsRegistry.set(state, EMPTY_CANONICAL_CARD_POOL);
    const em = getOrCreateExpansionMods(state);
    em.poolCardIds = [];
    em.emptyCardPool = true;
    return;
  }

  if (allCanonical) {
    Object.freeze(uniqueCards);
    canonicalCardPools.add(uniqueCards);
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
  if (!isSafeArray(tunings)) {
    fieldTuningsRegistry.set(state, []);
    return;
  }
  const sanitized: FieldTuningDef[] = [];
  const seen = new Set<string>();
  forEachSafeArrayElement(tunings, (raw) => {
    const entry = sanitizeFieldTuningEntry(raw);
    if (entry === null || seen.has(entry.id)) {
      return;
    }
    seen.add(entry.id);
    sanitized.push(entry);
  });
  fieldTuningsRegistry.set(state, sanitized);
}

function lookupKnownCardById(id: string): AnyUpgradeCardDef | undefined {
  return getAnyKnownCardDef(id);
}

export function resolveRegisteredCardPool(
  state: SimState,
  cardPool?: readonly AnyUpgradeCardDef[],
): readonly AnyUpgradeCardDef[] {
  if (cardPool !== undefined) {
    return isSafeArray(cardPool) ? cardPool : EMPTY_CANONICAL_CARD_POOL;
  }
  const cached = upgradeCardsRegistry.get(state);
  if (cached !== undefined) {
    return cached;
  }
  if (state.expansionMods?.emptyCardPool === true) {
    upgradeCardsRegistry.set(state, EMPTY_CANONICAL_CARD_POOL);
    return EMPTY_CANONICAL_CARD_POOL;
  }
  const storedIds = state.expansionMods?.poolCardIds;
  if (Array.isArray(storedIds) && storedIds.length > 0) {
    const reconstructed: AnyUpgradeCardDef[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < storedIds.length; i += 1) {
      const id = storedIds[i];
      if (typeof id !== 'string' || id.length === 0 || seen.has(id)) {
        continue;
      }
      const def = lookupKnownCardById(id);
      if (def !== undefined) {
        seen.add(id);
        reconstructed.push(def);
      }
    }
    Object.freeze(reconstructed);
    canonicalCardPools.add(reconstructed);
    upgradeCardsRegistry.set(state, reconstructed);
    return reconstructed;
  }
  return UPGRADE_CARDS;
}

export function resolveRegisteredTuningPool(
  state: SimState,
  tuningPool?: readonly FieldTuningDef[],
): readonly FieldTuningDef[] {
  if (tuningPool !== undefined) {
    return isSafeArray(tuningPool) ? tuningPool : [];
  }
  return fieldTuningsRegistry.get(state) ?? FIELD_TUNINGS;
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
  return resolveRegisteredTuningPool(state, tuningPool);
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

const EXPANSION_CARD_ID_SET: ReadonlySet<string> = new Set([
  ...EXPANSION_UPGRADE_CARDS.map((card) => card.id),
  ...BATCH3A_EXPANSION_CARDS.map((card) => card.id),
  ...BATCH3B_EXPANSION_CARDS.map((card) => card.id),
  ...BATCH4A1_EXPANSION_CARDS.map((card) => card.id),
  ...BATCH4B1_EXPANSION_CARDS.map((card) => card.id),
  ...BATCH4B2_EXPANSION_CARDS.map((card) => card.id),
]);

interface SimDraftContext {
  readonly turretId: TurretId;
  readonly upcomingTide: number;
  readonly ownedStacks: Map<string, number>;
  readonly ownedCardIds: Set<string>;
  readonly catalog: readonly AnyUpgradeCardDef[];
  readonly poolCardCount: number;
  readonly hasBurnSource: boolean;
  readonly hasStatusSource: boolean;
}

function buildSimDraftContext(
  state: SimState,
  pool: readonly AnyUpgradeCardDef[],
): SimDraftContext {
  const ownedStacks = new Map<string, number>();
  const ownedCardIds = new Set<string>();
  if (Array.isArray(state.appliedUpgrades)) {
    for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
      const id = state.appliedUpgrades[i];
      if (typeof id !== 'string' || id.length === 0) {
        continue;
      }
      ownedStacks.set(id, (ownedStacks.get(id) ?? 0) + 1);
      ownedCardIds.add(id);
    }
  }

  const seenPoolIds = new Set<string>();
  const cleanCatalog: AnyUpgradeCardDef[] = [];
  forEachValidUpgradeCard(pool, (card, id) => {
    if (seenPoolIds.has(id)) {
      return;
    }
    seenPoolIds.add(id);
    cleanCatalog.push(card);
  });
  const poolCardCount = cleanCatalog.length;
  if (ownedCardIds.size > 0) {
    for (const appliedId of ownedCardIds) {
      if (seenPoolIds.has(appliedId)) {
        continue;
      }
      const def = lookupKnownCardById(appliedId);
      if (def !== undefined) {
        seenPoolIds.add(appliedId);
        cleanCatalog.push(def);
      }
    }
  }
  const catalog: readonly AnyUpgradeCardDef[] = cleanCatalog;

  const turretId = state.turret.spec.id as TurretId;
  const specBurnDur = state.turret.spec.burnDurationSec;
  const specBurnDps = state.turret.spec.burnDps;
  const hasNativeSpecBurn =
    typeof specBurnDur === 'number' &&
    Number.isFinite(specBurnDur) &&
    specBurnDur > 0 &&
    (specBurnDps === undefined || (Number.isFinite(specBurnDps) && specBurnDps > 0));
  const hasBurnSource =
    hasNativeSpecBurn ||
    state.expansionMods?.hasEmberDetonator === true ||
    state.expansionMods?.hasSlagMineStake === true ||
    hasBuildBurnSource(turretId, ownedStacks, catalog, ownedCardIds);
  const em = state.expansionMods;
  const hasStatusSource =
    hasBurnSource ||
    state.cardMods.snareDurationSec > 0 ||
    em?.hasQuenchDischarge === true ||
    em?.hasSlagBleedCooler === true ||
    em?.hasSkewerRupture === true ||
    em?.hasArcConductor === true ||
    em?.hasShredResonance === true ||
    em?.hasKilnDraftBellows === true ||
    em?.hasTwinBeamFilament === true ||
    em?.hasGravityBarricadeRig === true ||
    ownedCardIds.has('tide-kiln-draft-bellows') ||
    ownedCardIds.has('chassis-twin-beam-filament') ||
    ownedCardIds.has('tide-gravity-barricade-rig') ||
    (ownedStacks.get('tide-kiln-draft-bellows') ?? 0) > 0 ||
    (ownedStacks.get('chassis-twin-beam-filament') ?? 0) > 0 ||
    (ownedStacks.get('tide-gravity-barricade-rig') ?? 0) > 0 ||
    hasBuildStatusSource(turretId, ownedStacks, catalog, ownedCardIds);

  return {
    turretId,
    upcomingTide: state.tide + 1,
    ownedStacks,
    ownedCardIds,
    catalog,
    poolCardCount,
    hasBurnSource,
    hasStatusSource,
  };
}

function isCardEligible(
  state: SimState,
  card: AnyUpgradeCardDef,
  pool: readonly AnyUpgradeCardDef[],
  knownCardId?: string,
): boolean {
  try {
    if (!isCardImplemented(card)) {
      return false;
    }

    const cardId = knownCardId ?? card.id;
    if (typeof cardId !== 'string') {
      return false;
    }
    const ctx = buildSimDraftContext(state, pool);
    if (!Number.isFinite(ctx.upcomingTide)) {
      return false;
    }
    if (cardId === 'ballistics-slag-contagion' && !ctx.hasStatusSource) {
      return false;
    }

    return canDraftCard(
      card,
      ctx.catalog,
      ctx.turretId,
      ctx.upcomingTide,
      ctx.ownedStacks,
      undefined,
      {
        hasBurnSource: ctx.hasBurnSource,
        hasStatusSource: ctx.hasStatusSource,
        ownedCardIds: ctx.ownedCardIds,
        allCards: ctx.catalog,
        canDraftCard: (candidate) =>
          isCardImplemented(candidate as AnyUpgradeCardDef) &&
          (candidate.id !== 'ballistics-slag-contagion' || ctx.hasStatusSource),
      },
    );
  } catch {
    return false;
  }
}

export function countEligibleUpgrades(
  state: SimState,
  cardPool?: readonly AnyUpgradeCardDef[],
): number {
  const pool = resolveCardPool(state, cardPool);
  const ctx = buildSimDraftContext(state, pool);
  if (!Number.isFinite(ctx.upcomingTide)) {
    return 0;
  }
  const uniqueImplemented: AnyUpgradeCardDef[] = [];
  for (let i = 0; i < ctx.poolCardCount; i += 1) {
    const card = ctx.catalog[i]!;
    const implemented = ctx.ownedCardIds.has(card.id)
      ? hasImplementedCardEffects(card)
      : isCardImplemented(card);
    if (!implemented) {
      continue;
    }
    uniqueImplemented.push(card);
  }
  if (uniqueImplemented.length === 0) {
    return 0;
  }
  return filterEligibleCards(
    uniqueImplemented,
    ctx.turretId,
    ctx.upcomingTide,
    ctx.ownedStacks,
    undefined,
    {
      hasBurnSource: ctx.hasBurnSource,
      hasStatusSource: ctx.hasStatusSource,
      ownedCardIds: ctx.ownedCardIds,
      allCards: ctx.catalog,
    },
  ).length;
}

function isExpansionCardId(cardId: string): boolean {
  return EXPANSION_CARD_ID_SET.has(cardId);
}

function poolHasExpansionCards(pool: readonly AnyUpgradeCardDef[]): boolean {
  let found = false;
  forEachValidUpgradeCard(pool, (_card, id) => {
    if (isExpansionCardId(id)) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

function isOnboardingT3DraftActive(state: SimState): boolean {
  return (
    state.enableOnboardingT3Draft === true ||
    (state.enableOnboardingT3Draft === undefined && state.enableOnboardingT1Draft === true)
  );
}

function resolveCardArchetype(card: AnyUpgradeCardDef): string | undefined {
  return (
    getCardVisualMeta(card.id)?.archetype ??
    ('archetype' in card ? card.archetype : undefined)
  );
}

function lookupAnyKnownCardDef(cardId: string): AnyUpgradeCardDef | undefined {
  return getAnyKnownCardDef(cardId);
}

function getSingleAppliedRuleCardId(
  state: SimState,
  pool: readonly AnyUpgradeCardDef[],
): string | null {
  let found: string | null = null;
  for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
    const id = state.appliedUpgrades[i]!;
    if (
      Object.prototype.hasOwnProperty.call(FIELD_TUNING_BY_ID, id) ||
      getOwnedTuningCount(state, id) > 0
    ) {
      continue;
    }
    const isKnownRuleCard =
      lookupAnyKnownCardDef(id) !== undefined || pool.some((card) => card.id === id);
    if (!isKnownRuleCard) {
      return null;
    }
    if (found !== null) {
      return null;
    }
    found = id;
  }
  return found;
}

function hasBidirectionalSynergy(cardAId: string, cardBId: string): boolean {
  if (cardAId === cardBId) {
    return false;
  }
  const metaA = getCardVisualMeta(cardAId);
  if (
    metaA !== undefined &&
    Array.isArray(metaA.synergyPartnerIds) &&
    metaA.synergyPartnerIds.includes(cardBId)
  ) {
    return true;
  }
  const metaB = getCardVisualMeta(cardBId);
  if (
    metaB !== undefined &&
    Array.isArray(metaB.synergyPartnerIds) &&
    metaB.synergyPartnerIds.includes(cardAId)
  ) {
    return true;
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

function sanitizeCardIdList(input: readonly unknown[] | undefined): string[] | undefined {
  if (!Array.isArray(input) || input.length === 0) {
    return undefined;
  }
  const filtered: string[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const id = input[i];
    if (typeof id === 'string' && id.length > 0) {
      filtered.push(id);
    }
  }
  return filtered.length > 0 ? filtered : undefined;
}

export function recordOfferedRuleCards(
  state: SimState,
  choices: readonly UpgradeChoiceView[],
  cardPool?: readonly AnyUpgradeCardDef[],
): void {
  if (!Array.isArray(choices) || choices.length === 0) {
    return;
  }
  const offeredIds: string[] = [];
  let offeredExpansion = false;
  for (let i = 0; i < choices.length; i += 1) {
    const choice = choices[i];
    if (choice === undefined || typeof choice.id !== 'string' || choice.id.length === 0) {
      continue;
    }
    offeredIds.push(choice.id);
    if (isExpansionCardId(choice.id)) {
      offeredExpansion = true;
    }
  }
  if (offeredIds.length === 0) {
    return;
  }
  state.recentOfferedCardIds = offeredIds;

  const pool = resolveCardPool(state, cardPool);
  const hasExpansion = poolHasExpansionCards(pool);
  const onboardingDraftActive = isOnboardingT3DraftActive(state) && state.tide < 3;
  if (!hasExpansion && !onboardingDraftActive) {
    if (
      state.expansionMods !== undefined &&
      state.expansionMods.lastOfferedRuleCardIds.length > 0
    ) {
      state.expansionMods.lastOfferedRuleCardIds = [];
    }
    return;
  }
  const em = getOrCreateExpansionMods(state);
  em.lastOfferedRuleCardIds = offeredIds.slice();
  if (hasExpansion) {
    const prevDry = Number.isFinite(em.consecutiveNoExpansionDrafts)
      ? Math.max(0, Math.trunc(em.consecutiveNoExpansionDrafts))
      : 0;
    em.consecutiveNoExpansionDrafts = offeredExpansion ? 0 : Math.min(1_000, prevDry + 1);
  }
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
  const ctx = buildSimDraftContext(state, pool);
  if (!Number.isFinite(ctx.upcomingTide)) {
    return [];
  }

  // Deduplicate and drop unimplemented stubs BEFORE draft eligibility / generateDraftOffer
  // so stubs never distort onboarding selection or 'auto' category-imbalance detection.
  const implementedPool: AnyUpgradeCardDef[] = [];
  for (let i = 0; i < ctx.poolCardCount; i += 1) {
    const card = ctx.catalog[i]!;
    const implemented = ctx.ownedCardIds.has(card.id)
      ? hasImplementedCardEffects(card)
      : isCardImplemented(card);
    if (!implemented) {
      continue;
    }
    implementedPool.push(card);
  }

  if (implementedPool.length === 0) {
    return [];
  }

  const em = state.expansionMods;
  const rawRecentOfferedCardIds =
    Array.isArray(state.recentOfferedCardIds) && state.recentOfferedCardIds.length > 0
      ? state.recentOfferedCardIds
      : em !== undefined &&
          Array.isArray(em.lastOfferedRuleCardIds) &&
          em.lastOfferedRuleCardIds.length > 0
        ? em.lastOfferedRuleCardIds
        : undefined;
  const recentOfferedCardIds = sanitizeCardIdList(rawRecentOfferedCardIds);

  const isOnboardingT1 =
    state.enableOnboardingT1Draft === true &&
    state.tide === 1 &&
    state.appliedUpgrades.length === 0 &&
    targetCount === 3;
  const singleT3RuleCardId =
    !isOnboardingT1 &&
    isOnboardingT3DraftActive(state) &&
    state.tide === 3 &&
    targetCount === 3
      ? getSingleAppliedRuleCardId(state, implementedPool)
      : null;

  let ordered: AnyUpgradeCardDef[] | null = null;
  if (isOnboardingT1 || singleT3RuleCardId !== null) {
    const eligible = filterEligibleCards(
      implementedPool,
      ctx.turretId,
      ctx.upcomingTide,
      ctx.ownedStacks,
      undefined,
      {
        hasBurnSource: ctx.hasBurnSource,
        hasStatusSource: ctx.hasStatusSource,
        ownedCardIds: ctx.ownedCardIds,
        allCards: ctx.catalog,
        canDraftCard: (candidate) =>
          candidate.id !== 'ballistics-slag-contagion' || ctx.hasStatusSource,
      },
    );
    const take = Math.min(targetCount, eligible.length);
    if (isOnboardingT1 && eligible.length >= 3) {
      const picked: AnyUpgradeCardDef[] = [];
      const pickedIds = new Set<string>();
      for (let b = 0; b < ONBOARDING_T1_TEACHING_BUCKETS.length && picked.length < take; b += 1) {
        const bucket = ONBOARDING_T1_TEACHING_BUCKETS[b]!;
        const matches: AnyUpgradeCardDef[] = [];
        for (let i = 0; i < eligible.length; i += 1) {
          const card = eligible[i]!;
          if (!pickedIds.has(card.id) && bucket.includes(card.id)) {
            matches.push(card);
          }
        }
        if (matches.length > 0) {
          const chosen = matches[Math.floor(nextFloat(state) * matches.length)]!;
          picked.push(chosen);
          pickedIds.add(chosen.id);
        }
      }
      if (picked.length < take) {
        const safeRemainder: AnyUpgradeCardDef[] = [];
        const trapRemainder: AnyUpgradeCardDef[] = [];
        for (let i = 0; i < eligible.length; i += 1) {
          const card = eligible[i]!;
          if (pickedIds.has(card.id)) {
            continue;
          }
          if (ONBOARDING_T1_TRAP_CARD_ID_SET.has(card.id)) {
            trapRemainder.push(card);
          } else {
            safeRemainder.push(card);
          }
        }
        shuffleDeterministic(state, safeRemainder);
        for (let i = 0; i < safeRemainder.length && picked.length < take; i += 1) {
          const card = safeRemainder[i]!;
          picked.push(card);
          pickedIds.add(card.id);
        }
        if (picked.length < take) {
          shuffleDeterministic(state, trapRemainder);
          for (let i = 0; i < trapRemainder.length && picked.length < take; i += 1) {
            const card = trapRemainder[i]!;
            picked.push(card);
            pickedIds.add(card.id);
          }
        }
      }
      shuffleDeterministic(state, picked);
      ordered = picked;
    } else if (singleT3RuleCardId !== null && eligible.length >= 3) {
      const firstCardId = singleT3RuleCardId;
      const firstCardDef =
        lookupAnyKnownCardDef(firstCardId) ?? implementedPool.find((card) => card.id === firstCardId);
      const firstArch =
        firstCardDef !== undefined
          ? resolveCardArchetype(firstCardDef)
          : getCardVisualMeta(firstCardId)?.archetype;
      const recentIds = recentOfferedCardIds ?? [];
      const picked: AnyUpgradeCardDef[] = [];
      const pickedIds = new Set<string>();
      const pickedArchetypes = new Set<string>();

      // Slot 1 (Build Synergy Anchor): safeSynergy -> safeSameArch -> anySynergy
      const safeSynergy: AnyUpgradeCardDef[] = [];
      const safeSameArch: AnyUpgradeCardDef[] = [];
      const anySynergy: AnyUpgradeCardDef[] = [];
      for (let i = 0; i < eligible.length; i += 1) {
        const card = eligible[i]!;
        const isTrap = ONBOARDING_T1_TRAP_CARD_ID_SET.has(card.id);
        const isSynergy = hasBidirectionalSynergy(card.id, firstCardId);
        if (isSynergy) {
          anySynergy.push(card);
          if (!isTrap) {
            safeSynergy.push(card);
          }
        }
        if (!isTrap && firstArch !== undefined && resolveCardArchetype(card) === firstArch) {
          safeSameArch.push(card);
        }
      }

      const rawAnchorPool =
        safeSynergy.length > 0
          ? safeSynergy
          : safeSameArch.length > 0
            ? safeSameArch
            : anySynergy;
      if (rawAnchorPool.length > 0) {
        const freshAnchors: AnyUpgradeCardDef[] = [];
        for (let i = 0; i < rawAnchorPool.length; i += 1) {
          const card = rawAnchorPool[i]!;
          if (!recentIds.includes(card.id)) {
            freshAnchors.push(card);
          }
        }
        const anchorPool = freshAnchors.length > 0 ? freshAnchors : rawAnchorPool;
        const chosenAnchor = anchorPool[Math.floor(nextFloat(state) * anchorPool.length)]!;
        picked.push(chosenAnchor);
        pickedIds.add(chosenAnchor.id);
        const anchorArch = resolveCardArchetype(chosenAnchor);
        if (anchorArch !== undefined) {
          pickedArchetypes.add(anchorArch);
        }
      }

      // Slots 2 & 3 (Safe Pivot / Complement Choices): distinct archetypes (fresh then recent) before duplicates, traps last
      const safeDiffArchFresh: AnyUpgradeCardDef[] = [];
      const safeDiffArchRecent: AnyUpgradeCardDef[] = [];
      const safeOtherFresh: AnyUpgradeCardDef[] = [];
      const safeOtherRecent: AnyUpgradeCardDef[] = [];
      const trapFresh: AnyUpgradeCardDef[] = [];
      const trapRecent: AnyUpgradeCardDef[] = [];

      for (let i = 0; i < eligible.length; i += 1) {
        const card = eligible[i]!;
        if (pickedIds.has(card.id)) {
          continue;
        }
        const isRecent = recentIds.includes(card.id);
        if (ONBOARDING_T1_TRAP_CARD_ID_SET.has(card.id)) {
          if (isRecent) {
            trapRecent.push(card);
          } else {
            trapFresh.push(card);
          }
        } else {
          const arch = resolveCardArchetype(card);
          if (arch !== undefined && !pickedArchetypes.has(arch)) {
            if (isRecent) {
              safeDiffArchRecent.push(card);
            } else {
              safeDiffArchFresh.push(card);
            }
          } else if (isRecent) {
            safeOtherRecent.push(card);
          } else {
            safeOtherFresh.push(card);
          }
        }
      }

      const drainDistinctArch = (
        bucket: AnyUpgradeCardDef[],
        deferred: AnyUpgradeCardDef[],
      ): void => {
        if (picked.length >= take || bucket.length === 0) {
          return;
        }
        shuffleDeterministic(state, bucket);
        for (let i = 0; i < bucket.length && picked.length < take; i += 1) {
          const card = bucket[i]!;
          const arch = resolveCardArchetype(card);
          if (arch !== undefined && !pickedArchetypes.has(arch)) {
            picked.push(card);
            pickedIds.add(card.id);
            pickedArchetypes.add(arch);
          } else {
            deferred.push(card);
          }
        }
      };
      const drainBucket = (bucket: AnyUpgradeCardDef[], shouldShuffle: boolean): void => {
        if (picked.length >= take || bucket.length === 0) {
          return;
        }
        if (shouldShuffle) {
          shuffleDeterministic(state, bucket);
        }
        for (let i = 0; i < bucket.length && picked.length < take; i += 1) {
          const card = bucket[i]!;
          picked.push(card);
          pickedIds.add(card.id);
        }
      };

      const deferredDiffFresh: AnyUpgradeCardDef[] = [];
      const deferredDiffRecent: AnyUpgradeCardDef[] = [];
      drainDistinctArch(safeDiffArchFresh, deferredDiffFresh);
      drainDistinctArch(safeDiffArchRecent, deferredDiffRecent);
      drainBucket(deferredDiffFresh, false);
      drainBucket(safeOtherFresh, true);
      drainBucket(deferredDiffRecent, false);
      drainBucket(safeOtherRecent, true);
      drainBucket(trapFresh, true);
      drainBucket(trapRecent, true);

      shuffleDeterministic(state, picked);
      ordered = picked;
    }
  }

  if (ordered === null) {
    const dryStreak =
      em !== undefined && Number.isFinite(em.consecutiveNoExpansionDrafts)
        ? Math.max(0, Math.trunc(em.consecutiveNoExpansionDrafts))
        : 0;
    const preferredCardIds =
      dryStreak >= 1 && poolHasExpansionCards(implementedPool) ? EXPANSION_CARD_ID_SET : undefined;

    const offer = generateDraftOffer<AnyUpgradeCardDef>({
      cards: implementedPool,
      turretId: ctx.turretId,
      tideNumber: ctx.upcomingTide,
      ownedStacks: ctx.ownedStacks,
      offerCount: targetCount,
      rng: { next: () => nextFloat(state) },
      hasBurnSource: ctx.hasBurnSource,
      hasStatusSource: ctx.hasStatusSource,
      ownedCardIds: ctx.ownedCardIds,
      allCards: ctx.catalog,
      canDraftCard: (candidate) =>
        candidate.id !== 'ballistics-slag-contagion' || ctx.hasStatusSource,
      recentOfferedCardIds,
      preferredCardIds,
      categoryBalanceMode: 'auto',
    });

    if (offer.choices.length === 0) {
      return [];
    }

    ordered = [...offer.choices];
    // When dry-streak pity pins a preferred expansion card as anchor (slot 0),
    // swap slot 0 uniformly across offered slots so slot placement stays unbiased.
    if (preferredCardIds !== undefined && ordered.length > 1) {
      const swapIdx = Math.floor(nextFloat(state) * ordered.length);
      if (swapIdx > 0) {
        const tmp = ordered[0]!;
        ordered[0] = ordered[swapIdx]!;
        ordered[swapIdx] = tmp;
      }
    }
  }

  const choices: UpgradeChoiceView[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const card = ordered[i]!;
    try {
      const cardId = card.id;
      const name = card.name;
      const category = card.category;
      const summary = card.ruleHook.ruleChangeSummary;
      if (
        typeof cardId !== 'string' ||
        typeof name !== 'string' ||
        (category !== 'chassis' &&
          category !== 'ballistics' &&
          category !== 'survival' &&
          category !== 'tide') ||
        typeof summary !== 'string'
      ) {
        continue;
      }
      const visualMeta = getCardVisualMeta(cardId);
      if (visualMeta !== undefined) {
        choices.push({
          id: cardId,
          name,
          category: mapCardCategory(category),
          summary,
          kind: 'rule_card',
          archetype: visualMeta.archetype,
          rarity: visualMeta.rarity,
          oneLiner: visualMeta.oneLiner,
        });
      } else {
        const rarity = card.rarity;
        const hasArchetype = 'archetype' in card;
        const archetype = hasArchetype ? card.archetype : undefined;
        const hasOneLiner = 'oneLiner' in card;
        const oneLiner = hasOneLiner ? card.oneLiner : undefined;
        if (
          (rarity !== undefined && typeof rarity !== 'string') ||
          (archetype !== undefined && typeof archetype !== 'string') ||
          (oneLiner !== undefined && typeof oneLiner !== 'string')
        ) {
          continue;
        }
        choices.push({
          id: cardId,
          name,
          category: mapCardCategory(category),
          summary,
          kind: 'rule_card',
          rarity,
          ...(hasArchetype ? { archetype } : {}),
          ...(hasOneLiner ? { oneLiner } : {}),
        });
      }
    } catch {
      // Skip card if TOCTOU getter throws while materializing choice view.
    }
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
  forEachSafeArrayElement(pool, (raw) => {
    const tuning = sanitizeFieldTuningEntry(raw);
    if (tuning === null) {
      return;
    }
    if (seen.has(tuning.id)) {
      return;
    }
    seen.add(tuning.id);

    const minTide = tuning.minTide ?? 1;
    if (upcomingTide < minTide) {
      return;
    }
    if (
      tuning.maxStacks !== undefined &&
      (!Number.isFinite(tuning.maxStacks) ||
        getOwnedTuningCount(state, tuning.id) >= tuning.maxStacks)
    ) {
      return;
    }
    if (isFullHp && tuning.effect.kind === 'hull_repair') {
      return;
    }
    if (isShredCapped && tuning.effect.kind === 'armor_penetration') {
      return;
    }
    count += 1;
  });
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
  forEachSafeArrayElement(rawPool, (raw) => {
    const tuning = sanitizeFieldTuningEntry(raw);
    if (tuning === null || seen.has(tuning.id)) {
      return;
    }
    seen.add(tuning.id);
    validPool.push(tuning);
    safeOwnedCounts.set(tuning.id, getOwnedTuningCount(state, tuning.id));
  });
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
      if (passiveMult < 1) {
        const prevPermCoolPenalty = sanitizeFinite(cm.permanentPassiveCoolPenaltyMult ?? 1, 1, 0, 1);
        cm.permanentPassiveCoolPenaltyMult = round4(clamp(prevPermCoolPenalty * passiveMult, 0, 1));
      }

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

      if (effect.coldShieldDamageMultiplier !== undefined) {
        const nextColdShieldMult = sanitizeFinite(effect.coldShieldDamageMultiplier, 1, 1, 1.6);
        if (nextColdShieldMult > 1) {
          const baseColdShieldMult = sanitizeFinite(
            cm.coldBoreColdShieldDamageMult ?? 1,
            1,
            1,
            1.6,
          );
          cm.coldBoreColdShieldDamageMult = round4(
            clamp(baseColdShieldMult * nextColdShieldMult, 1, 1.6),
          );
        }
      }

      const baseColdShred = sanitizeFinite(cm.coldBoreColdArmorShredBonus, 0, 0, 1);
      cm.coldBoreColdArmorShredBonus = round4(
        clamp(
          baseColdShred + sanitizeFinite(effect.coldArmorShredBonus, 0, 0, 1),
          0,
          1,
        ),
      );

      if (effect.coldPierceBonus !== undefined) {
        const nextColdPierce = Number.isFinite(effect.coldPierceBonus)
          ? clamp(Math.floor(effect.coldPierceBonus), 0, 1)
          : 0;
        if (nextColdPierce > 0) {
          const prevColdPierce =
            cm.coldBorePierceBonus !== undefined && Number.isFinite(cm.coldBorePierceBonus)
              ? clamp(Math.floor(cm.coldBorePierceBonus), 0, 1)
              : 0;
          cm.coldBorePierceBonus = Math.min(1, prevColdPierce + nextColdPierce);
        }
      }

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
      if (passiveMult < 1) {
        const prevPermCoolPenalty = sanitizeFinite(cm.permanentPassiveCoolPenaltyMult ?? 1, 1, 0, 1);
        cm.permanentPassiveCoolPenaltyMult = round4(clamp(prevPermCoolPenalty * passiveMult, 0, 1));
      }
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
      if (effect.postHoldEmpowerSec !== undefined) {
        const nextSec = sanitizeFinite(effect.postHoldEmpowerSec, 0, 0, 2.0);
        if (nextSec > 0) {
          const prevSec = sanitizeFinite(cm.fieldRepairPostHoldEmpowerSec ?? 0, 0, 0, 2.0);
          cm.fieldRepairPostHoldEmpowerSec = round4(clamp(prevSec + nextSec, 0, 2.0));
          const nextMaxVolleys =
            effect.postHoldMaxVolleys !== undefined && Number.isFinite(effect.postHoldMaxVolleys)
              ? clamp(Math.floor(effect.postHoldMaxVolleys), 1, 6)
              : 6;
          const prevMaxVolleys =
            cm.fieldRepairPostHoldMaxVolleys !== undefined &&
            Number.isFinite(cm.fieldRepairPostHoldMaxVolleys)
              ? clamp(Math.floor(cm.fieldRepairPostHoldMaxVolleys), 1, 6)
              : 0;
          cm.fieldRepairPostHoldMaxVolleys = clamp(prevMaxVolleys + nextMaxVolleys, 1, 6);
        }
      }
      if (effect.postHoldDamageMultiplier !== undefined) {
        const nextDmgMult = sanitizeFinite(effect.postHoldDamageMultiplier, 1, 1, 1.35);
        if (nextDmgMult > 1) {
          const prevDmgMult = sanitizeFinite(cm.fieldRepairPostHoldDamageMult ?? 1, 1, 1, 1.35);
          cm.fieldRepairPostHoldDamageMult = round4(clamp(prevDmgMult * nextDmgMult, 1, 1.35));
        }
      }
      if (effect.postHoldArmorShredBonus !== undefined) {
        const nextShred = sanitizeFinite(effect.postHoldArmorShredBonus, 0, 0, 0.25);
        if (nextShred > 0) {
          const prevShred = sanitizeFinite(
            cm.fieldRepairPostHoldArmorShredBonus ?? 0,
            0,
            0,
            0.25,
          );
          cm.fieldRepairPostHoldArmorShredBonus = round4(clamp(prevShred + nextShred, 0, 0.25));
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

      if (effect.killHeatRefund !== undefined) {
        const nextRefund = sanitizeFinite(
          effect.killHeatRefund,
          0,
          0,
          MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX,
        );
        if (nextRefund > 0) {
          const prevRefund = sanitizeFinite(
            cm.mutualFragilityKillHeatRefund ?? 0,
            0,
            0,
            MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX,
          );
          cm.mutualFragilityKillHeatRefund = round4(
            clamp(prevRefund + nextRefund, 0, MUTUAL_FRAGILITY_KILL_HEAT_REFUND_MAX),
          );
        }
      }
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
      if (dmgMult > 1) {
        const prevChargeDmgMult = sanitizeFinite(cm.chargeReleaseDamageMult ?? 1, 1, 1, 100);
        cm.chargeReleaseDamageMult = round4(prevChargeDmgMult * dmgMult);
      }
      break;
    }

    case 'alternating_salvo_polarity': {
      cm.hasAlternatingPolarity = true;
      cm.oddDamageMult = round4(
        sanitizeFinite(cm.oddDamageMult, 1, 0, 100) *
          sanitizeFinite(effect.oddDamageMultiplier, 1, 0, 100),
      );
      if (effect.oddShieldDamageMultiplier !== undefined) {
        const nextOddShieldMult = sanitizeFinite(effect.oddShieldDamageMultiplier, 1, 1, 1.6);
        if (nextOddShieldMult > 1) {
          const baseOddShieldMult = sanitizeFinite(cm.oddShieldDamageMult ?? 1, 1, 1, 1.6);
          cm.oddShieldDamageMult = round4(clamp(baseOddShieldMult * nextOddShieldMult, 1, 1.6));
        }
      }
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
      const prevFarPierceBonus =
        cm.longRangeFarPierceBonus !== undefined && Number.isFinite(cm.longRangeFarPierceBonus)
          ? clamp(Math.floor(cm.longRangeFarPierceBonus), 0, 2)
          : 0;
      const alreadyActive =
        prevFar > 0 ||
        prevNear > 0 ||
        cm.longRangeFarDamageMult !== 1 ||
        cm.longRangeNearDamageMult !== 1 ||
        cm.longRangeFarCritBonus > 0 ||
        prevFarPierceBonus > 0;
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
      if (effect.farPierceBonus !== undefined) {
        const nextFarPierceBonus = Number.isFinite(effect.farPierceBonus)
          ? clamp(Math.floor(effect.farPierceBonus), 0, 2)
          : 0;
        if (nextFarPierceBonus > 0) {
          cm.longRangeFarPierceBonus = Math.min(2, prevFarPierceBonus + nextFarPierceBonus);
        }
      }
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
      const effRecharge = round4(
        prevRecharge > 0 ? Math.min(prevRecharge, nextRecharge) : nextRecharge,
      );
      cm.aegisRechargeSec = effRecharge;
      cm.aegisReady = true;
      cm.aegisCooldownTicks = 0;
      if (cm.aegisKillCutUsedTicks !== undefined) {
        cm.aegisKillCutUsedTicks = undefined;
      }

      if (effect.rechargeCutOnKillSec !== undefined) {
        const nextCut = sanitizeFinite(effect.rechargeCutOnKillSec, 0, 0, 1.5);
        if (nextCut > 0) {
          const baseCut = sanitizeFinite(cm.aegisRechargeCutOnKillSec ?? 0, 0, 0, 1.5);
          cm.aegisRechargeCutOnKillSec = round4(clamp(baseCut + nextCut, 0, 1.5));
        }
      }
      const effKillCut = sanitizeFinite(cm.aegisRechargeCutOnKillSec ?? 0, 0, 0, 1.5);
      if (effKillCut > 0) {
        const minLower = Math.min(effRecharge, 1.5);
        const defaultMin = Math.min(effRecharge, 2.0);
        const hasPrevMin =
          cm.aegisMinRechargeSec !== undefined &&
          Number.isFinite(cm.aegisMinRechargeSec) &&
          cm.aegisMinRechargeSec > 0;
        const prevMin = hasPrevMin
          ? clamp(cm.aegisMinRechargeSec!, minLower, effRecharge)
          : undefined;
        if (effect.minRechargeSec !== undefined) {
          const nextMin = sanitizeFinite(effect.minRechargeSec, defaultMin, minLower, effRecharge);
          cm.aegisMinRechargeSec = round4(
            prevMin !== undefined ? Math.min(prevMin, nextMin) : nextMin,
          );
        } else {
          cm.aegisMinRechargeSec = round4(prevMin !== undefined ? prevMin : defaultMin);
        }
      }
      if (effect.heatRefundOnBlock !== undefined) {
        const nextRefund = sanitizeFinite(effect.heatRefundOnBlock, 0, 0, 40);
        if (nextRefund > 0) {
          const baseRefund = sanitizeFinite(cm.aegisHeatRefundOnBlock ?? 0, 0, 0, 40);
          cm.aegisHeatRefundOnBlock = round2(clamp(baseRefund + nextRefund, 0, 40));
        }
      }

      const hpMult = sanitizeFinite(effect.maxHpMultiplier, 1, 0.05, 100);
      cm.maxHpMultiplier = round4(sanitizeFinite(cm.maxHpMultiplier, 1, 0.05, 100) * hpMult);
      const prevMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
      const nextMaxHp = Math.max(1, Math.round(prevMaxHp * hpMult));
      state.maxHp = nextMaxHp;
      if (state.hp > nextMaxHp) {
        state.hp = normalizeHp(nextMaxHp, nextMaxHp);
      }
      syncSlagPlateBarrierCapExpansion(state);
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
      if (effect.maxHealPerTide !== undefined) {
        const cap = sanitizeFinite(effect.maxHealPerTide, 0, 0, 1_000_000);
        if (cap > 0) {
          const prevCap = sanitizeFinite(cm.salvageHullHealMaxPerTide ?? 0, 0, 0, 1_000_000);
          cm.salvageHullHealMaxPerTide = round2(prevCap + cap);
        }
      }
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
      const optSplitterEffect = effect as typeof effect & SplitterHarvestOptionalEffectFields;
      if (optSplitterEffect.offspringKillCritPrimeCooldownSec !== undefined) {
        const nextPrimeCdSec = sanitizeFinite(
          optSplitterEffect.offspringKillCritPrimeCooldownSec,
          0,
          0,
          60,
        );
        if (nextPrimeCdSec > 0) {
          const prevPrimeCdSec = sanitizeFinite(
            cm.offspringKillCritPrimeCooldownSec ?? 0,
            0,
            0,
            60,
          );
          cm.offspringKillCritPrimeCooldownSec = round4(
            prevPrimeCdSec > 0 ? Math.min(prevPrimeCdSec, nextPrimeCdSec) : nextPrimeCdSec,
          );
        }
      }
      if (optSplitterEffect.critArmorShredBonusAtMaxStacks !== undefined) {
        const nextMaxStackShred = clamp(
          sanitizeFinite(
            optSplitterEffect.critArmorShredBonusAtMaxStacks,
            0,
            0,
            MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
          ),
          0,
          MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
        );
        if (nextMaxStackShred > 0) {
          const prevMaxStackShred = clamp(
            sanitizeFinite(
              cm.offspringMaxStacksCritArmorShredBonus ?? 0,
              0,
              0,
              MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
            ),
            0,
            MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
          );
          cm.offspringMaxStacksCritArmorShredBonus = round4(
            clamp(
              prevMaxStackShred + nextMaxStackShred,
              0,
              MAX_OFFSPRING_MAX_STACK_CRIT_ARMOR_SHRED_BONUS,
            ),
          );
        }
      }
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
  if (typeof cardId !== 'string') {
    return false;
  }
  const pool = resolveCardPool(state, cardPool);
  let matched: ValidUpgradeCardEntry | undefined;
  forEachValidUpgradeCard(pool, (candidate, id) => {
    if (id === cardId) {
      matched = { card: candidate, id };
      return false;
    }
    return true;
  });
  if (!matched || !isCardEligible(state, matched.card, pool, matched.id)) {
    return false;
  }

  type SnapshottedUpgradeEffect =
    | { readonly target: 'base'; readonly effect: ImplementedCardEffect }
    | { readonly target: 'expansion'; readonly effect: ExpansionCardEffect };

  let effectsSnapshot: readonly SnapshottedUpgradeEffect[];
  try {
    const rawEffects = matched.card.ruleHook.effects;
    if (!isSafeArray(rawEffects)) {
      return false;
    }
    const rawLen = readArrayLengthSafe(rawEffects);
    if (rawLen === null || rawLen === 0 || rawLen > MAX_POLICY_ARRAY_LENGTH) {
      return false;
    }
    const collected: SnapshottedUpgradeEffect[] = [];
    let valid = true;
    forEachSafeArrayElement(rawEffects, (eff) => {
      if (eff === null || eff === undefined || typeof eff !== 'object') {
        valid = false;
        return false;
      }
      const cloned: Record<string, unknown> = {};
      const keys = Object.getOwnPropertyNames(eff);
      const keyLimit = Math.min(keys.length, 64);
      for (let k = 0; k < keyLimit; k += 1) {
        const prop = keys[k]!;
        if (prop === '__proto__' || prop === 'constructor' || prop === 'prototype') {
          continue;
        }
        cloned[prop] = (eff as Record<string, unknown>)[prop];
      }
      const kind: unknown = Object.prototype.hasOwnProperty.call(cloned, 'kind')
        ? cloned.kind
        : (eff as { readonly kind?: unknown }).kind;
      if (typeof kind !== 'string') {
        valid = false;
        return false;
      }
      cloned.kind = kind;
      if (isImplementedCardEffect({ kind })) {
        collected.push({
          target: 'base',
          effect: cloned as unknown as ImplementedCardEffect,
        });
      } else if (isImplementedExpansionEffect({ kind })) {
        collected.push({
          target: 'expansion',
          effect: cloned as unknown as ExpansionCardEffect,
        });
      } else {
        valid = false;
        return false;
      }
      return true;
    });
    if (!valid || collected.length === 0) {
      return false;
    }
    effectsSnapshot = collected;
  } catch {
    return false;
  }

  for (let i = 0; i < effectsSnapshot.length; i += 1) {
    const entry = effectsSnapshot[i]!;
    if (entry.target === 'base') {
      applyCardEffect(state, entry.effect);
    } else {
      applyExpansionCardEffect(state, entry.effect);
    }
  }
  state.appliedUpgrades.push(matched.id);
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
  forEachSafeArrayElement(pool, (raw) => {
    const candidate = sanitizeFieldTuningEntry(raw);
    if (candidate !== null && candidate.id === tuningId) {
      tuning = candidate;
      return false;
    }
    return true;
  });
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
      const maxHeatMult = sanitizeFinite(cm.maxHeatMultiplier ?? 1, 1, 0.05, 10);
      const scaledCapBonus = maxHeatMult === 1 ? capBonus : round4(capBonus * maxHeatMult);
      const nextMaxHeat =
        maxHeatMult === 1
          ? round2(baseMaxHeat + capBonus)
          : round4(baseMaxHeat + scaledCapBonus);
      const baseOverheatCoolRate = sanitizeFinite(
        spec.overheatCoolRate,
        DEFAULT_TURRET_SPEC.overheatCoolRate,
        0,
        1_000_000,
      );
      const nextOverheatCoolRate =
        baseMaxHeat > 0 && scaledCapBonus > 0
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
      const baseRepair = sanitizeFinite(effect.instantRepair, 0, 0, 1_000_000_000);
      const tuningHealMult = getSlagPlateTuningHealMultExpansion(state);
      const repair = tuningHealMult === 1 ? baseRepair : round2(baseRepair * tuningHealMult);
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
      const baseHealAmount = maxHpMult === 1 ? repair : Math.min(repair, realizedGain);
      const tuningHealMult = getSlagPlateTuningHealMultExpansion(state);
      const healAmount =
        tuningHealMult === 1 ? baseHealAmount : round2(baseHealAmount * tuningHealMult);
      if (state.hp > 0 && healAmount > 0) {
        state.hp = normalizeHp(state.hp + healAmount, state.maxHp);
      }
      syncSlagPlateBarrierCapExpansion(state);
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
