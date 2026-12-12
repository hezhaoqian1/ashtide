import { UPGRADE_CARDS } from '../data/cards.ts';
import {
  ALL_CARD_BY_ID,
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
  BATCH4B1_CARD_BY_ID,
  BATCH4B2_CARD_BY_ID,
  EXPANSION_CARD_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  getCardVisualMeta,
  type AnyUpgradeCardDef,
  type ExpansionUpgradeCardDef,
} from '../data/cardsExpansion.ts';
import {
  canDraftCard,
  filterEligibleCards,
  generateDraftOffer,
  generateFieldTuningOffer,
  getTideDraftKind,
  hasBuildBurnSource,
} from '../data/draft.ts';
import { FIELD_TUNINGS, FIELD_TUNING_BY_ID } from '../data/tunings.ts';
import type {
  CardCategory,
  CardEffect,
  FieldTuningDef,
  TideDraftKind,
  TurretId,
  UpgradeCardDef,
} from '../data/types.ts';
import {
  applyExpansionCardEffect,
  getOrCreateExpansionMods,
  getSlagPlateTuningHealMultExpansion,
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
export { canDraftCard, getTideDraftKind, hasBuildBurnSource } from '../data/draft.ts';

export const UPGRADE_POOL: readonly UpgradeCardDef[] = UPGRADE_CARDS;
export const FIELD_TUNING_CATEGORY = '野战整备' as const;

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
  effect: { readonly kind: string },
): effect is ImplementedCardEffect {
  return IMPLEMENTED_CARD_EFFECT_KINDS.has(effect.kind);
}

export function isCardImplemented(card: AnyUpgradeCardDef): boolean {
  const effects = card.ruleHook.effects;
  if (effects.length === 0) {
    return false;
  }
  for (let i = 0; i < effects.length; i += 1) {
    const eff = effects[i]!;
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

export function registerUpgradeCards(
  state: SimState,
  cards: readonly AnyUpgradeCardDef[],
): void {
  upgradeCardsRegistry.set(state, cards);
  if (poolHasExpansionCards(cards)) {
    const seen = new Set<string>();
    const uniqueIds: string[] = [];
    for (let i = 0; i < cards.length; i += 1) {
      const id = cards[i]!.id;
      if (!seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }
    getOrCreateExpansionMods(state).poolCardIds = uniqueIds;
  }
}

export function registerFieldTunings(
  state: SimState,
  tunings: readonly FieldTuningDef[],
): void {
  fieldTuningsRegistry.set(state, tunings);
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
  const storedIds = state.expansionMods?.poolCardIds;
  if (Array.isArray(storedIds) && storedIds.length > 0) {
    const reconstructed: AnyUpgradeCardDef[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < storedIds.length; i += 1) {
      const id = storedIds[i];
      if (typeof id !== 'string' || id.length === 0 || seen.has(id)) {
        continue;
      }
      const def =
        (Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, id)
          ? ALL_CARD_BY_ID[id]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH3A_CARD_BY_ID, id)
          ? BATCH3A_CARD_BY_ID[id]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH3B_CARD_BY_ID, id)
          ? BATCH3B_CARD_BY_ID[id]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH4B1_CARD_BY_ID, id)
          ? BATCH4B1_CARD_BY_ID[id]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH4B2_CARD_BY_ID, id)
          ? BATCH4B2_CARD_BY_ID[id]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH4A1_CARD_BY_ID, id)
          ? BATCH4A1_CARD_BY_ID[id]
          : undefined);
      if (def !== undefined) {
        seen.add(id);
        reconstructed.push(def);
      }
    }
    if (reconstructed.length > 0) {
      upgradeCardsRegistry.set(state, reconstructed);
      return reconstructed;
    }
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
  return tuningPool ?? fieldTuningsRegistry.get(state) ?? FIELD_TUNINGS;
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
  if (!Object.prototype.hasOwnProperty.call(state.ownedTuningCounts, tuningId)) {
    return 0;
  }
  const raw = state.ownedTuningCounts[tuningId];
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
}

const EXPANSION_CARD_ID_SET: ReadonlySet<string> = new Set(
  EXPANSION_UPGRADE_CARDS.map((card) => card.id),
);

const SLAG_CONTAGION_STATUS_SOURCE_CARD_IDS: readonly string[] = [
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
];

