/**
 * Schema, bounds, anti-filler rule-mutation, referential integrity,
 * and originality validator for Ashtide game data bundles.
 * Pure erasable TypeScript; executes directly under Node 26+.
 */

import { isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import {
  ASHLING_ARCHETYPES,
  CARD_CATEGORIES,
  CARD_RARITIES,
  HEAT_MAX,
  RECOIL_TIERS,
  ROAD_LENGTH,
  RULE_TARGETS,
  RULE_TRIGGERS,
  TIDE_PHASES,
  TURRET_DELIVERIES,
  TURRET_IDS,
} from '../../src/data/types.ts';
import type {
  AshlingArchetype,
  AshlingDef,
  CardEffect,
  TideDef,
  TurretDef,
  UpgradeCardDef,
} from '../../src/data/types.ts';

export interface GameDataBundle {
  readonly turrets: readonly TurretDef[];
  readonly cards: readonly UpgradeCardDef[];
  readonly ashlings: readonly AshlingDef[];
  readonly tides: readonly TideDef[];
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: string[];
  readonly warnings: string[];
}

const EXPECTED_TIDE_COUNT = 20;
const ELITE_TIDE_NUMBERS: readonly number[] = [5, 10, 15, 20];

const FORBIDDEN_TERM_CHECKS: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: '僵尸', pattern: /僵尸/u },
  { label: '丧尸', pattern: /丧尸/u },
  { label: '波次', pattern: /波次/u },
  { label: 'zombie', pattern: /(?<![a-z])zombies?(?![a-z])/i },
  { label: 'plant', pattern: /(?<![a-z])plants?(?![a-z])/i },
  { label: 'zerg', pattern: /(?<![a-z])zergs?(?![a-z])/i },
  { label: 'wave', pattern: /(?<![a-z])waves?(?![a-z])/i },
  { label: 'boss', pattern: /(?<![a-z])boss(?:es)?(?![a-z])/i },
];

const TRIVIAL_FILLER_PATTERNS: readonly RegExp[] = [
  /^(?:纯|直接|无条件)?(?:伤害|攻击力?|射速|攻速|暴击率?|暴击伤害|生命值?|护甲|血量|damage|fire\s*rate|attack|hp|crit)\s*(?:[+＋]|提升|增加|提高)\s*\d+(?:\.\d+)?%?[。！!.\s]*$/iu,
  /^[+＋]\s*\d+(?:\.\d+)?%?\s*(?:伤害|攻击力?|射速|攻速|暴击率?|暴击伤害|生命值?|护甲|血量|damage|fire\s*rate|attack|hp|crit)[。！!.\s]*$/iu,
];

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function inList(list: readonly string[], value: unknown): boolean {
  return typeof value === 'string' && list.includes(value);
}

function checkOriginality(text: string, context: string, errors: string[]): void {
  for (const check of FORBIDDEN_TERM_CHECKS) {
    if (check.pattern.test(text)) {
      errors.push(`${context}: contains forbidden clone term "${check.label}"`);
    }
  }
}

function isTrivialFillerSummary(summary: string): boolean {
  const normalized = summary.trim();
  for (const pattern of TRIVIAL_FILLER_PATTERNS) {
    if (pattern.test(normalized)) {
      return true;
    }
  }
  return false;
}

