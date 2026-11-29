import { UPGRADE_CARDS } from '../data/cards.ts';
import type { CardCategory, CardEffect, UpgradeCardDef } from '../data/types.ts';
import { DEFAULT_TURRET_SPEC } from './constants.ts';
import { nextFloat } from './rng.ts';
import type {
  CardModifiers,
  SimState,
  UpgradeCategory,
  UpgradeChoiceView,
} from './types.ts';

export { UPGRADE_CARDS } from '../data/cards.ts';

export const UPGRADE_POOL: readonly UpgradeCardDef[] = UPGRADE_CARDS;

const IMPLEMENTED_CARD_EFFECT_KIND_LIST = [
  'split_projectile',
  'kill_heat_vent',
  'missing_hp_overdrive',
  'overheat_blast',
  'ricochet_on_hit',
  'tide_rush_wager',
] as const satisfies readonly CardEffect['kind'][];

type ImplementedCardEffectKind = (typeof IMPLEMENTED_CARD_EFFECT_KIND_LIST)[number];
type ImplementedCardEffect = Extract<
  CardEffect,
  { readonly kind: ImplementedCardEffectKind }
>;

const IMPLEMENTED_CARD_EFFECT_KINDS: ReadonlySet<string> = new Set(
  IMPLEMENTED_CARD_EFFECT_KIND_LIST,
);

function isImplementedCardEffect(effect: CardEffect): effect is ImplementedCardEffect {
  return IMPLEMENTED_CARD_EFFECT_KINDS.has(effect.kind);
}

function isCardImplemented(card: UpgradeCardDef): boolean {
  const effects = card.ruleHook.effects;
  if (effects.length === 0) {
    return false;
  }
  for (let i = 0; i < effects.length; i += 1) {
    if (!isImplementedCardEffect(effects[i]!)) {
      return false;
    }
  }
  return true;
}

const upgradeCardsRegistry = new WeakMap<SimState, readonly UpgradeCardDef[]>();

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

function round4(value: number): number {
  const rounded = Number(value.toFixed(4));
  return rounded === 0 ? 0 : rounded;
}

export function createDefaultCardModifiers(): CardModifiers {
  return {
    killOverheatCutSec: 0,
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
    cleanClearArmorShredBonus: 0,
    cleanClearDamageBonus: 0,
    cleanClearExtraDraftChoices: 0,
    activeTideArmorShredBonus: 0,
    activeTideDamageBonus: 0,
    pendingDraftChoicesCount: 3,
  };
}

export function registerUpgradeCards(
  state: SimState,
  cards: readonly UpgradeCardDef[],
): void {
  upgradeCardsRegistry.set(state, cards);
}

function resolveCardPool(
  state: SimState,
  cardPool?: readonly UpgradeCardDef[],
): readonly UpgradeCardDef[] {
  return cardPool ?? upgradeCardsRegistry.get(state) ?? UPGRADE_CARDS;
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

function isCardEligible(
  state: SimState,
  card: UpgradeCardDef,
  pool: readonly UpgradeCardDef[],
): boolean {
  if (!isCardImplemented(card)) {
    return false;
  }

  const policy = card.draftPolicy;
  const minTide = Math.trunc(sanitizeFinite(policy.minTide, 1, 1, 1_000));
  if (state.tide < minTide) {
    return false;
  }

  const maxStacks = Math.trunc(sanitizeFinite(policy.maxStacks, 1, 0, 1_000));
  if (getUpgradeStackCount(state, card.id) >= maxStacks) {
    return false;
  }

  if (
    policy.excludedTurrets !== undefined &&
    policy.excludedTurrets.some((tid) => tid === state.turret.spec.id)
  ) {
    return false;
  }

  if (policy.exclusiveGroup !== undefined) {
    for (let i = 0; i < pool.length; i += 1) {
      const other = pool[i]!;
      if (
        other.id !== card.id &&
        other.draftPolicy.exclusiveGroup === policy.exclusiveGroup &&
        getUpgradeStackCount(state, other.id) > 0
      ) {
        return false;
      }
    }
  }

  return true;
}

export function countEligibleUpgrades(
  state: SimState,
  cardPool?: readonly UpgradeCardDef[],
): number {
  const pool = resolveCardPool(state, cardPool);
  let count = 0;
  for (let i = 0; i < pool.length; i += 1) {
    if (isCardEligible(state, pool[i]!, pool)) {
      count += 1;
    }
  }
  return count;
}

export function rollUpgradeChoices(
  state: SimState,
  count = 3,
  cardPool?: readonly UpgradeCardDef[],
): UpgradeChoiceView[] {
  const targetCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 3;
  if (targetCount === 0) {
    return [];
  }

  const pool = resolveCardPool(state, cardPool);
  const eligible: UpgradeCardDef[] = [];
  for (let i = 0; i < pool.length; i += 1) {
    const card = pool[i]!;
    if (isCardEligible(state, card, pool)) {
      eligible.push(card);
    }
  }

  if (eligible.length === 0) {
    return [];
  }

  for (let i = eligible.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextFloat(state) * (i + 1));
    const tmp = eligible[i]!;
    eligible[i] = eligible[j]!;
    eligible[j] = tmp;
  }

  const take = Math.min(targetCount, eligible.length);
  const choices: UpgradeChoiceView[] = [];
  for (let i = 0; i < take; i += 1) {
    const card = eligible[i]!;
    choices.push({
      id: card.id,
      name: card.name,
      category: mapCardCategory(card.category),
      summary: card.ruleHook.ruleChangeSummary,
    });
  }
  return choices;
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

    default: {
      const _exhaustive: never = effect;
      void _exhaustive;
    }
  }
}

export function applyUpgradeCard(
  state: SimState,
  cardId: string,
  cardPool?: readonly UpgradeCardDef[],
): boolean {
  const pool = resolveCardPool(state, cardPool);
  let card: UpgradeCardDef | undefined;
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
    }
  }
  state.appliedUpgrades.push(card.id);
  return true;
}