function hasBuildStatusSource(state: SimState, ctx: SimDraftContext): boolean {
  if (ctx.turretId === 'cinderlob' || ctx.hasBurnSource) {
    return true;
  }
  const em = state.expansionMods;
  if (
    state.cardMods.snareDurationSec > 0 ||
    em?.hasQuenchDischarge === true ||
    em?.hasSlagBleedCooler === true ||
    em?.hasSkewerRupture === true ||
    em?.hasEmberDetonator === true ||
    em?.hasArcConductor === true ||
    em?.hasShredResonance === true ||
    em?.hasSlagMineStake === true ||
    em?.hasKilnDraftBellows === true ||
    em?.hasTwinBeamFilament === true
  ) {
    return true;
  }
  for (let i = 0; i < SLAG_CONTAGION_STATUS_SOURCE_CARD_IDS.length; i += 1) {
    const id = SLAG_CONTAGION_STATUS_SOURCE_CARD_IDS[i]!;
    if (ctx.ownedCardIds.has(id) || (ctx.ownedStacks.get(id) ?? 0) > 0) {
      return true;
    }
  }
  return false;
}

interface SimDraftContext {
  readonly turretId: TurretId;
  readonly upcomingTide: number;
  readonly ownedStacks: Map<string, number>;
  readonly ownedCardIds: Set<string>;
  readonly catalog: readonly AnyUpgradeCardDef[];
  readonly hasBurnSource: boolean;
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

  let catalog: readonly AnyUpgradeCardDef[] = pool;
  if (ownedCardIds.size > 0) {
    let poolIds: Set<string> | null = null;
    let extraDefs: AnyUpgradeCardDef[] | null = null;
    for (const appliedId of ownedCardIds) {
      if (poolIds === null) {
        poolIds = new Set<string>();
        for (let i = 0; i < pool.length; i += 1) {
          poolIds.add(pool[i]!.id);
        }
      }
      if (poolIds.has(appliedId)) {
        continue;
      }
      const def =
        (Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, appliedId)
          ? ALL_CARD_BY_ID[appliedId]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH3A_CARD_BY_ID, appliedId)
          ? BATCH3A_CARD_BY_ID[appliedId]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH3B_CARD_BY_ID, appliedId)
          ? BATCH3B_CARD_BY_ID[appliedId]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH4B1_CARD_BY_ID, appliedId)
          ? BATCH4B1_CARD_BY_ID[appliedId]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH4B2_CARD_BY_ID, appliedId)
          ? BATCH4B2_CARD_BY_ID[appliedId]
          : undefined) ??
        (Object.prototype.hasOwnProperty.call(BATCH4A1_CARD_BY_ID, appliedId)
          ? BATCH4A1_CARD_BY_ID[appliedId]
          : undefined);
      if (def !== undefined) {
        if (extraDefs === null) {
          extraDefs = [];
        }
        extraDefs.push(def);
      }
    }
    if (extraDefs !== null) {
      catalog = pool.concat(extraDefs);
    }
  }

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

  return {
    turretId,
    upcomingTide: state.tide + 1,
    ownedStacks,
    ownedCardIds,
    catalog,
    hasBurnSource,
  };
}

function isCardEligible(
  state: SimState,
  card: AnyUpgradeCardDef,
  pool: readonly AnyUpgradeCardDef[],
): boolean {
  if (!isCardImplemented(card)) {
    return false;
  }

  const ctx = buildSimDraftContext(state, pool);
  if (!Number.isFinite(ctx.upcomingTide)) {
    return false;
  }
  if (card.id === 'ballistics-slag-contagion' && !hasBuildStatusSource(state, ctx)) {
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
      hasStatusSource: hasBuildStatusSource(state, ctx),
      ownedCardIds: ctx.ownedCardIds,
      allCards: ctx.catalog,
      canDraftCard: (candidate) =>
        isCardImplemented(candidate as AnyUpgradeCardDef) &&
        (candidate.id !== 'ballistics-slag-contagion' || hasBuildStatusSource(state, ctx)),
    },
  );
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
  const seen = new Set<string>();
  const uniqueImplemented: AnyUpgradeCardDef[] = [];
  for (let i = 0; i < pool.length; i += 1) {
    const card = pool[i]!;
    if (seen.has(card.id) || !isCardImplemented(card)) {
      continue;
    }
    seen.add(card.id);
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
      hasStatusSource: hasBuildStatusSource(state, ctx),
      ownedCardIds: ctx.ownedCardIds,
      allCards: ctx.catalog,
      canDraftCard: (candidate) =>
        candidate.id !== 'ballistics-slag-contagion' || hasBuildStatusSource(state, ctx),
    },
  ).length;
}