function validateCardEffect(
  effect: CardEffect,
  cardContext: string,
  errors: string[],
): { readonly hasDownside: boolean } {
  switch (effect.kind) {
    case 'split_projectile': {
      if (!isFiniteNum(effect.countMultiplier) || effect.countMultiplier < 2) {
        errors.push(`${cardContext}[split_projectile]: countMultiplier must be >= 2`);
      }
      if (!isFiniteNum(effect.spreadAddDeg) || effect.spreadAddDeg < 0) {
        errors.push(`${cardContext}[split_projectile]: spreadAddDeg must be >= 0`);
      }
      const hasDownside = isFiniteNum(effect.damageMultiplier) && effect.damageMultiplier < 1;
      if (!isFiniteNum(effect.damageMultiplier) || effect.damageMultiplier <= 0 || effect.damageMultiplier >= 1) {
        errors.push(`${cardContext}[split_projectile]: damageMultiplier must be in (0, 1) to enforce trade-off`);
      }
      if (!isFiniteNum(effect.pierceDelta)) {
        errors.push(`${cardContext}[split_projectile]: pierceDelta must be finite`);
      }
      if (!isFiniteNum(effect.blastRadiusMultiplier) || effect.blastRadiusMultiplier <= 0) {
        errors.push(`${cardContext}[split_projectile]: blastRadiusMultiplier must be > 0`);
      }
      return { hasDownside };
    }

    case 'kill_heat_vent': {
      if (!isFiniteNum(effect.heatRefund) || effect.heatRefund <= 0 || effect.heatRefund > HEAT_MAX) {
        errors.push(`${cardContext}[kill_heat_vent]: heatRefund must be in (0, ${HEAT_MAX}]`);
      }
      if (!isFiniteNum(effect.overheatLockCutSec) || effect.overheatLockCutSec < 0) {
        errors.push(`${cardContext}[kill_heat_vent]: overheatLockCutSec must be >= 0`);
      }
      const hasDownside = isFiniteNum(effect.passiveCoolMultiplier) && effect.passiveCoolMultiplier < 1;
      if (
        !isFiniteNum(effect.passiveCoolMultiplier) ||
        effect.passiveCoolMultiplier <= 0 ||
        effect.passiveCoolMultiplier >= 1
      ) {
        errors.push(`${cardContext}[kill_heat_vent]: passiveCoolMultiplier must be in (0, 1) to enforce trade-off`);
      }
      return { hasDownside };
    }

    case 'missing_hp_overdrive': {
      if (!isFiniteNum(effect.fireRatePer10PctMissing) || effect.fireRatePer10PctMissing <= 0) {
        errors.push(`${cardContext}[missing_hp_overdrive]: fireRatePer10PctMissing must be > 0`);
      }
      if (!isFiniteNum(effect.heatPerShotPer10PctMissing) || effect.heatPerShotPer10PctMissing < 0) {
        errors.push(`${cardContext}[missing_hp_overdrive]: heatPerShotPer10PctMissing must be >= 0`);
      }
      if (!isFiniteNum(effect.tideRepairMultiplier) || effect.tideRepairMultiplier < 0) {
        errors.push(`${cardContext}[missing_hp_overdrive]: tideRepairMultiplier must be >= 0`);
      }
      const hasDownside =
        (isFiniteNum(effect.heatPerShotPer10PctMissing) && effect.heatPerShotPer10PctMissing > 0) ||
        (isFiniteNum(effect.tideRepairMultiplier) && effect.tideRepairMultiplier < 1);
      if (!hasDownside) {
        errors.push(
          `${cardContext}[missing_hp_overdrive]: must impose heatPerShotPer10PctMissing > 0 or tideRepairMultiplier < 1`,
        );
      }
      return { hasDownside };
    }

    case 'overheat_blast': {
      if (!isFiniteNum(effect.damage) || effect.damage <= 0) {
        errors.push(`${cardContext}[overheat_blast]: damage must be > 0`);
      }
      if (!isFiniteNum(effect.radius) || effect.radius <= 0 || effect.radius > ROAD_LENGTH) {
        errors.push(`${cardContext}[overheat_blast]: radius must be in (0, ${ROAD_LENGTH}]`);
      }
      if (!isFiniteNum(effect.knockback) || effect.knockback < 0) {
        errors.push(`${cardContext}[overheat_blast]: knockback must be >= 0`);
      }
      if (!isFiniteNum(effect.armorShred) || effect.armorShred < 0 || effect.armorShred > 1) {
        errors.push(`${cardContext}[overheat_blast]: armorShred must be in [0, 1]`);
      }
      const hasDownside = isFiniteNum(effect.extraLockSec) && effect.extraLockSec > 0;
      if (!hasDownside) {
        errors.push(`${cardContext}[overheat_blast]: extraLockSec must be > 0 to enforce trade-off`);
      }
      return { hasDownside };
    }

    case 'ricochet_on_hit': {
      if (!isFiniteNum(effect.bounces) || !Number.isInteger(effect.bounces) || effect.bounces < 1) {
        errors.push(`${cardContext}[ricochet_on_hit]: bounces must be an integer >= 1`);
      }
      if (!isFiniteNum(effect.searchRadius) || effect.searchRadius <= 0) {
        errors.push(`${cardContext}[ricochet_on_hit]: searchRadius must be > 0`);
      }
      if (!isFiniteNum(effect.bouncedDamageMultiplier) || effect.bouncedDamageMultiplier <= 1) {
        errors.push(`${cardContext}[ricochet_on_hit]: bouncedDamageMultiplier must be > 1`);
      }
      const hasDownside =
        isFiniteNum(effect.directDamageMultiplier) && effect.directDamageMultiplier < 1;
      if (
        !isFiniteNum(effect.directDamageMultiplier) ||
        effect.directDamageMultiplier <= 0 ||
        effect.directDamageMultiplier >= 1
      ) {
        errors.push(
          `${cardContext}[ricochet_on_hit]: directDamageMultiplier must be in (0, 1) to enforce trade-off`,
        );
      }
      return { hasDownside };
    }

    case 'tide_rush_wager': {
      if (!isFiniteNum(effect.spawnRateMultiplier) || effect.spawnRateMultiplier <= 0) {
        errors.push(`${cardContext}[tide_rush_wager]: spawnRateMultiplier must be > 0`);
      }
      if (!isFiniteNum(effect.enemySpeedMultiplier) || effect.enemySpeedMultiplier <= 0) {
        errors.push(`${cardContext}[tide_rush_wager]: enemySpeedMultiplier must be > 0`);
      }
      const hasTempoRisk =
        (isFiniteNum(effect.spawnRateMultiplier) && effect.spawnRateMultiplier > 1) ||
        (isFiniteNum(effect.enemySpeedMultiplier) && effect.enemySpeedMultiplier > 1);
      if (!hasTempoRisk) {
        errors.push(
          `${cardContext}[tide_rush_wager]: requires spawnRateMultiplier > 1 or enemySpeedMultiplier > 1`,
        );
      }
      const hasBreachRisk =
        isFiniteNum(effect.breachDamageTakenMultiplier) && effect.breachDamageTakenMultiplier > 1;
      if (!hasBreachRisk) {
        errors.push(`${cardContext}[tide_rush_wager]: breachDamageTakenMultiplier must be > 1`);
      }
      if (
        !isFiniteNum(effect.cleanClearNextTideArmorShredBonus) ||
        effect.cleanClearNextTideArmorShredBonus < 0 ||
        effect.cleanClearNextTideArmorShredBonus > 1
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: cleanClearNextTideArmorShredBonus must be in [0, 1]`,
        );
      }
      if (
        !isFiniteNum(effect.cleanClearNextTideDamageBonus) ||
        effect.cleanClearNextTideDamageBonus < 0
      ) {
        errors.push(`${cardContext}[tide_rush_wager]: cleanClearNextTideDamageBonus must be >= 0`);
      }
      if (
        !isFiniteNum(effect.cleanClearExtraDraftChoices) ||
        !Number.isInteger(effect.cleanClearExtraDraftChoices) ||
        effect.cleanClearExtraDraftChoices < 0
      ) {
        errors.push(
          `${cardContext}[tide_rush_wager]: cleanClearExtraDraftChoices must be an integer >= 0`,
        );
      }
      const hasReward =
        (isFiniteNum(effect.cleanClearNextTideArmorShredBonus) &&
          effect.cleanClearNextTideArmorShredBonus > 0) ||
        (isFiniteNum(effect.cleanClearNextTideDamageBonus) &&
          effect.cleanClearNextTideDamageBonus > 0) ||
        (isFiniteNum(effect.cleanClearExtraDraftChoices) &&
          effect.cleanClearExtraDraftChoices > 0);
      if (!hasReward) {
        errors.push(`${cardContext}[tide_rush_wager]: must grant at least one clean-clear reward`);
      }
      return { hasDownside: hasTempoRisk && hasBreachRisk };
    }

    default: {
      const unknownEffect: never = effect;
      errors.push(`${cardContext}: unrecognized effect kind "${String(unknownEffect)}"`);
      return { hasDownside: false };
    }
  }
}

export function validateGameData(bundle: GameDataBundle): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // --- 1. Turrets ---
  const turretIds = new Set<string>();
  if (bundle.turrets.length === 0) {
    errors.push('turrets: must define at least one turret');
  }

  for (let i = 0; i < bundle.turrets.length; i++) {
    const turret = bundle.turrets[i];
    if (turret === undefined) {
      continue;
    }
    const ctx = `turret[${i}:${turret.id}]`;

    if (!isNonEmptyString(turret.id)) {
      errors.push(`${ctx}: id must be a non-empty string`);
    } else {
      if (!inList(TURRET_IDS, turret.id)) {
        errors.push(`${ctx}: id "${turret.id}" is not in TURRET_IDS`);
      }
      if (turretIds.has(turret.id)) {
        errors.push(`${ctx}: duplicate turret id "${turret.id}"`);
      }
      turretIds.add(turret.id);
      checkOriginality(turret.id, `${ctx}.id`, errors);
    }

    if (!isNonEmptyString(turret.name)) {
      errors.push(`${ctx}: name must be non-empty`);
    } else {
      checkOriginality(turret.name, `${ctx}.name`, errors);
    }

    if (!isNonEmptyString(turret.subtitle)) {
      errors.push(`${ctx}: subtitle must be non-empty`);
    } else {
      checkOriginality(turret.subtitle, `${ctx}.subtitle`, errors);
    }

    if (!isNonEmptyString(turret.personality)) {
      errors.push(`${ctx}: personality must be non-empty`);
    } else {
      checkOriginality(turret.personality, `${ctx}.personality`, errors);
    }

    if (!inList(TURRET_DELIVERIES, turret.delivery)) {
      errors.push(`${ctx}: invalid delivery "${String(turret.delivery)}"`);
    }

    if (turret.strengths.length === 0) {
      errors.push(`${ctx}: strengths must have at least 1 entry`);
    } else {
      for (const s of turret.strengths) {
        if (!isNonEmptyString(s)) {
          errors.push(`${ctx}: strengths contains an empty entry`);
        } else {
          checkOriginality(s, `${ctx}.strengths`, errors);
        }
      }
    }

    if (turret.weaknesses.length === 0) {
      errors.push(`${ctx}: weaknesses must have at least 1 entry`);
    } else {
      for (const w of turret.weaknesses) {
        if (!isNonEmptyString(w)) {
          errors.push(`${ctx}: weaknesses contains an empty entry`);
        } else {
          checkOriginality(w, `${ctx}.weaknesses`, errors);
        }
      }
    }

    const s = turret.stats;
    if (!isFiniteNum(s.damage) || s.damage <= 0) {
      errors.push(`${ctx}: stats.damage must be > 0`);
    }
    if (!isFiniteNum(s.fireRate) || s.fireRate <= 0) {
      errors.push(`${ctx}: stats.fireRate must be > 0`);
    }
    if (!isFiniteNum(s.projectileCount) || !Number.isInteger(s.projectileCount) || s.projectileCount < 1) {
      errors.push(`${ctx}: stats.projectileCount must be an integer >= 1`);
    }
    if (!isFiniteNum(s.projectileSpeed) || s.projectileSpeed <= 0) {
      errors.push(`${ctx}: stats.projectileSpeed must be > 0`);
    }
    if (!isFiniteNum(s.pierce) || !Number.isInteger(s.pierce) || s.pierce < 1) {
      errors.push(`${ctx}: stats.pierce must be an integer >= 1`);
    }
    if (!isFiniteNum(s.spreadDeg) || s.spreadDeg < 0) {
      errors.push(`${ctx}: stats.spreadDeg must be >= 0`);
    }
    if (!isFiniteNum(s.heatSpreadDeg) || s.heatSpreadDeg < 0) {
      errors.push(`${ctx}: stats.heatSpreadDeg must be >= 0`);
    }
    if (!isFiniteNum(s.heatPerShot) || s.heatPerShot <= 0 || s.heatPerShot > HEAT_MAX) {
      errors.push(`${ctx}: stats.heatPerShot must be in (0, ${HEAT_MAX}]`);
    }
    if (!isFiniteNum(s.coolPerSec) || s.coolPerSec <= 0) {
      errors.push(`${ctx}: stats.coolPerSec must be > 0`);
    }
    if (!isFiniteNum(s.overheatLockSec) || s.overheatLockSec <= 0) {
      errors.push(`${ctx}: stats.overheatLockSec must be > 0`);
    }
    if (!isFiniteNum(s.knockback) || s.knockback < 0) {
      errors.push(`${ctx}: stats.knockback must be >= 0`);
    }
    if (!isFiniteNum(s.armorShred) || s.armorShred < 0 || s.armorShred > 1) {
      errors.push(`${ctx}: stats.armorShred must be in [0, 1]`);
    }
    if (!isFiniteNum(s.critChance) || s.critChance < 0 || s.critChance > 1) {
      errors.push(`${ctx}: stats.critChance must be in [0, 1]`);
    }
    if (!isFiniteNum(s.critMultiplier) || s.critMultiplier < 1) {
      errors.push(`${ctx}: stats.critMultiplier must be >= 1`);
    }
    if (!isFiniteNum(s.range) || s.range <= 0 || s.range > ROAD_LENGTH) {
      errors.push(`${ctx}: stats.range must be in (0, ${ROAD_LENGTH}]`);
    }
    if (
      !isFiniteNum(s.optimalRangeMax) ||
      s.optimalRangeMax <= 0 ||
      (isFiniteNum(s.range) && s.optimalRangeMax > s.range)
    ) {
      errors.push(`${ctx}: stats.optimalRangeMax must be in (0, stats.range]`);
    }
    if (
      !isFiniteNum(s.farRangeDamageMult) ||
      s.farRangeDamageMult <= 0 ||
      s.farRangeDamageMult > 1
    ) {
      errors.push(`${ctx}: stats.farRangeDamageMult must be in (0, 1]`);
    }
    if (!isFiniteNum(s.pierceDamageRamp) || s.pierceDamageRamp < 0) {
      errors.push(`${ctx}: stats.pierceDamageRamp must be >= 0`);
    }
    if (
      !isFiniteNum(s.pierceArmorShredRamp) ||
      s.pierceArmorShredRamp < 0 ||
      s.pierceArmorShredRamp > 1
    ) {
      errors.push(`${ctx}: stats.pierceArmorShredRamp must be in [0, 1]`);
    }
    if (!isFiniteNum(s.fuseSec) || s.fuseSec < 0) {
      errors.push(`${ctx}: stats.fuseSec must be >= 0`);
    }
    if (!isFiniteNum(s.blastRadius) || s.blastRadius < 0) {
      errors.push(`${ctx}: stats.blastRadius must be >= 0`);
    }
    if (!isFiniteNum(s.returnDamageMult) || s.returnDamageMult < 0) {
      errors.push(`${ctx}: stats.returnDamageMult must be >= 0`);
    }
    if (!isFiniteNum(s.burnDps) || s.burnDps < 0) {
      errors.push(`${ctx}: stats.burnDps must be >= 0`);
    }
    if (!isFiniteNum(s.burnDurationSec) || s.burnDurationSec < 0) {
      errors.push(`${ctx}: stats.burnDurationSec must be >= 0`);
    }

    if (turret.delivery === 'delayed_mortar') {
      if (!isFiniteNum(s.fuseSec) || s.fuseSec <= 0) {
        errors.push(`${ctx}: delayed_mortar requires stats.fuseSec > 0`);
      }
      if (!isFiniteNum(s.blastRadius) || s.blastRadius <= 0) {
        errors.push(`${ctx}: delayed_mortar requires stats.blastRadius > 0`);
      }
    } else if (turret.delivery === 'breach_scatter') {
      if (!isFiniteNum(s.projectileCount) || s.projectileCount < 3) {
        errors.push(`${ctx}: breach_scatter requires stats.projectileCount >= 3`);
      }
      if (!isFiniteNum(s.optimalRangeMax) || !isFiniteNum(s.range) || s.optimalRangeMax >= s.range) {
        errors.push(`${ctx}: breach_scatter requires stats.optimalRangeMax < stats.range`);
      }
      if (!isFiniteNum(s.farRangeDamageMult) || s.farRangeDamageMult >= 1) {
        errors.push(`${ctx}: breach_scatter requires stats.farRangeDamageMult < 1`);
      }
    } else if (turret.delivery === 'escalating_lance') {
      if (!isFiniteNum(s.pierce) || s.pierce < 3) {
        errors.push(`${ctx}: escalating_lance requires stats.pierce >= 3`);
      }
      if (!isFiniteNum(s.pierceDamageRamp) || s.pierceDamageRamp <= 0) {
        errors.push(`${ctx}: escalating_lance requires stats.pierceDamageRamp > 0`);
      }
    } else if (turret.delivery === 'returning_blade') {
      if (!isFiniteNum(s.fuseSec) || s.fuseSec <= 0) {
        errors.push(`${ctx}: returning_blade requires stats.fuseSec > 0`);
      }
      if (!isFiniteNum(s.returnDamageMult) || s.returnDamageMult <= 0) {
        errors.push(`${ctx}: returning_blade requires stats.returnDamageMult > 0`);
      }
      if (!isFiniteNum(s.pierce) || s.pierce < 2) {
        errors.push(`${ctx}: returning_blade requires stats.pierce >= 2`);
      }
      if (!isFiniteNum(s.blastRadius) || s.blastRadius <= 0) {
        errors.push(`${ctx}: returning_blade requires stats.blastRadius > 0`);
      }
    }

    if ((s.burnDps > 0 && s.burnDurationSec === 0) || (s.burnDps === 0 && s.burnDurationSec > 0)) {
      warnings.push(`${ctx}: burnDps (${s.burnDps}) and burnDurationSec (${s.burnDurationSec}) mismatch`);
    }
    if (
      isFiniteNum(s.farRangeDamageMult) &&
      s.farRangeDamageMult < 1 &&
      isFiniteNum(s.optimalRangeMax) &&
      isFiniteNum(s.range) &&
      s.optimalRangeMax >= s.range
    ) {
      warnings.push(
        `${ctx}: farRangeDamageMult (${s.farRangeDamageMult}) has no effect when optimalRangeMax >= range`,
      );
    }

    if (!isFiniteNum(turret.hull.maxHp) || turret.hull.maxHp <= 0) {
      errors.push(`${ctx}: hull.maxHp must be > 0`);
    }
    if (
      !isFiniteNum(turret.hull.tideClearRepair) ||
      turret.hull.tideClearRepair < 0 ||
      (isFiniteNum(turret.hull.maxHp) && turret.hull.tideClearRepair > turret.hull.maxHp)
    ) {
      errors.push(`${ctx}: hull.tideClearRepair must be in [0, hull.maxHp]`);
    }

    if (!isFiniteNum(turret.feel.hitstopMs) || turret.feel.hitstopMs < 30 || turret.feel.hitstopMs > 60) {
      errors.push(`${ctx}: feel.hitstopMs must be in [30, 60]`);
    }
    if (!inList(RECOIL_TIERS, turret.feel.recoilTier)) {
      errors.push(`${ctx}: invalid feel.recoilTier "${String(turret.feel.recoilTier)}"`);
    }
  }

  // --- 2. Upgrade Cards ---
  const cardIds = new Set<string>();
  const cardFingerprints = new Map<string, string>();
  if (bundle.cards.length === 0) {
    errors.push('cards: must define at least one upgrade card');
  }

  for (let i = 0; i < bundle.cards.length; i++) {
    const card = bundle.cards[i];
    if (card === undefined) {
      continue;
    }
    const ctx = `card[${i}:${card.id}]`;

    if (!isNonEmptyString(card.id)) {
      errors.push(`${ctx}: id must be non-empty`);
    } else {
      if (cardIds.has(card.id)) {
        errors.push(`${ctx}: duplicate card id "${card.id}"`);
      }
      cardIds.add(card.id);
      checkOriginality(card.id, `${ctx}.id`, errors);
    }

    if (!isNonEmptyString(card.name)) {
      errors.push(`${ctx}: name must be non-empty`);
    } else {
      checkOriginality(card.name, `${ctx}.name`, errors);
    }

    if (!inList(CARD_CATEGORIES, card.category)) {
      errors.push(`${ctx}: invalid category "${String(card.category)}"`);
    }
    if (!inList(CARD_RARITIES, card.rarity)) {
      errors.push(`${ctx}: invalid rarity "${String(card.rarity)}"`);
    }

    if (card.tags.length === 0) {
      errors.push(`${ctx}: tags must be non-empty`);
    } else {
      for (const tag of card.tags) {
        if (!isNonEmptyString(tag)) {
          errors.push(`${ctx}: tags contains an empty tag`);
        } else {
          checkOriginality(tag, `${ctx}.tags`, errors);
        }
      }
    }

    const hook = card.ruleHook;
    if (!inList(RULE_TARGETS, hook.targetRule)) {
      errors.push(`${ctx}: invalid ruleHook.targetRule "${String(hook.targetRule)}"`);
    }
    if (!inList(RULE_TRIGGERS, hook.trigger)) {
      errors.push(`${ctx}: invalid ruleHook.trigger "${String(hook.trigger)}"`);
    }

    if (!isNonEmptyString(hook.ruleChangeSummary)) {
      errors.push(`${ctx}: ruleHook.ruleChangeSummary must be non-empty`);
    } else {
      checkOriginality(hook.ruleChangeSummary, `${ctx}.ruleChangeSummary`, errors);
      if (isTrivialFillerSummary(hook.ruleChangeSummary)) {
        errors.push(
          `${ctx}: ruleHook.ruleChangeSummary "${hook.ruleChangeSummary}" matches trivial stat-filler pattern`,
        );
      }
    }

    if (!isNonEmptyString(hook.playstyleShift)) {
      errors.push(`${ctx}: ruleHook.playstyleShift must be non-empty`);
    } else {
      checkOriginality(hook.playstyleShift, `${ctx}.playstyleShift`, errors);
    }

    if (!isNonEmptyString(hook.tradeoffSummary)) {
      errors.push(`${ctx}: ruleHook.tradeoffSummary must be non-empty`);
    } else {
      checkOriginality(hook.tradeoffSummary, `${ctx}.tradeoffSummary`, errors);
    }

    if (hook.effects.length === 0) {
      errors.push(`${ctx}: ruleHook.effects must contain at least 1 effect`);
    } else {
      let anyDownside = false;
      for (const effect of hook.effects) {
        const res = validateCardEffect(effect, ctx, errors);
        if (res.hasDownside) {
          anyDownside = true;
        }
      }
      if (!anyDownside) {
        errors.push(`${ctx}: ruleHook.effects must enforce at least one downside/constraint`);
      }

      const sortedKinds = hook.effects.map((e) => e.kind).slice().sort().join('+');
      const fp = `${hook.targetRule}|${hook.trigger}|${sortedKinds}`;
      const existingCardId = cardFingerprints.get(fp);
      if (existingCardId !== undefined) {
        errors.push(
          `${ctx}: duplicate rule fingerprint (${fp}) shared with card "${existingCardId}"`,
        );
      } else {
        cardFingerprints.set(fp, card.id);
      }
    }

    const policy = card.draftPolicy;
    if (
      !isFiniteNum(policy.minTide) ||
      !Number.isInteger(policy.minTide) ||
      policy.minTide < 1 ||
      policy.minTide > EXPECTED_TIDE_COUNT
    ) {
      errors.push(`${ctx}: draftPolicy.minTide must be an integer in 1..${EXPECTED_TIDE_COUNT}`);
    }
    if (!isFiniteNum(policy.maxStacks) || !Number.isInteger(policy.maxStacks) || policy.maxStacks < 1) {
      errors.push(`${ctx}: draftPolicy.maxStacks must be an integer >= 1`);
    }
    if (!isFiniteNum(policy.powerBudget) || policy.powerBudget < 1 || policy.powerBudget > 10) {
      errors.push(`${ctx}: draftPolicy.powerBudget must be in [1, 10]`);
    }
    if (policy.excludedTurrets !== undefined) {
      for (const excludedId of policy.excludedTurrets) {
        if (!turretIds.has(excludedId)) {
          errors.push(`${ctx}: draftPolicy.excludedTurrets references unknown turret "${String(excludedId)}"`);
        }
      }
    }
  }

  // --- 3. Ashlings ---
  const ashlingMap = new Map<string, AshlingDef>();
  const representedArchetypes = new Set<AshlingArchetype>();

  if (bundle.ashlings.length === 0) {
    errors.push('ashlings: must define at least one Ashling');
  }

  for (let i = 0; i < bundle.ashlings.length; i++) {
    const ash = bundle.ashlings[i];
    if (ash === undefined) {
      continue;
    }
    const ctx = `ashling[${i}:${ash.id}]`;

    if (!isNonEmptyString(ash.id)) {
      errors.push(`${ctx}: id must be non-empty`);
    } else {
      if (ashlingMap.has(ash.id)) {
        errors.push(`${ctx}: duplicate Ashling id "${ash.id}"`);
      } else {
        ashlingMap.set(ash.id, ash);
      }
      checkOriginality(ash.id, `${ctx}.id`, errors);
    }

    if (!isNonEmptyString(ash.name)) {
      errors.push(`${ctx}: name must be non-empty`);
    } else {
      checkOriginality(ash.name, `${ctx}.name`, errors);
    }

    if (!inList(ASHLING_ARCHETYPES, ash.archetype)) {
      errors.push(`${ctx}: invalid archetype "${String(ash.archetype)}"`);
    } else {
      representedArchetypes.add(ash.archetype);
    }

    if (!isFiniteNum(ash.hp) || ash.hp <= 0) {
      errors.push(`${ctx}: hp must be > 0`);
    }
    if (!isFiniteNum(ash.shield) || ash.shield < 0) {
      errors.push(`${ctx}: shield must be >= 0`);
    }
    if (
      !isFiniteNum(ash.shieldDamageReduction) ||
      ash.shieldDamageReduction < 0 ||
      ash.shieldDamageReduction > 1
    ) {
      errors.push(`${ctx}: shieldDamageReduction must be in [0, 1]`);
    }
    if (!isFiniteNum(ash.speed) || ash.speed <= 0) {
      errors.push(`${ctx}: speed must be > 0`);
    }
    if (!isFiniteNum(ash.contactDamage) || ash.contactDamage <= 0) {
      errors.push(`${ctx}: contactDamage must be > 0`);
    }
    if (!isFiniteNum(ash.attackRange) || ash.attackRange < 0 || ash.attackRange >= ROAD_LENGTH) {
      errors.push(`${ctx}: attackRange must be in [0, ${ROAD_LENGTH})`);
    }
    if (!isFiniteNum(ash.attackCooldownSec) || ash.attackCooldownSec <= 0) {
      errors.push(`${ctx}: attackCooldownSec must be > 0`);
    }
    if (!isFiniteNum(ash.armorHardness) || ash.armorHardness < 0 || ash.armorHardness > 1) {
      errors.push(`${ctx}: armorHardness must be in [0, 1]`);
    }
    if (!isFiniteNum(ash.knockbackResist) || ash.knockbackResist < 0 || ash.knockbackResist > 1) {
      errors.push(`${ctx}: knockbackResist must be in [0, 1]`);
    }
    if (!isFiniteNum(ash.threatWeight) || ash.threatWeight <= 0) {
      errors.push(`${ctx}: threatWeight must be > 0`);
    }

    if (ash.archetype === 'armored') {
      if (!isFiniteNum(ash.shield) || ash.shield <= 0) {
        errors.push(`${ctx}: armored archetype requires shield > 0`);
      }
      if (!isFiniteNum(ash.shieldDamageReduction) || ash.shieldDamageReduction <= 0) {
        errors.push(`${ctx}: armored archetype requires shieldDamageReduction > 0`);
      }
    }
    if (ash.archetype === 'spitter') {
      if (!isFiniteNum(ash.attackRange) || ash.attackRange <= 0) {
        errors.push(`${ctx}: spitter archetype requires attackRange > 0`);
      }
    }
    if (ash.archetype === 'splitter') {
      if (!isNonEmptyString(ash.splitIntoId)) {
        errors.push(`${ctx}: splitter archetype requires splitIntoId`);
      }
      if (!isFiniteNum(ash.splitCount) || !Number.isInteger(ash.splitCount) || ash.splitCount < 2) {
        errors.push(`${ctx}: splitter archetype requires integer splitCount >= 2`);
      }
    }
  }

  // Referential & cycle checks for splitIntoId
  for (const ash of bundle.ashlings) {
    const ctx = `ashling[${ash.id}]`;
    if (ash.splitIntoId !== undefined) {
      if (!isNonEmptyString(ash.splitIntoId) || !ashlingMap.has(ash.splitIntoId)) {
        errors.push(`${ctx}: splitIntoId "${String(ash.splitIntoId)}" does not exist in ashlings`);
      } else if (ash.splitIntoId === ash.id) {
        errors.push(`${ctx}: splitIntoId "${ash.splitIntoId}" cannot be self-referential`);
      } else {
        // Guard against multi-hop split cycles (A -> B -> A)
        const visited = new Set<string>([ash.id]);
        let cursor: string | undefined = ash.splitIntoId;
        while (cursor !== undefined) {
          if (visited.has(cursor)) {
            errors.push(`${ctx}: cyclic splitIntoId chain detected involving "${cursor}"`);
            break;
          }
          visited.add(cursor);
          cursor = ashlingMap.get(cursor)?.splitIntoId;
        }
      }

      if (!isFiniteNum(ash.splitCount) || !Number.isInteger(ash.splitCount) || ash.splitCount < 2) {
        errors.push(`${ctx}: splitIntoId requires integer splitCount >= 2`);
      }
    } else if (ash.splitCount !== undefined) {
      errors.push(`${ctx}: splitCount specified without splitIntoId`);
    }
  }

  // Archetype coverage check
  for (const archetype of ASHLING_ARCHETYPES) {
    if (!representedArchetypes.has(archetype)) {
      errors.push(`ashlings: missing coverage for archetype "${archetype}"`);
    }
  }

  // Cross-entity reachability check: every turret must be able to reach every stationary ranged Ashling
  let maxAshlingAttackRange = 0;
  let farthestAshlingId = '';
  for (const ash of bundle.ashlings) {
    if (isFiniteNum(ash.attackRange) && ash.attackRange > maxAshlingAttackRange) {
      maxAshlingAttackRange = ash.attackRange;
      farthestAshlingId = ash.id;
    }
  }
  if (maxAshlingAttackRange > 0) {
    for (const turret of bundle.turrets) {
      if (isFiniteNum(turret.stats.range) && turret.stats.range < maxAshlingAttackRange) {
        errors.push(
          `turret[${turret.id}]: stats.range (${turret.stats.range}) is shorter than ashling[${farthestAshlingId}].attackRange (${maxAshlingAttackRange}), causing an unwinnable soft-lock`,
        );
      }
    }
  }

  // --- 4. Tides ---
  const seenTideNumbers = new Set<number>();
  if (bundle.tides.length !== EXPECTED_TIDE_COUNT) {
    errors.push(`tides: expected exactly ${EXPECTED_TIDE_COUNT} tides, got ${bundle.tides.length}`);
  }

  for (let i = 0; i < bundle.tides.length; i++) {
    const tide = bundle.tides[i];
    if (tide === undefined) {
      continue;
    }
    const expectedNum = i + 1;
    const ctx = `tide[${i}:#${tide.tideNumber}]`;

    if (!isFiniteNum(tide.tideNumber) || !Number.isInteger(tide.tideNumber)) {
      errors.push(`${ctx}: tideNumber must be an integer`);
    } else {
      if (seenTideNumbers.has(tide.tideNumber)) {
        errors.push(`${ctx}: duplicate tideNumber ${tide.tideNumber}`);
      }
      seenTideNumbers.add(tide.tideNumber);
      if (tide.tideNumber !== expectedNum) {
        errors.push(`${ctx}: tides must be strictly sequential 1..${EXPECTED_TIDE_COUNT} (expected ${expectedNum}, got ${tide.tideNumber})`);
      }
    }

    if (!isNonEmptyString(tide.label)) {
      errors.push(`${ctx}: label must be non-empty`);
    } else {
      checkOriginality(tide.label, `${ctx}.label`, errors);
    }

    if (!inList(TIDE_PHASES, tide.phase)) {
      errors.push(`${ctx}: invalid phase "${String(tide.phase)}"`);
    }

    if (typeof tide.isEliteTide !== 'boolean') {
      errors.push(`${ctx}: isEliteTide must be a boolean`);
    } else if (ELITE_TIDE_NUMBERS.includes(tide.tideNumber) && !tide.isEliteTide) {
      errors.push(`${ctx}: tide ${tide.tideNumber} must have isEliteTide === true`);
    }

    if (!isFiniteNum(tide.hpScale) || tide.hpScale <= 0) {
      errors.push(`${ctx}: hpScale must be > 0`);
    }

    if (tide.groups.length === 0) {
      errors.push(`${ctx}: groups must contain at least 1 spawn group`);
    } else {
      for (let g = 0; g < tide.groups.length; g++) {
        const group = tide.groups[g];
        if (group === undefined) {
          continue;
        }
        const gCtx = `${ctx}.group[${g}]`;

        if (!isNonEmptyString(group.ashlingId) || !ashlingMap.has(group.ashlingId)) {
          errors.push(`${gCtx}: ashlingId "${String(group.ashlingId)}" does not exist in ashlings`);
        }
        if (!isFiniteNum(group.count) || !Number.isInteger(group.count) || group.count < 1) {
          errors.push(`${gCtx}: count must be an integer >= 1`);
        }
        if (!isFiniteNum(group.startDelaySec) || group.startDelaySec < 0) {
          errors.push(`${gCtx}: startDelaySec must be >= 0`);
        }
        if (!isFiniteNum(group.intervalSec) || group.intervalSec < 0) {
          errors.push(`${gCtx}: intervalSec must be >= 0`);
        } else if (group.count > 1 && group.intervalSec === 0) {
          warnings.push(`${gCtx}: count=${group.count} with intervalSec=0 causes simultaneous burst spawn`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}

async function runCli(): Promise<void> {
  const data = await import('../../src/data/index.ts');
  const result = validateGameData({
    turrets: data.TURRETS,
    cards: data.UPGRADE_CARDS,
    ashlings: data.ASHLINGS,
    tides: data.TIDES,
  });

  console.log(
    `[ashtide:validate] turrets=${data.TURRETS.length} cards=${data.UPGRADE_CARDS.length} ashlings=${data.ASHLINGS.length} tides=${data.TIDES.length}`,
  );
  if (result.warnings.length > 0) {
    console.log(`Warnings (${result.warnings.length}):`);
    for (const warning of result.warnings) {
      console.log(`  - [WARN] ${warning}`);
    }
  }
  if (result.errors.length > 0) {
    console.error(`Errors (${result.errors.length}):`);
    for (const error of result.errors) {
      console.error(`  - [ERR] ${error}`);
    }
    setCliExitCode(1);
    return;
  }
  console.log('Validation PASSED (0 errors).');
  setCliExitCode(0);
}

if (isExecutedDirectly(import.meta.url)) {
  void runCli().catch((err: unknown) => {
    console.error(err);
    setCliExitCode(1);
  });
}