function isExpansionCardId(cardId: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(EXPANSION_CARD_BY_ID, cardId) ||
    Object.prototype.hasOwnProperty.call(BATCH3A_CARD_BY_ID, cardId) ||
    Object.prototype.hasOwnProperty.call(BATCH3B_CARD_BY_ID, cardId) ||
    Object.prototype.hasOwnProperty.call(BATCH4B1_CARD_BY_ID, cardId) ||
    Object.prototype.hasOwnProperty.call(BATCH4B2_CARD_BY_ID, cardId) ||
    Object.prototype.hasOwnProperty.call(BATCH4A1_CARD_BY_ID, cardId)
  );
}

function poolHasExpansionCards(pool: readonly AnyUpgradeCardDef[]): boolean {
  for (let i = 0; i < pool.length; i += 1) {
    if (isExpansionCardId(pool[i]!.id)) {
      return true;
    }
  }
  return false;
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
  return (
    (Object.prototype.hasOwnProperty.call(ALL_CARD_BY_ID, cardId)
      ? ALL_CARD_BY_ID[cardId]
      : undefined) ??
    (Object.prototype.hasOwnProperty.call(BATCH3A_CARD_BY_ID, cardId)
      ? BATCH3A_CARD_BY_ID[cardId]
      : undefined) ??
    (Object.prototype.hasOwnProperty.call(BATCH3B_CARD_BY_ID, cardId)
      ? BATCH3B_CARD_BY_ID[cardId]
      : undefined) ??
    (Object.prototype.hasOwnProperty.call(BATCH4B1_CARD_BY_ID, cardId)
      ? BATCH4B1_CARD_BY_ID[cardId]
      : undefined) ??
    (Object.prototype.hasOwnProperty.call(BATCH4B2_CARD_BY_ID, cardId)
      ? BATCH4B2_CARD_BY_ID[cardId]
      : undefined) ??
    (Object.prototype.hasOwnProperty.call(BATCH4A1_CARD_BY_ID, cardId)
      ? BATCH4A1_CARD_BY_ID[cardId]
      : undefined)
  );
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
  const seenIds = new Set<string>();
  const implementedPool: AnyUpgradeCardDef[] = [];
  for (let i = 0; i < pool.length; i += 1) {
    const card = pool[i]!;
    if (seenIds.has(card.id) || !isCardImplemented(card)) {
      continue;
    }
    seenIds.add(card.id);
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
        hasStatusSource: hasBuildStatusSource(state, ctx),
        ownedCardIds: ctx.ownedCardIds,
        allCards: ctx.catalog,
        canDraftCard: (candidate) =>
          candidate.id !== 'ballistics-slag-contagion' || hasBuildStatusSource(state, ctx),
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
      hasStatusSource: hasBuildStatusSource(state, ctx),
      ownedCardIds: ctx.ownedCardIds,
      allCards: ctx.catalog,
      canDraftCard: (candidate) =>
        candidate.id !== 'ballistics-slag-contagion' || hasBuildStatusSource(state, ctx),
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
  if (!Number.isFinite(upcomingTide) || upcomingTide < 1) {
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
    const tuning = pool[i]!;
    if (seen.has(tuning.id)) {
      continue;
    }
    seen.add(tuning.id);

    const minTide = Math.trunc(sanitizeFinite(tuning.minTide ?? 1, 1, 1, 1_000));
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
  if (targetCount === 0) {
    return [];
  }

  const pool = resolveTuningPool(state, tuningPool);
  const offered = generateFieldTuningOffer({
    tunings: pool,
    offerCount: targetCount,
    rng: { next: () => nextFloat(state) },
    tideNumber: state.tide + 1,
    currentHp: state.hp,
    maxHp: state.maxHp,
    currentArmorShred: state.cardMods.baseArmorShred,
    ownedTuningCounts: state.ownedTuningCounts,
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
    if (pool[i]!.id === cardId) {
      card = pool[i]!;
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
  const pool = resolveTuningPool(state, tuningPool);
  let tuning: FieldTuningDef | undefined;
  for (let i = 0; i < pool.length; i += 1) {
    if (pool[i]!.id === tuningId) {
      tuning = pool[i]!;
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

  state.ownedTuningCounts[tuning.id] = currentCount + 1;
  state.appliedUpgrades.push(tuning.id);
  return true;
}
